package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 文本任务（AiTaskTypes.TEXT）上游响应 Token 用量提取与挂载工具。
 * <p>
 * 约定与 {@code TextTokenBillingService} 一致：{@code inputTokens} 表示总输入 Token
 * （包含 {@code cachedTokens} 与 {@code cacheWriteTokens}）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 20:30
 */
public final class TextTaskUsageSupport {

    /** 工具类禁止实例化。 */
    private TextTaskUsageSupport() {
    }

    /**
     * 解析后的文本模型 Token 用量。
     *
     * @param inputTokens      long 总输入 Token 数（含缓存命中与缓存写入）
     * @param outputTokens     long 输出 Token 数（含思考输出 Token）
     * @param cachedTokens     long 缓存命中输入 Token 数
     * @param cacheWriteTokens long 缓存写入输入 Token 数
     * @param totalTokens      long 总 Token 数
     */
    public record TextTaskUsage(
            long inputTokens,
            long outputTokens,
            long cachedTokens,
            long cacheWriteTokens,
            long totalTokens
    ) {
        /** 空用量常量。 */
        public static final TextTaskUsage EMPTY = new TextTaskUsage(0L, 0L, 0L, 0L, 0L);

        /**
         * 判断是否包含任意有效 Token 用量字段。
         *
         * @return boolean 任一字段大于 0 返回 true
         */
        public boolean hasUsage() {
            return inputTokens > 0 || outputTokens > 0 || cachedTokens > 0 || cacheWriteTokens > 0 || totalTokens > 0;
        }

        /**
         * 转换为可序列化到任务结果中的 Map。
         *
         * @return Map&lt;String, Object&gt; 用量字典
         */
        public Map<String, Object> toMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("inputTokens", inputTokens);
            map.put("outputTokens", outputTokens);
            map.put("cachedTokens", cachedTokens);
            map.put("cacheWriteTokens", cacheWriteTokens);
            map.put("totalTokens", totalTokens);
            return map;
        }
    }

    /**
     * 从上游原始 JSON 响应中提取 usage 并挂载到任务结果对象上。
     *
     * @param result      JSONObject 任务结果对象
     * @param rawResponse JSONObject 上游渠道原始响应
     */
    public static void attachUsage(JSONObject result, JSONObject rawResponse) {
        if (result == null || rawResponse == null) {
            return;
        }
        attachUsage(result, extractUsage(rawResponse));
    }

    /**
     * 将已解析的文本用量挂载到任务结果对象上。
     *
     * @param result JSONObject 任务结果对象
     * @param usage  TextTaskUsage 已解析用量
     */
    public static void attachUsage(JSONObject result, TextTaskUsage usage) {
        if (result == null || usage == null || !usage.hasUsage()) {
            return;
        }
        result.put("usage", usage.toMap());
    }

    /**
     * 合并 Anthropic 流式 {@code message_start} 与 {@code message_delta} 事件中的 usage 并挂载到结果对象。
     * <p>
     * Anthropic Messages API 的 {@code input_tokens} 仅统计非缓存输入，必须与
     * {@code cache_read_input_tokens} 及 {@code cache_creation_input_tokens} 相加后才能得到总输入 Token。
     *
     * @param result            JSONObject 任务结果对象
     * @param messageStartUsage JSONObject message_start 中的 usage 对象（可为 null）
     * @param messageDeltaUsage JSONObject message_delta 中的 usage 对象（可为 null）
     */
    public static void attachAnthropicStreamUsage(JSONObject result, JSONObject messageStartUsage, JSONObject messageDeltaUsage) {
        if (result == null || (messageStartUsage == null && messageDeltaUsage == null)) {
            return;
        }
        long nonCachedInput = Math.max(
                nonNegativeLong(messageStartUsage == null ? null : messageStartUsage.get("input_tokens")),
                nonNegativeLong(messageDeltaUsage == null ? null : messageDeltaUsage.get("input_tokens")));
        long cached = Math.max(
                nonNegativeLong(messageStartUsage == null ? null : messageStartUsage.get("cache_read_input_tokens")),
                nonNegativeLong(messageDeltaUsage == null ? null : messageDeltaUsage.get("cache_read_input_tokens")));
        long cacheWrite = Math.max(
                nonNegativeLong(messageStartUsage == null ? null : messageStartUsage.get("cache_creation_input_tokens")),
                nonNegativeLong(messageDeltaUsage == null ? null : messageDeltaUsage.get("cache_creation_input_tokens")));
        long input = nonCachedInput + cached + cacheWrite;
        long output = Math.max(
                nonNegativeLong(messageStartUsage == null ? null : messageStartUsage.get("output_tokens")),
                nonNegativeLong(messageDeltaUsage == null ? null : messageDeltaUsage.get("output_tokens")));
        TextTaskUsage usage = new TextTaskUsage(input, output, cached, cacheWrite, input + output);
        attachUsage(result, usage);
    }

    /**
     * 从单条 SSE {@code data} 文本中提取 Token 用量（适用于 OpenAI 兼容流式响应）。
     *
     * @param rawChunk String 单条 SSE data 文本
     * @return TextTaskUsage 提取到的用量，无效或不包含 usage 时返回 {@link TextTaskUsage#EMPTY}
     */
    public static TextTaskUsage extractFromStreamChunk(String rawChunk) {
        if (rawChunk == null || rawChunk.isEmpty()) {
            return TextTaskUsage.EMPTY;
        }
        String trimmed = rawChunk.trim();
        if (trimmed.startsWith("data:")) {
            trimmed = trimmed.substring(5).trim();
        }
        if (trimmed.isEmpty() || "[DONE]".equals(trimmed) || trimmed.charAt(0) != '{' || !trimmed.contains("\"usage\"")) {
            return TextTaskUsage.EMPTY;
        }
        try {
            JSONObject root = JSON.parseObject(trimmed);
            return extractUsage(root);
        } catch (Exception ignored) {
            return TextTaskUsage.EMPTY;
        }
    }

    /**
     * 从任务结果对象的 {@code usage} 字段读取已挂载的文本用量。
     *
     * @param result JSONObject 任务结果对象
     * @return TextTaskUsage 提取到的用量，缺失时返回 {@link TextTaskUsage#EMPTY}
     */
    public static TextTaskUsage readAttachedUsage(JSONObject result) {
        if (result == null) {
            return TextTaskUsage.EMPTY;
        }
        JSONObject usageObj = result.getJSONObject("usage");
        if (usageObj == null) {
            return TextTaskUsage.EMPTY;
        }
        long input = nonNegativeLong(usageObj.get("inputTokens"));
        long output = nonNegativeLong(usageObj.get("outputTokens"));
        long cached = nonNegativeLong(usageObj.get("cachedTokens"));
        long cacheWrite = nonNegativeLong(usageObj.get("cacheWriteTokens"));
        long total = nonNegativeLong(usageObj.get("totalTokens"));
        if (input == 0 && output == 0 && cached == 0 && cacheWrite == 0 && total == 0) {
            return extractUsage(usageObj);
        }
        return new TextTaskUsage(input, output, cached, cacheWrite, total > 0 ? total : input + output);
    }

    /**
     * 从上游响应 JSON（支持 OpenAI / DashScope / OpenRouter / Gemini / data.usage）提取 Token 用量。
     *
     * @param root JSONObject 响应 JSON 对象
     * @return TextTaskUsage 提取到的用量
     */
    public static TextTaskUsage extractUsage(JSONObject root) {
        if (root == null) {
            return TextTaskUsage.EMPTY;
        }
        // 1. 顶层 usage（OpenAI / DashScope / OpenRouter / Nana / DeepSeek）
        JSONObject usageObj = root.getJSONObject("usage");
        if (usageObj != null) {
            TextTaskUsage parsed = extractUsageFromObject(usageObj);
            if (parsed.hasUsage()) {
                return parsed;
            }
        }
        // 2. Gemini usageMetadata
        JSONObject geminiUsage = root.getJSONObject("usageMetadata");
        if (geminiUsage != null) {
            TextTaskUsage parsed = extractUsageFromObject(geminiUsage);
            if (parsed.hasUsage()) {
                return parsed;
            }
        }
        // 3. data.usage（部分中转/包装响应）
        JSONObject data = root.getJSONObject("data");
        if (data != null) {
            JSONObject nestedUsage = data.getJSONObject("usage");
            if (nestedUsage != null) {
                TextTaskUsage parsed = extractUsageFromObject(nestedUsage);
                if (parsed.hasUsage()) {
                    return parsed;
                }
            }
            TextTaskUsage dataDirect = extractUsageFromObject(data);
            if (dataDirect.hasUsage()) {
                return dataDirect;
            }
        }
        // 4. 顶层直接作为 usage 对象
        return extractUsageFromObject(root);
    }

    private static TextTaskUsage extractUsageFromObject(JSONObject obj) {
        if (obj == null) {
            return TextTaskUsage.EMPTY;
        }
        long input = firstPositiveLong(obj, "prompt_tokens", "input_tokens", "promptTokenCount", "inputTokens");
        long candidatesTokens = nonNegativeLong(obj.get("candidatesTokenCount"));
        long thoughtsTokens = nonNegativeLong(obj.get("thoughtsTokenCount"));
        long output = (candidatesTokens > 0 || thoughtsTokens > 0)
                ? candidatesTokens + thoughtsTokens
                : firstPositiveLong(obj, "completion_tokens", "output_tokens", "outputTokens");

        JSONObject promptDetails = firstObject(obj, "prompt_tokens_details", "input_tokens_details");
        long cachedFromDetails = promptDetails == null
                ? 0L
                : firstPositiveLong(promptDetails, "cached_tokens", "cachedTokens");
        long cached = cachedFromDetails > 0
                ? cachedFromDetails
                : firstPositiveLong(obj, "prompt_cache_hit_tokens", "cache_read_input_tokens", "cachedContentTokenCount", "cachedTokens");

        long cacheWriteFromDetails = promptDetails == null
                ? 0L
                : firstPositiveLong(promptDetails, "cache_write_tokens", "cache_creation_input_tokens", "cacheWriteTokens");
        long cacheWrite = cacheWriteFromDetails > 0
                ? cacheWriteFromDetails
                : firstPositiveLong(obj, "cache_creation_input_tokens", "cache_write_tokens", "cacheWriteTokens");

        long total = firstPositiveLong(obj, "total_tokens", "totalTokenCount", "totalTokens");
        if (total == 0 && (input > 0 || output > 0)) {
            total = input + output;
        }
        return new TextTaskUsage(input, output, cached, cacheWrite, total);
    }

    private static JSONObject firstObject(JSONObject root, String... keys) {
        for (String key : keys) {
            JSONObject obj = root.getJSONObject(key);
            if (obj != null) {
                return obj;
            }
        }
        return null;
    }

    private static long firstPositiveLong(JSONObject root, String... keys) {
        for (String key : keys) {
            long value = nonNegativeLong(root.get(key));
            if (value > 0) {
                return value;
            }
        }
        return 0L;
    }

    private static long nonNegativeLong(Object value) {
        if (value == null) {
            return 0L;
        }
        if (value instanceof Number number) {
            return Math.max(0L, number.longValue());
        }
        try {
            return Math.max(0L, Long.parseLong(String.valueOf(value).trim()));
        } catch (NumberFormatException ignored) {
            return 0L;
        }
    }
}
