/**
 * Formless CleanLinks - DAG Auto Layout Engine
 *
 * Implements a layered Sugiyama-style layout:
 * 1. Topological longest-path layering (left-to-right columns)
 * 2. Forward & backward barycenter sweeps to minimize link crossings
 * 3. Collision-free vertical packing respecting real node sizes
 * 4. Supports both full-graph layout and selected-nodes-only layout (anchored in place)
 * 5. Built-in one-step undo snapshot
 */

const lastLayoutSnapshot = new Map();

/**
 * Compatibility helper: ComfyUI's graph.links can be a plain Object or a Map.
 */
export function getAllLinks(graph) {
    if (!graph || !graph.links) return [];
    if (graph.links instanceof Map) {
        return Array.from(graph.links.values()).filter(Boolean);
    }
    return Object.values(graph.links).filter(Boolean);
}

/**
 * Compatibility helper: canvas.selected_nodes can be an Object, Map, or Array.
 */
export function getSelectedNodes(canvas) {
    if (!canvas || !canvas.selected_nodes) return [];
    const sel = canvas.selected_nodes;
    if (sel instanceof Map) return Array.from(sel.values()).filter(Boolean);
    if (Array.isArray(sel)) return sel.filter(Boolean);
    return Object.values(sel).filter(Boolean);
}

function getNodeSize(node) {
    const w = Array.isArray(node.size) && node.size[0] > 0 ? node.size[0] : 220;
    const h = Array.isArray(node.size) && node.size[1] > 0 ? node.size[1] : 120;
    const collapsed = !!node.flags?.collapsed;
    return {
        w: collapsed ? Math.min(w, 160) : w,
        h: collapsed ? 36 : h + 30,
    };
}

function saveSnapshot(nodes) {
    lastLayoutSnapshot.clear();
    for (const node of nodes) {
        lastLayoutSnapshot.set(node.id, [node.pos[0], node.pos[1]]);
    }
}

export function undoLastLayout(graph, canvas) {
    if (!graph || lastLayoutSnapshot.size === 0) return false;
    graph.beforeChange?.();
    let restored = 0;
    for (const [id, pos] of lastLayoutSnapshot.entries()) {
        const node = graph.getNodeById?.(id);
        if (node) {
            node.pos[0] = pos[0];
            node.pos[1] = pos[1];
            restored++;
        }
    }
    graph.afterChange?.();
    canvas?.setDirty(true, true);
    return restored > 0;
}

export function hasLayoutUndo() {
    return lastLayoutSnapshot.size > 0;
}

export function autoLayoutGraph(graph, canvas, options = {}) {
    if (!graph) return { count: 0 };

    const {
        selectedOnly = false,
        horizontalGap = 90,
        verticalGap = 45,
    } = options;

    const allNodes = graph._nodes || [];
    const targetNodes = selectedOnly ? getSelectedNodes(canvas) : allNodes.slice();

    if (targetNodes.length < 2) {
        return { count: targetNodes.length };
    }

    saveSnapshot(targetNodes);

    const nodeMap = new Map();
    for (const node of targetNodes) {
        nodeMap.set(node.id, node);
    }

    let anchorX = Infinity;
    let anchorY = Infinity;
    for (const node of targetNodes) {
        if (node.pos[0] < anchorX) anchorX = node.pos[0];
        if (node.pos[1] < anchorY) anchorY = node.pos[1];
    }

    const outgoing = new Map();
    const incoming = new Map();
    const inDegree = new Map();

    for (const node of targetNodes) {
        outgoing.set(node.id, []);
        incoming.set(node.id, []);
        inDegree.set(node.id, 0);
    }

    const links = getAllLinks(graph);
    for (const link of links) {
        if (link.origin_id === link.target_id) continue;
        if (!nodeMap.has(link.origin_id) || !nodeMap.has(link.target_id)) continue;

        outgoing.get(link.origin_id).push({
            targetId: link.target_id,
            originSlot: link.origin_slot ?? 0,
            targetSlot: link.target_slot ?? 0,
        });
        incoming.get(link.target_id).push({
            originId: link.origin_id,
            originSlot: link.origin_slot ?? 0,
            targetSlot: link.target_slot ?? 0,
        });
        inDegree.set(link.target_id, (inDegree.get(link.target_id) || 0) + 1);
    }

    // Step 1: Topological sort + Longest-path layering
    const layerOf = new Map();
    const queue = [];
    const remainingInDeg = new Map(inDegree);

    const roots = targetNodes
        .filter((n) => remainingInDeg.get(n.id) === 0)
        .sort((a, b) => a.pos[1] - b.pos[1]);

    for (const n of roots) {
        layerOf.set(n.id, 0);
        queue.push(n.id);
    }

    const visited = new Set();
    while (queue.length > 0) {
        const u = queue.shift();
        visited.add(u);
        const uLayer = layerOf.get(u) ?? 0;

        for (const edge of outgoing.get(u)) {
            const v = edge.targetId;
            const prevLayer = layerOf.get(v) ?? 0;
            layerOf.set(v, Math.max(prevLayer, uLayer + 1));

            const deg = (remainingInDeg.get(v) || 1) - 1;
            remainingInDeg.set(v, deg);
            if (deg === 0) {
                queue.push(v);
            }
        }
    }

    for (const node of targetNodes) {
        if (!visited.has(node.id)) {
            let bestLayer = 0;
            for (const edge of incoming.get(node.id)) {
                if (layerOf.has(edge.originId)) {
                    bestLayer = Math.max(bestLayer, layerOf.get(edge.originId) + 1);
                }
            }
            layerOf.set(node.id, bestLayer);
        }
    }

    // Pull pure source nodes closer to their first consumer
    for (const node of targetNodes) {
        const outs = outgoing.get(node.id);
        const ins = incoming.get(node.id);
        if (ins.length === 0 && outs.length > 0) {
            let minTargetLayer = Infinity;
            for (const edge of outs) {
                const tLayer = layerOf.get(edge.targetId);
                if (tLayer !== undefined && tLayer < minTargetLayer) {
                    minTargetLayer = tLayer;
                }
            }
            if (minTargetLayer > 1 && Number.isFinite(minTargetLayer)) {
                layerOf.set(node.id, minTargetLayer - 1);
            }
        }
    }

    let maxLayer = 0;
    for (const l of layerOf.values()) {
        if (l > maxLayer) maxLayer = l;
    }

    const layers = Array.from({ length: maxLayer + 1 }, () => []);
    for (const node of targetNodes) {
        layers[layerOf.get(node.id) ?? 0].push(node);
    }

    for (const col of layers) {
        col.sort((a, b) => a.pos[1] - b.pos[1]);
    }

    // Step 2: Barycenter crossing minimization (4 bidirectional sweeps)
    const rankInLayer = new Map();
    const updateRanks = () => {
        for (const col of layers) {
            col.forEach((node, idx) => rankInLayer.set(node.id, idx));
        }
    };
    updateRanks();

    for (let iter = 0; iter < 4; iter++) {
        for (let l = 1; l <= maxLayer; l++) {
            const col = layers[l];
            const score = new Map();
            for (const node of col) {
                const ins = incoming.get(node.id);
                if (ins.length === 0) {
                    score.set(node.id, rankInLayer.get(node.id) ?? 0);
                } else {
                    let sum = 0;
                    for (const e of ins) {
                        const r = rankInLayer.get(e.originId) ?? 0;
                        sum += r + e.originSlot * 0.08 - e.targetSlot * 0.05;
                    }
                    score.set(node.id, sum / ins.length);
                }
            }
            col.sort((a, b) => score.get(a.id) - score.get(b.id));
            updateRanks();
        }

        for (let l = maxLayer - 1; l >= 0; l--) {
            const col = layers[l];
            const score = new Map();
            for (const node of col) {
                const outs = outgoing.get(node.id);
                if (outs.length === 0) {
                    score.set(node.id, rankInLayer.get(node.id) ?? 0);
                } else {
                    let sum = 0;
                    for (const e of outs) {
                        const r = rankInLayer.get(e.targetId) ?? 0;
                        sum += r + e.targetSlot * 0.08 - e.originSlot * 0.05;
                    }
                    score.set(node.id, sum / outs.length);
                }
            }
            col.sort((a, b) => score.get(a.id) - score.get(b.id));
            updateRanks();
        }
    }

    // Step 3: Compute column X positions and vertically centered Y positions
    const colWidths = layers.map((col) => {
        let maxW = 0;
        for (const node of col) {
            const { w } = getNodeSize(node);
            if (w > maxW) maxW = w;
        }
        return maxW;
    });

    const colHeights = layers.map((col) => {
        if (col.length === 0) return 0;
        let total = 0;
        for (const node of col) {
            total += getNodeSize(node).h;
        }
        total += (col.length - 1) * verticalGap;
        return total;
    });

    const maxColHeight = Math.max(...colHeights, 0);

    graph.beforeChange?.();

    let currentX = anchorX;
    for (let l = 0; l <= maxLayer; l++) {
        const col = layers[l];
        if (col.length === 0) continue;

        let currentY = anchorY + (maxColHeight - colHeights[l]) * 0.5;

        for (const node of col) {
            const { h } = getNodeSize(node);
            node.pos[0] = Math.round(currentX);
            node.pos[1] = Math.round(currentY);
            currentY += h + verticalGap;
        }

        currentX += colWidths[l] + horizontalGap;
    }

    graph.afterChange?.();
    canvas?.setDirty(true, true);

    return { count: targetNodes.length, layers: maxLayer + 1 };
}
