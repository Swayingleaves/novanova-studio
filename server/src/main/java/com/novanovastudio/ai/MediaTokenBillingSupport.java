package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.alibaba.fastjson2.JSONPath;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.AudioBillingConfiguration;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.util.StringUtils;

/**
 * 图片与视频按 Token 计费的核心工具：负责各渠道 usage 解析、预扣估算及实扣结算计算。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-14 20:15
 */
public final class MediaTokenBillingSupport {

    /** 百万 Token 基数。 */
    private static final BigDecimal ONE_MILLION = BigDecimal.valueOf(1_000_000L);

    /** 万字符基数。 */
    private static final BigDecimal TEN_THOUSAND = BigDecimal.valueOf(10_000L);

    /** 工具类禁止实例化。 */
    private MediaTokenBillingSupport() {
    }

    /**
     * 解析后的媒体模型 Token 用量。
     *
     * @param inputTokens long 总输入 Token 数
     * @param textInputTokens long 文本输入 Token 数（细分存在时非零）
     * @param imageInputTokens long 图片输入 Token 数（细分存在时非零）
     * @param outputTokens long 输出 Token 数
     * @param totalTokens long 总 Token 数
     */
    public record MediaTokenUsage(
            long inputTokens,
            long textInputTokens,
            long imageInputTokens,
            long outputTokens,
            long totalTokens
    ) {
        /** 空用量常量。 */
        public static final MediaTokenUsage EMPTY = new MediaTokenUsage(0L, 0L, 0L, 0L, 0L);

        /** 是否包含有效 Token 用量数据。 */
        public boolean hasUsage() {
            return inputTokens > 0 || textInputTokens > 0 || imageInputTokens > 0 || outputTokens > 0 || totalTokens > 0;
        }

        /** 转换为可落库在任务结果中的 Map。 */
        public Map<String, Object> toMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("inputTokens", inputTokens);
            map.put("textInputTokens", textInputTokens);
            map.put("imageInputTokens", imageInputTokens);
            map.put("outputTokens", outputTokens);
            map.put("totalTokens", totalTokens);
            return map;
        }
    }

    /**
     * 解析后的上游扣费明细（如 EvoLink 返回的 {@code usage.cost}）。
     *
     * @param cny BigDecimal 人民币实扣费用
     * @param usd BigDecimal 美元实扣费用（可选）
     * @param credits BigDecimal 上游平台积分费用（可选）
     */
    public record MediaCostUsage(BigDecimal cny, BigDecimal usd, BigDecimal credits) {
        /** 空费用常量。 */
        public static final MediaCostUsage EMPTY = new MediaCostUsage(null, null, null);

        /** 是否包含有效人民币费用（大于 0）。 */
        public boolean hasCny() {
            return cny != null && cny.compareTo(BigDecimal.ZERO) > 0;
        }

        /** 是否包含任一有效费用字段。 */
        public boolean hasCost() {
            return hasCny()
                    || (usd != null && usd.compareTo(BigDecimal.ZERO) > 0)
                    || (credits != null && credits.compareTo(BigDecimal.ZERO) > 0);
        }

        /** 转换为可落库在任务结果中的 Map。 */
        public Map<String, Object> toMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            if (cny != null) {
                map.put("cny", cny);
            }
            if (usd != null) {
                map.put("usd", usd);
            }
            if (credits != null) {
                map.put("credits", credits);
            }
            return map;
        }
    }

    /**
     * 若原始响应中包含有效 usage、cost 或音频计费字段（billed_seconds / credits_used / credits_reserved），
     * 则提取并挂载到任务结果对象的 {@code usage} 字段上。
     *
     * @param result JSONObject 适配器返回给任务服务的结果对象
     * @param rawResponse JSONObject 上游渠道原始响应
     */
    public static void attachUsage(JSONObject result, JSONObject rawResponse) {
        if (result == null || rawResponse == null) {
            return;
        }
        MediaTokenUsage usage = extractUsage(rawResponse);
        MediaCostUsage cost = extractCost(rawResponse);
        Map<String, Object> usageMap = usage.hasUsage() ? new LinkedHashMap<>(usage.toMap()) : new LinkedHashMap<>();
        if (cost.hasCost()) {
            usageMap.put("cost", cost.toMap());
        }
        attachAudioBillingFields(usageMap, rawResponse);
        if (!usageMap.isEmpty()) {
            result.put("usage", usageMap);
        }
    }

    /**
     * 从上游响应 {@code usage}（或 {@code data.usage}）提取音频计费辅助字段并映射为驼峰键名。
     *
     * @param usageMap Map<String, Object> 待写入的 usage 映射
     * @param rawResponse JSONObject 上游原始响应
     */
    private static void attachAudioBillingFields(Map<String, Object> usageMap, JSONObject rawResponse) {
        JSONObject usageObj = rawResponse.getJSONObject("usage");
        if (usageObj == null) {
            JSONObject data = rawResponse.getJSONObject("data");
            usageObj = data == null ? null : data.getJSONObject("usage");
        }
        if (usageObj == null) {
            return;
        }
        putDecimalIfPresent(usageMap, "billedSeconds", usageObj.get("billed_seconds"));
        putDecimalIfPresent(usageMap, "creditsUsed", usageObj.get("credits_used"));
        putDecimalIfPresent(usageMap, "creditsReserved", usageObj.get("credits_reserved"));
    }

    /**
     * 将合法非负数值字段写入映射。
     *
     * @param target Map<String, Object> 目标映射
     * @param key String 输出键名
     * @param rawValue Object 原始字段值
     */
    private static void putDecimalIfPresent(Map<String, Object> target, String key, Object rawValue) {
        BigDecimal value = nonNegativeDecimal(rawValue);
        if (value != null) {
            target.put(key, value);
        }
    }

    /**
     * 从任务结果对象的 {@code usage.cost} 字段反序列化实扣费用。
     *
     * @param result JSONObject 任务结果对象
     * @return MediaCostUsage 实扣费用，缺失时返回 {@link MediaCostUsage#EMPTY}
     */
    public static MediaCostUsage readAttachedCost(JSONObject result) {
        if (result == null) {
            return MediaCostUsage.EMPTY;
        }
        JSONObject usageObj = result.getJSONObject("usage");
        return usageObj == null ? MediaCostUsage.EMPTY : extractCostFromUsageObject(usageObj);
    }

    /**
     * 从上游原始响应中提取 {@code usage.cost} 费用明细。
     *
     * @param rawResponse Object 上游原始响应对象
     * @return MediaCostUsage 实扣费用，缺失时返回 {@link MediaCostUsage#EMPTY}
     */
    public static MediaCostUsage extractCost(Object rawResponse) {
        JSONObject root = rawResponse instanceof JSONObject obj
                ? obj
                : (rawResponse instanceof Map<?, ?> map ? new JSONObject(map) : null);
        if (root == null) {
            return MediaCostUsage.EMPTY;
        }
        JSONObject usageObj = root.getJSONObject("usage");
        MediaCostUsage direct = extractCostFromUsageObject(usageObj);
        if (direct.hasCost()) {
            return direct;
        }
        JSONObject data = root.getJSONObject("data");
        if (data != null) {
            MediaCostUsage nested = extractCostFromUsageObject(data.getJSONObject("usage"));
            if (nested.hasCost()) {
                return nested;
            }
        }
        return MediaCostUsage.EMPTY;
    }

    private static MediaCostUsage extractCostFromUsageObject(JSONObject usageObj) {
        if (usageObj == null) {
            return MediaCostUsage.EMPTY;
        }
        JSONObject costObj = usageObj.getJSONObject("cost");
        if (costObj == null) {
            return MediaCostUsage.EMPTY;
        }
        return new MediaCostUsage(
                nonNegativeDecimal(costObj.get("cny")),
                nonNegativeDecimal(costObj.get("usd")),
                nonNegativeDecimal(costObj.get("credits"))
        );
    }

    private static BigDecimal nonNegativeDecimal(Object value) {
        if (value == null) {
            return null;
        }
        try {
            BigDecimal decimal = value instanceof BigDecimal bd ? bd : new BigDecimal(String.valueOf(value).trim());
            return decimal.compareTo(BigDecimal.ZERO) < 0 ? null : decimal;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    /**
     * 从自定义模型的原始响应按指定路径提取 usage 并挂载到任务结果对象上。
     *
     * @param result JSONObject 适配器返回给任务服务的结果对象
     * @param rawResponse Object 上游原始响应对象
     * @param usagePath String 自定义配置的 usage 路径（为空时默认探测顶层 usage/usageMetadata）
     */
    public static void attachUsageAtPath(JSONObject result, Object rawResponse, String usagePath) {
        if (result == null || rawResponse == null) {
            return;
        }
        MediaTokenUsage usage = extractUsageAtPath(rawResponse, usagePath);
        if (usage.hasUsage()) {
            result.put("usage", usage.toMap());
        }
    }

    /**
     * 从任务结果对象的 {@code usage} 字段反序列化用量信息。
     *
     * @param result JSONObject 任务结果对象
     * @return MediaTokenUsage 提取到的用量，缺失时返回 {@link MediaTokenUsage#EMPTY}
     */
    public static MediaTokenUsage readAttachedUsage(JSONObject result) {
        if (result == null) {
            return MediaTokenUsage.EMPTY;
        }
        JSONObject usageObj = result.getJSONObject("usage");
        if (usageObj == null) {
            return MediaTokenUsage.EMPTY;
        }
        long input = nonNegativeLong(usageObj.get("inputTokens"));
        long textInput = nonNegativeLong(usageObj.get("textInputTokens"));
        long imageInput = nonNegativeLong(usageObj.get("imageInputTokens"));
        long output = nonNegativeLong(usageObj.get("outputTokens"));
        long total = nonNegativeLong(usageObj.get("totalTokens"));
        if (input == 0 && output == 0 && total == 0 && textInput == 0 && imageInput == 0) {
            return extractUsageFromObject(usageObj);
        }
        return new MediaTokenUsage(input, textInput, imageInput, output, total > 0 ? total : input + output);
    }

    /**
     * 从主流内置渠道原始响应中提取标准 Token 用量。
     * <p>
     * 兼容 OpenAI（input_tokens/output_tokens/prompt_tokens/completion_tokens 及 details）、
     * Seedance（completion_tokens/total_tokens）、Gemini（usageMetadata）、DashScope（usage）。
     *
     * @param rawResponse Object 上游响应对象
     * @return MediaTokenUsage 用量记录
     */
    public static MediaTokenUsage extractUsage(Object rawResponse) {
        return extractUsageAtPath(rawResponse, null);
    }

    /**
     * 从原始响应按配置路径提取 Token 用量；未指定路径时自动探测常见位置。
     *
     * @param rawResponse Object 上游响应对象
     * @param usagePath String 可选 JSONPath（如 usage、data.usage）
     * @return MediaTokenUsage 用量记录
     */
    public static MediaTokenUsage extractUsageAtPath(Object rawResponse, String usagePath) {
        if (rawResponse == null) {
            return MediaTokenUsage.EMPTY;
        }
        if (StringUtils.hasText(usagePath)) {
            String trimmed = usagePath.trim();
            Object extracted = readPathValue(rawResponse, trimmed);
            if (extracted instanceof JSONObject obj) {
                MediaTokenUsage usage = extractUsageFromObject(obj);
                if (usage.hasUsage()) {
                    return usage;
                }
            } else if (extracted instanceof Map<?, ?> map) {
                MediaTokenUsage usage = extractUsageFromObject(new JSONObject(map));
                if (usage.hasUsage()) {
                    return usage;
                }
            }
        }
        if (!(rawResponse instanceof JSONObject root)) {
            if (rawResponse instanceof Map<?, ?> map) {
                return extractUsageFromRoot(new JSONObject(map));
            }
            return MediaTokenUsage.EMPTY;
        }
        return extractUsageFromRoot(root);
    }

    private static MediaTokenUsage extractUsageFromRoot(JSONObject root) {
        // 1. 顶层 usage（OpenAI / Seedance / DashScope / Evolink / NewAPI / MiniMax）
        JSONObject usageObj = root.getJSONObject("usage");
        if (usageObj != null) {
            MediaTokenUsage parsed = extractUsageFromObject(usageObj);
            if (parsed.hasUsage()) {
                return parsed;
            }
        }
        // 2. Gemini usageMetadata
        JSONObject geminiUsage = root.getJSONObject("usageMetadata");
        if (geminiUsage != null) {
            MediaTokenUsage parsed = extractUsageFromObject(geminiUsage);
            if (parsed.hasUsage()) {
                return parsed;
            }
        }
        // 3. data.usage（部分中转/包装响应）
        JSONObject data = root.getJSONObject("data");
        if (data != null) {
            JSONObject nestedUsage = data.getJSONObject("usage");
            if (nestedUsage != null) {
                MediaTokenUsage parsed = extractUsageFromObject(nestedUsage);
                if (parsed.hasUsage()) {
                    return parsed;
                }
            }
            MediaTokenUsage dataDirect = extractUsageFromObject(data);
            if (dataDirect.hasUsage()) {
                return dataDirect;
            }
        }
        // 4. 顶层直接包含字段
        return extractUsageFromObject(root);
    }

    private static MediaTokenUsage extractUsageFromObject(JSONObject obj) {
        if (obj == null) {
            return MediaTokenUsage.EMPTY;
        }
        long input = firstPositiveLong(obj, "input_tokens", "prompt_tokens", "promptTokenCount", "inputTokens");
        long output = firstPositiveLong(obj, "output_tokens", "completion_tokens", "candidatesTokenCount", "outputTokens");
        long total = firstPositiveLong(obj, "total_tokens", "totalTokenCount", "totalTokens");

        long textInput = 0L;
        long imageInput = 0L;
        JSONObject inputDetails = firstObject(obj, "input_tokens_details", "prompt_tokens_details");
        if (inputDetails != null) {
            textInput = firstPositiveLong(inputDetails, "text_tokens", "textTokens");
            imageInput = firstPositiveLong(inputDetails, "image_tokens", "imageTokens");
            if (input > 0 && textInput == 0 && imageInput > 0) {
                textInput = Math.max(0L, input - imageInput);
            } else if (input > 0 && imageInput == 0 && textInput > 0) {
                imageInput = Math.max(0L, input - textInput);
            }
        }
        if (input == 0 && (textInput > 0 || imageInput > 0)) {
            input = textInput + imageInput;
        }
        if (total == 0 && (input > 0 || output > 0)) {
            total = input + output;
        }
        return new MediaTokenUsage(input, textInput, imageInput, output, total);
    }

    /**
     * 估算图片按 Token 计费任务提交时的预扣积分。
     * <p>
     * 估算公式（与前端保持一致）：
     * 文本输入 = max(200, promptLength)；图片输入 = referenceImageCount * 1000；
     * 输出 = resolutionOutputTokens(resolution) * count；
     * 最终取估算积分与 {@code minimumPreChargeCredits} 的较大值。
     */
    public static BigDecimal estimateImagePreCharge(ImageBillingConfiguration cfg, String resolution,
                                                    int count, int referenceImageCount, int promptLength) {
        if (cfg == null) {
            return BigDecimal.ZERO;
        }
        long estimatedTextInput = Math.max(200L, Math.max(0, promptLength));
        long estimatedImageInput = Math.max(0, referenceImageCount) * 1000L;
        long estimatedOutput = estimateImageOutputTokens(resolution) * Math.max(1, count);
        BigDecimal estimated = calculateCreditsForAmounts(
                estimatedTextInput, cfg.effectiveInputCreditsPerMillion(),
                estimatedImageInput, cfg.effectiveImageInputCreditsPerMillion(),
                estimatedOutput, cfg.effectiveOutputCreditsPerMillion());
        return applyMinimumPreCharge(estimated, cfg.minimumPreChargeCredits());
    }

    /**
     * 根据实际返回的图片 usage 计算应扣积分。
     */
    public static BigDecimal calculateImageActualCredits(ImageBillingConfiguration cfg, MediaTokenUsage usage) {
        if (cfg == null || usage == null || !usage.hasUsage()) {
            return BigDecimal.ZERO;
        }
        if (usage.textInputTokens() > 0 || usage.imageInputTokens() > 0) {
            long output = usage.outputTokens() > 0 ? usage.outputTokens() : Math.max(0L, usage.totalTokens() - usage.inputTokens());
            return calculateCreditsForAmounts(
                    usage.textInputTokens(), cfg.effectiveInputCreditsPerMillion(),
                    usage.imageInputTokens(), cfg.effectiveImageInputCreditsPerMillion(),
                    output, cfg.effectiveOutputCreditsPerMillion());
        }
        if (usage.inputTokens() > 0 || usage.outputTokens() > 0) {
            return calculateCreditsForAmounts(
                    usage.inputTokens(), cfg.effectiveInputCreditsPerMillion(),
                    0L, BigDecimal.ZERO,
                    usage.outputTokens(), cfg.effectiveOutputCreditsPerMillion());
        }
        return rateTimesTokens(cfg.effectiveOutputCreditsPerMillion(), usage.totalTokens());
    }

    /**
     * 估算视频按 Token 计费任务提交时的预扣积分。
     * <p>
     * 估算公式（与前端保持一致）：
     * 预估 Token = resolutionTokensPerSecond(resolution) * seconds；
     * 估算积分 = 预估 Token * unitRate / 1_000_000；
     * 最终取估算积分与 {@code minimumPreChargeCredits} 的较大值。
     */
    public static BigDecimal estimateVideoPreCharge(VideoBillingConfiguration cfg, BigDecimal ratePerMillion,
                                                    String resolution, int seconds) {
        if (cfg == null || ratePerMillion == null) {
            return BigDecimal.ZERO;
        }
        long estimatedTokens = estimateVideoTokensPerSecond(resolution) * Math.max(1, seconds);
        BigDecimal estimated = rateTimesTokens(ratePerMillion, estimatedTokens);
        return applyMinimumPreCharge(estimated, cfg.minimumPreChargeCredits());
    }

    /**
     * 根据实际返回的 Seedance / 视频 usage 计算应扣积分（优先 {@code totalTokens}，缺失回退 {@code outputTokens}）。
     */
    public static BigDecimal calculateVideoActualCredits(BigDecimal ratePerMillion, MediaTokenUsage usage) {
        if (ratePerMillion == null || usage == null || !usage.hasUsage()) {
            return BigDecimal.ZERO;
        }
        long billedTokens = usage.totalTokens() > 0 ? usage.totalTokens() : usage.outputTokens();
        return rateTimesTokens(ratePerMillion, billedTokens);
    }

    /**
     * 估算音频按秒计费任务提交时的预扣积分。
     * <p>
     * 若存在有效正数输入参考时长则向上取整为整秒（最小 1 秒），否则按 1 秒预估；
     * 最终取估算积分与 {@code minimumPreChargeCredits} 的较大值。
     *
     * @param cfg AudioBillingConfiguration 音频计费配置
     * @param sourceDurationSeconds Double 可选输入参考时长（秒）
     * @return BigDecimal 预扣积分（六位小数）
     */
    public static BigDecimal estimateAudioSecondPreCharge(AudioBillingConfiguration cfg, Double sourceDurationSeconds) {
        if (cfg == null) {
            return BigDecimal.ZERO;
        }
        long estimatedSeconds = (sourceDurationSeconds != null && Double.isFinite(sourceDurationSeconds) && sourceDurationSeconds > 0d)
                ? Math.max(1L, (long) Math.ceil(sourceDurationSeconds))
                : 1L;
        BigDecimal estimated = cfg.effectiveCreditsPerSecond()
                .multiply(BigDecimal.valueOf(estimatedSeconds))
                .setScale(CreditAmounts.SCALE, RoundingMode.HALF_UP);
        return applyMinimumPreCharge(estimated, cfg.minimumPreChargeCredits());
    }

    /**
     * 从音频任务结果中提取实际计费秒数。
     * <p>
     * 优先读取 {@code result.usage.billedSeconds}（Evolink 分轨已累加，原样保留）；
     * 缺失时遍历 {@code result.items[].durationMs} 求和（无 {@code items} 时读取 {@code result.item.durationMs}），
     * 向上取整为整秒（最小 1 秒）。两者均无有效正值时返回 {@code null}。
     *
     * @param result JSONObject 音频任务结果对象
     * @return BigDecimal 计费秒数，缺失时返回 null
     */
    public static BigDecimal extractAudioBilledSeconds(JSONObject result) {
        if (result == null) {
            return null;
        }
        JSONObject usageObj = result.getJSONObject("usage");
        if (usageObj != null) {
            BigDecimal billedSeconds = nonNegativeDecimal(usageObj.get("billedSeconds"));
            if (billedSeconds != null && billedSeconds.compareTo(BigDecimal.ZERO) > 0) {
                return billedSeconds;
            }
        }
        long totalDurationMs = 0L;
        JSONArray items = result.getJSONArray("items");
        if (items != null && !items.isEmpty()) {
            for (int i = 0; i < items.size(); i++) {
                JSONObject item = items.getJSONObject(i);
                if (item != null) {
                    totalDurationMs += nonNegativeLong(item.get("durationMs"));
                }
            }
        } else {
            JSONObject item = result.getJSONObject("item");
            if (item != null) {
                totalDurationMs = nonNegativeLong(item.get("durationMs"));
            }
        }
        if (totalDurationMs > 0L) {
            return BigDecimal.valueOf(Math.max(1L, (totalDurationMs + 999L) / 1000L));
        }
        return null;
    }

    /**
     * 根据实际计费秒数计算音频按秒计费的应扣积分。
     *
     * @param cfg AudioBillingConfiguration 音频计费配置
     * @param billedSeconds BigDecimal 实际计费秒数
     * @return BigDecimal 应扣积分（六位小数），无有效秒数时返回 0
     */
    public static BigDecimal calculateAudioSecondActualCredits(AudioBillingConfiguration cfg, BigDecimal billedSeconds) {
        if (cfg == null || billedSeconds == null || billedSeconds.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        return CreditAmounts.of(cfg.effectiveCreditsPerSecond()
                .multiply(billedSeconds)
                .setScale(CreditAmounts.SCALE, RoundingMode.HALF_UP));
    }

    /**
     * 估算音频按百万 Token 计费任务提交时的预扣积分。
     * <p>
     * 预估输入 = max(200, promptLength)，预估输出 = 1000；
     * 最终取估算积分与 {@code minimumPreChargeCredits} 的较大值。
     *
     * @param cfg AudioBillingConfiguration 音频计费配置
     * @param promptLength int 提示词/文本长度（字符数）
     * @return BigDecimal 预扣积分（六位小数）
     */
    public static BigDecimal estimateAudioTokenPreCharge(AudioBillingConfiguration cfg, int promptLength) {
        if (cfg == null) {
            return BigDecimal.ZERO;
        }
        long estimatedInputTokens = Math.max(200L, Math.max(0, promptLength));
        long estimatedOutputTokens = 1000L;
        BigDecimal estimated = rateTimesTokens(cfg.effectiveInputCreditsPerMillion(), estimatedInputTokens)
                .add(rateTimesTokens(cfg.effectiveOutputCreditsPerMillion(), estimatedOutputTokens));
        return applyMinimumPreCharge(estimated, cfg.minimumPreChargeCredits());
    }

    /**
     * 根据实际返回的音频 Token 用量计算应扣积分。
     *
     * @param cfg AudioBillingConfiguration 音频计费配置
     * @param usage MediaTokenUsage 实际 Token 用量
     * @return BigDecimal 应扣积分（六位小数）
     */
    public static BigDecimal calculateAudioTokenActualCredits(AudioBillingConfiguration cfg, MediaTokenUsage usage) {
        if (cfg == null || usage == null || !usage.hasUsage()) {
            return BigDecimal.ZERO;
        }
        if (usage.inputTokens() > 0 || usage.outputTokens() > 0) {
            BigDecimal total = rateTimesTokens(cfg.effectiveInputCreditsPerMillion(), usage.inputTokens())
                    .add(rateTimesTokens(cfg.effectiveOutputCreditsPerMillion(), usage.outputTokens()));
            return CreditAmounts.of(total);
        }
        return CreditAmounts.of(rateTimesTokens(cfg.effectiveOutputCreditsPerMillion(), usage.totalTokens()));
    }

    /**
     * 计算音频按万字符计费的确定性扣费积分。
     * <p>
     * 按 {@code prompt.trim()} 的 Unicode 码点数统计字符数，支持 emoji 等补充平面字符；
     * 最终取计算值与 {@code minimumPreChargeCredits} 的较大值。
     *
     * @param cfg AudioBillingConfiguration 音频计费配置
     * @param prompt String 原始提示词/合成文本
     * @return BigDecimal 应扣积分（六位小数）
     */
    public static BigDecimal calculateAudioCharacterCredits(AudioBillingConfiguration cfg, String prompt) {
        if (cfg == null) {
            return BigDecimal.ZERO;
        }
        String trimmed = prompt == null ? "" : prompt.trim();
        long charCount = trimmed.isEmpty() ? 0L : trimmed.codePointCount(0, trimmed.length());
        BigDecimal rate = cfg.effectiveCreditsPerTenThousandCharacters();
        BigDecimal estimated = (charCount > 0L && rate.compareTo(BigDecimal.ZERO) > 0)
                ? rate.multiply(BigDecimal.valueOf(charCount)).divide(TEN_THOUSAND, CreditAmounts.SCALE, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;
        return applyMinimumPreCharge(estimated, cfg.minimumPreChargeCredits());
    }

    private static BigDecimal applyMinimumPreCharge(BigDecimal estimated, BigDecimal minimumPreCharge) {
        BigDecimal normalizedEstimated = CreditAmounts.of(estimated);
        if (minimumPreCharge == null) {
            return normalizedEstimated;
        }
        BigDecimal normalizedMinimum = CreditAmounts.of(minimumPreCharge);
        return normalizedMinimum.compareTo(normalizedEstimated) > 0 ? normalizedMinimum : normalizedEstimated;
    }

    private static BigDecimal calculateCreditsForAmounts(long textInputTokens, BigDecimal textInputRate,
                                                         long imageInputTokens, BigDecimal imageInputRate,
                                                         long outputTokens, BigDecimal outputRate) {
        BigDecimal total = BigDecimal.ZERO
                .add(rateTimesTokens(textInputRate, textInputTokens))
                .add(rateTimesTokens(imageInputRate, imageInputTokens))
                .add(rateTimesTokens(outputRate, outputTokens));
        return CreditAmounts.of(total);
    }

    private static BigDecimal rateTimesTokens(BigDecimal ratePerMillion, long tokens) {
        if (ratePerMillion == null || tokens <= 0 || ratePerMillion.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        return ratePerMillion.multiply(BigDecimal.valueOf(tokens))
                .divide(ONE_MILLION, CreditAmounts.SCALE, RoundingMode.HALF_UP);
    }

    private static long estimateImageOutputTokens(String resolution) {
        if (resolution == null) {
            return 2000L;
        }
        return switch (resolution.trim().toUpperCase(Locale.ROOT)) {
            case "2K" -> 4000L;
            case "4K" -> 8000L;
            case "8K" -> 16000L;
            default -> 2000L;
        };
    }

    private static long estimateVideoTokensPerSecond(String resolution) {
        if (resolution == null) {
            return 20_000L;
        }
        return switch (resolution.trim().toLowerCase(Locale.ROOT)) {
            case "480p" -> 10_000L;
            case "1080p", "1088p" -> 45_000L;
            case "1440p", "2k" -> 80_000L;
            case "4k" -> 180_000L;
            default -> 20_000L;
        };
    }

    private static Object readPathValue(Object root, String path) {
        String normalizedPath = path.startsWith("$") ? path : "$." + path;
        try {
            return JSONPath.eval(root, normalizedPath);
        } catch (Exception ignored) {
            return null;
        }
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
