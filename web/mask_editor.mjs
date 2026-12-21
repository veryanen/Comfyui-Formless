import { api } from "../../scripts/api.js";
import { parseImageRef } from "./canvas_editor_logic.mjs";

const SVG_UNDO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;
const SVG_REDO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/></svg>`;

const MASK_SWATCHES = [
  { key: "green", label: "绿色", hex: "#22c55e", rgba: [34, 197, 94], displayAlpha: 0.48 },
  { key: "white", label: "白色", hex: "#e5e7eb", rgba: [235, 238, 242], displayAlpha: 0.56 },
  { key: "black", label: "黑色", hex: "#111111", rgba: [15, 15, 18], displayAlpha: 0.62 },
];

function injectMaskEditorStyles() {
  const prev = document.getElementById("formless-mask-editor-styles");
  if (prev) prev.remove();
  const style = document.createElement("style");
  style.id = "formless-mask-editor-styles";
  style.textContent = `
    .flm-backdrop {
      position: fixed;
      inset: 0;
      z-index: 100001;
      background: #141518;
      color: var(--input-text, #e2e2e2);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px;
      user-select: none;
      -webkit-user-select: none;
      overflow: hidden;
    }
    .flm-backdrop * {
      box-sizing: border-box;
    }
    .flm-canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
      touch-action: none;
      z-index: 1;
    }

    /* Unified Floating Vertical Dock (always stays above zoomed image) */
    .flm-dock {
      position: fixed;
      z-index: 20;
      width: 192px;
      background: rgba(28, 29, 34, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.11);
      border-radius: 12px;
      padding: 10px;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .flm-dock-grip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 2px 4px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      cursor: grab;
      color: #9397a0;
      font-size: 11px;
      font-weight: 600;
    }
    .flm-dock-grip:active {
      cursor: grabbing;
    }
    .flm-dock-dots {
      display: inline-flex;
      gap: 3px;
      opacity: 0.55;
    }
    .flm-dock-dots span {
      width: 3px;
      height: 3px;
      border-radius: 50%;
      background: #c8cbd2;
    }
    .flm-divider {
      height: 1px;
      background: rgba(255, 255, 255, 0.07);
      margin: 0;
    }
    .flm-seg-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      background: var(--comfy-input-bg, #191a1e);
      border: 1px solid var(--border-color, #363840);
      border-radius: 8px;
      padding: 2px;
      gap: 2px;
    }
    .flm-seg-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      background: var(--comfy-input-bg, #191a1e);
      border: 1px solid var(--border-color, #363840);
      border-radius: 8px;
      padding: 2px;
      gap: 2px;
    }
    .flm-seg-btn {
      border: none;
      background: transparent;
      color: var(--descrip-text, #9fa3ac);
      font-size: 12px;
      font-weight: 500;
      padding: 5px 4px;
      border-radius: 6px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .flm-seg-btn:hover {
      color: #ffffff;
    }
    .flm-seg-btn.is-active {
      background: var(--p-primary-color, #0b8ce9);
      color: #ffffff;
      font-weight: 600;
    }
    .flm-swatch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 0 2px;
    }
    .flm-swatches {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .flm-swatch {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1.5px solid rgba(255, 255, 255, 0.28);
      cursor: pointer;
      padding: 0;
      transition: transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease;
    }
    .flm-swatch:hover {
      transform: scale(1.1);
    }
    .flm-swatch.is-active {
      border-color: #ffffff;
      box-shadow: 0 0 0 2px rgba(11, 140, 233, 0.8);
      transform: scale(1.08);
    }
    .flm-size-label {
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: #d8dae0;
      font-weight: 600;
    }
    .flm-hint {
      color: #7d818b;
      font-size: 10.5px;
      text-align: center;
      line-height: 1.3;
    }
    .flm-switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 0 2px;
      color: #ced1d8;
      font-size: 12px;
      cursor: pointer;
    }
    .flm-switch {
      position: relative;
      width: 36px;
      height: 20px;
      border-radius: 999px;
      background: #363840;
      border: 1px solid #494c56;
      transition: background 0.15s ease, border-color 0.15s ease;
      flex-shrink: 0;
    }
    .flm-switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: #ffffff;
      transition: transform 0.15s ease;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
    }
    .flm-switch.is-on {
      background: var(--p-primary-color, #0b8ce9);
      border-color: var(--p-primary-color, #0b8ce9);
    }
    .flm-switch.is-on::after {
      transform: translateX(16px);
    }
    .flm-opacity-row {
      display: none;
      flex-direction: column;
      gap: 3px;
      padding: 2px 2px 0;
    }
    .flm-opacity-row.is-visible {
      display: flex;
    }
    .flm-opacity-head {
      display: flex;
      justify-content: space-between;
      color: #9da1a9;
      font-size: 11px;
    }
    .flm-range {
      width: 100%;
      accent-color: var(--p-primary-color, #0b8ce9);
      cursor: pointer;
    }
    .flm-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    .flm-btn {
      height: 28px;
      padding: 0 8px;
      border-radius: 7px;
      border: 1px solid var(--border-color, #3e4047);
      background: #232429;
      color: #d8dae0;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
    }
    .flm-btn:hover:not(:disabled) {
      background: #2e3037;
      border-color: #555863;
      color: #ffffff;
    }
    .flm-btn:disabled {
      opacity: 0.35;
      cursor: default;
    }
    .flm-btn svg {
      width: 13px;
      height: 13px;
      display: block;
      flex-shrink: 0;
    }
    .flm-btn.is-primary {
      height: 31px;
      width: 100%;
      background: var(--p-primary-color, #0b8ce9);
      border-color: var(--p-primary-color, #0b8ce9);
      color: #ffffff;
      font-weight: 600;
    }
    .flm-btn.is-primary:hover:not(:disabled) {
      filter: brightness(1.1);
    }
    .flm-btn.is-primary:disabled {
      opacity: 0.6;
      cursor: wait;
    }
  `;
  document.head.appendChild(style);
}

// Fast 4-neighbor border flood-fill to close any enclosed interior holes inside the painted mask.
export function fillMaskHoles(maskCanvas) {
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const ctx = maskCanvas.getContext("2d", { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (idx) => {
    if (!visited[idx] && data[idx * 4 + 3] < 128) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x);
    trySeed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(y * w);
    trySeed(y * w + (w - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) trySeed(idx - 1);
    if (x + 1 < w) trySeed(idx + 1);
    if (y > 0) trySeed(idx - w);
    if (y + 1 < h) trySeed(idx + w);
  }

  let changed = false;
  for (let i = 0; i < total; i++) {
    if (!visited[i] && data[i * 4 + 3] < 255) {
      const o = i * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = 255;
      changed = true;
    }
  }

  if (changed) {
    ctx.putImageData(imgData, 0, 0);
  }
  return changed;
}

function loadImageUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("无法加载图片"));
    img.src = url;
  });
}

export class FormlessMaskEditor {
  constructor({ imageValue, loadedRgbaImage, onSaved, onClose }) {
    this.imageValue = imageValue;
    this.loadedRgbaImage = loadedRgbaImage;
    this.onSaved = onSaved;
    this.onClose = onClose;

    this.tool = "brush"; // "brush" | "erase" | "rect"
    this.mode = "mask"; // "mask" | "overlay"
    this.autoFillHoles = true;
    this.swatch = MASK_SWATCHES[0];
    this.overlayOpacity = 0.48;
    this.brushSize = 58;

    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.spaceDown = false;
    this.dockCustomPos = null; // { left, top } if user dragged dock

    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 30;

    this.baseRgbImg = null;
    this.w = 512;
    this.h = 512;
    this.maskCanvas = null;
    this.maskCtx = null;
    this.tintCanvas = null;
    this.tintCtx = null;
    this.tintDirty = true;

    this.pointer = { x: -999, y: -999, inside: false };
    this.drag = null;
    this.rectPreview = null;
    this.resizeHud = null;
    this.destroyed = false;

    injectMaskEditorStyles();
    this._buildUI();
    this._initImages();
  }

  async _initImages() {
    const ref = parseImageRef(this.imageValue);
    let rgbaImg = this.loadedRgbaImage;
    let rgbImg = null;

    if (ref?.filename) {
      const baseParams = new URLSearchParams({
        filename: ref.filename,
        type: ref.type,
        subfolder: ref.subfolder,
        t: String(Date.now()),
      });
      const rgbParams = new URLSearchParams(baseParams);
      rgbParams.set("channel", "rgb");
      try {
        rgbImg = await loadImageUrl(api.apiURL(`/view?${rgbParams.toString()}`));
      } catch {
        rgbImg = rgbaImg;
      }
      if (!rgbaImg) {
        try {
          rgbaImg = await loadImageUrl(api.apiURL(`/view?${baseParams.toString()}`));
        } catch {
          rgbaImg = rgbImg;
        }
      }
    }

    if (this.destroyed) return;
    if (!rgbImg && !rgbaImg) {
      this.close();
      return;
    }

    this.baseRgbImg = rgbImg || rgbaImg;
    this.w = this.baseRgbImg.naturalWidth || 512;
    this.h = this.baseRgbImg.naturalHeight || 512;
    this.brushSize = Math.max(8, Math.min(260, Math.round(Math.min(this.w, this.h) * 0.08)));
    this.sizeLabel.textContent = `${this.brushSize}px`;

    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = this.w;
    this.maskCanvas.height = this.h;
    this.maskCtx = this.maskCanvas.getContext("2d", { willReadFrequently: true });

    if (rgbaImg) {
      const tmp = document.createElement("canvas");
      tmp.width = this.w;
      tmp.height = this.h;
      const tctx = tmp.getContext("2d", { willReadFrequently: true });
      tctx.drawImage(rgbaImg, 0, 0, this.w, this.h);
      const src = tctx.getImageData(0, 0, this.w, this.h).data;
      const dstImg = this.maskCtx.createImageData(this.w, this.h);
      const dst = dstImg.data;
      let hasMask = false;
      for (let i = 0; i < src.length; i += 4) {
        const m = 255 - src[i + 3];
        if (m > 0) hasMask = true;
        dst[i] = 255;
        dst[i + 1] = 255;
        dst[i + 2] = 255;
        dst[i + 3] = m;
      }
      if (hasMask) {
        this.maskCtx.putImageData(dstImg, 0, 0);
      }
    }

    this.tintCanvas = document.createElement("canvas");
    this.tintCanvas.width = this.w;
    this.tintCanvas.height = this.h;
    this.tintCtx = this.tintCanvas.getContext("2d");
    this.tintDirty = true;

    this._syncHistoryButtons();
    this._positionDock();
    this.render();
  }

  _positionDock() {
    if (!this.dock) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dockW = this.dock.offsetWidth || 192;
    const dockH = this.dock.offsetHeight || 340;

    if (this.dockCustomPos) {
      const left = Math.max(12, Math.min(vw - dockW - 12, this.dockCustomPos.left));
      const top = Math.max(12, Math.min(vh - dockH - 12, this.dockCustomPos.top));
      this.dock.style.left = `${Math.round(left)}px`;
      this.dock.style.top = `${Math.round(top)}px`;
      return;
    }

    // Place cleanly right beside the left edge of the default-fitted image (red-box position)
    const base = this._computeBaseRect();
    const idealLeft = Math.max(16, base.ox - dockW - 22);
    const idealTop = Math.max(16, Math.round((vh - dockH) / 2));
    this.dock.style.left = `${Math.round(idealLeft)}px`;
    this.dock.style.top = `${Math.round(idealTop)}px`;
  }

  _buildUI() {
    const backdrop = document.createElement("div");
    backdrop.className = "flm-backdrop";
    this.backdrop = backdrop;

    const canvas = document.createElement("canvas");
    canvas.className = "flm-canvas";
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    backdrop.appendChild(canvas);

    // --- Unified Floating Vertical Dock ---
    const dock = document.createElement("div");
    dock.className = "flm-dock";
    this.dock = dock;

    // Draggable header grip
    const grip = document.createElement("div");
    grip.className = "flm-dock-grip";
    grip.title = "拖动可移动工具栏，双击恢复默认位置";
    grip.innerHTML = `<span>遮罩工具</span><span class="flm-dock-dots"><span></span><span></span><span></span></span>`;
    let dockDrag = null;
    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const rect = dock.getBoundingClientRect();
      dockDrag = { startX: e.clientX, startY: e.clientY, startL: rect.left, startT: rect.top };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener("pointermove", (e) => {
      if (!dockDrag) return;
      this.dockCustomPos = {
        left: dockDrag.startL + (e.clientX - dockDrag.startX),
        top: dockDrag.startT + (e.clientY - dockDrag.startY),
      };
      this._positionDock();
    });
    const endDockDrag = (e) => {
      if (!dockDrag) return;
      dockDrag = null;
      try {
        grip.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };
    grip.addEventListener("pointerup", endDockDrag);
    grip.addEventListener("pointercancel", endDockDrag);
    grip.addEventListener("dblclick", () => {
      this.dockCustomPos = null;
      this._positionDock();
    });

    // 1. Tool selector (画笔 / 橡皮擦 / 选框)
    const toolSeg = document.createElement("div");
    toolSeg.className = "flm-seg-3";
    this.toolButtons = {};
    for (const [key, label, tip] of [
      ["brush", "画笔", "自由涂抹遮罩 (B)"],
      ["erase", "橡皮擦", "擦除遮罩 (E)"],
      ["rect", "选框", "拉框填充遮罩，按住 Alt 拉框擦除 (M)"],
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "flm-seg-btn" + (key === this.tool ? " is-active" : "");
      btn.textContent = label;
      btn.title = tip;
      btn.addEventListener("click", () => this.setTool(key));
      this.toolButtons[key] = btn;
      toolSeg.appendChild(btn);
    }

    // 2. Swatches + Brush size + Hint
    const swatchRow = document.createElement("div");
    swatchRow.className = "flm-swatch-row";
    const swatchWrap = document.createElement("div");
    swatchWrap.className = "flm-swatches";
    this.swatchButtons = {};
    for (const sw of MASK_SWATCHES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "flm-swatch" + (sw.key === this.swatch.key ? " is-active" : "");
      btn.style.background = sw.hex;
      btn.title = `遮罩显示颜色：${sw.label}`;
      btn.addEventListener("click", () => this.setSwatch(sw));
      this.swatchButtons[sw.key] = btn;
      swatchWrap.appendChild(btn);
    }
    this.sizeLabel = document.createElement("span");
    this.sizeLabel.className = "flm-size-label";
    this.sizeLabel.textContent = `${this.brushSize}px`;
    swatchRow.append(swatchWrap, this.sizeLabel);

    const hint = document.createElement("div");
    hint.className = "flm-hint";
    hint.textContent = "右键左右拖动调画笔大小 · 滚轮缩放";

    const div1 = document.createElement("div");
    div1.className = "flm-divider";

    // 3. Mode (仅遮罩 / 颜色叠加) + Opacity + Auto-fill holes
    const modeSeg = document.createElement("div");
    modeSeg.className = "flm-seg-2";
    this.modeMaskBtn = document.createElement("button");
    this.modeMaskBtn.type = "button";
    this.modeMaskBtn.className = "flm-seg-btn is-active";
    this.modeMaskBtn.textContent = "仅遮罩";
    this.modeMaskBtn.title = "仅保存遮罩通道，保留原图像素不变";
    this.modeMaskBtn.addEventListener("click", () => this.setMode("mask"));

    this.modeOverlayBtn = document.createElement("button");
    this.modeOverlayBtn.type = "button";
    this.modeOverlayBtn.className = "flm-seg-btn";
    this.modeOverlayBtn.textContent = "颜色叠加";
    this.modeOverlayBtn.title = "将当前遮罩颜色半透明叠加到图像像素上并同步保存遮罩";
    this.modeOverlayBtn.addEventListener("click", () => this.setMode("overlay"));
    modeSeg.append(this.modeMaskBtn, this.modeOverlayBtn);

    this.opacityRow = document.createElement("div");
    this.opacityRow.className = "flm-opacity-row";
    const opHead = document.createElement("div");
    opHead.className = "flm-opacity-head";
    const opTitle = document.createElement("span");
    opTitle.textContent = "叠加浓度";
    this.opVal = document.createElement("span");
    this.opVal.textContent = `${Math.round(this.overlayOpacity * 100)}%`;
    opHead.append(opTitle, this.opVal);
    const opRange = document.createElement("input");
    opRange.type = "range";
    opRange.className = "flm-range";
    opRange.min = "15";
    opRange.max = "90";
    opRange.value = String(Math.round(this.overlayOpacity * 100));
    opRange.addEventListener("input", () => {
      this.overlayOpacity = Number(opRange.value) / 100;
      this.opVal.textContent = `${opRange.value}%`;
      this.render();
    });
    this.opacityRow.append(opHead, opRange);

    const fillRow = document.createElement("div");
    fillRow.className = "flm-switch-row";
    fillRow.title = "画笔闭合圈选后松开鼠标自动填满内部空白";
    const fillLbl = document.createElement("span");
    fillLbl.textContent = "自动填充漏洞";
    this.fillSwitch = document.createElement("div");
    this.fillSwitch.className = "flm-switch is-on";
    fillRow.addEventListener("click", () => {
      this.autoFillHoles = !this.autoFillHoles;
      this.fillSwitch.classList.toggle("is-on", this.autoFillHoles);
    });
    fillRow.append(fillLbl, this.fillSwitch);

    const div2 = document.createElement("div");
    div2.className = "flm-divider";

    // 4. Undo / Redo + Invert / Clear
    const histGrid = document.createElement("div");
    histGrid.className = "flm-grid-2";

    this.undoBtn = document.createElement("button");
    this.undoBtn.type = "button";
    this.undoBtn.className = "flm-btn";
    this.undoBtn.title = "撤销 (Ctrl+Z)";
    this.undoBtn.innerHTML = `${SVG_UNDO}<span>撤销</span>`;
    this.undoBtn.disabled = true;
    this.undoBtn.addEventListener("click", () => this.undo());

    this.redoBtn = document.createElement("button");
    this.redoBtn.type = "button";
    this.redoBtn.className = "flm-btn";
    this.redoBtn.title = "重做 (Ctrl+Y)";
    this.redoBtn.innerHTML = `${SVG_REDO}<span>重做</span>`;
    this.redoBtn.disabled = true;
    this.redoBtn.addEventListener("click", () => this.redo());
    histGrid.append(this.undoBtn, this.redoBtn);

    const maskOpsGrid = document.createElement("div");
    maskOpsGrid.className = "flm-grid-2";

    const invertBtn = document.createElement("button");
    invertBtn.type = "button";
    invertBtn.className = "flm-btn";
    invertBtn.textContent = "反转";
    invertBtn.addEventListener("click", () => this.invertMask());

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "flm-btn";
    clearBtn.textContent = "清空";
    clearBtn.addEventListener("click", () => this.clearMask());
    maskOpsGrid.append(invertBtn, clearBtn);

    const div3 = document.createElement("div");
    div3.className = "flm-divider";

    // 5. Save & Cancel
    this.saveBtn = document.createElement("button");
    this.saveBtn.type = "button";
    this.saveBtn.className = "flm-btn is-primary";
    this.saveBtn.textContent = "保存遮罩";
    this.saveBtn.addEventListener("click", () => this.save());

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "flm-btn";
    cancelBtn.style.width = "100%";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", () => this.close());

    dock.append(
      grip,
      toolSeg,
      swatchRow,
      hint,
      div1,
      modeSeg,
      this.opacityRow,
      fillRow,
      div2,
      histGrid,
      maskOpsGrid,
      div3,
      this.saveBtn,
      cancelBtn
    );
    backdrop.appendChild(dock);

    // Events
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onContextMenu = (e) => e.preventDefault();
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onResize = () => {
      this._positionDock();
      this.render();
    };

    canvas.addEventListener("pointerdown", this._onPointerDown);
    canvas.addEventListener("pointermove", this._onPointerMove);
    canvas.addEventListener("pointerup", this._onPointerUp);
    canvas.addEventListener("pointercancel", this._onPointerUp);
    canvas.addEventListener("pointerleave", this._onPointerLeave);
    canvas.addEventListener("wheel", this._onWheel, { passive: false });
    backdrop.addEventListener("contextmenu", this._onContextMenu);
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("resize", this._onResize);

    document.body.appendChild(backdrop);
    this._positionDock();
    this._updateCursor();
  }

  setTool(tool) {
    this.tool = tool;
    for (const [k, btn] of Object.entries(this.toolButtons)) {
      btn.classList.toggle("is-active", k === tool);
    }
    this._updateCursor();
    this.render();
  }

  setSwatch(sw) {
    this.swatch = sw;
    for (const [k, btn] of Object.entries(this.swatchButtons)) {
      btn.classList.toggle("is-active", k === sw.key);
    }
    this.tintDirty = true;
    this.render();
  }

  setMode(mode) {
    this.mode = mode;
    this.modeMaskBtn.classList.toggle("is-active", mode === "mask");
    this.modeOverlayBtn.classList.toggle("is-active", mode === "overlay");
    this.opacityRow.classList.toggle("is-visible", mode === "overlay");
    requestAnimationFrame(() => this._positionDock());
    this.render();
  }

  setBrushSize(nextSize) {
    const maxBrush = Math.max(250, Math.round(Math.max(this.w, this.h) * 0.6));
    this.brushSize = Math.max(2, Math.min(maxBrush, Math.round(nextSize)));
    this.sizeLabel.textContent = `${this.brushSize}px`;
    this.render();
  }

  _updateCursor() {
    if (this.drag?.kind === "pan" || this.spaceDown) {
      this.canvas.style.cursor = this.drag?.kind === "pan" ? "grabbing" : "grab";
    } else if (this.drag?.kind === "resize") {
      this.canvas.style.cursor = "ew-resize";
    } else if (this.tool === "rect") {
      this.canvas.style.cursor = "crosshair";
    } else {
      this.canvas.style.cursor = "none";
    }
  }

  _pushUndo() {
    if (!this.maskCtx) return;
    this.undoStack.push(this.maskCtx.getImageData(0, 0, this.w, this.h));
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    this.redoStack.length = 0;
    this._syncHistoryButtons();
  }

  _syncHistoryButtons() {
    this.undoBtn.disabled = this.undoStack.length === 0;
    this.redoBtn.disabled = this.redoStack.length === 0;
  }

  undo() {
    if (!this.undoStack.length || !this.maskCtx) return;
    this.redoStack.push(this.maskCtx.getImageData(0, 0, this.w, this.h));
    this.maskCtx.putImageData(this.undoStack.pop(), 0, 0);
    this.tintDirty = true;
    this._syncHistoryButtons();
    this.render();
  }

  redo() {
    if (!this.redoStack.length || !this.maskCtx) return;
    this.undoStack.push(this.maskCtx.getImageData(0, 0, this.w, this.h));
    this.maskCtx.putImageData(this.redoStack.pop(), 0, 0);
    this.tintDirty = true;
    this._syncHistoryButtons();
    this.render();
  }

  clearMask() {
    if (!this.maskCtx) return;
    this._pushUndo();
    this.maskCtx.clearRect(0, 0, this.w, this.h);
    this.tintDirty = true;
    this.render();
  }

  invertMask() {
    if (!this.maskCtx) return;
    this._pushUndo();
    const imgData = this.maskCtx.getImageData(0, 0, this.w, this.h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = 255 - d[i + 3];
    }
    this.maskCtx.putImageData(imgData, 0, 0);
    this.tintDirty = true;
    this.render();
  }

  _computeBaseRect() {
    const cw = this.canvas.clientWidth || window.innerWidth;
    const ch = this.canvas.clientHeight || window.innerHeight;
    const dockReserveLeft = 236;
    const rightPad = 48;
    const topPad = 24;
    const botPad = 42;
    const availW = Math.max(120, cw - dockReserveLeft - rightPad);
    const availH = Math.max(120, ch - topPad - botPad);
    const baseScale = Math.min(availW / Math.max(1, this.w), availH / Math.max(1, this.h), 2);
    const dw = this.w * baseScale;
    const dh = this.h * baseScale;
    // Center image cleanly within the remaining workspace right of the floating dock
    const ox = dockReserveLeft + (availW - dw) / 2;
    const oy = topPad + (availH - dh) / 2;
    return { cw, ch, baseScale, dw, dh, ox, oy };
  }

  _computeLayout() {
    const base = this._computeBaseRect();
    const scale = base.baseScale * this.zoom;
    const dw = this.w * scale;
    const dh = this.h * scale;
    const centerX = base.ox + base.dw / 2;
    const centerY = base.oy + base.dh / 2;
    const ox = centerX - dw / 2 + this.panX;
    const oy = centerY - dh / 2 + this.panY;
    return { cw: base.cw, ch: base.ch, scale, dw, dh, ox, oy };
  }

  _screenToImage(sx, sy, layout) {
    return {
      x: (sx - layout.ox) / Math.max(1e-5, layout.scale),
      y: (sy - layout.oy) / Math.max(1e-5, layout.scale),
    };
  }

  _strokeBrush(p0, p1, erase) {
    const ctx = this.maskCtx;
    ctx.save();
    ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";
    ctx.lineWidth = this.brushSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p1.x, p1.y, this.brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    this.tintDirty = true;
  }

  _onPointerDown(e) {
    if (!this.maskCtx) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    this.pointer = { x: sx, y: sy, inside: true };

    if (e.button === 2) {
      this.drag = {
        kind: "resize",
        anchorX: sx,
        anchorY: sy,
        startSize: this.brushSize,
      };
      this.resizeHud = { x: sx, y: sy, size: this.brushSize };
      this.canvas.setPointerCapture(e.pointerId);
      this._updateCursor();
      this.render();
      return;
    }

    if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
      this.drag = {
        kind: "pan",
        startX: sx,
        startY: sy,
        startPanX: this.panX,
        startPanY: this.panY,
      };
      this.canvas.setPointerCapture(e.pointerId);
      this._updateCursor();
      return;
    }

    if (e.button !== 0) return;

    const layout = this._computeLayout();
    const pt = this._screenToImage(sx, sy, layout);

    if (this.tool === "rect") {
      this.drag = {
        kind: "rect",
        x0: pt.x,
        y0: pt.y,
        erase: e.altKey,
      };
      this.rectPreview = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, erase: e.altKey };
      this.canvas.setPointerCapture(e.pointerId);
      this.render();
      return;
    }

    this._pushUndo();
    const erase = this.tool === "erase";
    this.drag = {
      kind: "paint",
      erase,
      lastPt: pt,
    };
    this._strokeBrush(pt, pt, erase);
    this.canvas.setPointerCapture(e.pointerId);
    this.render();
  }

  _onPointerMove(e) {
    const sx = e.clientX;
    const sy = e.clientY;
    this.pointer = { x: sx, y: sy, inside: true };

    if (!this.drag) {
      this.render();
      return;
    }

    if (this.drag.kind === "resize") {
      const layout = this._computeLayout();
      const dxScreen = sx - this.drag.anchorX;
      const deltaImg = dxScreen / Math.max(0.25, layout.scale);
      this.setBrushSize(this.drag.startSize + deltaImg);
      this.resizeHud = { x: this.drag.anchorX, y: this.drag.anchorY, size: this.brushSize };
      this.render();
      return;
    }

    if (this.drag.kind === "pan") {
      this.panX = this.drag.startPanX + (sx - this.drag.startX);
      this.panY = this.drag.startPanY + (sy - this.drag.startY);
      this.render();
      return;
    }

    const layout = this._computeLayout();
    const pt = this._screenToImage(sx, sy, layout);

    if (this.drag.kind === "rect") {
      this.rectPreview = {
        x0: this.drag.x0,
        y0: this.drag.y0,
        x1: pt.x,
        y1: pt.y,
        erase: this.drag.erase,
      };
      this.render();
      return;
    }

    if (this.drag.kind === "paint") {
      this._strokeBrush(this.drag.lastPt, pt, this.drag.erase);
      this.drag.lastPt = pt;
      this.render();
    }
  }

  _onPointerUp(e) {
    if (!this.drag) return;
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    const finished = this.drag;
    this.drag = null;
    this.resizeHud = null;

    if (finished.kind === "rect" && this.rectPreview) {
      const r = this.rectPreview;
      this.rectPreview = null;
      const rx = Math.max(0, Math.min(this.w, Math.min(r.x0, r.x1)));
      const ry = Math.max(0, Math.min(this.h, Math.min(r.y0, r.y1)));
      const rx2 = Math.max(0, Math.min(this.w, Math.max(r.x0, r.x1)));
      const ry2 = Math.max(0, Math.min(this.h, Math.max(r.y0, r.y1)));
      const rw = Math.round(rx2 - rx);
      const rh = Math.round(ry2 - ry);
      if (rw >= 1 && rh >= 1) {
        this._pushUndo();
        this.maskCtx.save();
        this.maskCtx.globalCompositeOperation = r.erase ? "destination-out" : "source-over";
        this.maskCtx.fillStyle = "#ffffff";
        this.maskCtx.fillRect(Math.round(rx), Math.round(ry), rw, rh);
        this.maskCtx.restore();
        this.tintDirty = true;
      }
    } else if (finished.kind === "paint" && !finished.erase && this.autoFillHoles) {
      if (fillMaskHoles(this.maskCanvas)) {
        this.tintDirty = true;
      }
    }

    this._updateCursor();
    this.render();
  }

  _onPointerLeave() {
    this.pointer.inside = false;
    if (!this.drag) this.render();
  }

  _onWheel(e) {
    e.preventDefault();
    const before = this._computeLayout();
    const imgPt = this._screenToImage(e.clientX, e.clientY, before);
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.zoom = Math.max(0.15, Math.min(12, this.zoom * factor));
    const after = this._computeLayout();
    const newScreenX = after.ox + imgPt.x * after.scale;
    const newScreenY = after.oy + imgPt.y * after.scale;
    this.panX += e.clientX - newScreenX;
    this.panY += e.clientY - newScreenY;
    this.render();
  }

  _onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      this.close();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      this.save();
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      if (!this.spaceDown) {
        this.spaceDown = true;
        this._updateCursor();
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === "b") this.setTool("brush");
    else if (k === "e") this.setTool("erase");
    else if (k === "m" || k === "r") this.setTool("rect");
    else if (e.key === "[") this.setBrushSize(this.brushSize - Math.max(2, Math.round(this.brushSize * 0.15)));
    else if (e.key === "]") this.setBrushSize(this.brushSize + Math.max(2, Math.round(this.brushSize * 0.15)));
    else if (k === "0") {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.render();
    }
  }

  _onKeyUp(e) {
    if (e.code === "Space") {
      this.spaceDown = false;
      this._updateCursor();
    }
  }

  _rebuildTint() {
    if (!this.tintDirty || !this.tintCtx || !this.maskCanvas) return;
    this.tintCtx.clearRect(0, 0, this.w, this.h);
    this.tintCtx.globalCompositeOperation = "source-over";
    this.tintCtx.drawImage(this.maskCanvas, 0, 0);
    this.tintCtx.globalCompositeOperation = "source-in";
    this.tintCtx.fillStyle = this.swatch.hex;
    this.tintCtx.fillRect(0, 0, this.w, this.h);
    this.tintCtx.globalCompositeOperation = "source-over";
    this.tintDirty = false;
  }

  render() {
    if (this.destroyed) return;
    const cw = this.canvas.clientWidth || window.innerWidth;
    const ch = this.canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const needW = Math.round(cw * dpr);
    const needH = Math.round(ch * dpr);
    if (this.canvas.width !== needW || this.canvas.height !== needH) {
      this.canvas.width = needW;
      this.canvas.height = needH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#141518";
    ctx.fillRect(0, 0, cw, ch);

    if (!this.baseRgbImg) {
      ctx.fillStyle = "#8a8d96";
      ctx.font = "13px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("正在加载图片...", cw / 2, ch / 2);
      ctx.restore();
      return;
    }

    const layout = this._computeLayout();
    const { ox, oy, dw, dh, scale } = layout;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#1d1e22";
    ctx.fillRect(ox, oy, dw, dh);
    ctx.restore();

    ctx.drawImage(this.baseRgbImg, ox, oy, dw, dh);

    this._rebuildTint();
    if (this.tintCanvas) {
      ctx.save();
      ctx.globalAlpha = this.mode === "overlay" ? this.overlayOpacity : this.swatch.displayAlpha;
      ctx.drawImage(this.tintCanvas, ox, oy, dw, dh);
      ctx.restore();
    }

    if (this.rectPreview) {
      const r = this.rectPreview;
      const sx0 = ox + Math.min(r.x0, r.x1) * scale;
      const sy0 = oy + Math.min(r.y0, r.y1) * scale;
      const sw = Math.abs(r.x1 - r.x0) * scale;
      const sh = Math.abs(r.y1 - r.y0) * scale;
      ctx.save();
      ctx.fillStyle = r.erase ? "rgba(239, 68, 68, 0.18)" : `rgba(${this.swatch.rgba.join(",")}, 0.25)`;
      ctx.fillRect(sx0, sy0, sw, sh);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = r.erase ? "#f87171" : "#ffffff";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(sx0 + 0.5, sy0 + 0.5, sw, sh);
      ctx.restore();
    }

    ctx.fillStyle = "#8a8d96";
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const zoomNote = Math.abs(this.zoom - 1) > 0.02 ? `  ·  ${Math.round(this.zoom * 100)}%` : "";
    ctx.fillText(`${this.w} × ${this.h}${zoomNote}`, ox + dw / 2, oy + dh + 10);

    if (this.resizeHud) {
      const r = Math.max(2, (this.brushSize * scale) / 2);
      ctx.save();
      ctx.fillStyle = `rgba(${this.swatch.rgba.join(",")}, 0.22)`;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(this.resizeHud.x, this.resizeHud.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const label = `${this.brushSize}px`;
      ctx.font = "600 11px sans-serif";
      const tw = ctx.measureText(label).width;
      const bw = tw + 14;
      const bh = 22;
      const bx = this.resizeHud.x - bw / 2;
      const by = this.resizeHud.y - r - bh - 8;
      ctx.fillStyle = "rgba(20, 21, 25, 0.9)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, this.resizeHud.x, by + bh / 2 + 0.5);
      ctx.restore();
    } else if (
      this.pointer.inside &&
      !this.spaceDown &&
      this.drag?.kind !== "pan" &&
      (this.tool === "brush" || this.tool === "erase")
    ) {
      const r = Math.max(2, (this.brushSize * scale) / 2);
      ctx.save();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.65)";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = this.tool === "erase" ? "#f87171" : "#ffffff";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  async save() {
    if (!this.maskCanvas || !this.baseRgbImg) return;
    this.saveBtn.disabled = true;
    this.saveBtn.textContent = "保存中...";

    try {
      const ref = parseImageRef(this.imageValue) || {
        filename: "image.png",
        subfolder: "",
        type: "input",
      };
      const outCvs = document.createElement("canvas");
      outCvs.width = this.w;
      outCvs.height = this.h;
      const octx = outCvs.getContext("2d", { willReadFrequently: true });
      const mData = this.maskCtx.getImageData(0, 0, this.w, this.h).data;

      if (this.mode === "overlay") {
        octx.drawImage(this.baseRgbImg, 0, 0, this.w, this.h);
        this._rebuildTint();
        octx.save();
        octx.globalAlpha = this.overlayOpacity;
        octx.drawImage(this.tintCanvas, 0, 0, this.w, this.h);
        octx.restore();
        const oImg = octx.getImageData(0, 0, this.w, this.h);
        const od = oImg.data;
        for (let i = 0; i < od.length; i += 4) {
          od[i + 3] = 255 - mData[i + 3];
        }
        octx.putImageData(oImg, 0, 0);

        const blob = await new Promise((resolve) => outCvs.toBlob(resolve, "image/png"));
        const form = new FormData();
        form.append("image", blob, `clipspace-overlay-${Date.now()}.png`);
        form.append("type", "input");
        form.append("subfolder", "clipspace");
        form.append("overwrite", "false");
        const resp = await api.fetchApi("/upload/image", { method: "POST", body: form });
        if (!resp.ok) throw new Error(`保存失败 (${resp.status})`);
        const data = await resp.json();
        const savedVal = `${data.subfolder ? data.subfolder + "/" : ""}${data.name} [${data.type || "input"}]`;
        this.onSaved?.(savedVal, { mode: "overlay" });
      } else {
        const oImg = octx.createImageData(this.w, this.h);
        const od = oImg.data;
        for (let i = 0; i < od.length; i += 4) {
          od[i] = 0;
          od[i + 1] = 0;
          od[i + 2] = 0;
          od[i + 3] = 255 - mData[i + 3];
        }
        octx.putImageData(oImg, 0, 0);

        const blob = await new Promise((resolve) => outCvs.toBlob(resolve, "image/png"));
        const form = new FormData();
        form.append("image", blob, `clipspace-mask-${Date.now()}.png`);
        form.append(
          "original_ref",
          JSON.stringify({
            filename: ref.filename,
            subfolder: ref.subfolder,
            type: ref.type,
          })
        );
        form.append("type", "input");
        form.append("subfolder", "clipspace");

        const resp = await api.fetchApi("/upload/mask", { method: "POST", body: form });
        if (!resp.ok) throw new Error(`保存遮罩失败 (${resp.status})`);
        const data = await resp.json();
        const savedVal = `${data.subfolder ? data.subfolder + "/" : ""}${data.name} [${data.type || "input"}]`;
        this.onSaved?.(savedVal, { mode: "mask" });
      }
      this.close();
    } catch (err) {
      this.saveBtn.disabled = false;
      this.saveBtn.textContent = "保存遮罩";
      window.app?.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "保存遮罩失败",
        detail: err?.message || "请检查 ComfyUI 服务状态",
        life: 3000,
      });
    }
  }

  close() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("pointerup", this._onPointerUp);
    this.canvas.removeEventListener("pointercancel", this._onPointerUp);
    this.canvas.removeEventListener("pointerleave", this._onPointerLeave);
    this.canvas.removeEventListener("wheel", this._onWheel);
    this.backdrop.removeEventListener("contextmenu", this._onContextMenu);
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("resize", this._onResize);
    this.backdrop.remove();
    this.onClose?.();
  }
}
