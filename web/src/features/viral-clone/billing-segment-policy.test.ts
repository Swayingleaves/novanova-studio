import assert from "node:assert/strict";
import test from "node:test";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import {
    packSegmentsForFixedBilling,
    packShortSegmentsForMinDuration,
    resolveVideoModelBillingPolicy,
    type SegmentRange,
} from "./billing-segment-policy.ts";

function segsFromDurations(durationsSec: number[]): SegmentRange[] {
    let cursor = 0;
    return durationsSec.map((sec, idx) => {
        const startMs = Math.round(cursor * 1000);
        const endMs = Math.round((cursor + sec) * 1000);
        cursor += sec;
        return { shotIndex: idx + 1, startMs, endMs, durationSeconds: sec };
    });
}

function makeConfig(
    entries: AiConfig["videoModelBillingConfigurations"],
    modelCapabilities: AiConfig["modelCapabilities"] = [],
): Pick<AiConfig, "videoModelBillingConfigurations" | "modelCapabilities"> {
    return { videoModelBillingConfigurations: entries, modelCapabilities };
}

test("packSegmentsForFixedBilling merges 14s 4-cut video into 1 segment for generation billing", () => {
    const raw = segsFromDurations([3.5, 3.5, 3.5, 3.5]);
    const packed = packSegmentsForFixedBilling(raw, 15000, 4, 12);
    assert.equal(packed.length, 1);
    assert.deepEqual([packed[0].startMs, packed[0].endMs, packed[0].durationSeconds], [0, 14000, 14]);
});

test("packSegmentsForFixedBilling handles [2, 8, 2] with max=10 min=4 keeping feasible 2 segments", () => {
    const raw = segsFromDurations([2, 8, 2]);
    const packed = packSegmentsForFixedBilling(raw, 10000, 4, 12);
    assert.equal(packed.length, 2);
    assert.equal(packed[0].startMs, 0);
    assert.equal(packed[1].endMs, 12000);
    for (const seg of packed) {
        assert.ok(seg.endMs - seg.startMs <= 10000);
    }
});

test("packSegmentsForFixedBilling balances 18s 6-cut into [9, 9] via sumOfSquares tie-break", () => {
    const raw = segsFromDurations([3, 3, 3, 3, 3, 3]);
    const packed = packSegmentsForFixedBilling(raw, 12000, 4, 12);
    assert.deepEqual(
        packed.map((s) => [s.startMs, s.endMs]),
        [
            [0, 9000],
            [9000, 18000],
        ],
    );
});

test("packSegmentsForFixedBilling merges 28s 8-cut under max=15 into 2 balanced segments", () => {
    const raw = segsFromDurations([3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5]);
    const packed = packSegmentsForFixedBilling(raw, 15000, 4, 12);
    assert.equal(packed.length, 2);
    assert.deepEqual(
        packed.map((s) => [s.startMs, s.endMs]),
        [
            [0, 14000],
            [14000, 28000],
        ],
    );
});

test("packSegmentsForFixedBilling enforces j = i - 1 fallback when a raw segment exceeds max and caps by maxShots", () => {
    const oversized = segsFromDurations([18, 4]);
    const packedFallback = packSegmentsForFixedBilling(oversized, 10000, 4, 12);
    assert.equal(packedFallback.length, 2);
    assert.deepEqual([packedFallback[0].startMs, packedFallback[0].endMs], [0, 18000]);

    const raw = segsFromDurations([3, 3, 3, 3]);
    const cappedOne = packSegmentsForFixedBilling(raw, 6000, 4, 1);
    assert.equal(cappedOne.length, 1);
    assert.deepEqual([cappedOne[0].startMs, cappedOne[0].endMs], [0, 12000]);
});

test("resolveVideoModelBillingPolicy handles duration limits 4/8/12/48/60/120/-1", () => {
    const cases: Array<[number, number, number]> = [
        [4, 4, 4],
        [8, 8, 8],
        [12, 12, 12],
        [48, 48, 48],
        [60, 60, 60],
        [120, 60, 120],
        [-1, 15, 15],
    ];
    for (const [configured, expectedMax, expectedRefMax] of cases) {
        const config = makeConfig([
            {
                model: "ch1::vid",
                isCustomModel: false,
                capabilities: ["image-to-video", "reference-to-video"],
                videoBillingConfiguration: {
                    billingUnit: "generation",
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: configured,
                    modePrices: {
                        "image-to-video": { "720p": "10" },
                        "reference-to-video": { "720p": "12" },
                    },
                },
            },
        ]);
        const policy = resolveVideoModelBillingPolicy(config, "ch1::vid", "auto");
        assert.equal(policy.maxDurationSeconds, expectedMax, `configured=${configured}`);
        assert.equal(policy.referenceMaxSeconds, expectedRefMax, `configured=${configured}`);
        assert.equal(policy.shouldPackByBilling, true);
        assert.equal(policy.packMode, "fixedBilling");
    }
});

test("resolveVideoModelBillingPolicy validates custom model refMax/imgMax and maximumVideoCount=0", () => {
    const refEnabled = makeConfig([
        {
            model: "c1::custom-a",
            isCustomModel: true,
            capabilities: ["image-to-video", "reference-to-video"],
            videoBillingConfiguration: {
                billingUnit: "generation",
                modePrices: {},
            },
            videoGenerationConstraints: {
                "reference-to-video": {
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 10,
                    minimumImageCount: 1,
                    maximumImageCount: 3,
                    maximumVideoCount: 1,
                    supportedAspectRatios: ["9:16"],
                },
                "image-to-video": {
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    minimumImageCount: 1,
                    maximumImageCount: 1,
                    supportedAspectRatios: ["9:16"],
                },
            },
        },
        {
            model: "c1::custom-no-ref-vid",
            isCustomModel: true,
            capabilities: ["image-to-video", "reference-to-video"],
            videoBillingConfiguration: {
                billingUnit: "generation",
                modePrices: {},
            },
            videoGenerationConstraints: {
                "reference-to-video": {
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 10,
                    minimumImageCount: 1,
                    maximumImageCount: 3,
                    maximumVideoCount: 0,
                    supportedAspectRatios: ["9:16"],
                },
                "image-to-video": {
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    minimumImageCount: 1,
                    maximumImageCount: 1,
                    supportedAspectRatios: ["9:16"],
                },
            },
        },
    ]);

    const policyA = resolveVideoModelBillingPolicy(refEnabled, "c1::custom-a", "auto");
    assert.equal(policyA.supportsReferenceToVideo, true);
    assert.equal(policyA.preferredMode, "reference-to-video");
    assert.equal(policyA.referenceMaxSeconds, 10);
    assert.equal(policyA.maxDurationSeconds, 10);

    const policyB = resolveVideoModelBillingPolicy(refEnabled, "c1::custom-no-ref-vid", "auto");
    assert.equal(policyB.supportsReferenceToVideo, false);
    assert.equal(policyB.supportsImageToVideo, true);
    assert.equal(policyB.preferredMode, "image-to-video");
    assert.equal(policyB.maxDurationSeconds, 15);
});

test("resolveVideoModelBillingPolicy strictly matches channel::model without cross-channel fallback", () => {
    const config = makeConfig([
        {
            model: "ch-other::shared-name",
            isCustomModel: false,
            capabilities: ["reference-to-video"],
            videoBillingConfiguration: {
                billingUnit: "generation",
                minimumDurationSeconds: 4,
                maximumDurationSeconds: 30,
                modePrices: { "reference-to-video": { "720p": "10" } },
            },
        },
    ]);

    // 带 channel:: 前缀但渠道不匹配 -> 不得误匹配 ch-other::shared-name，返回未水合默认值。
    const mismatched = resolveVideoModelBillingPolicy(config, "ch-mine::shared-name", "auto");
    assert.deepEqual(mismatched, {
        billingUnit: "unknown",
        supportsReferenceToVideo: false,
        supportsImageToVideo: false,
        preferredMode: "image-to-video",
        minDurationSeconds: 4,
        maxDurationSeconds: 15,
        referenceMaxSeconds: 15,
        shouldPackByBilling: false,
        packMode: "minDuration",
    });

    // 无前缀裸名可回退匹配。
    const bareMatched = resolveVideoModelBillingPolicy(config, "shared-name", "auto");
    assert.equal(bareMatched.billingUnit, "generation");
    assert.equal(bareMatched.maxDurationSeconds, 30);
    assert.equal(bareMatched.supportsReferenceToVideo, true);
});

test("resolveVideoModelBillingPolicy uses minDuration packing for second/token/unknown billing and none for cut", () => {
    for (const unit of ["second", "token"] as const) {
        const config = makeConfig([
            {
                model: "ch::vid",
                isCustomModel: false,
                capabilities: ["image-to-video"],
                videoBillingConfiguration: {
                    billingUnit: unit,
                    minimumDurationSeconds: 4,
                    maximumDurationSeconds: 15,
                    modePrices: { "image-to-video": { "720p": "1" } },
                },
            },
        ]);
        const policy = resolveVideoModelBillingPolicy(config, "ch::vid", "auto");
        assert.equal(policy.billingUnit, unit);
        assert.equal(policy.shouldPackByBilling, false);
        assert.equal(policy.packMode, "minDuration");
        assert.equal(resolveVideoModelBillingPolicy(config, "ch::vid", "cut").packMode, "none");
    }

    const genConfig = makeConfig([
        {
            model: "ch::vid",
            isCustomModel: false,
            capabilities: ["image-to-video"],
            videoBillingConfiguration: {
                billingUnit: "generation",
                minimumDurationSeconds: 4,
                maximumDurationSeconds: 15,
                modePrices: { "image-to-video": { "720p": "5" } },
            },
        },
    ]);
    assert.equal(resolveVideoModelBillingPolicy(genConfig, "ch::vid", "cut").shouldPackByBilling, false);
    assert.equal(resolveVideoModelBillingPolicy(genConfig, "ch::vid", "cut").packMode, "none");
    assert.equal(resolveVideoModelBillingPolicy(makeConfig([]), "missing", "auto").shouldPackByBilling, false);
    assert.equal(resolveVideoModelBillingPolicy(makeConfig([]), "missing", "auto").packMode, "minDuration");
    assert.equal(resolveVideoModelBillingPolicy(makeConfig([]), "missing", "cut").packMode, "none");
});

test("packShortSegmentsForMinDuration merges 28s fast-cut shots to avoid inflating to 50s+", () => {
    // 28s / 11 cuts ([2.5]*10 + [3.0]), min=5, max=15 -> without packing: 11 * 5 = 55s
    const cuts11 = segsFromDurations([2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 3]);
    const packed11 = packShortSegmentsForMinDuration(cuts11, 15000, 5, 12);
    const total11 = packed11.reduce((sum, s) => sum + s.durationSeconds, 0);
    assert.equal(packed11.length, 5);
    assert.ok(total11 <= 30, `expected <= 30s, got ${total11}s`);
    for (const seg of packed11) {
        assert.ok(seg.endMs - seg.startMs >= 5000);
        assert.ok(seg.endMs - seg.startMs <= 15000);
    }

    // 28s / 10 cuts ([2.8]*10), min=5, max=15 -> without packing: 10 * 5 = 50s
    const cuts10 = segsFromDurations(Array.from({ length: 10 }, () => 2.8));
    const packed10 = packShortSegmentsForMinDuration(cuts10, 15000, 5, 12);
    const total10 = packed10.reduce((sum, s) => sum + s.durationSeconds, 0);
    assert.equal(packed10.length, 5);
    assert.equal(total10, 30);
    assert.equal(packed10[0].startMs, 0);
    assert.equal(packed10[packed10.length - 1].endMs, 28000);
});

test("packShortSegmentsForMinDuration preserves normal cuts and handles edge constraints safely", () => {
    // 正常长度分镜（均 >= 5s）不得被过度合并
    const normal = segsFromDurations([7, 7, 7, 7]);
    const kept = packShortSegmentsForMinDuration(normal, 15000, 5, 12);
    assert.equal(kept.length, 4);
    assert.deepEqual(
        kept.map((s) => s.durationSeconds),
        [7, 7, 7, 7],
    );

    // [2, 8, 2] min=4 max=15 -> 合并为 1 段 12s（零填充）
    const sand = segsFromDurations([2, 8, 2]);
    const packedSand = packShortSegmentsForMinDuration(sand, 15000, 4, 12);
    assert.equal(packedSand.length, 1);
    assert.deepEqual([packedSand[0].startMs, packedSand[0].endMs, packedSand[0].durationSeconds], [0, 12000, 12]);

    // [2, 14, 2] min=5 max=15 -> 严守 max=15s 上限，不产生超长合并
    const tight = segsFromDurations([2, 14, 2]);
    const packedTight = packShortSegmentsForMinDuration(tight, 15000, 5, 12);
    assert.equal(packedTight.length, 3);
    for (const seg of packedTight) {
        assert.ok(seg.endMs - seg.startMs <= 15000);
    }

    // maxShots 上限兜底
    const capped = packShortSegmentsForMinDuration(segsFromDurations([6, 6, 6, 6]), 15000, 5, 2);
    assert.equal(capped.length, 2);
    assert.equal(capped[0].startMs, 0);
    assert.equal(capped[1].endMs, 24000);
});

test("resolveVideoModelBillingPolicy disables reference-to-video when builtin maximumReferenceVideoCount is 0", () => {
    const config = makeConfig([
        {
            model: "nana::minimax_h3_fast",
            isCustomModel: false,
            capabilities: ["image-to-video", "reference-to-video", "audio-input"],
            videoBillingConfiguration: {
                billingUnit: "second",
                minimumDurationSeconds: 4,
                maximumDurationSeconds: 15,
                maximumReferenceImageCount: 6,
                maximumReferenceVideoCount: 0,
                maximumReferenceAudioCount: 3,
                modePrices: {
                    "image-to-video": { "768p": "0.6" },
                    "reference-to-video": { "768p": "0.6" },
                },
            },
        },
    ]);
    const policy = resolveVideoModelBillingPolicy(config, "nana::minimax_h3_fast", "auto");
    assert.equal(policy.supportsReferenceToVideo, false);
    assert.equal(policy.supportsImageToVideo, true);
    assert.equal(policy.preferredMode, "image-to-video");
    assert.equal(policy.packMode, "minDuration");
});
