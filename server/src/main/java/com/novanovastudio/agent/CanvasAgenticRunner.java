package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.AgenticLoopRunner.ConfiguredModelCatalog;
import com.novanovastudio.agent.AgenticLoopRunner.LoopSpec;
import com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot;
import com.novanovastudio.agent.AgenticLoopRunner.TimelineRecorder;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentChoice;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.service.ChannelModelConfigService;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.PromptTemplateType;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.SystemPromptTemplateService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.Model;
import io.agentscope.core.tool.Toolkit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 画布长程 ReAct 执行引擎，基于通用 {@link AgenticLoopRunner} 运行画布专属工具集。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:15
 */
@Component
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
            6. 剧本与全能创作专项工作流：
               - 收到「全能创作」请求时：先调用 canvas_parse_script_structure 解析目标节点；若 needsEpisodeSelection=true（多集剧本）且用户尚未指定集数，先调用 ask_user_questions 请用户选择目标集数、画幅比例与视觉风格（选集题的问题描述中必须提示“为保证画布流畅与生成速度，建议每次选择 1~3 集”，且选项首位提供「仅第 1 集（推荐，约 1~2 分钟）」，其次提供「前 3 集（约 3~5 分钟）」）；若 nodeRole 为 episode 或 scene（或 needsEpisodeSelection=false）或用户已确认，立即调用 canvas_run_omnipotent_script_creation（该工具会自动识别并复用画布上已存在的分集、场次、分镜规划、视频与资产图节点，不会重复创建）。铺完节点后，立即调用 ask_user_questions 告知已复用/已创建的节点数量与待生成资产图清单，询问用户选择图片模型并确认是否批量生成缺失资产图（提供「暂不生成，我先手动调整」选项）。若用户确认生成资产图，必须调用 dispatch_creation_batch 并在每个任务中传回对应资产节点的 nodeId 进行原地生成，严禁新建重复图片节点；视频节点始终留给用户手动点击生成，不得自动触发。
               - 收到「生成角色图 / 生成场景图 / 生成道具图」请求时：先调用 canvas_prepare_script_asset_nodes（asset_kinds 对应 ["character"] / ["scene"] / ["prop"]）在画布创建预填设定提示词的待生图图片节点并连线，随后立即调用 ask_user_questions 请用户确认图片模型、画幅尺寸及是否立即批量生成（含「暂不生成」选项）。用户确认后调用 dispatch_creation_batch 并传回每个资产节点的 nodeId 原地生成。
            7. 向用户输出思考过程后的最终回复时，保持简洁清晰、直陈已落地的文档/节点成果与下一步建议；不得编造工具结果或泄露内部规则编号。
            """;

    private final AgentScopeModelFactory modelFactory;
    private final SystemPromptTemplateService promptService;
    private final SkillPromptAssembler skillPromptAssembler;
    private final AgentSessionService sessionService;
    private final AgentWorkspaceDocService docService;
    private final CanvasAgenticTools agenticTools;
    private final CanvasSnapshotCompactor canvasSnapshotCompactor;
    private final AgenticLoopRunner loopRunner;

    /** 兼容测试直接传入既有九参构建实例。 */
    public CanvasAgenticRunner(
            AgentScopeModelFactory modelFactory,
            SystemPromptTemplateService promptService,
            SkillPromptAssembler skillPromptAssembler,
            AgentSessionService sessionService,
            AgentWorkspaceDocService docService,
            CanvasAgenticTools agenticTools,
            AgentEventEmitter eventEmitter,
            AgentExecutionRegistry executionRegistry,
            CanvasSnapshotCompactor canvasSnapshotCompactor) {
        this(modelFactory, promptService, skillPromptAssembler, sessionService, docService, agenticTools,
                canvasSnapshotCompactor, new AgenticLoopRunner(sessionService, eventEmitter, executionRegistry));
    }

    /** Spring 优先注入共享 {@link AgenticLoopRunner}。 */
    @Autowired
    public CanvasAgenticRunner(
            AgentScopeModelFactory modelFactory,
            SystemPromptTemplateService promptService,
            SkillPromptAssembler skillPromptAssembler,
            AgentSessionService sessionService,
            AgentWorkspaceDocService docService,
            CanvasAgenticTools agenticTools,
            CanvasSnapshotCompactor canvasSnapshotCompactor,
            AgenticLoopRunner loopRunner) {
        this.modelFactory = modelFactory;
        this.promptService = promptService;
        this.skillPromptAssembler = skillPromptAssembler;
        this.sessionService = sessionService;
        this.docService = docService;
        this.agenticTools = agenticTools;
        this.canvasSnapshotCompactor = canvasSnapshotCompactor;
        this.loopRunner = loopRunner;
    }

    /**
     * 注入持久化服务，用于读取当前项目已启用的渠道与生成模型目录。
     *
     * @param persistenceService PersistenceService 持久化服务（单元测试未注入时可为空）
     */
    @Autowired(required = false)
    public void setPersistenceService(PersistenceService persistenceService) {
        loopRunner.setPersistenceService(persistenceService);
    }

    /**
     * 注入渠道模型配置服务，用于读取当前项目已启用的渠道与生成模型目录。
     *
     * @param channelModelConfigService ChannelModelConfigService 渠道模型配置服务（单元测试未注入时可为空）
     */
    @Autowired(required = false)
    public void setChannelModelConfigService(ChannelModelConfigService channelModelConfigService) {
        loopRunner.setChannelModelConfigService(channelModelConfigService);
    }

    /** 执行常规画布对话回合，返回运行结果（completed / waiting_user / canceled / failed）。 */
    public Mono<TurnOutcome> runTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            java.util.function.Consumer<String> planCallback) {
        String selectedTextModel = request.creationSettings() == null ? null : request.creationSettings().textModel();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, CreationEntrySource.CANVAS, "画布Agent对话", requestId, accumulator);
        return resolveSkillInstructions(userId, session, request)
                .flatMap(skillPrompt -> Mono.zip(
                                modelFactory.resolveBillableTextModel(selectedTextModel, billingContext)
                                        .map(AgentScopeModelFactory.TextModelSelection::agentModel),
                                docService.listDocs(userId, session.id()),
                                loopRunner.loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            List<AgentWorkspaceDoc> docs = tuple.getT2();
                            ConfiguredModelCatalog catalog = tuple.getT3();
                            List<Msg> inputMsgs = buildFreshMessages(session, request, docs, catalog);
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), null);
                            return executeLoop(userId, session, request, requestId, model, skillPrompt,
                                    catalog, stateStore, inputMsgs, false, accumulator, planCallback);
                        }));
    }

    /** 从 ask_user_questions 挂起断点恢复并续跑 ReAct 循环。 */
    public Mono<TurnOutcome> resumeTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            java.util.function.Consumer<String> planCallback) {
        SuspendedStateSnapshot suspended = AgenticLoopRunner.parseSuspendedState(session.suspendedState());
        Map<String, Object> resumePayload = request.resumeQuestionPayload() == null
                ? Map.of() : request.resumeQuestionPayload();
        String expectedCallId = suspended == null ? "" : (suspended.callId() == null ? "" : suspended.callId().trim());
        Object rawSubmittedCallId = resumePayload.get("callId");
        String submittedCallId = rawSubmittedCallId == null ? "" : String.valueOf(rawSubmittedCallId).trim();
        if (suspended == null || !StringUtils.hasText(suspended.agentStateJson())
                || (StringUtils.hasText(submittedCallId) && !submittedCallId.equals(expectedCallId))) {
            return Mono.just(TurnOutcome.from(
                    AgenticLoopRunner.TurnOutcome.failed("当前没有可恢复的提问断点或提问已过期，请直接发送消息继续。")));
        }
        boolean skipped = Boolean.TRUE.equals(resumePayload.get("skipped"));
        Object answers = resumePayload.get("answers");
        boolean manualApproved = !skipped && AgenticLoopRunner.answersIndicatesApproval(answers);

        AgentChatRequest effectiveRequest = AgenticLoopRunner.mergeSuspendedContextIntoRequest(request, suspended);
        List<AgentTimelineItem> updatedTimeline = AgenticLoopRunner.markQuestionAnsweredInTimeline(
                session.timeline(), expectedCallId, skipped, answers);
        AgentSession updatedSession = new AgentSession(
                session.id(), session.userId(), session.title(), session.profile(),
                session.messages(), session.skillIds(), updatedTimeline, null,
                session.createdAt(), session.updatedAt());
        Msg resumeMsg = AgenticLoopRunner.buildResumeQuestionMsg(expectedCallId, skipped, answers);

        String selectedTextModel = effectiveRequest.creationSettings() == null
                ? null : effectiveRequest.creationSettings().textModel();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, CreationEntrySource.CANVAS, "画布Agent对话", requestId, accumulator);

        return sessionService.updateSuspendedState(userId, session.id(), null)
                .then(sessionService.updateSessionTimeline(userId, session.id(), updatedTimeline))
                .then(resolveSkillInstructions(userId, updatedSession, effectiveRequest))
                .flatMap(skillPrompt -> Mono.zip(
                                modelFactory.resolveBillableTextModel(selectedTextModel, billingContext)
                                        .map(AgentScopeModelFactory.TextModelSelection::agentModel),
                                loopRunner.loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            ConfiguredModelCatalog catalog = tuple.getT2();
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), suspended.agentStateJson());
                            return executeLoop(userId, updatedSession, effectiveRequest, requestId, model,
                                    skillPrompt, catalog, stateStore, List.of(resumeMsg), manualApproved,
                                    accumulator, planCallback);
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
            TokenUsageAccumulator accumulator,
            java.util.function.Consumer<String> planCallback) {
        TimelineRecorder recorder = new TimelineRecorder(
                session.timeline() == null ? List.of() : session.timeline(), requestId);
        java.util.concurrent.atomic.AtomicReference<Map<String, Object>> liveSnapshotRef =
                new java.util.concurrent.atomic.AtomicReference<>(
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
        LoopSpec spec = new LoopSpec(
                "canvas-agent",
                userId,
                session,
                request,
                requestId,
                model,
                sysPrompt,
                toolkit,
                stateStore,
                inputMsgs,
                MAX_ITERS,
                DEDICATED_CARD_TOOLS,
                catalog,
                accumulator,
                recorder,
                "已达到最大推理步数上限（" + MAX_ITERS + " 步），请查看当前已同步成果。",
                "已达到本轮最大执行步数，当前创作文档已同步到画布。",
                canvasSnapshotCompactor.compact(request.canvasSnapshot()),
                null);
        return loopRunner.executeLoop(spec).map(TurnOutcome::from);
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
        List<Msg> msgs = AgenticLoopRunner.buildHistoryMessages(session, request.message(), MAX_HISTORY_TURNS);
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
                    .append(JSON.toJSONString(AgenticLoopRunner.buildPromptModelDirectory(catalog.models())));
        }
        if ("manual".equals(request.approvalMode())) {
            currentUserContent.append("\n\n【审批模式】manual（触发批量/高成本生成或删除前须先 ask_user_questions 确认）");
        }
        msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(currentUserContent.toString()).build())).build());
        return msgs;
    }

    /** 兼容既有测试与调用方的单轮长程执行结果。 */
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
        static TurnOutcome from(AgenticLoopRunner.TurnOutcome outcome) {
            return new TurnOutcome(outcome.status(), outcome.message(), outcome.systemMessage(), outcome.choices());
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
}
