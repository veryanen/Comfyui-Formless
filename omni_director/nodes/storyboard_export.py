"""节点 5：H3 故事板与无缝导出台 — 卡片式分段管理、任意段重拍续接、远景人脸精修、高清超分与无缝音画导出。"""

import json
from typing import Any, Dict

import torch

from ..core.h3_bridge import H3_AUDIO_SR
from ..core.post_refine import UPSCALE_MODES
from ..core.storyboard_store import STORYBOARD


class H3StoryboardExportHub:
    CATEGORY = "Formless Studio/H3 导演工作台"
    RETURN_TYPES = ("IMAGE", "AUDIO", "STRING", "STRING")
    RETURN_NAMES = ("完整无缝视频帧", "完整无缝音轨", "导出文件路径", "故事板状态")
    FUNCTION = "export_storyboard"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "片段状态": ("H3_CLIP_STATE",),
                "自动无缝拼接导出": ("BOOLEAN", {"default": True}),
                "段间淡入淡出帧数": ("INT", {"default": 8, "min": 0, "max": 24}),
                "回混无损驱动原音轨": ("BOOLEAN", {"default": False}),
                "导出文件名前缀": ("STRING", {"default": "H3全能成片"}),
            },
            "optional": {
                "开启远景人脸精修": ("BOOLEAN", {"default": False}),
                "人脸精修强度": ("FLOAT", {"default": 0.75, "min": 0.1, "max": 1.0, "step": 0.05}),
                "成片超分放大": (UPSCALE_MODES, {"default": UPSCALE_MODES[0]}),
            },
        }

    def export_storyboard(
        self,
        片段状态: Dict[str, Any],
        自动无缝拼接导出: bool,
        段间淡入淡出帧数: int,
        回混无损驱动原音轨: bool,
        导出文件名前缀: str,
        开启远景人脸精修: bool = False,
        人脸精修强度: float = 0.75,
        成片超分放大: str = UPSCALE_MODES[0],
    ) -> Dict[str, Any]:
        session_id = 片段状态.get("session_id", "默认项目")
        seg_id = 片段状态.get("segment_id")
        ext_audio = 片段状态.get("driven_audio_path", "") if 回混无损驱动原音轨 else None

        overview = STORYBOARD.get_session_overview(session_id)

        if 自动无缝拼接导出:
            res = STORYBOARD.stitch_and_export_lineage(
                session_id=session_id,
                leaf_seg_id=seg_id,
                crossfade_frames=段间淡入淡出帧数,
                external_audio_path=ext_audio,
                export_filename=f"{导出文件名前缀}_{session_id}_{overview['segment_count']}段.mp4",
                enable_face_fix=开启远景人脸精修,
                face_fix_strength=人脸精修强度,
                upscale_mode=成片超分放大,
            )
        else:
            chain = STORYBOARD.get_lineage(session_id, leaf_seg_id=seg_id)
            last = chain[-1] if chain else None
            last_f, last_a = STORYBOARD.get_segment_tail_media(last, max_pixel_frames=1) if last else (None, None)
            res = {
                "ok": last is not None,
                "output_path": last["clip_path"] if last else "",
                "refine_report": "仅输出当前段",
                "segment_count": len(chain),
                "total_frames": last["num_frames"] if last else 0,
                "total_duration_sec": last["duration_sec"] if last else 0.0,
                "frames": last_f,
                "audio": {"waveform": last_a, "sample_rate": H3_AUDIO_SR} if last_a is not None else None,
            }

        frames_out = res.get("frames")
        if frames_out is None:
            frames_out = torch.zeros((1, 64, 64, 3), dtype=torch.float32)

        audio_out = res.get("audio")
        if audio_out is None:
            audio_out = {"waveform": torch.zeros((1, 2, int(H3_AUDIO_SR * 0.5))), "sample_rate": H3_AUDIO_SR}

        out_path = res.get("output_path", "")
        refine_info = res.get("refine_report", "")
        status_text = (
            f"项目: {session_id} | 已无缝串联 {res.get('segment_count', 0)} 段 | "
            f"总时长: {res.get('total_duration_sec', 0.0)}秒 ({res.get('total_frames', 0)}帧)\n"
            f"画质精修: {refine_info}\n"
            f"导出文件: {out_path}"
        )

        return {
            "ui": {
                "storyboard_overview": [json.dumps(overview, ensure_ascii=False)],
                "export_path": [out_path],
                "refine_report": [refine_info],
            },
            "result": (frames_out, audio_out, out_path, status_text),
        }
