"""ComfyUI PromptServer REST API routes powering interactive frontend widgets for H3 OmniDirector."""

import asyncio
import logging
import os
import uuid
from typing import Any

from .core.hardware import detect_gpu_info, resolve_hardware_profile
from .core.hybrid_loader import CATEGORY_SPECS, list_available_h3_assets
from .core.media_trim import (
    extract_audio_waveform_peaks,
    get_input_media_dir,
    probe_media_duration,
    probe_video_dimensions,
    resolve_media_path,
)
from .core.storyboard_store import STORYBOARD
from .core.singing_cover import detect_cover_engine_status, run_studio_singing_cover
from .core.taeh3_preview import EARLY_STOP
from .core.tela_bridge import detect_tela_environment
from .core.vlm_prompter import VLM_PROVIDER_PRESETS, fetch_available_vlm_models, generate_six_part_prompt

logger = logging.getLogger("H3OmniDirector.Routes")


def register_routes() -> bool:
    """Register /h3_omni/* endpoints on ComfyUI's aiohttp PromptServer."""
    try:
        from aiohttp import web
        from server import PromptServer
    except Exception:
        return False

    server_instance = getattr(PromptServer, "instance", None)
    if server_instance is None:
        return False
    if getattr(server_instance, "_formless_omni_routes_registered", False):
        return True
    server_instance._formless_omni_routes_registered = True
    routes = server_instance.routes

    @routes.get("/h3_omni/assets")
    async def get_assets(request: Any):
        assets = list_available_h3_assets()
        gpu = detect_gpu_info()
        hw = resolve_hardware_profile("Auto (自动检测显卡)")
        return web.json_response(
            {
                "ok": True,
                "assets": assets,
                "gpu": gpu,
                "auto_profile": hw.to_dict(),
                "categories": CATEGORY_SPECS,
                "vlm_presets": VLM_PROVIDER_PRESETS,
                "tela": detect_tela_environment(),
                "cover_engine": detect_cover_engine_status(),
            }
        )

    @routes.post("/h3_omni/upload_media")
    async def upload_media(request: Any):
        reader = await request.multipart()
        media_kind = "image"
        saved_rel = ""
        saved_abs = ""
        orig_name = ""

        media_dir = os.path.join(get_input_media_dir(), "h3_omni_media")
        os.makedirs(media_dir, exist_ok=True)

        async for part in reader:
            if part.name == "kind":
                media_kind = (await part.text()).strip().lower()
            elif part.name == "file":
                orig_name = os.path.basename(part.filename or f"upload_{uuid.uuid4().hex[:6]}")
                safe_name = f"{uuid.uuid4().hex[:6]}_{orig_name}"
                saved_abs = os.path.join(media_dir, safe_name)
                saved_rel = f"h3_omni_media/{safe_name}"
                with open(saved_abs, "wb") as f:
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        f.write(chunk)

        if not saved_abs or not os.path.exists(saved_abs):
            return web.json_response({"ok": False, "error": "未接收到上传文件"}, status=400)

        resp = {
            "ok": True,
            "kind": media_kind,
            "name": orig_name,
            "path": saved_rel,
            "duration": 0.0,
            "width": 0,
            "height": 0,
            "peaks": [],
        }
        if media_kind == "audio":
            wf_info = extract_audio_waveform_peaks(saved_abs, num_bins=120)
            resp["duration"] = wf_info["duration"]
            resp["peaks"] = wf_info["peaks"]
        elif media_kind == "video":
            resp["duration"] = probe_media_duration(saved_abs)
            vw, vh = probe_video_dimensions(saved_abs)
            resp["width"] = vw
            resp["height"] = vh
        elif media_kind == "image":
            try:
                from PIL import Image

                with Image.open(saved_abs) as pim:
                    resp["width"], resp["height"] = pim.size
            except Exception:
                pass
        return web.json_response(resp)

    @routes.get("/h3_omni/media_file")
    async def serve_media_file(request: Any):
        rel_path = request.query.get("path", "")
        abs_path = resolve_media_path(rel_path)
        if not abs_path or not os.path.exists(abs_path):
            return web.Response(status=404, text="File not found")
        # Restrict serving strictly inside ComfyUI input/ directories
        in_root = os.path.abspath(get_input_media_dir())
        real_target = os.path.abspath(abs_path)
        if not real_target.startswith(in_root):
            return web.Response(status=403, text="Forbidden")
        headers = {}
        if request.query.get("download") == "1":
            from urllib.parse import quote

            dl_name = (request.query.get("name") or os.path.basename(real_target)).replace('"', "_")
            headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(dl_name)}"
        return web.FileResponse(real_target, headers=headers)

    @routes.get("/h3_omni/clip_file")
    async def serve_clip_file(request: Any):
        clip_path = request.query.get("path", "")
        if not clip_path or not os.path.exists(clip_path):
            return web.Response(status=404, text="Clip not found")
        from .core.storyboard_store import _get_output_dir

        out_root = os.path.abspath(_get_output_dir())
        real_target = os.path.abspath(clip_path)
        if not real_target.startswith(out_root):
            return web.Response(status=403, text="Forbidden")
        return web.FileResponse(real_target)

    @routes.post("/h3_omni/list_models")
    async def api_list_models(request: Any):
        try:
            body = await request.json()
            res = fetch_available_vlm_models(
                provider=body.get("vlm_provider", ""),
                api_base_url=body.get("api_base_url", ""),
                api_key=body.get("api_key", ""),
            )
            return web.json_response(res)
        except Exception as exc:
            logger.warning(f"[H3OmniDirector] 拉取模型列表失败: {exc}")
            return web.json_response({"ok": False, "models": [], "error": str(exc)})

    @routes.post("/h3_omni/generate_prompt")
    async def api_generate_prompt(request: Any):
        try:
            body = await request.json()
            session_id = body.get("session_id", "default_project")
            inherit = bool(body.get("inherit_continuation_anchor", True))
            cont_ctx = STORYBOARD.get_continuation_context(session_id) if inherit else {"has_parent": False}
            res = generate_six_part_prompt(
                user_request=body.get("user_request", ""),
                media_summary=body.get("manifest", {"images": [], "videos": [], "audios": []}),
                category_code=body.get("category_code", "omni_ref"),
                scene_mode=body.get("scene_mode", "文戏"),
                duration_sec=float(body.get("duration_sec", 5.0)),
                provider=body.get("vlm_provider", "DeepSeek 官方 (deepseek-flash 多模态)"),
                api_base_url=body.get("api_base_url", ""),
                api_key=body.get("api_key", ""),
                model_name=body.get("vlm_model", "gemini-2.5-flash"),
                is_continuation=bool(cont_ctx.get("has_parent")),
                parent_anchors=cont_ctx.get("prompt_sections") if cont_ctx.get("has_parent") else None,
                creation_mode=body.get("creation_mode", "自由全能导演"),
            )
            return web.json_response({"ok": True, **res})
        except Exception as exc:
            logger.exception("[H3OmniDirector] Prompt API error")
            return web.json_response({"ok": False, "error": str(exc)}, status=500)

    @routes.post("/h3_omni/make_cover")
    async def api_make_cover(request: Any):
        import asyncio

        try:
            body = await request.json()
            node_id = str(body.get("node_id", ""))

            def _push_progress(pct: int, msg: str) -> None:
                try:
                    server_instance.send_sync(
                        "h3_omni_cover_progress",
                        {"node_id": node_id, "percent": int(pct), "message": msg},
                    )
                except Exception:
                    pass

            res = await asyncio.to_thread(
                run_studio_singing_cover,
                source_media_path=str(body.get("source_path", "")),
                target_voice_path=str(body.get("voice_path", "")),
                source_start=float(body.get("source_start", 0.0) or 0.0),
                source_end=float(body.get("source_end", 0.0) or 0.0),
                voice_start=float(body.get("voice_start", 0.0) or 0.0),
                voice_end=float(body.get("voice_end", 0.0) or 0.0),
                auto_f0_adjust=bool(body.get("auto_f0_adjust", True)),
                semi_tone_shift=int(body.get("semi_tone_shift", 0) or 0),
                diffusion_steps=int(body.get("diffusion_steps", 30) or 30),
                vocal_gain_db=float(body.get("vocal_gain_db", 0.0) or 0.0),
                progress_cb=_push_progress,
            )
            return web.json_response(res)
        except Exception as exc:
            logger.exception("[H3OmniDirector] Singing cover error")
            return web.json_response({"ok": False, "error": str(exc)}, status=500)

    @routes.post("/h3_omni/early_stop")
    async def api_early_stop(request: Any):
        try:
            body = await request.json()
            reason = body.get("reason", "用户在预览窗点击立即停止以更换需求")
        except Exception:
            reason = "用户手动中断"
        res = EARLY_STOP.request_stop(reason=reason)
        return web.json_response({"ok": True, **res})

    @routes.get("/h3_omni/storyboard/{session_id}")
    async def api_get_storyboard(request: Any):
        sid = request.match_info.get("session_id", "default_project")
        return web.json_response({"ok": True, **STORYBOARD.get_session_overview(sid)})

    @routes.post("/h3_omni/storyboard/action")
    async def api_storyboard_action(request: Any):
        body = await request.json()
        sid = body.get("session_id", "default_project")
        action = body.get("action", "")
        seg_id = body.get("segment_id", "")

        if action == "select":
            ok = STORYBOARD.select_segment(sid, seg_id)
            return web.json_response({"ok": ok, **STORYBOARD.get_session_overview(sid)})
        if action == "delete":
            ok = STORYBOARD.delete_segment(sid, seg_id)
            return web.json_response({"ok": ok, **STORYBOARD.get_session_overview(sid)})
        if action == "reset":
            STORYBOARD.reset_session(sid)
            return web.json_response({"ok": True, **STORYBOARD.get_session_overview(sid)})
        if action == "export":
            try:
                res = await asyncio.to_thread(
                    STORYBOARD.stitch_and_export_lineage,
                    session_id=sid,
                    leaf_seg_id=seg_id or None,
                    crossfade_frames=int(body.get("crossfade_frames", 8)),
                    external_audio_path=body.get("external_audio_path") or None,
                    export_filename=body.get("export_filename", ""),
                    enable_face_fix=bool(body.get("enable_face_fix", False)),
                    face_fix_strength=float(body.get("face_fix_strength", 0.75)),
                    upscale_mode=str(body.get("upscale_mode", "关闭 (原始分辨率)")),
                    return_tensors=False,
                )
                res.pop("frames", None)
                res.pop("audio", None)
                return web.json_response(res)
            except Exception as exc:
                logger.exception("[H3OmniDirector] 导出成片失败")
                try:
                    inst.send_sync("h3_omni_export_progress", {"session_id": sid, "done": True, "ok": False, "error": f"导出失败：{exc}"})
                except Exception:
                    pass
                return web.json_response({"ok": False, "error": f"导出失败：{exc}"}, status=500)
        return web.json_response({"ok": False, "error": f"Unknown action: {action}"}, status=400)

    logger.info("[H3OmniDirector] PromptServer API routes registered under /h3_omni/*")
    return True
