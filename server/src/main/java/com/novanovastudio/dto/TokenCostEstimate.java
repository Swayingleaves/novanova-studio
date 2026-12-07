package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

/**
 * 文本模型任务执行前的预估 Token 与积分消耗区间（仅作报价参考，实际按每次调用消耗实时扣费）。
 *
 * @param estimatedInputTokensMin  最小预估输入 Token 数
 * @param estimatedInputTokensMax  最大预估输入 Token 数
 * @param estimatedOutputTokensMin 最小预估输出 Token 数
 * @param estimatedOutputTokensMax 最大预估输出 Token 数
 * @param estimatedMinCredits      最小预估消耗积分
 * @param estimatedMaxCredits      最大预估消耗积分
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-07 17:45
 */
public record TokenCostEstimate(
        long estimatedInputTokensMin,
        long estimatedInputTokensMax,
        long estimatedOutputTokensMin,
        long estimatedOutputTokensMax,
        @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal estimatedMinCredits,
        @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal estimatedMaxCredits
) {

    /** 返回全零的免费或未估算占位区间。 */
    public static TokenCostEstimate zero() {
        return new TokenCostEstimate(0L, 0L, 0L, 0L, BigDecimal.ZERO, BigDecimal.ZERO);
    }
}
