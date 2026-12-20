package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.ImagePassDtos;
import com.novanovastudio.entity.User;
import com.novanovastudio.repository.ImagePassRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 生图畅享卡商品配置、覆盖判定、每日额度扣减与退还单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
class ImagePassServiceTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-12T06:00:00Z"); // 北京时间 2026-12-12 14:00
    private static final LocalDate TODAY_CN = LocalDate.of(2026, 12, 12);

    private ImagePassRepository passRepository;
    private UserRepository userRepository;
    private CurrentUserProvider currentUserProvider;
    private TransactionalOperator transactionalOperator;
    private ImagePassService service;

    @BeforeEach
    void setUp() {
        passRepository = mock(ImagePassRepository.class);
        userRepository = mock(UserRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        transactionalOperator = mock(TransactionalOperator.class);
        when(transactionalOperator.transactional(org.mockito.ArgumentMatchers.<Mono<Object>>any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(10L));
        Clock clock = Clock.fixed(FIXED_INSTANT, ImagePassService.BUSINESS_ZONE);
        service = new ImagePassService(passRepository, userRepository, currentUserProvider, transactionalOperator, clock);
    }

    @Test
    void shouldMatchModelAndResolutionScopeIncludingAutoAs2K() {
        OffsetDateTime future = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8)).plusDays(10);
        OffsetDateTime past = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8)).minusMinutes(1);
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));

        ImagePassRepository.UserImagePass limitedPass = new ImagePassRepository.UserImagePass(
                1L, 10L, 2L, "月卡", 99,
                List.of("ch-1::gpt-image-1", "ch-1::flux-pro"), "2K",
                "active", now.minusDays(1), future, "purchase", "ord-1", null, null, now.minusDays(1));

        assertTrue(ImagePassService.coversRequest(limitedPass, "ch-1::gpt-image-1", "1K", now));
        assertTrue(ImagePassService.coversRequest(limitedPass, "ch-1::gpt-image-1", "2K", now));
        assertTrue(ImagePassService.coversRequest(limitedPass, "ch-1::gpt-image-1", "AUTO", now));
        assertFalse(ImagePassService.coversRequest(limitedPass, "ch-1::gpt-image-1", "4K", now));
        assertFalse(ImagePassService.coversRequest(limitedPass, "ch-2::other", "2K", now));

        ImagePassRepository.UserImagePass expiredPass = new ImagePassRepository.UserImagePass(
                2L, 10L, 2L, "过期卡", 99, List.of(), null,
                "active", now.minusDays(31), past, "purchase", "ord-0", null, null, now.minusDays(31));
        assertFalse(ImagePassService.coversRequest(expiredPass, "ch-1::gpt-image-1", "2K", now));
    }

    @Test
    void shouldConsumeDailyQuotaAtomicallyAndFallbackWhenExhaustedOrInTeamSpace() {
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));
        ImagePassRepository.UserImagePass pass = new ImagePassRepository.UserImagePass(
                5L, 10L, 2L, "生图畅享月卡", 99, List.of(), "2K",
                "active", now.minusDays(1), now.plusDays(29), "purchase", "ord-1", null, null, now.minusDays(1));

        when(passRepository.markExpiredActivePasses(eq(10L), any())).thenReturn(Mono.empty());
        when(passRepository.findActivePassForUpdate(10L)).thenReturn(Mono.just(pass));
        when(passRepository.upsertAndConsumeDailyUsage(5L, 10L, TODAY_CN, 1, 99)).thenReturn(Mono.just(12));
        when(passRepository.insertTaskConsumption("task-1", 5L, 10L, TODAY_CN, 1)).thenReturn(Mono.empty());

        StepVerifier.create(service.tryConsumeForImageTask(10L, "task-1", "ch-1::flux", "2K", 1)
                        .contextWrite(TeamScope.PLATFORM::apply))
                .expectNext(true)
                .verifyComplete();

        // 达到每日上限（upsert 返回 empty）时返回 false 以便回退积分扣费
        when(passRepository.upsertAndConsumeDailyUsage(5L, 10L, TODAY_CN, 1, 99)).thenReturn(Mono.empty());
        StepVerifier.create(service.tryConsumeForImageTask(10L, "task-2", "ch-1::flux", "2K", 1)
                        .contextWrite(TeamScope.PLATFORM::apply))
                .expectNext(false)
                .verifyComplete();

        // 团队空间不生效
        org.mockito.Mockito.clearInvocations(passRepository);
        StepVerifier.create(service.tryConsumeForImageTask(10L, "task-3", "ch-1::flux", "2K", 1)
                        .contextWrite(new TeamScope(88L, "member")::apply))
                .expectNext(false)
                .verifyComplete();
        verify(passRepository, never()).upsertAndConsumeDailyUsage(anyLong(), anyLong(), any(), anyInt(), anyInt());
    }

    @Test
    void shouldRefundConsumedDailyQuotaIdempotently() {
        ImagePassRepository.TaskConsumption consumption =
                new ImagePassRepository.TaskConsumption("task-1", 5L, 10L, TODAY_CN, 2, "refunded");
        when(passRepository.markTaskConsumptionRefunded("task-1"))
                .thenReturn(Mono.just(consumption))
                .thenReturn(Mono.empty());
        when(passRepository.decrementDailyUsage(5L, TODAY_CN, 2)).thenReturn(Mono.empty());

        StepVerifier.create(service.refundForImageTask("task-1")).verifyComplete();
        StepVerifier.create(service.refundForImageTask("task-1")).verifyComplete();

        verify(passRepository, org.mockito.Mockito.times(1)).decrementDailyUsage(5L, TODAY_CN, 2);
    }

    @Test
    void shouldExtendSameProductPassAndRejectDifferentProductPurchaseWhileActive() {
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));
        OffsetDateTime currentExpire = now.plusDays(12);
        ImagePassRepository.Product monthProduct = new ImagePassRepository.Product(
                2L, "生图畅享月卡", "每月畅享", new BigDecimal("99.00"), 30, 99,
                List.of(), "2K", BigDecimal.ZERO, 10, true);
        ImagePassRepository.UserImagePass existing = new ImagePassRepository.UserImagePass(
                5L, 10L, 2L, "生图畅享月卡", 99, List.of(), "2K",
                "active", now.minusDays(18), currentExpire, "purchase", "ord-1", null, null, now.minusDays(18));

        when(passRepository.findActivePass(10L)).thenReturn(Mono.just(existing));
        StepVerifier.create(service.validateUserCanPurchaseProduct(10L, 2L)).verifyComplete();
        StepVerifier.create(service.validateUserCanPurchaseProduct(10L, 3L))
                .expectError(BusinessException.class)
                .verify();

        when(passRepository.findOrderProduct("ord-2", 10L)).thenReturn(Mono.just(monthProduct));
        when(passRepository.markExpiredActivePasses(eq(10L), any())).thenReturn(Mono.empty());
        when(passRepository.findLastPassForUpdate(10L)).thenReturn(Mono.just(existing));
        when(passRepository.extendActivePass(eq(5L), eq(currentExpire.plusDays(30)), eq("ord-2"), isNull()))
                .thenReturn(Mono.just(existing));

        StepVerifier.create(service.activatePassFromOrder(10L, 2L, "ord-2"))
                .expectNext(existing)
                .verifyComplete();
        verify(passRepository).extendActivePass(5L, currentExpire.plusDays(30), "ord-2", null);
    }

    /** 原商品即使仍在售，也不得用实时商品填补缺失的订单权益。 */
    @Test
    void shouldRejectMissingOrderSnapshot() {
        when(passRepository.findOrderProduct("ord-3", 10L)).thenReturn(Mono.empty());
        StepVerifier.create(service.activatePassFromOrder(10L, 3L, "ord-3"))
                .expectError(BusinessException.class).verify();
        verify(passRepository, never()).findProduct(anyLong());
    }

    /** 已付的不同档位从排期末尾生效，保留原卡和完整购买时长。 */
    @Test
    void shouldScheduleDifferentProductAfterLastPass() {
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));
        OffsetDateTime start = now.plusDays(20);
        var existing = new ImagePassRepository.UserImagePass(5L, 10L, 2L, "月卡", 99, List.of(), "2K",
                "active", now.minusDays(10), start, "purchase", "ord-1", null, null, now);
        var product = new ImagePassRepository.Product(3L, "季卡", "", BigDecimal.TEN, 90, 120,
                List.of(), null, BigDecimal.ZERO, 20, true);
        when(passRepository.findOrderProduct("ord-2", 10L)).thenReturn(Mono.just(product));
        when(passRepository.markExpiredActivePasses(10L, now)).thenReturn(Mono.empty());
        when(passRepository.findLastPassForUpdate(10L)).thenReturn(Mono.just(existing));
        when(passRepository.insertActivePass(10L, 3L, "季卡", 120, List.of(), null,
                start, start.plusDays(90), "purchase", "ord-2", null)).thenReturn(Mono.just(existing));

        StepVerifier.create(service.activatePassFromOrder(10L, 3L, "ord-2")).expectNext(existing).verifyComplete();
        verify(passRepository, never()).revokePass(anyLong(), any(), anyString());
    }

    @Test
    void shouldRejectAdminGrantWhenUserHoldsDifferentActiveProduct() {
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));
        ImagePassRepository.Product quarterProduct = new ImagePassRepository.Product(
                3L, "生图畅享季卡", "", new BigDecimal("269.00"), 90, 120,
                List.of(), null, BigDecimal.ZERO, 20, true);
        ImagePassRepository.UserImagePass existing = new ImagePassRepository.UserImagePass(
                5L, 10L, 2L, "生图畅享月卡", 99, List.of(), "2K",
                "active", now.minusDays(5), now.plusDays(25), "purchase", "ord-1", null, null, now.minusDays(5));

        when(userRepository.findById(10L)).thenReturn(Mono.just(new User()));
        when(passRepository.findProduct(3L)).thenReturn(Mono.just(quarterProduct));
        when(passRepository.markExpiredActivePasses(eq(10L), any())).thenReturn(Mono.empty());
        when(passRepository.findLastPassForUpdate(10L)).thenReturn(Mono.just(existing));

        StepVerifier.create(service.adminGrantPass(new ImagePassDtos.AdminGrantImagePassRequest(10L, 3L, null, "客服发放")))
                .expectError(BusinessException.class)
                .verify();
        verify(passRepository, never()).insertActivePass(anyLong(), anyLong(), anyString(), anyInt(), any(), any(), any(), any(), anyString(), any(), any());
    }

    /** 随积分订单附赠的畅享卡激活时应把备注透传写入权益记录。 */
    @Test
    void shouldPassRemarkWhenActivatingPassFromOrder() {
        OffsetDateTime now = OffsetDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.ofHours(8));
        ImagePassRepository.Product giftProduct = new ImagePassRepository.Product(
                9L, "附赠畅享卡", "", new BigDecimal("59.00"), 15, 30,
                List.of(), "2K", BigDecimal.ZERO, 10, false);
        ImagePassRepository.UserImagePass created = new ImagePassRepository.UserImagePass(
                8L, 10L, 9L, "附赠畅享卡", 30, List.of(), "2K",
                "active", now, now.plusDays(15), "purchase", "ord-gift", null, "购买积分商品附赠", now);

        when(passRepository.findOrderProduct("ord-gift", 10L)).thenReturn(Mono.just(giftProduct));
        when(passRepository.markExpiredActivePasses(eq(10L), any())).thenReturn(Mono.empty());
        when(passRepository.findLastPassForUpdate(10L)).thenReturn(Mono.empty());
        when(passRepository.insertActivePass(
                10L, 9L, "附赠畅享卡", 30, List.of(), "2K",
                now, now.plusDays(15), "purchase", "ord-gift", "购买积分商品附赠"))
                .thenReturn(Mono.just(created));

        StepVerifier.create(service.activatePassFromOrder(10L, 9L, "ord-gift", "购买积分商品附赠"))
                .expectNext(created)
                .verifyComplete();
        verify(passRepository).insertActivePass(
                10L, 9L, "附赠畅享卡", 30, List.of(), "2K",
                now, now.plusDays(15), "purchase", "ord-gift", "购买积分商品附赠");
    }
}
