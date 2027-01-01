package com.novanovastudio.agent;

import com.novanovastudio.service.ProjectAssetService;
import com.novanovastudio.service.ChannelModelConfigService;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorDetails;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AudioInputSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoGenerationConstraintSupport;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentToolResult;
import com.novanovastudio.agent.dto.CreationPlan;
import com.novanovastudio.agent.dto.CreationRecoveryPlan;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.agent.dto.CreationTask;
import com.novanovastudio.agent.dto.RecoveryNodeFailure;
import com.novanovastudio.agent.dto.RecoveryTaskContext;
import com.novanovastudio.agent.dto.RecoveryTaskDecision;
import com.novanovastudio.agent.dto.SpecialistAgentResult;
import com.novanovastudio.agent.workflow.FirstLastFrameVideoWorkflow;
import com.novanovastudio.agent.workflow.VideoWorkflowDefinition;
import com.novanovastudio.agent.workflow.VideoWorkflowRegistry;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.GenerationStyleDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.entity.SkillRecords;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.service.PromptOptimizationService;
import com.novanovastudio.service.AiTaskService;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.SkillService;
import com.novanovastudio.repository.AgentPlanRepository;
import com.novanovastudio.repository.VideoWorkflowContextRepository;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.model.Model;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 按任务依赖图执行固定图片和视频子Agent，并复用现有生成任务链路。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-23 00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreationPlanExecutor {

    /** 重试时必须复用失败节点的画布生成工具 */
    private static final Set<String> CANVAS_GENERATION_TOOLS = Set.of(
            "canvas_generate_text", "canvas_generate_image", "canvas_generate_video",
            "canvas_create_generation_flow", "canvas_run_generation");

    /** 固定Agent工厂 */
    private final AgentScopeAgentFactory agentFactory;
    /** 提示词优化服务 */
    private final PromptOptimizationService promptOptimizationService;
    /** 计划持久化仓储 */
    private final AgentPlanRepository planRepository;
    /** Agent事件发射器 */
    private final AgentEventEmitter eventEmitter;
    /** Agent会话执行登记 */
    private final AgentExecutionRegistry executionRegistry;
    /** AI任务服务 */
    private final AiTaskService aiTaskService;
    /** 现有画布前端工具执行桥接 */
    private final AgentTaskOrchestrator frontendToolExecutor;
    /** 可复用的现有Profile */
    private final List<AgentLoopProfile> profiles;
    /** 主Agent恢复计划校验器 */
    private final CreationRecoveryPlanValidator recoveryPlanValidator;
    /** 技能服务 */
    private final SkillService skillService;
    /** 生成记录持久化服务。 */
    private PersistenceService persistenceService;

    private ProjectAssetService projectAssetService;

    private ChannelModelConfigService channelModelConfigService;
    /** 视频技能工作流注册表。 */
    private VideoWorkflowRegistry videoWorkflowRegistry;
    /** 视频技能工作流上下文仓储。 */
    private VideoWorkflowContextRepository videoWorkflowContextRepository;

    /**
     * 注入视频技能工作流注册表。
     *
     * @param registry VideoWorkflowRegistry 工作流注册表
     * @return void 无返回值
     */
    @Autowired
    void setVideoWorkflowRegistry(VideoWorkflowRegistry registry) {
        this.videoWorkflowRegistry = registry;
    }

    /**
     * 注入视频技能工作流上下文仓储。
     *
     * @param repository VideoWorkflowContextRepository 工作流上下文仓储
     * @return void 无返回值
     */
    @Autowired
    void setVideoWorkflowContextRepository(VideoWorkflowContextRepository repository) {
        this.videoWorkflowContextRepository = repository;
    }

    /**
     * 注入工作流生成记录持久化服务。
     *
     * @param service PersistenceService 生成记录持久化服务
     * @return void 无返回值
     */
    @Autowired
    void setPersistenceService(PersistenceService service) {
        this.persistenceService = service;
    }

    /**
     * 注入项目资产与生成记录持久化服务。
     *
     * @param service ProjectAssetService 项目资产服务
     */
    @Autowired
    void setProjectAssetService(ProjectAssetService service) {
        this.projectAssetService = service;
    }

    /**
     * 注入渠道与模型配置服务。
     *
     * @param service ChannelModelConfigService 渠道模型配置服务
     */
    @Autowired
    void setChannelModelConfigService(ChannelModelConfigService service) {
        this.channelModelConfigService = service;
    }

    /**
     * 执行完整创作计划。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param model Model 本次计划共享的默认文本模型
     * @return Mono<PlanExecutionSummary> 计划汇总
     */
    public Mono<PlanExecutionSummary> execute(Long userId, String sessionId, CreationPlan plan,
                                              AgentChatRequest request, Model model) {
        Map<String, TaskExecutionResult> completed = new LinkedHashMap<>();
        return validateWorkflowVideoConstraints(plan)
                .then(planRepository.updateCreationAgentPlanStatus(plan.planId(), "running", ""))
                .then(saveWorkflowRound(userId, sessionId, plan, request, "running", "", List.of()))
                .then(executeLayer(userId, sessionId, plan, request, model, new ArrayList<>(plan.tasks()), completed))
                .map(results -> summarize(plan, results))
                .flatMap(summary -> isImageStagePlan(plan)
                        ? completeImageStage(userId, sessionId, plan, request, summary)
                        : completeFinalStage(userId, sessionId, plan, request, summary));
    }

    /**
     * Chat 模式直接执行生成工具，跳过主Agent规划、计划校验、子Agent决策和提示词优化。
     * <p>
     * 复用生成 Profile 的异步任务链路，因此任务落库、扣费、生成记录、进度事件和取消语义与 Agent 模式一致。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param request AgentChatRequest 对话请求
     * @return Mono<ToolResult> 工具执行结果
     */
    public Mono<AgentToolResult.ToolResult> executeDirectGeneration(Long userId, String sessionId, AgentChatRequest request) {
        String entrySource = request == null || request.entrySource() == null ? "" : request.entrySource();
        boolean video = AiTaskSources.VIDEO_PAGE.equals(entrySource);
        if (!video && !AiTaskSources.IMAGE_PAGE.equals(entrySource)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.chatModeOnlySupportsCreationPages")));
        }
        if (request.creationSettings() == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationSettingsRequired")));
        }
        String taskType = video ? "video" : "image";
        String toolName = video ? "generate_video" : "generate_image";
        String callId = UUID.randomUUID().toString();
        String message = request.message() == null ? "" : request.message();
        Map<String, Object> arguments = directGenerationArguments(request.creationSettings(), entrySource, video);
        arguments.put("prompt", message);
        emit(userId, AgentEvent.toolExecute(sessionId, callId, toolName, arguments));
        List<AgentChatRequest.Attachment> attachments = request.attachments() == null ? List.of() : request.attachments();
        return resolveProfile(taskType)
                .executeTool(userId, toolName, arguments, message, attachments, eventEmitter, sessionId, callId)
                .map(result -> {
                    Map<String, Object> data = result.data() == null ? Map.of() : new LinkedHashMap<>(result.data());
                    emit(userId, AgentEvent.toolResult(sessionId, callId, result.ok(), result.message(), data));
                    return new AgentToolResult.ToolResult(result.ok(), result.message(), data, result.error());
                })
                .onErrorResume(exception -> {
                    AiErrorDetails error = AiErrorSupport.fromThrowable(exception, "task", "execution");
                    Map<String, Object> data = AiErrorSupport.errorData(error);
                    emit(userId, AgentEvent.toolResult(sessionId, callId, false, error.message(), data));
                    return Mono.just(new AgentToolResult.ToolResult(false, error.message(), data, error));
                });
    }

    /**
     * 组装 Chat 模式的生成工具参数，页面设置作为不可改写约束直接下发给生成 Profile。
     *
     * @param settings CreationSettings 页面生成设置
     * @param entrySource String 入口来源
     * @param video boolean 是否视频任务
     * @return Map<String, Object> 工具参数
     */
    private Map<String, Object> directGenerationArguments(CreationSettings settings, String entrySource, boolean video) {
        Map<String, Object> arguments = new LinkedHashMap<>();
        if (video) {
            String model = StringUtils.hasText(settings.videoModel()) ? settings.videoModel() : settings.model();
            if (StringUtils.hasText(model)) arguments.put("model", model);
            if (StringUtils.hasText(settings.size())) arguments.put("size", settings.size());
            if (StringUtils.hasText(settings.resolution())) arguments.put("resolution", settings.resolution());
            if (StringUtils.hasText(settings.quality())) arguments.put("quality", settings.quality());
            if (StringUtils.hasText(settings.seconds())) arguments.put("seconds", settings.seconds());
            if (settings.watermark() != null) arguments.put("watermark", settings.watermark());
            if (settings.generateAudio() != null) arguments.put(VideoAudioSupport.PARAMETER, settings.generateAudio());
            if (StringUtils.hasText(settings.videoGenerationMode())) arguments.put("videoGenerationMode", settings.videoGenerationMode());
            arguments.put("count", 1);
        } else {
            if (StringUtils.hasText(settings.model())) arguments.put("model", settings.model());
            if (StringUtils.hasText(settings.size())) arguments.put("size", settings.size());
            if (StringUtils.hasText(settings.resolution())) arguments.put("resolution", settings.resolution());
            if (StringUtils.hasText(settings.quality())) arguments.put("quality", settings.quality());
            if (settings.count() != null) arguments.put("count", settings.count());
            if (settings.midjourney() != null && !settings.midjourney().isEmpty()) {
                arguments.put("midjourney", settings.midjourney());
            }
        }
        arguments.put("entrySource", entrySource);
        return arguments;
    }

    /**
     * 在任何图片任务执行前检查后续视频输入限制，避免工作流半途才发现不满足条件。
     * @param plan CreationPlan 已确认工作流计划
     * @return Mono<Void> 视频限制预检完成信号
     */
    private Mono<Void> validateWorkflowVideoConstraints(CreationPlan plan) {
        if (workflowDefinition(plan).isEmpty()) return Mono.empty();
        CreationSettings settings = plan.creationSettings();
        if (settings == null) return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoWorkflowHasNoGenerationSettings")));
        String model = StringUtils.hasText(settings.videoModel()) ? settings.videoModel() : settings.model();
        return aiTaskService.validateVideoWorkflowConstraints(new AiTaskDtos.VideoWorkflowQuoteRequest(plan.workflowType(), model,
                settings.imageModel(), settings.resolution(), settings.seconds(), "image", settings.size()));
    }

    /**
     * 判断当前计划是否为工作流"图片阶段计划"（仅含图片任务且工作流支持图片二次确认）。
     * 图片阶段执行完成后不进入终态，等待用户确认图片后再执行视频阶段。
     *
     * @param plan CreationPlan 创作计划
     * @return boolean 是否图片阶段计划
     */
    private boolean isImageStagePlan(CreationPlan plan) {
        return workflowDefinition(plan)
                .map(definition -> definition.supportsImageConfirmation()
                        && plan.tasks() != null && !plan.tasks().isEmpty()
                        && plan.tasks().stream().allMatch(task -> "image".equals(task.taskType())))
                .orElse(false);
    }

    /**
     * 图片阶段计划收尾：保存阶段轮次但不推进上下文终态。
     * 图片生成结果与"图片待确认"状态由编排器在汇总后统一落库并推送询问。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param summary PlanExecutionSummary 计划汇总
     * @return Mono<PlanExecutionSummary> 计划汇总
     */
    private Mono<PlanExecutionSummary> completeImageStage(Long userId, String sessionId, CreationPlan plan,
                                                          AgentChatRequest request, PlanExecutionSummary summary) {
        String status = summary.status();
        String error = "success".equals(status) ? "" : summary.message();
        return saveWorkflowRound(userId, sessionId, plan, request,
                        "success".equals(status) ? "image_pending_confirm" : status, error, summary.tasks())
                .then(planRepository.updateCreationAgentPlanStatus(plan.planId(), status, error))
                .thenReturn(summary);
    }

    /**
     * 完整计划/视频阶段计划收尾：保存终态轮次并推进上下文终态。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param summary PlanExecutionSummary 计划汇总
     * @return Mono<PlanExecutionSummary> 计划汇总
     */
    private Mono<PlanExecutionSummary> completeFinalStage(Long userId, String sessionId, CreationPlan plan,
                                                          AgentChatRequest request, PlanExecutionSummary summary) {
        return saveWorkflowRound(userId, sessionId, plan, request, summary.status(),
                        "success".equals(summary.status()) ? "" : summary.message(), summary.tasks())
                .then(planRepository.updateCreationAgentPlanStatus(plan.planId(), summary.status(),
                        "success".equals(summary.status()) ? "" : summary.message()))
                .then(updateWorkflowContextStatus(userId, sessionId, plan.workflowType(), summary.status()))
                .thenReturn(summary);
    }

    /**
     * 将工作流上下文推进到与计划汇总一致的终态。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param workflowType String 工作流类型，普通计划为空
     * @param summaryStatus String 计划汇总状态
     * @return Mono<Void> 更新完成信号
     */
    private Mono<Void> updateWorkflowContextStatus(Long userId, String sessionId, String workflowType, String summaryStatus) {
        if (!StringUtils.hasText(workflowType) || videoWorkflowContextRepository == null) {
            return Mono.empty();
        }
        String status = switch (summaryStatus == null ? "" : summaryStatus) {
            case "success" -> "completed";
            case "canceled" -> "canceled";
            default -> "failed";
        };
        return videoWorkflowContextRepository.updateStatusByUserAndSession(userId, sessionId, status)
                .onErrorResume(exception -> {
                    log.warn("更新视频工作流上下文终态失败: sessionId={}, workflowType={}, 原因={}",
                            sessionId, workflowType, exception.getMessage());
                    return Mono.empty();
                });
    }

    /**
     * 执行当前依赖已满足的一层任务，同层任务并行执行。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param model Model 默认文本模型
     * @param remaining List<CreationTask> 未执行任务
     * @param completed Map<String, TaskExecutionResult> 已完成任务
     * @return Mono<List<TaskExecutionResult>> 全部任务结果
     */
    private Mono<List<TaskExecutionResult>> executeLayer(Long userId, String sessionId, CreationPlan plan,
                                                         AgentChatRequest request, Model model,
                                                         List<CreationTask> remaining,
                                                         Map<String, TaskExecutionResult> completed) {
        if (remaining.isEmpty()) {
            return Mono.just(List.copyOf(completed.values()));
        }
        List<CreationTask> ready = remaining.stream()
                .filter(task -> dependencies(task).stream().allMatch(completed::containsKey))
                .toList();
        if (ready.isEmpty()) {
            return Mono.error(new IllegalStateException("创作计划依赖图无法继续执行"));
        }
        return Flux.fromIterable(ready)
                .flatMap(task -> (dependenciesSucceeded(plan, task, completed)
                        ? executeTask(userId, sessionId, plan, request, model, task, dependencyAttachments(plan, task, completed))
                        : skipTask(userId, sessionId, plan.planId(), task, dependencySkipReason(plan, task, completed)))
                        .contextWrite(context -> MappedDiagnosticContext.put(
                                context, MappedDiagnosticContext.PLAN_TASK_ID, task.taskId())), ready.size())
                .collectList()
                .flatMap(layerResults -> recoverLayer(userId, sessionId, plan, request, model,
                        ready, completed, layerResults))
                .flatMap(layerResults -> {
                    for (TaskExecutionResult result : layerResults) {
                        completed.put(result.taskId(), result);
                    }
                    List<CreationTask> next = remaining.stream().filter(task -> !completed.containsKey(task.taskId())).toList();
                    return saveWorkflowRound(userId, sessionId, plan, request, "running", "",
                            List.copyOf(completed.values()))
                            .then(executeLayer(userId, sessionId, plan, request, model, new ArrayList<>(next), completed));
                });
    }

    /**
     * 将同一依赖层的全部失败任务集中交给主Agent诊断并执行一次受约束恢复。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param request AgentChatRequest 原始请求
     * @param model Model 默认文本模型
     * @param ready List<CreationTask> 当前依赖层任务
     * @param completed Map<String, TaskExecutionResult> 前置任务结果
     * @param layerResults List<TaskExecutionResult> 当前层首次执行结果
     * @return Mono<List<TaskExecutionResult>> 合并恢复结果后的当前层结果
     */
    private Mono<List<TaskExecutionResult>> recoverLayer(Long userId, String sessionId, CreationPlan plan,
                                                         AgentChatRequest request, Model model,
                                                         List<CreationTask> ready,
                                                         Map<String, TaskExecutionResult> completed,
                                                         List<TaskExecutionResult> layerResults) {
        if (executionRegistry.isCancelRequested(sessionId) || StringUtils.hasText(plan.workflowType())) return Mono.just(layerResults);
        List<RecoveryTaskContext> contexts = layerResults.stream()
                .filter(result -> "failed".equals(result.status()) && result.recoveryAttempt() == 0)
                .map(result -> recoveryContext(plan, ready, result))
                .toList();
        if (contexts.isEmpty()) return Mono.just(layerResults);

        contexts.forEach(context -> emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(),
                context.taskId(), "diagnosing", "主Agent正在诊断失败原因")));
        return callRecoveryAgent(userId, sessionId, plan, request, model, contexts)
                .map(candidate -> recoveryPlanValidator.validate(candidate, plan, contexts))
                .flatMap(recoveryPlan -> applyRecoveryPlan(userId, sessionId, plan, request, ready,
                        completed, layerResults, recoveryPlan))
                .onErrorResume(exception -> {
                    log.error("主Agent恢复诊断失败，保留首次执行结果: planId={}", plan.planId(), exception);
                    layerResults.stream().filter(result -> "failed".equals(result.status())).forEach(result ->
                            emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), result.taskId(),
                                    "failed", result.message())));
                    return Mono.just(layerResults);
                });
    }

    /**
     * 调用主Agent恢复模式生成结构化恢复计划。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param request AgentChatRequest 原始请求
     * @param model Model 默认文本模型
     * @param contexts List<RecoveryTaskContext> 当前层失败上下文
     * @return Mono<CreationRecoveryPlan> 候选恢复计划
     */
    private Mono<CreationRecoveryPlan> callRecoveryAgent(Long userId, String sessionId, CreationPlan plan,
                                                         AgentChatRequest request, Model model,
                                                         List<RecoveryTaskContext> contexts) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("originalMessage", request.message());
        input.put("entrySource", plan.entrySource());
        input.put("immutableCreationSettings", plan.creationSettings());
        input.put("immutableAttachments", attachmentConstraints(request.attachments()));
        input.put("originalPlan", plan);
        input.put("failures", contexts);
        return Mono.defer(() -> {
            ReActAgent agent = agentFactory.recoveryAgent(model);
            return agent.call(JSON.toJSONString(input), CreationRecoveryPlan.class, RuntimeContext.builder()
                            .sessionId(sessionId + ":recovery:" + plan.planId())
                            .userId(String.valueOf(userId))
                            .put(AgentThinkingEventMiddleware.ThinkingEventContext.class,
                                    new AgentThinkingEventMiddleware.ThinkingEventContext(userId, sessionId))
                            .build())
                    .timeout(Duration.ofSeconds(60))
                    .map(message -> message.getStructuredData(CreationRecoveryPlan.class))
                    .doFinally(signal -> agent.close());
        });
    }

    /**
     * 生成不包含URL和存储键的附件约束摘要。
     *
     * @param attachments List<Attachment> 用户附件
     * @return List<Map<String, Object>> 安全附件摘要
     */
    private List<Map<String, Object>> attachmentConstraints(List<AgentChatRequest.Attachment> attachments) {
        if (attachments == null || attachments.isEmpty()) return List.of();
        return attachments.stream().map(attachment -> Map.<String, Object>of(
                "name", StringUtils.hasText(attachment.name()) ? attachment.name() : "未命名附件",
                "type", StringUtils.hasText(attachment.type()) ? attachment.type() : "未知类型",
                "stored", StringUtils.hasText(attachment.storageKey()))).toList();
    }

    /**
     * 按校验后的恢复计划处理当前层任务。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param request AgentChatRequest 原始请求
     * @param ready List<CreationTask> 当前层任务
     * @param completed Map<String, TaskExecutionResult> 前置任务结果
     * @param layerResults List<TaskExecutionResult> 首次执行结果
     * @param recoveryPlan CreationRecoveryPlan 已校验恢复计划
     * @return Mono<List<TaskExecutionResult>> 恢复后的当前层结果
     */
    private Mono<List<TaskExecutionResult>> applyRecoveryPlan(Long userId, String sessionId, CreationPlan plan,
                                                              AgentChatRequest request, List<CreationTask> ready,
                                                              Map<String, TaskExecutionResult> completed,
                                                              List<TaskExecutionResult> layerResults,
                                                              CreationRecoveryPlan recoveryPlan) {
        Map<String, CreationTask> taskById = new LinkedHashMap<>();
        ready.forEach(task -> taskById.put(task.taskId(), task));
        Map<String, RecoveryTaskDecision> decisionByTaskId = new LinkedHashMap<>();
        recoveryPlan.decisions().forEach(decision -> decisionByTaskId.put(decision.taskId(), decision));
        // 仅对将要重试的任务展示诊断状态；STOP/ASK_USER 决策直接发失败终态，
        // 避免 diagnosing 与 failed 事件乱序到达前端，导致活动状态从终态回退为执行中。
        recoveryPlan.decisions().stream()
                .filter(decision -> !"ASK_USER".equals(decision.action()) && !"STOP".equals(decision.action()))
                .forEach(decision -> emit(userId, AgentEvent.planTaskStatus(
                        sessionId, plan.planId(), decision.taskId(), "diagnosing", recoveryPlan.message())));
        return Flux.fromIterable(layerResults)
                .flatMapSequential(result -> {
                    RecoveryTaskDecision decision = decisionByTaskId.get(result.taskId());
                    if (decision == null) return Mono.just(result);
                    if ("ASK_USER".equals(decision.action()) || "STOP".equals(decision.action())) {
                        return finishRecoveryWithoutRetry(userId, sessionId, plan, result, decision);
                    }
                    CreationTask task = taskById.get(result.taskId());
                    return retryTask(userId, sessionId, plan, request, task,
                            dependencyAttachments(plan, task, completed), result, decision);
                })
                .collectList();
    }

    /**
     * 保存主Agent询问用户或停止执行的恢复结论。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param result TaskExecutionResult 首次失败结果
     * @param decision RecoveryTaskDecision 恢复决策
     * @return Mono<TaskExecutionResult> 带恢复审计的失败结果
     */
    private Mono<TaskExecutionResult> finishRecoveryWithoutRetry(Long userId, String sessionId, CreationPlan plan,
                                                                 TaskExecutionResult result,
                                                                 RecoveryTaskDecision decision) {
        Map<String, Object> data = recoveryData(result.data(), Map.of(), result, null, decision);
        emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), result.taskId(), "failed", decision.reason()));
        return planRepository.updateTask(plan.planId(), result.taskId(), "failed", result.promptStrategy(),
                        result.actualPrompt(), data, decision.reason())
                .thenReturn(new TaskExecutionResult(result.taskId(), "failed", decision.reason(), data,
                        result.promptStrategy(), result.actualPrompt(), result.toolArguments(), result.error(), 1));
    }

    /**
     * 使用主Agent校验后的提示词或参数执行一次重试。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param request AgentChatRequest 原始请求
     * @param task CreationTask 原计划任务
     * @param dependencyAttachments List<Attachment> 前置任务媒体
     * @param firstResult TaskExecutionResult 首次失败结果
     * @param decision RecoveryTaskDecision 恢复决策
     * @return Mono<TaskExecutionResult> 重试终态结果
     */
    private Mono<TaskExecutionResult> retryTask(Long userId, String sessionId, CreationPlan plan,
                                                AgentChatRequest request, CreationTask task,
                                                List<AgentChatRequest.Attachment> dependencyAttachments,
                                                TaskExecutionResult firstResult,
                                                RecoveryTaskDecision decision) {
        if (executionRegistry.isCancelRequested(sessionId)) {
            return canceledTask(userId, sessionId, plan.planId(), task);
        }
        String prompt = StringUtils.hasText(decision.adjustedPrompt())
                ? decision.adjustedPrompt() : firstResult.actualPrompt();
        Map<String, Object> arguments = new LinkedHashMap<>(firstResult.toolArguments());
        arguments.putAll(decision.adjustedToolArguments() == null ? Map.of() : decision.adjustedToolArguments());
        if (!"canvas".equals(task.taskType()) || StringUtils.hasText(decision.adjustedPrompt())) {
            arguments.put("prompt", prompt);
        }
        if (!decision.nodeIds().isEmpty()) arguments.put("recoveryNodeIds", decision.nodeIds());
        String preparingStatus = "ADJUST_AND_RETRY".equals(decision.action()) ? "adjusting" : "retrying";
        emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), preparingStatus, decision.reason()));
        emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), "retrying", "正在执行唯一一次恢复重试").withSystemMessage(SystemMessage.of("business.runningTheSingleRecoveryRetry")));

        Mono<TaskExecutionResult> execution;
        if (CreationEntrySource.CANVAS.equals(plan.entrySource())) {
            validateSettingGraphTask(request, task);
            execution = resolveSkillSnapshot(request, userId)
                    .flatMap(skillSnapshot -> executeCanvasTool(userId, sessionId, plan, task, firstResult.promptStrategy(), prompt, arguments, skillSnapshot, 1));
        } else {
            List<AgentChatRequest.Attachment> attachments = new ArrayList<>(
                    request.attachments() == null ? List.of() : request.attachments());
            attachments.addAll(dependencyAttachments);
            execution = executeGenerationTool(userId, sessionId, plan, request, task,
                    firstResult.promptStrategy(), prompt, arguments, attachments, 1);
        }
        return planRepository.updateTask(plan.planId(), task.taskId(), "running", firstResult.promptStrategy(),
                        prompt, firstResult.data(), "")
                .then(execution)
                .onErrorResume(exception -> executionRegistry.isCancelRequested(sessionId)
                        ? canceledTask(userId, sessionId, plan.planId(), task)
                        : failedRetryTask(userId, sessionId, plan, task,
                                firstResult.promptStrategy(), prompt, arguments, exception))
                .flatMap(retryResult -> persistRecoveryAudit(plan, firstResult, retryResult, decision));
    }

    /**
     * 将重试过程中的异常转换为最终失败结果。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 原计划
     * @param task CreationTask 原任务
     * @param promptStrategy String 提示词策略
     * @param prompt String 重试提示词
     * @param arguments Map<String, Object> 重试参数
     * @param exception Throwable 重试异常
     * @return Mono<TaskExecutionResult> 重试失败结果
     */
    private Mono<TaskExecutionResult> failedRetryTask(Long userId, String sessionId, CreationPlan plan,
                                                      CreationTask task, String promptStrategy, String prompt,
                                                      Map<String, Object> arguments, Throwable exception) {
        AiErrorDetails error = AiErrorSupport.fromThrowable(exception, "agent", "agent");
        Map<String, Object> data = AiErrorSupport.errorData(error);
        log.error("Agent恢复重试失败: planId={}, taskId={}", plan.planId(), task.taskId(), exception);
        SystemMessage systemMessage = SystemMessage.fromThrowable(exception);
        emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), "failed", error.message()).withSystemMessage(systemMessage));
        return Mono.just(new TaskExecutionResult(task.taskId(), "failed", error.message(), data,
                promptStrategy, prompt, new LinkedHashMap<>(arguments), error, 1).withSystemMessage(systemMessage));
    }

    /**
     * 保存恢复重试审计信息并返回最终结果。
     *
     * @param plan CreationPlan 原计划
     * @param firstResult TaskExecutionResult 首次失败结果
     * @param retryResult TaskExecutionResult 重试结果
     * @param decision RecoveryTaskDecision 恢复决策
     * @return Mono<TaskExecutionResult> 带恢复审计的最终结果
     */
    private Mono<TaskExecutionResult> persistRecoveryAudit(CreationPlan plan, TaskExecutionResult firstResult,
                                                           TaskExecutionResult retryResult,
                                                           RecoveryTaskDecision decision) {
        Map<String, Object> data = recoveryData(firstResult.data(), retryResult.data(), firstResult, retryResult,
                decision);
        TaskExecutionResult audited = new TaskExecutionResult(retryResult.taskId(), retryResult.status(),
                retryResult.message(), data, retryResult.promptStrategy(), retryResult.actualPrompt(),
                retryResult.toolArguments(), retryResult.error(), 1).withSystemMessage(retryResult.systemMessage());
        return planRepository.updateTask(plan.planId(), audited.taskId(), audited.status(), audited.promptStrategy(),
                        audited.actualPrompt(), audited.data(), "success".equals(audited.status()) ? "" : audited.message())
                .thenReturn(audited);
    }

    /**
     * 合并最终工具结果与一次恢复审计信息。
     *
     * @param firstData Map<String, Object> 首次结果数据
     * @param retryData Map<String, Object> 重试结果数据
     * @param firstResult TaskExecutionResult 首次失败结果
     * @param retryResult TaskExecutionResult 重试结果，未重试时为null
     * @param decision RecoveryTaskDecision 恢复决策
     * @return Map<String, Object> 最终结果数据
     */
    private Map<String, Object> recoveryData(Map<String, Object> firstData, Map<String, Object> retryData,
                                             TaskExecutionResult firstResult, TaskExecutionResult retryResult,
                                             RecoveryTaskDecision decision) {
        Map<String, Object> data = new LinkedHashMap<>(retryData == null || retryData.isEmpty()
                ? firstData == null ? Map.of() : firstData : retryData);
        mergeCanvasRecoveryData(data, firstData, retryData, decision.nodeIds());
        Map<String, Object> recovery = new LinkedHashMap<>();
        recovery.put("recoveryAttempt", 1);
        recovery.put("action", decision.action());
        recovery.put("reason", decision.reason());
        List<String> adjustedFields = new ArrayList<>();
        if (StringUtils.hasText(decision.adjustedPrompt())) adjustedFields.add("prompt");
        if (decision.adjustedToolArguments() != null) adjustedFields.addAll(decision.adjustedToolArguments().keySet());
        recovery.put("adjustedFields", adjustedFields);
        if (firstResult.error() != null) recovery.put("originalError", firstResult.error().toMap());
        AiErrorDetails retryError = retryResult == null ? null : retryResult.error();
        if (retryError == null) {
            retryError = AiErrorSupport.fromData(retryData == null ? null : retryData.get("error"));
        }
        if (retryError != null) recovery.put("retryError", retryError.toMap());
        String originalTaskId = stringValue(firstResult.data().get("taskId"));
        String retryTaskId = stringValue(retryData == null ? null : retryData.get("taskId"));
        if (StringUtils.hasText(originalTaskId)) recovery.put("originalTaskId", originalTaskId);
        if (StringUtils.hasText(retryTaskId)) recovery.put("retryTaskId", retryTaskId);
        if (decision.nodeIds() != null && !decision.nodeIds().isEmpty()) recovery.put("nodeIds", decision.nodeIds());
        data.put("recovery", recovery);
        return data;
    }

    /**
     * 合并画布首次成功节点与重试节点终态，避免覆盖未参与重试的结果。
     *
     * @param target Map<String, Object> 最终结果容器
     * @param firstData Map<String, Object> 首次工具结果
     * @param retryData Map<String, Object> 重试工具结果
     * @param retriedNodeIds List<String> 本次重试节点编号
     */
    private void mergeCanvasRecoveryData(Map<String, Object> target, Map<String, Object> firstData,
                                         Map<String, Object> retryData, List<String> retriedNodeIds) {
        if ((firstData == null || !firstData.containsKey("failures"))
                && (retryData == null || !retryData.containsKey("failures"))) return;
        Set<String> successfulNodeIds = new java.util.LinkedHashSet<>(
                stringList(firstData == null ? null : firstData.get("successfulNodeIds")));
        successfulNodeIds.addAll(stringList(retryData == null ? null : retryData.get("successfulNodeIds")));
        target.put("successfulNodeIds", List.copyOf(successfulNodeIds));

        boolean hasRetryNodeOutcome = retryData != null
                && (retryData.containsKey("successfulNodeIds") || retryData.containsKey("failures"));
        Set<String> retryTargets = hasRetryNodeOutcome
                ? new HashSet<>(retriedNodeIds == null ? List.of() : retriedNodeIds) : Set.of();
        List<Object> failures = new ArrayList<>();
        Object firstFailuresValue = firstData == null ? null : firstData.get("failures");
        if (firstFailuresValue instanceof List<?> firstFailures) {
            for (Object failureValue : firstFailures) {
                JSONObject failure = JSON.parseObject(JSON.toJSONString(failureValue));
                if (failure != null && !retryTargets.contains(failure.getString("nodeId"))) failures.add(failureValue);
            }
        }
        Object retryFailuresValue = retryData == null ? null : retryData.get("failures");
        if (retryFailuresValue instanceof List<?> retryFailures) failures.addAll(retryFailures);
        target.put("failures", List.copyOf(failures));
    }

    /**
     * 将首次失败结果转换为主Agent恢复上下文。
     *
     * @param plan CreationPlan 原计划
     * @param ready List<CreationTask> 当前层任务
     * @param result TaskExecutionResult 首次失败结果
     * @return RecoveryTaskContext 恢复上下文
     */
    private RecoveryTaskContext recoveryContext(CreationPlan plan, List<CreationTask> ready,
                                                TaskExecutionResult result) {
        CreationTask task = ready.stream().filter(candidate -> candidate.taskId().equals(result.taskId()))
                .findFirst().orElseThrow();
        List<RecoveryNodeFailure> nodeFailures = nodeFailures(result.data());
        List<String> failedNodeIds = nodeFailures.stream().map(RecoveryNodeFailure::nodeId).toList();
        List<String> successfulNodeIds = stringList(result.data().get("successfulNodeIds"));
        Set<String> agentGeneratedArguments = agentGeneratedArguments(plan, task);
        Map<String, String> argumentSources = argumentSources(plan, task, result.toolArguments(),
                agentGeneratedArguments);
        return new RecoveryTaskContext(task.taskId(), task.taskType(), task.action(), task.toolName(),
                result.actualPrompt(), result.toolArguments(), argumentSources, agentGeneratedArguments,
                failedNodeIds, successfulNodeIds, nodeFailures, result.error(),
                allowedRecoveryActions(result.error(), agentGeneratedArguments, argumentSources,
                        !CANVAS_GENERATION_TOOLS.contains(task.toolName()) || !failedNodeIds.isEmpty()),
                result.recoveryAttempt());
    }

    /**
     * 标记实际工具参数的来源，供主Agent识别不可变用户约束。
     *
     * @param plan CreationPlan 原计划
     * @param task CreationTask 当前任务
     * @param arguments Map<String, Object> 实际工具参数
     * @param agentGeneratedArguments Set<String> Agent生成参数
     * @return Map<String, String> 参数来源
     */
    private Map<String, String> argumentSources(CreationPlan plan, CreationTask task, Map<String, Object> arguments,
                                                Set<String> agentGeneratedArguments) {
        Map<String, String> sources = new LinkedHashMap<>();
        boolean existingCanvasNode = CreationEntrySource.CANVAS.equals(plan.entrySource())
                && "canvas_run_generation".equals(task.toolName());
        for (String name : arguments.keySet()) {
            if (existingCanvasNode) {
                sources.put(name, "用户硬约束");
            } else if ("prompt".equals(name) || agentGeneratedArguments.contains(name)) {
                sources.put(name, "Agent生成");
            } else if (!CreationEntrySource.CANVAS.equals(plan.entrySource())) {
                sources.put(name, "用户硬约束");
            } else {
                sources.put(name, "系统默认");
            }
        }
        return Map.copyOf(sources);
    }

    /**
     * 根据结构化错误和参数权限计算主Agent候选动作。
     *
     * @param error AiErrorDetails 结构化错误
     * @param agentGeneratedArguments Set<String> Agent生成参数
     * @param argumentSources Map<String, String> 参数来源
     * @param retryTargetAvailable boolean 是否存在可安全复用的重试目标
     * @return List<String> 允许动作
     */
    private List<String> allowedRecoveryActions(AiErrorDetails error, Set<String> agentGeneratedArguments,
                                                Map<String, String> argumentSources, boolean retryTargetAvailable) {
        if (error == null) return List.of("STOP");
        if (Set.of("polling", "download").contains(error.stage())) return List.of("STOP");
        List<String> actions = new ArrayList<>();
        if (retryTargetAvailable && Boolean.TRUE.equals(error.safeToRetry())) {
            boolean promptError = "prompt_policy_violation".equals(error.category())
                    || ("invalid_parameter".equals(error.category()) && "prompt".equals(error.parameter()));
            promptError = promptError && !"用户硬约束".equals(argumentSources.get("prompt"));
            boolean adjustableParameter = "invalid_parameter".equals(error.category())
                    && StringUtils.hasText(error.parameter()) && agentGeneratedArguments.contains(error.parameter());
            if (promptError || adjustableParameter) actions.add("ADJUST_AND_RETRY");
            if (canRetryUnchanged(error)) actions.add("RETRY_UNCHANGED");
        }
        if (Set.of("prompt_policy_violation", "invalid_parameter", "unsupported_capability", "authentication",
                "permission", "quota", "configuration", "rate_limited", "provider_unavailable")
                .contains(error.category())) actions.add("ASK_USER");
        actions.add("STOP");
        return List.copyOf(actions);
    }

    /**
     * 判断供应商错误是否明确满足原样重试条件。
     *
     * @param error AiErrorDetails 结构化错误
     * @return boolean 是否为提交阶段明确未受理的429或5xx错误
     */
    private boolean canRetryUnchanged(AiErrorDetails error) {
        if (error == null || !"submission".equals(error.stage())
                || !Boolean.FALSE.equals(error.requestAccepted()) || error.httpStatus() == null) {
            return false;
        }
        return ("rate_limited".equals(error.category()) && error.httpStatus() == 429)
                || ("provider_unavailable".equals(error.category()) && error.httpStatus() >= 500);
    }

    /**
     * 计算当前任务允许主Agent自动调整的参数名。
     *
     * @param plan CreationPlan 原计划
     * @param task CreationTask 当前任务
     * @return Set<String> Agent生成参数名
     */
    private Set<String> agentGeneratedArguments(CreationPlan plan, CreationTask task) {
        if (!CreationEntrySource.CANVAS.equals(plan.entrySource())
                || !("canvas_generate_image".equals(task.toolName())
                || "canvas_generate_video".equals(task.toolName())
                || "canvas_create_generation_flow".equals(task.toolName()))) {
            return Set.of();
        }
        Set<String> adjustable = Set.of("size", "quality", "imageResolution", "seconds", "vquality");
        Set<String> result = new HashSet<>(task.toolArguments() == null ? Set.of() : task.toolArguments().keySet());
        result.retainAll(adjustable);
        return Set.copyOf(result);
    }

    /**
     * 从画布工具结果中读取失败节点编号。
     *
     * @param data Map<String, Object> 工具结果
     * @return List<RecoveryNodeFailure> 逐节点失败详情
     */
    private List<RecoveryNodeFailure> nodeFailures(Map<String, Object> data) {
        Object failuresValue = data == null ? null : data.get("failures");
        if (!(failuresValue instanceof List<?> failures)) return List.of();
        List<RecoveryNodeFailure> result = new ArrayList<>();
        for (Object failureValue : failures) {
            JSONObject failure = JSON.parseObject(JSON.toJSONString(failureValue));
            if (failure != null && StringUtils.hasText(failure.getString("nodeId"))) {
                AiErrorDetails error = AiErrorSupport.fromData(failure.get("error"));
                if (error == null) {
                    error = new AiErrorDetails("canvas", "unknown", "frontend_tool", null, null, null,
                            null, "画布节点生成失败", true, false);
                }
                result.add(new RecoveryNodeFailure(failure.getString("nodeId"), error));
            }
        }
        return List.copyOf(result);
    }

    /**
     * 将未知列表值转换为字符串列表。
     *
     * @param value Object 原始值
     * @return List<String> 字符串列表
     */
    private List<String> stringList(Object value) {
        if (!(value instanceof List<?> values)) return List.of();
        return values.stream().map(String::valueOf).filter(StringUtils::hasText).toList();
    }

    /**
     * 将未知值转换为字符串。
     *
     * @param value Object 原始值
     * @return String 字符串
     */
    private String stringValue(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    /**
     * 执行单个子Agent任务。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param model Model 默认文本模型
     * @param task CreationTask 计划任务
     * @param dependencyAttachments List<Attachment> 依赖任务生成的媒体
     * @return Mono<TaskExecutionResult> 子任务结果
     */
    private Mono<TaskExecutionResult> executeTask(Long userId, String sessionId, CreationPlan plan,
                                                  AgentChatRequest request, Model model, CreationTask task,
                                                  List<AgentChatRequest.Attachment> dependencyAttachments) {
        if (executionRegistry.isCancelRequested(sessionId)) {
            return canceledTask(userId, sessionId, plan.planId(), task);
        }
        emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), "running", "子Agent正在准备任务").withSystemMessage(SystemMessage.of("business.agentIsPreparingTheTask")));
        return planRepository.updateTask(plan.planId(), task.taskId(), "running", "", "", null, "")
                .then(Mono.defer(() -> "canvas".equals(task.taskType())
                        ? executeCanvasTask(userId, sessionId, plan, request, task)
                        : promptOptimizationService.resolveStyles(task.taskType(),
                                plan.creationSettings() == null ? List.of() : plan.creationSettings().generationStyleIds(),
                                plan.creationSettings() == null ? List.of() : plan.creationSettings().generationStyleSnapshots())
                        .onErrorMap(this::agentExecutionFailure)
                        .flatMap(styles -> callSpecialist(userId, sessionId, model, request, task, task.prompt())
                                .onErrorMap(this::agentExecutionFailure)
                                .flatMap(decision -> preparePrompt(userId, sessionId, task.taskType(), task.prompt(), decision, styles)
                                        .onErrorMap(this::agentExecutionFailure)
                                        .flatMap(finalPrompt -> {
                                            emit(userId, AgentEvent.promptPrepared(sessionId, plan.planId(), task.taskId(), styles.isEmpty() ? decision.promptStrategy() : "OPTIMIZE"));
                                            return executePreparedTask(userId, sessionId, plan, request, task, decision,
                                                    finalPrompt, styles, dependencyAttachments);
                                        })))))
                .onErrorResume(exception -> executionRegistry.isCancelRequested(sessionId)
                        ? canceledTask(userId, sessionId, plan.planId(), task)
                        : failedTask(userId, sessionId, plan.planId(), task, exception));
    }

    /**
     * 将子Agent、风格解析和提示词优化阶段的异常标记为Agent内部错误。
     * <p>
     * 该阶段尚未提交生成任务，不能直接复用生成工具参数进行自动恢复。
     *
     * @param exception Throwable 原始异常
     * @return Throwable 携带安全结构化详情的异常
     */
    private Throwable agentExecutionFailure(Throwable exception) {
        AiErrorDetails original = AiErrorSupport.fromThrowable(exception, "agent", "agent");
        return new AiProviderException(new AiErrorDetails("agent", original.category(), "agent",
                original.httpStatus(), original.code(), original.type(), original.parameter(), original.message(),
                true, false));
    }

    /**
     * 将普通画布工具转发前端执行。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 画布任务
     * @return Mono<TaskExecutionResult> 画布任务结果
     */
    private Mono<TaskExecutionResult> executeCanvasTask(Long userId, String sessionId, CreationPlan plan,
                                                         AgentChatRequest request, CreationTask task) {
        validateSettingGraphTask(request, task);
        return resolveSkillSnapshot(request, userId)
                .flatMap(skillSnapshot -> executeCanvasTool(userId, sessionId, plan, task, "KEEP", task.prompt(), task.toolArguments(), skillSnapshot, 0));
    }

    /**
     * 按入口来源执行后端生成工具或画布前端生成工具。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param task CreationTask 计划任务
     * @param decision SpecialistAgentResult 子Agent提示词决策
     * @param finalPrompt String 最终提示词
     * @param styles List<GenerationStyleSnapshot> 已解析的风格快照
     * @param dependencyAttachments List<Attachment> 依赖任务生成的媒体
     * @return Mono<TaskExecutionResult> 任务结果
     */
    private Mono<TaskExecutionResult> executePreparedTask(Long userId, String sessionId, CreationPlan plan,
                                                           AgentChatRequest request, CreationTask task,
                                                           SpecialistAgentResult decision, String finalPrompt,
                                                           List<GenerationStyleDtos.GenerationStyleSnapshot> styles,
                                                           List<AgentChatRequest.Attachment> dependencyAttachments) {
        if (CreationEntrySource.CANVAS.equals(plan.entrySource())) {
            validateSettingGraphTask(request, task);
            return resolveSkillSnapshot(request, userId)
                    .flatMap(skillSnapshot -> executeCanvasTool(userId, sessionId, plan, task, decision.promptStrategy(),
                            finalPrompt, task.toolArguments(), skillSnapshot, 0));
        }
        String workflowPrompt = workflowDefinition(plan).map(definition -> definition.enrichPrompt(task, finalPrompt)).orElse(finalPrompt);
        return executeGeneration(userId, sessionId, plan, request, task, decision, workflowPrompt, styles, dependencyAttachments);
    }

    /**
     * 调用固定图片或视频子Agent选择提示词策略。
     * <p>
     * 技能场景下额外携带技能摘要，帮助子Agent识别技能约束（如电商商品图、保留图上文字）。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param model Model 默认文本模型
     * @param request AgentChatRequest 原始请求
     * @param task CreationTask 计划任务
     * @param originalPrompt String 用户原文
     * @return Mono<SpecialistAgentResult> 子Agent结构化结果
     */
    private Mono<SpecialistAgentResult> callSpecialist(Long userId, String sessionId, Model model,
                                                       AgentChatRequest request, CreationTask task, String originalPrompt) {
        return Mono.defer(() -> {
            if (request == null || !StringUtils.hasText(request.skillId())) {
                return callSpecialistWith(userId, sessionId, model, task, baseSpecialistInput(task, originalPrompt));
            }
            Long skillId;
            try {
                skillId = Long.valueOf(request.skillId());
            } catch (NumberFormatException exception) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidSkillID")));
            }
            return skillService.findUsableSkill(skillId, userId)
                    .map(skill -> {
                        Map<String, Object> input = baseSpecialistInput(task, originalPrompt);
                        input.put("skill", Map.of(
                                "name", skill.getName(),
                                "targetType", skill.getTargetType(),
                                "summary", skillSummary(skill)));
                        return input;
                    })
                    .flatMap(input -> callSpecialistWith(userId, sessionId, model, task, input));
        });
    }

    /** 构造子Agent基础输入。 */
    private Map<String, Object> baseSpecialistInput(CreationTask task, String originalPrompt) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("taskId", task.taskId());
        input.put("taskType", task.taskType());
        input.put("action", task.action());
        input.put("originalPrompt", originalPrompt);
        return input;
    }

    /** 构造技能摘要，优先使用简介，缺失时截取系统提示词前200字符。 */
    private String skillSummary(SkillRecords.SkillRecord skill) {
        String summary = skill.getDescription();
        if (!StringUtils.hasText(summary)) {
            summary = skill.getSystemPrompt();
        }
        if (summary == null || summary.length() <= 200) {
            return summary == null ? "" : summary;
        }
        return summary.substring(0, 200);
    }

    /**
     * 使用指定输入调用图片或视频子Agent。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param model Model 默认文本模型
     * @param task CreationTask 计划任务
     * @param input Map<String, Object> 子Agent输入
     * @return Mono<SpecialistAgentResult> 子Agent结构化结果
     */
    private Mono<SpecialistAgentResult> callSpecialistWith(Long userId, String sessionId, Model model,
                                                           CreationTask task, Map<String, Object> input) {
        ReActAgent agent = "image".equals(task.taskType()) ? agentFactory.imageAgent(model) : agentFactory.videoAgent(model);
        return agent.call(JSON.toJSONString(input), SpecialistAgentResult.class, RuntimeContext.builder()
                        .sessionId(sessionId + ":" + task.taskId()).userId(String.valueOf(userId)).build())
                .timeout(Duration.ofSeconds(60))
                .map(message -> validateSpecialistResult(task, message.getStructuredData(SpecialistAgentResult.class)))
                .doFinally(signal -> agent.close());
    }

    /**
     * 按子Agent策略准备最终提示词。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param taskType String 任务类型
     * @param originalPrompt String 用户原文
     * @param decision SpecialistAgentResult 子Agent决策
     * @param styles List<GenerationStyleSnapshot> 已解析的风格快照
     * @return Mono<String> 最终提示词
     */
    private Mono<String> preparePrompt(Long userId, String sessionId, String taskType, String originalPrompt,
                                       SpecialistAgentResult decision,
                                       List<GenerationStyleDtos.GenerationStyleSnapshot> styles) {
        if (styles.isEmpty() && "KEEP".equals(decision.promptStrategy())) {
            return Mono.just(originalPrompt);
        }
        AtomicReference<String> optimizationTaskId = new AtomicReference<>();
        return Mono.defer(() -> {
                    executionRegistry.beginTaskCreation(sessionId);
                    return promptOptimizationService.optimizeAndWait(userId, taskType, originalPrompt, styles, response -> {
                        optimizationTaskId.set(response.id());
                        return executionRegistry.registerTaskAndPersist(sessionId,
                                        new AgentExecutionRegistry.AgentTaskRegistration(response.id(), "", "", null))
                                .flatMap(canceled -> canceled ? aiTaskService.cancelTaskForUser(userId, response.id()).then() : Mono.empty());
                    });
                })
                .doFinally(signal -> {
                    if (optimizationTaskId.get() != null) {
                        executionRegistry.removeTask(sessionId, optimizationTaskId.get());
                    }
                    executionRegistry.completeTaskCreation(sessionId);
                });
    }

    /**
     * 调用现有图片或视频Profile创建生成任务并等待终态。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param task CreationTask 计划任务
     * @param decision SpecialistAgentResult 子Agent决策
     * @param finalPrompt String 最终提示词
     * @param styles List<GenerationStyleSnapshot> 已解析的风格快照
     * @param dependencyAttachments List<Attachment> 依赖任务生成的媒体
     * @return Mono<TaskExecutionResult> 任务结果
     */
    private Mono<TaskExecutionResult> executeGeneration(Long userId, String sessionId, CreationPlan plan,
                                                        AgentChatRequest request, CreationTask task,
                                                        SpecialistAgentResult decision, String finalPrompt,
                                                        List<GenerationStyleDtos.GenerationStyleSnapshot> styles,
                                                        List<AgentChatRequest.Attachment> dependencyAttachments) {
        return Mono.defer(() -> resolveSkillSnapshot(request, userId)
                .flatMap(skillSnapshot -> workflowStageAttachments(userId, sessionId, plan, task, dependencyAttachments)
                        .map(stageAttachments -> {
                            Map<String, Object> arguments = generationArguments(finalPrompt, plan, plan.creationSettings(), plan.entrySource(), styles, task, skillSnapshot);
                            List<AgentChatRequest.Attachment> attachments = new ArrayList<>(request.attachments() == null ? List.of() : request.attachments());
                            attachments.addAll(stageAttachments);
                            String promptStrategy = styles == null || styles.isEmpty() ? decision.promptStrategy() : "OPTIMIZE";
                            return new GenerationInvocation(arguments, attachments, promptStrategy);
                        }))
                .flatMap(invocation -> executeGenerationTool(userId, sessionId, plan, request, task,
                        invocation.promptStrategy(), finalPrompt, invocation.arguments(), invocation.attachments(), 0)));
    }

    /**
     * 组装工作流任务的参考图附件。
     * <p>
     * 常规工作流（首尾帧完整计划）通过 plan 内依赖取图；两阶段执行下视频阶段计划无 plan 内图片依赖，
     * 图片引用从工作流上下文已确认的 generated_images 读取，并按定义的角色顺序注入。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 当前任务
     * @param dependencyAttachments List<Attachment> plan 内依赖附件
     * @return Mono<List<Attachment>> 完整参考图附件
     */
    private Mono<List<AgentChatRequest.Attachment>> workflowStageAttachments(Long userId, String sessionId, CreationPlan plan,
                                                                               CreationTask task,
                                                                               List<AgentChatRequest.Attachment> dependencyAttachments) {
        List<AgentChatRequest.Attachment> fromDependencies = dependencyAttachments == null
                ? List.of() : dependencyAttachments;
        boolean supportsConfirmation = workflowDefinition(plan)
                .map(VideoWorkflowDefinition::supportsImageConfirmation).orElse(false);
        // 仅两阶段工作流的视频任务需要从上下文读取已确认图片；plan 内已有图片依赖时以 plan 内为准。
        if (!supportsConfirmation || !"video".equals(task.taskRole())
                || videoWorkflowContextRepository == null || !fromDependencies.isEmpty()) {
            return Mono.just(fromDependencies);
        }
        return videoWorkflowContextRepository.findLatestByUserAndSession(userId, sessionId)
                .map(context -> context == null || context.generatedImages() == null
                        ? fromDependencies
                        : mergeStageAttachments(plan, task, context.generatedImages(), fromDependencies))
                .defaultIfEmpty(fromDependencies);
    }

    /**
     * 将上下文已生成图片按工作流定义的角色顺序合并为参考图附件。
     *
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 当前任务
     * @param generatedImages Map<String, Object> 上下文中的图片结果（key 为任务角色）
     * @param existing List<Attachment> 既有附件
     * @return List<Attachment> 合并后的参考图附件
     */
    private List<AgentChatRequest.Attachment> mergeStageAttachments(CreationPlan plan, CreationTask task,
                                                                     Map<String, Object> generatedImages,
                                                                     List<AgentChatRequest.Attachment> existing) {
        List<String> orderedRoles = workflowDefinition(plan).map(definition -> definition.orderedDependencies(task))
                .orElseGet(() -> dependencies(task));
        if (orderedRoles.isEmpty()) {
            // 两阶段首尾帧工作流：视频任务无 plan 内依赖，orderedDependencies 为空。
            // 显式按首帧→尾帧角色顺序组装，避免依赖 generated_images keySet 的遍历序
            // （JSON 反序列化后顺序不稳定，可能导致视频任务参考图角色顺序错乱）。
            orderedRoles = FirstLastFrameVideoWorkflow.TYPE.equals(plan.workflowType())
                    ? List.of("first_frame", "last_frame")
                    : new ArrayList<>(generatedImages.keySet());
        }
        List<AgentChatRequest.Attachment> result = new ArrayList<>(existing);
        for (String role : orderedRoles) {
            Object value = generatedImages.get(role);
            if (!(value instanceof Map<?, ?> image)) continue;
            String url = String.valueOf(image.get("url") == null ? "" : image.get("url"));
            String storageKey = String.valueOf(image.get("storageKey") == null ? "" : image.get("storageKey"));
            if (!StringUtils.hasText(storageKey)) storageKey = String.valueOf(image.get("key") == null ? "" : image.get("key"));
            String mimeType = String.valueOf(image.get("mimeType") == null ? "" : image.get("mimeType"));
            if (StringUtils.hasText(url) || StringUtils.hasText(storageKey)) {
                result.add(new AgentChatRequest.Attachment(url, mimeType, "工作流确认图片", storageKey, role));
            }
        }
        return result;
    }

    /** 生成任务调用参数打包，供技能快照异步加载后一次性透传。 */
    private record GenerationInvocation(Map<String, Object> arguments,
                                        List<AgentChatRequest.Attachment> attachments,
                                        String promptStrategy) {
    }

    /**
     * 加载请求所选技能的快照（id/name/targetType），供生成轮次落库时展示。
     * <p>
     * 技能缺失、停用或解析失败时降级为空快照，不阻断生成。
     *
     * @param request AgentChatRequest 原始请求
     * @return Mono<Map<String, Object>> 技能快照或空Map
     */
    private Mono<Map<String, Object>> resolveSkillSnapshot(AgentChatRequest request, Long userId) {
        if (request == null || !StringUtils.hasText(request.skillId())) {
            return Mono.just(canvasSettingGraphSnapshot(request));
        }
        Long skillId;
        try {
            skillId = Long.valueOf(request.skillId());
        } catch (NumberFormatException exception) {
            return Mono.just(canvasSettingGraphSnapshot(request));
        }
        return skillService.findUsableSkill(skillId, userId)
                .map(skill -> Map.<String, Object>of(
                        "id", skill.getId(),
                        "name", skill.getName(),
                        "targetType", skill.getTargetType(),
                        "systemPrompt", skill.getSystemPrompt(),
                        "aspectRatio", skill.getAspectRatio() == null ? "16:9" : skill.getAspectRatio()))
                .onErrorResume(exception -> {
                    log.warn("加载技能快照失败: skillId={}, 原因={}", request.skillId(), exception.getMessage());
                    return Mono.just(canvasSettingGraphSnapshot(request));
                });
    }

    /** 从画布请求读取设定图技能快照，供技能停用或删除后继续复现历史节点。 */
    private Map<String, Object> canvasSettingGraphSnapshot(AgentChatRequest request) {
        if (request == null || !"canvas".equals(request.entrySource()) || request.settingGraphSkillSnapshot() == null) return Map.of();
        Map<String, Object> snapshot = request.settingGraphSkillSnapshot();
        Object id = snapshot.get("id");
        String name = String.valueOf(snapshot.getOrDefault("name", "")).trim();
        String targetType = String.valueOf(snapshot.getOrDefault("targetType", ""));
        String systemPrompt = String.valueOf(snapshot.getOrDefault("systemPrompt", "")).trim();
        if (!(id instanceof Number) || !"canvasSettingGraph".equals(targetType) || name.isEmpty() || systemPrompt.isEmpty()) return Map.of();
        String aspectRatio = String.valueOf(snapshot.getOrDefault("aspectRatio", "16:9")).trim();
        return Map.of("id", id, "name", name, "targetType", targetType, "systemPrompt", systemPrompt,
                "aspectRatio", aspectRatio.isEmpty() || "null".equalsIgnoreCase(aspectRatio) ? "16:9" : aspectRatio);
    }

    /**
     * 使用确定的参数调用现有图片或视频Profile并保存终态。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param task CreationTask 计划任务
     * @param promptStrategy String 提示词策略
     * @param actualPrompt String 实际提示词
     * @param arguments Map<String, Object> 实际生成参数
     * @param attachments List<Attachment> 全部媒体附件
     * @param recoveryAttempt int 恢复次数
     * @return Mono<TaskExecutionResult> 任务结果
     */
    private Mono<TaskExecutionResult> executeGenerationTool(Long userId, String sessionId, CreationPlan plan,
                                                            AgentChatRequest request, CreationTask task,
                                                            String promptStrategy, String actualPrompt,
                                                            Map<String, Object> arguments,
                                                            List<AgentChatRequest.Attachment> attachments,
                                                            int recoveryAttempt) {
        String toolName = toolName(task);
        String callId = buildExecutionCallId(plan, task, recoveryAttempt);
        Map<String, Object> effectiveArguments = new LinkedHashMap<>(arguments == null ? Map.of() : arguments);
        return resolveWorkflowVideoMode(plan, task, attachments)
                .flatMap(videoMode -> {
                    applyGenerationSettings(effectiveArguments, plan.creationSettings(), task, workflowDefinition(plan).orElse(null), videoMode);
                    workflowDefinition(plan).ifPresent(definition -> effectiveArguments.put("prompt",
                            definition.enrichPrompt(task, actualPrompt, videoMode)));
                    // 视频工作流的图片阶段按图片任务执行，来源标记为图片页以满足任务类型与入口校验
                    effectiveArguments.put("entrySource", workflowDefinition(plan).map(definition -> definition.usesWorkflowImageModel(task))
                            .orElse(false) ? AiTaskSources.IMAGE_PAGE : plan.entrySource());
                    emit(userId, AgentEvent.toolExecute(sessionId, callId, toolName, effectiveArguments));
                    AgentLoopProfile profile = resolveProfile(task.taskType());
                    return profile.executeTool(userId, toolName, effectiveArguments, request.message(), attachments,
                                    eventEmitter, sessionId, callId);
                })
                .flatMap(result -> {
                    if (executionRegistry.isCancelRequested(sessionId)) {
                        return canceledTask(userId, sessionId, plan.planId(), task);
                    }
                    String status = taskStatus(result);
                    Map<String, Object> data = new LinkedHashMap<>(result.data() == null ? Map.of() : result.data());
                    List<Map<String, Object>> workflowReferences = workflowImageReferences(attachments);
                    if (!workflowReferences.isEmpty()) {
                        // 首尾帧由工作流上下文注入，必须随最终视频工具结果保存，供详情弹窗回放真实引用图。
                        data.put("workflowReferences", workflowReferences);
                    }
                    emit(userId, AgentEvent.toolResult(sessionId, callId, result.ok(), result.message(), data));
                    emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), status, result.message()));
                    AiErrorDetails error = "failed".equals(status)
                            ? result.error() != null ? result.error() : toolError(data, result.message(), "task", "execution")
                            : null;
                    return planRepository.updateTask(plan.planId(), task.taskId(), status, promptStrategy, actualPrompt,
                                    result.data(), "success".equals(status) ? "" : result.message())
                            .then(eventEmitter.persistRoundActivities(userId, sessionId, callId, status))
                            .thenReturn(new TaskExecutionResult(task.taskId(), status, result.message(), data,
                                    promptStrategy, actualPrompt, effectiveArguments, error, recoveryAttempt));
                });
    }

    /** 校验设定图请求只能执行指定的既有图片节点。 */
    private void validateSettingGraphTask(AgentChatRequest request, CreationTask task) {
        if (request == null || !StringUtils.hasText(request.settingGraphNodeId())) return;
        if (task == null || !"canvas_run_generation".equals(task.toolName())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceSheetsMayOnlyGenerateAnExistingNode"));
        }
        Object nodeId = task.toolArguments() == null ? null : task.toolArguments().get("nodeId");
        if (!request.settingGraphNodeId().equals(String.valueOf(nodeId))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceSheetTargetNodeDoesNotMatch"));
        }
    }

    /**
     * 覆盖生成任务的页面硬约束，恢复Agent只能调整提示词，不能改变模型和视频计费字段。
     *
     * @param arguments Map<String, Object> 待执行工具参数
     * @param settings CreationSettings 页面提交的生成设置
     * @param task CreationTask 当前计划任务
     * @param workflowDefinition VideoWorkflowDefinition 当前工作流定义
     * @param workflowVideoMode String 已校验的视频生成模式
     * @return void 无返回值
     */
    private void applyGenerationSettings(Map<String, Object> arguments, CreationSettings settings, CreationTask task,
                                         VideoWorkflowDefinition workflowDefinition, String workflowVideoMode) {
        if (settings == null || task == null) {
            return;
        }
        if ("video".equals(task.taskType())) {
            String model = StringUtils.hasText(settings.videoModel()) ? settings.videoModel() : settings.model();
            if (StringUtils.hasText(model)) arguments.put("model", model);
            if (StringUtils.hasText(settings.size())) arguments.put("size", settings.size());
            if (StringUtils.hasText(settings.resolution())) arguments.put("resolution", settings.resolution());
            if (StringUtils.hasText(settings.quality())) arguments.put("quality", settings.quality());
            if (StringUtils.hasText(settings.seconds())) arguments.put("seconds", settings.seconds());
            if (settings.watermark() != null) arguments.put("watermark", settings.watermark());
            if (settings.generateAudio() != null) arguments.put(VideoAudioSupport.PARAMETER, settings.generateAudio());
            arguments.put("count", 1);
            arguments.put("videoGenerationMode", workflowVideoMode);
            return;
        }
        if ("image".equals(task.taskType())) {
            boolean workflowImage = workflowDefinition != null && workflowDefinition.usesWorkflowImageModel(task);
            if (workflowImage && !StringUtils.hasText(settings.imageModel())) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.imageModelIsNotConfiguredForThisWorkflow"));
            }
            String model = workflowImage ? settings.imageModel() : settings.model();
            if (StringUtils.hasText(model)) arguments.put("model", model);
            if (workflowImage) {
                if (StringUtils.hasText(settings.imageSize())) arguments.put("size", settings.imageSize());
                else if (StringUtils.hasText(settings.size())) arguments.put("size", settings.size());
                if (StringUtils.hasText(settings.imageResolution())) arguments.put("resolution", settings.imageResolution());
                else if (StringUtils.hasText(settings.resolution())) arguments.put("resolution", settings.resolution());
                if (StringUtils.hasText(settings.imageQuality())) arguments.put("quality", settings.imageQuality());
                else if (StringUtils.hasText(settings.quality())) arguments.put("quality", settings.quality());
                arguments.put("count", 1);
            } else {
                if (StringUtils.hasText(settings.size())) arguments.put("size", settings.size());
                if (StringUtils.hasText(settings.resolution())) arguments.put("resolution", settings.resolution());
                if (StringUtils.hasText(settings.quality())) arguments.put("quality", settings.quality());
                if (settings.count() != null) arguments.put("count", settings.count());
            }
            if (settings.midjourney() != null && !settings.midjourney().isEmpty()) {
                arguments.put("midjourney", settings.midjourney());
            }
        }
    }

    /**
     * 结合当前视频模型能力确定工作流的视频模式。
     *
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 当前任务
     * @param attachments List 当前实际素材
     * @return Mono<String> 实际视频模式
     */
    private Mono<String> resolveWorkflowVideoMode(CreationPlan plan, CreationTask task, List<AgentChatRequest.Attachment> attachments) {
        CreationSettings settings = plan.creationSettings();
        String configuredMode = VideoGenerationMode.defaultIfBlank(settings == null ? null : settings.videoGenerationMode());
        VideoWorkflowDefinition definition = workflowDefinition(plan).orElse(null);
        if (definition == null || task == null || !"video".equals(task.taskType())) return Mono.just(configuredMode);
        if (settings == null) return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoWorkflowHasNoGenerationSettings")));
        String selectedModel = StringUtils.hasText(settings.videoModel()) ? settings.videoModel() : settings.model();
        if (!StringUtils.hasText(selectedModel)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoModelIsNotConfiguredForThisWorkflow")));
        }
        return channelModelConfigService.getPlatformModelConfigs().map(configs -> configs.stream()
                .filter(config -> selectedModel.equals(config.channelId() + "::" + config.modelName()) || selectedModel.equals(config.modelName()))
                .findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoModelCapabilitiesNotFound")))
        ).map(modelConfig -> {
            Set<String> capabilities = modelConfig.capabilities() == null ? Set.of() : Set.copyOf(modelConfig.capabilities());
            List<String> modes = definition.videoGenerationModes(task, configuredMode, capabilities);
            String resolution = settings.resolution() == null ? "" : settings.resolution().trim().toLowerCase();
            boolean hasVideoReference = attachments != null
                    && attachments.stream().anyMatch(item -> item.type() != null && item.type().startsWith("video/"));
            List<String> pricedModes = modes.stream()
                    .filter(mode -> modelConfig.videoBillingConfiguration() != null
                            && modelConfig.videoBillingConfiguration().hasPrice(mode, resolution, hasVideoReference))
                    .toList();
            if (pricedModes.isEmpty()) throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.noPriceForResolutionInThisWorkflowMode", resolution));
            if (!Boolean.TRUE.equals(modelConfig.isCustomModel())) return pricedModes.getFirst();
            List<AgentChatRequest.Attachment> references = attachments == null ? List.of() : attachments;
            int images = (int) references.stream().filter(item -> item.type() != null && item.type().startsWith("image/")).count();
            int videos = (int) references.stream().filter(item -> item.type() != null && item.type().startsWith("video/")).count();
            int audios = (int) references.stream().filter(item -> item.type() != null && item.type().startsWith("audio/")).count();
            int seconds;
            try {
                seconds = Integer.parseInt(settings.seconds());
            } catch (NumberFormatException exception) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoDurationMustBeAPositiveInteger"));
            }
            BusinessException firstError = null;
            for (String mode : pricedModes) {
                try {
                    VideoGenerationConstraintSupport.validateInput(mode, modelConfig.customModelConfig() == null ? null : modelConfig.customModelConfig().get(mode),
                            modelConfig.capabilities(), settings.size(), seconds, images, videos, audios);
                    return mode;
                } catch (BusinessException exception) {
                    if (firstError == null) firstError = exception;
                }
            }
            if (firstError != null) throw firstError;
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoModelLacksRequiredWorkflowCapabilities"));
        });
    }

    /**
     * 执行Java注册的画布前端工具并保存结构化结果。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 计划任务
     * @param promptStrategy String 提示词策略
     * @param finalPrompt String 最终提示词
     * @param rawArguments Map<String, Object> 主Agent提供且已通过Schema校验的参数
     * @param recoveryAttempt int 恢复次数
     * @return Mono<TaskExecutionResult> 画布工具结果
     */
    private Mono<TaskExecutionResult> executeCanvasTool(Long userId, String sessionId, CreationPlan plan,
                                                         CreationTask task,
                                                         String promptStrategy, String finalPrompt,
                                                         Map<String, Object> rawArguments,
                                                         Map<String, Object> skillSnapshot,
                                                         int recoveryAttempt) {
        Map<String, Object> arguments = new LinkedHashMap<>(rawArguments == null ? Map.of() : rawArguments);
        if (!"canvas".equals(task.taskType())) {
            arguments.put("prompt", finalPrompt);
        }
        // 设定图快捷请求已跳过主Agent规划，显式传递技能流程给前端生成器；
        // 任务原始提示词仍保留用户原文，避免触发来源校验。
        if ("canvas_run_generation".equals(task.toolName()) && skillSnapshot != null
                && "canvasSettingGraph".equals(String.valueOf(skillSnapshot.get("targetType")))) {
            String systemPrompt = stringValue(skillSnapshot.get("systemPrompt"));
            if (StringUtils.hasText(systemPrompt)) arguments.put("settingGraphPrompt", systemPrompt);
        }
        applyCanvasVideoSettings(arguments, plan.creationSettings(), task);
        if (skillSnapshot != null && !skillSnapshot.isEmpty()) arguments.put("internal_skill_snapshot", skillSnapshot);
        String toolCallId = buildExecutionCallId(plan, task, recoveryAttempt);
        return resolveCanvasStyleSnapshots(plan.creationSettings(), task)
                .map(styles -> {
                    if (!styles.isEmpty()) arguments.put("generationStyleSnapshots", styles);
                    return arguments;
                })
                .flatMap(preparedArguments -> frontendToolExecutor.executeFrontendTool(userId, sessionId, toolCallId, task.toolName(), preparedArguments))
                .flatMap(result -> {
                    if (executionRegistry.isCancelRequested(sessionId)) {
                        return canceledTask(userId, sessionId, plan.planId(), task);
                    }
                    emit(userId, AgentEvent.toolResult(sessionId, toolCallId, result.ok(), result.message(), result.data()));
                    String status = taskStatus(result);
                    emit(userId, AgentEvent.planTaskStatus(sessionId, plan.planId(), task.taskId(), status, result.message()));
                    Map<String, Object> data = result.data() == null ? Map.of() : result.data();
                    Map<String, Object> actualArguments = actualToolArguments(arguments, data);
                    String submittedPrompt = StringUtils.hasText(stringValue(actualArguments.get("prompt")))
                            ? stringValue(actualArguments.get("prompt")) : finalPrompt;
                    AiErrorDetails error = "failed".equals(status)
                            ? result.error() != null ? result.error() : toolError(data, result.message(), "canvas", "frontend_tool")
                            : null;
                    return planRepository.updateTask(plan.planId(), task.taskId(), status, promptStrategy, submittedPrompt,
                                    result.data(), "success".equals(status) ? "" : result.message())
                            .thenReturn(new TaskExecutionResult(task.taskId(), status, result.message(), data,
                                    promptStrategy, submittedPrompt, actualArguments, error, recoveryAttempt));
                });
    }

    /**
     * 构造跨创作计划唯一的工具调用标识，避免不同对话轮次复用同一个任务编号。
     *
     * @param plan CreationPlan 当前创作计划
     * @param task CreationTask 当前计划任务
     * @param recoveryAttempt int 当前任务恢复次数
     * @return String 跨计划唯一的工具调用标识
     */
    private String buildExecutionCallId(CreationPlan plan, CreationTask task, int recoveryAttempt) {
        String callId = plan.planId() + ":" + task.taskId();
        return recoveryAttempt == 0 ? callId : callId + ":recovery:" + recoveryAttempt;
    }

    /**
     * 将页面选择的视频设置覆盖到画布视频工具参数，防止主Agent擅自修改计费相关字段。
     *
     * @param arguments Map<String, Object> 待执行的画布工具参数
     * @param settings CreationSettings 页面提交的视频硬约束
     * @param task CreationTask 当前画布任务
     */
    private void applyCanvasVideoSettings(Map<String, Object> arguments, CreationSettings settings, CreationTask task) {
        if (settings == null || task == null || !"video".equals(canvasGenerationType(task))) {
            return;
        }
        if (StringUtils.hasText(settings.videoModel())) arguments.put("model", settings.videoModel());
        if (!hasTextArgument(arguments, "size") && StringUtils.hasText(settings.size())) {
            arguments.put("size", settings.size());
        }
        if (!hasTextArgument(arguments, "seconds") && StringUtils.hasText(settings.seconds())) {
            arguments.put("seconds", settings.seconds());
        }
        if (StringUtils.hasText(settings.resolution())) arguments.put("vquality", settings.resolution());
        arguments.put("videoGenerationMode", VideoGenerationMode.defaultIfBlank(settings.videoGenerationMode()));
    }

    /** 判断工具参数中指定字符串字段是否已有非空值。 */
    private static boolean hasTextArgument(Map<String, Object> arguments, String key) {
        if (arguments == null) return false;
        Object value = arguments.get(key);
        return value != null && StringUtils.hasText(String.valueOf(value));
    }

    /**
     * 按画布工具实际生成类型解析风格，避免画布任务类型canvas丢失图片/视频分组。
     *
     * @param settings CreationSettings 页面风格设置
     * @param task CreationTask 画布任务
     * @return Mono<List<GenerationStyleSnapshot>> 当前任务对应的风格快照
     */
    private Mono<List<GenerationStyleDtos.GenerationStyleSnapshot>> resolveCanvasStyleSnapshots(CreationSettings settings, CreationTask task) {
        String generationType = canvasGenerationType(task);
        if (settings == null) return Mono.just(List.of());
        if (generationType != null) return resolveCanvasStyleGroup(settings, generationType);
        if (!"canvas_run_generation".equals(task == null ? null : task.toolName())
                || settings.generationStyleIdsByType() == null) return Mono.just(List.of());
        return Mono.zip(resolveCanvasStyleGroup(settings, "image"), resolveCanvasStyleGroup(settings, "video"))
                .map(tuple -> {
                    List<GenerationStyleDtos.GenerationStyleSnapshot> styles = new ArrayList<>();
                    styles.addAll(tuple.getT1());
                    styles.addAll(tuple.getT2());
                    return List.copyOf(styles);
                });
    }

    /**
     * 解析某一生成类型的风格ID或历史快照。
     *
     * @param settings CreationSettings 页面风格设置
     * @param generationType String 图片或视频
     * @return Mono<List<GenerationStyleSnapshot>> 风格快照
     */
    private Mono<List<GenerationStyleDtos.GenerationStyleSnapshot>> resolveCanvasStyleGroup(CreationSettings settings, String generationType) {
        List<Long> ids = settings.generationStyleIdsByType() == null
                ? settings.generationStyleIds() : settings.generationStyleIdsByType().getOrDefault(generationType, List.of());
        List<GenerationStyleDtos.GenerationStyleSnapshot> snapshots = settings.generationStyleSnapshots() == null
                ? List.of() : settings.generationStyleSnapshots().stream()
                .filter(snapshot -> snapshot != null && generationType.equals(snapshot.generationType()))
                .toList();
        return promptOptimizationService.resolveStyles(generationType, ids, snapshots);
    }

    /**
     * 读取画布生成工具对应的图片或视频类型。
     *
     * @param task CreationTask 画布任务
     * @return String 图片、视频或null
     */
    private String canvasGenerationType(CreationTask task) {
        if (task == null) return null;
        if ("image".equals(task.taskType()) || "video".equals(task.taskType())) return task.taskType();
        if ("canvas_generate_image".equals(task.toolName())) return "image";
        if ("canvas_generate_video".equals(task.toolName())) return "video";
        if (task.toolArguments() == null) return null;
        Object mode = task.toolArguments().get("mode");
        return "image".equals(mode) || "video".equals(mode) ? String.valueOf(mode) : null;
    }

    /**
     * 合并服务端工具参数与前端真实执行参数。
     *
     * @param arguments Map<String, Object> 服务端工具参数
     * @param data Map<String, Object> 前端终态数据
     * @return Map<String, Object> 实际执行参数
     */
    private Map<String, Object> actualToolArguments(Map<String, Object> arguments, Map<String, Object> data) {
        Map<String, Object> actualArguments = new LinkedHashMap<>(arguments == null ? Map.of() : arguments);
        Object actualValue = data == null ? null : data.get("actualToolArguments");
        if (actualValue instanceof Map<?, ?> values) {
            values.forEach((name, value) -> {
                if (name != null && value != null) actualArguments.put(String.valueOf(name), value);
            });
        }
        return actualArguments;
    }

    /**
     * 从工具结果读取结构化错误，缺失时生成不可自动重试的明确未知错误。
     *
     * @param data Map<String, Object> 工具结果数据
     * @param message String 工具错误说明
     * @param source String 错误来源
     * @param stage String 错误阶段
     * @return AiErrorDetails 结构化错误详情
     */
    private AiErrorDetails toolError(Map<String, Object> data, String message, String source, String stage) {
        AiErrorDetails error = AiErrorSupport.fromData(data == null ? null : data.get("error"));
        if (error != null) return error;
        List<RecoveryNodeFailure> failures = nodeFailures(data);
        if (!failures.isEmpty()) {
            AiErrorDetails first = failures.getFirst().error();
            boolean consistent = failures.stream().map(RecoveryNodeFailure::error).allMatch(candidate ->
                    Objects.equals(first.category(), candidate.category())
                            && Objects.equals(first.stage(), candidate.stage())
                            && Objects.equals(first.parameter(), candidate.parameter())
                            && Objects.equals(first.requestAccepted(), candidate.requestAccepted())
                            && Objects.equals(first.safeToRetry(), candidate.safeToRetry())
                            && canRetryUnchanged(first) == canRetryUnchanged(candidate));
            if (consistent) return first;
            return new AiErrorDetails(source, "unknown", stage, null, null, null, null,
                    "批量节点返回不同错误，无法安全自动调整", true, false);
        }
        return new AiErrorDetails(source, "unknown", stage, null, null, null, null,
                StringUtils.hasText(message) ? message : "工具执行失败", true, false);
    }

    /**
     * 将生成工具结果映射为计划任务状态，显式保留取消终态。
     *
     * @param result AgentToolResult.ToolResult 工具结果
     * @return String success、failed或canceled
     */
    private String taskStatus(com.novanovastudio.agent.dto.AgentToolResult.ToolResult result) {
        boolean canceled = result.data() != null && Boolean.TRUE.equals(result.data().get("canceled"));
        return canceled ? "canceled" : result.ok() ? "success" : "failed";
    }

    /**
     * 将子任务异常转为结构化失败，避免取消其他无依赖分支。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param task CreationTask 计划任务
     * @param exception Throwable 异常
     * @return Mono<TaskExecutionResult> 失败结果
     */
    private Mono<TaskExecutionResult> failedTask(Long userId, String sessionId, String planId,
                                                 CreationTask task, Throwable exception) {
        AiErrorDetails error = AiErrorSupport.fromThrowable(exception, "agent", "agent");
        String message = error.message();
        Map<String, Object> data = AiErrorSupport.errorData(error);
        log.error("Agent计划子任务执行失败: planId={}, taskId={}", planId, task.taskId(), exception);
        SystemMessage systemMessage = SystemMessage.fromThrowable(exception);
        emit(userId, AgentEvent.planTaskStatus(sessionId, planId, task.taskId(), "failed", message).withSystemMessage(systemMessage));
        return planRepository.updateTask(planId, task.taskId(), "failed", "", task.prompt(), data, message)
                .thenReturn(new TaskExecutionResult(task.taskId(), "failed", message, data,
                        "", task.prompt(), task.toolArguments() == null ? Map.of() : new LinkedHashMap<>(task.toolArguments()),
                        error, 0).withSystemMessage(systemMessage));
    }

    /**
     * 跳过依赖失败的任务。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param task CreationTask 计划任务
     * @param message SystemMessage 跳过原因
     * @return Mono<TaskExecutionResult> 跳过结果
     */
    private Mono<TaskExecutionResult> skipTask(Long userId, String sessionId, String planId, CreationTask task, SystemMessage message) {
        emit(userId, AgentEvent.planTaskStatus(sessionId, planId, task.taskId(), "skipped", message.diagnostic()).withSystemMessage(message));
        return planRepository.updateTask(planId, task.taskId(), "skipped", "", "", null, message.diagnostic())
                .thenReturn(new TaskExecutionResult(task.taskId(), "skipped", message.diagnostic(), Map.of()).withSystemMessage(message));
    }

    /**
     * 标记尚未开始的任务已取消。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param task CreationTask 计划任务
     * @return Mono<TaskExecutionResult> 取消结果
     */
    private Mono<TaskExecutionResult> canceledTask(Long userId, String sessionId, String planId, CreationTask task) {
        emit(userId, AgentEvent.planTaskStatus(sessionId, planId, task.taskId(), "canceled", "已停止生成").withSystemMessage(SystemMessage.of("system.taskCanceled")));
        return planRepository.updateTask(planId, task.taskId(), "canceled", "", "", null, "已停止生成")
                .thenReturn(new TaskExecutionResult(task.taskId(), "canceled", "已停止生成", Map.of())
                        .withSystemMessage(SystemMessage.of("system.taskCanceled")));
    }

    /**
     * 校验固定子Agent结构化输出。
     *
     * @param task CreationTask 计划任务
     * @param result SpecialistAgentResult 子Agent结果
     * @return SpecialistAgentResult 合法结果
     */
    private SpecialistAgentResult validateSpecialistResult(CreationTask task, SpecialistAgentResult result) {
        if (result == null || !task.taskId().equals(result.taskId())
                || !("KEEP".equals(result.promptStrategy()) || "OPTIMIZE".equals(result.promptStrategy()))) {
            throw new IllegalStateException("子Agent返回格式无效");
        }
        return result;
    }

    /**
     * 构造受页面硬约束控制的生成工具参数。
     *
     * @param finalPrompt String 最终提示词
     * @param settings CreationSettings 页面设置
     * @param entrySource String 入口来源
     * @param styles List<GenerationStyleSnapshot> 已解析的风格快照
     * @return Map<String, Object> 工具参数
     */
    private Map<String, Object> generationArguments(String finalPrompt, CreationPlan plan, CreationSettings settings, String entrySource,
                                                    List<GenerationStyleDtos.GenerationStyleSnapshot> styles, CreationTask task,
                                                    Map<String, Object> skillSnapshot) {
        if (settings == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.pageGenerationSettingsAreMissing"));
        }
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("prompt", finalPrompt);
        VideoWorkflowDefinition definition = workflowDefinition(plan).orElse(null);
        boolean workflowImage = definition != null && definition.usesWorkflowImageModel(task);
        if (workflowImage && !StringUtils.hasText(settings.imageModel())) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.imageModelIsNotConfiguredForThisWorkflow"));
        }
        String model = workflowImage ? settings.imageModel()
                : "video".equals(task == null ? null : task.taskType()) && StringUtils.hasText(settings.videoModel())
                ? settings.videoModel() : settings.model();
        arguments.put("model", model);
        arguments.put("size", settings.size());
        arguments.put("resolution", settings.resolution());
        arguments.put("quality", settings.quality());
        arguments.put("entrySource", entrySource);
        if (settings.count() != null) arguments.put("count", settings.count());
        if (settings.seconds() != null) arguments.put("seconds", settings.seconds());
        if (settings.watermark() != null) arguments.put("watermark", settings.watermark());
        String configuredVideoMode = VideoGenerationMode.defaultIfBlank(settings.videoGenerationMode());
        arguments.put("videoGenerationMode", definition == null ? configuredVideoMode : definition.videoGenerationMode(task, configuredVideoMode));
        if (styles != null && !styles.isEmpty()) arguments.put("generationStyleSnapshots", styles);
        if (skillSnapshot != null && !skillSnapshot.isEmpty()) arguments.put("internal_skill_snapshot", skillSnapshot);
        if (!"video".equals(task == null ? null : task.taskType()) && settings.midjourney() != null && !settings.midjourney().isEmpty()) {
            arguments.put("midjourney", settings.midjourney());
        }
        return arguments;
    }

    /**
     * 按任务类型和动作选择Java固定允许的生成工具。
     *
     * @param task CreationTask 计划任务
     * @return String 工具名称
     */
    private String toolName(CreationTask task) {
        return ("edit".equals(task.action()) ? "edit_" : "generate_") + task.taskType();
    }

    /**
     * 解析现有图片或视频Profile。
     *
     * @param taskType String 任务类型
     * @return AgentLoopProfile 对应Profile
     */
    private AgentLoopProfile resolveProfile(String taskType) {
        String profileName = "image".equals(taskType) ? "generation" : "video";
        return profiles.stream().filter(profile -> profileName.equals(profile.name())).findFirst()
                .orElseThrow(() -> new IllegalStateException("未注册固定生成子Agent执行Profile: " + taskType));
    }

    /**
     * 判断任务的全部依赖是否成功。
     *
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 计划任务
     * @param completed Map<String, TaskExecutionResult> 已完成任务
     * @return boolean 是否可以执行
     */
    private boolean dependenciesSucceeded(CreationPlan plan, CreationTask task, Map<String, TaskExecutionResult> completed) {
        boolean requireMediaOutput = StringUtils.hasText(plan.workflowType());
        return dependencies(task).stream().allMatch(dependency -> {
            TaskExecutionResult result = completed.get(dependency);
            return result != null && "success".equals(result.status())
                    && (!requireMediaOutput || hasValidMediaOutput(result));
        });
    }

    /**
     * 判断任务是否产生可供下游使用的媒体输出。
     *
     * @param result TaskExecutionResult 已完成任务结果
     * @return boolean 是否包含有效媒体
     */
    private boolean hasValidMediaOutput(TaskExecutionResult result) {
        return result != null && "success".equals(result.status())
                && mediaItems(result.data()).stream().anyMatch(CreationPlanExecutor::hasMediaReference);
    }

    /**
     * 构造下游任务跳过原因。
     *
     * @param plan CreationPlan 创作计划
     * @param task CreationTask 当前任务
     * @param completed Map<String, TaskExecutionResult> 前置任务结果
     * @return SystemMessage 语言中立跳过原因
     */
    private SystemMessage dependencySkipReason(CreationPlan plan, CreationTask task, Map<String, TaskExecutionResult> completed) {
        if (!StringUtils.hasText(plan.workflowType())) return SystemMessage.of("system.dependencyTaskUnavailable");
        boolean invalidOutput = dependencies(task).stream().anyMatch(dependency -> {
            TaskExecutionResult result = completed.get(dependency);
            return result != null && "success".equals(result.status()) && !hasValidMediaOutput(result);
        });
        return SystemMessage.of(invalidOutput ? "system.dependencyMediaMissing" : "system.dependencyTaskUnavailable");
    }

    /**
     * 获取非空依赖列表。
     *
     * @param task CreationTask 计划任务
     * @return List<String> 依赖列表
     */
    private List<String> dependencies(CreationTask task) {
        return task.dependsOn() == null ? List.of() : task.dependsOn();
    }

    /**
     * 将成功依赖任务的媒体结果转换为下游任务参考素材。
     *
     * @param task CreationTask 当前任务
     * @param completed Map<String, TaskExecutionResult> 已完成任务
     * @return List<Attachment> 依赖媒体附件
     */
    private List<AgentChatRequest.Attachment> dependencyAttachments(CreationPlan plan, CreationTask task,
                                                                    Map<String, TaskExecutionResult> completed) {
        List<AgentChatRequest.Attachment> attachments = new ArrayList<>();
        List<String> orderedDependencies = workflowDefinition(plan).map(definition -> definition.orderedDependencies(task))
                .orElseGet(() -> dependencies(task));
        for (String dependency : orderedDependencies) {
            TaskExecutionResult result = completed.get(dependency);
            String role = plan.tasks().stream().filter(candidate -> dependency.equals(candidate.taskId()))
                    .map(CreationTask::taskRole).filter(StringUtils::hasText).findFirst().orElse(null);
            for (JSONObject item : mediaItems(result == null ? null : result.data())) {
                String url = item.getString("url");
                String storageKey = item.getString("storageKey");
                if (storageKey == null || storageKey.isBlank()) storageKey = item.getString("key");
                String mimeType = item.getString("mimeType");
                if (StringUtils.hasText(url) || StringUtils.hasText(storageKey)) {
                    attachments.add(new AgentChatRequest.Attachment(url, mimeType == null ? "" : mimeType, "依赖任务结果", storageKey, role));
                }
            }
        }
        return attachments;
    }

    /**
     * 获取当前计划绑定的工作流定义。
     *
     * @param plan CreationPlan 创作计划
     * @return java.util.Optional<VideoWorkflowDefinition> 工作流定义
     */
    private java.util.Optional<VideoWorkflowDefinition> workflowDefinition(CreationPlan plan) {
        if (plan == null || !StringUtils.hasText(plan.workflowType()) || videoWorkflowRegistry == null) {
            return java.util.Optional.empty();
        }
        return java.util.Optional.of(videoWorkflowRegistry.require(plan.workflowType()));
    }

    /**
     * 汇总全部任务结果。
     *
     * @param plan CreationPlan 创作计划
     * @param results List<TaskExecutionResult> 子任务结果
     * @return PlanExecutionSummary 计划汇总
     */
    private PlanExecutionSummary summarize(CreationPlan plan, List<TaskExecutionResult> results) {
        long successCount = results.stream().filter(result -> "success".equals(result.status())).count();
        long canceledCount = results.stream().filter(result -> "canceled".equals(result.status())).count();
        String status = canceledCount == results.size() ? "canceled"
                : successCount == results.size() ? "success"
                : successCount > 0 ? "partial_failed" : "failed";
        SystemMessage failureDetails = results.stream()
                .filter(result -> !"success".equals(result.status()) && StringUtils.hasText(result.message()))
                .collect(java.util.stream.Collectors.toMap(TaskExecutionResult::message,
                        result -> result.systemMessage() == null ? SystemMessage.of("system.externalFailure", result.message()) : result.systemMessage(),
                        (first, duplicate) -> first, LinkedHashMap::new)).values().stream().limit(3)
                .reduce((left, right) -> SystemMessage.of("system.messagePair", left, right)).orElse(null);
        SystemMessage message = SystemMessage.of(CreationEntrySource.CANVAS.equals(plan.entrySource())
                ? "system.canvasPlanSummary" : "system.generationPlanSummary", successCount,
                results.size() - successCount, failureDetails == null ? "" : failureDetails);
        return new PlanExecutionSummary(plan.planId(), status, message.diagnostic(), results, message);
    }

    /**
     * 保存视频工作流统一轮次快照，供页面刷新、阶段展示和任务取消恢复使用。
     *
     * @param userId Long 用户ID
     * @param sessionId String 会话ID
     * @param plan CreationPlan 创作计划
     * @param request AgentChatRequest 原始请求
     * @param workflowStatus String 工作流状态
     * @param error String 工作流错误信息
     * @param results List<TaskExecutionResult> 已完成子任务结果
     * @return Mono<Void> 保存完成信号
     */
    private Mono<Void> saveWorkflowRound(Long userId, String sessionId, CreationPlan plan, AgentChatRequest request,
                                         String workflowStatus, String error, List<TaskExecutionResult> results) {
        if (!StringUtils.hasText(plan.workflowType()) || projectAssetService == null) {
            return Mono.empty();
        }
        Map<String, TaskExecutionResult> resultByTaskId = new LinkedHashMap<>();
        (results == null ? List.<TaskExecutionResult>of() : results).stream()
                .filter(Objects::nonNull)
                .forEach(result -> resultByTaskId.put(result.taskId(), result));
        String workflowPrompt = workflowRoundPrompt(plan, request, resultByTaskId);
        JSONObject round = new JSONObject();
        round.put("id", plan.planId());
        round.put("prompt", workflowPrompt);
        round.put("generationPrompt", workflowPrompt);
        round.put("config", JSON.toJSON(plan.creationSettings()));
        round.put("workflowType", plan.workflowType());
        round.put("workflowStatus", workflowStatus);
        round.put("references", workflowResultReferences(plan, resultByTaskId));
        round.put("videoReferences", workflowVideoReferences(request == null ? List.of() : request.attachments()));
        round.put("audioReferences", workflowAudioReferences(request == null ? List.of() : request.attachments()));
        round.put("createdAt", System.currentTimeMillis());
        if (StringUtils.hasText(error)) {
            round.put("error", error);
        }

        List<JSONObject> stages = new ArrayList<>();
        List<JSONObject> taskSnapshots = new ArrayList<>();
        List<JSONObject> outputs = new ArrayList<>();
        List<JSONObject> legacyResults = new ArrayList<>();
        for (CreationTask task : plan.tasks()) {
            TaskExecutionResult result = resultByTaskId.get(task.taskId());
            JSONObject stage = new JSONObject();
            stage.put("role", task.taskRole());
            stage.put("displayName", workflowDefinition(plan).map(definition -> definition.displayName(task)).orElse(task.taskId()));
            stage.put("planTaskId", task.taskId());
            stage.put("status", result == null ? "pending" : result.status());
            stage.put("progress", result == null ? 0 : stageProgress(result.status()));
            boolean hasDownstream = plan.tasks().stream()
                    .anyMatch(candidate -> candidate.dependsOn() != null && candidate.dependsOn().contains(task.taskId()));
            stage.put("blocking", hasDownstream);
            if (result != null) {
                String taskId = taskIdentifier(result);
                if (StringUtils.hasText(taskId)) stage.put("taskId", taskId);
                if (StringUtils.hasText(result.message()) && !"success".equals(result.status())) stage.put("error", result.message());
                if ("success".equals(result.status()) && result.data() != null) {
                    Object chargedCredits = result.data().get("chargedCredits");
                    if (chargedCredits != null && StringUtils.hasText(String.valueOf(chargedCredits))) {
                        stage.put("chargedCredits", String.valueOf(chargedCredits));
                    }
                    if (Boolean.TRUE.equals(result.data().get("imagePassCovered"))) {
                        stage.put("imagePassCovered", true);
                    }
                }
                List<JSONObject> stageOutputs = mediaOutputs(task, result);
                stage.put("outputs", stageOutputs);
                outputs.addAll(stageOutputs);
            } else {
                stage.put("outputs", List.of());
            }
            JSONObject taskSnapshot = new JSONObject();
            taskSnapshot.put("planTaskId", task.taskId());
            taskSnapshot.put("role", task.taskRole());
            if (result != null && StringUtils.hasText(taskIdentifier(result))) {
                taskSnapshot.put("taskId", taskIdentifier(result));
            }
            taskSnapshot.put("status", result == null ? "pending" : result.status());
            taskSnapshot.put("progress", result == null ? 0 : stageProgress(result.status()));
            taskSnapshots.add(taskSnapshot);
            stages.add(stage);

            // 该数组仅用于持久化层清理子任务临时轮次，页面展示只读取 stages。
            JSONObject legacyResult = new JSONObject();
            legacyResult.put("id", task.taskId());
            legacyResults.add(legacyResult);
        }
        round.put("stages", stages);
        round.put("tasks", taskSnapshots);
        round.put("outputs", outputs);
        round.put("results", legacyResults);
        String title = request.message().length() > 30 ? request.message().substring(0, 30) : request.message();
        return projectAssetService.saveOrUpdateGenerationRound(userId, sessionId, "video", title, round);
    }

    /**
     * 从视频阶段的工具结果提取实际使用的工作流图片引用。
     *
     * @param plan CreationPlan 创作计划
     * @param resultByTaskId Map<String, TaskExecutionResult> 已完成任务结果
     * @return List<JSONObject> 首帧、尾帧引用列表
     */
    private List<JSONObject> workflowResultReferences(CreationPlan plan,
                                                       Map<String, TaskExecutionResult> resultByTaskId) {
        if (plan == null || resultByTaskId == null) {
            return List.of();
        }
        List<JSONObject> references = new ArrayList<>();
        for (CreationTask task : plan.tasks()) {
            if (!"video".equals(task.taskRole())) {
                continue;
            }
            TaskExecutionResult result = resultByTaskId.get(task.taskId());
            Object values = result == null || result.data() == null ? null : result.data().get("workflowReferences");
            if (!(values instanceof Collection<?> collection)) {
                continue;
            }
            collection.stream().map(CreationPlanExecutor::toMediaItem)
                    .filter(Objects::nonNull)
                    .forEach(references::add);
        }
        return List.copyOf(references);
    }

    /**
     * 将实际提交给视频模型的首尾帧附件转换为可持久化的图片引用。
     *
     * @param attachments List<Attachment> 当前视频任务的全部附件
     * @return List<Map<String, Object>> 带角色的首帧、尾帧引用
     */
    private List<Map<String, Object>> workflowImageReferences(List<AgentChatRequest.Attachment> attachments) {
        if (attachments == null || attachments.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> references = new ArrayList<>();
        for (AgentChatRequest.Attachment attachment : attachments) {
            if (attachment == null || !"first_frame".equals(attachment.role()) && !"last_frame".equals(attachment.role())) {
                continue;
            }
            Map<String, Object> reference = new LinkedHashMap<>();
            reference.put("id", StringUtils.hasText(attachment.storageKey()) ? attachment.storageKey() : attachment.url());
            reference.put("name", "first_frame".equals(attachment.role()) ? "首帧" : "尾帧");
            reference.put("mimeType", attachment.type());
            reference.put("storageKey", attachment.storageKey());
            reference.put("url", attachment.url());
            reference.put("role", attachment.role());
            references.add(reference);
        }
        return List.copyOf(references);
    }

    /**
     * 将工作流请求中的视频附件转换为可恢复的生成记录引用。
     *
     * @param attachments List<Attachment> 当前工作流的全部附件
     * @return List<Map<String, Object>> 视频引用列表
     */
    private List<Map<String, Object>> workflowVideoReferences(List<AgentChatRequest.Attachment> attachments) {
        if (attachments == null || attachments.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> references = new ArrayList<>();
        for (AgentChatRequest.Attachment attachment : attachments) {
            if (attachment == null || !StringUtils.hasText(attachment.type())
                    || !attachment.type().toLowerCase(Locale.ROOT).startsWith("video/")
                    || !StringUtils.hasText(attachment.storageKey())) {
                continue;
            }
            Map<String, Object> reference = new LinkedHashMap<>();
            reference.put("id", attachment.storageKey());
            reference.put("name", StringUtils.hasText(attachment.name()) ? attachment.name() : "参考视频");
            reference.put("mimeType", attachment.type());
            reference.put("storageKey", attachment.storageKey());
            reference.put("url", "");
            references.add(reference);
        }
        return List.copyOf(references);
    }

    /**
     * 将工作流请求中的音频附件转换为可恢复的生成记录引用。
     *
     * @param attachments List<Attachment> 当前工作流的全部附件
     * @return List<Map<String, Object>> 音频引用列表
     */
    private List<Map<String, Object>> workflowAudioReferences(List<AgentChatRequest.Attachment> attachments) {
        if (attachments == null || attachments.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> references = new ArrayList<>();
        for (AgentChatRequest.Attachment attachment : attachments) {
            if (attachment == null || !AudioInputSupport.isAudioMimeType(attachment.type())
                    || !StringUtils.hasText(attachment.storageKey())) {
                continue;
            }
            Map<String, Object> reference = new LinkedHashMap<>();
            reference.put("id", StringUtils.hasText(attachment.storageKey()) ? attachment.storageKey() : attachment.url());
            reference.put("name", StringUtils.hasText(attachment.name()) ? attachment.name() : "参考音频");
            reference.put("mimeType", attachment.type());
            reference.put("storageKey", attachment.storageKey());
            // 恢复时始终按存储键重新解析地址，不持久化或信任客户端远程地址。
            reference.put("url", "");
            references.add(reference);
        }
        return List.copyOf(references);
    }

    /**
     * 获取工作流轮次应展示的提示词。
     * <p>
     * 视频阶段确认请求的消息只是按钮文案，不能作为最终视频提示词；执行结果中的实际提示词
     * 才是工作流起草并提交给视频模型的 {@code videoPrompt}。
     *
     * @param plan CreationPlan 当前工作流计划
     * @param request AgentChatRequest 当前请求
     * @param results Map<String, TaskExecutionResult> 已完成任务结果
     * @return String 工作流轮次展示提示词
     */
    private String workflowRoundPrompt(CreationPlan plan, AgentChatRequest request,
                                       Map<String, TaskExecutionResult> results) {
        if (plan != null && plan.tasks() != null && results != null) {
            for (CreationTask task : plan.tasks()) {
                if (!"video".equals(task.taskRole())) {
                    continue;
                }
                TaskExecutionResult result = results.get(task.taskId());
                if (result != null && StringUtils.hasText(result.actualPrompt())) {
                    return result.actualPrompt();
                }
            }
        }
        return request == null || request.message() == null ? "" : request.message();
    }

    /**
     * 将子任务结果中的实际AI任务标识转换为文本。
     *
     * @param result TaskExecutionResult 子任务结果
     * @return String 实际AI任务标识
     */
    private String taskIdentifier(TaskExecutionResult result) {
        Object value = result == null || result.data() == null ? null : result.data().get("taskId");
        return value == null ? "" : String.valueOf(value).trim();
    }

    /**
     * 将内部状态转换为页面可展示的阶段进度。
     *
     * @param status String 子任务状态
     * @return int 阶段进度
     */
    private int stageProgress(String status) {
        return "success".equals(status) || "failed".equals(status) || "canceled".equals(status) || "skipped".equals(status) ? 100 : 0;
    }

    /**
     * 提取子任务返回的媒体输出，并保留角色、存储键和供应商结果字段。
     *
     * @param task CreationTask 工作流任务
     * @param result TaskExecutionResult 子任务结果
     * @return List<JSONObject> 阶段媒体输出
     */
    private List<JSONObject> mediaOutputs(CreationTask task, TaskExecutionResult result) {
        List<JSONObject> outputs = new ArrayList<>();
        List<JSONObject> items = mediaItems(result == null ? null : result.data());
        String itemCredits = null;
        boolean passCovered = false;
        if (result != null && result.data() != null) {
            Object rawCredits = result.data().get("chargedCredits");
            if (rawCredits != null && StringUtils.hasText(String.valueOf(rawCredits))) {
                itemCredits = AbstractTaskProfile.perItemChargedCredits(String.valueOf(rawCredits), items.size());
            }
            passCovered = Boolean.TRUE.equals(result.data().get("imagePassCovered"));
        }
        for (JSONObject output : items) {
            output.put("role", task.taskRole());
            output.put("taskId", taskIdentifier(result));
            output.put("taskType", task.taskType());
            if (StringUtils.hasText(itemCredits)) {
                output.put("chargedCredits", itemCredits);
            }
            if (passCovered) {
                output.put("imagePassCovered", true);
            }
            outputs.add(output);
        }
        return outputs;
    }

    /**
     * 从供应商结果中提取统一媒体项，兼容图片的items数组和视频的单个item。
     *
     * @param data Map<String, Object> 供应商任务结果
     * @return List<JSONObject> 统一媒体项
     */
    static List<JSONObject> mediaItems(Map<String, Object> data) {
        if (data == null) return List.of();
        List<JSONObject> items = new ArrayList<>();
        Object itemsValue = data.get("items");
        if (itemsValue instanceof Collection<?> values) {
            values.stream().map(CreationPlanExecutor::toMediaItem)
                    .filter(CreationPlanExecutor::hasMediaReference)
                    .forEach(items::add);
        }
        if (items.isEmpty()) {
            JSONObject item = toMediaItem(data.get("item"));
            if (hasMediaReference(item)) items.add(item);
        }
        if (items.isEmpty()) {
            JSONObject item = toMediaItem(data);
            if (hasMediaReference(item)) items.add(item);
        }
        return List.copyOf(items);
    }

    /**
     * 将未知供应商媒体项转换为JSON对象。
     *
     * @param value Object 原始媒体项
     * @return JSONObject 媒体项，无法转换时为空
     */
    private static JSONObject toMediaItem(Object value) {
        if (value == null) return null;
        if (value instanceof String text) {
            String reference = text.trim();
            if (!StringUtils.hasText(reference)) return null;
            JSONObject item = new JSONObject();
            if (reference.startsWith("http://") || reference.startsWith("https://")) {
                item.put("url", reference);
            } else {
                item.put("storageKey", reference);
            }
            return item;
        }
        JSONObject item = value instanceof JSONObject object
                ? object : JSON.parseObject(JSON.toJSONString(value));
        return item == null || item.isEmpty() ? null : item;
    }

    /**
     * 判断媒体项是否包含可供后续任务使用的引用。
     *
     * @param item JSONObject 媒体项
     * @return boolean 是否有效
     */
    private static boolean hasMediaReference(JSONObject item) {
        return item != null && (StringUtils.hasText(item.getString("url"))
                || StringUtils.hasText(item.getString("storageKey"))
                || StringUtils.hasText(item.getString("key")));
    }

    /**
     * 推送Agent事件。
     *
     * @param userId Long 用户ID
     * @param event AgentEvent 事件
     */
    private void emit(Long userId, AgentEvent event) {
        eventEmitter.emit(userId, event);
    }

    /**
     * 单个计划任务的确定性执行结果。
     *
     * @param taskId String 任务ID
     * @param status String 状态
     * @param message String 结果说明
     * @param data Map<String, Object> 结构化结果
     * @param promptStrategy String 提示词策略
     * @param actualPrompt String 实际提交提示词
     * @param toolArguments Map<String, Object> 实际工具参数
     * @param error AiErrorDetails 结构化错误
     * @param recoveryAttempt int 已执行恢复次数
     * @param systemMessage SystemMessage 语言中立说明，原始工具诊断可为空
     */
    public record TaskExecutionResult(
            String taskId,
            String status,
            String message,
            Map<String, Object> data,
            String promptStrategy,
            String actualPrompt,
            Map<String, Object> toolArguments,
            AiErrorDetails error,
            int recoveryAttempt,
            SystemMessage systemMessage
    ) {

        /**
         * 规范化任务执行结果中的可空集合与文本。
         */
        public TaskExecutionResult {
            data = data == null ? Map.of() : data;
            promptStrategy = promptStrategy == null ? "" : promptStrategy;
            actualPrompt = actualPrompt == null ? "" : actualPrompt;
            toolArguments = toolArguments == null ? Map.of() : toolArguments;
        }

        /**
         * 保留原始工具诊断，创建尚未绑定系统消息的任务结果。
         * @param taskId String 任务ID
         * @param status String 状态
         * @param message String 原始诊断
         * @param data Map<String, Object> 工具数据
         * @param promptStrategy String 提示词策略
         * @param actualPrompt String 原始提示词
         * @param toolArguments Map<String, Object> 工具参数
         * @param error AiErrorDetails 原始错误详情
         * @param recoveryAttempt int 恢复次数
         */
        public TaskExecutionResult(String taskId, String status, String message, Map<String, Object> data,
                                   String promptStrategy, String actualPrompt, Map<String, Object> toolArguments,
                                   AiErrorDetails error, int recoveryAttempt) {
            this(taskId, status, message, data, promptStrategy, actualPrompt, toolArguments, error, recoveryAttempt, null);
        }

        /**
         * 绑定明确的系统说明，原始诊断保持不变。
         * @param value SystemMessage 系统消息，可为空
         * @return TaskExecutionResult 新任务结果
         */
        public TaskExecutionResult withSystemMessage(SystemMessage value) {
            return new TaskExecutionResult(taskId, status, message, data, promptStrategy, actualPrompt,
                    toolArguments, error, recoveryAttempt, value);
        }

        /**
         * 创建无需恢复上下文的简单任务结果。
         *
         * @param taskId String 任务ID
         * @param status String 状态
         * @param message String 结果说明
         * @param data Map<String, Object> 结构化结果
         */
        public TaskExecutionResult(String taskId, String status, String message, Map<String, Object> data) {
            this(taskId, status, message, data, "", "", Map.of(), null, 0);
        }
    }

    /**
     * 整个计划的执行汇总。
     *
     * @param planId String 计划ID
     * @param status String 计划状态
     * @param message String 汇总说明
     * @param tasks List<TaskExecutionResult> 子任务结果
     * @param systemMessage SystemMessage 语言中立汇总说明
     */
    public record PlanExecutionSummary(String planId, String status, String message, List<TaskExecutionResult> tasks,
                                       SystemMessage systemMessage) {
    }
}
