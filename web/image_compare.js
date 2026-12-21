import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const TARGET_NODE = "H3ExactImageCompare";
const SUPPORTS_PLUS_LIGHTER =
  typeof CSS !== "undefined" && typeof CSS.supports === "function"
    ? CSS.supports("mix-blend-mode", "plus-lighter")
    : false;

function injectCompareStyles() {
  if (document.getElementById("formless-image-compare-styles")) return;
  const style = document.createElement("style");
  style.id = "formless-image-compare-styles";
  style.textContent = `
    .flcmp-root {
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      padding: 2px 0 4px;
      color: var(--input-text, #dddddd);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px;
      user-select: none;
      -webkit-user-select: none;
      overflow: hidden;
      contain: layout style paint;
    }
    .flcmp-root * {
      box-sizing: border-box;
    }
    .flcmp-inner {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      height: 100%;
      background: var(--comfy-menu-bg, #282828);
      border: 1px solid var(--border-color, #424242);
      border-radius: 8px;
      overflow: hidden;
    }
    .flcmp-stage {
      position: relative;
      flex: 1 1 auto;
      min-height: 140px;
      width: 100%;
      background: #181818;
      overflow: hidden;
      cursor: ew-resize;
      touch-action: none;
    }
    .flcmp-stage.is-empty {
      cursor: default;
    }
    .flcmp-stage.is-zoomed {
      cursor: grab;
    }
    .flcmp-stage.is-panning {
      cursor: grabbing;
    }
    .flcmp-layers {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      isolation: isolate;
      transform-origin: 0 0;
      will-change: transform;
      pointer-events: none;
    }
    .flcmp-zoom-pill {
      position: absolute;
      top: 8px;
      right: 8px;
      padding: 2px 8px;
      border-radius: 10px;
      background: rgba(20, 20, 22, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #eeeeee;
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.15s ease, background 0.12s ease;
    }
    .flcmp-zoom-pill.is-visible {
      opacity: 1;
      pointer-events: auto;
    }
    .flcmp-zoom-pill:hover {
      background: rgba(45, 48, 54, 0.94);
      border-color: rgba(255, 255, 255, 0.32);
    }
    .flcmp-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: none;
      will-change: opacity;
      pointer-events: none;
      -webkit-user-drag: none;
    }
    .flcmp-img.is-loaded {
      display: block;
    }
    .flcmp-img-b.use-plus-lighter {
      mix-blend-mode: plus-lighter;
    }
    .flcmp-empty {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      text-align: center;
      color: var(--descrip-text, #888888);
      font-size: 12px;
      pointer-events: none;
    }
    .flcmp-meta {
      position: absolute;
      right: 8px;
      bottom: 8px;
      padding: 2px 7px;
      border-radius: 10px;
      background: rgba(20, 20, 22, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: rgba(235, 235, 235, 0.9);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
    .flcmp-stage:hover .flcmp-meta.has-data,
    .flcmp-root.is-scrubbing .flcmp-meta.has-data {
      opacity: 1;
    }
    .flcmp-bar {
      flex-shrink: 0;
      height: 40px;
      padding: 0 10px;
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--comfy-input-bg, #222222);
      border-top: 1px solid var(--border-color, #3b3b3b);
    }
    .flcmp-tag-btn {
      min-width: 24px;
      height: 22px;
      padding: 0 6px;
      border-radius: 4px;
      border: 1px solid var(--border-color, #444444);
      background: #2b2b2b;
      color: var(--descrip-text, #9e9e9e);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .flcmp-tag-btn:hover {
      background: #363636;
      color: #ffffff;
    }
    .flcmp-tag-btn.is-active {
      background: var(--p-primary-color, #0b8ce9);
      border-color: var(--p-primary-color, #0b8ce9);
      color: #ffffff;
    }
    .flcmp-slider-wrap {
      flex: 1 1 auto;
      min-width: 60px;
      display: flex;
      align-items: center;
    }
    .flcmp-slider {
      width: 100%;
      height: 20px;
      margin: 0;
      padding: 0;
      appearance: none;
      -webkit-appearance: none;
      background: transparent;
      cursor: pointer;
      outline: none;
      touch-action: none;
    }
    .flcmp-slider::-webkit-slider-runnable-track {
      height: 6px;
      border-radius: 999px;
      background: linear-gradient(
        to right,
        var(--p-primary-color, #0b8ce9) 0%,
        var(--p-primary-color, #0b8ce9) var(--flcmp-pct, 50%),
        #3a3a3a var(--flcmp-pct, 50%),
        #3a3a3a 100%
      );
    }
    .flcmp-slider::-webkit-slider-thumb {
      appearance: none;
      -webkit-appearance: none;
      width: 14px;
      height: 14px;
      margin-top: -4px;
      border-radius: 50%;
      background: #f2f4f7;
      border: 2px solid var(--p-primary-color, #0b8ce9);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
      transition: transform 0.1s ease;
    }
    .flcmp-slider:hover::-webkit-slider-thumb,
    .flcmp-slider:active::-webkit-slider-thumb {
      transform: scale(1.14);
    }
    .flcmp-slider::-moz-range-track {
      height: 6px;
      border-radius: 999px;
      background: #3a3a3a;
    }
    .flcmp-slider::-moz-range-progress {
      height: 6px;
      border-radius: 999px;
      background: var(--p-primary-color, #0b8ce9);
    }
    .flcmp-slider::-moz-range-thumb {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: #f2f4f7;
      border: 2px solid var(--p-primary-color, #0b8ce9);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
    }
    .flcmp-pct {
      min-width: 34px;
      text-align: right;
      font-size: 11px;
      color: var(--descrip-text, #aaaaaa);
      font-variant-numeric: tabular-nums;
    }
  `;
  document.head.appendChild(style);
}

function buildViewUrl(item) {
  const params = new URLSearchParams({
    filename: item.filename || "",
    type: item.type || "temp",
    subfolder: item.subfolder || "",
  });
  return api.apiURL(`/view?${params.toString()}`);
}

class FormlessImageCompareController {
  constructor(node) {
    this.node = node;
    this.ratio = 0.5;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.items = [];
    this.hasA = false;
    this.hasB = false;
    this._lastBoundsSig = "";
    this._scrubbing = false;
    this._panning = null;

    if (!node.properties) node.properties = {};
    const saved = node.properties.formless_compare;
    if (saved && typeof saved.ratio === "number" && Number.isFinite(saved.ratio)) {
      this.ratio = Math.max(0, Math.min(1, saved.ratio));
    }

    this._buildUI();
    this._setupNode();

    if (saved && Array.isArray(saved.images) && saved.images.length > 0) {
      this.setImages(saved.images, false);
    } else {
      this.setRatio(this.ratio, false);
    }
  }

  _buildUI() {
    const root = document.createElement("div");
    root.className = "flcmp-root";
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
    inner.className = "flcmp-inner";

    // Top: Overlapping cross-fade stage
    const stage = document.createElement("div");
    stage.className = "flcmp-stage is-empty";
    this.stage = stage;

    const layers = document.createElement("div");
    layers.className = "flcmp-layers";
    this.layers = layers;

    const imgA = document.createElement("img");
    imgA.className = "flcmp-img flcmp-img-a";
    imgA.alt = "Image A";
    this.imgA = imgA;

    const imgB = document.createElement("img");
    imgB.className = SUPPORTS_PLUS_LIGHTER
      ? "flcmp-img flcmp-img-b use-plus-lighter"
      : "flcmp-img flcmp-img-b";
    imgB.alt = "Image B";
    this.imgB = imgB;

    layers.append(imgA, imgB);

    const emptyEl = document.createElement("div");
    emptyEl.className = "flcmp-empty";
    emptyEl.textContent = "连接图像 A / B 并运行以渐隐对比";
    this.emptyEl = emptyEl;

    const metaEl = document.createElement("div");
    metaEl.className = "flcmp-meta";
    this.metaEl = metaEl;

    const zoomPill = document.createElement("button");
    zoomPill.type = "button";
    zoomPill.className = "flcmp-zoom-pill";
    zoomPill.title = "点击复位 100%（也可双击图像复位）";
    zoomPill.addEventListener("click", (e) => {
      e.stopPropagation();
      this.resetZoom();
    });
    this.zoomPill = zoomPill;

    stage.append(layers, emptyEl, metaEl, zoomPill);

    const getStageLocal = (e) => {
      const rect = stage.getBoundingClientRect();
      const lw = stage.clientWidth || rect.width || 1;
      const lh = stage.clientHeight || rect.height || 1;
      const sx = rect.width > 0 ? lw / rect.width : 1;
      const sy = rect.height > 0 ? lh / rect.height : 1;
      return {
        x: (e.clientX - rect.left) * sx,
        y: (e.clientY - rect.top) * sy,
        lw,
        lh,
        sx,
        sy,
      };
    };

    // Mouse-wheel zoom centered on cursor inside the image stage
    stage.addEventListener(
      "wheel",
      (e) => {
        if (!this.hasA && !this.hasB) return;
        e.preventDefault();
        e.stopPropagation();

        const { x, y, lw, lh } = getStageLocal(e);
        const delta = Math.max(-240, Math.min(240, e.deltaY));
        const factor = Math.exp(-delta * 0.0016);
        const prevZoom = this.zoom;
        let nextZoom = Math.max(1, Math.min(12, prevZoom * factor));
        if (nextZoom < 1.03 && delta > 0) nextZoom = 1;

        if (nextZoom <= 1) {
          this.zoom = 1;
          this.panX = 0;
          this.panY = 0;
        } else {
          const lx = (x - this.panX) / Math.max(1e-6, prevZoom);
          const ly = (y - this.panY) / Math.max(1e-6, prevZoom);
          this.zoom = nextZoom;
          this.panX = x - lx * nextZoom;
          this.panY = y - ly * nextZoom;
          this._clampPan(lw, lh);
        }
        this._applyTransform();
      },
      { passive: false }
    );

    // Allow panning when zoomed in, or scrubbing A/B cross-fade at 100%
    const updateFromPointer = (e) => {
      if (!this.hasA || !this.hasB) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 1) return;
      const t = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      this.setRatio(t, true);
    };

    stage.addEventListener("pointerdown", (e) => {
      if (!this.hasA && !this.hasB) return;
      if (e.target === zoomPill) return;

      // Middle click or zoomed-in left click pans the image
      if (e.button === 1 || (e.button === 0 && this.zoom > 1.001)) {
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

      if (e.button !== 0 || !this.hasA || !this.hasB) return;
      this._scrubbing = true;
      root.classList.add("is-scrubbing");
      stage.setPointerCapture?.(e.pointerId);
      updateFromPointer(e);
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
      updateFromPointer(e);
    });
    const endPointer = (e) => {
      if (this._panning) {
        this._panning = null;
        stage.classList.remove("is-panning");
        try {
          stage.releasePointerCapture?.(e.pointerId);
        } catch {}
      }
      if (this._scrubbing) {
        this._scrubbing = false;
        root.classList.remove("is-scrubbing");
        try {
          stage.releasePointerCapture?.(e.pointerId);
        } catch {}
      }
    };
    stage.addEventListener("pointerup", endPointer);
    stage.addEventListener("pointercancel", endPointer);
    stage.addEventListener("dblclick", (e) => {
      if (e.target === zoomPill) return;
      if (this.zoom > 1.001) {
        this.resetZoom();
        return;
      }
      if (!this.hasA || !this.hasB) return;
      this.setRatio(this.ratio < 0.5 ? 1 : 0, true);
    });

    // Bottom: Cross-fade slider bar
    const bar = document.createElement("div");
    bar.className = "flcmp-bar";

    const btnA = document.createElement("button");
    btnA.type = "button";
    btnA.className = "flcmp-tag-btn";
    btnA.textContent = "A";
    btnA.title = "仅显示图像 A (0%)";
    btnA.addEventListener("click", () => this.setRatio(0, true));
    this.btnA = btnA;

    const sliderWrap = document.createElement("div");
    sliderWrap.className = "flcmp-slider-wrap";

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "1000";
    slider.step = "1";
    slider.value = String(Math.round(this.ratio * 1000));
    slider.className = "flcmp-slider";
    slider.addEventListener("input", () => {
      this.setRatio(Number(slider.value) / 1000, true);
    });
    this.slider = slider;
    sliderWrap.appendChild(slider);

    const btnB = document.createElement("button");
    btnB.type = "button";
    btnB.className = "flcmp-tag-btn";
    btnB.textContent = "B";
    btnB.title = "仅显示图像 B (100%)";
    btnB.addEventListener("click", () => this.setRatio(1, true));
    this.btnB = btnB;

    const pctEl = document.createElement("span");
    pctEl.className = "flcmp-pct";
    this.pctEl = pctEl;

    bar.append(btnA, sliderWrap, btnB, pctEl);
    inner.append(stage, bar);
    root.appendChild(inner);
  }

  _setupNode() {
    const domWidget = this.node.addDOMWidget("formless_image_compare", "formless_image_compare", this.root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => 220,
      onDraw: () => this._syncBounds(),
      afterResize: () => this._syncBounds(),
    });
    domWidget.serialize = false;
    if (domWidget.options) domWidget.options.serialize = false;
    delete domWidget.computeSize;
    domWidget.computeLayoutSize = () => ({
      minWidth: 280,
      minHeight: 220,
    });
    this.domWidget = domWidget;

    const origResize = this.node.onResize;
    this.node.onResize = (size) => {
      const r = origResize?.call(this.node, size);
      if (size) {
        if (size[0] < 280) size[0] = 280;
        if (size[1] < 260) size[1] = 260;
      }
      this._lastBoundsSig = "";
      this._syncBounds(size);
      return r;
    };

    const origExecuted = this.node.onExecuted;
    this.node.onExecuted = (output) => {
      const r = origExecuted?.call(this.node, output);
      const list = output?.compare_images;
      if (Array.isArray(list)) {
        this.setImages(list, true);
      }
      return r;
    };

    const origConfigure = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origConfigure?.apply(this.node, args);
      const saved = this.node.properties?.formless_compare;
      if (saved) {
        if (typeof saved.ratio === "number" && Number.isFinite(saved.ratio)) {
          this.ratio = Math.max(0, Math.min(1, saved.ratio));
        }
        if (Array.isArray(saved.images) && saved.images.length > 0) {
          this.setImages(saved.images, false);
        } else {
          this.setRatio(this.ratio, false);
        }
      }
      this._lastBoundsSig = "";
      this._syncBounds();
      return r;
    };

    // Set comfortable initial size for newly created nodes
    if (!this.node.size || this.node.size[0] < 360 || this.node.size[1] < 400) {
      this.node.setSize?.([Math.max(380, this.node.size?.[0] || 0), Math.max(440, this.node.size?.[1] || 0)]);
    }
    this._syncBounds();
  }

  _clampPan(lw, lh) {
    if (this.zoom <= 1) {
      this.panX = 0;
      this.panY = 0;
      return;
    }
    const minX = lw * (1 - this.zoom);
    const minY = lh * (1 - this.zoom);
    this.panX = Math.max(minX, Math.min(0, this.panX));
    this.panY = Math.max(minY, Math.min(0, this.panY));
  }

  _applyTransform() {
    if (this.zoom <= 1.001) {
      this.layers.style.transform = "";
      this.stage.classList.remove("is-zoomed");
      this.zoomPill.classList.remove("is-visible");
    } else {
      this.layers.style.transform = `translate3d(${this.panX.toFixed(2)}px, ${this.panY.toFixed(2)}px, 0) scale(${this.zoom.toFixed(4)})`;
      this.stage.classList.add("is-zoomed");
      this.zoomPill.textContent = `${Math.round(this.zoom * 100)}%`;
      this.zoomPill.classList.add("is-visible");
    }
  }

  resetZoom() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this._applyTransform();
  }

  _syncBounds(sizeOverride) {
    if (!this.domWidget || !this.node) return;
    const sz = sizeOverride || this.node.size;
    if (!sz) return;
    const w = Math.max(280, sz[0]);
    const h = sz[1];
    const topY = typeof this.domWidget.y === "number" && this.domWidget.y > 0 ? this.domWidget.y : 52;
    const sig = `${w}|${h}|${topY}`;
    if (sig === this._lastBoundsSig) return;
    this._lastBoundsSig = sig;
    const availH = Math.max(220, h - topY);
    if (this.domWidget.width !== w) this.domWidget.width = w;
    if (this.domWidget.computedHeight !== availH) this.domWidget.computedHeight = availH;
    if (this.zoom > 1.001) {
      const lw = this.stage.clientWidth || w;
      const lh = this.stage.clientHeight || Math.max(140, availH - 46);
      this._clampPan(lw, lh);
      this._applyTransform();
    }
  }

  setImages(list, persist = true) {
    this.items = list;
    const itemA = list.find((d) => d.slot === "A") || list[0] || null;
    const itemB = list.find((d) => d.slot === "B") || (list.length > 1 ? list[1] : null);

    this.hasA = Boolean(itemA && itemA.filename);
    this.hasB = Boolean(itemB && itemB.filename);

    if (this.hasA) {
      this.imgA.src = buildViewUrl(itemA);
      this.imgA.classList.add("is-loaded");
    } else {
      this.imgA.removeAttribute("src");
      this.imgA.classList.remove("is-loaded");
    }

    if (this.hasB) {
      this.imgB.src = buildViewUrl(itemB);
      this.imgB.classList.add("is-loaded");
    } else {
      this.imgB.removeAttribute("src");
      this.imgB.classList.remove("is-loaded");
    }

    const hasAny = this.hasA || this.hasB;
    this.stage.classList.toggle("is-empty", !hasAny);
    this.emptyEl.style.display = hasAny ? "none" : "flex";

    const metaParts = [];
    if (this.hasA && itemA.width && itemA.height) metaParts.push(`A ${itemA.width}×${itemA.height}`);
    if (this.hasB && itemB.width && itemB.height) metaParts.push(`B ${itemB.width}×${itemB.height}`);
    this.metaEl.textContent = metaParts.join(" · ");
    this.metaEl.classList.toggle("has-data", metaParts.length > 0);

    if (persist) {
      this.node.properties.formless_compare = {
        ratio: this.ratio,
        images: list,
      };
    }

    this.setRatio(this.hasA && !this.hasB ? 0 : this.ratio, false);
  }

  setRatio(nextRatio, persist = false) {
    const t = Math.max(0, Math.min(1, Number(nextRatio) || 0));
    this.ratio = t;

    if (this.hasA && this.hasB) {
      if (SUPPORTS_PLUS_LIGHTER) {
        // True linear cross-fade: (1 - t) * A + t * B with zero mid-point darkening
        this.imgA.style.opacity = String(1 - t);
        this.imgB.style.opacity = String(t);
      } else {
        this.imgA.style.opacity = "1";
        this.imgB.style.opacity = String(t);
      }
    } else if (this.hasA) {
      this.imgA.style.opacity = "1";
      this.imgB.style.opacity = "0";
    } else {
      this.imgA.style.opacity = "0";
      this.imgB.style.opacity = "0";
    }

    const sliderVal = Math.round(t * 1000);
    if (Number(this.slider.value) !== sliderVal) {
      this.slider.value = String(sliderVal);
    }
    const pct = Math.round(t * 100);
    this.slider.style.setProperty("--flcmp-pct", `${(t * 100).toFixed(2)}%`);
    this.pctEl.textContent = `${pct}%`;

    this.btnA.classList.toggle("is-active", t < 0.5);
    this.btnB.classList.toggle("is-active", t >= 0.5);

    if (persist) {
      this.node.properties.formless_compare = {
        ...(this.node.properties.formless_compare || {}),
        ratio: t,
      };
    }
  }
}

app.registerExtension({
  name: "Formless.ImageCompare",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessImageCompare) return;
    injectCompareStyles();
    node._formlessImageCompare = new FormlessImageCompareController(node);
  },
});
