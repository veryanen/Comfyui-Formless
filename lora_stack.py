"""Universal multi-LoRA stack loader & live LoRA list route for Formless Studio."""
from collections import OrderedDict
import json
import logging
import os

try:
    from aiohttp import web
except Exception:
    web = None

try:
    import comfy.sd
    import comfy.utils
except Exception:
    comfy = None

try:
    import folder_paths
except Exception:
    folder_paths = None

try:
    from server import PromptServer
except Exception:
    PromptServer = None

logger = logging.getLogger("FormlessStudio.LoraStack")

_LORA_CACHE_MAX = 6
_LORA_CACHE = OrderedDict()


def list_available_loras():
    if folder_paths is None:
        return []
    try:
        return list(folder_paths.get_filename_list("loras"))
    except Exception:
        return []


def parse_lora_stack(lora_stack_json):
    if not lora_stack_json:
        return []
    if isinstance(lora_stack_json, (list, tuple)):
        raw = lora_stack_json
    else:
        try:
            raw = json.loads(str(lora_stack_json))
        except Exception:
            return []
    if not isinstance(raw, list):
        return []

    items = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name", "") or "").strip()
        if not name or name.startswith("(请将"):
            continue
        enabled = bool(entry.get("enabled", True))
        try:
            strength = float(entry.get("strength", 1.0))
        except (TypeError, ValueError):
            strength = 1.0
        try:
            clip_strength = float(entry.get("clip_strength", strength))
        except (TypeError, ValueError):
            clip_strength = strength
        items.append({
            "name": name,
            "enabled": enabled,
            "strength": strength,
            "clip_strength": clip_strength,
        })
    return items


def _load_lora_cached(abs_path):
    try:
        mtime = os.path.getmtime(abs_path)
    except OSError:
        mtime = 0.0
    key = (abs_path, mtime)
    if key in _LORA_CACHE:
        _LORA_CACHE.move_to_end(key)
        return _LORA_CACHE[key]

    lora = comfy.utils.load_torch_file(abs_path, safe_load=True)
    _LORA_CACHE[key] = lora
    while len(_LORA_CACHE) > _LORA_CACHE_MAX:
        _LORA_CACHE.popitem(last=False)
    return lora


def apply_lora_stack(model, lora_stack_json, clip=None):
    """Apply an ordered list of enabled LoRAs to `model` (and optional `clip`)."""
    items = parse_lora_stack(lora_stack_json)
    if not items:
        return (model, clip)

    cur_model = model
    cur_clip = clip
    applied = 0

    for item in items:
        if not item["enabled"]:
            continue
        s_model = float(item["strength"])
        s_clip = float(item["clip_strength"]) if cur_clip is not None else 0.0
        if abs(s_model) < 1e-6 and abs(s_clip) < 1e-6:
            continue

        lora_name = item["name"]
        if folder_paths is None or comfy is None:
            raise RuntimeError("当前环境未加载 ComfyUI 模型加载模块，无法应用 LoRA。")

        lora_path = folder_paths.get_full_path("loras", lora_name)
        if not lora_path or not os.path.isfile(lora_path):
            raise FileNotFoundError(f"找不到 LoRA 文件：{lora_name}")

        lora_weights = _load_lora_cached(lora_path)
        cur_model, cur_clip = comfy.sd.load_lora_for_models(
            cur_model,
            cur_clip,
            lora_weights,
            s_model,
            s_clip,
        )
        applied += 1

    if applied > 0:
        logger.info("[Formless Studio/LoRA] 已应用 %d 个 LoRA", applied)

    return (cur_model, cur_clip)


def register_lora_routes():
    """Register /formless/loras endpoint for live LoRA dropdown population."""
    if PromptServer is None or web is None:
        return False
    server = getattr(PromptServer, "instance", None)
    if server is None:
        return False
    if getattr(server, "_formless_lora_routes_registered", False):
        return True
    server._formless_lora_routes_registered = True

    @server.routes.get("/formless/loras")
    async def get_loras(_request):
        return web.json_response({"ok": True, "loras": list_available_loras()})

    return True
