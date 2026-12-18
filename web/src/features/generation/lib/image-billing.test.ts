import assert from "node:assert/strict";
import test from "node:test";

import {
    availableImageResolutions,
    hasConfiguredImageResolutionPrices,
    isValidImageResolutionPrice,
    reconcileImageResolutionForModel,
    resolveSupportedImageResolution,
    type ImageResolutionLookupModelCost,
} from "./image-billing";

const sampleModelCosts: ImageResolutionLookupModelCost[] = [
    {
        model: "ch-a::subset-priced",
        taskType: "image",
        unit: "generation",
        resolutionPrices: { "1K": "0", "4K": "2.5" },
    },
    {
        model: "ch-a::nested-config",
        taskType: "image",
        unit: "generation",
        imageBillingConfiguration: {
            resolutionPrices: { "2K": "1.2", "8K": "4" },
        },
    },
    {
        model: "ch-a::invalid-entries",
        taskType: "image",
        unit: "generation",
        resolutionPrices: { "1K": "", "2K": -1 as unknown as string, "4K": "3", "8K": undefined },
    },
    {
        model: "ch-a::all-empty",
        taskType: "image",
        unit: "generation",
        resolutionPrices: { "1K": "", "2K": "" },
    },
    {
        model: "ch-a::no-tiers",
        taskType: "image",
        unit: "generation",
    },
    {
        model: "ch-a::token-billed",
        taskType: "image",
        unit: "token",
        resolutionPrices: { "1K": "1" },
        imageBillingConfiguration: {
            billingUnit: "token",
            resolutionPrices: { "1K": "1" },
            inputCreditsPerMillion: "10",
            outputCreditsPerMillion: "20",
        },
    },
];

test("校验合法图片清晰度价格（允许 0 元免费，拒绝空串与负数）", () => {
    assert.equal(isValidImageResolutionPrice("0"), true);
    assert.equal(isValidImageResolutionPrice(0), true);
    assert.equal(isValidImageResolutionPrice("1.5"), true);
    assert.equal(isValidImageResolutionPrice(""), false);
    assert.equal(isValidImageResolutionPrice("   "), false);
    assert.equal(isValidImageResolutionPrice("-0.5"), false);
    assert.equal(isValidImageResolutionPrice(null), false);
    assert.equal(isValidImageResolutionPrice(undefined), false);
    assert.equal(isValidImageResolutionPrice("abc"), false);
});

test("配置部分清晰度价格时只返回已定价的清晰度（含 0 积分档位）", () => {
    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::subset-priced"), ["1K", "4K"]);
    assert.equal(hasConfiguredImageResolutionPrices(sampleModelCosts, "ch-a::subset-priced"), true);

    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::nested-config"), ["2K", "8K"]);
    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::invalid-entries"), ["4K"]);
});

test("全部留空、未配置价目表、按 Token 计费或未知模型时返回全部清晰度", () => {
    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::all-empty"), ["1K", "2K", "4K", "8K"]);
    assert.equal(hasConfiguredImageResolutionPrices(sampleModelCosts, "ch-a::all-empty"), false);

    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::no-tiers"), ["1K", "2K", "4K", "8K"]);
    assert.equal(hasConfiguredImageResolutionPrices(sampleModelCosts, "ch-a::no-tiers"), false);

    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::token-billed"), ["1K", "2K", "4K", "8K"]);
    assert.equal(hasConfiguredImageResolutionPrices(sampleModelCosts, "ch-a::token-billed"), false);

    assert.deepEqual(availableImageResolutions(sampleModelCosts, "ch-a::missing"), ["1K", "2K", "4K", "8K"]);
    assert.deepEqual(availableImageResolutions(sampleModelCosts, ""), ["1K", "2K", "4K", "8K"]);
});

test("按模型支持的清晰度解析与校准当前选择", () => {
    assert.equal(resolveSupportedImageResolution(sampleModelCosts, "ch-a::subset-priced", "4k"), "4K");
    assert.equal(resolveSupportedImageResolution(sampleModelCosts, "ch-a::subset-priced", "2K"), "1K");
    assert.equal(resolveSupportedImageResolution(sampleModelCosts, "ch-a::subset-priced", ""), "1K");
    assert.equal(resolveSupportedImageResolution(sampleModelCosts, "ch-a::no-tiers", ""), "2K");
    assert.equal(resolveSupportedImageResolution(sampleModelCosts, "ch-a::invalid-entries", ""), "4K");

    assert.equal(
        reconcileImageResolutionForModel({ modelCosts: sampleModelCosts, imageResolution: "2K" }, "ch-a::subset-priced"),
        "1K",
    );
    assert.equal(
        reconcileImageResolutionForModel({ modelCosts: sampleModelCosts, imageResolution: "4K" }, "ch-a::subset-priced"),
        undefined,
    );
    assert.equal(
        reconcileImageResolutionForModel({ modelCosts: sampleModelCosts, imageResolution: "" }, "ch-a::invalid-entries"),
        "4K",
    );
    assert.equal(
        reconcileImageResolutionForModel({ modelCosts: sampleModelCosts, imageResolution: "2K" }, ""),
        undefined,
    );
});
