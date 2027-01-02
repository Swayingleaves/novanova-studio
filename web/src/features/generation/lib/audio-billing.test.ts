import assert from "node:assert/strict";
import test from "node:test";

import {
    countAudioPromptCodePoints,
    estimateAudioCreditCost,
    formatAudioBillingPriceBadge,
    formatAudioPreChargeTooltip,
    isAudioPostSettlementBilling,
    normalizeAudioBillingConfiguration,
    resolveAudioBillingUnit,
    resolveAudioSourceDurationSeconds,
} from "./audio-billing.ts";

test("resolveAudioBillingUnit 与 isAudioPostSettlementBilling 正确识别四种计费模式", () => {
    assert.equal(resolveAudioBillingUnit(null, undefined), "generation");
    assert.equal(resolveAudioBillingUnit(undefined, "second"), "second");
    assert.equal(resolveAudioBillingUnit({ billingUnit: "character" }, "generation"), "character");
    assert.equal(isAudioPostSettlementBilling({ billingUnit: "generation" }), false);
    assert.equal(isAudioPostSettlementBilling({ billingUnit: "character" }), false);
    assert.equal(isAudioPostSettlementBilling({ billingUnit: "second" }), true);
    assert.equal(isAudioPostSettlementBilling({ billingUnit: "token" }), true);
});

test("按次模式返回基础单价并支持数量乘算", () => {
    assert.equal(estimateAudioCreditCost({ billingUnit: "generation" }, "3.5"), "3.5");
    assert.equal(estimateAudioCreditCost(null, "2", { count: 3 }), "6");
});

test("按秒模式按参考时长向上取整并应用最低预扣积分", () => {
    const config = { billingUnit: "second" as const, creditsPerSecond: "0.5", minimumPreChargeCredits: "2" };
    // 无参考时长按 1 秒估算 = 0.5，低于最低预扣 2 -> 取 2
    assert.equal(estimateAudioCreditCost(config, "99"), "2");
    // 0 秒按 1 秒估算 -> 取 2
    assert.equal(estimateAudioCreditCost(config, "99", { sourceDurationSeconds: 0 }), "2");
    // 4.2 秒向上取整为 5 秒 * 0.5 = 2.5，高于最低预扣 2 -> 取 2.5
    assert.equal(estimateAudioCreditCost(config, "99", { sourceDurationSeconds: 4.2 }), "2.5");
    // 未配置最低预扣时按 1 秒精确返回
    assert.equal(
        estimateAudioCreditCost({ billingUnit: "second", creditsPerSecond: "0.123456" }, "0", { sourceDurationSeconds: 0.2 }),
        "0.123456",
    );
});

test("按 Token 模式按输入估算下限 200 与固定输出估算 1000 计算预扣", () => {
    const config = {
        billingUnit: "token" as const,
        inputCreditsPerMillion: "100",
        outputCreditsPerMillion: "500",
        minimumPreChargeCredits: null,
    };
    // promptLength 10 < 200 -> input 200, output 1000 => 0.02 + 0.5 = 0.52
    assert.equal(estimateAudioCreditCost(config, "0", { promptLength: 10 }), "0.52");
    // promptLength 1000 -> input 1000, output 1000 => 0.1 + 0.5 = 0.6
    assert.equal(estimateAudioCreditCost(config, "0", { promptLength: 1000 }), "0.6");
    // 最低预扣覆盖估算值
    assert.equal(
        estimateAudioCreditCost({ ...config, minimumPreChargeCredits: "1.5" }, "0", { promptLength: 1000 }),
        "1.5",
    );
});

test("按万字符模式按 Unicode 码点计数（兼容中文与 Emoji）并应用最低计费", () => {
    assert.equal(countAudioPromptCodePoints("  你好🌍✨  "), 4);
    assert.equal(countAudioPromptCodePoints("   "), 0);
    const config = {
        billingUnit: "character" as const,
        creditsPerTenThousandCharacters: "25",
        minimumPreChargeCredits: null,
    };
    // 4 个码点（2 中文 + 2 Emoji）* 25 / 10000 = 0.01
    assert.equal(estimateAudioCreditCost(config, "0", { prompt: "  你好🌍✨  " }), "0.01");
    // 空提示词为 0
    assert.equal(estimateAudioCreditCost(config, "0", { prompt: "   " }), "0");
    // 最低计费兜底
    assert.equal(
        estimateAudioCreditCost({ ...config, minimumPreChargeCredits: "0.05" }, "0", { prompt: "你好" }),
        "0.05",
    );
    // 6 位小数精度 HALF_UP
    assert.equal(
        estimateAudioCreditCost(
            { billingUnit: "character", creditsPerTenThousandCharacters: "1", minimumPreChargeCredits: null },
            "0",
            { prompt: "你好世界" },
        ),
        "0.0004",
    );
});

test("normalizeAudioBillingConfiguration 按次返回 null，其他模式保留有效字段", () => {
    assert.equal(normalizeAudioBillingConfiguration({ billingUnit: "generation" }), null);
    assert.deepEqual(
        normalizeAudioBillingConfiguration({ billingUnit: "second", creditsPerSecond: "1.500000", minimumPreChargeCredits: "" }),
        { billingUnit: "second", creditsPerSecond: "1.5", minimumPreChargeCredits: null },
    );
    assert.deepEqual(
        normalizeAudioBillingConfiguration({ billingUnit: "character", creditsPerTenThousandCharacters: "12.5", minimumPreChargeCredits: "0.1" }),
        { billingUnit: "character", creditsPerTenThousandCharacters: "12.5", minimumPreChargeCredits: "0.1" },
    );
});

test("formatAudioBillingPriceBadge 覆盖四种模式与实扣前缀", () => {
    const gen = formatAudioBillingPriceBadge({ billingUnit: "generation" }, "5", false);
    assert.equal(gen?.label, "5/次");
    assert.equal(gen?.isFree, false);

    const genActual = formatAudioBillingPriceBadge({ billingUnit: "generation" }, "5", true);
    assert.equal(genActual?.label, "预扣 5/次");
    assert.equal(genActual?.actualCostSettlement, true);

    const sec = formatAudioBillingPriceBadge({ billingUnit: "second", creditsPerSecond: "0.8" }, "0", false);
    assert.equal(sec?.label, "0.8/秒");
    assert.match(sec?.title || "", /多退少补/);

    const secActual = formatAudioBillingPriceBadge({ billingUnit: "second", creditsPerSecond: "0.8", minimumPreChargeCredits: "2" }, "0", true);
    assert.equal(secActual?.label, "预扣 0.8/秒");
    assert.match(secActual?.title || "", /最低预扣 2 积分/);

    const token = formatAudioBillingPriceBadge({ billingUnit: "token", inputCreditsPerMillion: "2", outputCreditsPerMillion: "8" }, "0", false);
    assert.equal(token?.label, "入2/出8 · 1M");
    assert.match(token?.title || "", /多退少补/);

    const chars = formatAudioBillingPriceBadge({ billingUnit: "character", creditsPerTenThousandCharacters: "15" }, "0", false);
    assert.equal(chars?.label, "15/万字");
    assert.match(chars?.title || "", /1万字符/);

    const charsActual = formatAudioBillingPriceBadge({ billingUnit: "character", creditsPerTenThousandCharacters: "15" }, "0", true);
    assert.equal(charsActual?.label, "预扣 15/万字");
    assert.equal(charsActual?.actualCostSettlement, true);
});

test("formatAudioPreChargeTooltip 生成准确的预扣与多退少补说明", () => {
    assert.match(formatAudioPreChargeTooltip("2.5", { billingUnit: "second" }, false), /实际生成秒数多退少补/);
    assert.match(formatAudioPreChargeTooltip("0.6", { billingUnit: "token" }, false), /实际 Token 用量多退少补/);
    assert.match(formatAudioPreChargeTooltip("2.5", { billingUnit: "second" }, true), /优先按渠道实扣费用多退少补/);
});

test("resolveAudioSourceDurationSeconds 按音频模式选取参考视频或参考音频时长", () => {
    const videos = [{ durationMs: 0 }, { durationMs: 8500 }];
    const audios = [{ durationMs: 4200 }];
    assert.equal(resolveAudioSourceDurationSeconds("video-to-audio", videos, audios), 8.5);
    assert.equal(resolveAudioSourceDurationSeconds("video-dubbing", videos, audios), 8.5);
    assert.equal(resolveAudioSourceDurationSeconds("audio-separation", videos, audios), 4.2);
    assert.equal(resolveAudioSourceDurationSeconds(null, videos, audios), 8.5);
    assert.equal(resolveAudioSourceDurationSeconds(null, [], audios), 4.2);
    assert.equal(resolveAudioSourceDurationSeconds("video-to-audio", [], audios), undefined);
    assert.equal(resolveAudioSourceDurationSeconds("audio-separation", videos, []), undefined);
});
