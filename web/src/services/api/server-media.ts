"use client";

import { translateMessage as translate } from "@/features/locale/translate";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { type ApiResponse, appendFormValue, requestServer, serverFetch, serverGet, serverPost } from "@/services/api/server-request";

export type ServerMediaInput = {
    kind: string;
    storageKey?: string;
    sourceUrl?: string;
    mimeType?: string;
    bytes?: number;
    width?: number;
    height?: number;
    durationMs?: number;
    metadata?: unknown;
    /** 为 true 时服务端按高质量策略压缩图片，技能封面上传使用。 */
    compress?: boolean;
};

export type ServerMediaInfo = {
    storageKey: string;
    url: string;
    sourceUrl?: string;
    bytes: number;
    mimeType: string;
    width?: number;
    height?: number;
    durationMs?: number;
    objectStorage?: ObjectStorageFile;
    /** 私有存储桶预签名地址的到期时间，公开地址或远程链接为空 */
    expiresAt?: string;
};

export type ServerMediaAccessItem = {
    storageKey: string;
    url: string;
    expiresAt?: string;
};

export async function listCanvasProjects<T>() {
    const data = await serverGet<{ projects: T[] }>("/canvas/listProjects");
    return data.projects || [];
}

export async function getCanvasProject<T>(id: string) {
    const data = await serverPost<{ project: T }>("/canvas/getProject", { id });
    return data.project;
}

export function saveCanvasProject(project: unknown) {
    return serverPost<{ revision?: number }>("/canvas/saveProject", { project });
}

export function deleteCanvasProjects(ids: string[]) {
    return serverPost("/canvas/deleteProjects", { ids });
}

export async function listAssets<T>() {
    const data = await serverGet<{ assets: T[] }>("/assets/listAssets");
    return data.assets || [];
}

export function saveAsset(asset: unknown) {
    return serverPost("/assets/saveAsset", { asset });
}

export function deleteAsset(ids: string[]) {
    return serverPost("/assets/deleteAsset", { ids });
}

export type ServerGenerationLogPage<T> = { logs: T[]; hasMore: boolean };

/** 按页读取生成记录，服务端固定每页最多返回15条。 */
export function listGenerationLogs<T>(logType: "image" | "video", page = 1) {
    return serverGet<ServerGenerationLogPage<T>>(`/generationLogs/listGenerationLogs?logType=${encodeURIComponent(logType)}&page=${page}`);
}

export type ServerAgentSessionHistoryMessage = {
    id: string;
    role: "user" | "assistant";
    text: string;
    /** 附加信息 JSON，短剧用它渲染产物卡片，其它入口为空。 */
    meta?: string | null;
    /** 消息创建时间，用于对话里的时间行。 */
    createdAt?: string | null;
};

/** 按当前用户和团队读取历史对话正文。 */
export function getAgentSessionHistory(sessionId: string) {
    return serverGet<ServerAgentSessionHistoryMessage[]>(`/ai/agent/getSessionHistory?sessionId=${encodeURIComponent(sessionId)}`);
}

export function saveGenerationLog(logType: "image" | "video", log: unknown) {
    return serverPost("/generationLogs/saveGenerationLog", { logType, log });
}

export function renameGenerationLogTitle(id: string, title: string) {
    return serverPost("/generationLogs/renameGenerationLogTitle", { id, title });
}

export function deleteGenerationLogs(ids: string[], storageKeys: string[] = []) {
    return serverPost("/generationLogs/deleteGenerationLogs", { ids, storageKeys: [...new Set(storageKeys)] });
}

export function markGenerationLogViewed(id: string) {
    return serverPost("/generationLogs/markGenerationLogViewed", { id });
}

export function registerRemoteMedia(input: ServerMediaInput) {
    return serverPost<ServerMediaInfo>("/media/registerRemoteMedia", input);
}

export function getServerMediaInfo(storageKey: string) {
    return serverPost<ServerMediaInfo>("/media/getMediaInfo", { storageKey });
}

/** 获取媒体最新附件下载签名地址，浏览器可直接从对象存储流式下载。 */
export function getServerMediaDownloadUrl(storageKey: string) {
    return serverPost<ServerMediaAccessItem>("/media/getDownloadUrl", { storageKey });
}

/** 批量换取媒体临时读地址，避免画布和列表逐个请求。 */
export function batchGetServerMediaAccess(storageKeys: string[]) {
    return serverPost<{ items: ServerMediaAccessItem[] }>("/media/batchAccess", { storageKeys });
}

/** 批量换取任务列表缩略图地址。支持的对象存储会在读取时把长边缩到 160 像素。 */
export function batchGetServerListThumbnailAccess(storageKeys: string[]) {
    return serverPost<{ items: ServerMediaAccessItem[] }>("/media/batchListThumbnailAccess", { storageKeys });
}

/** 批量换取资产卡片封面地址。支持的对象存储会在读取时把长边缩到 960 像素。 */
export function batchGetServerCardCoverAccess(storageKeys: string[]) {
    return serverPost<{ items: ServerMediaAccessItem[] }>("/media/batchCardCoverAccess", { storageKeys });
}

/** 批量换取视频生成结果的封面地址。历史视频没有封面时地址为空。 */
export function batchGetServerVideoCoverAccess(storageKeys: string[]) {
    return serverPost<{ items: ServerMediaAccessItem[] }>("/media/batchVideoCoverAccess", { storageKeys });
}

/** 关联浏览器截取并上传的视频封面。 */
export function saveServerVideoCover(videoStorageKey: string, file: Blob) {
    const formData = new FormData();
    formData.set("storageKey", videoStorageKey);
    formData.set("file", file, "video-cover.jpg");
    return serverFetch<boolean>("/media/saveVideoCover", { method: "POST", body: formData });
}

/** 媒体流式下载超过允许上限时抛出的错误。 */
export class MediaSizeLimitError extends Error {
    readonly maxBytes: number;
    readonly actualBytes: number;

    constructor(maxBytes: number, actualBytes: number, message?: string) {
        super(message || `下载文件大小超出上限（${actualBytes} / ${maxBytes} 字节）`);
        this.name = "MediaSizeLimitError";
        this.maxBytes = maxBytes;
        this.actualBytes = actualBytes;
    }
}

/** 按字节上限流式读取响应体，支持在响应头或分块读取阶段立即中止。 */
export async function readResponseBlobWithLimit(response: Response, maxBytes?: number, signal?: AbortSignal): Promise<Blob> {
    if (signal?.aborted) {
        throw new DOMException("下载已取消", "AbortError");
    }
    const limit = typeof maxBytes === "number" && Number.isFinite(maxBytes) ? Math.max(0, maxBytes) : undefined;
    if (limit !== undefined) {
        const contentLengthHeader = response.headers.get("content-length");
        const contentLength = contentLengthHeader ? Number(contentLengthHeader) : Number.NaN;
        if (Number.isFinite(contentLength) && contentLength > limit) {
            void response.body?.cancel();
            throw new MediaSizeLimitError(limit, contentLength);
        }
    }
    if (!response.body) {
        const blob = await response.blob();
        if (signal?.aborted) {
            throw new DOMException("下载已取消", "AbortError");
        }
        if (limit !== undefined && blob.size > limit) {
            throw new MediaSizeLimitError(limit, blob.size);
        }
        return blob;
    }
    const reader = response.body.getReader();
    const cancelOnAbort = () => {
        void reader.cancel().catch(() => undefined);
    };
    signal?.addEventListener("abort", cancelOnAbort, { once: true });
    const chunks: BlobPart[] = [];
    let totalBytes = 0;
    try {
        while (true) {
            if (signal?.aborted) {
                await reader.cancel().catch(() => undefined);
                throw new DOMException("下载已取消", "AbortError");
            }
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            totalBytes += value.byteLength;
            if (limit !== undefined && totalBytes > limit) {
                await reader.cancel().catch(() => undefined);
                throw new MediaSizeLimitError(limit, totalBytes);
            }
            chunks.push(value.slice());
        }
    } finally {
        signal?.removeEventListener("abort", cancelOnAbort);
    }
    if (signal?.aborted) {
        throw new DOMException("下载已取消", "AbortError");
    }
    const contentType = response.headers.get("content-type") || undefined;
    return new Blob(chunks, contentType ? { type: contentType } : undefined);
}

export async function downloadServerMedia(storageKey: string, signal?: AbortSignal, options?: { maxBytes?: number }) {
    const response = await requestServer("/media/downloadMedia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storageKey }),
        signal,
    });
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as ApiResponse<never> | null;
        throw new Error(payload?.msg || translate("common.downloadFailed", { value0: response.status }));
    }
    return readResponseBlobWithLimit(response, options?.maxBytes, signal);
}

/** 流式读取已完成的分镜导出视频。 */
export async function downloadComicDramaExportVideo(taskId: string): Promise<Blob> {
    const response = await requestServer("/comicDrama/downloadExportVideo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
    });
    if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as ApiResponse<never> | null;
        throw new Error(payload?.msg || `下载失败：${response.status}`);
    }
    return response.blob();
}

export function uploadRemoteMediaToObjectStorage(storageKey: string) {
    return serverPost<ServerMediaInfo>("/media/uploadRemoteMediaToObjectStorage", { storageKey });
}

export function deleteServerMedia(storageKeys: string[]) {
    return serverPost("/media/deleteMedia", { storageKeys });
}

export function uploadServerMedia(file: Blob, input: ServerMediaInput, fileName = "file") {
    const formData = new FormData();
    formData.set("file", file, fileName);
    formData.set("kind", input.kind);
    appendFormValue(formData, "storageKey", input.storageKey);
    appendFormValue(formData, "mimeType", input.mimeType);
    appendFormValue(formData, "width", input.width);
    appendFormValue(formData, "height", input.height);
    appendFormValue(formData, "durationMs", input.durationMs);
    if (input.compress) formData.set("compress", "true");
    if (input.metadata !== undefined) formData.set("metadata", JSON.stringify(input.metadata));
    return serverFetch<ServerMediaInfo>("/media/uploadMedia", { method: "POST", body: formData });
}
