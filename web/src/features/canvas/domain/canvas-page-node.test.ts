import assert from "node:assert/strict";
import test from "node:test";

import { createBackgroundNode, createImageNode, createStoryboardNode, createTextNode, createVideoNode } from "../constants.ts";
import { MINIMUM_CONTENT_NODE_DIMENSION } from "../utils/canvas-node-size.ts";
import {
    applyCanvasNodeConfig,
    generationNodeSize,
    centeredNodeFrame,
    createCanvasConnection,
    findCanvasConnectionDropTarget,
    resolveConnectedNodeDropPosition,
    normalizeCanvasConnection,
    resetInterruptedCanvasNodes,
    selectCanvasNodesInRectangle,
    updateCanvasNodeSelection,
    moveCanvasNodesFromOrigins,
    applyGeneratedImageToBatchNodes,
    synchronizeImageBatchRootExecution,
    expandBackgroundBoardsToMembers,
    reconcileBackgroundBoardMembership,
    normalizeBackgroundBoardMembers,
    updateBackgroundBoardFrame,
    createBackgroundLabel,
    findNonOverlappingCanvasNodePosition,
    arrangeCanvasAgentTaskNodes,
} from "./canvas-page-node.ts";

test("新节点位置会避开已有节点并优先向右顶对齐排布", () => {
    const existing = createImageNode({ id: "image-1", position: { x: 0, y: 0 } });
    const position = findNonOverlappingCanvasNodePosition([existing], { x: 0, y: 0 }, 200, 120);

    assert.equal(position.x, existing.frame.position.x + existing.frame.width + 54);
    assert.equal(position.y, existing.frame.position.y);
});

test("引用生成节点按拖拽方向将接入端对齐鼠标落点", () => {
    assert.deepEqual(
        resolveConnectedNodeDropPosition({ x: 900, y: 700 }, "source", 630, 354),
        { x: 900, y: 523 },
    );
    assert.deepEqual(
        resolveConnectedNodeDropPosition({ x: 200, y: 700 }, "target", 510, 360),
        { x: -310, y: 520 },
    );
});

test("连续创建多种尺寸节点时按从左到右、顶对齐、满行换行整齐排布", () => {
    const center = { x: 1000, y: 800 };
    const factories = [
        () => createTextNode({ id: "text-1", position: { x: 0, y: 0 } }),
        () => createTextNode({ id: "text-2", position: { x: 0, y: 0 } }),
        () => createImageNode({ id: "image-1", position: { x: 0, y: 0 } }),
        () => createImageNode({ id: "image-2", position: { x: 0, y: 0 } }),
        () => createVideoNode({ id: "video-1", position: { x: 0, y: 0 } }),
        () => createVideoNode({ id: "video-2", position: { x: 0, y: 0 } }),
    ];
    const placed = [];
    for (const create of factories) {
        const draft = create();
        const preferred = { x: center.x - draft.frame.width / 2, y: center.y - draft.frame.height / 2 };
        const position = findNonOverlappingCanvasNodePosition(placed, preferred, draft.frame.width, draft.frame.height);
        placed.push({ ...draft, frame: { ...draft.frame, position } });
    }

    const row1 = placed.slice(0, 3);
    const row2 = placed.slice(3, 6);
    // 第一行顶对齐且严格从左到右排列
    assert.equal(row1[1].frame.position.y, row1[0].frame.position.y);
    assert.equal(row1[2].frame.position.y, row1[0].frame.position.y);
    assert.equal(row1[1].frame.position.x, row1[0].frame.position.x + row1[0].frame.width + 54);
    assert.equal(row1[2].frame.position.x, row1[1].frame.position.x + row1[1].frame.width + 54);
    // 第二行换行到第一行最高节点下方、左边缘与第一行对齐且从左到右排列
    const row1Bottom = Math.max(...row1.map((node) => node.frame.position.y + node.frame.height));
    assert.equal(row2[0].frame.position.x, row1[0].frame.position.x);
    assert.equal(row2[0].frame.position.y, row1Bottom + 54);
    assert.equal(row2[1].frame.position.y, row2[0].frame.position.y);
    assert.equal(row2[2].frame.position.y, row2[0].frame.position.y);
    assert.equal(row2[1].frame.position.x, row2[0].frame.position.x + row2[0].frame.width + 54);
    assert.equal(row2[2].frame.position.x, row2[1].frame.position.x + row2[1].frame.width + 54);
});

test("单次 Agent 任务按类型分行排布在同一区域内且避让既有任务区域", () => {
    const existing = createTextNode({ id: "old-text", position: { x: 0, y: 0 } });
    // 模拟单次任务穿插创建 2 个图片、2 个视频、2 个文本节点
    const taskNodes = [
        createImageNode({ id: "img-1", position: { x: 0, y: 0 } }),
        createVideoNode({ id: "vid-1", position: { x: 0, y: 0 } }),
        createTextNode({ id: "txt-1", position: { x: 0, y: 0 } }),
        createImageNode({ id: "img-2", position: { x: 0, y: 0 } }),
        createVideoNode({ id: "vid-2", position: { x: 0, y: 0 } }),
        createTextNode({ id: "txt-2", position: { x: 0, y: 0 } }),
    ];
    const arranged = arrangeCanvasAgentTaskNodes(
        [existing, ...taskNodes],
        taskNodes.map((node) => node.id),
    );
    const byId = new Map(arranged.map((node) => [node.id, node]));
    const oldText = byId.get("old-text")!;
    const img1 = byId.get("img-1")!;
    const img2 = byId.get("img-2")!;
    const vid1 = byId.get("vid-1")!;
    const vid2 = byId.get("vid-2")!;
    const txt1 = byId.get("txt-1")!;
    const txt2 = byId.get("txt-2")!;

    // 原有节点保持不动，新任务整块区域避让原有节点
    assert.deepEqual(oldText.frame.position, { x: 0, y: 0 });
    assert.ok(img1.frame.position.x >= oldText.frame.position.x + oldText.frame.width + 54);

    // 图片、视频、文本各占一行，行内顶对齐，不同行左对齐
    assert.equal(img2.frame.position.y, img1.frame.position.y);
    assert.equal(img2.frame.position.x, img1.frame.position.x + img1.frame.width + 54);

    assert.equal(vid1.frame.position.x, img1.frame.position.x);
    assert.equal(vid1.frame.position.y, img1.frame.position.y + img1.frame.height + 54);
    assert.equal(vid2.frame.position.y, vid1.frame.position.y);
    assert.equal(vid2.frame.position.x, vid1.frame.position.x + vid1.frame.width + 54);

    assert.equal(txt1.frame.position.x, img1.frame.position.x);
    assert.equal(txt1.frame.position.y, vid1.frame.position.y + vid1.frame.height + 54);
    assert.equal(txt2.frame.position.y, txt1.frame.position.y);
    assert.equal(txt2.frame.position.x, txt1.frame.position.x + txt1.frame.width + 54);
});

test("背景板默认尺寸并可扩展包裹成员", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 } });
    const member = createTextNode({ id: "text-1", position: { x: 0, y: 0 } });
    const withMember = { ...board, memberNodeIds: [member.id] };
    const expanded = expandBackgroundBoardsToMembers([withMember, member])[0];
    assert.equal(board.frame.width, 960);
    assert.ok(expanded.frame.width >= member.frame.width + 64);
});

test("节点从背景板外拖入时建立归属，完全移出时解除归属", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 } });
    const member = createTextNode({ id: "text-1", position: { x: 100, y: 100 } });
    const entered = reconcileBackgroundBoardMembership([board, member], new Set([member.id]), new Set());
    assert.deepEqual((entered[0].kind === "background" ? entered[0].memberNodeIds : []), [member.id]);
    const movedOut = { ...member, frame: { ...member.frame, position: { x: 2000, y: 2000 } } };
    const exited = reconcileBackgroundBoardMembership([entered[0], movedOut], new Set([member.id]), new Set([member.id]));
    assert.deepEqual((exited[0].kind === "background" ? exited[0].memberNodeIds : []), []);
});

test("重叠背景板按场景中靠后的背景板建立唯一归属", () => {
    const firstBoard = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 } });
    const secondBoard = createBackgroundNode({ id: "background-2", position: { x: 0, y: 0 } });
    const member = createTextNode({ id: "text-1", position: { x: 100, y: 100 } });
    const [normalizedFirst, normalizedSecond] = reconcileBackgroundBoardMembership([firstBoard, secondBoard, member], new Set([member.id]), new Set());
    assert.deepEqual(normalizedFirst.kind === "background" ? normalizedFirst.memberNodeIds : [], []);
    assert.deepEqual(normalizedSecond.kind === "background" ? normalizedSecond.memberNodeIds : [], [member.id]);
});

test("恢复文档时清理不存在的成员和背景板互相引用", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 }, memberNodeIds: ["missing", "background-2"] });
    const otherBoard = createBackgroundNode({ id: "background-2", position: { x: 0, y: 0 }, memberNodeIds: [board.id] });
    const [normalized] = normalizeBackgroundBoardMembers([board, otherBoard]);
    assert.deepEqual(normalized.kind === "background" ? normalized.memberNodeIds : [], []);
});

test("恢复文档时补齐缺失的背景板文字描述并夹回板内", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 } });
    const legacy = { ...board, labels: undefined } as unknown as typeof board;
    const [missing] = normalizeBackgroundBoardMembers([legacy]);
    assert.deepEqual(missing.kind === "background" ? missing.labels : null, []);

    const dirty = {
        ...board,
        labels: [
            { id: "", text: "无效", x: 0, y: 0, color: "#111111", fontSize: 16 },
            { id: "label-1", text: "说明", x: -40, y: 4000, color: "#ffffff", fontSize: 99 },
        ],
    };
    const [normalized] = normalizeBackgroundBoardMembers([dirty]);
    assert.equal(normalized.kind, "background");
    if (normalized.kind !== "background") return;
    assert.equal(normalized.labels.length, 1);
    assert.equal(normalized.labels[0]?.id, "label-1");
    assert.equal(normalized.labels[0]?.color, "#ffffff");
    assert.equal(normalized.labels[0]?.fontSize, 72);
    assert.ok((normalized.labels[0]?.x ?? 0) >= 8);
    assert.ok((normalized.labels[0]?.y ?? 0) <= normalized.frame.height - 8);
});

test("背景板文字描述默认跟随主题色，旧的固定深色也会改写", () => {
    const created = createBackgroundLabel({ id: "label-1", text: "说明", x: 24, y: 24 }, 960, 640);
    assert.equal(created.color, "var(--studio-ink)");
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 } });
    const labeled = { ...board, labels: [{ id: "label-1", text: "说明", x: 24, y: 24, color: "#1c1917", fontSize: 16 }, { id: "label-2", text: "强调", x: 24, y: 48, color: "var(--studio-danger)", fontSize: 16 }] };
    const [normalized] = normalizeBackgroundBoardMembers([labeled]);
    assert.equal(normalized.kind, "background");
    if (normalized.kind !== "background") return;
    assert.equal(normalized.labels[0]?.color, "var(--studio-ink)");
    assert.equal(normalized.labels[1]?.color, "var(--studio-danger)");
});

test("背景板左上角移动时文字描述保持画面位置，缩小后夹回板内", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 100, y: 80 } });
    const labeled = { ...board, labels: [{ id: "label-1", text: "说明", x: 30, y: 40, color: "#111827", fontSize: 16 }] };
    const moved = updateBackgroundBoardFrame(labeled, { position: { x: 40, y: 80 }, width: board.frame.width + 60 });
    assert.equal(moved.kind, "background");
    if (moved.kind !== "background") return;
    assert.equal(moved.frame.position.x + moved.labels[0].x, 130);
    assert.equal(moved.frame.position.y + moved.labels[0].y, 120);

    const far = { ...board, labels: [{ id: "label-1", text: "说明", x: 900, y: 600, color: "#111827", fontSize: 16 }] };
    const shrunk = updateBackgroundBoardFrame(far, { width: 320, height: 220 });
    assert.equal(shrunk.labels[0].x, 264);
    assert.equal(shrunk.labels[0].y, 188);
    assert.ok(shrunk.labels[0].x < shrunk.frame.width);
    assert.ok(shrunk.labels[0].y < shrunk.frame.height);
});

test("背景板为包裹成员而移动时文字描述保持画面位置", () => {
    const board = createBackgroundNode({ id: "background-1", position: { x: 0, y: 0 }, memberNodeIds: ["text-1"] });
    const labeled = { ...board, labels: [{ id: "label-1", text: "说明", x: 48, y: 64, color: "#111827", fontSize: 16 }] };
    const member = createTextNode({ id: "text-1", position: { x: 0, y: 0 } });
    const expanded = expandBackgroundBoardsToMembers([labeled, member])[0];
    assert.equal(expanded.kind, "background");
    if (expanded.kind !== "background") return;
    assert.equal(expanded.frame.position.x + expanded.labels[0].x, 48);
    assert.equal(expanded.frame.position.y + expanded.labels[0].y, 64);
});

test("修改空图片节点尺寸配置时保持中心点不变", () => {
    const node = createImageNode({ id: "image-1", position: { x: 100, y: 80 } });
    const updated = applyCanvasNodeConfig(node, { size: "16:9" });

    assert.equal(updated.kind, "image");
    assert.equal(updated.generation.size, "16:9");
    assert.equal(updated.frame.position.x + updated.frame.width / 2, node.frame.position.x + node.frame.width / 2);
    assert.equal(updated.frame.position.y + updated.frame.height / 2, node.frame.position.y + node.frame.height / 2);
});

test("已有内容的图片节点修改配置时不自动调整尺寸", () => {
    const node = createImageNode({ id: "image-1", position: { x: 100, y: 80 } });
    node.content.source = "image:stored";

    const updated = applyCanvasNodeConfig(node, { size: "16:9" });

    assert.deepEqual(updated.frame, node.frame);
});

test("文本和分镜节点按比例调整时短边至少为500", () => {
    const text = createTextNode({ id: "text-1", position: { x: 0, y: 0 } });
    const storyboard = createStoryboardNode({ id: "storyboard-1", position: { x: 0, y: 0 } });

    const portraitText = applyCanvasNodeConfig(text, { size: "9:16" });
    const landscapeStoryboard = applyCanvasNodeConfig(storyboard, { size: "16:9" });

    assert.equal(portraitText.frame.width, MINIMUM_CONTENT_NODE_DIMENSION);
    assert.equal(Math.round(portraitText.frame.height), 1067);
    assert.equal(Math.round(landscapeStoryboard.frame.width), 1067);
    assert.equal(landscapeStoryboard.frame.height, MINIMUM_CONTENT_NODE_DIMENSION);
});

test("连接使用明确的源端点和目标端点", () => {
    const first = createTextNode({ id: "text-1", position: { x: 0, y: 0 } });
    const second = createImageNode({ id: "image-1", position: { x: 400, y: 0 } });

    assert.deepEqual(normalizeCanvasConnection(first.id, second.id, [first, second]), {
        source: { nodeId: "text-1" },
        target: { nodeId: "image-1" },
    });
    assert.deepEqual(createCanvasConnection("connection-1", first.id, second.id, "right", "left"), {
        id: "connection-1",
        source: { nodeId: "text-1", portId: "right" },
        target: { nodeId: "image-1", portId: "left" },
    });
});

test("刷新后只把没有服务端任务标识的运行节点标记为失败", () => {
    const resumable = createImageNode({ id: "image-1", position: { x: 0, y: 0 } });
    resumable.execution = { phase: "running", taskId: "task-1" };
    const interrupted = createImageNode({ id: "image-2", position: { x: 0, y: 0 } });
    interrupted.execution = { phase: "running" };

    const [first, second] = resetInterruptedCanvasNodes([resumable, interrupted]);

    assert.equal(first.execution.phase, "running");
    assert.equal(second.execution.phase, "failed");
    assert.equal(second.execution.errorMessage, "页面刷新后生成已中断，请重新生成。");
});

test("刷新后会把同步分镜生成标记为可重新生成", () => {
    const storyboard = createStoryboardNode({ id: "storyboard-1", position: { x: 0, y: 0 } });
    storyboard.execution = { phase: "running" };

    const [restored] = resetInterruptedCanvasNodes([storyboard]);

    assert.equal(restored.execution.phase, "failed");
    assert.equal(restored.execution.errorMessage, "页面刷新后生成已中断，请重新生成。");
});

test("批次根节点跟随子节点判定：子节点可恢复时保持运行中", () => {
    const root = createImageNode({ id: "image-root", position: { x: 0, y: 0 } });
    root.execution = { phase: "running" };
    root.grouping = { ...root.grouping, isRoot: true, childIds: ["image-child-1", "image-child-2"] };
    const resumableChild = createImageNode({ id: "image-child-1", position: { x: 0, y: 0 } });
    resumableChild.execution = { phase: "running", taskId: "task-1" };
    const interruptedChild = createImageNode({ id: "image-child-2", position: { x: 0, y: 0 } });
    interruptedChild.execution = { phase: "running" };

    const [resumableRoot, , interruptedRootChild] = resetInterruptedCanvasNodes([root, resumableChild, interruptedChild]);

    assert.equal(resumableRoot.execution.phase, "running");
    assert.equal(interruptedRootChild.execution.phase, "failed");
});

test("批次根节点没有可恢复子节点时仍然标记失败", () => {
    const root = createImageNode({ id: "image-root", position: { x: 0, y: 0 } });
    root.execution = { phase: "running" };
    root.grouping = { ...root.grouping, isRoot: true, childIds: ["image-child-1"] };
    const child = createImageNode({ id: "image-child-1", position: { x: 0, y: 0 } });
    child.execution = { phase: "running" };

    const [restoredRoot] = resetInterruptedCanvasNodes([root, child]);

    assert.equal(restoredRoot.execution.phase, "failed");
    assert.equal(restoredRoot.execution.errorMessage, "页面刷新后生成已中断，请重新生成。");
});

test("框选只返回与矩形相交的节点标识", () => {
    const first = createTextNode({ id: "text-1", position: { x: 10, y: 10 } });
    const second = createImageNode({ id: "image-1", position: { x: 500, y: 500 } });

    assert.deepEqual(selectCanvasNodesInRectangle([first, second], { left: 0, top: 0, right: 200, bottom: 200 }), ["text-1"]);
});

test("框选背景板时必须完整包裹背景板，内部框选仅选中子节点", () => {
    const board = createBackgroundNode({ id: "board-1", position: { x: 0, y: 0 }, memberNodeIds: ["n1", "n2"] });
    const rawFirst = createImageNode({ id: "n1", position: { x: 60, y: 60 } });
    const rawSecond = createImageNode({ id: "n2", position: { x: 240, y: 60 } });
    const first = { ...rawFirst, frame: { ...rawFirst.frame, width: 120, height: 120 } };
    const second = { ...rawSecond, frame: { ...rawSecond.frame, width: 120, height: 120 } };
    const nodes = [board, first, second];

    // 背景板内部框选多个子节点：不选中背景板
    assert.deepEqual(selectCanvasNodesInRectangle(nodes, { left: 50, top: 50, right: 380, bottom: 200 }), ["n1", "n2"]);

    // 跨过背景板边线但未完整包裹：仍不选中背景板
    assert.deepEqual(selectCanvasNodesInRectangle(nodes, { left: -20, top: 50, right: 380, bottom: 200 }), ["n1", "n2"]);

    // 完整包裹整个背景板：背景板与其内部节点一并选中
    assert.deepEqual(
        selectCanvasNodesInRectangle(nodes, { left: -10, top: -10, right: board.frame.width + 10, bottom: board.frame.height + 10 }),
        ["board-1", "n1", "n2"],
    );
});

test("连接拖放优先命中节点内部", () => {
    const source = createTextNode({ id: "text-1", position: { x: 0, y: 0 } });
    const target = createImageNode({ id: "image-1", position: { x: 400, y: 0 } });

    assert.deepEqual(
        findCanvasConnectionDropTarget([source, target], "text-1", "source", { x: 450, y: 100 }, 1, 32, 40),
        { nodeId: "image-1", isNearNode: true },
    );
});

test("追加选择会切换目标节点，普通选择只保留目标节点", () => {
    assert.deepEqual([...updateCanvasNodeSelection(new Set(["node-1"]), "node-2", false)], ["node-2"]);
    assert.deepEqual([...updateCanvasNodeSelection(new Set(["node-1"]), "node-2", true)], ["node-1", "node-2"]);
    assert.deepEqual([...updateCanvasNodeSelection(new Set(["node-1", "node-2"]), "node-2", true)], ["node-1"]);
});

test("拖动节点按照初始位置统一偏移", () => {
    const node = createTextNode({ id: "text-1", position: { x: 10, y: 20 } });
    const [moved] = moveCanvasNodesFromOrigins([node], [{ id: "text-1", x: 10, y: 20 }], 30, -5);
    assert.deepEqual(moved.frame.position, { x: 40, y: 15 });
});

test("批量图片生成结果只写入目标子节点并同步根节点进度", () => {
    const root = createImageNode({ id: "root", position: { x: 0, y: 0 } });
    root.grouping = { ...root.grouping, isRoot: true, childIds: ["child-1", "child-2"] };
    root.execution = { phase: "running", progress: 0 };
    const firstChild = createImageNode({ id: "child-1", position: { x: 400, y: 0 } });
    firstChild.grouping = { ...firstChild.grouping, rootId: "root" };
    firstChild.execution = { phase: "running" };
    const secondChild = createImageNode({ id: "child-2", position: { x: 800, y: 0 } });
    secondChild.grouping = { ...secondChild.grouping, rootId: "root" };
    secondChild.execution = { phase: "running" };

    const updated = applyGeneratedImageToBatchNodes([root, firstChild, secondChild], {
        rootId: "root",
        targetId: "child-1",
        attributes: { content: "image:generated", status: "success" },
        width: 200,
        height: 100,
    });

    const updatedRoot = updated[0];
    const updatedChild = updated[1];
    assert.equal(updatedRoot.kind === "image" ? updatedRoot.grouping.primaryImageId : "", undefined);
    assert.equal(updatedRoot.kind === "image" ? updatedRoot.content.source : "", "");
    assert.equal(updatedRoot.execution.phase, "running");
    assert.equal(updatedRoot.execution.progress, 50);
    assert.equal(updatedChild.kind === "image" ? updatedChild.content.source : "", "image:generated");
});

test("批量图片生成结果把服务端风格快照同步到根节点和子节点", () => {
    const root = createImageNode({ id: "root", position: { x: 0, y: 0 } });
    root.grouping = { ...root.grouping, isRoot: true, childIds: ["child-1"] };
    root.execution = { phase: "running" };
    const child = createImageNode({ id: "child-1", position: { x: 400, y: 0 } });
    child.grouping = { ...child.grouping, rootId: "root" };
    child.execution = { phase: "running" };

    const snapshot = { id: 7, name: "电影感", generationType: "image" as const, stylePrompt: "cinematic" };
    const updated = applyGeneratedImageToBatchNodes([root, child], {
        rootId: "root",
        targetId: "child-1",
        attributes: { content: "image:generated", status: "success", generationStyleIds: [7], generationStyleSnapshots: [snapshot] },
        width: 200,
        height: 100,
    });

    assert.deepEqual(updated[0].kind === "image" ? updated[0].generation.generationStyleSnapshots : [], [snapshot]);
    assert.deepEqual(updated[1].kind === "image" ? updated[1].generation.generationStyleSnapshots : [], [snapshot]);
});

test("批量图片全部结束后根节点汇总部分失败状态", () => {
    const root = createImageNode({ id: "root", position: { x: 0, y: 0 } });
    root.grouping = { ...root.grouping, isRoot: true, childIds: ["child-1", "child-2"] };
    root.execution = { phase: "running", progress: 50 };
    const succeededChild = createImageNode({ id: "child-1", position: { x: 400, y: 0 } });
    succeededChild.grouping = { ...succeededChild.grouping, rootId: "root" };
    succeededChild.execution = { phase: "succeeded" };
    const failedChild = createImageNode({ id: "child-2", position: { x: 800, y: 0 } });
    failedChild.grouping = { ...failedChild.grouping, rootId: "root" };
    failedChild.execution = { phase: "failed", errorMessage: "生成失败" };

    const [updatedRoot] = synchronizeImageBatchRootExecution([root, succeededChild, failedChild], root.id);

    assert.equal(updatedRoot.execution.phase, "failed");
    assert.equal(updatedRoot.execution.progress, 100);
    assert.equal(updatedRoot.execution.errorMessage, "部分图片生成失败（成功 1/2）");
});

test("空媒体节点按配置和像素尺寸切换方向，保持中心并与生成占位框一致", () => {
    const input = { id: "output", position: { x: 120, y: 30 } };
    for (const original of [createImageNode(input), createVideoNode(input)]) {
        const portrait = applyCanvasNodeConfig(original, {}, "9:16");
        assert.equal(portrait.frame.width / portrait.frame.height, 9 / 16);
        const landscape = applyCanvasNodeConfig(portrait, { size: "1280x720" }, "9:16");
        assert.equal(landscape.frame.width / landscape.frame.height, 16 / 9);
        const updated = applyCanvasNodeConfig(landscape, { size: "720 × 1280" });
        assert.deepEqual(updated.frame, portrait.frame);
        assert.deepEqual(updated.frame, centeredNodeFrame(original.frame, generationNodeSize(original.kind, "9:16")));
        assert.deepEqual(applyCanvasNodeConfig(updated, { size: "auto" }).frame, updated.frame);
        assert.deepEqual(applyCanvasNodeConfig(updated, { size: "0:16" }).frame, updated.frame);
    }
});

test("复用旧节点生成和批量新增节点的比例一致，保留已经等比缩放的画框", () => {
    const position = { x: 0, y: 0 };
    for (const kind of ["image", "video"] as const) {
        const size = generationNodeSize(kind, "9:16");
        assert.deepEqual(generationNodeSize(kind, "720x1280", { position, width: 640, height: 360 }), size);
        assert.deepEqual(generationNodeSize(kind, "9:16", { position, width: 270, height: 480 }), { width: 270, height: 480 });
        assert.equal(size.width / size.height, 9 / 16);
    }
    assert.deepEqual(generationNodeSize("video", "720x1280"), { width: 354.375, height: 630 });
});

test("生成配置不改变已有视频、自由缩放或批次信息卡的布局", () => {
    const input = { id: "node", position: { x: 20, y: 50 } };
    const video = createVideoNode(input);
    video.content.source = "video:stored";
    const image = createImageNode(input);
    image.frame.freeResize = true;
    const batch = createImageNode(input);
    batch.grouping.isRoot = true;
    for (const node of [video, image, batch]) {
        assert.deepEqual(applyCanvasNodeConfig(node, { size: "9:16" }).frame, node.frame);
    }
});

test("设定图使用技能比例，优先于历史生图设置", () => {
    const image = createImageNode({ id: "sheet", position: { x: 0, y: 0 } });
    const updated = applyCanvasNodeConfig(image, {
        settingGraph: { id: 1, name: "设定图", systemPrompt: "", targetType: "canvasSettingGraph", aspectRatio: "9:16" },
        size: "16:9",
    });
    assert.equal(updated.frame.width / updated.frame.height, 9 / 16);
});
