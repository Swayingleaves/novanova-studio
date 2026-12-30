package com.novanovastudio.service;

import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.NovelAdaptationDtos;
import com.novanovastudio.repository.NovelAdaptationRepository;
import com.novanovastudio.repository.ScriptRepository;
import com.novanovastudio.security.CurrentUserProvider;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 剧本专用Agent编排、草稿持久化、改编一致性分析与独立积分计费服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-20 15:00
 */
@Slf4j
@Service
public class ScriptAgentService {

    /** 整项目AI调用允许的最大上下文字符数。 */
    private static final int MAXIMUM_CONTEXT_CHARACTERS = 120_000;

    /** 文本优化动作集合，动作目录由 {@link ScriptAiActions} 统一维护。 */
    private static final Set<String> TEXT_ACTIONS = Set.copyOf(ScriptAiActions.TEXT_OPTIMIZATIONS);

    /** 分析总结中禁止出现的单一百分比评分。 */
    private static final Pattern PERCENTAGE_SCORE = Pattern.compile("(?<!\\d)\\d{1,3}(?:\\.\\d+)?\\s*%");

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 文本模型解析工厂。 */
    private final AgentScopeModelFactory modelFactory;

    /** AgentScope Agent工厂。 */
    private final AgentScopeAgentFactory agentFactory;

    /** 服务端配置。 */
    private final NovanovaProperties properties;

    /** 积分服务。 */
    private final CreditService creditService;

    /** 剧本领域服务。 */
    private final ScriptService scriptService;

    /** Agent结构化返回校验器。 */
    private final Validator validator;

    /** 小说改编草稿来源仓储。 */
    private final NovelAdaptationRepository novelAdaptationRepository;

    /** 改编草稿与来源快照的原子写入事务。 */
    private final TransactionalOperator transactionalOperator;

    /** 技能提示词组装器（可选，单测无注入时跳过）。 */
    private final SkillPromptAssembler skillPromptAssembler;

    /** 剧本仓储（可选，用于读取 templateKey 对应的模板写作指引）。 */
    private final ScriptRepository scriptRepository;

    /** Spring 主构造器：注入技能组装器与剧本仓储。 */
    @Autowired
    public ScriptAgentService(CurrentUserProvider currentUserProvider,
                              AgentScopeModelFactory modelFactory,
                              AgentScopeAgentFactory agentFactory,
                              NovanovaProperties properties,
                              CreditService creditService,
                              ScriptService scriptService,
                              Validator validator,
                              NovelAdaptationRepository novelAdaptationRepository,
                              TransactionalOperator transactionalOperator,
                              SkillPromptAssembler skillPromptAssembler,
                              ScriptRepository scriptRepository) {
        this.currentUserProvider = currentUserProvider;
        this.modelFactory = modelFactory;
        this.agentFactory = agentFactory;
        this.properties = properties;
        this.creditService = creditService;
        this.scriptService = scriptService;
        this.validator = validator;
        this.novelAdaptationRepository = novelAdaptationRepository;
        this.transactionalOperator = transactionalOperator;
        this.skillPromptAssembler = skillPromptAssembler;
        this.scriptRepository = scriptRepository;
    }

    /** 兼容既有 9 参数单元测试构造调用。 */
    public ScriptAgentService(CurrentUserProvider currentUserProvider,
                              AgentScopeModelFactory modelFactory,
                              AgentScopeAgentFactory agentFactory,
                              NovanovaProperties properties,
                              CreditService creditService,
                              ScriptService scriptService,
                              Validator validator,
                              NovelAdaptationRepository novelAdaptationRepository,
                              TransactionalOperator transactionalOperator) {
        this(currentUserProvider, modelFactory, agentFactory, properties, creditService, scriptService,
                validator, novelAdaptationRepository, transactionalOperator, null, null);
    }

    /**
     * 为已预扣的全书生成单元复用剧本Agent和强类型结构化输出。
     * @param userId Long 发起用户
     * @param operationId String 持久化单元身份
     * @param modelValue String 文本模型
     * @param input Map<String,Object> 已校验容量的单元输入
     * @param resultType Class<T> 结构化结果类型
     * @param <T> 结果类型
     * @return Mono<T> 模型结果，保存及计费由工作流负责
     */
    public <T> Mono<T> callWholeBookUnit(Long userId, String operationId, String modelValue,
                                         Map<String, Object> input, Class<T> resultType) {
        return callWholeBookUnit(userId, operationId, modelValue, input, resultType,
                new TokenBillingContext(userId, "script", "全书改编生成", operationId, new TokenUsageAccumulator()));
    }

    /**
     * 复用剧本Agent与强类型结构化输出，并绑定调用方提供的 Token 实时计费上下文。
     *
     * @param userId Long 发起用户
     * @param operationId String 持久化单元身份
     * @param modelValue String 文本模型
     * @param input Map&lt;String,Object&gt; 已校验容量的单元输入
     * @param resultType Class&lt;T&gt; 结构化结果类型
     * @param billingContext TokenBillingContext Token 计费上下文
     * @param <T> 结果类型
     * @return Mono&lt;T&gt; 模型结果
     */
    public <T> Mono<T> callWholeBookUnit(Long userId, String operationId, String modelValue,
                                         Map<String, Object> input, Class<T> resultType,
                                         TokenBillingContext billingContext) {
        validateContextSize(input, "episode");
        return modelFactory.resolveBillableTextModel(modelValue, billingContext)
                .flatMap(model -> callAgent(userId, operationId, model, input, resultType));
    }

    /**
     * 工作流保存前复用正式草稿结构及引用校验。
     * @param data JSONObject 生成数据
     * @param targetType String 目标类型
     * @param targetId String 可选目标
     * @param snapshot ProjectSnapshot 校验基线
     * @return Mono<JSONObject> 已校验数据
     */
    public Mono<JSONObject> validateWholeBookDraft(JSONObject data, String targetType, String targetId,
                                                   ScriptDtos.ProjectSnapshot snapshot) {
        // 批量正文只能写入已规划的目标集，分集身份与时长以正式快照为准。
        if ("episode".equals(targetType) && data != null && data.get("episode") instanceof JSONObject episode) {
            ScriptDtos.EpisodeSummary target = findTargetEpisode(snapshot, targetType, targetId).episode();
            episode.put("id", target.id());
            episode.put("episodeNumber", target.episodeNumber());
            episode.put("sortOrder", target.sortOrder());
            episode.put("targetDurationSeconds", target.targetDurationSeconds());
            if (!StringUtils.hasText(episode.getString("completionStatus"))) {
                episode.put("completionStatus", target.completionStatus());
            }
        }
        return validateGeneratedDraft(new ScriptDtos.GeneratedDraft(data), targetType, targetType, targetId, snapshot);
    }

    /**
     * 复用剧本Agent结构化草稿扩展点，按选定事实生成改编草稿并保存来源快照。
     *
     * @param request 用户确认的改编阶段与设置
     * @param snapshot 当前正式剧本快照
     * @param facts 已确认事实及证据
     * @return 待人工审阅的剧本AI草稿
     */
    public Mono<ScriptDtos.AiDraft> generateAdaptationDraft(NovelAdaptationDtos.GenerateRequest request,
                                                              ScriptDtos.ProjectSnapshot snapshot,
                                                              List<NovelAdaptationDtos.Fact> facts) {
        return generateAdaptationDraft(request, snapshot, facts, false);
    }

    /**
     * 沿用结构化生成扩展点，流水线已预扣时不再按单次重复扣费。
     * @param request GenerateRequest 当前生成请求
     * @param snapshot ProjectSnapshot 正式项目快照
     * @param facts List&lt;Fact&gt; 本批事实
     * @param prepaid boolean 是否由一键任务整体预扣
     * @return Mono&lt;AiDraft&gt; 已持久化草稿
     */
    public Mono<ScriptDtos.AiDraft> generateAdaptationDraft(NovelAdaptationDtos.GenerateRequest request,
                                                          ScriptDtos.ProjectSnapshot snapshot,
                                                          List<NovelAdaptationDtos.Fact> facts, boolean prepaid) {
        return generateAdaptationDraft(request, snapshot, facts, prepaid, null);
    }

    /**
     * 保存模型产物时将草稿与任务归属一起提交，保证续跑检查点不会因进程退出丢失。
     * @param request GenerateRequest 当前生成请求
     * @param snapshot ProjectSnapshot 正式项目快照
     * @param facts List&lt;Fact&gt; 本批事实
     * @param prepaid boolean 是否由一键任务预扣
     * @param jobId String 所属任务标识，单次生成时为空
     * @return Mono&lt;AiDraft&gt; 已保存并关联任务的草稿
     */
    /**
     * 沿用结构化生成扩展点，按实际 Token 消耗实时扣费（支持传入外层任务的实扣累加回调）。
     *
     * @param request GenerateRequest 当前生成请求
     * @param snapshot ProjectSnapshot 正式项目快照
     * @param facts List&lt;Fact&gt; 本批事实
     * @param prepaid boolean 兼容参数，不再影响实时 Token 计费
     * @param jobId String 所属任务标识，单次生成时为空
     * @return Mono&lt;AiDraft&gt; 已保存并关联任务的草稿
     */
    public Mono<ScriptDtos.AiDraft> generateAdaptationDraft(NovelAdaptationDtos.GenerateRequest request,
                                                          ScriptDtos.ProjectSnapshot snapshot,
                                                          List<NovelAdaptationDtos.Fact> facts, boolean prepaid, String jobId) {
        return generateAdaptationDraft(request, snapshot, facts, prepaid, jobId, null);
    }

    /**
     * 沿用结构化生成扩展点，按实际 Token 消耗实时扣费并在生成后触发实扣金额回调。
     *
     * @param request GenerateRequest 当前生成请求
     * @param snapshot ProjectSnapshot 正式项目快照
     * @param facts List&lt;Fact&gt; 本批事实
     * @param prepaid boolean 兼容参数
     * @param jobId String 所属任务标识，单次生成时为空
     * @param onCharged java.util.function.Consumer&lt;BigDecimal&gt; 每次底层模型实扣后的回调
     * @return Mono&lt;AiDraft&gt; 已保存并关联任务的草稿
     */
    public Mono<ScriptDtos.AiDraft> generateAdaptationDraft(NovelAdaptationDtos.GenerateRequest request,
                                                          ScriptDtos.ProjectSnapshot snapshot,
                                                          List<NovelAdaptationDtos.Fact> facts, boolean prepaid,
                                                          String jobId, java.util.function.Consumer<BigDecimal> onCharged) {
        // 概览、人物与关系、世界观与地点、故事大纲四个阶段的目标类型与阶段同名，其余阶段沿用原有动作类型。
        String targetType = switch (request.stage()) {
            case "overview", "characters", "world", "outline" -> request.stage();
            case "episodes" -> "episodes";
            case "episode" -> "episode";
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的改编阶段");
        };
        String actionType = switch (request.stage()) {
            case "episodes" -> "episodePlan";
            case "episode" -> "episodeDraft";
            default -> request.stage();
        };
        String targetId = "episode".equals(targetType) ? request.episodeId() : null;
        JSONObject sourceData = scriptService.targetSnapshot(snapshot, targetType, targetId);
        Map<String, Object> context = adaptationContext(request, snapshot, facts);
        validateContextSize(context, targetType);
        int episodeSeconds = ScriptDurationBudget.clampEpisodeSeconds(request.settings().episodeDurationSeconds());
        String durationBudget = "episodes".equals(targetType)
                ? ScriptDurationBudget.episodePlanInstruction(episodeSeconds)
                : "episode".equals(targetType) ? ScriptDurationBudget.episodeBodyInstruction(episodeSeconds) : "";
        String instruction = "根据confirmedFacts中的已确认事实改编。形式=" + request.settings().format()
                + "；目标集数=" + request.settings().episodeCount()
                + "；单集秒数=" + episodeSeconds
                + "；节奏=" + request.settings().pacing()
                + "；改编程度=" + request.settings().adaptationLevel()
                + "。" + durationBudget
                + "不得把推测当作原文事实；正文块origin填original表示来自原著事实，填adapted表示AI新增的情节或对白；"
                + "正文内容里只写剧本本身，不要写【改编创作】之类的标记。"
                + "只生成当前阶段的结构化草稿，不改动当前项目中非目标内容。"
                + ("episode".equals(targetType)
                        ? "characters和locations是正式剧本的引用列表。场次characterIds和对白characterId只能使用characters中的id；"
                        + "场次locationId只能使用locations中的id，没有对应正式地点时留空。"
                        + "confirmedFacts中的id是故事知识库事实标识，不能作为人物或地点引用，也不能自行创建这些引用标识。" : "")
                // 全量入库时证据条数即重要性信号：次要条目只保留可核实的最少信息，避免模型为路人角色编造完整人设。
                + (Set.of("characters", "world").contains(targetType)
                        ? "证据少于3条的次要条目只填写名称、身份与简介，其余设定字段留空，不得编造。" : "");
        ScriptDtos.GenerateDraftRequest draftRequest = new ScriptDtos.GenerateDraftRequest(request.projectId(),
                request.expectedRevision(), actionType, targetType, targetId, instruction, request.model(), episodeSeconds);
        String operationId = UUID.randomUUID().toString();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        return currentUserProvider.currentUserId().flatMap(userId -> {
            TokenBillingContext billingContext = new TokenBillingContext(
                    userId, "script", "小说改编草稿生成", operationId, accumulator, onCharged);
            return modelFactory.resolveBillableTextModel(request.model(), billingContext)
                    .flatMap(model -> callDraftAgent(userId, operationId, model, draftRequest, context)
                            .doOnNext(generated -> ScriptDurationBudget.applyEpisodeDuration(
                                    generated == null ? null : generated.draftData(), targetType, episodeSeconds, true))
                            .flatMap(generated -> validateGeneratedDraft(generated, actionType, targetType, targetId, snapshot))
                            .flatMap(data -> {
                                Mono<ScriptDtos.AiDraft> save = scriptService.saveAiDraft(userId,
                                                request.projectId(), request.expectedRevision(),
                                                "novelAdaptation" + request.stage(), targetType, targetId,
                                                instruction, model.modelValue(), accumulator.totalConsumedCredits(), sourceData, data)
                                        .flatMap(draft -> novelAdaptationRepository.saveDraft(draft.id(),
                                                request.projectId(), request.stage(), request.settings(), facts)
                                                .then(jobId == null ? Mono.<Void>empty() : novelAdaptationRepository.attachJob(draft.id(), jobId))
                                                .thenReturn(draft.withTokenUsage(accumulator.snapshot())));
                                return novelAdaptationRepository.requireCurrentFacts(request.projectId(), facts)
                                        .then(transactionalOperator.transactional(save));
                            }));
        });
    }

    /**
     * 构建改编上下文，单集正文同时提供正式引用列表与事实设定，避免混淆两类标识。
     *
     * @param request GenerateRequest 当前改编阶段与目标分集
     * @param snapshot ProjectSnapshot 正式剧本完整快照
     * @param facts List&lt;Fact&gt; 本批故事事实及证据
     * @return Map&lt;String, Object&gt; 发送给模型的改编上下文
     */
    private Map<String, Object> adaptationContext(NovelAdaptationDtos.GenerateRequest request,
                                                  ScriptDtos.ProjectSnapshot snapshot,
                                                  List<NovelAdaptationDtos.Fact> facts) {
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("overview", snapshot.project().overview());
        context.put("outline", snapshot.project().outlineSections());
        context.put("episodes", snapshot.project().episodes());
        if ("episode".equals(request.stage())) {
            ScriptDtos.EpisodeDetail target = snapshot.episodeDetails().stream()
                    .filter(episode -> episode.episode().id().equals(request.episodeId())).findFirst().orElseThrow();
            context.put("targetEpisode", target);
            Set<String> coreCharacterIds = EpisodeWritingContextBuilder.recallCoreCharacterIds(
                    target, snapshot.project().characters(), Set.of());
            Set<String> coreLocationIds = EpisodeWritingContextBuilder.recallCoreLocationIds(
                    target, snapshot.project().locations(), Set.of());
            context.put("characters", EpisodeWritingContextBuilder.buildCharacterViews(
                    snapshot.project().characters(), coreCharacterIds));
            context.put("locations", EpisodeWritingContextBuilder.buildLocationViews(
                    snapshot.project().locations(), coreLocationIds));
            List<JSONObject> relations = EpisodeWritingContextBuilder.buildDisplayRelations(
                    snapshot.project().characterRelations(), snapshot.project().characters(), coreCharacterIds);
            if (!relations.isEmpty()) {
                context.put("characterRelations", relations);
            }
            JSONObject worldContext = EpisodeWritingContextBuilder.buildWorldContext(
                    snapshot.project().worldSetting(), snapshot.project().worldItems());
            if (!worldContext.isEmpty()) {
                context.put("worldContext", worldContext);
            }
            ScriptDtos.EpisodeSummary[] adjacent = EpisodeWritingContextBuilder.findAdjacentSummaries(
                    snapshot.project().episodes(), request.episodeId());
            ScriptDtos.EpisodeDetail previousDetail = adjacent[0] == null ? null
                    : snapshot.episodeDetails().stream()
                            .filter(ep -> ep.episode().id().equals(adjacent[0].id())).findFirst().orElse(null);
            JSONObject prevContext = EpisodeWritingContextBuilder.buildPreviousEpisodeContext(
                    adjacent[0], previousDetail, snapshot.project().characters(), snapshot.project().locations());
            if (prevContext != null) {
                context.put("previousEpisodeContext", prevContext);
            }
            JSONObject nextPreview = EpisodeWritingContextBuilder.buildNextEpisodePreview(adjacent[1]);
            if (nextPreview != null) {
                context.put("nextEpisodePreview", nextPreview);
            }
        }
        context.put("confirmedFacts", facts);
        context.put("adaptationSettings", request.settings());
        return context;
    }

    /**
     * 按用户明确确认的费用，对正式剧本与已确认事实执行深入一致性检查。
     *
     * @param request 模型、事实与项目修订号
     * @param snapshot 正式剧本快照
     * @param facts 已确认事实快照
     * @return 已保存的分析报告
     */
    public Mono<ScriptDtos.AnalysisReport> analyzeAdaptationConsistency(NovelAdaptationDtos.AnalyzeRequest request,
                                                                          ScriptDtos.ProjectSnapshot snapshot,
                                                                          List<NovelAdaptationDtos.Fact> facts) {
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("script", snapshot);
        context.put("confirmedFacts", facts);
        validateContextSize(context, "project");
        String operationId = UUID.randomUUID().toString();
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        return currentUserProvider.currentUserId().flatMap(userId -> {
            TokenBillingContext billingContext = new TokenBillingContext(
                    userId, "script", "小说改编深入一致性检查", operationId, accumulator);
            return modelFactory.resolveBillableTextModel(request.model(), billingContext)
                    .flatMap(model -> {
                        Map<String, Object> input = new LinkedHashMap<>();
                        input.put("requestType", "analysis");
                        input.put("scopeType", "project");
                        input.put("instruction", "对照confirmedFacts检查人物设定、关系、时间、地点及剧情因果。"
                                + "仅指出可定位且有依据的潜在冲突；改编创作不是自动错误，供用户人工判断。");
                        input.put("context", context);
                        return callAgent(userId, operationId, model, input, ScriptDtos.GeneratedAnalysis.class)
                                .map(generated -> validateAnalysis(generated, snapshot, "project", null))
                                .flatMap(generated -> novelAdaptationRepository.requireCurrentFacts(request.projectId(), facts)
                                        .then(scriptService.saveAnalysisReport(userId, request.projectId(), "project", null,
                                                model.modelValue(), accumulator.totalConsumedCredits(), request.expectedRevision(), generated))
                                        .map(report -> report.withTokenUsage(accumulator.snapshot())));
                    });
        });
    }

    /**
     * 生成待用户确认的结构化剧本草稿。
     *
     * @param request GenerateDraftRequest 剧本AI动作请求
     * @return Mono&lt;AiDraft&gt; 已持久化的待确认草稿
     */
    public Mono<ScriptDtos.AiDraft> generateDraft(ScriptDtos.GenerateDraftRequest request) {
        validateDraftRequest(request);
        return currentUserProvider.currentUserId().flatMap(userId -> scriptService
                .getSnapshotForUser(userId, request.projectId(), request.expectedRevision())
                .flatMap(snapshot -> enrichOutlineTemplateGuidance(userId, request.projectId(), request.targetType(),
                        buildContext(snapshot, request.targetType(), request.targetId()))
                        .flatMap(context -> Mono.deferContextual(reactorCtx -> {
                            validatePrerequisite(request.actionType(), snapshot);
                            JSONObject sourceData = scriptService.targetSnapshot(snapshot, request.targetType(), request.targetId());
                            validateContextSize(context, request.targetType());
                            ScriptDtos.EpisodeSummary targetEpisode = "episode".equals(request.targetType())
                                    ? findTargetEpisode(snapshot, "episode", request.targetId()).episode() : null;
                            int episodeSeconds = ScriptDurationBudget.resolveEpisodeSeconds(
                                    request.episodeDurationSeconds(), targetEpisode, snapshot.project().overview());
                            boolean forceDuration = request.episodeDurationSeconds() != null && request.episodeDurationSeconds() > 0;
                            ScriptDtos.GenerateDraftRequest effectiveRequest = withDurationBudgetInstruction(
                                    request, episodeSeconds);
                            String operationId = UUID.randomUUID().toString();
                            TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
                            TokenBillingContext billingContext = new TokenBillingContext(
                                    userId, "script", "剧本AI草稿生成", operationId, accumulator);
                            Mono<String> skillPromptMono = (skillPromptAssembler != null && request.skillIds() != null && !request.skillIds().isEmpty())
                                    ? skillPromptAssembler.resolve(userId, "script", request.skillIds(), false)
                                            .map(SkillPromptAssembler.ResolvedSkills::combinedSystemPrompt)
                                            .onErrorReturn("")
                                    : Mono.just("");
                            // 严格遵守不双倍扣费红线：先解析未绑定计费的基础模型，Attempt #1 绑定计费，
                            // 仅当触发 ScriptQualityGate 致命硬伤重试时使用未绑定计费的 baseSelection 执行 Attempt #2。
                            return Mono.zip(modelFactory.resolveTextModel(request.model()), skillPromptMono)
                                    .flatMap(tuple -> {
                                        AgentScopeModelFactory.TextModelSelection baseSelection = tuple.getT1();
                                        String skillPrompt = tuple.getT2();
                                        AgentScopeModelFactory.TextModelSelection billableSelection =
                                                modelFactory.bindBilling(baseSelection, billingContext, reactorCtx);
                                        return callAndValidateWithFreeRetry(userId, operationId, baseSelection,
                                                billableSelection, effectiveRequest, context, snapshot,
                                                episodeSeconds, forceDuration, skillPrompt)
                                                .flatMap(draftData -> scriptService.saveAiDraft(userId, request.projectId(),
                                                        request.expectedRevision(), request.actionType(), request.targetType(),
                                                        request.targetId(), effectiveRequest.instruction(),
                                                        baseSelection.modelValue(), accumulator.totalConsumedCredits(),
                                                        sourceData, draftData)
                                                        .map(draft -> draft.withTokenUsage(accumulator.snapshot())));
                                    });
                        }))));
    }

    /** 若大纲生成且项目来源于模板，将模板写作指引注入上下文。 */
    private Mono<Object> enrichOutlineTemplateGuidance(Long userId, String projectId, String targetType, Object context) {
        if (!"outline".equals(targetType) || scriptRepository == null) {
            return Mono.just(context);
        }
        return scriptRepository.getProject(userId, projectId)
                .filter(record -> StringUtils.hasText(record.templateKey()))
                .flatMap(record -> scriptRepository.listTemplateSections(record.templateKey()).collectList()
                        .map(sections -> {
                            List<JSONObject> guides = sections.stream()
                                    .filter(section -> StringUtils.hasText(section.guidance()))
                                    .map(section -> JSONObject.of("title", section.title(),
                                            "sectionType", section.sectionType(),
                                            "guidance", section.guidance()))
                                    .toList();
                            if (guides.isEmpty()) {
                                return context;
                            }
                            Map<String, Object> enriched = new LinkedHashMap<>();
                            enriched.put("projectSnapshot", context);
                            enriched.put("templateGuidance", guides);
                            return (Object) enriched;
                        }))
                .defaultIfEmpty(context);
    }

    /** 执行首次计费生成与最多 1 次免费质检重试（严禁因模型未过质检而双倍扣用户积分）。 */
    private Mono<JSONObject> callAndValidateWithFreeRetry(Long userId, String operationId,
                                                          AgentScopeModelFactory.TextModelSelection baseSelection,
                                                          AgentScopeModelFactory.TextModelSelection billableSelection,
                                                          ScriptDtos.GenerateDraftRequest request,
                                                          Object context,
                                                          ScriptDtos.ProjectSnapshot snapshot,
                                                          int episodeSeconds, boolean forceDuration,
                                                          String skillPrompt) {
        String contentType = snapshot.project().overview() == null ? "" : snapshot.project().overview().contentType();
        return callDraftAgent(userId, operationId, billableSelection, request, context, skillPrompt)
                .doOnNext(generated -> {
                    if (Set.of("episodePlan", "episodeDraft").contains(request.actionType())) {
                        ScriptDurationBudget.applyEpisodeDuration(
                                generated == null ? null : generated.draftData(),
                                request.targetType(), episodeSeconds, forceDuration);
                    }
                })
                .flatMap(generated -> validateGeneratedDraft(generated, request.actionType(),
                        request.targetType(), request.targetId(), snapshot, request.targetEpisodeCount()))
                .flatMap(firstDraft -> {
                    ScriptQualityGate.Report report = ScriptQualityGate.inspect(
                            firstDraft, request.actionType(), request.targetType(), contentType, episodeSeconds);
                    if (!report.warnings().isEmpty()) {
                        log.info("剧本草稿可拍性与工艺提醒: operationId={}, actionType={}, warnings={}",
                                operationId, request.actionType(), report.warnings());
                    }
                    if (!report.requiresRetry()) {
                        return Mono.just(firstDraft);
                    }
                    String retryHint = report.buildRetryHint();
                    log.warn("剧本草稿触发致命质检硬伤，使用未计费基础模型免费重试1次: operationId={}, actionType={}, qualityRetryFree=true, issues={}",
                            operationId, request.actionType(), report.hardIssues());
                    ScriptDtos.GenerateDraftRequest retryRequest = new ScriptDtos.GenerateDraftRequest(
                            request.projectId(), request.expectedRevision(), request.actionType(),
                            request.targetType(), request.targetId(),
                            (request.instruction() == null ? "" : request.instruction() + "\n\n") + retryHint,
                            request.model(), request.episodeDurationSeconds(), request.targetEpisodeCount(),
                            request.skillIds());
                    return callDraftAgent(userId, operationId + ":qretry", baseSelection, retryRequest, context, skillPrompt)
                            .doOnNext(generated -> {
                                if (Set.of("episodePlan", "episodeDraft").contains(request.actionType())) {
                                    ScriptDurationBudget.applyEpisodeDuration(
                                            generated == null ? null : generated.draftData(),
                                            request.targetType(), episodeSeconds, forceDuration);
                                }
                            })
                            .flatMap(generated -> validateGeneratedDraft(generated, request.actionType(),
                                    request.targetType(), request.targetId(), snapshot, request.targetEpisodeCount()))
                            .onErrorResume(retryError -> {
                                log.warn("剧本草稿免费质检重试失败，保留首次已通过结构校验的草稿: operationId={}, reason={}",
                                        operationId, retryError.getMessage());
                                return Mono.just(firstDraft);
                            });
                });
    }

    /**
     * 为分集规划与单集正文动作追加单集时长与场次篇幅预算说明。
     *
     * @param request 原始草稿生成请求
     * @param episodeSeconds 本次采用的单集目标秒数
     * @return 追加了时长预算的草稿请求
     */
    private ScriptDtos.GenerateDraftRequest withDurationBudgetInstruction(
            ScriptDtos.GenerateDraftRequest request, int episodeSeconds) {
        String budget = switch (request.actionType()) {
            case "episodePlan" -> ScriptDurationBudget.episodePlanInstruction(episodeSeconds, request.targetEpisodeCount());
            case "episodeDraft" -> ScriptDurationBudget.episodeBodyInstruction(episodeSeconds);
            default -> "";
        };
        if (budget.isEmpty()) {
            return request;
        }
        String userInstruction = request.instruction() == null ? "" : request.instruction().trim();
        String merged = userInstruction.isEmpty() ? budget : budget + "\n用户补充要求：" + userInstruction;
        return new ScriptDtos.GenerateDraftRequest(request.projectId(), request.expectedRevision(),
                request.actionType(), request.targetType(), request.targetId(), merged, request.model(),
                episodeSeconds, request.targetEpisodeCount(), request.skillIds());
    }

    /**
     * 应用用户确认并编辑后的AI草稿。
     *
     * @param request ApplyAiDraftRequest 草稿应用请求
     * @return Mono&lt;MutationResult&gt; 应用后的项目修订信息
     */
    public Mono<ScriptDtos.MutationResult> applyAiDraft(ScriptDtos.ApplyAiDraftRequest request) {
        return scriptService.applyAiDraft(request);
    }

    /**
     * 调用剧本Agent生成结构化草稿。
     *
     * @param userId Long 当前用户ID
     * @param operationId String 稳定操作标识
     * @param model TextModelSelection 已解析文本模型
     * @param request GenerateDraftRequest AI动作请求
     * @param context Object 服务端读取的正式剧本上下文
     * @return Mono&lt;GeneratedDraft&gt; Agent结构化结果
     */
    private Mono<ScriptDtos.GeneratedDraft> callDraftAgent(Long userId, String operationId,
                                                            AgentScopeModelFactory.TextModelSelection model,
                                                            ScriptDtos.GenerateDraftRequest request, Object context) {
        return callDraftAgent(userId, operationId, model, request, context, "");
    }

    private Mono<ScriptDtos.GeneratedDraft> callDraftAgent(Long userId, String operationId,
                                                            AgentScopeModelFactory.TextModelSelection model,
                                                            ScriptDtos.GenerateDraftRequest request, Object context,
                                                            String skillPrompt) {
        ScriptDraftReferences references = Set.of("episode", "scene", "block").contains(request.targetType())
                ? new ScriptDraftReferences(context) : null;
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("requestType", "draft");
        input.put("actionType", request.actionType());
        input.put("targetType", request.targetType());
        input.put("targetId", request.targetId());
        input.put("instruction", request.instruction());
        if (request.targetEpisodeCount() != null && request.targetEpisodeCount() > 0) {
            input.put("targetEpisodeCount", request.targetEpisodeCount());
        }
        input.put("context", references == null ? context : references.context());
        if (references != null) {
            input.put("referenceRules", ScriptDraftReferences.REFERENCE_RULES);
        }
        String actionType = request.actionType();
        String targetType = request.targetType();
        if ("storyDirections".equals(actionType)) {
            return callAgent(userId, operationId, model, input, ScriptDtos.GeneratedStoryDirectionDraft.class,
                    actionType, targetType, skillPrompt)
                    .map(generated -> new ScriptDtos.GeneratedDraft(
                            JSON.parseObject(JSON.toJSONString(generated.draftData()))));
        }
        Mono<ScriptDtos.GeneratedDraft> generatedDraft = switch (targetType) {
            case "overview" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedOverviewDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "outline" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedOutlineDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "characters" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedCharacterDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "world" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedWorldDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "episodes" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedEpisodePlanDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "episode" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedEpisodeDetailDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "scene" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedSceneDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            case "block" -> callAgent(userId, operationId, model, input, ScriptDtos.GeneratedScriptBlockDraft.class,
                    actionType, targetType, skillPrompt).map(generated -> generatedDraft(generated.draftData()));
            default -> Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "不支持的剧本草稿目标类型"));
        };
        return references == null ? generatedDraft : generatedDraft.map(references::restore);
    }

    /**
     * 将强类型Agent草稿还原为统一的草稿JSON。
     *
     * @param draftData Object 强类型草稿数据
     * @return GeneratedDraft 统一草稿结果
     */
    private ScriptDtos.GeneratedDraft generatedDraft(Object draftData) {
        return new ScriptDtos.GeneratedDraft(JSON.parseObject(JSON.toJSONString(draftData)));
    }

    /**
     * 使用固定剧本Agent执行结构化调用。
     *
     * @param userId Long 当前用户ID
     * @param operationId String 稳定操作标识
     * @param model TextModelSelection 已解析文本模型
     * @param input Map&lt;String, Object&gt; Agent输入
     * @param resultType Class&lt;T&gt; 结构化返回类型
     * @param <T> 结构化结果类型
     * @return Mono&lt;T&gt; 结构化结果
     */
    private <T> Mono<T> callAgent(Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
                                  Map<String, Object> input, Class<T> resultType) {
        String actionType = input.get("actionType") instanceof String s ? s : "";
        String targetType = input.get("targetType") instanceof String s ? s : "";
        return callAgent(userId, operationId, model, input, resultType, actionType, targetType, "");
    }

    private <T> Mono<T> callAgent(Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
                                  Map<String, Object> input, Class<T> resultType,
                                  String actionType, String targetType, String skillPrompt) {
        return Mono.defer(() -> {
                    ReActAgent agent = createSpecializedScriptAgent(model.agentModel(), actionType, targetType, skillPrompt);
                    String requestBody = JSON.toJSONString(input);
                    log.info("剧本Agent请求AI: operationId={}, userId={}, model={}, agent={}, resultType={}, requestChars={}",
                            operationId, userId, model.modelValue(), agent.getName(), resultType.getSimpleName(), requestBody.length());
                    return agent.call(requestBody, resultType, RuntimeContext.builder()
                                    .sessionId("script:" + operationId).userId(String.valueOf(userId)).build())
                            .timeout(Duration.ofSeconds(properties.timeoutSettings().scriptAgentTimeoutSeconds()))
                            .map(message -> {
                                if (message.hasStructuredData()) {
                                    return message.getStructuredData(resultType);
                                }
                                // 纯 JSON 文本兜底解析（兼容偶发未走结构化工具调用的模型）
                                T fallback = parseFallbackJson(message.getTextContent(), resultType);
                                if (fallback != null) {
                                    log.warn("剧本Agent使用纯JSON文本兜底解析成功: operationId={}, model={}, resultType={}",
                                            operationId, model.modelValue(), resultType.getSimpleName());
                                    return fallback;
                                }
                                String responseText = message.getTextContent();
                                log.error("剧本Agent未提交结构化结果：操作标识={}，模型={}，结果类型={}，正文字符数={}",
                                        operationId, model.modelValue(), resultType.getSimpleName(),
                                        responseText == null ? 0 : responseText.length());
                                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                        "剧本Agent未返回结构化结果，请重试");
                            })
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    "剧本Agent未返回结构化结果")))
                            .doFinally(signal -> agent.close());
                })
                .onErrorMap(exception -> exception instanceof BusinessException
                        ? exception
                        : new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                        "剧本Agent调用失败：" + errorMessage(exception)));
    }

    /** 按动作与目标类型路由至对应的编剧角色 Agent。 */
    private ReActAgent createSpecializedScriptAgent(io.agentscope.core.model.Model model,
                                                    String actionType, String targetType, String skillPrompt) {
        if (ScriptActionPromptCatalog.isRefinerAction(actionType)) {
            return agentFactory.scriptRefinerAgent(model, ScriptActionPromptCatalog.refinerGuide(actionType), skillPrompt);
        }
        if ("characters".equals(targetType) || "characters".equals(actionType)) {
            return agentFactory.scriptCharacterAgent(model, ScriptActionPromptCatalog.CHARACTER_CRAFT, skillPrompt);
        }
        if ("episode".equals(targetType) || "episodeDraft".equals(actionType) || "body".equals(actionType)) {
            return agentFactory.scriptWriterAgent(model, ScriptActionPromptCatalog.WRITER_CRAFT, skillPrompt);
        }
        if (Set.of("overview", "outline", "world", "episodes").contains(targetType)
                || Set.of("storyDirections", "strategy", "assignment", "episodePlan").contains(actionType)) {
            return agentFactory.scriptArchitectAgent(model, ScriptActionPromptCatalog.ARCHITECT_CRAFT, skillPrompt);
        }
        return agentFactory.scriptAgent(model);
    }

    /** 尝试从纯文本或 Markdown 代码块中兜底解析 JSON 结构化结果。 */
    private <T> T parseFallbackJson(String rawText, Class<T> resultType) {
        if (!StringUtils.hasText(rawText)) {
            return null;
        }
        String trimmed = rawText.trim();
        int start = trimmed.indexOf('{');
        int end = trimmed.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return null;
        }
        try {
            return JSON.parseObject(trimmed.substring(start, end + 1), resultType);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /**
     * 校验草稿动作、目标类型和必需目标标识。
     *
     * @param request GenerateDraftRequest 草稿生成请求
     * @return void 无返回值
     */
    private void validateDraftRequest(ScriptDtos.GenerateDraftRequest request) {
        Map<String, String> fixedTargets = Map.of(
                "storyDirections", "overview", "outline", "outline", "characters", "characters",
                "world", "world", "episodePlan", "episodes", "episodeDraft", "episode");
        String expectedTarget = fixedTargets.get(request.actionType());
        if (expectedTarget != null && !expectedTarget.equals(request.targetType())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "AI动作与目标类型不匹配");
        }
        if (expectedTarget == null && (!TEXT_ACTIONS.contains(request.actionType())
                || !Set.of("episode", "scene", "block").contains(request.targetType()))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的剧本AI动作或目标类型");
        }
        if (Set.of("episode", "scene", "block").contains(request.targetType())
                && !StringUtils.hasText(request.targetId())) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, "当前AI动作必须指定目标内容");
        }
    }

    /**
     * 校验AI动作的创作阶段前置条件。
     *
     * @param actionType String AI动作类型
     * @param snapshot ProjectSnapshot 当前项目快照
     * @return void 无返回值
     */
    private void validatePrerequisite(String actionType, ScriptDtos.ProjectSnapshot snapshot) {
        ScriptDtos.ProjectOverview overview = snapshot.project().overview();
        if ("storyDirections".equals(actionType) && !StringUtils.hasText(overview.logline())
                && !StringUtils.hasText(overview.synopsis())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "请先在故事概览中填写一句话创意或故事简介，再生成候选故事方向");
        }
        if ("outline".equals(actionType) && !StringUtils.hasText(overview.logline())
                && !StringUtils.hasText(overview.synopsis())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "请先补充一句话创意或故事简介，再生成故事大纲");
        }
        if (Set.of("characters", "world", "episodePlan", "episodeDraft").contains(actionType)
                && (snapshot.project().outlineSections().isEmpty()
                || snapshot.project().outlineSections().stream()
                .anyMatch(section -> !StringUtils.hasText(section.content())))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "请先完成故事大纲，再继续当前AI动作");
        }
    }

    /**
     * 构建草稿生成上下文；局部动作只携带必要设定与目标单集。
     *
     * @param snapshot ProjectSnapshot 完整项目快照
     * @param targetType String 目标类型
     * @param targetId String 目标标识
     * @return Object Agent上下文
     */
    private Object buildContext(ScriptDtos.ProjectSnapshot snapshot, String targetType, String targetId) {
        ScriptDtos.ProjectDetail full = snapshot.project();
        if (Set.of("overview", "outline", "characters", "world", "episodes").contains(targetType)) {
            // 项目级草稿生成不携带全部分集正文，并按动作裁剪无关大集合，避免长篇改编项目撑爆上下文。
            ScriptDtos.ProjectDetail compact = new ScriptDtos.ProjectDetail(
                    full.id(), full.sourceType(), full.overview(),
                    "overview".equals(targetType) ? List.of() : full.outlineSections(),
                    Set.of("outline", "characters", "episodes").contains(targetType) ? full.storyEvents() : List.of(),
                    "overview".equals(targetType) || "world".equals(targetType) ? List.of() : full.characters(),
                    "characters".equals(targetType) ? full.characterRelations() : List.of(),
                    full.worldSetting(),
                    "world".equals(targetType) ? full.worldItems() : List.of(),
                    Set.of("outline", "world", "episodes").contains(targetType) ? full.locations() : List.of(),
                    "overview".equals(targetType) ? List.of() : full.episodes(),
                    full.stage(), full.completionRate(), full.productionStarted(),
                    full.revision(), full.createdAt(), full.updatedAt(), full.coverUrl(), full.importMode());
            return new ScriptDtos.ProjectSnapshot(compact, List.of());
        }
        ScriptDtos.EpisodeDetail episode = findTargetEpisode(snapshot, targetType, targetId);
        Set<String> coreCharacterIds = EpisodeWritingContextBuilder.recallCoreCharacterIds(
                episode, full.characters(), Set.of());
        Set<String> coreLocationIds = EpisodeWritingContextBuilder.recallCoreLocationIds(
                episode, full.locations(), Set.of());
        List<JSONObject> relations = EpisodeWritingContextBuilder.buildDisplayRelations(
                full.characterRelations(), full.characters(), coreCharacterIds);
        JSONObject worldContext = EpisodeWritingContextBuilder.buildWorldContext(full.worldSetting(), full.worldItems());
        ScriptDtos.EpisodeSummary[] adjacent = EpisodeWritingContextBuilder.findAdjacentSummaries(
                full.episodes(), episode.episode().id());
        ScriptDtos.EpisodeDetail previousDetail = adjacent[0] == null ? null
                : snapshot.episodeDetails().stream()
                        .filter(item -> item.episode().id().equals(adjacent[0].id())).findFirst().orElse(null);
        JSONObject prevContext = EpisodeWritingContextBuilder.buildPreviousEpisodeContext(
                adjacent[0], previousDetail, full.characters(), full.locations());
        JSONObject nextPreview = EpisodeWritingContextBuilder.buildNextEpisodePreview(adjacent[1]);

        Map<String, Object> context = new LinkedHashMap<>();
        // 统一在 project.characters / project.locations 上展开核心表演卡（未召回实体仍仅含 id+name），
        // 由 ScriptDraftReferences 统一翻译为唯一短序号体系，避免同时暴露 UUID 与 character1。
        Map<String, Object> projectView = new LinkedHashMap<>();
        projectView.put("id", full.id());
        projectView.put("sourceType", full.sourceType());
        projectView.put("overview", full.overview());
        projectView.put("outlineSections", full.outlineSections());
        projectView.put("storyEvents", List.of());
        projectView.put("characters", EpisodeWritingContextBuilder.buildCharacterViews(full.characters(), coreCharacterIds));
        projectView.put("characterRelations", List.of());
        projectView.put("worldSetting", full.worldSetting());
        projectView.put("worldItems", List.of());
        projectView.put("locations", EpisodeWritingContextBuilder.buildLocationViews(full.locations(), coreLocationIds));
        projectView.put("episodes", full.episodes());
        projectView.put("stage", full.stage());
        projectView.put("completionRate", full.completionRate());
        projectView.put("productionStarted", full.productionStarted());
        projectView.put("revision", full.revision());
        projectView.put("createdAt", full.createdAt());
        projectView.put("updatedAt", full.updatedAt());
        projectView.put("coverUrl", full.coverUrl());
        projectView.put("importMode", full.importMode());
        context.put("project", projectView);
        if (!relations.isEmpty()) {
            context.put("characterRelations", relations);
        }
        if (!worldContext.isEmpty()) {
            context.put("worldContext", worldContext);
        }
        if (prevContext != null) {
            context.put("previousEpisodeContext", prevContext);
        }
        if (nextPreview != null) {
            context.put("nextEpisodePreview", nextPreview);
        }
        context.put("episode", episode);
        context.put("target", scriptService.targetSnapshot(snapshot, targetType, targetId));
        return context;
    }

    /**
     * 查找局部目标所在分集。
     *
     * @param snapshot ProjectSnapshot 完整项目快照
     * @param targetType String 目标类型
     * @param targetId String 目标标识
     * @return EpisodeDetail 目标所在分集
     */
    private ScriptDtos.EpisodeDetail findTargetEpisode(ScriptDtos.ProjectSnapshot snapshot, String targetType, String targetId) {
        return snapshot.episodeDetails().stream().filter(episode -> switch (targetType) {
            case "episode" -> episode.episode().id().equals(targetId);
            case "scene" -> episode.scenes().stream().anyMatch(scene -> scene.id().equals(targetId));
            case "block" -> episode.scenes().stream().anyMatch(scene -> scene.blocks().stream()
                    .anyMatch(block -> block.id().equals(targetId)));
            default -> false;
        }).findFirst().orElseThrow(() -> new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "AI目标内容不存在"));
    }

    /**
     * 校验上下文长度，禁止整项目调用静默截断。
     *
     * @param context Object Agent上下文
     * @param scopeType String 目标或分析范围
     * @return void 无返回值
     */
    private void validateContextSize(Object context, String scopeType) {
        int length = JSON.toJSONString(context).length();
        if (length <= MAXIMUM_CONTEXT_CHARACTERS) return;
        String suggestion;
        if (Set.of("episode", "scene", "block").contains(scopeType)) {
            suggestion = "请缩小目标正文内容后重试";
        } else if (Set.of("overview", "outline", "characters", "world", "episodes").contains(scopeType)) {
            suggestion = "请精简当前项目设定或相关条目内容后重试";
        } else {
            suggestion = "请改为选择单集执行AI操作";
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID,
                "当前剧本上下文已超过120,000字符，系统不会静默截断，" + suggestion);
    }

    /**
     * 校验Agent草稿结构与目标标识。
     *
     * @param generated GeneratedDraft Agent返回草稿
     * @param actionType String AI动作类型
     * @param targetType String 目标类型
     * @param targetId String 目标标识
     * @param snapshot ProjectSnapshot 当前正式项目快照
     * @return Mono&lt;JSONObject&gt; 已通过基础结构校验的草稿数据
     */
    private Mono<JSONObject> validateGeneratedDraft(ScriptDtos.GeneratedDraft generated, String actionType,
                                                      String targetType, String targetId,
                                                      ScriptDtos.ProjectSnapshot snapshot) {
        return validateGeneratedDraft(generated, actionType, targetType, targetId, snapshot, null);
    }

    /**
     * 校验Agent生成的结构化草稿，分集规划支持按期望集数强校验。
     *
     * @param generated Agent返回的原始草稿
     * @param actionType 动作类型
     * @param targetType 目标类型
     * @param targetId 目标标识
     * @param snapshot 当前项目快照
     * @param expectedEpisodeCount 期望分集数，可为空
     * @return 校验通过的草稿JSON
     */
    private Mono<JSONObject> validateGeneratedDraft(ScriptDtos.GeneratedDraft generated, String actionType,
                                                      String targetType, String targetId,
                                                      ScriptDtos.ProjectSnapshot snapshot,
                                                      Integer expectedEpisodeCount) {
        if (generated == null || generated.draftData() == null || generated.draftData().isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "剧本Agent未生成有效草稿"));
        }
        JSONObject draft = generated.draftData();
        try {
            switch (targetType) {
                case "overview" -> validateOverviewDraft(draft, actionType);
                case "outline" -> validateOutlineDraft(ScriptStructuredDraftParser.parseOutlineDraft(draft), snapshot);
                case "characters" -> validateCharacterDraft(ScriptStructuredDraftParser.parseCharacterDraft(draft));
                case "world" -> validateWorldDraft(ScriptStructuredDraftParser.parseWorldDraft(draft));
                case "episodes" -> {
                    prepareEpisodePlanDraft(draft);
                    validateEpisodePlanDraft(ScriptStructuredDraftParser.parseEpisodePlanDraft(draft),
                            expectedEpisodeCount);
                }
                case "episode" -> {
                    overwriteEpisodeFixedIdentity(draft, targetId, snapshot);
                    prepareEpisodeScenes(draft, snapshot);
                    validateEpisodeDetail(ScriptStructuredDraftParser.parseEpisodeDetail(draft), targetId, snapshot);
                }
                case "scene" -> {
                    overwriteSceneFixedIdentity(draft, targetId, snapshot);
                    syncDialogueCharactersIntoScene(draft, formalCharacterIds(snapshot));
                    validateScene(ScriptStructuredDraftParser.parseScene(draft), targetId, snapshot);
                }
                case "block" -> {
                    overwriteBlockFixedIdentity(draft, targetId, snapshot);
                    clearNonDialogueCharacterId(draft);
                    validateBlock(ScriptStructuredDraftParser.parseScriptBlock(draft), targetId, snapshot);
                }
                default -> throw invalidAgentResult("剧本Agent返回了不支持的目标类型");
            }
        } catch (RuntimeException exception) {
            if (exception instanceof BusinessException businessException) {
                log.warn("剧本Agent草稿结构校验失败: actionType={}, targetType={}, targetId={}, structure={}, reason={}",
                        actionType, targetType, targetId, describeDraftStructure(draft), businessException.getMessage());
                return Mono.error(businessException);
            }
            if (exception instanceof ScriptStructuredDraftParser.DraftStructureException structureException) {
                log.warn("剧本Agent草稿字段结构不合法: actionType={}, targetType={}, targetId={}, structure={}, reason={}",
                        actionType, targetType, targetId, describeDraftStructure(draft), structureException.getMessage());
                return Mono.error(invalidAgentResult("剧本Agent返回结构不合法：" + structureException.getMessage()));
            }
            log.warn("剧本Agent草稿结构解析失败: actionType={}, targetType={}, targetId={}, structure={}, exceptionType={}",
                    actionType, targetType, targetId, describeDraftStructure(draft), exception.getClass().getSimpleName());
            return Mono.error(invalidAgentResult("剧本Agent返回的草稿结构无法解析"));
        }
        return Mono.just(draft);
    }

    /**
     * 校验故事方向或故事概览草稿。
     *
     * @param draft Agent返回的JSON草稿
     * @param actionType AI动作类型
     * @return void 无返回值
     */
    private void validateOverviewDraft(JSONObject draft, String actionType) {
        if ("storyDirections".equals(actionType)) {
            ScriptDtos.StoryDirectionDraft directions = validateBean(
                    ScriptStructuredDraftParser.parseStoryDirectionDraft(draft));
            requireAgentResult(directions.selectedIndex() < directions.candidates().size(), "剧本Agent返回了无效的候选方向索引");
            return;
        }
        validateBean(draft.toJavaObject(ScriptDtos.ProjectOverview.class));
    }

    /**
     * 校验大纲草稿结构、排序和引用。
     *
     * @param draft 大纲草稿
     * @param snapshot 当前项目快照
     * @return void 无返回值
     */
    private void validateOutlineDraft(ScriptDtos.OutlineDraft draft, ScriptDtos.ProjectSnapshot snapshot) {
        requireAgentResult(draft != null && draft.sections() != null && draft.events() != null, "剧本Agent返回的大纲结构不完整");
        draft.sections().forEach(this::validateBean);
        draft.events().forEach(this::validateBean);
        validateContinuousOrder(draft.sections().stream().map(ScriptDtos.OutlineSection::sortOrder).toList(), "大纲结构段");
        validateContinuousOrder(draft.events().stream().map(ScriptDtos.StoryEvent::sortOrder).toList(), "故事事件");
        Set<String> sectionIds = Set.copyOf(draft.sections().stream().map(ScriptDtos.OutlineSection::id).toList());
        requireAgentResult(sectionIds.size() == draft.sections().size(), "剧本Agent返回了重复的大纲结构段标识");
        requireAgentResult(Set.copyOf(draft.events().stream().map(ScriptDtos.StoryEvent::id).toList()).size()
                == draft.events().size(), "剧本Agent返回了重复的故事事件标识");
        Set<String> episodeIds = snapshot.project().episodes().stream().map(ScriptDtos.EpisodeSummary::id)
                .collect(java.util.stream.Collectors.toSet());
        Map<String, String> sceneParentIds = snapshot.episodeDetails().stream().flatMap(episode -> episode.scenes().stream()
                        .map(scene -> Map.entry(scene.id(), episode.episode().id())))
                .collect(java.util.stream.Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        draft.events().forEach(event -> {
            requireAgentResult(!StringUtils.hasText(event.outlineSectionId())
                    || sectionIds.contains(event.outlineSectionId()), "剧本Agent返回了不存在的大纲结构段引用");
            requireAgentResult(!StringUtils.hasText(event.episodeId()) || episodeIds.contains(event.episodeId()),
                    "剧本Agent返回了不存在的分集引用");
            String parentEpisodeId = StringUtils.hasText(event.sceneId()) ? sceneParentIds.get(event.sceneId()) : null;
            requireAgentResult(!StringUtils.hasText(event.sceneId()) || parentEpisodeId != null
                    && (!StringUtils.hasText(event.episodeId()) || parentEpisodeId.equals(event.episodeId())),
                    "剧本Agent返回了不存在或不属于对应分集的场次引用");
        });
    }

    /**
     * 校验人物草稿结构、排序和关系引用。
     *
     * @param draft 人物草稿
     * @return void 无返回值
     */
    private void validateCharacterDraft(ScriptDtos.CharacterDraft draft) {
        requireAgentResult(draft != null && draft.characters() != null && draft.relations() != null, "剧本Agent返回的人物结构不完整");
        draft.characters().forEach(this::validateBean);
        draft.relations().forEach(this::validateBean);
        validateContinuousOrder(draft.characters().stream().map(ScriptDtos.Character::sortOrder).toList(), "人物");
        validateContinuousOrder(draft.relations().stream().map(ScriptDtos.CharacterRelation::sortOrder).toList(), "人物关系");
        Set<String> characterIds = Set.copyOf(draft.characters().stream().map(ScriptDtos.Character::id).toList());
        requireAgentResult(characterIds.size() == draft.characters().size(), "剧本Agent返回了重复的人物标识");
        requireAgentResult(Set.copyOf(draft.relations().stream().map(ScriptDtos.CharacterRelation::id).toList()).size()
                == draft.relations().size(), "剧本Agent返回了重复的人物关系标识");
        draft.relations().forEach(relation -> requireAgentResult(characterIds.contains(relation.sourceCharacterId())
                && characterIds.contains(relation.targetCharacterId())
                && !relation.sourceCharacterId().equals(relation.targetCharacterId()), "剧本Agent返回了无效的人物关系引用"));
    }

    /**
     * 校验世界观草稿结构、排序和稳定标识。
     *
     * @param draft 世界观草稿
     * @return void 无返回值
     */
    private void validateWorldDraft(ScriptDtos.WorldDraft draft) {
        requireAgentResult(draft != null && draft.worldSetting() != null && draft.worldItems() != null
                && draft.locations() != null, "剧本Agent返回的世界观结构不完整");
        validateBean(draft.worldSetting());
        draft.worldItems().forEach(this::validateBean);
        draft.locations().forEach(this::validateBean);
        validateContinuousOrder(draft.worldItems().stream().map(ScriptDtos.WorldItem::sortOrder).toList(), "世界观条目");
        validateContinuousOrder(draft.locations().stream().map(ScriptDtos.Location::sortOrder).toList(), "地点");
        requireAgentResult(Set.copyOf(draft.worldItems().stream().map(ScriptDtos.WorldItem::id).toList()).size()
                == draft.worldItems().size(), "剧本Agent返回了重复的世界观条目标识");
        requireAgentResult(Set.copyOf(draft.locations().stream().map(ScriptDtos.Location::id).toList()).size()
                == draft.locations().size(), "剧本Agent返回了重复的地点标识");
    }

    /**
     * 补齐分集规划草稿中缺失的完成状态默认值，保留模型已填写的合法状态。
     *
     * @param planDraft JSONObject 分集规划草稿
     */
    private void prepareEpisodePlanDraft(JSONObject planDraft) {
        JSONArray episodes = planDraft.getJSONArray("episodes");
        if (episodes == null) {
            return;
        }
        for (int index = 0; index < episodes.size(); index++) {
            JSONObject episode = episodes.getJSONObject(index);
            if (episode != null && !StringUtils.hasText(episode.getString("completionStatus"))) {
                episode.put("completionStatus", "planning");
            }
        }
    }

    /**
     * 校验分集规划草稿数量、排序和集号。
     *
     * @param draft 分集规划草稿
     * @param expectedEpisodeCount 期望分集数，可为空
     * @return void 无返回值
     */
    private void validateEpisodePlanDraft(ScriptDtos.EpisodePlanDraft draft, Integer expectedEpisodeCount) {
        requireAgentResult(draft != null && draft.episodes() != null && !draft.episodes().isEmpty()
                && draft.episodes().size() <= 1000, "剧本Agent返回的分集规划数量不合法");
        if (expectedEpisodeCount != null && expectedEpisodeCount > 0) {
            requireAgentResult(draft.episodes().size() == expectedEpisodeCount,
                    "剧本Agent返回的分集数量与要求不符（期望 " + expectedEpisodeCount + " 集，实际 "
                            + draft.episodes().size() + " 集）");
        }
        draft.episodes().forEach(this::validateBean);
        validateContinuousOrder(draft.episodes().stream().map(ScriptDtos.EpisodeSummary::sortOrder).toList(), "分集");
        Set<String> ids = Set.copyOf(draft.episodes().stream().map(ScriptDtos.EpisodeSummary::id).toList());
        requireAgentResult(ids.size() == draft.episodes().size(), "剧本Agent返回了重复的分集标识");
        draft.episodes().forEach(episode -> requireAgentResult(episode.episodeNumber() == episode.sortOrder() + 1,
                "剧本Agent返回的集号不连续"));
    }

    /**
     * 在校验前由服务端覆写分集固定身份字段（id/集号/排序/时长/缺省状态），避免模型填错导致整集作废。
     */
    private void overwriteEpisodeFixedIdentity(JSONObject draft, String targetId, ScriptDtos.ProjectSnapshot snapshot) {
        if (draft == null || !(draft.get("episode") instanceof JSONObject episode)) {
            return;
        }
        snapshot.episodeDetails().stream()
                .map(ScriptDtos.EpisodeDetail::episode)
                .filter(item -> item.id().equals(targetId))
                .findFirst()
                .ifPresent(target -> {
                    episode.put("id", target.id());
                    episode.put("episodeNumber", target.episodeNumber());
                    episode.put("sortOrder", target.sortOrder());
                    if (episode.getIntValue("targetDurationSeconds") <= 0 && target.targetDurationSeconds() > 0) {
                        episode.put("targetDurationSeconds", target.targetDurationSeconds());
                    }
                    if (!StringUtils.hasText(episode.getString("completionStatus"))) {
                        episode.put("completionStatus", target.completionStatus());
                    }
                });
    }

    /** 在校验前由服务端覆写场次固定身份字段（id/sceneNumber/sortOrder）。 */
    private void overwriteSceneFixedIdentity(JSONObject draft, String targetId, ScriptDtos.ProjectSnapshot snapshot) {
        if (draft == null || !StringUtils.hasText(targetId)) {
            return;
        }
        snapshot.episodeDetails().stream()
                .flatMap(ep -> ep.scenes().stream())
                .filter(scene -> scene.id().equals(targetId))
                .findFirst()
                .ifPresent(target -> {
                    draft.put("id", target.id());
                    draft.put("sceneNumber", target.sceneNumber());
                    draft.put("sortOrder", target.sortOrder());
                });
    }

    /** 在校验前由服务端覆写正文块固定身份字段（id/sortOrder）。 */
    private void overwriteBlockFixedIdentity(JSONObject draft, String targetId, ScriptDtos.ProjectSnapshot snapshot) {
        if (draft == null || !StringUtils.hasText(targetId)) {
            return;
        }
        snapshot.episodeDetails().stream()
                .flatMap(ep -> ep.scenes().stream())
                .flatMap(scene -> scene.blocks().stream())
                .filter(block -> block.id().equals(targetId))
                .findFirst()
                .ifPresent(target -> {
                    draft.put("id", target.id());
                    draft.put("sortOrder", target.sortOrder());
                });
    }

    /**
     * 在结构校验前按整集叙事顺序编排场次和正文块，并将合法的对白人物补入出场列表。
     *
     * @param episodeDraft JSONObject 整集草稿对象
     * @param snapshot ProjectSnapshot 当前正式项目快照
     */
    private void prepareEpisodeScenes(JSONObject episodeDraft, ScriptDtos.ProjectSnapshot snapshot) {
        JSONArray scenes = episodeDraft.getJSONArray("scenes");
        if (scenes == null || scenes.isEmpty()) {
            return;
        }
        Set<String> validCharacterIds = formalCharacterIds(snapshot);
        for (int index = 0; index < scenes.size(); index++) {
            JSONObject scene = scenes.getJSONObject(index);
            if (scene != null) {
                ScriptService.renumberScene(scene, index);
                syncDialogueCharactersIntoScene(scene, validCharacterIds);
            }
        }
    }

    /**
     * 将单个场次对白块中已存在于正式人物表的 characterId 去重补入场次 characterIds，非法标识保持原样交由后续校验拒绝。
     *
     * @param scene JSONObject 场次草稿对象
     * @param validCharacterIds Set&lt;String&gt; 正式项目人物标识集合
     */
    private void syncDialogueCharactersIntoScene(JSONObject scene, Set<String> validCharacterIds) {
        JSONArray blocks = scene.getJSONArray("blocks");
        if (blocks == null || blocks.isEmpty()) {
            return;
        }
        JSONArray characterIds = scene.getJSONArray("characterIds");
        Set<String> present = new java.util.LinkedHashSet<>();
        if (characterIds != null) {
            for (int index = 0; index < characterIds.size(); index++) {
                String existing = characterIds.getString(index);
                if (existing != null) {
                    present.add(existing);
                }
            }
        }
        for (int index = 0; index < blocks.size(); index++) {
            JSONObject block = blocks.getJSONObject(index);
            if (block == null) {
                continue;
            }
            clearNonDialogueCharacterId(block);
            if (!"dialogue".equals(block.getString("blockType"))) {
                continue;
            }
            String speakerId = block.getString("characterId");
            if (StringUtils.hasText(speakerId) && validCharacterIds.contains(speakerId) && present.add(speakerId)) {
                if (characterIds == null) {
                    characterIds = new JSONArray();
                    scene.put("characterIds", characterIds);
                }
                characterIds.add(speakerId);
            }
        }
    }

    /**
     * 清空非对白正文块（动作、旁白、转场）误填的人物引用，避免轻量模型顺手填入主语人物导致整集作废。
     *
     * @param block JSONObject 正文块草稿对象
     */
    private void clearNonDialogueCharacterId(JSONObject block) {
        if (ScriptDraftReferences.isNonDialogueBlock(block) && StringUtils.hasText(block.getString("characterId"))) {
            block.put("characterId", "");
        }
    }

    /**
     * 提取当前项目快照中的正式人物标识集合。
     *
     * @param snapshot ProjectSnapshot 当前正式项目快照
     * @return Set&lt;String&gt; 正式人物标识集合
     */
    private Set<String> formalCharacterIds(ScriptDtos.ProjectSnapshot snapshot) {
        return snapshot.project().characters().stream().map(ScriptDtos.Character::id)
                .collect(java.util.stream.Collectors.toSet());
    }

    /**
     * 校验整集草稿及正式设定引用。
     *
     * @param detail 单集完整草稿
     * @param targetId 目标分集标识
     * @param snapshot 当前项目快照
     * @return void 无返回值
     */
    private void validateEpisodeDetail(ScriptDtos.EpisodeDetail detail, String targetId,
                                       ScriptDtos.ProjectSnapshot snapshot) {
        validateBean(detail);
        requireAgentResult(detail.episode().id().equals(targetId), "剧本Agent改变了目标分集标识");
        validateContinuousOrder(detail.scenes().stream().map(ScriptDtos.Scene::sortOrder).toList(), "场次");
        requireAgentResult(Set.copyOf(detail.scenes().stream().map(ScriptDtos.Scene::id).toList()).size()
                == detail.scenes().size(), "剧本Agent返回了重复的场次标识");
        detail.scenes().forEach(scene -> {
            requireAgentResult(scene.sceneNumber() == scene.sortOrder() + 1, "剧本Agent返回的场次编号不连续");
            validateSceneReferences(scene, snapshot);
        });
    }

    /**
     * 校验单场草稿及正式设定引用。
     *
     * @param scene 单场草稿
     * @param targetId 目标场次标识
     * @param snapshot 当前项目快照
     * @return void 无返回值
     */
    private void validateScene(ScriptDtos.Scene scene, String targetId, ScriptDtos.ProjectSnapshot snapshot) {
        validateBean(scene);
        requireAgentResult(scene.id().equals(targetId), "剧本Agent改变了目标场次标识");
        validateSceneReferences(scene, snapshot);
    }

    /**
     * 校验单个正文块草稿及人物引用。
     *
     * @param block 正文块草稿
     * @param targetId 目标正文块标识
     * @param snapshot 当前项目快照
     * @return void 无返回值
     */
    private void validateBlock(ScriptDtos.ScriptBlock block, String targetId, ScriptDtos.ProjectSnapshot snapshot) {
        validateBean(block);
        requireAgentResult(block.id().equals(targetId), "剧本Agent改变了目标正文块标识");
        Set<String> characterIds = snapshot.project().characters().stream().map(ScriptDtos.Character::id).collect(java.util.stream.Collectors.toSet());
        if ("dialogue".equals(block.blockType())) {
            requireAgentResult(StringUtils.hasText(block.characterId()) && characterIds.contains(block.characterId()),
                    "剧本Agent返回了无效的正文人物引用：正文块=" + block.id()
                            + "，类型=" + block.blockType() + "，人物标识=" + block.characterId());
        } else {
            requireAgentResult(!StringUtils.hasText(block.characterId()),
                    "剧本Agent返回了无效的正文人物引用：非对白正文块不能关联人物，正文块=" + block.id()
                            + "，类型=" + block.blockType() + "，人物标识=" + block.characterId());
        }
    }

    /**
     * 校验场次排序、稳定标识和人物地点引用。
     *
     * @param scene 场次草稿
     * @param snapshot 当前项目快照
     * @return void 无返回值
     */
    private void validateSceneReferences(ScriptDtos.Scene scene, ScriptDtos.ProjectSnapshot snapshot) {
        Set<String> characterIds = snapshot.project().characters().stream().map(ScriptDtos.Character::id).collect(java.util.stream.Collectors.toSet());
        Set<String> locationIds = snapshot.project().locations().stream().map(ScriptDtos.Location::id).collect(java.util.stream.Collectors.toSet());
        requireAgentResult(!StringUtils.hasText(scene.locationId()) || locationIds.contains(scene.locationId()),
                "剧本Agent返回了无效的地点引用：场次=" + scene.id() + "，地点标识=" + scene.locationId());
        List<String> unknownCharacterIds = scene.characterIds().stream().filter(id -> !characterIds.contains(id)).toList();
        requireAgentResult(unknownCharacterIds.isEmpty(), "剧本Agent返回了无效的出场人物引用：场次=" + scene.id()
                + "，人物标识=" + unknownCharacterIds);
        requireAgentResult(Set.copyOf(scene.characterIds()).size() == scene.characterIds().size(), "剧本Agent返回了重复的出场人物引用");
        validateContinuousOrder(scene.blocks().stream().map(ScriptDtos.ScriptBlock::sortOrder).toList(), "正文块");
        Set<String> blockIds = Set.copyOf(scene.blocks().stream().map(ScriptDtos.ScriptBlock::id).toList());
        requireAgentResult(blockIds.size() == scene.blocks().size(), "剧本Agent返回了重复的正文块标识");
        scene.blocks().forEach(block -> {
            validateBlock(block, block.id(), snapshot);
            requireAgentResult(!"dialogue".equals(block.blockType()) || scene.characterIds().contains(block.characterId()),
                    "剧本Agent返回的对白人物未出现在当前场次");
        });
    }

    /**
     * 使用Bean Validation校验Agent返回对象。
     *
     * @param value 待校验结构
     * @param <T> 结构类型
     * @return 已通过校验的原结构
     */
    private <T> T validateBean(T value) {
        requireAgentResult(value != null, "剧本Agent返回了空结构");
        Set<ConstraintViolation<T>> violations = validator.validate(value);
        if (!violations.isEmpty()) {
            ConstraintViolation<T> violation = violations.stream()
                    .sorted((left, right) -> left.getPropertyPath().toString()
                            .compareTo(right.getPropertyPath().toString()))
                    .findFirst()
                    .orElseThrow();
            String propertyPath = violation.getPropertyPath().toString();
            String propertyPrefix = StringUtils.hasText(propertyPath) ? propertyPath + "：" : "";
            throw invalidAgentResult("剧本Agent返回结构不合法：" + propertyPrefix + violation.getMessage());
        }
        return value;
    }

    /**
     * 描述草稿JSON结构，不记录任何正式剧本或模型生成正文。
     *
     * @param draft JSONObject Agent返回的草稿对象
     * @return String 顶层字段及候选数组字段摘要
     */
    private String describeDraftStructure(JSONObject draft) {
        StringBuilder description = new StringBuilder("draftKeys=").append(draft.keySet());
        Object candidates = draft.get("candidates");
        if (candidates instanceof List<?> candidateList) {
            description.append(", candidateCount=").append(candidateList.size());
            if (!candidateList.isEmpty() && candidateList.getFirst() instanceof Map<?, ?> firstCandidate) {
                description.append(", firstCandidateKeys=").append(firstCandidate.keySet());
            }
        }
        return description.toString();
    }

    /**
     * 校验排序从零开始连续且不重复。
     *
     * @param orders 排序值列表
     * @param subject 业务对象名称
     * @return void 无返回值
     */
    private void validateContinuousOrder(List<Integer> orders, String subject) {
        List<Integer> sorted = orders.stream().sorted().toList();
        for (int index = 0; index < sorted.size(); index++) {
            requireAgentResult(sorted.get(index) == index, "剧本Agent返回的" + subject + "排序不连续");
        }
    }

    /**
     * 校验Agent结构化结果条件。
     *
     * @param condition 必须满足的条件
     * @param message 校验失败提示
     * @return void 无返回值
     */
    private void requireAgentResult(boolean condition, String message) {
        if (!condition) throw invalidAgentResult(message);
    }

    /**
     * 创建可触发退款的Agent结构校验异常。
     *
     * @param message 异常提示
     * @return 第三方调用错误
     */
    private BusinessException invalidAgentResult(String message) {
        return new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, message);
    }

    /**
     * 校验分析总结、问题定位与范围归属。
     *
     * @param generated GeneratedAnalysis Agent返回分析
     * @param snapshot ProjectSnapshot 当前项目快照
     * @param scopeType String 分析范围
     * @param scopeId String 单集范围标识
     * @return GeneratedAnalysis 已校验分析
     */
    private ScriptDtos.GeneratedAnalysis validateAnalysis(ScriptDtos.GeneratedAnalysis generated,
                                                           ScriptDtos.ProjectSnapshot snapshot,
                                                           String scopeType, String scopeId) {
        validateBean(generated);
        if (PERCENTAGE_SCORE.matcher(generated.summary()).find()) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "剧本分析不得使用单一百分比评分");
        }
        Map<String, ScriptDtos.EpisodeDetail> episodes = new LinkedHashMap<>();
        snapshot.episodeDetails().forEach(episode -> episodes.put(episode.episode().id(), episode));
        for (ScriptDtos.GeneratedAnalysisIssue issue : generated.issues()) {
            if (issue == null) throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "剧本分析包含空问题");
            boolean hasEpisodeId = StringUtils.hasText(issue.episodeId());
            boolean hasDetailAnchor = StringUtils.hasText(issue.sceneId()) || StringUtils.hasText(issue.blockId());
            if ("episode".equals(scopeType) && !hasEpisodeId) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "单集分析问题必须定位到当前分集");
            }
            if (!hasEpisodeId) {
                if (hasDetailAnchor) {
                    throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "未定位分集的项目级问题不能填写场次或正文块");
                }
                continue;
            }
            ScriptDtos.EpisodeDetail episode = episodes.get(issue.episodeId());
            if (episode == null || "episode".equals(scopeType) && !issue.episodeId().equals(scopeId)) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "分析问题定位到了范围外的分集");
            }
            validateIssueAnchor(issue, episode);
        }
        return generated;
    }

    /**
     * 校验分析问题的场次与正文块锚点。
     *
     * @param issue GeneratedAnalysisIssue 分析问题
     * @param episode EpisodeDetail 问题所属分集
     * @return void 无返回值
     */
    private void validateIssueAnchor(ScriptDtos.GeneratedAnalysisIssue issue, ScriptDtos.EpisodeDetail episode) {
        ScriptDtos.Scene targetScene = episode.scenes().stream()
                .filter(scene -> scene.id().equals(issue.sceneId())).findFirst().orElse(null);
        if (StringUtils.hasText(issue.sceneId()) && targetScene == null) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "分析问题定位到了不存在的场次");
        }
        if (StringUtils.hasText(issue.blockId())) {
            if (targetScene == null || targetScene.blocks().stream().noneMatch(block -> block.id().equals(issue.blockId()))) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "分析问题的正文块不属于所填写的场次");
            }
        }
    }

    /**
     * 读取异常的可展示消息。
     *
     * @param exception Throwable 原始异常
     * @return String 非空异常消息
     */
    private String errorMessage(Throwable exception) {
        return StringUtils.hasText(exception.getMessage()) ? exception.getMessage() : exception.getClass().getSimpleName();
    }
}
