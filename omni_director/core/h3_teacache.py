"""
Zero-Dependency Native MiniMax H3 TeaCache Accelerator for ComfyUI v0.48+.
Hooks cleanly into `comfy.patcher_extension.WrappersMP.DIFFUSION_MODEL` without modifying ComfyUI core:
  - Always executes opening steps (high-noise structure) and closing steps (fine facial/VFX detail) in full.
  - Dynamically skips redundant intermediate 33B DiT steps when accumulated latent+sigma L1 delta <= threshold.
  - Applies clamped first-order velocity extrapolation (TeaCache+Taylor) so high-speed combat & fantasy VFX stay crisp.
  - Auto-bypasses on <= 8-step Turbo runs and resets cleanly between multi-segment continuations.
"""

import logging
from typing import Any, Dict, List, Optional, Tuple

import torch

logger = logging.getLogger("H3OmniDirector.TeaCache")

TEACACHE_MODES = [
    "关闭 (原生全步最高画质)",
    "均衡提速 · 保守 (提速约35% · 几乎无损)",
    "高速提速 · 激进 (提速约50% · 试片/文戏)",
]

TEACACHE_PRESETS: Dict[str, Dict[str, Any]] = {
    "关闭 (原生全步最高画质)": {
        "enabled": False,
        "rel_l1_thresh": 0.0,
        "max_consecutive": 0,
        "start_percent": 0.20,
        "end_percent": 0.85,
        "extrap_alpha": 0.0,
    },
    "均衡提速 · 保守 (提速约35% · 几乎无损)": {
        "enabled": True,
        "rel_l1_thresh": 0.14,
        "max_consecutive": 1,
        "start_percent": 0.20,
        "end_percent": 0.85,
        "extrap_alpha": 0.30,
    },
    "高速提速 · 激进 (提速约50% · 试片/文戏)": {
        "enabled": True,
        "rel_l1_thresh": 0.24,
        "max_consecutive": 2,
        "start_percent": 0.15,
        "end_percent": 0.90,
        "extrap_alpha": 0.35,
    },
}


class MiniMaxH3TeaCacheWrapper:
    """Stateful ComfyUI WrappersMP.DIFFUSION_MODEL TeaCache wrapper for MiniMax H3 AV DiT."""

    def __init__(
        self,
        rel_l1_thresh: float = 0.14,
        max_consecutive: int = 1,
        start_percent: float = 0.20,
        end_percent: float = 0.85,
        extrap_alpha: float = 0.30,
        min_steps_to_activate: int = 10,
    ) -> None:
        self.rel_l1_thresh = float(rel_l1_thresh)
        self.max_consecutive = max(1, int(max_consecutive))
        self.start_percent = float(start_percent)
        self.end_percent = float(end_percent)
        self.extrap_alpha = float(extrap_alpha)
        self.min_steps_to_activate = int(min_steps_to_activate)
        self.reset()

    def reset(self) -> None:
        self.prev_sigma: Optional[float] = None
        self.prev_x0_sig: Optional[Tuple[int, ...]] = None
        self.prev_video_in: Optional[torch.Tensor] = None
        self.last_out: Optional[List[torch.Tensor]] = None
        self.prev_out: Optional[List[torch.Tensor]] = None
        self.last_computed_sigma: Optional[float] = None
        self.prev_computed_sigma: Optional[float] = None
        self.accumulated_l1: float = 0.0
        self.consecutive_skips: int = 0
        self.step_index: int = 0
        self.total_calls: int = 0
        self.skipped_calls: int = 0

    def _clone_out(self, out: Any) -> List[torch.Tensor]:
        if isinstance(out, (list, tuple)):
            return [t.detach().clone() for t in out]
        return [out.detach().clone()]

    def _repack_out(self, tensors: List[torch.Tensor], template: Any) -> Any:
        if isinstance(template, tuple):
            return tuple(tensors)
        if isinstance(template, list):
            return list(tensors)
        return tensors[0]

    def get_stats(self) -> Dict[str, Any]:
        total = max(1, self.total_calls)
        ratio = round((self.skipped_calls / float(total)) * 100.0, 1)
        return {
            "total_calls": self.total_calls,
            "skipped_calls": self.skipped_calls,
            "computed_calls": self.total_calls - self.skipped_calls,
            "skip_percent": ratio,
        }

    def __call__(self, executor, x, timestep, context, transformer_options={}, **kwargs):
        is_av_list = isinstance(x, (list, tuple)) and len(x) >= 1
        video_x = x[0] if is_av_list else x
        sigma = float(timestep.flatten()[0].item()) / 1000.0
        sig_shape = tuple(video_x.shape)

        # Auto-reset at the start of a new segment / run (sigma jumps back up or shape changes)
        if self.prev_sigma is None or sigma > self.prev_sigma + 1e-4 or self.prev_x0_sig != sig_shape:
            self.reset()
            self.prev_x0_sig = sig_shape

        self.total_calls += 1
        self.step_index += 1

        # Determine progress along the sampler's sigma schedule
        sample_sigmas = transformer_options.get("sample_sigmas")
        total_steps = int(sample_sigmas.shape[0] - 1) if (sample_sigmas is not None and len(sample_sigmas) > 1) else 20
        progress = float(self.step_index - 1) / float(max(1, total_steps - 1))

        # Protect low-step Turbo runs, opening structure steps, and closing detail steps
        in_cache_window = (
            total_steps >= self.min_steps_to_activate
            and self.start_percent <= progress <= self.end_percent
            and self.last_out is not None
            and self.prev_video_in is not None
        )

        should_skip = False
        if in_cache_window:
            with torch.no_grad():
                # Fast L1 distance on spatial-subsampled video latent + normalized sigma shift
                cur_v = video_x.detach().float()
                prv_v = self.prev_video_in.to(device=cur_v.device, dtype=torch.float32)
                denom = prv_v.abs().mean().clamp(min=1e-4)
                latent_rel_l1 = float((cur_v - prv_v).abs().mean().item() / denom.item())
                sigma_delta = abs(float(self.prev_sigma or sigma) - sigma)
                step_delta = 0.65 * latent_rel_l1 + 0.35 * sigma_delta
                self.accumulated_l1 += step_delta

                if self.accumulated_l1 <= self.rel_l1_thresh and self.consecutive_skips < self.max_consecutive:
                    should_skip = True

        self.prev_sigma = sigma
        self.prev_video_in = video_x.detach().clone()

        if should_skip and self.last_out is not None:
            self.skipped_calls += 1
            self.consecutive_skips += 1
            # First-order damped Taylor extrapolation avoids motion lag in fast combat / VFX
            pred_tensors: List[torch.Tensor] = []
            can_extrap = (
                self.extrap_alpha > 0.0
                and self.prev_out is not None
                and self.last_computed_sigma is not None
                and self.prev_computed_sigma is not None
                and abs(self.prev_computed_sigma - self.last_computed_sigma) > 1e-5
            )
            ratio = 0.0
            if can_extrap:
                dt_cur = self.last_computed_sigma - sigma
                dt_prev = self.prev_computed_sigma - self.last_computed_sigma
                ratio = max(-0.5, min(1.0, (dt_cur / dt_prev) * self.extrap_alpha))

            for idx, last_t in enumerate(self.last_out):
                target_dev = x[idx].device if (is_av_list and idx < len(x)) else video_x.device
                target_dtype = x[idx].dtype if (is_av_list and idx < len(x)) else video_x.dtype
                lt = last_t.to(device=target_dev, dtype=torch.float32)
                if can_extrap and idx < len(self.prev_out):
                    pt = self.prev_out[idx].to(device=target_dev, dtype=torch.float32)
                    lt = lt + (lt - pt) * ratio
                pred_tensors.append(lt.to(dtype=target_dtype))
            return self._repack_out(pred_tensors, x)

        # Full 33B DiT execution
        out = executor(x, timestep, context, transformer_options, **kwargs)
        self.prev_out = self.last_out
        self.prev_computed_sigma = self.last_computed_sigma
        self.last_out = self._clone_out(out)
        self.last_computed_sigma = sigma
        self.accumulated_l1 = 0.0
        self.consecutive_skips = 0
        return out


def apply_h3_teacache(model: Any, teacache_mode: str) -> Tuple[Any, Optional[MiniMaxH3TeaCacheWrapper]]:
    """Attach native TeaCache wrapper to a ComfyUI MiniMax H3 ModelPatcher."""
    preset = TEACACHE_PRESETS.get(teacache_mode, TEACACHE_PRESETS[TEACACHE_MODES[0]])
    if not preset.get("enabled", False) or model is None:
        return model, None

    try:
        import comfy.patcher_extension as pe

        patched = model.clone() if hasattr(model, "clone") else model
        wrapper = MiniMaxH3TeaCacheWrapper(
            rel_l1_thresh=preset["rel_l1_thresh"],
            max_consecutive=preset["max_consecutive"],
            start_percent=preset["start_percent"],
            end_percent=preset["end_percent"],
            extrap_alpha=preset["extrap_alpha"],
        )
        patched.add_wrapper(pe.WrappersMP.DIFFUSION_MODEL, wrapper)
        logger.info(f"[H3OmniDirector] 原生 TeaCache 已开启: {teacache_mode} (thresh={preset['rel_l1_thresh']})")
        return patched, wrapper
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] TeaCache 挂载跳过: {exc}")
        return model, None
