import assert from "node:assert/strict";
import test from "node:test";

import { createAssetCardNode, createAudioNode, createImageNode, createTextNode, createVideoNode } from "../constants.ts";
import { createCanvasConnection } from "../domain/canvas-page-node.ts";
import type { CanvasNode, CanvasVideoNode } from "../types.ts";
import { readCanvasVideoNodeReferenceCounts, resolveVideoNodeGenerationMode, synchronizeVideoNodeGenerationModes, type CanvasVideoNodeReferenceCounts } from "./canvas-video-node-mode.ts";

function createTargetVideo(id: string, mode: CanvasVideoNode["generation"]["videoGenerationMode"] = "text-to-video") {
    const node = createVideoNode({ id, position: { x: 0, y: 0 } });
    node.generation.videoGenerationMode = mode;
    return node;
}

function createImageWithSource(id: string) {
    const node = createImageNode({ id, position: { x: 0, y: 0 } });
    node.content.source = `https://example.com/${id}.png`;
    return node;
}

function createVideoWithSource(id: string) {
    const node = createVideoNode({ id, position: { x: 0, y: 0 } });
    node.content.source = `https://example.com/${id}.mp4`;
    return node;
}

function createAudioWithSource(id: string) {
    const node = createAudioNode({ id, position: { x: 0, y: 0 } });
    node.content.source = `https://example.com/${id}.mp3`;
    return node;
}

function readVideoMode(nodes: CanvasNode[], nodeId: string) {
    const node = nodes.find((item) => item.id === nodeId);
    return node && node.kind === "video" ? node.generation.videoGenerationMode : undefined;
}

function emptyCounts(): CanvasVideoNodeReferenceCounts {
    return { connected: { image: 0, video: 0, audio: 0 }, persisted: { image: 0, video: 0, audio: 0 } };
}

test("文本节点接入视频节点时保持文生视频且不触发节点更新", () => {
    const text = createTextNode({ id: "text-1", position: { x: 0, y: 0 }, text: "一段画面描述" });
    const video = createTargetVideo("video-4");
    const nodes: CanvasNode[] = [text, video];

    const result = synchronizeVideoNodeGenerationModes(nodes, [createCanvasConnection("conn-1", text.id, video.id)]);

    assert.equal(readVideoMode(result.nodes, "video-4"), "text-to-video");
    assert.equal(result.nodes, nodes);
});

test("图片节点接入视频节点后切换为图生视频", () => {
    const image = createImageWithSource("image-1");
    const video = createTargetVideo("video-4");
    const nodes: CanvasNode[] = [image, video];

    const result = synchronizeVideoNodeGenerationModes(nodes, [createCanvasConnection("conn-1", image.id, video.id)]);

    assert.equal(readVideoMode(result.nodes, "video-4"), "image-to-video");
});

test("多张图片与视频节点同时接入后切换为全能参考", () => {
    const images = ["image-1", "image-2", "image-3"].map(createImageWithSource);
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("video-4");
    const nodes: CanvasNode[] = [...images, sourceVideo, targetVideo];
    const connections = [...images, sourceVideo].map((node) => createCanvasConnection(`conn-${node.id}`, node.id, targetVideo.id));

    const result = synchronizeVideoNodeGenerationModes(nodes, connections);

    assert.equal(readVideoMode(result.nodes, "video-4"), "reference-to-video");
});

test("只接入视频节点时切换为全能参考", () => {
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("video-4");
    const nodes: CanvasNode[] = [sourceVideo, targetVideo];

    const result = synchronizeVideoNodeGenerationModes(nodes, [createCanvasConnection("conn-1", sourceVideo.id, targetVideo.id)]);

    assert.equal(readVideoMode(result.nodes, "video-4"), "reference-to-video");
});

test("图生视频模式接入视频节点后切换为全能参考", () => {
    const image = createImageWithSource("image-1");
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("video-4", "image-to-video");
    const nodes: CanvasNode[] = [image, sourceVideo, targetVideo];
    const connections = [image, sourceVideo].map((node) => createCanvasConnection(`conn-${node.id}`, node.id, targetVideo.id));

    const result = synchronizeVideoNodeGenerationModes(nodes, connections);

    assert.equal(readVideoMode(result.nodes, "video-4"), "reference-to-video");
});

test("首尾帧模式不参与自动切换", () => {
    const image = createImageWithSource("image-1");
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("video-4", "first-last-frame-to-video");
    const nodes: CanvasNode[] = [image, sourceVideo, targetVideo];
    const connections = [image, sourceVideo].map((node) => createCanvasConnection(`conn-${node.id}`, node.id, targetVideo.id));

    const result = synchronizeVideoNodeGenerationModes(nodes, connections);

    assert.equal(readVideoMode(result.nodes, "video-4"), "first-last-frame-to-video");
    assert.equal(result.nodes, nodes);
});

test("参考连线被移除后回落文生视频", () => {
    const video = createTargetVideo("video-4", "image-to-video");

    const result = synchronizeVideoNodeGenerationModes([video], [], new Map([["video-4", 1]]));

    assert.equal(readVideoMode(result.nodes, "video-4"), "text-to-video");
});

test("主动选择的模式在没有参考内容时不会被改回文生视频", () => {
    const video = createTargetVideo("video-4", "image-to-video");
    const nodes: CanvasNode[] = [video];

    const result = synchronizeVideoNodeGenerationModes(nodes, [], new Map([["video-4", 0]]));

    assert.equal(readVideoMode(result.nodes, "video-4"), "image-to-video");
    assert.equal(result.nodes, nodes);
});

test("节点自身上传的参考图参与模式判定", () => {
    const video = createTargetVideo("video-4");
    video.generation.references = ["https://example.com/reference.png"];

    const result = synchronizeVideoNodeGenerationModes([video], []);

    assert.equal(readVideoMode(result.nodes, "video-4"), "image-to-video");
});

test("节点自身上传的参考视频参与模式判定", () => {
    const video = createTargetVideo("video-4");
    video.generation.videoReferences = ["https://example.com/reference.mp4"];

    const result = synchronizeVideoNodeGenerationModes([video], []);

    assert.equal(readVideoMode(result.nodes, "video-4"), "reference-to-video");
});

test("仍有持久化参考素材时不因断开连线回落文生视频", () => {
    const video = createTargetVideo("video-4", "image-to-video");
    video.generation.references = ["https://example.com/reference.png"];

    const result = synchronizeVideoNodeGenerationModes([video], [], new Map([["video-4", 1]]));

    assert.equal(readVideoMode(result.nodes, "video-4"), "image-to-video");
});

test("统计连线接入与节点持久化的参考素材数量", () => {
    const image = createImageWithSource("image-1");
    const sourceVideo = createVideoWithSource("video-1");
    const audio = createAudioWithSource("audio-1");
    const text = createTextNode({ id: "text-1", position: { x: 0, y: 0 }, text: "描述" });
    const targetVideo = createTargetVideo("video-4");
    targetVideo.generation.references = ["https://example.com/persisted.png"];
    const nodes: CanvasNode[] = [image, sourceVideo, audio, text, targetVideo];
    const connections = [image, sourceVideo, audio, text].map((node) => createCanvasConnection(`conn-${node.id}`, node.id, targetVideo.id));

    const counts = readCanvasVideoNodeReferenceCounts(targetVideo, nodes, connections);

    assert.deepEqual(counts.connected, { image: 1, video: 1, audio: 1 });
    assert.deepEqual(counts.persisted, { image: 1, video: 0, audio: 0 });
});

test("按参考类型推导模式的基础规则", () => {
    const empty = emptyCounts();
    const imageOnly = { connected: { image: 2, video: 0, audio: 0 }, persisted: { image: 0, video: 0, audio: 0 } };
    const videoOnly = { connected: { image: 0, video: 1, audio: 0 }, persisted: { image: 0, video: 0, audio: 0 } };
    const imageAndVideo = { connected: { image: 2, video: 1, audio: 0 }, persisted: { image: 0, video: 0, audio: 0 } };

    assert.equal(resolveVideoNodeGenerationMode("text-to-video", empty), "text-to-video");
    assert.equal(resolveVideoNodeGenerationMode("image-to-video", empty), "image-to-video");
    assert.equal(resolveVideoNodeGenerationMode("reference-to-video", empty), "reference-to-video");
    assert.equal(resolveVideoNodeGenerationMode("image-to-video", empty, true), "text-to-video");
    assert.equal(resolveVideoNodeGenerationMode("text-to-video", imageOnly), "image-to-video");
    assert.equal(resolveVideoNodeGenerationMode("reference-to-video", imageOnly), "reference-to-video");
    assert.equal(resolveVideoNodeGenerationMode("text-to-video", videoOnly), "reference-to-video");
    assert.equal(resolveVideoNodeGenerationMode("text-to-video", imageAndVideo), "reference-to-video");
    assert.equal(resolveVideoNodeGenerationMode("first-last-frame-to-video", imageAndVideo), "first-last-frame-to-video");
});

test("设定卡节点接入文生视频节点时切换为图生视频且只计入正面图", () => {
    const characterCard = createAssetCardNode({
        id: "card-char",
        title: "林夕",
        position: { x: 0, y: 0 },
        assetCard: {
            assetId: "a1",
            library: "character",
            tags: [],
            cover: { source: "https://example.com/linxi.png" },
            characterProfile: {
                stages: {
                    default: {
                        portrait: { dataUrl: "https://example.com/linxi.png", width: 512, height: 512, bytes: 100, mimeType: "image/png" },
                        fourViewSheet: { dataUrl: "https://example.com/linxi-4view.png", width: 1024, height: 1024, bytes: 200, mimeType: "image/png" },
                        voice: { url: "https://example.com/linxi-voice.mp3", mimeType: "audio/mpeg", bytes: 300 },
                    },
                },
            },
        },
    });
    const video = createTargetVideo("video-card");
    const connections = [createCanvasConnection("conn-card", characterCard.id, video.id)];

    const result = synchronizeVideoNodeGenerationModes([characterCard, video], connections);

    assert.equal(readVideoMode(result.nodes, "video-card"), "image-to-video");
    assert.equal(result.connectedMediaCounts.get("video-card"), 1);

    const refVideo = createTargetVideo("video-ref", "reference-to-video");
    const refCounts = readCanvasVideoNodeReferenceCounts(refVideo, [characterCard, refVideo], [createCanvasConnection("conn-ref", characterCard.id, refVideo.id)], {
        supportsAudioInput: () => true,
    });
    assert.deepEqual(refCounts.connected, { image: 2, video: 0, audio: 1 });
});

test("超分模式不参与自动切换", () => {
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("video-upscale-node", "video-upscale");
    const nodes: CanvasNode[] = [sourceVideo, targetVideo];

    const result = synchronizeVideoNodeGenerationModes(nodes, [createCanvasConnection("conn-1", sourceVideo.id, targetVideo.id)]);

    assert.equal(readVideoMode(result.nodes, "video-upscale-node"), "video-upscale");
    assert.equal(result.nodes, nodes);
});

test("深度动作捕捉模式不参与自动切换", () => {
    const sourceVideo = createVideoWithSource("video-1");
    const targetVideo = createTargetVideo("deep-motion-capture-node", "deep-motion-capture");
    const nodes: CanvasNode[] = [sourceVideo, targetVideo];

    const result = synchronizeVideoNodeGenerationModes(nodes, [createCanvasConnection("conn-1", sourceVideo.id, targetVideo.id)]);

    assert.equal(readVideoMode(result.nodes, "deep-motion-capture-node"), "deep-motion-capture");
    assert.equal(result.nodes, nodes);
});

test("深度动作捕捉和视频超分跟随原片比例，换片后同步，重复同步不改变节点", () => {
    for (const mode of ["deep-motion-capture", "video-upscale"] as const) {
        const source = createVideoWithSource("source");
        source.frame.naturalWidth = 720;
        source.frame.naturalHeight = 1280;
        const target = createTargetVideo("output", mode);
        target.generation.size = "16:9";
        const connections = [createCanvasConnection("edge", source.id, target.id)];
        const { nodes } = synchronizeVideoNodeGenerationModes([source, target], connections);
        const frame = nodes[1].frame;
        assert.equal(frame.width / frame.height, 9 / 16);
        assert.equal(frame.position.y + frame.height / 2, target.frame.position.y + target.frame.height / 2);
        assert.equal(synchronizeVideoNodeGenerationModes(nodes, connections).nodes, nodes);
        const replacement = createVideoWithSource("source");
        replacement.frame.width = 480;
        replacement.frame.height = 270;
        replacement.frame.naturalWidth = 720;
        const updated = synchronizeVideoNodeGenerationModes([replacement, nodes[1]], connections).nodes[1];
        assert.equal(updated.frame.width / updated.frame.height, 16 / 9);
        assert.equal(updated.kind, "video");
        assert.equal(updated.generation.videoGenerationMode, mode);
        assert.equal(updated.generation.size, "16:9");
    }
});

test("更换单视频来源不会重排已生成或正在生成的结果", () => {
    const source = createVideoWithSource("source");
    source.frame.naturalWidth = 720;
    source.frame.naturalHeight = 1280;
    const target = createTargetVideo("output", "deep-motion-capture");
    const connections = [createCanvasConnection("edge", source.id, target.id)];
    target.execution.phase = "running";
    const nodes = [source, target];
    assert.equal(synchronizeVideoNodeGenerationModes(nodes, connections).nodes, nodes);
    target.execution.phase = "succeeded";
    target.content.source = "video:stored";
    assert.equal(synchronizeVideoNodeGenerationModes(nodes, connections).nodes, nodes);
});

test("音频与图片同时接入时始终切换为图生视频，不再自动切到全能参考", () => {
    const image = createImageWithSource("image-a");
    const audio = createAudioWithSource("audio-a");
    const video = createTargetVideo("video-img-audio", "text-to-video");
    const nodes: CanvasNode[] = [image, audio, video];
    const connections = [image, audio].map((node) => createCanvasConnection(`conn-${node.id}`, node.id, video.id));

    const result = synchronizeVideoNodeGenerationModes(nodes, connections);
    assert.equal(readVideoMode(result.nodes, "video-img-audio"), "image-to-video");
});

test("音频与图片并存时保留用户在图生视频与全能参考之间的手动切换", () => {
    const image = createImageWithSource("image-m");
    const audio = createAudioWithSource("audio-m");
    const imgModeVideo = createTargetVideo("video-keep-i2v", "image-to-video");
    const refModeVideo = createTargetVideo("video-keep-r2v", "reference-to-video");

    const i2vResult = synchronizeVideoNodeGenerationModes(
        [image, audio, imgModeVideo],
        [createCanvasConnection("c1", image.id, imgModeVideo.id), createCanvasConnection("c2", audio.id, imgModeVideo.id)],
    );
    assert.equal(readVideoMode(i2vResult.nodes, "video-keep-i2v"), "image-to-video");

    const r2vResult = synchronizeVideoNodeGenerationModes(
        [image, audio, refModeVideo],
        [createCanvasConnection("c3", image.id, refModeVideo.id), createCanvasConnection("c4", audio.id, refModeVideo.id)],
    );
    assert.equal(readVideoMode(r2vResult.nodes, "video-keep-r2v"), "reference-to-video");
});

test("仅接入音频时保持当前模式不切全能参考，仅视频参考才切到全能参考", () => {
    const audio = createAudioWithSource("audio-only");
    const textVideo = createTargetVideo("video-audio-text", "text-to-video");
    const imgVideo = createTargetVideo("video-audio-img", "image-to-video");

    const textResult = synchronizeVideoNodeGenerationModes([audio, textVideo], [createCanvasConnection("ca1", audio.id, textVideo.id)]);
    assert.equal(readVideoMode(textResult.nodes, "video-audio-text"), "text-to-video");

    const imgResult = synchronizeVideoNodeGenerationModes([audio, imgVideo], [createCanvasConnection("ca2", audio.id, imgVideo.id)]);
    assert.equal(readVideoMode(imgResult.nodes, "video-audio-img"), "image-to-video");

    const sourceVideo = createVideoWithSource("video-src");
    const vidAudioTarget = createTargetVideo("video-vid-audio", "image-to-video");
    const vidAudioResult = synchronizeVideoNodeGenerationModes(
        [sourceVideo, audio, vidAudioTarget],
        [createCanvasConnection("cv1", sourceVideo.id, vidAudioTarget.id), createCanvasConnection("cv2", audio.id, vidAudioTarget.id)],
    );
    assert.equal(readVideoMode(vidAudioResult.nodes, "video-vid-audio"), "reference-to-video");
});
