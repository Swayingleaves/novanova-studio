import type { WatermarkSettings } from "@/features/watermark/lib/watermark-settings";
import {
    buildBatchDownloadArchiveName,
    CANVAS_BATCH_DOWNLOAD_CONCURRENCY,
    CANVAS_BATCH_DOWNLOAD_MAX_BYTES,
    dedupeBatchDownloadFileName,
    estimateBatchDownloadBytes,
    inferCanvasNodeDownloadExtension,
    sanitizeBatchDownloadStem,
    type CanvasBatchDownloadableNode,
} from "../domain/canvas-selection-batch.ts";
import { isAudioNode, isImageNode, isScriptNode, isTextNode } from "../domain/canvas-node.ts";
import { audioNodeTrimRange, isAudioNodeTrimmed } from "../utils/audio-trim.ts";

/** 批量下载超过大小上限时抛出的错误。 */
export class CanvasBatchDownloadSizeLimitError extends Error {
    readonly maxBytes: number;
    readonly actualBytes: number;
    readonly stage: "estimate" | "stream";

    constructor(maxBytes: number, actualBytes: number, stage: "estimate" | "stream", message?: string) {
        super(message || `批量下载体积超出上限（${actualBytes} / ${maxBytes} 字节，阶段：${stage}）`);
        this.name = "CanvasBatchDownloadSizeLimitError";
        this.maxBytes = maxBytes;
        this.actualBytes = actualBytes;
        this.stage = stage;
    }
}

export type CanvasBatchDownloadProgress =
    | { phase: "preparing"; completed: number; total: number }
    | { phase: "downloading"; completed: number; total: number }
    | { phase: "packing"; completed: number; total: number };

export type CanvasBatchDownloadFailureItem = {
    nodeId: string;
    title: string;
    error: unknown;
};

export type CanvasBatchDownloadResult =
    | { status: "empty" }
    | { status: "aborted" }
    | { status: "size_limit_exceeded"; stage: "estimate" | "stream"; actualBytes: number; maxBytes: number }
    | {
          status: "completed";
          zipFileName: string;
          succeededCount: number;
          failedItems: CanvasBatchDownloadFailureItem[];
          totalBytes: number;
      };

export type CanvasBatchDownloadInput = {
    nodes: readonly CanvasBatchDownloadableNode[];
    canvasTitle?: string;
    defaultCanvasTitle: string;
    archiveSuffix: string;
    defaultFileNames: {
        text: string;
        script: string;
        image: string;
        video: string;
        audio: string;
    };
    maxBytes?: number;
    concurrency?: number;
    signal?: AbortSignal;
    now?: Date;
    onProgress?: (progress: CanvasBatchDownloadProgress) => void;
};

export type CanvasBatchDownloadZipEntry = { name: string; data: BlobPart };

export type CanvasBatchDownloadDependencies = {
    requestWatermarkChoice: () => Promise<WatermarkSettings>;
    fetchMediaBlob: (
        media: { storageKey?: string; dataUrl?: string; url?: string },
        options: { signal: AbortSignal; maxBytes: number },
    ) => Promise<Blob>;
    applyWatermark: (blob: Blob) => Promise<Blob>;
    clipAudio: (blob: Blob, startMs: number, endMs: number) => Promise<{ blob: Blob; durationMs: number; mimeType: string }>;
    createZip: (entries: CanvasBatchDownloadZipEntry[]) => Promise<Blob>;
    saveFile: (blob: Blob, fileName: string) => void;
};

type StagedEntry = {
    index: number;
    fileName: string;
    blob: Blob;
};

function isAbortLikeError(error: unknown): boolean {
    return (
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError")
    );
}

function readMediaSizeLimitActualBytes(error: unknown): number | null {
    if (!error || typeof error !== "object") return null;
    const candidate = error as { name?: unknown; actualBytes?: unknown };
    if (candidate.name !== "MediaSizeLimitError") return null;
    return typeof candidate.actualBytes === "number" && Number.isFinite(candidate.actualBytes) ? candidate.actualBytes : 0;
}

function resolveDefaultStem(
    node: CanvasBatchDownloadableNode,
    defaultFileNames: CanvasBatchDownloadInput["defaultFileNames"],
): string {
    if (isTextNode(node)) return defaultFileNames.text;
    if (isScriptNode(node)) return defaultFileNames.script;
    if (isImageNode(node)) return defaultFileNames.image;
    if (isAudioNode(node)) return defaultFileNames.audio;
    return defaultFileNames.video;
}

/** 可测试的批量下载编排器：阶段 1 预估快拒、按需单次水印确认、3 路并发流式拉取与实时熔断、确定性排序打包。 */
export async function runCanvasBatchDownload(
    input: CanvasBatchDownloadInput,
    deps: CanvasBatchDownloadDependencies,
): Promise<CanvasBatchDownloadResult> {
    const nodes = input.nodes;
    if (!nodes.length) return { status: "empty" };

    const maxBytes = input.maxBytes ?? CANVAS_BATCH_DOWNLOAD_MAX_BYTES;
    const concurrency = Math.max(1, Math.floor(input.concurrency ?? CANVAS_BATCH_DOWNLOAD_CONCURRENCY));
    const externalSignal = input.signal;

    // 阶段 1：预估总字节数，超限则零网络请求、零水印弹窗快速拒绝。
    const estimatedBytes = estimateBatchDownloadBytes(nodes);
    if (estimatedBytes > maxBytes) {
        return { status: "size_limit_exceeded", stage: "estimate", actualBytes: estimatedBytes, maxBytes };
    }

    if (externalSignal?.aborted) {
        return { status: "aborted" };
    }

    const hasImage = nodes.some(isImageNode);
    const watermark = hasImage ? await deps.requestWatermarkChoice() : null;
    if (externalSignal?.aborted) {
        return { status: "aborted" };
    }

    const batchController = new AbortController();
    const forwardAbort = () => batchController.abort(externalSignal?.reason);
    externalSignal?.addEventListener("abort", forwardAbort, { once: true });

    const total = nodes.length;
    let completed = 0;
    let accumulatedBytes = 0;
    let sizeLimitError: CanvasBatchDownloadSizeLimitError | null = null;
    const stagedEntries: StagedEntry[] = [];
    const failedItems: CanvasBatchDownloadFailureItem[] = [];

    const recordSizeLimit = (actualBytes: number) => {
        if (!sizeLimitError) {
            sizeLimitError = new CanvasBatchDownloadSizeLimitError(maxBytes, actualBytes, "stream");
        }
        if (!batchController.signal.aborted) {
            batchController.abort(sizeLimitError);
        }
    };

    const reportProgress = () => {
        input.onProgress?.({ phase: "downloading", completed, total });
    };

    try {
        input.onProgress?.({ phase: "preparing", completed: 0, total });

        const mediaTasks: Array<{ index: number; node: Exclude<CanvasBatchDownloadableNode, { kind: "text" | "script" }> }> = [];

        // 先同步构建文本与剧本条目并累计真实字节数。
        for (let index = 0; index < nodes.length; index += 1) {
            if (batchController.signal.aborted) break;
            const node = nodes[index];
            if (isTextNode(node) || isScriptNode(node)) {
                const rawText = isTextNode(node) ? node.content.text : node.content.markdown;
                const mimeType = isTextNode(node) ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8";
                const blob = new Blob([rawText], { type: mimeType });
                const nextTotal = accumulatedBytes + blob.size;
                if (nextTotal > maxBytes) {
                    recordSizeLimit(nextTotal);
                    break;
                }
                accumulatedBytes = nextTotal;
                const stem = sanitizeBatchDownloadStem(node.title, resolveDefaultStem(node, input.defaultFileNames));
                const extension = inferCanvasNodeDownloadExtension(node);
                stagedEntries.push({ index, fileName: `${stem}.${extension}`, blob });
                completed += 1;
                reportProgress();
                continue;
            }
            mediaTasks.push({ index, node });
        }

        if (!batchController.signal.aborted && mediaTasks.length > 0) {
            let nextTaskCursor = 0;
            const workerCount = Math.min(concurrency, mediaTasks.length);

            const runWorker = async () => {
                while (true) {
                    if (batchController.signal.aborted) return;
                    const taskIndex = nextTaskCursor;
                    nextTaskCursor += 1;
                    if (taskIndex >= mediaTasks.length) return;
                    const { index, node } = mediaTasks[taskIndex];
                    const source = node.content.source?.trim() || "";
                    const mediaInput = {
                        storageKey: node.content.storageKey,
                        dataUrl: source.startsWith("data:") ? source : undefined,
                        url: source && !source.startsWith("data:") ? source : undefined,
                    };
                    const remainingBytes = Math.max(0, maxBytes - accumulatedBytes);
                    let rawBlob: Blob;
                    try {
                        rawBlob = await deps.fetchMediaBlob(mediaInput, {
                            signal: batchController.signal,
                            maxBytes: remainingBytes,
                        });
                    } catch (error) {
                        const mediaActualBytes = readMediaSizeLimitActualBytes(error);
                        if (mediaActualBytes !== null) {
                            // 将单文件流式超限升级为整包超限并立即熔断，绝不吞入 failedItems。
                            recordSizeLimit(accumulatedBytes + mediaActualBytes);
                            return;
                        }
                        if (isAbortLikeError(error) || batchController.signal.aborted) {
                            return;
                        }
                        failedItems.push({ nodeId: node.id, title: node.title || "", error });
                        completed += 1;
                        reportProgress();
                        continue;
                    }

                    if (batchController.signal.aborted) return;

                    let finalBlob = rawBlob;
                    let trimmedAudio = false;
                    try {
                        if (isImageNode(node) && watermark && !watermark.removeWatermark) {
                            finalBlob = await deps.applyWatermark(rawBlob);
                        } else if (isAudioNode(node) && isAudioNodeTrimmed(node.content)) {
                            const range = audioNodeTrimRange(node.content);
                            const clipped = await deps.clipAudio(rawBlob, range.startMs, range.endMs);
                            finalBlob = clipped.blob;
                            trimmedAudio = true;
                        }
                    } catch (error) {
                        if (isAbortLikeError(error) || batchController.signal.aborted) {
                            return;
                        }
                        failedItems.push({ nodeId: node.id, title: node.title || "", error });
                        completed += 1;
                        reportProgress();
                        continue;
                    }

                    if (batchController.signal.aborted) return;

                    const nextTotal = accumulatedBytes + finalBlob.size;
                    if (nextTotal > maxBytes) {
                        recordSizeLimit(nextTotal);
                        return;
                    }
                    accumulatedBytes = nextTotal;

                    const stem = sanitizeBatchDownloadStem(node.title, resolveDefaultStem(node, input.defaultFileNames));
                    const extension = inferCanvasNodeDownloadExtension(node, finalBlob.type, trimmedAudio);
                    stagedEntries.push({ index, fileName: `${stem}.${extension}`, blob: finalBlob });
                    completed += 1;
                    reportProgress();
                }
            };

            await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
        }

        if (externalSignal?.aborted) {
            stagedEntries.length = 0;
            return { status: "aborted" };
        }
        if (sizeLimitError) {
            const exceeded: CanvasBatchDownloadSizeLimitError = sizeLimitError;
            stagedEntries.length = 0;
            return {
                status: "size_limit_exceeded",
                stage: "stream",
                actualBytes: exceeded.actualBytes,
                maxBytes: exceeded.maxBytes,
            };
        }
        if (stagedEntries.length === 0) {
            return { status: "completed", zipFileName: "", succeededCount: 0, failedItems, totalBytes: 0 };
        }

        stagedEntries.sort((left, right) => left.index - right.index);
        const usedLowerCaseNames = new Set<string>();
        const zipEntries: CanvasBatchDownloadZipEntry[] = stagedEntries.map((entry) => ({
            name: dedupeBatchDownloadFileName(entry.fileName, usedLowerCaseNames),
            data: entry.blob,
        }));

        input.onProgress?.({ phase: "packing", completed: stagedEntries.length, total });
        const zipBlob = await deps.createZip(zipEntries);
        if (externalSignal?.aborted) {
            stagedEntries.length = 0;
            return { status: "aborted" };
        }
        const zipFileName = buildBatchDownloadArchiveName(
            input.canvasTitle,
            input.defaultCanvasTitle,
            input.archiveSuffix,
            input.now,
        );
        deps.saveFile(zipBlob, zipFileName);
        return {
            status: "completed",
            zipFileName,
            succeededCount: stagedEntries.length,
            failedItems,
            totalBytes: accumulatedBytes,
        };
    } finally {
        externalSignal?.removeEventListener("abort", forwardAbort);
    }
}

/** 浏览器默认批量下载执行入口，按需加载浏览器依赖以避免污染 Node 单元测试环境。 */
export async function executeCanvasBatchDownload(input: CanvasBatchDownloadInput): Promise<CanvasBatchDownloadResult> {
    const [
        { saveAs },
        { applyAiWatermark },
        { clipAudioBlobInBrowser },
        { resolveMediaBlob },
        { useWatermarkStore },
        { createZip },
    ] = await Promise.all([
        import("file-saver"),
        import("@/features/watermark/lib/apply-watermark"),
        import("@/features/media/browser-media"),
        import("@/features/storage/services/media-download"),
        import("@/features/watermark/stores/use-watermark-store"),
        import("@/shared/lib/zip"),
    ]);

    return runCanvasBatchDownload(input, {
        requestWatermarkChoice: () => useWatermarkStore.getState().requestChoice(),
        fetchMediaBlob: (media, options) => resolveMediaBlob(media, options),
        applyWatermark: (blob) => applyAiWatermark(blob),
        clipAudio: (blob, startMs, endMs) => clipAudioBlobInBrowser(blob, startMs, endMs),
        createZip: (entries) => createZip(entries),
        saveFile: (blob, fileName) => saveAs(blob, fileName),
    });
}
