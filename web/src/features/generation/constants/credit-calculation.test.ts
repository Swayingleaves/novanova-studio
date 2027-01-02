import assert from "node:assert/strict";
import test from "node:test";

import { requestCreditCost } from "./credit-calculation.ts";

const modelCosts = [
    { model: "image-model", taskType: "image" as const, credits: 3, unit: "generation" as const },
    { model: "text-model", taskType: "text" as const, credits: 4, unit: "generation" as const },
    { model: "priced-image-model", taskType: "image" as const, credits: 3, unit: "generation" as const, resolutionPrices: { "1K": 1, "2K": 4, "4K": 9, "8K": 16 } },
];

test("图片模型按生成数量计费", () => {
    assert.equal(requestCreditCost({ modelCosts, model: "image-model", taskType: "image", count: 4 }), "12");
});

test("配置分辨率价目表的图片模型按所选清晰度取价", () => {
    assert.equal(requestCreditCost({ modelCosts, model: "priced-image-model", taskType: "image", count: 2, resolution: "2K" }), "8");
    assert.equal(requestCreditCost({ modelCosts, model: "priced-image-model", taskType: "image", count: 1, resolution: "4k" }), "9");
    assert.equal(requestCreditCost({ modelCosts, model: "priced-image-model", taskType: "image", count: 2, resolution: "8K" }), "32");
});

test("未配置的清晰度回退到模型单价", () => {
    assert.equal(requestCreditCost({ modelCosts, model: "priced-image-model", taskType: "image", count: 1, resolution: "16K" }), "3");
    assert.equal(requestCreditCost({ modelCosts, model: "priced-image-model", taskType: "image", count: 1 }), "3");
    assert.equal(requestCreditCost({ modelCosts, model: "image-model", taskType: "image", count: 1, resolution: "2K" }), "3");
});

test("空字符串档位价格按未配置处理，不会让 Decimal 报错", () => {
    const blankCosts = [{ model: "blank-image-model", taskType: "image" as const, credits: 3, unit: "generation" as const, resolutionPrices: { "2K": "" } }];
    assert.equal(requestCreditCost({ modelCosts: blankCosts, model: "blank-image-model", taskType: "image", count: 1, resolution: "2K" }), "3");
});

test("文本模型不计积分", () => {
    assert.equal(requestCreditCost({ modelCosts, model: "text-model", taskType: "text", count: 4 }), 0);
});

test("音频模型支持按次、按秒、按 Token、按万字符四维计费", () => {
    const audioCosts = [
        { model: "audio-gen", taskType: "audio" as const, credits: "4", unit: "generation" as const },
        {
            model: "audio-sec",
            taskType: "audio" as const,
            credits: "0",
            unit: "second" as const,
            audioBillingConfiguration: { billingUnit: "second" as const, creditsPerSecond: "1.5", minimumPreChargeCredits: "3" },
        },
        {
            model: "audio-token",
            taskType: "audio" as const,
            credits: "0",
            unit: "token" as const,
            audioBillingConfiguration: { billingUnit: "token" as const, inputCreditsPerMillion: "100", outputCreditsPerMillion: "400" },
        },
        {
            model: "audio-char",
            taskType: "audio" as const,
            credits: "0",
            unit: "character" as const,
            audioBillingConfiguration: { billingUnit: "character" as const, creditsPerTenThousandCharacters: "50", minimumPreChargeCredits: "0.01" },
        },
    ];
    assert.equal(requestCreditCost({ modelCosts: audioCosts, model: "audio-gen", taskType: "audio" }), "4");
    assert.equal(requestCreditCost({ modelCosts: audioCosts, model: "audio-sec", taskType: "audio", sourceDurationSeconds: 1.2 }), "3");
    assert.equal(requestCreditCost({ modelCosts: audioCosts, model: "audio-sec", taskType: "audio", sourceDurationSeconds: 5.1 }), "9");
    assert.equal(requestCreditCost({ modelCosts: audioCosts, model: "audio-token", taskType: "audio", promptLength: 500 }), "0.45");
    assert.equal(requestCreditCost({ modelCosts: audioCosts, model: "audio-char", taskType: "audio", prompt: "你好🌍✨" }), "0.02");
});
