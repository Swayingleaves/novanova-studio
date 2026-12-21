import assert from "node:assert/strict";
import test from "node:test";

import {
    adjustGreetingSpansForTextEdit,
    applyGreetingFontSpan,
    buildGreetingSegments,
    defaultGreetingSpansForText,
    greetingDraftSignature,
    normalizeGreetingFontSpans,
} from "./homepage-greeting.ts";

test("defaultGreetingSpansForText 自动匹配 nana（忽略大小写）", () => {
    assert.deepEqual(defaultGreetingSpansForText("今天nana可以帮你做什么？"), [
        { start: 2, end: 6, fontKey: "fredoka" },
    ]);
    assert.deepEqual(defaultGreetingSpansForText("Hello Nana!"), [
        { start: 6, end: 10, fontKey: "fredoka" },
    ]);
    assert.deepEqual(defaultGreetingSpansForText("欢迎使用工作室"), []);
});

test("applyGreetingFontSpan 支持多段字体、覆盖拆分与清除默认", () => {
    const text = "今天nana可以帮你做什么？";
    let spans = applyGreetingFontSpan([], 2, 6, "fredoka", text.length);
    spans = applyGreetingFontSpan(spans, 0, 2, "serif", text.length);
    spans = applyGreetingFontSpan(spans, 6, 10, "mono", text.length);

    assert.deepEqual(spans, [
        { start: 0, end: 2, fontKey: "serif" },
        { start: 2, end: 6, fontKey: "fredoka" },
        { start: 6, end: 10, fontKey: "mono" },
    ]);

    // 覆盖中间一部分并设为 default
    spans = applyGreetingFontSpan(spans, 3, 5, "default", text.length);
    assert.deepEqual(spans, [
        { start: 0, end: 2, fontKey: "serif" },
        { start: 2, end: 3, fontKey: "fredoka" },
        { start: 5, end: 6, fontKey: "fredoka" },
        { start: 6, end: 10, fontKey: "mono" },
    ]);
});

test("adjustGreetingSpansForTextEdit 在前插字符时正确平移区间", () => {
    const prev = "今天nana你好";
    const next = "嗨，今天nana你好";
    const adjusted = adjustGreetingSpansForTextEdit(prev, next, [
        { start: 2, end: 6, fontKey: "fredoka" },
    ]);
    assert.deepEqual(adjusted, [{ start: 4, end: 8, fontKey: "fredoka" }]);
    assert.equal(next.slice(adjusted[0].start, adjusted[0].end), "nana");
});

test("buildGreetingSegments 连续拆分整段文案", () => {
    const text = "今天nana你好";
    const segments = buildGreetingSegments(text, [
        { start: 2, end: 6, fontKey: "syne" },
    ]);
    assert.deepEqual(segments, [
        { text: "今天", fontKey: "default" },
        { text: "nana", fontKey: "syne" },
        { text: "你好", fontKey: "default" },
    ]);
    assert.equal(
        normalizeGreetingFontSpans([{ start: -1, end: 100, fontKey: "mono" }], text.length)[0].end,
        text.length,
    );
    assert.equal(
        greetingDraftSignature({ text: "  ", showLogo: true, spans: [{ start: 0, end: 2, fontKey: "mono" }] }),
        greetingDraftSignature({ text: null, showLogo: true, spans: [] }),
    );
});
