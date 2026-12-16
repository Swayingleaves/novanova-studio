package com.novanovastudio.task;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.service.AiTaskService;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        AiTaskExecutionRunner.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  受Redis任务锁保护的AI任务执行器
 * @createTime   2026-08-10 00:00:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class AiTaskExecutionRunner {

    /** 停机时单把锁同步释放的最大等待时长 */
    private static final Duration SHUTDOWN_RELEASE_TIMEOUT = Duration.ofSeconds(3);

    /** Redis任务锁 */
    private final RedisTaskLock taskLock;

    /** AI任务服务提供器 */
    private final ObjectProvider<AiTaskService> aiTaskServiceProvider;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 是否进入停机流程 */
    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);

    /** 当前进程持有的活跃任务锁，用于在 Redis 停机前同步释放 */
    private final Map<String, ActiveLock> activeLocks = new ConcurrentHashMap<>();

    /**
     * 在 Spring 关闭 Redis 连接之前，先停止所有续期并同步释放本实例持有的任务锁，
     * 确保服务重启后能立刻恢复轮询而无需等待锁 TTL（默认 300s）过期。
     */
    @EventListener(ContextClosedEvent.class)
    public void releaseActiveLocksOnShutdown() {
        shuttingDown.set(true);
        if (activeLocks.isEmpty()) {
            return;
        }
        log.info("服务关闭前同步释放活跃AI任务锁: count={}", activeLocks.size());
        for (String taskId : activeLocks.keySet().toArray(String[]::new)) {
            ActiveLock active = activeLocks.remove(taskId);
            if (active == null) {
                continue;
            }
            active.renewDisposable().dispose();
            try {
                taskLock.release(taskId, active.lockValue()).block(SHUTDOWN_RELEASE_TIMEOUT);
            } catch (Exception exception) {
                log.warn("服务关闭时释放AI任务锁失败: taskId={}, message={}", taskId, exception.getMessage());
            }
        }
    }

    /**
     * 执行指定任务，并保证多实例下仅有一个执行器实际执行。
     *
     * @param executorName String 执行器名称
     * @param taskId String 任务ID
     * @return Mono<Void> 执行结果
     */
    public Mono<Void> execute(String executorName, String taskId) {
        String lockValue = taskLock.newLockValue(executorName);
        return taskLock.tryLock(taskId, lockValue)
                .flatMap(locked -> {
                    if (!Boolean.TRUE.equals(locked)) {
                        log.info("跳过AI任务执行: taskId={}, reason={}", taskId, "未获取到锁");
                        return Mono.empty();
                    }
                    Disposable renewDisposable = Flux.interval(Duration.ofSeconds(properties.getAi().getTask().getLockRenewSeconds()))
                            .flatMap(ignored -> taskLock.renew(taskId, lockValue))
                            .doOnNext(renewed -> {
                                if (!Boolean.TRUE.equals(renewed)) {
                                    log.info("AI任务锁续期未生效: taskId={}", taskId);
                                }
                            })
                            .contextWrite(context -> MappedDiagnosticContext.withValues(context, Map.of(MappedDiagnosticContext.TASK_ID, taskId)))
                            .subscribe();
                    ActiveLock activeLock = new ActiveLock(lockValue, renewDisposable);
                    activeLocks.put(taskId, activeLock);
                    return aiTaskServiceProvider.getObject().executeQueuedTask(taskId)
                            .doFinally(signal -> {
                                renewDisposable.dispose();
                                // 正常结束时由本链路释放；停机期间由 releaseActiveLocksOnShutdown 统一同步释放，避免竞态漏释放。
                                if (!shuttingDown.get() && activeLocks.remove(taskId, activeLock)) {
                                    taskLock.release(taskId, lockValue)
                                            .onErrorResume(exception -> {
                                                log.error("释放AI任务锁失败: taskId={}", taskId, exception);
                                                return Mono.empty();
                                            })
                                            .contextWrite(context -> MappedDiagnosticContext.withValues(context, Map.of(MappedDiagnosticContext.TASK_ID, taskId)))
                                            .subscribe();
                                }
                            });
                })
                .contextWrite(context -> MappedDiagnosticContext.withValues(context, Map.of(MappedDiagnosticContext.TASK_ID, taskId)));
    }

    /** 记录本实例持有的单条任务锁及其续期句柄。 */
    private record ActiveLock(String lockValue, Disposable renewDisposable) {
    }
}
