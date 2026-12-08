import assert from "node:assert/strict";
import test from "node:test";
import {
    findNovelJobCardInsertIndex,
    findStoryBibleCardInsertIndex,
    parseStoryBibleTimestampMs,
} from "./story-bible-progress-placement.ts";

test("历史分析任务完成后有新用户提问，卡片应插在新提问之前", () => {
    const messages = [
        { id: "m1", role: "assistant", createdAt: "2026-12-07T20:00:00.123456+08:00" },
        { id: "m2", role: "user", createdAt: "2026-12-07T21:50:00+08:00" },
    ];
    const job = { jobId: "job-old", createdAt: "2026-12-07T20:05:00.654321+08:00" };
    assert.equal(findStoryBibleCardInsertIndex(messages, job), 1);
});

test("同一轮由对话触发知识库分析时，卡片不应拆开该轮 user 与 assistant 消息", () => {
    const messages = [
        { id: "u1", role: "user", createdAt: "2026-12-07T20:00:00+08:00" },
        { id: "a1", role: "assistant", createdAt: "2026-12-07T20:00:10+08:00" },
        { id: "u2", role: "user", createdAt: "2026-12-07T20:10:00+08:00" },
    ];
    const job = { jobId: "job-turn1", createdAt: "2026-12-07T20:00:05+08:00" };
    // 插入在 u2 之前（即 a1 之后）
    assert.equal(findStoryBibleCardInsertIndex(messages, job), 2);
});

test("刚提交任务生成的本地回执消息应让卡片紧跟其后", () => {
    const messages = [
        { id: "u1", role: "user", createdAt: "2026-12-07T20:00:00+08:00" },
        { id: "a1", role: "assistant", createdAt: "2026-12-07T20:00:02+08:00" },
        {
            id: "local-1",
            role: "assistant",
            meta: JSON.stringify({ kind: "scriptAgent", storyBibleJobId: "job-live" }),
            createdAt: "2026-12-07T20:05:00+08:00",
        },
        { id: "u2", role: "user", createdAt: "2026-12-07T20:04:00+08:00" },
    ];
    const job = { jobId: "job-live", createdAt: "2026-12-07T20:04:59+08:00" };
    assert.equal(findStoryBibleCardInsertIndex(messages, job), 3);
});

test("新建空对话或新建对话后已发送消息时，卡片位置合理", () => {
    const oldJob = { jobId: "job-1", createdAt: "2026-12-07T19:00:00+08:00" };
    assert.equal(findStoryBibleCardInsertIndex([], oldJob), 0);

    const newConvMessages = [
        { id: "u-new", role: "user", createdAt: "2026-12-07T21:00:00+08:00" },
    ];
    assert.equal(findStoryBibleCardInsertIndex(newConvMessages, oldJob), 0);
});

test("兼容空白分隔时间戳与高精度微秒时间戳解析", () => {
    const spaceTs = parseStoryBibleTimestampMs("2026-12-07 20:05:00.123456+08:00");
    const isoTs = parseStoryBibleTimestampMs("2026-12-07T20:05:00.123+08:00");
    assert.ok(spaceTs !== null && isoTs !== null);
    assert.equal(spaceTs, isoTs);
    assert.equal(parseStoryBibleTimestampMs(""), null);
    assert.equal(parseStoryBibleTimestampMs(null), null);
});

test("全书改编与分集正文卡片按本地回执与创建时间正确插入", () => {
    const messages = [
        { id: "u1", role: "user", createdAt: "2026-12-07T20:00:00+08:00" },
        {
            id: "wb-receipt",
            role: "assistant",
            meta: JSON.stringify({ kind: "scriptAgent", wholeBookJobId: "wb-1" }),
            createdAt: "2026-12-07T20:02:00+08:00",
        },
        { id: "u2", role: "user", createdAt: "2026-12-07T21:00:00+08:00" },
        {
            id: "eb-receipt",
            role: "assistant",
            meta: JSON.stringify({ kind: "scriptAgent", episodeBodiesJobId: "eb-1" }),
            createdAt: "2026-12-07T21:02:00+08:00",
        },
    ];
    assert.equal(
        findNovelJobCardInsertIndex(messages, { jobId: "wb-1", createdAt: "2026-12-07T20:01:59+08:00" }, "wholeBookJobId"),
        2,
    );
    assert.equal(
        findNovelJobCardInsertIndex(messages, { jobId: "eb-1", createdAt: "2026-12-07T21:01:59+08:00" }, "episodeBodiesJobId"),
        4,
    );
});
