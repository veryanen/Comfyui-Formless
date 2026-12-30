"""Unified media ingestion, video/audio timeline trimming, and waveform peak extraction for MiniMax H3."""

import base64
import io
import json
import logging
import os
import shutil
import subprocess
import tempfile
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

from .h3_bridge import H3_AUDIO_SR, H3_FPS

logger = logging.getLogger("H3OmniDirector.MediaTrim")


def get_input_media_dir() -> str:
    """Resolve ComfyUI input directory with standalone fallback."""
    try:
        import folder_paths

        base = folder_paths.get_input_directory()
    except Exception:
        base = os.path.join(tempfile.gettempdir(), "h3_omni_inputs")
    os.makedirs(base, exist_ok=True)
    return base


def resolve_media_path(filename_or_path: str) -> str:
    """Resolve an uploaded media filename in ComfyUI input/ or absolute path safely."""
    if not filename_or_path:
        return ""
    if os.path.isabs(filename_or_path) and os.path.exists(filename_or_path):
        return filename_or_path
    in_dir = get_input_media_dir()
    candidate = os.path.join(in_dir, filename_or_path)
    if os.path.exists(candidate):
        return candidate
    sub = os.path.join(in_dir, "h3_omni_media", os.path.basename(filename_or_path))
    if os.path.exists(sub):
        return sub
    return candidate


def load_image_tensor(path: str) -> Tuple[Any, Image.Image]:
    """Load image as ComfyUI IMAGE tensor [1, H, W, 3] float32 in [0, 1] plus PIL Image."""
    pil_img = Image.open(path).convert("RGB")
    arr = np.asarray(pil_img, dtype=np.float32) / 255.0
    try:
        import torch

        tensor = torch.from_numpy(arr).unsqueeze(0)
    except Exception:
        tensor = arr[None, ...]
    return tensor, pil_img


def encode_image_b64_thumbnail(path: str, max_side: int = 768, quality: int = 85) -> Tuple[str, str]:
    """Encode an image as resized base64 JPEG for fast VLM API upload without bloating payload."""
    img = Image.open(path).convert("RGB")
    img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return base64.b64encode(buf.getvalue()).decode("ascii"), "image/jpeg"


def extract_video_keyframes_b64(
    path: str,
    start_sec: float = 0.0,
    end_sec: float = 0.0,
    num_frames: int = 3,
    max_side: int = 384,
    quality: int = 72,
) -> List[Tuple[str, str]]:
    """
    Extract evenly spaced JPEG keyframes from a trimmed reference video so external VLM APIs
    can visually inspect <Video 1>'s shots, camera motion, lighting, and choreography.
    """
    if not path or not os.path.exists(path):
        return []
    dur = probe_media_duration(path)
    s = max(0.0, float(start_sec or 0.0))
    e = float(end_sec or 0.0)
    if e <= s:
        e = dur if dur > s else s + 5.0
    span = max(0.2, e - s)
    if num_frames <= 1:
        timestamps = [s + span * 0.5]
    else:
        timestamps = [s + span * (0.12 + 0.76 * i / (num_frames - 1)) for i in range(num_frames)]

    results: List[Tuple[str, str]] = []

    def _pil_to_b64(pil_img: Image.Image) -> Tuple[str, str]:
        pil_img = pil_img.convert("RGB")
        pil_img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        pil_img.save(buf, format="JPEG", quality=quality)
        return base64.b64encode(buf.getvalue()).decode("ascii"), "image/jpeg"

    # Try OpenCV fast seek first
    try:
        import cv2

        cap = cv2.VideoCapture(path)
        if cap.isOpened():
            for ts in timestamps:
                cap.set(cv2.CAP_PROP_POS_MSEC, ts * 1000.0)
                ok, bgr = cap.read()
                if ok and bgr is not None:
                    rgb = bgr[:, :, ::-1]
                    results.append(_pil_to_b64(Image.fromarray(rgb)))
            cap.release()
            if results:
                return results
    except Exception:
        pass

    # Fallback: ffmpeg single-frame grab
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        for ts in timestamps:
            try:
                cmd = [
                    ffmpeg,
                    "-v",
                    "error",
                    "-ss",
                    f"{ts:.3f}",
                    "-i",
                    path,
                    "-frames:v",
                    "1",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "-",
                ]
                raw = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=10)
                if raw:
                    results.append(_pil_to_b64(Image.open(io.BytesIO(raw))))
            except Exception:
                continue
    return results


def probe_media_duration(path: str) -> float:
    """Return media duration in seconds using ffprobe, soundfile, or wave fallback."""
    if not path or not os.path.exists(path):
        return 0.0
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            cmd = [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                path,
            ]
            out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=10).decode().strip()
            if out:
                return round(float(out), 3)
        except Exception:
            pass
    try:
        import wave

        with wave.open(path, "rb") as wf:
            return round(wf.getnframes() / float(wf.getframerate()), 3)
    except Exception:
        pass
    try:
        import soundfile as sf

        info = sf.info(path)
        return round(float(info.duration), 3)
    except Exception:
        return 0.0


def probe_video_dimensions(path: str) -> Tuple[int, int]:
    """Return display (width, height) of a video file, respecting 90/270-degree phone rotation tags."""
    if not path or not os.path.exists(path):
        return (0, 0)
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            cmd = [
                ffprobe,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height:stream_tags=rotate:stream_side_data=rotation",
                "-of",
                "json",
                path,
            ]
            raw = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=10).decode("utf-8", errors="ignore")
            data = json.loads(raw)
            streams = data.get("streams") or []
            if streams:
                st = streams[0]
                w = int(st.get("width") or 0)
                h = int(st.get("height") or 0)
                rot = 0
                tags = st.get("tags") or {}
                if tags.get("rotate") is not None:
                    try:
                        rot = int(float(tags["rotate"]))
                    except Exception:
                        rot = 0
                for sd in st.get("side_data_list") or []:
                    if sd.get("rotation") is not None:
                        try:
                            rot = int(float(sd["rotation"]))
                        except Exception:
                            pass
                if abs(rot) % 180 == 90:
                    w, h = h, w
                if w > 0 and h > 0:
                    return (w, h)
        except Exception:
            pass
    try:
        import cv2

        cap = cv2.VideoCapture(path)
        if cap.isOpened():
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            cap.release()
            if w > 0 and h > 0:
                return (w, h)
    except Exception:
        pass
    return (0, 0)


def trim_audio_to_comfy(
    path: str,
    start_sec: float = 0.0,
    end_sec: float = 0.0,
    target_sr: int = H3_AUDIO_SR,
) -> Dict[str, Any]:
    """
    Trim audio between [start_sec, end_sec] and return ComfyUI AUDIO dict:
    `{"waveform": Tensor[1, 2, N], "sample_rate": 32000, "duration": float, "trimmed_path": str}`.
    """
    import torch

    start_sec = max(0.0, float(start_sec))
    end_sec = float(end_sec)
    duration_arg = max(0.1, end_sec - start_sec) if end_sec > start_sec else None

    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg and os.path.exists(path):
        tmp_wav = os.path.join(
            tempfile.gettempdir(),
            f"h3_trim_audio_{abs(hash((path, start_sec, end_sec, target_sr))) % 10**9}.wav",
        )
        cmd = [ffmpeg, "-y", "-ss", f"{start_sec:.3f}", "-i", path]
        if duration_arg is not None:
            cmd += ["-t", f"{duration_arg:.3f}"]
        cmd += ["-ac", "2", "-ar", str(target_sr), "-f", "wav", tmp_wav]
        subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=30)
        waveform, sr = _read_wav_numpy(tmp_wav)
        tensor = torch.from_numpy(waveform).unsqueeze(0)  # [1, C, N]
        return {
            "waveform": tensor,
            "sample_rate": sr,
            "duration": round(waveform.shape[-1] / float(sr), 3),
            "trimmed_path": tmp_wav,
        }

    # Pure-Python WAV fallback (no ffmpeg installed)
    waveform, sr = _read_wav_numpy(path)
    s_idx = int(start_sec * sr)
    e_idx = int(end_sec * sr) if end_sec > start_sec else waveform.shape[-1]
    sliced = waveform[:, s_idx:max(s_idx + 1, min(e_idx, waveform.shape[-1]))]
    if sliced.shape[0] == 1:
        sliced = np.repeat(sliced, 2, axis=0)
    tensor = torch.from_numpy(sliced).unsqueeze(0)
    return {
        "waveform": tensor,
        "sample_rate": sr,
        "duration": round(sliced.shape[-1] / float(sr), 3),
        "trimmed_path": path,
    }


def _read_wav_numpy(wav_path: str) -> Tuple[np.ndarray, int]:
    """Read PCM wav file into float32 numpy array [C, N] in [-1, 1]."""
    import wave

    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    data = data.reshape(-1, n_channels).T  # [C, N]
    return np.ascontiguousarray(data, dtype=np.float32), sr


def extract_audio_waveform_peaks(path: str, num_bins: int = 120) -> Dict[str, Any]:
    """Return normalized amplitude peaks [0..1] + duration for frontend audio waveform trimmer."""
    dur = probe_media_duration(path)
    try:
        audio_info = trim_audio_to_comfy(path, 0.0, 0.0, target_sr=16000)
        wf = audio_info["waveform"].squeeze(0).numpy()  # [C, N]
        mono = np.mean(np.abs(wf), axis=0)
        if len(mono) == 0:
            peaks = [0.05] * num_bins
        else:
            edges = np.linspace(0, len(mono), num_bins + 1, dtype=int)
            peaks = [float(np.max(mono[edges[i] : max(edges[i] + 1, edges[i + 1])])) for i in range(num_bins)]
            m = max(peaks) or 1.0
            peaks = [round(p / m, 3) for p in peaks]
        return {"duration": audio_info["duration"] or dur, "peaks": peaks}
    except Exception as exc:
        logger.debug(f"[H3OmniDirector] Waveform peak extraction fallback: {exc}")
        return {"duration": dur, "peaks": [0.25] * num_bins}


def trim_video_to_comfy(
    path: str,
    start_sec: float = 0.0,
    end_sec: float = 0.0,
    target_fps: int = H3_FPS,
    keep_audio: bool = True,
    max_width: int = 1280,
    decode_frames: bool = True,
) -> Dict[str, Any]:
    """
    Trim video clip [start_sec, end_sec] to 24fps MP4 (+ optional frames tensor [T, H, W, 3] & trimmed audio dict).
    Pass `decode_frames=False` to avoid allocating multi-GB float32 pixel tensors until actually needed.
    """
    import torch

    start_sec = max(0.0, float(start_sec))
    end_sec = float(end_sec)
    duration_arg = max(0.1, end_sec - start_sec) if end_sec > start_sec else None

    ffmpeg = shutil.which("ffmpeg")
    trimmed_video_path = path
    if ffmpeg and os.path.exists(path):
        trimmed_video_path = os.path.join(
            tempfile.gettempdir(),
            f"h3_trim_video_{abs(hash((path, start_sec, end_sec, target_fps, keep_audio))) % 10**9}.mp4",
        )
        # 两段式帧精准定位：避免 MP4 B帧/关键帧导致快速 -ss 出现 0.2~0.8 秒起止偏差！
        cmd = [ffmpeg, "-y"]
        if start_sec > 3.0:
            coarse_ss = start_sec - 2.0
            fine_ss = 2.0
            cmd += ["-ss", f"{coarse_ss:.3f}", "-i", path, "-ss", f"{fine_ss:.3f}"]
        elif start_sec > 0.0:
            cmd += ["-i", path, "-ss", f"{start_sec:.3f}"]
        else:
            cmd += ["-i", path]
        if duration_arg is not None:
            cmd += ["-t", f"{duration_arg:.3f}"]
        vf = f"setpts=PTS-STARTPTS,fps={target_fps},scale='min({max_width},iw)':-2"
        cmd += ["-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]
        if keep_audio:
            cmd += ["-af", "asetpts=PTS-STARTPTS", "-c:a", "aac", "-ar", str(H3_AUDIO_SR), "-ac", "2"]
        else:
            cmd += ["-an"]
        cmd += ["-avoid_negative_ts", "make_zero", trimmed_video_path]
        subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=60)

    frames_np = _decode_video_frames(trimmed_video_path) if decode_frames else None
    frames_tensor = torch.from_numpy(frames_np) if frames_np is not None else None
    audio_dict = None
    if keep_audio and os.path.exists(trimmed_video_path):
        try:
            audio_dict = trim_audio_to_comfy(trimmed_video_path, 0.0, 0.0, target_sr=H3_AUDIO_SR)
        except Exception:
            audio_dict = None

    if frames_np is not None:
        num_frames = int(frames_np.shape[0])
        dur_val = round(num_frames / float(target_fps), 3)
    else:
        probed = probe_media_duration(trimmed_video_path) if os.path.exists(trimmed_video_path) else 0.0
        dur_val = round(probed or (duration_arg or 0.0), 3)
        num_frames = int(round(dur_val * float(target_fps)))

    return {
        "frames": frames_tensor,
        "fps": target_fps,
        "num_frames": num_frames,
        "duration": dur_val,
        "audio": audio_dict,
        "keep_audio": keep_audio,
        "trimmed_path": trimmed_video_path,
    }


def _decode_video_frames(video_path: str) -> Optional[np.ndarray]:
    """Decode video frames to float32 RGB array [T, H, W, 3] in [0, 1] using PyAV or OpenCV."""
    try:
        import av

        frames = []
        with av.open(video_path) as container:
            for frame in container.decode(video=0):
                frames.append(frame.to_ndarray(format="rgb24").astype(np.float32) / 255.0)
        if frames:
            return np.stack(frames, axis=0)
    except Exception:
        pass
    try:
        import cv2

        cap = cv2.VideoCapture(video_path)
        frames = []
        while True:
            ok, bgr = cap.read()
            if not ok:
                break
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            frames.append(rgb)
        cap.release()
        if frames:
            return np.stack(frames, axis=0)
    except Exception:
        pass
    return None


def parse_media_manifest(manifest_json: str) -> Dict[str, List[Dict[str, Any]]]:
    """Parse frontend media manifest JSON containing images (<=9), videos (<=3), and audios (<=3)."""
    empty = {"images": [], "videos": [], "audios": []}
    if not manifest_json or not manifest_json.strip():
        return empty
    try:
        data = json.loads(manifest_json)
        if not isinstance(data, dict):
            return empty
        return {
            "images": list(data.get("images", []))[:9],
            "videos": list(data.get("videos", []))[:3],
            "audios": list(data.get("audios", []))[:3],
        }
    except Exception:
        return empty
