"""
VLM Six-Part Director Prompter for MiniMax H3.
Supports:
  1. External OpenAI-compatible VLM APIs (OpenAI / SiliconFlow / OpenRouter / Local Ollama / vLLM)
  2. External Native Gemini VLM API (generativelanguage.googleapis.com)
  3. Local Offline fallback (lightweight deterministic template or local Qwen3-VL)
Outputs strict MiniMax H3 6-part Ref2VA structure with Drama/Action rules and Continuation anchor inheritance.
"""

import json
import logging
import os
import re
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from .media_trim import encode_image_b64_thumbnail, extract_video_keyframes_b64, resolve_media_path

logger = logging.getLogger("H3OmniDirector.VLMPrompter")


def _http_get_json(url: str, headers: Dict[str, str], timeout: int = 20) -> Dict[str, Any]:
    """GET JSON using requests if installed, or Python stdlib urllib.request, surfacing server error body."""
    try:
        import requests

        resp = requests.get(url, headers=headers, timeout=timeout)
        if not resp.ok:
            detail = ""
            try:
                err_json = resp.json()
                detail = err_json.get("error", {}).get("message") or str(err_json)[:260]
            except Exception:
                detail = resp.text[:260]
            raise RuntimeError(f"HTTP {resp.status_code}: {detail or resp.reason}")
        return resp.json()
    except ImportError:
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as he:
            detail = he.read().decode("utf-8", errors="ignore")[:300]
            raise RuntimeError(f"HTTP {he.code}: {detail}") from he


def fetch_available_vlm_models(
    provider: str,
    api_base_url: str = "",
    api_key: str = "",
) -> Dict[str, Any]:
    """Fetch live available model IDs from the selected platform (Gemini / OpenAI-compatible / DeepSeek / Ollama)."""
    preset = VLM_PROVIDER_PRESETS.get(provider, {})
    protocol = preset.get("protocol", "offline" if "离线" in provider else ("gemini" if "Gemini" in provider and "中转" not in provider else "openai"))
    if protocol == "offline":
        return {"ok": True, "models": [], "message": "本地离线模板无需拉取模型"}

    env_var = preset.get("env_key", "")
    clean_key = _clean_api_key(
        (api_key or "").strip()
        or os.environ.get("H3_VLM_API_KEY", "").strip()
        or (os.environ.get(env_var, "").strip() if env_var else "")
        or (os.environ.get("GEMINI_API_KEY", "").strip() if protocol == "gemini" else os.environ.get("OPENAI_API_KEY", "").strip())
    )
    base = _clean_base_url(api_base_url or preset.get("base_url", ""))

    if protocol == "gemini":
        if not clean_key:
            return {"ok": False, "models": [], "error": "请先填入 Gemini API Key 再拉取模型列表"}
        url = f"{base or 'https://generativelanguage.googleapis.com'}/v1beta/models?key={clean_key}"
        data = _http_get_json(url, headers={})
        raw_models = data.get("models", [])
        models = []
        for m in raw_models:
            methods = m.get("supportedGenerationMethods", [])
            if methods and "generateContent" not in methods:
                continue
            name = str(m.get("name", "")).replace("models/", "").strip()
            if name and "embedding" not in name.lower() and "aqa" not in name.lower():
                models.append(name)
    else:
        if not base:
            return {"ok": False, "models": [], "error": "请先填写接口地址 (Base URL)"}
        is_local = "127.0.0.1" in base or "localhost" in base
        if not clean_key and not is_local:
            return {"ok": False, "models": [], "error": f"请先填入「{provider.split(' ')[0]}」密钥后再拉取模型列表"}
        headers = {"Accept": "application/json"}
        if clean_key:
            headers["Authorization"] = f"Bearer {clean_key}"
        models_url = base if base.endswith("/models") else f"{base}/models"
        try:
            data = _http_get_json(models_url, headers=headers)
            items = data.get("data", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
            models = [str(it.get("id", "")).strip() for it in items if isinstance(it, dict) and it.get("id")]
        except Exception as err:
            # Ollama native /api/tags fallback
            if is_local and "11434" in base:
                root_ollama = base.replace("/v1", "").rstrip("/")
                data = _http_get_json(f"{root_ollama}/api/tags", headers={})
                models = [str(it.get("name", "")).strip() for it in data.get("models", []) if it.get("name")]
            else:
                raise err

    # Deduplicate and float vision / multimodal models to the top
    seen = set()
    uniq = []
    for m in models:
        if m and m not in seen:
            seen.add(m)
            uniq.append(m)

    vision_kw = ("vision", "-vl", "vl-", "vl:", "flash", "4o", "4.1", "4v", "gemini-2.5", "gemini-2.0", "kimi", "doubao", "glm-4v", "qwen-vl", "qwen2.5-vl", "qwen3-vl")

    def _rank(name: str) -> Tuple[int, str]:
        low = name.lower()
        default_m = (preset.get("default_model") or "").lower()
        if default_m and low == default_m:
            return (0, low)
        if any(k in low for k in vision_kw):
            return (1, low)
        return (2, low)

    uniq.sort(key=_rank)
    return {"ok": True, "models": uniq, "count": len(uniq)}


def _http_post_json(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: int = 90) -> Dict[str, Any]:
    """POST JSON using requests if installed, or Python stdlib urllib.request, surfacing server error body."""
    try:
        import requests

        resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
        if not resp.ok:
            detail = ""
            try:
                err_json = resp.json()
                detail = err_json.get("error", {}).get("message") or str(err_json)[:260]
            except Exception:
                detail = resp.text[:260]
            raise RuntimeError(f"HTTP {resp.status_code}: {detail or resp.reason}")
        return resp.json()
    except ImportError:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as he:
            detail = he.read().decode("utf-8", errors="ignore")[:300]
            raise RuntimeError(f"HTTP {he.code}: {detail}") from he


def _clean_api_key(raw_key: str) -> str:
    """Strip whitespace, quotes, and accidental duplicate 'Bearer ' prefix from pasted API keys."""
    k = (raw_key or "").strip().strip('"').strip("'")
    k = re.sub(r"(?i)^bearer\s+", "", k).strip()
    return k


def _clean_base_url(raw_url: str) -> str:
    """Strip whitespace and normalize accidental uppercase /V1 -> /v1 in API base URLs."""
    u = (raw_url or "").strip().rstrip("/")
    u = re.sub(r"/V(\d+)(?=/|$)", lambda m: f"/v{m.group(1)}", u)
    return u

SIX_PART_FIELDS = (
    "subject_definitions",
    "summary",
    "retention_analysis",
    "integrated_multimodal_description",
    "overall_soundscape",
    "non_diegetic_music",
)

VLM_PROVIDER_PRESETS: Dict[str, Dict[str, str]] = {
    "DeepSeek 官方 (deepseek-flash 多模态)": {
        "protocol": "openai",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-flash",
        "env_key": "DEEPSEEK_API_KEY",
        "key_url": "https://platform.deepseek.com/api_keys",
        "key_label": "🔑 前往 DeepSeek 开放平台申请密钥 ↗",
    },
    "Gemini 官方原生": {
        "protocol": "gemini",
        "base_url": "https://generativelanguage.googleapis.com",
        "default_model": "gemini-2.5-flash",
        "env_key": "GEMINI_API_KEY",
        "key_url": "https://aistudio.google.com/apikey",
        "key_label": "🔑 前往 Google AI Studio 申请官方密钥 ↗",
    },
    "OpenAI 官方 (GPT-4o / 4.1)": {
        "protocol": "openai",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gpt-4o-mini",
        "env_key": "OPENAI_API_KEY",
        "key_url": "https://platform.openai.com/api-keys",
        "key_label": "🔑 前往 OpenAI 官网申请 API 密钥 ↗",
    },
    "硅基流动 SiliconFlow (Qwen2.5-VL)": {
        "protocol": "openai",
        "base_url": "https://api.siliconflow.cn/v1",
        "default_model": "Qwen/Qwen2.5-VL-72B-Instruct",
        "env_key": "SILICONFLOW_API_KEY",
        "key_url": "https://cloud.siliconflow.cn/account/ak",
        "key_label": "🔑 前往硅基流动官网申请密钥 ↗",
    },
    "阿里云百炼 · 通义千问 (Qwen-VL)": {
        "protocol": "openai",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "default_model": "qwen-vl-max-latest",
        "env_key": "DASHSCOPE_API_KEY",
        "key_url": "https://bailian.console.aliyun.com/?apiKey=1#/api-key",
        "key_label": "🔑 前往阿里云百炼官网申请密钥 ↗",
    },
    "智谱清言 BigModel (GLM-4V)": {
        "protocol": "openai",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "default_model": "glm-4v-plus-0111",
        "env_key": "ZHIPU_API_KEY",
        "key_url": "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
        "key_label": "🔑 前往智谱清言官网申请密钥 ↗",
    },
    "火山方舟 · 豆包视觉 (Doubao-Vision)": {
        "protocol": "openai",
        "base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "default_model": "doubao-1-5-vision-pro-32k-250115",
        "env_key": "ARK_API_KEY",
        "key_url": "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
        "key_label": "🔑 前往火山方舟官网申请密钥 ↗",
    },
    "月之暗面 Kimi (视觉多模态)": {
        "protocol": "openai",
        "base_url": "https://api.moonshot.cn/v1",
        "default_model": "moonshot-v1-8k-vision-preview",
        "env_key": "MOONSHOT_API_KEY",
        "key_url": "https://platform.moonshot.cn/console/api-keys",
        "key_label": "🔑 前往 Kimi 开放平台申请密钥 ↗",
    },
    "OpenRouter 聚合接口": {
        "protocol": "openai",
        "base_url": "https://openrouter.ai/api/v1",
        "default_model": "google/gemini-2.5-flash",
        "env_key": "OPENROUTER_API_KEY",
        "key_url": "https://openrouter.ai/settings/keys",
        "key_label": "🔑 前往 OpenRouter 官网申请密钥 ↗",
    },
    "自定义 OpenAI 兼容中转站": {
        "protocol": "openai",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gemini-2.5-flash",
        "env_key": "H3_VLM_API_KEY",
        "key_url": "",
        "key_label": "ℹ 自定义中转站：请直接填入服务商提供的地址与密钥",
    },
    "本地 Ollama (离线视觉模型)": {
        "protocol": "openai",
        "base_url": "http://127.0.0.1:11434/v1",
        "default_model": "qwen2.5vl:7b",
        "env_key": "",
        "key_url": "https://ollama.com/download",
        "key_label": "⬇ 前往 Ollama 官网下载本地引擎（免密钥）↗",
    },
    "本地离线模板 (无需接口)": {
        "protocol": "offline",
        "base_url": "",
        "default_model": "",
        "env_key": "",
        "key_url": "",
        "key_label": "✔ 当前为纯本地离线模板，无需申请密钥",
    },
}

VLM_PROVIDER_CHOICES = list(VLM_PROVIDER_PRESETS.keys())


def extract_spoken_dialogues(text: str) -> List[str]:
    """Extract all spoken dialogue strings inside <d>...</d> or quoted speech from a prompt."""
    found: List[str] = []
    for m in re.finditer(r"<d>(.*?)</d>", text or "", flags=re.S):
        line = m.group(1).strip()
        if line and line not in found:
            found.append(line)
    return found


def _analyze_audio_roles(media_summary: Dict[str, Any]) -> Dict[str, Any]:
    """
    Compute exact MiniMax H3 1-based `<Audio j>` tag ordinals matching `MiniMaxH3ReferenceToVideo` & Tela:
    Video soundtracks (`keep_audio=True`) receive `<Audio 1..K>` first, followed by standalone uploaded audios.
    Standalone audios with `drive_lock=False` are routed as VOICE TIMBRE CLONE REFERENCES.
    """
    vids = media_summary.get("videos", []) if isinstance(media_summary, dict) else []
    auds = media_summary.get("audios", []) if isinstance(media_summary, dict) else []
    vid_audio_tags: List[int] = []
    cur = 0
    for v in vids:
        if v.get("keep_audio", True):
            cur += 1
            vid_audio_tags.append(cur)

    driven_tags: List[int] = []
    voice_clone_tags: List[int] = []
    standalone_meta: List[Tuple[int, Dict[str, Any], bool]] = []
    for item in auds:
        cur += 1
        is_driven = bool(item.get("drive_lock", False))
        standalone_meta.append((cur, item, is_driven))
        if is_driven:
            driven_tags.append(cur)
        else:
            voice_clone_tags.append(cur)

    # Locked driving audio (e.g. Studio Singing Cover mix) takes priority over unlocked raw voice samples
    if driven_tags:
        voice_clone_tags = []

    return {
        "video_audio_tags": vid_audio_tags,
        "driven_tags": driven_tags,
        "voice_clone_tags": voice_clone_tags,
        "standalone_meta": standalone_meta,
    }


def build_director_system_prompt(
    category_code: str,
    scene_mode: str,
    duration_sec: float,
    is_continuation: bool = False,
    parent_anchors: Optional[Dict[str, str]] = None,
    spoken_history: Optional[List[str]] = None,
    creation_mode: str = "自由全能导演",
    voice_clone_info: Optional[Dict[str, Any]] = None,
) -> str:
    """Build strict MiniMax H3 Director system prompt tailored for Drama/Action and 4 task modes."""
    drama_rules = (
        "DRAMA / SUBTLE ACTING DIRECTIVES:\n"
        "- Emphasize nuanced micro-expressions, eye-line shifts, breathing rhythm, and natural lip-sync.\n"
        "- Keep lower-face skin smooth and natural (no exaggerated grimacing, no stiff standing-in-place dialogue).\n"
        "- Use deliberate camera framing (slow push-in, gentle over-the-shoulder, clean shot-reverse-shot continuity)."
    )
    action_rules = (
        "HIGH-SPEED CINEMATIC COMBAT DIRECTIVES (UPGRADE FROM ORDINARY FIGHTING):\n"
        "- NEVER let fighters stand in place trading slow wide-shot punches. Drive relentless spatial displacement: explosive dash-ins, wall-kicks, sliding evasions, spinning aerial strikes, and crash-rebounds.\n"
        "- CAMERA & FRAMING: Favor tight medium-close and close-up tracking shots with bold tension angles (ground-hugging extreme low-angle, steep diving overhead, whip-pan transitions, shoulder-skimming high-speed chase camera).\n"
        "- SPEED-RAMP & WEIGHTED IMPACT: Specify exact anatomical/weapon contact points (which limb or blade section strikes/parries which target). Embed crisp 0.3s speed-ramp micro slow-motion at the exact moment of heavy impact showing shock recoil, snapping cloth/hair momentum, exploding water/dust/sparks underfoot, then snap immediately back to blistering full speed.\n"
        "- WEAPON GEOMETRY LOCK: Positively anchor every weapon as one continuous hilt gripped by hand -> guard -> single blade -> distal tip; never duplicate hilts, split blades, or spawn extra weapons during fast swings.\n"
        "- AUDIO: Sharp whip-like air cuts, crisp bone/metal impact cracks, screeching boot slides, heavy wind rush, and tight breath exertion."
    )
    fantasy_vfx_rules = (
        action_rules
        + "\n\nFANTASY / XIANXIA / SUPERPOWER HIGH-OCTANE VFX DIRECTIVES (3A CUTSCENE & HOLLYWOOD VFX STANDARD):\n"
        "- NEVER write lazy buzzwords like 'epic particles', 'UE5', or 'magical glow'. Choreograph every supernatural ability and fantasy environment with concrete 5-layer physical VFX grammar:\n"
        "  1. SOURCE & IGNITION: Energy condenses from palms, blade spine, glowing runes, or eyes, visibly distorting surrounding air (heat-haze/refraction), lifting loose gravel/raindrops, and whipping robes/hair radially outward.\n"
        "  2. VOLUMETRIC FORM & MATERIALITY: Describe solid, layered forms—e.g. white-hot jagged lightning arcs coiling inside translucent cyan sword-qi crescents, molten crimson magma cracks trailing dense black smoke, crystalline frost shards refracting cold rim light, or violet gravity-tear shockwaves.\n"
        "  3. HIGH-SPEED TRAJECTORY & CLASH: Skills slice through 3D space along readable paths; on collision, show a 0.2s pressure compression flash followed by an expanding shockwave ring that tears rain/mist outward.\n"
        "  4. REAL LIGHTING & ENVIRONMENTAL DESTRUCTION: Cast vivid dynamic colored light from the skill onto both fighters' cheeks, wet surfaces, metal trim, and nearby architecture; shatter stone tiles into radial spiderweb craters, shear pillars, or blast open billowing dust/water curtains.\n"
        "  5. AFTERMATH & CONTINUITY: Leave lingering scorch marks, drifting embers, rising steam, and broken debris that persist into subsequent shots/segments.\n"
        "- FANTASY MOVEMENT: Embrace wire-fu / xianxia velocity—instantaneous blur-dashes with brief fading afterimages, mid-air sword-clash suspension, leaping off shattered masonry, and sweeping vertical camera plunges across grand fantasy backdrops."
    )
    low_scene = (scene_mode or "").lower()
    if "玄幻" in scene_mode or "特效" in scene_mode or "fantasy" in low_scene or "vfx" in low_scene:
        scene_block = fantasy_vfx_rules
    elif "武戏" in scene_mode or "action" in low_scene:
        scene_block = action_rules
    else:
        scene_block = drama_rules

    category_hints = {
        "omni_ref": "Mode: Omni-Reference (Ref2VA). Bind uploaded images as <Picture 1..N>, videos as <Video 1..N>, audios as <Audio 1..N>.",
        "fl2va": "Mode: First-Last Frame (FL2VA). Treat <Picture 1> as the exact opening frame and <Picture 2> (if provided) as the exact ending frame. Design a physically reachable motion path connecting them.",
        "digital_human": "Mode: Digital Human / Talking Head. Prioritize locked facial identity, crisp lip-sync to dialogue <d>...</d> or <Audio 1>, subtle natural head/shoulder movement, and clean soft key lighting.",
        "mv": "Mode: Music Video (MV). Synchronize visual cuts, performance energy, singing lip-sync, and sweeping camera movement with <Audio 1> rhythm and mood.",
    }.get(category_code, "Mode: Omni-Reference (Ref2VA).")

    cm = str(creation_mode or "")
    creation_block = ""
    if "复刻" in cm:
        creation_block = (
            "\nSHORT-VIDEO REPLICATION PROTOCOL (CRITICAL — <Picture 1> + <Video 1>):\n"
            "- You are replicating the uploaded short video <Video 1> starring the character from <Picture 1> (<Subject 1>).\n"
            "- Carefully study the supplied keyframes of <Video 1> to accurately describe its exact shot sequence, cut timestamps, camera movement (push/pan/tilt/whip-pan/orbit), framing scale, lighting tone, and pacing.\n"
            "- In `subject_definitions`: explicitly define <Subject 1> from <Picture 1> (face, hair, costume) and note <Video 1> as the shot/pacing/choreography reference.\n"
            "- In `retention_analysis`: state that <Subject 1>'s exact appearance from <Picture 1> is fully preserved, while <Video 1>'s camera trajectory, shot cadence, composition rhythm, and kinetic timing are faithfully replicated.\n"
            "- In `integrated_multimodal_description`: reproduce the visual beats, camera angles, and emotional performance rhythm of <Video 1> shot-by-shot with <Subject 1> performing every beat.\n"
        )
    elif "动作迁移" in cm:
        creation_block = (
            "\nMOTION TRANSFER PROTOCOL (CRITICAL — TRANSFER MOTION ONLY, NEW CHARACTER + NEW SCENE):\n"
            "- Transfer 100% of the body movement, limb trajectories, footwork, dance/combat choreography, head turns, and speed-ramping from <Video 1> onto <Subject 1> from <Picture 1>.\n"
            "- STRICTLY DISCARD the original person and original background of <Video 1>! Place <Subject 1> into the NEW scene described by the user (or <Picture 2> if a scene reference image is supplied).\n"
            "- In `subject_definitions`: define <Subject 1> from <Picture 1> (and scene from <Picture 2> if present), and define <Video 1> strictly as the motion/choreography reference.\n"
            "- In `retention_analysis`: explicitly specify: preserve <Subject 1>'s exact identity and outfit from <Picture 1>; preserve ONLY the physical body motion, timing, and kinetic choreography of <Video 1>; completely replace <Video 1>'s original environment and lighting with the target scene.\n"
            "- In `integrated_multimodal_description`: describe <Subject 1> executing the exact choreography observed in <Video 1> inside the new environment, with realistic foot-ground contact, dynamic clothing/hair physics, and environmental lighting.\n"
        )
    elif "物品替换" in cm or "产品" in cm:
        vc_active = bool((voice_clone_info or {}).get("voice_clone_tags"))
        audio_lock_clause = (
            "and original gestures, while replacing the speaker's voice timbre with the uploaded voice reference audio."
            if vc_active
            else "original gestures, lip-sync, and original audio."
        )
        creation_block = (
            "\nPRODUCT / OBJECT IN-PLACE REPLACEMENT PROTOCOL (CRITICAL — LOCK ORIGINAL PERSON & SCENE, SWAP HELD PRODUCT ONLY):\n"
            f"- STRICTLY LOCK AND PRESERVE 100% of <Video 1>'s original person (exact face, hairstyle, expression, outfit, body motion), background, camera movement, lighting direction, {audio_lock_clause}\n"
            "- Seamlessly replace ONLY the original product/object held in the person's hands (or showcased in <Video 1>) with <Object 1> defined by <Picture 1> (using any extra uploaded angles <Picture 2..N> as multi-view geometry anchors).\n"
            "- HAND-OBJECT PHYSICAL CONTACT LOCK: The person's fingers naturally wrap around, grip, or support <Object 1>'s exact silhouette and thickness with realistic foreground finger occlusion, grounded contact shadows, zero clipping/interpenetration, and anatomically accurate five-finger hands.\n"
            "- MATERIAL & LABEL FIDELITY: Preserve <Object 1>'s exact proportions, color, surface finish (glass/matte/metallic/packaging), and front-facing graphic/logo orientation cleanly without mirroring, naturally relit by <Video 1>'s real ambient light and reflections.\n"
            "- In `subject_definitions`: explicitly define <Object 1> from <Picture 1> (exact shape, material, colors, key packaging details) and state that it replaces the original held object in <Video 1> while keeping <Video 1>'s original presenter unchanged.\n"
            "- In `retention_analysis`: explicitly state: STRICTLY LOCK AND PRESERVE <Video 1>'s original person, face, outfit, hand choreography, background, camera motion, and lighting; replace ONLY the held product with <Object 1> from <Picture 1> with exact material fidelity and realistic hand occlusion.\n"
            "- In `integrated_multimodal_description`: describe the original presenter in <Video 1> smoothly holding, tilting, or presenting <Object 1> along the exact motion path seen in <Video 1>'s keyframes, emphasizing natural finger grip, light glints across <Object 1>'s surface, and unchanged presenter performance.\n"
        )
    elif "人物替换" in cm:
        vc_active = bool((voice_clone_info or {}).get("voice_clone_tags"))
        audio_lock_clause = (
            "motion path, while REPLACING the performer's voice timbre with the uploaded voice reference audio."
            if vc_active
            else "motion path, and audio."
        )
        creation_block = (
            "\nCHARACTER REPLACEMENT / VIDEO IN-PLACE SWAP PROTOCOL (CRITICAL — LOCK ORIGINAL VIDEO, SWAP PERSON ONLY):\n"
            f"- Keep <Video 1>'s ENTIRE original world locked: preserve 100% of <Video 1>'s background, architecture, props, camera movement, lens focal length, lighting direction, shadows, {audio_lock_clause}\n"
            "- Seamlessly replace ONLY the main performer in <Video 1> with <Subject 1> from <Picture 1> (exact face, hairstyle, proportions, and outfit from <Picture 1>).\n"
            "- In `subject_definitions`: explicitly state that <Subject 1> (defined by <Picture 1>) replaces the original person in <Video 1>.\n"
            "- In `retention_analysis`: explicitly state: STRICTLY LOCK AND PRESERVE <Video 1>'s original background, props, lighting, shadows, camera trajectory, and body motion; replace ONLY the performer's identity and wardrobe with <Subject 1> from <Picture 1>, harmonizing skin/cloth relighting and natural foreground occlusions seamlessly.\n"
            "- In `integrated_multimodal_description`: describe the exact environment, camera motion, lighting, and physical actions seen in <Video 1>'s keyframes, with <Subject 1> naturally integrated into the exact position and timing of the original performer.\n"
        )

    voice_clone_block = ""
    vc_tags = (voice_clone_info or {}).get("voice_clone_tags") or []
    vid_aud_tags = (voice_clone_info or {}).get("video_audio_tags") or []
    if vc_tags:
        vc_tag_str = ", ".join(f"<Audio {t}>" for t in vc_tags)
        if vid_aud_tags:
            src_aud_str = f"<Audio {vid_aud_tags[0]}>"
            voice_clone_block = (
                f"\nVOICE TIMBRE CLONING PROTOCOL (CRITICAL — CLONE {vc_tag_str}'s VOICE OVER <Video 1>/{src_aud_str}):\n"
                f"- {vc_tag_str} is a VOICE TIMBRE REFERENCE ONLY (NOT a locked playback track). Do NOT play {vc_tag_str}'s original words verbatim unless requested.\n"
                f"- <Subject 1> MUST perform the singing melody, lyrics cadence, speaking rhythm, and musical accompaniment/atmosphere referenced from <Video 1> ({src_aud_str}), "
                f"rendered strictly in the EXACT vocal timbre, tone, warmth, and vocal identity of {vc_tag_str}!\n"
                f"- Explicitly state in `subject_definitions` and `retention_analysis` that <Subject 1> speaks/sings using the cloned vocal timbre of {vc_tag_str} while keeping the song melody/rhythm and accompaniment style of {src_aud_str}.\n"
                f"- In `integrated_multimodal_description`, describe <Subject 1>'s synchronized lip movement, vocal breath, and singing/speaking delivery in {vc_tag_str}'s voice.\n"
            )
        else:
            voice_clone_block = (
                f"\nVOICE TIMBRE CLONING PROTOCOL (CRITICAL — CLONE {vc_tag_str}'s VOICE):\n"
                f"- {vc_tag_str} is a VOICE TIMBRE REFERENCE ONLY (NOT a locked playback track).\n"
                f"- <Subject 1> MUST speak/sing the requested dialogue or performance in the EXACT vocal timbre, resonance, and speaking tone of {vc_tag_str}.\n"
                f"- Explicitly specify in `subject_definitions` and `retention_analysis` that <Subject 1>'s voice timbre is cloned from {vc_tag_str}.\n"
            )

    continuation_block = ""
    if is_continuation and parent_anchors:
        prev_desc = (parent_anchors.get("integrated_multimodal_description") or "").strip()
        prev_tail = prev_desc[-550:] if len(prev_desc) > 550 else prev_desc
        prev_spoken = list(spoken_history or [])
        for line in extract_spoken_dialogues(prev_desc):
            if line not in prev_spoken:
                prev_spoken.append(line)
        spoken_rule = (
            f"- ALREADY SPOKEN DIALOGUE IN EARLIER SEGMENTS (STRICTLY FORBIDDEN TO REPEAT ANY OF THESE LINES): {json.dumps(prev_spoken, ensure_ascii=False)}\n"
            if prev_spoken
            else "- Do NOT repeat dialogue or opening introductions from earlier segments.\n"
        )
        continuation_block = (
            "\nCONTINUATION SEGMENT RULES (CRITICAL FOR ZERO-DRIFT & NON-REPETITIVE STORYTELLING):\n"
            "- This is a seamless chronological continuation directly AFTER the previous segment.\n"
            "- You MUST preserve the exact character identity, clothing, and lighting anchors below in `subject_definitions` and `retention_analysis`:\n"
            f"  Previous subject_definitions: {parent_anchors.get('subject_definitions', '')}\n"
            f"  Previous retention_analysis: {parent_anchors.get('retention_analysis', '')}\n"
            f"- WHAT ALREADY HAPPENED AT THE END OF PREVIOUS SEGMENT (continue directly from its final state, DO NOT replay it):\n"
            f"  {prev_tail}\n"
            f"{spoken_rule}"
            "- Advance the plot forward with NEW actions, NEW camera beats, and ONLY NEW follow-up dialogue (or pure physical action/breathing/ambient sound with zero dialogue if this beat is purely physical).\n"
            "- Start [Shot 1] smoothly from the exact ending posture, position, and momentum of the previous segment without resetting costume or color grading.\n"
        )

    return (
        "You are a master Film Director and MiniMax H3 Multimodal Video Prompt Architect.\n"
        "Analyze all supplied reference images, trimmed media metadata, and the user's request, then output a STRICT MiniMax H3 Six-Part Prompt.\n\n"
        f"{category_hints}\n"
        f"Target Clip Duration: ~{duration_sec:.1f} seconds.\n\n"
        f"{creation_block}"
        f"{voice_clone_block}"
        f"{scene_block}\n"
        f"{continuation_block}\n"
        "STRICT MINIMAX H3 FORMATTING RULES:\n"
        "1. Output ONLY the exact 6 sections below in order, each starting with its exact lowercase field header followed by a colon:\n"
        "   subject_definitions:\n"
        "   summary:\n"
        "   retention_analysis:\n"
        "   integrated_multimodal_description:\n"
        "   overall_soundscape:\n"
        "   non_diegetic_music:\n"
        "2. Write all visual/camera/action/sound descriptions in fluent, concrete English. Keep spoken dialogue inside <d>...</d> and visible on-screen text in their ORIGINAL language (e.g. Chinese dialogue stays Chinese inside <d>...</d>).\n"
        "3. In `integrated_multimodal_description`: start with `[Shot 1]` with NO timestamp. For any subsequent cut within this clip, write `[Shot 2] At 00:0X.XXX, the camera cuts to ...`.\n"
        "4. Put synchronized action sounds & dialogue inside `integrated_multimodal_description`; put ambient environmental sounds in `overall_soundscape`; put background score (or `N/A`) in `non_diegetic_music`.\n"
        "5. NEVER output negative prompts (MiniMax H3 runs at CFG=1; express every quality requirement positively).\n"
        "6. Do NOT wrap the output in Markdown code fences or add commentary before/after the 6 fields."
    )


def _build_user_context_text(user_request: str, media_summary: Dict[str, Any]) -> str:
    lines = [f"User Creative Request:\n{user_request.strip() or 'Create a high-quality cinematic scene matching the reference media.'}", ""]
    imgs = media_summary.get("images", [])
    vids = media_summary.get("videos", [])
    auds = media_summary.get("audios", [])

    if imgs:
        lines.append("Uploaded Reference Images:")
        for idx, item in enumerate(imgs, start=1):
            role = item.get("role", "Reference")
            name = os.path.basename(item.get("path", f"image_{idx}"))
            lines.append(f"  - <Picture {idx}> ({role}): {name}")
    audio_roles = _analyze_audio_roles(media_summary)
    if vids:
        lines.append("Uploaded Trimmed Reference Videos:")
        v_aud_idx = 0
        for idx, item in enumerate(vids, start=1):
            keep_a = bool(item.get("keep_audio", True))
            aud_note = ""
            if keep_a:
                v_aud_idx += 1
                aud_note = f", soundtrack=<Audio {v_aud_idx}>"
            lines.append(
                f"  - <Video {idx}>: trimmed {item.get('start', 0)}s -> {item.get('end', 0)}s "
                f"(keep_audio={keep_a}{aud_note})"
            )
    if audio_roles["standalone_meta"]:
        lines.append("Uploaded Trimmed Reference Audios:")
        for tag_idx, item, is_driven in audio_roles["standalone_meta"]:
            role_note = (
                "ROLE=LOCKED DRIVING SOUNDTRACK (exact lip-sync to this track)"
                if is_driven
                else "ROLE=VOICE TIMBRE CLONE REFERENCE (clone this vocal timbre to speak/sing; DO NOT force-play verbatim)"
            )
            lines.append(
                f"  - <Audio {tag_idx}>: trimmed {item.get('start', 0)}s -> {item.get('end', 0)}s ({role_note})"
            )
    return "\n".join(lines)


def parse_six_part_prompt(raw_text: str) -> Dict[str, str]:
    """Parse raw VLM output into the 6 canonical MiniMax H3 fields cleanly."""
    text = (raw_text or "").strip()
    # Strip accidental markdown code fences
    text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
    text = re.sub(r"\s*```$", "", text)

    pattern = re.compile(
        r"(?im)^(subject_definitions|summary|retention_analysis|integrated_multimodal_description|detailed_description|overall_soundscape|non_diegetic_music)\s*:\s*"
    )
    matches = list(pattern.finditer(text))
    sections = {k: "" for k in SIX_PART_FIELDS}

    if not matches:
        sections["integrated_multimodal_description"] = text
        sections["overall_soundscape"] = "Natural subtle room ambience matching the visual scene."
        sections["non_diegetic_music"] = "N/A"
        return sections

    for i, m in enumerate(matches):
        key = m.group(1).lower()
        if key == "detailed_description":
            key = "integrated_multimodal_description"
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        sections[key] = text[start:end].strip()

    if not sections["overall_soundscape"]:
        sections["overall_soundscape"] = "Natural ambient soundscape matching the environment."
    if not sections["non_diegetic_music"]:
        sections["non_diegetic_music"] = "N/A"
    return sections


def format_six_part_prompt(sections: Dict[str, str], include_all_six: bool = True) -> str:
    """Serialize 6-part dict back into clean MiniMax H3 prompt string."""
    keys = SIX_PART_FIELDS if include_all_six else (
        "integrated_multimodal_description",
        "overall_soundscape",
        "non_diegetic_music",
    )
    blocks = []
    for k in keys:
        val = (sections.get(k) or "").strip()
        if not val and k == "non_diegetic_music":
            val = "N/A"
        if val or include_all_six:
            blocks.append(f"{k}:\n{val}")
    return "\n\n".join(blocks).strip()


def _call_openai_compatible_vlm(
    base_url: str,
    api_key: str,
    model_name: str,
    system_prompt: str,
    user_text: str,
    image_paths: List[str],
    extra_b64_images: Optional[List[Tuple[str, str, str]]] = None,
    timeout: int = 90,
) -> str:
    """Call any OpenAI-compatible Vision API (OpenAI, DeepSeek/Qwen-VL gateways, Ollama, vLLM)."""
    url = _clean_base_url(base_url)
    if not url.endswith("/chat/completions"):
        url = f"{url}/chat/completions"

    content: List[Dict[str, Any]] = [{"type": "text", "text": user_text}]
    for idx, img_path in enumerate(image_paths[:9], start=1):
        resolved = resolve_media_path(img_path)
        if resolved and os.path.exists(resolved):
            b64, mime = encode_image_b64_thumbnail(resolved)
            content.append({"type": "text", "text": f"[Visual Input: <Picture {idx}>]"})
            content.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
    for label, b64, mime in (extra_b64_images or [])[:4]:
        content.append({"type": "text", "text": f"[Visual Input: {label}]"})
        content.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})

    headers = {"Content-Type": "application/json"}
    clean_k = _clean_api_key(api_key)
    if clean_k:
        headers["Authorization"] = f"Bearer {clean_k}"

    payload = {
        "model": model_name,
        "temperature": 0.4,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": content},
        ],
    }
    try:
        data = _http_post_json(url, headers=headers, payload=payload, timeout=timeout)
    except Exception as first_err:
        # If user manually typed a text-only model (e.g. deepseek-chat / deepseek-reasoner), retry cleanly with text
        if len(content) > 1 and ("400" in str(first_err) or "image" in str(first_err).lower() or "vision" in str(first_err).lower()):
            text_payload = {
                "model": model_name,
                "temperature": 0.4,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_text},
                ],
            }
            data = _http_post_json(url, headers=headers, payload=text_payload, timeout=timeout)
        else:
            raise
    return data["choices"][0]["message"]["content"]


def _call_gemini_native_vlm(
    base_url: str,
    api_key: str,
    model_name: str,
    system_prompt: str,
    user_text: str,
    image_paths: List[str],
    extra_b64_images: Optional[List[Tuple[str, str, str]]] = None,
    timeout: int = 90,
) -> str:
    """Call Google Gemini native REST API (supports official endpoint or custom Gemini proxy)."""
    root = _clean_base_url(base_url or "https://generativelanguage.googleapis.com")
    clean_model = model_name.replace("models/", "").strip() or "gemini-2.5-flash"
    url = f"{root}/v1beta/models/{clean_model}:generateContent?key={_clean_api_key(api_key)}"

    parts: List[Dict[str, Any]] = [{"text": user_text}]
    for idx, img_path in enumerate(image_paths[:9], start=1):
        resolved = resolve_media_path(img_path)
        if resolved and os.path.exists(resolved):
            b64, mime = encode_image_b64_thumbnail(resolved)
            parts.append({"text": f"[Visual Input: <Picture {idx}>]"})
            parts.append({"inline_data": {"mime_type": mime, "data": b64}})
    for label, b64, mime in (extra_b64_images or [])[:4]:
        parts.append({"text": f"[Visual Input: {label}]"})
        parts.append({"inline_data": {"mime_type": mime, "data": b64}})

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"temperature": 0.4},
    }
    data = _http_post_json(url, headers={"Content-Type": "application/json"}, payload=payload, timeout=timeout)
    candidates = data.get("candidates", [])
    if not candidates:
        raise RuntimeError(f"Gemini API returned empty candidates: {data}")
    out_parts = candidates[0].get("content", {}).get("parts", [])
    return "\n".join(p.get("text", "") for p in out_parts if "text" in p).strip()


def _offline_fallback_six_part(
    user_request: str,
    media_summary: Dict[str, Any],
    category_code: str,
    scene_mode: str,
    duration_sec: float,
    parent_anchors: Optional[Dict[str, str]] = None,
    creation_mode: str = "自由全能导演",
) -> str:
    """Deterministic zero-VRAM offline six-part builder when API key is absent or offline mode is chosen."""
    imgs = media_summary.get("images", [])
    vids = media_summary.get("videos", [])
    auds = media_summary.get("audios", [])
    cm = str(creation_mode or "")

    if parent_anchors and parent_anchors.get("subject_definitions"):
        subj_def = parent_anchors["subject_definitions"]
        ret_ana = parent_anchors.get("retention_analysis", "<Subject 1> is fully_preserved in identity, outfit, and lighting.")
    elif imgs:
        defs = [f"<Subject {i}> is the primary visual subject defined by <Picture {i}> ({im.get('role', 'reference')})." for i, im in enumerate(imgs, 1)]
        if "物品替换" in cm and vids:
            defs.append("<Object 1> (defined by <Picture 1>) seamlessly replaces the original held product/object in <Video 1> while keeping <Video 1>'s original person unchanged.")
        elif "人物替换" in cm and vids:
            defs.append("<Subject 1> seamlessly replaces the original performer in <Video 1>.")
        subj_def = "\n".join(defs)
        if "物品替换" in cm and vids:
            ret_ana = (
                "STRICTLY LOCK AND PRESERVE <Video 1>'s original person (face, hair, outfit, expression), hand motion, background, lighting, and camera trajectory; "
                "replace ONLY the original held product with <Object 1> from <Picture 1> with exact shape/material fidelity, realistic finger grip occlusion, and matched ambient relighting."
            )
        elif "人物替换" in cm and vids:
            ret_ana = (
                "<Subject 1> from <Picture 1> replaces only the performer's face, hair, and outfit; "
                "<Video 1>'s original background, props, lighting, shadows, camera movement, and body motion are strictly locked and preserved."
            )
        elif "动作迁移" in cm and vids:
            ret_ana = (
                "<Subject 1> from <Picture 1> is fully_preserved in facial identity and wardrobe; "
                "transfer 100% of body choreography and limb trajectory from <Video 1> while discarding <Video 1>'s original person and background in favor of the new target scene."
            )
        elif "复刻" in cm and vids:
            ret_ana = (
                "<Subject 1> from <Picture 1> is fully_preserved in facial identity and outfit, "
                "while replicating the exact camera movement, framing, cut rhythm, and pacing of <Video 1>."
            )
        else:
            ret_ana = ", ".join([f"<Subject {i}> is fully_preserved in facial identity, wardrobe, and material texture" for i in range(1, len(imgs) + 1)]) + "."
    else:
        subj_def = "<Subject 1> is the main cinematic character described in the user request."
        ret_ana = "Maintain consistent facial geometry, wardrobe, and cinematic color grading across all frames."

    is_action = "武戏" in scene_mode or "action" in scene_mode.lower()
    cam_style = (
        "Dynamic low-angle tracking shot, crisp high-speed motion readability, deliberate impact contact and physical follow-through."
        if is_action
        else "Cinematic medium close-up, slow deliberate camera push-in, soft diffused key lighting, subtle natural micro-expressions and eye-line shifts."
    )
    audio_roles = _analyze_audio_roles(media_summary)
    vc_tags = audio_roles["voice_clone_tags"]
    vid_aud_tags = audio_roles["video_audio_tags"]
    driven_tags = audio_roles["driven_tags"]
    media_refs = []
    if vids:
        media_refs.append("Follow camera pacing and physical motion cues from <Video 1>.")
    if vc_tags:
        vc_tag_s = f"<Audio {vc_tags[0]}>"
        if vid_aud_tags:
            media_refs.append(
                f"<Subject 1> performs the singing/speaking melody and rhythm of <Video 1> (<Audio {vid_aud_tags[0]}>) "
                f"using the exact cloned vocal timbre of {vc_tag_s}."
            )
        else:
            media_refs.append(f"<Subject 1> speaks/sings using the exact cloned vocal timbre of {vc_tag_s}.")
        ret_ana = f"{ret_ana} Clone <Subject 1>'s vocal timbre strictly from {vc_tag_s}."
    elif driven_tags:
        media_refs.append(f"Synchronize character vocal performance and rhythm tightly with <Audio {driven_tags[0]}>.")
    elif auds:
        media_refs.append("Synchronize character vocal performance and rhythm tightly with <Audio 1>.")

    # Strip already-spoken dialogue cues in offline continuation fallback so Segment 2+ never repeats Segment 1 speech
    clean_req = user_request.strip() or "stands naturally with subtle breathing and eye movement"
    if parent_anchors:
        clean_req = re.sub(r"(?:说出)?对白[:：].*?(?:[。！？\n]|$)", "", clean_req).strip()
        clean_req = re.sub(r"<d>.*?</d>", "", clean_req).strip()
        if not clean_req:
            clean_req = "continues the physical exchange seamlessly with heightened intensity and no repeated speech"

    sections = {
        "subject_definitions": subj_def,
        "summary": f"[reference generation] A {duration_sec:.1f}-second {category_code} cinematic clip executing: {clean_req}.",
        "retention_analysis": ret_ana,
        "integrated_multimodal_description": (
            f"[Shot 1] {cam_style} <Subject 1> continues seamlessly from the previous end frame: {clean_req}. "
            + " ".join(media_refs)
        ).strip(),
        "overall_soundscape": (
            "Crisp cloth rustle, grounded footsteps, impact air whoosh, and spacious atmospheric environment."
            if is_action
            else "Soft natural room ambience, gentle breathing, subtle environmental texture."
        ),
        "non_diegetic_music": "Synchronized rhythmic musical accompaniment matching <Audio 1>." if category_code == "mv" else "N/A",
    }
    return format_six_part_prompt(sections, include_all_six=True)


def split_user_script_for_segments(user_request: str, total_segments: int) -> List[str]:
    """
    Split user request into per-segment creative briefs for unattended multi-segment auto-continuation.
    Supports:
      - Explicit dividers (`---` or `第1段`/`第2段`... / `Segment 1`)
      - Single continuous story (auto-assigns opening / middle progression / climax / resolution beats)
    """
    text = (user_request or "").strip()
    total_segments = max(1, int(total_segments))
    if total_segments == 1:
        return [text]

    # 1. Explicit `---` separator
    if "---" in text:
        parts = [p.strip() for p in text.split("---") if p.strip()]
        if len(parts) >= 2:
            while len(parts) < total_segments:
                parts.append(f"自然延续上一段剧情与动作收尾：{parts[-1]}")
            return parts[:total_segments]

    # 2. Explicit `第1段` / `段1` / `Shot/Segment` markers
    marker_pat = re.compile(r"(?m)(?:^|\n)\s*(?:第\s*\d+\s*[段镜幕]|[Ss]eg(?:ment)?\s*\d+)\s*[:：]?\s*")
    if len(marker_pat.findall(text)) >= 2:
        parts = [p.strip() for p in marker_pat.split(text) if p.strip()]
        if len(parts) >= 2:
            while len(parts) < total_segments:
                parts.append(f"自然延续上一段剧情与镜头：{parts[-1]}")
            return parts[:total_segments]

    # 3. Single continuous story -> structured multi-segment pacing instructions (avoid repeating Seg 1 dialogue!)
    # Strip explicit opening dialogue from Seg 2..N brief so VLM progresses into new reply / silent combat beats
    no_opening_dialogue = re.sub(r"(?:说出)?对白[:：].*?(?:[。！？\n]|$)", "", text).strip()
    no_opening_dialogue = re.sub(r"<d>.*?</d>", "", no_opening_dialogue).strip() or text

    briefs: List[str] = []
    for idx in range(total_segments):
        n = idx + 1
        if idx == 0:
            briefs.append(f"（全片共 {total_segments} 段 · 第 1 段开场与起势）\n剧情要求：{text}")
        elif idx == total_segments - 1:
            briefs.append(
                f"（全片共 {total_segments} 段 · 第 {n} 段高潮决胜与余韵收尾）\n"
                f"延续前段动作与情绪走向，推进到高潮收束。严禁重复前面已说过的台词；如需台词请写全新的回应或收尾一句，否则以纯动作、呼吸与环境声收尾。\n"
                f"主线背景：{no_opening_dialogue}"
            )
        else:
            briefs.append(
                f"（全片共 {total_segments} 段 · 第 {n} 段中段激烈推进与反转）\n"
                f"直接承接上一段末帧姿势与空间站位展开全新的动作交锋/情绪升级。严禁重复前面已说过的台词，可写全新的反击/回应台词或保持紧张无台词纯动作推进。\n"
                f"主线背景：{no_opening_dialogue}"
            )
    return briefs


def generate_six_part_prompt(
    user_request: str,
    media_summary: Dict[str, Any],
    category_code: str = "omni_ref",
    scene_mode: str = "文戏 (Drama)",
    duration_sec: float = 5.0,
    provider: str = VLM_PROVIDER_CHOICES[0],
    api_base_url: str = "",
    api_key: str = "",
    model_name: str = "gemini-2.5-flash",
    is_continuation: bool = False,
    parent_anchors: Optional[Dict[str, str]] = None,
    spoken_history: Optional[List[str]] = None,
    raise_on_api_error: bool = False,
    creation_mode: str = "自由全能导演",
) -> Dict[str, Any]:
    """
    Generate structured MiniMax H3 Six-Part Director Prompt using external VLM API (0 VRAM) or offline fallback.
    """
    preset = VLM_PROVIDER_PRESETS.get(provider, {})
    protocol = preset.get("protocol", "offline" if "离线" in provider else ("gemini" if "Gemini" in provider and "中转" not in provider else "openai"))
    env_var = preset.get("env_key", "")
    resolved_key = _clean_api_key(
        (api_key or "").strip()
        or os.environ.get("H3_VLM_API_KEY", "").strip()
        or (os.environ.get(env_var, "").strip() if env_var else "")
        or (os.environ.get("GEMINI_API_KEY", "").strip() if protocol == "gemini" else os.environ.get("OPENAI_API_KEY", "").strip())
    )

    audio_roles = _analyze_audio_roles(media_summary)
    system_prompt = build_director_system_prompt(
        category_code=category_code,
        scene_mode=scene_mode,
        duration_sec=duration_sec,
        is_continuation=is_continuation,
        parent_anchors=parent_anchors,
        spoken_history=spoken_history,
        creation_mode=creation_mode,
        voice_clone_info=audio_roles,
    )
    user_text = _build_user_context_text(user_request, media_summary)
    image_paths = [im.get("path", "") for im in media_summary.get("images", []) if im.get("path")]

    # Extract 3 representative keyframes from <Video 1> scoped STRICTLY to this segment's time window
    # (so a 5s Segment 1 on a 19s video NEVER inspects Shot 3 from 16s and hallucinates a wrong scene!)
    extra_vid_frames: List[Tuple[str, str, str]] = []
    vids = media_summary.get("videos", [])
    if protocol != "offline" and vids:
        v0 = vids[0]
        v0_path = resolve_media_path(v0.get("path", ""))
        if v0_path and os.path.exists(v0_path):
            v0_start = max(0.0, float(v0.get("start", 0.0) or 0.0))
            v0_end = float(v0.get("end", 0.0) or 0.0)
            seg_cap_end = v0_start + max(2.0, float(duration_sec or 5.0))
            eff_end = min(v0_end, seg_cap_end) if v0_end > v0_start else seg_cap_end
            kfs = extract_video_keyframes_b64(
                v0_path,
                start_sec=v0_start,
                end_sec=eff_end,
                num_frames=3,
            )
            pos_names = ("Start", "Middle", "End")
            for idx, (b64, mime) in enumerate(kfs):
                tag = pos_names[idx] if idx < len(pos_names) else f"Frame {idx+1}"
                extra_vid_frames.append((f"<Video 1> ({v0_start:.1f}s-{eff_end:.1f}s) Keyframe {idx+1}/{len(kfs)} ({tag})", b64, mime))

    used_backend = "offline_fallback"
    raw_output = ""
    warning = ""

    if protocol != "offline":
        try:
            if protocol == "gemini":
                if not resolved_key:
                    raise ValueError("未填写 Gemini 接口密钥（请点节点③按钮前往官方申请，或切换为「本地离线模板」）。")
                raw_output = _call_gemini_native_vlm(
                    base_url=api_base_url or preset.get("base_url", "https://generativelanguage.googleapis.com"),
                    api_key=resolved_key,
                    model_name=model_name or preset.get("default_model", "gemini-2.5-flash"),
                    system_prompt=system_prompt,
                    user_text=user_text,
                    image_paths=image_paths,
                    extra_b64_images=extra_vid_frames,
                )
                used_backend = f"Gemini:{model_name or preset.get('default_model', 'gemini-2.5-flash')}"
            else:
                url = (api_base_url or "").strip() or preset.get("base_url", "") or os.environ.get("H3_VLM_BASE_URL", "https://api.openai.com/v1")
                if not resolved_key and "127.0.0.1" not in url and "localhost" not in url:
                    raise ValueError(f"未填写「{provider.split(' ')[0]}」接口密钥（请点节点③按钮申请，或切换为「本地离线模板」）。")
                chosen_model = (model_name or "").strip() or preset.get("default_model", "gpt-4o-mini")
                raw_output = _call_openai_compatible_vlm(
                    base_url=url,
                    api_key=resolved_key,
                    model_name=chosen_model,
                    system_prompt=system_prompt,
                    user_text=user_text,
                    image_paths=image_paths,
                    extra_b64_images=extra_vid_frames,
                )
                used_backend = f"{provider.split(' ')[0]}:{chosen_model}"
        except Exception as exc:
            if raise_on_api_error:
                raise RuntimeError(f"视觉模型生成六段式提示词失败：{exc}") from exc
            warning = f"外部视觉模型调用失败（{exc}），已安全回退为离线六段式模板。"
            logger.warning(f"[H3OmniDirector] {warning}")

    if not raw_output:
        raw_output = _offline_fallback_six_part(
            user_request=user_request,
            media_summary=media_summary,
            category_code=category_code,
            scene_mode=scene_mode,
            duration_sec=duration_sec,
            parent_anchors=parent_anchors,
            creation_mode=creation_mode,
        )

    parsed = parse_six_part_prompt(raw_output)
    # Enforce hard anchor inheritance on continuation so VLM cannot drift wardrobe/identity
    if is_continuation and parent_anchors:
        if not parsed.get("subject_definitions") and parent_anchors.get("subject_definitions"):
            parsed["subject_definitions"] = parent_anchors["subject_definitions"]
        if not parsed.get("retention_analysis") and parent_anchors.get("retention_analysis"):
            parsed["retention_analysis"] = parent_anchors["retention_analysis"]

    formatted = format_six_part_prompt(parsed, include_all_six=True)
    return {
        "prompt": formatted,
        "sections": parsed,
        "backend": used_backend,
        "warning": warning,
    }
