package com.novanovastudio.task;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.service.NanaCatalogSyncService;
import com.novanovastudio.service.TimeoutSettingsService;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import reactor.core.Disposable;
import reactor.core.publisher.Mono;

/**
 * 官方（nana）渠道远程目录与价格自动探测调度器。
 * <p>
 * 轮询周期统一从平台「超时和轮询」设置读取，修改后立即取消旧任务并按新周期重新排期。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 11:58
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class NanaCatalogSyncScheduler {

    /** 定时触发允许的抖动容差（秒），避免轻微调度误差跳过整轮同步。 */
    static final long DUE_TOLERANCE_SECONDS = 5L;

    /** 业务持久化仓储。 */
    private final PersistenceRepository repository;
    /** 官方目录同步服务。 */
    private final NanaCatalogSyncService syncService;
    /** 运行时配置快照，提供官方目录同步间隔。 */
    private final NovanovaProperties properties;
    /** 防止同实例定时任务重入。 */
    private final AtomicBoolean syncing = new AtomicBoolean();
    /** 当前已排期的单次延迟触发句柄。 */
    private final AtomicReference<Disposable> scheduledTask = new AtomicReference<>();
    /** 标记应用是否已就绪并处于运行状态。 */
    private volatile boolean started;

    /**
     * 应用启动就绪后，按当前配置的同步间隔排期首次探测。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        started = true;
        reschedule();
    }

    /**
     * 监听平台「超时和轮询」设置变更，间隔变化时立即按新周期重新排期。
     *
     * @param event OfficialCatalogSyncIntervalChangedEvent 变更事件
     */
    @EventListener
    public void onSyncIntervalChanged(TimeoutSettingsService.OfficialCatalogSyncIntervalChangedEvent event) {
        if (!started) {
            return;
        }
        log.info("官方渠道目录同步轮询间隔已更新，重新排期: intervalMinutes={}", event.intervalMinutes());
        reschedule();
    }

    /**
     * 停机前取消尚未触发的延迟任务。
     */
    @PreDestroy
    public void stop() {
        started = false;
        Disposable current = scheduledTask.getAndSet(null);
        if (current != null) {
            current.dispose();
        }
    }

    /**
     * 取消旧定时器并按当前配置的间隔排期下一轮探测。
     */
    synchronized void reschedule() {
        Disposable previous = scheduledTask.getAndSet(null);
        if (previous != null) {
            previous.dispose();
        }
        if (!started) {
            return;
        }
        int intervalMinutes = currentIntervalMinutes();
        Disposable next = Mono.delay(Duration.ofMinutes(intervalMinutes))
                .subscribe(ignored -> pollOfficialChannels(), error -> log.error("官方渠道同步排期异常", error));
        scheduledTask.set(next);
    }

    /**
     * 按当前全局配置的探测间隔检查并同步所有到期的官方渠道。
     */
    public void pollOfficialChannels() {
        if (!syncing.compareAndSet(false, true)) {
            return;
        }
        int intervalMinutes = currentIntervalMinutes();
        OffsetDateTime now = OffsetDateTime.now();
        repository.listEnabledOfficialChannels()
                .filter(channel -> isDueForSync(channel, now, intervalMinutes))
                .concatMap(channel -> syncService.syncChannel(channel.getChannelId(), false)
                        .onErrorResume(error -> {
                            log.error("定时探测官方渠道失败: channelId={}", channel.getChannelId(), error);
                            return Mono.empty();
                        }))
                .doFinally(signal -> {
                    syncing.set(false);
                    if (started) {
                        reschedule();
                    }
                })
                .subscribe(ignored -> { }, error -> log.error("官方渠道定时同步任务异常", error));
    }

    int currentIntervalMinutes() {
        NovanovaProperties.RuntimeTimeouts timeouts = properties.timeoutSettings();
        int configured = timeouts == null ? NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES : timeouts.officialCatalogSyncIntervalMinutes();
        return configured < 1 ? NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES : configured;
    }

    static boolean isDueForSync(PersistenceRecords.UserAiChannelRecord channel, OffsetDateTime now, int globalIntervalMinutes) {
        int intervalMinutes = globalIntervalMinutes < 1
                ? NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES
                : globalIntervalMinutes;
        if ("failed".equalsIgnoreCase(channel.getLastSyncStatus())) {
            OffsetDateTime lastAttempt = channel.getUpdatedAt() != null ? channel.getUpdatedAt() : channel.getLastSyncedAt();
            if (lastAttempt == null) {
                return true;
            }
            String lastError = channel.getLastSyncError() == null ? "" : channel.getLastSyncError();
            int backoffMinutes = (lastError.contains("HTTP 401") || lastError.contains("HTTP 403"))
                    ? Math.max(30, intervalMinutes)
                    : intervalMinutes;
            return Duration.between(lastAttempt, now).getSeconds() >= backoffMinutes * 60L - DUE_TOLERANCE_SECONDS;
        }
        if (channel.getLastSyncedAt() == null) {
            return true;
        }
        return Duration.between(channel.getLastSyncedAt(), now).getSeconds() >= intervalMinutes * 60L - DUE_TOLERANCE_SECONDS;
    }
}
