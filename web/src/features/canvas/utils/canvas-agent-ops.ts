
import { translateMessage as translate } from "@/features/locale/translate";
import { nanoid } from "nanoid";

import { createAudioNode, createBackgroundNode, createImageNode, createTextNode, createVideoNode } from "../constants.ts";
import {
    applyCanvasNodeAttributes,
    updateCanvasNodeFrame,
    updateCanvasNodeTitle,
    type CanvasNodeAttributes,
} from "../domain/canvas-node.ts";
import { applyCanvasNodeConfig, findNonOverlappingCanvasNodePosition } from "../domain/canvas-page-node.ts";
import { readVideoCompositionConnectionError, synchronizeVideoCompositionInputs } from "../domain/video-composition";
import type { CanvasConnection, CanvasGenerationMode, CanvasNode, CanvasViewTransform } from "../types.ts";

export type CanvasAgentNodeAttributes = CanvasNodeAttributes;

type CanvasAgentNodePatch = {
    title?: string;
    position?: { x: number; y: number };
    width?: number;
    height?: number;
};

type CanvasAgentNodeType = CanvasGenerationMode | "audio" | "background";

type CanvasAgentCommonFields = {
    id?: string;
    ids?: string[];
    nodeId?: string;
    createIfMissing?: boolean;
    /** 通用 Agent 只允许创建普通生成节点或布局背景板，分镜脚本由专属工作流创建。 */
    nodeType?: CanvasAgentNodeType;
    /** 为 true 时保留预设坐标，跳过避让偏移与任务结束后的自动按类型重排。 */
    preserveLayout?: boolean;
    title?: string;
    position?: { x: number; y: number };
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    patch?: CanvasAgentNodePatch;
    attributes?: CanvasAgentNodeAttributes;
    all?: boolean;
    sourceNodeId?: string;
    targetNodeId?: string;
    viewport?: CanvasViewTransform;
    mode?: CanvasGenerationMode;
    prompt?: string;
    recovery?: boolean;
    generationStyleSnapshots?: import("@/services/api/server-content").GenerationStyleSnapshot[];
};

export type CanvasAgentOp = CanvasAgentCommonFields &
    (
        | { type: "add_node" }
        | { type: "update_node" }
        | { type: "delete_node" }
        | { type: "delete_connections" }
        | { type: "connect_nodes" }
        | { type: "set_viewport" }
        | { type: "select_nodes" }
        | { type: "run_generation"; nodeId: string }
    );

export type CanvasAgentSnapshot = {
    projectId: string;
    title: string;
    nodes: CanvasNode[];
    connections: CanvasConnection[];
    selectedNodeIds: string[];
    viewport: CanvasViewTransform;
};

type AgentOpType = CanvasAgentOp["type"];
type AgentReducer = (snapshot: CanvasAgentSnapshot, op: CanvasAgentOp, index: number) => CanvasAgentSnapshot;

const OPERATION_LABELS: Record<AgentOpType, string> = {
    get add_node() { return translate("canvas.addNode"); },
    get update_node() { return translate("canvas.updateNode"); },
    get delete_node() { return translate("canvas.deleteNode"); },
    get delete_connections() { return translate("canvas.deleteConnection"); },
    get connect_nodes() { return translate("canvas.connect"); },
    get set_viewport() { return translate("canvas.adjustView"); },
    get select_nodes() { return translate("canvas.selectNode"); },
    get run_generation() { return translate("canvas.startGeneration"); },
};

const OPERATION_REDUCERS: Record<AgentOpType, AgentReducer> = {
    add_node: reduceAddNode,
    update_node: reduceUpdateNode,
    delete_node: reduceDeleteNodes,
    delete_connections: reduceDeleteConnections,
    connect_nodes: reduceConnectNodes,
    set_viewport: reduceViewport,
    select_nodes: reduceSelection,
    run_generation: (snapshot) => snapshot,
};

export function summarizeCanvasAgentOps(ops?: CanvasAgentOp[]): string {
    const counts = new Map<AgentOpType, number>();
    for (const op of normalizeOps(ops)) counts.set(op.type, (counts.get(op.type) || 0) + 1);
    return Array.from(counts.entries())
        .map(([type, count]) => `${OPERATION_LABELS[type]} ${count}`)
        .join("，");
}

export function materializeCanvasAgentOpIds(ops?: CanvasAgentOp[]): CanvasAgentOp[] {
    return normalizeOps(ops).map((op) => {
        if (op.type === "add_node" && !op.id) {
            const kind = readNodeKind(op.nodeType);
            return kind ? { ...op, id: `${kind}-${nanoid()}` } : op;
        }
        if (op.type === "connect_nodes" && !op.id) {
            return { ...op, id: nanoid() };
        }
        return op;
    });
}

export function applyCanvasAgentOps(snapshot: CanvasAgentSnapshot, ops?: CanvasAgentOp[]): CanvasAgentSnapshot {
    const updated = normalizeOps(ops).reduce((state, op, index) => OPERATION_REDUCERS[op.type](state, op, index), snapshot);
    const nodes = synchronizeVideoCompositionInputs(updated.nodes, updated.connections);
    return nodes === updated.nodes ? updated : { ...updated, nodes };
}

function normalizeOps(ops?: CanvasAgentOp[]): CanvasAgentOp[] {
    return Array.isArray(ops) ? ops.filter((op): op is CanvasAgentOp => Boolean(op?.type && op.type in OPERATION_REDUCERS)) : [];
}

function reduceAddNode(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp, index: number): CanvasAgentSnapshot {
    const kind = readNodeKind(op.nodeType);
    if (!kind) return snapshot;
    const position = readPosition(op, index);
    const input = { id: op.id || `${kind}-${Date.now()}-${index}`, title: op.title, position };
    const created = kind === "background"
        ? createBackgroundNode({
              ...input,
              backgroundColor: op.attributes?.backgroundColor,
              memberNodeIds: op.attributes?.memberNodeIds,
          })
        : kind === "audio"
          ? createAudioNode(input)
          : kind === "image"
            ? createImageNode(input)
            : kind === "video"
              ? createVideoNode(input)
              : createTextNode(input);
    const configured = applyAgentNodeAttributes(created, op.attributes, op);
    const nextNode = updateCanvasNodeFrame(configured, {
        width: readDimension(op.width, configured.frame.width),
        height: readDimension(op.height, configured.frame.height),
    });
    const safePosition = kind === "background" || op.preserveLayout === true
        ? position
        : findNonOverlappingCanvasNodePosition(snapshot.nodes, position, nextNode.frame.width, nextNode.frame.height);
    return { ...snapshot, nodes: [...snapshot.nodes, updateCanvasNodeFrame(nextNode, { position: safePosition })], selectedNodeIds: [nextNode.id] };
}

function reduceUpdateNode(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    if (!op.id) return snapshot;
    const exists = snapshot.nodes.some((node) => node.id === op.id);
    if (!exists && op.createIfMissing) {
        const text = typeof op.attributes?.content === "string" ? op.attributes.content : "";
        return reduceAddNode(
            snapshot,
            {
                type: "add_node",
                id: op.id,
                nodeType: "text",
                title: op.title || op.patch?.title,
                x: op.x ?? op.patch?.position?.x,
                y: op.y ?? op.patch?.position?.y,
                width: op.width ?? op.patch?.width,
                height: op.height ?? op.patch?.height,
                attributes: { ...(op.attributes || {}), content: text, status: "success" },
            },
            snapshot.nodes.length,
        );
    }
    return {
        ...snapshot,
        nodes: snapshot.nodes.map((node) => (node.id === op.id ? applyNodeUpdate(node, op) : node)),
    };
}

function applyNodeUpdate(node: CanvasNode, op: CanvasAgentOp): CanvasNode {
    const patch = op.patch || {};
    const titled = updateCanvasNodeTitle(node, op.title || patch.title || node.title);
    const configured = applyAgentNodeAttributes(titled, op.attributes, patch);
    return updateCanvasNodeFrame(configured, {
        position: patch.position,
        width: readDimension(patch.width, configured.frame.width),
        height: readDimension(patch.height, configured.frame.height),
    });
}

/** Agent 明确指定布局尺寸时尊重布局，否则按生成比例调整空媒体节点。 */
function applyAgentNodeAttributes(node: CanvasNode, attributes: CanvasAgentNodeAttributes | undefined, layout: CanvasAgentNodePatch) {
    if ((node.kind === "image" || node.kind === "video") && attributes && !layout.width && !layout.height) {
        return applyCanvasNodeConfig(node, attributes);
    }
    return applyCanvasNodeAttributes(node, attributes);
}

function reduceDeleteNodes(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    const removedNodeIds = resolveDeletedNodeIds(snapshot.nodes, op);
    if (!removedNodeIds.size) return snapshot;
    return {
        ...snapshot,
        nodes: snapshot.nodes.filter((node) => !removedNodeIds.has(node.id)),
        connections: snapshot.connections.filter((connection) => !removedNodeIds.has(connection.source.nodeId) && !removedNodeIds.has(connection.target.nodeId)),
        selectedNodeIds: snapshot.selectedNodeIds.filter((id) => !removedNodeIds.has(id)),
    };
}

function reduceDeleteConnections(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    if (op.all) return { ...snapshot, connections: [] };
    const targetConnectionIds = new Set([...(op.ids || []), ...(op.id ? [op.id] : [])]);
    return targetConnectionIds.size ? { ...snapshot, connections: snapshot.connections.filter((connection) => !targetConnectionIds.has(connection.id)) } : snapshot;
}

function reduceConnectNodes(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    if (!op.sourceNodeId || !op.targetNodeId) return snapshot;
    const nodeIds = new Set(snapshot.nodes.map((node) => node.id));
    if (!nodeIds.has(op.sourceNodeId) || !nodeIds.has(op.targetNodeId)) return snapshot;
    if (snapshot.connections.some((connection) => connection.source.nodeId === op.sourceNodeId && connection.target.nodeId === op.targetNodeId)) return snapshot;
    if (readVideoCompositionConnectionError(op.sourceNodeId, op.targetNodeId, snapshot.nodes, snapshot.connections)) return snapshot;
    const nextConnection: CanvasConnection = {
        id: op.id || nanoid(),
        source: { nodeId: op.sourceNodeId, portId: "right" },
        target: { nodeId: op.targetNodeId, portId: "left" },
    };
    return { ...snapshot, connections: [...snapshot.connections, nextConnection] };
}

function reduceViewport(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    return op.viewport ? { ...snapshot, viewport: op.viewport } : snapshot;
}

function reduceSelection(snapshot: CanvasAgentSnapshot, op: CanvasAgentOp): CanvasAgentSnapshot {
    const existingIds = new Set(snapshot.nodes.map((node) => node.id));
    return { ...snapshot, selectedNodeIds: (op.ids || []).filter((id) => existingIds.has(id)) };
}

function resolveDeletedNodeIds(nodes: CanvasNode[], op: CanvasAgentOp): Set<string> {
    const removedNodeIds = op.ids ? new Set(op.ids) : op.id ? new Set([op.id]) : new Set<string>();
    if (!op.ids && !op.id) {
        const kind = readNodeKind(op.nodeType);
        nodes.filter((node) => kind && node.kind === kind).forEach((node) => removedNodeIds.add(node.id));
    }
    let expanded = true;
    while (expanded) {
        expanded = false;
        nodes.forEach((node) => {
            const before = removedNodeIds.size;
            if (removedNodeIds.has(node.id) && node.kind === "background") node.memberNodeIds.forEach((memberId) => removedNodeIds.add(memberId));
            if (removedNodeIds.has(node.id) && node.kind === "image") node.grouping.childIds.forEach((childId) => removedNodeIds.add(childId));
            expanded ||= removedNodeIds.size !== before;
        });
    }
    return removedNodeIds;
}

function readNodeKind(nodeType?: unknown): CanvasAgentNodeType | null {
    return nodeType === "audio" || nodeType === "image" || nodeType === "text" || nodeType === "video" || nodeType === "background" ? nodeType : null;
}

function readPosition(op: CanvasAgentOp, index: number): { x: number; y: number } {
    return op.position || { x: op.x ?? index * 36, y: op.y ?? index * 36 };
}

function readDimension(value: number | undefined, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
