// Pure geometry and transform math for Formless H3ExactCanvas interactive UI.
// Matches canvas.py (Pillow rotate/crop/pad/multiple/scale) down to the single pixel.

export const ASPECT_PRESETS_LANDSCAPE = [
  { key: "1:1", label: "1:1", w: 1, h: 1 },
  { key: "4:3", label: "4:3", w: 4, h: 3 },
  { key: "3:2", label: "3:2", w: 3, h: 2 },
  { key: "16:9", label: "16:9", w: 16, h: 9 },
  { key: "21:9", label: "21:9", w: 21, h: 9 },
];

export const ASPECT_PRESETS_PORTRAIT = [
  { key: "1:1", label: "1:1", w: 1, h: 1 },
  { key: "3:4", label: "3:4", w: 3, h: 4 },
  { key: "2:3", label: "2:3", w: 2, h: 3 },
  { key: "9:16", label: "9:16", w: 9, h: 16 },
  { key: "9:21", label: "9:21", w: 9, h: 21 },
];

export const ALL_NAMED_RATIOS = [
  { key: "1:1", w: 1, h: 1 },
  { key: "4:3", w: 4, h: 3 },
  { key: "3:4", w: 3, h: 4 },
  { key: "3:2", w: 3, h: 2 },
  { key: "2:3", w: 2, h: 3 },
  { key: "16:9", w: 16, h: 9 },
  { key: "9:16", w: 9, h: 16 },
  { key: "21:9", w: 21, h: 9 },
  { key: "9:21", w: 9, h: 21 },
];

export function normalizeRotation(deg) {
  let angle = ((((Number(deg) || 0) + 180) % 360) + 360) % 360 - 180;
  if (Math.abs(angle) < 0.00005) return 0;
  return Math.round(angle * 10000) / 10000;
}

// Python's round() uses round-half-to-even (banker's rounding).
export function roundHalfToEven(value) {
  const f = Math.floor(value);
  const diff = value - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// Mirrors PIL.Image.rotate(-cwDeg, expand=True) output bounding box exactly.
export function rotatedSize(w, h, rotationDeg) {
  const srcW = Math.max(1, Math.trunc(w || 1));
  const srcH = Math.max(1, Math.trunc(h || 1));
  const cw = normalizeRotation(rotationDeg);
  if (cw === 0) return { rw: srcW, rh: srcH };

  const pilAngle = ((-cw % 360) + 360) % 360;
  if (pilAngle === 0 || pilAngle === 180) return { rw: srcW, rh: srcH };
  if (pilAngle === 90 || pilAngle === 270) return { rw: srcH, rh: srcW };

  const rad = (-pilAngle * Math.PI) / 180;
  const c = Math.round(Math.cos(rad) * 1e15) / 1e15;
  const s = Math.round(Math.sin(rad) * 1e15) / 1e15;
  const centerX = srcW / 2;
  const centerY = srcH / 2;

  const tx = c * -centerX + s * -centerY + centerX;
  const ty = -s * -centerX + c * -centerY + centerY;

  const corners = [
    [0, 0],
    [srcW, 0],
    [srcW, srcH],
    [0, srcH],
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    const nx = c * x + s * y + tx;
    const ny = -s * x + c * y + ty;
    if (nx < minX) minX = nx;
    if (nx > maxX) maxX = nx;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;
  }
  const rw = Math.ceil(maxX) - Math.floor(minX);
  const rh = Math.ceil(maxY) - Math.floor(minY);
  return { rw: Math.max(1, rw), rh: Math.max(1, rh) };
}

// Exact mirror of canvas.py axis(size, before, after, step)
export function axisAlign(size, before, after, step) {
  const s = Math.max(1, Math.trunc(step || 1));
  const length = Math.floor((size + before + after + s - 1) / s) * s;
  const extra = length - size - before - after;
  if (!extra || after > 0) return { before, after: after + extra, trim: 0, length };
  if (before > 0) return { before: before + extra, after, trim: 0, length };
  const kept = Math.floor(size / s) * s;
  if (kept <= 0) return { before, after: after + extra, trim: 0, length };
  return { before: 0, after: 0, trim: Math.floor((size - kept) / 2), length: kept };
}

export function normalizeAspectValue(aspect) {
  if (!aspect || aspect === "自由" || aspect === "free") return "free";
  if (aspect === "原图比例" || aspect === "source") return "source";
  return String(aspect);
}

// Exact mirror of canvas.py prepare() geometry calculation
export function computeGeometry(srcW, srcH, params = {}) {
  const w0 = Math.max(1, Math.trunc(srcW || 512));
  const h0 = Math.max(1, Math.trunc(srcH || 512));
  const angle = normalizeRotation(params.rotation ?? 0);
  const { rw, rh } = rotatedSize(w0, h0, angle);

  let cx = Math.min(Math.max(0, Math.trunc(params.x || 0)), rw - 1);
  let cy = Math.min(Math.max(0, Math.trunc(params.y || 0)), rh - 1);
  const rawW = Math.trunc(params.width || 0);
  const rawH = Math.trunc(params.height || 0);
  let cw = rawW > 0 ? Math.min(Math.max(1, rawW), rw - cx) : rw - cx;
  let ch = rawH > 0 ? Math.min(Math.max(1, rawH), rh - cy) : rh - cy;

  const aspect = normalizeAspectValue(params.aspect);
  if (aspect !== "free") {
    let aw = rw;
    let ah = rh;
    if (aspect !== "source") {
      const parts = aspect.split(":").map((t) => Math.trunc(Number(t)));
      if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
        aw = parts[0];
        ah = parts[1];
      }
    }
    const fh = Math.floor((cw * ah) / aw);
    const fw = Math.floor((ch * aw) / ah);
    if (ch !== fh && cw !== fw) {
      if (cw * ah > ch * aw) cw = Math.max(1, fw);
      else ch = Math.max(1, fh);
    }
  }

  const multiple = Math.max(1, Math.trunc(params.multiple || 1));
  const inLeft = Math.max(0, Math.trunc(params.left || 0));
  const inTop = Math.max(0, Math.trunc(params.top || 0));
  const inRight = Math.max(0, Math.trunc(params.right || 0));
  const inBottom = Math.max(0, Math.trunc(params.bottom || 0));

  const ax = axisAlign(cw, inLeft, inRight, multiple);
  const ay = axisAlign(ch, inTop, inBottom, multiple);
  const pl = ax.before;
  const pr = ax.after;
  const ow = ax.length;
  const pt = ay.before;
  const pb = ay.after;
  const oh = ay.length;

  cw = ow - pl - pr;
  ch = oh - pt - pb;
  cx += ax.trim;
  cy += ay.trim;

  let tw = ow;
  let th = oh;
  const scaleEnabled = Boolean(params.scale);
  if (scaleEnabled) {
    const step = Math.max(1, Math.trunc(params.steps || 32));
    const mp = Number(params.megapixels ?? 16);
    const factor = Math.sqrt(Math.max(1, mp * 1048576) / Math.max(1, ow * oh));
    tw = Math.max(step, roundHalfToEven((ow * factor) / step) * step);
    th = Math.max(step, roundHalfToEven((oh * factor) / step) * step);
  }

  return {
    srcW: w0,
    srcH: h0,
    angle,
    rw,
    rh,
    cx,
    cy,
    cw,
    ch,
    pl,
    pt,
    pr,
    pb,
    ow,
    oh,
    tw,
    th,
    scaled: scaleEnabled && (tw !== ow || th !== oh),
    ratio: ow / Math.max(1, oh),
  };
}

export function formatRatioLabel(ow, oh) {
  const ratio = ow / Math.max(1, oh);
  for (const item of ALL_NAMED_RATIOS) {
    const target = item.w / item.h;
    if (Math.abs(ratio - target) / target < 0.012) {
      return { matched: item.key, text: item.key, ratioText: `${ratio.toFixed(2)}:1` };
    }
  }
  const ratioText =
    ratio >= 1
      ? `${ratio.toFixed(2)}:1`
      : `1:${(1 / Math.max(1e-6, ratio)).toFixed(2)}`;
  return { matched: null, text: `Custom ${ratioText}`, ratioText };
}

export function snapRotation(deg, shiftKey = false) {
  let norm = normalizeRotation(deg);
  if (shiftKey) {
    norm = Math.round(norm / 15) * 15;
    if (norm === -180) norm = 180;
    return normalizeRotation(norm);
  }
  for (const anchor of [-180, -90, 0, 90, 180]) {
    if (Math.abs(norm - anchor) <= 1.5) {
      return anchor === -180 ? 180 : anchor;
    }
  }
  return Math.round(norm * 10) / 10;
}

// Encode crop back to H3ExactCanvas widget values (0 means full remaining span when anchored at 0).
export function encodeCropWidgets(rw, rh, cx, cy, cw, ch) {
  const x = Math.max(0, Math.min(rw - 1, Math.round(cx)));
  const y = Math.max(0, Math.min(rh - 1, Math.round(cy)));
  const w = Math.max(1, Math.min(rw - x, Math.round(cw)));
  const h = Math.max(1, Math.min(rh - y, Math.round(ch)));
  return {
    x,
    y,
    width: x === 0 && w === rw ? 0 : w,
    height: y === 0 && h === rh ? 0 : h,
  };
}

// Apply an aspect ratio preset in either "crop" (裁剪) or "pad" (扩边) mode.
export function fitAspectRatio(rw, rh, currentCrop, targetRatio, mode = "crop") {
  const ratio = Math.max(0.05, Math.min(20, Number(targetRatio) || 1));
  if (mode === "pad") {
    const cx = currentCrop ? currentCrop.cx : 0;
    const cy = currentCrop ? currentCrop.cy : 0;
    const cw = currentCrop ? currentCrop.cw : rw;
    const ch = currentCrop ? currentCrop.ch : rh;
    const curRatio = cw / Math.max(1, ch);
    let left = 0;
    let right = 0;
    let top = 0;
    let bottom = 0;
    if (curRatio < ratio) {
      // Need wider canvas -> add left/right padding
      const targetW = Math.max(cw, Math.round(ch * ratio));
      const extra = targetW - cw;
      left = Math.floor(extra / 2);
      right = extra - left;
    } else if (curRatio > ratio) {
      // Need taller canvas -> add top/bottom padding
      const targetH = Math.max(ch, Math.round(cw / ratio));
      const extra = targetH - ch;
      top = Math.floor(extra / 2);
      bottom = extra - top;
    }
    return {
      ...encodeCropWidgets(rw, rh, cx, cy, cw, ch),
      left,
      top,
      right,
      bottom,
      aspect: "自由",
    };
  }

  // Crop mode: fit largest centered box inside (rw, rh)
  let cw = rw;
  let ch = rh;
  if (rw / rh > ratio) {
    cw = Math.max(1, Math.min(rw, Math.round(rh * ratio)));
  } else {
    ch = Math.max(1, Math.min(rh, Math.round(rw / ratio)));
  }
  const cx = Math.floor((rw - cw) / 2);
  const cy = Math.floor((rh - ch) / 2);
  return {
    ...encodeCropWidgets(rw, rh, cx, cy, cw, ch),
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    aspect: "自由",
  };
}

// Solve dragging a cyan crop handle or moving the crop box inside rotated image space [0..rw, 0..rh].
export function solveCropDrag(startGeo, handle, dx, dy, lockRatio = null) {
  const { rw, rh, cx: sx, cy: sy, cw: sw, ch: sh, pl, pr, pt, pb } = startGeo;
  const minSize = Math.min(16, rw, rh);

  if (handle === "move") {
    const nx = Math.max(0, Math.min(rw - sw, Math.round(sx + dx)));
    const ny = Math.max(0, Math.min(rh - sh, Math.round(sy + dy)));
    return encodeCropWidgets(rw, rh, nx, ny, sw, sh);
  }

  let left = sx;
  let right = sx + sw;
  let top = sy;
  let bottom = sy + sh;

  const hasW = handle.includes("w");
  const hasE = handle.includes("e");
  const hasN = handle.includes("n");
  const hasS = handle.includes("s");

  if (hasW) left = Math.max(0, Math.min(right - minSize, Math.round(sx + dx)));
  if (hasE) right = Math.min(rw, Math.max(left + minSize, Math.round(sx + sw + dx)));
  if (hasN) top = Math.max(0, Math.min(bottom - minSize, Math.round(sy + dy)));
  if (hasS) bottom = Math.min(rh, Math.max(top + minSize, Math.round(sy + sh + dy)));

  if (lockRatio && lockRatio > 0) {
    // Keep total canvas ratio (cw + pl + pr) / (ch + pt + pb) == lockRatio
    const padX = pl + pr;
    const padY = pt + pb;
    const isCorner = (hasW || hasE) && (hasN || hasS);
    const isHorizontal = (hasW || hasE) && !hasN && !hasS;

    if (isHorizontal) {
      let cw = right - left;
      let targetCh = Math.round((cw + padX) / lockRatio - padY);
      const centerY = sy + sh / 2;
      targetCh = Math.max(minSize, Math.min(rh, targetCh));
      // Re-clamp cw if targetCh hit rh or minSize
      const maxCwForCh = Math.round((targetCh + padY) * lockRatio - padX);
      if (maxCwForCh !== cw) {
        cw = Math.max(minSize, Math.min(hasW ? right : rw - left, maxCwForCh));
        if (hasW) left = right - cw;
        else right = left + cw;
        targetCh = Math.max(minSize, Math.min(rh, Math.round((cw + padX) / lockRatio - padY)));
      }
      top = Math.round(centerY - targetCh / 2);
      if (top < 0) top = 0;
      if (top + targetCh > rh) top = rh - targetCh;
      bottom = top + targetCh;
    } else if (!isCorner) {
      // Vertical edge handle (n or s)
      let ch = bottom - top;
      let targetCw = Math.round((ch + padY) * lockRatio - padX);
      const centerX = sx + sw / 2;
      targetCw = Math.max(minSize, Math.min(rw, targetCw));
      const maxChForCw = Math.round((targetCw + padX) / lockRatio - padY);
      if (maxChForCw !== ch) {
        ch = Math.max(minSize, Math.min(hasN ? bottom : rh - top, maxChForCw));
        if (hasN) top = bottom - ch;
        else bottom = top + ch;
        targetCw = Math.max(minSize, Math.min(rw, Math.round((ch + padY) * lockRatio - padX)));
      }
      left = Math.round(centerX - targetCw / 2);
      if (left < 0) left = 0;
      if (left + targetCw > rw) left = rw - targetCw;
      right = left + targetCw;
    } else {
      // Corner handle: anchor the opposite corner
      const anchorX = hasW ? right : left;
      const anchorY = hasN ? bottom : top;
      const maxAvailW = hasW ? anchorX : rw - anchorX;
      const maxAvailH = hasN ? anchorY : rh - anchorY;
      const rawCw = right - left;
      const rawCh = bottom - top;

      // Choose the axis with larger proportional movement
      let cw;
      let ch;
      if (Math.abs(dx) / Math.max(1, sw) >= Math.abs(dy) / Math.max(1, sh)) {
        cw = Math.max(minSize, Math.min(maxAvailW, rawCw));
        ch = Math.round((cw + padX) / lockRatio - padY);
        if (ch > maxAvailH) {
          ch = maxAvailH;
          cw = Math.max(minSize, Math.min(maxAvailW, Math.round((ch + padY) * lockRatio - padX)));
        } else if (ch < minSize) {
          ch = minSize;
          cw = Math.max(minSize, Math.min(maxAvailW, Math.round((ch + padY) * lockRatio - padX)));
        }
      } else {
        ch = Math.max(minSize, Math.min(maxAvailH, rawCh));
        cw = Math.round((ch + padY) * lockRatio - padX);
        if (cw > maxAvailW) {
          cw = maxAvailW;
          ch = Math.max(minSize, Math.min(maxAvailH, Math.round((cw + padX) / lockRatio - padY)));
        } else if (cw < minSize) {
          cw = minSize;
          ch = Math.max(minSize, Math.min(maxAvailH, Math.round((cw + padX) / lockRatio - padY)));
        }
      }
      left = hasW ? anchorX - cw : anchorX;
      right = left + cw;
      top = hasN ? anchorY - ch : anchorY;
      bottom = top + ch;
    }
  }

  return encodeCropWidgets(rw, rh, left, top, right - left, bottom - top);
}

// Solve dragging an orange outpaint/pad handle.
export function solvePadDrag(startGeo, handle, dx, dy, lockRatio = null) {
  const { cw, ch, pl, pt, pr, pb } = startGeo;
  const maxPad = 16384;

  let left = pl;
  let right = pr;
  let top = pt;
  let bottom = pb;

  const hasW = handle.includes("w");
  const hasE = handle.includes("e");
  const hasN = handle.includes("n");
  const hasS = handle.includes("s");

  if (hasW) left = Math.max(0, Math.min(maxPad, Math.round(pl - dx)));
  if (hasE) right = Math.max(0, Math.min(maxPad, Math.round(pr + dx)));
  if (hasN) top = Math.max(0, Math.min(maxPad, Math.round(pt - dy)));
  if (hasS) bottom = Math.max(0, Math.min(maxPad, Math.round(pb + dy)));

  if (lockRatio && lockRatio > 0) {
    const isCorner = (hasW || hasE) && (hasN || hasS);
    const isHorizontal = (hasW || hasE) && !hasN && !hasS;
    if (isHorizontal) {
      const ow = cw + left + right;
      const targetOh = Math.max(ch, Math.round(ow / lockRatio));
      const extraY = targetOh - ch;
      const curY = pt + pb;
      if (curY > 0) {
        top = Math.round((extraY * pt) / curY);
        bottom = extraY - top;
      } else {
        top = Math.floor(extraY / 2);
        bottom = extraY - top;
      }
      // If targetOh got clamped to ch, re-adjust dragged horizontal side
      const neededOw = Math.max(cw, Math.round(targetOh * lockRatio));
      const extraX = Math.max(0, neededOw - cw);
      if (hasW) left = Math.max(0, extraX - right);
      else right = Math.max(0, extraX - left);
    } else if (!isCorner) {
      const oh = ch + top + bottom;
      const targetOw = Math.max(cw, Math.round(oh * lockRatio));
      const extraX = targetOw - cw;
      const curX = pl + pr;
      if (curX > 0) {
        left = Math.round((extraX * pl) / curX);
        right = extraX - left;
      } else {
        left = Math.floor(extraX / 2);
        right = extraX - left;
      }
      const neededOh = Math.max(ch, Math.round(targetOw / lockRatio));
      const extraY = Math.max(0, neededOh - ch);
      if (hasN) top = Math.max(0, extraY - bottom);
      else bottom = Math.max(0, extraY - top);
    } else {
      // Corner pad drag: expand the two dragged sides while keeping lockRatio
      const candOw = cw + left + right;
      const candOh = ch + top + bottom;
      if (candOw / Math.max(1, candOh) >= lockRatio) {
        const targetOh = Math.max(ch, Math.round(candOw / lockRatio));
        const deltaY = Math.max(0, targetOh - ch - (hasN ? pb : pt));
        if (hasN) top = Math.min(maxPad, deltaY);
        else bottom = Math.min(maxPad, deltaY);
      } else {
        const targetOw = Math.max(cw, Math.round(candOh * lockRatio));
        const deltaX = Math.max(0, targetOw - cw - (hasW ? pr : pl));
        if (hasW) left = Math.min(maxPad, deltaX);
        else right = Math.min(maxPad, deltaX);
      }
    }
  }

  return {
    left: Math.max(0, Math.round(left)),
    top: Math.max(0, Math.round(top)),
    right: Math.max(0, Math.round(right)),
    bottom: Math.max(0, Math.round(bottom)),
  };
}

// Move the image to any position inside the outer outpaint frame while keeping outer size fixed.
// If an axis has no padding but is cropped, moves the crop window along that axis instead.
export function solvePadMove(startGeo, dx, dy, shiftKey = false) {
  let moveX = dx;
  let moveY = dy;
  if (shiftKey) {
    if (Math.abs(moveX) >= Math.abs(moveY)) moveY = 0;
    else moveX = 0;
  }

  const { rw, rh, cx, cy, cw, ch, pl, pt, pr, pb } = startGeo;
  const totalX = pl + pr;
  const totalY = pt + pb;
  const patch = {};

  if (totalX > 0) {
    const nextLeft = Math.max(0, Math.min(totalX, Math.round(pl + moveX)));
    patch.left = nextLeft;
    patch.right = totalX - nextLeft;
  } else if (cw < rw) {
    const nx = Math.max(0, Math.min(rw - cw, Math.round(cx + moveX)));
    const encoded = encodeCropWidgets(rw, rh, nx, cy, cw, ch);
    patch.x = encoded.x;
    patch.width = encoded.width;
  }

  if (totalY > 0) {
    const nextTop = Math.max(0, Math.min(totalY, Math.round(pt + moveY)));
    patch.top = nextTop;
    patch.bottom = totalY - nextTop;
  } else if (ch < rh) {
    const ny = Math.max(0, Math.min(rh - ch, Math.round(cy + moveY)));
    const encoded = encodeCropWidgets(rw, rh, cx, ny, cw, ch);
    patch.y = encoded.y;
    patch.height = encoded.height;
  }

  return patch;
}

export function centerAxisHorizontal(geo) {
  const totalPad = geo.pl + geo.pr;
  const left = Math.floor(totalPad / 2);
  const right = totalPad - left;
  const cx = Math.floor((geo.rw - geo.cw) / 2);
  return {
    ...encodeCropWidgets(geo.rw, geo.rh, cx, geo.cy, geo.cw, geo.ch),
    left,
    right,
  };
}

export function centerAxisVertical(geo) {
  const totalPad = geo.pt + geo.pb;
  const top = Math.floor(totalPad / 2);
  const bottom = totalPad - top;
  const cy = Math.floor((geo.rh - geo.ch) / 2);
  return {
    ...encodeCropWidgets(geo.rw, geo.rh, geo.cx, cy, geo.cw, geo.ch),
    top,
    bottom,
  };
}

export function parseImageRef(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  let type = "input";
  let cleaned = raw;
  const typeMatch = cleaned.match(/\s+\[(input|output|temp)\]$/);
  if (typeMatch) {
    type = typeMatch[1];
    cleaned = cleaned.slice(0, typeMatch.index);
  }
  const normalized = cleaned.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash !== -1) {
    return {
      filename: normalized.slice(lastSlash + 1),
      subfolder: normalized.slice(0, lastSlash),
      type,
    };
  }
  return { filename: normalized, subfolder: "", type };
}
