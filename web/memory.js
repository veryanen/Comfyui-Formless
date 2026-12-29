import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

function formatSize(mb) {
    if (!Number.isFinite(mb)) return "未知";
    if (mb >= 1024) {
        return `${(mb / 1024).toFixed(2)} GB`;
    }
    return `${mb.toFixed(0)} MB`;
}

// Four distinct usage bands; brightness still changes within each band.
// This makes both threshold crossings and cleanup at low usage visible.
const USAGE_COLOR_BANDS = [
    { min: 0.0, max: 0.4, from: [17, 139, 63], to: [74, 222, 128], fg: "#082d17" },
    { min: 0.4, max: 0.6, from: [250, 204, 21], to: [245, 158, 11], fg: "#3b2600" },
    { min: 0.6, max: 0.8, from: [249, 115, 22], to: [234, 88, 12], fg: "#2b1300" },
    { min: 0.8, max: 1.0, from: [220, 38, 38], to: [127, 29, 29], fg: "#ffffff" },
];

function getUsageColors(ratio) {
    if (!Number.isFinite(ratio)) return { bg: "rgb(100, 116, 139)", fg: "#ffffff" };
    const r = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
    const band = USAGE_COLOR_BANDS.find(item => r < item.max) || USAGE_COLOR_BANDS.at(-1);
    const t = (r - band.min) / (band.max - band.min);
    const [red, green, blue] = band.from.map((value, index) =>
        Math.round(value + (band.to[index] - value) * t)
    );
    return { bg: `rgb(${red}, ${green}, ${blue})`, fg: band.fg };
}

// Total usage is separate from the process-specific allocator pressure.
function getTotalUsageRatio(resource) {
    if (!resource?.supported || !Number.isFinite(resource.total_mb) || resource.total_mb <= 0 ||
        !Number.isFinite(resource.used_mb) || resource.used_mb < 0) return NaN;
    const value = Number.isFinite(resource.total_ratio) ? resource.total_ratio : resource.used_mb / resource.total_mb;
    return Math.min(1, Math.max(0, value));
}

function normalizeMonitor(data) {
    const valid = value => Number.isFinite(value) && value >= 0;
    const percent = value => valid(value) && value <= 100;
    const gpus = (Array.isArray(data?.gpus) ? data.gpus : []).map((gpu, index) => ({ gpu, index }))
        .filter(({ gpu }) => gpu.vram_total > 0 && valid(gpu.vram_used) && percent(gpu.vram_used_percent));
    const selected = gpus.reduce((best, item) => !best || item.gpu.vram_used_percent > best.gpu.vram_used_percent ? item : best, null);
    const mb = 1024 * 1024;
    return {
        vram: selected ? {
            supported: true, used_mb: selected.gpu.vram_used / mb, total_mb: selected.gpu.vram_total / mb,
            total_ratio: selected.gpu.vram_used_percent / 100,
            device_label: (data.gpus.length > 1 ? `GPU ${selected.index} ` : ""),
            device_count: data.gpus.length,
        } : null,
        ram: data?.ram_total > 0 && valid(data.ram_used) && percent(data.ram_used_percent) ? {
            supported: true, used_mb: data.ram_used / mb, total_mb: data.ram_total / mb,
            total_ratio: data.ram_used_percent / 100,
        } : null,
    };
}

function showToast(summary, detail, severity = "success") {
    if (app.extensionManager?.toast?.add) {
        app.extensionManager.toast.add({
            severity,
            summary,
            detail,
            life: 2500,
        });
        return;
    }

    const toast = document.createElement("div");
    toast.textContent = `${summary}：${detail}`;
    Object.assign(toast.style, {
        position: "fixed",
        top: "52px",
        right: "18px",
        zIndex: "99999",
        padding: "8px 14px",
        borderRadius: "8px",
        fontSize: "13px",
        color: "#fff",
        background: severity === "warn" ? "#b45309" : severity === "error" ? "#b91c1c" : "#0b8ce9",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.35)",
        transition: "opacity 0.25s ease",
    });
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 260);
    }, 2200);
}

// 注入与 ComfyUI 原生“运行”按钮一致的蓝色圆角独立样式
function injectStyles() {
    if (document.getElementById("formless-memory-styles")) return;
    const style = document.createElement("style");
    style.id = "formless-memory-styles";
    style.textContent = `
        .formless-memory-wrapper {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin: 0 4px;
            background: transparent;
            border: none;
            padding: 0;
        }
        .formless-memory-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 32px;
            height: 32px;
            padding: 0;
            margin: 0;
            border: none;
            border-radius: var(--border-radius, 8px);
            background-color: var(--p-primary-color, #0b8ce9);
            color: #ffffff;
            cursor: pointer;
            outline: none;
            flex-shrink: 0;
            transition: background-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
        }
        .formless-memory-btn:hover {
            background-color: #1c9cf6;
        }
        .formless-memory-btn:active {
            background-color: #0976c7;
            transform: scale(0.95);
        }
        .formless-memory-btn.formless-memory-meter-btn {
            background-color: var(--formless-memory-bg, #118b3f);
            color: var(--formless-memory-fg, #082d17);
            transition: background-color 0.15s ease, color 0.15s ease, filter 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
        }
        .formless-memory-btn.formless-memory-meter-btn:hover {
            background-color: var(--formless-memory-bg, #118b3f);
            filter: brightness(1.08);
        }
        .formless-memory-btn.formless-memory-meter-btn:active {
            background-color: var(--formless-memory-bg, #118b3f);
            filter: brightness(0.92);
            transform: scale(0.95);
        }
        .formless-memory-btn.is-cleaning {
            opacity: 0.6;
            pointer-events: none;
        }
        .formless-memory-btn svg {
            display: block;
            width: 16px;
            height: 16px;
            pointer-events: none;
        }
    `;
    document.head.appendChild(style);
}

// 与 ComfyUI 原生完全同源的官方 Lucide 图标（线性 1.8px 圆角风格）
// Lucide: cpu（清显存 VRAM）
const ICON_VRAM = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <rect width="16" height="16" x="4" y="4" rx="2"/>
  <rect width="6" height="6" x="9" y="9" rx="1"/>
  <path d="M15 2v2"/>
  <path d="M15 20v2"/>
  <path d="M2 15h2"/>
  <path d="M2 9h2"/>
  <path d="M20 15h2"/>
  <path d="M20 9h2"/>
  <path d="M9 2v2"/>
  <path d="M9 20v2"/>
</svg>`;

// Lucide: memory-stick（清内存 RAM）
const ICON_RAM = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
  <path d="M6 19v-3"/>
  <path d="M10 19v-3"/>
  <path d="M14 19v-3"/>
  <path d="M18 19v-3"/>
  <path d="M8 11V9"/>
  <path d="M16 11V9"/>
  <path d="M12 11V9"/>
  <path d="M2 15h20"/>
  <path d="M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1.1a2 2 0 0 0 0 3.837V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.1a2 2 0 0 0 0-3.837Z"/>
</svg>`;

app.registerExtension({
    name: "Formless.MemoryButtons",

    async setup() {
        if (document.getElementById("formless-memory-wrapper")) return;
        injectStyles();

        let isRunning = false;
        let isFetchingStats = false;
        let lastFetchTime = 0;
        const latestStats = { vram: null, ram: null };
        let latestMonitor = { vram: null, ram: null, at: -Infinity };

        const DEFAULT_VRAM_TOOLTIP = "Formless Studio · 释放显存（卸载模型 + 深度清空 VRAM）";
        const DEFAULT_RAM_TOOLTIP = "Formless Studio · 释放内存（清空节点缓存 + 强制回收系统 RAM）";

        function createButton(svg, tooltip, mode, extraClass = "") {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = extraClass ? `formless-memory-btn ${extraClass}` : "formless-memory-btn";
            btn.title = tooltip;
            btn.setAttribute("aria-label", tooltip);
            btn.innerHTML = svg;
            btn.addEventListener("click", () => triggerClean(mode, btn));
            return btn;
        }

        const vramBtn = createButton(
            ICON_VRAM,
            DEFAULT_VRAM_TOOLTIP,
            "vram",
            "formless-memory-meter-btn"
        );
        const ramBtn = createButton(
            ICON_RAM,
            DEFAULT_RAM_TOOLTIP,
            "ram",
            "formless-memory-meter-btn"
        );

        function applyVramVisual(vram) {
            if (!vram) return;
            const ratio = getTotalUsageRatio(vram);
            const { bg, fg } = getUsageColors(ratio);
            vramBtn.style.setProperty("--formless-memory-bg", bg);
            vramBtn.style.setProperty("--formless-memory-fg", fg);
            const poolScope = vram.device_count > 1 ? "（各卡合计）" : "";
            const tip = Number.isFinite(ratio)
                ? `Formless Studio · 释放显存（${vram.device_label || ""}显存占用 ${Math.round(ratio * 100)}%：${formatSize(vram.used_mb)} / ${formatSize(vram.total_mb)}；ComfyUI PyTorch 显存池${poolScope} ${formatSize(vram.reserved_mb)}）`
                : `${DEFAULT_VRAM_TOOLTIP}（暂时无法读取总显存占用）`;
            vramBtn.title = tip;
            vramBtn.setAttribute("aria-label", tip);
        }

        function applyRamVisual(ram) {
            if (!ram) return;
            const ratio = getTotalUsageRatio(ram);
            const { bg, fg } = getUsageColors(ratio);
            ramBtn.style.setProperty("--formless-memory-bg", bg);
            ramBtn.style.setProperty("--formless-memory-fg", fg);
            const tip = Number.isFinite(ratio)
                ? `Formless Studio · 释放内存（系统内存占用 ${Math.round(ratio * 100)}%：${formatSize(ram.used_mb)} / ${formatSize(ram.total_mb)}；ComfyUI 进程内存 ${formatSize(ram.process_mb)}）`
                : `${DEFAULT_RAM_TOOLTIP}（暂时无法读取系统内存占用）`;
            ramBtn.title = tip;
            ramBtn.setAttribute("aria-label", tip);
        }

        function applyStats(data) {
            if (!data) return;
            if (data.vram) latestStats.vram = data.vram;
            if (data.ram) latestStats.ram = data.ram;
            const fresh = Date.now() - latestMonitor.at < 60000;
            const vram = fresh && latestMonitor.vram ? { ...latestStats.vram, ...latestMonitor.vram } : latestStats.vram;
            const ram = fresh && latestMonitor.ram ? { ...latestStats.ram, ...latestMonitor.ram } : latestStats.ram;
            applyVramVisual(vram);
            applyRamVisual(ram);
        }

        async function refreshStats(force = false) {
            if (isFetchingStats || (document.hidden && !force)) return;
            const now = Date.now();
            if (!force && now - lastFetchTime < 400) return;

            isFetchingStats = true;
            lastFetchTime = now;
            try {
                const res = await api.fetchApi("/formless/memory/stats");
                if (!res.ok) return;
                const data = await res.json();
                if (data.status === "ok") {
                    applyStats(data);
                }
            } catch {
                // 后端重启或短暂断连时静默忽略，等待下一次轮询恢复
            } finally {
                isFetchingStats = false;
            }
        }

        async function triggerClean(mode, btnEl) {
            if (isRunning) return;
            isRunning = true;
            btnEl.classList.add("is-cleaning");
            vramBtn.disabled = ramBtn.disabled = true;
            btnEl.setAttribute("aria-busy", "true");

            try {
                const res = await api.fetchApi(`/formless/memory/${mode}`, { method: "POST" });
                const data = await res.json();

                applyStats(data);

                if (data.status === "busy") {
                    showToast("清理提示", data.message, "warn");
                } else if (data.status === "ok") {
                    const label = mode === "vram" ? "显存" : "内存";
                    const currentLabel = mode === "vram" ? "当前 PyTorch 显存池" : "当前 ComfyUI 进程内存";
                    const detail =
                        data.freed_mb > 1
                            ? `已释放 ${formatSize(data.freed_mb)}（${currentLabel} ${formatSize(data.current_mb)}）`
                            : `清理完成（${currentLabel} ${formatSize(data.current_mb)}）`;
                    showToast(`${label}清理`, detail, "success");
                } else {
                    showToast("清理失败", data.message || "未知错误", "error");
                }
            } catch (err) {
                showToast("清理失败", err.message || "请求后端异常", "error");
            } finally {
                btnEl.classList.remove("is-cleaning");
                vramBtn.disabled = ramBtn.disabled = false;
                btnEl.removeAttribute("aria-busy");
                isRunning = false;
                refreshStats(true);
            }
        }

        const wrapper = document.createElement("div");
        wrapper.id = "formless-memory-wrapper";
        wrapper.className = "formless-memory-wrapper";

        wrapper.appendChild(vramBtn);
        wrapper.appendChild(ramBtn);

        // Follow the translation toggle when the toolbar renders or is rebuilt.
        function mountButtons() {
            const translation = document.getElementById("toggle-translation-button");
            if (translation?.isConnected) {
                if (wrapper.nextElementSibling !== translation) translation.before(wrapper);
                return;
            }
            if (wrapper.isConnected) return;
            const anchor = app.menu?.settingsGroup?.element;
            if (anchor?.isConnected) {
                anchor.before(wrapper);
                return;
            }
            const container = document.querySelector(".comfyui-menu-right") ||
                document.querySelector(".comfyui-menu");
            container?.prepend(wrapper);
        }
        mountButtons();
        let mountRaf = 0;
        const scheduleMount = () => {
            if (mountRaf) return;
            mountRaf = requestAnimationFrame(() => {
                mountRaf = 0;
                mountButtons();
            });
        };
        const toolbarObserver = new MutationObserver(scheduleMount);
        toolbarObserver.observe(document.body, { childList: true, subtree: true });

        // 初始状态立即同步一次显存与内存颜色
        refreshStats(true);

        // 定时轻量轮询显存与内存占用（页面切到后台时自动暂停）
        setInterval(() => {
            if (!document.hidden) {
                refreshStats(false);
            }
        }, 1500);

        document.addEventListener("visibilitychange", () => {
            if (!document.hidden) {
                refreshStats(true);
            }
        });

        // 监听任务执行生命周期事件，出图过程和结束后第一时间刷新按钮颜色
        if (api?.addEventListener) {
            // Use the same values and sample time as the adjacent Crystools bar.
            api.addEventListener("crystools.monitor", event => {
                latestMonitor = { ...normalizeMonitor(event?.detail), at: Date.now() };
                applyStats({});
            });
            api.addEventListener("reconnected", () => {
                latestMonitor = { vram: null, ram: null, at: -Infinity };
                refreshStats(true);
            });
            for (const evt of [
                "execution_start",
                "executed",
                "execution_success",
                "execution_interrupted",
                "execution_error",
            ]) {
                api.addEventListener(evt, () => refreshStats(false));
            }
        }
    },
});
