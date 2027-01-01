package com.novanovastudio.agent;

import static com.novanovastudio.agent.ToolSchema.str;
import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.AgenticLoopRunner.ConfiguredModelCatalog;
import com.novanovastudio.agent.AgenticLoopRunner.LoopSpec;
import com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot;
import com.novanovastudio.agent.AgenticLoopRunner.TimelineRecorder;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.ai.AiErrorDetails;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.dto.GenerationStyleDtos;
import com.novanovastudio.entity.SkillRecords;
import com.novanovastudio.service.PromptOptimizationService;
import com.novanovastudio.service.PromptTemplateType;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.SystemPromptTemplateService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolResultState;
import io.agentscope.core.message.UserMessage;
import io.agentscope.core.model.Model;
import io.agentscope.core.tool.AgentTool;
import io.agentscope.core.tool.ToolCallParam;
import io.agentscope.core.tool.Toolkit;
import io.agentscope.core.tool.ToolkitConfig;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiFunction;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 图片生成页与视频生成页的统一多轮 ReAct Agent 执行器。
 * <p>
 * 复用与画布一致的 {@link AgenticLoopRunner} 推理循环、思考流、{@code ask_user_questions} 挂起恢复与工具调用机制；
 * 同时严格保持图片页与视频页的文本对话/规划完全免费（只在使用生成工具产出媒体时按单次生成计费）。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class MediaAgenticRunner {

    private static final int MAX_ITERS = 16;
    private static final int MAX_HISTORY_TURNS = 16;

    /** 直接以媒体卡片/追问卡展示在对话流中，不折叠入「已执行 N 个工具」胶囊的工具名。 */
    private static final Set<String> DEDICATED_CARD_TOOLS = Set.of(
            "generate_image", "edit_image", "generate_video", "edit_video",
            "ask_user_questions", AgenticLoopRunner.PRESENT_CHOICES_TOOL);

    /** 兼容旧版 CreationPlan 技能提示词与新版多轮 ReAct 工具协议的桥接规范。 */
    private static final String SKILL_INTERACTION_BRIDGE = """
            【技能分步交互与工具桥接规范（最高优先级）】
            当对话加载了技能指令时，技能状态机严格优先于通用直接生图规范，你必须按技能步骤推进：
            1. 严禁跳过技能要求的引导步骤、提示词确认步或模型确认步去提前调用生图/生成视频工具。
            2. **多问题优先合并为卡片**：当技能包含多个连续的信息收集或选项类问题（如参考图是否上传、性别/年龄段、文化背景、视觉风格、题材、模型选择等，彼此之间无强依赖关系时），即使技能文本原本写的是分步逐轮提问，也**优先合并为一次 `ask_user_questions` 工具调用（1~5 题）**，让用户在一张卡片内翻页作答并一次提交。
               - 卡片选项支持内置动作：`action="ask_user_upload_image"`（打开参考图上传器，用户上传后可继续翻页答下一题）、`action="ask_user_upload_video"`（打开参考视频上传器）、`action="ask_user_model_config"`（打开模型设置）；普通选项省略 `action`。
               - 若某个后续问题必须基于用户上传图片的具体视觉内容才能提出，则在收到回答与附件后再单独追问。
            3. **何时使用 `present_choices`**：
               - 最终「提示词确认 / 确认生成」步骤（需要把完整提示词正文放进 `message`、把完整提示词写入「确认生成」按钮 `value` 供用户一键确认）或仅需单一快捷动作按钮（如单独的 `@ask_user_confirm` / 单个上传或模型确认按钮）时，调用 `present_choices(message, choices)`。
               - 绝对禁止只用加粗文字、项目符号或纯文本复述按钮名称；也不要在调用 `present_choices` 前重复输出 `message` 正文。
               - 提示词确认步骤中，「确认生成」按钮的 `value` 必须写入这段完整提示词正文、`action` 留空（除非技能明确要求 `@ask_user_confirm`）。
            4. 请严格依据本轮上下文中声明的 `attachmentCount` 与历史消息中的参考素材判断用户是否已上传参考图：当 `attachmentCount=0` 且历史也无参考图时，不得假定用户已上传图片。
            5. 若技能文本中出现旧版规划术语（`clarificationQuestion`、`choices`、`tasks`、`taskType`、`sourcePromptId`、`promptCandidates`、`current`、`style` 等），在当前工作台按以下映射执行：
               - 多个连续 `clarificationQuestion` + `choices`（含上传/模型动作）→ 优先合并调用 `ask_user_questions(questions)`；
               - 单步确认/提示词确认（`clarificationQuestion` + `choices`）→ 调用 `present_choices(message, choices)`；
               - 创建生成任务（`tasks` / `taskType=image` 或 `video`）→ 直接调用对应生成工具（`generate_image` / `edit_image` / `generate_video` / `edit_video`），把历史消息中已确认的完整提示词原文作为工具的 `prompt` 参数（当技能提示 `sourcePromptId` 指向带特定前缀如「角色设定参考图」的提示词时，须从历史消息中完整提取该段提示词传给 `prompt`，严禁把「已确认模型配置」「确认生成」等控制语句当作 `prompt`）。
            """;

    private static final String AGENTIC_MEDIA_GUIDE = """
            【图片/视频页多轮 Agent 工作规范】
            你现在以多步工具循环模式运行，可直接调用当前页面挂载的工具，也可以在缺少关键信息时通过 ask_user_questions 追问确认：
            1. 何时直接生成：当用户的创作意图与主体已经明确（且未主动要求先讨论方案、风格或模型）时，直接调用对应的生成/编辑工具（图片页用 generate_image / edit_image，视频页用 generate_video / edit_video），不要无故打断追问。
            2. 何时追问确认：仅在用户需求明显模糊、存在多个互斥方向需要拍板、用户主动询问推荐方案，或缺少必要参考图/参数且无法由当前页面设置补全时，调用 ask_user_questions（1~5 题，支持 `ask_user_upload_image` / `ask_user_upload_video` / `ask_user_model_config` 选项动作），选项中涉及模型时只能从【当前项目已配置的可选生成模型】选取真实 modelId。
            3. 如需回顾用户最近生成记录以保持角色/风格连贯，可先调用 query_history（内部辅助，不需要向用户复述工具名）。
            4. 工具执行完成后，结合返回的真实状态与消耗积分（chargedCredits）向用户简洁反馈生成结果与扣费情况，不得虚构未生成的结果或编造不存在的模型。
            """;

    private final AgentScopeModelFactory modelFactory;
    private final SystemPromptTemplateService promptService;
    private final SkillPromptAssembler skillPromptAssembler;
    private final AgentSessionService sessionService;
    private final AgentEventEmitter eventEmitter;
    private final AgenticLoopRunner loopRunner;
    private final ImageProfile imageProfile;
    private final VideoProfile videoProfile;
    private PromptOptimizationService promptOptimizationService;

    /** 可选注入提示词与风格解析服务（用于解析页面选择的风格 ID）。 */
    @Autowired(required = false)
    public void setPromptOptimizationService(PromptOptimizationService promptOptimizationService) {
        this.promptOptimizationService = promptOptimizationService;
    }

    /**
     * 执行图片生成页或视频生成页的一轮多步 ReAct 对话（文本模型全程免费）。
     *
     * @param userId    Long 用户 ID
     * @param session   AgentSession 会话
     * @param request   AgentChatRequest 对话请求
     * @param requestId String 主请求 ID
     * @return Mono<CanvasAgenticRunner.TurnOutcome> 回合终态
     */
    public Mono<CanvasAgenticRunner.TurnOutcome> runTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId) {
        return resolveSkillContext(userId, session, request)
                .flatMap(skillCtx -> Mono.zip(
                                modelFactory.defaultTextModel(),
                                loopRunner.loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            ConfiguredModelCatalog catalog = tuple.getT2();
                            List<AgentChatRequest.Attachment> effectiveAttachments = resolveEffectiveAttachments(
                                    session, request, StringUtils.hasText(skillCtx.prompt()));
                            List<Msg> inputMsgs = buildFreshMessages(session, request, catalog, effectiveAttachments);
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), null);
                            return executeLoop(userId, session, request, requestId, model,
                                    skillCtx.prompt(), skillCtx.snapshot(), catalog, stateStore,
                                    inputMsgs, effectiveAttachments, false);
                        }));
    }

    /**
     * 从 ask_user_questions 挂起断点恢复继续执行图片或视频页 ReAct 循环（文本模型全程免费）。
     *
     * @param userId    Long 用户 ID
     * @param session   AgentSession 会话
     * @param request   AgentChatRequest 携带恢复回答的请求
     * @param requestId String 恢复请求 ID
     * @return Mono<CanvasAgenticRunner.TurnOutcome> 恢复后的回合终态
     */
    public Mono<CanvasAgenticRunner.TurnOutcome> resumeTurn(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId) {
        SuspendedStateSnapshot suspended = AgenticLoopRunner.parseSuspendedState(session.suspendedState());
        Map<String, Object> resumePayload = request.resumeQuestionPayload() == null
                ? Map.of() : request.resumeQuestionPayload();
        String expectedCallId = suspended == null ? "" : str(suspended.callId());
        String submittedCallId = str(resumePayload.get("callId"));
        if (suspended == null || !StringUtils.hasText(suspended.agentStateJson())
                || (StringUtils.hasText(submittedCallId) && !submittedCallId.equals(expectedCallId))) {
            return Mono.just(CanvasAgenticRunner.TurnOutcome.failed(
                    "当前没有可恢复的提问断点或提问已过期，请直接发送消息继续。"));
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
        List<AgentChatRequest.Attachment> uploadedInCard = request.attachments() == null
                ? List.of() : request.attachments();
        Msg resumeMsg = AgenticLoopRunner.buildResumeQuestionMsg(expectedCallId, skipped, answers, uploadedInCard);
        Mono<Void> persistUploadedAttachments = uploadedInCard.isEmpty()
                ? Mono.empty()
                : sessionService.appendUserMessage(
                        session.id(),
                        java.util.UUID.randomUUID().toString(),
                        "已上传参考素材",
                        JSON.toJSONString(Map.of("attachments", uploadedInCard)));

        return sessionService.updateSuspendedState(userId, session.id(), null)
                .then(sessionService.updateSessionTimeline(userId, session.id(), updatedTimeline))
                .then(persistUploadedAttachments)
                .then(resolveSkillContext(userId, updatedSession, effectiveRequest))
                .flatMap(skillCtx -> Mono.zip(
                                modelFactory.defaultTextModel(),
                                loopRunner.loadConfiguredModelCatalog())
                        .flatMap(tuple -> {
                            Model model = tuple.getT1();
                            ConfiguredModelCatalog catalog = tuple.getT2();
                            List<AgentChatRequest.Attachment> effectiveAttachments = resolveEffectiveAttachments(
                                    updatedSession, effectiveRequest, StringUtils.hasText(skillCtx.prompt()));
                            CanvasSessionStateStore stateStore = new CanvasSessionStateStore(
                                    String.valueOf(userId), session.id(), suspended.agentStateJson());
                            return executeLoop(userId, updatedSession, effectiveRequest, requestId, model,
                                    skillCtx.prompt(), skillCtx.snapshot(), catalog, stateStore,
                                    List.of(resumeMsg), effectiveAttachments, manualApproved);
                        }));
    }

    private Mono<CanvasAgenticRunner.TurnOutcome> executeLoop(
            Long userId,
            AgentSession session,
            AgentChatRequest request,
            String requestId,
            Model model,
            String skillPrompt,
            Map<String, Object> skillSnapshot,
            ConfiguredModelCatalog catalog,
            CanvasSessionStateStore stateStore,
            List<Msg> inputMsgs,
            List<AgentChatRequest.Attachment> effectiveAttachments,
            boolean manualApproved) {
        boolean isVideo = CreationEntrySource.VIDEO_PAGE.equals(request.entrySource());
        TimelineRecorder recorder = new TimelineRecorder(
                session.timeline() == null ? List.of() : session.timeline(), requestId);
        Toolkit toolkit = buildToolkit(
                userId, session.id(), request, isVideo, catalog, skillSnapshot, effectiveAttachments, manualApproved);
        String sysPrompt = buildSystemPrompt(isVideo, skillPrompt);
        LoopSpec spec = new LoopSpec(
                isVideo ? "video-agent" : "image-agent",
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
                null,
                recorder,
                "已达到最大推理步数上限（" + MAX_ITERS + " 步），请查看当前生成结果。",
                "已达到本轮最大执行步数，请查看当前生成结果。",
                null,
                effectiveAttachments);
        return loopRunner.executeLoop(spec).map(CanvasAgenticRunner.TurnOutcome::from);
    }

    private Toolkit buildToolkit(
            Long userId,
            String sessionId,
            AgentChatRequest request,
            boolean isVideo,
            ConfiguredModelCatalog catalog,
            Map<String, Object> skillSnapshot,
            List<AgentChatRequest.Attachment> effectiveAttachments,
            boolean allowModelOverride) {
        Toolkit toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
        AgenticLoopRunner.registerAskUserQuestionsSchema(toolkit);
        AgenticLoopRunner.registerPresentChoicesSchema(toolkit);
        AbstractTaskProfile profile = isVideo ? videoProfile : imageProfile;
        for (var toolDef : profile.tools()) {
            boolean isMediaGenTool = !"query_history".equals(toolDef.name());
            toolkit.registerAgentTool(agentTool(
                    toolDef.name(),
                    toolDef.description(),
                    new LinkedHashMap<>(toolDef.parameters()),
                    (callId, rawArgs) -> {
                        if (!isMediaGenTool) {
                            return profile.executeTool(
                                            userId, toolDef.name(), rawArgs == null ? Map.of() : rawArgs,
                                            request.message(), request.attachments(), eventEmitter, sessionId, callId)
                                    .map(result -> result.ok()
                                            ? okResult(callId, toolDef.name(), result.data() == null ? Map.of() : result.data())
                                            : errResult(callId, toolDef.name(), result.message()));
                        }
                        Map<String, Object> mergedArgs;
                        try {
                            mergedArgs = mergeMediaArguments(
                                    toolDef.name(), rawArgs, request, isVideo, catalog, allowModelOverride);
                        } catch (IllegalArgumentException ex) {
                            return Mono.just(errResult(callId, toolDef.name(), ex.getMessage()));
                        }
                        return attachRuntimeSnapshots(mergedArgs, request.creationSettings(), isVideo ? "video" : "image", skillSnapshot)
                                .flatMap(effectiveArgs -> {
                                    eventEmitter.emit(userId, AgentEvent.toolExecute(sessionId, callId, toolDef.name(), effectiveArgs));
                                    List<AgentChatRequest.Attachment> attachments = effectiveAttachments == null
                                            ? List.of() : effectiveAttachments;
                                    return profile.executeTool(
                                                    userId, toolDef.name(), effectiveArgs, request.message(),
                                                    attachments, eventEmitter, sessionId, callId)
                                            .map(result -> {
                                                Map<String, Object> data = result.data() == null
                                                        ? Map.of() : new LinkedHashMap<>(result.data());
                                                eventEmitter.emit(userId, AgentEvent.toolResult(
                                                        sessionId, callId, result.ok(), result.message(), data));
                                                return result.ok()
                                                        ? okResult(callId, toolDef.name(), buildCompactAgentPayload(result.message(), data))
                                                        : errResult(callId, toolDef.name(), result.message());
                                            })
                                            .onErrorResume(exception -> {
                                                AiErrorDetails error = AiErrorSupport.fromThrowable(exception, "task", "execution");
                                                Map<String, Object> errData = AiErrorSupport.errorData(error);
                                                eventEmitter.emit(userId, AgentEvent.toolResult(
                                                        sessionId, callId, false, error.message(), errData));
                                                return Mono.just(errResult(callId, toolDef.name(), error.message()));
                                            });
                                });
                    }));
        }
        return toolkit;
    }

    private Mono<Map<String, Object>> attachRuntimeSnapshots(
            Map<String, Object> baseArgs,
            CreationSettings settings,
            String taskType,
            Map<String, Object> skillSnapshot) {
        Map<String, Object> args = new LinkedHashMap<>(baseArgs);
        if (skillSnapshot != null && !skillSnapshot.isEmpty()) {
            args.put("internal_skill_snapshot", skillSnapshot);
        }
        if (promptOptimizationService == null || settings == null) {
            return Mono.just(args);
        }
        List<Long> styleIds = settings.generationStyleIds() == null ? List.of() : settings.generationStyleIds();
        List<GenerationStyleDtos.GenerationStyleSnapshot> snapshots = settings.generationStyleSnapshots() == null
                ? List.of() : settings.generationStyleSnapshots();
        if (styleIds.isEmpty() && snapshots.isEmpty()) {
            return Mono.just(args);
        }
        return promptOptimizationService.resolveStyles(taskType, styleIds, snapshots)
                .map(styles -> {
                    if (styles != null && !styles.isEmpty()) {
                        args.put("generationStyleSnapshots", styles);
                    }
                    return args;
                })
                .onErrorReturn(args);
    }

    private Map<String, Object> mergeMediaArguments(
            String toolName,
            Map<String, Object> rawArgs,
            AgentChatRequest request,
            boolean isVideo,
            ConfiguredModelCatalog catalog,
            boolean allowModelOverride) {
        Map<String, Object> args = new LinkedHashMap<>(rawArgs == null ? Map.of() : rawArgs);
        CreationSettings settings = request.creationSettings();
        String modelType = isVideo ? "video" : "image";
        String defaultModel = settings == null ? ""
                : (isVideo && StringUtils.hasText(settings.videoModel()) ? settings.videoModel() : str(settings.model()));
        String explicitModel = str(args.get("model"));
        String candidateModel = allowModelOverride && StringUtils.hasText(explicitModel)
                ? explicitModel
                : (StringUtils.hasText(defaultModel) ? defaultModel : explicitModel);
        if (StringUtils.hasText(candidateModel)) {
            if (catalog != null && catalog.loaded()) {
                List<ConfiguredModelOption> matches = CanvasAgenticTools.matchConfiguredModels(
                        candidateModel, modelType, catalog.models());
                if (matches.size() == 1) {
                    args.put("model", matches.getFirst().modelId());
                } else if (!candidateModel.equals(defaultModel)) {
                    throw new IllegalArgumentException("所选模型「" + candidateModel + "」未在当前项目中启用，请改用已配置的模型。");
                } else {
                    args.put("model", candidateModel);
                }
            } else {
                args.put("model", candidateModel);
            }
        }
        if (settings != null) {
            if (!StringUtils.hasText(str(args.get("size"))) && StringUtils.hasText(settings.size())) {
                args.put("size", settings.size());
            }
            if (!StringUtils.hasText(str(args.get("resolution"))) && StringUtils.hasText(settings.resolution())) {
                args.put("resolution", settings.resolution());
            }
            if (!StringUtils.hasText(str(args.get("quality"))) && StringUtils.hasText(settings.quality())) {
                args.put("quality", settings.quality());
            }
            if (isVideo) {
                if (!StringUtils.hasText(str(args.get("seconds"))) && StringUtils.hasText(settings.seconds())) {
                    args.put("seconds", settings.seconds());
                }
                if (args.get("watermark") == null && settings.watermark() != null) {
                    args.put("watermark", settings.watermark());
                }
                // 开关是按页面模型判断的，确认时换了模型就按新模型的默认；同一个模型可能写成裸模型名或展示名，归一化后再比
                if (settings.generateAudio() != null
                        && str(args.get("model")).equals(normalizeModelId(defaultModel, modelType, catalog))) {
                    args.put(VideoAudioSupport.PARAMETER, settings.generateAudio());
                }
                if (!StringUtils.hasText(str(args.get("videoGenerationMode")))) {
                    args.put("videoGenerationMode", VideoGenerationMode.defaultIfBlank(settings.videoGenerationMode()));
                }
                args.putIfAbsent("count", 1);
            } else if (args.get("count") == null && settings.count() != null) {
                args.put("count", settings.count());
            }
            if (settings.midjourney() != null && !settings.midjourney().isEmpty()) {
                args.put("midjourney", settings.midjourney());
            }
        }
        if (!StringUtils.hasText(str(args.get("prompt"))) && StringUtils.hasText(request.message())) {
            args.put("prompt", request.message());
        }
        args.put("entrySource", request.entrySource());
        return args;
    }

    /** 在已启用的模型里唯一匹配时返回完整模型 ID，否则原样返回。 */
    private static String normalizeModelId(String model, String modelType, ConfiguredModelCatalog catalog) {
        if (catalog == null || !catalog.loaded()) return model;
        List<ConfiguredModelOption> matches = CanvasAgenticTools.matchConfiguredModels(model, modelType, catalog.models());
        return matches.size() == 1 ? matches.getFirst().modelId() : model;
    }

    private Map<String, Object> buildCompactAgentPayload(String message, Map<String, Object> data) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("message", StringUtils.hasText(message) ? message : "已完成生成");
        if (data != null) {
            if (data.get("taskId") != null) out.put("taskId", data.get("taskId"));
            if (data.get("taskType") != null) out.put("taskType", data.get("taskType"));
            if (data.get("urls") != null) out.put("urls", data.get("urls"));
            if (data.get("chargedCredits") != null) out.put("chargedCredits", data.get("chargedCredits"));
        }
        return out;
    }

    private Mono<ResolvedSkillContext> resolveSkillContext(Long userId, AgentSession session, AgentChatRequest request) {
        List<Long> requested = skillPromptAssembler.resolveEffectiveSkillIds(
                skillPromptAssembler.parseRequestedSkillIds(request.skillIds(), request.skillId()),
                session.skillIds());
        if (requested.isEmpty()) {
            return Mono.just(new ResolvedSkillContext("", Map.of()));
        }
        return skillPromptAssembler.resolve(userId, request.entrySource(), requested, false)
                .map(resolved -> {
                    Map<String, Object> snapshot = Map.of();
                    SkillRecords.SkillRecord primary = resolved.workflowSkill() != null
                            ? resolved.workflowSkill()
                            : (resolved.orderedSkills() != null && !resolved.orderedSkills().isEmpty()
                                    ? resolved.orderedSkills().getFirst() : null);
                    if (primary != null) {
                        snapshot = Map.of(
                                "id", primary.getId(),
                                "name", primary.getName(),
                                "targetType", primary.getTargetType(),
                                "systemPrompt", primary.getSystemPrompt() == null ? "" : primary.getSystemPrompt(),
                                "aspectRatio", primary.getAspectRatio() == null ? "16:9" : primary.getAspectRatio());
                    }
                    return new ResolvedSkillContext(resolved.combinedSystemPrompt(), snapshot);
                })
                .onErrorResume(err -> {
                    log.warn("加载媒体页技能指令失败，继续执行: sessionId={}, reason={}", session.id(), err.getMessage());
                    return Mono.just(new ResolvedSkillContext("", Map.of()));
                });
    }

    private String buildSystemPrompt(boolean isVideo, String skillPrompt) {
        // AGENT_IMAGE / AGENT_VIDEO 是给旧版子 Agent 返回 SpecialistAgentResult 用的，禁止调用工具，
        // 不能拼入多轮 ReAct 工具循环，否则模型会直接输出 SpecialistAgentResult JSON 而不调用生成工具。
        String rolePrompt = isVideo
                ? "你是 Novanova Studio 的视频创作 Agent，负责协助用户在视频生成页完成视频创作、修改与多轮协作。"
                  + "请严格遵循当前页面传入的模型、比例、分辨率、时长、水印等硬约束，不得编造不存在的模型或工具，"
                  + "不得输出内部 JSON 结构代替工具调用；所有面向用户的回复均使用简体中文。"
                : "你是 Novanova Studio 的图片创作 Agent，负责协助用户在图片生成页完成图片创作、编辑与多轮协作。"
                  + "请严格遵循当前页面传入的模型、比例、分辨率、质量、数量等硬约束，不得编造不存在的模型或工具，"
                  + "不得输出内部 JSON 结构代替工具调用；所有面向用户的回复均使用简体中文。";
        StringBuilder builder = new StringBuilder();
        builder.append(rolePrompt)
                .append("\n\n")
                .append(AGENTIC_MEDIA_GUIDE)
                .append("\n\n")
                .append(promptService.get(PromptTemplateType.AGENT_USER_ACTIONS));
        if (StringUtils.hasText(skillPrompt)) {
            builder.append("\n\n").append(SKILL_INTERACTION_BRIDGE)
                    .append("\n【当前加载技能规范与流程指南】\n").append(skillPrompt);
        }
        return builder.toString();
    }

    /** 技能多轮对话中：若当前轮次点击快捷按钮未重新上传附件，自动沿用本会话最近一次用户上传的参考素材。 */
    private static List<AgentChatRequest.Attachment> resolveEffectiveAttachments(
            AgentSession session,
            AgentChatRequest request,
            boolean hasSkill) {
        if (request.attachments() != null && !request.attachments().isEmpty()) {
            return request.attachments();
        }
        return hasSkill ? AgenticLoopRunner.extractLatestSessionAttachments(session) : List.of();
    }

    private List<Msg> buildFreshMessages(
            AgentSession session,
            AgentChatRequest request,
            ConfiguredModelCatalog catalog,
            List<AgentChatRequest.Attachment> effectiveAttachments) {
        List<Msg> msgs = AgenticLoopRunner.buildHistoryMessages(session, request.message(), MAX_HISTORY_TURNS);
        StringBuilder currentUserContent = new StringBuilder(request.message() == null ? "" : request.message());
        if (request.attachments() != null && !request.attachments().isEmpty()) {
            currentUserContent.append("\n\n【用户随本轮消息提交的参考素材（attachmentCount=")
                    .append(request.attachments().size())
                    .append("）】\n")
                    .append(JSON.toJSONString(request.attachments()));
        } else if (effectiveAttachments != null && !effectiveAttachments.isEmpty()) {
            currentUserContent.append("\n\n【本会话已上传的参考素材（attachmentCount=")
                    .append(effectiveAttachments.size())
                    .append("，来自前序对话，生图或生视频时将自动沿用）】\n")
                    .append(JSON.toJSONString(effectiveAttachments));
        } else {
            currentUserContent.append("\n\n【本轮参考素材状态】attachmentCount=0（本轮及历史均未附带参考图片或视频）");
        }
        if (request.creationSettings() != null) {
            currentUserContent.append("\n\n【当前页面生成约束（请沿用这些默认参数）】\n")
                    .append(JSON.toJSONString(request.creationSettings()));
        }
        if (catalog != null && catalog.loaded()) {
            currentUserContent.append("\n\n【当前项目已配置的可选生成模型（仅限下列启用模型，严禁编造外部模型）】\n")
                    .append(JSON.toJSONString(AgenticLoopRunner.buildPromptModelDirectory(catalog.models())));
        }
        msgs.add(UserMessage.builder().content(List.of(TextBlock.builder().text(currentUserContent.toString()).build())).build());
        return msgs;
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
                        ? param.getToolUseBlock().getId()
                        : java.util.UUID.randomUUID().toString();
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
                .withState(ToolResultState.ERROR);
    }

    private record ResolvedSkillContext(String prompt, Map<String, Object> snapshot) {}
}
