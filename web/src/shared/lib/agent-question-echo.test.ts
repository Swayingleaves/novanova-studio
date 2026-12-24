import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AgentTimelineItem, SuspendedQuestionPayload } from "@/features/canvas/api/agent";
import { translateMessage } from "@/features/locale/translate";
import {
    AgentQuestionEchoView,
    attachAskUserEchoesToRounds,
    buildAnsweredAskUserTimelineItem,
    formatQuestionEchoTime,
    injectAskUserEchoesIntoHistoryMessages,
    matchChoiceReply,
    readAskUserCallId,
    resolveAskUserEchoData,
    type QuestionEchoLabels,
} from "./agent-question-echo.ts";

function makeLabels(locale: "zh-cn" | "en"): QuestionEchoLabels {
    return {
        askedLabel: translateMessage("chat.questionAskedLabel", undefined, locale),
        formatQuestionCount: (count) => translateMessage("chat.questionCount", { count }, locale),
        resolvedStatus: translateMessage("chat.questionResolved", undefined, locale),
        skippedStatus: translateMessage("chat.questionSkippedStatus", undefined, locale),
        skippedAnswer: translateMessage("chat.questionSkippedAnswer", undefined, locale),
        defaultAnswer: translateMessage("chat.questionDefaultAnswer", undefined, locale),
        recommendedPrefix: translateMessage("chat.questionRecommendedPrefix", undefined, locale),
        answerSeparator: translateMessage("chat.questionAnswerSeparator", undefined, locale),
        formatFallbackQuestion: (index) => translateMessage("chat.questionFallbackTitle", { index }, locale),
    };
}

test("单题单选、多选、推荐标记与自定义输入均能正确回显", () => {
    const payload: SuspendedQuestionPayload = {
        requestId: "req-1",
        callId: "call-qa-1",
        questions: [
            {
                id: "q1",
                question: "收藏的「常用」模型数据存哪里?",
                multiple: false,
                options: [
                    { label: "先存浏览器本地（localStorage/localforage）", value: "local" },
                    { label: "存服务端数据库", value: "server" },
                ],
            },
            {
                id: "q2",
                question: "适用范围覆盖哪些模型选择器?",
                multiple: false,
                options: [
                    { label: "全部 ModelPicker 通用", value: "all", recommended: true },
                    { label: "仅视频选择器", value: "video" },
                ],
            },
            {
                id: "q3",
                question: "需要哪些画幅比例?",
                multiple: true,
                options: [
                    { label: "16:9 横屏", value: "16:9" },
                    { label: "9:16 竖屏", value: "9:16" },
                ],
            },
            {
                id: "q4",
                question: "有其他特殊风格要求吗?",
                multiple: false,
                allowCustom: true,
                options: [
                    { label: "(Recommended) 保持默认", value: "default", recommended: true },
                ],
            },
        ],
    };

    const answeredAt = new Date(2026, 11, 24, 9, 5, 0).getTime();
    const item = buildAnsweredAskUserTimelineItem(
        payload,
        [
            { questionId: "q1", selectedValues: ["local"] },
            { questionId: "q2", selectedValues: ["all"] },
            { questionId: "q3", selectedValues: ["16:9", "9:16"], customText: "优先保证清晰度" },
            { questionId: "q4", selectedValues: [], customText: "电影冷色调胶片感" },
        ],
        false,
        answeredAt,
    );

    const zhLabels = makeLabels("zh-cn");
    const zhData = resolveAskUserEchoData(item, zhLabels);
    assert.ok(zhData);
    assert.equal(zhData.questionCount, 4);
    assert.equal(zhData.skipped, false);
    assert.equal(zhData.answeredAt, answeredAt);
    assert.equal(zhData.rows[0].question, "收藏的「常用」模型数据存哪里?");
    assert.equal(zhData.rows[0].answerText, "先存浏览器本地（localStorage/localforage）");
    assert.equal(zhData.rows[1].answerText, "（推荐）全部 ModelPicker 通用");
    assert.equal(zhData.rows[2].answerText, "16:9 横屏、9:16 竖屏、优先保证清晰度");
    assert.equal(zhData.rows[3].answerText, "电影冷色调胶片感");

    const enLabels = makeLabels("en");
    const enData = resolveAskUserEchoData(item, enLabels);
    assert.ok(enData);
    assert.equal(enData.rows[1].answerText, "(Recommended) 全部 ModelPicker 通用");
    assert.equal(enData.rows[2].answerText, "16:9 横屏, 9:16 竖屏, 优先保证清晰度");

    const markup = renderToStaticMarkup(
        React.createElement(AgentQuestionEchoView, { data: zhData, labels: zhLabels }),
    );
    assert.match(markup, /已提问：/);
    assert.match(markup, /4 个问题/);
    assert.match(markup, /收藏的「常用」模型数据存哪里\?/);
    assert.match(markup, /电影冷色调胶片感/);
    assert.match(markup, /已解决/);
    assert.match(markup, /9:05/);
});

test("已有推荐标记的选项不重复拼接前缀，且跳过与空答均有清晰回显", () => {
    const item: AgentTimelineItem = {
        id: "ask-call-legacy",
        kind: "ask-user",
        status: "answered",
        data: {
            questions: [
                {
                    id: "q1",
                    question: "模型选择",
                    options: [{ label: "(Recommended) Wan 3.0", value: "wan", recommended: true }],
                },
                {
                    id: "q2",
                    question: "额外备注",
                    options: [{ label: "无", value: "none" }],
                },
            ],
            answers: [
                { questionId: "q1", selectedValues: ["wan"] },
                { questionId: "q2", selectedValues: [] },
            ],
        },
        createdAt: 1000,
    };

    assert.equal(readAskUserCallId(item), "call-legacy");
    const resolved = resolveAskUserEchoData(item, makeLabels("en"));
    assert.ok(resolved);
    assert.equal(resolved.rows[0].answerText, "(Recommended) Wan 3.0");
    assert.equal(resolved.rows[1].answerText, "Default");

    const skippedItem: AgentTimelineItem = {
        id: "call-skip",
        kind: "ask-user",
        status: "skipped",
        data: {
            skipped: true,
            questions: [{ id: "q1", question: "是否拆分镜头？", options: [] }],
            answers: [],
            answeredAt: new Date(2026, 11, 24, 14, 30, 0).getTime(),
        },
        createdAt: 1000,
    };
    const skippedData = resolveAskUserEchoData(skippedItem, makeLabels("zh-cn"));
    assert.ok(skippedData);
    assert.equal(skippedData.skipped, true);
    assert.equal(skippedData.rows[0].answerText, "已跳过，由助手按默认方案推进");
    assert.equal(formatQuestionEchoTime(skippedData.answeredAt), "14:30");

    const waitingItem: AgentTimelineItem = {
        id: "call-wait",
        kind: "ask-user",
        status: "waiting_user",
        data: { questions: [{ id: "q1", question: "等待中", options: [] }] },
        createdAt: 1000,
    };
    assert.equal(resolveAskUserEchoData(waitingItem, makeLabels("zh-cn")), null);
});

test("英文单复数文案正确格式化", () => {
    const enLabels = makeLabels("en");
    assert.equal(enLabels.formatQuestionCount(1), "1 question");
    assert.equal(enLabels.formatQuestionCount(4), "4 questions");
});

test("历史记录恢复：按时间戳挂接生成轮次、去重实时项并保留纯问答尾部", () => {
    const timeline: AgentTimelineItem[] = [
        { id: "c1", kind: "ask-user", status: "answered", data: { callId: "c1", answeredAt: 1500, questions: [], answers: [] }, createdAt: 1200 },
        { id: "c2", kind: "ask-user", status: "answered", data: { callId: "c2", answeredAt: 3500, questions: [], answers: [] }, createdAt: 3200 },
        { id: "c3", kind: "ask-user", status: "waiting_user", data: { callId: "c3", questions: [] }, createdAt: 4000 },
        { id: "c4", kind: "ask-user", status: "answered", data: { callId: "c4", answeredAt: 5000, questions: [], answers: [] }, createdAt: 4800 },
    ];
    const rounds = [
        { id: "r1", createdAt: 2000 },
        { id: "r2", createdAt: 4000 },
    ];

    const attached = attachAskUserEchoesToRounds(rounds, timeline, new Set(["c2"]));
    assert.deepEqual(attached.byRoundId.get("r1")?.map((item) => item.id), ["c1"]);
    assert.equal(attached.byRoundId.get("r2"), undefined);
    assert.deepEqual(attached.trailing.map((item) => item.id), ["c4"]);
});

test("历史记录恢复：向无生成轮次的纯对话历史精确注入问答回显", () => {
    const historyMessages = [
        { id: "u1", role: "user", text: "帮我策划海报" },
        { id: "a1", role: "assistant", text: "已按赛博霓虹风格整理方案。" },
    ];
    const timeline: AgentTimelineItem[] = [
        {
            id: "c1",
            kind: "ask-user",
            status: "answered",
            data: {
                callId: "c1",
                questions: [{ id: "style", question: "偏好风格？", options: [{ label: "赛博霓虹", value: "neon" }] }],
                answers: [{ questionId: "style", selectedValues: ["neon"] }],
            },
            createdAt: 1000,
        },
        { id: "a1", kind: "text", status: "done", text: "已按赛博霓虹风格整理方案。", createdAt: 2000 },
        {
            id: "c2",
            kind: "ask-user",
            status: "answered",
            data: {
                callId: "c2",
                questions: [{ id: "ratio", question: "画幅比例？", options: [{ label: "16:9", value: "16:9" }] }],
                answers: [{ questionId: "ratio", selectedValues: ["16:9"] }],
            },
            createdAt: 3000,
        },
    ];

    const injected = injectAskUserEchoesIntoHistoryMessages(historyMessages, timeline);
    assert.deepEqual(
        injected.map((entry) => entry.id),
        ["u1", "ask-user-c1", "a1", "ask-user-c2"],
    );
});

test("快捷选项历史匹配支持单选长提示词、多选顿号拆分与自定义回复", () => {
    const longPrompt = "人物四视图，正面、背面、侧面三视角统一光线";
    const singleChoices = [
        { label: "确认生成", value: longPrompt },
        { label: "调整背景", value: "调整背景" },
    ];
    assert.deepEqual(matchChoiceReply(singleChoices, longPrompt), {
        matchedValues: [longPrompt],
        customReply: null,
    });
    assert.deepEqual(matchChoiceReply(singleChoices, "水墨国风"), {
        matchedValues: [],
        customReply: "水墨国风",
    });

    const multiChoices = [
        { label: "赛博朋克", value: "赛博朋克", multiple: true },
        { label: "胶片颗粒", value: "胶片颗粒", multiple: true },
        { label: "低饱和度", value: "低饱和度", multiple: true },
    ];
    assert.deepEqual(matchChoiceReply(multiChoices, "赛博朋克、胶片颗粒"), {
        matchedValues: ["赛博朋克", "胶片颗粒"],
        customReply: null,
    });
});
