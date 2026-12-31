package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * Evolink Midjourney 图片系列协议解析与校验单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-31 11:50
 */
class EvolinkMidjourneySupportTest {

    /**
     * 仅精确匹配 mj-v8.2 / mj-v8.1 / mj-v7（忽略大小写与首尾空白），排除所有派生模型。
     */
    @Test
    void shouldMatchOnlyExactMidjourneyImageModels() {
        Assertions.assertEquals(EvolinkMidjourneySupport.Version.V8_2, EvolinkMidjourneySupport.resolveVersion("mj-v8.2").orElse(null));
        Assertions.assertEquals(EvolinkMidjourneySupport.Version.V8_1, EvolinkMidjourneySupport.resolveVersion(" MJ-V8.1 ").orElse(null));
        Assertions.assertEquals(EvolinkMidjourneySupport.Version.V7, EvolinkMidjourneySupport.resolveVersion("mj-v7").orElse(null));
        Assertions.assertTrue(EvolinkMidjourneySupport.isMidjourneyImageModel("mj-v8.2"));

        List<String> excluded = List.of(
                "mj-v8.2-variation", "mj-v8.2-remix", "mj-v8.2-edit", "mj-v8.2-retexture",
                "mj-v8.1-upload-paint", "mj-v7-remove-bg", "mj-v7-upscale", "mj-v7-enhance",
                "mj-v7-pan", "mj-v7-outpaint", "mj-v6", "mj-v8", "midjourney", "");
        for (String model : excluded) {
            Assertions.assertFalse(EvolinkMidjourneySupport.isMidjourneyImageModel(model), "不应匹配派生/非目标模型: " + model);
        }
    }

    /**
     * V8.2 默认参数下应输出 quality=standard、model_params.speed=fast，且绝不包含 size/resolution/image_urls/n。
     */
    @Test
    void shouldBuildDefaultV82PayloadWithoutForbiddenTopLevelFields() {
        Map<String, Object> params = Map.of("size", "16:9", "resolution", "2K", "quality", "high", "count", 4);
        Map<String, Object> payload = EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cyberpunk cat", params, List.of());

        Assertions.assertEquals("mj-v8.2", payload.get("model"));
        Assertions.assertEquals("cyberpunk cat --ar 16:9", payload.get("prompt"));
        Assertions.assertEquals("standard", payload.get("quality"));
        Assertions.assertEquals(Map.of("speed", "fast"), payload.get("model_params"));
        Assertions.assertFalse(payload.containsKey("size"));
        Assertions.assertFalse(payload.containsKey("resolution"));
        Assertions.assertFalse(payload.containsKey("image_urls"));
        Assertions.assertFalse(payload.containsKey("n"));
    }

    /**
     * V8.2 支持全量结构化参数拼装（含 Fastjson2 JSONObject 兼容）、垫图前置与 iw 去尾零。
     */
    @Test
    void shouldAssembleV82StructuredFlagsAndLeadingImages() {
        JSONObject mj = new JSONObject();
        mj.put("speed", "fast");
        mj.put("quality", "hd");
        mj.put("detailQuality", 3);
        mj.put("stylize", 250);
        mj.put("chaos", 20);
        mj.put("exp", 30);
        mj.put("weird", 0);
        mj.put("raw", true);
        mj.put("tile", true);
        mj.put("no", "watermark text");
        mj.put("seed", "4294967295");
        mj.put("iw", 1.5000);
        mj.put("sref", "https://s.example/ref1.png https://s.example/ref2.png");
        mj.put("sw", 400);
        mj.put("sv", 6);
        mj.put("personalize", "abc123");

        Map<String, Object> params = new LinkedHashMap<>();
        params.put("size", "4:3");
        params.put("midjourney", mj);

        Map<String, Object> payload = EvolinkMidjourneySupport.buildPayload(
                "mj-v8.2",
                "a futuristic library",
                params,
                List.of("https://img.example/1.png"));

        Assertions.assertEquals("hd", payload.get("quality"));
        Assertions.assertEquals(Map.of("speed", "fast"), payload.get("model_params"));
        Assertions.assertEquals(
                "https://img.example/1.png a futuristic library --ar 4:3 --q 3 --s 250 --c 20 --exp 30 --raw --tile --no watermark text --seed 4294967295 --iw 1.5 --sref https://s.example/ref1.png https://s.example/ref2.png --sw 400 --sv 6 --p abc123",
                payload.get("prompt"));
    }

    /**
     * 用户在 prompt 中手写的 flag 应优先保留，结构化参数不得重复追加。
     */
    @Test
    void shouldPreferHandwrittenFlagsOverStructuredParameters() {
        Map<String, Object> mj = Map.of(
                "detailQuality", 2,
                "stylize", 500,
                "chaos", 50,
                "raw", true,
                "tile", true,
                "personalize", "structCode");
        Map<String, Object> payload = EvolinkMidjourneySupport.buildPayload(
                "mj-v8.2",
                "sunset mountain --ar 21:9 --q 4 --s 120 --c 10 --raw --tile --p manualCode",
                Map.of("size", "16:9", "midjourney", mj),
                List.of());

        Assertions.assertEquals(
                "sunset mountain --ar 21:9 --q 4 --s 120 --c 10 --raw --tile --p manualCode",
                payload.get("prompt"));
    }

    /**
     * V7 不发顶层 quality，支持 turbo、oref/ow 与 sv 1..6。
     */
    @Test
    void shouldBuildV7PayloadWithoutTopLevelQuality() {
        Map<String, Object> mj = Map.of(
                "speed", "turbo",
                "detailQuality", 2,
                "sref", "random",
                "sv", 4,
                "oref", "https://img.example/obj.png",
                "ow", 250);
        Map<String, Object> payload = EvolinkMidjourneySupport.buildPayload(
                "mj-v7", "hero portrait", Map.of("size", "auto", "midjourney", mj), List.of());

        Assertions.assertFalse(payload.containsKey("quality"));
        Assertions.assertEquals(Map.of("speed", "turbo"), payload.get("model_params"));
        Assertions.assertEquals(
                "hero portrait --q 2 --sref random --sv 4 --oref https://img.example/obj.png --ow 250",
                payload.get("prompt"));
    }

    /**
     * 校验垫图组合规则：0/1 张图无正文拒绝；≥2 张图无正文允许；≥2 张图无正文配 --s 或 --w 拒绝；超过 20 张拒绝。
     */
    @Test
    void shouldValidateReferenceImageCombinations() {
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "  ", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "", Map.of(), List.of("https://img.example/1.png")));

        Map<String, Object> blend = EvolinkMidjourneySupport.buildPayload(
                "mj-v8.2", "", Map.of(), List.of("https://img.example/1.png", "https://img.example/2.png"));
        Assertions.assertEquals("https://img.example/1.png https://img.example/2.png", blend.get("prompt"));

        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload(
                        "mj-v8.2", "", Map.of("midjourney", Map.of("stylize", 200)),
                        List.of("https://img.example/1.png", "https://img.example/2.png")));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload(
                        "mj-v8.2", "--w 100", Map.of(),
                        List.of("https://img.example/1.png", "https://img.example/2.png")));

        List<String> twentyOne = Collections.nCopies(21, "https://img.example/a.png");
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of(), twentyOne));
        // 已有 19 张 imageUrls + prompt 首部 2 张 URL，合计 21 张同样超限
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload(
                        "mj-v8.2", "https://img.example/p1.png https://img.example/p2.png cat",
                        Map.of(), Collections.nCopies(19, "https://img.example/a.png")));
    }

    /**
     * 校验版本互斥与禁用 flag 规则。
     */
    @Test
    void shouldRejectConflictingAndForbiddenFlags() {
        // V8.2 / V8.1 不允许 turbo、draft+hd、draft+tile、weird+p、oref/ow/cref/cw/stop
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("speed", "turbo")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("speed", "draft", "quality", "hd")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.1", "cat --tile", Map.of("midjourney", Map.of("speed", "draft")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --p --w 50", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --oref https://x.png", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --cref https://x.png", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.1", "cat --stop 80", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --edit", Map.of(), List.of()));
        // V8.1 禁止 --sv，detailQuality 仅允许 1|4
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.1", "cat --sref random --sv 6", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.1", "cat --q 2", Map.of(), List.of()));
        // V8.2 sv 仅允许 6
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --sref random --sv 4", Map.of(), List.of()));
        // 手写非数字 --q / --sv 必须拒绝，不得静默忽略
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --q foo", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat --quality bar", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --sref random --sv bar", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat --sref random --sv baz", Map.of(), List.of()));
        // V7 turbo+seed 互斥、--q 4 + --oref 互斥
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat --seed 12", Map.of("midjourney", Map.of("speed", "turbo")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat --q 4 --oref https://x.png", Map.of(), List.of()));
    }

    /**
     * 校验参数依赖、数值范围、非法比例以及各版本长度限制。
     */
    @Test
    void shouldValidateDependenciesRangesAspectRatioAndLengths() {
        // 依赖规则
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("sw", 200)), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("iw", 1.5)), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "https://a.png https://b.png --sref random", Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "https://a.png https://b.png", Map.of("midjourney", Map.of("oref", "https://o.png")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat", Map.of("midjourney", Map.of("ow", 200)), List.of()));

        // 非法画幅比例
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("size", "16.5:9"), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("size", "1024x1024"), List.of()));

        // 范围校验
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("stylize", 1001)), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("iw", 3.5)), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("seed", 4294967296L)), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "cat --oref https://o.png", Map.of("midjourney", Map.of("ow", 0)), List.of()));

        // 长度限制
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "a".repeat(1025), Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.1", "a".repeat(1025), Map.of(), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v7", "a".repeat(8193), Map.of(), List.of()));

        // 单张输入图片 URL 长度限制（≤ 1024）
        String overlongUrl = "https://example.com/" + "u".repeat(1010) + ".png";
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of(), List.of(overlongUrl)));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat", Map.of("midjourney", Map.of("sref", overlongUrl + "::2")), List.of()));
        Assertions.assertThrows(BusinessException.class, () ->
                EvolinkMidjourneySupport.buildPayload("mj-v8.2", "cat --sref " + overlongUrl, Map.of(), List.of()));
    }
}
