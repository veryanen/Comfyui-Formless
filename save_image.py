"""Optimal-quality, minimum-size image saver with custom path and folder picker."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import io
import json
import os
import random
import re
import subprocess
import sys

from aiohttp import web
import numpy as np
from PIL import Image
from PIL.PngImagePlugin import PngInfo

try:
    from comfy.cli_args import args as comfy_args
except Exception:
    comfy_args = None

try:
    import comfy.utils
except Exception:
    comfy = None

try:
    import folder_paths
except Exception:
    folder_paths = None

try:
    from server import PromptServer
except Exception:
    PromptServer = None


FORMAT_OPTIONS = [
    "自动无损（最小体积）",
    "自动高画质（极限体积）",
    "PNG（无损极限压缩）",
    "WebP（无损）",
    "WebP（高画质）",
    "JPG（最高画质）",
]

WEBP_MAX_DIM = 16383
PREVIEW_MAX_DIM = 1600
_DATE_TOKEN_RE = re.compile(r"%date:([^%]+)%")
_DATE_MAP = (
    ("yyyy", "%Y"),
    ("yy", "%y"),
    ("MM", "%m"),
    ("dd", "%d"),
    ("HH", "%H"),
    ("mm", "%M"),
    ("ss", "%S"),
)


def _expand_date_tokens(text):
    if not text or "%date:" not in text:
        return text
    now = datetime.now()

    def _repl(match):
        fmt = match.group(1)
        for src, dst in _DATE_MAP:
            fmt = fmt.replace(src, dst)
        try:
            return now.strftime(fmt)
        except Exception:
            return match.group(0)

    return _DATE_TOKEN_RE.sub(_repl, text)


def _sanitize_prefix(prefix):
    cleaned = _expand_date_tokens(str(prefix or "Formless").strip())
    return cleaned or "Formless"


def _tensor_to_pil(image_tensor):
    arr = image_tensor.detach().cpu().float().numpy()
    arr = np.clip(arr * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    if arr.ndim == 2:
        return Image.fromarray(arr, mode="L").convert("RGB")
    if arr.shape[-1] == 4:
        # Strip redundant opaque alpha so encoders don't waste space on an unused channel
        if int(arr[:, :, 3].min()) >= 255:
            return Image.fromarray(arr[:, :, :3], mode="RGB")
        return Image.fromarray(arr, mode="RGBA")
    return Image.fromarray(arr[:, :, :3], mode="RGB")


def _metadata_enabled(save_metadata):
    if not save_metadata:
        return False
    if comfy_args is not None and getattr(comfy_args, "disable_metadata", False):
        return False
    return True


def _build_png_info(prompt, extra_pnginfo):
    if prompt is None and not extra_pnginfo:
        return None
    info = PngInfo()
    if prompt is not None:
        info.add_text("prompt", json.dumps(prompt))
    if extra_pnginfo is not None:
        for key, value in extra_pnginfo.items():
            info.add_text(str(key), json.dumps(value))
    return info


def _build_exif_bytes(pil_img, prompt, extra_pnginfo, max_bytes=None):
    if prompt is None and not extra_pnginfo:
        return None
    try:
        exif = pil_img.getexif()
        if prompt is not None:
            exif[0x0110] = f"prompt:{json.dumps(prompt)}"
        if extra_pnginfo is not None:
            tag = 0x010F
            for key, value in extra_pnginfo.items():
                if tag < 0x0100:
                    break
                exif[tag] = f"{key}:{json.dumps(value)}"
                tag -= 1
        raw = exif.tobytes()
        if max_bytes is not None and len(raw) > max_bytes:
            return None
        return raw
    except Exception:
        return None


def _encode_png(pil_img, prompt, extra_pnginfo, include_meta):
    buf = io.BytesIO()
    pnginfo = _build_png_info(prompt, extra_pnginfo) if include_meta else None
    # compress_level=6 achieves ~99% of level-9 compression at 5x-10x faster speed
    pil_img.save(buf, format="PNG", pnginfo=pnginfo, compress_level=6)
    return buf.getvalue(), "png", "PNG无损"


def _encode_webp(pil_img, prompt, extra_pnginfo, include_meta, lossless):
    buf = io.BytesIO()
    # In libwebp lossless mode, quality controls CPU effort only (still 100% bit-exact lossless);
    # quality=40 + method=3 avoids the 30s-120s stall of quality=100 + method=6 on 4K/6K images
    # while staying within ~0.5% of the minimum possible file size.
    kwargs = {
        "format": "WEBP",
        "lossless": bool(lossless),
        "quality": 40 if lossless else 95,
        "method": 3,
    }
    if pil_img.mode == "RGBA":
        kwargs["exact"] = True
    exif = _build_exif_bytes(pil_img, prompt, extra_pnginfo) if include_meta else None
    if exif:
        kwargs["exif"] = exif
    try:
        pil_img.save(buf, **kwargs)
    except Exception:
        # Retry without EXIF if metadata chunk rejected by libwebp
        kwargs.pop("exif", None)
        buf = io.BytesIO()
        pil_img.save(buf, **kwargs)
    label = "WebP无损" if lossless else "WebP高画质"
    return buf.getvalue(), "webp", label


def _encode_jpeg(pil_img, prompt, extra_pnginfo, include_meta):
    rgb = pil_img if pil_img.mode == "RGB" else pil_img.convert("RGB")
    buf = io.BytesIO()
    kwargs = {
        "format": "JPEG",
        "quality": 95,
        "subsampling": 0,
        "optimize": True,
        "progressive": True,
    }
    exif = _build_exif_bytes(rgb, prompt, extra_pnginfo, max_bytes=65000) if include_meta else None
    if exif:
        kwargs["exif"] = exif
    try:
        rgb.save(buf, **kwargs)
    except Exception:
        kwargs.pop("exif", None)
        buf = io.BytesIO()
        rgb.save(buf, **kwargs)
    return buf.getvalue(), "jpg", "JPG最高画质"


def _run_candidates(tasks):
    """Run multiple C-level PIL encoders concurrently (libwebp/zlib/libjpeg release the GIL)."""
    if len(tasks) == 1:
        return [tasks[0]()]
    with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
        futures = [pool.submit(fn) for fn in tasks]
        return [f.result() for f in futures]


def encode_optimal(pil_img, fmt_mode, prompt=None, extra_pnginfo=None, save_metadata=True):
    """Encode PIL image with highest quality and smallest size for the chosen strategy."""
    include_meta = _metadata_enabled(save_metadata)
    w, h = pil_img.size
    can_webp = max(w, h) <= WEBP_MAX_DIM
    has_alpha = pil_img.mode == "RGBA"

    if fmt_mode == "PNG（无损极限压缩）":
        return _encode_png(pil_img, prompt, extra_pnginfo, include_meta)

    if fmt_mode == "WebP（无损）":
        if can_webp:
            return _encode_webp(pil_img, prompt, extra_pnginfo, include_meta, lossless=True)
        return _encode_png(pil_img, prompt, extra_pnginfo, include_meta)

    if fmt_mode == "WebP（高画质）":
        if can_webp:
            return _encode_webp(pil_img, prompt, extra_pnginfo, include_meta, lossless=False)
        return _encode_jpeg(pil_img, prompt, extra_pnginfo, include_meta)

    if fmt_mode == "JPG（最高画质）":
        return _encode_jpeg(pil_img, prompt, extra_pnginfo, include_meta)

    if fmt_mode == "自动高画质（极限体积）":
        tasks = []
        if can_webp:
            tasks.append(lambda: _encode_webp(pil_img, prompt, extra_pnginfo, include_meta, lossless=False))
        if not has_alpha:
            tasks.append(lambda: _encode_jpeg(pil_img, prompt, extra_pnginfo, include_meta))
        if not tasks:
            tasks.append(lambda: _encode_png(pil_img, prompt, extra_pnginfo, include_meta))
        return min(_run_candidates(tasks), key=lambda item: len(item[0]))

    # Default: "自动无损（最小体积）" — 100% bit-exact lossless, pick strictly smaller file
    tasks = [lambda: _encode_png(pil_img, prompt, extra_pnginfo, include_meta)]
    if can_webp:
        tasks.append(lambda: _encode_webp(pil_img, prompt, extra_pnginfo, include_meta, lossless=True))
    return min(_run_candidates(tasks), key=lambda item: len(item[0]))


def _next_counter(directory, prefix):
    """Find next 5-digit counter across png/webp/jpg files to never overwrite existing outputs."""
    if not os.path.isdir(directory):
        return 1
    pattern = re.compile(r"^" + re.escape(prefix) + r"_(\d+)_\.(png|webp|jpg|jpeg)$", re.IGNORECASE)
    max_num = 0
    try:
        for entry in os.listdir(directory):
            m = pattern.match(entry)
            if m:
                num = int(m.group(1))
                if num > max_num:
                    max_num = num
    except OSError:
        pass
    return max_num + 1


def _resolve_target_dir(save_path, filename_prefix):
    """Resolve output directory, base filename, and whether it lies inside ComfyUI's output dir."""
    output_root = os.path.abspath(folder_paths.get_output_directory()) if folder_paths else os.path.abspath("output")
    raw_dir = _expand_date_tokens(str(save_path or "").strip())
    raw_prefix = _sanitize_prefix(filename_prefix).replace("\\", "/")

    prefix_sub, base_name = os.path.split(raw_prefix)
    base_name = base_name.strip() or "Formless"

    if raw_dir:
        expanded = os.path.expanduser(os.path.expandvars(raw_dir))
        if os.path.isabs(expanded):
            target_dir = os.path.abspath(os.path.join(expanded, prefix_sub) if prefix_sub else expanded)
        else:
            target_dir = os.path.abspath(os.path.join(output_root, expanded, prefix_sub))
    else:
        target_dir = os.path.abspath(os.path.join(output_root, prefix_sub) if prefix_sub else output_root)

    os.makedirs(target_dir, exist_ok=True)

    in_output = False
    subfolder = ""
    try:
        if os.path.commonpath([output_root, target_dir]) == output_root:
            in_output = True
            rel = os.path.relpath(target_dir, output_root)
            subfolder = "" if rel == "." else rel.replace("\\", "/")
    except ValueError:
        # Different drive letters on Windows
        in_output = False

    return target_dir, base_name, in_output, subfolder


def _write_temp_preview(pil_img, base_name):
    """Write a lightweight preview image to ComfyUI temp dir for custom external save paths."""
    temp_dir = folder_paths.get_temp_directory() if folder_paths else os.path.abspath("temp")
    os.makedirs(temp_dir, exist_ok=True)
    w, h = pil_img.size
    preview = pil_img
    if max(w, h) > PREVIEW_MAX_DIM:
        scale = PREVIEW_MAX_DIM / float(max(w, h))
        preview = pil_img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    rand = "".join(random.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(6))
    safe_base = re.sub(r"[^0-9A-Za-z_\-\u4e00-\u9fff]+", "_", base_name)[:40] or "preview"
    filename = f"formless_preview_{safe_base}_{rand}.webp"
    full_path = os.path.join(temp_dir, filename)
    try:
        preview.save(full_path, format="WEBP", quality=88, method=2)
    except Exception:
        filename = f"formless_preview_{safe_base}_{rand}.png"
        full_path = os.path.join(temp_dir, filename)
        preview.save(full_path, format="PNG", compress_level=1)
    return {"filename": filename, "subfolder": "", "type": "temp"}


def _format_size(num_bytes):
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024.0:.1f} KB"
    return f"{num_bytes / (1024.0 * 1024.0):.2f} MB"


def save_optimal_images(
    images,
    save_path="",
    filename_prefix="Formless",
    format_mode="自动无损（最小体积）",
    save_metadata=True,
    prompt=None,
    extra_pnginfo=None,
    unique_id=None,
):
    """Save batch of images at highest quality & smallest size, returning UI previews and paths."""
    target_dir, base_name, in_output, subfolder = _resolve_target_dir(save_path, filename_prefix)
    ui_images = []
    saved_paths = []
    summary_lines = []
    pbar = comfy.utils.ProgressBar(len(images)) if comfy is not None and hasattr(comfy, "utils") else None

    counter = None
    for batch_idx, img_tensor in enumerate(images):
        pil_img = _tensor_to_pil(img_tensor)
        cur_name = base_name.replace("%batch_num%", str(batch_idx))
        if counter is None or "%batch_num%" in base_name:
            counter = _next_counter(target_dir, cur_name)

        data, ext, label = encode_optimal(
            pil_img,
            format_mode,
            prompt=prompt,
            extra_pnginfo=extra_pnginfo,
            save_metadata=save_metadata,
        )

        file_name = f"{cur_name}_{counter:05d}_.{ext}"
        full_path = os.path.join(target_dir, file_name)
        while os.path.exists(full_path):
            counter += 1
            file_name = f"{cur_name}_{counter:05d}_.{ext}"
            full_path = os.path.join(target_dir, file_name)

        with open(full_path, "wb") as f:
            f.write(data)

        saved_paths.append(full_path)
        summary_lines.append(f"{label} · {pil_img.width}×{pil_img.height} · {_format_size(len(data))}")

        if in_output:
            ui_images.append({"filename": file_name, "subfolder": subfolder, "type": "output"})
        else:
            ui_images.append(_write_temp_preview(pil_img, cur_name))

        counter += 1
        if pbar is not None:
            pbar.update(1)

    if unique_id and PromptServer is not None and getattr(PromptServer, "instance", None) is not None:
        try:
            PromptServer.instance.send_progress_text("\n".join(summary_lines), unique_id)
        except Exception:
            pass

    return {"ui": {"images": ui_images}, "result": (images, "\n".join(saved_paths))}


def _pick_folder_sync(initial_dir=""):
    """Open native OS folder picker dialog and return selected path (or empty string if cancelled)."""
    init = ""
    if initial_dir:
        cand = os.path.expanduser(os.path.expandvars(str(initial_dir).strip()))
        if not os.path.isabs(cand) and folder_paths is not None:
            cand = os.path.join(folder_paths.get_output_directory(), cand)
        if os.path.isdir(cand):
            init = os.path.abspath(cand)
    if not init and folder_paths is not None:
        out_dir = folder_paths.get_output_directory()
        if os.path.isdir(out_dir):
            init = os.path.abspath(out_dir)

    if sys.platform == "win32":
        escaped = init.replace("'", "''")
        ps_script = (
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$owner = New-Object System.Windows.Forms.Form; "
            "$owner.TopMost = $true; $owner.StartPosition = 'CenterScreen'; "
            "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$dlg.Description = '选择图像保存目录'; "
            "$dlg.ShowNewFolderButton = $true; "
            f"if (Test-Path -LiteralPath '{escaped}') {{ $dlg.SelectedPath = '{escaped}' }}; "
            "$res = $dlg.ShowDialog($owner); "
            "$owner.Dispose(); "
            "if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
        )
        if proc.returncode != 0:
            raise RuntimeError(proc.stderr.strip() or "打开文件夹选择框失败")
        return proc.stdout.strip()

    # Non-Windows fallback using tkinter if available
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        return filedialog.askdirectory(initialdir=init or None, title="选择图像保存目录") or ""
    finally:
        root.destroy()


def register_save_routes(server=None):
    """Register native folder picker API endpoint for H3ExactSaveImage."""
    server = server or getattr(PromptServer, "instance", None)
    if server is None:
        return
    if getattr(server, "_formless_save_routes_registered", False):
        return

    async def pick_folder(request):
        initial_dir = ""
        try:
            body = await request.json()
            if isinstance(body, dict):
                initial_dir = str(body.get("initial_dir", "") or "")
        except Exception:
            pass
        try:
            selected = await asyncio.to_thread(_pick_folder_sync, initial_dir)
            if not selected:
                return web.json_response({"status": "cancelled", "path": ""})
            return web.json_response({"status": "ok", "path": selected})
        except Exception as exc:
            return web.json_response({"status": "error", "message": str(exc)}, status=500)

    server.routes.post("/formless/save/pick_folder")(pick_folder)
    server._formless_save_routes_registered = True
