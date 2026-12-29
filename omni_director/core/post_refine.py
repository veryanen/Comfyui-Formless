"""
Temporal-Consistent Distant Face-Fix & Video Super-Resolution Post-Processor for MiniMax H3.
Runs cleanly after multi-segment stitching (zero extra nodes on canvas) and auto-detects any installed
ComfyUI face restoration / upscale models with smooth temporal delta blending to prevent face flickering.
"""

import logging
import math
import os
from typing import Any, Callable, Dict, List, Optional, Tuple

import torch
import torch.nn.functional as F

from .h3_bridge import get_comfy_node_class, invoke_comfy_node
from .hardware import soft_empty_vram

logger = logging.getLogger("H3OmniDirector.PostRefine")

UPSCALE_MODES = [
    "关闭 (原始分辨率)",
    "1.5× 高清增强",
    "2.0× 超清放大 (1080P/2K)",
    "1.5× 瞬时锐化 (GPU 3秒免模型)",
]


def _parse_upscale_factor(mode: str) -> float:
    low = (mode or "").lower()
    if "2.0" in low or "2×" in low or "2x" in low:
        return 2.0
    if "1.5" in low:
        return 1.5
    return 1.0


def _is_instant_non_ai_upscale(mode: str) -> bool:
    low = (mode or "").lower()
    return ("瞬时" in low) or ("免模型" in low) or ("3秒" in low)


def _list_folder(name: str) -> List[str]:
    try:
        import folder_paths

        files = folder_paths.get_filename_list(name)
        return [f for f in files if not os.path.basename(f).startswith("put_")]
    except Exception:
        return []


def _find_facerestore_paths() -> Tuple[List[str], str]:
    """Locate face restoration checkpoints (codeformer.pth / GFPGAN) and YuNet detector across ComfyUI + shared models."""
    dirs: List[str] = []
    try:
        import folder_paths

        for key in ("facerestore_models", "facedetection"):
            try:
                for p in folder_paths.get_folder_paths(key):
                    if p and os.path.isdir(p) and p not in dirs:
                        dirs.append(p)
            except Exception:
                pass
        mdir = getattr(folder_paths, "models_dir", "")
        if mdir:
            for sub in ("facerestore_models", "facedetection"):
                cand = os.path.join(mdir, sub)
                if os.path.isdir(cand) and cand not in dirs:
                    dirs.append(cand)
        for base_k in ("upscale_models", "diffusion_models"):
            try:
                for bp in folder_paths.get_folder_paths(base_k):
                    root = os.path.dirname(os.path.abspath(bp))
                    for sub in ("facerestore_models", "facedetection"):
                        cand = os.path.join(root, sub)
                        if os.path.isdir(cand) and cand not in dirs:
                            dirs.append(cand)
            except Exception:
                pass
    except Exception:
        pass
    try:
        import folder_paths

        models_dir = getattr(folder_paths, "models_dir", "")
        if models_dir:
            for sub in ("facerestore_models", "facedetection"):
                cand = os.path.join(models_dir, sub)
                if os.path.isdir(cand) and cand not in dirs:
                    dirs.append(cand)
        for key in ("diffusion_models", "unet", "upscale_models"):
            try:
                for p in folder_paths.get_folder_paths(key):
                    parent = os.path.dirname(os.path.abspath(p))
                    for sub in ("facerestore_models", "facedetection"):
                        cand = os.path.join(parent, sub)
                        if os.path.isdir(cand) and cand not in dirs:
                            dirs.append(cand)
            except Exception:
                pass
    except Exception:
        pass

    face_ckpts: List[str] = []
    yunet_onnx = ""
    for d in dirs:
        try:
            for fname in sorted(os.listdir(d)):
                low = fname.lower()
                fpath = os.path.join(d, fname)
                if not os.path.isfile(fpath):
                    continue
                if "yunet" in low and low.endswith(".onnx") and not yunet_onnx:
                    yunet_onnx = fpath
                elif low.endswith((".pth", ".pt", ".safetensors")) and any(
                    k in low for k in ("codeformer", "gfpgan", "restoreformer")
                ):
                    if fpath not in face_ckpts:
                        face_ckpts.append(fpath)
        except OSError:
            pass
    return face_ckpts, yunet_onnx


def detect_post_refine_capabilities() -> Dict[str, Any]:
    """Inspect installed face restoration and upscaler models via ComfyUI folder_paths (supports NODO mounts)."""
    face_models = _list_folder("facerestore_models")
    face_ckpts, yunet_onnx = _find_facerestore_paths()
    upscale_models = _list_folder("upscale_models")
    yolo_models = _list_folder("ultralytics") + _list_folder("ultralytics_bbox") + _list_folder("yolo")
    face_yolo = [m for m in yolo_models if "face" in m.lower()]

    return {
        "face_restore_models": face_models,
        "face_restore_paths": face_ckpts,
        "yunet_path": yunet_onnx,
        "upscale_models": upscale_models,
        "face_detectors": face_yolo,
        "has_face_restore_node": get_comfy_node_class(["FaceRestoreCFWithModel", "FaceRestoreWithModel"]) is not None,
        "has_native_codeformer": bool(face_ckpts and yunet_onnx),
        "has_upscale_node": get_comfy_node_class(["ImageUpscaleWithModel"]) is not None,
    }


def _temporal_blend_delta(orig: torch.Tensor, refined: torch.Tensor, strength: float) -> torch.Tensor:
    """
    Blend `(refined - orig)` with 3-frame temporal smoothing [0.2, 0.6, 0.2] to eliminate
    frame-to-frame facial flickering when restoring distant small faces in video.
    """
    if orig.shape != refined.shape:
        refined = F.interpolate(
            refined.permute(0, 3, 1, 2),
            size=(orig.shape[1], orig.shape[2]),
            mode="bicubic",
            align_corners=False,
        ).permute(0, 2, 3, 1)

    delta = refined - orig
    t = delta.shape[0]
    if t >= 3:
        smoothed = delta.clone()
        smoothed[1:-1] = 0.2 * delta[:-2] + 0.6 * delta[1:-1] + 0.2 * delta[2:]
        smoothed[0] = 0.75 * delta[0] + 0.25 * delta[1]
        smoothed[-1] = 0.75 * delta[-1] + 0.25 * delta[-2]
    else:
        smoothed = delta
    alpha = float(max(0.0, min(1.0, strength)))
    return (orig + smoothed * alpha).clamp(0.0, 1.0)


def _unsharp_detail_enhance(frames: torch.Tensor, amount: float = 0.45) -> torch.Tensor:
    """Zero-dependency temporal-safe adaptive detail sharpening (GPU-accelerated when CUDA is available)."""
    # frames: [T, H, W, 3] in [0, 1]
    dev = torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
    chunks: List[torch.Tensor] = []
    step = 16
    with torch.no_grad():
        for s in range(0, int(frames.shape[0]), step):
            x = frames[s : s + step].to(device=dev, dtype=torch.float32).permute(0, 3, 1, 2)
            blur = F.avg_pool2d(F.pad(x, (1, 1, 1, 1), mode="reflect"), kernel_size=3, stride=1)
            high = torch.tanh((x - blur) * 4.0) * 0.25
            out = (x + high * float(amount)).clamp(0.0, 1.0).permute(0, 2, 3, 1)
            chunks.append(out.to(device="cpu", dtype=frames.dtype))
    return torch.cat(chunks, dim=0)


def _resize_batch_gpu(batch: torch.Tensor, target_h: int, target_w: int) -> torch.Tensor:
    """Resize [B, H, W, C] on CUDA when available (100x+ faster than CPU 4K bicubic antialias)."""
    dev = torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
    with torch.no_grad():
        x = batch.to(device=dev, dtype=torch.float32).permute(0, 3, 1, 2)
        y = F.interpolate(x, size=(target_h, target_w), mode="bicubic", align_corners=False, antialias=True)
        return y.permute(0, 2, 3, 1).clamp(0.0, 1.0).to(device="cpu")


def _build_feathered_face_mask(size: int = 512) -> Any:
    """Smooth elliptical mask fading cleanly to 0 before the 512x512 crop border (zero square paste seams)."""
    import cv2
    import numpy as np

    mask = np.zeros((size, size), dtype=np.float32)
    center = (size // 2, int(size * 0.50))
    axes = (int(size * 0.39), int(size * 0.43))
    cv2.ellipse(mask, center, axes, 0, 0, 360, 1.0, -1)
    mask = cv2.GaussianBlur(mask, (61, 61), 0)
    mask = np.clip(mask, 0.0, 1.0)
    return mask[..., None]  # [H, W, 1]


def _apply_native_spandrel_facerestore(
    frames: torch.Tensor,
    strength: float,
    caps: Dict[str, Any],
    model_cache: Optional[Dict[str, Any]] = None,
    progress_cb: Optional[Callable[[str], None]] = None,
) -> Tuple[Optional[torch.Tensor], str]:
    """Built-in zero-extra-node GPU CodeFormer/GFPGAN restorer via Spandrel + OpenCV YuNet 5-point alignment."""
    face_paths = caps.get("face_restore_paths") or []
    yunet_path = caps.get("yunet_path") or ""
    if not face_paths or not yunet_path or not os.path.isfile(yunet_path):
        return None, ""

    chosen_path = (
        next((p for p in face_paths if "codeformer" in os.path.basename(p).lower()), None)
        or next((p for p in face_paths if "gfpgan" in os.path.basename(p).lower()), None)
        or face_paths[0]
    )
    if not os.path.isfile(chosen_path):
        return None, ""

    try:
        import cv2
        import numpy as np
        import spandrel

        try:
            import spandrel_extra_arches

            existing_ids = {a.architecture.id for a in spandrel.MAIN_REGISTRY}
            for arch in spandrel_extra_arches.EXTRA_REGISTRY:
                if arch.architecture.id not in existing_ids:
                    spandrel.MAIN_REGISTRY.add(arch)
        except Exception:
            pass

        dev = torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
        cache_key = f"native_face::{chosen_path}"
        if model_cache is not None and cache_key in model_cache:
            desc = model_cache[cache_key]
        else:
            if progress_cb is not None:
                progress_cb(f"正在加载 AI 修脸模型 ({os.path.basename(chosen_path)})...")
            desc = spandrel.ModelLoader(device=dev).load_from_file(chosen_path)
            desc.model.eval()
            # CodeFormer/GFPGAN are tiny (~360MB) and have internal fp32 ops; keep fp32 on CUDA for zero dtype mismatch
            desc.model.to(device=dev, dtype=torch.float32)
            if model_cache is not None:
                model_cache[cache_key] = desc

        model = desc.model
        model_dtype = next(model.parameters()).dtype
        arch_id = str(getattr(getattr(desc, "architecture", None), "id", "") or "").lower()
        is_codeformer = "codeformer" in arch_id or "codeformer" in os.path.basename(chosen_path).lower()
        # Fidelity w: higher = closer to original face identity, lower = stronger hallucinated reconstruction
        fidelity_w = float(max(0.35, min(0.85, 1.0 - 0.5 * float(strength))))

        t_len, h, w_px, _ = frames.shape
        # YuNet 在 CPU 上运行：缩放到长边 <=640 检测再映射回原分辨率坐标，提速 10~20 倍且裁切仍取高清原图！
        det_scale = min(1.0, 640.0 / float(max(w_px, h)))
        det_w = max(64, int(round(w_px * det_scale)))
        det_h = max(64, int(round(h * det_scale)))
        detector = cv2.FaceDetectorYN.create(yunet_path, "", (det_w, det_h), 0.50, 0.3, 10)
        ffhq_5pts = np.array(
            [
                [192.98138, 239.94708],
                [318.90277, 240.19360],
                [256.63416, 314.01935],
                [201.26117, 371.41043],
                [313.08905, 371.15118],
            ],
            dtype=np.float32,
        )
        soft_mask_512 = _build_feathered_face_mask(512)

        out_frames = frames.detach().cpu().float().clone()
        total_faces_fixed = 0
        chunk_size = 8

        with torch.no_grad():
            for start in range(0, t_len, chunk_size):
                end = min(t_len, start + chunk_size)
                crops_rgb: List[np.ndarray] = []
                crop_meta: List[Tuple[int, np.ndarray]] = []  # (frame_idx, affine_M)

                for fi in range(start, end):
                    rgb_u8 = (out_frames[fi].numpy() * 255.0).clip(0, 255).astype(np.uint8)
                    bgr_u8 = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2BGR)
                    bgr_det = cv2.resize(bgr_u8, (det_w, det_h), interpolation=cv2.INTER_AREA) if det_scale < 0.999 else bgr_u8
                    _, faces = detector.detect(bgr_det)
                    if faces is None or len(faces) == 0:
                        continue
                    inv_sx = float(w_px) / float(det_w)
                    inv_sy = float(h) / float(det_h)
                    for frow in faces:
                        if float(frow[2]) * inv_sx < 16.0 or float(frow[3]) * inv_sy < 16.0:
                            continue
                        src_pts = frow[4:14].reshape(5, 2).astype(np.float32)
                        src_pts[:, 0] *= inv_sx
                        src_pts[:, 1] *= inv_sy
                        M, _ = cv2.estimateAffinePartial2D(src_pts, ffhq_5pts, method=cv2.LMEDS)
                        if M is None:
                            continue
                        aligned = cv2.warpAffine(
                            rgb_u8, M, (512, 512), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT_101
                        )
                        crops_rgb.append(aligned)
                        crop_meta.append((fi, M))

                if crops_rgb:
                    batch_np = np.stack(crops_rgb, axis=0).astype(np.float32) / 255.0  # [N, 512, 512, 3]
                    inp = torch.from_numpy(batch_np).permute(0, 3, 1, 2).to(device=dev, dtype=torch.float32)
                    inp = inp * 2.0 - 1.0  # [-1, 1]
                    if dev.type == "cuda":
                        with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                            if is_codeformer:
                                res_t = model(inp, weight=fidelity_w)[0]
                            else:
                                out_raw = model(inp)
                                res_t = out_raw[0] if isinstance(out_raw, (tuple, list)) else out_raw
                    else:
                        if is_codeformer:
                            res_t = model(inp, weight=fidelity_w)[0]
                        else:
                            out_raw = model(inp)
                            res_t = out_raw[0] if isinstance(out_raw, (tuple, list)) else out_raw
                    res_np = (
                        ((res_t.float() + 1.0) * 0.5).clamp(0.0, 1.0).permute(0, 2, 3, 1).cpu().numpy()
                    )  # [N, 512, 512, 3] float32

                    for k, (fi, M) in enumerate(crop_meta):
                        inv_M = cv2.invertAffineTransform(M)
                        warped_face = cv2.warpAffine(
                            res_np[k], inv_M, (w_px, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0
                        )
                        warped_mask = cv2.warpAffine(
                            soft_mask_512, inv_M, (w_px, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0
                        )
                        if warped_mask.ndim == 2:
                            warped_mask = warped_mask[..., None]
                        cur_np = out_frames[fi].numpy()
                        blended_np = cur_np * (1.0 - warped_mask) + warped_face * warped_mask
                        out_frames[fi] = torch.from_numpy(np.clip(blended_np, 0.0, 1.0).astype(np.float32))
                        total_faces_fixed += 1

                if progress_cb is not None:
                    progress_cb(
                        f"AI人脸精修 ({os.path.basename(chosen_path)}) {end}/{t_len} 帧 ({int(end * 100 / max(1, t_len))}%)"
                    )

        if total_faces_fixed == 0:
            return out_frames, f"AI人脸检测完成 ({os.path.basename(chosen_path)} · 本段未检出正脸，保持原画)"

        blended = _temporal_blend_delta(frames.cpu().float(), out_frames, strength=strength)
        return blended, f"AI人脸重绘 ({os.path.basename(chosen_path)} · 修复{total_faces_fixed}人次 + 3帧防闪融合)"
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] 原生 Spandrel CodeFormer 修脸跳过 ({exc})，将尝试备选路径。")
        return None, ""


def _apply_facerestore_models(
    frames: torch.Tensor,
    strength: float,
    caps: Dict[str, Any],
    model_cache: Optional[Dict[str, Any]] = None,
    progress_cb: Optional[Callable[[str], None]] = None,
) -> Tuple[Optional[torch.Tensor], str]:
    """Run built-in GPU CodeFormer/GFPGAN (preferred) or ComfyUI FaceRestoreWithModel in VRAM-safe chunks."""
    # 1) 优先走零第三方节点依赖的内置 Spandrel GPU CodeFormer + YuNet 5点对齐
    native_res, native_note = _apply_native_spandrel_facerestore(
        frames, strength=strength, caps=caps, model_cache=model_cache, progress_cb=progress_cb
    )
    if native_res is not None:
        return native_res, native_note

    # 2) 若外部安装了 FaceRestoreCFWithModel 节点则自动兼容调用
    face_models = caps.get("face_restore_models", [])
    loader_cls = get_comfy_node_class(["FaceRestoreModelLoader"])
    restore_cls = get_comfy_node_class(["FaceRestoreCFWithModel", "FaceRestoreWithModel"])
    if not face_models or loader_cls is None or restore_cls is None:
        return None, ""

    # Prefer CodeFormer or GFPGANv1.4
    chosen = next((m for m in face_models if "codeformer" in m.lower()), None) or next(
        (m for m in face_models if "gfpgan" in m.lower()), face_models[0]
    )
    try:
        cache_key = f"face::{chosen}"
        if model_cache is not None and cache_key in model_cache:
            fmodel = model_cache[cache_key]
        else:
            loaded = invoke_comfy_node(loader_cls, {"model_name": chosen})
            fmodel = loaded[0] if isinstance(loaded, (tuple, list)) else loaded
            if model_cache is not None:
                model_cache[cache_key] = fmodel
        chunks = []
        chunk_size = 8
        total_f = int(frames.shape[0])
        for start in range(0, total_f, chunk_size):
            batch = frames[start : start + chunk_size]
            out = invoke_comfy_node(
                restore_cls,
                {
                    "facerestore_model": fmodel,
                    "image": batch,
                    "facedetection": "retinaface_resnet50",
                    "codeformer_fidelity": max(0.35, 1.0 - 0.5 * strength),
                },
            )
            res = out[0] if isinstance(out, (tuple, list)) else out
            chunks.append(res.detach().cpu())
            if progress_cb is not None:
                done = min(total_f, start + chunk_size)
                progress_cb(f"AI人脸精修 {done}/{total_f} 帧 ({int(done * 100 / max(1, total_f))}%)")
        restored = torch.cat(chunks, dim=0)
        blended = _temporal_blend_delta(frames.cpu(), restored, strength=strength)
        return blended, f"AI人脸重绘 ({os.path.basename(chosen)} + 3帧防闪融合)"
    except Exception as exc:
        logger.warning(f"[H3OmniDirector] FaceRestoreWithModel 跳过 ({exc})，将尝试轻量增强。")
        return None, ""


def _find_upscale_model_files() -> List[str]:
    """Locate upscale model files directly on disk (prefers fast 2x SPAN/Compact models over heavy 4x RRDBNet)."""
    dirs: List[str] = []
    try:
        import folder_paths

        for p in folder_paths.get_folder_paths("upscale_models"):
            if p and os.path.isdir(p) and p not in dirs:
                dirs.append(p)
    except Exception:
        pass
    try:
        import folder_paths

        models_dir = getattr(folder_paths, "models_dir", "")
        if models_dir:
            cand = os.path.join(models_dir, "upscale_models")
            if os.path.isdir(cand) and cand not in dirs:
                dirs.append(cand)
    except Exception:
        pass
    out: List[str] = []
    for d in dirs:
        try:
            for fname in sorted(os.listdir(d)):
                low = fname.lower()
                if low.startswith(("put_", "1x")):
                    continue
                if low.endswith((".safetensors", ".pth", ".pt")):
                    fp = os.path.join(d, fname)
                    if os.path.isfile(fp) and fp not in out:
                        out.append(fp)
        except OSError:
            pass
    return out


def _apply_model_upscale(
    frames: torch.Tensor,
    factor: float,
    caps: Dict[str, Any],
    model_cache: Optional[Dict[str, Any]] = None,
    progress_cb: Optional[Callable[[str], None]] = None,
    instant_mode: bool = False,
) -> Tuple[torch.Tensor, str]:
    """Upscale video frames [T, H, W, 3] using direct GPU FP16 Spandrel (fast 2x SPAN preferred) or GPU Bicubic."""
    t, h, w, c = frames.shape
    target_w = max(64, int(round((w * factor) / 16.0)) * 16)
    target_h = max(64, int(round((h * factor) / 16.0)) * 16)

    if not instant_mode:
        # 1) 优先走直连 GPU FP16 批量推理（跳过 ComfyUI 逐帧 CPU 分块拷贝，2x SPAN 提速 10~20 倍！）
        disk_models = _find_upscale_model_files()
        if disk_models:
            chosen_fp = (
                next((p for p in disk_models if "span" in os.path.basename(p).lower() and "2x" in os.path.basename(p).lower()), None)
                or next((p for p in disk_models if "2x" in os.path.basename(p).lower() or "compact" in os.path.basename(p).lower() or "span" in os.path.basename(p).lower()), None)
                or next((p for p in disk_models if "ultrasharp" in os.path.basename(p).lower() or "esrgan" in os.path.basename(p).lower()), None)
                or disk_models[0]
            )
            try:
                import spandrel

                dev = torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
                cache_key = f"spandrel_up::{chosen_fp}"
                if model_cache is not None and cache_key in model_cache:
                    desc = model_cache[cache_key]
                else:
                    if progress_cb is not None:
                        progress_cb(f"正在加载极速 AI 超分模型 ({os.path.basename(chosen_fp)})...")
                    desc = spandrel.ModelLoader(device=dev).load_from_file(chosen_fp)
                    desc.model.eval()
                    use_fp16 = dev.type == "cuda" and getattr(desc, "supports_half", True)
                    desc.model.to(device=dev, dtype=torch.float16 if use_fp16 else torch.float32)
                    if model_cache is not None:
                        model_cache[cache_key] = desc

                umodel = desc.model
                u_dtype = next(umodel.parameters()).dtype
                is_light = any(k in os.path.basename(chosen_fp).lower() for k in ("span", "compact", "2x"))
                chunk_size = 4 if is_light else 2
                chunks = []
                with torch.no_grad():
                    for start in range(0, t, chunk_size):
                        batch = frames[start : start + chunk_size].to(device=dev, dtype=u_dtype).permute(0, 3, 1, 2)
                        up_b = umodel(batch)
                        if up_b.shape[2] != target_h or up_b.shape[3] != target_w:
                            up_b = F.interpolate(
                                up_b.float(),
                                size=(target_h, target_w),
                                mode="bicubic",
                                align_corners=False,
                                antialias=True,
                            )
                        else:
                            up_b = up_b.float()
                        chunks.append(up_b.clamp(0.0, 1.0).permute(0, 2, 3, 1).cpu())
                        if progress_cb is not None:
                            done = min(t, start + chunk_size)
                            progress_cb(
                                f"AI极速超分 ({os.path.basename(chosen_fp)}) {done}/{t} 帧 ({int(done * 100 / max(1, t))}%)"
                            )
                return torch.cat(chunks, dim=0), f"AI极速超分 ({os.path.basename(chosen_fp)} → {target_w}×{target_h})"
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] Spandrel GPU 批量超分跳过 ({exc})，尝试 ComfyUI 超分节点。")

        # 2) 回退到 ComfyUI 原生 ImageUpscaleWithModel
        up_models = [m for m in caps.get("upscale_models", []) if not os.path.basename(m).lower().startswith("1x")]
        loader_cls = get_comfy_node_class(["UpscaleModelLoader"])
        up_cls = get_comfy_node_class(["ImageUpscaleWithModel"])

        if up_models and loader_cls is not None and up_cls is not None:
            preferred = (
                next((m for m in up_models if "2x" in m.lower() or "span" in m.lower() or "compact" in m.lower()), None)
                or next((m for m in up_models if "ultrasharp" in m.lower() or "esrgan" in m.lower()), None)
                or up_models[0]
            )
            try:
                cache_key = f"up::{preferred}"
                if model_cache is not None and cache_key in model_cache:
                    umodel = model_cache[cache_key]
                else:
                    if progress_cb is not None:
                        progress_cb(f"正在加载 AI 超分模型 ({os.path.basename(preferred)})...")
                    loaded = invoke_comfy_node(loader_cls, {"model_name": preferred})
                    umodel = loaded[0] if isinstance(loaded, (tuple, list)) else loaded
                    if model_cache is not None:
                        model_cache[cache_key] = umodel
                chunks = []
                chunk_size = 4
                for start in range(0, t, chunk_size):
                    batch = frames[start : start + chunk_size]
                    out = invoke_comfy_node(up_cls, {"upscale_model": umodel, "image": batch})
                    up_batch = out[0] if isinstance(out, (tuple, list)) else out
                    if up_batch.shape[1] != target_h or up_batch.shape[2] != target_w:
                        up_batch = _resize_batch_gpu(up_batch, target_h, target_w)
                    else:
                        up_batch = up_batch.detach().cpu()
                    chunks.append(up_batch)
                    if progress_cb is not None:
                        done = min(t, start + chunk_size)
                        progress_cb(f"AI超分 ({os.path.basename(preferred)}) {done}/{t} 帧 ({int(done * 100 / max(1, t))}%)")
                return torch.cat(chunks, dim=0), f"AI超分模型 ({os.path.basename(preferred)} → {target_w}×{target_h})"
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] AI 超分模型跳过 ({exc})，改用高精度双三次增强。")

    # 瞬时/零依赖 GPU 锐化放大（~3秒完成全片）
    chunks = []
    for start in range(0, t, 16):
        up = _resize_batch_gpu(frames[start : start + 16], target_h, target_w)
        chunks.append(_unsharp_detail_enhance(up, amount=0.38))
        if progress_cb is not None:
            done = min(t, start + 16)
            progress_cb(f"GPU 瞬时锐化放大 {done}/{t} 帧 ({int(done * 100 / max(1, t))}%)")
    return torch.cat(chunks, dim=0), f"GPU 瞬时锐化放大 (Bicubic+微对比度 → {target_w}×{target_h})"


def run_post_refinement(
    frames: torch.Tensor,
    enable_face_fix: bool = False,
    face_fix_strength: float = 0.75,
    upscale_mode: str = UPSCALE_MODES[0],
    model_cache: Optional[Dict[str, Any]] = None,
    progress_cb: Optional[Callable[[str], None]] = None,
) -> Tuple[torch.Tensor, str]:
    """
    Execute optional distant Face-Fix and Video Super-Resolution cleanly on stitched frames [T, H, W, 3].
    Returns (processed_frames, human_readable_report).
    """
    factor = _parse_upscale_factor(upscale_mode)
    if not enable_face_fix and factor <= 1.01:
        return frames, "未开启精修/超分（原画无损导出）"

    if model_cache is None or len(model_cache) == 0:
        soft_empty_vram(unload_models=True)
    caps = detect_post_refine_capabilities()
    notes: List[str] = []
    cur = frames.detach().cpu().float()

    # Step 1: Upscale first when both are enabled so tiny distant faces get 2x-4x more pixels before Face-Fix!
    if factor > 1.01:
        cur, up_note = _apply_model_upscale(
            cur,
            factor=factor,
            caps=caps,
            model_cache=model_cache,
            progress_cb=progress_cb,
            instant_mode=_is_instant_non_ai_upscale(upscale_mode),
        )
        notes.append(up_note)
        soft_empty_vram(unload_models=False)

    # Step 2: Distant Face-Fix with 3-frame temporal anti-flicker blending
    if enable_face_fix:
        restored, face_note = _apply_facerestore_models(
            cur, strength=face_fix_strength, caps=caps, model_cache=model_cache, progress_cb=progress_cb
        )
        if restored is not None:
            cur = restored
            notes.append(face_note)
        else:
            if progress_cb is not None:
                progress_cb("正在执行 GPU 轻量轮廓防糊增强...")
            enhanced = _unsharp_detail_enhance(cur, amount=0.45 * float(face_fix_strength))
            cur = _temporal_blend_delta(cur, enhanced, strength=face_fix_strength)
            notes.append("轻量轮廓防糊增强（提示：放入 codeformer.pth / GFPGANv1.4.pth 到 models/facerestore_models 可自动开启深度 AI 修脸）")

    if model_cache is None:
        soft_empty_vram(unload_models=True)
    return cur, " + ".join(notes)
