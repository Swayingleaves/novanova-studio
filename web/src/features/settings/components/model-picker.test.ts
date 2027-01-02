import assert from "node:assert/strict";
import test from "node:test";

import {
    configFromModelConfigs,
    configFromServerModels,
    createModelChannel,
    normalizeServerModelConfig,
    useConfigStore,
} from "@/features/settings/stores/use-config-store";
import {
    favoriteModelsStorageKey,
    filterVisibleFavoriteModels,
    normalizeFavoriteModels,
    reorderVisibleFavoriteModels,
    toggleFavoriteModel,
} from "@/features/settings/lib/favorite-models";
import {
    groupModelOptionsByBillingUnit,
    groupModelOptionsByChannel,
    groupModelOptionsByModelFamily,
    hasMultipleBillingUnits,
    isModelActualCostSettlement,
    resolveActiveBillingGroupId,
    resolveActiveChannelId,
    resolveActiveModelFamilyId,
    resolveModelOptionPrice,
    resolveModelOptionSpecs,
    resolveModelSuccessRateTone,
} from "@/features/settings/lib/model-picker-groups";

test("模型选项按渠道分组并保持渠道和模型原有顺序", () => {
    const channels = [
        createModelChannel({ id: "ch-a", name: "NANA-API", apiFormat: "nana", models: ["seedance-2.0-fast", "wan3.0-video"] }),
        createModelChannel({ id: "ch-b", name: "官方直连", apiFormat: "openai", models: ["sora-2"] }),
    ];
    const groups = groupModelOptionsByChannel(
        ["ch-a::seedance-2.0-fast", "ch-b::sora-2", "ch-a::wan3.0-video", "local-model"],
        { channels },
        "默认渠道",
    );

    assert.deepEqual(groups, [
        { channelId: "ch-a", channelName: "NANA-API", models: ["ch-a::seedance-2.0-fast", "ch-a::wan3.0-video"] },
        { channelId: "ch-b", channelName: "官方直连", models: ["ch-b::sora-2"] },
        { channelId: "__default__", channelName: "默认渠道", models: ["local-model"] },
    ]);

    assert.equal(resolveActiveChannelId(groups, "ch-b::sora-2"), "ch-b");
    assert.equal(resolveActiveChannelId(groups, "ch-b::sora-2", "ch-a"), "ch-a");
    assert.equal(resolveActiveChannelId(groups, ""), "ch-a");
});

test("模型配置转换时保留模型说明字段并过滤空白说明", () => {
    const channels = [createModelChannel({ id: "ch-a", name: "NANA-API", apiFormat: "nana", models: ["gpt-image", "flux-pro"] })];
    const configs = [
        normalizeServerModelConfig({
            id: "m1", channelId: "ch-a", modelName: "gpt-image", modelType: "image", capabilities: ["text-to-image"],
            defaultModel: true, enabled: true, sortOrder: 0, creditCost: "1", creditUnit: "generation",
            thinkingEnabled: false, reasoningEffort: "high", requestConcurrency: 1, convertImageSizeToPixels: false,
            imageSizeMappings: null, customBodyParameters: {}, videoBillingConfiguration: null, imageBillingConfiguration: null,
            displayName: "GPT 图像", modelIcon: null, description: "  适合精细海报生成  ", isCustomModel: false, customModelConfig: {},
        }),
        normalizeServerModelConfig({
            id: "m2", channelId: "ch-a", modelName: "flux-pro", modelType: "image", capabilities: ["text-to-image"],
            defaultModel: false, enabled: true, sortOrder: 1, creditCost: "1", creditUnit: "generation",
            thinkingEnabled: false, reasoningEffort: "high", requestConcurrency: 1, convertImageSizeToPixels: false,
            imageSizeMappings: null, customBodyParameters: {}, videoBillingConfiguration: null, imageBillingConfiguration: null,
            displayName: null, modelIcon: null, description: "   ", isCustomModel: false, customModelConfig: {},
        }),
    ];

    const aiConfig = configFromModelConfigs(channels, configs);
    assert.deepEqual(aiConfig.modelDescriptions, { "ch-a::gpt-image": "适合精细海报生成" });
});

test("模型成功率区间正确映射红黄绿三色指示灯并透传配置统计", () => {
    assert.equal(resolveModelSuccessRateTone(100), "green");
    assert.equal(resolveModelSuccessRateTone(80), "green");
    assert.equal(resolveModelSuccessRateTone(79), "yellow");
    assert.equal(resolveModelSuccessRateTone(50), "yellow");
    assert.equal(resolveModelSuccessRateTone(49), "red");
    assert.equal(resolveModelSuccessRateTone(0), "red");

    const channels = [createModelChannel({ id: "ch-a", name: "NANA-API", apiFormat: "nana", models: ["gpt-image", "flux-pro"] })];
    const configs = [
        normalizeServerModelConfig({
            id: "m1", channelId: "ch-a", modelName: "gpt-image", modelType: "image", capabilities: ["text-to-image"],
            defaultModel: true, enabled: true, sortOrder: 0, creditCost: "1", creditUnit: "generation",
            thinkingEnabled: false, reasoningEffort: "high", requestConcurrency: 1, convertImageSizeToPixels: false,
            imageSizeMappings: null, customBodyParameters: {}, videoBillingConfiguration: null, imageBillingConfiguration: null,
            displayName: "GPT 图像", modelIcon: null, description: null, isCustomModel: false, customModelConfig: {},
            successRateStats: { successRate: 92, succeededCount: 46, totalCount: 50, windowDays: 3 },
        }),
        normalizeServerModelConfig({
            id: "m2", channelId: "ch-a", modelName: "flux-pro", modelType: "image", capabilities: ["text-to-image"],
            defaultModel: false, enabled: true, sortOrder: 1, creditCost: "1", creditUnit: "generation",
            thinkingEnabled: false, reasoningEffort: "high", requestConcurrency: 1, convertImageSizeToPixels: false,
            imageSizeMappings: null, customBodyParameters: {}, videoBillingConfiguration: null, imageBillingConfiguration: null,
            displayName: null, modelIcon: null, description: null, isCustomModel: false, customModelConfig: {},
            successRateStats: { successRate: 0, succeededCount: 0, totalCount: 0, windowDays: 3 },
        }),
    ];

    const aiConfig = configFromModelConfigs(channels, configs);
    assert.deepEqual(aiConfig.modelSuccessRateStats, {
        "ch-a::gpt-image": { successRate: 92, succeededCount: 46, totalCount: 50, windowDays: 3 },
    });
});

test("模型选择器正确解析图片/视频/文本模型单价与分档区间价格", () => {
    const config = {
        modelCosts: [
            { model: "ch-a::img-basic", taskType: "image" as const, credits: "5", unit: "generation" as const },
            { model: "ch-a::img-tiered", taskType: "image" as const, credits: "5", unit: "generation" as const, resolutionPrices: { "1K": "2", "2K": "5", "4K": "10" } },
            { model: "ch-a::vid-sec", taskType: "video" as const, credits: "10", unit: "second" as const },
            { model: "ch-a::text-free", taskType: "text" as const, credits: "0", unit: "generation" as const },
        ],
        videoModelBillingConfigurations: [
            {
                model: "ch-a::vid-sec",
                capabilities: ["text-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 5,
                    modePrices: {
                        "text-to-video": { "720p": "8", "1080p": "12" },
                    },
                },
            },
        ],
    };

    assert.equal(resolveModelOptionPrice(config, "ch-a::img-basic", "image")?.label, "5/次");
    assert.equal(resolveModelOptionPrice(config, "ch-a::img-tiered", "image")?.label, "2~10/次");
    assert.equal(resolveModelOptionPrice(config, "ch-a::vid-sec", "video")?.label, "8~12/秒");
    assert.equal(resolveModelOptionPrice(config, "ch-a::text-free", "text")?.label, "免费");
    assert.equal(resolveModelOptionPrice(config, "ch-a::text-free", "text")?.isFree, true);
});

test("模型选择器正确解析视频模型的最大时长和图片/视频/音频输入上限", () => {
    const config = {
        videoModelBillingConfigurations: [
            {
                model: "ch-a::seedance-2.5",
                capabilities: ["text-to-video", "image-to-video", "reference-to-video", "audio-input"],
                isCustomModel: true,
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    modePrices: {},
                },
                videoGenerationConstraints: {
                    "text-to-video": { maximumDurationSeconds: 30, maximumImageCount: 0 },
                    "reference-to-video": { maximumDurationSeconds: 30, maximumImageCount: 30, maximumVideoCount: 10, maximumAudioCount: 10 },
                },
            },
            {
                model: "ch-a::seedance-builtin",
                capabilities: ["text-to-video", "reference-to-video", "audio-input"],
                isCustomModel: false,
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    modePrices: {},
                },
            },
            {
                model: "ch-a::i2v-only",
                capabilities: ["image-to-video"],
                isCustomModel: false,
                videoBillingConfiguration: {
                    billingUnit: "generation" as const,
                    minimumDurationSeconds: 5,
                    maximumDurationSeconds: -1,
                    modePrices: {},
                },
            },
            {
                model: "ch-a::i2v-audio-custom",
                capabilities: ["image-to-video", "audio-input"],
                isCustomModel: true,
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 10,
                    modePrices: {},
                },
                videoGenerationConstraints: {
                    "image-to-video": { maximumDurationSeconds: 10, maximumImageCount: 1, maximumAudioCount: 2 },
                },
            },
            {
                model: "ch-a::i2v-audio-builtin",
                capabilities: ["image-to-video", "audio-input"],
                isCustomModel: false,
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 10,
                    modePrices: {},
                },
            },
        ],
    };

    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::seedance-2.5", "video"), {
        maxDurationLabel: "最长 30s",
        maxImageCount: 30,
        maxVideoCount: 10,
        maxAudioCount: 10,
    });
    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::seedance-builtin", "video"), {
        maxDurationLabel: "最长 15s",
        maxImageCount: 9,
        maxVideoCount: 3,
        maxAudioCount: 3,
    });
    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::i2v-only", "video"), {
        maxDurationLabel: "时长不限",
        maxImageCount: 1,
        maxVideoCount: 0,
        maxAudioCount: 0,
    });
    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::i2v-audio-custom", "video"), {
        maxDurationLabel: "最长 10s",
        maxImageCount: 1,
        maxVideoCount: 0,
        maxAudioCount: 2,
    });
    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::i2v-audio-builtin", "video"), {
        maxDurationLabel: "最长 10s",
        maxImageCount: 1,
        maxVideoCount: 0,
        maxAudioCount: 3,
    });
    assert.equal(resolveModelOptionSpecs(config, "ch-a::seedance-2.5", "image"), null);
});

test("模型选择器正确解析文本模型的最大上下文窗口与输入长度阶梯价信息", () => {
    const config = {
        modelCosts: [
            {
                model: "ch-a::gpt-5",
                taskType: "text" as const,
                credits: "0",
                unit: "token" as const,
                textBillingConfiguration: {
                    inputCreditsPerMillion: "2",
                    outputCreditsPerMillion: "12",
                    maxContextWindowTokens: 1_000_000,
                    inputLengthTiers: [
                        {
                            minInputTokens: 272_000,
                            inputCreditsPerMillion: "4",
                            outputCreditsPerMillion: "30",
                        },
                    ],
                },
            },
            {
                model: "ch-a::deepseek-free",
                taskType: "text" as const,
                credits: "0",
                unit: "token" as const,
                textBillingConfiguration: {
                    inputCreditsPerMillion: "0",
                    outputCreditsPerMillion: "0",
                    maxContextWindowTokens: 128_000,
                },
            },
        ],
    };

    const paidPrice = resolveModelOptionPrice(config, "ch-a::gpt-5", "text");
    assert.equal(paidPrice?.label, "2/12 · 1M 起");
    assert.ok(paidPrice?.title.includes("最大上下文 1M"));
    assert.ok(paidPrice?.title.includes(">272K"));

    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::gpt-5", "text"), {
        maxDurationLabel: null,
        maxImageCount: 0,
        maxVideoCount: 0,
        maxAudioCount: 0,
        contextWindowLabel: "上下文 1M",
        inputTierHint: ">272K 阶梯价",
    });

    const freePrice = resolveModelOptionPrice(config, "ch-a::deepseek-free", "text");
    assert.equal(freePrice?.label, "免费");
    assert.ok(freePrice?.title.includes("最大上下文 128K"));
    assert.deepEqual(resolveModelOptionSpecs(config, "ch-a::deepseek-free", "text"), {
        maxDurationLabel: null,
        maxImageCount: 0,
        maxVideoCount: 0,
        maxAudioCount: 0,
        contextWindowLabel: "上下文 128K",
        inputTierHint: null,
    });
});

test("模型选项按模型系列/品牌自动聚合，并将自定义图标归类、未识别归入其他且置底", () => {
    const channels = [
        createModelChannel({ id: "ch-nana", name: "NANA", apiFormat: "nana", models: ["HappyWan-480", "nv-kling4.0-flash", "custom-unknown"] }),
        createModelChannel({ id: "ch-sponsor", name: "赞助商渠道", apiFormat: "openai", models: ["wan2.2-t2v", "doubao-seedance-1.5-pro", "MiniMax-H3", "gpt-image-1", "custom-mistral-v1"] }),
    ];
    const config = {
        channels,
        modelDisplayNames: {
            "ch-nana::HappyWan-480": "HappyWan-480",
        },
        modelIcons: {
            "ch-sponsor::custom-mistral-v1": "mistral",
        },
    };
    const options = [
        "ch-nana::custom-unknown",
        "ch-nana::HappyWan-480",
        "ch-sponsor::wan2.2-t2v",
        "ch-sponsor::doubao-seedance-1.5-pro",
        "ch-sponsor::MiniMax-H3",
        "ch-nana::nv-kling4.0-flash",
        "ch-sponsor::gpt-image-1",
        "ch-sponsor::custom-mistral-v1",
    ];

    const groups = groupModelOptionsByModelFamily(options, config, "其他");
    assert.deepEqual(
        groups.map((group) => ({ id: group.familyId, name: group.familyName, models: group.models })),
        [
            { id: "wan", name: "Wan", models: ["ch-nana::HappyWan-480", "ch-sponsor::wan2.2-t2v"] },
            { id: "seedance", name: "Seedance", models: ["ch-sponsor::doubao-seedance-1.5-pro"] },
            { id: "minimax", name: "MiniMax", models: ["ch-sponsor::MiniMax-H3"] },
            { id: "kling", name: "Kling", models: ["ch-nana::nv-kling4.0-flash"] },
            { id: "gpt", name: "GPT", models: ["ch-sponsor::gpt-image-1"] },
            { id: "icon:mistral", name: "Mistral", models: ["ch-sponsor::custom-mistral-v1"] },
            { id: "__other__", name: "其他", models: ["ch-nana::custom-unknown"] },
        ],
    );
    assert.equal(groups.find((g) => g.familyId === "gpt")?.monochrome, true);
    assert.equal(groups.find((g) => g.familyId === "icon:mistral")?.iconPath, "/icons/lobe/mistral-color.svg");

    assert.equal(resolveActiveModelFamilyId(groups, "ch-sponsor::wan2.2-t2v"), "wan");
    assert.equal(resolveActiveModelFamilyId(groups, "ch-sponsor::wan2.2-t2v", "minimax"), "minimax");
    assert.equal(resolveActiveModelFamilyId(groups, ""), "wan");
});

test("模型选项按计费方式聚合，并在仅有单一已知计费方式时隐藏切换页签", () => {
    const config = {
        modelCosts: [
            { model: "ch-a::vid-sec-1", taskType: "video" as const, credits: "10", unit: "generation" as const },
            { model: "ch-a::vid-gen-1", taskType: "video" as const, credits: "45", unit: "generation" as const },
            { model: "ch-a::vid-token-1", taskType: "video" as const, credits: "3", unit: "token" as const },
            { model: "ch-a::img-gen-1", taskType: "image" as const, credits: "5", unit: "generation" as const },
            { model: "ch-a::img-token-1", taskType: "image" as const, credits: "0", unit: "token" as const, imageBillingConfiguration: { resolutionPrices: {}, billingUnit: "token" as const, inputCreditsPerMillion: "2", outputCreditsPerMillion: "8" } },
            { model: "ch-a::text-1", taskType: "text" as const, credits: "0", unit: "token" as const },
        ],
        videoModelBillingConfigurations: [
            {
                model: "ch-a::vid-sec-1",
                capabilities: ["text-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 5,
                    modePrices: { "text-to-video": { "720p": "8" } },
                },
            },
            {
                model: "ch-a::vid-gen-1",
                capabilities: ["text-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "generation" as const,
                    minimumDurationSeconds: 5,
                    modePrices: { "text-to-video": { "720p": "45" } },
                },
            },
        ],
    };

    const videoGroups = groupModelOptionsByBillingUnit(
        ["ch-a::vid-gen-1", "ch-a::vid-unknown", "ch-a::vid-token-1", "ch-a::vid-sec-1"],
        config,
        "video",
        "其他",
    );
    assert.deepEqual(videoGroups, [
        { billingId: "second", billingName: "按秒", models: ["ch-a::vid-sec-1"] },
        { billingId: "generation", billingName: "按条", models: ["ch-a::vid-gen-1"] },
        { billingId: "token", billingName: "按 Token", models: ["ch-a::vid-token-1"] },
        { billingId: "other", billingName: "其他", models: ["ch-a::vid-unknown"] },
    ]);
    assert.equal(hasMultipleBillingUnits(videoGroups), true);
    assert.equal(resolveActiveBillingGroupId(videoGroups, "ch-a::vid-gen-1"), "generation");
    assert.equal(resolveActiveBillingGroupId(videoGroups, "ch-a::vid-gen-1", "token"), "token");
    assert.equal(resolveActiveBillingGroupId(videoGroups, ""), "second");

    // 单一已知计费方式（即使存在未配置的「其他」模型）不展示切换页签。
    const singleVideoGroups = groupModelOptionsByBillingUnit(["ch-a::vid-sec-1", "ch-a::vid-unknown"], config, "video", "其他");
    assert.equal(hasMultipleBillingUnits(singleVideoGroups), false);

    // 图片同时包含按条与按 Token 时允许展示切换页签。
    const mixedImageGroups = groupModelOptionsByBillingUnit(["ch-a::img-gen-1", "ch-a::img-token-1"], config, "image", "其他");
    assert.deepEqual(
        mixedImageGroups.map((group) => ({ id: group.billingId, name: group.billingName })),
        [
            { id: "generation", name: "按条" },
            { id: "token", name: "按 Token" },
        ],
    );
    assert.equal(hasMultipleBillingUnits(mixedImageGroups), true);

    // 纯文本仅按 Token 计费时不展示切换页签。
    const textGroups = groupModelOptionsByBillingUnit(["ch-a::text-1"], config, "text", "其他");
    assert.equal(hasMultipleBillingUnits(textGroups), false);
});

test("常用模型按用户隔离存储键，支持置顶收藏、取消、可用性过滤与局部拖拽重排", () => {
    assert.equal(favoriteModelsStorageKey("42"), "user:42");
    assert.equal(favoriteModelsStorageKey("  "), "anonymous");
    assert.equal(favoriteModelsStorageKey(undefined), "anonymous");

    assert.deepEqual(normalizeFavoriteModels([" a ", "", "b", "a", 123, null]), ["a", "b"]);

    // 新收藏默认置顶，再次切换则取消。
    let list = toggleFavoriteModel([], "ch-a::vid-1");
    list = toggleFavoriteModel(list, "ch-a::img-1");
    list = toggleFavoriteModel(list, "ch-a::vid-2");
    assert.deepEqual(list, ["ch-a::vid-2", "ch-a::img-1", "ch-a::vid-1"]);

    // 当前选择器仅包含视频模型时隐藏图片收藏，但不删除原存储顺序。
    const visibleVideo = filterVisibleFavoriteModels(list, ["ch-a::vid-1", "ch-a::vid-2"]);
    assert.deepEqual(visibleVideo, ["ch-a::vid-2", "ch-a::vid-1"]);

    // 局部重排可见视频模型时，不打乱中间被隐藏的图片收藏项位置。
    const reordered = reorderVisibleFavoriteModels(list, visibleVideo, "ch-a::vid-1", "ch-a::vid-2");
    assert.deepEqual(reordered, ["ch-a::vid-1", "ch-a::img-1", "ch-a::vid-2"]);

    assert.deepEqual(toggleFavoriteModel(reordered, "ch-a::img-1"), ["ch-a::vid-1", "ch-a::vid-2"]);
});

test("configFromModelConfigs 仅对开启实扣结算且定价有效的非自定义 Evolink 图片、视频与音频模型标记 actualCostSettlement", () => {
    const channels = [
        createModelChannel({ id: "ch-evo-on", name: "海外", apiFormat: "evolink", evolinkCostSettlementEnabled: true, creditsPerYuan: 10, priceMultiplier: 1.2, models: ["img-1", "vid-1", "txt-1", "aud-1", "img-custom"] }),
        createModelChannel({ id: "ch-evo-off", name: "海外关", apiFormat: "evolink", evolinkCostSettlementEnabled: false, models: ["img-2"] }),
        createModelChannel({ id: "ch-evo-zero-rate", name: "海外零汇率", apiFormat: "evolink", evolinkCostSettlementEnabled: true, creditsPerYuan: 0, priceMultiplier: 1, models: ["img-zr"] }),
        createModelChannel({ id: "ch-evo-zero-mult", name: "海外零倍率", apiFormat: "evolink", evolinkCostSettlementEnabled: true, creditsPerYuan: 10, priceMultiplier: 0, models: ["img-zm"] }),
        createModelChannel({ id: "ch-nana", name: "NANA", apiFormat: "nana", evolinkCostSettlementEnabled: true, models: ["img-3"] }),
    ];
    const base = {
        capabilities: [],
        defaultModel: false,
        enabled: true,
        sortOrder: 0,
        creditCost: "2",
        creditUnit: "generation" as const,
        thinkingEnabled: false,
        reasoningEffort: "high" as const,
        requestConcurrency: 1,
        convertImageSizeToPixels: false,
        imageSizeMappings: null,
        customBodyParameters: {},
        videoBillingConfiguration: null,
        imageBillingConfiguration: null,
        displayName: null,
        modelIcon: null,
        description: null,
        isCustomModel: false,
        customModelConfig: {},
    };
    const configs = [
        normalizeServerModelConfig({ ...base, id: "m1", channelId: "ch-evo-on", modelName: "img-1", modelType: "image", defaultModel: true }),
        normalizeServerModelConfig({ ...base, id: "m2", channelId: "ch-evo-on", modelName: "vid-1", modelType: "video", defaultModel: true }),
        normalizeServerModelConfig({ ...base, id: "m3", channelId: "ch-evo-on", modelName: "txt-1", modelType: "text", defaultModel: true }),
        normalizeServerModelConfig({ ...base, id: "m4", channelId: "ch-evo-on", modelName: "aud-1", modelType: "audio", defaultModel: true }),
        normalizeServerModelConfig({ ...base, id: "m5", channelId: "ch-evo-on", modelName: "img-custom", modelType: "image", isCustomModel: true }),
        normalizeServerModelConfig({ ...base, id: "m6", channelId: "ch-evo-off", modelName: "img-2", modelType: "image" }),
        normalizeServerModelConfig({ ...base, id: "m7", channelId: "ch-evo-zero-rate", modelName: "img-zr", modelType: "image" }),
        normalizeServerModelConfig({ ...base, id: "m8", channelId: "ch-evo-zero-mult", modelName: "img-zm", modelType: "image" }),
        normalizeServerModelConfig({ ...base, id: "m9", channelId: "ch-nana", modelName: "img-3", modelType: "image" }),
    ];

    const aiConfig = configFromModelConfigs(channels, configs);
    const flagOf = (model: string) => aiConfig.modelCosts.find((item) => item.model === model)?.actualCostSettlement;
    assert.equal(flagOf("ch-evo-on::img-1"), true);
    assert.equal(flagOf("ch-evo-on::vid-1"), true);
    assert.equal(flagOf("ch-evo-on::txt-1"), false);
    assert.equal(flagOf("ch-evo-on::aud-1"), true);
    assert.equal(flagOf("ch-evo-on::img-custom"), false);
    assert.equal(flagOf("ch-evo-off::img-2"), false);
    assert.equal(flagOf("ch-evo-zero-rate::img-zr"), false);
    assert.equal(flagOf("ch-evo-zero-mult::img-zm"), false);
    assert.equal(flagOf("ch-nana::img-3"), false);

    // 通过 setChannels 关闭渠道开关时，modelCosts[*].actualCostSettlement 必须同步失效。
    const prevConfig = useConfigStore.getState().config;
    try {
        useConfigStore.setState({ config: aiConfig });
        assert.equal(isModelActualCostSettlement(useConfigStore.getState().config, "ch-evo-on::img-1", "image"), true);
        const disabledChannels = aiConfig.channels.map((ch) =>
            ch.id === "ch-evo-on" ? { ...ch, evolinkCostSettlementEnabled: false } : ch,
        );
        useConfigStore.getState().setChannels(disabledChannels);
        const updated = useConfigStore.getState().config;
        assert.equal(updated.modelCosts.find((item) => item.model === "ch-evo-on::img-1")?.actualCostSettlement, false);
        assert.equal(isModelActualCostSettlement(updated, "ch-evo-on::img-1", "image"), false);
    } finally {
        useConfigStore.setState({ config: prevConfig });
    }
});

test("configFromServerModels 兼容混合大小写 apiFormat 并正确透传非自定义实扣标记", () => {
    const serverConfig = configFromServerModels({
        models: [
            {
                value: "ch-evo::img-ok",
                label: "图片",
                capability: "image",
                provider: "海外",
                apiFormat: "EvoLink" as "evolink",
                defaultModel: true,
                creditCost: "2",
                creditUnit: "generation",
                capabilities: [],
                videoBillingConfiguration: null,
                isCustomModel: false,
                videoGenerationConstraints: {},
                imageBillingConfiguration: null,
                icon: null,
                actualCostSettlement: true,
            },
            {
                value: "ch-evo::img-custom",
                label: "自定义图",
                capability: "image",
                provider: "海外",
                apiFormat: "EvoLink" as "evolink",
                defaultModel: false,
                creditCost: "2",
                creditUnit: "generation",
                capabilities: [],
                videoBillingConfiguration: null,
                isCustomModel: true,
                videoGenerationConstraints: {},
                imageBillingConfiguration: null,
                icon: null,
                actualCostSettlement: false,
            },
        ],
        imageModels: ["ch-evo::img-ok", "ch-evo::img-custom"],
        videoModels: [],
        textModels: [],
        audioModels: [],
    });

    assert.equal(serverConfig.channels[0]?.evolinkCostSettlementEnabled, true);
    assert.equal(isModelActualCostSettlement(serverConfig, "ch-evo::img-ok", "image"), true);
    assert.equal(isModelActualCostSettlement(serverConfig, "ch-evo::img-custom", "image"), false);
});

test("多退少补模式下价格徽章改为预扣语义且 0 积分不显示免费，未开启及文本模型保持不变", () => {
    const config = {
        channels: [
            createModelChannel({ id: "ch-evo", name: "海外", apiFormat: "evolink", evolinkCostSettlementEnabled: true, models: ["img-channel-flag", "txt-evo"] }),
            createModelChannel({ id: "ch-normal", name: "常规", apiFormat: "openai", models: ["img-normal"] }),
        ],
        modelCosts: [
            { model: "ch-evo-flag::img-single", taskType: "image" as const, credits: "2", unit: "generation" as const, actualCostSettlement: true },
            {
                model: "ch-evo-flag::img-tiered",
                taskType: "image" as const,
                credits: "2",
                unit: "generation" as const,
                resolutionPrices: { "1K": "2", "2K": "5", "4K": "10" },
                actualCostSettlement: true,
            },
            {
                model: "ch-evo-flag::img-zero",
                taskType: "image" as const,
                credits: "0",
                unit: "generation" as const,
                actualCostSettlement: true,
            },
            {
                model: "ch-evo-flag::img-token",
                taskType: "image" as const,
                credits: "1",
                unit: "token" as const,
                imageBillingConfiguration: {
                    resolutionPrices: {},
                    billingUnit: "token" as const,
                    inputCreditsPerMillion: "1",
                    outputCreditsPerMillion: "2",
                },
                actualCostSettlement: true,
            },
            {
                model: "ch-evo-flag::vid-sec",
                taskType: "video" as const,
                credits: "10",
                unit: "second" as const,
                actualCostSettlement: true,
            },
            {
                model: "ch-evo-flag::vid-token-zero",
                taskType: "video" as const,
                credits: "0",
                unit: "token" as const,
                actualCostSettlement: true,
            },
            {
                model: "ch-evo::img-explicit-false",
                taskType: "image" as const,
                credits: "2",
                unit: "generation" as const,
                actualCostSettlement: false,
            },
            { model: "ch-evo::img-no-price", taskType: "image" as const, credits: "", unit: "generation" as const },
            { model: "ch-evo::img-channel-flag", taskType: "image" as const, credits: "3", unit: "generation" as const },
            { model: "ch-evo::txt-evo", taskType: "text" as const, credits: "0", unit: "token" as const },
            { model: "ch-normal::img-normal", taskType: "image" as const, credits: "2", unit: "generation" as const },
        ],
        videoModelBillingConfigurations: [
            {
                model: "ch-evo-flag::vid-sec",
                capabilities: ["text-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "second" as const,
                    minimumDurationSeconds: 5,
                    modePrices: {
                        "text-to-video": { "720p": "8", "1080p": "12" },
                    },
                },
            },
        ],
    };

    // 兼容模型级与渠道级两种开关来源，且显式 false 不回退渠道开关、文本模型不受影响
    assert.equal(isModelActualCostSettlement(config, "ch-evo-flag::img-single", "image"), true);
    assert.equal(isModelActualCostSettlement(config, "ch-evo::img-channel-flag", "image"), true);
    assert.equal(isModelActualCostSettlement(config, "ch-evo::img-explicit-false", "image"), false);
    assert.equal(isModelActualCostSettlement(config, "ch-evo::txt-evo", "text"), false);
    assert.equal(isModelActualCostSettlement(config, "ch-normal::img-normal", "image"), false);

    const vidTokenZero = resolveModelOptionPrice(config, "ch-evo-flag::vid-token-zero", "video");
    assert.equal(vidTokenZero?.label, "按实结算");
    assert.equal(vidTokenZero?.isFree, false);
    assert.equal(vidTokenZero?.actualCostSettlement, true);
    assert.doesNotMatch(vidTokenZero?.label || "", /免费/);

    const noPrice = resolveModelOptionPrice(config, "ch-evo::img-no-price", "image");
    assert.equal(noPrice?.label, "按实结算");
    assert.equal(noPrice?.isFree, false);
    assert.equal(noPrice?.actualCostSettlement, true);

    const single = resolveModelOptionPrice(config, "ch-evo-flag::img-single", "image");
    assert.equal(single?.label, "预扣 2/次");
    assert.equal(single?.actualCostSettlement, true);
    assert.equal(single?.isFree, false);
    assert.match(single?.title || "", /提交时预扣 2 积分\/次，任务完成后按实际费用多退少补/);

    const tiered = resolveModelOptionPrice(config, "ch-evo-flag::img-tiered", "image");
    assert.equal(tiered?.label, "预扣 2~10/次");
    assert.equal(tiered?.actualCostSettlement, true);
    assert.match(tiered?.title || "", /1K: 2.*2K: 5.*4K: 10/);
    assert.match(tiered?.title || "", /多退少补/);

    const zero = resolveModelOptionPrice(config, "ch-evo-flag::img-zero", "image");
    assert.equal(zero?.label, "预扣 0/次");
    assert.equal(zero?.isFree, false);
    assert.equal(zero?.actualCostSettlement, true);
    assert.doesNotMatch(zero?.label || "", /免费/);

    const token = resolveModelOptionPrice(config, "ch-evo-flag::img-token", "image");
    assert.equal(token?.label, "入1/出2 · 1M");
    assert.equal(token?.isFree, false);
    assert.equal(token?.actualCostSettlement, true);
    assert.match(token?.title || "", /若未返回实扣费用则按 Token 结算/);

    const video = resolveModelOptionPrice(config, "ch-evo-flag::vid-sec", "video");
    assert.equal(video?.label, "预扣 8~12/秒");
    assert.equal(video?.actualCostSettlement, true);
    assert.match(video?.title || "", /提交时预扣 8~12 积分\/秒/);

    // 文本与普通模型维持原有展示
    const textBadge = resolveModelOptionPrice(config, "ch-evo::txt-evo", "text");
    assert.equal(textBadge?.label, "免费");
    assert.equal(textBadge?.actualCostSettlement, undefined);

    const normal = resolveModelOptionPrice(config, "ch-normal::img-normal", "image");
    assert.equal(normal?.label, "2/次");
    assert.equal(normal?.actualCostSettlement, undefined);
});

test("音频模型支持按秒 / 按条 / 按 Token / 按万字分组与价格徽章", () => {
    const config = {
        channels: [{ id: "ch-a", name: "渠道A", baseUrl: "", apiKey: "", apiFormat: "evolink" as const, models: ["a-gen", "a-sec", "a-tok", "a-char"] }],
        modelCosts: [
            { model: "ch-a::a-gen", taskType: "audio" as const, credits: "3", unit: "generation" as const },
            {
                model: "ch-a::a-sec",
                taskType: "audio" as const,
                credits: "0",
                unit: "second" as const,
                audioBillingConfiguration: { billingUnit: "second" as const, creditsPerSecond: "0.5" },
            },
            {
                model: "ch-a::a-tok",
                taskType: "audio" as const,
                credits: "0",
                unit: "token" as const,
                audioBillingConfiguration: { billingUnit: "token" as const, inputCreditsPerMillion: "10", outputCreditsPerMillion: "20" },
            },
            {
                model: "ch-a::a-char",
                taskType: "audio" as const,
                credits: "0",
                unit: "character" as const,
                audioBillingConfiguration: { billingUnit: "character" as const, creditsPerTenThousandCharacters: "12" },
            },
        ],
        videoModelBillingConfigurations: [],
    };
    const groups = groupModelOptionsByBillingUnit(
        ["ch-a::a-char", "ch-a::a-tok", "ch-a::a-gen", "ch-a::a-sec"],
        config,
        "audio",
        "其他",
    );
    assert.deepEqual(
        groups.map((group) => [group.billingId, group.billingName, group.models]),
        [
            ["second", "按秒", ["ch-a::a-sec"]],
            ["generation", "按条", ["ch-a::a-gen"]],
            ["token", "按 Token", ["ch-a::a-tok"]],
            ["character", "按万字", ["ch-a::a-char"]],
        ],
    );
    assert.equal(resolveModelOptionPrice(config, "ch-a::a-gen", "audio")?.label, "3/次");
    assert.equal(resolveModelOptionPrice(config, "ch-a::a-sec", "audio")?.label, "0.5/秒");
    assert.equal(resolveModelOptionPrice(config, "ch-a::a-tok", "audio")?.label, "入10/出20 · 1M");
    assert.equal(resolveModelOptionPrice(config, "ch-a::a-char", "audio")?.label, "12/万字");
});
