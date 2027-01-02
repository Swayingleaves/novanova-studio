package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.formatIsoTime;
import static com.novanovastudio.common.TextUtils.firstNonEmpty;
import com.novanovastudio.service.TeamTaskScopeService;
import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.novanovastudio.common.WebsiteLanguage;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AudioInputSupport;
import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenEstimator;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderAdapterRegistry;
import com.novanovastudio.ai.AiErrorDetails;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.AiProviderRequestTracking;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.MediaTokenBillingSupport;
import com.novanovastudio.ai.SeedanceFrameSupport;
import com.novanovastudio.ai.TextTaskUsageSupport;
import com.novanovastudio.ai.ThinkingEffortSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoGenerationConstraintSupport;
import com.novanovastudio.ai.VideoResolution;
import com.novanovastudio.agent.workflow.VideoWorkflowRegistry;
import com.novanovastudio.agent.workflow.VideoWorkflowDefinition;
import com.novanovastudio.ai.provider.CustomProviderAdapter;
import com.novanovastudio.ai.provider.EvolinkMidjourneySupport;
import com.novanovastudio.ai.provider.EvolinkSeedAudioSupport;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.AudioBillingConfiguration;
import com.novanovastudio.dto.GenerationStyleDtos;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.dto.VideoGenerationConstraints;
import com.novanovastudio.entity.AiGenerationTask;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.AiTaskEventPublisher;
import com.novanovastudio.task.AiTaskQueue;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import com.novanovastudio.task.ModelTaskQueue;
import com.novanovastudio.task.RedisTaskLock;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        AiTaskService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式AI任务服务
 * @createTime   2026-06-24 18:55:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class AiTaskService {

    /** 持久化任务的团队作用域恢复。 */
    private final TeamTaskScopeService teamTaskScopeService;

    /** 图片任务类型 */
    private static final String TYPE_IMAGE = AiTaskTypes.IMAGE;

    /** 视频任务类型 */
    private static final String TYPE_VIDEO = AiTaskTypes.VIDEO;

    /** 文本任务类型 */
    private static final String TYPE_TEXT = AiTaskTypes.TEXT;

    /** 音频任务类型 */
    private static final String TYPE_AUDIO = AiTaskTypes.AUDIO;

    /** 按次计费单位。 */
    private static final String CREDIT_UNIT_GENERATION = "generation";

    /** 按秒计费单位。 */
    private static final String CREDIT_UNIT_SECOND = "second";

    /** 按百万 Token 计费单位。 */
    private static final String CREDIT_UNIT_TOKEN = "token";

    /** 等待状态 */
    private static final String STATUS_PENDING = "pending";

    /** 运行状态 */
    private static final String STATUS_RUNNING = "running";

    /** 成功状态 */
    private static final String STATUS_SUCCESS = "success";

    /** 失败状态 */
    private static final String STATUS_FAILED = "failed";

    /** 取消状态 */
    private static final String STATUS_CANCELED = "canceled";

    /** 任务事件类型 */
    private static final String EVENT_TASK = "task";

    /** 流式文本增量事件类型 */
    private static final String EVENT_TEXT_DELTA = "text-delta";

    /** 渠道与模型分隔符 */
    private static final String CHANNEL_MODEL_SEPARATOR = "::";

    /** 业务仓储 */
    private final AiTaskRepository repository;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 业务持久化服务 */
    private final PersistenceService persistenceService;

    /** AI渠道与模型配置服务。 */
    private final ChannelModelConfigService channelModelConfigService;

    /** 对象存储实际删除。 */
    private final StorageBillingService storageBillingService;

    /** 私有存储桶读地址签发 */
    private final MediaAccessService mediaAccessService;

    /** 事件发布器 */
    private final AiTaskEventPublisher eventPublisher;

    /** AI任务队列 */
    private final AiTaskQueue taskQueue;

    /** 模型任务执行调度器 */
    private final ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /** AgentScope编排器 */
    private final AgentTaskOrchestrator orchestrator;

    /** AI渠道适配器注册表 */
    private final AiProviderAdapterRegistry adapterRegistry;

    /** 自定义模型渠道适配器，自定义模型任务直接使用，不经过适配器注册表 */
    private final CustomProviderAdapter customProviderAdapter;

    /** 积分服务 */
    private final CreditService creditService;

    /** 响应式事务操作器 */
    private final TransactionalOperator transactionalOperator;

    /** 风格解析服务。 */
    @Autowired
    private GenerationStyleService generationStyleService;

    /** 风格提示词优化服务，懒加载以避免其对本服务的反向依赖形成初始化环。 */
    @Autowired
    @Lazy
    private PromptOptimizationService promptOptimizationService;

    /** 视频技能工作流注册表。 */
    @Autowired
    private VideoWorkflowRegistry videoWorkflowRegistry;

    /** 生图畅享卡服务（可选注入，兼容既有单元测试）。 */
    @Autowired(required = false)
    private ImagePassService imagePassService;

    /** 文本模型按 Token 实时计费服务（可选注入，兼容既有单元测试）。 */
    @Autowired(required = false)
    private TextTokenBillingService textTokenBillingService;

    /** 仅用于单元测试注入文本模型按 Token 计费服务。 */
    void setTextTokenBillingService(TextTokenBillingService textTokenBillingService) {
        this.textTokenBillingService = textTokenBillingService;
    }

    /** 模型调用成功率统计服务。 */
    @Autowired(required = false)
    private ModelSuccessRateService modelSuccessRateService;

    /** Redis 任务分布式锁，用于识别服务重启后失联的运行中任务。 */
    @Autowired(required = false)
    private RedisTaskLock taskLock;

    /** 模型并发队列，用于恢复失联任务前清理残留名额。 */
    @Autowired(required = false)
    private ModelTaskQueue modelTaskQueue;

    /** 定期巡检失联运行中任务的订阅。 */
    private Disposable staleTaskSweepDisposable;

    /**
     * 计算视频技能工作流报价。
     *
     * @param request VideoWorkflowQuoteRequest 报价请求
     * @return Mono<VideoWorkflowQuoteResponse> 报价结果
     */
    public Mono<AiTaskDtos.VideoWorkflowQuoteResponse> quoteVideoWorkflow(AiTaskDtos.VideoWorkflowQuoteRequest request) {
        return WebsiteLanguage.current().flatMap(locale -> quoteVideoWorkflow(request, locale));
    }

    /** 按当前请求语言生成工作流报价说明。
     * @param request AiTaskDtos.VideoWorkflowQuoteRequest 报价参数
     * @param locale Locale 请求语言
     * @return Mono<AiTaskDtos.VideoWorkflowQuoteResponse> 报价结果
     */
    private Mono<AiTaskDtos.VideoWorkflowQuoteResponse> quoteVideoWorkflow(AiTaskDtos.VideoWorkflowQuoteRequest request, Locale locale) {
        if (request == null || !StringUtils.hasText(request.workflowType())) {
            return Mono.just(unavailable(SystemMessage.of("business.noVideoWorkflowSelected").render(locale), null));
        }
        VideoWorkflowDefinition definition;
        try {
            definition = videoWorkflowRegistry.require(request.workflowType());
        } catch (BusinessException exception) {
            return Mono.just(unavailable(exception.getSystemMessage().render(locale), request.workflowType()));
        }
        VideoWorkflowDefinition.VideoWorkflowQuotePlan quotePlan;
        try {
            quotePlan = definition.buildQuotePlan(request)
                    .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.workflowHasNoQuoteDefinition", definition.workflowType())));
        } catch (BusinessException exception) {
            return Mono.just(unavailable(exception.getSystemMessage().render(locale), request.workflowType()));
        }
        java.util.LinkedHashSet<String> capabilitySet = quotePlan.stages().stream()
                .flatMap(stage -> java.util.stream.Stream.concat(stage.requiredCapabilities().stream(),
                        stage.videoGenerationModes().stream()))
                .collect(java.util.stream.Collectors.toCollection(java.util.LinkedHashSet::new));
        List<VideoWorkflowDefinition.VideoWorkflowQuoteStage> stages = quoteStages(quotePlan, request.stage());
        if (stages.isEmpty()) {
            return Mono.just(unavailable(SystemMessage.of("business.unsupportedWorkflowQuoteStage").render(locale), request.workflowType()));
        }
        Mono<Void> constraintsCheck = "image".equals(request.stage()) ? validateVideoWorkflowConstraints(request) : Mono.empty();
        return constraintsCheck.thenMany(Flux.fromIterable(stages))
                .concatMap(stage -> quoteStage(request, stage)
                        .map(quote -> new StageQuoteAttempt(new AiTaskDtos.VideoWorkflowStageQuote(quote.role(), workflowStageLabel(quote.role(), quote.displayName(), locale), quote.taskType(), quote.model(), quote.taskCount(), quote.credits(), quote.videoGenerationMode()), null))
                        .onErrorResume(BusinessException.class, exception -> Mono.just(new StageQuoteAttempt(null, exception.getSystemMessage().render(locale)))))
                .collectList()
                .map(attempts -> {
                    List<AiTaskDtos.VideoWorkflowStageQuote> succeeded = attempts.stream()
                            .map(StageQuoteAttempt::quote).filter(java.util.Objects::nonNull).toList();
                    String firstError = attempts.stream().map(StageQuoteAttempt::error)
                            .filter(StringUtils::hasText).findFirst().orElse("");
                    // 部分阶段不可用时仍返回阶段骨架，供前端展示工作流构成与图片参数选择
                    List<AiTaskDtos.VideoWorkflowStageQuote> stageSkeleton = new java.util.ArrayList<>();
                    for (int index = 0; index < attempts.size(); index++) {
                        AiTaskDtos.VideoWorkflowStageQuote quote = attempts.get(index).quote();
                        if (quote != null) {
                            stageSkeleton.add(quote);
                            continue;
                        }
                        VideoWorkflowDefinition.VideoWorkflowQuoteStage declared = stages.get(index);
                        stageSkeleton.add(new AiTaskDtos.VideoWorkflowStageQuote(declared.role(), workflowStageLabel(declared.role(), declared.displayName(), locale),
                                declared.taskType(), null, declared.taskCount(), null, null));
                    }
                    if (StringUtils.hasText(firstError)) {
                        return new AiTaskDtos.VideoWorkflowQuoteResponse(false, definition.workflowType(),
                                List.copyOf(stageSkeleton), null, firstError, List.copyOf(capabilitySet));
                    }
                    BigDecimal total = succeeded.stream().map(AiTaskDtos.VideoWorkflowStageQuote::credits).reduce(BigDecimal.ZERO, BigDecimal::add);
                    succeeded.stream().map(AiTaskDtos.VideoWorkflowStageQuote::videoGenerationMode)
                            .filter(StringUtils::hasText).forEach(capabilitySet::add);
                    return new AiTaskDtos.VideoWorkflowQuoteResponse(true, definition.workflowType(), succeeded,
                            total, "", List.copyOf(capabilitySet));
                }).onErrorResume(BusinessException.class, exception -> Mono.just(unavailable(exception.getSystemMessage().render(locale), request.workflowType())));
    }

    /**
     * 在工作流图片阶段启动前，按视频阶段预计生成的素材数量校验自定义模型限制。
     * @param request VideoWorkflowQuoteRequest 包含视频比例和时长的工作流参数
     * @return Mono<Void> 所有视频阶段限制均满足的完成信号
     * @throws BusinessException 配置或预计输入不满足限制时抛出
     */
    public Mono<Void> validateVideoWorkflowConstraints(AiTaskDtos.VideoWorkflowQuoteRequest request) {
        return Mono.defer(() -> {
            var plan = videoWorkflowRegistry.require(request.workflowType()).buildQuotePlan(request)
                    .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.workflowHasNoQuoteDefinition", request.workflowType())));
            return Flux.fromIterable(plan.stages()).filter(stage -> TYPE_VIDEO.equals(stage.taskType()))
                    .concatMap(stage -> resolveModel(TYPE_VIDEO, request.model()).doOnNext(model -> {
                        if (!model.isCustomModel()) return;
                        BusinessException firstError = null;
                        for (String mode : stage.videoGenerationModes()) {
                            if (model.capabilities() == null || !model.capabilities().contains(mode)) continue;
                            try {
                                int videoRefCount = (int) stage.referenceRoles().stream()
                                        .filter(role -> role != null && role.endsWith("_video")).count();
                                int imageRefCount = stage.referenceRoles().size() - videoRefCount;
                                VideoGenerationConstraintSupport.validateInput(mode, model.customModelConfig() == null ? null : model.customModelConfig().get(mode), model.capabilities(),
                                        request.size(), videoSeconds(stage.parameters()), imageRefCount, videoRefCount, 0);
                                return;
                            } catch (BusinessException exception) {
                                if (firstError == null) firstError = exception;
                            }
                        }
                        if (firstError != null) throw firstError;
                        throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoModelLacksRequiredWorkflowCapabilities"));
                    })).then();
        });
    }

    /**
     * 按请求阶段筛选工作流报价，避免图片阶段被后续视频阶段的价格配置阻断。
     *
     * @param quotePlan VideoWorkflowQuotePlan 工作流报价计划
     * @param stage String 报价阶段，image、video或空值（完整工作流）
     * @return List<VideoWorkflowQuoteStage> 待报价阶段
     */
    private List<VideoWorkflowDefinition.VideoWorkflowQuoteStage> quoteStages(
            VideoWorkflowDefinition.VideoWorkflowQuotePlan quotePlan, String stage) {
        if (!StringUtils.hasText(stage)) return quotePlan.stages();
        if (!"image".equals(stage) && !"video".equals(stage)) return List.of();
        List<VideoWorkflowDefinition.VideoWorkflowQuoteStage> matched = quotePlan.stages().stream()
                .filter(item -> "image".equals(stage) == "image".equals(item.modelType()))
                .toList();
        // 单阶段纯视频工作流（如白模运镜）没有图片阶段，请求 image 阶段时回退返回其全部阶段，避免误报不受支持
        if (matched.isEmpty() && "image".equals(stage)
                && quotePlan.stages().stream().noneMatch(item -> "image".equals(item.modelType()))) {
            return quotePlan.stages();
        }
        return matched;
    }

    /** 单阶段报价尝试结果：定价失败时保留错误信息。 */
    private record StageQuoteAttempt(AiTaskDtos.VideoWorkflowStageQuote quote, String error) {
    }

    /** 计算工作流单阶段报价。 */
    private Mono<AiTaskDtos.VideoWorkflowStageQuote> quoteStage(
            AiTaskDtos.VideoWorkflowQuoteRequest request, VideoWorkflowDefinition.VideoWorkflowQuoteStage stage) {
        String selectedModel = "image".equals(stage.modelType()) ? request.imageModel() : request.model();
        if (!StringUtils.hasText(selectedModel)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.selectAModelForWorkflowStage", SystemMessage.of("image".equals(stage.modelType()) ? "business.image" : "business.video"))));
        }
        String taskType = stage.taskType();
        return resolveModel(taskType, selectedModel).map(model -> {
            Set<String> capabilities = model.capabilities() == null ? Set.of() : Set.copyOf(model.capabilities());
            if (!capabilities.containsAll(stage.requiredCapabilities())) {
                String missing = stage.requiredCapabilities().stream().filter(capability -> !capabilities.contains(capability)).findFirst().orElse("所需");
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.currentModelLacks", SystemMessage.of("image".equals(stage.modelType()) ? "business.image" : "business.video"), missing));
            }
            List<String> modes = stage.videoGenerationModes().stream().filter(capabilities::contains).toList();
            if (TYPE_VIDEO.equals(taskType) && modes.isEmpty()) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoModelLacksRequiredWorkflowCapabilities"));
            }
            List<AiTaskDtos.AiTaskMediaReference> imageReferences = stage.referenceRoles().stream()
                    .filter(role -> role != null && !role.endsWith("_video"))
                    .map(role -> new AiTaskDtos.AiTaskMediaReference(role, role, "image/png", role,
                            "https://placeholder.invalid/" + role, role)).toList();
            List<AiTaskDtos.AiTaskMediaReference> videoReferences = stage.referenceRoles().stream()
                    .filter(role -> role != null && role.endsWith("_video"))
                    .map(role -> new AiTaskDtos.AiTaskMediaReference(role, role, "video/mp4", role,
                            "https://placeholder.invalid/" + role + ".mp4", role)).toList();
            Map<String, Object> parameters = new java.util.LinkedHashMap<>(stage.parameters());
            if (TYPE_VIDEO.equals(taskType) && request.size() != null) parameters.put("size", request.size());
            List<String> candidateModes = modes.isEmpty() ? List.of("") : modes;
            BusinessException firstException = null;
            for (String candidateMode : candidateModes) {
                String mode = candidateMode.isEmpty() ? null : candidateMode;
                AiTaskDtos.CreateAiTaskRequest taskRequest = new AiTaskDtos.CreateAiTaskRequest(taskType, "工作流阶段报价",
                        selectedModel, parameters, imageReferences, videoReferences, AiTaskSources.VIDEO_PAGE, null, null, mode);
                try {
                    BigDecimal credits = CreditAmounts.multiply(calculateTaskCredits(taskRequest, model), stage.taskCount());
                    return new AiTaskDtos.VideoWorkflowStageQuote(stage.role(), stage.displayName(), taskType, selectedModel,
                            stage.taskCount(), credits, mode);
                } catch (BusinessException exception) {
                    if (firstException == null) firstException = exception;
                } catch (ArithmeticException exception) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.workflowQuoteCreditCalculationExceedsRange"));
                }
            }
            throw firstException;
        });
    }

    /** 构造不可用报价。 */
    private AiTaskDtos.VideoWorkflowQuoteResponse unavailable(String reason, String workflowType) {
        return new AiTaskDtos.VideoWorkflowQuoteResponse(false, workflowType, List.of(), null, reason, List.of());
    }

    /** 服务是否正在优雅关闭（停机中断不应把运行中任务误标为失败） */
    private final java.util.concurrent.atomic.AtomicBoolean shuttingDown = new java.util.concurrent.atomic.AtomicBoolean(false);

    /**
     * 服务启动时恢复未完成任务，并开启定期巡检以接管重启后锁过期的失联运行中任务。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void recoverUnfinishedTasks() {
        shuttingDown.set(false);
        taskQueue.ensureConsumerGroup()
                .then(recoverUnfinishedTasksOnce(true))
                .contextWrite(context -> context.put(com.novanovastudio.security.TeamScope.SYSTEM_KEY, true))
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe(
                        ignored -> {
                        },
                        exception -> log.error("启动时恢复AI任务失败", exception)
                );
        if (staleTaskSweepDisposable == null || staleTaskSweepDisposable.isDisposed()) {
            staleTaskSweepDisposable = Flux.interval(Duration.ofSeconds(30))
                    .concatMap(ignored -> recoverUnfinishedTasksOnce(false)
                            .contextWrite(context -> context.put(com.novanovastudio.security.TeamScope.SYSTEM_KEY, true))
                            .onErrorResume(exception -> {
                                log.error("定时巡检恢复AI任务失败", exception);
                                return Mono.empty();
                            }))
                    .subscribeOn(Schedulers.boundedElastic())
                    .subscribe();
        }
    }

    /**
     * 标记服务进入停机流程并停止定时巡检，避免停机中断把正在轮询上游的任务误判为失败。
     */
    @EventListener(org.springframework.context.event.ContextClosedEvent.class)
    public void onContextClosed() {
        shuttingDown.set(true);
        stopRecoverySweeper();
    }

    /**
     * 停止失联任务定时巡检。
     */
    @PreDestroy
    public void stopRecoverySweeper() {
        shuttingDown.set(true);
        if (staleTaskSweepDisposable != null) {
            staleTaskSweepDisposable.dispose();
        }
    }

    /**
     * 执行一轮未完成任务恢复。
     *
     * @param includePending boolean 是否同时派发 pending 任务（启动时为 true，定时巡检为 false）
     * @return Mono<Void> 恢复完成信号
     */
    Mono<Void> recoverUnfinishedTasksOnce(boolean includePending) {
        return repository.listUnfinishedTasks()
                // 按创建时间顺序恢复，避免同一模型的等待任务在并发订阅时乱序。
                .concatMap(task -> Mono.defer(() -> {
                    if (STATUS_PENDING.equals(task.getStatus())) {
                        return includePending ? dispatchRecoveredTask(task) : Mono.empty();
                    }
                    if (STATUS_RUNNING.equals(task.getStatus())) {
                        return recoverRunningTask(task, includePending);
                    }
                    return Mono.empty();
                }).contextWrite(context -> MappedDiagnosticContext.withValues(context, taskLogValues(task))))
                .then();
    }

    /**
     * 结合 Redis 分布式锁恢复失联的运行中任务：
     * 已有上游异步任务ID时直接恢复轮询；未发往供应商时重置重跑；已发往供应商且无上游ID时标记失败。
     *
     * @param task AiGenerationTask 运行中任务
     * @param logWhenLocked boolean 锁仍被持有时是否打印提示日志
     * @return Mono<Void> 恢复结果
     */
    private Mono<Void> recoverRunningTask(AiGenerationTask task, boolean logWhenLocked) {
        Mono<Boolean> lockedMono = taskLock == null ? Mono.just(false) : taskLock.isLocked(task.getId());
        return lockedMono.flatMap(locked -> {
            if (Boolean.TRUE.equals(locked)) {
                if (logWhenLocked) {
                    log.info("AI运行中任务仍持有分布式锁，等待锁释放或过期后自动恢复: taskId={}, taskType={}, providerTaskId={}",
                            task.getId(), task.getTaskType(), task.getProviderTaskId());
                }
                return Mono.empty();
            }
            Mono<Void> releaseStaleSlot = (modelTaskQueue != null && isModelQueueTask(task.getTaskType()) && StringUtils.hasText(task.getModelConfigId()))
                    ? modelTaskQueue.releaseActiveTask(task.getModelConfigId(), task.getId())
                    : Mono.empty();
            if (StringUtils.hasText(task.getProviderTaskId())) {
                log.info("恢复轮询上游AI任务: taskId={}, taskType={}, providerTaskId={}, progress={}",
                        task.getId(), task.getTaskType(), task.getProviderTaskId(), task.getProgress());
                return releaseStaleSlot.then(dispatchRecoveredTask(task));
            }
            if (!Boolean.TRUE.equals(task.getProviderRequestSent())) {
                log.info("重置未发往供应商的失联AI任务并重新入队: taskId={}, taskType={}", task.getId(), task.getTaskType());
                return releaseStaleSlot
                        .then(repository.resetRunningTaskToPending(task.getId()))
                        .flatMap(reset -> Boolean.TRUE.equals(reset) ? dispatchRecoveredTask(task) : Mono.empty());
            }
            log.warn("失联AI任务已发往供应商但缺少上游任务ID，标记为失败: taskId={}, taskType={}, progress={}",
                    task.getId(), task.getTaskType(), task.getProgress());
            return releaseStaleSlot.then(failRecoveredTask(task,
                    new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "服务重启导致任务中断，请重新生成")));
        });
    }

    /**
     * 创建AI生成任务
     *
     * @param request CreateAiTaskRequest 创建任务请求
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createTask(AiTaskDtos.CreateAiTaskRequest request) {
        // 电商任务必须经专用入口验价，并在扣费事务内绑定运行记录。
        if (AiTaskSources.ECOMMERCE.equals(request.generationSource())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "请从电商工具箱提交任务"));
        }
        if (request.parameters() != null && request.parameters().containsKey("systemRetryFree")) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "非法系统内部参数"));
        }
        return createTask(request, response -> Mono.empty());
    }

    /**
     * 使用与真实任务一致的模型解析和计费规则计算单个任务积分，不创建任务也不扣费。
     *
     * @param request 待报价的标准AI任务请求
     * @return 单个任务的精确预计积分
     */
    public Mono<BigDecimal> quoteTaskCredits(AiTaskDtos.CreateAiTaskRequest request) {
        AiTaskDtos.CreateAiTaskRequest normalizedRequest = normalizeVideoGenerationMode(request);
        return resolveModel(normalizedRequest.taskType(), normalizedRequest.model())
                .map(model -> calculateTaskCredits(normalizedRequest, model));
    }

    /**
     * 判断指定文本模型当前是否启用了按 Token 实时计费（存在正数单价）。
     *
     * @param model String 文本模型标识（为空时使用默认文本模型）
     * @return Mono<Boolean> 是否按实际 Token 用量结算
     */
    public Mono<Boolean> isTextModelTokenBilled(String model) {
        return resolveModel(TYPE_TEXT, model)
                .map(resolved -> textTokenBillingService != null
                        ? textTokenBillingService.hasPositiveRateNow(resolved.textBillingConfiguration())
                        : resolved.textBillingConfiguration() != null
                                && resolved.textBillingConfiguration().hasPositiveRateAt(java.time.Instant.now()));
    }

    /**
     * 爆款复刻视频模型轨道能力画像。
     *
     * @param model String 规范化模型标识
     * @param supportsReferenceToVideo boolean 是否可用全能参考视频轨
     * @param supportsImageToVideo boolean 是否可用图生视频轨
     * @param referenceMinSeconds int 全能参考最短秒数
     * @param referenceMaxSeconds int 全能参考最长秒数
     * @param referenceMaxImages int 全能参考最多图片数
     * @param referenceAudioOutput String 全能参考声音输出能力
     * @param referenceAspectRatios List<String> 全能参考支持的比例（自定义模型非空）
     * @param imageMinSeconds int 图生视频最短秒数
     * @param imageMaxSeconds int 图生视频最长秒数
     * @param imageAudioOutput String 图生视频声音输出能力
     * @param imageAspectRatios List<String> 图生视频支持的比例（自定义模型非空）
     * @param resolvedResolution String 实际可用分辨率标识
     */
    public record VideoCloneModelProfile(
            String model,
            boolean supportsReferenceToVideo,
            boolean supportsImageToVideo,
            int referenceMinSeconds,
            int referenceMaxSeconds,
            int referenceMaxImages,
            String referenceAudioOutput,
            List<String> referenceAspectRatios,
            int imageMinSeconds,
            int imageMaxSeconds,
            String imageAudioOutput,
            List<String> imageAspectRatios,
            String resolvedResolution
    ) {
        /** 选择优先执行轨：能全能参考时优先全能参考，否则走图生视频。 */
        public String preferredMode() {
            return supportsReferenceToVideo ? VideoGenerationMode.REFERENCE_TO_VIDEO : VideoGenerationMode.IMAGE_TO_VIDEO;
        }
    }

    /**
     * 确认图片模型已启用图生图。自定义模型还必须有对应的调用配置。
     *
     * @param model 渠道与模型编码
     * @return 校验通过信号
     */
    public Mono<Void> requireImageToImage(String model) {
        return resolveModel(TYPE_IMAGE, model == null ? "" : model.trim()).flatMap(resolved -> {
            List<String> capabilities = resolved.capabilities() == null ? List.of() : resolved.capabilities();
            boolean configured = capabilities.contains("image-to-image")
                    && (!resolved.isCustomModel() || (resolved.customModelConfig() != null && resolved.customModelConfig().containsKey("image-to-image")));
            if (!configured) {
                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.imageToImageModeIsNotConfigured")));
            }
            return Mono.empty();
        });
    }

    /**
     * 确认爆款复刻所选视频模型已启用图生视频或全能参考能力。
     *
     * @param model 渠道与模型编码（为空时检查默认视频模型）
     * @return 校验通过信号
     */
    public Mono<Void> requireVideoCloneModel(String model) {
        return resolveVideoCloneModelProfile(model, "720P").then();
    }

    /**
     * 爆款复刻首帧生图模型能力画像（含最大参考图上限）。
     *
     * @param model              规范化模型标识
     * @param maxReferenceImages 单次图生图允许的最大参考图数量
     */
    public record ImageCloneModelProfile(String model, int maxReferenceImages) {}

    private static final Set<String> VISION_TEXT_API_FORMATS = Set.of(
            "openai", "openrouter", "anthropic", "dashscope", "gemini", "nana", "newapi", "custom");

    /**
     * 确认文本分析模型在系统内可用。
     *
     * @param model 渠道与模型编码（为空时检查默认文本模型）
     * @return 校验通过信号
     */
    public Mono<Void> requireTextModel(String model) {
        return resolveModel(TYPE_TEXT, model == null ? "" : model.trim()).then();
    }

    /**
     * 确认多模态视觉分析模型可用且所属渠道支持图片引用输入。
     *
     * @param model 渠道与模型编码（为空时检查默认文本模型）
     * @return 校验通过信号
     */
    public Mono<Void> requireVisionTextModel(String model) {
        return resolveModel(TYPE_TEXT, model == null ? "" : model.trim()).flatMap(resolved -> {
            String format = resolved.channel() == null || resolved.channel().apiFormat() == null
                    ? ""
                    : resolved.channel().apiFormat().trim().toLowerCase(Locale.ROOT);
            if (!VISION_TEXT_API_FORMATS.contains(format)) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                        "所选分析模型渠道（" + format + "）不支持多模态图片理解，请更换视觉分析模型"));
            }
            return Mono.empty();
        });
    }

    /**
     * 解析爆款复刻首帧图生图模型的参考图上限画像，防止附加锚点图后超出上游限制。
     *
     * @param model 图生图模型标识
     * @return Mono<ImageCloneModelProfile> 首帧生图模型画像
     */
    public Mono<ImageCloneModelProfile> resolveImageCloneModelProfile(String model) {
        return resolveModel(TYPE_IMAGE, model == null ? "" : model.trim()).map(resolved -> {
            String normalizedModel = resolved.channel().id() + CHANNEL_MODEL_SEPARATOR + resolved.model();
            String format = resolved.channel() == null || resolved.channel().apiFormat() == null
                    ? ""
                    : resolved.channel().apiFormat().trim().toLowerCase(Locale.ROOT);
            int maxImages = "dashscope".equals(format) ? 3 : 6;
            if (resolved.isCustomModel() && resolved.customModelConfig() != null) {
                var imgGroup = resolved.customModelConfig().get("image-to-image");
                if (imgGroup != null && imgGroup.videoGenerationConstraints() != null
                        && imgGroup.videoGenerationConstraints().maximumImageCount() != null) {
                    maxImages = imgGroup.videoGenerationConstraints().maximumImageCount();
                }
            }
            return new ImageCloneModelProfile(normalizedModel, Math.max(1, maxImages));
        });
    }

    /**
     * 解析爆款复刻所需的视频模型能力画像与可用分辨率，供智能双轨编排与报价复用。
     *
     * @param model String 视频模型标识（为空时回退平台默认视频模型）
     * @param desiredResolution String 期望分辨率（如 720P、1080P）
     * @return Mono<VideoCloneModelProfile> 视频模型能力画像
     */
    private static final List<String> VIDEO_CLONE_RESOLUTION_FALLBACK_ORDER = List.of(
            VideoResolution.RESOLUTION_720P,
            VideoResolution.RESOLUTION_768P,
            VideoResolution.RESOLUTION_1080P,
            VideoResolution.RESOLUTION_1088P,
            VideoResolution.RESOLUTION_1440P,
            VideoResolution.RESOLUTION_2K,
            VideoResolution.RESOLUTION_480P,
            VideoResolution.RESOLUTION_4K,
            VideoResolution.AUTO
    );

    /**
     * 解析爆款复刻视频模型能力画像（支持模式、时长上下限、参考图上限及音轨开关状态）。
     *
     * @param model String 视频模型标识（为空时回退平台默认视频模型）
     * @param desiredResolution String 期望分辨率（如 720P、1080P）
     * @return Mono<VideoCloneModelProfile> 视频模型能力画像
     */
    public Mono<VideoCloneModelProfile> resolveVideoCloneModelProfile(String model, String desiredResolution) {
        return resolveModel(TYPE_VIDEO, model == null ? "" : model.trim()).map(resolved -> {
            List<String> capabilities = resolved.capabilities() == null ? List.of() : resolved.capabilities();
            VideoBillingConfiguration billing = resolved.videoBillingConfiguration();
            String channelFormat = resolved.channel() == null ? null : resolved.channel().apiFormat();
            String normalizedModel = resolved.channel().id() + CHANNEL_MODEL_SEPARATOR + resolved.model();
            String resolution = StringUtils.hasText(desiredResolution)
                    ? desiredResolution.trim().toLowerCase(Locale.ROOT)
                    : VideoResolution.RESOLUTION_720P;
            if (!VideoResolution.isSupported(resolution)) {
                resolution = VideoResolution.RESOLUTION_720P;
            }

            boolean refCap = capabilities.contains(VideoGenerationMode.REFERENCE_TO_VIDEO);
            boolean imgCap = capabilities.contains(VideoGenerationMode.IMAGE_TO_VIDEO);

            int refMin = 4;
            int refMax = 15;
            int refMaxImg = VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT;
            int imgMin = 4;
            int imgMax = 15;
            List<String> refRatios = List.of();
            List<String> imgRatios = List.of();

            if (resolved.isCustomModel()) {
                var refGroup = resolved.customModelConfig() == null ? null : resolved.customModelConfig().get(VideoGenerationMode.REFERENCE_TO_VIDEO);
                var imgGroup = resolved.customModelConfig() == null ? null : resolved.customModelConfig().get(VideoGenerationMode.IMAGE_TO_VIDEO);
                var refConstraints = refGroup == null ? null : refGroup.videoGenerationConstraints();
                var imgConstraints = imgGroup == null ? null : imgGroup.videoGenerationConstraints();
                refCap = refCap && refConstraints != null
                        && refConstraints.maximumVideoCount() != null && refConstraints.maximumVideoCount() >= 1
                        && refConstraints.maximumImageCount() != null && refConstraints.maximumImageCount() >= 1;
                imgCap = imgCap && imgConstraints != null
                        && imgConstraints.maximumImageCount() != null && imgConstraints.maximumImageCount() >= 1;
                if (refConstraints != null && refConstraints.minimumDurationSeconds() != null && refConstraints.maximumDurationSeconds() != null) {
                    refMin = refConstraints.minimumDurationSeconds();
                    refMax = refConstraints.maximumDurationSeconds();
                }
                if (refConstraints != null && refConstraints.maximumImageCount() != null) {
                    refMaxImg = refConstraints.maximumImageCount();
                }
                if (refConstraints != null && refConstraints.supportedAspectRatios() != null) {
                    refRatios = List.copyOf(refConstraints.supportedAspectRatios());
                }
                if (imgConstraints != null && imgConstraints.minimumDurationSeconds() != null && imgConstraints.maximumDurationSeconds() != null) {
                    imgMin = imgConstraints.minimumDurationSeconds();
                    imgMax = imgConstraints.maximumDurationSeconds();
                }
                if (imgConstraints != null && imgConstraints.supportedAspectRatios() != null) {
                    imgRatios = List.copyOf(imgConstraints.supportedAspectRatios());
                }
            } else if (billing != null) {
                int minD = billing.minimumDurationSeconds() == null ? 1 : Math.max(1, billing.minimumDurationSeconds());
                Integer maxOpt = billing.effectiveMaximumDurationSeconds();
                int maxD = maxOpt == null ? 15 : Math.max(minD, maxOpt);
                refMin = minD;
                refMax = maxD;
                refMaxImg = Math.max(1, billing.effectiveMaximumReferenceImageCount());
                imgMin = minD;
                imgMax = maxD;
                refCap = refCap
                        && billing.effectiveMaximumReferenceVideoCount() >= 1
                        && billing.effectiveMaximumReferenceImageCount() >= 1;
                imgCap = imgCap && billing.effectiveMaximumReferenceImageCount() >= 1;
            }

            // 分别在全能参考与图生视频模式下查找可用定价分辨率（覆盖 768p/1088p/1440p/2k/4k 等档位），优先采用全能参考。
            String resolvedResolution = resolution;
            if (!resolved.isCustomModel() && billing != null) {
                String refResolution = refCap
                        ? findUsableVideoResolution(billing, VideoGenerationMode.REFERENCE_TO_VIDEO, resolution, true)
                        : null;
                String imgResolution = imgCap
                        ? findUsableVideoResolution(billing, VideoGenerationMode.IMAGE_TO_VIDEO, resolution, false)
                        : null;
                if (refResolution != null) {
                    resolvedResolution = refResolution;
                } else if (imgResolution != null) {
                    resolvedResolution = imgResolution;
                }
                refCap = refResolution != null && billing.hasPrice(VideoGenerationMode.REFERENCE_TO_VIDEO, resolvedResolution, true);
                imgCap = imgResolution != null && billing.hasPrice(VideoGenerationMode.IMAGE_TO_VIDEO, resolvedResolution, false);
            }
            if (!refCap && !imgCap) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, "所选视频模型未启用图生视频或全能参考能力");
            }
            String refAudio = VideoAudioSupport.output(channelFormat, resolved.model(), resolved.isCustomModel(),
                    resolved.customModelConfig(), VideoGenerationMode.REFERENCE_TO_VIDEO);
            String imgAudio = VideoAudioSupport.output(channelFormat, resolved.model(), resolved.isCustomModel(),
                    resolved.customModelConfig(), VideoGenerationMode.IMAGE_TO_VIDEO);
            return new VideoCloneModelProfile(normalizedModel, refCap, imgCap, refMin, refMax, refMaxImg,
                    refAudio, refRatios, imgMin, imgMax, imgAudio, imgRatios, resolvedResolution);
        });
    }

    /**
     * 查找指定视频模式在期望分辨率或回退顺序中首个已配置单价的分辨率。
     *
     * @param billing VideoBillingConfiguration 视频分档计费配置
     * @param mode String 视频生成模式
     * @param desired String 期望分辨率
     * @param hasVideoRef boolean 是否包含视频参考输入
     * @return String 命中的可用分辨率，均未定价时返回 null
     */
    private String findUsableVideoResolution(VideoBillingConfiguration billing, String mode,
            String desired, boolean hasVideoRef) {
        if (billing.hasPrice(mode, desired, hasVideoRef)) {
            return desired;
        }
        for (String candidate : VIDEO_CLONE_RESOLUTION_FALLBACK_ORDER) {
            if (billing.hasPrice(mode, candidate, hasVideoRef)) {
                return candidate;
            }
        }
        return null;
    }

    /**
     * 旧Agent循环每次派发前复用统一权限和启用模型校验，不改变已经确定的调用参数。
     * @param model 固定的渠道与模型编码
     * @return 派发权限验证完成信号
     */
    public Mono<Void> requireModelCallAccess(String model) {
        return teamTaskScopeService.requireCurrentActive().then(resolveModel(TYPE_TEXT, model)).then();
    }

    /**
     * 创建AI生成任务，并在任务发布和入队前执行持久化处理。
     *
     * @param request CreateAiTaskRequest 创建任务请求
     * @param beforeEnqueue Function 入队前响应式处理器
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createTask(
            AiTaskDtos.CreateAiTaskRequest request,
            Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> beforeEnqueue) {
        return currentUserProvider.currentUserId().flatMap(userId -> createTaskForUser(userId, request, beforeEnqueue));
    }

    /**
     * 为已完成鉴权的指定用户创建AI生成任务。
     * <p>仅供服务端Agent编排链路调用，避免后台订阅丢失WebFlux安全上下文。</p>
     *
     * @param userId Long 用户ID
     * @param request CreateAiTaskRequest 创建任务请求
     * @param beforeEnqueue Function 入队前响应式处理器
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createTaskForUser(
            Long userId,
            AiTaskDtos.CreateAiTaskRequest request,
            Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> beforeEnqueue) {
        if (!TYPE_VIDEO.equals(request.taskType()) && !TYPE_AUDIO.equals(request.taskType())
                && request.audioReferences() != null && !request.audioReferences().isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioInputIsSupportedForVideoTasksOnly")));
        }
        AiTaskDtos.CreateAiTaskRequest normalizedRequest = normalizeVideoGenerationMode(request);
        boolean allowDeferredImagePromptCheck = TYPE_IMAGE.equals(normalizedRequest.taskType())
                && normalizedRequest.references() != null && normalizedRequest.references().size() >= 2;
        boolean allowDeferredAudioPromptCheck = TYPE_AUDIO.equals(normalizedRequest.taskType())
                && normalizedRequest.videoReferences() != null && !normalizedRequest.videoReferences().isEmpty();
        if (!(TYPE_VIDEO.equals(normalizedRequest.taskType()) && VideoGenerationMode.isSingleVideoOperation(normalizedRequest.videoGenerationMode()))
                && !allowDeferredImagePromptCheck
                && !allowDeferredAudioPromptCheck
                && !StringUtils.hasText(normalizedRequest.prompt())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.promptIsRequired")));
        }
        Mono<Void> videoPreflight = TYPE_VIDEO.equals(normalizedRequest.taskType())
                ? resolveModel(normalizedRequest.taskType(), normalizedRequest.model())
                .flatMap(resolvedModel -> {
                    // 视频请求必须在提示词优化等副作用之前完成模式、素材和报价校验。
                    validateVideoTask(normalizedRequest, resolvedModel);
                    return validateVideoReferences(userId, normalizedRequest, resolvedModel);
                })
                : TYPE_AUDIO.equals(normalizedRequest.taskType())
                ? resolveModel(normalizedRequest.taskType(), normalizedRequest.model())
                .flatMap(resolvedModel -> validateAudioTask(userId, normalizedRequest, resolvedModel))
                : Mono.empty();
        // 校验视频请求后再解析风格，避免无效视频请求创建无关的优化任务。
        return requireTaskStorageWritable(userId, normalizedRequest.taskType()).then(videoPreflight).then(Mono.defer(() -> prepareStyledRequest(userId, normalizedRequest))).flatMap(preparedRequest -> Mono.deferContextual(context -> {
            validateTaskType(preparedRequest.taskType());
            validateGenerationSource(preparedRequest.taskType(), preparedRequest.generationSource());
            return resolveModel(preparedRequest.taskType(), preparedRequest.model()).flatMap(resolvedModel -> {
                    if (!StringUtils.hasText(preparedRequest.prompt())
                            && !(TYPE_VIDEO.equals(preparedRequest.taskType()) && VideoGenerationMode.isSingleVideoOperation(preparedRequest.videoGenerationMode()))
                            && !isMidjourneyMultiImagePromptOptional(preparedRequest, resolvedModel)
                            && !isEvolinkVideoDubbingPromptOptional(preparedRequest, resolvedModel)) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.promptIsRequired")));
                    }
                    return requireTextTaskPositiveBalance(userId, preparedRequest, resolvedModel).then(Mono.defer(() -> {
                String taskId = UUID.randomUUID().toString();
                VideoBillingQuote videoBillingQuote = TYPE_VIDEO.equals(preparedRequest.taskType())
                        ? validateVideoTask(preparedRequest, resolvedModel) : null;
                BigDecimal creditCost = videoBillingQuote == null
                        ? calculateTaskCredits(preparedRequest, resolvedModel) : videoBillingQuote.chargedCredits();
                log.info("创建AI生成任务: taskId={}, userId={}, taskType={}, generationSource={}, model={}, channel={},image={}. imageCount={},video={}. videoCount={},audio={}. audioCount={}",
                        taskId, userId, preparedRequest.taskType(), preparedRequest.generationSource(), preparedRequest.model(), resolvedModel.channel().name(),
                        preparedRequest.references(),
                        preparedRequest.references() == null ? 0 : preparedRequest.references().size(),
                        preparedRequest.videoReferences(),
                        preparedRequest.videoReferences() == null ? 0 : preparedRequest.videoReferences().size(),
                        preparedRequest.audioReferences(),
                        preparedRequest.audioReferences() == null ? 0 : preparedRequest.audioReferences().size());
                AiGenerationTask task = new AiGenerationTask();
                task.setId(taskId);
                // 在入队前保存链路。独立后台任务自行建立链路，不伪造 HTTP 请求标识。
                Map<String, String> diagnostics = MappedDiagnosticContext.values(context);
                String traceId = diagnostics.get(MappedDiagnosticContext.TRACE_ID);
                task.setTraceId(traceId == null ? MappedDiagnosticContext.newTraceId() : traceId);
                task.setOriginRequestId(diagnostics.get(MappedDiagnosticContext.ORIGIN_REQUEST_ID));
                task.setUserId(userId);
                task.setTaskType(preparedRequest.taskType());
                task.setModel(resolvedModel.model());
                task.setProvider(resolvedModel.channel().name());
                task.setModelConfigId(resolvedModel.modelConfigId());
                task.setStatus(STATUS_PENDING);
                task.setProgress(0);
                AiTaskDtos.CreateAiTaskRequest effectiveRequest = videoBillingQuote != null && !resolvedModel.isCustomModel()
                        ? SeedanceFrameSupport.normalizeRequest(preparedRequest, resolvedModel.channel().apiFormat(),
                                resolvedModel.model(), resolvedModel.videoBillingConfiguration().effectiveVideoProtocol())
                        : preparedRequest;
                task.setRequestData(toTaskRequestSnapshot(effectiveRequest, videoBillingQuote, creditCost));
                task.setResultData("{}");
                Mono<Void> chargeOrPass = chargeImageTaskWithPassFallback(task, userId, taskId, preparedRequest, resolvedModel, creditCost);
                return teamTaskScopeService.usingModel(resolvedModel.modelConfigId(), repository.createTask(task)
                        .then(chargeOrPass)
                        .then(getTaskResponse(taskId, userId))
                        .flatMap(response -> beforeEnqueue.apply(response).thenReturn(response))
                        .as(transactionalOperator::transactional))
                        .flatMap(response -> Mono.fromRunnable(() -> orchestrator.prepareTask(taskId, effectiveRequest))
                                .subscribeOn(Schedulers.boundedElastic())
                                .then(Mono.defer(() -> eventPublisher.publish(userId, new AiTaskDtos.AiTaskEvent(EVENT_TASK, response))
                                        .then(dispatchTask(task, resolvedModel))
                                        .onErrorResume(exception -> finishTaskWithRefund(task, STATUS_FAILED, SystemMessage.fromThrowable(exception), null)
                                                .flatMap(updated -> Boolean.TRUE.equals(updated)
                                                        ? getTaskResponse(taskId, userId)
                                                                .flatMap(failedTask -> eventPublisher.publish(userId, new AiTaskDtos.AiTaskEvent(EVENT_TASK, failedTask)))
                                                        : Mono.empty())
                                                .then(Mono.error(exception)))))
                                .thenReturn(response));
            }));
            });
        }));
    }

    /**
     * 判断请求是否允许省略提示词（仅 Evolink 非自定义 Midjourney 图片模型且至少提供 2 张参考图）。
     *
     * @param request CreateAiTaskRequest 当前任务请求
     * @param resolvedModel ResolvedModel 已解析的模型与渠道信息
     * @return boolean 允许纯参考图免文本描述时返回 true
     */
    private boolean isMidjourneyMultiImagePromptOptional(AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        return TYPE_IMAGE.equals(request.taskType())
                && request.references() != null
                && request.references().size() >= 2
                && resolvedModel != null
                && !resolvedModel.isCustomModel()
                && resolvedModel.channel() != null
                && "evolink".equalsIgnoreCase(resolvedModel.channel().apiFormat())
                && EvolinkMidjourneySupport.isMidjourneyImageModel(resolvedModel.model());
    }

    /**
     * 判断请求是否允许省略提示词（仅 Evolink 非自定义 Seed Audio 1.5 视频翻配模型）。
     *
     * @param request CreateAiTaskRequest 当前任务请求
     * @param resolvedModel ResolvedModel 已解析的模型与渠道信息
     * @return boolean 为视频翻配模型时返回 true
     */
    private boolean isEvolinkVideoDubbingPromptOptional(AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        return TYPE_AUDIO.equals(request.taskType())
                && resolvedModel != null
                && !resolvedModel.isCustomModel()
                && resolvedModel.channel() != null
                && "evolink".equalsIgnoreCase(resolvedModel.channel().apiFormat())
                && EvolinkSeedAudioSupport.isVideoDubbingModel(resolvedModel.model());
    }

    /**
     * 规范化视频生成模式；携带音频引用时，未声明模式默认使用全能参考。
     *
     * @param request CreateAiTaskRequest 原始任务请求
     * @return CreateAiTaskRequest 写入默认模式后的任务请求
     */
    private AiTaskDtos.CreateAiTaskRequest normalizeVideoGenerationMode(AiTaskDtos.CreateAiTaskRequest request) {
        if (!TYPE_VIDEO.equals(request.taskType())) return request;
        boolean hasVideoReferences = request.videoReferences() != null && !request.videoReferences().isEmpty();
        boolean hasAudioReferences = request.audioReferences() != null && !request.audioReferences().isEmpty();
        boolean hasImageReferences = request.references() != null && !request.references().isEmpty();
        String mode = request.videoGenerationMode();
        if ((mode == null || mode.isBlank()) && request.parameters() != null) {
            Object paramMode = request.parameters().get("videoGenerationMode");
            if (paramMode instanceof String str && !str.isBlank()) {
                mode = str;
            }
        }
        if (mode == null || mode.isBlank()) {
            // 有视频参考进入全能参考；仅有图（含图+音）优先图生视频；仅音频进入全能参考。
            mode = hasVideoReferences ? VideoGenerationMode.REFERENCE_TO_VIDEO
                    : hasImageReferences ? VideoGenerationMode.IMAGE_TO_VIDEO
                    : hasAudioReferences ? VideoGenerationMode.REFERENCE_TO_VIDEO
                    : VideoGenerationMode.TEXT_TO_VIDEO;
        } else {
            mode = mode.trim();
        }
        List<AiTaskDtos.AiTaskMediaReference> references = request.references();
        boolean referencesChanged = false;
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode)
                && references != null && references.size() == 2) {
            List<AiTaskDtos.AiTaskMediaReference> normalizedReferences = new ArrayList<>(2);
            for (int index = 0; index < 2; index++) {
                AiTaskDtos.AiTaskMediaReference reference = references.get(index);
                if (reference != null && !StringUtils.hasText(reference.role())) {
                    String role = VideoGenerationMode.imageRole(null, index, mode);
                    normalizedReferences.add(new AiTaskDtos.AiTaskMediaReference(
                            reference.id(), reference.name(), reference.mimeType(),
                            reference.storageKey(), reference.url(), role));
                    referencesChanged = true;
                } else {
                    normalizedReferences.add(reference);
                }
            }
            if (referencesChanged) {
                references = normalizedReferences;
            }
        }
        if (mode.equals(request.videoGenerationMode()) && !referencesChanged) return request;
        return new AiTaskDtos.CreateAiTaskRequest(request.taskType(), request.prompt(), request.model(), request.parameters(),
                references, request.videoReferences(), request.generationSource(), request.generationStyleIds(),
                request.generationStyleSnapshots(), mode, request.audioReferences());
    }

    /**
     * 解析任务风格并在入队前完成强制提示词优化。
     *
     * @param userId Long 当前用户ID
     * @param request CreateAiTaskRequest 原始任务请求
     * @return Mono<CreateAiTaskRequest> 已替换为优化提示词并携带快照的任务请求
     */
    private Mono<AiTaskDtos.CreateAiTaskRequest> prepareStyledRequest(Long userId, AiTaskDtos.CreateAiTaskRequest request) {
        if ((TYPE_VIDEO.equals(request.taskType()) && VideoGenerationMode.isSingleVideoOperation(request.videoGenerationMode())
                || TYPE_IMAGE.equals(request.taskType()))
                && !StringUtils.hasText(request.prompt())) {
            return Mono.just(request);
        }
        List<Long> ids = request.generationStyleIds() == null ? List.of() : request.generationStyleIds();
        List<GenerationStyleDtos.GenerationStyleSnapshot> snapshots = request.generationStyleSnapshots() == null ? List.of() : request.generationStyleSnapshots();
        if (ids.isEmpty() && snapshots.isEmpty()) return Mono.just(request);
        if (!TYPE_IMAGE.equals(request.taskType()) && !TYPE_VIDEO.equals(request.taskType())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.stylesSupportImageAndVideoTasksOnly")));
        }
        return generationStyleService.resolveStyles(request.taskType(), ids, snapshots)
                .flatMap(styles -> promptOptimizationService.optimizeAndWait(userId, request.taskType(), request.prompt(), styles, response -> Mono.empty())
                        .map(optimizedPrompt -> new AiTaskDtos.CreateAiTaskRequest(
                                request.taskType(), optimizedPrompt, request.model(), request.parameters(), request.references(),
                                request.videoReferences(), request.generationSource(), null, styles, request.videoGenerationMode(), request.audioReferences())));
    }

    /**
     * 分派已持久化的AI任务。
     *
     * @param task AiGenerationTask 已持久化任务
     * @param resolvedModel ResolvedModel 已解析模型
     * @return Mono<Void> 入队结果
     */
    private Mono<Void> dispatchTask(AiGenerationTask task, ResolvedModel resolvedModel) {
        if (isModelQueueTask(task.getTaskType())) {
            return modelTaskExecutionDispatcher.enqueue(resolvedModel.modelConfigId(), task.getId());
        }
        return taskQueue.enqueue(task.getId());
    }

    /**
     * 分派服务启动时恢复的任务。
     *
     * @param task AiGenerationTask 待恢复任务
     * @return Mono<Void> 恢复入队结果
     */
    private Mono<Void> dispatchRecoveredTask(AiGenerationTask task) {
        if (!isModelQueueTask(task.getTaskType())) {
            return taskQueue.enqueue(task.getId());
        }
        if (!StringUtils.hasText(task.getModelConfigId())) {
            return failRecoveredTask(task, new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskHasNoModelConfigurationID")));
        }
        return modelTaskExecutionDispatcher.enqueue(task.getModelConfigId(), task.getId())
                .onErrorResume(exception -> failRecoveredTask(task, exception));
    }

    /**
     * 将无法恢复的任务标记为失败并发布状态事件。
     *
     * @param task AiGenerationTask 无法恢复的任务
     * @param exception Throwable 恢复异常
     * @return Mono<Void> 失败处理结果
     */
    private Mono<Void> failRecoveredTask(AiGenerationTask task, Throwable exception) {
        SystemMessage message = SystemMessage.of("system.taskRecoveredFailed", SystemMessage.fromThrowable(exception));
        return finishTaskWithRefund(task, STATUS_FAILED, message, null)
                .flatMap(updated -> Boolean.TRUE.equals(updated)
                        ? getTaskResponse(task.getId(), task.getUserId())
                                .flatMap(response -> eventPublisher.publish(task.getUserId(), new AiTaskDtos.AiTaskEvent(EVENT_TASK, response)))
                        : Mono.empty())
                .then();
    }

    /**
     * 查询当前用户任务列表
     *
     * @param statuses List<String> 状态列表
     * @return Mono<List<AiGenerationTaskResponse>> 任务列表
     */
    public Mono<List<AiTaskDtos.AiGenerationTaskResponse>> listTasks(List<String> statuses) {
        return currentUserProvider.currentUserId().flatMap(userId -> listTasksForUser(userId, statuses));
    }

    /**
     * 查询指定用户任务列表。
     *
     * @param userId Long 用户ID
     * @param statuses List<String> 状态列表
     * @return Mono<List<AiGenerationTaskResponse>> 任务列表
     */
    public Mono<List<AiTaskDtos.AiGenerationTaskResponse>> listTasksForUser(Long userId, List<String> statuses) {
        return repository.listTasks(userId, statuses)
                .concatMap(this::taskResponse)
                .collectList();
    }

    /**
     * 再次查询已失败、但已经拿到供应商任务号的任务。只恢复轮询，不重新提交。
     *
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTaskResponse> 重新打开后的任务
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> requeryFailedTask(String taskId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getTask(userId, taskId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.taskNotFound"))))
                .flatMap(task -> {
                    if (!STATUS_FAILED.equals(task.getStatus()) || !StringUtils.hasText(task.getProviderTaskId())) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCannotRequery")));
                    }
                    return repository.reopenFailedTask(userId, taskId).flatMap(reopened -> {
                        if (!Boolean.TRUE.equals(reopened)) {
                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCannotRequery")));
                        }
                        log.info("再次查询失败的上游任务: taskId={}, providerTaskId={}", taskId, task.getProviderTaskId());
                        return dispatchRecoveredTask(task).then(getTaskResponse(taskId, userId));
                    });
                }));
    }

    /**
     * 查询当前用户单个任务。
     *
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> getTask(String taskId) {
        return currentUserProvider.currentUserId().flatMap(userId -> getTaskForUser(userId, taskId));
    }

    /**
     * 查询指定用户单个任务。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> getTaskForUser(Long userId, String taskId) {
        return repository.getTask(userId, taskId)
                .flatMap(this::taskResponse)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.taskNotFound"))));
    }

    /**
     * 订阅指定任务的状态事件，供服务端等待链路在任务状态变化时立即响应。
     *
     * @param taskId String 任务ID
     * @return Flux<AiGenerationTaskResponse> 任务状态事件流
     */
    public Flux<AiTaskDtos.AiGenerationTaskResponse> watchTask(String taskId) {
        return eventPublisher.watchTask(taskId)
                .filter(event -> EVENT_TASK.equals(event.type()) && event.task() != null)
                .map(AiTaskDtos.AiTaskEvent::task);
    }

    /**
     * 取消AI生成任务，默认不放弃退款。
     *
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> cancelTask(String taskId) {
        return cancelTask(taskId, false);
    }

    /**
     * 取消AI生成任务。图片和视频请求尚未发出时退款；已经发出时必须确认放弃退款。
     *
     * @param taskId String 任务ID
     * @param forfeitRefund boolean 是否确认取消已发送的请求且不退款
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> cancelTask(String taskId, boolean forfeitRefund) {
        return currentUserProvider.currentUserId().flatMap(userId -> cancelTaskForUser(userId, taskId, forfeitRefund));
    }

    /**
     * 取消指定用户的AI生成任务，并在请求尚未发出时退款。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> cancelTaskForUser(Long userId, String taskId) {
        return cancelTaskForUser(userId, taskId, false);
    }

    /**
     * 取消指定用户的AI生成任务。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @param forfeitRefund boolean 是否确认取消已发送的图片或视频请求且不退款
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> cancelTaskForUser(Long userId, String taskId, boolean forfeitRefund) {
        return repository.getTask(userId, taskId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.taskNotFound"))))
                .flatMap(task -> {
                    if (isTerminal(task.getStatus())) {
                        return publishTask(task);
                    }
                    Map<String, Object> values = new java.util.LinkedHashMap<>();
                    values.put("status", STATUS_CANCELED);
                    values.put("progress", 100);
                    SystemMessage.putTaskFields(values, SystemMessage.of("system.taskCanceled"));
                    values.put("completed_at", OffsetDateTime.now());
                    return repository.cancelActiveTask(taskId, values, forfeitRefund)
                            .flatMap(providerRequestSent -> (Boolean.TRUE.equals(providerRequestSent)
                                    ? Mono.<Void>empty()
                                    : refundTaskCreditsAndImagePass(task.getUserId(), taskId, task.getTaskType()))
                                    .thenReturn(providerRequestSent))
                            .as(transactionalOperator::transactional)
                            .flatMap(providerRequestSent -> {
                                log.info("取消AI生成任务: taskId={}, userId={}, forfeitRefund={}, providerRequestSent={}", taskId, userId, forfeitRefund, providerRequestSent);
                                return eventPublisher.markCancelRequested(taskId).then(publishTask(task));
                            })
                            .switchIfEmpty(Mono.defer(() -> repository.getTask(userId, taskId)
                                    .flatMap(latest -> {
                                        if (isTerminal(latest.getStatus())) {
                                            return publishTask(latest);
                                        }
                                        if (isImageOrVideo(latest.getTaskType()) && Boolean.TRUE.equals(latest.getProviderRequestSent())) {
                                            log.info("拒绝取消已发送的图片或视频任务: taskId={}, userId={}", taskId, userId);
                                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.providerRequestAlreadySentCannotCancel")));
                                        }
                                        return publishTask(latest);
                                    })));
                });
    }

    /**
     * 查询是否存在已经发往供应商且尚未结束的图片或视频任务。
     *
     * @param taskIds List<String> 任务ID
     * @return Mono<Boolean> 是否存在
     */
    public Mono<Boolean> hasSubmittedMediaTask(List<String> taskIds) {
        return repository.hasSubmittedMediaTask(taskIds);
    }

    /**
     * 标记图片或视频生成请求已经发往供应商。任务已取消时返回 false，调用方不得继续发送。
     *
     * @param taskId String 任务ID
     * @return Mono<Boolean> true 表示请求可以发送
     */
    public Mono<Boolean> markProviderRequestSent(String taskId) {
        return repository.markProviderRequestSent(taskId)
                .flatMap(updated -> {
                    if (Boolean.TRUE.equals(updated)) {
                        log.info("图片或视频生成请求已发往供应商: taskId={}", taskId);
                        return repository.getTaskById(taskId)
                                .flatMap(task -> publishTask(task).thenReturn(true))
                                .defaultIfEmpty(true);
                    }
                    return repository.getTaskById(taskId)
                            .map(task -> Boolean.TRUE.equals(task.getProviderRequestSent()) && !isTerminal(task.getStatus()))
                            .defaultIfEmpty(false);
                });
    }

    /**
     * 订阅当前用户AI任务事件
     *
     * @return Flux<ServerSentEvent<AiTaskEvent>> SSE事件流
     */
    public Flux<ServerSentEvent<AiTaskDtos.AiTaskEvent>> subscribe() {
        // 将当前用户绑定到事件发布器维护的响应式事件流。
        return currentUserProvider.currentUserId()
                .flatMapMany(userId -> teamTaskScopeService.guardEvents(eventPublisher.subscribe(userId)))
                .map(event -> ServerSentEvent.<AiTaskDtos.AiTaskEvent>builder()
                        .event(event.type())
                        .data(event)
                        .build());
    }

    /**
     * 查询服务端AI模型列表
     *
     * @return Mono<AiModelListResponse> 模型列表
     */
    public Mono<AiTaskDtos.AiModelListResponse> listModels() {
        // 模型目录仅向已登录用户开放，并且严禁返回渠道地址或密钥。
        Mono<Map<String, com.novanovastudio.dto.ModelStatsDtos.ModelSuccessRateStats>> statsMono = modelSuccessRateService == null
                ? Mono.just(Map.of())
                : modelSuccessRateService.getSuccessRateStatsMap();
        return currentUserProvider.currentUserId().then(Mono.defer(() -> Mono.zip(
                        channelModelConfigService.getPlatformAiChannels(), channelModelConfigService.getPlatformModelConfigs(), statsMono)))
                .map(tuple -> {
                    List<AiTaskDtos.AiChannelConfig> channels = tuple.getT1();
                    Map<String, com.novanovastudio.dto.ModelStatsDtos.ModelSuccessRateStats> statsByModelConfigId = tuple.getT3();
                    List<AiTaskDtos.AiModelOption> models = tuple.getT2().stream()
                            .map(config -> channels.stream()
                                    .filter(channel -> config.channelId().equals(channel.id())
                                            && channel.models() != null
                                            && channel.models().contains(config.modelName())
                                            && StringUtils.hasText(channel.baseUrl())
                                            && StringUtils.hasText(channel.apiKey()))
                                    .findFirst()
                                    .map(channel -> {
                                        boolean actualCostSettlement = (TYPE_IMAGE.equals(config.modelType())
                                                        || TYPE_VIDEO.equals(config.modelType())
                                                        || TYPE_AUDIO.equals(config.modelType()))
                                                && !Boolean.TRUE.equals(config.isCustomModel())
                                                && isEvolinkCostSettlementActive(channel);
                                        return new AiTaskDtos.AiModelOption(
                                                config.channelId() + CHANNEL_MODEL_SEPARATOR + config.modelName(),
                                                StringUtils.hasText(config.displayName()) ? config.displayName() : config.modelName(), config.modelType(), channel.name(), channel.apiFormat(), config.defaultModel(),
                                                config.creditCost(), config.creditUnit(), config.capabilities(), config.videoBillingConfiguration(), config.modelIcon(), config.ownerTeamId(), config.imageBillingConfiguration(),
                                                Boolean.TRUE.equals(config.isCustomModel()), VideoGenerationConstraintSupport.constraintsByMode(config.customModelConfig()), config.description(),
                                                statsByModelConfigId.get(config.id()), config.textBillingConfiguration(), actualCostSettlement,
                                                config.audioBillingConfiguration());
                                    })
                                    .orElse(null))
                            .filter(java.util.Objects::nonNull)
                            .toList();
                    // 管理端关闭的模型不进入用户可见的模型目录；默认模型判定仍按全量配置，
                    // 关闭某个默认模型时同类型其它已开启模型仍然可用。
                    // 按模型展示名、真实模型名、渠道名称与模型值排序，保证同名及同系列模型排列在一起。
                    List<AiTaskDtos.AiModelOption> availableModels = models.stream()
                            .filter(model -> models.stream().anyMatch(candidate -> model.capability().equals(candidate.capability())
                                    && Boolean.TRUE.equals(candidate.defaultModel())))
                            .filter(model -> tuple.getT2().stream().noneMatch(config -> Boolean.FALSE.equals(config.enabled())
                                    && model.value().equals(config.channelId() + CHANNEL_MODEL_SEPARATOR + config.modelName())))
                            .sorted(MODEL_OPTION_COMPARATOR)
                            .toList();
                    return new AiTaskDtos.AiModelListResponse(availableModels,
                            modelValues(availableModels, TYPE_IMAGE), modelValues(availableModels, TYPE_VIDEO), modelValues(availableModels, TYPE_TEXT), modelValues(availableModels, TYPE_AUDIO));
                });
    }

    /**
     * 执行队列任务
     *
     * @param taskId String 任务ID
     * @return Mono<Void> 执行结果
     */
    public Mono<Void> executeQueuedTask(String taskId) {
        return teamTaskScopeService.execute("ai_generation_tasks", taskId, () -> executeQueuedTaskInTeam(taskId))
                .contextWrite(context -> MappedDiagnosticContext.withValues(context, Map.of(MappedDiagnosticContext.TASK_ID, taskId)));
    }

    /**
     * 从持久化任务恢复日志上下文，避免继承其他请求触发的调度日志字段。
     *
     * @param task 已读取的任务
     * @return 任务执行和恢复流程共用的日志字段
     */
    private Map<String, String> taskLogValues(AiGenerationTask task) {
        Map<String, String> values = new LinkedHashMap<>();
        values.put(MappedDiagnosticContext.TASK_ID, task.getId());
        values.put(MappedDiagnosticContext.USER_ID, task.getUserId().toString());
        if (task.getTraceId() != null) values.put(MappedDiagnosticContext.TRACE_ID, task.getTraceId());
        if (task.getOriginRequestId() != null) values.put(MappedDiagnosticContext.ORIGIN_REQUEST_ID, task.getOriginRequestId());
        return values;
    }

    /**
     * 在原任务空间内执行业务，保留现有错误收尾与退款。
     * @param taskId 任务标识
     * @return 执行完成信号
     */
    private Mono<Void> executeQueuedTaskInTeam(String taskId) {
        // 每次执行前从数据库读取最新任务，避免处理已终止任务。
        return repository.getTaskById(taskId)
                .switchIfEmpty(Mono.fromRunnable(() -> log.info("跳过AI生成任务执行: taskId={}, reason={}", taskId, "任务不存在")).then(Mono.empty()))
                .onErrorResume(exception -> handleExecutionFailure(taskId, exception).then(Mono.empty()))
                .flatMap(task -> Mono.defer(() -> {
                    if (isTerminal(task.getStatus())) {
                        log.info("跳过AI生成任务执行: taskId={}, reason={}", taskId, "任务已终止");
                        return Mono.empty();
                    }
                    log.info("开始执行AI生成任务: taskId={}, userId={}, taskType={}, model={}", taskId, task.getUserId(), task.getTaskType(), task.getModel());
                    return repository.markTaskRunningIfExecutable(taskId)
                            .flatMap(marked -> {
                                if (!Boolean.TRUE.equals(marked)) {
                                    log.info("跳过AI生成任务执行: taskId={}, reason={}", taskId, "任务状态不可执行");
                                    return Mono.empty();
                                }
                                return eventPublisher.isCancelRequested(taskId)
                                        .flatMap(cancelRequested -> {
                                            if (Boolean.TRUE.equals(cancelRequested)) {
                                                return updateTaskState(taskId, STATUS_CANCELED, 100, SystemMessage.of("system.taskCanceled"), null);
                                            }
                                            AiTaskDtos.CreateAiTaskRequest request = JSON.parseObject(task.getRequestData(), AiTaskDtos.CreateAiTaskRequest.class);
                                            log.info("读取AI任务请求快照: taskId={}, imageCount={}, videoCount={}, audioCount={}",
                                                    taskId,
                                                    request.references() == null ? 0 : request.references().size(),
                                                    request.videoReferences() == null ? 0 : request.videoReferences().size(),
                                                    request.audioReferences() == null ? 0 : request.audioReferences().size());
                                            return resolveTaskModel(task, request)
                                                    .flatMap(resolvedModel -> {
                                                        // 已有上游异步任务ID时属于重启恢复轮询，跳过参考素材重新校验；新任务仍完整校验最新配置。
                                                        boolean resumingProviderTask = StringUtils.hasText(task.getProviderTaskId());
                                                        Mono<Void> executionPreflight = TYPE_VIDEO.equals(task.getTaskType()) && !resumingProviderTask
                                                                ? Mono.fromRunnable(() -> validateVideoTask(request, resolvedModel))
                                                                        .then(validateVideoReferences(task.getUserId(), request, resolvedModel))
                                                                : TYPE_AUDIO.equals(task.getTaskType()) && !resumingProviderTask
                                                                        ? validateAudioTask(task.getUserId(), request, resolvedModel)
                                                                        : TYPE_TEXT.equals(task.getTaskType())
                                                                                ? requireTextTaskPositiveBalance(task.getUserId(), request, resolvedModel)
                                                                                : Mono.empty();
                                                        return requireTaskStorageWritable(task.getUserId(), task.getTaskType()).then(executionPreflight).then(Mono.defer(() -> {
                                                        // 自定义模型任务直接使用自定义适配器，不经过适配器注册表。
                                                        AiProviderAdapter adapter = resolvedModel.isCustomModel()
                                                                ? customProviderAdapter
                                                                : adapterRegistry.resolve(resolvedModel.channel(), task.getTaskType());
                                                        AiTaskExecutionContext context = new AiTaskExecutionContext(
                                                                task,
                                                                resolvedModel.channel(),
                                                                resolvedModel.model(),
                                                                resolvedModel.thinkingEnabled(),
                                                                resolvedModel.reasoningEffort(),
                                                                resolvedModel.customBodyParameters(),
                                                                request,
                                                                () -> eventPublisher.isCancelRequested(taskId),
                                                                progress -> updateTaskState(taskId, STATUS_RUNNING, progress, null, null),
                                                                delta -> publishTextDelta(task, delta),
                                                                resolvedModel.isCustomModel(),
                                                                resolvedModel.customModelConfig(),
                                                                resolvedModel.convertImageSizeToPixels(),
                                                                resolvedModel.imageSizeMappings(),
                                                                providerTaskId -> repository.saveProviderTaskId(taskId, providerTaskId),
                                                                resolvedModel.videoBillingConfiguration() == null
                                                                        ? null
                                                                        : resolvedModel.videoBillingConfiguration().effectiveVideoProtocol(),
                                                                resolvedModel.evolinkQualityAsResolution()
                                                        );
                                                        return teamTaskScopeService.requireActive(task.getUserId()).then(Mono.defer(() -> adapter.execute(context))
                                                                .flatMap(result -> settleMediaTokenBillingIfNeeded(task, request, resolvedModel, result))
                                                                .flatMap(result -> settleTextTokenBillingIfNeeded(task, request, resolvedModel, result))
                                                                .contextWrite(teamContext -> {
                                                                    reactor.util.context.Context contextWithTeam = teamContext.put(com.novanovastudio.security.TeamScope.IN_FLIGHT_KEY, true);
                                                                    if (!isImageOrVideo(task.getTaskType())) {
                                                                        return contextWithTeam;
                                                                    }
                                                                    return contextWithTeam.put(AiProviderRequestTracking.CONTEXT_KEY, (Supplier<Mono<Boolean>>) () -> markProviderRequestSent(taskId));
                                                                }));
                                                        }));
                                                    })
                                                    .flatMap(result -> updateTaskState(taskId, STATUS_SUCCESS, 100, null, toJson(result)))
                                                    .doOnSuccess(ignored -> log.info("AI生成任务执行成功: taskId={}", taskId));
                                        });
                            });
                })
                        .onErrorResume(exception -> handleExecutionFailure(taskId, exception))
                        .contextWrite(context -> MappedDiagnosticContext.withValues(context, taskLogValues(task))));
    }

    /**
     * 在任务对应的日志上下文内处理读取或执行异常。
     *
     * @param taskId 任务标识
     * @param exception 读取或执行异常
     * @return 取消或失败收尾完成信号
     */
    private Mono<Void> handleExecutionFailure(String taskId, Throwable exception) {
        if (shuttingDown.get()) {
            log.info("服务正在关闭，保留AI任务运行中状态等待重启后恢复轮询: taskId={}", taskId);
            return Mono.empty();
        }
        return eventPublisher.isCancelRequested(taskId).flatMap(cancelRequested -> {
            if (Boolean.TRUE.equals(cancelRequested)) {
                log.info("AI生成任务已取消: taskId={}", taskId);
                return updateTaskState(taskId, STATUS_CANCELED, 100, SystemMessage.of("system.taskCanceled"), null);
            }
            log.error("AI生成任务执行失败: taskId={}", taskId, exception);
            AiErrorDetails error = AiErrorSupport.fromThrowable(exception, "task", "execution");
            return updateTaskState(taskId, STATUS_FAILED, 100, SystemMessage.fromThrowable(exception),
                    toJson(AiErrorSupport.errorData(error)));
        });
    }

    /**
     * 按任务类型校验 AI 任务账号准入；文本任务不产出媒体文件，其余媒体任务在云存储已满时仍允许生成并回显临时链接。
     *
     * @param userId Long 任务所属用户ID
     * @param taskType String 任务类型
     * @return Mono<Void> 校验完成信号
     */
    private Mono<Void> requireTaskStorageWritable(Long userId, String taskType) {
        if (TYPE_TEXT.equals(taskType)) {
            return Mono.empty();
        }
        return persistenceService.requireTaskStorageEligible(userId);
    }

    /**
     * 更新任务状态并发布事件
     *
     * @param taskId String 任务ID
     * @param status String 状态
     * @param progress int 进度
     * @param errorMessage String 错误信息
     * @param resultData String 结果JSON
     * @return Mono<Void> 更新结果
     */
    private Mono<Void> updateTaskState(String taskId, String status, int progress, SystemMessage errorMessage, String resultData) {
        // 更新前重新读取任务，避免任务被删除后继续发布事件。
        return repository.getTaskById(taskId)
                .flatMap(task -> {
                    Map<String, Object> values = new java.util.LinkedHashMap<>();
                    values.put("status", status);
                    values.put("progress", progress);
                    SystemMessage.putTaskFields(values, errorMessage);
                    if (STATUS_RUNNING.equals(status) && task.getStartedAt() == null) {
                        values.put("started_at", OffsetDateTime.now());
                    }
                    if (isTerminal(status)) {
                        values.put("completed_at", OffsetDateTime.now());
                    }
                    return repository.updateTaskIfNotTerminal(taskId, values, resultData)
                            .flatMap(updated -> {
                                if (!Boolean.TRUE.equals(updated)) {
                                    return Mono.just(false);
                                }
                                if (STATUS_SUCCESS.equals(status)) {
                                    Mono<Boolean> restored = TYPE_IMAGE.equals(task.getTaskType()) && imagePassService != null
                                            ? imagePassService.restoreRefundedConsumption(taskId) : Mono.just(false);
                                    return restored.flatMap(byPass -> byPass ? Mono.just(true)
                                            : creditService.chargeRefundedTask(task.getUserId(), taskId, task.getTaskType()).thenReturn(true));
                                }
                                if (!STATUS_FAILED.equals(status) && !STATUS_CANCELED.equals(status)) {
                                    return Mono.just(true);
                                }
                                if (!STATUS_CANCELED.equals(status)) {
                                    return refundTaskCreditsAndImagePass(task.getUserId(), taskId, task.getTaskType()).thenReturn(true);
                                }
                                // 取消时重新读取标记：供应商请求已经发出则不退款，失败仍按原路径退款。
                                return repository.getTaskById(taskId)
                                        .flatMap(latest -> Boolean.TRUE.equals(latest.getProviderRequestSent())
                                                ? Mono.just(true)
                                                : refundTaskCreditsAndImagePass(task.getUserId(), taskId, task.getTaskType()).thenReturn(true));
                            })
                            .as(transactionalOperator::transactional)
                            .flatMap(updated -> {
                                if (!Boolean.TRUE.equals(updated)) {
                                    return Mono.empty();
                                }
                                // 仅统计进入成功或失败终态的模型调用，用户主动取消不计入失败率。
                                Mono<Void> recordStats = (modelSuccessRateService != null && (STATUS_SUCCESS.equals(status) || STATUS_FAILED.equals(status)))
                                        ? modelSuccessRateService.recordCallResult(task.getModelConfigId(), STATUS_SUCCESS.equals(status))
                                        : Mono.empty();
                                return recordStats.then(getTaskResponse(taskId, task.getUserId())
                                        .flatMap(response -> eventPublisher.publish(task.getUserId(), new AiTaskDtos.AiTaskEvent(EVENT_TASK, response))));
                            });
                })
                .then();
    }

    private List<String> resultStorageKeys(String resultData) {
        JSONObject result = parseJson(resultData);
        LinkedHashSet<String> keys = new LinkedHashSet<>();
        addStorageKey(keys, result.getString("storageKey"));
        addStorageKey(keys, result.getJSONObject("item"));
        JSONArray items = result.getJSONArray("items");
        if (items != null) {
            for (int index = 0; index < items.size(); index++) {
                addStorageKey(keys, items.getJSONObject(index));
            }
        }
        return List.copyOf(keys);
    }

    private void addStorageKey(Set<String> keys, JSONObject item) {
        if (item == null) {
            return;
        }
        addStorageKey(keys, item.getString("storageKey"));
        // 音频任务结果可能嵌套伴生视频与字幕文件存储键。
        JSONObject video = item.getJSONObject("video");
        if (video != null) {
            addStorageKey(keys, video.getString("storageKey"));
        }
        addNestedStorageKeys(keys, item.getJSONArray("subtitles"));
        addNestedStorageKeys(keys, item.getJSONArray("sourceSubtitles"));
    }

    /**
     * 从字幕或子媒体数组中提取存储键。
     *
     * @param keys Set<String> 目标存储键集合
     * @param array JSONArray 子媒体数组
     */
    private void addNestedStorageKeys(Set<String> keys, JSONArray array) {
        if (array == null) {
            return;
        }
        for (int index = 0; index < array.size(); index++) {
            JSONObject entry = array.getJSONObject(index);
            if (entry != null) {
                addStorageKey(keys, entry.getString("storageKey"));
            }
        }
    }

    private void addStorageKey(Set<String> keys, String storageKey) {
        if (StringUtils.hasText(storageKey)) {
            keys.add(storageKey);
        }
    }

    /**
     * 将任务更新为失败或取消并退还原始积分。
     *
     * @param task AiGenerationTask AI任务
     * @param status String 目标终态
     * @param errorMessage String 终态说明
     * @param resultData String 结果JSON
     * @return Mono<Boolean> 是否成功从未结束状态更新
     */
    private Mono<Boolean> finishTaskWithRefund(AiGenerationTask task, String status, SystemMessage errorMessage, String resultData) {
        Map<String, Object> values = new java.util.LinkedHashMap<>();
        values.put("status", status);
        values.put("progress", 100);
        SystemMessage.putTaskFields(values, errorMessage);
        values.put("completed_at", OffsetDateTime.now());
        return repository.updateTaskIfNotTerminal(task.getId(), values, resultData)
                .flatMap(updated -> Boolean.TRUE.equals(updated)
                        ? refundTaskCreditsAndImagePass(task.getUserId(), task.getId(), task.getTaskType()).thenReturn(true)
                        : Mono.just(false))
                .as(transactionalOperator::transactional);
    }

    /** 生图任务优先尝试生图畅享卡扣减每日额度，未命中或超额时自动回退按积分扣费。 */
    private Mono<Void> chargeImageTaskWithPassFallback(AiGenerationTask task, Long userId, String taskId,
                                                       AiTaskDtos.CreateAiTaskRequest request,
                                                       ResolvedModel resolvedModel, BigDecimal creditCost) {
        if (!TYPE_IMAGE.equals(request.taskType()) || imagePassService == null
                || creditCost == null || creditCost.signum() <= 0) {
            return creditService.chargeTask(userId, taskId, creditCost, request.taskType(), request.generationSource());
        }
        String modelKey = resolvedModel.channel().id() + "::" + resolvedModel.model();
        String resolution = imageResolution(request.parameters());
        int count = imageCount(request.parameters());
        return imagePassService.tryConsumeForImageTask(userId, taskId, modelKey, resolution, count)
                .flatMap(consumed -> {
                    if (!Boolean.TRUE.equals(consumed)) {
                        return creditService.chargeTask(userId, taskId, creditCost, request.taskType(), request.generationSource());
                    }
                    // 畅享卡抵扣成功后同步把任务快照改为 0 积分并标记抵扣来源，避免结果展示和后续结算误按原价处理。
                    JSONObject snapshot = parseJson(task.getRequestData());
                    snapshot.put("chargedCredits", "0");
                    snapshot.put("imagePassCovered", true);
                    String updatedRequestData = snapshot.toJSONString();
                    task.setRequestData(updatedRequestData);
                    return repository.updateTaskRequestData(taskId, updatedRequestData);
                });
    }

    /** 退还任务占用的积分与生图畅享卡每日额度（均具备幂等性）。 */
    private Mono<Void> refundTaskCreditsAndImagePass(Long userId, String taskId, String taskType) {
        Mono<Void> creditRefund = creditService.refundTask(userId, taskId, taskType);
        if (!TYPE_IMAGE.equals(taskType) || imagePassService == null) {
            return creditRefund;
        }
        return creditRefund.then(imagePassService.refundForImageTask(taskId));
    }

    /**
     * 推送流式文本增量事件
     *
     * @param task AiGenerationTask 当前任务实体
     * @param delta String 增量文本片段
     * @return Mono<Void> 推送结果
     */
    private Mono<Void> publishTextDelta(AiGenerationTask task, String delta) {
        // 携带精简任务快照用于前端关联taskId，delta字段携带增量文本片段。
        AiTaskDtos.AiGenerationTaskResponse snapshot = new AiTaskDtos.AiGenerationTaskResponse(
                task.getId(), task.getTaskType(), task.getModel(), task.getProvider(), task.getStatus(), task.getProgress(), null, null, "", null, "", "", "", "");
        return eventPublisher.publish(task.getUserId(), new AiTaskDtos.AiTaskEvent(EVENT_TEXT_DELTA, snapshot, delta));
    }

    /**
     * 查询任务响应
     *
     * @param taskId String 任务ID
     * @param userId Long 用户ID
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    private Mono<AiTaskDtos.AiGenerationTaskResponse> getTaskResponse(String taskId, Long userId) {
        // 按任务ID和用户ID获取最新响应。
        return repository.getTask(userId, taskId)
                .flatMap(this::taskResponse)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.taskNotFound"))));
    }

    /**
     * 转换任务响应
     *
     * @param task AiGenerationTask 任务实体
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    private Mono<AiTaskDtos.AiGenerationTaskResponse> taskResponse(AiGenerationTask task) {
        JSONObject requestData = parseJson(task.getRequestData());
        // 任务详情、列表和实时事件共用此响应，电商模板及爆款复刻内部模板指令仅供内部执行。
        if (AiTaskSources.ECOMMERCE.equals(requestData.getString("generationSource"))
                || AiTaskSources.VIRAL_CLONE.equals(requestData.getString("generationSource"))) {
            requestData.remove("prompt");
        }
        JSONObject resultData = parseJson(task.getResultData());
        // 结果JSON里的本系统媒体地址按预览用途现签，空结果保持原样。
        return mediaAccessService.signJson(resultData, MediaAccessService.Purpose.PREVIEW)
                .defaultIfEmpty(resultData)
                .map(signed -> new AiTaskDtos.AiGenerationTaskResponse(task.getId(), task.getTaskType(), task.getModel(), task.getProvider(), task.getStatus(), task.getProgress(), requestData, signed, SystemMessage.sanitizeUserMessage(empty(task.getErrorMessage())), SystemMessage.stored(task.getErrorMessageKey(), task.getErrorMessageArguments()), formatIsoTime(task.getStartedAt()), formatIsoTime(task.getCompletedAt()), formatIsoTime(task.getCreatedAt()), formatIsoTime(task.getUpdatedAt()), Boolean.TRUE.equals(task.getProviderRequestSent()), STATUS_FAILED.equals(task.getStatus()) && StringUtils.hasText(task.getProviderTaskId())));
    }

    /**
     * 校验任务类型
     *
     * @param taskType String 任务类型
     */
    private void validateTaskType(String taskType) {
        // 当前统一任务系统支持文本、图片和视频三类任务。
        if (!List.of(TYPE_TEXT, TYPE_IMAGE, TYPE_VIDEO, TYPE_AUDIO).contains(taskType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.taskTypeMustBeTextImageOrVideo"));
        }
    }

    /**
     * 校验计费生成任务的来源。
     *
     * @param taskType String 任务类型
     * @param generationSource String 生成来源
     * @return void 无返回值
     */
    private void validateGenerationSource(String taskType, String generationSource) {
        if (!TYPE_TEXT.equals(taskType) && !AiTaskSources.isSupported(generationSource)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageAndVideoTasksRequireAValidSource"));
        }
        if (AiTaskSources.STORYBOARD.equals(generationSource) && !List.of(TYPE_IMAGE, TYPE_VIDEO).contains(taskType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.storyboardSourceSupportsImageOrVideoTasksOnly"));
        }
    }

    /**
     * 解析模型配置
     *
     * @param capability String 能力
     * @param selectedModel String 选择模型
     * @return ResolvedModel 解析结果
     */
    private Mono<ResolvedModel> resolveModel(String capability, String selectedModel) {
        // 所有用户都只能使用管理员在全站模型目录中启用的模型。
        return Mono.zip(channelModelConfigService.getPlatformAiChannels(), channelModelConfigService.getPlatformModelConfigs())
                .map(tuple -> {
                    List<PersistenceDtos.ModelConfig> allowedModels = tuple.getT2().stream()
                            .filter(config -> capability.equals(config.modelType()))
                            .toList();
                    PersistenceDtos.ModelConfig defaultConfig = allowedModels.stream()
                            .filter(config -> Boolean.TRUE.equals(config.defaultModel()))
                            .findFirst()
                            .orElse(null);
                    if (defaultConfig == null || !hasCompleteChannel(tuple.getT1(), defaultConfig)) {
                        throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToConfigureADefaultModel", capabilityLabel(capability)));
                    }
                    PersistenceDtos.ModelConfig selectedConfig;
                    if (StringUtils.hasText(selectedModel)) {
                        selectedConfig = allowedModels.stream()
                                .filter(config -> selectedModel.equals(config.channelId() + "::" + config.modelName()) || selectedModel.equals(config.modelName()))
                                .findFirst()
                                .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.selectedModelIsNotEnabledByTheAdministrator")));
                    } else {
                        selectedConfig = allowedModels.stream().filter(config -> Boolean.TRUE.equals(config.defaultModel()))
                                .findFirst()
                                .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToConfigureADefaultModel", capabilityLabel(capability))));
                    }
                    ResolvedModel resolvedModel = resolveModel(capability, selectedConfig.channelId() + "::" + selectedConfig.modelName(), tuple.getT1());
                    return new ResolvedModel(resolvedModel.channel(), resolvedModel.model(), selectedConfig.id(), selectedConfig.creditCost(), selectedConfig.creditUnit(),
                            selectedConfig.capabilities(), selectedConfig.videoBillingConfiguration(), thinkingEnabled(selectedConfig.thinkingEnabled()),
                            reasoningEffort(selectedConfig.reasoningEffort()), selectedConfig.customBodyParameters(),
                            Boolean.TRUE.equals(selectedConfig.isCustomModel()), selectedConfig.customModelConfig(),
                            TYPE_IMAGE.equals(capability) && Boolean.TRUE.equals(selectedConfig.convertImageSizeToPixels()), selectedConfig.imageSizeMappings(),
                            selectedConfig.imageBillingConfiguration(), selectedConfig.textBillingConfiguration(),
                            TYPE_IMAGE.equals(capability) && Boolean.TRUE.equals(selectedConfig.evolinkQualityAsResolution()),
                            TYPE_AUDIO.equals(capability) ? selectedConfig.audioBillingConfiguration() : null);
                });
    }

    /**
     * 按任务持久化的模型配置解析执行模型。
     * <p>
     * 图片和视频任务必须绑定创建时的模型配置，避免模型配置调整或删除后按同名模型错误改投。
     * 文本任务继续沿用全局队列的既有解析策略。</p>
     *
     * @param task AiGenerationTask 已持久化任务
     * @param request CreateAiTaskRequest 任务请求快照
     * @return Mono<ResolvedModel> 可执行模型
     */
    private Mono<ResolvedModel> resolveTaskModel(AiGenerationTask task, AiTaskDtos.CreateAiTaskRequest request) {
        if (!isModelQueueTask(task.getTaskType())) {
            return resolveModel(task.getTaskType(), firstNonEmpty(request.model(), task.getModel()));
        }
        if (!StringUtils.hasText(task.getModelConfigId())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskHasNoModelConfigurationID")));
        }
        return Mono.zip(channelModelConfigService.getPlatformAiChannels(), channelModelConfigService.getPlatformModelConfigs())
                .map(tuple -> {
                    PersistenceDtos.ModelConfig modelConfig = tuple.getT2().stream()
                            .filter(config -> task.getModelConfigId().equals(config.id()))
                            .findFirst()
                            .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskModelConfigurationNotFound")));
                    if (!task.getTaskType().equals(modelConfig.modelType())) {
                        throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskModelConfigurationTypeMismatch"));
                    }
                    if (!task.getModel().equals(modelConfig.modelName())) {
                        throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskModelDoesNotMatchItsConfiguration"));
                    }
                    ResolvedModel channelModel = resolveModel(task.getTaskType(), modelConfig.channelId() + CHANNEL_MODEL_SEPARATOR + modelConfig.modelName(), tuple.getT1());
                    return new ResolvedModel(channelModel.channel(), channelModel.model(), modelConfig.id(), modelConfig.creditCost(),
                            modelConfig.creditUnit(), modelConfig.capabilities(), modelConfig.videoBillingConfiguration(),
                            thinkingEnabled(modelConfig.thinkingEnabled()), reasoningEffort(modelConfig.reasoningEffort()), modelConfig.customBodyParameters(),
                            Boolean.TRUE.equals(modelConfig.isCustomModel()), modelConfig.customModelConfig(),
                            TYPE_IMAGE.equals(task.getTaskType()) && Boolean.TRUE.equals(modelConfig.convertImageSizeToPixels()), modelConfig.imageSizeMappings(),
                            modelConfig.imageBillingConfiguration(), modelConfig.textBillingConfiguration(),
                            TYPE_IMAGE.equals(task.getTaskType()) && Boolean.TRUE.equals(modelConfig.evolinkQualityAsResolution()),
                            TYPE_AUDIO.equals(task.getTaskType()) ? modelConfig.audioBillingConfiguration() : null);
                });
    }

    /**
     * 视频模型路由能力与各模式参考图上限。
     *
     * @param capabilities Set<String> 模型细能力集合
     * @param maxImageToVideoImages int 图生视频模式最多参考图片数
     * @param maxReferenceToVideoImages int 全能参考模式最多参考图片数
     */
    public record VideoModelRoutingInfo(Set<String> capabilities, int maxImageToVideoImages, int maxReferenceToVideoImages) {
        /** 按默认参考图上限构建路由信息（用于未配置或测试兜底）。 */
        public static VideoModelRoutingInfo ofCapabilities(Set<String> capabilities) {
            int defaultMax = VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT;
            return new VideoModelRoutingInfo(capabilities == null ? Set.of() : Set.copyOf(capabilities), defaultMax, defaultMax);
        }
    }

    /**
     * 查询指定视频模型的细能力集合与实际参考图数量上限。
     *
     * @param userId Long 用户ID
     * @param model  String 模型值，支持 channelId::model 编码，可为 null
     * @return Mono<VideoModelRoutingInfo> 模型路由能力与参考图上限
     */
    public Mono<VideoModelRoutingInfo> videoModelRoutingInfo(Long userId, String model) {
        if (!StringUtils.hasText(model)) {
            return Mono.just(VideoModelRoutingInfo.ofCapabilities(Set.of()));
        }
        return channelModelConfigService.getPlatformModelConfigs()
                .map(configs -> configs.stream()
                        .filter(config -> model.equals(config.channelId() + "::" + config.modelName()) || model.equals(config.modelName()))
                        .findFirst()
                        .map(config -> {
                            Set<String> caps = Set.copyOf(config.capabilities());
                            int defaultMax = VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT;
                            if (Boolean.TRUE.equals(config.isCustomModel())) {
                                var customCfg = config.customModelConfig();
                                var i2vGroup = customCfg == null ? null : customCfg.get(VideoGenerationMode.IMAGE_TO_VIDEO);
                                var r2vGroup = customCfg == null ? null : customCfg.get(VideoGenerationMode.REFERENCE_TO_VIDEO);
                                Integer i2vMax = i2vGroup == null || i2vGroup.videoGenerationConstraints() == null
                                        ? null : i2vGroup.videoGenerationConstraints().maximumImageCount();
                                Integer r2vMax = r2vGroup == null || r2vGroup.videoGenerationConstraints() == null
                                        ? null : r2vGroup.videoGenerationConstraints().maximumImageCount();
                                return new VideoModelRoutingInfo(
                                        caps,
                                        i2vMax == null ? 1 : i2vMax,
                                        r2vMax == null ? defaultMax : r2vMax);
                            }
                            VideoBillingConfiguration billing = config.videoBillingConfiguration();
                            int billingMax = billing == null ? defaultMax : billing.effectiveMaximumReferenceImageCount();
                            return new VideoModelRoutingInfo(caps, billingMax, billingMax);
                        })
                        .orElseGet(() -> VideoModelRoutingInfo.ofCapabilities(Set.of())))
                .onErrorReturn(VideoModelRoutingInfo.ofCapabilities(Set.of()));
    }

    /**
     * 查询指定模型已配置的细能力集合。
     * <p>
     * 从用户配置的 modelCapabilities 中按 model value 匹配，未配置或解析失败返回空集。
     *
     * @param userId Long 用户ID
     * @param model  String 模型值，支持 channelId::model 编码，可为 null
     * @return Mono<Set<String>> 模型细能力集合
     */
    public Mono<Set<String>> modelCapabilities(Long userId, String model) {
        return videoModelRoutingInfo(userId, model).map(VideoModelRoutingInfo::capabilities);
    }

    /**
     * 在用户渠道上下文中解析模型
     *
     * @param capability String 任务能力
     * @param selectedModel String 选择的模型值
     * @param userChannels List<AiChannelConfig> 用户渠道列表
     * @return ResolvedModel 解析结果
     */
    private ResolvedModel resolveModel(String capability, String selectedModel, List<AiTaskDtos.AiChannelConfig> userChannels) {
        // 外层已校验模型来自全站目录，这里只按渠道编码定位完整连接信息。
        ChannelModelSelection selection = decodeChannelModel(selectedModel);
        if (selection == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.selectedModelUnavailableAskTheAdministratorToCheckIt"));
        }
        return resolveUserChannelModel(selection.channelId(), selection.model(), capability, userChannels);
    }

    /**
     * 解析用户显式选择的渠道模型
     *
     * @param channelId String 渠道ID
     * @param model String 模型名称
     * @param capability String 任务能力
     * @param userChannels List<AiChannelConfig> 用户渠道列表
     * @return ResolvedModel 解析结果
     */
    private ResolvedModel resolveUserChannelModel(String channelId, String model, String capability, List<AiTaskDtos.AiChannelConfig> userChannels) {
        // 用户显式指定渠道时，不做静默兜底，避免任务跑到错误供应商。
        AiTaskDtos.AiChannelConfig channel = userChannels.stream()
                .filter(item -> channelId.equals(item.id()))
                .findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.selectedAIChannelNotFound", channelId)));
        if (channel.models() == null || !channel.models().contains(model)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.channelHasNoModel", channelDisplayName(channel), model));
        }
        validateChannelSupport(channel, capability);
        validateUserChannelAccess(channel);
        return new ResolvedModel(channel, model, "", BigDecimal.ZERO, CREDIT_UNIT_GENERATION, List.of(), null, true, "high", new JSONObject(),
                false, null, false, null, null, null);
    }


    /**
     * 校验渠道调用格式
     *
     * @param channel AiChannelConfig 渠道配置
     */
    private void validateChannelSupport(AiTaskDtos.AiChannelConfig channel, String taskType) {
        // 通过适配器注册表校验渠道格式，避免在任务服务里写死供应商协议。
        adapterRegistry.resolve(channel, taskType);
    }

    /**
     * 校验用户渠道连接信息
     *
     * @param channel AiChannelConfig 渠道配置
     */
    private void validateUserChannelAccess(AiTaskDtos.AiChannelConfig channel) {
        // 平台渠道必须具备完整连接参数，避免延迟到真正发请求时才失败。
        if (!StringUtils.hasText(channel.baseUrl())) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToCompleteChannel", channelDisplayName(channel)));
        }
        if (!StringUtils.hasText(channel.apiKey())) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToCompleteChannel", channelDisplayName(channel)));
        }
    }

    /** 按模型展示名、真实模型名、渠道名称及完整值排序，确保同名及同系列模型排列在一起。 */
    private static final Comparator<AiTaskDtos.AiModelOption> MODEL_OPTION_COMPARATOR = Comparator
            .comparing((AiTaskDtos.AiModelOption option) -> safeModelText(option.label()), String.CASE_INSENSITIVE_ORDER)
            .thenComparing(option -> safeModelText(option.label()))
            .thenComparing(option -> extractModelName(option.value()), String.CASE_INSENSITIVE_ORDER)
            .thenComparing(option -> extractModelName(option.value()))
            .thenComparing(option -> safeModelText(option.provider()), String.CASE_INSENSITIVE_ORDER)
            .thenComparing(option -> safeModelText(option.provider()))
            .thenComparing(option -> safeModelText(option.value()), String.CASE_INSENSITIVE_ORDER)
            .thenComparing(option -> safeModelText(option.value()));

    /**
     * 归一化模型排序文本，空值视为空字符串并去除首尾空白。
     *
     * @param value String 原始文本
     * @return String 归一化后的排序文本
     */
    private static String safeModelText(String value) {
        return value == null ? "" : value.trim();
    }

    /**
     * 从渠道模型组合值中提取真实模型名称。
     *
     * @param modelValue String 渠道与模型组合值，格式为 channelId::modelName
     * @return String 真实模型名称
     */
    private static String extractModelName(String modelValue) {
        String normalized = safeModelText(modelValue);
        int separatorIndex = normalized.indexOf(CHANNEL_MODEL_SEPARATOR);
        return separatorIndex >= 0
                ? normalized.substring(separatorIndex + CHANNEL_MODEL_SEPARATOR.length()).trim()
                : normalized;
    }

    /**
     * 汇总指定能力的模型值。
     *
     * @param models List<AiModelOption> 模型选项列表
     * @param capability String 模型能力
     * @return List<String> 模型值列表
     */
    private List<String> modelValues(List<AiTaskDtos.AiModelOption> models, String capability) {
        return models.stream().filter(model -> capability.equals(model.capability())).map(AiTaskDtos.AiModelOption::value).toList();
    }

    /**
     * 判断模型所属渠道是否具备完整连接信息。
     *
     * @param channels List<AiChannelConfig> 全站渠道列表
     * @param config ModelConfig 模型配置
     * @return boolean 渠道是否完整
     */
    private boolean hasCompleteChannel(List<AiTaskDtos.AiChannelConfig> channels, PersistenceDtos.ModelConfig config) {
        return channels.stream().anyMatch(channel -> config.channelId().equals(channel.id())
                && channel.models() != null
                && channel.models().contains(config.modelName())
                && StringUtils.hasText(channel.baseUrl())
                && StringUtils.hasText(channel.apiKey()));
    }

    /**
     * 判断任务是否应进入模型并发队列。
     *
     * @param taskType String 任务类型
     * @return boolean 是否为图片或视频任务
     */
    private boolean isModelQueueTask(String taskType) {
        return TYPE_IMAGE.equals(taskType) || TYPE_VIDEO.equals(taskType) || TYPE_AUDIO.equals(taskType);
    }

    /**
     * 将内部能力名称转换为用户可见名称。
     *
     * @param capability String 内部能力名称
     * @return String 用户可见能力名称
     */
    private String capabilityLabel(String capability) {
        return switch (capability) {
            case TYPE_IMAGE -> "生图";
            case TYPE_VIDEO -> "生视频";
            case TYPE_AUDIO -> "音频";
            default -> "文本";
        };
    }

    /**
     * 渠道展示名称
     *
     * @param channel AiChannelConfig 渠道配置
     * @return String 展示名称
     */
    private String channelDisplayName(AiTaskDtos.AiChannelConfig channel) {
        return firstNonEmpty(channel.name(), channel.id(), "未命名渠道");
    }

    /**
     * 解析渠道模型编码
     *
     * @param value String 模型值
     * @return ChannelModelSelection 渠道模型选择，无法解析时返回null
     */
    private ChannelModelSelection decodeChannelModel(String value) {
        // 前端模型值支持 channelId::model 编码，这里拆出显式渠道选择。
        int separatorIndex = value.indexOf(CHANNEL_MODEL_SEPARATOR);
        if (separatorIndex <= 0 || separatorIndex >= value.length() - CHANNEL_MODEL_SEPARATOR.length()) {
            return null;
        }
        return new ChannelModelSelection(value.substring(0, separatorIndex), value.substring(separatorIndex + CHANNEL_MODEL_SEPARATOR.length()));
    }


    /**
     * 判断任务状态是否终态
     *
     * @param status String 任务状态
     * @return boolean 是否终态
     */
    private boolean isTerminal(String status) {
        return STATUS_SUCCESS.equals(status) || STATUS_FAILED.equals(status) || STATUS_CANCELED.equals(status);
    }

    /**
     * 判断生成请求发出后是否不再退款。图片、视频和音频都算。
     *
     * @param taskType String 任务类型
     * @return boolean 是否跟踪供应商请求
     */
    private boolean isImageOrVideo(String taskType) {
        return TYPE_IMAGE.equals(taskType) || TYPE_VIDEO.equals(taskType) || TYPE_AUDIO.equals(taskType);
    }

    /**
     * 发布任务最新状态。
     *
     * @param task AiGenerationTask 任务实体
     * @return Mono<AiGenerationTaskResponse> 任务响应
     */
    private Mono<AiTaskDtos.AiGenerationTaskResponse> publishTask(AiGenerationTask task) {
        return getTaskResponse(task.getId(), task.getUserId())
                .flatMap(response -> eventPublisher.publish(task.getUserId(), new AiTaskDtos.AiTaskEvent(EVENT_TASK, response)).thenReturn(response));
    }

    /**
     * 计算AI任务应扣积分。
     *
     * @param request CreateAiTaskRequest 创建任务请求
     * @param resolvedModel ResolvedModel 已解析模型
     * @return int 应扣积分
     */
    private BigDecimal calculateTaskCredits(AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        if (TYPE_TEXT.equals(request.taskType())) {
            return BigDecimal.ZERO;
        }
        if (TYPE_VIDEO.equals(request.taskType())) {
            return validateVideoTask(request, resolvedModel).chargedCredits();
        }
        // 音频模型按多维计费配置（按秒 / 按百万 Token / 按万字符）计算预扣或确定性扣费；未配置或按次时走下方 creditCost 按次逻辑。
        if (TYPE_AUDIO.equals(request.taskType())) {
            AudioBillingConfiguration audioBillingConfiguration = resolvedModel.audioBillingConfiguration();
            if (audioBillingConfiguration != null) {
                if (audioBillingConfiguration.isSecondBilling()) {
                    return MediaTokenBillingSupport.estimateAudioSecondPreCharge(
                            audioBillingConfiguration, resolveAudioSourceDurationSeconds(request.parameters()));
                }
                if (audioBillingConfiguration.isTokenBilling()) {
                    // 与前端 countAudioPromptCodePoints 及按万字符计费保持一致，按 Unicode 码点数统计提示词长度。
                    String trimmedPrompt = request.prompt() == null ? "" : request.prompt().trim();
                    int promptLength = trimmedPrompt.codePointCount(0, trimmedPrompt.length());
                    return MediaTokenBillingSupport.estimateAudioTokenPreCharge(audioBillingConfiguration, promptLength);
                }
                if (audioBillingConfiguration.isCharacterBilling()) {
                    return MediaTokenBillingSupport.calculateAudioCharacterCredits(audioBillingConfiguration, request.prompt());
                }
            }
        }
        BigDecimal unitCost = resolvedModel.creditCost();
        // 配置了按 Token 计费的图片模型按张数/分辨率/提示词/参考图估算预扣积分；否则按清晰度或单价按次计费。
        ImageBillingConfiguration imageBillingConfiguration = resolvedModel.imageBillingConfiguration();
        if (TYPE_IMAGE.equals(request.taskType()) && imageBillingConfiguration != null && imageBillingConfiguration.isTokenBilling()) {
            int count = imageCount(request.parameters());
            int refCount = request.references() == null ? 0 : request.references().size();
            int promptLength = request.prompt() == null ? 0 : request.prompt().trim().length();
            return MediaTokenBillingSupport.estimateImagePreCharge(
                    imageBillingConfiguration, imageResolution(request.parameters()), count, refCount, promptLength);
        }
        if (TYPE_IMAGE.equals(request.taskType()) && imageBillingConfiguration != null
                && imageBillingConfiguration.resolutionPrices() != null && !imageBillingConfiguration.resolutionPrices().isEmpty()) {
            String resolution = imageResolution(request.parameters());
            BigDecimal resolutionPrice = imageBillingConfiguration.resolutionPrices().get(resolution);
            if (resolutionPrice == null) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.imageResolutionPriceNotConfigured", resolution));
            }
            unitCost = resolutionPrice;
        }
        if (unitCost == null || CreditAmounts.of(unitCost).compareTo(CreditAmounts.of(0)) < 0) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidModelCredits"));
        }
        String creditUnit = resolvedModel.creditUnit();
        if (!CREDIT_UNIT_GENERATION.equals(creditUnit) && !CREDIT_UNIT_SECOND.equals(creditUnit)) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidModelBillingUnit"));
        }
        if (CREDIT_UNIT_SECOND.equals(creditUnit) && !TYPE_VIDEO.equals(request.taskType())) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.onlyVideoModelsSupportPerSecondBilling"));
        }
        int count = TYPE_IMAGE.equals(request.taskType()) ? imageCount(request.parameters()) : 1;
        try {
            BigDecimal total = CreditAmounts.multiply(unitCost, count);
            return CREDIT_UNIT_SECOND.equals(creditUnit)
                    ? CreditAmounts.multiply(total, videoSeconds(request.parameters()))
                    : total;
        } catch (ArithmeticException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationCreditCalculationExceedsRange"));
        }
    }

    /**
     * 校验视频模式、素材、分辨率、时长和分档价格，并计算本次唯一视频任务的扣费。
     *
     * @param request CreateAiTaskRequest 视频任务请求
     * @param resolvedModel ResolvedModel 已解析模型配置
     * @return VideoBillingQuote 视频计费快照
     */
    private VideoBillingQuote validateVideoTask(AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        String mode = VideoGenerationMode.defaultIfBlank(request.videoGenerationMode());
        if (!VideoGenerationMode.isSupported(mode)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedVideoGenerationMode"));
        }
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = request.references() == null ? List.of() : request.references();
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = request.videoReferences() == null ? List.of() : request.videoReferences();
        List<AiTaskDtos.AiTaskMediaReference> audioReferences = request.audioReferences() == null ? List.of() : request.audioReferences();
        boolean motionCapture = VideoGenerationMode.DEEP_MOTION_CAPTURE.equals(mode);
        if (motionCapture && (!AiTaskSources.CANVAS.equals(request.generationSource()) || !resolvedModel.isCustomModel()
                || !imageReferences.isEmpty() || !audioReferences.isEmpty()
                || videoReferences.size() != 1)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidMotionCapture"));
        }
        if (!audioReferences.isEmpty()) {
            if (resolvedModel.capabilities() == null || !resolvedModel.capabilities().contains(AudioInputSupport.CAPABILITY)) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioInputIsDisabledForThisModel"));
            AudioInputSupport.validateCapability(TYPE_VIDEO, resolvedModel.capabilities());
            if (!AudioInputSupport.supportsAudioInputMode(mode)) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioInputRequiresUniversalReferenceMode"));
            if (audioReferences.stream().anyMatch(reference -> reference == null || !AudioInputSupport.isAudioMimeType(reference.mimeType()))) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioReferencesMustBeMP3OrWAV"));
            if (!resolvedModel.isCustomModel() && "evolink".equals(resolvedModel.channel().apiFormat()) && imageReferences.isEmpty() && videoReferences.isEmpty()) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.evolinkAudioReferencesAlsoRequireAnImageOrVideo"));
        }
        if (resolvedModel.isCustomModel()) {
            VideoGenerationConstraintSupport.validateInput(mode,
                    resolvedModel.customModelConfig() == null ? null : resolvedModel.customModelConfig().get(mode),
                    resolvedModel.capabilities(),
                    request.parameters() == null ? null : String.valueOf(request.parameters().getOrDefault("size", "")),
                    videoSeconds(request.parameters()), imageReferences.size(), videoReferences.size(), audioReferences.size());
        }
        if (imageReferences.stream().anyMatch(reference -> reference == null || !isImageMimeType(reference.mimeType()))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageReferencesMustContainImagesOnly"));
        }
        if (videoReferences.stream().anyMatch(reference -> reference == null || !isVideoMimeType(reference.mimeType()))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoReferencesMustContainVideosOnly"));
        }
        switch (mode) {
            case VideoGenerationMode.TEXT_TO_VIDEO -> {
                if (!imageReferences.isEmpty() || !videoReferences.isEmpty()) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.textToVideoCannotIncludeImageOrVideoReferences"));
                }
            }
            case VideoGenerationMode.IMAGE_TO_VIDEO -> {
                if (imageReferences.isEmpty()) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageToVideoNeedsAtLeastOneImage"));
                }
                if (!videoReferences.isEmpty()) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageToVideoCannotIncludeVideoReferences"));
                }
            }
            case VideoGenerationMode.REFERENCE_TO_VIDEO -> {
                if (imageReferences.isEmpty() && videoReferences.isEmpty() && audioReferences.isEmpty()) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.universalReferenceNeedsAnImageVideoOrAudio"));
                }
            }
            case VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO -> {
                if (!videoReferences.isEmpty() || imageReferences.size() != 2) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.nativeFirstLastFrameModeRequiresTwoOrderedImages"));
                }
                if (!"first_frame".equals(imageReferences.get(0).role()) || !"last_frame".equals(imageReferences.get(1).role())) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageRolesMustBeFirstFrameFollowedByLastFrame"));
                }
            }
            case VideoGenerationMode.VIDEO_UPSCALE, VideoGenerationMode.DEEP_MOTION_CAPTURE -> {
                if (!imageReferences.isEmpty() || !audioReferences.isEmpty() || videoReferences.size() != 1) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoUpscaleRequiresExactlyOneVideo"));
                }
            }
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedVideoGenerationMode"));
        }
        if (resolvedModel.capabilities() == null || !resolvedModel.capabilities().contains(mode)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.thisModelLacks", videoModeLabel(mode)));
        }
        // 生成音频：固定有声的模型不能关、不能出声的模型不能开，扣费前拦下（声音开关不影响计费）。
        VideoAudioSupport.validate(VideoAudioSupport.output(resolvedModel.channel() == null ? null : resolvedModel.channel().apiFormat(),
                resolvedModel.model(), resolvedModel.isCustomModel(), resolvedModel.customModelConfig(), mode), VideoAudioSupport.requested(request.parameters()));
        VideoBillingConfiguration configuration = resolvedModel.videoBillingConfiguration();
        if (configuration == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoTierPricingIsNotConfigured"));
        }
        // 非自定义模型按后台「基础与计费」配置的参考素材数量上限校验，渠道适配器不再写死
        if (!resolvedModel.isCustomModel()) {
            if (imageReferences.size() > configuration.effectiveMaximumReferenceImageCount()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMostReferenceImages", configuration.effectiveMaximumReferenceImageCount()));
            }
            if (videoReferences.size() > configuration.effectiveMaximumReferenceVideoCount()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMostReferenceVideos", configuration.effectiveMaximumReferenceVideoCount()));
            }
            if (audioReferences.size() > configuration.effectiveMaximumReferenceAudioCount()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMostReferenceAudios", configuration.effectiveMaximumReferenceAudioCount()));
            }
        }
        String billingUnit = motionCapture ? configuration.motionCaptureBillingUnit() : configuration.billingUnit();
        if (!CREDIT_UNIT_GENERATION.equals(billingUnit)
                && !CREDIT_UNIT_SECOND.equals(billingUnit)
                && (motionCapture || !CREDIT_UNIT_TOKEN.equals(billingUnit))) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.invalidVideoTierPricing"));
        }
        Integer minimumDuration = configuration.minimumDurationSeconds();
        Integer maximumDuration = configuration.effectiveMaximumDurationSeconds();
        if (!resolvedModel.isCustomModel() && (minimumDuration == null || minimumDuration < 1
                || (maximumDuration != null && maximumDuration < minimumDuration))) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.invalidVideoTierPricing"));
        }
        String resolution = motionCapture ? VideoResolution.AUTO : videoResolution(request.parameters());
        boolean hasVideoReference = !videoReferences.isEmpty();
        BigDecimal unitPrice = configuration.resolveUnitPrice(mode, resolution, hasVideoReference);
        if (unitPrice == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.noPriceForResolutionInThisMode", resolution));
        }
        int seconds = videoSeconds(request.parameters());
        // 自定义模型已按当前模式校验时长，普通模型使用「基础与计费」的区间。
        if (!resolvedModel.isCustomModel()) {
            if (seconds < minimumDuration) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoDurationMustBeAtLeastSeconds", minimumDuration));
            }
            if (maximumDuration != null && seconds > maximumDuration) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoDurationMustNotExceedSeconds", maximumDuration));
            }
        }
        if (CreditAmounts.of(unitPrice).compareTo(CreditAmounts.of(0)) < 0) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.invalidVideoResolutionPrices"));
        }
        try {
            BigDecimal chargedCredits = CREDIT_UNIT_TOKEN.equals(billingUnit)
                    ? MediaTokenBillingSupport.estimateVideoPreCharge(configuration, unitPrice, resolution, seconds)
                    : CREDIT_UNIT_SECOND.equals(billingUnit)
                            ? CreditAmounts.multiply(unitPrice, seconds) : unitPrice;
            return new VideoBillingQuote(mode, resolution, billingUnit, unitPrice, seconds, chargedCredits);
        } catch (ArithmeticException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationCreditCalculationExceedsRange"));
        }
    }

    /**
     * 对启用按 Token 计费的文本任务执行余额前置校验，避免账户余额不足时创建或执行任务。
     *
     * @param userId        Long 当前用户 ID
     * @param request       CreateAiTaskRequest 任务请求
     * @param resolvedModel ResolvedModel 已解析模型配置
     * @return Mono&lt;Void&gt; 校验完成信号
     */
    private Mono<Void> requireTextTaskPositiveBalance(Long userId, AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        if (request == null || !TYPE_TEXT.equals(request.taskType()) || textTokenBillingService == null || resolvedModel == null) {
            return Mono.empty();
        }
        return textTokenBillingService.requirePositiveBalance(
                userId,
                resolvedModel.modelConfigId(),
                resolvedModel.textBillingConfiguration(),
                textTaskOperationName(request));
    }

    private static String textTaskOperationName(AiTaskDtos.CreateAiTaskRequest request) {
        return request != null && AiTaskSources.CANVAS.equals(request.generationSource()) ? "画布文本生成" : "文本生成";
    }

    /**
     * 对文本任务执行完成后按 Token 实时结算，并在结果中写入 {@code tokenUsage} 明细。
     *
     * @param task          AiGenerationTask 当前任务
     * @param request       CreateAiTaskRequest 任务请求快照
     * @param resolvedModel ResolvedModel 已解析模型配置
     * @param result        JSONObject 任务结果
     * @return Mono&lt;JSONObject&gt; 写入 tokenUsage 后的结果对象
     */
    private Mono<JSONObject> settleTextTokenBillingIfNeeded(AiGenerationTask task,
                                                            AiTaskDtos.CreateAiTaskRequest request,
                                                            ResolvedModel resolvedModel,
                                                            JSONObject result) {
        if (task == null || result == null || !TYPE_TEXT.equals(task.getTaskType())
                || textTokenBillingService == null || resolvedModel == null) {
            return Mono.just(result);
        }
        // 爆款复刻结构化 JSON 修复重试为系统容错，跳过重复 Token 扣费。
        if (request != null && AiTaskSources.VIRAL_CLONE.equals(request.generationSource())
                && request.parameters() != null && Boolean.TRUE.equals(request.parameters().get("systemRetryFree"))) {
            return Mono.just(result);
        }
        TextTaskUsageSupport.TextTaskUsage usage = TextTaskUsageSupport.readAttachedUsage(result);
        boolean estimated = !usage.hasUsage();
        long inputTokens;
        long outputTokens;
        long cachedTokens;
        long cacheWriteTokens;
        if (estimated) {
            String systemPrompt = AiTaskParameterReader.stringParameter(request == null ? null : request.parameters(), "systemPrompt", "");
            long promptTokens = TokenEstimator.estimateTextTokens(request == null ? "" : request.prompt());
            long systemTokens = TokenEstimator.estimateTextTokens(systemPrompt);
            long refImageTokens = (request == null || request.references() == null) ? 0L : request.references().size() * 1000L;
            inputTokens = systemTokens + promptTokens + refImageTokens;
            outputTokens = TokenEstimator.estimateTextTokens(result.getString("content"));
            if (inputTokens <= 0 && outputTokens <= 0) {
                return Mono.just(result);
            }
            cachedTokens = 0L;
            cacheWriteTokens = 0L;
        } else {
            inputTokens = usage.inputTokens();
            outputTokens = usage.outputTokens();
            cachedTokens = usage.cachedTokens();
            cacheWriteTokens = usage.cacheWriteTokens();
        }
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        String source = request != null && StringUtils.hasText(request.generationSource())
                ? request.generationSource().trim()
                : AiTaskSources.CANVAS;
        TokenBillingContext billingContext = new TokenBillingContext(
                task.getUserId(),
                source,
                textTaskOperationName(request),
                task.getId(),
                accumulator,
                null,
                "task:" + task.getId());
        return textTokenBillingService.settleCall(
                        billingContext,
                        resolvedModel.modelConfigId(),
                        resolvedModel.model(),
                        resolvedModel.textBillingConfiguration(),
                        inputTokens,
                        outputTokens,
                        cachedTokens,
                        cacheWriteTokens,
                        estimated)
                .map(settledCredits -> {
                    BigDecimal safeCredits = settledCredits == null ? BigDecimal.ZERO : CreditAmounts.of(settledCredits);
                    long totalTokens = usage.hasUsage() && usage.totalTokens() > 0
                            ? usage.totalTokens()
                            : (inputTokens + outputTokens);
                    Map<String, Object> tokenUsage = new LinkedHashMap<>();
                    tokenUsage.put("inputTokens", inputTokens);
                    tokenUsage.put("outputTokens", outputTokens);
                    tokenUsage.put("cachedTokens", cachedTokens);
                    tokenUsage.put("cacheWriteTokens", cacheWriteTokens);
                    tokenUsage.put("totalTokens", totalTokens);
                    tokenUsage.put("callCount", 1);
                    tokenUsage.put("estimated", estimated);
                    tokenUsage.put("consumedCredits", CreditAmounts.text(safeCredits));
                    result.put("tokenUsage", tokenUsage);
                    return result;
                });
    }

    /**
     * 对启用 Evolink 实扣结算（按 {@code usage.cost.cny}）或按 Token 计费的图片/视频任务执行完成后多退少补结算。
     * <p>
     * 当 Evolink 渠道开启实扣结算且返回了有效的 {@code usage.cost.cny} 时优先按人民币实扣结算；
     * 若缺失有效 {@code cost.cny}，仅当模型开启按 Token 计费时回退按 Token 结算，否则保留预扣积分不变。
     */
    private Mono<JSONObject> settleMediaTokenBillingIfNeeded(AiGenerationTask task,
                                                             AiTaskDtos.CreateAiTaskRequest request,
                                                             ResolvedModel resolvedModel,
                                                             JSONObject result) {
        if (task == null || result == null || isImagePassCovered(task)
                || VideoGenerationMode.DEEP_MOTION_CAPTURE.equals(request.videoGenerationMode())) {
            return Mono.just(result);
        }
        AiTaskDtos.AiChannelConfig channel = resolvedModel == null ? null : resolvedModel.channel();
        boolean isNanaChannel = channel != null && "nana".equalsIgnoreCase(channel.apiFormat());
        boolean isEvolinkCostEnabled = channel != null
                && "evolink".equalsIgnoreCase(channel.apiFormat())
                && Boolean.TRUE.equals(channel.evolinkCostSettlementEnabled());
        boolean isImageOrVideoTask = TYPE_IMAGE.equals(task.getTaskType()) || TYPE_VIDEO.equals(task.getTaskType());
        boolean isAudioTask = TYPE_AUDIO.equals(task.getTaskType());
        if ((isImageOrVideoTask && (isNanaChannel || isEvolinkCostEnabled)) || (isAudioTask && isEvolinkCostEnabled)) {
            MediaTokenBillingSupport.MediaCostUsage cost = MediaTokenBillingSupport.readAttachedCost(result);
            if (cost.hasCny()) {
                BigDecimal creditsPerYuan = channel.creditsPerYuan() == null
                        ? NanaCatalogSyncService.DEFAULT_CREDITS_PER_YUAN : channel.creditsPerYuan();
                BigDecimal multiplier = channel.priceMultiplier() == null
                        ? NanaCatalogSyncService.DEFAULT_PRICE_MULTIPLIER : channel.priceMultiplier();
                if (creditsPerYuan.compareTo(BigDecimal.ZERO) > 0 && multiplier.compareTo(BigDecimal.ZERO) > 0) {
                    String roundingMode = StringUtils.hasText(channel.priceRoundingMode())
                            ? channel.priceRoundingMode() : NanaCatalogSyncService.DEFAULT_ROUNDING_MODE;
                    int roundingScale = channel.priceRoundingScale() == null
                            ? NanaCatalogSyncService.DEFAULT_ROUNDING_SCALE : channel.priceRoundingScale();
                    com.novanovastudio.dto.NanaCatalogDtos.PricingRule rule = new com.novanovastudio.dto.NanaCatalogDtos.PricingRule(
                            creditsPerYuan, multiplier, roundingMode, roundingScale);
                    BigDecimal preChargedCredits = readPreChargedCredits(task, request, resolvedModel);
                    BigDecimal actualCredits = NanaCatalogSyncService.convertCnyToCredits(cost.cny(), rule);
                    return creditService.settleMediaTaskCostUsage(
                                    task.getUserId(), task.getId(), task.getTaskType(),
                                    request.generationSource(), resolvedModel.model(),
                                    preChargedCredits, actualCredits)
                            .map(settledCredits -> {
                                Map<String, Object> settlement = new LinkedHashMap<>();
                                settlement.put("preChargedCredits", CreditAmounts.text(preChargedCredits));
                                settlement.put("actualCredits", CreditAmounts.text(settledCredits));
                                settlement.put("deltaCredits", CreditAmounts.text(CreditAmounts.of(settledCredits.subtract(preChargedCredits))));
                                settlement.put("costCny", cost.cny().stripTrailingZeros().toPlainString());
                                if (cost.usd() != null) {
                                    settlement.put("costUsd", cost.usd().stripTrailingZeros().toPlainString());
                                }
                                if (cost.credits() != null) {
                                    settlement.put("costCredits", cost.credits().stripTrailingZeros().toPlainString());
                                }
                                settlement.put("creditsPerYuan", creditsPerYuan.stripTrailingZeros().toPlainString());
                                settlement.put("priceMultiplier", multiplier.stripTrailingZeros().toPlainString());
                                settlement.put("roundingMode", roundingMode);
                                settlement.put("roundingScale", roundingScale);
                                result.put("costSettlement", settlement);
                                log.info("渠道实扣结算完成: apiFormat={}, taskId={}, model={}, costCny={}, preCharged={}, settled={}",
                                        channel.apiFormat(), task.getId(), resolvedModel.model(), cost.cny(), preChargedCredits, settledCredits);
                                return result;
                            });
                }
                log.warn("渠道实扣结算跳过：换算比例或倍率非正数, apiFormat={}, taskId={}, channelId={}, creditsPerYuan={}, priceMultiplier={}",
                        channel.apiFormat(), task.getId(), channel.id(), creditsPerYuan, multiplier);
            } else {
                log.info("渠道响应未包含有效usage.cost.cny，保留预扣或按原规则处理: apiFormat={}, taskId={}, model={}",
                        channel.apiFormat(), task.getId(), resolvedModel.model());
            }
        }
        // 音频模型未命中 Evolink 实扣时，按音频计费配置决定是否执行按秒或按 Token 多退少补。
        if (isAudioTask) {
            AudioBillingConfiguration audioBilling = resolvedModel == null ? null : resolvedModel.audioBillingConfiguration();
            if (audioBilling == null) {
                return Mono.just(result);
            }
            if (audioBilling.isSecondBilling()) {
                return settleAudioDurationBilling(task, request, resolvedModel, audioBilling, result);
            }
            if (!audioBilling.isTokenBilling()) {
                return Mono.just(result);
            }
        }
        if (!isMediaTokenBilling(task.getTaskType(), resolvedModel)) {
            return Mono.just(result);
        }
        BigDecimal preChargedCredits = readPreChargedCredits(task, request, resolvedModel);
        MediaTokenBillingSupport.MediaTokenUsage usage = MediaTokenBillingSupport.readAttachedUsage(result);
        boolean tokenEstimated = !usage.hasUsage();
        BigDecimal actualCredits;
        if (tokenEstimated) {
            actualCredits = preChargedCredits;
        } else if (TYPE_IMAGE.equals(task.getTaskType())) {
            actualCredits = MediaTokenBillingSupport.calculateImageActualCredits(resolvedModel.imageBillingConfiguration(), usage);
        } else if (isAudioTask) {
            actualCredits = MediaTokenBillingSupport.calculateAudioTokenActualCredits(resolvedModel.audioBillingConfiguration(), usage);
        } else {
            String mode = VideoGenerationMode.defaultIfBlank(request.videoGenerationMode());
            String resolution = videoResolution(request.parameters());
            boolean hasVideoReference = request.videoReferences() != null && !request.videoReferences().isEmpty();
            BigDecimal rate = resolvedModel.videoBillingConfiguration().resolveUnitPrice(mode, resolution, hasVideoReference);
            if (rate == null) {
                actualCredits = preChargedCredits;
                tokenEstimated = true;
            } else {
                actualCredits = MediaTokenBillingSupport.calculateVideoActualCredits(rate, usage);
            }
        }
        boolean finalTokenEstimated = tokenEstimated;
        return creditService.settleMediaTaskTokenUsage(
                        task.getUserId(), task.getId(), task.getTaskType(),
                        request.generationSource(), resolvedModel.model(),
                        preChargedCredits, actualCredits,
                        usage.inputTokens(), usage.outputTokens(), finalTokenEstimated)
                .map(settledCredits -> {
                    Map<String, Object> settlement = new LinkedHashMap<>();
                    settlement.put("preChargedCredits", CreditAmounts.text(preChargedCredits));
                    settlement.put("actualCredits", CreditAmounts.text(settledCredits));
                    settlement.put("deltaCredits", CreditAmounts.text(CreditAmounts.of(settledCredits.subtract(preChargedCredits))));
                    settlement.put("inputTokens", usage.inputTokens());
                    settlement.put("outputTokens", usage.outputTokens());
                    settlement.put("totalTokens", usage.totalTokens());
                    settlement.put("tokenEstimated", finalTokenEstimated);
                    result.put("tokenSettlement", settlement);
                    return result;
                });
    }

    /** 判断渠道的实扣换算比例与加价倍率是否均为正数（空值按默认 10 / 1 生效）。 */
    private static boolean hasPositiveSettlementPricing(AiTaskDtos.AiChannelConfig channel) {
        if (channel == null) {
            return false;
        }
        BigDecimal creditsPerYuan = channel.creditsPerYuan() == null
                ? NanaCatalogSyncService.DEFAULT_CREDITS_PER_YUAN : channel.creditsPerYuan();
        BigDecimal multiplier = channel.priceMultiplier() == null
                ? NanaCatalogSyncService.DEFAULT_PRICE_MULTIPLIER : channel.priceMultiplier();
        return creditsPerYuan.compareTo(BigDecimal.ZERO) > 0 && multiplier.compareTo(BigDecimal.ZERO) > 0;
    }

    /** 判断 Evolink 渠道的按实扣费用多退少补是否实际生效。 */
    private static boolean isEvolinkCostSettlementActive(AiTaskDtos.AiChannelConfig channel) {
        return channel != null
                && "evolink".equalsIgnoreCase(channel.apiFormat())
                && Boolean.TRUE.equals(channel.evolinkCostSettlementEnabled())
                && hasPositiveSettlementPricing(channel);
    }

    /** 判断任务是否已由生图畅享卡抵扣。 */
    private boolean isImagePassCovered(AiGenerationTask task) {
        if (task == null || !StringUtils.hasText(task.getRequestData())) {
            return false;
        }
        try {
            JSONObject snapshot = JSON.parseObject(task.getRequestData());
            return snapshot != null && Boolean.TRUE.equals(snapshot.getBoolean("imagePassCovered"));
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * 对按秒计费的音频任务执行完成后多退少补结算，写入 {@code result.durationSettlement}。
     * <p>
     * 优先使用 {@code result.usage.billedSeconds}，缺失时汇总输出音轨 {@code durationMs} 向上取整整秒；
     * 两者均无有效正值时标记 {@code durationEstimated = true} 并保留预扣不变。
     */
    private Mono<JSONObject> settleAudioDurationBilling(AiGenerationTask task,
                                                        AiTaskDtos.CreateAiTaskRequest request,
                                                        ResolvedModel resolvedModel,
                                                        AudioBillingConfiguration audioBilling,
                                                        JSONObject result) {
        BigDecimal preChargedCredits = readPreChargedCredits(task, request, resolvedModel);
        BigDecimal billedSeconds = MediaTokenBillingSupport.extractAudioBilledSeconds(result);
        boolean durationEstimated = billedSeconds == null || billedSeconds.compareTo(BigDecimal.ZERO) <= 0;
        BigDecimal actualCredits = durationEstimated
                ? preChargedCredits
                : MediaTokenBillingSupport.calculateAudioSecondActualCredits(audioBilling, billedSeconds);
        return creditService.settleMediaTaskDurationUsage(
                        task.getUserId(), task.getId(), task.getTaskType(),
                        request.generationSource(), resolvedModel.model(),
                        preChargedCredits, actualCredits, durationEstimated)
                .map(settledCredits -> {
                    Map<String, Object> settlement = new LinkedHashMap<>();
                    settlement.put("preChargedCredits", CreditAmounts.text(preChargedCredits));
                    settlement.put("actualCredits", CreditAmounts.text(settledCredits));
                    settlement.put("deltaCredits", CreditAmounts.text(CreditAmounts.of(settledCredits.subtract(preChargedCredits))));
                    settlement.put("billedSeconds", durationEstimated ? null : billedSeconds.stripTrailingZeros().toPlainString());
                    settlement.put("durationEstimated", durationEstimated);
                    result.put("durationSettlement", settlement);
                    log.info("音频按秒结算完成: taskId={}, model={}, billedSeconds={}, durationEstimated={}, preCharged={}, settled={}",
                            task.getId(), resolvedModel.model(), settlement.get("billedSeconds"), durationEstimated, preChargedCredits, settledCredits);
                    return result;
                });
    }

    /**
     * 从音频任务请求参数中提取可选输入参考时长（秒），用于按秒计费提交预扣。
     */
    private static Double resolveAudioSourceDurationSeconds(Map<String, Object> parameters) {
        if (parameters == null || parameters.isEmpty()) {
            return null;
        }
        Double source = parsePositiveDouble(parameters.get("sourceDurationSeconds"));
        return source != null ? source : parsePositiveDouble(parameters.get("durationSeconds"));
    }

    private static Double parsePositiveDouble(Object value) {
        if (value == null) {
            return null;
        }
        try {
            double parsed = value instanceof Number number ? number.doubleValue() : Double.parseDouble(String.valueOf(value).trim());
            return Double.isFinite(parsed) && parsed > 0d ? parsed : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static boolean isMediaTokenBilling(String taskType, ResolvedModel resolvedModel) {
        if (resolvedModel == null) {
            return false;
        }
        if (TYPE_IMAGE.equals(taskType)) {
            return resolvedModel.imageBillingConfiguration() != null && resolvedModel.imageBillingConfiguration().isTokenBilling();
        }
        if (TYPE_VIDEO.equals(taskType)) {
            return resolvedModel.videoBillingConfiguration() != null && resolvedModel.videoBillingConfiguration().isTokenBilling();
        }
        if (TYPE_AUDIO.equals(taskType)) {
            return resolvedModel.audioBillingConfiguration() != null && resolvedModel.audioBillingConfiguration().isTokenBilling();
        }
        return false;
    }

    private BigDecimal readPreChargedCredits(AiGenerationTask task, AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        try {
            JSONObject snapshot = JSON.parseObject(task.getRequestData());
            if (snapshot != null && snapshot.containsKey("chargedCredits")) {
                return CreditAmounts.of(snapshot.getBigDecimal("chargedCredits"));
            }
        } catch (Exception ignored) {
            // 忽略快照解析异常，回退按当前模型重算预扣额
        }
        try {
            return CreditAmounts.of(calculateTaskCredits(request, resolvedModel));
        } catch (Exception ignored) {
            return BigDecimal.ZERO;
        }
    }

    /**
     * 在创建任务扣费前及非恢复执行前校验音频任务参数与关联媒体归属、规格。
     * <p>
     * 针对 Evolink Seed Audio 1.5 非自定义模型执行完整协议与规格校验（不复用写死 2~15s 的 {@link AudioInputSupport#validateMedia}）。
     *
     * @param userId Long 当前用户ID
     * @param request CreateAiTaskRequest 创建任务请求
     * @param resolvedModel ResolvedModel 已解析的模型与渠道
     * @return Mono<Void> 校验完成信号
     */
    private Mono<Void> validateAudioTask(Long userId, AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        if (resolvedModel == null || resolvedModel.isCustomModel() || resolvedModel.channel() == null
                || !"evolink".equalsIgnoreCase(resolvedModel.channel().apiFormat())
                || !EvolinkSeedAudioSupport.isSeedAudioModel(resolvedModel.model())) {
            return Mono.empty();
        }
        EvolinkSeedAudioSupport.Mode mode = EvolinkSeedAudioSupport.resolveMode(resolvedModel.model()).orElseThrow();
        return Mono.fromRunnable(() -> EvolinkSeedAudioSupport.validateRequest(mode, request))
                .then(validateSeedAudioReferences(userId, mode, request));
    }

    /**
     * 校验 Seed Audio 1.5 输入图片、视频、参考音频/分轨音频及自定义字幕的归属与规格。
     *
     * @param userId Long 当前用户ID
     * @param mode EvolinkSeedAudioSupport.Mode 工作模式
     * @param request CreateAiTaskRequest 任务请求
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateSeedAudioReferences(
            Long userId,
            EvolinkSeedAudioSupport.Mode mode,
            AiTaskDtos.CreateAiTaskRequest request) {
        Mono<Void> imageCheck = Flux.fromIterable(request.references() == null ? List.<AiTaskDtos.AiTaskMediaReference>of() : request.references())
                .concatMap(reference -> validateVideoReference(userId, reference, true))
                .then();
        Mono<Void> videoCheck = Flux.fromIterable(request.videoReferences() == null ? List.<AiTaskDtos.AiTaskMediaReference>of() : request.videoReferences())
                .concatMap(reference -> validateSeedAudioVideoReference(userId, reference))
                .then();
        Mono<Void> audioCheck = validateSeedAudioAudioReferences(userId, mode, request.audioReferences());
        String customSubtitleStorageKey = EvolinkSeedAudioSupport.customSubtitleStorageKey(request.parameters());
        Mono<Void> subtitleCheck = StringUtils.hasText(customSubtitleStorageKey)
                ? validateCustomSubtitleStorageKey(userId, customSubtitleStorageKey)
                : Mono.empty();
        return Flux.concat(imageCheck, videoCheck, audioCheck, subtitleCheck).then();
    }

    /**
     * 校验 Seed Audio 输入视频归属、类型与已知时长范围（4~360 秒）。
     *
     * @param userId Long 当前用户ID
     * @param reference AiTaskMediaReference 视频引用
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateSeedAudioVideoReference(Long userId, AiTaskDtos.AiTaskMediaReference reference) {
        if (reference == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceIsRequired", "视频")));
        }
        if (StringUtils.hasText(reference.storageKey())) {
            return persistenceService.getMediaInfoForUser(userId, reference.storageKey().trim())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceNotFoundOrOwnedByAnotherUser_c1ffb3", "视频"))))
                    .flatMap(media -> {
                        if (media == null || !isVideoMimeType(media.mimeType())) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceTypeDoesNotMatchItsDeclaration", "视频")));
                        }
                        if (!isReferenceUrl(media.url())) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceHasNoAccessibleHTTPHTTPSURL", "视频")));
                        }
                        if (media.durationMs() != null && media.durationMs() > 0
                                && (media.durationMs() < EvolinkSeedAudioSupport.MIN_VIDEO_DURATION_MS
                                || media.durationMs() > EvolinkSeedAudioSupport.MAX_VIDEO_DURATION_MS)) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedAudioVideoDurationOutOfRange")));
                        }
                        return Mono.empty();
                    });
        }
        if (!isHttpReferenceUrl(reference.url())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceNeedsStorageKeyOrAValidHTTPHTTPSURL", "视频")));
        }
        return Mono.empty();
    }

    /**
     * 校验 Seed Audio 参考音频或分轨源音频的归属、格式、大小与时长限制。
     * <p>
     * 参考音频：mp3/wav、≤15MB、单段 2~30s、总长 ≤180s；
     * 分轨源音频：mp3/wav、≤90MB、单段 2~360s（禁 speaker://）。
     *
     * @param userId Long 当前用户ID
     * @param mode EvolinkSeedAudioSupport.Mode 工作模式
     * @param references List<AiTaskMediaReference> 音频引用列表
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateSeedAudioAudioReferences(
            Long userId,
            EvolinkSeedAudioSupport.Mode mode,
            List<AiTaskDtos.AiTaskMediaReference> references) {
        if (references == null || references.isEmpty()) {
            return Mono.empty();
        }
        boolean separation = mode == EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION;
        long maxBytes = separation
                ? EvolinkSeedAudioSupport.MAX_SEPARATION_AUDIO_BYTES
                : EvolinkSeedAudioSupport.MAX_REFERENCE_AUDIO_BYTES;
        int minDurationMs = separation
                ? EvolinkSeedAudioSupport.MIN_SEPARATION_AUDIO_DURATION_MS
                : EvolinkSeedAudioSupport.MIN_REFERENCE_AUDIO_DURATION_MS;
        int maxDurationMs = separation
                ? EvolinkSeedAudioSupport.MAX_SEPARATION_AUDIO_DURATION_MS
                : EvolinkSeedAudioSupport.MAX_REFERENCE_AUDIO_DURATION_MS;

        return Flux.fromIterable(references)
                .concatMap(reference -> {
                    if (reference == null) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceAudioIsRequired")));
                    }
                    if (EvolinkSeedAudioSupport.isSpeakerReference(reference)) {
                        if (separation) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedAudioSeparationForbidsSpeaker")));
                        }
                        return Mono.just(0L);
                    }
                    if (!StringUtils.hasText(reference.storageKey())) {
                        if (isHttpReferenceUrl(reference.url())) {
                            return Mono.just(0L);
                        }
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioAndProvideItsStorageIDFirst")));
                    }
                    return persistenceService.getMediaInfoForUser(userId, reference.storageKey().trim())
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceAudioNotFoundOrOwnedByAnotherUser"))))
                            .map(media -> {
                                if (!AudioInputSupport.isAudioMimeType(media.mimeType())) {
                                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceAudioSupportsMP3AndWAVOnly"));
                                }
                                if (!isHttpReferenceUrl(media.url())) {
                                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceAudioHasNoAccessibleURL"));
                                }
                                if (media.bytes() == null || media.bytes() <= 0 || media.bytes() > maxBytes) {
                                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(
                                            separation ? "business.audioIsRequiredAndMustNotExceed90MB" : "business.invalidReferenceAudioSizeOrOver15MB"));
                                }
                                if (media.durationMs() == null || media.durationMs() < minDurationMs || media.durationMs() > maxDurationMs) {
                                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(
                                            separation ? "business.seedAudioSeparationDurationOutOfRange" : "business.seedAudioReferenceDurationOutOfRange"));
                                }
                                return (long) media.durationMs();
                            });
                })
                .collectList()
                .doOnNext(durations -> {
                    if (!separation) {
                        long totalDurationMs = durations.stream().mapToLong(Long::longValue).sum();
                        if (totalDurationMs > EvolinkSeedAudioSupport.MAX_TOTAL_REFERENCE_AUDIO_DURATION_MS) {
                            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedAudioTotalReferenceDurationOutOfRange"));
                        }
                    }
                })
                .then();
    }

    /**
     * 校验视频翻配上传的自定义 .srt 字幕文件归属、大小与可访问地址。
     *
     * @param userId Long 当前用户ID
     * @param storageKey String 字幕存储键
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateCustomSubtitleStorageKey(Long userId, String storageKey) {
        return persistenceService.getMediaInfoForUser(userId, storageKey.trim())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceMediaNotFoundOrOwnedByAnotherUser"))))
                .flatMap(media -> {
                    if (media == null || !isHttpReferenceUrl(media.url())) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedAudioInvalidCustomSubtitleUrl")));
                    }
                    if (media.bytes() != null && media.bytes() > EvolinkSeedAudioSupport.MAX_CUSTOM_SUBTITLE_BYTES) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.subtitleMustBeValidSrtUtf8AndNotExceed5MB")));
                    }
                    return Mono.empty();
                });
    }

    /**
     * 在创建任务前校验视频参考素材的来源、归属和实际类型。
     *
     * @param userId Long 当前用户ID
     * @param request CreateAiTaskRequest 视频任务请求
     * @param resolvedModel ResolvedModel 已解析模型配置
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateVideoReferences(Long userId, AiTaskDtos.CreateAiTaskRequest request, ResolvedModel resolvedModel) {
        int maximumAudioCount = resolvedModel.videoBillingConfiguration() == null
                ? VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_AUDIO_COUNT
                : resolvedModel.videoBillingConfiguration().effectiveMaximumReferenceAudioCount();
        if (resolvedModel.isCustomModel() && resolvedModel.customModelConfig() != null) {
            PersistenceDtos.CustomModelGroupConfig group = resolvedModel.customModelConfig().get(request.videoGenerationMode());
            VideoGenerationConstraints constraints = group == null ? null : group.videoGenerationConstraints();
            maximumAudioCount = constraints == null || constraints.maximumAudioCount() == null ? 0 : constraints.maximumAudioCount();
        }
        return Flux.concat(
                        validateVideoReferenceList(userId, request.references(), true),
                        validateVideoReferenceList(userId, request.videoReferences(), false),
                        validateAudioReferences(userId, request.audioReferences(), maximumAudioCount))
                .then();
    }

    /**
     * 校验音频的用户归属、可访问地址和存储元数据。
     * @param userId Long 当前用户标识
     * @param references List 音频参考，必须来自媒体存储
     * @param maximumCount int 当前模式音频上限
     * @return Mono<Void> 完成校验的异步信号
     */
    private Mono<Void> validateAudioReferences(Long userId, List<AiTaskDtos.AiTaskMediaReference> references, int maximumCount) {
        return Flux.fromIterable(references == null ? List.<AiTaskDtos.AiTaskMediaReference>of() : references)
                .concatMap(reference -> {
                    if (reference == null || !StringUtils.hasText(reference.storageKey())) return Mono.<PersistenceDtos.UploadedMediaResponse>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioAndProvideItsStorageIDFirst")));
                    return persistenceService.getMediaInfoForUser(userId, reference.storageKey().trim())
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceAudioNotFoundOrOwnedByAnotherUser"))))
                            .map(media -> {
                                if (!isHttpReferenceUrl(media.url())) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceAudioHasNoAccessibleURL"));
                                return media;
                            });
                }).collectList().doOnNext(media -> AudioInputSupport.validateMedia(media, references == null ? List.of() : references, maximumCount)).then();
    }

    /**
     * 校验一组同类型视频参考素材。
     *
     * @param userId Long 当前用户ID
     * @param references List<AiTaskMediaReference> 参考素材
     * @param imageReferences boolean 是否为图片参考
     * @return Flux<Void> 校验结果
     */
    private Flux<Void> validateVideoReferenceList(
            Long userId,
            List<AiTaskDtos.AiTaskMediaReference> references,
            boolean imageReferences) {
        List<AiTaskDtos.AiTaskMediaReference> safeReferences = references == null ? List.of() : references;
        return Flux.fromIterable(safeReferences)
                .concatMap(reference -> validateVideoReference(userId, reference, imageReferences));
    }

    /**
     * 校验单个视频参考素材。
     *
     * @param userId Long 当前用户ID
     * @param reference AiTaskMediaReference 参考素材
     * @param imageReference boolean 是否为图片参考
     * @return Mono<Void> 校验结果
     */
    private Mono<Void> validateVideoReference(
            Long userId,
            AiTaskDtos.AiTaskMediaReference reference,
            boolean imageReference) {
        String referenceLabel = imageReference ? "图片" : "视频";
        if (reference == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceIsRequired", referenceLabel)));
        }
        if (StringUtils.hasText(reference.storageKey())) {
            String storageKey = reference.storageKey().trim();
            Mono<PersistenceDtos.UploadedMediaResponse> mediaInfo = persistenceService.getMediaInfoForUser(userId, storageKey);
            if (mediaInfo == null) {
                return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceNotFoundOrOwnedByAnotherUser_c1ffb3", referenceLabel)));
            }
            return mediaInfo
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceNotFoundOrOwnedByAnotherUser_c1ffb3", referenceLabel))))
                    .onErrorMap(exception -> exception instanceof BusinessException
                            ? new BusinessException(((BusinessException) exception).getCode(), SystemMessage.of("business.referenceNotFoundOrOwnedByAnotherUser_c1ffb3", referenceLabel))
                            : exception)
                    .flatMap(media -> {
                        if (media == null || !matchesReferenceMimeType(media.mimeType(), imageReference)) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceTypeDoesNotMatchItsDeclaration", referenceLabel)));
                        }
                        if (!isReferenceUrl(media.url())) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceHasNoAccessibleHTTPHTTPSURL", referenceLabel)));
                        }
                        return Mono.empty();
                    });
        }
        if (!isHttpReferenceUrl(reference.url())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceNeedsStorageKeyOrAValidHTTPHTTPSURL", referenceLabel)));
        }
        return Mono.empty();
    }

    /**
     * 判断媒体响应是否与引用类型一致。
     *
     * @param mimeType String 媒体MIME类型
     * @param imageReference boolean 是否为图片参考
     * @return boolean 是否匹配
     */
    private boolean matchesReferenceMimeType(String mimeType, boolean imageReference) {
        return imageReference ? isImageMimeType(mimeType) : isVideoMimeType(mimeType);
    }

    /**
     * 判断媒体响应地址是否可供供应商访问。
     *
     * @param url String 媒体地址
     * @return boolean 是否为合法地址
     */
    private boolean isReferenceUrl(String url) {
        return isHttpReferenceUrl(url) || (StringUtils.hasText(url) && url.trim().regionMatches(true, 0, "data:", 0, 5));
    }

    /**
     * 判断URL-only引用是否为合法HTTP地址。
     *
     * @param url String 媒体地址
     * @return boolean 是否为HTTP地址
     */
    private boolean isHttpReferenceUrl(String url) {
        if (!StringUtils.hasText(url)) return false;
        String normalized = url.trim().toLowerCase(Locale.ROOT);
        return normalized.startsWith("http://") || normalized.startsWith("https://");
    }

    /**
     * 构造带视频计费快照的任务请求数据，不把内部计费字段发送给供应商适配器。
     *
     * @param request CreateAiTaskRequest 原始任务请求
     * @param quote VideoBillingQuote 视频计费快照
     * @return String 任务请求快照JSON
     */
    private String toTaskRequestSnapshot(AiTaskDtos.CreateAiTaskRequest request, VideoBillingQuote quote, BigDecimal creditCost) {
        JSONObject snapshot = jsonObject(request);
        if (creditCost != null) {
            snapshot.put("chargedCredits", CreditAmounts.text(creditCost));
        }
        if (quote != null) {
            JSONObject billing = new JSONObject();
            billing.put("videoGenerationMode", quote.mode());
            billing.put("resolution", quote.resolution());
            billing.put("billingUnit", quote.billingUnit());
            billing.put("unitPrice", CreditAmounts.text(quote.unitPrice()));
            billing.put("durationSeconds", quote.durationSeconds());
            billing.put("chargedCredits", CreditAmounts.text(quote.chargedCredits()));
            snapshot.put("videoBilling", billing);
        }
        return snapshot.toJSONString();
    }

    /**
     * 判断媒体引用是否为视频。
     *
     * @param mimeType String 媒体类型
     * @return boolean 是否为视频
     */
    private boolean isVideoMimeType(String mimeType) {
        return mimeType != null && mimeType.toLowerCase(Locale.ROOT).startsWith("video/");
    }

    /**
     * 判断媒体类型是否为图片。
     *
     * @param mimeType String 媒体类型
     * @return boolean 是否为图片
     */
    private boolean isImageMimeType(String mimeType) {
        return mimeType != null && mimeType.toLowerCase(Locale.ROOT).startsWith("image/");
    }

    /**
     * 读取并严格校验视频分辨率。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 规范化分辨率
     */
    private String videoResolution(Map<String, Object> parameters) {
        Object rawResolution = parameters == null ? null : parameters.get("resolution");
        if (rawResolution == null || rawResolution.toString().isBlank()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoResolutionIsRequired"));
        }
        String resolution = rawResolution.toString().trim().toLowerCase(Locale.ROOT);
        if (!VideoResolution.isSupported(resolution)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedVideoResolutionAutomaticDowngradeIsDisabled"));
        }
        return resolution;
    }

    /**
     * 返回视频模式中文名称。
     *
     * @param mode String 视频模式
     * @return String 中文名称
     */
    private SystemMessage videoModeLabel(String mode) {
        return switch (mode) {
            case VideoGenerationMode.TEXT_TO_VIDEO -> SystemMessage.of("business.textToVideo");
            case VideoGenerationMode.IMAGE_TO_VIDEO -> SystemMessage.of("business.imageToVideo");
            case VideoGenerationMode.REFERENCE_TO_VIDEO -> SystemMessage.of("business.universalReference");
            case VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO -> SystemMessage.of("business.nativeFirstAndLastFrames");
            case VideoGenerationMode.DEEP_MOTION_CAPTURE -> SystemMessage.of("business.deepMotionCapture");
            case VideoGenerationMode.VIDEO_UPSCALE -> SystemMessage.of("business.videoUpscale");
            default -> SystemMessage.of("business.video");
        };
    }

    /**
     * 解析按秒计费视频的时长。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return int 视频时长（秒）
     * @throws BusinessException 时长为空、为智能时长或不是正整数时抛出
     */
    private int videoSeconds(Map<String, Object> parameters) {
        Object rawSeconds = parameters == null ? null : parameters.get("seconds");
        if (rawSeconds == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoDurationMustBeAPositiveInteger"));
        }
        try {
            int seconds;
            if (rawSeconds instanceof Number number) {
                seconds = new java.math.BigDecimal(number.toString()).intValueExact();
            } else {
                seconds = Integer.parseInt(rawSeconds.toString().trim());
            }
            if (seconds < 1) {
                throw new NumberFormatException("视频时长必须大于0");
            }
            return seconds;
        } catch (NumberFormatException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoDurationMustBeAPositiveInteger"));
        }
    }

    /**
     * 解析图片生成数量。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return int 图片生成数量
     */
    private int imageCount(Map<String, Object> parameters) {
        Object rawCount = parameters == null ? null : parameters.get("count");
        if (rawCount == null) {
            return 1;
        }
        try {
            int count;
            if (rawCount instanceof Number number) {
                double numericCount = number.doubleValue();
                if (!Double.isFinite(numericCount) || numericCount != Math.rint(numericCount)
                        || numericCount > Integer.MAX_VALUE || numericCount < Integer.MIN_VALUE) {
                    throw new NumberFormatException("图片数量必须是整数");
                }
                count = (int) numericCount;
            } else {
                count = Integer.parseInt(rawCount.toString().trim());
            }
            if (count < 1) {
                throw new NumberFormatException("图片数量必须大于0");
            }
            return count;
        } catch (NumberFormatException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageCountMustBeAPositiveInteger"));
        }
    }

    /**
     * 解析图片请求的清晰度档位，未指定或auto时按默认2K计费。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 1K、2K、4K或8K
     */
    private String imageResolution(Map<String, Object> parameters) {
        String value = AiTaskParameterReader.parameterText(parameters, "resolution", "");
        String normalized = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        if (!StringUtils.hasText(normalized) || "AUTO".equals(normalized)) return "2K";
        if (!AiImageSizeSupport.RESOLUTIONS.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageResolutionMustBe1K2KOr4K"));
        }
        return normalized;
    }

    /**
     * 解析JSON字符串
     *
     * @param value String JSON字符串
     * @return JSONObject JSON节点
     */
    private JSONObject parseJson(String value) {
        try {
            return JSON.parseObject(StringUtils.hasText(value) ? value : "{}");
        } catch (Exception exception) {
            return new JSONObject();
        }
    }

    /**
     * 序列化对象为JSON字符串
     *
     * @param value Object 待序列化对象
     * @return String JSON字符串
     */
    private String toJson(Object value) {
        try {
            return JSON.toJSONString(value);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToSerializeJSON", exception.getMessage()));
        }
    }

    /**
     * 转换对象为JSON对象
     *
     * @param value Object 任意对象
     * @return JSONObject JSON对象
     */
    private JSONObject jsonObject(Object value) {
        return JSON.parseObject(JSON.toJSONString(value));
    }

    /**
     * 将空字符串规范化为空文本
     *
     * @param value String 原始值
     * @return String 非空文本
     */
    private String empty(String value) {
        return value == null ? "" : value;
    }

    /**
     * 渠道模型编码解析结果
     *
     * @param channelId String 渠道ID
     * @param model String 模型名称
     */
    private record ChannelModelSelection(String channelId, String model) {
    }

    /**
     * 规范化思考模式开关。
     *
     * @param enabled Boolean 模型配置中的开关
     * @return boolean 缺省时开启思考模式
     */
    private boolean thinkingEnabled(Boolean enabled) {
        return enabled == null || Boolean.TRUE.equals(enabled);
    }

    /**
     * 规范化思考强度。
     *
     * @param effort String 模型配置中的强度
     * @return String default/low/medium/high/max
     */
    private String reasoningEffort(String effort) {
        return ThinkingEffortSupport.normalizeOrDefault(effort);
    }

    /**
     * 解析后的模型和渠道
     *
     * @param channel AiChannelConfig 渠道配置
     * @param model String 模型名称
     */
    private record ResolvedModel(AiTaskDtos.AiChannelConfig channel, String model, String modelConfigId, BigDecimal creditCost,
                                 String creditUnit, List<String> capabilities, VideoBillingConfiguration videoBillingConfiguration,
                                 boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                                 boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                                 boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                 ImageBillingConfiguration imageBillingConfiguration,
                                 TextBillingConfiguration textBillingConfiguration,
                                 boolean evolinkQualityAsResolution,
                                 AudioBillingConfiguration audioBillingConfiguration) {
        /** 兼容既有多参数反射调用（未携带 audioBillingConfiguration）。 */
        ResolvedModel(AiTaskDtos.AiChannelConfig channel, String model, String modelConfigId, BigDecimal creditCost,
                      String creditUnit, List<String> capabilities, VideoBillingConfiguration videoBillingConfiguration,
                      boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                      boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                      boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                      ImageBillingConfiguration imageBillingConfiguration,
                      TextBillingConfiguration textBillingConfiguration,
                      boolean evolinkQualityAsResolution) {
            this(channel, model, modelConfigId, creditCost, creditUnit, capabilities, videoBillingConfiguration,
                    thinkingEnabled, reasoningEffort, customBodyParameters, isCustomModel, customModelConfig,
                    convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, textBillingConfiguration,
                    evolinkQualityAsResolution, null);
        }
        /** 兼容既有多参数反射调用（未携带 evolinkQualityAsResolution）。 */
        ResolvedModel(AiTaskDtos.AiChannelConfig channel, String model, String modelConfigId, BigDecimal creditCost,
                      String creditUnit, List<String> capabilities, VideoBillingConfiguration videoBillingConfiguration,
                      boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                      boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                      boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                      ImageBillingConfiguration imageBillingConfiguration,
                      TextBillingConfiguration textBillingConfiguration) {
            this(channel, model, modelConfigId, creditCost, creditUnit, capabilities, videoBillingConfiguration,
                    thinkingEnabled, reasoningEffort, customBodyParameters, isCustomModel, customModelConfig,
                    convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, textBillingConfiguration, false);
        }
        /** 兼容既有多参数反射调用（未携带文本按 Token 计费配置）。 */
        ResolvedModel(AiTaskDtos.AiChannelConfig channel, String model, String modelConfigId, BigDecimal creditCost,
                      String creditUnit, List<String> capabilities, VideoBillingConfiguration videoBillingConfiguration,
                      boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                      boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                      boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                      ImageBillingConfiguration imageBillingConfiguration) {
            this(channel, model, modelConfigId, creditCost, creditUnit, capabilities, videoBillingConfiguration,
                    thinkingEnabled, reasoningEffort, customBodyParameters, isCustomModel, customModelConfig,
                    convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, null);
        }
    }

    /**
     * 视频任务创建时的最终计费快照。
     *
     * @param mode String 最终视频生成模式
     * @param resolution String 最终分辨率
     * @param billingUnit String 计费方式
     * @param unitPrice int 模式分辨率单价
     * @param durationSeconds int 请求视频时长
     * @param chargedCredits int 实际扣除积分
     */
    private record VideoBillingQuote(String mode, String resolution, String billingUnit, BigDecimal unitPrice,
                                     int durationSeconds, BigDecimal chargedCredits) {
    }
    /**
     * 翻译当前已注册工作流的固定阶段名称。
     * @param role String 阶段标识
     * @param displayName String 扩展提供的展示名称
     * @param locale Locale 当前语言
     * @return String 展示名称
     */
    private String workflowStageLabel(String role, String displayName, Locale locale) {
        String key = switch (role) {
            case "first_frame" -> "business.generateFirstFrame";
            case "last_frame" -> "business.generateLastFrame";
            case "video" -> "business.composeVideo";
            default -> null;
        };
        return key == null ? displayName : SystemMessage.of(key).render(locale);
    }
}
