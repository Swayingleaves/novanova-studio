package com.novanovastudio.task;

import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.service.NanaCatalogSyncService;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

/**
 * 官方（nana）渠道远程目录与价格自动探测调度器。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 11:58
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class NanaCatalogSyncScheduler {

    /** 业务持久化仓储。 */
    private final PersistenceRepository repository;
    /** 官方目录同步服务。 */
    private final NanaCatalogSyncService syncService;
    /** 防止同实例定时任务重入。 */
    private final AtomicBoolean syncing = new AtomicBoolean();

    /**
     * 每分钟检查所有官方渠道，按各自配置的探测间隔执行轻量版本探测与同步。
     */
    @Scheduled(fixedDelay = 60000)
    public void pollOfficialChannels() {
        if (!syncing.compareAndSet(false, true)) {
            return;
        }
        OffsetDateTime now = OffsetDateTime.now();
        repository.listEnabledOfficialChannels()
                .filter(channel -> isDueForSync(channel, now))
                .concatMap(channel -> syncService.syncChannel(channel.getChannelId(), false)
                        .onErrorResume(error -> {
                            log.error("定时探测官方渠道失败: channelId={}", channel.getChannelId(), error);
                            return Mono.empty();
                        }))
                .doFinally(signal -> syncing.set(false))
                .subscribe(ignored -> { }, error -> log.error("官方渠道定时同步任务异常", error));
    }

    private static boolean isDueForSync(PersistenceRecords.UserAiChannelRecord channel, OffsetDateTime now) {
        if (channel.getLastSyncedAt() == null) {
            return true;
        }
        int intervalMinutes = channel.getSyncIntervalMinutes() == null || channel.getSyncIntervalMinutes() < 1
                ? NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES
                : channel.getSyncIntervalMinutes();
        return Duration.between(channel.getLastSyncedAt(), now).toMinutes() >= intervalMinutes;
    }
}
