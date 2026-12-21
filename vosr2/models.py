"""Optimized VOSR 2.0 inference models: LightningDiT, truncated DINOv2-L, Qwen-Image 2D VAE.

Zero extra dependencies beyond ComfyUI's PyTorch/safetensors stack.
Key inference optimizations over stock VOSR2:
- SageAttention (via ComfyUI's tested adapter) for BOTH LightningDiT and DINOv2-L (head_dim=64),
  with automatic fallback to PyTorch SDPA (and clean handling during torch.compile).
- PyTorch fused `F.rms_norm` kernel instead of 5-op Python RMSNorm.
- Zero-copy cached 2D RoPE cos/sin tables and pure-tensor `rotate_half` (no einops overhead).
- Truncated DINOv2-L construction/loading (only blocks 0..layer_idx are instantiated and loaded,
  saving ~25% weights, RAM/VRAM, and load time with zero numerical change).
- Pre-cached Qwen 2D VAE normalization tensors and channels_last-friendly 2D conv path.
"""
from dataclasses import dataclass
import json
import logging
import math
from pathlib import Path

import torch
import torch.nn as nn
import torch.nn.functional as F
from safetensors.torch import load_file

import comfy.ops

ops = comfy.ops.disable_weight_init

try:
    from comfy.ldm.modules.attention import (
        SAGE_ATTENTION_IS_AVAILABLE,
        attention_sage,
    )
except Exception:
    SAGE_ATTENTION_IS_AVAILABLE = False
    attention_sage = None

_HAS_FUSED_RMS_NORM = hasattr(F, "rms_norm")
_SAGE_FAILED = False
_SAGE_LOGGED = False


def get_attention_backend() -> str:
    if SAGE_ATTENTION_IS_AVAILABLE and attention_sage is not None and not _SAGE_FAILED:
        return "sage"
    return "sdpa"


def _device_supports_sage(device: torch.device) -> bool:
    if device.type != "cuda":
        return False
    try:
        major, _ = torch.cuda.get_device_capability(device)
        return major >= 8
    except Exception:
        return False


def _fast_attention(q: torch.Tensor, k: torch.Tensor, v: torch.Tensor, heads: int) -> torch.Tensor:
    """B,H,N,D attention using SageAttention on sm80+ when available, else PyTorch SDPA."""
    global _SAGE_FAILED, _SAGE_LOGGED
    if (
        SAGE_ATTENTION_IS_AVAILABLE
        and attention_sage is not None
        and not _SAGE_FAILED
        and q.is_cuda
        and q.dtype in (torch.float16, torch.bfloat16)
        and q.shape[-1] in (64, 96, 128)
        and _device_supports_sage(q.device)
        and not torch.compiler.is_compiling()
    ):
        try:
            if not _SAGE_LOGGED:
                logging.info("[Comfyui-Formless/VOSR2] Attention backend: SageAttention")
                _SAGE_LOGGED = True
            return attention_sage(q, k, v, heads, skip_reshape=True, skip_output_reshape=True)
        except Exception as exc:
            _SAGE_FAILED = True
            logging.warning("[Comfyui-Formless/VOSR2] SageAttention failed, falling back to SDPA: %s", exc)
    return F.scaled_dot_product_attention(q, k, v)


# ---------------------------------------------------------------------------
# Fast RMSNorm, SwiGLU, and 2D Rotary Position Embeddings
# ---------------------------------------------------------------------------

class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6):
        super().__init__()
        self.dim = dim
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        if _HAS_FUSED_RMS_NORM:
            return F.rms_norm(x, (self.dim,), self.weight, self.eps)
        out = x.float()
        out = out * torch.rsqrt(out.pow(2).mean(-1, keepdim=True) + self.eps)
        return out.to(x.dtype) * self.weight


class SwiGLUFFN(nn.Module):
    def __init__(self, in_features: int, hidden_features: int, bias: bool = True):
        super().__init__()
        self.w12 = ops.Linear(in_features, 2 * hidden_features, bias=bias)
        self.w3 = ops.Linear(hidden_features, in_features, bias=bias)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x1, x2 = self.w12(x).chunk(2, dim=-1)
        return self.w3(F.silu(x1) * x2)


def rotate_half(x: torch.Tensor) -> torch.Tensor:
    """Pure-tensor pairwise rotation without einops parsing overhead."""
    x_pair = x.unflatten(-1, (-1, 2))
    x1, x2 = x_pair.unbind(-1)
    return torch.stack((-x2, x1), dim=-1).flatten(-2)


def _build_2d_rope_cos_sin(hw_seq_len: int, half_head_dim: int, pt_seq_len: int, device, dtype):
    theta = 10000.0
    freqs = 1.0 / (
        theta ** (torch.arange(0, half_head_dim, 2, device=device, dtype=torch.float32)[: (half_head_dim // 2)] / half_head_dim)
    )
    t = torch.arange(hw_seq_len, device=device, dtype=torch.float32) * (float(pt_seq_len) / float(hw_seq_len))
    angles = torch.outer(t, freqs)  # (S, half_head_dim // 2)
    angles = angles.repeat_interleave(2, dim=-1)  # (S, half_head_dim)
    gy = angles[:, None, :].expand(hw_seq_len, hw_seq_len, half_head_dim)
    gx = angles[None, :, :].expand(hw_seq_len, hw_seq_len, half_head_dim)
    full = torch.cat((gy, gx), dim=-1).reshape(-1, half_head_dim * 2)
    return full.cos().to(dtype).contiguous(), full.sin().to(dtype).contiguous()


class VisionRotaryEmbeddingFast(nn.Module):
    def __init__(self, dim: int, pt_seq_len: int = 16, theta: float = 10000.0):
        super().__init__()
        cos, sin = _build_2d_rope_cos_sin(pt_seq_len, dim, pt_seq_len, torch.device("cpu"), torch.float32)
        self.register_buffer("freqs_cos", cos)
        self.register_buffer("freqs_sin", sin)
        self._typed_cache = {}

    def get_cos_sin(self, device: torch.device, dtype: torch.dtype):
        key = (device.type, device.index, dtype)
        cached = self._typed_cache.get(key)
        if cached is not None:
            return cached
        cos = self.freqs_cos.to(device=device, dtype=dtype, non_blocking=True).contiguous()
        sin = self.freqs_sin.to(device=device, dtype=dtype, non_blocking=True).contiguous()
        if len(self._typed_cache) >= 4:
            self._typed_cache.clear()
        self._typed_cache[key] = (cos, sin)
        return cos, sin

    def forward(self, t: torch.Tensor) -> torch.Tensor:
        cos, sin = self.get_cos_sin(t.device, t.dtype)
        return t * cos + rotate_half(t) * sin


# ---------------------------------------------------------------------------
# LightningDiT (VOSR 2.0 1.4B One-Step Flow-Matching Backbone)
# ---------------------------------------------------------------------------

class PatchEmbed(nn.Module):
    def __init__(self, img_size: int, patch_size: int, in_chans: int, embed_dim: int, bias: bool = True):
        super().__init__()
        self.img_size = (img_size, img_size)
        self.patch_size = (patch_size, patch_size)
        self.proj = ops.Conv2d(in_chans, embed_dim, kernel_size=patch_size, stride=patch_size, bias=bias)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.proj(x).flatten(2).transpose(1, 2)


class Mlp(nn.Module):
    def __init__(self, in_features: int, hidden_features: int, out_features: int = None, act_layer=nn.GELU):
        super().__init__()
        out_features = out_features or in_features
        self.fc1 = ops.Linear(in_features, hidden_features)
        self.act = act_layer()
        self.fc2 = ops.Linear(hidden_features, out_features)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.fc2(self.act(self.fc1(x)))


def _modulate_adasin(x: torch.Tensor, shift: torch.Tensor, scale: torch.Tensor) -> torch.Tensor:
    return x * (1.0 + scale) + shift


class MultiHeadCrossAttention(nn.Module):
    def __init__(self, d_model: int, num_heads: int, qk_norm: bool = False):
        super().__init__()
        assert d_model % num_heads == 0
        self.d_model = d_model
        self.num_heads = num_heads
        self.head_dim = d_model // num_heads

        self.q_linear = ops.Linear(d_model, d_model)
        self.k_linear = ops.Linear(d_model, d_model)
        self.v_linear = ops.Linear(d_model, d_model)
        self.proj = ops.Linear(d_model, d_model)

        self.q_norm = RMSNorm(self.head_dim) if qk_norm else nn.Identity()
        self.k_norm = RMSNorm(self.head_dim) if qk_norm else nn.Identity()

    def forward(self, x: torch.Tensor, cond: torch.Tensor) -> torch.Tensor:
        B, N, C = x.shape
        B_cond, N_cond, _ = cond.shape

        q = self.q_linear(x).view(B, N, self.num_heads, self.head_dim).transpose(1, 2)
        k = self.k_linear(cond).view(B_cond, N_cond, self.num_heads, self.head_dim).transpose(1, 2)
        v = self.v_linear(cond).view(B_cond, N_cond, self.num_heads, self.head_dim).transpose(1, 2)

        q = self.q_norm(q)
        k = self.k_norm(k)

        out = _fast_attention(q, k, v, self.num_heads)
        out = out.transpose(1, 2).reshape(B, N, C)
        return self.proj(out)


class DiTAttention(nn.Module):
    def __init__(self, dim: int, num_heads: int = 8, qkv_bias: bool = False, qk_norm: bool = False, use_rmsnorm: bool = False):
        super().__init__()
        assert dim % num_heads == 0
        self.num_heads = num_heads
        self.head_dim = dim // num_heads

        norm_layer = RMSNorm if use_rmsnorm else ops.LayerNorm
        self.qkv = ops.Linear(dim, dim * 3, bias=qkv_bias)
        self.q_norm = norm_layer(self.head_dim) if qk_norm else nn.Identity()
        self.k_norm = norm_layer(self.head_dim) if qk_norm else nn.Identity()
        self.proj = ops.Linear(dim, dim)

    def forward(self, x: torch.Tensor, rope_cos_sin=None) -> torch.Tensor:
        B, N, C = x.shape
        qkv = self.qkv(x).reshape(B, N, 3, self.num_heads, self.head_dim).permute(2, 0, 3, 1, 4)
        q, k, v = qkv.unbind(0)
        q = self.q_norm(q)
        k = self.k_norm(k)

        if rope_cos_sin is not None:
            cos, sin = rope_cos_sin
            q = q * cos + rotate_half(q) * sin
            k = k * cos + rotate_half(k) * sin

        out = _fast_attention(q, k, v, self.num_heads)
        out = out.transpose(1, 2).reshape(B, N, C)
        return self.proj(out)


class TimestepEmbedder(nn.Module):
    def __init__(self, hidden_size: int, frequency_embedding_size: int = 256):
        super().__init__()
        self.frequency_embedding_size = frequency_embedding_size
        self.mlp = nn.Sequential(
            ops.Linear(frequency_embedding_size, hidden_size, bias=True),
            nn.SiLU(),
            ops.Linear(hidden_size, hidden_size, bias=True),
        )

    @staticmethod
    def timestep_embedding(t: torch.Tensor, dim: int, max_period: int = 10000) -> torch.Tensor:
        half = dim // 2
        freqs = torch.exp(
            -math.log(max_period) * torch.arange(0, half, device=t.device, dtype=torch.float32) / half
        )
        args = t[:, None].float() * freqs[None]
        emb = torch.cat((torch.cos(args), torch.sin(args)), dim=-1)
        if dim % 2:
            emb = torch.cat((emb, torch.zeros_like(emb[:, :1])), dim=-1)
        return emb

    def forward(self, t: torch.Tensor) -> torch.Tensor:
        t_freq = self.timestep_embedding(t, self.frequency_embedding_size)
        return self.mlp(t_freq.to(self.mlp[0].weight.dtype))


class LightningDiTBlock(nn.Module):
    def __init__(
        self,
        hidden_size: int,
        num_heads: int,
        mlp_ratio: float = 4.0,
        use_qknorm: bool = False,
        use_swiglu: bool = False,
        use_rmsnorm: bool = False,
        z_dims=None,
    ):
        super().__init__()
        if not use_rmsnorm:
            self.norm1 = ops.LayerNorm(hidden_size, elementwise_affine=False, eps=1e-6)
            self.norm2 = ops.LayerNorm(hidden_size, elementwise_affine=False, eps=1e-6)
        else:
            self.norm1 = RMSNorm(hidden_size)
            self.norm2 = RMSNorm(hidden_size)

        self.attn = DiTAttention(
            hidden_size, num_heads=num_heads, qkv_bias=True, qk_norm=use_qknorm, use_rmsnorm=use_rmsnorm
        )

        mlp_hidden = int(hidden_size * mlp_ratio)
        if use_swiglu:
            self.mlp = SwiGLUFFN(hidden_size, int(2 / 3 * mlp_hidden))
        else:
            self.mlp = Mlp(hidden_size, mlp_hidden, act_layer=lambda: nn.GELU(approximate="tanh"))

        self.scale_shift_table = nn.Parameter(torch.empty(6, hidden_size))
        self.z_dims = z_dims
        if self.z_dims is not None:
            self.cross_attn = MultiHeadCrossAttention(d_model=hidden_size, num_heads=num_heads, qk_norm=use_qknorm)

    def forward(self, x: torch.Tensor, c0: torch.Tensor, z=None, rope_cos_sin=None) -> torch.Tensor:
        B = x.shape[0]
        shift_msa, scale_msa, gate_msa, shift_mlp, scale_mlp, gate_mlp = (
            self.scale_shift_table[None] + c0.reshape(B, 6, -1)
        ).chunk(6, dim=1)

        x = x + gate_msa * self.attn(_modulate_adasin(self.norm1(x), shift_msa, scale_msa), rope_cos_sin=rope_cos_sin)
        if self.z_dims is not None and z is not None:
            x = x + self.cross_attn(x, z)
        x = x + gate_mlp * self.mlp(_modulate_adasin(self.norm2(x), shift_mlp, scale_mlp))
        return x


class FinalLayer(nn.Module):
    def __init__(self, hidden_size: int, patch_size: int, out_channels: int, use_rmsnorm: bool = False):
        super().__init__()
        self.norm_final = RMSNorm(hidden_size) if use_rmsnorm else ops.LayerNorm(hidden_size, elementwise_affine=False, eps=1e-6)
        self.linear = ops.Linear(hidden_size, patch_size * patch_size * out_channels, bias=True)
        self.adaLN_modulation = nn.Sequential(nn.SiLU(), ops.Linear(hidden_size, 2 * hidden_size, bias=True))

    def forward(self, x: torch.Tensor, c: torch.Tensor) -> torch.Tensor:
        shift, scale = self.adaLN_modulation(c).chunk(2, dim=1)
        x = self.norm_final(x) * (1.0 + scale.unsqueeze(1)) + shift.unsqueeze(1)
        return self.linear(x)


class LightningDiT(nn.Module):
    def __init__(
        self,
        input_size: int = 32,
        patch_size: int = 2,
        in_channels: int = 32,
        out_channels: int = 16,
        hidden_size: int = 1536,
        depth: int = 36,
        num_heads: int = 24,
        mlp_ratio: float = 4.0,
        use_qknorm: bool = False,
        use_swiglu: bool = False,
        use_rope: bool = False,
        use_rmsnorm: bool = False,
        z_dims=None,
        encdim_ratio: int = 2,
        num_fused_layers: int = 1,
        auxiliary_time_cond: bool = False,
    ):
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.patch_size = patch_size
        self.num_heads = num_heads
        self.use_rope = use_rope
        self.hidden_size = hidden_size

        self.x_embedder = PatchEmbed(input_size, patch_size, in_channels, hidden_size, bias=True)
        self.t_embedder = TimestepEmbedder(hidden_size)

        if self.use_rope:
            half_head_dim = hidden_size // num_heads // 2
            hw_seq_len = input_size // patch_size
            self.feat_rope = VisionRotaryEmbeddingFast(dim=half_head_dim, pt_seq_len=hw_seq_len)
        else:
            self.feat_rope = None

        self.t_block = nn.Sequential(nn.SiLU(), ops.Linear(hidden_size, 6 * hidden_size, bias=True))
        self.blocks = nn.ModuleList([
            LightningDiTBlock(
                hidden_size,
                num_heads,
                mlp_ratio=mlp_ratio,
                use_qknorm=use_qknorm,
                use_swiglu=use_swiglu,
                use_rmsnorm=use_rmsnorm,
                z_dims=z_dims,
            )
            for _ in range(depth)
        ])
        self.final_layer = FinalLayer(hidden_size, patch_size, out_channels, use_rmsnorm=use_rmsnorm)

        self.z_dims = z_dims
        if self.z_dims is not None:
            self.num_fused_layers = num_fused_layers
            self.layer_norm = ops.LayerNorm(z_dims)
            self.mlp_ca = Mlp(z_dims, hidden_size * encdim_ratio, out_features=hidden_size, act_layer=lambda: nn.GELU(approximate="tanh"))

        self.auxiliary_time_cond = auxiliary_time_cond
        self.r_embedder = TimestepEmbedder(hidden_size) if auxiliary_time_cond else None
        self._dynamic_rope_cache = {}
        self._const_t_cache = {}

    def clear_runtime_caches(self):
        self._dynamic_rope_cache.clear()
        self._const_t_cache.clear()
        if self.feat_rope is not None:
            self.feat_rope._typed_cache.clear()

    def _get_rope_cos_sin(self, hw_seq_len: int, device: torch.device, dtype: torch.dtype):
        if not self.use_rope:
            return None
        train_hw = self.x_embedder.img_size[0] // self.patch_size
        if hw_seq_len == train_hw and self.feat_rope is not None:
            return self.feat_rope.get_cos_sin(device, dtype)

        key = (int(hw_seq_len), device.type, device.index, dtype)
        cached = self._dynamic_rope_cache.get(key)
        if cached is not None:
            return cached
        half_head_dim = self.hidden_size // self.num_heads // 2
        pair = _build_2d_rope_cos_sin(hw_seq_len, half_head_dim, train_hw, device, dtype)
        if len(self._dynamic_rope_cache) >= 8:
            self._dynamic_rope_cache.clear()
        self._dynamic_rope_cache[key] = pair
        return pair

    def unpatchify(self, x: torch.Tensor, h: int, w: int) -> torch.Tensor:
        c = self.out_channels
        p = self.patch_size
        x = x.reshape(x.shape[0], h, w, p, p, c)
        return x.permute(0, 5, 1, 3, 2, 4).reshape(x.shape[0], c, h * p, w * p)

    def forward_flexible(self, x: torch.Tensor, t: torch.Tensor, r=None, z=None) -> torch.Tensor:
        N, _, H, W = x.shape
        assert H == W, "LightningDiT forward_flexible requires square latent tiles"
        hw_seq_len = H // self.patch_size

        x = self.x_embedder(x)
        t_raw = t
        t_emb = self.t_embedder(t)
        if self.r_embedder is not None and r is not None:
            c = t_emb + self.r_embedder(r) * (t_raw - r).unsqueeze(-1)
        else:
            c = t_emb
        c0 = self.t_block(c)

        if self.z_dims is not None and z is not None:
            z_cond = z[0] if isinstance(z, (list, tuple)) else z
            z_cond = self.mlp_ca(self.layer_norm(z_cond))
        else:
            z_cond = None

        rope_cos_sin = self._get_rope_cos_sin(hw_seq_len, x.device, x.dtype)

        for block in self.blocks:
            x = block(x, c0, z=z_cond, rope_cos_sin=rope_cos_sin)

        x = self.final_layer(x, c)
        return self.unpatchify(x, hw_seq_len, hw_seq_len)


# ---------------------------------------------------------------------------
# Truncated DINOv2 ViT-L/14 (only instantiates & loads blocks 0..layer_idx)
# ---------------------------------------------------------------------------

class DinoPatchEmbed(nn.Module):
    def __init__(self, patch_size: int, embed_dim: int):
        super().__init__()
        self.patch_size = patch_size
        self.proj = ops.Conv2d(3, embed_dim, kernel_size=patch_size, stride=patch_size)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.proj(x).flatten(2).transpose(1, 2)


class LayerScale(nn.Module):
    def __init__(self, dim: int):
        super().__init__()
        self.gamma = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * self.gamma


class DinoAttention(nn.Module):
    def __init__(self, dim: int, num_heads: int):
        super().__init__()
        self.num_heads = num_heads
        self.head_dim = dim // num_heads
        self.qkv = ops.Linear(dim, dim * 3, bias=True)
        self.proj = ops.Linear(dim, dim, bias=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        B, N, C = x.shape
        qkv = self.qkv(x).reshape(B, N, 3, self.num_heads, self.head_dim).permute(2, 0, 3, 1, 4)
        q, k, v = qkv.unbind(0)
        out = _fast_attention(q, k, v, self.num_heads)
        return self.proj(out.transpose(1, 2).reshape(B, N, C))


class DinoBlock(nn.Module):
    def __init__(self, dim: int, num_heads: int, mlp_ratio: float):
        super().__init__()
        self.norm1 = ops.LayerNorm(dim, eps=1e-6)
        self.attn = DinoAttention(dim, num_heads)
        self.ls1 = LayerScale(dim)
        self.norm2 = ops.LayerNorm(dim, eps=1e-6)
        self.mlp = Mlp(dim, int(dim * mlp_ratio))
        self.ls2 = LayerScale(dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = x + self.ls1(self.attn(self.norm1(x)))
        x = x + self.ls2(self.mlp(self.norm2(x)))
        return x


class DinoVisionTransformer(nn.Module):
    """DINOv2 ViT-L/14 truncated to `num_blocks = layer_idx + 1` (18 of 24 blocks for VOSR 2.0)."""

    def __init__(
        self,
        img_size: int = 518,
        patch_size: int = 14,
        embed_dim: int = 1024,
        num_blocks: int = 18,
        num_heads: int = 16,
        mlp_ratio: float = 4.0,
    ):
        super().__init__()
        self.patch_size = patch_size
        self.embed_dim = embed_dim
        self.num_blocks = num_blocks
        self.patch_embed = DinoPatchEmbed(patch_size, embed_dim)
        num_patches = (img_size // patch_size) ** 2

        self.cls_token = nn.Parameter(torch.zeros(1, 1, embed_dim))
        self.pos_embed = nn.Parameter(torch.zeros(1, num_patches + 1, embed_dim))
        self.blocks = nn.ModuleList([DinoBlock(embed_dim, num_heads, mlp_ratio) for _ in range(num_blocks)])
        self._pos_embed_cache = {}

    def clear_runtime_caches(self):
        self._pos_embed_cache.clear()

    def interpolate_pos_encoding(self, x: torch.Tensor, w: int, h: int) -> torch.Tensor:
        previous_dtype = x.dtype
        npatch = x.shape[1] - 1
        N = self.pos_embed.shape[1] - 1
        if npatch == N and w == h:
            return self.pos_embed
        key = (h, w, x.device.type, x.device.index, previous_dtype)
        cached = self._pos_embed_cache.get(key)
        if cached is not None:
            return cached

        pos_embed = self.pos_embed.float()
        class_pos = pos_embed[:, 0]
        patch_pos = pos_embed[:, 1:]
        dim = x.shape[-1]
        w0 = (w // self.patch_size) + 0.1
        h0 = (h // self.patch_size) + 0.1
        grid = int(math.sqrt(N))
        patch_pos = F.interpolate(
            patch_pos.reshape(1, grid, grid, dim).permute(0, 3, 1, 2),
            scale_factor=(w0 / grid, h0 / grid),
            mode="bicubic",
        )
        patch_pos = patch_pos.permute(0, 2, 3, 1).view(1, -1, dim)
        result = torch.cat((class_pos.unsqueeze(0), patch_pos), dim=1).to(device=x.device, dtype=previous_dtype).contiguous()
        if len(self._pos_embed_cache) >= 8:
            self._pos_embed_cache.clear()
        self._pos_embed_cache[key] = result.detach()
        return result

    def forward_features(self, x: torch.Tensor) -> torch.Tensor:
        B, _, w, h = x.shape
        x = self.patch_embed(x)
        cls_tokens = self.cls_token.expand(B, -1, -1)
        x = torch.cat((cls_tokens, x), dim=1)
        x = x + self.interpolate_pos_encoding(x, w, h)
        for block in self.blocks:
            x = block(x)
        return x[:, 1:]


def build_dinov2_vitl14_truncated(layer_idx: int = 17) -> DinoVisionTransformer:
    return DinoVisionTransformer(
        img_size=518,
        patch_size=14,
        embed_dim=1024,
        num_blocks=int(layer_idx) + 1,
        num_heads=16,
        mlp_ratio=4.0,
    )


# ---------------------------------------------------------------------------
# Qwen-Image 2D VAE
# ---------------------------------------------------------------------------

DEFAULT_LATENTS_MEAN = [
    -0.7571, -0.7089, -0.9113, 0.1075, -0.1745, 0.9653, -0.1517, 1.5508,
    0.4134, -0.0715, 0.5517, -0.3632, -0.1922, -0.9497, 0.2503, -0.2921,
]
DEFAULT_LATENTS_STD = [
    2.8184, 1.4541, 2.3275, 2.6558, 1.2196, 1.7708, 2.6052, 2.0743,
    3.2687, 2.1526, 2.8652, 1.5579, 1.6382, 1.1253, 2.8251, 1.9160,
]


class DiagonalGaussianDistribution:
    def __init__(self, parameters: torch.Tensor):
        self.mean, logvar = parameters.chunk(2, dim=1)
        self.logvar = torch.clamp(logvar, -30.0, 20.0)

    def mode(self) -> torch.Tensor:
        return self.mean


@dataclass
class EncoderOutput:
    latent_dist: DiagonalGaussianDistribution


@dataclass
class DecoderOutput:
    sample: torch.Tensor


class RMSNorm2D(nn.Module):
    def __init__(self, dim: int, bias: bool = False):
        super().__init__()
        self.scale = dim ** 0.5
        self.gamma = nn.Parameter(torch.ones(dim, 1, 1))
        self.bias = nn.Parameter(torch.zeros(dim, 1, 1)) if bias else None

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # BF16 shares FP32's exponent range so F.normalize is overflow-safe without a full FP32 copy;
        # only upcast for FP16 where squared channel sums can overflow 65504.
        if x.dtype == torch.float16:
            normed = F.normalize(x.float(), dim=1).to(x.dtype)
        else:
            normed = F.normalize(x, dim=1)
        out = normed * (self.scale * self.gamma.to(x.dtype))
        if self.bias is not None:
            out = out + self.bias.to(x.dtype)
        return out


class ResidualBlock2D(nn.Module):
    def __init__(self, in_dim: int, out_dim: int):
        super().__init__()
        self.norm1 = RMSNorm2D(in_dim)
        self.conv1 = ops.Conv2d(in_dim, out_dim, kernel_size=3, padding=1)
        self.norm2 = RMSNorm2D(out_dim)
        self.conv2 = ops.Conv2d(out_dim, out_dim, kernel_size=3, padding=1)
        self.conv_shortcut = ops.Conv2d(in_dim, out_dim, kernel_size=1) if in_dim != out_dim else nn.Identity()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.conv_shortcut(x)
        x = self.conv1(F.silu(self.norm1(x)))
        x = self.conv2(F.silu(self.norm2(x)))
        return x + h


class AttentionBlock2D(nn.Module):
    def __init__(self, dim: int):
        super().__init__()
        self.norm = RMSNorm2D(dim)
        self.to_qkv = ops.Conv2d(dim, dim * 3, kernel_size=1)
        self.proj = ops.Conv2d(dim, dim, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        identity = x
        b, c, h, w = x.shape
        qkv = self.to_qkv(self.norm(x)).reshape(b, 3, c, h * w).permute(0, 1, 3, 2).contiguous()
        q, k, v = qkv.unbind(dim=1)
        x_attn = F.scaled_dot_product_attention(q[:, None], k[:, None], v[:, None]).squeeze(1)
        x_attn = x_attn.permute(0, 2, 1).reshape(b, c, h, w)
        return self.proj(x_attn) + identity


class Resample2D(nn.Module):
    def __init__(self, dim: int, mode: str):
        super().__init__()
        if mode == "upsample2d":
            self.resample = nn.Sequential(
                nn.Upsample(scale_factor=2.0, mode="nearest"),
                ops.Conv2d(dim, dim // 2, kernel_size=3, padding=1),
            )
        elif mode == "downsample2d":
            self.resample = nn.Sequential(
                nn.ZeroPad2d((0, 1, 0, 1)),
                ops.Conv2d(dim, dim, kernel_size=3, stride=2),
            )
        else:
            self.resample = nn.Identity()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.resample(x)


class MidBlock2D(nn.Module):
    def __init__(self, dim: int, num_layers: int = 1):
        super().__init__()
        resnets = [ResidualBlock2D(dim, dim)]
        attentions = []
        for _ in range(num_layers):
            attentions.append(AttentionBlock2D(dim))
            resnets.append(ResidualBlock2D(dim, dim))
        self.attentions = nn.ModuleList(attentions)
        self.resnets = nn.ModuleList(resnets)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.resnets[0](x)
        for attn, resnet in zip(self.attentions, self.resnets[1:]):
            x = resnet(attn(x))
        return x


class Encoder2D(nn.Module):
    def __init__(self, dim=96, z_dim=32, dim_mult=(1, 2, 4, 4), num_res_blocks=2, attn_scales=()):
        super().__init__()
        dims = [dim * u for u in [1] + list(dim_mult)]
        scale = 1.0
        self.conv_in = ops.Conv2d(3, dims[0], kernel_size=3, padding=1)
        self.down_blocks = nn.ModuleList([])
        for i, (in_dim, out_dim) in enumerate(zip(dims[:-1], dims[1:])):
            for _ in range(num_res_blocks):
                self.down_blocks.append(ResidualBlock2D(in_dim, out_dim))
                if scale in attn_scales:
                    self.down_blocks.append(AttentionBlock2D(out_dim))
                in_dim = out_dim
            if i != len(dim_mult) - 1:
                self.down_blocks.append(Resample2D(out_dim, mode="downsample2d"))
                scale /= 2.0
        self.mid_block = MidBlock2D(out_dim, num_layers=1)
        self.norm_out = RMSNorm2D(out_dim)
        self.conv_out = ops.Conv2d(out_dim, z_dim, kernel_size=3, padding=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.conv_in(x)
        for layer in self.down_blocks:
            x = layer(x)
        x = self.mid_block(x)
        return self.conv_out(F.silu(self.norm_out(x)))


class UpBlock2D(nn.Module):
    def __init__(self, in_dim: int, out_dim: int, num_res_blocks: int, upsample_mode=None):
        super().__init__()
        resnets = []
        cur = in_dim
        for _ in range(num_res_blocks + 1):
            resnets.append(ResidualBlock2D(cur, out_dim))
            cur = out_dim
        self.resnets = nn.ModuleList(resnets)
        self.upsamplers = nn.ModuleList([Resample2D(out_dim, mode=upsample_mode)]) if upsample_mode is not None else None

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        for resnet in self.resnets:
            x = resnet(x)
        if self.upsamplers is not None:
            x = self.upsamplers[0](x)
        return x


class Decoder2D(nn.Module):
    def __init__(self, dim=96, z_dim=16, dim_mult=(1, 2, 4, 4), num_res_blocks=2):
        super().__init__()
        dim_mult = list(dim_mult)
        dims = [dim * u for u in [dim_mult[-1]] + dim_mult[::-1]]
        self.conv_in = ops.Conv2d(z_dim, dims[0], kernel_size=3, padding=1)
        self.mid_block = MidBlock2D(dims[0], num_layers=1)
        self.up_blocks = nn.ModuleList([])
        for i, (in_dim, out_dim) in enumerate(zip(dims[:-1], dims[1:])):
            if i > 0:
                in_dim = in_dim // 2
            upsample_mode = "upsample2d" if i != len(dim_mult) - 1 else None
            self.up_blocks.append(UpBlock2D(in_dim, out_dim, num_res_blocks, upsample_mode))
        self.norm_out = RMSNorm2D(out_dim)
        self.conv_out = ops.Conv2d(out_dim, 3, kernel_size=3, padding=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.conv_in(x)
        x = self.mid_block(x)
        for up_block in self.up_blocks:
            x = up_block(x)
        return self.conv_out(F.silu(self.norm_out(x)))


class AutoencoderKLQwenImage2D(nn.Module):
    def __init__(
        self,
        base_dim: int = 96,
        z_dim: int = 16,
        dim_mult=(1, 2, 4, 4),
        num_res_blocks: int = 2,
        attn_scales=(),
        latents_mean=None,
        latents_std=None,
    ):
        super().__init__()
        self.z_dim = z_dim
        self.latents_mean = list(latents_mean) if latents_mean is not None else list(DEFAULT_LATENTS_MEAN)
        self.latents_std = list(latents_std) if latents_std is not None else list(DEFAULT_LATENTS_STD)

        self.encoder = Encoder2D(dim=base_dim, z_dim=z_dim * 2, dim_mult=dim_mult, num_res_blocks=num_res_blocks, attn_scales=attn_scales)
        self.quant_conv = ops.Conv2d(z_dim * 2, z_dim * 2, kernel_size=1)
        self.post_quant_conv = ops.Conv2d(z_dim, z_dim, kernel_size=1)
        self.decoder = Decoder2D(dim=base_dim, z_dim=z_dim, dim_mult=dim_mult, num_res_blocks=num_res_blocks)

        self._norm_cache = {}

    def get_norm_tensors(self, device: torch.device):
        key = (device.type, device.index)
        cached = self._norm_cache.get(key)
        if cached is not None:
            return cached
        mean = torch.tensor(self.latents_mean, device=device, dtype=torch.float32).view(1, -1, 1, 1)
        inv_std = (1.0 / torch.tensor(self.latents_std, device=device, dtype=torch.float32)).view(1, -1, 1, 1)
        self._norm_cache[key] = (mean, inv_std)
        return mean, inv_std

    def encode_mode(self, x: torch.Tensor) -> torch.Tensor:
        h = self.quant_conv(self.encoder(x))
        return h.chunk(2, dim=1)[0]

    def decode_sample(self, z: torch.Tensor) -> torch.Tensor:
        return self.decoder(self.post_quant_conv(z)).clamp(-1.0, 1.0)

    @classmethod
    def from_pretrained(cls, path: Path) -> "AutoencoderKLQwenImage2D":
        path = Path(path)
        with open(path / "config.json", "r", encoding="utf-8") as f:
            cfg = json.load(f)
        model = cls(
            base_dim=cfg.get("base_dim", 96),
            z_dim=cfg.get("z_dim", 16),
            dim_mult=tuple(cfg.get("dim_mult", (1, 2, 4, 4))),
            num_res_blocks=cfg.get("num_res_blocks", 2),
            attn_scales=tuple(cfg.get("attn_scales", ())),
            latents_mean=cfg.get("latents_mean"),
            latents_std=cfg.get("latents_std"),
        )
        weight_path = path / "diffusion_pytorch_model.safetensors"
        sd = load_file(str(weight_path), device="cpu")
        missing, unexpected = model.load_state_dict(sd, strict=False, assign=True)
        if missing or unexpected:
            raise RuntimeError(
                f"VOSR2 VAE 权重与结构不匹配 ({weight_path}): missing={missing}, unexpected={unexpected}"
            )
        return model
