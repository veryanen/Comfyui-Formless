"""Unified shared-model loader & high-speed VOSR 2.0 inference engine for Comfyui-Formless."""
import atexit
from contextlib import nullcontext
import gc
import json
import logging
import math
from pathlib import Path
import re
import time

import torch
import torch.nn.functional as F
from safetensors import safe_open
from safetensors.torch import save_file

import comfy.model_management
import comfy.model_patcher
import comfy.utils
import folder_paths

from .models import (
    AutoencoderKLQwenImage2D,
    LightningDiT,
    build_dinov2_vitl14_truncated,
    get_attention_backend,
)

VOSR2_FOLDER_KEY = "vosr2"
KNOWN_MODEL = "VOSR2"
HF_REPO_ID = "CSWRY/VOSR"

_VAE_SUBDIR = "Qwen-Image-vae-2d"
_VAE_FILES = ("config.json", "diffusion_pytorch_model.safetensors")
_VISION_FILENAMES = ("dinov2_vitl14.safetensors", "dinov2_vitl14_pretrain.pth")
_DIT_HF_FILES = ("VOSR2/args.json", "VOSR2/checkpoints/ema_model.safetensors")
_VAE_HF_FILES = tuple(f"{_VAE_SUBDIR}/{name}" for name in _VAE_FILES)
_DINOV2_HF_FILE = "torch_cache/checkpoints/dinov2_vitl14_pretrain.pth"

AE_FACTOR = 8
DIT_PATCH_SIZE = 2
PAD_MULTIPLE = AE_FACTOR * DIT_PATCH_SIZE  # 16
ADAIN_EPS = 1e-5
WAVELET_SIGMA = 5.0

REQUIRED_ARGS = {
    "ae_type": "qwen",
    "dim": 1536,
    "depth": 36,
    "num_heads": 24,
    "patch_size": 2,
    "enc_type": "dinov2l",
    "enc_dim": 1024,
    "layer_dinov2b_list": [17],
    "auxiliary_time_cond": False,
    "distill_type": "onestep",
}
DIT_ARG_KEYS = (
    "mlp_ratio",
    "use_qknorm",
    "use_swiglu",
    "use_rope",
    "use_rmsnorm",
    "encdim_ratio",
    "resolution",
)
_TRAINING_ONLY_KEY_PATTERNS = (
    re.compile(r"^n_averaged$"),
    re.compile(r"^step_count$"),
    re.compile(r"^decay$"),
)
_STRIPPABLE_PREFIXES = ("module.", "_orig_mod.", "ema_model.")

_BUNDLE_CACHE = {"key": None, "bundle": None}
_GAUSS_WEIGHT_CACHE = {}
_BLUR_KERNEL_CACHE = {}


def _clear_bundle_cache():
    _BUNDLE_CACHE["bundle"] = None
    _BUNDLE_CACHE["key"] = None
    _GAUSS_WEIGHT_CACHE.clear()
    _BLUR_KERNEL_CACHE.clear()


atexit.register(_clear_bundle_cache)


class VOSR2LoadError(RuntimeError):
    """Raised when a VOSR 2.0 bundle is missing, incomplete, or incompatible."""


# ---------------------------------------------------------------------------
# Shared Model Discovery (local + extra_model_paths.yaml + launcher shared roots)
# ---------------------------------------------------------------------------

def _find_dit_weight(bundle_dir: Path):
    for candidate in (
        bundle_dir / "clean_weights" / "ema_model.safetensors",
        bundle_dir / "checkpoints" / "ema_model.safetensors",
        bundle_dir / "ema_model.safetensors",
    ):
        if candidate.is_file():
            return candidate
    return None


def _find_vision_weight(bundle_dir: Path):
    for name in _VISION_FILENAMES:
        p = bundle_dir / name
        if p.is_file():
            return p
    for sub in ("torch_cache/checkpoints", "checkpoints"):
        for name in _VISION_FILENAMES:
            p = bundle_dir / sub / name
            if p.is_file():
                return p
    return None


def _bundle_completeness(bundle_dir: Path) -> int:
    """Score a candidate bundle dir (7 == complete, ready to run offline)."""
    if not bundle_dir.is_dir():
        return 0
    score = 0
    if (bundle_dir / "args.json").is_file():
        score += 1
    if _find_dit_weight(bundle_dir) is not None:
        score += 2
    vae_dir = bundle_dir / _VAE_SUBDIR
    if all((vae_dir / name).is_file() for name in _VAE_FILES):
        score += 2
    if _find_vision_weight(bundle_dir) is not None:
        score += 2
    return score


def _ensure_folder_registered():
    local_root = Path(folder_paths.models_dir) / VOSR2_FOLDER_KEY
    try:
        folder_paths.add_model_folder_path(VOSR2_FOLDER_KEY, str(local_root))
    except Exception:
        pass


def discover_vosr2_roots() -> list[Path]:
    """Discover all local & shared ComfyUI `vosr2` directories (including launcher shared models)."""
    _ensure_folder_registered()
    roots: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path):
        try:
            key = str(p.resolve()).lower()
        except Exception:
            key = str(p).lower()
        if key not in seen:
            seen.add(key)
            roots.append(p)

    # 1. Explicit `vosr2` folder_paths entries (e.g. extra_model_paths.yaml `vosr2:`)
    try:
        for p in folder_paths.get_folder_paths(VOSR2_FOLDER_KEY):
            _add(Path(p))
    except Exception:
        pass

    # 2. Local ComfyUI/models/vosr2
    _add(Path(folder_paths.models_dir) / VOSR2_FOLDER_KEY)

    # 3. Auto-discover shared `models/vosr2` sibling dirs from ALL extra_model_paths roots
    # (e.g. when NODO/launcher shares checkpoints/vae/upscale_models from E:\ComfyUI\ComfyUI\models)
    try:
        for key, entry in folder_paths.folder_names_and_paths.items():
            if not entry:
                continue
            paths = entry[0] if isinstance(entry, tuple) else entry
            for raw_p in paths:
                p = Path(raw_p)
                parent_vosr = p.parent / VOSR2_FOLDER_KEY
                if parent_vosr.is_dir():
                    _add(parent_vosr)
                    try:
                        folder_paths.add_model_folder_path(VOSR2_FOLDER_KEY, str(parent_vosr))
                    except Exception:
                        pass
                if key in ("upscale_models", "latent_upscale_models", VOSR2_FOLDER_KEY):
                    sub_vosr = p / VOSR2_FOLDER_KEY
                    if sub_vosr.is_dir():
                        _add(sub_vosr)
                    if p.is_dir():
                        _add(p)
    except Exception:
        pass

    return roots


def _scan_bundles() -> dict[str, Path]:
    """Map bundle_name -> best resolved directory (preferring complete bundles over partial ones)."""
    best: dict[str, tuple[int, Path]] = {}
    for root in discover_vosr2_roots():
        if not root.is_dir():
            continue
        try:
            children = list(root.iterdir())
        except OSError:
            continue
        for child in children:
            if not child.is_dir():
                continue
            if not (child / "args.json").is_file():
                continue
            score = _bundle_completeness(child)
            prev = best.get(child.name)
            if prev is None or score > prev[0]:
                best[child.name] = (score, child)
    return {name: pair[1] for name, pair in sorted(best.items())}


def list_vosr2_models() -> list[str]:
    found = list(_scan_bundles().keys())
    return found if KNOWN_MODEL in found else [KNOWN_MODEL, *found]


def _convert_dinov2_pth_to_safetensors(src_pth: Path, dest: Path) -> None:
    state = comfy.utils.load_torch_file(str(src_pth), safe_load=True)
    if not isinstance(state, dict):
        raise VOSR2LoadError(f"DINOv2 权重格式异常: {src_pth}")
    tensors = {k: v.contiguous() for k, v in state.items() if isinstance(v, torch.Tensor)}
    if not tensors:
        raise VOSR2LoadError(f"DINOv2 权重不含张量: {src_pth}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    save_file(tensors, str(tmp))
    tmp.replace(dest)


def _resolve_or_download_bundle(model_name: str) -> Path:
    bundles = _scan_bundles()
    if model_name in bundles and _bundle_completeness(bundles[model_name]) >= 7:
        return bundles[model_name]

    # Check if user passed an absolute/relative bundle directory directly
    direct = Path(model_name)
    if direct.is_dir() and _bundle_completeness(direct) >= 7:
        return direct

    # Incomplete bundle or missing: auto-fetch only for KNOWN_MODEL into local models/vosr2
    if model_name != KNOWN_MODEL:
        searched = ", ".join(str(r) for r in discover_vosr2_roots())
        raise VOSR2LoadError(f"未找到完整的 VOSR2 模型包 {model_name!r}，已搜索目录: {searched}")

    local_root = Path(folder_paths.models_dir) / VOSR2_FOLDER_KEY
    bundle_dir = bundles.get(KNOWN_MODEL, local_root / KNOWN_MODEL)
    bundle_dir.mkdir(parents=True, exist_ok=True)
    vae_dir = bundle_dir / _VAE_SUBDIR

    dit_missing = _find_dit_weight(bundle_dir) is None or not (bundle_dir / "args.json").is_file()
    vae_missing = not all((vae_dir / name).is_file() for name in _VAE_FILES)
    vision_missing = _find_vision_weight(bundle_dir) is None

    if not (dit_missing or vae_missing or vision_missing):
        return bundle_dir

    try:
        from huggingface_hub import hf_hub_download
    except ImportError as exc:
        searched = ", ".join(str(r) for r in discover_vosr2_roots())
        raise VOSR2LoadError(
            f"未找到 VOSR 2.0 模型文件，且缺少 huggingface_hub 无法自动下载。已搜索目录: {searched}"
        ) from exc

    if dit_missing:
        logging.info("[Comfyui-Formless/VOSR2] 正在下载 DiT 权重 (%s)...", HF_REPO_ID)
        for f in _DIT_HF_FILES:
            hf_hub_download(HF_REPO_ID, f, local_dir=str(bundle_dir.parent))
    if vae_missing:
        logging.info("[Comfyui-Formless/VOSR2] 正在下载 Qwen-Image 2D VAE (%s)...", HF_REPO_ID)
        vae_dir.mkdir(parents=True, exist_ok=True)
        for f in _VAE_HF_FILES:
            hf_hub_download(HF_REPO_ID, f, local_dir=str(bundle_dir))
    if vision_missing:
        logging.info("[Comfyui-Formless/VOSR2] 正在下载并转换 DINOv2-L (%s)...", HF_REPO_ID)
        src = hf_hub_download(HF_REPO_ID, _DINOV2_HF_FILE)
        _convert_dinov2_pth_to_safetensors(Path(src), bundle_dir / _VISION_FILENAMES[0])

    return bundle_dir


# ---------------------------------------------------------------------------
# Lean Weight Loading & Runtime Bundle
# ---------------------------------------------------------------------------

def _load_args_json(bundle_dir: Path) -> dict:
    args_path = bundle_dir / "args.json"
    if not args_path.is_file():
        raise VOSR2LoadError(f"模型包缺少 args.json: {bundle_dir}")
    with open(args_path, "r", encoding="utf-8") as f:
        args = json.load(f)
    for key, expected in REQUIRED_ARGS.items():
        actual = args.get(key)
        if actual != expected:
            raise VOSR2LoadError(f"VOSR2 args.json 不兼容 ({key}={actual!r}, 期望 {expected!r})")
    missing = [k for k in DIT_ARG_KEYS if k not in args]
    if missing:
        raise VOSR2LoadError(f"VOSR2 args.json 缺少必要字段: {missing}")
    return args


def _strip_key(key: str):
    stripped = key
    for prefix in _STRIPPABLE_PREFIXES:
        if stripped.startswith(prefix):
            stripped = stripped[len(prefix):]
            break
    if any(p.match(stripped) for p in _TRAINING_ONLY_KEY_PATTERNS):
        return None
    return stripped


def _load_dit_weights_lean(module: torch.nn.Module, path: Path, dtype: torch.dtype) -> None:
    sd = {}
    with safe_open(str(path), framework="pt", device="cpu") as f:
        for key in f.keys():
            stripped = _strip_key(key)
            if stripped is None:
                continue
            sd[stripped] = f.get_tensor(key).to(dtype)
    missing, unexpected = module.load_state_dict(sd, strict=False, assign=True)
    if missing or unexpected:
        raise VOSR2LoadError(f"LightningDiT 权重不匹配 ({path}): missing={missing}, unexpected={unexpected}")
    del sd


def _load_dinov2_truncated_lean(module: torch.nn.Module, path: Path, dtype: torch.dtype, num_blocks: int) -> None:
    """Load only blocks 0..(num_blocks-1) + patch/pos/cls embeddings, skipping unused top layers."""
    sd = {}
    if path.suffix.lower() == ".safetensors":
        with safe_open(str(path), framework="pt", device="cpu") as f:
            for key in f.keys():
                if key == "mask_token" or key.startswith("norm."):
                    continue
                if key.startswith("blocks."):
                    parts = key.split(".", 2)
                    if len(parts) >= 2 and parts[1].isdigit() and int(parts[1]) >= num_blocks:
                        continue
                sd[key] = f.get_tensor(key).to(dtype)
    else:
        raw = comfy.utils.load_torch_file(str(path), safe_load=True)
        for key, tensor in raw.items():
            if not isinstance(tensor, torch.Tensor):
                continue
            if key == "mask_token" or key.startswith("norm."):
                continue
            if key.startswith("blocks."):
                parts = key.split(".", 2)
                if len(parts) >= 2 and parts[1].isdigit() and int(parts[1]) >= num_blocks:
                    continue
            sd[key] = tensor.to(dtype)
        del raw

    missing, unexpected = module.load_state_dict(sd, strict=False, assign=True)
    if missing or unexpected:
        raise VOSR2LoadError(f"DINOv2 权重不匹配 ({path}): missing={missing}, unexpected={unexpected}")
    del sd


def _resolve_compute_dtype(dtype_name: str, device: torch.device) -> torch.dtype:
    if dtype_name == "bf16":
        return torch.bfloat16
    if dtype_name == "fp16":
        return torch.float16
    # auto: prefer bf16 on Ampere/Ada/Blackwell CUDA GPUs, else ComfyUI unet_dtype
    if device.type == "cuda" and comfy.model_management.should_use_bf16(device=device):
        return torch.bfloat16
    return comfy.model_management.unet_dtype(device=device)


class VOSR2RuntimeBundle:
    """Cached, ComfyUI-ModelPatcher-managed VOSR 2.0 triple with staged/resident scheduling."""

    def __init__(self, bundle_dir: Path, dit_patcher, vae_patcher, vision_patcher, args: dict, compute_dtype: torch.dtype):
        self.bundle_dir = bundle_dir
        self.dit_patcher = dit_patcher
        self.vae_patcher = vae_patcher
        self.vision_patcher = vision_patcher
        self.args = args
        self.compute_dtype = compute_dtype
        self.dinov2_size = int(args.get("dinov2_size", 448))
        self._compiled_dit = None
        self._compile_failed = False
        self._imagenet_norm_cache = {}

    @property
    def load_device(self) -> torch.device:
        return self.dit_patcher.load_device

    @property
    def offload_device(self) -> torch.device:
        return self.dit_patcher.offload_device

    def load_all_resident(self):
        comfy.model_management.load_models_gpu(
            [self.vae_patcher, self.vision_patcher, self.dit_patcher],
            force_full_load=True,
        )

    def load_single(self, patcher):
        comfy.model_management.load_models_gpu([patcher], force_full_load=True)
        return patcher.model, patcher.load_device

    def offload_single(self, patcher):
        try:
            patcher.unpatch_model(self.offload_device, unpatch_weights=False)
        except Exception:
            try:
                patcher.model.to(self.offload_device)
            except Exception:
                pass
        if hasattr(patcher.model, "clear_runtime_caches"):
            patcher.model.clear_runtime_caches()
        comfy.model_management.soft_empty_cache()

    def get_imagenet_norm(self, device: torch.device, dtype: torch.dtype):
        key = (device.type, device.index, dtype)
        cached = self._imagenet_norm_cache.get(key)
        if cached is not None:
            return cached
        mean = torch.tensor((0.485, 0.456, 0.406), device=device, dtype=dtype).view(1, 3, 1, 1)
        inv_std = (1.0 / torch.tensor((0.229, 0.224, 0.225), device=device, dtype=dtype)).view(1, 3, 1, 1)
        self._imagenet_norm_cache[key] = (mean, inv_std)
        return mean, inv_std

    def _get_dit_runner(self, use_compile: bool):
        model = self.dit_patcher.model
        if not use_compile or self._compile_failed or not self.load_device.type == "cuda":
            return model.forward_flexible
        if self._compiled_dit is None:
            try:
                self._compiled_dit = torch.compile(model.forward_flexible, mode="default", dynamic=False)
                logging.info("[Comfyui-Formless/VOSR2] torch.compile 已启用（首次运行将编译预热）")
            except Exception as exc:
                self._compile_failed = True
                logging.warning("[Comfyui-Formless/VOSR2] torch.compile 初始化失败，自动回退 eager: %s", exc)
                return model.forward_flexible
        return self._compiled_dit

    def run_dit_batch(self, inp: torch.Tensor, z_cond: torch.Tensor, use_compile: bool) -> torch.Tensor:
        device = self.load_device
        dtype = self.compute_dtype
        inp = inp.to(device=device, dtype=dtype, non_blocking=True)
        z_cond = z_cond.to(device=device, dtype=dtype, non_blocking=True)
        b = inp.shape[0]
        t_cur = torch.ones((b,), device=device, dtype=dtype)
        t_next = torch.zeros((b,), device=device, dtype=dtype)
        runner = self._get_dit_runner(use_compile)
        try:
            return runner(inp, t_cur, t_next, [z_cond])
        except Exception as exc:
            if use_compile and not self._compile_failed:
                self._compile_failed = True
                self._compiled_dit = None
                logging.warning("[Comfyui-Formless/VOSR2] torch.compile 运行失败，已自动回退 eager: %s", exc)
                return self.dit_patcher.model.forward_flexible(inp, t_cur, t_next, [z_cond])
            raise


def get_or_load_bundle(model_name: str, dtype_name: str) -> VOSR2RuntimeBundle:
    bundle_dir = _resolve_or_download_bundle(model_name)
    load_device = comfy.model_management.get_torch_device()
    compute_dtype = _resolve_compute_dtype(dtype_name, load_device)

    cache_key = (str(bundle_dir.resolve()), str(compute_dtype), str(load_device))
    if _BUNDLE_CACHE["key"] == cache_key and _BUNDLE_CACHE["bundle"] is not None:
        return _BUNDLE_CACHE["bundle"]

    # Evict old cached bundle before loading a new one
    if _BUNDLE_CACHE["bundle"] is not None:
        _BUNDLE_CACHE["bundle"] = None
        _BUNDLE_CACHE["key"] = None
        gc.collect()
        comfy.model_management.soft_empty_cache()

    t0 = time.perf_counter()
    args = _load_args_json(bundle_dir)
    dit_path = _find_dit_weight(bundle_dir)
    if dit_path is None:
        raise VOSR2LoadError(f"未找到 DiT 权重 ema_model.safetensors: {bundle_dir}")
    vae_dir = bundle_dir / _VAE_SUBDIR
    if not all((vae_dir / name).is_file() for name in _VAE_FILES):
        raise VOSR2LoadError(f"未找到完整的 Qwen-Image 2D VAE: {vae_dir}")
    vision_path = _find_vision_weight(bundle_dir)
    if vision_path is None:
        raise VOSR2LoadError(f"未找到 DINOv2-L 权重: {bundle_dir}")

    offload_device = comfy.model_management.unet_offload_device()
    layer_idx = int(args["layer_dinov2b_list"][0])

    with torch.inference_mode(False):
        base_channels = 16
        dit = LightningDiT(
            input_size=args["resolution"] // AE_FACTOR,
            patch_size=args["patch_size"],
            in_channels=2 * base_channels,
            out_channels=base_channels,
            hidden_size=args["dim"],
            depth=args["depth"],
            num_heads=args["num_heads"],
            mlp_ratio=args["mlp_ratio"],
            z_dims=args["enc_dim"],
            encdim_ratio=args["encdim_ratio"],
            auxiliary_time_cond=args["auxiliary_time_cond"],
            use_qknorm=args["use_qknorm"],
            use_swiglu=args["use_swiglu"],
            use_rope=args["use_rope"],
            use_rmsnorm=args["use_rmsnorm"],
            num_fused_layers=len(args["layer_dinov2b_list"]),
        )
        _load_dit_weights_lean(dit, dit_path, compute_dtype)
        dit = dit.eval().to(compute_dtype)
        for p in dit.parameters():
            p.requires_grad_(False)

        vae = AutoencoderKLQwenImage2D.from_pretrained(vae_dir)
        vae = vae.eval().float()
        if load_device.type == "cuda":
            vae = vae.to(memory_format=torch.channels_last)
        for p in vae.parameters():
            p.requires_grad_(False)

        vision = build_dinov2_vitl14_truncated(layer_idx=layer_idx)
        _load_dinov2_truncated_lean(vision, vision_path, compute_dtype, num_blocks=layer_idx + 1)
        vision = vision.eval().to(compute_dtype)
        for p in vision.parameters():
            p.requires_grad_(False)

    dit_patcher = comfy.model_patcher.ModelPatcher(dit, load_device=load_device, offload_device=offload_device)
    vae_patcher = comfy.model_patcher.ModelPatcher(vae, load_device=load_device, offload_device=offload_device)
    vision_patcher = comfy.model_patcher.ModelPatcher(vision, load_device=load_device, offload_device=offload_device)

    bundle = VOSR2RuntimeBundle(bundle_dir, dit_patcher, vae_patcher, vision_patcher, args, compute_dtype)
    _BUNDLE_CACHE["key"] = cache_key
    _BUNDLE_CACHE["bundle"] = bundle
    logging.info(
        "[Comfyui-Formless/VOSR2] 已加载模型包 %s (dtype=%s, attn=%s, 耗时 %.2fs)",
        bundle_dir,
        compute_dtype,
        get_attention_backend(),
        time.perf_counter() - t0,
    )
    return bundle


# ---------------------------------------------------------------------------
# Fast Tiling, Gaussian Blending, VAE AMP, and GPU Color Alignment
# ---------------------------------------------------------------------------

def _enable_fast_cuda_math():
    if torch.cuda.is_available():
        try:
            major, _ = torch.cuda.get_device_capability()
            if major >= 8:
                torch.backends.cuda.matmul.allow_tf32 = True
                torch.backends.cudnn.allow_tf32 = True
        except Exception:
            pass


def _gaussian_weights(tile_h: int, tile_w: int, channels: int, device: torch.device) -> torch.Tensor:
    key = (tile_h, tile_w, channels, device.type, device.index)
    cached = _GAUSS_WEIGHT_CACHE.get(key)
    if cached is not None:
        return cached
    var = 0.01
    mid_h, mid_w = (tile_h - 1) / 2.0, (tile_w - 1) / 2.0
    y = torch.arange(tile_h, dtype=torch.float32)
    x = torch.arange(tile_w, dtype=torch.float32)
    wy = torch.exp(-((y - mid_h) / tile_h) ** 2 / (2.0 * var))
    wx = torch.exp(-((x - mid_w) / tile_w) ** 2 / (2.0 * var))
    w = (wy[:, None] * wx[None, :]).to(device).unsqueeze(0).unsqueeze(0).expand(1, channels, -1, -1).contiguous()
    if len(_GAUSS_WEIGHT_CACHE) >= 24:
        _GAUSS_WEIGHT_CACHE.clear()
    _GAUSS_WEIGHT_CACHE[key] = w
    return w


def _make_tile_grid(length: int, tile: int, overlap: int) -> list[int]:
    stride = max(tile - overlap, 1)
    if length <= tile:
        return [0]
    positions = list(range(0, length - tile + 1, stride))
    if positions[-1] + tile < length:
        positions.append(length - tile)
    return sorted(set(positions))


def _pad_to_multiple(x: torch.Tensor, multiple: int) -> torch.Tensor:
    _, _, h, w = x.shape
    pad_h = (multiple - h % multiple) % multiple
    pad_w = (multiple - w % multiple) % multiple
    if pad_h == 0 and pad_w == 0:
        return x
    return F.pad(x, (0, pad_w, 0, pad_h), mode="reflect")


def _pad_to_square(x: torch.Tensor) -> torch.Tensor:
    _, _, h, w = x.shape
    side = max(h, w)
    if side == h and side == w:
        return x
    return F.pad(x, (0, side - w, 0, side - h), mode="reflect")


def _vae_tile_params(tile_size: int, tile_overlap: int, lh: int, lw: int):
    lt_size = max(tile_size // AE_FACTOR, 1)
    lt_overlap = max(tile_overlap // AE_FACTOR, lt_size // 8)
    lt_size = min(lt_size, min(lh, lw))
    lt_overlap = min(lt_overlap, max(0, lt_size - 1))
    return lt_size, lt_overlap


def _dit_tile_params(tile_size: int, tile_overlap: int, lh: int, lw: int):
    lt_size = max((tile_size // AE_FACTOR // DIT_PATCH_SIZE) * DIT_PATCH_SIZE, DIT_PATCH_SIZE)
    lt_overlap = max(tile_overlap // AE_FACTOR, lt_size // 8)
    lt_size = min(lt_size, min(lh, lw))
    lt_overlap = min(lt_overlap, max(0, lt_size - 1))
    return lt_size, lt_overlap


def _supports_vae_bf16_amp(device: torch.device) -> bool:
    """Only enable VAE AMP on GPUs with native BF16 support (sm80+ / ROCm BF16).
    FP16 can overflow deep Qwen 2D VAE activations on older GPUs (e.g. RTX 20xx / GTX 16xx),
    so those cards stay in numerically safe FP32 automatically.
    """
    if device.type != "cuda":
        return False
    return bool(comfy.model_management.should_use_bf16(device=device))


def _vae_amp_context(device: torch.device, use_amp: bool):
    if use_amp and _supports_vae_bf16_amp(device):
        return torch.amp.autocast(device_type="cuda", dtype=torch.bfloat16)
    return nullcontext()


def _auto_vae_batch(lt_size: int, use_amp: bool, device: torch.device) -> int:
    # 1024px+ VAE tiles already saturate GPU compute at batch=1; batching >=1024px tiles
    # doubles activation VRAM without increasing throughput. Only batch small (<=512px) tiles.
    if device.type != "cuda":
        return 1
    px = lt_size * AE_FACTOR
    free_gb = comfy.model_management.get_free_memory(device) / (1024 ** 3)
    eff_amp = use_amp and _supports_vae_bf16_amp(device)
    if px <= 512 and eff_amp:
        if free_gb >= 6.0:
            return 4
        if free_gb >= 3.5:
            return 2
    elif px <= 512 and free_gb >= 8.0:
        return 2
    return 1


def _run_batched_with_oom_retry(items: list, max_batch: int, fn):
    """Run `fn(batch_slice)` over `items`, halving batch size on OOM across all backends."""
    oom_exc = getattr(comfy.model_management, "OOM_EXCEPTION", torch.cuda.OutOfMemoryError)
    outputs = []
    idx = 0
    cur_batch = max(1, int(max_batch))
    n = len(items)
    while idx < n:
        comfy.model_management.throw_exception_if_processing_interrupted()
        chunk = items[idx : idx + cur_batch]
        try:
            outputs.append(fn(chunk))
            idx += len(chunk)
        except oom_exc:
            comfy.model_management.soft_empty_cache()
            if cur_batch <= 1:
                raise
            cur_batch = max(1, cur_batch // 2)
            logging.warning("[Comfyui-Formless/VOSR2] 检测到显存紧张，自动将分块批大小降至 %d", cur_batch)
    return outputs


def _encode_tiled_fast(
    vae: AutoencoderKLQwenImage2D,
    x_pm1: torch.Tensor,
    vae_tile_size: int,
    vae_tile_overlap: int,
    use_amp: bool,
    device: torch.device,
):
    """Fast tiled/full Qwen 2D VAE encode with optional BF16 AMP, channels_last, and tile batching."""
    pad = _pad_to_multiple(x_pm1, AE_FACTOR)
    orig_h, orig_w = x_pm1.shape[2], x_pm1.shape[3]
    lh, lw = pad.shape[2] // AE_FACTOR, pad.shape[3] // AE_FACTOR
    mean, inv_std = vae.get_norm_tensors(device)

    use_tiling = vae_tile_size > 0
    if use_tiling:
        lt_size, lt_overlap = _vae_tile_params(vae_tile_size, vae_tile_overlap, lh, lw)
        if lh <= lt_size and lw <= lt_size:
            use_tiling = False

    if not use_tiling:
        oom_exc = getattr(comfy.model_management, "OOM_EXCEPTION", torch.cuda.OutOfMemoryError)
        try:
            inp = pad.to(device=device, dtype=torch.float32, non_blocking=True)
            if device.type == "cuda":
                inp = inp.contiguous(memory_format=torch.channels_last)
            with _vae_amp_context(device, use_amp):
                z = vae.encode_mode(inp)
            z = (z.float() - mean) * inv_std
            return z[:, :, : math.ceil(orig_h / AE_FACTOR), : math.ceil(orig_w / AE_FACTOR)], mean, inv_std
        except oom_exc:
            comfy.model_management.soft_empty_cache()
            fallback_tile = 512
            if min(pad.shape[2], pad.shape[3]) <= fallback_tile:
                raise
            logging.warning("[Comfyui-Formless/VOSR2] 整图 VAE 编码显存不足，自动回退至 %d 分块编码", fallback_tile)
            return _encode_tiled_fast(vae, x_pm1, fallback_tile, 64, use_amp, device)

    h_pos = _make_tile_grid(lh, lt_size, lt_overlap)
    w_pos = _make_tile_grid(lw, lt_size, lt_overlap)
    coords = [(hi, wi) for hi in h_pos for wi in w_pos]

    b = pad.shape[0]
    lc = vae.z_dim
    g = _gaussian_weights(lt_size, lt_size, lc, device)
    acc = torch.zeros((b, lc, lh, lw), device=device, dtype=torch.float32)
    wacc = torch.zeros((1, lc, lh, lw), device=device, dtype=torch.float32)

    max_batch = _auto_vae_batch(lt_size, use_amp, device) if b == 1 else 1

    def _encode_chunk(chunk_coords):
        if len(chunk_coords) == 1:
            hi, wi = chunk_coords[0]
            batch_in = pad[:, :, hi * AE_FACTOR : (hi + lt_size) * AE_FACTOR, wi * AE_FACTOR : (wi + lt_size) * AE_FACTOR]
        else:
            batch_in = torch.cat(
                [pad[:, :, hi * AE_FACTOR : (hi + lt_size) * AE_FACTOR, wi * AE_FACTOR : (wi + lt_size) * AE_FACTOR] for hi, wi in chunk_coords],
                dim=0,
            )
        batch_in = batch_in.to(device=device, dtype=torch.float32, non_blocking=True)
        if device.type == "cuda":
            batch_in = batch_in.contiguous(memory_format=torch.channels_last)
        with _vae_amp_context(device, use_amp):
            z_out = vae.encode_mode(batch_in)
        z_out = (z_out.float() - mean) * inv_std
        for idx_c, (hi, wi) in enumerate(chunk_coords):
            z_tile = z_out[idx_c * b : (idx_c + 1) * b]
            acc[:, :, hi : hi + lt_size, wi : wi + lt_size] += z_tile * g
            wacc[:, :, hi : hi + lt_size, wi : wi + lt_size] += g
        return None

    _run_batched_with_oom_retry(coords, max_batch, _encode_chunk)
    blended = acc / wacc
    return blended[:, :, : math.ceil(orig_h / AE_FACTOR), : math.ceil(orig_w / AE_FACTOR)], mean, inv_std


def _decode_tiled_fast(
    vae: AutoencoderKLQwenImage2D,
    sr_latent: torch.Tensor,
    mean: torch.Tensor,
    inv_std: torch.Tensor,
    vae_tile_size: int,
    vae_tile_overlap: int,
    use_amp: bool,
    device: torch.device,
) -> torch.Tensor:
    """Fast tiled/full Qwen 2D VAE decode with optional BF16 AMP, channels_last, and tile batching."""
    b, _, lh, lw = sr_latent.shape
    use_tiling = vae_tile_size > 0
    if use_tiling:
        lt_size, lt_overlap = _vae_tile_params(vae_tile_size, vae_tile_overlap, lh, lw)
        if lh <= lt_size and lw <= lt_size:
            use_tiling = False

    if not use_tiling:
        oom_exc = getattr(comfy.model_management, "OOM_EXCEPTION", torch.cuda.OutOfMemoryError)
        try:
            z = sr_latent.to(device=device, dtype=torch.float32, non_blocking=True) / inv_std + mean
            if device.type == "cuda":
                z = z.contiguous(memory_format=torch.channels_last)
            with _vae_amp_context(device, use_amp):
                pix = vae.decode_sample(z)
            return pix.float().clamp(-1.0, 1.0)
        except oom_exc:
            comfy.model_management.soft_empty_cache()
            fallback_tile = 512
            if min(lh, lw) * AE_FACTOR <= fallback_tile:
                raise
            logging.warning("[Comfyui-Formless/VOSR2] 整图 VAE 解码显存不足，自动回退至 %d 分块解码", fallback_tile)
            return _decode_tiled_fast(vae, sr_latent, mean, inv_std, fallback_tile, 64, use_amp, device)

    h_pos = _make_tile_grid(lh, lt_size, lt_overlap)
    w_pos = _make_tile_grid(lw, lt_size, lt_overlap)
    coords = [(hi, wi) for hi in h_pos for wi in w_pos]

    out_h, out_w = lh * AE_FACTOR, lw * AE_FACTOR
    # Keep huge (>32MP) full-image accumulation on CPU to prevent VRAM spikes
    acc_device = torch.device("cpu") if (out_h * out_w * b > 32_000_000) else device
    g = _gaussian_weights(lt_size * AE_FACTOR, lt_size * AE_FACTOR, 3, acc_device)
    acc = torch.zeros((b, 3, out_h, out_w), device=acc_device, dtype=torch.float32)
    wacc = torch.zeros((1, 3, out_h, out_w), device=acc_device, dtype=torch.float32)

    max_batch = _auto_vae_batch(lt_size, use_amp, device) if b == 1 else 1

    def _decode_chunk(chunk_coords):
        if len(chunk_coords) == 1:
            hi, wi = chunk_coords[0]
            z_in = sr_latent[:, :, hi : hi + lt_size, wi : wi + lt_size]
        else:
            z_in = torch.cat(
                [sr_latent[:, :, hi : hi + lt_size, wi : wi + lt_size] for hi, wi in chunk_coords],
                dim=0,
            )
        z_in = z_in.to(device=device, dtype=torch.float32, non_blocking=True) / inv_std + mean
        if device.type == "cuda":
            z_in = z_in.contiguous(memory_format=torch.channels_last)
        with _vae_amp_context(device, use_amp):
            pix_out = vae.decode_sample(z_in)
        pix_out = pix_out.float()
        if acc_device != device:
            pix_out = pix_out.to(acc_device)
        for idx_c, (hi, wi) in enumerate(chunk_coords):
            he, we = (hi + lt_size) * AE_FACTOR, (wi + lt_size) * AE_FACTOR
            hs, ws = hi * AE_FACTOR, wi * AE_FACTOR
            p_tile = pix_out[idx_c * b : (idx_c + 1) * b]
            acc[:, :, hs:he, ws:we] += p_tile * g
            wacc[:, :, hs:he, ws:we] += g
        return None

    _run_batched_with_oom_retry(coords, max_batch, _decode_chunk)
    return (acc / wacc).clamp(-1.0, 1.0)


def _gaussian_kernel1d_cached(sigma: float, radius: int, device: torch.device, dtype: torch.dtype) -> torch.Tensor:
    key = (sigma, radius, device.type, device.index, dtype)
    cached = _BLUR_KERNEL_CACHE.get(key)
    if cached is not None:
        return cached
    x = torch.arange(-radius, radius + 1, device=device, dtype=torch.float32)
    k = torch.exp(-(x ** 2) / (2.0 * sigma * sigma))
    k = (k / k.sum()).to(dtype).contiguous()
    if len(_BLUR_KERNEL_CACHE) >= 16:
        _BLUR_KERNEL_CACHE.clear()
    _BLUR_KERNEL_CACHE[key] = k
    return k


def _gaussian_blur(x: torch.Tensor, sigma: float) -> torch.Tensor:
    c, h, w = x.shape[1], x.shape[2], x.shape[3]
    desired = max(int(math.ceil(sigma * 4.0)), 1)
    rh = max(min(desired, h - 1), 0)
    rw = max(min(desired, w - 1), 0)
    if rw > 0:
        kh = _gaussian_kernel1d_cached(sigma, rw, x.device, x.dtype).view(1, 1, 1, -1).expand(c, 1, 1, -1)
        x = F.conv2d(F.pad(x, (rw, rw, 0, 0), mode="reflect"), kh, groups=c)
    if rh > 0:
        kv = _gaussian_kernel1d_cached(sigma, rh, x.device, x.dtype).view(1, 1, -1, 1).expand(c, 1, -1, 1)
        x = F.conv2d(F.pad(x, (0, 0, rh, rh), mode="reflect"), kv, groups=c)
    return x


def _apply_color_alignment(decoded01: torch.Tensor, reference01: torch.Tensor, mode: str, downsample: int = 1) -> torch.Tensor:
    if mode == "none":
        return decoded01.clamp(0.0, 1.0)
    if mode == "adain":
        t_mean = decoded01.mean(dim=(2, 3), keepdim=True)
        t_std = decoded01.std(dim=(2, 3), keepdim=True) + ADAIN_EPS
        s_mean = reference01.mean(dim=(2, 3), keepdim=True)
        s_std = reference01.std(dim=(2, 3), keepdim=True) + ADAIN_EPS
        return ((decoded01 - t_mean) / t_std * s_std + s_mean).clamp(0.0, 1.0)
    if mode == "wavelet":
        ds = max(1, int(downsample))
        if ds > 1:
            sh = max(1, decoded01.shape[2] // ds)
            sw = max(1, decoded01.shape[3] // ds)
            src_low = _gaussian_blur(F.interpolate(reference01, size=(sh, sw), mode="area"), WAVELET_SIGMA)
            tgt_low = _gaussian_blur(F.interpolate(decoded01, size=(sh, sw), mode="area"), WAVELET_SIGMA)
            size = decoded01.shape[-2:]
            src_low = F.interpolate(src_low, size=size, mode="bilinear", align_corners=False)
            tgt_low = F.interpolate(tgt_low, size=size, mode="bilinear", align_corners=False)
        else:
            src_low = _gaussian_blur(reference01, WAVELET_SIGMA)
            tgt_low = _gaussian_blur(decoded01, WAVELET_SIGMA)
        return (src_low + (decoded01 - tgt_low)).clamp(0.0, 1.0)
    raise ValueError(f"未知色彩对齐模式: {mode!r}")


# ---------------------------------------------------------------------------
# Batched DINOv2 + Batched DiT + Phased/Resident Orchestration
# ---------------------------------------------------------------------------

def _generate_noise(shape, seed: int, device: torch.device, dtype: torch.dtype) -> torch.Tensor:
    gen = torch.Generator(device="cpu").manual_seed(int(seed) & 0xFFFFFFFFFFFFFFFF)
    return torch.randn(shape, generator=gen, dtype=torch.float32).to(device=device, dtype=dtype)


def _select_memory_mode(memory_policy: str, device: torch.device, vae_amp: bool, target_pixels: int) -> str:
    """Choose resident vs staged model scheduling based on real free VRAM across 6GB-32GB+ GPUs."""
    if memory_policy == "常驻显存":
        return "resident"
    if memory_policy == "分阶段省显存":
        return "staged"
    if device.type != "cuda":
        return "staged"
    free_gb = comfy.model_management.get_free_memory(device) / (1024 ** 3)
    # Weights (~3.8 GB) + tiled activations (~2.4 GB BF16 AMP / ~3.4 GB FP32) + headroom (1.5 GB)
    eff_amp = vae_amp and _supports_vae_bf16_amp(device)
    needed_gb = 3.8 + (2.4 if eff_amp else 3.4) + (0.8 if target_pixels > 16_000_000 else 0.0) + 1.5
    return "resident" if free_gb >= needed_gb else "staged"


def _auto_dit_batch(tile_size: int, user_tile_batch: int, device: torch.device, staged: bool) -> int:
    """Universally scale DiT tile batch across 6GB / 8GB / 12GB / 16GB / 24GB+ GPUs."""
    if user_tile_batch > 0:
        return user_tile_batch
    if device.type != "cuda":
        return 1
    free_gb = comfy.model_management.get_free_memory(device) / (1024 ** 3)
    eff = max(tile_size, 512)
    if eff <= 512:
        if free_gb >= 14.0:
            return 8
        if free_gb >= 6.0:
            return 4
        if free_gb >= 3.5:
            return 2
        return 1
    if eff <= 768:
        if free_gb >= 14.0:
            return 4
        if free_gb >= 6.5:
            return 2
        return 1
    if eff <= 1024:
        return 2 if free_gb >= 10.0 else 1
    return 1


def _auto_dino_batch(device: torch.device) -> int:
    if device.type != "cuda":
        return 2
    free_gb = comfy.model_management.get_free_memory(device) / (1024 ** 3)
    if free_gb >= 14.0:
        return 16
    if free_gb >= 6.0:
        return 8
    if free_gb >= 3.5:
        return 4
    return 2


def _extract_dino_tiles_batched(
    bundle: VOSR2RuntimeBundle,
    padded01: torch.Tensor,
    coords: list[tuple[int, int]],
    lt_size: int,
    device: torch.device,
    prev_cache: dict = None,
    use_temporal_cache: bool = False,
    cache_threshold: float = 0.003,
) -> tuple[dict, dict]:
    """Batch-extract DINOv2-L features for all tiles of one frame with optional temporal reuse."""
    vision_model = bundle.vision_patcher.model
    dino_sz = bundle.dinov2_size
    dtype = bundle.compute_dtype
    mean, inv_std = bundle.get_imagenet_norm(device, dtype)

    ph_max, pw_max = padded01.shape[2], padded01.shape[3]
    results = {}
    next_cache = {}
    to_compute = []

    for hi, wi in coords:
        ph_s, pw_s = hi * AE_FACTOR, wi * AE_FACTOR
        ph_e = min((hi + lt_size) * AE_FACTOR, ph_max)
        pw_e = min((wi + lt_size) * AE_FACTOR, pw_max)
        crop = padded01[:, :, ph_s:ph_e, pw_s:pw_e]

        sig = None
        if use_temporal_cache:
            sig = F.interpolate(crop.float(), size=(16, 16), mode="area").cpu()
            if prev_cache and (hi, wi) in prev_cache:
                prev_sig, prev_feat, prev_age = prev_cache[(hi, wi)]
                if prev_age < 4 and float((sig - prev_sig).abs().mean().item()) <= cache_threshold:
                    results[(hi, wi)] = prev_feat
                    next_cache[(hi, wi)] = (prev_sig, prev_feat, prev_age + 1)
                    continue
        to_compute.append((hi, wi, crop, sig))

    if to_compute:
        max_batch = _auto_dino_batch(device)

        def _run_dino_chunk(chunk):
            resized_list = [
                F.interpolate(item[2].to(device=device, dtype=torch.float32, non_blocking=True), size=(dino_sz, dino_sz), mode="bicubic").clamp(0.0, 1.0)
                for item in chunk
            ]
            batch = torch.cat(resized_list, dim=0).to(dtype=dtype)
            batch = (batch - mean) * inv_std
            feats = vision_model.forward_features(batch)
            for idx_c, (hi, wi, _, sig) in enumerate(chunk):
                f_i = feats[idx_c : idx_c + 1]
                # Keep features in fp16/bf16; move to CPU only if staged offload later
                results[(hi, wi)] = f_i
                if use_temporal_cache and sig is not None:
                    next_cache[(hi, wi)] = (sig, f_i.detach().cpu(), 0)
            return None

        _run_batched_with_oom_retry(to_compute, max_batch, _run_dino_chunk)

    return results, next_cache


def _parse_speed_profile(speed_mode: str):
    if speed_mode == "极速（推荐）":
        return {"vae_enc_amp": True, "vae_dec_amp": True, "wavelet_ds": 4}
    if speed_mode == "平衡":
        return {"vae_enc_amp": True, "vae_dec_amp": False, "wavelet_ds": 2}
    # "精确（原版精度）"
    return {"vae_enc_amp": False, "vae_dec_amp": False, "wavelet_ds": 1}


def run_vosr2_upscale(
    image: torch.Tensor,
    model: str = KNOWN_MODEL,
    upscale: int = 4,
    seed: int = 42,
    speed_mode: str = "极速（推荐）",
    dtype: str = "auto",
    color_alignment: str = "wavelet",
    tile_size: int = 512,
    tile_overlap: int = 64,
    vae_tile_size: int = 1024,
    vae_tile_overlap: int = 128,
    memory_policy: str = "自动",
    tile_batch: int = 0,
    torch_compile: bool = False,
    temporal_cache: bool = False,
) -> torch.Tensor:
    """Single-node accelerated VOSR 2.0 super-resolution for images & video frame batches."""
    if image.shape[-1] == 4:
        image = image[..., :3]
    elif image.shape[-1] != 3:
        raise ValueError(f"VOSR 2.0 超分需要 3 通道 RGB 图像，当前收到 {image.shape[-1]} 通道。")
    if tile_size > 0 and tile_overlap >= tile_size:
        raise ValueError(f"DiT 分块重叠 ({tile_overlap}) 必须小于分块大小 ({tile_size})。")
    if vae_tile_size > 0 and vae_tile_overlap >= vae_tile_size:
        raise ValueError(f"VAE 分块重叠 ({vae_tile_overlap}) 必须小于分块大小 ({vae_tile_size})。")

    _enable_fast_cuda_math()
    bundle = get_or_load_bundle(model, dtype)
    device = bundle.load_device
    profile = _parse_speed_profile(speed_mode)
    b, src_h, src_w, _ = image.shape
    target_h, target_w = src_h * int(upscale), src_w * int(upscale)
    mem_mode = _select_memory_mode(memory_policy, device, profile["vae_dec_amp"], target_h * target_w)
    staged = mem_mode == "staged"
    padded_h = target_h + (-target_h) % PAD_MULTIPLE
    padded_w = target_w + (-target_w) % PAD_MULTIPLE
    lh_full, lw_full = padded_h // AE_FACTOR, padded_w // AE_FACTOR

    if tile_size > 0:
        lt_size, lt_overlap = _dit_tile_params(tile_size, tile_overlap, lh_full, lw_full)
        is_tiled = not (lh_full <= lt_size and lw_full <= lt_size)
    else:
        lt_size, lt_overlap = 0, 0
        is_tiled = False

    if is_tiled:
        h_pos = _make_tile_grid(lh_full, lt_size, lt_overlap)
        w_pos = _make_tile_grid(lw_full, lt_size, lt_overlap)
        coords = [(hi, wi) for hi in h_pos for wi in w_pos]
        tiles_per_frame = len(coords)
    else:
        coords = []
        tiles_per_frame = 1

    pbar = comfy.utils.ProgressBar(b * tiles_per_frame)

    if not staged:
        bundle.load_all_resident()

    t_start = time.perf_counter()
    outputs_bhwc = []
    prev_dino_cache = None

    with torch.inference_mode():
        for i in range(b):
            comfy.model_management.throw_exception_if_processing_interrupted()

            # Pre-scale one frame at a time to bound peak VRAM for multi-frame batches
            frame_bchw = image[i : i + 1].movedim(-1, 1).to(device=device, dtype=torch.float32, non_blocking=True)
            if upscale > 1:
                resized01 = F.interpolate(frame_bchw, size=(target_h, target_w), mode="bicubic").clamp(0.0, 1.0)
            else:
                resized01 = frame_bchw.clamp(0.0, 1.0)
            del frame_bchw

            padded01 = _pad_to_multiple(resized01, PAD_MULTIPLE)
            if not is_tiled and tile_size == 0:
                padded01 = _pad_to_square(padded01)
            padded_pm1 = padded01 * 2.0 - 1.0

            # Keep reference on CPU if staged or very large to maximize free VRAM for DiT/VAE
            ref_device = torch.device("cpu") if (staged or target_h * target_w > 16_000_000) else device
            ref01_saved = resized01.to(ref_device)
            if ref_device != device:
                del resized01

            # --- Stage 1: VAE Encode ---
            if staged:
                vae_model, _ = bundle.load_single(bundle.vae_patcher)
            else:
                vae_model = bundle.vae_patcher.model
            lq_latent, latents_mean, latents_inv_std = _encode_tiled_fast(
                vae_model,
                padded_pm1,
                vae_tile_size,
                vae_tile_overlap,
                profile["vae_enc_amp"],
                device,
            )
            del padded_pm1
            if staged:
                bundle.offload_single(bundle.vae_patcher)

            _, lc, lh, lw = lq_latent.shape

            # --- Stage 2: DINOv2-L Feature Extraction (truncated 18-layer + SageAttention + batched) ---
            if staged:
                bundle.load_single(bundle.vision_patcher)

            if is_tiled:
                tile_venc, prev_dino_cache = _extract_dino_tiles_batched(
                    bundle,
                    padded01,
                    coords,
                    lt_size,
                    device,
                    prev_cache=prev_dino_cache,
                    use_temporal_cache=bool(temporal_cache and b > 1),
                )
            else:
                vision_model = bundle.vision_patcher.model
                mean_im, inv_std_im = bundle.get_imagenet_norm(device, bundle.compute_dtype)
                x_v = F.interpolate(padded01, size=(bundle.dinov2_size, bundle.dinov2_size), mode="bicubic").clamp(0.0, 1.0)
                x_v = (x_v.to(device=device, dtype=bundle.compute_dtype) - mean_im) * inv_std_im
                single_venc = vision_model.forward_features(x_v)
                del x_v

            del padded01
            if staged:
                if is_tiled:
                    tile_venc = {k: v.to(device="cpu", non_blocking=True) for k, v in tile_venc.items()}
                else:
                    single_venc = single_venc.to(device="cpu", non_blocking=True)
                bundle.offload_single(bundle.vision_patcher)

            # --- Stage 3: Batched LightningDiT One-Step Flow Matching ---
            if staged:
                bundle.load_single(bundle.dit_patcher)

            if not is_tiled:
                lq_sq = _pad_to_square(lq_latent) if (lh != lw) else lq_latent
                noise = _generate_noise(lq_sq.shape[1:], seed + i, device, bundle.compute_dtype).unsqueeze(0)
                inp = torch.cat((lq_sq.to(bundle.compute_dtype), noise), dim=1)
                u = bundle.run_dit_batch(inp, single_venc, use_compile=bool(torch_compile))
                sr_latent = (noise - u).float()[:, :, :lh, :lw]
                del lq_sq, noise, inp, u, single_venc
                pbar.update(1)
            else:
                noise = _generate_noise(lq_latent.shape[1:], seed + i, device, torch.float32).unsqueeze(0)
                g_weight = _gaussian_weights(lt_size, lt_size, lc, device)
                u_acc = torch.zeros_like(lq_latent, dtype=torch.float32)
                w_acc = torch.zeros((1, lc, lh, lw), device=device, dtype=torch.float32)

                eff_batch = _auto_dit_batch(tile_size, int(tile_batch), device, staged)

                def _dit_chunk(chunk_coords):
                    if len(chunk_coords) == 1:
                        hi, wi = chunk_coords[0]
                        he, we = hi + lt_size, wi + lt_size
                        inp_b = torch.cat((lq_latent[:, :, hi:he, wi:we], noise[:, :, hi:he, wi:we]), dim=1)
                        z_b = tile_venc[(hi, wi)]
                    else:
                        inp_b = torch.cat(
                            [torch.cat((lq_latent[:, :, hi : hi + lt_size, wi : wi + lt_size], noise[:, :, hi : hi + lt_size, wi : wi + lt_size]), dim=1) for hi, wi in chunk_coords],
                            dim=0,
                        )
                        z_b = torch.cat([tile_venc[(hi, wi)].to(device=device, non_blocking=True) for hi, wi in chunk_coords], dim=0)

                    u_out = bundle.run_dit_batch(inp_b, z_b, use_compile=bool(torch_compile)).float()
                    for idx_c, (hi, wi) in enumerate(chunk_coords):
                        he, we = hi + lt_size, wi + lt_size
                        u_tile = u_out[idx_c : idx_c + 1]
                        u_acc[:, :, hi:he, wi:we] += u_tile * g_weight
                        w_acc[:, :, hi:he, wi:we] += g_weight
                        pbar.update(1)
                    return None

                _run_batched_with_oom_retry(coords, eff_batch, _dit_chunk)
                sr_latent = noise - (u_acc / w_acc)
                del noise, u_acc, w_acc, tile_venc

            del lq_latent
            if staged:
                bundle.offload_single(bundle.dit_patcher)

            # --- Stage 4: VAE Decode + GPU Color Alignment ---
            if staged:
                vae_model, _ = bundle.load_single(bundle.vae_patcher)
            else:
                vae_model = bundle.vae_patcher.model

            decoded_pm1 = _decode_tiled_fast(
                vae_model,
                sr_latent,
                latents_mean,
                latents_inv_std,
                vae_tile_size,
                vae_tile_overlap,
                profile["vae_dec_amp"],
                device,
            )
            del sr_latent
            if staged:
                bundle.offload_single(bundle.vae_patcher)

            decoded01 = (decoded_pm1[:, :, :target_h, :target_w].clamp(-1.0, 1.0) + 1.0) * 0.5
            del decoded_pm1

            # Perform color alignment on GPU whenever output fits in VRAM for sub-5ms speed
            align_dev = decoded01.device
            ref_for_align = ref01_saved.to(align_dev, non_blocking=True) if ref01_saved.device != align_dev else ref01_saved
            aligned01 = _apply_color_alignment(decoded01, ref_for_align, color_alignment, downsample=profile["wavelet_ds"])
            outputs_bhwc.append(aligned01.movedim(1, -1).cpu())
            del decoded01, ref_for_align, ref01_saved, aligned01

    elapsed = time.perf_counter() - t_start
    logging.info(
        "[Comfyui-Formless/VOSR2] 完成 %d 帧 %dx%d -> %dx%d 超分 (模式=%s, 显存策略=%s, attn=%s, 耗时 %.2fs)",
        b,
        src_w,
        src_h,
        target_w,
        target_h,
        speed_mode,
        mem_mode,
        get_attention_backend(),
        elapsed,
    )
    return torch.cat(outputs_bhwc, dim=0)
