import assert from "node:assert/strict";
import test from "node:test";

import { createAssetCardNode, createImageNode, createTextNode, createVideoCompositionNode, createVideoNode } from "../constants.ts";
import { buildCanvasResourceReferences, buildNodeMentionReferences, buildNodeGenerationReferences, buildPendingMediaReferences } from "./canvas-resource-references.ts";

test("视频节点可从持久化生成配置恢复参考图", () => {
    const video = createVideoNode({ id: "video-1", position: { x: 0, y: 0 } });
    video.generation.references = ["https://example.com/reference.png"];
    video.generation.referenceObjectStorages = [
        {
            provider: "aliyunOss",
            url: "https://example.com/reference.png",
            key: "canvas/reference.png",
            bucket: "canvas",
            region: "cn-hangzhou",
            bytes: 128,
            mimeType: "image/png",
            uploadedAt: "2026-08-10T00:00:00.000Z",
        },
    ];

    const references = buildNodeGenerationReferences(video);

    assert.deepEqual(
        references.map((reference) => ({ kind: reference.kind, label: reference.label, previewUrl: reference.previewUrl })),
        [{ kind: "image", label: "参考图1", previewUrl: "https://example.com/reference.png" }],
    );
});

test("视频节点可直接使用批量任务保存的公开参考图地址", () => {
    const video = createVideoNode({ id: "video-1", position: { x: 0, y: 0 } });
    video.generation.references = ["https://example.com/batch-reference.png"];

    const references = buildNodeGenerationReferences(video);

    assert.deepEqual(
        references.map((reference) => ({ kind: reference.kind, label: reference.label, previewUrl: reference.previewUrl })),
        [{ kind: "image", label: "参考图1", previewUrl: "https://example.com/batch-reference.png" }],
    );
});

test("视频节点可恢复独立保存的参考视频", () => {
    const video = createVideoNode({ id: "video-1", position: { x: 0, y: 0 } });
    video.generation.videoReferences = ["video:reference-1"];
    video.generation.videoReferenceObjectStorages = [
        {
            provider: "aliyunOss",
            url: "https://example.com/reference.mp4",
            key: "reference-1",
            bucket: "canvas",
            region: "cn-hangzhou",
            bytes: 256,
            mimeType: "video/mp4",
            uploadedAt: "2026-08-10T00:00:00.000Z",
        },
    ];

    const references = buildNodeGenerationReferences(video);

    assert.deepEqual(
        references.map((reference) => ({ kind: reference.kind, label: reference.label, previewUrl: reference.previewUrl })),
        [{ kind: "video", label: "参考视频1", previewUrl: "https://example.com/reference.mp4" }],
    );
});

test("视频节点可同时恢复独立保存的图片和视频参考", () => {
    const video = createVideoNode({ id: "video-1", position: { x: 0, y: 0 } });
    video.generation.references = ["https://example.com/reference.png"];
    video.generation.videoReferences = ["https://example.com/reference.mp4"];

    const references = buildNodeGenerationReferences(video);

    assert.deepEqual(
        references.map((reference) => ({ kind: reference.kind, label: reference.label, previewUrl: reference.previewUrl })),
        [
            { kind: "image", label: "参考图1", previewUrl: "https://example.com/reference.png" },
            { kind: "video", label: "参考视频1", previewUrl: "https://example.com/reference.mp4" },
        ],
    );
});

test("历史混合参考字段可按媒体类型恢复", () => {
    const video = createVideoNode({ id: "video-1", position: { x: 0, y: 0 } });
    video.generation.references = ["https://example.com/legacy.mp4", "https://example.com/legacy.png"];

    const references = buildNodeGenerationReferences(video);

    assert.deepEqual(
        references.map((reference) => reference.kind),
        ["video", "image"],
    );
});

test("合成视频结果节点展示全部输入视频作为参考内容", () => {
    const composition = createVideoCompositionNode({ id: "composition-1", position: { x: 0, y: 0 } });
    const videos = Array.from({ length: 4 }, (_, index) => {
        const video = createVideoNode({ id: `video-${index + 1}`, position: { x: index * 100, y: 0 } });
        video.content.source = `https://example.com/video-${index + 1}.mp4`;
        return video;
    });
    composition.composition.inputVideoNodeIds = videos.map((video) => video.id);
    const result = createVideoNode({ id: "result-1", position: { x: 500, y: 0 } });
    result.content.source = "https://example.com/combined.mp4";
    const connections = [
        { id: "composition-result", source: { nodeId: composition.id }, target: { nodeId: result.id } },
        ...videos.map((video, index) => ({ id: `video-composition-${index + 1}`, source: { nodeId: video.id }, target: { nodeId: composition.id } })),
    ];

    const references = buildNodeMentionReferences(result, [composition, ...videos, result], connections);

    assert.deepEqual(
        references.map((reference) => ({ id: reference.nodeId, kind: reference.kind, label: reference.label })),
        videos.map((video, index) => ({ id: video.id, kind: "video", label: `视频${index + 1}` })),
    );
});

test("@引用候选包含当前画布有效资产且已引用项按连线顺序排列", () => {
    const imageA = createImageNode({ id: "image-a", position: { x: 0, y: 0 } });
    imageA.content.source = "https://example.com/a.png";
    const imageB = createImageNode({ id: "image-b", position: { x: 100, y: 0 } });
    imageB.content.source = "https://example.com/b.png";
    const text = createTextNode({ id: "text-1", position: { x: 200, y: 0 }, text: "街道上的人物" });
    const target = createVideoNode({ id: "target", position: { x: 300, y: 0 } });
    const connections = [
        { id: "b-target", source: { nodeId: imageB.id }, target: { nodeId: target.id } },
        { id: "a-target", source: { nodeId: imageA.id }, target: { nodeId: target.id } },
    ];

    const references = buildCanvasResourceReferences([imageA, imageB, text, target], connections, target.id);

    assert.deepEqual(references.map((reference) => ({ nodeId: reference.nodeId, active: reference.active })), [
        { nodeId: imageB.id, active: true },
        { nodeId: imageA.id, active: true },
        { nodeId: text.id, active: false },
    ]);
});

test("设定卡节点接入目标生成节点时可提供图片或文本参考", () => {
    const characterCard = createAssetCardNode({
        id: "card-char",
        title: "林夕",
        position: { x: 0, y: 0 },
        assetCard: { assetId: "a1", library: "character", tags: [], cover: { source: "https://example.com/linxi.png" } },
    });
    const sceneCard = createAssetCardNode({
        id: "card-scene",
        title: "雨夜古巷",
        position: { x: 100, y: 0 },
        assetCard: { assetId: "a2", library: "scene", tags: [], note: "青石板路与红灯笼" },
    });
    const target = createImageNode({ id: "target-img", position: { x: 300, y: 0 } });
    const connections = [
        { id: "char-target", source: { nodeId: characterCard.id }, target: { nodeId: target.id } },
        { id: "scene-target", source: { nodeId: sceneCard.id }, target: { nodeId: target.id } },
    ];

    const references = buildNodeMentionReferences(target, [characterCard, sceneCard, target], connections);

    assert.deepEqual(
        references.map((reference) => ({ nodeId: reference.nodeId, kind: reference.kind, previewUrl: reference.previewUrl, text: reference.text })),
        [
            { nodeId: characterCard.id, kind: "image", previewUrl: "https://example.com/linxi.png", text: undefined },
            { nodeId: sceneCard.id, kind: "text", previewUrl: undefined, text: "青石板路与红灯笼" },
        ],
    );
});

test("人物设定卡接入生图与全能参考视频节点时展开四视图和角色音色引用", () => {
    const characterCard = createAssetCardNode({
        id: "card-char",
        title: "林夕",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "a1",
            library: "character",
            tags: [],
            cover: { source: "https://example.com/linxi-portrait.png" },
            characterProfile: {
                stages: {
                    default: {
                        portrait: { dataUrl: "https://example.com/linxi-portrait.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        fourViewSheet: { dataUrl: "https://example.com/linxi-4view.png", width: 1024, height: 1024, bytes: 200, mimeType: "image/png" },
                        voice: { url: "https://example.com/linxi-voice.mp3", mimeType: "audio/mpeg", bytes: 300 },
                    },
                },
            },
        },
    });
    const imageTarget = createImageNode({ id: "target-img", position: { x: 300, y: 0 } });
    const videoTarget = createVideoNode({ id: "target-vid", position: { x: 300, y: 200 } });
    videoTarget.generation.videoGenerationMode = "reference-to-video";

    const imageReferences = buildNodeMentionReferences(imageTarget, [characterCard, imageTarget], [{ id: "c1", source: { nodeId: characterCard.id }, target: { nodeId: imageTarget.id } }]);
    assert.deepEqual(
        imageReferences.map((item) => ({ nodeId: item.nodeId, kind: item.kind, label: item.label, previewUrl: item.previewUrl })),
        [
            { nodeId: characterCard.id, kind: "image", label: "图片1", previewUrl: "https://example.com/linxi-portrait.png" },
            { nodeId: characterCard.id, kind: "image", label: "图片2", previewUrl: "https://example.com/linxi-4view.png" },
        ],
    );

    const videoReferences = buildNodeMentionReferences(
        videoTarget,
        [characterCard, videoTarget],
        [{ id: "c2", source: { nodeId: characterCard.id }, target: { nodeId: videoTarget.id } }],
        { supportsAudioInput: true },
    );
    assert.deepEqual(
        videoReferences.map((item) => ({ nodeId: item.nodeId, kind: item.kind, label: item.label, previewUrl: item.previewUrl })),
        [
            { nodeId: characterCard.id, kind: "image", label: "图片1", previewUrl: "https://example.com/linxi-portrait.png" },
            { nodeId: characterCard.id, kind: "image", label: "图片2", previewUrl: "https://example.com/linxi-4view.png" },
            { nodeId: characterCard.id, kind: "audio", label: "音频1", previewUrl: "https://example.com/linxi-voice.mp3" },
        ],
    );
});

test("物品与场景设定卡接入图片节点时正确展开三视图和多视角引用", () => {
    const itemCard = createAssetCardNode({
        id: "card-item",
        title: "怀表",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "i1",
            library: "item",
            tags: [],
            itemProfile: {
                mainImage: { dataUrl: "https://example.com/watch-main.png", width: 800, height: 800, bytes: 100, mimeType: "image/png" },
                threeViewSheet: { dataUrl: "https://example.com/watch-3view.png", width: 1200, height: 800, bytes: 200, mimeType: "image/png" },
            },
        },
    });
    const sceneCard = createAssetCardNode({
        id: "card-scene",
        title: "火车站台",
        position: { x: 100, y: 0 },
        assetCard: {
            assetId: "s1",
            library: "scene",
            tags: [],
            sceneProfile: {
                stages: {
                    default: {
                        panorama: { dataUrl: "https://example.com/station-pano.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                        frontView: { dataUrl: "https://example.com/station-front.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                    },
                },
            },
        },
    });
    const target = createImageNode({ id: "target-img", position: { x: 400, y: 0 } });
    const references = buildNodeMentionReferences(target, [itemCard, sceneCard, target], [
        { id: "c1", source: { nodeId: itemCard.id }, target: { nodeId: target.id } },
        { id: "c2", source: { nodeId: sceneCard.id }, target: { nodeId: target.id } },
    ]);

    assert.deepEqual(
        references.map((item) => ({ nodeId: item.nodeId, kind: item.kind, label: item.label, previewUrl: item.previewUrl })),
        [
            { nodeId: itemCard.id, kind: "image", label: "图片1", previewUrl: "https://example.com/watch-main.png" },
            { nodeId: itemCard.id, kind: "image", label: "图片2", previewUrl: "https://example.com/watch-3view.png" },
            { nodeId: sceneCard.id, kind: "image", label: "图片3", previewUrl: "https://example.com/station-pano.png" },
            { nodeId: sceneCard.id, kind: "image", label: "图片4", previewUrl: "https://example.com/station-front.png" },
        ],
    );
});

test("已连入空媒体节点或空资产卡时仅返回待就绪占位引用而不影响有效引用", () => {
    const emptyImage = createImageNode({ id: "empty-img", position: { x: 0, y: 0 }, title: "空分镜图" });
    const readyImage = createImageNode({ id: "ready-img", position: { x: 0, y: 120 }, title: "已完成图" });
    readyImage.content.source = "https://example.com/ready.png";
    const emptyVideo = createVideoNode({ id: "empty-video", position: { x: 0, y: 240 }, title: "空视频" });
    const emptyText = createTextNode({ id: "empty-text", position: { x: 0, y: 360 }, title: "空文本" });
    const emptyCard = createAssetCardNode({
        id: "empty-card",
        title: "空角色卡",
        position: { x: 0, y: 480 },
        assetCard: { assetId: "empty-char", library: "character", tags: [] },
    });
    const fourViewOnlyCard = createAssetCardNode({
        id: "four-view-card",
        title: "仅四视图角色卡",
        position: { x: 0, y: 600 },
        assetCard: {
            assetId: "four-view-char",
            library: "character",
            tags: [],
            characterProfile: {
                stages: {
                    default: {
                        fourViewSheet: { dataUrl: "https://example.com/4view.png", width: 1024, height: 1024, bytes: 100, mimeType: "image/png" },
                    },
                },
            },
        },
    });
    const composition = createVideoCompositionNode({ id: "comp-1", position: { x: 200, y: 240 } });
    composition.composition.inputVideoNodeIds = [emptyVideo.id];
    const targetVideo = createVideoNode({ id: "target-video", position: { x: 400, y: 0 } });
    const nodes = [emptyImage, readyImage, emptyVideo, emptyText, emptyCard, fourViewOnlyCard, composition, targetVideo];
    const connections = [
        { id: "c1", source: { nodeId: emptyImage.id }, target: { nodeId: targetVideo.id } },
        { id: "c2", source: { nodeId: emptyImage.id }, target: { nodeId: targetVideo.id } },
        { id: "c3", source: { nodeId: readyImage.id }, target: { nodeId: targetVideo.id } },
        { id: "c4", source: { nodeId: emptyText.id }, target: { nodeId: targetVideo.id } },
        { id: "c5", source: { nodeId: emptyCard.id }, target: { nodeId: targetVideo.id } },
        { id: "c6", source: { nodeId: composition.id }, target: { nodeId: targetVideo.id } },
        { id: "c7", source: { nodeId: fourViewOnlyCard.id }, target: { nodeId: targetVideo.id } },
        { id: "c8", source: { nodeId: targetVideo.id }, target: { nodeId: targetVideo.id } },
    ];

    const mentionReferences = buildNodeMentionReferences(targetVideo, nodes, connections);
    const pendingReferences = buildPendingMediaReferences(targetVideo, nodes, connections);

    assert.deepEqual(
        mentionReferences.map((item) => item.nodeId),
        [readyImage.id],
    );
    assert.deepEqual(
        pendingReferences.map((item) => ({ nodeId: item.nodeId, kind: item.kind, title: item.title, canRemove: item.canRemove })),
        [
            { nodeId: emptyImage.id, kind: "image", title: "空分镜图", canRemove: true },
            { nodeId: emptyCard.id, kind: "image", title: "空角色卡", canRemove: true },
            { nodeId: emptyVideo.id, kind: "video", title: "空视频", canRemove: false },
        ],
    );
});
