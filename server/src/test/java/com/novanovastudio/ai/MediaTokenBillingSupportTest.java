package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.AudioBillingConfiguration;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 图片与视频按 Token 计费解析与计算单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-14 20:30
 */
class MediaTokenBillingSupportTest {

    @Test
    void shouldExtractOpenAiImageUsageWithTextAndImageDetails() {
        JSONObject raw = JSON.parseObject("""
                {
                  "data": [{"url": "https://example.com/a.png"}],
                  "usage": {
                    "input_tokens": 1200,
                    "output_tokens": 4160,
                    "total_tokens": 5360,
                    "input_tokens_details": {
                      "text_tokens": 200,
                      "image_tokens": 1000
                    }
                  }
                }
                """);

        MediaTokenBillingSupport.MediaTokenUsage usage = MediaTokenBillingSupport.extractUsage(raw);

        Assertions.assertTrue(usage.hasUsage());
        Assertions.assertEquals(1200L, usage.inputTokens());
        Assertions.assertEquals(200L, usage.textInputTokens());
        Assertions.assertEquals(1000L, usage.imageInputTokens());
        Assertions.assertEquals(4160L, usage.outputTokens());
        Assertions.assertEquals(5360L, usage.totalTokens());
    }

    @Test
    void shouldExtractSeedanceGeminiAndCustomPathUsage() {
        JSONObject seedance = JSON.parseObject("""
                {"status":"succeeded","usage":{"completion_tokens":35800,"total_tokens":35800}}
                """);
        MediaTokenBillingSupport.MediaTokenUsage seedanceUsage = MediaTokenBillingSupport.extractUsage(seedance);
        Assertions.assertEquals(0L, seedanceUsage.inputTokens());
        Assertions.assertEquals(35800L, seedanceUsage.outputTokens());
        Assertions.assertEquals(35800L, seedanceUsage.totalTokens());

        JSONObject gemini = JSON.parseObject("""
                {"usageMetadata":{"promptTokenCount":320,"candidatesTokenCount":1290,"totalTokenCount":1610}}
                """);
        MediaTokenBillingSupport.MediaTokenUsage geminiUsage = MediaTokenBillingSupport.extractUsage(gemini);
        Assertions.assertEquals(320L, geminiUsage.inputTokens());
        Assertions.assertEquals(1290L, geminiUsage.outputTokens());
        Assertions.assertEquals(1610L, geminiUsage.totalTokens());

        JSONObject custom = JSON.parseObject("""
                {"payload":{"meta":{"tokenUsage":{"prompt_tokens":500,"completion_tokens":2000}}}}
                """);
        MediaTokenBillingSupport.MediaTokenUsage customUsage = MediaTokenBillingSupport.extractUsageAtPath(custom, "payload.meta.tokenUsage");
        Assertions.assertEquals(500L, customUsage.inputTokens());
        Assertions.assertEquals(2000L, customUsage.outputTokens());
        Assertions.assertEquals(2500L, customUsage.totalTokens());
    }

    @Test
    void shouldCalculateImagePreChargeAndActualCredits() {
        ImageBillingConfiguration cfg = new ImageBillingConfiguration(
                Map.of(),
                "token",
                new BigDecimal("5"),
                new BigDecimal("10"),
                new BigDecimal("40"),
                new BigDecimal("0.05"));

        // 2K 输出估算 4000 * 1 + 1 张参考图 1000 + 文本 200:
        // (200*5 + 1000*10 + 4000*40) / 1_000_000 = 171_000 / 1_000_000 = 0.171
        BigDecimal preCharge = MediaTokenBillingSupport.estimateImagePreCharge(cfg, "2K", 1, 1, 20);
        Assertions.assertEquals(0, new BigDecimal("0.171000").compareTo(preCharge));

        // 最低预扣兜底测试
        ImageBillingConfiguration minFloorCfg = new ImageBillingConfiguration(
                Map.of(), "token", new BigDecimal("5"), null, new BigDecimal("40"), new BigDecimal("1.5"));
        BigDecimal floored = MediaTokenBillingSupport.estimateImagePreCharge(minFloorCfg, "1K", 1, 0, 10);
        Assertions.assertEquals(0, new BigDecimal("1.500000").compareTo(floored));

        // 实际三档计算
        MediaTokenBillingSupport.MediaTokenUsage usage = new MediaTokenBillingSupport.MediaTokenUsage(1200L, 200L, 1000L, 4160L, 5360L);
        // (200*5 + 1000*10 + 4160*40) / 1_000_000 = 177_400 / 1_000_000 = 0.1774
        BigDecimal actual = MediaTokenBillingSupport.calculateImageActualCredits(cfg, usage);
        Assertions.assertEquals(0, new BigDecimal("0.177400").compareTo(actual));

        // 未拆分明细时全部输入走文本输入单价: (1200*5 + 4160*40) / 1_000_000 = 0.1724
        MediaTokenBillingSupport.MediaTokenUsage unsplit = new MediaTokenBillingSupport.MediaTokenUsage(1200L, 0L, 0L, 4160L, 5360L);
        BigDecimal unsplitActual = MediaTokenBillingSupport.calculateImageActualCredits(cfg, unsplit);
        Assertions.assertEquals(0, new BigDecimal("0.172400").compareTo(unsplitActual));
    }

    @Test
    void shouldCalculateVideoPreChargeAndActualCredits() {
        VideoBillingConfiguration cfg = new VideoBillingConfiguration(
                "token", 3, 15,
                Map.of("text-to-video", Map.of("720p", new BigDecimal("46")),
                        "reference-to-video", Map.of("720p", new BigDecimal("46"))),
                Map.of("720p", new BigDecimal("28")),
                null, null, null, null,
                new BigDecimal("1"));

        // 720p 5秒: 20_000 * 5 = 100_000 tokens; 无视频输入单价 46 -> 4.6
        BigDecimal noVideoPreCharge = MediaTokenBillingSupport.estimateVideoPreCharge(
                cfg, cfg.resolveUnitPrice("text-to-video", "720p", false), "720p", 5);
        Assertions.assertEquals(0, new BigDecimal("4.600000").compareTo(noVideoPreCharge));

        // 有视频输入单价 28 -> 2.8
        BigDecimal withVideoPreCharge = MediaTokenBillingSupport.estimateVideoPreCharge(
                cfg, cfg.resolveUnitPrice("reference-to-video", "720p", true), "720p", 5);
        Assertions.assertEquals(0, new BigDecimal("2.800000").compareTo(withVideoPreCharge));

        // 实算: 308880 * 28 / 1_000_000 = 8.648640
        MediaTokenBillingSupport.MediaTokenUsage usage = new MediaTokenBillingSupport.MediaTokenUsage(0L, 0L, 0L, 308880L, 308880L);
        BigDecimal actual = MediaTokenBillingSupport.calculateVideoActualCredits(
                cfg.resolveUnitPrice("reference-to-video", "720p", true), usage);
        Assertions.assertEquals(0, new BigDecimal("8.648640").compareTo(actual));
    }

    @Test
    void shouldAttachAndReadEvolinkCostUsage() {
        JSONObject raw = JSON.parseObject("""
                {
                  "id": "task-unified-1797951300-wx46otg3",
                  "model": "doubao-seedream-5.5",
                  "status": "completed",
                  "type": "image",
                  "usage": {
                    "billable_input_images": 2,
                    "cost": {"credits": 2.7744, "usd": 0.041, "cny": 0.278},
                    "credits_used": 2.7744,
                    "generated_images": 1,
                    "input_images": 2,
                    "output_pixels": 4460544,
                    "output_tier": "2K"
                  }
                }
                """);

        JSONObject result = new JSONObject();
        MediaTokenBillingSupport.attachUsage(result, raw);

        MediaTokenBillingSupport.MediaCostUsage cost = MediaTokenBillingSupport.readAttachedCost(result);
        Assertions.assertTrue(cost.hasCny());
        Assertions.assertEquals(0, new BigDecimal("0.278").compareTo(cost.cny()));
        Assertions.assertEquals(0, new BigDecimal("0.041").compareTo(cost.usd()));
        Assertions.assertEquals(0, new BigDecimal("2.7744").compareTo(cost.credits()));
    }

    @Test
    void shouldAttachAudioBillingFieldsWithAndWithoutCost() {
        JSONObject withCost = JSON.parseObject("""
                {
                  "usage": {
                    "billed_seconds": 18,
                    "credits_used": 3.06,
                    "credits_reserved": 61.2,
                    "cost": {"cny": 0.42, "usd": 0.06}
                  }
                }
                """);
        JSONObject result1 = new JSONObject();
        MediaTokenBillingSupport.attachUsage(result1, withCost);
        JSONObject usage1 = result1.getJSONObject("usage");
        Assertions.assertNotNull(usage1);
        Assertions.assertEquals(0, new BigDecimal("18").compareTo(usage1.getBigDecimal("billedSeconds")));
        Assertions.assertEquals(0, new BigDecimal("3.06").compareTo(usage1.getBigDecimal("creditsUsed")));
        Assertions.assertEquals(0, new BigDecimal("61.2").compareTo(usage1.getBigDecimal("creditsReserved")));
        Assertions.assertEquals(0, new BigDecimal("0.42").compareTo(MediaTokenBillingSupport.readAttachedCost(result1).cny()));

        JSONObject onlyAudioFields = JSON.parseObject("""
                {
                  "usage": {
                    "billed_seconds": 12,
                    "credits_used": 2.04,
                    "credits_reserved": 61.2
                  }
                }
                """);
        JSONObject result2 = new JSONObject();
        MediaTokenBillingSupport.attachUsage(result2, onlyAudioFields);
        JSONObject usage2 = result2.getJSONObject("usage");
        Assertions.assertNotNull(usage2);
        Assertions.assertEquals(0, new BigDecimal("12").compareTo(usage2.getBigDecimal("billedSeconds")));
        Assertions.assertEquals(0, new BigDecimal("2.04").compareTo(usage2.getBigDecimal("creditsUsed")));
        Assertions.assertEquals(0, new BigDecimal("61.2").compareTo(usage2.getBigDecimal("creditsReserved")));
    }

    @Test
    void shouldCalculateAudioSecondPreChargeAndBilledSecondsExtraction() {
        AudioBillingConfiguration cfg = new AudioBillingConfiguration(
                "second", new BigDecimal("1.5"), null, null, null, new BigDecimal("2"));

        // 无参考时长按 1 秒估算 = 1.5，低于最低预扣 2 -> 2
        BigDecimal noSource = MediaTokenBillingSupport.estimateAudioSecondPreCharge(cfg, null);
        Assertions.assertEquals(0, new BigDecimal("2.000000").compareTo(noSource));

        // 参考时长 3.2 秒 -> ceil = 4 秒 -> 6.0
        BigDecimal withSource = MediaTokenBillingSupport.estimateAudioSecondPreCharge(cfg, 3.2d);
        Assertions.assertEquals(0, new BigDecimal("6.000000").compareTo(withSource));

        // 优先读取 usage.billedSeconds（保留小数）
        JSONObject withBilled = JSON.parseObject("""
                {
                  "usage": {"billedSeconds": 12.5},
                  "items": [{"durationMs": 3000}, {"durationMs": 4000}]
                }
                """);
        Assertions.assertEquals(0, new BigDecimal("12.5").compareTo(MediaTokenBillingSupport.extractAudioBilledSeconds(withBilled)));
        Assertions.assertEquals(0, new BigDecimal("18.750000").compareTo(
                MediaTokenBillingSupport.calculateAudioSecondActualCredits(cfg, new BigDecimal("12.5"))));

        // 无 billedSeconds 时汇总 items[].durationMs 向上取整整秒（3100 + 4000 = 7100ms -> 8s）
        JSONObject multiTracks = JSON.parseObject("""
                {"items": [{"durationMs": 3100}, {"durationMs": 4000}]}
                """);
        Assertions.assertEquals(0, new BigDecimal("8").compareTo(MediaTokenBillingSupport.extractAudioBilledSeconds(multiTracks)));

        // 无 items 时读取 item.durationMs（1201ms -> 2s）
        JSONObject singleItem = JSON.parseObject("""
                {"item": {"durationMs": 1201}}
                """);
        Assertions.assertEquals(0, new BigDecimal("2").compareTo(MediaTokenBillingSupport.extractAudioBilledSeconds(singleItem)));

        // 两者均无有效正值时返回 null，不编造兜底秒数
        JSONObject missingDuration = JSON.parseObject("""
                {"item": {"url": "https://example.com/a.mp3"}}
                """);
        Assertions.assertNull(MediaTokenBillingSupport.extractAudioBilledSeconds(missingDuration));
    }

    @Test
    void shouldCalculateAudioTokenPreChargeActualAndCharacterCredits() {
        AudioBillingConfiguration tokenCfg = new AudioBillingConfiguration(
                "token", null, new BigDecimal("100"), new BigDecimal("500"), null, new BigDecimal("0.4"));

        // promptLength=50 -> 预估输入 200, 输出 1000 -> (200*100 + 1000*500)/1_000_000 = 0.52
        BigDecimal tokenPreCharge = MediaTokenBillingSupport.estimateAudioTokenPreCharge(tokenCfg, 50);
        Assertions.assertEquals(0, new BigDecimal("0.520000").compareTo(tokenPreCharge));

        // 实算 input+output: (300*100 + 2000*500)/1_000_000 = 1.03
        MediaTokenBillingSupport.MediaTokenUsage splitUsage = new MediaTokenBillingSupport.MediaTokenUsage(300L, 0L, 0L, 2000L, 2300L);
        Assertions.assertEquals(0, new BigDecimal("1.030000").compareTo(
                MediaTokenBillingSupport.calculateAudioTokenActualCredits(tokenCfg, splitUsage)));

        // 仅 totalTokens 时按输出单价计费: 4000*500/1_000_000 = 2.0
        MediaTokenBillingSupport.MediaTokenUsage totalOnly = new MediaTokenBillingSupport.MediaTokenUsage(0L, 0L, 0L, 0L, 4000L);
        Assertions.assertEquals(0, new BigDecimal("2.000000").compareTo(
                MediaTokenBillingSupport.calculateAudioTokenActualCredits(tokenCfg, totalOnly)));

        // 无 usage 返回 0
        Assertions.assertEquals(0, BigDecimal.ZERO.compareTo(
                MediaTokenBillingSupport.calculateAudioTokenActualCredits(tokenCfg, MediaTokenBillingSupport.MediaTokenUsage.EMPTY)));

        // 按万字符计费 + Unicode 码点（"你好😀" 共 3 个码点，Java UTF-16 length 为 4）
        AudioBillingConfiguration charCfg = new AudioBillingConfiguration(
                "character", null, null, null, new BigDecimal("100"), null);
        BigDecimal charCredits = MediaTokenBillingSupport.calculateAudioCharacterCredits(charCfg, "  你好😀  ");
        // 100 * 3 / 10000 = 0.030000
        Assertions.assertEquals(0, new BigDecimal("0.030000").compareTo(charCredits));

        // 空文本无保底为 0，有保底时取保底
        Assertions.assertEquals(0, BigDecimal.ZERO.compareTo(MediaTokenBillingSupport.calculateAudioCharacterCredits(charCfg, "   ")));
        AudioBillingConfiguration charFloorCfg = new AudioBillingConfiguration(
                "character", null, null, null, new BigDecimal("100"), new BigDecimal("0.5"));
        Assertions.assertEquals(0, new BigDecimal("0.500000").compareTo(
                MediaTokenBillingSupport.calculateAudioCharacterCredits(charFloorCfg, "你好😀")));
    }
}
