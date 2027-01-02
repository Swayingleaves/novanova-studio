package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgenticLoopRunner;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.agent.ComicDramaAgenticRunner;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentSessionHistoryMessage;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaAgentContracts;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.model.Model;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 漫剧工作台AI制片助手服务：绑定项目会话、即时落库镜头与提示词修订，并为扣费生成操作输出待确认建议卡片。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-27 19:26
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ComicDramaAgentService {

    /** 允许返回的待确认动作类型集合。 */
    private static final Set<String> ALLOWED_ACTIONS = Set.of(
            "oneClickEpisode", "splitEpisode", "generateAssets", "composePrompts", "generateVideos", "exportVideo");

    /** 历史对话窗口上限，避免输入上下文无限增长。 */
    private static final int MAX_HISTORY_MESSAGES = 12;

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 漫剧仓储。 */
    private final ComicDramaRepository repository;

    /** 漫剧业务服务。 */
    private final ComicDramaService comicDramaService;

    /** Agent 会话持久化服务。 */
    private final AgentSessionService sessionService;

    /** 文本模型工厂。 */
    private final AgentScopeModelFactory modelFactory;

    /** Agent 实例工厂。 */
    private final AgentScopeAgentFactory agentFactory;

    /** 应用超时配置。 */
    private final NovanovaProperties properties;

    /** 技能装配服务。 */
    private final SkillPromptAssembler skillPromptAssembler;

    /** 多步 ReAct 流式执行器（兼容保留原有 8 参构造）。 */
    private ComicDramaAgenticRunner agenticRunner;

    /** 漫剧异步耗时操作注册表（兼容保留原有 8 参构造）。 */
    private ComicDramaOperationRegistry operationRegistry;

    @Autowired(required = false)
    void setAgenticRunner(ComicDramaAgenticRunner agenticRunner) {
        this.agenticRunner = agenticRunner;
    }

    @Autowired(required = false)
    void setOperationRegistry(ComicDramaOperationRegistry operationRegistry) {
        this.operationRegistry = operationRegistry;
    }

    /**
     * 查询漫剧项目绑定的制片助手历史对话与时间线状态。
     *
     * @param projectId 项目ID
     * @return 会话标识、历史消息、技能、时间线及挂起提问卡片
     */
    public Mono<ComicDramaDtos.AgentHistoryResponse> getHistory(String projectId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(Mono.defer(() -> repository.listEpisodePipelines(userId, projectId, 30)
                        .collectList()
                        .onErrorResume(err -> {
                            log.error("查询项目一键出集流水线失败: projectId={}", projectId, err);
                            return Mono.just(List.of());
                        })
                        .flatMap(pipelines -> repository.getAgentSessionId(userId, projectId)
                                .flatMap(sessionId -> {
                                    Mono<AgentSession> rawSessionMono = sessionService.findSession(userId, sessionId);
                                    Mono<Optional<AgentSession>> sessionOptMono = rawSessionMono == null
                                            ? Mono.just(Optional.empty())
                                            : rawSessionMono.onErrorResume(err -> Mono.empty())
                                                    .map(Optional::of)
                                                    .defaultIfEmpty(Optional.empty());
                                    return Mono.zip(
                                            sessionService.getSessionHistory(userId, sessionId),
                                            sessionService.getSessionSkillIds(userId, sessionId),
                                            sessionOptMono)
                                            .map(tuple -> {
                                                Optional<AgentSession> sessionOpt = tuple.getT3();
                                                List<AgentTimelineItem> timeline = sessionOpt.map(AgentSession::timeline)
                                                        .filter(t -> t != null).orElse(List.of());
                                                Map<String, Object> suspendedQuestion = sessionOpt
                                                        .map(s -> AgenticLoopRunner.parseSuspendedQuestion(s.suspendedState()))
                                                        .orElse(null);
                                                ComicDramaDtos.ActiveAgentTurn activeTurn = agenticRunner == null
                                                        ? null : agenticRunner.getActiveTurn(userId, sessionId);
                                                List<ComicDramaDtos.ActiveOperationSnapshot> activeOperations = operationRegistry == null
                                                        ? List.of() : operationRegistry.listActive(userId, projectId);
                                                return new ComicDramaDtos.AgentHistoryResponse(
                                                        sessionId, tuple.getT1(), tuple.getT2(), timeline,
                                                        suspendedQuestion, activeTurn, activeOperations, pipelines);
                                            })
                                            .onErrorResume(error -> {
                                                log.error("查询漫剧制片助手会话历史失败: projectId={}", projectId, error);
                                                return Mono.just(new ComicDramaDtos.AgentHistoryResponse(
                                                        "", List.of(), List.of(), List.of(), null, null,
                                                        operationRegistry == null ? List.of() : operationRegistry.listActive(userId, projectId),
                                                        pipelines));
                                            });
                                })
                                .switchIfEmpty(Mono.fromSupplier(() -> new ComicDramaDtos.AgentHistoryResponse(
                                        "", List.of(), List.of(), List.of(), null, null,
                                        operationRegistry == null ? List.of() : operationRegistry.listActive(userId, projectId),
                                        pipelines)))))));
    }

    /** 启动漫剧制片助手统一多步 ReAct 流式回合。 */
    public Mono<ComicDramaDtos.AgentStreamStartResponse> chatStream(ComicDramaDtos.AgentChatRequest request) {
        if (agenticRunner == null) {
            return Mono.error(new IllegalStateException("漫剧流式 ReAct 引擎不可用"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> ensureSessionId(userId, request.projectId())
                        .flatMap(sessionId -> agenticRunner.startTurn(userId, sessionId, request)));
    }

    /** 提交漫剧助手 ask_user_questions 追问回答并从断点恢复继续。 */
    public Mono<ComicDramaDtos.AgentStreamStartResponse> submitQuestionAnswers(
            ComicDramaDtos.SubmitQuestionAnswersRequest request) {
        if (agenticRunner == null) {
            return Mono.error(new IllegalStateException("漫剧流式 ReAct 引擎不可用"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getProject(userId, request.projectId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .then(agenticRunner.startResume(userId, request)));
    }

    /** 取消正在执行的漫剧流式对话回合。 */
    public Mono<Void> cancelChat(ComicDramaDtos.CancelAgentChatRequest request) {
        if (agenticRunner == null) {
            return Mono.empty();
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getProject(userId, request.projectId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .then(agenticRunner.cancelTurn(userId, request.sessionId())));
    }

    /**
     * 向当前漫剧项目的制片助手会话追加一条前端产生的对话记录，保证刷新后仍能还原完整交互。
     *
     * @param request 追加消息请求，包含项目ID、角色、展示文本与卡片元数据JSON
     * @return 完成信号
     */
    public Mono<Void> appendMessage(ComicDramaDtos.AppendAgentMessageRequest request) {
        String messageId = UUID.randomUUID().toString();
        return currentUserProvider.currentUserId()
                .flatMap(userId -> ensureSessionId(userId, request.projectId()))
                .flatMap(sessionId -> "user".equals(request.role())
                        ? sessionService.appendUserMessage(sessionId, messageId, request.text().trim())
                        : sessionService.appendAssistantMessage(sessionId, messageId, request.text().trim(), request.meta()));
    }

    /**
     * 重置当前项目的制片助手会话，开启全新对话上下文。
     *
     * @param projectId 项目ID
     * @return 重置后的空历史响应
     */
    public Mono<ComicDramaDtos.AgentHistoryResponse> resetSession(String projectId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(sessionService.createSession(userId, AgentSession.PROFILE_COMIC_DRAMA))
                .flatMap(session -> repository.updateAgentSessionId(userId, projectId, session.id())
                        .thenReturn(new ComicDramaDtos.AgentHistoryResponse(session.id(), List.of()))));
    }

    /**
     * 执行一轮制片助手对话：读取当前分集上下文、调用Agent、立即落库镜头/提示词改动并持久化会话。
     *
     * @param request 对话请求
     * @return 助手回复、已应用的修改及待确认动作建议
     */
    public Mono<ComicDramaDtos.AgentChatResponse> chat(ComicDramaDtos.AgentChatRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> ensureSessionId(userId, request.projectId())
                .flatMap(sessionId -> {
                    TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
                    TokenBillingContext billingContext = new TokenBillingContext(
                            userId, "comicDrama", "漫剧AI制片助手", sessionId, accumulator);
                    return Mono.zip(
                            comicDramaService.getWorkspace(request.projectId()),
                            sessionService.getSessionHistory(userId, sessionId).onErrorReturn(List.of()),
                            sessionService.getSessionSkillIds(userId, sessionId).onErrorReturn(List.of()),
                            modelFactory.resolveBillableTextModel(request.model(), billingContext)
                                    .map(AgentScopeModelFactory.TextModelSelection::agentModel))
                            .flatMap(tuple -> {
                                ComicDramaDtos.Workspace workspace = tuple.getT1();
                                List<AgentSessionHistoryMessage> history = tuple.getT2();
                                List<Long> persistedSkillIds = tuple.getT3();
                                Model model = tuple.getT4();
                                List<Long> explicitSkillIds = skillPromptAssembler.normalizeNumericIds(request.skillIds());
                                List<Long> effectiveSkillIds = skillPromptAssembler.resolveEffectiveSkillIds(explicitSkillIds, persistedSkillIds);
                                return skillPromptAssembler.resolve(userId, "comicDrama", effectiveSkillIds, false)
                                        .flatMap(resolvedSkills -> {
                                            String userMsgId = UUID.randomUUID().toString();
                                            ShotRefMapping mapping = buildShotMapping(workspace, request.episodeId());
                                            List<String> versionIds = mapping.refToShot().values().stream()
                                                    .flatMap(shot -> shot.assetVersionIds() == null
                                                            ? Stream.empty() : shot.assetVersionIds().stream())
                                                    .distinct()
                                                    .toList();
                                            Mono<List<ComicDramaDtos.AssetVersion>> versionsMono = versionIds.isEmpty()
                                                    ? Mono.just(List.of())
                                                    : repository.listAssetVersionsByIds(request.projectId(), versionIds)
                                                            .collectList().onErrorReturn(List.of());
                                            return versionsMono.flatMap(versions -> {
                                                AssetReadinessSnapshot assetReadiness = buildAssetReadiness(workspace, mapping, versions);
                                                JSONObject agentInput = buildAgentInput(workspace, request, mapping, assetReadiness, history);
                                                if (!resolvedSkills.isEmpty()) {
                                                    agentInput.put("loadedSkills", resolvedSkills.toSummaryList());
                                                }
                                                log.info("漫剧制片助手对话开始: userId={}, projectId={}, episodeId={}, shotCount={}, missingAssetVersions={}, skillCount={}",
                                                        userId, request.projectId(), request.episodeId(),
                                                        mapping.refToShot().size(), assetReadiness.episodeMissingCount(),
                                                        resolvedSkills.orderedSkills().size());
                                                Mono<Void> persistSkills = explicitSkillIds != null
                                                        ? sessionService.updateSessionSkillIds(userId, sessionId, effectiveSkillIds)
                                                        : Mono.empty();
                                                return persistSkills
                                                        .then(sessionService.appendUserMessage(sessionId, userMsgId, request.message().trim()))
                                                        .then(invokeAgent(userId, sessionId, model, agentInput, resolvedSkills.combinedSystemPrompt()))
                                                        .flatMap(turn -> applyTurnResult(sessionId, request.projectId(), workspace, mapping, assetReadiness, turn, accumulator));
                                            });
                                        });
                            });
                }));
    }

    /** 供异步操作服务复用同一项目助手会话。 */
    Mono<String> ensureSessionIdForOperation(Long userId, String projectId) {
        return ensureSessionId(userId, projectId);
    }

    /** 确保项目已绑定可用会话。 */
    private Mono<String> ensureSessionId(Long userId, String projectId) {
        return repository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(repository.getAgentSessionId(userId, projectId))
                .switchIfEmpty(Mono.defer(() -> sessionService.createSession(userId, AgentSession.PROFILE_COMIC_DRAMA)
                        .flatMap(session -> repository.updateAgentSessionId(userId, projectId, session.id())
                                .thenReturn(session.id()))));
    }

    /** 调用 AgentScope 获取结构化制片助手结果。 */
    private Mono<ComicDramaAgentContracts.AgentTurnResult> invokeAgent(
            Long userId, String sessionId, Model model, JSONObject input, String extraSystemPrompt) {
        return Mono.defer(() -> {
            ReActAgent agent = agentFactory.comicDramaAgent(model, extraSystemPrompt);
            RuntimeContext context = RuntimeContext.builder()
                    .sessionId("comic-drama:" + sessionId)
                    .userId(String.valueOf(userId))
                    .build();
            return agent.call(input.toJSONString(), ComicDramaAgentContracts.AgentTurnResult.class, context)
                    .timeout(Duration.ofSeconds(properties.timeoutSettings().scriptAgentTimeoutSeconds()))
                    .map(msg -> msg.getStructuredData(ComicDramaAgentContracts.AgentTurnResult.class))
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "Nana助手未返回有效结果")))
                    .doFinally(signal -> agent.close());
        }).onErrorMap(error -> error instanceof BusinessException ? error
                : new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "Nana助手调用失败：" + error.getMessage()));
    }

    /** 将镜头/提示词修订落库，整理动作建议并写入助手消息。 */
    private Mono<ComicDramaDtos.AgentChatResponse> applyTurnResult(
            String sessionId,
            String projectId,
            ComicDramaDtos.Workspace workspace,
            ShotRefMapping mapping,
            AssetReadinessSnapshot assetReadiness,
            ComicDramaAgentContracts.AgentTurnResult turn,
            TokenUsageAccumulator accumulator) {
        List<ComicDramaAgentContracts.ShotEdit> edits = turn.shotEdits() == null ? List.of() : turn.shotEdits();
        Map<String, ComicDramaDtos.PromptVersion> adoptedPrompts = latestAdoptedPrompts(workspace);
        TokenUsageSummary tokenUsage = accumulator.snapshot();
        return Flux.fromIterable(edits)
                .concatMap(edit -> applySingleEdit(projectId, mapping, adoptedPrompts, edit))
                .collectList()
                .flatMap(appliedEdits -> {
                    List<ComicDramaDtos.AgentActionSuggestion> suggestions = mapSuggestions(
                            turn.proposedActions(), mapping, assetReadiness);
                    String reply = StringUtils.hasText(turn.reply()) ? turn.reply().trim() : "已完成处理。";
                    String assistantMsgId = UUID.randomUUID().toString();
                    JSONObject meta = new JSONObject();
                    meta.put("kind", "comicDramaAgent");
                    meta.put("appliedEdits", appliedEdits);
                    meta.put("suggestions", suggestions);
                    meta.put("tokenUsage", tokenUsage);
                    return sessionService.appendAssistantMessage(sessionId, assistantMsgId, reply, meta.toJSONString())
                            .thenReturn(new ComicDramaDtos.AgentChatResponse(
                                    sessionId, assistantMsgId, reply, appliedEdits, suggestions, !appliedEdits.isEmpty(), tokenUsage));
                });
    }

    /** 应用单个镜头的字段与提示词改动，每次读取最新项目修订号保证乐观锁一致。 */
    private Mono<ComicDramaDtos.AgentAppliedEdit> applySingleEdit(
            String projectId,
            ShotRefMapping mapping,
            Map<String, ComicDramaDtos.PromptVersion> adoptedPrompts,
            ComicDramaAgentContracts.ShotEdit edit) {
        if (edit == null || !StringUtils.hasText(edit.shotRef())) {
            return Mono.empty();
        }
        ComicDramaDtos.Shot target = mapping.refToShot().get(edit.shotRef().trim());
        if (target == null) {
            return Mono.empty();
        }
        List<String> updatedFields = new ArrayList<>();
        ComicDramaDtos.Shot updatedShot = mergeShot(target, edit, updatedFields);
        boolean promptChanged = StringUtils.hasText(edit.finalPrompt());
        if (updatedFields.isEmpty() && !promptChanged) {
            return Mono.empty();
        }
        Mono<Void> saveShotMono = updatedFields.isEmpty()
                ? Mono.empty()
                : comicDramaService.getWorkspace(projectId)
                        .flatMap(latest -> {
                            ComicDramaDtos.Shot fresh = latest.shots().stream()
                                    .filter(item -> target.id().equals(item.id())).findFirst().orElse(target);
                            ComicDramaDtos.Shot merged = mergeShot(fresh, edit, new ArrayList<>());
                            return comicDramaService.saveShot(new ComicDramaDtos.SaveShotRequest(projectId, latest.revision(), merged)).then();
                        });
        Mono<Void> savePromptMono = !promptChanged
                ? Mono.empty()
                : comicDramaService.getWorkspace(projectId)
                        .flatMap(latest -> {
                            ComicDramaDtos.PromptVersion source = adoptedPrompts.get(target.id());
                            String cleanedPrompt = ComicDramaPromptReferences.stripReferenceSection(edit.finalPrompt());
                            return comicDramaService.savePrompt(new ComicDramaDtos.SavePromptRequest(
                                    projectId, latest.revision(), target.id(), cleanedPrompt,
                                    null, source == null ? null : source.id(), true)).then();
                        });
        if (promptChanged) {
            updatedFields.add("最终视频提示词");
        }
        return saveShotMono.then(savePromptMono)
                .thenReturn(new ComicDramaDtos.AgentAppliedEdit(target.id(), target.shotNumber(), updatedFields));
    }

    /** 仅覆写模型明确给出的非空镜头字段，保留服务端身份与排序字段。 */
    private ComicDramaDtos.Shot mergeShot(ComicDramaDtos.Shot base, ComicDramaAgentContracts.ShotEdit edit, List<String> updatedFields) {
        String shotSize = pick(edit.shotSize(), base.shotSize(), "景别", updatedFields);
        String cameraMovement = pick(edit.cameraMovement(), base.cameraMovement(), "运镜", updatedFields);
        BigDecimal duration = base.durationSeconds();
        if (edit.durationSeconds() != null && edit.durationSeconds().compareTo(BigDecimal.valueOf(0.5)) >= 0
                && edit.durationSeconds().compareTo(BigDecimal.valueOf(120)) <= 0
                && (base.durationSeconds() == null || edit.durationSeconds().compareTo(base.durationSeconds()) != 0)) {
            duration = edit.durationSeconds();
            updatedFields.add("时长");
        }
        String visual = pick(edit.visualDescription(), base.visualDescription(), "画面描述", updatedFields);
        String action = pick(edit.actionDescription(), base.actionDescription(), "动作描述", updatedFields);
        String lighting = pick(edit.lightingAtmosphere(), base.lightingAtmosphere(), "光影氛围", updatedFields);
        String dialogue = pick(edit.dialogueVoiceover(), base.dialogueVoiceover(), "对白旁白", updatedFields);
        String sound = pick(edit.soundDescription(), base.soundDescription(), "音效", updatedFields);
        return new ComicDramaDtos.Shot(base.id(), base.sourceEpisodeId(), base.sourceSceneId(), base.sourceScriptExcerpt(),
                base.shotNumber(), base.sortOrder(), duration, shotSize, base.composition(), visual, action,
                cameraMovement, lighting, dialogue, sound, base.styleOverride(), base.includeSubtitles(),
                base.productionStatus(), base.assetVersionIds(), base.revision(), base.createdAt(), base.updatedAt(),
                base.screenTextCallout());
    }

    private String pick(String incoming, String fallback, String label, List<String> updatedFields) {
        if (StringUtils.hasText(incoming) && !incoming.trim().equals(fallback == null ? "" : fallback.trim())) {
            updatedFields.add(label);
            return incoming.trim();
        }
        return fallback;
    }

    /** 将模型返回的动作建议映射为真实镜头标识，并过滤掉无真实缺口的多余补资产图建议。 */
    private List<ComicDramaDtos.AgentActionSuggestion> mapSuggestions(
            List<ComicDramaAgentContracts.ProposedAction> raw,
            ShotRefMapping mapping,
            AssetReadinessSnapshot assetReadiness) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        List<ComicDramaDtos.AgentActionSuggestion> result = new ArrayList<>();
        for (ComicDramaAgentContracts.ProposedAction action : raw) {
            if (action == null || !ALLOWED_ACTIONS.contains(action.actionType())) {
                continue;
            }
            List<String> shotIds = new ArrayList<>();
            if (action.shotRefs() != null) {
                for (String ref : action.shotRefs()) {
                    ComicDramaDtos.Shot shot = ref == null ? null : mapping.refToShot().get(ref.trim());
                    if (shot != null && !shotIds.contains(shot.id())) {
                        shotIds.add(shot.id());
                    }
                }
            }
            if ("generateAssets".equals(action.actionType())) {
                if (!shotIds.isEmpty()) {
                    shotIds = shotIds.stream()
                            .filter(id -> !assetReadiness.missingVersionIdsByShot().getOrDefault(id, List.of()).isEmpty())
                            .toList();
                    if (shotIds.isEmpty()) {
                        continue;
                    }
                } else if (assetReadiness.episodeMissingCount() == 0) {
                    continue;
                }
            }
            String label = StringUtils.hasText(action.label()) ? action.label().trim() : defaultActionLabel(action.actionType());
            String desc = action.description() == null ? "" : action.description().trim();
            result.add(new ComicDramaDtos.AgentActionSuggestion(action.actionType(), label, desc, shotIds));
        }
        return result;
    }

    private String defaultActionLabel(String actionType) {
        return switch (actionType) {
            case "oneClickEpisode" -> "打开一键出集";
            case "splitEpisode" -> "AI 拆分本集镜头";
            case "generateAssets" -> "补齐缺失资产图";
            case "composePrompts" -> "批量合成提示词";
            case "generateVideos" -> "生成镜头视频";
            case "exportVideo" -> "导出本集 MP4";
            default -> "确认执行";
        };
    }

    /** 为当前分集镜头分配从 1 起的批内短序号（s1, s2...），避免模型转抄 UUID。 */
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

    /** 构造给制片助手的完整上下文输入。 */
    private JSONObject buildAgentInput(
            ComicDramaDtos.Workspace workspace,
            ComicDramaDtos.AgentChatRequest request,
            ShotRefMapping mapping,
            AssetReadinessSnapshot assetReadiness,
            List<AgentSessionHistoryMessage> history) {
        JSONObject root = new JSONObject();
        root.put("projectTitle", workspace.scriptProject().overview().title());
        root.put("visualStyle", workspace.settings().visualStyle());
        root.put("aspectRatio", workspace.settings().aspectRatio());
        root.put("episodeId", StringUtils.hasText(request.episodeId()) ? request.episodeId() : "all");
        workspace.scriptProject().episodes().stream()
                .filter(ep -> ep.id().equals(request.episodeId()))
                .findFirst()
                .ifPresent(ep -> root.put("episodeTitle", "第" + ep.episodeNumber() + "集：" + ep.title()));
        if (StringUtils.hasText(request.selectedShotId()) && mapping.idToRef().containsKey(request.selectedShotId())) {
            root.put("selectedShotRef", mapping.idToRef().get(request.selectedShotId()));
        }
        if (request.mentionedShotIds() != null && !request.mentionedShotIds().isEmpty()) {
            List<String> mentionedRefs = request.mentionedShotIds().stream()
                    .map(mapping.idToRef()::get).filter(StringUtils::hasText).toList();
            root.put("mentionedShotRefs", mentionedRefs);
        }
        int totalAssets = workspace.productionProgress() == null
                ? (workspace.assets() == null ? 0 : workspace.assets().size())
                : workspace.productionProgress().assetCount();
        int readyAssets = workspace.productionProgress() == null ? 0 : workspace.productionProgress().readyAssetCount();
        JSONObject assetSummary = new JSONObject();
        assetSummary.put("totalAssets", totalAssets);
        assetSummary.put("readyAssets", readyAssets);
        assetSummary.put("episodeLinkedAssetVersions", assetReadiness.episodeLinkedCount());
        assetSummary.put("episodeReadyAssetVersions", assetReadiness.episodeReadyCount());
        assetSummary.put("episodeGeneratingAssetVersions", assetReadiness.episodeGeneratingCount());
        assetSummary.put("episodeMissingAssetVersions", assetReadiness.episodeMissingCount());
        root.put("assetSummary", assetSummary);

        Map<String, ComicDramaDtos.PromptVersion> adoptedPrompts = latestAdoptedPrompts(workspace);
        Map<String, String> videoStatusByShot = latestVideoStatusByShot(workspace);
        JSONArray shotsArr = new JSONArray();
        mapping.refToShot().forEach((ref, shot) -> {
            JSONObject item = new JSONObject();
            item.put("shotRef", ref);
            item.put("shotNumber", shot.shotNumber());
            item.put("shotSize", shot.shotSize());
            item.put("cameraMovement", shot.cameraMovement());
            item.put("durationSeconds", shot.durationSeconds());
            item.put("visualDescription", shot.visualDescription());
            item.put("dialogueVoiceover", shot.dialogueVoiceover());
            item.put("lightingAtmosphere", shot.lightingAtmosphere());
            item.put("soundDescription", shot.soundDescription());
            item.put("videoStatus", videoStatusByShot.getOrDefault(shot.id(), "empty"));
            ComicDramaDtos.PromptVersion prompt = adoptedPrompts.get(shot.id());
            item.put("finalPrompt", prompt == null ? "" : ComicDramaPromptReferences.body(prompt));
            if (prompt != null && prompt.sourceSnapshot() != null) {
                String refInstructions = prompt.sourceSnapshot().getString("referenceInstructions");
                if (StringUtils.hasText(refInstructions)) {
                    item.put("referenceInstructions", refInstructions);
                }
            }

            List<String> shotVersionIds = shot.assetVersionIds() == null ? List.of() : shot.assetVersionIds();
            JSONArray assetsArr = new JSONArray();
            int missingCount = 0;
            int generatingCount = 0;
            for (String versionId : shotVersionIds) {
                AssetVersionInfo info = assetReadiness.byVersionId().get(versionId);
                if (info == null) {
                    continue;
                }
                if ("missing".equals(info.status())) {
                    missingCount++;
                } else if ("generating".equals(info.status())) {
                    generatingCount++;
                }
                JSONObject assetJson = new JSONObject();
                assetJson.put("type", info.type());
                assetJson.put("name", info.name());
                assetJson.put("status", info.status());
                assetsArr.add(assetJson);
            }
            String assetImageStatus = shotVersionIds.isEmpty() ? "none"
                    : missingCount == 0 && generatingCount == 0 ? "allReady"
                    : missingCount == 0 ? "generating" : "missing";
            item.put("assetImageStatus", assetImageStatus);
            item.put("missingAssetImageCount", missingCount);
            item.put("generatingAssetImageCount", generatingCount);
            item.put("assets", assetsArr);
            shotsArr.add(item);
        });
        root.put("shots", shotsArr);
        JSONArray historyArr = new JSONArray();
        int start = Math.max(0, history.size() - MAX_HISTORY_MESSAGES);
        for (int i = start; i < history.size(); i++) {
            AgentSessionHistoryMessage msg = history.get(i);
            JSONObject entry = new JSONObject();
            entry.put("role", msg.role());
            entry.put("text", msg.text());
            historyArr.add(entry);
        }
        root.put("recentHistory", historyArr);
        root.put("userMessage", request.message().trim());
        return root;
    }

    /** 基于工作区媒体任务与手动上传参考图，汇总当前分集关联资产版本的实时就绪状态。 */
    private AssetReadinessSnapshot buildAssetReadiness(
            ComicDramaDtos.Workspace workspace,
            ShotRefMapping mapping,
            List<ComicDramaDtos.AssetVersion> versions) {
        Set<String> readyVersionIds = new HashSet<>();
        Set<String> generatingVersionIds = new HashSet<>();
        List<ComicDramaDtos.MediaResult> mediaList = workspace.media() == null ? List.of() : workspace.media();
        for (ComicDramaDtos.MediaResult media : mediaList) {
            if (!"assetVersion".equals(media.targetType())) {
                continue;
            }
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
                if ("ready".equals(status)) {
                    episodeReadyIds.add(versionId);
                } else if ("generating".equals(status)) {
                    episodeGeneratingIds.add(versionId);
                } else {
                    episodeMissingIds.add(versionId);
                    shotMissing.add(versionId);
                }
                byVersionId.computeIfAbsent(versionId, id -> {
                    ComicDramaDtos.AssetVersion version = versionById.get(id);
                    ComicDramaDtos.Asset asset = version == null ? null : assetById.get(version.assetId());
                    String type = asset == null || !StringUtils.hasText(asset.assetType()) ? "asset" : asset.assetType();
                    String baseName = asset == null || !StringUtils.hasText(asset.name()) ? "未命名资产" : asset.name().trim();
                    return new AssetVersionInfo(id, type, baseName, status);
                });
            }
            missingByShot.put(shot.id(), shotMissing);
        }
        return new AssetReadinessSnapshot(
                byVersionId,
                missingByShot,
                byVersionId.size(),
                episodeReadyIds.size(),
                episodeGeneratingIds.size(),
                episodeMissingIds.size());
    }

    private boolean hasGeneratedImage(JSONObject resultData) {
        if (resultData == null) {
            return false;
        }
        if (hasImageLocation(resultData.getJSONObject("item"))) {
            return true;
        }
        JSONArray items = resultData.getJSONArray("items");
        return items != null && !items.isEmpty() && hasImageLocation(items.getJSONObject(0));
    }

    private boolean hasImageLocation(JSONObject item) {
        if (item == null) {
            return false;
        }
        return StringUtils.hasText(item.getString("storageKey")) || StringUtils.hasText(item.getString("url"));
    }

    private Map<String, ComicDramaDtos.PromptVersion> latestAdoptedPrompts(ComicDramaDtos.Workspace workspace) {
        Map<String, ComicDramaDtos.PromptVersion> map = new LinkedHashMap<>();
        for (ComicDramaDtos.PromptVersion version : workspace.promptVersions()) {
            if (!"adopted".equals(version.status())) {
                continue;
            }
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

    /** 批内镜头短序号映射。 */
    private record ShotRefMapping(Map<String, ComicDramaDtos.Shot> refToShot, Map<String, String> idToRef) {
    }

    /** 单个资产版本的实时生图状态。 */
    private record AssetVersionInfo(String id, String type, String name, String status) {
    }

    /** 当前分集关联资产版本的实时就绪快照。 */
    private record AssetReadinessSnapshot(
            Map<String, AssetVersionInfo> byVersionId,
            Map<String, List<String>> missingVersionIdsByShot,
            int episodeLinkedCount,
            int episodeReadyCount,
            int episodeGeneratingCount,
            int episodeMissingCount) {
    }
}
