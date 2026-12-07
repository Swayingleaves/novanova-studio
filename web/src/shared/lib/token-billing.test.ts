import assert from "node:assert/strict";
import test from "node:test";
import {
    formatEstimatedCreditRange,
    formatTextBillingRate,
    formatTokenCount,
    formatTokenRange,
    formatTokenUsageCompact,
    hasPositiveTextBillingRate,
    normalizeTextBillingConfiguration,
} from "./token-billing.ts";

test("免费与付费文本模型的 Token 费率格式化准确", () => {
    assert.equal(hasPositiveTextBillingRate(null), false);
    assert.equal(formatTextBillingRate(null), "免费");
    assert.equal(
        formatTextBillingRate({
            inputCreditsPerMillion: 0,
            outputCreditsPerMillion: 0,
            cachedInputCreditsPerMillion: null,
        }),
        "免费",
    );

    const paid = {
        inputCreditsPerMillion: "5",
        outputCreditsPerMillion: "15",
        cachedInputCreditsPerMillion: "1.25",
    };
    assert.equal(hasPositiveTextBillingRate(paid), true);
    assert.equal(formatTextBillingRate(paid), "输入 5 / 输出 15 · 缓存 1.25 积分 / 100万 Token");
});

test("可选缓存费率与故事知识库容量配置归一化正确", () => {
    const normalized = normalizeTextBillingConfiguration({
        inputCreditsPerMillion: 2.5,
        outputCreditsPerMillion: 10,
        cachedInputCreditsPerMillion: null,
        storyBibleCapacity: {
            contextWindowTokens: 0,
            maximumInputCharacters: 45000,
            maximumOutputTokens: null,
            maximumSupplementCalls: 5,
        },
    });
    assert.deepEqual(normalized, {
        inputCreditsPerMillion: "2.5",
        outputCreditsPerMillion: "10",
        cachedInputCreditsPerMillion: null,
        storyBibleCapacity: {
            contextWindowTokens: null,
            maximumInputCharacters: 45000,
            maximumOutputTokens: null,
            maximumSupplementCalls: 5,
        },
    });
});

test("Token 数量与精简消耗摘要格式化准确", () => {
    assert.equal(formatTokenCount(1250), "1,250");
    assert.equal(formatTokenCount(12500), "12.5k");
    assert.equal(
        formatTokenUsageCompact({
            inputTokens: 1000,
            outputTokens: 250,
            cachedTokens: 200,
            totalTokens: 1250,
            callCount: 1,
            estimated: false,
            consumedCredits: "0.00875",
        }),
        "消耗 0.00875 积分 · 1,250 tokens",
    );

    assert.equal(
        formatTokenUsageCompact({
            inputTokens: 500,
            outputTokens: 100,
            cachedTokens: 0,
            totalTokens: 600,
            callCount: 1,
            estimated: true,
            consumedCredits: 0,
        }),
        "600 tokens（估算）",
    );
});

test("预估消耗积分区间与 Token 区间格式化正确", () => {
    assert.equal(formatEstimatedCreditRange(null), "按实际 Token 实时结算");
    assert.equal(
        formatEstimatedCreditRange({
            estimatedInputTokensMin: 1000,
            estimatedInputTokensMax: 2000,
            estimatedOutputTokensMin: 300,
            estimatedOutputTokensMax: 600,
            estimatedMinCredits: 0,
            estimatedMaxCredits: 0,
        }),
        "免费（0 积分）",
    );
    assert.equal(
        formatEstimatedCreditRange({
            estimatedInputTokensMin: 10000,
            estimatedInputTokensMax: 10000,
            estimatedOutputTokensMin: 2000,
            estimatedOutputTokensMax: 2000,
            estimatedMinCredits: "0.25",
            estimatedMaxCredits: "0.25",
        }),
        "预计约 0.25 积分",
    );
    assert.equal(
        formatEstimatedCreditRange({
            estimatedInputTokensMin: 10000,
            estimatedInputTokensMax: 25000,
            estimatedOutputTokensMin: 2000,
            estimatedOutputTokensMax: 6000,
            estimatedMinCredits: "0.35",
            estimatedMaxCredits: "0.82",
        }),
        "预计约 0.35 ~ 0.82 积分",
    );
    assert.equal(formatTokenRange(800, 800), "800");
    assert.equal(formatTokenRange(12000, 28500), "12k ~ 28.5k");
});
