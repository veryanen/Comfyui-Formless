"""Standalone Video Merger node & REST routes for Formless Studio.

Supports arbitrary multi-clip drag-and-drop upload, reordering, per-clip enable/disable,
smart mixed-resolution/mixed-FPS/mixed-audio normalization, optional smooth xfade transitions,
lossless fast concat (with automatic smart fallback), and instant one-click merging.
"""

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
from typing import Any, Dict, List, Optional, Tuple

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

logger = logging.getLogger("FormlessStudio.VideoMerge")

MERGE_MODE_OPTIONS = [
    "智能统一拼接 (自动适配尺寸/帧率，推荐)",
    "极速无损直拼 (同规格秒出)",
]

SCALE_MODE_OPTIONS = [
    "等比留黑边 (不裁画面)",
    "等比铺满裁剪 (无黑边)",
]

TRANSITION_OPTIONS = [
    "无转场 (硬切拼接)",
    "叠化转场 0.3s",
    "叠化转场 0.5s",
    "黑场过渡 0.5s",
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
    out_dir = _get_output_dir()
    for cand in (
        os.path.join(in_dir, p),
        os.path.join(in_dir, "formless_video_merge", os.path.basename(p)),
        os.path.join(out_dir, p),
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
                meta["fps"] = _parse_fps(st.get("avg_frame_rate") or st.get("r_frame_rate") or "")
                if meta["duration"] <= 0 and st.get("duration"):
                    try:
                        meta["duration"] = round(float(st["duration"]), 2)
                    except Exception:
                        pass
            elif ctype == "audio":
                meta["has_audio"] = True
    except Exception as exc:
        logger.debug("[Formless Studio/VideoMerge] ffprobe 解析跳过: %s", exc)
    return meta


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024.0 * 1024.0):.2f} MB"
    return f"{num_bytes / 1024.0:.1f} KB"


def _parse_clips_input(clips_json: Any, video_paths_in: Optional[str] = None) -> List[Dict[str, Any]]:
    raw_items: List[Dict[str, Any]] = []

    if video_paths_in and str(video_paths_in).strip():
        txt = str(video_paths_in).strip()
        parsed_in = None
        if txt.startswith("["):
            try:
                parsed_in = json.loads(txt)
            except Exception:
                parsed_in = None
        if isinstance(parsed_in, list):
            for entry in parsed_in:
                if isinstance(entry, dict) and entry.get("path"):
                    raw_items.append(entry)
                elif isinstance(entry, str) and entry.strip():
                    raw_items.append({"path": entry.strip(), "enabled": True})
        else:
            for line in re.split(r"[\r\n;]+", txt):
                line = line.strip()
                if line:
                    raw_items.append({"path": line, "enabled": True})

    if not raw_items and clips_json:
        if isinstance(clips_json, list):
            raw_items = [x for x in clips_json if isinstance(x, dict)]
        else:
            try:
                parsed = json.loads(str(clips_json))
                if isinstance(parsed, list):
                    raw_items = [x for x in parsed if isinstance(x, dict)]
            except Exception:
                raw_items = []

    resolved: List[Dict[str, Any]] = []
    for item in raw_items:
        if item.get("enabled") is False:
            continue
        raw_p = str(item.get("path") or "").strip()
        if not raw_p:
            continue
        abs_p = resolve_video_path(raw_p)
        if not abs_p or not os.path.isfile(abs_p):
            raise FileNotFoundError(f"找不到视频片段：{item.get('name') or raw_p}")
        meta = probe_video_meta(abs_p)
        resolved.append(
            {
                "abs_path": abs_p,
                "name": str(item.get("name") or os.path.basename(abs_p)),
                "duration": max(0.05, float(meta.get("duration") or item.get("duration") or 0.0)),
                "width": int(meta.get("width") or item.get("width") or 0),
                "height": int(meta.get("height") or item.get("height") or 0),
                "fps": float(meta.get("fps") or item.get("fps") or 0.0),
                "has_audio": bool(meta.get("has_audio", False)),
            }
        )
    return resolved


def _parse_transition(transition: str) -> Tuple[Optional[str], float]:
    s = str(transition or "").strip()
    if "黑场" in s:
        m = re.search(r"([0-9.]+)\s*s", s, re.IGNORECASE)
        return ("fadeblack", float(m.group(1)) if m else 0.5)
    if "叠化" in s or "淡入" in s or "fade" in s.lower():
        m = re.search(r"([0-9.]+)\s*s", s, re.IGNORECASE)
        return ("fade", float(m.group(1)) if m else 0.3)
    return (None, 0.0)


def _run_lossless_concat(ffmpeg: str, clips: List[Dict[str, Any]], keep_audio: bool, out_abs: str) -> Tuple[bool, str]:
    fd, list_path = tempfile.mkstemp(prefix="formless_concat_", suffix=".txt")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            for c in clips:
                escaped = c["abs_path"].replace("\\", "/").replace("'", "'\\''")
                f.write(f"file '{escaped}'\n")
        cmd = [ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", list_path]
        if keep_audio:
            cmd += ["-c", "copy"]
        else:
            cmd += ["-an", "-c:v", "copy"]
        cmd += ["-movflags", "+faststart", out_abs]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="ignore", timeout=600)
        ok = res.returncode == 0 and os.path.isfile(out_abs) and os.path.getsize(out_abs) >= 512
        err = " | ".join((res.stderr or "").strip().splitlines()[-3:])
        return ok, err
    finally:
        try:
            os.remove(list_path)
        except OSError:
            pass


def _run_smart_merge(
    ffmpeg: str,
    clips: List[Dict[str, Any]],
    scale_mode: str,
    transition: str,
    keep_audio: bool,
    out_abs: str,
) -> Tuple[bool, str, str]:
    first = clips[0]
    raw_w = first["width"] or next((c["width"] for c in clips if c["width"] > 0), 1280)
    raw_h = first["height"] or next((c["height"] for c in clips if c["height"] > 0), 720)
    target_w = max(2, (int(raw_w) // 2) * 2)
    target_h = max(2, (int(raw_h) // 2) * 2)

    raw_fps = first["fps"] or next((c["fps"] for c in clips if c["fps"] > 0), 30.0)
    target_fps = round(max(12.0, min(60.0, float(raw_fps))), 3)

    is_cover = "铺满" in str(scale_mode or "") or "裁剪" in str(scale_mode or "")
    if is_cover:
        scale_vf = (
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
            f"crop={target_w}:{target_h},setsar=1,fps={target_fps},format=yuv420p,setpts=PTS-STARTPTS"
        )
    else:
        scale_vf = (
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps={target_fps},format=yuv420p,setpts=PTS-STARTPTS"
        )

    any_audio = bool(keep_audio) and any(c["has_audio"] for c in clips)
    xfade_name, req_td = _parse_transition(transition)

    # Guard transition duration against shortest clip so xfade never fails
    min_dur = min(c["duration"] for c in clips)
    use_xfade = bool(xfade_name) and len(clips) >= 2 and min_dur >= 0.45
    td = round(min(req_td, min_dur * 0.4), 3) if use_xfade else 0.0
    if td < 0.1:
        use_xfade = False
        td = 0.0

    cmd: List[str] = [ffmpeg, "-y"]
    for c in clips:
        cmd += ["-i", c["abs_path"]]

    filters: List[str] = []
    for i, c in enumerate(clips):
        filters.append(f"[{i}:v:0]{scale_vf}[v{i}]")
        if any_audio:
            if c["has_audio"]:
                filters.append(
                    f"[{i}:a:0]aresample=44100:async=1,"
                    f"aformat=sample_fmts=fltp:channel_layouts=stereo,"
                    f"atrim=0:{c['duration']:.3f},asetpts=PTS-STARTPTS[a{i}]"
                )
            else:
                filters.append(
                    f"anullsrc=r=44100:cl=stereo:d={c['duration']:.3f},"
                    f"aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a{i}]"
                )

    if len(clips) == 1:
        v_out = "[v0]"
        a_out = "[a0]" if any_audio else None
        mode_note = "智能统一 H.264"
    elif use_xfade:
        cur_v = "[v0]"
        cur_a = "[a0]" if any_audio else None
        cum_dur = clips[0]["duration"]
        for i in range(1, len(clips)):
            offset = max(0.0, cum_dur - td)
            nxt_v = f"[vx{i}]"
            filters.append(
                f"{cur_v}[v{i}]xfade=transition={xfade_name}:duration={td:.3f}:offset={offset:.3f}{nxt_v}"
            )
            cur_v = nxt_v
            if any_audio and cur_a is not None:
                nxt_a = f"[ax{i}]"
                filters.append(f"{cur_a}[a{i}]acrossfade=d={td:.3f}:c1=tri:c2=tri{nxt_a}")
                cur_a = nxt_a
            cum_dur = offset + clips[i]["duration"]
        v_out = cur_v
        a_out = cur_a
        mode_note = f"智能统一 + {transition}"
    else:
        if any_audio:
            pairs = "".join(f"[v{i}][a{i}]" for i in range(len(clips)))
            filters.append(f"{pairs}concat=n={len(clips)}:v=1:a=1[vout][aout]")
            v_out, a_out = "[vout]", "[aout]"
        else:
            v_in = "".join(f"[v{i}]" for i in range(len(clips)))
            filters.append(f"{v_in}concat=n={len(clips)}:v=1:a=0[vout]")
            v_out, a_out = "[vout]", None
        mode_note = "智能统一 H.264"

    cmd += ["-filter_complex", ";".join(filters), "-map", v_out]
    if a_out is not None:
        cmd += ["-map", a_out]
    else:
        cmd += ["-an"]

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
    if a_out is not None:
        cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2"]
    cmd += ["-movflags", "+faststart", out_abs]

    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="ignore", timeout=900)
    ok = res.returncode == 0 and os.path.isfile(out_abs) and os.path.getsize(out_abs) >= 512
    err = " | ".join((res.stderr or "").strip().splitlines()[-4:])
    return ok, err, mode_note


def merge_video_clips(
    clips_json: Any = "[]",
    merge_mode: str = MERGE_MODE_OPTIONS[0],
    scale_mode: str = SCALE_MODE_OPTIONS[0],
    transition: str = TRANSITION_OPTIONS[0],
    keep_audio: bool = True,
    filename_prefix: str = "Formless_Merged",
    save_path: str = "",
    video_paths_in: Optional[str] = None,
) -> Dict[str, Any]:
    """Merge multiple video clips into a single MP4 via ffmpeg."""
    clips = _parse_clips_input(clips_json, video_paths_in)
    if not clips:
        raise ValueError("请先向「视频合并」节点内拖入或添加至少 1 个启用的视频片段。")

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未检测到系统 ffmpeg，无法执行视频合并。")

    out_dir = str(save_path or "").strip()
    if out_dir:
        out_dir = os.path.expanduser(out_dir)
        if not os.path.isabs(out_dir):
            out_dir = os.path.join(_get_output_dir(), out_dir)
    else:
        out_dir = _get_output_dir()
    os.makedirs(out_dir, exist_ok=True)

    prefix = re.sub(r'[\\/:*?"<>|]+', "_", str(filename_prefix or "Formless_Merged").strip()) or "Formless_Merged"
    ts = time.strftime("%Y%m%d_%H%M%S")
    out_name = f"{prefix}_{len(clips)}clips_{ts}.mp4"
    out_abs = os.path.abspath(os.path.join(out_dir, out_name))

    want_copy = "无损" in str(merge_mode or "") or "copy" in str(merge_mode or "").lower()
    xfade_name, _ = _parse_transition(transition)
    if xfade_name and len(clips) >= 2:
        want_copy = False

    mode_used = "极速无损直拼"
    if want_copy:
        ok, err = _run_lossless_concat(ffmpeg, clips, bool(keep_audio), out_abs)
        if not ok:
            logger.warning("[Formless Studio/VideoMerge] 无损直拼不兼容，自动切换为智能统一拼接: %s", err)
            ok, err, mode_used = _run_smart_merge(ffmpeg, clips, scale_mode, transition, bool(keep_audio), out_abs)
            if ok:
                mode_used = "智能统一 H.264 (自动适配)"
        if not ok:
            raise RuntimeError(f"视频合并失败：{err}")
    else:
        ok, err, mode_used = _run_smart_merge(ffmpeg, clips, scale_mode, transition, bool(keep_audio), out_abs)
        if not ok:
            raise RuntimeError(f"视频合并失败：{err}")

    _ALLOWED_OUTPUT_FILES.add(os.path.normcase(out_abs))
    size_bytes = os.path.getsize(out_abs)
    out_meta = probe_video_meta(out_abs)
    out_dur = float(out_meta.get("duration") or sum(c["duration"] for c in clips))

    result_info = {
        "path": out_abs,
        "filename": out_name,
        "duration": round(out_dur, 2),
        "width": out_meta.get("width") or clips[0]["width"] or 0,
        "height": out_meta.get("height") or clips[0]["height"] or 0,
        "fps": out_meta.get("fps") or clips[0]["fps"] or 0.0,
        "clip_count": len(clips),
        "size_bytes": size_bytes,
        "size_text": _format_size(size_bytes),
        "mode": mode_used,
        "has_audio": bool(out_meta.get("has_audio", False)),
    }
    logger.info(
        "[Formless Studio/VideoMerge] 合并完成: %s (%d 段, %.2fs, %s, %s)",
        out_name,
        len(clips),
        out_dur,
        result_info["size_text"],
        mode_used,
    )
    return {
        "ui": {"merge_result": [result_info]},
        "result": (out_abs, float(round(out_dur, 2)), int(len(clips))),
    }


def _content_disposition_attachment(filename: str) -> str:
    clean = os.path.basename(filename or "merged.mp4").replace("\r", "").replace("\n", "")
    ascii_fallback = re.sub(r"[^\x20-\x7e]+", "_", clean).replace('"', "_") or "merged.mp4"
    utf8_quoted = urllib.parse.quote(clean, safe="")
    return f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_quoted}'


def register_video_merge_routes() -> bool:
    """Register /formless/video_merge/{upload,merge,file} endpoints."""
    if PromptServer is None or web is None:
        return False
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return False
    if getattr(server, "_formless_video_merge_routes_registered", False):
        return True
    server._formless_video_merge_routes_registered = True

    @server.routes.post("/formless/video_merge/upload")
    async def upload_videos(request: Any):
        reader = await request.multipart()
        target_dir = os.path.join(_get_input_dir(), "formless_video_merge")
        os.makedirs(target_dir, exist_ok=True)

        uploaded: List[Dict[str, Any]] = []
        async for part in reader:
            if part.name in ("file", "files"):
                orig_name = os.path.basename(part.filename or f"clip_{uuid.uuid4().hex[:6]}.mp4")
                safe_name = f"{uuid.uuid4().hex[:6]}_{orig_name}"
                saved_abs = os.path.join(target_dir, safe_name)
                saved_rel = f"formless_video_merge/{safe_name}"
                with open(saved_abs, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        f.write(chunk)
                if os.path.isfile(saved_abs) and os.path.getsize(saved_abs) > 0:
                    meta = await asyncio.to_thread(probe_video_meta, saved_abs)
                    uploaded.append(
                        {
                            "path": saved_rel,
                            "name": orig_name,
                            "enabled": True,
                            **meta,
                        }
                    )

        if not uploaded:
            return web.json_response({"ok": False, "error": "未接收到有效视频文件"}, status=400)

        return web.json_response({"ok": True, "clips": uploaded})

    @server.routes.post("/formless/video_merge/merge")
    async def merge_now(request: Any):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "无效请求参数"}, status=400)
        try:
            out = await asyncio.to_thread(
                merge_video_clips,
                clips_json=body.get("clips_json", "[]"),
                merge_mode=str(body.get("merge_mode") or MERGE_MODE_OPTIONS[0]),
                scale_mode=str(body.get("scale_mode") or SCALE_MODE_OPTIONS[0]),
                transition=str(body.get("transition") or TRANSITION_OPTIONS[0]),
                keep_audio=bool(body.get("keep_audio", True)),
                filename_prefix=str(body.get("filename_prefix") or "Formless_Merged"),
                save_path=str(body.get("save_path") or ""),
            )
            info = (out.get("ui") or {}).get("merge_result", [None])[0]
            return web.json_response({"ok": True, "result": info})
        except Exception as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=400)

    @server.routes.get("/formless/video_merge/file")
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
