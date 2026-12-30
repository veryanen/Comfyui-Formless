"""节点 2：H3 全能媒体与参数工作台 — 无需外接连线，节点内直接点击/拖入上传图、视频、音频并可视化裁剪，支持单段与全自动连拍多段。"""

import logging
import math
import os
from typing import Any, Dict, List, Tuple

from ..core.h3_bridge import H3_FPS, align_h3_frame_count, resolve_resolution
from ..core.media_trim import (
    load_image_tensor,
    parse_media_manifest,
    probe_video_dimensions,
    resolve_media_path,
    trim_audio_to_comfy,
    trim_video_to_comfy,
)

logger = logging.getLogger("H3OmniDirector.MediaStudio")

SCENE_MODES = [
    "文戏 · 细腻表演与对白",
    "武戏 · 高速凌厉打斗",
    "玄幻 · 高速高燃特效",
    "自动判断",
]

CREATION_MODES = [
    "自由全能导演",
    "动作迁移 (换角色+新场景)",
    "人物替换 (锁原视频只换人)",
    "物品替换 (锁人锁景只换产品)",
]

ASPECT_RATIOS = [
    "跟随参考视频/图比例 (自动匹配)",
    "16:9 横屏",
    "9:16 竖屏",
    "3:4 竖屏",
    "4:3 横屏",
    "1:1 方形",
    "2.35:1 电影宽银幕",
]

RESOLUTION_TIERS = [
    "0.5 MP (极速试片 · ~540P)",
    "0.6 MP (~576P)",
    "0.75 MP (均衡提速 · ~640P)",
    "0.9 MP (~720P)",
    "1.0 MP (官方原生 768P 推荐)",
    "1.25 MP (高清精渲)",
    "1.5 MP (准 1080P)",
    "1.75 MP (高清 1080P)",
    "2.0 MP (超清 1080P · 24G+)",
]


def compute_auto_segment_plan(
    single_seg_seconds: float,
    target_total_seconds: float,
    overlap_frames: int = 39,
    max_segments: int = 30,
) -> Dict[str, Any]:
    """Compute how many seamlessly overlapped segments are needed to reach target_total_seconds (with exact tail fit)."""
    seg_frames = align_h3_frame_count(min(15.0, max(2.0, float(single_seg_seconds))))
    seg_sec = seg_frames / float(H3_FPS)
    ov_sec = float(overlap_frames) / float(H3_FPS)
    net_gain = max(1.0, seg_sec - ov_sec)

    target = float(target_total_seconds or 0.0)
    if target <= seg_sec + 0.35:
        return {
            "num_segments": 1,
            "single_seg_frames": seg_frames,
            "single_seg_seconds": round(seg_sec, 2),
            "last_seg_frames": seg_frames,
            "last_seg_seconds": round(seg_sec, 2),
            "estimated_total_seconds": round(seg_sec, 2),
            "net_step_seconds": round(net_gain, 2),
        }

    extra = math.ceil((target - seg_sec) / net_gain)
    num_segs = max(1, min(max_segments, 1 + extra))
    prev_total = seg_sec + (num_segs - 2) * net_gain
    rem_needed = max(0.5, target - prev_total)
    min_last_frames = align_h3_frame_count(max(2.5, (overlap_frames + 17) / float(H3_FPS)))
    raw_last_frames = align_h3_frame_count(rem_needed + ov_sec)
    last_seg_frames = max(min_last_frames, min(seg_frames, raw_last_frames))
    last_seg_sec = last_seg_frames / float(H3_FPS)
    est_total = prev_total + max(0.5, last_seg_sec - ov_sec)
    return {
        "num_segments": num_segs,
        "single_seg_frames": seg_frames,
        "single_seg_seconds": round(seg_sec, 2),
        "last_seg_frames": last_seg_frames,
        "last_seg_seconds": round(last_seg_sec, 2),
        "estimated_total_seconds": round(est_total, 2),
        "net_step_seconds": round(net_gain, 2),
    }


class H3OmniMediaSpecStudio:
    """全自包含媒体与参数工作台：左侧零连线，直传参考图/视频/音频并裁剪，支持单段或一键自动连拍多段。"""

    CATEGORY = "Formless Studio/H3 导演工作台"
    RETURN_TYPES = ("H3_MEDIA_SPEC_PIPE", "STRING")
    RETURN_NAMES = ("媒体规格总线", "媒体与规格摘要")
    FUNCTION = "prepare_media_spec"

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "剧情节奏": (SCENE_MODES, {"default": SCENE_MODES[0]}),
                "生成秒数": ("FLOAT", {"default": 5.0, "min": 2.0, "max": 15.0, "step": 0.5}),
                "时长跟随裁剪音频": ("BOOLEAN", {"default": False}),
                "画面比例": (ASPECT_RATIOS, {"default": "16:9 横屏"}),
                "清晰度档位": (RESOLUTION_TIERS, {"default": RESOLUTION_TIERS[0]}),
                "media_manifest_json": (
                    "STRING",
                    {"default": '{"images": [], "videos": [], "audios": []}', "multiline": False},
                ),
            },
            "optional": {
                "目标总时长秒数": (
                    "FLOAT",
                    {"default": 0.0, "min": 0.0, "max": 300.0, "step": 0.1},
                ),
                "创作玩法": (CREATION_MODES, {"default": CREATION_MODES[0]}),
            },
        }

    def prepare_media_spec(
        self,
        剧情节奏: str,
        生成秒数: float,
        时长跟随裁剪音频: bool,
        画面比例: str,
        清晰度档位: str,
        media_manifest_json: str,
        目标总时长秒数: float = 0.0,
        创作玩法: str = CREATION_MODES[0],
    ) -> Tuple[Dict[str, Any], str]:
        manifest = parse_media_manifest(media_manifest_json)

        loaded_images: List[Dict[str, Any]] = []
        for idx, item in enumerate(manifest["images"], start=1):
            p = resolve_media_path(item.get("path", ""))
            if not p or not os.path.exists(p):
                continue
            try:
                tensor, _ = load_image_tensor(p)
                loaded_images.append(
                    {"index": idx, "path": p, "role": item.get("role", "参考图"), "tensor": tensor}
                )
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] 加载图片失败 {p}: {exc}")

        loaded_videos: List[Dict[str, Any]] = []
        for idx, item in enumerate(manifest["videos"], start=1):
            p = resolve_media_path(item.get("path", ""))
            if not p or not os.path.exists(p):
                continue
            try:
                v_trimmed = trim_video_to_comfy(
                    path=p,
                    start_sec=float(item.get("start", 0.0)),
                    end_sec=float(item.get("end", 0.0)),
                    keep_audio=bool(item.get("keep_audio", True)),
                    decode_frames=False,
                )
                v_trimmed.update(
                    {
                        "index": idx,
                        "source_path": p,
                        "start": float(item.get("start", 0.0)),
                        "end": float(item.get("end", 0.0)),
                    }
                )
                loaded_videos.append(v_trimmed)
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] 裁剪视频失败 {p}: {exc}")

        loaded_audios: List[Dict[str, Any]] = []
        voice_clone_audios: List[Dict[str, Any]] = []
        driven_audio_duration = 0.0
        driven_audio_path = ""
        driven_audio_item = None
        for idx, item in enumerate(manifest["audios"], start=1):
            p = resolve_media_path(item.get("path", ""))
            if not p or not os.path.exists(p):
                continue
            try:
                a_trimmed = trim_audio_to_comfy(
                    path=p,
                    start_sec=float(item.get("start", 0.0)),
                    end_sec=float(item.get("end", 0.0)),
                )
                drive_lock = bool(item.get("drive_lock", False))
                a_trimmed.update(
                    {
                        "index": idx,
                        "source_path": p,
                        "start": float(item.get("start", 0.0)),
                        "end": float(item.get("end", 0.0)),
                        "drive_lock": drive_lock,
                    }
                )
                loaded_audios.append(a_trimmed)
                if drive_lock:
                    driven_audio_duration = a_trimmed["duration"]
                    driven_audio_path = a_trimmed["trimmed_path"]
                    driven_audio_item = a_trimmed
                else:
                    voice_clone_audios.append(a_trimmed)
            except Exception as exc:
                logger.warning(f"[H3OmniDirector] 裁剪音频失败 {p}: {exc}")

        # 若已存在「🔒 锁定驱动音轨」（如专业翻唱成品），驱动音轨拥有最高优先级，不再同时触发 H3 一步声线克隆
        if driven_audio_item is not None:
            voice_clone_audios = []

        # 单段时长（受 H3 原生 15 秒上限约束）与自动连拍目标总时长
        # 开启「时长跟随视频/音频」时，优先跟随锁定驱动音轨，其次跟随参考视频 1 的裁剪时长，直接精准对齐（不再被残留滑块值撑长）
        single_seconds = float(生成秒数)
        effective_total_seconds = float(目标总时长秒数 or 0.0)
        ref_video_duration = float(loaded_videos[0].get("duration", 0.0) or 0.0) if loaded_videos else 0.0
        follow_duration = driven_audio_duration if driven_audio_duration > 0.5 else ref_video_duration
        if 时长跟随裁剪音频 and follow_duration > 0.5:
            effective_total_seconds = follow_duration
            # 仅在参考时长比用户设定的「单段生成秒数」更短时收短单段，绝不擅自把短单段撑大到 10 秒导致 16G 显存爆内存卡死
            if follow_duration < single_seconds:
                single_seconds = max(2.0, follow_duration)

        plan = compute_auto_segment_plan(single_seconds, effective_total_seconds)
        aligned_frames = plan["single_seg_frames"]
        aligned_seconds = plan["single_seg_seconds"]

        # 若选择「跟随参考视频/图比例」，优先读取视频 1 的真实显示宽高，其次读取参考图 1 的宽高
        ref_size = None
        if loaded_videos:
            v0 = loaded_videos[0]
            if v0.get("frames") is not None and getattr(v0["frames"], "ndim", 0) == 4:
                ref_size = (int(v0["frames"].shape[2]), int(v0["frames"].shape[1]))
            else:
                pw, ph = probe_video_dimensions(v0.get("trimmed_path") or v0.get("source_path") or "")
                if pw > 0 and ph > 0:
                    ref_size = (pw, ph)
        elif loaded_images:
            im0 = loaded_images[0]
            if im0.get("tensor") is not None and getattr(im0["tensor"], "ndim", 0) == 4:
                ref_size = (int(im0["tensor"].shape[2]), int(im0["tensor"].shape[1]))

        width, height = resolve_resolution(画面比例, 清晰度档位, ref_size=ref_size)

        pipe = {
            "scene_mode": 剧情节奏,
            "creation_mode": 创作玩法,
            "requested_seconds": single_seconds,
            "target_total_seconds": effective_total_seconds,
            "auto_segment_plan": plan,
            "aligned_frames": aligned_frames,
            "aligned_seconds": aligned_seconds,
            "fps": H3_FPS,
            "width": width,
            "height": height,
            "aspect_ratio": 画面比例,
            "resolution_tier": 清晰度档位,
            "images": loaded_images,
            "videos": loaded_videos,
            "audios": loaded_audios,
            "voice_clone_audios": voice_clone_audios,
            "driven_audio_path": driven_audio_path,
            "driven_audio": driven_audio_item,
            "manifest": manifest,
        }

        batch_note = (
            f"自动连拍 {plan['num_segments']} 段（约 {plan['estimated_total_seconds']}秒）"
            if plan["num_segments"] > 1
            else f"单段 {aligned_seconds}秒 ({aligned_frames}帧)"
        )
        vc_note = f"（含声线克隆参考 {len(voice_clone_audios)} 段）" if voice_clone_audios else ""
        summary = (
            f"玩法: {创作玩法.split(' ')[0]} | 节奏: {剧情节奏.split(' ')[0]} | 分辨率: {width}×{height} ({画面比例}) | {batch_note}\n"
            f"已上传素材: 参考图 {len(loaded_images)} 张 · 视频 {len(loaded_videos)} 段 · 音频 {len(loaded_audios)} 段{vc_note}"
        )
        return (pipe, summary)
