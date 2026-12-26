"use client";

import {
    clipVideoBlobInBrowser,
    detectSceneCutsInBrowser,
    extractShotsFramesAndSheetsInBrowser,
    probeVideoInBrowser,
    type BrowserVideoProbe,
} from "@/features/media/browser-media";
import { uploadServerMedia } from "@/services/api/server-media";
import {
    packSegmentsForFixedBilling,
    packShortSegmentsForMinDuration,
    type SegmentPackMode,
    type SegmentRange,
} from "./billing-segment-policy";
import { getOrDownloadSourceBlob } from "./source-blob-cache";

export type { SegmentRange } from "./billing-segment-policy";

export type PreparedViralCloneShot = SegmentRange & {
    frameStorageKey: string;
    contactSheetStorageKey?: string;
    clipStorageKey?: string;
};

export type LocalSegmentAnalysis = {
    probe: BrowserVideoProbe;
    cutsMs: number[];
    segments: SegmentRange[];
};

export type PreparedViralCloneBreakdown = {
    sourceWidth: number;
    sourceHeight: number;
    sourceDurationMs: number;
    preparedShots: PreparedViralCloneShot[];
};

const MIN_SHOT_DURATION_MS = 1500;
export const DEFAULT_MAX_SHOT_DURATION_SECONDS = 15;

function clampDurationSeconds(durationMs: number, minDurationSec: number, maxDurationSec: number): number {
    return Math.max(minDurationSec, Math.min(maxDurationSec, Math.round(durationMs / 1000)));
}

export type ComputeViralCloneSegmentsOptions = {
    /** 最小建议时长（秒），用于合并短段与时长钳制，默认 4。 */
    minShotDurationSeconds?: number;
    /** 分段合并模式（优先于兼容字段 packForFixedBilling）。 */
    packMode?: SegmentPackMode;
    /** 是否按条计费模式启用 DP 最小段数合并，默认 false。 */
    packForFixedBilling?: boolean;
};

/**
 * 与服务端 ViralCloneMediaProcessor.computeSegments 保持一致的真实转场分段算法：
 * - 仅合并 < 1.5s 的噪点短片段（并入较短相邻镜）；
 * - 等分拆分超单镜时长上限的长镜；
 * - 按需（按条计费）使用 DP 将相邻短镜合并至最优段数后再受 maxShots 约束。
 */
export function computeViralCloneSegments(
    totalDurationMs: number,
    detectedCutsMs: number[],
    multiShot: boolean,
    maxShots: number,
    maxShotDurationSeconds = DEFAULT_MAX_SHOT_DURATION_SECONDS,
    options?: ComputeViralCloneSegmentsOptions,
): SegmentRange[] {
    const safeTotal = Math.max(1000, Math.round(totalDurationMs));
    const cap = Math.max(1, maxShots);
    const maxDurationSec = Math.max(4, maxShotDurationSeconds);
    const minDurationSec = Math.max(1, Math.min(maxDurationSec, Math.floor(options?.minShotDurationSeconds ?? 4)));
    const maxShotDurationMs = maxDurationSec * 1000;

    if (!multiShot || cap === 1) {
        return [
            {
                shotIndex: 1,
                startMs: 0,
                endMs: safeTotal,
                durationSeconds: clampDurationSeconds(safeTotal, minDurationSec, maxDurationSec),
            },
        ];
    }

    const points: number[] = [0];
    const sorted = [...detectedCutsMs].sort((a, b) => a - b);
    for (const cut of sorted) {
        if (Number.isFinite(cut) && cut > 500 && cut < safeTotal - 500) {
            const val = Math.round(cut);
            if (val - points[points.length - 1] >= 500) {
                points.push(val);
            }
        }
    }
    points.push(safeTotal);

    const merged: Array<[number, number]> = [];
    for (let i = 0; i < points.length - 1; i += 1) {
        merged.push([points[i], points[i + 1]]);
    }

    while (merged.length > 1) {
        const shortIdx = merged.findIndex(([s, e]) => e - s < MIN_SHOT_DURATION_MS);
        if (shortIdx < 0) break;
        if (shortIdx === 0) {
            merged[1][0] = merged[0][0];
            merged.splice(0, 1);
        } else if (shortIdx === merged.length - 1) {
            merged[shortIdx - 1][1] = merged[shortIdx][1];
            merged.splice(shortIdx, 1);
        } else {
            const leftLen = merged[shortIdx - 1][1] - merged[shortIdx - 1][0];
            const rightLen = merged[shortIdx + 1][1] - merged[shortIdx + 1][0];
            if (leftLen <= rightLen) {
                merged[shortIdx - 1][1] = merged[shortIdx][1];
            } else {
                merged[shortIdx + 1][0] = merged[shortIdx][0];
            }
            merged.splice(shortIdx, 1);
        }
    }

    const split: Array<[number, number]> = [];
    for (const seg of merged) {
        const span = seg[1] - seg[0];
        if (span <= maxShotDurationMs) {
            split.push(seg);
        } else {
            const parts = Math.ceil(span / maxShotDurationMs);
            const step = span / parts;
            for (let p = 0; p < parts; p += 1) {
                const s = seg[0] + Math.round(p * step);
                const e = p === parts - 1 ? seg[1] : seg[0] + Math.round((p + 1) * step);
                if (e > s) split.push([s, e]);
            }
        }
    }

    const packMode: SegmentPackMode =
        options?.packMode ?? (options?.packForFixedBilling ? "fixedBilling" : "none");
    if (packMode !== "none" && split.length > 1) {
        const rawSegments: SegmentRange[] = split.map(([startMs, endMs], i) => ({
            shotIndex: i + 1,
            startMs,
            endMs,
            durationSeconds: clampDurationSeconds(endMs - startMs, minDurationSec, maxDurationSec),
        }));
        return packMode === "fixedBilling"
            ? packSegmentsForFixedBilling(rawSegments, maxShotDurationMs, minDurationSec, cap)
            : packShortSegmentsForMinDuration(rawSegments, maxShotDurationMs, minDurationSec, cap);
    }

    while (split.length > cap && split.length > 1) {
        let bestIdx = 0;
        let bestCombined = Number.MAX_SAFE_INTEGER;
        for (let i = 0; i < split.length - 1; i += 1) {
            const combined = split[i + 1][1] - split[i][0];
            if (combined < bestCombined) {
                bestCombined = combined;
                bestIdx = i;
            }
        }
        split[bestIdx][1] = split[bestIdx + 1][1];
        split.splice(bestIdx + 1, 1);
    }

    return split.map(([startMs, endMs], i) => ({
        shotIndex: i + 1,
        startMs,
        endMs,
        durationSeconds: clampDurationSeconds(endMs - startMs, minDurationSec, maxDurationSec),
    }));
}

/**
 * 阶段 1（上传/选定视频后立即执行，纯本地 1~2s，不上传任何文件）：
 * 读取有界内存 Blob 缓存 -> 探测视频 -> 单遍转场检测 -> 输出真实分段用于智能路由与精确报价。
 */
export async function analyzeVideoSegmentsLocally(options: {
    sourceVideoKey: string;
    maxDurationSeconds: number;
    maxShots: number;
    maxShotDurationSeconds: number;
    minShotDurationSeconds?: number;
    packMode?: SegmentPackMode;
    packForFixedBilling?: boolean;
    onProgress?: (message: string) => void;
}): Promise<LocalSegmentAnalysis> {
    options.onProgress?.("正在读取原视频进行本地切点分析…");
    const sourceBlob = await getOrDownloadSourceBlob(options.sourceVideoKey);
    const probe = await probeVideoInBrowser(sourceBlob);
    const maxDuration = Math.max(5, options.maxDurationSeconds);
    if (probe.durationMs > (maxDuration + 1) * 1000) {
        throw new Error(`原视频时长超出上限（${maxDuration} 秒），请先裁剪片段`);
    }
    const multiShot = options.maxShots > 1;
    let cutsMs: number[] = [];
    if (multiShot) {
        options.onProgress?.("正在检测真实镜头转场切点…");
        cutsMs = await detectSceneCutsInBrowser(sourceBlob, probe.durationMs);
    }
    const segments = computeViralCloneSegments(
        probe.durationMs,
        cutsMs,
        multiShot,
        options.maxShots,
        options.maxShotDurationSeconds,
        {
            minShotDurationSeconds: options.minShotDurationSeconds,
            packMode: options.packMode,
            packForFixedBilling: options.packForFixedBilling,
        },
    );
    return { probe, cutsMs, segments };
}

/**
 * 阶段 2（点击提交后执行）：单遍抽取干净首帧与 2×2 关键帧网格图，并按需裁剪 720p/3Mbps R2V 参考片段上传。
 */
export async function prepareViralCloneBreakdownInBrowser(options: {
    sourceVideoKey: string;
    maxDurationSeconds: number;
    maxShots: number;
    maxShotDurationSeconds: number;
    minShotDurationSeconds?: number;
    packMode?: SegmentPackMode;
    packForFixedBilling?: boolean;
    includeClips: boolean;
    precomputed?: LocalSegmentAnalysis | null;
    segmentsOverride?: SegmentRange[] | null;
    onProgress?: (message: string) => void;
}): Promise<PreparedViralCloneBreakdown> {
    const sourceBlob = await getOrDownloadSourceBlob(options.sourceVideoKey);
    const analysis =
        options.precomputed ??
        (await analyzeVideoSegmentsLocally({
            sourceVideoKey: options.sourceVideoKey,
            maxDurationSeconds: options.maxDurationSeconds,
            maxShots: options.maxShots,
            maxShotDurationSeconds: options.maxShotDurationSeconds,
            minShotDurationSeconds: options.minShotDurationSeconds,
            packMode: options.packMode,
            packForFixedBilling: options.packForFixedBilling,
            onProgress: options.onProgress,
        }));

    const probe = analysis.probe;
    const segments =
        options.segmentsOverride && options.segmentsOverride.length > 0
            ? options.segmentsOverride
            : analysis.segments;
    const extracted = await extractShotsFramesAndSheetsInBrowser(sourceBlob, segments, options.onProgress);
    const extractedMap = new Map(extracted.map((item) => [item.shotIndex, item]));

    const preparedShots: PreparedViralCloneShot[] = [];
    for (const seg of segments) {
        const assets = extractedMap.get(seg.shotIndex);
        if (!assets) {
            throw new Error(`镜头 ${seg.shotIndex} 首帧抽取失败`);
        }
        options.onProgress?.(`正在上传镜头 ${seg.shotIndex}/${segments.length} 首帧与关键帧网格图…`);
        const [uploadedFrame, uploadedSheet] = await Promise.all([
            uploadServerMedia(
                assets.frame.blob,
                { kind: "image", mimeType: "image/jpeg", width: assets.frame.width, height: assets.frame.height },
                `shot-frame-${seg.shotIndex}.jpg`,
            ),
            uploadServerMedia(
                assets.contactSheet.blob,
                {
                    kind: "image",
                    mimeType: "image/jpeg",
                    width: assets.contactSheet.width,
                    height: assets.contactSheet.height,
                },
                `shot-sheet-${seg.shotIndex}.jpg`,
            ),
        ]);

        let clipStorageKey: string | undefined;
        if (options.includeClips) {
            options.onProgress?.(`正在裁剪镜头 ${seg.shotIndex}/${segments.length} 参考片段（720p）…`);
            const clipped = await clipVideoBlobInBrowser(sourceBlob, seg.startMs, seg.endMs, {
                fps: 24,
                maxEdge: 1280,
                videoBitrate: 3_000_000,
            });
            options.onProgress?.(`正在上传镜头 ${seg.shotIndex}/${segments.length} 参考片段…`);
            const uploadedClip = await uploadServerMedia(
                clipped.blob,
                {
                    kind: "video",
                    mimeType: "video/mp4",
                    width: clipped.width,
                    height: clipped.height,
                    durationMs: clipped.durationMs,
                },
                `shot-clip-${seg.shotIndex}.mp4`,
            );
            clipStorageKey = uploadedClip.storageKey;
        }

        preparedShots.push({
            ...seg,
            frameStorageKey: uploadedFrame.storageKey,
            contactSheetStorageKey: uploadedSheet.storageKey,
            ...(clipStorageKey ? { clipStorageKey } : {}),
        });
    }

    return {
        sourceWidth: probe.width,
        sourceHeight: probe.height,
        sourceDurationMs: probe.durationMs,
        preparedShots,
    };
}
