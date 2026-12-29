/**
 * Formless Studio Multi-LoRA Stack Loader (H3ExactLoraLoader)
 * Pixel-matched to OmniDirector's Obsidian Emerald-Teal Pro Studio LoRA rows:
 * - Emerald Hero top bar with live active count pill + Refresh + "＋ 添加 LoRA"
 * - Per-LoRA rounded pine-emerald card: Toggle switch | LoRA select | Range slider | Inline number | Coral "移除" pill
 * - Left MODEL (and optional CLIP) input -> Right MODEL (and CLIP) output
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  applyFormlessNodeTheme,
  createFolderLoraPicker,
  injectFormlessStudioStyles,
  mountAutoFitDomWidget,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactLoraLoader";
const LORA_STYLE_ID = "formless-lora-stack-styles-v1";
let cachedLoras = null;

async function fetchLoraList(force = false) {
  if (!force && Array.isArray(cachedLoras)) return cachedLoras;
  try {
    const resp = await api.fetchApi("/formless/loras");
    if (resp.ok) {
      const data = await resp.json();
      if (Array.isArray(data?.loras)) {
        cachedLoras = data.loras;
        return cachedLoras;
      }
    }
  } catch {
    // Fallback to native /object_info/LoraLoaderModelOnly if custom route unavailable
  }
  try {
    const resp = await api.fetchApi("/object_info/LoraLoaderModelOnly");
    if (resp.ok) {
      const info = await resp.json();
      const list = info?.LoraLoaderModelOnly?.input?.required?.lora_name?.[0];
      if (Array.isArray(list)) {
        cachedLoras = list;
        return cachedLoras;
      }
    }
  } catch {
    // Ignore network errors
  }
  return cachedLoras || [];
}

function injectLoraStackStyles() {
  if (document.getElementById(LORA_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = LORA_STYLE_ID;
  style.textContent = `
    .fll-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      width: 100%;
    }
    .fll-row {
      background: #0e2423;
      border: 1px solid #163332;
      border-radius: 14px;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      column-gap: 9px;
      row-gap: 8px;
      flex-wrap: wrap;
      width: 100%;
      max-width: 100%;
      min-width: 0;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .fll-row:hover {
      border-color: #214a48;
      background: #102a29;
    }
    .fll-row.is-disabled .fll-select,
    .fll-row.is-disabled .fl-fp-trigger,
    .fll-row.is-disabled .fll-range,
    .fll-row.is-disabled .fll-num {
      opacity: 0.56;
    }
    .fll-toggle {
      display: inline-flex;
      align-items: center;
      cursor: pointer;
      user-select: none;
      flex-shrink: 0;
    }
    .fll-toggle input {
      display: none;
    }
    .fll-select {
      flex: 1 1 130px;
      min-width: 96px;
      max-width: 100%;
      overflow: hidden;
      background: #081212;
      border: 1px solid #18302f;
      color: #edf7f6;
      border-radius: 12px;
      padding: 8px 11px;
      font-size: 12px;
      line-height: 1.4;
      font-family: inherit;
      outline: none;
      cursor: pointer;
      text-overflow: ellipsis;
      transition: border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease;
    }
    .fll-select option {
      background: #0c1f1e;
      color: #edf7f6;
    }
    .fll-select:hover,
    .fll-select:focus {
      background: #0d2120;
      border-color: #38c9b8;
    }
    .fll-range {
      -webkit-appearance: none;
      appearance: none;
      flex: 1 1 56px;
      min-width: 44px;
      max-width: 84px;
      width: auto;
      height: 4px;
      background: #162e2d;
      border: none;
      border-radius: 999px;
      outline: none;
      cursor: pointer;
      transition: opacity 0.15s ease;
    }
    .fll-range::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      border: 2.5px solid #38c9b8;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
    }
    .fll-range::-moz-range-thumb {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      border: 2.5px solid #38c9b8;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
    }
    .fll-num {
      width: 54px;
      flex-shrink: 0;
      padding: 5px 5px;
      text-align: center;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 600;
      color: #44cfc0;
      background: #071313;
      border: 1px solid #18302f;
      border-radius: 9px;
      outline: none;
      transition: border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease;
      -moz-appearance: textfield;
    }
    .fll-num:focus {
      border-color: #38c9b8;
      background: #0d2120;
    }
    .fll-num::-webkit-outer-spin-button,
    .fll-num::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
    .fll-empty {
      text-align: center;
      padding: 15px 12px;
      color: #709390;
      font-size: 11.5px;
      border: 1px dashed #1a3635;
      border-radius: 14px;
      width: 100%;
    }
  `;
  document.head.appendChild(style);
}

class FormlessLoraStackController {
  constructor(node) {
    this.node = node;
    this.availableLoras = Array.isArray(cachedLoras) ? [...cachedLoras] : [];
    this._syncing = false;

    applyFormlessNodeTheme(node);
    this._buildUI();
    this._setupLifecycle();
    this.renderStack();
    this.refreshLoras(false);
  }

  getJsonWidget() {
    return (this.node.widgets || []).find((w) => w.name === "lora_stack_json") || null;
  }

  readStack() {
    const w = this.getJsonWidget();
    if (!w) return [];
    try {
      const parsed = JSON.parse(String(w.value || "[]"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  writeStack(stack, rerender = true) {
    const w = this.getJsonWidget();
    const jsonStr = JSON.stringify(stack);
    if (w && w.value !== jsonStr) {
      this._syncing = true;
      try {
        const prev = w.value;
        w.value = jsonStr;
        w.callback?.(jsonStr, app.canvas, this.node);
        this.node.onWidgetChanged?.(w.name, jsonStr, prev, w);
      } finally {
        this._syncing = false;
      }
      this.node.graph?.setDirtyCanvas?.(true, true);
    }
    if (rerender) {
      this.renderStack();
    } else {
      this._updateHeroBadge(stack);
    }
  }

  async refreshLoras(force = false) {
    const list = await fetchLoraList(force);
    if (Array.isArray(list)) {
      this.availableLoras = list;
      this.renderStack();
    }
  }

  _updateHeroBadge(stack) {
    const total = stack.length;
    const active = stack.filter((x) => x.enabled !== false && x.name && !String(x.name).startsWith("(请将")).length;
    if (total === 0) {
      this.statusText.textContent = "LoRA 堆栈 · 未挂载";
    } else {
      this.statusText.textContent = `已启用 ${active} / ${total} 个 LoRA`;
    }
  }

  _buildUI() {
    const root = document.createElement("div");
    root.className = "fl-root";
    stopCanvasPointerLeak(root, { allowTextSelection: true });
    this.root = root;

    // 1. Emerald Hero Top Bar
    const hero = document.createElement("div");
    hero.className = "fl-hero";

    const pill = document.createElement("span");
    pill.className = "fl-pill fl-pill-ok";
    const dot = document.createElement("span");
    dot.className = "fl-dot";
    this.statusText = document.createElement("span");
    this.statusText.textContent = "LoRA 堆栈 · 未挂载";
    pill.append(dot, this.statusText);

    const actions = document.createElement("div");
    actions.style.display = "inline-flex";
    actions.style.alignItems = "center";
    actions.style.flexWrap = "wrap";
    actions.style.flexShrink = "0";
    actions.style.marginLeft = "auto";
    actions.style.gap = "6px";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "fl-btn fl-btn-sm";
    refreshBtn.textContent = "刷新";
    refreshBtn.title = "重新扫描 models/loras 目录";
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "扫描中...";
      await this.refreshLoras(true);
      refreshBtn.textContent = "刷新";
      refreshBtn.disabled = false;
    });

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "fl-btn fl-btn-primary fl-btn-sm";
    addBtn.textContent = "＋ 添加 LoRA";
    addBtn.addEventListener("click", async () => {
      if (!this.availableLoras.length) {
        await this.refreshLoras(true);
      }
      const stack = this.readStack();
      const firstUnused =
        this.availableLoras.find((n) => !stack.some((s) => s.name === n)) ||
        this.availableLoras[0] ||
        "(请将 LoRA 放入 models/loras)";
      stack.push({
        name: firstUnused,
        strength: 1.0,
        enabled: true,
      });
      this.writeStack(stack, true);
    });

    actions.append(refreshBtn, addBtn);
    hero.append(pill, actions);
    root.appendChild(hero);

    // 2. LoRA Rows Container
    this.listEl = document.createElement("div");
    this.listEl.className = "fll-list";
    root.appendChild(this.listEl);
  }

  renderStack() {
    const stack = this.readStack();
    this._updateHeroBadge(stack);
    this.listEl.innerHTML = "";

    if (stack.length === 0) {
      const empty = document.createElement("div");
      empty.className = "fll-empty";
      empty.textContent = "未挂载 LoRA · 点击右上角「＋ 添加 LoRA」随时添加";
      this.listEl.appendChild(empty);
      this.autoFit?.scheduleFit();
      return;
    }

    stack.forEach((item, idx) => {
      const isEnabled = item.enabled !== false;
      const row = document.createElement("div");
      row.className = isEnabled ? "fll-row" : "fll-row is-disabled";

      // 1. Toggle switch
      const tgl = document.createElement("label");
      tgl.className = "fll-toggle";
      tgl.title = isEnabled ? "点击关闭该 LoRA" : "点击启用该 LoRA";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = isEnabled;
      const sw = document.createElement("span");
      sw.className = "fl-switch";
      chk.addEventListener("change", () => {
        stack[idx].enabled = chk.checked;
        row.classList.toggle("is-disabled", !chk.checked);
        tgl.title = chk.checked ? "点击关闭该 LoRA" : "点击启用该 LoRA";
        this.writeStack(stack, false);
      });
      tgl.append(chk, sw);

      // 2. LoRA selector (按分类文件夹折叠，点开文件夹后下方列出 LoRA)
      const opts = this.availableLoras.length
        ? [...this.availableLoras]
        : ["(请将 LoRA 放入 models/loras)"];
      if (item.name && !opts.includes(item.name)) {
        opts.unshift(item.name);
      }
      const picker = createFolderLoraPicker({
        options: opts,
        value: item.name || opts[0] || "",
        onChange: (nextVal) => {
          stack[idx].name = nextVal;
          this.writeStack(stack, false);
        },
      });
      const sel = picker.el;

      // 3. Weight slider
      const curStr = Number.isFinite(Number(item.strength)) ? Number(item.strength) : 1.0;
      const rng = document.createElement("input");
      rng.type = "range";
      rng.className = "fll-range";
      rng.min = "-1";
      rng.max = "2";
      rng.step = "0.05";
      rng.value = String(Math.max(-1, Math.min(2, curStr)));

      // 4. Inline numeric weight box
      const numInp = document.createElement("input");
      numInp.type = "number";
      numInp.className = "fll-num";
      numInp.min = "-5";
      numInp.max = "5";
      numInp.step = "0.05";
      numInp.value = curStr.toFixed(2);
      numInp.title = "可直接输入权重数值（-5.00 ~ 5.00）并回车，或拖动左侧滑块";

      rng.addEventListener("input", () => {
        numInp.value = Number(rng.value).toFixed(2);
      });
      rng.addEventListener("change", () => {
        stack[idx].strength = parseFloat(rng.value);
        this.writeStack(stack, false);
      });

      const commitNum = () => {
        const parsed = parseFloat(numInp.value);
        if (!Number.isFinite(parsed)) {
          numInp.value = Number(stack[idx].strength ?? 1.0).toFixed(2);
          return;
        }
        const clamped = Math.max(-5, Math.min(5, Math.round(parsed * 100) / 100));
        stack[idx].strength = clamped;
        rng.value = String(Math.max(-1, Math.min(2, clamped)));
        numInp.value = clamped.toFixed(2);
        this.writeStack(stack, false);
      };
      numInp.addEventListener("change", commitNum);
      numInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          commitNum();
          numInp.blur();
        }
      });

      // 5. Coral-red Remove pill
      const del = document.createElement("button");
      del.type = "button";
      del.className = "fl-btn fl-btn-danger fl-btn-sm";
      del.textContent = "移除";
      del.addEventListener("click", () => {
        stack.splice(idx, 1);
        this.writeStack(stack, true);
      });

      row.append(tgl, sel, rng, numInp, del);
      this.listEl.appendChild(row);
    });

    this.autoFit?.scheduleFit();
  }

  _setupLifecycle() {
    const w = this.getJsonWidget();
    if (w && !w._fllWrapped) {
      w._fllWrapped = true;
      const orig = w.callback;
      w.callback = (...args) => {
        const res = orig?.apply(w, args);
        if (!this._syncing) this.renderStack();
        return res;
      };
    }

    this.autoFit = mountAutoFitDomWidget(this.node, "formless_lora_stack_ui", this.root, {
      minWidth: 480,
      minHeight: 130,
      gap: 14,
      padV: 32,
    });

    const origConfigure = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origConfigure?.apply(this.node, args);
      setTimeout(() => {
        applyFormlessNodeTheme(this.node);
        this.renderStack();
        this.autoFit?.scheduleFit();
      }, 0);
      return r;
    };
  }
}

app.registerExtension({
  name: "Formless.LoraStackLoader",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessLoraStackCtrl) return;
    injectFormlessStudioStyles();
    injectLoraStackStyles();
    node._formlessLoraStackCtrl = new FormlessLoraStackController(node);
  },
});
