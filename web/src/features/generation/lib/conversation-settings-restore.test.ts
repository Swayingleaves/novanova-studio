import assert from "node:assert/strict";
import test from "node:test";

import { defaultConfig, type AiConfig } from "@/features/settings/stores/use-config-store";
import {
    resolveDefaultImageConversationSettings,
    resolveDefaultVideoConversationSettings,
    resolveImageConversationSettings,
    resolveVideoConversationSettings,
} from "./conversation-settings-restore";

function createTestConfig(): AiConfig {
    return {
        ...defaultConfig,
        imageModels: ["1::img-default", "2::img-pro"],
        videoModels: ["1::vid-default", "2::vid-pro"],
        defaultImageModel: "1::img-default",
        defaultVideoModel: "1::vid-default",
        imageModel: "2::img-pro",
        videoModel: "2::vid-pro",
        videoModelBillingConfigurations: [
            {
                model: "1::vid-default",
                capabilities: ["text-to-video", "image-to-video", "reference-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "second",
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    modePrices: {
                        "text-to-video": { "720p": 10, "1080p": 20 },
                        "image-to-video": { "720p": 12, "1080p": 24 },
                        "reference-to-video": { "720p": 15, "1080p": 30 },
                    },
                },
            },
            {
                model: "2::vid-pro",
                capabilities: ["text-to-video", "image-to-video", "reference-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "second",
                    minimumDurationSeconds: 3,
                    maximumDurationSeconds: 15,
                    modePrices: {
                        "text-to-video": { "720p": 15, "1080p": 25 },
                        "image-to-video": { "720p": 18, "1080p": 28 },
                        "reference-to-video": { "720p": 20, "1080p": 32 },
                    },
                },
            },
        ],
    };
}

test("点击历史图片任务时恢复最后一个图片生成轮次的模型、分辨率、尺寸和画质", () => {
    const config = createTestConfig();
    const restored = resolveImageConversationSettings(
        [
            {
                results: [{ id: "r1" }],
                config: { imageModel: "1::img-default", quality: "low", imageResolution: "1K", size: "1:1", count: "1" },
            },
            {
                results: [{ id: "r2" }],
                config: { model: "img-pro", quality: "high", resolution: "4K", size: "16:9", count: "2" },
            },
            {
                // 末尾纯对话轮次无生成结果，应跳过并取上一个真正生成图片的轮次
                results: [],
                config: { model: "1::img-default", size: "1:1" },
            },
        ],
        config,
    );

    assert.deepEqual(restored, {
        imageModel: "2::img-pro",
        quality: "high",
        imageResolution: "4K",
        size: "16:9",
        count: "2",
    });
});

test("新建图片对话时恢复系统默认模型和默认图片参数", () => {
    const config = createTestConfig();
    assert.deepEqual(resolveDefaultImageConversationSettings(config), {
        imageModel: "1::img-default",
        quality: "medium",
        imageResolution: "2K",
        size: "1:1",
        count: "1",
    });
});

test("点击历史视频任务时恢复最后一个视频生成轮次的模型、模式、分辨率、尺寸、时长和音频", () => {
    const config = createTestConfig();
    const restored = resolveVideoConversationSettings(
        [
            {
                result: { id: "v1" },
                config: { videoModel: "1::vid-default", videoGenerationMode: "text-to-video", vquality: "720p", size: "16:9", videoSeconds: "5" },
            },
            {
                result: { id: "v2" },
                config: {
                    model: "vid-pro",
                    videoGenerationMode: "image-to-video",
                    resolution: "1080p",
                    size: "9:16",
                    seconds: "8",
                    videoWatermark: "true",
                    generateAudio: false,
                },
            },
            {
                // 末尾纯对话轮次无视频结果，应取上一个视频生成轮次
                config: { videoModel: "1::vid-default", vquality: "720p" },
            },
        ],
        config,
    );

    assert.deepEqual(restored, {
        videoModel: "2::vid-pro",
        videoGenerationMode: "image-to-video",
        vquality: "1080p",
        size: "9:16",
        videoSeconds: "8",
        videoWatermark: "true",
        videoAudio: "false",
    });
});

test("历史任务所用模型已下线时回退系统默认模型，新建视频对话恢复系统默认配置", () => {
    const config = createTestConfig();
    const restoredWithRemovedModel = resolveVideoConversationSettings(
        [
            {
                result: { id: "v1" },
                config: { videoModel: "9::removed-model", videoGenerationMode: "text-to-video", vquality: "1080p", size: "16:9", videoSeconds: "3" },
            },
        ],
        config,
    );

    // 模型回退到系统默认 1::vid-default，且时长按默认模型下限 4s 自动校准
    assert.deepEqual(restoredWithRemovedModel, {
        videoModel: "1::vid-default",
        videoGenerationMode: "text-to-video",
        vquality: "1080p",
        size: "16:9",
        videoSeconds: "4",
        videoWatermark: "false",
        videoAudio: "true",
    });

    assert.deepEqual(resolveDefaultVideoConversationSettings(config), {
        videoModel: "1::vid-default",
        videoGenerationMode: "text-to-video",
        vquality: "720p",
        size: "16:9",
        videoSeconds: "5",
        videoWatermark: "false",
        videoAudio: "true",
    });
});

test("图片模型仅配置部分清晰度价格时，新建与恢复会话自动校准为支持的清晰度", () => {
    const config: AiConfig = {
        ...createTestConfig(),
        modelCosts: [
            {
                model: "1::img-default",
                taskType: "image",
                credits: "1",
                unit: "generation",
                resolutionPrices: { "1K": "1", "4K": "3" },
            },
        ],
    };

    assert.equal(resolveDefaultImageConversationSettings(config).imageResolution, "1K");

    const restored = resolveImageConversationSettings(
        [
            {
                results: [{ id: "r1" }],
                config: { imageModel: "1::img-default", quality: "medium", imageResolution: "2K", size: "1:1", count: "1" },
            },
        ],
        config,
    );
    assert.equal(restored.imageResolution, "1K");
});

test("末尾存在空配置澄清轮次时跳过空对象并恢复上一个有效生成轮次参数", () => {
    const config = createTestConfig();
    const restoredImage = resolveImageConversationSettings(
        [
            {
                results: [{ id: "r1" }],
                config: { imageModel: "2::img-pro", quality: "high", imageResolution: "4K", size: "3:4", count: "1" },
            },
            {
                results: [{ id: "r-empty" }],
                config: {},
            },
            {
                results: [],
                config: {},
            },
        ],
        config,
    );
    assert.deepEqual(restoredImage, {
        imageModel: "2::img-pro",
        quality: "high",
        imageResolution: "4K",
        size: "3:4",
        count: "1",
    });

    const restoredVideo = resolveVideoConversationSettings(
        [
            {
                result: { id: "v1" },
                config: {
                    videoModel: "2::vid-pro",
                    videoGenerationMode: "reference-to-video",
                    vquality: "1080p",
                    size: "9:16",
                    videoSeconds: "8",
                },
            },
            {
                result: { id: "v-empty" },
                config: {},
            },
            {
                config: {},
            },
        ],
        config,
    );
    assert.deepEqual(restoredVideo, {
        videoModel: "2::vid-pro",
        videoGenerationMode: "reference-to-video",
        vquality: "1080p",
        size: "9:16",
        videoSeconds: "8",
        videoWatermark: "false",
        videoAudio: "true",
    });
});

test("视频恢复支持 video-upscale 模式、后端 watermark 字段与大写分辨率归一化", () => {
    const base = createTestConfig();
    const config: AiConfig = {
        ...base,
        videoModelBillingConfigurations: [
            base.videoModelBillingConfigurations[0],
            {
                ...base.videoModelBillingConfigurations[1],
                capabilities: ["text-to-video", "image-to-video", "reference-to-video", "video-upscale"],
                videoBillingConfiguration: {
                    ...base.videoModelBillingConfigurations[1].videoBillingConfiguration!,
                    modePrices: {
                        ...base.videoModelBillingConfigurations[1].videoBillingConfiguration!.modePrices,
                        "video-upscale": { "1080p": 12 },
                    },
                },
            },
        ],
    };
    const restored = resolveVideoConversationSettings(
        [
            {
                result: { id: "v1" },
                config: {
                    model: "2::vid-pro",
                    videoGenerationMode: "video-upscale",
                    resolution: "1080P",
                    size: "9:16",
                    seconds: "6",
                    watermark: true,
                },
            },
        ],
        config,
    );

    assert.deepEqual(restored, {
        videoModel: "2::vid-pro",
        videoGenerationMode: "video-upscale",
        vquality: "1080p",
        size: "9:16",
        videoSeconds: "6",
        videoWatermark: "true",
        videoAudio: "true",
    });
});

test("点击历史图片任务时恢复 midjourney 参数快照", () => {
    const config = createTestConfig();
    const restored = resolveImageConversationSettings(
        [
            {
                results: [{ id: "mj-1" }],
                config: {
                    imageModel: "2::img-pro",
                    size: "16:9",
                    midjourney: { speed: "draft", stylize: 300, raw: true },
                },
            },
        ],
        config,
    );

    assert.deepEqual(restored.midjourney, { speed: "draft", stylize: 300, raw: true });
});
