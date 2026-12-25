package com.novanovastudio.service;

import java.time.OffsetDateTime;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import reactor.core.publisher.Mono;

/**
 * 平台运行时设置的轮询基类：启动时加载一次，之后每 5 秒从数据库刷新，让各实例看到管理后台的修改。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 00:00
 */
@Slf4j
public abstract class PolledSettingsService {

    /** 已应用到本进程的设置更新时间，避免较旧的刷新覆盖较新的保存。 */
    private OffsetDateTime appliedAt;

    /**
     * 设置名称，用于日志。
     *
     * @return String 设置名称
     */
    protected abstract String settingsName();

    /**
     * 读取数据库设置并应用到当前进程，没有记录时返回空。
     *
     * @return Mono&lt;?&gt; 读取并应用的结果
     */
    protected abstract Mono<?> loadAndApply();

    /**
     * 应用启动后立即加载设置。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void loadOnStartup() {
        refresh().subscribe();
    }

    /**
     * 定期刷新，让其他实例看到管理后台的修改。
     *
     * @return Mono&lt;Void&gt; 刷新完成
     */
    @Scheduled(fixedDelay = 5000, initialDelay = 5000)
    public Mono<Void> refresh() {
        return loadAndApply()
                .switchIfEmpty(Mono.defer(() -> {
                    log.error("{}不存在", settingsName());
                    return Mono.empty();
                }))
                .then()
                .onErrorResume(error -> {
                    log.error("读取{}失败", settingsName(), error);
                    return Mono.empty();
                });
    }

    /**
     * 判断数据库快照是否比已应用的更旧，调用方需在 synchronized (this) 内使用。
     *
     * @param updatedAt OffsetDateTime 快照更新时间
     * @return boolean 更旧时为 true
     */
    protected final boolean isStale(OffsetDateTime updatedAt) {
        return appliedAt != null && updatedAt != null && updatedAt.isBefore(appliedAt);
    }

    /**
     * 记录已应用的快照更新时间，调用方需在 synchronized (this) 内使用。
     *
     * @param updatedAt OffsetDateTime 快照更新时间
     */
    protected final void markApplied(OffsetDateTime updatedAt) {
        if (updatedAt != null) {
            appliedAt = updatedAt;
        }
    }
}
