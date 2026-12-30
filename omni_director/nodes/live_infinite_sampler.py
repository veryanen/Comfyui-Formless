"""节点 4：H3 实时预览与无限续接采样器 — 文武戏双引擎 + TAEH3 监看窗 + 秒停换需求 + 零偏色单段/全自动多段连拍续接。"""

import logging
import os
import random
import time
from typing import Any, Dict, List, Optional, Tuple

import torch

from ..core.anti_drift import (
    apply_3d_rgb_and_closed_loop_21d,
    compute_root_latent_stats,
    prepare_native_masked_av_continuation,
)
from ..core.h3_bridge import (
    H3_AUDIO_SR,
    H3_FPS,
    apply_model_sampling_shift,
    get_comfy_node_class,
    invoke_comfy_node,
    repack_av_latent,
    unpack_av_latent,
)
from ..core.hardware import soft_empty_vram
from ..core.storyboard_store import STORYBOARD
from ..core.taeh3_preview import EARLY_STOP, make_live_preview_callback
from ..core.tela_bridge import try_run_tela_segment
from ..core.vlm_prompter import extract_spoken_dialogues, generate_six_part_prompt, split_user_script_for_segments
from .media_spec_studio import compute_auto_segment_plan

logger = logging.getLogger("H3OmniDirector.LiveSampler")

RUN_MODES = [
    "全新首段",
    "无缝续接 (接当前选中段)",
    "重拍当前选中段",
]

SAMPLER_PRESETS = [
    "自动适配文武戏",
    "文戏精渲 (20步)",
    "武戏稳态 (22步)",
    "极速试片 (Turbo 8步)",
    "极速武戏 (DMAD 4步)",
    "自定义参数",
]


def resolve_sampling_strategy(
    sampler_preset: str,
    scene_mode: str,
    category_spec: Dict[str, Any],
    custom_steps: int,
    custom_sampler: str,
    custom_scheduler: str,
    custom_video_shift: float,
    custom_audio_shift: float,
) -> Dict[str, Any]:
    """根据文戏/武戏/玄幻特效自动匹配最优采样器、调度器、步数与视频/音频流偏移。"""
    low_scene = (scene_mode or "").lower()
    is_fantasy = "玄幻" in scene_mode or "特效" in scene_mode or "fantasy" in low_scene
    is_action = is_fantasy or "武戏" in scene_mode or "action" in low_scene

    if "自动适配" in sampler_preset:
        if is_fantasy:
            return {
                "sampler_name": "euler",
                "scheduler": "beta",
                "steps": 24,
                "video_shift": 12.0,
                "audio_shift": 3.0,
                "label": "玄幻高燃特效 · 自动 (24步)",
            }
        if is_action:
            return {
                "sampler_name": "euler",
                "scheduler": "beta",
                "steps": 22,
                "video_shift": float(category_spec.get("default_video_shift_action", 12.0)),
                "audio_shift": 3.0,
                "label": "高速武戏稳态 · 自动 (22步)",
            }
        return {
            "sampler_name": "res_multistep",
            "scheduler": "simple",
            "steps": 20,
            "video_shift": float(category_spec.get("default_video_shift_drama", 7.0)),
            "audio_shift": 3.0,
            "label": "文戏精渲 · 自动 (20步)",
        }

    if "文戏精渲" in sampler_preset:
        return {
            "sampler_name": "res_multistep",
            "scheduler": "simple",
            "steps": 20,
            "video_shift": 7.0,
            "audio_shift": 3.0,
            "label": "文戏精渲 (20步)",
        }
    if "武戏稳态" in sampler_preset:
        return {
            "sampler_name": "euler",
            "scheduler": "beta",
            "steps": 22,
            "video_shift": 12.0,
            "audio_shift": 3.0,
            "label": "武戏稳态 (22步)",
        }
    if "Turbo 8步" in sampler_preset:
        return {
            "sampler_name": "euler",
            "scheduler": "simple",
            "steps": 8,
            "video_shift": 9.0 if not is_action else 12.0,
            "audio_shift": 3.0,
            "label": "极速试片 (8步)",
        }
    if "DMAD 4步" in sampler_preset:
        return {
            "sampler_name": "lcm",
            "scheduler": "simple",
            "steps": 4,
            "video_shift": 12.0,
            "audio_shift": 2.5,
            "label": "极速武戏 (4步)",
        }
    return {
        "sampler_name": custom_sampler,
        "scheduler": custom_scheduler,
        "steps": int(custom_steps),
        "video_shift": float(custom_video_shift),
        "audio_shift": float(custom_audio_shift),
        "label": f"自定义 ({custom_steps}步)",
    }


def _slice_audio_segment(audio_item: Optional[Dict[str, Any]], start_sec: float, duration_sec: float) -> Optional[Dict[str, Any]]:
    """Slice a sub-window [start_sec, start_sec + duration_sec] from a long driving audio track."""
    if not audio_item or audio_item.get("waveform") is None:
        return None
    wf = audio_item["waveform"]
    sr = int(audio_item.get("sample_rate", H3_AUDIO_SR))
    total_n = wf.shape[-1]
    s_idx = max(0, min(total_n - 1, int(round(start_sec * sr))))
    e_idx = max(s_idx + 1, min(total_n, int(round((start_sec + duration_sec) * sr))))
    if e_idx - s_idx < sr // 4:
        return None
    return {"waveform": wf[..., s_idx:e_idx].clone(), "sample_rate": sr}


class H3LivePreviewInfiniteSampler:
    CATEGORY = "Formless Studio/H3 导演工作台"
    RETURN_TYPES = ("H3_CLIP_STATE", "IMAGE", "AUDIO", "STRING")
    RETURN_NAMES = ("片段状态", "当前段画面", "当前段音频", "采样与防偏色日志")
    FUNCTION = "sample_clip"

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "模型总线": ("H3_MODEL_PIPE",),
                "媒体规格总线": ("H3_MEDIA_SPEC_PIPE",),
                "提示词总线": ("H3_COND_PIPE",),
                "运行模式": (RUN_MODES, {"default": RUN_MODES[0]}),
                "采样预设": (SAMPLER_PRESETS, {"default": SAMPLER_PRESETS[0]}),
                "随机种子": ("INT", {"default": 0, "min": 0, "max": 0xFFFFFFFFFFFFFFFF}),
                "开启实时预览": ("BOOLEAN", {"default": True}),
                "续接重叠帧数": ("INT", {"default": 39, "min": 17, "max": 90, "step": 1}),
                "防偏色3D光度锚定": ("BOOLEAN", {"default": True}),
                "光度锚定强度": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05}),
                "过渡平滑帧数": ("INT", {"default": 4, "min": 1, "max": 12}),
                "防斑驳21D闭环纠偏": ("BOOLEAN", {"default": True}),
                "持久化身份刷新": ("BOOLEAN", {"default": True}),
            },
            "optional": {
                "自定义步数": ("INT", {"default": 20, "min": 1, "max": 50}),
                "自定义采样器": (["res_multistep", "euler", "er_sde", "dpmpp_2m", "lcm"], {"default": "res_multistep"}),
                "自定义调度器": (["simple", "beta", "normal", "sgm_uniform"], {"default": "simple"}),
                "自定义视频偏移": ("FLOAT", {"default": 10.0, "min": 0.5, "max": 20.0, "step": 0.5}),
                "自定义音频偏移": ("FLOAT", {"default": 3.0, "min": 0.5, "max": 8.0, "step": 0.5}),
            },
            "hidden": {
                "unique_id": "UNIQUE_ID",
            },
        }

    def _push_stage_hud(self, node_id: Optional[str], label: str, run_mode: str, progress: float = 0.0) -> None:
        """Push lightweight inter-segment stage status to Node 4 HUD so transitions never look frozen."""
        try:
            from server import PromptServer

            inst = getattr(PromptServer, "instance", None)
            if inst is not None:
                inst.send_sync(
                    "h3_omni_preview",
                    {
                        "node_id": str(node_id or ""),
                        "step": 0,
                        "total_steps": 1,
                        "eta_sec": 0.0,
                        "scene_label": label,
                        "run_mode": run_mode,
                        "decoder_mode": "管线调度",
                        "frames": [],
                    },
                )
        except Exception:
            pass

    def _encode_base_conditioning(
        self,
        model_pipe: Dict[str, Any],
        media_spec: Dict[str, Any],
        prompt_text: str,
        override_driven_audio: Optional[Dict[str, Any]] = None,
    ) -> Tuple[Any, Dict[str, Any]]:
        """Encode text + reference media using Qwen3-VL ONCE (can be batched across all segments before loading DiT)."""
        clip = model_pipe.get("clip")
        video_vae = model_pipe.get("video_vae")
        audio_vae = model_pipe.get("audio_vae")
        category_code = model_pipe.get("category_spec", {}).get("code", "omni_ref")
        hw = model_pipe.get("hardware_profile", {})

        width = int(media_spec["width"])
        height = int(media_spec["height"])
        length = int(media_spec["aligned_frames"])
        images = media_spec.get("images", [])
        videos = media_spec.get("videos", [])
        audios = media_spec.get("audios", [])

        empty_av_cls = get_comfy_node_class(["EmptyMiniMaxH3LatentAV"])
        ref2v_cls = get_comfy_node_class(["MiniMaxH3ReferenceToVideo"])
        fl2v_cls = get_comfy_node_class(["MiniMaxH3ImageToVideo"])

        positive = None
        av_latent = None

        if category_code == "fl2va" and fl2v_cls is not None and clip is not None and video_vae is not None:
            out = invoke_comfy_node(
                fl2v_cls,
                {
                    "clip": clip,
                    "vae": video_vae,
                    "prompt": prompt_text,
                    "width": width,
                    "height": height,
                    "length": length,
                    "first_frame": images[0]["tensor"] if len(images) >= 1 else None,
                    "last_frame": images[1]["tensor"] if len(images) >= 2 else None,
                },
            )
            if isinstance(out, (tuple, list)) and len(out) >= 2:
                positive, av_latent = out[0], out[1]
            del ref_videos, ref_video_audios, ref_images, ref_audios
        elif ref2v_cls is not None and clip is not None:
            ref_images = {f"ref_image_{i}": im["tensor"] for i, im in enumerate(images[:9], start=1)}
            ref_videos = {}
            ref_video_audios = {}
            for i, vid in enumerate(videos[:3], start=1):
                v_frames = vid.get("frames")
                if v_frames is None:
                    vp = vid.get("trimmed_path") or vid.get("source_path") or ""
                    if vp and os.path.isfile(vp):
                        from ..core.media_trim import _decode_video_frames

                        f_np = _decode_video_frames(vp)
                        if f_np is not None:
                            v_frames = torch.from_numpy(f_np)
                if v_frames is not None:
                    ref_videos[f"ref_video_{i}"] = v_frames
                    if vid.get("keep_audio", True) and vid.get("audio") is not None:
                        ref_video_audios[f"ref_video_audio_{i}"] = {
                            "waveform": vid["audio"]["waveform"],
                            "sample_rate": vid["audio"]["sample_rate"],
                        }
            ref_audios = {}
            has_locked = any(a.get("drive_lock") for a in audios)
            aud_slot = 0
            for aud in audios[:3]:
                if has_locked and not aud.get("drive_lock"):
                    continue
                aud_slot += 1
                if aud_slot == 1 and override_driven_audio is not None:
                    ref_audios["ref_audio_1"] = override_driven_audio
                elif aud.get("waveform") is not None:
                    ref_audios[f"ref_audio_{aud_slot}"] = {"waveform": aud["waveform"], "sample_rate": aud["sample_rate"]}

            ref_img_size = "match" if hw.get("vram_gb", 16.0) < 28.0 else "max"
            out = invoke_comfy_node(
                ref2v_cls,
                {
                    "clip": clip,
                    "vae": video_vae,
                    "audio_vae": audio_vae,
                    "prompt": prompt_text,
                    "width": width,
                    "height": height,
                    "length": length,
                    "ref_image_size": ref_img_size,
                    "ref_images": ref_images or None,
                    "ref_videos": ref_videos or None,
                    "ref_video_audios": ref_video_audios or None,
                    "ref_audios": ref_audios or None,
                },
            )
            if isinstance(out, (tuple, list)) and len(out) >= 2:
                positive, av_latent = out[0], out[1]
            del ref_videos, ref_video_audios, ref_images, ref_audios

        if av_latent is None and empty_av_cls is not None:
            out = invoke_comfy_node(empty_av_cls, {"width": width, "height": height, "length": length})
            av_latent = out[0] if isinstance(out, (tuple, list)) else out
        if positive is None and clip is not None:
            tokens = clip.tokenize(prompt_text)
            positive = clip.encode_from_tokens_scheduled(tokens)

        if av_latent is None:
            raise RuntimeError("未检测到 ComfyUI 原生 MiniMax H3 节点，请确认 ComfyUI 版本 ≥ v0.30.0。")

        return positive, av_latent

    def _encode_h3_conditioning(
        self,
        model_pipe: Dict[str, Any],
        media_spec: Dict[str, Any],
        prompt_text: str,
        cont_tail_frames: Optional[torch.Tensor] = None,
        cont_tail_audio: Optional[Dict[str, Any]] = None,
        override_driven_audio: Optional[Dict[str, Any]] = None,
        preencoded_base: Optional[Tuple[Any, Dict[str, Any]]] = None,
        has_native_latent_overlap: bool = False,
    ) -> Tuple[Any, Dict[str, Any]]:
        video_vae = model_pipe.get("video_vae")
        audio_vae = model_pipe.get("audio_vae")
        category_code = model_pipe.get("category_spec", {}).get("code", "omni_ref")
        hw = model_pipe.get("hardware_profile", {})
        audios = media_spec.get("audios", [])

        add_guide_cls = get_comfy_node_class(["MiniMaxH3AddGuide"])

        if preencoded_base is not None:
            positive, av_latent = preencoded_base
        else:
            positive, av_latent = self._encode_base_conditioning(
                model_pipe=model_pipe,
                media_spec=media_spec,
                prompt_text=prompt_text,
                override_driven_audio=override_driven_audio,
            )

        used_add_guide = False
        if add_guide_cls is not None and positive is not None:
            audio_exhausted = bool(media_spec.get("_audio_exhausted", False))
            has_locked_audio = (not audio_exhausted) and any(a.get("drive_lock") for a in audios)
            has_voice_clone_ref = (not has_locked_audio) and (not audio_exhausted) and (
                bool(media_spec.get("voice_clone_audios")) or any(not a.get("drive_lock") for a in audios)
            )
            # 当已有潜空间掩码衔接 (prepare_native_masked_av_continuation) 时，不再通过 MiniMaxH3AddGuide 重复塞入 39 帧像素引导，
            # 避免第 2 段起额外加载 2.7GB VideoVAE + 暴涨注意力 token 引发 16G 显存 WDDM 卡死！
            guide_img = None if has_native_latent_overlap else cont_tail_frames
            guide_aud = override_driven_audio if override_driven_audio is not None else (
                None if has_native_latent_overlap else cont_tail_audio
            )
            if guide_aud is None and not audio_exhausted and category_code in ("digital_human", "mv") and audios:
                locked = next((a for a in audios if a.get("drive_lock")), None)
                if locked and locked.get("waveform") is not None:
                    guide_aud = {"waveform": locked["waveform"], "sample_rate": locked["sample_rate"]}
            # For 人物替换 / 物品替换 without voice-clone reference, lock <Video 1>'s original audio directly!
            # When an unlocked voice sample (`drive_lock=False`) is uploaded, DO NOT lock <Video 1>'s original voice so H3 clones the new timbre.
            cm_str = str(media_spec.get("creation_mode", ""))
            vids_list = media_spec.get("videos", [])
            if (
                guide_aud is None
                and not audio_exhausted
                and not has_voice_clone_ref
                and ("人物替换" in cm_str or "物品替换" in cm_str or "复刻" in cm_str)
                and vids_list
            ):
                v0 = vids_list[0]
                if v0.get("keep_audio", True) and v0.get("audio") and v0["audio"].get("waveform") is not None:
                    guide_aud = {"waveform": v0["audio"]["waveform"], "sample_rate": v0["audio"]["sample_rate"]}
            if guide_img is not None or guide_aud is not None:
                try:
                    g_out = invoke_comfy_node(
                        add_guide_cls,
                        {
                            "positive": positive,
                            "latent": av_latent,
                            "frame_idx": 0,
                            "vae": video_vae if guide_img is not None else None,
                            "audio_vae": audio_vae if guide_aud is not None else None,
                            "image": guide_img,
                            "audio": guide_aud,
                        },
                    )
                    if isinstance(g_out, (tuple, list)) and len(g_out) > 0:
                        positive = g_out[0]
                    used_add_guide = True
                except Exception as exc:
                    logger.warning(f"[H3OmniDirector] MiniMaxH3AddGuide 跳过 ({exc})，已自动切换潜空间掩码衔接。")

        # 只要加载过文本编码器或 VideoVAE/AudioVAE（包括第 2 段后的 AddGuide），在切入 DiT 采样前必须卸载 VAE 释放全部显存！
        if hw.get("offload_text_encoder_after_encode", True) and (preencoded_base is None or used_add_guide):
            soft_empty_vram(unload_models=True)

        return positive, av_latent

    def _run_single_segment(
        self,
        模型总线: Dict[str, Any],
        媒体规格总线: Dict[str, Any],
        session_id: str,
        prompt_text: str,
        prompt_sections: Dict[str, str],
        seg_run_mode: str,
        parent_id: Optional[str],
        replace_id: Optional[str],
        cont_ctx: Dict[str, Any],
        strategy: Dict[str, Any],
        used_seed: int,
        开启实时预览: bool,
        续接重叠帧数: int,
        防偏色3D光度锚定: bool,
        光度锚定强度: float,
        过渡平滑帧数: int,
        防斑驳21D闭环纠偏: bool,
        持久化身份刷新: bool,
        unique_id: Optional[str],
        batch_label_prefix: str = "",
        override_driven_audio: Optional[Dict[str, Any]] = None,
        preencoded_base: Optional[Tuple[Any, Dict[str, Any]]] = None,
        time_offset_sec: float = 0.0,
    ) -> Tuple[Dict[str, Any], torch.Tensor, Optional[torch.Tensor], Dict[str, float], int]:
        import comfy.sample

        seg_t0 = time.time()
        category = 模型总线.get("category", "全能参考")
        scene_mode = 媒体规格总线.get("scene_mode", "文戏")
        hw = 模型总线.get("hardware_profile", {})

        cont_tail_frames = None
        cont_tail_audio = None
        cont_clip_path = None
        if cont_ctx.get("has_parent"):
            parent_chain = STORYBOARD.get_lineage(session_id, leaf_seg_id=parent_id)
            if parent_chain:
                p_seg = parent_chain[-1]
                cont_clip_path = p_seg.get("clip_path") or None
                pf, pa = STORYBOARD.get_segment_tail_media(p_seg, max_pixel_frames=max(90, int(续接重叠帧数) + 8))
                if pf is not None and pf.shape[0] >= 5:
                    ov_n = min(int(续接重叠帧数), pf.shape[0])
                    while ov_n >= 5 and ov_n % 17 != 5:
                        ov_n -= 1
                    if ov_n >= 5:
                        cont_tail_frames = pf[-ov_n:]
                if pa is not None:
                    tail_samples = int(round((续接重叠帧数 / float(H3_FPS)) * H3_AUDIO_SR))
                    if pa.shape[-1] > tail_samples:
                        cont_tail_audio = {"waveform": pa[..., -tail_samples:], "sample_rate": H3_AUDIO_SR}

        # 若节点①切换为 Tela C++ 极速引擎：先彻底释放 PyTorch 显存供 Tela 使用；若失败则透明提示原因并回退原生引擎
        if "Tela" in str(模型总线.get("inference_engine", "")):
            soft_empty_vram(unload_models=True)
            tela_res = try_run_tela_segment(
                model_pipe=模型总线,
                media_spec=媒体规格总线,
                prompt_text=prompt_text,
                used_seed=used_seed,
                steps=strategy["steps"],
                video_shift=strategy["video_shift"],
                audio_shift=strategy["audio_shift"],
                sampler_name=strategy["sampler_name"],
                overlap_pixel_frames=续接重叠帧数,
                cont_tail_frames=cont_tail_frames,
                cont_clip_path=cont_clip_path,
                override_driven_audio=override_driven_audio,
                node_id=unique_id,
                hud_label=f"{batch_label_prefix}{strategy['label']}",
                run_mode=seg_run_mode,
            )
            if tela_res is not None:
                decoded_frames, decoded_audio_wf, engine_log = tela_res
                drift_metrics = {
                    "rgb_drift_before": 0.0,
                    "rgb_drift_after": 0.0,
                    "orth21_drift_before": 0.0,
                    "applied": 0.0,
                    "engine": engine_log,
                }
                meta = STORYBOARD.add_or_replace_segment(
                    session_id=session_id,
                    parent_id=parent_id,
                    frames=decoded_frames,
                    audio_waveform=decoded_audio_wf,
                    av_latent_samples=None,
                    prompt_sections=prompt_sections,
                    seed=used_seed,
                    overlap_pixel_frames=续接重叠帧数 if parent_id is not None else 0,
                    drift_metrics=drift_metrics,
                    root_stats=cont_ctx.get("root_stats"),
                    replace_segment_id=replace_id,
                    scene_mode=scene_mode,
                    category=category,
                    gen_elapsed_sec=round(time.time() - seg_t0, 1),
                    engine_label="Tela C++",
                    prompt_text=prompt_text,
                    time_offset_sec=time_offset_sec,
                )
                try:
                    from server import PromptServer

                    inst = getattr(PromptServer, "instance", None)
                    if inst is not None:
                        inst.send_sync("h3_omni_storyboard_update", STORYBOARD.get_session_overview(session_id))
                except Exception:
                    pass
                return meta, decoded_frames, decoded_audio_wf, drift_metrics, 0

        # 若节点①走了 Tela 免加载通道但 Tela 回退了，按需加载 PyTorch 原生模型
        if 模型总线.get("model") is None and 模型总线.get("_lazy_native_args"):
            from ..core.h3_teacache import apply_h3_teacache
            from ..core.hybrid_loader import load_h3_model_bundle

            la = 模型总线["_lazy_native_args"]
            loaded = load_h3_model_bundle(
                category=la["category"],
                hw=la["hw"],
                lora_stack=la["lora_stack"],
                overrides=la["overrides"],
                enable_sage_attention=la["enable_sage_attention"],
                hybrid_overlay_strength=la["hybrid_overlay_strength"],
                backbone_preference=la["backbone_preference"],
            )
            pm, tcw = apply_h3_teacache(loaded["model"], la["teacache_mode"])
            loaded["model"] = pm
            loaded["teacache_wrapper"] = tcw
            模型总线.update(loaded)

        has_native_lat_ov = bool(cont_ctx.get("has_parent") and cont_ctx.get("av_latent") is not None)
        positive, av_latent = self._encode_h3_conditioning(
            模型总线,
            媒体规格总线,
            prompt_text,
            cont_tail_frames=cont_tail_frames,
            cont_tail_audio=cont_tail_audio,
            override_driven_audio=override_driven_audio,
            preencoded_base=preencoded_base,
            has_native_latent_overlap=has_native_lat_ov,
        )

        # 上一段 VAE 解码后（第 2 段起），先彻底卸载残留 VAE/TAEH3 再加载 20GB DiT，防止 16G 显存溢出触发 WDDM 卡死
        if cont_ctx.get("has_parent") and hw.get("offload_dit_before_vae", True):
            soft_empty_vram(unload_models=True)

        actual_overlap_latent_t = 0
        if cont_ctx.get("has_parent") and cont_ctx.get("av_latent") is not None:
            av_latent, actual_overlap_latent_t = prepare_native_masked_av_continuation(
                empty_av_latent=av_latent,
                prev_av_latent_samples=cont_ctx["av_latent"],
                overlap_pixel_frames=续接重叠帧数,
                root_stats=cont_ctx.get("root_stats"),
                enable_refresh_v2=持久化身份刷新,
            )

        model = apply_model_sampling_shift(
            模型总线["model"],
            video_shift=strategy["video_shift"],
            audio_shift=strategy["audio_shift"],
        )

        hud_label = f"{batch_label_prefix}{strategy['label']}"
        callback = make_live_preview_callback(
            node_id=unique_id,
            total_steps=strategy["steps"],
            scene_label=hud_label,
            run_mode=seg_run_mode,
            enable_preview=开启实时预览,
        )

        latent_samples = av_latent["samples"]
        noise = comfy.sample.prepare_noise(latent_samples, used_seed)
        noise_mask = av_latent.get("noise_mask", None)

        tc_wrapper = 模型总线.get("teacache_wrapper")
        if tc_wrapper is not None and hasattr(tc_wrapper, "reset"):
            tc_wrapper.reset()

        sampled_av = comfy.sample.sample(
            model=model,
            noise=noise,
            steps=strategy["steps"],
            cfg=1.0,
            sampler_name=strategy["sampler_name"],
            scheduler=strategy["scheduler"],
            positive=positive,
            negative=[],
            latent_image=latent_samples,
            denoise=1.0,
            noise_mask=noise_mask,
            callback=callback,
            disable_pbar=False,
            seed=used_seed,
        )

        if EARLY_STOP.is_aborted():
            raise InterruptedError("H3_OMNI_EARLY_STOP")

        vid_lat, aud_lat, was_nested = unpack_av_latent(sampled_av)
        root_stats = cont_ctx.get("root_stats")
        drift_metrics = {"rgb_drift_before": 0.0, "rgb_drift_after": 0.0, "orth21_drift_before": 0.0, "applied": 0.0}

        if root_stats is None and vid_lat is not None and isinstance(vid_lat, torch.Tensor):
            root_stats = compute_root_latent_stats(vid_lat)
        elif root_stats is not None and vid_lat is not None and isinstance(vid_lat, torch.Tensor):
            vid_lat, drift_metrics = apply_3d_rgb_and_closed_loop_21d(
                vid_lat,
                root_stats=root_stats,
                enable_3d_rgb=防偏色3D光度锚定,
                rgb_strength=光度锚定强度,
                rgb_ramp_frames=过渡平滑帧数,
                enable_closed_loop_21d=防斑驳21D闭环纠偏,
            )
            sampled_av = repack_av_latent(vid_lat, aud_lat, was_nested)

        if hw.get("offload_dit_before_vae", True):
            soft_empty_vram(unload_models=True)

        self._push_stage_hud(unique_id, f"🎞 {batch_label_prefix}正在解码高清视频与立体声音轨...", seg_run_mode, progress=0.95)
        video_vae = 模型总线.get("video_vae")
        audio_vae = 模型总线.get("audio_vae")
        if video_vae is None:
            raise RuntimeError("未加载 MiniMax H3 视频 VAE，请在节点①检查 VAE 目录。")

        if hw.get("vae_tiling", False) and hasattr(video_vae, "decode_tiled"):
            decoded_frames = video_vae.decode_tiled(vid_lat)
        else:
            decoded_frames = video_vae.decode(vid_lat)
        if decoded_frames.ndim == 5:
            decoded_frames = decoded_frames[0]

        decoded_audio_wf = None
        if audio_vae is not None and aud_lat is not None:
            try:
                decoded_audio_wf = audio_vae.decode(aud_lat)
                if decoded_audio_wf.ndim == 2:
                    decoded_audio_wf = decoded_audio_wf.unsqueeze(0)
                if decoded_audio_wf.ndim == 3 and decoded_audio_wf.shape[1] > decoded_audio_wf.shape[2] and decoded_audio_wf.shape[2] in (1, 2):
                    decoded_audio_wf = decoded_audio_wf.movedim(-1, 1)
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] 音频 VAE 解码跳过: {exc}")

        native_eng_label = (
            "原生+TeaCache"
            if 模型总线.get("teacache_wrapper") is not None
            else "原生引擎"
        )
        meta = STORYBOARD.add_or_replace_segment(
            session_id=session_id,
            parent_id=parent_id,
            frames=decoded_frames,
            audio_waveform=decoded_audio_wf,
            av_latent_samples=sampled_av.detach().cpu() if hasattr(sampled_av, "detach") else sampled_av,
            prompt_sections=prompt_sections,
            seed=used_seed,
            overlap_pixel_frames=续接重叠帧数 if parent_id is not None else 0,
            drift_metrics=drift_metrics,
            root_stats=root_stats,
            replace_segment_id=replace_id,
            scene_mode=scene_mode,
            category=category,
            gen_elapsed_sec=round(time.time() - seg_t0, 1),
            engine_label=native_eng_label,
            prompt_text=prompt_text,
            time_offset_sec=time_offset_sec,
        )

        # 每完成一段立即实时刷新节点⑤故事板卡片
        try:
            from server import PromptServer

            inst = getattr(PromptServer, "instance", None)
            if inst is not None:
                inst.send_sync("h3_omni_storyboard_update", STORYBOARD.get_session_overview(session_id))
        except Exception:
            pass

        return meta, decoded_frames, decoded_audio_wf, drift_metrics, actual_overlap_latent_t

    def sample_clip(
        self,
        模型总线: Dict[str, Any],
        媒体规格总线: Dict[str, Any],
        提示词总线: Dict[str, Any],
        运行模式: str,
        采样预设: str,
        随机种子: int,
        开启实时预览: bool,
        续接重叠帧数: int,
        防偏色3D光度锚定: bool,
        光度锚定强度: float,
        过渡平滑帧数: int,
        防斑驳21D闭环纠偏: bool,
        持久化身份刷新: bool,
        自定义步数: int = 20,
        自定义采样器: str = "res_multistep",
        自定义调度器: str = "simple",
        自定义视频偏移: float = 10.0,
        自定义音频偏移: float = 3.0,
        unique_id: Optional[str] = None,
    ) -> Tuple[Dict[str, Any], torch.Tensor, Dict[str, Any], str]:
        EARLY_STOP.begin_run(node_id=unique_id)
        session_id = 提示词总线.get("session_id", "默认项目")
        category = 模型总线.get("category", "全能参考")
        category_spec = 模型总线.get("category_spec", {})
        category_code = category_spec.get("code", "omni_ref")
        scene_mode = 媒体规格总线.get("scene_mode", "文戏")
        base_seed = int(随机种子) if int(随机种子) > 0 else random.randint(1, 2**31 - 1)

        strategy = resolve_sampling_strategy(
            sampler_preset=采样预设,
            scene_mode=scene_mode,
            category_spec=category_spec,
            custom_steps=自定义步数,
            custom_sampler=自定义采样器,
            custom_scheduler=自定义调度器,
            custom_video_shift=自定义视频偏移,
            custom_audio_shift=自定义音频偏移,
        )

        # 计算本次是否触发全自动连拍多段（重拍模式仅重拍选中的那 1 段，并精准还原该段的时间窗与帧数！）
        target_total_sec = float(媒体规格总线.get("target_total_seconds", 0.0) or 0.0)
        single_sec = float(媒体规格总线.get("requested_seconds", 5.0))
        plan = compute_auto_segment_plan(single_sec, target_total_sec, overlap_frames=续接重叠帧数)
        is_retake_mode = "重拍" in 运行模式
        num_segments = 1 if is_retake_mode else int(plan["num_segments"])

        # 若为「重拍本段」：先查明当前故事板选中的到底是第几段（如 #1 或 #2），以便精准切片参考视频/音轨！
        retake_pos_0based = 0
        retake_target_frames = 0
        retake_saved_offset: Optional[float] = None
        if is_retake_mode:
            sel_chain = STORYBOARD.get_lineage(session_id)
            if sel_chain:
                retake_pos_0based = len(sel_chain) - 1
                sel_seg = sel_chain[-1]
                if int(sel_seg.get("num_frames", 0) or 0) >= 22:
                    retake_target_frames = int(sel_seg["num_frames"])
                if float(sel_seg.get("time_offset_sec", 0.0) or 0.0) > 0.0 or retake_pos_0based == 0:
                    retake_saved_offset = float(sel_seg.get("time_offset_sec", 0.0) or 0.0)

        per_seg_briefs = split_user_script_for_segments(提示词总线.get("user_request", ""), num_segments)
        vlm_cfg = 提示词总线.get("vlm_config", {})
        # 若上传了带原声的长参考视频（如 25 秒健身视频做人物替换/复刻/动作迁移），多段连拍时自动按每段起止秒切片！
        # 注意：若用户上传了「声线克隆参考音频（drive_lock=False）」，绝不锁定原视频原声为驱动音轨，让 H3 用新声线重新发声/演唱！
        base_videos = 媒体规格总线.get("videos", [])
        ref_video_full = base_videos[0] if base_videos else None
        ref_video_dur = float(ref_video_full.get("duration", 0.0) or 0.0) if ref_video_full else 0.0
        all_auds = 媒体规格总线.get("audios", [])
        has_locked_audio = any(a.get("drive_lock") for a in all_auds)
        has_voice_clone_ref = (not has_locked_audio) and (
            bool(媒体规格总线.get("voice_clone_audios")) or any(not a.get("drive_lock") for a in all_auds)
        )
        driven_audio_full = 媒体规格总线.get("driven_audio")
        if (
            driven_audio_full is None
            and not has_voice_clone_ref
            and ref_video_full
            and ref_video_full.get("keep_audio", True)
            and ref_video_full.get("audio") is not None
        ):
            driven_audio_full = ref_video_full["audio"]
        spoken_history: List[str] = []

        logs: List[str] = []
        last_meta: Optional[Dict[str, Any]] = None
        last_frames: Optional[torch.Tensor] = None
        last_audio_wf: Optional[torch.Tensor] = None
        last_drift = {"rgb_drift_before": 0.0, "rgb_drift_after": 0.0, "orth21_drift_before": 0.0, "applied": 0.0}

        try:
            use_tela_engine = "Tela" in str(模型总线.get("inference_engine", ""))

            # 1) 多段全自动连拍计划：
            #    - Tela 模式：第 1 段立刻开跑（0 秒等待！），同时在后台线程预生成第 2..N 段六段式提示词；
            #    - 原生模式：先一次性续写并趁 Qwen3-VL-32B 在显存里批量预编码全部段落，随后彻底卸载 Qwen3-VL，段间免重载！
            seg_plans: List[Dict[str, Any]] = []
            aligned_sec_f = float(媒体规格总线.get("aligned_seconds", 5.0))
            base_vid_src_path = (
                (ref_video_full.get("trimmed_path") or ref_video_full.get("source_path") or "")
                if ref_video_full is not None
                else ""
            )
            for seg_idx in range(num_segments):
                eff_idx = retake_pos_0based if is_retake_mode else seg_idx
                if is_retake_mode and retake_saved_offset is not None:
                    seg_start_sec = retake_saved_offset
                else:
                    seg_start_sec = eff_idx * float(plan["net_step_seconds"])

                if is_retake_mode and retake_target_frames >= 22:
                    seg_frames_i = retake_target_frames
                elif num_segments > 1 and seg_idx == num_segments - 1:
                    seg_frames_i = int(plan.get("last_seg_frames", plan["single_seg_frames"]))
                elif is_retake_mode and int(plan["num_segments"]) > 1 and eff_idx == int(plan["num_segments"]) - 1:
                    seg_frames_i = int(plan.get("last_seg_frames", plan["single_seg_frames"]))
                else:
                    seg_frames_i = int(plan["single_seg_frames"])
                seg_sec_i = round(seg_frames_i / float(H3_FPS), 2)

                need_time_slice = (num_segments > 1) or (is_retake_mode and (int(plan["num_segments"]) > 1 or ref_video_dur > seg_sec_i + 0.4))

                seg_audio_override = None
                seg_audio_exhausted = False
                if need_time_slice and driven_audio_full is not None:
                    seg_audio_override = _slice_audio_segment(
                        driven_audio_full,
                        start_sec=seg_start_sec,
                        duration_sec=seg_sec_i,
                    )
                    if eff_idx > 0 and seg_audio_override is None:
                        # Driving audio ended before this segment -> avoid replaying from 0.0s!
                        seg_audio_exhausted = True

                seg_media = dict(媒体规格总线) if need_time_slice else 媒体规格总线
                if need_time_slice:
                    seg_media["aligned_frames"] = seg_frames_i
                    seg_media["aligned_seconds"] = seg_sec_i
                if seg_audio_exhausted:
                    seg_media = dict(seg_media)
                    seg_media["_audio_exhausted"] = True

                # Chronologically slice `<Video 1>` across segments (and during retake of ANY segment!)
                if need_time_slice and ref_video_full is not None and base_vid_src_path and os.path.exists(base_vid_src_path):
                    v_end = min(ref_video_dur, seg_start_sec + seg_sec_i)
                    if eff_idx > 0 and (ref_video_dur <= 0.0 or v_end - seg_start_sec < 1.0):
                        seg_media = dict(seg_media)
                        seg_media["videos"] = list(base_videos[1:])
                    elif ref_video_dur > seg_sec_i + 0.4 and v_end - seg_start_sec >= 1.0:
                        from ..core.media_trim import trim_video_to_comfy

                        try:
                            v_slice = trim_video_to_comfy(
                                path=base_vid_src_path,
                                start_sec=seg_start_sec,
                                end_sec=v_end,
                                keep_audio=bool(ref_video_full.get("keep_audio", True)),
                                decode_frames=False,
                            )
                            v_slice["index"] = 1
                            v_slice["source_path"] = base_vid_src_path
                            seg_media = dict(seg_media)
                            seg_media["videos"] = [v_slice] + list(base_videos[1:])
                        except Exception as exc:
                            logger.warning(f"[H3OmniDirector] 第 {eff_idx + 1} 段参考视频时间切片跳过: {exc}")

                seg_plans.append(
                    {
                        "prompt": 提示词总线["prompt"] if seg_idx == 0 else None,
                        "sections": 提示词总线.get("sections", {}) if seg_idx == 0 else {},
                        "backend": 提示词总线.get("vlm_backend", "") if seg_idx == 0 else "",
                        "warning": 提示词总线.get("warning", "") if seg_idx == 0 else "",
                        "audio_override": seg_audio_override,
                        "media_spec": seg_media,
                        "time_offset_sec": seg_start_sec,
                        "seg_sec_i": seg_sec_i,
                        "preencoded_base": None,
                    }
                )

            for line in extract_spoken_dialogues(提示词总线["prompt"]):
                if line not in spoken_history:
                    spoken_history.append(line)

            import threading

            bg_vlm_events = [threading.Event() for _ in range(num_segments)]
            bg_vlm_events[0].set()

            def _generate_remaining_prompts() -> None:
                prev_sec_chain = 提示词总线.get("sections", {})
                for idx in range(1, num_segments):
                    if EARLY_STOP.is_aborted():
                        bg_vlm_events[idx].set()
                        continue
                    try:
                        # 为第 2..N 段构造仅包含本段切片时间窗的 manifest，让视觉模型只看本段 5 秒的真实参考视频画面！
                        seg_manifest = dict(媒体规格总线.get("manifest", {}))
                        seg_vids_m = [dict(v) for v in (seg_manifest.get("videos") or [])]
                        if seg_vids_m:
                            seg_t0 = float(seg_plans[idx].get("time_offset_sec", 0.0) or 0.0)
                            seg_dur_i = float(seg_plans[idx].get("seg_sec_i", aligned_sec_f) or aligned_sec_f)
                            base_v0_start = float(seg_vids_m[0].get("start", 0.0) or 0.0)
                            seg_vids_m[0]["start"] = round(base_v0_start + seg_t0, 2)
                            seg_vids_m[0]["end"] = round(base_v0_start + seg_t0 + seg_dur_i, 2)
                            seg_manifest["videos"] = seg_vids_m
                        vlm_res = generate_six_part_prompt(
                            user_request=per_seg_briefs[idx],
                            media_summary=seg_manifest,
                            category_code=category_code,
                            scene_mode=scene_mode,
                            duration_sec=float(seg_plans[idx]["media_spec"].get("aligned_seconds", aligned_sec_f)),
                            provider=vlm_cfg.get("provider", "本地离线模板 (无需接口)"),
                            api_base_url=vlm_cfg.get("api_base_url", ""),
                            api_key=vlm_cfg.get("api_key", ""),
                            model_name=vlm_cfg.get("model_name", ""),
                            is_continuation=True,
                            parent_anchors=prev_sec_chain,
                            spoken_history=spoken_history,
                            raise_on_api_error=False,
                            creation_mode=媒体规格总线.get("creation_mode", "自由全能导演"),
                        )
                        sp = vlm_res["prompt"]
                        ss = vlm_res["sections"]
                        seg_plans[idx]["prompt"] = sp
                        seg_plans[idx]["sections"] = ss
                        seg_plans[idx]["backend"] = vlm_res.get("backend", "")
                        seg_plans[idx]["warning"] = vlm_res.get("warning", "")
                        prev_sec_chain = ss
                        for ln in extract_spoken_dialogues(sp):
                            if ln not in spoken_history:
                                spoken_history.append(ln)
                    except Exception as exc:
                        seg_plans[idx]["prompt"] = 提示词总线["prompt"]
                        seg_plans[idx]["sections"] = prev_sec_chain
                        seg_plans[idx]["warning"] = str(exc)
                    finally:
                        bg_vlm_events[idx].set()

            if num_segments > 1:
                if use_tela_engine:
                    # Tela 模式：后台并发写第 2..N 段提示词，第 1 段 0 秒立刻开始！
                    threading.Thread(target=_generate_remaining_prompts, daemon=True).start()
                else:
                    # 原生模式：先编排提示词并用单次 Qwen3-VL 预编码全部段落
                    self._push_stage_hud(unique_id, f"📝 正在一次性编排第 2~{num_segments} 段分镜提示词...", 运行模式, progress=0.05)
                    _generate_remaining_prompts()
                    if 模型总线.get("clip") is not None:
                        for seg_idx, sp_item in enumerate(seg_plans):
                            if EARLY_STOP.is_aborted():
                                raise InterruptedError("H3_OMNI_EARLY_STOP")
                            self._push_stage_hud(
                                unique_id,
                                f"🧠 单次预编码第 {seg_idx + 1}/{num_segments} 段条件（段间免重载省 1 分钟）...",
                                运行模式,
                                progress=0.1,
                            )
                            sp_item["preencoded_base"] = self._encode_base_conditioning(
                                model_pipe=模型总线,
                                media_spec=sp_item["media_spec"],
                                prompt_text=sp_item["prompt"],
                                override_driven_audio=sp_item["audio_override"],
                            )
                            # 预编码完成后立刻释放各段原始 float32 视频帧，为 32G 内存腾出 3~6GB 空间防系统分页卡死
                            if isinstance(sp_item.get("media_spec"), dict) and sp_item["media_spec"].get("videos"):
                                slim_vids = []
                                for _v in sp_item["media_spec"]["videos"]:
                                    _vc = dict(_v)
                                    _vc["frames"] = None
                                    slim_vids.append(_vc)
                                sp_item["media_spec"] = dict(sp_item["media_spec"])
                                sp_item["media_spec"]["videos"] = slim_vids
                        if 模型总线.get("hardware_profile", {}).get("offload_text_encoder_after_encode", True):
                            soft_empty_vram(unload_models=True)

            # 3) 逐段高速连续采样
            for seg_idx in range(num_segments):
                if not bg_vlm_events[seg_idx].is_set():
                    self._push_stage_hud(unique_id, f"📝 等待第 {seg_idx + 1}/{num_segments} 段提示词完成...", 运行模式, progress=0.05)
                    while not bg_vlm_events[seg_idx].wait(timeout=0.2):
                        if EARLY_STOP.is_aborted():
                            raise InterruptedError("H3_OMNI_EARLY_STOP")
                seg_seed = base_seed + seg_idx * 997
                is_first_in_batch = seg_idx == 0
                sp_item = seg_plans[seg_idx]
                seg_prompt = sp_item["prompt"] or 提示词总线["prompt"]
                seg_sections = sp_item["sections"]

                parent_id: Optional[str] = None
                replace_id: Optional[str] = None
                cont_ctx: Dict[str, Any] = {"has_parent": False}
                seg_run_mode = 运行模式 if is_first_in_batch else "无缝续接 (接当前选中段)"

                if is_first_in_batch and "全新首段" in 运行模式:
                    STORYBOARD.reset_session(session_id)
                elif is_first_in_batch and "重拍" in 运行模式:
                    cur_ctx = STORYBOARD.get_continuation_context(session_id)
                    if cur_ctx.get("has_parent"):
                        replace_id = cur_ctx["parent_id"]
                        gp_id = cur_ctx.get("parent_grandparent_id")
                        if gp_id:
                            cont_ctx = STORYBOARD.get_continuation_context(session_id, target_seg_id=gp_id)
                            parent_id = gp_id
                else:
                    cont_ctx = STORYBOARD.get_continuation_context(session_id)
                    if cont_ctx.get("has_parent"):
                        parent_id = cont_ctx["parent_id"]

                if not is_first_in_batch:
                    try:
                        from server import PromptServer

                        inst = getattr(PromptServer, "instance", None)
                        if inst is not None:
                            inst.send_sync(
                                "h3_omni_prompt_update",
                                {
                                    "node_id": 提示词总线.get("prompter_node_id", ""),
                                    "prompt": seg_prompt,
                                    "status_only": True,
                                    "backend": f"自动连拍第 {seg_idx + 1}/{num_segments} 段进行中 · {sp_item['backend']}",
                                    "warning": sp_item["warning"],
                                },
                            )
                    except Exception:
                        pass

                if is_retake_mode:
                    batch_prefix = f"重拍第 #{retake_pos_0based + 1} 段 · "
                elif num_segments > 1:
                    batch_prefix = f"连拍 {seg_idx + 1}/{num_segments} 段 · "
                else:
                    batch_prefix = ""

                if is_retake_mode:
                    t0_s = float(sp_item.get("time_offset_sec", 0.0) or 0.0)
                    t1_s = t0_s + float(sp_item.get("seg_sec_i", aligned_sec_f) or aligned_sec_f)
                    self._push_stage_hud(
                        unique_id,
                        f"🎬 {batch_prefix}已锁定 {t0_s:.1f}s→{t1_s:.1f}s 正在编码与准备采样...",
                        seg_run_mode,
                        progress=0.05,
                    )
                elif not is_first_in_batch:
                    self._push_stage_hud(
                        unique_id,
                        f"🔗 {batch_prefix}锚定 39 帧无缝衔接并准备采样...",
                        seg_run_mode,
                        progress=0.05,
                    )
                else:
                    self._push_stage_hud(
                        unique_id,
                        f"🎬 {batch_prefix}正在编码条件并准备采样...",
                        seg_run_mode,
                        progress=0.05,
                    )

                seg_media_spec = sp_item["media_spec"]

                meta, dec_frames, dec_aud, drift, ov_lat_t = self._run_single_segment(
                    模型总线=模型总线,
                    媒体规格总线=seg_media_spec,
                    session_id=session_id,
                    prompt_text=seg_prompt,
                    prompt_sections=seg_sections,
                    seg_run_mode=seg_run_mode,
                    parent_id=parent_id,
                    replace_id=replace_id,
                    cont_ctx=cont_ctx,
                    strategy=strategy,
                    used_seed=seg_seed,
                    开启实时预览=开启实时预览,
                    续接重叠帧数=续接重叠帧数,
                    防偏色3D光度锚定=防偏色3D光度锚定,
                    光度锚定强度=光度锚定强度,
                    过渡平滑帧数=过渡平滑帧数,
                    防斑驳21D闭环纠偏=防斑驳21D闭环纠偏,
                    持久化身份刷新=持久化身份刷新,
                    unique_id=unique_id,
                    batch_label_prefix=batch_prefix,
                    override_driven_audio=sp_item["audio_override"],
                    preencoded_base=sp_item["preencoded_base"],
                    time_offset_sec=float(sp_item.get("time_offset_sec", 0.0) or 0.0),
                )
                # 释放本段已用完的预编码条件缓存与音视频切片，防止多段连拍内存累积
                sp_item["preencoded_base"] = None
                sp_item["audio_override"] = None
                sp_item["media_spec"] = {}
                last_meta, last_frames, last_audio_wf, last_drift = meta, dec_frames, dec_aud, drift
                eng_note = f" | 引擎={drift['engine']}" if drift.get("engine") else ""
                fallback_note = ""
                if not eng_note and 模型总线.get("_last_tela_error"):
                    fallback_note = f" | ⚠ Tela回退原生({模型总线['_last_tela_error'][:100]})"
                tc_note = ""
                tc_w = 模型总线.get("teacache_wrapper")
                if not eng_note and tc_w is not None and hasattr(tc_w, "get_stats"):
                    st = tc_w.get_stats()
                    if st["skipped_calls"] > 0:
                        tc_note = f" | TeaCache省{st['skipped_calls']}/{st['total_calls']}步({st['skip_percent']}%)"
                elapsed_note = f" | 耗时={meta.get('gen_elapsed_sec', 0.0)}秒" if meta.get("gen_elapsed_sec") else ""
                logs.append(
                    f"[第 {seg_idx + 1}/{num_segments} 段 · {meta['id']}] {meta['duration_sec']}秒{elapsed_note} | 种子={seg_seed} | "
                    f"重叠={续接重叠帧数 if parent_id else 0}帧(潜{ov_lat_t}) | 色偏 {drift['rgb_drift_before']}→{drift['rgb_drift_after']}{eng_note}{fallback_note}{tc_note}"
                )
        except InterruptedError:
            EARLY_STOP.clear()
            if last_meta is None:
                raise RuntimeError("已按你的指令安全中止当前段采样，历史续接段完好无损。修改需求后可直接重跑。")
            logs.append("⏹ 已在中途按指令安全停止：前面已完成的续接段已完整保存在故事板中。")

        audio_out = (
            {"waveform": last_audio_wf, "sample_rate": H3_AUDIO_SR}
            if last_audio_wf is not None
            else {"waveform": torch.zeros((1, 2, int(H3_AUDIO_SR * 0.5))), "sample_rate": H3_AUDIO_SR}
        )
        resolved_driven_path = 媒体规格总线.get("driven_audio_path", "")
        if (
            not resolved_driven_path
            and not has_voice_clone_ref
            and ref_video_full
            and ref_video_full.get("keep_audio", True)
            and ref_video_full.get("audio")
        ):
            resolved_driven_path = ref_video_full["audio"].get("trimmed_path", "")
        clip_state = {
            "session_id": session_id,
            "segment_id": last_meta["id"] if last_meta else None,
            "category": category,
            "driven_audio_path": resolved_driven_path,
            "overlap_frames": 续接重叠帧数,
            "drift_metrics": last_drift,
            "meta": last_meta,
            "batch_segments_generated": len(logs),
        }
        header_log = f"模式: {'全自动连拍 ' + str(num_segments) + ' 段' if num_segments > 1 else 运行模式} | 策略: {strategy['label']}"
        return (clip_state, last_frames, audio_out, "\n".join([header_log] + logs))
