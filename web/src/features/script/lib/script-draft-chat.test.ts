import assert from "node:assert/strict";
import test from "node:test";
import {
    extractMessageDraftIds,
    findPendingDraftInsertIndex,
    formatScriptDraftSummary,
} from "./script-draft-chat.ts";

test("extractMessageDraftIds 合并单条与数组草稿标识并保序去重", () => {
    assert.deepEqual(extractMessageDraftIds(null), []);
    assert.deepEqual(extractMessageDraftIds({ draftId: " d-1 ", draftIds: ["d-1", "d-2", " ", "d-2", "d-3"] }), [
        "d-1",
        "d-2",
        "d-3",
    ]);
    assert.deepEqual(extractMessageDraftIds({ draftIds: ["a", "b"] }), ["a", "b"]);
});

test("findPendingDraftInsertIndex 按时间插在后续新用户提问之前或消息流末尾", () => {
    const draft = { createdAt: "2026-12-18T16:36:21+08:00" };
    assert.equal(findPendingDraftInsertIndex([], draft), 0);

    const messages = [
        { role: "user", createdAt: "2026-12-18T16:35:00+08:00" },
        { role: "assistant", createdAt: "2026-12-18T16:36:30+08:00" },
        { role: "user", createdAt: "2026-12-18T16:40:00+08:00" },
        { role: "assistant", createdAt: "2026-12-18T16:41:00+08:00" },
    ];
    assert.equal(findPendingDraftInsertIndex(messages, draft), 2);
    assert.equal(findPendingDraftInsertIndex(messages.slice(0, 2), draft), 2);
});

test("formatScriptDraftSummary 生成面向编剧的分集规划、单集正文、人物与候选方向摘要", () => {
    const episodesSummary = formatScriptDraftSummary({
        actionType: "episodePlan",
        targetType: "episodes",
        draftData: {
            episodes: [
                { title: "苏母猝死", targetDurationSeconds: 180 },
                { title: "奔丧与养老争执", targetDurationSeconds: 180 },
                { title: "查存折窟窿", targetDurationSeconds: 180 },
                { title: "骨灰盒落地", targetDurationSeconds: 180 },
            ],
        },
    });
    assert.ok(episodesSummary.includes("共规划 4 集（单集 3 分钟）"));
    assert.ok(episodesSummary.includes("苏母猝死、奔丧与养老争执、查存折窟窿 等"));

    const episodeSummary = formatScriptDraftSummary({
        actionType: "episodeDraft",
        targetType: "episode",
        draftData: {
            episode: { episodeNumber: 3, title: "存折对不上" },
            scenes: [
                { title: "银行柜台", blocks: [{ id: "1" }, { id: "2" }] },
                { title: "老宅客厅", blocks: [{ id: "3" }] },
            ],
        },
    });
    assert.ok(episodeSummary.includes("第3集 · 存折对不上：包含 2 场戏、3 个正文块"));
    assert.ok(episodeSummary.includes("场次：银行柜台、老宅客厅"));

    const directionsSummary = formatScriptDraftSummary({
        actionType: "storyDirections",
        targetType: "overview",
        draftData: {
            candidates: [{ name: "方向A" }, { name: "方向B" }, { name: "方向C" }],
        },
    });
    assert.ok(directionsSummary.includes("共生成 3 个候选故事方向：方向A、方向B、方向C"));

    const charactersSummary = formatScriptDraftSummary({
        actionType: "characters",
        targetType: "characters",
        draftData: {
            characters: [{ name: "苏明玉" }, { name: "苏大强" }],
            relations: [{ id: "r1" }],
        },
    });
    assert.ok(charactersSummary.includes("包含 2 个人物设定、1 条人物关系"));
    assert.ok(charactersSummary.includes("人物：苏明玉、苏大强"));
});
