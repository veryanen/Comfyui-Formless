"""海螺 MiniMax H3 极简 5 节点全能导演工作台注册表。"""

from .model_lora_hub import H3ModelLoraHub
from .media_spec_studio import H3OmniMediaSpecStudio
from .director_prompter import H3SixPartDirectorPrompter
from .live_infinite_sampler import H3LivePreviewInfiniteSampler
from .storyboard_export import H3StoryboardExportHub

NODE_CLASS_MAPPINGS = {
    "H3ModelLoraHub": H3ModelLoraHub,
    "H3OmniMediaSpecStudio": H3OmniMediaSpecStudio,
    "H3SixPartDirectorPrompter": H3SixPartDirectorPrompter,
    "H3LivePreviewInfiniteSampler": H3LivePreviewInfiniteSampler,
    "H3StoryboardExportHub": H3StoryboardExportHub,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "H3ModelLoraHub": "① H3 模型与 LoRA 管理器",
    "H3OmniMediaSpecStudio": "② H3 全能媒体与参数工作台",
    "H3SixPartDirectorPrompter": "③ H3 六段式导演提示词",
    "H3LivePreviewInfiniteSampler": "④ H3 实时预览与无限续接采样",
    "H3StoryboardExportHub": "⑤ H3 故事板与无缝导出台",
}
