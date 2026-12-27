package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.StorageCapacityDtos;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.NotificationRepository;
import com.novanovastudio.repository.StorageCapacityRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.ObjectStorageService;
import com.novanovastudio.task.AiTaskEventPublisher;
import java.math.BigDecimal;
import java.util.List;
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
    /** 积分仓储模拟。 */
    private CreditRepository creditRepository;
    /** 积分扣减服务模拟。 */
    private CreditGrantService creditGrantService;
    /** 通知仓储模拟。 */
    private NotificationRepository notificationRepository;
    /** SSE 事件发布器模拟。 */
    private AiTaskEventPublisher eventPublisher;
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
        creditRepository = mock(CreditRepository.class);
        creditGrantService = mock(CreditGrantService.class);
        notificationRepository = mock(NotificationRepository.class);
        eventPublisher = mock(AiTaskEventPublisher.class);
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        TransactionalOperator transactionalOperator = mock(TransactionalOperator.class);
        when(transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.userExists(anyLong())).thenReturn(Mono.just(true));
        when(repository.lockAccount(anyLong())).thenReturn(Mono.empty());
        when(repository.adjustPurchasedBytes(anyLong(), anyLong())).thenReturn(Mono.empty());
        when(repository.recordAdjustment(anyString(), anyLong(), anyLong(), anyLong(), anyLong(), anyString(), any(BigDecimal.class), anyLong())).thenReturn(Mono.empty());
        when(repository.recordAdjustmentCreditTransaction(anyString(), anyLong(), anyLong(), anyLong(), any(BigDecimal.class), any(BigDecimal.class), anyString())).thenReturn(Mono.empty());
        when(repository.capacity(anyLong())).thenReturn(Mono.just(capacityJson("3000000000", "10000000000")));
        when(repository.listAdjustments(anyLong(), anyInt())).thenReturn(Flux.just(adjustmentJson()));
        when(creditRepository.getCreditBalance(anyLong())).thenReturn(Mono.just(new BigDecimal("120")));
        when(notificationRepository.createPersonalNotification(anyLong(), anyLong(), anyString(), anyString(), anyString(), anyString())).thenReturn(Mono.just(101L));
        when(eventPublisher.publish(anyLong(), any(AiTaskDtos.AiTaskEvent.class))).thenReturn(Mono.empty());

        service = new StorageCapacityService(
                repository,
                teamRepository,
                creditRepository,
                creditGrantService,
                currentUserProvider,
                mock(StorageBillingService.class),
                mock(ObjectProvider.class),
                mock(ObjectStorageService.class),
                transactionalOperator);
        service.setNotificationRepository(notificationRepository);
        service.setEventPublisher(eventPublisher);
    }

    /** 免费扩容 10 G 应写入 0 积分流水、站内个人通知并推送 storage-change 事件。 */
    @Test
    void shouldIncreaseUserPurchasedCapacityWithZeroCreditLedgerAndNotification() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(0L));

        JSONObject result = service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 10, " 客服补偿扩容 "))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block();

        assertNotNull(result);
        assertEquals("10000000000", result.getString("changeBytes"));
        assertEquals("10000000000", result.getString("purchasedBytesAfter"));
        assertEquals("0", result.getString("deductedCredits"));
        assertEquals("120", result.getString("creditBalanceAfter"));
        verify(creditGrantService, never()).consumeCredits(anyLong(), any(BigDecimal.class));
        verify(repository).recordAdjustment(anyString(), eq(1669L), eq(1L), eq(10_000_000_000L), eq(10_000_000_000L), eq("客服补偿扩容"), eq(BigDecimal.ZERO), eq(0L));
        verify(repository).recordAdjustmentCreditTransaction(anyString(), eq(1669L), eq(1L), eq(0L), eq(BigDecimal.ZERO), eq(new BigDecimal("120")),
                argThat(reason -> reason.contains("增加 10 G") && reason.contains("客服补偿扩容")));
        verify(notificationRepository).createPersonalNotification(eq(1669L), eq(1L), eq("云存储容量已增加"),
                argThat(content -> content.contains("10 G") && content.contains("13 G") && content.contains("客服补偿扩容")),
                eq("查看云存储"), eq("/assets?tab=cloudFiles"));
        verify(eventPublisher).publish(eq(1669L), argThat(event -> "storage-change".equals(event.type())));
        verify(eventPublisher, never()).publish(eq(1669L), argThat(event -> "wallet-change".equals(event.type())));
    }

    /** 可选扣积分扩容应扣减钱包、写入负数流水、发含扣积分说明的通知并推送余额刷新事件。 */
    @Test
    void shouldDeductCreditsWhenSpecifiedDuringCapacityExpansion() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(0L));
        when(creditGrantService.consumeCredits(eq(1669L), eq(new BigDecimal("50.000000")))).thenReturn(Mono.just(new BigDecimal("70.000000")));

        JSONObject result = service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 10, "人工代开扩容", new BigDecimal("50")))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block();

        assertNotNull(result);
        assertEquals("50", result.getString("deductedCredits"));
        assertEquals("70", result.getString("creditBalanceAfter"));
        verify(creditGrantService).consumeCredits(1669L, new BigDecimal("50.000000"));
        verify(repository).recordAdjustment(anyString(), eq(1669L), eq(1L), eq(10_000_000_000L), eq(10_000_000_000L), eq("人工代开扩容"), eq(new BigDecimal("50.000000")), eq(0L));
        verify(repository).recordAdjustmentCreditTransaction(anyString(), eq(1669L), eq(1L), eq(0L), eq(new BigDecimal("50.000000")), eq(new BigDecimal("70.000000")),
                argThat(reason -> reason.contains("扣减 50 积分")));
        verify(notificationRepository).createPersonalNotification(eq(1669L), eq(1L), eq("云存储容量已增加"),
                argThat(content -> content.contains("10 G") && content.contains("同步扣减 50 积分")),
                eq("查看云存储"), eq("/assets?tab=cloudFiles"));
        verify(eventPublisher).publish(eq(1669L), argThat(event -> "storage-change".equals(event.type())));
        verify(eventPublisher).publish(eq(1669L), argThat(event -> "wallet-change".equals(event.type())));
        verify(eventPublisher).publish(eq(1669L), argThat(event -> "credit-balance".equals(event.type()) && new BigDecimal("70").compareTo(event.creditBalance()) == 0));
    }

    /** 扣积分但用户余额不足时整笔拒绝，不更新容量、不写流水、不发通知。 */
    @Test
    void shouldRejectExpansionWhenUserCreditsInsufficient() {
        when(repository.getPurchasedBytes(1669L)).thenReturn(Mono.just(0L));
        when(creditGrantService.consumeCredits(eq(1669L), eq(new BigDecimal("500.000000")))).thenReturn(Mono.empty());

        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, 10, "人工代开", new BigDecimal("500")))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block());

        assertEquals(ErrorCode.BUSINESS_ERROR, exception.getCode());
        assertTrue(exception.getMessage().contains("积分不足"));
        verify(repository, never()).adjustPurchasedBytes(anyLong(), anyLong());
        verify(repository, never()).recordAdjustmentCreditTransaction(anyString(), anyLong(), anyLong(), anyLong(), any(BigDecimal.class), any(BigDecimal.class), anyString());
        verify(notificationRepository, never()).createPersonalNotification(anyLong(), anyLong(), anyString(), anyString(), anyString(), anyString());
    }

    /** 扣减存储容量时不允许同时扣减积分。 */
    @Test
    void shouldRejectDeductingCreditsWhenShrinkingCapacity() {
        BusinessException exception = assertThrows(BusinessException.class, () -> service.adjustUserCapacity(
                new StorageCapacityDtos.AdjustUserCapacityRequest(1669L, -2, "误操作", new BigDecimal("10")))
                .contextWrite(context -> new TeamScope(0L, "").apply(context))
                .block());

        assertEquals(ErrorCode.PARAM_INVALID, exception.getCode());
        verify(repository, never()).lockAccount(anyLong());
    }

    /** 已有 10 G 时扣减 4 G 应更新为 6 G 并写入 0 积分流水与通知。 */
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
        verify(repository).recordAdjustment(anyString(), eq(1669L), eq(1L), eq(-4_000_000_000L), eq(6_000_000_000L), eq("误发回收"), eq(BigDecimal.ZERO), eq(0L));
        verify(notificationRepository).createPersonalNotification(eq(1669L), eq(1L), eq("云存储容量已调整"),
                argThat(content -> content.contains("扣减了 4 G")),
                eq("查看云存储"), eq("/assets?tab=cloudFiles"));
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
        verify(repository, never()).recordAdjustmentCreditTransaction(anyString(), anyLong(), anyLong(), anyLong(), any(BigDecimal.class), any(BigDecimal.class), anyString());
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

    /** 用户侧查询返回本人的扩容与手动调整记录。 */
    @Test
    void shouldReturnMyCapacityRecords() {
        JSONObject record = new JSONObject();
        record.put("id", "rec-1");
        record.put("recordType", "admin_adjustment");
        record.put("changeBytes", "10000000000");
        record.put("credits", "0");
        when(repository.listUserCapacityRecords(1L, 50)).thenReturn(Flux.just(record));

        List<JSONObject> records = service.listMyCapacityRecords().block();

        assertNotNull(records);
        assertEquals(1, records.size());
        assertEquals("admin_adjustment", records.get(0).getString("recordType"));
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
        json.put("deductedCredits", "0");
        json.put("reason", "客服补偿扩容");
        return json;
    }
}
