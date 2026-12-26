import assert from "node:assert/strict";
import test from "node:test";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import {
    packSegmentsForFixedBilling,
    resolveVideoModelBillingPolicy,
    type SegmentRange,
} from "./billing-segment-policy.ts";

function segsFromDurations(durationsSec: number[]): SegmentRange[] {
    let cursor = 0;
    return durationsSec.map((sec, idx) => {
        const startMs = cursor * 1000;
        const endMs = (cursor + sec) * 1000;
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
    });

    // 无前缀裸名可回退匹配。
    const bareMatched = resolveVideoModelBillingPolicy(config, "shared-name", "auto");
    assert.equal(bareMatched.billingUnit, "generation");
    assert.equal(bareMatched.maxDurationSeconds, 30);
    assert.equal(bareMatched.supportsReferenceToVideo, true);
});

test("resolveVideoModelBillingPolicy disables packing for second/token/unknown billing or cut strategy", () => {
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
    assert.equal(resolveVideoModelBillingPolicy(makeConfig([]), "missing", "auto").shouldPackByBilling, false);
});
