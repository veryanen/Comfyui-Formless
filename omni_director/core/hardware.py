"""Universal GPU / VRAM profiling for MiniMax H3 (12GB / 16GB 5070Ti / 24GB / 32GB+)."""

from dataclasses import dataclass
from typing import Dict, Any, Optional


@dataclass(frozen=True)
class HardwareProfile:
    name: str
    label: str
    vram_gb: float
    is_blackwell: bool
    preferred_quants: tuple
    default_resolution_tier: str
    enable_sage_attention: bool
    offload_text_encoder_after_encode: bool
    offload_dit_before_vae: bool
    vae_tiling: bool
    recommended_max_seconds: int

    def to_dict(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "label": self.label,
            "vram_gb": self.vram_gb,
            "is_blackwell": self.is_blackwell,
            "preferred_quants": list(self.preferred_quants),
            "default_resolution_tier": self.default_resolution_tier,
            "enable_sage_attention": self.enable_sage_attention,
            "offload_text_encoder_after_encode": self.offload_text_encoder_after_encode,
            "offload_dit_before_vae": self.offload_dit_before_vae,
            "vae_tiling": self.vae_tiling,
            "recommended_max_seconds": self.recommended_max_seconds,
        }


PROFILES: Dict[str, HardwareProfile] = {
    "12gb_low": HardwareProfile(
        name="12gb_low",
        label="12GB Low VRAM (3060/4070)",
        vram_gb=12.0,
        is_blackwell=False,
        preferred_quants=("nvfp4", "int8_convrot", "int8", "fp8"),
        default_resolution_tier="480p",
        enable_sage_attention=True,
        offload_text_encoder_after_encode=True,
        offload_dit_before_vae=True,
        vae_tiling=True,
        recommended_max_seconds=8,
    ),
    "16gb_balanced": HardwareProfile(
        name="16gb_balanced",
        label="16GB Balanced (RTX 5070 Ti / 4070 Ti Super / 4080)",
        vram_gb=16.0,
        is_blackwell=True,
        preferred_quants=("nvfp4", "int8_convrot", "fp8", "int8"),
        default_resolution_tier="480p",
        enable_sage_attention=True,
        offload_text_encoder_after_encode=True,
        offload_dit_before_vae=True,
        vae_tiling=True,
        recommended_max_seconds=10,
    ),
    "24gb_high": HardwareProfile(
        name="24gb_high",
        label="24GB High (RTX 4090 / 3090)",
        vram_gb=24.0,
        is_blackwell=False,
        preferred_quants=("fp8", "int8_convrot", "nvfp4", "bf16"),
        default_resolution_tier="768p",
        enable_sage_attention=True,
        offload_text_encoder_after_encode=True,
        offload_dit_before_vae=False,
        vae_tiling=False,
        recommended_max_seconds=15,
    ),
    "32gb_ultra": HardwareProfile(
        name="32gb_ultra",
        label="32GB+ Ultra (RTX 5090 / Pro Workstation)",
        vram_gb=32.0,
        is_blackwell=True,
        preferred_quants=("nvfp4", "bf16", "fp8", "int8_convrot"),
        default_resolution_tier="768p",
        enable_sage_attention=True,
        offload_text_encoder_after_encode=False,
        offload_dit_before_vae=False,
        vae_tiling=False,
        recommended_max_seconds=15,
    ),
}

VRAM_PROFILE_CHOICES = [
    "自动检测显卡",
    "16G 均衡模式 (5070Ti/4070TiS/4080)",
    "24G 高配模式 (4090/3090)",
    "32G+ 旗舰模式 (5090/工作站)",
    "12G 极限省显存",
]

_CHOICE_TO_KEY = {
    "16G 均衡模式 (5070Ti/4070TiS/4080)": "16gb_balanced",
    "24G 高配模式 (4090/3090)": "24gb_high",
    "32G+ 旗舰模式 (5090/工作站)": "32gb_ultra",
    "12G 极限省显存": "12gb_low",
}


def detect_gpu_info() -> Dict[str, Any]:
    """Detect NVIDIA/CUDA GPU model, VRAM, and Blackwell compute capability (>= 10.0 / sm_120)."""
    info = {
        "available": False,
        "device_name": "CPU / Unknown",
        "vram_gb": 16.0,
        "compute_capability": (0, 0),
        "is_blackwell": False,
    }
    try:
        import torch

        if torch.cuda.is_available():
            idx = torch.cuda.current_device()
            props = torch.cuda.get_device_properties(idx)
            vram_gb = round(props.total_memory / (1024 ** 3), 2)
            cc = (props.major, props.minor)
            is_blackwell = props.major >= 10 or "5070" in props.name or "5080" in props.name or "5090" in props.name
            info.update(
                {
                    "available": True,
                    "device_name": props.name,
                    "vram_gb": vram_gb,
                    "compute_capability": cc,
                    "is_blackwell": is_blackwell,
                }
            )
    except Exception:
        pass
    return info


def resolve_hardware_profile(selection: str = "自动检测显卡") -> HardwareProfile:
    """Resolve explicit selection or auto-detect optimal profile for any user GPU."""
    gpu = detect_gpu_info()
    if selection in _CHOICE_TO_KEY:
        base = PROFILES[_CHOICE_TO_KEY[selection]]
        if gpu["available"]:
            # Preserve real Blackwell detection for quantization preference
            quants = base.preferred_quants
            if not gpu["is_blackwell"] and quants[0] == "nvfp4":
                quants = ("int8_convrot", "fp8", "int8", "bf16")
            return HardwareProfile(
                name=base.name,
                label=f"{base.label} [{gpu['device_name']} {gpu['vram_gb']}GB]",
                vram_gb=gpu["vram_gb"],
                is_blackwell=gpu["is_blackwell"],
                preferred_quants=quants,
                default_resolution_tier=base.default_resolution_tier,
                enable_sage_attention=base.enable_sage_attention,
                offload_text_encoder_after_encode=base.offload_text_encoder_after_encode,
                offload_dit_before_vae=base.offload_dit_before_vae,
                vae_tiling=base.vae_tiling,
                recommended_max_seconds=base.recommended_max_seconds,
            )
        return base

    vram = gpu["vram_gb"]
    if vram >= 28.0:
        key = "32gb_ultra"
    elif vram >= 20.0:
        key = "24gb_high"
    elif vram >= 14.0:
        key = "16gb_balanced"
    else:
        key = "12gb_low"

    base = PROFILES[key]
    quants = base.preferred_quants
    if gpu["available"] and not gpu["is_blackwell"] and quants[0] == "nvfp4":
        quants = ("int8_convrot", "fp8", "int8", "bf16")

    return HardwareProfile(
        name=base.name,
        label=f"Auto -> {base.label} [{gpu['device_name']} {vram}GB]",
        vram_gb=vram,
        is_blackwell=gpu["is_blackwell"],
        preferred_quants=quants,
        default_resolution_tier=base.default_resolution_tier,
        enable_sage_attention=base.enable_sage_attention,
        offload_text_encoder_after_encode=base.offload_text_encoder_after_encode,
        offload_dit_before_vae=base.offload_dit_before_vae,
        vae_tiling=base.vae_tiling,
        recommended_max_seconds=base.recommended_max_seconds,
    )


def soft_empty_vram(unload_models: bool = False) -> None:
    """Safely trigger ComfyUI VRAM cleanup between VLM / DiT / VAE stages (and before Tela subprocess)."""
    import gc

    try:
        import comfy.model_management as mm

        if unload_models:
            mm.unload_all_models()
            gc.collect()
        mm.soft_empty_cache(force=unload_models)
    except Exception:
        pass
    try:
        import torch

        if unload_models:
            gc.collect()
        if torch.cuda.is_available():
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
            if unload_models and hasattr(torch.cuda, "ipc_collect"):
                torch.cuda.ipc_collect()
    except Exception:
        pass
