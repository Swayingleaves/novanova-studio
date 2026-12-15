import assert from "node:assert/strict";
import test from "node:test";
import { backgroundBounds, foregroundOpacity, normalizeProductImage } from "./foreground.ts";

test("输入按红绿蓝分平面，透明度不参与归一化", () => {
    const input = normalizeProductImage(new Uint8ClampedArray([128,0,0,255, 0,0,128,255]));
    assert.equal(input.length, 6);
    assert.ok(Math.abs(input[0] - (1 - 0.485) / 0.229) < 1e-6);
    assert.ok(Math.abs(input[5] - (1 - 0.406) / 0.225) < 1e-6);
});
test("保留不透明主体与半透明边界", () => {
    assert.deepEqual([...foregroundOpacity(new Float32Array([0,0.01,0.5,0.99,1]))], [0,0,128,255,255]);
});
test("空白与异常识别结果不得导出", () => {
    for (const values of [[], [0,0], [NaN,1], [Infinity,0]]) assert.throws(() => foregroundOpacity(new Float32Array(values)));
});
test("横版和竖版背景居中填满画面", () => {
    assert.deepEqual(backgroundBounds(100,100,200,100), [-50,0,200,100]);
    assert.deepEqual(backgroundBounds(100,100,100,200), [0,-50,100,200]);
});
