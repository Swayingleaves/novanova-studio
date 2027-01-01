package com.novanovastudio.agent;

import com.novanovastudio.service.ChannelModelConfigService;
import static com.novanovastudio.agent.ToolSchema.schema;
import static com.novanovastudio.agent.ToolSchema.prop;
import static com.novanovastudio.agent.ToolSchema.arrayProp;
import static com.novanovastudio.agent.ToolSchema.str;
import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentAction;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentChoice;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentMessage;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoGenerationConstraintSupport;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.dto.VideoGenerationConstraints;
import com.novanovastudio.service.PersistenceService;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.event.AgentResultEvent;
import io.agentscope.core.event.ExceedMaxItersEvent;
import io.agentscope.core.event.TextBlockDeltaEvent;
import io.agentscope.core.event.ThinkingBlockDeltaEvent;
import io.agentscope.core.event.ThinkingBlockEndEvent;
import io.agentscope.core.event.ThinkingBlockStartEvent;
import io.agentscope.core.event.ToolCallEndEvent;
import io.agentscope.core.event.ToolCallStartEvent;
import io.agentscope.core.event.ToolResultEndEvent;
import io.agentscope.core.message.AssistantMessage;
import io.agentscope.core.message.GenerateReason;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolResultState;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.ExecutionConfig;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.tool.Toolkit;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 通用多轮 ReAct Agent 执行引擎。
 * <p>
 * 封装 AgentScope {@link ReActAgent#streamEvents} 推理循环、思考过程推送、工具批次聚合、
 * {@code ask_user_questions} 断点挂起与恢复、会话时间线及历史消息持久化，
 * 供画布、图片、视频及后续创作工作台共享复用。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class AgenticLoopRunner {

    /** 用于 ReAct Agent 直接向用户返回可点击快捷选项按钮的外置工具名。 */
    public static final String PRESENT_CHOICES_TOOL = "present_choices";

    private final AgentSessionService sessionService;
    private final AgentEventEmitter eventEmitter;
    private final AgentExecutionRegistry executionRegistry;
    /** 当前实例正在运行中的对话回合实时索引（按 sessionId 存储，供切页返回后恢复）。 */
    private final ConcurrentHashMap<String, ActiveRun> activeRuns = new ConcurrentHashMap<>();
    private PersistenceService persistenceService;

    private ChannelModelConfigService channelModelConfigService;
    private NovanovaProperties properties;

    /** 运行中对话回合的内存登记句柄（按 sessionId 索引）。 */
    public record ActiveRun(
            Long userId,
            String requestId,
            AtomicReference<TimelineRecorder> recorderRef,
            AtomicReference<String> assistantMessageIdRef) {
    }

    /** 供各工作台查询当前会话运行中回合的实时快照。 */
    public record ActiveTurnSnapshot(
            String requestId,
            String status,
            String assistantMessageId,
            List<AgentTimelineItem> liveTimeline,
            String streamingText,
            List<String> draftIds) {
    }

    /**
     * 在异步执行起点预登记一个运行中回合，确保进入模型解析前查询历史即可感知任务正在运行。
     *
     * @param userId Long 当前用户 ID
     * @param sessionId String 会话 ID
     * @param requestId String 本轮请求 ID
     * @return ActiveRun 登记句柄，需在 {@code doFinally} 中传回 {@link #clearActiveRun}
     */
    public ActiveRun registerActiveRun(Long userId, String sessionId, String requestId) {
        ActiveRun activeRun = new ActiveRun(userId, requestId, new AtomicReference<>(), new AtomicReference<>());
        if (StringUtils.hasText(sessionId) && StringUtils.hasText(requestId)) {
            activeRuns.put(sessionId, activeRun);
        }
        return activeRun;
    }

    /**
     * 原子清理已结束的运行中回合登记（仅当当前映射仍为本句柄时移除）。
     *
     * @param sessionId String 会话 ID
     * @param activeRun ActiveRun 启动时获得的登记句柄
     */
    public void clearActiveRun(String sessionId, ActiveRun activeRun) {
        if (StringUtils.hasText(sessionId) && activeRun != null) {
            activeRuns.remove(sessionId, activeRun);
        }
    }

    /**
     * 读取指定用户会话当前仍在运行中的回合实时快照；未运行或已完成落库时返回 null。
     *
     * @param userId Long 当前用户 ID
     * @param sessionId String 会话 ID
     * @return ActiveTurnSnapshot 运行中回合实时快照或 null
     */
    public ActiveTurnSnapshot getActiveTurn(Long userId, String sessionId) {
        if (userId == null || !StringUtils.hasText(sessionId)) {
            return null;
        }
        ActiveRun activeRun = activeRuns.get(sessionId);
        if (activeRun == null || !userId.equals(activeRun.userId())) {
            return null;
        }
        TimelineRecorder recorder = activeRun.recorderRef().get();
        if (recorder != null && recorder.isCompleted()) {
            return null;
        }
        List<AgentTimelineItem> liveTimeline = recorder == null ? List.of() : recorder.roundSnapshot();
        String streamingText = recorder == null ? "" : recorder.streamText();
        List<String> draftIds = recorder == null ? List.of() : recorder.messageMetaStrings("draftIds");
        String assistantMessageId = activeRun.assistantMessageIdRef().get();
        return new ActiveTurnSnapshot(activeRun.requestId(), "running", assistantMessageId, liveTimeline, streamingText, draftIds);
    }

    /**
     * 注入持久化服务，用于读取当前项目已启用的渠道与生成模型目录。
     *
     * @param persistenceService PersistenceService 持久化服务（单元测试未注入时可为空）
     */
    @Autowired(required = false)
    public void setPersistenceService(PersistenceService persistenceService) {
        this.persistenceService = persistenceService;
    }

    /**
     * 注入渠道模型配置服务，用于读取当前项目已启用的渠道与生成模型目录。
     *
     * @param channelModelConfigService ChannelModelConfigService 渠道模型配置服务（单元测试未注入时可为空）
     */
    @Autowired(required = false)
    public void setChannelModelConfigService(ChannelModelConfigService channelModelConfigService) {
        this.channelModelConfigService = channelModelConfigService;
    }

    /**
     * 注入服务配置，用于将 ReAct 工具与流式执行超时对齐平台异步任务等待配置。
     *
     * @param properties NovanovaProperties 服务配置（单元测试未注入时可为空）
     */
    @Autowired(required = false)
    public void setProperties(NovanovaProperties properties) {
        this.properties = properties;
    }

    /**
     * 计算 ReAct 单次工具调用超时，确保不早于平台视频/图片任务轮询等待上限结束。
     *
     * @return Duration 单次工具调用超时时长
     */
    Duration resolveToolExecutionTimeout() {
        Duration minTimeout = Duration.ofMinutes(5);
        if (properties != null && properties.timeoutSettings() != null) {
            Duration videoTimeout = AiTaskPollingSupport.taskWaitTimeout(properties, AiTaskTypes.VIDEO);
            Duration regularTimeout = AiTaskPollingSupport.taskWaitTimeout(properties, AiTaskTypes.IMAGE);
            Duration maxTaskWait = videoTimeout.compareTo(regularTimeout) >= 0 ? videoTimeout : regularTimeout;
            Duration pollingBuffer = AiTaskPollingSupport.pollingInterval(properties).multipliedBy(2).plusSeconds(30);
            Duration configured = maxTaskWait.plus(pollingBuffer);
            return configured.compareTo(minTimeout) >= 0 ? configured : minTimeout;
        }
        NovanovaProperties.RuntimeTimeouts defaults = NovanovaProperties.RuntimeTimeouts.defaults();
        long maxTaskWaitSeconds = Math.max(defaults.videoTaskWaitTimeoutSeconds(), defaults.taskWaitTimeoutSeconds());
        Duration fallback = Duration.ofSeconds(maxTaskWaitSeconds)
                .plusSeconds(defaults.aiTaskPollingIntervalSeconds() * 2L + 30L);
        return fallback.compareTo(minTimeout) >= 0 ? fallback : minTimeout;
    }

    /**
     * 计算 ReAct 外层事件流超时，为工具返回后的模型总结预留缓冲时间。
     *
     * @param toolTimeout Duration 单次工具调用超时时长
     * @return Duration 外层事件流超时时长
     */
    Duration resolveLoopStreamTimeout(Duration toolTimeout) {
        return toolTimeout.plusMinutes(2);
    }

    /**
     * 执行单轮 ReAct 流式循环，返回完成/等待确认/已取消/失败终态。
     *
     * @param spec LoopSpec 执行参数规格
     * @return Mono<TurnOutcome> 本回合终态
     */
    public Mono<TurnOutcome> executeLoop(LoopSpec spec) {
        TimelineRecorder recorder = spec.recorder();
        Duration toolTimeout = resolveToolExecutionTimeout();
        Duration loopTimeout = resolveLoopStreamTimeout(toolTimeout);
        ExecutionConfig toolExecutionConfig = ExecutionConfig.builder()
                .timeout(toolTimeout)
                .maxAttempts(1)
                .build();
        AtomicReference<ReActAgent> agentRef = new AtomicReference<>();
        ReActAgent agent = ReActAgent.builder()
                .name(spec.agentName())
                .sysPrompt(spec.sysPrompt())
                .model(spec.model())
                .toolkit(spec.toolkit())
                .stateStore(spec.stateStore())
                .maxIters(spec.maxIters())
                .toolExecutionConfig(toolExecutionConfig)
                .build();
        agentRef.set(agent);

        RuntimeContext runtimeContext = RuntimeContext.builder()
                .sessionId(spec.session().id())
                .userId(String.valueOf(spec.userId()))
                .build();

        String assistantMessageId = UUID.randomUUID().toString();
        ActiveRun existingRun = activeRuns.get(spec.session().id());
        ActiveRun loopOwnedRun = null;
        if (existingRun != null && spec.requestId() != null && spec.requestId().equals(existingRun.requestId())) {
            existingRun.recorderRef().set(recorder);
            existingRun.assistantMessageIdRef().set(assistantMessageId);
        } else if (StringUtils.hasText(spec.session().id()) && StringUtils.hasText(spec.requestId())) {
            loopOwnedRun = new ActiveRun(spec.userId(), spec.requestId(),
                    new AtomicReference<>(recorder), new AtomicReference<>(assistantMessageId));
            activeRuns.put(spec.session().id(), loopOwnedRun);
        }
        final ActiveRun ownedRun = loopOwnedRun;
        AtomicReference<Msg> finalResultRef = new AtomicReference<>();
        StringBuilder finalTextBuffer = new StringBuilder();
        Map<String, Long> thinkingStarts = new ConcurrentHashMap<>();
        Map<String, ToolBatchTracker> activeBatches = new ConcurrentHashMap<>();
        Map<String, ToolBatchTracker> batchesByCallId = new ConcurrentHashMap<>();
        Set<String> emittedToolIds = Collections.synchronizedSet(new LinkedHashSet<>());
        Set<String> dedicatedCardTools = spec.dedicatedCardTools() == null
                ? Set.of("ask_user_questions", PRESENT_CHOICES_TOOL) : spec.dedicatedCardTools();

        return agent.streamEvents(spec.inputMsgs(), runtimeContext)
                .timeout(loopTimeout)
                .doOnNext(event -> {
                    if (executionRegistry.isCancelRequested(spec.session().id())) {
                        agent.interrupt(runtimeContext);
                        return;
                    }
                    handleAgentEvent(
                            spec.userId(), spec.session().id(), assistantMessageId, event,
                            dedicatedCardTools, spec.maxIters(), spec.maxItersNotice(),
                            recorder, thinkingStarts, activeBatches, batchesByCallId, emittedToolIds,
                            finalTextBuffer, finalResultRef);
                })
                .then(Mono.defer(() -> {
                    flushUnfinishedToolBatches(spec.userId(), spec.session().id(), activeBatches, recorder);
                    return finalizeTurn(spec, assistantMessageId, finalResultRef.get(), finalTextBuffer.toString());
                }))
                .onErrorResume(error -> {
                    if (executionRegistry.isCancelRequested(spec.session().id())) {
                        return sessionService.updateSessionTimeline(spec.userId(), spec.session().id(), recorder.snapshot())
                                .then(Mono.fromRunnable(recorder::markCompleted))
                                .thenReturn(TurnOutcome.canceled("已停止生成"));
                    }
                    log.error("ReAct Agent 执行异常: agent={}, sessionId={}, requestId={}",
                            spec.agentName(), spec.session().id(), spec.requestId(), error);
                    return sessionService.updateSessionTimeline(spec.userId(), spec.session().id(), recorder.snapshot())
                            .then(Mono.fromRunnable(recorder::markCompleted))
                            .thenReturn(TurnOutcome.failed(error.getMessage() == null ? "执行失败" : error.getMessage()));
                })
                .doFinally(signal -> {
                    if (ownedRun != null) {
                        activeRuns.remove(spec.session().id(), ownedRun);
                    }
                    ReActAgent created = agentRef.get();
                    if (created != null) {
                        created.close();
                    }
                });
    }

    private void handleAgentEvent(
            Long userId,
            String sessionId,
            String assistantMessageId,
            io.agentscope.core.event.AgentEvent event,
            Set<String> dedicatedCardTools,
            int maxIters,
            String maxItersNotice,
            TimelineRecorder recorder,
            Map<String, Long> thinkingStarts,
            Map<String, ToolBatchTracker> activeBatches,
            Map<String, ToolBatchTracker> batchesByCallId,
            Set<String> emittedToolIds,
            StringBuilder finalTextBuffer,
            AtomicReference<Msg> finalResultRef) {
        if (event instanceof ThinkingBlockStartEvent startEvent) {
            String thoughtId = startEvent.getReplyId() + ":" + startEvent.getBlockId();
            thinkingStarts.put(thoughtId, System.nanoTime());
            recorder.ensureThinking(thoughtId);
        } else if (event instanceof ThinkingBlockDeltaEvent deltaEvent) {
            String thoughtId = deltaEvent.getReplyId() + ":" + deltaEvent.getBlockId();
            String delta = deltaEvent.getDelta();
            if (StringUtils.hasLength(delta)) {
                recorder.appendThinking(thoughtId, delta);
                eventEmitter.emit(userId, AgentEvent.thoughtDelta(sessionId, thoughtId, delta));
            }
        } else if (event instanceof ThinkingBlockEndEvent endEvent) {
            String thoughtId = endEvent.getReplyId() + ":" + endEvent.getBlockId();
            Long startedAt = thinkingStarts.remove(thoughtId);
            int durationMs = startedAt == null ? 0
                    : (int) Math.min(Integer.MAX_VALUE, TimeUnit.NANOSECONDS.toMillis(Math.max(0L, System.nanoTime() - startedAt)));
            recorder.finishThinking(thoughtId, durationMs);
            eventEmitter.emit(userId, AgentEvent.thoughtComplete(sessionId, thoughtId, durationMs));
        } else if (event instanceof ToolCallStartEvent toolStart) {
            String toolName = toolStart.getToolCallName();
            if (!dedicatedCardTools.contains(toolName)) {
                String callId = toolStart.getToolCallId();
                if (emittedToolIds.add("start:" + callId)) {
                    ToolBatchTracker batch = activeBatches.computeIfAbsent(
                            toolStart.getReplyId(), id -> new ToolBatchTracker("batch-" + id));
                    batchesByCallId.put(callId, batch);
                    batch.addTool(callId, toolName);
                    String summary = "正在执行 " + batch.size() + " 个工具";
                    List<Map<String, Object>> snapshot = batch.snapshot();
                    recorder.upsertToolBatch(batch.batchId(), "running", summary, snapshot);
                    eventEmitter.emit(userId, AgentEvent.toolBatch(sessionId, batch.batchId(), "running", summary, snapshot));
                }
            }
        } else if (event instanceof ToolCallEndEvent) {
            // 工具调用参数接收完毕，等待实际执行结束再刷新状态。
        } else if (event instanceof ToolResultEndEvent toolResult) {
            String toolName = toolResult.getToolCallName();
            if (!dedicatedCardTools.contains(toolName)) {
                ToolBatchTracker batch = batchesByCallId.getOrDefault(
                        toolResult.getToolCallId(), activeBatches.get(toolResult.getReplyId()));
                if (batch != null) {
                    String status = toolResult.getState() == ToolResultState.ERROR || toolResult.getState() == ToolResultState.DENIED
                            ? "error" : "done";
                    batch.finishTool(toolResult.getToolCallId(), status);
                    if (batch.allFinished()) {
                        String batchStatus = batch.hasError() ? "error" : "done";
                        String summary = "已执行 " + batch.size() + " 个工具";
                        List<Map<String, Object>> snapshot = batch.snapshot();
                        recorder.upsertToolBatch(batch.batchId(), batchStatus, summary, snapshot);
                        eventEmitter.emit(userId, AgentEvent.toolBatch(sessionId, batch.batchId(), batchStatus, summary, snapshot));
                    }
                }
            }
        } else if (event instanceof TextBlockDeltaEvent textDelta) {
            String delta = textDelta.getDelta();
            if (StringUtils.hasLength(delta)) {
                finalTextBuffer.append(delta);
                recorder.appendStreamText(delta);
                eventEmitter.emit(userId, AgentEvent.textDelta(sessionId, assistantMessageId, delta));
            }
        } else if (event instanceof ExceedMaxItersEvent) {
            String notice = StringUtils.hasText(maxItersNotice)
                    ? maxItersNotice
                    : "已达到最大推理步数上限（" + maxIters + " 步），请查看当前成果。";
            recorder.appendNotice(notice);
        } else if (event instanceof AgentResultEvent resultEvent) {
            finalResultRef.set(resultEvent.getResult());
        }
    }

    private void flushUnfinishedToolBatches(
            Long userId,
            String sessionId,
            Map<String, ToolBatchTracker> activeBatches,
            TimelineRecorder recorder) {
        for (ToolBatchTracker batch : activeBatches.values()) {
            if (!batch.allFinished()) {
                batch.finishRemaining("done");
                String batchStatus = batch.hasError() ? "error" : "done";
                String summary = "已执行 " + batch.size() + " 个工具";
                List<Map<String, Object>> snapshot = batch.snapshot();
                recorder.upsertToolBatch(batch.batchId(), batchStatus, summary, snapshot);
                eventEmitter.emit(userId, AgentEvent.toolBatch(sessionId, batch.batchId(), batchStatus, summary, snapshot));
            }
        }
    }

    private Mono<TurnOutcome> finalizeTurn(
            LoopSpec spec,
            String assistantMessageId,
            Msg resultMsg,
            String streamedText) {
        Long userId = spec.userId();
        AgentSession session = spec.session();
        AgentChatRequest request = spec.request();
        String requestId = spec.requestId();
        TimelineRecorder recorder = spec.recorder();
        TokenUsageAccumulator accumulator = spec.accumulator();
        TokenUsageSummary tokenUsage = accumulator == null ? TokenUsageSummary.empty() : accumulator.snapshot();
        TokenUsageSummary billableUsage = tokenUsage.callCount() > 0 ? tokenUsage : null;

        if (executionRegistry.isCancelRequested(session.id())) {
            return sessionService.updateSessionTimeline(userId, session.id(), recorder.snapshot())
                    .then(Mono.fromRunnable(recorder::markCompleted))
                    .thenReturn(TurnOutcome.canceled("已停止生成"));
        }

        if (resultMsg != null && resultMsg.getGenerateReason() == GenerateReason.TOOL_SUSPENDED) {
            ToolUseBlock askTool = resultMsg.getContentBlocks(ToolUseBlock.class).stream()
                    .filter(block -> "ask_user_questions".equals(block.getName()))
                    .findFirst()
                    .orElse(null);
            if (askTool != null) {
                List<Map<String, Object>> questions = normalizeQuestions(askTool.getInput(), spec.catalog());
                String agentStateJson = spec.stateStore().exportAgentStateJson(String.valueOf(userId), session.id());
                SuspendedStateSnapshot snapshot = new SuspendedStateSnapshot(
                        requestId, askTool.getId(), questions, agentStateJson,
                        session.skillIds(), request.skillIds(), request.skillId(),
                        request.creationSettings(), request.approvalMode(),
                        spec.suspendedCanvasSnapshot(),
                        spec.suspendedAttachments(),
                        spec.suspendedExtraContext());
                recorder.recordAskUser(askTool.getId(), questions);
                List<AgentTimelineItem> timelineSnapshot = recorder.snapshot();
                return sessionService.updateSuspendedState(userId, session.id(), JSON.toJSONString(snapshot))
                        .then(sessionService.updateSessionTimeline(userId, session.id(), timelineSnapshot))
                        .then(Mono.fromRunnable(() -> {
                            recorder.markCompleted();
                            eventEmitter.emit(userId,
                                    AgentEvent.askUserQuestion(session.id(), requestId, askTool.getId(), questions)
                                            .withTokenUsage(billableUsage));
                        }))
                        .thenReturn(TurnOutcome.waitingUser("等待用户确认"));
            }
            ToolUseBlock choicesTool = resultMsg.getContentBlocks(ToolUseBlock.class).stream()
                    .filter(block -> PRESENT_CHOICES_TOOL.equals(block.getName()))
                    .findFirst()
                    .orElse(null);
            if (choicesTool != null) {
                Map<String, Object> toolInput = choicesTool.getInput();
                String rawMessage = str(toolInput == null ? null : toolInput.get("message"));
                if (!StringUtils.hasText(rawMessage)) {
                    rawMessage = StringUtils.hasText(resultMsg.getTextContent()) ? resultMsg.getTextContent() : streamedText;
                }
                List<AgentChoice> rawChoices = parsePresentChoices(toolInput);
                SkillPromptActions.NormalizedReply normalized = SkillPromptActions.normalizeChoices(rawMessage, rawChoices);
                String finalText = StringUtils.hasText(normalized.text()) ? normalized.text() : "请选择下一步操作。";
                return completeReplyTurn(userId, session, assistantMessageId, finalText, normalized.choices(),
                        recorder, tokenUsage, billableUsage);
            }
        }

        String rawReply = resultMsg != null && StringUtils.hasText(resultMsg.getTextContent())
                ? resultMsg.getTextContent()
                : streamedText;
        SkillPromptActions.NormalizedReply normalized = SkillPromptActions.normalizeReply(rawReply);
        String finalText = normalized.text();
        if (!StringUtils.hasText(finalText) && resultMsg != null && resultMsg.getGenerateReason() == GenerateReason.MAX_ITERATIONS) {
            finalText = StringUtils.hasText(spec.maxItersReply())
                    ? spec.maxItersReply()
                    : "已达到本轮最大执行步数，请查看当前已生成的成果。";
        }
        return completeReplyTurn(userId, session, assistantMessageId, finalText, normalized.choices(),
                recorder, tokenUsage, billableUsage);
    }

    /** 统一落库最终回复、更新会话时间线并发射带可选快捷按钮的完成事件。 */
    private Mono<TurnOutcome> completeReplyTurn(
            Long userId,
            AgentSession session,
            String assistantMessageId,
            String finalText,
            List<AgentChoice> choices,
            TimelineRecorder recorder,
            TokenUsageSummary tokenUsage,
            TokenUsageSummary billableUsage) {
        List<AgentChoice> safeChoices = choices == null ? List.of() : choices;
        AgentAction action = safeChoices.isEmpty() ? null : AgentAction.choice(safeChoices);
        recorder.recordFinalText(assistantMessageId, finalText, tokenUsage);
        List<AgentTimelineItem> timelineSnapshot = recorder.snapshot();
        String finalReplyCopy = finalText == null ? "" : finalText;
        JSONObject meta = new JSONObject();
        if (billableUsage != null) {
            meta.put("tokenUsage", billableUsage);
        }
        Map<String, Object> extraMeta = recorder.messageMeta();
        if (!extraMeta.isEmpty()) {
            meta.putAll(extraMeta);
        }
        String metaJson = meta.isEmpty() ? null : meta.toJSONString();
        return sessionService.appendAssistantMessage(session.id(), assistantMessageId, finalReplyCopy, metaJson)
                .then(sessionService.updateSessionTimeline(userId, session.id(), timelineSnapshot))
                .then(Mono.fromRunnable(() -> {
                    recorder.markCompleted();
                    eventEmitter.emit(userId,
                            AgentEvent.taskComplete(session.id(), assistantMessageId, finalReplyCopy, action)
                                    .withTokenUsage(billableUsage));
                }))
                .thenReturn(TurnOutcome.completed("success", finalReplyCopy, safeChoices));
    }

    /** 为任意 ReAct Agent 注册标准的 ask_user_questions 多步追问挂起 Schema。 */
    public static void registerAskUserQuestionsSchema(Toolkit toolkit) {
        Map<String, Object> optionSchema = schema(Map.of(
                "label", prop("string", "选项展示标题"),
                "value", prop("string", "用户选中时返回的值"),
                "description", prop("string", "可选的补充说明"),
                "action", prop("string", "可选内置动作标识：ask_user_upload_image（打开上传图片，不中断卡片）、ask_user_upload_video（打开上传视频，不中断卡片）、ask_user_model_config（打开模型设置）。普通选项请省略")),
                List.of("label", "value"));
        Map<String, Object> questionSchema = schema(Map.of(
                "id", prop("string", "问题唯一编号，如 video_model"),
                "question", prop("string", "向用户提问的明确问题"),
                "multiple", prop("boolean", "是否允许多选，默认 false"),
                "allowCustom", prop("boolean", "是否允许用户输入自定义方案，默认 true"),
                "options", arrayProp("建议选项列表（2~4项，推荐项放第一项）", optionSchema)),
                List.of("id", "question", "options"));

        ToolSchema externalSchema = ToolSchema.builder()
                .name("ask_user_questions")
                .description("向用户发起结构化多步确认卡片（1~5 题）并立即暂停等待用户回答。"
                        + "适用于：缺少关键设定/风格/题材/模型/尺寸参数、需要上传参考图或视频、发现预算/时长超限或方案分歧、多方案选型。"
                        + "选项可按需携带 action（ask_user_upload_image / ask_user_upload_video / ask_user_model_config）让用户在卡片内直接上传素材或打开模型设置。"
                        + "调用此工具后本轮将自动挂起，待用户全部作答并点击「继续」后从断点携带回答与已上传素材恢复执行。")
                .parameters(schema(Map.of(
                        "questions", arrayProp("待用户确认的问题数组（1~5 题）", questionSchema)),
                        List.of("questions")))
                .build();
        toolkit.registerSchema(externalSchema);
    }

    /** 为 ReAct Agent 注册外置 present_choices 工具，直接在对话回复下方渲染可点击快捷选项按钮。 */
    public static void registerPresentChoicesSchema(Toolkit toolkit) {
        Map<String, Object> choiceSchema = schema(Map.of(
                "label", prop("string", "按钮展示文字，如「确认生成」「上传图片」「设置模型」「按原图，不做调整」"),
                "value", prop("string", "用户点击后发送的文本；上传/确认/模型设置动作时可填对应动作名，提示词确认步骤须填完整提示词正文"),
                "multiple", prop("boolean", "整组是否允许多选，默认 false"),
                "action", prop("string", "可选内置动作标识：ask_user_upload_image（打开上传图片）、ask_user_upload_video（打开上传视频）、ask_user_model_config（打开模型设置）、ask_user_confirm（确认）。普通选项与完整提示词确认按钮请留空或省略")),
                List.of("label", "value"));
        ToolSchema externalSchema = ToolSchema.builder()
                .name(PRESENT_CHOICES_TOOL)
                .description("向用户发送本轮引导文案与气泡下方的可点击快捷选项按钮，并结束当前回合等待用户点击或回复。"
                        + "每当技能指令要求提供快捷按钮、上传图片按钮、提示词确认按钮（如「确认生成」）或「设置模型」按钮时，必须调用本工具；"
                        + "请将完整回复正文放进 message，不要在调用本工具前重复输出纯文本，也不要把按钮名称写成加粗文本。")
                .parameters(schema(Map.of(
                        "message", prop("string", "向用户展示的完整引导说明或待确认提示词内容"),
                        "choices", arrayProp("可点击按钮列表，按展示顺序排列", choiceSchema)),
                        List.of("message", "choices")))
                .build();
        toolkit.registerSchema(externalSchema);
    }

    /** 解析 present_choices 工具入参中的选项数组。 */
    public static List<AgentChoice> parsePresentChoices(Map<String, Object> input) {
        Object raw = input == null ? null : input.get("choices");
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            return List.of();
        }
        List<AgentChoice> parsed = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> map)) {
                continue;
            }
            String label = str(map.get("label"));
            String value = str(map.get("value"));
            Boolean multiple = Boolean.TRUE.equals(map.get("multiple"));
            String action = str(map.get("action"));
            if (!StringUtils.hasText(label) && !StringUtils.hasText(action)) {
                continue;
            }
            parsed.add(new AgentChoice(
                    label,
                    StringUtils.hasText(value) ? value : label,
                    multiple,
                    StringUtils.hasText(action) ? action : null));
        }
        return parsed;
    }

    /** 将断点回答构造为回灌给 ReActAgent 的 Tool 消息。 */
    public static Msg buildResumeQuestionMsg(String expectedCallId, boolean skipped, Object answers) {
        return buildResumeQuestionMsg(expectedCallId, skipped, answers, List.of());
    }

    /**
     * 将断点回答及卡片内新上传的参考素材构造为回灌给 ReActAgent 的 Tool 消息。
     *
     * @param expectedCallId String 挂起时的工具调用ID
     * @param skipped boolean 用户是否跳过提问
     * @param answers Object 用户各题回答列表
     * @param attachments List&lt;AgentChatRequest.Attachment&gt; 用户在提问卡片内上传的参考素材（可为空）
     * @return Msg 回灌给 ReActAgent 的 Tool 消息
     */
    public static Msg buildResumeQuestionMsg(
            String expectedCallId,
            boolean skipped,
            Object answers,
            List<AgentChatRequest.Attachment> attachments) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("ok", true);
        payload.put("skipped", skipped);
        payload.put("answers", answers == null ? List.of() : answers);
        if (attachments != null && !attachments.isEmpty()) {
            payload.put("attachmentCount", attachments.size());
            payload.put("attachments", attachments);
        }
        String toolResultJson = JSON.toJSONString(payload);
        ToolResultBlock answerBlock = ToolResultBlock.of(
                expectedCallId, "ask_user_questions", TextBlock.builder().text(toolResultJson).build());
        return Msg.builder()
                .role(MsgRole.TOOL)
                .content(List.of(answerBlock))
                .build();
    }

    /** 从单条会话消息的 meta JSON 解析参考素材列表。 */
    public static List<AgentChatRequest.Attachment> extractMessageAttachments(AgentMessage msg) {
        if (msg == null || !StringUtils.hasText(msg.meta())) {
            return List.of();
        }
        try {
            JSONObject obj = JSON.parseObject(msg.meta());
            if (obj == null) {
                return List.of();
            }
            List<AgentChatRequest.Attachment> list = obj.getList("attachments", AgentChatRequest.Attachment.class);
            if (list == null || list.isEmpty()) {
                return List.of();
            }
            return list.stream().filter(item -> item != null).toList();
        } catch (Exception exception) {
            return List.of();
        }
    }

    /** 从会话历史（由近及远）读取最近一轮用户上传的参考素材列表。 */
    public static List<AgentChatRequest.Attachment> extractLatestSessionAttachments(AgentSession session) {
        if (session == null || session.messages() == null || session.messages().isEmpty()) {
            return List.of();
        }
        List<AgentMessage> messages = session.messages();
        for (int i = messages.size() - 1; i >= 0; i--) {
            AgentMessage msg = messages.get(i);
            if (msg == null || !"user".equals(msg.role())) {
                continue;
            }
            List<AgentChatRequest.Attachment> extracted = extractMessageAttachments(msg);
            if (!extracted.isEmpty()) {
                return extracted;
            }
        }
        return List.of();
    }

    /** 读取已有会话消息转换为 AgentScope Msg 历史（跳过刚入库的当前用户消息以避免重复）。 */
    public static List<Msg> buildHistoryMessages(AgentSession session, String currentUserMessage, int maxHistoryTurns) {
        List<Msg> msgs = new ArrayList<>();
        List<AgentMessage> persisted = session.messages() == null ? List.of() : session.messages();
        int start = Math.max(0, persisted.size() - maxHistoryTurns);
        int limit = persisted.size();
        if (limit > 0 && "user".equals(persisted.get(limit - 1).role())
                && currentUserMessage != null && currentUserMessage.equals(persisted.get(limit - 1).text())) {
            limit--;
        }
        for (int i = start; i < limit; i++) {
            AgentMessage msg = persisted.get(i);
            if (!StringUtils.hasText(msg.text())) continue;
            if ("user".equals(msg.role())) {
                List<AgentChatRequest.Attachment> msgAttachments = extractMessageAttachments(msg);
                String text = msgAttachments.isEmpty()
                        ? msg.text()
                        : msg.text() + "\n[本轮附带参考素材数量: " + msgAttachments.size() + "]";
                msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(text).build())).build());
            } else if ("assistant".equals(msg.role())) {
                msgs.add(AssistantMessage.builder().content(List.of(TextBlock.builder().text(msg.text()).build())).build());
            }
        }
        return msgs;
    }

    /** 加载平台当前已启用的渠道与图片/视频生成模型目录，避免模型幻觉不存在的模型。 */
    public Mono<ConfiguredModelCatalog> loadConfiguredModelCatalog() {
        if (channelModelConfigService == null) {
            return Mono.just(ConfiguredModelCatalog.NOT_LOADED);
        }
        return Mono.zip(
                        channelModelConfigService.getPlatformAiChannels().defaultIfEmpty(List.of()),
                        channelModelConfigService.getPlatformModelConfigs().defaultIfEmpty(List.of()))
                .map(tuple -> new ConfiguredModelCatalog(true, buildConfiguredModelOptions(tuple.getT1(), tuple.getT2())))
                .onErrorResume(err -> {
                    log.warn("加载平台可选生成模型列表失败，降级继续执行: {}", err.getMessage());
                    return Mono.just(ConfiguredModelCatalog.NOT_LOADED);
                });
    }

    private List<ConfiguredModelOption> buildConfiguredModelOptions(
            List<AiTaskDtos.AiChannelConfig> channels,
            List<PersistenceDtos.ModelConfig> configs) {
        if (channels == null || configs == null || channels.isEmpty() || configs.isEmpty()) {
            return List.of();
        }
        Map<String, AiTaskDtos.AiChannelConfig> usableChannels = new LinkedHashMap<>();
        for (AiTaskDtos.AiChannelConfig ch : channels) {
            if (ch != null && StringUtils.hasText(ch.id())
                    && ch.models() != null && !ch.models().isEmpty()
                    && StringUtils.hasText(ch.baseUrl()) && StringUtils.hasText(ch.apiKey())) {
                usableChannels.put(ch.id(), ch);
            }
        }
        record SortableOption(boolean isDefault, int sortOrder, ConfiguredModelOption option) {}
        List<SortableOption> collected = new ArrayList<>();
        Set<String> seenIds = new LinkedHashSet<>();
        for (PersistenceDtos.ModelConfig cfg : configs) {
            if (cfg == null || Boolean.FALSE.equals(cfg.enabled())) continue;
            String type = cfg.modelType() == null ? "" : cfg.modelType().trim().toLowerCase(Locale.ROOT);
            if (!"video".equals(type) && !"image".equals(type)) continue;
            AiTaskDtos.AiChannelConfig ch = usableChannels.get(cfg.channelId());
            if (ch == null || !StringUtils.hasText(cfg.modelName()) || !ch.models().contains(cfg.modelName())) {
                continue;
            }
            String modelId = cfg.channelId() + "::" + cfg.modelName();
            if (!seenIds.add(modelId)) continue;
            String display = StringUtils.hasText(cfg.displayName()) ? cfg.displayName().trim() : cfg.modelName();
            String label = StringUtils.hasText(ch.name()) ? display + "（" + ch.name().trim() + "）" : display;
            DurationRange range = resolveVideoDurationRange(type, cfg);
            ConfiguredModelOption opt = new ConfiguredModelOption(
                    modelId,
                    cfg.modelName(),
                    label,
                    type,
                    cfg.channelId(),
                    ch.name() == null ? "" : ch.name(),
                    Boolean.TRUE.equals(cfg.defaultModel()),
                    cfg.capabilities() == null ? List.of() : cfg.capabilities(),
                    range.minSeconds(),
                    range.maxSeconds(),
                    cfg.description() == null ? "" : cfg.description().trim());
            collected.add(new SortableOption(
                    opt.isDefault(),
                    cfg.sortOrder() == null ? Integer.MAX_VALUE : cfg.sortOrder(),
                    opt));
        }
        collected.sort(Comparator
                .comparing(SortableOption::isDefault).reversed()
                .thenComparingInt(SortableOption::sortOrder)
                .thenComparing(item -> item.option().label(), String.CASE_INSENSITIVE_ORDER));
        return collected.stream().map(SortableOption::option).toList();
    }

    /**
     * 读取模型目录的时长摘要，自定义视频模型汇总已启用的模式区间。
     *
     * @param modelType String 模型类型
     * @param config ModelConfig 模型配置
     * @return DurationRange 模型支持的最短和最长时长
     */
    private DurationRange resolveVideoDurationRange(String modelType, PersistenceDtos.ModelConfig config) {
        if (!"video".equals(modelType)) {
            return new DurationRange(null, null);
        }
        if (!Boolean.TRUE.equals(config.isCustomModel())) {
            VideoBillingConfiguration billing = config.videoBillingConfiguration();
            return billing == null ? new DurationRange(null, null) : new DurationRange(billing.minimumDurationSeconds(), billing.maximumDurationSeconds());
        }
        Map<String, VideoGenerationConstraints> constraintsByMode = VideoGenerationConstraintSupport.constraintsByMode(config.customModelConfig());
        List<String> capabilities = config.capabilities() == null ? List.of() : config.capabilities();
        Integer min = null;
        Integer max = null;
        for (String mode : capabilities) {
            VideoGenerationConstraints constraints = constraintsByMode.get(mode);
            if (constraints == null) continue;
            if (constraints.minimumDurationSeconds() != null && (min == null || constraints.minimumDurationSeconds() < min)) {
                min = constraints.minimumDurationSeconds();
            }
            if (constraints.maximumDurationSeconds() != null && (max == null || constraints.maximumDurationSeconds() > max)) {
                max = constraints.maximumDurationSeconds();
            }
        }
        return new DurationRange(min, max);
    }

    /** 构造注入大模型提示词的精简模型目录。 */
    public static Map<String, Object> buildPromptModelDirectory(List<ConfiguredModelOption> options) {
        List<Map<String, Object>> videoModels = new ArrayList<>();
        List<Map<String, Object>> imageModels = new ArrayList<>();
        for (ConfiguredModelOption opt : options) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("modelId", opt.modelId());
            entry.put("label", opt.label());
            entry.put("channelName", opt.channelName());
            if (opt.isDefault()) entry.put("isDefault", true);
            if (!opt.capabilities().isEmpty()) entry.put("capabilities", opt.capabilities());
            if (opt.minSeconds() != null) entry.put("minSeconds", opt.minSeconds());
            if (opt.maxSeconds() != null) entry.put("maxSeconds", opt.maxSeconds());
            if (StringUtils.hasText(opt.description())) entry.put("description", opt.description());
            if ("video".equals(opt.modelType())) {
                videoModels.add(entry);
            } else if ("image".equals(opt.modelType())) {
                imageModels.add(entry);
            }
        }
        Map<String, Object> directory = new LinkedHashMap<>();
        directory.put("videoModels", videoModels);
        directory.put("imageModels", imageModels);
        return directory;
    }

    public static List<Map<String, Object>> normalizeQuestions(Map<String, Object> input, ConfiguredModelCatalog catalog) {
        Object raw = input == null ? null : input.get("questions");
        if (!(raw instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        int max = Math.min(5, list.size());
        for (int i = 0; i < max; i++) {
            Map<?, ?> q = list.get(i) instanceof Map<?, ?> m ? m : Map.of();
            String qText = str(q.get("question"));
            if (!StringUtils.hasText(qText)) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            String id = str(q.get("id"));
            String effectiveId = StringUtils.hasText(id) ? id : "q_" + (i + 1);
            item.put("id", effectiveId);
            item.put("question", qText);
            item.put("multiple", Boolean.TRUE.equals(q.get("multiple")));
            item.put("allowCustom", !Boolean.FALSE.equals(q.get("allowCustom")));
            List<Map<String, Object>> opts = new ArrayList<>();
            if (q.get("options") instanceof List<?> rawOpts) {
                for (Object rawOpt : rawOpts) {
                    if (!(rawOpt instanceof Map<?, ?> om)) continue;
                    String label = str(om.get("label"));
                    String value = StringUtils.hasText(str(om.get("value"))) ? str(om.get("value")) : label;
                    if (!StringUtils.hasText(label)) continue;
                    Map<String, Object> opt = new LinkedHashMap<>();
                    opt.put("label", label);
                    opt.put("value", value);
                    if (StringUtils.hasText(str(om.get("description")))) {
                        opt.put("description", str(om.get("description")));
                    }
                    if (Boolean.TRUE.equals(om.get("recommended"))) {
                        opt.put("recommended", true);
                    }
                    String action = normalizeQuestionAction(str(om.get("action")));
                    if (action != null) {
                        opt.put("action", action);
                    }
                    opts.add(opt);
                }
            }
            item.put("options", normalizeModelQuestionOptions(effectiveId, qText, opts, catalog));
            result.add(item);
        }
        return result;
    }

    /** 规范化提问卡片选项支持的内置动作标识，兼容历史 upload_image / upload_video 别名及可选 @ 前缀。 */
    private static String normalizeQuestionAction(String rawAction) {
        if (!StringUtils.hasText(rawAction)) {
            return null;
        }
        String action = rawAction.trim();
        if (action.startsWith("@")) {
            action = action.substring(1);
        }
        if ("upload_image".equals(action) || SkillPromptActions.ASK_USER_UPLOAD_IMAGE.equals(action)) {
            return SkillPromptActions.ASK_USER_UPLOAD_IMAGE;
        }
        if ("upload_video".equals(action) || SkillPromptActions.ASK_USER_UPLOAD_VIDEO.equals(action)) {
            return SkillPromptActions.ASK_USER_UPLOAD_VIDEO;
        }
        if (SkillPromptActions.ASK_USER_MODEL_CONFIG.equals(action)) {
            return SkillPromptActions.ASK_USER_MODEL_CONFIG;
        }
        return null;
    }

    private static List<Map<String, Object>> normalizeModelQuestionOptions(
            String id,
            String question,
            List<Map<String, Object>> rawOptions,
            ConfiguredModelCatalog catalog) {
        if (catalog == null || !catalog.loaded()) {
            return rawOptions;
        }
        String targetModelType = detectTargetModelType(id, question);
        if (targetModelType == null) {
            return rawOptions;
        }
        List<ConfiguredModelOption> scopedCatalog = catalog.models().stream()
                .filter(option -> targetModelType.equals(option.modelType()))
                .toList();
        if (scopedCatalog.isEmpty()) {
            return rawOptions;
        }
        List<Map<String, Object>> normalized = new ArrayList<>();
        Set<String> seenValues = new LinkedHashSet<>();
        for (Map<String, Object> opt : rawOptions) {
            String value = str(opt.get("value"));
            String label = str(opt.get("label"));
            ConfiguredModelOption matched = resolveQuestionOptionModel(value, label, targetModelType, scopedCatalog);
            if (matched != null) {
                if (!seenValues.add(matched.modelId())) {
                    continue;
                }
                Map<String, Object> nextOpt = new LinkedHashMap<>(opt);
                nextOpt.put("value", matched.modelId());
                if (!label.contains(matched.modelName()) && !label.contains(matched.label())) {
                    nextOpt.put("label", matched.label());
                }
                if (!StringUtils.hasText(str(nextOpt.get("description")))) {
                    String desc = buildModelOptionDescription(matched);
                    if (StringUtils.hasText(desc)) nextOpt.put("description", desc);
                }
                normalized.add(nextOpt);
            }
        }
        if (normalized.size() < Math.min(2, scopedCatalog.size())) {
            for (ConfiguredModelOption option : scopedCatalog) {
                if (normalized.size() >= 6) break;
                if (!seenValues.add(option.modelId())) continue;
                Map<String, Object> opt = new LinkedHashMap<>();
                opt.put("label", option.isDefault() ? option.label() + "（当前默认）" : option.label());
                opt.put("value", option.modelId());
                if (option.isDefault()) {
                    opt.put("recommended", true);
                }
                String desc = buildModelOptionDescription(option);
                if (StringUtils.hasText(desc)) opt.put("description", desc);
                normalized.add(opt);
            }
        }
        return normalized.isEmpty() ? rawOptions : normalized;
    }

    private static String detectTargetModelType(String id, String question) {
        String lowerId = id == null ? "" : id.toLowerCase(Locale.ROOT);
        String q = question == null ? "" : question.toLowerCase(Locale.ROOT);
        boolean asksModel = lowerId.contains("model")
                || q.contains("视频模型") || q.contains("生视频模型") || q.contains("图片模型") || q.contains("生图模型")
                || q.contains("选择模型") || q.contains("使用哪个模型") || q.contains("哪个模型") || q.contains("生成模型");
        if (!asksModel) {
            return null;
        }
        if (lowerId.contains("image") || q.contains("图片") || q.contains("生图") || q.contains("绘画")) {
            return "image";
        }
        if (lowerId.contains("video") || q.contains("视频") || q.contains("分镜")) {
            return "video";
        }
        return null;
    }

    private static ConfiguredModelOption resolveQuestionOptionModel(
            String value,
            String label,
            String modelType,
            List<ConfiguredModelOption> scopedCatalog) {
        List<ConfiguredModelOption> byValue = CanvasAgenticTools.matchConfiguredModels(value, modelType, scopedCatalog);
        if (byValue.size() == 1) {
            return byValue.getFirst();
        }
        List<ConfiguredModelOption> byLabel = CanvasAgenticTools.matchConfiguredModels(label, modelType, scopedCatalog);
        if (byLabel.size() == 1) {
            return byLabel.getFirst();
        }
        return null;
    }

    private static String buildModelOptionDescription(ConfiguredModelOption opt) {
        List<String> parts = new ArrayList<>();
        if (opt.minSeconds() != null || opt.maxSeconds() != null) {
            String minText = opt.minSeconds() == null ? "1" : String.valueOf(opt.minSeconds());
            String maxText = opt.maxSeconds() == null ? "15"
                    : (opt.maxSeconds() == VideoBillingConfiguration.UNLIMITED_MAXIMUM_DURATION_SECONDS ? "不限" : String.valueOf(opt.maxSeconds()));
            parts.add("支持时长 " + minText + "~" + maxText + "s");
        }
        if (!opt.capabilities().isEmpty()) {
            parts.add(String.join("/", opt.capabilities()));
        }
        if (StringUtils.hasText(opt.description())) {
            parts.add(opt.description());
        }
        return String.join("；", parts);
    }

    public static boolean answersIndicatesApproval(Object answers) {
        if (answers == null) return false;
        String text = JSON.toJSONString(answers).toLowerCase(Locale.ROOT);
        return !text.contains("拒绝") && !text.contains("取消") && !text.contains("reject") && !text.contains("cancel");
    }

    public static AgentChatRequest mergeSuspendedContextIntoRequest(AgentChatRequest request, SuspendedStateSnapshot suspended) {
        CreationSettings settings = request.creationSettings() != null ? request.creationSettings() : suspended.creationSettings();
        if (settings != null && !StringUtils.hasText(settings.textModel())
                && suspended.creationSettings() != null && StringUtils.hasText(suspended.creationSettings().textModel())) {
            settings = new CreationSettings(
                    settings.model(), settings.size(), settings.resolution(), settings.quality(), settings.count(),
                    settings.seconds(), settings.watermark(), settings.generationStyleIds(),
                    settings.generationStyleSnapshots(), settings.generationStyleIdsByType(),
                    settings.videoGenerationMode(), settings.videoModel(), settings.imageModel(),
                    settings.imageSize(), settings.imageResolution(), settings.imageQuality(),
                    suspended.creationSettings().textModel(), settings.midjourney(), settings.generateAudio());
        }
        Map<String, Object> snapshot = request.canvasSnapshot() != null && !request.canvasSnapshot().isEmpty()
                ? request.canvasSnapshot() : suspended.canvasSnapshot();
        List<AgentChatRequest.Attachment> attachments = request.attachments() != null && !request.attachments().isEmpty()
                ? request.attachments() : suspended.attachments();
        List<String> skillIds = request.skillIds() != null ? request.skillIds() : suspended.requestedSkillIds();
        String skillId = StringUtils.hasText(request.skillId()) ? request.skillId() : suspended.skillId();
        String approvalMode = StringUtils.hasText(request.approvalMode()) ? request.approvalMode() : suspended.approvalMode();
        return new AgentChatRequest(
                request.sessionId(), request.entrySource(), request.message(), snapshot,
                request.references(), attachments, request.history(), settings,
                skillId, skillIds, request.settingGraphNodeId(), request.settingGraphSkillSnapshot(),
                request.mode(), approvalMode, request.videoModelCapabilities(), request.resumeQuestionPayload());
    }

    public static List<AgentTimelineItem> markQuestionAnsweredInTimeline(
            List<AgentTimelineItem> timeline,
            String callId,
            boolean skipped,
            Object answers) {
        if (timeline == null || timeline.isEmpty()) return List.of();
        List<AgentTimelineItem> next = new ArrayList<>();
        for (AgentTimelineItem item : timeline) {
            if ("ask-user".equals(item.kind()) && (callId.equals(item.id()) || ("ask-" + callId).equals(item.id()))) {
                Map<String, Object> data = item.data() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(item.data());
                data.put("skipped", skipped);
                data.put("answers", answers == null ? List.of() : answers);
                data.put("answeredAt", System.currentTimeMillis());
                next.add(new AgentTimelineItem(
                        item.id(), item.roundId(), item.kind(), skipped ? "skipped" : "answered",
                        item.title(), item.text(), item.durationMs(), data, item.tools(), item.createdAt()));
            } else {
                next.add(item);
            }
        }
        return next;
    }

    public static SuspendedStateSnapshot parseSuspendedState(String json) {
        if (!StringUtils.hasText(json)) return null;
        try {
            return JSON.parseObject(json, SuspendedStateSnapshot.class);
        } catch (Exception exception) {
            log.warn("解析 Agent 挂起断点状态失败: {}", exception.getMessage());
            return null;
        }
    }

    /** 解析挂起状态中的多步提问卡片供前端还原展示；无有效问题时返回 null。 */
    public static Map<String, Object> parseSuspendedQuestion(String suspendedJson) {
        SuspendedStateSnapshot snapshot = parseSuspendedState(suspendedJson);
        if (snapshot == null || snapshot.questions() == null || snapshot.questions().isEmpty()) {
            return null;
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("requestId", snapshot.requestId());
        result.put("callId", snapshot.callId());
        result.put("questions", snapshot.questions());
        return result;
    }

    private record DurationRange(Integer minSeconds, Integer maxSeconds) {}

    /** 已启用并配置完整渠道的图片/视频模型目录。 */
    public record ConfiguredModelCatalog(boolean loaded, List<ConfiguredModelOption> models) {
        public static final ConfiguredModelCatalog NOT_LOADED = new ConfiguredModelCatalog(false, List.of());
    }

    /** ReAct 循环调用规格。 */
    public record LoopSpec(
            String agentName,
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            Model model,
            String sysPrompt,
            Toolkit toolkit,
            CanvasSessionStateStore stateStore,
            List<Msg> inputMsgs,
            int maxIters,
            Set<String> dedicatedCardTools,
            ConfiguredModelCatalog catalog,
            TokenUsageAccumulator accumulator,
            TimelineRecorder recorder,
            String maxItersNotice,
            String maxItersReply,
            Map<String, Object> suspendedCanvasSnapshot,
            List<AgentChatRequest.Attachment> suspendedAttachments,
            Map<String, Object> suspendedExtraContext
    ) {
        /** 保留十九参数兼容构造方式，默认无额外挂起上下文。 */
        public LoopSpec(
                String agentName,
                Long userId,
                AgentSession session,
                AgentChatRequest request,
                String requestId,
                Model model,
                String sysPrompt,
                Toolkit toolkit,
                CanvasSessionStateStore stateStore,
                List<Msg> inputMsgs,
                int maxIters,
                Set<String> dedicatedCardTools,
                ConfiguredModelCatalog catalog,
                TokenUsageAccumulator accumulator,
                TimelineRecorder recorder,
                String maxItersNotice,
                String maxItersReply,
                Map<String, Object> suspendedCanvasSnapshot,
                List<AgentChatRequest.Attachment> suspendedAttachments) {
            this(agentName, userId, session, request, requestId, model, sysPrompt, toolkit, stateStore, inputMsgs,
                    maxIters, dedicatedCardTools, catalog, accumulator, recorder, maxItersNotice, maxItersReply,
                    suspendedCanvasSnapshot, suspendedAttachments, null);
        }
    }

    /** 挂起断点状态快照（持久化到 agent_session.suspended_state）。 */
    public record SuspendedStateSnapshot(
            String requestId,
            String callId,
            List<Map<String, Object>> questions,
            String agentStateJson,
            List<Long> sessionSkillIds,
            List<String> requestedSkillIds,
            String skillId,
            CreationSettings creationSettings,
            String approvalMode,
            Map<String, Object> canvasSnapshot,
            List<AgentChatRequest.Attachment> attachments,
            Map<String, Object> extraContext
    ) {
        /** 保留不含附件及额外上下文的十参数兼容构造方式。 */
        public SuspendedStateSnapshot(
                String requestId,
                String callId,
                List<Map<String, Object>> questions,
                String agentStateJson,
                List<Long> sessionSkillIds,
                List<String> requestedSkillIds,
                String skillId,
                CreationSettings creationSettings,
                String approvalMode,
                Map<String, Object> canvasSnapshot) {
            this(requestId, callId, questions, agentStateJson, sessionSkillIds, requestedSkillIds,
                    skillId, creationSettings, approvalMode, canvasSnapshot, null, null);
        }

        /** 保留不含额外上下文的十一参数兼容构造方式。 */
        public SuspendedStateSnapshot(
                String requestId,
                String callId,
                List<Map<String, Object>> questions,
                String agentStateJson,
                List<Long> sessionSkillIds,
                List<String> requestedSkillIds,
                String skillId,
                CreationSettings creationSettings,
                String approvalMode,
                Map<String, Object> canvasSnapshot,
                List<AgentChatRequest.Attachment> attachments) {
            this(requestId, callId, questions, agentStateJson, sessionSkillIds, requestedSkillIds,
                    skillId, creationSettings, approvalMode, canvasSnapshot, attachments, null);
        }
    }

    /** 单轮长程执行结果。 */
    public record TurnOutcome(
            String status,
            String message,
            SystemMessage systemMessage,
            List<AgentChoice> choices
    ) {
        /** 保留不含交互选项的三参数兼容构造方式。 */
        public TurnOutcome(String status, String message, SystemMessage systemMessage) {
            this(status, message, systemMessage, List.of());
        }
        public static TurnOutcome completed(String status, String message) {
            return new TurnOutcome(status, message, null, List.of());
        }
        public static TurnOutcome completed(String status, String message, List<AgentChoice> choices) {
            return new TurnOutcome(status, message, null, choices == null ? List.of() : List.copyOf(choices));
        }
        public static TurnOutcome waitingUser(String message) {
            return new TurnOutcome("waiting_user", message, null, List.of());
        }
        public static TurnOutcome canceled(String message) {
            return new TurnOutcome("canceled", message, SystemMessage.of("system.taskCanceled"), List.of());
        }
        public static TurnOutcome failed(String message) {
            return new TurnOutcome("failed", message, SystemMessage.of("system.executionFailed", message), List.of());
        }
    }

    /** 按工具批次聚合记录，对应前端「已执行 N 个工具」。 */
    public static final class ToolBatchTracker {
        private final String batchId;
        private final LinkedHashMap<String, Map<String, Object>> toolsByCallId = new LinkedHashMap<>();

        ToolBatchTracker(String batchId) {
            this.batchId = batchId;
        }

        synchronized void addTool(String callId, String name) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("callId", callId);
            entry.put("name", name);
            entry.put("status", "running");
            toolsByCallId.put(callId, entry);
        }

        synchronized void finishTool(String callId, String status) {
            Map<String, Object> existing = toolsByCallId.get(callId);
            if (existing != null) {
                existing.put("status", status);
            }
        }

        synchronized void finishRemaining(String status) {
            for (Map<String, Object> entry : toolsByCallId.values()) {
                if ("running".equals(entry.get("status"))) {
                    entry.put("status", status);
                }
            }
        }

        String batchId() { return batchId; }
        synchronized int size() { return toolsByCallId.size(); }
        synchronized boolean allFinished() {
            return toolsByCallId.values().stream().noneMatch(item -> "running".equals(item.get("status")));
        }
        synchronized boolean hasError() {
            return toolsByCallId.values().stream().anyMatch(item -> "error".equals(item.get("status")));
        }
        synchronized List<Map<String, Object>> snapshot() {
            return toolsByCallId.values().stream()
                    .map(entry -> (Map<String, Object>) new LinkedHashMap<>(entry))
                    .toList();
        }
    }

    /** 按实际事件出现顺序记录会话时间线项。 */
    public static final class TimelineRecorder {
        private final String roundId;
        private final List<AgentTimelineItem> baseItems;
        private final LinkedHashMap<String, AgentTimelineItem> roundItems = new LinkedHashMap<>();
        private final Map<String, Object> extraMessageMeta = new LinkedHashMap<>();
        private final StringBuilder streamText = new StringBuilder();
        private boolean completed;

        public TimelineRecorder(List<AgentTimelineItem> existing, String roundId) {
            this.baseItems = existing == null ? List.of() : List.copyOf(existing);
            this.roundId = roundId;
        }

        /**
         * 追加当前回合的流式回复片段。
         *
         * @param delta String 模型输出的文本增量
         */
        public synchronized void appendStreamText(String delta) {
            if (StringUtils.hasLength(delta)) {
                streamText.append(delta);
            }
        }

        /**
         * 读取当前回合已累计的流式回复文本快照。
         *
         * @return String 已累计的流式正文
         */
        public synchronized String streamText() {
            return streamText.toString();
        }

        /**
         * 读取当前执行回合的时间线项（不包含历史轮次）。
         *
         * @return List&lt;AgentTimelineItem&gt; 当前回合时间线快照
         */
        public synchronized List<AgentTimelineItem> roundSnapshot() {
            return new ArrayList<>(roundItems.values());
        }

        /**
         * 读取指定 meta 键的字符串列表副本。
         *
         * @param key String meta 键名
         * @return List&lt;String&gt; 已登记的值列表
         */
        public synchronized List<String> messageMetaStrings(String key) {
            if (!StringUtils.hasText(key)) {
                return List.of();
            }
            Object value = extraMessageMeta.get(key);
            if (!(value instanceof List<?> list) || list.isEmpty()) {
                return List.of();
            }
            List<String> copy = new ArrayList<>(list.size());
            for (Object item : list) {
                if (item instanceof String str && StringUtils.hasText(str)) {
                    copy.add(str);
                }
            }
            return copy;
        }

        /**
         * 标记本回合已完成最终状态落库（后续状态请从数据库历史读取）。
         */
        public synchronized void markCompleted() {
            this.completed = true;
        }

        /**
         * 判断本回合是否已完成持久化落库。
         *
         * @return boolean 已完成落库时返回 true
         */
        public synchronized boolean isCompleted() {
            return completed;
        }

        /**
         * 记录需合并写入最终助手消息 meta 的去重字符串集合字段。
         *
         * @param key String meta 键名
         * @param value String 需要追加的值
         */
        @SuppressWarnings("unchecked")
        public synchronized void appendMessageMeta(String key, String value) {
            if (!StringUtils.hasText(key) || !StringUtils.hasText(value)) {
                return;
            }
            List<String> values = (List<String>) extraMessageMeta.computeIfAbsent(key, ignored -> new ArrayList<String>());
            if (!values.contains(value)) {
                values.add(value);
            }
        }

        /**
         * 获取本轮附加的助手消息 meta 快照。
         *
         * @return Map&lt;String, Object&gt; 本轮附加的 meta 字段浅拷贝
         */
        public synchronized Map<String, Object> messageMeta() {
            return new LinkedHashMap<>(extraMessageMeta);
        }

        public synchronized void ensureThinking(String thoughtId) {
            String key = "thinking:" + thoughtId;
            roundItems.computeIfAbsent(key, ignored -> new AgentTimelineItem(
                    thoughtId, roundId, "thinking", "running", "思考过程", "", 0, null, null, System.currentTimeMillis()));
        }

        public synchronized void appendThinking(String thoughtId, String delta) {
            String key = "thinking:" + thoughtId;
            AgentTimelineItem cur = roundItems.get(key);
            if (cur == null) {
                cur = new AgentTimelineItem(thoughtId, roundId, "thinking", "running", "思考过程", "", 0,
                        null, null, System.currentTimeMillis());
            }
            roundItems.put(key, new AgentTimelineItem(
                    cur.id(), roundId, "thinking", cur.status(), "思考过程", cur.text() + delta,
                    cur.durationMs(), null, null, cur.createdAt()));
        }

        public synchronized void finishThinking(String thoughtId, int durationMs) {
            String key = "thinking:" + thoughtId;
            AgentTimelineItem cur = roundItems.get(key);
            if (cur != null) {
                roundItems.put(key, new AgentTimelineItem(
                        cur.id(), roundId, "thinking", "done", "思考过程", cur.text(),
                        durationMs, null, null, cur.createdAt()));
            }
        }

        public synchronized void upsertToolBatch(String batchId, String status, String summary, List<Map<String, Object>> tools) {
            String key = "batch:" + batchId;
            AgentTimelineItem existing = roundItems.get(key);
            long createdAt = existing == null ? System.currentTimeMillis() : existing.createdAt();
            roundItems.put(key, new AgentTimelineItem(
                    batchId, roundId, "tool-batch", status, summary, "", null, null, tools, createdAt));
        }

        public synchronized void recordDocArtifact(String callId, String action, AgentWorkspaceDoc doc) {
            String itemId = "doc-" + doc.docKey() + "-v" + doc.version() + "-" + action + "-" + (callId == null ? "" : callId);
            String key = "doc:" + itemId;
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("docKey", doc.docKey());
            data.put("title", StringUtils.hasText(doc.title()) ? doc.title() : doc.docKey());
            data.put("docType", doc.docType());
            data.put("action", action);
            data.put("canvasNodeId", doc.canvasNodeId());
            data.put("byteSize", doc.byteSize());
            data.put("lineCount", doc.lineCount());
            data.put("version", doc.version());
            roundItems.put(key, new AgentTimelineItem(
                    itemId, roundId, "doc-artifact", action,
                    StringUtils.hasText(doc.title()) ? doc.title() : doc.docKey(), "",
                    null, data, null, System.currentTimeMillis()));
        }

        public synchronized void recordPlanCreated(String planId) {
            roundItems.put("plan:" + planId, new AgentTimelineItem(
                    planId, roundId, "plan", "running", "批量生产计划", "", null,
                    Map.of("planId", planId), null, System.currentTimeMillis()));
        }

        public synchronized void recordAskUser(String callId, List<Map<String, Object>> questions) {
            roundItems.put("ask:" + callId, new AgentTimelineItem(
                    callId, roundId, "ask-user", "waiting_user", "提问中", "", null,
                    Map.of("callId", callId, "questions", questions), null, System.currentTimeMillis()));
        }

        public synchronized void recordFinalText(String messageId, String text, TokenUsageSummary tokenUsage) {
            if (!StringUtils.hasText(text)) return;
            Map<String, Object> data = (tokenUsage != null && tokenUsage.callCount() > 0)
                    ? Map.of("tokenUsage", tokenUsage)
                    : null;
            roundItems.put("text:" + messageId, new AgentTimelineItem(
                    messageId, roundId, "text", "done", "", text, null, data, null, System.currentTimeMillis()));
        }

        public synchronized void appendNotice(String text) {
            String id = "notice-" + UUID.randomUUID();
            roundItems.put(id, new AgentTimelineItem(
                    id, roundId, "text", "done", "", text, null, null, null, System.currentTimeMillis()));
        }

        public synchronized List<AgentTimelineItem> snapshot() {
            List<AgentTimelineItem> combined = new ArrayList<>(baseItems.size() + roundItems.size());
            combined.addAll(baseItems);
            combined.addAll(roundItems.values());
            return combined;
        }
    }
}
