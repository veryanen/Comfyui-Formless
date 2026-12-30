/**
 * Formless Studio — 视频合并节点 (H3ExactVideoMerge)
 * 暗夜翡翠 Pro Studio 统一 UI：
 * - 支持多文件拖入/点选任意数量视频片段，自动解析时长/分辨率/帧率/音轨
 * - 支持列表内拖拽排序与 ↑/↓ 微调顺序、单片段开关、点击预览与移除
 * - 节点内「▶ 一键合并视频」无需跑完整工作流即可秒合并，并直接内嵌播放器预览与一键下载
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  applyFormlessNodeTheme,
  injectFormlessStudioStyles,
  mountAutoFitDomWidget,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactVideoMerge";
const VM_STYLE_ID = "formless-video-merge-styles-v1";

function injectVideoMergeStyles() {
  if (document.getElementById(VM_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = VM_STYLE_ID;
  style.textContent = `
    .flvm-drop {
      border: 1.5px dashed #1f4745;
      border-radius: 14px;
      background: #081515;
      padding: 13px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .flvm-drop:hover,
    .flvm-drop.dragover {
      border-color: #38c9b8;
      background: #0d2322;
    }
    .flvm-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      width: 100%;
    }
    .flvm-item {
      background: #0e2423;
      border: 1px solid #163332;
      border-radius: 13px;
      padding: 8px 10px;
      display: flex;
      align-items: center;
      gap: 8px;
      transition: border-color 0.15s ease, background 0.15s ease, opacity 0.15s ease;
    }
    .flvm-item:hover {
      border-color: #245250;
      background: #102a29;
    }
    .flvm-item.is-disabled {
      opacity: 0.56;
    }
    .flvm-item.is-dragging {
      opacity: 0.45;
      border-style: dashed;
      border-color: #38c9b8;
    }
    .flvm-item.is-dragover {
      border-color: #38c9b8;
      box-shadow: 0 0 0 1px rgba(56, 201, 184, 0.45);
    }
    .flvm-grip {
      color: #5b827e;
      font-size: 13px;
      line-height: 1;
      cursor: grab;
      padding: 2px 2px;
      flex-shrink: 0;
      user-select: none;
    }
    .flvm-grip:hover {
      color: #62e3d4;
    }
    .flvm-grip:active {
      cursor: grabbing;
    }
    .flvm-idx {
      min-width: 24px;
      height: 22px;
      border-radius: 999px;
      background: rgba(56, 201, 184, 0.14);
      border: 1px solid rgba(56, 201, 184, 0.34);
      color: #62e3d4;
      font-size: 11px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .flvm-thumb {
      width: 52px;
      height: 34px;
      border-radius: 7px;
      background: #040909;
      border: 1px solid #183635;
      object-fit: cover;
      flex-shrink: 0;
      cursor: pointer;
    }
    .flvm-meta-col {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .flvm-name {
      font-size: 12px;
      font-weight: 600;
      color: #edf7f6;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flvm-sub {
      font-size: 10.5px;
      color: #7ea39f;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flvm-order-btns {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }
    .flvm-mini-icon {
      width: 22px;
      height: 22px;
      border-radius: 7px;
      border: 1px solid #1a3a39;
      background: #081515;
      color: #8bb2ae;
      font-size: 11px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      transition: all 0.12s ease;
    }
    .flvm-mini-icon:hover:not(:disabled) {
      border-color: #38c9b8;
      background: #133130;
      color: #ffffff;
    }
    .flvm-mini-icon:disabled {
      opacity: 0.3;
      cursor: default;
    }
    .flvm-toggle {
      display: inline-flex;
      align-items: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .flvm-toggle input {
      display: none;
    }
    .flvm-empty {
      text-align: center;
      padding: 13px 10px;
      color: #709390;
      font-size: 11.5px;
      border: 1px dashed #1a3635;
      border-radius: 13px;
      width: 100%;
    }
    .flvm-merge-btn {
      width: 100%;
      height: 38px;
      border-radius: 13px;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .flvm-result {
      background: linear-gradient(135deg, rgba(27, 92, 87, 0.34) 0%, rgba(11, 28, 28, 0.94) 100%);
      border: 1px solid rgba(56, 201, 184, 0.38);
      border-radius: 14px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .flvm-player {
      width: 100%;
      max-height: 220px;
      border-radius: 10px;
      background: #040808;
      display: block;
    }
    .flvm-path {
      font-size: 11px;
      color: #8cb2af;
      word-break: break-all;
      line-height: 1.45;
      user-select: text;
      -webkit-user-select: text;
    }
    .flvm-error {
      background: rgba(184, 61, 74, 0.16);
      border: 1px solid rgba(224, 108, 117, 0.45);
      color: #f4a4ac;
      border-radius: 11px;
      padding: 8px 11px;
      font-size: 11.5px;
      line-height: 1.45;
      display: none;
    }
  `;
  document.head.appendChild(style);
}

function fmtDur(sec) {
  const s = Number(sec) || 0;
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = (s - m * 60).toFixed(1).padStart(4, "0");
    return `${m}:${rem}`;
  }
  return `${s.toFixed(1)}s`;
}

class FormlessVideoMergePanel {
  constructor(node) {
    this.node = node;
    this._syncing = false;
    this._merging = false;
    this._dragIndex = -1;

    applyFormlessNodeTheme(node);
    this._buildUI();
    this._setupLifecycle();
    this.syncFromWidgets();
  }

  getWidget(name) {
    return (this.node.widgets || []).find((w) => w.name === name) || null;
  }

  setWidget(name, val) {
    const w = this.getWidget(name);
    if (!w || w.value === val) return;
    this._syncing = true;
    try {
      const prev = w.value;
      w.value = val;
      w.callback?.(val, app.canvas, this.node);
      this.node.onWidgetChanged?.(w.name, val, prev, w);
    } finally {
      this._syncing = false;
    }
    this.node.graph?.setDirtyCanvas?.(true, true);
  }

  readClips() {
    const w = this.getWidget("clips_json");
    if (!w) return [];
    try {
      const parsed = JSON.parse(String(w.value || "[]"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  writeClips(clips, rerender = true) {
    this.setWidget("clips_json", JSON.stringify(clips));
    if (rerender) this.renderClips();
    else this._updateSummary(clips);
  }

  _showError(msg) {
    if (!msg) {
      this.errBox.style.display = "none";
      this.errBox.textContent = "";
    } else {
      this.errBox.style.display = "block";
      this.errBox.textContent = msg;
    }
    this.autoFit?.scheduleFit();
  }

  _updateSummary(clips) {
    const active = clips.filter((c) => c.enabled !== false && c.path);
    const totalDur = active.reduce((acc, c) => acc + (Number(c.duration) || 0), 0);
    if (clips.length === 0) {
      this.heroText.textContent = "视频合并 · 0 段";
      this.clearBtn.style.display = "none";
    } else {
      this.heroText.textContent = `视频合并 · ${active.length}/${clips.length} 段 · ${fmtDur(totalDur)}`;
      this.clearBtn.style.display = "inline-flex";
    }
    if (!this._merging) {
      this.mergeBtn.disabled = active.length === 0;
      this.mergeBtn.textContent =
        active.length > 0
          ? `▶ 一键合并视频（${active.length} 段 · ${fmtDur(totalDur)}）`
          : "▶ 一键合并视频（请先拖入视频片段）";
    }
  }

  async _uploadFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && (f.type.startsWith("video/") || /\.(mp4|mov|mkv|webm|avi|m4v|ts|flv)$/i.test(f.name)));
    if (files.length === 0) {
      this._showError("请拖入有效的视频文件（支持 MP4 / MOV / MKV / WebM / AVI）");
      return;
    }
    this._showError("");
    const badge = this.dropEl.querySelector(".flvm-drop-btn");
    const clips = this.readClips();

    for (let i = 0; i < files.length; i++) {
      if (badge) badge.textContent = `上传中 ${i + 1}/${files.length}...`;
      const fd = new FormData();
      fd.append("file", files[i], files[i].name);
      try {
        const res = await api.fetchApi("/formless/video_merge/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.clips)) {
          throw new Error(data.error || "上传失败");
        }
        for (const item of data.clips) {
          clips.push(item);
        }
      } catch (err) {
        this._showError(`上传「${files[i].name}」失败：${err?.message || err}`);
      }
    }

    if (badge) badge.textContent = "＋ 添加片段";
    this.writeClips(clips, true);
  }

  async _triggerOneClickMerge() {
    if (this._merging) return;
    const clips = this.readClips();
    const active = clips.filter((c) => c.enabled !== false && c.path);
    if (active.length === 0) {
      this._showError("请先拖入至少 1 个启用的视频片段。");
      return;
    }

    this._merging = true;
    this._showError("");
    this.mergeBtn.disabled = true;
    this.mergeBtn.textContent = `⏳ 正在合并 ${active.length} 段视频，请稍候...`;

    try {
      const payload = {
        clips_json: JSON.stringify(clips),
        merge_mode: String(this.getWidget("merge_mode")?.value || ""),
        scale_mode: String(this.getWidget("scale_mode")?.value || ""),
        transition: String(this.getWidget("transition")?.value || ""),
        keep_audio: Boolean(this.getWidget("keep_audio")?.value ?? true),
        filename_prefix: String(this.getWidget("filename_prefix")?.value || "Formless_Merged"),
        save_path: String(this.getWidget("save_path")?.value || ""),
      };
      const resp = await api.fetchApi("/formless/video_merge/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok || !data.result) {
        throw new Error(data?.error || `合并失败 (${resp.status})`);
      }
      this.showResult(data.result);
      app.extensionManager?.toast?.add?.({
        severity: "success",
        summary: "Formless Studio 视频合并完成",
        detail: `${data.result.filename}（${data.result.clip_count} 段 · ${fmtDur(data.result.duration)}）`,
        life: 3200,
      });
    } catch (err) {
      const msg = err?.message || String(err);
      this._showError(`合并失败：${msg}`);
      app.extensionManager?.toast?.add?.({
        severity: "error",
        summary: "视频合并失败",
        detail: msg,
        life: 4000,
      });
    } finally {
      this._merging = false;
      this._updateSummary(this.readClips());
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
    this.heroText = document.createElement("span");
    this.heroText.textContent = "视频合并 · 0 段";
    pill.append(dot, this.heroText);

    const heroActions = document.createElement("div");
    heroActions.style.display = "inline-flex";
    heroActions.style.alignItems = "center";
    heroActions.style.gap = "6px";

    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "fl-btn fl-btn-sm";
    folderBtn.textContent = "保存目录";
    folderBtn.title = "选择合并后视频的保存目录（留空则保存到默认 output 目录）";
    folderBtn.addEventListener("click", async () => {
      try {
        const resp = await api.fetchApi("/formless/save/pick_folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initial_dir: String(this.getWidget("save_path")?.value || "") }),
        });
        const data = await resp.json();
        if (data?.status === "ok" && data.path) {
          this.setWidget("save_path", data.path);
          this.saveInp.value = data.path;
        }
      } catch {
        // ignore cancel
      }
    });

    this.clearBtn = document.createElement("button");
    this.clearBtn.type = "button";
    this.clearBtn.className = "fl-btn fl-btn-danger fl-btn-sm";
    this.clearBtn.textContent = "清空";
    this.clearBtn.style.display = "none";
    this.clearBtn.addEventListener("click", () => {
      this._showError("");
      this.writeClips([], true);
    });

    heroActions.append(folderBtn, this.clearBtn);
    hero.append(pill, heroActions);

    // 2. Multi-Video Drag & Drop Upload Zone
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "video/*";
    fileInput.multiple = true;
    fileInput.style.display = "none";

    const drop = document.createElement("div");
    drop.className = "flvm-drop";
    drop.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-weight:600;color:#eaf6f5;font-size:12.5px;">🎬 拖入或点击添加任意视频片段</div>
        <div class="fl-desc">支持一次拉入多段 MP4 / MOV / MKV / WebM，拖动手柄即可调整拼接顺序</div>
      </div>
      <span class="fl-btn fl-btn-primary fl-btn-sm flvm-drop-btn">＋ 添加片段</span>
    `;
    this.dropEl = drop;

    drop.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      if (fileInput.files?.length) await this._uploadFiles(fileInput.files);
      fileInput.value = "";
    });

    const bindDrop = (el) => {
      el.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          drop.classList.add("dragover");
        }
      });
      el.addEventListener("dragleave", () => drop.classList.remove("dragover"));
      el.addEventListener("drop", async (e) => {
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          e.stopPropagation();
          drop.classList.remove("dragover");
          await this._uploadFiles(e.dataTransfer.files);
        }
      });
    };
    bindDrop(drop);
    bindDrop(root);

    // 3. Reorderable Video Clips List
    this.listEl = document.createElement("div");
    this.listEl.className = "flvm-list";

    // 4. Compact Settings
    const optBox = document.createElement("div");
    optBox.className = "fl-box";

    const row1 = document.createElement("div");
    row1.className = "fl-grid2";

    const mkSelect = (label, widgetName) => {
      const f = document.createElement("div");
      f.className = "fl-field";
      const l = document.createElement("span");
      l.className = "fl-label";
      l.textContent = label;
      const sel = document.createElement("select");
      sel.className = "fl-select";
      sel.addEventListener("change", () => this.setWidget(widgetName, sel.value));
      f.append(l, sel);
      return { f, sel };
    };

    const modeF = mkSelect("合并模式", "merge_mode");
    const transF = mkSelect("转场效果", "transition");
    this.modeSel = modeF.sel;
    this.transSel = transF.sel;
    row1.append(modeF.f, transF.f);

    const row2 = document.createElement("div");
    row2.className = "fl-grid2";
    const scaleF = mkSelect("画面适配", "scale_mode");
    this.scaleSel = scaleF.sel;

    const audioWrap = document.createElement("div");
    audioWrap.className = "fl-field";
    const audioLbl = document.createElement("span");
    audioLbl.className = "fl-label";
    audioLbl.textContent = "音频轨道";
    const audioToggle = document.createElement("label");
    audioToggle.className = "fl-toggle";
    const audioTxt = document.createElement("span");
    audioTxt.textContent = "保留音频";
    this.audioChk = document.createElement("input");
    this.audioChk.type = "checkbox";
    this.audioChk.checked = true;
    this.audioChk.addEventListener("change", () => this.setWidget("keep_audio", Boolean(this.audioChk.checked)));
    const audioSw = document.createElement("span");
    audioSw.className = "fl-switch";
    audioToggle.append(audioTxt, this.audioChk, audioSw);
    audioWrap.append(audioLbl, audioToggle);

    row2.append(scaleF.f, audioWrap);

    // Collapsible Output Path & Prefix
    const details = document.createElement("details");
    details.className = "fl-details";
    const summary = document.createElement("summary");
    summary.textContent = "输出命名与保存路径";
    const dBody = document.createElement("div");
    dBody.className = "fl-details-body";

    const preF = document.createElement("div");
    preF.className = "fl-field";
    const preL = document.createElement("span");
    preL.className = "fl-label";
    preL.textContent = "文件名前缀";
    this.preInp = document.createElement("input");
    this.preInp.type = "text";
    this.preInp.className = "fl-input";
    this.preInp.placeholder = "Formless_Merged";
    this.preInp.addEventListener("change", () => this.setWidget("filename_prefix", this.preInp.value));
    preF.append(preL, this.preInp);

    const saveF = document.createElement("div");
    saveF.className = "fl-field";
    const saveL = document.createElement("span");
    saveL.className = "fl-label";
    saveL.textContent = "自定义保存目录（留空默认 ComfyUI output）";
    this.saveInp = document.createElement("input");
    this.saveInp.type = "text";
    this.saveInp.className = "fl-input";
    this.saveInp.placeholder = "留空则保存到默认 output 目录";
    this.saveInp.addEventListener("change", () => this.setWidget("save_path", this.saveInp.value));
    saveF.append(saveL, this.saveInp);

    dBody.append(preF, saveF);
    details.append(summary, dBody);
    details.addEventListener("toggle", () => this.autoFit?.scheduleFit());

    optBox.append(row1, row2, details);

    // 5. Prominent One-Click Merge Button + Error Box
    this.mergeBtn = document.createElement("button");
    this.mergeBtn.type = "button";
    this.mergeBtn.className = "fl-btn fl-btn-primary flvm-merge-btn";
    this.mergeBtn.textContent = "▶ 一键合并视频（请先拖入视频片段）";
    this.mergeBtn.disabled = true;
    this.mergeBtn.addEventListener("click", () => this._triggerOneClickMerge());

    this.errBox = document.createElement("div");
    this.errBox.className = "flvm-error";

    // 6. Merged Result Monitor & Download Card
    this.resBox = document.createElement("div");
    this.resBox.className = "flvm-result";
    this.resBox.style.display = "none";

    this.resHeader = document.createElement("div");
    this.resHeader.className = "fl-between";

    this.resVideo = document.createElement("video");
    this.resVideo.className = "flvm-player";
    this.resVideo.controls = true;

    const resActions = document.createElement("div");
    resActions.className = "fl-between";
    this.dlLink = document.createElement("a");
    this.dlLink.className = "fl-btn fl-btn-primary fl-btn-sm";
    this.dlLink.style.textDecoration = "none";
    this.dlLink.textContent = "⬇ 下载合并视频";
    this.resModeTag = document.createElement("span");
    this.resModeTag.className = "fl-desc";
    resActions.append(this.dlLink, this.resModeTag);

    this.resPathEl = document.createElement("div");
    this.resPathEl.className = "flvm-path";

    this.resBox.append(this.resHeader, this.resVideo, resActions, this.resPathEl);

    root.append(hero, drop, fileInput, this.listEl, optBox, this.mergeBtn, this.errBox, this.resBox);
  }

  renderClips() {
    const clips = this.readClips();
    this._updateSummary(clips);
    this.listEl.innerHTML = "";

    if (clips.length === 0) {
      const empty = document.createElement("div");
      empty.className = "flvm-empty";
      empty.textContent = "暂无视频片段 · 直接从文件夹拖入多个视频到这里，或点上方「＋ 添加片段」";
      this.listEl.appendChild(empty);
      this.autoFit?.scheduleFit();
      return;
    }

    clips.forEach((clip, idx) => {
      const enabled = clip.enabled !== false;
      const row = document.createElement("div");
      row.className = enabled ? "flvm-item" : "flvm-item is-disabled";
      row.draggable = true;

      // Drag-to-reorder handlers
      row.addEventListener("dragstart", (e) => {
        this._dragIndex = idx;
        row.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        try {
          e.dataTransfer.setData("text/plain", String(idx));
        } catch {
          // ignore
        }
      });
      row.addEventListener("dragend", () => {
        this._dragIndex = -1;
        row.classList.remove("is-dragging");
        this.listEl.querySelectorAll(".is-dragover").forEach((el) => el.classList.remove("is-dragover"));
      });
      row.addEventListener("dragover", (e) => {
        if (this._dragIndex < 0 || this._dragIndex === idx) return;
        e.preventDefault();
        e.stopPropagation();
        row.classList.add("is-dragover");
      });
      row.addEventListener("dragleave", () => row.classList.remove("is-dragover"));
      row.addEventListener("drop", (e) => {
        if (this._dragIndex < 0 || this._dragIndex === idx) return;
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove("is-dragover");
        const moved = clips.splice(this._dragIndex, 1)[0];
        clips.splice(idx, 0, moved);
        this._dragIndex = -1;
        this.writeClips(clips, true);
      });

      const grip = document.createElement("span");
      grip.className = "flvm-grip";
      grip.textContent = "⋮⋮";
      grip.title = "拖动调整顺序";

      const tgl = document.createElement("label");
      tgl.className = "flvm-toggle";
      tgl.title = enabled ? "点击暂时跳过此片段" : "点击启用此片段";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = enabled;
      const sw = document.createElement("span");
      sw.className = "fl-switch";
      chk.addEventListener("change", () => {
        clips[idx].enabled = chk.checked;
        row.classList.toggle("is-disabled", !chk.checked);
        this.writeClips(clips, false);
      });
      tgl.append(chk, sw);

      const idxBadge = document.createElement("span");
      idxBadge.className = "flvm-idx";
      idxBadge.textContent = String(idx + 1).padStart(2, "0");

      const thumb = document.createElement("video");
      thumb.className = "flvm-thumb";
      thumb.muted = true;
      thumb.preload = "metadata";
      thumb.playsInline = true;
      thumb.src = api.apiURL(`/formless/video_merge/file?path=${encodeURIComponent(clip.path)}#t=0.1`);
      thumb.title = "悬停预览片段";
      thumb.addEventListener("mouseenter", () => {
        thumb.play?.().catch(() => {});
      });
      thumb.addEventListener("mouseleave", () => {
        thumb.pause?.();
      });

      const metaCol = document.createElement("div");
      metaCol.className = "flvm-meta-col";
      const nameEl = document.createElement("div");
      nameEl.className = "flvm-name";
      const cleanName = clip.name || String(clip.path || "").split(/[\\/]+/).pop().replace(/^[0-9a-f]{6}_/i, "");
      nameEl.textContent = cleanName;
      nameEl.title = cleanName;

      const parts = [];
      if (clip.width && clip.height) parts.push(`${clip.width}×${clip.height}`);
      if (clip.fps) parts.push(`${clip.fps}fps`);
      if (clip.duration) parts.push(fmtDur(clip.duration));
      parts.push(clip.has_audio ? "有声" : "静音");
      const subEl = document.createElement("div");
      subEl.className = "flvm-sub";
      subEl.textContent = parts.join(" · ");
      metaCol.append(nameEl, subEl);

      const orderWrap = document.createElement("div");
      orderWrap.className = "flvm-order-btns";
      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "flvm-mini-icon";
      upBtn.textContent = "↑";
      upBtn.title = "上移";
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", () => {
        if (idx <= 0) return;
        [clips[idx - 1], clips[idx]] = [clips[idx], clips[idx - 1]];
        this.writeClips(clips, true);
      });

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "flvm-mini-icon";
      downBtn.textContent = "↓";
      downBtn.title = "下移";
      downBtn.disabled = idx === clips.length - 1;
      downBtn.addEventListener("click", () => {
        if (idx >= clips.length - 1) return;
        [clips[idx], clips[idx + 1]] = [clips[idx + 1], clips[idx]];
        this.writeClips(clips, true);
      });
      orderWrap.append(upBtn, downBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "fl-btn fl-btn-danger fl-btn-sm";
      delBtn.textContent = "移除";
      delBtn.addEventListener("click", () => {
        clips.splice(idx, 1);
        this.writeClips(clips, true);
      });

      row.append(grip, tgl, idxBadge, thumb, metaCol, orderWrap, delBtn);
      this.listEl.appendChild(row);
    });

    this.autoFit?.scheduleFit();
  }

  showResult(info) {
    if (!info || !info.path) return;
    this.resBox.style.display = "flex";
    const meta = [
      info.width && info.height ? `${info.width}×${info.height}` : "",
      info.duration ? fmtDur(info.duration) : "",
      info.size_text || "",
    ]
      .filter(Boolean)
      .join(" · ");
    this.resHeader.innerHTML = `<span class="fl-pill fl-pill-ok"><span class="fl-dot"></span>合并完成 · ${info.clip_count || 0} 段</span><span class="fl-mono">${meta}</span>`;
    const playUrl = api.apiURL(`/formless/video_merge/file?path=${encodeURIComponent(info.path)}&t=${Date.now()}`);
    const dlUrl = api.apiURL(`/formless/video_merge/file?path=${encodeURIComponent(info.path)}&download=1`);
    this.resVideo.src = playUrl;
    this.dlLink.href = dlUrl;
    this.dlLink.download = info.filename || "merged.mp4";
    this.resModeTag.textContent = info.mode || "";
    this.resPathEl.textContent = `已保存至：${info.path}`;
    this.autoFit?.scheduleFit();
  }

  _populateSelect(sel, widget, fallbackOpts) {
    const opts = widget?.options?.values || fallbackOpts;
    const sig = opts.join("\n");
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.innerHTML = "";
      for (const v of opts) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        sel.appendChild(o);
      }
    }
    if (widget?.value != null) sel.value = String(widget.value);
  }

  syncFromWidgets() {
    this._populateSelect(this.modeSel, this.getWidget("merge_mode"), [
      "智能统一拼接 (自动适配尺寸/帧率，推荐)",
      "极速无损直拼 (同规格秒出)",
    ]);
    this._populateSelect(this.scaleSel, this.getWidget("scale_mode"), [
      "等比留黑边 (不裁画面)",
      "等比铺满裁剪 (无黑边)",
    ]);
    this._populateSelect(this.transSel, this.getWidget("transition"), [
      "无转场 (硬切拼接)",
      "叠化转场 0.3s",
      "叠化转场 0.5s",
      "黑场过渡 0.5s",
    ]);

    this.audioChk.checked = Boolean(this.getWidget("keep_audio")?.value ?? true);
    this.preInp.value = String(this.getWidget("filename_prefix")?.value ?? "Formless_Merged");
    this.saveInp.value = String(this.getWidget("save_path")?.value ?? "");
    this.renderClips();
  }

  _setupLifecycle() {
    const wClips = this.getWidget("clips_json");
    if (wClips && !wClips._flvmWrapped) {
      wClips._flvmWrapped = true;
      const orig = wClips.callback;
      wClips.callback = (...args) => {
        const res = orig?.apply(wClips, args);
        if (!this._syncing) this.renderClips();
        return res;
      };
    }

    this.autoFit = mountAutoFitDomWidget(this.node, "formless_video_merge_ui", this.root, {
      minWidth: 460,
      minHeight: 240,
      gap: 14,
      padV: 32,
    });

    const origExec = this.node.onExecuted;
    this.node.onExecuted = (message) => {
      origExec?.call(this.node, message);
      const item = message?.merge_result?.[0];
      if (item) this.showResult(item);
    };

    const origCfg = this.node.onConfigure;
    this.node.onConfigure = (...args) => {
      const r = origCfg?.apply(this.node, args);
      setTimeout(() => {
        applyFormlessNodeTheme(this.node);
        this.syncFromWidgets();
      }, 0);
      return r;
    };
  }
}

app.registerExtension({
  name: "Formless.VideoMerge",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessVideoMergeCtrl) return;
    injectFormlessStudioStyles();
    injectVideoMergeStyles();
    node._formlessVideoMergeCtrl = new FormlessVideoMergePanel(node);
  },
});
