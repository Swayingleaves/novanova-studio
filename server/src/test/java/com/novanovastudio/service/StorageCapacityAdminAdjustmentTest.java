package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.StorageCapacityDtos;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.StorageCapacityRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.ObjectStorageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 管理员手动调整用户永久云存储容量单元测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-27 00:52
 */
class StorageCapacityAdminAdjustmentTest {

    /** 容量仓储模拟。 */
    private StorageCapacityRepository repository;
    /** 团队仓储模拟。 */
    private TeamRepository teamRepository;
    /** 当前用户提供器模拟。 */
    private CurrentUserProvider currentUserProvider;
    /** 待测试服务。 */
    private StorageCapacityService service;

    /**
     * 初始化测试依赖。
     */
    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        repository = mock(StorageCapacityRepository.class);
        teamRepository = mock(TeamRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        TransactionalOperator transactionalOperator = mock(TransactionalOperator.class);
        when(transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.userExists(anyLong())).thenReturn(Mono.just(true));
        when(repository.lockAccount(anyLong())).thenReturn(Mono.empty());
        when(repository.adjustPurchasedBytes(anyLong(), anyLong())).thenReturn(Mono.empty());
        when(repository.recordAdjustment(anyString(), anyLong(), anyLong(), anyLong(), anyLong(), anyString())).thenReturn(Mono.empty());
        when(repository.capacity(anyLong())).thenReturn(Mono.just(capacityJson("3000000000", "10000000000")));
        when(repository.listAdjustments(anyLong(), anyInt())).thenReturn(Flux.just(adjustmentJson()));

        service = new StorageCapacityService(
                repository,
                teamRepository,
                mock(CreditRepository.class),
                mock(CreditGrantService.class),
                currentUserProvider,
                mock(StorageBillingService.class),
                mock(ObjectProvider.class),
                mock(ObjectStorageService.class),
                transactionalOperator);
    }

    /** 平台管理员增加 10 G 应加锁、累加字节并写入审计记录。 */
    @Test
    void shouldIncreaseUserPurchasedCapacityAndRecordAudit() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(0L));

        JSONObject result = service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 10, " 客服补偿扩容 "))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block();

        assertNotNull(result);
        assertEquals("10000000000", result.getString("changeBytes"));
        assertEquals("10000000000", result.getString("purchasedBytesAfter"));
        assertNotNull(result.getJSONObject("capacity"));
        assertEquals(1, result.getJSONArray("adjustments").size());
        verify(repository).lockAccount(1669L);
        verify(repository).adjustPurchasedBytes(1669L, 10_000_000_000L);
        verify(repository).recordAdjustment(anyString(), eq(1669L), eq(1L), eq(10_000_000_000L), eq(10_000_000_000L), eq("客服补偿扩容"));
    }

    /** 已有 10 G 时扣减 4 G 应更新为 6 G。 */
    @Test
    void shouldDecreaseUserPurchasedCapacityWithinBalance() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(10_000_000_000L));

        JSONObject result = service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, -4, "误发回收"))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block();

        assertNotNull(result);
        assertEquals("-4000000000", result.getString("changeBytes"));
        assertEquals("6000000000", result.getString("purchasedBytesAfter"));
        verify(repository).adjustPurchasedBytes(1669L, -4_000_000_000L);
        verify(repository).recordAdjustment(anyString(), eq(1669L), eq(1L), eq(-4_000_000_000L), eq(6_000_000_000L), eq("误发回收"));
    }

    /** 变动为 0 时直接拒绝。 */
    @Test
    void shouldRejectZeroCapacityAdjustment() {
        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 0, "无效调整"))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block());

        assertEquals(ErrorCode.PARAM_INVALID, exception.getCode());
        verify(repository, never()).lockAccount(anyLong());
        verify(repository, never()).adjustPurchasedBytes(anyLong(), anyLong());
    }

    /** 扣减超过永久扩容字节数时拒绝且不写审计。 */
    @Test
    void shouldRejectDeductionExceedingPurchasedCapacity() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(2_000_000_000L));

        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, -5, "超额扣减"))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block());

        assertEquals(ErrorCode.BUSINESS_ERROR, exception.getCode());
        assertTrue(exception.getMessage().contains("2 G"));
        verify(repository, never()).adjustPurchasedBytes(anyLong(), anyLong());
        verify(repository, never()).recordAdjustment(anyString(), anyLong(), anyLong(), anyLong(), anyLong(), anyString());
    }

    /** 目标用户不存在时返回 RESOURCE_NOT_FOUND。 */
    @Test
    void shouldRejectNonExistentUser() {
        when(repository.userExists(9999L)).thenReturn(Mono.just(false));

        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(9999L, 5, "测试"))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block());

        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, exception.getCode());
        assertEquals("business.userNotFound", exception.getSystemMessage().key());
        verify(repository, never()).lockAccount(anyLong());
    }

    /** 团队管理员不能调整非本团队成员容量。 */
    @Test
    void shouldRejectTeamAdminAdjustingNonMember() {
        when(teamRepository.findMembership(5L, 1669L)).thenReturn(Mono.empty());

        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 5, "团队扩容"))
                .contextWrite(context -> new TeamScope(5L, "administrator").apply(context))
                .block());

        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, exception.getCode());
        assertTrue(exception.getMessage().contains("当前团队成员"));
        verify(repository, never()).lockAccount(anyLong());
    }

    /** 管理端查询返回容量与最近调整记录。 */
    @Test
    void shouldReturnUserCapacityAndAdjustmentsForAdmin() {
        JSONObject result = service.getUserCapacityForAdmin(1669L)
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block();

        assertNotNull(result);
        assertEquals("13000000000", result.getJSONObject("capacity").getString("totalBytes"));
        assertEquals(1, result.getJSONArray("adjustments").size());
    }

    private static JSONObject capacityJson(String freeBytes, String purchasedBytes) {
        JSONObject json = new JSONObject();
        json.put("freeBytes", freeBytes);
        json.put("purchasedBytes", purchasedBytes);
        json.put("totalBytes", String.valueOf(Long.parseLong(freeBytes) + Long.parseLong(purchasedBytes)));
        json.put("usedBytes", "0");
        json.put("reservedBytes", "0");
        json.put("pendingDeletionBytes", "0");
        return json;
    }

    private static JSONObject adjustmentJson() {
        JSONObject json = new JSONObject();
        json.put("id", "adj-1");
        json.put("userId", 1669L);
        json.put("operatorUserId", 1L);
        json.put("operatorName", "Admin");
        json.put("changeBytes", "10000000000");
        json.put("purchasedBytesAfter", "10000000000");
        json.put("reason", "客服补偿扩容");
        return json;
    }
}
