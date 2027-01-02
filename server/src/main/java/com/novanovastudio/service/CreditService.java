package com.novanovastudio.service;

import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.novanovastudio.common.SystemMessage;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.CreditDtos;
import com.novanovastudio.dto.InvitationDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Optional;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * @title        CreditService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  用户积分账户与流水服务
 * @createTime   2026-07-16 14:00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreditService {

    /** 积分统计业务时区 */
    private static final ZoneId CREDIT_TIME_ZONE = ZoneId.of("Asia/Shanghai");

    /** 按日趋势聚合单位 */
    private static final String TREND_UNIT_DAY = "day";

    /** 按月趋势聚合单位 */
    private static final String TREND_UNIT_MONTH = "month";

    /** 初始积分流水类型 */
    public static final String TRANSACTION_INITIAL_GRANT = "initial_grant";

    /** 任务扣费流水类型 */
    public static final String TRANSACTION_TASK_CHARGE = "task_charge";

    /** 任务退款流水类型 */
    public static final String TRANSACTION_TASK_REFUND = "task_refund";

    /** 失败任务再次查询成功后的补扣流水类型 */
    public static final String TRANSACTION_TASK_REQUERY_CHARGE = "task_requery_charge";

    /** 文本模型/Agent按Token实时计费流水类型 */
    public static final String TRANSACTION_TOKEN_CHARGE = "token_charge";

    /** 图片/视频按Token结算退款流水类型 */
    public static final String TRANSACTION_TASK_TOKEN_REFUND = "task_token_refund";

    /** 图片/视频按Token结算补扣流水类型 */
    public static final String TRANSACTION_TASK_TOKEN_CHARGE = "task_token_charge";

    /** 管理员调整流水类型 */
    public static final String TRANSACTION_ADMIN_ADJUSTMENT = "admin_adjustment";

    /** 邀请注册奖励流水类型 */
    public static final String TRANSACTION_INVITATION_REWARD = "invitation_reward";

    /** 每日签到发放流水类型 */
    public static final String TRANSACTION_DAILY_CHECK_IN = "daily_check_in";

    /** 积分过期作废流水类型 */
    public static final String TRANSACTION_CREDIT_EXPIRED = "credit_expired";

    /** 积分仓储 */
    private final CreditRepository creditRepository;

    /** 会过期的积分发放批次服务 */
    private final CreditGrantService creditGrantService;

    /** 模型配置服务，用于解析用户可见的模型展示名称 */
    private final PersistenceService persistenceService;

    /** AI渠道与模型配置服务。 */
    private final ChannelModelConfigService channelModelConfigService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 响应式事务操作器 */
    private final TransactionalOperator transactionalOperator;

    /** 按实际模型选择平台或团队钱包。 */
    private final TeamTaskScopeService teamTaskScopeService;

    /** 私有存储桶读地址签发，任务结果里保存的是生成当时的临时地址。 */
    private final MediaAccessService mediaAccessService;

    /**
     * 指定模型的业务扣费入口，钱包在扣费前由服务端资源归属解析。
     * @param userId 用户标识
     * @param operationId 稳定业务标识
     * @param credits 扣费金额
     * @param operationName 业务名称
     * @param modelConfigId 模型配置标识
     * @return 扣费完成信号
     */
    public Mono<Void> chargeOperation(Long userId, String operationId, BigDecimal credits, String operationName, String modelConfigId) {
        return teamTaskScopeService.usingModel(modelConfigId, chargeOperation(userId, operationId, credits, operationName));
    }

    /**
     * 校验目标钱包可用余额大于 0；余额为 0 或账户不存在/冻结时拒绝发起收费调用。
     *
     * @param userId Long 用户ID
     * @param modelConfigId String 模型配置标识，用于路由平台或团队钱包
     * @param operationName String 业务名称
     * @return Mono<Void> 校验通过信号
     */
    public Mono<Void> requirePositiveBalance(Long userId, String modelConfigId, String operationName) {
        Mono<Void> check = creditGrantService.getAvailableBalance(userId)
                .filter(balance -> CreditAmounts.of(balance).compareTo(BigDecimal.ZERO) > 0)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                        SystemMessage.of("business.insufficientCreditsFor", operationName))))
                .then();
        return (modelConfigId != null && !modelConfigId.isBlank())
                ? teamTaskScopeService.usingModel(modelConfigId, check)
                : check;
    }

    /**
     * 判断异常（或其原因链）是否为积分/余额不足拦截异常。
     *
     * @param error Throwable 异常
     * @return boolean 是否为余额不足
     */
    public static boolean isInsufficientCreditsError(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof BusinessException be && be.getCode() == ErrorCode.BUSINESS_ERROR) {
                String msg = be.getMessage();
                if (msg != null && (msg.contains("积分不足") || msg.contains("余额不足")
                        || msg.toLowerCase(java.util.Locale.ROOT).contains("insufficient"))) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * 按 Token 实时扣费（允许欠费，后续充值抵扣）。
     *
     * @param userId Long 用户ID
     * @param modelConfigId String 模型配置标识
     * @param modelName String 模型名称
     * @param generationSource String 场景来源
     * @param reason String 流水说明
     * @param billingReference String 唯一幂等引用
     * @param billedCredits BigDecimal 理论应扣积分
     * @param inputTokens long 输入 Token 数
     * @param outputTokens long 输出 Token 数
     * @param cachedTokens long 缓存命中输入 Token 数
     * @param tokenEstimated boolean 是否由字符估算
     * @return Mono<BigDecimal> 本次实际扣除积分
     */
    public Mono<BigDecimal> chargeTokenUsage(Long userId, String modelConfigId, String modelName,
                                             String generationSource, String reason, String billingReference,
                                             BigDecimal billedCredits, long inputTokens, long outputTokens,
                                             long cachedTokens, boolean tokenEstimated) {
        return chargeTokenUsage(userId, modelConfigId, modelName, generationSource, reason, billingReference,
                billedCredits, inputTokens, outputTokens, cachedTokens, 0L, tokenEstimated);
    }

    /**
     * 按 Token 实时扣费（允许欠费）并记录或合并流水。
     *
     * @param userId Long 用户ID
     * @param modelConfigId String 模型配置ID
     * @param modelName String 模型名称
     * @param generationSource String 生成来源
     * @param reason String 流水原因（聚合后的累计文案）
     * @param billingReference String 合并记账唯一引用
     * @param billedCredits BigDecimal 本次应扣积分
     * @param inputTokens long 输入 Token 数
     * @param outputTokens long 输出 Token 数
     * @param cachedTokens long 缓存命中输入 Token 数
     * @param cacheWriteTokens long 缓存写入输入 Token 数
     * @param tokenEstimated boolean 是否由字符估算
     * @return Mono<BigDecimal> 本次实际扣除积分
     */
    public Mono<BigDecimal> chargeTokenUsage(Long userId, String modelConfigId, String modelName,
                                             String generationSource, String reason, String billingReference,
                                             BigDecimal billedCredits, long inputTokens, long outputTokens,
                                             long cachedTokens, long cacheWriteTokens, boolean tokenEstimated) {
        BigDecimal normalizedBilled = CreditAmounts.of(billedCredits);
        if (normalizedBilled.compareTo(BigDecimal.ZERO) <= 0) {
            return Mono.just(BigDecimal.ZERO);
        }
        Mono<BigDecimal> tx = transactionalOperator.transactional(
                creditGrantService.consumeCreditsAllowNegative(userId, normalizedBilled)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "积分账户不存在或已冻结，无法结算文本费用")))
                        .flatMap(balance -> creditRepository.createTokenChargeTransaction(
                                        userId, billingReference, normalizedBilled.negate(), balance,
                                        reason, generationSource, modelName, modelConfigId,
                                        inputTokens, outputTokens, cachedTokens, cacheWriteTokens, tokenEstimated)
                                .switchIfEmpty(Mono.error(new IllegalStateException("文本扣费流水幂等冲突: " + billingReference)))
                                .thenReturn(normalizedBilled)));
        return (modelConfigId != null && !modelConfigId.isBlank())
                ? teamTaskScopeService.usingModel(modelConfigId, tx)
                : tx;
    }

    /**
     * 查询积分设置。
     *
     * @return Mono<CreditSettingsResponse> 积分设置
     */
    public Mono<CreditDtos.CreditSettingsResponse> getSettings() {
        return creditRepository.getInitialCredits().map(CreditDtos.CreditSettingsResponse::new);
    }

    /**
     * 更新积分设置。
     *
     * @param request UpdateCreditSettingsRequest 积分设置请求
     * @return Mono<CreditSettingsResponse> 保存后的积分设置
     */
    public Mono<CreditDtos.CreditSettingsResponse> updateSettings(CreditDtos.UpdateCreditSettingsRequest request) {
        return creditRepository.updateInitialCredits(request.initialCredits())
                .thenReturn(new CreditDtos.CreditSettingsResponse(request.initialCredits()));
    }

    /**
     * 查询首充赠送比例设置。
     *
     * @return Mono<FirstPurchaseBonusSettingsResponse> 首充赠送比例
     */
    public Mono<CreditDtos.FirstPurchaseBonusSettingsResponse> getFirstPurchaseBonusSettings() {
        return creditRepository.getFirstPurchaseBonusPercent().defaultIfEmpty(BigDecimal.ZERO).map(CreditDtos.FirstPurchaseBonusSettingsResponse::new);
    }

    /**
     * 更新首充赠送比例设置。
     *
     * @param request UpdateFirstPurchaseBonusSettingsRequest 首充赠送比例请求
     * @return Mono<FirstPurchaseBonusSettingsResponse> 保存后的首充赠送比例
     */
    public Mono<CreditDtos.FirstPurchaseBonusSettingsResponse> updateFirstPurchaseBonusSettings(CreditDtos.UpdateFirstPurchaseBonusSettingsRequest request) {
        return creditRepository.updateFirstPurchaseBonusPercent(request.percent())
                .thenReturn(new CreditDtos.FirstPurchaseBonusSettingsResponse(request.percent()));
    }

    /**
     * 查询邀请奖励设置。
     *
     * @return 邀请奖励设置
     */
    public Mono<InvitationDtos.InvitationRewardSettingsResponse> getInvitationRewardSettings() {
        return creditRepository.getInvitationRewardCredits()
                .map(InvitationDtos.InvitationRewardSettingsResponse::new);
    }

    /**
     * 独立更新邀请奖励设置。
     *
     * @param request 邀请奖励设置请求
     * @return 保存后的邀请奖励设置
     */
    public Mono<InvitationDtos.InvitationRewardSettingsResponse> updateInvitationRewardSettings(
            InvitationDtos.UpdateInvitationRewardSettingsRequest request) {
        return creditRepository.updateInvitationRewardCredits(request.invitationRewardCredits())
                .thenReturn(new InvitationDtos.InvitationRewardSettingsResponse(request.invitationRewardCredits()));
    }

    /**
     * 为新用户创建积分账户并记录初始发放流水。
     *
     * @param userId Long 新用户ID
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> initializeAccount(Long userId) {
        return creditRepository.getInitialCredits()
                .flatMap(initialCredits -> creditRepository.createAccount(userId, initialCredits)
                        .then(CreditAmounts.of(initialCredits).compareTo(CreditAmounts.of(0)) == 0
                                ? Mono.empty()
                                : creditRepository.createTransaction(userId, TRANSACTION_INITIAL_GRANT, null, initialCredits, initialCredits, "新用户初始发放")));
    }

    /**
     * 为邀请人发放新用户注册奖励。
     * <p>
     * 奖励配置为0时不修改余额、不创建流水；正数奖励由被邀请用户唯一索引保证最多发放一次。
     *
     * @param inviterUserId 邀请人用户ID
     * @param invitedUserId 被邀请新用户ID
     * @return 操作完成信号
     */
    public Mono<Void> grantInvitationReward(Long inviterUserId, Long invitedUserId) {
        return creditRepository.getInvitationRewardCredits()
                .flatMap(rewardCredits -> {
                    if (CreditAmounts.of(rewardCredits).compareTo(CreditAmounts.of(0)) == 0) {
                        return Mono.empty();
                    }
                    return creditRepository.claimInvitationRewardTransaction(
                                    inviterUserId, invitedUserId, rewardCredits, "邀请新用户注册奖励")
                            .flatMap(transactionId -> creditRepository.changeBalance(inviterUserId, rewardCredits)
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.inviterCreditAccountNotFound"))))
                                    .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)
                                            .doOnSuccess(ignored -> log.info("邀请注册奖励已发放: inviterUserId={}, invitedUserId={}, credits={}, balanceAfter={}",
                                                    inviterUserId, invitedUserId, rewardCredits, balance))))
                            .then();
                })
                .as(transactionalOperator::transactional);
    }

    /**
     * 扣除AI任务积分。
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param credits int 应扣积分
     * @param taskType String 任务类型
     * @param generationSource String 生成来源
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> chargeTask(Long userId, String taskId, BigDecimal credits, String taskType, String generationSource) {
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) == 0) {
            return Mono.empty();
        }
        return creditRepository.claimTaskTransaction(userId, taskId, TRANSACTION_TASK_CHARGE, credits.negate(), taskReason(taskType, "扣费"), generationSource)
                .flatMap(transactionId -> creditGrantService.consumeCredits(userId, credits)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.insufficientCreditsToCreateGenerationTask"))))
                        .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                .then();
    }

    /**
     * 退还失败或取消AI任务的原始扣费积分。
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param taskType String 任务类型
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> refundTask(Long userId, String taskId, String taskType) {
        return creditRepository.originalWallet(taskId, userId, "").flatMap(wallet -> creditRepository.getTaskChargeAmount(taskId)
                .flatMap(credits -> creditRepository.claimTaskTransaction(userId, taskId, TRANSACTION_TASK_REFUND, credits, taskReason(taskType, "退款"), null)
                        .flatMap(transactionId -> creditRepository.changeBalance(userId, credits)
                                .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                        .then())
                .as(transactionalOperator::transactional).contextWrite(context -> context.put(TeamScope.WALLET_KEY, wallet)));
    }

    /**
     * 图片或视频按 Token 计费任务完成后的多退少补结算。
     * <p>
     * 实扣低于预扣时写入 {@link #TRANSACTION_TASK_TOKEN_REFUND} 退回差额；
     * 实扣高于预扣时写入 {@link #TRANSACTION_TASK_TOKEN_CHARGE} 补扣差额（余额不足时允许扣为负数）。
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param taskType String 任务类型（image / video）
     * @param generationSource String 生成来源
     * @param modelName String 模型名称
     * @param preChargedCredits BigDecimal 预扣积分
     * @param actualCredits BigDecimal 实际应扣积分
     * @param inputTokens long 输入 Token 数
     * @param outputTokens long 输出 Token 数
     * @param tokenEstimated boolean 是否按预扣估算结算
     * @return Mono<BigDecimal> 最终结算积分
     */
    public Mono<BigDecimal> settleMediaTaskTokenUsage(Long userId, String taskId, String taskType,
                                                      String generationSource, String modelName,
                                                      BigDecimal preChargedCredits, BigDecimal actualCredits,
                                                      long inputTokens, long outputTokens, boolean tokenEstimated) {
        return settleMediaTaskAdjustment(userId, taskId, taskType, generationSource, modelName,
                preChargedCredits, actualCredits, inputTokens, outputTokens, tokenEstimated,
                "Token结算退款", "Token结算补扣");
    }

    /**
     * 按实际时长（秒）对音频任务执行多退少补结算。
     * 复用幂等结算事务类型与原钱包路由，补扣允许扣成负数；未获取到有效时长时保留预扣不变。
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param taskType String 任务类型（audio）
     * @param generationSource String 生成来源
     * @param modelName String 模型名称
     * @param preChargedCredits BigDecimal 预扣积分
     * @param actualCredits BigDecimal 实际应扣积分
     * @param durationEstimated boolean 是否因缺失实际时长而保留预扣
     * @return Mono<BigDecimal> 最终结算积分
     */
    public Mono<BigDecimal> settleMediaTaskDurationUsage(Long userId, String taskId, String taskType,
                                                         String generationSource, String modelName,
                                                         BigDecimal preChargedCredits, BigDecimal actualCredits,
                                                         boolean durationEstimated) {
        return settleMediaTaskAdjustment(userId, taskId, taskType, generationSource, modelName,
                preChargedCredits, actualCredits, 0L, 0L, durationEstimated,
                "按秒结算退款", "按秒结算补扣");
    }

    /**
     * 按上游返回的实扣费用（如 EvoLink {@code usage.cost.cny}）对图片/视频任务执行多退少补结算。
     * 复用幂等结算事务类型与原钱包路由，补扣允许扣成负数。
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param taskType String 任务类型（image / video）
     * @param generationSource String 生成来源
     * @param modelName String 模型名称
     * @param preChargedCredits BigDecimal 预扣积分
     * @param actualCredits BigDecimal 换算后的实际应扣积分
     * @return Mono<BigDecimal> 最终结算积分
     */
    public Mono<BigDecimal> settleMediaTaskCostUsage(Long userId, String taskId, String taskType,
                                                     String generationSource, String modelName,
                                                     BigDecimal preChargedCredits, BigDecimal actualCredits) {
        return settleMediaTaskAdjustment(userId, taskId, taskType, generationSource, modelName,
                preChargedCredits, actualCredits, 0L, 0L, false,
                "实扣结算退款", "实扣结算补扣");
    }

    private Mono<BigDecimal> settleMediaTaskAdjustment(Long userId, String taskId, String taskType,
                                                       String generationSource, String modelName,
                                                       BigDecimal preChargedCredits, BigDecimal actualCredits,
                                                       long inputTokens, long outputTokens, boolean tokenEstimated,
                                                       String refundReasonLabel, String chargeReasonLabel) {
        BigDecimal preCharged = CreditAmounts.of(preChargedCredits);
        BigDecimal actual = CreditAmounts.of(actualCredits);
        if (tokenEstimated) {
            return Mono.just(preCharged);
        }
        return creditRepository.getTaskChargeAmount(taskId)
                .map(Optional::of)
                .defaultIfEmpty(Optional.empty())
                .flatMap(chargedOpt -> {
                    if (preCharged.compareTo(BigDecimal.ZERO) > 0 && chargedOpt.isEmpty()) {
                        return Mono.just(BigDecimal.ZERO);
                    }
                    BigDecimal effectivePreCharged = chargedOpt.map(CreditAmounts::of).orElse(BigDecimal.ZERO);
                    if (actual.compareTo(effectivePreCharged) == 0) {
                        return Mono.just(effectivePreCharged);
                    }
                    BigDecimal delta = CreditAmounts.of(actual.subtract(effectivePreCharged));
                    Mono<Long> resolveWallet = creditRepository.originalWallet(taskId, userId, "")
                            .switchIfEmpty(Mono.deferContextual(ctx -> Mono.just(ctx.getOrDefault(TeamScope.WALLET_KEY, 0L))));
                    return resolveWallet.flatMap(wallet -> {
                        Mono<Void> settleTx;
                        if (delta.compareTo(BigDecimal.ZERO) < 0) {
                            BigDecimal refundAmount = CreditAmounts.of(delta.abs());
                            settleTx = creditRepository.claimTaskTokenSettlementTransaction(
                                            userId, taskId, TRANSACTION_TASK_TOKEN_REFUND, refundAmount,
                                            taskReason(taskType, refundReasonLabel), generationSource, modelName,
                                            inputTokens, outputTokens, false)
                                    .flatMap(transactionId -> creditRepository.changeBalance(userId, refundAmount)
                                            .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                                    .then();
                        } else {
                            settleTx = creditRepository.claimTaskTokenSettlementTransaction(
                                            userId, taskId, TRANSACTION_TASK_TOKEN_CHARGE, delta.negate(),
                                            taskReason(taskType, chargeReasonLabel), generationSource, modelName,
                                            inputTokens, outputTokens, false)
                                    .flatMap(transactionId -> creditGrantService.consumeCreditsAllowNegative(userId, delta)
                                            .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                                    .then();
                        }
                        return settleTx
                                .thenReturn(actual)
                                .as(transactionalOperator::transactional)
                                .contextWrite(context -> context.put(TeamScope.WALLET_KEY, wallet));
                    });
                });
    }

    /**
     * 失败任务再次查询并成功落库后，按已退回的原扣费金额再扣一次。
     * <p>没有退款或已经补扣过时直接结束，避免重复扣费。</p>
     *
     * @param userId Long 用户ID
     * @param taskId String AI任务ID
     * @param taskType String 任务类型
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> chargeRefundedTask(Long userId, String taskId, String taskType) {
        return creditRepository.originalWallet(taskId, userId, "").flatMap(wallet -> creditRepository.getTaskRefundAmount(taskId)
                .filter(credits -> CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) > 0)
                .flatMap(credits -> creditRepository.claimTaskTransaction(userId, taskId, TRANSACTION_TASK_REQUERY_CHARGE, credits.negate(), taskReason(taskType, "再次查询扣费"), null)
                        .flatMap(transactionId -> creditGrantService.consumeCredits(userId, credits)
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.insufficientCreditsToRequeryTask"))))
                                .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                        .then())
                .as(transactionalOperator::transactional).contextWrite(context -> context.put(TeamScope.WALLET_KEY, wallet)));
    }

    /**
     * 扣除同步业务操作积分。
     * <p>
     * 操作标识只在当前业务的扣费与退款之间关联，不会改变普通文本生成的零积分规则。
     *
     * @param userId Long 用户ID
     * @param operationId String 稳定操作标识
     * @param credits int 应扣积分
     * @param operationName String 业务名称
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> chargeOperation(Long userId, String operationId, BigDecimal credits, String operationName) {
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) < 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditChargeMustNotBeNegative")));
        }
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) == 0) {
            return Mono.empty();
        }
        String chargeReason = operationReason(operationName, "扣费", operationId);
        return creditRepository.claimOperationTransaction(userId, operationId, TRANSACTION_TASK_CHARGE, credits.negate(), chargeReason)
                .flatMap(transactionId -> creditGrantService.consumeCredits(userId, credits)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.insufficientCreditsFor", operationName))))
                        .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                .then()
                .as(transactionalOperator::transactional);
    }

    /**
     * 退还失败同步业务操作的原始扣费积分。
     *
     * @param userId Long 用户ID
     * @param operationId String 稳定操作标识
     * @param operationName String 业务名称
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> refundOperation(Long userId, String operationId, String operationName) {
        String chargeReason = operationReason(operationName, "扣费", operationId);
        return creditRepository.originalWallet("", userId, chargeReason).flatMap(wallet -> creditRepository.getOperationChargeAmount(userId, chargeReason)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.noChargeFoundToRefund", operationName))))
                .flatMap(credits -> refundOperationAmount(userId, operationId, operationName, credits))
                .then()
                .as(transactionalOperator::transactional).contextWrite(context -> context.put(TeamScope.WALLET_KEY, wallet)));
    }

    /**
     * 按业务结算金额退还部分积分，退款金额不得超过原始扣费。
     *
     * @param userId Long 用户标识
     * @param operationId String 稳定操作标识
     * @param operationName String 业务名称
     * @param credits int 本次应退积分，零表示不退款
     * @return Mono&lt;Void&gt; 退款完成信号
     */
    public Mono<Void> refundOperation(Long userId, String operationId, String operationName, BigDecimal credits) {
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) < 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "退款积分不能小于0"));
        }
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) == 0) return Mono.empty();
        return creditRepository.originalWallet("", userId, operationReason(operationName, "扣费", operationId)).flatMap(wallet -> creditRepository.getOperationChargeAmount(userId, operationReason(operationName, "扣费", operationId))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.noChargeFoundToRefund", operationName))))
                .flatMap(charged -> CreditAmounts.of(credits).compareTo(CreditAmounts.of(charged)) <= 0
                        ? refundOperationAmount(userId, operationId, operationName, credits)
                        : Mono.<Void>error(new BusinessException(ErrorCode.PARAM_INVALID, "退款积分不能超过原始扣费")))
                .as(transactionalOperator::transactional).contextWrite(context -> context.put(TeamScope.WALLET_KEY, wallet)));
    }

    /**
     * 读取业务操作的已退积分，用于任务状态回显。
     *
     * @param userId Long 用户标识
     * @param operationId String 稳定操作标识
     * @param operationName String 业务名称
     * @return Mono&lt;Integer&gt; 已退积分，尚无退款流水时为零
     */
    public Mono<BigDecimal> getOperationRefundAmount(Long userId, String operationId, String operationName) {
        return creditRepository.getOperationRefundAmount(userId, operationReason(operationName, "退款", operationId))
                .defaultIfEmpty(BigDecimal.ZERO);
    }

    /**
     * 复用业务退款幂等键写入流水并更新余额，调用方必须开启事务。
     *
     * @param userId Long 用户标识
     * @param operationId String 稳定操作标识
     * @param operationName String 业务名称
     * @param credits int 已校验的退款积分
     * @return Mono&lt;Void&gt; 退款完成信号
     */
    private Mono<Void> refundOperationAmount(Long userId, String operationId, String operationName, BigDecimal credits) {
        return creditRepository.claimOperationTransaction(userId, operationId, TRANSACTION_TASK_REFUND, credits,
                        operationReason(operationName, "退款", operationId))
                .flatMap(transactionId -> creditRepository.changeBalance(userId, credits)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.refundFailed", operationName))))
                        .flatMap(balance -> creditRepository.updateTransactionBalance(transactionId, balance)))
                .then();
    }

    /**
     * 管理员增减用户积分。
     *
     * @param userId Long 目标用户ID
     * @param operatorUserId Long 操作管理员ID
     * @param changeAmount int 积分变动值
     * @param reason String 调整原因
     * @return Mono<CreditBalanceResponse> 调整后的用户积分余额
     */
    public Mono<CreditDtos.CreditBalanceResponse> adjustUserCredits(Long userId, Long operatorUserId, BigDecimal changeAmount, String reason) {
        if (CreditAmounts.of(changeAmount).compareTo(CreditAmounts.of(0)) == 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditChangeMustNotBeZero")));
        }
        Mono<BigDecimal> balanceChange = CreditAmounts.of(changeAmount).compareTo(CreditAmounts.of(0)) > 0
                ? creditRepository.changeBalance(userId, changeAmount)
                : creditGrantService.consumeCredits(userId, changeAmount.negate());
        return balanceChange
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.insufficientCreditsForDeduction"))))
                .flatMap(balance -> creditRepository.createTransaction(userId, TRANSACTION_ADMIN_ADJUSTMENT, operatorUserId, changeAmount, balance, reason.trim())
                        .thenReturn(new CreditDtos.CreditBalanceResponse(userId, balance)))
                .as(transactionalOperator::transactional);
    }

    /**
     * 查询当前用户的积分消耗概览。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param generationType String 图片或视频任务类型，可为空
     * @param trendUnit String 按日或按月聚合单位
     * @return Mono<CreditOverviewResponse> 积分消耗概览
     */
    public Mono<CreditDtos.CreditOverviewResponse> getCreditOverview(LocalDate startDate, LocalDate endDate, String generationType, String trendUnit) {
        return currentUserProvider.currentUserId().flatMap(userId -> channelModelConfigService.getPlatformModelConfigs()
                .map(CreditService::displayNameIndex)
                .zipWith(queryCreditOverview(userId, startDate, endDate, generationType, trendUnit), CreditService::applyDisplayNames));
    }

    /**
     * 查询管理员可见的积分消耗概览。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param generationType String 图片或视频任务类型，可为空
     * @param trendUnit String 按日或按月聚合单位
     * @return Mono<CreditOverviewResponse> 积分消耗概览
     */
    public Mono<CreditDtos.CreditOverviewResponse> getAdminCreditOverview(Long userId, LocalDate startDate, LocalDate endDate, String generationType, String trendUnit) {
        return Mono.defer(() -> queryCreditOverview(userId, startDate, endDate, generationType, trendUnit))
                .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true));
    }

    /**
     * 分页查询当前用户的积分明细（含增加与消耗）。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param direction String 变动方向：all 全部 / add 增加 / spend 消耗，可为空默认全部
     * @param source String 来源筛选：image/video/task_refund/card_redeem/admin_adjustment/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<UserCreditTransactionListResponse> 积分明细
     */
    public Mono<CreditDtos.UserCreditTransactionListResponse> listCreditTransactions(LocalDate startDate, LocalDate endDate, String direction, String source, int page, int pageSize) {
        return listCreditTransactions(startDate, endDate, direction, source, false, page, pageSize);
    }

    /**
     * 分页查询当前用户的积分明细（含增加与消耗，支持按需隐藏 Token 消耗）。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param direction String 变动方向：all/add/spend，可为空
     * @param source String 来源筛选，可为空
     * @param excludeToken boolean 是否隐藏 Token 消耗记录
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<UserCreditTransactionListResponse> 积分明细
     */
    public Mono<CreditDtos.UserCreditTransactionListResponse> listCreditTransactions(LocalDate startDate, LocalDate endDate, String direction, String source, boolean excludeToken, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > 100) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> {
            CreditRepository.UserCreditQuery query = createUserCreditQuery(userId, startDate, endDate, direction, source, null, excludeToken);
            return Mono.zip(
                            channelModelConfigService.getPlatformModelConfigs().map(CreditService::displayNameIndex),
                            creditRepository.listUserTransactions(query, page, pageSize).collectList(),
                            creditRepository.countUserTransactions(query))
                    .map(result -> {
                        List<CreditDtos.UserCreditTransactionItem> transactions = result.getT2().stream()
                                .map(item -> new CreditDtos.UserCreditTransactionItem(item.id(), item.transactionType(), item.direction(),
                                        item.generationType(),
                                        resolveModelDisplayName(result.getT1(), item.generationType(), item.model()),
                                        item.generationSource(), item.changeAmount(), item.reason(), item.balanceAfter(), item.invitedUserId(), item.createdAt(),
                                        item.inputTokens(), item.outputTokens(), item.cachedTokens(), item.cacheWriteTokens(), item.tokenEstimated()))
                                .toList();
                        return new CreditDtos.UserCreditTransactionListResponse(transactions, result.getT3());
                    });
        });
    }

    /**
     * 分页查询当前用户的图片与视频生成任务记录。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param taskType String 任务类型筛选：image/video，可为空表示全部
     * @param keyword String 提示词或模型搜索词，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<TaskRecordListResponse> 任务记录
     */
    public Mono<CreditDtos.TaskRecordListResponse> listTaskRecords(LocalDate startDate, LocalDate endDate, String taskType, String keyword, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > 100) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        if (!isValidTaskRecordType(taskType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationTypeFilterMustBeImageOrVideo")));
        }
        String normalizedKeyword = normalizeTaskRecordKeyword(keyword);
        return currentUserProvider.currentUserId().flatMap(userId -> {
            CreditRepository.TaskRecordQuery query = createTaskRecordQuery(userId, startDate, endDate, taskType, normalizedKeyword);
            return Mono.zip(
                            channelModelConfigService.getPlatformModelConfigs().map(CreditService::displayNameIndex),
                            creditRepository.listTaskRecords(query, page, pageSize).collectList(),
                            creditRepository.countTaskRecords(query))
                    .flatMap(result -> Mono.zip(
                                    signResultUrls(result.getT2(), CreditDtos.TaskRecordItem::resultUrls),
                                    signThumbnailUrls(result.getT2(), CreditDtos.TaskRecordItem::taskType,
                                            CreditDtos.TaskRecordItem::resultUrls, CreditDtos.TaskRecordItem::storageKeys))
                            .map(signed -> {
                                List<CreditDtos.TaskRecordItem> items = new ArrayList<>(result.getT2().size());
                                for (int index = 0; index < result.getT2().size(); index++) {
                                    CreditDtos.TaskRecordItem item = result.getT2().get(index);
                                    items.add(new CreditDtos.TaskRecordItem(item.taskId(), item.taskType(),
                                            resolveModelDisplayName(result.getT1(), item.taskType(), item.model()), item.status(), item.prompt(),
                                            item.resolution(), item.size(), item.seconds(), item.consumedCredits(),
                                            signedResultUrls(item.resultUrls(), signed.getT1()),
                                            item.storageKeys(),
                                            signed.getT2().get(index),
                                            item.errorMessage(), item.createdAt(), item.completedAt()));
                                }
                                return new CreditDtos.TaskRecordListResponse(items, result.getT3());
                            }));
        });
    }

    /**
     * 分页查询管理员可见的全站图片与视频生成任务记录。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param taskType String 任务类型筛选：image/video，可为空表示全部
     * @param keyword String 提示词或模型搜索词，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<AdminTaskRecordListResponse> 管理员任务记录
     */
    public Mono<CreditDtos.AdminTaskRecordListResponse> listAdminTaskRecords(LocalDate startDate, LocalDate endDate, String taskType, String keyword, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > 100) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        if (!isValidTaskRecordType(taskType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationTypeFilterMustBeImageOrVideo")));
        }
        String normalizedKeyword = normalizeTaskRecordKeyword(keyword);
        return Mono.defer(() -> {
            CreditRepository.TaskRecordQuery query = createTaskRecordQuery(null, startDate, endDate, taskType, normalizedKeyword);
            return Mono.zip(
                            channelModelConfigService.getPlatformModelConfigs().map(CreditService::displayNameIndex),
                            creditRepository.listAdminTaskRecords(query, page, pageSize).collectList(),
                            creditRepository.countTaskRecords(query))
                    .flatMap(result -> Mono.zip(
                                    signResultUrls(result.getT2(), CreditService::allAdminTaskMediaUrls),
                                    signThumbnailUrls(result.getT2(), CreditDtos.AdminTaskRecordItem::taskType,
                                            CreditDtos.AdminTaskRecordItem::resultUrls, CreditDtos.AdminTaskRecordItem::storageKeys))
                            .map(signed -> {
                                List<CreditDtos.AdminTaskRecordItem> items = new ArrayList<>(result.getT2().size());
                                for (int index = 0; index < result.getT2().size(); index++) {
                                    CreditDtos.AdminTaskRecordItem item = result.getT2().get(index);
                                    items.add(new CreditDtos.AdminTaskRecordItem(item.taskId(), item.taskType(),
                                            resolveModelDisplayName(result.getT1(), item.taskType(), item.model()), item.status(), item.prompt(),
                                            item.resolution(), item.size(), item.seconds(), item.consumedCredits(),
                                            signedResultUrls(item.resultUrls(), signed.getT1()),
                                            item.storageKeys(),
                                            signed.getT2().get(index),
                                            item.errorMessage(), item.createdAt(), item.completedAt(), item.userId(), item.username(), item.nickname(), item.email(),
                                            item.channelName(),
                                            signedResultUrls(item.referenceImageUrls(), signed.getT1()),
                                            signedResultUrls(item.referenceVideoUrls(), signed.getT1()),
                                            signedResultUrls(item.referenceAudioUrls(), signed.getT1()),
                                            item.generationSource()));
                                }
                                return new CreditDtos.AdminTaskRecordListResponse(items, result.getT3());
                            }));
        }).contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true));
    }

    /**
     * 按任务类型签发列表缩略图地址。
     * <p>
     * 图片取对象存储读取时缩放的小图，视频取保存时截取的封面；取不到时对应位置返回空串，
     * 前端会退回原图或视频首帧，不影响任务记录本身的展示。
     *
     * @param records 当前页任务记录
     * @param taskType 读取任务类型
     * @param resultUrls 读取结果地址
     * @param storageKeys 读取结果存储键
     * @param <T> 任务记录类型
     * @return 与记录顺序一致、与结果地址按下标对齐的缩略图地址
     */
    private <T> Mono<List<List<String>>> signThumbnailUrls(List<T> records, Function<T, String> taskType,
                                                           Function<T, List<String>> resultUrls, Function<T, List<String>> storageKeys) {
        List<String> imageUrls = new ArrayList<>();
        List<String> videoKeys = new ArrayList<>();
        for (T record : records) {
            List<String> urls = resultUrls.apply(record);
            if (urls == null || urls.isEmpty()) {
                continue;
            }
            if (isVideoTaskType(taskType.apply(record))) {
                List<String> keys = storageKeys.apply(record);
                videoKeys.add(keys == null || keys.isEmpty() ? "" : keys.getFirst());
            } else if (!isAudioTaskType(taskType.apply(record))) {
                imageUrls.addAll(urls);
            }
        }
        return Mono.zip(
                        mediaAccessService.signUrls(imageUrls, MediaAccessService.Purpose.LIST_THUMBNAIL),
                        persistenceService.videoCoverUrls(videoKeys))
                .map(signed -> {
                    List<List<String>> thumbnails = new ArrayList<>(records.size());
                    for (T record : records) {
                        List<String> urls = resultUrls.apply(record);
                        if (urls == null || urls.isEmpty()) {
                            thumbnails.add(List.of());
                            continue;
                        }
                        if (isVideoTaskType(taskType.apply(record))) {
                            List<String> keys = storageKeys.apply(record);
                            String cover = signed.getT2().getOrDefault(keys == null || keys.isEmpty() ? "" : keys.getFirst(), "");
                            List<String> covers = new ArrayList<>(urls.size());
                            for (int index = 0; index < urls.size(); index++) {
                                covers.add(index == 0 ? cover : "");
                            }
                            thumbnails.add(covers);
                            continue;
                        }
                        if (isAudioTaskType(taskType.apply(record))) {
                            thumbnails.add(urls.stream().map(url -> "").toList());
                            continue;
                        }
                        thumbnails.add(urls.stream().map(url -> signed.getT1().getOrDefault(url, "")).toList());
                    }
                    return thumbnails;
                });
    }

    /**
     * 判断任务类型是否为视频生成。
     *
     * @param taskType String 任务类型
     * @return boolean 是否为视频任务
     */
    private static boolean isVideoTaskType(String taskType) {
        return "video".equals(taskType);
    }

    /**
     * 判断任务类型是否为音频生成。
     *
     * @param taskType String 任务类型
     * @return boolean 是否为音频任务
     */
    private static boolean isAudioTaskType(String taskType) {
        return "audio".equals(taskType);
    }

    /**
     * 按当前对象存储配置重新签名任务结果地址。
     * <p>
     * 结果 JSON 保存的是生成当时的临时地址，私有桶下过期后不能再直接返回给浏览器。
     *
     * @param records 当前页任务记录
     * @param resultUrls 从记录中读取结果地址
     * @param <T> 任务记录类型
     * @return 原地址到新签名地址的映射，没有结果地址时为空映射
     */
    private <T> Mono<Map<String, String>> signResultUrls(List<T> records, Function<T, List<String>> resultUrls) {
        List<String> urls = records.stream()
                .map(resultUrls)
                .filter(Objects::nonNull)
                .flatMap(List::stream)
                .filter(url -> url != null && !url.isBlank())
                .distinct()
                .toList();
        if (urls.isEmpty()) {
            return Mono.just(Map.of());
        }
        return mediaAccessService.signUrls(urls, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 用重新签名后的地址替换任务结果地址，非本系统地址保持原值。
     *
     * @param urls 原始结果地址
     * @param replacements 原地址到新签名地址的映射
     * @return 可继续查看的结果地址
     */
    private static List<String> signedResultUrls(List<String> urls, Map<String, String> replacements) {
        if (urls == null || urls.isEmpty() || replacements.isEmpty()) {
            return urls == null ? List.of() : urls;
        }
        return urls.stream().map(url -> replacements.getOrDefault(url, url)).toList();
    }

    /**
     * 汇总管理员任务记录中的生成结果与参考素材地址，用于一次性批量重新签名。
     *
     * @param item AdminTaskRecordItem 管理员任务记录项
     * @return List<String> 需要签名的媒体地址集合
     */
    private static List<String> allAdminTaskMediaUrls(CreditDtos.AdminTaskRecordItem item) {
        List<String> urls = new ArrayList<>();
        if (item.resultUrls() != null) urls.addAll(item.resultUrls());
        if (item.referenceImageUrls() != null) urls.addAll(item.referenceImageUrls());
        if (item.referenceVideoUrls() != null) urls.addAll(item.referenceVideoUrls());
        if (item.referenceAudioUrls() != null) urls.addAll(item.referenceAudioUrls());
        return urls;
    }

    /**
     * 校验任务记录的类型筛选。
     *
     * @param taskType String 任务类型筛选
     * @return boolean 类型为空或属于支持的图片、视频、音频筛选
     */
    private boolean isValidTaskRecordType(String taskType) {
        return taskType == null || List.of("image", "video", "audio").contains(taskType);
    }

    /**
     * 规范化任务记录关键词。
     *
     * @param keyword String 提示词或模型搜索词
     * @return String 去除首尾空格的关键词，空白输入返回 null
     */
    private String normalizeTaskRecordKeyword(String keyword) {
        return keyword == null || keyword.isBlank() ? null : keyword.trim();
    }

    /**
     * 构建生成任务记录查询条件。
     *
     * @param userId Long 用户ID
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param taskType String 任务类型
     * @param keyword String 搜索词
     * @return TaskRecordQuery 查询条件
     */
    private CreditRepository.TaskRecordQuery createTaskRecordQuery(Long userId, LocalDate startDate, LocalDate endDate, String taskType, String keyword) {
        if (startDate == null || endDate == null || startDate.isAfter(endDate)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreditDateFilter"));
        }
        return new CreditRepository.TaskRecordQuery(userId,
                startDate.atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime(),
                endDate.plusDays(1).atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime(),
                taskType, keyword);
    }

    /**
     * 分页查询管理员可见的积分明细（含增加与消耗）。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param direction String 变动方向：all 全部 / add 增加 / spend 消耗，可为空默认全部
     * @param source String 来源筛选：image/video/task_refund/card_redeem/admin_adjustment/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase，可为空
     * @param keyword String 用户名、昵称或邮箱搜索词，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<AdminCreditTransactionListResponse> 积分明细
     */
    public Mono<CreditDtos.AdminCreditTransactionListResponse> listAdminCreditTransactions(Long userId, LocalDate startDate, LocalDate endDate, String direction, String source, String keyword, int page, int pageSize) {
        return listAdminCreditTransactions(userId, startDate, endDate, direction, source, keyword, false, page, pageSize);
    }

    /**
     * 分页查询管理员可见的积分明细（支持按需隐藏 Token 消耗）。
     */
    public Mono<CreditDtos.AdminCreditTransactionListResponse> listAdminCreditTransactions(Long userId, LocalDate startDate, LocalDate endDate, String direction, String source, String keyword, boolean excludeToken, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > 100) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        return Mono.defer(() -> {
            CreditRepository.UserCreditQuery query = createUserCreditQuery(userId, startDate, endDate, direction, source, keyword, excludeToken);
            return Mono.zip(
                            creditRepository.listAdminCreditTransactions(query, page, pageSize).collectList(),
                            creditRepository.countAdminTransactions(query))
                    .map(result -> new CreditDtos.AdminCreditTransactionListResponse(result.getT1(), result.getT2()));
        }).contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true));
    }

    /**
     * 查询指定范围内的积分消耗概览。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param generationType String 图片或视频任务类型，可为空
     * @param trendUnit String 按日或按月聚合单位
     * @return Mono<CreditOverviewResponse> 积分消耗概览
     */
    private Mono<CreditDtos.CreditOverviewResponse> queryCreditOverview(Long userId, LocalDate startDate, LocalDate endDate, String generationType, String trendUnit) {
        CreditRepository.CreditConsumptionQuery query = createConsumptionQuery(userId, startDate, endDate, generationType);
        validateTrendUnit(trendUnit);
        return Mono.zip(
                        creditRepository.listGenerationTypeDistribution(query).collectList(),
                        creditRepository.listModelDistribution(query).collectList(),
                        creditRepository.listTrend(query, trendUnit).collectList())
                .map(result -> new CreditDtos.CreditOverviewResponse(
                        result.getT1(),
                        result.getT2(),
                        completeTrend(query.startDate(), query.endDate(), trendUnit, result.getT3())));
    }

    /**
     * 构建并校验积分消耗查询条件。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param generationType String 图片或视频任务类型，可为空
     * @return CreditConsumptionQuery 已校验的查询条件
     */
    private CreditRepository.CreditConsumptionQuery createConsumptionQuery(Long userId, LocalDate startDate, LocalDate endDate, String generationType) {
        if (startDate == null || endDate == null || startDate.isAfter(endDate)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreditDateFilter"));
        }
        if (generationType != null && !List.of("image", "video", "audio", "text").contains(generationType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationTypeFilterMustBeImageOrVideo"));
        }
        OffsetDateTime startAt = startDate.atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime();
        OffsetDateTime endAt = endDate.plusDays(1).atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime();
        return new CreditRepository.CreditConsumptionQuery(userId, startDate, endDate, startAt, endAt, generationType);
    }

    /**
     * 构建并校验用户统一积分明细查询条件。
     *
     * @param userId Long 用户ID
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param direction String 变动方向：all/add/spend
     * @param source String 来源筛选：image/video/task_refund/card_redeem/admin_adjustment/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase
     * @param keyword String 用户名、昵称或邮箱搜索词，可为空
     * @return UserCreditQuery 已校验的查询条件
     */
    private CreditRepository.UserCreditQuery createUserCreditQuery(Long userId, LocalDate startDate, LocalDate endDate, String direction, String source, String keyword, boolean excludeToken) {
        if (startDate == null || endDate == null || startDate.isAfter(endDate)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreditDateFilter"));
        }
        if (direction != null && !List.of("all", "add", "spend").contains(direction)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditDirectionMustBeAllAddOrSpend"));
        }
        if (source != null && !List.of("image", "video", "audio", "text", TRANSACTION_TOKEN_CHARGE, "task_refund", TRANSACTION_TASK_TOKEN_REFUND, TRANSACTION_TASK_TOKEN_CHARGE, "card_redeem", "admin_adjustment", "initial_grant", "invitation_reward", TRANSACTION_DAILY_CHECK_IN, TRANSACTION_CREDIT_EXPIRED, "storage_purchase", "storage_adjustment", "storage_charge", "credit_purchase", "first_purchase_bonus").contains(source)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreditSourceFilter"));
        }
        OffsetDateTime startAt = startDate.atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime();
        OffsetDateTime endAt = endDate.plusDays(1).atStartOfDay(CREDIT_TIME_ZONE).toOffsetDateTime();
        String normalizedKeyword = keyword == null || keyword.isBlank() ? null : keyword.trim();
        return new CreditRepository.UserCreditQuery(userId, startDate, endDate, startAt, endAt, direction, source, normalizedKeyword, excludeToken);
    }

    /**
     * 校验趋势聚合单位。
     *
     * @param trendUnit String 按日或按月聚合单位
     * @return void 无返回值
     */
    private void validateTrendUnit(String trendUnit) {
        if (!TREND_UNIT_DAY.equals(trendUnit) && !TREND_UNIT_MONTH.equals(trendUnit)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.trendUnitMustBeDayOrMonth"));
        }
    }

    /**
     * 为没有消耗记录的日或月补零。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param trendUnit String 按日或按月聚合单位
     * @param trendItems List<CreditTrendItem> 已产生消耗的趋势项
     * @return List<CreditTrendItem> 完整连续趋势项
     */
    private List<CreditDtos.CreditTrendItem> completeTrend(LocalDate startDate,
                                                            LocalDate endDate,
                                                            String trendUnit,
                                                            List<CreditDtos.CreditTrendItem> trendItems) {
        Map<String, BigDecimal> consumedCreditsByPeriod = new HashMap<>();
        trendItems.forEach(item -> consumedCreditsByPeriod.put(item.period(), item.consumedCredits()));
        LocalDate currentDate = TREND_UNIT_DAY.equals(trendUnit) ? startDate : startDate.withDayOfMonth(1);
        LocalDate lastDate = TREND_UNIT_DAY.equals(trendUnit) ? endDate : endDate.withDayOfMonth(1);
        DateTimeFormatter formatter = TREND_UNIT_DAY.equals(trendUnit) ? DateTimeFormatter.ISO_LOCAL_DATE : DateTimeFormatter.ofPattern("yyyy-MM");
        java.util.ArrayList < CreditDtos.CreditTrendItem> completedTrend = new java.util.ArrayList<>();
        while (!currentDate.isAfter(lastDate)) {
            String period = currentDate.format(formatter);
            completedTrend.add(new CreditDtos.CreditTrendItem(period, consumedCreditsByPeriod.getOrDefault(period, BigDecimal.ZERO)));
            currentDate = TREND_UNIT_DAY.equals(trendUnit) ? currentDate.plusDays(1) : currentDate.plusMonths(1);
        }
        return completedTrend;
    }

    /**
     * 构建模型展示名称索引。
     * <p>
     * 管理员可为模型配置与真实模型名不同的展示名称，用户侧积分记录应展示用户勾选时看到的名称。
     *
     * @param modelConfigs List<PersistenceDtos.ModelConfig> 全站模型配置
     * @return Map<String, String> 展示名称索引，键为“模型类型|真实模型名”及“真实模型名”
     */
    private static Map<String, String> displayNameIndex(List<PersistenceDtos.ModelConfig> modelConfigs) {
        Map<String, String> displayNames = new HashMap<>();
        for (PersistenceDtos.ModelConfig config : modelConfigs) {
            String displayName = config.displayName();
            if (displayName == null || displayName.isBlank() || displayName.equals(config.modelName())) {
                continue;
            }
            String normalizedDisplayName = displayName.trim();
            displayNames.putIfAbsent(config.modelType() + "|" + config.modelName(), normalizedDisplayName);
            displayNames.putIfAbsent(config.modelName(), normalizedDisplayName);
        }
        return displayNames;
    }

    /**
     * 解析用户可见的模型展示名称。
     *
     * @param displayNames Map<String, String> 展示名称索引
     * @param modelType String 任务类型，可为空
     * @param model String 真实模型名
     * @return String 展示名称，未配置时回退真实模型名
     */
    private static String resolveModelDisplayName(Map<String, String> displayNames, String modelType, String model) {
        String typedDisplayName = modelType == null ? null : displayNames.get(modelType + "|" + model);
        return typedDisplayName != null ? typedDisplayName : displayNames.getOrDefault(model, model);
    }

    /**
     * 将积分消耗概览中的模型分布名称替换为用户可见的展示名称。
     *
     * @param displayNames Map<String, String> 展示名称索引
     * @param overview CreditOverviewResponse 原始积分消耗概览
     * @return CreditOverviewResponse 模型分布已使用展示名称的概览
     */
    private static CreditDtos.CreditOverviewResponse applyDisplayNames(Map<String, String> displayNames, CreditDtos.CreditOverviewResponse overview) {
        List<CreditDtos.CreditDistributionItem> modelDistribution = overview.modelDistribution().stream()
                .map(item -> new CreditDtos.CreditDistributionItem(resolveModelDisplayName(displayNames, null, item.name()), item.consumedCredits()))
                .toList();
        return new CreditDtos.CreditOverviewResponse(overview.generationTypeDistribution(), modelDistribution, overview.trend());
    }

    /**
     * 构建任务积分流水原因。
     *
     * @param taskType String 任务类型
     * @param action String 积分动作
     * @return String 流水原因
     */
    private String taskReason(String taskType, String action) {
        String name = "audio".equals(taskType) ? "音频" : ("video".equals(taskType) ? "视频" : "图片");
        return name + "生成任务" + action;
    }

    /**
     * 构建可追溯的同步业务积分流水原因。
     *
     * @param operationName String 业务名称
     * @param action String 扣费或退款
     * @param operationId String 稳定操作标识
     * @return String 流水原因
     */
    private String operationReason(String operationName, String action, String operationId) {
        String normalizedName = operationName == null ? "业务操作" : operationName.trim();
        String normalizedId = operationId == null ? "" : operationId.trim();
        if (normalizedName.isEmpty() || normalizedId.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditOperationIDIsRequired"));
        }
        return normalizedName + action + "（操作ID：" + normalizedId + "）";
    }
}
