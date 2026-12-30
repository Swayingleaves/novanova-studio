import assert from "node:assert/strict";
import test from "node:test";

import {
    ALIGNMENT_SNAP_MAX_WORLD_PX,
    ALIGNMENT_SNAP_MIN_WORLD_PX,
    ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX,
    areAlignmentGuidesEqual,
    computeAlignmentSnap,
    computeGroupBounds,
    resolveAlignmentSnapThreshold,
    type AlignmentRect,
} from "./canvas-alignment-guides.ts";

function makeRect(id: string, x: number, y: number, width: number, height: number): AlignmentRect {
    return { id, x, y, width, height };
}

test("resolveAlignmentSnapThreshold 在极端缩放和非法值下正确限幅", () => {
    assert.equal(resolveAlignmentSnapThreshold(1), ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX);
    assert.equal(resolveAlignmentSnapThreshold(0.5), 12);
    assert.equal(resolveAlignmentSnapThreshold(2), 3);
    assert.equal(resolveAlignmentSnapThreshold(0.1), ALIGNMENT_SNAP_MAX_WORLD_PX);
    assert.equal(resolveAlignmentSnapThreshold(5), ALIGNMENT_SNAP_MIN_WORLD_PX);
    assert.equal(resolveAlignmentSnapThreshold(0), ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX);
    assert.equal(resolveAlignmentSnapThreshold(-2), ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX);
    assert.equal(resolveAlignmentSnapThreshold(Number.NaN), ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX);
});

test("computeGroupBounds 合并有效矩形并忽略无效项", () => {
    const bounds = computeGroupBounds([
        makeRect("a", 100, 200, 80, 60),
        makeRect("invalid", 0, 0, 0, 50),
        makeRect("nan", Number.NaN, 10, 40, 40),
        makeRect("b", 220, 150, 100, 150),
    ]);
    assert.deepEqual(bounds, { id: "__group__", x: 100, y: 150, width: 220, height: 150 });
    assert.equal(computeGroupBounds([makeRect("empty", 0, 0, -10, 20)]), null);
});

test("上/下/左/右及中心对齐在阈值内正确吸附，超出阈值不吸附", () => {
    const target = makeRect("target", 100, 100, 200, 120);

    // 顶边对齐
    const topSnap = computeAlignmentSnap([makeRect("drag", 400, 104, 150, 80)], [target], 6);
    assert.equal(topSnap.snappedY, true);
    assert.equal(topSnap.deltaY, -4);
    assert.deepEqual(topSnap.guides, [{ orientation: "horizontal", position: 100, start: 100, end: 550 }]);

    // 底边对齐
    const bottomSnap = computeAlignmentSnap([makeRect("drag", 400, 144, 150, 80)], [target], 6);
    assert.equal(bottomSnap.snappedY, true);
    assert.equal(bottomSnap.deltaY, -4);
    assert.deepEqual(bottomSnap.guides, [{ orientation: "horizontal", position: 220, start: 100, end: 550 }]);

    // 左边对齐
    const leftSnap = computeAlignmentSnap([makeRect("drag", 105, 320, 150, 80)], [target], 6);
    assert.equal(leftSnap.snappedX, true);
    assert.equal(leftSnap.deltaX, -5);
    assert.deepEqual(leftSnap.guides, [{ orientation: "vertical", position: 100, start: 100, end: 400 }]);

    // 右边对齐
    const rightSnap = computeAlignmentSnap([makeRect("drag", 146, 320, 150, 80)], [target], 6);
    assert.equal(rightSnap.snappedX, true);
    assert.equal(rightSnap.deltaX, 4);
    assert.deepEqual(rightSnap.guides, [{ orientation: "vertical", position: 300, start: 100, end: 400 }]);

    // 水平中心对齐（不同高度避免顶底边同时命中）
    const centerYTarget = makeRect("target", 100, 100, 200, 200);
    const centerYSnap = computeAlignmentSnap([makeRect("drag", 400, 153, 150, 100)], [centerYTarget], 6);
    assert.equal(centerYSnap.snappedY, true);
    assert.equal(centerYSnap.deltaY, -3);
    assert.deepEqual(centerYSnap.guides, [{ orientation: "horizontal", position: 200, start: 100, end: 550 }]);

    // 垂直中心对齐（不同宽度避免左右边同时命中）
    const centerXSnap = computeAlignmentSnap([makeRect("drag", 154, 400, 100, 80)], [centerYTarget], 6);
    assert.equal(centerXSnap.snappedX, true);
    assert.equal(centerXSnap.deltaX, -4);
    assert.deepEqual(centerXSnap.guides, [{ orientation: "vertical", position: 200, start: 100, end: 480 }]);

    // 超出阈值不吸附
    const noSnap = computeAlignmentSnap([makeRect("drag", 400, 110, 150, 80)], [target], 6);
    assert.equal(noSnap.snappedX, false);
    assert.equal(noSnap.snappedY, false);
    assert.equal(noSnap.deltaX, 0);
    assert.equal(noSnap.deltaY, 0);
    assert.deepEqual(noSnap.guides, []);
});

test("边对边紧贴吸附（左对右、上对下）", () => {
    const target = makeRect("target", 100, 100, 200, 120);

    const horizontalEdge = computeAlignmentSnap([makeRect("drag", 304, 300, 150, 80)], [target], 6);
    assert.equal(horizontalEdge.snappedX, true);
    assert.equal(horizontalEdge.deltaX, -4);
    assert.deepEqual(horizontalEdge.guides, [{ orientation: "vertical", position: 300, start: 100, end: 380 }]);

    const verticalEdge = computeAlignmentSnap([makeRect("drag", 420, 217, 150, 80)], [target], 6);
    assert.equal(verticalEdge.snappedY, true);
    assert.equal(verticalEdge.deltaY, 3);
    assert.deepEqual(verticalEdge.guides, [{ orientation: "horizontal", position: 220, start: 100, end: 570 }]);
});

test("等尺寸节点同时满足顶中底对齐时仅输出顶边单条参考线", () => {
    const target = makeRect("target", 100, 100, 200, 120);
    const dragged = makeRect("drag", 420, 102, 200, 120);

    const result = computeAlignmentSnap([dragged], [target], 6);
    assert.equal(result.snappedY, true);
    assert.equal(result.deltaY, -2);
    assert.equal(result.guides.length, 1);
    assert.deepEqual(result.guides[0], { orientation: "horizontal", position: 100, start: 100, end: 620 });
});

test("双向同时吸附时参考线起止点基于最终吸附坐标计算", () => {
    const topTarget = makeRect("top", 100, 100, 200, 120);
    const leftTarget = makeRect("left", 400, 320, 160, 100);
    const dragged = makeRect("drag", 404, 103, 180, 120);

    const result = computeAlignmentSnap([dragged], [topTarget, leftTarget], 6);
    assert.equal(result.snappedX, true);
    assert.equal(result.snappedY, true);
    assert.equal(result.deltaX, -4);
    assert.equal(result.deltaY, -3);
    assert.deepEqual(result.guides, [
        { orientation: "vertical", position: 400, start: 100, end: 420 },
        { orientation: "horizontal", position: 100, start: 100, end: 580 },
    ]);
});

test("多节点共线时参考线横跨所有共线节点", () => {
    const first = makeRect("n1", 0, 100, 120, 80);
    const second = makeRect("n2", 200, 100, 120, 80);
    const third = makeRect("n3", 700, 100, 120, 80);
    const dragged = makeRect("drag", 420, 104, 120, 80);

    const result = computeAlignmentSnap([dragged], [first, second, third], 6);
    assert.equal(result.snappedY, true);
    assert.deepEqual(result.guides, [{ orientation: "horizontal", position: 100, start: 0, end: 820 }]);
});

test("多选节点组合包围盒吸附返回统一偏移量", () => {
    const target = makeRect("target", 500, 200, 120, 120);
    const selectedA = makeRect("a", 100, 203, 100, 80);
    const selectedB = makeRect("b", 220, 260, 120, 100);

    const result = computeAlignmentSnap([selectedA, selectedB], [target], 6);
    assert.equal(result.snappedY, true);
    assert.equal(result.deltaY, -3);
    assert.equal(result.deltaX, 0);
    assert.deepEqual(result.guides, [{ orientation: "horizontal", position: 200, start: 100, end: 620 }]);
});

test("areAlignmentGuidesEqual 准确比较参考线差异", () => {
    const base = [{ orientation: "horizontal" as const, position: 100, start: 0, end: 300 }];
    assert.equal(areAlignmentGuidesEqual(base, [{ orientation: "horizontal", position: 100.005, start: 0, end: 300 }]), true);
    assert.equal(areAlignmentGuidesEqual(base, [{ orientation: "vertical", position: 100, start: 0, end: 300 }]), false);
    assert.equal(areAlignmentGuidesEqual(base, [{ orientation: "horizontal", position: 101, start: 0, end: 300 }]), false);
    assert.equal(areAlignmentGuidesEqual(base, []), false);
});
