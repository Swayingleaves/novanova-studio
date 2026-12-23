import dagre from "@dagrejs/dagre";

import {
    CANVAS_BACKGROUND_MIN_HEIGHT,
    CANVAS_BACKGROUND_MIN_WIDTH,
    CANVAS_BACKGROUND_PADDING,
} from "../constants.ts";
import type {
    CanvasBackgroundNode,
    CanvasConnection,
    CanvasImageNode,
    CanvasNode,
    CanvasNodeKind,
    CanvasPoint,
} from "../types.ts";
import { isBackgroundNode, isImageNode, updateCanvasNodeFrame } from "./canvas-node.ts";
import { clampBackgroundLabel, expandBackgroundBoardsToMembers } from "./canvas-page-node.ts";

/** 流程分层中相邻列的水平间距。 */
const FLOW_RANK_GAP = 120;
/** 流程分层中同列节点的垂直间距。 */
const FLOW_NODE_GAP = 64;
/** 游离节点网格的水平间距。 */
const GRID_HORIZONTAL_GAP = 64;
/** 游离节点网格的垂直间距。 */
const GRID_VERTICAL_GAP = 64;
/** 流程区域与下方游离节点网格之间的垂直间距。 */
const SECTION_GAP = 96;
/** 展开批次图片组内根节点与子图之间的间距。 */
const BATCH_GROUP_GAP = 36;
/** 展开批次图片组每行最多展示的子节点列数。 */
const BATCH_CHILDREN_MAX_COLUMNS = 3;
/** 游离节点网格没有上游流程宽度约束时的最大推荐行宽上限。 */
const MAX_ISOLATED_GRID_WIDTH = 2600;
/** 游离节点网格的最小推荐行宽，避免少量节点也强行换行。 */
const MIN_ISOLATED_GRID_WIDTH = 1400;

const ISOLATED_KIND_ORDER: Record<CanvasNodeKind, number> = {
    text: 0,
    script: 0,
    assetCard: 1,
    storyboard: 2,
    image: 3,
    audio: 4,
    video: 5,
    videoComposition: 6,
    directorDesk: 7,
    background: 8,
};

export interface ArrangeCanvasLayoutOptions {
    /** 选中节点 ID；为空或数量 <= 1 时整理整个画布。 */
    selectedNodeIds?: Iterable<string>;
}

export interface ArrangeCanvasLayoutResult {
    nodes: CanvasNode[];
    /** 实际位置或尺寸发生变化的节点数量。 */
    movedCount: number;
    /** 本次整理作用范围。 */
    scope: "full" | "selection";
    /** 本次参与整理且可见的目标节点 ID（用于整理后聚焦视野）。 */
    focusNodeIds: string[];
}

interface LayoutBox {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    sortKind: CanvasNodeKind;
}

interface LayoutEdge {
    source: string;
    target: string;
}

interface LayoutGroup {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    sortKind: CanvasNodeKind;
    /** 组内各节点相对组左上角的偏移（不含组外翻译）。 */
    members: Array<{ id: string; offsetX: number; offsetY: number }>;
    /** 不参与占位但需要随根节点同幅平移的隐藏子节点。 */
    hiddenFollowers: string[];
}

/**
 * 一键整理画布节点：
 * - 选中节点数量 >= 2 时仅整理选中节点（贴近原选区左上角）；否则整理整个画布。
 * - 有连线的节点使用 `@dagrejs/dagre` 按从左到右（LR）拓扑分层排布，无连线的游离节点在下方排成紧凑多列网格。
 * - 尊重背景板边界与批量图片组结构：背景板先整理板内成员并重新包裹尺寸，再作为整体参与外层排布；
 *   折叠的图片批次仅排布根节点并同步平移隐藏子节点，展开时跟随根节点成组排布。
 */
export function arrangeCanvasLayout(
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    options: ArrangeCanvasLayoutOptions = {},
): ArrangeCanvasLayoutResult {
    const rawSelectedIds = new Set(options.selectedNodeIds ?? []);
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const validSelectedIds = new Set([...rawSelectedIds].filter((id) => nodeById.has(id)));
    const scope: "full" | "selection" = validSelectedIds.size >= 2 ? "selection" : "full";

    if (nodes.length === 0) {
        return { nodes, movedCount: 0, scope, focusNodeIds: [] };
    }

    const boardByMemberId = buildBoardMembershipMap(nodes);
    const hiddenChildByRootId = buildHiddenBatchChildMap(nodes);
    const nextFrames = new Map<string, { x: number; y: number; width?: number; height?: number }>();
    const boardsToExpand = new Set<string>();
    const focusNodeIds: string[] = [];

    if (scope === "full") {
        arrangeFullCanvas(nodes, connections, nodeById, boardByMemberId, hiddenChildByRootId, nextFrames, focusNodeIds);
    } else {
        arrangeSelection(
            nodes,
            connections,
            nodeById,
            validSelectedIds,
            boardByMemberId,
            hiddenChildByRootId,
            nextFrames,
            boardsToExpand,
            focusNodeIds,
        );
    }

    let movedCount = 0;
    let updatedNodes = nodes.map((node) => {
        const patch = nextFrames.get(node.id);
        if (!patch) return node;
        const nextX = Math.round(patch.x);
        const nextY = Math.round(patch.y);
        const nextWidth = patch.width !== undefined ? Math.round(patch.width) : node.frame.width;
        const nextHeight = patch.height !== undefined ? Math.round(patch.height) : node.frame.height;
        const unchanged =
            node.frame.position.x === nextX &&
            node.frame.position.y === nextY &&
            node.frame.width === nextWidth &&
            node.frame.height === nextHeight;
        if (unchanged) return node;
        movedCount += 1;
        const moved = updateCanvasNodeFrame(node, {
            position: { x: nextX, y: nextY },
            width: nextWidth,
            height: nextHeight,
        });
        // 背景板因内部整理而调整尺寸时，把文字描述夹紧在板内，避免越界丢失。
        if (isBackgroundNode(moved) && (moved.frame.width !== node.frame.width || moved.frame.height !== node.frame.height)) {
            const labels = (moved.labels ?? []).map((label) => clampBackgroundLabel(label, moved.frame.width, moved.frame.height));
            return { ...moved, labels };
        }
        return moved;
    });

    if (boardsToExpand.size > 0) {
        const expanded = expandBackgroundBoardsToMembers(updatedNodes);
        updatedNodes = updatedNodes.map((node, index) => (boardsToExpand.has(node.id) ? expanded[index] : node));
    }

    if (movedCount === 0) {
        return { nodes, movedCount: 0, scope, focusNodeIds };
    }
    return { nodes: updatedNodes, movedCount, scope, focusNodeIds };
}

function arrangeFullCanvas(
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    nodeById: Map<string, CanvasNode>,
    boardByMemberId: Map<string, string>,
    hiddenChildByRootId: Map<string, string[]>,
    nextFrames: Map<string, { x: number; y: number; width?: number; height?: number }>,
    focusNodeIds: string[],
): void {
    const boards = nodes.filter(isBackgroundNode);
    const outerGroups: LayoutGroup[] = [];
    const nodeToOuterUnit = new Map<string, string>();
    const boardInnerOffsets = new Map<string, Array<{ id: string; offsetX: number; offsetY: number }>>();
    const boardHiddenFollowers = new Map<string, string[]>();

    // 1. 先整理每个背景板内部，再把背景板本身作为整体单元加入外层排布。
    for (const board of boards) {
        const memberNodes = resolveUniqueBoardMembers(board, nodeById, boardByMemberId);
        const visibleMembers = memberNodes.filter((member) => !isHiddenBatchChildNode(member, nodeById));
        if (!visibleMembers.length) {
            outerGroups.push({
                id: board.id,
                x: board.frame.position.x,
                y: board.frame.position.y,
                width: board.frame.width,
                height: board.frame.height,
                sortKind: "background",
                members: [{ id: board.id, offsetX: 0, offsetY: 0 }],
                hiddenFollowers: [],
            });
            nodeToOuterUnit.set(board.id, board.id);
            focusNodeIds.push(board.id);
            continue;
        }

        const innerOrigin = {
            x: board.frame.position.x + CANVAS_BACKGROUND_PADDING,
            y: board.frame.position.y + CANVAS_BACKGROUND_PADDING,
        };
        const innerGroups = buildLayoutGroups(visibleMembers, nodeById, hiddenChildByRootId);
        const innerUnitMap = buildNodeToUnitMap(innerGroups);
        const innerEdges = buildMappedEdges(connections, innerUnitMap);
        const innerPositions = layoutGroups(innerGroups, innerEdges, innerOrigin);

        const positionedMembers: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
        const hiddenFollowers: string[] = [];
        for (const group of innerGroups) {
            const origin = innerPositions.get(group.id) ?? { x: group.x, y: group.y };
            for (const member of group.members) {
                const node = nodeById.get(member.id);
                if (!node) continue;
                positionedMembers.push({
                    id: member.id,
                    x: origin.x + member.offsetX,
                    y: origin.y + member.offsetY,
                    width: node.frame.width,
                    height: node.frame.height,
                });
                nodeToOuterUnit.set(member.id, board.id);
            }
            for (const hiddenId of group.hiddenFollowers) {
                hiddenFollowers.push(hiddenId);
                nodeToOuterUnit.set(hiddenId, board.id);
            }
        }

        const contentBounds = computeBoundingBox(positionedMembers);
        const boardWidth = Math.max(CANVAS_BACKGROUND_MIN_WIDTH, contentBounds.right - contentBounds.left + CANVAS_BACKGROUND_PADDING * 2);
        const boardHeight = Math.max(CANVAS_BACKGROUND_MIN_HEIGHT, contentBounds.bottom - contentBounds.top + CANVAS_BACKGROUND_PADDING * 2);
        const boardLeft = contentBounds.left - CANVAS_BACKGROUND_PADDING;
        const boardTop = contentBounds.top - CANVAS_BACKGROUND_PADDING;

        boardInnerOffsets.set(
            board.id,
            positionedMembers.map((member) => ({
                id: member.id,
                offsetX: member.x - boardLeft,
                offsetY: member.y - boardTop,
            })),
        );
        boardHiddenFollowers.set(board.id, hiddenFollowers);

        outerGroups.push({
            id: board.id,
            x: board.frame.position.x,
            y: board.frame.position.y,
            width: boardWidth,
            height: boardHeight,
            sortKind: "background",
            members: [{ id: board.id, offsetX: 0, offsetY: 0 }],
            hiddenFollowers: [],
        });
        nodeToOuterUnit.set(board.id, board.id);
        focusNodeIds.push(board.id);
    }

    // 2. 收集不属于任何背景板的普通可见节点，按批次成组后加入外层排布。
    const topLevelVisibleNodes = nodes.filter(
        (node) => !isBackgroundNode(node) && !boardByMemberId.has(node.id) && !isHiddenBatchChildNode(node, nodeById),
    );
    const topLevelGroups = buildLayoutGroups(topLevelVisibleNodes, nodeById, hiddenChildByRootId);
    for (const group of topLevelGroups) {
        outerGroups.push(group);
        for (const member of group.members) {
            nodeToOuterUnit.set(member.id, group.id);
            focusNodeIds.push(member.id);
        }
        for (const hiddenId of group.hiddenFollowers) {
            nodeToOuterUnit.set(hiddenId, group.id);
        }
    }

    if (!outerGroups.length) return;

    const anchor = computeGroupOrigin(outerGroups);
    const outerEdges = buildMappedEdges(connections, nodeToOuterUnit);
    const outerPositions = layoutGroups(outerGroups, outerEdges, anchor);

    // 3. 回写外层与板内节点坐标。
    for (const group of outerGroups) {
        const targetOrigin = outerPositions.get(group.id) ?? { x: group.x, y: group.y };
        const boardOffsets = boardInnerOffsets.get(group.id);
        if (boardOffsets) {
            const originalBoard = nodeById.get(group.id);
            if (!originalBoard) continue;
            nextFrames.set(group.id, {
                x: targetOrigin.x,
                y: targetOrigin.y,
                width: group.width,
                height: group.height,
            });
            for (const item of boardOffsets) {
                nextFrames.set(item.id, {
                    x: targetOrigin.x + item.offsetX,
                    y: targetOrigin.y + item.offsetY,
                });
            }
            const dx = targetOrigin.x - originalBoard.frame.position.x;
            const dy = targetOrigin.y - originalBoard.frame.position.y;
            for (const hiddenId of boardHiddenFollowers.get(group.id) ?? []) {
                const hiddenNode = nodeById.get(hiddenId);
                if (!hiddenNode) continue;
                nextFrames.set(hiddenId, {
                    x: hiddenNode.frame.position.x + dx,
                    y: hiddenNode.frame.position.y + dy,
                });
            }
            continue;
        }

        applyGroupPlacement(group, targetOrigin, nodeById, nextFrames);
    }
}

function arrangeSelection(
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    nodeById: Map<string, CanvasNode>,
    selectedIds: Set<string>,
    boardByMemberId: Map<string, string>,
    hiddenChildByRootId: Map<string, string[]>,
    nextFrames: Map<string, { x: number; y: number; width?: number; height?: number }>,
    boardsToExpand: Set<string>,
    focusNodeIds: string[],
): void {
    const selectedBoards = [...selectedIds]
        .map((id) => nodeById.get(id))
        .filter((node): node is CanvasBackgroundNode => Boolean(node && isBackgroundNode(node)));
    const selectedBoardIds = new Set(selectedBoards.map((board) => board.id));

    // 判断是否所有非背景板选中节点都位于同一个未被选中的背景板内：若是，仅在该板内整理并扩展包裹尺寸。
    const nonBoardSelected = [...selectedIds]
        .map((id) => nodeById.get(id))
        .filter((node): node is CanvasNode => Boolean(node && !isBackgroundNode(node)));
    if (selectedBoards.length === 0 && nonBoardSelected.length >= 2) {
        const boardIds = new Set(nonBoardSelected.map((node) => boardByMemberId.get(node.id)));
        if (boardIds.size === 1) {
            const singleBoardId = [...boardIds][0];
            if (singleBoardId) {
                boardsToExpand.add(singleBoardId);
            }
        }
    }

    const visibleSelected = nonBoardSelected.filter((node) => {
        if (isHiddenBatchChildNode(node, nodeById)) return false;
        const ownerBoardId = boardByMemberId.get(node.id);
        return !ownerBoardId || !selectedBoardIds.has(ownerBoardId);
    });

    const groups: LayoutGroup[] = [];
    const nodeToUnit = new Map<string, string>();
    const boardInnerDelta = new Map<string, Array<{ id: string; offsetX: number; offsetY: number }>>();

    // 被选中的背景板作为整体参与排布，内部节点保持相对布局随板平移。
    for (const board of selectedBoards) {
        const memberNodes = resolveUniqueBoardMembers(board, nodeById, boardByMemberId);
        boardInnerDelta.set(
            board.id,
            memberNodes.map((member) => ({
                id: member.id,
                offsetX: member.frame.position.x - board.frame.position.x,
                offsetY: member.frame.position.y - board.frame.position.y,
            })),
        );
        groups.push({
            id: board.id,
            x: board.frame.position.x,
            y: board.frame.position.y,
            width: board.frame.width,
            height: board.frame.height,
            sortKind: "background",
            members: [{ id: board.id, offsetX: 0, offsetY: 0 }],
            hiddenFollowers: [],
        });
        nodeToUnit.set(board.id, board.id);
        memberNodes.forEach((member) => nodeToUnit.set(member.id, board.id));
        focusNodeIds.push(board.id);
    }

    const itemGroups = buildLayoutGroups(visibleSelected, nodeById, hiddenChildByRootId);
    for (const group of itemGroups) {
        groups.push(group);
        for (const member of group.members) {
            nodeToUnit.set(member.id, group.id);
            focusNodeIds.push(member.id);
        }
        for (const hiddenId of group.hiddenFollowers) {
            nodeToUnit.set(hiddenId, group.id);
        }
    }

    if (groups.length <= 1) return;

    const anchor = computeGroupOrigin(groups);
    const edges = buildMappedEdges(connections, nodeToUnit);
    const positions = layoutGroups(groups, edges, anchor);

    for (const group of groups) {
        const targetOrigin = positions.get(group.id) ?? { x: group.x, y: group.y };
        const innerOffsets = boardInnerDelta.get(group.id);
        if (innerOffsets) {
            nextFrames.set(group.id, { x: targetOrigin.x, y: targetOrigin.y });
            for (const item of innerOffsets) {
                nextFrames.set(item.id, {
                    x: targetOrigin.x + item.offsetX,
                    y: targetOrigin.y + item.offsetY,
                });
            }
            continue;
        }
        applyGroupPlacement(group, targetOrigin, nodeById, nextFrames);
    }
}

/**
 * 把同组内的可见节点打包成布局单元：
 * - 展开的图片批次根节点与其在当前范围内的可见子节点合并为一组（根节点在左，子节点在右排成紧凑网格）。
 * - 折叠的图片批次根节点仅占用自身尺寸，隐藏子节点登记为 hiddenFollowers 随根节点同幅平移。
 */
function buildLayoutGroups(
    visibleNodes: CanvasNode[],
    nodeById: Map<string, CanvasNode>,
    hiddenChildByRootId: Map<string, string[]>,
): LayoutGroup[] {
    const scopeIds = new Set(visibleNodes.map((node) => node.id));
    const consumedIds = new Set<string>();
    const groups: LayoutGroup[] = [];

    for (const node of visibleNodes) {
        if (!isImageNode(node) || !node.grouping.isRoot) continue;
        if (!node.grouping.expanded) {
            groups.push({
                id: node.id,
                x: node.frame.position.x,
                y: node.frame.position.y,
                width: node.frame.width,
                height: node.frame.height,
                sortKind: node.kind,
                members: [{ id: node.id, offsetX: 0, offsetY: 0 }],
                hiddenFollowers: hiddenChildByRootId.get(node.id) ?? [],
            });
            consumedIds.add(node.id);
            continue;
        }

        const children = node.grouping.childIds
            .map((childId) => nodeById.get(childId))
            .filter((child): child is CanvasImageNode => Boolean(child && isImageNode(child) && scopeIds.has(child.id)));
        if (!children.length) continue;

        const group = buildExpandedBatchGroup(node, children);
        groups.push(group);
        consumedIds.add(node.id);
        children.forEach((child) => consumedIds.add(child.id));
    }

    for (const node of visibleNodes) {
        if (consumedIds.has(node.id)) continue;
        groups.push({
            id: node.id,
            x: node.frame.position.x,
            y: node.frame.position.y,
            width: node.frame.width,
            height: node.frame.height,
            sortKind: node.kind,
            members: [{ id: node.id, offsetX: 0, offsetY: 0 }],
            hiddenFollowers: [],
        });
    }

    return groups;
}

function buildExpandedBatchGroup(root: CanvasImageNode, children: CanvasImageNode[]): LayoutGroup {
    const members: Array<{ id: string; offsetX: number; offsetY: number }> = [{ id: root.id, offsetX: 0, offsetY: 0 }];
    const startX = root.frame.width + BATCH_GROUP_GAP;
    let totalWidth = root.frame.width;
    let totalHeight = root.frame.height;
    let cursorX = startX;
    let cursorY = 0;
    let rowHeight = 0;

    children.forEach((child, index) => {
        if (index > 0 && index % BATCH_CHILDREN_MAX_COLUMNS === 0) {
            cursorX = startX;
            cursorY += rowHeight + BATCH_GROUP_GAP;
            rowHeight = 0;
        }
        members.push({ id: child.id, offsetX: cursorX, offsetY: cursorY });
        totalWidth = Math.max(totalWidth, cursorX + child.frame.width);
        rowHeight = Math.max(rowHeight, child.frame.height);
        totalHeight = Math.max(totalHeight, cursorY + rowHeight);
        cursorX += child.frame.width + BATCH_GROUP_GAP;
    });

    return {
        id: root.id,
        x: root.frame.position.x,
        y: root.frame.position.y,
        width: totalWidth,
        height: totalHeight,
        sortKind: root.kind,
        members,
        hiddenFollowers: [],
    };
}

function layoutGroups(groups: LayoutGroup[], edges: LayoutEdge[], origin: CanvasPoint): Map<string, CanvasPoint> {
    const boxes: LayoutBox[] = groups.map((group) => ({
        id: group.id,
        x: group.x,
        y: group.y,
        width: group.width,
        height: group.height,
        sortKind: group.sortKind,
    }));
    const validIds = new Set(boxes.map((box) => box.id));
    const filteredEdges = edges.filter((edge) => edge.source !== edge.target && validIds.has(edge.source) && validIds.has(edge.target));
    const connectedIds = new Set<string>();
    for (const edge of filteredEdges) {
        connectedIds.add(edge.source);
        connectedIds.add(edge.target);
    }

    const connected = boxes.filter((box) => connectedIds.has(box.id));
    const isolated = boxes.filter((box) => !connectedIds.has(box.id));
    const positions = new Map<string, CanvasPoint>();
    let flowWidth = 0;
    let nextSectionY = origin.y;

    if (connected.length > 0) {
        const flowResult = layoutConnectedFlow(connected, filteredEdges, origin);
        for (const [id, point] of flowResult.positions) positions.set(id, point);
        flowWidth = flowResult.width;
        nextSectionY = origin.y + flowResult.height + SECTION_GAP;
    }

    if (isolated.length > 0) {
        const gridPositions = layoutIsolatedGrid(isolated, { x: origin.x, y: nextSectionY }, flowWidth);
        for (const [id, point] of gridPositions) positions.set(id, point);
    }

    return positions;
}

function layoutConnectedFlow(
    items: LayoutBox[],
    edges: LayoutEdge[],
    origin: CanvasPoint,
): { positions: Map<string, CanvasPoint>; width: number; height: number } {
    const graph = new dagre.graphlib.Graph({ multigraph: false, compound: false });
    graph.setGraph({
        rankdir: "LR",
        nodesep: FLOW_NODE_GAP,
        ranksep: FLOW_RANK_GAP,
        edgesep: 24,
        marginx: 0,
        marginy: 0,
    });
    graph.setDefaultEdgeLabel(() => ({}));

    const sortedItems = [...items].sort(compareByReadingOrder);
    for (const item of sortedItems) {
        graph.setNode(item.id, { width: Math.max(1, item.width), height: Math.max(1, item.height) });
    }
    for (const edge of edges) {
        graph.setEdge(edge.source, edge.target);
    }

    dagre.layout(graph);

    const rawRects: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
    for (const item of sortedItems) {
        const laidOut = graph.node(item.id);
        rawRects.push({
            id: item.id,
            x: laidOut.x - item.width / 2,
            y: laidOut.y - item.height / 2,
            width: item.width,
            height: item.height,
        });
    }

    const bounds = computeBoundingBox(rawRects);
    const positions = new Map<string, CanvasPoint>();
    for (const rect of rawRects) {
        positions.set(rect.id, {
            x: origin.x + (rect.x - bounds.left),
            y: origin.y + (rect.y - bounds.top),
        });
    }
    return {
        positions,
        width: bounds.right - bounds.left,
        height: bounds.bottom - bounds.top,
    };
}

function layoutIsolatedGrid(items: LayoutBox[], origin: CanvasPoint, preferredWidth: number): Map<string, CanvasPoint> {
    const sorted = [...items].sort((first, second) => {
        const kindDiff = ISOLATED_KIND_ORDER[first.sortKind] - ISOLATED_KIND_ORDER[second.sortKind];
        return kindDiff !== 0 ? kindDiff : compareByReadingOrder(first, second);
    });
    const totalArea = sorted.reduce(
        (sum, item) => sum + (item.width + GRID_HORIZONTAL_GAP) * (item.height + GRID_VERTICAL_GAP),
        0,
    );
    const maxItemWidth = Math.max(...sorted.map((item) => item.width));
    const balancedWidth = Math.min(MAX_ISOLATED_GRID_WIDTH, Math.max(MIN_ISOLATED_GRID_WIDTH, Math.ceil(Math.sqrt(totalArea * 1.6))));
    const maxRowWidth = Math.max(maxItemWidth, preferredWidth > 0 ? preferredWidth : balancedWidth);

    const positions = new Map<string, CanvasPoint>();
    let cursorX = origin.x;
    let cursorY = origin.y;
    let rowHeight = 0;

    for (const item of sorted) {
        if (cursorX > origin.x && cursorX - origin.x + item.width > maxRowWidth) {
            cursorX = origin.x;
            cursorY += rowHeight + GRID_VERTICAL_GAP;
            rowHeight = 0;
        }
        positions.set(item.id, { x: cursorX, y: cursorY });
        cursorX += item.width + GRID_HORIZONTAL_GAP;
        rowHeight = Math.max(rowHeight, item.height);
    }
    return positions;
}

function applyGroupPlacement(
    group: LayoutGroup,
    targetOrigin: CanvasPoint,
    nodeById: Map<string, CanvasNode>,
    nextFrames: Map<string, { x: number; y: number; width?: number; height?: number }>,
): void {
    const rootNode = nodeById.get(group.id);
    const dx = rootNode ? targetOrigin.x - rootNode.frame.position.x : 0;
    const dy = rootNode ? targetOrigin.y - rootNode.frame.position.y : 0;

    for (const member of group.members) {
        nextFrames.set(member.id, {
            x: targetOrigin.x + member.offsetX,
            y: targetOrigin.y + member.offsetY,
        });
    }
    for (const hiddenId of group.hiddenFollowers) {
        const hiddenNode = nodeById.get(hiddenId);
        if (!hiddenNode) continue;
        nextFrames.set(hiddenId, {
            x: hiddenNode.frame.position.x + dx,
            y: hiddenNode.frame.position.y + dy,
        });
    }
}

/** 节点若同时出现在多个背景板中，以后出现的背景板为准（与 reconcileBackgroundBoardMembership 一致）。 */
function buildBoardMembershipMap(nodes: CanvasNode[]): Map<string, string> {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const membership = new Map<string, string>();
    for (const node of nodes) {
        if (!isBackgroundNode(node)) continue;
        for (const memberId of node.memberNodeIds) {
            const member = nodeById.get(memberId);
            if (member && !isBackgroundNode(member)) {
                membership.set(memberId, node.id);
            }
        }
    }
    return membership;
}

function resolveUniqueBoardMembers(
    board: CanvasBackgroundNode,
    nodeById: Map<string, CanvasNode>,
    boardByMemberId: Map<string, string>,
): CanvasNode[] {
    const seen = new Set<string>();
    const result: CanvasNode[] = [];
    for (const memberId of board.memberNodeIds) {
        if (seen.has(memberId) || boardByMemberId.get(memberId) !== board.id) continue;
        const member = nodeById.get(memberId);
        if (!member || isBackgroundNode(member)) continue;
        seen.add(memberId);
        result.push(member);
    }
    return result;
}

function buildHiddenBatchChildMap(nodes: CanvasNode[]): Map<string, string[]> {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const map = new Map<string, string[]>();
    for (const node of nodes) {
        if (!isImageNode(node) || !node.grouping.isRoot || node.grouping.expanded) continue;
        const children = node.grouping.childIds.filter((childId) => nodeById.has(childId));
        if (children.length) map.set(node.id, children);
    }
    return map;
}

function isHiddenBatchChildNode(node: CanvasNode, nodeById: Map<string, CanvasNode>): boolean {
    if (!isImageNode(node) || !node.grouping.rootId) return false;
    const root = nodeById.get(node.grouping.rootId);
    return Boolean(root && isImageNode(root) && !root.grouping.expanded);
}

function buildNodeToUnitMap(groups: LayoutGroup[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const group of groups) {
        for (const member of group.members) {
            map.set(member.id, group.id);
        }
        for (const hiddenId of group.hiddenFollowers) {
            map.set(hiddenId, group.id);
        }
    }
    return map;
}

function buildMappedEdges(connections: CanvasConnection[], nodeToUnit: Map<string, string>): LayoutEdge[] {
    const seen = new Set<string>();
    const edges: LayoutEdge[] = [];
    for (const connection of connections) {
        const source = nodeToUnit.get(connection.source.nodeId);
        const target = nodeToUnit.get(connection.target.nodeId);
        if (!source || !target || source === target) continue;
        const key = `${source}->${target}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ source, target });
    }
    return edges;
}

function computeGroupOrigin(groups: LayoutGroup[]): CanvasPoint {
    return {
        x: Math.min(...groups.map((group) => group.x)),
        y: Math.min(...groups.map((group) => group.y)),
    };
}

function computeBoundingBox(rects: Array<{ x: number; y: number; width: number; height: number }>) {
    return rects.reduce(
        (acc, rect) => ({
            left: Math.min(acc.left, rect.x),
            top: Math.min(acc.top, rect.y),
            right: Math.max(acc.right, rect.x + rect.width),
            bottom: Math.max(acc.bottom, rect.y + rect.height),
        }),
        { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
}

function compareByReadingOrder(first: { x: number; y: number; id: string }, second: { x: number; y: number; id: string }): number {
    if (first.y !== second.y) return first.y - second.y;
    if (first.x !== second.x) return first.x - second.x;
    return first.id.localeCompare(second.id);
}
