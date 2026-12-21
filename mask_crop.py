"""Mask-guided bbox analysis, directional crop, and seamless color-matched restoration."""
from collections import deque
import math
import numpy as np
from PIL import Image
import torch
import torch.nn.functional as F

try:
    import cv2
except ImportError:
    cv2 = None

try:
    from scipy import ndimage as _ndimage
except ImportError:
    _ndimage = None


def _fill_binary_holes(binary_mask):
    """Fill enclosed holes inside a 2D boolean mask."""
    if _ndimage is not None:
        return _ndimage.binary_fill_holes(binary_mask).astype(np.float32)

    h, w = binary_mask.shape
    visited = np.zeros((h, w), dtype=bool)
    queue = deque()
    for x in range(w):
        if not binary_mask[0, x] and not visited[0, x]:
            visited[0, x] = True
            queue.append((0, x))
        if not binary_mask[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            queue.append((h - 1, x))
    for y in range(h):
        if not binary_mask[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            queue.append((y, 0))
        if not binary_mask[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            queue.append((y, w - 1))
    while queue:
        cy, cx = queue.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and not binary_mask[ny, nx]:
                visited[ny, nx] = True
                queue.append((ny, nx))
    return (~visited).astype(np.float32)


def _floor_multiple(value, multiple):
    if multiple <= 1:
        return int(value)
    return max(multiple, math.floor(value / multiple) * multiple)


def _ceil_multiple(value, multiple):
    if multiple <= 1:
        return int(value)
    return max(multiple, math.ceil(value / multiple) * multiple)


def _dominant_edge_color(pil_img, box, side, sample_width=10):
    """Compute dominant quantized RGB color along the sampled edge of an image."""
    img = pil_img if pil_img.mode == "RGB" else pil_img.convert("RGB")
    w, h = img.size
    left, top, right, bottom = box

    if side == "left" and left < 0:
        sx0, sx1 = 0, min(sample_width, w)
        sy0, sy1 = max(0, top), min(h, bottom)
    elif side == "right" and right > w:
        sx0, sx1 = max(0, w - sample_width), w
        sy0, sy1 = max(0, top), min(h, bottom)
    elif side == "top" and top < 0:
        sx0, sx1 = max(0, left), min(w, right)
        sy0, sy1 = 0, min(sample_width, h)
    elif side == "bottom" and bottom > h:
        sx0, sx1 = max(0, left), min(w, right)
        sy0, sy1 = max(0, h - sample_width), h
    else:
        return (0, 0, 0)

    if sx1 <= sx0 or sy1 <= sy0:
        return (0, 0, 0)

    patch = np.asarray(img.crop((sx0, sy0, sx1, sy1)), dtype=np.uint8)
    if patch.size == 0:
        return (0, 0, 0)

    q = (patch.reshape(-1, 3) // 16) * 16
    packed = (q[:, 0].astype(np.int32) << 16) | (q[:, 1].astype(np.int32) << 8) | q[:, 2].astype(np.int32)
    vals, counts = np.unique(packed, return_counts=True)
    best = int(vals[int(np.argmax(counts))])
    return ((best >> 16) & 255, (best >> 8) & 255, best & 255)


def _crop_with_edge_fill(pil_img, box, orig_w, orig_h, is_mask=False):
    """Crop a PIL image/mask with vectorized dominant edge-color padding for OOB regions."""
    left, top, right, bottom = box
    target_w = max(1, right - left)
    target_h = max(1, bottom - top)

    if is_mask:
        out = Image.new("L", (target_w, target_h), 0)
    else:
        src_rgb = pil_img if pil_img.mode == "RGB" else pil_img.convert("RGB")
        out = Image.new("RGB", (target_w, target_h), (0, 0, 0))
        left_col = _dominant_edge_color(src_rgb, box, "left") if left < 0 else None
        right_col = _dominant_edge_color(src_rgb, box, "right") if right > orig_w else None
        top_col = _dominant_edge_color(src_rgb, box, "top") if top < 0 else None
        bottom_col = _dominant_edge_color(src_rgb, box, "bottom") if bottom > orig_h else None

        if left < 0:
            out.paste(Image.new("RGB", (-left, target_h), left_col), (0, 0))
        if right > orig_w:
            pw = right - orig_w
            out.paste(Image.new("RGB", (pw, target_h), right_col), (target_w - pw, 0))
        if top < 0:
            out.paste(Image.new("RGB", (target_w, -top), top_col), (0, 0))
        if bottom > orig_h:
            ph = bottom - orig_h
            out.paste(Image.new("RGB", (target_w, ph), bottom_col), (0, target_h - ph))
        pil_img = src_rgb

    valid_l = max(0, left)
    valid_t = max(0, top)
    valid_r = min(orig_w, right)
    valid_b = min(orig_h, bottom)
    if valid_r > valid_l and valid_b > valid_t:
        out.paste(pil_img.crop((valid_l, valid_t, valid_r, valid_b)), (valid_l - left, valid_t - top))
    return out


def _resize_float_mask(mask_np, width, height):
    """Resize float32 mask without 8-bit quantization or Lanczos ringing."""
    arr = np.clip(mask_np, 0.0, 1.0).astype(np.float32, copy=False)
    if arr.shape[:2] == (height, width):
        return arr
    if cv2 is not None:
        interp = cv2.INTER_AREA if height <= arr.shape[0] and width <= arr.shape[1] else cv2.INTER_LINEAR
        return np.clip(cv2.resize(arr, (width, height), interpolation=interp), 0.0, 1.0).astype(np.float32, copy=False)
    t = torch.from_numpy(arr)[None, None]
    mode = "area" if height <= arr.shape[0] and width <= arr.shape[1] else "bilinear"
    kwargs = {} if mode == "area" else {"align_corners": False}
    out = F.interpolate(t, size=(height, width), mode=mode, **kwargs)
    return out[0, 0].clamp(0.0, 1.0).numpy()


def _gaussian_blur_2d_float(arr, sigma):
    """Separable float32 Gaussian blur with replicate border."""
    if sigma <= 0:
        return arr
    if cv2 is not None:
        return cv2.GaussianBlur(arr, (0, 0), sigmaX=sigma, sigmaY=sigma, borderType=cv2.BORDER_REPLICATE)
    radius = max(1, int(math.ceil(sigma * 3.0)))
    coords = np.arange(-radius, radius + 1, dtype=np.float32)
    kernel = np.exp(-0.5 * (coords / sigma) ** 2)
    kernel /= kernel.sum()
    return _sep_filter_float(arr, kernel, kernel)


def _sep_filter_float(arr, kx, ky):
    """Separable 2D float32 convolution with replicate border."""
    if cv2 is not None:
        return cv2.sepFilter2D(arr, -1, kx, ky, borderType=cv2.BORDER_REPLICATE)
    t = torch.from_numpy(arr.astype(np.float32, copy=False))[None, None]
    rx = len(kx) // 2
    ry = len(ky) // 2
    if rx > 0:
        wx = torch.from_numpy(kx.astype(np.float32))[None, None, None, :]
        t = F.conv2d(F.pad(t, (rx, rx, 0, 0), mode="replicate"), wx)
    if ry > 0:
        wy = torch.from_numpy(ky.astype(np.float32))[None, None, :, None]
        t = F.conv2d(F.pad(t, (0, 0, ry, ry), mode="replicate"), wy)
    return t[0, 0].numpy()


def _dilate_mask_float(mask_float, expand_px):
    """Elliptical dilation for small radii, exact L2 distance transform for large radii."""
    if expand_px <= 0:
        return mask_float
    if cv2 is not None:
        if expand_px <= 64:
            ksize = max(3, int(expand_px) * 2 + 1)
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
            return cv2.dilate(mask_float, kernel, iterations=1)
        fg = (mask_float > 1e-6).astype(np.uint8)
        dist = cv2.distanceTransform(1 - fg, cv2.DIST_L2, 3)
        out = mask_float.copy()
        out[dist <= float(expand_px)] = 1.0
        return out
    if _ndimage is not None and expand_px > 64:
        dist = _ndimage.distance_transform_edt(mask_float <= 1e-6)
        out = mask_float.copy()
        out[dist <= float(expand_px)] = 1.0
        return out
    # Pure PyTorch fallback via iterative max-pooling
    t = torch.from_numpy(mask_float)[None, None]
    rem = int(expand_px)
    while rem > 0:
        step = min(rem, 16)
        t = F.max_pool2d(F.pad(t, (step, step, step, step), mode="replicate"), 2 * step + 1, stride=1)
        rem -= step
    return t[0, 0].numpy()


def _build_feathered_mask(mask_np, expand_px, feather_px):
    """Float32 expansion and smooth-windowed finite-radius Gaussian feathering."""
    if expand_px == 0 and feather_px == 0:
        return np.clip(mask_np, 0.0, 1.0).astype(np.float32, copy=False)

    if mask_np.ndim == 3:
        mask_np = mask_np[:, :, 0]
    mask_float = np.clip(mask_np, 0.0, 1.0).astype(np.float32, copy=False)

    if expand_px > 0:
        mask_float = _dilate_mask_float(mask_float, expand_px)

    if feather_px > 0:
        feather = float(feather_px)
        orig_h, orig_w = mask_float.shape[:2]
        down = max(1, int(math.ceil(feather / 64.0)))
        work_w = max(1, int(round(orig_w / down)))
        work_h = max(1, int(round(orig_h / down)))
        work = _resize_float_mask(mask_float, work_w, work_h) if down > 1 else mask_float

        kernels = []
        for work_radius in (feather * work_w / orig_w, feather * work_h / orig_h):
            kr = max(1, int(math.ceil(work_radius)))
            coords = np.arange(-kr, kr + 1, dtype=np.float64)
            dist_ratio = np.abs(coords) / (work_radius + 0.5)
            taper = np.clip((dist_ratio - 0.5) * 2.0, 0.0, 1.0)
            smooth = 1.0 - (taper ** 3) * (taper * (taper * 6.0 - 15.0) + 10.0)
            k = np.exp(-0.5 * (coords / work_radius) ** 2) * smooth
            kernels.append((k / k.sum()).astype(np.float64))

        work = _sep_filter_float(work, kernels[0], kernels[1])
        mask_float = _resize_float_mask(work, orig_w, orig_h) if down > 1 else work

    return np.clip(mask_float, 0.0, 1.0).astype(np.float32, copy=False)


def _match_crop_color(cropped, reference, strength):
    """Robust structure-weighted IRLS gain/offset color match against original reference."""
    if strength <= 0:
        return cropped
    h, w = cropped.shape[:2]
    scale = min(1.0, 256.0 / max(h, w))
    work_w = max(1, round(w * scale))
    work_h = max(1, round(h * scale))

    if cv2 is not None:
        src = cv2.resize(cropped, (work_w, work_h), interpolation=cv2.INTER_AREA)
        tgt = cv2.resize(reference, (work_w, work_h), interpolation=cv2.INTER_AREA)
    else:
        src = F.interpolate(torch.from_numpy(cropped).permute(2, 0, 1)[None], size=(work_h, work_w), mode="area")[0].permute(1, 2, 0).numpy()
        tgt = F.interpolate(torch.from_numpy(reference).permute(2, 0, 1)[None], size=(work_h, work_w), mode="area")[0].permute(1, 2, 0).numpy()

    src_gray = (0.299 * src[:, :, 0] + 0.587 * src[:, :, 1] + 0.114 * src[:, :, 2]).astype(np.float32)
    tgt_gray = (0.299 * tgt[:, :, 0] + 0.587 * tgt[:, :, 1] + 0.114 * tgt[:, :, 2]).astype(np.float32)
    src_detail = src_gray - _gaussian_blur_2d_float(src_gray, 1.5)
    tgt_detail = tgt_gray - _gaussian_blur_2d_float(tgt_gray, 1.5)
    struct_w = 1.0 / (1.0 + ((src_detail - tgt_detail) / 0.02) ** 2)

    cand = np.max(np.abs(tgt - src), axis=2) <= (24.0 / 255.0)
    cand &= (np.abs(tgt_gray - src_gray) <= (18.0 / 255.0)) & (struct_w > 0.8)

    if cv2 is not None:
        cand = cv2.erode(cand.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    else:
        t_cand = torch.from_numpy(cand.astype(np.float32))[None, None]
        cand = (F.avg_pool2d(F.pad(t_cand, (1, 1, 1, 1), mode="constant", value=0.0), 3, stride=1)[0, 0].numpy() > 0.999)

    min_samples = max(16, cand.size * 0.05)
    if np.count_nonzero(cand) < min_samples:
        return cropped

    s_pts = src[cand].astype(np.float64)
    t_pts = tgt[cand].astype(np.float64)
    sw = struct_w[cand].astype(np.float64)

    gain = np.ones(3, dtype=np.float64)
    bias = np.median(t_pts - s_pts, axis=0)
    for _ in range(6):
        resid = t_pts - (s_pts * gain + bias)
        center = np.median(resid, axis=0)
        mad = np.maximum(np.median(np.abs(resid - center), axis=0) * 1.4826, 0.004)
        dev = np.max(np.abs(resid - center) / (4.685 * mad), axis=1)
        weights = (np.maximum(1.0 - dev ** 2, 0.0) ** 2) * sw
        w_sum = weights.sum()
        if w_sum < max(16, len(s_pts) * 0.1):
            return cropped
        weights = weights[:, None] / w_sum
        s_mean = (s_pts * weights).sum(axis=0)
        t_mean = (t_pts * weights).sum(axis=0)
        var = ((s_pts - s_mean) ** 2 * weights).sum(axis=0)
        cov = ((s_pts - s_mean) * (t_pts - t_mean) * weights).sum(axis=0)
        gain = np.clip((cov + 1e-4) / (var + 1e-4), 0.9, 1.1)
        bias = np.clip(t_mean - s_mean * gain, -24.0 / 255.0, 24.0 / 255.0)

    stable = (np.max(np.abs(t_pts - (s_pts * gain + bias)), axis=1) < 0.035) & (sw > 0.5)
    if np.count_nonzero(stable) < max(min_samples, len(s_pts) * 0.6):
        return cropped

    blend = min(float(strength), 1.0)
    g32 = (1.0 + (gain - 1.0) * blend).astype(np.float32)
    b32 = (bias * blend).astype(np.float32)
    out = np.empty_like(cropped)
    for y0 in range(0, h, 256):
        out[y0:y0 + 256] = np.clip(cropped[y0:y0 + 256] * g32 + b32, 0.0, 1.0)
    return out


def analyze_mask(mask, expand_top=0, expand_bottom=0, expand_left=0, expand_right=0):
    """Analyze mask bounding box with optional directional percentage expand/shrink."""
    if mask.ndim == 2:
        mask = mask.unsqueeze(0)
    mask_np = mask[0].detach().cpu().float().numpy()
    orig_h, orig_w = mask_np.shape[:2]

    ys, xs = np.where(mask_np >= 0.5)
    if len(xs) == 0 or len(ys) == 0:
        return (mask, int(orig_w), int(orig_h), int(orig_w), int(orig_h), int(orig_w // 2), int(orig_h // 2))

    x_min, x_max = int(np.min(xs)), int(np.max(xs))
    y_min, y_max = int(np.min(ys)), int(np.max(ys))
    orig_mw = x_max - x_min + 1
    orig_mh = y_max - y_min + 1

    if expand_top < 0 or expand_bottom < 0:
        total_v = max(0, -expand_top) + max(0, -expand_bottom)
        max_shrink = orig_mh * 0.9
        if total_v > max_shrink and total_v > 0:
            s = max_shrink / total_v
            top_ext = -int(max(0, -expand_top) * s)
            bot_ext = -int(max(0, -expand_bottom) * s)
        else:
            top_ext, bot_ext = expand_top, expand_bottom
    else:
        top_ext, bot_ext = expand_top, expand_bottom

    if expand_left < 0 or expand_right < 0:
        total_h = max(0, -expand_left) + max(0, -expand_right)
        max_shrink = orig_mw * 0.9
        if total_h > max_shrink and total_h > 0:
            s = max_shrink / total_h
            left_ext = -int(max(0, -expand_left) * s)
            right_ext = -int(max(0, -expand_right) * s)
        else:
            left_ext, right_ext = expand_left, expand_right
    else:
        left_ext, right_ext = expand_left, expand_right

    top_val = int(orig_mh * abs(top_ext) / 100) * (-1 if top_ext < 0 else 1)
    bot_val = int(orig_mh * abs(bot_ext) / 100) * (-1 if bot_ext < 0 else 1)
    left_val = int(orig_mw * abs(left_ext) / 100) * (-1 if left_ext < 0 else 1)
    right_val = int(orig_mw * abs(right_ext) / 100) * (-1 if right_ext < 0 else 1)

    ny0 = max(0, y_min - top_val)
    ny1 = min(orig_h - 1, y_max + bot_val)
    nx0 = max(0, x_min - left_val)
    nx1 = min(orig_w - 1, x_max + right_val)
    if ny0 > ny1:
        ny0, ny1 = y_min, y_max
    if nx0 > nx1:
        nx0, nx1 = x_min, x_max

    new_mask = np.zeros_like(mask_np, dtype=np.float32)
    new_mask[ny0:ny1 + 1, nx0:nx1 + 1] = 1.0
    return (
        torch.from_numpy(new_mask).unsqueeze(0),
        int(orig_w),
        int(orig_h),
        int(nx1 - nx0 + 1),
        int(ny1 - ny0 + 1),
        int((nx0 + nx1) // 2),
        int((ny0 + ny1) // 2),
    )


def crop_by_mask(
    image,
    mask,
    fill_holes=False,
    expand_top=1.4,
    expand_bottom=1.4,
    expand_left=1.4,
    expand_right=1.4,
    size_mode="原像素",
    custom_width=1024,
    custom_height=1024,
    multiple=8,
):
    """Crop image and mask around mask bbox with directional expansion and seam metadata."""
    img = image[:1]
    if mask.ndim == 2:
        mask = mask.unsqueeze(0)
    msk = mask[:1]

    img_np = np.clip(img[0].detach().cpu().float().numpy()[..., :3], 0.0, 1.0)
    msk_np = np.clip(msk[0].detach().cpu().float().numpy(), 0.0, 1.0)
    orig_h, orig_w = img_np.shape[:2]

    if msk_np.shape[:2] != (orig_h, orig_w):
        msk_np = _resize_float_mask(msk_np, orig_w, orig_h)
        msk = torch.from_numpy(msk_np).unsqueeze(0)

    if np.count_nonzero(msk_np >= 1.0 - 1e-6) < 10:
        msk = torch.ones((1, orig_h, orig_w), dtype=torch.float32)
        msk_np = np.ones((orig_h, orig_w), dtype=np.float32)

    filled_np = _fill_binary_holes(msk_np > 0.1) if fill_holes else msk_np.copy()

    ys, xs = np.where(filled_np > 0.1)
    if len(xs) == 0 or len(ys) == 0:
        min_y, max_y, min_x, max_x = 0, orig_h - 1, 0, orig_w - 1
    else:
        min_y, max_y = int(np.min(ys)), int(np.max(ys))
        min_x, max_x = int(np.min(xs)), int(np.max(xs))

    mask_w = max_x - min_x + 1
    mask_h = max_y - min_y + 1
    short_side = min(mask_w, mask_h)

    ext_top = min(int(short_side * max(0.0, float(expand_top) - 1.0)), min_y)
    ext_bottom = min(int(short_side * max(0.0, float(expand_bottom) - 1.0)), orig_h - max_y - 1)
    ext_left = min(int(short_side * max(0.0, float(expand_left) - 1.0)), min_x)
    ext_right = min(int(short_side * max(0.0, float(expand_right) - 1.0)), orig_w - max_x - 1)

    base_top = min_y - ext_top
    base_bottom = max_y + 1 + ext_bottom
    base_left = min_x - ext_left
    base_right = max_x + 1 + ext_right
    base_w = max(1, base_right - base_left)
    base_h = max(1, base_bottom - base_top)
    cx = (base_left + base_right) // 2
    cy = (base_top + base_bottom) // 2

    mode_norm = "原像素1:1" if size_mode == "原像素1：1" else size_mode
    mult = int(multiple)

    if mode_norm == "原像素":
        cw = _ceil_multiple(base_w, mult) if mult > 1 else base_w
        ch = _ceil_multiple(base_h, mult) if mult > 1 else base_h
        final_left = cx - cw // 2
        final_right = final_left + cw
        final_top = cy - ch // 2
        final_bottom = final_top + ch
        target_w, target_h = cw, ch
    elif mode_norm == "原像素1:1":
        side = max(base_w, base_h)
        if mult > 1:
            side = _ceil_multiple(side, mult)
        final_left = cx - side // 2
        final_right = final_left + side
        final_top = cy - side // 2
        final_bottom = final_top + side
        target_w, target_h = side, side
    else:  # 自定义宽高
        cw_in, ch_in = int(custom_width), int(custom_height)
        if (cw_in == 0) != (ch_in == 0):
            long_side = cw_in if cw_in != 0 else ch_in
            if base_w >= base_h:
                target_w = long_side
                target_h = max(1, int(long_side * base_h / base_w))
            else:
                target_h = long_side
                target_w = max(1, int(long_side * base_w / base_h))
        else:
            target_w = max(1, cw_in)
            target_h = max(1, ch_in)
        if mult > 1:
            target_w = _floor_multiple(target_w, mult)
            target_h = _floor_multiple(target_h, mult)

        base_ratio = base_w / base_h
        target_ratio = target_w / target_h
        if base_ratio < target_ratio:
            exp_w = max(1, int(base_h * target_ratio))
            exp_h = base_h
        else:
            exp_w = base_w
            exp_h = max(1, int(base_w / target_ratio))

        final_left = cx - exp_w // 2
        final_right = final_left + exp_w
        final_top = cy - exp_h // 2
        final_bottom = final_top + exp_h

    pil_img = Image.fromarray(np.round(img_np * 255.0).clip(0, 255).astype(np.uint8), mode="RGB")
    pil_msk = Image.fromarray(np.round(filled_np * 255.0).clip(0, 255).astype(np.uint8), mode="L")

    crop_box = (int(final_left), int(final_top), int(final_right), int(final_bottom))
    crop_img = _crop_with_edge_fill(pil_img, crop_box, orig_w, orig_h, is_mask=False)
    crop_msk = _crop_with_edge_fill(pil_msk, crop_box, orig_w, orig_h, is_mask=True)

    unscaled_mask_np = np.asarray(crop_msk, dtype=np.float32) / 255.0
    pad_info = None

    if mode_norm == "自定义宽高":
        cur_w, cur_h = crop_img.size
        s = min(target_w / cur_w, target_h / cur_h)
        sw = max(1, int(cur_w * s))
        sh = max(1, int(cur_h * s))
        crop_img = crop_img.resize((sw, sh), Image.LANCZOS)
        crop_msk = crop_msk.resize((sw, sh), Image.LANCZOS)
        if sw != target_w or sh != target_h:
            out_img = Image.new("RGB", (target_w, target_h), (0, 0, 0))
            out_msk = Image.new("L", (target_w, target_h), 0)
            lx = (target_w - sw) // 2
            ty = (target_h - sh) // 2
            out_img.paste(crop_img, (lx, ty))
            out_msk.paste(crop_msk, (lx, ty))
            crop_img, crop_msk = out_img, out_msk
            pad_info = (lx, ty, sw, sh, target_w, target_h)
    else:
        target_w, target_h = crop_img.size

    out_img_t = torch.from_numpy(np.asarray(crop_img, dtype=np.float32) / 255.0).unsqueeze(0)
    out_msk_t = torch.from_numpy(np.asarray(crop_msk, dtype=np.float32) / 255.0).unsqueeze(0)

    seam = {
        "original_image": img.detach().cpu(),
        "original_mask": msk.detach().cpu(),
        "filled_mask": torch.from_numpy(filled_np).unsqueeze(0),
        "orig_size": (orig_h, orig_w),
        "crop_box": (int(final_top), int(final_bottom), int(final_left), int(final_right)),
        "target_size": (int(target_h), int(target_w)),
        "size_mode": mode_norm,
        "pad_info": pad_info,
        "fill_holes": bool(fill_holes),
        "mask_w": int(mask_w),
        "mask_h": int(mask_h),
        "unscaled_crop_mask": unscaled_mask_np,
    }
    return seam, out_img_t, out_msk_t


def restore_by_seam(
    seam,
    cropped_image,
    expand_percent=5,
    feather_percent=5,
    cropped_mask=None,
    background_image=None,
    color_strength=1.0,
):
    """Restore a processed cropped image back into the full canvas with feathering & color matching."""
    if not isinstance(seam, dict) or "crop_box" not in seam:
        raise ValueError("请连接遮罩裁剪节点输出的接缝数据。")

    orig_h, orig_w = seam["orig_size"]
    crop_top, crop_bottom, crop_left, crop_right = seam["crop_box"]
    target_h, target_w = seam["target_size"]
    size_mode = seam.get("size_mode", "原像素")
    pad_info = seam.get("pad_info", None)
    mask_w = seam.get("mask_w", orig_w)
    mask_h = seam.get("mask_h", orig_h)
    orig_img = seam["original_image"]

    avg_dim = (mask_w + mask_h) / 2.0
    expand_px = max(1, int(avg_dim * expand_percent / 100.0)) if expand_percent > 0 else 0
    feather_px = max(1, int(avg_dim * feather_percent / 100.0)) if feather_percent > 0 else 0

    if background_image is not None:
        bg_np = np.clip(background_image[0].detach().cpu().float().numpy()[..., :3], 0.0, 1.0)
        if bg_np.shape[:2] != (orig_h, orig_w):
            raise ValueError(f"背景图像尺寸({bg_np.shape[1]}x{bg_np.shape[0]})与原图尺寸({orig_w}x{orig_h})不匹配。")
    else:
        bg_np = np.clip(orig_img[0].detach().cpu().float().numpy()[..., :3], 0.0, 1.0)

    crop_np = np.clip(cropped_image[0].detach().cpu().float().numpy()[..., :3], 0.0, 1.0)
    if crop_np.shape[:2] != (target_h, target_w):
        pil_c = Image.fromarray(np.round(crop_np * 255.0).clip(0, 255).astype(np.uint8), mode="RGB")
        crop_np = np.asarray(pil_c.resize((target_w, target_h), Image.LANCZOS), dtype=np.float32) / 255.0

    orig_crop_h = max(1, crop_bottom - crop_top)
    orig_crop_w = max(1, crop_right - crop_left)

    if size_mode == "自定义宽高" and pad_info is not None:
        lx, ty, sw, sh, _, _ = pad_info
        crop_np = crop_np[ty:ty + sh, lx:lx + sw]

    if crop_np.shape[:2] != (orig_crop_h, orig_crop_w):
        pil_c = Image.fromarray(np.round(crop_np * 255.0).clip(0, 255).astype(np.uint8), mode="RGB")
        restored_np = np.asarray(pil_c.resize((orig_crop_w, orig_crop_h), Image.LANCZOS), dtype=np.float32) / 255.0
    else:
        restored_np = crop_np

    # Resolve mask to apply during restoration
    use_custom_mask = False
    if cropped_mask is not None:
        cm = cropped_mask[0].detach().cpu().float().numpy() if cropped_mask.ndim >= 3 else cropped_mask.detach().cpu().float().numpy()
        if cm.size > 0 and (np.sum(cm > 0.1) / cm.size) >= 0.001:
            use_custom_mask = True
            if cm.shape[:2] != (target_h, target_w):
                cm = _resize_float_mask(cm, target_w, target_h)
            if size_mode == "自定义宽高" and pad_info is not None:
                lx, ty, sw, sh, _, _ = pad_info
                cm = cm[ty:ty + sh, lx:lx + sw]
            restore_mask = _resize_float_mask(cm, orig_crop_w, orig_crop_h)

    if not use_custom_mask:
        unscaled = seam.get("unscaled_crop_mask")
        if unscaled is not None:
            restore_mask = _resize_float_mask(unscaled, orig_crop_w, orig_crop_h)
        else:
            raw_m = seam["filled_mask" if seam.get("fill_holes") else "original_mask"][0].detach().cpu().float().numpy()
            mt, mb = max(0, crop_top), min(orig_h, crop_bottom)
            ml, mr = max(0, crop_left), min(orig_w, crop_right)
            sub = raw_m[mt:mb, ml:mr]
            restore_mask = _resize_float_mask(sub, orig_crop_w, orig_crop_h) if sub.size > 0 else np.zeros((orig_crop_h, orig_crop_w), dtype=np.float32)

    # Feather strictly inside valid canvas area so OOB padding never darkens edges
    valid_l = max(0, -crop_left)
    valid_t = max(0, -crop_top)
    valid_r = min(orig_crop_w, orig_w - crop_left)
    valid_b = min(orig_crop_h, orig_h - crop_top)
    feathered = np.zeros_like(restore_mask, dtype=np.float32)

    if valid_r > valid_l and valid_b > valid_t:
        valid_mask = _build_feathered_mask(restore_mask[valid_t:valid_b, valid_l:valid_r], expand_px, feather_px)
        # Smoothly taper internal crop borders to 0; keep canvas-touching edges intact
        if feather_px > 0:
            for axis, fade_low, fade_high in (
                (0, crop_top > 0, crop_bottom < orig_h),
                (1, crop_left > 0, crop_right < orig_w),
            ):
                length = valid_mask.shape[axis]
                pos = np.arange(length, dtype=np.float32)
                wgt = np.ones(length, dtype=np.float32)
                if fade_low:
                    wgt = np.minimum(wgt, pos / float(feather_px))
                if fade_high:
                    wgt = np.minimum(wgt, (length - 1 - pos) / float(feather_px))
                wgt = np.clip(wgt, 0.0, 1.0)
                wgt = (wgt ** 3) * (wgt * (wgt * 6.0 - 15.0) + 10.0)
                valid_mask *= wgt[:, None] if axis == 0 else wgt[None, :]
        feathered[valid_t:valid_b, valid_l:valid_r] = valid_mask

    result = bg_np.copy()
    paste_x = max(0, crop_left)
    paste_y = max(0, crop_top)
    src_x = max(0, -crop_left)
    src_y = max(0, -crop_top)
    src_w = min(orig_crop_w - src_x, orig_w - paste_x)
    src_h = min(orig_crop_h - src_y, orig_h - paste_y)

    if src_w > 0 and src_h > 0:
        dst_roi = result[paste_y:paste_y + src_h, paste_x:paste_x + src_w]
        fg_roi = restored_np[src_y:src_y + src_h, src_x:src_x + src_w]

        if color_strength > 0:
            ref_roi = np.clip(orig_img[0, paste_y:paste_y + src_h, paste_x:paste_x + src_w, :3].detach().cpu().float().numpy(), 0.0, 1.0)
            fg_roi = _match_crop_color(fg_roi, ref_roi, float(color_strength))

        m3 = feathered[src_y:src_y + src_h, src_x:src_x + src_w, None]
        blended = dst_roi * (1.0 - m3) + fg_roi * m3

        # Sub-LSB deterministic IGN dithering in transition zone to eliminate 8-bit banding
        if feather_px > 0:
            xs = np.arange(paste_x, paste_x + src_w, dtype=np.float64)[None, :]
            for y0 in range(0, src_h, 128):
                y1 = min(y0 + 128, src_h)
                cur_m = m3[y0:y1]
                trans = (cur_m > 0.0) & (cur_m < 1.0)
                if not np.any(trans):
                    continue
                ys = np.arange(paste_y + y0, paste_y + y1, dtype=np.float64)[:, None]
                dither = np.mod(52.9829189 * np.mod(xs * 0.06711056 + ys * 0.00583715, 1.0), 1.0)
                cur_b = blended[y0:y1]
                ceil_v = np.maximum(dst_roi[y0:y1], fg_roi[y0:y1])
                np.minimum(cur_b + (dither / 255.0).astype(np.float32)[..., None], ceil_v, out=cur_b, where=trans)

        result[paste_y:paste_y + src_h, paste_x:paste_x + src_w] = blended

    return (torch.from_numpy(np.clip(result, 0.0, 1.0).astype(np.float32)).unsqueeze(0),)


def outpaint_smart_crop(
    image,
    mask,
    max_size=2048,
    min_size=1024,
    context_ratio=0.67,
    multiple=32,
):
    """One-step smart outpaint crop: analyze mask, keep contextual original pixels,
    clamp longest edge to [min_size, max_size] aligned to `multiple`, and emit H3_MASK_SEAM
    directly compatible with H3ExactMaskRestore.
    """
    img = image[:1]
    if mask.ndim == 2:
        mask = mask.unsqueeze(0)
    msk = mask[:1]

    img_np = np.clip(img[0].detach().cpu().float().numpy()[..., :3], 0.0, 1.0)
    msk_np = np.clip(msk[0].detach().cpu().float().numpy(), 0.0, 1.0)
    orig_h, orig_w = img_np.shape[:2]

    if msk_np.shape[:2] != (orig_h, orig_w):
        msk_np = _resize_float_mask(msk_np, orig_w, orig_h)
        msk = torch.from_numpy(msk_np).unsqueeze(0)

    ys, xs = np.where(msk_np >= 0.5)
    if len(xs) < 10 or len(ys) < 10:
        # Fallback: no active outpaint mask -> process full canvas safely
        msk_np = np.ones((orig_h, orig_w), dtype=np.float32)
        msk = torch.ones((1, orig_h, orig_w), dtype=torch.float32)
        min_x, max_x, min_y, max_y = 0, orig_w - 1, 0, orig_h - 1
    else:
        min_x, max_x = int(np.min(xs)), int(np.max(xs))
        min_y, max_y = int(np.min(ys)), int(np.max(ys))

    mask_w = max_x - min_x + 1
    mask_h = max_y - min_y + 1

    # Expand around mask by `context_ratio` of the remaining unmasked span so the model
    # receives rich original photo context without wasting pixels on distant edges.
    ratio = max(0.0, float(context_ratio))
    ext_x = int(round(max(0, orig_w - mask_w) * ratio))
    ext_y = int(round(max(0, orig_h - mask_h) * ratio))

    crop_left = max(0, min_x - ext_x)
    crop_right = min(orig_w, max_x + 1 + ext_x)
    crop_top = max(0, min_y - ext_y)
    crop_bottom = min(orig_h, max_y + 1 + ext_y)

    crop_w = max(1, crop_right - crop_left)
    crop_h = max(1, crop_bottom - crop_top)

    lo = max(64, int(min_size))
    hi = max(lo, int(max_size))
    long_edge = max(crop_w, crop_h)
    target_long = min(max(lo, long_edge), hi)
    scale = target_long / float(long_edge)

    target_w = max(1, int(round(crop_w * scale)))
    target_h = max(1, int(round(crop_h * scale)))

    mult = max(1, int(multiple))
    if mult > 1:
        target_w = max(mult, int(round(target_w / mult)) * mult)
        target_h = max(mult, int(round(target_h / mult)) * mult)

    crop_img_np = img_np[crop_top:crop_bottom, crop_left:crop_right]
    crop_msk_np = msk_np[crop_top:crop_bottom, crop_left:crop_right].copy()

    if (crop_w, crop_h) != (target_w, target_h):
        pil_crop = Image.fromarray(np.round(crop_img_np * 255.0).clip(0, 255).astype(np.uint8), mode="RGB")
        sample_img_np = np.asarray(pil_crop.resize((target_w, target_h), Image.LANCZOS), dtype=np.float32) / 255.0
        sample_msk_np = _resize_float_mask(crop_msk_np, target_w, target_h)
    else:
        sample_img_np = crop_img_np.astype(np.float32, copy=True)
        sample_msk_np = crop_msk_np.astype(np.float32, copy=True)

    seam = {
        "original_image": img.detach().cpu(),
        "original_mask": msk.detach().cpu(),
        "filled_mask": msk.detach().cpu(),
        "orig_size": (orig_h, orig_w),
        "crop_box": (int(crop_top), int(crop_bottom), int(crop_left), int(crop_right)),
        "target_size": (int(target_h), int(target_w)),
        "size_mode": "原像素",
        "pad_info": None,
        "fill_holes": False,
        "mask_w": int(mask_w),
        "mask_h": int(mask_h),
        "unscaled_crop_mask": crop_msk_np,
    }

    out_img_t = torch.from_numpy(sample_img_np).unsqueeze(0)
    out_msk_t = torch.from_numpy(sample_msk_np).unsqueeze(0)
    return seam, out_img_t, out_msk_t
