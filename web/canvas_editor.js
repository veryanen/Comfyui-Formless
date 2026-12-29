import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  ASPECT_PRESETS_LANDSCAPE,
  ASPECT_PRESETS_PORTRAIT,
  centerAxisHorizontal,
  centerAxisVertical,
  computeGeometry,
  encodeCropWidgets,
  fitAspectRatio,
  formatRatioLabel,
  normalizeRotation,
  parseImageRef,
  snapRotation,
  solveCropDrag,
  solvePadDrag,
  solvePadMove,
} from "./canvas_editor_logic.mjs";
import { FormlessMaskEditor } from "./mask_editor.mjs";
import { applyFormlessNodeTheme } from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactCanvas";
const MAX_PREVIEW_DIM = 1280;
const WIDGET_NAMES = [
  "image",
  "rotation",
  "aspect",
  "x",
  "y",
  "width",
  "height",
  "left",
  "top",
  "right",
  "bottom",
  "feather",
  "multiple",
  "fill",
  "scale",
  "megapixels",
  "method",
  "steps",
  "keep_picture",
];

const METHOD_OPTIONS = [
  { value: "兰索斯", label: "lanczos" },
  { value: "双三次", label: "bicubic" },
  { value: "双线性", label: "bilinear" },
  { value: "区域", label: "area" },
  { value: "最近邻", label: "nearest-exact" },
];

const SVG_PLUS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const SVG_MASK_BRUSH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/></svg>`;
const SVG_BROOM = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 3 12 10"/><path d="M9.5 10.5 13.5 14.5"/><path d="M9.5 10.5c-2.5 1-4.8 3.2-6 6.5l3.5 3.5c3.3-1.2 5.5-3.5 6.5-6"/><path d="m6.5 17.5 2-2"/></svg>`;
const SVG_ORIENT_LANDSCAPE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2"/></svg>`;
const SVG_ORIENT_PORTRAIT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="2"/></svg>`;
const SVG_LOCK_OPEN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>`;
const SVG_LOCK_CLOSED = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const SVG_CENTER_H = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="4" x2="12" y2="20"/><polyline points="6 9 9 12 6 15"/><line x1="3" y1="12" x2="9" y2="12"/><polyline points="18 9 15 12 18 15"/><line x1="21" y1="12" x2="15" y2="12"/></svg>`;
const SVG_CENTER_V = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="12" x2="20" y2="12"/><polyline points="9 6 12 9 15 6"/><line x1="12" y1="3" x2="12" y2="9"/><polyline points="9 18 12 15 15 18"/><line x1="12" y1="21" x2="12" y2="15"/></svg>`;

function injectStyles() {
  if (document.getElementById("formless-canvas-editor-styles")) return;
  const style = document.createElement("style");
  style.id = "formless-canvas-editor-styles";
  style.textContent = `
    .flc-root {
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      color: #ebf5f4;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 12px;
      line-height: 1.35;
      user-select: none;
      -webkit-user-select: none;
      padding: 6px 8px 8px;
      background: #050a0a;
      border: none;
      overflow: hidden;
      contain: layout style paint;
    }
    .flc-inner {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      gap: 0;
      width: 100%;
      height: 100%;
      background: #050a0a;
      border: 1px solid #173433;
      border-radius: 14px;
      overflow: hidden;
    }
    .flc-root *, .flc-modal * {
      box-sizing: border-box;
    }
    .flc-card {
      background: linear-gradient(135deg, #1b5c57 0%, #0e2e2d 56%, #0a1b1b 100%);
      border: none;
      border-bottom: 1px solid rgba(72, 212, 196, 0.22);
      border-radius: 0;
      padding: 9px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .flc-file-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .flc-btn svg {
      width: 14px;
      height: 14px;
      display: block;
      flex-shrink: 0;
    }
    .flc-select {
      flex: 1;
      min-width: 0;
      height: 30px;
      padding: 0 10px;
      background: rgba(5, 14, 14, 0.68);
      color: #edf7f6;
      border: 1px solid rgba(72, 212, 196, 0.26);
      border-radius: 10px;
      font-size: 12px;
      outline: none;
      cursor: pointer;
      text-overflow: ellipsis;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .flc-select-btn {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      text-align: left;
      overflow: hidden;
      font-family: inherit;
    }
    .flc-select-label {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .flc-select-caret {
      flex-shrink: 0;
      color: #6ad8ca;
      font-size: 11px;
      line-height: 1;
    }
    .flc-picker-menu {
      position: fixed;
      z-index: 100050;
      min-width: 240px;
      max-width: min(460px, 90vw);
      background: #081515;
      border: 1px solid #1f4745;
      border-radius: 12px;
      padding: 7px;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.72);
      display: flex;
      flex-direction: column;
      gap: 6px;
      color: #edf7f6;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 12px;
    }
    .flc-picker-search {
      width: 100%;
      height: 28px;
      padding: 0 9px;
      background: #050d0d;
      color: #edf7f6;
      border: 1px solid #1a3a39;
      border-radius: 8px;
      font-size: 12px;
      outline: none;
      box-sizing: border-box;
    }
    .flc-picker-search:focus {
      border-color: #38c9b8;
    }
    .flc-picker-list {
      max-height: 290px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
      scrollbar-width: thin;
      scrollbar-color: #1f4745 #050d0d;
    }
    .flc-picker-item {
      padding: 6px 8px;
      border-radius: 7px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      color: #d6ecea;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flc-picker-item:hover {
      background: #102a29;
      color: #ffffff;
    }
    .flc-picker-item.is-selected {
      background: rgba(56, 201, 184, 0.2);
      color: #62e3d4;
      font-weight: 600;
    }
    .flc-picker-item-name {
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      flex: 1;
    }
    .flc-picker-more {
      text-align: center;
      padding: 6px 8px;
      border-radius: 7px;
      cursor: pointer;
      color: #62e3d4;
      background: rgba(56, 201, 184, 0.08);
      font-size: 11px;
    }
    .flc-picker-more:hover {
      background: rgba(56, 201, 184, 0.18);
    }
    .flc-select option {
      background: #0c1f1e;
      color: #edf7f6;
    }
    .flc-select:hover, .flc-select:focus {
      border-color: #38c9b8;
      background: #0d2120;
    }
    .flc-btn {
      height: 30px;
      padding: 0 11px;
      background: #0e2524;
      color: #6ad8ca;
      border: 1px solid #1a3a39;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .flc-btn:hover {
      background: #143332;
      border-color: #38c9b8;
      color: #e8faf8;
    }
    .flc-btn:active {
      transform: translateY(0.5px);
    }
    .flc-btn.is-active {
      background: #1f8f83;
      border-color: #2aa396;
      color: #effaf8;
      font-weight: 600;
    }
    .flc-btn-icon {
      width: 30px;
      padding: 0;
      flex-shrink: 0;
    }
    .flc-btn-icon svg {
      width: 14px;
      height: 14px;
      display: block;
    }
    .flc-stage-wrap {
      position: relative;
      width: 100%;
      flex: 1 1 226px;
      min-height: 180px;
      background: linear-gradient(160deg, #0b1c1c 0%, #050a0a 100%);
      border: none;
      border-radius: 0;
      overflow: hidden;
    }
    .flc-stage-wrap.is-drop-hover {
      box-shadow: inset 0 0 0 2px #38c9b8;
    }
    .flc-canvas {
      display: block;
      width: 100%;
      height: 100%;
      touch-action: none;
    }
    .flc-dims {
      flex-shrink: 0;
      text-align: center;
      font-size: 12px;
      color: #7ca09d;
      padding: 6px 10px;
      letter-spacing: 0.2px;
      background: #081313;
      border-top: 1px solid #152e2d;
      border-bottom: 1px solid #152e2d;
    }
    .flc-dims strong {
      color: #ebf5f4;
      font-weight: 600;
    }
    .flc-dims .flc-scaled-tag {
      color: #44cfc0;
      font-size: 11px;
      font-weight: 600;
      margin-left: 5px;
    }
    .flc-quick-angles {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .flc-mini-btn {
      height: 24px;
      padding: 0 8px;
      background: #0e2423;
      color: #93b7b4;
      border: 1px solid #18302f;
      border-radius: 999px;
      font-size: 11px;
      cursor: pointer;
    }
    .flc-mini-btn:hover {
      background: #143332;
      border-color: #38c9b8;
      color: #ffffff;
    }
    .flc-panel {
      flex-shrink: 0;
      background: #050a0a;
      border: none;
      border-radius: 0;
      overflow: hidden;
    }
    .flc-panel-header {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 8px;
      padding: 7px 11px;
      cursor: pointer;
      background: #0a1919;
      transition: background 0.14s ease;
    }
    .flc-panel-header:hover {
      background: #0e2423;
    }
    .flc-panel-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
      color: #e4f2f1;
      white-space: nowrap;
    }
    .flc-caret {
      color: #38c9b8;
      font-size: 10px;
      transition: transform 0.15s ease;
    }
    .flc-panel.is-collapsed .flc-caret {
      transform: rotate(-90deg);
    }
    .flc-panel-body {
      padding: 9px 11px 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      border-top: 1px solid #132827;
      background: #050a0a;
    }
    .flc-panel.is-collapsed .flc-panel-body {
      display: none;
    }
    .flc-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .flc-label-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #d7eeec;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
    }
    .flc-sub-label {
      color: #7ca09d;
      font-size: 11px;
    }
    .flc-seg {
      display: inline-flex;
      background: #081212;
      border: 1px solid #18302f;
      border-radius: 999px;
      padding: 2px;
      gap: 2px;
    }
    .flc-seg-btn {
      border: none;
      background: transparent;
      color: #7ca09d;
      font-size: 11px;
      padding: 3px 10px;
      border-radius: 999px;
      cursor: pointer;
      transition: background 0.12s ease, color 0.12s ease;
    }
    .flc-seg-btn:hover {
      color: #ebf5f4;
    }
    .flc-seg-btn.is-active {
      background: #1f8f83;
      color: #effaf8;
      font-weight: 600;
    }
    .flc-seg-btn.is-pad.is-active {
      background: #38c9b8;
      color: #051615;
      font-weight: 700;
    }
    .flc-ratio-bar {
      display: grid;
      grid-template-columns: 28px repeat(5, 1fr) 28px;
      gap: 4px;
      width: 100%;
    }
    .flc-ratio-btn {
      height: 27px;
      padding: 0 2px;
      background: #081212;
      color: #93b7b4;
      border: 1px solid #18302f;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .flc-ratio-btn:hover {
      background: #112a29;
      border-color: #2b5957;
      color: #ebf5f4;
    }
    .flc-ratio-btn.is-active {
      background: rgba(56, 201, 184, 0.18);
      border-color: #38c9b8;
      color: #62e3d4;
      font-weight: 600;
    }
    .flc-ratio-btn.is-locked {
      background: #1f8f83;
      border-color: #38c9b8;
      color: #effaf8;
    }
    .flc-ratio-btn svg {
      width: 14px;
      height: 14px;
    }
    .flc-num-box {
      display: inline-flex;
      align-items: center;
      background: #081212;
      border: 1px solid #18302f;
      border-radius: 9px;
      height: 27px;
      padding: 0 7px;
      gap: 4px;
      transition: border-color 0.14s ease;
    }
    .flc-num-box:focus-within {
      border-color: #38c9b8;
      background: #0d2120;
    }
    .flc-num-input {
      width: 44px;
      background: transparent;
      border: none;
      color: #44cfc0;
      font-size: 12px;
      font-weight: 600;
      text-align: right;
      outline: none;
      font-variant-numeric: tabular-nums;
    }
    .flc-num-unit {
      color: #6d8d8a;
      font-size: 10px;
      font-weight: 600;
    }
    .flc-color-btn {
      position: relative;
      width: 34px;
      height: 24px;
      border-radius: 8px;
      border: 1px solid #224644;
      cursor: pointer;
      overflow: hidden;
      padding: 0;
    }
    .flc-color-btn input[type="color"] {
      position: absolute;
      inset: -4px;
      width: calc(100% + 8px);
      height: calc(100% + 8px);
      opacity: 0;
      cursor: pointer;
    }
    .flc-scale-details {
      display: none;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) 56px;
      gap: 8px;
      padding-top: 7px;
      border-top: 1px dashed #173433;
      align-items: end;
    }
    .flc-scale-details.is-visible {
      display: grid;
    }
    .flc-mini-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .flc-mini-field label {
      font-size: 10.5px;
      color: #8bb2ae;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .flc-linked-tag {
      color: #62e3d4;
      font-size: 10px;
      font-weight: 600;
    }
    .flc-mini-input, .flc-mini-select {
      width: 100%;
      height: 26px;
      padding: 0 7px;
      background: #081212;
      color: #edf7f6;
      border: 1px solid #18302f;
      border-radius: 8px;
      font-size: 11px;
      outline: none;
    }
    .flc-mini-select option {
      background: #0c1f1e;
      color: #edf7f6;
    }
    .flc-mini-input:focus, .flc-mini-select:focus {
      border-color: #38c9b8;
      background: #0d2120;
    }
    .flc-mini-input:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .flc-actions {
      display: grid;
      grid-template-columns: 1fr 30px 1fr 1fr;
      gap: 6px;
      padding: 8px 10px;
      border-top: 1px solid #152e2d;
      background: #081313;
      flex-shrink: 0;
    }
    .flc-center-btns {
      display: inline-flex;
      gap: 4px;
    }
    .flc-sm-icon-btn {
      width: 27px;
      height: 27px;
      padding: 0;
      background: #0e2423;
      color: #8bb2ae;
      border: 1px solid #18302f;
      border-radius: 8px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .flc-sm-icon-btn:hover {
      background: #143332;
      border-color: #38c9b8;
      color: #ffffff;
    }
    .flc-sm-icon-btn svg {
      width: 14px;
      height: 14px;
    }
  `;
  document.head.appendChild(style);
}

// Create diagonal stripe hatch pattern once per 2D context
function createHatchPattern(ctx, fillHex) {
  const tile = document.createElement("canvas");
  tile.width = 16;
  tile.height = 16;
  const tctx = tile.getContext("2d");
  tctx.fillStyle = "#525252";
  tctx.fillRect(0, 0, 16, 16);
  if (fillHex && /^#[0-9a-fA-F]{6}$/.test(fillHex) && fillHex.toLowerCase() !== "#808080") {
    tctx.globalAlpha = 0.28;
    tctx.fillStyle = fillHex;
    tctx.fillRect(0, 0, 16, 16);
    tctx.globalAlpha = 1;
  }
  tctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  tctx.lineWidth = 3;
  tctx.beginPath();
  tctx.moveTo(-4, 16);
  tctx.lineTo(16, -4);
  tctx.moveTo(4, 24);
  tctx.lineTo(24, 4);
  tctx.stroke();
  return ctx.createPattern(tile, "repeat");
}

function normalizeHexColor(val) {
  const s = String(val || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return (
      "#" +
      s[1] + s[1] + s[2] + s[2] + s[3] + s[3]
    ).toLowerCase();
  }
  return "#808080";
}

function getCursorForHandle(handle) {
  switch (handle) {
    case "nw":
    case "se":
    case "pad-nw":
    case "pad-se":
      return "nwse-resize";
    case "ne":
    case "sw":
    case "pad-ne":
    case "pad-sw":
      return "nesw-resize";
    case "n":
    case "s":
    case "pad-n":
    case "pad-s":
      return "ns-resize";
    case "e":
    case "w":
    case "pad-e":
    case "pad-w":
      return "ew-resize";
    case "rotate":
      return "grab";
    case "move":
    case "move-pad":
      return "move";
    case "pan":
      return "grab";
    default:
      return "default";
  }
}

// Reusable interactive canvas controller (used both inline on node and in fullscreen modal)
class InteractiveCanvasSurface {
  constructor(canvasEl, controller, options = {}) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d", { alpha: false }) || canvasEl.getContext("2d");
    this.ctrl = controller;
    this.allowZoomPan = Boolean(options.allowZoomPan);
    this.margin = options.margin ?? 34;

    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.hoverHandle = null;
    this.drag = null;
    this.lastRotateClickTime = 0;
    this.hudText = "";
    this.hudTimer = null;

    // Performance caches: avoid per-frame allocations, reflows, and sub-frame thrashing
    this._hatchPattern = null;
    this._hatchFillHex = null;
    this._logicalW = 0;
    this._logicalH = 0;
    this._dragRafId = 0;
    this._pendingDragEvent = null;
    this._hoverRafId = 0;
    this._pendingHoverEvent = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onDoubleClick = this._onDoubleClick.bind(this);
    this._onWheel = this._onWheel.bind(this);

    this.canvas.addEventListener("pointerdown", this._onPointerDown);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("pointerup", this._onPointerUp);
    this.canvas.addEventListener("pointercancel", this._onPointerUp);
    this.canvas.addEventListener("dblclick", this._onDoubleClick);
    if (this.allowZoomPan) {
      this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
    }
  }

  destroy() {
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("pointerup", this._onPointerUp);
    this.canvas.removeEventListener("pointercancel", this._onPointerUp);
    this.canvas.removeEventListener("dblclick", this._onDoubleClick);
    if (this.allowZoomPan) {
      this.canvas.removeEventListener("wheel", this._onWheel);
    }
    if (this.hudTimer) clearTimeout(this.hudTimer);
    if (this._dragRafId) {
      cancelAnimationFrame(this._dragRafId);
      this._dragRafId = 0;
    }
    if (this._hoverRafId) {
      cancelAnimationFrame(this._hoverRafId);
      this._hoverRafId = 0;
    }
    this._pendingDragEvent = null;
    this._pendingHoverEvent = null;
    this._hatchPattern = null;
  }

  updateLogicalSize(w, h) {
    if (w > 0 && h > 0) {
      this._logicalW = w;
      this._logicalH = h;
    }
  }

  invalidateLogicalSize() {
    this._logicalW = 0;
    this._logicalH = 0;
  }

  _getHatchPattern(fillHex) {
    if (this._hatchPattern && this._hatchFillHex === fillHex) {
      return this._hatchPattern;
    }
    this._hatchFillHex = fillHex;
    this._hatchPattern = createHatchPattern(this.ctx, fillHex);
    return this._hatchPattern;
  }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.render();
  }

  setZoom(nextZoom) {
    this.zoom = Math.max(0.25, Math.min(8, nextZoom));
    this.render();
  }

  _getLogicalSize() {
    if (this._logicalW > 0 && this._logicalH > 0) {
      return { w: this._logicalW, h: this._logicalH };
    }
    const w = this.canvas.clientWidth || 320;
    const h = this.canvas.clientHeight || 220;
    if (this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) {
      this._logicalW = w;
      this._logicalH = h;
    }
    return { w, h };
  }

  _capturePointerMetrics() {
    const rect = this.canvas.getBoundingClientRect();
    const { w, h } = this._getLogicalSize();
    return {
      rectLeft: rect.left,
      rectTop: rect.top,
      scaleX: rect.width > 0 ? w / rect.width : 1,
      scaleY: rect.height > 0 ? h / rect.height : 1,
    };
  }

  _eventToLocal(e) {
    const m = this._capturePointerMetrics();
    return {
      x: (e.clientX - m.rectLeft) * m.scaleX,
      y: (e.clientY - m.rectTop) * m.scaleY,
    };
  }

  _computeLayout(geo, mode) {
    const { w, h } = this._getLogicalSize();
    const availW = Math.max(40, w - this.margin * 2);
    const availH = Math.max(40, h - this.margin * 2);

    if (mode === "output") {
      const baseScale = Math.min(availW / Math.max(1, geo.ow), availH / Math.max(1, geo.oh));
      const scale = baseScale * (this.allowZoomPan ? this.zoom : 1);
      const drawW = geo.ow * scale;
      const drawH = geo.oh * scale;
      const baseOx = (w - drawW) / 2;
      const baseOy = (h - drawH) / 2;
      const ox = baseOx + (this.allowZoomPan ? this.panX : 0);
      const oy = baseOy + (this.allowZoomPan ? this.panY : 0);
      return { w, h, baseScale, scale, ox, oy, drawW, drawH, spanW: geo.ow, spanH: geo.oh, minX: 0, minY: 0 };
    }

    // Input mode: fit union of rotated image [0..rw, 0..rh] and padded outer canvas
    const minX = Math.min(0, geo.cx - geo.pl);
    const minY = Math.min(0, geo.cy - geo.pt);
    const maxX = Math.max(geo.rw, geo.cx + geo.cw + geo.pr);
    const maxY = Math.max(geo.rh, geo.cy + geo.ch + geo.pb);
    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);

    const baseScale = Math.min(availW / spanW, availH / spanH);
    let scale = baseScale * (this.allowZoomPan ? this.zoom : 1);
    let ox = (w - spanW * scale) / 2 - minX * scale + (this.allowZoomPan ? this.panX : 0);
    let oy = (h - spanH * scale) / 2 - minY * scale + (this.allowZoomPan ? this.panY : 0);

    // Keep view steady while dragging crop/pad/move-pad
    if (this.drag && this.drag.frozenLayout && this.drag.kind !== "pan" && this.drag.kind !== "rotate") {
      const fl = this.drag.frozenLayout;
      if (this.drag.kind === "move-pad") {
        // Lock the outer green outpaint frame in place while moving the image inside it
        scale = fl.scale;
        ox = fl.outerX - (geo.cx - geo.pl) * scale;
        oy = fl.outerY - (geo.cy - geo.pt) * scale;
      } else {
        const outerL = fl.ox + (geo.cx - geo.pl) * fl.scale;
        const outerT = fl.oy + (geo.cy - geo.pt) * fl.scale;
        const outerR = fl.ox + (geo.cx + geo.cw + geo.pr) * fl.scale;
        const outerB = fl.oy + (geo.cy + geo.ch + geo.pb) * fl.scale;
        const padBound = 24;
        if (
          this.zoom > 1.001 ||
          (outerL >= padBound && outerT >= padBound && outerR <= w - padBound && outerB <= h - padBound)
        ) {
          scale = fl.scale;
          ox = fl.ox;
          oy = fl.oy;
        }
      }
    }

    const toX = (ix) => ox + ix * scale;
    const toY = (iy) => oy + iy * scale;

    const cropRect = {
      x: toX(geo.cx),
      y: toY(geo.cy),
      w: geo.cw * scale,
      h: geo.ch * scale,
    };
    const outerRect = {
      x: toX(geo.cx - geo.pl),
      y: toY(geo.cy - geo.pt),
      w: geo.ow * scale,
      h: geo.oh * scale,
    };
    const rotRect = {
      x: toX(0),
      y: toY(0),
      w: geo.rw * scale,
      h: geo.rh * scale,
    };

    const padOff = 13;
    const cropHandles = {
      nw: { x: cropRect.x, y: cropRect.y },
      n: { x: cropRect.x + cropRect.w / 2, y: cropRect.y },
      ne: { x: cropRect.x + cropRect.w, y: cropRect.y },
      e: { x: cropRect.x + cropRect.w, y: cropRect.y + cropRect.h / 2 },
      se: { x: cropRect.x + cropRect.w, y: cropRect.y + cropRect.h },
      s: { x: cropRect.x + cropRect.w / 2, y: cropRect.y + cropRect.h },
      sw: { x: cropRect.x, y: cropRect.y + cropRect.h },
      w: { x: cropRect.x, y: cropRect.y + cropRect.h / 2 },
    };

    const padHandles = {
      "pad-nw": { x: outerRect.x - padOff, y: outerRect.y - padOff },
      "pad-ne": { x: outerRect.x + outerRect.w + padOff, y: outerRect.y - padOff },
      "pad-sw": { x: outerRect.x - padOff, y: outerRect.y + outerRect.h + padOff },
      "pad-se": { x: outerRect.x + outerRect.w + padOff, y: outerRect.y + outerRect.h + padOff },
      "pad-n": { x: outerRect.x + outerRect.w / 2, y: outerRect.y - padOff },
      "pad-s": { x: outerRect.x + outerRect.w / 2, y: outerRect.y + outerRect.h + padOff },
      "pad-w": { x: outerRect.x - padOff, y: outerRect.y + outerRect.h / 2 },
      "pad-e": { x: outerRect.x + outerRect.w + padOff, y: outerRect.y + outerRect.h / 2 },
    };

    // Place green rotate button near top-right without colliding with pad-ne or crop-ne
    const rotX = Math.min(w - 16, Math.max(16, outerRect.x + outerRect.w - 16));
    const rotY = Math.max(16, outerRect.y - 16);
    const rotateHandle = { x: rotX, y: rotY, r: 11 };

    const center = {
      x: outerRect.x + outerRect.w / 2,
      y: outerRect.y + outerRect.h / 2,
    };

    return {
      w,
      h,
      baseScale,
      scale,
      ox,
      oy,
      minX,
      minY,
      spanW,
      spanH,
      toX,
      toY,
      cropRect,
      outerRect,
      rotRect,
      cropHandles,
      padHandles,
      rotateHandle,
      center,
      padOff,
    };
  }

  _hitTest(px, py, layout, geo) {
    if (this.ctrl.activeTab === "output") return null;

    // 1. Rotation handle (highest priority)
    const rh = layout.rotateHandle;
    if (Math.hypot(px - rh.x, py - rh.y) <= rh.r + 4) {
      return "rotate";
    }

    // 2. Cyan crop handles (8 squares)
    const cropHitR = 8;
    for (const [key, pt] of Object.entries(layout.cropHandles)) {
      if (Math.abs(px - pt.x) <= cropHitR && Math.abs(py - pt.y) <= cropHitR) {
        return key;
      }
    }

    // 3. Orange pad handles (4 corners + 4 edge diamonds)
    const padHitR = 11;
    for (const [key, pt] of Object.entries(layout.padHandles)) {
      if (Math.abs(px - pt.x) <= padHitR && Math.abs(py - pt.y) <= padHitR) {
        return key;
      }
    }

    // 4. Inside crop rect -> drag image inside outpaint frame (if padded) or move crop window (if cropped)
    const cr = layout.cropRect;
    if (px >= cr.x && px <= cr.x + cr.w && py >= cr.y && py <= cr.y + cr.h) {
      if (geo.pl + geo.pr > 0 || geo.pt + geo.pb > 0) {
        return "move-pad";
      }
      if (geo.cw < geo.rw || geo.ch < geo.rh) {
        return "move";
      }
    }

    return null;
  }

  _setHud(text, persist = false) {
    this.hudText = text;
    if (this.hudTimer) clearTimeout(this.hudTimer);
    if (!persist && text) {
      this.hudTimer = setTimeout(() => {
        this.hudText = "";
        this.render();
      }, 900);
    }
  }

  _onWheel(e) {
    if (!this.ctrl.loadedImage) return;
    e.preventDefault();
    e.stopPropagation();

    const geo = this.ctrl.getGeometry();
    const layout = this._computeLayout(geo, this.ctrl.activeTab);
    const pt = this._eventToLocal(e);

    // Smooth exponential wheel zoom centered on cursor
    const delta = Math.max(-240, Math.min(240, e.deltaY));
    const factor = Math.exp(-delta * 0.0014);
    const prevZoom = this.zoom;
    const nextZoom = Math.max(0.25, Math.min(8, prevZoom * factor));
    if (Math.abs(nextZoom - prevZoom) < 1e-4) return;

    const imgX = (pt.x - layout.ox) / Math.max(1e-6, layout.scale);
    const imgY = (pt.y - layout.oy) / Math.max(1e-6, layout.scale);
    const newScale = layout.baseScale * nextZoom;
    const newBaseOx = (layout.w - layout.spanW * newScale) / 2 - layout.minX * newScale;
    const newBaseOy = (layout.h - layout.spanH * newScale) / 2 - layout.minY * newScale;

    this.zoom = nextZoom;
    this.panX = pt.x - imgX * newScale - newBaseOx;
    this.panY = pt.y - imgY * newScale - newBaseOy;

    this._setHud(`缩放 ${Math.round(this.zoom * 100)}%`, false);
    this.render(geo);
  }

  _onDoubleClick(e) {
    e.stopPropagation();
    if (!this.ctrl.loadedImage) return;
    const geo = this.ctrl.getGeometry();
    const layout = this._computeLayout(geo, this.ctrl.activeTab);
    const pt = this._eventToLocal(e);
    const hit = this._hitTest(pt.x, pt.y, layout, geo);
    // Ignore double-clicks on handles (e.g. green rotate handle resets angle)
    if (hit && hit !== "move" && hit !== "move-pad") return;

    const r = layout.outerRect;
    const insideCanvas =
      r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
    if (!insideCanvas) {
      if (this.allowZoomPan && (Math.abs(this.zoom - 1) > 1e-3 || Math.abs(this.panX) > 1 || Math.abs(this.panY) > 1)) {
        this.zoom = 1;
        this.panX = 0;
        this.panY = 0;
        this._setHud("视图复位 100%", false);
        this.render(geo);
      }
      return;
    }

    if (this.ctrl.activeTab !== "input") return;

    const hasTransform =
      geo.cw < geo.rw ||
      geo.ch < geo.rh ||
      geo.pl > 0 ||
      geo.pt > 0 ||
      geo.pr > 0 ||
      geo.pb > 0 ||
      geo.angle !== 0;
    if (!hasTransform) return;

    this.ctrl.applyCanvasTransform(this);
  }

  _onPointerDown(e) {
    e.stopPropagation();
    const metrics = this._capturePointerMetrics();
    const pt = {
      x: (e.clientX - metrics.rectLeft) * metrics.scaleX,
      y: (e.clientY - metrics.rectTop) * metrics.scaleY,
    };

    if (e.button === 1 || (e.button === 0 && e.altKey && this.allowZoomPan)) {
      this.drag = {
        kind: "pan",
        startX: pt.x,
        startY: pt.y,
        startPanX: this.panX,
        startPanY: this.panY,
        ...metrics,
        dirtyKeys: null,
      };
      this.canvas.style.cursor = "grabbing";
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    const geo = this.ctrl.getGeometry();
    const layout = this._computeLayout(geo, this.ctrl.activeTab);
    const hit = this._hitTest(pt.x, pt.y, layout, geo);

    if (!hit) {
      if (this.allowZoomPan) {
        this.drag = {
          kind: "pan",
          startX: pt.x,
          startY: pt.y,
          startPanX: this.panX,
          startPanY: this.panY,
          ...metrics,
          dirtyKeys: null,
        };
        this.canvas.style.cursor = "grabbing";
        this.canvas.setPointerCapture(e.pointerId);
      }
      return;
    }

    // Double click green rotate handle resets rotation to 0
    if (hit === "rotate") {
      const now = Date.now();
      if (now - this.lastRotateClickTime < 320) {
        this.lastRotateClickTime = 0;
        this.ctrl.applyPatch({ rotation: 0 });
        this._setHud("旋转归零 0.0°", false);
        this.render();
        return;
      }
      this.lastRotateClickTime = now;
      const startPointerAngle = Math.atan2(pt.y - layout.center.y, pt.x - layout.center.x);
      this.drag = {
        kind: "rotate",
        handle: "rotate",
        center: layout.center,
        startPointerAngle,
        startRotation: geo.angle,
        ...metrics,
        dirtyKeys: new Set(),
      };
      this.canvas.style.cursor = "grabbing";
      this.canvas.setPointerCapture(e.pointerId);
      this._setHud(`旋转 ${geo.angle.toFixed(1)}°`, true);
      this.render(geo);
      return;
    }

    const kind = hit === "move-pad" ? "move-pad" : hit.startsWith("pad-") ? "pad" : "crop";
    this.drag = {
      kind,
      handle: hit,
      startX: pt.x,
      startY: pt.y,
      startGeo: { ...geo },
      frozenLayout: {
        scale: layout.scale,
        ox: layout.ox,
        oy: layout.oy,
        outerX: layout.outerRect.x,
        outerY: layout.outerRect.y,
      },
      ...metrics,
      dirtyKeys: new Set(),
    };
    this.canvas.style.cursor = hit === "move" || hit === "move-pad" ? "grabbing" : getCursorForHandle(hit);
    this.canvas.setPointerCapture(e.pointerId);
    this.render(geo);
  }

  _onPointerMove(e) {
    if (this.drag) {
      e.stopPropagation();
      // Coalesce high-frequency pointermove events to one update per display frame
      this._pendingDragEvent = {
        clientX: e.clientX,
        clientY: e.clientY,
        shiftKey: e.shiftKey,
      };
      if (!this._dragRafId) {
        this._dragRafId = requestAnimationFrame(() => this._flushDragFrame());
      }
      return;
    }

    // Coalesce hover hit-testing to display frames as well
    this._pendingHoverEvent = {
      clientX: e.clientX,
      clientY: e.clientY,
    };
    if (!this._hoverRafId) {
      this._hoverRafId = requestAnimationFrame(() => this._flushHoverFrame());
    }
  }

  _flushDragFrame(skipRender = false) {
    this._dragRafId = 0;
    const ev = this._pendingDragEvent;
    this._pendingDragEvent = null;
    const drag = this.drag;
    if (!ev || !drag) return;

    const ptX = (ev.clientX - drag.rectLeft) * drag.scaleX;
    const ptY = (ev.clientY - drag.rectTop) * drag.scaleY;

    if (drag.kind === "pan") {
      this.panX = drag.startPanX + (ptX - drag.startX);
      this.panY = drag.startPanY + (ptY - drag.startY);
      if (!skipRender) this.render();
      return;
    }

    if (drag.kind === "rotate") {
      const curAngle = Math.atan2(ptY - drag.center.y, ptX - drag.center.x);
      const deltaDeg = ((curAngle - drag.startPointerAngle) * 180) / Math.PI;
      const nextDeg = snapRotation(drag.startRotation + deltaDeg, ev.shiftKey);
      const g = this.ctrl.applyDragPatch({ rotation: nextDeg }, drag.dirtyKeys);
      this._setHud(`旋转 ${nextDeg.toFixed(1)}°${ev.shiftKey ? " (15°吸附)" : ""}`, true);
      if (!skipRender) this.render(g);
      return;
    }

    const scale = Math.max(1e-4, drag.frozenLayout.scale);
    const dxImg = (ptX - drag.startX) / scale;
    const dyImg = (ptY - drag.startY) / scale;
    const lockRatio = this.ctrl.aspectLocked ? this.ctrl.lockedRatio : null;

    if (drag.kind === "move-pad") {
      const patch = solvePadMove(drag.startGeo, dxImg, dyImg, ev.shiftKey);
      const g = this.ctrl.applyDragPatch(patch, drag.dirtyKeys);
      this._setHud(`位置 左:${g.pl} 上:${g.pt} 右:${g.pr} 下:${g.pb}`, true);
      if (!skipRender) this.render(g);
    } else if (drag.kind === "crop") {
      const patch = solveCropDrag(drag.startGeo, drag.handle, dxImg, dyImg, lockRatio);
      const g = this.ctrl.applyDragPatch({ ...patch, aspect: "自由" }, drag.dirtyKeys);
      this._setHud(`裁切 ${g.cw}×${g.ch} (X:${g.cx} Y:${g.cy})`, true);
      if (!skipRender) this.render(g);
    } else if (drag.kind === "pad") {
      const patch = solvePadDrag(drag.startGeo, drag.handle, dxImg, dyImg, lockRatio);
      const g = this.ctrl.applyDragPatch({ ...patch, aspect: "自由" }, drag.dirtyKeys);
      this._setHud(`扩边 左:${g.pl} 上:${g.pt} 右:${g.pr} 下:${g.pb}`, true);
      if (!skipRender) this.render(g);
    }
  }

  _flushHoverFrame() {
    this._hoverRafId = 0;
    const ev = this._pendingHoverEvent;
    this._pendingHoverEvent = null;
    if (!ev || this.drag) return;

    const geo = this.ctrl.getGeometry();
    const layout = this._computeLayout(geo, this.ctrl.activeTab);
    const pt = this._eventToLocal(ev);
    const hit = this._hitTest(pt.x, pt.y, layout, geo);
    if (hit !== this.hoverHandle) {
      this.hoverHandle = hit;
      this.canvas.style.cursor = getCursorForHandle(hit);
      this.render(geo);
    }
  }

  _onPointerUp(e) {
    if (!this.drag) return;
    e.stopPropagation();
    if (this._dragRafId) {
      cancelAnimationFrame(this._dragRafId);
      this._dragRafId = 0;
    }
    // Flush final pointer position before ending drag
    if (this._pendingDragEvent) {
      this._flushDragFrame(true);
    }
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer was already released
    }
    const dirtyKeys = this.drag.dirtyKeys;
    this.drag = null;
    this.hudText = "";
    this.canvas.style.cursor = getCursorForHandle(this.hoverHandle);
    if (dirtyKeys && dirtyKeys.size > 0) {
      this.ctrl.commitDrag(dirtyKeys);
    } else {
      this.render();
    }
  }

  render(geoOverride = null) {
    const { w, h } = this._getLogicalSize();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const needW = Math.max(1, Math.round(w * dpr));
    const needH = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== needW || this.canvas.height !== needH) {
      this.canvas.width = needW;
      this.canvas.height = needH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.drag ? "medium" : "high";

    // Background — OmniDirector Obsidian-Teal stage
    ctx.fillStyle = "#060d0d";
    ctx.fillRect(0, 0, w, h);

    const img = this.ctrl.displayImage || this.ctrl.loadedImage;
    const geo = geoOverride || this.ctrl.getGeometry();
    const fillHex = normalizeHexColor(this.ctrl.getParam("fill", "#808080"));
    const mode = this.ctrl.activeTab;

    if (!img) {
      ctx.fillStyle = "#709390";
      ctx.font = '12px "Inter", "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(this.ctrl.imageLoadError || "选择、上传或拖入图片", w / 2, h / 2);
      ctx.restore();
      return;
    }

    if (mode === "output") {
      this._renderOutput(ctx, img, geo, fillHex);
    } else {
      this._renderInput(ctx, img, geo, fillHex);
    }

    // Active drag HUD pill
    if (this.hudText) {
      ctx.font = "600 11px sans-serif";
      const tw = ctx.measureText(this.hudText).width;
      const bw = tw + 16;
      const bh = 22;
      const bx = (w - bw) / 2;
      const by = h - bh - 8;
      ctx.fillStyle = "rgba(28, 28, 28, 0.92)";
      ctx.strokeStyle = "#5a5a5a";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#eeeeee";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(this.hudText, w / 2, by + bh / 2 + 0.5);
    }

    ctx.restore();
  }

  _drawRotatedImage(ctx, img, centerX, centerY, srcW, srcH, scale, angleDeg) {
    ctx.save();
    ctx.translate(centerX, centerY);
    if (angleDeg !== 0) {
      ctx.rotate((angleDeg * Math.PI) / 180);
    }
    ctx.drawImage(
      img,
      (-srcW * scale) / 2,
      (-srcH * scale) / 2,
      srcW * scale,
      srcH * scale
    );
    ctx.restore();
  }

  _renderOutput(ctx, img, geo, fillHex) {
    const layout = this._computeLayout(geo, "output");
    const { ox, oy, drawW, drawH, scale } = layout;

    // Outer solid fill background
    ctx.fillStyle = fillHex;
    ctx.fillRect(ox, oy, drawW, drawH);

    // Clip to placed cropped area inside output
    const placedX = ox + geo.pl * scale;
    const placedY = oy + geo.pt * scale;
    const placedW = geo.cw * scale;
    const placedH = geo.ch * scale;

    ctx.save();
    ctx.beginPath();
    ctx.rect(placedX, placedY, placedW, placedH);
    ctx.clip();

    // Rotated image origin inside output: (pl - cx, pt - cy)
    const imgCenterX = ox + (geo.pl - geo.cx + geo.rw / 2) * scale;
    const imgCenterY = oy + (geo.pt - geo.cy + geo.rh / 2) * scale;
    this._drawRotatedImage(ctx, img, imgCenterX, imgCenterY, geo.srcW, geo.srcH, scale, geo.angle);
    ctx.restore();

    // Optional feather mask visualization
    if (this.ctrl.showMaskOverlay) {
      const feather = Math.max(0, Number(this.ctrl.getParam("feather", 24)) || 0);
      const hasPad = geo.pl > 0 || geo.pt > 0 || geo.pr > 0 || geo.pb > 0 || geo.angle !== 0;
      if (hasPad) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(ox, oy, drawW, drawH);
        ctx.clip();

        // Highlight outer padded border regions
        ctx.fillStyle = "rgba(11, 140, 233, 0.32)";
        if (geo.pt > 0) ctx.fillRect(ox, oy, drawW, geo.pt * scale);
        if (geo.pb > 0) ctx.fillRect(ox, placedY + placedH, drawW, geo.pb * scale);
        if (geo.pl > 0) ctx.fillRect(ox, placedY, geo.pl * scale, placedH);
        if (geo.pr > 0) ctx.fillRect(placedX + placedW, placedY, geo.pr * scale, placedH);

        // Visualize feather band inset along padded edges
        if (feather > 0) {
          const fw = Math.min(Math.min(placedW, placedH) / 2, feather * scale);
          ctx.strokeStyle = "rgba(96, 165, 250, 0.72)";
          ctx.lineWidth = Math.max(1.5, fw);
          ctx.strokeRect(
            placedX + fw / 2,
            placedY + fw / 2,
            Math.max(0, placedW - fw),
            Math.max(0, placedH - fw)
          );
        }
        ctx.restore();
      }
    }

    // Crisp frame border
    ctx.strokeStyle = "rgba(210, 210, 210, 0.4)";
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, drawW - 1, drawH - 1);
  }

  _renderInput(ctx, img, geo, fillHex) {
    const layout = this._computeLayout(geo, "input");
    const { outerRect, cropRect, cropHandles, padHandles, rotateHandle, scale } = layout;

    const imgCenterX = layout.toX(geo.rw / 2);
    const imgCenterY = layout.toY(geo.rh / 2);

    // 1. Diagonal hatch inside outer padded canvas (cached per fill color)
    const hatch = this._getHatchPattern(fillHex);
    ctx.fillStyle = hatch || "#525252";
    ctx.fillRect(outerRect.x, outerRect.y, outerRect.w, outerRect.h);

    // 2. Dimmed full rotated image (shows cropped-away portion clearly)
    if (geo.cw < geo.rw || geo.ch < geo.rh) {
      ctx.save();
      ctx.globalAlpha = 0.24;
      this._drawRotatedImage(ctx, img, imgCenterX, imgCenterY, geo.srcW, geo.srcH, scale, geo.angle);
      ctx.restore();
    }

    // 3. Active cropped portion of rotated image
    ctx.save();
    ctx.beginPath();
    ctx.rect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    ctx.clip();
    this._drawRotatedImage(ctx, img, imgCenterX, imgCenterY, geo.srcW, geo.srcH, scale, geo.angle);
    ctx.restore();

    // 4. Rule-of-thirds guide lines while dragging crop or rotation
    if (this.drag && (this.drag.kind === "crop" || this.drag.kind === "rotate")) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        const gx = cropRect.x + (cropRect.w * i) / 3;
        const gy = cropRect.y + (cropRect.h * i) / 3;
        ctx.beginPath();
        ctx.moveTo(gx, cropRect.y);
        ctx.lineTo(gx, cropRect.y + cropRect.h);
        ctx.moveTo(cropRect.x, gy);
        ctx.lineTo(cropRect.x + cropRect.w, gy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Minimalist Green outer outpaint frame (dashed subtle hairline)
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(34, 197, 94, 0.58)";
    ctx.lineWidth = 1;
    ctx.strokeRect(outerRect.x + 0.5, outerRect.y + 0.5, outerRect.w - 1, outerRect.h - 1);
    ctx.restore();

    // 6. Minimalist Blue crop border (crisp solid hairline)
    ctx.save();
    ctx.strokeStyle = "rgba(59, 158, 255, 0.88)";
    ctx.lineWidth = 1.25;
    ctx.strokeRect(cropRect.x + 0.5, cropRect.y + 0.5, cropRect.w - 1, cropRect.h - 1);
    ctx.restore();

    // 7. Minimalist Blue crop handles (clean corner dots + slim edge pills)
    const drawPill = (x, y, pw, ph, fill, stroke) => {
      ctx.save();
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(x - pw / 2, y - ph / 2, pw, ph, Math.min(pw, ph) / 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
    for (const [key, pt] of Object.entries(cropHandles)) {
      const active = this.hoverHandle === key || this.drag?.handle === key;
      const fill = active ? "#7cc4ff" : "#3b9eff";
      const stroke = "#0d1a26";
      if (key === "n" || key === "s") {
        drawPill(pt.x, pt.y, active ? 16 : 13, active ? 4.5 : 3.6, fill, stroke);
      } else if (key === "e" || key === "w") {
        drawPill(pt.x, pt.y, active ? 4.5 : 3.6, active ? 16 : 13, fill, stroke);
      } else {
        const r = active ? 4.4 : 3.5;
        ctx.save();
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 8. Minimalist Green outer outpaint corner brackets (slim rounded L-ticks)
    const drawCornerBracket = (key, pt, dxDir, dyDir) => {
      const active = this.hoverHandle === key || this.drag?.handle === key;
      const arm = active ? 10 : 8.5;
      ctx.save();
      ctx.strokeStyle = active ? "#4ade80" : "#22c55e";
      ctx.lineWidth = active ? 2.6 : 2.1;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pt.x + dxDir * arm, pt.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.lineTo(pt.x, pt.y + dyDir * arm);
      ctx.stroke();
      ctx.restore();
    };
    drawCornerBracket("pad-nw", padHandles["pad-nw"], 1, 1);
    drawCornerBracket("pad-ne", padHandles["pad-ne"], -1, 1);
    drawCornerBracket("pad-sw", padHandles["pad-sw"], 1, -1);
    drawCornerBracket("pad-se", padHandles["pad-se"], -1, -1);

    // 9. Minimalist Green outer edge pills (slim rounded capsules)
    for (const key of ["pad-n", "pad-s", "pad-w", "pad-e"]) {
      const pt = padHandles[key];
      const active = this.hoverHandle === key || this.drag?.handle === key;
      const fill = active ? "#4ade80" : "#22c55e";
      const stroke = "#091f12";
      if (key === "pad-n" || key === "pad-s") {
        drawPill(pt.x, pt.y, active ? 16 : 13, active ? 4.4 : 3.5, fill, stroke);
      } else {
        drawPill(pt.x, pt.y, active ? 4.4 : 3.5, active ? 16 : 13, fill, stroke);
      }
    }

    // 10. Minimalist glass circular rotation handle
    const rotActive = this.hoverHandle === "rotate" || this.drag?.handle === "rotate";
    const rr = rotActive ? rotateHandle.r + 0.8 : rotateHandle.r - 0.5;
    ctx.save();
    ctx.fillStyle = rotActive ? "rgba(59, 158, 255, 0.92)" : "rgba(30, 32, 36, 0.92)";
    ctx.strokeStyle = rotActive ? "#ffffff" : "rgba(255, 255, 255, 0.32)";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(rotateHandle.x, rotateHandle.y, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Clean minimalist circular arrow icon
    ctx.strokeStyle = "#f2f4f7";
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(rotateHandle.x, rotateHandle.y, rr * 0.48, -Math.PI * 0.75, Math.PI * 0.75);
    ctx.stroke();
    const tipA = Math.PI * 0.75;
    const tx = rotateHandle.x + Math.cos(tipA) * rr * 0.48;
    const ty = rotateHandle.y + Math.sin(tipA) * rr * 0.48;
    ctx.beginPath();
    ctx.moveTo(tx - 2.3, ty - 1.8);
    ctx.lineTo(tx, ty + 0.5);
    ctx.lineTo(tx + 2.6, ty - 1.4);
    ctx.stroke();
    ctx.restore();
  }
}

class FormlessCanvasController {
  constructor(node) {
    this.node = node;
    this.activeTab = "input";
    this.fitMode = "pad"; // "crop" | "pad"
    this.portrait = false;
    this.aspectLocked = false;
    this.lockedRatio = 1;
    this.panelCollapsed = false;
    this.showMaskOverlay = false;
    this.showNativeWidgets = false;
    this._measuredHeight = 0;

    this.loadedImage = null;
    this.loadedRgbImage = null;
    this.displayImage = null;
    this.loadedImageKey = "";
    this._applyingTransform = false;
    this.imageLoadError = "";
    this.srcW = 512;
    this.srcH = 512;
    this.surfaces = new Set();
    this.modal = null;
    this.maskModal = null;
    this._syncingFromUi = false;
    this._widgetMap = new Map();
    this._cachedChromeHeight = 0;
    this._lastPortrait = null;
    this._lastAspectLocked = null;
    this._lastMatchedRatio = undefined;
    this._lastDimsMain = "";
    this._lastDimsMeta = "";
    this._lastDimsScaled = "";
    this._lastScaleHint = "";

    applyFormlessNodeTheme(node);
    this._buildInlineUI();
    this._setupWidgets();
    this._setupResizeObserver();
    this.syncFromWidgets(false);
    // Defer initial image fetch until after LiteGraph's configure() runs on workflow load,
    // avoiding a wasted load of files[0] (and stale dimensions) before the saved image is applied.
    this._initLoadTimer = setTimeout(() => {
      this._initLoadTimer = null;
      this.syncFromWidgets(true);
    }, 0);
  }

  getWidget(name) {
    let w = this._widgetMap.get(name);
    if (w) return w;
    w = this.node.widgets?.find((item) => item.name === name) || null;
    if (w) this._widgetMap.set(name, w);
    return w;
  }

  getParam(name, fallback) {
    const w = this.getWidget(name);
    if (!w) return fallback;
    return w.value ?? fallback;
  }

  isInputLinked(name) {
    const slot = this.node.inputs?.find((inp) => inp.name === name);
    return Boolean(slot && slot.link != null);
  }

  getEffectiveMegapixels() {
    if (this.isInputLinked("megapixels") && this.node.graph) {
      const slot = this.node.inputs.find((inp) => inp.name === "megapixels");
      const link = this.node.graph.links?.[slot?.link];
      const origin = link ? this.node.graph.getNodeById?.(link.origin_id) : null;
      const val = origin?.widgets?.[0]?.value;
      if (Number.isFinite(Number(val)) && Number(val) > 0) {
        return Number(val);
      }
    }
    return Number(this.getParam("megapixels", 16)) || 16;
  }

  getGeometry() {
    return computeGeometry(this.srcW, this.srcH, {
      rotation: this.getParam("rotation", 0),
      aspect: this.getParam("aspect", "自由"),
      x: this.getParam("x", 0),
      y: this.getParam("y", 0),
      width: this.getParam("width", 0),
      height: this.getParam("height", 0),
      left: this.getParam("left", 0),
      top: this.getParam("top", 0),
      right: this.getParam("right", 0),
      bottom: this.getParam("bottom", 0),
      multiple: this.getParam("multiple", 1),
      scale: this.getParam("scale", true),
      megapixels: this.getEffectiveMegapixels(),
      steps: this.getParam("steps", 32),
    });
  }

  applyDragPatch(patch, dirtyKeys) {
    this._syncingFromUi = true;
    try {
      for (const [key, value] of Object.entries(patch)) {
        const w = this.getWidget(key);
        if (!w) continue;
        if (w.value !== value) {
          w.value = value;
          dirtyKeys?.add(key);
        }
      }
    } finally {
      this._syncingFromUi = false;
    }

    const geo = this.getGeometry();
    this._refreshDragMetrics(geo);
    return geo;
  }

  commitDrag(dirtyKeys) {
    if (dirtyKeys && dirtyKeys.size > 0) {
      this._syncingFromUi = true;
      try {
        for (const key of dirtyKeys) {
          const w = this.getWidget(key);
          if (!w) continue;
          try {
            w.callback?.(w.value, app.canvas, this.node);
          } catch {
            // Keep UI responsive even if a callback throws
          }
        }
      } finally {
        this._syncingFromUi = false;
      }
    }
    this.refreshUI();
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  applyPatch(patch, reloadImage = false) {
    this._syncingFromUi = true;
    try {
      for (const [key, value] of Object.entries(patch)) {
        const w = this.getWidget(key);
        if (!w) continue;
        if (w.value !== value) {
          const prevValue = w.value;
          w.value = value;
          try {
            w.callback?.(value, app.canvas, this.node);
          } catch {
            // Keep UI responsive even if a callback throws
          }
          try {
            // Notify ComfyUI frontend hooks (e.g. clearWidgetRelatedErrors for missingMedia red outline)
            this.node.onWidgetChanged?.(w.name, value, prevValue, w);
          } catch {
            // Ignore third-party hook errors
          }
        }
      }
    } finally {
      this._syncingFromUi = false;
    }

    if (reloadImage) {
      this.loadCurrentImage(true);
    }
    this.refreshUI();
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  _registerImageValue(val) {
    if (!val) return;
    const imgWidget = this.getWidget("image");
    const list = imgWidget?.options?.values;
    if (Array.isArray(list) && !list.includes(val)) {
      list.unshift(val);
    }
  }

  _setupWidgets() {
    // Suppress duplicate native image preview beneath our DOM widget,
    // while keeping node.imgs intact, syncing DOM widget bounds, & detecting clipspace mask saves.
    this.node.previewMediaType = "image";
    this.node.setSizeForImage = () => {};
    this.node.onDrawBackground = () => {
      this._syncDomWidgetBounds();
      const curImg = String(this.getParam("image", "") || "");
      if (curImg !== this.loadedImageKey) {
        this.syncFromWidgets(true);
      }
    };

    const pruneUnusedInputs = () => {
      if (!Array.isArray(this.node.inputs)) return;
      let removed = false;
      for (let i = this.node.inputs.length - 1; i >= 0; i--) {
        const slot = this.node.inputs[i];
        if (slot && slot.link == null) {
          this.node.removeInput(i);
          removed = true;
        }
      }
      if (removed) this.node.graph?.setDirtyCanvas?.(true, true);
    };
    this._pruneUnusedOptionalInputs = pruneUnusedInputs;

    const hideNative = () => {
      for (const w of this.node.widgets || []) {
        if (w.name === "formless_canvas_ui") continue;
        if (WIDGET_NAMES.includes(w.name) || w.type === "button" || w.name === "upload") {
          w.hidden = !this.showNativeWidgets;
        }
      }
    };
    this._applyNativeVisibility = hideNative;

    // Wrap native widget callbacks so external changes (e.g. controls.js, undo) update UI
    for (const name of WIDGET_NAMES) {
      const w = this.getWidget(name);
      if (!w || w._flcWrapped) continue;
      w._flcWrapped = true;
      const orig = w.callback;
      w.callback = (...args) => {
        const res = orig?.apply(w, args);
        if (!this._syncingFromUi) {
          this.syncFromWidgets(name === "image");
        }
        return res;
      };
    }

    pruneUnusedInputs();
    hideNative();

    // Add DOM widget (non-serialized!) — intentionally omit computeSize so LiteGraph's
    // _arrangeWidgets uses computeLayoutSize() + distributeSpace() to auto-fit BOTH width & height!
    const domWidget = this.node.addDOMWidget("formless_canvas_ui", "formless_canvas_ui", this.root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => this._minContentHeight(),
      onDraw: () => this._syncDomWidgetBounds(),
      afterResize: () => {
        this._invalidateChromeHeight();
        for (const s of this.surfaces) s.invalidateLogicalSize();
        this._syncDomWidgetBounds();
        this.renderAll();
      },
    });
    domWidget.serialize = false;
    if (domWidget.options) domWidget.options.serialize = false;
    delete domWidget.computeSize;
    domWidget.computeLayoutSize = () => ({
      minWidth: 366,
      minHeight: this._minContentHeight(),
    });
    this.domWidget = domWidget;

    // Hook lifecycle methods
    const origResize = this.node.onResize;
    this.node.onResize = (size) => {
      const r = origResize?.call(this.node, size);
      const minW = 366;
      const minH = this._minNodeHeight();
      if (size) {
        if (size[0] < minW) size[0] = minW;
        if (size[1] < minH) size[1] = minH;
      }
      this._invalidateChromeHeight();
      for (const s of this.surfaces) s.invalidateLogicalSize();
      this._syncDomWidgetBounds(size);
      requestAnimationFrame(() => {
        this._syncDomWidgetBounds();
        this.renderAll();
      });
      return r;
    };

    const origConfigure = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origConfigure?.apply(this.node, args);
      if (this._initLoadTimer) {
        clearTimeout(this._initLoadTimer);
        this._initLoadTimer = null;
      }
      setTimeout(() => {
        applyFormlessNodeTheme(this.node);
        this._pruneUnusedOptionalInputs?.();
        this._applyNativeVisibility?.();
        this.syncFromWidgets(true);
        this._scheduleHeightSync(true);
      }, 0);
      return r;
    };

    const origConn = this.node.onConnectionsChange;
    this.node.onConnectionsChange = (...args) => {
      const r = origConn?.apply(this.node, args);
      setTimeout(() => this._pruneUnusedOptionalInputs?.(), 0);
      this.refreshUI();
      return r;
    };

    const origMenu = this.node.getExtraMenuOptions;
    this.node.getExtraMenuOptions = (canvas, options) => {
      origMenu?.call(this.node, canvas, options);
      options.push(null, {
        content: this.showNativeWidgets ? "隐藏原生参数控件" : "显示原生参数控件",
        callback: () => {
          this.showNativeWidgets = !this.showNativeWidgets;
          this._applyNativeVisibility?.();
          this._invalidateChromeHeight();
          this._scheduleHeightSync(false);
        },
      });
    };

    const origRemoved = this.node.onRemoved;
    this.node.onRemoved = (...args) => {
      this.destroy();
      return origRemoved?.apply(this.node, args);
    };

    this._scheduleHeightSync(true);
    setTimeout(() => {
      this._pruneUnusedOptionalInputs?.();
      this._applyNativeVisibility?.();
      this._scheduleHeightSync(true);
    }, 60);
  }

  _invalidateChromeHeight() {
    this._cachedChromeHeight = 0;
    this._lastBoundsSig = "";
  }

  _chromeHeight() {
    if (this._cachedChromeHeight > 0) return this._cachedChromeHeight;
    // Measure non-stage sections (top bar + dims + panel + actions) dynamically
    const topH = this.topCardEl?.offsetHeight || 43;
    const dimsH = this.dimsEl?.offsetHeight || 27;
    const panelH = this.panel?.offsetHeight || (this.panelCollapsed ? 30 : 210 + (this.getParam("scale", true) ? 52 : 0));
    const actH = this.actionsEl?.offsetHeight || 43;
    const total = topH + dimsH + panelH + actH + 14;
    if (this.topCardEl?.offsetHeight > 0 && this.panel?.offsetHeight > 0) {
      this._cachedChromeHeight = total;
    }
    return total;
  }

  _minContentHeight() {
    return this._chromeHeight() + 186;
  }

  _defaultContentHeight() {
    return this._chromeHeight() + 226;
  }

  _topSlotOffset() {
    const topSlots = Math.max(
      this.node.outputs?.length || 0,
      (this.node.inputs || []).filter((i) => !i.widget || i.link != null).length
    );
    const estTop = Math.max(topSlots * 22 + 12, 46);
    return typeof this.domWidget?.last_y === "number" && this.domWidget.last_y > 10
      ? this.domWidget.last_y
      : estTop;
  }

  _minNodeHeight() {
    const nativeExtra = this.showNativeWidgets ? 440 : 0;
    return Math.ceil(this._topSlotOffset() + this._minContentHeight() + nativeExtra + 16);
  }

  _scheduleHeightSync(keepLarger = true) {
    if (this._heightSyncQueued) return;
    this._heightSyncQueued = true;
    requestAnimationFrame(() => {
      this._heightSyncQueued = false;
      this._updateNodeSize(keepLarger);
    });
  }

  _syncDomWidgetBounds(sizeOverride) {
    if (!this.domWidget || !this.node) return;
    const sz = sizeOverride || this.node.size;
    if (!sz) return;
    const w = Math.max(366, sz[0]);
    const h = sz[1];
    const hasY = typeof this.domWidget.y === "number" && this.domWidget.y > 0;
    const sig = `${w}|${h}|${hasY ? this.domWidget.y : -1}|${this._cachedChromeHeight}`;
    if (sig === this._lastBoundsSig && this._cachedChromeHeight > 0) return;
    this._lastBoundsSig = sig;
    const topY = hasY ? this.domWidget.y : this._topSlotOffset();
    const availH = Math.max(this._minContentHeight(), h - topY);
    if (this.domWidget.width !== w) this.domWidget.width = w;
    if (this.domWidget.computedHeight !== availH) this.domWidget.computedHeight = availH;
  }

  _updateNodeSize(keepLarger = false) {
    const nativeExtra = this.showNativeWidgets ? 440 : 0;
    const targetH = Math.ceil(this._topSlotOffset() + this._defaultContentHeight() + nativeExtra + 16);
    const minW = 380;
    const curW = this.node.size?.[0] || minW;
    const curH = this.node.size?.[1] || targetH;
    const nextW = Math.max(minW, curW);
    const nextH = keepLarger ? Math.max(curH, targetH) : targetH;
    if (Math.abs(curW - nextW) > 1 || Math.abs(curH - nextH) > 2) {
      this.node.setSize?.([nextW, nextH]);
      this.node.graph?.setDirtyCanvas?.(true, true);
    }
    this._syncDomWidgetBounds([nextW, nextH]);
    requestAnimationFrame(() => {
      this._syncDomWidgetBounds();
      this.renderAll();
    });
  }

  _setupResizeObserver() {
    if (typeof ResizeObserver === "undefined") return;
    this._ro = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry?.contentRect) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w > 0 && h > 0) {
          this.inlineSurface?.updateLogicalSize(w, h);
        }
      }
      this.renderAll();
    });
    this._ro.observe(this.inlineStageWrap);
  }

  destroy() {
    if (this._initLoadTimer) {
      clearTimeout(this._initLoadTimer);
      this._initLoadTimer = null;
    }
    this._closeFilePicker();
    if (this.displayImage && typeof this.displayImage.close === "function") {
      try {
        this.displayImage.close();
      } catch {}
    }
    this._ro?.disconnect();
    this.closeQuickMaskModal();
    for (const s of this.surfaces) s.destroy();
    this.surfaces.clear();
  }

  _buildInlineUI() {
    const root = document.createElement("div");
    root.className = "flc-root";
    // Stop LiteGraph from intercepting left-click/drags inside our controls,
    // while letting right-click bubble so ComfyUI's node context menu still works.
    for (const evt of ["pointerdown", "mousedown"]) {
      root.addEventListener(evt, (e) => {
        if (e.button !== 2) e.stopPropagation();
      });
    }
    for (const evt of ["click", "dblclick"]) {
      root.addEventListener(evt, (e) => e.stopPropagation());
    }
    this.root = root;

    const inner = document.createElement("div");
    inner.className = "flc-inner";
    this.inner = inner;
    root.appendChild(inner);

    // --- Top Card: File Selector + Upload (+) + Open Full Editor ---
    const topCard = document.createElement("div");
    topCard.className = "flc-card";
    topCard.style.flexShrink = "0";
    this.topCardEl = topCard;

    const fileRow = document.createElement("div");
    fileRow.className = "flc-file-row";

    this.fileSelect = document.createElement("button");
    this.fileSelect.type = "button";
    this.fileSelect.className = "flc-select flc-select-btn";
    this.fileSelectLabel = document.createElement("span");
    this.fileSelectLabel.className = "flc-select-label";
    this.fileSelectLabel.textContent = "(无图片)";
    const fileCaret = document.createElement("span");
    fileCaret.className = "flc-select-caret";
    fileCaret.textContent = "▾";
    this.fileSelect.append(this.fileSelectLabel, fileCaret);
    this.fileSelect.addEventListener("click", (e) => {
      e.stopPropagation();
      this._toggleFilePicker();
    });

    this.fileInput = document.createElement("input");
    this.fileInput.type = "file";
    this.fileInput.accept = "image/png,image/jpeg,image/webp,image/bmp,image/tiff,image/gif";
    this.fileInput.style.display = "none";
    this.fileInput.addEventListener("change", async () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = "";
      if (file) await this.uploadImageFile(file);
    });

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "flc-btn flc-btn-icon";
    uploadBtn.innerHTML = SVG_PLUS;
    uploadBtn.title = "加载 / 上传本地图片";
    uploadBtn.addEventListener("click", () => this.fileInput.click());

    fileRow.append(this.fileSelect, uploadBtn, this.fileInput);
    topCard.appendChild(fileRow);
    inner.appendChild(topCard);

    // --- Interactive Canvas Stage ---
    this.inlineStageWrap = document.createElement("div");
    this.inlineStageWrap.className = "flc-stage-wrap";
    this._bindDropTarget(this.inlineStageWrap);

    this.inlineCanvas = document.createElement("canvas");
    this.inlineCanvas.className = "flc-canvas";
    this.inlineStageWrap.appendChild(this.inlineCanvas);

    this.inlineSurface = new InteractiveCanvasSurface(this.inlineCanvas, this, {
      allowZoomPan: true,
      margin: 30,
    });
    this.surfaces.add(this.inlineSurface);
    inner.appendChild(this.inlineStageWrap);

    // --- Live Dimensions Line ---
    this.dimsEl = document.createElement("div");
    this.dimsEl.className = "flc-dims";
    this.dimsMainEl = document.createElement("strong");
    this.dimsMetaEl = document.createTextNode("");
    this.dimsScaledEl = document.createElement("span");
    this.dimsScaledEl.className = "flc-scaled-tag";
    this.dimsScaledEl.style.display = "none";
    this.dimsEl.append(this.dimsMainEl, this.dimsMetaEl, this.dimsScaledEl);
    inner.appendChild(this.dimsEl);

    // --- Collapsible Panel: 裁剪、扩边与缩放 ---
    this.panel = document.createElement("div");
    this.panel.className = "flc-panel";

    const panelHeader = document.createElement("div");
    panelHeader.className = "flc-panel-header";
    panelHeader.addEventListener("click", () => {
      this.panelCollapsed = !this.panelCollapsed;
      this.panel.classList.toggle("is-collapsed", this.panelCollapsed);
      this._invalidateChromeHeight();
      this._scheduleHeightSync(false);
    });

    const titleWrap = document.createElement("span");
    titleWrap.className = "flc-panel-title";
    titleWrap.innerHTML = `<span class="flc-caret">▾</span><span>裁剪、扩边与缩放</span>`;

    panelHeader.appendChild(titleWrap);

    const panelBody = document.createElement("div");
    panelBody.className = "flc-panel-body";

    // Row 1: Aspect header + Fit Mode (裁剪 | 扩边)
    const ratioHeadRow = document.createElement("div");
    ratioHeadRow.className = "flc-row";

    const ratioLblGroup = document.createElement("div");
    ratioLblGroup.className = "flc-label-group";
    const ratioMainLbl = document.createElement("span");
    ratioMainLbl.textContent = "画面比例";
    this.ratioModeLabel = document.createElement("span");
    this.ratioModeLabel.className = "flc-sub-label";
    this.ratioModeLabel.textContent = "自由";
    ratioLblGroup.append(ratioMainLbl, this.ratioModeLabel);

    const fitWrap = document.createElement("div");
    fitWrap.className = "flc-label-group";
    const fitLbl = document.createElement("span");
    fitLbl.className = "flc-sub-label";
    fitLbl.textContent = "适应比例";
    const fitSeg = document.createElement("div");
    fitSeg.className = "flc-seg";
    this.fitCropBtn = document.createElement("button");
    this.fitCropBtn.type = "button";
    this.fitCropBtn.className = "flc-seg-btn";
    this.fitCropBtn.textContent = "裁剪";
    this.fitCropBtn.addEventListener("click", () => this.setFitMode("crop"));
    this.fitPadBtn = document.createElement("button");
    this.fitPadBtn.type = "button";
    this.fitPadBtn.className = "flc-seg-btn is-pad is-active";
    this.fitPadBtn.textContent = "扩边";
    this.fitPadBtn.addEventListener("click", () => this.setFitMode("pad"));
    fitSeg.append(this.fitCropBtn, this.fitPadBtn);
    fitWrap.append(fitLbl, fitSeg);
    ratioHeadRow.append(ratioLblGroup, fitWrap);
    panelBody.appendChild(ratioHeadRow);

    // Row 2: Orientation + 5 Ratio Buttons + Lock
    this.ratioBar = document.createElement("div");
    this.ratioBar.className = "flc-ratio-bar";

    this.orientBtn = document.createElement("button");
    this.orientBtn.type = "button";
    this.orientBtn.className = "flc-ratio-btn";
    this.orientBtn.title = "切换横屏/竖屏比例";
    this.orientBtn.innerHTML = SVG_ORIENT_LANDSCAPE;
    this.orientBtn.addEventListener("click", () => this.toggleOrientation());
    this.ratioBar.appendChild(this.orientBtn);

    this.ratioButtons = [];
    for (let i = 0; i < 5; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "flc-ratio-btn";
      btn.addEventListener("click", () => {
        const list = this.portrait ? ASPECT_PRESETS_PORTRAIT : ASPECT_PRESETS_LANDSCAPE;
        const preset = list[i];
        this.applyAspectPreset(preset.w / preset.h);
      });
      this.ratioButtons.push(btn);
      this.ratioBar.appendChild(btn);
    }

    this.lockBtn = document.createElement("button");
    this.lockBtn.type = "button";
    this.lockBtn.className = "flc-ratio-btn";
    this.lockBtn.title = "锁定当前画布比例";
    this.lockBtn.innerHTML = SVG_LOCK_OPEN;
    this.lockBtn.addEventListener("click", () => this.toggleAspectLock());
    this.ratioBar.appendChild(this.lockBtn);
    panelBody.appendChild(this.ratioBar);

    // Row 3: Align (multiple) + Center H/V
    const alignRow = document.createElement("div");
    alignRow.className = "flc-row";

    const alignGroup = document.createElement("div");
    alignGroup.className = "flc-label-group";
    alignGroup.appendChild(document.createTextNode("对齐"));
    const multBox = document.createElement("div");
    multBox.className = "flc-num-box";
    this.multipleInput = document.createElement("input");
    this.multipleInput.type = "number";
    this.multipleInput.min = "1";
    this.multipleInput.max = "4096";
    this.multipleInput.step = "1";
    this.multipleInput.className = "flc-num-input";
    this.multipleInput.addEventListener("change", () => {
      const val = Math.max(1, Math.min(4096, Math.round(Number(this.multipleInput.value) || 1)));
      this.applyPatch({ multiple: val });
    });
    const multUnit = document.createElement("span");
    multUnit.className = "flc-num-unit";
    multUnit.textContent = "PX";
    multBox.append(this.multipleInput, multUnit);
    alignGroup.appendChild(multBox);

    const centerGroup = document.createElement("div");
    centerGroup.className = "flc-label-group";
    centerGroup.appendChild(document.createTextNode("居中"));
    const centerBtns = document.createElement("div");
    centerBtns.className = "flc-center-btns";
    const centerHBtn = document.createElement("button");
    centerHBtn.type = "button";
    centerHBtn.className = "flc-sm-icon-btn";
    centerHBtn.title = "水平居中（均分左右裁切与补边）";
    centerHBtn.innerHTML = SVG_CENTER_H;
    centerHBtn.addEventListener("click", () => {
      const g = this.getGeometry();
      this.applyPatch({ ...centerAxisHorizontal(g), aspect: "自由" });
    });
    const centerVBtn = document.createElement("button");
    centerVBtn.type = "button";
    centerVBtn.className = "flc-sm-icon-btn";
    centerVBtn.title = "垂直居中（均分上下裁切与补边）";
    centerVBtn.innerHTML = SVG_CENTER_V;
    centerVBtn.addEventListener("click", () => {
      const g = this.getGeometry();
      this.applyPatch({ ...centerAxisVertical(g), aspect: "自由" });
    });
    centerBtns.append(centerHBtn, centerVBtn);
    centerGroup.appendChild(centerBtns);
    alignRow.append(alignGroup, centerGroup);
    panelBody.appendChild(alignRow);

    // Row 4: Fill Color + Feather
    const fillRow = document.createElement("div");
    fillRow.className = "flc-row";

    const fillGroup = document.createElement("div");
    fillGroup.className = "flc-label-group";
    fillGroup.appendChild(document.createTextNode("填充"));
    this.colorSwatchBtn = document.createElement("div");
    this.colorSwatchBtn.className = "flc-color-btn";
    this.colorInput = document.createElement("input");
    this.colorInput.type = "color";
    this.colorInput.addEventListener("input", () => {
      this.applyPatch({ fill: this.colorInput.value.toLowerCase() });
    });
    this.colorSwatchBtn.appendChild(this.colorInput);
    fillGroup.appendChild(this.colorSwatchBtn);

    const featherGroup = document.createElement("div");
    featherGroup.className = "flc-label-group";
    featherGroup.appendChild(document.createTextNode("羽化"));
    const featherBox = document.createElement("div");
    featherBox.className = "flc-num-box";
    this.featherInput = document.createElement("input");
    this.featherInput.type = "number";
    this.featherInput.min = "0";
    this.featherInput.max = "4096";
    this.featherInput.step = "1";
    this.featherInput.className = "flc-num-input";
    this.featherInput.addEventListener("change", () => {
      const val = Math.max(0, Math.min(4096, Math.round(Number(this.featherInput.value) || 0)));
      this.applyPatch({ feather: val });
    });
    const featherUnit = document.createElement("span");
    featherUnit.className = "flc-num-unit";
    featherUnit.textContent = "PX";
    featherBox.append(this.featherInput, featherUnit);
    featherGroup.appendChild(featherBox);

    fillRow.append(fillGroup, featherGroup);
    panelBody.appendChild(fillRow);

    // Row 5: Scale Toggle (关 | 开) + Expandable Scale Sub-row
    const scaleRow = document.createElement("div");
    scaleRow.className = "flc-row";
    const scaleGroup = document.createElement("div");
    scaleGroup.className = "flc-label-group";
    scaleGroup.appendChild(document.createTextNode("缩放"));
    const scaleSeg = document.createElement("div");
    scaleSeg.className = "flc-seg";
    this.scaleOffBtn = document.createElement("button");
    this.scaleOffBtn.type = "button";
    this.scaleOffBtn.className = "flc-seg-btn";
    this.scaleOffBtn.textContent = "关";
    this.scaleOffBtn.addEventListener("click", () => {
      this.applyPatch({ scale: false });
      this._invalidateChromeHeight();
      this._scheduleHeightSync(false);
    });
    this.scaleOnBtn = document.createElement("button");
    this.scaleOnBtn.type = "button";
    this.scaleOnBtn.className = "flc-seg-btn";
    this.scaleOnBtn.textContent = "开";
    this.scaleOnBtn.addEventListener("click", () => {
      this.applyPatch({ scale: true });
      this._invalidateChromeHeight();
      this._scheduleHeightSync(false);
    });
    scaleSeg.append(this.scaleOffBtn, this.scaleOnBtn);
    scaleGroup.appendChild(scaleSeg);

    this.scaleHint = document.createElement("span");
    this.scaleHint.className = "flc-sub-label";
    scaleRow.append(scaleGroup, this.scaleHint);
    panelBody.appendChild(scaleRow);

    // Scale detail fields (megapixels, method, steps)
    this.scaleDetails = document.createElement("div");
    this.scaleDetails.className = "flc-scale-details";

    const mpField = document.createElement("div");
    mpField.className = "flc-mini-field";
    const mpLbl = document.createElement("label");
    mpLbl.innerHTML = `<span>百万像素</span>`;
    this.mpLinkedBadge = document.createElement("span");
    this.mpLinkedBadge.className = "flc-linked-tag";
    this.mpLinkedBadge.textContent = "已连线";
    this.mpLinkedBadge.style.display = "none";
    mpLbl.appendChild(this.mpLinkedBadge);
    this.mpInput = document.createElement("input");
    this.mpInput.type = "number";
    this.mpInput.min = "0.01";
    this.mpInput.max = "128";
    this.mpInput.step = "0.5";
    this.mpInput.className = "flc-mini-input";
    this.mpInput.addEventListener("change", () => {
      const val = Math.max(0.01, Math.min(128, Number(this.mpInput.value) || 16));
      this.applyPatch({ megapixels: val });
    });
    mpField.append(mpLbl, this.mpInput);

    const methodField = document.createElement("div");
    methodField.className = "flc-mini-field";
    const methodLbl = document.createElement("label");
    methodLbl.textContent = "插值算法";
    this.methodSelect = document.createElement("select");
    this.methodSelect.className = "flc-mini-select";
    for (const m of METHOD_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = m.value;
      opt.textContent = m.label;
      this.methodSelect.appendChild(opt);
    }
    this.methodSelect.addEventListener("change", () => {
      this.applyPatch({ method: this.methodSelect.value });
    });
    methodField.append(methodLbl, this.methodSelect);

    const stepsField = document.createElement("div");
    stepsField.className = "flc-mini-field";
    const stepsLbl = document.createElement("label");
    stepsLbl.textContent = "步长";
    this.stepsInput = document.createElement("input");
    this.stepsInput.type = "number";
    this.stepsInput.min = "1";
    this.stepsInput.max = "256";
    this.stepsInput.step = "1";
    this.stepsInput.className = "flc-mini-input";
    this.stepsInput.addEventListener("change", () => {
      const val = Math.max(1, Math.min(256, Math.round(Number(this.stepsInput.value) || 32)));
      this.applyPatch({ steps: val });
    });
    stepsField.append(stepsLbl, this.stepsInput);

    this.scaleDetails.append(mpField, methodField, stepsField);
    panelBody.appendChild(this.scaleDetails);

    this.panel.append(panelHeader, panelBody);
    inner.appendChild(this.panel);

    // --- Bottom Action Bar ---
    const actions = document.createElement("div");
    actions.className = "flc-actions";
    this.actionsEl = actions;

    this.maskBtn = document.createElement("button");
    this.maskBtn.type = "button";
    this.maskBtn.className = "flc-btn";
    this.maskBtn.title = "打开遮罩编辑器";
    this.maskBtn.innerHTML = `${SVG_MASK_BRUSH}<span>遮罩</span>`;
    this.maskBtn.addEventListener("click", () => this.openMaskEditor());

    const clearMaskBtn = document.createElement("button");
    clearMaskBtn.type = "button";
    clearMaskBtn.className = "flc-btn flc-btn-icon";
    clearMaskBtn.title = "清空当前图片遮罩";
    clearMaskBtn.innerHTML = SVG_BROOM;
    clearMaskBtn.addEventListener("click", () => this.clearImageMask());

    const resetCropBtn = document.createElement("button");
    resetCropBtn.type = "button";
    resetCropBtn.className = "flc-btn";
    resetCropBtn.textContent = "重置裁剪";
    resetCropBtn.addEventListener("click", () => this.resetCropOnly());

    const resetAllBtn = document.createElement("button");
    resetAllBtn.type = "button";
    resetAllBtn.className = "flc-btn";
    resetAllBtn.textContent = "重置";
    resetAllBtn.addEventListener("click", () => this.resetAll());

    actions.append(this.maskBtn, clearMaskBtn, resetCropBtn, resetAllBtn);
    inner.appendChild(actions);
  }

  _bindDropTarget(el) {
    el.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add("is-drop-hover");
      }
    });
    el.addEventListener("dragleave", () => el.classList.remove("is-drop-hover"));
    el.addEventListener("drop", async (e) => {
      el.classList.remove("is-drop-hover");
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith("image/")) {
        e.preventDefault();
        e.stopPropagation();
        await this.uploadImageFile(file);
      }
    });
  }

  setActiveTab(tab) {
    this.activeTab = tab;
    this.renderAll();
  }

  setFitMode(mode) {
    this.fitMode = mode;
    this.fitCropBtn.classList.toggle("is-active", mode === "crop");
    this.fitPadBtn.classList.toggle("is-active", mode === "pad");
  }

  toggleOrientation() {
    this.portrait = !this.portrait;
    this.orientBtn.innerHTML = this.portrait ? SVG_ORIENT_PORTRAIT : SVG_ORIENT_LANDSCAPE;
    // If aspect ratio is currently locked, flip the locked ratio too and refit
    if (this.aspectLocked && Math.abs(this.lockedRatio - 1) > 0.01) {
      this.lockedRatio = 1 / this.lockedRatio;
      this.applyAspectPreset(this.lockedRatio);
      return;
    }
    this.refreshUI();
  }

  toggleAspectLock() {
    this.aspectLocked = !this.aspectLocked;
    if (this.aspectLocked) {
      const geo = this.getGeometry();
      this.lockedRatio = geo.ow / Math.max(1, geo.oh);
    }
    this.refreshUI();
  }

  applyAspectPreset(targetRatio) {
    const geo = this.getGeometry();
    const currentCrop =
      this.fitMode === "pad"
        ? { cx: geo.cx, cy: geo.cy, cw: geo.cw, ch: geo.ch }
        : null;
    const patch = fitAspectRatio(geo.rw, geo.rh, currentCrop, targetRatio, this.fitMode);
    if (this.aspectLocked) {
      this.lockedRatio = targetRatio;
    }
    this.applyPatch(patch);
  }

  resetCropOnly() {
    this.aspectLocked = false;
    this.applyPatch({
      aspect: "自由",
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
    });
  }

  resetAll() {
    this.aspectLocked = false;
    for (const s of this.surfaces) {
      s.zoom = 1;
      s.panX = 0;
      s.panY = 0;
    }
    this.applyPatch({
      rotation: 0,
      aspect: "自由",
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      feather: 24,
      multiple: 1,
      fill: "#808080",
      keep_picture: false,
    });
  }

  async uploadImageFile(file) {
    try {
      const body = new FormData();
      body.append("image", file, file.name || "upload.png");
      body.append("type", "input");
      body.append("overwrite", "false");
      const resp = await api.fetchApi("/upload/image", { method: "POST", body });
      if (!resp.ok) throw new Error(`上传失败 (${resp.status})`);
      const data = await resp.json();
      const val = data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
      this._registerImageValue(val);
      this.applyPatch({ image: val }, true);
    } catch (err) {
      app.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "图片上传失败",
        detail: err?.message || "请检查 ComfyUI 服务连接",
        life: 3000,
      });
    }
  }

  async refreshFileList() {
    try {
      const resp = await api.fetchApi(`/object_info/${TARGET_NODE}`);
      if (!resp.ok) return;
      const info = await resp.json();
      const files = info?.[TARGET_NODE]?.input?.required?.image?.[0];
      const imgWidget = this.getWidget("image");
      if (Array.isArray(files) && imgWidget?.options) {
        imgWidget.options.values = files;
        this._syncFileOptions();
      }
      this.loadCurrentImage(true);
    } catch {
      // Ignore network hiccups
    }
  }

  openMaskEditor() {
    if (this.maskModal) return;
    if (!this.loadedImage) {
      app.extensionManager?.toast?.add?.({
        severity: "warn",
        summary: "请先加载图片",
        detail: "选择或上传图片后再打开遮罩编辑器",
        life: 2500,
      });
      return;
    }

    this.maskModal = new FormlessMaskEditor({
      imageValue: this.getParam("image", ""),
      loadedRgbaImage: this.loadedImage,
      onSaved: (savedVal, meta) => {
        this._registerImageValue(savedVal);
        const patch = { image: savedVal };
        if (meta?.mode === "overlay") {
          patch.keep_picture = true;
        }
        this.applyPatch(patch, true);
      },
      onClose: () => {
        this.maskModal = null;
      },
    });
  }

  closeQuickMaskModal() {
    if (!this.maskModal) return;
    this.maskModal.close();
    this.maskModal = null;
  }

  _closeFilePicker() {
    if (!this._pickerMenu) return;
    this._pickerMenu.remove();
    this._pickerMenu = null;
    if (this._pickerOutsideHandler) {
      window.removeEventListener("pointerdown", this._pickerOutsideHandler, true);
      window.removeEventListener("keydown", this._pickerKeyHandler, true);
      this._pickerOutsideHandler = null;
      this._pickerKeyHandler = null;
    }
  }

  _toggleFilePicker() {
    if (this._pickerMenu) {
      this._closeFilePicker();
      return;
    }
    const imgWidget = this.getWidget("image");
    const values = Array.isArray(imgWidget?.options?.values) ? imgWidget.options.values : [];
    const current = String(imgWidget?.value || "");
    const allItems = values.includes(current) || !current ? values : [current, ...values];

    const menu = document.createElement("div");
    menu.className = "flc-picker-menu";
    for (const evt of ["pointerdown", "mousedown", "click", "wheel"]) {
      menu.addEventListener(evt, (e) => e.stopPropagation());
    }

    const search = document.createElement("input");
    search.type = "text";
    search.className = "flc-picker-search";
    search.placeholder = `搜索图片（共 ${allItems.length} 张）...`;

    const listEl = document.createElement("div");
    listEl.className = "flc-picker-list";
    menu.append(search, listEl);

    const PAGE_SIZE = 120;
    let shownLimit = PAGE_SIZE;

    const renderList = () => {
      const q = search.value.trim().toLowerCase();
      const matched = q ? allItems.filter((n) => String(n).toLowerCase().includes(q)) : allItems;
      const slice = matched.slice(0, shownLimit);
      const frag = document.createDocumentFragment();
      if (!slice.length) {
        const empty = document.createElement("div");
        empty.className = "flc-picker-item";
        empty.style.opacity = "0.6";
        empty.style.cursor = "default";
        empty.textContent = "无匹配图片";
        frag.appendChild(empty);
      } else {
        for (const name of slice) {
          const row = document.createElement("div");
          row.className = name === current ? "flc-picker-item is-selected" : "flc-picker-item";
          row.title = name || "(无图片)";
          const span = document.createElement("span");
          span.className = "flc-picker-item-name";
          span.textContent = name || "(无图片)";
          row.appendChild(span);
          if (name === current) {
            const chk = document.createElement("span");
            chk.textContent = "✓";
            row.appendChild(chk);
          }
          row.addEventListener("click", () => {
            this._closeFilePicker();
            if (name !== current) {
              this.applyPatch({ image: name }, true);
            }
          });
          frag.appendChild(row);
        }
        if (matched.length > slice.length) {
          const more = document.createElement("div");
          more.className = "flc-picker-more";
          more.textContent = `显示更多（剩余 ${matched.length - slice.length} 张，可直接输入关键词搜索）`;
          more.addEventListener("click", () => {
            shownLimit += PAGE_SIZE;
            renderList();
          });
          frag.appendChild(more);
        }
      }
      listEl.replaceChildren(frag);
    };

    search.addEventListener("input", () => {
      shownLimit = PAGE_SIZE;
      renderList();
    });
    renderList();

    document.body.appendChild(menu);
    const rect = this.fileSelect.getBoundingClientRect();
    const mw = Math.max(rect.width, 260);
    menu.style.width = `${Math.min(mw, 460)}px`;
    const menuH = Math.min(350, menu.offsetHeight || 330);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const top = spaceBelow >= menuH || spaceBelow >= rect.top ? rect.bottom + 4 : Math.max(8, rect.top - menuH - 4);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - Math.min(mw, 460) - 8));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
    this._pickerMenu = menu;

    this._pickerOutsideHandler = (ev) => {
      if (!menu.contains(ev.target) && !this.fileSelect.contains(ev.target)) {
        this._closeFilePicker();
      }
    };
    this._pickerKeyHandler = (ev) => {
      if (ev.key === "Escape") this._closeFilePicker();
    };
    window.addEventListener("pointerdown", this._pickerOutsideHandler, true);
    window.addEventListener("keydown", this._pickerKeyHandler, true);
    setTimeout(() => search.focus(), 0);
  }

  _syncFileOptions() {
    // O(1) label sync: never rebuilds thousands of <option> DOM nodes inside a native <select>
    const imgWidget = this.getWidget("image");
    const current = String(imgWidget?.value || "");
    const label = current || "(无图片)";
    if (this.fileSelectLabel && this.fileSelectLabel.textContent !== label) {
      this.fileSelectLabel.textContent = label;
      this.fileSelect.title = label;
    }
  }

  _createPreviewCanvas(srcImg) {
    const w = srcImg.naturalWidth || srcImg.width || 512;
    const h = srcImg.naturalHeight || srcImg.height || 512;
    const maxDim = Math.max(w, h);
    if (maxDim <= MAX_PREVIEW_DIM) return srcImg;
    const scale = MAX_PREVIEW_DIM / maxDim;
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    const cvs = document.createElement("canvas");
    cvs.width = pw;
    cvs.height = ph;
    const ctx = cvs.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(srcImg, 0, 0, pw, ph);
    return cvs;
  }

  async _buildFastPreview(srcImg) {
    const w = srcImg.naturalWidth || srcImg.width || 512;
    const h = srcImg.naturalHeight || srcImg.height || 512;
    const maxDim = Math.max(w, h);
    if (maxDim <= MAX_PREVIEW_DIM) return srcImg;
    const scale = MAX_PREVIEW_DIM / maxDim;
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    if (typeof createImageBitmap === "function") {
      try {
        return await createImageBitmap(srcImg, {
          resizeWidth: pw,
          resizeHeight: ph,
          resizeQuality: "high",
        });
      } catch {
        // Fallback to canvas resize below
      }
    }
    return this._createPreviewCanvas(srcImg);
  }

  _probeHasAlphaMask(previewSource, filename) {
    // JPEG / BMP cannot carry an alpha channel: skip probe & skip /view?channel=rgb completely!
    if (/\.(jpe?g|bmp)$/i.test(String(filename || ""))) return false;
    try {
      const sw = previewSource.width || previewSource.naturalWidth || 160;
      const sh = previewSource.height || previewSource.naturalHeight || 160;
      const probeMax = 160;
      const sc = Math.min(1, probeMax / Math.max(sw, sh));
      const pw = Math.max(1, Math.round(sw * sc));
      const ph = Math.max(1, Math.round(sh * sc));
      const tmp = document.createElement("canvas");
      tmp.width = pw;
      tmp.height = ph;
      const tctx = tmp.getContext("2d", { willReadFrequently: true });
      tctx.drawImage(previewSource, 0, 0, pw, ph);
      const data = tctx.getImageData(0, 0, pw, ph).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 254) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  _composeDisplayImage(previewCanvas, rgbaImg, rgbImg) {
    const w = rgbaImg.naturalWidth || 512;
    const h = rgbaImg.naturalHeight || 512;
    const maxDim = Math.max(w, h);
    const maskMax = 960;
    const scale = maxDim > maskMax ? maskMax / maxDim : 1;
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));

    try {
      const tmp = document.createElement("canvas");
      tmp.width = pw;
      tmp.height = ph;
      const tctx = tmp.getContext("2d", { willReadFrequently: true });
      tctx.drawImage(previewCanvas || rgbaImg, 0, 0, pw, ph);
      const alphaData = tctx.getImageData(0, 0, pw, ph).data;

      // Render crisp GPU-backed preview RGB photo with a translucent green tint over painted mask regions
      const out = document.createElement("canvas");
      out.width = pw;
      out.height = ph;
      const octx = out.getContext("2d");
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = "medium";
      octx.drawImage(rgbImg || rgbaImg, 0, 0, pw, ph);

      const maskCvs = document.createElement("canvas");
      maskCvs.width = pw;
      maskCvs.height = ph;
      const mctx = maskCvs.getContext("2d");
      const mImg = mctx.createImageData(pw, ph);
      const md = mImg.data;
      for (let i = 0; i < alphaData.length; i += 4) {
        const m = 255 - alphaData[i + 3];
        if (m > 0) {
          md[i] = 34;
          md[i + 1] = 197;
          md[i + 2] = 94;
          md[i + 3] = Math.round(m * 0.45);
        }
      }
      mctx.putImageData(mImg, 0, 0);
      octx.drawImage(maskCvs, 0, 0);
      return out;
    } catch {
      return previewCanvas || this._createPreviewCanvas(rgbaImg);
    }
  }

  _setDisplayImage(nextImg) {
    const prev = this.displayImage;
    this.displayImage = nextImg;
    if (prev && prev !== nextImg && typeof prev.close === "function") {
      try {
        prev.close();
      } catch {}
    }
  }

  loadCurrentImage(force = false) {
    const val = String(this.getParam("image", "") || "");
    if (!force && val === this.loadedImageKey && this.loadedImage) return;
    this.loadedImageKey = val;
    this.imageLoadError = "";

    const ref = parseImageRef(val);
    if (!ref || !ref.filename) {
      this.loadedImage = null;
      this.loadedRgbImage = null;
      this._setDisplayImage(null);
      this.renderAll();
      return;
    }

    const params = new URLSearchParams({
      filename: ref.filename,
      type: ref.type,
      subfolder: ref.subfolder,
    });
    if (force) params.set("t", String(Date.now()));
    const url = api.apiURL(`/view?${params.toString()}`);

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.dataset.fileUrl = url;
    img.onload = async () => {
      if (this.loadedImageKey !== val) return;
      const preview = await this._buildFastPreview(img);
      if (this.loadedImageKey !== val) {
        if (preview && preview !== img && typeof preview.close === "function") {
          try {
            preview.close();
          } catch {}
        }
        return;
      }
      this.loadedImage = img;
      this.loadedRgbImage = null;
      this._setDisplayImage(preview);
      this.srcW = img.naturalWidth || 512;
      this.srcH = img.naturalHeight || 512;
      // Keep node.imgs populated for right-click Copy/Save Image
      this.node.previewMediaType = "image";
      this.node.imgs = [img];
      this.node.imageIndex = 0;
      this.refreshUI();

      // Only fetch /view?channel=rgb & compose green mask overlay when the image ACTUALLY has transparent pixels!
      if (!this._probeHasAlphaMask(preview, ref.filename)) {
        return;
      }

      const rgbParams = new URLSearchParams(params);
      rgbParams.set("channel", "rgb");
      const rgbImg = new Image();
      rgbImg.crossOrigin = "anonymous";
      rgbImg.decoding = "async";
      rgbImg.onload = () => {
        if (this.loadedImageKey !== val) return;
        this.loadedRgbImage = rgbImg;
        requestAnimationFrame(() => {
          if (this.loadedImageKey !== val) return;
          this._setDisplayImage(this._composeDisplayImage(preview, img, rgbImg));
          this.renderAll();
        });
      };
      rgbImg.src = api.apiURL(`/view?${rgbParams.toString()}`);
    };
    img.onerror = () => {
      if (this.loadedImageKey !== val) return;
      this.loadedImage = null;
      this.loadedRgbImage = null;
      this._setDisplayImage(null);
      this.srcW = 512;
      this.srcH = 512;
      this.imageLoadError = `无法加载图片：${ref.filename}`;
      this.refreshUI();
    };
    img.src = url;
  }

  // Bake current crop, outpaint padding, and rotation into a new clipspace image
  // (preserving lossless RGB + exact alpha mask via ComfyUI's /upload/image + /upload/mask).
  async applyCanvasTransform(surface) {
    if (this._applyingTransform || !this.loadedImage) return;
    const geo = this.getGeometry();
    const fillHex = normalizeHexColor(this.getParam("fill", "#808080"));
    if (geo.ow <= 0 || geo.oh <= 0 || Math.max(geo.ow, geo.oh) > 16384) return;

    this._applyingTransform = true;
    surface?._setHud("正在应用裁剪/扩边...", true);
    surface?.render();

    try {
      const rgbSrc = this.loadedRgbImage || this.loadedImage;
      const rgbaSrc = this.loadedImage;

      const drawTransformed = (ctx, srcImg) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(geo.pl, geo.pt, geo.cw, geo.ch);
        ctx.clip();
        ctx.translate(geo.pl - geo.cx + geo.rw / 2, geo.pt - geo.cy + geo.rh / 2);
        if (geo.angle !== 0) {
          ctx.rotate((geo.angle * Math.PI) / 180);
        }
        ctx.drawImage(srcImg, -geo.srcW / 2, -geo.srcH / 2, geo.srcW, geo.srcH);
        ctx.restore();
      };

      // 1. Render crisp opaque RGB canvas (filled with fillHex in padded/rotated areas)
      const rgbCvs = document.createElement("canvas");
      rgbCvs.width = geo.ow;
      rgbCvs.height = geo.oh;
      const rctx = rgbCvs.getContext("2d");
      rctx.fillStyle = fillHex;
      rctx.fillRect(0, 0, geo.ow, geo.oh);
      drawTransformed(rctx, rgbSrc);

      // 2. Render exact alpha coverage canvas (transparent in padded areas, rotation corners, and painted masks)
      const alphaCvs = document.createElement("canvas");
      alphaCvs.width = geo.ow;
      alphaCvs.height = geo.oh;
      const actx = alphaCvs.getContext("2d", { willReadFrequently: true });
      actx.clearRect(0, 0, geo.ow, geo.oh);
      drawTransformed(actx, rgbaSrc);

      const alphaBytes = actx.getImageData(0, 0, geo.ow, geo.oh).data;
      let hasTransparency = false;
      for (let i = 3; i < alphaBytes.length; i += 4) {
        if (alphaBytes[i] < 254) {
          hasTransparency = true;
          break;
        }
      }

      // Upload lossless RGB PNG first (exact fillHex in padded/rotated areas)
      const rgbBlob = await new Promise((resolve) => rgbCvs.toBlob(resolve, "image/png"));
      const rgbForm = new FormData();
      rgbForm.append("image", rgbBlob, `clipspace-canvas-${Date.now()}.png`);
      rgbForm.append("type", "input");
      rgbForm.append("subfolder", "clipspace");
      rgbForm.append("overwrite", "false");
      const rgbResp = await api.fetchApi("/upload/image", { method: "POST", body: rgbForm });
      if (!rgbResp.ok) throw new Error(`保存图片失败 (${rgbResp.status})`);
      const rgbData = await rgbResp.json();

      let finalVal = `${rgbData.subfolder ? rgbData.subfolder + "/" : ""}${rgbData.name} [${rgbData.type || "input"}]`;

      // Merge alpha mask cleanly on the server via /upload/mask so outpainted/rotated areas carry MASK=1
      if (hasTransparency) {
        const maskBlob = await new Promise((resolve) => alphaCvs.toBlob(resolve, "image/png"));
        const maskForm = new FormData();
        maskForm.append("image", maskBlob, `clipspace-canvas-mask-${Date.now()}.png`);
        maskForm.append(
          "original_ref",
          JSON.stringify({
            filename: rgbData.name,
            subfolder: rgbData.subfolder || "",
            type: rgbData.type || "input",
          })
        );
        maskForm.append("type", "input");
        maskForm.append("subfolder", "clipspace");
        const maskResp = await api.fetchApi("/upload/mask", { method: "POST", body: maskForm });
        if (!maskResp.ok) throw new Error(`保存遮罩通道失败 (${maskResp.status})`);
        const maskData = await maskResp.json();
        finalVal = `${maskData.subfolder ? maskData.subfolder + "/" : ""}${maskData.name} [${maskData.type || "input"}]`;
      }

      this.aspectLocked = false;
      this._registerImageValue(finalVal);
      this.applyPatch(
        {
          image: finalVal,
          rotation: 0,
          aspect: "自由",
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
        },
        true
      );
      surface?._setHud(`已应用 ${geo.ow}×${geo.oh}`, false);
      surface?.render();
    } catch (err) {
      surface?._setHud("", false);
      app.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "应用画布失败",
        detail: err?.message || "请检查 ComfyUI 服务连接",
        life: 3000,
      });
    } finally {
      this._applyingTransform = false;
    }
  }

  // Clear any painted alpha mask on the current image cleanly by saving lossless opaque RGB.
  async clearImageMask() {
    if (this._applyingTransform || !this.loadedImage) return;
    const rgbaImg = this.loadedImage;
    const w = rgbaImg.naturalWidth || this.srcW || 512;
    const h = rgbaImg.naturalHeight || this.srcH || 512;

    // Quick check whether the image actually has a transparent mask
    let hasMask = false;
    try {
      const probe = document.createElement("canvas");
      probe.width = w;
      probe.height = h;
      const pctx = probe.getContext("2d", { willReadFrequently: true });
      pctx.drawImage(rgbaImg, 0, 0, w, h);
      const data = pctx.getImageData(0, 0, w, h).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 250) {
          hasMask = true;
          break;
        }
      }
    } catch {
      hasMask = true;
    }

    if (!hasMask) {
      this.inlineSurface?._setHud("当前无遮罩", false);
      this.inlineSurface?.render();
      return;
    }

    this._applyingTransform = true;
    this.inlineSurface?._setHud("正在清空遮罩...", true);
    this.inlineSurface?.render();

    try {
      const rgbSrc = this.loadedRgbImage || rgbaImg;
      const outCvs = document.createElement("canvas");
      outCvs.width = w;
      outCvs.height = h;
      const octx = outCvs.getContext("2d");
      octx.fillStyle = normalizeHexColor(this.getParam("fill", "#808080"));
      octx.fillRect(0, 0, w, h);
      octx.drawImage(rgbSrc, 0, 0, w, h);

      const blob = await new Promise((resolve) => outCvs.toBlob(resolve, "image/png"));
      const form = new FormData();
      form.append("image", blob, `clipspace-nomask-${Date.now()}.png`);
      form.append("type", "input");
      form.append("subfolder", "clipspace");
      form.append("overwrite", "false");
      const resp = await api.fetchApi("/upload/image", { method: "POST", body: form });
      if (!resp.ok) throw new Error(`清空遮罩失败 (${resp.status})`);
      const data = await resp.json();
      const savedVal = `${data.subfolder ? data.subfolder + "/" : ""}${data.name} [${data.type || "input"}]`;
      this._registerImageValue(savedVal);
      this.applyPatch({ image: savedVal, keep_picture: false }, true);
      this.inlineSurface?._setHud("已清空遮罩", false);
      this.inlineSurface?.render();
    } catch (err) {
      this.inlineSurface?._setHud("", false);
      app.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "清空遮罩失败",
        detail: err?.message || "请检查 ComfyUI 服务连接",
        life: 3000,
      });
    } finally {
      this._applyingTransform = false;
    }
  }

  syncFromWidgets(reloadImage = false) {
    this._syncFileOptions();
    if (reloadImage) {
      this.loadCurrentImage(false);
    }
    this.refreshUI();
  }

  _refreshDragMetrics(geo) {
    if (this.imageLoadError) {
      if (this._lastDimsMain !== "未加载图片") {
        this._lastDimsMain = "未加载图片";
        this.dimsMainEl.textContent = "未加载图片";
      }
      if (this._lastDimsMeta !== " · 请在上方重新选择或上传") {
        this._lastDimsMeta = " · 请在上方重新选择或上传";
        this.dimsMetaEl.nodeValue = " · 请在上方重新选择或上传";
      }
      if (this._lastDimsScaled !== "") {
        this._lastDimsScaled = "";
        this.dimsScaledEl.textContent = "";
        this.dimsScaledEl.style.display = "none";
      }
      return;
    }
    const ratioInfo = formatRatioLabel(geo.ow, geo.oh);
    const scaleOn = Boolean(this.getParam("scale", true));

    // Update dimensions text via pre-built nodes (zero innerHTML parsing)
    const mainText = `${geo.ow}×${geo.oh}`;
    if (mainText !== this._lastDimsMain) {
      this._lastDimsMain = mainText;
      this.dimsMainEl.textContent = mainText;
    }
    let metaText = ` · ${ratioInfo.ratioText}`;
    if (geo.angle !== 0) {
      metaText += ` · ${geo.angle > 0 ? "+" : ""}${geo.angle.toFixed(1)}°`;
    }
    if (metaText !== this._lastDimsMeta) {
      this._lastDimsMeta = metaText;
      this.dimsMetaEl.nodeValue = metaText;
    }
    const scaledText = geo.scaled ? `→ ${geo.tw}×${geo.th}` : "";
    if (scaledText !== this._lastDimsScaled) {
      this._lastDimsScaled = scaledText;
      this.dimsScaledEl.textContent = scaledText;
      this.dimsScaledEl.style.display = scaledText ? "" : "none";
    }

    // Only touch ratio button classes / label when the matched preset actually changes
    const matched = ratioInfo.matched;
    if (matched !== this._lastMatchedRatio) {
      this._lastMatchedRatio = matched;
      this.ratioModeLabel.textContent = matched || "自定义";
      const presets = this.portrait ? ASPECT_PRESETS_PORTRAIT : ASPECT_PRESETS_LANDSCAPE;
      presets.forEach((p, idx) => {
        this.ratioButtons[idx].classList.toggle("is-active", matched === p.key);
      });
    }

    const scaleHintText = scaleOn ? `${geo.tw}×${geo.th}` : "原尺寸输出";
    if (scaleHintText !== this._lastScaleHint) {
      this._lastScaleHint = scaleHintText;
      this.scaleHint.textContent = scaleHintText;
    }
  }

  refreshUI() {
    this._syncFileOptions();
    const geo = this.getGeometry();
    const fillHex = normalizeHexColor(this.getParam("fill", "#808080"));
    const feather = Math.max(0, Math.round(Number(this.getParam("feather", 24)) || 0));
    const multiple = Math.max(1, Math.round(Number(this.getParam("multiple", 1)) || 1));
    const scaleOn = Boolean(this.getParam("scale", true));
    const mpLinked = this.isInputLinked("megapixels");

    // Orientation / lock buttons (only rewrite SVG when state changes)
    if (this.portrait !== this._lastPortrait) {
      this._lastPortrait = this.portrait;
      this._lastMatchedRatio = undefined;
      const presets = this.portrait ? ASPECT_PRESETS_PORTRAIT : ASPECT_PRESETS_LANDSCAPE;
      presets.forEach((p, idx) => {
        this.ratioButtons[idx].textContent = p.label;
      });
      this.orientBtn.innerHTML = this.portrait ? SVG_ORIENT_PORTRAIT : SVG_ORIENT_LANDSCAPE;
    }
    if (this.aspectLocked !== this._lastAspectLocked) {
      this._lastAspectLocked = this.aspectLocked;
      this.lockBtn.innerHTML = this.aspectLocked ? SVG_LOCK_CLOSED : SVG_LOCK_OPEN;
      this.lockBtn.classList.toggle("is-locked", this.aspectLocked);
    }

    // Dimensions, ratio match highlight, and scale hint
    this._refreshDragMetrics(geo);

    // Numeric / color / toggle fields
    if (document.activeElement !== this.multipleInput) {
      this.multipleInput.value = String(multiple);
    }
    this.colorSwatchBtn.style.background = fillHex;
    this.colorInput.value = fillHex;
    if (document.activeElement !== this.featherInput) {
      this.featherInput.value = String(feather);
    }

    this.scaleOffBtn.classList.toggle("is-active", !scaleOn);
    this.scaleOnBtn.classList.toggle("is-active", scaleOn);
    const prevScaleVisible = this.scaleDetails.classList.contains("is-visible");
    if (prevScaleVisible !== scaleOn) {
      this.scaleDetails.classList.toggle("is-visible", scaleOn);
      this._invalidateChromeHeight();
    }

    this.mpLinkedBadge.style.display = mpLinked ? "inline" : "none";
    this.mpInput.disabled = mpLinked;
    if (document.activeElement !== this.mpInput) {
      this.mpInput.value = String(this.getEffectiveMegapixels());
    }
    this.methodSelect.value = String(this.getParam("method", "兰索斯"));
    if (document.activeElement !== this.stepsInput) {
      this.stepsInput.value = String(Math.round(Number(this.getParam("steps", 32)) || 32));
    }

    this.renderAll(geo);
  }

  renderAll(geoOverride = null) {
    for (const surface of this.surfaces) {
      surface.render(geoOverride);
    }
  }
}

app.registerExtension({
  name: "Formless.InteractiveCanvas",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessCanvasController) return;
    injectStyles();
    node._formlessCanvasController = new FormlessCanvasController(node);
  },
});
