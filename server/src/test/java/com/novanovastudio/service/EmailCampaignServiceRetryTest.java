package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.EmailCampaignProperties;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.EmailCampaignDtos;
import com.novanovastudio.repository.EmailCampaignRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * 邮件群发失败记录重试逻辑单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-11 11:18
 */
class EmailCampaignServiceRetryTest {

    /** 群发仓储模拟对象 */
    private EmailCampaignRepository repository;

    /** 当前用户提供器模拟对象 */
    private CurrentUserProvider currentUserProvider;

    /** 事务操作器模拟对象 */
    private TransactionalOperator transactionalOperator;

    /** 群发全局限制配置 */
    private EmailCampaignProperties campaignProperties;

    /** 运行时配置 */
    private NovanovaProperties runtimeProperties;

    /** 待测群发服务 */
    private EmailCampaignService service;

    @BeforeEach
    void setUp() {
        repository = mock(EmailCampaignRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        transactionalOperator = mock(TransactionalOperator.class);
        campaignProperties = new EmailCampaignProperties();
        runtimeProperties = new NovanovaProperties();
        runtimeProperties.replaceEmailSettings(NovanovaProperties.RuntimeEmailSettings.defaults()
                .withSmtpHost("smtp.example.com")
                .withFromEmail("support@nanai.tv")
                .withFromName("NanaiTV"));
        when(currentUserProvider.currentUser()).thenReturn(Mono.just(
                new CurrentUser(1L, "admin@example.com", "admin", 1)));
        when(transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(repository.lockControl(false)).thenReturn(Mono.just(1));
        service = new EmailCampaignService(
                repository,
                currentUserProvider,
                mock(PersistenceService.class),
                campaignProperties,
                runtimeProperties,
                transactionalOperator,
                mock(SiteSettingsService.class));
    }

    /** 批量重试应更新全部失败记录并返回重新入队数量与最新任务汇总。 */
    @Test
    void shouldRetryAllFailedDeliveries() {
        EmailCampaignDtos.Campaign completed = campaign("completed", 3L, 0L);
        EmailCampaignDtos.Campaign queued = campaign("queued", 0L, 3L);
        when(repository.getCampaign(10L)).thenReturn(Mono.just(completed), Mono.just(queued));
        when(repository.countActive()).thenReturn(Mono.just(0L));
        when(repository.retryFailedDeliveries(10L, null)).thenReturn(Mono.just(3L));

        EmailCampaignDtos.RetryResult result = runAsPlatformAdmin(service.retryFailedDeliveries(10L, null));

        assertEquals(3L, result.retriedCount());
        assertEquals("queued", result.campaign().status());
        verify(repository).retryFailedDeliveries(10L, null);
    }

    /** 指定单条发送记录时应只重试该记录并透传 deliveryId。 */
    @Test
    void shouldRetrySingleFailedDelivery() {
        EmailCampaignDtos.Campaign running = campaign("running", 2L, 1L);
        EmailCampaignDtos.Campaign updated = campaign("running", 1L, 2L);
        when(repository.getCampaign(10L)).thenReturn(Mono.just(running), Mono.just(updated));
        when(repository.retryFailedDeliveries(10L, 99L)).thenReturn(Mono.just(1L));

        EmailCampaignDtos.RetryResult result = runAsPlatformAdmin(service.retryFailedDeliveries(10L, 99L));

        assertEquals(1L, result.retriedCount());
        verify(repository).retryFailedDeliveries(10L, 99L);
        verify(repository, never()).countActive();
    }

    /** 没有可重试的失败记录时应明确报错。 */
    @Test
    void shouldRejectWhenNoFailedDeliveryFound() {
        when(repository.getCampaign(10L)).thenReturn(Mono.just(campaign("completed", 0L, 0L)));
        when(repository.countActive()).thenReturn(Mono.just(0L));
        when(repository.retryFailedDeliveries(10L, null)).thenReturn(Mono.just(0L));

        BusinessException error = assertThrows(BusinessException.class,
                () -> runAsPlatformAdmin(service.retryFailedDeliveries(10L, null)));
        assertEquals("当前没有可重试的发送失败记录", error.getMessage());
    }

    /** 邮件服务未配置时应拒绝重试。 */
    @Test
    void shouldRejectWhenEmailSettingsNotConfigured() {
        runtimeProperties.replaceEmailSettings(NovanovaProperties.RuntimeEmailSettings.defaults());

        BusinessException error = assertThrows(BusinessException.class,
                () -> runAsPlatformAdmin(service.retryFailedDeliveries(10L, null)));
        assertEquals("请先配置邮件服务器与发件人地址", error.getMessage());
    }

    /** 已完成任务重新入队且活动队列已满时应拒绝重试。 */
    @Test
    void shouldRejectWhenActiveCampaignQueueIsFull() {
        when(repository.getCampaign(10L)).thenReturn(Mono.just(campaign("completed", 2L, 0L)));
        when(repository.countActive()).thenReturn(Mono.just((long) campaignProperties.getMaximumActiveCampaigns()));

        BusinessException error = assertThrows(BusinessException.class,
                () -> runAsPlatformAdmin(service.retryFailedDeliveries(10L, null)));
        assertEquals("群发队列已满，请等待已有任务完成", error.getMessage());
        verify(repository, never()).retryFailedDeliveries(any(Long.class), any());
    }

    private static <T> T runAsPlatformAdmin(Mono<T> mono) {
        return mono.contextWrite(context -> context.put(TeamScope.CONTEXT_KEY, TeamScope.PLATFORM)).block();
    }

    private static EmailCampaignDtos.Campaign campaign(String status, long failedCount, long queuedCount) {
        return new EmailCampaignDtos.Campaign(
                10L, "测试主题", "all", status, 10,
                queuedCount, 0L, 10L - failedCount - queuedCount, failedCount, 0L, 0L,
                "admin", OffsetDateTime.now(), null);
    }
}
