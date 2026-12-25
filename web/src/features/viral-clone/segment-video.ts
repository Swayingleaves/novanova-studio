"use client";

import {
    clipVideoBlobInBrowser,
    detectSceneCutsInBrowser,
    extractVideoFrameAtMsJpeg,
    probeVideoInBrowser,
} from "@/features/media/browser-media";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server-media";

export type SegmentRange = {
    shotIndex: number;
    startMs: number;
    endMs: number;
    durationSeconds: number;
};

export type PreparedViralCloneShot = SegmentRange & {
    frameStorageKey: string;
    clipStorageKey?: string;
};

export type PreparedViralCloneBreakdown = {
    sourceWidth: number;
    sourceHeight: number;
    sourceDurationMs: number;
    preparedShots: PreparedViralCloneShot[];
};

const MIN_SHOT_DURATION_MS = 2500;
export const DEFAULT_MAX_SHOT_DURATION_SECONDS = 15;

function clampDurationSeconds(durationMs: number, maxDurationSec: number): number {
    return Math.max(4, Math.min(maxDurationSec, Math.round(durationMs / 1000)));
}

/**
 * 与服务端 ViralCloneMediaProcessor.computeSegments 保持一致的分镜区间切分算法。
 */
export function computeViralCloneSegments(
    totalDurationMs: number,
    detectedCutsMs: number[],
    multiShot: boolean,
    maxShots: number,
    maxShotDurationSeconds = DEFAULT_MAX_SHOT_DURATION_SECONDS,
): SegmentRange[] {
    const safeTotal = Math.max(1000, Math.round(totalDurationMs));
    const cap = Math.max(1, maxShots);
    const maxDurationSec = Math.max(5, maxShotDurationSeconds);
    const maxShotDurationMs = maxDurationSec * 1000;

    if (!multiShot || cap === 1) {
        return [{ shotIndex: 1, startMs: 0, endMs: safeTotal, durationSeconds: clampDurationSeconds(safeTotal, maxDurationSec) }];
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

    const raw: Array<[number, number]> = [];
    for (let i = 0; i < points.length - 1; i += 1) {
        raw.push([points[i], points[i + 1]]);
    }

    const merged: Array<[number, number]> = [];
    for (const seg of raw) {
        if (merged.length > 0 && (seg[1] - seg[0] < MIN_SHOT_DURATION_MS || merged[merged.length - 1][1] - merged[merged.length - 1][0] < MIN_SHOT_DURATION_MS)) {
            merged[merged.length - 1][1] = seg[1];
        } else {
            merged.push([seg[0], seg[1]]);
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

    const mergeLimitMs = maxDurationSec * 1000 + 499;
    while (split.length > 1) {
        let bestIdx = -1;
        let bestCombined = Number.MAX_SAFE_INTEGER;
        for (let i = 0; i < split.length - 1; i += 1) {
            const combined = split[i + 1][1] - split[i][0];
            if (combined <= mergeLimitMs && combined < bestCombined) {
                bestCombined = combined;
                bestIdx = i;
            }
        }
        if (bestIdx < 0) break;
        split[bestIdx][1] = split[bestIdx + 1][1];
        split.splice(bestIdx + 1, 1);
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
        durationSeconds: clampDurationSeconds(endMs - startMs, maxDurationSec),
    }));
}

/**
 * 在浏览器端完成爆款复刻提交前的原视频探测、帧差切点检测、首帧 JPG 抽取及（可选）R2V 参考片段裁剪上传。
 */
export async function prepareViralCloneBreakdownInBrowser(options: {
    sourceVideoKey: string;
    maxDurationSeconds: number;
    maxShots: number;
    maxShotDurationSeconds: number;
    includeClips: boolean;
    onProgress?: (message: string) => void;
}): Promise<PreparedViralCloneBreakdown> {
    options.onProgress?.("正在下载原视频进行浏览器端拆解…");
    const sourceBlob = await downloadServerMedia(options.sourceVideoKey);
    if (!sourceBlob || sourceBlob.size === 0) {
        throw new Error("下载原视频失败，无法执行浏览器端拆解");
    }

    const probe = await probeVideoInBrowser(sourceBlob);
    const maxDuration = Math.max(5, options.maxDurationSeconds);
    if (probe.durationMs > (maxDuration + 1) * 1000) {
        throw new Error(`原视频时长超出当前模式上限（${maxDuration} 秒），请先裁剪或切换多镜头模式`);
    }

    const multiShot = options.maxShots > 1 && probe.durationMs > options.maxShotDurationSeconds * 1000;
    let cuts: number[] = [];
    if (multiShot) {
        options.onProgress?.("正在检测镜头转场切点…");
        cuts = await detectSceneCutsInBrowser(sourceBlob, probe.durationMs);
    }

    const segments = computeViralCloneSegments(
        probe.durationMs,
        cuts,
        multiShot,
        options.maxShots,
        options.maxShotDurationSeconds,
    );

    const preparedShots: PreparedViralCloneShot[] = [];
    for (const seg of segments) {
        options.onProgress?.(`正在抽取镜头 ${seg.shotIndex}/${segments.length} 首帧…`);
        const sampleMs = Math.min(Math.max(0, seg.endMs - 100), seg.startMs + 200);
        const frame = await extractVideoFrameAtMsJpeg(sourceBlob, sampleMs, 1280, 0.9);
        if (!frame) {
            throw new Error(`镜头 ${seg.shotIndex} 首帧抽取失败`);
        }
        const uploadedFrame = await uploadServerMedia(
            frame.blob,
            { kind: "image", mimeType: "image/jpeg", width: frame.width, height: frame.height },
            `shot-frame-${seg.shotIndex}.jpg`,
        );

        let clipStorageKey: string | undefined;
        if (options.includeClips) {
            options.onProgress?.(`正在裁剪镜头 ${seg.shotIndex}/${segments.length} 参考片段…`);
            const clipped = await clipVideoBlobInBrowser(sourceBlob, seg.startMs, seg.endMs, { fps: 24 });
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
