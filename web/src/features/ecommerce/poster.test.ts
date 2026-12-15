import { test } from "node:test";
import assert from "node:assert/strict";
import { applyLayout, moveLayer, posterOptions, pricePattern, renderPoster, updateCopy, wrapPosterText } from "./poster";

test("切换版式不改图片、文案、小数位和画幅", () => {
    const first = updateCopy({ ...applyLayout("launch"), height: 1920, baseKey: "photo", logoKey: "brand" }, { title: "冬日限定", price: "129.90" });
    const next = applyLayout("sale", first);
    assert.deepEqual(posterOptions(next, "整图"), { 模式: "整图", 标题: "冬日限定", 价格: "129.90" });
    assert.deepEqual(posterOptions(next, "底图"), { 模式: "底图" });
    assert.deepEqual([next.height, next.baseKey, next.logoKey], [1920, "photo", "brand"]);
    assert.notEqual(first.background, next.background);
});

test("中文换行保留空行和组合字符", () => {
    assert.deepEqual(wrapPosterText("冬日限定新品\n\n上市", 4, text => text.length), ["冬日限定","新品","","上市"]);
    assert.deepEqual(wrapPosterText("e\u0301好", 1, text => text.length), ["e\u0301","好"]);
});

test("图层拖动限制在画布范围内", () => {
    const layer = applyLayout("catalog").layers[1];
    assert.deepEqual(moveLayer(layer, 1000, -80, 100), { ...layer, x: 660, y: 220 });
    assert.deepEqual(moveLayer(layer, -1000, 1000, 155), { ...layer, x: 0, y: 845 });
});

test("金额校验拒绝多余小数和科学计数法", () => {
    for (const value of ["0","0.50","12345.9"]) assert.ok(pricePattern.test(value));
    for (const value of ["12.","-3","1e2","1.234","9元"]) assert.ok(!pricePattern.test(value));
});

test("横竖画幅中长标题与价格适配模板留白，价格保持单行", () => {
    const context = {
        font: "", fillRect() {}, drawImage() {}, fillText() {},
        measureText(value: string) { return { width: Number(this.font.split(" ")[1].slice(0,-2)) * value.length }; },
    };
    const canvas = { getContext: () => context } as unknown as HTMLCanvasElement;
    const image = { width: 800, height: 800 } as HTMLCanvasElement;
    for (const layout of ["launch", "sale", "catalog"] as const) {
        for (const [width,height] of [[1080,1080],[1080,1440],[1080,1920],[1920,1080]]) {
            const doc = updateCopy({ ...applyLayout(layout), width, height }, { title: "轻装出发，遇见属于你的冬日限定手袋系列", subtitle: "细腻柔韧", price: "129.90" });
            const { boxes, overflow } = renderPoster(canvas, doc, image);
            assert.deepEqual(overflow, []);
            const [base, title, subtitle, price] = boxes;
            assert.ok(title.y + title.height <= subtitle.y);
            assert.ok(subtitle.y + subtitle.height <= price.y);
            if (layout === "launch") assert.ok(base.y + base.height <= price.y);
            if (layout === "sale") assert.ok(base.y + base.height <= title.y);
        }
    }
});
