import assert from "node:assert/strict";
import test from "node:test";

import type { Asset } from "../stores/use-asset-store.ts";
import { paginateAssets, queryAssets } from "./asset-query.ts";

const assets: Asset[] = [
    {
        id: "text-1",
        kind: "text",
        title: "品牌文案",
        coverUrl: "",
        tags: ["营销"],
        source: "画布",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        data: { content: "夏日新品介绍" },
    },
    {
        id: "image-1",
        kind: "image",
        title: "产品主图",
        coverUrl: "image:cover",
        tags: ["电商"],
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        data: { dataUrl: "image:data", width: 1024, height: 1024, bytes: 100, mimeType: "image/png" },
    },
    {
        id: "audio-1",
        kind: "audio",
        title: "旁白配音",
        coverUrl: "",
        tags: ["配音"],
        source: "Canvas",
        createdAt: "2026-01-03T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
        data: { url: "https://example.com/voice.mp3", storageKey: "audio:1", bytes: 2048, mimeType: "audio/mpeg", durationMs: 5200 },
    },
];

test("素材查询同时支持类型、标题、标签和文本内容", () => {
    assert.deepEqual(queryAssets(assets, { keyword: "夏日", kind: "text" }).map((asset) => asset.id), ["text-1"]);
    assert.deepEqual(queryAssets(assets, { keyword: "电商", kind: "all" }).map((asset) => asset.id), ["image-1"]);
    assert.deepEqual(queryAssets(assets, { keyword: "旁白", kind: "audio" }).map((asset) => asset.id), ["audio-1"]);
    assert.deepEqual(queryAssets(assets, { keyword: "", kind: "audio" }).map((asset) => asset.id), ["audio-1"]);
});

test("自建库素材只出现在对应库，未归库列表不包含它们", () => {
    const character = { ...assets[1], id: "character-1", library: "character" as const, title: "林夏", note: "短发少女" };
    const mixed = [...assets, character];
    assert.deepEqual(queryAssets(mixed, { keyword: "", kind: "all", library: "general" }).map((asset) => asset.id), ["text-1", "image-1", "audio-1"]);
    assert.deepEqual(queryAssets(mixed, { keyword: "短发", kind: "all", library: "character" }).map((asset) => asset.id), ["character-1"]);
    assert.deepEqual(queryAssets(mixed, { keyword: "", kind: "all", library: "scene" }).map((asset) => asset.id), []);
});

test("人物库检索覆盖年龄段里的文字设定", () => {
    const character = {
        ...assets[0],
        id: "character-1",
        library: "character" as const,
        title: "林夏",
        characterProfile: { stages: { youth: { age: "16岁", personality: "冷静", gender: "female" }, middle: { height: "168cm" } } },
    };
    assert.deepEqual(queryAssets([character], { keyword: "冷静", kind: "all", library: "character" }).map((asset) => asset.id), ["character-1"]);
    assert.deepEqual(queryAssets([character], { keyword: "女", kind: "all", library: "character" }).map((asset) => asset.id), ["character-1"]);
    assert.deepEqual(queryAssets([character], { keyword: "168", kind: "all", library: "character" }).map((asset) => asset.id), ["character-1"]);
});

test("物品与场景设定库检索覆盖材质尺寸、空间类型与昼夜设定", () => {
    const item = {
        ...assets[1],
        id: "item-1",
        library: "item" as const,
        title: "玄铁长剑",
        itemProfile: { category: "武器", material: "做旧玄铁", dimensions: "110cm", note: "剑鞘雕云纹" },
    };
    const scene = {
        ...assets[1],
        id: "scene-1",
        library: "scene" as const,
        title: "古镇街巷",
        sceneProfile: {
            timeStagesEnabled: true,
            stages: {
                night: { spaceType: "outdoor", weather: "小雨", lighting: "红灯笼暖光", note: "湿滑青石板" },
            },
        },
    };
    assert.deepEqual(queryAssets([item], { keyword: "做旧玄铁", kind: "all", library: "item" }).map((asset) => asset.id), ["item-1"]);
    assert.deepEqual(queryAssets([item], { keyword: "110cm", kind: "all", library: "item" }).map((asset) => asset.id), ["item-1"]);
    assert.deepEqual(queryAssets([scene], { keyword: "红灯笼", kind: "all", library: "scene" }).map((asset) => asset.id), ["scene-1"]);
    assert.deepEqual(queryAssets([scene], { keyword: "室外", kind: "all", library: "scene" }).map((asset) => asset.id), ["scene-1"]);
});

test("素材分页会把页码限制在有效范围", () => {
    const page = paginateAssets(assets, 9, 1);
    assert.equal(page.page, 3);
    assert.equal(page.totalPages, 3);
    assert.deepEqual(page.items.map((asset) => asset.id), ["audio-1"]);
});
