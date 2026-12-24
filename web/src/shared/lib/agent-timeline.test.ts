import assert from "node:assert/strict";
import test from "node:test";
import type { AgentTimelineItem } from "../../features/canvas/api/agent";
import {
    mergeTimelineItems,
    partitionTimelineByAssistantMessage,
    stripTrailingTimeline,
} from "./agent-timeline.ts";

function item(partial: Partial<AgentTimelineItem> & { id: string; kind: AgentTimelineItem["kind"] }): AgentTimelineItem {
    return {
        status: "done",
        createdAt: 1,
        ...partial,
    };
}

test("按助手消息边界拆分时间线并提取未闭合尾部步骤", () => {
    const timeline: AgentTimelineItem[] = [
        item({ id: "t1", kind: "thinking", text: "think 1" }),
        item({ id: "tb1", kind: "tool-batch", title: "已执行 1 个工具" }),
        item({ id: "msg-1", kind: "text", text: "第一轮回复" }),
        item({ id: "t2", kind: "thinking", text: "think 2" }),
        item({ id: "q1", kind: "ask-user", status: "waiting_user" }),
    ];

    const { byMessageId, trailing } = partitionTimelineByAssistantMessage(timeline);
    assert.deepEqual(byMessageId.get("msg-1")?.map((x) => x.id), ["t1", "tb1"]);
    assert.deepEqual(trailing.map((x) => x.id), ["t2", "q1"]);
});

test("清理未闭合尾部时间线保留已归属历史消息且清除孤立尾部", () => {
    const timeline: AgentTimelineItem[] = [
        item({ id: "t1", kind: "thinking", text: "think 1" }),
        item({ id: "msg-1", kind: "text", text: "第一轮回复" }),
        item({ id: "t2", kind: "thinking", text: "stale think" }),
        item({ id: "tb2", kind: "tool-batch", title: "已执行 5 个工具" }),
    ];

    assert.deepEqual(stripTrailingTimeline(timeline).map((x) => x.id), ["t1", "msg-1"]);
    assert.deepEqual(
        stripTrailingTimeline([item({ id: "only-t", kind: "thinking" })]),
        [],
    );
});

test("合并挂起恢复前后时间线时过滤waiting_user并按id覆盖去重", () => {
    const prefix: AgentTimelineItem[] = [
        item({ id: "t1", kind: "thinking", text: "before question" }),
        item({ id: "tb1", kind: "tool-batch", title: "已执行 2 个工具" }),
        item({ id: "q1", kind: "ask-user", status: "waiting_user" }),
    ];
    const resumed: AgentTimelineItem[] = [
        item({ id: "tb1", kind: "tool-batch", title: "已执行 2 个工具（最新）" }),
        item({ id: "t2", kind: "thinking", text: "after question" }),
    ];

    const merged = mergeTimelineItems(prefix, resumed);
    assert.deepEqual(merged.map((x) => x.id), ["t1", "tb1", "t2"]);
    assert.equal(merged[1].title, "已执行 2 个工具（最新）");
});

test("合并时间线时将 ask- 前缀与原始 callId 视为同一问答项并覆盖旧态", () => {
    const prefix: AgentTimelineItem[] = [
        item({ id: "ask-call-1", kind: "ask-user", status: "answered", data: { callId: "call-1", answers: [] } }),
    ];
    const next: AgentTimelineItem[] = [
        item({ id: "call-1", kind: "ask-user", status: "answered", data: { callId: "call-1", answeredAt: 123456 } }),
    ];

    const merged = mergeTimelineItems(prefix, next);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, "call-1");
    assert.equal(merged[0].data?.answeredAt, 123456);
});
