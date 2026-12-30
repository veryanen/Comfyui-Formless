"""
Dual-Engine Bridge for ComfyUI Native MiniMax H3 vs Sfumato AI Tela C++/CUDA Runtime (`tela.exe` / `ComfyUI-Mie-Tela`).
  - Auto-detects standalone `tela.exe` installed by Nodo / Nodo-Flow / Formless / PATH / TELA_EXECUTABLE
    as well as `ComfyUI-Mie-Tela` custom nodes (`MieTelaRef2VASampler`, `MieTelaFL2VASampler`, `TelaH3Sampler`).
  - Directly invokes `tela.exe render` with ComfyUI's own model directories (`COMFYUI_MODELS`), supporting:
      * Ref2VA multi-image/video/audio (`--ref`), FL2VA (`--first-frame`/`--last-frame`),
      * Seamless continuation (`--extend <prev.mp4>:<overlap_frames>`),
      * LoRA stack (`--lora`), Spark sparse attention (`--spark on`), TeaCache (`--step-cache tea`),
      * Live early-stop cancellation (`EARLY_STOP` terminates subprocess immediately).
  - Gracefully auto-falls back to ComfyUI Native + TeaCache if Tela is absent or fails on an edge case.
"""

import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import torch

from .h3_bridge import H3_AUDIO_SR, H3_FPS, get_comfy_node_class, invoke_comfy_node
from .hardware import detect_gpu_info
from .media_trim import trim_video_to_comfy
from .taeh3_preview import EARLY_STOP

logger = logging.getLogger("H3OmniDirector.TelaBridge")

INFERENCE_ENGINES = [
    "ComfyUI 原生 + TeaCache (默认·全功能)",
    "Tela C++ 极速引擎 (未安装自动回退原生)",
]

TELA_QUANT_MODES = [
    "均衡极速 (自动FP8注意力 + 频域加速 · 推荐)",
    "极限极速 W4A4 (12G/16G常驻显存免换页 · 首次校准约2分钟)",
    "关闭加速 (原生INT8全精度)",
]


def build_adaptive_tela_speed_flags(
    tela_quant_mode: str,
    has_ref_video: bool,
    gpu_info: Optional[Dict[str, Any]] = None,
    is_remake: bool = False,
    is_extend: bool = False,
    sampler_name: str = "euler",
) -> List[str]:
    """
    Build universal GPU-adaptive Tela speed flags:
      - Ada / Blackwell (RTX 40 / 50 series, sm_89+): `--quant attn=fp8`
      - Ampere (RTX 30 series, sm_86): `--quant attn=int8` (never fails on older GPUs)
      - Video-ref (non-remake): `--spectral speed` (Tela forbids combining `--spectral` with `--remake`)
      - Optional W4A4 mode: `--quant dit=w4a4 --quant vae-video-dec=int8` (fits 33B H3 inside 12G/16G VRAM)
    """
    mode = str(tela_quant_mode or TELA_QUANT_MODES[0])
    if "关闭" in mode:
        return []

    gpu = gpu_info if gpu_info is not None else detect_gpu_info()
    cc = tuple(gpu.get("compute_capability") or (0, 0))
    is_fp8_gpu = bool(gpu.get("is_blackwell") or cc >= (8, 9))

    flags: List[str] = ["--quant", "attn=fp8" if is_fp8_gpu else "attn=int8"]
    if "W4A4" in mode:
        flags += ["--quant", "dit=w4a4", "--quant", "vae-video-dec=int8"]

    # Tela v0.5.25 explicitly forbids `--spectral` with `--remake` and requires single-stage ODE/SDE samplers
    spectral_samplers = {"lcm", "euler", "piflow", "res_multistep", "dpmpp_2m"}
    if not is_remake and not is_extend and sampler_name in spectral_samplers:
        flags += ["--spectral", "speed" if has_ref_video else "on"]
    return flags


def _find_tela_executable() -> Tuple[str, str]:
    """Locate `tela.exe` / `tela` across env vars, PATH, Nodo/Nodo-Flow launchers, and ComfyUI custom_nodes."""
    candidates: List[str] = []

    env_exe = os.environ.get("TELA_EXECUTABLE", "").strip().strip('"')
    if env_exe:
        candidates.append(env_exe)

    for which_name in ("tela.exe", "tela"):
        hit = shutil.which(which_name)
        if hit:
            candidates.append(hit)

    local_app = os.environ.get("LOCALAPPDATA", "")
    user_home = os.path.expanduser("~")
    if local_app:
        candidates.extend(
            [
                os.path.join(local_app, "nodo-flow", "data", "tools", "tela", "bin", "tela.exe"),
                os.path.join(local_app, "nodo", "data", "tools", "tela", "bin", "tela.exe"),
                os.path.join(local_app, "formless", "data", "tools", "tela", "bin", "tela.exe"),
            ]
        )
    if user_home:
        candidates.extend(
            [
                os.path.join(user_home, ".tela", "bin", "tela.exe"),
                os.path.join(user_home, ".tela", "bin", "tela"),
            ]
        )

    try:
        import folder_paths

        base = getattr(folder_paths, "base_path", "")
        if base:
            candidates.extend(
                [
                    os.path.join(base, "custom_nodes", "ComfyUI-Mie-Tela", "bin", "tela.exe"),
                    os.path.join(base, "custom_nodes", "ComfyUI-Mie-Tela", "tela.exe"),
                    os.path.join(base, "custom_nodes", "ComfyUI-Mie-Tela", "bin", "tela"),
                ]
            )
    except Exception:
        pass

    # Pick highest-version existing executable when multiple launchers installed Tela
    best_exe = ""
    best_ver = ""
    for cand in candidates:
        if not cand or not os.path.isfile(cand):
            continue
        ver = _read_tela_version_fast(cand)
        if not best_exe:
            best_exe, best_ver = cand, ver
        elif ver and (not best_ver or ver > best_ver):
            best_exe, best_ver = cand, ver
    return best_exe, best_ver


def _read_tela_version_fast(exe_path: str) -> str:
    """Read Tela version without spawning a process if meta JSON exists next to bin/."""
    try:
        install_dir = os.path.dirname(os.path.dirname(os.path.abspath(exe_path)))
        meta_path = os.path.join(install_dir, "nodo-tela-meta.json")
        if os.path.isfile(meta_path):
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
            v = str(meta.get("version", "")).strip()
            fl = str(meta.get("flavor", "")).strip()
            if v:
                return f"{v} ({fl})" if fl else v
    except Exception:
        pass
    return ""


def detect_tela_environment() -> Dict[str, Any]:
    """Detect whether Tela C++ executable (`tela.exe`) and/or `ComfyUI-Mie-Tela` custom nodes are available."""
    ref_cls = get_comfy_node_class(["MieTelaRef2VASampler", "TelaH3Sampler", "TelaRender"])
    fl_cls = get_comfy_node_class(["MieTelaFL2VASampler", "TelaH3Sampler", "TelaRender"])
    lora_cls = get_comfy_node_class(["MieTelaAddLoRA", "TelaAddLoRA"])
    check_cls = get_comfy_node_class(["MieTelaCheckRuntime", "TelaCheckRuntime"])

    exe_path, version_str = _find_tela_executable()
    has_cli = bool(exe_path and os.path.isfile(exe_path))
    has_nodes = (ref_cls is not None) or (fl_cls is not None)
    available = bool(has_cli or has_nodes)

    if has_cli:
        ver_tag = f" {version_str}" if version_str else ""
        mode_label = f"直连 tela.exe{ver_tag}"
        status_text = f"Tela C++ 极速引擎已就绪（{mode_label}）"
    elif has_nodes:
        mode_label = "ComfyUI-Mie-Tela 节点"
        status_text = "Tela C++ 极速引擎已就绪（ComfyUI-Mie-Tela 节点）"
    else:
        mode_label = "未安装"
        status_text = "未检测到 Tela 引擎（切换时将自动无感回退至原生引擎）"

    return {
        "available": available,
        "has_cli": has_cli,
        "has_nodes": has_nodes,
        "has_ref_sampler": ref_cls is not None,
        "has_fl_sampler": fl_cls is not None,
        "has_lora_node": lora_cls is not None,
        "has_check_node": check_cls is not None,
        "exe_path": exe_path,
        "version": version_str,
        "mode_label": mode_label,
        "status_text": status_text,
    }


def _resolve_comfy_file(folders: List[str], filename: Optional[str]) -> Optional[str]:
    if not filename:
        return None
    if os.path.isabs(filename) and os.path.exists(filename):
        return filename
    try:
        import folder_paths

        for folder in folders:
            try:
                p = folder_paths.get_full_path(folder, filename)
                if p and os.path.exists(p):
                    return p
            except Exception:
                continue
    except Exception:
        pass
    return None


_MODEL_SUBFOLDERS = {
    "diffusion_models",
    "unet",
    "text_encoders",
    "clip",
    "vae",
    "loras",
    "checkpoints",
}


def _infer_models_root(resolved_paths: List[Optional[str]]) -> str:
    """
    Walk UP ancestors of resolved model files to find the true ComfyUI `models` root directory.
    Handles arbitrarily nested subfolders like `E:\\ComfyUI\\ComfyUI\\models\\diffusion_models\\H3\\xxx.safetensors`.
    """
    for p in resolved_paths:
        if not p or not os.path.exists(p):
            continue
        cur = os.path.dirname(os.path.abspath(p))
        for _ in range(6):
            base = os.path.basename(cur).lower()
            parent = os.path.dirname(cur)
            if base in _MODEL_SUBFOLDERS and parent and os.path.isdir(parent):
                return parent
            if base == "models" and os.path.isdir(cur):
                return cur
            if not parent or parent == cur:
                break
            cur = parent
    try:
        import folder_paths

        return getattr(folder_paths, "models_dir", "")
    except Exception:
        return ""


def _link_file_zero_copy(src: str, dst: str) -> bool:
    """Create a zero-copy NTFS hardlink (or symlink fallback) so tela.exe sees subfolder models flat."""
    if not src or not os.path.isfile(src):
        return False
    if os.path.exists(dst):
        try:
            if os.path.samefile(src, dst):
                return True
        except Exception:
            pass
        try:
            os.remove(dst)
        except OSError:
            return True
    try:
        os.link(src, dst)
        return True
    except Exception:
        try:
            os.symlink(src, dst)
            return True
        except Exception:
            return False


def _prepare_tela_models_stage(
    models_root: str,
    primary_path: Optional[str],
    clip_path: Optional[str],
    lora_paths: List[str],
) -> Tuple[str, str, str, Dict[str, str]]:
    """
    Build a zero-copy flat staging directory `<models_root>/.h3_tela_stage/` using hardlinks so `tela.exe`
    finds models stored in ComfyUI nested subfolders (e.g. `vae/Minimax_h3/`, `diffusion_models/H3/`, `unet/`, `clip/`).
    Returns `(stage_root, ckpt_arg, clip_arg, lora_map_path_to_basename)`.
    """
    if not models_root or not os.path.isdir(models_root):
        return models_root, primary_path or "", clip_path or "", {lp: lp for lp in lora_paths}

    stage_root = os.path.join(models_root, ".h3_tela_stage")
    diff_dir = os.path.join(stage_root, "diffusion_models")
    te_dir = os.path.join(stage_root, "text_encoders")
    vae_dir = os.path.join(stage_root, "vae")
    lora_dir = os.path.join(stage_root, "loras")
    for d in (diff_dir, te_dir, vae_dir, lora_dir):
        os.makedirs(d, exist_ok=True)

    # Flatten all VAE safetensors from `<models_root>/vae/**` (critical: tela.exe does not recurse into `vae/Minimax_h3/`)
    src_vae_root = os.path.join(models_root, "vae")
    if os.path.isdir(src_vae_root):
        for r, _, files in os.walk(src_vae_root):
            for fname in files:
                if fname.lower().endswith(".safetensors"):
                    _link_file_zero_copy(os.path.join(r, fname), os.path.join(vae_dir, fname))

    ckpt_arg = primary_path or ""
    if primary_path and os.path.isfile(primary_path):
        bn = os.path.basename(primary_path)
        if _link_file_zero_copy(primary_path, os.path.join(diff_dir, bn)):
            ckpt_arg = bn

    clip_arg = clip_path or ""
    if clip_path and os.path.isfile(clip_path):
        bn = os.path.basename(clip_path)
        if _link_file_zero_copy(clip_path, os.path.join(te_dir, bn)):
            clip_arg = bn

    lora_map: Dict[str, str] = {}
    for lp in lora_paths:
        if lp and os.path.isfile(lp):
            bn = os.path.basename(lp)
            if _link_file_zero_copy(lp, os.path.join(lora_dir, bn)):
                lora_map[lp] = bn
            else:
                lora_map[lp] = lp

    return stage_root, ckpt_arg, clip_arg, lora_map


def _encode_preview_frames_b64(frames: Optional[torch.Tensor], max_frames: int = 4, max_side: int = 384) -> List[str]:
    """Encode up to `max_frames` decoded video frames [T, H, W, 3] as JPEG data-URIs for Node 4 monitor."""
    if frames is None or not isinstance(frames, torch.Tensor) or frames.shape[0] == 0:
        return []
    import base64
    import io
    import numpy as np
    from PIL import Image

    t_total = int(frames.shape[0])
    indices = (
        list(range(t_total))
        if t_total <= max_frames
        else sorted(set(np.linspace(0, t_total - 1, max_frames, dtype=int).tolist()))
    )
    out: List[str] = []
    for idx in indices:
        arr = (frames[idx].detach().clamp(0.0, 1.0).cpu().numpy() * 255.0).astype(np.uint8)
        img = Image.fromarray(arr, mode="RGB")
        img.thumbnail((max_side, max_side), Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=82)
        out.append("data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))
    return out


def _push_tela_hud(
    node_id: Optional[str],
    step: int,
    total_steps: int,
    scene_label: str,
    run_mode: str,
    eta_s: float = 0.0,
    frames_b64: Optional[List[str]] = None,
    decoder_mode: str = "Tela C++",
) -> None:
    """Push live Tela progress & frames to Node 4's monitor via `h3_omni_preview` WebSocket event."""
    try:
        from server import PromptServer

        inst = getattr(PromptServer, "instance", None)
        if inst is not None:
            inst.send_sync(
                "h3_omni_preview",
                {
                    "node_id": str(node_id or ""),
                    "step": int(step),
                    "total_steps": int(max(1, total_steps)),
                    "eta_sec": round(max(0.0, eta_s), 1),
                    "scene_label": scene_label,
                    "run_mode": run_mode,
                    "decoder_mode": decoder_mode,
                    "frames": frames_b64 or [],
                },
            )
    except Exception:
        pass


def _run_tela_cli_segment(
    exe_path: str,
    model_pipe: Dict[str, Any],
    media_spec: Dict[str, Any],
    prompt_text: str,
    used_seed: int,
    steps: int,
    sampler_name: str,
    video_shift: float,
    audio_shift: float,
    overlap_pixel_frames: int = 39,
    cont_clip_path: Optional[str] = None,
    override_driven_audio: Optional[Dict[str, Any]] = None,
    node_id: Optional[str] = None,
    hud_label: str = "",
    run_mode: str = "",
) -> Tuple[Optional[Tuple[torch.Tensor, Optional[torch.Tensor], str]], str]:
    """
    Invoke standalone `tela.exe render` directly and decode output MP4 back into ComfyUI tensors.
    Returns `(result_tuple_or_None, error_message_if_failed)`.
    """
    category_code = model_pipe.get("category_spec", {}).get("code", "omni_ref")
    selection = model_pipe.get("selection", {})
    primary_name = selection.get("primary_model") or ""
    clip_name = selection.get("text_encoder") or ""

    primary_path = _resolve_comfy_file(["diffusion_models", "unet"], primary_name)
    clip_path = _resolve_comfy_file(["text_encoders", "clip"], clip_name)
    vvae_path = _resolve_comfy_file(["vae"], selection.get("video_vae"))
    avae_path = _resolve_comfy_file(["vae"], selection.get("audio_vae"))
    models_root = _infer_models_root([primary_path, clip_path, vvae_path, avae_path])

    resolved_loras: List[Tuple[str, float]] = []
    for item in model_pipe.get("applied_loras", []):
        if not item.get("enabled", True):
            continue
        lp = _resolve_comfy_file(["loras"], item.get("name"))
        if lp:
            resolved_loras.append((lp, float(item.get("strength", 1.0))))

    stage_root, ckpt_arg, clip_arg, lora_map = _prepare_tela_models_stage(
        models_root=models_root,
        primary_path=primary_path,
        clip_path=clip_path,
        lora_paths=[lp for lp, _ in resolved_loras],
    )

    width = int(media_spec["width"])
    height = int(media_spec["height"])
    length = int(media_spec["aligned_frames"])
    images = media_spec.get("images", [])
    videos = media_spec.get("videos", [])
    audios = media_spec.get("audios", [])

    # Normalize sampler name to Tela's accepted CLI names
    supported_samplers = {
        "lcm", "euler", "piflow", "res_multistep", "res_2s",
        "er_sde", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde",
    }
    tela_sampler = sampler_name if sampler_name in supported_samplers else "euler"

    tmp_dir = tempfile.mkdtemp(prefix="h3_tela_")
    prompt_file = os.path.join(tmp_dir, "prompt.txt")
    out_mp4 = os.path.join(tmp_dir, f"tela_out_{uuid.uuid4().hex[:6]}.mp4")
    tmp_audio_wav: Optional[str] = None

    try:
        with open(prompt_file, "w", encoding="utf-8") as f:
            f.write(prompt_text)

        cmd: List[str] = [exe_path, "render"]
        if stage_root:
            cmd += ["--models", stage_root]
        if ckpt_arg:
            cmd += ["--checkpoint", ckpt_arg]
        elif primary_name:
            cmd += ["--checkpoint", primary_name]
        if clip_arg:
            cmd += ["--text-encoder", clip_arg]
        elif clip_name:
            cmd += ["--text-encoder", clip_name]

        cmd += [
            "--prompt", f"@{prompt_file}",
            "--width", str(width),
            "--height", str(height),
            "--frames", str(length),
            "--steps", str(int(steps)),
            "--seed", str(int(used_seed)),
            "--sampler", tela_sampler,
            "--shift", f"{float(video_shift):g}/{float(audio_shift):g}",
            "--cfg", "1.0",
            "--spark", "on",
            "--preview", "off",
            "--vram-budget", "auto",
            "--ram-budget", "auto",
            "--lora", "none",
            "-o", out_mp4,
        ]

        # Mirror Node 1 TeaCache setting into Tela's native --step-cache (only when >=10 steps so 4-8 step Turbo stays clean)
        tc_mode = str(model_pipe.get("teacache_mode", ""))
        if "关闭" not in tc_mode and int(steps) >= 10:
            cmd += ["--step-cache", "tea"]

        # Detect video-driven creation modes (人物替换 / 物品替换 / 动作迁移)
        # NOTE: In MiniMax H3 Ref2VA, `<Video 1>` MUST be passed via `--ref <video_path>` (bound to `guides[0]`)
        # alongside `--ref <image_path>:match` (bound to `sheets[0]`), matching ComfyUI native `MiniMaxH3ReferenceToVideo`!
        # Passing Tela's Viggle-specific `-i <video> --remake on` breaks `<Video 1>` binding & conflicts with 8-step LoRAs / `--extend`.
        creation_mode = str(media_spec.get("creation_mode", ""))
        valid_img_paths = [im.get("path", "") for im in images[:9] if im.get("path") and os.path.exists(im["path"])]
        primary_vid = videos[0] if videos else None
        primary_vid_path = (
            (primary_vid.get("trimmed_path") or primary_vid.get("source_path") or "")
            if primary_vid
            else ""
        )
        has_primary_vid = bool(primary_vid_path and os.path.exists(primary_vid_path))
        vid_keep_audio = bool(primary_vid.get("keep_audio", True)) if primary_vid else False
        is_in_place_remake = False
        is_vid_remake = ("人物替换" in creation_mode) or ("物品替换" in creation_mode) or ("复刻" in creation_mode)
        has_extend = bool(cont_clip_path and os.path.exists(cont_clip_path))

        # Universal GPU-adaptive Tela acceleration (40/50 -> attn=fp8, 30 -> attn=int8, optional W4A4).
        # CRITICAL: For 人物替换 / 物品替换 / 复刻 (`is_vid_remake`), disable `--spectral speed` so `<Video 1>` stays
        # 100% full-resolution on coarse layout steps (locking background, pose, and lip-sync faithfully!).
        tela_q_mode = str(model_pipe.get("tela_quant_mode", TELA_QUANT_MODES[0]))
        speed_flags = build_adaptive_tela_speed_flags(
            tela_q_mode,
            has_ref_video=bool(videos),
            is_remake=bool(is_in_place_remake or is_vid_remake),
            is_extend=has_extend,
            sampler_name=tela_sampler,
        )
        if speed_flags:
            cmd += speed_flags

        # Distinguish locked driving audio (`drive_lock=True`) vs standalone voice-timbre clone reference (`drive_lock=False`).
        # NOTE: In Tela v0.5.25:
        #   - `--audio <wav>` / `--audio forced` locks the output soundtrack verbatim.
        #   - `--ref <voice.wav>` + `--audio generate` feeds the audio purely as a MiniMax H3 voice-timbre reference!
        #   - `--extend` with audio CANNOT be combined with `--audio <wav>` / `--audio forced`; append `:no-audio` when needed.
        locked_audios = [a for a in audios if a.get("drive_lock")]
        voice_ref_audios = [a for a in audios if not a.get("drive_lock")]
        voice_ref_paths: List[str] = []
        for va in voice_ref_audios[:3]:
            vp = va.get("trimmed_path") or va.get("source_path") or ""
            if vp and os.path.exists(vp):
                voice_ref_paths.append(vp)

        audio_exhausted = bool(media_spec.get("_audio_exhausted", False))
        audio_arg_path = None
        use_forced_input_audio = False
        if override_driven_audio and override_driven_audio.get("waveform") is not None:
            import wave

            tmp_audio_wav = os.path.join(tmp_dir, "driven.wav")
            wf = override_driven_audio["waveform"].detach().cpu().float()
            if wf.ndim == 3:
                wf = wf[0]
            if wf.shape[0] == 1:
                wf = wf.repeat(2, 1)
            pcm = (wf.clamp(-1.0, 1.0).T.numpy() * 32767.0).astype("int16")
            with wave.open(tmp_audio_wav, "wb") as wfile:
                wfile.setnchannels(pcm.shape[1])
                wfile.setsampwidth(2)
                wfile.setframerate(int(override_driven_audio.get("sample_rate", H3_AUDIO_SR)))
                wfile.writeframes(pcm.tobytes())
            audio_arg_path = tmp_audio_wav
        elif locked_audios and not audio_exhausted:
            ap = locked_audios[0].get("trimmed_path") or locked_audios[0].get("source_path") or ""
            if ap and os.path.exists(ap):
                audio_arg_path = ap
        elif has_primary_vid and vid_keep_audio and not voice_ref_paths and not audio_exhausted:
            # Lock original audio track of <Video 1> ONLY when NOT doing voice-timbre cloning!
            vid_aud = primary_vid.get("audio")
            if vid_aud and vid_aud.get("trimmed_path") and os.path.exists(vid_aud["trimmed_path"]):
                audio_arg_path = vid_aud["trimmed_path"]
            elif is_in_place_remake or is_vid_remake:
                use_forced_input_audio = True

        # Seamless continuation via Tela native --extend
        # Tela v0.5.25 strict span rules:
        #   - video-only (`:no-audio`): 5 + 17k (5, 22, 39, 56, 73, 90)
        #   - locked audio+video (no `:no-audio`): 39 + 51k (39, 90, 141)
        if cont_clip_path and os.path.exists(cont_clip_path):
            use_no_audio_ext = bool(audio_arg_path or use_forced_input_audio)
            ov = max(5, int(overlap_pixel_frames))
            if use_no_audio_ext:
                while ov >= 5 and ov % 17 != 5:
                    ov -= 1
                ext_spec = f"{cont_clip_path}:{ov}:no-audio"
            else:
                ov = 90 if ov >= 90 else 39
                ext_spec = f"{cont_clip_path}:{ov}"
            cmd += ["--extend", ext_spec]

        # First-Last Frame vs Character Swap / Remake (`-i <vid> --remake on`) vs Omni Reference
        if category_code == "fl2va":
            if len(images) >= 1 and images[0].get("path") and os.path.exists(images[0]["path"]):
                cmd += ["--first-frame", images[0]["path"]]
            if len(images) >= 2 and images[1].get("path") and os.path.exists(images[1]["path"]):
                cmd += ["--last-frame", images[1]["path"]]
        elif is_in_place_remake and has_primary_vid:
            # Native Tela In-Place Replacement (`-i <source_video> --remake on --ref <new_character_or_product>`)
            # NOTE: Tela remake supports at most 1 guide video, so do NOT append videos[1:] here!
            cmd += ["-i", primary_vid_path, "--remake", "on"]
            for p in valid_img_paths:
                cmd += ["--ref", f"{p}:match"]
        else:
            for im in images[:9]:
                p = im.get("path", "")
                if p and os.path.exists(p):
                    cmd += ["--ref", f"{p}:match"]
            for vid in videos[:3]:
                vp = vid.get("trimmed_path") or vid.get("source_path") or ""
                if vp and os.path.exists(vp):
                    cmd += ["--ref", vp]

        # Pass standalone unlocked voice-clone reference audios ONLY when NOT using a locked driving soundtrack!
        if not audio_arg_path:
            for vap in voice_ref_paths:
                cmd += ["--ref", vap]

        if audio_arg_path:
            cmd += ["--audio", audio_arg_path]
        elif use_forced_input_audio and is_in_place_remake and has_primary_vid:
            cmd += ["--audio", "forced"]
        else:
            cmd += ["--audio", "generate"]

        # Apply user LoRA stack (after `--lora none` which cleared any default preset LoRA)
        for lp, strength in resolved_loras:
            cmd += ["--lora", f"{lora_map.get(lp, lp)}:{strength:g}"]

        env = os.environ.copy()
        if models_root:
            env["COMFYUI_MODELS"] = models_root
        env["TELA_OVERWRITE"] = "1"
        exe_dir = os.path.dirname(os.path.abspath(exe_path))
        env["PATH"] = exe_dir + os.pathsep + env.get("PATH", "")

        # 在启动独立子进程 tela.exe 前彻底把 ComfyUI 进程空闲内存归还给 Windows，
        # 避免 Tela v0.6+ 的主机内存余量检查 (reserve ~4 GiB) 因 Python/PyTorch 缓存过高而提前退出回退原生！
        try:
            import gc as _gc
            from .hardware import soft_empty_vram as _soft_free

            _soft_free(unload_models=True)
            _gc.collect()
            if os.name == "nt":
                import ctypes

                ctypes.windll.kernel32.SetProcessWorkingSetSize(
                    ctypes.windll.kernel32.GetCurrentProcess(), -1, -1
                )
        except Exception:
            pass

        ref_summary = [os.path.basename(x) for i, x in enumerate(cmd) if i > 0 and cmd[i - 1] == "--ref"]
        logger.info(
            f"[H3OmniDirector] 启动 Tela C++ 极速推理: {os.path.basename(exe_path)} "
            f"(models={stage_root}, {width}x{height}, {length}帧, {steps}步, refs={ref_summary})"
        )
        _push_tela_hud(node_id, 0, int(steps), f"⚡ Tela 正在加载并编码提示词 · {hud_label}", run_mode, eta_s=0.0)

        proc = subprocess.Popen(
            cmd,
            env=env,
            cwd=exe_dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
        )

        output_lines: List[str] = []
        t0 = time.time()
        step_pat = re.compile(r"(?:step|步)\s*(\d+)\s*/\s*(\d+)|\b(\d+)\s*/\s*(\d+)\s*(?:steps?|\()", re.IGNORECASE)

        def _handle_line(line: str) -> None:
            if not line:
                return
            output_lines.append(line)
            if len(output_lines) > 100:
                del output_lines[:20]
            low = line.lower()
            m = step_pat.search(line)
            if m:
                cur_s = int(m.group(1) or m.group(3))
                tot_s = max(1, int(m.group(2) or m.group(4)))
                if 1 <= cur_s <= tot_s <= 100:
                    elapsed = time.time() - t0
                    eta = (elapsed / max(1, cur_s)) * max(0, tot_s - cur_s)
                    _push_tela_hud(node_id, cur_s, tot_s, f"⚡ {hud_label}", run_mode, eta_s=eta)
                    return
            if "calibrat" in low:
                _push_tela_hud(node_id, 0, int(steps), f"⚡ Tela 首次 W4A4 量化校准（仅首次约 2 分钟，之后永久复用）", run_mode, eta_s=0.0)
            elif "encod" in low:
                _push_tela_hud(node_id, 0, int(steps), f"⚡ Tela 编码参考图与提示词 · {hud_label}", run_mode, eta_s=0.0)
            elif "decod" in low or "mux" in low or "wrote" in low:
                _push_tela_hud(node_id, int(steps), int(steps), f"⚡ Tela 正在解码高清成片 · {hud_label}", run_mode, eta_s=2.0)

        def _reader() -> None:
            if not proc.stdout:
                return
            buf = bytearray()
            try:
                while True:
                    ch = proc.stdout.read(1)
                    if not ch:
                        if buf:
                            _handle_line(buf.decode("utf-8", errors="ignore").strip())
                        break
                    if ch in (b"\r", b"\n"):
                        if buf:
                            _handle_line(buf.decode("utf-8", errors="ignore").strip())
                            buf.clear()
                    else:
                        buf.extend(ch)
            finally:
                try:
                    proc.stdout.close()
                except Exception:
                    pass

        reader_th = threading.Thread(target=_reader, daemon=True)
        reader_th.start()

        while proc.poll() is None:
            if EARLY_STOP.is_aborted():
                try:
                    proc.terminate()
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
                reader_th.join(timeout=1.0)
                raise InterruptedError("H3_OMNI_EARLY_STOP")
            time.sleep(0.15)

        reader_th.join(timeout=2.0)

        if proc.returncode != 0 or not os.path.exists(out_mp4):
            err_lines = [ln for ln in output_lines if "tela:" in ln.lower() or "error" in ln.lower() or "out of memory" in ln.lower()]
            tail_msg = " | ".join((err_lines or output_lines)[-3:]) if output_lines else f"exit={proc.returncode}"
            logger.warning(f"[H3OmniDirector] tela.exe 推理未成功 ({tail_msg})，自动无感回退至 ComfyUI 原生引擎。")
            return None, tail_msg

        vinfo = trim_video_to_comfy(out_mp4, 0.0, 0.0, target_fps=H3_FPS, keep_audio=True, max_width=max(width, 2048))
        frames_out = vinfo.get("frames")
        audio_wf = vinfo["audio"]["waveform"] if vinfo.get("audio") is not None else None
        if frames_out is not None and frames_out.shape[0] > 0:
            preview_b64 = _encode_preview_frames_b64(frames_out, max_frames=4, max_side=384)
            _push_tela_hud(
                node_id,
                int(steps),
                int(steps),
                f"⚡ Tela 完成 · {hud_label}",
                run_mode,
                eta_s=0.0,
                frames_b64=preview_b64,
            )
            ver = _read_tela_version_fast(exe_path) or "CLI"
            return (frames_out, audio_wf, f"Tela C++ ({ver})"), ""
        return None, "Tela 输出视频帧为空"
    except InterruptedError:
        raise
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] tela.exe 调用异常 ({exc})，已自动无感回退至 ComfyUI 原生引擎。")
        return None, str(exc)
    finally:
        try:
            shutil.rmtree(tmp_dir, ignore_errors=True)
        except Exception:
            pass


def try_run_tela_segment(
    model_pipe: Dict[str, Any],
    media_spec: Dict[str, Any],
    prompt_text: str,
    used_seed: int,
    steps: int,
    video_shift: float,
    audio_shift: float,
    sampler_name: str = "euler",
    overlap_pixel_frames: int = 39,
    cont_tail_frames: Optional[torch.Tensor] = None,
    cont_clip_path: Optional[str] = None,
    override_driven_audio: Optional[Dict[str, Any]] = None,
    node_id: Optional[str] = None,
    hud_label: str = "",
    run_mode: str = "",
) -> Optional[Tuple[torch.Tensor, Optional[torch.Tensor], str]]:
    """
    Attempt to execute one MiniMax H3 segment via Tela C++ runtime (`tela.exe` direct CLI first,
    then `ComfyUI-Mie-Tela` custom nodes if present).
    Returns `(decoded_frames [T,H,W,3], decoded_audio_wf [1,C,N] or None, engine_log)` on success,
    or `None` to cleanly fall back to ComfyUI Native sampling without failing the workflow.
    Records any fallback reason on `model_pipe["_last_tela_error"]` so Node 4 surfaces it transparently.
    """
    env = detect_tela_environment()
    if not env["available"]:
        model_pipe["_last_tela_error"] = "未检测到本地 Tela 引擎"
        return None

    # 1. Prefer direct native `tela.exe` CLI (zero ComfyUI-Mie-Tela plugin dependency!)
    if env["has_cli"] and env["exe_path"]:
        res, err_msg = _run_tela_cli_segment(
            exe_path=env["exe_path"],
            model_pipe=model_pipe,
            media_spec=media_spec,
            prompt_text=prompt_text,
            used_seed=used_seed,
            steps=steps,
            sampler_name=sampler_name,
            video_shift=video_shift,
            audio_shift=audio_shift,
            overlap_pixel_frames=overlap_pixel_frames,
            cont_clip_path=cont_clip_path,
            override_driven_audio=override_driven_audio,
            node_id=node_id,
            hud_label=hud_label,
            run_mode=run_mode,
        )
        if res is not None:
            model_pipe["_last_tela_error"] = ""
            return res
        model_pipe["_last_tela_error"] = err_msg

    # 2. Fallback to `ComfyUI-Mie-Tela` custom nodes if installed
    if not env["has_nodes"]:
        return None

    category_code = model_pipe.get("category_spec", {}).get("code", "omni_ref")
    selection = model_pipe.get("selection", {})
    primary_model = selection.get("primary_model") or ""
    width = int(media_spec["width"])
    height = int(media_spec["height"])
    length = int(media_spec["aligned_frames"])
    images = media_spec.get("images", [])
    videos = media_spec.get("videos", [])
    audios = media_spec.get("audios", [])

    target_cls = (
        get_comfy_node_class(["MieTelaFL2VASampler", "TelaH3Sampler"])
        if category_code == "fl2va"
        else get_comfy_node_class(["MieTelaRef2VASampler", "TelaH3Sampler"])
    )
    if target_cls is None:
        return None

    kwargs: Dict[str, Any] = {
        "prompt": prompt_text,
        "model": primary_model,
        "model_name": primary_model,
        "checkpoint": primary_model,
        "width": width,
        "height": height,
        "length": length,
        "num_frames": length,
        "frames": length,
        "steps": int(steps),
        "seed": int(used_seed),
        "video_shift": float(video_shift),
        "audio_shift": float(audio_shift),
        "shift": float(video_shift),
        "teacache": True,
        "spark": True,
    }

    if cont_tail_frames is not None:
        kwargs["first_frame"] = cont_tail_frames[:1]
        kwargs["start_image"] = cont_tail_frames[:1]
        kwargs["init_video"] = cont_tail_frames
    elif len(images) >= 1:
        kwargs["first_frame"] = images[0]["tensor"]
        kwargs["start_image"] = images[0]["tensor"]
        kwargs["image"] = images[0]["tensor"]

    if len(images) >= 2 and category_code == "fl2va":
        kwargs["last_frame"] = images[1]["tensor"]
        kwargs["end_image"] = images[1]["tensor"]

    for i, im in enumerate(images[:9], start=1):
        kwargs[f"ref_image_{i}"] = im["tensor"]
        kwargs[f"image_{i}"] = im["tensor"]
    for i, vid in enumerate(videos[:3], start=1):
        if vid.get("frames") is not None:
            kwargs[f"ref_video_{i}"] = vid["frames"]
            kwargs[f"video_{i}"] = vid["frames"]

    drv_aud = override_driven_audio
    if drv_aud is None and audios:
        locked = next((a for a in audios if a.get("drive_lock")), None)
        if locked and locked.get("waveform") is not None:
            drv_aud = {"waveform": locked["waveform"], "sample_rate": locked["sample_rate"]}
    if drv_aud is not None:
        kwargs["audio"] = drv_aud
    for i, aud in enumerate(audios[:3], start=1):
        if aud.get("waveform") is not None:
            kwargs[f"ref_audio_{i}"] = {"waveform": aud["waveform"], "sample_rate": aud["sample_rate"]}

    try:
        out = invoke_comfy_node(target_cls, kwargs)
        items = list(out) if isinstance(out, (tuple, list)) else [out]
        frames_out: Optional[torch.Tensor] = None
        audio_wf: Optional[torch.Tensor] = None
        for item in items:
            if isinstance(item, torch.Tensor) and item.ndim == 4 and item.shape[-1] in (3, 4):
                frames_out = item[..., :3].detach().cpu().float()
            elif isinstance(item, dict) and "waveform" in item:
                audio_wf = item["waveform"].detach().cpu().float()
            elif isinstance(item, str) and os.path.exists(item) and item.lower().endswith((".mp4", ".mov", ".mkv", ".webm")):
                vinfo = trim_video_to_comfy(item, 0.0, 0.0, target_fps=H3_FPS, keep_audio=True)
                if vinfo.get("frames") is not None:
                    frames_out = vinfo["frames"]
                if vinfo.get("audio") is not None:
                    audio_wf = vinfo["audio"]["waveform"]

        if frames_out is not None and frames_out.shape[0] > 0:
            return frames_out, audio_wf, f"Tela C++ ({target_cls.__name__})"
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] Tela 节点执行异常 ({exc})，已自动无感回退至 ComfyUI 原生引擎。")

    return None
