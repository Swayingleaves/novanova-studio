"use client";

import { getWalletBalances } from "@/services/api/team";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";
import { readStoryboardAssetImage } from "@/services/api/storyboard";
import { getAiTaskInfo, readAiTaskError, waitAiTask, type AiTaskErrorDetails } from "@/services/api/server-ai-task";
import { type GenerationStyleSnapshot } from "@/services/api/server-content";
import { type VideoCompositionTask } from "@/services/api/video-composition";
import { normalizeImageGenerationCount } from "@/features/generation/components/image-settings-panel";
import { isEvolinkMidjourneyModel } from "@/features/generation/lib/evolink-midjourney";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";
import { normalizeVideoGenerationCount } from "@/features/generation/components/video-settings-panel";
import { defaultConfig, normalizeModelOptionValue, type AiConfig } from "@/features/settings/stores/use-config-store";
import { getImageBlob, resolveImageUrl, uploadImage, type UploadedImage } from "@/features/storage/services/image-storage";
import { mergeAudioReferences } from "./audio-references";
import { isAudioFile, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/features/storage/services/file-storage";
import { uploadObjectToStorage, uploadRemoteObjectToStorage } from "@/features/storage/services/object-storage";
import { nanoid } from "nanoid";
import { canvasAssetCardLabelKey } from "@/features/assets/lib/asset-library";
import { firstCharacterPortrait } from "@/features/assets/lib/character-profile";
import { firstItemCover, firstSceneCover } from "@/features/assets/lib/setting-profiles";
import { type Asset, type AssetLibrary } from "@/features/assets/stores/use-asset-store";
import { fitNodeSize } from "./canvas-node-size";
import { applyCompletedAudioTaskToCanvas } from "../domain/canvas-audio-result";
import { applyCanvasNodeAttributes, isAssetCardNode, isBackgroundNode, isDirectorDeskNode, isImageNode, isScriptNode, isStoryboardNode, isTextNode, isVideoCompositionNode, isAudioNode, isVideoNode, updateAssetCardNodeData, updateCanvasNodeExecution, updateCanvasNodeFrame, updateStoryboardNodeData, type CanvasNodeAttributes } from "../domain/canvas-node";
export { applyCompletedAudioTaskToCanvas } from "../domain/canvas-audio-result";
import { createCanvasConnection, synchronizeImageBatchRootExecution } from "../domain/canvas-page-node";
import type { CanvasAgentBatchState } from "../types";
import { type CanvasNodeGenerationMode } from "../components/canvas-node-prompt-panel";
import type { InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { createCanvasNode } from "../pages/canvas-client-page-helpers";
import { type CanvasAgentOp } from "./canvas-agent-ops";
import { type CanvasAgentToolResult } from "./canvas-agent-tools";
import { getGenerationResourceNodes } from "./canvas-resource-references";
import { resolveAssetCardSnapshot } from "./asset-card-references";
import { readStoryboardAssetGenerationProgress, STORYBOARD_SHOT_SIZES } from "../domain/storyboard";
import { type CanvasAssistantSession, type CanvasAssetCardData, type CanvasAssetCardNode, type CanvasConnection, type CanvasGenerationMode, type CanvasImageGenerationSettings, type CanvasImageGenerationType, type CanvasNode as CanvasDomainNode, type CanvasStoryboardAsset, type CanvasStoryboardNode, type CanvasStoryboardShot, type CanvasStoryboardAssetGenerationState, type CanvasTextNode, type CanvasVideoCompositionNode, type CanvasVideoGenerationSettings, type CanvasVideoNode, type ConnectionHandle } from "../types";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/features/generation/types/media";
import type { ObjectStorageFile } from "@/shared/types/object-storage";

export const VIDEO_NODE_MAX_WIDTH = 630;

export const VIDEO_NODE_MAX_HEIGHT = 630;

export type CanvasNodeGenerationFailure = {
    nodeId: string;
    error: AiTaskErrorDetails;
};

export const NODE_STATUS_SUCCESS = "success" as const;

/** 从后端生成的 callId（格式 planId:taskId 或 planId:taskId:recovery:N）中提取任务 ID。 */
export function extractPlanTaskIdFromCallId(callId: string): string | undefined {
    const parts = callId.split(":");
    if (parts.length >= 2 && parts[1]) return parts[1];
    return undefined;
}

/** 时间线里用任务化的短名，避免直接展示“调用某某工具”。 */
export function generationTaskName(toolName: string): string {
    if (toolName === "canvas_generate_image") return "生成图片";
    if (toolName === "canvas_generate_video") return "生成视频";
    if (toolName === "canvas_generate_text") return "生成文本";
    return "执行画布生成";
}

/** 所有步骤进入终态时收敛计划状态并记录完成时间，否则保持执行中。 */
export function settlePlan(plan: CanvasAgentBatchState): CanvasAgentBatchState {
    if (!plan.items.length) return plan;
    const settled = plan.items.every((item) => item.status === "done" || item.status === "failed" || item.status === "canceled");
    if (!settled) {
        return plan.status === "running" ? plan : { ...plan, status: "running", finishedAt: undefined };
    }
    const status = plan.items.some((item) => item.status === "failed")
        ? "failed"
        : plan.items.some((item) => item.status === "canceled")
          ? "canceled"
          : "completed";
    return { ...plan, status, finishedAt: plan.finishedAt ?? Date.now() };
}

export function applyVideoCompositionTaskToNodes(nodes: CanvasDomainNode[], compositionNodeId: string, fallbackResultVideoNodeId: string | undefined, task: VideoCompositionTask): CanvasDomainNode[] {
    const compositionNode = nodes.find((node): node is CanvasVideoCompositionNode => node.id === compositionNodeId && isVideoCompositionNode(node));
    if (compositionNode?.execution.taskId !== task.id) return nodes;
    const resultVideoNodeId = compositionNode?.composition.resultVideoNodeId || fallbackResultVideoNodeId;
    if (task.status === "succeeded" && !readCompositionResultUrl(task)) {
        return markVideoCompositionTaskFailed(nodes, compositionNodeId, resultVideoNodeId, translate("canvas.videoCompositionReturnedNoResultMedia"), task.id);
    }
    const execution = videoCompositionExecution(task);
    return nodes.map((node) => {
        if (node.id === compositionNodeId && isVideoCompositionNode(node)) return { ...node, execution };
        if (node.id !== resultVideoNodeId || !isVideoNode(node)) return node;
        if (task.status === "succeeded") {
            const result = task.resultData || {};
            const updated = applyCanvasNodeAttributes(node, {
                status: NODE_STATUS_SUCCESS,
                content: readCompositionResultUrl(task),
                storageKey: typeof result.storageKey === "string" ? result.storageKey : undefined,
                mimeType: typeof result.mimeType === "string" ? result.mimeType : undefined,
                bytes: typeof result.bytes === "number" ? result.bytes : undefined,
                durationMs: typeof result.durationMs === "number" ? result.durationMs : undefined,
                objectStorage: result.objectStorage,
                naturalWidth: typeof result.width === "number" ? result.width : undefined,
                naturalHeight: typeof result.height === "number" ? result.height : undefined,
                startedAt: task.startedAt,
                completedAt: task.completedAt,
            });
            return updateCanvasNodeFrame(updated, {
                naturalWidth: typeof result.width === "number" ? result.width : undefined,
                naturalHeight: typeof result.height === "number" ? result.height : undefined,
            });
        }
        return { ...node, execution };
    });
}

export function markVideoCompositionTaskFailed(nodes: CanvasDomainNode[], compositionNodeId: string, resultVideoNodeId: string | undefined, errorMessage: string, taskId?: string): CanvasDomainNode[] {
    const compositionNode = nodes.find((node): node is CanvasVideoCompositionNode => node.id === compositionNodeId && isVideoCompositionNode(node));
    if (taskId && compositionNode?.execution.taskId !== taskId) return nodes;
    return nodes.map((node) => {
        if (node.id === compositionNodeId && isVideoCompositionNode(node)) {
            return { ...node, execution: { phase: "failed", progress: 100, errorMessage } };
        }
        if (node.id === resultVideoNodeId && isVideoNode(node)) {
            return { ...node, execution: { phase: "failed", progress: 100, errorMessage } };
        }
        return node;
    });
}

export function videoCompositionExecution(task: VideoCompositionTask) {
    if (task.status === "pending" || task.status === "running") {
        return {
            phase: "running" as const,
            taskId: task.id,
            progress: Math.max(0, Math.min(99, task.progress || 0)),
            ...(task.startedAt ? { startedAt: task.startedAt } : {}),
        };
    }
    if (task.status === "succeeded") {
        return {
            phase: "succeeded" as const,
            progress: 100,
            ...(task.startedAt ? { startedAt: task.startedAt } : {}),
            ...(task.completedAt ? { completedAt: task.completedAt } : {}),
        };
    }
    return {
        phase: "failed" as const,
        progress: 100,
        errorMessage: task.errorMessage || (task.status === "canceled" ? translate("canvas.taskCanceled") : translate("canvas.videoCompositionFailed")),
        ...(task.startedAt ? { startedAt: task.startedAt } : {}),
        ...(task.completedAt ? { completedAt: task.completedAt } : {}),
    };
}

export function readCompositionResultUrl(task: VideoCompositionTask): string {
    const url = task.resultData?.url;
    return typeof url === "string" ? url.trim() : "";
}

export function isVideoCompositionPollingCanceled(error: unknown): boolean {
    return error instanceof DOMException && error.name === "AbortError";
}

export function sameNodeIds(first: string[], second: string[]): boolean {
    return first.length === second.length && first.every((nodeId, index) => nodeId === second[index]);
}

export function sameNodeIdSet(first: string[], second: string[]): boolean {
    return first.length === second.length && new Set(first).size === first.length && first.every((nodeId) => second.includes(nodeId));
}

/** 读取画布连入分镜节点的视频参考，批量应用到分镜视频生成。 */
export function readStoryboardVideoReferences(nodeId: string, nodes: CanvasDomainNode[], connections: CanvasConnection[]): ReferenceVideo[] {
    return getGenerationResourceNodes(nodeId, nodes, connections)
        .filter((node): node is CanvasVideoNode => isVideoNode(node) && Boolean(node.content.source))
        .map((node) => ({
            id: node.id,
            name: `${node.title || node.id}.mp4`,
            type: node.content.mimeType || "video/mp4",
            url: node.content.source,
            storageKey: node.content.storageKey,
            bytes: node.content.bytes,
            durationMs: node.content.durationMilliseconds,
            objectStorage: node.content.objectStorage,
        }));
}

export function imageExtension(dataUrl: string) {
    return dataUrl.match(/^data:image[/]([^;]+)/)?.[1] || dataUrl.match(/image[/]([^;]+)/)?.[1] || "png";
}

export function imageAttributes(image: UploadedImage): CanvasNodeAttributes {
    return { content: image.url, storageKey: image.storageKey, status: "success", naturalWidth: image.width, naturalHeight: image.height, bytes: image.bytes, mimeType: image.mimeType, objectStorage: image.objectStorage };
}

export function audioAttributes(audio: Awaited<ReturnType<typeof uploadAudioFile>>): CanvasNodeAttributes {
    return { content: audio.url, storageKey: audio.storageKey, mimeType: audio.mimeType, bytes: audio.bytes, durationMs: audio.durationMs, waveformPeaks: audio.waveformPeaks, objectStorage: audio.objectStorage, status: "success" };
}

/** 从原音频波形中按裁剪起止比例切分出新片段的近似波形预览。 */
export function sliceWaveformPeaks(peaks: number[], startMs: number, endMs: number, originalDurationMs: number): number[] {
    if (!peaks.length || originalDurationMs <= 0 || endMs <= startMs) return peaks;
    const startIndex = Math.max(0, Math.floor((startMs / originalDurationMs) * peaks.length));
    const endIndex = Math.min(peaks.length, Math.max(startIndex + 1, Math.ceil((endMs / originalDurationMs) * peaks.length)));
    return peaks.slice(startIndex, endIndex);
}

/** 使用现有存储服务读取媒体元数据，节点位置由整批布局统一确定。 */
export async function uploadCanvasMediaNode(file: File): Promise<CanvasDomainNode> {
    const position = { x: 0, y: 0 };
    if (isAudioFile(file)) {
        const audio = await uploadAudioFile(file);
        return { ...createCanvasNode("audio", position, audioAttributes(audio)), title: file.name };
    }
    if (file.type.startsWith("video/")) {
        const video = await uploadMediaFile(file, "video");
        return updateCanvasNodeFrame({ ...createCanvasNode("video", position, videoAttributes(video)), title: file.name }, fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT));
    }
    if (file.type.startsWith("image/")) {
        const image = await uploadImage(file);
        return updateCanvasNodeFrame({ ...createCanvasNode("image", position, imageAttributes(image)), title: file.name }, fitNodeSize(image.width, image.height));
    }
    throw new Error(translate("canvas.unsupportedMediaFileType"));
}

export function videoAttributes(video: UploadedFile): CanvasNodeAttributes {
    return {
        content: video.url,
        storageKey: video.storageKey,
        status: "success",
        naturalWidth: video.width,
        naturalHeight: video.height,
        bytes: video.bytes,
        mimeType: video.mimeType || "video/mp4",
        durationMs: video.durationMs,
        objectStorage: video.objectStorage,
    };
}

export function buildImageGenerationAttributes(type: CanvasImageGenerationType, config: AiConfig, count: number, references: ReferenceImage[], generationStyleIds: number[] = [], generationStyleSnapshots: GenerationStyleSnapshot[] = []): CanvasNodeAttributes {
    return {
        generationType: type,
        model: config.model,
        size: config.size,
        quality: config.quality,
        imageResolution: config.imageResolution,
        count,
        references: references.map(referenceUrl).filter((url): url is string => Boolean(url)),
        referenceObjectStorages: references.map((reference) => reference.objectStorage).filter((file): file is NonNullable<typeof file> => Boolean(file?.url)),
        generationStyleIds,
        generationStyleSnapshots,
    };
}

export function referenceUrl(image: ReferenceImage) {
    return image.objectStorage?.url || image.storageKey || image.url || (!image.dataUrl.startsWith("data:") ? image.dataUrl : undefined);
}

export type PersistableReference = { objectStorage?: ObjectStorageFile; url?: string; storageKey?: string; dataUrl?: string };

export function referenceIdentityKey(reference: PersistableReference) {
    return reference.objectStorage?.url || reference.url || reference.storageKey || reference.dataUrl || "";
}

/** 合并参考素材，保留连线引用顺序并按稳定地址去重。 */
export function mergeUniqueReferences<T extends PersistableReference>(primary: T[], extra: T[]): T[] {
    const seen = new Set(primary.map(referenceIdentityKey));
    return [...primary, ...extra.filter((reference) => !seen.has(referenceIdentityKey(reference)))];
}

export function generationVideoReferenceAttributes(context: { referenceImages: ReferenceImage[]; referenceVideos: ReferenceVideo[]; referenceAudios?: ReferenceAudio[] }) {
    return {
        references: context.referenceImages.map(referenceUrl).filter((url): url is string => Boolean(url)),
        referenceObjectStorages: context.referenceImages.map((reference) => reference.objectStorage).filter((file): file is NonNullable<typeof file> => Boolean(file?.url)),
        audioReferences: context.referenceAudios || [],
        videoReferences: context.referenceVideos.map(videoReferenceUrl).filter((url): url is string => Boolean(url)),
        videoReferenceObjectStorages: context.referenceVideos.map((video) => video.objectStorage).filter((file): file is NonNullable<typeof file> => Boolean(file?.url)),
    };
}

export function videoReferenceUrl(video: ReferenceVideo) {
    return video.objectStorage?.url || video.storageKey || video.url;
}

export async function resolveGenerationReferences(generation: CanvasImageGenerationSettings): Promise<ReferenceImage[] | null> {
    if (generation.operation !== "edit") return [];
    if (!generation.references.length) return null;
    const references = await Promise.all(
        generation.references.map(async (url, index) => {
            const dataUrl = url.startsWith("image:") ? await resolveImageUrl(url, "") : url;
            const objectStorage = generation.referenceObjectStorages.find((file) => file.url === url);
            return dataUrl ? { id: `${index}`, name: `reference-${index}.png`, type: "image/png", dataUrl, url: url.startsWith("http") ? url : undefined, storageKey: url.startsWith("image:") ? url : undefined, objectStorage } : null;
        }),
    );
    return references.every(Boolean) ? (references as ReferenceImage[]) : null;
}

export async function resolveVideoGenerationReferences(generation: CanvasVideoGenerationSettings | null): Promise<{ referenceImages: ReferenceImage[]; referenceVideos: ReferenceVideo[]; referenceAudios: ReferenceAudio[]; incomplete: boolean } | null> {
    if (!generation) return null;
    const imageReferences = Array.isArray(generation.references) ? generation.references : [];
    const imageObjectStorages = Array.isArray(generation.referenceObjectStorages) ? generation.referenceObjectStorages : [];
    const videoReferences = Array.isArray(generation.videoReferences) ? generation.videoReferences : [];
    const videoObjectStorages = Array.isArray(generation.videoReferenceObjectStorages) ? generation.videoReferenceObjectStorages : [];
    const hasPersistedReferenceState = Boolean(generation.audioReferences?.length) || Array.isArray(generation.videoReferences) || Array.isArray(generation.videoReferenceObjectStorages) || imageReferences.length > 0;
    if (!hasPersistedReferenceState) return null;

    const legacyImageEntries = imageReferences.map((reference) => ({ reference, objectStorage: findGenerationObjectStorage(imageObjectStorages, reference) })).filter(({ reference, objectStorage }) => !isVideoReferenceValue(reference, objectStorage));
    const legacyVideoEntries = imageReferences.map((reference) => ({ reference, objectStorage: findGenerationObjectStorage(imageObjectStorages, reference) })).filter(({ reference, objectStorage }) => isVideoReferenceValue(reference, objectStorage));
    const imageEntries: Array<ReferenceImage | null> = await Promise.all(
        legacyImageEntries.map(async ({ reference, objectStorage }, index): Promise<ReferenceImage | null> => {
            const dataUrl = objectStorage?.url || (reference.startsWith("http") ? reference : reference.startsWith("image:") ? await resolveImageUrl(reference, "") : "");
            if (!dataUrl) return null;
            return {
                id: `saved-video-image-${index}`,
                name: `reference-${index + 1}.png`,
                type: objectStorage?.mimeType || "image/png",
                dataUrl,
                ...(reference.startsWith("http") ? { url: reference } : {}),
                ...(reference.startsWith("image:") ? { storageKey: reference } : {}),
                ...(objectStorage ? { objectStorage } : {}),
            };
        }),
    );
    const videoEntries = [...legacyVideoEntries, ...videoReferences.map((reference) => ({ reference, objectStorage: findGenerationObjectStorage(videoObjectStorages, reference) }))];
    const resolvedVideos: Array<ReferenceVideo | null> = await Promise.all(
        videoEntries.map(async ({ reference, objectStorage }, index): Promise<ReferenceVideo | null> => {
            const storageKey = reference.startsWith("video:") ? reference : undefined;
            const url = objectStorage?.url || (reference.startsWith("http") ? reference : storageKey ? await resolveMediaUrl(storageKey, "") : "");
            if (!url) return null;
            return {
                id: `saved-video-reference-${index}`,
                name: `reference-${index + 1}.mp4`,
                type: objectStorage?.mimeType || "video/mp4",
                url,
                ...(storageKey ? { storageKey } : {}),
                ...(objectStorage?.bytes !== undefined ? { bytes: objectStorage.bytes } : {}),
                ...(objectStorage ? { objectStorage } : {}),
            };
        }),
    );
    const referenceAudios = await resolveAudioReferences(generation.audioReferences || []);
    return {
        referenceImages: imageEntries.filter((reference): reference is ReferenceImage => Boolean(reference)),
        referenceAudios,
        referenceVideos: resolvedVideos.filter((reference): reference is ReferenceVideo => Boolean(reference)),
        incomplete: referenceAudios.some((audio) => !audio.url || !audio.storageKey) || imageEntries.some((reference) => !reference) || resolvedVideos.some((reference) => !reference),
    };
}

/** 重新解析音频地址，避免归档导入后继续使用旧对象存储地址。 */
export async function resolveAudioReferences(references: ReferenceAudio[]) {
    return Promise.all(
        mergeAudioReferences(references).map(async (audio) => {
            const persisted = audio as ReferenceAudio & { mimeType?: string };
            const url = audio.storageKey ? await resolveMediaUrl(audio.storageKey, "") : audio.url;
            return { ...audio, type: audio.type || persisted.mimeType || "", url };
        }),
    );
}

export function findGenerationObjectStorage(files: ObjectStorageFile[], reference: string) {
    const key = reference.replace(/^(?:image|video):/, "");
    return files.find((file) => file.url === reference || file.key === key);
}

export function isVideoReferenceValue(reference: string, objectStorage?: { mimeType?: string }) {
    return objectStorage?.mimeType?.startsWith("video/") || /^(?:video:|.*\.(mp4|webm|mov|m4v)(?:[?#]|$))/i.test(reference);
}

export async function readNodeObjectStorageBlob(node: CanvasDomainNode) {
    if ((!isImageNode(node) && !isVideoNode(node)) || !node.content.source) return null;
    if (isImageNode(node)) {
        if (node.content.storageKey) return getImageBlob(node.content.storageKey);
        return (await fetch(node.content.source)).blob();
    }
    if (node.content.storageKey) {
        return getMediaBlob(node.content.storageKey);
    }
    return (await fetch(node.content.source)).blob();
}

/** 读取节点本地媒体内容；仅用于没有服务端媒体记录的节点做回退上传。 */
export async function requireNodeObjectStorageBlob(node: CanvasDomainNode) {
    const blob = await readNodeObjectStorageBlob(node);
    if (!blob) throw new Error(isImageNode(node) ? translate("canvas.failedToReadImageFile") : translate("canvas.failedToReadVideoFile"));
    return blob;
}

/**
 * 转存节点媒体到对象存储。
 * <p>
 * 节点媒体已登记在服务端时交给服务端转存，一次请求完成，既不重复生成媒体记录，也不用把大视频搬到浏览器再传回来；
 * 没有媒体记录的节点才回退为浏览器上传。
 */
export async function uploadNodeMediaToObjectStorage(node: CanvasDomainNode) {
    if (!isImageNode(node) && !isVideoNode(node)) throw new Error(translate("canvas.thisNodeDoesNotSupportCloudUpload"));
    if (node.content.storageKey) {
        return uploadRemoteObjectToStorage({
            storageKey: node.content.storageKey,
            sourceUrl: node.content.source,
            kind: node.kind,
            mimeType: node.content.mimeType,
        });
    }
    const blob = await requireNodeObjectStorageBlob(node);
    return uploadObjectToStorage({
        body: blob,
        kind: node.kind,
        fileName: `${node.title || node.id}.${isImageNode(node) ? imageExtension(node.content.source) : "mp4"}`,
        mimeType: node.content.mimeType || blob.type || (isImageNode(node) ? "image/png" : "video/mp4"),
    });
}

export async function withNodeImageObjectUrl<Result>(node: CanvasDomainNode, process: (sourceUrl: string) => Promise<Result>): Promise<Result> {
    const blob = await readNodeObjectStorageBlob(node);
    if (!blob) throw new Error(translate("canvas.failedToReadImageFile"));
    const sourceUrl = URL.createObjectURL(blob);
    try {
        return await process(sourceUrl);
    } finally {
        URL.revokeObjectURL(sourceUrl);
    }
}

export async function hydrateCanvasImages(nodes: CanvasDomainNode[]) {
    // 每个节点独立换取媒体地址，全部并行，避免节点多时逐个串行等待。
    return Promise.all(nodes.map((node) => hydrateCanvasNode(node)));
}

/** 换取单个节点引用的媒体地址；不涉及媒体的节点原样返回。 */
export async function hydrateCanvasNode(node: CanvasDomainNode): Promise<CanvasDomainNode> {
    if (isTextNode(node)) return node;
    if (isStoryboardNode(node)) {
        const assets = await Promise.all(
            node.storyboard.assets.map(async (asset) => {
                const image = asset.image;
                if (!image) return asset;
                if (image.storageKey) return { ...asset, image: { ...image, source: await resolveImageUrl(image.storageKey, image.source) } };
                if (!image.source.startsWith("data:image/")) return asset;
                const uploaded = await uploadImage(image.source);
                return {
                    ...asset,
                    image: {
                        source: uploaded.url,
                        storageKey: uploaded.storageKey,
                        mimeType: uploaded.mimeType,
                        objectStorage: uploaded.objectStorage,
                    },
                };
            }),
        );
        return updateStoryboardNodeData(node, { assets });
    }
    if (isVideoCompositionNode(node) || isDirectorDeskNode(node) || isBackgroundNode(node) || isScriptNode(node)) return node;
    if (isAssetCardNode(node)) {
        const cover = node.assetCard.cover;
        if (!cover?.storageKey) return node;
        return updateAssetCardNodeData(node, {
            cover: { ...cover, source: await resolveImageUrl(cover.storageKey, cover.source) },
        });
    }
    const source = node.content.source;
    if (isVideoNode(node) || isAudioNode(node)) {
        const resolvedSource = node.content.storageKey ? await resolveMediaUrl(node.content.storageKey, source) : source;
        const hydrateSubtitleList = async (list?: import("../types").CanvasSubtitleFile[]) => {
            if (!list?.length) return list;
            return Promise.all(
                list.map(async (item) =>
                    item.storageKey
                        ? { ...item, url: await resolveMediaUrl(item.storageKey, item.url) }
                        : item,
                ),
            );
        };
        const [subtitles, sourceSubtitles] = await Promise.all([
            hydrateSubtitleList(node.content.subtitles),
            hydrateSubtitleList(node.content.sourceSubtitles),
        ]);
        const attrs: CanvasNodeAttributes = {
            ...(node.content.storageKey ? { content: resolvedSource } : {}),
            ...(subtitles ? { subtitles } : {}),
            ...(sourceSubtitles ? { sourceSubtitles } : {}),
        };
        if (isAudioNode(node)) {
            const customSrtKey = node.content.seedAudio?.customSubtitleStorageKey;
            if (customSrtKey && node.content.seedAudio) {
                const resolvedSrtUrl = await resolveMediaUrl(customSrtKey, node.content.seedAudio.customSubtitleUrl || "");
                attrs.seedAudio = { ...node.content.seedAudio, customSubtitleUrl: resolvedSrtUrl };
            }
            if (node.content.audioReferences?.length) {
                attrs.audioReferences = await resolveAudioReferences(node.content.audioReferences);
            }
            return Object.keys(attrs).length ? applyCanvasNodeAttributes(node, attrs) : node;
        }
        if (node.generation.audioReferences?.length) {
            attrs.audioReferences = await resolveAudioReferences(node.generation.audioReferences);
        }
        return Object.keys(attrs).length ? applyCanvasNodeAttributes(node, attrs) : node;
    }
    if (!source) return node;
    if (node.content.storageKey) return applyCanvasNodeAttributes(node, { content: await resolveImageUrl(node.content.storageKey, source) });
    if (source.startsWith("data:image/")) return applyCanvasNodeAttributes(node, imageAttributes(await uploadImage(source)));
    return node;
}

/** 媒体换取完成后只回填地址字段，保留用户在水合期间对节点位置、尺寸和文案的修改。 */
export function mergeHydratedMedia(currentNodes: CanvasDomainNode[], hydratedNodes: CanvasDomainNode[]) {
    const hydratedById = new Map(hydratedNodes.map((node) => [node.id, node]));
    return currentNodes.map((node) => {
        const hydrated = hydratedById.get(node.id);
        if (!hydrated || hydrated === node) return node;
        if (isStoryboardNode(node) && isStoryboardNode(hydrated)) {
            return updateStoryboardNodeData(node, { assets: hydrated.storyboard.assets });
        }
        if (isVideoNode(node) && isVideoNode(hydrated)) {
            return applyCanvasNodeAttributes(node, {
                content: hydrated.content.source,
                audioReferences: hydrated.generation.audioReferences,
                subtitles: hydrated.content.subtitles,
                sourceSubtitles: hydrated.content.sourceSubtitles,
            });
        }
        if (isImageNode(node) && isImageNode(hydrated)) {
            return applyCanvasNodeAttributes(node, { content: hydrated.content.source });
        }
        if (isAudioNode(node) && isAudioNode(hydrated)) {
            return applyCanvasNodeAttributes(node, {
                content: hydrated.content.source,
                subtitles: hydrated.content.subtitles,
                sourceSubtitles: hydrated.content.sourceSubtitles,
                audioReferences: hydrated.content.audioReferences,
                ...(hydrated.content.seedAudio?.customSubtitleUrl && node.content.seedAudio
                    ? { seedAudio: { ...node.content.seedAudio, customSubtitleUrl: hydrated.content.seedAudio.customSubtitleUrl } }
                    : {}),
            });
        }
        if (isAssetCardNode(node) && isAssetCardNode(hydrated)) {
            return updateAssetCardNodeData(node, { cover: hydrated.assetCard.cover });
        }
        return node;
    });
}

export async function hydrateAssistantImages(sessions: CanvasAssistantSession[]) {
    // 会话里的附件同样并行换取地址，避免逐条串行等待。
    return Promise.all(
        sessions.map(async (session) => ({
            ...session,
            messages: await Promise.all(
                session.messages.map(async (assistantMessage) => ({
                    ...assistantMessage,
                    references: await Promise.all(
                        (assistantMessage.references || []).map(async (reference) => {
                            if (reference.storageKey) return { ...reference, dataUrl: await resolveImageUrl(reference.storageKey, reference.dataUrl) };
                            if (reference.dataUrl?.startsWith("data:image/")) {
                                const storedImage = await uploadImage(reference.dataUrl);
                                return { ...reference, dataUrl: storedImage.url, storageKey: storedImage.storageKey, objectStorage: storedImage.objectStorage };
                            }
                            return reference;
                        }),
                    ),
                })),
            ),
        })),
    );
}

export function connectionHandlesForCreatedNode(id: string, sourceHandle: ConnectionHandle, connection: Omit<CanvasConnection, "id">): CanvasConnection {
    const sourcePortId = sourceHandle.handleType === "source" ? "right" : "left";
    const createdNodeHandleId = sourceHandle.handleType === "source" ? "left" : "right";
    return {
        id,
        source: { ...connection.source, portId: sourcePortId },
        target: { ...connection.target, portId: createdNodeHandleId },
    };
}

export function createRightToLeftConnection(sourceNodeId: string, targetNodeId: string): CanvasConnection {
    return createCanvasConnection(nanoid(), sourceNodeId, targetNodeId, "right", "left");
}

export function buildGenerationConfig(config: AiConfig, node: CanvasDomainNode | undefined, mode: CanvasNodeGenerationMode): AiConfig {
    const defaultModel = mode === "image" ? config.imageModel : mode === "video" ? config.videoModel : mode === "audio" ? config.audioModel : config.textModel;
    const generation = node && (isImageNode(node) || isVideoNode(node)) ? node.generation : null;
    const savedNodeModel = node && (isAudioNode(node) || isTextNode(node)) ? node.content.model : "";
    const model = normalizeModelOptionValue(generation?.model || savedNodeModel || defaultModel || config.model || defaultConfig.model, config.channels);
    const rawImageResolution = node && isImageNode(node) ? (node.generation.resolution || "").trim().toUpperCase() : "";
    const validNodeImageResolution = IMAGE_RESOLUTIONS.includes(rawImageResolution as ImageResolution) ? rawImageResolution : "";
    return {
        ...config,
        model,
        imageModel: mode === "image" ? model : config.imageModel,
        videoModel: mode === "video" ? model : config.videoModel,
        quality: node && isImageNode(node) ? node.generation.quality || config.quality || defaultConfig.quality : config.quality || defaultConfig.quality,
        imageResolution:
            mode === "image"
                ? resolveSupportedImageResolution(
                      config.modelCosts,
                      model,
                      validNodeImageResolution || config.imageResolution || defaultConfig.imageResolution,
                  )
                : validNodeImageResolution || config.imageResolution || defaultConfig.imageResolution,
        size: generation?.size || config.size || defaultConfig.size,
        videoSeconds: node && isVideoNode(node) ? node.generation.seconds || config.videoSeconds || defaultConfig.videoSeconds : config.videoSeconds || defaultConfig.videoSeconds,
        vquality: node && isVideoNode(node) ? node.generation.quality || config.vquality || defaultConfig.vquality : config.vquality || defaultConfig.vquality,
        videoGenerationMode: node && isVideoNode(node) ? node.generation.videoGenerationMode || config.videoGenerationMode : config.videoGenerationMode,
        videoWatermark: node && isVideoNode(node) ? node.generation.watermark || config.videoWatermark || defaultConfig.videoWatermark : config.videoWatermark || defaultConfig.videoWatermark,
        count: String(
            mode === "image"
                ? isEvolinkMidjourneyModel(config, model)
                    ? 1
                    : normalizeImageGenerationCount((node && isImageNode(node) ? node.generation.count : undefined) || config.canvasImageCount || config.count || defaultConfig.count)
                : mode === "video"
                  ? normalizeVideoGenerationCount((node && isVideoNode(node) ? node.generation.count : undefined) || config.canvasVideoCount || defaultConfig.canvasVideoCount)
                  : 1,
        ),
        canvasVideoCount: String(normalizeVideoGenerationCount((node && isVideoNode(node) ? node.generation.count : undefined) || config.canvasVideoCount || defaultConfig.canvasVideoCount)),
    };
}

export function readCanvasGenerationMode(value: unknown): CanvasGenerationMode | null {
    return value === "text" || value === "image" || value === "video" ? value : null;
}

export function applyStoryboardCreditCharge(credits: CreditAmount, setCreditBalance: (creditBalance: CreditAmount) => void): void {
    if (!creditAmount(credits).isFinite() || creditAmount(credits).lessThanOrEqualTo(0)) return;
    void getWalletBalances().then((wallets) => { useTeamStore.getState().setWallets(wallets); setCreditBalance(wallets.platformBalance); }).catch((error) => console.error("刷新积分钱包失败", error));
}

/** 写入新一轮分镜结果，并清理上一轮资产批量生图状态，避免新资产显示旧任务。 */
export function replaceStoryboardGenerationResult(node: CanvasStoryboardNode, shots: CanvasStoryboardNode["storyboard"]["shots"], assets: CanvasStoryboardNode["storyboard"]["assets"]): CanvasStoryboardNode {
    const { assetGeneration: _previousAssetGeneration, ...storyboard } = node.storyboard;
    return { ...node, storyboard: { ...storyboard, shots, assets } };
}

/** 标记节点的服务端任务失败；图片批次子节点同时同步批次根相位。 */
export function markTaskNodeFailed(nodes: CanvasDomainNode[], nodeId: string, errorMessage: string): CanvasDomainNode[] {
    const target = nodes.find((node) => node.id === nodeId);
    const updated = nodes.map((node) => (node.id === nodeId ? updateCanvasNodeExecution(node, { phase: "failed", errorMessage }) : node));
    return target && isImageNode(target) && target.grouping.rootId ? synchronizeImageBatchRootExecution(updated, target.grouping.rootId) : updated;
}

/** 把已完成任务的结果回写到节点：文本写正文，图片/视频写媒体信息。 */
export function updateNodeWithTaskResult(nodes: CanvasDomainNode[], nodeId: string, completed: import("@/services/api/server-ai-task").ServerAiTask): CanvasDomainNode[] {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target) return nodes;
    if (isTextNode(target)) {
        const data = completed.resultData && typeof completed.resultData === "object" ? (completed.resultData as { content?: unknown }) : null;
        const content = typeof data?.content === "string" ? data.content : "";
        if (!content) return markTaskNodeFailed(nodes, nodeId, translate("canvas.generationCompletedWithoutContent"));
        return nodes.map((node) => (node.id === nodeId ? replaceCanvasNodeWithText(node, content, node.title, "succeeded") : node));
    }
    if (isAudioNode(target)) {
        return applyCompletedAudioTaskToCanvas(nodes, [], nodeId, completed).nodes;
    }
    const result = completed.resultData && typeof completed.resultData === "object" ? (completed.resultData as Record<string, unknown>) : null;
    const item = (result?.item as Record<string, unknown> | undefined) ?? (result?.items as Array<Record<string, unknown>> | undefined)?.[0];
    const url = item && typeof item.url === "string" ? item.url : "";
    if (!url) return markTaskNodeFailed(nodes, nodeId, translate("canvas.generationCompletedWithoutAResultURL"));
    const type = isVideoNode(target) ? "video" : "image";
    const width = (typeof item?.width === "number" && item.width) || target.frame.width;
    const height = (typeof item?.height === "number" && item.height) || target.frame.height;
    const attributes: CanvasNodeAttributes = {
        content: url,
        storageKey: typeof item?.storageKey === "string" ? item.storageKey : undefined,
        mimeType: (typeof item?.mimeType === "string" ? item.mimeType : undefined) || (type === "video" ? "video/mp4" : "image/png"),
        bytes: typeof item?.bytes === "number" ? item.bytes : undefined,
        durationMs: type === "video" && typeof item?.durationMs === "number" ? item.durationMs : undefined,
        objectStorage: item?.objectStorage && typeof item.objectStorage === "object" ? (item.objectStorage as CanvasNodeAttributes["objectStorage"]) : undefined,
        status: "success",
        progress: 100,
    };
    const updated = nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const center = { x: node.frame.position.x + node.frame.width / 2, y: node.frame.position.y + node.frame.height / 2 };
        return updateCanvasNodeFrame(
            applyCanvasNodeAttributes(node, attributes),
            { position: { x: center.x - width / 2, y: center.y - height / 2 }, width, height, naturalWidth: width, naturalHeight: height },
        );
    });
    // 图片批次子节点回写后同步批次根节点相位。
    return isImageNode(target) && target.grouping.rootId ? synchronizeImageBatchRootExecution(updated, target.grouping.rootId) : updated;
}

export function canvasError(category: string, errorMessage: string, parameter?: string): AiTaskErrorDetails {
    return {
        source: "canvas",
        category,
        stage: "frontend_tool",
        parameter,
        message: errorMessage,
        requestAccepted: false,
        safeToRetry: false,
    };
}

export function canvasGenerationResult(
    successfulNodeIds: string[],
    failures: CanvasNodeGenerationFailure[],
    actualToolArguments?: Record<string, unknown>,
    chargedCredits?: string,
): CanvasAgentToolResult {
    const successful = Array.from(new Set(successfulNodeIds));
    const hasCharged = Boolean(chargedCredits && creditAmount(chargedCredits).gt(0));
    return {
        ok: failures.length === 0,
        message: failures.length ? (successful.length ? translate("canvas.someCanvasNodesFailed") : translate("canvas.canvasNodeGenerationFailed")) : translate("canvas.canvasGenerationCompletedNodes", { value0: successful.length }),
        data: {
            successfulNodeIds: successful,
            failures,
            ...(actualToolArguments ? { actualToolArguments } : {}),
            ...(hasCharged ? { chargedCredits } : {}),
        },
    };
}

export function failedCanvasGenerationResult(nodeId: string, error: AiTaskErrorDetails, actualToolArguments?: Record<string, unknown>): CanvasAgentToolResult {
    return canvasGenerationResult([], [{ nodeId, error }], actualToolArguments);
}

export function canceledCanvasGenerationResult(): CanvasAgentToolResult {
    return { ok: false, message: translate("canvas.generationStopped"), data: { canceled: true, successfulNodeIds: [], failures: [] } };
}

export function mergeCanvasGenerationResults(results: CanvasAgentToolResult[]): CanvasAgentToolResult {
    if (results.some((result) => result.data?.canceled === true)) return canceledCanvasGenerationResult();
    const successfulNodeIds = results.flatMap((result) => (Array.isArray(result.data?.successfulNodeIds) ? result.data.successfulNodeIds.filter((value): value is string => typeof value === "string") : []));
    const failures = results.flatMap((result) =>
        Array.isArray(result.data?.failures)
            ? result.data.failures.filter((value): value is CanvasNodeGenerationFailure => Boolean(value && typeof value === "object" && typeof (value as CanvasNodeGenerationFailure).nodeId === "string" && (value as CanvasNodeGenerationFailure).error))
            : [],
    );
    const totalCharged = results.reduce((sum, result) => {
        const raw = result.data?.chargedCredits;
        if (typeof raw === "string" || typeof raw === "number") {
            return sum.add(creditAmount(raw));
        }
        return sum;
    }, creditAmount(0));
    const actualToolArguments = results.reduce<Record<string, unknown>>((combined, result) => {
        const value = result.data?.actualToolArguments;
        if (value && typeof value === "object" && !Array.isArray(value)) Object.assign(combined, value);
        return combined;
    }, {});
    return canvasGenerationResult(
        successfulNodeIds,
        failures,
        Object.keys(actualToolArguments).length ? actualToolArguments : undefined,
        totalCharged.gt(0) ? creditText(totalCharged) : undefined,
    );
}

export function withCanvasArgumentSources(result: CanvasAgentToolResult, generationOps: CanvasAgentOp[], stateOps: CanvasAgentOp[]): CanvasAgentToolResult {
    const actualToolArguments = result.data?.actualToolArguments;
    if (!actualToolArguments || typeof actualToolArguments !== "object") return result;
    const generatedNodeIds = new Set(stateOps.filter((operation) => operation.type === "add_node" && operation.id).map((operation) => operation.id as string));
    const targetNodeId = generationOps.find((operation) => operation.nodeId)?.nodeId;
    const createdNode = Boolean(targetNodeId && generatedNodeIds.has(targetNodeId));
    const addOperation = stateOps.find((operation) => operation.type === "add_node" && operation.id === targetNodeId);
    const agentFields = new Set(Object.keys(addOperation?.attributes || {}));
    if (agentFields.has("content")) agentFields.add("prompt");
    const argumentSources = Object.fromEntries(Object.keys(actualToolArguments).map((name) => [name, createdNode ? (agentFields.has(name) ? translate("canvas.generateWithAgent") : translate("canvas.systemDefault")) : translate("canvas.userConstraints")]));
    return { ...result, data: { ...result.data, argumentSources } };
}

export function canvasActualGenerationArguments(mode: CanvasNodeGenerationMode, prompt: string, config: AiConfig, forcedCount?: number): Record<string, unknown> {
    const values: Record<string, unknown> = {
        prompt,
        model: config.model,
        count: forcedCount ?? Number(config.count || 1),
    };
    if (mode === "image") {
        values.size = config.size;
        values.quality = config.quality;
        values.imageResolution = config.imageResolution;
    } else if (mode === "video") {
        values.size = config.size;
        values.seconds = config.videoSeconds;
        values.vquality = config.vquality;
        values.videoGenerationMode = config.videoGenerationMode;
        values.watermark = config.videoWatermark;
    }
    return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}

export function bindAbortSignal(signal: AbortSignal | undefined, controller: AbortController) {
    if (!signal) return () => undefined;
    const abort = () => controller.abort();
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    return () => signal.removeEventListener("abort", abort);
}

export function isGenerationCanceled(error: unknown) {
    return (error instanceof Error && (error.message === "请求已取消" || error.name === "AbortError")) || readAiTaskError(error).category === "canceled";
}

/** 在画布节点数组中更新分镜资产批量生成状态。 */
export function updateStoryboardAssetGenerationInNodes(nodes: CanvasDomainNode[], nodeId: string, updater: (state: CanvasStoryboardAssetGenerationState) => CanvasStoryboardAssetGenerationState): CanvasDomainNode[] {
    return nodes.map((node) => {
        if (node.id !== nodeId || !isStoryboardNode(node) || !node.storyboard.assetGeneration) return node;
        return updateStoryboardNodeData(node, { assetGeneration: updater(node.storyboard.assetGeneration) });
    });
}

/** 刷新后恢复分镜资产图片任务，并把成功结果回写到对应资产。 */
export async function resumeStoryboardAssetGeneration(node: CanvasStoryboardNode, setNodes: (updater: (nodes: CanvasDomainNode[]) => CanvasDomainNode[]) => void): Promise<void> {
    const state = node.storyboard.assetGeneration;
    if (!state) return;
    const taskResults = await Promise.all(
        state.selectedAssetIds.map(async (assetId) => {
            const taskId = state.taskIds[assetId];
            if (!taskId) return { assetId, ok: false, error: translate("canvas.assetImageTaskNotFoundAfterRefresh") };
            try {
                const task = await getAiTaskInfo(taskId);
                const completed = task.status === "success" ? task : await waitAiTask(taskId, { signal: new AbortController().signal });
                const image = readStoryboardAssetImage(completed);
                setNodes((nodes) =>
                    nodes.map((current) =>
                        current.id === node.id && isStoryboardNode(current) && current.storyboard.assetGeneration
                            ? updateStoryboardNodeData(current, {
                                  assets: current.storyboard.assets.map((asset) => (asset.id === assetId ? { ...asset, image } : asset)),
                                  assetGeneration: {
                                      ...current.storyboard.assetGeneration,
                                      statuses: { ...current.storyboard.assetGeneration.statuses, [assetId]: "succeeded" },
                                      progress: readStoryboardAssetGenerationProgress({ ...current.storyboard.assetGeneration, statuses: { ...current.storyboard.assetGeneration.statuses, [assetId]: "succeeded" } }),
                                      errors: Object.fromEntries(Object.entries(current.storyboard.assetGeneration.errors).filter(([id]) => id !== assetId)),
                                  },
                              })
                            : current,
                    ),
                );
                return { assetId, ok: true };
            } catch (error) {
                return { assetId, ok: false, error: error instanceof Error ? error.message : translate("canvas.failedToRestoreAssetImage") };
            }
        }),
    );

    setNodes((nodes) => {
        const currentNode = nodes.find((current): current is CanvasStoryboardNode => current.id === node.id && isStoryboardNode(current));
        const currentState = currentNode?.storyboard.assetGeneration;
        if (!currentNode || !currentState) return nodes;
        const statuses = { ...currentState.statuses };
        const errors = { ...currentState.errors };
        taskResults.forEach((result) => {
            if (result.ok) {
                statuses[result.assetId] = "succeeded";
                delete errors[result.assetId];
            } else {
                statuses[result.assetId] = "failed";
                errors[result.assetId] = result.error || translate("canvas.failedToRestoreAssetImage");
            }
        });
        const hasFailed = currentState.selectedAssetIds.some((assetId) => statuses[assetId] === "failed");
        const finishedState: CanvasStoryboardAssetGenerationState = {
            ...currentState,
            statuses,
            errors,
            phase: hasFailed ? "failed" : "succeeded",
            progress: 100,
            completedAt: new Date().toISOString(),
            errorMessage: hasFailed ? translate("canvas.someAssetImagesFailedAfterRefreshRetryFailedItems") : "",
        };
        return nodes.map((current) =>
            current.id === node.id && isStoryboardNode(current)
                ? updateCanvasNodeExecution(updateStoryboardNodeData(current, { assetGeneration: finishedState }), {
                      phase: hasFailed ? "failed" : "succeeded",
                      progress: 100,
                      errorMessage: finishedState.errorMessage,
                      completedAt: finishedState.completedAt,
                  })
                : current,
        );
    });
}

export type StoryboardScriptSource = { ok: true; scriptContent: string; node: CanvasTextNode } | { ok: false; error: string };

/** 读取分镜节点唯一关联的剧本文本节点。 */
export function findStoryboardScriptSource(storyboardNodeId: string, nodes: CanvasDomainNode[], connections: CanvasConnection[]): StoryboardScriptSource {
    const sourceNodeIds = Array.from(new Set(connections.filter((connection) => connection.target.nodeId === storyboardNodeId).map((connection) => connection.source.nodeId)));
    if (sourceNodeIds.length !== 1) {
        return { ok: false, error: translate("canvas.aStoryboardMustReferenceExactlyOneScriptTextNode") };
    }
    const sourceNode = nodes.find((node) => node.id === sourceNodeIds[0]);
    if (!sourceNode || !isTextNode(sourceNode)) {
        return { ok: false, error: translate("canvas.storyboardSourceMustBeAScriptTextNode") };
    }
    const scriptContent = sourceNode.content.text.trim();
    if (!scriptContent) {
        return { ok: false, error: translate("canvas.scriptIsEmptyEnterItInTheSourceText") };
    }
    return { ok: true, scriptContent, node: sourceNode };
}

/** 从当前参与合成的镜头中提取实际关联资产，未关联资产不会参与提示词合成。 */
export function collectStoryboardCompositionAssets(shots: CanvasStoryboardShot[], assets: CanvasStoryboardAsset[]): CanvasStoryboardAsset[] {
    const associatedAssetIds = new Set<string>();
    for (const shot of shots) {
        if (!Array.isArray(shot.assetIds)) continue;
        for (const assetId of shot.assetIds) associatedAssetIds.add(assetId);
    }
    return assets.filter((asset) => associatedAssetIds.has(asset.id));
}

/** 校验用户编辑后的镜头与关联资产，避免在请求前产生无效扣费。 */
export function validateStoryboardComposition(shots: CanvasStoryboardShot[], assets: CanvasStoryboardAsset[]): string | null {
    if (!shots.length) return translate("canvas.atLeastOneShotIsRequiredToComposePrompts");
    if (shots.length > 100) return translate("canvas.atMost100Shots");

    if (assets.length > 300) return translate("canvas.atMost300Assets");
    const assetIds = new Set<string>();
    const assetKinds = new Set(["character", "scene", "prop"]);
    for (const asset of assets) {
        if (!asset.id.trim() || !assetIds.add(asset.id)) return translate("canvas.invalidOrDuplicateAssetID");
        if (!assetKinds.has(asset.kind)) return translate("canvas.assetCategoryMustBeCharacterSceneOrProp");
        if (!asset.name.trim()) return translate("canvas.nameLinkedAssetsBeforeComposingPrompts");
    }

    const shotIds = new Set<string>();
    const shotNumbers = new Set<number>();
    const shotSizes = new Set(STORYBOARD_SHOT_SIZES.map((item) => item.value));
    for (const [index, shot] of shots.entries()) {
        const row = index + 1;
        if (!shot.id.trim() || !shotIds.add(shot.id)) return translate("canvas.invalidOrDuplicateIDForShot", { value0: row });
        if (!Number.isInteger(shot.shotNumber) || shot.shotNumber < 1 || !shotNumbers.add(shot.shotNumber)) return translate("canvas.shotNumberMustBeAUniquePositiveInteger", { value0: row });
        if (!Number.isInteger(shot.durationSeconds) || shot.durationSeconds < 1 || shot.durationSeconds > 600) return translate("canvas.shotDurationMustBeAnIntegerFrom1To", { value0: row });
        if (!shot.visualDescription.trim()) return translate("canvas.enterVisualDescriptionForShot", { value0: row });
        if (!shotSizes.has(shot.shotSize)) return translate("canvas.invalidShotSizeForShot", { value0: row });
        if (!Array.isArray(shot.assetIds)) return translate("canvas.invalidLinkedAssetsForShot", { value0: row });
        const shotAssetIds = new Set<string>();
        for (const assetId of shot.assetIds) {
            if (!assetId.trim() || !shotAssetIds.add(assetId)) return translate("canvas.invalidOrDuplicateLinkedAssetIDForShot", { value0: row });
            if (!assetIds.has(assetId)) return translate("canvas.shotReferencesAMissingAsset", { value0: row });
        }
    }
    return null;
}

export function sourceNodeReferenceImages(node: CanvasDomainNode | null, assets?: readonly Asset[]): ReferenceImage[] {
    if (node && isAssetCardNode(node)) {
        const cover = resolveAssetCardSnapshot(node, assets).portraitCover;
        if (!cover?.source) return [];
        return [
            {
                id: node.id,
                name: `${node.title || node.id}.png`,
                type: cover.mimeType || "image/png",
                dataUrl: cover.source,
                storageKey: cover.storageKey,
                objectStorage: cover.objectStorage,
            },
        ];
    }
    if (!node || !isImageNode(node) || !node.content.source) return [];
    return [
        {
            id: node.id,
            name: `${node.title || node.id}.png`,
            type: node.content.mimeType || "image/png",
            dataUrl: node.content.source,
            storageKey: node.content.storageKey,
            objectStorage: node.content.objectStorage,
        },
    ];
}

export function buildAssetCardDataFromPayload(payload: InsertAssetPayload, fallbackLibrary: AssetLibrary): CanvasAssetCardData {
    const library = payload.library || fallbackLibrary;
    const libraryImage =
        library === "character"
            ? firstCharacterPortrait(payload.characterProfile)
            : library === "item"
              ? firstItemCover(payload.itemProfile)
              : firstSceneCover(payload.sceneProfile);
    const cover =
        payload.kind === "image"
            ? {
                  source: payload.dataUrl,
                  storageKey: payload.storageKey,
                  mimeType: payload.mimeType,
                  objectStorage: payload.objectStorage,
              }
            : libraryImage?.dataUrl
              ? {
                    source: libraryImage.dataUrl,
                    storageKey: libraryImage.storageKey,
                    mimeType: libraryImage.mimeType,
                    bytes: libraryImage.bytes,
                    objectStorage: libraryImage.objectStorage,
                }
              : undefined;
    return {
        assetId: payload.assetId || "",
        library,
        note: payload.note ?? (payload.kind === "text" ? payload.content : undefined),
        tags: payload.tags || [],
        cover,
        characterProfile: payload.characterProfile,
        itemProfile: payload.itemProfile,
        sceneProfile: payload.sceneProfile,
    };
}

export function resolveAssetForCardNode(node: CanvasAssetCardNode, assets: readonly Asset[]): Asset {
    const live = node.assetCard.assetId ? assets.find((item) => item.id === node.assetCard.assetId) : undefined;
    if (live) {
        return { ...live, title: node.title || live.title };
    }
    const { assetId, library, note, tags, cover, characterProfile, itemProfile, sceneProfile } = node.assetCard;
    const now = new Date().toISOString();
    const base = {
        id: assetId || node.id,
        title: node.title || translate(canvasAssetCardLabelKey(library)),
        coverUrl: cover?.source || "",
        tags: tags || [],
        note,
        library,
        characterProfile,
        itemProfile,
        sceneProfile,
        createdAt: now,
        updatedAt: now,
    };
    if (cover?.source) {
        return {
            ...base,
            kind: "image",
            data: {
                dataUrl: cover.source,
                storageKey: cover.storageKey,
                width: node.frame.naturalWidth || 0,
                height: node.frame.naturalHeight || 0,
                bytes: cover.bytes || 0,
                mimeType: cover.mimeType || "image/png",
                objectStorage: cover.objectStorage,
            },
        };
    }
    return {
        ...base,
        kind: "text",
        data: { content: note || base.title },
    };
}

export function uniqueReferenceImages(images: ReferenceImage[]) {
    const used = new Set<string>();
    return images.filter((image) => {
        const key = image.storageKey || image.dataUrl || image.id;
        if (used.has(key)) return false;
        used.add(key);
        return true;
    });
}

export function replaceCanvasNodeWithText(node: CanvasDomainNode, content: string, title: string, phase: "running" | "succeeded"): CanvasDomainNode {
    if (isTextNode(node)) {
        return applyCanvasNodeAttributes({ ...node, title }, { content, status: phase === "running" ? "loading" : "success", errorDetails: "" });
    }
    const replacement = createCanvasNode("text", { x: 0, y: 0 }, { content, status: phase === "running" ? "loading" : "success" });
    return updateCanvasNodeFrame({ ...replacement, id: node.id, title }, node.frame);
}
