package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 文本任务上游响应 Token 用量提取单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 20:35
 */
class TextTaskUsageSupportTest {

    @Test
    void shouldExtractOpenAiUsageWithCachedAndCacheWriteTokens() {
        JSONObject openAi = JSON.parseObject("""
                {
                  "choices": [{"message": {"content": "hello"}}],
                  "usage": {
                    "prompt_tokens": 1200,
                    "completion_tokens": 350,
                    "total_tokens": 1550,
                    "prompt_tokens_details": {
                      "cached_tokens": 400,
                      "cache_write_tokens": 200
                    }
                  }
                }
                """);

        TextTaskUsageSupport.TextTaskUsage usage = TextTaskUsageSupport.extractUsage(openAi);
        Assertions.assertTrue(usage.hasUsage());
        Assertions.assertEquals(1200L, usage.inputTokens());
        Assertions.assertEquals(350L, usage.outputTokens());
        Assertions.assertEquals(400L, usage.cachedTokens());
        Assertions.assertEquals(200L, usage.cacheWriteTokens());
        Assertions.assertEquals(1550L, usage.totalTokens());

        JSONObject deepSeek = JSON.parseObject("""
                {
                  "usage": {
                    "prompt_tokens": 1000,
                    "completion_tokens": 200,
                    "prompt_cache_hit_tokens": 600
                  }
                }
                """);
        TextTaskUsageSupport.TextTaskUsage deepSeekUsage = TextTaskUsageSupport.extractUsage(deepSeek);
        Assertions.assertEquals(1000L, deepSeekUsage.inputTokens());
        Assertions.assertEquals(200L, deepSeekUsage.outputTokens());
        Assertions.assertEquals(600L, deepSeekUsage.cachedTokens());
        Assertions.assertEquals(1200L, deepSeekUsage.totalTokens());
    }

    @Test
    void shouldMergeAnthropicStreamUsageWithTotalInputTokens() {
        JSONObject startUsage = JSON.parseObject("""
                {
                  "input_tokens": 300,
                  "cache_read_input_tokens": 500,
                  "cache_creation_input_tokens": 200,
                  "output_tokens": 1
                }
                """);
        JSONObject deltaUsage = JSON.parseObject("""
                {
                  "output_tokens": 420
                }
                """);
        JSONObject result = new JSONObject();
        result.put("content", "done");

        TextTaskUsageSupport.attachAnthropicStreamUsage(result, startUsage, deltaUsage);
        TextTaskUsageSupport.TextTaskUsage attached = TextTaskUsageSupport.readAttachedUsage(result);

        Assertions.assertTrue(attached.hasUsage());
        Assertions.assertEquals(1000L, attached.inputTokens());
        Assertions.assertEquals(500L, attached.cachedTokens());
        Assertions.assertEquals(200L, attached.cacheWriteTokens());
        Assertions.assertEquals(420L, attached.outputTokens());
        Assertions.assertEquals(1420L, attached.totalTokens());
    }

    @Test
    void shouldExtractGeminiDashScopeAndStreamChunkUsage() {
        JSONObject gemini = JSON.parseObject("""
                {
                  "usageMetadata": {
                    "promptTokenCount": 500,
                    "cachedContentTokenCount": 120,
                    "candidatesTokenCount": 200,
                    "thoughtsTokenCount": 80,
                    "totalTokenCount": 780
                  }
                }
                """);
        TextTaskUsageSupport.TextTaskUsage geminiUsage = TextTaskUsageSupport.extractUsage(gemini);
        Assertions.assertEquals(500L, geminiUsage.inputTokens());
        Assertions.assertEquals(120L, geminiUsage.cachedTokens());
        Assertions.assertEquals(280L, geminiUsage.outputTokens());
        Assertions.assertEquals(780L, geminiUsage.totalTokens());

        JSONObject dashScope = JSON.parseObject("""
                {
                  "usage": {
                    "input_tokens": 640,
                    "output_tokens": 180,
                    "total_tokens": 820
                  }
                }
                """);
        TextTaskUsageSupport.TextTaskUsage dashUsage = TextTaskUsageSupport.extractUsage(dashScope);
        Assertions.assertEquals(640L, dashUsage.inputTokens());
        Assertions.assertEquals(180L, dashUsage.outputTokens());
        Assertions.assertEquals(820L, dashUsage.totalTokens());

        String sseChunk = "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":50,\"total_tokens\":150}}";
        TextTaskUsageSupport.TextTaskUsage chunkUsage = TextTaskUsageSupport.extractFromStreamChunk(sseChunk);
        Assertions.assertEquals(100L, chunkUsage.inputTokens());
        Assertions.assertEquals(50L, chunkUsage.outputTokens());
        Assertions.assertEquals(150L, chunkUsage.totalTokens());
        Assertions.assertFalse(TextTaskUsageSupport.extractFromStreamChunk("[DONE]").hasUsage());
    }
}
