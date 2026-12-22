/**
 * Formless CleanLinks - Link Renderer & Selection Highlighter
 *
 * Features:
 * 1. Highlight all links connected to selected node(s) with glow + elevated z-order
 * 2. Dim unrelated links for instant visual clarity
 * 3. Optional animated flowing light pulse along highlighted links (shows data flow direction)
 * 4. Optional full upstream/downstream chain tracing (or hold Shift)
 * 5. Orthogonal PCB-style link routing with rounded corners, parallel bus spacing, and node obstacle avoidance
 */

import { getAllLinks, getSelectedNodes } from "./clean_links_layout.mjs";

export const DEFAULT_CONFIG = {
    highlightEnabled: true,
    dimUnrelated: true,
    dimOpacity: 0.16,
    animateFlow: true,
    traceFullChain: false,
    distinguishDirection: true,
    orthogonalMode: false,
    cornerRadius: 12,
    busSpacing: 10,
    highlightWidthBoost: 2.2,
};

function computeHighlightedLinks(graph, selectedNodes, traceFullChain) {
    const result = new Map();
    if (!selectedNodes || selectedNodes.length === 0) return result;

    const links = getAllLinks(graph);
    const selectedIds = new Set(selectedNodes.map((n) => n.id));

    for (const link of links) {
        const isOut = selectedIds.has(link.origin_id);
        const isIn = selectedIds.has(link.target_id);
        if (isOut && isIn) {
            result.set(link.id, "direct_both");
        } else if (isOut) {
            result.set(link.id, "direct_out");
        } else if (isIn) {
            result.set(link.id, "direct_in");
        }
    }

    if (!traceFullChain) return result;

    const byTarget = new Map();
    const byOrigin = new Map();
    for (const link of links) {
        if (!byTarget.has(link.target_id)) byTarget.set(link.target_id, []);
        byTarget.get(link.target_id).push(link);
        if (!byOrigin.has(link.origin_id)) byOrigin.set(link.origin_id, []);
        byOrigin.get(link.origin_id).push(link);
    }

    const upVisited = new Set(selectedIds);
    const upQueue = [...selectedIds];
    while (upQueue.length > 0) {
        const curr = upQueue.shift();
        const inLinks = byTarget.get(curr) || [];
        for (const link of inLinks) {
            if (!result.has(link.id)) {
                result.set(link.id, "upstream");
            }
            if (!upVisited.has(link.origin_id)) {
                upVisited.add(link.origin_id);
                upQueue.push(link.origin_id);
            }
        }
    }

    const downVisited = new Set(selectedIds);
    const downQueue = [...selectedIds];
    while (downQueue.length > 0) {
        const curr = downQueue.shift();
        const outLinks = byOrigin.get(curr) || [];
        for (const link of outLinks) {
            if (!result.has(link.id)) {
                result.set(link.id, "downstream");
            }
            if (!downVisited.has(link.target_id)) {
                downVisited.add(link.target_id);
                downQueue.push(link.target_id);
            }
        }
    }

    return result;
}

function computeBusOffsets(graph, spacing) {
    const offsets = new Map();
    const links = getAllLinks(graph);
    if (links.length === 0) return offsets;

    const byOrigin = new Map();
    for (const link of links) {
        if (!byOrigin.has(link.origin_id)) byOrigin.set(link.origin_id, []);
        byOrigin.get(link.origin_id).push(link);
    }

    for (const group of byOrigin.values()) {
        group.sort((a, b) => (a.origin_slot - b.origin_slot) || (a.id - b.id));
        const half = (group.length - 1) / 2;
        group.forEach((link, idx) => {
            offsets.set(link.id, (idx - half) * spacing);
        });
    }

    return offsets;
}

function findBlockingNode(nodes, x1, x2, y, excludeOriginId, excludeTargetId) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const pad = 12;

    for (const node of nodes) {
        if (node.id === excludeOriginId || node.id === excludeTargetId) continue;
        const nx = node.pos[0] - pad;
        const ny = node.pos[1] - 32 - pad;
        const nw = (node.size?.[0] || 200) + pad * 2;
        const nh = (node.flags?.collapsed ? 36 : (node.size?.[1] || 100) + 32) + pad * 2;

        if (y >= ny && y <= ny + nh && maxX >= nx && minX <= nx + nw) {
            return { top: ny - 10, bottom: ny + nh + 10 };
        }
    }
    return null;
}

function buildOrthogonalPath(a, b, link, busOffset, allNodes) {
    const ax = a[0];
    const ay = a[1];
    const bx = b[0];
    const by = b[1];

    const stub = 22;
    const dx = bx - ax;

    if (dx > stub * 2 && Math.abs(by - ay) < 2) {
        return [[ax, ay], [bx, by]];
    }

    if (dx >= stub * 2) {
        let midX = ax + dx * 0.5 + busOffset;
        midX = Math.max(ax + stub, Math.min(bx - stub, midX));
        return [
            [ax, ay],
            [midX, ay],
            [midX, by],
            [bx, by],
        ];
    }

    const outX = ax + stub + Math.max(0, busOffset * 0.5);
    const inX = bx - stub + Math.min(0, busOffset * 0.5);

    let midY = (ay + by) * 0.5 + busOffset * 1.5;
    if (Math.abs(ay - by) < 80) {
        midY = Math.min(ay, by) - 90 - Math.abs(busOffset);
    }

    if (link && allNodes && allNodes.length > 0) {
        const blocker = findBlockingNode(
            allNodes,
            inX,
            outX,
            midY,
            link.origin_id,
            link.target_id
        );
        if (blocker) {
            midY = Math.abs(midY - blocker.top) < Math.abs(midY - blocker.bottom)
                ? blocker.top - Math.abs(busOffset) * 0.5
                : blocker.bottom + Math.abs(busOffset) * 0.5;
        }
    }

    return [
        [ax, ay],
        [outX, ay],
        [outX, midY],
        [inX, midY],
        [inX, by],
        [bx, by],
    ];
}

function traceRoundedPolyline(ctx, points, radius) {
    if (points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);

    if (points.length === 2 || radius <= 0) {
        for (let i = 1; i < points.length; i++) {
            ctx.lineTo(points[i][0], points[i][1]);
        }
        return;
    }

    for (let i = 1; i < points.length - 1; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        const next = points[i + 1];

        const d1 = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
        const d2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
        const r = Math.min(radius, d1 * 0.45, d2 * 0.45);

        if (r < 0.5) {
            ctx.lineTo(curr[0], curr[1]);
        } else {
            ctx.arcTo(curr[0], curr[1], next[0], next[1], r);
        }
    }

    const last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
}

function traceSplineCurve(ctx, a, b) {
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const cpOffset = Math.min(Math.max(dist * 0.28, 40), 220);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.bezierCurveTo(
        a[0] + cpOffset, a[1],
        b[0] - cpOffset, b[1],
        b[0], b[1]
    );
}

function getHighlightStyle(role, baseColor, config) {
    const fallback = baseColor || "#88ccff";
    if (!config.distinguishDirection) {
        return { stroke: fallback, glow: fallback, pulse: "#ffffff" };
    }
    switch (role) {
        case "direct_in":
            return { stroke: "#38e8ff", glow: "#00c8ff", pulse: "#e0ffff" };
        case "direct_out":
            return { stroke: "#ffae34", glow: "#ff8800", pulse: "#fff3d6" };
        case "direct_both":
            return { stroke: "#c084fc", glow: "#a855f7", pulse: "#ffffff" };
        case "upstream":
            return { stroke: "#67e8f9", glow: "#06b6d4", pulse: "#cffafe" };
        case "downstream":
            return { stroke: "#fcd34d", glow: "#f59e0b", pulse: "#fef3c7" };
        default:
            return { stroke: fallback, glow: fallback, pulse: "#ffffff" };
    }
}

export function installLinkRenderer(app, getConfig) {
    const canvasProto =
        (app.canvas && Object.getPrototypeOf(app.canvas)) ||
        window.LGraphCanvas?.prototype;

    if (!canvasProto || canvasProto.__formlessCleanLinksPatched) {
        return Boolean(canvasProto?.__formlessCleanLinksPatched);
    }
    canvasProto.__formlessCleanLinksPatched = true;

    const origDrawConnections = canvasProto.drawConnections;
    const origRenderLink = canvasProto.renderLink;

    const frameState = {
        active: false,
        hasSelection: false,
        highlightMap: new Map(),
        busOffsets: new Map(),
        allNodes: [],
        deferredHighlights: [],
        shiftHeld: false,
        animScheduled: false,
        lazyTimestamp: 0,
        lazyCanvas: null,
        lazyGraph: null,
    };

    window.addEventListener("keydown", (e) => {
        if (e.key === "Shift" && !frameState.shiftHeld) {
            frameState.shiftHeld = true;
            frameState.lazyTimestamp = 0;
            app.canvas?.setDirty(true, false);
        }
    });
    window.addEventListener("keyup", (e) => {
        if (e.key === "Shift" && frameState.shiftHeld) {
            frameState.shiftHeld = false;
            frameState.lazyTimestamp = 0;
            app.canvas?.setDirty(true, false);
        }
    });

    function populateFrameState(canvas, config) {
        const graph = canvas?.graph;
        frameState.allNodes = graph?._nodes || [];

        const selectedNodes = config.highlightEnabled ? getSelectedNodes(canvas) : [];
        frameState.hasSelection = selectedNodes.length > 0;

        if (frameState.hasSelection) {
            const traceAll = config.traceFullChain || frameState.shiftHeld;
            frameState.highlightMap = computeHighlightedLinks(graph, selectedNodes, traceAll);
        } else {
            frameState.highlightMap = new Map();
        }

        if (config.orthogonalMode) {
            frameState.busOffsets = computeBusOffsets(graph, config.busSpacing);
        } else {
            frameState.busOffsets = new Map();
        }
    }

    // Fallback when another extension shadows `canvas.drawConnections` as an own-property
    // on the LGraphCanvas instance, bypassing `canvasProto.drawConnections`.
    function prepareLazyState(canvas, config) {
        const now = performance.now();
        const graph = canvas?.graph || null;
        if (
            now - frameState.lazyTimestamp >= 8 ||
            frameState.lazyCanvas !== canvas ||
            frameState.lazyGraph !== graph
        ) {
            frameState.lazyTimestamp = now;
            frameState.lazyCanvas = canvas;
            frameState.lazyGraph = graph;
            populateFrameState(canvas, config);
        }
    }

    function scheduleFlowFrame(canvas) {
        if (frameState.animScheduled) return;
        frameState.animScheduled = true;
        requestAnimationFrame(() => {
            frameState.animScheduled = false;
            if (canvas && frameState.hasSelection) {
                canvas.setDirty(true, false);
            }
        });
    }

    function drawSingleStyledLink(ctx, a, b, link, baseColor, role, config, isOrthogonal, busOffset, allNodes) {
        const isHighlighted = Boolean(role);
        const isSubChain = role === "upstream" || role === "downstream";
        const baseWidth = Math.max(2, app.canvas?.connections_width || 3);

        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const tracePath = () => {
            if (isOrthogonal) {
                const pts = buildOrthogonalPath(a, b, link, busOffset, allNodes);
                traceRoundedPolyline(ctx, pts, config.cornerRadius);
            } else {
                traceSplineCurve(ctx, a, b);
            }
        };

        if (isHighlighted) {
            const style = getHighlightStyle(role, baseColor, config);
            const width = isSubChain
                ? baseWidth + config.highlightWidthBoost * 0.55
                : baseWidth + config.highlightWidthBoost;

            ctx.save();
            ctx.strokeStyle = style.glow;
            ctx.lineWidth = width + 4;
            ctx.globalAlpha = isSubChain ? 0.25 : 0.38;
            ctx.shadowColor = style.glow;
            ctx.shadowBlur = isSubChain ? 10 : 18;
            tracePath();
            ctx.stroke();
            ctx.restore();

            ctx.strokeStyle = style.stroke;
            ctx.lineWidth = width;
            ctx.globalAlpha = isSubChain ? 0.88 : 1.0;
            tracePath();
            ctx.stroke();

            if (config.animateFlow) {
                const now = performance.now();
                const dashOffset = -(now * 0.045) % 28;
                ctx.save();
                ctx.strokeStyle = style.pulse;
                ctx.lineWidth = Math.max(1.6, width * 0.42);
                ctx.globalAlpha = isSubChain ? 0.65 : 0.92;
                ctx.setLineDash([8, 20]);
                ctx.lineDashOffset = dashOffset;
                tracePath();
                ctx.stroke();
                ctx.restore();
            }
        } else {
            const shouldDim = config.highlightEnabled && config.dimUnrelated && frameState.hasSelection;
            ctx.globalAlpha = shouldDim ? config.dimOpacity : 0.92;

            if (!shouldDim) {
                ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
                ctx.lineWidth = baseWidth + 2;
                tracePath();
                ctx.stroke();
            }

            ctx.strokeStyle = baseColor || "#9A9";
            ctx.lineWidth = baseWidth;
            tracePath();
            ctx.stroke();
        }

        ctx.restore();
    }

    canvasProto.drawConnections = function (ctx) {
        const config = getConfig();

        frameState.active = true;
        frameState.lazyTimestamp = 0;
        frameState.deferredHighlights = [];
        populateFrameState(this, config);

        const res = origDrawConnections.apply(this, arguments);

        if (frameState.deferredHighlights.length > 0) {
            for (const item of frameState.deferredHighlights) {
                drawSingleStyledLink(
                    ctx,
                    item.a,
                    item.b,
                    item.link,
                    item.color,
                    item.role,
                    config,
                    config.orthogonalMode,
                    item.busOffset,
                    frameState.allNodes
                );
            }

            if (config.animateFlow) {
                scheduleFlowFrame(this);
            }
        }

        frameState.active = false;
        return res;
    };

    canvasProto.renderLink = function (
        ctx,
        a,
        b,
        link,
        skip_border,
        flow,
        color,
        start_dir,
        end_dir,
        num_sublines
    ) {
        const config = getConfig();

        if (!link) {
            return origRenderLink.apply(this, arguments);
        }

        const lazyMode = !frameState.active;
        if (lazyMode) {
            prepareLazyState(this, config);
        }

        const role = frameState.highlightMap.get(link.id);
        const busOffset = frameState.busOffsets.get(link.id) || 0;

        if (role && config.highlightEnabled) {
            if (lazyMode) {
                drawSingleStyledLink(
                    ctx,
                    a,
                    b,
                    link,
                    color,
                    role,
                    config,
                    config.orthogonalMode,
                    busOffset,
                    frameState.allNodes
                );
                if (config.animateFlow) {
                    scheduleFlowFrame(this);
                }
                return;
            }
            frameState.deferredHighlights.push({
                a: [a[0], a[1]],
                b: [b[0], b[1]],
                link,
                color,
                role,
                busOffset,
            });
            return;
        }

        if (config.orthogonalMode) {
            drawSingleStyledLink(
                ctx,
                a,
                b,
                link,
                color,
                null,
                config,
                true,
                busOffset,
                frameState.allNodes
            );
            return;
        }

        if (config.highlightEnabled && config.dimUnrelated && frameState.hasSelection) {
            ctx.save();
            ctx.globalAlpha = config.dimOpacity;
            const res = origRenderLink.apply(this, arguments);
            ctx.restore();
            return res;
        }

        return origRenderLink.apply(this, arguments);
    };

    return true;
}
