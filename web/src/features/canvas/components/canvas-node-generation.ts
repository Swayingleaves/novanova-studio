import type { AiTextMessage } from "@/features/generation/api/image";
import { imageReferenceLabel } from "@/features/generation/lib/image-reference-prompt";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/features/generation/types/media";
import { translateMessage as translate } from "@/features/locale/translate";
import { isAssetCardNode, isAudioNode, isImageNode, isStoryboardNode, isTextNode, isVideoNode } from "../domain/canvas-node";
import type { CanvasConnection, CanvasGenerationMode, CanvasNode } from "../types";
import { resolveAssetCardOutputs, type AssetCardReferenceOptions } from "../utils/asset-card-references";
import { audioReferenceIdentityKeys, mergeAudioReferences } from "../utils/audio-references";
import { audioNodeTrimRange } from "../utils/audio-trim";
import { getGenerationResourceNodes } from "../utils/canvas-resource-references";

type NodeMediaReferences = {
    referenceImages: ReferenceImage[];
    referenceAudios: ReferenceAudio[];
    referenceVideos: ReferenceVideo[];
};

export type NodeGenerationBuildOptions = AssetCardReferenceOptions;

export type NodeGenerationContext = NodeMediaReferences & {
    prompt: string;
    textCount: number;
    imageCount: number;
    audioCount: number;
    videoCount: number;
};

export type NodeGenerationInput = {
    nodeId: string;
    type: "text" | "image" | "video" | "audio";
    title: string;
    text?: string;
    image?: ReferenceImage;
    audio?: ReferenceAudio;
    video?: ReferenceVideo;
    /** 设定卡等资产导出的参考语义说明，用于生成「图片1为……」映射提示词。 */
    referenceAnnotation?: string;
};

export function buildNodeGenerationContext(
    nodeId: string,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    prompt: string,
    options?: NodeGenerationBuildOptions,
): NodeGenerationContext {
    const inputs = buildNodeGenerationInputs(nodeId, nodes, connections, options);
    return buildPlainContext(inputs, prompt);
}

/**
 * 解析节点最终用户提示词，并将当前节点输入与上游文本内容合并。
 *
 * @param nodeId 目标生成节点ID
 * @param nodes 当前画布节点列表
 * @param connections 当前画布连线列表
 * @param prompt 目标节点自身输入内容
 * @param includeMediaReferencePrompt 是否在存在图片或视频引用时追加通用媒体引用指令
 * @param options 设定卡实时资产与目标节点能力配置
 * @return string 合并并去除首尾空白后的用户提示词
 */
export function resolveNodeGenerationPrompt(
    nodeId: string,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    prompt: string,
    includeMediaReferencePrompt = false,
    options?: NodeGenerationBuildOptions,
): string {
    const context = buildNodeGenerationContext(nodeId, nodes, connections, prompt, options);
    const resolvedPrompt = context.prompt.trim();
    const labels = [
        ...context.referenceImages.map((_, index) => `图片${index + 1}`),
        ...context.referenceAudios.map((_, index) => `音频${index + 1}`),
        ...context.referenceVideos.map((_, index) => `视频${index + 1}`),
    ];
    if (!includeMediaReferencePrompt || !labels.length) return resolvedPrompt;
    const referencePrompt = `请根据${labels.join("、")}生成`;
    if (!resolvedPrompt) return referencePrompt;
    return labels.some((label) => resolvedPrompt.includes(label)) ? resolvedPrompt : `${resolvedPrompt}\n\n${referencePrompt}`;
}

/**
 * 判断节点是否存在可用于生成的上游资源。
 *
 * @param nodeId 目标生成节点ID
 * @param nodes 当前画布节点列表
 * @param connections 当前画布连线列表
 * @param options 设定卡实时资产与目标节点能力配置
 * @return boolean 是否存在有效上游资源
 */
export function hasNodeGenerationInputs(
    nodeId: string,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    options?: NodeGenerationBuildOptions,
): boolean {
    return buildNodeGenerationInputs(nodeId, nodes, connections, options).length > 0;
}

export function buildNodeGenerationInputs(
    nodeId: string,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    options?: NodeGenerationBuildOptions,
): NodeGenerationInput[] {
    const inputs: NodeGenerationInput[] = [];
    const targetNode = options?.targetNode ?? nodes.find((node) => node.id === nodeId);
    const resolvedOptions: AssetCardReferenceOptions = { ...options, targetNode };

    for (const node of getGenerationResourceNodes(nodeId, nodes, connections, options?.assets)) {
        if (isAssetCardNode(node)) {
            const outputs = resolveAssetCardOutputs(node, resolvedOptions);
            outputs.images.forEach((item) => {
                inputs.push({
                    nodeId: node.id,
                    type: "image",
                    title: item.title,
                    image: item.image,
                    referenceAnnotation: item.annotation,
                });
            });
            if (outputs.audio) {
                inputs.push({
                    nodeId: node.id,
                    type: "audio",
                    title: outputs.audio.title,
                    audio: outputs.audio.audio,
                    referenceAnnotation: outputs.audio.annotation,
                });
            }
            if (outputs.text) {
                inputs.push({
                    nodeId: node.id,
                    type: "text",
                    title: outputs.snapshot.title,
                    text: outputs.text,
                });
            }
            continue;
        }
        if (isAudioNode(node) && node.content.source) {
            const trim = audioNodeTrimRange(node.content);
            const isTrimmed = trim.startMs > 0 || trim.endMs < trim.originalDurationMs;
            inputs.push({
                nodeId: node.id,
                type: "audio",
                title: node.title,
                audio: {
                    id: node.id,
                    name: node.title,
                    type: node.content.mimeType || "",
                    url: node.content.source,
                    storageKey: node.content.storageKey,
                    objectStorage: node.content.objectStorage,
                    durationMs: trim.durationMs,
                    ...(isTrimmed ? { trimStartMs: trim.startMs, trimEndMs: trim.endMs } : {}),
                    bytes: node.content.bytes,
                },
            });
            continue;
        }
        const image = readReferenceImage(node);
        if (image) {
            inputs.push({ nodeId: node.id, type: "image", title: node.title, image });
            continue;
        }
        const video = readReferenceVideo(node);
        if (video) {
            inputs.push({ nodeId: node.id, type: "video", title: node.title, video });
            continue;
        }
        const text = readNodeText(node);
        const skipUpstreamText = Boolean(targetNode && isVideoNode(targetNode) && targetNode.generation.ignoreUpstreamText);
        if (text && !skipUpstreamText) inputs.push({ nodeId: node.id, type: "text", title: node.title, text });
    }
    return inputs;
}

export function buildNodeResponseMessages(context: NodeGenerationContext): AiTextMessage[] {
    if (!context.referenceImages.length) {
        return [{ role: "user", content: context.prompt }];
    }
    return [
        {
            role: "user",
            content: [
                { type: "text" as const, text: context.prompt },
                ...context.referenceImages.map((image) => ({
                    type: "image_url" as const,
                    image_url: { url: image.dataUrl },
                })),
            ],
        },
    ];
}

export async function hydrateNodeGenerationContext(context: NodeGenerationContext, mode: CanvasGenerationMode) {
    if (mode === "video") return context;
    const { imageToDataUrl } = await import("@/features/storage/services/image-storage");
    return {
        ...context,
        referenceImages: await Promise.all(
            context.referenceImages.map(async (image) => ({
                ...image,
                dataUrl: (await imageToDataUrl(image)) || image.dataUrl,
            })),
        ),
    };
}

function buildPlainContext(inputs: NodeGenerationInput[], prompt: string): NodeGenerationContext {
    const normalizedPrompt = prompt.trim();
    const references = collectMediaReferences(inputs);
    const annotationBlock = buildReferenceAnnotationBlock(inputs, references);
    const rawTextBlocks = inputs.map((input) => input.text?.trim()).filter((text): text is string => Boolean(text));
    const orderedBlocks = annotationBlock ? [annotationBlock, ...rawTextBlocks] : rawTextBlocks;
    const textBlocks = [...new Set(orderedBlocks)].filter((text) => !normalizedPrompt.includes(text));
    const upstreamText = textBlocks.join("\n\n");

    return {
        prompt: upstreamText ? (normalizedPrompt ? `${prompt}\n\n${upstreamText}` : upstreamText) : prompt,
        ...references,
        textCount: inputs.filter((input) => input.type === "text").length,
        imageCount: references.referenceImages.length,
        audioCount: references.referenceAudios.length,
        videoCount: references.referenceVideos.length,
    };
}

function buildReferenceAnnotationBlock(inputs: NodeGenerationInput[], references: NodeMediaReferences): string {
    const annotations: string[] = [];
    const imageInputs = inputs.filter((input) => Boolean(input.image));
    imageInputs.forEach((input, index) => {
        if (!input.referenceAnnotation) return;
        annotations.push(`${imageReferenceLabel(index)}为${input.referenceAnnotation}`);
    });

    const audioInputs = inputs.filter((input): input is NodeGenerationInput & { audio: ReferenceAudio } => Boolean(input.audio));
    references.referenceAudios.forEach((audio, index) => {
        const audioKey = audioReferenceIdentityKeys({
            id: audio.id,
            storageKey: audio.storageKey,
            objectStorage: audio.objectStorage,
            previewUrl: audio.url,
            trimStartMs: audio.trimStartMs,
            trimEndMs: audio.trimEndMs,
            durationMs: audio.durationMs,
        })[0];
        const matched = audioInputs.find(
            (input) =>
                input.audio.id === audio.id ||
                audioReferenceIdentityKeys({
                    id: input.audio.id,
                    storageKey: input.audio.storageKey,
                    objectStorage: input.audio.objectStorage,
                    previewUrl: input.audio.url,
                    trimStartMs: input.audio.trimStartMs,
                    trimEndMs: input.audio.trimEndMs,
                    durationMs: input.audio.durationMs,
                }).includes(audioKey),
        );
        if (!matched?.referenceAnnotation) return;
        annotations.push(`${translate("canvas.audio_770332", { value0: index + 1 })}为${matched.referenceAnnotation}`);
    });

    if (!annotations.length) return "";
    return `参考素材对应：${annotations.join("、")}`;
}

function collectMediaReferences(inputs: NodeGenerationInput[]): NodeMediaReferences {
    return {
        referenceImages: inputs.map((input) => input.image).filter((image): image is ReferenceImage => Boolean(image)),
        referenceAudios: mergeAudioReferences(inputs.map((input) => input.audio).filter((audio): audio is ReferenceAudio => Boolean(audio))),
        referenceVideos: inputs.map((input) => input.video).filter((video): video is ReferenceVideo => Boolean(video)),
    };
}

function readNodeText(node: CanvasNode) {
    if (isTextNode(node)) return node.content.text;
    if (isStoryboardNode(node)) return node.content.instruction;
    return "";
}

function readReferenceImage(node: CanvasNode): ReferenceImage | null {
    if (!isImageNode(node) || !node.content.source) return null;
    return {
        id: node.id,
        name: `${node.title || node.id}.png`,
        type: node.content.mimeType || "image/png",
        dataUrl: node.content.source,
        storageKey: node.content.storageKey,
        objectStorage: node.content.objectStorage,
    };
}

function readReferenceVideo(node: CanvasNode): ReferenceVideo | null {
    if (!isVideoNode(node) || !node.content.source) return null;
    return {
        id: node.id,
        name: `${node.title || node.id}.mp4`,
        type: node.content.mimeType || "video/mp4",
        url: node.content.source,
        storageKey: node.content.storageKey,
        bytes: node.content.bytes,
        width: node.frame.naturalWidth,
        height: node.frame.naturalHeight,
        durationMs: node.content.durationMilliseconds,
        objectStorage: node.content.objectStorage,
    };
}
