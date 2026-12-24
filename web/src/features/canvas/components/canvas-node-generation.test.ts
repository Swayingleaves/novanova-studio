import assert from "node:assert/strict";
import test from "node:test";

import { createAssetCardNode, createAudioNode, createImageNode, createTextNode, createVideoNode } from "../constants.ts";
import type { Asset } from "../../assets/stores/use-asset-store.ts";
import { createCanvasConnection } from "../domain/canvas-page-node.ts";
import { buildNodeGenerationContext, hasNodeGenerationInputs, resolveNodeGenerationPrompt } from "./canvas-node-generation.ts";

test("节点没有自身输入时使用上游文本作为最终提示词", () => {
    const source = createTextNode({ id: "text-source", position: { x: 0, y: 0 }, text: "夜晚的古镇街道" });
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-1", source.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [source, target], connections, ""), "夜晚的古镇街道");
    assert.equal(hasNodeGenerationInputs(target.id, [source, target], connections), true);
});

test("视频节点设置 ignoreUpstreamText 时不拼接上游分镜规划文本但保留资产图片引用", () => {
    const planText = createTextNode({ id: "text-plan", position: { x: 0, y: 0 }, text: "整场分镜规划表：包含镜1、镜2、镜3" });
    const assetImg = createImageNode({ id: "img-asset", position: { x: 0, y: 300 } });
    assetImg.content.source = "https://example.com/character.png";
    const video = createVideoNode({ id: "video-shot", position: { x: 600, y: 0 } });
    video.generation.ignoreUpstreamText = true;
    const connections = [
        createCanvasConnection("c-img", assetImg.id, video.id),
        createCanvasConnection("c-plan", planText.id, video.id),
    ];

    const context = buildNodeGenerationContext(video.id, [assetImg, planText, video], connections, "镜1最终视频提示词 @图片1");
    assert.equal(context.prompt, "镜1最终视频提示词 @图片1");
    assert.equal(context.referenceImages.length, 1);
    assert.equal(context.referenceImages[0]?.dataUrl, "https://example.com/character.png");
});

test("节点自身输入与上游文本同时保留且不重复上游内容", () => {
    const source = createTextNode({ id: "text-source", position: { x: 0, y: 0 }, text: "夜晚的古镇街道" });
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-1", source.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [source, target], connections, "补充雨景"), "补充雨景\n\n夜晚的古镇街道");
    assert.equal(resolveNodeGenerationPrompt(target.id, [source, target], connections, "夜晚的古镇街道"), "夜晚的古镇街道");
});

test("当前节点有文字时仍明确标注上游图片引用", () => {
    const image = createImageNode({ id: "image-source", position: { x: 0, y: 0 } });
    image.content.source = "data:image/png;base64,reference";
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-image", image.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [image, target], connections, "补充三视图", true), "补充三视图\n\n请根据图片1生成");
});

test("多个上游文本逐条去重并保持原有顺序", () => {
    const firstSource = createTextNode({ id: "text-source-1", position: { x: 0, y: 0 }, text: "夜晚的古镇街道" });
    const secondSource = createTextNode({ id: "text-source-2", position: { x: 0, y: 300 }, text: "细雨中的石板路" });
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-1", firstSource.id, target.id), createCanvasConnection("connection-2", secondSource.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [firstSource, secondSource, target], connections, "补充雨景\n\n夜晚的古镇街道"), "补充雨景\n\n夜晚的古镇街道\n\n细雨中的石板路");
});

test("上游图片和视频仍保留在生成上下文引用中", () => {
    const image = createImageNode({ id: "image-source", position: { x: 0, y: 0 } });
    image.content.source = "data:image/png;base64,reference";
    const video = createVideoNode({ id: "video-source", position: { x: 0, y: 500 } });
    video.content.source = "https://example.com/reference.mp4";
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-image", image.id, target.id), createCanvasConnection("connection-video", video.id, target.id)];

    const context = buildNodeGenerationContext(target.id, [image, video, target], connections, "场景设定");

    assert.equal(context.prompt, "场景设定");
    assert.equal(context.referenceImages.length, 1);
    assert.equal(context.referenceVideos.length, 1);
    assert.equal(hasNodeGenerationInputs(target.id, [image, video, target], connections), true);
});

test("视频生成只读取直接连接的裁剪音频节点", () => {
    const originalAudio = createAudioNode({ id: "audio-original", position: { x: 0, y: 0 } });
    originalAudio.content.source = "https://example.com/original.mp3";
    originalAudio.content.storageKey = "audio:original";
    originalAudio.content.durationMilliseconds = 11000;
    const clippedAudio = createAudioNode({ id: "audio-clipped", position: { x: 300, y: 0 } });
    clippedAudio.content = { ...originalAudio.content, source: "https://example.com/original.mp3", trimStartMilliseconds: 5000, trimEndMilliseconds: 11000 };
    const target = createVideoNode({ id: "video-target", position: { x: 600, y: 0 } });
    const connections = [createCanvasConnection("audio-chain", originalAudio.id, clippedAudio.id), createCanvasConnection("audio-target", clippedAudio.id, target.id)];

    const context = buildNodeGenerationContext(target.id, [originalAudio, clippedAudio, target], connections, "跟随音频生成视频");

    assert.deepEqual(
        context.referenceAudios.map((audio) => ({ id: audio.id, trimStartMs: audio.trimStartMs, trimEndMs: audio.trimEndMs })),
        [{ id: clippedAudio.id, trimStartMs: 5000, trimEndMs: 11000 }],
    );
});

test("上游图片只作为引用，不继承图片节点历史提示词", () => {
    const image = createImageNode({ id: "image-source", position: { x: 0, y: 0 } });
    image.content.source = "data:image/png;base64,reference";
    image.generation.prompt = "角色站立，全身设定";
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-image", image.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [image, target], connections, ""), "");
    assert.equal(resolveNodeGenerationPrompt(target.id, [image, target], connections, "", true), "请根据图片1生成");
});

test("上游设定图节点不会把技能系统提示词传给下游", () => {
    const image = createImageNode({ id: "image-source", position: { x: 0, y: 0 } });
    image.content.source = "data:image/png;base64,reference";
    image.generation.settingGraph = {
        id: 1,
        name: "角色设定图",
        targetType: "canvasSettingGraph",
        systemPrompt: "你是角色设定图技能，请严格按规则工作。",
    };
    image.generation.prompt = `${image.generation.settingGraph.systemPrompt}\n\n末世废土世界，幸存者杨光走在空无一人的大街上。`;
    const target = createImageNode({ id: "image-target", position: { x: 800, y: 0 } });
    const connections = [createCanvasConnection("connection-image", image.id, target.id)];

    assert.equal(resolveNodeGenerationPrompt(target.id, [image, target], connections, ""), "");
    assert.equal(resolveNodeGenerationPrompt(target.id, [image, target], connections, "", true), "请根据图片1生成");
});

test("没有上游资源时不允许依赖空提示词生成", () => {
    const target = createImageNode({ id: "image-target", position: { x: 0, y: 0 } });

    assert.equal(resolveNodeGenerationPrompt(target.id, [target], [], ""), "");
    assert.equal(hasNodeGenerationInputs(target.id, [target], []), false);
});

test("人物设定卡接入图片节点时同时传入正面图、四视图、结构化文本和编号语义", () => {
    const characterCard = createAssetCardNode({
        id: "card-linmo",
        title: "林默",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "asset-linmo",
            library: "character",
            tags: ["主角"],
            cover: { source: "https://example.com/linmo-portrait.png" },
            characterProfile: {
                ageStagesEnabled: true,
                selected: undefined,
                stages: {
                    default: {
                        portrait: { dataUrl: "https://example.com/linmo-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        fourViewSheet: { dataUrl: "https://example.com/linmo-4view.png", width: 1024, height: 1024, bytes: 200, mimeType: "image/png" },
                        gender: "male",
                        age: "24岁",
                        height: "180cm",
                        personality: "冷静敏锐",
                        note: "黑色长风衣",
                        voice: { url: "https://example.com/linmo-voice.mp3", mimeType: "audio/mpeg", bytes: 300 },
                    },
                    youth: {
                        portrait: { dataUrl: "https://example.com/linmo-youth.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        age: "14岁",
                        personality: "倔强",
                    },
                },
            } as unknown as NonNullable<Parameters<typeof createAssetCardNode>[0]["assetCard"]>["characterProfile"],
        },
    });
    const sceneCard = createAssetCardNode({
        id: "card-alley",
        title: "雨夜古巷",
        position: { x: 0, y: 400 },
        assetCard: {
            assetId: "asset-alley",
            library: "scene",
            tags: [],
            note: "青石板路与红灯笼",
            cover: { source: "https://example.com/alley.png" },
        },
    });
    const target = createImageNode({ id: "image-target", position: { x: 600, y: 0 } });
    const connections = [
        createCanvasConnection("c1", characterCard.id, target.id),
        createCanvasConnection("c2", sceneCard.id, target.id),
    ];

    const context = buildNodeGenerationContext(target.id, [characterCard, sceneCard, target], connections, "站在巷口回望");

    assert.deepEqual(
        context.referenceImages.map((img) => img.dataUrl),
        ["https://example.com/linmo-portrait.png", "https://example.com/linmo-4view.png", "https://example.com/alley.png"],
    );
    assert.equal(context.referenceAudios.length, 0);
    assert.ok(context.prompt.includes("站在巷口回望"));
    assert.ok(context.prompt.includes("参考素材对应：图片1为人物「林默」正面图、图片2为人物「林默」四视图、图片3为场景「雨夜古巷」参考图"));
    assert.ok(context.prompt.includes("【人物设定卡：林默（默认）】性别：男；年龄：24岁；身高：180cm；性格：冷静敏锐；外貌说明：黑色长风衣；标签：主角"));
    assert.ok(context.prompt.includes("【场景设定卡：雨夜古巷】青石板路与红灯笼"));
});

test("人物设定卡切换年龄阶段与关闭子素材开关后按选择输出，且优先读取我的资产实时修改", () => {
    const characterCard = createAssetCardNode({
        id: "card-linmo",
        title: "林默",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "asset-linmo",
            library: "character",
            tags: [],
            selectedStage: "youth",
            referenceSelection: { fourViewSheet: false },
            cover: { source: "https://example.com/stale-portrait.png" },
            characterProfile: {
                ageStagesEnabled: true,
                stages: {
                    default: { portrait: { dataUrl: "https://example.com/stale-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" }, age: "24岁" },
                    youth: { portrait: { dataUrl: "https://example.com/stale-youth.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" }, age: "14岁" },
                },
            },
        },
    });
    const liveAssets: Asset[] = [
        {
            id: "asset-linmo",
            kind: "image",
            library: "character",
            title: "林默（新版）",
            coverUrl: "https://example.com/live-portrait.png",
            tags: ["少年线"],
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-02T00:00:00Z",
            data: { dataUrl: "https://example.com/live-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
            characterProfile: {
                ageStagesEnabled: true,
                stages: {
                    default: { portrait: { dataUrl: "https://example.com/live-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" }, age: "25岁" },
                    youth: {
                        portrait: { dataUrl: "https://example.com/live-youth.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        fourViewSheet: { dataUrl: "https://example.com/live-youth-4view.png", width: 1024, height: 1024, bytes: 200, mimeType: "image/png" },
                        age: "15岁",
                        personality: "热忱坦率",
                    },
                },
            },
        },
    ];
    const target = createImageNode({ id: "image-target", position: { x: 600, y: 0 } });
    const connections = [createCanvasConnection("c1", characterCard.id, target.id)];

    const context = buildNodeGenerationContext(target.id, [characterCard, target], connections, "校园操场奔跑", { assets: liveAssets });

    assert.deepEqual(context.referenceImages.map((img) => img.dataUrl), ["https://example.com/live-youth.png"]);
    assert.ok(context.prompt.includes("【人物设定卡：林默（新版）（少年）】年龄：15岁；性格：热忱坦率；标签：少年线"));
});

test("人物设定卡连接视频节点时按视频模式过滤四视图并在全能参考启用音频输入时携带音色", () => {
    const characterCard = createAssetCardNode({
        id: "card-linmo",
        title: "林默",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "asset-linmo",
            library: "character",
            tags: [],
            cover: { source: "https://example.com/linmo-portrait.png" },
            characterProfile: {
                stages: {
                    default: {
                        portrait: { dataUrl: "https://example.com/linmo-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        fourViewSheet: { dataUrl: "https://example.com/linmo-4view.png", width: 1024, height: 1024, bytes: 200, mimeType: "image/png" },
                        voice: { url: "https://example.com/linmo-voice.mp3", mimeType: "audio/mpeg", bytes: 300, fileName: "linmo.mp3" },
                    },
                },
            },
        },
    });
    const i2vVideo = createVideoNode({ id: "video-i2v", position: { x: 600, y: 0 } });
    i2vVideo.generation.videoGenerationMode = "image-to-video";
    const refVideo = createVideoNode({ id: "video-ref", position: { x: 600, y: 400 } });
    refVideo.generation.videoGenerationMode = "reference-to-video";

    const i2vContext = buildNodeGenerationContext(
        i2vVideo.id,
        [characterCard, i2vVideo],
        [createCanvasConnection("c1", characterCard.id, i2vVideo.id)],
        "林默缓缓转身",
        { supportsAudioInput: true },
    );
    assert.deepEqual(i2vContext.referenceImages.map((img) => img.dataUrl), ["https://example.com/linmo-portrait.png"]);
    assert.equal(i2vContext.referenceAudios.length, 0);

    const refContextWithAudio = buildNodeGenerationContext(
        refVideo.id,
        [characterCard, refVideo],
        [createCanvasConnection("c2", characterCard.id, refVideo.id)],
        "林默开口说话",
        { supportsAudioInput: true },
    );
    assert.deepEqual(refContextWithAudio.referenceImages.map((img) => img.dataUrl), ["https://example.com/linmo-portrait.png", "https://example.com/linmo-4view.png"]);
    assert.deepEqual(refContextWithAudio.referenceAudios.map((audio) => audio.url), ["https://example.com/linmo-voice.mp3"]);
    assert.ok(refContextWithAudio.prompt.includes("音频1为人物「林默」角色音色"));

    const refContextWithoutAudio = buildNodeGenerationContext(
        refVideo.id,
        [characterCard, refVideo],
        [createCanvasConnection("c2", characterCard.id, refVideo.id)],
        "林默开口说话",
        { supportsAudioInput: false },
    );
    assert.equal(refContextWithoutAudio.referenceAudios.length, 0);
});

test("物品设定卡连入生图节点输出主图、三视图与结构化属性，图生视频过滤三视图", () => {
    const itemCard = createAssetCardNode({
        id: "card-item",
        title: "星纹古剑",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "asset-item",
            library: "item",
            tags: ["信物"],
            itemProfile: {
                mainImage: { dataUrl: "https://example.com/sword-main.png", width: 800, height: 800, bytes: 100, mimeType: "image/png" },
                threeViewSheet: { dataUrl: "https://example.com/sword-3view.png", width: 1200, height: 800, bytes: 200, mimeType: "image/png" },
                category: "武器",
                material: "哑光玄铁",
                dimensions: "约 110cm",
                note: "剑格刻星纹",
            },
        },
    });
    const imageTarget = createImageNode({ id: "img-item", position: { x: 400, y: 0 } });
    const i2vTarget = createVideoNode({ id: "vid-item-i2v", position: { x: 400, y: 300 } });
    i2vTarget.generation.videoGenerationMode = "image-to-video";

    const imageCtx = buildNodeGenerationContext(
        imageTarget.id,
        [itemCard, imageTarget],
        [createCanvasConnection("c1", itemCard.id, imageTarget.id)],
        "放在石台上特写",
    );
    assert.deepEqual(imageCtx.referenceImages.map((img) => img.dataUrl), [
        "https://example.com/sword-main.png",
        "https://example.com/sword-3view.png",
    ]);
    assert.ok(imageCtx.prompt.includes("参考素材对应：图片1为物品「星纹古剑」主图、图片2为物品「星纹古剑」三视图"));
    assert.ok(imageCtx.prompt.includes("【物品设定卡：星纹古剑】类别：武器；材质质感：哑光玄铁；尺寸与参考比例：约 110cm；外观与使用说明：剑格刻星纹；标签：信物"));

    const i2vCtx = buildNodeGenerationContext(
        i2vTarget.id,
        [itemCard, i2vTarget],
        [createCanvasConnection("c2", itemCard.id, i2vTarget.id)],
        "剑身微微发光",
    );
    assert.deepEqual(i2vCtx.referenceImages.map((img) => img.dataUrl), ["https://example.com/sword-main.png"]);
});

test("场景设定卡支持昼夜切换和多视角输出，图生视频自动只保留单张主视角", () => {
    const sceneCard = createAssetCardNode({
        id: "card-scene",
        title: "古镇客栈",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "asset-scene",
            library: "scene",
            tags: [],
            selectedSceneStage: "night",
            sceneProfile: {
                timeStagesEnabled: true,
                stages: {
                    default: {
                        panorama: { dataUrl: "https://example.com/inn-day.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        spaceType: "indoor",
                        lighting: "自然日光",
                    },
                    night: {
                        panorama: { dataUrl: "https://example.com/inn-night-pano.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        frontView: { dataUrl: "https://example.com/inn-night-front.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        sideView: { dataUrl: "https://example.com/inn-night-side.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        topView: { dataUrl: "https://example.com/inn-night-top.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        spaceType: "indoor",
                        weather: "细雨",
                        lighting: "暖黄烛火",
                        note: "木梯靠西墙，中央摆放八仙桌",
                    },
                },
            },
        },
    });
    const imageTarget = createImageNode({ id: "img-scene", position: { x: 400, y: 0 } });
    const i2vTarget = createVideoNode({ id: "vid-scene-i2v", position: { x: 400, y: 300 } });
    i2vTarget.generation.videoGenerationMode = "image-to-video";

    const imageCtx = buildNodeGenerationContext(
        imageTarget.id,
        [sceneCard, imageTarget],
        [createCanvasConnection("c1", sceneCard.id, imageTarget.id)],
        "空镜推进",
    );
    assert.deepEqual(imageCtx.referenceImages.map((img) => img.dataUrl), [
        "https://example.com/inn-night-pano.png",
        "https://example.com/inn-night-front.png",
        "https://example.com/inn-night-side.png",
        "https://example.com/inn-night-top.png",
    ]);
    assert.ok(imageCtx.prompt.includes("图片1为场景「古镇客栈」全景主图、图片2为场景「古镇客栈」正视角、图片3为场景「古镇客栈」侧视角、图片4为场景「古镇客栈」俯视角"));
    assert.ok(imageCtx.prompt.includes("【场景设定卡：古镇客栈（夜景）】空间类型：室内；天气：细雨；光线色调：暖黄烛火；陈设与环境说明：木梯靠西墙，中央摆放八仙桌"));

    const i2vCtx = buildNodeGenerationContext(
        i2vTarget.id,
        [sceneCard, i2vTarget],
        [createCanvasConnection("c2", sceneCard.id, i2vTarget.id)],
        "镜头缓慢扫过二楼木梯",
    );
    assert.deepEqual(i2vCtx.referenceImages.map((img) => img.dataUrl), ["https://example.com/inn-night-pano.png"]);
});
