package com.novanovastudio.service;

import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.TimeoutDtos;
import com.novanovastudio.repository.TimeoutSettingsRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 读取并应用平台超时设置。各实例定期从数据库刷新，保存后当前实例立即生效。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-11-10 01:50
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class TimeoutSettingsService extends PolledSettingsService {

    /** 超时设置仓储。 */
    private final TimeoutSettingsRepository repository;

    /** 运行时配置，保存当前生效的超时快照。 */
    private final NovanovaProperties properties;

    /** 当前用户。 */
    private final CurrentUserProvider currentUserProvider;

    /** 应用事件发布器，用于通知官方目录同步调度器刷新周期。 */
    private final ApplicationEventPublisher eventPublisher;

    /**
     * 官方（nana）渠道远程目录同步间隔变更事件。
     *
     * @param intervalMinutes int 新的同步轮询间隔分钟数
     */
    public record OfficialCatalogSyncIntervalChangedEvent(int intervalMinutes) {
    }

    @Override
    protected String settingsName() {
        return "超时设置";
    }

    @Override
    protected Mono<?> loadAndApply() {
        return repository.find()
                .doOnNext(row -> apply(row.settings(), row.updatedAt()));
    }

    /**
     * 查询当前超时设置。
     *
     * @return Mono<TimeoutSettings> 超时设置
     */
    public Mono<TimeoutDtos.TimeoutSettings> getSettings() {
        return requirePlatformAdministrator().then(repository.find().map(TimeoutSettingsRepository.TimeoutSettingsRow::settings)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.timeoutSettingsMissing")))));
    }

    /**
     * 保存超时设置并立即应用到当前进程。
     *
     * @param request TimeoutSettings 超时设置
     * @return Mono<TimeoutSettings> 保存后的设置
     */
    public Mono<TimeoutDtos.TimeoutSettings> updateSettings(TimeoutDtos.TimeoutSettings request) {
        return requirePlatformAdministrator().then(repository.update(request))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.timeoutSettingsMissing"))))
                .doOnNext(row -> {
                    apply(row.settings(), row.updatedAt());
                    log.info("保存超时和轮询设置成功: aiRequestBody={}s, storyboard={}s, script={}s, storyBible={}s, taskWait={}s, videoWait={}s, composition={}s, cos={}ms, polling={}s, officialCatalogSync={}m",
                            row.settings().aiRequestBodyTimeoutSeconds(), row.settings().storyboardAgentTimeoutSeconds(),
                            row.settings().scriptAgentTimeoutSeconds(), row.settings().storyBibleAgentTimeoutSeconds(),
                            row.settings().taskWaitTimeoutSeconds(), row.settings().videoTaskWaitTimeoutSeconds(),
                            row.settings().videoCompositionExecutionTimeoutSeconds(), row.settings().tencentCosSocketTimeoutMilliseconds(),
                            row.settings().aiTaskPollingIntervalSeconds(), row.settings().officialCatalogSyncIntervalMinutes());
                })
                .map(TimeoutSettingsRepository.TimeoutSettingsRow::settings);
    }

    /**
     * 限定平台管理员在平台空间修改全站超时。
     *
     * @return Mono<Void> 校验通过
     */
    private Mono<Void> requirePlatformAdministrator() {
        return AdminGuard.requirePlatformAdministrator(currentUserProvider, SystemMessage.of("business.onlyPlatformAdministratorCanManageTimeoutSettings")).then();
    }

    /**
     * 把数据库中的设置写入运行时快照。
     *
     * @param settings TimeoutSettings 超时设置
     * @param updatedAt OffsetDateTime 更新时间
     */
    private void apply(TimeoutDtos.TimeoutSettings settings, OffsetDateTime updatedAt) {
        Integer changedSyncInterval = null;
        synchronized (this) {
            if (isStale(updatedAt)) {
                return;
            }
            NovanovaProperties.RuntimeTimeouts next = new NovanovaProperties.RuntimeTimeouts(
                    settings.aiRequestBodyTimeoutSeconds(), settings.storyboardAgentTimeoutSeconds(),
                    settings.scriptAgentTimeoutSeconds(), settings.storyBibleAgentTimeoutSeconds(),
                    settings.taskWaitTimeoutSeconds(), settings.videoTaskWaitTimeoutSeconds(),
                    settings.videoCompositionExecutionTimeoutSeconds(), settings.tencentCosSocketTimeoutMilliseconds(),
                    settings.aiTaskPollingIntervalSeconds(), settings.officialCatalogSyncIntervalMinutes());
            NovanovaProperties.RuntimeTimeouts previous = properties.timeoutSettings();
            properties.replaceTimeoutSettings(next);
            markApplied(updatedAt);
            if (!next.equals(previous)) {
                log.info("已应用超时和轮询设置: aiRequestBody={}s, storyboard={}s, script={}s, storyBible={}s, taskWait={}s, videoWait={}s, composition={}s, cos={}ms, polling={}s, officialCatalogSync={}m",
                        next.aiRequestBodyTimeoutSeconds(), next.storyboardAgentTimeoutSeconds(), next.scriptAgentTimeoutSeconds(),
                        next.storyBibleAgentTimeoutSeconds(), next.taskWaitTimeoutSeconds(), next.videoTaskWaitTimeoutSeconds(),
                        next.videoCompositionExecutionTimeoutSeconds(), next.tencentCosSocketTimeoutMilliseconds(),
                        next.aiTaskPollingIntervalSeconds(), next.officialCatalogSyncIntervalMinutes());
            }
            if (previous == null || next.officialCatalogSyncIntervalMinutes() != previous.officialCatalogSyncIntervalMinutes()) {
                changedSyncInterval = next.officialCatalogSyncIntervalMinutes();
            }
        }
        if (changedSyncInterval != null) {
            eventPublisher.publishEvent(new OfficialCatalogSyncIntervalChangedEvent(changedSyncInterval));
        }
    }
}
