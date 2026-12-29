/**
 * Formless Studio — 独立「视频转 MP3」小节点 (H3ExactVideoToMP3)
 * 点击或拖入视频，运行后自动提取高音质 MP3（支持可选起止裁剪、码率选择、在线试听与一键下载）。
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  applyFormlessNodeTheme,
  injectFormlessStudioStyles,
  mountAutoFitDomWidget,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const TARGET_NODE = "H3ExactVideoToMP3";
const V2M_STYLE_ID = "formless-video-mp3-styles-v1";

function injectVideoMp3Styles() {
  if (document.getElementById(V2M_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = V2M_STYLE_ID;
  style.textContent = `
    .flm-drop {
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
    .flm-drop:hover,
    .flm-drop.dragover {
      border-color: #38c9b8;
      background: #0d2322;
    }
    .flm-vid-box {
      background: #0b1c1c;
      border: 1px solid #163332;
      border-radius: 13px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .flm-video {
      width: 100%;
      max-height: 112px;
      border-radius: 9px;
      background: #040808;
      display: block;
    }
    .flm-result {
      background: linear-gradient(135deg, rgba(27, 92, 87, 0.34) 0%, rgba(11, 28, 28, 0.92) 100%);
      border: 1px solid rgba(56, 201, 184, 0.38);
      border-radius: 14px;
      padding: 11px 13px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .flm-path {
      font-size: 11px;
      color: #8cb2af;
      word-break: break-all;
      line-height: 1.45;
      user-select: text;
      -webkit-user-select: text;
    }
  `;
  document.head.appendChild(style);
}

class FormlessVideoToMp3Panel {
  constructor(node) {
    this.node = node;
    this.videoMeta = { name: "", duration: 0 };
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
    pill.innerHTML = `<span class="fl-dot"></span><span>视频无损提取 MP3</span>`;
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
        // ignore if cancelled
      }
    };
    hero.append(pill, folderBtn);

    // 2. 上传视频区
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "video/*";
    fileInput.style.display = "none";

    const drop = document.createElement("div");
    drop.className = "flm-drop";
    drop.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-weight:600;color:#eaf6f5;font-size:12px;">🎬 上传视频文件</div>
        <div class="fl-desc">点击或拖入 MP4 / MOV / MKV / WebM，运行即转 MP3</div>
      </div>
      <span class="fl-btn fl-btn-primary fl-btn-sm">＋ 选择视频</span>
    `;
    const uploadVideoFile = async (file) => {
      if (!file) return;
      const fd = new FormData();
      fd.append("file", file, file.name);
      const badge = drop.querySelector(".fl-btn");
      if (badge) badge.textContent = "上传中...";
      try {
        const res = await api.fetchApi("/formless/video_mp3/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "上传失败");
        this.videoMeta = { name: data.name || file.name, duration: Number(data.duration || 0) };
        this.setWidget("video_path", data.path);
        this.setWidget("start_sec", 0);
        this.setWidget("end_sec", 0);
        this.syncFromWidgets();
      } catch (err) {
        console.error("[Formless VideoToMP3] 上传失败:", err);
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

    // 3. 已上传视频预览 + 可选起止裁剪
    this.vidBox = document.createElement("div");
    this.vidBox.className = "flm-vid-box";
    this.vidBox.style.display = "none";

    const vHead = document.createElement("div");
    vHead.className = "fl-between";
    this.vNameEl = document.createElement("span");
    this.vNameEl.className = "fl-label";
    this.vNameEl.style.flex = "1";
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "fl-btn fl-btn-danger fl-btn-sm";
    clearBtn.textContent = "移除";
    clearBtn.onclick = () => {
      this.setWidget("video_path", "");
      this.setWidget("start_sec", 0);
      this.setWidget("end_sec", 0);
      this.videoMeta = { name: "", duration: 0 };
      this.syncFromWidgets();
    };
    vHead.append(this.vNameEl, clearBtn);

    this.vidEl = document.createElement("video");
    this.vidEl.className = "flm-video";
    this.vidEl.controls = true;
    this.vidEl.onloadedmetadata = () => {
      if (this.vidEl.duration && Number.isFinite(this.vidEl.duration)) {
        this.videoMeta.duration = Math.round(this.vidEl.duration * 10) / 10;
        this._updateTrimUI();
      }
    };

    const trimRow = document.createElement("div");
    trimRow.className = "fl-grid2";
    const mkSecField = (title, widgetName) => {
      const f = document.createElement("div");
      f.className = "fl-field";
      const l = document.createElement("span");
      l.className = "fl-label";
      l.textContent = title;
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "fl-input";
      inp.min = "0";
      inp.step = "0.5";
      inp.value = "0";
      inp.onchange = () => {
        const v = Math.max(0, parseFloat(inp.value) || 0);
        inp.value = String(v);
        this.setWidget(widgetName, v);
      };
      f.append(l, inp);
      return { f, inp };
    };
    const sF = mkSecField("起始秒数 (0=开头)", "start_sec");
    const eF = mkSecField("结束秒数 (0=完整)", "end_sec");
    this.startInp = sF.inp;
    this.endInp = eF.inp;
    trimRow.append(sF.f, eF.f);

    this.durInfo = document.createElement("div");
    this.durInfo.className = "fl-desc";
    this.vidBox.append(vHead, this.vidEl, trimRow, this.durInfo);

    // 4. 输出参数区
    const optBox = document.createElement("div");
    optBox.className = "fl-box";

    const row2 = document.createElement("div");
    row2.className = "fl-grid2";

    const brField = document.createElement("div");
    brField.className = "fl-field";
    const brLbl = document.createElement("span");
    brLbl.className = "fl-label";
    brLbl.textContent = "MP3 音质码率";
    this.brSel = document.createElement("select");
    this.brSel.className = "fl-select";
    this.brSel.onchange = () => this.setWidget("bitrate", this.brSel.value);
    brField.append(brLbl, this.brSel);

    const preField = document.createElement("div");
    preField.className = "fl-field";
    const preLbl = document.createElement("span");
    preLbl.className = "fl-label";
    preLbl.textContent = "输出文件名前缀";
    this.preInp = document.createElement("input");
    this.preInp.type = "text";
    this.preInp.className = "fl-input";
    this.preInp.placeholder = "Formless_Audio";
    this.preInp.onchange = () => this.setWidget("filename_prefix", this.preInp.value);
    preField.append(preLbl, this.preInp);

    row2.append(brField, preField);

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

    optBox.append(row2, saveField);

    // 5. 运行后 MP3 试听与下载卡片
    this.resBox = document.createElement("div");
    this.resBox.className = "flm-result";
    this.resBox.style.display = "none";

    this.resTitle = document.createElement("div");
    this.resTitle.className = "fl-between";
    this.resAudio = document.createElement("audio");
    this.resAudio.controls = true;
    this.resAudio.style.width = "100%";
    this.resAudio.style.height = "34px";

    const resAct = document.createElement("div");
    resAct.className = "fl-row";
    this.dlLink = document.createElement("a");
    this.dlLink.className = "fl-btn fl-btn-primary fl-btn-sm";
    this.dlLink.style.textDecoration = "none";
    this.dlLink.textContent = "⬇ 下载 MP3 文件";
    this.resPathEl = document.createElement("div");
    this.resPathEl.className = "flm-path";
    resAct.append(this.dlLink);

    this.resBox.append(this.resTitle, this.resAudio, resAct, this.resPathEl);

    root.append(hero, drop, fileInput, this.vidBox, optBox, this.resBox);
  }

  _updateTrimUI() {
    const dur = Number(this.videoMeta.duration || 0);
    this.durInfo.textContent = dur > 0 ? `视频总时长：${dur.toFixed(1)} 秒（起止留 0 自动导出整段音频）` : "起止留 0 自动导出整段音频";
  }

  showResult(info) {
    if (!info || !info.path) return;
    this.resBox.style.display = "flex";
    const meta = [info.bitrate || "320k", info.duration ? `${info.duration}s` : "", info.size_kb ? `${info.size_kb} KB` : ""]
      .filter(Boolean)
      .join(" · ");
    this.resTitle.innerHTML = `<span class="fl-pill fl-pill-ok"><span class="fl-dot"></span>MP3 已生成</span><span class="fl-mono">${meta}</span>`;
    const playUrl = api.apiURL(`/formless/video_mp3/file?path=${encodeURIComponent(info.path)}&t=${Date.now()}`);
    const dlUrl = api.apiURL(`/formless/video_mp3/file?path=${encodeURIComponent(info.path)}&download=1`);
    this.resAudio.src = playUrl;
    this.dlLink.href = dlUrl;
    this.dlLink.download = info.filename || "audio.mp3";
    this.resPathEl.textContent = `已保存至：${info.path}`;
    this.autoFit?.scheduleFit();
  }

  syncFromWidgets() {
    const wVid = this.getWidget("video_path");
    const wBr = this.getWidget("bitrate");
    const wStart = this.getWidget("start_sec");
    const wEnd = this.getWidget("end_sec");
    const wPre = this.getWidget("filename_prefix");
    const wSave = this.getWidget("save_path");

    // Bitrate options
    const opts = wBr?.options?.values || ["320k (最高音质)", "256k (高清)", "192k (标准)", "128k (小体积)"];
    if (this.brSel.options.length !== opts.length) {
      this.brSel.innerHTML = "";
      opts.forEach((v) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        this.brSel.appendChild(o);
      });
    }
    if (wBr?.value) this.brSel.value = String(wBr.value);

    this.startInp.value = String(wStart?.value ?? 0);
    this.endInp.value = String(wEnd?.value ?? 0);
    this.preInp.value = String(wPre?.value ?? "Formless_Audio");
    this.saveInp.value = String(wSave?.value ?? "");

    const vp = String(wVid?.value || "").trim();
    if (vp) {
      this.vidBox.style.display = "flex";
      const base = vp.split(/[\\/]+/).pop() || vp;
      this.vNameEl.textContent = this.videoMeta.name || base.replace(/^[0-9a-f]{6}_/i, "");
      const url = api.apiURL(`/formless/video_mp3/file?path=${encodeURIComponent(vp)}`);
      if (this.vidEl.dataset.src !== vp) {
        this.vidEl.dataset.src = vp;
        this.vidEl.src = url;
      }
      this._updateTrimUI();
    } else {
      this.vidBox.style.display = "none";
      this.vidEl.removeAttribute("src");
      this.vidEl.dataset.src = "";
    }
    this.autoFit?.scheduleFit();
  }

  _setupLifecycle() {
    this.autoFit = mountAutoFitDomWidget(this.node, "formless_video_mp3_ui", this.root, {
      minWidth: 410,
      minHeight: 220,
      gap: 14,
      padV: 32,
    });

    const origExec = this.node.onExecuted;
    this.node.onExecuted = (message) => {
      origExec?.call(this.node, message);
      const item = message?.mp3_result?.[0];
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
  name: "Formless.VideoToMP3",
  nodeCreated(node) {
    if ((node.comfyClass ?? node.type) !== TARGET_NODE) return;
    if (node._formlessV2mCtrl) return;
    injectFormlessStudioStyles();
    injectVideoMp3Styles();
    node._formlessV2mCtrl = new FormlessVideoToMp3Panel(node);
  },
});
