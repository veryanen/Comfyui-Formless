"""Lightweight GPU-friendly preview generator for Formless cross-fade image comparison."""
import os
import random
import numpy as np
from PIL import Image

try:
    import folder_paths
except Exception:
    folder_paths = None

COMPARE_PREVIEW_MAX_DIM = 2560


def _tensor_to_pil(tensor):
    arr = tensor.detach().cpu().float().numpy()
    arr = np.clip(arr * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    if arr.ndim == 2:
        return Image.fromarray(arr, mode="L").convert("RGB")
    if arr.shape[-1] == 4:
        if int(arr[:, :, 3].min()) >= 255:
            return Image.fromarray(arr[:, :, :3], mode="RGB")
        return Image.fromarray(arr, mode="RGBA")
    return Image.fromarray(arr[:, :, :3], mode="RGB")


def _save_compare_temp(tensor, slot):
    pil_img = _tensor_to_pil(tensor)
    orig_w, orig_h = pil_img.size

    preview = pil_img
    max_dim = max(orig_w, orig_h)
    if max_dim > COMPARE_PREVIEW_MAX_DIM:
        scale = COMPARE_PREVIEW_MAX_DIM / float(max_dim)
        preview = pil_img.resize(
            (max(1, round(orig_w * scale)), max(1, round(orig_h * scale))),
            Image.LANCZOS,
        )

    temp_dir = folder_paths.get_temp_directory() if folder_paths else os.path.abspath("temp")
    os.makedirs(temp_dir, exist_ok=True)
    rand = "".join(random.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(8))
    filename = f"formless_cmp_{slot}_{rand}.webp"
    full_path = os.path.join(temp_dir, filename)
    try:
        preview.save(full_path, format="WEBP", quality=92, method=2)
    except Exception:
        filename = f"formless_cmp_{slot}_{rand}.png"
        full_path = os.path.join(temp_dir, filename)
        preview.save(full_path, format="PNG", compress_level=1)

    return {
        "slot": slot,
        "filename": filename,
        "subfolder": "",
        "type": "temp",
        "width": orig_w,
        "height": orig_h,
    }


def prepare_compare_previews(image_a, image_b=None):
    """Save lightweight temp previews for A/B cross-fade comparison without stalling large images."""
    items = []
    if image_a is not None and len(image_a) > 0:
        items.append(_save_compare_temp(image_a[0], "A"))
        if image_b is not None and len(image_b) > 0:
            items.append(_save_compare_temp(image_b[0], "B"))
        elif len(image_a) > 1:
            items.append(_save_compare_temp(image_a[1], "B"))
    elif image_b is not None and len(image_b) > 0:
        items.append(_save_compare_temp(image_b[0], "A"))

    passthrough = image_a if image_a is not None else image_b
    return {
        "ui": {"compare_images": items},
        "result": (passthrough,),
    }
