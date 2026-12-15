package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONWriter;
import com.alibaba.fastjson2.annotation.JSONField;
import java.math.BigDecimal;
import java.util.Locale;
import java.util.Map;

/**
 * 图片模型的分辨率分档与按 Token 计费配置。
 *
 * @param resolutionPrices Map<String, BigDecimal> 1K、2K、4K、8K 到积分单价的映射，接口单价使用十进制字符串
 * @param billingUnit String 计费方式：generation 按次（默认）或 token 按百万 Token
 * @param inputCreditsPerMillion BigDecimal 文本输入单价（积分/百万 Token）
 * @param imageInputCreditsPerMillion BigDecimal 图片输入单价（积分/百万 Token），为空时沿用文本输入单价
 * @param outputCreditsPerMillion BigDecimal 输出单价（积分/百万 Token）
 * @param minimumPreChargeCredits BigDecimal 按 Token 计费时的可选最低预扣积分
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-21 00:00
 */
public record ImageBillingConfiguration(
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        Map<String, BigDecimal> resolutionPrices,
        String billingUnit,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal inputCreditsPerMillion,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal imageInputCreditsPerMillion,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal outputCreditsPerMillion,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal minimumPreChargeCredits
) {
    /** 图片按次计费单位。 */
    public static final String BILLING_UNIT_GENERATION = "generation";
    /** 图片按 Token 计费单位。 */
    public static final String BILLING_UNIT_TOKEN = "token";

    /**
     * 兼容仅包含分辨率价目表的旧构造方式。
     *
     * @param resolutionPrices Map<String, BigDecimal> 分辨率价目表
     */
    public ImageBillingConfiguration(Map<String, BigDecimal> resolutionPrices) {
        this(resolutionPrices, BILLING_UNIT_GENERATION, null, null, null, null);
    }

    /**
     * 返回生效的图片计费方式，未配置时默认 generation。
     *
     * @return String generation 或 token
     */
    public String effectiveBillingUnit() {
        if (billingUnit == null || billingUnit.isBlank()) {
            return BILLING_UNIT_GENERATION;
        }
        return billingUnit.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 判断是否启用了按 Token 计费。
     *
     * @return boolean true 表示按 Token 计费
     */
    public boolean isTokenBilling() {
        return BILLING_UNIT_TOKEN.equals(effectiveBillingUnit());
    }

    /**
     * 返回生效的文本输入单价（积分/百万 Token），未配置时为 0。
     *
     * @return BigDecimal 文本输入单价
     */
    public BigDecimal effectiveInputCreditsPerMillion() {
        return inputCreditsPerMillion == null ? BigDecimal.ZERO : inputCreditsPerMillion;
    }

    /**
     * 返回生效的图片输入单价（积分/百万 Token），未配置时沿用文本输入单价。
     *
     * @return BigDecimal 图片输入单价
     */
    public BigDecimal effectiveImageInputCreditsPerMillion() {
        return imageInputCreditsPerMillion != null ? imageInputCreditsPerMillion : effectiveInputCreditsPerMillion();
    }

    /**
     * 返回生效的输出单价（积分/百万 Token），未配置时为 0。
     *
     * @return BigDecimal 输出单价
     */
    public BigDecimal effectiveOutputCreditsPerMillion() {
        return outputCreditsPerMillion == null ? BigDecimal.ZERO : outputCreditsPerMillion;
    }
}
