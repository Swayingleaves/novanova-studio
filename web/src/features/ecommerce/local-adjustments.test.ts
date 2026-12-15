import { test } from "node:test";
import assert from "node:assert/strict";
import { adjustSelection } from "./local-adjustments";
import { defaultElements } from "./creation-tools";

test("仿做默认排除原文、文字布局和标识", () => {
    assert.deepEqual(Object.keys(defaultElements), ["构图","背景","灯光","色彩","摆放","角度"]);
});

test("手涂换色保留未选部分、透明通道和纹理层次", () => {
    const pixels = new Uint8ClampedArray([12,34,56,127, 50,50,50,200, 80,80,80,200, 1,2,3,0]);
    const mask = new Uint8ClampedArray(16).fill(255);
    mask[3] = 0;
    adjustSelection(pixels, mask, { color: "#804020", contrast: 1, brightness: 0 });
    assert.deepEqual([...pixels], [12,34,56,127, 113,49,17,200, 143,79,47,200, 1,2,3,0]);
});

test("局部补光遵守画笔边缘透明度", () => {
    const pixels = new Uint8ClampedArray([100,80,50,255, 100,80,50,255]);
    adjustSelection(pixels, new Uint8ClampedArray([0,0,0,128, 0,0,0,0]), { brightness: 20, contrast: 1 });
    assert.deepEqual([...pixels], [110,90,60,255, 100,80,50,255]);
});

test("拒绝空选区及尺寸错误，不自动处理整图", () => {
    const pixels = new Uint8ClampedArray([10,20,30,255]);
    for (const length of [0,4]) assert.throws(() => adjustSelection(pixels, new Uint8ClampedArray(length), { brightness: 20, contrast: 1 }));
    assert.deepEqual([...pixels], [10,20,30,255]);
});
