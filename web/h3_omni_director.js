/**
 * 海螺 MiniMax H3 全能导演工作台 — 统一暗夜蓝黑 Pro Studio 一体化中文 UI
 * 核心设计原则：
 *   1. 全套 5 节点严格统一同一套暗夜石墨色系 (#12151d / #1b202d / 电光蓝 #4f8cff)，视觉浑然一体。
 *   2. 彻底隐藏所有割裂的 ComfyUI 原生胶囊控件，由每个节点内的一体化定制面板 100% 接管并双向同步。
 *   3. 10 家主流国内外多模态 VLM 视觉模型接口预设，切换即自动填入接口地址与推荐视觉模型。
 */

const { app } = window.comfyAPI.app;
const { api } = window.comfyAPI.api;

const UNIFIED_HEADER_COLOR = "#091313";
const UNIFIED_BODY_COLOR = "#050a0a";
const STYLE_ID = "h3-omni-unified-pro-v6";

const FALLBACK_VLM_PRESETS = {
    "DeepSeek 官方 (deepseek-flash 多模态)": {
        base_url: "https://api.deepseek.com/v1",
        default_model: "deepseek-flash",
        key_url: "https://platform.deepseek.com/api_keys",
        key_label: "🔑 前往 DeepSeek 开放平台申请密钥 ↗",
    },
    "Gemini 官方原生": {
        base_url: "https://generativelanguage.googleapis.com",
        default_model: "gemini-2.5-flash",
        key_url: "https://aistudio.google.com/apikey",
        key_label: "🔑 前往 Google AI Studio 申请官方密钥 ↗",
    },
    "OpenAI 官方 (GPT-4o / 4.1)": {
        base_url: "https://api.openai.com/v1",
        default_model: "gpt-4o-mini",
        key_url: "https://platform.openai.com/api-keys",
        key_label: "🔑 前往 OpenAI 官网申请 API 密钥 ↗",
    },
    "硅基流动 SiliconFlow (Qwen2.5-VL)": {
        base_url: "https://api.siliconflow.cn/v1",
        default_model: "Qwen/Qwen2.5-VL-72B-Instruct",
        key_url: "https://cloud.siliconflow.cn/account/ak",
        key_label: "🔑 前往硅基流动官网申请密钥 ↗",
    },
    "阿里云百炼 · 通义千问 (Qwen-VL)": {
        base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        default_model: "qwen-vl-max-latest",
        key_url: "https://bailian.console.aliyun.com/?apiKey=1#/api-key",
        key_label: "🔑 前往阿里云百炼官网申请密钥 ↗",
    },
    "智谱清言 BigModel (GLM-4V)": {
        base_url: "https://open.bigmodel.cn/api/paas/v4",
        default_model: "glm-4v-plus-0111",
        key_url: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
        key_label: "🔑 前往智谱清言官网申请密钥 ↗",
    },
    "火山方舟 · 豆包视觉 (Doubao-Vision)": {
        base_url: "https://ark.cn-beijing.volces.com/api/v3",
        default_model: "doubao-1-5-vision-pro-32k-250115",
        key_url: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
        key_label: "🔑 前往火山方舟官网申请密钥 ↗",
    },
    "月之暗面 Kimi (视觉多模态)": {
        base_url: "https://api.moonshot.cn/v1",
        default_model: "moonshot-v1-8k-vision-preview",
        key_url: "https://platform.moonshot.cn/console/api-keys",
        key_label: "🔑 前往 Kimi 开放平台申请密钥 ↗",
    },
    "OpenRouter 聚合接口": {
        base_url: "https://openrouter.ai/api/v1",
        default_model: "google/gemini-2.5-flash",
        key_url: "https://openrouter.ai/settings/keys",
        key_label: "🔑 前往 OpenRouter 官网申请密钥 ↗",
    },
    "自定义 OpenAI 兼容中转站": {
        base_url: "https://api.openai.com/v1",
        default_model: "gemini-2.5-flash",
        key_url: "",
        key_label: "ℹ 自定义中转站：请直接填入服务商提供的地址与密钥",
    },
    "本地 Ollama (离线视觉模型)": {
        base_url: "http://127.0.0.1:11434/v1",
        default_model: "qwen2.5vl:7b",
        key_url: "https://ollama.com/download",
        key_label: "⬇ 前往 Ollama 官网下载本地引擎（免密钥）↗",
    },
    "本地离线模板 (无需接口)": {
        base_url: "",
        default_model: "",
        key_url: "",
        key_label: "✔ 当前为纯本地离线模板，无需申请密钥",
    },
};

function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
        .h3u-root {
            background: #050a0a;
            color: #ebf5f4;
            font-family: "Inter", "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif;
            font-size: 12.5px;
            width: 100%;
            height: auto;
            box-sizing: border-box;
            padding: 18px 18px 20px 18px;
            display: flex;
            flex-direction: column;
            gap: 24px;
            overflow-x: clip;
            overflow-y: visible;
            min-width: 0;
        }
        .h3u-root * { box-sizing: border-box; }

        /* 极简无框分组（邻近原则：组内6px紧密归属，模块间22px充裕留白） */
        .h3u-box {
            background: transparent;
            border: none;
            border-radius: 0;
            padding: 0;
            display: flex;
            flex-direction: column;
            gap: 22px;
            min-width: 0;
        }
        /* 参考图同款：翡翠青绿渐变 Hero 顶部状态卡 */
        .h3u-hero {
            background: linear-gradient(135deg, #1b5c57 0%, #0e2e2d 56%, #0a1b1b 100%);
            border: 1px solid rgba(72, 212, 196, 0.2);
            border-radius: 16px;
            padding: 14px 16px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-wrap: wrap;
            column-gap: 12px;
            row-gap: 8px;
            width: 100%;
            max-width: 100%;
            min-width: 0;
        }
        .h3u-row { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; min-width: 0; }
        .h3u-between { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; column-gap: 10px; row-gap: 6px; min-width: 0; }
        .h3u-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        .h3u-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }

        .h3u-label {
            font-size: 12px;
            color: #e4f2f1;
            font-weight: 600;
            margin-bottom: 2px;
            display: block;
            letter-spacing: 0.02em;
            line-height: 1.4;
        }
        .h3u-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
        .h3u-desc { font-size: 11.5px; color: #7ca09d; line-height: 1.65; }
        .h3u-box > .h3u-desc { margin-top: -12px; }
        .h3u-mono { font-variant-numeric: tabular-nums; font-size: 12px; color: #44cfc0; font-weight: 600; }

        /* 参考图同款：Details | Lesson | Reviews 底部青绿下划线 Tab 栏 */
        .h3u-seg {
            display: grid;
            grid-auto-flow: column;
            grid-auto-columns: 1fr;
            gap: 4px;
            background: transparent;
            border: none;
            border-bottom: 1px solid #132827;
            border-radius: 0;
            padding: 0;
        }
        .h3u-seg-btn {
            background: transparent;
            border: none;
            border-bottom: 2px solid transparent;
            color: #6d8d8a;
            border-radius: 0;
            padding: 9px 6px 11px 6px;
            margin-bottom: -1px;
            font-size: 12.5px;
            font-weight: 500;
            cursor: pointer;
            transition: color 0.15s, border-color 0.15s;
            text-align: center;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .h3u-seg-btn:hover { color: #d9eeec; }
        .h3u-seg-btn.active {
            background: transparent;
            border-bottom-color: #38c9b8;
            color: #ffffff;
            font-weight: 600;
        }

        /* 参考图同款：Search your course / Design| 搜索框质感 */
        .h3u-input, .h3u-select, .h3u-textarea {
            width: 100%;
            background: #081212;
            border: 1px solid #18302f;
            color: #edf7f6;
            border-radius: 12px;
            padding: 9px 13px;
            font-size: 12px;
            line-height: 1.45;
            font-family: inherit;
            outline: none;
            transition: border-color 0.15s, background 0.15s;
        }
        .h3u-select option {
            background: #0c1f1e;
            color: #edf7f6;
        }
        .h3u-input:focus, .h3u-select:focus, .h3u-textarea:focus {
            background: #0d2120;
            border-color: #38c9b8;
            box-shadow: none;
        }
        .h3u-num-inline {
            width: 52px;
            padding: 4px 5px;
            text-align: center;
            font-variant-numeric: tabular-nums;
            font-size: 11.5px;
            font-weight: 600;
            color: #44cfc0;
            background: #071313;
            border-radius: 9px;
            flex-shrink: 0;
            -moz-appearance: textfield;
        }
        .h3u-num-inline::-webkit-outer-spin-button,
        .h3u-num-inline::-webkit-inner-spin-button {
            -webkit-appearance: none;
            margin: 0;
        }
        .h3u-textarea {
            resize: vertical;
            line-height: 1.5;
            min-height: 62px;
        }
        .h3u-textarea-lg {
            min-height: 126px;
            font-family: "Consolas", "Microsoft YaHei", monospace;
            font-size: 11px;
        }

        /* 现代拨动开关（深松绿轨道 + 青绿激活） */
        .h3u-toggle {
            display: inline-flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            cursor: pointer;
            user-select: none;
            font-size: 11.5px;
            color: #c8e2e0;
        }
        .h3u-toggle input { display: none; }
        .h3u-switch {
            width: 34px;
            height: 18px;
            background: #132928;
            border-radius: 999px;
            position: relative;
            transition: background 0.18s;
            flex-shrink: 0;
            border: 1px solid #1f3e3d;
        }
        .h3u-switch::after {
            content: "";
            position: absolute;
            top: 2px;
            left: 2px;
            width: 12px;
            height: 12px;
            border-radius: 50%;
            background: #87aba8;
            transition: transform 0.18s, background 0.18s;
        }
        .h3u-toggle input:checked + .h3u-switch {
            background: #239e90;
            border-color: #38c9b8;
        }
        .h3u-toggle input:checked + .h3u-switch::after {
            transform: translateX(16px);
            background: #effaf9;
        }

        /* 参考图播放器同款滑块（01:22 ---●--- 03:52） */
        .h3u-range {
            -webkit-appearance: none;
            appearance: none;
            width: 100%;
            height: 4px;
            background: #162e2d;
            border: none;
            border-radius: 999px;
            outline: none;
            flex: 0 0 auto;
            margin: 5px 0;
        }
        .h3u-row > .h3u-range {
            flex: 1 1 56px;
            margin: 0;
        }
        .h3u-range::-webkit-slider-thumb {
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
        .h3u-range-end::-webkit-slider-thumb {
            background: #ffffff;
            border: 2.5px solid #e06c75;
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
        }

        /* 胶囊（参考图 Popular Search 镂空胶囊 & 状态胶囊） */
        .h3u-pill {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 4px 11px;
            border-radius: 999px;
            font-size: 11px;
            font-weight: 500;
            background: transparent;
            border: 1px solid #1d3837;
            color: #93b7b4;
            white-space: nowrap;
            min-width: 0;
            max-width: 100%;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .h3u-pill-ok {
            background: rgba(56, 201, 184, 0.14);
            border-color: rgba(56, 201, 184, 0.42);
            color: #62e3d4;
            font-weight: 500;
        }
        .h3u-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #38c9b8;
        }
        .h3u-dot-rec {
            background: #e06c75;
        }

        /* 按钮（参考图 Add to Cart 深松绿次键 & 柔和丝绒青绿主操作键，文字不刺眼） */
        .h3u-btn {
            background: #0e2524;
            border: 1px solid #1a3a39;
            color: #6ad8ca;
            border-radius: 12px;
            padding: 9px 14px;
            font-size: 12px;
            font-weight: 500;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            transition: all 0.15s ease;
        }
        .h3u-btn:hover { background: #143332; border-color: #38c9b8; color: #e8faf8; }
        .h3u-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .h3u-btn-primary {
            background: #1f8f83;
            border-color: #2aa396;
            color: #effaf8;
            font-weight: 600;
            box-shadow: none;
        }
        .h3u-btn-primary:hover {
            background: #27a699;
            border-color: #3cc2b4;
            color: #ffffff;
        }
        .h3u-btn-danger {
            background: #1f1417;
            border-color: rgba(224, 108, 117, 0.36);
            color: #e68c94;
            font-weight: 500;
        }
        .h3u-btn-danger:hover {
            background: #b83d4a;
            border-color: #d95563;
            color: #ffffff;
        }
        /* 小快捷标签键（参考图 Popular Search 镂空胶囊样式） */
        .h3u-btn-sm {
            padding: 4px 11px;
            font-size: 11px;
            border-radius: 999px;
            white-space: nowrap;
            flex-shrink: 0;
        }

        /* 折叠高级设置（深松绿圆角条） */
        .h3u-details {
            background: #0b1c1c;
            border: 1px solid #152e2d;
            border-radius: 13px;
            padding: 11px 14px;
        }
        .h3u-details summary {
            cursor: pointer;
            font-size: 12px;
            font-weight: 500;
            color: #8eb3b0;
            user-select: none;
            list-style: none;
        }
        .h3u-details summary::-webkit-details-marker { display: none; }
        .h3u-details summary::before { content: "▸ "; color: #38c9b8; }
        .h3u-details[open] summary::before { content: "▾ "; }
        .h3u-details-body { margin-top: 13px; display: flex; flex-direction: column; gap: 12px; }

        /* 上传区与列表项（参考图 Paypal / 01 Introducing to The Class 圆角深松绿条） */
        .h3u-zone {
            background: transparent;
            border: none;
            border-radius: 14px;
            padding: 0;
            transition: all 0.16s;
        }
        .h3u-zone.dragover {
            background: rgba(56, 201, 184, 0.08);
        }
        .h3u-dropbar {
            border: 1px solid #173433;
            background: #0e2423;
            border-radius: 14px;
            padding: 13px 15px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            transition: all 0.15s;
        }
        .h3u-dropbar:hover {
            border-color: #38c9b8;
            background: #132f2e;
        }
        .h3u-card {
            background: #0e2423;
            border: 1px solid #163332;
            border-radius: 14px;
            padding: 10px 12px;
        }
        .h3u-card.active {
            border-color: #38c9b8;
            background: #122e2d;
        }
        .h3u-thumb-wrap {
            position: relative;
            width: 100%;
            height: 70px;
            border-radius: 10px;
            overflow: hidden;
            background: #040909;
            margin-bottom: 6px;
        }
        .h3u-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
        .h3u-float-tag {
            position: absolute;
            top: 5px;
            left: 5px;
            background: rgba(5, 12, 12, 0.85);
            border: 1px solid rgba(56, 201, 184, 0.28);
            color: #d7f2ef;
            font-size: 10px;
            font-weight: 600;
            padding: 1px 7px;
            border-radius: 999px;
        }
        .h3u-float-del {
            position: absolute;
            top: 5px;
            right: 5px;
            width: 18px;
            height: 18px;
            border-radius: 50%;
            border: none;
            background: rgba(10, 20, 20, 0.86);
            color: #e68c94;
            font-size: 12px;
            line-height: 18px;
            cursor: pointer;
            padding: 0;
        }
        .h3u-float-del:hover { background: #b83d4a; color: #ffffff; }
        .h3u-float-play {
            position: absolute;
            bottom: 6px;
            right: 6px;
            width: 26px;
            height: 26px;
            border: 1px solid rgba(56, 201, 184, 0.65);
            background: rgba(6, 18, 18, 0.82);
            backdrop-filter: blur(4px);
            color: #62e3d4;
            font-size: 11px;
            line-height: 24px;
            text-align: center;
            padding: 0 0 0 2px;
            border-radius: 50%;
            cursor: pointer;
            transition: all 0.15s;
        }
        .h3u-float-play:hover {
            background: #239e90;
            border-color: #4ce0d2;
            color: #ffffff;
            transform: scale(1.06);
        }
        .h3u-check-dot {
            width: 18px;
            height: 18px;
            border-radius: 50%;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 10px;
            font-weight: 700;
            border: 1.5px solid #2b4f4d;
            color: transparent;
            flex-shrink: 0;
            transition: all 0.15s;
        }
        .h3u-check-dot.active {
            background: rgba(56, 201, 184, 0.18);
            border-color: #38c9b8;
            color: #4ce0d2;
        }
        /* 全屏暗影观片弹窗 */
        .h3u-modal-mask {
            position: fixed;
            inset: 0;
            z-index: 99999;
            background: rgba(3, 7, 7, 0.88);
            backdrop-filter: blur(10px);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
        }
        .h3u-modal-box {
            background: #0a1818;
            border: 1px solid #1b3b3a;
            border-radius: 18px;
            width: min(880px, 92vw);
            max-height: 90vh;
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            box-shadow: 0 24px 64px rgba(0, 0, 0, 0.78);
            color: #ebf5f4;
            font-family: "Inter", "Microsoft YaHei", "PingFang SC", sans-serif;
        }
        .h3u-modal-video {
            width: 100%;
            max-height: 70vh;
            border-radius: 12px;
            background: #030707;
            outline: none;
        }
        .h3u-wave {
            width: 100%;
            height: 46px;
            border-radius: 10px;
            background: #071313;
            border: 1px solid #152e2d;
            display: block;
            margin: 4px 0;
        }

        /* 监看器（参考图左下视频播放器卡片） */
        .h3u-monitor {
            position: relative;
            width: 100%;
            min-height: 210px;
            background: linear-gradient(160deg, #0d2322 0%, #050c0c 100%);
            border: 1px solid #173433;
            border-radius: 15px;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .h3u-monitor-img { max-width: 100%; max-height: 230px; object-fit: contain; display: block; }
        .h3u-hud-tl, .h3u-hud-tr {
            position: absolute;
            top: 9px;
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
        .h3u-hud-tl { left: 9px; max-width: 40%; color: #ebf5f4; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
        .h3u-hud-tr { right: 9px; max-width: 55%; color: #8bb2ae; font-variant-numeric: tabular-nums; }
        .h3u-prog {
            width: 100%;
            height: 4px;
            background: #142b2a;
            border: none;
            border-radius: 999px;
            overflow: hidden;
        }
        .h3u-prog-fill {
            height: 100%;
            width: 0%;
            background: #38c9b8;
            border-radius: 999px;
            transition: width 0.25s;
        }

        .h3u-filmstrip { display: flex; gap: 9px; overflow-x: auto; padding: 3px 1px 5px 1px; }
        .h3u-film-card { min-width: 142px; max-width: 142px; flex-shrink: 0; cursor: pointer; }
        .h3u-empty {
            text-align: center;
            padding: 13px 10px;
            color: #709390;
            font-size: 11px;
            border: 1px dashed #1a3635;
            border-radius: 12px;
            width: 100%;
        }

        /* 折叠分类文件夹 LoRA / 模型选择器 */
        .h3u-fp-trigger {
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
            padding: 9px 12px;
            font-size: 12px;
            line-height: 1.45;
            font-family: inherit;
            cursor: pointer;
            outline: none;
            text-align: left;
            overflow: hidden;
            transition: border-color 0.15s ease, background 0.15s ease;
        }
        .h3u-row > .h3u-fp-trigger {
            width: auto;
            flex: 1 1 130px;
            min-width: 96px;
        }
        .h3u-fp-trigger:hover, .h3u-fp-trigger.is-open { background: #0d2120; border-color: #38c9b8; }
        .h3u-fp-text { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .h3u-fp-caret { flex-shrink: 0; color: #7ca09d; font-size: 10px; transition: transform 0.15s ease; }
        .h3u-fp-trigger.is-open .h3u-fp-caret { transform: rotate(180deg); color: #38c9b8; }
        .h3u-fp-menu {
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
        .h3u-fp-menu * { box-sizing: border-box; }
        .h3u-fp-search {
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
        .h3u-fp-search:focus { border-color: #38c9b8; background: #0e2423; }
        .h3u-fp-search::placeholder { color: #678a87; }
        .h3u-fp-list { max-height: 320px; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 3px; padding-right: 2px; }
        .h3u-fp-list::-webkit-scrollbar { width: 5px; }
        .h3u-fp-list::-webkit-scrollbar-thumb { background: rgba(72, 212, 196, 0.28); border-radius: 999px; }
        .h3u-fp-folder {
            display: flex; align-items: center; gap: 7px; padding: 7px 9px; border-radius: 9px;
            background: #0b1d1c; border: 1px solid #142f2e; color: #d6f0ee; font-size: 12px; font-weight: 600;
            cursor: pointer; transition: background 0.12s ease, border-color 0.12s ease;
        }
        .h3u-fp-folder:hover { background: #112b2a; border-color: #255754; }
        .h3u-fp-folder.is-open { background: #102a29; border-color: rgba(56, 201, 184, 0.36); color: #62e3d4; }
        .h3u-fp-arrow { width: 12px; font-size: 10px; color: #38c9b8; text-align: center; flex-shrink: 0; }
        .h3u-fp-fname { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .h3u-fp-count { font-size: 10.5px; font-weight: 600; color: #7ca09d; background: rgba(5, 14, 14, 0.55); border: 1px solid #183635; border-radius: 999px; padding: 1px 7px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
        .h3u-fp-children { display: flex; flex-direction: column; gap: 2px; margin: 2px 0 4px 12px; padding-left: 8px; border-left: 1px solid rgba(56, 201, 184, 0.22); }
        .h3u-fp-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 9px; border-radius: 8px; font-size: 12px; color: #cde3e1; cursor: pointer; }
        .h3u-fp-item:hover { background: #133130; color: #ffffff; }
        .h3u-fp-item.is-selected { background: rgba(31, 143, 131, 0.24); border: 1px solid rgba(56, 201, 184, 0.42); color: #62e3d4; font-weight: 600; }
        .h3u-fp-item-name { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `;
    document.head.appendChild(style);
}

function applyUnifiedNodeTheme(node) {
    node.color = UNIFIED_HEADER_COLOR;
    node.bgcolor = UNIFIED_BODY_COLOR;
}

function findWidget(node, name) {
    return (node.widgets || []).find((w) => w.name === name);
}

function hideAllNativeWidgets(node, exceptDomName) {
    for (const w of node.widgets || []) {
        if (w.name === exceptDomName) continue;
        w._h3OrigType = w._h3OrigType || w.type;
        w.type = "hidden";
        w.hidden = true;
        w.computeSize = () => [0, -4];
        w.draw = () => {};
    }
}

/**
 * 自动贴合内容高度：按实际子元素高度精确测量（不受父容器拉伸影响），
 * 彻底消除节点底部多余空白与内部滚动条，增删素材或折叠高级选项时节点同步紧凑伸缩。
 */
function mountAutoFitDomWidget(node, domName, root, minWidth = 440, minHeight = 160) {
    let currentH = minHeight;
    const domWidget = node.addDOMWidget(domName, "div", root, {
        serialize: false,
        getMinHeight: () => currentH,
        getHeight: () => currentH,
    });
    hideAllNativeWidgets(node, domName);

    const measureExactContentHeight = () => {
        const children = Array.from(root.children).filter((el) => el.style.display !== "none" && el.offsetHeight > 0);
        if (!children.length) return minHeight;
        let sum = 48; // padding-top(18) + padding-bottom(20) + 10px 抗缩放防裁切安全缓冲
        for (let i = 0; i < children.length; i++) {
            sum += Math.ceil(children[i].offsetHeight) + 1;
            if (i > 0) sum += 24; // .h3u-root flex gap(24)
        }
        return Math.max(80, Math.ceil(sum));
    };

    const getTopOffset = () => {
        const slotRows = Math.max(node.inputs?.length || 0, node.outputs?.length || 0);
        if (typeof domWidget.last_y === "number" && domWidget.last_y > 16) {
            return domWidget.last_y;
        }
        return Math.max(36, slotRows * 20 + 24);
    };

    // 关键修复：computeSize 必须返回固定最小宽度（而非 this.size[0]），否则节点拉宽后将永远拉不回去；
    // 同时新建节点首次挂载时自动展开到设计宽度 minWidth，避免初始过窄把按钮挤出卡片。
    const shrinkMinW = Math.min(minWidth, 360);
    if (!node._h3WidthInit) {
        node._h3WidthInit = true;
        if (Math.ceil(node.size?.[0] || 0) < minWidth) {
            node.size = [minWidth, Math.ceil(node.size?.[1] || minHeight + 60)];
        }
    }
    domWidget.computeSize = () => [shrinkMinW, currentH + 8];
    node.computeSize = function () {
        const h = Math.ceil(getTopOffset() + currentH + 18);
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
        const targetH = Math.ceil(topY + measured + 18);
        const curW = Math.ceil(node.size?.[0] || minWidth);
        const targetW = Math.max(shrinkMinW, curW);

        if (Math.abs(measured - currentH) > 1 || Math.abs((node.size?.[1] || 0) - targetH) > 2) {
            currentH = measured;
            domWidget.computedHeight = measured + 8;
            root.style.height = "auto";
            node.size[0] = targetW;
            node.size[1] = targetH;
            node.setSize([targetW, targetH]);
            node.setDirtyCanvas(true, true);
        }
    };

    const scheduleFit = () => {
        requestAnimationFrame(() => {
            resizeToFit();
            setTimeout(resizeToFit, 80);
        });
    };

    if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => resizeToFit());
        // 监听每个直接子区块（避免监听 root 自身引发父容器拉伸回环）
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
            if (origRemoved) origRemoved.apply(this, arguments);
        };
    }

    node._h3AutoFit = scheduleFit;
    scheduleFit();
    return { domWidget, scheduleFit };
}

function chainMethod(proto, methodName, fn) {
    const orig = proto[methodName];
    proto[methodName] = function () {
        const res = orig ? orig.apply(this, arguments) : undefined;
        fn.apply(this, arguments);
        return res;
    };
}

let cachedAssets = null;
async function fetchAssets() {
    if (cachedAssets) return cachedAssets;
    try {
        const res = await api.fetchApi("/h3_omni/assets");
        if (res.ok) {
            cachedAssets = await res.json();
            return cachedAssets;
        }
    } catch (err) {
        console.warn("[海螺H3导演台] 读取资源列表失败:", err);
    }
    return {
        assets: { loras: [], diffusion_models: [], text_encoders: [], vaes: [] },
        gpu: { available: false, device_name: "自动检测", vram_gb: 16 },
        categories: {},
        vlm_presets: FALLBACK_VLM_PRESETS,
    };
}

function drawProWaveform(canvas, peaks, duration, startSec, endSec) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#061010";
    ctx.fillRect(0, 0, w, h);

    const dur = Math.max(0.1, duration || 1);
    const x1 = Math.max(0, Math.min(w, (startSec / dur) * w));
    const x2 = Math.max(x1, Math.min(w, ((endSec > startSec ? endSec : dur) / dur) * w));

    ctx.fillStyle = "rgba(53, 211, 196, 0.15)";
    ctx.fillRect(x1, 0, x2 - x1, h);

    const list = peaks && peaks.length ? peaks : new Array(72).fill(0.26);
    const barW = w / list.length;

    for (let i = 0; i < list.length; i++) {
        const x = i * barW;
        const barH = Math.max(3, list[i] * (h - 10));
        ctx.fillStyle = x >= x1 && x <= x2 ? "#35d3c4" : "rgba(127, 163, 161, 0.28)";
        ctx.fillRect(x + 0.5, (h - barH) / 2, Math.max(1.5, barW - 1.5), barH);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x1, 0, 2, h);
    ctx.fillStyle = "#f06b78";
    ctx.fillRect(Math.max(0, x2 - 2), 0, 2, h);
}

/* 通用双向绑定 UI 构造器 */
function mkToggle(label, widget, onChange) {
    const lbl = document.createElement("label");
    lbl.className = "h3u-toggle";
    const text = document.createElement("span");
    text.textContent = label;
    const inp = document.createElement("input");
    inp.type = "checkbox";
    inp.checked = Boolean(widget?.value);
    const sw = document.createElement("span");
    sw.className = "h3u-switch";
    inp.onchange = () => {
        if (widget) widget.value = inp.checked;
        if (onChange) onChange(inp.checked);
    };
    lbl.append(text, inp, sw);
    return {
        el: lbl,
        sync: () => {
            inp.checked = Boolean(widget?.value);
        },
    };
}

function mkSelect(label, widget, optionsOverride, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "h3u-field";
    if (label) {
        const l = document.createElement("span");
        l.className = "h3u-label";
        l.textContent = label;
        wrap.appendChild(l);
    }
    const sel = document.createElement("select");
    sel.className = "h3u-select";

    const fillOpts = (opts) => {
        const list = opts || widget?.options?.values || [];
        sel.innerHTML = "";
        list.forEach((v) => {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = v;
            sel.appendChild(o);
        });
        if (widget && widget.value !== undefined) sel.value = String(widget.value);
    };
    fillOpts(optionsOverride);

    sel.onchange = () => {
        if (widget) widget.value = sel.value;
        if (onChange) onChange(sel.value);
    };
    wrap.appendChild(sel);
    return {
        el: wrap,
        select: sel,
        setOptions: fillOpts,
        sync: () => {
            if (widget && widget.value !== undefined) sel.value = String(widget.value);
        },
    };
}

function mkSlider(label, widget, min, max, step, unit, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "h3u-field";
    const top = document.createElement("div");
    top.className = "h3u-between";
    const l = document.createElement("span");
    l.className = "h3u-label";
    l.style.marginBottom = "0";
    l.textContent = label;
    const valSpan = document.createElement("span");
    valSpan.className = "h3u-mono";
    top.append(l, valSpan);

    const rng = document.createElement("input");
    rng.type = "range";
    rng.className = "h3u-range";
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);

    const fmt = (v) => {
        const num = Number(v);
        const s = Number.isInteger(step) ? String(Math.round(num)) : num.toFixed(step < 0.1 ? 2 : 1);
        return unit ? `${s}${unit}` : s;
    };

    const sync = () => {
        const raw = Number(widget?.value);
        const safe = Number.isFinite(raw) ? raw : min;
        rng.value = String(safe);
        valSpan.textContent = fmt(safe);
    };
    sync();

    rng.oninput = () => {
        const v = Number.isInteger(step) ? parseInt(rng.value, 10) : parseFloat(rng.value);
        valSpan.textContent = fmt(v);
        if (widget) widget.value = v;
        if (onChange) onChange(v);
    };
    wrap.append(top, rng);
    return { el: wrap, sync };
}

function mkSegmented(label, widget, shortMap, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "h3u-field";
    if (label) {
        const l = document.createElement("span");
        l.className = "h3u-label";
        l.textContent = label;
        wrap.appendChild(l);
    }
    const bar = document.createElement("div");
    bar.className = "h3u-seg";
    const opts = widget?.options?.values || [];
    const btns = [];

    const sync = () => {
        const cur = String(widget?.value ?? opts[0] ?? "");
        btns.forEach(({ btn, val }) => btn.classList.toggle("active", val === cur));
    };

    opts.forEach((val) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "h3u-seg-btn";
        btn.textContent = (shortMap && shortMap[val]) || val;
        btn.title = val;
        btn.onclick = () => {
            if (widget) widget.value = val;
            sync();
            if (onChange) onChange(val);
        };
        btns.push({ btn, val });
        bar.appendChild(btn);
    });
    sync();
    wrap.appendChild(bar);
    return { el: wrap, sync };
}

let activeH3FolderMenu = null;
function closeActiveH3FolderMenu() {
    if (!activeH3FolderMenu) return;
    try { activeH3FolderMenu.cleanup(); } catch {}
    activeH3FolderMenu = null;
}

const H3_PINNED_SPECIAL = new Set(["自动匹配", "自动", "无", "None", "none", "关闭", "默认"]);

function mkFolderLoraPicker(options, currentVal, onChange, placeholder = "🔍 搜索模型、LoRA 或文件夹...") {
    let curOpts = Array.isArray(options) ? [...options] : [];
    let val = String(currentVal || "");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "h3u-fp-trigger";
    const txt = document.createElement("span");
    txt.className = "h3u-fp-text";
    const caret = document.createElement("span");
    caret.className = "h3u-fp-caret";
    caret.textContent = "▾";
    btn.append(txt, caret);

    const setLbl = (v) => {
        val = String(v || "");
        const parts = val.split(/[\\/]+/).filter(Boolean);
        txt.textContent = parts.length ? parts[parts.length - 1] : val || "请选择";
        btn.title = val || "点击按分类文件夹搜索与选择";
    };
    setLbl(val);
    btn._setOptions = (nextOpts) => {
        curOpts = Array.isArray(nextOpts) ? [...nextOpts] : [];
    };
    btn._setValue = setLbl;

    const buildTree = (list) => {
        const root = { name: "", fullKey: "", dirs: new Map(), files: [], count: 0 };
        for (const raw of list) {
            const full = String(raw || "");
            if (!full) continue;
            const parts = full.split(/[\\/]+/).filter(Boolean);
            if (parts.length <= 1) {
                root.files.push({ label: full, fullPath: full });
                root.count += 1;
                continue;
            }
            let cur = root;
            let acc = "";
            for (let i = 0; i < parts.length - 1; i++) {
                const seg = parts[i];
                acc = acc ? `${acc}/${seg}` : seg;
                if (!cur.dirs.has(seg)) cur.dirs.set(seg, { name: seg, fullKey: acc, dirs: new Map(), files: [], count: 0 });
                cur = cur.dirs.get(seg);
                cur.count += 1;
            }
            cur.files.push({ label: parts[parts.length - 1], fullPath: full });
            root.count += 1;
        }
        return root;
    };
    const hasVal = (nd, target) =>
        nd.files.some((f) => f.fullPath === target) || Array.from(nd.dirs.values()).some((d) => hasVal(d, target));

    btn.onclick = (ev) => {
        ev.stopPropagation();
        if (activeH3FolderMenu && activeH3FolderMenu.trigger === btn) {
            closeActiveH3FolderMenu();
            return;
        }
        closeActiveH3FolderMenu();

        const menu = document.createElement("div");
        menu.className = "h3u-fp-menu";
        ["pointerdown", "mousedown", "click", "wheel"].forEach((t) => menu.addEventListener(t, (e) => e.stopPropagation()));
        const search = document.createElement("input");
        search.type = "text";
        search.className = "h3u-fp-search";
        search.placeholder = placeholder;
        search.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "Escape") closeActiveH3FolderMenu();
        });
        const listEl = document.createElement("div");
        listEl.className = "h3u-fp-list";
        menu.append(search, listEl);

        const allOpts = [...curOpts];
        if (val && !allOpts.includes(val)) allOpts.unshift(val);
        const pinnedTop = [];
        const treeInput = [];
        for (const o of allOpts) {
            const s = String(o || "");
            if (H3_PINNED_SPECIAL.has(s) || s.startsWith("自动") || s.startsWith("(请将")) pinnedTop.push(s);
            else treeInput.push(s);
        }
        const tree = buildTree(treeInput);
        const expanded = new Set();

        const pick = (fullPath) => {
            setLbl(fullPath);
            closeActiveH3FolderMenu();
            if (onChange) onChange(fullPath);
        };
        const mkItem = (f, showFull) => {
            const r = document.createElement("div");
            r.className = f.fullPath === val ? "h3u-fp-item is-selected" : "h3u-fp-item";
            r.title = f.fullPath;
            const ns = document.createElement("span");
            ns.className = "h3u-fp-item-name";
            ns.textContent = showFull ? f.fullPath : f.label;
            r.appendChild(ns);
            if (f.fullPath === val) {
                const c = document.createElement("span");
                c.textContent = "✓";
                r.appendChild(c);
            }
            r.onclick = () => pick(f.fullPath);
            return r;
        };
        const renderFolder = (nd, container) => {
            const isOpen = expanded.has(nd.fullKey);
            const hd = document.createElement("div");
            hd.className = isOpen ? "h3u-fp-folder is-open" : "h3u-fp-folder";
            hd.innerHTML = `<span class="h3u-fp-arrow">${isOpen ? "▾" : "▸"}</span><span style="flex-shrink:0;">${isOpen ? "📂" : "📁"}</span>`;
            const fn = document.createElement("span");
            fn.className = "h3u-fp-fname";
            fn.textContent = nd.name;
            hd.appendChild(fn);
            if (hasVal(nd, val) && !isOpen) {
                const dot = document.createElement("span");
                dot.className = "h3u-dot";
                hd.appendChild(dot);
            }
            const cnt = document.createElement("span");
            cnt.className = "h3u-fp-count";
            cnt.textContent = String(nd.count);
            hd.appendChild(cnt);
            hd.onclick = () => {
                if (expanded.has(nd.fullKey)) expanded.delete(nd.fullKey);
                else expanded.add(nd.fullKey);
                render();
            };
            container.appendChild(hd);
            if (isOpen) {
                const ch = document.createElement("div");
                ch.className = "h3u-fp-children";
                Array.from(nd.dirs.values())
                    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
                    .forEach((sd) => renderFolder(sd, ch));
                [...nd.files]
                    .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"))
                    .forEach((f) => ch.appendChild(mkItem(f, false)));
                container.appendChild(ch);
            }
        };
        const render = () => {
            listEl.innerHTML = "";
            const q = search.value.trim().toLowerCase();
            if (q) {
                const matched = allOpts.filter((o) => String(o).toLowerCase().includes(q));
                if (!matched.length) {
                    listEl.innerHTML = `<div class="h3u-empty">未找到匹配项</div>`;
                    return;
                }
                matched.forEach((m) => {
                    const ps = String(m).split(/[\\/]+/).filter(Boolean);
                    listEl.appendChild(mkItem({ label: ps[ps.length - 1] || m, fullPath: m }, true));
                });
                return;
            }
            pinnedTop.forEach((sp) => listEl.appendChild(mkItem({ label: sp, fullPath: sp }, false)));
            const topDirs = Array.from(tree.dirs.values()).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
            if (!topDirs.length) {
                [...tree.files].sort((a, b) => a.label.localeCompare(b.label, "zh-CN")).forEach((f) => listEl.appendChild(mkItem(f, false)));
                return;
            }
            topDirs.forEach((d) => renderFolder(d, listEl));
            if (tree.files.length) {
                renderFolder({ name: "根目录", fullKey: "__root__", dirs: new Map(), files: tree.files, count: tree.files.length }, listEl);
            }
        };
        search.oninput = render;
        render();

        document.body.appendChild(menu);
        btn.classList.add("is-open");
        const rect = btn.getBoundingClientRect();
        const mw = Math.min(440, Math.max(290, rect.width));
        menu.style.width = `${mw}px`;
        let left = rect.left;
        if (left + mw > window.innerWidth - 12) left = Math.max(12, window.innerWidth - mw - 12);
        let top = rect.bottom + 6;
        if (top + Math.min(390, (menu.offsetHeight || 280) + 20) > window.innerHeight - 12) {
            top = Math.max(12, rect.top - Math.min(390, menu.offsetHeight || 280) - 6);
        }
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        setTimeout(() => search.focus(), 0);

        const onOut = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) closeActiveH3FolderMenu(); };
        const onEsc = (e) => { if (e.key === "Escape") closeActiveH3FolderMenu(); };
        window.addEventListener("pointerdown", onOut, true);
        window.addEventListener("keydown", onEsc, true);
        activeH3FolderMenu = {
            trigger: btn,
            cleanup: () => {
                btn.classList.remove("is-open");
                menu.remove();
                window.removeEventListener("pointerdown", onOut, true);
                window.removeEventListener("keydown", onEsc, true);
            },
        };
    };
    return btn;
}

function mkFolderSelectField(label, widget, onChange, placeholder = "🔍 搜索模型或文件夹...") {
    const wrap = document.createElement("div");
    wrap.className = "h3u-field";
    if (label) {
        const l = document.createElement("span");
        l.className = "h3u-label";
        l.textContent = label;
        wrap.appendChild(l);
    }
    const initOpts = widget?.options?.values || [];
    const btn = mkFolderLoraPicker(
        initOpts,
        widget?.value ?? initOpts[0] ?? "",
        (nextVal) => {
            if (widget) widget.value = nextVal;
            if (onChange) onChange(nextVal);
        },
        placeholder
    );
    btn.style.width = "100%";
    const sync = () => {
        const vals = widget?.options?.values || [];
        btn._setOptions(vals);
        btn._setValue(widget?.value ?? vals[0] ?? "");
    };
    sync();
    wrap.appendChild(btn);
    return { el: wrap, sync };
}

/* ============================================================================
 * 节点 ①：模型与 LoRA 管理器（全定制无割裂一体化面板）
 * ========================================================================== */
function attachModelLoraHub(node) {
    if (node._h3Mounted) return;
    node._h3Mounted = true;
    applyUnifiedNodeTheme(node);

    const domName = "h3_unified_model_hub";
    const wCat = findWidget(node, "任务分类");
    const wVram = findWidget(node, "显卡显存档位");
    const wSage = findWidget(node, "开启Sage加速");
    const wHybrid = findWidget(node, "融合层强度");
    const wLoraJson = findWidget(node, "lora_stack_json");
    const wPrimary = findWidget(node, "主干模型指定");
    const wOverlay = findWidget(node, "参考融合层指定");
    const wClip = findWidget(node, "文本编码器指定");
    const wVVae = findWidget(node, "视频VAE指定");
    const wAVae = findWidget(node, "音频VAE指定");
    const wTea = findWidget(node, "TeaCache加速");
    const wEngine = findWidget(node, "推理引擎");
    const wBackbone = findWidget(node, "底座模式");
    const wTelaQuant = findWidget(node, "Tela加速档位");

    const root = document.createElement("div");
    root.className = "h3u-root";

    // 顶部翡翠渐变 Hero 硬件卡 + 添加 LoRA（参考图 Continue Your Lessons 卡片）
    const topBar = document.createElement("div");
    topBar.className = "h3u-hero";
    const gpuPill = document.createElement("span");
    gpuPill.className = "h3u-pill h3u-pill-ok";
    gpuPill.style.background = "rgba(5, 14, 14, 0.45)";
    gpuPill.innerHTML = `<span class="h3u-dot"></span>检测显卡中...`;
    const addLoraBtn = document.createElement("button");
    addLoraBtn.className = "h3u-btn h3u-btn-primary h3u-btn-sm";
    addLoraBtn.textContent = "＋ 添加 LoRA";
    topBar.append(gpuPill, addLoraBtn);

    // 核心配置盒子
    const coreBox = document.createElement("div");
    coreBox.className = "h3u-box";
    let categoriesMeta = {};
    const routeHint = document.createElement("div");
    routeHint.className = "h3u-desc";

    const updateRouteHint = () => {
        const cur = wCat?.value || "全能参考";
        const bb = String(wBackbone?.value || "纯 Ref2VA (多图/视频参考最准)");
        const isFlOnly = cur.includes("首尾帧");
        const isPureRef = bb.includes("纯 Ref2VA");
        if (backboneSeg) backboneSeg.el.style.display = isFlOnly ? "none" : "flex";
        if (hybridSld) hybridSld.el.style.opacity = isFlOnly || isPureRef ? "0.45" : "1";
        const info = categoriesMeta[cur];
        const bbTag = isFlOnly ? "纯 FL2VA" : isPureRef ? "纯 Ref2VA（单模型最快·参考最准）" : "FL2VA+Ref2VA 融合";
        routeHint.innerHTML = info
            ? `<strong style="color:#f3f4f6;">自动切模「${cur} · ${bbTag}」：</strong>${info.description}`
            : `<strong style="color:#f3f4f6;">自动切模「${cur} · ${bbTag}」：</strong>自动切换适配底模与融合方案。`;
        if (node._h3AutoFit) node._h3AutoFit();
    };

    const catSeg = mkSegmented("任务分类（点击自动切换适配模型）", wCat, { "MV 音乐视频": "MV" }, updateRouteHint);
    const backboneSeg = mkSegmented(
        "底模选择（全能参考 / 复刻 / 换人推荐纯 Ref2VA）",
        wBackbone,
        {
            "纯 Ref2VA (多图/视频参考最准)": "纯 Ref2VA (参考最准)",
            "FL2VA + Ref2VA 融合 (画质/LoRA)": "FL2VA+Ref2VA 融合",
        },
        updateRouteHint
    );
    const vramSel = mkSelect("显卡显存档位（通用自适应）", wVram);

    let telaInfo = { available: false, status_text: "检测 Tela 环境中..." };
    const engineHint = document.createElement("div");
    engineHint.className = "h3u-desc";

    const teaSel = mkSelect("TeaCache 原生加速（0 依赖 · 保护首尾步与实时预览）", wTea, [
        "关闭 (原生全步最高画质)",
        "均衡提速 · 保守 (提速约35% · 几乎无损)",
        "高速提速 · 激进 (提速约50% · 试片/文戏)",
    ]);
    const telaQuantSel = mkSelect("Tela 极速加速档位（全显卡自动适配 FP8/INT8 与参考视频加速）", wTelaQuant, [
        "均衡极速 (自动FP8注意力 + 频域加速 · 推荐)",
        "极限极速 W4A4 (12G/16G常驻显存免换页 · 首次校准约2分钟)",
        "关闭加速 (原生INT8全精度)",
    ]);

    const updateEngineHint = () => {
        const curEng = String(wEngine?.value || "ComfyUI 原生 + TeaCache (默认·全功能)");
        const isTela = curEng.includes("Tela");
        telaQuantSel.el.style.display = isTela ? "flex" : "none";
        if (!isTela) {
            teaSel.el.style.opacity = "1";
            engineHint.innerHTML = `<span style="color:#4ce0d2;">● 当前：ComfyUI 原生引擎</span> · 完整支持实时预览、秒停换需求、3D 防偏色与 TeaCache 提速。`;
        } else if (telaInfo.available) {
            teaSel.el.style.opacity = "0.85";
            const modeTag = telaInfo.mode_label ? `（${telaInfo.mode_label}）` : "";
            engineHint.innerHTML = `<span style="color:#4ce0d2;">● Tela C++ 极速引擎已就绪${modeTag}</span> · 免加载 PyTorch 底模直接极速出片，遇异常自动无感回退原生。`;
        } else {
            teaSel.el.style.opacity = "1";
            engineHint.innerHTML = `<span style="color:#f5c26b;">○ 未检测到本地 Tela 引擎</span> · 运行时自动无感回退原生引擎 · <a href="https://github.com/sfumato-ai/tela/releases" target="_blank" rel="noopener noreferrer" style="color:#4ce0d2;text-decoration:underline;">下载指引 ↗</a>`;
        }
        if (node._h3AutoFit) node._h3AutoFit();
    };

    const engineSeg = mkSegmented(
        "推理引擎切换（原生 / Tela 自由切换）",
        wEngine,
        {
            "ComfyUI 原生 + TeaCache (默认·全功能)": "原生 + TeaCache",
            "Tela C++ 极速引擎 (未安装自动回退原生)": "Tela 极速引擎",
        },
        updateEngineHint
    );

    const optRow = document.createElement("div");
    optRow.className = "h3u-grid2";
    const sageTgl = mkToggle("Sage 2× 加速", wSage);
    const hybridSld = mkSlider("融合层强度", wHybrid, 0, 1.5, 0.05, "");
    optRow.append(sageTgl.el, hybridSld.el);

    coreBox.append(catSeg.el, backboneSeg.el, routeHint, vramSel.el, engineSeg.el, engineHint, telaQuantSel.el, teaSel.el, optRow);

    // LoRA 快捷管理区
    const loraBox = document.createElement("div");
    loraBox.className = "h3u-box";
    const loraHead = document.createElement("div");
    loraHead.className = "h3u-between";
    const loraTitle = document.createElement("span");
    loraTitle.className = "h3u-label";
    loraTitle.style.marginBottom = "0";
    loraTitle.textContent = "LoRA 快捷管理栈（随时增删 · 自动按模式校验）";
    const addLoraInlineBtn = document.createElement("button");
    addLoraInlineBtn.type = "button";
    addLoraInlineBtn.className = "h3u-btn h3u-btn-primary h3u-btn-sm";
    addLoraInlineBtn.textContent = "＋ 添加 LoRA";
    loraHead.append(loraTitle, addLoraInlineBtn);
    const loraList = document.createElement("div");
    loraList.style.display = "flex";
    loraList.style.flexDirection = "column";
    loraList.style.gap = "10px";
    loraBox.append(loraHead, loraList);

    // 高级手动指定模型（默认折叠）
    const adv = document.createElement("details");
    adv.className = "h3u-details";
    const advSum = document.createElement("summary");
    advSum.textContent = "高级设置：手动指定本地模型文件（默认全自动匹配）";
    const advBody = document.createElement("div");
    advBody.className = "h3u-details-body";
    const sPrimary = mkFolderSelectField("主干扩散模型", wPrimary, null, "🔍 搜索扩散模型或文件夹...");
    const sOverlay = mkFolderSelectField("参考融合层权重", wOverlay, null, "🔍 搜索参考模型或文件夹...");
    const sClip = mkFolderSelectField("文本编码器 (Qwen3-VL)", wClip, null, "🔍 搜索文本编码器或文件夹...");
    const sVVae = mkFolderSelectField("视频 VAE", wVVae, null, "🔍 搜索视频 VAE 或文件夹...");
    const sAVae = mkFolderSelectField("音频 VAE", wAVae, null, "🔍 搜索音频 VAE 或文件夹...");
    advBody.append(sPrimary.el, sOverlay.el, sClip.el, sVVae.el, sAVae.el);
    adv.append(advSum, advBody);

    root.append(topBar, coreBox, loraBox, adv);

    let availableLoras = [];
    const readStack = () => {
        try {
            const arr = JSON.parse(wLoraJson?.value || "[]");
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    };
    const writeStack = (arr) => {
        if (wLoraJson) wLoraJson.value = JSON.stringify(arr);
        renderLoras();
        if (node._h3AutoFit) node._h3AutoFit();
    };

    const renderLoras = () => {
        loraList.innerHTML = "";
        const stack = readStack();
        if (!stack.length) {
            const em = document.createElement("div");
            em.className = "h3u-empty";
            em.textContent = "未挂载 LoRA · 点击右上角「＋ 添加 LoRA」随时添加";
            loraList.appendChild(em);
            return;
        }
        stack.forEach((item, idx) => {
            const row = document.createElement("div");
            row.className = "h3u-card h3u-row";

            const tgl = document.createElement("label");
            tgl.className = "h3u-toggle";
            const inp = document.createElement("input");
            inp.type = "checkbox";
            inp.checked = item.enabled !== false;
            const sw = document.createElement("span");
            sw.className = "h3u-switch";
            inp.onchange = () => {
                stack[idx].enabled = inp.checked;
                writeStack(stack);
            };
            tgl.append(inp, sw);

            const opts = availableLoras.length ? [...availableLoras] : ["(请将 LoRA 放入 models/loras)"];
            if (item.name && !opts.includes(item.name)) opts.unshift(item.name);
            const sel = mkFolderLoraPicker(opts, item.name || opts[0] || "", (nextVal) => {
                stack[idx].name = nextVal;
                writeStack(stack);
            });

            const curStr = Number(item.strength ?? 1.0);
            const rng = document.createElement("input");
            rng.type = "range";
            rng.className = "h3u-range";
            rng.min = "-1";
            rng.max = "2";
            rng.step = "0.05";
            rng.value = String(Math.max(-1, Math.min(2, curStr)));
            rng.style.maxWidth = "64px";

            const numInp = document.createElement("input");
            numInp.type = "number";
            numInp.className = "h3u-input h3u-num-inline";
            numInp.min = "-5";
            numInp.max = "5";
            numInp.step = "0.05";
            numInp.value = curStr.toFixed(2);
            numInp.title = "可直接输入任意权重数值，回车确认，或拖动左侧滑块调节";

            rng.oninput = () => {
                numInp.value = Number(rng.value).toFixed(2);
            };
            rng.onchange = () => {
                stack[idx].strength = parseFloat(rng.value);
                writeStack(stack);
            };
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
                if (wLoraJson) wLoraJson.value = JSON.stringify(stack);
            };
            numInp.onchange = commitNum;
            numInp.onkeydown = (e) => {
                if (e.key === "Enter") {
                    commitNum();
                    numInp.blur();
                }
            };

            const del = document.createElement("button");
            del.className = "h3u-btn h3u-btn-danger h3u-btn-sm";
            del.textContent = "移除";
            del.onclick = () => {
                stack.splice(idx, 1);
                writeStack(stack);
            };

            row.append(tgl, sel, rng, numInp, del);
            loraList.appendChild(row);
        });
    };

    const onAddLora = () => {
        const stack = readStack();
        stack.push({ name: availableLoras[0] || "", enabled: true, strength: 1.0 });
        writeStack(stack);
    };
    addLoraBtn.onclick = onAddLora;
    addLoraInlineBtn.onclick = onAddLora;

    node._h3SyncUi = () => {
        applyUnifiedNodeTheme(node);
        if (wTea && !wTea.value) wTea.value = "均衡提速 · 保守 (提速约35% · 几乎无损)";
        if (wEngine && !wEngine.value) wEngine.value = "ComfyUI 原生 + TeaCache (默认·全功能)";
        if (wBackbone && !wBackbone.value) wBackbone.value = "纯 Ref2VA (多图/视频参考最准)";
        if (wTelaQuant && !wTelaQuant.value) wTelaQuant.value = "均衡极速 (自动FP8注意力 + 频域加速 · 推荐)";
        catSeg.sync();
        backboneSeg.sync();
        vramSel.sync();
        engineSeg.sync();
        telaQuantSel.sync();
        teaSel.sync();
        sageTgl.sync();
        hybridSld.sync();
        sPrimary.sync();
        sOverlay.sync();
        sClip.sync();
        sVVae.sync();
        sAVae.sync();
        updateRouteHint();
        updateEngineHint();
        renderLoras();
    };

    adv.addEventListener("toggle", () => {
        if (node._h3AutoFit) node._h3AutoFit();
    });

    mountAutoFitDomWidget(node, domName, root, 445, 340);

    fetchAssets().then((data) => {
        availableLoras = data?.assets?.loras || [];
        categoriesMeta = data?.categories || {};
        telaInfo = data?.tela || { available: false };
        const gpu = data?.gpu || {};
        gpuPill.innerHTML = gpu.available
            ? `<span class="h3u-dot"></span>${gpu.device_name} · ${gpu.vram_gb}GB${gpu.is_blackwell ? " (Blackwell)" : ""}`
            : `<span class="h3u-dot"></span>通用显卡自适应`;
        node._h3SyncUi();
        if (node._h3AutoFit) node._h3AutoFit();
    });
}

/* ============================================================================
 * 节点 ②：全能媒体与参数工作台（左侧 0 接线 + 全定制参数 + 三大直传裁剪区）
 * ========================================================================== */
const coverProgressHandlers = new Map();

function attachMediaSpecStudio(node) {
    if (node._h3Mounted) return;
    node._h3Mounted = true;
    applyUnifiedNodeTheme(node);

    const domName = "h3_unified_media_studio";
    const wScene = findWidget(node, "剧情节奏");
    const wCreation = findWidget(node, "创作玩法");
    const wDur = findWidget(node, "生成秒数");
    const wTotalDur = findWidget(node, "目标总时长秒数");
    const wSyncAudio = findWidget(node, "时长跟随裁剪音频");
    const wAspect = findWidget(node, "画面比例");
    const wRes = findWidget(node, "清晰度档位");
    const wManifest = findWidget(node, "media_manifest_json");

    const root = document.createElement("div");
    root.className = "h3u-root";

    // 参数规格卡片
    const specBox = document.createElement("div");
    specBox.className = "h3u-box";

    const creationHint = document.createElement("div");
    creationHint.className = "h3u-desc";
    const updateCreationHint = () => {
        const cm = String(wCreation?.value || "自由全能导演");
        if (cm.includes("动作迁移")) {
            creationHint.innerHTML = `<strong style="color:#4ce0d2;">动作迁移：</strong>上传 <b>图1(你的角色)</b> + <b>视频1(动作/舞蹈/打斗视频)</b>，可选 <b>图2(新场景)</b>；只迁移动作与运镜，换角色和全新背景。`;
        } else if (cm.includes("人物替换")) {
            creationHint.innerHTML = `<strong style="color:#4ce0d2;">人物替换：</strong>上传 <b>图1(新角色)</b> + <b>视频1(被替换原视频)</b>，锁死原视频背景、光线、镜头、动作与原声，只无缝换人。`;
        } else if (cm.includes("物品替换")) {
            creationHint.innerHTML = `<strong style="color:#4ce0d2;">物品替换：</strong>上传 <b>图1(新产品图，可加图2侧面)</b> + <b>视频1(原手持产品视频)</b>，锁死原视频人物、表情、背景、光线与原声，只无缝替换手中/画面里的产品。`;
        } else {
            creationHint.innerHTML = `<strong style="color:#eef7f6;">自由全能导演：</strong>常规多图/音视频创作，支持文戏细腻对白、高速凌厉武戏、玄幻高燃特效与翻唱 MV。`;
        }
        if (node._h3AutoFit) node._h3AutoFit();
    };
    const creationSeg = mkSegmented(
        "创作玩法（自由创作 / 动作迁移 / 人物替换 / 物品替换）",
        wCreation,
        {
            "自由全能导演": "自由创作",
            "动作迁移 (换角色+新场景)": "动作迁移",
            "人物替换 (锁原视频只换人)": "人物替换",
            "物品替换 (锁人锁景只换产品)": "物品替换",
        },
        updateCreationHint
    );

    const sceneSeg = mkSegmented("剧情节奏档位（点击切换文戏 / 高速武戏 / 玄幻高燃特效）", wScene, {
        "文戏 · 细腻表演与对白": "文戏",
        "武戏 · 高速凌厉打斗": "高速武戏",
        "玄幻 · 高速高燃特效": "玄幻特效",
        "自动判断": "自动",
    });

    const row2 = document.createElement("div");
    row2.className = "h3u-grid2";
    const ratioHint = document.createElement("div");
    ratioHint.className = "h3u-desc";
    ratioHint.style.color = "#5eead4";
    ratioHint.style.display = "none";

    const updateRatioPreview = () => {
        const curAsp = String(wAspect?.value || "");
        const qStr = String(wRes?.value || "");
        const qLow = qStr.toLowerCase();
        const mpMatch = qLow.match(/(\d+(?:\.\d+)?)\s*mp/) || qLow.match(/^(\d+(?:\.\d+)?)$/);
        const mpVal = mpMatch
            ? Math.max(0.25, Math.min(2.5, parseFloat(mpMatch[1])))
            : qLow.includes("480")
              ? 0.4
              : qLow.includes("1080")
                ? 1.5
                : 1.0;
        const area = mpMatch
            ? mpVal * 1024 * 1024
            : qLow.includes("480")
              ? 832 * 480
              : qLow.includes("1080")
                ? 1536 * 864
                : 1280 * 736;

        const ratioMap = {
            "16:9 横屏": 16 / 9,
            "9:16 竖屏": 9 / 16,
            "3:4 竖屏": 3 / 4,
            "4:3 横屏": 4 / 3,
            "1:1 方形": 1.0,
            "2.35:1 电影宽银幕": 2.35,
        };

        let rw = 0;
        let rh = 0;
        let srcTag = "";
        if (curAsp.includes("跟随")) {
            try {
                const m = JSON.parse(wManifest?.value || "{}");
                if (m.videos && m.videos.length && m.videos[0].width > 0 && m.videos[0].height > 0) {
                    rw = Number(m.videos[0].width);
                    rh = Number(m.videos[0].height);
                    srcTag = "视频 1";
                } else if (m.images && m.images.length && m.images[0].width > 0 && m.images[0].height > 0) {
                    rw = Number(m.images[0].width);
                    rh = Number(m.images[0].height);
                    srcTag = "图 1";
                }
            } catch {}
        }

        ratioHint.style.display = "block";
        if (curAsp.includes("跟随")) {
            if (rw > 0 && rh > 0) {
                const r = Math.max(0.35, Math.min(2.85, rw / rh));
                const outW = Math.max(256, Math.round(Math.sqrt(area * r) / 32) * 32);
                const outH = Math.max(256, Math.round(Math.sqrt(area / r) / 32) * 32);
                ratioHint.textContent = `📐 已匹配 ${srcTag} (${rw}×${rh}) → 输出 ${outW}×${outH}（${mpVal.toFixed(2)} MP · 32px对齐）`;
            } else {
                const r = 16 / 9;
                const outW = Math.max(256, Math.round(Math.sqrt(area * r) / 32) * 32);
                const outH = Math.max(256, Math.round(Math.sqrt(area / r) / 32) * 32);
                ratioHint.textContent = `📐 上传视频/图后自动匹配原比例（当前默认 16:9 → ${outW}×${outH} · ${mpVal.toFixed(2)} MP）`;
            }
        } else {
            const r = ratioMap[curAsp] || 16 / 9;
            const outW = Math.max(256, Math.round(Math.sqrt(area * r) / 32) * 32);
            const outH = Math.max(256, Math.round(Math.sqrt(area / r) / 32) * 32);
            ratioHint.textContent = `📐 当前输出分辨率：${outW}×${outH}（${mpVal.toFixed(2)} MP · 32px对齐）`;
        }
        if (node._h3AutoFit) node._h3AutoFit();
    };

    const aspectSel = mkSelect("画面比例", wAspect, null, updateRatioPreview);
    const resSel = mkSelect("像素清晰度 (0.5~2.0 MP)", wRes, null, updateRatioPreview);
    row2.append(aspectSel.el, resSel.el);

    const durHeader = document.createElement("div");
    durHeader.className = "h3u-between";
    const gridPill = document.createElement("span");
    gridPill.className = "h3u-pill";
    const syncAudTgl = mkToggle("时长跟随视频/音频", wSyncAudio, () => updateGrid());
    durHeader.append(gridPill, syncAudTgl.el);

    const getFollowMediaDuration = () => {
        try {
            const m = JSON.parse(wManifest?.value || "{}");
            const auds = m.audios || [];
            const drv = auds.find((a) => a.drive_lock);
            if (drv) {
                const clipDur = Math.max(0, Number(drv.end || drv.duration || 0) - Number(drv.start || 0));
                if (clipDur > 0.5) return { dur: Math.round(clipDur * 10) / 10, label: "音频" };
            }
            const vids = m.videos || [];
            if (vids[0]) {
                const v0 = vids[0];
                const clipDur = Math.max(0, Number(v0.end || v0.duration || 0) - Number(v0.start || 0));
                if (clipDur > 0.5) return { dur: Math.round(clipDur * 10) / 10, label: "视频" };
            }
        } catch {}
        return { dur: 0, label: "" };
    };

    const alignFramesJs = (secVal) => {
        const raw = Math.max(22, Math.min(362, Math.round(secVal * 24)));
        const k = Math.max(1, Math.ceil((raw - 5) / 17));
        return Math.min(362, k * 17 + 5);
    };

    let followDurBtn = null;

    const updateGrid = () => {
        let sec = Math.max(2, Math.min(15, parseFloat(wDur?.value || 5)));
        const follow = getFollowMediaDuration();

        if (followDurBtn) {
            if (follow.dur > 0.5) {
                followDurBtn.textContent = `🎯 跟随${follow.label} ${follow.dur.toFixed(1)}s`;
                followDurBtn.disabled = false;
            } else {
                followDurBtn.textContent = "🎯 跟随参考时长";
                followDurBtn.disabled = true;
            }
        }

        let targetTotal = Math.max(0, parseFloat(wTotalDur?.value || 0));
        let followingTag = "";
        if (wSyncAudio?.value && follow.dur > 0.5) {
            targetTotal = follow.dur;
            // 仅在参考时长比「单段生成秒数」更短时收短单段，尊重用户设定的单段防爆显存上限
            if (follow.dur < sec) {
                sec = Math.max(2.0, follow.dur);
            }
            followingTag = ` · 跟随${follow.label}${follow.dur.toFixed(1)}s`;
        }

        const aligned = alignFramesJs(sec);
        const segSec = aligned / 24;

        if (targetTotal > segSec + 0.35) {
            const ovSec = 39 / 24;
            const netGain = Math.max(1.0, segSec - ovSec);
            const numSegs = Math.min(30, 1 + Math.ceil((targetTotal - segSec) / netGain));
            const prevTotal = segSec + (numSegs - 2) * netGain;
            const remNeeded = Math.max(0.5, targetTotal - prevTotal);
            const minLastFrames = alignFramesJs(Math.max(2.5, (39 + 17) / 24));
            const rawLastFrames = alignFramesJs(remNeeded + ovSec);
            const lastFrames = Math.max(minLastFrames, Math.min(aligned, rawLastFrames));
            const lastSec = lastFrames / 24;
            const estTotal = prevTotal + Math.max(0.5, lastSec - ovSec);
            const tailTag = lastFrames < aligned ? `（尾段 ${lastSec.toFixed(1)}s）` : "";
            gridPill.className = "h3u-pill h3u-pill-ok";
            gridPill.textContent = `⚡ 自动连拍 ${numSegs} 段${tailTag} · 约 ${estTotal.toFixed(1)}秒${followingTag}`;
        } else {
            gridPill.className = "h3u-pill";
            gridPill.textContent = `单段：${aligned}帧 (${segSec.toFixed(2)}秒)${followingTag}`;
        }
    };
    const durSld = mkSlider("单段生成秒数（H3单次上限15秒，5070Ti建议5~10秒）", wDur, 2.0, 15.0, 0.5, "秒", updateGrid);

    // 全自动连拍目标总时长：支持 1 秒精细滑块 + 手动任意输入精准秒数（如 16 或 16.1）
    const totalWrap = document.createElement("div");
    totalWrap.className = "h3u-field";
    const totalTop = document.createElement("div");
    totalTop.className = "h3u-between";
    const totalLbl = document.createElement("span");
    totalLbl.className = "h3u-label";
    totalLbl.style.marginBottom = "0";
    totalLbl.textContent = "全自动连拍目标总时长（0=单段，支持拖动或手输任意秒数）";
    const totalValBox = document.createElement("div");
    totalValBox.style.display = "inline-flex";
    totalValBox.style.alignItems = "center";
    totalValBox.style.gap = "4px";
    const totalNumInp = document.createElement("input");
    totalNumInp.type = "number";
    totalNumInp.className = "h3u-input h3u-num-inline";
    totalNumInp.style.width = "60px";
    totalNumInp.min = "0";
    totalNumInp.max = "300";
    totalNumInp.step = "0.5";
    const totalUnit = document.createElement("span");
    totalUnit.className = "h3u-mono";
    totalUnit.textContent = "秒";
    totalValBox.append(totalNumInp, totalUnit);
    totalTop.append(totalLbl, totalValBox);

    const totalRng = document.createElement("input");
    totalRng.type = "range";
    totalRng.className = "h3u-range";
    totalRng.min = "0";
    totalRng.max = "180";
    totalRng.step = "1";

    const syncTotalSld = () => {
        const raw = Number(wTotalDur?.value);
        const safe = Number.isFinite(raw) ? Math.max(0, Math.min(300, raw)) : 0;
        totalRng.value = String(Math.min(180, safe));
        totalNumInp.value = Number.isInteger(safe) ? String(safe) : safe.toFixed(1);
    };
    totalRng.oninput = () => {
        const v = parseFloat(totalRng.value) || 0;
        if (wTotalDur) {
            wTotalDur.value = v;
            wTotalDur.callback?.(v);
        }
        totalNumInp.value = String(Math.round(v));
        updateGrid();
        app.graph?.setDirtyCanvas?.(true, false);
    };
    totalNumInp.onchange = () => {
        const parsed = parseFloat(totalNumInp.value);
        const clamped = Number.isFinite(parsed) ? Math.round(Math.max(0, Math.min(300, parsed)) * 10) / 10 : 0;
        if (wTotalDur) {
            wTotalDur.value = clamped;
            wTotalDur.callback?.(clamped);
        }
        syncTotalSld();
        updateGrid();
        app.graph?.setDirtyCanvas?.(true, false);
    };
    totalWrap.append(totalTop, totalRng);
    const totalSld = { el: totalWrap, sync: syncTotalSld };
    syncTotalSld();

    const quickTotalRow = document.createElement("div");
    quickTotalRow.className = "h3u-row";

    const bSingle = document.createElement("button");
    bSingle.type = "button";
    bSingle.className = "h3u-btn h3u-btn-sm";
    bSingle.textContent = "仅单段";
    bSingle.onclick = () => {
        if (wTotalDur) wTotalDur.value = 0;
        totalSld.sync();
        updateGrid();
    };
    quickTotalRow.appendChild(bSingle);

    followDurBtn = document.createElement("button");
    followDurBtn.type = "button";
    followDurBtn.className = "h3u-btn h3u-btn-sm";
    followDurBtn.textContent = "🎯 跟随参考时长";
    followDurBtn.title = "一键填入下方裁剪好的驱动音频或参考视频时长";
    followDurBtn.onclick = () => {
        const follow = getFollowMediaDuration();
        if (follow.dur > 0.5 && wTotalDur) {
            wTotalDur.value = follow.dur;
            totalSld.sync();
            updateGrid();
        }
    };
    quickTotalRow.appendChild(followDurBtn);

    [
        ["15秒", 15],
        ["20秒", 20],
        ["30秒", 30],
        ["60秒", 60],
        ["120秒", 120],
    ].forEach(([lbl, val]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "h3u-btn h3u-btn-sm";
        b.textContent = lbl;
        b.onclick = () => {
            if (wTotalDur) wTotalDur.value = val;
            totalSld.sync();
            updateGrid();
        };
        quickTotalRow.appendChild(b);
    });

    specBox.append(creationSeg.el, creationHint, sceneSeg.el, row2, ratioHint, durSld.el, totalSld.el, quickTotalRow, durHeader);

    // 三大直传区
    const imgZone = document.createElement("div");
    imgZone.className = "h3u-zone";
    const vidZone = document.createElement("div");
    vidZone.className = "h3u-zone";
    const audZone = document.createElement("div");
    audZone.className = "h3u-zone";

    // 专业翻唱工作室（内置 UVR 原伴奏分离 + Seed-VC 44kHz 锁音准克隆 + 一键回填驱动音轨）
    const coverDet = document.createElement("details");
    coverDet.className = "h3u-details";
    const coverSum = document.createElement("summary");
    coverSum.textContent = "🎤 专业翻唱合成（100%原曲伴奏 + Seed-VC 锁音准换声线）";
    const coverBody = document.createElement("div");
    coverBody.className = "h3u-details-body";

    const coverDesc = document.createElement("div");
    coverDesc.className = "h3u-desc";
    coverDesc.innerHTML = `自动分离原曲<b style="color:#d6f5f0;">人声与伴奏</b> → 用 Seed-VC 44kHz 严格锁住原唱音准节奏换成你的声线 → 与 <b style="color:#4ce0d2;">100% 原曲伴奏</b>无损混音并设为 <b style="color:#4ce0d2;">🔒 驱动音轨</b>。`;

    const cSrcWrap = document.createElement("div");
    cSrcWrap.className = "h3u-field";
    const cSrcLbl = document.createElement("span");
    cSrcLbl.className = "h3u-label";
    cSrcLbl.textContent = "原唱歌曲来源（自动跟随裁剪区间）";
    const cSrcSel = document.createElement("select");
    cSrcSel.className = "h3u-select";
    cSrcWrap.append(cSrcLbl, cSrcSel);

    const cVoiceWrap = document.createElement("div");
    cVoiceWrap.className = "h3u-field";
    const cVoiceLbl = document.createElement("span");
    cVoiceLbl.className = "h3u-label";
    cVoiceLbl.textContent = "你的声线干声（推荐 5～15 秒干净人声）";
    const cVoiceSel = document.createElement("select");
    cVoiceSel.className = "h3u-select";
    cVoiceWrap.append(cVoiceLbl, cVoiceSel);

    const cGrid1 = document.createElement("div");
    cGrid1.className = "h3u-grid2";
    cGrid1.append(cSrcWrap, cVoiceWrap);

    const cOptRow = document.createElement("div");
    cOptRow.className = "h3u-between";
    const cAutoF0Lbl = document.createElement("label");
    cAutoF0Lbl.className = "h3u-toggle";
    cAutoF0Lbl.title = "男声唱女歌或女声唱男歌时自动对齐八度音域，不跑调不怪声";
    const cAutoF0In = document.createElement("input");
    cAutoF0In.type = "checkbox";
    cAutoF0In.checked = true;
    const cAutoF0Sw = document.createElement("span");
    cAutoF0Sw.className = "h3u-switch";
    cAutoF0Lbl.append("自动对齐音域", cAutoF0In, cAutoF0Sw);

    const cStepSel = document.createElement("select");
    cStepSel.className = "h3u-select";
    cStepSel.style.width = "auto";
    [
        ["25", "25步 · 均衡极速"],
        ["40", "40步 · 棚录精渲"],
    ].forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = t;
        cStepSel.appendChild(o);
    });
    cOptRow.append(cAutoF0Lbl, cStepSel);

    const cPitchWrap = document.createElement("div");
    cPitchWrap.className = "h3u-field";
    cPitchWrap.title = "男声唱女歌或女声唱男歌可手动调节 ±12 半音";
    const cPitchTop = document.createElement("div");
    cPitchTop.className = "h3u-between";
    const cPitchVal = document.createElement("span");
    cPitchVal.className = "h3u-mono";
    cPitchVal.textContent = "0 半音";
    cPitchTop.innerHTML = `<span class="h3u-label">手动升降调</span>`;
    cPitchTop.appendChild(cPitchVal);
    const cPitchRng = document.createElement("input");
    cPitchRng.type = "range";
    cPitchRng.className = "h3u-range";
    cPitchRng.min = "-12";
    cPitchRng.max = "12";
    cPitchRng.step = "1";
    cPitchRng.value = "0";
    cPitchRng.oninput = () => {
        const v = parseInt(cPitchRng.value, 10);
        cPitchVal.textContent = v > 0 ? `+${v} 半音` : `${v} 半音`;
    };
    cPitchWrap.append(cPitchTop, cPitchRng);

    const cGainWrap = document.createElement("div");
    cGainWrap.className = "h3u-field";
    const cGainTop = document.createElement("div");
    cGainTop.className = "h3u-between";
    const cGainVal = document.createElement("span");
    cGainVal.className = "h3u-mono";
    cGainVal.textContent = "0.0 dB";
    cGainTop.innerHTML = `<span class="h3u-label">人声混音音量微调</span>`;
    cGainTop.appendChild(cGainVal);
    const cGainRng = document.createElement("input");
    cGainRng.type = "range";
    cGainRng.className = "h3u-range";
    cGainRng.min = "-6";
    cGainRng.max = "6";
    cGainRng.step = "0.5";
    cGainRng.value = "0";
    cGainRng.oninput = () => {
        const v = parseFloat(cGainRng.value);
        cGainVal.textContent = v > 0 ? `+${v.toFixed(1)} dB` : `${v.toFixed(1)} dB`;
    };
    cGainWrap.append(cGainTop, cGainRng);

    const cGrid2 = document.createElement("div");
    cGrid2.className = "h3u-grid2";
    cGrid2.append(cPitchWrap, cGainWrap);

    const coverBtn = document.createElement("button");
    coverBtn.type = "button";
    coverBtn.className = "h3u-btn h3u-btn-primary";
    coverBtn.style.width = "100%";
    coverBtn.style.padding = "10px 12px";
    coverBtn.textContent = "🎤 一键合成专业翻唱并设为驱动音轨";

    const coverProgWrap = document.createElement("div");
    coverProgWrap.style.display = "none";
    coverProgWrap.style.flexDirection = "column";
    coverProgWrap.style.gap = "5px";
    const coverProgTrack = document.createElement("div");
    coverProgTrack.style.cssText = "height:6px;border-radius:99px;background:#0a1c1b;overflow:hidden;border:1px solid #163d3a;";
    const coverProgFill = document.createElement("div");
    coverProgFill.style.cssText = "height:100%;width:0%;background:linear-gradient(90deg,#1f8f83,#4ce0d2);transition:width .25s ease;";
    coverProgTrack.appendChild(coverProgFill);
    const coverStatus = document.createElement("div");
    coverStatus.className = "h3u-desc";
    coverStatus.style.color = "#5eead4";
    coverProgWrap.append(coverProgTrack, coverStatus);

    const coverAuditionRow = document.createElement("div");
    coverAuditionRow.className = "h3u-row";
    coverAuditionRow.style.display = "none";
    const auditionPlayer = document.createElement("audio");
    let activeAuditionBtn = null;
    const mkAuditionPair = (label, dlFilename) => {
        const grp = document.createElement("span");
        grp.style.cssText = "display:inline-flex;align-items:center;gap:4px;";
        const b = document.createElement("button");
        b.type = "button";
        b.className = "h3u-btn h3u-btn-sm";
        b.textContent = `▶ ${label}`;
        b.dataset.baseLabel = label;
        b.onclick = () => {
            const url = b.dataset.url;
            if (!url) return;
            if (activeAuditionBtn === b && !auditionPlayer.paused) {
                auditionPlayer.pause();
                b.textContent = `▶ ${label}`;
                b.classList.remove("h3u-btn-primary");
                activeAuditionBtn = null;
                return;
            }
            if (activeAuditionBtn) {
                activeAuditionBtn.textContent = `▶ ${activeAuditionBtn.dataset.baseLabel}`;
                activeAuditionBtn.classList.remove("h3u-btn-primary");
            }
            auditionPlayer.src = url;
            auditionPlayer.play().catch(() => {});
            b.textContent = `⏸ 暂停`;
            b.classList.add("h3u-btn-primary");
            activeAuditionBtn = b;
        };
        const dl = document.createElement("a");
        dl.className = "h3u-btn h3u-btn-sm";
        dl.style.cssText = "text-decoration:none;padding:4px 8px;";
        dl.textContent = "⬇";
        dl.title = `下载${label} (44.1kHz WAV)`;
        dl.download = dlFilename;
        grp.append(b, dl);
        return { grp, playBtn: b, dlLink: dl, dlFilename };
    };
    auditionPlayer.onended = () => {
        if (activeAuditionBtn) {
            activeAuditionBtn.textContent = `▶ ${activeAuditionBtn.dataset.baseLabel}`;
            activeAuditionBtn.classList.remove("h3u-btn-primary");
            activeAuditionBtn = null;
        }
    };
    const pairMix = mkAuditionPair("翻唱成品", "翻唱成品.wav");
    const pairInst = mkAuditionPair("纯原曲伴奏", "纯原曲伴奏.wav");
    const pairVoc = mkAuditionPair("纯克隆人声", "纯克隆人声.wav");
    coverAuditionRow.append(pairMix.grp, pairInst.grp, pairVoc.grp);

    const bindCoverAudition = (mixPath, instPath, vocPath) => {
        const setPair = (pair, relPath) => {
            if (!relPath) {
                pair.grp.style.display = "none";
                return;
            }
            pair.grp.style.display = "inline-flex";
            pair.playBtn.dataset.url = api.apiURL(`/h3_omni/media_file?path=${encodeURIComponent(relPath)}`);
            pair.dlLink.href = api.apiURL(
                `/h3_omni/media_file?path=${encodeURIComponent(relPath)}&download=1&name=${encodeURIComponent(pair.dlFilename)}`
            );
        };
        setPair(pairMix, mixPath);
        setPair(pairInst, instPath);
        setPair(pairVoc, vocPath);
        coverAuditionRow.style.display = mixPath || instPath || vocPath ? "flex" : "none";
    };

    coverBody.append(coverDesc, cGrid1, cOptRow, cGrid2, coverBtn, coverProgWrap, coverAuditionRow);
    coverDet.append(coverSum, coverBody);
    coverDet.ontoggle = () => {
        if (node._h3AutoFit) setTimeout(() => node._h3AutoFit(), 20);
    };

    const refreshCoverSelectors = (m) => {
        const prevSrc = cSrcSel.value;
        const prevVoice = cVoiceSel.value;
        cSrcSel.innerHTML = "";
        (m.videos || []).forEach((v, i) => {
            const o = document.createElement("option");
            o.value = `video:${i}`;
            o.textContent = `视频 ${i + 1} 原声 (${v.name || "参考视频"})`;
            cSrcSel.appendChild(o);
        });
        (m.audios || []).forEach((a, i) => {
            if (a.is_cover_mix) return;
            const o = document.createElement("option");
            o.value = `audio:${i}`;
            o.textContent = `音频 ${i + 1} (${a.name || "音频"})`;
            cSrcSel.appendChild(o);
        });
        if (!cSrcSel.options.length) {
            const o = document.createElement("option");
            o.value = "";
            o.textContent = "请先上传原唱视频或歌曲音频";
            cSrcSel.appendChild(o);
        } else if ([...cSrcSel.options].some((o) => o.value === prevSrc)) {
            cSrcSel.value = prevSrc;
        }

        cVoiceSel.innerHTML = "";
        const voiceCandidates = [];
        (m.audios || []).forEach((a, i) => {
            if (a.is_cover_mix) return;
            voiceCandidates.push({ i, a });
            const o = document.createElement("option");
            o.value = String(i);
            o.textContent = `音频 ${i + 1} (${a.name || "干声"})`;
            cVoiceSel.appendChild(o);
        });
        if (!voiceCandidates.length) {
            const o = document.createElement("option");
            o.value = "";
            o.textContent = "请先在上方音频区上传你的干声";
            cVoiceSel.appendChild(o);
        } else if ([...cVoiceSel.options].some((o) => o.value === prevVoice)) {
            cVoiceSel.value = prevVoice;
        } else {
            const unlocked = voiceCandidates.find((x) => !x.a.drive_lock);
            cVoiceSel.value = String(unlocked ? unlocked.i : voiceCandidates[0].i);
        }
        const savedCover = (m.audios || []).find((a) => a.is_cover_mix && a.path);
        if (savedCover) {
            bindCoverAudition(savedCover.path, savedCover.inst_path || "", savedCover.vocals_path || "");
        }
    };

    coverProgressHandlers.set(String(node.id), (d) => {
        coverProgWrap.style.display = "flex";
        coverProgFill.style.width = `${Math.max(0, Math.min(100, Number(d.percent || 0)))}%`;
        coverStatus.style.color = "#5eead4";
        coverStatus.textContent = d.message || "正在合成翻唱...";
        if (node._h3AutoFit) node._h3AutoFit();
    });

    coverBtn.onclick = async () => {
        const m = readManifest();
        const srcKey = cSrcSel.value;
        const vIdx = parseInt(cVoiceSel.value, 10);
        if (!srcKey) {
            coverProgWrap.style.display = "flex";
            coverStatus.style.color = "#f87171";
            coverStatus.textContent = "⚠ 请先上传原唱参考视频（或原曲音频）";
            return;
        }
        if (!Number.isFinite(vIdx) || !m.audios[vIdx]) {
            coverProgWrap.style.display = "flex";
            coverStatus.style.color = "#f87171";
            coverStatus.textContent = "⚠ 请先在音频区上传 5～15 秒你自己的干净干声";
            return;
        }
        const [srcType, sIdxStr] = srcKey.split(":");
        const sIdx = parseInt(sIdxStr, 10);
        const srcObj = srcType === "video" ? m.videos[sIdx] : m.audios[sIdx];
        const voiceObj = m.audios[vIdx];
        if (!srcObj || !voiceObj) return;

        coverBtn.disabled = true;
        coverBtn.textContent = "⏳ 正在分离原伴奏并锁音准合成翻唱...";
        coverProgWrap.style.display = "flex";
        coverProgFill.style.width = "6%";
        coverStatus.style.color = "#5eead4";
        coverStatus.textContent = "正在启动 UVR 分离与 Seed-VC 44kHz 翻唱引擎...";
        if (node._h3AutoFit) node._h3AutoFit();

        try {
            const resp = await api.fetchApi("/h3_omni/make_cover", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    node_id: String(node.id),
                    source_path: srcObj.path,
                    source_start: Number(srcObj.start || 0),
                    source_end: Number(srcObj.end || 0),
                    voice_path: voiceObj.path,
                    voice_start: Number(voiceObj.start || 0),
                    voice_end: Number(voiceObj.end || 0),
                    auto_f0_adjust: !!cAutoF0In.checked,
                    semi_tone_shift: parseInt(cPitchRng.value, 10) || 0,
                    diffusion_steps: parseInt(cStepSel.value, 10) || 25,
                    vocal_gain_db: parseFloat(cGainRng.value) || 0.0,
                }),
            });
            const data = await resp.json();
            if (!data.ok) throw new Error(data.error || "翻唱合成失败");

            const latestM = readManifest();
            latestM.audios.forEach((x) => (x.drive_lock = false));
            const coverEntry = {
                path: data.path,
                name: data.name,
                inst_path: data.inst_path || "",
                vocals_path: data.vocals_path || "",
                duration: data.duration || 10.0,
                start: 0,
                end: data.duration || 10.0,
                drive_lock: true,
                is_cover_mix: true,
                peaks: data.peaks || [],
            };
            const oldIdx = latestM.audios.findIndex((x) => x.is_cover_mix);
            if (oldIdx >= 0) {
                latestM.audios[oldIdx] = coverEntry;
            } else {
                if (latestM.audios.length >= 3) latestM.audios.pop();
                latestM.audios.unshift(coverEntry);
            }
            writeManifest(latestM);

            bindCoverAudition(data.path, data.inst_path, data.vocals_path);
            coverProgFill.style.width = "100%";
            coverStatus.style.color = "#4ce0d2";
            coverStatus.textContent = `✔ 专业翻唱完成 (${data.elapsed_sec}秒) · 已自动设为「🔒 驱动音轨」，直接点运行即可出片！`;
        } catch (err) {
            coverStatus.style.color = "#f87171";
            coverStatus.textContent = `✖ 合成失败：${err.message || err}`;
        } finally {
            coverBtn.disabled = false;
            coverBtn.textContent = "🎤 一键合成专业翻唱并设为驱动音轨";
            if (node._h3AutoFit) node._h3AutoFit();
        }
    };

    root.append(specBox, imgZone, vidZone, audZone, coverDet);

    const readManifest = () => {
        try {
            const m = JSON.parse(wManifest?.value || "{}");
            return {
                images: Array.isArray(m.images) ? m.images : [],
                videos: Array.isArray(m.videos) ? m.videos : [],
                audios: Array.isArray(m.audios) ? m.audios : [],
            };
        } catch {
            return { images: [], videos: [], audios: [] };
        }
    };
    const writeManifest = (m) => {
        if (wManifest) wManifest.value = JSON.stringify(m);
        renderMedia();
        if (node._h3AutoFit) node._h3AutoFit();
    };

    async function uploadFile(file, kind) {
        const fd = new FormData();
        fd.append("kind", kind);
        fd.append("file", file, file.name);
        try {
            const res = await api.fetchApi("/h3_omni/upload_media", { method: "POST", body: fd });
            const data = await res.json();
            if (!data.ok) return;
            const m = readManifest();
            if (kind === "image" && m.images.length < 9) {
                m.images.push({
                    path: data.path,
                    name: data.name,
                    role: m.images.length === 0 ? "主角/首帧" : "参考图",
                    width: Number(data.width || 0),
                    height: Number(data.height || 0),
                });
            } else if (kind === "video" && m.videos.length < 3) {
                const d = data.duration || 5.0;
                m.videos.push({
                    path: data.path,
                    name: data.name,
                    duration: d,
                    start: 0,
                    end: Math.min(d, 10),
                    keep_audio: true,
                    width: Number(data.width || 0),
                    height: Number(data.height || 0),
                });
            } else if (kind === "audio" && m.audios.length < 3) {
                const d = data.duration || 5.0;
                m.audios.push({
                    path: data.path,
                    name: data.name,
                    duration: d,
                    start: 0,
                    end: Math.min(d, 15),
                    drive_lock: m.videos.length === 0 && m.audios.length === 0,
                    peaks: data.peaks || [],
                });
            }
            writeManifest(m);
        } catch (err) {
            console.error("[海螺H3导演台] 上传失败:", err);
        }
    }

    function createDropBar(zone, title, sub, accept, kind, countText) {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = accept;
        input.multiple = kind === "image";
        input.style.display = "none";
        input.onchange = async () => {
            for (const f of input.files) await uploadFile(f, kind);
            input.value = "";
        };

        const bar = document.createElement("div");
        bar.className = "h3u-dropbar";
        bar.innerHTML = `
            <div style="min-width:0;flex:1;">
                <div style="font-weight:600;color:#eaf0fc;font-size:12px;">${title}</div>
                <div class="h3u-desc" style="font-size:10.5px;">${sub}</div>
            </div>
            <span class="h3u-btn h3u-btn-primary h3u-btn-sm">${countText}</span>
        `;
        bar.onclick = () => input.click();

        zone.ondragover = (e) => {
            e.preventDefault();
            zone.classList.add("dragover");
        };
        zone.ondragleave = () => zone.classList.remove("dragover");
        zone.ondrop = async (e) => {
            e.preventDefault();
            zone.classList.remove("dragover");
            for (const f of e.dataTransfer?.files || []) await uploadFile(f, kind);
        };
        zone.append(bar, input);
    }

    function renderMedia() {
        const m = readManifest();
        updateGrid();
        updateRatioPreview();
        refreshCoverSelectors(m);

        // 1. 参考图
        imgZone.innerHTML = "";
        createDropBar(imgZone, "🖼 参考图上传区", "点击或拖入角色/场景/首尾帧图片（自动编排 图1~图9）", "image/*", "image", `＋ 上传 (${m.images.length}/9)`);
        if (m.images.length) {
            const grid = document.createElement("div");
            grid.className = "h3u-grid3";
            grid.style.marginTop = "7px";
            m.images.forEach((im, idx) => {
                const card = document.createElement("div");
                card.className = "h3u-card";
                const tw = document.createElement("div");
                tw.className = "h3u-thumb-wrap";
                const img = document.createElement("img");
                img.className = "h3u-thumb";
                img.src = api.apiURL(`/h3_omni/media_file?path=${encodeURIComponent(im.path)}`);
                img.onload = () => {
                    if ((!im.width || !im.height) && img.naturalWidth > 0 && img.naturalHeight > 0) {
                        const curM = readManifest();
                        if (curM.images[idx]) {
                            curM.images[idx].width = img.naturalWidth;
                            curM.images[idx].height = img.naturalHeight;
                            if (wManifest) wManifest.value = JSON.stringify(curM);
                            updateRatioPreview();
                        }
                    }
                };
                const tag = document.createElement("span");
                tag.className = "h3u-float-tag";
                tag.textContent = `图 ${idx + 1}`;
                const del = document.createElement("button");
                del.className = "h3u-float-del";
                del.textContent = "×";
                del.onclick = () => {
                    m.images.splice(idx, 1);
                    writeManifest(m);
                };
                tw.append(img, tag, del);

                const role = document.createElement("select");
                role.className = "h3u-select";
                ["主角/首帧", "产品/物品图", "尾帧", "角色三视图", "场景参考", "服装/道具", "参考图"].forEach((r) => {
                    const o = document.createElement("option");
                    o.value = r;
                    o.textContent = r;
                    if (r === im.role) o.selected = true;
                    role.appendChild(o);
                });
                role.onchange = () => {
                    m.images[idx].role = role.value;
                    writeManifest(m);
                };
                card.append(tw, role);
                grid.appendChild(card);
            });
            imgZone.appendChild(grid);
        }

        // 2. 参考视频裁剪
        vidZone.innerHTML = "";
        createDropBar(vidZone, "🎬 参考视频上传与裁剪", "点击或拖入视频，支持 0.1 秒精度起止裁剪与原声开关", "video/*", "video", `＋ 上传 (${m.videos.length}/3)`);
        m.videos.forEach((v, idx) => {
            const card = document.createElement("div");
            card.className = "h3u-card";
            card.style.marginTop = "7px";
            card.style.display = "flex";
            card.style.flexDirection = "column";
            card.style.gap = "5px";

            const head = document.createElement("div");
            head.className = "h3u-between";
            head.innerHTML = `<span class="h3u-row"><span class="h3u-pill">视频 ${idx + 1}</span><span class="h3u-desc">${v.name || "参考视频"}</span></span>`;
            const del = document.createElement("button");
            del.className = "h3u-btn h3u-btn-danger h3u-btn-sm";
            del.textContent = "删除";
            del.onclick = () => {
                m.videos.splice(idx, 1);
                writeManifest(m);
            };
            head.appendChild(del);

            const vidEl = document.createElement("video");
            vidEl.src = api.apiURL(`/h3_omni/media_file?path=${encodeURIComponent(v.path)}`);
            vidEl.style.width = "100%";
            vidEl.style.maxHeight = "100px";
            vidEl.style.borderRadius = "6px";
            vidEl.style.background = "#05070b";
            vidEl.onloadedmetadata = () => {
                if ((!v.width || !v.height) && vidEl.videoWidth > 0 && vidEl.videoHeight > 0) {
                    const curM = readManifest();
                    if (curM.videos[idx]) {
                        curM.videos[idx].width = vidEl.videoWidth;
                        curM.videos[idx].height = vidEl.videoHeight;
                        if (wManifest) wManifest.value = JSON.stringify(curM);
                        updateRatioPreview();
                    }
                }
            };

            let dur = Math.max(0.5, Number(v.duration || 10));
            const clampTime = (val) => Math.max(0, Math.min(dur, Math.round((Number(val) || 0) * 100) / 100));
            let curStart = clampTime(v.start ?? 0);
            let curEnd = clampTime(v.end && v.end > 0 ? v.end : dur);
            if (curEnd <= curStart + 0.05) curEnd = Math.min(dur, curStart + 0.5);

            // 可视化选区时间轴条（显示精准选中区间与实时播放头）
            const tlBar = document.createElement("div");
            tlBar.style.cssText =
                "position:relative;height:8px;border-radius:999px;background:#071313;border:1px solid #173433;overflow:hidden;cursor:pointer;";
            const tlSel = document.createElement("div");
            tlSel.style.cssText =
                "position:absolute;top:0;bottom:0;background:linear-gradient(90deg,#1f8f83 0%,#38c9b8 100%);border-radius:999px;opacity:0.85;pointer-events:none;";
            const tlHead = document.createElement("div");
            tlHead.style.cssText =
                "position:absolute;top:0;bottom:0;width:2px;background:#ffffff;box-shadow:0 0 6px rgba(255,255,255,0.9);pointer-events:none;";
            tlBar.append(tlSel, tlHead);

            const mkTrimRow = (labelTxt, isEnd) => {
                const row = document.createElement("div");
                row.style.cssText = "display:flex;align-items:center;gap:6px;min-width:0;";
                const tag = document.createElement("span");
                tag.className = "h3u-desc";
                tag.style.cssText = "width:16px;flex-shrink:0;font-weight:600;";
                tag.textContent = labelTxt;
                const rng = document.createElement("input");
                rng.type = "range";
                rng.className = isEnd ? "h3u-range h3u-range-end" : "h3u-range";
                rng.style.flex = "1 1 auto";
                rng.min = "0";
                rng.max = String(dur);
                rng.step = "0.04";
                rng.value = String(isEnd ? curEnd : curStart);
                const num = document.createElement("input");
                num.type = "number";
                num.className = "h3u-input";
                num.style.cssText = "width:58px;padding:3px 6px;font-size:11px;text-align:center;flex-shrink:0;font-variant-numeric:tabular-nums;";
                num.min = "0";
                num.max = String(dur);
                num.step = "0.05";
                num.value = (isEnd ? curEnd : curStart).toFixed(2);
                const markBtn = document.createElement("button");
                markBtn.type = "button";
                markBtn.className = "h3u-btn h3u-btn-sm";
                markBtn.style.cssText = "padding:3px 7px;font-size:10.5px;flex-shrink:0;";
                markBtn.textContent = "设当前";
                markBtn.title = isEnd ? "将当前预览画面时间设为终点" : "将当前预览画面时间设为起点";
                row.append(tag, rng, num, markBtn);
                return { row, rng, num, markBtn };
            };

            const sCtrl = mkTrimRow("起", false);
            const eCtrl = mkTrimRow("止", true);
            const sIn = sCtrl.rng;
            const eIn = eCtrl.rng;

            const tLbl = document.createElement("span");
            tLbl.className = "h3u-mono";
            tLbl.style.fontSize = "11px";

            const saveTrimQuietly = () => {
                // 原地静默写回 manifest，绝不重绘销毁 <video> 元素导致画面弹回 0 秒！
                const latestM = readManifest();
                if (latestM.videos[idx]) {
                    latestM.videos[idx].start = curStart;
                    latestM.videos[idx].end = curEnd;
                    latestM.videos[idx].duration = dur;
                    if (wManifest) wManifest.value = JSON.stringify(latestM);
                }
                m.videos[idx].start = curStart;
                m.videos[idx].end = curEnd;
                m.videos[idx].duration = dur;
                updateGrid();
                refreshCoverSelectors(latestM);
            };

            const updateVisuals = () => {
                const safeDur = Math.max(0.1, dur);
                const leftPct = Math.max(0, Math.min(100, (curStart / safeDur) * 100));
                const rightPct = Math.max(leftPct, Math.min(100, (curEnd / safeDur) * 100));
                tlSel.style.left = `${leftPct}%`;
                tlSel.style.width = `${Math.max(0.8, rightPct - leftPct)}%`;
                const headPct = Math.max(0, Math.min(100, ((vidEl.currentTime || 0) / safeDur) * 100));
                tlHead.style.left = `${headPct}%`;
                sIn.value = String(curStart);
                eIn.value = String(curEnd);
                if (document.activeElement !== sCtrl.num) sCtrl.num.value = curStart.toFixed(2);
                if (document.activeElement !== eCtrl.num) eCtrl.num.value = curEnd.toFixed(2);
                tLbl.textContent = `${curStart.toFixed(2)}s → ${curEnd.toFixed(2)}s (${Math.max(0, curEnd - curStart).toFixed(2)}s)`;
            };
            updateVisuals();

            const seekVideoExact = (tSec) => {
                const target = clampTime(tSec);
                try {
                    if (typeof vidEl.fastSeek === "function" && Math.abs((vidEl.currentTime || 0) - target) > 8) {
                        vidEl.currentTime = target;
                    } else {
                        vidEl.currentTime = target;
                    }
                } catch {}
                updateVisuals();
            };

            const setStart = (val, doSeek = true) => {
                curStart = clampTime(val);
                if (curStart >= curEnd - 0.1) curEnd = clampTime(Math.min(dur, curStart + 0.2));
                if (doSeek) seekVideoExact(curStart);
                else updateVisuals();
                saveTrimQuietly();
            };
            const setEnd = (val, doSeek = true) => {
                curEnd = clampTime(val);
                if (curEnd <= curStart + 0.1) curStart = clampTime(Math.max(0, curEnd - 0.2));
                if (doSeek) seekVideoExact(curEnd);
                else updateVisuals();
                saveTrimQuietly();
            };

            sIn.oninput = () => setStart(parseFloat(sIn.value), true);
            eIn.oninput = () => setEnd(parseFloat(eIn.value), true);
            sCtrl.num.onchange = () => setStart(parseFloat(sCtrl.num.value), true);
            eCtrl.num.onchange = () => setEnd(parseFloat(eCtrl.num.value), true);
            sCtrl.markBtn.onclick = () => setStart(vidEl.currentTime || 0, false);
            eCtrl.markBtn.onclick = () => setEnd(vidEl.currentTime || 0, false);

            tlBar.onclick = (ev) => {
                const rect = tlBar.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
                seekVideoExact(ratio * dur);
            };
            vidEl.addEventListener("timeupdate", () => {
                const safeDur = Math.max(0.1, dur);
                tlHead.style.left = `${Math.max(0, Math.min(100, ((vidEl.currentTime || 0) / safeDur) * 100))}%`;
            });
            vidEl.addEventListener("loadedmetadata", () => {
                if (Number.isFinite(vidEl.duration) && vidEl.duration > 0.2) {
                    const realDur = Math.round(vidEl.duration * 100) / 100;
                    const wasAtEnd = Math.abs(curEnd - dur) < 0.25 || curEnd > realDur;
                    dur = realDur;
                    sIn.max = String(dur);
                    eIn.max = String(dur);
                    sCtrl.num.max = String(dur);
                    eCtrl.num.max = String(dur);
                    if (wasAtEnd) curEnd = dur;
                    curStart = Math.min(curStart, Math.max(0, curEnd - 0.1));
                    if (curStart > 0.01) {
                        try {
                            vidEl.currentTime = curStart;
                        } catch {}
                    }
                    updateVisuals();
                    saveTrimQuietly();
                }
            });

            const ctrl = document.createElement("div");
            ctrl.className = "h3u-between";
            const playGroup = document.createElement("div");
            playGroup.className = "h3u-row";
            playGroup.style.gap = "4px";
            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "h3u-btn h3u-btn-sm";
            playBtn.textContent = "▶ 试播选段";
            const stepBackBtn = document.createElement("button");
            stepBackBtn.type = "button";
            stepBackBtn.className = "h3u-btn h3u-btn-sm";
            stepBackBtn.style.padding = "3px 6px";
            stepBackBtn.textContent = "◀";
            stepBackBtn.title = "后退 0.1 秒（精准找帧）";
            stepBackBtn.onclick = () => {
                vidEl.pause();
                seekVideoExact((vidEl.currentTime || 0) - 0.1);
            };
            const stepFwdBtn = document.createElement("button");
            stepFwdBtn.type = "button";
            stepFwdBtn.className = "h3u-btn h3u-btn-sm";
            stepFwdBtn.style.padding = "3px 6px";
            stepFwdBtn.textContent = "▶";
            stepFwdBtn.title = "前进 0.1 秒（精准找帧）";
            stepFwdBtn.onclick = () => {
                vidEl.pause();
                seekVideoExact((vidEl.currentTime || 0) + 0.1);
            };
            playGroup.append(playBtn, stepBackBtn, stepFwdBtn);

            let activeStopFn = null;
            const syncPlayBtn = () => {
                playBtn.textContent = vidEl.paused ? "▶ 试播选段" : "⏸ 暂停";
                playBtn.classList.toggle("h3u-btn-primary", !vidEl.paused);
            };
            const toggleVideoPlay = () => {
                if (!vidEl.paused) {
                    vidEl.pause();
                    if (activeStopFn) {
                        vidEl.removeEventListener("timeupdate", activeStopFn);
                        activeStopFn = null;
                    }
                    syncPlayBtn();
                    return;
                }
                if (vidEl.currentTime < curStart || vidEl.currentTime >= curEnd - 0.04) {
                    vidEl.currentTime = curStart;
                }
                if (activeStopFn) vidEl.removeEventListener("timeupdate", activeStopFn);
                activeStopFn = () => {
                    if (vidEl.currentTime >= curEnd) {
                        vidEl.pause();
                        vidEl.currentTime = curEnd;
                        vidEl.removeEventListener("timeupdate", activeStopFn);
                        activeStopFn = null;
                        syncPlayBtn();
                    }
                };
                vidEl.addEventListener("timeupdate", activeStopFn);
                vidEl.play().then(syncPlayBtn).catch(syncPlayBtn);
            };
            playBtn.onclick = toggleVideoPlay;
            vidEl.style.cursor = "pointer";
            vidEl.title = "点击画面也可播放 / 暂停";
            vidEl.onclick = toggleVideoPlay;
            vidEl.addEventListener("pause", syncPlayBtn);
            vidEl.addEventListener("ended", syncPlayBtn);

            const keepTgl = document.createElement("label");
            keepTgl.className = "h3u-toggle";
            const kIn = document.createElement("input");
            kIn.type = "checkbox";
            kIn.checked = v.keep_audio !== false;
            const kSw = document.createElement("span");
            kSw.className = "h3u-switch";
            kIn.onchange = () => {
                const latestM = readManifest();
                if (latestM.videos[idx]) {
                    latestM.videos[idx].keep_audio = kIn.checked;
                    if (wManifest) wManifest.value = JSON.stringify(latestM);
                }
                m.videos[idx].keep_audio = kIn.checked;
            };
            keepTgl.append("原声", kIn, kSw);

            ctrl.append(playGroup, tLbl, keepTgl);
            card.append(head, vidEl, tlBar, sCtrl.row, eCtrl.row, ctrl);
            vidZone.appendChild(card);
        });

        // 3. 参考音频波形裁剪
        audZone.innerHTML = "";
        createDropBar(audZone, "🎵 参考音频上传与波形裁剪", "点击或拖入人声/音乐 · 关「驱动音轨」= 声线克隆参考，开 = 锁定原声/歌曲驱动", "audio/*", "audio", `＋ 上传 (${m.audios.length}/3)`);
        m.audios.forEach((a, idx) => {
            const card = document.createElement("div");
            card.className = "h3u-card";
            card.style.marginTop = "7px";
            card.style.display = "flex";
            card.style.flexDirection = "column";
            card.style.gap = "5px";

            const isLocked = !!a.drive_lock;
            const head = document.createElement("div");
            head.className = "h3u-between";
            const modeBadge = isLocked
                ? `<span class="h3u-pill" title="锁定为整段驱动音轨/原声对口型">🔒 驱动音轨</span>`
                : `<span class="h3u-pill h3u-pill-ok" title="作为音色参考让 H3 用此声线重新说话/演唱">🎙 声线克隆</span>`;
            head.innerHTML = `<span class="h3u-row"><span class="h3u-pill h3u-pill-ok">音频 ${idx + 1}</span>${modeBadge}<span class="h3u-desc">${a.name || "参考音频"}</span></span>`;
            const del = document.createElement("button");
            del.className = "h3u-btn h3u-btn-danger h3u-btn-sm";
            del.textContent = "删除";
            del.onclick = () => {
                m.audios.splice(idx, 1);
                writeManifest(m);
            };
            head.appendChild(del);

            const canvas = document.createElement("canvas");
            canvas.className = "h3u-wave";
            canvas.width = 360;
            canvas.height = 46;

            const audEl = document.createElement("audio");
            audEl.src = api.apiURL(`/h3_omni/media_file?path=${encodeURIComponent(a.path)}`);

            const dur = Math.max(0.5, Number(a.duration || 10));
            const sIn = document.createElement("input");
            sIn.type = "range";
            sIn.className = "h3u-range";
            sIn.min = "0";
            sIn.max = String(dur);
            sIn.step = "0.1";
            sIn.value = String(a.start ?? 0);

            const eIn = document.createElement("input");
            eIn.type = "range";
            eIn.className = "h3u-range h3u-range-end";
            eIn.min = "0";
            eIn.max = String(dur);
            eIn.step = "0.1";
            eIn.value = String(a.end ?? dur);

            const tLbl = document.createElement("span");
            tLbl.className = "h3u-mono";
            const redraw = () => {
                const st = parseFloat(sIn.value);
                const en = parseFloat(eIn.value);
                drawProWaveform(canvas, a.peaks, dur, st, en);
                tLbl.textContent = `${st.toFixed(1)}s → ${en.toFixed(1)}s (${Math.max(0, en - st).toFixed(1)}s)`;
            };
            redraw();

            sIn.oninput = () => {
                if (parseFloat(sIn.value) >= parseFloat(eIn.value)) eIn.value = String(Math.min(dur, parseFloat(sIn.value) + 0.5));
                redraw();
            };
            eIn.oninput = () => {
                if (parseFloat(eIn.value) <= parseFloat(sIn.value)) sIn.value = String(Math.max(0, parseFloat(eIn.value) - 0.5));
                redraw();
            };
            sIn.onchange = eIn.onchange = () => {
                m.audios[idx].start = parseFloat(sIn.value);
                m.audios[idx].end = parseFloat(eIn.value);
                writeManifest(m);
            };

            const sRow = document.createElement("div");
            sRow.className = "h3u-row";
            sRow.innerHTML = `<span class="h3u-desc">起</span>`;
            sRow.appendChild(sIn);
            const eTag = document.createElement("span");
            eTag.className = "h3u-desc";
            eTag.textContent = "止";
            sRow.append(eTag, eIn);

            const ctrl = document.createElement("div");
            ctrl.className = "h3u-between";
            const playBtn = document.createElement("button");
            playBtn.className = "h3u-btn h3u-btn-sm";
            playBtn.textContent = "▶ 试听";
            playBtn.onclick = () => {
                if (!audEl.paused) {
                    audEl.pause();
                    playBtn.textContent = "▶ 试听";
                    return;
                }
                audEl.currentTime = parseFloat(sIn.value);
                audEl.play();
                playBtn.textContent = "⏸ 暂停";
                const stopFn = () => {
                    if (audEl.currentTime >= parseFloat(eIn.value)) {
                        audEl.pause();
                        playBtn.textContent = "▶ 试听";
                        audEl.removeEventListener("timeupdate", stopFn);
                    }
                };
                audEl.addEventListener("timeupdate", stopFn);
            };
            audEl.onended = () => {
                playBtn.textContent = "▶ 试听";
            };

            const lockTgl = document.createElement("label");
            lockTgl.className = "h3u-toggle";
            lockTgl.title = isLocked
                ? "当前：锁定为驱动音轨（原声对口型）· 关闭后切为「声线克隆参考」"
                : "当前：声线克隆参考（用此人声重新说话/演唱）· 开启后切为「锁定驱动音轨」";
            const lIn = document.createElement("input");
            lIn.type = "checkbox";
            lIn.checked = isLocked;
            const lSw = document.createElement("span");
            lSw.className = "h3u-switch";
            lIn.onchange = () => {
                m.audios.forEach((x, j) => (x.drive_lock = j === idx ? lIn.checked : false));
                writeManifest(m);
            };
            lockTgl.append("驱动音轨", lIn, lSw);

            ctrl.append(playBtn, tLbl, lockTgl);
            card.append(head, canvas, sRow, ctrl);
            if (!isLocked) {
                const vcHint = document.createElement("div");
                vcHint.className = "h3u-desc";
                vcHint.style.color = "#5eead4";
                vcHint.textContent = "🎙 声线克隆模式：H3 将提取此段人声音色来重新说话/演唱（建议上传 5~10 秒干净干声）";
                card.appendChild(vcHint);
            }
            audZone.appendChild(card);
        });
        updateGrid();
    }

    node._h3SyncUi = () => {
        applyUnifiedNodeTheme(node);
        if (wScene && wScene.options?.values?.length && !wScene.options.values.includes(wScene.value)) {
            wScene.value = String(wScene.value || "").includes("武戏")
                ? "武戏 · 高速凌厉打斗"
                : wScene.options.values[0];
        }
        if (wTotalDur && !Number.isFinite(Number(wTotalDur.value))) wTotalDur.value = 0;
        if (wCreation && (!wCreation.value || String(wCreation.value).includes("复刻"))) {
            wCreation.value = String(wCreation.value || "").includes("复刻")
                ? "动作迁移 (换角色+新场景)"
                : "自由全能导演";
        }
        if (wRes && wRes.options?.values?.length && !wRes.options.values.includes(wRes.value)) {
            const oldR = String(wRes.value || "").toLowerCase();
            if (oldR.includes("480")) {
                wRes.value = wRes.options.values.find((v) => v.startsWith("0.5 MP")) || wRes.options.values[0];
            } else if (oldR.includes("1080")) {
                wRes.value = wRes.options.values.find((v) => v.startsWith("1.5 MP")) || wRes.options.values[0];
            } else if (oldR.includes("768")) {
                wRes.value = wRes.options.values.find((v) => v.startsWith("1.0 MP")) || wRes.options.values[0];
            } else {
                wRes.value = wRes.options.values[0];
            }
        }
        creationSeg.sync();
        updateCreationHint();
        sceneSeg.sync();
        aspectSel.sync();
        resSel.sync();
        updateRatioPreview();
        durSld.sync();
        totalSld.sync();
        syncAudTgl.sync();
        renderMedia();
    };

    mountAutoFitDomWidget(node, domName, root, 470, 420);
    node._h3SyncUi();
    if (node._h3AutoFit) node._h3AutoFit();
}

/* ============================================================================
 * 节点 ③：六段式导演提示词（10 家主流视觉模型预设自动填地址/模型 + 全定制面板）
 * ========================================================================== */
const prompterHandlers = new Map();

function attachDirectorPrompter(node) {
    if (node._h3Mounted) return;
    node._h3Mounted = true;
    applyUnifiedNodeTheme(node);

    const domName = "h3_unified_prompter";
    const wReq = findWidget(node, "中文创作需求");
    const wProv = findWidget(node, "视觉模型接口");
    const wUrl = findWidget(node, "接口地址");
    const wKey = findWidget(node, "接口密钥");
    const wModel = findWidget(node, "模型名称");
    const wLock = findWidget(node, "锁定提示词");
    const wInherit = findWidget(node, "续接继承人物锚点");
    const wProj = findWidget(node, "项目名称");
    const wSix = findWidget(node, "六段式提示词");

    let vlmPresets = { ...FALLBACK_VLM_PRESETS };

    const root = document.createElement("div");
    root.className = "h3u-root";

    // 1. 中文需求输入区
    const reqBox = document.createElement("div");
    reqBox.className = "h3u-box";
    const reqLbl = document.createElement("span");
    reqLbl.className = "h3u-label";
    reqLbl.textContent = "中文创作需求（连拍多段可直接写完整故事，或用 --- / 第1段： 分段写）";
    const reqArea = document.createElement("textarea");
    reqArea.className = "h3u-textarea";
    reqArea.placeholder = "例如：参考图1女主与参考图2男主在雨夜天台对峙，微表情克制，说出对白：今天做个了断。";
    reqArea.oninput = () => {
        if (wReq) wReq.value = reqArea.value;
    };
    reqBox.append(reqLbl, reqArea);

    // 2. 视觉模型 API 配置区（10 家主流接口切换即自动填充）
    const apiBox = document.createElement("div");
    apiBox.className = "h3u-box";

    const urlInp = document.createElement("input");
    urlInp.className = "h3u-input";
    urlInp.placeholder = "https://...";
    urlInp.oninput = () => {
        if (wUrl) wUrl.value = urlInp.value.trim();
    };

    const modelInp = document.createElement("input");
    modelInp.className = "h3u-input";
    modelInp.placeholder = "例如 deepseek-flash / gemini-2.5-flash";
    modelInp.oninput = () => {
        if (wModel) wModel.value = modelInp.value.trim();
    };

    const modelSel = document.createElement("select");
    modelSel.className = "h3u-select";
    modelSel.style.display = "none";
    modelSel.onchange = () => {
        modelInp.value = modelSel.value;
        if (wModel) wModel.value = modelSel.value;
    };

    const fetchModelsBtn = document.createElement("button");
    fetchModelsBtn.type = "button";
    fetchModelsBtn.className = "h3u-btn h3u-btn-sm";
    fetchModelsBtn.textContent = "拉取";
    fetchModelsBtn.title = "自动从该平台拉取当前账号可用模型列表";

    const modeEditBtn = document.createElement("button");
    modeEditBtn.type = "button";
    modeEditBtn.className = "h3u-btn h3u-btn-sm";
    modeEditBtn.textContent = "手填";
    modeEditBtn.title = "在下拉列表与手动输入之间切换";
    modeEditBtn.style.display = "none";

    const modelStatus = document.createElement("div");
    modelStatus.className = "h3u-desc";
    modelStatus.style.fontSize = "10.5px";
    modelStatus.style.display = "none";

    let pulledModels = [];
    const setModelInputMode = (useSelect) => {
        if (useSelect && pulledModels.length) {
            modelSel.style.display = "block";
            modelInp.style.display = "none";
            modeEditBtn.style.display = "inline-flex";
            modeEditBtn.textContent = "手填";
        } else {
            modelSel.style.display = "none";
            modelInp.style.display = "block";
            modeEditBtn.style.display = pulledModels.length ? "inline-flex" : "none";
            modeEditBtn.textContent = "列表";
        }
    };
    modeEditBtn.onclick = () => setModelInputMode(modelSel.style.display === "none");

    const keyApplyBtn = document.createElement("button");
    keyApplyBtn.type = "button";
    keyApplyBtn.className = "h3u-btn";
    keyApplyBtn.style.width = "100%";
    keyApplyBtn.style.borderColor = "rgba(53, 211, 196, 0.36)";
    keyApplyBtn.style.color = "#4ce0d2";
    keyApplyBtn.style.background = "rgba(53, 211, 196, 0.08)";

    const updateKeyApplyBtn = (providerName) => {
        const preset = vlmPresets[providerName] || FALLBACK_VLM_PRESETS[providerName] || {};
        const url = preset.key_url || "";
        const lbl = preset.key_label || "🔑 前往官方平台申请密钥 ↗";
        keyApplyBtn.textContent = lbl;
        if (url) {
            keyApplyBtn.disabled = false;
            keyApplyBtn.style.cursor = "pointer";
            keyApplyBtn.style.opacity = "1";
            keyApplyBtn.onclick = () => window.open(url, "_blank", "noopener,noreferrer");
        } else {
            keyApplyBtn.disabled = true;
            keyApplyBtn.style.cursor = "default";
            keyApplyBtn.style.opacity = "0.75";
            keyApplyBtn.onclick = null;
        }
    };

    const pullPlatformModels = async (silentIfNoKey = false) => {
        const provider = wProv?.value || provSel.select.value;
        const keyVal = (wKey?.value || "").trim();
        const urlVal = (wUrl?.value || "").trim();
        const isLocal = urlVal.includes("127.0.0.1") || urlVal.includes("localhost");
        if (provider.includes("离线模板")) {
            pulledModels = [];
            setModelInputMode(false);
            modelStatus.style.display = "none";
            return;
        }
        if (silentIfNoKey && !keyVal && !isLocal) return;

        fetchModelsBtn.disabled = true;
        fetchModelsBtn.textContent = "拉取中";
        modelStatus.style.display = "block";
        modelStatus.textContent = "⏳ 正在拉取该平台可用模型列表...";
        try {
            const res = await api.fetchApi("/h3_omni/list_models", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    vlm_provider: provider,
                    api_base_url: urlVal,
                    api_key: keyVal,
                }),
            });
            const data = await res.json();
            if (data.ok && Array.isArray(data.models) && data.models.length) {
                pulledModels = data.models;
                modelSel.innerHTML = "";
                pulledModels.forEach((m) => {
                    const o = document.createElement("option");
                    o.value = m;
                    o.textContent = m;
                    modelSel.appendChild(o);
                });
                const cur = (wModel?.value || modelInp.value || "").trim();
                const chosen = pulledModels.includes(cur) ? cur : pulledModels[0];
                modelSel.value = chosen;
                modelInp.value = chosen;
                if (wModel) wModel.value = chosen;
                setModelInputMode(true);
                modelStatus.textContent = `✅ 已自动拉取 ${pulledModels.length} 个可用模型（视觉多模态已置顶）`;
            } else {
                pulledModels = [];
                setModelInputMode(false);
                modelStatus.textContent = data.error ? `⚠ ${data.error}` : (data.message || "未获取到模型列表，可手动输入模型名");
            }
        } catch (err) {
            modelStatus.textContent = `⚠ 拉取失败：${err.message}`;
        } finally {
            fetchModelsBtn.disabled = false;
            fetchModelsBtn.textContent = "拉取";
            if (node._h3AutoFit) node._h3AutoFit();
        }
    };
    fetchModelsBtn.onclick = () => pullPlatformModels(false);

    const provSel = mkSelect("视觉模型接口（12 家主流平台 · 切换自动填入地址与推荐模型）", wProv, null, (val) => {
        const preset = vlmPresets[val] || FALLBACK_VLM_PRESETS[val];
        if (preset) {
            urlInp.value = preset.base_url || "";
            modelInp.value = preset.default_model || "";
            if (wUrl) wUrl.value = urlInp.value;
            if (wModel) wModel.value = modelInp.value;
        }
        pulledModels = [];
        setModelInputMode(false);
        updateKeyApplyBtn(val);
        pullPlatformModels(true);
    });

    const apiGrid = document.createElement("div");
    apiGrid.className = "h3u-grid2";
    const urlField = document.createElement("div");
    urlField.className = "h3u-field";
    urlField.innerHTML = `<span class="h3u-label">接口地址 (Base URL)</span>`;
    urlField.appendChild(urlInp);

    const modField = document.createElement("div");
    modField.className = "h3u-field";
    modField.innerHTML = `<span class="h3u-label">视觉模型名称（支持自动拉取）</span>`;
    const modRow = document.createElement("div");
    modRow.className = "h3u-row";
    modRow.style.flexWrap = "nowrap";
    modRow.append(modelInp, modelSel, fetchModelsBtn, modeEditBtn);
    modField.appendChild(modRow);
    apiGrid.append(urlField, modField);

    const keyRow = document.createElement("div");
    keyRow.className = "h3u-grid2";
    const keyField = document.createElement("div");
    keyField.className = "h3u-field";
    keyField.innerHTML = `<span class="h3u-label">接口密钥 (API Key · 留空读环境变量)</span>`;
    const keyWrap = document.createElement("div");
    keyWrap.className = "h3u-row";
    keyWrap.style.flexWrap = "nowrap";
    const keyInp = document.createElement("input");
    keyInp.className = "h3u-input";
    keyInp.type = "password";
    keyInp.placeholder = "粘贴密钥...";
    let keyPullTimer = null;
    keyInp.oninput = () => {
        if (wKey) wKey.value = keyInp.value.trim();
        clearTimeout(keyPullTimer);
        if (keyInp.value.trim().length >= 8) {
            keyPullTimer = setTimeout(() => pullPlatformModels(true), 600);
        }
    };
    const eyeBtn = document.createElement("button");
    eyeBtn.className = "h3u-btn h3u-btn-sm";
    eyeBtn.textContent = "显";
    eyeBtn.title = "显示/隐藏密钥";
    eyeBtn.onclick = () => {
        keyInp.type = keyInp.type === "password" ? "text" : "password";
        eyeBtn.textContent = keyInp.type === "password" ? "显" : "隐";
    };
    keyWrap.append(keyInp, eyeBtn);
    keyField.appendChild(keyWrap);

    const projField = document.createElement("div");
    projField.className = "h3u-field";
    projField.innerHTML = `<span class="h3u-label">故事板项目名称</span>`;
    const projInp = document.createElement("input");
    projInp.className = "h3u-input";
    projInp.oninput = () => {
        if (wProj) wProj.value = projInp.value;
    };
    projField.appendChild(projInp);
    keyRow.append(keyField, projField);

    const swRow = document.createElement("div");
    swRow.className = "h3u-grid2";
    const lockTgl = mkToggle("锁定下方六段式提示词", wLock);
    const inhTgl = mkToggle("续接自动继承人物锚点", wInherit);
    swRow.append(lockTgl.el, inhTgl.el);

    apiBox.append(provSel.el, keyApplyBtn, apiGrid, modelStatus, keyRow, swRow);

    // 3. 一键生成按钮 + 快捷标签 + 六段式编辑区
    const outBox = document.createElement("div");
    outBox.className = "h3u-box";

    const genBtn = document.createElement("button");
    genBtn.className = "h3u-btn h3u-btn-primary";
    genBtn.style.width = "100%";
    genBtn.style.padding = "8px 12px";
    genBtn.textContent = "✨ 看图自动分析并生成六段式提示词";

    const status = document.createElement("div");
    status.className = "h3u-desc";
    status.textContent = "外部视觉模型 0 显存运行 · 自动读取节点②参考图与裁剪音视频";

    const tagRow = document.createElement("div");
    tagRow.className = "h3u-row";
    const sixArea = document.createElement("textarea");
    sixArea.className = "h3u-textarea h3u-textarea-lg";
    sixArea.placeholder = "点击上方按钮自动生成标准六段式英文导演提示词（也可随时手动编辑微调）...";
    sixArea.oninput = () => {
        if (wSix) wSix.value = sixArea.value;
    };

    [
        ["图1", "<Picture 1>"],
        ["图2", "<Picture 2>"],
        ["图3", "<Picture 3>"],
        ["视频1", "<Video 1>"],
        ["音频1", "<Audio 1>"],
        ["对白标签", "<d>台词内容</d>"],
    ].forEach(([lbl, txt]) => {
        const b = document.createElement("button");
        b.className = "h3u-btn h3u-btn-sm";
        b.textContent = `＋${lbl}`;
        b.onclick = () => {
            sixArea.value = (sixArea.value ? sixArea.value + " " : "") + txt;
            if (wSix) wSix.value = sixArea.value;
        };
        tagRow.appendChild(b);
    });

    outBox.append(genBtn, status, tagRow, sixArea);
    root.append(reqBox, apiBox, outBox);

    genBtn.onclick = async () => {
        genBtn.disabled = true;
        status.textContent = "⏳ 正在分析参考图并编排六段式导演提示词...";
        try {
            let manifest = { images: [], videos: [], audios: [] };
            let sceneMode = "文戏";
            let creationMode = "自由全能导演";
            let durationSec = 5.0;
            let categoryCode = "omni_ref";

            const mediaIn = (node.inputs || []).find((i) => i.name === "媒体规格总线");
            if (mediaIn && mediaIn.link != null) {
                const link = app.graph.links[mediaIn.link];
                const src = link ? app.graph.getNodeById(link.origin_id) : null;
                if (src) {
                    const mw = findWidget(src, "media_manifest_json");
                    if (mw?.value) {
                        try {
                            manifest = JSON.parse(mw.value);
                        } catch {}
                    }
                    sceneMode = findWidget(src, "剧情节奏")?.value || sceneMode;
                    creationMode = findWidget(src, "创作玩法")?.value || creationMode;
                    durationSec = parseFloat(findWidget(src, "生成秒数")?.value || 5.0);
                }
            }
            const modelIn = (node.inputs || []).find((i) => i.name === "模型总线参考");
            if (modelIn && modelIn.link != null) {
                const link = app.graph.links[modelIn.link];
                const src = link ? app.graph.getNodeById(link.origin_id) : null;
                const catVal = src ? findWidget(src, "任务分类")?.value || "" : "";
                if (catVal.includes("首尾帧")) categoryCode = "fl2va";
                else if (catVal.includes("数字人")) categoryCode = "digital_human";
                else if (catVal.includes("MV")) categoryCode = "mv";
            }

            const res = await api.fetchApi("/h3_omni/generate_prompt", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    user_request: wReq?.value || "",
                    vlm_provider: wProv?.value || "",
                    api_base_url: wUrl?.value || "",
                    api_key: wKey?.value || "",
                    vlm_model: wModel?.value || "",
                    session_id: wProj?.value || "默认项目",
                    inherit_continuation_anchor: !!wInherit?.value,
                    manifest,
                    scene_mode: sceneMode,
                    creation_mode: creationMode,
                    duration_sec: durationSec,
                    category_code: categoryCode,
                }),
            });
            const data = await res.json();
            if (data.ok && data.prompt) {
                sixArea.value = data.prompt;
                if (wSix) wSix.value = data.prompt;
                if (wLock) wLock.value = true;
                lockTgl.sync();
                status.textContent = data.warning
                    ? `⚠ ${data.warning}`
                    : `✅ 已生成（${data.backend}），已自动锁定，可直接运行采样`;
            } else {
                status.textContent = `❌ 失败：${data.error || "未知错误"}`;
            }
        } catch (err) {
            status.textContent = `❌ 请求异常：${err.message}`;
        } finally {
            genBtn.disabled = false;
        }
    };

    node._h3SyncUi = () => {
        applyUnifiedNodeTheme(node);
        reqArea.value = wReq?.value || "";
        provSel.sync();
        updateKeyApplyBtn(wProv?.value || provSel.select.value);
        urlInp.value = wUrl?.value || "";
        keyInp.value = wKey?.value || "";
        modelInp.value = wModel?.value || "";
        projInp.value = wProj?.value || "默认项目";
        sixArea.value = wSix?.value || "";
        lockTgl.sync();
        inhTgl.sync();
    };

    const applyPromptUpdate = (detail) => {
        if (!detail) return;
        if (!detail.status_only && detail.prompt) {
            sixArea.value = detail.prompt;
            if (wSix) wSix.value = detail.prompt;
        }
        status.textContent = detail.warning
            ? `⚠ ${detail.warning}`
            : detail.status_only
            ? `🎬 ${detail.backend || "自动连拍进行中"}`
            : `✅ 六段式已自动生成（${detail.backend || "视觉模型"}），已送入节点④采样`;
        if (node._h3AutoFit) node._h3AutoFit();
    };

    prompterHandlers.set(String(node.id), applyPromptUpdate);
    const origRemP = node.onRemoved;
    node.onRemoved = function () {
        prompterHandlers.delete(String(node.id));
        if (origRemP) origRemP.apply(this, arguments);
    };

    const origExecP = node.onExecuted;
    node.onExecuted = function (output) {
        if (origExecP) origExecP.apply(this, arguments);
        if (output?.generated_prompt?.[0]) {
            applyPromptUpdate({
                prompt: output.generated_prompt[0],
                backend: output.vlm_backend?.[0] || "",
            });
        }
    };

    mountAutoFitDomWidget(node, domName, root, 480, 560);
    node._h3SyncUi();
    if (node._h3AutoFit) node._h3AutoFit();

    fetchAssets().then((data) => {
        if (data?.vlm_presets) {
            vlmPresets = data.vlm_presets;
            updateKeyApplyBtn(wProv?.value || provSel.select.value);
        }
    });
}

/* ============================================================================
 * 节点 ④：实时预览与无限续接采样（电影监看器置顶 + 一键急停 + 全定制无割裂）
 * ========================================================================== */
const livePreviewHandlers = new Map();

function attachLiveSampler(node) {
    if (node._h3Mounted) return;
    node._h3Mounted = true;
    applyUnifiedNodeTheme(node);

    const domName = "h3_unified_sampler";
    const wRun = findWidget(node, "运行模式");
    const wPreset = findWidget(node, "采样预设");
    const wSeed = findWidget(node, "随机种子");
    const wPreview = findWidget(node, "开启实时预览");
    const wOverlap = findWidget(node, "续接重叠帧数");
    const wRgb = findWidget(node, "防偏色3D光度锚定");
    const wRgbStr = findWidget(node, "光度锚定强度");
    const wRamp = findWidget(node, "过渡平滑帧数");
    const w21d = findWidget(node, "防斑驳21D闭环纠偏");
    const wRefV2 = findWidget(node, "持久化身份刷新");
    const wSteps = findWidget(node, "自定义步数");
    const wSamp = findWidget(node, "自定义采样器");
    const wSched = findWidget(node, "自定义调度器");
    const wVShift = findWidget(node, "自定义视频偏移");
    const wAShift = findWidget(node, "自定义音频偏移");

    const root = document.createElement("div");
    root.className = "h3u-root";

    // 1. 置顶电影监看器 + 进度条 + 急停按钮
    const monBox = document.createElement("div");
    monBox.className = "h3u-box";

    const monitor = document.createElement("div");
    monitor.className = "h3u-monitor";
    const imgEl = document.createElement("img");
    imgEl.className = "h3u-monitor-img";
    imgEl.style.display = "none";

    const placeholder = document.createElement("div");
    placeholder.style.textAlign = "center";
    placeholder.style.padding = "16px";
    placeholder.innerHTML = `
        <div style="font-size:20px;margin-bottom:4px;">🎥</div>
        <div style="font-weight:600;color:#dce6f8;margin-bottom:3px;">实时监看预览小窗</div>
        <div class="h3u-desc">每一步去噪实时刷新多帧动态 · 不满意随时点击下方秒停</div>
    `;

    const hudTL = document.createElement("div");
    hudTL.className = "h3u-hud-tl";
    hudTL.innerHTML = `<span class="h3u-dot"></span>待命中`;
    const hudTR = document.createElement("div");
    hudTR.className = "h3u-hud-tr";
    hudTR.textContent = "预计剩余 --";
    monitor.append(imgEl, placeholder, hudTL, hudTR);

    const prog = document.createElement("div");
    prog.className = "h3u-prog";
    const progFill = document.createElement("div");
    progFill.className = "h3u-prog-fill";
    prog.appendChild(progFill);

    const stopBtn = document.createElement("button");
    stopBtn.className = "h3u-btn h3u-btn-danger";
    stopBtn.style.width = "100%";
    stopBtn.style.padding = "8px 10px";
    stopBtn.textContent = "⏹ 立即停止采样并更换需求（不破坏已续接历史）";
    stopBtn.onclick = async () => {
        hudTL.innerHTML = `<span class="h3u-dot h3u-dot-rec"></span>正在安全中止...`;
        try {
            await api.fetchApi("/h3_omni/early_stop", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason: "用户点击监看窗停止采样" }),
            });
            await api.interrupt();
            hudTL.innerHTML = `<span class="h3u-dot h3u-dot-rec"></span>已停止 · 可直接更换需求`;
        } catch (err) {
            hudTL.textContent = `已中止 (${err.message})`;
        }
    };
    monBox.append(monitor, prog, stopBtn);

    // 2. 运行模式 + 采样策略 + 种子
    const ctrlBox = document.createElement("div");
    ctrlBox.className = "h3u-box";
    const runSeg = mkSegmented("运行与续接模式", wRun, {
        "全新首段": "全新首段",
        "无缝续接 (接当前选中段)": "无缝续接",
        "重拍当前选中段": "重拍本段",
    });

    const rowPreset = document.createElement("div");
    rowPreset.className = "h3u-grid2";
    const presetSel = mkSelect("采样策略预设", wPreset);

    const seedField = document.createElement("div");
    seedField.className = "h3u-field";
    seedField.innerHTML = `<span class="h3u-label">随机种子 (0=每次随机)</span>`;
    const seedRow = document.createElement("div");
    seedRow.className = "h3u-row";
    seedRow.style.flexWrap = "nowrap";
    const seedInp = document.createElement("input");
    seedInp.type = "number";
    seedInp.className = "h3u-input";
    seedInp.min = "0";
    seedInp.oninput = () => {
        if (wSeed) wSeed.value = Math.max(0, parseInt(seedInp.value || "0", 10));
    };
    const randBtn = document.createElement("button");
    randBtn.className = "h3u-btn h3u-btn-sm";
    randBtn.textContent = "随机";
    randBtn.onclick = () => {
        const v = Math.floor(Math.random() * 2147483647);
        seedInp.value = String(v);
        if (wSeed) wSeed.value = v;
    };
    seedRow.append(seedInp, randBtn);
    seedField.appendChild(seedRow);
    rowPreset.append(presetSel.el, seedField);

    // 防偏色核心开关
    const guardGrid = document.createElement("div");
    guardGrid.className = "h3u-grid2";
    const prevTgl = mkToggle("开启实时预览", wPreview);
    const rgbTgl = mkToggle("3D 光度防偏色", wRgb);
    const d21Tgl = mkToggle("21D 闭环防斑驳", w21d);
    const refTgl = mkToggle("持久化身份刷新", wRefV2);
    guardGrid.append(prevTgl.el, rgbTgl.el, d21Tgl.el, refTgl.el);

    const ovSld = mkSlider("无缝续接重叠帧数（推荐 39 帧）", wOverlap, 17, 90, 1, "帧");
    ctrlBox.append(runSeg.el, rowPreset, guardGrid, ovSld.el);

    // 3. 高级微调（默认折叠，清爽无杂乱）
    const adv = document.createElement("details");
    adv.className = "h3u-details";
    const advSum = document.createElement("summary");
    advSum.textContent = "高级设置：自定义采样器 / 步数 / 偏移 / 防偏色强度";
    const advBody = document.createElement("div");
    advBody.className = "h3u-details-body";

    const g1 = document.createElement("div");
    g1.className = "h3u-grid2";
    const sRgbStr = mkSlider("光度锚定强度", wRgbStr, 0, 1.0, 0.05, "");
    const sRamp = mkSlider("过渡平滑帧数", wRamp, 1, 12, 1, "帧");
    g1.append(sRgbStr.el, sRamp.el);

    const g2 = document.createElement("div");
    g2.className = "h3u-grid2";
    const sSamp = mkSelect("自定义采样器", wSamp);
    const sSched = mkSelect("自定义调度器", wSched);
    g2.append(sSamp.el, sSched.el);

    const sSteps = mkSlider("自定义采样步数", wSteps, 1, 50, 1, "步");
    const g3 = document.createElement("div");
    g3.className = "h3u-grid2";
    const sVShift = mkSlider("视频流偏移", wVShift, 0.5, 20.0, 0.5, "");
    const sAShift = mkSlider("音频流偏移", wAShift, 0.5, 8.0, 0.5, "");
    g3.append(sVShift.el, sAShift.el);

    advBody.append(g1, g2, sSteps.el, g3);
    adv.append(advSum, advBody);

    root.append(monBox, ctrlBox, adv);

    let frames = [];
    let fIdx = 0;
    const timer = setInterval(() => {
        if (frames.length > 1 && imgEl.style.display !== "none") {
            fIdx = (fIdx + 1) % frames.length;
            imgEl.src = frames[fIdx];
        }
    }, 260);

    const origRem = node.onRemoved;
    node.onRemoved = function () {
        clearInterval(timer);
        livePreviewHandlers.delete(String(node.id));
        if (origRem) origRem.apply(this, arguments);
    };

    livePreviewHandlers.set(String(node.id), (detail) => {
        const curStep = Number(detail.step || 0);
        const totSteps = Math.max(1, Number(detail.total_steps || 1));
        const pct = Math.min(100, Math.round((curStep / totSteps) * 100));
        progFill.style.width = `${curStep === 0 ? 12 : pct}%`;
        const dec = detail.decoder_mode === "TAEH3" ? "TAEH3 解码" : (detail.decoder_mode || "实时预览");
        if (curStep > 0) {
            hudTL.innerHTML = `<span class="h3u-dot h3u-dot-rec"></span>第 ${curStep}/${totSteps} 步 · ${dec}`;
            const etaTxt = Number(detail.eta_sec) > 0 ? ` · 剩 ${detail.eta_sec}s` : "";
            hudTR.textContent = `${detail.scene_label || ""}${etaTxt}`;
        } else {
            hudTL.innerHTML = `<span class="h3u-dot h3u-dot-rec"></span>${dec}`;
            hudTR.textContent = `${detail.scene_label || "准备中..."}`;
            if (imgEl.style.display === "none") {
                placeholder.innerHTML = `
                    <div style="font-size:20px;margin-bottom:4px;">⚡</div>
                    <div style="font-weight:600;color:#4ce0d2;font-size:12px;">${detail.scene_label || "正在启动引擎..."}</div>
                    <div style="font-size:10.5px;margin-top:3px;color:#7fa3a0;">实时进度推进中，不满意随时点击下方停止按钮</div>
                `;
            }
        }
        if (detail.frames && detail.frames.length) {
            frames = detail.frames;
            fIdx = 0;
            imgEl.src = frames[0];
            imgEl.style.display = "block";
            placeholder.style.display = "none";
        }
    });

    const sanitizeSamplerWidgets = () => {
        const fixEnum = (w, fallback) => {
            if (!w) return;
            const vals = w.options?.values || [];
            if (vals.length && !vals.includes(w.value)) w.value = fallback;
        };
        const fixInt = (w, min, max, fallback) => {
            if (!w) return;
            const v = typeof w.value === "boolean" ? NaN : parseInt(w.value, 10);
            if (!Number.isFinite(v) || v < min || v > max) w.value = fallback;
            else w.value = v;
        };
        const fixFloat = (w, min, max, fallback) => {
            if (!w) return;
            const v = typeof w.value === "boolean" ? NaN : parseFloat(w.value);
            if (!Number.isFinite(v) || v < min || v > max) w.value = fallback;
            else w.value = v;
        };
        const fixBool = (w, fallback) => {
            if (!w) return;
            if (typeof w.value !== "boolean") w.value = fallback;
        };

        fixEnum(wRun, "全新首段");
        fixEnum(wPreset, "自动适配文武戏");
        fixInt(wSeed, 0, Number.MAX_SAFE_INTEGER, 0);
        fixBool(wPreview, true);
        fixInt(wOverlap, 17, 90, 39);
        fixBool(wRgb, true);
        fixFloat(wRgbStr, 0.0, 1.0, 1.0);
        fixInt(wRamp, 1, 12, 4);
        fixBool(w21d, true);
        fixBool(wRefV2, true);
        fixInt(wSteps, 1, 50, 20);
        fixEnum(wSamp, "res_multistep");
        fixEnum(wSched, "simple");
        fixFloat(wVShift, 0.5, 20.0, 10.0);
        fixFloat(wAShift, 0.5, 8.0, 3.0);
    };

    node._h3SyncUi = () => {
        applyUnifiedNodeTheme(node);
        sanitizeSamplerWidgets();
        runSeg.sync();
        presetSel.sync();
        seedInp.value = String(Number.isFinite(Number(wSeed?.value)) ? Number(wSeed.value) : 0);
        prevTgl.sync();
        rgbTgl.sync();
        d21Tgl.sync();
        refTgl.sync();
        ovSld.sync();
        sRgbStr.sync();
        sRamp.sync();
        sSamp.sync();
        sSched.sync();
        sSteps.sync();
        sVShift.sync();
        sAShift.sync();
    };

    adv.addEventListener("toggle", () => {
        if (node._h3AutoFit) node._h3AutoFit();
    });

    mountAutoFitDomWidget(node, domName, root, 480, 580);
    node._h3SyncUi();
    if (node._h3AutoFit) node._h3AutoFit();
}

/* ============================================================================
 * 节点 ⑤：故事板与无缝导出台（全定制无割裂胶片流面板）
 * ========================================================================== */
function buildClipVideoUrl(clipPath) {
    if (!clipPath) return "";
    const norm = String(clipPath).replace(/\\/g, "/");
    const marker = "/output/";
    const idx = norm.toLowerCase().lastIndexOf(marker);
    if (idx >= 0) {
        const rel = norm.slice(idx + marker.length);
        const lastSlash = rel.lastIndexOf("/");
        const subfolder = lastSlash >= 0 ? rel.slice(0, lastSlash) : "";
        const filename = lastSlash >= 0 ? rel.slice(lastSlash + 1) : rel;
        return api.apiURL(
            `/view?filename=${encodeURIComponent(filename)}&subfolder=${encodeURIComponent(subfolder)}&type=output&t=${Date.now()}`
        );
    }
    return api.apiURL(`/h3_omni/clip_file?path=${encodeURIComponent(clipPath)}&t=${Date.now()}`);
}

function openVideoLightbox(items, startIndex = 0) {
    const valid = (items || []).filter((it) => it && it.clip_path);
    if (!valid.length) return;

    let curIdx = Math.max(0, Math.min(startIndex, valid.length - 1));
    const mask = document.createElement("div");
    mask.className = "h3u-modal-mask";

    const box = document.createElement("div");
    box.className = "h3u-modal-box";

    const head = document.createElement("div");
    head.className = "h3u-between";
    const titleEl = document.createElement("div");
    titleEl.style.fontWeight = "600";
    titleEl.style.fontSize = "13px";

    const closeBtn = document.createElement("button");
    closeBtn.className = "h3u-btn h3u-btn-danger h3u-btn-sm";
    closeBtn.textContent = "关闭 (ESC)";
    head.append(titleEl, closeBtn);

    const video = document.createElement("video");
    video.className = "h3u-modal-video";
    video.controls = true;
    video.autoplay = true;
    video.loop = true;

    const foot = document.createElement("div");
    foot.className = "h3u-between";
    const metaEl = document.createElement("span");
    metaEl.className = "h3u-desc";

    const nav = document.createElement("div");
    nav.className = "h3u-row";
    const prevBtn = document.createElement("button");
    prevBtn.className = "h3u-btn h3u-btn-sm";
    prevBtn.textContent = "⏮ 上一段";
    const nextBtn = document.createElement("button");
    nextBtn.className = "h3u-btn h3u-btn-sm";
    nextBtn.textContent = "⏭ 下一段";
    const dlLink = document.createElement("a");
    dlLink.className = "h3u-btn h3u-btn-primary h3u-btn-sm";
    dlLink.style.textDecoration = "none";
    dlLink.textContent = "⬇ 下载视频";
    nav.append(prevBtn, nextBtn, dlLink);
    foot.append(metaEl, nav);

    box.append(head, video, foot);
    mask.appendChild(box);
    document.body.appendChild(mask);

    const loadItem = (idx) => {
        curIdx = (idx + valid.length) % valid.length;
        const item = valid[curIdx];
        const url = buildClipVideoUrl(item.clip_path);
        titleEl.textContent = item.title || `第 ${curIdx + 1} 段预览`;
        metaEl.textContent = item.subtitle || item.clip_path;
        video.src = url;
        video.play().catch(() => {});
        dlLink.href = url;
        dlLink.download = item.filename || `H3_clip_${curIdx + 1}.mp4`;
        prevBtn.style.display = valid.length > 1 ? "inline-flex" : "none";
        nextBtn.style.display = valid.length > 1 ? "inline-flex" : "none";
    };

    const closeModal = () => {
        video.pause();
        mask.remove();
        window.removeEventListener("keydown", onKey);
    };
    const onKey = (e) => {
        if (e.key === "Escape") closeModal();
        else if (e.key === "ArrowLeft" && valid.length > 1) loadItem(curIdx - 1);
        else if (e.key === "ArrowRight" && valid.length > 1) loadItem(curIdx + 1);
    };

    prevBtn.onclick = () => loadItem(curIdx - 1);
    nextBtn.onclick = () => loadItem(curIdx + 1);
    closeBtn.onclick = closeModal;
    mask.onclick = (e) => {
        if (e.target === mask) closeModal();
    };
    window.addEventListener("keydown", onKey);
    loadItem(curIdx);
}

const storyboardRegistry = new Set();

function attachStoryboardHub(node) {
    if (node._h3Mounted) return;
    node._h3Mounted = true;
    applyUnifiedNodeTheme(node);

    const domName = "h3_unified_storyboard";
    const wAutoExp = findWidget(node, "自动无缝拼接导出");
    const wCross = findWidget(node, "段间淡入淡出帧数");
    const wMuxAud = findWidget(node, "回混无损驱动原音轨");
    const wPrefix = findWidget(node, "导出文件名前缀");
    const wFaceFix = findWidget(node, "开启远景人脸精修");
    const wFaceStr = findWidget(node, "人脸精修强度");
    const wUpscale = findWidget(node, "成片超分放大");

    const root = document.createElement("div");
    root.className = "h3u-root";

    // 故事板胶片卡片盒
    const boardBox = document.createElement("div");
    boardBox.className = "h3u-box";

    const bar = document.createElement("div");
    bar.className = "h3u-hero";
    const badge = document.createElement("span");
    badge.className = "h3u-pill h3u-pill-ok";
    badge.style.background = "rgba(5, 14, 14, 0.45)";
    badge.textContent = "故事板 · 0 段";
    const resetBtn = document.createElement("button");
    resetBtn.className = "h3u-btn h3u-btn-danger h3u-btn-sm";
    resetBtn.textContent = "清空";
    resetBtn.title = "清空当前故事板会话";
    bar.append(badge, resetBtn);

    const strip = document.createElement("div");
    strip.className = "h3u-filmstrip";
    boardBox.append(bar, strip);

    // 导出参数盒
    const expBox = document.createElement("div");
    expBox.className = "h3u-box";
    const tglGrid = document.createElement("div");
    tglGrid.className = "h3u-grid2";
    const autoTgl = mkToggle("采样后自动拼接导出", wAutoExp);
    const muxTgl = mkToggle("回混无损驱动原音轨", wMuxAud);
    tglGrid.append(autoTgl.el, muxTgl.el);

    const cfSld = mkSlider("段间平滑淡入淡出帧数", wCross, 0, 24, 1, "帧");

    const preField = document.createElement("div");
    preField.className = "h3u-field";
    preField.innerHTML = `<span class="h3u-label">导出成片文件名前缀</span>`;
    const preInp = document.createElement("input");
    preInp.className = "h3u-input";
    preInp.oninput = () => {
        if (wPrefix) wPrefix.value = preInp.value;
    };
    preField.appendChild(preInp);

    const exportBtn = document.createElement("button");
    exportBtn.className = "h3u-btn h3u-btn-primary";
    exportBtn.style.width = "100%";
    exportBtn.style.padding = "8px 12px";
    exportBtn.textContent = "🎬 一键无缝拼接并导出完整 MP4";

    const msg = document.createElement("div");
    msg.className = "h3u-desc";

    const playMasterBtn = document.createElement("button");
    playMasterBtn.type = "button";
    playMasterBtn.className = "h3u-btn h3u-btn-sm";
    playMasterBtn.style.display = "none";
    playMasterBtn.style.width = "100%";
    playMasterBtn.textContent = "▶ 点开观看已导出的完整拼接成片";
    let lastMasterPath = "";
    playMasterBtn.onclick = () => {
        if (lastMasterPath) {
            openVideoLightbox([{ clip_path: lastMasterPath, title: `完整无缝拼接成片 · 项目「${currentSession}」`, subtitle: lastMasterPath }], 0);
        }
    };

    const refineBox = document.createElement("div");
    refineBox.className = "h3u-box";
    const refineHead = document.createElement("div");
    refineHead.className = "h3u-between";
    const refineTitle = document.createElement("span");
    refineTitle.className = "h3u-label";
    refineTitle.style.marginBottom = "0";
    refineTitle.textContent = "画质精修（定稿后开启 · 不重跑采样直接出高清）";
    const faceTgl = mkToggle("远景人脸精修", wFaceFix);
    refineHead.append(refineTitle, faceTgl.el);

    const refineGrid = document.createElement("div");
    refineGrid.className = "h3u-grid2";
    const faceStrSld = mkSlider("人脸精修强度", wFaceStr, 0.1, 1.0, 0.05, "");
    const upscaleSel = mkSelect("成片超分放大", wUpscale, [
        "关闭 (原始分辨率)",
        "1.5× 高清增强",
        "2.0× 超清放大 (1080P/2K)",
        "1.5× 瞬时锐化 (GPU 3秒免模型)",
    ]);
    refineGrid.append(faceStrSld.el, upscaleSel.el);
    refineBox.append(refineHead, refineGrid);

    expBox.append(tglGrid, cfSld.el, preField, exportBtn, playMasterBtn, msg);
    root.append(boardBox, refineBox, expBox);

    let currentSession = "默认项目";

    function renderOverview(overview) {
        if (!overview) return;
        currentSession = overview.session_id || currentSession;
        const segs = overview.segments || [];
        badge.textContent = `项目「${currentSession}」· ${segs.length} 段${overview.has_root_anchor ? " · 防偏色根锚已锁" : ""}`;
        strip.innerHTML = "";
        if (!segs.length) {
            const em = document.createElement("div");
            em.className = "h3u-empty";
            em.textContent = "尚未生成片段 · 首段完成后点击任意卡片即可从中续接或重拍";
            strip.appendChild(em);
            return;
        }
        segs.forEach((seg, idx) => {
            const isSel = seg.id === overview.selected_segment_id;
            const card = document.createElement("div");
            card.className = `h3u-card h3u-film-card ${isSel ? "active" : ""}`;

            const tw = document.createElement("div");
            tw.className = "h3u-thumb-wrap";
            tw.style.height = "80px";
            if (seg.thumbnail) {
                const img = document.createElement("img");
                img.className = "h3u-thumb";
                img.src = seg.thumbnail;
                tw.appendChild(img);
            }
            const tag = document.createElement("span");
            tag.className = "h3u-float-tag";
            tag.textContent = `#${idx + 1} · ${Number(seg.duration_sec || 0).toFixed(1)}s`;
            const del = document.createElement("button");
            del.className = "h3u-float-del";
            del.textContent = "×";
            del.title = "删除该段";
            del.onclick = async (e) => {
                e.stopPropagation();
                const res = await api.fetchApi("/h3_omni/storyboard/action", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ session_id: currentSession, action: "delete", segment_id: seg.id }),
                });
                renderOverview(await res.json());
            };
            const fmtElapsed = (sec) => {
                const s = Number(sec || 0);
                if (!Number.isFinite(s) || s <= 0) return "--";
                if (s < 60) return `${Math.round(s)}s`;
                const m = Math.floor(s / 60);
                const rem = Math.round(s % 60);
                return `${m}:${String(rem).padStart(2, "0")}`;
            };

            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "h3u-float-play";
            playBtn.textContent = "▶";
            playBtn.title = "点击播放该片段（带原生音轨）";
            playBtn.onclick = (e) => {
                e.stopPropagation();
                const playlist = segs.map((s, sIdx) => {
                    const elTxt = fmtElapsed(s.gen_elapsed_sec);
                    const engTxt = s.engine_label ? ` · ${s.engine_label}` : "";
                    return {
                        clip_path: s.clip_path,
                        title: `第 ${sIdx + 1} 段 · ${s.duration_sec}s（种子 ${s.seed}）`,
                        subtitle: `耗时 ${elTxt}${engTxt} · 色偏 ${s.drift_metrics?.rgb_drift_after ?? 0} · ${s.clip_path || ""}`,
                        filename: `${currentSession}_seg${sIdx + 1}.mp4`,
                    };
                });
                openVideoLightbox(playlist, idx);
            };
            tw.ondblclick = (e) => {
                e.stopPropagation();
                playBtn.click();
            };
            tw.append(tag, del, playBtn);

            const dm = seg.drift_metrics || {};
            const elapsedStr = fmtElapsed(seg.gen_elapsed_sec);
            const isTela = String(seg.engine_label || "").includes("Tela");
            card.title = `第 ${idx + 1} 段 · 耗时 ${elapsedStr} · ${seg.engine_label || "原生"} · 种子 ${seg.seed} · 色偏 ${dm.rgb_drift_after ?? 0}（点击设为续接起点）`;

            // 底部极简单行图标栏：左侧 ⏱耗时 + ⚡引擎图标，右侧 ✓ 圆形续接起点状态（不换行、不拥挤）
            const metaRow = document.createElement("div");
            metaRow.className = "h3u-between";
            metaRow.style.marginTop = "2px";
            const leftMeta = document.createElement("span");
            leftMeta.className = "h3u-mono";
            leftMeta.style.fontSize = "11px";
            leftMeta.style.display = "inline-flex";
            leftMeta.style.alignItems = "center";
            leftMeta.style.gap = "4px";
            leftMeta.textContent = `${isTela ? "⚡" : "⏱"} ${elapsedStr}`;

            const checkDot = document.createElement("span");
            checkDot.className = `h3u-check-dot ${isSel ? "active" : ""}`;
            checkDot.textContent = "✓";
            checkDot.title = isSel ? "当前续接起点" : "点击设为续接起点";

            metaRow.append(leftMeta, checkDot);
            card.append(tw, metaRow);
            card.onclick = async () => {
                const res = await api.fetchApi("/h3_omni/storyboard/action", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ session_id: currentSession, action: "select", segment_id: seg.id }),
                });
                const ov = await res.json();
                renderOverview(ov);
                // 选中某段卡片时，自动把该段原本的六段式提示词回填到节点③，防止重拍 #1 时误用到 #2 的提示词！
                if (seg.prompt_text) {
                    prompterHandlers.forEach((h) =>
                        h({
                            prompt: seg.prompt_text,
                            backend: `已载入第 #${idx + 1} 段原提示词（可直接微调后点「重拍本段」）`,
                            warning: "",
                        })
                    );
                }
            };
            strip.appendChild(card);
        });
    }

    let isExporting = false;
    const origExportLabel = exportBtn.textContent;

    exportBtn.onclick = async () => {
        if (exportBtn.disabled || isExporting) return;
        const doFace = Boolean(wFaceFix?.value);
        const upMode = String(wUpscale?.value || "关闭 (原始分辨率)");
        isExporting = true;
        exportBtn.disabled = true;
        exportBtn.textContent = "⏳ 正在后台拼接与精修导出...";
        msg.textContent = doFace || !upMode.includes("关闭")
            ? "⏳ 正在执行无缝拼接 + 远景人脸精修 / 高清超分并导出 MP4..."
            : "⏳ 正在无缝拼接音画并导出 MP4...";
        try {
            const res = await api.fetchApi("/h3_omni/storyboard/action", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    session_id: currentSession,
                    action: "export",
                    crossfade_frames: parseInt(wCross?.value || 8, 10),
                    export_filename: `${wPrefix?.value || "H3全能成片"}_${currentSession}.mp4`,
                    enable_face_fix: doFace,
                    face_fix_strength: parseFloat(wFaceStr?.value || 0.75),
                    upscale_mode: upMode,
                }),
            });
            const d = await res.json();
            isExporting = false;
            if (d.ok && d.output_path) {
                lastMasterPath = d.output_path;
                playMasterBtn.style.display = "inline-flex";
                const segTxt = d.segment_count ? `${d.segment_count}段 · ` : "";
                const rep = d.refine_report ? ` · ${d.refine_report}` : "";
                msg.textContent = `✅ 导出成功（${segTxt}${d.total_duration_sec}秒${rep}）：${d.output_path}`;
            } else {
                msg.textContent = `❌ ${d.error || "导出失败"}`;
            }
        } catch (err) {
            isExporting = false;
            msg.textContent = `❌ 导出请求中断：${err?.message || err}`;
        } finally {
            isExporting = false;
            exportBtn.disabled = false;
            exportBtn.textContent = origExportLabel;
            if (node._h3AutoFit) node._h3AutoFit();
        }
    };

    node._onH3ExportProgress = (d) => {
        if (!d) return;
        if (d.session_id && d.session_id !== currentSession) return;
        if (d.done) {
            isExporting = false;
            exportBtn.disabled = false;
            exportBtn.textContent = origExportLabel;
            if (d.ok && d.output_path) {
                lastMasterPath = d.output_path;
                playMasterBtn.style.display = "inline-flex";
                const segTxt = d.segment_count ? `${d.segment_count}段 · ` : "";
                const rep = d.refine_report ? ` · ${d.refine_report}` : "";
                msg.textContent = `✅ 导出成功（${segTxt}${d.total_duration_sec}秒${rep}）：${d.output_path}`;
            } else if (d.error) {
                msg.textContent = `❌ ${d.error}`;
            }
            if (node._h3AutoFit) node._h3AutoFit();
            return;
        }
        // 仅在导出进行中刷新进度，防止滞后的 WebSocket 进度包把「✅ 导出成功」重新覆盖回「⏳ 正在完成 MP4 音画封装...」
        if (!isExporting || !d.message) return;
        msg.textContent = `⏳ ${d.message}`;
        if (node._h3AutoFit) node._h3AutoFit();
    };

    resetBtn.onclick = async () => {
        const res = await api.fetchApi("/h3_omni/storyboard/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ session_id: currentSession, action: "reset" }),
        });
        renderOverview(await res.json());
        msg.textContent = "已清空当前故事板会话。";
    };

    node._renderH3Storyboard = renderOverview;
    storyboardRegistry.add(node);

    const origExec = node.onExecuted;
    node.onExecuted = function (output) {
        if (origExec) origExec.apply(this, arguments);
        if (output?.storyboard_overview?.[0]) {
            try {
                renderOverview(JSON.parse(output.storyboard_overview[0]));
            } catch {}
        }
        if (output?.export_path?.[0]) {
            lastMasterPath = output.export_path[0];
            playMasterBtn.style.display = "inline-flex";
            msg.textContent = `✅ 成片已导出：${output.export_path[0]}`;
            if (node._h3AutoFit) node._h3AutoFit();
        }
    };

    const origRem = node.onRemoved;
    node.onRemoved = function () {
        storyboardRegistry.delete(node);
        if (origRem) origRem.apply(this, arguments);
    };

    node._h3SyncUi = () => {
        applyUnifiedNodeTheme(node);
        if (wFaceFix && typeof wFaceFix.value !== "boolean") wFaceFix.value = false;
        if (wFaceStr && !Number.isFinite(Number(wFaceStr.value))) wFaceStr.value = 0.75;
        if (wUpscale && !wUpscale.value) wUpscale.value = "关闭 (原始分辨率)";
        autoTgl.sync();
        muxTgl.sync();
        cfSld.sync();
        faceTgl.sync();
        faceStrSld.sync();
        upscaleSel.sync();
        preInp.value = wPrefix?.value || "H3全能成片";
    };

    mountAutoFitDomWidget(node, domName, root, 460, 390);
    node._h3SyncUi();
    renderOverview({ session_id: currentSession, segments: [], has_root_anchor: false });
    api.fetchApi(`/h3_omni/storyboard/${encodeURIComponent(currentSession)}`)
        .then((r) => r.json())
        .then((d) => {
            if (d && d.ok && Array.isArray(d.segments) && d.segments.length) renderOverview(d);
        })
        .catch(() => {});
    if (node._h3AutoFit) node._h3AutoFit();
}

/* ============================================================================
 * 扩展注册
 * ========================================================================== */
const ATTACHERS = {
    H3ModelLoraHub: attachModelLoraHub,
    H3OmniMediaSpecStudio: attachMediaSpecStudio,
    H3SixPartDirectorPrompter: attachDirectorPrompter,
    H3LivePreviewInfiniteSampler: attachLiveSampler,
    H3StoryboardExportHub: attachStoryboardHub,
};

app.registerExtension({
    name: "ComfyUI.H3OmniDirector.UnifiedPro",

    setup() {
        injectStyles();

        api.addEventListener("h3_omni_preview", (event) => {
            const detail = event.detail || {};
            const fn = livePreviewHandlers.get(String(detail.node_id));
            if (fn) fn(detail);
            else livePreviewHandlers.forEach((h) => h(detail));
        });

        api.addEventListener("h3_omni_prompt_update", (event) => {
            const detail = event.detail || {};
            const fn = prompterHandlers.get(String(detail.node_id));
            if (fn) fn(detail);
            else prompterHandlers.forEach((h) => h(detail));
        });

        api.addEventListener("h3_omni_storyboard_update", (event) => {
            const overview = event.detail;
            storyboardRegistry.forEach((n) => {
                if (typeof n._renderH3Storyboard === "function") n._renderH3Storyboard(overview);
            });
        });

        api.addEventListener("h3_omni_export_progress", (event) => {
            const detail = event.detail || {};
            storyboardRegistry.forEach((n) => {
                if (typeof n._onH3ExportProgress === "function") n._onH3ExportProgress(detail);
            });
        });

        api.addEventListener("h3_omni_cover_progress", (event) => {
            const detail = event.detail || {};
            const fn = coverProgressHandlers.get(String(detail.node_id));
            if (fn) fn(detail);
            else coverProgressHandlers.forEach((h) => h(detail));
        });
    },

    async beforeRegisterNodeDef(nodeType, nodeData) {
        const attach = ATTACHERS[nodeData?.name];
        if (!attach) return;

        chainMethod(nodeType.prototype, "onNodeCreated", function () {
            injectStyles();
            attach(this);
        });

        chainMethod(nodeType.prototype, "onConfigure", function () {
            applyUnifiedNodeTheme(this);
            if (typeof this._h3SyncUi === "function") this._h3SyncUi();
            if (typeof this._h3AutoFit === "function") this._h3AutoFit();
        });
    },

    nodeCreated(node) {
        const attach = ATTACHERS[node.comfyClass];
        if (attach) {
            injectStyles();
            attach(node);
        }
    },
});
