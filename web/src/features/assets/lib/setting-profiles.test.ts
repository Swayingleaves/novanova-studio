import assert from "node:assert/strict";
import test from "node:test";

import {
    compactItemProfile,
    compactSceneProfile,
    filledSceneStages,
    firstItemCover,
    firstSceneCover,
    itemProfileSearchText,
    itemProfileSummary,
    sceneProfileSearchText,
    sceneProfileSummary,
    sceneTimeStagesEnabled,
} from "./setting-profiles.ts";

test("物品设定档案保留主图、三视图及四项文字属性并生成摘要", () => {
    const compacted = compactItemProfile({
        mainImage: { dataUrl: "https://example.com/sword-main.png", width: 800, height: 800, bytes: 100, mimeType: "image/png" },
        threeViewSheet: { dataUrl: "https://example.com/sword-3view.png", width: 1200, height: 800, bytes: 200, mimeType: "image/png" },
        category: "  武器 ",
        material: " 做旧玄铁 ",
        dimensions: " 约 110cm ",
        note: " 剑格刻星纹 ",
    });

    assert.ok(compacted);
    assert.equal(compacted.category, "武器");
    assert.equal(firstItemCover(compacted)?.dataUrl, "https://example.com/sword-main.png");
    assert.equal(itemProfileSummary(compacted), "武器 · 做旧玄铁 · 约 110cm · 剑格刻星纹");
    assert.ok(itemProfileSearchText(compacted).includes("星纹"));
    assert.equal(compactItemProfile({ category: "   " }), undefined);
});

test("场景设定档案支持昼夜状态切换、多视角封面兜底和搜索文本拼接", () => {
    const compacted = compactSceneProfile({
        timeStagesEnabled: true,
        stages: {
            default: {
                panorama: { dataUrl: "https://example.com/alley-pano.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                frontView: { dataUrl: "https://example.com/alley-front.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                spaceType: "outdoor",
                weather: " 阴天 ",
                lighting: " 自然漫反射 ",
            },
            night: {
                sideView: { dataUrl: "https://example.com/alley-night-side.png", width: 1920, height: 1080, bytes: 200, mimeType: "image/png" },
                lighting: " 冷蓝月光与灯笼暖光 ",
                note: " 石板路积水反光 ",
            },
            day: {},
        },
    });

    assert.ok(compacted);
    assert.equal(sceneTimeStagesEnabled(compacted), true);
    assert.deepEqual(filledSceneStages(compacted), ["default", "night"]);
    assert.equal(firstSceneCover(compacted)?.dataUrl, "https://example.com/alley-pano.png");
    assert.ok(sceneProfileSummary(compacted).includes("冷蓝月光与灯笼暖光"));
    assert.ok(sceneProfileSearchText(compacted).includes("室外"));
    assert.ok(sceneProfileSearchText(compacted).includes("积水反光"));
});
