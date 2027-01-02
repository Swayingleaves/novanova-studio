import assert from "node:assert/strict";
import test from "node:test";
import {
    extractMessageDraftIds,
    findPendingDraftInsertIndex,
    formatScriptDraftSummary,
    selectUnlinkedDraftPlacements,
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

test("selectUnlinkedDraftPlacements 在流式回合中隐藏本轮新增草稿且保留存量草稿", () => {
    const messages = [
        { role: "user", createdAt: "2026-12-18T16:35:00+08:00" },
        { role: "assistant", createdAt: "2026-12-18T16:36:00+08:00" },
        { role: "user", createdAt: "2026-12-18T16:40:00+08:00" },
    ];
    const oldDraft = {
        id: "draft-old",
        targetType: "episode",
        targetId: "ep-1",
        status: "pending",
        createdAt: "2026-12-18T16:37:00+08:00",
    };
    const newDraftKnown = {
        id: "draft-new-1",
        targetType: "episode",
        targetId: "ep-2",
        status: "pending",
        createdAt: "2026-12-18T16:40:30+08:00",
    };
    // 模拟客户端时钟快于服务端导致新草稿 createdAt 早于最后一条 user 消息，reloadProject 又先于 tool-result 返回。
    const newDraftRace = {
        id: "draft-new-2",
        targetType: "episode",
        targetId: "ep-3",
        status: "pending",
        createdAt: "2026-12-18T16:39:50+08:00",
    };
    const drafts = [oldDraft, newDraftKnown, newDraftRace];

    // 1. 回合流式执行中：activeTurnDraftIds 与不在 preTurnDraftIds 中的新草稿都不提前展示，存量草稿原地保留。
    const duringTurn = selectUnlinkedDraftPlacements({
        drafts,
        messages,
        linkedDraftIds: new Set(),
        activeTurnDraftIds: new Set(["draft-new-1"]),
        preTurnDraftIds: new Set(["draft-old"]),
        isTurnStreaming: true,
    });
    assert.deepEqual(duringTurn.map((item) => [item.draft.id, item.insertIndex]), [["draft-old", 2]]);

    // 2. 回合完成后已绑定到助手消息：activeTurnDraftIds 与 linkedDraftIds 都排除本轮草稿，仅保留存量未绑定草稿。
    const afterTurnLinked = selectUnlinkedDraftPlacements({
        drafts,
        messages: [...messages, { role: "assistant", createdAt: "2026-12-18T16:41:00+08:00" }],
        linkedDraftIds: new Set(["draft-new-1", "draft-new-2"]),
        activeTurnDraftIds: new Set(),
        preTurnDraftIds: null,
        isTurnStreaming: false,
    });
    assert.deepEqual(afterTurnLinked.map((item) => [item.draft.id, item.insertIndex]), [["draft-old", 2]]);

    // 3. 回合结束后若某条草稿未被绑定（例如异常结束清空跟踪），应正常展示出来避免丢失。
    const afterTurnUnlinked = selectUnlinkedDraftPlacements({
        drafts,
        messages,
        linkedDraftIds: new Set(),
        activeTurnDraftIds: new Set(),
        preTurnDraftIds: null,
        isTurnStreaming: false,
    });
    assert.deepEqual(
        afterTurnUnlinked.map((item) => item.draft.id),
        ["draft-old", "draft-new-2", "draft-new-1"],
    );

    // 4. 中途刷新页面重连（preTurnDraftIds 为 null）：activeTurnDraftIds 与尾部新增草稿暂缓，历史存量草稿仍保留。
    const afterReloadStreaming = selectUnlinkedDraftPlacements({
        drafts: [oldDraft, newDraftKnown, {
            id: "draft-tail-new",
            targetType: "episode",
            targetId: "ep-4",
            status: "pending",
            createdAt: "2026-12-18T16:40:45+08:00",
        }],
        messages,
        linkedDraftIds: new Set(),
        activeTurnDraftIds: new Set(["draft-new-1"]),
        preTurnDraftIds: null,
        isTurnStreaming: true,
    });
    assert.deepEqual(afterReloadStreaming.map((item) => [item.draft.id, item.insertIndex]), [["draft-old", 2]]);

    // 5. 回合挂起在 ask_user（isTurnStreaming 为 false 但 activeTurnDraftIds 仍包含本轮草稿）：不提前跳出。
    const whileSuspended = selectUnlinkedDraftPlacements({
        drafts: [oldDraft, newDraftKnown],
        messages,
        linkedDraftIds: new Set(),
        activeTurnDraftIds: new Set(["draft-new-1"]),
        preTurnDraftIds: new Set(["draft-old"]),
        isTurnStreaming: false,
    });
    assert.deepEqual(whileSuspended.map((item) => [item.draft.id, item.insertIndex]), [["draft-old", 2]]);
});
