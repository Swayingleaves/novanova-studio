import assert from "node:assert/strict";
import test from "node:test";
import {
    DEFAULT_NARRATIVE_RHYTHM,
    MAX_NARRATIVE_RHYTHM_LENGTH,
    NARRATIVE_RHYTHM_PRESETS,
    filterNarrativeRhythmPresets,
    finalizeNarrativeRhythm,
    normalizeNarrativeRhythmInput,
} from "./narrative-rhythm";

test("默认叙事节奏与预设列表保留原有 4 项并扩充至 12 项", () => {
    assert.equal(DEFAULT_NARRATIVE_RHYTHM, "紧凑利落");
    assert.equal(NARRATIVE_RHYTHM_PRESETS.length, 12);
    assert.deepEqual(
        NARRATIVE_RHYTHM_PRESETS.slice(0, 4).map((item) => item.value),
        ["紧凑利落", "高潮反转", "舒缓写意", "激烈打斗"],
    );
});

test("filterNarrativeRhythmPresets 在空值或精确匹配预设时返回全部预设", () => {
    assert.equal(filterNarrativeRhythmPresets("").length, NARRATIVE_RHYTHM_PRESETS.length);
    assert.equal(filterNarrativeRhythmPresets("   ").length, NARRATIVE_RHYTHM_PRESETS.length);
    assert.equal(filterNarrativeRhythmPresets("紧凑利落").length, NARRATIVE_RHYTHM_PRESETS.length);
    assert.equal(filterNarrativeRhythmPresets(" 悬疑铺垫 ").length, NARRATIVE_RHYTHM_PRESETS.length);
});

test("filterNarrativeRhythmPresets 支持按名称与提示关键词过滤并在自定义文案时返回空列表", () => {
    assert.deepEqual(
        filterNarrativeRhythmPresets("爽感").map((item) => item.value),
        ["快节奏爽感"],
    );
    assert.deepEqual(
        filterNarrativeRhythmPresets("微表情").map((item) => item.value),
        ["细腻抒情"],
    );
    assert.deepEqual(
        filterNarrativeRhythmPresets("前慢后快，结尾急停卡点"),
        [],
    );
});

test("normalizeNarrativeRhythmInput 与 finalizeNarrativeRhythm 正确处理空值、空白与超长截断", () => {
    assert.equal(normalizeNarrativeRhythmInput(undefined), "");
    assert.equal(normalizeNarrativeRhythmInput(" 快慢交替 "), " 快慢交替 ");
    assert.equal(
        normalizeNarrativeRhythmInput("节".repeat(MAX_NARRATIVE_RHYTHM_LENGTH + 15)).length,
        MAX_NARRATIVE_RHYTHM_LENGTH,
    );

    assert.equal(finalizeNarrativeRhythm(undefined), "");
    assert.equal(finalizeNarrativeRhythm("  快慢交替，结尾卡点  "), "快慢交替，结尾卡点");
    assert.equal(
        finalizeNarrativeRhythm(`  ${"奏".repeat(MAX_NARRATIVE_RHYTHM_LENGTH + 10)}  `).length,
        MAX_NARRATIVE_RHYTHM_LENGTH,
    );
});
