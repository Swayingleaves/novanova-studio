import {
    resolveBillingMaximumDurationSeconds,
    resolveBuiltinVideoReferenceLimits,
    videoModelSupportsMode,
} from "@/features/generation/lib/video-billing";
import { readVideoModeDurationRange } from "@/features/generation/lib/video-generation-constraints";
import type { AiConfig } from "@/features/settings/stores/use-config-store";

export type SegmentStrategy = "auto" | "cut";
export type SegmentPackMode = "none" | "minDuration" | "fixedBilling";
export type VideoBillingUnit = "generation" | "second" | "token" | "unknown";

export type SegmentRange = {
    shotIndex: number;
    startMs: number;
    endMs: number;
    durationSeconds: number;
};

export type ResolvedVideoModelBillingPolicy = {
    billingUnit: VideoBillingUnit;
    supportsReferenceToVideo: boolean;
    supportsImageToVideo: boolean;
    preferredMode: "reference-to-video" | "image-to-video";
    minDurationSeconds: number;
    maxDurationSeconds: number;
    referenceMaxSeconds: number;
    shouldPackByBilling: boolean;
    packMode: SegmentPackMode;
};

type BillingPolicyConfig = Pick<AiConfig, "videoModelBillingConfigurations" | "modelCapabilities">;

const UNHYDRATED_DEFAULT_POLICY: ResolvedVideoModelBillingPolicy = {
    billingUnit: "unknown",
    supportsReferenceToVideo: false,
    supportsImageToVideo: false,
    preferredMode: "image-to-video",
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    referenceMaxSeconds: 15,
    shouldPackByBilling: false,
    packMode: "minDuration",
};

const MIN_API_SHOT_DURATION_SECONDS = 4;
const MAX_API_SHOT_DURATION_SECONDS = 60;
const FALLBACK_MAX_DURATION_SECONDS = 15;

function clampApiShotDurationSeconds(seconds: number): number {
    return Math.max(MIN_API_SHOT_DURATION_SECONDS, Math.min(MAX_API_SHOT_DURATION_SECONDS, Math.floor(seconds)));
}

function findStrictVideoBillingEntry(config: BillingPolicyConfig, model: string | null | undefined) {
    const trimmed = (model || "").trim();
    if (!trimmed) return null;
    const entries = config.videoModelBillingConfigurations || [];
    const exact = entries.find((item) => item.model === trimmed);
    if (exact) return exact;
    // 带 channel::model 标识时禁止退化为裸名匹配，避免跨渠道误配能力或计费策略。
    if (trimmed.includes("::")) return null;
    return (
        entries.find((item) => {
            const itemBare = item.model.includes("::") ? item.model.slice(item.model.indexOf("::") + 2) : item.model;
            return itemBare === trimmed;
        }) || null
    );
}

/**
 * 解析当前选中视频模型的计费方式、真实模式能力与分段时长边界。
 * 对齐服务端 AiTaskService.resolveVideoCloneModelProfile：
 * - 自定义模型同时校验能力标记与视频/图片数量约束；
 * - 内置模型同时校验能力标记与可用价格（复用 videoModelSupportsMode）；
 * - referenceMaxSeconds 保留真实解析上限（内置 -1 -> 15，自定义取约束值）；
 * - maxDurationSeconds 钳制在 [4, 60] 以匹配后端接口校验。
 */
export function resolveVideoModelBillingPolicy(
    config: BillingPolicyConfig,
    model: string | null | undefined,
    strategy: SegmentStrategy = "auto",
): ResolvedVideoModelBillingPolicy {
    const entry = findStrictVideoBillingEntry(config, model);
    if (!entry) {
        return {
            ...UNHYDRATED_DEFAULT_POLICY,
            packMode: strategy === "cut" ? "none" : "minDuration",
        };
    }

    const capEntry = (config.modelCapabilities || []).find((item) => item.model === entry.model);
    const capabilities = entry.capabilities?.length ? entry.capabilities : capEntry?.capabilities || [];

    const rawUnit = entry.videoBillingConfiguration?.billingUnit;
    const billingUnit: VideoBillingUnit =
        rawUnit === "generation" || rawUnit === "second" || rawUnit === "token" ? rawUnit : "unknown";

    let supportsReferenceToVideo = false;
    let supportsImageToVideo = false;
    let rawMin = 4;
    let rawMax = FALLBACK_MAX_DURATION_SECONDS;
    let referenceMaxSeconds = FALLBACK_MAX_DURATION_SECONDS;

    if (entry.isCustomModel) {
        const refConstraints = entry.videoGenerationConstraints?.["reference-to-video"];
        const imgConstraints = entry.videoGenerationConstraints?.["image-to-video"];
        supportsReferenceToVideo =
            capabilities.includes("reference-to-video") &&
            Boolean(
                refConstraints &&
                    (refConstraints.maximumVideoCount ?? 0) >= 1 &&
                    (refConstraints.maximumImageCount ?? 0) >= 1,
            );
        supportsImageToVideo =
            capabilities.includes("image-to-video") &&
            Boolean(imgConstraints && (imgConstraints.maximumImageCount ?? 0) >= 1);

        const refRange = readVideoModeDurationRange(refConstraints);
        const imgRange = readVideoModeDurationRange(imgConstraints);
        referenceMaxSeconds = refRange?.max ?? FALLBACK_MAX_DURATION_SECONDS;
        const activeRange = supportsReferenceToVideo
            ? refRange ?? { min: 4, max: FALLBACK_MAX_DURATION_SECONDS }
            : imgRange ?? { min: 4, max: FALLBACK_MAX_DURATION_SECONDS };
        rawMin = activeRange.min;
        rawMax = activeRange.max;
    } else {
        const aiConfig = config as AiConfig;
        const refLimits = resolveBuiltinVideoReferenceLimits(entry.videoBillingConfiguration);
        supportsReferenceToVideo =
            capabilities.includes("reference-to-video") &&
            refLimits.videos >= 1 &&
            refLimits.images >= 1 &&
            videoModelSupportsMode(aiConfig, entry.model, "reference-to-video");
        supportsImageToVideo =
            capabilities.includes("image-to-video") &&
            refLimits.images >= 1 &&
            videoModelSupportsMode(aiConfig, entry.model, "image-to-video");

        const minD = Math.max(1, entry.videoBillingConfiguration?.minimumDurationSeconds ?? 4);
        const maxOpt = resolveBillingMaximumDurationSeconds(entry.videoBillingConfiguration);
        const effectiveMax = maxOpt === null ? FALLBACK_MAX_DURATION_SECONDS : Math.max(minD, maxOpt);
        referenceMaxSeconds = effectiveMax;
        rawMin = minD;
        rawMax = effectiveMax;
    }

    const preferredMode: "reference-to-video" | "image-to-video" = supportsReferenceToVideo
        ? "reference-to-video"
        : "image-to-video";
    const maxDurationSeconds = clampApiShotDurationSeconds(rawMax);
    const minDurationSeconds = Math.max(1, Math.min(maxDurationSeconds, Math.floor(rawMin)));
    const shouldPackByBilling = billingUnit === "generation" && strategy !== "cut";
    const packMode: SegmentPackMode =
        strategy === "cut" ? "none" : billingUnit === "generation" ? "fixedBilling" : "minDuration";

    return {
        billingUnit,
        supportsReferenceToVideo,
        supportsImageToVideo,
        preferredMode,
        minDurationSeconds,
        maxDurationSeconds,
        referenceMaxSeconds,
        shouldPackByBilling,
        packMode,
    };
}

type DpState = {
    count: number;
    shortCount: number;
    sumOfSquares: number;
    prev: number;
};

function isBetterState(candidate: DpState, current: DpState | null): boolean {
    if (!current) return true;
    if (candidate.count !== current.count) return candidate.count < current.count;
    if (candidate.shortCount !== current.shortCount) return candidate.shortCount < current.shortCount;
    return candidate.sumOfSquares < current.sumOfSquares - 1e-6;
}

function capMergedGroups(groups: Array<[number, number]>, maxShots: number): Array<[number, number]> {
    const cap = Math.max(1, maxShots);
    while (groups.length > cap && groups.length > 1) {
        let bestIdx = 0;
        let bestCombined = Number.MAX_SAFE_INTEGER;
        for (let i = 0; i < groups.length - 1; i += 1) {
            const combined = groups[i + 1][1] - groups[i][0];
            if (combined < bestCombined) {
                bestCombined = combined;
                bestIdx = i;
            }
        }
        groups[bestIdx][1] = groups[bestIdx + 1][1];
        groups.splice(bestIdx + 1, 1);
    }
    return groups;
}

function mapGroupsToSegments(
    groups: Array<[number, number]>,
    safeMinSec: number,
    maxDurationSec: number,
): SegmentRange[] {
    return groups.map(([startMs, endMs], i) => ({
        shotIndex: i + 1,
        startMs,
        endMs,
        durationSeconds: Math.max(safeMinSec, Math.min(maxDurationSec, Math.round((endMs - startMs) / 1000))),
    }));
}

/**
 * 面向按条计费（billingUnit === "generation"）模型的动态规划分镜合并：
 * 在严格不超过 maxShotDurationMs 的前提下，按字典序最小化
 * (段数 count, 低于 minShotDurationSeconds 的短段数 shortCount, 时长平方和 sumOfSquares)，
 * 保证最少请求次数、最少过短段且各段时长尽量均衡。
 */
export function packSegmentsForFixedBilling(
    rawSegments: SegmentRange[],
    maxShotDurationMs: number,
    minShotDurationSeconds: number,
    maxShots: number,
): SegmentRange[] {
    if (rawSegments.length === 0) return [];
    const maxDurationSec = Math.max(MIN_API_SHOT_DURATION_SECONDS, Math.floor(maxShotDurationMs / 1000));
    const safeMinSec = Math.max(1, Math.min(maxDurationSec, Math.floor(minShotDurationSeconds)));
    const minMs = safeMinSec * 1000;

    if (rawSegments.length === 1) {
        const only = rawSegments[0];
        return mapGroupsToSegments([[only.startMs, only.endMs]], safeMinSec, maxDurationSec);
    }

    const n = rawSegments.length;
    const dp: Array<DpState | null> = Array.from({ length: n + 1 }, () => null);
    dp[0] = { count: 0, shortCount: 0, sumOfSquares: 0, prev: -1 };

    for (let i = 1; i <= n; i += 1) {
        let best: DpState | null = null;
        for (let j = i - 1; j >= 0; j -= 1) {
            const spanMs = rawSegments[i - 1].endMs - rawSegments[j].startMs;
            // 保证 j = i - 1 始终可行，避免单段超限时 DP 无解。
            if (j < i - 1 && spanMs > maxShotDurationMs) break;
            const prev = dp[j];
            if (!prev) continue;
            const spanSec = spanMs / 1000;
            const candidate: DpState = {
                count: prev.count + 1,
                shortCount: prev.shortCount + (spanMs < minMs ? 1 : 0),
                sumOfSquares: prev.sumOfSquares + spanSec * spanSec,
                prev: j,
            };
            if (isBetterState(candidate, best)) {
                best = candidate;
            }
        }
        dp[i] = best;
    }

    const groups: Array<[number, number]> = [];
    let cursor = n;
    while (cursor > 0) {
        const state = dp[cursor];
        const prev = state ? state.prev : cursor - 1;
        groups.push([rawSegments[prev].startMs, rawSegments[cursor - 1].endMs]);
        cursor = prev;
    }
    groups.reverse();

    return mapGroupsToSegments(capMergedGroups(groups, maxShots), safeMinSec, maxDurationSec);
}

type MinDurationDpState = {
    padMs: number;
    shortCount: number;
    groupCount: number;
    sumOfSquares: number;
    prev: number;
};

function isBetterMinDurationState(candidate: MinDurationDpState, current: MinDurationDpState | null): boolean {
    if (!current) return true;
    if (candidate.padMs !== current.padMs) return candidate.padMs < current.padMs;
    if (candidate.shortCount !== current.shortCount) return candidate.shortCount < current.shortCount;
    // 在同等无填充浪费前提下尽量保留更多正常长度分镜，避免过度合并。
    if (candidate.groupCount !== current.groupCount) return candidate.groupCount > current.groupCount;
    return candidate.sumOfSquares < current.sumOfSquares - 1e-6;
}

/**
 * 面向按秒 / Token / 未知计费模型的防膨胀动态规划短镜合并：
 * 在严格不超过 maxShotDurationMs 的前提下，按字典序优化
 * (最小化总填充浪费 padMs, 最小化短段数 shortCount, 最大化保留段数 groupCount, 最小化时长平方和 sumOfSquares)，
 * 消除因短镜低于 minShotDurationSeconds 被抬高导致的时长与成本膨胀，同时尽量保留正常长度转场。
 */
export function packShortSegmentsForMinDuration(
    rawSegments: SegmentRange[],
    maxShotDurationMs: number,
    minShotDurationSeconds: number,
    maxShots: number,
): SegmentRange[] {
    if (rawSegments.length === 0) return [];
    const maxDurationSec = Math.max(MIN_API_SHOT_DURATION_SECONDS, Math.floor(maxShotDurationMs / 1000));
    const safeMinSec = Math.max(1, Math.min(maxDurationSec, Math.floor(minShotDurationSeconds)));
    const minMs = safeMinSec * 1000;

    if (rawSegments.length === 1) {
        const only = rawSegments[0];
        return mapGroupsToSegments([[only.startMs, only.endMs]], safeMinSec, maxDurationSec);
    }

    const n = rawSegments.length;
    const dp: Array<MinDurationDpState | null> = Array.from({ length: n + 1 }, () => null);
    dp[0] = { padMs: 0, shortCount: 0, groupCount: 0, sumOfSquares: 0, prev: -1 };

    for (let i = 1; i <= n; i += 1) {
        let best: MinDurationDpState | null = null;
        for (let j = i - 1; j >= 0; j -= 1) {
            const spanMs = rawSegments[i - 1].endMs - rawSegments[j].startMs;
            // 保证 j = i - 1 始终可行，避免单段超限时 DP 无解。
            if (j < i - 1 && spanMs > maxShotDurationMs) break;
            const prev = dp[j];
            if (!prev) continue;
            const isShort = spanMs < minMs;
            const spanSec = spanMs / 1000;
            const candidate: MinDurationDpState = {
                padMs: prev.padMs + (isShort ? minMs - spanMs : 0),
                shortCount: prev.shortCount + (isShort ? 1 : 0),
                groupCount: prev.groupCount + 1,
                sumOfSquares: prev.sumOfSquares + spanSec * spanSec,
                prev: j,
            };
            if (isBetterMinDurationState(candidate, best)) {
                best = candidate;
            }
        }
        dp[i] = best;
    }

    const groups: Array<[number, number]> = [];
    let cursor = n;
    while (cursor > 0) {
        const state = dp[cursor];
        const prev = state ? state.prev : cursor - 1;
        groups.push([rawSegments[prev].startMs, rawSegments[cursor - 1].endMs]);
        cursor = prev;
    }
    groups.reverse();

    return mapGroupsToSegments(capMergedGroups(groups, maxShots), safeMinSec, maxDurationSec);
}
