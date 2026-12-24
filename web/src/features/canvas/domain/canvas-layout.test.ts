import assert from "node:assert/strict";
import test from "node:test";

import {
    CANVAS_BACKGROUND_PADDING,
    createBackgroundNode,
    createImageNode,
    createTextNode,
    createVideoNode,
} from "../constants.ts";
import type { CanvasConnection, CanvasNode } from "../types.ts";
import { arrangeCanvasLayout } from "./canvas-layout.ts";

function connect(id: string, sourceId: string, targetId: string): CanvasConnection {
    return { id, source: { nodeId: sourceId }, target: { nodeId: targetId } };
}

function overlaps(first: CanvasNode, second: CanvasNode): boolean {
    return (
        first.frame.position.x < second.frame.position.x + second.frame.width &&
        first.frame.position.x + first.frame.width > second.frame.position.x &&
        first.frame.position.y < second.frame.position.y + second.frame.height &&
        first.frame.position.y + first.frame.height > second.frame.position.y
    );
}

test("全画布整理将有连线节点按从左到右拓扑分层，无连线节点规整排在下方网格", () => {
    const text = createTextNode({ id: "t1", position: { x: 900, y: 400 } });
    const img1 = createImageNode({ id: "i1", position: { x: 100, y: 800 } });
    const img2 = createImageNode({ id: "i2", position: { x: 120, y: 100 } });
    const video = createVideoNode({ id: "v1", position: { x: 0, y: 0 } });
    const stray1 = createImageNode({ id: "s1", position: { x: 2000, y: 50 } });
    const stray2 = createImageNode({ id: "s2", position: { x: 2020, y: 60 } });

    const result = arrangeCanvasLayout(
        [text, img1, img2, video, stray1, stray2],
        [
            connect("c1", "t1", "i1"),
            connect("c2", "t1", "i2"),
            connect("c3", "i1", "v1"),
            connect("c4", "i2", "v1"),
        ],
    );

    const byId = new Map(result.nodes.map((node) => [node.id, node]));
    const nt = byId.get("t1")!;
    const ni1 = byId.get("i1")!;
    const ni2 = byId.get("i2")!;
    const nv = byId.get("v1")!;
    const ns1 = byId.get("s1")!;
    const ns2 = byId.get("s2")!;

    assert.equal(result.scope, "full");
    assert.ok(result.movedCount > 0);
    // 严格从左到右分层：t1 < i1/i2 < v1
    assert.ok(nt.frame.position.x + nt.frame.width < ni1.frame.position.x);
    assert.ok(nt.frame.position.x + nt.frame.width < ni2.frame.position.x);
    assert.ok(ni1.frame.position.x + ni1.frame.width < nv.frame.position.x);
    assert.ok(ni2.frame.position.x + ni2.frame.width < nv.frame.position.x);
    // 游离节点位于流程区域下方且彼此顶对齐不重叠
    const flowBottom = Math.max(...[nt, ni1, ni2, nv].map((node) => node.frame.position.y + node.frame.height));
    assert.ok(ns1.frame.position.y >= flowBottom);
    assert.equal(ns1.frame.position.y, ns2.frame.position.y);
    assert.equal(overlaps(ns1, ns2), false);
});

test("选中 2 个及以上节点时只整理选中节点，未选中节点保持不动", () => {
    const a = createTextNode({ id: "a", position: { x: 800, y: 300 } });
    const b = createImageNode({ id: "b", position: { x: 100, y: 320 } });
    const untouched = createVideoNode({ id: "u", position: { x: 500, y: 1200 } });

    const result = arrangeCanvasLayout(
        [a, b, untouched],
        [connect("c1", "a", "b")],
        { selectedNodeIds: ["a", "b"] },
    );

    const byId = new Map(result.nodes.map((node) => [node.id, node]));
    assert.equal(result.scope, "selection");
    assert.deepEqual(byId.get("u")!.frame.position, { x: 500, y: 1200 });
    assert.ok(byId.get("a")!.frame.position.x + byId.get("a")!.frame.width < byId.get("b")!.frame.position.x);
    // 锚定在原选区左上角附近
    assert.equal(byId.get("a")!.frame.position.x, 100);
    assert.equal(byId.get("a")!.frame.position.y, 300);
});

test("背景板内成员先在板内整理并重新包裹尺寸，背景板作为整体参与外层拓扑排布", () => {
    const m1 = createTextNode({ id: "m1", position: { x: 600, y: 200 } });
    const m2 = createImageNode({ id: "m2", position: { x: 100, y: 200 } });
    const board = createBackgroundNode({ id: "b1", position: { x: 50, y: 100 }, memberNodeIds: ["m1", "m2"] });
    board.labels = [{ id: "label-1", text: "说明", x: 5000, y: 5000, color: "var(--studio-ink)", fontSize: 16 }];
    const downstream = createVideoNode({ id: "v1", position: { x: 0, y: 0 } });

    const result = arrangeCanvasLayout(
        [board, m1, m2, downstream],
        [connect("c1", "m1", "m2"), connect("c2", "m2", "v1")],
    );

    const byId = new Map(result.nodes.map((node) => [node.id, node]));
    const nextBoard = byId.get("b1")!;
    const nm1 = byId.get("m1")!;
    const nm2 = byId.get("m2")!;
    const nv = byId.get("v1")!;

    assert.equal(nextBoard.kind, "background");
    if (nextBoard.kind !== "background") return;
    // 板内拓扑：m1 在 m2 左侧
    assert.ok(nm1.frame.position.x + nm1.frame.width < nm2.frame.position.x);
    // 板内成员完全被背景板包裹
    assert.ok(nm1.frame.position.x >= nextBoard.frame.position.x + CANVAS_BACKGROUND_PADDING);
    assert.ok(nm2.frame.position.x + nm2.frame.width <= nextBoard.frame.position.x + nextBoard.frame.width - CANVAS_BACKGROUND_PADDING);
    // 跨板连线使下游视频节点位于整个背景板右侧
    assert.ok(nextBoard.frame.position.x + nextBoard.frame.width < nv.frame.position.x);
    // 板内文字描述仍被夹紧在板内
    assert.ok(nextBoard.labels[0].x < nextBoard.frame.width);
    assert.ok(nextBoard.labels[0].y < nextBoard.frame.height);
});

test("批量图片组折叠时仅排布根节点并同步平移隐藏子节点，展开时成组排布且避免下游重叠", () => {
    const rootCollapsed = createImageNode({ id: "root-c", position: { x: 1000, y: 100 } });
    rootCollapsed.grouping = { ...rootCollapsed.grouping, isRoot: true, expanded: false, childIds: ["child-c1"] };
    const childCollapsed = createImageNode({ id: "child-c1", position: { x: 1050, y: 120 } });
    childCollapsed.grouping = { ...childCollapsed.grouping, rootId: "root-c" };
    const upstream = createTextNode({ id: "up", position: { x: 0, y: 100 } });
    const downstream = createVideoNode({ id: "down", position: { x: 200, y: 100 } });

    const collapsedResult = arrangeCanvasLayout(
        [upstream, rootCollapsed, childCollapsed, downstream],
        [connect("c1", "up", "root-c"), connect("c2", "root-c", "down")],
    );
    const collapsedById = new Map(collapsedResult.nodes.map((node) => [node.id, node]));
    const dx = collapsedById.get("root-c")!.frame.position.x - rootCollapsed.frame.position.x;
    const dy = collapsedById.get("root-c")!.frame.position.y - rootCollapsed.frame.position.y;
    assert.equal(collapsedById.get("child-c1")!.frame.position.x, childCollapsed.frame.position.x + dx);
    assert.equal(collapsedById.get("child-c1")!.frame.position.y, childCollapsed.frame.position.y + dy);

    const rootExpanded = createImageNode({ id: "root-e", position: { x: 100, y: 100 } });
    rootExpanded.grouping = { ...rootExpanded.grouping, isRoot: true, expanded: true, childIds: ["child-e1", "child-e2"] };
    const childE1 = createImageNode({ id: "child-e1", position: { x: 100, y: 100 } });
    childE1.grouping = { ...childE1.grouping, rootId: "root-e" };
    const childE2 = createImageNode({ id: "child-e2", position: { x: 100, y: 100 } });
    childE2.grouping = { ...childE2.grouping, rootId: "root-e" };
    const video = createVideoNode({ id: "vid", position: { x: 100, y: 100 } });

    const expandedResult = arrangeCanvasLayout(
        [rootExpanded, childE1, childE2, video],
        [connect("c3", "child-e2", "vid")],
    );
    const expandedById = new Map(expandedResult.nodes.map((node) => [node.id, node]));
    const nr = expandedById.get("root-e")!;
    const nc1 = expandedById.get("child-e1")!;
    const nc2 = expandedById.get("child-e2")!;
    const nvid = expandedById.get("vid")!;

    assert.equal(overlaps(nr, nc1), false);
    assert.equal(overlaps(nc1, nc2), false);
    assert.equal(overlaps(nc2, nvid), false);
    assert.ok(nc2.frame.position.x + nc2.frame.width < nvid.frame.position.x);
});

test("再次整理已排布好的画布时保持幂等且不重复触发变更", () => {
    const t = createTextNode({ id: "t", position: { x: 500, y: 500 } });
    const i = createImageNode({ id: "i", position: { x: 0, y: 0 } });
    const connections = [connect("c1", "t", "i")];

    const first = arrangeCanvasLayout([t, i], connections);
    const second = arrangeCanvasLayout(first.nodes, connections);

    assert.ok(first.movedCount > 0);
    assert.equal(second.movedCount, 0);
    assert.equal(second.nodes, first.nodes);
});

test("存在环形连线时也能稳定完成分层而不抛异常", () => {
    const a = createTextNode({ id: "a", position: { x: 0, y: 0 } });
    const b = createImageNode({ id: "b", position: { x: 0, y: 0 } });
    const c = createVideoNode({ id: "c", position: { x: 0, y: 0 } });

    const result = arrangeCanvasLayout(
        [a, b, c],
        [connect("c1", "a", "b"), connect("c2", "b", "c"), connect("c3", "c", "a")],
    );

    assert.equal(result.nodes.length, 3);
    assert.equal(overlaps(result.nodes[0], result.nodes[1]), false);
    assert.equal(overlaps(result.nodes[1], result.nodes[2]), false);
});
