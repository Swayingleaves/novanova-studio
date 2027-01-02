package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.context.ContextView;

/**
 * 漫剧异步耗时操作编排服务：支持后台异步执行 AI 拆分镜头与批量/单镜提示词合成，
 * 完整继承外层 HTTP 请求 Reactor Context（含 TeamScope 与鉴权上下文），
 * 实时推送逐项进度与流式思考/输出日志，并在终结时自动写入可折叠历史卡片。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 00:35
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ComicDramaOperationService {

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 漫剧仓储。 */
    private final ComicDramaRepository repository;

    /** 漫剧业务服务。 */
    private final ComicDramaService comicDramaService;

    /** 漫剧助手服务（复用项目会话绑定）。 */
    private final ComicDramaAgentService agentService;

    /** 分镜 Agent 服务。 */
    private final StoryboardAgentService storyboardAgentService;

    /** 会话持久化服务。 */
    private final AgentSessionService sessionService;

    /** 异步操作内存注册表。 */
    private final ComicDramaOperationRegistry operationRegistry;

    /** 应用配置。 */
    private final NovanovaProperties properties;

    /**
     * 异步启动 AI 拆分镜头草稿生成：在外层捕获 HTTP 请求 Reactor Context 传入后台，
     * 取消时不生成不完整草稿。
     */
    public Mono<ComicDramaDtos.AsyncOperationStartResponse> startGenerateShotDraft(
            ComicDramaDtos.GenerateShotDraftRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "生成镜头草稿前必须明确确认费用"));
        }
        String episodeId = StringUtils.hasText(request.episodeId()) ? request.episodeId().trim() : null;
        String sceneId = StringUtils.hasText(request.sceneId()) ? request.sceneId().trim() : null;
        return Mono.deferContextual(requestCtx ->
                currentUserProvider.currentUserId().flatMap(userId ->
                        repository.getProject(userId, request.projectId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                                .flatMap(project -> repository.validateShotSourceReferences(request.projectId(), episodeId, sceneId)
                                        .flatMap(valid -> valid ? Mono.empty()
                                                : Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "未找到可拆分的剧本范围")))
                                        .then(ComicDramaService.loadEnrichedShotScenes(repository, request.projectId(), episodeId, sceneId))
                                        .zipWith(agentService.ensureSessionIdForOperation(userId, request.projectId()))
                                        .flatMap(tuple -> {
                                            List<ComicDramaRepository.SceneGenerationSource> scenes = tuple.getT1();
                                            String sessionId = tuple.getT2();
                                            ComicDramaShotBreakdownPlanner.BreakdownPlan plan =
                                                    ComicDramaShotBreakdownPlanner.buildPlan(scenes, request);
                                            List<ComicDramaDtos.OperationItemSnapshot> initialItems =
                                                    buildSplitInitialItems(plan, scenes);
                                            String operationId = UUID.randomUUID().toString();
                                            boolean singleMerged = plan.segments().size() == 1
                                                    && !initialItems.getFirst().name().startsWith("第");
                                            String title = plan.segments().size() == 1
                                                    ? (singleMerged ? "正在拆分镜头" : "正在拆分镜头（" + initialItems.getFirst().name() + "）")
                                                    : "正在拆分镜头（共 " + plan.segments().size() + " 场）";
                                            ComicDramaOperationRegistry.OperationHandle handle = operationRegistry.register(
                                                    userId, request.projectId(), sessionId, operationId,
                                                    "splitShots", title, request.model(), initialItems, episodeId);
                                            launchSplitShotsBackground(
                                                    userId, sessionId, operationId, project, plan, request, handle, requestCtx);
                                            return Mono.just(new ComicDramaDtos.AsyncOperationStartResponse(
                                                    operationId, sessionId, handle.snapshot()));
                                        }))));
    }

    /**
     * 异步启动批量或单镜最终提示词合成：防止同项目并发重复启动双倍扣费，
     * 单次预加载资产/参考图/模型客户端并共享 billingReference；
     * 中途取消或余额不足时保留已完成镜头并落库采用。
     */
    public Mono<ComicDramaDtos.AsyncOperationStartResponse> startComposePrompts(
            ComicDramaDtos.ComposePromptsRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "合成提示词前必须明确确认费用"));
        }
        List<String> shotIds = request.shotIds().stream().distinct().toList();
        if (shotIds.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "请至少选择一个镜头"));
        }
        return Mono.deferContextual(requestCtx ->
                currentUserProvider.currentUserId().flatMap(userId ->
                        repository.getProject(userId, request.projectId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                                .flatMap(project -> {
                                    if (operationRegistry.hasActiveOperation(userId, request.projectId(), "composePrompts")) {
                                        return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT,
                                                "当前项目已有正在执行的提示词合成任务，请等待完成或先取消后再试"));
                                    }
                                    if (project.revision() != request.expectedRevision()) {
                                        return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT,
                                                "数据已更新，请刷新后重试"));
                                    }
                                    return Mono.zip(
                                                    repository.getSettings(request.projectId()),
                                                    repository.listShots(request.projectId(), null, null).collectList(),
                                                    agentService.ensureSessionIdForOperation(userId, request.projectId()))
                                            .flatMap(tuple -> {
                                                ComicDramaDtos.ProductionSettings settings = tuple.getT1();
                                                List<ComicDramaDtos.Shot> allOrderedShots = tuple.getT2().stream()
                                                        .sorted(java.util.Comparator.comparingInt(ComicDramaDtos.Shot::sortOrder))
                                                        .toList();
                                                Map<String, ComicDramaDtos.Shot> shotById = new LinkedHashMap<>();
                                                allOrderedShots.forEach(shot -> shotById.put(shot.id(), shot));
                                                List<ComicDramaDtos.Shot> targets = shotIds.stream().map(shotById::get).toList();
                                                if (targets.stream().anyMatch(Objects::isNull)) {
                                                    return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND,
                                                            "部分镜头不存在或已删除"));
                                                }
                                                Mono<List<ComicDramaDtos.Shot>> effectiveTargetsMono = Boolean.TRUE.equals(request.skipUnchanged())
                                                        ? repository.listPromptVersions(request.projectId(), null).collectList()
                                                                .flatMap(allPrompts -> {
                                                                    Map<String, ComicDramaDtos.PromptVersion> adoptedByShot = new LinkedHashMap<>();
                                                                    for (ComicDramaDtos.PromptVersion pv : allPrompts) {
                                                                        if (!"adopted".equals(pv.status())) continue;
                                                                        ComicDramaDtos.PromptVersion cur = adoptedByShot.get(pv.shotId());
                                                                        if (cur == null || pv.versionNumber() > cur.versionNumber()) {
                                                                            adoptedByShot.put(pv.shotId(), pv);
                                                                        }
                                                                    }
                                                                    return comicDramaService.findMissingOrStalePromptShotIds(
                                                                                    request.projectId(), targets, settings, adoptedByShot)
                                                                            .map(needIds -> {
                                                                                java.util.Set<String> needSet = new java.util.HashSet<>(needIds);
                                                                                return targets.stream().filter(s -> needSet.contains(s.id())).toList();
                                                                            });
                                                                })
                                                        : Mono.just(targets);
                                                return effectiveTargetsMono.flatMap(effectiveTargets -> {
                                                    if (effectiveTargets.isEmpty()) {
                                                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                                                "所选镜头的提示词均已是最新版本，无需重复合成"));
                                                    }
                                                    return comicDramaService.prepareComposeBatchContext(
                                                                    request.projectId(), request.model(), effectiveTargets, allOrderedShots)
                                                            .flatMap(batchCtx -> {
                                                                Mono<Map<String, String>> existingPromptsMono =
                                                                        "refine".equalsIgnoreCase(request.mode())
                                                                                ? repository.listPromptVersions(request.projectId(), null).collectList()
                                                                                        .map(list -> {
                                                                                            Map<String, ComicDramaDtos.PromptVersion> latest = new LinkedHashMap<>();
                                                                                            for (ComicDramaDtos.PromptVersion pv : list) {
                                                                                                if (!"adopted".equals(pv.status())) continue;
                                                                                                ComicDramaDtos.PromptVersion cur = latest.get(pv.shotId());
                                                                                                if (cur == null || pv.versionNumber() > cur.versionNumber()) {
                                                                                                    latest.put(pv.shotId(), pv);
                                                                                                }
                                                                                            }
                                                                                            Map<String, String> bodies = new LinkedHashMap<>();
                                                                                            latest.forEach((sid, pv) -> bodies.put(sid, ComicDramaPromptReferences.body(pv)));
                                                                                            return bodies;
                                                                                        })
                                                                                : Mono.just(Map.of());
                                                                return existingPromptsMono.map(existingPrompts -> {
                                                                    List<ComicDramaDtos.OperationItemSnapshot> initialItems =
                                                                            buildComposeInitialItems(effectiveTargets);
                                                                    String operationId = UUID.randomUUID().toString();
                                                                    String title = effectiveTargets.size() == 1
                                                                            ? "正在" + ("refine".equalsIgnoreCase(request.mode()) ? "精修" : "合成")
                                                                                    + "镜头 #" + effectiveTargets.getFirst().shotNumber() + " 最终提示词"
                                                                            : "正在合成 " + effectiveTargets.size() + " 个镜头的最终提示词";
                                                                    ComicDramaOperationRegistry.OperationHandle handle = operationRegistry.register(
                                                                            userId, request.projectId(), tuple.getT3(), operationId,
                                                                            "composePrompts", title, request.model(), initialItems);
                                                                    launchComposePromptsBackground(
                                                                            userId, tuple.getT3(), operationId, request,
                                                                            effectiveTargets, settings, batchCtx, existingPrompts, handle, requestCtx);
                                                                    return new ComicDramaDtos.AsyncOperationStartResponse(
                                                                            operationId, tuple.getT3(), handle.snapshot());
                                                                });
                                                            });
                                                });
                                            });
                                })));
    }

    /** 取消指定漫剧项目下正在运行的异步操作。 */
    public Mono<Boolean> cancelOperation(ComicDramaDtos.CancelOperationRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId ->
                repository.getProject(userId, request.projectId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .map(ignored -> operationRegistry.cancel(userId, request.projectId(), request.operationId())));
    }

    /** 后台执行 AI 分镜拆分，完成后写入草稿并持久化历史卡片。 */
    private void launchSplitShotsBackground(
            Long userId,
            String sessionId,
            String operationId,
            ComicDramaRepository.ProjectRecord project,
            ComicDramaShotBreakdownPlanner.BreakdownPlan plan,
            ComicDramaDtos.GenerateShotDraftRequest request,
            ComicDramaOperationRegistry.OperationHandle handle,
            ContextView requestCtx) {
        List<StoryboardDtos.GenerateStoryboardRequest> agentRequests = plan.segments().stream()
                .map(ComicDramaShotBreakdownPlanner.SegmentPlan::agentRequest)
                .toList();
        StoryboardAgentService.StoryboardSegmentObserver observer = new StoryboardAgentService.StoryboardSegmentObserver() {
            @Override
            public void onSegmentStart(int index, int attemptNumber) {
                String label = attemptNumber > 1 ? "第 " + (attemptNumber - 1) + " 次重试中" : "拆分中";
                handle.markItemRunning("seg-" + index, label);
            }

            @Override
            public void onSegmentRetry(int index, int retryCount, String reason) {
                handle.markItemRetry("seg-" + index, retryCount, reason);
            }

            @Override
            public void onSegmentStream(int index, String streamKind, String delta) {
                handle.appendStream("seg-" + index, streamKind, delta);
            }

            @Override
            public void onSegmentComplete(int index, StoryboardDtos.GenerateStoryboardResponse segment,
                                          TokenUsageSummary usage, long durationMs) {
                int shotCount = segment.shots() == null ? 0 : segment.shots().size();
                BigDecimal credits = usage == null || usage.consumedCredits() == null
                        ? BigDecimal.ZERO : usage.consumedCredits();
                long totalTokens = usage == null ? 0L : usage.totalTokens();
                handle.markItemDone("seg-" + index, "生成 " + shotCount + " 镜", "已完成",
                        credits, totalTokens, durationMs);
            }

            @Override
            public void onSegmentFailed(int index, String errorMessage, TokenUsageSummary usage, long durationMs) {
                BigDecimal credits = usage == null || usage.consumedCredits() == null
                        ? BigDecimal.ZERO : usage.consumedCredits();
                long totalTokens = usage == null ? 0L : usage.totalTokens();
                handle.markItemFailed("seg-" + index, errorMessage, credits, totalTokens, durationMs);
            }
        };

        storyboardAgentService.generateStoryboardSegmentsObserved(
                        userId, agentRequests, request.model(), observer, handle.cancelSignal(), handle::isCanceled)
                .flatMap(result -> {
                    if (handle.isCanceled() || result.segments().size() < plan.segments().size()
                            || !handle.tryBeginFinalize()) {
                        return finalizeSplitCanceled(sessionId, handle, result.tokenUsage());
                    }
                    if (result.tokenUsage() != null) {
                        handle.syncTotalUsage(result.tokenUsage().consumedCredits(), result.tokenUsage().totalTokens());
                    }
                    JSONObject data = ComicDramaShotBreakdownPlanner.mergeSegmentResults(
                            plan, result, request.shotDuration());
                    // 落库时取项目最新 revision，避免异步期间其他无关编辑导致草稿无法确认生效。
                    return repository.getProject(userId, request.projectId())
                            .defaultIfEmpty(project)
                            .flatMap(latestProject -> {
                                ComicDramaDtos.ShotDraft draft = new ComicDramaDtos.ShotDraft(
                                        UUID.randomUUID().toString(), request.projectId(),
                                        scopeType(request), scopeId(request), latestProject.revision(), plan.scriptRevision(),
                                        plan.scopeDigest(), plan.summaryInstruction(), request.model(), data,
                                        result.chargedCredits(), "pending", OffsetDateTime.now(), null);
                                return repository.createShotDraft(userId, draft)
                                        .then(Mono.defer(() -> {
                                            int totalShots = result.segments().stream()
                                                    .mapToInt(seg -> seg.shots() == null ? 0 : seg.shots().size()).sum();
                                            ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
                                            String costTag = buildCostTag(snap.chargedCredits());
                                            String tokenSuffix = formatTokenSuffix(snap.totalTokens());
                                            String desc = snap.chargedCredits().compareTo(BigDecimal.ZERO) > 0
                                                    ? "本次消耗 " + formatCredits(snap.chargedCredits()) + " 积分" + tokenSuffix
                                                            + "，请在左右对比审核弹窗中检查并微调草稿，确认后写入正式分镜清单。"
                                                    : "请在左右对比审核弹窗中检查并微调草稿，确认后写入正式分镜清单。" + tokenSuffix;
                                            Map<String, Object> card = buildCard(
                                                    "镜头拆分草稿已生成（共 " + totalShots + " 镜）",
                                                    costTag, desc, "done", "已处理",
                                                    Map.of("type", "openDraftReview", "label", "审核并左右对比"),
                                                    null,
                                                    buildTimeline("分场拆镜执行明细", "done", snap.summary(),
                                                            handle.toCompactHistoryItems()));
                                            return persistCardAndComplete(sessionId, handle, "done", card,
                                                    Map.of("draftId", draft.id(), "workspaceChanged", true,
                                                            "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
                                        }));
                            });
                })
                .onErrorResume(error -> {
                    if (handle.isCanceled()) {
                        return finalizeSplitCanceled(sessionId, handle, null);
                    }
                    log.error("漫剧异步拆镜头失败: projectId={}, operationId={}",
                            request.projectId(), operationId, error);
                    boolean insufficient = CreditService.isInsufficientCreditsError(error);
                    String errMsg = error.getMessage() == null ? "AI 拆镜头失败" : error.getMessage();
                    handle.markRemainingAborted(
                            insufficient ? "余额不足已中止" : "已中止",
                            insufficient ? errMsg : "因其他场次失败已中止");
                    ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
                    Map<String, Object> card = buildCard(
                            insufficient ? "AI 拆分镜头因余额不足已中止" : "AI 拆分镜头失败",
                            buildCostTag(snap.chargedCredits()),
                            errMsg, "error", "执行失败", null, null,
                            buildTimeline("分场拆镜执行明细", "failed", snap.summary(),
                                    handle.toCompactHistoryItems()));
                    Map<String, Object> extra = new LinkedHashMap<>();
                    extra.put("errorMessage", errMsg);
                    extra.put("workspaceChanged", false);
                    extra.put("chargedCredits", CreditAmounts.text(snap.chargedCredits()));
                    if (insufficient) {
                        extra.put("insufficientCredits", true);
                        extra.put("systemMessageKey", "business.insufficientCredits");
                    }
                    return persistCardAndComplete(sessionId, handle, "failed", card, extra);
                })
                .contextWrite(requestCtx)
                .doFinally(signal -> handle.ensureFinalizedOnAbort("后台拆镜头任务异常中断"))
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe(ignored -> {}, err -> {
                    log.error("漫剧异步拆镜头未捕获异常: projectId={}, operationId={}",
                            request.projectId(), operationId, err);
                    handle.ensureFinalizedOnAbort(err.getMessage());
                });
    }

    /** 取消拆镜头：中止未完成场次且不生成不完整草稿。 */
    private Mono<Void> finalizeSplitCanceled(String sessionId, ComicDramaOperationRegistry.OperationHandle handle,
                                             TokenUsageSummary totalUsage) {
        if (totalUsage != null) {
            handle.syncTotalUsage(totalUsage.consumedCredits(), totalUsage.totalTokens());
        }
        handle.markRemainingCanceled();
        ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
        String costDesc = snap.chargedCredits().compareTo(BigDecimal.ZERO) > 0
                ? "已中止未完成场次，未生成不完整草稿。当前已结算 " + formatCredits(snap.chargedCredits())
                        + " 积分" + formatTokenSuffix(snap.totalTokens()) + "；若有正在流式返回的调用将按已生成 Token 实扣，以积分流水为准。"
                : "已中止拆镜头任务，未生成不完整草稿。若有正在流式返回的调用将按已生成 Token 实扣，以积分流水为准。";
        Map<String, Object> card = buildCard(
                "AI 拆分镜头已取消",
                snap.chargedCredits().compareTo(BigDecimal.ZERO) > 0 ? buildCostTag(snap.chargedCredits()) : null,
                costDesc, "cancelled", "已取消", null, null,
                buildTimeline("分场拆镜执行明细", "warning", snap.summary(), handle.toCompactHistoryItems()));
        return persistCardAndComplete(sessionId, handle, "canceled", card,
                Map.of("workspaceChanged", false, "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
    }

    /** 后台并发执行提示词合成（首镜预热缓存后再并发）；中途取消或余额不足时保留已完成的镜头并落库采用。 */
    private void launchComposePromptsBackground(
            Long userId,
            String sessionId,
            String operationId,
            ComicDramaDtos.ComposePromptsRequest request,
            List<ComicDramaDtos.Shot> targets,
            ComicDramaDtos.ProductionSettings settings,
            ComicDramaService.ComposeBatchContext batchCtx,
            Map<String, String> existingPrompts,
            ComicDramaOperationRegistry.OperationHandle handle,
            ContextView requestCtx) {
        int concurrency = Math.max(1, properties.getAi().getStoryboardAgent().getComposeConcurrency());
        CopyOnWriteArrayList<ComicDramaService.ComposedShotPrompt> allResults = new CopyOnWriteArrayList<>();
        TokenUsageAccumulator totalAcc = new TokenUsageAccumulator();
        AtomicBoolean insufficientCredits = new AtomicBoolean(false);
        AtomicReference<String> insufficientMsg = new AtomicReference<>("");

        java.util.function.Function<ComicDramaDtos.Shot, Mono<Void>> runOne = shot -> {
            if (handle.isCanceled() || insufficientCredits.get()) {
                return Mono.empty();
            }
            String itemId = shot.id();
            long startNs = System.nanoTime();
            TokenUsageAccumulator segAcc = new TokenUsageAccumulator(totalAcc);
            StoryboardAgentService.StoryboardCallObserver observer =
                    new StoryboardAgentService.StoryboardCallObserver() {
                        @Override
                        public void onAttemptStart(int attemptNumber) {
                            String label = attemptNumber > 1
                                    ? "第 " + (attemptNumber - 1) + " 次重试中" : "合成中";
                            handle.markItemRunning(itemId, label);
                        }

                        @Override
                        public void onRetry(int retryCount, String reason) {
                            handle.markItemRetry(itemId, retryCount, reason);
                        }

                        @Override
                        public void onStreamDelta(String streamKind, String delta) {
                            handle.appendStream(itemId, streamKind, delta);
                        }
                    };
            return comicDramaService.composeSingleShotPromptObserved(
                            userId, request.projectId(), shot, settings,
                            request.model(), observer, handle.cancelSignal(),
                            () -> handle.isCanceled() || insufficientCredits.get(), segAcc,
                            batchCtx, request.instruction(), request.mode(), existingPrompts.get(shot.id()))
                    .doOnNext(composed -> {
                        long durationMs = Math.max(0L, (System.nanoTime() - startNs) / 1_000_000L);
                        allResults.add(composed);
                        long tokens = composed.tokenUsage() == null ? 0L : composed.tokenUsage().totalTokens();
                        handle.markItemDone(itemId, "", "已完成", composed.credits(), tokens, durationMs);
                    })
                    .onErrorResume(error -> {
                        if (handle.isCanceled()) {
                            return Mono.empty();
                        }
                        long durationMs = Math.max(0L, (System.nanoTime() - startNs) / 1_000_000L);
                        String errMsg = error.getMessage() == null ? "提示词合成失败" : error.getMessage();
                        TokenUsageSummary segUsage = segAcc.snapshot();
                        log.warn("漫剧异步提示词合成失败: projectId={}, shotId={}, reason={}",
                                request.projectId(), shot.id(), errMsg);
                        handle.markItemFailed(itemId, errMsg, segUsage.consumedCredits(), segUsage.totalTokens(), durationMs);
                        allResults.add(ComicDramaService.ComposedShotPrompt.failed(shot.id(), errMsg));
                        if (CreditService.isInsufficientCreditsError(error)) {
                            if (insufficientCredits.compareAndSet(false, true)) {
                                insufficientMsg.set(errMsg);
                                handle.requestAbortSignal();
                            }
                        }
                        return Mono.empty();
                    })
                    .then()
                    .subscribeOn(Schedulers.boundedElastic());
        };

        // 批量 >= 3 镜时先串行执行首镜暖缓存，再并发执行其余镜头。
        Mono<Void> execution = targets.size() >= 3
                ? runOne.apply(targets.getFirst()).thenMany(
                        Flux.fromIterable(targets.subList(1, targets.size()))
                                .flatMap(runOne, concurrency)).then()
                : Flux.fromIterable(targets).flatMap(runOne, concurrency).then();

        execution
                .then(Mono.defer(() -> finalizeComposePrompts(
                        userId, sessionId, request, targets, allResults, totalAcc,
                        insufficientCredits.get(), insufficientMsg.get(), handle)))
                .onErrorResume(error -> {
                    log.error("漫剧异步提示词合成收尾失败: projectId={}, operationId={}",
                            request.projectId(), operationId, error);
                    TokenUsageSummary total = totalAcc.snapshot();
                    handle.syncTotalUsage(total.consumedCredits(), total.totalTokens());
                    handle.markRemainingAborted("已中止", "收尾阶段异常中断");
                    ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
                    String errMsg = error.getMessage() == null ? "提示词合成失败" : error.getMessage();
                    Map<String, Object> card = buildCard(
                            "提示词合成失败",
                            buildCostTag(snap.chargedCredits()),
                            errMsg, "error", "执行失败", null, null,
                            buildTimeline("提示词合成执行明细", "failed", snap.summary(),
                                    handle.toCompactHistoryItems()));
                    return persistCardAndComplete(sessionId, handle, "failed", card,
                            Map.of("errorMessage", errMsg, "workspaceChanged", false,
                                    "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
                })
                .contextWrite(requestCtx)
                .doFinally(signal -> handle.ensureFinalizedOnAbort("后台提示词合成异常中断"))
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe(ignored -> {}, err -> {
                    log.error("漫剧异步提示词合成未捕获异常: projectId={}, operationId={}",
                            request.projectId(), operationId, err);
                    handle.ensureFinalizedOnAbort(err.getMessage());
                });
    }

    /** 提示词合成收敛：不依赖旧 expectedRevision，取消或余额不足时保留已完成镜头落库。 */
    private Mono<Void> finalizeComposePrompts(
            Long userId,
            String sessionId,
            ComicDramaDtos.ComposePromptsRequest request,
            List<ComicDramaDtos.Shot> targets,
            List<ComicDramaService.ComposedShotPrompt> allResults,
            TokenUsageAccumulator totalAcc,
            boolean insufficientCredits,
            String insufficientMessage,
            ComicDramaOperationRegistry.OperationHandle handle) {
        List<ComicDramaService.ComposedShotPrompt> succeeded = allResults.stream()
                .filter(item -> item.prompt() != null).toList();
        boolean allSucceeded = succeeded.size() >= targets.size();
        // 封堵最后镜头完成到落库瞬间的取消竞态
        boolean enteredFinalize = handle.tryBeginFinalize();
        boolean wasCanceled = (!enteredFinalize || handle.isCanceled()) && !allSucceeded;
        if (insufficientCredits) {
            handle.markRemainingAborted("余额不足已中止", insufficientMessage);
        } else if (wasCanceled) {
            handle.markRemainingCanceled();
        }
        TokenUsageSummary totalUsage = totalAcc.snapshot();
        handle.syncTotalUsage(totalUsage.consumedCredits(), totalUsage.totalTokens());
        log.info("漫剧批量提示词合成收敛: projectId={}, succeeded={}/{}, inputTokens={}, cachedTokens={}, cacheWriteTokens={}, outputTokens={}, credits={}",
                request.projectId(), succeeded.size(), targets.size(),
                totalUsage.inputTokens(), totalUsage.cachedTokens(), totalUsage.cacheWriteTokens(),
                totalUsage.outputTokens(), totalUsage.consumedCredits());

        Mono<ComicDramaDtos.ComposePromptsResult> persistMono = succeeded.isEmpty()
                ? Mono.just(new ComicDramaDtos.ComposePromptsResult(
                        List.of(),
                        allResults.stream().filter(item -> item.prompt() == null)
                                .map(ComicDramaService.ComposedShotPrompt::shotId).toList(),
                        allResults.stream().map(ComicDramaService.ComposedShotPrompt::failureReason)
                                .filter(StringUtils::hasText).findFirst().orElse(""),
                        BigDecimal.ZERO, TokenUsageSummary.empty()))
                : comicDramaService.persistComposedPromptsForOperation(
                        userId, request.projectId(), request.model(), allResults);
        return persistMono.flatMap(result -> {
            ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
            String costTag = buildCostTag(snap.chargedCredits());
            String tokenSuffix = formatTokenSuffix(snap.totalTokens());
            boolean singleShot = targets.size() == 1;
            if (insufficientCredits) {
                String title = succeeded.isEmpty()
                        ? "提示词合成因余额不足已中止"
                        : "提示词合成余额不足（已保存 " + succeeded.size() + "/" + targets.size() + " 镜）";
                String desc = (StringUtils.hasText(insufficientMessage) ? insufficientMessage : "可用积分不足")
                        + (succeeded.isEmpty() ? "" : "；已完成的镜头提示词已自动保存并采用。");
                Map<String, Object> card = buildCard(
                        title, costTag, desc, "error", "余额不足", null, null,
                        buildTimeline("提示词合成执行明细", "failed", snap.summary(),
                                handle.toCompactHistoryItems()));
                Map<String, Object> extra = new LinkedHashMap<>();
                extra.put("workspaceChanged", !succeeded.isEmpty());
                extra.put("chargedCredits", CreditAmounts.text(snap.chargedCredits()));
                extra.put("insufficientCredits", true);
                extra.put("systemMessageKey", "business.insufficientCredits");
                extra.put("errorMessage", StringUtils.hasText(insufficientMessage) ? insufficientMessage : "可用积分不足");
                return persistCardAndComplete(sessionId, handle, "failed", card, extra);
            }
            if (wasCanceled) {
                String title = succeeded.isEmpty()
                        ? "提示词合成已取消"
                        : "提示词合成已取消（已保存 " + succeeded.size() + "/" + targets.size() + " 镜）";
                String desc = succeeded.isEmpty()
                        ? "已中止提示词合成，未写入新版本；若有正在流式返回的调用将按已生成 Token 实扣，以积分流水为准。"
                        : "已保存并采用已完成镜头的最终提示词，未执行镜头已中止。本次已结算 "
                                + formatCredits(snap.chargedCredits()) + " 积分" + tokenSuffix + "。";
                Map<String, Object> card = buildCard(
                        title,
                        snap.chargedCredits().compareTo(BigDecimal.ZERO) > 0 ? costTag : null,
                        desc, "cancelled", "已取消", null, null,
                        buildTimeline("提示词合成执行明细", "warning", snap.summary(),
                                handle.toCompactHistoryItems()));
                return persistCardAndComplete(sessionId, handle, "canceled", card,
                        Map.of("workspaceChanged", !succeeded.isEmpty(),
                                "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
            }
            if (succeeded.isEmpty()) {
                String errMsg = StringUtils.hasText(result.failureMessage()) ? result.failureMessage() : "提示词合成失败";
                List<String> retryIds = targets.stream().map(ComicDramaDtos.Shot::id).toList();
                Map<String, Object> retryAction = new LinkedHashMap<>();
                retryAction.put("type", "retryComposePrompts");
                retryAction.put("shotIds", retryIds);
                retryAction.put("model", request.model());
                retryAction.put("label", retryIds.size() == 1 ? "重试本镜" : "一键重试全部 " + retryIds.size() + " 个镜头");
                Map<String, Object> card = buildCard(
                        singleShot ? "镜头 #" + targets.getFirst().shotNumber() + " 最终提示词合成失败" : "批量合成提示词失败",
                        costTag, errMsg, "error", "执行失败", retryAction, null,
                        buildTimeline("提示词合成执行明细", "failed", snap.summary(),
                                handle.toCompactHistoryItems()));
                return persistCardAndComplete(sessionId, handle, "failed", card,
                        Map.of("errorMessage", errMsg, "workspaceChanged", false,
                                "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
            }
            String title = singleShot
                    ? "已完成镜头 #" + targets.getFirst().shotNumber() + " 最终提示词合成"
                    : "已完成 " + succeeded.size() + " 个镜头提示词合成";
            String desc = "已采用最新版本提示词，本次"
                    + (snap.chargedCredits().compareTo(BigDecimal.ZERO) > 0
                            ? "消耗 " + formatCredits(snap.chargedCredits()) + " 积分" + tokenSuffix
                            : "免费" + tokenSuffix) + "。";
            List<String> previewLines = singleShot ? extractPreviewLines(succeeded.getFirst().prompt()) : null;
            List<String> failedIds = result.failedShotIds() == null ? List.of() : result.failedShotIds();
            Map<String, Object> action;
            if (!failedIds.isEmpty()) {
                Map<String, Object> retryAction = new LinkedHashMap<>();
                retryAction.put("type", "retryComposePrompts");
                retryAction.put("shotIds", failedIds);
                retryAction.put("model", request.model());
                retryAction.put("label", "一键重试失败的 " + failedIds.size() + " 个镜头");
                action = retryAction;
            } else if (singleShot) {
                action = Map.of("type", "previewPrompt", "shotId", targets.getFirst().id(), "label", "查看完整提示词");
            } else {
                action = null;
            }
            String timelineStatus = snap.failedCount() > 0 ? "warning" : "done";
            Map<String, Object> card = buildCard(
                    title, costTag, desc, "done", snap.failedCount() > 0 ? "部分完成" : "已处理",
                    action, previewLines,
                    buildTimeline("提示词合成执行明细", timelineStatus, snap.summary(),
                            handle.toCompactHistoryItems()));
            return persistCardAndComplete(sessionId, handle, "done", card,
                    Map.of("workspaceChanged", true, "chargedCredits", CreditAmounts.text(snap.chargedCredits())));
        });
    }

    /** 将结果卡片写入会话历史，并在完成后发射 complete SSE（携带 historyMessage 供前端即时合并）。 */
    private Mono<Void> persistCardAndComplete(
            String sessionId,
            ComicDramaOperationRegistry.OperationHandle handle,
            String finalStatus,
            Map<String, Object> card,
            Map<String, Object> extraPayload) {
        String messageId = UUID.randomUUID().toString();
        String recordId = "op_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String text = String.valueOf(card.getOrDefault("title", "操作完成"));
        if (text.length() > 4000) {
            text = text.substring(0, 4000);
        }
        JSONObject meta = new JSONObject();
        meta.put("kind", "comicDramaCard");
        meta.put("recordId", recordId);
        meta.put("eventCard", card);
        String metaJson = meta.toJSONString();
        OffsetDateTime now = OffsetDateTime.now();
        Map<String, Object> historyMessage = new LinkedHashMap<>();
        historyMessage.put("id", messageId);
        historyMessage.put("role", "assistant");
        historyMessage.put("text", text);
        historyMessage.put("meta", metaJson);
        historyMessage.put("createdAt", now.toString());

        Map<String, Object> payload = new LinkedHashMap<>();
        if (extraPayload != null) {
            payload.putAll(extraPayload);
        }
        payload.put("historyMessage", historyMessage);

        return sessionService.appendAssistantMessage(sessionId, messageId, text, metaJson)
                .onErrorResume(err -> {
                    log.error("写入漫剧异步操作历史卡片失败: sessionId={}, messageId={}", sessionId, messageId, err);
                    return Mono.empty();
                })
                .then(Mono.fromRunnable(() -> handle.complete(finalStatus, payload)));
    }

    private List<ComicDramaDtos.OperationItemSnapshot> buildSplitInitialItems(
            ComicDramaShotBreakdownPlanner.BreakdownPlan plan,
            List<ComicDramaRepository.SceneGenerationSource> scenes) {
        Map<String, ComicDramaRepository.SceneGenerationSource> bySceneId = new LinkedHashMap<>();
        for (ComicDramaRepository.SceneGenerationSource scene : scenes) {
            bySceneId.put(scene.sceneId(), scene);
        }
        List<ComicDramaDtos.OperationItemSnapshot> items = new ArrayList<>(plan.segments().size());
        for (int i = 0; i < plan.segments().size(); i++) {
            ComicDramaShotBreakdownPlanner.SegmentPlan seg = plan.segments().get(i);
            ComicDramaRepository.SceneGenerationSource source = StringUtils.hasText(seg.sceneId())
                    ? bySceneId.get(seg.sceneId()) : null;
            String name;
            if (source != null) {
                String title = StringUtils.hasText(source.sceneTitle()) ? " · " + source.sceneTitle().trim() : "";
                name = "第" + source.sceneNumber() + "场" + title;
            } else if (plan.segments().size() == 1) {
                name = "剧本拆镜";
            } else {
                name = "第 " + (i + 1) + " 段";
            }
            items.add(new ComicDramaDtos.OperationItemSnapshot(
                    "seg-" + i, name, "预计约 " + seg.targetShotCount() + " 镜",
                    "pending", "排队中", "", "", "", 0L, BigDecimal.ZERO, 0L));
        }
        return items;
    }

    private List<ComicDramaDtos.OperationItemSnapshot> buildComposeInitialItems(List<ComicDramaDtos.Shot> targets) {
        List<ComicDramaDtos.OperationItemSnapshot> items = new ArrayList<>(targets.size());
        for (ComicDramaDtos.Shot shot : targets) {
            String desc = shot.visualDescription() == null ? "" : shot.visualDescription().trim().replaceAll("\\s+", " ");
            String meta = desc.length() > 18 ? desc.substring(0, 18) + "…" : desc;
            items.add(new ComicDramaDtos.OperationItemSnapshot(
                    shot.id(), "镜头 #" + shot.shotNumber(), meta,
                    "pending", "排队中", "", "", "", 0L, BigDecimal.ZERO, 0L));
        }
        return items;
    }

    private static Map<String, Object> buildCard(
            String title, String tag, String description, String outcome, String badge,
            Map<String, Object> action, List<String> details, Map<String, Object> timeline) {
        Map<String, Object> card = new LinkedHashMap<>();
        card.put("title", title);
        if (StringUtils.hasText(tag)) {
            card.put("tag", tag);
        }
        if (StringUtils.hasText(description)) {
            card.put("description", description);
        }
        card.put("outcome", outcome);
        if (StringUtils.hasText(badge)) {
            card.put("badge", badge);
        }
        if (action != null) {
            card.put("action", action);
        }
        if (details != null && !details.isEmpty()) {
            card.put("details", details);
        }
        if (timeline != null) {
            card.put("timeline", timeline);
        }
        return card;
    }

    private static Map<String, Object> buildTimeline(
            String title, String status, String summary, List<Map<String, Object>> items) {
        Map<String, Object> timeline = new LinkedHashMap<>();
        timeline.put("title", title);
        timeline.put("status", status);
        if (StringUtils.hasText(summary)) {
            timeline.put("summary", summary);
        }
        timeline.put("items", items);
        return timeline;
    }

    private static List<String> extractPreviewLines(String prompt) {
        if (!StringUtils.hasText(prompt)) {
            return List.of();
        }
        return prompt.lines()
                .map(String::trim)
                .filter(StringUtils::hasText)
                .limit(3)
                .map(line -> line.length() > 72 ? line.substring(0, 72) + "…" : line)
                .toList();
    }

    private static String buildCostTag(BigDecimal credits) {
        BigDecimal rounded = CreditAmounts.of(credits == null ? BigDecimal.ZERO : credits);
        return rounded.compareTo(BigDecimal.ZERO) > 0 ? "消耗 " + formatCredits(rounded) + " 积分" : "免费";
    }

    private static String formatCredits(BigDecimal credits) {
        return CreditAmounts.text(credits == null ? BigDecimal.ZERO : credits);
    }

    private static String formatTokenSuffix(long tokens) {
        if (tokens <= 0) {
            return "";
        }
        String formatted = tokens >= 1000
                ? String.format(Locale.ROOT, "%.1fk", tokens / 1000.0)
                : String.valueOf(tokens);
        return "（" + formatted + " tokens）";
    }

    private static String scopeType(ComicDramaDtos.GenerateShotDraftRequest request) {
        if (StringUtils.hasText(request.sceneId())) {
            return "scene";
        }
        return StringUtils.hasText(request.episodeId()) ? "episode" : "project";
    }

    private static String scopeId(ComicDramaDtos.GenerateShotDraftRequest request) {
        if (StringUtils.hasText(request.sceneId())) {
            return request.sceneId().trim();
        }
        return StringUtils.hasText(request.episodeId()) ? request.episodeId().trim() : null;
    }
}
