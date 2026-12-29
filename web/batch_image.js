/**
 * Formless Studio — 独立「批量加载图像」(H3ExactBatchLoadImage) 与「批量保存图像」(H3ExactBatchSaveImage)
 * 与 Formless Studio 曜石翡翠青主题 100% 一致：
 * - 批量加载：选文件夹 / 拖入多张图片、全部逐张自动跑图 / 单张调试切换、缩略图条点选与高清灯箱预览
 * - 批量保存：保留原文件名 / 前后缀 / 序号、防覆盖或覆盖策略、最优无损/高画质编码、实时逐张画廊与一键打开目录
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  applyFormlessNodeTheme,
  injectFormlessStudioStyles,
  mountAutoFitDomWidget,
  stopCanvasPointerLeak,
} from "./formless_theme.mjs";

const LOAD_NODE = "H3ExactBatchLoadImage";
const SAVE_NODE = "H3ExactBatchSaveImage";
const STYLE_ID = "formless-batch-image-styles-v1";

function injectBatchImageStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .flbi-seg {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      background: #071212;
      border: 1px solid #163332;
      border-radius: 12px;
      padding: 3px;
      gap: 4px;
    }
    .flbi-seg-btn {
      border: none;
      background: transparent;
      color: #84a8a5;
      font-size: 12px;
      font-weight: 600;
      padding: 7px 10px;
      border-radius: 9px;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease;
      white-space: nowrap;
      font-family: inherit;
    }
    .flbi-seg-btn:hover {
      color: #e8faf8;
    }
    .flbi-seg-btn.is-active {
      background: linear-gradient(135deg, #1f8f83 0%, #26a99b 100%);
      color: #f3fdfc;
      box-shadow: 0 2px 8px rgba(31, 143, 131, 0.32);
    }
    .flbi-card {
      background: #0b1c1c;
      border: 1px solid #163332;
      border-radius: 14px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
    }
    .flbi-drop {
      border: 1.5px dashed #1f4745;
      border-radius: 12px;
      background: #081515;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .flbi-drop:hover,
    .flbi-drop.dragover {
      border-color: #38c9b8;
      background: #0d2322;
    }
    .flbi-path-row {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .flbi-path-row .fl-input {
      flex: 1 1 auto;
      min-width: 0;
    }
    .flbi-nav-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      background: #071313;
      border: 1px solid #163332;
      border-radius: 12px;
      padding: 7px 10px;
    }
    .flbi-strip {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      overflow-y: hidden;
      padding: 4px 2px 6px 2px;
      min-height: 92px;
      scrollbar-width: thin;
      scrollbar-color: #1f4745 #071212;
    }
    .flbi-strip::-webkit-scrollbar {
      height: 6px;
    }
    .flbi-strip::-webkit-scrollbar-track {
      background: #071212;
      border-radius: 999px;
    }
    .flbi-strip::-webkit-scrollbar-thumb {
      background: #1f4745;
      border-radius: 999px;
    }
    .flbi-thumb-card {
      position: relative;
      flex: 0 0 86px;
      width: 86px;
      background: #071313;
      border: 1.5px solid #173433;
      border-radius: 11px;
      overflow: hidden;
      cursor: pointer;
      transition: border-color 0.14s ease, transform 0.12s ease, box-shadow 0.14s ease;
      display: flex;
      flex-direction: column;
    }
    .flbi-thumb-card:hover {
      border-color: #38c9b8;
      transform: translateY(-1px);
    }
    .flbi-thumb-card.is-active {
      border-color: #38c9b8;
      box-shadow: 0 0 0 1px rgba(56, 201, 184, 0.45);
    }
    .flbi-thumb-card.is-dim {
      opacity: 0.42;
    }
    .flbi-thumb-img-wrap {
      position: relative;
      width: 100%;
      height: 70px;
      background: #030707;
      overflow: hidden;
    }
    .flbi-thumb-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .flbi-thumb-idx {
      position: absolute;
      top: 4px;
      left: 4px;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(5, 14, 14, 0.82);
      border: 1px solid rgba(56, 201, 184, 0.35);
      color: #62e3d4;
      font-size: 10px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      line-height: 1.35;
    }
    .flbi-thumb-del {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1px solid rgba(230, 115, 126, 0.5);
      background: rgba(31, 15, 18, 0.88);
      color: #ff9ba5;
      font-size: 12px;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      opacity: 0;
      transition: opacity 0.12s ease;
    }
    .flbi-thumb-card:hover .flbi-thumb-del {
      opacity: 1;
    }
    .flbi-thumb-name {
      padding: 4px 5px;
      font-size: 10px;
      color: #a7c7c4;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-align: center;
      background: #081515;
    }
    .flbi-empty {
      width: 100%;
      min-height: 78px;
      border: 1px dashed #183635;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 10px 14px;
      color: #6f9491;
      font-size: 11.5px;
      line-height: 1.5;
    }
    .flbi-summary {
      font-size: 11.5px;
      color: #7ee0d4;
      background: rgba(56, 201, 184, 0.08);
      border: 1px solid rgba(56, 201, 184, 0.24);
      border-radius: 10px;
      padding: 7px 10px;
      line-height: 1.45;
    }
    .flbi-modal-mask {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: rgba(3, 8, 8, 0.86);
      backdrop-filter: blur(6px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .flbi-modal-box {
      background: #081515;
      border: 1px solid #1f4745;
      border-radius: 16px;
      padding: 14px 16px;
      max-width: min(92vw, 1100px);
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      gap: 10px;
      color: #ebf5f4;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
    }
    .flbi-modal-img {
      max-width: min(86vw, 1040px);
      max-height: 74vh;
      object-fit: contain;
      border-radius: 10px;
      background: #030707;
      display: block;
    }
  `;
  document.head.appendChild(style);
}

function openImageLightbox(items, startIdx = 0) {
  if (!items || !items.length) return;
  let cur = Math.max(0, Math.min(startIdx, items.length - 1));

  const mask = document.createElement("div");
  mask.className = "flbi-modal-mask";
  const box = document.createElement("div");
  box.className = "flbi-modal-box";

  const head = document.createElement("div");
  head.className = "fl-between";
  const titleEl = document.createElement("div");
  titleEl.style.fontWeight = "600";
  titleEl.style.fontSize = "13px";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "fl-btn fl-btn-sm fl-btn-danger";
  closeBtn.textContent = "关闭 (ESC)";
  head.append(titleEl, closeBtn);

  const imgEl = document.createElement("img");
  imgEl.className = "flbi-modal-img";

  const foot = document.createElement("div");
  foot.className = "fl-between";
  const subEl = document.createElement("span");
  subEl.className = "fl-desc";
  subEl.style.userSelect = "text";

  const nav = document.createElement("div");
  nav.className = "fl-row";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "fl-btn fl-btn-sm";
  prevBtn.textContent = "◀ 上一张";
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "fl-btn fl-btn-sm";
  nextBtn.textContent = "下一张 ▶";
  nav.append(prevBtn, nextBtn);
  foot.append(subEl, nav);

  box.append(head, imgEl, foot);
  mask.appendChild(box);
  document.body.appendChild(mask);

  const render = (idx) => {
    cur = (idx + items.length) % items.length;
    const it = items[cur];
    titleEl.textContent = it.title || `第 ${cur + 1} / ${items.length} 张`;
    subEl.textContent = it.subtitle || "";
    imgEl.src = it.fullUrl;
    prevBtn.style.display = items.length > 1 ? "inline-flex" : "none";
    nextBtn.style.display = items.length > 1 ? "inline-flex" : "none";
  };

  const close = () => {
    mask.remove();
    window.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft" && items.length > 1) render(cur - 1);
    else if (e.key === "ArrowRight" && items.length > 1) render(cur + 1);
  };

  prevBtn.onclick = () => render(cur - 1);
  nextBtn.onclick = () => render(cur + 1);
  closeBtn.onclick = close;
  mask.onclick = (e) => {
    if (e.target === mask) close();
  };
  window.addEventListener("keydown", onKey);
  render(cur);
}

/* ============================================================================
 * 1. 批量加载图像 (H3ExactBatchLoadImage)
 * ========================================================================== */
class FormlessBatchLoadPanel {
  constructor(node) {
    this.node = node;
    this.files = [];
    this.total = 0;
    this.isUploadDir = false;
    this.uploadBatchId = "";
    this.lastScannedKey = "";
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
    this.pill = document.createElement("span");
    this.pill.className = "fl-pill fl-pill-ok";
    this.pill.innerHTML = `<span class="fl-dot"></span><span>批量加载 · 待选择图片</span>`;

    const heroActions = document.createElement("div");
    heroActions.className = "fl-row";
    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "fl-btn fl-btn-primary fl-btn-sm";
    pickBtn.textContent = "📁 选择文件夹";
    pickBtn.onclick = () => this._pickFolder();

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "fl-btn fl-btn-sm";
    uploadBtn.textContent = "＋ 选多张图";
    uploadBtn.title = "不建文件夹也可以，直接多选或拖入图片";

    heroActions.append(pickBtn, uploadBtn);
    hero.append(this.pill, heroActions);
    root.appendChild(hero);

    // 2. 文件夹路径 + 拖放上传区
    const srcCard = document.createElement("div");
    srcCard.className = "flbi-card";

    const pathRow = document.createElement("div");
    pathRow.className = "flbi-path-row";
    this.pathInp = document.createElement("input");
    this.pathInp.type = "text";
    this.pathInp.className = "fl-input";
    this.pathInp.placeholder = "输入/粘贴本地文件夹路径，或点上方「选择文件夹」...";
    let pathDebounce = null;
    this.pathInp.oninput = () => {
      this.setWidget("folder_path", this.pathInp.value.trim());
      clearTimeout(pathDebounce);
      pathDebounce = setTimeout(() => this.scanFolder(true), 350);
    };
    this.pathInp.onkeydown = (e) => {
      if (e.key === "Enter") {
        clearTimeout(pathDebounce);
        this.scanFolder(true);
      }
    };

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "fl-btn fl-btn-sm";
    refreshBtn.textContent = "刷新";
    refreshBtn.onclick = () => this.scanFolder(true);

    pathRow.append(this.pathInp, refreshBtn);

    const drop = document.createElement("div");
    drop.className = "flbi-drop";
    drop.innerHTML = `<span class="fl-desc">支持拖入多张图片直接跑批，或点此处 / 上方按钮选图</span><span class="fl-mono" style="font-size:11px;">PNG / JPG / WebP</span>`;

    const fileInp = document.createElement("input");
    fileInp.type = "file";
    fileInp.accept = "image/*";
    fileInp.multiple = true;
    fileInp.style.display = "none";
    fileInp.onchange = () => {
      if (fileInp.files && fileInp.files.length) {
        this._uploadFiles(fileInp.files);
        fileInp.value = "";
      }
    };
    uploadBtn.onclick = () => fileInp.click();
    drop.onclick = () => fileInp.click();
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add("dragover");
    };
    drop.ondragleave = () => drop.classList.remove("dragover");
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove("dragover");
      if (e.dataTransfer?.files?.length) {
        this._uploadFiles(e.dataTransfer.files);
      }
    };

    srcCard.append(pathRow, drop, fileInp);
    root.appendChild(srcCard);

    // 3. 运行模式切换（全部逐张运行 / 单张调试）
    const modeCard = document.createElement("div");
    modeCard.className = "flbi-card";

    this.seg = document.createElement("div");
    this.seg.className = "flbi-seg";
    this.btnAll = document.createElement("button");
    this.btnAll.type = "button";
    this.btnAll.className = "flbi-seg-btn is-active";
    this.btnAll.textContent = "🚀 全部逐张运行";
    this.btnAll.title = "点一次运行，自动按顺序一张一张跑完所有图";

    this.btnSingle = document.createElement("button");
    this.btnSingle.type = "button";
    this.btnSingle.className = "flbi-seg-btn";
    this.btnSingle.textContent = "🎯 单张调试";
    this.btnSingle.title = "只跑选中的这一张图，调好参数后再切回全部逐张运行";

    this.btnAll.onclick = () => {
      this.setWidget("run_mode", "全部逐张运行");
      this._refreshModeUi();
    };
    this.btnSingle.onclick = () => {
      this.setWidget("run_mode", "单张调试");
      this._refreshModeUi();
    };
    this.seg.append(this.btnAll, this.btnSingle);

    // 全部逐张运行子区间（起始序号 / 数量上限）
    this.allPanel = document.createElement("div");
    this.allPanel.className = "fl-grid2";

    const startField = document.createElement("div");
    startField.className = "fl-field";
    startField.innerHTML = `<span class="fl-label">起始序号（断点续跑）</span>`;
    this.startInp = document.createElement("input");
    this.startInp.type = "number";
    this.startInp.min = "1";
    this.startInp.step = "1";
    this.startInp.className = "fl-input";
    this.startInp.oninput = () => {
      const v = Math.max(1, parseInt(this.startInp.value || "1", 10) || 1);
      this.setWidget("start_index", v);
      this._refreshSummaryAndThumbs();
    };
    startField.appendChild(this.startInp);

    const maxField = document.createElement("div");
    maxField.className = "fl-field";
    maxField.innerHTML = `<span class="fl-label">数量上限（0 = 全部）</span>`;
    this.maxInp = document.createElement("input");
    this.maxInp.type = "number";
    this.maxInp.min = "0";
    this.maxInp.step = "1";
    this.maxInp.className = "fl-input";
    this.maxInp.oninput = () => {
      const v = Math.max(0, parseInt(this.maxInp.value || "0", 10) || 0);
      this.setWidget("max_count", v);
      this._refreshSummaryAndThumbs();
    };
    maxField.appendChild(this.maxInp);
    this.allPanel.append(startField, maxField);

    // 单张调试步进栏
    this.singlePanel = document.createElement("div");
    this.singlePanel.className = "flbi-nav-bar";
    this.singlePanel.style.display = "none";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "fl-btn fl-btn-sm";
    prevBtn.textContent = "◀ 上一张";
    prevBtn.onclick = () => this._stepIndex(-1);

    const idxCenter = document.createElement("div");
    idxCenter.className = "fl-row";
    idxCenter.style.gap = "5px";
    const lblPre = document.createElement("span");
    lblPre.className = "fl-desc";
    lblPre.textContent = "第";
    this.curIdxInp = document.createElement("input");
    this.curIdxInp.type = "number";
    this.curIdxInp.min = "1";
    this.curIdxInp.step = "1";
    this.curIdxInp.className = "fl-num-inline";
    this.curIdxInp.oninput = () => {
      const lim = Math.max(1, this.total || 999999);
      const v = Math.max(1, Math.min(lim, parseInt(this.curIdxInp.value || "1", 10) || 1));
      this.setWidget("current_index", v);
      this._refreshSummaryAndThumbs();
    };
    this.totalLbl = document.createElement("span");
    this.totalLbl.className = "fl-desc";
    this.totalLbl.textContent = "/ 0 张";
    idxCenter.append(lblPre, this.curIdxInp, this.totalLbl);

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "fl-btn fl-btn-sm";
    nextBtn.textContent = "下一张 ▶";
    nextBtn.onclick = () => this._stepIndex(1);

    this.singlePanel.append(prevBtn, idxCenter, nextBtn);

    // 排序 + 子文件夹
    const optRow = document.createElement("div");
    optRow.className = "fl-grid2";
    const sortField = document.createElement("div");
    sortField.className = "fl-field";
    sortField.innerHTML = `<span class="fl-label">排序方式</span>`;
    this.sortSel = document.createElement("select");
    this.sortSel.className = "fl-select";
    this.sortSel.onchange = () => {
      this.setWidget("sort_mode", this.sortSel.value);
      this.scanFolder(true);
    };
    sortField.appendChild(this.sortSel);

    const subField = document.createElement("div");
    subField.className = "fl-field";
    subField.innerHTML = `<span class="fl-label">扫描范围</span>`;
    const subWrap = document.createElement("label");
    subWrap.className = "fl-toggle";
    subWrap.style.padding = "7px 10px";
    subWrap.style.borderRadius = "12px";
    subWrap.style.border = "1px solid #18302f";
    const subTxt = document.createElement("span");
    subTxt.style.fontSize = "12px";
    subTxt.textContent = "包含子文件夹";
    this.subChk = document.createElement("input");
    this.subChk.type = "checkbox";
    this.subChk.onchange = () => {
      this.setWidget("include_subfolders", this.subChk.checked);
      this.scanFolder(true);
    };
    const subSw = document.createElement("span");
    subSw.className = "fl-switch";
    subWrap.append(subTxt, this.subChk, subSw);
    subField.appendChild(subWrap);

    optRow.append(sortField, subField);

    this.summaryEl = document.createElement("div");
    this.summaryEl.className = "flbi-summary";
    this.summaryEl.textContent = "请选择图片文件夹或直接拖入多张图片。";

    modeCard.append(this.seg, this.allPanel, this.singlePanel, optRow, this.summaryEl);
    root.appendChild(modeCard);

    // 4. 缩略图预览条
    const stripCard = document.createElement("div");
    stripCard.className = "flbi-card";
    const stripHead = document.createElement("div");
    stripHead.className = "fl-between";
    this.stripTitle = document.createElement("span");
    this.stripTitle.className = "fl-label";
    this.stripTitle.textContent = "图片列表预览（双击查看大图）";

    this.clearUploadBtn = document.createElement("button");
    this.clearUploadBtn.type = "button";
    this.clearUploadBtn.className = "fl-btn fl-btn-sm fl-btn-danger";
    this.clearUploadBtn.textContent = "清空上传";
    this.clearUploadBtn.style.display = "none";
    this.clearUploadBtn.onclick = () => this._clearUploaded();

    stripHead.append(this.stripTitle, this.clearUploadBtn);
    this.strip = document.createElement("div");
    this.strip.className = "flbi-strip";
    stripCard.append(stripHead, this.strip);
    root.appendChild(stripCard);
  }

  async _pickFolder() {
    try {
      const curDir = String(this.getWidget("folder_path")?.value || "").trim();
      const res = await api.fetchApi("/formless/save/pick_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initial_dir: curDir }),
      });
      const data = await res.json();
      if (data?.status === "ok" && data.path) {
        this.uploadBatchId = "";
        this.pathInp.value = data.path;
        this.setWidget("folder_path", data.path);
        this.scanFolder(true);
      }
    } catch (err) {
      this.summaryEl.textContent = `❌ 打开文件夹选择框失败：${err?.message || err}`;
    }
  }

  async _uploadFiles(fileList) {
    const fd = new FormData();
    if (this.uploadBatchId && this.isUploadDir) {
      fd.append("batch_id", this.uploadBatchId);
    }
    let count = 0;
    for (const f of fileList) {
      fd.append("files", f, f.name);
      count += 1;
    }
    if (!count) return;
    this.summaryEl.textContent = `⏳ 正在上传 ${count} 张图片...`;
    try {
      const res = await api.fetchApi("/formless/batch_image/upload", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (data?.ok && data.folder_path) {
        this.uploadBatchId = data.batch_id || "";
        this.pathInp.value = data.folder_path;
        this.setWidget("folder_path", data.folder_path);
        await this.scanFolder(true);
      } else {
        this.summaryEl.textContent = `❌ ${data?.error || "上传失败"}`;
      }
    } catch (err) {
      this.summaryEl.textContent = `❌ 上传失败：${err?.message || err}`;
    }
  }

  async _clearUploaded() {
    const fp = String(this.getWidget("folder_path")?.value || "").trim();
    if (!fp || !this.isUploadDir) return;
    try {
      await api.fetchApi("/formless/batch_image/delete_uploaded", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear_folder: fp }),
      });
      await this.scanFolder(true);
    } catch {
      // ignore
    }
  }

  _stepIndex(delta) {
    if (!this.total) return;
    const cur = parseInt(this.getWidget("current_index")?.value || "1", 10) || 1;
    let next = cur + delta;
    if (next < 1) next = this.total;
    if (next > this.total) next = 1;
    this.curIdxInp.value = String(next);
    this.setWidget("current_index", next);
    this._refreshSummaryAndThumbs();
  }

  async scanFolder(force = false) {
    const fp = String(this.getWidget("folder_path")?.value || "").trim();
    const sub = Boolean(this.getWidget("include_subfolders")?.value);
    const sort = String(this.getWidget("sort_mode")?.value || "文件名自然排序");
    const key = `${fp}|${sub}|${sort}`;
    if (!force && key === this.lastScannedKey) return;
    this.lastScannedKey = key;

    if (!fp) {
      this.files = [];
      this.total = 0;
      this.isUploadDir = false;
      this._renderStrip();
      this._refreshSummaryAndThumbs();
      return;
    }

    try {
      const res = await api.fetchApi("/formless/batch_image/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_path: fp, include_subfolders: sub, sort_mode: sort }),
      });
      const data = await res.json();
      if (data?.ok) {
        this.files = Array.isArray(data.files) ? data.files : [];
        this.total = Number(data.total || 0);
        this.isUploadDir = Boolean(data.is_upload_dir);
        this._renderStrip();
        this._refreshSummaryAndThumbs();
      }
    } catch (err) {
      this.summaryEl.textContent = `❌ 扫描文件夹失败：${err?.message || err}`;
    }
  }

  _refreshModeUi() {
    const mode = String(this.getWidget("run_mode")?.value || "全部逐张运行");
    const isSingle = mode === "单张调试";
    this.btnAll.classList.toggle("is-active", !isSingle);
    this.btnSingle.classList.toggle("is-active", isSingle);
    this.allPanel.style.display = isSingle ? "none" : "grid";
    this.singlePanel.style.display = isSingle ? "flex" : "none";
    this._refreshSummaryAndThumbs();
    this.autoFit?.scheduleFit();
  }

  _refreshSummaryAndThumbs() {
    const mode = String(this.getWidget("run_mode")?.value || "全部逐张运行");
    const isSingle = mode === "单张调试";
    const total = this.total;
    const fp = String(this.getWidget("folder_path")?.value || "").trim();
    this.totalLbl.textContent = `/ ${total} 张`;
    this.clearUploadBtn.style.display = this.isUploadDir && total > 0 ? "inline-flex" : "none";
    this.stripTitle.textContent = "图片列表预览（双击查看大图）";
    this.stripTitle.title = "";

    if (total <= 0) {
      this.pill.innerHTML = `<span class="fl-dot"></span><span>批量加载 · 0 张</span>`;
      const fp = String(this.getWidget("folder_path")?.value || "").trim();
      this.summaryEl.textContent = fp
        ? "当前文件夹未找到图片（支持 PNG / JPG / WebP / BMP / TIFF）。"
        : "点右上角「选择文件夹」，或直接拖入多张图片即可开始。";
      return;
    }

    this.pill.innerHTML = `<span class="fl-dot"></span><span>批量加载 · 共 ${total} 张</span>`;
    let activeStart = 1;
    let activeEnd = total;
    if (isSingle) {
      const idx = Math.max(1, Math.min(total, parseInt(this.getWidget("current_index")?.value || "1", 10) || 1));
      activeStart = idx;
      activeEnd = idx;
      const curItem = this.files[idx - 1];
      const nameHint = curItem ? `（${curItem.name}）` : "";
      this.summaryEl.textContent = `🎯 单张调试：本次仅运行第 #${idx}/${total} 张${nameHint} · 满意后点上方「全部逐张运行」即可一键跑完`;
    } else {
      const start = Math.max(1, Math.min(total, parseInt(this.getWidget("start_index")?.value || "1", 10) || 1));
      const limit = Math.max(0, parseInt(this.getWidget("max_count")?.value || "0", 10) || 0);
      const end = limit <= 0 ? total : Math.min(total, start + limit - 1);
      activeStart = start;
      activeEnd = end;
      const cnt = Math.max(0, end - start + 1);
      this.summaryEl.textContent = `🚀 点一次 ComfyUI 运行，将自动逐张跑完 ${cnt} 张（#${start} → #${end}），无需手动重复点击`;
    }

    const cards = this.strip.querySelectorAll(".flbi-thumb-card");
    cards.forEach((c) => {
      const idx = Number(c.dataset.idx || 0);
      const inRange = idx >= activeStart && idx <= activeEnd;
      c.classList.toggle("is-active", isSingle && idx === activeStart);
      c.classList.toggle("is-dim", !inRange);
    });
  }

  _renderStrip() {
    this.strip.innerHTML = "";
    if (!this.files.length) {
      const em = document.createElement("div");
      em.className = "flbi-empty";
      em.textContent = "尚未加载图片 · 选择文件夹或拖入图片后自动显示缩略图";
      this.strip.appendChild(em);
      this.autoFit?.scheduleFit();
      return;
    }

    const lightboxItems = this.files.map((f) => ({
      fullUrl: api.apiURL(`/formless/batch_image/thumb?path=${encodeURIComponent(f.path)}&max_side=1400`),
      title: `#${f.index} / ${this.total} · ${f.name}`,
      subtitle: `${f.size_text} · ${f.path}`,
    }));

    this.files.forEach((f, arrIdx) => {
      const card = document.createElement("div");
      card.className = "flbi-thumb-card";
      card.dataset.idx = String(f.index);
      card.title = `#${f.index} ${f.name} (${f.size_text}) · 单击定位 / 双击看大图`;

      const wrap = document.createElement("div");
      wrap.className = "flbi-thumb-img-wrap";
      const img = document.createElement("img");
      img.className = "flbi-thumb-img";
      img.loading = "lazy";
      img.src = api.apiURL(`/formless/batch_image/thumb?path=${encodeURIComponent(f.path)}&max_side=220`);

      const badge = document.createElement("span");
      badge.className = "flbi-thumb-idx";
      badge.textContent = `#${f.index}`;
      wrap.append(img, badge);

      if (this.isUploadDir) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "flbi-thumb-del";
        del.textContent = "×";
        del.title = "从上传批次移除";
        del.onclick = async (e) => {
          e.stopPropagation();
          await api.fetchApi("/formless/batch_image/delete_uploaded", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: f.path }),
          });
          await this.scanFolder(true);
        };
        wrap.appendChild(del);
      }

      const nameEl = document.createElement("div");
      nameEl.className = "flbi-thumb-name";
      nameEl.textContent = f.name;

      card.onclick = () => {
        this.curIdxInp.value = String(f.index);
        this.setWidget("current_index", f.index);
        if (String(this.getWidget("run_mode")?.value || "") !== "单张调试") {
          openImageLightbox(lightboxItems, arrIdx);
        } else {
          this._refreshSummaryAndThumbs();
        }
      };
      card.ondblclick = (e) => {
        e.stopPropagation();
        openImageLightbox(lightboxItems, arrIdx);
      };

      card.append(wrap, nameEl);
      this.strip.appendChild(card);
    });
    this.autoFit?.scheduleFit();
  }

  syncFromWidgets() {
    const wFolder = this.getWidget("folder_path");
    const wStart = this.getWidget("start_index");
    const wMax = this.getWidget("max_count");
    const wCur = this.getWidget("current_index");
    const wSort = this.getWidget("sort_mode");
    const wSub = this.getWidget("include_subfolders");

    const sortOpts = wSort?.options?.values || ["文件名自然排序", "修改时间（新→旧）", "修改时间（旧→新）"];
    if (this.sortSel.options.length !== sortOpts.length) {
      this.sortSel.innerHTML = "";
      sortOpts.forEach((v) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        this.sortSel.appendChild(o);
      });
    }
    if (wSort?.value) this.sortSel.value = String(wSort.value);

    this.pathInp.value = String(wFolder?.value ?? "");
    this.startInp.value = String(wStart?.value ?? 1);
    this.maxInp.value = String(wMax?.value ?? 0);
    this.curIdxInp.value = String(wCur?.value ?? 1);
    this.subChk.checked = Boolean(wSub?.value ?? false);

    this._refreshModeUi();
    this.scanFolder(false);
  }

  _setupLifecycle() {
    this.autoFit = mountAutoFitDomWidget(this.node, "formless_batch_load_ui", this.root, {
      minWidth: 430,
      minHeight: 260,
      gap: 14,
      padV: 32,
    });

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

/* ============================================================================
 * 2. 批量保存图像 (H3ExactBatchSaveImage)
 * ========================================================================== */
const savePanelRegistry = new Set();

class FormlessBatchSavePanel {
  constructor(node) {
    this.node = node;
    this.savedItems = [];
    this.lastTargetDir = "";
    this._buildUI();
    this._setupLifecycle();
    this.syncFromWidgets();
    savePanelRegistry.add(this);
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
    // 禁止 ComfyUI 在自定义画廊下方重复绘制原生预览图
    this.node.onDrawBackground = () => {};

    const root = document.createElement("div");
    root.className = "fl-root";
    stopCanvasPointerLeak(root, { allowTextSelection: true });
    this.root = root;

    // 1. Hero 顶栏
    const hero = document.createElement("div");
    hero.className = "fl-hero";
    this.pill = document.createElement("span");
    this.pill.className = "fl-pill fl-pill-ok";
    this.pill.innerHTML = `<span class="fl-dot"></span><span>批量保存 · 等待出图</span>`;

    const actions = document.createElement("div");
    actions.className = "fl-row";
    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "fl-btn fl-btn-primary fl-btn-sm";
    pickBtn.textContent = "📁 选择目录";
    pickBtn.onclick = () => this._pickFolder();

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "fl-btn fl-btn-sm";
    openBtn.textContent = "📂 打开目录";
    openBtn.onclick = () => this._openFolder();

    actions.append(pickBtn, openBtn);
    hero.append(this.pill, actions);
    root.appendChild(hero);

    // 2. 保存路径与命名参数卡片
    const cfgCard = document.createElement("div");
    cfgCard.className = "flbi-card";

    const dirField = document.createElement("div");
    dirField.className = "fl-field";
    dirField.innerHTML = `<span class="fl-label">保存目录（留空默认存入 output/Formless_Batch）</span>`;
    this.savePathInp = document.createElement("input");
    this.savePathInp.type = "text";
    this.savePathInp.className = "fl-input";
    this.savePathInp.placeholder = "留空存入 output/Formless_Batch，或点右上角选择任意文件夹";
    this.savePathInp.oninput = () => this.setWidget("save_path", this.savePathInp.value.trim());
    dirField.appendChild(this.savePathInp);

    const row1 = document.createElement("div");
    row1.className = "fl-grid2";

    const nameModeField = document.createElement("div");
    nameModeField.className = "fl-field";
    nameModeField.innerHTML = `<span class="fl-label">命名方式（连「文件名」可按原名保存）</span>`;
    this.nameModeSel = document.createElement("select");
    this.nameModeSel.className = "fl-select";
    this.nameModeSel.onchange = () => {
      this.setWidget("name_mode", this.nameModeSel.value);
      this._refreshPrefixHint();
    };
    nameModeField.appendChild(this.nameModeSel);

    const preField = document.createElement("div");
    preField.className = "fl-field";
    this.preLbl = document.createElement("span");
    this.preLbl.className = "fl-label";
    this.preLbl.textContent = "前缀 / 后缀";
    this.preInp = document.createElement("input");
    this.preInp.type = "text";
    this.preInp.className = "fl-input";
    this.preInp.placeholder = "Formless";
    this.preInp.oninput = () => this.setWidget("filename_prefix", this.preInp.value);
    preField.append(this.preLbl, this.preInp);
    row1.append(nameModeField, preField);

    const row2 = document.createElement("div");
    row2.className = "fl-grid2";

    const fmtField = document.createElement("div");
    fmtField.className = "fl-field";
    fmtField.innerHTML = `<span class="fl-label">画质与体积策略</span>`;
    this.fmtSel = document.createElement("select");
    this.fmtSel.className = "fl-select";
    this.fmtSel.onchange = () => this.setWidget("format", this.fmtSel.value);
    fmtField.appendChild(this.fmtSel);

    const confField = document.createElement("div");
    confField.className = "fl-field";
    confField.innerHTML = `<span class="fl-label">同名文件处理</span>`;
    this.confSel = document.createElement("select");
    this.confSel.className = "fl-select";
    this.confSel.onchange = () => this.setWidget("conflict_mode", this.confSel.value);
    confField.appendChild(this.confSel);
    row2.append(fmtField, confField);

    const metaRow = document.createElement("label");
    metaRow.className = "fl-toggle";
    metaRow.style.padding = "7px 10px";
    metaRow.style.borderRadius = "12px";
    metaRow.style.border = "1px solid #18302f";
    const metaTxt = document.createElement("span");
    metaTxt.style.fontSize = "12px";
    metaTxt.textContent = "写入工作流信息（拖回画布可还原工作流）";
    this.metaChk = document.createElement("input");
    this.metaChk.type = "checkbox";
    this.metaChk.onchange = () => this.setWidget("save_metadata", this.metaChk.checked);
    const metaSw = document.createElement("span");
    metaSw.className = "fl-switch";
    metaRow.append(metaTxt, this.metaChk, metaSw);

    cfgCard.append(dirField, row1, row2, metaRow);
    root.appendChild(cfgCard);

    // 3. 实时已保存画廊卡片
    const galCard = document.createElement("div");
    galCard.className = "flbi-card";

    const galHead = document.createElement("div");
    galHead.className = "fl-between";
    this.galTitle = document.createElement("span");
    this.galTitle.className = "fl-label";
    this.galTitle.textContent = "实时保存结果（每跑完一张立即落盘）";
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "fl-btn fl-btn-sm";
    clearBtn.textContent = "清空预览";
    clearBtn.onclick = () => {
      this.savedItems = [];
      this._renderGallery();
    };
    galHead.append(this.galTitle, clearBtn);

    this.strip = document.createElement("div");
    this.strip.className = "flbi-strip";

    this.lastPathEl = document.createElement("div");
    this.lastPathEl.className = "fl-desc";
    this.lastPathEl.style.wordBreak = "break-all";
    this.lastPathEl.style.userSelect = "text";
    this.lastPathEl.textContent = "提示：连上「批量加载图像」的「文件名」输出，即可自动按原图文件名保存。";

    galCard.append(galHead, this.strip, this.lastPathEl);
    root.appendChild(galCard);
  }

  _refreshPrefixHint() {
    const m = this.nameModeSel.value;
    if (m === "原文件名 + 后缀") this.preLbl.textContent = "文件名后缀";
    else if (m === "保持原文件名") this.preLbl.textContent = "备用前缀（未连文件名时用）";
    else this.preLbl.textContent = "文件名前缀";
  }

  async _pickFolder() {
    try {
      const res = await api.fetchApi("/formless/save/pick_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initial_dir: this.savePathInp.value.trim() }),
      });
      const data = await res.json();
      if (data?.status === "ok" && data.path) {
        this.savePathInp.value = data.path;
        this.setWidget("save_path", data.path);
      }
    } catch (err) {
      this.lastPathEl.textContent = `❌ 打开文件夹选择框失败：${err?.message || err}`;
    }
  }

  async _openFolder() {
    const p = this.savePathInp.value.trim() || this.lastTargetDir || "";
    try {
      const res = await api.fetchApi("/formless/batch_image/open_folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: p, is_save_default: true }),
      });
      const data = await res.json();
      if (!data?.ok) {
        this.lastPathEl.textContent = `❌ ${data?.error || "无法打开目录"}`;
      }
    } catch (err) {
      this.lastPathEl.textContent = `❌ 打开目录失败：${err?.message || err}`;
    }
  }

  appendSavedItems(items, targetDir) {
    if (targetDir) this.lastTargetDir = targetDir;
    if (!Array.isArray(items) || !items.length) return;
    for (const it of items) {
      if (it.item_id && this.savedItems.some((x) => x.item_id === it.item_id)) {
        continue;
      }
      const existingIdx = this.savedItems.findIndex((x) => x.saved_path === it.saved_path);
      if (existingIdx >= 0) {
        this.savedItems[existingIdx] = it;
      } else {
        this.savedItems.push(it);
      }
    }
    if (this.savedItems.length > 200) {
      this.savedItems = this.savedItems.slice(-200);
    }
    this._renderGallery();
  }

  _buildViewUrl(it) {
    const params = new URLSearchParams({
      filename: it.filename || "",
      subfolder: it.subfolder || "",
      type: it.type || "output",
      t: String(Date.now()),
    });
    return api.apiURL(`/view?${params.toString()}`);
  }

  _renderGallery() {
    this.strip.innerHTML = "";
    const count = this.savedItems.length;
    if (!count) {
      this.pill.innerHTML = `<span class="fl-dot"></span><span>批量保存 · 等待出图</span>`;
      const em = document.createElement("div");
      em.className = "flbi-empty";
      em.textContent = "运行后每完成一张图都会立即保存并在此显示预览（点击看大图）";
      this.strip.appendChild(em);
      this.autoFit?.scheduleFit();
      return;
    }

    this.pill.innerHTML = `<span class="fl-dot"></span><span>批量保存 · 已存 ${count} 张</span>`;
    const latest = this.savedItems[count - 1];
    this.lastPathEl.textContent = `最新已保存：${latest.saved_path}（${latest.format_label || ""} · ${latest.width}×${latest.height} · ${latest.size_text}）`;

    const lightboxItems = this.savedItems.map((it, i) => ({
      fullUrl: this._buildViewUrl(it),
      title: `#${it.index || i + 1} · ${it.display_name || it.filename}`,
      subtitle: `${it.format_label || ""} · ${it.width}×${it.height} · ${it.size_text} · ${it.saved_path}`,
    }));

    this.savedItems.forEach((it, idx) => {
      const card = document.createElement("div");
      card.className = "flbi-thumb-card";
      if (idx === count - 1) card.classList.add("is-active");
      card.title = `${it.display_name} (${it.width}×${it.height} · ${it.size_text}) · 点击看大图`;

      const wrap = document.createElement("div");
      wrap.className = "flbi-thumb-img-wrap";
      const img = document.createElement("img");
      img.className = "flbi-thumb-img";
      img.loading = "lazy";
      img.src = this._buildViewUrl(it);

      const badge = document.createElement("span");
      badge.className = "flbi-thumb-idx";
      badge.textContent = `#${it.index || idx + 1}`;
      wrap.append(img, badge);

      const nameEl = document.createElement("div");
      nameEl.className = "flbi-thumb-name";
      nameEl.textContent = it.display_name || it.filename;

      card.onclick = () => openImageLightbox(lightboxItems, idx);
      card.append(wrap, nameEl);
      this.strip.appendChild(card);
    });
    this.strip.scrollLeft = this.strip.scrollWidth;
    this.autoFit?.scheduleFit();
  }

  syncFromWidgets() {
    const wSave = this.getWidget("save_path");
    const wMode = this.getWidget("name_mode");
    const wPre = this.getWidget("filename_prefix");
    const wFmt = this.getWidget("format");
    const wConf = this.getWidget("conflict_mode");
    const wMeta = this.getWidget("save_metadata");

    const fillSel = (sel, w, fallback) => {
      const opts = w?.options?.values || fallback;
      if (sel.options.length !== opts.length) {
        sel.innerHTML = "";
        opts.forEach((v) => {
          const o = document.createElement("option");
          o.value = v;
          o.textContent = v;
          sel.appendChild(o);
        });
      }
      if (w?.value) sel.value = String(w.value);
    };

    fillSel(this.nameModeSel, wMode, ["保持原文件名", "前缀 + 原文件名", "原文件名 + 后缀", "前缀 + 递增序号"]);
    fillSel(this.fmtSel, wFmt, [
      "自动无损（最小体积）",
      "自动高画质（极限体积）",
      "PNG（无损极限压缩）",
      "WebP（无损）",
      "WebP（高画质）",
      "JPG（最高画质）",
    ]);
    fillSel(this.confSel, wConf, ["自动递增编号 (不覆盖)", "覆盖同名文件"]);

    this.savePathInp.value = String(wSave?.value ?? "");
    this.preInp.value = String(wPre?.value ?? "Formless");
    this.metaChk.checked = Boolean(wMeta?.value ?? false);
    this._refreshPrefixHint();
    this._renderGallery();
  }

  _setupLifecycle() {
    this.autoFit = mountAutoFitDomWidget(this.node, "formless_batch_save_ui", this.root, {
      minWidth: 430,
      minHeight: 260,
      gap: 14,
      padV: 32,
    });

    const origExec = this.node.onExecuted;
    this.node.onExecuted = (message) => {
      origExec?.call(this.node, message);
      if (message?.batch_saved) {
        this.appendSavedItems(message.batch_saved, message.target_dir?.[0] || "");
      }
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

    const origRem = this.node.onRemoved;
    this.node.onRemoved = () => {
      savePanelRegistry.delete(this);
      origRem?.call(this.node);
    };
  }
}

app.registerExtension({
  name: "Formless.BatchImage",
  setup() {
    api.addEventListener("formless_batch_save_item", (ev) => {
      const detail = ev?.detail || {};
      const nid = String(detail.node_id || "");
      for (const panel of savePanelRegistry) {
        if (!nid || String(panel.node?.id) === nid) {
          panel.appendSavedItems(detail.items || [], detail.target_dir || "");
        }
      }
    });
  },
  nodeCreated(node) {
    const t = node.comfyClass ?? node.type;
    if (t === LOAD_NODE) {
      if (node._formlessBatchLoadCtrl) return;
      injectFormlessStudioStyles();
      injectBatchImageStyles();
      node._formlessBatchLoadCtrl = new FormlessBatchLoadPanel(node);
    } else if (t === SAVE_NODE) {
      if (node._formlessBatchSaveCtrl) return;
      injectFormlessStudioStyles();
      injectBatchImageStyles();
      node._formlessBatchSaveCtrl = new FormlessBatchSavePanel(node);
    }
  },
});
