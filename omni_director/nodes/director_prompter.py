"""节点 3：H3 六段式导演提示词 — 外部 VLM 接口看图自动分析并生成规范六段式提示词。"""

import logging
from typing import Any, Dict, Optional

from ..core.storyboard_store import STORYBOARD
from ..core.vlm_prompter import (
    VLM_PROVIDER_CHOICES,
    generate_six_part_prompt,
    parse_six_part_prompt,
)

logger = logging.getLogger("H3OmniDirector.PrompterNode")


class H3SixPartDirectorPrompter:
    CATEGORY = "Formless Studio/H3 导演工作台"
    RETURN_TYPES = ("H3_COND_PIPE", "STRING")
    RETURN_NAMES = ("提示词总线", "六段式提示词")
    FUNCTION = "build_prompt"

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "媒体规格总线": ("H3_MEDIA_SPEC_PIPE",),
                "中文创作需求": (
                    "STRING",
                    {
                        "default": "参考图1角色在雨夜街头转身，微表情克制，说出对白：别再跟着我了。",
                        "multiline": True,
                    },
                ),
                "视觉模型接口": (VLM_PROVIDER_CHOICES, {"default": VLM_PROVIDER_CHOICES[0]}),
                "接口地址": ("STRING", {"default": "https://api.deepseek.com/v1"}),
                "接口密钥": ("STRING", {"default": ""}),
                "模型名称": ("STRING", {"default": "deepseek-flash"}),
                "锁定提示词": ("BOOLEAN", {"default": False}),
                "续接继承人物锚点": ("BOOLEAN", {"default": True}),
                "项目名称": ("STRING", {"default": "默认项目"}),
                "六段式提示词": ("STRING", {"default": "", "multiline": True}),
            },
            "optional": {
                "模型总线参考": ("H3_MODEL_PIPE",),
            },
            "hidden": {
                "unique_id": "UNIQUE_ID",
            },
        }

    def build_prompt(
        self,
        媒体规格总线: Dict[str, Any],
        中文创作需求: str,
        视觉模型接口: str,
        接口地址: str,
        接口密钥: str,
        模型名称: str,
        锁定提示词: bool,
        续接继承人物锚点: bool,
        项目名称: str,
        六段式提示词: str,
        模型总线参考: Optional[Dict[str, Any]] = None,
        unique_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        category_code = "omni_ref"
        if 模型总线参考 and isinstance(模型总线参考, dict):
            category_code = 模型总线参考.get("category_spec", {}).get("code", "omni_ref")

        cont_ctx = STORYBOARD.get_continuation_context(项目名称) if 续接继承人物锚点 else {"has_parent": False}
        is_cont = bool(cont_ctx.get("has_parent"))
        parent_anchors = cont_ctx.get("prompt_sections") if is_cont else None

        if 锁定提示词 and 六段式提示词.strip():
            final_prompt = 六段式提示词.strip()
            sections = parse_six_part_prompt(final_prompt)
            backend = "已锁定手动编辑"
            warning = ""
        else:
            res = generate_six_part_prompt(
                user_request=中文创作需求,
                media_summary=媒体规格总线.get("manifest", {}),
                category_code=category_code,
                scene_mode=媒体规格总线.get("scene_mode", "文戏"),
                duration_sec=float(媒体规格总线.get("aligned_seconds", 5.0)),
                provider=视觉模型接口,
                api_base_url=接口地址,
                api_key=接口密钥,
                model_name=模型名称,
                is_continuation=is_cont,
                parent_anchors=parent_anchors,
                raise_on_api_error=True,
                creation_mode=媒体规格总线.get("creation_mode", "自由全能导演"),
            )
            final_prompt = res["prompt"]
            sections = res["sections"]
            backend = res["backend"]
            warning = res["warning"]

        # 实时把刚生成的六段式提示词回填到节点③前端界面（在节点④开始采样之前就能直接看到）
        try:
            from server import PromptServer

            inst = getattr(PromptServer, "instance", None)
            if inst is not None:
                inst.send_sync(
                    "h3_omni_prompt_update",
                    {
                        "node_id": str(unique_id or ""),
                        "prompt": final_prompt,
                        "backend": backend,
                        "warning": warning,
                    },
                )
        except Exception:
            pass

        cond_pipe = {
            "prompt": final_prompt,
            "sections": sections,
            "user_request": 中文创作需求,
            "vlm_backend": backend,
            "warning": warning,
            "session_id": 项目名称,
            "is_continuation_hint": is_cont,
            "prompter_node_id": str(unique_id or ""),
            "vlm_config": {
                "provider": 视觉模型接口,
                "api_base_url": 接口地址,
                "api_key": 接口密钥,
                "model_name": 模型名称,
                "inherit_continuation_anchor": 续接继承人物锚点,
                "lock_prompt": 锁定提示词,
            },
        }
        return {
            "ui": {
                "generated_prompt": [final_prompt],
                "vlm_backend": [backend],
            },
            "result": (cond_pipe, final_prompt),
        }
