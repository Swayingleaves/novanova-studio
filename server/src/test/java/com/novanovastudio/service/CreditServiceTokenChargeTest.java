package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.TeamTestSupport;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * CreditService 文本 Token 实时扣费与正余额拦截测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 10:25
 */
class CreditServiceTokenChargeTest {

    private CreditRepository creditRepository;
    private CreditGrantService creditGrantService;
    private CreditService creditService;

    @BeforeEach
    void setUp() {
        creditRepository = mock(CreditRepository.class);
        creditGrantService = mock(CreditGrantService.class);
        PersistenceService persistenceService = mock(PersistenceService.class);
        ChannelModelConfigService channelModelConfigService = mock(ChannelModelConfigService.class);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of()));
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        MediaAccessService mediaAccessService = mock(MediaAccessService.class);
        TransactionalOperator txOp = mock(TransactionalOperator.class);
        when(txOp.transactional(org.mockito.ArgumentMatchers.<Mono<Object>>any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        creditService = new CreditService(
                creditRepository,
                creditGrantService,
                persistenceService,
                channelModelConfigService,
                currentUserProvider,
                txOp,
                TeamTestSupport.taskScope(),
                mediaAccessService);
    }

    @Test
    void shouldRejectZeroOrEmptyBalanceInRequirePositiveBalance() {
        when(creditGrantService.getAvailableBalance(5L)).thenReturn(Mono.just(BigDecimal.ZERO));
        StepVerifier.create(creditService.requirePositiveBalance(5L, null, "漫剧助手"))
                .expectErrorMatches(err -> err instanceof BusinessException && CreditService.isInsufficientCreditsError(err))
                .verify();

        when(creditGrantService.getAvailableBalance(5L)).thenReturn(Mono.just(new BigDecimal("0.000001")));
        StepVerifier.create(creditService.requirePositiveBalance(5L, null, "漫剧助手"))
                .verifyComplete();
    }

    /** 已发生的费用全额入账，流水保留负余额快照。 */
    @Test
    void shouldChargeFullUsageAndRecordNegativeBalance() {
        BigDecimal billed = CreditAmounts.of("2");
        BigDecimal balance = CreditAmounts.of("-1.5");
        when(creditGrantService.consumeCreditsAllowNegative(5L, CreditAmounts.of("2")))
                .thenReturn(Mono.just(balance));
        when(creditRepository.createTokenChargeTransaction(
                eq(5L), eq("token:ref-1"), eq(billed.negate()), eq(balance),
                eq("剧本助手"), eq("script"), eq("deepseek-chat"), any(),
                eq(1200L), eq(300L), eq(100L), eq(250L), eq(false)))
                .thenReturn(Mono.just(99L));

        StepVerifier.create(creditService.chargeTokenUsage(
                        5L, null, "deepseek-chat", "script", "剧本助手", "token:ref-1",
                        new BigDecimal("2"), 1200L, 300L, 100L, 250L, false))
                .expectNextMatches(actual -> actual.compareTo(billed) == 0)
                .verifyComplete();

        verify(creditRepository).createTokenChargeTransaction(
                eq(5L), eq("token:ref-1"), eq(billed.negate()), eq(balance),
                eq("剧本助手"), eq("script"), eq("deepseek-chat"), any(),
                eq(1200L), eq(300L), eq(100L), eq(250L), eq(false));
    }

    /** 冻结或缺失钱包必须报错，不得视为免费调用。 */
    @Test
    void shouldRejectMissingWallet() {
        when(creditGrantService.consumeCreditsAllowNegative(5L, CreditAmounts.of("1")))
                .thenReturn(Mono.empty());

        StepVerifier.create(creditService.chargeTokenUsage(
                        5L, null, "deepseek-chat", "script", "剧本编剧", "token:ref-2",
                        BigDecimal.ONE, 100L, 50L, 0L, true))
                .expectError(BusinessException.class)
                .verify();

        verify(creditRepository, never()).createTokenChargeTransaction(
                anyLong(), anyString(), any(), any(), anyString(), anyString(), anyString(), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean());
    }
}
