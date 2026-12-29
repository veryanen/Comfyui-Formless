/**
 * Formless Unified Pro Studio UI for all Formless processing & utility nodes.
 * Replaces fragmented native LiteGraph widgets with a cohesive Obsidian Emerald-Teal panel
 * modeled after ComfyUI-H3-OmniDirector, while keeping 100% native widget serialization & link support.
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

// Per-node Studio layout schemas (Chinese labels, grouping, slider ranges, hero badges)
const STUDIO_SPECS = {
  H3ExactSaveImage: {
    badge: "无损保存 · 最小体积",
    minWidth: 380,
    folderPicker: true,
    hasMonitor: true,
    labels: {
      save_path: "自定义保存路径",
      filename_prefix: "文件名前缀",
      format: "画质与体积策略",
      save_metadata: "写入工作流信息",
    },
    placeholders: {
      save_path: "留空则保存到默认 output 目录（或点右上角选择）",
      filename_prefix: "Formless",
    },
    groups: [
      { cols: 1, fields: ["save_path"] },
      { cols: 2, fields: ["filename_prefix", "format"] },
      { cols: 1, fields: ["save_metadata"] },
    ],
  },
  H3ExactVOSR2Upscale: {
    badge: "VOSR 2.0 · 通用加速",
    minWidth: 400,
    seedRandomizer: "seed",
    labels: {
      model: "模型包",
      upscale: "放大倍率",
      seed: "随机种子",
      speed_mode: "加速模式",
      dtype: "计算精度",
      color_alignment: "色彩对齐",
      tile_size: "DiT 分块尺寸",
      tile_overlap: "DiT 分块重叠",
      vae_tile_size: "VAE 分块尺寸",
      vae_tile_overlap: "VAE 分块重叠",
      memory_policy: "显存策略",
      tile_batch: "分块并行批大小",
      torch_compile: "启用 torch.compile",
      temporal_cache: "视频帧时序缓存",
    },
    sliders: {
      upscale: { min: 1, max: 8, step: 1, unit: "×" },
    },
    groups: [
      { cols: 2, fields: ["model", "speed_mode"] },
      { cols: 1, fields: ["upscale"] },
      { cols: 2, fields: ["dtype", "color_alignment"] },
      { cols: 1, fields: ["seed"] },
    ],
    advancedTitle: "分块与显存高级设置",
    advancedGroups: [
      { cols: 2, fields: ["tile_size", "tile_overlap"] },
      { cols: 2, fields: ["vae_tile_size", "vae_tile_overlap"] },
      { cols: 2, fields: ["memory_policy", "tile_batch"] },
      { cols: 2, fields: ["torch_compile", "temporal_cache"] },
    ],
  },
  H3ExactOutpaintCrop: {
    badge: "智能扩图裁剪 · 32x 对齐",
    minWidth: 360,
    labels: {
      max_size: "最大采样长边",
      min_size: "最小采样长边",
      context_ratio: "上下文比例",
      multiple: "尺寸对齐倍数",
    },
    sliders: {
      context_ratio: { min: 0.1, max: 1.5, step: 0.05 },
    },
    groups: [
      { cols: 2, fields: ["max_size", "min_size"] },
      { cols: 1, fields: ["context_ratio"] },
      { cols: 1, fields: ["multiple"] },
    ],
  },
  H3ExactMaskRestore: {
    badge: "原图像素锁死回贴",
    minWidth: 350,
    labels: {
      expand_percent: "遮罩扩展百分比",
      feather_percent: "遮罩羽化百分比",
      color_strength: "颜色还原强度",
    },
    sliders: {
      expand_percent: { min: 0, max: 30, step: 1, unit: "%" },
      feather_percent: { min: 0, max: 30, step: 1, unit: "%" },
      color_strength: { min: 0, max: 1, step: 0.05 },
    },
    groups: [
      { cols: 1, fields: ["expand_percent"] },
      { cols: 1, fields: ["feather_percent"] },
      { cols: 1, fields: ["color_strength"] },
    ],
  },
  H3ExactMaskAnalyze: {
    badge: "遮罩边界与四向扩缩",
    minWidth: 340,
    labels: {
      expand_top: "上扩百分比",
      expand_bottom: "下扩百分比",
      expand_left: "左扩百分比",
      expand_right: "右扩百分比",
    },
    groups: [
      { cols: 2, fields: ["expand_top", "expand_bottom"] },
      { cols: 2, fields: ["expand_left", "expand_right"] },
    ],
  },
  H3ExactMaskCrop: {
    badge: "按遮罩区域裁剪",
    minWidth: 360,
    labels: {
      fill_holes: "遮罩填充",
      expand_top: "扩展系数 · 上",
      expand_bottom: "扩展系数 · 下",
      expand_left: "扩展系数 · 左",
      expand_right: "扩展系数 · 右",
      size_mode: "输出尺寸模式",
      custom_width: "自定义宽",
      custom_height: "自定义高",
      multiple: "倍数取整",
    },
    groups: [
      { cols: 2, fields: ["size_mode", "multiple"] },
      { cols: 1, fields: ["fill_holes"] },
      { cols: 2, fields: ["expand_top", "expand_bottom"] },
      { cols: 2, fields: ["expand_left", "expand_right"] },
    ],
    advancedTitle: "自定义宽高（自定义模式生效）",
    advancedGroups: [{ cols: 2, fields: ["custom_width", "custom_height"] }],
  },
  H3ExactFloatScale: {
    badge: "高精度浮点放大",
    minWidth: 330,
    labels: {
      factor: "放大倍率",
      multiple: "尺寸倍数",
    },
    sliders: {
      factor: { min: 0.25, max: 8, step: 0.05, unit: "×" },
    },
    groups: [
      { cols: 1, fields: ["factor"] },
      { cols: 1, fields: ["multiple"] },
    ],
  },
  H3ExactKeepTone: {
    badge: "参考图保色校正",
    minWidth: 330,
    labels: {
      strength: "校正强度",
      invert: "反转遮罩",
    },
    sliders: {
      strength: { min: 0, max: 1, step: 0.05 },
    },
    groups: [
      { cols: 1, fields: ["strength"] },
      { cols: 1, fields: ["invert"] },
    ],
  },
  H3ExactEditProtect: {
    badge: "采样原图保护锁",
    minWidth: 330,
    labels: {
      mode: "保护模式",
      tolerance: "变化容差",
    },
    sliders: {
      tolerance: { min: 0.25, max: 4, step: 0.05 },
    },
    groups: [
      { cols: 1, fields: ["mode"] },
      { cols: 1, fields: ["tolerance"] },
    ],
  },
  H3ExactRestore: {
    badge: "恢复原图像素与去偏色",
    minWidth: 330,
    labels: {
      feather: "羽化像素",
      remove_tint: "去除全图偏色",
    },
    sliders: {
      feather: { min: 0, max: 128, step: 1, unit: "px" },
    },
    groups: [
      { cols: 1, fields: ["feather"] },
      { cols: 1, fields: ["remove_tint"] },
    ],
  },
  H3ExactTileSplit: {
    badge: "大图智能分块",
    minWidth: 360,
    labels: {
      megapixels: "目标百万像素数",
      tile_megapixels: "单块百万像素数",
      overlap: "重叠像素",
      multiple: "尺寸倍数",
      max_growth: "最大像素增长倍率",
    },
    groups: [
      { cols: 2, fields: ["megapixels", "tile_megapixels"] },
      { cols: 2, fields: ["overlap", "multiple"] },
      { cols: 1, fields: ["max_growth"] },
    ],
  },
  H3ExactTileJoin: {
    badge: "分块无缝羽化拼接",
    minWidth: 330,
    labels: {
      keep_colors: "保色强度",
    },
    sliders: {
      keep_colors: { min: 0, max: 1, step: 0.05 },
    },
    groups: [{ cols: 1, fields: ["keep_colors"] }],
  },
};

function isWidgetInputLinked(node, widgetName) {
  const slot = node.inputs?.find((inp) => inp.name === widgetName);
  return Boolean(slot && slot.link != null);
}

function getWidgetRawType(w) {
  return String(w._flOrigType || w.type || "").toLowerCase();
}

function resolveComboValues(w) {
  const vals = w?.options?.values;
  if (typeof vals === "function") return vals(w) || [];
  if (Array.isArray(vals)) return vals;
  if (vals && typeof vals === "object") return Object.keys(vals);
  return [];
}

function buildViewUrl(item) {
  const params = new URLSearchParams({
    filename: item.filename || "",
    type: item.type || "output",
    subfolder: item.subfolder || "",
  });
  return api.apiURL(`/view?${params.toString()}`);
}

class FormlessStudioPanel {
  constructor(node, spec) {
    this.node = node;
    this.spec = spec;
    this.bindings = new Map();
    this._syncing = false;

    applyFormlessNodeTheme(node);
    this._buildUI();
    this._setupLifecycle();
    this.syncAll();
  }

  getWidget(name) {
    return (this.node.widgets || []).find((w) => w.name === name) || null;
  }

  commitWidgetValue(w, nextVal) {
    if (!w || w.value === nextVal) return;
    this._syncing = true;
    try {
      const prev = w.value;
      w.value = nextVal;
      try {
        w.callback?.(nextVal, app.canvas, this.node);
      } catch {
        // Keep UI responsive
      }
      try {
        this.node.onWidgetChanged?.(w.name, nextVal, prev, w);
      } catch {
        // Ignore hook errors
      }
    } finally {
      this._syncing = false;
    }
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  _buildUI() {
    const root = document.createElement("div");
    root.className = "fl-root";
    stopCanvasPointerLeak(root, { allowTextSelection: true });
    this.root = root;

    // 1. Emerald Hero Header
    const hero = document.createElement("div");
    hero.className = "fl-hero";

    const pill = document.createElement("span");
    pill.className = "fl-pill fl-pill-ok";
    pill.innerHTML = `<span class="fl-dot"></span>`;
    const pillText = document.createElement("span");
    pillText.textContent = this.spec.badge || "Formless Studio";
    pill.appendChild(pillText);
    hero.appendChild(pill);

    // Optional Hero Action Button
    if (this.spec.folderPicker) {
      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "fl-btn fl-btn-primary fl-btn-sm";
      pickBtn.textContent = "选择目录...";
      pickBtn.title = "打开系统文件夹选择弹窗";
      pickBtn.addEventListener("click", () => this._pickSaveFolder(pickBtn));
      hero.appendChild(pickBtn);
    } else if (this.spec.seedRandomizer) {
      const randBtn = document.createElement("button");
      randBtn.type = "button";
      randBtn.className = "fl-btn fl-btn-sm";
      randBtn.textContent = "随机种子";
      randBtn.title = "生成新的随机种子";
      randBtn.addEventListener("click", () => {
        const w = this.getWidget(this.spec.seedRandomizer);
        if (!w) return;
        const rnd = Math.floor(Math.random() * 2147483647);
        this.commitWidgetValue(w, rnd);
        this.syncAll();
      });
      hero.appendChild(randBtn);
    }

    root.appendChild(hero);

    // 2. Primary Parameter Box
    const mainBox = document.createElement("div");
    mainBox.className = "fl-box";
    this._renderGroups(mainBox, this.spec.groups || []);
    root.appendChild(mainBox);

    // 3. Optional Collapsible Advanced Section
    if (Array.isArray(this.spec.advancedGroups) && this.spec.advancedGroups.length > 0) {
      const details = document.createElement("details");
      details.className = "fl-details";
      const summary = document.createElement("summary");
      summary.textContent = this.spec.advancedTitle || "高级设置";
      const body = document.createElement("div");
      body.className = "fl-details-body";
      this._renderGroups(body, this.spec.advancedGroups);
      details.append(summary, body);
      details.addEventListener("toggle", () => this.autoFit?.scheduleFit());
      root.appendChild(details);
    }

    // 4. Optional Monitor Preview (for H3ExactSaveImage)
    if (this.spec.hasMonitor) {
      this.monitorWrap = document.createElement("div");
      this.monitorWrap.className = "fl-monitor";
      this.monitorWrap.style.display = "none";

      this.monitorImg = document.createElement("img");
      this.monitorImg.className = "fl-monitor-img";
      this.monitorImg.alt = "已保存图像预览";

      this.monitorHudLeft = document.createElement("div");
      this.monitorHudLeft.className = "fl-hud-tl";
      this.monitorHudLeft.innerHTML = `<span class="fl-dot"></span><span>已保存</span>`;

      this.monitorHudRight = document.createElement("div");
      this.monitorHudRight.className = "fl-hud-tr";

      this.monitorWrap.append(this.monitorImg, this.monitorHudLeft, this.monitorHudRight);
      root.appendChild(this.monitorWrap);
    }
  }

  _renderGroups(container, groups) {
    for (const grp of groups) {
      const validFields = grp.fields.filter((name) => Boolean(this.getWidget(name)));
      if (validFields.length === 0) continue;
      if (grp.cols === 2 && validFields.length >= 2) {
        const grid = document.createElement("div");
        grid.className = "fl-grid2";
        for (const name of validFields) {
          grid.appendChild(this._createFieldControl(name));
        }
        container.appendChild(grid);
      } else {
        for (const name of validFields) {
          container.appendChild(this._createFieldControl(name));
        }
      }
    }
  }

  _createFieldControl(name) {
    const w = this.getWidget(name);
    const rawType = getWidgetRawType(w);
    const labelText = this.spec.labels?.[name] || w.label || name;
    const sliderCfg = this.spec.sliders?.[name];
    const tooltip = w?.options?.tooltip || "";

    // Boolean -> Modern Emerald Toggle Card
    if (rawType === "toggle" || rawType === "boolean") {
      const wrap = document.createElement("label");
      wrap.className = "fl-toggle";
      if (tooltip) wrap.title = tooltip;

      const textSpan = document.createElement("span");
      textSpan.textContent = labelText;

      const rightWrap = document.createElement("span");
      rightWrap.style.display = "inline-flex";
      rightWrap.style.alignItems = "center";
      rightWrap.style.gap = "6px";

      const linkedBadge = document.createElement("span");
      linkedBadge.className = "fl-linked-badge";
      linkedBadge.textContent = "已连线";
      linkedBadge.style.display = "none";

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.addEventListener("change", () => this.commitWidgetValue(w, Boolean(chk.checked)));

      const sw = document.createElement("span");
      sw.className = "fl-switch";

      rightWrap.append(linkedBadge, chk, sw);
      wrap.append(textSpan, rightWrap);

      this.bindings.set(name, {
        sync: (val, linked) => {
          chk.checked = Boolean(val);
          chk.disabled = linked;
          linkedBadge.style.display = linked ? "inline-flex" : "none";
        },
      });
      return wrap;
    }

    // Standard labeled field
    const field = document.createElement("div");
    field.className = "fl-field";
    if (tooltip) field.title = tooltip;

    const lblRow = document.createElement("div");
    lblRow.className = "fl-label-row";
    const lbl = document.createElement("span");
    lbl.className = "fl-label";
    lbl.textContent = labelText;
    const linkedBadge = document.createElement("span");
    linkedBadge.className = "fl-linked-badge";
    linkedBadge.textContent = "已连线";
    linkedBadge.style.display = "none";
    lblRow.append(lbl, linkedBadge);
    field.appendChild(lblRow);

    // Combo -> Folder+Search Picker for model/file combos, or Emerald Select for normal enum combos
    if (rawType === "combo") {
      const initVals = resolveComboValues(w);
      const isModelLike =
        /model|lora|ckpt|checkpoint|unet|vae|clip|encoder/i.test(name) ||
        initVals.some((v) => /[\\/]|\.(safetensors|ckpt|pt|pth|bin|gguf|onnx)$/i.test(String(v)));

      if (isModelLike) {
        const picker = createFolderLoraPicker({
          options: initVals,
          value: String(w.value ?? ""),
          placeholder: "🔍 搜索模型或文件夹...",
          onChange: (nextVal) => this.commitWidgetValue(w, nextVal),
        });
        picker.el.style.width = "100%";
        field.appendChild(picker.el);

        this.bindings.set(name, {
          sync: (val, linked) => {
            const vals = resolveComboValues(w);
            const cur = String(val ?? "");
            const items = vals.includes(cur) || !cur ? vals : [cur, ...vals];
            picker.setOptions(items);
            picker.setValue(cur);
            picker.setDisabled(linked);
            linkedBadge.style.display = linked ? "inline-flex" : "none";
          },
        });
        return field;
      }

      const sel = document.createElement("select");
      sel.className = "fl-select";
      sel.addEventListener("change", () => this.commitWidgetValue(w, sel.value));
      field.appendChild(sel);

      this.bindings.set(name, {
        sync: (val, linked) => {
          const vals = resolveComboValues(w);
          const cur = String(val ?? "");
          const items = vals.includes(cur) || !cur ? vals : [cur, ...vals];
          const sig = items.join("\n");
          if (sel.dataset.sig !== sig) {
            sel.dataset.sig = sig;
            sel.innerHTML = "";
            for (const optVal of items) {
              const opt = document.createElement("option");
              opt.value = String(optVal);
              opt.textContent = String(optVal);
              sel.appendChild(opt);
            }
          }
          sel.value = cur;
          sel.disabled = linked;
          linkedBadge.style.display = linked ? "inline-flex" : "none";
        },
      });
      return field;
    }

    // Number with optional slider
    if (rawType === "number" || rawType === "int" || rawType === "float" || rawType === "slider") {
      const isInt =
        rawType === "int" ||
        w.options?.precision === 0 ||
        (Number.isInteger(w.options?.step) && Number.isInteger(w.value));
      const min = w.options?.min ?? sliderCfg?.min ?? -1e9;
      const max = w.options?.max ?? sliderCfg?.max ?? 1e9;
      const step = sliderCfg?.step ?? (isInt ? 1 : w.options?.step ? Number(w.options.step) / 10 : 0.05);

      const clampNum = (raw) => {
        let num = Number(raw);
        if (!Number.isFinite(num)) num = Number(w.value) || 0;
        num = Math.max(min, Math.min(max, num));
        return isInt ? Math.round(num) : Math.round(num * 10000) / 10000;
      };

      if (sliderCfg) {
        const row = document.createElement("div");
        row.className = "fl-range-row";

        const range = document.createElement("input");
        range.type = "range";
        range.className = "fl-range";
        range.min = String(sliderCfg.min);
        range.max = String(sliderCfg.max);
        range.step = String(sliderCfg.step);

        const numInput = document.createElement("input");
        numInput.type = "number";
        numInput.className = "fl-num-inline";
        numInput.min = String(min);
        numInput.max = String(max);
        numInput.step = String(step);

        range.addEventListener("input", () => {
          const val = clampNum(range.value);
          numInput.value = String(val);
          this.commitWidgetValue(w, val);
        });
        numInput.addEventListener("change", () => {
          const val = clampNum(numInput.value);
          numInput.value = String(val);
          range.value = String(Math.max(sliderCfg.min, Math.min(sliderCfg.max, val)));
          this.commitWidgetValue(w, val);
        });

        row.append(range, numInput);
        field.appendChild(row);

        this.bindings.set(name, {
          sync: (val, linked) => {
            const num = clampNum(val);
            if (document.activeElement !== numInput) numInput.value = String(num);
            range.value = String(Math.max(sliderCfg.min, Math.min(sliderCfg.max, num)));
            range.disabled = linked;
            numInput.disabled = linked;
            linkedBadge.style.display = linked ? "inline-flex" : "none";
          },
        });
        return field;
      }

      const numInput = document.createElement("input");
      numInput.type = "number";
      numInput.className = "fl-input";
      numInput.style.fontVariantNumeric = "tabular-nums";
      numInput.min = String(min);
      numInput.max = String(max);
      numInput.step = String(step);
      numInput.addEventListener("change", () => {
        const val = clampNum(numInput.value);
        numInput.value = String(val);
        this.commitWidgetValue(w, val);
      });
      field.appendChild(numInput);

      this.bindings.set(name, {
        sync: (val, linked) => {
          if (document.activeElement !== numInput) numInput.value = String(val ?? 0);
          numInput.disabled = linked;
          linkedBadge.style.display = linked ? "inline-flex" : "none";
        },
      });
      return field;
    }

    // String / text fallback
    const txtInput = document.createElement("input");
    txtInput.type = "text";
    txtInput.className = "fl-input";
    if (this.spec.placeholders?.[name]) {
      txtInput.placeholder = this.spec.placeholders[name];
    }
    txtInput.addEventListener("input", () => this.commitWidgetValue(w, txtInput.value));
    field.appendChild(txtInput);

    this.bindings.set(name, {
      sync: (val, linked) => {
        if (document.activeElement !== txtInput) txtInput.value = String(val ?? "");
        txtInput.disabled = linked;
        linkedBadge.style.display = linked ? "inline-flex" : "none";
      },
    });
    return field;
  }

  async _pickSaveFolder(btn) {
    if (btn._picking) return;
    btn._picking = true;
    const origText = btn.textContent;
    btn.textContent = "打开中...";
    try {
      const pathWidget = this.getWidget("save_path");
      const resp = await api.fetchApi("/formless/save/pick_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initial_dir: String(pathWidget?.value || "") }),
      });
      const data = await resp.json();
      if (data?.status === "ok" && data.path && pathWidget) {
        this.commitWidgetValue(pathWidget, data.path);
        this.syncAll();
      } else if (data?.status === "error") {
        app.extensionManager?.toast?.add?.({
          severity: "error",
          summary: "打开目录失败",
          detail: data.message || "可直接手动输入保存路径",
          life: 3000,
        });
      }
    } catch (err) {
      app.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "打开目录失败",
        detail: err?.message || "可直接手动输入保存路径",
        life: 3000,
      });
    } finally {
      btn._picking = false;
      btn.textContent = origText;
    }
  }

  _updateMonitorPreview(images) {
    if (!this.monitorWrap || !Array.isArray(images) || images.length === 0) return;
    const item = images[images.length - 1];
    if (!item?.filename) return;
    const url = buildViewUrl(item);
    this.monitorWrap.style.display = "flex";
    this.monitorHudRight.textContent = item.filename;
    this.monitorImg.onload = () => {
      const nw = this.monitorImg.naturalWidth;
      const nh = this.monitorImg.naturalHeight;
      if (nw && nh) {
        this.monitorHudRight.textContent = `${nw}×${nh}`;
      }
      this.autoFit?.scheduleFit();
    };
    this.monitorImg.src = url;
    this.autoFit?.scheduleFit();
  }

  _setupLifecycle() {
    // Wrap all managed widgets so external updates (undo / load / script) stay synced
    for (const name of this.bindings.keys()) {
      const w = this.getWidget(name);
      if (!w || w._flStudioWrapped) continue;
      w._flStudioWrapped = true;
      const orig = w.callback;
      w.callback = (...args) => {
        const res = orig?.apply(w, args);
        if (!this._syncing) this.syncAll();
        return res;
      };
    }

    if (this.spec.hasMonitor) {
      // Suppress duplicate native image preview beneath our integrated monitor card
      this.node.onDrawBackground = () => {};
      const origExecuted = this.node.onExecuted;
      this.node.onExecuted = (message) => {
        const r = origExecuted?.call(this.node, message);
        if (message && Array.isArray(message.images) && message.images.length > 0) {
          this._updateMonitorPreview(message.images);
        }
        return r;
      };
    }

    this.autoFit = mountAutoFitDomWidget(this.node, "formless_studio_ui", this.root, {
      minWidth: this.spec.minWidth || 350,
      minHeight: 110,
      gap: 14,
      padV: 32,
    });

    const origConfigure = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origConfigure?.apply(this.node, args);
      setTimeout(() => {
        applyFormlessNodeTheme(this.node);
        this.syncAll();
        this.autoFit?.scheduleFit();
      }, 0);
      return r;
    };

    const origConn = this.node.onConnectionsChange;
    this.node.onConnectionsChange = (...args) => {
      const r = origConn?.apply(this.node, args);
      setTimeout(() => this.syncAll(), 0);
      return r;
    };
  }

  syncAll() {
    for (const [name, binding] of this.bindings.entries()) {
      const w = this.getWidget(name);
      if (!w) continue;
      binding.sync(w.value, isWidgetInputLinked(this.node, name));
    }
  }
}

app.registerExtension({
  name: "Formless.UnifiedStudioUI",
  nodeCreated(node) {
    const typeName = node.comfyClass ?? node.type;
    const spec = STUDIO_SPECS[typeName];
    if (!spec) return;
    if (node._formlessStudioPanel) return;
    injectFormlessStudioStyles();
    node._formlessStudioPanel = new FormlessStudioPanel(node, spec);
  },
});
