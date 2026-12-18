import assert from "node:assert/strict";
import test from "node:test";

import {
    buildAssetImageFileName,
    collectDownloadableAssetImages,
    dedupeZipEntryName,
    inferImageExtension,
    resolveAssetPrimaryImage,
    resolveAssetVersionImageSource,
    sanitizeFileNameSegment,
} from "./asset-image-download.ts";
import type {
    ComicDramaAsset,
    ComicDramaAssetVersion,
    ComicDramaMediaResult,
} from "../types";

function makeAsset(id: string, name: string, assetType: ComicDramaAsset["assetType"] = "character"): ComicDramaAsset {
    return {
        id,
        assetType,
        name,
        description: "",
        voicePreference: {},
        usageStatus: "active",
        revision: 1,
    };
}

function makeVersion(
    id: string,
    assetId: string,
    versionName: string,
    referenceMedia: Array<Record<string, unknown>> = [],
): ComicDramaAssetVersion {
    return {
        id,
        assetId,
        versionName,
        variantType: "default",
        appearanceDescription: "",
        referenceMedia,
        attributes: {},
        status: "active",
        revision: 1,
    };
}

function makeMedia(
    id: string,
    targetId: string,
    status: ComicDramaMediaResult["status"],
    resultData: Record<string, unknown>,
): ComicDramaMediaResult {
    return {
        id,
        targetType: "assetVersion",
        targetId,
        mediaType: "image",
        inputSnapshot: {},
        resultData,
        status,
        adopted: false,
    };
}

test("resolveAssetVersionImageSource 优先读取已完成或待更新的生成图，无生成图时回退参考图", () => {
    const version = makeVersion("v1", "a1", "默认", [
        { storageKey: "ref/upload-1.png", url: "https://cdn.example.com/ref.png", mimeType: "image/png" },
    ]);

    const ignoredMedia = [
        makeMedia("m1", "v1", "queued", { items: [{ url: "https://cdn.example.com/q.png" }] }),
        makeMedia("m2", "v1", "processing", { items: [{ url: "https://cdn.example.com/p.png" }] }),
        makeMedia("m3", "v1", "failed", { items: [{ url: "https://cdn.example.com/f.png" }] }),
    ];
    assert.deepEqual(resolveAssetVersionImageSource(version, ignoredMedia), {
        url: "https://cdn.example.com/ref.png",
        storageKey: "ref/upload-1.png",
        mimeType: "image/png",
    });

    const completedMedia = [
        ...ignoredMedia,
        makeMedia("m4", "v1", "completed", {
            items: [{ url: "https://cdn.example.com/gen.webp", storageKey: "gen/v1.webp", mimeType: "image/webp" }],
        }),
    ];
    assert.deepEqual(resolveAssetVersionImageSource(version, completedMedia), {
        url: "https://cdn.example.com/gen.webp",
        storageKey: "gen/v1.webp",
        mimeType: "image/webp",
    });

    const needsUpdateMedia = [
        makeMedia("m5", "v1", "needsUpdate", {
            item: { url: "https://cdn.example.com/old.jpg", storageKey: "gen/v1-old.jpg", mimeType: "image/jpeg" },
        }),
    ];
    assert.deepEqual(resolveAssetVersionImageSource(version, needsUpdateMedia), {
        url: "https://cdn.example.com/old.jpg",
        storageKey: "gen/v1-old.jpg",
        mimeType: "image/jpeg",
    });

    const emptyVersion = makeVersion("v2", "a1", "空白");
    assert.equal(resolveAssetVersionImageSource(emptyVersion, completedMedia), null);
});

test("resolveAssetPrimaryImage 与 collectDownloadableAssetImages 跳过无图项并提取正确来源", () => {
    const a1 = makeAsset("a1", "陈键", "character");
    const a2 = makeAsset("a2", "笔", "prop");
    const v1Empty = makeVersion("v1", "a1", "战损");
    const v2HasRef = makeVersion("v2", "a1", "默认", [{ url: "https://cdn.example.com/chen.png" }]);
    const v3HasGen = makeVersion("v3", "a1", "雨夜");
    const v4Empty = makeVersion("v4", "a2", "默认");

    const versionsByAsset = {
        a1: [v1Empty, v2HasRef, v3HasGen],
        a2: [v4Empty],
    };
    const media = [
        makeMedia("m1", "v3", "completed", { items: [{ storageKey: "gen/rain.png", url: "" }] }),
    ];

    const primary = resolveAssetPrimaryImage(a1, versionsByAsset.a1, media);
    assert.equal(primary?.version.id, "v2");
    assert.equal(primary?.source.url, "https://cdn.example.com/chen.png");
    assert.equal(resolveAssetPrimaryImage(a2, versionsByAsset.a2, media), null);

    const collected = collectDownloadableAssetImages([a1, a2], versionsByAsset, media);
    assert.deepEqual(collected.map((item) => [item.asset.id, item.version.id, item.source.storageKey || item.source.url]), [
        ["a1", "v2", "https://cdn.example.com/chen.png"],
        ["a1", "v3", "gen/rain.png"],
    ]);
});

test("sanitizeFileNameSegment、inferImageExtension 与 buildAssetImageFileName 正确处理字符清洗与扩展名", () => {
    assert.equal(sanitizeFileNameSegment("  .陈/键:*?<>|. ", "asset"), "陈_键_");
    assert.equal(sanitizeFileNameSegment("  ...  ", "fallback"), "fallback");

    assert.equal(inferImageExtension("image/jpeg; charset=utf-8", "https://x.com/a.png"), "jpg");
    assert.equal(inferImageExtension("image/webp", ""), "webp");
    assert.equal(inferImageExtension(undefined, "https://x.com/path/img.jpeg?token=123#hash"), "jpg");
    assert.equal(inferImageExtension(undefined, "https://x.com/no-ext"), "png");

    assert.equal(buildAssetImageFileName("陈键", "常服", "image/webp"), "陈键-常服.webp");
    assert.equal(buildAssetImageFileName("陈键", "陈键", "image/png"), "陈键.png");
    assert.equal(buildAssetImageFileName("名单", " ", undefined, "https://x.com/list.jpg?v=1"), "名单.jpg");
});

test("dedupeZipEntryName 为重复路径或同目录重名文件生成唯一名称", () => {
    const used = new Set<string>();
    assert.equal(dedupeZipEntryName("人物/陈键-默认.png", used), "人物/陈键-默认.png");
    assert.equal(dedupeZipEntryName("人物/陈键-默认.png", used), "人物/陈键-默认-2.png");
    assert.equal(dedupeZipEntryName("人物/陈键-默认.png", used), "人物/陈键-默认-3.png");
    assert.equal(dedupeZipEntryName("道具/名单.webp", used), "道具/名单.webp");
});
