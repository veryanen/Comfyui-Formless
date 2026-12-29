"""Standalone Video Trimmer node & REST routes for Formless Studio."""

import asyncio
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.parse
import uuid
from typing import Any, Dict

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

logger = logging.getLogger("FormlessStudio.VideoTrim")

TRIM_MODE_OPTIONS = [
    "帧精准裁剪 (H.264 推荐)",
    "极速无损直切 (按关键帧)",
]

_ALLOWED_OUTPUT_FILES: set = set()


def _get_input_dir() -> str:
    if folder_paths is not None:
        base = folder_paths.get_input_directory()
    else:
        base = os.path.join(tempfile.gettempdir(), "formless_inputs")
    os.makedirs(base, exist_ok=True)
    return base


def _get_output_dir() -> str:
    if folder_paths is not None:
        base = folder_paths.get_output_directory()
    else:
        base = os.path.join(tempfile.gettempdir(), "formless_outputs")
    os.makedirs(base, exist_ok=True)
    return base


def resolve_video_path(raw_path: str) -> str:
    if not raw_path:
        return ""
    p = str(raw_path).strip()
    if os.path.isabs(p) and os.path.isfile(p):
        return p
    in_dir = _get_input_dir()
    for cand in (
        os.path.join(in_dir, p),
        os.path.join(in_dir, "formless_video_trim", os.path.basename(p)),
        os.path.join(_get_output_dir(), p),
    ):
        if os.path.isfile(cand):
            return cand
    return os.path.join(in_dir, p)


def _parse_fps(rate_str: str) -> float:
    if not rate_str:
        return 0.0
    s = str(rate_str).strip()
    if "/" in s:
        parts = s.split("/", 1)
        try:
            num = float(parts[0])
            den = float(parts[1])
            if den > 0:
                return round(num / den, 2)
        except Exception:
            return 0.0
    try:
        return round(float(s), 2)
    except Exception:
        return 0.0


def probe_video_meta(path: str) -> Dict[str, Any]:
    meta: Dict[str, Any] = {
        "duration": 0.0,
        "width": 0,
        "height": 0,
        "fps": 0.0,
        "has_audio": False,
    }
    if not path or not os.path.isfile(path):
        return meta
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return meta
    try:
        out = subprocess.check_output(
            [
                ffprobe,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                path,
            ],
            stderr=subprocess.DEVNULL,
            timeout=15,
        ).decode("utf-8", errors="ignore")
        info = json.loads(out or "{}")
        fmt = info.get("format") or {}
        if fmt.get("duration"):
            meta["duration"] = round(float(fmt["duration"]), 2)
        for st in info.get("streams") or []:
            ctype = st.get("codec_type")
            if ctype == "video" and meta["width"] == 0:
                w = int(st.get("width") or 0)
                h = int(st.get("height") or 0)
                rot = 0
                tags = st.get("tags") or {}
                if tags.get("rotate"):
                    try:
                        rot = int(float(tags["rotate"])) % 360
                    except Exception:
                        rot = 0
                for sd in st.get("side_data_list") or []:
                    if sd.get("rotation") is not None:
                        try:
                            rot = int(float(sd["rotation"])) % 360
                        except Exception:
                            pass
                if abs(rot) in (90, 270):
                    w, h = h, w
                meta["width"] = w
                meta["height"] = h
                fps = _parse_fps(st.get("avg_frame_rate") or st.get("r_frame_rate") or "")
                meta["fps"] = fps
                if meta["duration"] <= 0 and st.get("duration"):
                    try:
                        meta["duration"] = round(float(st["duration"]), 2)
                    except Exception:
                        pass
            elif ctype == "audio":
                meta["has_audio"] = True
    except Exception as exc:
        logger.debug("[Formless Studio/VideoTrim] ffprobe 解析跳过: %s", exc)
    return meta


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024.0 * 1024.0):.2f} MB"
    return f"{num_bytes / 1024.0:.1f} KB"


def trim_video_clip(
    video_path: str,
    start_sec: float = 0.0,
    end_sec: float = 0.0,
    trim_mode: str = TRIM_MODE_OPTIONS[0],
    keep_audio: bool = True,
    filename_prefix: str = "Formless_Clip",
    save_path: str = "",
) -> Dict[str, Any]:
    """Trim a video clip between [start_sec, end_sec] using ffmpeg."""
    src_abs = resolve_video_path(video_path)
    if not src_abs or not os.path.isfile(src_abs):
        raise FileNotFoundError("请先在「视频裁剪」节点内点击或拖入要裁剪的视频文件。")

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到系统 ffmpeg，无法执行视频裁剪。")

    src_meta = probe_video_meta(src_abs)
    total_dur = float(src_meta.get("duration") or 0.0)

    s = max(0.0, float(start_sec or 0.0))
    e = float(end_sec or 0.0)
    if total_dur > 0.0:
        if s >= total_dur:
            raise ValueError(f"起始时间 ({s:.2f}s) 不能大于或等于视频总时长 ({total_dur:.2f}s)。")
        if e > total_dur:
            e = total_dur
    if e > 0.0 and e <= s:
        raise ValueError(f"结束时间 ({e:.2f}s) 必须大于起始时间 ({s:.2f}s)。")

    dur_arg = round(e - s, 3) if e > s else None
    if dur_arg is not None and dur_arg < 0.05:
        raise ValueError("裁剪区间过短（需至少 0.05 秒）。")

    out_dir = str(save_path or "").strip()
    if out_dir:
        out_dir = os.path.expanduser(out_dir)
        if not os.path.isabs(out_dir):
            out_dir = os.path.join(_get_output_dir(), out_dir)
    else:
        out_dir = _get_output_dir()
    os.makedirs(out_dir, exist_ok=True)

    prefix = re.sub(r'[\\/:*?"<>|]+', "_", str(filename_prefix or "Formless_Clip").strip()) or "Formless_Clip"
    ts = time.strftime("%Y%m%d_%H%M%S")
    stem = os.path.splitext(os.path.basename(src_abs))[0]
    stem = re.sub(r"^[0-9a-f]{6}_", "", stem)[:28]
    stem = re.sub(r'[\\/:*?"<>|]+', "_", stem) or "video"
    end_tag = f"{e:.1f}s" if e > s else "end"
    out_name = f"{prefix}_{stem}_{s:.1f}s-{end_tag}_{ts}.mp4"
    out_abs = os.path.abspath(os.path.join(out_dir, out_name))

    is_copy = "无损" in str(trim_mode or "") or "copy" in str(trim_mode or "").lower()
    use_audio = bool(keep_audio) and bool(src_meta.get("has_audio", True))

    cmd = [ffmpeg, "-y"]
    if s > 0.0:
        cmd += ["-ss", f"{s:.3f}"]
    cmd += ["-i", src_abs]
    if dur_arg is not None:
        cmd += ["-t", f"{dur_arg:.3f}"]

    if is_copy:
        cmd += ["-map", "0:v:0"]
        if use_audio:
            cmd += ["-map", "0:a:0?"]
        else:
            cmd += ["-an"]
        cmd += ["-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", out_abs]
    else:
        cmd += ["-map", "0:v:0"]
        if use_audio:
            cmd += ["-map", "0:a:0?"]
        else:
            cmd += ["-an"]
        w = int(src_meta.get("width") or 0)
        h = int(src_meta.get("height") or 0)
        if (w > 0 and w % 2 != 0) or (h > 0 and h % 2 != 0):
            cmd += ["-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]
        cmd += [
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
        ]
        if use_audio:
            cmd += ["-c:a", "aac", "-b:a", "192k"]
        cmd += ["-movflags", "+faststart", out_abs]

    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="ignore", timeout=300)
    if res.returncode != 0 or not os.path.isfile(out_abs) or os.path.getsize(out_abs) < 512:
        err_tail = (res.stderr or "").strip().splitlines()[-4:]
        detail = " | ".join(err_tail) if err_tail else f"exit={res.returncode}"
        raise RuntimeError(f"视频裁剪失败：{detail}")

    _ALLOWED_OUTPUT_FILES.add(os.path.normcase(out_abs))
    size_bytes = os.path.getsize(out_abs)
    out_meta = probe_video_meta(out_abs)
    out_dur = float(out_meta.get("duration") or (dur_arg or max(0.0, total_dur - s)))

    result_info = {
        "path": out_abs,
        "filename": out_name,
        "duration": round(out_dur, 2),
        "width": out_meta.get("width") or src_meta.get("width") or 0,
        "height": out_meta.get("height") or src_meta.get("height") or 0,
        "fps": out_meta.get("fps") or src_meta.get("fps") or 0.0,
        "size_bytes": size_bytes,
        "size_text": _format_size(size_bytes),
        "start_sec": round(s, 2),
        "end_sec": round(e if e > s else (total_dur if total_dur > 0 else s + out_dur), 2),
        "mode": "极速无损" if is_copy else "帧精准 H.264",
        "keep_audio": use_audio,
    }
    logger.info(
        "[Formless Studio/VideoTrim] 裁剪完成: %s (%.2fs, %s, %s)",
        out_name,
        out_dur,
        result_info["size_text"],
        result_info["mode"],
    )
    return {
        "ui": {"trim_result": [result_info]},
        "result": (out_abs, float(round(out_dur, 2))),
    }


def _content_disposition_attachment(filename: str) -> str:
    clean = os.path.basename(filename or "video.mp4").replace("\r", "").replace("\n", "")
    ascii_fallback = re.sub(r"[^\x20-\x7e]+", "_", clean).replace('"', "_") or "video.mp4"
    utf8_quoted = urllib.parse.quote(clean, safe="")
    return f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_quoted}'


def register_video_trim_routes() -> bool:
    """Register /formless/video_trim/{upload,probe,trim,file} endpoints."""
    if PromptServer is None or web is None:
        return False
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return False
    if getattr(server, "_formless_video_trim_routes_registered", False):
        return True
    server._formless_video_trim_routes_registered = True

    @server.routes.post("/formless/video_trim/upload")
    async def upload_video(request: Any):
        reader = await request.multipart()
        saved_rel = ""
        saved_abs = ""
        orig_name = ""

        target_dir = os.path.join(_get_input_dir(), "formless_video_trim")
        os.makedirs(target_dir, exist_ok=True)

        async for part in reader:
            if part.name == "file":
                orig_name = os.path.basename(part.filename or f"video_{uuid.uuid4().hex[:6]}.mp4")
                safe_name = f"{uuid.uuid4().hex[:6]}_{orig_name}"
                saved_abs = os.path.join(target_dir, safe_name)
                saved_rel = f"formless_video_trim/{safe_name}"
                with open(saved_abs, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        f.write(chunk)

        if not saved_abs or not os.path.isfile(saved_abs):
            return web.json_response({"ok": False, "error": "未接收到视频文件"}, status=400)

        meta = await asyncio.to_thread(probe_video_meta, saved_abs)
        return web.json_response(
            {
                "ok": True,
                "path": saved_rel,
                "name": orig_name,
                **meta,
            }
        )

    @server.routes.post("/formless/video_trim/probe")
    async def probe_video(request: Any):
        try:
            body = await request.json()
        except Exception:
            body = {}
        raw = str(body.get("path") or "").strip()
        abs_p = resolve_video_path(raw)
        if not abs_p or not os.path.isfile(abs_p):
            return web.json_response({"ok": False, "error": "视频文件不存在"}, status=404)
        meta = await asyncio.to_thread(probe_video_meta, abs_p)
        return web.json_response({"ok": True, "path": raw, **meta})

    @server.routes.post("/formless/video_trim/trim")
    async def trim_now(request: Any):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "无效请求参数"}, status=400)
        try:
            out = await asyncio.to_thread(
                trim_video_clip,
                video_path=str(body.get("video_path") or ""),
                start_sec=float(body.get("start_sec") or 0.0),
                end_sec=float(body.get("end_sec") or 0.0),
                trim_mode=str(body.get("trim_mode") or TRIM_MODE_OPTIONS[0]),
                keep_audio=bool(body.get("keep_audio", True)),
                filename_prefix=str(body.get("filename_prefix") or "Formless_Clip"),
                save_path=str(body.get("save_path") or ""),
            )
            info = (out.get("ui") or {}).get("trim_result", [None])[0]
            return web.json_response({"ok": True, "result": info})
        except Exception as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=400)

    @server.routes.get("/formless/video_trim/file")
    async def serve_file(request: Any):
        raw = request.query.get("path", "")
        if not raw:
            return web.Response(status=400, text="Missing path")
        abs_p = os.path.abspath(raw) if os.path.isabs(raw) else os.path.abspath(resolve_video_path(raw))
        if not os.path.isfile(abs_p):
            return web.Response(status=404, text="File not found")

        norm_p = os.path.normcase(abs_p)
        in_root = os.path.normcase(os.path.abspath(_get_input_dir()))
        out_root = os.path.normcase(os.path.abspath(_get_output_dir()))
        allowed = (
            norm_p.startswith(in_root)
            or norm_p.startswith(out_root)
            or norm_p in _ALLOWED_OUTPUT_FILES
        )
        if not allowed:
            return web.Response(status=403, text="Forbidden")

        headers = {}
        if request.query.get("download") == "1":
            headers["Content-Disposition"] = _content_disposition_attachment(os.path.basename(abs_p))
        return web.FileResponse(abs_p, headers=headers)

    return True
