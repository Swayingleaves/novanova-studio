package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.VideoExportSettingsDtos;
import com.novanovastudio.entity.PlatformVideoExportSettingsRecords;
import com.novanovastudio.repository.VideoExportSettingsRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.time.Duration;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 平台漫剧视觉分镜板导出视频及画布视频裁剪配置业务服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-19 21:55:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class VideoExportSettingsService {

    /** 内存缓存有效期，保存时立即刷新，避免频繁查询数据库。 */
    private static final Duration CACHE_TTL = Duration.ofSeconds(30);

    /** 导出视频与视频裁剪配置仓储。 */
    private final VideoExportSettingsRepository repository;

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 当前配置缓存。 */
    private volatile CachedSettings cachedSettings;

    private record CachedSettings(VideoExportSettingsDtos.VideoExportSettings value, Instant expiresAt) {
    }

    /**
     * 公开读取当前导出视频与视频裁剪配置；数据库未记录时默认返回预设值。
     *
     * @return Mono<VideoExportSettings> 平台导出视频与视频裁剪配置
     */
    public Mono<VideoExportSettingsDtos.VideoExportSettings> getSettings() {
        CachedSettings current = cachedSettings;
        if (current != null && current.expiresAt().isAfter(Instant.now())) {
            return Mono.just(current.value());
        }
        return repository.findSingleton()
                .map(this::toDto)
                .defaultIfEmpty(VideoExportSettingsDtos.VideoExportSettings.defaults())
                .doOnNext(settings -> cachedSettings = new CachedSettings(settings, Instant.now().plus(CACHE_TTL)));
    }

    /**
     * 校验漫剧视觉分镜板导出视频功能已开启；若后台已关闭则抛出业务异常拒绝执行。
     *
     * @return Mono<Void> 校验通过信号
     */
    public Mono<Void> requireVideoExportEnabled() {
        return getSettings()
                .filter(VideoExportSettingsDtos.VideoExportSettings::enabled)
                .switchIfEmpty(Mono.error(new BusinessException(
                        ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoExportDisabled"))))
                .then();
    }

    /**
     * 平台管理员更新导出视频及画布视频裁剪限制配置。
     *
     * @param request SaveVideoExportSettingsRequest 更新请求
     * @return Mono<VideoExportSettings> 保存后的配置
     */
    public Mono<VideoExportSettingsDtos.VideoExportSettings> saveSettings(
            VideoExportSettingsDtos.SaveVideoExportSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            if (request == null || request.enabled() == null) {
                return Mono.error(new BusinessException(
                        ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoExportSettingsEnabledRequired")));
            }
            VideoExportSettingsDtos.VideoExportSettings normalized = normalizeAndValidate(request);
            return repository.upsert(normalized)
                    .switchIfEmpty(Mono.error(new BusinessException(
                            ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoExportSettingsMissing"))))
                    .map(this::toDto)
                    .doOnNext(saved -> {
                        cachedSettings = new CachedSettings(saved, Instant.now().plus(CACHE_TTL));
                        log.info("保存平台导出视频与视频裁剪配置成功: enabled={}, clipEnabled={}, maxConcurrency={}, maxUserConcurrency={}, maxDurationSeconds={}, ffmpegThreads={}, timeoutSeconds={}",
                                saved.enabled(), saved.videoClipEnabled(), saved.videoClipMaxConcurrency(),
                                saved.videoClipMaxUserConcurrency(), saved.videoClipMaxDurationSeconds(),
                                saved.videoClipFfmpegThreads(), saved.videoClipTimeoutSeconds());
                    });
        }));
    }

    private VideoExportSettingsDtos.VideoExportSettings normalizeAndValidate(
            VideoExportSettingsDtos.SaveVideoExportSettingsRequest request) {
        VideoExportSettingsDtos.VideoExportSettings defaults = VideoExportSettingsDtos.VideoExportSettings.defaults();
        boolean enabled = Boolean.TRUE.equals(request.enabled());
        boolean videoClipEnabled = request.videoClipEnabled() == null
                ? defaults.videoClipEnabled()
                : Boolean.TRUE.equals(request.videoClipEnabled());
        int maxConcurrency = validateRange(
                request.videoClipMaxConcurrency(), defaults.videoClipMaxConcurrency(), 1, 32);
        int maxUserConcurrency = validateRange(
                request.videoClipMaxUserConcurrency(), defaults.videoClipMaxUserConcurrency(), 1, 10);
        int maxDurationSeconds = validateRange(
                request.videoClipMaxDurationSeconds(), defaults.videoClipMaxDurationSeconds(), 1, 3600);
        int ffmpegThreads = validateRange(
                request.videoClipFfmpegThreads(), defaults.videoClipFfmpegThreads(), 1, 32);
        int timeoutSeconds = validateRange(
                request.videoClipTimeoutSeconds(), defaults.videoClipTimeoutSeconds(), 10, 1800);
        if (maxUserConcurrency > maxConcurrency) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.videoClipUserConcurrencyExceedsGlobal"));
        }
        return new VideoExportSettingsDtos.VideoExportSettings(
                enabled,
                videoClipEnabled,
                maxConcurrency,
                maxUserConcurrency,
                maxDurationSeconds,
                ffmpegThreads,
                timeoutSeconds);
    }

    private int validateRange(Integer value, int defaultValue, int min, int max) {
        int resolved = value == null ? defaultValue : value;
        if (resolved < min || resolved > max) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoClipSettingsInvalid"));
        }
        return resolved;
    }

    private VideoExportSettingsDtos.VideoExportSettings toDto(
            PlatformVideoExportSettingsRecords.VideoExportSettingsRecord record) {
        VideoExportSettingsDtos.VideoExportSettings defaults = VideoExportSettingsDtos.VideoExportSettings.defaults();
        return new VideoExportSettingsDtos.VideoExportSettings(
                record.getEnabled() == null || record.getEnabled(),
                record.getVideoClipEnabled() == null ? defaults.videoClipEnabled() : record.getVideoClipEnabled(),
                positiveOrDefault(record.getVideoClipMaxConcurrency(), defaults.videoClipMaxConcurrency()),
                positiveOrDefault(record.getVideoClipMaxUserConcurrency(), defaults.videoClipMaxUserConcurrency()),
                positiveOrDefault(record.getVideoClipMaxDurationSeconds(), defaults.videoClipMaxDurationSeconds()),
                positiveOrDefault(record.getVideoClipFfmpegThreads(), defaults.videoClipFfmpegThreads()),
                positiveOrDefault(record.getVideoClipTimeoutSeconds(), defaults.videoClipTimeoutSeconds()));
    }

    private int positiveOrDefault(Integer value, int defaultValue) {
        return value != null && value > 0 ? value : defaultValue;
    }

    /**
     * 限定平台空间的全局管理员才能修改全站导出视频与视频裁剪配置。
     *
     * @return Mono<Void> 权限校验通过信号
     */
    private Mono<Void> requirePlatformAdministrator() {
        return currentUserProvider.currentUser().flatMap(user -> TeamScope.current()
                .filter(scope -> scope.teamId() == 0 && "admin".equals(user.role()))
                .switchIfEmpty(Mono.error(new BusinessException(
                        ErrorCode.PERMISSION_DENIED,
                        SystemMessage.of("business.onlyPlatformAdministratorCanManageVideoExportSettings"))))
                .then());
    }
}
