/**
 * Formless Unified Obsidian Emerald-Teal Pro Studio Theme
 * Design language aligned with ComfyUI-H3-OmniDirector:
 * - Obsidian-teal node shell (#091313 header / #050a0a body)
 * - Emerald hero gradient cards, #081212 inputs, #0e2423 elevated rows, #38c9b8 accents
 * - Rounded 12-16px panels, 999px status pills, smooth toggles & player-style sliders
 */

export const FORMLESS_HEADER_COLOR = "#091313";
export const FORMLESS_BODY_COLOR = "#050a0a";
export const FORMLESS_STYLE_ID = "formless-unified-studio-v1";

export const FORMLESS_ACCENT_PRESETS = {
  "翡翠青": {
    key: "翡翠青",
    dot: "#38c9b8",
    accent: "#38c9b8",
    accentSoft: "#62e3d4",
    accentBg: "rgba(56, 201, 184, 0.14)",
    accentBorder: "rgba(72, 212, 196, 0.28)",
    heroBg: "linear-gradient(135deg, #1b5c57 0%, #0e2e2d 56%, #0a1b1b 100%)",
    headerColor: "#091313",
    bodyColor: "#050a0a",
    cardBorder: "#18302f",
    quoteBg: "rgba(56, 201, 184, 0.08)",
  },
  "琥珀金": {
    key: "琥珀金",
    dot: "#f5b041",
    accent: "#f5b041",
    accentSoft: "#ffd27d",
    accentBg: "rgba(245, 176, 65, 0.14)",
    accentBorder: "rgba(245, 176, 65, 0.30)",
    heroBg: "linear-gradient(135deg, #5c3d14 0%, #2e200b 56%, #140f08 100%)",
    headerColor: "#141009",
    bodyColor: "#0a0805",
    cardBorder: "#302616",
    quoteBg: "rgba(245, 176, 65, 0.08)",
  },
  "电光蓝": {
    key: "电光蓝",
    dot: "#4f9cff",
    accent: "#4f9cff",
    accentSoft: "#8dc0ff",
    accentBg: "rgba(79, 156, 255, 0.15)",
    accentBorder: "rgba(79, 156, 255, 0.30)",
    heroBg: "linear-gradient(135deg, #173d6e 0%, #0d213d 56%, #07101c 100%)",
    headerColor: "#09101a",
    bodyColor: "#05080e",
    cardBorder: "#172940",
    quoteBg: "rgba(79, 156, 255, 0.08)",
  },
  "珊瑚红": {
    key: "珊瑚红",
    dot: "#e6737e",
    accent: "#e6737e",
    accentSoft: "#ffa3ac",
    accentBg: "rgba(230, 115, 126, 0.15)",
    accentBorder: "rgba(230, 115, 126, 0.30)",
    heroBg: "linear-gradient(135deg, #5e2029 0%, #301116 56%, #14090b 100%)",
    headerColor: "#14090b",
    bodyColor: "#0a0506",
    cardBorder: "#33191e",
    quoteBg: "rgba(230, 115, 126, 0.08)",
  },
  "极光紫": {
    key: "极光紫",
    dot: "#a78bfa",
    accent: "#a78bfa",
    accentSoft: "#cbb8ff",
    accentBg: "rgba(167, 139, 250, 0.15)",
    accentBorder: "rgba(167, 139, 250, 0.30)",
    heroBg: "linear-gradient(135deg, #3c246b 0%, #20133a 56%, #0e0917 100%)",
    headerColor: "#0f0b17",
    bodyColor: "#07050c",
    cardBorder: "#261b3d",
    quoteBg: "rgba(167, 139, 250, 0.08)",
  },
};

export function injectFormlessStudioStyles() {
  if (document.getElementById(FORMLESS_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = FORMLESS_STYLE_ID;
  style.textContent = `
    .fl-root {
      background: #050a0a;
      color: #ebf5f4;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 12.5px;
      width: 100%;
      height: auto;
      box-sizing: border-box;
      padding: 12px 14px 14px 14px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      overflow-x: clip;
      overflow-y: visible;
      min-width: 0;
      user-select: none;
      -webkit-user-select: none;
    }
    .fl-root * { box-sizing: border-box; }

    .fl-hero {
      background: linear-gradient(135deg, #1b5c57 0%, #0e2e2d 56%, #0a1b1b 100%);
      border: 1px solid rgba(72, 212, 196, 0.22);
      border-radius: 15px;
      padding: 11px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      column-gap: 10px;
      row-gap: 8px;
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }
    .fl-box {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    .fl-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .fl-between {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      column-gap: 10px;
      row-gap: 6px;
      min-width: 0;
    }
    .fl-grid2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .fl-grid3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .fl-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }
    .fl-label-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .fl-label {
      font-size: 12px;
      color: #e4f2f1;
      font-weight: 600;
      letter-spacing: 0.02em;
      line-height: 1.35;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-desc {
      font-size: 11px;
      color: #7ca09d;
      line-height: 1.5;
    }
    .fl-mono {
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      color: #44cfc0;
      font-weight: 600;
    }
    .fl-linked-badge {
      font-size: 10px;
      font-weight: 600;
      color: #62e3d4;
      background: rgba(56, 201, 184, 0.14);
      border: 1px solid rgba(56, 201, 184, 0.35);
      border-radius: 999px;
      padding: 1px 7px;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .fl-input, .fl-select, .fl-textarea {
      width: 100%;
      background: #081212;
      border: 1px solid #18302f;
      color: #edf7f6;
      border-radius: 12px;
      padding: 8px 12px;
      font-size: 12px;
      line-height: 1.45;
      font-family: inherit;
      outline: none;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .fl-select {
      cursor: pointer;
    }
    .fl-select option {
      background: #0c1f1e;
      color: #edf7f6;
    }
    .fl-input:focus, .fl-select:focus, .fl-textarea:focus {
      background: #0d2120;
      border-color: #38c9b8;
    }
    .fl-input:disabled, .fl-select:disabled, .fl-textarea:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .fl-num-inline {
      width: 66px;
      padding: 5px 6px;
      text-align: center;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 600;
      color: #44cfc0;
      background: #071313;
      border: 1px solid #18302f;
      border-radius: 9px;
      flex-shrink: 0;
      outline: none;
      -moz-appearance: textfield;
    }
    .fl-num-inline:focus {
      border-color: #38c9b8;
      background: #0d2120;
    }
    .fl-num-inline::-webkit-outer-spin-button,
    .fl-num-inline::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }

    .fl-range-row {
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .fl-range {
      -webkit-appearance: none;
      appearance: none;
      width: 100%;
      height: 4px;
      background: #162e2d;
      border: none;
      border-radius: 999px;
      outline: none;
      flex: 1;
      cursor: pointer;
    }
    .fl-range::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      border: 2.5px solid #38c9b8;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      transition: transform 0.12s ease;
    }
    .fl-range::-webkit-slider-thumb:hover {
      transform: scale(1.12);
    }
    .fl-range::-moz-range-thumb {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      border: 2.5px solid #38c9b8;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
    }

    .fl-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
      user-select: none;
      background: #0b1c1c;
      border: 1px solid #152e2d;
      border-radius: 12px;
      padding: 8px 12px;
      font-size: 12px;
      font-weight: 500;
      color: #d7eeec;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .fl-toggle:hover {
      border-color: #264d4b;
      background: #0e2423;
    }
    .fl-toggle input { display: none; }
    .fl-switch {
      width: 34px;
      height: 18px;
      background: #132928;
      border-radius: 999px;
      position: relative;
      transition: background 0.18s ease, border-color 0.18s ease;
      flex-shrink: 0;
      border: 1px solid #1f3e3d;
    }
    .fl-switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #87aba8;
      transition: transform 0.18s ease, background 0.18s ease;
    }
    .fl-toggle input:checked + .fl-switch {
      background: #239e90;
      border-color: #38c9b8;
    }
    .fl-toggle input:checked + .fl-switch::after {
      transform: translateX(16px);
      background: #effaf9;
    }

    .fl-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      background: rgba(5, 14, 14, 0.48);
      border: 1px solid #1d3837;
      color: #93b7b4;
      white-space: nowrap;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-pill > span:not(.fl-dot) {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-pill-ok {
      background: rgba(5, 14, 14, 0.5);
      border-color: rgba(56, 201, 184, 0.42);
      color: #62e3d4;
      font-weight: 600;
    }
    .fl-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #38c9b8;
      box-shadow: 0 0 8px rgba(56, 201, 184, 0.65);
      flex-shrink: 0;
    }

    .fl-btn {
      background: #0e2524;
      border: 1px solid #1a3a39;
      color: #6ad8ca;
      border-radius: 12px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      flex-shrink: 0;
      max-width: 100%;
      transition: all 0.15s ease;
      white-space: nowrap;
    }
    .fl-btn:hover:not(:disabled) {
      background: #143332;
      border-color: #38c9b8;
      color: #e8faf8;
    }
    .fl-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .fl-btn-primary {
      background: #1f8f83;
      border-color: #2aa396;
      color: #effaf8;
      font-weight: 600;
    }
    .fl-btn-primary:hover:not(:disabled) {
      background: #27a699;
      border-color: #3cc2b4;
      color: #ffffff;
    }
    .fl-btn-danger {
      background: #1f1417;
      border-color: rgba(224, 108, 117, 0.36);
      color: #e68c94;
      font-weight: 500;
    }
    .fl-btn-danger:hover:not(:disabled) {
      background: #b83d4a;
      border-color: #d95563;
      color: #ffffff;
    }
    .fl-btn-sm {
      padding: 4px 10px;
      font-size: 11px;
      border-radius: 999px;
    }

    .fl-details {
      background: #0b1c1c;
      border: 1px solid #152e2d;
      border-radius: 13px;
      padding: 10px 13px;
    }
    .fl-details summary {
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      color: #8eb3b0;
      user-select: none;
      list-style: none;
    }
    .fl-details summary::-webkit-details-marker { display: none; }
    .fl-details summary::before { content: "▸ "; color: #38c9b8; }
    .fl-details[open] summary::before { content: "▾ "; }
    .fl-details-body {
      margin-top: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .fl-card {
      background: #0e2423;
      border: 1px solid #163332;
      border-radius: 14px;
      padding: 10px 12px;
    }

    .fl-monitor {
      position: relative;
      width: 100%;
      min-height: 168px;
      background: linear-gradient(160deg, #0d2322 0%, #050c0c 100%);
      border: 1px solid #173433;
      border-radius: 14px;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .fl-monitor-img {
      max-width: 100%;
      max-height: 240px;
      object-fit: contain;
      display: block;
    }
    .fl-hud-tl, .fl-hud-tr {
      position: absolute;
      top: 8px;
      background: rgba(5, 12, 12, 0.86);
      backdrop-filter: blur(6px);
      border: 1px solid #1d3c3b;
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-hud-tl { left: 8px; max-width: 48%; color: #ebf5f4; display: inline-flex; align-items: center; gap: 5px; font-weight: 500; }
    .fl-hud-tr { right: 8px; max-width: 46%; color: #62e3d4; font-variant-numeric: tabular-nums; }

    /* 折叠分类文件夹 LoRA / 模型选择器 */
    .fl-fp-trigger {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      flex: 0 0 auto;
      min-width: 0;
      max-width: 100%;
      background: #081212;
      border: 1px solid #18302f;
      color: #edf7f6;
      border-radius: 12px;
      padding: 8px 11px;
      font-size: 12px;
      line-height: 1.4;
      font-family: inherit;
      cursor: pointer;
      outline: none;
      text-align: left;
      overflow: hidden;
      transition: border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease;
    }
    .fll-row > .fl-fp-trigger {
      width: auto;
      flex: 1 1 130px;
      min-width: 96px;
    }
    .fl-fp-trigger:hover,
    .fl-fp-trigger.is-open {
      background: #0d2120;
      border-color: #38c9b8;
    }
    .fl-fp-trigger-text {
      flex: 1 1 auto;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-fp-caret {
      flex-shrink: 0;
      color: #7ca09d;
      font-size: 10px;
      transition: transform 0.15s ease;
    }
    .fl-fp-trigger.is-open .fl-fp-caret {
      transform: rotate(180deg);
      color: #38c9b8;
    }
    .fl-fp-menu {
      position: fixed;
      z-index: 999999;
      min-width: 280px;
      max-width: 440px;
      background: #071313;
      border: 1px solid #224c4a;
      border-radius: 14px;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(56, 201, 184, 0.12);
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      color: #ebf5f4;
      box-sizing: border-box;
      user-select: none;
    }
    .fl-fp-menu * { box-sizing: border-box; }
    .fl-fp-search {
      width: 100%;
      background: #0b1c1c;
      border: 1px solid #1b3b3a;
      border-radius: 10px;
      color: #edf7f6;
      padding: 7px 11px;
      font-size: 12px;
      font-family: inherit;
      outline: none;
    }
    .fl-fp-search:focus {
      border-color: #38c9b8;
      background: #0e2423;
    }
    .fl-fp-search::placeholder { color: #678a87; }
    .fl-fp-list {
      max-height: 320px;
      overflow-y: auto;
      overflow-x: hidden;
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding-right: 2px;
    }
    .fl-fp-list::-webkit-scrollbar { width: 5px; }
    .fl-fp-list::-webkit-scrollbar-thumb { background: rgba(72, 212, 196, 0.28); border-radius: 999px; }
    .fl-fp-folder {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 7px 9px;
      border-radius: 9px;
      background: #0b1d1c;
      border: 1px solid #142f2e;
      color: #d6f0ee;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease;
    }
    .fl-fp-folder:hover {
      background: #112b2a;
      border-color: #255754;
    }
    .fl-fp-folder.is-open {
      background: #102a29;
      border-color: rgba(56, 201, 184, 0.36);
      color: #62e3d4;
    }
    .fl-fp-arrow {
      width: 12px;
      font-size: 10px;
      color: #38c9b8;
      text-align: center;
      flex-shrink: 0;
    }
    .fl-fp-fname {
      flex: 1 1 auto;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-fp-count {
      font-size: 10.5px;
      font-weight: 600;
      color: #7ca09d;
      background: rgba(5, 14, 14, 0.55);
      border: 1px solid #183635;
      border-radius: 999px;
      padding: 1px 7px;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }
    .fl-fp-children {
      display: flex;
      flex-direction: column;
      gap: 2px;
      margin: 2px 0 4px 12px;
      padding-left: 8px;
      border-left: 1px solid rgba(56, 201, 184, 0.22);
    }
    .fl-fp-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 9px;
      border-radius: 8px;
      font-size: 12px;
      color: #cde3e1;
      cursor: pointer;
      transition: background 0.1s ease, color 0.1s ease;
    }
    .fl-fp-item:hover {
      background: #133130;
      color: #ffffff;
    }
    .fl-fp-item.is-selected {
      background: rgba(31, 143, 131, 0.24);
      border: 1px solid rgba(56, 201, 184, 0.42);
      color: #62e3d4;
      font-weight: 600;
    }
    .fl-fp-item-name {
      flex: 1 1 auto;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .fl-fp-empty {
      text-align: center;
      padding: 18px 10px;
      color: #709390;
      font-size: 11.5px;
    }
  `;
  document.head.appendChild(style);
}

export function applyFormlessNodeTheme(node, preset = null) {
  if (!node) return;
  const header = preset?.headerColor || FORMLESS_HEADER_COLOR;
  const body = preset?.bodyColor || FORMLESS_BODY_COLOR;
  node.color = header;
  node.bgcolor = body;
}

export function stopCanvasPointerLeak(el, { allowTextSelection = false } = {}) {
  for (const evt of ["pointerdown", "mousedown"]) {
    el.addEventListener(evt, (e) => {
      if (e.button !== 2) e.stopPropagation();
    });
  }
  for (const evt of ["click", "dblclick"]) {
    el.addEventListener(evt, (e) => e.stopPropagation());
  }
  if (allowTextSelection) {
    el.addEventListener("keydown", (e) => e.stopPropagation());
    el.addEventListener("keyup", (e) => e.stopPropagation());
  }
}

export function hideNativeWidgets(node, exceptDomName, showNative = false) {
  for (const w of node.widgets || []) {
    if (w.name === exceptDomName) continue;
    if (!showNative) {
      if (!w._flOrigSaved) {
        w._flOrigSaved = true;
        w._flOrigType = w.type;
        w._flOrigComputeSize = w.computeSize;
        w._flOrigDraw = w.draw;
      }
      w.type = "hidden";
      w.hidden = true;
      w.computeSize = () => [0, -4];
      w.draw = () => {};
    } else if (w._flOrigSaved) {
      w.type = w._flOrigType;
      w.hidden = false;
      if (w._flOrigComputeSize) w.computeSize = w._flOrigComputeSize;
      else delete w.computeSize;
      if (w._flOrigDraw) w.draw = w._flOrigDraw;
      else delete w.draw;
    }
  }
}

export function mountAutoFitDomWidget(node, domName, root, { minWidth = 340, minHeight = 120, gap = 14, padV = 34 } = {}) {
  let currentH = minHeight;
  let showNative = false;

  const domWidget = node.addDOMWidget(domName, "div", root, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => currentH,
    getHeight: () => currentH,
  });
  domWidget.serialize = false;
  if (domWidget.options) domWidget.options.serialize = false;
  hideNativeWidgets(node, domName, false);

  const measureExactContentHeight = () => {
    const children = Array.from(root.children).filter(
      (el) => el.style.display !== "none" && el.offsetHeight > 0
    );
    if (!children.length) return minHeight;
    let sum = padV;
    for (let i = 0; i < children.length; i++) {
      sum += Math.ceil(children[i].offsetHeight) + 1;
      if (i > 0) sum += gap;
    }
    return Math.max(72, Math.ceil(sum));
  };

  const getTopOffset = () => {
    const visibleInputs = (node.inputs || []).filter((i) => !i.widget || i.link != null).length;
    const slotRows = Math.max(visibleInputs, node.outputs?.length || 0);
    if (typeof domWidget.last_y === "number" && domWidget.last_y > 14) {
      return domWidget.last_y;
    }
    return Math.max(30, slotRows * 21 + 16);
  };

  const shrinkMinW = Math.min(minWidth, 320);
  // Ensure freshly created nodes open at their designed comfortable `minWidth`
  // instead of LiteGraph's cramped default width, while still allowing manual narrowing to `shrinkMinW`.
  if (!node._flWidthInit) {
    node._flWidthInit = true;
    const initW = Math.ceil(node.size?.[0] || 0);
    if (initW < minWidth) {
      node.size = [minWidth, Math.ceil(node.size?.[1] || minHeight + 60)];
    }
  }
  domWidget.computeSize = () => [shrinkMinW, currentH + 6];
  node.computeSize = function () {
    const nativeExtra = showNative ? 260 : 0;
    const h = Math.ceil(getTopOffset() + currentH + nativeExtra + 16);
    return [shrinkMinW, h];
  };

  const resizeToFit = () => {
    if (!root.isConnected) return;
    if (root.parentElement) {
      root.parentElement.style.overflowX = "clip";
      root.parentElement.style.overflowY = "visible";
    }
    const measured = measureExactContentHeight();
    const topY = getTopOffset();
    const nativeExtra = showNative ? 260 : 0;
    const targetH = Math.ceil(topY + measured + nativeExtra + 16);
    const curW = Math.ceil(node.size?.[0] || minWidth);
    const targetW = Math.max(shrinkMinW, curW);

    if (
      Math.abs(measured - currentH) > 1 ||
      Math.abs((node.size?.[1] || 0) - targetH) > 2 ||
      Math.abs((node.size?.[0] || 0) - targetW) > 1
    ) {
      currentH = measured;
      domWidget.computedHeight = measured + 6;
      root.style.height = "auto";
      node.size[0] = targetW;
      node.size[1] = targetH;
      node.setSize?.([targetW, targetH]);
      node.graph?.setDirtyCanvas?.(true, true);
    }
  };

  const scheduleFit = () => {
    requestAnimationFrame(() => {
      resizeToFit();
      setTimeout(resizeToFit, 70);
    });
  };

  const setShowNative = (next) => {
    showNative = Boolean(next);
    hideNativeWidgets(node, domName, showNative);
    scheduleFit();
  };

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => resizeToFit());
    const observeChildren = () => {
      for (const ch of root.children) ro.observe(ch);
    };
    observeChildren();
    const mo = new MutationObserver(() => {
      observeChildren();
      scheduleFit();
    });
    mo.observe(root, { childList: true, subtree: true });

    const origRemoved = node.onRemoved;
    node.onRemoved = function () {
      ro.disconnect();
      mo.disconnect();
      return origRemoved?.apply(this, arguments);
    };
  }

  // Right-click menu toggle to reveal native widgets if needed
  const origMenu = node.getExtraMenuOptions;
  node.getExtraMenuOptions = function (canvas, options) {
    origMenu?.call(this, canvas, options);
    options.push(null, {
      content: showNative ? "隐藏原生参数控件" : "显示原生参数控件",
      callback: () => setShowNative(!showNative),
    });
  };

  node._flAutoFit = scheduleFit;
  scheduleFit();
  return { domWidget, scheduleFit, setShowNative, getShowNative: () => showNative };
}

/* ============================================================================
 * 共享折叠分类文件夹 LoRA 选择器（先显示文件夹，点一下下方再展开列出 LoRA）
 * ========================================================================== */
let activeFlFolderMenu = null;

function closeActiveFlFolderMenu() {
  if (!activeFlFolderMenu) return;
  try {
    activeFlFolderMenu.cleanup();
  } catch {
    // ignore
  }
  activeFlFolderMenu = null;
}

function buildLoraFolderTree(items) {
  const root = { name: "", fullKey: "", dirs: new Map(), files: [], count: 0 };
  for (const raw of items || []) {
    const full = String(raw || "");
    if (!full) continue;
    const parts = full.split(/[\\/]+/).filter(Boolean);
    if (parts.length <= 1) {
      root.files.push({ label: full, fullPath: full });
      root.count += 1;
      continue;
    }
    let cur = root;
    let keyAcc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      keyAcc = keyAcc ? `${keyAcc}/${seg}` : seg;
      if (!cur.dirs.has(seg)) {
        cur.dirs.set(seg, { name: seg, fullKey: keyAcc, dirs: new Map(), files: [], count: 0 });
      }
      cur = cur.dirs.get(seg);
      cur.count += 1;
    }
    cur.files.push({ label: parts[parts.length - 1], fullPath: full });
    root.count += 1;
  }
  return root;
}

function treeContainsValue(node, selectedValue) {
  if (!selectedValue) return false;
  if (node.files.some((f) => f.fullPath === selectedValue)) return true;
  for (const d of node.dirs.values()) {
    if (treeContainsValue(d, selectedValue)) return true;
  }
  return false;
}

const FOLDER_PINNED_SPECIAL = new Set(["自动匹配", "自动", "无", "None", "none", "关闭", "默认"]);

export function createFolderLoraPicker({
  options = [],
  value = "",
  onChange = null,
  extraClass = "",
  placeholder = "🔍 搜索模型、LoRA 或文件夹...",
} = {}) {
  let currentOptions = Array.isArray(options) ? [...options] : [];
  let currentValue = String(value || "");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = extraClass ? `fl-fp-trigger ${extraClass}` : "fl-fp-trigger";

  const txt = document.createElement("span");
  txt.className = "fl-fp-trigger-text";
  const caret = document.createElement("span");
  caret.className = "fl-fp-caret";
  caret.textContent = "▾";
  btn.append(txt, caret);

  const updateLabel = (val) => {
    currentValue = String(val || "");
    const parts = currentValue.split(/[\\/]+/).filter(Boolean);
    txt.textContent = parts.length ? parts[parts.length - 1] : currentValue || "请选择";
    btn.title = currentValue || "点击按分类文件夹搜索与选择";
  };
  updateLabel(currentValue);

  const openMenu = () => {
    if (btn.disabled) return;
    if (activeFlFolderMenu && activeFlFolderMenu.trigger === btn) {
      closeActiveFlFolderMenu();
      return;
    }
    closeActiveFlFolderMenu();

    const menu = document.createElement("div");
    menu.className = "fl-fp-menu";
    for (const evt of ["pointerdown", "mousedown", "click", "wheel"]) {
      menu.addEventListener(evt, (e) => e.stopPropagation());
    }

    const search = document.createElement("input");
    search.type = "text";
    search.className = "fl-fp-search";
    search.placeholder = placeholder;
    search.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") closeActiveFlFolderMenu();
    });

    const listEl = document.createElement("div");
    listEl.className = "fl-fp-list";
    menu.append(search, listEl);

    const allOpts = [...currentOptions];
    if (currentValue && !allOpts.includes(currentValue)) allOpts.unshift(currentValue);
    const pinnedTop = [];
    const treeInput = [];
    for (const o of allOpts) {
      const s = String(o || "");
      if (FOLDER_PINNED_SPECIAL.has(s) || s.startsWith("自动") || s.startsWith("(请将")) {
        pinnedTop.push(s);
      } else {
        treeInput.push(s);
      }
    }
    const tree = buildLoraFolderTree(treeInput);
    const expanded = new Set(); // 默认全部折叠，点一下文件夹下方才展开列出项

    const selectItem = (fullPath) => {
      updateLabel(fullPath);
      closeActiveFlFolderMenu();
      if (typeof onChange === "function") onChange(fullPath);
    };

    const renderFileRow = (fileObj, showDirHint = false) => {
      const row = document.createElement("div");
      row.className = fileObj.fullPath === currentValue ? "fl-fp-item is-selected" : "fl-fp-item";
      row.title = fileObj.fullPath;
      const nameSpan = document.createElement("span");
      nameSpan.className = "fl-fp-item-name";
      nameSpan.textContent = showDirHint ? fileObj.fullPath : fileObj.label;
      row.appendChild(nameSpan);
      if (fileObj.fullPath === currentValue) {
        const chk = document.createElement("span");
        chk.textContent = "✓";
        chk.style.flexShrink = "0";
        row.appendChild(chk);
      }
      row.addEventListener("click", () => selectItem(fileObj.fullPath));
      return row;
    };

    const renderFolderBlock = (dirNode, container) => {
      const isOpen = expanded.has(dirNode.fullKey);
      const hasActive = treeContainsValue(dirNode, currentValue);

      const header = document.createElement("div");
      header.className = isOpen ? "fl-fp-folder is-open" : "fl-fp-folder";
      const arrow = document.createElement("span");
      arrow.className = "fl-fp-arrow";
      arrow.textContent = isOpen ? "▾" : "▸";
      const fIcon = document.createElement("span");
      fIcon.textContent = isOpen ? "📂" : "📁";
      fIcon.style.flexShrink = "0";
      const fname = document.createElement("span");
      fname.className = "fl-fp-fname";
      fname.textContent = dirNode.name;
      header.append(arrow, fIcon, fname);

      if (hasActive && !isOpen) {
        const dot = document.createElement("span");
        dot.className = "fl-dot";
        dot.title = "当前已选项在此文件夹内";
        header.appendChild(dot);
      }

      const cnt = document.createElement("span");
      cnt.className = "fl-fp-count";
      cnt.textContent = String(dirNode.count);
      header.appendChild(cnt);

      header.addEventListener("click", () => {
        if (expanded.has(dirNode.fullKey)) expanded.delete(dirNode.fullKey);
        else expanded.add(dirNode.fullKey);
        renderList();
      });
      container.appendChild(header);

      if (isOpen) {
        const childrenWrap = document.createElement("div");
        childrenWrap.className = "fl-fp-children";
        const subDirs = Array.from(dirNode.dirs.values()).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
        for (const sd of subDirs) {
          renderFolderBlock(sd, childrenWrap);
        }
        const sortedFiles = [...dirNode.files].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        for (const f of sortedFiles) {
          childrenWrap.appendChild(renderFileRow(f, false));
        }
        container.appendChild(childrenWrap);
      }
    };

    const renderList = () => {
      listEl.innerHTML = "";
      const q = search.value.trim().toLowerCase();
      if (q) {
        const matched = allOpts.filter((o) => String(o).toLowerCase().includes(q));
        if (!matched.length) {
          const em = document.createElement("div");
          em.className = "fl-fp-empty";
          em.textContent = "未找到匹配项";
          listEl.appendChild(em);
          return;
        }
        for (const m of matched) {
          const parts = String(m).split(/[\\/]+/).filter(Boolean);
          listEl.appendChild(renderFileRow({ label: parts[parts.length - 1] || m, fullPath: m }, true));
        }
        return;
      }

      for (const sp of pinnedTop) {
        listEl.appendChild(renderFileRow({ label: sp, fullPath: sp }, false));
      }

      const topDirs = Array.from(tree.dirs.values()).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
      if (!topDirs.length) {
        const sortedRoot = [...tree.files].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        for (const f of sortedRoot) listEl.appendChild(renderFileRow(f, false));
        return;
      }

      for (const d of topDirs) {
        renderFolderBlock(d, listEl);
      }
      if (tree.files.length > 0) {
        const rootPseudo = {
          name: "根目录",
          fullKey: "__root__",
          dirs: new Map(),
          files: tree.files,
          count: tree.files.length,
        };
        renderFolderBlock(rootPseudo, listEl);
      }
    };

    search.addEventListener("input", renderList);
    renderList();

    document.body.appendChild(menu);
    btn.classList.add("is-open");

    const rect = btn.getBoundingClientRect();
    const menuW = Math.min(440, Math.max(290, rect.width));
    menu.style.width = `${menuW}px`;
    const menuRect = menu.getBoundingClientRect();
    let left = rect.left;
    if (left + menuW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuW - 12);
    }
    let top = rect.bottom + 6;
    if (top + Math.min(390, menuRect.height + 20) > window.innerHeight - 12) {
      top = Math.max(12, rect.top - Math.min(390, menu.offsetHeight || 280) - 6);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    setTimeout(() => search.focus(), 0);

    const onOutside = (e) => {
      if (!menu.contains(e.target) && !btn.contains(e.target)) {
        closeActiveFlFolderMenu();
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeActiveFlFolderMenu();
    };
    const cleanup = () => {
      btn.classList.remove("is-open");
      menu.remove();
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    activeFlFolderMenu = { trigger: btn, menu, cleanup };
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenu();
  });

  return {
    el: btn,
    setValue: updateLabel,
    getValue: () => currentValue,
    setOptions: (nextOpts) => {
      currentOptions = Array.isArray(nextOpts) ? [...nextOpts] : [];
    },
    setDisabled: (disabled) => {
      btn.disabled = Boolean(disabled);
      btn.style.opacity = btn.disabled ? "0.45" : "1";
      btn.style.cursor = btn.disabled ? "not-allowed" : "pointer";
    },
  };
}

/**
 * 统一翡翠黑自定义下拉选择框（与折叠文件夹 LoRA/模型选择器 100% 视觉同源，彻底告别原生系统丑陋白底下拉框）
 * 选项 >= 6 个时自动展示顶部搜索框。
 */
export function createStudioSelect({
  options = [],
  value = "",
  onChange = null,
  searchable = "auto",
  placeholder = "🔍 搜索选项...",
  extraClass = "",
} = {}) {
  let currentOptions = Array.isArray(options) ? [...options] : [];
  let currentValue = String(value || "");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = extraClass ? `fl-fp-trigger ${extraClass}` : "fl-fp-trigger";
  btn.style.width = "100%";

  const txt = document.createElement("span");
  txt.className = "fl-fp-trigger-text";
  const caret = document.createElement("span");
  caret.className = "fl-fp-caret";
  caret.textContent = "▾";
  btn.append(txt, caret);

  const updateLabel = (val) => {
    currentValue = String(val ?? "");
    txt.textContent = currentValue || "请选择";
    btn.title = currentValue;
  };
  updateLabel(currentValue);

  const openMenu = () => {
    if (btn.disabled) return;
    if (activeFlFolderMenu && activeFlFolderMenu.trigger === btn) {
      closeActiveFlFolderMenu();
      return;
    }
    closeActiveFlFolderMenu();

    const menu = document.createElement("div");
    menu.className = "fl-fp-menu";
    for (const evt of ["pointerdown", "mousedown", "click", "wheel"]) {
      menu.addEventListener(evt, (e) => e.stopPropagation());
    }

    const allOpts = [...currentOptions];
    if (currentValue && !allOpts.includes(currentValue)) allOpts.unshift(currentValue);
    const needSearch = searchable === true || (searchable === "auto" && allOpts.length >= 6);

    let search = null;
    if (needSearch) {
      search = document.createElement("input");
      search.type = "text";
      search.className = "fl-fp-search";
      search.placeholder = placeholder;
      search.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") closeActiveFlFolderMenu();
      });
      menu.appendChild(search);
    }

    const listEl = document.createElement("div");
    listEl.className = "fl-fp-list";
    menu.appendChild(listEl);

    const renderList = () => {
      listEl.innerHTML = "";
      const q = search ? search.value.trim().toLowerCase() : "";
      const filtered = q ? allOpts.filter((o) => String(o).toLowerCase().includes(q)) : allOpts;
      if (!filtered.length) {
        const em = document.createElement("div");
        em.className = "fl-fp-empty";
        em.textContent = "未找到匹配选项";
        listEl.appendChild(em);
        return;
      }
      for (const optVal of filtered) {
        const s = String(optVal);
        const row = document.createElement("div");
        row.className = s === currentValue ? "fl-fp-item is-selected" : "fl-fp-item";
        row.title = s;
        const nameSpan = document.createElement("span");
        nameSpan.className = "fl-fp-item-name";
        nameSpan.textContent = s;
        row.appendChild(nameSpan);
        if (s === currentValue) {
          const chk = document.createElement("span");
          chk.textContent = "✓";
          chk.style.flexShrink = "0";
          row.appendChild(chk);
        }
        row.addEventListener("click", () => {
          updateLabel(s);
          closeActiveFlFolderMenu();
          if (typeof onChange === "function") onChange(s);
        });
        listEl.appendChild(row);
      }
    };
    if (search) search.addEventListener("input", renderList);
    renderList();

    document.body.appendChild(menu);
    btn.classList.add("is-open");

    const rect = btn.getBoundingClientRect();
    const menuW = Math.min(440, Math.max(220, rect.width));
    menu.style.width = `${menuW}px`;
    let left = rect.left;
    if (left + menuW > window.innerWidth - 12) left = Math.max(12, window.innerWidth - menuW - 12);
    let top = rect.bottom + 6;
    if (top + Math.min(360, (menu.offsetHeight || 220) + 16) > window.innerHeight - 12) {
      top = Math.max(12, rect.top - Math.min(360, menu.offsetHeight || 220) - 6);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    if (search) setTimeout(() => search.focus(), 0);

    const onOutside = (e) => {
      if (!menu.contains(e.target) && !btn.contains(e.target)) closeActiveFlFolderMenu();
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeActiveFlFolderMenu();
    };
    const cleanup = () => {
      btn.classList.remove("is-open");
      menu.remove();
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    activeFlFolderMenu = { trigger: btn, menu, cleanup };
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenu();
  });

  return {
    el: btn,
    setValue: updateLabel,
    getValue: () => currentValue,
    setOptions: (nextOpts) => {
      currentOptions = Array.isArray(nextOpts) ? [...nextOpts] : [];
    },
    setDisabled: (disabled) => {
      btn.disabled = Boolean(disabled);
      btn.style.opacity = btn.disabled ? "0.45" : "1";
      btn.style.cursor = btn.disabled ? "not-allowed" : "pointer";
    },
  };
}
