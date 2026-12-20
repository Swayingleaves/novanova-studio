import assert from "node:assert/strict";
import test from "node:test";
import {
    assetImageShapeHint,
    defaultAssetGenSize,
    getAssetGenSizeOptions,
    normalizeAssetGenSizeOption,
    parseAssetGenSizeOption,
} from "./asset-image-options";

const mockTranslate = (key: string) => key;

test("场景资产默认使用 16:9 四宫格多视角预设，人物道具与混合类型保持原有默认", () => {
    assert.equal(defaultAssetGenSize(["scene"], "9:16"), "16:9::quadView");
    assert.equal(defaultAssetGenSize(["scene", "scene"], "1:1"), "16:9::quadView");
    assert.equal(defaultAssetGenSize(["character"], "16:9"), "3:2");
    assert.equal(defaultAssetGenSize(["prop"], "16:9"), "3:2");
    assert.equal(defaultAssetGenSize(["character", "scene"], "9:16"), "9:16");
    assert.equal(defaultAssetGenSize([], ""), "1:1");
});

test("历史缓存的纯比例在场景模式下平滑迁移到对应预设，非场景模式剥离复合后缀", () => {
    assert.equal(normalizeAssetGenSizeOption("16:9", ["scene"], "9:16"), "16:9::quadView");
    assert.equal(normalizeAssetGenSizeOption("3:2", ["scene"], "16:9"), "3:2::quadView");
    assert.equal(normalizeAssetGenSizeOption("1:1", ["scene"], "16:9"), "1:1::panoramic");
    assert.equal(normalizeAssetGenSizeOption("9:16", ["scene"], "16:9"), "9:16::panoramic");
    assert.equal(normalizeAssetGenSizeOption("3:4", ["scene"], "16:9"), "3:4::panoramic");
    assert.equal(normalizeAssetGenSizeOption("16:9::isometric", ["scene"], "16:9"), "16:9::isometric");
    assert.equal(normalizeAssetGenSizeOption("bad-value", ["scene"], "16:9"), "16:9::quadView");
    assert.equal(normalizeAssetGenSizeOption("16:9::isometric", ["character"], "16:9"), "16:9");
});

test("复合选项正确拆分为纯 size 与可选 sceneViewMode", () => {
    assert.deepEqual(parseAssetGenSizeOption("16:9::quadView"), { size: "16:9", sceneViewMode: "quadView" });
    assert.deepEqual(parseAssetGenSizeOption("16:9::panoramic"), { size: "16:9", sceneViewMode: "panoramic" });
    assert.deepEqual(parseAssetGenSizeOption("1:1::isometric"), { size: "1:1", sceneViewMode: "isometric" });
    assert.deepEqual(parseAssetGenSizeOption("3:2"), { size: "3:2" });
    assert.deepEqual(parseAssetGenSizeOption("16:9::invalid"), { size: "16:9" });
});

test("纯场景提供视图预设选项且形态说明随模式动态切换", () => {
    const sceneOptions = getAssetGenSizeOptions(mockTranslate, ["scene"]);
    assert.equal(sceneOptions.length, 8);
    assert.equal(sceneOptions[0]?.value, "16:9::quadView");
    assert.ok(sceneOptions.some((item) => item.value === "16:9::isometric"));
    assert.ok(sceneOptions.some((item) => item.value === "16:9::panoramic"));

    const charOptions = getAssetGenSizeOptions(mockTranslate, ["character"]);
    assert.equal(charOptions.length, 5);
    assert.equal(charOptions[2]?.value, "16:9");

    assert.equal(assetImageShapeHint(["scene"], mockTranslate, "quadView"), "comicDrama.scenesUseQuadViewReferenceSheet");
    assert.equal(assetImageShapeHint(["scene"], mockTranslate, "panoramic"), "comicDrama.scenesUsePanoramicEmptyReference");
    assert.equal(assetImageShapeHint(["scene"], mockTranslate, "isometric"), "comicDrama.scenesUseIsometricCutawayReference");
    assert.equal(assetImageShapeHint(["scene"], mockTranslate), "comicDrama.scenesUseQuadViewReferenceSheet");
});
