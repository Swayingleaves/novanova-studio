import assert from "node:assert/strict";
import test from "node:test";
import type { ImageSetProgress } from "@/services/api/ecommerce";
import { imageKinds, mainPosition, pendingPositions, presetItems, successfulVersions, suggestedItems, totalCredits } from "./image-set";

function progress(professional = false): ImageSetProgress {
    return { record: { setId: "set", stopped: false, plan: { items: presetItems(professional), mainPosition: 2, input: {
        toolKey: "imageSet", options: {}, count: 1, model: "test", notes: "", quality: "medium", resolution: "2K", size: "1:1", storageKeys: ["photo"], templateKey: "clean", version: 1,
    } } }, attempts: [] };
}

for (const professional of [false, true]) {
    test(professional ? "专业营销先出一张再出八张" : "快速上新先出一张再出四张", () => {
        const data = progress(professional);
        const items = data.record.plan.items;
        assert.deepEqual(Object.keys(imageKinds).map(kind => items.filter(item => item.kind === kind).length),
            professional ? [1, 2, 3, 2, 1] : [1, 1, 2, 1, 0]);
        assert.equal(mainPosition(items, undefined), 2);
        assert.deepEqual(pendingPositions(data), [2]);
        data.attempts.push({ position: 2, attempt: 1, requestId: "1" });
        assert.deepEqual(pendingPositions(data), []);
        data.record.selectedAttempt = 1;
        assert.equal(pendingPositions(data).length, professional ? 8 : 4);
        assert.equal(pendingPositions(data).includes(2), false);
    });
}

test("没有主图时明确选择分项或直接提交，单图不增加确认轮次", () => {
    const items = presetItems().filter(item => item.kind !== "main");
    assert.equal(mainPosition(items, undefined), -1);
    assert.equal(mainPosition(items, 2), 2);
    assert.equal(mainPosition(items, 0), 0);
    assert.equal(mainPosition(items.slice(0, 1), undefined), 0);
});

test("中断只继续未提交项，停止后不能自动恢复", () => {
    const data = progress();
    data.record.plan.mainPosition = 0;
    data.attempts.push({ position: 2, attempt: 1, requestId: "1" });
    assert.deepEqual(pendingPositions(data), [1, 3, 4, 5]);
    assert.equal(totalCredits([0, 200, 0.1, 0.2, 1], pendingPositions(data)), 1.3);
    assert.throws(() => totalCredits([0], [2]));
    data.record.stopped = true;
    assert.deepEqual(pendingPositions(data), []);
});

test("保留历史成功版本，已确认主视觉优先", () => {
    const data = progress();
    data.attempts = [1, 2, 3].map(attempt => ({ position: 2, attempt, requestId: String(attempt), whiteKey: attempt < 3 ? String(attempt) : undefined }));
    assert.deepEqual(successfulVersions(data, 2).map(item => item.attempt), [2, 1]);
    data.record.selectedAttempt = 1;
    assert.deepEqual(successfulVersions(data, 2).map(item => item.attempt), [1, 2]);
});

test("规划只接受合法用途、比例、数量和说明，丢弃其他字段", () => {
    const items = presetItems();
    const parse = () => suggestedItems(JSON.stringify({ items, submit: true }));
    assert.deepEqual(parse(), items);
    items[1].size = "21:9";
    assert.deepEqual(parse(), items);
    items[1].size = "2:5";
    assert.throws(parse);
    items[1].size = "1:1";
    items[1].kind = "scene";
    assert.throws(parse);
    assert.throws(() => suggestedItems("未识别"));
});
