import assert from "node:assert/strict";
import test from "node:test";

import { collectShotReferenceImages } from "./shot-reference-images.ts";
import { evaluateShotVideoStaleness, resolveShotVideoMode } from "./video-staleness.ts";
import type {
    ComicDramaAsset,
    ComicDramaAssetVersion,
    ComicDramaMediaResult,
    ComicDramaPromptVersion,
    ComicDramaShot,
} from "../types.ts";

function makeMedia(
    overrides: Partial<ComicDramaMediaResult> & Pick<ComicDramaMediaResult, "id" | "targetType" | "targetId" | "mediaType">,
): ComicDramaMediaResult {
    return {
        status: "completed",
        adopted: true,
        inputSnapshot: {},
        resultData: {},
        createdAt: "2026-10-28T10:00:00Z",
        ...overrides,
    };
}

function makePrompt(id: string, versionNumber: number, prompt: string): ComicDramaPromptVersion {
    return {
        id,
        shotId: "shot-1",
        versionNumber,
        sourceType: "ai",
        prompt,
        sourceSnapshot: {},
        model: "m",
        chargedCredits: "0",
        status: "adopted",
        createdAt: "2026-10-28T10:00:00Z",
    };
}

test("resolveShotVideoMode covers all branches accurately", () => {
    // 0 张参考图：空能力列表默认走文生视频并给出弱一致性警示
    const t2vEmptyCaps = resolveShotVideoMode(0, []);
    assert.equal(t2vEmptyCaps.mode, "text-to-video");
    assert.equal(t2vEmptyCaps.label, "文生视频");
    assert.ok(t2vEmptyCaps.warning);

    // 0 张参考图：明确支持文生视频
    const t2v = resolveShotVideoMode(0, ["text-to-video", "image-to-video"]);
    assert.equal(t2v.mode, "text-to-video");
    assert.ok(t2v.warning);

    // 0 张参考图：明确不支持文生视频
    const t2vBlocked = resolveShotVideoMode(0, ["image-to-video"]);
    assert.equal(t2vBlocked.mode, "unsupported");
    assert.equal(t2vBlocked.label, "模型不支持");
    assert.ok(t2vBlocked.blockingError);

    // 有参考图但模型既不支持 I2V 也不支持 R2V
    const refBlocked = resolveShotVideoMode(2, ["text-to-video"]);
    assert.equal(refBlocked.mode, "unsupported");
    assert.ok(refBlocked.blockingError);

    // 多图：支持 R2V
    const r2vMulti = resolveShotVideoMode(3, ["image-to-video", "reference-to-video"]);
    assert.equal(r2vMulti.mode, "reference-to-video");
    assert.equal(r2vMulti.label, "多图参考");
    assert.equal(r2vMulti.warning, undefined);

    // 多图：仅支持 I2V 但配置支持多张参考图（如 minimax_h3_fast max=6）→ 正常多图图生且无警告
    const i2vMultiAllowed = resolveShotVideoMode(4, ["text-to-video", "image-to-video"], {
        maxImageToVideoImages: 6,
        maxReferenceToVideoImages: 6,
    });
    assert.equal(i2vMultiAllowed.mode, "image-to-video");
    assert.equal(i2vMultiAllowed.label, "多图图生");
    assert.equal(i2vMultiAllowed.warning, undefined);

    // 多图：仅支持 I2V 且单图上限 = 1 → 给降级提示
    const i2vDowngrade = resolveShotVideoMode(3, ["image-to-video"], {
        maxImageToVideoImages: 1,
        maxReferenceToVideoImages: 9,
    });
    assert.equal(i2vDowngrade.mode, "image-to-video");
    assert.equal(i2vDowngrade.label, "图生视频");
    assert.ok(i2vDowngrade.warning);

    // 多图：超出模型参考图上限 → unsupported 阻断
    const i2vExceeded = resolveShotVideoMode(7, ["image-to-video"], {
        maxImageToVideoImages: 6,
        maxReferenceToVideoImages: 6,
    });
    assert.equal(i2vExceeded.mode, "unsupported");
    assert.equal(i2vExceeded.label, "参考图超限");
    assert.ok(i2vExceeded.blockingError);

    // 单图：空能力列表 / 支持 I2V / 仅支持 R2V
    assert.equal(resolveShotVideoMode(1, []).mode, "image-to-video");
    assert.equal(resolveShotVideoMode(1, ["image-to-video", "reference-to-video"]).mode, "image-to-video");
    assert.equal(resolveShotVideoMode(1, ["reference-to-video"]).mode, "reference-to-video");
});

test("evaluateShotVideoStaleness detects all 4 stale reasons and ignores URL query signature refresh", () => {
    const refs = [
        {
            key: "shot:shot-1",
            sourceType: "shot" as const,
            sourceId: "shot-1",
            assetType: "storyboard" as const,
            url: "https://cdn.example.com/frame.png?token=new-sig&exp=999",
            name: "镜头 #1 首帧",
        },
        {
            key: "assetVersion:v1",
            sourceType: "assetVersion" as const,
            sourceId: "v1",
            assetType: "character" as const,
            storageKey: "assets/hero.png",
            url: "https://cdn.example.com/hero.png?token=new",
            name: "陈钥",
        },
    ];
    const promptV1 = makePrompt("p1", 1, "提示词 v1");

    // 1. needsUpdate
    const needsUpdateMedia = makeMedia({
        id: "m1",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        status: "needsUpdate",
    });
    assert.equal(evaluateShotVideoStaleness({ videoMedia: needsUpdateMedia, adoptedPrompt: promptV1, currentRefs: refs }).stale, true);

    // 2. 旧文生视频现已补齐参考图
    const oldT2VMedia = makeMedia({
        id: "m2",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: { videoGenerationMode: "text-to-video", referenceImages: [] },
    });
    const staleT2V = evaluateShotVideoStaleness({ videoMedia: oldT2VMedia, adoptedPrompt: promptV1, currentRefs: refs });
    assert.equal(staleT2V.stale, true);
    assert.ok(staleT2V.reason.includes("参考图"));

    // 3. URL 临时签名 query 刷新不应误报过期
    const freshMedia = makeMedia({
        id: "m3",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: {
            videoGenerationMode: "reference-to-video",
            promptVersionId: "p1",
            prompt: "提示词 v1",
            referenceImages: [
                { url: "https://cdn.example.com/frame.png?token=old-sig&exp=111" },
                { storageKey: "assets/hero.png", url: "https://cdn.example.com/hero.png?token=old" },
            ],
        },
    });
    assert.equal(evaluateShotVideoStaleness({ videoMedia: freshMedia, adoptedPrompt: promptV1, currentRefs: refs }).stale, false);

    // 3b. 参考图顺序/身份变更应报过期
    const reorderedMedia = makeMedia({
        id: "m4",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: {
            videoGenerationMode: "reference-to-video",
            promptVersionId: "p1",
            referenceImages: [
                { storageKey: "assets/hero.png" },
                { url: "https://cdn.example.com/frame.png" },
            ],
        },
    });
    assert.equal(evaluateShotVideoStaleness({ videoMedia: reorderedMedia, adoptedPrompt: promptV1, currentRefs: refs }).stale, true);

    // 4a. promptVersionId 升级
    const promptV2 = makePrompt("p2", 2, "提示词 v2");
    const staleVersion = evaluateShotVideoStaleness({ videoMedia: freshMedia, adoptedPrompt: promptV2, currentRefs: refs });
    assert.equal(staleVersion.stale, true);
    assert.ok(staleVersion.reason.includes("v2"));

    // 4b. 无 promptVersionId 时回退比对 prompt 正文升级
    const legacyPromptMedia = makeMedia({
        id: "m5",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: {
            videoGenerationMode: "reference-to-video",
            prompt: "提示词 v1",
            referenceImages: [
                { url: "https://cdn.example.com/frame.png?token=old-sig&exp=111" },
                { storageKey: "assets/hero.png", url: "https://cdn.example.com/hero.png?token=old" },
            ],
        },
    });
    const editedPrompt = makePrompt("p1", 1, "提示词 v1（手动修改）");
    const staleBody = evaluateShotVideoStaleness({ videoMedia: legacyPromptMedia, adoptedPrompt: editedPrompt, currentRefs: refs });
    assert.equal(staleBody.stale, true);
    assert.ok(staleBody.reason.includes("正文"));

    // 5. snapshot.referenceCount 字段名精确对齐服务端：
    //    5a. referenceCount: 2（无 referenceImages）且当前 2 张 → 不误报“旧视频为文生视频”
    const countTwoMedia = makeMedia({
        id: "m6",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: { referenceCount: 2 },
    });
    assert.equal(evaluateShotVideoStaleness({ videoMedia: countTwoMedia, adoptedPrompt: null, currentRefs: refs }).stale, false);

    //    5b. referenceCount: 0 且当前 1 张 → 准确判定过期（旧视频为文生视频）
    const countZeroMedia = makeMedia({
        id: "m7",
        targetType: "shot",
        targetId: "shot-1",
        mediaType: "video",
        inputSnapshot: { referenceCount: 0 },
    });
    const staleZero = evaluateShotVideoStaleness({ videoMedia: countZeroMedia, adoptedPrompt: null, currentRefs: [refs[0]] });
    assert.equal(staleZero.stale, true);
    assert.ok(staleZero.reason.includes("文生视频"));
});

test("collectShotReferenceImages puts storyboard frame first and resolves assets in binding order", () => {
    const shot = {
        id: "shot-1",
        shotNumber: 3,
        assetVersionIds: ["v-hero", "v-room", "v-empty"],
    } as ComicDramaShot;
    const assets = [
        { id: "a-hero", assetType: "character", name: "陈钥" },
        { id: "a-room", assetType: "scene", name: "舰桥" },
        { id: "a-empty", assetType: "prop", name: "怀表" },
    ] as ComicDramaAsset[];
    const versions = [
        { id: "v-hero", assetId: "a-hero", versionName: "默认", referenceMedia: [{ url: "https://cdn.example.com/hero-upload.png" }] },
        { id: "v-room", assetId: "a-room", versionName: "默认", referenceMedia: [{ url: "https://cdn.example.com/room-upload.png" }] },
        { id: "v-empty", assetId: "a-empty", versionName: "默认", referenceMedia: [] },
    ] as unknown as ComicDramaAssetVersion[];
    const media: ComicDramaMediaResult[] = [
        makeMedia({
            id: "img-hero",
            targetType: "assetVersion",
            targetId: "v-hero",
            mediaType: "image",
            resultData: { item: { storageKey: "gen/hero.png", url: "https://cdn.example.com/hero-gen.png" } },
        }),
        makeMedia({
            id: "img-frame",
            targetType: "shot",
            targetId: "shot-1",
            mediaType: "image",
            resultData: { item: { storageKey: "gen/frame.png", url: "https://cdn.example.com/frame.png" } },
        }),
    ];

    const collected = collectShotReferenceImages(shot, media, versions, assets);
    assert.equal(collected.length, 3);
    assert.equal(collected[0].sourceType, "shot");
    assert.equal(collected[0].assetType, "storyboard");
    assert.equal(collected[0].name, "镜头 #3 首帧");
    assert.equal(collected[1].sourceId, "v-hero");
    assert.equal(collected[1].url, "https://cdn.example.com/hero-gen.png");
    assert.equal(collected[1].name, "陈钥");
    assert.equal(collected[2].sourceId, "v-room");
    assert.equal(collected[2].assetType, "scene");
    assert.equal(collected[2].url, "https://cdn.example.com/room-upload.png");
    assert.equal(collected[2].name, "舰桥");
});
