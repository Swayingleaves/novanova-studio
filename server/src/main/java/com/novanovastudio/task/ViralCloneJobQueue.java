package com.novanovastudio.task;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.service.ViralCloneWorkflowRunner;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻工作流后台队列：复用 Redis 模型限流队列，由数据库状态与租约保证断点续跑。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:35:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ViralCloneJobQueue {

    private static final String QUEUE_ID = "viral-clone:default";
    private static final int CONCURRENCY = 3;
    /** 单用户同时进入全局活跃队列的批量变体上限，防止单批次打满全站 3 槽位。 */
    public static final int MAX_ACTIVE_PER_USER = 2;

    private final ModelTaskQueue modelTaskQueue;
    private final ViralCloneRepository repository;
    private final ViralCloneWorkflowRunner runner;
    private final NovanovaProperties properties;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private Disposable recoverySubscription;

    /**
     * 将爆款复刻任务加入后台执行队列并尝试调度。
     *
     * @param jobId String 任务标识
     * @return Mono<Void> 入队完成信号
     */
    public Mono<Void> enqueue(String jobId) {
        return modelTaskQueue.updateRequestConcurrency(QUEUE_ID, CONCURRENCY)
                .then(modelTaskQueue.enqueue(QUEUE_ID, jobId))
                .then(dispatch());
    }

    /**
     * 应用启动后每分钟扫描一次租约过期或可晋升的批量排队任务并补发入队。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        recoverySubscription = Flux.interval(Duration.ofSeconds(15), Duration.ofMinutes(1))
                .concatMap(ignored -> promoteQueuedBatchJobs()
                        .thenMany(repository.listRecoverableJobIds())
                        .concatMap(this::enqueue)
                        .onErrorResume(error -> {
                            log.error("补发爆款复刻任务失败", error);
                            return Mono.empty();
                        }))
                .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true))
                .subscribe();
    }

    /**
     * 按单用户活跃上限晋升等待中的 batchQueued 任务入队。
     *
     * @return Mono<Void> 晋升完成信号
     */
    public Mono<Void> promoteQueuedBatchJobs() {
        return repository.listPromotableBatchQueuedJobIds()
                .concatMap(jobId -> repository.promoteBatchQueuedJob(jobId)
                        .filter(Boolean::booleanValue)
                        .flatMap(ignored -> enqueue(jobId)))
                .onErrorResume(error -> {
                    log.warn("晋升批量复刻排队任务失败", error);
                    return Mono.empty();
                })
                .then();
    }

    /**
     * 关闭定时扫描和虚拟线程池。
     */
    @PreDestroy
    public void stop() {
        if (recoverySubscription != null) {
            recoverySubscription.dispose();
        }
        executor.shutdownNow();
    }

    private Mono<Void> dispatch() {
        return modelTaskQueue.claimAvailable(QUEUE_ID)
                .doOnNext(jobId -> executor.submit(() -> execute(jobId)))
                .then();
    }

    private void execute(String jobId) {
        int renewSeconds = Math.max(5, properties.getAi().getTask().getLockRenewSeconds());
        Disposable renewal = Flux.interval(Duration.ofSeconds(renewSeconds))
                .flatMap(ignored -> modelTaskQueue.renewActiveTask(QUEUE_ID, jobId))
                .subscribe(ignored -> {}, error -> log.error("爆款复刻队列名额续期失败: jobId={}", jobId, error));
        try {
            runner.process(jobId)
                    .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true))
                    .block();
        } catch (Exception ex) {
            log.error("执行爆款复刻任务异常: jobId={}", jobId, ex);
        } finally {
            renewal.dispose();
            modelTaskQueue.releaseActiveTask(QUEUE_ID, jobId)
                    .then(promoteQueuedBatchJobs())
                    .then(dispatch())
                    .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true))
                    .subscribe(ignored -> {}, error -> log.error("爆款复刻队列补位失败: jobId={}", jobId, error));
        }
    }
}
