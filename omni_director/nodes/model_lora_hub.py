"""节点 1：H3 模型与 LoRA 管理器 — 四大模式自动切模 + 快捷增删 LoRA。"""

from typing import Any, Dict, Tuple

from ..core.hardware import VRAM_PROFILE_CHOICES, resolve_hardware_profile
from ..core.h3_teacache import TEACACHE_MODES, apply_h3_teacache
from ..core.hybrid_loader import (
    BACKBONE_MODES,
    CATEGORY_SPECS,
    TASK_CATEGORIES,
    auto_select_model_files,
    check_lora_compatibility,
    list_available_h3_assets,
    load_h3_model_bundle,
    parse_lora_stack,
)
from ..core.tela_bridge import INFERENCE_ENGINES, TELA_QUANT_MODES, detect_tela_environment


class H3ModelLoraHub:
    CATEGORY = "Formless Studio/H3 导演工作台"
    RETURN_TYPES = ("H3_MODEL_PIPE", "STRING")
    RETURN_NAMES = ("模型总线", "模型状态摘要")
    FUNCTION = "load_hub"

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        assets = list_available_h3_assets()
        diff_opts = ["自动匹配"] + assets["diffusion_models"]
        clip_opts = ["自动匹配"] + assets["text_encoders"]
        vae_opts = ["自动匹配"] + assets["vaes"]
        return {
            "required": {
                "任务分类": (TASK_CATEGORIES, {"default": TASK_CATEGORIES[0]}),
                "显卡显存档位": (VRAM_PROFILE_CHOICES, {"default": VRAM_PROFILE_CHOICES[0]}),
                "开启Sage加速": ("BOOLEAN", {"default": True}),
                "融合层强度": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.5, "step": 0.05}),
                "lora_stack_json": ("STRING", {"default": "[]", "multiline": False}),
            },
            "optional": {
                "主干模型指定": (diff_opts, {"default": "自动匹配"}),
                "参考融合层指定": (diff_opts, {"default": "自动匹配"}),
                "文本编码器指定": (clip_opts, {"default": "自动匹配"}),
                "视频VAE指定": (vae_opts, {"default": "自动匹配"}),
                "音频VAE指定": (vae_opts, {"default": "自动匹配"}),
                "TeaCache加速": (TEACACHE_MODES, {"default": TEACACHE_MODES[1]}),
                "推理引擎": (INFERENCE_ENGINES, {"default": INFERENCE_ENGINES[0]}),
                "底座模式": (BACKBONE_MODES, {"default": BACKBONE_MODES[0]}),
                "Tela加速档位": (TELA_QUANT_MODES, {"default": TELA_QUANT_MODES[0]}),
            },
        }

    def load_hub(
        self,
        任务分类: str,
        显卡显存档位: str,
        开启Sage加速: bool,
        融合层强度: float,
        lora_stack_json: str,
        主干模型指定: str = "自动匹配",
        参考融合层指定: str = "自动匹配",
        文本编码器指定: str = "自动匹配",
        视频VAE指定: str = "自动匹配",
        音频VAE指定: str = "自动匹配",
        TeaCache加速: str = TEACACHE_MODES[1],
        推理引擎: str = INFERENCE_ENGINES[0],
        底座模式: str = BACKBONE_MODES[0],
        Tela加速档位: str = TELA_QUANT_MODES[0],
    ) -> Tuple[Dict[str, Any], str]:
        hw = resolve_hardware_profile(显卡显存档位)
        lora_stack = parse_lora_stack(lora_stack_json)
        overrides = {
            "primary_model": 主干模型指定,
            "ref_overlay_model": 参考融合层指定,
            "text_encoder": 文本编码器指定,
            "video_vae": 视频VAE指定,
            "audio_vae": 音频VAE指定,
        }

        tela_env = detect_tela_environment()
        use_tela_direct = ("Tela" in str(推理引擎)) and bool(tela_env.get("available"))

        if use_tela_direct:
            # 选中 Tela 引擎且本地已就绪：跳过 PyTorch 33B 权重加载（省 20 秒加载 + 0 显存占用），保留按需回退配方
            selection = auto_select_model_files(
                任务分类, hw, overrides=overrides, backbone_preference=底座模式
            )
            bundle = {
                "model": None,
                "clip": None,
                "video_vae": None,
                "audio_vae": None,
                "category": 任务分类,
                "category_spec": CATEGORY_SPECS.get(任务分类, CATEGORY_SPECS[TASK_CATEGORIES[0]]),
                "hardware_profile": hw.to_dict(),
                "selection": selection,
                "hybrid_overlaid_tensors": 0,
                "applied_loras": [l for l in lora_stack if l.get("enabled", True)],
                "lora_warnings": check_lora_compatibility(任务分类, lora_stack),
                "teacache_mode": TeaCache加速,
                "teacache_wrapper": None,
                "_lazy_native_args": {
                    "category": 任务分类,
                    "hw": hw,
                    "lora_stack": lora_stack,
                    "overrides": overrides,
                    "enable_sage_attention": 开启Sage加速,
                    "hybrid_overlay_strength": 融合层强度,
                    "backbone_preference": 底座模式,
                    "teacache_mode": TeaCache加速,
                },
            }
        else:
            bundle = load_h3_model_bundle(
                category=任务分类,
                hw=hw,
                lora_stack=lora_stack,
                overrides=overrides,
                enable_sage_attention=开启Sage加速,
                hybrid_overlay_strength=融合层强度,
                backbone_preference=底座模式,
            )
            patched_model, teacache_wrapper = apply_h3_teacache(bundle["model"], TeaCache加速)
            bundle["model"] = patched_model
            bundle["teacache_mode"] = TeaCache加速
            bundle["teacache_wrapper"] = teacache_wrapper

        bundle["backbone_mode"] = 底座模式
        bundle["inference_engine"] = 推理引擎
        bundle["tela_quant_mode"] = Tela加速档位
        bundle["tela_env"] = tela_env

        sel = bundle["selection"]
        lora_names = [f"{l['name']}({l['strength']})" for l in bundle["applied_loras"]]
        engine_desc = (
            f"{tela_env.get('status_text', 'Tela C++ 极速引擎已就绪')}"
            if use_tela_direct
            else (
                "Tela 请求但未安装 → 自动回退原生 + TeaCache"
                if "Tela" in str(推理引擎)
                else f"ComfyUI 原生 | TeaCache={TeaCache加速}"
            )
        )
        lines = [
            f"任务分类: {任务分类} | 硬件档位: {hw.label}",
            f"推理引擎: {engine_desc} | Sage={'开' if 开启Sage加速 else '关'}",
            f"主干模型: {sel.get('primary_model') or '未检测到'}",
        ]
        if sel.get("ref_overlay_model"):
            lines.append(
                f"融合参考层: {sel['ref_overlay_model']} (区块 {sel.get('hybrid_block_range')}, 注入 {bundle['hybrid_overlaid_tensors']} 张量)"
            )
        lines.append(
            f"文本编码器: {sel.get('text_encoder') or '无'} | 视频VAE: {sel.get('video_vae') or '无'} | 音频VAE: {sel.get('audio_vae') or '无'}"
        )
        lines.append(f"已启用 LoRA ({len(lora_names)}): {', '.join(lora_names) if lora_names else '无'}")
        if bundle["lora_warnings"]:
            lines.extend(bundle["lora_warnings"])

        return (bundle, "\n".join(lines))
