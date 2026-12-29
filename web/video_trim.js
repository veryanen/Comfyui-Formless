/**
 * Formless Studio — 独立「视频裁剪」小节点 (H3ExactVideoTrim)
 * 支持拖入/上传视频、可视时间轴任意拖拽起止点、设当前播放帧为起终点、区间试播、帧精准/无损直切与一键下载。
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  applyFormlessNodeTheme,
  injectFormlessStudioStyles,
  mountAutoFitDomWidget,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactVideoTrim";
const VTRIM_STYLE_ID = "formless-video-trim-styles-v1";

function injectVideoTrimStyles() {
  if (document.getElementById(VTRIM_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = VTRIM_STYLE_ID;
  style.textContent = `
    .flv-drop {
      border: 1.5px dashed #1f4745;
      border-radius: 14px;
      background: #081515;
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .flv-drop:hover,
    .flv-drop.dragover {
      border-color: #38c9b8;
      background: #0d2322;
    }
    .flv-card {
      background: #0b1c1c;
      border: 1px solid #163332;
      border-radius: 14px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .flv-video {
      width: 100%;
      max-height: 210px;
      border-radius: 10px;
      background: #030707;
      display: block;
      object-fit: contain;
    }
    .flv-timeline-bar {
      position: relative;
      height: 10px;
      border-radius: 999px;
      background: #071313;
      border: 1px solid #173433;
      overflow: hidden;
    }
    .flv-timeline-sel {
      position: absolute;
      top: 0;
      bottom: 0;
      background: linear-gradient(90deg, #1f8f83 0%, #38c9b8 100%);
      border-radius: 999px;
      opacity: 0.85;
      pointer-events: none;
    }
    .flv-timeline-head {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: #ffffff;
      box-shadow: 0 0 6px rgba(255, 255, 255, 0.85);
      pointer-events: none;
    }
    .flv-slider-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .flv-slider-tag {
      font-size: 11px;
      font-weight: 600;
      color: #93b7b4;
      width: 30px;
      flex-shrink: 0;
    }
    .flv-range {
      -webkit-appearance: none;
      appearance: none;
      flex: 1 1 auto;
      width: 100%;
      height: 4px;
      background: #162e2d;
      border: none;
      border-radius: 999px;
      outline: none;
      cursor: pointer;
    }
    .flv-range::-webkit-slider-thumb {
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
    .flv-range-end::-webkit-slider-thumb {
      border-color: #f0848f;
    }
    .flv-inline-inp {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .flv-inline-inp .fl-input {
      flex: 1 1 70px;
      min-width: 0;
      padding: 6px 9px;
      font-variant-numeric: tabular-nums;
    }
    .flv-mark-btn {
      padding: 6px 9px;
      font-size: 11px;
      border-radius: 10px;
      flex-shrink: 0;
    }
    .flv-result {
      background: linear-gradient(135deg, rgba(27, 92, 87, 0.34) 0%, rgba(11, 28, 28, 0.92) 100%);
      border: 1px solid rgba(56, 201, 184, 0.4);
      border-radius: 14px;
      padding: 12px 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .flv-path {
      font-size: 11px;
      color: #8cb2af;
      word-break: break-all;
      line-height: 1.45;
      user-select: text;
      -webkit-user-select: text;
    }
    .flv-err {
      font-size: 11.5px;
      color: #ff9ba5;
      background: rgba(230, 115, 126, 0.12);
      border: 1px solid rgba(230, 115, 126, 0.32);
      border-radius: 10px;
      padding: 7px 10px;
      line-height: 1.45;
    }
  `;
  document.head.appendChild(style);
}

function fmtSec(v) {
  const n = Math.max(0, Number(v) || 0);
  if (n >= 60) {
    const m = Math.floor(n / 60);
    const s = (n - m * 60).toFixed(1).padStart(4, "0");
    return `${m}:${s}`;
  }
  return `${n.toFixed(1)}s`;
}

class FormlessVideoTrimPanel {
  constructor(node) {
    this.node = node;
    this.videoMeta = { name: "", duration: 0, width: 0, height: 0, fps: 0, has_audio: true };
    this.previewingClip = false;
    this.busy = false;
    this._buildUI();
    this._setupLifecycle();
    this.syncFromWidgets();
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

  _buildUI() {
    applyFormlessNodeTheme(this.node);
    const root = document.createElement("div");
    root.className = "fl-root";
    stopCanvasPointerLeak(root, { allowTextSelection: true });
    this.root = root;

    // 1. Hero 顶栏
    const hero = document.createElement("div");
    hero.className = "fl-hero";
    const pill = document.createElement("span");
    pill.className = "fl-pill fl-pill-ok";
    pill.innerHTML = `<span class="fl-dot"></span><span>视频任意裁剪 · 一键下载</span>`;
    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "fl-btn fl-btn-sm";
    folderBtn.textContent = "选择保存目录";
    folderBtn.title = "留空则默认保存到 ComfyUI output 目录";
    folderBtn.onclick = async () => {
      try {
        const resp = await api.fetchApi("/formless/pick_folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initial_dir: String(this.getWidget("save_path")?.value || "") }),
        });
        const data = await resp.json();
        if (data?.ok && data.path) {
          this.setWidget("save_path", data.path);
          this.saveInp.value = data.path;
        }
      } catch {
        // user cancelled
      }
    };
    hero.append(pill, folderBtn);

    // 2. 上传区
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "video/*";
    fileInput.style.display = "none";

    const drop = document.createElement("div");
    drop.className = "flv-drop";
    drop.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-weight:600;color:#eaf6f5;font-size:12px;">🎬 上传或拖入视频</div>
        <div class="fl-desc">支持 MP4 / MOV / MKV / WebM，上传后自由拖选起止时长</div>
      </div>
      <span class="fl-btn fl-btn-primary fl-btn-sm">＋ 选择视频</span>
    `;
    const uploadVideoFile = async (file) => {
      if (!file) return;
      this._setError("");
      const fd = new FormData();
      fd.append("file", file, file.name);
      const badge = drop.querySelector(".fl-btn");
      if (badge) badge.textContent = "上传中...";
      try {
        const res = await api.fetchApi("/formless/video_trim/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "上传失败");
        const dur = Math.max(0, Number(data.duration || 0));
        this.videoMeta = {
          name: data.name || file.name,
          duration: dur,
          width: Number(data.width || 0),
          height: Number(data.height || 0),
          fps: Number(data.fps || 0),
          has_audio: data.has_audio !== false,
        };
        this.setWidget("video_path", data.path);
        this.setWidget("start_sec", 0);
        this.setWidget("end_sec", dur > 0 ? Math.round(dur * 10) / 10 : 0);
        this.resBox.style.display = "none";
        this.syncFromWidgets();
      } catch (err) {
        this._setError(`上传失败：${err.message || err}`);
      } finally {
        if (badge) badge.textContent = "＋ 选择视频";
      }
    };
    drop.onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      if (fileInput.files?.[0]) await uploadVideoFile(fileInput.files[0]);
      fileInput.value = "";
    };
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add("dragover");
    };
    drop.ondragleave = () => drop.classList.remove("dragover");
    drop.ondrop = async (e) => {
      e.preventDefault();
      drop.classList.remove("dragover");
      if (e.dataTransfer?.files?.[0]) await uploadVideoFile(e.dataTransfer.files[0]);
    };

    // 3. 视频预览与可视裁剪控制卡
    this.vidCard = document.createElement("div");
    this.vidCard.className = "flv-card";
    this.vidCard.style.display = "none";

    const vHead = document.createElement("div");
    vHead.className = "fl-between";
    this.vNameEl = document.createElement("span");
    this.vNameEl.className = "fl-label";
    this.vNameEl.style.flex = "1";
    const headRight = document.createElement("div");
    headRight.className = "fl-row";
    this.vMetaBadge = document.createElement("span");
    this.vMetaBadge.className = "fl-mono";
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "fl-btn fl-btn-danger fl-btn-sm";
    clearBtn.textContent = "移除";
    clearBtn.onclick = () => {
      this._stopPreview();
      this.setWidget("video_path", "");
      this.setWidget("start_sec", 0);
      this.setWidget("end_sec", 0);
      this.videoMeta = { name: "", duration: 0, width: 0, height: 0, fps: 0, has_audio: true };
      this.resBox.style.display = "none";
      this._setError("");
      this.syncFromWidgets();
    };
    headRight.append(this.vMetaBadge, clearBtn);
    vHead.append(this.vNameEl, headRight);

    this.vidEl = document.createElement("video");
    this.vidEl.className = "flv-video";
    this.vidEl.controls = true;
    this.vidEl.preload = "metadata";
    this.vidEl.onloadedmetadata = () => {
      if (this.vidEl.duration && Number.isFinite(this.vidEl.duration)) {
        const d = Math.round(this.vidEl.duration * 10) / 10;
        this.videoMeta.duration = d;
        if (!this.videoMeta.width && this.vidEl.videoWidth) {
          this.videoMeta.width = this.vidEl.videoWidth;
          this.videoMeta.height = this.vidEl.videoHeight;
        }
        const curEnd = Number(this.getWidget("end_sec")?.value || 0);
        if (curEnd <= 0 || curEnd > d) {
          this.setWidget("end_sec", d);
        }
        this._refreshTrimDisplay();
      }
    };
    this.vidEl.ontimeupdate = () => {
      const dur = this._getDuration();
      if (dur > 0) {
        const pct = Math.min(100, Math.max(0, (this.vidEl.currentTime / dur) * 100));
        this.playheadEl.style.left = `${pct}%`;
      }
      if (this.previewingClip) {
        const e = this._getEffectiveEnd();
        if (e > 0 && this.vidEl.currentTime >= e - 0.04) {
          this._stopPreview();
        }
      }
    };
    this.vidEl.onpause = () => {
      if (this.previewingClip) {
        this.previewingClip = false;
        this._updatePreviewBtn();
      }
    };
    this.vidEl.onended = () => {
      this._stopPreview();
    };

    // 可视时间轴高亮条
    const tlBar = document.createElement("div");
    tlBar.className = "flv-timeline-bar";
    this.selBar = document.createElement("div");
    this.selBar.className = "flv-timeline-sel";
    this.playheadEl = document.createElement("div");
    this.playheadEl.className = "flv-timeline-head";
    this.playheadEl.style.left = "0%";
    tlBar.append(this.selBar, this.playheadEl);

    // 起点 / 终点 双滑块
    const sSliderRow = document.createElement("div");
    sSliderRow.className = "flv-slider-row";
    const sTag = document.createElement("span");
    sTag.className = "flv-slider-tag";
    sTag.textContent = "起点";
    this.startSlider = document.createElement("input");
    this.startSlider.type = "range";
    this.startSlider.className = "flv-range";
    this.startSlider.min = "0";
    this.startSlider.max = "100";
    this.startSlider.step = "0.1";
    this.startSlider.oninput = () => {
      const s = parseFloat(this.startSlider.value) || 0;
      const e = this._getEffectiveEnd();
      const clamped = e > 0.1 ? Math.min(s, Math.max(0, Math.round((e - 0.1) * 10) / 10)) : s;
      this.setWidget("start_sec", Math.round(clamped * 10) / 10);
      this._refreshTrimDisplay();
      if (Number.isFinite(this.vidEl.duration)) {
        try { this.vidEl.currentTime = clamped; } catch {}
      }
    };
    sSliderRow.append(sTag, this.startSlider);

    const eSliderRow = document.createElement("div");
    eSliderRow.className = "flv-slider-row";
    const eTag = document.createElement("span");
    eTag.className = "flv-slider-tag";
    eTag.textContent = "终点";
    this.endSlider = document.createElement("input");
    this.endSlider.type = "range";
    this.endSlider.className = "flv-range flv-range-end";
    this.endSlider.min = "0";
    this.endSlider.max = "100";
    this.endSlider.step = "0.1";
    this.endSlider.oninput = () => {
      const e = parseFloat(this.endSlider.value) || 0;
      const s = Number(this.getWidget("start_sec")?.value || 0);
      const dur = this._getDuration();
      const clamped = Math.max(Math.min(dur || e, s + 0.1), e);
      this.setWidget("end_sec", Math.round(clamped * 10) / 10);
      this._refreshTrimDisplay();
      if (Number.isFinite(this.vidEl.duration)) {
        try { this.vidEl.currentTime = clamped; } catch {}
      }
    };
    eSliderRow.append(eTag, this.endSlider);

    // 精准秒数输入 + 设当前播放帧按钮
    const numGrid = document.createElement("div");
    numGrid.className = "fl-grid2";

    const sField = document.createElement("div");
    sField.className = "fl-field";
    const sLbl = document.createElement("span");
    sLbl.className = "fl-label";
    sLbl.textContent = "起始时间 (秒)";
    const sWrap = document.createElement("div");
    sWrap.className = "flv-inline-inp";
    this.startInp = document.createElement("input");
    this.startInp.type = "number";
    this.startInp.className = "fl-input";
    this.startInp.min = "0";
    this.startInp.step = "0.1";
    this.startInp.onchange = () => {
      let s = Math.max(0, parseFloat(this.startInp.value) || 0);
      const dur = this._getDuration();
      if (dur > 0.2) s = Math.min(s, Math.round((dur - 0.1) * 10) / 10);
      const e = this._getEffectiveEnd();
      if (e > 0 && s >= e) {
        const nextEnd = dur > 0 ? Math.min(dur, s + 0.5) : s + 0.5;
        this.setWidget("end_sec", Math.round(nextEnd * 10) / 10);
      }
      this.setWidget("start_sec", Math.round(s * 10) / 10);
      this._refreshTrimDisplay();
      if (Number.isFinite(this.vidEl.duration)) {
        try { this.vidEl.currentTime = s; } catch {}
      }
    };
    const markStartBtn = document.createElement("button");
    markStartBtn.type = "button";
    markStartBtn.className = "fl-btn flv-mark-btn";
    markStartBtn.textContent = "设为当前";
    markStartBtn.title = "把播放器当前画面时间设为裁剪起点";
    markStartBtn.onclick = () => {
      const cur = Math.round((this.vidEl.currentTime || 0) * 10) / 10;
      const e = this._getEffectiveEnd();
      if (e > 0 && cur >= e) {
        this.setWidget("end_sec", Math.round((this._getDuration() || cur + 0.5) * 10) / 10);
      }
      this.setWidget("start_sec", cur);
      this._refreshTrimDisplay();
    };
    sWrap.append(this.startInp, markStartBtn);
    sField.append(sLbl, sWrap);

    const eField = document.createElement("div");
    eField.className = "fl-field";
    const eLbl = document.createElement("span");
    eLbl.className = "fl-label";
    eLbl.textContent = "结束时间 (秒)";
    const eWrap = document.createElement("div");
    eWrap.className = "flv-inline-inp";
    this.endInp = document.createElement("input");
    this.endInp.type = "number";
    this.endInp.className = "fl-input";
    this.endInp.min = "0";
    this.endInp.step = "0.1";
    this.endInp.onchange = () => {
      let e = Math.max(0, parseFloat(this.endInp.value) || 0);
      const dur = this._getDuration();
      if (dur > 0 && e > dur) e = dur;
      const s = Number(this.getWidget("start_sec")?.value || 0);
      if (e > 0 && e <= s) e = Math.min(dur || s + 0.1, s + 0.1);
      this.setWidget("end_sec", Math.round(e * 10) / 10);
      this._refreshTrimDisplay();
      if (Number.isFinite(this.vidEl.duration) && e > 0) {
        try { this.vidEl.currentTime = e; } catch {}
      }
    };
    const markEndBtn = document.createElement("button");
    markEndBtn.type = "button";
    markEndBtn.className = "fl-btn flv-mark-btn";
    markEndBtn.textContent = "设为当前";
    markEndBtn.title = "把播放器当前画面时间设为裁剪终点";
    markEndBtn.onclick = () => {
      const cur = Math.round((this.vidEl.currentTime || 0) * 10) / 10;
      const s = Number(this.getWidget("start_sec")?.value || 0);
      if (cur <= s) {
        this.setWidget("start_sec", 0);
      }
      this.setWidget("end_sec", Math.max(0.1, cur));
      this._refreshTrimDisplay();
    };
    eWrap.append(this.endInp, markEndBtn);
    eField.append(eLbl, eWrap);
    numGrid.append(sField, eField);

    // 试播选段 + 重置 + 区间摘要
    const ctrlBar = document.createElement("div");
    ctrlBar.className = "fl-between";
    const ctrlLeft = document.createElement("div");
    ctrlLeft.className = "fl-row";
    this.playBtn = document.createElement("button");
    this.playBtn.type = "button";
    this.playBtn.className = "fl-btn fl-btn-sm";
    this.playBtn.textContent = "▶ 试播选段";
    this.playBtn.onclick = () => {
      if (this.previewingClip) {
        this._stopPreview();
        return;
      }
      const s = Number(this.getWidget("start_sec")?.value || 0);
      try {
        this.vidEl.currentTime = s;
      } catch {}
      this.previewingClip = true;
      this._updatePreviewBtn();
      this.vidEl.play?.().catch(() => this._stopPreview());
    };
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "fl-btn fl-btn-sm";
    resetBtn.textContent = "重置全长";
    resetBtn.onclick = () => {
      this._stopPreview();
      const d = this._getDuration();
      this.setWidget("start_sec", 0);
      this.setWidget("end_sec", d > 0 ? Math.round(d * 10) / 10 : 0);
      this._refreshTrimDisplay();
    };
    ctrlLeft.append(this.playBtn, resetBtn);
    this.rangeSummary = document.createElement("span");
    this.rangeSummary.className = "fl-mono";
    ctrlBar.append(ctrlLeft, this.rangeSummary);

    this.vidCard.append(vHead, this.vidEl, tlBar, sSliderRow, eSliderRow, numGrid, ctrlBar);

    // 4. 裁剪导出参数区
    const optBox = document.createElement("div");
    optBox.className = "fl-box";

    const rowMode = document.createElement("div");
    rowMode.className = "fl-grid2";

    const modeField = document.createElement("div");
    modeField.className = "fl-field";
    const modeLbl = document.createElement("span");
    modeLbl.className = "fl-label";
    modeLbl.textContent = "裁剪导出模式";
    this.modeSel = document.createElement("select");
    this.modeSel.className = "fl-select";
    this.modeSel.onchange = () => this.setWidget("trim_mode", this.modeSel.value);
    modeField.append(modeLbl, this.modeSel);

    const preField = document.createElement("div");
    preField.className = "fl-field";
    const preLbl = document.createElement("span");
    preLbl.className = "fl-label";
    preLbl.textContent = "输出文件名前缀";
    this.preInp = document.createElement("input");
    this.preInp.type = "text";
    this.preInp.className = "fl-input";
    this.preInp.placeholder = "Formless_Clip";
    this.preInp.onchange = () => this.setWidget("filename_prefix", this.preInp.value);
    preField.append(preLbl, this.preInp);

    rowMode.append(modeField, preField);

    // 保留原声开关
    const audioToggle = document.createElement("label");
    audioToggle.className = "fl-toggle";
    const audioTxt = document.createElement("span");
    audioTxt.textContent = "保留视频原声（关闭则导出静音视频）";
    this.audioChk = document.createElement("input");
    this.audioChk.type = "checkbox";
    this.audioChk.checked = true;
    this.audioChk.onchange = () => this.setWidget("keep_audio", this.audioChk.checked);
    const audioSw = document.createElement("span");
    audioSw.className = "fl-switch";
    audioToggle.append(audioTxt, this.audioChk, audioSw);

    const saveField = document.createElement("div");
    saveField.className = "fl-field";
    const saveLbl = document.createElement("span");
    saveLbl.className = "fl-label";
    saveLbl.textContent = "保存目录（留空默认 ComfyUI output）";
    this.saveInp = document.createElement("input");
    this.saveInp.type = "text";
    this.saveInp.className = "fl-input";
    this.saveInp.placeholder = "留空保存到默认 output 目录";
    this.saveInp.onchange = () => this.setWidget("save_path", this.saveInp.value);
    saveField.append(saveLbl, this.saveInp);

    // 节点内一键立即裁剪按钮（无需跑整张图即可出片下载）
    this.trimNowBtn = document.createElement("button");
    this.trimNowBtn.type = "button";
    this.trimNowBtn.className = "fl-btn fl-btn-primary";
    this.trimNowBtn.style.width = "100%";
    this.trimNowBtn.style.padding = "9px 14px";
    this.trimNowBtn.textContent = "✂ 立即裁剪并生成下载";
    this.trimNowBtn.onclick = () => this._runTrimNow();

    this.errEl = document.createElement("div");
    this.errEl.className = "flv-err";
    this.errEl.style.display = "none";

    optBox.append(rowMode, audioToggle, saveField, this.trimNowBtn, this.errEl);

    // 5. 裁剪完成预览与一键下载卡片
    this.resBox = document.createElement("div");
    this.resBox.className = "flv-result";
    this.resBox.style.display = "none";

    this.resTitle = document.createElement("div");
    this.resTitle.className = "fl-between";

    this.resVid = document.createElement("video");
    this.resVid.className = "flv-video";
    this.resVid.controls = true;
    this.resVid.preload = "metadata";

    const resAct = document.createElement("div");
    resAct.className = "fl-row";
    this.dlLink = document.createElement("a");
    this.dlLink.className = "fl-btn fl-btn-primary fl-btn-sm";
    this.dlLink.style.textDecoration = "none";
    this.dlLink.textContent = "⬇ 下载裁剪视频 (MP4)";
    resAct.append(this.dlLink);

    this.resPathEl = document.createElement("div");
    this.resPathEl.className = "flv-path";

    this.resBox.append(this.resTitle, this.resVid, resAct, this.resPathEl);

    root.append(hero, drop, fileInput, this.vidCard, optBox, this.resBox);
  }

  _setError(msg) {
    if (msg) {
      this.errEl.textContent = msg;
      this.errEl.style.display = "block";
    } else {
      this.errEl.textContent = "";
      this.errEl.style.display = "none";
    }
    this.autoFit?.scheduleFit();
  }

  _getDuration() {
    if (this.videoMeta.duration > 0) return this.videoMeta.duration;
    if (this.vidEl.duration && Number.isFinite(this.vidEl.duration)) {
      return Math.round(this.vidEl.duration * 10) / 10;
    }
    return 0;
  }

  _getEffectiveEnd() {
    const e = Number(this.getWidget("end_sec")?.value || 0);
    const d = this._getDuration();
    if (e > 0) return d > 0 ? Math.min(e, d) : e;
    return d;
  }

  _updatePreviewBtn() {
    this.playBtn.textContent = this.previewingClip ? "⏸ 暂停试播" : "▶ 试播选段";
  }

  _stopPreview() {
    this.previewingClip = false;
    try {
      if (!this.vidEl.paused) this.vidEl.pause();
    } catch {}
    this._updatePreviewBtn();
  }

  _refreshTrimDisplay() {
    const dur = this._getDuration();
    const s = Math.max(0, Number(this.getWidget("start_sec")?.value || 0));
    const e = this._getEffectiveEnd();
    const span = Math.max(0, e - s);

    const maxVal = dur > 0 ? dur : Math.max(10, e || 10);
    this.startSlider.max = String(maxVal);
    this.endSlider.max = String(maxVal);
    this.startSlider.value = String(Math.min(s, maxVal));
    this.endSlider.value = String(Math.min(e > 0 ? e : maxVal, maxVal));

    this.startInp.value = String(Math.round(s * 10) / 10);
    this.endInp.value = String(Math.round((e > 0 ? e : 0) * 10) / 10);

    if (maxVal > 0) {
      const leftPct = Math.min(100, Math.max(0, (s / maxVal) * 100));
      const rightPct = Math.min(100, Math.max(leftPct, ((e > 0 ? e : maxVal) / maxVal) * 100));
      this.selBar.style.left = `${leftPct}%`;
      this.selBar.style.width = `${Math.max(0.8, rightPct - leftPct)}%`;
    }

    const parts = [];
    if (this.videoMeta.width && this.videoMeta.height) {
      parts.push(`${this.videoMeta.width}×${this.videoMeta.height}`);
    }
    if (this.videoMeta.fps) parts.push(`${this.videoMeta.fps}fps`);
    if (dur > 0) parts.push(`共 ${fmtSec(dur)}`);
    this.vMetaBadge.textContent = parts.join(" · ");

    this.rangeSummary.textContent =
      e > s
        ? `已选 ${fmtSec(s)} → ${fmtSec(e)}（剪后 ${span.toFixed(1)}s）`
        : dur > 0
          ? `整段 ${fmtSec(dur)}`
          : "拖动滑块选择起止区间";
  }

  async _runTrimNow() {
    if (this.busy) return;
    const vp = String(this.getWidget("video_path")?.value || "").trim();
    if (!vp) {
      this._setError("请先点击上方区域上传或拖入要裁剪的视频文件。");
      return;
    }
    this._setError("");
    this.busy = true;
    this.trimNowBtn.disabled = true;
    this.trimNowBtn.textContent = "⏳ 正在裁剪视频，请稍候...";
    try {
      const resp = await api.fetchApi("/formless/video_trim/trim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_path: vp,
          start_sec: Number(this.getWidget("start_sec")?.value || 0),
          end_sec: Number(this.getWidget("end_sec")?.value || 0),
          trim_mode: String(this.getWidget("trim_mode")?.value || "帧精准裁剪 (H.264 推荐)"),
          keep_audio: Boolean(this.getWidget("keep_audio")?.value ?? true),
          filename_prefix: String(this.getWidget("filename_prefix")?.value || "Formless_Clip"),
          save_path: String(this.getWidget("save_path")?.value || ""),
        }),
      });
      const data = await resp.json();
      if (!data.ok || !data.result) {
        throw new Error(data.error || "视频裁剪失败");
      }
      this.showResult(data.result);
    } catch (err) {
      this._setError(`裁剪失败：${err.message || err}`);
    } finally {
      this.busy = false;
      this.trimNowBtn.disabled = false;
      this.trimNowBtn.textContent = "✂ 立即裁剪并生成下载";
    }
  }

  showResult(info) {
    if (!info || !info.path) return;
    this._setError("");
    this.resBox.style.display = "flex";
    const meta = [
      info.duration ? `${info.duration}s` : "",
      info.width && info.height ? `${info.width}×${info.height}` : "",
      info.size_text || "",
      info.mode || "",
    ]
      .filter(Boolean)
      .join(" · ");
    this.resTitle.innerHTML = `<span class="fl-pill fl-pill-ok"><span class="fl-dot"></span>裁剪完成</span><span class="fl-mono">${meta}</span>`;
    const playUrl = api.apiURL(`/formless/video_trim/file?path=${encodeURIComponent(info.path)}&t=${Date.now()}`);
    const dlUrl = api.apiURL(`/formless/video_trim/file?path=${encodeURIComponent(info.path)}&download=1`);
    this.resVid.src = playUrl;
    this.dlLink.href = dlUrl;
    this.dlLink.download = info.filename || "clip.mp4";
    this.resPathEl.textContent = `已保存至：${info.path}`;
    this.autoFit?.scheduleFit();
  }

  async _probeIfNeeded(vp) {
    if (!vp) return;
    try {
      const res = await api.fetchApi("/formless/video_trim/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: vp }),
      });
      const data = await res.json();
      if (data?.ok) {
        this.videoMeta.duration = Number(data.duration || this.videoMeta.duration || 0);
        this.videoMeta.width = Number(data.width || this.videoMeta.width || 0);
        this.videoMeta.height = Number(data.height || this.videoMeta.height || 0);
        this.videoMeta.fps = Number(data.fps || this.videoMeta.fps || 0);
        this.videoMeta.has_audio = data.has_audio !== false;
        this._refreshTrimDisplay();
      }
    } catch {
      // ignore probe failure
    }
  }

  syncFromWidgets() {
    const wVid = this.getWidget("video_path");
    const wMode = this.getWidget("trim_mode");
    const wAudio = this.getWidget("keep_audio");
    const wPre = this.getWidget("filename_prefix");
    const wSave = this.getWidget("save_path");

    const opts = wMode?.options?.values || ["帧精准裁剪 (H.264 推荐)", "极速无损直切 (按关键帧)"];
    if (this.modeSel.options.length !== opts.length) {
      this.modeSel.innerHTML = "";
      opts.forEach((v) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        this.modeSel.appendChild(o);
      });
    }
    if (wMode?.value) this.modeSel.value = String(wMode.value);

    this.audioChk.checked = Boolean(wAudio?.value ?? true);
    this.preInp.value = String(wPre?.value ?? "Formless_Clip");
    this.saveInp.value = String(wSave?.value ?? "");

    const vp = String(wVid?.value || "").trim();
    if (vp) {
      this.vidCard.style.display = "flex";
      const base = vp.split(/[\\/]+/).pop() || vp;
      this.vNameEl.textContent = this.videoMeta.name || base.replace(/^[0-9a-f]{6}_/i, "");
      const url = api.apiURL(`/formless/video_trim/file?path=${encodeURIComponent(vp)}`);
      if (this.vidEl.dataset.src !== vp) {
        this.vidEl.dataset.src = vp;
        this.vidEl.src = url;
        if (!this.videoMeta.duration) {
          this._probeIfNeeded(vp);
        }
      }
      this._refreshTrimDisplay();
    } else {
      this.vidCard.style.display = "none";
      this.vidEl.removeAttribute("src");
      this.vidEl.dataset.src = "";
    }
    this.autoFit?.scheduleFit();
  }

  _setupLifecycle() {
    this.autoFit = mountAutoFitDomWidget(this.node, "formless_video_trim_ui", this.root, {
      minWidth: 440,
      minHeight: 240,
      gap: 14,
      padV: 32,
    });

    const origExec = this.node.onExecuted;
    this.node.onExecuted = (message) => {
      origExec?.call(this.node, message);
      const item = message?.trim_result?.[0];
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
  name: "Formless.VideoTrim",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessVtrimCtrl) return;
    injectFormlessStudioStyles();
    injectVideoTrimStyles();
    node._formlessVtrimCtrl = new FormlessVideoTrimPanel(node);
  },
});
