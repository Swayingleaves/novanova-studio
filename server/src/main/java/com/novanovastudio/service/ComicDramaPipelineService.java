package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.context.Context;

/**
 * 漫剧单集一键出集流水线编排服务：串联拆镜头、补资产图、批量提示词与批量生视频，并支持断点停顿确认与页面刷新恢复。
 * 浏览器端合成成片由前端「成片预览」页独立发起与保存，服务端不再生成空导出任务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-27 19:28
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ComicDramaPipelineService {

    /** 后台轮询等待底层异步媒体或导出任务完成的间隔。 */
    private static final Duration POLL_INTERVAL = Duration.ofSeconds(3);

    /** 单个异步等待阶段的最大轮询次数（约 30 分钟）。 */
    private static final int MAX_POLL_ROUNDS = 600;

    /** 可关联失败阶段的流水线步骤标识。 */
    private static final Set<String> TRACKABLE_STEPS = Set.of("split", "assets", "prompts", "videos");

    /** 媒体任务仍处于排队或处理中的状态集合。 */
    private static final Set<String> IN_PROGRESS_MEDIA_STATUSES = Set.of("quoted", "queued", "processing");

    /** 流水线已被用户取消或已被删除时的内部中断信号。 */
    private static final class PipelineCanceledException extends RuntimeException {
        private PipelineCanceledException() {
            super("流水线已取消");
        }
    }

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 漫剧仓储。 */
    private final ComicDramaRepository repository;

    /** 漫剧生产业务服务。 */
    private final ComicDramaService comicDramaService;

    /** 时间轴字幕与花字自动同步服务。 */
    private final ComicDramaTimelineSyncService timelineSyncService;

    /** 制片助手服务（可选注入，避免循环依赖及单测构造破坏）。 */
    @Autowired(required = false)
    private ComicDramaAgentService agentService;

    /** 会话消息服务（可选注入，用于向制片助手历史写入流水线追踪卡片）。 */
    @Autowired(required = false)
    private AgentSessionService sessionService;

    /** 正在本机运行的流水线订阅句柄，供取消或停机清理。 */
    private final Map<String, Disposable> runningPipelines = new ConcurrentHashMap<>();

    /** 服务关闭时释放正在运行的流水线订阅。 */
    @PreDestroy
    public void shutdown() {
        runningPipelines.values().forEach(Disposable::dispose);
        runningPipelines.clear();
    }

    /**
     * 查询项目或指定分集最近一次一键出集流水线记录。
     *
     * @param projectId 项目ID
     * @param episodeId 分集ID，可为空
     * @return 最近一次流水线记录，无记录时为空
     */
    public Mono<ComicDramaDtos.EpisodePipeline> getLatestPipeline(String projectId, String episodeId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(repository.getLatestEpisodePipeline(userId, projectId, episodeId)));
    }

    /**
     * 查询项目最近的一键出集流水线列表（按最近更新时间倒序）。
     *
     * @param projectId 项目ID
     * @return 流水线列表
     */
    public Mono<List<ComicDramaDtos.EpisodePipeline>> listPipelines(String projectId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(repository.listEpisodePipelines(userId, projectId, 30).collectList()));
    }

    /**
     * 创建并异步启动单集一键出集流水线。
     *
     * @param request 启动配置与用户确认标记
     * @return 已落库的流水线初始状态
     */
    public Mono<ComicDramaDtos.EpisodePipeline> startPipeline(ComicDramaDtos.StartEpisodePipelineRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "启动一键出集流水线前必须明确确认预算"));
        }
        return Mono.deferContextual(ctxView -> currentUserProvider.currentUser().flatMap(user -> {
            TeamScope scope = TeamScope.from(ctxView);
            return repository.getProject(user.id(), request.projectId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                    .then(repository.getLatestEpisodePipeline(user.id(), request.projectId(), request.episodeId()))
                    .flatMap(existing -> "running".equals(existing.status())
                            ? Mono.<ComicDramaDtos.EpisodePipeline>error(new BusinessException(ErrorCode.BUSINESS_ERROR, "当前分集已有一键出集任务正在运行"))
                            : Mono.empty())
                    .switchIfEmpty(Mono.defer(() -> {
                        JSONObject config = buildConfig(request);
                        JSONObject progress = initialProgress("已启动单集出集流水线", 5);
                        ComicDramaDtos.EpisodePipeline created = new ComicDramaDtos.EpisodePipeline(
                                UUID.randomUUID().toString(),
                                request.projectId(),
                                StringUtils.hasText(request.episodeId()) ? request.episodeId().trim() : null,
                                request.executionMode(),
                                "pending",
                                "running",
                                config,
                                progress,
                                "",
                                OffsetDateTime.now(),
                                OffsetDateTime.now());
                        return repository.saveEpisodePipeline(user.id(), created)
                                .then(persistPipelineCardMessage(user.id(), created, request.suggestionKey()))
                                .thenReturn(created)
                                .doOnSuccess(pipeline -> launchAsync(user, scope, pipeline, false, false));
                    }));
        }));
    }

    /**
     * 在关键节点停顿确认后继续执行后续阶段（提示词、生视频与成片导出）。
     *
     * @param request 继续执行请求
     * @return 更新为运行中的流水线记录
     */
    public Mono<ComicDramaDtos.EpisodePipeline> resumePipeline(ComicDramaDtos.EpisodePipelineActionRequest request) {
        return Mono.deferContextual(ctxView -> currentUserProvider.currentUser().flatMap(user -> {
            TeamScope scope = TeamScope.from(ctxView);
            return repository.getEpisodePipeline(user.id(), request.projectId(), request.pipelineId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "一键出集流水线不存在")))
                    .flatMap(pipeline -> {
                        if (!"paused".equals(pipeline.status())) {
                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "当前流水线不处于等待确认状态"));
                        }
                        return repository.listEpisodePipelines(user.id(), request.projectId(), 30)
                                .any(existing -> !Objects.equals(existing.id(), pipeline.id())
                                        && "running".equals(existing.status())
                                        && Objects.equals(existing.episodeId(), pipeline.episodeId()))
                                .flatMap(hasRunning -> {
                                    if (hasRunning) {
                                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "当前分集已有一键出集任务正在运行"));
                                    }
                                    JSONObject progress = copyProgress(pipeline.progress());
                                    boolean awaitingVideos = "videos".equals(pipeline.currentStep())
                                            || "videos".equals(progress.getString("awaitingStage"));
                                    JSONObject nextConfig = copyConfig(pipeline.config());
                                    String nextStep;
                                    if (awaitingVideos) {
                                        if (StringUtils.hasText(request.videoModel())) {
                                            nextConfig.put("videoModel", request.videoModel().trim());
                                        }
                                        if (StringUtils.hasText(request.videoSize())) {
                                            nextConfig.put("videoSize", request.videoSize().trim());
                                        }
                                        if (StringUtils.hasText(request.videoResolution())) {
                                            nextConfig.put("videoResolution", request.videoResolution().trim());
                                        }
                                        if (request.generateAudio() != null) {
                                            nextConfig.put("generateAudio", request.generateAudio());
                                        }
                                        if (request.targetShotIds() != null && !request.targetShotIds().isEmpty()) {
                                            List<String> distinctIds = request.targetShotIds().stream()
                                                    .filter(StringUtils::hasText)
                                                    .map(String::trim)
                                                    .distinct()
                                                    .toList();
                                            if (!distinctIds.isEmpty()) {
                                                nextConfig.put("selectedVideoShotIds", new JSONArray(distinctIds));
                                            }
                                        }
                                        if (!StringUtils.hasText(nextConfig.getString("videoModel"))) {
                                            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "生成镜头视频缺少视频模型配置"));
                                        }
                                        progress.remove("awaitingStage");
                                        JSONObject steps = progress.getJSONObject("steps");
                                        steps.put("videos", "running");
                                        JSONObject stepMessages = progress.getJSONObject("stepMessages");
                                        stepMessages.put("videos", "已确认视频配置，正在批量生成镜头视频...");
                                        progress.put("message", "已确认视频配置，正在批量生成镜头视频...");
                                        nextStep = "videos";
                                    } else {
                                        progress.put("message", "已确认，继续合成提示词...");
                                        nextStep = "prompts";
                                    }
                                    ComicDramaDtos.EpisodePipeline resumed = new ComicDramaDtos.EpisodePipeline(
                                            pipeline.id(), pipeline.projectId(), pipeline.episodeId(),
                                            pipeline.executionMode(), nextStep, "running",
                                            nextConfig, progress, "", pipeline.createdAt(), OffsetDateTime.now());
                                    return repository.saveEpisodePipeline(user.id(), resumed)
                                            .thenReturn(resumed)
                                            .doOnSuccess(saved -> launchAsync(user, scope, saved, true, awaitingVideos));
                                });
                    });
        }));
    }

    /**
     * 取消正在运行或等待确认的流水线。
     *
     * @param request 取消请求
     * @return 更新后的流水线记录
     */
    public Mono<ComicDramaDtos.EpisodePipeline> cancelPipeline(ComicDramaDtos.EpisodePipelineActionRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getEpisodePipeline(userId, request.projectId(), request.pipelineId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "一键出集流水线不存在")))
                .flatMap(pipeline -> {
                    Disposable active = runningPipelines.remove(pipeline.id());
                    if (active != null && !active.isDisposed()) {
                        active.dispose();
                    }
                    JSONObject progress = copyProgress(pipeline.progress());
                    progress.put("message", "已手动停止流水线");
                    ComicDramaDtos.EpisodePipeline canceled = withState(pipeline, "canceled", "canceled", progress, "");
                    return repository.saveEpisodePipeline(userId, canceled).thenReturn(canceled);
                }));
    }

    /** 在独立弹性线程池启动流水线，并携带当前用户与团队作用域上下文。 */
    private void launchAsync(CurrentUser user, TeamScope scope, ComicDramaDtos.EpisodePipeline initial,
                             boolean skipBeforePause, boolean skipVideoConfirm) {
        Context executionContext = scope.apply(Context.empty()).put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY, user);
        AtomicReference<Disposable> ref = new AtomicReference<>();
        Disposable disposable = executePipeline(user.id(), initial, skipBeforePause, skipVideoConfirm)
                .contextWrite(executionContext)
                .subscribeOn(Schedulers.boundedElastic())
                .doFinally(signal -> {
                    Disposable current = ref.get();
                    if (current != null) {
                        runningPipelines.remove(initial.id(), current);
                    }
                })
                .subscribe(
                        ignored -> log.info("单集一键出集流水线结束: pipelineId={}, projectId={}", initial.id(), initial.projectId()),
                        error -> log.error("单集一键出集流水线异常: pipelineId={}, message={}", initial.id(), error.getMessage(), error));
        ref.set(disposable);
        runningPipelines.put(initial.id(), disposable);
        if (disposable.isDisposed()) {
            runningPipelines.remove(initial.id(), disposable);
        }
    }

    /** 顺序推进各个流水线阶段。 */
    private Mono<Void> executePipeline(Long userId, ComicDramaDtos.EpisodePipeline initial,
                                       boolean skipBeforePause, boolean skipVideoConfirm) {
        Mono<ComicDramaDtos.EpisodePipeline> chain = Mono.just(initial);
        if (!skipBeforePause) {
            chain = chain
                    .flatMap(p -> runSplitStage(userId, p))
                    .flatMap(p -> runAssetStage(userId, p))
                    .flatMap(p -> maybePauseForReview(userId, p));
        }
        return chain
                .flatMap(p -> "running".equals(p.status()) && !skipVideoConfirm ? runPromptStage(userId, p) : Mono.just(p))
                .flatMap(p -> "running".equals(p.status()) && !skipVideoConfirm ? prepareVideoConfirmationStage(userId, p) : Mono.just(p))
                .flatMap(p -> "running".equals(p.status()) ? runVideoStage(userId, p) : Mono.just(p))
                .flatMap(p -> {
                    if (!"running".equals(p.status())) {
                        return Mono.just(p);
                    }
                    JSONObject progress = copyProgress(p.progress());
                    progress.put("percent", 100);
                    progress.put("message", "本集镜头视频已全部就绪，可前往「成片预览」在浏览器本地合成 MP4");
                    ComicDramaDtos.EpisodePipeline done = withState(p, "completed", "completed", progress, "");
                    return repository.updateRunningEpisodePipeline(userId, done)
                            .flatMap(rows -> rows > 0 ? Mono.just(done) : Mono.error(new PipelineCanceledException()));
                })
                .then()
                .onErrorResume(PipelineCanceledException.class, ignored -> {
                    log.info("漫剧一键出集流水线已取消: pipelineId={}, projectId={}", initial.id(), initial.projectId());
                    return Mono.empty();
                })
                .onErrorResume(error -> {
                    String msg = StringUtils.hasText(error.getMessage()) ? error.getMessage() : "一键出集执行失败";
                    log.error("漫剧一键出集失败: pipelineId={}, projectId={}, reason={}", initial.id(), initial.projectId(), msg, error);
                    return repository.getEpisodePipeline(userId, initial.projectId(), initial.id())
                            .flatMap(latest -> {
                                if (!"running".equals(latest.status())) {
                                    return Mono.empty();
                                }
                                JSONObject progress = copyProgress(latest.progress());
                                if (TRACKABLE_STEPS.contains(latest.currentStep())) {
                                    JSONObject steps = progress.getJSONObject("steps");
                                    String currentStepState = steps.getString(latest.currentStep());
                                    if (!"completed".equals(currentStepState) && !"skipped".equals(currentStepState)) {
                                        steps.put(latest.currentStep(), "failed");
                                        JSONObject stepMessages = progress.getJSONObject("stepMessages");
                                        stepMessages.put(latest.currentStep(), msg);
                                    }
                                }
                                progress.put("message", "执行失败：" + msg);
                                ComicDramaDtos.EpisodePipeline failed = withState(latest, "failed", "failed", progress, msg);
                                return repository.updateRunningEpisodePipeline(userId, failed).then();
                            });
                });
    }

    /** 阶段1：若当前分集尚无镜头，则拆镜头草稿并确认写入正式镜头。 */
    private Mono<ComicDramaDtos.EpisodePipeline> runSplitStage(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!pipeline.config().getBooleanValue("includeSplit")) {
            return Mono.just(pipeline);
        }
        return comicDramaService.getWorkspace(pipeline.projectId()).flatMap(workspace -> {
            List<ComicDramaDtos.Shot> episodeShots = filterEpisodeShots(workspace, pipeline.episodeId());
            if (!episodeShots.isEmpty()) {
                JSONObject progress = updateProgress(pipeline, "split", "skipped", 15, "当前分集已有镜头，已跳过拆分");
                return persistStep(userId, pipeline, "split", "running", progress);
            }
            String textModel = pipeline.config().getString("textModel");
            if (!StringUtils.hasText(textModel)) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "拆镜头缺少文本模型配置"));
            }
            JSONObject progress = updateProgress(pipeline, "split", "running", 12, "正在按本集剧本智能拆镜头...");
            return persistStep(userId, pipeline, "split", "running", progress)
                    .flatMap(running -> comicDramaService.generateShotDraft(new ComicDramaDtos.GenerateShotDraftRequest(
                                    pipeline.projectId(),
                                    pipeline.episodeId(),
                                    null,
                                    null,
                                    StringUtils.hasText(pipeline.config().getString("rhythm")) ? pipeline.config().getString("rhythm") : "紧凑利落",
                                    "",
                                    StringUtils.hasText(pipeline.config().getString("shotDuration")) ? pipeline.config().getString("shotDuration") : "medium",
                                    textModel,
                                    true))
                            .flatMap(draft -> comicDramaService.getWorkspace(pipeline.projectId())
                                    .flatMap(latest -> comicDramaService.confirmShotDraft(
                                            new ComicDramaDtos.ConfirmShotDraftRequest(pipeline.projectId(), latest.revision(), draft.id()))))
                            .then(Mono.defer(() -> {
                                JSONObject done = updateProgress(running, "split", "completed", 25, "本集镜头拆分并生效完成");
                                return persistStep(userId, running, "split", "running", done);
                            })));
        });
    }

    /** 阶段2：补齐本集镜头引用但尚无图片的视觉资产版本，并等待渲染完成。 */
    private Mono<ComicDramaDtos.EpisodePipeline> runAssetStage(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!pipeline.config().getBooleanValue("includeAssets")) {
            return Mono.just(pipeline);
        }
        return comicDramaService.getWorkspace(pipeline.projectId()).flatMap(workspace -> {
            List<ComicDramaDtos.Shot> shots = filterEpisodeShots(workspace, pipeline.episodeId());
            Set<String> readyVersionIds = new LinkedHashSet<>();
            for (ComicDramaDtos.MediaResult media : workspace.media()) {
                if ("assetVersion".equals(media.targetType()) && "image".equals(media.mediaType())
                        && ("completed".equals(media.status()) || "needsUpdate".equals(media.status()))) {
                    readyVersionIds.add(media.targetId());
                }
            }
            Set<String> missingVersionIds = new LinkedHashSet<>();
            for (ComicDramaDtos.Shot shot : shots) {
                for (String versionId : shot.assetVersionIds()) {
                    if (!readyVersionIds.contains(versionId)) {
                        missingVersionIds.add(versionId);
                    }
                }
            }
            if (missingVersionIds.isEmpty()) {
                JSONObject progress = updateProgress(pipeline, "assets", "skipped", 35, "本集关联资产图已就绪，已跳过");
                return persistStep(userId, pipeline, "assets", "running", progress);
            }
            String imageModel = pipeline.config().getString("imageModel");
            if (!StringUtils.hasText(imageModel)) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "补齐资产图缺少生图模型配置"));
            }
            JSONObject progress = updateProgress(pipeline, "assets", "running", 32,
                    "正在补齐 " + missingVersionIds.size() + " 张缺失资产设定图...");
            JSONObject settings = new JSONObject();
            settings.put("mediaType", "image");
            settings.put("size", "1:1");
            return persistStep(userId, pipeline, "assets", "running", progress)
                    .flatMap(running -> comicDramaService.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                                    pipeline.projectId(), workspace.revision(), "assetVersion",
                                    new ArrayList<>(missingVersionIds), imageModel, settings, true))
                            .flatMap(result -> awaitMediaResults(
                                    userId, running, result.mediaResults(), "assets", "正在补齐资产设定图", 32, 44)
                                    .then(Mono.defer(() -> {
                                        JSONObject done = updateProgress(running, "assets", "completed", 45, "资产设定图补齐完成");
                                        return persistStep(userId, running, "assets", "running", done);
                                    }))));
        });
    }

    /** 关键节点确认停顿：review 模式在进入批量提示词前暂停；仅包含视频阶段时统一交由视频确认卡片处理。 */
    private Mono<ComicDramaDtos.EpisodePipeline> maybePauseForReview(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!"review".equals(pipeline.executionMode())) {
            return Mono.just(pipeline);
        }
        boolean ranFrontSteps = "completed".equals(stepState(pipeline, "split")) || "completed".equals(stepState(pipeline, "assets"));
        if (!ranFrontSteps || !pipeline.config().getBooleanValue("includePrompts")) {
            return Mono.just(pipeline);
        }
        JSONObject progress = copyProgress(pipeline.progress());
        progress.put("percent", 48);
        progress.put("message", "分镜与资产图已就绪，请检查后点击「继续合成提示词」");
        return persistStep(userId, pipeline, "paused", "paused", progress);
    }

    /** 视频阶段前的强制确认：暂停并向助手会话发送与「批量生视频」一致的配置确认卡片。 */
    private Mono<ComicDramaDtos.EpisodePipeline> prepareVideoConfirmationStage(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!pipeline.config().getBooleanValue("includeVideos")) {
            return Mono.just(pipeline);
        }
        return comicDramaService.getWorkspace(pipeline.projectId()).flatMap(workspace -> {
            List<ComicDramaDtos.Shot> shots = filterEpisodeShots(workspace, pipeline.episodeId());
            if (shots.isEmpty()) {
                JSONObject progress = updateProgress(pipeline, "videos", "skipped", 86, "当前分集暂无镜头，已跳过");
                return persistStep(userId, pipeline, "videos", "running", progress);
            }
            return findPendingVideoShotIds(pipeline.projectId(), workspace, shots).flatMap(pendingShotIds -> {
                if (pendingShotIds.isEmpty()) {
                    JSONObject progress = updateProgress(pipeline, "videos", "skipped", 86, "本集镜头视频均已最新，已跳过");
                    return persistStep(userId, pipeline, "videos", "running", progress);
                }
                JSONObject progress = updateProgress(pipeline, "videos", "paused", 68,
                        "前置步骤已就绪，请确认批量生成 " + pendingShotIds.size() + " 个镜头视频的模型与参数");
                progress.put("awaitingStage", "videos");
                progress.put("pendingVideoShotIds", new JSONArray(pendingShotIds));
                JSONObject stepMessages = progress.getJSONObject("stepMessages");
                stepMessages.put("videos", "待确认批量生成 " + pendingShotIds.size() + " 个镜头视频，请选择视频模型与参数");
                return persistStep(userId, pipeline, "videos", "paused", progress)
                        .flatMap(paused -> persistVideoConfirmCardMessage(userId, paused, pendingShotIds, shots.size())
                                .thenReturn(paused));
            });
        });
    }

    /** 阶段3：为本集缺少已采用最终提示词（或因补齐资产图/修改设定已过期）的镜头批量合成提示词。 */
    private Mono<ComicDramaDtos.EpisodePipeline> runPromptStage(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!pipeline.config().getBooleanValue("includePrompts")) {
            return Mono.just(pipeline);
        }
        return comicDramaService.getWorkspace(pipeline.projectId()).flatMap(workspace -> {
            List<ComicDramaDtos.Shot> shots = filterEpisodeShots(workspace, pipeline.episodeId());
            Map<String, ComicDramaDtos.PromptVersion> adoptedByShot = new LinkedHashMap<>();
            for (ComicDramaDtos.PromptVersion version : workspace.promptVersions()) {
                if (!"adopted".equals(version.status())) {
                    continue;
                }
                ComicDramaDtos.PromptVersion existing = adoptedByShot.get(version.shotId());
                if (existing == null || version.versionNumber() > existing.versionNumber()) {
                    adoptedByShot.put(version.shotId(), version);
                }
            }
            return comicDramaService.findMissingOrStalePromptShotIds(
                            pipeline.projectId(), shots, workspace.settings(), adoptedByShot)
                    .flatMap(missingPromptShots -> {
                        if (missingPromptShots.isEmpty()) {
                            JSONObject progress = updateProgress(pipeline, "prompts", "skipped", 58, "本集镜头均已有最新最终提示词，已跳过");
                            return persistStep(userId, pipeline, "prompts", "running", progress);
                        }
                        String textModel = pipeline.config().getString("textModel");
                        if (!StringUtils.hasText(textModel)) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "批量合成提示词缺少文本模型配置"));
                        }
                        JSONObject progress = updateProgress(pipeline, "prompts", "running", 54,
                                "正在批量合成 " + missingPromptShots.size() + " 个镜头的最终视频提示词...");
                        return persistStep(userId, pipeline, "prompts", "running", progress)
                                .flatMap(running -> comicDramaService.composePrompts(new ComicDramaDtos.ComposePromptsRequest(
                                                pipeline.projectId(), workspace.revision(), missingPromptShots, textModel, null, true))
                                        .flatMap(result -> {
                                            JSONObject done = updateProgress(running, "prompts", "completed", 64,
                                                    "提示词合成完成（成功 " + result.succeededShotIds().size() + " 个）");
                                            return persistStep(userId, running, "prompts", "running", done);
                                        }));
                    });
        });
    }

    /** 扫描当前分集需要生成或重生成视频的镜头 ID（缺失有效视频或已过期）。 */
    private Mono<List<String>> findPendingVideoShotIds(
            String projectId, ComicDramaDtos.Workspace workspace, List<ComicDramaDtos.Shot> shots) {
        Map<String, ComicDramaDtos.PromptVersion> adoptedByShot = new LinkedHashMap<>();
        for (ComicDramaDtos.PromptVersion version : workspace.promptVersions()) {
            if (!"adopted".equals(version.status())) {
                continue;
            }
            ComicDramaDtos.PromptVersion existing = adoptedByShot.get(version.shotId());
            if (existing == null || version.versionNumber() > existing.versionNumber()) {
                adoptedByShot.put(version.shotId(), version);
            }
        }
        Map<String, ComicDramaDtos.MediaResult> latestVideoByShot = new LinkedHashMap<>();
        for (ComicDramaDtos.MediaResult media : workspace.media()) {
            if (!"shot".equals(media.targetType()) || !"video".equals(media.mediaType())
                    || (!"completed".equals(media.status()) && !"needsUpdate".equals(media.status()))) {
                continue;
            }
            ComicDramaDtos.MediaResult existing = latestVideoByShot.get(media.targetId());
            if (existing == null || (media.adopted() && !existing.adopted())
                    || (media.adopted() == existing.adopted()
                            && media.createdAt() != null
                            && (existing.createdAt() == null || media.createdAt().isAfter(existing.createdAt())))) {
                latestVideoByShot.put(media.targetId(), media);
            }
        }
        List<String> allShotIds = shots.stream().map(ComicDramaDtos.Shot::id).toList();
        return repository.listShotReferencesForVideoByShotIds(projectId, allShotIds)
                .defaultIfEmpty(Map.of())
                .map(refsByShot -> shots.stream()
                        .map(ComicDramaDtos.Shot::id)
                        .filter(id -> {
                            ComicDramaDtos.MediaResult video = latestVideoByShot.get(id);
                            if (video == null) {
                                return true;
                            }
                            return ComicDramaPromptReferences.evaluateVideoStale(
                                    video, adoptedByShot.get(id), refsByShot.getOrDefault(id, List.of())).stale();
                        })
                        .toList());
    }

    /** 阶段4：按用户确认的模型与参数为目标镜头批量创建视频任务并等待渲染完成，随后对齐自动字幕时长。 */
    private Mono<ComicDramaDtos.EpisodePipeline> runVideoStage(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        if (!pipeline.config().getBooleanValue("includeVideos")) {
            return Mono.just(pipeline);
        }
        return comicDramaService.getWorkspace(pipeline.projectId()).flatMap(workspace -> {
            List<ComicDramaDtos.Shot> shots = filterEpisodeShots(workspace, pipeline.episodeId());
            if (shots.isEmpty()) {
                JSONObject progress = updateProgress(pipeline, "videos", "skipped", 86, "当前分集暂无镜头，已跳过");
                return persistStep(userId, pipeline, "videos", "running", progress);
            }
            JSONArray selectedIdsJson = pipeline.config().getJSONArray("selectedVideoShotIds");
            Mono<List<String>> targetShotIdsMono;
            if (selectedIdsJson != null && !selectedIdsJson.isEmpty()) {
                Set<String> allowedIds = new LinkedHashSet<>(selectedIdsJson.toJavaList(String.class));
                List<String> orderedSelected = shots.stream()
                        .map(ComicDramaDtos.Shot::id)
                        .filter(allowedIds::contains)
                        .toList();
                targetShotIdsMono = Mono.just(orderedSelected);
            } else {
                targetShotIdsMono = findPendingVideoShotIds(pipeline.projectId(), workspace, shots);
            }
            return targetShotIdsMono.flatMap(targetShotIds -> {
                        if (targetShotIds.isEmpty()) {
                            JSONObject progress = updateProgress(pipeline, "videos", "skipped", 86, "本集镜头视频均已最新，已跳过");
                            return persistStep(userId, pipeline, "videos", "running", progress);
                        }
                        String videoModel = pipeline.config().getString("videoModel");
                        if (!StringUtils.hasText(videoModel)) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "生成镜头视频缺少视频模型配置"));
                        }
                        JSONObject progress = updateProgress(pipeline, "videos", "running", 70,
                                "正在批量生成 " + targetShotIds.size() + " 个镜头视频...");
                        JSONObject settings = new JSONObject();
                        settings.put("mediaType", "video");
                        settings.put("size", StringUtils.hasText(pipeline.config().getString("videoSize"))
                                ? pipeline.config().getString("videoSize") : workspace.settings().aspectRatio());
                        settings.put("resolution", StringUtils.hasText(pipeline.config().getString("videoResolution"))
                                ? pipeline.config().getString("videoResolution") : "720p");
                        settings.put("usePlannedShotDuration", true);
                        Object generateAudio = pipeline.config().get("generateAudio");
                        if (generateAudio instanceof Boolean audioEnabled) {
                            settings.put("generateAudio", audioEnabled);
                        }
                        return persistStep(userId, pipeline, "videos", "running", progress)
                                .flatMap(running -> comicDramaService.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                                                pipeline.projectId(), workspace.revision(), "shot", targetShotIds, videoModel, settings, true))
                                        .flatMap(result -> awaitMediaResults(
                                                userId, running, result.mediaResults(), "videos", "正在批量生成镜头视频", 70, 96)
                                                .then(timelineSyncService.syncForPipeline(userId, pipeline.projectId(), pipeline.episodeId())
                                                        .onErrorResume(syncErr -> {
                                                            log.warn("流水线视频完成后自动同步字幕失败: pipelineId={}, message={}",
                                                                    pipeline.id(), syncErr.getMessage());
                                                            return Mono.empty();
                                                        }))
                                                .then(Mono.defer(() -> {
                                                    JSONObject done = updateProgress(running, "videos", "completed", 100, "镜头视频批量生成并同步字幕完成");
                                                    return persistStep(userId, running, "videos", "running", done);
                                                }))));
                    });
        });
    }

    /** 轮询等待一组媒体结果全部到达终态，区分成功/失败/缺失并杜绝超时静默成功。 */
    private Mono<Void> awaitMediaResults(
            Long userId,
            ComicDramaDtos.EpisodePipeline pipeline,
            List<ComicDramaDtos.MediaResult> created,
            String step,
            String stepLabel,
            int startPercent,
            int endPercent) {
        if (created == null || created.isEmpty()) {
            return Mono.empty();
        }
        Set<String> mediaIds = new LinkedHashSet<>();
        created.forEach(item -> mediaIds.add(item.id()));
        int total = mediaIds.size();
        AtomicInteger lastSettled = new AtomicInteger(0);
        return Flux.interval(POLL_INTERVAL).take(MAX_POLL_ROUNDS)
                .concatMap(tick -> checkNotCanceled(userId, pipeline)
                        .then(comicDramaService.listMedia(new ComicDramaDtos.ListMediaRequest(pipeline.projectId(), null, null)))
                        .flatMap(allMedia -> {
                            int completedCount = 0;
                            int failedCount = 0;
                            int foundCount = 0;
                            String firstFailureReason = null;
                            for (ComicDramaDtos.MediaResult item : allMedia) {
                                if (!mediaIds.contains(item.id())) {
                                    continue;
                                }
                                foundCount += 1;
                                String status = item.status();
                                if (status != null && IN_PROGRESS_MEDIA_STATUSES.contains(status)) {
                                    continue;
                                }
                                if ("completed".equals(status) || "needsUpdate".equals(status)) {
                                    completedCount += 1;
                                } else {
                                    failedCount += 1;
                                    if (firstFailureReason == null && StringUtils.hasText(item.failureReason())) {
                                        firstFailureReason = item.failureReason().trim();
                                    }
                                }
                            }
                            int missingCount = Math.max(0, total - foundCount);
                            int settled = completedCount + failedCount + missingCount;
                            boolean allDone = settled >= total;
                            if (allDone) {
                                int unsuccessful = failedCount + missingCount;
                                if (unsuccessful > 0) {
                                    String detail = stepLabel + "有 " + unsuccessful + "/" + total + " 项未完成";
                                    if (firstFailureReason != null) {
                                        detail += "（" + firstFailureReason + "）";
                                    }
                                    return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, detail));
                                }
                                return Mono.just(true);
                            }
                            int prev = lastSettled.get();
                            if (settled > prev && lastSettled.compareAndSet(prev, settled)) {
                                int span = Math.max(1, endPercent - startPercent);
                                int nextPercent = Math.min(endPercent, startPercent + (settled * span) / total);
                                String liveMsg = failedCount + missingCount > 0
                                        ? stepLabel + "（已完成 " + completedCount + "/" + total + "，失败 " + (failedCount + missingCount) + "）..."
                                        : stepLabel + "（已完成 " + completedCount + "/" + total + "）...";
                                return repository.getEpisodePipeline(userId, pipeline.projectId(), pipeline.id())
                                        .switchIfEmpty(Mono.error(new PipelineCanceledException()))
                                        .flatMap(latest -> {
                                            if (!"running".equals(latest.status())) {
                                                return Mono.error(new PipelineCanceledException());
                                            }
                                            JSONObject nextProgress = updateProgress(latest, step, "running", nextPercent, liveMsg);
                                            return persistStep(userId, latest, step, "running", nextProgress);
                                        })
                                        .thenReturn(false);
                            }
                            return Mono.just(false);
                        }))
                .filter(Boolean::booleanValue)
                .next()
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, stepLabel + "超时，请稍后重试")))
                .then();
    }

    /** 向项目制片助手会话写入一条可实时追踪进度的一键出集卡片记录，写入失败不阻断流水线启动。 */
    private Mono<Void> persistPipelineCardMessage(
            Long userId,
            ComicDramaDtos.EpisodePipeline pipeline,
            String suggestionKey) {
        if (agentService == null || sessionService == null) {
            return Mono.empty();
        }
        return agentService.ensureSessionIdForOperation(userId, pipeline.projectId())
                .flatMap(sessionId -> {
                    String title = "一键出集流水线";
                    String messageId = UUID.randomUUID().toString();
                    String recordId = "pipeline_" + pipeline.id();
                    JSONObject config = pipeline.config() == null ? new JSONObject() : pipeline.config();

                    Map<String, Object> tracker = new LinkedHashMap<>();
                    tracker.put("pipelineId", pipeline.id());
                    tracker.put("episodeId", pipeline.episodeId());
                    tracker.put("executionMode", pipeline.executionMode());
                    tracker.put("includeSplit", config.getBooleanValue("includeSplit"));
                    tracker.put("includeAssets", config.getBooleanValue("includeAssets"));
                    tracker.put("includePrompts", config.getBooleanValue("includePrompts"));
                    tracker.put("includeVideos", config.getBooleanValue("includeVideos"));

                    Map<String, Object> eventCard = new LinkedHashMap<>();
                    eventCard.put("title", title);
                    eventCard.put("outcome", "done");
                    if (StringUtils.hasText(suggestionKey)) {
                        eventCard.put("suggestionKey", suggestionKey.trim());
                    }
                    eventCard.put("pipelineTracker", tracker);

                    JSONObject meta = new JSONObject();
                    meta.put("kind", "comicDramaCard");
                    meta.put("recordId", recordId);
                    meta.put("eventCard", eventCard);

                    return sessionService.appendAssistantMessage(sessionId, messageId, title, meta.toJSONString());
                })
                .onErrorResume(err -> {
                    log.warn("写入一键出集助手历史卡片失败: pipelineId={}, message={}", pipeline.id(), err.getMessage());
                    return Mono.empty();
                });
    }

    private Mono<Void> checkNotCanceled(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        return repository.getEpisodePipeline(userId, pipeline.projectId(), pipeline.id())
                .switchIfEmpty(Mono.error(new PipelineCanceledException()))
                .flatMap(latest -> !"running".equals(latest.status())
                        ? Mono.error(new PipelineCanceledException())
                        : Mono.empty());
    }

    private List<ComicDramaDtos.Shot> filterEpisodeShots(ComicDramaDtos.Workspace workspace, String episodeId) {
        if (!StringUtils.hasText(episodeId) || "all".equals(episodeId)) {
            return workspace.shots();
        }
        return workspace.shots().stream().filter(shot -> episodeId.equals(shot.sourceEpisodeId())).toList();
    }

    private JSONObject buildConfig(ComicDramaDtos.StartEpisodePipelineRequest request) {
        JSONObject config = new JSONObject();
        config.put("includeSplit", request.includeSplit());
        config.put("includeAssets", request.includeAssets());
        config.put("includePrompts", request.includePrompts());
        config.put("includeVideos", request.includeVideos());
        config.put("includeExport", request.includeExport());
        config.put("textModel", request.textModel() == null ? "" : request.textModel().trim());
        config.put("imageModel", request.imageModel() == null ? "" : request.imageModel().trim());
        config.put("videoModel", request.videoModel() == null ? "" : request.videoModel().trim());
        config.put("shotDuration", StringUtils.hasText(request.shotDuration()) ? request.shotDuration() : "medium");
        config.put("rhythm", StringUtils.hasText(request.rhythm()) ? request.rhythm() : "紧凑利落");
        config.put("videoSize", request.videoSize() == null ? "" : request.videoSize().trim());
        config.put("videoResolution", request.videoResolution() == null ? "" : request.videoResolution().trim());
        if (request.expectedPricingRevision() != null) {
            config.put("expectedPricingRevision", request.expectedPricingRevision());
        }
        return config;
    }

    private JSONObject initialProgress(String message, int percent) {
        JSONObject progress = new JSONObject();
        progress.put("message", message);
        progress.put("percent", percent);
        progress.put("steps", new JSONObject());
        progress.put("stepMessages", new JSONObject());
        return progress;
    }

    /** 向项目制片助手会话写入待确认批量生成镜头视频的卡片记录，写入失败不阻断暂停流程。 */
    private Mono<Void> persistVideoConfirmCardMessage(
            Long userId,
            ComicDramaDtos.EpisodePipeline pipeline,
            List<String> pendingShotIds,
            int totalShotCount) {
        if (agentService == null || sessionService == null) {
            return Mono.empty();
        }
        return agentService.ensureSessionIdForOperation(userId, pipeline.projectId())
                .flatMap(sessionId -> {
                    String title = "待确认 · 批量生成镜头视频";
                    String description = "本集前置步骤已就绪，待生成 " + pendingShotIds.size()
                            + " 个镜头视频。请点击下方按钮选择生成模型、比例、清晰度与目标镜头后确认生成。";
                    String messageId = UUID.randomUUID().toString();
                    String recordId = "pipeline_video_confirm_" + pipeline.id();

                    Map<String, Object> confirmMeta = new LinkedHashMap<>();
                    confirmMeta.put("pipelineId", pipeline.id());
                    confirmMeta.put("episodeId", pipeline.episodeId());
                    confirmMeta.put("shotIds", pendingShotIds);
                    confirmMeta.put("totalShotCount", totalShotCount);

                    Map<String, Object> eventCard = new LinkedHashMap<>();
                    eventCard.put("title", title);
                    eventCard.put("description", description);
                    eventCard.put("outcome", "done");
                    eventCard.put("pipelineVideoConfirm", confirmMeta);

                    JSONObject meta = new JSONObject();
                    meta.put("kind", "comicDramaCard");
                    meta.put("recordId", recordId);
                    meta.put("eventCard", eventCard);

                    return sessionService.appendAssistantMessage(sessionId, messageId, title, meta.toJSONString());
                })
                .onErrorResume(err -> {
                    log.warn("写入一键出集视频确认卡片失败: pipelineId={}, message={}", pipeline.id(), err.getMessage());
                    return Mono.empty();
                });
    }

    /** 浅拷贝配置对象，避免 HTTP 线程与后台执行线程共享可变 JSONObject。 */
    private JSONObject copyConfig(JSONObject source) {
        return source == null ? new JSONObject() : new JSONObject(source);
    }

    /** 深拷贝 progress 及其嵌套 steps / stepMessages，避免 HTTP 序列化与后台线程共享可变 JSONObject。 */
    private JSONObject copyProgress(JSONObject source) {
        JSONObject copy = source == null ? new JSONObject() : new JSONObject(source);
        JSONObject steps = copy.getJSONObject("steps");
        copy.put("steps", steps == null ? new JSONObject() : new JSONObject(steps));
        JSONObject stepMessages = copy.getJSONObject("stepMessages");
        copy.put("stepMessages", stepMessages == null ? new JSONObject() : new JSONObject(stepMessages));
        return copy;
    }

    private JSONObject updateProgress(ComicDramaDtos.EpisodePipeline pipeline, String step, String state, int percent, String message) {
        JSONObject progress = copyProgress(pipeline.progress());
        JSONObject steps = progress.getJSONObject("steps");
        JSONObject stepMessages = progress.getJSONObject("stepMessages");
        steps.put(step, state);
        if (StringUtils.hasText(message)) {
            stepMessages.put(step, message);
        }
        progress.put("percent", percent);
        progress.put("message", message);
        return progress;
    }

    private String stepState(ComicDramaDtos.EpisodePipeline pipeline, String step) {
        JSONObject steps = pipeline.progress() == null ? null : pipeline.progress().getJSONObject("steps");
        return steps == null ? "" : String.valueOf(steps.getOrDefault(step, ""));
    }

    private Mono<ComicDramaDtos.EpisodePipeline> persistStep(Long userId, ComicDramaDtos.EpisodePipeline pipeline,
                                                             String step, String status, JSONObject progress) {
        ComicDramaDtos.EpisodePipeline next = withState(pipeline, step, status, progress, "");
        return repository.updateRunningEpisodePipeline(userId, next)
                .flatMap(rows -> rows > 0 ? Mono.just(next) : Mono.error(new PipelineCanceledException()));
    }

    private ComicDramaDtos.EpisodePipeline withState(ComicDramaDtos.EpisodePipeline base, String step, String status,
                                                     JSONObject progress, String errorMessage) {
        return new ComicDramaDtos.EpisodePipeline(base.id(), base.projectId(), base.episodeId(), base.executionMode(),
                step, status, base.config(), progress, errorMessage, base.createdAt(), OffsetDateTime.now());
    }
}
