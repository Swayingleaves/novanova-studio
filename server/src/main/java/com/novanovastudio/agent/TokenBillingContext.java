package com.novanovastudio.agent;

import java.math.BigDecimal;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * 一次收费文本模型调用链路的账务归属上下文。
 *
 * @param userId           Long 扣费用户 ID
 * @param generationSource String 业务来源：script / comicDrama / canvas / storyboard
 * @param operationName    String 中文业务操作名称
 * @param operationId      String 关联会话/请求/任务标识（便于日志排查）
 * @param accumulator      TokenUsageAccumulator 回合/任务级消耗累加器
 * @param onCharged        Consumer&lt;BigDecimal&gt; 每次产生实扣积分时的可选回调
 * @param billingReference String 单回合/单任务合并记账的稳定结算引用，默认自动生成
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:58
 */
public record TokenBillingContext(
        Long userId,
        String generationSource,
        String operationName,
        String operationId,
        TokenUsageAccumulator accumulator,
        Consumer<BigDecimal> onCharged,
        String billingReference
) {

    /**
     * 构造不带额外实扣回调的计费上下文（自动分配本回合稳定的合并记账引用）。
     *
     * @param userId           Long 扣费用户 ID
     * @param generationSource String 业务来源
     * @param operationName    String 业务操作名称
     * @param operationId      String 操作/会话/任务标识
     * @param accumulator      TokenUsageAccumulator 累加器
     */
    public TokenBillingContext(Long userId, String generationSource, String operationName,
                               String operationId, TokenUsageAccumulator accumulator) {
        this(userId, generationSource, operationName, operationId, accumulator, null, defaultBillingReference());
    }

    /**
     * 构造带额外实扣回调的计费上下文（自动分配本回合稳定的合并记账引用）。
     *
     * @param userId           Long 扣费用户 ID
     * @param generationSource String 业务来源
     * @param operationName    String 业务操作名称
     * @param operationId      String 操作/会话/任务标识
     * @param accumulator      TokenUsageAccumulator 累加器
     * @param onCharged        Consumer&lt;BigDecimal&gt; 每次产生实扣积分时的可选回调
     */
    public TokenBillingContext(Long userId, String generationSource, String operationName,
                               String operationId, TokenUsageAccumulator accumulator,
                               Consumer<BigDecimal> onCharged) {
        this(userId, generationSource, operationName, operationId, accumulator, onCharged, defaultBillingReference());
    }

    private static String defaultBillingReference() {
        return "token:" + UUID.randomUUID();
    }
}
