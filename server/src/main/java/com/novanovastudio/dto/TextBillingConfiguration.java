package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONWriter;
import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import com.novanovastudio.common.CreditAmounts;
import java.math.BigDecimal;

/**
 * 文本模型按 Token 计费及故事知识库切批容量可选配置。
 *
 * @param inputCreditsPerMillion       输入每百万 Token 积分单价（非负，最多六位小数）
 * @param outputCreditsPerMillion      输出每百万 Token 积分单价（非负，最多六位小数）
 * @param cachedInputCreditsPerMillion 缓存命中输入每百万 Token 积分单价，为空时默认同输入单价
 * @param storyBibleCapacity           可选的故事知识库分批分析容量覆写，为空时使用系统默认值
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:50
 */
public record TextBillingConfiguration(
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal inputCreditsPerMillion,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal outputCreditsPerMillion,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal cachedInputCreditsPerMillion,
        StoryBibleDtos.QuickConfiguration storyBibleCapacity
) {

    /**
     * 返回全零单价的默认免费配置。
     *
     * @return TextBillingConfiguration 免费配置
     */
    public static TextBillingConfiguration zero() {
        return new TextBillingConfiguration(BigDecimal.ZERO, BigDecimal.ZERO, null, null);
    }

    /**
     * 获取有效的输入每百万 Token 积分单价。
     *
     * @return BigDecimal 输入单价（非空，默认 0）
     */
    public BigDecimal effectiveInputRate() {
        return inputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(inputCreditsPerMillion);
    }

    /**
     * 获取有效的输出每百万 Token 积分单价。
     *
     * @return BigDecimal 输出单价（非空，默认 0）
     */
    public BigDecimal effectiveOutputRate() {
        return outputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(outputCreditsPerMillion);
    }

    /**
     * 获取有效的缓存命中输入每百万 Token 积分单价，未配置时回退输入单价。
     *
     * @return BigDecimal 缓存输入单价
     */
    public BigDecimal effectiveCachedInputRate() {
        return cachedInputCreditsPerMillion == null ? effectiveInputRate() : CreditAmounts.of(cachedInputCreditsPerMillion);
    }

    /**
     * 判断该文本模型是否存在正数计费单价。
     *
     * @return boolean 任意单价大于 0 时返回 true
     */
    public boolean hasPositiveRate() {
        return effectiveInputRate().compareTo(BigDecimal.ZERO) > 0
                || effectiveOutputRate().compareTo(BigDecimal.ZERO) > 0
                || (cachedInputCreditsPerMillion != null && CreditAmounts.of(cachedInputCreditsPerMillion).compareTo(BigDecimal.ZERO) > 0);
    }
}
