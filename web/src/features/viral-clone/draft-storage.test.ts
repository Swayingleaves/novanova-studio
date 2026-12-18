import assert from "node:assert/strict";
import test from "node:test";
import { buildMultiShotTransferDraft, type ViralCloneDraft } from "./draft-storage.ts";

function makeDraft(overrides: Partial<ViralCloneDraft> = {}): ViralCloneDraft {
    return {
        characterKeys: [],
        productKeys: [],
        aspectRatio: "9:16",
        resolution: "1080p",
        imageModel: "img-a",
        videoModel: "vid-a",
        notes: "",
        audioStrategy: "keepSource",
        pauseAtCheckpoints: false,
        updatedAt: 100,
        ...overrides,
    };
}

test("buildMultiShotTransferDraft carries video, assets, and notes while clearing trimRange and preserving target templateKey", () => {
    const current = makeDraft({
        sourceVideoKey: "video/promo-20s.mp4",
        trimRange: { startSec: 0, endSec: 15 },
        characterKeys: ["char/1.png"],
        personaId: "persona-1",
        productKeys: ["prod/1.png"],
        productId: "product-1",
        templateKey: "promo-template",
        aspectRatio: "16:9",
        resolution: "720p",
        imageModel: "img-current",
        videoModel: "vid-current",
        notes: "保留开场节奏",
        audioStrategy: "mute",
        pauseAtCheckpoints: true,
        imageQuality: "high",
        imageResolution: "2K",
    });
    const existingTarget = makeDraft({
        sourceVideoKey: "video/old.mp4",
        trimRange: { startSec: 2, endSec: 18 },
        characterKeys: ["char/old.png"],
        productKeys: ["prod/old.png"],
        templateKey: "multi-template",
        imageModel: "img-target",
        videoModel: "vid-target",
        notes: "旧笔记",
    });

    const result = buildMultiShotTransferDraft(current, existingTarget);

    assert.equal(result.sourceVideoKey, "video/promo-20s.mp4");
    assert.equal(result.trimRange, undefined);
    assert.deepEqual(result.characterKeys, ["char/1.png"]);
    assert.equal(result.personaId, "persona-1");
    assert.deepEqual(result.productKeys, ["prod/1.png"]);
    assert.equal(result.productId, "product-1");
    assert.equal(result.templateKey, "multi-template");
    assert.equal(result.aspectRatio, "16:9");
    assert.equal(result.resolution, "720p");
    assert.equal(result.imageModel, "img-target");
    assert.equal(result.videoModel, "vid-target");
    assert.equal(result.notes, "保留开场节奏");
    assert.equal(result.audioStrategy, "mute");
    assert.equal(result.pauseAtCheckpoints, true);
    assert.equal(result.imageQuality, "high");
    assert.equal(result.imageResolution, "2K");
    assert.ok(result.updatedAt >= 100);
});

test("buildMultiShotTransferDraft falls back to target draft assets and notes when current draft lacks them", () => {
    const current = makeDraft({
        sourceVideoKey: "video/promo-20s.mp4",
        notes: "   ",
    });
    const existingTarget = makeDraft({
        characterKeys: ["char/existing.png"],
        personaId: "persona-existing",
        productKeys: ["prod/existing.png"],
        productId: "product-existing",
        templateKey: "multi-template",
        notes: "已有脚本要求",
    });

    const result = buildMultiShotTransferDraft(current, existingTarget);

    assert.equal(result.sourceVideoKey, "video/promo-20s.mp4");
    assert.deepEqual(result.characterKeys, ["char/existing.png"]);
    assert.equal(result.personaId, "persona-existing");
    assert.deepEqual(result.productKeys, ["prod/existing.png"]);
    assert.equal(result.productId, "product-existing");
    assert.equal(result.templateKey, "multi-template");
    assert.equal(result.notes, "已有脚本要求");
});
