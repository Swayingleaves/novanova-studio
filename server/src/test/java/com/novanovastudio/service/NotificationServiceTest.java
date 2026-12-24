package com.novanovastudio.service;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.NotificationDtos;
import com.novanovastudio.entity.NotificationRecords;
import com.novanovastudio.repository.NotificationRepository;
import com.novanovastudio.security.CurrentUserProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * NotificationService 单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-24 11:19:00
 */
class NotificationServiceTest {

    private NotificationRepository repository;
    private CurrentUserProvider currentUserProvider;
    private NotificationService service;

    @BeforeEach
    void setUp() {
        repository = mock(NotificationRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.createNotification(any())).thenReturn(Mono.just(10L));
        when(repository.updateNotification(any(), any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(Mono.empty());
        service = new NotificationService(repository, currentUserProvider);
    }

    @Test
    void createNotificationRejectsWhenTitleContentAndImageAreAllEmpty() {
        assertThatThrownBy(() -> service.createNotification(new NotificationDtos.CreateNotificationRequest("  ", " ", "normal", "")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("至少填写一项");
    }

    @Test
    void createNotificationAllowsImageOnlyAnnouncement() {
        StepVerifier.create(service.createNotification(
                        new NotificationDtos.CreateNotificationRequest("", "", "normal", "https://cdn.example.com/poster.png")))
                .verifyComplete();

        verify(repository).createNotification(org.mockito.ArgumentMatchers.argThat((NotificationRecords.SystemNotificationRecord record) ->
                "".equals(record.getTitle())
                        && "".equals(record.getContent())
                        && "https://cdn.example.com/poster.png".equals(record.getImageUrl())));
    }

    @Test
    void createNotificationAllowsContentOnlyAnnouncement() {
        StepVerifier.create(service.createNotification(
                        new NotificationDtos.CreateNotificationRequest(null, "系统维护通知", "normal", null)))
                .verifyComplete();

        verify(repository).createNotification(org.mockito.ArgumentMatchers.argThat((NotificationRecords.SystemNotificationRecord record) ->
                "".equals(record.getTitle())
                        && "系统维护通知".equals(record.getContent())
                        && record.getImageUrl() == null));
    }

    @Test
    void updateNotificationRejectsWhenAllThreeFieldsEmpty() {
        assertThatThrownBy(() -> service.updateNotification(1L, "", "   ", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("至少填写一项");
    }

    @Test
    void createNotificationRejectsExternalTargetPath() {
        assertThatThrownBy(() -> service.createNotification(new NotificationDtos.CreateNotificationRequest(
                "新模型上线", "欢迎体验", "normal", null, "去试一试", "https://evil.example.com", "ch-1::gpt-image")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("站内相对路径");
    }

    @Test
    void createBannerTrialPersistsTargetPathAndModel() {
        StepVerifier.create(service.createNotification(new NotificationDtos.CreateNotificationRequest(
                        "SD2.5 Flash 限时体验开启",
                        null,
                        "normal",
                        null,
                        "立即试用",
                        "/image",
                        "ch-1::sd-2.5-flash",
                        "banner",
                        "trial",
                        "2026-12-31T23:59:59+08:00")))
                .verifyComplete();

        verify(repository).createNotification(org.mockito.ArgumentMatchers.argThat((NotificationRecords.SystemNotificationRecord record) ->
                "banner".equals(record.getNotificationType())
                        && "trial".equals(record.getBannerActionType())
                        && "/image".equals(record.getTargetPath())
                        && "ch-1::sd-2.5-flash".equals(record.getTargetModel())
                        && "立即试用".equals(record.getActionLabel())
                        && record.getCountdownEndAt() != null));
    }

    @Test
    void createBannerRechargeForcesCreditsPurchasePathAndClearsModel() {
        StepVerifier.create(service.createNotification(new NotificationDtos.CreateNotificationRequest(
                        "年末积分充值立减",
                        null,
                        "normal",
                        null,
                        "限时抢购",
                        "/image",
                        "ch-1::should-clear",
                        "banner",
                        "recharge",
                        null)))
                .verifyComplete();

        verify(repository).createNotification(org.mockito.ArgumentMatchers.argThat((NotificationRecords.SystemNotificationRecord record) ->
                "banner".equals(record.getNotificationType())
                        && "recharge".equals(record.getBannerActionType())
                        && "/credits/purchase".equals(record.getTargetPath())
                        && record.getTargetModel() == null
                        && "限时抢购".equals(record.getActionLabel())));
    }

    @Test
    void createBannerTrialRequiresTargetPath() {
        assertThatThrownBy(() -> service.createNotification(new NotificationDtos.CreateNotificationRequest(
                "新模型上线", null, "normal", null, "去试用", "", "ch-1::model", "banner", "trial", null)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("跳转页面");
    }

    @Test
    void deleteNotificationCompletesWhenDeleted() {
        when(repository.deleteNotification(10L)).thenReturn(Mono.just(10L));

        StepVerifier.create(service.deleteNotification(10L))
                .verifyComplete();

        verify(repository).deleteNotification(10L);
    }

    @Test
    void deleteNotificationRejectsInvalidId() {
        StepVerifier.create(service.deleteNotification(0L))
                .expectErrorMatches(error -> error instanceof BusinessException && error.getMessage().contains("标识无效"))
                .verify();
    }

    @Test
    void deleteNotificationReportsNotFoundWhenMissingOrDenied() {
        when(repository.deleteNotification(99L)).thenReturn(Mono.empty());

        StepVerifier.create(service.deleteNotification(99L))
                .expectErrorMatches(error -> error instanceof BusinessException && error.getMessage().contains("不存在或无权删除"))
                .verify();
    }
}
