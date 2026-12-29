package com.novanovastudio.agent;

import static com.novanovastudio.agent.ToolSchema.schema;
import static com.novanovastudio.agent.ToolSchema.prop;
import static com.novanovastudio.agent.ToolSchema.arrayProp;
import static com.novanovastudio.agent.ToolSchema.str;
import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgenticLoopRunner.ConfiguredModelCatalog;
import com.novanovastudio.agent.AgenticLoopRunner.LoopSpec;
import com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot;
import com.novanovastudio.agent.AgenticLoopRunner.TurnOutcome;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.ScriptRepository;
import com.novanovastudio.service.ScriptAgentService;
import com.novanovastudio.service.ScriptAiActions;
import com.novanovastudio.service.ScriptService;
import com.novanovastudio.service.SkillPromptAssembler;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.Model;
import io.agentscope.core.tool.AgentTool;
import io.agentscope.core.tool.ToolCallParam;
import io.agentscope.core.tool.Toolkit;
import io.agentscope.core.tool.ToolkitConfig;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BiFunction;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 剧本创作工作台（Nana 编剧助手）多步 ReAct 执行引擎。
 * <p>
 * 复用统一 {@link AgenticLoopRunner}，支持流式思考、工具批次折叠、
 * {@code ask_user_questions} 交互挂起恢复及剧本各板块读写与草稿生成工具。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ScriptAgenticRunner {

    private static final int MAX_ITERS = 14;
    private static final int MAX_HISTORY_TURNS = 14;
    private static final Set<String> DEDICATED_CARD_TOOLS = Set.of("ask_user_questions");
    private static final Set<String> NOVEL_SECTIONS = Set.of("source", "storyBible", "adaptation");
    private static final Set<String> VALID_SECTION_TYPES = Set.of("act", "mainPlot", "subplot", "characterArc");
    private static final Set<String> VALID_WORLD_ITEM_TYPES = Set.of(
            "rule", "organization", "faction", "hierarchy", "restriction", "history");

    private static final String SYSTEM_PROMPT = """
            你是 Novanova Studio 的 Nana 助手（Nana Agent），担任资深剧本编剧与小说改编搭档，陪伴创作者完成剧本打磨及小说素材分析、知识库梳理与全书拆解全流程。

            核心工作规范：
            1. 先读后写与短序号约束：
               - 剧本侧通过 script_get_project_summary（以及必要时的 script_read_episode）获取最新内容；分集使用 ep1、ep2...，场次使用 sc1、sc2...；
               - 小说侧通过 novel_source_get_overview / novel_source_read_section / novel_story_bible_list_items / novel_story_bible_get_item / novel_adaptation_get_status 获取原文、知识库与拆解最新状态；章节使用 ch1、ch2...，知识库条目使用 sb1、sb2...，分集使用 ep1、ep2...。严禁编造或输出数据库 UUID。
            2. 直接协助落稿与删除清理，绝不推诿：
               - 写入/更新时调用 script_save_overview、script_save_outline（支持空数组与 clearEvents）、script_save_characters（支持 replaceAll 全量替换/清空）、script_save_world（支持 replaceAll 全量替换/清空）；
               - 批量清空多个板块（如同时删除所有集、场次、大纲、人物、世界观与地点）时，必须优先单次调用 script_clear_sections（内部按安全依赖顺序串行执行，避免并行工具调用造成修订号冲突或外键引用拦截）；
               - 单点删除/清空时按需调用 script_delete_episodes、script_delete_scenes、script_delete_characters、script_delete_world、script_clear_outline。
            3. 确认门禁（硬约束）：
               - 剧本侧：若待写入的目标板块已有非空正式内容且创作者尚未同意覆盖，或调用任何破坏性删除/清空工具（script_delete_*、script_clear_* 或 replaceAll=true）且创作者尚未通过确认卡片明确同意删除范围，或将调用 script_generate_draft 触发扣费草稿生成但用户尚未拍板，请先调用 ask_user_questions 发起确认卡片；
               - 小说侧（全写确认）：任何会修改数据或触发任务的小说工具（包括 novel_source_rename_section、novel_source_confirm_structure、novel_source_detect_chapters、novel_story_bible_save_item、novel_story_bible_confirm_items、novel_story_bible_reject_item、novel_story_bible_start_analysis、novel_story_bible_control_analysis、novel_adaptation_start_whole_book、novel_adaptation_advance_episode_count、novel_adaptation_confirm_planning、novel_adaptation_control_job、novel_episode_bodies_start、novel_episode_bodies_control_job），在调用前都必须先调用 ask_user_questions 发起确认卡片（说明具体改动内容、影响范围；涉及文本模型扣费时需先调用对应的 quote 工具并将预计调用次数/批次数、estimatedCreditsRange 预估积分区间与 billingRate 费率写入确认卡片），待用户确认后再执行；只读查询工具可直接调用。
            4. 小说板块优先上下文原则：当 currentSection 为 source / storyBible / adaptation 且 novelContext.hasSource 为 true 时，本项目属于「导入小说改编工作台」而非空白原创项目！问候与引导必须聚焦创作者当前所在的小说板块（例如 source：核对章节结构/AI识别章节；storyBible：报价并启动知识库分析或审阅待审条目；adaptation：查看已确认事实并规划全书拆解与集数），严禁把已导入小说当成空白项目让用户从零编故事创意或建议修改原著书名。
            5. 小说异步任务提交即返回：提交知识库分析、全书拆解或逐集正文批量生成后，立即向用户汇报任务已进入后台、当前进度/预计调用次数及费率，提示用户可在中间面板实时查看进度条，无需空等或循环查询。
            6. 尚未导入原文的友好引导：若 novelContext.hasSource 为 false 且创作者处于小说板块，友好说明当前项目尚未导入小说或剧本原文，可先继续探讨故事与改编构思，或前往剧本库通过「上传小说/剧本」导入原文。
            7. 严格遵守正式 AI 动作前置条件：仅当 availableActions 中包含对应动作时，才能调用 script_generate_draft。调用 script_generate_draft 执行 episodePlan 且用户指定了目标集数时，必须填写 targetEpisodeCount。生成审核草稿后，系统会在你的回复下方自动展示内联草稿确认卡片，请引导用户直接在下方卡片中预览变更或点击「确认应用」，不要引导用户去右上角或草稿面板查找；汇报草稿结果时必须严格以工具返回的 draftSummary 为准，严禁编造草稿中不存在的分集、集数或剧情内容；若草稿实际集数或内容与用户要求不符，应如实说明而非虚构。
            """;

    private final AgentScopeModelFactory modelFactory;
    private final SkillPromptAssembler skillPromptAssembler;
    private final AgentSessionService sessionService;
    private final AgentEventEmitter eventEmitter;
    private final AgentExecutionRegistry executionRegistry;
    private final AgenticLoopRunner loopRunner;
    private final ScriptRepository repository;
    private final ScriptService scriptService;
    private final ScriptAgentService scriptAgentService;
    private ScriptNovelAgentTools novelAgentTools;

    @Autowired(required = false)
    void setNovelAgentTools(ScriptNovelAgentTools novelAgentTools) {
        this.novelAgentTools = novelAgentTools;
    }

    /**
     * 受理一轮剧本流式对话并在后台异步执行，立即返回会话与请求标识供前端订阅 SSE。
     */
    public Mono<ScriptDtos.AgentStreamStartResponse> startTurn(
            Long userId,
            String sessionId,
            ScriptDtos.AgentChatRequest request) {
        String requestId = UUID.randomUUID().toString();
        AgenticLoopRunner.ActiveRun activeRun = loopRunner.registerActiveRun(userId, sessionId, requestId);
        executionRegistry.open(userId, sessionId);
        eventEmitter.bindRequest(sessionId, requestId);
        return Mono.deferContextual(ctx -> {
            Disposable subscription = sessionService.findSession(userId, sessionId)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "剧本助手会话不存在")))
                    .flatMap(session -> executeTurn(userId, session, request, requestId))
                    .contextWrite(ctx)
                    .onErrorResume(error -> emitFailure(userId, sessionId, requestId, error))
                    .doFinally(signal -> {
                        loopRunner.clearActiveRun(sessionId, activeRun);
                        executionRegistry.complete(sessionId);
                        eventEmitter.unbindRequest(sessionId, requestId);
                    })
                    .subscribe();
            executionRegistry.attachSubscription(sessionId, subscription);
            return Mono.just(new ScriptDtos.AgentStreamStartResponse(sessionId, requestId, "running"));
        });
    }

    /**
     * 受理 ask_user_questions 断点恢复回答并在后台异步续跑。
     */
    public Mono<ScriptDtos.AgentStreamStartResponse> startResume(
            Long userId,
            ScriptDtos.SubmitQuestionAnswersRequest request) {
        String sessionId = request.sessionId();
        String requestId = UUID.randomUUID().toString();
        AgenticLoopRunner.ActiveRun activeRun = loopRunner.registerActiveRun(userId, sessionId, requestId);
        executionRegistry.open(userId, sessionId);
        eventEmitter.bindRequest(sessionId, requestId);
        return Mono.deferContextual(ctx -> {
            Disposable subscription = sessionService.findSession(userId, sessionId)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "剧本助手会话不存在")))
                    .flatMap(session -> executeResume(userId, session, request, requestId))
                    .contextWrite(ctx)
                    .onErrorResume(error -> emitFailure(userId, sessionId, requestId, error))
                    .doFinally(signal -> {
                        loopRunner.clearActiveRun(sessionId, activeRun);
                        executionRegistry.complete(sessionId);
                        eventEmitter.unbindRequest(sessionId, requestId);
                    })
                    .subscribe();
            executionRegistry.attachSubscription(sessionId, subscription);
            return Mono.just(new ScriptDtos.AgentStreamStartResponse(sessionId, requestId, "running"));
        });
    }

    /**
     * 读取指定用户会话当前仍在运行中的回合实时快照（未在运行或已完成落库时返回 null）。
     *
     * @param userId Long 当前用户 ID
     * @param sessionId String 会话 ID
     * @return ScriptDtos.ActiveAgentTurn 运行中的回合快照或 null
     */
    public ScriptDtos.ActiveAgentTurn getActiveTurn(Long userId, String sessionId) {
        AgenticLoopRunner.ActiveTurnSnapshot snapshot = loopRunner.getActiveTurn(userId, sessionId);
        if (snapshot == null) {
            return null;
        }
        return new ScriptDtos.ActiveAgentTurn(
                snapshot.requestId(), snapshot.status(), snapshot.liveTimeline(),
                snapshot.streamingText(), snapshot.draftIds());
    }

    /**
     * 请求停止当前正在执行的剧本流式回合，并主动发射 canceled SSE 事件以解除前端运行态。
     *
     * @param userId Long 当前用户 ID
     * @param sessionId String 会话 ID
     * @return Mono<Void> 取消完成信号
     */
    public Mono<Void> cancelTurn(Long userId, String sessionId) {
        if (!StringUtils.hasText(sessionId)) {
            return Mono.empty();
        }
        AgentExecutionRegistry.AgentCancellation cancellation = executionRegistry.requestCancellation(userId, sessionId);
        if (!cancellation.active()) {
            return Mono.empty();
        }
        // 在 dispose 清理 activeRun 与解绑 requestId 之前先捕获请求标识
        AgenticLoopRunner.ActiveTurnSnapshot activeTurn = loopRunner.getActiveTurn(userId, sessionId);
        String requestId = activeTurn == null ? null : activeTurn.requestId();
        AgentEvent canceledEvent = AgentEvent.canceled(sessionId, "已停止生成");
        if (StringUtils.hasText(requestId)) {
            canceledEvent = canceledEvent.withRequestId(requestId);
        }
        try {
            executionRegistry.dispose(sessionId);
        } finally {
            // dispose 仅触发 Reactor cancel 信号，不会进入 onErrorResume 或 finalizeTurn，须在此发射终态事件
            eventEmitter.emit(userId, canceledEvent);
        }
        log.info("已停止剧本流式助手对话: userId={}, sessionId={}, requestId={}", userId, sessionId, requestId);
        return Mono.empty();
    }

    /** 执行一轮完整剧本 ReAct 对话（可被单元测试直接调用）。 */
    public Mono<TurnOutcome> executeTurn(
            Long userId,
            AgentSession session,
            ScriptDtos.AgentChatRequest request,
            String requestId) {
        String userMsgId = UUID.randomUUID().toString();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, "script", "剧本编剧助手对话", requestId, accumulator);
        List<Long> explicitSkillIds = skillPromptAssembler.normalizeNumericIds(request.skillIds());
        List<Long> effectiveSkillIds = skillPromptAssembler.resolveEffectiveSkillIds(explicitSkillIds, session.skillIds());
        Mono<Void> persistSkills = explicitSkillIds != null
                ? sessionService.updateSessionSkillIds(userId, session.id(), effectiveSkillIds)
                : Mono.empty();
        Mono<Optional<ScriptDtos.EpisodeDetail>> episodeMono = StringUtils.hasText(request.selectedEpisodeId())
                ? scriptService.getEpisode(request.projectId(), request.selectedEpisodeId())
                        .map(Optional::of).onErrorReturn(Optional.empty())
                : Mono.just(Optional.empty());

        return persistSkills
                .then(sessionService.appendUserMessage(session.id(), userMsgId, request.message().trim()))
                .then(Mono.zip(
                        scriptService.getProject(request.projectId()),
                        episodeMono,
                        skillPromptAssembler.resolve(userId, "script", effectiveSkillIds, false)
                                .onErrorReturn(SkillPromptAssembler.ResolvedSkills.empty()),
                        modelFactory.resolveBillableTextModel(request.model(), billingContext)))
                .flatMap(tuple -> {
                    ScriptDtos.ProjectDetail project = tuple.getT1();
                    Optional<ScriptDtos.EpisodeDetail> selectedEpisode = tuple.getT2();
                    SkillPromptAssembler.ResolvedSkills resolvedSkills = tuple.getT3();
                    AgentScopeModelFactory.TextModelSelection selection = tuple.getT4();
                    Model model = selection.agentModel();
                    String effectiveModel = StringUtils.hasText(request.model()) ? request.model() : selection.modelValue();
                    ConcurrentHashMap<String, String> novelRefMap = new ConcurrentHashMap<>();
                    boolean loadNovel = novelAgentTools != null && (StringUtils.hasText(project.sourceType())
                            || NOVEL_SECTIONS.contains(str(request.section())));
                    Mono<JSONObject> novelCtxMono = loadNovel
                            ? novelAgentTools.buildNovelContext(
                                    request.projectId(), str(request.section()),
                                    request.targetType(), request.targetId(), novelRefMap)
                            : Mono.just(new JSONObject());
                    return novelCtxMono.flatMap(novelContext -> {
                        RefMapping mapping = buildRefMapping(project, selectedEpisode.orElse(null));
                        List<Msg> inputMsgs = buildFreshMessages(
                                session, project, selectedEpisode.orElse(null), request, mapping, novelContext);
                        CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                String.valueOf(userId), session.id(), null);
                        Map<String, Object> extraContext = buildExtraContext(
                                request.projectId(), request.section(), request.selectedEpisodeId(),
                                request.targetType(), request.targetId(), request.targetLabel(),
                                effectiveModel, novelRefMap);
                        AgentChatRequest loopRequest = new AgentChatRequest(
                                session.id(), AgentSession.PROFILE_SCRIPT, request.message(),
                                null, List.of(), List.of(), List.of(), null,
                                null, toStringIds(effectiveSkillIds), null, null, null, null, null);
                        return executeLoop(userId, session, loopRequest, requestId, model,
                                resolvedSkills.combinedSystemPrompt(), stateStore, inputMsgs, accumulator,
                                request.projectId(), request.selectedEpisodeId(), request.targetType(),
                                request.targetId(), request.targetLabel(), effectiveModel, extraContext, novelRefMap);
                    });
                });
    }

    /** 从 ask_user_questions 挂起断点恢复剧本 ReAct 对话。 */
    public Mono<TurnOutcome> executeResume(
            Long userId,
            AgentSession session,
            ScriptDtos.SubmitQuestionAnswersRequest request,
            String requestId) {
        SuspendedStateSnapshot suspended = AgenticLoopRunner.parseSuspendedState(session.suspendedState());
        String expectedCallId = suspended == null ? "" : str(suspended.callId());
        String submittedCallId = str(request.callId());
        if (suspended == null || !StringUtils.hasText(suspended.agentStateJson())
                || (StringUtils.hasText(submittedCallId) && !submittedCallId.equals(expectedCallId))) {
            return Mono.just(TurnOutcome.failed("当前没有可恢复的提问断点或提问已过期，请直接发送消息继续。"));
        }

        Map<String, Object> savedExtra = suspended.extraContext() == null ? Map.of() : suspended.extraContext();
        String projectId = StringUtils.hasText(request.projectId()) ? request.projectId() : str(savedExtra.get("projectId"));
        String section = StringUtils.hasText(request.section()) ? request.section() : str(savedExtra.get("section"));
        String selectedEpisodeId = StringUtils.hasText(request.selectedEpisodeId()) ? request.selectedEpisodeId() : emptyToNull(str(savedExtra.get("selectedEpisodeId")));
        String targetType = StringUtils.hasText(request.targetType()) ? request.targetType() : emptyToNull(str(savedExtra.get("targetType")));
        String targetId = StringUtils.hasText(request.targetId()) ? request.targetId() : emptyToNull(str(savedExtra.get("targetId")));
        String targetLabel = StringUtils.hasText(request.targetLabel()) ? request.targetLabel() : emptyToNull(str(savedExtra.get("targetLabel")));
        String selectedModel = StringUtils.hasText(request.model()) ? request.model() : emptyToNull(str(savedExtra.get("model")));

        boolean skipped = Boolean.TRUE.equals(request.skipped());
        List<AgentTimelineItem> updatedTimeline = AgenticLoopRunner.markQuestionAnsweredInTimeline(
                session.timeline(), expectedCallId, skipped, request.answers());
        AgentSession updatedSession = new AgentSession(
                session.id(), session.userId(), session.title(), session.profile(),
                session.messages(), session.skillIds(), updatedTimeline, null,
                session.createdAt(), session.updatedAt());

        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, "script", "剧本编剧助手对话", requestId, accumulator);
        List<Long> explicitSkillIds = skillPromptAssembler.normalizeNumericIds(request.skillIds());
        List<Long> effectiveSkillIds = skillPromptAssembler.resolveEffectiveSkillIds(
                explicitSkillIds, suspended.sessionSkillIds());
        Msg resumeMsg = AgenticLoopRunner.buildResumeQuestionMsg(expectedCallId, skipped, request.answers());

        return sessionService.updateSuspendedState(userId, session.id(), null)
                .then(sessionService.updateSessionTimeline(userId, session.id(), updatedTimeline))
                .then(Mono.zip(
                        skillPromptAssembler.resolve(userId, "script", effectiveSkillIds, false)
                                .onErrorReturn(SkillPromptAssembler.ResolvedSkills.empty()),
                        modelFactory.resolveBillableTextModel(selectedModel, billingContext)))
                .flatMap(tuple -> {
                    SkillPromptAssembler.ResolvedSkills resolvedSkills = tuple.getT1();
                    AgentScopeModelFactory.TextModelSelection selection = tuple.getT2();
                    Model model = selection.agentModel();
                    String effectiveModel = StringUtils.hasText(selectedModel) ? selectedModel : selection.modelValue();
                    CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                            String.valueOf(userId), session.id(), suspended.agentStateJson());
                    ConcurrentHashMap<String, String> novelRefMap = restoreNovelRefMap(savedExtra.get("novelRefMap"));
                    Map<String, Object> extraContext = buildExtraContext(
                            projectId, section, selectedEpisodeId, targetType, targetId, targetLabel,
                            effectiveModel, novelRefMap);
                    AgentChatRequest loopRequest = new AgentChatRequest(
                            session.id(), AgentSession.PROFILE_SCRIPT, "",
                            null, List.of(), List.of(), List.of(), null,
                            null, toStringIds(effectiveSkillIds), null, null, null, null, null);
                    return executeLoop(userId, updatedSession, loopRequest, requestId, model,
                            resolvedSkills.combinedSystemPrompt(), stateStore, List.of(resumeMsg), accumulator,
                            projectId, selectedEpisodeId, targetType, targetId, targetLabel, effectiveModel,
                            extraContext, novelRefMap);
                });
    }

    private Mono<TurnOutcome> executeLoop(
            Long userId,
            AgentSession session,
            AgentChatRequest loopRequest,
            String requestId,
            Model model,
            String extraSkillPrompt,
            CanvasSessionStateStore stateStore,
            List<Msg> inputMsgs,
            TokenUsageAccumulator accumulator,
            String projectId,
            String defaultEpisodeId,
            String defaultTargetType,
            String defaultTargetId,
            String defaultTargetLabel,
            String textModel,
            Map<String, Object> extraContext,
            Map<String, String> novelRefMap) {
        AgenticLoopRunner.TimelineRecorder recorder = new AgenticLoopRunner.TimelineRecorder(
                session.timeline() == null ? List.of() : session.timeline(), requestId);
        List<Long> activeSkillIds = loopRequest.skillIds() == null ? List.of()
                : loopRequest.skillIds().stream()
                        .filter(StringUtils::hasText)
                        .map(id -> {
                            try {
                                return Long.parseLong(id.trim());
                            } catch (NumberFormatException ignored) {
                                return null;
                            }
                        })
                        .filter(java.util.Objects::nonNull)
                        .toList();
        Toolkit toolkit = buildToolkit(
                userId, session.id(), projectId, defaultEpisodeId, defaultTargetType,
                defaultTargetId, defaultTargetLabel, textModel, novelRefMap, activeSkillIds, recorder);
        String sysPrompt = StringUtils.hasText(extraSkillPrompt)
                ? SYSTEM_PROMPT + "\n\n【当前加载技能规范与流程指南】\n" + extraSkillPrompt
                : SYSTEM_PROMPT;
        LoopSpec spec = new LoopSpec(
                "script-chat-agent",
                userId,
                session,
                loopRequest,
                requestId,
                model,
                sysPrompt,
                toolkit,
                stateStore,
                inputMsgs,
                MAX_ITERS,
                DEDICATED_CARD_TOOLS,
                ConfiguredModelCatalog.NOT_LOADED,
                accumulator,
                recorder,
                "已达到最大推理步数上限（" + MAX_ITERS + " 步），请查看当前处理结果。",
                "已达到本轮最大执行步数，请查看当前剧本状态。",
                null,
                null,
                extraContext);
        return loopRunner.executeLoop(spec);
    }

    private Mono<TurnOutcome> emitFailure(Long userId, String sessionId, String requestId, Throwable error) {
        String message = error instanceof BusinessException ? error.getMessage()
                : (error.getMessage() != null ? error.getMessage() : "Nana 编剧助手执行失败");
        log.error("剧本流式助手执行失败: sessionId={}, requestId={}, message={}", sessionId, requestId, message, error);
        if (executionRegistry.isCancelRequested(sessionId)) {
            eventEmitter.emit(userId, AgentEvent.canceled(sessionId, "已停止生成"));
            return Mono.just(TurnOutcome.canceled("已停止生成"));
        }
        eventEmitter.emit(userId, AgentEvent.error(sessionId, message));
        return Mono.just(TurnOutcome.failed(message));
    }

    private Toolkit buildToolkit(
            Long userId,
            String sessionId,
            String projectId,
            String defaultEpisodeId,
            String defaultTargetType,
            String defaultTargetId,
            String defaultTargetLabel,
            String textModel,
            Map<String, String> novelRefMap,
            List<Long> activeSkillIds,
            AgenticLoopRunner.TimelineRecorder recorder) {
        Toolkit toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
        AgenticLoopRunner.registerAskUserQuestionsSchema(toolkit);

        // 1. 读取项目实时概览、大纲、人物、世界观及前置条件
        toolkit.registerAgentTool(agentTool("script_get_project_summary",
                "读取剧本项目最新故事概览、大纲、人物、世界观、分集短序号（ep1、ep2...）与前置解锁动作清单。",
                schema(Map.of(), List.of()), (callId, args) -> scriptService.getProject(projectId)
                        .map(project -> okResult(callId, "script_get_project_summary",
                                buildProjectSummaryPayload(project, buildRefMapping(project, null), defaultEpisodeId)))
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_get_project_summary", err.getMessage())))));

        // 2. 读取单集完整场次和正文
        Map<String, Object> readEpParams = schema(Map.of(
                "episodeRef", prop("string", "分集短序号（如 ep1），留空则读取当前选定分集")), List.of());
        toolkit.registerAgentTool(agentTool("script_read_episode",
                "读取指定分集的全部场次（短序号 sc1、sc2...）及结构化正文内容。",
                readEpParams, (callId, args) -> scriptService.getProject(projectId).flatMap(project -> {
                    RefMapping mapping = buildRefMapping(project, null);
                    String ref = str(args.get("episodeRef"));
                    String epId = StringUtils.hasText(ref) && mapping.refToEpisode().containsKey(ref)
                            ? mapping.refToEpisode().get(ref).id()
                            : (StringUtils.hasText(defaultEpisodeId) ? defaultEpisodeId
                                    : (project.episodes() != null && !project.episodes().isEmpty()
                                            ? project.episodes().getFirst().id() : ""));
                    if (!StringUtils.hasText(epId)) {
                        return Mono.just(errResult(callId, "script_read_episode", "当前项目尚无分集"));
                    }
                    return scriptService.getEpisode(projectId, epId)
                            .map(epDetail -> okResult(callId, "script_read_episode",
                                    buildEpisodeDetailPayload(epDetail, buildRefMapping(project, epDetail), project.characters())));
                }).onErrorResume(err -> Mono.just(errResult(callId, "script_read_episode", err.getMessage())))));

        // 3. 写入故事概览
        Map<String, Object> overviewParams = schema(Map.ofEntries(
                Map.entry("title", prop("string", "项目名称")),
                Map.entry("genre", prop("string", "题材")),
                Map.entry("logline", prop("string", "一句话创意")),
                Map.entry("synopsis", prop("string", "故事梗概")),
                Map.entry("targetEpisodeCount", Map.of("type", "integer", "description", "目标集数（1~1000）")),
                Map.entry("targetDurationSeconds", Map.of("type", "integer", "description", "目标总时长（秒）")),
                Map.entry("narrativeStyle", prop("string", "叙事风格")),
                Map.entry("theme", prop("string", "故事主题")),
                Map.entry("mainPlot", prop("string", "主线剧情")),
                Map.entry("mainConflict", prop("string", "主要冲突")),
                Map.entry("endingDirection", prop("string", "结局方向"))), List.of());
        toolkit.registerAgentTool(agentTool("script_save_overview",
                "合并更新并保存剧本故事概览字段（未传字段保持原值）。",
                overviewParams, (callId, args) -> executeSaveOverview(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_save_overview", err.getMessage())))));

        // 4. 写入故事大纲结构段
        Map<String, Object> outlineParams = schema(Map.of(
                "sections", arrayProp("大纲结构段列表（传空数组可清空大纲结构段）", schema(Map.of(
                        "sectionType", prop("string", "类型：act / mainPlot / subplot / characterArc"),
                        "title", prop("string", "结构段标题"),
                        "content", prop("string", "结构段正文")), List.of("title", "content"))),
                "clearEvents", prop("boolean", "可选：是否同时清空关键事件（sections 为空且未显式传 false 时默认 true）")),
                List.of("sections"));
        toolkit.registerAgentTool(agentTool("script_save_outline",
                "保存或清空剧本故事大纲结构段；支持 clearEvents 控制是否同时清空关键事件。",
                outlineParams, (callId, args) -> executeSaveOutline(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_save_outline", err.getMessage())))));

        // 5. 写入/更新人物设定
        Map<String, Object> charParams = schema(Map.of(
                "characters", arrayProp("人物列表（默认按人物名更新或追加；replaceAll=true 时按此列表全量替换，可传空数组清空）", schema(Map.ofEntries(
                        Map.entry("name", prop("string", "人物姓名")),
                        Map.entry("gender", prop("string", "性别/视觉性别特征，必须选：male(男)/female(女)/masculine(偏男性特征)/feminine(偏女性特征)/androgynous(中性)/none(无性别)")),
                        Map.entry("roleType", prop("string", "定位，如 主角 / 反派 / 关键配角")),
                        Map.entry("identity", prop("string", "身份定位")),
                        Map.entry("age", prop("string", "年龄")),
                        Map.entry("occupation", prop("string", "职业")),
                        Map.entry("personality", prop("string", "性格特征")),
                        Map.entry("goal", prop("string", "核心目标")),
                        Map.entry("desire", prop("string", "核心欲望")),
                        Map.entry("fear", prop("string", "核心恐惧")),
                        Map.entry("motivation", prop("string", "内在动机")),
                        Map.entry("appearanceDescription", prop("string", "外貌形象描述")),
                        Map.entry("speechStyle", prop("string", "说话风格")),
                        Map.entry("backgroundStory", prop("string", "人物背景")),
                        Map.entry("characterArc", prop("string", "人物弧光"))), List.of("name"))),
                "replaceAll", prop("boolean", "可选：是否全量替换人物列表（true 时允许空数组清空人物及失效关系）")),
                List.of("characters"));
        toolkit.registerAgentTool(agentTool("script_save_characters",
                "按人物名新增/更新人物设定并保存；传 replaceAll=true 时可全量替换或清空未被引用的人物。",
                charParams, (callId, args) -> executeSaveCharacters(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_save_characters", err.getMessage())))));

        // 6. 写入/更新世界观与场景地点
        Map<String, Object> worldParams = schema(Map.of(
                "era", prop("string", "时代背景"),
                "region", prop("string", "地域空间"),
                "socialBackground", prop("string", "社会背景"),
                "overallTone", prop("string", "整体基调"),
                "worldItems", arrayProp("世界观条目列表", schema(Map.of(
                        "itemType", prop("string", "条目类型：rule / organization / faction / hierarchy / restriction / history"),
                        "name", prop("string", "条目名称"),
                        "description", prop("string", "条目详细说明")), List.of("name"))),
                "locations", arrayProp("场景地点列表", schema(Map.of(
                        "name", prop("string", "地点名称"),
                        "spacePurpose", prop("string", "空间功能"),
                        "narrativeRole", prop("string", "叙事作用"),
                        "defaultTime", prop("string", "常用时段"),
                        "weather", prop("string", "天气"),
                        "atmosphere", prop("string", "氛围气质"),
                        "keyObjects", prop("string", "关键陈设物件")), List.of("name"))),
                "replaceAll", prop("boolean", "可选：是否全量覆盖世界观基础设定、规则条目与场景地点（允许空值/空数组清空）")), List.of());
        toolkit.registerAgentTool(agentTool("script_save_world",
                "更新并保存世界观基础设定、规则条目与关键场景地点；传 replaceAll=true 时可全量覆盖或清空未被场次引用的地点。",
                worldParams, (callId, args) -> executeSaveWorld(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_save_world", err.getMessage())))));

        // 7. 生成正式 AI 审核草稿（消耗积分）
        Map<String, Object> draftParams = schema(Map.of(
                "actionType", prop("string", "正式 AI 动作编码，必须来自 availableActions（如 outline / characters / world / episodePlan / episodeDraft / polish 等）"),
                "targetRef", prop("string", "目标短序号（ep1 或 sc1；整块动作可留空）"),
                "instruction", prop("string", "给草稿生成模型的新增创作要求"),
                "episodeDurationSeconds", Map.of("type", "integer", "description", "单集目标时长秒数（仅 episodePlan/episodeDraft 适用，30~600）"),
                "targetEpisodeCount", Map.of("type", "integer", "description", "目标总集数（仅 episodePlan 适用，1~1000；用户要求写/重写为指定集数时必须填写）")),
                List.of("actionType"));
        toolkit.registerAgentTool(agentTool("script_generate_draft",
                "调用正式剧本 AI 草稿流水线生成待审核草稿（按文本模型实时计费），返回 draftId 与实际消耗积分。生成后前端会在对话回复下方直接展示草稿确认卡片。",
                draftParams, (callId, args) -> executeGenerateDraft(
                        userId, sessionId, callId, projectId, defaultEpisodeId, defaultTargetType,
                        defaultTargetId, defaultTargetLabel, textModel, activeSkillIds, args, recorder)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_generate_draft", err.getMessage())))));

        // 8. 删除分集（含级联场次与正文）
        Map<String, Object> deleteEpisodesParams = schema(Map.of(
                "episodeRefs", arrayProp("可选：要删除的分集短序号数组（如 [\"ep1\",\"ep2\"]）", prop("string", "分集短序号")),
                "deleteAll", prop("boolean", "可选：为 true 时删除项目全部分集及级联场次与正文")), List.of());
        toolkit.registerAgentTool(agentTool("script_delete_episodes",
                "顺序删除指定或全部分集（含级联场次与正文），自动重排剩余集号。",
                deleteEpisodesParams, (callId, args) -> executeDeleteEpisodes(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_delete_episodes", err.getMessage())))));

        // 9. 删除单集内指定或全部场次
        Map<String, Object> deleteScenesParams = schema(Map.of(
                "episodeRef", prop("string", "可选：分集短序号（如 ep1），留空则使用当前选定分集或第 1 集"),
                "sceneRefs", arrayProp("可选：要删除的场次短序号数组（如 [\"sc1\",\"sc3\"]）", prop("string", "场次短序号")),
                "deleteAll", prop("boolean", "可选：为 true 时清空该集全部场次（保留分集摘要）")), List.of());
        toolkit.registerAgentTool(agentTool("script_delete_scenes",
                "删除指定分集内的指定或全部场次，并连续重排剩余场次编号与顺序。",
                deleteScenesParams, (callId, args) -> executeDeleteScenes(userId, sessionId, callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_delete_scenes", err.getMessage())))));

        // 10. 删除指定或全部人物设定（同步清理失效关系）
        Map<String, Object> deleteCharactersParams = schema(Map.of(
                "names", arrayProp("可选：要删除的人物姓名数组", prop("string", "人物姓名")),
                "deleteAll", prop("boolean", "可选：为 true 时清空全部人物与人物关系")), List.of());
        toolkit.registerAgentTool(agentTool("script_delete_characters",
                "删除指定或全部人物设定，并自动清理指向已删除人物的人物关系（已被场次/对白引用的人物将被拒绝并提示）。",
                deleteCharactersParams, (callId, args) -> executeDeleteCharacters(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_delete_characters", err.getMessage())))));

        // 11. 删除世界观设定、规则条目与场景地点
        Map<String, Object> deleteWorldParams = schema(Map.of(
                "clearSettings", prop("boolean", "可选：清空时代/地域/社会背景/整体基调"),
                "worldItemNames", arrayProp("可选：要删除的世界观条目名称数组", prop("string", "世界观条目名称")),
                "locationNames", arrayProp("可选：要删除的场景地点名称数组", prop("string", "场景地点名称")),
                "deleteAll", prop("boolean", "可选：为 true 时清空全部世界观基础设定、规则条目与场景地点")), List.of());
        toolkit.registerAgentTool(agentTool("script_delete_world",
                "删除世界观基础设定、指定规则条目或场景地点（已被场次引用的地点将被拒绝并提示）。",
                deleteWorldParams, (callId, args) -> executeDeleteWorld(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_delete_world", err.getMessage())))));

        // 12. 清空故事大纲
        Map<String, Object> clearOutlineParams = schema(Map.of(
                "keepEvents", prop("boolean", "可选：为 true 时保留关键事件（仅解除其对已删除大纲段的关联）")), List.of());
        toolkit.registerAgentTool(agentTool("script_clear_outline",
                "清空故事大纲结构段（默认同时清空关键事件，传 keepEvents=true 可保留事件）。",
                clearOutlineParams, (callId, args) -> executeClearOutline(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_clear_outline", err.getMessage())))));

        // 13. 按依赖顺序串行清空多个板块
        Map<String, Object> clearSectionsParams = schema(Map.of(
                "sections", arrayProp("要清空的板块数组，可选值：episodes / outline / characters / world / overview",
                        prop("string", "板块标识"))), List.of("sections"));
        toolkit.registerAgentTool(agentTool("script_clear_sections",
                "按安全依赖顺序（episodes -> outline -> characters -> world -> overview）串行清空多个板块，避免修订号冲突和外键引用拦截。",
                clearSectionsParams, (callId, args) -> executeClearSections(userId, sessionId, callId, projectId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "script_clear_sections", err.getMessage())))));

        if (novelAgentTools != null) {
            novelAgentTools.registerTools(toolkit, new ScriptNovelAgentTools.ToolSession(
                    userId, sessionId, projectId, textModel, defaultTargetType, defaultTargetId,
                    novelRefMap == null ? new ConcurrentHashMap<>() : novelRefMap));
        }

        return toolkit;
    }

    private Mono<ToolResultBlock> executeSaveOverview(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        return scriptService.getProject(projectId).flatMap(project -> {
            ScriptDtos.ProjectOverview cur = project.overview();
            String title = pickText(str(args.get("title")), cur.title(), 120);
            String genre = pickText(str(args.get("genre")), cur.genre(), 80);
            String logline = pickText(str(args.get("logline")), cur.logline(), 2000);
            String synopsis = pickText(str(args.get("synopsis")), cur.synopsis(), 20000);
            int episodes = args.get("targetEpisodeCount") instanceof Number n && n.intValue() >= 1
                    ? Math.min(1000, n.intValue()) : cur.targetEpisodeCount();
            int duration = args.get("targetDurationSeconds") instanceof Number n && n.intValue() >= 0
                    ? Math.min(864000, n.intValue()) : cur.targetDurationSeconds();
            String narrativeStyle = pickText(str(args.get("narrativeStyle")), cur.narrativeStyle(), 8000);
            String theme = pickText(str(args.get("theme")), cur.theme(), 8000);
            String mainPlot = pickText(str(args.get("mainPlot")), cur.mainPlot(), 30000);
            String mainConflict = pickText(str(args.get("mainConflict")), cur.mainConflict(), 12000);
            String endingDirection = pickText(str(args.get("endingDirection")), cur.endingDirection(), 12000);

            ScriptDtos.ProjectOverview nextOverview = new ScriptDtos.ProjectOverview(
                    title, cur.contentType(), genre, logline, synopsis, duration, episodes,
                    narrativeStyle, theme, mainPlot, mainConflict, endingDirection);
            return scriptService.saveOverview(new ScriptDtos.SaveOverviewRequest(projectId, project.revision(), nextOverview))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "overview");
                        out.put("revision", mut.revision());
                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                sessionId, callId, true, "已保存故事概览", out));
                        return okResult(callId, "script_save_overview", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeSaveOutline(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        Object raw = args == null ? null : args.get("sections");
        if (!(raw instanceof List<?> list)) {
            return Mono.just(errResult(callId, "script_save_outline", "sections 必须是数组"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            List<ScriptDtos.OutlineSection> sections = new ArrayList<>();
            int sortOrder = 0;
            for (Object item : list) {
                if (!(item instanceof Map<?, ?> row)) continue;
                @SuppressWarnings("unchecked")
                Map<String, Object> map = (Map<String, Object>) row;
                String title = clip(str(map.get("title")), 120);
                if (!StringUtils.hasText(title)) continue;
                String rawType = str(map.get("sectionType"));
                String sectionType = VALID_SECTION_TYPES.contains(rawType) ? rawType : "act";
                String content = clip(str(map.get("content")), 30000);
                sections.add(new ScriptDtos.OutlineSection(
                        UUID.randomUUID().toString(), sectionType, title, content, sortOrder++));
            }
            boolean hasClearFlag = args.containsKey("clearEvents") && args.get("clearEvents") != null;
            boolean clearEvents = hasClearFlag ? bool(args.get("clearEvents")) : sections.isEmpty();
            List<ScriptDtos.StoryEvent> nextEvents = clearEvents
                    ? List.of()
                    : pruneOutlineEvents(project.storyEvents(), sections);
            return scriptService.saveOutline(new ScriptDtos.SaveOutlineRequest(
                    projectId, project.revision(), sections, nextEvents))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "outline");
                        out.put("sectionCount", sections.size());
                        out.put("eventCount", nextEvents.size());
                        out.put("revision", mut.revision());
                        String summary = sections.isEmpty()
                                ? (clearEvents ? "已清空故事大纲与关键事件" : "已清空故事大纲结构段")
                                : "已保存故事大纲（" + sections.size() + " 段）";
                        eventEmitter.emit(userId, AgentEvent.toolResult(sessionId, callId, true, summary, out));
                        return okResult(callId, "script_save_outline", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeSaveCharacters(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        Object raw = args == null ? null : args.get("characters");
        if (!(raw instanceof List<?> list)) {
            return Mono.just(errResult(callId, "script_save_characters", "characters 必须是数组"));
        }
        boolean replaceAll = bool(args.get("replaceAll"));
        if (!replaceAll && list.isEmpty()) {
            return Mono.just(errResult(callId, "script_save_characters", "characters 不能为空（如需清空请传 replaceAll=true 或调用 script_delete_characters）"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            Map<String, ScriptDtos.Character> existingByName = new LinkedHashMap<>();
            if (project.characters() != null) {
                for (ScriptDtos.Character existing : project.characters()) {
                    existingByName.put(safe(existing.name()), existing);
                }
            }
            Map<String, ScriptDtos.Character> mergedByName = replaceAll ? new LinkedHashMap<>() : new LinkedHashMap<>(existingByName);
            for (Object item : list) {
                if (!(item instanceof Map<?, ?> row)) continue;
                @SuppressWarnings("unchecked")
                Map<String, Object> m = (Map<String, Object>) row;
                String name = clip(str(m.get("name")), 120);
                if (!StringUtils.hasText(name)) continue;
                ScriptDtos.Character base = existingByName.get(name);
                String id = base != null ? base.id() : UUID.randomUUID().toString();
                ScriptDtos.Character next = new ScriptDtos.Character(
                        id,
                        name,
                        ScriptDtos.Character.normalizeGender(pickText(str(m.get("gender")), base == null ? "" : base.gender(), 40)),
                        pickText(str(m.get("identity")), base == null ? "" : base.identity(), 4000),
                        pickText(str(m.get("age")), base == null ? "" : base.age(), 40),
                        pickText(str(m.get("occupation")), base == null ? "" : base.occupation(), 120),
                        pickText(str(m.get("roleType")), base == null ? "" : base.roleType(), 80),
                        pickText(str(m.get("personality")), base == null ? "" : base.personality(), 8000),
                        pickText(str(m.get("valuesDescription")), base == null ? "" : base.valuesDescription(), 8000),
                        pickText(str(m.get("goal")), base == null ? "" : base.goal(), 8000),
                        pickText(str(m.get("desire")), base == null ? "" : base.desire(), 8000),
                        pickText(str(m.get("fear")), base == null ? "" : base.fear(), 8000),
                        pickText(str(m.get("motivation")), base == null ? "" : base.motivation(), 8000),
                        pickText(str(m.get("appearanceDescription")), base == null ? "" : base.appearanceDescription(), 12000),
                        pickText(str(m.get("habits")), base == null ? "" : base.habits(), 8000),
                        pickText(str(m.get("speechStyle")), base == null ? "" : base.speechStyle(), 8000),
                        pickText(str(m.get("backgroundStory")), base == null ? "" : base.backgroundStory(), 16000),
                        pickText(str(m.get("characterArc")), base == null ? "" : base.characterArc(), 16000),
                        0);
                mergedByName.put(name, next);
            }
            List<ScriptDtos.Character> ordered = resequenceCharacters(mergedByName.values());
            List<ScriptDtos.CharacterRelation> relations = filterValidRelations(project.characterRelations(), ordered);
            return scriptService.saveCharacters(new ScriptDtos.SaveCharactersRequest(
                    projectId, project.revision(), ordered, relations))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "characters");
                        out.put("characterCount", ordered.size());
                        out.put("relationCount", relations.size());
                        out.put("revision", mut.revision());
                        String summary = ordered.isEmpty()
                                ? "已清空人物设定与人物关系"
                                : "已保存人物设定（共 " + ordered.size() + " 位）";
                        eventEmitter.emit(userId, AgentEvent.toolResult(sessionId, callId, true, summary, out));
                        return okResult(callId, "script_save_characters", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeSaveWorld(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        boolean replaceAll = bool(args.get("replaceAll"));
        return scriptService.getProject(projectId).flatMap(project -> {
            ScriptDtos.WorldSetting curSetting = project.worldSetting();
            ScriptDtos.WorldSetting nextSetting = replaceAll
                    ? new ScriptDtos.WorldSetting(
                            args.containsKey("era") ? clip(str(args.get("era")), 160) : (curSetting == null ? "" : safe(curSetting.era())),
                            args.containsKey("region") ? clip(str(args.get("region")), 240) : (curSetting == null ? "" : safe(curSetting.region())),
                            args.containsKey("socialBackground") ? clip(str(args.get("socialBackground")), 12000) : (curSetting == null ? "" : safe(curSetting.socialBackground())),
                            args.containsKey("overallTone") ? clip(str(args.get("overallTone")), 8000) : (curSetting == null ? "" : safe(curSetting.overallTone())))
                    : new ScriptDtos.WorldSetting(
                            pickText(str(args.get("era")), curSetting == null ? "" : curSetting.era(), 160),
                            pickText(str(args.get("region")), curSetting == null ? "" : curSetting.region(), 240),
                            pickText(str(args.get("socialBackground")), curSetting == null ? "" : curSetting.socialBackground(), 12000),
                            pickText(str(args.get("overallTone")), curSetting == null ? "" : curSetting.overallTone(), 8000));

            Map<String, ScriptDtos.WorldItem> existingItemsByName = new LinkedHashMap<>();
            if (project.worldItems() != null) {
                for (ScriptDtos.WorldItem w : project.worldItems()) {
                    existingItemsByName.put(safe(w.name()), w);
                }
            }
            Map<String, ScriptDtos.WorldItem> itemsByName = replaceAll && args.containsKey("worldItems")
                    ? new LinkedHashMap<>() : new LinkedHashMap<>(existingItemsByName);
            if (args.get("worldItems") instanceof List<?> rawItems) {
                for (Object item : rawItems) {
                    if (!(item instanceof Map<?, ?> row)) continue;
                    @SuppressWarnings("unchecked")
                    Map<String, Object> m = (Map<String, Object>) row;
                    String name = clip(str(m.get("name")), 160);
                    if (!StringUtils.hasText(name)) continue;
                    ScriptDtos.WorldItem base = existingItemsByName.get(name);
                    String rawType = str(m.get("itemType"));
                    String type = VALID_WORLD_ITEM_TYPES.contains(rawType)
                            ? rawType : (base != null ? base.itemType() : "rule");
                    itemsByName.put(name, new ScriptDtos.WorldItem(
                            base != null ? base.id() : UUID.randomUUID().toString(),
                            type, name, pickText(str(m.get("description")), base == null ? "" : base.description(), 12000), 0));
                }
            }
            List<ScriptDtos.WorldItem> orderedItems = resequenceWorldItems(itemsByName.values());

            Map<String, ScriptDtos.Location> existingLocsByName = new LinkedHashMap<>();
            if (project.locations() != null) {
                for (ScriptDtos.Location loc : project.locations()) {
                    existingLocsByName.put(safe(loc.name()), loc);
                }
            }
            Map<String, ScriptDtos.Location> locsByName = replaceAll && args.containsKey("locations")
                    ? new LinkedHashMap<>() : new LinkedHashMap<>(existingLocsByName);
            if (args.get("locations") instanceof List<?> rawLocs) {
                for (Object item : rawLocs) {
                    if (!(item instanceof Map<?, ?> row)) continue;
                    @SuppressWarnings("unchecked")
                    Map<String, Object> m = (Map<String, Object>) row;
                    String name = clip(str(m.get("name")), 160);
                    if (!StringUtils.hasText(name)) continue;
                    ScriptDtos.Location base = existingLocsByName.get(name);
                    locsByName.put(name, new ScriptDtos.Location(
                            base != null ? base.id() : UUID.randomUUID().toString(),
                            name,
                            pickText(str(m.get("spacePurpose")), base == null ? "" : base.spacePurpose(), 8000),
                            pickText(str(m.get("narrativeRole")), base == null ? "" : base.narrativeRole(), 8000),
                            pickText(str(m.get("defaultTime")), base == null ? "" : base.defaultTime(), 120),
                            pickText(str(m.get("weather")), base == null ? "" : base.weather(), 120),
                            pickText(str(m.get("atmosphere")), base == null ? "" : base.atmosphere(), 8000),
                            pickText(str(m.get("keyObjects")), base == null ? "" : base.keyObjects(), 8000),
                            base == null ? "" : safe(base.mainEvents()),
                            0));
                }
            }
            List<ScriptDtos.Location> orderedLocs = resequenceLocations(locsByName.values());

            return scriptService.saveWorld(new ScriptDtos.SaveWorldRequest(
                    projectId, project.revision(), nextSetting, orderedItems, orderedLocs))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "world");
                        out.put("worldItemCount", orderedItems.size());
                        out.put("locationCount", orderedLocs.size());
                        out.put("revision", mut.revision());
                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                sessionId, callId, true, "已保存世界观与地点设定", out));
                        return okResult(callId, "script_save_world", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeDeleteEpisodes(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        boolean deleteAll = bool(args.get("deleteAll"));
        List<String> refs = toStringList(args.get("episodeRefs"));
        if (!deleteAll && refs.isEmpty()) {
            return Mono.just(errResult(callId, "script_delete_episodes", "请提供 episodeRefs 或设置 deleteAll=true"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            List<ScriptDtos.EpisodeSummary> allEps = project.episodes() == null ? List.of() : project.episodes();
            List<String> targetIds = new ArrayList<>();
            if (deleteAll) {
                for (ScriptDtos.EpisodeSummary ep : allEps) {
                    targetIds.add(ep.id());
                }
            } else {
                RefMapping mapping = buildRefMapping(project, null);
                Set<String> dedup = new LinkedHashSet<>();
                List<String> unknownRefs = new ArrayList<>();
                for (String ref : refs) {
                    ScriptDtos.EpisodeSummary ep = mapping.refToEpisode().get(ref);
                    if (ep != null) {
                        dedup.add(ep.id());
                    } else {
                        unknownRefs.add(ref);
                    }
                }
                if (!unknownRefs.isEmpty()) {
                    return Mono.just(errResult(callId, "script_delete_episodes",
                            "未匹配到分集短序号：" + String.join("、", unknownRefs) + "，请先调用 script_get_project_summary 确认"));
                }
                if (dedup.isEmpty()) {
                    return Mono.just(errResult(callId, "script_delete_episodes", "未匹配到指定分集短序号，请先调用 script_get_project_summary 确认"));
                }
                targetIds.addAll(dedup);
            }
            AtomicLong currentRev = new AtomicLong(project.revision());
            return deleteEpisodesSequentially(projectId, targetIds, currentRev).map(deletedCount -> {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("workspaceChanged", deletedCount > 0);
                out.put("section", "episodes");
                out.put("deletedCount", deletedCount);
                out.put("remainingEpisodeCount", Math.max(0, allEps.size() - deletedCount));
                out.put("revision", currentRev.get());
                eventEmitter.emit(userId, AgentEvent.toolResult(
                        sessionId, callId, true, "已删除 " + deletedCount + " 集及其场次", out));
                return okResult(callId, "script_delete_episodes", out);
            });
        });
    }

    private Mono<ToolResultBlock> executeDeleteScenes(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        boolean deleteAll = bool(args.get("deleteAll"));
        List<String> sceneRefs = toStringList(args.get("sceneRefs"));
        if (!deleteAll && sceneRefs.isEmpty()) {
            return Mono.just(errResult(callId, "script_delete_scenes", "请提供 sceneRefs 或设置 deleteAll=true"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            RefMapping baseMapping = buildRefMapping(project, null);
            String epRef = str(args.get("episodeRef"));
            String epId;
            if (StringUtils.hasText(epRef)) {
                ScriptDtos.EpisodeSummary matched = baseMapping.refToEpisode().get(epRef);
                if (matched == null) {
                    return Mono.just(errResult(callId, "script_delete_scenes",
                            "未匹配到分集短序号：" + epRef + "，请先调用 script_get_project_summary 确认"));
                }
                epId = matched.id();
            } else {
                epId = StringUtils.hasText(defaultEpisodeId) ? defaultEpisodeId
                        : (project.episodes() != null && !project.episodes().isEmpty()
                                ? project.episodes().getFirst().id() : "");
            }
            if (!StringUtils.hasText(epId)) {
                return Mono.just(errResult(callId, "script_delete_scenes", "当前项目尚无分集"));
            }
            return scriptService.getEpisode(projectId, epId).flatMap(epDetail -> {
                List<ScriptDtos.Scene> allScenes = epDetail.scenes() == null ? List.of() : epDetail.scenes();
                Set<String> deleteIds = new HashSet<>();
                if (deleteAll) {
                    allScenes.forEach(sc -> deleteIds.add(sc.id()));
                } else {
                    RefMapping mapping = buildRefMapping(project, epDetail);
                    List<String> unknownRefs = new ArrayList<>();
                    for (String ref : sceneRefs) {
                        ScriptDtos.Scene sc = mapping.refToScene().get(ref);
                        if (sc != null) {
                            deleteIds.add(sc.id());
                        } else {
                            unknownRefs.add(ref);
                        }
                    }
                    if (!unknownRefs.isEmpty()) {
                        return Mono.just(errResult(callId, "script_delete_scenes",
                                "未匹配到场次短序号：" + String.join("、", unknownRefs) + "，请先调用 script_read_episode 确认"));
                    }
                    if (deleteIds.isEmpty()) {
                        return Mono.just(errResult(callId, "script_delete_scenes", "未匹配到指定场次短序号，请先调用 script_read_episode 确认"));
                    }
                }
                List<ScriptDtos.Scene> remaining = new ArrayList<>();
                int idx = 0;
                for (ScriptDtos.Scene sc : allScenes) {
                    if (deleteIds.contains(sc.id())) continue;
                    remaining.add(new ScriptDtos.Scene(
                            sc.id(), sc.locationId(), idx + 1, sc.title(), sc.interiorExterior(),
                            sc.timeDescription(), sc.sceneGoal(), sc.actionSummary(), sc.transitionDescription(),
                            sc.previousRelation(), sc.nextRelation(), idx,
                            sc.characterIds() == null ? List.of() : sc.characterIds(),
                            sc.blocks() == null ? List.of() : sc.blocks()));
                    idx++;
                }
                int deletedCount = allScenes.size() - remaining.size();
                if (deletedCount == 0) {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("workspaceChanged", false);
                    out.put("section", "episodes");
                    out.put("deletedCount", 0);
                    out.put("remainingSceneCount", remaining.size());
                    out.put("revision", project.revision());
                    return Mono.just(okResult(callId, "script_delete_scenes", out));
                }
                return scriptService.saveEpisode(new ScriptDtos.SaveEpisodeRequest(
                        projectId, project.revision(), new ScriptDtos.EpisodeDetail(epDetail.episode(), remaining)))
                        .map(mut -> {
                            Map<String, Object> out = new LinkedHashMap<>();
                            out.put("ok", true);
                            out.put("workspaceChanged", true);
                            out.put("section", "episodes");
                            out.put("episodeRef", baseMapping.episodeIdToRef().getOrDefault(epId, ""));
                            out.put("deletedCount", deletedCount);
                            out.put("remainingSceneCount", remaining.size());
                            out.put("revision", mut.revision());
                            eventEmitter.emit(userId, AgentEvent.toolResult(
                                    sessionId, callId, true, "已删除 " + deletedCount + " 个场次", out));
                            return okResult(callId, "script_delete_scenes", out);
                        });
            });
        });
    }

    private Mono<ToolResultBlock> executeDeleteCharacters(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        boolean deleteAll = bool(args.get("deleteAll"));
        Set<String> targetNames = new LinkedHashSet<>(toStringList(args.get("names")));
        if (!deleteAll && targetNames.isEmpty()) {
            return Mono.just(errResult(callId, "script_delete_characters", "请提供 names 或设置 deleteAll=true"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            List<ScriptDtos.Character> current = project.characters() == null ? List.of() : project.characters();
            List<ScriptDtos.Character> remaining = deleteAll
                    ? List.of()
                    : resequenceCharacters(current.stream().filter(c -> !targetNames.contains(safe(c.name()))).toList());
            int deletedCount = current.size() - remaining.size();
            if (!deleteAll && deletedCount == 0) {
                return Mono.just(errResult(callId, "script_delete_characters", "未匹配到指定人物姓名"));
            }
            List<ScriptDtos.CharacterRelation> remainingRelations = filterValidRelations(project.characterRelations(), remaining);
            return scriptService.saveCharacters(new ScriptDtos.SaveCharactersRequest(
                    projectId, project.revision(), remaining, remainingRelations))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "characters");
                        out.put("deletedCount", deletedCount);
                        out.put("remainingCharacterCount", remaining.size());
                        out.put("remainingRelationCount", remainingRelations.size());
                        out.put("revision", mut.revision());
                        String summary = deleteAll ? "已清空全部人物与人物关系" : "已删除 " + deletedCount + " 位人物";
                        eventEmitter.emit(userId, AgentEvent.toolResult(sessionId, callId, true, summary, out));
                        return okResult(callId, "script_delete_characters", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeDeleteWorld(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        boolean deleteAll = bool(args.get("deleteAll"));
        boolean clearSettings = deleteAll || bool(args.get("clearSettings"));
        Set<String> itemNames = new LinkedHashSet<>(toStringList(args.get("worldItemNames")));
        Set<String> locationNames = new LinkedHashSet<>(toStringList(args.get("locationNames")));
        if (!deleteAll && !clearSettings && itemNames.isEmpty() && locationNames.isEmpty()) {
            return Mono.just(errResult(callId, "script_delete_world",
                    "请指定 deleteAll=true、clearSettings=true、worldItemNames 或 locationNames"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            ScriptDtos.WorldSetting nextSetting = clearSettings
                    ? new ScriptDtos.WorldSetting("", "", "", "")
                    : (project.worldSetting() == null ? new ScriptDtos.WorldSetting("", "", "", "") : project.worldSetting());
            List<ScriptDtos.WorldItem> curItems = project.worldItems() == null ? List.of() : project.worldItems();
            List<ScriptDtos.WorldItem> nextItems = deleteAll
                    ? List.of()
                    : resequenceWorldItems(curItems.stream().filter(w -> !itemNames.contains(safe(w.name()))).toList());
            List<ScriptDtos.Location> curLocs = project.locations() == null ? List.of() : project.locations();
            List<ScriptDtos.Location> nextLocs = deleteAll
                    ? List.of()
                    : resequenceLocations(curLocs.stream().filter(l -> !locationNames.contains(safe(l.name()))).toList());
            int deletedItems = curItems.size() - nextItems.size();
            int deletedLocs = curLocs.size() - nextLocs.size();
            if (!deleteAll && !clearSettings && deletedItems == 0 && deletedLocs == 0) {
                return Mono.just(errResult(callId, "script_delete_world", "未匹配到指定的世界观条目或场景地点名称"));
            }
            return scriptService.saveWorld(new ScriptDtos.SaveWorldRequest(
                    projectId, project.revision(), nextSetting, nextItems, nextLocs))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "world");
                        out.put("clearedSettings", clearSettings);
                        out.put("deletedWorldItemCount", deletedItems);
                        out.put("deletedLocationCount", deletedLocs);
                        out.put("revision", mut.revision());
                        String summary = deleteAll ? "已清空全部世界观与地点" : "已删除指定世界观/地点内容";
                        eventEmitter.emit(userId, AgentEvent.toolResult(sessionId, callId, true, summary, out));
                        return okResult(callId, "script_delete_world", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeClearOutline(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        boolean keepEvents = bool(args.get("keepEvents"));
        return scriptService.getProject(projectId).flatMap(project -> {
            List<ScriptDtos.StoryEvent> nextEvents = keepEvents
                    ? pruneOutlineEvents(project.storyEvents(), List.of())
                    : List.of();
            int clearedSections = project.outlineSections() == null ? 0 : project.outlineSections().size();
            int clearedEvents = (project.storyEvents() == null ? 0 : project.storyEvents().size()) - nextEvents.size();
            return scriptService.saveOutline(new ScriptDtos.SaveOutlineRequest(
                    projectId, project.revision(), List.of(), nextEvents))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("section", "outline");
                        out.put("clearedSectionCount", clearedSections);
                        out.put("clearedEventCount", clearedEvents);
                        out.put("revision", mut.revision());
                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                sessionId, callId, true, keepEvents ? "已清空大纲结构段（已保留事件）" : "已清空故事大纲与关键事件", out));
                        return okResult(callId, "script_clear_outline", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeClearSections(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            Map<String, Object> args) {
        Set<String> valid = Set.of("episodes", "outline", "characters", "world", "overview");
        Set<String> requested = new LinkedHashSet<>();
        for (String sec : toStringList(args.get("sections"))) {
            if (valid.contains(sec)) {
                requested.add(sec);
            }
        }
        if (requested.isEmpty()) {
            return Mono.just(errResult(callId, "script_clear_sections",
                    "sections 不能为空，可选值：episodes / outline / characters / world / overview"));
        }
        return scriptService.getProject(projectId).flatMap(project -> {
            AtomicLong currentRev = new AtomicLong(project.revision());
            Map<String, Object> cleared = new LinkedHashMap<>();
            Mono<Void> chain = Mono.empty();

            if (requested.contains("episodes")) {
                List<String> epIds = project.episodes() == null ? List.of()
                        : project.episodes().stream().map(ScriptDtos.EpisodeSummary::id).toList();
                chain = chain.then(Mono.defer(() -> deleteEpisodesSequentially(projectId, epIds, currentRev)
                        .doOnNext(count -> cleared.put("episodes", Map.of("deletedEpisodeCount", count)))
                        .then()));
            }
            if (requested.contains("outline")) {
                int secCount = project.outlineSections() == null ? 0 : project.outlineSections().size();
                int evtCount = project.storyEvents() == null ? 0 : project.storyEvents().size();
                chain = chain.then(Mono.defer(() -> scriptService.saveOutline(new ScriptDtos.SaveOutlineRequest(
                        projectId, currentRev.get(), List.of(), List.of()))
                        .doOnNext(mut -> {
                            currentRev.set(mut.revision());
                            cleared.put("outline", Map.of("clearedSectionCount", secCount, "clearedEventCount", evtCount));
                        })
                        .then()));
            }
            if (requested.contains("characters")) {
                int charCount = project.characters() == null ? 0 : project.characters().size();
                int relCount = project.characterRelations() == null ? 0 : project.characterRelations().size();
                chain = chain.then(Mono.defer(() -> scriptService.saveCharacters(new ScriptDtos.SaveCharactersRequest(
                        projectId, currentRev.get(), List.of(), List.of()))
                        .doOnNext(mut -> {
                            currentRev.set(mut.revision());
                            cleared.put("characters", Map.of("clearedCharacterCount", charCount, "clearedRelationCount", relCount));
                        })
                        .then()));
            }
            if (requested.contains("world")) {
                int itemCount = project.worldItems() == null ? 0 : project.worldItems().size();
                int locCount = project.locations() == null ? 0 : project.locations().size();
                chain = chain.then(Mono.defer(() -> scriptService.saveWorld(new ScriptDtos.SaveWorldRequest(
                        projectId, currentRev.get(), new ScriptDtos.WorldSetting("", "", "", ""), List.of(), List.of()))
                        .doOnNext(mut -> {
                            currentRev.set(mut.revision());
                            cleared.put("world", Map.of("clearedWorldItemCount", itemCount, "clearedLocationCount", locCount));
                        })
                        .then()));
            }
            if (requested.contains("overview")) {
                ScriptDtos.ProjectOverview cur = project.overview();
                ScriptDtos.ProjectOverview emptyOverview = new ScriptDtos.ProjectOverview(
                        cur.title(), cur.contentType(), "", "", "",
                        cur.targetDurationSeconds(), cur.targetEpisodeCount(), "", "", "", "", "");
                chain = chain.then(Mono.defer(() -> scriptService.saveOverview(new ScriptDtos.SaveOverviewRequest(
                        projectId, currentRev.get(), emptyOverview))
                        .doOnNext(mut -> {
                            currentRev.set(mut.revision());
                            cleared.put("overview", Map.of("cleared", true));
                        })
                        .then()));
            }

            return chain.then(Mono.fromSupplier(() -> {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("workspaceChanged", true);
                out.put("clearedSections", cleared);
                out.put("revision", currentRev.get());
                eventEmitter.emit(userId, AgentEvent.toolResult(
                        sessionId, callId, true, "已按依赖顺序清空选定板块：" + String.join("、", requested), out));
                return okResult(callId, "script_clear_sections", out);
            }));
        });
    }

    private Mono<Integer> deleteEpisodesSequentially(String projectId, List<String> episodeIds, AtomicLong currentRev) {
        if (episodeIds == null || episodeIds.isEmpty()) {
            return Mono.just(0);
        }
        return Flux.fromIterable(episodeIds)
                .concatMap(epId -> scriptService.deleteEpisode(
                        new ScriptDtos.DeleteEpisodeRequest(projectId, currentRev.get(), epId))
                        .doOnNext(mut -> currentRev.set(mut.revision())))
                .count()
                .map(Long::intValue);
    }

    private static List<ScriptDtos.StoryEvent> pruneOutlineEvents(
            List<ScriptDtos.StoryEvent> events,
            List<ScriptDtos.OutlineSection> sections) {
        if (events == null || events.isEmpty()) {
            return List.of();
        }
        Set<String> sectionIds = new HashSet<>();
        for (ScriptDtos.OutlineSection s : sections) {
            sectionIds.add(s.id());
        }
        List<ScriptDtos.StoryEvent> out = new ArrayList<>();
        int idx = 0;
        for (ScriptDtos.StoryEvent e : events) {
            String nextSectionId = StringUtils.hasText(e.outlineSectionId()) && sectionIds.contains(e.outlineSectionId())
                    ? e.outlineSectionId() : null;
            out.add(new ScriptDtos.StoryEvent(
                    e.id(), nextSectionId, e.episodeId(), e.sceneId(),
                    e.eventType(), e.title(), e.description(), idx++));
        }
        return out;
    }

    private static List<ScriptDtos.Character> resequenceCharacters(java.util.Collection<ScriptDtos.Character> chars) {
        if (chars == null || chars.isEmpty()) {
            return List.of();
        }
        List<ScriptDtos.Character> ordered = new ArrayList<>();
        int idx = 0;
        for (ScriptDtos.Character c : chars) {
            ordered.add(new ScriptDtos.Character(
                    c.id(), c.name(), c.gender(), c.identity(), c.age(), c.occupation(), c.roleType(),
                    c.personality(), c.valuesDescription(), c.goal(), c.desire(), c.fear(), c.motivation(),
                    c.appearanceDescription(), c.habits(), c.speechStyle(), c.backgroundStory(),
                    c.characterArc(), idx++));
        }
        return ordered;
    }

    private static List<ScriptDtos.CharacterRelation> filterValidRelations(
            List<ScriptDtos.CharacterRelation> relations,
            List<ScriptDtos.Character> remainingCharacters) {
        if (relations == null || relations.isEmpty() || remainingCharacters == null || remainingCharacters.isEmpty()) {
            return List.of();
        }
        Set<String> validIds = new HashSet<>();
        for (ScriptDtos.Character c : remainingCharacters) {
            validIds.add(c.id());
        }
        List<ScriptDtos.CharacterRelation> out = new ArrayList<>();
        int idx = 0;
        for (ScriptDtos.CharacterRelation r : relations) {
            if (!validIds.contains(r.sourceCharacterId()) || !validIds.contains(r.targetCharacterId())) continue;
            out.add(new ScriptDtos.CharacterRelation(
                    r.id(), r.sourceCharacterId(), r.targetCharacterId(), r.relationshipType(),
                    r.relationshipDirection(), r.storyStage(), r.conflictDescription(), r.description(), idx++));
        }
        return out;
    }

    private static List<ScriptDtos.WorldItem> resequenceWorldItems(java.util.Collection<ScriptDtos.WorldItem> items) {
        if (items == null || items.isEmpty()) {
            return List.of();
        }
        List<ScriptDtos.WorldItem> ordered = new ArrayList<>();
        int idx = 0;
        for (ScriptDtos.WorldItem w : items) {
            ordered.add(new ScriptDtos.WorldItem(w.id(), w.itemType(), w.name(), w.description(), idx++));
        }
        return ordered;
    }

    private static List<ScriptDtos.Location> resequenceLocations(java.util.Collection<ScriptDtos.Location> locs) {
        if (locs == null || locs.isEmpty()) {
            return List.of();
        }
        List<ScriptDtos.Location> ordered = new ArrayList<>();
        int idx = 0;
        for (ScriptDtos.Location loc : locs) {
            ordered.add(new ScriptDtos.Location(
                    loc.id(), loc.name(), loc.spacePurpose(), loc.narrativeRole(),
                    loc.defaultTime(), loc.weather(), loc.atmosphere(), loc.keyObjects(),
                    loc.mainEvents(), idx++));
        }
        return ordered;
    }

    private Mono<ToolResultBlock> executeGenerateDraft(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            String defaultTargetType,
            String defaultTargetId,
            String defaultTargetLabel,
            String textModel,
            List<Long> activeSkillIds,
            Map<String, Object> args,
            AgenticLoopRunner.TimelineRecorder recorder) {
        String actionType = str(args.get("actionType"));
        if (!ScriptAiActions.ALL_SET.contains(actionType)) {
            return Mono.just(errResult(callId, "script_generate_draft", "不支持的剧本 AI 动作：" + actionType));
        }
        if (!StringUtils.hasText(textModel)) {
            return Mono.just(errResult(callId, "script_generate_draft", "未配置文本模型"));
        }
        Integer durationSeconds = args.get("episodeDurationSeconds") instanceof Number n
                ? Math.min(600, Math.max(30, n.intValue())) : null;
        Integer targetEpisodeCount = args.get("targetEpisodeCount") instanceof Number n && n.intValue() >= 1
                ? Math.min(1000, n.intValue()) : null;
        String instruction = str(args.get("instruction"));
        String targetRef = str(args.get("targetRef"));

        Mono<Optional<ScriptDtos.EpisodeDetail>> episodeMono = StringUtils.hasText(defaultEpisodeId)
                ? scriptService.getEpisode(projectId, defaultEpisodeId).map(Optional::of).onErrorReturn(Optional.empty())
                : Mono.just(Optional.empty());

        return Mono.zip(scriptService.getProject(projectId), episodeMono).flatMap(tuple -> {
            ScriptDtos.ProjectDetail project = tuple.getT1();
            RefMapping mapping = buildRefMapping(project, tuple.getT2().orElse(null));
            ResolvedTarget target = resolveActionTarget(
                    actionType, targetRef, project, mapping, defaultEpisodeId,
                    defaultTargetType, defaultTargetId, defaultTargetLabel);
            ScriptDtos.GenerateDraftRequest draftReq = new ScriptDtos.GenerateDraftRequest(
                    projectId, project.revision(), actionType, target.targetType(),
                    emptyToNull(target.targetId()), instruction, textModel, durationSeconds, targetEpisodeCount,
                    activeSkillIds == null || activeSkillIds.isEmpty() ? null : activeSkillIds);
            return scriptAgentService.generateDraft(draftReq).map(draft -> {
                if (recorder != null) {
                    recorder.appendMessageMeta("draftIds", draft.id());
                }
                String charged = CreditAmounts.text(draft.chargedCredits() == null ? BigDecimal.ZERO : draft.chargedCredits());
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("workspaceChanged", true);
                out.put("draftGenerated", true);
                out.put("draftId", draft.id());
                out.put("actionType", draft.actionType());
                out.put("targetType", draft.targetType());
                out.put("targetLabel", target.targetLabel());
                out.put("chargedCredits", charged);
                out.put("draftSummary", summarizeDraftData(draft.actionType(), draft.targetType(), draft.draftData()));
                eventEmitter.emit(userId, AgentEvent.toolResult(
                        sessionId, callId, true, "已生成「" + target.targetLabel() + "」审核草稿", out));
                return okResult(callId, "script_generate_draft", out);
            });
        });
    }

    /**
     * 提取已持久化草稿的真实紧凑摘要，避免外层对话模型在盲盒状态下编造草稿内容。
     *
     * @param actionType 动作类型
     * @param targetType 目标类型
     * @param draftData 草稿JSON
     * @return 紧凑摘要对象
     */
    private JSONObject summarizeDraftData(String actionType, String targetType, JSONObject draftData) {
        JSONObject summary = new JSONObject();
        if (draftData == null || draftData.isEmpty()) {
            return summary;
        }
        switch (targetType == null ? "" : targetType) {
            case "episodes" -> {
                JSONArray episodes = draftData.getJSONArray("episodes");
                int total = episodes == null ? 0 : episodes.size();
                summary.put("episodeCount", total);
                if (episodes != null && !episodes.isEmpty()) {
                    JSONObject first = episodes.getJSONObject(0);
                    if (first != null && first.getIntValue("targetDurationSeconds") > 0) {
                        summary.put("episodeDurationSeconds", first.getIntValue("targetDurationSeconds"));
                    }
                    int limit = Math.min(total, 50);
                    JSONArray items = new JSONArray();
                    for (int i = 0; i < limit; i++) {
                        JSONObject ep = episodes.getJSONObject(i);
                        if (ep == null) {
                            continue;
                        }
                        JSONObject item = new JSONObject();
                        item.put("episodeNumber", ep.getIntValue("episodeNumber"));
                        item.put("title", safe(ep.getString("title")));
                        item.put("summary", clip(ep.getString("summary"), 80));
                        items.add(item);
                    }
                    summary.put("episodes", items);
                    if (total > limit) {
                        summary.put("truncated", true);
                    }
                }
            }
            case "outline" -> {
                JSONArray sections = draftData.getJSONArray("sections");
                JSONArray events = draftData.getJSONArray("events");
                summary.put("sectionCount", sections == null ? 0 : sections.size());
                summary.put("eventCount", events == null ? 0 : events.size());
                summary.put("sectionTitles", collectTitles(sections, "title", 20));
            }
            case "characters" -> {
                JSONArray characters = draftData.getJSONArray("characters");
                JSONArray relations = draftData.getJSONArray("relations");
                summary.put("characterCount", characters == null ? 0 : characters.size());
                summary.put("relationCount", relations == null ? 0 : relations.size());
                summary.put("characterNames", collectTitles(characters, "name", 30));
            }
            case "world" -> {
                JSONArray items = draftData.getJSONArray("worldItems");
                JSONArray locations = draftData.getJSONArray("locations");
                summary.put("worldItemCount", items == null ? 0 : items.size());
                summary.put("locationCount", locations == null ? 0 : locations.size());
                summary.put("locationNames", collectTitles(locations, "name", 30));
            }
            case "episode" -> {
                JSONObject episode = draftData.getJSONObject("episode");
                JSONArray scenes = draftData.getJSONArray("scenes");
                if (episode != null) {
                    summary.put("episodeNumber", episode.getIntValue("episodeNumber"));
                    summary.put("title", safe(episode.getString("title")));
                }
                summary.put("sceneCount", scenes == null ? 0 : scenes.size());
                summary.put("sceneHeadings", collectTitles(scenes, "title", 30));
            }
            case "overview" -> {
                if ("storyDirections".equals(actionType)) {
                    JSONArray candidates = draftData.getJSONArray("candidates");
                    summary.put("candidateCount", candidates == null ? 0 : candidates.size());
                    summary.put("candidateNames", collectTitles(candidates, "name", 10));
                } else {
                    summary.put("title", safe(draftData.getString("title")));
                    summary.put("targetEpisodeCount", draftData.getIntValue("targetEpisodeCount"));
                    summary.put("targetDurationSeconds", draftData.getIntValue("targetDurationSeconds"));
                }
            }
            default -> { }
        }
        return summary;
    }

    private JSONArray collectTitles(JSONArray array, String field, int limit) {
        JSONArray result = new JSONArray();
        if (array == null) {
            return result;
        }
        int count = Math.min(array.size(), limit);
        for (int i = 0; i < count; i++) {
            JSONObject obj = array.getJSONObject(i);
            if (obj != null) {
                String value = safe(obj.getString(field));
                if (!value.isEmpty()) {
                    result.add(value);
                }
            }
        }
        return result;
    }

    // ===== 上下文与映射辅助方法 =====

    private List<Msg> buildFreshMessages(
            AgentSession session,
            ScriptDtos.ProjectDetail project,
            ScriptDtos.EpisodeDetail selectedEpisode,
            ScriptDtos.AgentChatRequest request,
            RefMapping mapping,
            JSONObject novelContext) {
        List<Msg> msgs = AgenticLoopRunner.buildHistoryMessages(session, request.message(), MAX_HISTORY_TURNS);
        JSONObject ctx = buildProjectSummaryPayload(project, mapping, request.selectedEpisodeId());
        ctx.put("currentSection", StringUtils.hasText(request.section()) ? request.section().trim() : "overview");
        if (novelContext != null && !novelContext.isEmpty()) {
            ctx.put("novelContext", novelContext);
        }
        if (StringUtils.hasText(request.targetType())) {
            JSONObject targetObj = new JSONObject();
            targetObj.put("targetType", request.targetType().trim());
            if ("scene".equals(request.targetType()) && StringUtils.hasText(request.targetId())) {
                targetObj.put("targetRef", mapping.sceneIdToRef().getOrDefault(request.targetId(), ""));
            } else if ("episode".equals(request.targetType()) && StringUtils.hasText(request.targetId())) {
                targetObj.put("targetRef", mapping.episodeIdToRef().getOrDefault(request.targetId(), ""));
            }
            if (StringUtils.hasText(request.targetLabel())) {
                targetObj.put("label", request.targetLabel().trim());
            }
            ctx.put("currentTarget", targetObj);
        }
        if (selectedEpisode != null) {
            ctx.put("selectedEpisodeDetail", buildEpisodeDetailPayload(selectedEpisode, mapping, project.characters()));
        }
        String content = request.message().trim() + "\n\n【当前剧本实时上下文】\n" + ctx.toJSONString();
        msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(content).build())).build());
        return msgs;
    }

    private JSONObject buildProjectSummaryPayload(
            ScriptDtos.ProjectDetail project,
            RefMapping mapping,
            String selectedEpisodeId) {
        JSONObject root = new JSONObject();
        if (StringUtils.hasText(selectedEpisodeId) && mapping.episodeIdToRef().containsKey(selectedEpisodeId)) {
            root.put("selectedEpisodeRef", mapping.episodeIdToRef().get(selectedEpisodeId));
        }
        ScriptDtos.ProjectOverview ov = project.overview();
        JSONObject overviewObj = new JSONObject();
        overviewObj.put("title", safe(ov.title()));
        overviewObj.put("contentType", safe(ov.contentType()));
        overviewObj.put("genre", safe(ov.genre()));
        overviewObj.put("logline", clip(ov.logline(), 600));
        overviewObj.put("synopsis", clip(ov.synopsis(), 1200));
        overviewObj.put("theme", clip(ov.theme(), 400));
        overviewObj.put("mainPlot", clip(ov.mainPlot(), 1000));
        overviewObj.put("mainConflict", clip(ov.mainConflict(), 600));
        overviewObj.put("endingDirection", clip(ov.endingDirection(), 500));
        overviewObj.put("targetEpisodeCount", ov.targetEpisodeCount());
        overviewObj.put("targetDurationSeconds", ov.targetDurationSeconds());
        root.put("overview", overviewObj);

        JSONArray outlineArr = new JSONArray();
        if (project.outlineSections() != null) {
            for (ScriptDtos.OutlineSection sec : project.outlineSections()) {
                JSONObject item = new JSONObject();
                item.put("sectionType", safe(sec.sectionType()));
                item.put("title", safe(sec.title()));
                item.put("content", clip(sec.content(), 450));
                outlineArr.add(item);
            }
        }
        root.put("outlineSections", outlineArr);

        JSONArray charArr = new JSONArray();
        if (project.characters() != null) {
            int limit = Math.min(project.characters().size(), 20);
            for (int i = 0; i < limit; i++) {
                ScriptDtos.Character ch = project.characters().get(i);
                JSONObject item = new JSONObject();
                item.put("name", safe(ch.name()));
                item.put("gender", safe(ch.gender()));
                item.put("roleType", safe(ch.roleType()));
                item.put("identity", clip(ch.identity(), 160));
                item.put("personality", clip(ch.personality(), 160));
                item.put("speechStyle", clip(ch.speechStyle(), 160));
                item.put("habits", clip(ch.habits(), 120));
                item.put("goal", clip(ch.goal(), 160));
                charArr.add(item);
            }
        }
        root.put("characters", charArr);

        if (project.worldSetting() != null) {
            JSONObject worldObj = new JSONObject();
            worldObj.put("era", safe(project.worldSetting().era()));
            worldObj.put("region", safe(project.worldSetting().region()));
            worldObj.put("overallTone", clip(project.worldSetting().overallTone(), 300));
            worldObj.put("worldItemCount", project.worldItems() == null ? 0 : project.worldItems().size());
            if (project.locations() != null && !project.locations().isEmpty()) {
                worldObj.put("locations", project.locations().stream().limit(15).map(ScriptDtos.Location::name).toList());
            }
            root.put("world", worldObj);
        }

        JSONArray episodesArr = new JSONArray();
        mapping.refToEpisode().forEach((ref, ep) -> {
            JSONObject item = new JSONObject();
            item.put("ref", ref);
            item.put("episodeNumber", ep.episodeNumber());
            item.put("title", safe(ep.title()));
            item.put("summary", clip(ep.summary(), 260));
            item.put("targetDurationSeconds", ep.targetDurationSeconds());
            item.put("completionStatus", safe(ep.completionStatus()));
            episodesArr.add(item);
        });
        root.put("episodes", episodesArr);

        boolean overviewReady = StringUtils.hasText(ov.logline()) || StringUtils.hasText(ov.synopsis());
        boolean outlineReady = project.outlineSections() != null && !project.outlineSections().isEmpty()
                && project.outlineSections().stream().allMatch(sec -> StringUtils.hasText(sec.content()));
        boolean hasEpisodes = project.episodes() != null && !project.episodes().isEmpty();

        JSONObject prereq = new JSONObject();
        prereq.put("overviewReady", overviewReady);
        prereq.put("outlineReady", outlineReady);
        prereq.put("hasEpisodes", hasEpisodes);
        root.put("prerequisiteState", prereq);

        List<String> availableActions = new ArrayList<>();
        for (String action : ScriptAiActions.ALL) {
            if (isActionUnlocked(action, overviewReady, outlineReady, hasEpisodes)) {
                availableActions.add(action);
            }
        }
        root.put("availableActions", availableActions);
        return root;
    }

    private JSONObject buildEpisodeDetailPayload(ScriptDtos.EpisodeDetail ep, RefMapping mapping,
                                                 List<ScriptDtos.Character> characters) {
        Map<String, String> charNames = new LinkedHashMap<>();
        if (characters != null) {
            for (ScriptDtos.Character ch : characters) {
                charNames.put(ch.id(), safe(ch.name()));
            }
        }
        JSONObject out = new JSONObject();
        out.put("episodeNumber", ep.episode().episodeNumber());
        out.put("title", safe(ep.episode().title()));
        out.put("openingHook", clip(ep.episode().openingHook(), 240));
        out.put("summary", clip(ep.episode().summary(), 400));
        out.put("endingHook", clip(ep.episode().endingHook(), 240));
        JSONArray scenesArr = new JSONArray();
        int remainingChars = 18_000;
        boolean truncated = false;
        for (Map.Entry<String, ScriptDtos.Scene> entry : mapping.refToScene().entrySet()) {
            ScriptDtos.Scene scene = entry.getValue();
            JSONObject s = new JSONObject();
            s.put("ref", entry.getKey());
            s.put("sceneNumber", scene.sceneNumber());
            s.put("title", safe(scene.title()));
            s.put("sceneGoal", clip(scene.sceneGoal(), 240));
            JSONArray blocksArr = new JSONArray();
            if (scene.blocks() != null) {
                for (ScriptDtos.ScriptBlock block : scene.blocks()) {
                    if (!StringUtils.hasText(block.content())) continue;
                    String content = block.content().trim();
                    if (remainingChars <= 0) {
                        truncated = true;
                        break;
                    }
                    if (content.length() > remainingChars) {
                        content = content.substring(0, remainingChars);
                        truncated = true;
                    }
                    remainingChars -= content.length();
                    JSONObject b = new JSONObject();
                    b.put("blockType", safe(block.blockType()));
                    if ("dialogue".equals(block.blockType())) {
                        String speaker = charNames.getOrDefault(block.characterId(), "");
                        if (StringUtils.hasText(speaker)) b.put("characterName", speaker);
                    }
                    String delivery = ScriptDtos.ScriptBlock.normalizeDeliveryType(block.deliveryType());
                    if (!"normal".equals(delivery)) b.put("deliveryType", delivery);
                    if (StringUtils.hasText(block.emotionCue())) b.put("emotionCue", block.emotionCue().trim());
                    b.put("content", content);
                    blocksArr.add(b);
                }
            }
            s.put("blocks", blocksArr);
            scenesArr.add(s);
            if (truncated) break;
        }
        out.put("scenes", scenesArr);
        if (truncated) {
            out.put("truncated", true);
        }
        return out;
    }

    private boolean isActionUnlocked(String actionType, boolean overviewReady, boolean outlineReady, boolean hasEpisodes) {
        if ("storyDirections".equals(actionType) || "outline".equals(actionType)) return overviewReady;
        if ("characters".equals(actionType) || "world".equals(actionType) || "episodePlan".equals(actionType)) return outlineReady;
        if ("episodeDraft".equals(actionType)) return outlineReady && hasEpisodes;
        return hasEpisodes;
    }

    private RefMapping buildRefMapping(ScriptDtos.ProjectDetail project, ScriptDtos.EpisodeDetail selectedEpisode) {
        Map<String, ScriptDtos.EpisodeSummary> refToEpisode = new LinkedHashMap<>();
        Map<String, String> episodeIdToRef = new LinkedHashMap<>();
        if (project.episodes() != null) {
            for (int i = 0; i < project.episodes().size(); i++) {
                String ref = "ep" + (i + 1);
                ScriptDtos.EpisodeSummary ep = project.episodes().get(i);
                refToEpisode.put(ref, ep);
                episodeIdToRef.put(ep.id(), ref);
            }
        }
        Map<String, ScriptDtos.Scene> refToScene = new LinkedHashMap<>();
        Map<String, String> sceneIdToRef = new LinkedHashMap<>();
        if (selectedEpisode != null && selectedEpisode.scenes() != null) {
            for (int i = 0; i < selectedEpisode.scenes().size(); i++) {
                String ref = "sc" + (i + 1);
                ScriptDtos.Scene scene = selectedEpisode.scenes().get(i);
                refToScene.put(ref, scene);
                sceneIdToRef.put(scene.id(), ref);
            }
        }
        return new RefMapping(refToEpisode, episodeIdToRef, refToScene, sceneIdToRef);
    }

    private ResolvedTarget resolveActionTarget(
            String actionType,
            String targetRef,
            ScriptDtos.ProjectDetail project,
            RefMapping mapping,
            String selectedEpisodeId,
            String defaultTargetType,
            String defaultTargetId,
            String defaultTargetLabel) {
        if ("storyDirections".equals(actionType)) return new ResolvedTarget("overview", "", "故事概览");
        if ("outline".equals(actionType)) return new ResolvedTarget("outline", "", "故事大纲");
        if ("characters".equals(actionType)) return new ResolvedTarget("characters", "", "人物设定");
        if ("world".equals(actionType)) return new ResolvedTarget("world", "", "世界观与地点");
        if ("episodePlan".equals(actionType)) return new ResolvedTarget("episodes", "", "分集规划");

        if ("episodeDraft".equals(actionType)) {
            ScriptDtos.EpisodeSummary refEp = mapping.refToEpisode().get(targetRef);
            if (refEp != null) return new ResolvedTarget("episode", refEp.id(), episodeLabel(refEp));
            ScriptDtos.EpisodeSummary sel = findEpisode(project, selectedEpisodeId);
            if (sel != null) return new ResolvedTarget("episode", sel.id(), episodeLabel(sel));
            if (project.episodes() != null && !project.episodes().isEmpty()) {
                ScriptDtos.EpisodeSummary first = project.episodes().getFirst();
                return new ResolvedTarget("episode", first.id(), episodeLabel(first));
            }
            return new ResolvedTarget("episode", "", "当前分集");
        }
        ScriptDtos.Scene refScene = mapping.refToScene().get(targetRef);
        if (refScene != null) return new ResolvedTarget("scene", refScene.id(), sceneLabel(refScene));
        ScriptDtos.EpisodeSummary refEp = mapping.refToEpisode().get(targetRef);
        if (refEp != null) return new ResolvedTarget("episode", refEp.id(), episodeLabel(refEp));
        if (StringUtils.hasText(defaultTargetType) && StringUtils.hasText(defaultTargetId)) {
            return new ResolvedTarget(defaultTargetType, defaultTargetId,
                    StringUtils.hasText(defaultTargetLabel) ? defaultTargetLabel : "当前目标");
        }
        ScriptDtos.EpisodeSummary sel = findEpisode(project, selectedEpisodeId);
        if (sel != null) return new ResolvedTarget("episode", sel.id(), episodeLabel(sel));
        return new ResolvedTarget("episode", "", "当前分集");
    }

    private ScriptDtos.EpisodeSummary findEpisode(ScriptDtos.ProjectDetail project, String episodeId) {
        if (!StringUtils.hasText(episodeId) || project.episodes() == null) return null;
        return project.episodes().stream().filter(ep -> episodeId.equals(ep.id())).findFirst().orElse(null);
    }

    private Map<String, Object> buildExtraContext(
            String projectId,
            String section,
            String selectedEpisodeId,
            String targetType,
            String targetId,
            String targetLabel,
            String model,
            Map<String, String> novelRefMap) {
        Map<String, Object> ctx = new LinkedHashMap<>();
        ctx.put("projectId", projectId);
        if (StringUtils.hasText(section)) ctx.put("section", section);
        if (StringUtils.hasText(selectedEpisodeId)) ctx.put("selectedEpisodeId", selectedEpisodeId);
        if (StringUtils.hasText(targetType)) ctx.put("targetType", targetType);
        if (StringUtils.hasText(targetId)) ctx.put("targetId", targetId);
        if (StringUtils.hasText(targetLabel)) ctx.put("targetLabel", targetLabel);
        if (StringUtils.hasText(model)) ctx.put("model", model);
        if (novelRefMap != null) ctx.put("novelRefMap", novelRefMap);
        return ctx;
    }

    private ConcurrentHashMap<String, String> restoreNovelRefMap(Object raw) {
        ConcurrentHashMap<String, String> out = new ConcurrentHashMap<>();
        if (raw instanceof Map<?, ?> map) {
            map.forEach((k, v) -> {
                if (k != null && v != null) {
                    out.put(String.valueOf(k), String.valueOf(v));
                }
            });
        }
        return out;
    }

    private List<String> toStringIds(List<Long> ids) {
        return ids == null ? List.of() : ids.stream().map(String::valueOf).toList();
    }

    private AgentTool agentTool(
            String name,
            String description,
            Map<String, Object> parameters,
            BiFunction<String, Map<String, Object>, Mono<ToolResultBlock>> handler) {
        return new AgentTool() {
            @Override public String getName() { return name; }
            @Override public String getDescription() { return description; }
            @Override public Map<String, Object> getParameters() { return parameters; }
            @Override
            public Mono<ToolResultBlock> callAsync(ToolCallParam param) {
                String callId = param.getToolUseBlock() != null && StringUtils.hasText(param.getToolUseBlock().getId())
                        ? param.getToolUseBlock().getId() : UUID.randomUUID().toString();
                Map<String, Object> input = param.getInput() == null ? Map.of() : param.getInput();
                return handler.apply(callId, input);
            }
        };
    }

    private ToolResultBlock okResult(String callId, String name, Map<String, Object> data) {
        return ToolResultBlock.of(callId, name, TextBlock.builder().text(JSON.toJSONString(data)).build());
    }

    private ToolResultBlock errResult(String callId, String name, String message) {
        return ToolResultBlock.of(callId, name,
                TextBlock.builder().text(JSON.toJSONString(Map.of(
                        "ok", false,
                        "error", message == null ? "执行失败" : message))).build(),
                Map.of())
                .withState(io.agentscope.core.message.ToolResultState.ERROR);
    }

    private static List<String> toStringList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String text = item == null ? "" : String.valueOf(item).trim();
            if (StringUtils.hasText(text)) {
                out.add(text);
            }
        }
        return out;
    }

    private static boolean bool(Object raw) {
        if (raw instanceof Boolean b) return b;
        return raw != null && "true".equalsIgnoreCase(String.valueOf(raw).trim());
    }

    private static String pickText(String incoming, String fallback, int maxLen) {
        return StringUtils.hasText(incoming) ? clip(incoming, maxLen) : safe(fallback);
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }

    private static String clip(String value, int maxLen) {
        String text = safe(value);
        return text.length() <= maxLen ? text : text.substring(0, maxLen);
    }

    private static String emptyToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private static String episodeLabel(ScriptDtos.EpisodeSummary ep) {
        return "第" + ep.episodeNumber() + "集" + (StringUtils.hasText(ep.title()) ? " · " + ep.title().trim() : "");
    }

    private static String sceneLabel(ScriptDtos.Scene scene) {
        return "第" + scene.sceneNumber() + "场" + (StringUtils.hasText(scene.title()) ? " · " + scene.title().trim() : "");
    }

    private record RefMapping(
            Map<String, ScriptDtos.EpisodeSummary> refToEpisode,
            Map<String, String> episodeIdToRef,
            Map<String, ScriptDtos.Scene> refToScene,
            Map<String, String> sceneIdToRef) {}

    private record ResolvedTarget(String targetType, String targetId, String targetLabel) {}
}
