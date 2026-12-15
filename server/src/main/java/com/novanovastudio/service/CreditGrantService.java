package com.novanovastudio.service;

import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.novanovastudio.common.SystemMessage;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.repository.CreditRepository;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        CreditGrantService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  会过期的积分发放批次服务（目前仅每日签到发放使用）
 * @createTime   2026-09-17 12:20:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreditGrantService {

    /** 发放与过期判定统一使用上海时区 */
    private static final ZoneId CREDIT_TIME_ZONE = ZoneId.of("Asia/Shanghai");

    /** 单次兜底清理处理的用户数上限 */
    private static final int EXPIRE_USER_LIMIT = 500;

    /** 积分仓储 */
    private final CreditRepository creditRepository;

    /** 响应式事务操作器 */
    private final TransactionalOperator transactionalOperator;

    /**
     * 发放会过期的积分并累加账户余额。
     * <p>
     * 必须在事务内调用，批次写入与余额更新需要同时生效。
     *
     * @param userId Long 用户ID
     * @param sourceType String 发放来源流水类型
     * @param sourceRef String 来源业务ID，可为null
     * @param credits int 发放积分
     * @param expiresAt OffsetDateTime 过期时间
     * @return Mono<BigDecimal> 发放后的积分余额
     */
    public Mono<BigDecimal> grantExpiringCredits(Long userId, String sourceType, String sourceRef, BigDecimal credits, OffsetDateTime expiresAt) {
        return creditRepository.createExpiringGrant(userId, sourceType, sourceRef, credits, expiresAt)
                .then(creditRepository.changeBalance(userId, credits))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.creditAccountNotFoundCannotGrantCredits"))));
    }

    /**
     * 查询账户当前可用且未冻结的余额（已扣除到期但尚未清理的过期批次额度）。
     *
     * @param userId Long 用户ID
     * @return Mono<BigDecimal> 当前可用余额，账户不存在或已冻结时为空
     */
    public Mono<BigDecimal> getAvailableBalance(Long userId) {
        OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
        return Mono.zip(
                        creditRepository.getWritableCreditBalance(userId),
                        creditRepository.sumExpiredUnsettledGrants(userId, now).defaultIfEmpty(BigDecimal.ZERO))
                .map(tuple -> {
                    BigDecimal effective = tuple.getT1().subtract(tuple.getT2());
                    return effective.compareTo(BigDecimal.ZERO) > 0 ? effective : BigDecimal.ZERO;
                });
    }

    /**
     * 按请求金额扣减积分，若余额不足则最多扣至 0（不扣成负数）。
     * <p>
     * 必须在事务内调用。先清理过期批次，再按实有余额上限扣减有效批次与账户余额。
     *
     * @param userId Long 用户ID
     * @param requestedCredits BigDecimal 理论应扣积分
     * @return Mono<ConsumeResult> 实际扣减积分与扣费后余额，账户不存在或已冻结时为空
     */
    public Mono<ConsumeResult> consumeUpToBalance(Long userId, BigDecimal requestedCredits) {
        BigDecimal normalizedRequest = CreditAmounts.of(requestedCredits);
        if (normalizedRequest.compareTo(BigDecimal.ZERO) <= 0) {
            return creditRepository.getWritableCreditBalance(userId)
                    .map(balance -> new ConsumeResult(BigDecimal.ZERO, balance));
        }
        OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
        return creditRepository.lockWallet(userId).filter(Boolean::booleanValue)
                .flatMap(locked -> creditRepository.listActiveGrantsForUpdate(userId).collectList()
                        .flatMap(grants -> clearExpiredGrants(userId, grants, now)
                                .then(creditRepository.getWritableCreditBalance(userId))
                                .flatMap(balance -> {
                                    BigDecimal actual = normalizedRequest.min(balance.max(BigDecimal.ZERO));
                                    if (CreditAmounts.of(actual).compareTo(BigDecimal.ZERO) <= 0) {
                                        return Mono.just(new ConsumeResult(BigDecimal.ZERO, balance));
                                    }
                                    List<CreditRepository.ExpiringGrant> validGrants = grants.stream()
                                            .filter(grant -> grant.expiresAt().isAfter(now))
                                            .toList();
                                    return consumeValidGrants(validGrants, actual)
                                            .then(creditRepository.changeBalance(userId, actual.negate()))
                                            .map(after -> new ConsumeResult(actual, after));
                                })));
    }

    /**
     * 扣除积分。
     * <p>
     * 先在同一个事务内作废该用户已过期的批次，再按到期时间优先消耗未过期的批次剩余额度，最后扣减账户余额；
     * 余额不足时返回空信号，由调用方给出各自的业务提示。必须在事务内调用。
     *
     * @param userId Long 用户ID
     * @param credits int 扣减积分
     * @return Mono<BigDecimal> 扣减后的积分余额，余额不足或账户不存在时为空
     */
    public Mono<BigDecimal> consumeCredits(Long userId, BigDecimal credits) {
        if (CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) <= 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditDeductionMustBePositive")));
        }
        OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
        return creditRepository.lockWallet(userId).filter(Boolean::booleanValue)
                .flatMap(locked -> creditRepository.listActiveGrantsForUpdate(userId).collectList()
                .flatMap(grants -> settleGrants(userId, grants, credits, now))
                .then(creditRepository.changeBalance(userId, credits.negate())));
    }

    /**
     * 扣除积分（允许扣成负余额，用于图片/视频按 Token 结算补扣欠费）。
     *
     * @param userId Long 用户ID
     * @param credits BigDecimal 需扣减积分
     * @return Mono<BigDecimal> 扣减后余额
     */
    public Mono<BigDecimal> consumeCreditsAllowNegative(Long userId, BigDecimal credits) {
        BigDecimal normalized = CreditAmounts.of(credits);
        if (normalized.compareTo(BigDecimal.ZERO) <= 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.creditDeductionMustBePositive")));
        }
        OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
        return creditRepository.lockWallet(userId).filter(Boolean::booleanValue)
                .flatMap(locked -> creditRepository.getWritableCreditBalance(userId)
                        .flatMap(balance -> {
                            BigDecimal grantDeduct = normalized.min(balance.max(BigDecimal.ZERO));
                            return creditRepository.listActiveGrantsForUpdate(userId).collectList()
                                    .flatMap(grants -> settleGrants(userId, grants, grantDeduct, now))
                                    .then(creditRepository.changeBalanceAllowNegative(userId, normalized.negate()));
                        }));
    }

    /**
     * 清理指定用户已过期的批次并写入积分过期流水。
     *
     * @param userId Long 用户ID
     * @return Mono<BigDecimal> 本次作废的积分总额，无过期批次时为0
     */
    public Mono<BigDecimal> expireExpiredGrants(Long userId) {
        return Mono.defer(() -> {
            OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
            return creditRepository.lockWallet(userId).filter(Boolean::booleanValue)
                    .flatMap(locked -> creditRepository.listActiveGrantsForUpdate(userId).collectList()
                            .flatMap(grants -> clearExpiredGrants(userId, grants, now))).defaultIfEmpty(BigDecimal.ZERO);
        }).as(transactionalOperator::transactional);
    }

    /**
     * 兜底清理所有存在过期批次的用户，供定时任务调用。
     * <p>
     * 单个用户处理失败只记录日志并继续，不影响其余用户。
     *
     * @return Mono<Long> 本次成功处理的用户数
     */
    public Mono<Long> expireAllExpiredGrants() {
        OffsetDateTime now = OffsetDateTime.now(CREDIT_TIME_ZONE);
        return creditRepository.listExpiredGrantUserIds(now, EXPIRE_USER_LIMIT)
                .concatMap(userId -> expireExpiredGrants(userId)
                        .onErrorResume(error -> {
                            log.error("清理用户过期积分失败: userId={}", userId, error);
                            return Mono.just(BigDecimal.ZERO);
                        }))
                .filter(credits -> CreditAmounts.of(credits).compareTo(CreditAmounts.of(0)) > 0)
                .count();
    }

    /**
     * 在已持有批次行锁的前提下完成过期清零与按到期顺序扣减。
     *
     * @param userId Long 用户ID
     * @param grants List<ExpiringGrant> 未耗尽的批次，按到期时间升序
     * @param credits int 本次需要从批次中扣减的积分
     * @param now OffsetDateTime 判定时刻
     * @return Mono<Void> 操作完成信号
     */
    private Mono<Void> settleGrants(Long userId, List<CreditRepository.ExpiringGrant> grants, BigDecimal credits, OffsetDateTime now) {
        List<CreditRepository.ExpiringGrant> expiredGrants = grants.stream()
                .filter(grant -> !grant.expiresAt().isAfter(now))
                .toList();
        List<GrantDeduction> deductions = new ArrayList<>();
        BigDecimal remainingCredits = credits;
        for (CreditRepository.ExpiringGrant grant : grants) {
            if (CreditAmounts.of(remainingCredits).compareTo(CreditAmounts.of(0)) <= 0) {
                break;
            }
            if (!grant.expiresAt().isAfter(now)) {
                continue;
            }
            BigDecimal deductAmount = grant.remainingAmount().min(remainingCredits);
            deductions.add(new GrantDeduction(grant.id(), deductAmount));
            remainingCredits = remainingCredits.subtract(deductAmount);
        }
        return Flux.fromIterable(expiredGrants)
                .concatMap(grant -> creditRepository.clearGrant(grant.id()))
                .then(Flux.fromIterable(deductions)
                        .concatMap(deduction -> creditRepository.consumeGrant(deduction.grantId(), deduction.amount()))
                        .then())
                .then(writeExpiredTransaction(userId, expiredGrants));
    }

    /**
     * 清零指定用户的过期批次。
     *
     * @param userId Long 用户ID
     * @param grants List<ExpiringGrant> 该用户未耗尽的全部批次
     * @param now OffsetDateTime 判定时刻
     * @return Mono<BigDecimal> 本次作废的积分总额
     */
    private Mono<BigDecimal> clearExpiredGrants(Long userId, List<CreditRepository.ExpiringGrant> grants, OffsetDateTime now) {
        List<CreditRepository.ExpiringGrant> expiredGrants = grants.stream()
                .filter(grant -> !grant.expiresAt().isAfter(now))
                .toList();
        if (expiredGrants.isEmpty()) {
            return Mono.just(BigDecimal.ZERO);
        }
        return Flux.fromIterable(expiredGrants)
                .concatMap(grant -> creditRepository.clearGrant(grant.id()))
                .then(writeExpiredTransaction(userId, expiredGrants))
                .thenReturn(expiredGrants.stream().map(CreditRepository.ExpiringGrant::remainingAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    /**
     * 扣减账户余额并写入一条积分过期流水。
     *
     * @param userId Long 用户ID
     * @param expiredGrants List<ExpiringGrant> 本次清零的过期批次
     * @return Mono<Void> 操作完成信号
     */
    private Mono<Void> writeExpiredTransaction(Long userId, List<CreditRepository.ExpiringGrant> expiredGrants) {
        if (expiredGrants.isEmpty()) {
            return Mono.empty();
        }
        BigDecimal expiredCredits = expiredGrants.stream().map(CreditRepository.ExpiringGrant::remainingAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return creditRepository.changeBalance(userId, expiredCredits.negate())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.creditAccountErrorCannotExpireCredits"))))
                .flatMap(balance -> creditRepository.createTransaction(userId, CreditService.TRANSACTION_CREDIT_EXPIRED, null, expiredCredits.negate(), balance, "签到积分过期")
                        .then(Mono.fromRunnable(() -> log.info("积分过期作废: userId={}, expiredCredits={}, balanceAfter={}", userId, expiredCredits, balance))))
                .then();
    }

    /** 按到期顺序扣减未过期的批次额度。 */
    private Mono<Void> consumeValidGrants(List<CreditRepository.ExpiringGrant> validGrants, BigDecimal credits) {
        List<GrantDeduction> deductions = new ArrayList<>();
        BigDecimal remainingCredits = credits;
        for (CreditRepository.ExpiringGrant grant : validGrants) {
            if (CreditAmounts.of(remainingCredits).compareTo(CreditAmounts.of(0)) <= 0) {
                break;
            }
            BigDecimal deductAmount = grant.remainingAmount().min(remainingCredits);
            deductions.add(new GrantDeduction(grant.id(), deductAmount));
            remainingCredits = remainingCredits.subtract(deductAmount);
        }
        return Flux.fromIterable(deductions)
                .concatMap(deduction -> creditRepository.consumeGrant(deduction.grantId(), deduction.amount()))
                .then();
    }

    /**
     * 单次批次扣减明细。
     *
     * @param grantId Long 批次ID
     * @param amount int 本次扣减额度
     */
    private record GrantDeduction(Long grantId, BigDecimal amount) {
    }

    /**
     * 按可用余额上限扣费的结算结果。
     *
     * @param deducted BigDecimal 实际扣减积分
     * @param balanceAfter BigDecimal 扣减后余额
     */
    public record ConsumeResult(BigDecimal deducted, BigDecimal balanceAfter) {
    }
}
