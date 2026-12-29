"""Resilient bridge to ComfyUI core MiniMax H3 APIs, NestedTensor AV latents, and SageAttention."""

import inspect
import logging
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("H3OmniDirector.Bridge")

# MiniMax H3 temporal frame grid: 17*k + 5 at 24fps
H3_FPS = 24
H3_AUDIO_SR = 32000
H3_VIDEO_LATENT_CHANNELS = 24
H3_TEMPORAL_STRIDE = 17
H3_TEMPORAL_OFFSET = 5


def align_h3_frame_count(seconds: float, fps: int = H3_FPS, min_frames: int = 22, max_frames: int = 362) -> int:
    """Align duration in seconds to MiniMax H3's valid 17*k + 5 frame grid."""
    try:
        from comfy_extras.nodes_minimax_h3 import align_frame_count

        target = max(min_frames, min(max_frames, int(round(seconds * fps))))
        return int(align_frame_count(target))
    except Exception:
        import math

        raw = max(min_frames, min(max_frames, int(round(seconds * fps))))
        k = max(1, int(math.ceil((raw - H3_TEMPORAL_OFFSET) / float(H3_TEMPORAL_STRIDE))))
        aligned = k * H3_TEMPORAL_STRIDE + H3_TEMPORAL_OFFSET
        while aligned > max_frames and k > 1:
            k -= 1
            aligned = k * H3_TEMPORAL_STRIDE + H3_TEMPORAL_OFFSET
        return aligned


def resolve_resolution(
    aspect_ratio: str,
    quality_tier: str,
    ref_size: Optional[Tuple[int, int]] = None,
) -> Tuple[int, int]:
    """Return (width, height) multiples of 32 for MiniMax H3.

    Supports official megapixel tiers (`0.5 MP` ~ `2.0 MP`, using ComfyUI's `mp * 1024 * 1024` pixel budget)
    as well as legacy `480P` / `768P` / `1080P` labels. When `aspect_ratio` contains `跟随`, matches
    `ref_size = (ref_w, ref_h)` within the selected pixel budget.
    """
    import math
    import re

    ratio_map = {
        "16:9 横屏": 16.0 / 9.0,
        "9:16 竖屏": 9.0 / 16.0,
        "3:4 竖屏": 3.0 / 4.0,
        "4:3 横屏": 4.0 / 3.0,
        "1:1 方形": 1.0,
        "2.35:1 电影宽银幕": 2.35,
    }

    low = (quality_tier or "").strip().lower()
    mp_match = re.search(r"(\d+(?:\.\d+)?)\s*mp", low)
    if not mp_match and re.fullmatch(r"\d+(?:\.\d+)?", low):
        mp_match = re.search(r"(\d+(?:\.\d+)?)", low)

    if mp_match:
        mp = max(0.25, min(2.5, float(mp_match.group(1))))
        area = mp * 1024.0 * 1024.0
        if "跟随" in (aspect_ratio or "") and ref_size is not None:
            rw, rh = int(ref_size[0] or 0), int(ref_size[1] or 0)
            ratio = max(0.35, min(2.85, float(rw) / float(rh))) if (rw > 0 and rh > 0) else (16.0 / 9.0)
        else:
            ratio = ratio_map.get(aspect_ratio, 16.0 / 9.0)
        w = max(256, int(round(math.sqrt(area * ratio) / 32.0)) * 32)
        h = max(256, int(round(math.sqrt(area / ratio) / 32.0)) * 32)
        return (w, h)

    # Legacy 480P / 768P / 1080P compatibility
    table = {
        "480p": {
            "16:9 横屏": (832, 480),
            "9:16 竖屏": (480, 832),
            "3:4 竖屏": (544, 736),
            "4:3 横屏": (736, 544),
            "1:1 方形": (640, 640),
            "2.35:1 电影宽银幕": (960, 416),
        },
        "768p": {
            "16:9 横屏": (1280, 736),
            "9:16 竖屏": (736, 1280),
            "3:4 竖屏": (832, 1120),
            "4:3 横屏": (1120, 832),
            "1:1 方形": (960, 960),
            "2.35:1 电影宽银幕": (1408, 608),
        },
        "1080p": {
            "16:9 横屏": (1536, 864),
            "9:16 竖屏": (864, 1536),
            "3:4 竖屏": (992, 1344),
            "4:3 横屏": (1344, 992),
            "1:1 方形": (1152, 1152),
            "2.35:1 电影宽银幕": (1664, 704),
        },
    }
    tier_area = {
        "480p": 832 * 480,
        "768p": 1280 * 736,
        "1080p": 1536 * 864,
    }
    tier_key = "768p"
    if "480" in low:
        tier_key = "480p"
    elif "1080" in low or "ultra" in low:
        tier_key = "1080p"

    if "跟随" in (aspect_ratio or "") and ref_size is not None:
        rw, rh = int(ref_size[0] or 0), int(ref_size[1] or 0)
        if rw > 0 and rh > 0:
            ratio = max(0.35, min(2.85, float(rw) / float(rh)))
            area = float(tier_area[tier_key])
            w = max(256, int(round(math.sqrt(area * ratio) / 32.0)) * 32)
            h = max(256, int(round(math.sqrt(area / ratio) / 32.0)) * 32)
            return (w, h)

    return table[tier_key].get(aspect_ratio, table[tier_key]["16:9 横屏"])


def get_comfy_node_class(class_names: List[str]) -> Optional[Any]:
    """Look up an official or custom ComfyUI node class by candidate names without crashing."""
    try:
        import nodes

        for name in class_names:
            cls = nodes.NODE_CLASS_MAPPINGS.get(name)
            if cls is not None:
                return cls
    except Exception:
        pass
    try:
        import comfy_extras.nodes_minimax_h3 as h3_mod

        for name in class_names:
            cls = getattr(h3_mod, name, None)
            if cls is not None:
                return cls
    except Exception:
        pass
    return None


def invoke_comfy_node(node_cls: Any, kwargs: Dict[str, Any]) -> Any:
    """Invoke either classic FUNCTION-based or modern io.ComfyNode execute()-based ComfyUI nodes."""
    if node_cls is None:
        raise RuntimeError("Target ComfyUI MiniMax H3 node class is not available. Please update ComfyUI >= v0.30.0.")

    # Modern V3 io.ComfyNode API (`execute` classmethod)
    if hasattr(node_cls, "execute") and callable(getattr(node_cls, "execute")):
        sig = inspect.signature(node_cls.execute)
        valid_kwargs = {k: v for k, v in kwargs.items() if k in sig.parameters}
        result = node_cls.execute(**valid_kwargs)
        # Unwrap io.NodeOutput if present
        if hasattr(result, "args"):
            return result.args
        return result

    # Classic ComfyUI node API
    fn_name = getattr(node_cls, "FUNCTION", "execute")
    inst = node_cls()
    fn = getattr(inst, fn_name)
    sig = inspect.signature(fn)
    valid_kwargs = {k: v for k, v in kwargs.items() if k in sig.parameters}
    return fn(**valid_kwargs)


def apply_sage_attention(model: Any, enabled: bool = True) -> Any:
    """Patch model with SageAttention if KJNodes or native ComfyUI attention patcher is available."""
    if not enabled or model is None:
        return model
    sage_cls = get_comfy_node_class(["PathchSageAttentionKJ", "PatchSageAttentionKJ"])
    if sage_cls is not None:
        try:
            out = invoke_comfy_node(sage_cls, {"model": model, "sage_attention": "auto"})
            if isinstance(out, (tuple, list)) and len(out) > 0:
                logger.info("[H3OmniDirector] SageAttention enabled via KJNodes.")
                return out[0]
        except Exception as exc:
            logger.warning(f"[H3OmniDirector] SageAttention patch skipped: {exc}")
    return model


def unpack_av_latent(latent_samples: Any) -> Tuple[Any, Optional[Any], bool]:
    """
    Unpack MiniMax H3 joint AV latent into (video_tensor, audio_tensor, is_nested).
    Handles ComfyUI NestedTensor (nested_tensor.unbind()), tuple/list, or plain video tensor.
    """
    if latent_samples is None:
        return None, None, False
    # ComfyUI NestedTensor (comfy.nested_tensor.NestedTensor)
    if hasattr(latent_samples, "unbind") and getattr(latent_samples, "is_nested", False):
        parts = latent_samples.unbind()
        if len(parts) >= 2:
            return parts[0], parts[1], True
        if len(parts) == 1:
            return parts[0], None, True
    if hasattr(latent_samples, "tensors") and isinstance(latent_samples.tensors, (list, tuple)):
        parts = latent_samples.tensors
        if len(parts) >= 2:
            return parts[0], parts[1], True
        if len(parts) == 1:
            return parts[0], None, True
    if isinstance(latent_samples, (list, tuple)) and len(latent_samples) >= 2:
        return latent_samples[0], latent_samples[1], False
    return latent_samples, None, False


def repack_av_latent(video_tensor: Any, audio_tensor: Optional[Any], was_nested: bool) -> Any:
    """Repack modified (video_tensor, audio_tensor) back into ComfyUI NestedTensor when needed."""
    if audio_tensor is None:
        return video_tensor
    if was_nested:
        try:
            from comfy.nested_tensor import NestedTensor

            return NestedTensor((video_tensor, audio_tensor))
        except Exception:
            pass
    return (video_tensor, audio_tensor)


def apply_model_sampling_shift(model: Any, video_shift: float, audio_shift: float = 3.0) -> Any:
    """Apply video/audio flow-matching shift using ComfyUI v0.48+ MiniMaxH3SigmaShift."""
    if model is None:
        return model
    h3_shift_cls = get_comfy_node_class(["MiniMaxH3SigmaShift", "ModelSamplingMiniMaxH3", "ModelSamplingAuraFlow"])
    if h3_shift_cls is not None:
        try:
            out = invoke_comfy_node(
                h3_shift_cls,
                {
                    "model": model,
                    "shift_video": float(video_shift),
                    "shift_audio": float(audio_shift),
                    "shift": float(video_shift),
                },
            )
            if isinstance(out, (tuple, list)) and len(out) > 0:
                return out[0]
        except Exception as exc:
            logger.debug(f"[H3OmniDirector] Model shift node skipped: {exc}")
    return model
