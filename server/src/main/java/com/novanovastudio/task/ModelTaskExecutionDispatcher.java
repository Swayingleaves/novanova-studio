package com.novanovastudio.task;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.repository.PersistenceRepository;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        ModelTaskExecutionDispatcher.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  按模型并发数调度AI任务执行
 * @createTime   2026-08-10 00:00:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ModelTaskExecutionDispatcher {

    /** 停机时单个模型名额同步释放的最大等待时长 */
    private static final Duration SHUTDOWN_RELEASE_TIMEOUT = Duration.ofSeconds(3);

    /** 模型任务队列 */
    private final ModelTaskQueue modelTaskQueue;

    /** AI任务执行器 */
    private final AiTaskExecutionRunner taskExecutionRunner;

    /** 持久化仓储 */
    private final PersistenceRepository persistenceRepository;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 虚拟线程执行器 */
    private ExecutorService executorService;

    /** 是否进入停机流程 */
    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);

    /** 当前进程占用的模型并发名额，停机前同步释放 */
    private final Map<String, ActiveSlot> activeSlots = new ConcurrentHashMap<>();

    /**
     * 初始化模型任务执行器。
     */
    @PostConstruct
    public void start() {
        shuttingDown.set(false);
        executorService = Executors.newVirtualThreadPerTaskExecutor();
    }

    /**
     * 在 Spring 停止 Redis 连接前中断当前模型任务并同步释放占用的并发名额。
     */
    @EventListener(ContextClosedEvent.class)
    public void onShutdown() {
        if (!shuttingDown.compareAndSet(false, true)) {
            return;
        }
        if (executorService != null) {
            executorService.shutdownNow();
        }
        if (activeSlots.isEmpty()) {
            return;
        }
        log.info("服务关闭前同步释放活跃模型任务名额: count={}", activeSlots.size());
        for (String taskId : activeSlots.keySet().toArray(String[]::new)) {
            ActiveSlot slot = activeSlots.remove(taskId);
            if (slot == null) {
                continue;
            }
            if (slot.renewDisposable() != null) {
                slot.renewDisposable().dispose();
            }
            try {
                modelTaskQueue.releaseActiveTask(slot.modelConfigId(), taskId).block(SHUTDOWN_RELEASE_TIMEOUT);
            } catch (Exception exception) {
                log.warn("服务关闭时释放模型任务名额失败: modelConfigId={}, taskId={}, message={}",
                        slot.modelConfigId(), taskId, exception.getMessage());
            }
        }
    }

    /**
     * 停止模型任务执行器。
     */
    @PreDestroy
    public void stop() {
        onShutdown();
        if (executorService != null) {
            executorService.close();
        }
    }

    /**
     * 按当前数据库配置将任务写入模型队列。
     *
     * @param modelConfigId String 模型配置ID
     * @param taskId String 任务ID
     * @return Mono<Void> 入队和调度结果
     */
    public Mono<Void> enqueue(String modelConfigId, String taskId) {
        return currentRequestConcurrency(modelConfigId)
                .flatMap(requestConcurrency -> modelTaskQueue.initializeRequestConcurrency(modelConfigId, requestConcurrency)
                        .then(modelTaskQueue.enqueue(modelConfigId, taskId))
                        .then(dispatchAvailable(modelConfigId)));
    }

    /**
     * 使用数据库中更新后的并发数重新调度等待任务。
     *
     * @param modelConfigId String 模型配置ID
     * @return Mono<Void> 调度结果
     */
    public Mono<Void> refresh(String modelConfigId) {
        return currentRequestConcurrency(modelConfigId)
                .flatMap(requestConcurrency -> modelTaskQueue.updateRequestConcurrency(modelConfigId, requestConcurrency)
                        .then(dispatchAvailable(modelConfigId)));
    }

    /**
     * 领取当前模型可执行的全部任务并提交给虚拟线程。
     *
     * @param modelConfigId String 模型配置ID
     * @return Mono<Void> 调度结果
     */
    private Mono<Void> dispatchAvailable(String modelConfigId) {
        return modelTaskQueue.claimAvailable(modelConfigId)
                .doOnNext(taskId -> submit(modelConfigId, taskId))
                .then();
    }

    /**
     * 将已领取的模型任务提交到虚拟线程。
     *
     * @param modelConfigId String 模型配置ID
     * @param taskId String 任务ID
     */
    private void submit(String modelConfigId, String taskId) {
        try {
            executorService.submit(() -> {
                // 补位任务可能属于其他用户，虚拟线程只接收当前领取的任务标识。
                try (var ignored = MappedDiagnosticContext.open(Map.of(MappedDiagnosticContext.TASK_ID, taskId))) {
                    executeClaimedTask(modelConfigId, taskId);
                }
            });
        } catch (RuntimeException exception) {
            log.error("提交模型任务执行失败: modelConfigId={}, taskId={}", modelConfigId, taskId, exception);
            modelTaskQueue.releaseActiveTask(modelConfigId, taskId)
                    // 提交线程失败时任务已从等待队列移出，必须放回队列，避免任务永久停留在pending状态。
                    .then(modelTaskQueue.enqueue(modelConfigId, taskId))
                    .doOnSuccess(ignored -> log.info("提交失败的模型任务已回到等待队列: modelConfigId={}, taskId={}", modelConfigId, taskId))
                    .subscribe(
                            ignored -> {
                            },
                            releaseException -> log.error("提交失败后恢复模型任务队列失败: modelConfigId={}, taskId={}", modelConfigId, taskId, releaseException)
                    );
        }
    }

    /**
     * 执行已领取的模型任务，并在结束后释放名额。
     *
     * @param modelConfigId String 模型配置ID
     * @param taskId String 任务ID
     */
    private void executeClaimedTask(String modelConfigId, String taskId) {
        Disposable renewDisposable = null;
        ActiveSlot activeSlot = null;
        try {
            renewDisposable = Flux.interval(Duration.ofSeconds(properties.getAi().getTask().getLockRenewSeconds()))
                    .flatMap(ignored -> modelTaskQueue.renewActiveTask(modelConfigId, taskId))
                    .doOnNext(renewed -> {
                        if (!Boolean.TRUE.equals(renewed)) {
                            log.info("模型任务名额续期未生效: modelConfigId={}, taskId={}", modelConfigId, taskId);
                        }
                    })
                    .contextCapture()
                    .subscribe();
            activeSlot = new ActiveSlot(modelConfigId, renewDisposable);
            activeSlots.put(taskId, activeSlot);
            taskExecutionRunner.execute("model-" + modelConfigId, taskId)
                    .block();
        } catch (Exception exception) {
            if (shuttingDown.get()) {
                log.info("服务关闭中断模型任务，保留状态待重启恢复: modelConfigId={}, taskId={}", modelConfigId, taskId);
            } else {
                log.error("执行模型任务失败: modelConfigId={}, taskId={}", modelConfigId, taskId, exception);
            }
        } finally {
            if (renewDisposable != null) {
                renewDisposable.dispose();
            }
            // 正常结束时由本线程释放名额并补位；停机期间由 onShutdown 统一同步释放，避免并发竞争漏释放。
            if (!shuttingDown.get() && (activeSlot == null || activeSlots.remove(taskId, activeSlot))) {
                releaseAndDispatchNext(modelConfigId, taskId);
            }
        }
    }

    /** 记录本实例占用的单个模型任务并发名额及其续期句柄。 */
    private record ActiveSlot(String modelConfigId, Disposable renewDisposable) {
    }

    /**
     * 释放任务名额并按当前配置补位等待任务。
     *
     * @param modelConfigId String 模型配置ID
     * @param taskId String 任务ID
     */
    private void releaseAndDispatchNext(String modelConfigId, String taskId) {
        modelTaskQueue.releaseActiveTask(modelConfigId, taskId)
                .then(dispatchAvailable(modelConfigId))
                .subscribe(
                        ignored -> {
                        },
                        exception -> log.error("补位模型任务失败: modelConfigId={}, taskId={}", modelConfigId, taskId, exception)
                );
    }

    /**
     * 查询当前模型同时并发数。
     *
     * @param modelConfigId String 模型配置ID
     * @return Mono<Integer> 模型同时并发数
     */
    private Mono<Integer> currentRequestConcurrency(String modelConfigId) {
        return persistenceRepository.getPlatformModelRequestConcurrency(modelConfigId)
                .filter(value -> value != null && value > 0)
                .switchIfEmpty(Mono.error(new IllegalStateException("模型配置不存在或并发数不合法: " + modelConfigId)))
                .contextWrite(context -> context.put(com.novanovastudio.security.TeamScope.SYSTEM_KEY, true));
    }
}
