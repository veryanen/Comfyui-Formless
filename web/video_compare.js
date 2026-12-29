/**
 * Formless Studio — 独立「视频对比」节点 (H3ExactVideoCompare)
 * 支持接入上游 A/B 视频（IMAGE 帧序列 / VIDEO / 路径字符串），也支持节点内直接点击/拖入上传两段自定义视频。
 * 内置：卷帘滑动对比 / 左右并排对比 / 渐隐叠加对比 + 双视频帧级同步播放、单帧步进、A/B 独立切声、滚轮缩放平移。
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { applyFormlessNodeTheme } from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactVideoCompare";
const STYLE_ID = "formless-video-compare-styles-v1";

function injectVideoCompareStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .flvc-root {
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      padding: 6px 8px 8px;
      background: #050a0a;
      color: #ebf5f4;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 12px;
      user-select: none;
      -webkit-user-select: none;
      overflow: hidden;
      contain: layout style paint;
    }
    .flvc-root * { box-sizing: border-box; }
    .flvc-inner {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      height: 100%;
      background: #050a0a;
      border: 1px solid #173433;
      border-radius: 14px;
      overflow: hidden;
    }

    /* 顶部模式与上传工具栏 */
    .flvc-top {
      flex-shrink: 0;
      padding: 7px 10px;
      background: #0a1919;
      border-bottom: 1px solid #152e2d;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
    }
    .flvc-group {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }
    .flvc-seg {
      display: inline-flex;
      background: #071212;
      border: 1px solid #173332;
      border-radius: 9px;
      padding: 2px;
      gap: 2px;
    }
    .flvc-seg-btn {
      border: none;
      background: transparent;
      color: #82a7a4;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 9px;
      border-radius: 7px;
      cursor: pointer;
      transition: background 0.12s ease, color 0.12s ease;
      white-space: nowrap;
    }
    .flvc-seg-btn:hover { color: #e8faf8; }
    .flvc-seg-btn.is-active {
      background: #1f8f83;
      color: #effaf8;
    }
    .flvc-btn {
      height: 26px;
      padding: 0 9px;
      border-radius: 9px;
      border: 1px solid #1a3a39;
      background: #0e2524;
      color: #7ee0d4;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      white-space: nowrap;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .flvc-btn:hover:not(:disabled) {
      background: #143332;
      border-color: #38c9b8;
      color: #ffffff;
    }
    .flvc-btn.is-active {
      background: #1f8f83;
      border-color: #38c9b8;
      color: #effaf8;
    }
    .flvc-btn-danger {
      background: #1f1417;
      border-color: #4b232a;
      color: #f39aa3;
    }
    .flvc-btn-danger:hover:not(:disabled) {
      background: #331920;
      border-color: #e6737e;
      color: #ffe3e6;
    }

    /* 主视频对比舞台 */
    .flvc-stage {
      position: relative;
      flex: 1 1 auto;
      min-height: 180px;
      width: 100%;
      background: radial-gradient(circle at 50% 40%, #0d2322 0%, #040909 100%);
      overflow: hidden;
      touch-action: none;
    }
    .flvc-stage.mode-curtain { cursor: ew-resize; }
    .flvc-stage.mode-fade { cursor: ew-resize; }
    .flvc-stage.mode-side { cursor: default; }
    .flvc-stage.is-empty { cursor: default; }
    .flvc-stage.is-zoomed { cursor: grab; }
    .flvc-stage.is-panning { cursor: grabbing; }
    .flvc-stage.dragover::after {
      content: "松开即可加载对比视频（拖到左半区 = A · 右半区 = B）";
      position: absolute;
      inset: 8px;
      border: 2px dashed #38c9b8;
      border-radius: 12px;
      background: rgba(8, 28, 27, 0.84);
      color: #62e3d4;
      font-size: 13px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 30;
      pointer-events: none;
    }

    .flvc-layers {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      transform-origin: 0 0;
      will-change: transform;
      pointer-events: none;
    }
    .flvc-stage.mode-side .flvc-layers {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 2px;
      background: #14302f;
    }
    .flvc-vid-wrap {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent;
    }
    .flvc-stage.mode-side .flvc-vid-wrap {
      position: relative;
      inset: auto;
      background: #040909;
    }
    .flvc-vid {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: none;
      pointer-events: none;
      background: transparent;
    }
    .flvc-vid.is-loaded { display: block; }

    /* 卷帘分割线与拖拽手柄 */
    .flvc-divider {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: #38c9b8;
      box-shadow: 0 0 10px rgba(56, 201, 184, 0.8);
      pointer-events: none;
      z-index: 12;
      display: none;
    }
    .flvc-divider.is-visible { display: block; }
    .flvc-handle {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: rgba(9, 25, 25, 0.92);
      border: 2px solid #38c9b8;
      color: #62e3d4;
      font-size: 10px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.65);
      letter-spacing: -1px;
    }

    /* 舞台角标 */
    .flvc-badge {
      position: absolute;
      top: 9px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(5, 13, 13, 0.84);
      backdrop-filter: blur(6px);
      border: 1px solid #1d3c3b;
      color: #d9f3f0;
      font-size: 10.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      z-index: 15;
      max-width: 44%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      display: none;
    }
    .flvc-badge.is-visible { display: inline-flex; align-items: center; gap: 5px; }
    .flvc-badge-a { left: 9px; border-color: rgba(56, 201, 184, 0.48); color: #62e3d4; }
    .flvc-badge-b { right: 9px; border-color: rgba(245, 176, 65, 0.48); color: #ffd27d; }
    .flvc-zoom-pill {
      position: absolute;
      bottom: 9px;
      right: 9px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(5, 12, 12, 0.88);
      border: 1px solid #1d3c3b;
      color: #62e3d4;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      z-index: 16;
      display: none;
    }
    .flvc-zoom-pill.is-visible { display: inline-flex; }
    .flvc-zoom-pill:hover { background: #143332; border-color: #38c9b8; color: #ffffff; }

    .flvc-empty {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 16px;
      text-align: center;
      color: #7ca09d;
      z-index: 5;
    }
    .flvc-empty-title {
      font-size: 13px;
      font-weight: 600;
      color: #cde8e5;
    }
    .flvc-empty-sub {
      font-size: 11.5px;
      color: #6e9491;
      line-height: 1.5;
    }

    /* 底部同步播控与对比滑块 */
    .flvc-foot {
      flex-shrink: 0;
      background: #0a1a1a;
      border-top: 1px solid #152e2d;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .flvc-row {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .flvc-time {
      font-size: 11px;
      font-weight: 600;
      color: #44cfc0;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .flvc-slider {
      flex: 1 1 auto;
      width: 100%;
      height: 18px;
      margin: 0;
      padding: 0;
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
      cursor: pointer;
      outline: none;
    }
    .flvc-slider::-webkit-slider-runnable-track {
      height: 4px;
      border-radius: 999px;
      background: linear-gradient(
        to right,
        #38c9b8 0%,
        #38c9b8 var(--flvc-pct, 0%),
        #162e2d var(--flvc-pct, 0%),
        #162e2d 100%
      );
    }
    .flvc-slider::-webkit-slider-thumb {
      appearance: none;
      -webkit-appearance: none;
      width: 13px;
      height: 13px;
      margin-top: -4.5px;
      border-radius: 50%;
      background: #ffffff;
      border: 2.5px solid #38c9b8;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
    }
    .flvc-mix-row {
      display: flex;
      align-items: center;
      gap: 7px;
      padding-top: 2px;
      border-top: 1px solid #122827;
    }
  `;
  document.head.appendChild(style);
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = (s - m * 60).toFixed(2).padStart(5, "0");
  return m > 0 ? `${m}:${rem}` : `${s.toFixed(2)}s`;
}

function hideNativeWidget(w) {
  if (!w || w._flvcHidden) return;
  w._flvcHidden = true;
  w.type = "converted-widget";
  w.computeSize = () => [0, -4];
  w.draw = () => {};
}

class FormlessVideoCompareController {
  constructor(node) {
    this.node = node;
    this.mode = "curtain"; // "curtain" | "side" | "fade"
    this.split = 0.5;
    this.audioMode = "A"; // "A" | "B" | "mute"
    this.speed = 1.0;
    this.loop = true;
    this.playing = false;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.metaA = null;
    this.metaB = null;
    this._scrubbing = false;
    this._panning = null;
    this._rafId = 0;
    this._lastBoundsSig = "";
    this._seekingTimeline = false;

    if (!node.properties) node.properties = {};
    const saved = node.properties.formless_vcompare;
    if (saved) {
      if (["curtain", "side", "fade"].includes(saved.mode)) this.mode = saved.mode;
      if (typeof saved.split === "number" && Number.isFinite(saved.split)) {
        this.split = Math.max(0, Math.min(1, saved.split));
      }
      if (["A", "B", "mute"].includes(saved.audioMode)) this.audioMode = saved.audioMode;
    }

    applyFormlessNodeTheme(node);
    this._buildUI();
    this._setupNode();

    if (saved?.videos?.length) {
      this.applyCompareItems(saved.videos, false);
    } else {
      this._syncFromUploadWidgets();
    }
    this._applyMode();
    this._applySplit(this.split, false);
    this._applyAudioMode();
  }

  getWidget(name) {
    return (this.node.widgets || []).find((w) => w.name === name) || null;
  }

  setWidget(name, val) {
    const w = this.getWidget(name);
    if (!w) return;
    w.value = val;
    w.callback?.(val, app.canvas, this.node);
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  _persistState() {
    const list = [];
    if (this.metaA) list.push(this.metaA);
    if (this.metaB) list.push(this.metaB);
    this.node.properties.formless_vcompare = {
      mode: this.mode,
      split: this.split,
      audioMode: this.audioMode,
      videos: list,
    };
  }

  _buildUI() {
    const root = document.createElement("div");
    root.className = "flvc-root";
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
    inner.className = "flvc-inner";

    // Hidden file inputs
    this.fileInA = document.createElement("input");
    this.fileInA.type = "file";
    this.fileInA.accept = "video/*";
    this.fileInA.style.display = "none";
    this.fileInA.onchange = async () => {
      if (this.fileInA.files?.[0]) await this._uploadSlot("A", this.fileInA.files[0]);
      this.fileInA.value = "";
    };

    this.fileInB = document.createElement("input");
    this.fileInB.type = "file";
    this.fileInB.accept = "video/*";
    this.fileInB.style.display = "none";
    this.fileInB.onchange = async () => {
      if (this.fileInB.files?.[0]) await this._uploadSlot("B", this.fileInB.files[0]);
      this.fileInB.value = "";
    };

    // 1. 顶部工具栏
    const topBar = document.createElement("div");
    topBar.className = "flvc-top";

    const modeSeg = document.createElement("div");
    modeSeg.className = "flvc-seg";
    this.modeBtns = {};
    [
      ["curtain", "◧ 卷帘"],
      ["side", "◫ 并排"],
      ["fade", "◐ 渐隐"],
    ].forEach(([key, lbl]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "flvc-seg-btn";
      b.textContent = lbl;
      b.onclick = () => {
        this.mode = key;
        this._applyMode();
        this._persistState();
      };
      this.modeBtns[key] = b;
      modeSeg.appendChild(b);
    });

    const uploadGroup = document.createElement("div");
    uploadGroup.className = "flvc-group";

    this.upBtnA = document.createElement("button");
    this.upBtnA.type = "button";
    this.upBtnA.className = "flvc-btn";
    this.upBtnA.textContent = "＋ 上传 A";
    this.upBtnA.title = "上传自定义视频 A（支持直接拖入舞台左半区）";
    this.upBtnA.onclick = () => this.fileInA.click();

    this.upBtnB = document.createElement("button");
    this.upBtnB.type = "button";
    this.upBtnB.className = "flvc-btn";
    this.upBtnB.textContent = "＋ 上传 B";
    this.upBtnB.title = "上传自定义视频 B（支持直接拖入舞台右半区）";
    this.upBtnB.onclick = () => this.fileInB.click();

    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "flvc-btn";
    swapBtn.textContent = "⇄";
    swapBtn.title = "互换视频 A 与 B";
    swapBtn.onclick = () => this._swapAB();

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "flvc-btn flvc-btn-danger";
    clearBtn.textContent = "清空";
    clearBtn.title = "清空当前自定义对比视频";
    clearBtn.onclick = () => this._clearAll();

    uploadGroup.append(this.upBtnA, this.upBtnB, swapBtn, clearBtn);
    topBar.append(modeSeg, uploadGroup);

    // 2. 对比舞台
    const stage = document.createElement("div");
    stage.className = "flvc-stage mode-curtain is-empty";
    this.stage = stage;

    const layers = document.createElement("div");
    layers.className = "flvc-layers";
    this.layers = layers;

    this.wrapA = document.createElement("div");
    this.wrapA.className = "flvc-vid-wrap";
    this.vidA = document.createElement("video");
    this.vidA.className = "flvc-vid";
    this.vidA.playsInline = true;
    this.vidA.preload = "auto";
    this.wrapA.appendChild(this.vidA);

    this.wrapB = document.createElement("div");
    this.wrapB.className = "flvc-vid-wrap";
    this.vidB = document.createElement("video");
    this.vidB.className = "flvc-vid";
    this.vidB.playsInline = true;
    this.vidB.preload = "auto";
    this.wrapB.appendChild(this.vidB);

    layers.append(this.wrapA, this.wrapB);

    this.divider = document.createElement("div");
    this.divider.className = "flvc-divider";
    const handle = document.createElement("div");
    handle.className = "flvc-handle";
    handle.textContent = "◀▶";
    this.divider.appendChild(handle);

    this.badgeA = document.createElement("div");
    this.badgeA.className = "flvc-badge flvc-badge-a";
    this.badgeB = document.createElement("div");
    this.badgeB.className = "flvc-badge flvc-badge-b";

    this.zoomPill = document.createElement("button");
    this.zoomPill.type = "button";
    this.zoomPill.className = "flvc-zoom-pill";
    this.zoomPill.title = "点击复位 100%（滚轮缩放，放大后可拖拽平移）";
    this.zoomPill.onclick = () => this.resetZoom();

    this.emptyEl = document.createElement("div");
    this.emptyEl.className = "flvc-empty";
    this.emptyEl.innerHTML = `
      <div class="flvc-empty-title">🎬 A / B 视频同步对比台</div>
      <div class="flvc-empty-sub">连接上方 <b>视频 A / B</b> 接口并运行<br>或直接点击右上角 <b>＋ 上传 A / B</b>（也可直接拖入两段视频）</div>
    `;

    stage.append(layers, this.divider, this.badgeA, this.badgeB, this.zoomPill, this.emptyEl);

    // 拖拽上传支持：拖到左半区设为 A，右半区设为 B；同时拖入 2 个文件自动分给 A 和 B
    stage.ondragover = (e) => {
      e.preventDefault();
      stage.classList.add("dragover");
    };
    stage.ondragleave = () => stage.classList.remove("dragover");
    stage.ondrop = async (e) => {
      e.preventDefault();
      stage.classList.remove("dragover");
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f.name));
      if (!files.length) return;
      if (files.length >= 2) {
        await this._uploadSlot("A", files[0]);
        await this._uploadSlot("B", files[1]);
      } else {
        const rect = stage.getBoundingClientRect();
        const isRight = rect.width > 0 && e.clientX - rect.left >= rect.width * 0.5;
        const targetSlot = !this.metaA ? "A" : !this.metaB ? "B" : isRight ? "B" : "A";
        await this._uploadSlot(targetSlot, files[0]);
      }
    };

    // 舞台滚轮缩放 + 卷帘/渐隐拖拽 + 放大平移
    const getStageLocal = (e) => {
      const rect = stage.getBoundingClientRect();
      const lw = stage.clientWidth || rect.width || 1;
      const lh = stage.clientHeight || rect.height || 1;
      return {
        x: (e.clientX - rect.left) * (rect.width > 0 ? lw / rect.width : 1),
        y: (e.clientY - rect.top) * (rect.height > 0 ? lh / rect.height : 1),
        lw,
        lh,
        sx: rect.width > 0 ? lw / rect.width : 1,
        sy: rect.height > 0 ? lh / rect.height : 1,
      };
    };

    stage.addEventListener(
      "wheel",
      (e) => {
        if ((!this.metaA && !this.metaB) || this.mode === "side") return;
        e.preventDefault();
        e.stopPropagation();
        const { x, y, lw, lh } = getStageLocal(e);
        const delta = Math.max(-240, Math.min(240, e.deltaY));
        const factor = Math.exp(-delta * 0.0016);
        const prev = this.zoom;
        let next = Math.max(1, Math.min(8, prev * factor));
        if (next < 1.03 && delta > 0) next = 1;
        if (next <= 1) {
          this.zoom = 1;
          this.panX = 0;
          this.panY = 0;
        } else {
          const lx = (x - this.panX) / Math.max(1e-6, prev);
          const ly = (y - this.panY) / Math.max(1e-6, prev);
          this.zoom = next;
          this.panX = x - lx * next;
          this.panY = y - ly * next;
          this._clampPan(lw, lh);
        }
        this._applyTransform();
      },
      { passive: false }
    );

    const updateSplitFromPointer = (e) => {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 1) return;
      const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      this._applySplit(t, true);
    };

    stage.addEventListener("pointerdown", (e) => {
      if (!this.metaA && !this.metaB) return;
      if (e.target === this.zoomPill) return;
      if (e.button === 1 || (e.button === 0 && this.zoom > 1.001 && this.mode !== "side")) {
        const m = getStageLocal(e);
        this._panning = {
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: this.panX,
          startPanY: this.panY,
          sx: m.sx,
          sy: m.sy,
          lw: m.lw,
          lh: m.lh,
        };
        stage.classList.add("is-panning");
        stage.setPointerCapture?.(e.pointerId);
        return;
      }
      if (e.button !== 0 || this.mode === "side") return;
      if (!this.metaA || !this.metaB) return;
      this._scrubbing = true;
      stage.setPointerCapture?.(e.pointerId);
      updateSplitFromPointer(e);
    });
    stage.addEventListener("pointermove", (e) => {
      if (this._panning) {
        const p = this._panning;
        this.panX = p.startPanX + (e.clientX - p.startClientX) * p.sx;
        this.panY = p.startPanY + (e.clientY - p.startClientY) * p.sy;
        this._clampPan(p.lw, p.lh);
        this._applyTransform();
        return;
      }
      if (!this._scrubbing) return;
      updateSplitFromPointer(e);
    });
    const endPointer = (e) => {
      if (this._panning) {
        this._panning = null;
        stage.classList.remove("is-panning");
        try { stage.releasePointerCapture?.(e.pointerId); } catch {}
      }
      if (this._scrubbing) {
        this._scrubbing = false;
        try { stage.releasePointerCapture?.(e.pointerId); } catch {}
      }
    };
    stage.addEventListener("pointerup", endPointer);
    stage.addEventListener("pointercancel", endPointer);
    stage.addEventListener("dblclick", (e) => {
      if (e.target === this.zoomPill) return;
      if (this.zoom > 1.001) {
        this.resetZoom();
      } else {
        this.togglePlay();
      }
    });

    // Video metadata / ended sync listeners
    const onMeta = () => {
      this._updateBadges();
      this._updateTimelineUI();
    };
    this.vidA.onloadedmetadata = onMeta;
    this.vidB.onloadedmetadata = onMeta;
    const onEnded = () => {
      if (!this.playing) return;
      const master = this._getMasterVideo();
      if (!master) return;
      if (master.ended) {
        if (this.loop) {
          this.seekAll(0);
          this._playVideos();
        } else {
          this.pauseAll();
        }
      }
    };
    this.vidA.onended = onEnded;
    this.vidB.onended = onEnded;

    // 3. 底部同步播控与卷帘/渐隐进度条
    const foot = document.createElement("div");
    foot.className = "flvc-foot";

    // Row 1: 同步时间轴
    const tlRow = document.createElement("div");
    tlRow.className = "flvc-row";

    this.playBtn = document.createElement("button");
    this.playBtn.type = "button";
    this.playBtn.className = "flvc-btn is-active";
    this.playBtn.textContent = "▶ 播放";
    this.playBtn.onclick = () => this.togglePlay();

    const prevFrameBtn = document.createElement("button");
    prevFrameBtn.type = "button";
    prevFrameBtn.className = "flvc-btn";
    prevFrameBtn.textContent = "⏮";
    prevFrameBtn.title = "后退 1 帧";
    prevFrameBtn.onclick = () => this.stepFrame(-1);

    const nextFrameBtn = document.createElement("button");
    nextFrameBtn.type = "button";
    nextFrameBtn.className = "flvc-btn";
    nextFrameBtn.textContent = "⏭";
    nextFrameBtn.title = "前进 1 帧";
    nextFrameBtn.onclick = () => this.stepFrame(1);

    this.timeSlider = document.createElement("input");
    this.timeSlider.type = "range";
    this.timeSlider.className = "flvc-slider";
    this.timeSlider.min = "0";
    this.timeSlider.max = "1000";
    this.timeSlider.step = "1";
    this.timeSlider.value = "0";
    this.timeSlider.oninput = () => {
      this._seekingTimeline = true;
      const dur = this._getMaxDuration();
      const target = (Number(this.timeSlider.value) / 1000) * dur;
      this.seekAll(target);
      this._updateTimelineUI(target);
    };
    this.timeSlider.onchange = () => {
      this._seekingTimeline = false;
    };

    this.timeLbl = document.createElement("span");
    this.timeLbl.className = "flvc-time";
    this.timeLbl.textContent = "0.00s / 0.00s";

    tlRow.append(this.playBtn, prevFrameBtn, nextFrameBtn, this.timeSlider, this.timeLbl);

    // Row 2: 音频切换 + 倍速 + 循环 + 卷帘/渐隐比例滑块
    const ctrlRow = document.createElement("div");
    ctrlRow.className = "flvc-mix-row";

    this.audBtn = document.createElement("button");
    this.audBtn.type = "button";
    this.audBtn.className = "flvc-btn";
    this.audBtn.title = "切换监听视频 A 声音 / 视频 B 声音 / 静音";
    this.audBtn.onclick = () => {
      this.audioMode = this.audioMode === "A" ? "B" : this.audioMode === "B" ? "mute" : "A";
      this._applyAudioMode();
      this._persistState();
    };

    this.spdBtn = document.createElement("button");
    this.spdBtn.type = "button";
    this.spdBtn.className = "flvc-btn";
    this.spdBtn.textContent = "1.0×";
    this.spdBtn.title = "切换播放倍速 (0.5× / 1.0× / 1.5×)";
    this.spdBtn.onclick = () => {
      this.speed = this.speed === 1.0 ? 0.5 : this.speed === 0.5 ? 1.5 : 1.0;
      this.vidA.playbackRate = this.speed;
      this.vidB.playbackRate = this.speed;
      this.spdBtn.textContent = `${this.speed.toFixed(1)}×`;
    };

    this.loopBtn = document.createElement("button");
    this.loopBtn.type = "button";
    this.loopBtn.className = "flvc-btn is-active";
    this.loopBtn.textContent = "🔁";
    this.loopBtn.title = "循环播放开关";
    this.loopBtn.onclick = () => {
      this.loop = !this.loop;
      this.loopBtn.classList.toggle("is-active", this.loop);
    };

    this.mixWrap = document.createElement("div");
    this.mixWrap.className = "flvc-row";
    this.mixWrap.style.flex = "1 1 auto";
    const lblA = document.createElement("span");
    lblA.className = "flvc-time";
    lblA.textContent = "A";
    this.mixSlider = document.createElement("input");
    this.mixSlider.type = "range";
    this.mixSlider.className = "flvc-slider";
    this.mixSlider.min = "0";
    this.mixSlider.max = "1000";
    this.mixSlider.step = "1";
    this.mixSlider.value = String(Math.round(this.split * 1000));
    this.mixSlider.oninput = () => {
      this._applySplit(Number(this.mixSlider.value) / 1000, true);
    };
    const lblB = document.createElement("span");
    lblB.className = "flvc-time";
    lblB.style.color = "#ffd27d";
    lblB.textContent = "B";
    this.mixPct = document.createElement("span");
    this.mixPct.className = "flvc-time";
    this.mixPct.style.minWidth = "34px";
    this.mixPct.style.textAlign = "right";
    this.mixWrap.append(lblA, this.mixSlider, lblB, this.mixPct);

    ctrlRow.append(this.audBtn, this.spdBtn, this.loopBtn, this.mixWrap);
    foot.append(tlRow, ctrlRow);

    inner.append(topBar, stage, foot);
    root.append(this.fileInA, this.fileInB, inner);
  }

  _setupNode() {
    for (const name of ["upload_a", "upload_b", "fps"]) {
      hideNativeWidget(this.getWidget(name));
    }

    const domWidget = this.node.addDOMWidget("formless_video_compare", "formless_video_compare", this.root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => 300,
      onDraw: () => this._syncBounds(),
      afterResize: () => this._syncBounds(),
    });
    domWidget.serialize = false;
    if (domWidget.options) domWidget.options.serialize = false;
    delete domWidget.computeSize;
    domWidget.computeLayoutSize = () => ({ minWidth: 420, minHeight: 320 });
    this.domWidget = domWidget;

    const origResize = this.node.onResize;
    this.node.onResize = (size) => {
      const r = origResize?.call(this.node, size);
      if (size) {
        if (size[0] < 420) size[0] = 420;
        if (size[1] < 360) size[1] = 360;
      }
      this._lastBoundsSig = "";
      this._syncBounds(size);
      return r;
    };

    const origExec = this.node.onExecuted;
    this.node.onExecuted = (output) => {
      const r = origExec?.call(this.node, output);
      const list = output?.compare_videos;
      if (Array.isArray(list) && list.length > 0) {
        this.applyCompareItems(list, true);
      }
      return r;
    };

    const origCfg = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origCfg?.apply(this.node, args);
      applyFormlessNodeTheme(this.node);
      for (const name of ["upload_a", "upload_b", "fps"]) {
        hideNativeWidget(this.getWidget(name));
      }
      const saved = this.node.properties?.formless_vcompare;
      if (saved) {
        if (["curtain", "side", "fade"].includes(saved.mode)) this.mode = saved.mode;
        if (typeof saved.split === "number") this.split = Math.max(0, Math.min(1, saved.split));
        if (["A", "B", "mute"].includes(saved.audioMode)) this.audioMode = saved.audioMode;
        if (Array.isArray(saved.videos) && saved.videos.length) {
          this.applyCompareItems(saved.videos, false);
        } else {
          this._syncFromUploadWidgets();
        }
      } else {
        this._syncFromUploadWidgets();
      }
      this._applyMode();
      this._applySplit(this.split, false);
      this._applyAudioMode();
      this._lastBoundsSig = "";
      this._syncBounds();
      return r;
    };

    const origRemoved = this.node.onRemoved;
    this.node.onRemoved = () => {
      this.pauseAll();
      origRemoved?.call(this.node);
    };

    if (!this.node.size || this.node.size[0] < 480 || this.node.size[1] < 460) {
      this.node.setSize?.([Math.max(520, this.node.size?.[0] || 0), Math.max(500, this.node.size?.[1] || 0)]);
    }
    this._syncBounds();
  }

  _syncBounds(sizeOverride) {
    if (!this.domWidget || !this.node) return;
    const sz = sizeOverride || this.node.size;
    if (!sz) return;
    const w = Math.max(420, sz[0]);
    const h = sz[1];
    const topY = typeof this.domWidget.y === "number" && this.domWidget.y > 0 ? this.domWidget.y : 64;
    const sig = `${w}|${h}|${topY}`;
    if (sig === this._lastBoundsSig) return;
    this._lastBoundsSig = sig;
    const availH = Math.max(300, h - topY);
    if (this.domWidget.width !== w) this.domWidget.width = w;
    if (this.domWidget.computedHeight !== availH) this.domWidget.computedHeight = availH;
  }

  _clampPan(lw, lh) {
    if (this.zoom <= 1) {
      this.panX = 0;
      this.panY = 0;
      return;
    }
    this.panX = Math.max(lw * (1 - this.zoom), Math.min(0, this.panX));
    this.panY = Math.max(lh * (1 - this.zoom), Math.min(0, this.panY));
  }

  _applyTransform() {
    if (this.zoom <= 1.001 || this.mode === "side") {
      this.layers.style.transform = "";
      this.stage.classList.remove("is-zoomed");
      this.zoomPill.classList.remove("is-visible");
    } else {
      this.layers.style.transform = `translate3d(${this.panX.toFixed(2)}px, ${this.panY.toFixed(2)}px, 0) scale(${this.zoom.toFixed(4)})`;
      this.stage.classList.add("is-zoomed");
      this.zoomPill.textContent = `${Math.round(this.zoom * 100)}% ↺`;
      this.zoomPill.classList.add("is-visible");
    }
  }

  resetZoom() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this._applyTransform();
  }

  async _uploadSlot(slot, file) {
    const btn = slot === "A" ? this.upBtnA : this.upBtnB;
    const prevTxt = btn.textContent;
    btn.textContent = `上传 ${slot}...`;
    btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append("slot", slot);
      fd.append("file", file, file.name);
      const resp = await api.fetchApi("/formless/video_compare/upload", { method: "POST", body: fd });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || "上传失败");
      this.setWidget(slot === "A" ? "upload_a" : "upload_b", data.path);
      const item = {
        slot,
        path: data.path,
        name: data.name || file.name,
        duration: Number(data.duration || 0),
        width: Number(data.width || 0),
        height: Number(data.height || 0),
        fps: Number(data.fps || 0),
        has_audio: data.has_audio !== false,
        source: "upload",
      };
      if (slot === "A") this.metaA = item;
      else this.metaB = item;
      this._loadVideoElement(slot, item);
      this._afterMediaChanged(true);
    } catch (err) {
      console.error(`[Formless VideoCompare] 上传 ${slot} 失败:`, err);
    } finally {
      btn.textContent = prevTxt;
      btn.disabled = false;
    }
  }

  _syncFromUploadWidgets() {
    const upA = String(this.getWidget("upload_a")?.value || "").trim();
    const upB = String(this.getWidget("upload_b")?.value || "").trim();
    const list = [];
    if (upA) list.push({ slot: "A", path: upA, name: upA.split(/[\\/]+/).pop().replace(/^[0-9a-f]{6}_/i, ""), source: "upload" });
    if (upB) list.push({ slot: "B", path: upB, name: upB.split(/[\\/]+/).pop().replace(/^[0-9a-f]{6}_/i, ""), source: "upload" });
    if (list.length) this.applyCompareItems(list, false);
  }

  applyCompareItems(list, persist = true) {
    this.pauseAll();
    const a = list.find((d) => d.slot === "A") || null;
    const b = list.find((d) => d.slot === "B") || null;
    this.metaA = a;
    this.metaB = b;
    this._loadVideoElement("A", a);
    this._loadVideoElement("B", b);
    this._afterMediaChanged(persist);
  }

  _loadVideoElement(slot, meta) {
    const vid = slot === "A" ? this.vidA : this.vidB;
    if (meta && meta.path) {
      const url = api.apiURL(`/formless/video_compare/file?path=${encodeURIComponent(meta.path)}&t=${Date.now()}`);
      vid.src = url;
      vid.playbackRate = this.speed;
      vid.classList.add("is-loaded");
    } else {
      vid.removeAttribute("src");
      vid.load();
      vid.classList.remove("is-loaded");
    }
  }

  _afterMediaChanged(persist) {
    const hasAny = Boolean(this.metaA || this.metaB);
    this.stage.classList.toggle("is-empty", !hasAny);
    this.emptyEl.style.display = hasAny ? "none" : "flex";
    this._updateBadges();
    this._applyMode();
    this._applySplit(this.split, false);
    this._applyAudioMode();
    this._updateTimelineUI(0);
    if (persist) this._persistState();
  }

  _swapAB() {
    this.pauseAll();
    const tmp = this.metaA;
    this.metaA = this.metaB ? { ...this.metaB, slot: "A" } : null;
    this.metaB = tmp ? { ...tmp, slot: "B" } : null;
    const wA = String(this.getWidget("upload_a")?.value || "");
    const wB = String(this.getWidget("upload_b")?.value || "");
    this.setWidget("upload_a", wB);
    this.setWidget("upload_b", wA);
    this._loadVideoElement("A", this.metaA);
    this._loadVideoElement("B", this.metaB);
    this._afterMediaChanged(true);
  }

  _clearAll() {
    this.pauseAll();
    this.metaA = null;
    this.metaB = null;
    this.setWidget("upload_a", "");
    this.setWidget("upload_b", "");
    this._loadVideoElement("A", null);
    this._loadVideoElement("B", null);
    this.resetZoom();
    this._afterMediaChanged(true);
  }

  _updateBadges() {
    const fmt = (slot, meta, vid) => {
      if (!meta) return "";
      const w = meta.width || vid.videoWidth || 0;
      const h = meta.height || vid.videoHeight || 0;
      const dur = meta.duration || (Number.isFinite(vid.duration) ? vid.duration : 0);
      const parts = [slot];
      if (meta.name) parts.push(meta.name);
      if (w && h) parts.push(`${w}×${h}`);
      if (dur > 0) parts.push(`${dur.toFixed(1)}s`);
      return parts.join(" · ");
    };
    const txtA = fmt("A", this.metaA, this.vidA);
    const txtB = fmt("B", this.metaB, this.vidB);
    this.badgeA.textContent = txtA;
    this.badgeA.classList.toggle("is-visible", Boolean(txtA));
    this.badgeB.textContent = txtB;
    this.badgeB.classList.toggle("is-visible", Boolean(txtB));
  }

  _applyMode() {
    this.stage.classList.remove("mode-curtain", "mode-side", "mode-fade");
    this.stage.classList.add(`mode-${this.mode}`);
    Object.entries(this.modeBtns).forEach(([k, btn]) => {
      btn.classList.toggle("is-active", k === this.mode);
    });
    if (this.mode === "side") {
      this.resetZoom();
      this.wrapA.style.clipPath = "";
      this.wrapB.style.clipPath = "";
      this.wrapA.style.opacity = "1";
      this.wrapB.style.opacity = "1";
      this.divider.classList.remove("is-visible");
      this.mixWrap.style.display = "none";
    } else {
      this.mixWrap.style.display = "flex";
      this._applySplit(this.split, false);
    }
  }

  _applySplit(nextVal, persist) {
    const t = Math.max(0, Math.min(1, Number(nextVal) || 0));
    this.split = t;
    const pct = (t * 100).toFixed(2);
    this.mixSlider.value = String(Math.round(t * 1000));
    this.mixSlider.style.setProperty("--flvc-pct", `${pct}%`);
    this.mixPct.textContent = `${Math.round(t * 100)}%`;

    if (this.mode === "curtain") {
      this.wrapA.style.opacity = "1";
      this.wrapB.style.opacity = "1";
      if (this.metaA && this.metaB) {
        this.wrapA.style.clipPath = `inset(0 ${(100 - t * 100).toFixed(2)}% 0 0)`;
        this.wrapB.style.clipPath = `inset(0 0 0 ${pct}%)`;
        this.divider.style.left = `${pct}%`;
        this.divider.classList.add("is-visible");
      } else {
        this.wrapA.style.clipPath = "";
        this.wrapB.style.clipPath = "";
        this.divider.classList.remove("is-visible");
      }
    } else if (this.mode === "fade") {
      this.wrapA.style.clipPath = "";
      this.wrapB.style.clipPath = "";
      this.divider.classList.remove("is-visible");
      if (this.metaA && this.metaB) {
        this.wrapA.style.opacity = "1";
        this.wrapB.style.opacity = String(t);
      } else {
        this.wrapA.style.opacity = this.metaA ? "1" : "0";
        this.wrapB.style.opacity = this.metaB ? "1" : "0";
      }
    }
    if (persist) this._persistState();
  }

  _applyAudioMode() {
    this.vidA.muted = this.audioMode !== "A";
    this.vidB.muted = this.audioMode !== "B";
    this.audBtn.textContent =
      this.audioMode === "A" ? "🔊 A声" : this.audioMode === "B" ? "🔊 B声" : "🔇 静音";
  }

  _getMasterVideo() {
    const dA = this.metaA && Number.isFinite(this.vidA.duration) ? this.vidA.duration : 0;
    const dB = this.metaB && Number.isFinite(this.vidB.duration) ? this.vidB.duration : 0;
    if (this.metaA && this.metaB) return dA >= dB ? this.vidA : this.vidB;
    if (this.metaA) return this.vidA;
    if (this.metaB) return this.vidB;
    return null;
  }

  _getMaxDuration() {
    const dA = this.metaA ? Number(this.vidA.duration || this.metaA.duration || 0) : 0;
    const dB = this.metaB ? Number(this.vidB.duration || this.metaB.duration || 0) : 0;
    return Math.max(Number.isFinite(dA) ? dA : 0, Number.isFinite(dB) ? dB : 0);
  }

  seekAll(sec) {
    const t = Math.max(0, Number(sec) || 0);
    if (this.metaA && Number.isFinite(this.vidA.duration)) {
      try { this.vidA.currentTime = Math.min(t, Math.max(0, this.vidA.duration - 0.01)); } catch {}
    }
    if (this.metaB && Number.isFinite(this.vidB.duration)) {
      try { this.vidB.currentTime = Math.min(t, Math.max(0, this.vidB.duration - 0.01)); } catch {}
    }
  }

  stepFrame(dir) {
    this.pauseAll();
    const fps = this.metaA?.fps || this.metaB?.fps || 24;
    const dt = 1 / Math.max(12, Math.min(60, fps));
    const master = this._getMasterVideo();
    const cur = master ? master.currentTime || 0 : 0;
    const next = Math.max(0, Math.min(this._getMaxDuration(), cur + dir * dt));
    this.seekAll(next);
    this._updateTimelineUI(next);
  }

  _playVideos() {
    const master = this._getMasterVideo();
    if (!master) return;
    const cur = master.currentTime || 0;
    if (cur >= this._getMaxDuration() - 0.05) {
      this.seekAll(0);
    }
    this.playing = true;
    this.playBtn.textContent = "⏸ 暂停";
    if (this.metaA) this.vidA.play?.().catch(() => {});
    if (this.metaB) this.vidB.play?.().catch(() => {});
    this._startSyncLoop();
  }

  pauseAll() {
    this.playing = false;
    this.playBtn.textContent = "▶ 播放";
    try { this.vidA.pause?.(); } catch {}
    try { this.vidB.pause?.(); } catch {}
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  togglePlay() {
    if (!this.metaA && !this.metaB) return;
    if (this.playing) this.pauseAll();
    else this._playVideos();
  }

  _startSyncLoop() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    const tick = () => {
      if (!this.playing) return;
      const master = this._getMasterVideo();
      if (master) {
        const cur = master.currentTime || 0;
        const slave = master === this.vidA ? (this.metaB ? this.vidB : null) : (this.metaA ? this.vidA : null);
        if (slave && Number.isFinite(slave.duration) && cur < slave.duration - 0.05) {
          if (Math.abs((slave.currentTime || 0) - cur) > 0.09) {
            try { slave.currentTime = cur; } catch {}
          }
          if (slave.paused) slave.play?.().catch(() => {});
        }
        if (!this._seekingTimeline) {
          this._updateTimelineUI(cur);
        }
      }
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _updateTimelineUI(curOverride) {
    const dur = this._getMaxDuration();
    const master = this._getMasterVideo();
    const cur = curOverride !== undefined ? curOverride : (master ? master.currentTime || 0 : 0);
    const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
    this.timeSlider.value = String(Math.round(ratio * 1000));
    this.timeSlider.style.setProperty("--flvc-pct", `${(ratio * 100).toFixed(2)}%`);
    this.timeLbl.textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
  }
}

app.registerExtension({
  name: "Formless.VideoCompare",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessVideoCompare) return;
    injectVideoCompareStyles();
    node._formlessVideoCompare = new FormlessVideoCompareController(node);
  },
});
