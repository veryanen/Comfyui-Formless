/**
 * Formless CleanLinks - Main Extension Entry
 *
 * Integrated into Comfyui-Formless:
 * - Native-style borderless circular toolbar buttons mounted beside Formless memory buttons
 * - ComfyUI Settings panel options
 * - Canvas right-click context menu items
 * - Keyboard shortcuts (Alt+L layout, Alt+O orthogonal, Alt+H highlight, Alt+Z undo layout)
 */

import { app } from "../../scripts/app.js";
import {
    autoLayoutGraph,
    getSelectedNodes,
    hasLayoutUndo,
    undoLastLayout,
} from "./clean_links_layout.mjs";
import { DEFAULT_CONFIG, installLinkRenderer } from "./clean_links_renderer.mjs";

const STORAGE_KEY = "Formless.CleanLinks.Config";

function loadConfig() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
        }
    } catch {
        // ignore storage errors
    }
    return { ...DEFAULT_CONFIG };
}

function saveConfig(cfg) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
        // ignore storage errors
    }
}

function showToast(message) {
    if (app.extensionManager?.toast?.add) {
        app.extensionManager.toast.add({
            severity: "info",
            summary: "Formless Studio 连线整理",
            detail: message,
            life: 1800,
        });
        return;
    }

    let container = document.getElementById("formless-clean-links-toast");
    if (!container) {
        container = document.createElement("div");
        container.id = "formless-clean-links-toast";
        Object.assign(container.style, {
            position: "fixed",
            top: "54px",
            left: "50%",
            transform: "translateX(-50%)",
            background: "#0a1818",
            color: "#ebf5f4",
            border: "1px solid #1b3b3a",
            borderRadius: "999px",
            padding: "6px 15px",
            fontSize: "12px",
            fontFamily: '"Inter", "Microsoft YaHei", "PingFang SC", -apple-system, sans-serif',
            boxShadow: "0 10px 28px rgba(0, 0, 0, 0.55)",
            zIndex: "99999",
            pointerEvents: "none",
            transition: "opacity 0.2s ease",
            opacity: "0",
        });
        document.body.appendChild(container);
    }

    container.textContent = message;
    container.style.opacity = "1";
    clearTimeout(container.__timer);
    container.__timer = setTimeout(() => {
        container.style.opacity = "0";
    }, 1800);
}

const ICONS = {
    layout: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="4" width="6" height="5" rx="1.2"/>
        <rect x="3" y="15" width="6" height="5" rx="1.2"/>
        <rect x="15" y="9.5" width="6" height="5" rx="1.2"/>
        <path d="M9 6.5h3v11H9M12 12h3"/>
    </svg>`,
    orthogonal: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="5" cy="18" r="2.2"/>
        <circle cx="19" cy="6" r="2.2"/>
        <path d="M7.2 18H12V6h4.8"/>
    </svg>`,
    highlight: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3v3M12 18v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M3 12h3M18 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>
        <circle cx="12" cy="12" r="3.2"/>
    </svg>`,
    chain: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="4.5" cy="12" r="2.3"/>
        <circle cx="12" cy="12" r="2.3"/>
        <circle cx="19.5" cy="12" r="2.3"/>
        <path d="M6.8 12h2.9M14.3 12h2.9"/>
    </svg>`,
    undo: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 14L4 9l5-5"/>
        <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>
    </svg>`,
};

function createTopToolbar(config, actions) {
    const existing = document.getElementById("formless-clean-links-toolbar");
    if (existing) existing.remove();

    const bar = document.createElement("div");
    bar.id = "formless-clean-links-toolbar";
    Object.assign(bar.style, {
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        padding: "0 2px",
        marginRight: "6px",
        background: "transparent",
        border: "none",
        fontFamily: "system-ui, -apple-system, sans-serif",
        userSelect: "none",
        pointerEvents: "auto",
        zIndex: "9990",
        flexShrink: "0",
    });

    let tooltip = document.getElementById("formless-clean-links-tooltip");
    if (!tooltip) {
        tooltip = document.createElement("div");
        tooltip.id = "formless-clean-links-tooltip";
        Object.assign(tooltip.style, {
            position: "fixed",
            background: "#0a1818",
            color: "#ebf5f4",
            border: "1px solid #1b3b3a",
            borderRadius: "9px",
            padding: "4px 10px",
            fontSize: "11px",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            zIndex: "100000",
            opacity: "0",
            transition: "opacity 0.12s ease",
            boxShadow: "0 8px 20px rgba(0, 0, 0, 0.55)",
        });
        document.body.appendChild(tooltip);
    }

    const buttons = [];

    function makeCircleBtn(svgHtml, tipText, onClick, isActiveFn) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.innerHTML = svgHtml;
        btn.setAttribute("aria-label", tipText);
        Object.assign(btn.style, {
            width: "30px",
            height: "30px",
            borderRadius: "50%",
            border: "none",
            padding: "0",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            color: "#a1a1aa",
            background: "rgba(255, 255, 255, 0.06)",
            transition: "background 0.14s ease, color 0.14s ease",
            outline: "none",
        });

        btn.addEventListener("mouseenter", () => {
            const active = isActiveFn ? isActiveFn() : false;
            btn.style.background = active ? "#27a699" : "rgba(56, 201, 184, 0.16)";
            btn.style.color = "#ffffff";
            const rect = btn.getBoundingClientRect();
            tooltip.textContent = tipText;
            tooltip.style.left = `${rect.left + rect.width / 2}px`;
            tooltip.style.top = `${rect.bottom + 8}px`;
            tooltip.style.transform = "translateX(-50%)";
            tooltip.style.opacity = "1";
        });

        btn.addEventListener("mouseleave", () => {
            tooltip.style.opacity = "0";
            refreshStyles();
        });

        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            onClick();
            refreshStyles();
        });

        bar.appendChild(btn);
        buttons.push({ btn, isActiveFn });
        return btn;
    }

    function refreshStyles() {
        for (const { btn, isActiveFn } of buttons) {
            const active = isActiveFn ? isActiveFn() : false;
            btn.style.background = active
                ? "#1f8f83"
                : "rgba(56, 201, 184, 0.08)";
            btn.style.color = active ? "#effaf8" : "#8bb2ae";
        }
    }

    makeCircleBtn(
        ICONS.layout,
        "Formless Studio · 整理节点（有选中整理选中，否则整理全部） [Alt+L]",
        actions.layoutSmart
    );
    makeCircleBtn(
        ICONS.orthogonal,
        "Formless Studio · 电路板走线（横平竖直正交连线） [Alt+O]",
        actions.toggleOrthogonal,
        () => config.orthogonalMode
    );
    makeCircleBtn(
        ICONS.highlight,
        "Formless Studio · 选中高亮（点击节点高亮连线并暗化无关线） [Alt+H]",
        actions.toggleHighlight,
        () => config.highlightEnabled
    );
    makeCircleBtn(
        ICONS.chain,
        "Formless Studio · 整链追踪（高亮整条上下游链路，或按住 Shift）",
        actions.toggleChain,
        () => config.traceFullChain
    );
    makeCircleBtn(
        ICONS.undo,
        "Formless Studio · 撤销上次自动排版 [Alt+Z]",
        actions.undoLayout
    );

    refreshStyles();

    // Follow Formless memory buttons / translation toggle when toolbar renders or rebuilds
    function mountButtons() {
        const memWrapper = document.getElementById("formless-memory-wrapper");
        if (memWrapper?.isConnected) {
            if (bar.nextElementSibling !== memWrapper) memWrapper.before(bar);
            return;
        }
        const translation = document.getElementById("toggle-translation-button");
        if (translation?.isConnected) {
            if (bar.nextElementSibling !== translation) translation.before(bar);
            return;
        }
        if (bar.isConnected) return;
        const anchor = app.menu?.settingsGroup?.element;
        if (anchor?.isConnected) {
            anchor.before(bar);
            return;
        }
        const container =
            document.querySelector(".comfyui-menu-right") ||
            document.querySelector(".comfyui-menu");
        container?.prepend(bar);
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

    return { bar, refreshStyles };
}

app.registerExtension({
    name: "Formless.CleanLinks",

    async setup() {
        const config = loadConfig();
        let showToolbar = true;

        const refreshCanvas = () => {
            saveConfig(config);
            app.canvas?.setDirty(true, true);
        };

        const tryInstall = () => {
            if (!installLinkRenderer(app, () => config)) {
                setTimeout(tryInstall, 200);
            }
        };
        tryInstall();

        const actions = {
            layoutAll() {
                const res = autoLayoutGraph(app.graph, app.canvas, { selectedOnly: false });
                showToast(`已整理全部 ${res.count} 个节点`);
            },
            layoutSelected() {
                const sel = getSelectedNodes(app.canvas);
                if (sel.length < 2) {
                    showToast("请先框选至少 2 个节点");
                    return;
                }
                const res = autoLayoutGraph(app.graph, app.canvas, { selectedOnly: true });
                showToast(`已整理选中的 ${res.count} 个节点`);
            },
            layoutSmart() {
                const sel = getSelectedNodes(app.canvas);
                if (sel.length >= 2) {
                    actions.layoutSelected();
                } else {
                    actions.layoutAll();
                }
            },
            undoLayout() {
                if (!hasLayoutUndo()) {
                    showToast("没有可撤销的排版记录");
                    return;
                }
                undoLastLayout(app.graph, app.canvas);
                showToast("已恢复排版前的位置");
            },
            toggleOrthogonal() {
                config.orthogonalMode = !config.orthogonalMode;
                refreshCanvas();
                showToast(config.orthogonalMode ? "正交电路板走线：已开启" : "正交电路板走线：已关闭");
            },
            toggleHighlight() {
                config.highlightEnabled = !config.highlightEnabled;
                refreshCanvas();
                showToast(config.highlightEnabled ? "节点连线高亮：已开启" : "节点连线高亮：已关闭");
            },
            toggleChain() {
                config.traceFullChain = !config.traceFullChain;
                refreshCanvas();
                showToast(config.traceFullChain ? "整条链路追踪：已开启" : "整条链路追踪：仅直接关联");
            },
        };

        const toolbar = createTopToolbar(config, actions);

        const addSetting = app.ui?.settings?.addSetting?.bind(app.ui.settings);
        if (addSetting) {
            addSetting({
                id: "Formless.CleanLinks.HighlightEnabled",
                name: "Formless 连线: 点击节点高亮关联连线",
                type: "boolean",
                defaultValue: config.highlightEnabled,
                onChange(val) {
                    config.highlightEnabled = !!val;
                    refreshCanvas();
                    toolbar?.refreshStyles();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.DimUnrelated",
                name: "Formless 连线: 高亮时暗化无关连线",
                type: "boolean",
                defaultValue: config.dimUnrelated,
                onChange(val) {
                    config.dimUnrelated = !!val;
                    refreshCanvas();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.AnimateFlow",
                name: "Formless 连线: 高亮连线流动光效动画",
                type: "boolean",
                defaultValue: config.animateFlow,
                onChange(val) {
                    config.animateFlow = !!val;
                    refreshCanvas();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.DistinguishDirection",
                name: "Formless 连线: 区分输入(青色)/输出(橙色)高亮色",
                type: "boolean",
                defaultValue: config.distinguishDirection,
                onChange(val) {
                    config.distinguishDirection = !!val;
                    refreshCanvas();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.TraceFullChain",
                name: "Formless 连线: 默认追踪整条上下游链路（否则按住 Shift 临时启用）",
                type: "boolean",
                defaultValue: config.traceFullChain,
                onChange(val) {
                    config.traceFullChain = !!val;
                    refreshCanvas();
                    toolbar?.refreshStyles();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.OrthogonalMode",
                name: "Formless 连线: 正交电路板走线模式（横平竖直）",
                type: "boolean",
                defaultValue: config.orthogonalMode,
                onChange(val) {
                    config.orthogonalMode = !!val;
                    refreshCanvas();
                    toolbar?.refreshStyles();
                },
            });

            addSetting({
                id: "Formless.CleanLinks.ShowToolbar",
                name: "Formless 连线: 显示顶部快捷图标栏",
                type: "boolean",
                defaultValue: showToolbar,
                onChange(val) {
                    showToolbar = !!val;
                    if (toolbar?.bar) {
                        toolbar.bar.style.display = showToolbar ? "inline-flex" : "none";
                    }
                },
            });
        }

        const canvasProto =
            (app.canvas && Object.getPrototypeOf(app.canvas)) ||
            window.LGraphCanvas?.prototype;

        if (canvasProto && !canvasProto.__formlessCleanLinksMenuPatched) {
            canvasProto.__formlessCleanLinksMenuPatched = true;
            const origGetCanvasMenuItems = canvasProto.getCanvasMenuItems;
            canvasProto.getCanvasMenuItems = function () {
                const items = origGetCanvasMenuItems
                    ? origGetCanvasMenuItems.apply(this, arguments)
                    : [];

                items.push(null, {
                    content: "Formless 连线整理与高亮",
                    submenu: {
                        options: [
                            {
                                content: "自动整理全部节点 (Alt+L)",
                                callback: () => actions.layoutAll(),
                            },
                            {
                                content: "仅整理选中节点",
                                callback: () => actions.layoutSelected(),
                            },
                            {
                                content: "撤销上次自动整理 (Alt+Z)",
                                callback: () => actions.undoLayout(),
                            },
                            null,
                            {
                                content: `${config.orthogonalMode ? "✓ " : ""}正交电路板走线 (Alt+O)`,
                                callback: () => {
                                    actions.toggleOrthogonal();
                                    toolbar?.refreshStyles();
                                },
                            },
                            {
                                content: `${config.highlightEnabled ? "✓ " : ""}点击节点高亮连线 (Alt+H)`,
                                callback: () => {
                                    actions.toggleHighlight();
                                    toolbar?.refreshStyles();
                                },
                            },
                            {
                                content: `${config.traceFullChain ? "✓ " : ""}追踪整条上下游链路`,
                                callback: () => {
                                    actions.toggleChain();
                                    toolbar?.refreshStyles();
                                },
                            },
                        ],
                    },
                });
                return items;
            };
        }

        window.addEventListener("keydown", (e) => {
            const tag = e.target?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) {
                return;
            }
            if (!e.altKey || e.ctrlKey || e.metaKey) return;

            const key = e.key.toLowerCase();
            if (key === "l") {
                e.preventDefault();
                actions.layoutSmart();
            } else if (key === "o") {
                e.preventDefault();
                actions.toggleOrthogonal();
                toolbar?.refreshStyles();
            } else if (key === "h") {
                e.preventDefault();
                actions.toggleHighlight();
                toolbar?.refreshStyles();
            } else if (key === "z") {
                e.preventDefault();
                actions.undoLayout();
            }
        });
    },
});
