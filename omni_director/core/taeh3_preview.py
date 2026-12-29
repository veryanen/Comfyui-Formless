"""
TAEH3 Live Preview Decoder + Instant Early Stop Controller for MiniMax H3 Sampling.
  - Uses ComfyUI v0.48+ native 3D Video TAE loader (`comfy.sd.VAE`) when `taeh3*.safetensors` is placed in `models/vae_approx/`.
  - Uses official calibrated MiniMax H3 24->3 `latent_rgb_factors` + `latent_rgb_factors_bias` (from ComfyUI `MiniMaxH3Video`)
    for true natural colors immediately even when `taeh3` is not installed.
"""

import base64
import io
import logging
import os
import threading
import time
from typing import Any, Dict, List, Optional

import numpy as np
from PIL import Image
import torch
import torch.nn.functional as F

from .h3_bridge import unpack_av_latent

logger = logging.getLogger("H3OmniDirector.LivePreview")

# Official calibrated MiniMax H3 24-channel video latent -> RGB projection (from ComfyUI v0.48.0 MiniMaxH3Video)
MINIMAX_H3_LATENT_RGB_FACTORS = [
    [-0.018555,  0.024344, -0.017536],
    [ 0.150164,  0.137244,  0.129221],
    [ 0.027367, -0.050369, -0.208606],
    [-0.000793, -0.164622, -0.323161],
    [-0.048556,  0.013970, -0.074286],
    [ 0.011740,  0.014172, -0.006906],
    [ 0.061517,  0.061212,  0.110025],
    [ 0.035321,  0.086879,  0.110059],
    [-0.017426,  0.002997,  0.035356],
    [ 0.531539,  0.548819,  0.624404],
    [-0.024968, -0.040234, -0.034302],
    [-0.032549, -0.029096, -0.017221],
    [ 0.022609,  0.020286,  0.050661],
    [-0.084001, -0.038131, -0.020805],
    [-0.018830,  0.010412,  0.061120],
    [ 0.020777,  0.011196, -0.030994],
    [-0.008390, -0.012201, -0.025687],
    [-0.013281, -0.002924,  0.006331],
    [ 0.000260,  0.001833, -0.011038],
    [ 0.105471,  0.100482,  0.132106],
    [ 0.016529,  0.015213,  0.009999],
    [-0.014015, -0.017438, -0.019134],
    [-0.033787, -0.009984, -0.019725],
    [ 0.004224,  0.017284,  0.027196],
]
MINIMAX_H3_LATENT_RGB_BIAS = [0.057426, -0.022078, -0.071449]


class EarlyStopController:
    """Thread-safe abort controller so clicking 'Stop' discards only the active unfinished clip."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._abort_requested = False
        self._active_node_id: Optional[str] = None
        self._reason: str = ""

    def begin_run(self, node_id: Optional[str] = None) -> None:
        with self._lock:
            self._abort_requested = False
            self._active_node_id = node_id
            self._reason = ""

    def request_stop(self, reason: str = "用户手动停止采样以更换需求") -> Dict[str, Any]:
        with self._lock:
            self._abort_requested = True
            self._reason = reason
            node_id = self._active_node_id
        try:
            import comfy.model_management as mm

            mm.interrupt_current_processing(True)
        except Exception:
            pass
        return {"stopped": True, "node_id": node_id, "reason": reason}

    def is_aborted(self) -> bool:
        with self._lock:
            return self._abort_requested

    def clear(self) -> None:
        with self._lock:
            self._abort_requested = False
            self._reason = ""


EARLY_STOP = EarlyStopController()


class TAEH3LiveDecoder:
    """
    Decodes MiniMax H3 24-channel video latents into true-color RGB preview frames:
      1. If `taeh3*.safetensors` is present in `models/vae_approx/`, loads it via ComfyUI's native 3D Video TAE `VAE(...)`.
      2. Otherwise uses ComfyUI's official calibrated `MiniMaxH3Video.latent_rgb_factors` + bias for accurate natural colors.
    """

    def __init__(self) -> None:
        self._taeh3_vae = None
        self._taeh3_path: Optional[str] = None
        self._loaded_attempted = False
        # [3, 24] linear weight & [3] bias matching ComfyUI Latent2RGBPreviewer
        self._rgb_weight = torch.tensor(MINIMAX_H3_LATENT_RGB_FACTORS, dtype=torch.float32).transpose(0, 1).contiguous()
        self._rgb_bias = torch.tensor(MINIMAX_H3_LATENT_RGB_BIAS, dtype=torch.float32).contiguous()

    def _find_taeh3_path(self) -> Optional[str]:
        try:
            import folder_paths

            for fn in folder_paths.get_filename_list("vae_approx"):
                if "taeh3" in fn.lower():
                    p = folder_paths.get_full_path("vae_approx", fn)
                    if p and os.path.exists(p):
                        return p
        except Exception:
            pass
        return None

    def ensure_loaded(self) -> bool:
        if self._loaded_attempted:
            return self._taeh3_vae is not None
        self._loaded_attempted = True
        path = self._find_taeh3_path()
        if not path:
            logger.info("[H3OmniDirector] 未找到 taeh3，使用官方校准 24D->RGB 真实色彩实时预览。")
            return False
        self._taeh3_path = path
        try:
            import comfy.utils
            from comfy.sd import VAE

            vae = VAE(comfy.utils.load_torch_file(path))
            if hasattr(vae, "first_stage_model") and hasattr(vae.first_stage_model, "show_progress_bar"):
                vae.first_stage_model.show_progress_bar = False
            self._taeh3_vae = vae
            logger.info(f"[H3OmniDirector] 已加载原生 TAEH3 高清视频实时预览解码器: {path}")
            return True
        except Exception as exc:
            logger.warning(f"[H3OmniDirector] TAEH3 加载失败 ({exc})，已自动切回官方校准 24D->RGB 预览。")
            self._taeh3_vae = None
            return False

    @torch.no_grad()
    def decode_preview_frames(
        self,
        latent_samples: Any,
        max_frames: int = 4,
        max_side: int = 384,
    ) -> List[str]:
        """Decode up to `max_frames` representative latent frames into true-color JPEG strings."""
        video_lat, _, _ = unpack_av_latent(latent_samples)
        if video_lat is None or not isinstance(video_lat, torch.Tensor):
            return []

        x = video_lat.detach()
        if x.ndim == 4:
            x = x.unsqueeze(2)
        if x.ndim != 5:
            return []

        t_total = x.shape[2]
        if t_total <= max_frames:
            indices = list(range(t_total))
        else:
            indices = sorted(set(np.linspace(0, t_total - 1, max_frames, dtype=int).tolist()))

        sub = x[:1, :, indices, :, :]  # [1, C, K, H, W]
        self.ensure_loaded()

        rgb_frames: List[np.ndarray] = []
        if self._taeh3_vae is not None:
            try:
                for k in range(sub.shape[2]):
                    dec = self._taeh3_vae.decode(sub[:, :, k : k + 1, :, :])
                    # ComfyUI TAEHV VAE decode returns [B, T, H, W, 3] or [T, H, W, 3] in [0, 1]
                    if dec.ndim == 5:
                        dec = dec[0, 0]
                    elif dec.ndim == 4:
                        dec = dec[0]
                    arr = dec.clamp(0.0, 1.0).cpu().float().numpy()
                    rgb_frames.append((arr * 255.0).astype(np.uint8))
            except Exception as exc:
                logger.debug(f"[H3OmniDirector] TAEH3 decode fallback to calibrated RGB: {exc}")
                rgb_frames = []

        if not rgb_frames:
            sub_f = sub.float()
            c = min(sub_f.shape[1], self._rgb_weight.shape[1])
            w_mat = self._rgb_weight[:, :c].to(device=sub_f.device, dtype=sub_f.dtype)
            b_vec = self._rgb_bias.to(device=sub_f.device, dtype=sub_f.dtype)
            # sub_f[0, :c] shape: [C, K, H, W] -> [K, H, W, C] -> linear -> [K, H, W, 3]
            lat_khwc = sub_f[0, :c].permute(1, 2, 3, 0).contiguous()
            rgb_raw = F.linear(lat_khwc, w_mat, bias=b_vec)
            # Match ComfyUI preview_to_image(do_scale=True): (-1..1) -> (0..1) -> uint8
            rgb_u8 = (((rgb_raw + 1.0) * 0.5).clamp(0.0, 1.0) * 255.0).byte().cpu().numpy()
            rgb_frames = [rgb_u8[k] for k in range(rgb_u8.shape[0])]

        encoded: List[str] = []
        for frame_u8 in rgb_frames:
            img = Image.fromarray(frame_u8, mode="RGB")
            w, h = img.size
            scale = max_side / float(max(w, h, 1))
            new_w = max(64, int(round(w * scale)))
            new_h = max(64, int(round(h * scale)))
            img = img.resize((new_w, new_h), Image.Resampling.BICUBIC)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=82)
            encoded.append("data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))
        return encoded


TAEH3_DECODER = TAEH3LiveDecoder()


def make_live_preview_callback(
    node_id: Optional[str],
    total_steps: int,
    scene_label: str,
    run_mode: str,
    enable_preview: bool = True,
):
    """
    Create a ComfyUI sampler step callback that:
      - Checks EARLY_STOP immediately at every step.
      - Decodes live animated RGB preview frames via TAEH3 or calibrated MiniMax H3 RGB matrix.
      - Streams progress, ETA, and frames to Node 4's UI panel via PromptServer WebSocket.
    """
    start_time = time.time()

    def _callback(step: int, denoised: Any, x: Any, total: int) -> None:
        if EARLY_STOP.is_aborted():
            raise InterruptedError("H3_OMNI_EARLY_STOP: 用户已点击停止采样，已安全中止当前段。")

        t_steps = max(1, int(total or total_steps))
        cur_step = min(t_steps, int(step) + 1)
        elapsed = max(0.01, time.time() - start_time)
        sec_per_step = elapsed / float(cur_step)
        eta = max(0.0, sec_per_step * (t_steps - cur_step))

        frames_b64: List[str] = []
        if enable_preview:
            target = denoised if denoised is not None else x
            try:
                frames_b64 = TAEH3_DECODER.decode_preview_frames(target, max_frames=4, max_side=384)
            except Exception as exc:
                logger.debug(f"[H3OmniDirector] Step preview decode skipped: {exc}")

        payload = {
            "node_id": str(node_id or ""),
            "step": cur_step,
            "total_steps": t_steps,
            "elapsed_sec": round(elapsed, 1),
            "eta_sec": round(eta, 1),
            "scene_label": scene_label,
            "run_mode": run_mode,
            "decoder_mode": "TAEH3" if TAEH3_DECODER._taeh3_vae is not None else "校准RGB预览",
            "frames": frames_b64,
        }
        try:
            from server import PromptServer

            inst = getattr(PromptServer, "instance", None)
            if inst is not None:
                inst.send_sync("h3_omni_preview", payload)
        except Exception:
            pass

    return _callback
