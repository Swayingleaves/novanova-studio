import assert from "node:assert/strict";
import test from "node:test";
import {
    buildComicDramaCardMessage,
    buildComicDramaTextMessage,
    collectConfirmedSuggestionKeys,
    formatCardErrorMessage,
    formatSplitConfigDetails,
    mergePersistedAgentMessages,
    parseComicDramaMessageMeta,
} from "./agent-card-history";

test("parseComicDramaMessageMeta 能安全解析合法 JSON 并对非法内容返回空对象", () => {
    assert.deepEqual(parseComicDramaMessageMeta(undefined), {});
    assert.deepEqual(parseComicDramaMessageMeta("{not-json"), {});
    assert.deepEqual(parseComicDramaMessageMeta('{"recordId":"r1","kind":"comicDramaCard"}'), {
        recordId: "r1",
        kind: "comicDramaCard",
    });
});

test("buildComicDramaCardMessage 生成带 recordId 的消息并按状态追加后缀与截断超长文本", () => {
    const confirmed = buildComicDramaCardMessage(
        { title: "待确认 · 批量合成提示词", outcome: "confirmed" },
        { now: 1700000000000, recordId: "card_1" },
    );
    assert.equal(confirmed.message.text, "待确认 · 批量合成提示词（已确认）");
    assert.equal(confirmed.message.role, "assistant");
    assert.equal(parseComicDramaMessageMeta(confirmed.message.meta).recordId, "card_1");
    assert.equal(parseComicDramaMessageMeta(confirmed.message.meta).eventCard?.outcome, "confirmed");

    const cancelled = buildComicDramaCardMessage(
        { title: "待确认 · AI 拆分镜头", outcome: "cancelled" },
        { now: 1700000000000, recordId: "card_2" },
    );
    assert.equal(cancelled.message.text, "待确认 · AI 拆分镜头（已取消）");

    const long = buildComicDramaCardMessage(
        { title: "长".repeat(4500), outcome: "done" },
        { now: 1700000000000, recordId: "card_3" },
    );
    assert.equal(long.message.text.length, 4000);
});

test("mergePersistedAgentMessages 按 id 和 recordId 去重并保留未落库的本地消息", () => {
    const synced = buildComicDramaCardMessage(
        { title: "已落库卡片", outcome: "confirmed" },
        { now: 1, recordId: "card_synced" },
    ).message;
    const pending = buildComicDramaTextMessage("assistant", "已停止生成", undefined, {
        now: 2,
        recordId: "rec_pending",
    }).message;
    const serverMessages = [
        { id: "srv_1", role: "user" as const, text: "你好" },
        { ...synced, id: "srv_2" },
    ];
    const merged = mergePersistedAgentMessages(serverMessages, [synced, pending]);
    assert.equal(merged.length, 3);
    assert.equal(merged[2]?.text, "已停止生成");
});

test("collectConfirmedSuggestionKeys 能从历史卡片提取已确认的建议 key", () => {
    const m1 = buildComicDramaCardMessage({
        title: "已完成合成",
        outcome: "done",
        suggestionKey: "msg_1:0",
    }).message;
    const m2 = buildComicDramaCardMessage({
        title: "普通卡片",
        outcome: "confirmed",
    }).message;
    const keys = collectConfirmedSuggestionKeys([m1, m2]);
    assert.deepEqual(Array.from(keys), ["msg_1:0"]);
});

test("formatSplitConfigDetails 与 formatCardErrorMessage 输出规范中文文案", () => {
    assert.deepEqual(
        formatSplitConfigDetails(
            { rhythm: "悬疑铺垫", shotDuration: "long", shotCount: 12, focus: "强化开场钩子" },
            "gpt-6.2-sol",
        ),
        [
            "叙事节奏：悬疑铺垫",
            "单镜时长：较长 (10~15s)",
            "预计镜头数：12 镜",
            "拆分文本模型：gpt-6.2-sol",
            "重点补充：强化开场钩子",
        ],
    );
    assert.deepEqual(
        formatSplitConfigDetails(
            { rhythm: "", shotDuration: "medium", shotCount: null, focus: "  " },
            "",
        ),
        ["叙事节奏：默认", "单镜时长：中等 (5~8s)", "预计镜头数：自动判断"],
    );
    assert.equal(formatCardErrorMessage(new Error("积分不足"), "默认失败"), "积分不足");
    assert.equal(formatCardErrorMessage("模型超时", "默认失败"), "模型超时");
    assert.equal(formatCardErrorMessage({}, "默认失败"), "默认失败");
});
