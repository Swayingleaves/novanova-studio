import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { LoaderCircle } from "lucide-react";

import type { AgentActivityState, ChatMessageItem, ThinkingBlockState, ToolCallState } from "@/features/chat/types";

import { buildChatThreadSection } from "./chat-thread-section.ts";

test("buildChatThreadSection 在工具执行中保留状态文案并渲染自定义占位内容", () => {
    const pendingNode = React.createElement("div", { "data-testid": "pending-card" });
    const toolCall: ToolCallState = {
        callId: "call-1",
        name: "generate_image",
        arguments: {},
        status: "executing",
        progress: 0,
    };
    const messages: ChatMessageItem[] = [
        { id: "user-1", role: "user", text: "生成一只黑猫" },
        { id: "tool-1", role: "tool", text: "正在生成图片...", detail: toolCall },
    ];

    const section = buildChatThreadSection(messages, [], null, null, [toolCall], () => null, (call) => {
        assert.equal(call.callId, "call-1");
        return pendingNode;
    });

    assert.ok(section);
    assert.equal(section?.rounds.length, 1);
    assert.equal(section?.rounds[0]?.statusText, "正在生成图片...");
    assert.strictEqual(section?.rounds[0]?.resultContent, pendingNode);
});

test("buildChatThreadSection 未提供自定义占位时保持默认加载图标", () => {
    const toolCall: ToolCallState = {
        callId: "call-2",
        name: "generate_video",
        arguments: {},
        status: "executing",
        progress: 0,
    };
    const messages: ChatMessageItem[] = [
        { id: "user-2", role: "user", text: "生成一段视频" },
        { id: "tool-2", role: "tool", text: "正在生成视频...", detail: toolCall },
    ];

    const section = buildChatThreadSection(messages, [], null, null, [toolCall], () => null);
    const resultContent = section?.rounds[0]?.resultContent as React.ReactElement<{ className?: string }> | null;

    assert.ok(section);
    assert.equal(section?.rounds[0]?.statusText, "正在生成视频...");
    assert.ok(resultContent);
    assert.equal(resultContent?.type, LoaderCircle);
    assert.match(String(resultContent?.props.className || ""), /animate-spin/);
});

test("buildChatThreadSection 将用户素材传递到对话轮次", () => {
    const attachments = [{ id: "image-1", name: "参考图.png", url: "https://example.com/reference.png", type: "image/png" }];
    const messages: ChatMessageItem[] = [{ id: "user-3", role: "user", text: "以参考图生成视频", attachments }];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);

    assert.ok(section?.rounds[0]?.userAttachments);
});

test("buildChatThreadSection 即时展示风格并生成可粘贴的复制文本", () => {
    const messages: ChatMessageItem[] = [{
        id: "user-style-1",
        role: "user",
        text: "生成一张电影海报",
        generationStyles: [{ id: 7, name: "电影感", generationType: "image" }],
    }];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);

    assert.ok(section?.rounds[0]?.userAttachments);
    assert.equal(section?.rounds[0]?.userCopyText, "风格：电影感\n生成一张电影海报");
});

test("buildChatThreadSection 将 Agent 执行活动归入当前对话轮次", () => {
    const activity: AgentActivityState = {
        id: "plan-plan-1",
        type: "plan-created",
        title: "创建创作计划",
        description: "生成一张小狗图片，共 1 个任务",
        status: "success",
    };
    const messages: ChatMessageItem[] = [
        { id: "user-4", role: "user", text: "生成一张小狗图片" },
        { id: "agent-activity-plan-plan-1", role: "system", text: activity.title, detail: activity },
    ];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);

    assert.equal(section?.rounds[0]?.id, "user-4");
    assert.deepEqual(section?.rounds[0]?.activities, [activity]);
});

test("buildChatThreadSection 将思考块挂到最新轮次且不影响计划活动", () => {
    const activity: AgentActivityState = {
        id: "plan-plan-2",
        type: "plan-created",
        title: "创建创作计划",
        status: "success",
    };
    const completedThinking: ThinkingBlockState = { id: "reply-1:block-1", text: "第一段推理", durationMs: 18, collapsed: true };
    const activeThinking: ThinkingBlockState = { id: "reply-2:block-1", text: "第二段推理", durationMs: 0, collapsed: false };
    const messages: ChatMessageItem[] = [
        { id: "user-5", role: "user", text: "第一轮" },
        { id: "assistant-5", role: "assistant", text: "第一轮完成" },
        { id: "user-6", role: "user", text: "第二轮" },
        { id: "agent-activity-plan-plan-2", role: "system", text: activity.title, detail: activity },
    ];

    const section = buildChatThreadSection(messages, [completedThinking], activeThinking, null, [], () => null);

    assert.equal(section?.rounds[0]?.thinkings, undefined);
    assert.deepEqual(section?.rounds[1]?.thinkings, [completedThinking, activeThinking]);
    assert.equal(section?.rounds[1]?.activeThinkingId, activeThinking.id);
    assert.deepEqual(section?.rounds[1]?.activities, [activity]);
});

test("buildChatThreadSection 在思考结束、回复未到时标记等待", () => {
    const messages: ChatMessageItem[] = [{ id: "user-7", role: "user", text: "已确认模型配置" }];
    const completedThinking: ThinkingBlockState = { id: "reply-7:block-1", text: "确认模型后继续收集信息", durationMs: 1800, collapsed: true };

    const waiting = buildChatThreadSection(messages, [completedThinking], null, null, [], () => null, undefined, undefined, undefined, undefined, true);
    assert.equal(waiting?.rounds[0]?.awaitingReply, true);

    const thinking = buildChatThreadSection(messages, [], { id: "reply-7:block-2", text: "还在推理", durationMs: 0, collapsed: false }, null, [], () => null, undefined, undefined, undefined, undefined, true);
    assert.equal(thinking?.rounds[0]?.awaitingReply, undefined);

    const replied = buildChatThreadSection(
        [...messages, { id: "assistant-7", role: "assistant", text: "这一段打斗按哪种类型做？" }],
        [completedThinking],
        null,
        null,
        [],
        () => null,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
    );
    assert.equal(replied?.rounds[0]?.awaitingReply, undefined);
});

test("buildChatThreadSection 将画布引导动作绑定到助手所在轮次", () => {
    const action = { type: "navigate" as const, label: "去画布操作", href: "/canvas", initialPrompt: "生成三个分镜" };
    const messages: ChatMessageItem[] = [
        { id: "user-6", role: "user", text: action.initialPrompt },
        { id: "assistant-6", role: "assistant", text: "请前往画布操作。", action },
    ];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);

    assert.deepEqual(section?.rounds[0]?.action, action);
});

test("buildChatThreadSection 将流式文本归入最新用户轮次并标记流式与思考态", () => {
    const messages: ChatMessageItem[] = [{ id: "user-8", role: "user", text: "画一只橘猫" }];

    const thinkingSection = buildChatThreadSection(messages, [], null, null, [], () => null, undefined, undefined, undefined, undefined, true);
    assert.equal(thinkingSection?.rounds.length, 1);
    assert.equal(thinkingSection?.rounds[0]?.thinkingReply, true);
    assert.equal(thinkingSection?.rounds[0]?.streamingReply, true);

    const streamingSection = buildChatThreadSection(
        messages,
        [],
        null,
        { messageId: "assistant-8", text: "将为你生成一只阳光下的橘猫" },
        [],
        () => null,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
    );
    assert.equal(streamingSection?.rounds.length, 1);
    assert.equal(streamingSection?.rounds[0]?.assistantText, "将为你生成一只阳光下的橘猫");
    assert.equal(streamingSection?.rounds[0]?.streamingReply, true);
    assert.equal(streamingSection?.rounds[0]?.thinkingReply, undefined);
});

test("buildChatThreadSection 将已提交的 ask_user 问答回显挂入当前轮次并支持无用户消息的续跑轮次", () => {
    const echo = {
        id: "call-q-1",
        kind: "ask-user" as const,
        status: "answered",
        data: {
            callId: "call-q-1",
            questions: [{ id: "style", question: "选择风格？", options: [{ label: "电影写实", value: "realistic" }] }],
            answers: [{ questionId: "style", selectedValues: ["realistic"] }],
            answeredAt: 1700000000000,
        },
        createdAt: 1700000000000,
    };

    const withUser = buildChatThreadSection(
        [
            { id: "u1", role: "user", text: "画一张海报" },
            { id: "ask-user-call-q-1", role: "system", text: "", questionEcho: echo },
            { id: "a1", role: "assistant", text: "已按电影写实风格继续生成。" },
        ],
        [],
        null,
        null,
        [],
        () => null,
    );
    assert.equal(withUser?.rounds.length, 1);
    assert.deepEqual(withUser?.rounds[0]?.questionEchoes, [echo]);
    assert.equal(withUser?.rounds[0]?.assistantText, "已按电影写实风格继续生成。");

    const resumedAfterRefresh = buildChatThreadSection(
        [
            { id: "ask-user-call-q-1", role: "system", text: "", questionEcho: echo },
            { id: "a2", role: "assistant", text: "刷新后恢复继续生成。" },
        ],
        [],
        null,
        null,
        [],
        () => null,
    );
    assert.equal(resumedAfterRefresh?.rounds.length, 1);
    assert.deepEqual(resumedAfterRefresh?.rounds[0]?.questionEchoes, [echo]);
    assert.equal(resumedAfterRefresh?.rounds[0]?.assistantText, "刷新后恢复继续生成。");
});

test("buildChatThreadSection 将音频附件渲染为用户消息附件胶囊", () => {
    const attachments = [
        { id: "audio-1", name: "旁白录音.mp3", url: "https://example.com/voice.mp3", type: "audio/mpeg" },
    ];
    const messages: ChatMessageItem[] = [{ id: "user-audio-1", role: "user", text: "跟着@音频1剪辑", attachments }];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);
    const userAttachments = section?.rounds[0]?.userAttachments as React.ReactElement<{ children: React.ReactNode }> | null;

    assert.ok(userAttachments);
    const serialized = JSON.stringify(userAttachments);
    assert.match(serialized, /旁白录音\.mp3/);
});

test("buildChatThreadSection 保留仅携带 storageKey 的图片附件用于续签回显", () => {
    const attachments = [
        { id: "asset-1", name: "生成结果 1", url: "", type: "image/png", storageKey: "image:asset-1" },
    ];
    const messages: ChatMessageItem[] = [{ id: "user-asset-1", role: "user", text: "人物参考 @图片1", attachments }];

    const section = buildChatThreadSection(messages, [], null, null, [], () => null);
    const userAttachments = section?.rounds[0]?.userAttachments as React.ReactElement | null;

    assert.ok(userAttachments);
    const serialized = JSON.stringify(userAttachments);
    assert.match(serialized, /image:asset-1/);
    assert.match(serialized, /生成结果 1/);
});
