package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONWriter;
import com.alibaba.fastjson2.annotation.JSONField;
import java.math.BigDecimal;
import java.util.Locale;

/**
 * 音频模型的多维计费配置，支持按次、按秒、按百万 Token 与按万字符计费。
 *
 * @param billingUnit String 计费方式：generation 按次（默认）、second 按秒、token 按百万 Token、character 按万字符
 * @param creditsPerSecond BigDecimal 按秒计费单价（积分/秒）
 * @param inputCreditsPerMillion BigDecimal 输入单价（积分/百万 Token）
 * @param outputCreditsPerMillion BigDecimal 输出单价（积分/百万 Token）
 * @param creditsPerTenThousandCharacters BigDecimal 按万字符计费单价（积分/万字符）
 * @param minimumPreChargeCredits BigDecimal 可选最低预扣/保底积分
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-02 23:15
 */
public record AudioBillingConfiguration(
        String billingUnit,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal creditsPerSecond,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal inputCreditsPerMillion,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal outputCreditsPerMillion,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal creditsPerTenThousandCharacters,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal minimumPreChargeCredits
) {
    /** 音频按次计费单位。 */
    public static final String BILLING_UNIT_GENERATION = "generation";
    /** 音频按秒计费单位。 */
    public static final String BILLING_UNIT_SECOND = "second";
    /** 音频按百万 Token 计费单位。 */
    public static final String BILLING_UNIT_TOKEN = "token";
    /** 音频按万字符计费单位。 */
    public static final String BILLING_UNIT_CHARACTER = "character";

    /**
     * 返回生效的音频计费方式，未配置时默认返回 generation。
     *
     * @return String generation、second、token 或 character
     */
    public String effectiveBillingUnit() {
        if (billingUnit == null || billingUnit.isBlank()) {
            return BILLING_UNIT_GENERATION;
        }
        return billingUnit.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 判断是否启用了按秒计费。
     *
     * @return boolean true 表示按秒计费
     */
    public boolean isSecondBilling() {
        return BILLING_UNIT_SECOND.equals(effectiveBillingUnit());
    }

    /**
     * 判断是否启用了按百万 Token 计费。
     *
     * @return boolean true 表示按百万 Token 计费
     */
    public boolean isTokenBilling() {
        return BILLING_UNIT_TOKEN.equals(effectiveBillingUnit());
    }

    /**
     * 判断是否启用了按万字符计费。
     *
     * @return boolean true 表示按万字符计费
     */
    public boolean isCharacterBilling() {
        return BILLING_UNIT_CHARACTER.equals(effectiveBillingUnit());
    }

    /**
     * 返回生效的按秒单价（积分/秒），未配置时为 0。
     *
     * @return BigDecimal 按秒单价
     */
    public BigDecimal effectiveCreditsPerSecond() {
        return creditsPerSecond == null ? BigDecimal.ZERO : creditsPerSecond;
    }

    /**
     * 返回生效的输入单价（积分/百万 Token），未配置时为 0。
     *
     * @return BigDecimal 输入单价
     */
    public BigDecimal effectiveInputCreditsPerMillion() {
        return inputCreditsPerMillion == null ? BigDecimal.ZERO : inputCreditsPerMillion;
    }

    /**
     * 返回生效的输出单价（积分/百万 Token），未配置时为 0。
     *
     * @return BigDecimal 输出单价
     */
    public BigDecimal effectiveOutputCreditsPerMillion() {
        return outputCreditsPerMillion == null ? BigDecimal.ZERO : outputCreditsPerMillion;
    }

    /**
     * 返回生效的按万字符单价（积分/万字符），未配置时为 0。
     *
     * @return BigDecimal 按万字符单价
     */
    public BigDecimal effectiveCreditsPerTenThousandCharacters() {
        return creditsPerTenThousandCharacters == null ? BigDecimal.ZERO : creditsPerTenThousandCharacters;
    }
}
