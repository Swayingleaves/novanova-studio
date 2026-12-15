import assert from "node:assert/strict";
import test from "node:test";

import { creditAmount } from "@/shared/lib/credit-amounts";
import { estimateCreationQuantity, minimumCreationPrices } from "./creation-estimate";
import { firstPurchaseTotalCredits } from "./first-purchase-bonus";

test("图片只使用在售平台模型的正单价，按清晰度计费时不混入基础价", () => {
    const config: Parameters<typeof minimumCreationPrices>[0] = {
        imageModels: ["按档位", "按张", "免费", "团队", "按量"],
        videoModels: [],
        videoModelBillingConfigurations: [],
        modelCosts: [],
    };
    const base = { taskType: "image", unit: "generation", ownerTeamId: 0, credits: "0.01" } as const;
    config.modelCosts = [
        { ...base, model: "按档位", resolutionPrices: { "1K": "0.2", "2K": "0.1" } },
        { ...base, model: "按张", credits: "0.3" },
        { ...base, model: "免费", credits: "0" },
        { ...base, model: "团队", ownerTeamId: 4 },
        { ...base, model: "按量", unit: "token" },
        { ...base, model: "已关闭" },
    ];
    assert.equal(minimumCreationPrices(config).image?.toString(), "0.1");
    config.imageModels = ["按张"];
    assert.equal(minimumCreationPrices(config).image?.toString(), "0.3");
    config.imageModels = ["免费", "团队", "按量"];
    assert.equal(minimumCreationPrices(config).image, undefined);
});

test("视频只取启用生成模式的每秒单价，包含全能参考视频输入价格", () => {
    const models = ["按秒", "按次", "按量", "团队", "已关闭"];
    const config: Parameters<typeof minimumCreationPrices>[0] = {
        imageModels: [],
        videoModels: models.slice(0, 4),
        modelCosts: models.map((model) => ({ model, taskType: "video", unit: "second", ownerTeamId: model === "团队" ? 7 : 0, credits: 0 })),
        videoModelBillingConfigurations: models.map((model) => ({
            model,
            capabilities: ["text-to-video", "reference-to-video", "video-upscale", "deep-motion-capture"],
            videoBillingConfiguration: {
                billingUnit: model === "按次" ? "generation" : model === "按量" ? "token" : "second",
                modePrices: {
                    "text-to-video": { "480p": "0", "720p": model === "按秒" ? "1" : "0.1" },
                    "image-to-video": { "720p": "0.2" },
                    "video-upscale": { "720p": "0.3" },
                    "deep-motion-capture": { auto: "0.4" },
                },
                referenceVideoInputPrices: { "720p": "0.6" },
            },
        })),
    };
    assert.equal(minimumCreationPrices(config).videoSecond?.toString(), "0.6");
    config.videoModelBillingConfigurations[0].capabilities = ["text-to-video"];
    assert.equal(minimumCreationPrices(config).videoSecond?.toString(), "1");
    config.videoModels = ["按次", "按量", "团队"];
    assert.equal(minimumCreationPrices(config).videoSecond, undefined);
});

test("按实际到账含赠送积分精确向下取整，缺少价格时不展示", () => {
    const credits = firstPurchaseTotalCredits("500", "10", "50", "0");
    assert.equal(estimateCreationQuantity(credits, creditAmount("0.1"), "zh-cn"), "5,100");
    assert.equal(estimateCreationQuantity(credits, creditAmount("1"), "zh-cn"), "510");
    assert.equal(estimateCreationQuantity(firstPurchaseTotalCredits("500", "10", "50", "20"), creditAmount("0.1"), "en"), "6,000");
    assert.equal(estimateCreationQuantity(creditAmount("0.29"), creditAmount("0.01"), "en"), "29");
    assert.equal(estimateCreationQuantity(credits, creditAmount("7"), "en"), "72");
    assert.equal(estimateCreationQuantity(credits, undefined, "en"), null);
});
