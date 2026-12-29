"""Standalone Video -> MP3 extractor node & REST routes for Formless Studio."""

import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid
from typing import Any, Dict, Tuple

import numpy as np
import torch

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

logger = logging.getLogger("FormlessStudio.VideoToMP3")

BITRATE_OPTIONS = [
    "320k (最高音质)",
    "256k (高清)",
    "192k (标准)",
    "128k (小体积)",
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
    cand = os.path.join(in_dir, p)
    if os.path.isfile(cand):
        return cand
    cand2 = os.path.join(in_dir, "formless_video_mp3", os.path.basename(p))
    if os.path.isfile(cand2):
        return cand2
    return cand


def probe_duration_sec(path: str) -> float:
    if not path or not os.path.isfile(path):
        return 0.0
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            out = subprocess.check_output(
                [
                    ffprobe,
                    "-v",
                    "error",
                    "-show_entries",
                    "format=duration",
                    "-of",
                    "default=noprint_wrappers=1:nokey=1",
                    path,
                ],
                stderr=subprocess.DEVNULL,
                timeout=10,
            ).decode("utf-8", errors="ignore").strip()
            if out:
                return round(float(out), 2)
        except Exception:
            pass
    return 0.0


def _decode_mp3_to_audio_tensor(mp3_path: str, target_sr: int = 44100) -> Dict[str, Any]:
    """Decode generated MP3 back into ComfyUI AUDIO tensor [1, 2, N] so node can also wire downstream."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg and os.path.isfile(mp3_path):
        try:
            raw = subprocess.check_output(
                [
                    ffmpeg,
                    "-v",
                    "error",
                    "-i",
                    mp3_path,
                    "-f",
                    "f32le",
                    "-ac",
                    "2",
                    "-ar",
                    str(target_sr),
                    "-",
                ],
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
            arr = np.frombuffer(raw, dtype=np.float32)
            if arr.size >= 2:
                arr = arr[: (arr.size // 2) * 2].reshape(-1, 2).T.copy()  # [2, N]
                return {"waveform": torch.from_numpy(arr).unsqueeze(0), "sample_rate": target_sr}
        except Exception as exc:
            logger.debug("[Formless Studio/VideoToMP3] 音频张量解码跳过: %s", exc)
    return {"waveform": torch.zeros((1, 2, target_sr), dtype=torch.float32), "sample_rate": target_sr}


def convert_video_to_mp3(
    video_path: str,
    bitrate: str = BITRATE_OPTIONS[0],
    start_sec: float = 0.0,
    end_sec: float = 0.0,
    filename_prefix: str = "Formless_Audio",
    save_path: str = "",
) -> Dict[str, Any]:
    """Extract stereo 44.1kHz MP3 audio from an uploaded video file via ffmpeg."""
    src_abs = resolve_video_path(video_path)
    if not src_abs or not os.path.isfile(src_abs):
        raise FileNotFoundError("请先在「视频转 MP3」节点内点击或拖入要转换的视频文件。")

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到系统 ffmpeg，无法执行视频转 MP3。")

    m_br = re.search(r"(\d+k)", str(bitrate or "320k"), re.IGNORECASE)
    br_flag = m_br.group(1).lower() if m_br else "320k"

    s = max(0.0, float(start_sec or 0.0))
    e = float(end_sec or 0.0)
    dur_arg = max(0.1, e - s) if e > s else None

    out_dir = str(save_path or "").strip()
    if out_dir:
        out_dir = os.path.expanduser(out_dir)
        if not os.path.isabs(out_dir):
            out_dir = os.path.join(_get_output_dir(), out_dir)
    else:
        out_dir = _get_output_dir()
    os.makedirs(out_dir, exist_ok=True)

    prefix = re.sub(r'[\\/:*?"<>|]+', "_", str(filename_prefix or "Formless_Audio").strip()) or "Formless_Audio"
    ts = time.strftime("%Y%m%d_%H%M%S")
    stem = os.path.splitext(os.path.basename(src_abs))[0]
    stem = re.sub(r"^[0-9a-f]{6}_", "", stem)[:32]
    stem = re.sub(r'[\\/:*?"<>|]+', "_", stem) or "video"
    out_name = f"{prefix}_{stem}_{ts}.mp3"
    out_abs = os.path.abspath(os.path.join(out_dir, out_name))

    cmd = [ffmpeg, "-y"]
    if s > 0.0:
        cmd += ["-ss", f"{s:.3f}"]
    cmd += ["-i", src_abs]
    if dur_arg is not None:
        cmd += ["-t", f"{dur_arg:.3f}"]
    cmd += [
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        br_flag,
        "-ar",
        "44100",
        "-ac",
        "2",
        out_abs,
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="ignore", timeout=120)
    if res.returncode != 0 or not os.path.isfile(out_abs):
        err_tail = (res.stderr or "").strip().splitlines()[-3:]
        detail = " | ".join(err_tail) if err_tail else f"exit={res.returncode}"
        raise RuntimeError(f"视频转 MP3 失败（请确认原视频包含音轨）：{detail}")

    _ALLOWED_OUTPUT_FILES.add(os.path.normcase(out_abs))
    size_kb = round(os.path.getsize(out_abs) / 1024.0, 1)
    duration = probe_duration_sec(out_abs)
    audio_dict = _decode_mp3_to_audio_tensor(out_abs)

    logger.info("[Formless Studio/VideoToMP3] 转换完成: %s (%.1fs, %.1f KB, %s)", out_name, duration, size_kb, br_flag)
    return {
        "ui": {
            "mp3_result": [
                {
                    "path": out_abs,
                    "filename": out_name,
                    "duration": duration,
                    "size_kb": size_kb,
                    "bitrate": br_flag,
                }
            ]
        },
        "result": (audio_dict, out_abs),
    }


def register_video_mp3_routes() -> bool:
    """Register /formless/video_mp3/upload and /formless/video_mp3/file endpoints."""
    if PromptServer is None or web is None:
        return False
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return False
    if getattr(server, "_formless_video_mp3_routes_registered", False):
        return True
    server._formless_video_mp3_routes_registered = True

    @server.routes.post("/formless/video_mp3/upload")
    async def upload_video(request: Any):
        reader = await request.multipart()
        saved_rel = ""
        saved_abs = ""
        orig_name = ""

        target_dir = os.path.join(_get_input_dir(), "formless_video_mp3")
        os.makedirs(target_dir, exist_ok=True)

        async for part in reader:
            if part.name == "file":
                orig_name = os.path.basename(part.filename or f"video_{uuid.uuid4().hex[:6]}.mp4")
                safe_name = f"{uuid.uuid4().hex[:6]}_{orig_name}"
                saved_abs = os.path.join(target_dir, safe_name)
                saved_rel = f"formless_video_mp3/{safe_name}"
                with open(saved_abs, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        f.write(chunk)

        if not saved_abs or not os.path.isfile(saved_abs):
            return web.json_response({"ok": False, "error": "未接收到视频文件"}, status=400)

        dur = probe_duration_sec(saved_abs)
        return web.json_response(
            {
                "ok": True,
                "path": saved_rel,
                "name": orig_name,
                "duration": dur,
            }
        )

    @server.routes.get("/formless/video_mp3/file")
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
            fname = os.path.basename(abs_p).replace('"', "_")
            headers["Content-Disposition"] = f'attachment; filename="{fname}"'
        return web.FileResponse(abs_p, headers=headers)

    return True
