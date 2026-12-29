"""Standalone A/B Video Comparison node & REST routes for Formless Studio.

Supports BOTH:
  1. Wiring upstream A/B videos (IMAGE frame tensors, STRING file paths, ComfyUI VIDEO objects, or VHS filename tuples).
  2. Uploading two custom local videos directly inside the node without running the workflow.
"""

import asyncio
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import uuid
from typing import Any, Dict, Optional

import numpy as np

try:
    import torch
except Exception:
    torch = None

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

logger = logging.getLogger("FormlessStudio.VideoCompare")

_ALLOWED_COMPARE_FILES: set = set()
_VIDEO_EXTS = (".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v")


class AnyVideoType(str):
    """Wildcard ComfyUI socket type accepting IMAGE tensors, VIDEO objects, STRING paths, or VHS_FILENAMES."""

    def __ne__(self, other: object) -> bool:
        return False


ANY_VIDEO = AnyVideoType("*")


def _get_input_dir() -> str:
    base = folder_paths.get_input_directory() if folder_paths is not None else os.path.join(tempfile.gettempdir(), "formless_inputs")
    os.makedirs(base, exist_ok=True)
    return base


def _get_output_dir() -> str:
    base = folder_paths.get_output_directory() if folder_paths is not None else os.path.join(tempfile.gettempdir(), "formless_outputs")
    os.makedirs(base, exist_ok=True)
    return base


def _get_temp_dir() -> str:
    base = folder_paths.get_temp_directory() if folder_paths is not None else os.path.join(tempfile.gettempdir(), "formless_temp")
    os.makedirs(base, exist_ok=True)
    return base


def resolve_compare_path(raw_path: str) -> str:
    if not raw_path:
        return ""
    p = str(raw_path).strip()
    if os.path.isabs(p) and os.path.isfile(p):
        return p
    for root in (_get_input_dir(), _get_output_dir(), _get_temp_dir()):
        cand = os.path.join(root, p)
        if os.path.isfile(cand):
            return cand
        cand2 = os.path.join(root, "formless_video_compare", os.path.basename(p))
        if os.path.isfile(cand2):
            return cand2
    return os.path.join(_get_input_dir(), p)


def _parse_fps(rate_str: str) -> float:
    if not rate_str:
        return 0.0
    s = str(rate_str).strip()
    if "/" in s:
        a, b = s.split("/", 1)
        try:
            den = float(b)
            if den > 0:
                return round(float(a) / den, 2)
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
                meta["fps"] = _parse_fps(st.get("avg_frame_rate") or st.get("r_frame_rate") or "")
                if meta["duration"] <= 0 and st.get("duration"):
                    try:
                        meta["duration"] = round(float(st["duration"]), 2)
                    except Exception:
                        pass
            elif ctype == "audio":
                meta["has_audio"] = True
    except Exception as exc:
        logger.debug("[Formless Studio/VideoCompare] ffprobe 跳过: %s", exc)
    return meta


def _encode_frames_to_temp_mp4(frames_tensor: Any, slot: str, fps: float = 24.0) -> str:
    """Stream an IMAGE batch tensor [T, H, W, C] into a lightweight browser-playable H.264 temp MP4."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到系统 ffmpeg，无法将图像帧序列编码为对比视频。")

    arr_shape = tuple(frames_tensor.shape)
    if len(arr_shape) != 4 or arr_shape[0] <= 0:
        raise ValueError(f"视频 {slot} 输入的帧张量形状无效：{arr_shape}")

    t_count, h, w = int(arr_shape[0]), int(arr_shape[1]), int(arr_shape[2])
    fps_val = max(1.0, min(120.0, float(fps or 24.0)))
    temp_dir = os.path.join(_get_temp_dir(), "formless_video_compare")
    os.makedirs(temp_dir, exist_ok=True)
    out_mp4 = os.path.abspath(os.path.join(temp_dir, f"cmp_{slot}_{uuid.uuid4().hex[:8]}.mp4"))

    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{w}x{h}",
        "-r",
        f"{fps_val:.3f}",
        "-i",
        "-",
    ]
    if (w % 2 != 0) or (h % 2 != 0):
        cmd += ["-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]
    cmd += [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        out_mp4,
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for i in range(t_count):
            frame = frames_tensor[i]
            if hasattr(frame, "detach"):
                np_f = frame.detach().cpu().float().numpy()
            else:
                np_f = np.asarray(frame, dtype=np.float32)
            if np_f.ndim == 2:
                np_f = np.stack([np_f, np_f, np_f], axis=-1)
            elif np_f.shape[-1] > 3:
                np_f = np_f[..., :3]
            u8 = np.clip(np_f * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
            proc.stdin.write(np.ascontiguousarray(u8).tobytes())
        proc.stdin.close()
        stderr_data = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
        ret = proc.wait(timeout=180)
        if ret != 0 or not os.path.isfile(out_mp4):
            tail = " | ".join(stderr_data.strip().splitlines()[-3:])
            raise RuntimeError(f"视频 {slot} 帧序列编码失败：{tail or f'exit={ret}'}")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()

    return out_mp4


def _materialize_video_input(val: Any, slot: str, fps: float = 24.0) -> Optional[str]:
    """Normalize any upstream video input (IMAGE tensor, STRING path, VIDEO object, VHS_FILENAMES) to a local file."""
    if val is None:
        return None

    # 1) Plain file path string
    if isinstance(val, str):
        p = resolve_compare_path(val)
        return os.path.abspath(p) if p and os.path.isfile(p) else None

    # 2) VHS_FILENAMES tuple: (bool, [paths...]) or plain list/tuple of paths
    if isinstance(val, (tuple, list)):
        candidates = []
        if len(val) == 2 and isinstance(val[0], bool) and isinstance(val[1], (list, tuple)):
            candidates = list(val[1])
        else:
            candidates = list(val)
        for item in reversed(candidates):
            if isinstance(item, str) and item.lower().endswith(_VIDEO_EXTS):
                p = resolve_compare_path(item)
                if p and os.path.isfile(p):
                    return os.path.abspath(p)
        for item in reversed(candidates):
            if isinstance(item, str):
                p = resolve_compare_path(item)
                if p and os.path.isfile(p):
                    return os.path.abspath(p)
        return None

    # 3) Dict carrying video path or frames
    if isinstance(val, dict):
        for k in ("path", "video_path", "filepath", "filename", "exported_path"):
            if isinstance(val.get(k), str):
                p = resolve_compare_path(val[k])
                if p and os.path.isfile(p):
                    return os.path.abspath(p)
        if val.get("frames") is not None:
            return _encode_frames_to_temp_mp4(val["frames"], slot=slot, fps=fps)

    # 4) PyTorch tensor / numpy array IMAGE batch [T, H, W, C]
    if (torch is not None and isinstance(val, torch.Tensor)) or isinstance(val, np.ndarray):
        if getattr(val, "ndim", 0) == 4 and val.shape[0] > 0:
            return _encode_frames_to_temp_mp4(val, slot=slot, fps=fps)
        return None

    # 5) ComfyUI native VIDEO object (VideoFromFile / VideoFromComponents)
    if hasattr(val, "get_stream_source"):
        try:
            src = val.get_stream_source()
            if isinstance(src, str) and os.path.isfile(src):
                return os.path.abspath(src)
        except Exception:
            pass
    if hasattr(val, "save_to"):
        temp_dir = os.path.join(_get_temp_dir(), "formless_video_compare")
        os.makedirs(temp_dir, exist_ok=True)
        out_mp4 = os.path.abspath(os.path.join(temp_dir, f"cmp_vid_{slot}_{uuid.uuid4().hex[:8]}.mp4"))
        try:
            val.save_to(out_mp4)
            if os.path.isfile(out_mp4):
                return out_mp4
        except Exception as exc:
            logger.warning("[Formless Studio/VideoCompare] VIDEO 对象导出临时预览失败: %s", exc)

    return None


def prepare_video_compare(
    video_a: Any = None,
    video_b: Any = None,
    upload_a: str = "",
    upload_b: str = "",
    fps: float = 24.0,
) -> Dict[str, Any]:
    """Resolve A/B videos (linked inputs take priority over uploaded custom videos) and return UI payload."""
    path_a = _materialize_video_input(video_a, "A", fps=fps)
    if not path_a and upload_a:
        cand = resolve_compare_path(upload_a)
        if cand and os.path.isfile(cand):
            path_a = os.path.abspath(cand)

    path_b = _materialize_video_input(video_b, "B", fps=fps)
    if not path_b and upload_b:
        cand = resolve_compare_path(upload_b)
        if cand and os.path.isfile(cand):
            path_b = os.path.abspath(cand)

    items = []
    for slot, p, source_kind in (
        ("A", path_a, "linked" if video_a is not None else "upload"),
        ("B", path_b, "linked" if video_b is not None else "upload"),
    ):
        if p and os.path.isfile(p):
            _ALLOWED_COMPARE_FILES.add(os.path.normcase(p))
            meta = probe_video_meta(p)
            clean_name = re.sub(r"^[0-9a-f]{6}_", "", os.path.basename(p))
            items.append(
                {
                    "slot": slot,
                    "path": p,
                    "name": clean_name,
                    "source": source_kind,
                    **meta,
                }
            )

    return {
        "ui": {"compare_videos": items},
        "result": (path_a or "", path_b or ""),
    }


def register_video_compare_routes() -> bool:
    """Register /formless/video_compare/{upload,probe,file} endpoints."""
    if PromptServer is None or web is None:
        return False
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return False
    if getattr(server, "_formless_video_compare_routes_registered", False):
        return True
    server._formless_video_compare_routes_registered = True

    @server.routes.post("/formless/video_compare/upload")
    async def upload_video(request: Any):
        reader = await request.multipart()
        saved_rel = ""
        saved_abs = ""
        orig_name = ""
        slot = "A"

        target_dir = os.path.join(_get_input_dir(), "formless_video_compare")
        os.makedirs(target_dir, exist_ok=True)

        async for part in reader:
            if part.name == "slot":
                val = (await part.text()).strip().upper()
                if val in ("A", "B"):
                    slot = val
            elif part.name == "file":
                orig_name = os.path.basename(part.filename or f"video_{slot}_{uuid.uuid4().hex[:6]}.mp4")
                safe_name = f"{uuid.uuid4().hex[:6]}_{orig_name}"
                saved_abs = os.path.join(target_dir, safe_name)
                saved_rel = f"formless_video_compare/{safe_name}"
                with open(saved_abs, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        f.write(chunk)

        if not saved_abs or not os.path.isfile(saved_abs):
            return web.json_response({"ok": False, "error": "未接收到视频文件"}, status=400)

        _ALLOWED_COMPARE_FILES.add(os.path.normcase(os.path.abspath(saved_abs)))
        meta = await asyncio.to_thread(probe_video_meta, saved_abs)
        return web.json_response(
            {
                "ok": True,
                "slot": slot,
                "path": saved_rel,
                "abs_path": os.path.abspath(saved_abs),
                "name": orig_name,
                **meta,
            }
        )

    @server.routes.post("/formless/video_compare/probe")
    async def probe_video(request: Any):
        try:
            body = await request.json()
        except Exception:
            body = {}
        raw = str(body.get("path") or "").strip()
        abs_p = resolve_compare_path(raw)
        if not abs_p or not os.path.isfile(abs_p):
            return web.json_response({"ok": False, "error": "视频文件不存在"}, status=404)
        meta = await asyncio.to_thread(probe_video_meta, abs_p)
        return web.json_response({"ok": True, "path": raw, **meta})

    @server.routes.get("/formless/video_compare/file")
    async def serve_file(request: Any):
        raw = request.query.get("path", "")
        if not raw:
            return web.Response(status=400, text="Missing path")
        abs_p = os.path.abspath(raw) if os.path.isabs(raw) else os.path.abspath(resolve_compare_path(raw))
        if not os.path.isfile(abs_p):
            return web.Response(status=404, text="File not found")

        norm_p = os.path.normcase(abs_p)
        allowed = (
            norm_p.startswith(os.path.normcase(os.path.abspath(_get_input_dir())))
            or norm_p.startswith(os.path.normcase(os.path.abspath(_get_output_dir())))
            or norm_p.startswith(os.path.normcase(os.path.abspath(_get_temp_dir())))
            or norm_p in _ALLOWED_COMPARE_FILES
        )
        if not allowed:
            return web.Response(status=403, text="Forbidden")

        return web.FileResponse(abs_p)

    return True
