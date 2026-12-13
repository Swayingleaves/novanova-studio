package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.VideoExportSettingsDtos;
import com.novanovastudio.entity.PlatformVideoExportSettingsRecords;
import com.novanovastudio.repository.VideoExportSettingsRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 平台漫剧视觉分镜板导出视频及画布视频裁剪配置测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-19 22:00:00
 */
class VideoExportSettingsServiceTest {

    /** 导出视频与视频裁剪配置仓储。 */
    private VideoExportSettingsRepository repository;

    /** 待测试业务服务。 */
    private VideoExportSettingsService service;

    /**
     * 初始化测试环境。
     */
    @BeforeEach
    void setUp() {
        repository = mock(VideoExportSettingsRepository.class);
        service = new VideoExportSettingsService(repository, new CurrentUserProvider());
    }

    /**
     * 数据库尚未存在配置记录时，默认返回开启状态及默认裁剪限制。
     */
    @Test
    void shouldDefaultToEnabledWhenSingletonMissing() {
        when(repository.findSingleton()).thenReturn(Mono.empty());

        StepVerifier.create(service.getSettings())
                .assertNext(settings -> {
                    assertTrue(settings.enabled());
                    assertTrue(settings.videoClipEnabled());
                    assertEquals(2, settings.videoClipMaxConcurrency());
                    assertEquals(1, settings.videoClipMaxUserConcurrency());
                    assertEquals(180, settings.videoClipMaxDurationSeconds());
                    assertEquals(2, settings.videoClipFfmpegThreads());
                    assertEquals(120, settings.videoClipTimeoutSeconds());
                })
                .verifyComplete();

        StepVerifier.create(service.requireVideoExportEnabled())
                .verifyComplete();
    }

    /**
     * 开关处于关闭状态时，导出视频功能校验应抛出业务异常。
     */
    @Test
    void shouldRejectWhenVideoExportDisabled() {
        PlatformVideoExportSettingsRecords.VideoExportSettingsRecord record =
                new PlatformVideoExportSettingsRecords.VideoExportSettingsRecord();
        record.setEnabled(false);
        when(repository.findSingleton()).thenReturn(Mono.just(record));

        StepVerifier.create(service.requireVideoExportEnabled())
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoExportDisabled".equals(business.getSystemMessage().key()))
                .verify();
    }

    /**
     * 平台管理员在平台空间可以保存导出视频与视频裁剪限制配置。
     */
    @Test
    void shouldAllowPlatformAdministratorToSaveSettings() {
        PlatformVideoExportSettingsRecords.VideoExportSettingsRecord savedRecord =
                new PlatformVideoExportSettingsRecords.VideoExportSettingsRecord();
        savedRecord.setEnabled(false);
        savedRecord.setVideoClipEnabled(true);
        savedRecord.setVideoClipMaxConcurrency(4);
        savedRecord.setVideoClipMaxUserConcurrency(2);
        savedRecord.setVideoClipMaxDurationSeconds(90);
        savedRecord.setVideoClipFfmpegThreads(4);
        savedRecord.setVideoClipTimeoutSeconds(150);
        savedRecord.setUpdatedAt(OffsetDateTime.parse("2026-11-19T14:00:00Z"));
        when(repository.upsert(any())).thenReturn(Mono.just(savedRecord));

        VideoExportSettingsDtos.SaveVideoExportSettingsRequest request =
                new VideoExportSettingsDtos.SaveVideoExportSettingsRequest(false, true, 4, 2, 90, 4, 150);

        StepVerifier.create(asPlatformAdmin(service.saveSettings(request)))
                .assertNext(settings -> {
                    assertFalse(settings.enabled());
                    assertTrue(settings.videoClipEnabled());
                    assertEquals(4, settings.videoClipMaxConcurrency());
                    assertEquals(2, settings.videoClipMaxUserConcurrency());
                    assertEquals(90, settings.videoClipMaxDurationSeconds());
                    assertEquals(4, settings.videoClipFfmpegThreads());
                    assertEquals(150, settings.videoClipTimeoutSeconds());
                })
                .verifyComplete();

        verify(repository).upsert(new VideoExportSettingsDtos.VideoExportSettings(false, true, 4, 2, 90, 4, 150));
    }

    /**
     * 单用户最大并发数大于全站最大并发数时必须拒绝保存。
     */
    @Test
    void shouldRejectUserConcurrencyExceedingGlobalConcurrency() {
        VideoExportSettingsDtos.SaveVideoExportSettingsRequest request =
                new VideoExportSettingsDtos.SaveVideoExportSettingsRequest(true, true, 2, 3, 180, 2, 120);

        StepVerifier.create(asPlatformAdmin(service.saveSettings(request)))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoClipUserConcurrencyExceedsGlobal".equals(business.getSystemMessage().key()))
                .verify();

        verify(repository, never()).upsert(any());
    }

    /**
     * 团队空间或普通用户不能修改平台导出视频开关配置。
     */
    @Test
    void shouldRejectNonPlatformAdministrator() {
        StepVerifier.create(service.saveSettings(
                        new VideoExportSettingsDtos.SaveVideoExportSettingsRequest(false))
                        .contextWrite(new TeamScope(1L, "administrator")::apply)
                        .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY,
                                new CurrentUser(1L, "admin@example.com", "admin", 1))))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.onlyPlatformAdministratorCanManageVideoExportSettings"
                                .equals(business.getSystemMessage().key()))
                .verify();

        verify(repository, never()).upsert(any());
    }

    /**
     * 以平台空间管理员身份运行响应式流。
     *
     * @param source Mono<T> 待执行的响应式流
     * @param <T> 返回值类型
     * @return Mono<T> 绑定平台管理员上下文的流
     */
    private <T> Mono<T> asPlatformAdmin(Mono<T> source) {
        return source
                .contextWrite(TeamScope.PLATFORM::apply)
                .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY,
                        new CurrentUser(1L, "admin@example.com", "admin", 1)));
    }
}
