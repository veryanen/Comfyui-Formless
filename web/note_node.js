/**
 * Formless Workflow Note (H3ExactNote)
 * Large-font, high-contrast annotation card matching OmniDirector Obsidian Emerald-Teal Pro Studio UI.
 * Features:
 * - Default 20px crisp large font (adjustable 14px-48px via A-/A+ pills)
 * - 5 dark studio accent themes (翡翠青 / 琥珀金 / 电光蓝 / 珊瑚红 / 极光紫)
 * - Double-click to edit with matching large-font textarea; Ctrl+Enter / Esc / blur to save
 * - Lightweight safe formatting: # Headings, **Bold Highlight**, `Badges`, - Lists, > Callouts, ①②③ step pills
 * - Freely resizable width + automatic height fit so text is never clipped
 */

import { app } from "../../scripts/app.js";
import {
  FORMLESS_ACCENT_PRESETS,
  applyFormlessNodeTheme,
  hideNativeWidgets,
  injectFormlessStudioStyles,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactNote";
const NOTE_STYLE_ID = "formless-note-node-styles-v1";
const ACCENT_KEYS = Object.keys(FORMLESS_ACCENT_PRESETS);

function injectNoteStyles() {
  if (document.getElementById(NOTE_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = NOTE_STYLE_ID;
  style.textContent = `
    .fln-root {
      --fln-accent: #38c9b8;
      --fln-accent-soft: #62e3d4;
      --fln-accent-bg: rgba(56, 201, 184, 0.14);
      --fln-accent-border: rgba(72, 212, 196, 0.28);
      --fln-hero-bg: linear-gradient(135deg, #1b5c57 0%, #0e2e2d 56%, #0a1b1b 100%);
      --fln-body-bg: #050a0a;
      --fln-card-border: #18302f;
      --fln-quote-bg: rgba(56, 201, 184, 0.08);
      --fln-size: 20px;

      width: 100%;
      height: 100%;
      box-sizing: border-box;
      background: var(--fln-body-bg);
      color: #ebf5f4;
      font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
      padding: 12px 14px 14px 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow: hidden;
      contain: layout style;
    }
    .fln-root * { box-sizing: border-box; }

    .fln-hero {
      background: var(--fln-hero-bg);
      border: 1px solid var(--fln-accent-border);
      border-radius: 15px;
      padding: 11px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      column-gap: 10px;
      row-gap: 8px;
      max-width: 100%;
      min-width: 0;
      flex-shrink: 0;
    }
    .fln-title-wrap {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .fln-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--fln-accent);
      box-shadow: 0 0 10px var(--fln-accent);
      flex-shrink: 0;
    }
    .fln-title-input {
      width: 100%;
      min-width: 80px;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 9px;
      color: #f3fbfa;
      font-family: inherit;
      font-size: calc(var(--fln-size) * 1.08);
      font-weight: 700;
      line-height: 1.3;
      padding: 2px 6px;
      margin-left: -6px;
      outline: none;
      letter-spacing: 0.01em;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .fln-title-input:hover {
      background: rgba(5, 14, 14, 0.32);
      border-color: rgba(255, 255, 255, 0.12);
    }
    .fln-title-input:focus {
      background: rgba(5, 14, 14, 0.68);
      border-color: var(--fln-accent);
    }

    .fln-tools {
      display: inline-flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      max-width: 100%;
      flex-shrink: 0;
      opacity: 0.78;
      transition: opacity 0.15s ease;
    }
    .fln-root:hover .fln-tools,
    .fln-root.is-editing .fln-tools {
      opacity: 1;
    }
    .fln-size-group {
      display: inline-flex;
      align-items: center;
      background: rgba(5, 14, 14, 0.56);
      border: 1px solid var(--fln-accent-border);
      border-radius: 999px;
      padding: 2px;
      gap: 2px;
    }
    .fln-tool-btn {
      border: none;
      background: transparent;
      color: #c7e4e1;
      font-size: 11px;
      font-weight: 600;
      height: 22px;
      padding: 0 7px;
      border-radius: 999px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.12s ease, color 0.12s ease;
    }
    .fln-tool-btn:hover {
      background: var(--fln-accent-bg);
      color: #ffffff;
    }
    .fln-size-val {
      font-size: 11px;
      font-weight: 600;
      color: var(--fln-accent-soft);
      font-variant-numeric: tabular-nums;
      padding: 0 4px;
      user-select: none;
    }

    .fln-swatches {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 7px;
      border-radius: 999px;
      background: rgba(5, 14, 14, 0.56);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .fln-swatch {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1.5px solid rgba(255, 255, 255, 0.25);
      cursor: pointer;
      padding: 0;
      transition: transform 0.12s ease, border-color 0.12s ease;
    }
    .fln-swatch:hover { transform: scale(1.18); }
    .fln-swatch.is-active {
      border-color: #ffffff;
      transform: scale(1.16);
      box-shadow: 0 0 8px currentColor;
    }

    .fln-mode-btn {
      height: 26px;
      padding: 0 11px;
      border-radius: 999px;
      border: 1px solid var(--fln-accent-border);
      background: rgba(5, 14, 14, 0.58);
      color: var(--fln-accent-soft);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .fln-mode-btn:hover {
      background: var(--fln-accent);
      border-color: var(--fln-accent);
      color: #051110;
    }
    .fln-root.is-editing .fln-mode-btn {
      background: var(--fln-accent);
      border-color: var(--fln-accent);
      color: #051110;
    }

    .fln-body-card {
      flex: 1 1 auto;
      min-height: 96px;
      background: #081212;
      border: 1px solid var(--fln-card-border);
      border-radius: 14px;
      padding: 16px 20px;
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      overflow-x: hidden;
      transition: border-color 0.15s ease;
    }
    .fln-root.is-editing .fln-body-card {
      border-color: var(--fln-accent);
      background: #0a1919;
      padding: 12px 14px;
    }
    .fln-body-card::-webkit-scrollbar { width: 6px; }
    .fln-body-card::-webkit-scrollbar-thumb {
      background: rgba(140, 185, 180, 0.22);
      border-radius: 999px;
    }

    /* Reading View — Large High-Contrast Typography */
    .fln-view {
      font-size: var(--fln-size);
      line-height: 1.65;
      color: #edf7f6;
      word-break: break-word;
      user-select: text;
      -webkit-user-select: text;
      cursor: text;
    }
    .fln-root.is-editing .fln-view { display: none; }

    .fln-p {
      margin: 0 0 0.48em 0;
    }
    .fln-p:last-child { margin-bottom: 0; }
    .fln-gap { height: 0.45em; }
    .fln-h1 {
      font-size: 1.24em;
      font-weight: 700;
      color: var(--fln-accent-soft);
      margin: 0.35em 0 0.42em 0;
      padding-bottom: 0.18em;
      border-bottom: 1px solid var(--fln-accent-border);
      line-height: 1.35;
    }
    .fln-h1:first-child { margin-top: 0; }
    .fln-h2 {
      font-size: 1.12em;
      font-weight: 700;
      color: #ffffff;
      margin: 0.35em 0 0.32em 0;
      line-height: 1.4;
    }
    .fln-h2:first-child { margin-top: 0; }
    .fln-li {
      display: flex;
      align-items: flex-start;
      gap: 0.48em;
      margin: 0 0 0.38em 0;
    }
    .fln-li:last-child { margin-bottom: 0; }
    .fln-bullet {
      width: 0.34em;
      height: 0.34em;
      margin-top: 0.64em;
      border-radius: 50%;
      background: var(--fln-accent);
      flex-shrink: 0;
    }
    .fln-li-num {
      color: var(--fln-accent-soft);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }
    .fln-quote {
      margin: 0.35em 0 0.5em 0;
      padding: 0.45em 0.78em;
      border-left: 3.5px solid var(--fln-accent);
      background: var(--fln-quote-bg);
      border-radius: 0 10px 10px 0;
      color: #dff4f2;
    }
    .fln-hr {
      border: none;
      height: 1px;
      background: var(--fln-accent-border);
      margin: 0.6em 0;
    }
    .fln-strong {
      color: var(--fln-accent-soft);
      font-weight: 700;
    }
    .fln-code {
      display: inline-block;
      background: var(--fln-accent-bg);
      border: 1px solid var(--fln-accent-border);
      color: var(--fln-accent-soft);
      border-radius: 7px;
      padding: 0.02em 0.38em;
      font-size: 0.88em;
      font-weight: 600;
      font-family: "Consolas", "Microsoft YaHei", monospace;
      vertical-align: baseline;
    }
    .fln-step-tag {
      display: inline-block;
      color: var(--fln-accent-soft);
      background: var(--fln-accent-bg);
      border: 1px solid var(--fln-accent-border);
      border-radius: 7px;
      padding: 0 0.32em;
      font-weight: 700;
      font-size: 0.94em;
    }
    .fln-empty {
      color: #6b8e8a;
      font-style: italic;
    }

    /* Editor Textarea — Exact Same Large Font */
    .fln-editor {
      display: none;
      width: 100%;
      flex: 1 1 auto;
      min-height: 120px;
      background: transparent;
      border: none;
      color: #f0faf9;
      font-family: inherit;
      font-size: var(--fln-size);
      line-height: 1.65;
      outline: none;
      resize: none;
      padding: 4px 6px;
    }
    .fln-root.is-editing .fln-editor {
      display: block;
    }
    .fln-edit-hint {
      display: none;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #7ca09d;
      padding: 6px 4px 0 4px;
      border-top: 1px dashed var(--fln-card-border);
      margin-top: 8px;
      flex-shrink: 0;
    }
    .fln-root.is-editing .fln-edit-hint {
      display: flex;
    }
  `;
  document.head.appendChild(style);
}

// Safely render inline tokens (**bold**, `code`, 节点① / ①②③ step markers) into a container element
function appendFormattedInline(parent, text) {
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|节点\s*[①②③④⑤⑥⑦⑧⑨⑩]|[①②③④⑤⑥⑦⑧⑨⑩])/g;
  let lastIdx = 0;
  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.className = "fln-strong";
      strong.textContent = raw.slice(2, -2);
      parent.appendChild(strong);
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      const code = document.createElement("code");
      code.className = "fln-code";
      code.textContent = raw.slice(1, -1);
      parent.appendChild(code);
    } else {
      const tag = document.createElement("span");
      tag.className = "fln-step-tag";
      tag.textContent = raw;
      parent.appendChild(tag);
    }
    lastIdx = match.index + raw.length;
  }
  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

function renderRichNoteContent(container, text) {
  container.innerHTML = "";
  const raw = String(text || "");
  if (!raw.trim()) {
    const empty = document.createElement("div");
    empty.className = "fln-empty";
    empty.textContent = "双击此处输入标注说明...";
    container.appendChild(empty);
    return;
  }

  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      const gap = document.createElement("div");
      gap.className = "fln-gap";
      container.appendChild(gap);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const hr = document.createElement("hr");
      hr.className = "fln-hr";
      container.appendChild(hr);
      continue;
    }
    if (trimmed.startsWith("## ")) {
      const h2 = document.createElement("div");
      h2.className = "fln-h2";
      appendFormattedInline(h2, trimmed.slice(3));
      container.appendChild(h2);
      continue;
    }
    if (trimmed.startsWith("# ")) {
      const h1 = document.createElement("div");
      h1.className = "fln-h1";
      appendFormattedInline(h1, trimmed.slice(2));
      container.appendChild(h1);
      continue;
    }
    if (trimmed.startsWith("> ")) {
      const q = document.createElement("div");
      q.className = "fln-quote";
      appendFormattedInline(q, trimmed.slice(2));
      container.appendChild(q);
      continue;
    }
    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      const row = document.createElement("div");
      row.className = "fln-li";
      const dot = document.createElement("span");
      dot.className = "fln-bullet";
      const body = document.createElement("span");
      appendFormattedInline(body, bulletMatch[1]);
      row.append(dot, body);
      container.appendChild(row);
      continue;
    }
    const numMatch = trimmed.match(/^(\d+[.、）)])\s*(.*)$/);
    if (numMatch) {
      const row = document.createElement("div");
      row.className = "fln-li";
      const num = document.createElement("span");
      num.className = "fln-li-num";
      num.textContent = numMatch[1];
      const body = document.createElement("span");
      appendFormattedInline(body, numMatch[2]);
      row.append(num, body);
      container.appendChild(row);
      continue;
    }

    const p = document.createElement("div");
    p.className = "fln-p";
    appendFormattedInline(p, line);
    container.appendChild(p);
  }
}

class FormlessNoteController {
  constructor(node) {
    this.node = node;
    this.isEditing = false;
    this.showNative = false;
    this._syncing = false;
    this._lastBoundsSig = "";
    this._userResizedHeight = false;

    this._buildUI();
    this._setupNode();
    this.syncFromWidgets();
  }

  getWidget(name) {
    return (this.node.widgets || []).find((w) => w.name === name) || null;
  }

  getParam(name, fallback) {
    const w = this.getWidget(name);
    return w && w.value !== undefined && w.value !== null ? w.value : fallback;
  }

  setParam(name, value) {
    const w = this.getWidget(name);
    if (!w || w.value === value) return;
    this._syncing = true;
    try {
      const prev = w.value;
      w.value = value;
      w.callback?.(value, app.canvas, this.node);
      this.node.onWidgetChanged?.(w.name, value, prev, w);
    } finally {
      this._syncing = false;
    }
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  _buildUI() {
    const root = document.createElement("div");
    root.className = "fln-root";
    stopCanvasPointerLeak(root, { allowTextSelection: true });
    this.root = root;

    // --- Hero Header ---
    const hero = document.createElement("div");
    hero.className = "fln-hero";
    this.heroEl = hero;

    const titleWrap = document.createElement("div");
    titleWrap.className = "fln-title-wrap";
    const dot = document.createElement("span");
    dot.className = "fln-dot";
    this.titleInput = document.createElement("input");
    this.titleInput.type = "text";
    this.titleInput.className = "fln-title-input";
    this.titleInput.placeholder = "输入标注标题...";
    this.titleInput.addEventListener("input", () => {
      const val = this.titleInput.value;
      this.setParam("title", val);
      this.node.title = val.trim() || "工作流标注";
    });
    titleWrap.append(dot, this.titleInput);

    const tools = document.createElement("div");
    tools.className = "fln-tools";

    // Font size stepper (A- / 20px / A+)
    const sizeGroup = document.createElement("div");
    sizeGroup.className = "fln-size-group";
    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "fln-tool-btn";
    decBtn.textContent = "A-";
    decBtn.title = "缩小字号";
    decBtn.addEventListener("click", () => this.stepFontSize(-2));

    this.sizeValEl = document.createElement("span");
    this.sizeValEl.className = "fln-size-val";
    this.sizeValEl.textContent = "20px";

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.className = "fln-tool-btn";
    incBtn.textContent = "A+";
    incBtn.title = "放大字号";
    incBtn.addEventListener("click", () => this.stepFontSize(2));
    sizeGroup.append(decBtn, this.sizeValEl, incBtn);

    // 5 Studio Accent Dots
    const swatchWrap = document.createElement("div");
    swatchWrap.className = "fln-swatches";
    this.swatchBtns = new Map();
    for (const key of ACCENT_KEYS) {
      const preset = FORMLESS_ACCENT_PRESETS[key];
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "fln-swatch";
      sw.title = `主题色：${key}`;
      sw.style.background = preset.dot;
      sw.style.color = preset.dot;
      sw.addEventListener("click", () => {
        this.setParam("accent", key);
        this.applyVisuals();
      });
      this.swatchBtns.set(key, sw);
      swatchWrap.appendChild(sw);
    }

    // Edit / Done toggle pill
    this.modeBtn = document.createElement("button");
    this.modeBtn.type = "button";
    this.modeBtn.className = "fln-mode-btn";
    this.modeBtn.textContent = "编辑";
    this.modeBtn.addEventListener("click", () => this.setEditing(!this.isEditing));

    tools.append(sizeGroup, swatchWrap, this.modeBtn);
    hero.append(titleWrap, tools);
    root.appendChild(hero);

    // --- Body Card (Reading View + Large-Font Editor) ---
    const bodyCard = document.createElement("div");
    bodyCard.className = "fln-body-card";
    this.bodyCard = bodyCard;

    this.viewEl = document.createElement("div");
    this.viewEl.className = "fln-view";
    this.viewEl.title = "双击编辑标注内容";
    this.viewEl.addEventListener("dblclick", () => this.setEditing(true));

    this.editorEl = document.createElement("textarea");
    this.editorEl.className = "fln-editor";
    this.editorEl.placeholder = "输入工作流标注说明...\n支持 # 标题、**重点加粗**、`代码标签`、- 列表、> 提示块";
    this.editorEl.addEventListener("input", () => {
      this.setParam("content", this.editorEl.value);
      this._autoGrowEditor();
    });
    this.editorEl.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        this.setEditing(false);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.setEditing(false);
      }
    });

    const editHint = document.createElement("div");
    editHint.className = "fln-edit-hint";
    editHint.innerHTML = `<span>支持 # 标题 · **加粗** · \`标签\` · - 列表 · &gt; 引用 · 节点①</span><span>Ctrl+Enter 完成</span>`;

    bodyCard.append(this.viewEl, this.editorEl, editHint);
    root.appendChild(bodyCard);
  }

  _setupNode() {
    hideNativeWidgets(this.node, "formless_note_ui", false);

    const domWidget = this.node.addDOMWidget("formless_note_ui", "formless_note_ui", this.root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => 180,
      onDraw: () => this._syncDomBounds(),
      afterResize: () => this._syncDomBounds(),
    });
    domWidget.serialize = false;
    if (domWidget.options) domWidget.options.serialize = false;
    delete domWidget.computeSize;
    domWidget.computeLayoutSize = () => ({ minWidth: 380, minHeight: 180 });
    this.domWidget = domWidget;

    // Wrap widgets so external changes (undo / load) reflect immediately
    for (const name of ["title", "content", "font_size", "accent"]) {
      const w = this.getWidget(name);
      if (!w || w._flnWrapped) continue;
      w._flnWrapped = true;
      const orig = w.callback;
      w.callback = (...args) => {
        const res = orig?.apply(w, args);
        if (!this._syncing) this.syncFromWidgets();
        return res;
      };
    }

    const origDrawBg = this.node.onDrawBackground;
    this.node.onDrawBackground = (...args) => {
      this._syncDomBounds();
      return origDrawBg?.apply(this.node, args);
    };

    const origResize = this.node.onResize;
    this.node.onResize = (size) => {
      const r = origResize?.call(this.node, size);
      if (size) {
        if (size[0] < 380) size[0] = 380;
        if (size[1] < 220) size[1] = 220;
      }
      this._userResizedHeight = true;
      this._lastBoundsSig = "";
      this._syncDomBounds(size);
      return r;
    };

    const origConfigure = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origConfigure?.apply(this.node, args);
      setTimeout(() => {
        hideNativeWidgets(this.node, "formless_note_ui", this.showNative);
        this.syncFromWidgets();
        this._syncDomBounds();
      }, 0);
      return r;
    };

    const origMenu = this.node.getExtraMenuOptions;
    this.node.getExtraMenuOptions = (canvas, options) => {
      origMenu?.call(this.node, canvas, options);
      options.push(
        null,
        {
          content: "自适应内容高度",
          callback: () => {
            this._userResizedHeight = false;
            this.fitHeightToContent(true);
          },
        },
        {
          content: this.showNative ? "隐藏原生参数控件" : "显示原生参数控件",
          callback: () => {
            this.showNative = !this.showNative;
            hideNativeWidgets(this.node, "formless_note_ui", this.showNative);
            this.node.graph?.setDirtyCanvas?.(true, true);
          },
        }
      );
    };

    // Initial comfortable wide card size for large readable text
    if (!this.node.size || this.node.size[0] < 540 || this.node.size[1] < 280) {
      const w = Math.max(580, this.node.size?.[0] || 580);
      const h = Math.max(300, this.node.size?.[1] || 300);
      this.node.setSize?.([w, h]);
    }
    setTimeout(() => this.fitHeightToContent(false), 60);
  }

  _topOffset() {
    return typeof this.domWidget?.last_y === "number" && this.domWidget.last_y > 10
      ? this.domWidget.last_y
      : 32;
  }

  _syncDomBounds(sizeOverride) {
    if (!this.domWidget || !this.node) return;
    const sz = sizeOverride || this.node.size;
    if (!sz) return;
    const w = Math.max(380, sz[0]);
    const h = Math.max(220, sz[1]);
    const topY = typeof this.domWidget.y === "number" && this.domWidget.y > 0 ? this.domWidget.y : this._topOffset();
    const sig = `${w}|${h}|${topY}`;
    if (sig === this._lastBoundsSig) return;
    this._lastBoundsSig = sig;
    const availH = Math.max(180, h - topY - 4);
    if (this.domWidget.width !== w) this.domWidget.width = w;
    if (this.domWidget.computedHeight !== availH) this.domWidget.computedHeight = availH;
  }

  _autoGrowEditor() {
    if (!this.isEditing) return;
    const prevScroll = this.bodyCard.scrollTop;
    this.editorEl.style.height = "auto";
    const needed = Math.max(120, this.editorEl.scrollHeight + 8);
    this.editorEl.style.height = `${needed}px`;
    this.bodyCard.scrollTop = prevScroll;
    this.fitHeightToContent(false);
  }

  fitHeightToContent(forceShrink = false) {
    if (!this.root.isConnected) return;
    const heroH = this.heroEl?.offsetHeight || 54;
    const contentH = this.isEditing
      ? Math.max(140, this.editorEl.scrollHeight + 56)
      : Math.max(96, this.viewEl.scrollHeight + 38);
    const desiredDomH = Math.min(1200, Math.max(200, heroH + contentH + 44));
    const desiredNodeH = Math.ceil(this._topOffset() + desiredDomH + 12);
    const curW = Math.max(380, this.node.size?.[0] || 580);
    const curH = this.node.size?.[1] || 300;
    const nextH = forceShrink ? desiredNodeH : Math.max(curH, desiredNodeH);
    if (Math.abs(nextH - curH) > 4) {
      this.node.setSize?.([curW, nextH]);
      this._lastBoundsSig = "";
      this._syncDomBounds([curW, nextH]);
      this.node.graph?.setDirtyCanvas?.(true, true);
    }
  }

  stepFontSize(delta) {
    const cur = Math.round(Number(this.getParam("font_size", 20)) || 20);
    const next = Math.max(14, Math.min(48, cur + delta));
    this.setParam("font_size", next);
    this.applyVisuals();
    requestAnimationFrame(() => this.fitHeightToContent(false));
  }

  setEditing(edit) {
    this.isEditing = Boolean(edit);
    this.root.classList.toggle("is-editing", this.isEditing);
    this.modeBtn.textContent = this.isEditing ? "完成" : "编辑";
    if (this.isEditing) {
      this.editorEl.value = String(this.getParam("content", "") || "");
      requestAnimationFrame(() => {
        this._autoGrowEditor();
        this.editorEl.focus();
      });
    } else {
      renderRichNoteContent(this.viewEl, this.getParam("content", ""));
      requestAnimationFrame(() => this.fitHeightToContent(false));
    }
  }

  applyVisuals() {
    const fontSize = Math.max(14, Math.min(48, Math.round(Number(this.getParam("font_size", 20)) || 20)));
    const accentKey = String(this.getParam("accent", "翡翠青") || "翡翠青");
    const preset = FORMLESS_ACCENT_PRESETS[accentKey] || FORMLESS_ACCENT_PRESETS["翡翠青"];

    applyFormlessNodeTheme(this.node, preset);

    this.root.style.setProperty("--fln-size", `${fontSize}px`);
    this.root.style.setProperty("--fln-accent", preset.accent);
    this.root.style.setProperty("--fln-accent-soft", preset.accentSoft);
    this.root.style.setProperty("--fln-accent-bg", preset.accentBg);
    this.root.style.setProperty("--fln-accent-border", preset.accentBorder);
    this.root.style.setProperty("--fln-hero-bg", preset.heroBg);
    this.root.style.setProperty("--fln-body-bg", preset.bodyColor);
    this.root.style.setProperty("--fln-card-border", preset.cardBorder);
    this.root.style.setProperty("--fln-quote-bg", preset.quoteBg);

    this.sizeValEl.textContent = `${fontSize}px`;
    for (const [key, btn] of this.swatchBtns.entries()) {
      btn.classList.toggle("is-active", key === preset.key);
    }
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  syncFromWidgets() {
    const title = String(this.getParam("title", "工作流标注") || "");
    const content = String(this.getParam("content", "") || "");
    if (document.activeElement !== this.titleInput) {
      this.titleInput.value = title;
    }
    if (title.trim()) {
      this.node.title = title.trim();
    }
    if (document.activeElement !== this.editorEl) {
      this.editorEl.value = content;
    }
    renderRichNoteContent(this.viewEl, content);
    this.applyVisuals();
  }
}

app.registerExtension({
  name: "Formless.WorkflowNote",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessNoteController) return;
    injectFormlessStudioStyles();
    injectNoteStyles();
    node._formlessNoteController = new FormlessNoteController(node);
  },
});
