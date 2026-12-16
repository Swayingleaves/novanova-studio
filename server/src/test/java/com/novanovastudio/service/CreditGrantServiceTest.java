package com.novanovastudio.service;

import com.novanovastudio.repository.CreditRepository;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 签到积分到期批处理测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-15 21:22
 */
class CreditGrantServiceTest {
    /** 首批失败的用户不能阻塞第 501 位用户，也不能在同一轮中重复处理。 */
    @Test
    void shouldAdvancePastFailuresAndFinishLastBatch() {
        CreditRepository repository = Mockito.mock(CreditRepository.class);
        CreditGrantService service = Mockito.spy(new CreditGrantService(repository, null));
        Mockito.when(repository.listExpiredGrantUserIds(Mockito.any(), Mockito.eq(0L), Mockito.eq(500)))
                .thenReturn(Flux.range(1, 500).map(Integer::longValue));
        Mockito.when(repository.listExpiredGrantUserIds(Mockito.any(), Mockito.eq(500L), Mockito.eq(500)))
                .thenReturn(Flux.just(501L));
        Mockito.doReturn(Mono.just(BigDecimal.ONE)).when(service).expireExpiredGrants(Mockito.anyLong());
        Mockito.doReturn(Mono.error(new IllegalStateException("模拟单个账户处理失败"))).when(service).expireExpiredGrants(1L);

        StepVerifier.create(service.expireAllExpiredGrants()).expectNext(500L).verifyComplete();
        Mockito.verify(service).expireExpiredGrants(1L);
        Mockito.verify(service).expireExpiredGrants(501L);
    }
}
