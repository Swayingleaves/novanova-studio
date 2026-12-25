import assert from "node:assert/strict";
import test from "node:test";
import {
    computeDipToBlackAlpha,
    splitHighlightSpans,
    tokenizeChineseAndLatin,
    wrapStyledLines,
} from "./overlay-renderer.ts";

test("tokenizeChineseAndLatin keeps prices, percentages, and Latin words atomic", () => {
    assert.deepEqual(tokenizeChineseAndLatin("只需¥99.9立省50%买Pro版"), [
        "只",
        "需",
        "¥99.9",
        "立",
        "省",
        "50%",
        "买",
        "Pro",
        "版",
    ]);
});

test("splitHighlightSpans prioritizes longest keyword match", () => {
    const spans = splitHighlightSpans("这款防晒霜不搓泥不泛白", ["搓泥", "不搓泥", "泛白"]);
    assert.deepEqual(spans, [
        { text: "这款防晒霜", isHighlight: false },
        { text: "不搓泥", isHighlight: true },
        { text: "不", isHighlight: false },
        { text: "泛白", isHighlight: true },
    ]);
});

test("wrapStyledLines avoids leading punctuation and caps lines", () => {
    const measure = (text: string) => text.length * 10;
    const lines = wrapStyledLines(measure, "今天推荐，超级好用！真的绝了啊", ["超级好用"], 50, 2);
    assert.equal(lines.length, 2);
    const secondLineText = lines[1].map((s) => s.text).join("");
    assert.ok(!secondLineText.startsWith("，") && !secondLineText.startsWith("！"));
});

test("computeDipToBlackAlpha preserves duration and fades only at internal boundaries", () => {
    assert.equal(computeDipToBlackAlpha(0, 3, 50, 3000, "fadeShort"), 0);
    assert.ok(computeDipToBlackAlpha(0, 3, 2950, 3000, "fadeShort") > 0.4);
    assert.ok(computeDipToBlackAlpha(1, 3, 20, 3000, "fadeShort") > 0.7);
    assert.equal(computeDipToBlackAlpha(1, 3, 1500, 3000, "fadeShort"), 0);
    assert.equal(computeDipToBlackAlpha(2, 3, 2950, 3000, "fadeShort"), 0);
    assert.equal(computeDipToBlackAlpha(0, 3, 2950, 3000, "cut"), 0);
});
