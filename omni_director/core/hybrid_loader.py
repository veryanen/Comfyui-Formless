"""Smart MiniMax H3 Model Router, FL2VA+Ref2VA Hybrid Block Merger, and Dynamic LoRA Stacker."""

import json
import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

from .hardware import HardwareProfile
from .h3_bridge import apply_sage_attention

logger = logging.getLogger("H3OmniDirector.HybridLoader")

TASK_CATEGORIES = [
    "全能参考",
    "首尾帧",
    "数字人",
    "MV 音乐视频",
]

BACKBONE_MODES = [
    "纯 Ref2VA (多图/视频参考最准)",
    "FL2VA + Ref2VA 融合 (画质/LoRA)",
]

CATEGORY_SPECS: Dict[str, Dict[str, Any]] = {
    "全能参考": {
        "code": "omni_ref",
        "backbone_mode": "hybrid_b25_49",
        "hybrid_block_range": (25, 49),
        "prompt_schema": "six_part",
        "audio_drive_priority": "optional",
        "continuation_preset": "one_take",
        "default_video_shift_drama": 7.0,
        "default_video_shift_action": 12.0,
        "description": "多图/参考视频/音频全能参考（支持短视频复刻、动作迁移、人物替换），下方可自由切换纯 Ref2VA 或融合底座。",
    },
    "首尾帧": {
        "code": "fl2va",
        "backbone_mode": "fl2va",
        "hybrid_block_range": None,
        "prompt_schema": "fl2va_six_or_three",
        "audio_drive_priority": "optional",
        "continuation_preset": "one_take",
        "default_video_shift_drama": 6.5,
        "default_video_shift_action": 12.0,
        "description": "原生首尾帧权重，严格锚定首帧与尾帧过渡，动态大动作与画面纯净度最高。",
    },
    "数字人": {
        "code": "digital_human",
        "backbone_mode": "hybrid_b30_49",
        "hybrid_block_range": (30, 49),
        "prompt_schema": "six_part_talking",
        "audio_drive_priority": "voice_lock",
        "continuation_preset": "talking_head",
        "default_video_shift_drama": 6.0,
        "default_video_shift_action": 9.0,
        "description": "偏重细腻肤质的融合权重 + 音画同步口型驱动锚定 + 持久化面部身份锁定。",
    },
    "MV 音乐视频": {
        "code": "mv",
        "backbone_mode": "hybrid_b25_49",
        "hybrid_block_range": (25, 49),
        "prompt_schema": "six_part_mv",
        "audio_drive_priority": "music_lock",
        "continuation_preset": "mv_beat_sync",
        "default_video_shift_drama": 8.0,
        "default_video_shift_action": 12.0,
        "description": "音乐音轨时长自动对齐 + 人物风格一致参考 + 节奏感运镜与歌唱口型驱动。",
    },
}


def _list_folder_files(folder_names: List[str]) -> List[str]:
    """List files from ComfyUI folder_paths safely (returns empty list outside ComfyUI)."""
    results: List[str] = []
    try:
        import folder_paths

        for folder in folder_names:
            try:
                files = folder_paths.get_filename_list(folder)
                for f in files:
                    if f not in results:
                        results.append(f)
            except Exception:
                continue
    except Exception:
        pass
    return results


def list_available_h3_assets() -> Dict[str, List[str]]:
    """Discover installed MiniMax H3 checkpoints, text encoders, VAEs, and LoRAs."""
    all_diff = _list_folder_files(["diffusion_models", "unet"])
    all_clip = _list_folder_files(["text_encoders", "clip"])
    all_vae = _list_folder_files(["vae"])
    all_loras = _list_folder_files(["loras"])

    h3_diff = [f for f in all_diff if "h3" in f.lower() or "minimax" in f.lower()] or all_diff
    h3_clip = [f for f in all_clip if "qwen" in f.lower() or "h3" in f.lower() or "minimax" in f.lower()] or all_clip
    h3_vae = [f for f in all_vae if "h3" in f.lower() or "minimax" in f.lower()] or all_vae

    return {
        "diffusion_models": h3_diff,
        "text_encoders": h3_clip,
        "vaes": h3_vae,
        "loras": all_loras,
    }


def _score_candidate(filename: str, required_tokens: List[str], preferred_quants: Tuple[str, ...]) -> int:
    low = filename.lower()
    score = 0
    for tok in required_tokens:
        if tok in low:
            score += 40
    for idx, q in enumerate(preferred_quants):
        if q in low:
            score += max(5, 25 - idx * 5)
            break
    if "minimax" in low or "h3" in low:
        score += 15
    if "image" in low and "video" not in low and "fl2va" not in low and "ref2va" not in low:
        score -= 60
    return score


def auto_select_model_files(
    category: str,
    hw: HardwareProfile,
    available: Optional[Dict[str, List[str]]] = None,
    overrides: Optional[Dict[str, str]] = None,
    backbone_preference: str = BACKBONE_MODES[0],
) -> Dict[str, Optional[str]]:
    """
    Automatically pick the best local MiniMax H3 weights for the chosen category and GPU profile.
    Supports Pure Ref2VA (highest multi-image/video replication fidelity), pre-merged Hybrid checkpoints,
    OR runtime FL2VA + Ref2VA adaln_proj overlay.
    """
    available = available if available is not None else list_available_h3_assets()
    overrides = overrides or {}
    spec = CATEGORY_SPECS.get(category, CATEGORY_SPECS[TASK_CATEGORIES[0]])
    diff_files = available.get("diffusion_models", [])
    clip_files = available.get("text_encoders", [])
    vae_files = available.get("vaes", [])
    quants = hw.preferred_quants
    prefer_pure_ref = "纯 Ref2VA" in str(backbone_preference or "")

    def pick_best(files: List[str], tokens: List[str], exclude: Optional[List[str]] = None) -> Optional[str]:
        best_f = None
        best_s = -999
        for f in files:
            low = f.lower()
            if exclude and any(ex in low for ex in exclude):
                continue
            s = _score_candidate(f, tokens, quants)
            if s > best_s:
                best_s = s
                best_f = f
        return best_f if best_s > 0 else None

    primary = overrides.get("primary_model")
    if not primary or primary in ("自动匹配", "Auto (自动匹配)"):
        if spec["backbone_mode"].startswith("hybrid"):
            if prefer_pure_ref:
                # Prefer standalone Ref2VA first (best for video replication, motion transfer, character swap)
                primary = (
                    pick_best(diff_files, ["ref2va"], exclude=["hybrid"])
                    or pick_best(diff_files, ["hybrid"])
                    or pick_best(diff_files, ["fl2va"], exclude=["hybrid"])
                )
            else:
                block_tag = "b30" if "b30" in spec["backbone_mode"] else "b25"
                hybrid_hit = pick_best(diff_files, ["hybrid", block_tag]) or pick_best(diff_files, ["hybrid"])
                if hybrid_hit:
                    primary = hybrid_hit
                else:
                    # Fallback to FL2VA base + runtime Ref2VA adaln_proj overlay
                    primary = pick_best(diff_files, ["fl2va"], exclude=["hybrid"]) or pick_best(diff_files, ["ref2va"])
        else:
            primary = pick_best(diff_files, ["fl2va"], exclude=["hybrid"]) or (diff_files[0] if diff_files else None)

    ref_overlay = overrides.get("ref_overlay_model")
    if (not ref_overlay or ref_overlay in ("自动匹配", "Auto (自动匹配)")) and spec["backbone_mode"].startswith("hybrid"):
        if (not prefer_pure_ref) and primary and "hybrid" not in primary.lower() and "ref2va" not in primary.lower():
            ref_overlay = pick_best(diff_files, ["ref2va"], exclude=["hybrid"])
        else:
            ref_overlay = None

    text_encoder = overrides.get("text_encoder")
    if not text_encoder or text_encoder in ("自动匹配", "Auto (自动匹配)"):
        text_encoder = pick_best(clip_files, ["qwen3vl", "minimax"]) or pick_best(clip_files, ["qwen"])

    video_vae = overrides.get("video_vae")
    if not video_vae or video_vae in ("自动匹配", "Auto (自动匹配)"):
        video_vae = pick_best(vae_files, ["video", "vae"], exclude=["audio"]) or pick_best(vae_files, ["vae"], exclude=["audio"])

    audio_vae = overrides.get("audio_vae")
    if not audio_vae or audio_vae in ("自动匹配", "Auto (自动匹配)"):
        audio_vae = pick_best(vae_files, ["audio", "vae"])

    return {
        "primary_model": primary,
        "ref_overlay_model": ref_overlay,
        "text_encoder": text_encoder,
        "video_vae": video_vae,
        "audio_vae": audio_vae,
        "hybrid_block_range": spec["hybrid_block_range"],
    }


def parse_lora_stack(lora_stack_json: str) -> List[Dict[str, Any]]:
    """Parse dynamic LoRA list JSON created by the frontend +/- LoRA manager."""
    if not lora_stack_json or not lora_stack_json.strip():
        return []
    try:
        items = json.loads(lora_stack_json)
        if not isinstance(items, list):
            return []
        cleaned = []
        for item in items:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name", "")).strip()
            if not name or name.lower() == "none":
                continue
            cleaned.append(
                {
                    "name": name,
                    "enabled": bool(item.get("enabled", True)),
                    "strength": float(item.get("strength", 1.0)),
                }
            )
        return cleaned
    except Exception:
        return []


def check_lora_compatibility(category: str, lora_stack: List[Dict[str, Any]]) -> List[str]:
    """Warn when a FL2V-only LoRA is mounted onto pure Ref2V mode or vice versa."""
    warnings: List[str] = []
    spec = CATEGORY_SPECS.get(category, CATEGORY_SPECS[TASK_CATEGORIES[0]])
    is_fl2v_only = spec["code"] == "fl2va"

    for item in lora_stack:
        if not item.get("enabled", True):
            continue
        low = item["name"].lower()
        if is_fl2v_only and ("ref2v" in low or "r2v" in low) and "fl2v" not in low:
            warnings.append(f"⚠️ LoRA `{item['name']}` 偏向 Ref2V，当前为「首尾帧 FL2VA」模式，建议确认兼容性。")
        elif (not is_fl2v_only) and ("fl2v" in low) and ("ref2v" not in low and "hybrid" not in low):
            warnings.append(
                f"ℹ️ LoRA `{item['name']}` 为 FL2V 分支；在 Hybrid 融合底座上通常可用，若出现参考减弱可微调强度至 0.7~0.85。"
            )
    return warnings


def extract_hybrid_block_index(tensor_key: str) -> Optional[int]:
    """Extract DiT transformer block index from state_dict keys (e.g. blocks.32.adaln_proj.linear.weight)."""
    m = re.search(r"(?:blocks|layers|double_blocks|single_blocks)\.(\d+)\.", tensor_key)
    if m:
        return int(m.group(1))
    return None


def should_overlay_ref2va_key(tensor_key: str, block_range: Tuple[int, int]) -> bool:
    """
    Determine whether a tensor key from Ref2VA should overlay the FL2VA base model.
    Focuses on per-block `adaln_proj` modulation projections inside `block_range` so visual quality stays FL2VA-grade
    while reference conditioning pathways activate cleanly.
    """
    low = tensor_key.lower()
    if "adaln_proj" in low or "ref_" in low or "reference_" in low:
        idx = extract_hybrid_block_index(tensor_key)
        if idx is None:
            return True
        return block_range[0] <= idx <= block_range[1]
    return False


def apply_runtime_hybrid_overlay(
    base_model: Any,
    ref_overlay_path: str,
    block_range: Tuple[int, int],
    overlay_strength: float = 1.0,
) -> Tuple[Any, int]:
    """
    Apply runtime FL2VA + Ref2VA Hybrid adaln_proj block overlay directly onto a ComfyUI ModelPatcher.
    Returns (patched_model, num_overlaid_tensors).
    """
    if base_model is None or not ref_overlay_path or not os.path.exists(ref_overlay_path):
        return base_model, 0

    try:
        from safetensors import safe_open

        patched = base_model.clone() if hasattr(base_model, "clone") else base_model
        patches: Dict[str, Any] = {}
        count = 0
        with safe_open(ref_overlay_path, framework="pt", device="cpu") as f:
            for key in f.keys():
                if should_overlay_ref2va_key(key, block_range):
                    tensor = f.get_tensor(key)
                    # ComfyUI ModelPatcher `set` patch replaces base weight cleanly without doubling VRAM
                    model_key = key if key.startswith("diffusion_model.") else f"diffusion_model.{key}"
                    patches[model_key] = ("set", (tensor,))
                    count += 1
        if patches and hasattr(patched, "add_patches"):
            patched.add_patches(patches, strength_patch=float(overlay_strength))
            logger.info(
                f"[H3OmniDirector] Hybrid overlay applied: {count} Ref2VA tensors in blocks {block_range[0]}-{block_range[1]}."
            )
        return patched, count
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] Runtime hybrid overlay skipped ({exc}); using base checkpoint directly.")
        return base_model, 0


def load_h3_model_bundle(
    category: str,
    hw: HardwareProfile,
    lora_stack: List[Dict[str, Any]],
    overrides: Optional[Dict[str, str]] = None,
    enable_sage_attention: bool = True,
    hybrid_overlay_strength: float = 1.0,
    backbone_preference: str = BACKBONE_MODES[0],
) -> Dict[str, Any]:
    """
    Load MiniMax H3 Diffusion Model (Pure Ref2VA or optional FL2VA+Ref2VA Hybrid merge), Qwen3-VL Text Encoder,
    Video VAE, Audio VAE, SageAttention, and dynamic LoRA stack inside ComfyUI.
    """
    import comfy.sd
    import comfy.utils
    import folder_paths

    selection = auto_select_model_files(
        category, hw, overrides=overrides, backbone_preference=backbone_preference
    )
    primary_name = selection["primary_model"]
    if not primary_name:
        raise FileNotFoundError(
            "未在 ComfyUI `models/diffusion_models` 或 `models/unet` 目录找到 MiniMax H3 主干模型。"
            "请先下载 Comfy-Org/MiniMax-H3 权重并放入对应目录。"
        )

    def resolve_path(folder_candidates: List[str], filename: Optional[str]) -> Optional[str]:
        if not filename:
            return None
        for folder in folder_candidates:
            try:
                p = folder_paths.get_full_path(folder, filename)
                if p and os.path.exists(p):
                    return p
            except Exception:
                continue
        return None

    primary_path = resolve_path(["diffusion_models", "unet"], primary_name)
    if not primary_path:
        raise FileNotFoundError(f"无法定位主干模型文件: {primary_name}")

    # Load diffusion model using ComfyUI native loader (handles int8_convrot / nvfp4 / fp8 / bf16)
    model_options: Dict[str, Any] = {}
    low_name = primary_name.lower()
    if "fp8_e4m3fn" in low_name:
        import torch

        model_options["dtype"] = torch.float8_e4m3fn

    model = comfy.sd.load_diffusion_model(primary_path, model_options=model_options)

    # Apply runtime Hybrid FL2VA + Ref2VA overlay when separate weights are present
    overlaid_count = 0
    ref_overlay_name = selection.get("ref_overlay_model")
    block_range = selection.get("hybrid_block_range")
    if ref_overlay_name and block_range:
        ref_path = resolve_path(["diffusion_models", "unet"], ref_overlay_name)
        if ref_path:
            model, overlaid_count = apply_runtime_hybrid_overlay(
                model, ref_path, block_range, overlay_strength=hybrid_overlay_strength
            )

    # Apply SageAttention (2x speedup, lossless)
    if enable_sage_attention and hw.enable_sage_attention:
        model = apply_sage_attention(model, enabled=True)

    # Apply Dynamic LoRA Stack
    applied_loras: List[Dict[str, Any]] = []
    for item in lora_stack:
        if not item.get("enabled", True) or abs(float(item.get("strength", 0.0))) < 1e-4:
            continue
        lora_path = resolve_path(["loras"], item["name"])
        if not lora_path:
            logger.warning(f"[H3OmniDirector] LoRA not found, skipping: {item['name']}")
            continue
        lora_sd = comfy.utils.load_torch_file(lora_path, safe_load=True)
        model, _ = comfy.sd.load_lora_for_models(model, None, lora_sd, float(item["strength"]), 0.0)
        applied_loras.append(item)

    # Load Qwen3-VL Text Encoder (CLIP)
    clip = None
    clip_name = selection.get("text_encoder")
    if clip_name:
        clip_path = resolve_path(["text_encoders", "clip"], clip_name)
        if clip_path:
            clip_type = getattr(comfy.sd.CLIPType, "MINIMAX_H3", getattr(comfy.sd.CLIPType, "QWEN_IMAGE", comfy.sd.CLIPType.STABLE_DIFFUSION))
            clip = comfy.sd.load_clip(ckpt_paths=[clip_path], clip_type=clip_type)

    # Load Video VAE & Audio VAE
    video_vae = None
    if selection.get("video_vae"):
        v_path = resolve_path(["vae"], selection["video_vae"])
        if v_path:
            video_vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(v_path))

    audio_vae = None
    if selection.get("audio_vae"):
        a_path = resolve_path(["vae"], selection["audio_vae"])
        if a_path:
            audio_vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(a_path))

    spec = CATEGORY_SPECS.get(category, CATEGORY_SPECS[TASK_CATEGORIES[0]])
    return {
        "model": model,
        "clip": clip,
        "video_vae": video_vae,
        "audio_vae": audio_vae,
        "category": category,
        "category_spec": spec,
        "hardware_profile": hw.to_dict(),
        "selection": selection,
        "hybrid_overlaid_tensors": overlaid_count,
        "applied_loras": applied_loras,
        "lora_warnings": check_lora_compatibility(category, lora_stack),
    }
