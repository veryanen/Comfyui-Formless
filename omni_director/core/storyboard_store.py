"""
Persistent Tree-Structured Storyboard Store & Seamless AV Export Engine for MiniMax H3.
Supports unlimited segment continuation, arbitrary branch/reshoot, root latent caching (for zero color drift),
and seamless overlap crossfade MP4 export (with optional original lossless audio master mux for MV / Digital Human).
"""

import base64
import gc
import io
import json
import logging
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image
import torch

from .anti_drift import stitch_audio_seamless, stitch_video_frames_seamless
from .h3_bridge import H3_AUDIO_SR, H3_FPS
from .media_trim import trim_video_to_comfy
from .post_refine import UPSCALE_MODES, run_post_refinement

logger = logging.getLogger("H3OmniDirector.Storyboard")


def _get_output_dir() -> str:
    try:
        import folder_paths

        base = folder_paths.get_output_directory()
    except Exception:
        base = os.path.join(tempfile.gettempdir(), "h3_omni_outputs")
    out = os.path.join(base, "H3_OmniDirector")
    os.makedirs(out, exist_ok=True)
    return out


def _encode_thumb(frames: Optional[torch.Tensor]) -> str:
    """Create a small JPEG data-URI thumbnail from a segment's representative frame."""
    if frames is None or not isinstance(frames, torch.Tensor) or frames.shape[0] == 0:
        return ""
    mid_idx = min(frames.shape[0] - 1, max(0, frames.shape[0] // 4))
    arr = (frames[mid_idx].detach().clamp(0.0, 1.0).cpu().numpy() * 255.0).astype(np.uint8)
    img = Image.fromarray(arr, mode="RGB")
    img.thumbnail((256, 256), Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=80)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def export_av_to_mp4(
    frames: torch.Tensor,
    audio_waveform: Optional[torch.Tensor],
    output_path: str,
    fps: int = H3_FPS,
    sample_rate: int = H3_AUDIO_SR,
    external_audio_path: Optional[str] = None,
    preset: str = "medium",
) -> str:
    """Write video frames [T, H, W, 3] and stereo audio [1, C, N] (or external master audio) to MP4 via ffmpeg."""
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        # Fallback: save frames as animated WebP if ffmpeg is missing
        fallback_path = os.path.splitext(output_path)[0] + ".webp"
        pil_frames = [
            Image.fromarray((frames[i].detach().clamp(0, 1).cpu().numpy() * 255).astype(np.uint8), mode="RGB")
            for i in range(frames.shape[0])
        ]
        if pil_frames:
            pil_frames[0].save(fallback_path, save_all=True, append_images=pil_frames[1:], duration=int(1000 / fps), loop=0)
        return fallback_path

    t_len, h, w, _ = frames.shape
    raw_u8 = (frames.detach().clamp(0.0, 1.0).cpu().numpy() * 255.0).astype(np.uint8).tobytes()

    tmp_audio_wav: Optional[str] = None
    audio_input_path = external_audio_path if (external_audio_path and os.path.exists(external_audio_path)) else None
    if audio_input_path is None and audio_waveform is not None:
        import wave

        tmp_audio_wav = os.path.join(tempfile.gettempdir(), f"h3_mux_{uuid.uuid4().hex[:8]}.wav")
        wf = audio_waveform.detach().cpu().float()
        if wf.ndim == 3:
            wf = wf[0]
        if wf.shape[0] == 1:
            wf = wf.repeat(2, 1)
        pcm = (wf.clamp(-1.0, 1.0).T.numpy() * 32767.0).astype(np.int16)
        with wave.open(tmp_audio_wav, "wb") as wfile:
            wfile.setnchannels(pcm.shape[1])
            wfile.setsampwidth(2)
            wfile.setframerate(int(sample_rate))
            wfile.writeframes(pcm.tobytes())
        audio_input_path = tmp_audio_wav

    try:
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
            str(fps),
            "-i",
            "-",
        ]
        if audio_input_path:
            cmd += ["-i", audio_input_path, "-map", "0:v:0", "-map", "1:a:0", "-shortest"]
        cmd += [
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "17",
            "-preset",
            preset,
        ]
        if audio_input_path:
            cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", str(sample_rate)]
        cmd.append(output_path)

        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        _, stderr = proc.communicate(input=raw_u8, timeout=180)
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg mux failed: {stderr.decode(errors='ignore')[:400]}")
        return output_path
    finally:
        if tmp_audio_wav and os.path.exists(tmp_audio_wav):
            try:
                os.remove(tmp_audio_wav)
            except OSError:
                pass


def _encode_thumb_from_mp4(mp4_path: str) -> str:
    """Extract a lightweight JPEG data-URI thumbnail from an existing segment MP4 via ffmpeg."""
    if not mp4_path or not os.path.isfile(mp4_path):
        return ""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return ""
    try:
        raw = subprocess.check_output(
            [
                ffmpeg,
                "-v",
                "error",
                "-ss",
                "0.4",
                "-i",
                mp4_path,
                "-vframes",
                "1",
                "-vf",
                "scale='min(256,iw)':-2",
                "-f",
                "image2pipe",
                "-vcodec",
                "mjpeg",
                "-q:v",
                "5",
                "-",
            ],
            stderr=subprocess.DEVNULL,
            timeout=8,
        )
        if raw:
            return "data:image/jpeg;base64," + base64.b64encode(raw).decode("ascii")
    except Exception:
        pass
    return ""


class StoryboardManager:
    """In-memory + disk-persisted storyboard manager for multi-segment H3 continuation (survives ComfyUI restarts)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, Dict[str, Any]] = {}

    def _state_file(self, sid: str) -> str:
        return os.path.join(_get_output_dir(), sid, "storyboard_state.json")

    def _save_session_state(self, sess: Dict[str, Any]) -> None:
        try:
            sid = sess["session_id"]
            st_path = self._state_file(sid)
            os.makedirs(os.path.dirname(st_path), exist_ok=True)
            payload = {
                "session_id": sid,
                "selected_segment_id": sess.get("selected_segment_id"),
                "order": list(sess.get("order", [])),
                "segments": {
                    k: {
                        "id": v["id"],
                        "parent_id": v.get("parent_id"),
                        "created_at": v.get("created_at", 0.0),
                        "num_frames": v.get("num_frames", 0),
                        "duration_sec": v.get("duration_sec", 0.0),
                        "overlap_pixel_frames": v.get("overlap_pixel_frames", 0),
                        "seed": v.get("seed", 0),
                        "scene_mode": v.get("scene_mode", ""),
                        "category": v.get("category", ""),
                        "gen_elapsed_sec": v.get("gen_elapsed_sec", 0.0),
                        "engine_label": v.get("engine_label", ""),
                        "prompt_text": v.get("prompt_text", ""),
                        "time_offset_sec": v.get("time_offset_sec", 0.0),
                        "prompt_sections": v.get("prompt_sections", {}),
                        "drift_metrics": v.get("drift_metrics", {}),
                        "thumbnail": v.get("thumbnail", ""),
                        "clip_path": v.get("clip_path", ""),
                    }
                    for k, v in sess.get("segments", {}).items()
                },
            }
            tmp = st_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(tmp, st_path)
        except Exception as exc:
            logger.debug(f"[H3OmniDirector] 保存故事板状态跳过: {exc}")

    def _load_or_recover_session(self, sid: str) -> Dict[str, Any]:
        sess: Dict[str, Any] = {
            "session_id": sid,
            "selected_segment_id": None,
            "root_stats": None,
            "segments": {},
            "order": [],
        }
        st_path = self._state_file(sid)
        if os.path.isfile(st_path):
            try:
                with open(st_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                segs_raw = data.get("segments") or {}
                order_raw = data.get("order") or list(segs_raw.keys())
                for seg_id in order_raw:
                    rec = segs_raw.get(seg_id)
                    if not isinstance(rec, dict):
                        continue
                    cpath = rec.get("clip_path", "")
                    if not cpath or not os.path.isfile(cpath):
                        continue
                    sess["segments"][seg_id] = {
                        "id": seg_id,
                        "parent_id": rec.get("parent_id"),
                        "created_at": float(rec.get("created_at", 0.0) or 0.0),
                        "num_frames": int(rec.get("num_frames", 0) or 0),
                        "duration_sec": float(rec.get("duration_sec", 0.0) or 0.0),
                        "overlap_pixel_frames": int(rec.get("overlap_pixel_frames", 0) or 0),
                        "seed": int(rec.get("seed", 0) or 0),
                        "scene_mode": str(rec.get("scene_mode", "")),
                        "category": str(rec.get("category", "")),
                        "gen_elapsed_sec": float(rec.get("gen_elapsed_sec", 0.0) or 0.0),
                        "engine_label": str(rec.get("engine_label", "")),
                        "prompt_text": str(rec.get("prompt_text", "")),
                        "time_offset_sec": float(rec.get("time_offset_sec", 0.0) or 0.0),
                        "prompt_sections": dict(rec.get("prompt_sections") or {}),
                        "drift_metrics": dict(rec.get("drift_metrics") or {}),
                        "thumbnail": rec.get("thumbnail") or _encode_thumb_from_mp4(cpath),
                        "clip_path": cpath,
                        "disk_backed": True,
                        "_frames_cpu": None,
                        "_audio_cpu": None,
                        "_tail_frames_u8": None,
                        "_tail_audio_cpu": None,
                        "_av_latent_cpu": None,
                    }
                    sess["order"].append(seg_id)
                sel = data.get("selected_segment_id")
                if sel in sess["segments"]:
                    sess["selected_segment_id"] = sel
                elif sess["order"]:
                    sess["selected_segment_id"] = sess["order"][-1]
                return sess
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] 读取故事板缓存失败 ({exc})，尝试自动恢复片段。")

        # 兼容旧版：若无 storyboard_state.json 但目录已有 seg_1..seg_N.mp4，自动按时间线恢复最新一批连拍链！
        sess_dir = os.path.join(_get_output_dir(), sid)
        if os.path.isdir(sess_dir):
            import re

            parsed = []
            for fname in os.listdir(sess_dir):
                m = re.match(r"^seg_(\d+)_([0-9a-fA-F]+)\.mp4$", fname)
                if not m:
                    continue
                fpath = os.path.join(sess_dir, fname)
                if os.path.isfile(fpath) and os.path.getsize(fpath) > 4096:
                    parsed.append((os.path.getmtime(fpath), int(m.group(1)), os.path.splitext(fname)[0], fpath))
            if parsed:
                parsed.sort(key=lambda x: x[0])
                # 找到最近一次的 seg_1，并顺着时间线接上紧随其后的 seg_2, seg_3...
                seg1_indices = [i for i, item in enumerate(parsed) if item[1] == 1]
                if seg1_indices:
                    start_i = seg1_indices[-1]
                    chain_files = []
                    expected_idx = 1
                    for item in parsed[start_i:]:
                        if item[1] == expected_idx:
                            chain_files.append(item)
                            expected_idx += 1
                    if chain_files:
                        from .media_trim import probe_media_duration

                        prev_id: Optional[str] = None
                        for mtime, idx_num, seg_id, fpath in chain_files:
                            dur = round(float(probe_media_duration(fpath) or 0.0), 2)
                            sess["segments"][seg_id] = {
                                "id": seg_id,
                                "parent_id": prev_id,
                                "created_at": mtime,
                                "num_frames": int(round(dur * H3_FPS)),
                                "duration_sec": dur,
                                "overlap_pixel_frames": 0 if prev_id is None else 39,
                                "seed": 0,
                                "scene_mode": "",
                                "category": "",
                                "gen_elapsed_sec": 0.0,
                                "engine_label": "已恢复片段",
                                "prompt_sections": {},
                                "drift_metrics": {},
                                "thumbnail": _encode_thumb_from_mp4(fpath),
                                "clip_path": fpath,
                                "disk_backed": True,
                                "_frames_cpu": None,
                                "_audio_cpu": None,
                                "_tail_frames_u8": None,
                                "_tail_audio_cpu": None,
                                "_av_latent_cpu": None,
                            }
                            sess["order"].append(seg_id)
                            prev_id = seg_id
                        sess["selected_segment_id"] = prev_id
                        self._save_session_state(sess)
                        logger.info(f"[H3OmniDirector] 已从磁盘自动恢复故事板「{sid}」最近 {len(chain_files)} 段片段。")
        return sess

    def _ensure_session(self, session_id: str) -> Dict[str, Any]:
        sid = (session_id or "default").strip() or "default"
        if sid not in self._sessions:
            self._sessions[sid] = self._load_or_recover_session(sid)
        return self._sessions[sid]

    def reset_session(self, session_id: str) -> None:
        with self._lock:
            sid = (session_id or "default").strip() or "default"
            empty_sess = {
                "session_id": sid,
                "selected_segment_id": None,
                "root_stats": None,
                "segments": {},
                "order": [],
            }
            self._sessions[sid] = empty_sess
            self._save_session_state(empty_sess)

    def add_or_replace_segment(
        self,
        session_id: str,
        parent_id: Optional[str],
        frames: torch.Tensor,
        audio_waveform: Optional[torch.Tensor],
        av_latent_samples: Any,
        prompt_sections: Dict[str, str],
        seed: int,
        overlap_pixel_frames: int,
        drift_metrics: Dict[str, float],
        root_stats: Optional[Dict[str, Any]] = None,
        replace_segment_id: Optional[str] = None,
        scene_mode: str = "",
        category: str = "",
        gen_elapsed_sec: float = 0.0,
        engine_label: str = "",
        prompt_text: str = "",
        time_offset_sec: float = 0.0,
    ) -> Dict[str, Any]:
        with self._lock:
            sess = self._ensure_session(session_id)
            if root_stats is not None and (sess["root_stats"] is None or parent_id is None):
                sess["root_stats"] = root_stats

            seg_id = replace_segment_id if (replace_segment_id and replace_segment_id in sess["segments"]) else f"seg_{len(sess['order']) + 1}_{uuid.uuid4().hex[:5]}"
            out_dir = os.path.join(_get_output_dir(), sess["session_id"])
            os.makedirs(out_dir, exist_ok=True)
            clip_path = os.path.join(out_dir, f"{seg_id}.mp4")
            try:
                saved_path = export_av_to_mp4(frames, audio_waveform, clip_path, preset="veryfast")
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] Segment MP4 preview export warning: {exc}")
                saved_path = ""

            # Zero-RAM-Growth disk-backed storage:
            # Once the segment MP4 is safely written to disk, evict full float32 frames (1~3 GB each!)
            # and retain ONLY compact uint8 tail frames (<=96 frames, ~35-95 MB) + 4.5s tail audio (<1 MB)
            # needed for instant zero-I/O continuation/branching from any card.
            disk_backed = bool(saved_path and saved_path.endswith(".mp4") and os.path.exists(saved_path))
            tail_frames_u8 = None
            tail_audio_cpu = None
            if frames is not None and frames.shape[0] > 0:
                tail_n = min(int(frames.shape[0]), max(96, int(overlap_pixel_frames) + 12))
                tail_frames_u8 = (
                    (frames[-tail_n:].detach().clamp(0.0, 1.0).cpu() * 255.0).round().to(torch.uint8)
                )
            if audio_waveform is not None:
                tail_aud_n = min(int(audio_waveform.shape[-1]), int(H3_AUDIO_SR * 4.5))
                tail_audio_cpu = audio_waveform[..., -tail_aud_n:].detach().cpu().float()

            seg_record = {
                "id": seg_id,
                "parent_id": parent_id,
                "created_at": time.time(),
                "num_frames": int(frames.shape[0]) if frames is not None else 0,
                "duration_sec": round((frames.shape[0] / float(H3_FPS)) if frames is not None else 0.0, 2),
                "overlap_pixel_frames": int(overlap_pixel_frames),
                "seed": int(seed),
                "scene_mode": scene_mode,
                "category": category,
                "gen_elapsed_sec": round(max(0.0, float(gen_elapsed_sec or 0.0)), 1),
                "engine_label": str(engine_label or ""),
                "prompt_text": str(prompt_text or ""),
                "time_offset_sec": round(max(0.0, float(time_offset_sec or 0.0)), 3),
                "prompt_sections": dict(prompt_sections),
                "drift_metrics": dict(drift_metrics),
                "thumbnail": _encode_thumb(frames),
                "clip_path": saved_path,
                "disk_backed": disk_backed,
                # Full frames/audio kept in RAM ONLY if disk MP4 export was unavailable
                "_frames_cpu": None if disk_backed else (frames.detach().cpu() if frames is not None else None),
                "_audio_cpu": None if disk_backed else (audio_waveform.detach().cpu() if audio_waveform is not None else None),
                "_tail_frames_u8": tail_frames_u8,
                "_tail_audio_cpu": tail_audio_cpu,
                "_av_latent_cpu": av_latent_samples,
            }
            sess["segments"][seg_id] = seg_record
            if seg_id not in sess["order"]:
                sess["order"].append(seg_id)
            sess["selected_segment_id"] = seg_id
            self._save_session_state(sess)
            if disk_backed:
                gc.collect()
            return self._public_meta(seg_record)

    def get_segment_tail_media(
        self, seg: Dict[str, Any], max_pixel_frames: int = 90
    ) -> Tuple[Optional[torch.Tensor], Optional[torch.Tensor]]:
        """Return compact continuation tail `(frames_f32 [T,H,W,3], audio_f32 [1,C,N])` without loading full segment."""
        frames_out: Optional[torch.Tensor] = None
        audio_out: Optional[torch.Tensor] = None
        if seg.get("_tail_frames_u8") is not None:
            t_u8 = seg["_tail_frames_u8"]
            frames_out = t_u8[-min(int(t_u8.shape[0]), int(max_pixel_frames)) :].float() / 255.0
        elif seg.get("_frames_cpu") is not None:
            fc = seg["_frames_cpu"]
            frames_out = fc[-min(int(fc.shape[0]), int(max_pixel_frames)) :]
        elif seg.get("clip_path") and os.path.exists(seg["clip_path"]):
            loaded_f, loaded_a = self.load_segment_media(seg)
            if loaded_f is not None:
                frames_out = loaded_f[-min(int(loaded_f.shape[0]), int(max_pixel_frames)) :]
            audio_out = loaded_a

        if audio_out is None:
            if seg.get("_tail_audio_cpu") is not None:
                audio_out = seg["_tail_audio_cpu"]
            elif seg.get("_audio_cpu") is not None:
                audio_out = seg["_audio_cpu"]
        return frames_out, audio_out

    def load_segment_media(self, seg: Dict[str, Any]) -> Tuple[Optional[torch.Tensor], Optional[torch.Tensor]]:
        """Load full frames & audio for a segment (from RAM if present, else stream-decoded from disk MP4)."""
        if seg.get("_frames_cpu") is not None:
            return seg["_frames_cpu"], seg.get("_audio_cpu")
        cpath = seg.get("clip_path", "")
        if cpath and os.path.exists(cpath):
            vinfo = trim_video_to_comfy(cpath, 0.0, 0.0, target_fps=H3_FPS, keep_audio=True, max_width=4096)
            vf = vinfo.get("frames")
            af = vinfo["audio"]["waveform"] if vinfo.get("audio") is not None else seg.get("_tail_audio_cpu")
            return vf, af
        if seg.get("_tail_frames_u8") is not None:
            return seg["_tail_frames_u8"].float() / 255.0, seg.get("_tail_audio_cpu")
        return None, seg.get("_tail_audio_cpu")

    def _public_meta(self, seg: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "id": seg["id"],
            "parent_id": seg["parent_id"],
            "num_frames": seg["num_frames"],
            "duration_sec": seg["duration_sec"],
            "overlap_pixel_frames": seg["overlap_pixel_frames"],
            "seed": seg["seed"],
            "scene_mode": seg["scene_mode"],
            "category": seg["category"],
            "gen_elapsed_sec": seg.get("gen_elapsed_sec", 0.0),
            "engine_label": seg.get("engine_label", ""),
            "prompt_text": seg.get("prompt_text", ""),
            "time_offset_sec": seg.get("time_offset_sec", 0.0),
            "drift_metrics": seg["drift_metrics"],
            "thumbnail": seg["thumbnail"],
            "clip_path": seg["clip_path"],
            "summary": seg["prompt_sections"].get("summary", "")[:120],
        }

    def select_segment(self, session_id: str, seg_id: str) -> bool:
        with self._lock:
            sess = self._ensure_session(session_id)
            if seg_id in sess["segments"]:
                sess["selected_segment_id"] = seg_id
                self._save_session_state(sess)
                return True
            return False

    def delete_segment(self, session_id: str, seg_id: str) -> bool:
        with self._lock:
            sess = self._ensure_session(session_id)
            if seg_id not in sess["segments"]:
                return False
            sess["segments"].pop(seg_id, None)
            if seg_id in sess["order"]:
                sess["order"].remove(seg_id)
            if sess["selected_segment_id"] == seg_id:
                sess["selected_segment_id"] = sess["order"][-1] if sess["order"] else None
            if not sess["order"]:
                sess["root_stats"] = None
            self._save_session_state(sess)
            return True

    def get_continuation_context(self, session_id: str, target_seg_id: Optional[str] = None) -> Dict[str, Any]:
        """Return parent segment's AV latent, root_stats, and prompt anchors for zero-drift continuation."""
        with self._lock:
            sess = self._ensure_session(session_id)
            sid = target_seg_id or sess["selected_segment_id"]
            if not sid or sid not in sess["segments"]:
                return {"has_parent": False}
            seg = sess["segments"][sid]
            return {
                "has_parent": True,
                "parent_id": sid,
                "parent_grandparent_id": seg.get("parent_id"),
                "av_latent": seg["_av_latent_cpu"],
                "root_stats": sess["root_stats"],
                "prompt_sections": dict(seg["prompt_sections"]),
                "prompt_text": seg.get("prompt_text", ""),
                "time_offset_sec": float(seg.get("time_offset_sec", 0.0) or 0.0),
                "num_frames": int(seg.get("num_frames", 0) or 0),
                "overlap_pixel_frames": seg["overlap_pixel_frames"],
            }

    def resolve_branch_leaf(self, session_id: str, start_seg_id: Optional[str] = None) -> Optional[str]:
        """Walk forward to the latest descendant leaf so 'Export Full MP4' never silently drops trailing segments."""
        with self._lock:
            sess = self._ensure_session(session_id)
            cur = start_seg_id or sess["selected_segment_id"]
            if not cur or cur not in sess["segments"]:
                return sess["order"][-1] if sess["order"] else None
            visited = {cur}
            while True:
                children = [
                    sid
                    for sid in sess["order"]
                    if sid in sess["segments"]
                    and sess["segments"][sid].get("parent_id") == cur
                    and sid not in visited
                ]
                if not children:
                    break
                cur = children[-1]
                visited.add(cur)
            return cur

    def get_lineage(self, session_id: str, leaf_seg_id: Optional[str] = None) -> List[Dict[str, Any]]:
        """Trace root -> ... -> leaf segment lineage cleanly for tree-structured seamless stitching."""
        with self._lock:
            sess = self._ensure_session(session_id)
            cur = leaf_seg_id or sess["selected_segment_id"]
            if not cur or cur not in sess["segments"]:
                return []
            chain = []
            visited = set()
            while cur and cur in sess["segments"] and cur not in visited:
                visited.add(cur)
                seg = sess["segments"][cur]
                chain.append(seg)
                cur = seg.get("parent_id")
            chain.reverse()
            return chain

    def get_session_overview(self, session_id: str) -> Dict[str, Any]:
        with self._lock:
            sess = self._ensure_session(session_id)
            cards = [self._public_meta(sess["segments"][sid]) for sid in sess["order"] if sid in sess["segments"]]
            return {
                "session_id": sess["session_id"],
                "selected_segment_id": sess["selected_segment_id"],
                "segment_count": len(cards),
                "has_root_anchor": sess["root_stats"] is not None,
                "segments": cards,
            }

    def stitch_and_export_lineage(
        self,
        session_id: str,
        leaf_seg_id: Optional[str] = None,
        crossfade_frames: int = 8,
        external_audio_path: Optional[str] = None,
        export_filename: str = "",
        enable_face_fix: bool = False,
        face_fix_strength: float = 0.75,
        upscale_mode: str = UPSCALE_MODES[0],
        return_tensors: bool = True,
    ) -> Dict[str, Any]:
        """
        Memory-safe streaming seamless stitcher & exporter:
        Streams 1 segment at a time directly into ffmpeg stdin with exact cosine boundary crossfade
        so chaining 10~30+ segments at 768P never exhausts 32GB system RAM.
        """
        if leaf_seg_id is None:
            leaf_seg_id = self.resolve_branch_leaf(session_id)
        chain = self.get_lineage(session_id, leaf_seg_id=leaf_seg_id)
        if not chain:
            return {"ok": False, "error": "当前故事板为空，尚未生成任何视频片段。"}

        out_dir = _get_output_dir()
        fname = export_filename.strip() or f"H3_Omni_{session_id}_{int(time.time())}.mp4"
        if not fname.endswith(".mp4"):
            fname += ".mp4"
        out_path = os.path.join(out_dir, fname)

        do_refine = bool(enable_face_fix or (upscale_mode and "关闭" not in upscale_mode))
        ffmpeg = shutil.which("ffmpeg")

        # Streaming ffmpeg pipe path (constant O(1) RAM regardless of segment count!)
        if ffmpeg and (not return_tensors or len(chain) >= 2):
            import wave

            # Pass 1: Stitch stereo audio (very compact: ~15 MB/min)
            stitched_a: Optional[torch.Tensor] = None
            ext_valid = bool(external_audio_path and os.path.exists(external_audio_path))
            if not ext_valid:
                for idx, seg in enumerate(chain):
                    af = seg.get("_audio_cpu")
                    if af is None and seg.get("clip_path") and os.path.exists(seg["clip_path"]):
                        try:
                            from .media_trim import trim_audio_to_comfy

                            af = trim_audio_to_comfy(seg["clip_path"], 0.0, 0.0, target_sr=H3_AUDIO_SR)["waveform"]
                        except Exception:
                            af = seg.get("_tail_audio_cpu")
                    if idx == 0:
                        stitched_a = af
                    else:
                        ov = seg.get("overlap_pixel_frames", 39)
                        stitched_a = stitch_audio_seamless(
                            stitched_a, af, overlap_seconds=ov / float(H3_FPS), sample_rate=H3_AUDIO_SR
                        )

            tmp_audio_wav: Optional[str] = None
            audio_input_path = external_audio_path if ext_valid else None
            if audio_input_path is None and stitched_a is not None:
                tmp_audio_wav = os.path.join(tempfile.gettempdir(), f"h3_stream_mux_{uuid.uuid4().hex[:8]}.wav")
                wf = stitched_a.detach().cpu().float()
                if wf.ndim == 3:
                    wf = wf[0]
                if wf.shape[0] == 1:
                    wf = wf.repeat(2, 1)
                pcm = (wf.clamp(-1.0, 1.0).T.numpy() * 32767.0).astype(np.int16)
                with wave.open(tmp_audio_wav, "wb") as wfile:
                    wfile.setnchannels(pcm.shape[1])
                    wfile.setsampwidth(2)
                    wfile.setframerate(int(H3_AUDIO_SR))
                    wfile.writeframes(pcm.tobytes())
                audio_input_path = tmp_audio_wav

            proc = None
            tmp_ffmpeg_err = os.path.join(tempfile.gettempdir(), f"h3_fferr_{uuid.uuid4().hex[:8]}.log")
            fferr_file = None
            total_written = 0
            refine_report = "未开启精修/超分"
            preview_frame: Optional[torch.Tensor] = None
            pending_tail: Optional[torch.Tensor] = None
            target_hw: Optional[Tuple[int, int]] = None

            def _write_chunk(chunk_f32: torch.Tensor) -> None:
                nonlocal total_written
                if chunk_f32 is None or chunk_f32.shape[0] == 0:
                    return
                raw = (chunk_f32.detach().clamp(0.0, 1.0).cpu().numpy() * 255.0).astype(np.uint8).tobytes()
                try:
                    proc.stdin.write(raw)
                except BrokenPipeError as bpe:
                    err_detail = ""
                    try:
                        if fferr_file is not None:
                            fferr_file.flush()
                        if os.path.exists(tmp_ffmpeg_err):
                            with open(tmp_ffmpeg_err, "rb") as ef:
                                err_detail = ef.read().decode("utf-8", errors="ignore")[-400:].strip()
                    except Exception:
                        pass
                    raise RuntimeError(f"ffmpeg 管道提前关闭 ({err_detail or bpe})") from bpe
                total_written += int(chunk_f32.shape[0])

            def _push_export_prog(text: str, **extra: Any) -> None:
                try:
                    from server import PromptServer

                    inst = getattr(PromptServer, "instance", None)
                    if inst is not None:
                        payload = {"session_id": session_id, "message": text}
                        payload.update(extra)
                        inst.send_sync("h3_omni_export_progress", payload)
                except Exception:
                    pass

            refine_cache: Dict[str, Any] = {}
            try:
                for idx, seg in enumerate(chain):
                    _push_export_prog(f"正在读取第 {idx + 1}/{len(chain)} 段素材...")
                    vf, _ = self.load_segment_media(seg)
                    if vf is None or vf.shape[0] == 0:
                        continue

                    # 第 2 段起在超分/修脸前先裁掉会被丢弃的前置重叠帧（只保留过渡融合所需的 cf 帧），省去 20%+ 冗余算力！
                    ov_raw = max(0, min(int(seg.get("overlap_pixel_frames", 39)), int(vf.shape[0]) - 1)) if idx > 0 else 0
                    cf_need = min(int(pending_tail.shape[0]), ov_raw) if (idx > 0 and pending_tail is not None and ov_raw > 0) else 0
                    lead_trim = max(0, ov_raw - cf_need) if idx > 0 else 0
                    if lead_trim > 0:
                        vf = vf[lead_trim:]
                    ov_eff = ov_raw - lead_trim

                    if do_refine:
                        vf, refine_report = run_post_refinement(
                            vf,
                            enable_face_fix=enable_face_fix,
                            face_fix_strength=face_fix_strength,
                            upscale_mode=upscale_mode,
                            model_cache=refine_cache,
                            progress_cb=lambda m, _i=idx + 1, _n=len(chain): _push_export_prog(f"第 {_i}/{_n} 段 · {m}"),
                        )
                    if preview_frame is None:
                        preview_frame = vf[:1].detach().cpu().clone()

                    h, w = int(vf.shape[1]), int(vf.shape[2])
                    if target_hw is None:
                        target_hw = (h, w)
                        os.makedirs(os.path.dirname(out_path), exist_ok=True)
                        cmd = [
                            ffmpeg, "-y",
                            "-f", "rawvideo", "-vcodec", "rawvideo", "-pix_fmt", "rgb24",
                            "-s", f"{w}x{h}", "-r", str(H3_FPS), "-i", "-",
                        ]
                        if audio_input_path:
                            # Pad audio with trailing silence (`apad`) so `-shortest` ALWAYS waits for 100% of video
                            # frames (preventing BrokenPipeError when audio is shorter than multi-segment video)
                            # while still trimming audio cleanly when audio is longer than video!
                            cmd += ["-i", audio_input_path, "-map", "0:v:0", "-map", "1:a:0", "-af", "apad", "-shortest"]
                        cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-preset", "medium"]
                        if audio_input_path:
                            cmd += ["-c:a", "aac", "-b:a", "256k"]
                            if not ext_valid:
                                cmd += ["-ar", str(H3_AUDIO_SR)]
                        cmd.append(out_path)
                        fferr_file = open(tmp_ffmpeg_err, "wb")
                        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=fferr_file)
                    elif (h, w) != target_hw:
                        vf = torch.nn.functional.interpolate(
                            vf.permute(0, 3, 1, 2), size=target_hw, mode="bilinear", align_corners=False
                        ).permute(0, 2, 3, 1)

                    if idx == 0:
                        cf_hold = min(max(0, int(crossfade_frames)), max(0, int(vf.shape[0]) - 1)) if len(chain) > 1 else 0
                        if cf_hold > 0:
                            _write_chunk(vf[:-cf_hold])
                            pending_tail = vf[-cf_hold:].detach().cpu().clone()
                        else:
                            _write_chunk(vf)
                            pending_tail = None
                    else:
                        ov = ov_eff
                        cf = min(int(pending_tail.shape[0]), ov) if (pending_tail is not None and ov > 0) else 0
                        if cf > 0 and pending_tail is not None:
                            if pending_tail.shape[0] > cf:
                                _write_chunk(pending_tail[:-cf])
                            prev_blend = pending_tail[-cf:]
                            next_blend = vf[ov - cf : ov]
                            t_vec = torch.linspace(0.0, math.pi, steps=cf, dtype=prev_blend.dtype)
                            alpha = (0.5 * (1.0 - torch.cos(t_vec))).view(cf, 1, 1, 1)
                            _write_chunk(prev_blend * (1.0 - alpha) + next_blend * alpha)
                        elif pending_tail is not None:
                            _write_chunk(pending_tail)

                        rem = vf[ov:]
                        is_last = idx == len(chain) - 1
                        cf_next = min(max(0, int(crossfade_frames)), max(0, int(rem.shape[0]) - 1)) if not is_last else 0
                        if cf_next > 0:
                            _write_chunk(rem[:-cf_next])
                            pending_tail = rem[-cf_next:].detach().cpu().clone()
                        else:
                            _write_chunk(rem)
                            pending_tail = None

                    del vf
                    gc.collect()

                if pending_tail is not None and proc is not None:
                    _write_chunk(pending_tail)
                    pending_tail = None

                if proc is not None:
                    _push_export_prog(f"正在完成 {len(chain)} 段 MP4 音画封装...")
                    proc.stdin.close()
                    proc.wait(timeout=180)
                    if fferr_file is not None:
                        fferr_file.close()
                        fferr_file = None
                    if proc.returncode != 0:
                        err_txt = ""
                        if os.path.exists(tmp_ffmpeg_err):
                            with open(tmp_ffmpeg_err, "rb") as ef:
                                err_txt = ef.read().decode(errors="ignore")[:400]
                        raise RuntimeError(f"ffmpeg stream mux failed: {err_txt}")
                if refine_cache:
                    refine_cache.clear()
                    from .hardware import soft_empty_vram

                    soft_empty_vram(unload_models=True)
            finally:
                if fferr_file is not None:
                    try:
                        fferr_file.close()
                    except OSError:
                        pass
                for tmp_f in (tmp_audio_wav, tmp_ffmpeg_err):
                    if tmp_f and os.path.exists(tmp_f):
                        try:
                            os.remove(tmp_f)
                        except OSError:
                            pass

            total_dur_sec = round(total_written / float(H3_FPS), 2)
            _push_export_prog(
                f"导出完成（{len(chain)} 段 · {total_dur_sec}秒）",
                done=True,
                ok=True,
                output_path=out_path,
                refine_report=refine_report,
                segment_count=len(chain),
                total_frames=total_written,
                total_duration_sec=total_dur_sec,
            )

            return {
                "ok": True,
                "output_path": out_path,
                "refine_report": refine_report,
                "segment_count": len(chain),
                "total_frames": total_written,
                "total_duration_sec": total_dur_sec,
                # Return compact 1-frame representative tensor on multi-segment so ComfyUI cache never bloats RAM
                "frames": preview_frame if return_tensors else None,
                "audio": {"waveform": stitched_a, "sample_rate": H3_AUDIO_SR} if (return_tensors and stitched_a is not None) else None,
            }

        # Single-segment or no-ffmpeg fallback path
        stitched_v: Optional[torch.Tensor] = None
        stitched_a_fb: Optional[torch.Tensor] = None
        for idx, seg in enumerate(chain):
            vf, af = self.load_segment_media(seg)
            if idx == 0:
                stitched_v = vf
                stitched_a_fb = af
            else:
                ov = seg.get("overlap_pixel_frames", 39)
                stitched_v = stitch_video_frames_seamless(stitched_v, vf, overlap_pixel_frames=ov, crossfade_frames=crossfade_frames)
                stitched_a_fb = stitch_audio_seamless(
                    stitched_a_fb,
                    af,
                    overlap_seconds=ov / float(H3_FPS),
                    sample_rate=H3_AUDIO_SR,
                )

        refine_report = "未开启精修/超分"
        if stitched_v is not None and do_refine:
            stitched_v, refine_report = run_post_refinement(
                stitched_v,
                enable_face_fix=enable_face_fix,
                face_fix_strength=face_fix_strength,
                upscale_mode=upscale_mode,
            )

        final_path = export_av_to_mp4(
            stitched_v,
            stitched_a_fb,
            out_path,
            fps=H3_FPS,
            sample_rate=H3_AUDIO_SR,
            external_audio_path=external_audio_path,
        )
        return {
            "ok": True,
            "output_path": final_path,
            "refine_report": refine_report,
            "segment_count": len(chain),
            "total_frames": int(stitched_v.shape[0]) if stitched_v is not None else 0,
            "total_duration_sec": round((stitched_v.shape[0] / float(H3_FPS)) if stitched_v is not None else 0.0, 2),
            "frames": stitched_v if return_tensors else None,
            "audio": {"waveform": stitched_a_fb, "sample_rate": H3_AUDIO_SR} if (return_tensors and stitched_a_fb is not None) else None,
        }


STORYBOARD = StoryboardManager()
