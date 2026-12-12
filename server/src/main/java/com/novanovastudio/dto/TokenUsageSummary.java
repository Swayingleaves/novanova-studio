package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import com.novanovastudio.common.CreditAmounts;
import java.math.BigDecimal;

/**
 * 文本模型或 Agent 单轮/单任务的 Token 与积分消耗汇总。
 *
 * @param inputTokens      long 输入 Token 数（含缓存命中与缓存写入输入）
 * @param outputTokens     long 输出 Token 数
 * @param cachedTokens     long 缓存命中输入 Token 数
 * @param cacheWriteTokens long 缓存写入输入 Token 数
 * @param totalTokens      long 总 Token 数
 * @param callCount        int 底层文本模型调用次数
 * @param estimated        boolean 是否包含由字符数估算的调用
 * @param consumedCredits  BigDecimal 本次实际扣除的积分
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:55
 */
public record TokenUsageSummary(
        long inputTokens,
        long outputTokens,
        long cachedTokens,
        long cacheWriteTokens,
        long totalTokens,
        int callCount,
        boolean estimated,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal consumedCredits
) {

    /**
     * 兼容不包含缓存写入 Token 的七参数构造器。
     */
    public TokenUsageSummary(
            long inputTokens,
            long outputTokens,
            long cachedTokens,
            long totalTokens,
            int callCount,
            boolean estimated,
            BigDecimal consumedCredits
    ) {
        this(inputTokens, outputTokens, cachedTokens, 0L, totalTokens, callCount, estimated, consumedCredits);
    }

    /**
     * 返回零消耗占位对象。
     *
     * @return TokenUsageSummary 空汇总
     */
    public static TokenUsageSummary empty() {
        return new TokenUsageSummary(0L, 0L, 0L, 0L, 0L, 0, false, CreditAmounts.of(0));
    }
}
