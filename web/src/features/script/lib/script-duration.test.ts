import assert from "node:assert/strict";
import test from "node:test";
import { countVisibleScriptChars, estimateEpisodeDuration, estimateSingleSceneDuration } from "./script-duration.ts";

test("空场与空集返回 0 秒且无健康度徽章", () => {
    const single = estimateSingleSceneDuration({ blocks: [] });
    assert.equal(single.estimatedSeconds, 0);
    assert.equal(single.dialogueRatioPercent, 0);

    const emptyEp = estimateEpisodeDuration([{ blocks: [] }], 90);
    assert.equal(emptyEp.estimatedSeconds, 0);
    assert.equal(emptyEp.status, null);
    assert.deepEqual(emptyEp.sceneSeconds, [0]);
});

test("按 spoken/4 + action/12 去空白估算真实时长并判定偏短/适中/偏长", () => {
    assert.equal(countVisibleScriptChars("你 好 \n ！"), 3);
    const ep = estimateEpisodeDuration([
        {
            blocks: [
                { id: "b1", blockType: "dialogue", content: "一二三四五六七八".repeat(5), sortOrder: 0 }, // 40 chars = 10s
                { id: "b2", blockType: "narration", content: "一二三四五六七八".repeat(5), sortOrder: 1 }, // 40 chars = 10s
                { id: "b3", blockType: "action", content: "一二三四五六七八九十甲乙".repeat(5), sortOrder: 2 }, // 60 chars = 5s
            ],
        },
    ], 30);
    assert.equal(ep.spokenChars, 80);
    assert.equal(ep.actionChars, 60);
    assert.equal(ep.estimatedSeconds, 25);
    assert.equal(ep.status, "balanced");

    assert.equal(estimateEpisodeDuration([{ blocks: [{ id: "b1", blockType: "dialogue", content: "一二三四".repeat(2), sortOrder: 0 }] }], 90).status, "short");
    assert.equal(estimateEpisodeDuration([{ blocks: [{ id: "b1", blockType: "dialogue", content: "一二三四".repeat(130), sortOrder: 0 }] }], 90).status, "long");
    assert.equal(estimateEpisodeDuration([{ blocks: [{ id: "b1", blockType: "dialogue", content: "一二三四".repeat(40), sortOrder: 0 }] }], 0).status, null);
});
