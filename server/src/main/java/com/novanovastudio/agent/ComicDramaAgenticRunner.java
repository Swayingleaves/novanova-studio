package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgenticLoopRunner.ConfiguredModelCatalog;
import com.novanovastudio.agent.AgenticLoopRunner.LoopSpec;
import com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot;
import com.novanovastudio.agent.AgenticLoopRunner.TimelineRecorder;
import com.novanovastudio.agent.AgenticLoopRunner.TurnOutcome;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.dto.VideoCompositionDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.service.ComicDramaService;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.VideoCompositionTaskService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.Model;
import io.agentscope.core.tool.AgentTool;
import io.agentscope.core.tool.ToolCallParam;
import io.agentscope.core.tool.Toolkit;
import io.agentscope.core.tool.ToolkitConfig;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Mono;

/**
 * 漫剧工作台（Nana 助手）多步 ReAct 执行引擎。
 * <p>
 * 复用统一 {@link AgenticLoopRunner}，支持流式思考、工具批次折叠、
 * {@code ask_user_questions} 交互挂起恢复与真实漫剧读写/生成工具。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ComicDramaAgenticRunner {

    private static final int MAX_ITERS = 14;
    private static final int MAX_HISTORY_TURNS = 14;
    private static final Set<String> DEDICATED_CARD_TOOLS = Set.of("ask_user_questions");

    private static final String SYSTEM_PROMPT = """
            你是 Novanova Studio 的 Nana 助手（Nana Agent），负责漫剧制片协作，协助创作者高效完成单集分镜编排、镜头画面与对白打磨、最终视频提示词优化及出片流程诊断与执行。

            核心工作规范：
            1. 先查后改：优先调用 comic_get_workspace_summary（必要时调用 comic_get_shot_detail）获取最新分集状态与镜头清单。镜头使用批内短序号（s1、s2...，从 1 起），资产版本使用批内短序号（a1、a2...，从 1 起），严禁编造或输出数据库 UUID。
            2. 实事求是汇报资产就绪状态：以 comic_get_workspace_summary 返回的实时状态字段（assetSummary、assetImageStatus、missingAssetImageCount、assets、finalPrompt、videoStatus）为唯一事实依据；当 missingAssetImageCount 为 0 时，不得声称缺少资产图或建议补齐。
            3. 非破坏性的文本/镜头属性/单条提示词修改（comic_update_shot）：若用户明确要求修改镜头景别、运镜、时长、画面描述、动作、光影、对白、音效或最终视频提示词，直接调用 comic_update_shot 落库生效并反馈修改详情。
            4. 消耗积分或高成本批量操作（comic_split_episode_shots、comic_compose_prompts、comic_generate_asset_images、comic_generate_shot_videos、comic_export_video）：
               - 用户只要求生成某个资产或某一类资产时，调用 comic_generate_asset_images 必须传入对应的 assetRefs（优先）、assetTypes（character / scene / prop）或 assetNames 进行精准筛选，严禁把未要求的缺失资产一并提交；
               - 若用户只是询问方案、缺口或尚未明确拍板模型/范围/确认扣费，请先调用 ask_user_questions 发起 1~3 题确认卡片（涉及图片/视频模型时，选项 value 必须严格取自上下文【当前项目已配置的可选生成模型】中的真实 modelId），等用户点击「继续」后再执行；
               - 若用户已在消息或卡片回答中明确确认执行，直接调用对应工具并依据返回的 chargedCredits、taskCount 等真实结果简洁反馈消耗积分数与执行结果，严禁伪造未执行的结果。
            5. 视觉资产库查询、镜头关联调整与删除（comic_list_project_assets、comic_manage_shot_assets、comic_delete_assets）：
               - 项目视觉资产使用批内短序号 pa1、pa2...（出自 comic_list_project_assets），与镜头 s1、s2... 及分集已关联版本 a1、a2... 相互区分，严禁编造 UUID。
               - 更换/新增/解除镜头关联资产：先调用 comic_list_project_assets 找到对应项目资产，再调用 comic_manage_shot_assets（action 支持 add / remove / replace）；该操作不删除资产库资产，可直接执行并反馈变更。
               - 彻底删除视觉资产（不可逆）：必须先调用 comic_delete_assets（confirm=false）查询影响范围（受影响镜头、已采用提示词、版本与生成图数、运行中任务数）。若存在 runningTaskCount > 0，直接告知用户需先停止/等待任务完成；否则先调用 ask_user_questions 向用户展示影响范围并请其明确确认，得到确认后才可调用 comic_delete_assets（confirm=true）执行物理删除。
            """;

    private final AgentScopeModelFactory modelFactory;
    private final SkillPromptAssembler skillPromptAssembler;
    private final AgentSessionService sessionService;
    private final AgentEventEmitter eventEmitter;
    private final AgentExecutionRegistry executionRegistry;
    private final AgenticLoopRunner loopRunner;
    private final ComicDramaRepository repository;
    private final ComicDramaService comicDramaService;
    private VideoCompositionTaskService videoCompositionTaskService;

    @Autowired(required = false)
    public void setVideoCompositionTaskService(VideoCompositionTaskService videoCompositionTaskService) {
        this.videoCompositionTaskService = videoCompositionTaskService;
    }

    /**
     * 受理一轮漫剧流式对话并在后台异步执行，立即返回会话与请求标识供前端订阅 SSE。
     */
    public Mono<ComicDramaDtos.AgentStreamStartResponse> startTurn(
            Long userId,
            String sessionId,
            ComicDramaDtos.AgentChatRequest request) {
        String requestId = UUID.randomUUID().toString();
        AgenticLoopRunner.ActiveRun activeRun = loopRunner.registerActiveRun(userId, sessionId, requestId);
        executionRegistry.open(userId, sessionId);
        eventEmitter.bindRequest(sessionId, requestId);
        return Mono.deferContextual(ctx -> {
            Disposable subscription = sessionService.findSession(userId, sessionId)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "漫剧助手会话不存在")))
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
            return Mono.just(new ComicDramaDtos.AgentStreamStartResponse(sessionId, requestId, "running"));
        });
    }

    /**
     * 受理 ask_user_questions 断点恢复回答并在后台异步续跑。
     */
    public Mono<ComicDramaDtos.AgentStreamStartResponse> startResume(
            Long userId,
            ComicDramaDtos.SubmitQuestionAnswersRequest request) {
        String sessionId = request.sessionId();
        String requestId = UUID.randomUUID().toString();
        AgenticLoopRunner.ActiveRun activeRun = loopRunner.registerActiveRun(userId, sessionId, requestId);
        executionRegistry.open(userId, sessionId);
        eventEmitter.bindRequest(sessionId, requestId);
        return Mono.deferContextual(ctx -> {
            Disposable subscription = sessionService.findSession(userId, sessionId)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "漫剧助手会话不存在")))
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
            return Mono.just(new ComicDramaDtos.AgentStreamStartResponse(sessionId, requestId, "running"));
        });
    }

    /**
     * 读取指定用户会话当前仍在运行中的回合实时快照（未在运行或已完成落库时返回 null）。
     *
     * @param userId Long 当前用户 ID
     * @param sessionId String 会话 ID
     * @return ComicDramaDtos.ActiveAgentTurn 运行中的回合快照或 null
     */
    public ComicDramaDtos.ActiveAgentTurn getActiveTurn(Long userId, String sessionId) {
        AgenticLoopRunner.ActiveTurnSnapshot snapshot = loopRunner.getActiveTurn(userId, sessionId);
        if (snapshot == null) {
            return null;
        }
        return new ComicDramaDtos.ActiveAgentTurn(
                snapshot.requestId(), snapshot.status(), snapshot.liveTimeline(), snapshot.streamingText());
    }

    /**
     * 请求停止当前正在执行的漫剧流式回合，并主动发射 canceled SSE 事件以解除前端运行态。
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
        log.info("已停止漫剧流式助手对话: userId={}, sessionId={}, requestId={}", userId, sessionId, requestId);
        return Mono.empty();
    }

    /** 执行一轮完整漫剧 ReAct 对话（可被单元测试直接调用）。 */
    public Mono<TurnOutcome> executeTurn(
            Long userId,
            AgentSession session,
            ComicDramaDtos.AgentChatRequest request,
            String requestId) {
        String userMsgId = UUID.randomUUID().toString();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, "comicDrama", "漫剧AI制片助手", requestId, accumulator);
        List<Long> explicitSkillIds = skillPromptAssembler.normalizeNumericIds(request.skillIds());
        List<Long> effectiveSkillIds = skillPromptAssembler.resolveEffectiveSkillIds(explicitSkillIds, session.skillIds());
        Mono<Void> persistSkills = explicitSkillIds != null
                ? sessionService.updateSessionSkillIds(userId, session.id(), effectiveSkillIds)
                : Mono.empty();

        return persistSkills
                .then(sessionService.appendUserMessage(session.id(), userMsgId, request.message().trim()))
                .then(Mono.zip(
                        comicDramaService.getWorkspace(request.projectId()),
                        skillPromptAssembler.resolve(userId, "comicDrama", effectiveSkillIds, false)
                                .onErrorReturn(SkillPromptAssembler.ResolvedSkills.empty()),
                        modelFactory.resolveBillableTextModel(request.model(), billingContext),
                        loopRunner.loadConfiguredModelCatalog()))
                .flatMap(tuple -> {
                    ComicDramaDtos.Workspace workspace = tuple.getT1();
                    SkillPromptAssembler.ResolvedSkills resolvedSkills = tuple.getT2();
                    AgentScopeModelFactory.TextModelSelection selection = tuple.getT3();
                    Model model = selection.agentModel();
                    String effectiveModel = StringUtils.hasText(request.model()) ? request.model() : selection.modelValue();
                    ConfiguredModelCatalog catalog = tuple.getT4();

                    return buildShotMappingWithReadiness(workspace, request.projectId(), request.episodeId())
                            .flatMap(snap -> {
                                List<Msg> inputMsgs = buildFreshMessages(
                                        session, workspace, request, snap, catalog);
                                CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                        String.valueOf(userId), session.id(), null);
                                Map<String, Object> extraContext = buildExtraContext(
                                        request.projectId(), request.episodeId(), request.selectedShotId(),
                                        request.mentionedShotIds(), effectiveModel);
                                AgentChatRequest loopRequest = new AgentChatRequest(
                                        session.id(), AgentSession.PROFILE_COMIC_DRAMA, request.message(),
                                        null, List.of(), List.of(), List.of(), null,
                                        null, toStringIds(effectiveSkillIds), null, null, null, null, null);
                                return executeLoop(userId, session, loopRequest, requestId, model,
                                        resolvedSkills.combinedSystemPrompt(), catalog, stateStore,
                                        inputMsgs, accumulator, request.projectId(),
                                        request.episodeId(), effectiveModel, extraContext);
                            });
                });
    }

    /** 从 ask_user_questions 挂起断点恢复漫剧 ReAct 对话。 */
    public Mono<TurnOutcome> executeResume(
            Long userId,
            AgentSession session,
            ComicDramaDtos.SubmitQuestionAnswersRequest request,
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
        String episodeId = StringUtils.hasText(request.episodeId()) ? request.episodeId() : emptyToNull(str(savedExtra.get("episodeId")));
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
                userId, "comicDrama", "漫剧AI制片助手", requestId, accumulator);
        List<Long> explicitSkillIds = skillPromptAssembler.normalizeNumericIds(request.skillIds());
        List<Long> effectiveSkillIds = skillPromptAssembler.resolveEffectiveSkillIds(
                explicitSkillIds, suspended.sessionSkillIds());
        Msg resumeMsg = AgenticLoopRunner.buildResumeQuestionMsg(expectedCallId, skipped, request.answers());

        return sessionService.updateSuspendedState(userId, session.id(), null)
                .then(sessionService.updateSessionTimeline(userId, session.id(), updatedTimeline))
                .then(Mono.zip(
                        skillPromptAssembler.resolve(userId, "comicDrama", effectiveSkillIds, false)
                                .onErrorReturn(SkillPromptAssembler.ResolvedSkills.empty()),
                        modelFactory.resolveBillableTextModel(selectedModel, billingContext),
                        loopRunner.loadConfiguredModelCatalog()))
                .flatMap(tuple -> {
                    SkillPromptAssembler.ResolvedSkills resolvedSkills = tuple.getT1();
                    AgentScopeModelFactory.TextModelSelection selection = tuple.getT2();
                    Model model = selection.agentModel();
                    String effectiveModel = StringUtils.hasText(selectedModel) ? selectedModel : selection.modelValue();
                    ConfiguredModelCatalog catalog = tuple.getT3();
                    CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                            String.valueOf(userId), session.id(), suspended.agentStateJson());
                    Map<String, Object> extraContext = buildExtraContext(
                            projectId, episodeId,
                            StringUtils.hasText(request.selectedShotId()) ? request.selectedShotId() : str(savedExtra.get("selectedShotId")),
                            request.mentionedShotIds(), effectiveModel);
                    AgentChatRequest loopRequest = new AgentChatRequest(
                            session.id(), AgentSession.PROFILE_COMIC_DRAMA, "",
                            null, List.of(), List.of(), List.of(), null,
                            null, toStringIds(effectiveSkillIds), null, null, null, null, null);
                    return executeLoop(userId, updatedSession, loopRequest, requestId, model,
                            resolvedSkills.combinedSystemPrompt(), catalog, stateStore,
                            List.of(resumeMsg), accumulator, projectId, episodeId, effectiveModel, extraContext);
                });
    }

    private Mono<TurnOutcome> executeLoop(
            Long userId,
            AgentSession session,
            AgentChatRequest loopRequest,
            String requestId,
            Model model,
            String extraSkillPrompt,
            ConfiguredModelCatalog catalog,
            CanvasSessionStateStore stateStore,
            List<Msg> inputMsgs,
            TokenUsageAccumulator accumulator,
            String projectId,
            String defaultEpisodeId,
            String textModel,
            Map<String, Object> extraContext) {
        AgenticLoopRunner.TimelineRecorder recorder = new AgenticLoopRunner.TimelineRecorder(
                session.timeline() == null ? List.of() : session.timeline(), requestId);
        Toolkit toolkit = buildToolkit(
                userId, session.id(), projectId, defaultEpisodeId, textModel, catalog);
        String sysPrompt = StringUtils.hasText(extraSkillPrompt)
                ? SYSTEM_PROMPT + "\n\n【当前加载技能规范与流程指南】\n" + extraSkillPrompt
                : SYSTEM_PROMPT;
        LoopSpec spec = new LoopSpec(
                "comic-drama-agent",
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
                catalog,
                accumulator,
                recorder,
                "已达到最大推理步数上限（" + MAX_ITERS + " 步），请查看当前处理结果。",
                "已达到本轮最大执行步数，请查看当前分集状态。",
                null,
                null,
                extraContext);
        return loopRunner.executeLoop(spec);
    }

    private Mono<TurnOutcome> emitFailure(Long userId, String sessionId, String requestId, Throwable error) {
        String message = error instanceof BusinessException ? error.getMessage()
                : (error.getMessage() != null ? error.getMessage() : "Nana 助手执行失败");
        log.error("漫剧流式助手执行失败: sessionId={}, requestId={}, message={}", sessionId, requestId, message, error);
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
            String textModel,
            ConfiguredModelCatalog catalog) {
        Toolkit toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
        AgenticLoopRunner.registerAskUserQuestionsSchema(toolkit);

        // 1. 查询工作区实时分集与资产就绪状态
        Map<String, Object> summaryParams = schema(Map.of(
                "episodeId", prop("string", "目标分集ID（为空时沿用当前选定分集，传 all 查询全集）")), List.of());
        toolkit.registerAgentTool(agentTool("comic_get_workspace_summary",
                "读取当前漫剧分集的实时镜头列表（短序号 s1、s2...）、资产图就绪状态、提示词与视频状态。",
                summaryParams, (callId, args) -> {
                    String epId = StringUtils.hasText(str(args.get("episodeId"))) ? str(args.get("episodeId")) : defaultEpisodeId;
                    return comicDramaService.getWorkspace(projectId)
                            .flatMap(ws -> buildShotMappingWithReadiness(ws, projectId, epId)
                                    .map(snap -> okResult(callId, "comic_get_workspace_summary",
                                            buildWorkspaceSummaryPayload(ws, epId, snap))))
                            .onErrorResume(err -> Mono.just(errResult(callId, "comic_get_workspace_summary", err.getMessage())));
                }));

        // 2. 查看指定镜头详情
        Map<String, Object> detailParams = schema(Map.of(
                "shotRefs", arrayProp("要查看详情的镜头短序号数组，如 [\"s1\", \"s2\"]", prop("string", "镜头短序号"))), List.of("shotRefs"));
        toolkit.registerAgentTool(agentTool("comic_get_shot_detail",
                "按短序号（s1、s2...）读取指定镜头的完整描述、对白、已采用最终提示词和关联资产明细。",
                detailParams, (callId, args) -> comicDramaService.getWorkspace(projectId)
                        .flatMap(ws -> buildShotMappingWithReadiness(ws, projectId, defaultEpisodeId)
                                .map(snap -> {
                                    List<String> refs = toStringList(args.get("shotRefs"));
                                    Map<String, ComicDramaDtos.PromptVersion> prompts = latestAdoptedPrompts(ws);
                                    Map<String, String> videos = latestVideoStatusByShot(ws);
                                    List<Map<String, Object>> details = new ArrayList<>();
                                    for (String ref : refs) {
                                        ComicDramaDtos.Shot shot = snap.mapping().refToShot().get(ref);
                                        if (shot != null) {
                                            details.add(buildShotJson(ref, shot, prompts.get(shot.id()),
                                                    videos.getOrDefault(shot.id(), "empty"), snap.readiness(), true));
                                        }
                                    }
                                    return okResult(callId, "comic_get_shot_detail", Map.of("shots", details));
                                }))
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_get_shot_detail", err.getMessage())))));

        // 3. 直接修订镜头字段及最终提示词
        Map<String, Object> updateParams = schema(Map.of(
                "edits", arrayProp("待修订的镜头列表，未修改字段不要填写", schema(Map.of(
                        "shotRef", prop("string", "镜头短序号（如 s1）"),
                        "shotSize", prop("string", "景别（如 远景/全景/中景/近景/特写/多景别）"),
                        "cameraMovement", prop("string", "运镜方式"),
                        "durationSeconds", Map.of("type", "number", "description", "时长秒数（0.5~120）"),
                        "visualDescription", prop("string", "画面构图与视觉描述"),
                        "actionDescription", prop("string", "动作描述"),
                        "lightingAtmosphere", prop("string", "光线与氛围"),
                        "dialogueVoiceover", prop("string", "对白或旁白"),
                        "soundDescription", prop("string", "音效描述"),
                        "finalPrompt", prop("string", "修改后的最终视频提示词")), List.of("shotRef")))),
                List.of("edits"));
        toolkit.registerAgentTool(agentTool("comic_update_shot",
                "修改一个或多个镜头的画面/景别/运镜/对白/时长/最终视频提示词并立即落库生效。",
                updateParams, (callId, args) -> executeUpdateShots(userId, sessionId, callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_update_shot", err.getMessage())))));

        // 4. 批量合成最终视频提示词
        Map<String, Object> composeParams = schema(Map.of(
                "shotRefs", arrayProp("需要合成最终提示词的镜头短序号（为空时自动选择当前分集内缺少提示词的镜头）", prop("string", "镜头短序号")),
                "model", prop("string", "可选的文本模型编码（留空使用当前模型）")), List.of());
        toolkit.registerAgentTool(agentTool("comic_compose_prompts",
                "为指定镜头批量合成并采用最终视频提示词（按 Token 实时计费，执行后返回实际消耗积分）。",
                composeParams, (callId, args) -> executeComposePrompts(userId, sessionId, callId, projectId, defaultEpisodeId, textModel, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_compose_prompts", err.getMessage())))));

        // 5. 为缺失资产版本生成资产参考图
        Map<String, Object> genAssetsParams = schema(Map.of(
                "shotRefs", arrayProp("目标镜头短序号（为空时检查当前分集所有镜头中真正缺少资产图的版本）", prop("string", "镜头短序号")),
                "assetRefs", arrayProp("可选，精准指定要生成的资产版本短序号（如 [\"a1\"]，出自 comic_get_workspace_summary / comic_get_shot_detail 的 assets[].assetRef）", prop("string", "资产短序号")),
                "assetTypes", arrayProp("可选，按资产类型筛选：character（人物）/ scene（场景）/ prop（道具）", prop("string", "资产类型")),
                "assetNames", arrayProp("可选，按资产名称精准筛选（匹配资产名或「资产名-版本名」）", prop("string", "资产名称")),
                "model", prop("string", "可选的图片模型 ID（须出自已启用图片模型目录）"),
                "size", prop("string", "画幅比例，如 16:9 或 9:16"),
                "quality", prop("string", "画质档位：low / medium / high")), List.of());
        toolkit.registerAgentTool(agentTool("comic_generate_asset_images",
                "为指定镜头（或当前分集）真正缺失图片的资产版本创建资产生成任务并立即预扣费；可通过 assetRefs、assetTypes、assetNames 精确只生成单个或某类资产，返回任务数、实际提交资产清单与消耗积分。",
                genAssetsParams, (callId, args) -> executeGenerateAssetImages(userId, sessionId, callId, projectId, defaultEpisodeId, catalog, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_generate_asset_images", err.getMessage())))));

        // 6. 为镜头生成分镜视频
        Map<String, Object> genVideoParams = schema(Map.of(
                "shotRefs", arrayProp("目标镜头短序号（如 [\"s1\", \"s2\"]，为空时选择当前分集待生成视频的镜头）", prop("string", "镜头短序号")),
                "model", prop("string", "可选的视频模型 ID（须出自已启用视频模型目录）"),
                "resolution", prop("string", "分辨率：480p / 720p / 1080p"),
                "size", prop("string", "画幅比例，如 16:9 或 9:16")), List.of());
        toolkit.registerAgentTool(agentTool("comic_generate_shot_videos",
                "为指定镜头批量提交视频生成任务并按镜头时长与规格计费，返回任务数与实际消耗积分。",
                genVideoParams, (callId, args) -> executeGenerateShotVideos(userId, sessionId, callId, projectId, defaultEpisodeId, catalog, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_generate_shot_videos", err.getMessage())))));

        // 7. 自动拆分当前分集镜头并应用
        Map<String, Object> splitParams = schema(Map.of(
                "episodeId", prop("string", "目标分集ID（留空使用当前分集）"),
                "shotDuration", prop("string", "单镜头时长档位：short / medium / long / extraLong"),
                "rhythm", prop("string", "分镜节奏说明，如 紧凑爽感、细腻抒情"),
                "focus", prop("string", "补充拆分重点或镜头要求")), List.of());
        toolkit.registerAgentTool(agentTool("comic_split_episode_shots",
                "根据剧本正文自动拆解生成当前分集的镜头清单并确认应用替换（消耗文本模型积分）。",
                splitParams, (callId, args) -> executeSplitEpisodeShots(userId, sessionId, callId, projectId, defaultEpisodeId, textModel, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_split_episode_shots", err.getMessage())))));

        // 8. 导出本集 MP4 成片
        Map<String, Object> exportParams = schema(Map.of(
                "episodeId", prop("string", "目标分集ID（留空使用当前分集）")), List.of());
        toolkit.registerAgentTool(agentTool("comic_export_video",
                "将当前分集已完成并采纳的镜头视频合成为整集 MP4 导出任务。",
                exportParams, (callId, args) -> executeExportVideo(userId, sessionId, callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_export_video", err.getMessage())))));

        // 9. 查询当前漫剧项目的视觉资产库
        Map<String, Object> listAssetsParams = schema(Map.of(
                "assetType", prop("string", "可选，按类型筛选：character（人物）/ scene（场景）/ prop（道具）"),
                "keyword", prop("string", "可选，按资产名称或描述关键词筛选")), List.of());
        toolkit.registerAgentTool(agentTool("comic_list_project_assets",
                "查询当前漫剧项目视觉资产库中的全部未归档资产（返回短序号 pa1、pa2...、版本信息、图片就绪状态和已关联镜头）。",
                listAssetsParams, (callId, args) -> executeListProjectAssets(callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_list_project_assets", err.getMessage())))));

        // 10. 管理镜头关联资产（新增 / 解除关联 / 替换）
        Map<String, Object> manageAssetsParams = schema(Map.of(
                "shotRef", prop("string", "目标镜头短序号（如 s1）"),
                "action", prop("string", "操作类型：add（新增关联）/ remove（仅解除关联，不删资产库）/ replace（用 target 替换 remove）"),
                "targetAssetRefs", arrayProp("要关联或替换成的项目资产短序号数组（如 [\"pa1\"]）", prop("string", "项目资产短序号")),
                "targetAssetNames", arrayProp("可选，要关联或替换成的项目资产精确名称数组", prop("string", "项目资产名称")),
                "removeAssetRefs", arrayProp("要解除关联或被替换掉的项目资产短序号数组（如 [\"pa2\"]）", prop("string", "项目资产短序号")),
                "removeAssetNames", arrayProp("可选，要解除关联或被替换掉的项目资产精确名称数组", prop("string", "项目资产名称")),
                "versionName", prop("string", "可选，指定关联的资产版本名称（留空默认选取首个未归档版本）")),
                List.of("shotRef", "action"));
        toolkit.registerAgentTool(agentTool("comic_manage_shot_assets",
                "对指定镜头的关联资产执行新增、解除关联或替换操作（不删除项目资产库中的资产，立即生效）。",
                manageAssetsParams, (callId, args) -> executeManageShotAssets(userId, sessionId, callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_manage_shot_assets", err.getMessage())))));

        // 11. 影响预检并物理删除视觉资产
        Map<String, Object> deleteAssetsParams = schema(Map.of(
                "assetRefs", arrayProp("待删除的项目资产短序号数组（如 [\"pa1\"]，出自 comic_list_project_assets）", prop("string", "项目资产短序号")),
                "assetNames", arrayProp("可选，待删除的项目资产精确名称数组", prop("string", "项目资产名称")),
                "confirm", Map.of("type", "boolean", "description", "是否已向用户展示影响并获明确确认；首次调用必须传 false 做预检，用户确认后再传 true 执行删除")),
                List.of("confirm"));
        toolkit.registerAgentTool(agentTool("comic_delete_assets",
                "删除当前漫剧项目视觉资产库中的资产。confirm=false 时仅返回影响预检结果（受影响镜头、版本、生成图、运行中任务数）；confirm=true 时执行物理删除并清理关联（存在运行中生图任务时拦截）。",
                deleteAssetsParams, (callId, args) -> executeDeleteAssets(userId, sessionId, callId, projectId, defaultEpisodeId, args)
                        .onErrorResume(err -> Mono.just(errResult(callId, "comic_delete_assets", err.getMessage())))));

        return toolkit;
    }

    private Mono<ToolResultBlock> executeUpdateShots(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        Object rawEdits = args == null ? null : args.get("edits");
        if (!(rawEdits instanceof List<?> editList) || editList.isEmpty()) {
            return Mono.just(errResult(callId, "comic_update_shot", "edits 不能为空"));
        }
        return comicDramaService.getWorkspace(projectId)
                .flatMap(ws -> {
                    ShotRefMapping mapping = buildShotMapping(ws, defaultEpisodeId);
                    Map<String, ComicDramaDtos.PromptVersion> adoptedPrompts = latestAdoptedPrompts(ws);
                    List<Map<String, Object>> applied = new ArrayList<>();
                    return reactor.core.publisher.Flux.fromIterable(editList)
                            .filter(item -> item instanceof Map<?, ?>)
                            .concatMap(item -> {
                                @SuppressWarnings("unchecked")
                                Map<String, Object> row = (Map<String, Object>) item;
                                String shotRef = str(row.get("shotRef"));
                                ComicDramaDtos.Shot target = mapping.refToShot().get(shotRef);
                                if (target == null) {
                                    return Mono.empty();
                                }
                                List<String> updatedFields = new ArrayList<>();
                                mergeShot(target, row, updatedFields);
                                String finalPrompt = str(row.get("finalPrompt"));
                                boolean promptChanged = StringUtils.hasText(finalPrompt);
                                if (updatedFields.isEmpty() && !promptChanged) {
                                    return Mono.empty();
                                }
                                Mono<Void> saveShotMono = updatedFields.isEmpty() ? Mono.empty()
                                        : comicDramaService.getWorkspace(projectId).flatMap(latest -> {
                                            ComicDramaDtos.Shot fresh = latest.shots().stream()
                                                    .filter(s -> target.id().equals(s.id())).findFirst().orElse(target);
                                            ComicDramaDtos.Shot merged = mergeShot(fresh, row, new ArrayList<>());
                                            return comicDramaService.saveShot(new ComicDramaDtos.SaveShotRequest(
                                                    projectId, latest.revision(), merged)).then();
                                        });
                                Mono<Void> savePromptMono = !promptChanged ? Mono.empty()
                                        : comicDramaService.getWorkspace(projectId).flatMap(latest -> {
                                            ComicDramaDtos.PromptVersion source = adoptedPrompts.get(target.id());
                                            return comicDramaService.savePrompt(new ComicDramaDtos.SavePromptRequest(
                                                    projectId, latest.revision(), target.id(), finalPrompt,
                                                    null, source == null ? null : source.id())).then();
                                        });
                                if (promptChanged) {
                                    updatedFields.add("最终视频提示词");
                                }
                                return saveShotMono.then(savePromptMono).thenReturn(Map.<String, Object>of(
                                        "shotRef", shotRef,
                                        "shotNumber", target.shotNumber(),
                                        "updatedFields", updatedFields));
                            })
                            .collectList()
                            .map(list -> {
                                applied.addAll(list);
                                Map<String, Object> out = new LinkedHashMap<>();
                                out.put("ok", true);
                                out.put("workspaceChanged", !applied.isEmpty());
                                out.put("appliedCount", applied.size());
                                out.put("appliedEdits", applied);
                                if (!applied.isEmpty()) {
                                    eventEmitter.emit(userId, AgentEvent.toolResult(
                                            sessionId, callId, true, "已更新 " + applied.size() + " 个镜头", out));
                                }
                                return okResult(callId, "comic_update_shot", out);
                            });
                });
    }

    private Mono<ToolResultBlock> executeListProjectAssets(
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        String filterType = str(args == null ? null : args.get("assetType")).toLowerCase(java.util.Locale.ROOT);
        String keyword = str(args == null ? null : args.get("keyword")).toLowerCase(java.util.Locale.ROOT);
        return comicDramaService.getWorkspace(projectId).flatMap(ws -> {
            ShotRefMapping shotMapping = buildShotMapping(ws, defaultEpisodeId);
            ProjectAssetMapping assetMapping = buildProjectAssetMapping(ws);
            Set<String> readyVersionIds = new HashSet<>();
            Set<String> runningVersionIds = new HashSet<>();
            for (ComicDramaDtos.MediaResult media : ws.media() == null ? List.<ComicDramaDtos.MediaResult>of() : ws.media()) {
                if (!"assetVersion".equals(media.targetType())) continue;
                if ("image".equals(media.mediaType())
                        && ("completed".equals(media.status()) || "needsUpdate".equals(media.status()))
                        && hasGeneratedImage(media.resultData())) {
                    readyVersionIds.add(media.targetId());
                } else if ("queued".equals(media.status()) || "processing".equals(media.status())) {
                    runningVersionIds.add(media.targetId());
                }
            }
            List<ComicDramaDtos.Asset> filtered = assetMapping.orderedAssets().stream()
                    .filter(asset -> !StringUtils.hasText(filterType) || filterType.equals(asset.assetType().toLowerCase(java.util.Locale.ROOT)))
                    .filter(asset -> !StringUtils.hasText(keyword)
                            || (asset.name() != null && asset.name().toLowerCase(java.util.Locale.ROOT).contains(keyword))
                            || (asset.description() != null && asset.description().toLowerCase(java.util.Locale.ROOT).contains(keyword)))
                    .toList();
            return reactor.core.publisher.Flux.fromIterable(filtered)
                    .concatMap(asset -> repository.listAssetVersions(projectId, asset.id()).collectList()
                            .map(versions -> {
                                List<ComicDramaDtos.AssetVersion> activeVersions = versions.stream()
                                        .filter(v -> !"archived".equals(v.status())).toList();
                                Set<String> activeVersionIds = new HashSet<>();
                                List<Map<String, Object>> versionItems = new ArrayList<>();
                                for (ComicDramaDtos.AssetVersion v : activeVersions) {
                                    activeVersionIds.add(v.id());
                                    boolean hasRefImg = v.referenceMedia() != null
                                            && v.referenceMedia().stream().anyMatch(this::hasImageLocation);
                                    String imgStatus = (readyVersionIds.contains(v.id()) || hasRefImg) ? "ready"
                                            : runningVersionIds.contains(v.id()) ? "generating" : "missing";
                                    versionItems.add(Map.of(
                                            "versionName", v.versionName(),
                                            "imageStatus", imgStatus,
                                            "status", v.status()));
                                }
                                List<String> linkedShots = shotMapping.refToShot().entrySet().stream()
                                        .filter(e -> e.getValue().assetVersionIds() != null
                                                && e.getValue().assetVersionIds().stream().anyMatch(activeVersionIds::contains))
                                        .map(Map.Entry::getKey).toList();
                                String desc = asset.description() == null ? "" : asset.description().trim();
                                if (desc.length() > 120) desc = desc.substring(0, 120) + "…";
                                Map<String, Object> item = new LinkedHashMap<>();
                                item.put("projectAssetRef", assetMapping.idToRef().get(asset.id()));
                                item.put("assetType", asset.assetType());
                                item.put("name", asset.name());
                                item.put("description", desc);
                                item.put("hasScriptSource", StringUtils.hasText(asset.sourceEntityId()));
                                item.put("versionCount", activeVersions.size());
                                item.put("versions", versionItems);
                                item.put("linkedShotRefs", linkedShots);
                                return item;
                            }))
                    .collectList()
                    .map(items -> okResult(callId, "comic_list_project_assets", Map.of(
                            "total", items.size(),
                            "assets", items)));
        });
    }

    private Mono<ToolResultBlock> executeManageShotAssets(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        String shotRef = str(args == null ? null : args.get("shotRef"));
        String action = str(args == null ? null : args.get("action")).toLowerCase(java.util.Locale.ROOT);
        if (!StringUtils.hasText(shotRef)) {
            return Mono.just(errResult(callId, "comic_manage_shot_assets", "shotRef 不能为空"));
        }
        if (!Set.of("add", "remove", "replace").contains(action)) {
            return Mono.just(errResult(callId, "comic_manage_shot_assets", "action 必须是 add、remove 或 replace"));
        }
        List<String> targetRefs = toStringList(args.get("targetAssetRefs"));
        List<String> targetNames = toStringList(args.get("targetAssetNames"));
        List<String> removeRefs = toStringList(args.get("removeAssetRefs"));
        List<String> removeNames = toStringList(args.get("removeAssetNames"));
        String preferredVersionName = str(args.get("versionName"));

        return comicDramaService.getWorkspace(projectId).flatMap(ws -> {
            ShotRefMapping shotMapping = buildShotMapping(ws, defaultEpisodeId);
            ComicDramaDtos.Shot targetShot = shotMapping.refToShot().get(shotRef);
            if (targetShot == null) {
                return Mono.just(errResult(callId, "comic_manage_shot_assets", "未找到镜头：" + shotRef));
            }
            ProjectAssetMapping assetMapping = buildProjectAssetMapping(ws);
            List<ComicDramaDtos.Asset> toAdd = ("add".equals(action) || "replace".equals(action))
                    ? resolveProjectAssets(assetMapping, targetRefs, targetNames) : List.of();
            List<ComicDramaDtos.Asset> toRemove = ("remove".equals(action) || "replace".equals(action))
                    ? resolveProjectAssets(assetMapping, removeRefs, removeNames) : List.of();
            if (("add".equals(action) || "replace".equals(action)) && toAdd.isEmpty()) {
                return Mono.just(errResult(callId, "comic_manage_shot_assets", "未匹配到要关联的目标资产，请先调用 comic_list_project_assets 确认短序号或名称"));
            }
            if (("remove".equals(action) || "replace".equals(action)) && toRemove.isEmpty()) {
                return Mono.just(errResult(callId, "comic_manage_shot_assets", "未匹配到要解除关联的资产，请先调用 comic_list_project_assets 确认短序号或名称"));
            }

            Mono<Set<String>> removeVersionIdsMono = reactor.core.publisher.Flux.fromIterable(toRemove)
                    .concatMap(asset -> repository.listAssetVersions(projectId, asset.id())
                            .map(ComicDramaDtos.AssetVersion::id))
                    .collect(java.util.stream.Collectors.toSet());

            Mono<List<String>> addVersionIdsMono = reactor.core.publisher.Flux.fromIterable(toAdd)
                    .concatMap(asset -> repository.listAssetVersions(projectId, asset.id()).collectList()
                            .flatMap(versions -> {
                                List<ComicDramaDtos.AssetVersion> active = versions.stream()
                                        .filter(v -> !"archived".equals(v.status())).toList();
                                ComicDramaDtos.AssetVersion chosen = null;
                                if (StringUtils.hasText(preferredVersionName)) {
                                    chosen = active.stream()
                                            .filter(v -> preferredVersionName.equals(v.versionName()))
                                            .findFirst().orElse(null);
                                }
                                if (chosen == null && !active.isEmpty()) {
                                    chosen = active.get(0);
                                }
                                if (chosen != null) {
                                    return Mono.just(chosen.id());
                                }
                                String newVerId = "ver_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().substring(0, 6);
                                ComicDramaDtos.AssetVersion created = new ComicDramaDtos.AssetVersion(
                                        newVerId, asset.id(), "默认外观", "default",
                                        asset.description() == null ? "" : asset.description(),
                                        List.of(), new JSONObject(), "active", 0L, null, null);
                                return comicDramaService.getWorkspace(projectId)
                                        .flatMap(latest -> comicDramaService.saveAssetVersion(
                                                new ComicDramaDtos.SaveAssetVersionRequest(projectId, latest.revision(), created)))
                                        .map(ComicDramaDtos.AssetVersion::id);
                            }))
                    .collectList();

            return Mono.zip(removeVersionIdsMono, addVersionIdsMono)
                    .flatMap(tuple -> {
                        Set<String> removeIds = tuple.getT1();
                        List<String> addIds = tuple.getT2();
                        return comicDramaService.getWorkspace(projectId).flatMap(latest -> {
                            ComicDramaDtos.Shot fresh = latest.shots().stream()
                                    .filter(s -> targetShot.id().equals(s.id())).findFirst().orElse(targetShot);
                            List<String> nextIds = new ArrayList<>();
                            if (fresh.assetVersionIds() != null) {
                                for (String id : fresh.assetVersionIds()) {
                                    if (!removeIds.contains(id) && !nextIds.contains(id)) {
                                        nextIds.add(id);
                                    }
                                }
                            }
                            for (String id : addIds) {
                                if (!nextIds.contains(id)) {
                                    nextIds.add(id);
                                }
                            }
                            ComicDramaDtos.Shot updated = new ComicDramaDtos.Shot(
                                    fresh.id(), fresh.sourceEpisodeId(), fresh.sourceSceneId(), fresh.sourceScriptExcerpt(),
                                    fresh.shotNumber(), fresh.sortOrder(), fresh.durationSeconds(), fresh.shotSize(),
                                    fresh.composition(), fresh.visualDescription(), fresh.actionDescription(),
                                    fresh.cameraMovement(), fresh.lightingAtmosphere(), fresh.dialogueVoiceover(),
                                    fresh.soundDescription(), fresh.styleOverride(), fresh.includeSubtitles(),
                                    fresh.productionStatus(), nextIds, fresh.revision(), fresh.createdAt(), fresh.updatedAt());
                            return comicDramaService.saveShot(new ComicDramaDtos.SaveShotRequest(projectId, latest.revision(), updated))
                                    .map(saved -> {
                                        Map<String, Object> out = new LinkedHashMap<>();
                                        out.put("ok", true);
                                        out.put("workspaceChanged", true);
                                        out.put("shotRef", shotRef);
                                        out.put("shotNumber", saved.shotNumber());
                                        out.put("action", action);
                                        out.put("addedAssets", toAdd.stream().map(ComicDramaDtos.Asset::name).toList());
                                        out.put("removedAssets", toRemove.stream().map(ComicDramaDtos.Asset::name).toList());
                                        out.put("linkedVersionCount", nextIds.size());
                                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                                sessionId, callId, true, "已更新镜头 #" + saved.shotNumber() + " 的关联资产", out));
                                        return okResult(callId, "comic_manage_shot_assets", out);
                                    });
                        });
                    });
        });
    }

    private Mono<ToolResultBlock> executeDeleteAssets(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        List<String> assetRefs = toStringList(args == null ? null : args.get("assetRefs"));
        List<String> assetNames = toStringList(args == null ? null : args.get("assetNames"));
        boolean confirm = args != null && Boolean.TRUE.equals(args.get("confirm"));

        return comicDramaService.getWorkspace(projectId).flatMap(ws -> {
            ProjectAssetMapping assetMapping = buildProjectAssetMapping(ws);
            ShotRefMapping shotMapping = buildShotMapping(ws, defaultEpisodeId);
            List<ComicDramaDtos.Asset> targets = resolveProjectAssets(assetMapping, assetRefs, assetNames);
            if (targets.isEmpty()) {
                return Mono.just(errResult(callId, "comic_delete_assets", "未匹配到待删除的项目资产，请先调用 comic_list_project_assets 确认短序号或名称"));
            }
            List<String> targetIds = targets.stream().map(ComicDramaDtos.Asset::id).toList();
            List<String> targetNames = targets.stream().map(ComicDramaDtos.Asset::name).toList();

            return comicDramaService.getAssetDeleteImpact(projectId, targetIds).flatMap(impact -> {
                List<String> affectedShotRefs = impact.affectedShots().stream()
                        .map(s -> shotMapping.idToRef().getOrDefault(s.shotId(), "#" + s.shotNumber()))
                        .toList();
                if (!confirm) {
                    Map<String, Object> preview = new LinkedHashMap<>();
                    preview.put("ok", true);
                    preview.put("needsConfirmation", true);
                    preview.put("assetRefs", targets.stream().map(a -> assetMapping.idToRef().get(a.id())).toList());
                    preview.put("assetNames", targetNames);
                    preview.put("versionCount", impact.versionCount());
                    preview.put("affectedMediaCount", impact.affectedMediaCount());
                    preview.put("affectedShotCount", impact.affectedShots().size());
                    preview.put("affectedShotRefs", affectedShotRefs);
                    preview.put("affectedPromptCount", impact.affectedPromptCount());
                    preview.put("runningTaskCount", impact.runningTaskCount());
                    preview.put("hasScriptSource", impact.hasScriptSource());
                    preview.put("message", impact.runningTaskCount() > 0
                            ? "所选资产有排队中或生成中的生图任务，暂不可删除，请先停止或等待完成后再试。"
                            : "请先通过 ask_user_questions 向用户展示上述影响并确认，确认后再调用 comic_delete_assets(confirm=true)。");
                    return Mono.just(okResult(callId, "comic_delete_assets", preview));
                }
                if (impact.runningTaskCount() > 0) {
                    return Mono.just(errResult(callId, "comic_delete_assets",
                            "所选资产存在 " + impact.runningTaskCount() + " 个排队中或生成中的生图任务，请先停止或等待完成后再删除"));
                }
                return comicDramaService.deleteAssets(new ComicDramaDtos.DeleteAssetsRequest(
                                projectId, ws.revision(), targetIds, true))
                        .map(result -> {
                            Map<String, Object> out = new LinkedHashMap<>();
                            out.put("ok", true);
                            out.put("workspaceChanged", true);
                            out.put("deletedCount", targetIds.size());
                            out.put("deletedAssetNames", targetNames);
                            out.put("unlinkedShotCount", impact.affectedShots().size());
                            out.put("affectedPromptCount", impact.affectedPromptCount());
                            eventEmitter.emit(userId, AgentEvent.toolResult(
                                    sessionId, callId, true, "已删除 " + targetIds.size() + " 项视觉资产", out));
                            return okResult(callId, "comic_delete_assets", out);
                        });
            });
        });
    }

    private ProjectAssetMapping buildProjectAssetMapping(ComicDramaDtos.Workspace workspace) {
        List<ComicDramaDtos.Asset> ordered = (workspace.assets() == null ? List.<ComicDramaDtos.Asset>of() : workspace.assets()).stream()
                .filter(asset -> !"archived".equals(asset.usageStatus()))
                .sorted(Comparator.comparing(ComicDramaDtos.Asset::assetType)
                        .thenComparing(a -> a.name() == null ? "" : a.name())
                        .thenComparing(ComicDramaDtos.Asset::id))
                .toList();
        Map<String, ComicDramaDtos.Asset> refToAsset = new LinkedHashMap<>();
        Map<String, String> idToRef = new LinkedHashMap<>();
        for (int i = 0; i < ordered.size(); i++) {
            String ref = "pa" + (i + 1);
            ComicDramaDtos.Asset asset = ordered.get(i);
            refToAsset.put(ref, asset);
            idToRef.put(asset.id(), ref);
        }
        return new ProjectAssetMapping(ordered, refToAsset, idToRef);
    }

    private List<ComicDramaDtos.Asset> resolveProjectAssets(
            ProjectAssetMapping mapping,
            List<String> assetRefs,
            List<String> assetNames) {
        Map<String, ComicDramaDtos.Asset> matched = new LinkedHashMap<>();
        for (String ref : assetRefs) {
            ComicDramaDtos.Asset asset = mapping.refToAsset().get(ref);
            if (asset != null) matched.put(asset.id(), asset);
        }
        Set<String> lowerNames = new HashSet<>();
        for (String name : assetNames) {
            if (StringUtils.hasText(name)) lowerNames.add(name.trim().toLowerCase(java.util.Locale.ROOT));
        }
        if (!lowerNames.isEmpty()) {
            for (ComicDramaDtos.Asset asset : mapping.orderedAssets()) {
                if (asset.name() != null && lowerNames.contains(asset.name().trim().toLowerCase(java.util.Locale.ROOT))) {
                    matched.put(asset.id(), asset);
                }
            }
        }
        return new ArrayList<>(matched.values());
    }

    private Mono<ToolResultBlock> executeComposePrompts(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            String defaultTextModel,
            Map<String, Object> args) {
        String effectiveModel = StringUtils.hasText(str(args.get("model"))) ? str(args.get("model")) : defaultTextModel;
        if (!StringUtils.hasText(effectiveModel)) {
            return Mono.just(errResult(callId, "comic_compose_prompts", "未配置可用的文本模型"));
        }
        List<String> requestedRefs = toStringList(args.get("shotRefs"));
        return comicDramaService.getWorkspace(projectId).flatMap(ws -> {
            ShotRefMapping mapping = buildShotMapping(ws, defaultEpisodeId);
            Map<String, ComicDramaDtos.PromptVersion> adoptedPrompts = latestAdoptedPrompts(ws);
            List<String> shotIds = requestedRefs.isEmpty()
                    ? mapping.refToShot().values().stream()
                            .filter(s -> !adoptedPrompts.containsKey(s.id()) || !StringUtils.hasText(adoptedPrompts.get(s.id()).prompt()))
                            .map(ComicDramaDtos.Shot::id).toList()
                    : requestedRefs.stream().map(mapping.refToShot()::get).filter(java.util.Objects::nonNull)
                            .map(ComicDramaDtos.Shot::id).distinct().toList();
            if (shotIds.isEmpty()) {
                return Mono.just(okResult(callId, "comic_compose_prompts", Map.of(
                        "ok", true, "message", "当前分集镜头均已有最终提示词，无需重复合成。", "chargedCredits", "0")));
            }
            return comicDramaService.composePrompts(new ComicDramaDtos.ComposePromptsRequest(
                    projectId, ws.revision(), shotIds, effectiveModel, null, true))
                    .map(res -> {
                        String charged = CreditAmounts.text(res.chargedCredits() == null ? BigDecimal.ZERO : res.chargedCredits());
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", res.succeededShotIds() != null && !res.succeededShotIds().isEmpty());
                        out.put("workspaceChanged", true);
                        out.put("succeededCount", res.succeededShotIds() == null ? 0 : res.succeededShotIds().size());
                        out.put("failedCount", res.failedShotIds() == null ? 0 : res.failedShotIds().size());
                        out.put("chargedCredits", charged);
                        if (StringUtils.hasText(res.failureMessage())) out.put("failureMessage", res.failureMessage());
                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                sessionId, callId, Boolean.TRUE.equals(out.get("ok")),
                                "已合成 " + out.get("succeededCount") + " 个镜头提示词", out));
                        return okResult(callId, "comic_compose_prompts", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeGenerateAssetImages(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            ConfiguredModelCatalog catalog,
            Map<String, Object> args) {
        List<String> requestedRefs = toStringList(args.get("shotRefs"));
        Set<String> requestedAssetRefs = new HashSet<>(toStringList(args.get("assetRefs")));
        Set<String> requestedTypes = toStringList(args.get("assetTypes")).stream()
                .map(s -> s.toLowerCase(java.util.Locale.ROOT)).collect(java.util.stream.Collectors.toSet());
        Set<String> requestedNames = toStringList(args.get("assetNames")).stream()
                .map(s -> s.toLowerCase(java.util.Locale.ROOT)).collect(java.util.stream.Collectors.toSet());
        boolean hasAssetFilter = !requestedAssetRefs.isEmpty() || !requestedTypes.isEmpty() || !requestedNames.isEmpty();
        return comicDramaService.getWorkspace(projectId)
                .flatMap(ws -> buildShotMappingWithReadiness(ws, projectId, defaultEpisodeId)
                        .flatMap(snap -> {
                            List<String> targetShotIds = requestedRefs.isEmpty()
                                    ? new ArrayList<>(snap.mapping().idToRef().keySet())
                                    : requestedRefs.stream().map(snap.mapping().refToShot()::get)
                                            .filter(java.util.Objects::nonNull).map(ComicDramaDtos.Shot::id).distinct().toList();
                            List<String> missingVersionIds = targetShotIds.stream()
                                    .flatMap(shotId -> snap.readiness().missingVersionIdsByShot().getOrDefault(shotId, List.of()).stream())
                                    .distinct()
                                    .filter(versionId -> matchesAssetFilter(
                                            snap.readiness().byVersionId().get(versionId),
                                            requestedAssetRefs, requestedTypes, requestedNames))
                                    .toList();
                            if (missingVersionIds.isEmpty()) {
                                String emptyMsg = hasAssetFilter
                                        ? "按指定筛选条件未找到待生成图片的缺失资产（可能已就绪、正在生成中，或名称/类型/短序号未匹配）。"
                                        : "目标镜头关联的资产图均已就绪或正在生成中，无需重复生成。";
                                return Mono.just(okResult(callId, "comic_generate_asset_images", Map.of(
                                        "ok", true,
                                        "message", emptyMsg,
                                        "taskCount", 0,
                                        "chargedCredits", "0")));
                            }
                            List<String> submittedAssetNames = missingVersionIds.stream()
                                    .map(snap.readiness().byVersionId()::get)
                                    .filter(java.util.Objects::nonNull)
                                    .map(AssetVersionInfo::name)
                                    .toList();
                            String modelId = resolveMediaModelId(str(args.get("model")), "image", catalog);
                            if (!StringUtils.hasText(modelId)) {
                                return Mono.just(errResult(callId, "comic_generate_asset_images", "未找到已启用的图片生成模型，请先配置图片模型"));
                            }
                            JSONObject settings = new JSONObject();
                            settings.put("mediaType", "image");
                            settings.put("size", StringUtils.hasText(str(args.get("size"))) ? str(args.get("size")) : ws.settings().aspectRatio());
                            settings.put("quality", StringUtils.hasText(str(args.get("quality"))) ? str(args.get("quality")) : "medium");
                            settings.put("resolution", "1K");
                            if (StringUtils.hasText(ws.settings().visualStyle())) {
                                settings.put("visualStyle", ws.settings().visualStyle());
                            }
                            return comicDramaService.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                                    projectId, ws.revision(), "assetVersion", missingVersionIds, modelId, settings, true))
                                    .map(res -> {
                                        String charged = CreditAmounts.text(res.chargedCredits() == null ? BigDecimal.ZERO : res.chargedCredits());
                                        Map<String, Object> out = new LinkedHashMap<>();
                                        out.put("ok", true);
                                        out.put("workspaceChanged", true);
                                        out.put("taskCount", res.taskCount());
                                        out.put("generatedAssets", submittedAssetNames);
                                        out.put("model", modelId);
                                        out.put("chargedCredits", charged);
                                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                                sessionId, callId, true, "已提交 " + res.taskCount() + " 个资产图任务", out));
                                        return okResult(callId, "comic_generate_asset_images", out);
                                    });
                        }));
    }

    private Mono<ToolResultBlock> executeGenerateShotVideos(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            ConfiguredModelCatalog catalog,
            Map<String, Object> args) {
        List<String> requestedRefs = toStringList(args.get("shotRefs"));
        return comicDramaService.getWorkspace(projectId).flatMap(ws -> {
            ShotRefMapping mapping = buildShotMapping(ws, defaultEpisodeId);
            Map<String, String> videos = latestVideoStatusByShot(ws);
            List<String> shotIds = requestedRefs.isEmpty()
                    ? mapping.refToShot().values().stream()
                            .filter(s -> !"completed".equals(videos.get(s.id())) && !"processing".equals(videos.get(s.id())) && !"queued".equals(videos.get(s.id())))
                            .map(ComicDramaDtos.Shot::id).toList()
                    : requestedRefs.stream().map(mapping.refToShot()::get).filter(java.util.Objects::nonNull)
                            .map(ComicDramaDtos.Shot::id).distinct().toList();
            if (shotIds.isEmpty()) {
                return Mono.just(okResult(callId, "comic_generate_shot_videos", Map.of(
                        "ok", true, "message", "没有待生成视频的目标镜头。", "taskCount", 0, "chargedCredits", "0")));
            }
            String modelId = resolveMediaModelId(str(args.get("model")), "video", catalog);
            if (!StringUtils.hasText(modelId)) {
                return Mono.just(errResult(callId, "comic_generate_shot_videos", "未找到已启用的视频生成模型，请先配置视频模型"));
            }
            JSONObject settings = new JSONObject();
            settings.put("mediaType", "video");
            settings.put("size", StringUtils.hasText(str(args.get("size"))) ? str(args.get("size")) : ws.settings().aspectRatio());
            settings.put("resolution", StringUtils.hasText(str(args.get("resolution"))) ? str(args.get("resolution")) : "720p");
            settings.put("usePlannedShotDuration", true);
            settings.put("watermark", false);
            return comicDramaService.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                    projectId, ws.revision(), "shot", shotIds, modelId, settings, true))
                    .map(res -> {
                        String charged = CreditAmounts.text(res.chargedCredits() == null ? BigDecimal.ZERO : res.chargedCredits());
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("workspaceChanged", true);
                        out.put("taskCount", res.taskCount());
                        out.put("model", modelId);
                        out.put("chargedCredits", charged);
                        eventEmitter.emit(userId, AgentEvent.toolResult(
                                sessionId, callId, true, "已提交 " + res.taskCount() + " 个分镜视频任务", out));
                        return okResult(callId, "comic_generate_shot_videos", out);
                    });
        });
    }

    private Mono<ToolResultBlock> executeSplitEpisodeShots(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            String defaultTextModel,
            Map<String, Object> args) {
        String episodeId = StringUtils.hasText(str(args.get("episodeId"))) ? str(args.get("episodeId")) : defaultEpisodeId;
        if ("all".equals(episodeId)) episodeId = null;
        if (!StringUtils.hasText(defaultTextModel)) {
            return Mono.just(errResult(callId, "comic_split_episode_shots", "未配置文本模型"));
        }
        String shotDuration = str(args.get("shotDuration"));
        if (!Set.of("short", "medium", "long", "extraLong").contains(shotDuration)) {
            shotDuration = "medium";
        }
        String rhythm = StringUtils.hasText(str(args.get("rhythm"))) ? str(args.get("rhythm")) : "紧凑叙事节奏";
        String focus = str(args.get("focus"));
        String effectiveEpId = episodeId;
        return comicDramaService.generateShotDraft(new ComicDramaDtos.GenerateShotDraftRequest(
                projectId, effectiveEpId, null, null, rhythm, focus, shotDuration, defaultTextModel, true))
                .flatMap(draft -> comicDramaService.confirmShotDraft(new ComicDramaDtos.ConfirmShotDraftRequest(
                        projectId, draft.baseProjectRevision(), draft.id()))
                        .map(mut -> {
                            String charged = CreditAmounts.text(draft.chargedCredits() == null ? BigDecimal.ZERO : draft.chargedCredits());
                            Map<String, Object> out = new LinkedHashMap<>();
                            out.put("ok", true);
                            out.put("workspaceChanged", true);
                            out.put("draftId", draft.id());
                            out.put("revision", mut.revision());
                            out.put("chargedCredits", charged);
                            eventEmitter.emit(userId, AgentEvent.toolResult(
                                    sessionId, callId, true, "已完成本集镜头拆分并生效", out));
                            return okResult(callId, "comic_split_episode_shots", out);
                        }));
    }

    private Mono<ToolResultBlock> executeExportVideo(
            Long userId,
            String sessionId,
            String callId,
            String projectId,
            String defaultEpisodeId,
            Map<String, Object> args) {
        if (videoCompositionTaskService == null) {
            return Mono.just(errResult(callId, "comic_export_video", "成片导出服务暂不可用"));
        }
        String episodeId = StringUtils.hasText(str(args.get("episodeId"))) ? str(args.get("episodeId")) : defaultEpisodeId;
        if ("all".equals(episodeId)) episodeId = null;
        return videoCompositionTaskService.exportStoryboardVideo(
                new VideoCompositionDtos.ExportStoryboardVideoRequest(projectId, episodeId))
                .map(task -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("workspaceChanged", true);
                    out.put("taskId", task.id());
                    out.put("status", task.status());
                    eventEmitter.emit(userId, AgentEvent.toolResult(
                            sessionId, callId, true, "已生成本集导出快照，请在多轨精剪页完成浏览器端 MP4 合成", out));
                    return okResult(callId, "comic_export_video", out);
                });
    }

    // ===== 上下文与映射辅助方法 =====

    private Mono<WorkspaceSnapshot> buildShotMappingWithReadiness(
            ComicDramaDtos.Workspace workspace,
            String projectId,
            String episodeId) {
        ShotRefMapping mapping = buildShotMapping(workspace, episodeId);
        List<String> versionIds = mapping.refToShot().values().stream()
                .flatMap(shot -> shot.assetVersionIds() == null ? Stream.empty() : shot.assetVersionIds().stream())
                .distinct().toList();
        Mono<List<ComicDramaDtos.AssetVersion>> versionsMono = versionIds.isEmpty()
                ? Mono.just(List.of())
                : repository.listAssetVersionsByIds(projectId, versionIds).collectList().onErrorReturn(List.of());
        return versionsMono.map(versions -> new WorkspaceSnapshot(mapping, buildAssetReadiness(workspace, mapping, versions)));
    }

    private List<Msg> buildFreshMessages(
            AgentSession session,
            ComicDramaDtos.Workspace workspace,
            ComicDramaDtos.AgentChatRequest request,
            WorkspaceSnapshot snapshot,
            ConfiguredModelCatalog catalog) {
        List<Msg> msgs = AgenticLoopRunner.buildHistoryMessages(session, request.message(), MAX_HISTORY_TURNS);
        JSONObject ctx = buildWorkspaceSummaryPayload(workspace, request.episodeId(), snapshot);
        if (StringUtils.hasText(request.selectedShotId()) && snapshot.mapping().idToRef().containsKey(request.selectedShotId())) {
            ctx.put("selectedShotRef", snapshot.mapping().idToRef().get(request.selectedShotId()));
        }
        if (request.mentionedShotIds() != null && !request.mentionedShotIds().isEmpty()) {
            ctx.put("mentionedShotRefs", request.mentionedShotIds().stream()
                    .map(snapshot.mapping().idToRef()::get).filter(StringUtils::hasText).toList());
        }
        StringBuilder userContent = new StringBuilder(request.message().trim());
        userContent.append("\n\n【当前漫剧分集与资产实时状态】\n").append(ctx.toJSONString());
        if (catalog != null && catalog.loaded()) {
            userContent.append("\n\n【当前项目已配置的可选生成模型（仅限下列启用模型，严禁编造外部模型）】\n")
                    .append(JSON.toJSONString(AgenticLoopRunner.buildPromptModelDirectory(catalog.models())));
        }
        msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(userContent.toString()).build())).build());
        return msgs;
    }

    private JSONObject buildWorkspaceSummaryPayload(
            ComicDramaDtos.Workspace workspace,
            String episodeId,
            WorkspaceSnapshot snapshot) {
        JSONObject root = new JSONObject();
        root.put("projectTitle", workspace.scriptProject().overview().title());
        root.put("visualStyle", workspace.settings().visualStyle());
        root.put("aspectRatio", workspace.settings().aspectRatio());
        root.put("episodeId", StringUtils.hasText(episodeId) ? episodeId : "all");
        workspace.scriptProject().episodes().stream()
                .filter(ep -> ep.id().equals(episodeId))
                .findFirst()
                .ifPresent(ep -> root.put("episodeTitle", "第" + ep.episodeNumber() + "集：" + ep.title()));

        JSONObject assetSummary = new JSONObject();
        AssetReadinessSnapshot readiness = snapshot.readiness();
        assetSummary.put("episodeLinkedAssetVersions", readiness.episodeLinkedCount());
        assetSummary.put("episodeReadyAssetVersions", readiness.episodeReadyCount());
        assetSummary.put("episodeGeneratingAssetVersions", readiness.episodeGeneratingCount());
        assetSummary.put("episodeMissingAssetVersions", readiness.episodeMissingCount());
        root.put("assetSummary", assetSummary);

        Map<String, ComicDramaDtos.PromptVersion> prompts = latestAdoptedPrompts(workspace);
        Map<String, String> videos = latestVideoStatusByShot(workspace);
        JSONArray shotsArr = new JSONArray();
        snapshot.mapping().refToShot().forEach((ref, shot) ->
                shotsArr.add(buildShotJson(ref, shot, prompts.get(shot.id()), videos.getOrDefault(shot.id(), "empty"), readiness, false)));
        root.put("shots", shotsArr);
        return root;
    }

    private JSONObject buildShotJson(
            String ref,
            ComicDramaDtos.Shot shot,
            ComicDramaDtos.PromptVersion prompt,
            String videoStatus,
            AssetReadinessSnapshot readiness,
            boolean includeDetails) {
        JSONObject item = new JSONObject();
        item.put("shotRef", ref);
        item.put("shotNumber", shot.shotNumber());
        item.put("shotSize", shot.shotSize());
        item.put("cameraMovement", shot.cameraMovement());
        item.put("durationSeconds", shot.durationSeconds());
        item.put("visualDescription", shot.visualDescription());
        item.put("dialogueVoiceover", shot.dialogueVoiceover());
        if (includeDetails) {
            item.put("actionDescription", shot.actionDescription());
            item.put("lightingAtmosphere", shot.lightingAtmosphere());
            item.put("soundDescription", shot.soundDescription());
        }
        item.put("videoStatus", videoStatus);
        item.put("finalPrompt", prompt == null ? "" : prompt.prompt());

        List<String> versionIds = shot.assetVersionIds() == null ? List.of() : shot.assetVersionIds();
        JSONArray assetsArr = new JSONArray();
        int missing = 0;
        int generating = 0;
        for (String versionId : versionIds) {
            AssetVersionInfo info = readiness.byVersionId().get(versionId);
            if (info == null) continue;
            if ("missing".equals(info.status())) missing++;
            else if ("generating".equals(info.status())) generating++;
            JSONObject a = new JSONObject();
            a.put("assetRef", info.assetRef());
            a.put("type", info.type());
            a.put("name", info.name());
            a.put("status", info.status());
            assetsArr.add(a);
        }
        String assetImageStatus = versionIds.isEmpty() ? "none"
                : missing == 0 && generating == 0 ? "allReady"
                : missing == 0 ? "generating" : "missing";
        item.put("assetImageStatus", assetImageStatus);
        item.put("missingAssetImageCount", missing);
        item.put("generatingAssetImageCount", generating);
        item.put("assets", assetsArr);
        return item;
    }

    private ComicDramaDtos.Shot mergeShot(ComicDramaDtos.Shot base, Map<String, Object> edit, List<String> updatedFields) {
        String shotSize = pick(str(edit.get("shotSize")), base.shotSize(), "景别", updatedFields);
        String cameraMovement = pick(str(edit.get("cameraMovement")), base.cameraMovement(), "运镜", updatedFields);
        BigDecimal duration = base.durationSeconds();
        if (edit.get("durationSeconds") instanceof Number n) {
            BigDecimal nextDur = BigDecimal.valueOf(n.doubleValue());
            if (nextDur.compareTo(BigDecimal.valueOf(0.5)) >= 0 && nextDur.compareTo(BigDecimal.valueOf(120)) <= 0
                    && (base.durationSeconds() == null || nextDur.compareTo(base.durationSeconds()) != 0)) {
                duration = nextDur;
                updatedFields.add("时长");
            }
        }
        String visual = pick(str(edit.get("visualDescription")), base.visualDescription(), "画面描述", updatedFields);
        String action = pick(str(edit.get("actionDescription")), base.actionDescription(), "动作描述", updatedFields);
        String lighting = pick(str(edit.get("lightingAtmosphere")), base.lightingAtmosphere(), "光影氛围", updatedFields);
        String dialogue = pick(str(edit.get("dialogueVoiceover")), base.dialogueVoiceover(), "对白旁白", updatedFields);
        String sound = pick(str(edit.get("soundDescription")), base.soundDescription(), "音效", updatedFields);
        return new ComicDramaDtos.Shot(base.id(), base.sourceEpisodeId(), base.sourceSceneId(), base.sourceScriptExcerpt(),
                base.shotNumber(), base.sortOrder(), duration, shotSize, base.composition(), visual, action,
                cameraMovement, lighting, dialogue, sound, base.styleOverride(), base.includeSubtitles(),
                base.productionStatus(), base.assetVersionIds(), base.revision(), base.createdAt(), base.updatedAt());
    }

    private String pick(String incoming, String fallback, String label, List<String> updatedFields) {
        if (StringUtils.hasText(incoming) && !incoming.equals(fallback == null ? "" : fallback.trim())) {
            updatedFields.add(label);
            return incoming;
        }
        return fallback;
    }

    private ShotRefMapping buildShotMapping(ComicDramaDtos.Workspace workspace, String episodeId) {
        List<ComicDramaDtos.Shot> scoped = workspace.shots().stream()
                .filter(shot -> !StringUtils.hasText(episodeId) || "all".equals(episodeId) || episodeId.equals(shot.sourceEpisodeId()))
                .sorted(Comparator.comparingInt(ComicDramaDtos.Shot::sortOrder))
                .toList();
        Map<String, ComicDramaDtos.Shot> refToShot = new LinkedHashMap<>();
        Map<String, String> idToRef = new LinkedHashMap<>();
        for (int index = 0; index < scoped.size(); index++) {
            String ref = "s" + (index + 1);
            ComicDramaDtos.Shot shot = scoped.get(index);
            refToShot.put(ref, shot);
            idToRef.put(shot.id(), ref);
        }
        return new ShotRefMapping(refToShot, idToRef);
    }

    private AssetReadinessSnapshot buildAssetReadiness(
            ComicDramaDtos.Workspace workspace,
            ShotRefMapping mapping,
            List<ComicDramaDtos.AssetVersion> versions) {
        Set<String> readyVersionIds = new HashSet<>();
        Set<String> generatingVersionIds = new HashSet<>();
        List<ComicDramaDtos.MediaResult> mediaList = workspace.media() == null ? List.of() : workspace.media();
        for (ComicDramaDtos.MediaResult media : mediaList) {
            if (!"assetVersion".equals(media.targetType())) continue;
            if ("image".equals(media.mediaType())
                    && ("completed".equals(media.status()) || "needsUpdate".equals(media.status()))
                    && hasGeneratedImage(media.resultData())) {
                readyVersionIds.add(media.targetId());
            } else if ("queued".equals(media.status()) || "processing".equals(media.status())) {
                generatingVersionIds.add(media.targetId());
            }
        }
        Map<String, ComicDramaDtos.AssetVersion> versionById = new LinkedHashMap<>();
        if (versions != null) {
            for (ComicDramaDtos.AssetVersion version : versions) {
                versionById.put(version.id(), version);
                if (version.referenceMedia() != null && version.referenceMedia().stream().anyMatch(this::hasImageLocation)) {
                    readyVersionIds.add(version.id());
                }
            }
        }
        generatingVersionIds.removeAll(readyVersionIds);

        Map<String, ComicDramaDtos.Asset> assetById = new LinkedHashMap<>();
        if (workspace.assets() != null) {
            for (ComicDramaDtos.Asset asset : workspace.assets()) {
                assetById.put(asset.id(), asset);
            }
        }

        Map<String, AssetVersionInfo> byVersionId = new LinkedHashMap<>();
        int[] assetRefSeq = {0};
        Map<String, List<String>> missingByShot = new LinkedHashMap<>();
        Set<String> episodeReadyIds = new HashSet<>();
        Set<String> episodeGeneratingIds = new HashSet<>();
        Set<String> episodeMissingIds = new HashSet<>();

        for (ComicDramaDtos.Shot shot : mapping.refToShot().values()) {
            List<String> shotVersionIds = shot.assetVersionIds() == null ? List.of() : shot.assetVersionIds();
            List<String> shotMissing = new ArrayList<>();
            for (String versionId : shotVersionIds) {
                String status = readyVersionIds.contains(versionId) ? "ready"
                        : generatingVersionIds.contains(versionId) ? "generating" : "missing";
                if ("ready".equals(status)) episodeReadyIds.add(versionId);
                else if ("generating".equals(status)) episodeGeneratingIds.add(versionId);
                else {
                    episodeMissingIds.add(versionId);
                    shotMissing.add(versionId);
                }
                byVersionId.computeIfAbsent(versionId, id -> {
                    String assetRef = "a" + (++assetRefSeq[0]);
                    ComicDramaDtos.AssetVersion version = versionById.get(id);
                    ComicDramaDtos.Asset asset = version == null ? null : assetById.get(version.assetId());
                    String type = asset == null || !StringUtils.hasText(asset.assetType()) ? "asset" : asset.assetType();
                    String baseName = asset == null || !StringUtils.hasText(asset.name()) ? "未命名资产" : asset.name().trim();
                    String displayName = version != null && StringUtils.hasText(version.versionName())
                            ? baseName + "-" + version.versionName().trim() : baseName;
                    return new AssetVersionInfo(id, assetRef, type, baseName, displayName, status);
                });
            }
            missingByShot.put(shot.id(), shotMissing);
        }
        return new AssetReadinessSnapshot(byVersionId, missingByShot, byVersionId.size(),
                episodeReadyIds.size(), episodeGeneratingIds.size(), episodeMissingIds.size());
    }

    private boolean hasGeneratedImage(JSONObject resultData) {
        if (resultData == null) return false;
        if (hasImageLocation(resultData.getJSONObject("item"))) return true;
        JSONArray items = resultData.getJSONArray("items");
        return items != null && !items.isEmpty() && hasImageLocation(items.getJSONObject(0));
    }

    private boolean hasImageLocation(JSONObject item) {
        return item != null && (StringUtils.hasText(item.getString("storageKey")) || StringUtils.hasText(item.getString("url")));
    }

    private Map<String, ComicDramaDtos.PromptVersion> latestAdoptedPrompts(ComicDramaDtos.Workspace workspace) {
        Map<String, ComicDramaDtos.PromptVersion> map = new LinkedHashMap<>();
        for (ComicDramaDtos.PromptVersion version : workspace.promptVersions()) {
            if (!"adopted".equals(version.status())) continue;
            ComicDramaDtos.PromptVersion current = map.get(version.shotId());
            if (current == null || version.versionNumber() > current.versionNumber()) {
                map.put(version.shotId(), version);
            }
        }
        return map;
    }

    private Map<String, String> latestVideoStatusByShot(ComicDramaDtos.Workspace workspace) {
        Map<String, String> map = new LinkedHashMap<>();
        for (ComicDramaDtos.MediaResult media : workspace.media()) {
            if ("shot".equals(media.targetType()) && "video".equals(media.mediaType())) {
                map.putIfAbsent(media.targetId(), media.status());
            }
        }
        return map;
    }

    private String resolveMediaModelId(String requested, String modelType, ConfiguredModelCatalog catalog) {
        if (catalog == null || !catalog.loaded() || catalog.models().isEmpty()) {
            return requested;
        }
        List<ConfiguredModelOption> scoped = catalog.models().stream()
                .filter(m -> modelType.equals(m.modelType())).toList();
        if (scoped.isEmpty()) return requested;
        if (StringUtils.hasText(requested)) {
            List<ConfiguredModelOption> matched = CanvasAgenticTools.matchConfiguredModels(requested, modelType, scoped);
            if (!matched.isEmpty()) return matched.getFirst().modelId();
        }
        return scoped.stream().filter(ConfiguredModelOption::isDefault).findFirst()
                .orElse(scoped.getFirst()).modelId();
    }

    private Map<String, Object> buildExtraContext(
            String projectId,
            String episodeId,
            String selectedShotId,
            List<String> mentionedShotIds,
            String model) {
        Map<String, Object> ctx = new LinkedHashMap<>();
        ctx.put("projectId", projectId);
        if (StringUtils.hasText(episodeId)) ctx.put("episodeId", episodeId);
        if (StringUtils.hasText(selectedShotId)) ctx.put("selectedShotId", selectedShotId);
        if (mentionedShotIds != null && !mentionedShotIds.isEmpty()) ctx.put("mentionedShotIds", mentionedShotIds);
        if (StringUtils.hasText(model)) ctx.put("model", model);
        return ctx;
    }

    private List<String> toStringIds(List<Long> ids) {
        return ids == null ? List.of() : ids.stream().map(String::valueOf).toList();
    }

    private List<String> toStringList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String s = str(item);
            if (StringUtils.hasText(s)) out.add(s);
        }
        return out;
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

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    private static Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    private static Map<String, Object> arrayProp(String description, Map<String, Object> itemsSchema) {
        return Map.of("type", "array", "description", description, "items", itemsSchema);
    }

    private static String str(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    private static String emptyToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private boolean matchesAssetFilter(
            AssetVersionInfo info,
            Set<String> requestedAssetRefs,
            Set<String> requestedTypes,
            Set<String> requestedNames) {
        if (requestedAssetRefs.isEmpty() && requestedTypes.isEmpty() && requestedNames.isEmpty()) {
            return true;
        }
        if (info == null) {
            return false;
        }
        if (!requestedAssetRefs.isEmpty() && !requestedAssetRefs.contains(info.assetRef())) {
            return false;
        }
        if (!requestedTypes.isEmpty() && !requestedTypes.contains(info.type().toLowerCase(java.util.Locale.ROOT))) {
            return false;
        }
        if (!requestedNames.isEmpty()) {
            String displayLower = info.name().toLowerCase(java.util.Locale.ROOT);
            String baseLower = info.baseName().toLowerCase(java.util.Locale.ROOT);
            if (!requestedNames.contains(displayLower) && !requestedNames.contains(baseLower)) {
                return false;
            }
        }
        return true;
    }

    private record ShotRefMapping(Map<String, ComicDramaDtos.Shot> refToShot, Map<String, String> idToRef) {}
    private record ProjectAssetMapping(
            List<ComicDramaDtos.Asset> orderedAssets,
            Map<String, ComicDramaDtos.Asset> refToAsset,
            Map<String, String> idToRef) {}
    private record AssetVersionInfo(String id, String assetRef, String type, String baseName, String name, String status) {}
    private record AssetReadinessSnapshot(
            Map<String, AssetVersionInfo> byVersionId,
            Map<String, List<String>> missingVersionIdsByShot,
            int episodeLinkedCount,
            int episodeReadyCount,
            int episodeGeneratingCount,
            int episodeMissingCount) {}
    private record WorkspaceSnapshot(ShotRefMapping mapping, AssetReadinessSnapshot readiness) {}
}
