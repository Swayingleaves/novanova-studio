package com.novanovastudio.service;

import com.novanovastudio.service.TeamTaskScopeService;
import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.repository.NovelAdaptationJobRepository;
import com.novanovastudio.repository.StoryBibleRepository;
import com.novanovastudio.repository.WholeBookAdaptationRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.Disposable;
import reactor.core.Exceptions;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 逐集正文批量执行器：按集顺序生成场次与正文，按模式决定是否立即写入正式剧本。
 * <p>
 * 失败即停在当前分集，已成功的分集保留为唯一成功依据；续跑从缺失分集继续，
 * 取消或失败时未执行部分不扣费。任务运行中持续刷新进度，前端据此显示分集级进度。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-09 11:30
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class EpisodeBodiesRunner {

    /** 默认并发调用上限：LLM 生成并发、数据库落库串行。 */
    public static final int DEFAULT_CONCURRENCY = 3;
    /** 持久化任务的团队作用域恢复。 */
    private final TeamTaskScopeService teamTaskScopeService;
    /** 执行租约秒数。 */
    public static final int LEASE_SECONDS = 300;
    /** 失败原因最大长度。 */
    private static final int MAX_ERROR_LENGTH = 500;
    /** 当前正在运行的分集单元标识集合（按 jobId 索引）。 */
    private final Map<String, Set<String>> runningUnitsByJob = new ConcurrentHashMap<>();

    /** 任务仓储。 */
    private final NovelAdaptationJobRepository jobRepository;

    /** 快照与生成单元仓储。 */
    private final WholeBookAdaptationRepository repository;

    /** 故事知识库仓储，按分集读取已确认事实。 */
    private final StoryBibleRepository storyBibleRepository;

    /** 逐集正文业务服务。 */
    private final EpisodeBodiesService service;

    /** 剧本服务，用于读取生成基线的正式项目快照。 */
    private final ScriptService scriptService;

    /** 积分服务。 */
    private final CreditService creditService;

    /** 事务内提交失败状态。 */
    private final TransactionalOperator transactionalOperator;

    /**
     * 认领并执行一次正文批量任务，失败时记录原因并保留实际消耗。
     *
     * @param jobId String 任务标识
     * @return Mono&lt;Void&gt; 执行结果
     */
    public Mono<Void> process(String jobId) {
        return teamTaskScopeService.execute("novel_adaptation_jobs", jobId, () -> processInTeam(jobId));
    }

    /**
     * 读取指定任务当前正在执行中的分集单元标识集合。
     *
     * @param jobId String 任务标识
     * @return Set&lt;String&gt; 正在运行中的单元标识只读快照
     */
    public Set<String> runningUnitKeys(String jobId) {
        if (jobId == null || jobId.isBlank()) {
            return Set.of();
        }
        Set<String> active = runningUnitsByJob.get(jobId);
        return active == null || active.isEmpty() ? Set.of() : Set.copyOf(active);
    }

    private void markRunningUnit(String jobId, String unitKey) {
        if (jobId != null && unitKey != null) {
            runningUnitsByJob.computeIfAbsent(jobId, ignored -> ConcurrentHashMap.newKeySet()).add(unitKey);
        }
    }

    private void unmarkRunningUnit(String jobId, String unitKey) {
        if (jobId == null || unitKey == null) {
            return;
        }
        Set<String> active = runningUnitsByJob.get(jobId);
        if (active != null) {
            active.remove(unitKey);
        }
    }

    /**
     * 在原任务空间内执行业务，保留错误收尾与实际消耗。
     * @param jobId 任务标识
     * @return 执行完成信号
     */
    private Mono<Void> processInTeam(String jobId) {
        return jobRepository.claim(jobId, LEASE_SECONDS).flatMap(claimed -> {
            if (!claimed) return Mono.<Void>empty();
            Disposable renewal = Flux.interval(Duration.ofSeconds(LEASE_SECONDS / 3))
                    .concatMap(ignored -> jobRepository.renewLease(jobId, LEASE_SECONDS))
                    .subscribe(ignored -> { }, error -> log.warn("分集正文批量租约续期失败: jobId={}", jobId, error));
            return run(jobId)
                    .doFinally(signal -> {
                        runningUnitsByJob.remove(jobId);
                        renewal.dispose();
                    })
                    .onErrorResume(error -> handleFailure(jobId, error));
        });
    }

    /**
     * 以任务发起人身份执行，业务层通过 Reactor 上下文读取当前用户。
     *
     * @param jobId String 任务标识
     * @return Mono&lt;Void&gt; 执行结果
     */
    private Mono<Void> run(String jobId) {
        return jobRepository.find(jobId)
                .flatMap(job -> executePending(job)
                        // 生成与写入都要以任务发起人身份执行：队列线程没有 HTTP 会话，
                        // 不注入当前用户会在第一个需要鉴权的步骤以“请先登录”失败。
                        .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY,
                                new CurrentUser(job.userId(), "", "user", 1))));
    }

    /**
     * 顺序处理所有未完成分集，全部结束后把任务标记为完成。
     *
     * @param job Job 当前任务
     * @return Mono&lt;Void&gt; 执行结果
     */
    private Mono<Void> executePending(NovelAdaptationJobRepository.Job job) {
        String jobId = job.id();
        return repository.units(jobId).collectList()
                .flatMap(units -> {
                    List<WholeBookAdaptationRepository.Unit> bodies = units.stream()
                            .filter(unit -> EpisodeBodiesService.PHASE_BODIES.equals(unit.phase())).toList();
                    boolean apply = EpisodeBodiesService.MODE_APPLY.equals(job.settings().getString("mode"));
                    List<WholeBookAdaptationRepository.Unit> pending = bodies.stream()
                            .filter(unit -> !finished(unit, apply)).toList();
                    AtomicInteger processed = new AtomicInteger(bodies.size() - pending.size());
                    if (pending.isEmpty()) {
                        return completeJob(job, bodies.size());
                    }
                    // 事实快照在执行阶段一次读取：报价不为整本书上千条事实付出读取代价，
                    // 这里再按事件取舍把每集的上下文收敛到本集事实。
                    return storyBibleRepository.listConfirmedItems(job.projectId()).collectList()
                            .flatMap(facts -> {
                                Map<String, StoryBibleRepository.Item> factIndex = new LinkedHashMap<>();
                                facts.forEach(fact -> factIndex.put(fact.id(), fact));
                                Set<String> known = factIndex.keySet();
                                // 事件取舍结果属于已应用的规划任务：正文批量是独立任务，
                                // 按自己的 jobId 查规划单元永远为空，必须按项目回溯最近一次已应用的任务。
                                String billingReference = "token:episode_bodies:" + jobId + ":" + job.retryCount();
                                TokenUsageAccumulator jobAccumulator = new TokenUsageAccumulator();
                                AtomicBoolean batchFailed = new AtomicBoolean(false);
                                return repository.latestCompletedOutputs(job.projectId(),
                                                WholeBookAdaptationService.PHASE_PLANNING, "assignment")
                                        .collectList()
                                        .map(EpisodeBodiesPlanner::episodeFacts)
                                        .flatMap(assignments -> {
                                            // 黄金前 3 集决定漫剧留存，强制按集号升序串行执行并落库，确保 Ep2/Ep3 能读到前集终场正文；
                                            // 第 4 集起维持并发吞吐。
                                            List<WholeBookAdaptationRepository.Unit> sortedPending = new ArrayList<>(pending);
                                            sortedPending.sort(Comparator.comparingInt(u -> u.input().getIntValue("episodeNumber", Integer.MAX_VALUE)));
                                            List<WholeBookAdaptationRepository.Unit> headSerial = sortedPending.stream()
                                                    .filter(u -> u.input().getIntValue("episodeNumber", Integer.MAX_VALUE) <= 3)
                                                    .toList();
                                            List<WholeBookAdaptationRepository.Unit> tailConcurrent = sortedPending.stream()
                                                    .filter(u -> u.input().getIntValue("episodeNumber", Integer.MAX_VALUE) > 3)
                                                    .toList();
                                            Flux<Void> headFlux = Flux.fromIterable(headSerial)
                                                    .concatMap(unit -> {
                                                        if (batchFailed.get()) {
                                                            return Mono.empty();
                                                        }
                                                        return prepareUnit(job, unit, factIndex, assignments, known,
                                                                        jobAccumulator, billingReference)
                                                                .doOnError(ignored -> batchFailed.set(true))
                                                                .flatMap(prepared -> commitUnit(job, prepared, apply)
                                                                        .doOnError(ignored -> batchFailed.set(true))
                                                                        .then(Mono.defer(() -> jobRepository.progress(jobId,
                                                                                processed.incrementAndGet(), bodies.size()))));
                                                    });
                                            Flux<Void> tailFlux = Flux.fromIterable(tailConcurrent)
                                                    .flatMapDelayError(unit -> {
                                                        if (batchFailed.get()) {
                                                            return Mono.empty();
                                                        }
                                                        return prepareUnit(job, unit, factIndex, assignments, known,
                                                                        jobAccumulator, billingReference)
                                                                .doOnError(ignored -> batchFailed.set(true));
                                                    }, DEFAULT_CONCURRENCY, DEFAULT_CONCURRENCY)
                                                    .concatMap(prepared -> commitUnit(job, prepared, apply)
                                                            .doOnError(ignored -> batchFailed.set(true))
                                                            .then(Mono.defer(() -> jobRepository.progress(jobId,
                                                                    processed.incrementAndGet(), bodies.size()))));
                                            return headFlux.thenMany(tailFlux)
                                                    .then(Mono.defer(() -> completeJob(job, bodies.size())));
                                        });
                            });
                });
    }

    /**
     * 并发准备单集生成数据：若已有草稿直接复用，否则抓取目标快照并发起模型调用（不写入数据库）。
     */
    private Mono<PreparedUnit> prepareUnit(NovelAdaptationJobRepository.Job job,
                                           WholeBookAdaptationRepository.Unit unit,
                                           Map<String, StoryBibleRepository.Item> factIndex,
                                           Map<String, List<String>> assignments, Set<String> known,
                                           TokenUsageAccumulator jobAccumulator,
                                           String billingReference) {
        String existingDraftId = unit.output() == null ? null : unit.output().getString("draftId");
        String episodeId = unit.input().getString("episodeId");
        if (existingDraftId != null) {
            return ensureRunning(job.id())
                    .then(Mono.defer(() -> {
                        markRunningUnit(job.id(), unit.key());
                        return Mono.just(new PreparedUnit(unit, episodeId, existingDraftId, null, null, null));
                    }))
                    .doOnError(ignored -> unmarkRunningUnit(job.id(), unit.key()))
                    .doOnCancel(() -> unmarkRunningUnit(job.id(), unit.key()));
        }
        if (episodeId == null || episodeId.isBlank()) {
            return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "生成单元缺少目标分集，请重新发起"));
        }
        TokenUsageAccumulator unitAccumulator = new TokenUsageAccumulator(jobAccumulator);
        return ensureRunning(job.id())
                .then(Mono.defer(() -> {
                    markRunningUnit(job.id(), unit.key());
                    return scriptService.getProject(job.projectId())
                            .flatMap(project -> scriptService.getSnapshotForUser(
                                    job.userId(), job.projectId(), project.revision()))
                            .flatMap(snapshot -> {
                                List<String> factIds = service.factScope(assignments, known, episodeId);
                                com.novanovastudio.dto.ScriptDtos.EpisodeSummary[] adj =
                                        EpisodeWritingContextBuilder.findAdjacentSummaries(
                                                snapshot.project().episodes(), episodeId);
                                com.novanovastudio.dto.ScriptDtos.EpisodeDetail previousDetail = adj[0] == null
                                        ? null
                                        : snapshot.episodeDetails().stream()
                                                .filter(ep -> ep.episode().id().equals(adj[0].id()))
                                                .findFirst().orElse(null);
                                // 仅对本集前 12 条有依据事实拉取最多 3 条原著引文，控制查询耗时与上下文体量。
                                List<String> evidenceTargetIds = factIds.stream().limit(12).toList();
                                Mono<Map<String, List<com.novanovastudio.dto.StoryBibleDtos.Evidence>>> evidencesMono =
                                        evidenceTargetIds.isEmpty()
                                                ? Mono.just(Map.of())
                                                : Flux.fromIterable(evidenceTargetIds)
                                                        .concatMap(fid -> {
                                                            StoryBibleRepository.Item item = factIndex.get(fid);
                                                            String name = item == null ? "" : item.name();
                                                            return storyBibleRepository.listEvidences(fid, 3)
                                                                    .collectList()
                                                                    .map(list -> Map.entry(name, list));
                                                        })
                                                        .collectList()
                                                        .map(entries -> {
                                                            Map<String, List<com.novanovastudio.dto.StoryBibleDtos.Evidence>> map = new LinkedHashMap<>();
                                                            for (var entry : entries) {
                                                                if (!entry.getKey().isEmpty() && !entry.getValue().isEmpty()) {
                                                                    map.computeIfAbsent(entry.getKey(), ignored -> new ArrayList<>())
                                                                            .addAll(entry.getValue());
                                                                }
                                                            }
                                                            return map;
                                                        });
                                return evidencesMono.flatMap(evidences -> {
                                    JSONObject sourceSnapshot = scriptService.targetSnapshot(snapshot, "episode", episodeId);
                                    Map<String, Object> bodyInput = service.bodyInput(job, snapshot, episodeId,
                                            factIds, factIndex, previousDetail, evidences);
                                    return service.generateBodyData(job, episodeId, bodyInput,
                                                    unitAccumulator, billingReference)
                                            .map(data -> new PreparedUnit(unit, episodeId, null, data,
                                                    sourceSnapshot, unitAccumulator));
                                });
                            })
                            .doOnError(ignored -> unmarkRunningUnit(job.id(), unit.key()))
                            .doOnCancel(() -> unmarkRunningUnit(job.id(), unit.key()));
                }));
    }

    /**
     * 串行提交单集草稿与正式剧本写回，避免多集并发递增项目修订号引起冲突。
     */
    private Mono<Void> commitUnit(NovelAdaptationJobRepository.Job job, PreparedUnit prepared, boolean apply) {
        return ensureRunning(job.id())
                .then(Mono.defer(() -> {
                    if (prepared.existingDraftId() != null) {
                        return (apply ? service.applyDraft(job, prepared.existingDraftId()) : Mono.<Void>empty())
                                .then(Mono.defer(() -> repository.markApplied(job.id(), prepared.unit())))
                                .then();
                    }
                    return service.saveBodyDraft(job, prepared.episodeId(), prepared.draftData(),
                                    prepared.sourceSnapshot())
                            .flatMap(draftId -> finishUnit(job, prepared.unit(), draftId,
                                    toUsageJson(prepared.unitAccumulator().snapshot())));
                }))
                .doFinally(signal -> unmarkRunningUnit(job.id(), prepared.unit().key()));
    }

    private record PreparedUnit(WholeBookAdaptationRepository.Unit unit, String episodeId, String existingDraftId,
                                JSONObject draftData, JSONObject sourceSnapshot,
                                TokenUsageAccumulator unitAccumulator) { }

    /**
     * 按模式处理生成结果：先保存生成产出与单集消耗快照，再按模式写入正式剧本，最后才标记完成。
     * <p>
     * 标记完成必须放在写入之后：完成标记是续跑的唯一依据，先标记会让中断在两步之间时，
     * 该集被当成已完成而永远不会写回正式剧本。只出草稿模式没有写入步骤，生成成功即完成。
     *
     * @param job     Job 当前任务
     * @param unit    Unit 当前分集单元
     * @param draftId String 草稿标识
     * @param usage   JSONObject 单集 Token/积分消耗快照
     * @return Mono&lt;Void&gt; 处理结果
     */
    private Mono<Void> finishUnit(NovelAdaptationJobRepository.Job job,
                                  WholeBookAdaptationRepository.Unit unit, String draftId, JSONObject usage) {
        return repository.generate(job.id(), unit, draftId, usage)
                .flatMap(saved -> saved ? Mono.just(draftId)
                        : Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "任务已结束，本次生成结果未结算")))
                .then(Mono.defer(() -> EpisodeBodiesService.MODE_APPLY.equals(job.settings().getString("mode"))
                        ? service.applyDraft(job, draftId) : Mono.<Void>empty()))
                .then(Mono.defer(() -> repository.markApplied(job.id(), unit)))
                .then();
    }

    private JSONObject toUsageJson(TokenUsageSummary usage) {
        if (usage == null) return null;
        boolean hasUsage = usage.totalTokens() > 0
                || (usage.consumedCredits() != null && usage.consumedCredits().compareTo(BigDecimal.ZERO) > 0);
        if (!hasUsage) return null;
        return JSONObject.of(
                "consumedCredits", CreditAmounts.of(usage.consumedCredits()),
                "inputTokens", usage.inputTokens(),
                "outputTokens", usage.outputTokens(),
                "totalTokens", usage.totalTokens(),
                "callCount", usage.callCount());
    }

    /** 全部单元成功后结束任务。 */
    private Mono<Void> completeJob(NovelAdaptationJobRepository.Job job, int total) {
        return jobRepository.finish(job.id(), "completed", "", total)
                .doOnNext(done -> log.info("分集正文批量已完成: jobId={}, episodes={}", job.id(), total))
                .then();
    }

    /** 确认任务仍在运行，取消后立即中断当前阶段。 */
    private Mono<Void> ensureRunning(String jobId) {
        return jobRepository.status(jobId)
                .flatMap(status -> "running".equals(status) ? Mono.<Void>empty()
                        : Mono.error(new CanceledException()));
    }

    /** 单元是否已真正完成：只出草稿时生成即完成，立即写入时还要求已写回正式剧本。 */
    private boolean finished(WholeBookAdaptationRepository.Unit unit, boolean apply) {
        return unit.output() != null && (!apply || unit.completedAt() != null);
    }

    /**
     * 记录失败原因；已发生的Token扣费已在调用完成时实时结算，不再整单或按集退款。
     *
     * @param jobId String 任务标识
     * @param error Throwable 失败原因
     * @return Mono&lt;Void&gt; 处理结果
     */
    private Mono<Void> handleFailure(String jobId, Throwable error) {
        Throwable primary = unwrapPrimaryError(error);
        if (primary instanceof CanceledException) return Mono.empty();
        log.error("分集正文批量执行失败: jobId={}", jobId, primary);
        return jobRepository.find(jobId).flatMap(job -> {
            if (!"running".equals(job.status())) return Mono.<Void>empty();
            String message = truncate(primary.getMessage() == null
                    ? primary.getClass().getSimpleName() : primary.getMessage());
            return repository.units(jobId).collectList()
                    .flatMap(allUnits -> {
                        boolean apply = EpisodeBodiesService.MODE_APPLY.equals(job.settings().getString("mode"));
                        int done = (int) allUnits.stream()
                                .filter(unit -> EpisodeBodiesService.PHASE_BODIES.equals(unit.phase()))
                                .filter(unit -> finished(unit, apply))
                                .count();
                        return jobRepository.finish(jobId, "failed", message, done).then();
                    });
        });
    }

    /** 从并发 delayError 汇总异常中提取真实主异常。 */
    private Throwable unwrapPrimaryError(Throwable error) {
        if (error == null || !Exceptions.isMultiple(error)) {
            return error;
        }
        List<Throwable> suppressed = Exceptions.unwrapMultiple(error);
        for (Throwable item : suppressed) {
            if (!(item instanceof CanceledException)) {
                return item;
            }
        }
        return suppressed.isEmpty() ? error : suppressed.getFirst();
    }

    /** 截断失败原因，避免超出列长度。 */
    private String truncate(String message) {
        return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH);
    }

    /** 用户主动取消时抛出的内部控制信号。 */
    private static final class CanceledException extends RuntimeException {
        /** 使用固定原因创建取消信号。 */
        private CanceledException() { super("分集正文批量任务已中止"); }
    }
}
