import assert from "node:assert/strict";
import test from "node:test";
import {
    createDeepSeekOffPeakPricing,
    formatContextWindowTokens,
    formatEstimatedCreditRange,
    formatOffPeakScheduleSummary,
    formatTextBillingRate,
    formatTokenCount,
    formatTokenRange,
    formatTokenUsageCompact,
    hasPositiveTextBillingRate,
    normalizeTextBillingConfiguration,
    parsePeakTimeMinutes,
    resolveActiveTextBillingRate,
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

    const paidWithCacheWrite = {
        ...paid,
        cacheWriteCreditsPerMillion: "6.25",
    };
    assert.equal(formatTextBillingRate(paidWithCacheWrite), "输入 5 / 输出 15 · 缓存 1.25 · 缓存写入 6.25 积分 / 100万 Token");

    const cacheWriteOnly = {
        inputCreditsPerMillion: 0,
        outputCreditsPerMillion: 0,
        cachedInputCreditsPerMillion: null,
        cacheWriteCreditsPerMillion: "3",
    };
    assert.equal(hasPositiveTextBillingRate(cacheWriteOnly), true);
    assert.equal(formatTextBillingRate(cacheWriteOnly), "输入 0 / 输出 0 · 缓存写入 3 积分 / 100万 Token");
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
        cacheWriteCreditsPerMillion: null,
        storyBibleCapacity: {
            contextWindowTokens: null,
            maximumInputCharacters: 45000,
            maximumOutputTokens: null,
            maximumSupplementCalls: 5,
        },
        offPeakPricing: null,
        maxContextWindowTokens: null,
        inputLengthTiers: null,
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

test("分时段高级计费解析、DeepSeek预设与归一化准确", () => {
    const deepseek = {
        inputCreditsPerMillion: "2",
        outputCreditsPerMillion: "8",
        cachedInputCreditsPerMillion: "0.04",
        cacheWriteCreditsPerMillion: "3",
        offPeakPricing: createDeepSeekOffPeakPricing({
            inputCreditsPerMillion: "2",
            outputCreditsPerMillion: "8",
            cachedInputCreditsPerMillion: "0.04",
            cacheWriteCreditsPerMillion: "3",
        }),
    };

    assert.equal(deepseek.offPeakPricing.inputCreditsPerMillion, "1");
    assert.equal(deepseek.offPeakPricing.outputCreditsPerMillion, "4");
    assert.equal(deepseek.offPeakPricing.cachedInputCreditsPerMillion, "0.02");
    assert.equal(deepseek.offPeakPricing.cacheWriteCreditsPerMillion, "1.5");

    // 2026-12-07 周一北京时间 10:30 高峰
    const weekdayPeak = new Date("2026-12-07T10:30:00+08:00");
    assert.equal(resolveActiveTextBillingRate(deepseek, weekdayPeak).period, "peak");
    assert.equal(
        formatTextBillingRate(deepseek, weekdayPeak),
        "高峰 · 输入 2 / 输出 8 · 缓存 0.04 · 缓存写入 3 积分 / 100万 Token",
    );

    // 周一 12:00（午间空闲，右开边界）与 18:00（晚间空闲）
    const lunchOffPeak = new Date("2026-12-07T12:00:00+08:00");
    assert.equal(resolveActiveTextBillingRate(deepseek, lunchOffPeak).period, "off_peak");
    assert.equal(
        formatTextBillingRate(deepseek, lunchOffPeak),
        "空闲 · 输入 1 / 输出 4 · 缓存 0.02 · 缓存写入 1.5 积分 / 100万 Token",
    );

    // 未配置缓存写入时，DeepSeek 预设保持 null
    assert.equal(createDeepSeekOffPeakPricing({
        inputCreditsPerMillion: "2",
        outputCreditsPerMillion: "8",
        cachedInputCreditsPerMillion: "0.04",
    }).cacheWriteCreditsPerMillion, null);
    const eveningOffPeak = new Date("2026-12-07T18:00:00+08:00");
    assert.equal(resolveActiveTextBillingRate(deepseek, eveningOffPeak).period, "off_peak");

    // 2026-12-06 周日 10:00 空闲
    const sundayOffPeak = new Date("2026-12-06T10:00:00+08:00");
    assert.equal(resolveActiveTextBillingRate(deepseek, sundayOffPeak).period, "off_peak");

    // 支持周日至24:00自定义窗口
    const custom = {
        inputCreditsPerMillion: "10",
        outputCreditsPerMillion: "20",
        cachedInputCreditsPerMillion: null,
        offPeakPricing: {
            enabled: true,
            timezone: "Asia/Shanghai",
            peakDaysOfWeek: [7, 1, 1],
            peakWindows: [
                { start: "22:00", end: "24:00" },
                { start: "09:00", end: "12:00" },
                { start: "09:00", end: "12:00" },
            ],
            inputCreditsPerMillion: "5",
            outputCreditsPerMillion: "10",
            cachedInputCreditsPerMillion: null,
        },
    };
    const sundayLate = new Date("2026-12-06T23:59:00+08:00");
    assert.equal(resolveActiveTextBillingRate(custom, sundayLate).period, "peak");
    assert.equal(parsePeakTimeMinutes("24:00", true), 1440);
    assert.equal(parsePeakTimeMinutes("24:00", false), null);

    const normalized = normalizeTextBillingConfiguration(custom);
    assert.deepEqual(normalized?.offPeakPricing?.peakDaysOfWeek, [1, 7]);
    assert.deepEqual(normalized?.offPeakPricing?.peakWindows, [
        { start: "09:00", end: "12:00" },
        { start: "22:00", end: "24:00" },
    ]);

    const disabledNormalized = normalizeTextBillingConfiguration({
        ...custom,
        offPeakPricing: { ...custom.offPeakPricing, enabled: false },
    });
    assert.equal(disabledNormalized?.offPeakPricing, null);
    assert.equal(
        formatOffPeakScheduleSummary(deepseek.offPeakPricing),
        "北京时间 周一至周五 09:00-12:00、14:00-18:00 高峰，其余空闲",
    );
});

test("最大上下文窗口与输入长度阶梯定价（含分时段组合）解析、归一化与格式化正确", () => {
    assert.equal(formatContextWindowTokens(272000), "272K");
    assert.equal(formatContextWindowTokens(1000000), "1M");
    assert.equal(formatContextWindowTokens(1500000), "1.5M");

    const tiered = {
        inputCreditsPerMillion: "2",
        outputCreditsPerMillion: "12",
        cachedInputCreditsPerMillion: "0.4",
        maxContextWindowTokens: 1_000_000,
        offPeakPricing: {
            enabled: true,
            timezone: "Asia/Shanghai",
            peakDaysOfWeek: [1, 2, 3, 4, 5],
            peakWindows: [{ start: "09:00", end: "12:00" }],
            inputCreditsPerMillion: "1",
            outputCreditsPerMillion: "6",
            cachedInputCreditsPerMillion: "0.2",
        },
        inputLengthTiers: [
            {
                minInputTokens: 512_000,
                inputCreditsPerMillion: "8",
                outputCreditsPerMillion: "60",
            },
            {
                minInputTokens: 272_000,
                inputCreditsPerMillion: "4",
                outputCreditsPerMillion: "30",
                cachedInputCreditsPerMillion: "0.8",
                offPeakInputCreditsPerMillion: "2",
                offPeakOutputCreditsPerMillion: "15",
            },
        ],
    };

    const normalized = normalizeTextBillingConfiguration(tiered);
    assert.equal(normalized?.maxContextWindowTokens, 1_000_000);
    assert.deepEqual(
        normalized?.inputLengthTiers?.map((t) => t.minInputTokens),
        [272_000, 512_000],
    );

    const peakDate = new Date("2026-12-07T10:30:00+08:00");
    const offPeakDate = new Date("2026-12-07T20:00:00+08:00");

    assert.equal(resolveActiveTextBillingRate(tiered, peakDate, 272_000).matchedMinInputTokens, null);
    assert.equal(resolveActiveTextBillingRate(tiered, peakDate, 272_000).inputCreditsPerMillion, "2");

    const hit272Peak = resolveActiveTextBillingRate(tiered, peakDate, 272_001);
    assert.equal(hit272Peak.period, "peak");
    assert.equal(hit272Peak.matchedMinInputTokens, 272_000);
    assert.equal(hit272Peak.inputCreditsPerMillion, "4");
    assert.equal(hit272Peak.outputCreditsPerMillion, "30");

    const hit272OffPeak = resolveActiveTextBillingRate(tiered, offPeakDate, 272_001);
    assert.equal(hit272OffPeak.period, "off_peak");
    assert.equal(hit272OffPeak.inputCreditsPerMillion, "2");
    assert.equal(hit272OffPeak.outputCreditsPerMillion, "15");
    assert.equal(hit272OffPeak.cachedInputCreditsPerMillion, "2");

    assert.equal(resolveActiveTextBillingRate(tiered, peakDate, 600_000).matchedMinInputTokens, 512_000);

    // 基准档免费但阶梯档位收费时，hasPositiveTextBillingRate 仍为 true
    assert.equal(
        hasPositiveTextBillingRate({
            inputCreditsPerMillion: "0",
            outputCreditsPerMillion: "0",
            inputLengthTiers: [
                { minInputTokens: 272_000, inputCreditsPerMillion: "4", outputCreditsPerMillion: "30" },
            ],
        }),
        true,
    );

    assert.equal(
        formatTextBillingRate(
            {
                inputCreditsPerMillion: "2",
                outputCreditsPerMillion: "12",
                inputLengthTiers: [
                    { minInputTokens: 272_000, inputCreditsPerMillion: "4", outputCreditsPerMillion: "30" },
                ],
            },
            peakDate,
        ),
        "≤272K 输入 2 / 输出 12；>272K：输入 4 / 输出 30 积分 / 100万 Token",
    );
});
