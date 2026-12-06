package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentAction;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentMessage;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.ai.VideoGenerationConstraintSupport;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.dto.VideoGenerationConstraints;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.PromptTemplateType;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.SystemPromptTemplateService;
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
import io.agentscope.core.message.ToolResultState;
import io.agentscope.core.message.AssistantMessage;
import io.agentscope.core.message.GenerateReason;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.Model;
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
 * 画布长程 ReAct 执行引擎，替换原 Canvas 一次性 CreationPlan 规划循环。
 * <p>
 * 支持交错式思考（ThinkingBlock）、单轮并行工具执行、工作区文档落盘并直接同步画布文本节点、
 * 写后自检、批量生产计划派发，以及 {@code ask_user_questions} 工具级断点挂起与恢复。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:15
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class CanvasAgenticRunner {

    private static final int MAX_ITERS = 40;
    private static final int MAX_HISTORY_TURNS = 16;

    /** 不折叠入 tool-batch 胶囊的工具（它们有专属的卡片或提问展示） */
    private static final Set<String> DEDICATED_CARD_TOOLS = Set.of(
            "doc_write", "doc_edit", "doc_read", "ask_user_questions");

    private static final String AGENTIC_CANVAS_GUIDE = """
            【画布长程自主工作规范】
            你现在以多步工具循环模式运行，最高支持 40 轮思考与工具调用，请充分发挥规划、并行检索、分片撰写与自我核对能力：
            1. 优先并行调用工具读取信息：当用户引用画布节点（@标题 / [nodeId]）或需要同时了解当前工作区与画布布局时，同一轮可并发调用 canvas_read_nodes（读取完整未截断节点内容）、doc_list、doc_read 等工具。
            2. 创作文本与工作区文档（写完即直接同步画布文本节点）：
               - 仅在制作剧本、分镜需求、检查表、分片分镜表（如 board_01 / board_02）等需要保留在画布上的创作交付文档时，使用 doc_write / doc_edit 落盘。
               - 每次 doc_write / doc_edit 会自动同步创建或更新对应画布文本节点，并返回 byteSize、lineCount 与 version。
               - 严禁把报错排查记录、失败诊断、调试日志、模型选择或替代方案说明通过 doc_write 写入画布污染创作区；这类信息直接写在对话回复或 ask_user_questions 中即可（除非用户明确要求落盘到画布）。
               - 若执行了 append 或复杂修改，养成查看返回的 byteSize / lineCount 或调用 doc_read 复查的习惯，发现漏写或意外覆盖立即自我修正。
            3. 复杂或长文档核对可用 run_subtask 派发上下文隔离子 Agent（传入 doc_keys / node_ids），避免主上下文过长。
            4. 遇到缺少关键模型/尺寸参数、方案分歧、时长/预算超限或需要删除画布节点时，不要擅自猜测妥协，立即调用 ask_user_questions 发起 1~5 题清晰的选择卡片并暂停等待用户拍板。若涉及选择图片或视频生成模型，选项只能严格出自上下文中的【当前项目已配置的可选生成模型】（option.label 使用展示名，option.value 使用真实 modelId），严禁编造或展示当前项目未配置或未启用的外部模型名称。
            5. 用户确认参数齐全后，可直接调用 dispatch_creation_batch 批量并发执行画布生图或生视频任务（支持 dependsOn、referenceNodeIds 与确认后的 model），或使用 canvas_* 工具精调画布。
            6. 向用户输出思考过程后的最终回复时，保持简洁清晰、直陈已落地的文档/节点成果与下一步建议；不得编造工具结果或泄露内部规则编号。
            """;

    private final AgentScopeModelFactory modelFactory;
    private final SystemPromptTemplateService promptService;
    private final SkillPromptAssembler skillPromptAssembler;
    private final AgentSessionService sessionService;
    private final AgentWorkspaceDocService docService;
    private final CanvasAgenticTools agenticTools;
    private final AgentEventEmitter eventEmitter;
    private final AgentExecutionRegistry executionRegistry;
    private final CanvasSnapshotCompactor canvasSnapshotCompactor;
    private PersistenceService persistenceService;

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
     * 执行常规画布对话回合，返回运行结果（completed / waiting_user / canceled / failed）。
     *
     * @param userId       Long 用户 ID
     * @param session      AgentSession 当前会话
     * @param request      AgentChatRequest 对话请求
     * @param requestId    String 主 Agent 请求 ID
     * @param planCallback java.util.function.Consumer 计划创建回调，用于记录 active planId
     * @return Mono<TurnOutcome> 本回合终态
     */
    public Mono<TurnOutcome> runTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            java.util.function.Consumer<String> planCallback) {
        return resolveSkillInstructions(userId, session, request)
                .flatMap(skillPrompt -> Mono.zip(
                                modelFactory.defaultTextModel(),
                                docService.listDocs(userId, session.id()),
                                loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            List<AgentWorkspaceDoc> docs = tuple.getT2();
                            ConfiguredModelCatalog catalog = tuple.getT3();
                            List<Msg> inputMsgs = buildFreshMessages(session, request, docs, catalog);
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), null);
                            return executeLoop(userId, session, request, requestId, model, skillPrompt,
                                    catalog, stateStore, inputMsgs, false, planCallback);
                        }));
    }

    /**
     * 从 ask_user_questions 挂起断点恢复并续跑 ReAct 循环。
     *
     * @param userId       Long 用户 ID
     * @param session      AgentSession 当前会话
     * @param request      AgentChatRequest 携带 resumeQuestionPayload 的恢复请求
     * @param requestId    String 当前恢复请求 ID
     * @param planCallback java.util.function.Consumer 计划创建回调
     * @return Mono<TurnOutcome> 恢复后的回合终态
     */
    public Mono<TurnOutcome> resumeTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            java.util.function.Consumer<String> planCallback) {
        SuspendedStateSnapshot suspended = parseSuspendedState(session.suspendedState());
        Map<String, Object> resumePayload = request.resumeQuestionPayload() == null
                ? Map.of() : request.resumeQuestionPayload();
        String expectedCallId = suspended == null ? "" : str(suspended.callId());
        String submittedCallId = str(resumePayload.get("callId"));
        if (suspended == null || !StringUtils.hasText(suspended.agentStateJson())
                || (StringUtils.hasText(submittedCallId) && !submittedCallId.equals(expectedCallId))) {
            return Mono.just(TurnOutcome.failed("当前没有可恢复的提问断点或提问已过期，请直接发送消息继续。"));
        }
        boolean skipped = Boolean.TRUE.equals(resumePayload.get("skipped"));
        Object answers = resumePayload.get("answers");
        boolean manualApproved = !skipped && answersIndicatesApproval(answers);

        AgentChatRequest effectiveRequest = mergeSuspendedContextIntoRequest(request, suspended);
        List<AgentTimelineItem> updatedTimeline = markQuestionAnsweredInTimeline(
                session.timeline(), expectedCallId, skipped, answers);
        AgentSession updatedSession = new AgentSession(
                session.id(), session.userId(), session.title(), session.profile(),
                session.messages(), session.skillIds(), updatedTimeline, null,
                session.createdAt(), session.updatedAt());

        String toolResultJson = JSON.toJSONString(Map.of(
                "ok", true,
                "skipped", skipped,
                "answers", answers == null ? List.of() : answers));
        ToolResultBlock answerBlock = ToolResultBlock.of(
                expectedCallId, "ask_user_questions", TextBlock.builder().text(toolResultJson).build());
        Msg resumeMsg = Msg.builder()
                .role(MsgRole.TOOL)
                .content(List.of(answerBlock))
                .build();

        return sessionService.updateSuspendedState(userId, session.id(), null)
                .then(sessionService.updateSessionTimeline(userId, session.id(), updatedTimeline))
                .then(resolveSkillInstructions(userId, updatedSession, effectiveRequest))
                .flatMap(skillPrompt -> Mono.zip(modelFactory.defaultTextModel(), loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            ConfiguredModelCatalog catalog = tuple.getT2();
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), suspended.agentStateJson());
                            return executeLoop(userId, updatedSession, effectiveRequest, requestId, model,
                                    skillPrompt, catalog, stateStore, List.of(resumeMsg), manualApproved, planCallback);
                        }));
    }

    private Mono<TurnOutcome> executeLoop(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            Model model,
            String skillPrompt,
            ConfiguredModelCatalog catalog,
            CanvasSessionStateStore stateStore,
            List<Msg> inputMsgs,
            boolean manualApproved,
            java.util.function.Consumer<String> planCallback) {
        TimelineRecorder recorder = new TimelineRecorder(
                session.timeline() == null ? List.of() : session.timeline(), requestId);
        AtomicReference<ReActAgent> agentRef = new AtomicReference<>();

        AtomicReference<Map<String, Object>> liveSnapshotRef = new AtomicReference<>(
                request.canvasSnapshot() == null ? Map.of() : request.canvasSnapshot());

        CanvasAgenticTools.RunContext toolContext = new CanvasAgenticTools.RunContext() {
            @Override public Long userId() { return userId; }
            @Override public String sessionId() { return session.id(); }
            @Override public String requestId() { return requestId; }
            @Override public AgentChatRequest request() { return request; }
            @Override public Model model() { return model; }
            @Override public String skillPrompt() { return skillPrompt; }
            @Override public String approvalMode() { return "manual".equals(request.approvalMode()) ? "manual" : "auto"; }
            @Override public String latestUserMessage() { return request.message() == null ? "" : request.message(); }
            @Override public boolean manualApproved() { return manualApproved; }
            @Override public boolean allowDeleteWithoutConfirm() { return manualApproved; }
            @Override public Map<String, Object> rawCanvasSnapshot() { return liveSnapshotRef.get(); }
            @Override public void updateCanvasSnapshot(Map<String, Object> snapshot) {
                if (snapshot != null && !snapshot.isEmpty()) {
                    liveSnapshotRef.set(snapshot);
                }
            }
            @Override public boolean configuredModelCatalogLoaded() { return catalog.loaded(); }
            @Override public List<ConfiguredModelOption> configuredModels() { return catalog.models(); }
            @Override public void onPlanCreated(String planId) {
                if (planCallback != null) planCallback.accept(planId);
                recorder.recordPlanCreated(planId);
            }
            @Override public void onDocArtifact(String callId, String action, AgentWorkspaceDoc doc) {
                recorder.recordDocArtifact(callId, action, doc);
            }
        };

        Toolkit toolkit = agenticTools.buildMainToolkit(toolContext);
        String sysPrompt = buildSystemPrompt(skillPrompt);
        ReActAgent agent = ReActAgent.builder()
                .name("canvas-agent")
                .sysPrompt(sysPrompt)
                .model(model)
                .toolkit(toolkit)
                .stateStore(stateStore)
                .maxIters(MAX_ITERS)
                .build();
        agentRef.set(agent);

        RuntimeContext runtimeContext = RuntimeContext.builder()
                .sessionId(session.id())
                .userId(String.valueOf(userId))
                .build();

        String assistantMessageId = UUID.randomUUID().toString();
        AtomicReference<Msg> finalResultRef = new AtomicReference<>();
        StringBuilder finalTextBuffer = new StringBuilder();
        Map<String, Long> thinkingStarts = new ConcurrentHashMap<>();
        Map<String, ToolBatchTracker> activeBatches = new ConcurrentHashMap<>();
        Map<String, ToolBatchTracker> batchesByCallId = new ConcurrentHashMap<>();
        Set<String> emittedToolIds = Collections.synchronizedSet(new LinkedHashSet<>());

        return agent.streamEvents(inputMsgs, runtimeContext)
                .timeout(Duration.ofMinutes(15))
                .doOnNext(event -> {
                    if (executionRegistry.isCancelRequested(session.id())) {
                        agent.interrupt(runtimeContext);
                        return;
                    }
                    handleAgentEvent(
                            userId, session.id(), requestId, assistantMessageId, event,
                            recorder, thinkingStarts, activeBatches, batchesByCallId, emittedToolIds,
                            finalTextBuffer, finalResultRef);
                })
                .then(Mono.defer(() -> {
                    flushUnfinishedToolBatches(userId, session.id(), activeBatches, recorder);
                    return finalizeTurn(
                            userId, session, request, requestId, assistantMessageId, catalog,
                            recorder, stateStore, finalResultRef.get(), finalTextBuffer.toString());
                }))
                .onErrorResume(error -> {
                    if (executionRegistry.isCancelRequested(session.id())) {
                        return sessionService.updateSessionTimeline(userId, session.id(), recorder.snapshot())
                                .thenReturn(TurnOutcome.canceled("已停止生成"));
                    }
                    log.error("画布长程 Agent 执行异常: sessionId={}, requestId={}", session.id(), requestId, error);
                    return sessionService.updateSessionTimeline(userId, session.id(), recorder.snapshot())
                            .thenReturn(TurnOutcome.failed(error.getMessage() == null ? "执行失败" : error.getMessage()));
                })
                .doFinally(signal -> {
                    ReActAgent created = agentRef.get();
                    if (created != null) {
                        created.close();
                    }
                });
    }

    private void handleAgentEvent(
            Long userId,
            String sessionId,
            String requestId,
            String assistantMessageId,
            io.agentscope.core.event.AgentEvent event,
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
            if (!DEDICATED_CARD_TOOLS.contains(toolName)) {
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
            if (!DEDICATED_CARD_TOOLS.contains(toolName)) {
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
                eventEmitter.emit(userId, AgentEvent.textDelta(sessionId, assistantMessageId, delta));
            }
        } else if (event instanceof ExceedMaxItersEvent) {
            recorder.appendNotice("已达到最大推理步数上限（" + MAX_ITERS + " 步），请查看当前已同步成果。");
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
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            String assistantMessageId,
            ConfiguredModelCatalog catalog,
            TimelineRecorder recorder,
            CanvasSessionStateStore stateStore,
            Msg resultMsg,
            String streamedText) {
        if (executionRegistry.isCancelRequested(session.id())) {
            return sessionService.updateSessionTimeline(userId, session.id(), recorder.snapshot())
                    .thenReturn(TurnOutcome.canceled("已停止生成"));
        }

        if (resultMsg != null && resultMsg.getGenerateReason() == GenerateReason.TOOL_SUSPENDED) {
            ToolUseBlock askTool = resultMsg.getContentBlocks(ToolUseBlock.class).stream()
                    .filter(block -> "ask_user_questions".equals(block.getName()))
                    .findFirst()
                    .orElse(null);
            if (askTool != null) {
                List<Map<String, Object>> questions = normalizeQuestions(askTool.getInput(), catalog);
                String agentStateJson = stateStore.exportAgentStateJson(String.valueOf(userId), session.id());
                SuspendedStateSnapshot snapshot = new SuspendedStateSnapshot(
                        requestId, askTool.getId(), questions, agentStateJson,
                        session.skillIds(), request.skillIds(), request.skillId(),
                        request.creationSettings(), request.approvalMode(),
                        canvasSnapshotCompactor.compact(request.canvasSnapshot()));
                recorder.recordAskUser(askTool.getId(), questions);
                List<AgentTimelineItem> timelineSnapshot = recorder.snapshot();
                return sessionService.updateSuspendedState(userId, session.id(), JSON.toJSONString(snapshot))
                        .then(sessionService.updateSessionTimeline(userId, session.id(), timelineSnapshot))
                        .then(Mono.fromRunnable(() -> eventEmitter.emit(userId,
                                AgentEvent.askUserQuestion(session.id(), requestId, askTool.getId(), questions))))
                        .thenReturn(TurnOutcome.waitingUser("等待用户确认"));
            }
        }

        String rawReply = resultMsg != null && StringUtils.hasText(resultMsg.getTextContent())
                ? resultMsg.getTextContent()
                : streamedText;
        SkillPromptActions.NormalizedReply normalized = SkillPromptActions.normalizeReply(rawReply);
        String finalText = normalized.text();
        if (!StringUtils.hasText(finalText) && resultMsg != null && resultMsg.getGenerateReason() == GenerateReason.MAX_ITERATIONS) {
            finalText = "已达到本轮最大执行步数，当前创作文档已同步到画布。";
        }
        AgentAction action = normalized.choices() != null && !normalized.choices().isEmpty()
                ? AgentAction.choice(normalized.choices())
                : null;
        recorder.recordFinalText(assistantMessageId, finalText);
        List<AgentTimelineItem> timelineSnapshot = recorder.snapshot();
        String finalReplyCopy = finalText == null ? "" : finalText;
        return sessionService.appendAssistantMessage(session.id(), assistantMessageId, finalReplyCopy)
                .then(sessionService.updateSessionTimeline(userId, session.id(), timelineSnapshot))
                .then(Mono.fromRunnable(() -> eventEmitter.emit(userId,
                        AgentEvent.taskComplete(session.id(), assistantMessageId, finalReplyCopy, action))))
                .thenReturn(TurnOutcome.completed("success", finalReplyCopy));
    }

    private Mono<String> resolveSkillInstructions(Long userId, AgentSession session, AgentChatRequest request) {
        List<Long> requested = skillPromptAssembler.resolveEffectiveSkillIds(
                skillPromptAssembler.parseRequestedSkillIds(request.skillIds(), request.skillId()),
                session.skillIds());
        if (requested.isEmpty()) {
            return Mono.just("");
        }
        return skillPromptAssembler.resolve(userId, CreationEntrySource.CANVAS, requested, true)
                .map(SkillPromptAssembler.ResolvedSkills::combinedSystemPrompt)
                .onErrorResume(err -> {
                    log.warn("加载画布技能指令失败，继续执行: sessionId={}, reason={}", session.id(), err.getMessage());
                    return Mono.just("");
                });
    }

    private String buildSystemPrompt(String skillPrompt) {
        StringBuilder builder = new StringBuilder();
        builder.append(promptService.get(PromptTemplateType.AGENT_CANVAS))
                .append("\n\n")
                .append(promptService.get(PromptTemplateType.AGENT_USER_ACTIONS))
                .append("\n\n")
                .append(AGENTIC_CANVAS_GUIDE);
        if (StringUtils.hasText(skillPrompt)) {
            builder.append("\n\n【当前加载技能规范与流程指南】\n").append(skillPrompt);
        }
        return builder.toString();
    }

    private List<Msg> buildFreshMessages(
            AgentSession session,
            AgentChatRequest request,
            List<AgentWorkspaceDoc> docs,
            ConfiguredModelCatalog catalog) {
        List<Msg> msgs = new ArrayList<>();
        List<AgentMessage> persisted = session.messages() == null ? List.of() : session.messages();
        int start = Math.max(0, persisted.size() - MAX_HISTORY_TURNS);
        // 跳过刚入库的最后一条当前用户消息，避免在下方上下文拼装后重复注入两次。
        int limit = persisted.size();
        if (limit > 0 && "user".equals(persisted.get(limit - 1).role())
                && request.message() != null && request.message().equals(persisted.get(limit - 1).text())) {
            limit--;
        }
        for (int i = start; i < limit; i++) {
            AgentMessage msg = persisted.get(i);
            if (!StringUtils.hasText(msg.text())) continue;
            if ("user".equals(msg.role())) {
                msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(msg.text()).build())).build());
            } else if ("assistant".equals(msg.role())) {
                msgs.add(AssistantMessage.builder().content(List.of(TextBlock.builder().text(msg.text()).build())).build());
            }
        }

        StringBuilder currentUserContent = new StringBuilder(request.message() == null ? "" : request.message());
        if (request.references() != null && !request.references().isEmpty()) {
            currentUserContent.append("\n\n【用户引用的画布节点与资料（可配合 canvas_read_nodes 获取完整正文）】\n")
                    .append(JSON.toJSONString(request.references()));
        }
        if (docs != null && !docs.isEmpty()) {
            List<Map<String, Object>> docSummaries = docs.stream().map(doc -> {
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("docKey", doc.docKey());
                row.put("title", doc.title());
                row.put("docType", doc.docType());
                row.put("byteSize", doc.byteSize());
                row.put("version", doc.version());
                row.put("canvasNodeId", doc.canvasNodeId());
                return row;
            }).toList();
            currentUserContent.append("\n\n【当前工作区已有文档列表（可通过 doc_read 读取全文）】\n")
                    .append(JSON.toJSONString(docSummaries));
        }
        if (request.canvasSnapshot() != null && !request.canvasSnapshot().isEmpty()) {
            Map<String, Object> compacted = canvasSnapshotCompactor.compact(request.canvasSnapshot());
            currentUserContent.append("\n\n【当前画布结构快照（文本节点仅显示摘要，完整内容请调用 canvas_read_nodes）】\n")
                    .append(JSON.toJSONString(compacted));
        }
        if (request.creationSettings() != null) {
            currentUserContent.append("\n\n【当前页面生成约束（不可擅自更改已锁定字段）】\n")
                    .append(JSON.toJSONString(request.creationSettings()));
        }
        if (catalog != null && catalog.loaded()) {
            currentUserContent.append("\n\n【当前项目已配置的可选生成模型（仅限下列启用且渠道完整的可选模型，严禁虚构或推荐未配置模型）】\n")
                    .append(JSON.toJSONString(buildPromptModelDirectory(catalog.models())));
        }
        if ("manual".equals(request.approvalMode())) {
            currentUserContent.append("\n\n【审批模式】manual（触发批量/高成本生成或删除前须先 ask_user_questions 确认）");
        }
        msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(currentUserContent.toString()).build())).build());
        return msgs;
    }

    private List<Map<String, Object>> normalizeQuestions(Map<String, Object> input, ConfiguredModelCatalog catalog) {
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
                    opts.add(opt);
                }
            }
            item.put("options", normalizeModelQuestionOptions(effectiveId, qText, opts, catalog));
            result.add(item);
        }
        return result;
    }

    private List<Map<String, Object>> normalizeModelQuestionOptions(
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
        // 模型类提问至少补充真实可选模型（最多 6 个），彻底剔除大模型编造或已禁用的外部模型名。
        if (normalized.size() < Math.min(2, scopedCatalog.size())) {
            for (ConfiguredModelOption option : scopedCatalog) {
                if (normalized.size() >= 6) break;
                if (!seenValues.add(option.modelId())) continue;
                Map<String, Object> opt = new LinkedHashMap<>();
                opt.put("label", option.isDefault() ? option.label() + "（当前默认）" : option.label());
                opt.put("value", option.modelId());
                String desc = buildModelOptionDescription(option);
                if (StringUtils.hasText(desc)) opt.put("description", desc);
                normalized.add(opt);
            }
        }
        return normalized.isEmpty() ? rawOptions : normalized;
    }

    private String detectTargetModelType(String id, String question) {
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

    private ConfiguredModelOption resolveQuestionOptionModel(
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

    private Mono<ConfiguredModelCatalog> loadConfiguredModelCatalog() {
        if (persistenceService == null) {
            return Mono.just(ConfiguredModelCatalog.NOT_LOADED);
        }
        return Mono.zip(
                        persistenceService.getPlatformAiChannels().defaultIfEmpty(List.of()),
                        persistenceService.getPlatformModelConfigs().defaultIfEmpty(List.of()))
                .map(tuple -> new ConfiguredModelCatalog(true, buildConfiguredModelOptions(tuple.getT1(), tuple.getT2())))
                .onErrorResume(err -> {
                    log.warn("加载画布可选生成模型列表失败，降级继续执行: {}", err.getMessage());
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

    private DurationRange resolveVideoDurationRange(String modelType, PersistenceDtos.ModelConfig cfg) {
        if (!"video".equals(modelType)) {
            return new DurationRange(null, null);
        }
        VideoBillingConfiguration billing = cfg.videoBillingConfiguration();
        if (billing != null && (billing.minimumDurationSeconds() != null || billing.maximumDurationSeconds() != null)) {
            return new DurationRange(billing.minimumDurationSeconds(), billing.maximumDurationSeconds());
        }
        Map<String, VideoGenerationConstraints> custom = Boolean.TRUE.equals(cfg.isCustomModel())
                ? VideoGenerationConstraintSupport.constraintsByMode(cfg.customModelConfig()) : Map.of();
        Integer min = null;
        Integer max = null;
        for (VideoGenerationConstraints c : custom.values()) {
            if (c.minimumDurationSeconds() != null && (min == null || c.minimumDurationSeconds() < min)) {
                min = c.minimumDurationSeconds();
            }
            if (c.maximumDurationSeconds() != null && (max == null || c.maximumDurationSeconds() > max)) {
                max = c.maximumDurationSeconds();
            }
        }
        return new DurationRange(min, max);
    }

    private Map<String, Object> buildPromptModelDirectory(List<ConfiguredModelOption> options) {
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

    private String buildModelOptionDescription(ConfiguredModelOption opt) {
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

    private record DurationRange(Integer minSeconds, Integer maxSeconds) {}

    private record ConfiguredModelCatalog(boolean loaded, List<ConfiguredModelOption> models) {
        static final ConfiguredModelCatalog NOT_LOADED = new ConfiguredModelCatalog(false, List.of());
    }

    private boolean answersIndicatesApproval(Object answers) {
        if (answers == null) return false;
        String text = JSON.toJSONString(answers).toLowerCase(java.util.Locale.ROOT);
        return !text.contains("拒绝") && !text.contains("取消") && !text.contains("reject") && !text.contains("cancel");
    }

    private AgentChatRequest mergeSuspendedContextIntoRequest(AgentChatRequest request, SuspendedStateSnapshot suspended) {
        CreationSettings settings = request.creationSettings() != null ? request.creationSettings() : suspended.creationSettings();
        Map<String, Object> snapshot = request.canvasSnapshot() != null && !request.canvasSnapshot().isEmpty()
                ? request.canvasSnapshot() : suspended.canvasSnapshot();
        List<String> skillIds = request.skillIds() != null ? request.skillIds() : suspended.requestedSkillIds();
        String skillId = StringUtils.hasText(request.skillId()) ? request.skillId() : suspended.skillId();
        String approvalMode = StringUtils.hasText(request.approvalMode()) ? request.approvalMode() : suspended.approvalMode();
        return new AgentChatRequest(
                request.sessionId(), CreationEntrySource.CANVAS, request.message(), snapshot,
                request.references(), request.attachments(), request.history(), settings,
                skillId, skillIds, request.settingGraphNodeId(), request.settingGraphSkillSnapshot(),
                request.mode(), approvalMode, request.videoModelCapabilities(), request.resumeQuestionPayload());
    }

    private List<AgentTimelineItem> markQuestionAnsweredInTimeline(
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
                next.add(new AgentTimelineItem(
                        item.id(), item.roundId(), item.kind(), skipped ? "skipped" : "answered",
                        item.title(), item.text(), item.durationMs(), data, item.tools(), item.createdAt()));
            } else {
                next.add(item);
            }
        }
        return next;
    }

    private SuspendedStateSnapshot parseSuspendedState(String json) {
        if (!StringUtils.hasText(json)) return null;
        try {
            return JSON.parseObject(json, SuspendedStateSnapshot.class);
        } catch (Exception exception) {
            log.warn("解析画布挂起断点状态失败: {}", exception.getMessage());
            return null;
        }
    }

    private String str(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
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
            Map<String, Object> canvasSnapshot
    ) {
    }

    /** 单轮长程执行结果。 */
    public record TurnOutcome(
            String status,
            String message,
            SystemMessage systemMessage
    ) {
        public static TurnOutcome completed(String status, String message) {
            return new TurnOutcome(status, message, null);
        }
        public static TurnOutcome waitingUser(String message) {
            return new TurnOutcome("waiting_user", message, null);
        }
        public static TurnOutcome canceled(String message) {
            return new TurnOutcome("canceled", message, SystemMessage.of("system.taskCanceled"));
        }
        public static TurnOutcome failed(String message) {
            return new TurnOutcome("failed", message, SystemMessage.of("system.executionFailed", message));
        }
    }

    /** 按工具批次聚合记录，对应前端「已执行 N 个工具」。 */
    private static final class ToolBatchTracker {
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
    private static final class TimelineRecorder {
        private final String roundId;
        private final List<AgentTimelineItem> baseItems;
        private final LinkedHashMap<String, AgentTimelineItem> roundItems = new LinkedHashMap<>();

        TimelineRecorder(List<AgentTimelineItem> existing, String roundId) {
            this.baseItems = existing == null ? List.of() : List.copyOf(existing);
            this.roundId = roundId;
        }

        synchronized void ensureThinking(String thoughtId) {
            String key = "thinking:" + thoughtId;
            roundItems.computeIfAbsent(key, ignored -> new AgentTimelineItem(
                    thoughtId, roundId, "thinking", "running", "思考过程", "", 0, null, null, System.currentTimeMillis()));
        }

        synchronized void appendThinking(String thoughtId, String delta) {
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

        synchronized void finishThinking(String thoughtId, int durationMs) {
            String key = "thinking:" + thoughtId;
            AgentTimelineItem cur = roundItems.get(key);
            if (cur != null) {
                roundItems.put(key, new AgentTimelineItem(
                        cur.id(), roundId, "thinking", "done", "思考过程", cur.text(),
                        durationMs, null, null, cur.createdAt()));
            }
        }

        synchronized void upsertToolBatch(String batchId, String status, String summary, List<Map<String, Object>> tools) {
            String key = "batch:" + batchId;
            AgentTimelineItem existing = roundItems.get(key);
            long createdAt = existing == null ? System.currentTimeMillis() : existing.createdAt();
            roundItems.put(key, new AgentTimelineItem(
                    batchId, roundId, "tool-batch", status, summary, "", null, null, tools, createdAt));
        }

        synchronized void recordDocArtifact(String callId, String action, AgentWorkspaceDoc doc) {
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

        synchronized void recordPlanCreated(String planId) {
            roundItems.put("plan:" + planId, new AgentTimelineItem(
                    planId, roundId, "plan", "running", "批量生产计划", "", null,
                    Map.of("planId", planId), null, System.currentTimeMillis()));
        }

        synchronized void recordAskUser(String callId, List<Map<String, Object>> questions) {
            roundItems.put("ask:" + callId, new AgentTimelineItem(
                    callId, roundId, "ask-user", "waiting_user", "提问中", "", null,
                    Map.of("callId", callId, "questions", questions), null, System.currentTimeMillis()));
        }

        synchronized void recordFinalText(String messageId, String text) {
            if (!StringUtils.hasText(text)) return;
            roundItems.put("text:" + messageId, new AgentTimelineItem(
                    messageId, roundId, "text", "done", "", text, null, null, null, System.currentTimeMillis()));
        }

        synchronized void appendNotice(String text) {
            String id = "notice-" + UUID.randomUUID();
            roundItems.put(id, new AgentTimelineItem(
                    id, roundId, "text", "done", "", text, null, null, null, System.currentTimeMillis()));
        }

        synchronized List<AgentTimelineItem> snapshot() {
            List<AgentTimelineItem> combined = new ArrayList<>(baseItems.size() + roundItems.size());
            combined.addAll(baseItems);
            combined.addAll(roundItems.values());
            return combined;
        }
    }
}
