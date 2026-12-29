"""Standalone Batch Image Loader & Batch Image Saver nodes and REST routes for Formless Studio."""

import asyncio
import hashlib
import io
import logging
import os
import re
import subprocess
import sys
import tempfile
import uuid
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import torch
from PIL import Image, ImageOps

try:
    from aiohttp import web
except Exception:
    web = None

try:
    import folder_paths
except Exception:
    folder_paths = None

try:
    from server import PromptServer
except Exception:
    PromptServer = None

from .save_image import (
    FORMAT_OPTIONS as SAVE_FORMAT_OPTIONS,
    _expand_date_tokens,
    _format_size,
    _sanitize_prefix,
    _tensor_to_pil,
    _write_temp_preview,
    encode_optimal,
)

logger = logging.getLogger("FormlessStudio.BatchImage")

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}

RUN_MODES = [
    "全部逐张运行",
    "单张调试",
]

SORT_OPTIONS = [
    "文件名自然排序",
    "修改时间（新→旧）",
    "修改时间（旧→新）",
]

NAME_MODES = [
    "保持原文件名",
    "前缀 + 原文件名",
    "原文件名 + 后缀",
    "前缀 + 递增序号",
]

CONFLICT_MODES = [
    "自动递增编号 (不覆盖)",
    "覆盖同名文件",
]

_NATURAL_SPLIT_RE = re.compile(r"(\d+)")
_INVALID_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def _get_input_dir() -> str:
    if folder_paths is not None:
        base = folder_paths.get_input_directory()
    else:
        base = os.path.join(tempfile.gettempdir(), "formless_inputs")
    os.makedirs(base, exist_ok=True)
    return os.path.abspath(base)


def _get_output_dir() -> str:
    if folder_paths is not None:
        base = folder_paths.get_output_directory()
    else:
        base = os.path.join(tempfile.gettempdir(), "formless_outputs")
    os.makedirs(base, exist_ok=True)
    return os.path.abspath(base)


def _get_upload_root() -> str:
    root = os.path.join(_get_input_dir(), "formless_batch")
    os.makedirs(root, exist_ok=True)
    return os.path.abspath(root)


def _is_inside_upload_root(path: str) -> bool:
    try:
        root = _get_upload_root()
        target = os.path.abspath(path)
        return os.path.commonpath([root, target]) == root
    except Exception:
        return False


def _natural_key(text: str) -> List[Any]:
    parts = _NATURAL_SPLIT_RE.split(text.lower())
    return [int(p) if p.isdigit() else p for p in parts]


def _resolve_folder_path(raw_path: str) -> str:
    p = str(raw_path or "").strip().strip('"').strip("'")
    if not p:
        return ""
    p = os.path.expanduser(os.path.expandvars(p))
    if os.path.isabs(p):
        return os.path.abspath(p)
    in_cand = os.path.abspath(os.path.join(_get_input_dir(), p))
    if os.path.exists(in_cand):
        return in_cand
    out_cand = os.path.abspath(os.path.join(_get_output_dir(), p))
    if os.path.exists(out_cand):
        return out_cand
    return in_cand


def list_folder_images(
    folder_path: str,
    include_subfolders: bool = False,
    sort_mode: str = SORT_OPTIONS[0],
) -> Tuple[str, List[str]]:
    """Scan a directory (or single image file) and return (resolved_root, sorted_image_paths)."""
    resolved = _resolve_folder_path(folder_path)
    if not resolved or not os.path.exists(resolved):
        return resolved, []

    if os.path.isfile(resolved):
        ext = os.path.splitext(resolved)[1].lower()
        return os.path.dirname(resolved), [resolved] if ext in IMAGE_EXTENSIONS else []

    matched: List[str] = []
    if include_subfolders:
        for cur_root, dirs, files in os.walk(resolved):
            dirs.sort(key=_natural_key)
            for fname in files:
                if os.path.splitext(fname)[1].lower() in IMAGE_EXTENSIONS:
                    matched.append(os.path.join(cur_root, fname))
    else:
        try:
            for entry in os.scandir(resolved):
                if entry.is_file() and os.path.splitext(entry.name)[1].lower() in IMAGE_EXTENSIONS:
                    matched.append(entry.path)
        except OSError:
            return resolved, []

    if sort_mode == "修改时间（新→旧）":
        matched.sort(key=lambda fp: (-os.path.getmtime(fp), _natural_key(os.path.relpath(fp, resolved))))
    elif sort_mode == "修改时间（旧→新）":
        matched.sort(key=lambda fp: (os.path.getmtime(fp), _natural_key(os.path.relpath(fp, resolved))))
    else:
        matched.sort(key=lambda fp: _natural_key(os.path.relpath(fp, resolved)))

    return resolved, matched


def select_batch_slice(
    files: List[str],
    run_mode: str = RUN_MODES[0],
    current_index: int = 1,
    start_index: int = 1,
    max_count: int = 0,
) -> List[Tuple[int, str]]:
    """Return list of (1-based original index, filepath) to execute."""
    total = len(files)
    if total == 0:
        return []
    if run_mode == "单张调试":
        idx = max(1, min(total, int(current_index or 1)))
        return [(idx, files[idx - 1])]
    start = max(1, min(total, int(start_index or 1)))
    limit = int(max_count or 0)
    end = total if limit <= 0 else min(total, start + limit - 1)
    return [(i, files[i - 1]) for i in range(start, end + 1)]


def _read_image_and_mask(path: str) -> Tuple[torch.Tensor, torch.Tensor]:
    """Read image file into ComfyUI IMAGE [1, H, W, 3] and inverted alpha MASK [1, H, W]."""
    with Image.open(path) as raw_img:
        img = ImageOps.exif_transpose(raw_img)
        if img.mode == "I":
            arr_i = np.array(img, dtype=np.float32) * (1.0 / 65535.0)
            rgb_arr = np.clip(arr_i, 0.0, 1.0)
            if rgb_arr.ndim == 2:
                rgb_arr = np.stack([rgb_arr, rgb_arr, rgb_arr], axis=-1)
            image_t = torch.from_numpy(rgb_arr).unsqueeze(0).contiguous()
            mask_t = torch.zeros((1, rgb_arr.shape[0], rgb_arr.shape[1]), dtype=torch.float32)
            return image_t, mask_t

        has_alpha = ("A" in img.getbands()) or (img.mode == "P" and "transparency" in img.info)
        if has_alpha:
            rgba = img.convert("RGBA")
            arr = np.asarray(rgba, dtype=np.float32) / 255.0
            rgb_t = torch.from_numpy(arr[:, :, :3].copy()).unsqueeze(0)
            alpha = arr[:, :, 3]
            mask_t = torch.from_numpy((1.0 - alpha).copy()).unsqueeze(0)
            return rgb_t, mask_t

        rgb = img.convert("RGB")
        arr = np.asarray(rgb, dtype=np.float32) / 255.0
        rgb_t = torch.from_numpy(arr.copy()).unsqueeze(0)
        mask_t = torch.zeros((1, arr.shape[0], arr.shape[1]), dtype=torch.float32)
        return rgb_t, mask_t


def compute_batch_load_signature(
    folder_path: str,
    run_mode: str,
    current_index: int,
    start_index: int,
    max_count: int,
    sort_mode: str,
    include_subfolders: bool,
) -> str:
    """Fast cache signature for ComfyUI IS_CHANGED."""
    _, files = list_folder_images(folder_path, include_subfolders=include_subfolders, sort_mode=sort_mode)
    chosen = select_batch_slice(files, run_mode, current_index, start_index, max_count)
    h = hashlib.sha256()
    h.update(f"{run_mode}|{current_index}|{start_index}|{max_count}|{sort_mode}|{include_subfolders}|{len(files)}".encode("utf-8"))
    for idx, fp in chosen:
        try:
            st = os.stat(fp)
            h.update(f"|{idx}:{fp}:{st.st_mtime_ns}:{st.st_size}".encode("utf-8", errors="ignore"))
        except OSError:
            h.update(f"|{idx}:{fp}:missing".encode("utf-8", errors="ignore"))
    return h.hexdigest()


def load_batch_images(
    folder_path: str = "",
    run_mode: str = RUN_MODES[0],
    current_index: int = 1,
    start_index: int = 1,
    max_count: int = 0,
    sort_mode: str = SORT_OPTIONS[0],
    include_subfolders: bool = False,
) -> Tuple[List[torch.Tensor], List[torch.Tensor], List[str], List[int], int]:
    """Load selected images as ComfyUI lists so downstream nodes run cleanly 1-by-1."""
    resolved, files = list_folder_images(folder_path, include_subfolders=include_subfolders, sort_mode=sort_mode)
    if not folder_path or not str(folder_path).strip():
        raise ValueError("请先在「批量加载图像」节点中选择图片文件夹，或直接拖入多张图片。")
    if not files:
        raise ValueError(f"未在目录中找到支持的图片文件（PNG/JPG/WebP/BMP/TIFF）：{resolved or folder_path}")

    chosen = select_batch_slice(files, run_mode, current_index, start_index, max_count)
    if not chosen:
        raise ValueError("当前筛选区间内没有可运行的图片，请检查起始序号设置。")

    images_out: List[torch.Tensor] = []
    masks_out: List[torch.Tensor] = []
    names_out: List[str] = []
    indices_out: List[int] = []
    total = len(files)

    for orig_idx, fp in chosen:
        img_t, mask_t = _read_image_and_mask(fp)
        stem = os.path.splitext(os.path.basename(fp))[0]
        images_out.append(img_t)
        masks_out.append(mask_t)
        names_out.append(stem)
        indices_out.append(orig_idx)

    return images_out, masks_out, names_out, indices_out, total


def _sanitize_stem(name: str) -> str:
    raw = str(name or "").strip()
    if not raw:
        return ""
    base = os.path.basename(raw.replace("\\", "/"))
    stem, ext = os.path.splitext(base)
    if ext.lower() in IMAGE_EXTENSIONS:
        base = stem
    cleaned = _INVALID_FILENAME_RE.sub("_", base).strip(" .")
    return cleaned


def _resolve_batch_save_dir(save_path: str) -> Tuple[str, bool, str]:
    output_root = _get_output_dir()
    raw_dir = _expand_date_tokens(str(save_path or "").strip().strip('"').strip("'"))
    if raw_dir:
        expanded = os.path.expanduser(os.path.expandvars(raw_dir))
        if os.path.isabs(expanded):
            target_dir = os.path.abspath(expanded)
        else:
            target_dir = os.path.abspath(os.path.join(output_root, expanded))
    else:
        target_dir = os.path.abspath(os.path.join(output_root, "Formless_Batch"))

    os.makedirs(target_dir, exist_ok=True)
    in_output = False
    subfolder = ""
    try:
        if os.path.commonpath([output_root, target_dir]) == output_root:
            in_output = True
            rel = os.path.relpath(target_dir, output_root)
            subfolder = "" if rel == "." else rel.replace("\\", "/")
    except ValueError:
        in_output = False
    return target_dir, in_output, subfolder


def _next_seq_number(directory: str, prefix: str) -> int:
    pattern = re.compile(r"^" + re.escape(prefix) + r"_(\d+)\.(png|webp|jpg|jpeg)$", re.IGNORECASE)
    max_num = 0
    try:
        for entry in os.listdir(directory):
            m = pattern.match(entry)
            if m:
                max_num = max(max_num, int(m.group(1)))
    except OSError:
        pass
    return max_num + 1


def _pick_unique_filename(directory: str, stem: str, ext: str, overwrite: bool) -> str:
    candidate = f"{stem}.{ext}"
    if overwrite or not os.path.exists(os.path.join(directory, candidate)):
        return candidate
    n = 1
    while True:
        candidate = f"{stem}_{n:03d}.{ext}"
        if not os.path.exists(os.path.join(directory, candidate)):
            return candidate
        n += 1


def save_batch_images(
    images: torch.Tensor,
    save_path: str = "",
    name_mode: str = NAME_MODES[0],
    filename_prefix: str = "Formless",
    format_mode: str = SAVE_FORMAT_OPTIONS[0],
    conflict_mode: str = CONFLICT_MODES[0],
    save_metadata: bool = False,
    filename: Optional[str] = None,
    index: Optional[int] = None,
    prompt: Any = None,
    extra_pnginfo: Any = None,
    unique_id: Any = None,
) -> Dict[str, Any]:
    """Save 1 or more images immediately to disk with batch naming & live WebSocket gallery updates."""
    target_dir, in_output, subfolder = _resolve_batch_save_dir(save_path)
    prefix_clean = _INVALID_FILENAME_RE.sub("_", _sanitize_prefix(filename_prefix)).strip(" .") or "Formless"
    orig_stem = _sanitize_stem(filename or "")
    overwrite = conflict_mode == "覆盖同名文件"

    num_imgs = int(images.shape[0]) if hasattr(images, "shape") else len(images)
    ui_items: List[Dict[str, Any]] = []
    saved_paths: List[str] = []

    for bi in range(num_imgs):
        pil_img = _tensor_to_pil(images[bi])
        data, ext, label = encode_optimal(
            pil_img,
            format_mode,
            prompt=prompt,
            extra_pnginfo=extra_pnginfo,
            save_metadata=save_metadata,
        )

        batch_suffix = f"_{bi + 1:02d}" if num_imgs > 1 else ""
        if name_mode == "保持原文件名" and orig_stem:
            stem = f"{orig_stem}{batch_suffix}"
        elif name_mode == "前缀 + 原文件名" and orig_stem:
            stem = f"{prefix_clean}_{orig_stem}{batch_suffix}"
        elif name_mode == "原文件名 + 后缀" and orig_stem:
            stem = f"{orig_stem}_{prefix_clean}{batch_suffix}"
        else:
            if index is not None and int(index) > 0 and overwrite:
                stem = f"{prefix_clean}_{int(index):05d}{batch_suffix}"
            else:
                seq = _next_seq_number(target_dir, prefix_clean)
                stem = f"{prefix_clean}_{seq:05d}"

        fname = _pick_unique_filename(target_dir, stem, ext, overwrite=overwrite)
        full_path = os.path.join(target_dir, fname)
        with open(full_path, "wb") as f:
            f.write(data)

        saved_paths.append(full_path)
        if in_output:
            preview_info = {"filename": fname, "subfolder": subfolder, "type": "output"}
        else:
            preview_info = _write_temp_preview(pil_img, stem)

        ui_items.append(
            {
                **preview_info,
                "item_id": uuid.uuid4().hex[:10],
                "saved_path": full_path,
                "display_name": fname,
                "width": pil_img.width,
                "height": pil_img.height,
                "size_text": _format_size(len(data)),
                "format_label": label,
                "index": int(index) if index is not None else 0,
            }
        )

    if PromptServer is not None and getattr(PromptServer, "instance", None) is not None:
        try:
            PromptServer.instance.send_sync(
                "formless_batch_save_item",
                {
                    "node_id": str(unique_id or ""),
                    "target_dir": target_dir,
                    "items": ui_items,
                },
            )
        except Exception:
            pass

    return {
        "ui": {
            "batch_saved": ui_items,
            "target_dir": [target_dir],
        },
        "result": (images, "\n".join(saved_paths)),
    }


def _open_folder_sync(raw_dir: str, is_save_default: bool = False) -> str:
    if str(raw_dir or "").strip():
        target = _resolve_folder_path(raw_dir)
        if os.path.isfile(target):
            target = os.path.dirname(target)
    else:
        target = os.path.join(_get_output_dir(), "Formless_Batch") if is_save_default else _get_input_dir()
    if not os.path.exists(target):
        if is_save_default:
            os.makedirs(target, exist_ok=True)
        else:
            raise FileNotFoundError(f"目录不存在：{target}")
    if sys.platform == "win32":
        os.startfile(target)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", target])
    else:
        subprocess.Popen(["xdg-open", target])
    return target


def _make_thumb_jpeg(path: str, max_side: int = 240) -> bytes:
    with Image.open(path) as raw_img:
        img = ImageOps.exif_transpose(raw_img)
        if img.mode not in ("RGB", "L"):
            if "A" in img.getbands() or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                bg = Image.new("RGB", rgba.size, (10, 24, 24))
                bg.paste(rgba, mask=rgba.split()[3])
                img = bg
            else:
                img = img.convert("RGB")
        elif img.mode == "L":
            img = img.convert("RGB")
        img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=82, optimize=True)
        return buf.getvalue()


def register_batch_image_routes(server=None):
    """Register REST endpoints for batch folder scanning, thumbnails, multi-file upload & folder opening."""
    if web is None:
        return
    server = server or getattr(PromptServer, "instance", None)
    if server is None:
        return
    if getattr(server, "_formless_batch_image_routes_registered", False):
        return

    async def scan_folder(request):
        try:
            body = await request.json()
        except Exception:
            body = {}
        folder_path = str(body.get("folder_path", "") or "")
        include_sub = bool(body.get("include_subfolders", False))
        sort_mode = str(body.get("sort_mode", SORT_OPTIONS[0]) or SORT_OPTIONS[0])
        if not folder_path.strip():
            return web.json_response({"ok": True, "folder_path": "", "total": 0, "is_upload_dir": False, "files": []})

        resolved, files = await asyncio.to_thread(list_folder_images, folder_path, include_sub, sort_mode)
        is_upload = _is_inside_upload_root(resolved) if resolved else False
        items = []
        for idx, fp in enumerate(files[:300], start=1):
            try:
                sz = os.path.getsize(fp)
            except OSError:
                sz = 0
            items.append(
                {
                    "index": idx,
                    "path": fp,
                    "name": os.path.basename(fp),
                    "stem": os.path.splitext(os.path.basename(fp))[0],
                    "rel": os.path.relpath(fp, resolved).replace("\\", "/") if resolved else os.path.basename(fp),
                    "size_text": _format_size(sz),
                }
            )
        return web.json_response(
            {
                "ok": True,
                "folder_path": resolved,
                "total": len(files),
                "truncated": len(files) > 300,
                "is_upload_dir": is_upload,
                "files": items,
            }
        )

    async def get_thumb(request):
        raw_path = request.query.get("path", "")
        max_side = max(64, min(1600, int(request.query.get("max_side", "240") or 240)))
        if not raw_path or not os.path.isfile(raw_path):
            return web.Response(status=404, text="Image not found")
        if os.path.splitext(raw_path)[1].lower() not in IMAGE_EXTENSIONS:
            return web.Response(status=403, text="Unsupported file type")
        try:
            data = await asyncio.to_thread(_make_thumb_jpeg, raw_path, max_side)
            return web.Response(body=data, content_type="image/jpeg", headers={"Cache-Control": "private, max-age=120"})
        except Exception as exc:
            return web.Response(status=500, text=str(exc))

    async def upload_images(request):
        reader = await request.multipart()
        batch_id = ""
        saved_files: List[Tuple[str, bytes]] = []
        while True:
            part = await reader.next()
            if part is None:
                break
            if part.name == "batch_id":
                batch_id = (await part.text()).strip()
            elif part.filename:
                fname = os.path.basename(part.filename)
                ext = os.path.splitext(fname)[1].lower()
                if ext not in IMAGE_EXTENSIONS:
                    continue
                content = await part.read()
                if content:
                    saved_files.append((fname, content))

        if not saved_files:
            return web.json_response({"ok": False, "error": "未检测到支持的图片文件（PNG/JPG/WebP/BMP/TIFF）"}, status=400)

        safe_bid = re.sub(r"[^0-9A-Za-z_\-]+", "", batch_id)[:32] or f"batch_{uuid.uuid4().hex[:8]}"
        target_dir = os.path.join(_get_upload_root(), safe_bid)
        os.makedirs(target_dir, exist_ok=True)

        written = 0
        for fname, content in saved_files:
            stem = _sanitize_stem(fname) or f"img_{written + 1:03d}"
            ext = os.path.splitext(fname)[1].lower().lstrip(".") or "png"
            final_name = _pick_unique_filename(target_dir, stem, ext, overwrite=False)
            with open(os.path.join(target_dir, final_name), "wb") as f:
                f.write(content)
            written += 1

        return web.json_response(
            {
                "ok": True,
                "batch_id": safe_bid,
                "folder_path": os.path.abspath(target_dir),
                "uploaded": written,
            }
        )

    async def delete_uploaded(request):
        try:
            body = await request.json()
        except Exception:
            body = {}
        file_path = str(body.get("path", "") or "")
        clear_dir = str(body.get("clear_folder", "") or "")
        if clear_dir:
            if not _is_inside_upload_root(clear_dir):
                return web.json_response({"ok": False, "error": "安全保护：仅允许清空节点内上传的临时图片批次，不删除本地原始文件夹"}, status=403)
            removed = 0
            if os.path.isdir(clear_dir):
                for entry in os.scandir(clear_dir):
                    if entry.is_file() and os.path.splitext(entry.name)[1].lower() in IMAGE_EXTENSIONS:
                        try:
                            os.remove(entry.path)
                            removed += 1
                        except OSError:
                            pass
            return web.json_response({"ok": True, "removed": removed})

        if not file_path or not _is_inside_upload_root(file_path):
            return web.json_response({"ok": False, "error": "仅允许移除节点内上传的图片"}, status=403)
        if os.path.isfile(file_path):
            os.remove(file_path)
        return web.json_response({"ok": True})

    async def open_folder(request):
        try:
            body = await request.json()
        except Exception:
            body = {}
        raw_dir = str(body.get("path", "") or "")
        is_save = bool(body.get("is_save_default", False))
        try:
            opened = await asyncio.to_thread(_open_folder_sync, raw_dir, is_save)
            return web.json_response({"ok": True, "path": opened})
        except Exception as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=400)

    server.routes.post("/formless/batch_image/scan")(scan_folder)
    server.routes.get("/formless/batch_image/thumb")(get_thumb)
    server.routes.post("/formless/batch_image/upload")(upload_images)
    server.routes.post("/formless/batch_image/delete_uploaded")(delete_uploaded)
    server.routes.post("/formless/batch_image/open_folder")(open_folder)
    server._formless_batch_image_routes_registered = True
