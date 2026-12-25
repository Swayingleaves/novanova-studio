
import { translateMessage as translate } from "@/features/locale/translate";
import { uploadMediaFile, type UploadedFile } from "@/features/storage/services/file-storage";
import { boolConfig } from "@/features/generation/lib/seedance-video";
import { createAiTask, getAiTaskInfo, waitAiTask, type ServerAiTask, type ServerAiTaskMediaReference, type ServerGenerationSource } from "@/services/api/server-ai-task";
import { type GenerationStyleSnapshot } from "@/services/api/server-content";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import { readVideoGenerationConstraintIssue } from "@/features/generation/lib/video-generation-constraints";
import { videoAudioParameter } from "@/features/generation/lib/video-audio";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/features/generation/types/media";

type RequestOptions = {
    audioReferences?: ReferenceAudio[];
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
    onTaskCreated?: (taskId: string) => void;
    generationSource?: ServerGenerationSource;
    generationStyleIds?: number[];
    generationStyleSnapshots?: GenerationStyleSnapshot[];
};

export type VideoGenerationResult = {
    blob?: Blob;
    url?: string;
    sourceUrl?: string;
    mimeType?: string;
    uploadedFile?: UploadedFile;
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    chargedCredits?: string;
};

export type VideoGenerationTask = {
    id: string;
    provider: "server";
    model: string;
};

export type VideoGenerationTaskState = { status: "pending" } | { status: "completed"; result: VideoGenerationResult } | { status: "failed"; error: string };

/**
 * 创建视频生成任务并等待服务端任务完成。
 *
 * 服务端负责模式、素材、分辨率、时长和积分校验，前端不再直连任何视频供应商。
 */
export async function requestVideoGeneration(config: AiConfig, prompt: string, references: ReferenceImage[] = [], videoReferences: ReferenceVideo[] = [], generationSource: ServerGenerationSource, options?: RequestOptions): Promise<VideoGenerationResult> {
    if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const task = await createServerVideoTask(config, prompt, references, videoReferences, generationSource, options);
    options?.onTaskCreated?.(task.id);
    const completed = await waitAiTask(task.id, {
        signal: options?.signal,
        onProgress: options?.onProgress ? (current) => options.onProgress?.(current.progress) : undefined,
    });
    return videoResultFromTask(completed);
}

/**
 * 创建可由旧轮询流程继续消费的视频任务。
 *
 * 该兼容入口同样只创建服务端任务，避免绕过统一报价和扣费逻辑。
 */
export async function createVideoGenerationTask(config: AiConfig, prompt: string, references: ReferenceImage[] = [], videoReferences: ReferenceVideo[] = [], options?: RequestOptions): Promise<VideoGenerationTask> {
    if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const task = await createServerVideoTask(config, prompt, references, videoReferences, options?.generationSource || "videoPage", options);
    options?.onTaskCreated?.(task.id);
    return { id: task.id, provider: "server", model: task.model };
}

/**
 * 查询服务端视频任务状态。
 *
 * 轮询结果与直接等待入口使用同一结果解析，保证重试和历史任务不会重新调用供应商。
 */
export async function pollVideoGenerationTask(_config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const current = await getAiTaskInfo(task.id);
    options?.onProgress?.(current.progress);
    if (current.status === "pending" || current.status === "running") return { status: "pending" };
    if (current.status !== "success") return { status: "failed", error: current.errorMessage || translate("generation.videoGenerationFailed") };
    try {
        return { status: "completed", result: videoResultFromTask(current) };
    } catch (error) {
        return { status: "failed", error: error instanceof Error ? error.message : translate("generation.videoTaskReturnedNoResult") };
    }
}

export async function storeGeneratedVideo(result: VideoGenerationResult): Promise<UploadedFile> {
    if (result.uploadedFile) return result.uploadedFile;
    if (result.blob) {
        const file = await uploadMediaFile(result.blob, "video");
        videoApiLog(translate("generation.videoSavedToServerMediaLibrary"), summarizeUploadedFile(file));
        return file;
    }
    if (result.url) {
        const file = await uploadMediaFile(result.url, "video", { mimeType: result.mimeType || "video/mp4" });
        videoApiLog(translate("generation.remoteVideoRegisteredInMediaLibrary"), { 地址: safeLogUrl(result.url), 媒体类型: result.mimeType || file.mimeType });
        return { ...file, mimeType: result.mimeType || file.mimeType };
    }
    throw new Error(translate("generation.videoAPIReturnedNoPlayableVideo"));
}

async function createServerVideoTask(config: AiConfig, prompt: string, references: ReferenceImage[], videoReferences: ReferenceVideo[], generationSource: ServerGenerationSource, options?: RequestOptions): Promise<ServerAiTask> {
    const selectedModel = (config.videoModel || config.model).trim();
    const constraintIssue = readVideoGenerationConstraintIssue({ config, model: selectedModel, imageCount: references.length,
        videoCount: videoReferences.length, audioCount: options?.audioReferences?.length || 0 });
    if (constraintIssue) throw new Error(constraintIssue);
    const audioReferences = (options?.audioReferences || []).map(toServerMediaReference);
    console.info("[视频生成] 组装参考素材", {
        图片数量: references.length,
        视频数量: videoReferences.length,
        音频数量: audioReferences.length,
        音频存储键: audioReferences.map((reference) => reference.storageKey || "未提供"),
    });
    return createAiTask({
        taskType: "video",
        prompt,
        model: selectedModel,
        parameters: {
            seconds: config.videoSeconds,
            size: config.size,
            resolution: config.vquality,
            watermark: boolConfig(config.videoWatermark, false),
            // 只有能开关声音的模型才带，其余按模型默认
            ...videoAudioParameter(config, selectedModel),
        },
        references: references.map((reference, index) => ({ ...toServerImageReference(reference),
            ...(config.videoGenerationMode === "first-last-frame-to-video" ? { role: index === 0 ? "first_frame" : "last_frame" } : {}) })),
        audioReferences,
        videoReferences: videoReferences.map(toServerMediaReference),
        generationSource,
        generationStyleIds: options?.generationStyleIds,
        generationStyleSnapshots: options?.generationStyleSnapshots,
        // 空模式交由服务端按引用素材归一化，携带音频时默认进入全能参考。
        videoGenerationMode: config.videoGenerationMode || undefined,
    });
}

function videoResultFromTask(task: ServerAiTask): VideoGenerationResult {
    const item = readTaskResultItem(task.resultData);
    if (!item?.url) throw new Error(translate("generation.videoTaskReturnedNoResult"));
    return {
        url: item.url,
        sourceUrl: item.sourceUrl,
        mimeType: item.mimeType || "video/mp4",
        generationStyleSnapshots: readGenerationStyleSnapshots(task.requestData),
        chargedCredits: readTaskChargedCredits(task.requestData),
        uploadedFile: {
            url: item.url,
            sourceUrl: item.sourceUrl,
            storageKey: item.storageKey || "",
            bytes: item.bytes || 0,
            mimeType: item.mimeType || "video/mp4",
            width: item.width,
            height: item.height,
            durationMs: item.durationMs,
            objectStorage: item.objectStorage,
        },
    };
}

function readGenerationStyleSnapshots(value: unknown): GenerationStyleSnapshot[] {
    if (!value || typeof value !== "object") return [];
    const snapshots = (value as { generationStyleSnapshots?: unknown }).generationStyleSnapshots;
    return Array.isArray(snapshots) ? (snapshots as GenerationStyleSnapshot[]) : [];
}

function readTaskChargedCredits(value: unknown): string | undefined {
    if (!value || typeof value !== "object") return undefined;
    const record = value as { chargedCredits?: unknown; videoBilling?: { chargedCredits?: unknown } };
    const raw = record.chargedCredits ?? record.videoBilling?.chargedCredits;
    if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
    return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function toServerImageReference(image: ReferenceImage): ServerAiTaskMediaReference {
    return {
        id: image.id,
        name: image.name,
        mimeType: image.type,
        storageKey: image.storageKey,
        url: image.objectStorage?.url || image.url || (/^https?:\/\//i.test(image.dataUrl || "") ? image.dataUrl : undefined),
    };
}

function toServerMediaReference(item: ReferenceVideo | ReferenceAudio): ServerAiTaskMediaReference {
    return {
        id: item.id,
        name: item.name,
        mimeType: item.type,
        storageKey: item.storageKey,
        url: item.objectStorage?.url || item.url,
        ...("trimStartMs" in item && item.trimStartMs !== undefined ? { trimStartMs: item.trimStartMs } : {}),
        ...("trimEndMs" in item && item.trimEndMs !== undefined ? { trimEndMs: item.trimEndMs } : {}),
    };
}

function readTaskResultItem(resultData: unknown): UploadedFile | null {
    if (!resultData || typeof resultData !== "object") return null;
    const value = resultData as { item?: unknown; items?: unknown };
    const item = value.item || (Array.isArray(value.items) ? value.items[0] : null);
    if (!item || typeof item !== "object" || typeof (item as { url?: unknown }).url !== "string") return null;
    return item as UploadedFile;
}

function videoApiLog(message: string, detail?: unknown) {
    console.log(`[视频生成] ${message}`, detail ?? {});
}

function summarizeUploadedFile(file: UploadedFile) {
    return {
        存储键: file.storageKey,
        字节数: file.bytes,
        媒体类型: file.mimeType,
        宽度: file.width,
        高度: file.height,
        时长毫秒: file.durationMs,
    };
}

function safeLogUrl(value: string) {
    try {
        const url = new URL(value);
        url.username = "";
        url.password = "";
        url.search = "";
        url.hash = "";
        return url.toString();
    } catch {
        return value.split("?")[0].split("#")[0];
    }
}
