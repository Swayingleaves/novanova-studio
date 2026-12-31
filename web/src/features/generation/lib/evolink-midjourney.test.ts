import assert from "node:assert/strict";
import test from "node:test";

import { createModelChannel, defaultConfig, type AiConfig } from "@/features/settings/stores/use-config-store";
import {
    DEFAULT_MIDJOURNEY_IMAGE_PARAMS,
    compactMidjourneyParams,
    countActiveMidjourneyAdvancedParams,
    formatMidjourneySettingsSummary,
    isEvolinkMidjourneyModel,
    normalizeMidjourneyParamsForVersion,
    resolveEvolinkMidjourneyVersion,
    validateMidjourneyParams,
} from "./evolink-midjourney.ts";

function makeConfig(apiFormat: AiConfig["apiFormat"], models: string[], channelId = "ev-1"): AiConfig {
    const channel = createModelChannel({ id: channelId, name: "Evo", apiFormat, models });
    return {
        ...defaultConfig,
        apiFormat,
        channels: [channel],
        imageModels: models.map((m) => `${channelId}::${m}`),
        imageModel: models[0] ? `${channelId}::${models[0]}` : "",
    };
}

test("resolveEvolinkMidjourneyVersion 仅精确匹配 evolink 渠道的 mj-v8.2 / mj-v8.1 / mj-v7", () => {
    const evo = makeConfig("evolink", ["mj-v8.2", "mj-v8.1", "mj-v7", "mj-v8.2-variation", "mj-v7-upscale", "mj-v8.1-remix", "mj-v8.2-edit", "mj-v7-pan"]);
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v8.2"), "v8.2");
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::MJ-V8.1 "), "v8.1");
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v7"), "v7");
    assert.equal(isEvolinkMidjourneyModel(evo, "ev-1::mj-v8.2"), true);

    // 排除所有派生模型
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v8.2-variation"), null);
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v7-upscale"), null);
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v8.1-remix"), null);
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v8.2-edit"), null);
    assert.equal(resolveEvolinkMidjourneyVersion(evo, "ev-1::mj-v7-pan"), null);
    assert.equal(isEvolinkMidjourneyModel(evo, "ev-1::mj-v8.2-variation"), false);

    // 非 evolink 渠道不生效
    const openai = makeConfig("openai", ["mj-v8.2"], "oa-1");
    assert.equal(resolveEvolinkMidjourneyVersion(openai, "oa-1::mj-v8.2"), null);

    // 缺失渠道前缀指向已删除渠道时不应误判
    const deleted = { ...evo, channels: [createModelChannel({ id: "other", apiFormat: "evolink", models: ["mj-v8.2"] })] };
    assert.equal(resolveEvolinkMidjourneyVersion(deleted, "ev-1::mj-v8.2"), null);
});

test("normalizeMidjourneyParamsForVersion 处理版本不支持与互斥联动", () => {
    const v82Draft = normalizeMidjourneyParamsForVersion("v8.2", {
        speed: "draft",
        quality: "hd",
        tile: true,
        detailQuality: 3,
        sv: 4,
        oref: "https://example.com/a.png",
        ow: 250,
        personalize: "abc",
    });
    assert.equal(v82Draft.speed, "draft");
    assert.equal(v82Draft.quality, "standard");
    assert.equal(v82Draft.tile, false);
    assert.equal(v82Draft.detailQuality, 3);
    assert.equal(v82Draft.sv, undefined);
    assert.equal(v82Draft.oref, undefined);
    assert.equal(v82Draft.ow, undefined);
    assert.equal(v82Draft.personalize, "abc");

    const v81Turbo = normalizeMidjourneyParamsForVersion("v8.1", {
        speed: "turbo",
        detailQuality: 2,
        sv: 6,
    });
    assert.equal(v81Turbo.speed, "fast");
    assert.equal(v81Turbo.detailQuality, 1);
    assert.equal(v81Turbo.sv, undefined);

    const v7Turbo = normalizeMidjourneyParamsForVersion("v7", {
        speed: "turbo",
        quality: "hd",
        seed: 12345,
        personalize: "xyz",
        sv: 5,
        oref: "https://example.com/ref.png",
        ow: 300,
    });
    assert.equal(v7Turbo.speed, "turbo");
    assert.equal(v7Turbo.quality, undefined);
    assert.equal(v7Turbo.seed, undefined);
    assert.equal(v7Turbo.personalize, undefined);
    assert.equal(v7Turbo.sv, 5);
    assert.equal(v7Turbo.oref, "https://example.com/ref.png");
    assert.equal(v7Turbo.ow, 300);
});

test("compactMidjourneyParams 剔除默认值、空值与未启用联动字段", () => {
    assert.deepEqual(compactMidjourneyParams("v8.2", { ...DEFAULT_MIDJOURNEY_IMAGE_PARAMS }), {});
    assert.deepEqual(
        compactMidjourneyParams("v8.2", {
            speed: "fast",
            quality: "hd",
            detailQuality: 4,
            stylize: 250,
            sw: 500,
            sv: 6,
            sref: "",
            no: "   ",
            seed: "42",
        }),
        {
            quality: "hd",
            detailQuality: 4,
            stylize: 250,
            seed: 42,
        },
    );
    assert.deepEqual(
        compactMidjourneyParams("v7", {
            speed: "draft",
            sref: "random",
            sw: 300,
            sv: 3,
            oref: "https://example.com/object.png",
            ow: 400,
        }),
        {
            speed: "draft",
            sref: "random",
            sw: 300,
            sv: 3,
            oref: "https://example.com/object.png",
            ow: 400,
        },
    );
});

test("countActiveMidjourneyAdvancedParams 正确统计非默认进阶项", () => {
    assert.equal(countActiveMidjourneyAdvancedParams("v8.2", { speed: "draft", quality: "hd" }), 0);
    assert.equal(
        countActiveMidjourneyAdvancedParams("v8.2", {
            speed: "fast",
            stylize: 300,
            raw: true,
            sref: "random",
            sw: 200,
            sv: 6,
            personalize: "code1",
        }),
        6,
    );
});

test("validateMidjourneyParams 校验空提示词、种子、URL、互斥与 exp 警告", () => {
    assert.ok(validateMidjourneyParams("v8.2", {}, { prompt: "   ", referenceCount: 1 }).errors.length > 0);
    assert.equal(validateMidjourneyParams("v8.2", {}, { prompt: "   ", referenceCount: 2 }).errors.length, 0);

    assert.ok(validateMidjourneyParams("v8.2", { seed: -5 }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v8.2", { seed: "abc" }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.equal(validateMidjourneyParams("v8.2", { seed: "4294967295" }, { prompt: "cat", referenceCount: 0 }).errors.length, 0);

    assert.ok(validateMidjourneyParams("v8.2", { sref: "not-a-url" }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.equal(validateMidjourneyParams("v8.2", { sref: "random" }, { prompt: "cat", referenceCount: 0 }).errors.length, 0);
    assert.equal(validateMidjourneyParams("v8.2", { sref: "https://a.com/1.png https://b.com/2.jpg" }, { prompt: "cat", referenceCount: 0 }).errors.length, 0);

    assert.ok(validateMidjourneyParams("v8.2", { speed: "draft", quality: "hd" }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v8.2", { speed: "draft", tile: true }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v8.2", { personalize: "p1", weird: 100 }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);

    assert.ok(validateMidjourneyParams("v7", { speed: "turbo", seed: 10 }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v7", { oref: "https://a.com/o.png", detailQuality: 4 }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v7", { oref: "bad-url" }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);

    const expWarn = validateMidjourneyParams("v8.2", { exp: 30 }, { prompt: "cat", referenceCount: 0 });
    assert.equal(expWarn.errors.length, 0);
    assert.equal(expWarn.warnings.length, 1);

    // 长度预检：V8.2 正文≤1024 且总长≤2048、V8.1 总长≤1024、V7 总长≤8192
    assert.ok(validateMidjourneyParams("v8.2", {}, { prompt: "a".repeat(1025), referenceCount: 0 }).errors.length > 0);
    assert.equal(
        validateMidjourneyParams("v8.2", {}, { prompt: `https://example.com/${"x".repeat(600)}.png ${"a".repeat(1000)}`, referenceCount: 0 }).errors.length,
        0,
    );
    assert.ok(
        validateMidjourneyParams("v8.2", {}, { prompt: `https://example.com/${"x".repeat(1200)}.png ${"a".repeat(900)}`, referenceCount: 0 }).errors.length > 0,
    );
    assert.ok(validateMidjourneyParams("v8.1", {}, { prompt: "a".repeat(1025), referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v7", {}, { prompt: "a".repeat(8193), referenceCount: 0 }).errors.length > 0);

    // V8.2 正文剥离尾部 --参数 后校验 1024 限制
    const tailFlags = ` --sref https://example.com/${"s".repeat(220)}.png --no ${"x".repeat(60)}`;
    assert.equal(
        validateMidjourneyParams("v8.2", {}, { prompt: `${"a".repeat(900)}${tailFlags}`, referenceCount: 0 }).errors.length,
        0,
    );
    assert.ok(
        validateMidjourneyParams("v8.2", {}, { prompt: `${"a".repeat(1025)}${tailFlags}`, referenceCount: 0 }).errors.length > 0,
    );

    // --sref 支持数字风格码及 URL/风格码可选权重，仍拦截非法字符串
    assert.equal(validateMidjourneyParams("v8.2", { sref: "123456789" }, { prompt: "cat", referenceCount: 0 }).errors.length, 0);
    assert.equal(validateMidjourneyParams("v8.2", { sref: "https://a.jpg::2 987654::1" }, { prompt: "cat", referenceCount: 0 }).errors.length, 0);
    assert.ok(validateMidjourneyParams("v8.2", { sref: "not-a-url" }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);

    // 依赖预检：--sref / --oref 需正文、--iw 需参考图、纯多图无正文禁止 --s / --w
    assert.ok(validateMidjourneyParams("v8.2", { sref: "random" }, { prompt: "https://example.com/a.png https://example.com/b.png", referenceCount: 0 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v7", { oref: "https://example.com/o.png" }, { prompt: "", referenceCount: 2 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v8.2", { iw: 1.5 }, { prompt: "cat", referenceCount: 0 }).errors.length > 0);
    assert.equal(validateMidjourneyParams("v8.2", { iw: 1.5 }, { prompt: "cat", referenceCount: 1 }).errors.length, 0);
    assert.equal(validateMidjourneyParams("v8.2", { iw: 1.5 }, { prompt: "https://example.com/r.png cat", referenceCount: 0 }).errors.length, 0);
    assert.ok(validateMidjourneyParams("v8.2", { stylize: 300 }, { prompt: "", referenceCount: 2 }).errors.length > 0);
    assert.ok(validateMidjourneyParams("v8.2", { weird: 500 }, { prompt: "", referenceCount: 2 }).errors.length > 0);

    // 支持自定义 translator 返回 i18n 文案
    const custom = validateMidjourneyParams(
        "v8.2",
        { speed: "draft", quality: "hd" },
        { prompt: "cat", referenceCount: 0 },
        (key) => `i18n:${key}`,
    );
    assert.deepEqual(custom.errors, ["i18n:generation.mjErrDraftHdConflict"]);
});

test("formatMidjourneySettingsSummary 按版本格式化摘要", () => {
    const tr = (key: string, values?: Record<string, unknown>) => {
        if (key === "generation.mjQualityStandardShort") return "标准";
        if (key === "generation.mjQualityHdShort") return "高清 2K";
        if (key === "generation.mjAdvancedSummary") return `${values?.value0}项进阶`;
        return key;
    };
    assert.equal(formatMidjourneySettingsSummary("v8.2", { speed: "fast", quality: "standard" }, "16:9", tr), "Fast · 标准 · 16:9");
    assert.equal(formatMidjourneySettingsSummary("v8.2", { speed: "fast", quality: "hd", stylize: 300, raw: true }, "4:3", tr), "Fast · 高清 2K · 4:3 · 2项进阶");
    assert.equal(formatMidjourneySettingsSummary("v7", { speed: "turbo", chaos: 20 }, "1:1", tr), "Turbo · 1:1 · 1项进阶");
});
