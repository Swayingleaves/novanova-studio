package com.novanovastudio.service;

import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.StoryboardStreamMiddleware;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.security.CurrentUserProvider;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.message.Msg;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.retry.Retry;

/**
 * 分镜脚本Agent编排、结构化校验与独立积分计费服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-08 00:00
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class StoryboardAgentService {

    /** 标准景别集合（含长片段专用的“多景别”）。 */
    private static final Set<String> SHOT_SIZES = Set.of(
            "大特写", "特写", "近景", "头肩景", "中景", "中远景", "全景", "远景", "大远景", "大全景", "多景别");

    /** 笼统的单一运镜词集合：在 ≥10 秒长片段中剥离，避免锚定限制时间轴多段运镜编排。 */
    private static final Set<String> GENERIC_SINGLE_CAMERA_MOVEMENTS = Set.of(
            "固定", "固定镜头", "推进", "缓慢推进", "推近", "拉远", "缓慢拉远",
            "横移", "横向摇摄", "摇镜头", "移镜头", "环绕", "环绕旋转", "跟随", "跟随移动");

    /** 标准资产类别集合。 */
    private static final Set<String> ASSET_KINDS = Set.of("character", "scene", "prop");

    /** 支持的场景资产图视图类型：四宫格多视角（默认）、单幅空景全景、45° 等轴测立体剖面。 */
    private static final Set<String> SCENE_VIEW_MODES = Set.of("quadView", "panoramic", "isometric");

    /** 方案A声音设计段落标题分隔符。 */
    private static final Pattern SOUND_SECTION_HEADER_PATTERN = Pattern.compile("\\n[ \\t]*\\n【声音设计】\\n");

    /** 方案A时间轴单行格式：0-5秒（景别与运镜）：画面内容。 */
    private static final Pattern TIMELINE_LINE_PATTERN = Pattern.compile(
            "^(\\d+)\\s*[-~～]\\s*(\\d+)\\s*秒\\s*[（(]([^）)\\r\\n]+)[）)]\\s*[：:]\\s*(.+)$");

    /** 禁止出现的旧表单空占位写法。 */
    private static final Pattern FORBIDDEN_EMPTY_SECTION_PATTERN = Pattern.compile(
            "(?:道具|声音)\\s*[：:]\\s*无(?:[。.]|\\s|$)");

    /** 归一化 @图1 / @Image1 为标准 @图片1。 */
    private static final Pattern ALT_IMAGE_REF_PATTERN = Pattern.compile(
            "@(?:Image\\s*|图(?!片))(\\d+)", Pattern.CASE_INSENSITIVE);

    /** 校验正文所有 @图片N 引用。 */
    private static final Pattern IMAGE_REF_NUMBER_PATTERN = Pattern.compile("@图片(\\d+)");

    /** 剥离时间轴行首多余的无序/有序列表符。 */
    private static final Pattern LEADING_BULLET_PATTERN = Pattern.compile("^(?:[-*•·]|\\d+[.、])\\s+");

    /** 识别说话人/标记头中是否包含 OS、VO、内心独白、旁白或画外音标记（绝不扫描说话正文）。 */
    private static final Pattern OFFSCREEN_VOICEOVER_HEADER_PATTERN = Pattern.compile(
            "(?i)(?<![A-Za-z])(?:OS|O\\.S\\.|VO|V\\.O\\.)(?![A-Za-z])|内心独白|旁白|画外音|混响独白");

    /** 匹配冒号后紧邻的行首括号修饰（兼容“陈钥：（OS）...”写法）。 */
    private static final Pattern LEADING_BRACKET_MODIFIER_PATTERN = Pattern.compile(
            "^\\s*[（(\\[【][^）)\\]】]{1,24}[）)\\]】]");

    /** 识别无冒号行的行首画外音标记（兼容“（OS）...”或“旁白 ...”）。 */
    private static final Pattern LEADING_OFFSCREEN_LINE_PATTERN = Pattern.compile(
            "(?i)^\\s*(?:[（(\\[【][^）)\\]】]{0,24}[）)\\]】]\\s*)*(?:(?<![A-Za-z])(?:OS|O\\.S\\.|VO|V\\.O\\.)(?![A-Za-z])|内心独白|旁白|画外音|混响独白)");

    /** 识别提示词中提及口型同步/贴合的正向短语候选。 */
    private static final Pattern LIP_SYNC_MENTION_PATTERN = Pattern.compile(
            "口型(?:精准|精确|自然|完全|严格|高度)?同步|贴合口型|口型贴合|同步口型|口型与[^，。；！？\\n]{0,12}同步|自然口型表演|对口型");

    /** 识别紧邻口型短语之前的同一分句否定前缀。 */
    private static final Pattern LIP_SYNC_NEGATION_PREFIX_PATTERN = Pattern.compile(
            "(?:不(?:需要?|用|必|能|可|得|要|做|保留|进行|要求|予|作|涉及)?|无(?:需|须|法)?|勿|切勿|严禁|禁止|避免|没有|未(?:做)?|非)(?:做|进行|保留|出现|任何|让){0,2}[「“\"'（(]?$");

    /** 判断上游网络抖动/限流（429/502/503/504）。 */
    private static final Pattern TRANSIENT_PROVIDER_ERROR_PATTERN = Pattern.compile(
            "(?i)(?:\\b429\\b|\\b502\\b|\\b503\\b|\\b504\\b|rate\\s*limit|too many requests|overloaded|bad gateway|service unavailable|gateway timeout)");

    /** 资产图片提示词模板的类别段落标记，形如“# character”。 */
    private static final Pattern ASSET_PROMPT_SECTION = Pattern.compile("^#\\s*(\\S+)\\s*$");

    /** 资产图片提示词模板的占位符，形如“{{name}}”。 */
    private static final Pattern ASSET_PROMPT_PLACEHOLDER = Pattern.compile("\\{\\{\\s*(\\w+)\\s*\\}\\}");

    /** 生成最终提示词的积分流水名称，扣费与退款必须完全一致，否则按原因匹配不到原扣费。 */
    private static final String COMPOSE_OPERATION_NAME = "生成最终提示词";

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 文本模型解析工厂。 */
    private final AgentScopeModelFactory modelFactory;

    /** 分镜Agent工厂。 */
    private final AgentScopeAgentFactory agentFactory;

    /** 服务配置。 */
    private final NovanovaProperties properties;

    /** 积分服务。 */
    private final CreditService creditService;

    /** 系统提示词模板服务。 */
    private final SystemPromptTemplateService promptTemplateService;

    /** AI任务服务。 */
    private final AiTaskService aiTaskService;

    /**
     * 根据剧本文本和用户描述生成分镜与资产清单（按Token实时计费）。
     *
     * @param request GenerateStoryboardRequest 生成请求
     * @return Mono<GenerateStoryboardResponse> 镜头、资产、实扣积分与Token消耗
     */
    public Mono<StoryboardDtos.GenerateStoryboardResponse> generateStoryboard(StoryboardDtos.GenerateStoryboardRequest request) {
        validateGenerateRequest(request);
        return currentUserProvider.currentUserId().flatMap(userId -> {
            String operationId = UUID.randomUUID().toString();
            TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
            TokenBillingContext billingContext = new TokenBillingContext(
                    userId, "comicDrama", "分镜首次生成", operationId, accumulator);
            return modelFactory.resolveBillableTextModel(request.model(), billingContext)
                    .flatMap(model -> generateNormalizedStoryboard(userId, operationId, model, request))
                    .map(result -> {
                        TokenUsageSummary usage = accumulator.snapshot();
                        return new StoryboardDtos.GenerateStoryboardResponse(
                                result.shots(), result.assets(), usage.consumedCredits(), usage);
                    });
        });
    }

    /**
     * 按场次并发生成分镜片段（按每次底层模型调用的Token实时扣费）。
     * <p>
     * 供漫剧整集拆分复用：将长剧本按场次切分后受控并发调用模型，既缩短整集等待时间，
     * 也避免单次请求生成过多镜头触发上限或丢失局部剧情。
     *
     * @param requests 按场次顺序排列的分镜生成请求列表
     * @param modelValue 用户选择的文本模型标识
     * @return 按输入顺序排列的各片段生成结果、本次总扣费与Token消耗汇总
     */
    Mono<StoryboardSegmentsResult> generateStoryboardSegments(
            List<StoryboardDtos.GenerateStoryboardRequest> requests, String modelValue) {
        if (requests == null || requests.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.storyboardGenerationRequestIsRequired"));
        }
        requests.forEach(this::validateGenerateRequest);
        int concurrency = Math.max(1, properties.getAi().getStoryboardAgent().getComposeConcurrency());
        return currentUserProvider.currentUserId().flatMap(userId -> {
            String operationId = UUID.randomUUID().toString();
            TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
            TokenBillingContext billingContext = new TokenBillingContext(
                    userId, "comicDrama", "漫剧拆镜头", operationId, accumulator);
            return modelFactory.resolveBillableTextModel(modelValue, billingContext)
                    .flatMap(model -> (requests.size() == 1
                            ? generateNormalizedStoryboard(userId, operationId, model, requests.getFirst())
                                    .map(item -> List.of(new StoryboardDtos.GenerateStoryboardResponse(
                                            item.shots(), item.assets(), accumulator.totalConsumedCredits(), accumulator.snapshot())))
                            : Flux.fromIterable(requests).index()
                                    .flatMapSequential(item -> generateNormalizedStoryboard(
                                                    userId, operationId + ":s" + (item.getT1() + 1), model, item.getT2())
                                            .map(normalized -> new StoryboardDtos.GenerateStoryboardResponse(
                                                    normalized.shots(), normalized.assets(), BigDecimal.ZERO))
                                            .subscribeOn(Schedulers.boundedElastic()), concurrency)
                                    .collectList())
                            .map(segments -> {
                                TokenUsageSummary usage = accumulator.snapshot();
                                return new StoryboardSegmentsResult(segments, usage.consumedCredits(), usage);
                            }));
        });
    }

    /**
     * 供跨包业务（如画布全能创作）复用的按场次并发分镜生成入口。
     *
     * @param requests 按场次顺序排列的分镜生成请求列表
     * @param modelValue 用户选择的文本模型标识
     * @return 按输入顺序排列的各片段生成结果、本次总扣费与Token消耗汇总
     */
    public Mono<StoryboardSegmentsResult> generateStoryboardSegmentsPublic(
            List<StoryboardDtos.GenerateStoryboardRequest> requests, String modelValue) {
        return generateStoryboardSegments(requests, modelValue);
    }

    /** 多片段并发分镜生成的聚合结果。 */
    public record StoryboardSegmentsResult(List<StoryboardDtos.GenerateStoryboardResponse> segments,
                                           BigDecimal chargedCredits,
                                           TokenUsageSummary tokenUsage) {

        /** 兼容旧2参构造。 */
        public StoryboardSegmentsResult(List<StoryboardDtos.GenerateStoryboardResponse> segments, BigDecimal chargedCredits) {
            this(segments, chargedCredits, TokenUsageSummary.empty());
        }
    }

    /** 单次分镜 Agent 调用的可观测回调（所有方法默认空实现）。 */
    interface StoryboardCallObserver {
        default void onAttemptStart(int attemptNumber) {
        }

        default void onRetry(int retryCount, String reason) {
        }

        default void onStreamDelta(String streamKind, String delta) {
        }
    }

    /** 多场次分镜拆分的可观测回调（所有方法默认空实现）。 */
    interface StoryboardSegmentObserver {
        default void onSegmentStart(int index, int attemptNumber) {
        }

        default void onSegmentRetry(int index, int retryCount, String reason) {
        }

        default void onSegmentStream(int index, String streamKind, String delta) {
        }

        default void onSegmentComplete(int index, StoryboardDtos.GenerateStoryboardResponse segment,
                                       TokenUsageSummary usage, long durationMs) {
        }

        default void onSegmentFailed(int index, String errorMessage, long durationMs) {
        }

        default void onSegmentFailed(int index, String errorMessage, TokenUsageSummary usage, long durationMs) {
            onSegmentFailed(index, errorMessage, durationMs);
        }
    }

    /**
     * 可观测、可取消的分场并发拆镜入口：共享父级累加器与单一 billingReference 以合并账单流水，
     * 同时为每个片段挂载子累加器精确统计单场次 Token/积分消耗。
     */
    Mono<StoryboardSegmentsResult> generateStoryboardSegmentsObserved(
            Long userId,
            List<StoryboardDtos.GenerateStoryboardRequest> requests,
            String modelValue,
            StoryboardSegmentObserver observer,
            Mono<Void> cancelSignal) {
        return generateStoryboardSegmentsObserved(userId, requests, modelValue, observer, cancelSignal, null);
    }

    Mono<StoryboardSegmentsResult> generateStoryboardSegmentsObserved(
            Long userId,
            List<StoryboardDtos.GenerateStoryboardRequest> requests,
            String modelValue,
            StoryboardSegmentObserver observer,
            Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled) {
        return Mono.defer(() -> {
            if (requests == null || requests.isEmpty()) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING,
                        SystemMessage.of("business.storyboardGenerationRequestIsRequired")));
            }
            try {
                requests.forEach(this::validateGenerateRequest);
            } catch (BusinessException ex) {
                return Mono.error(ex);
            }
            int concurrency = Math.max(1, properties.getAi().getStoryboardAgent().getComposeConcurrency());
            String operationId = UUID.randomUUID().toString();
            String sharedBillingRef = "token:" + UUID.randomUUID();
            AtomicBoolean canceledFlag = new AtomicBoolean(false);
            BooleanSupplier isCanceled = () -> canceledFlag.get()
                    || (externalCanceled != null && externalCanceled.getAsBoolean());
            Mono<Void> sharedCancel = cancelSignal == null
                    ? Mono.never()
                    : cancelSignal.doOnTerminate(() -> canceledFlag.set(true)).cache();
            TokenUsageAccumulator totalAcc = new TokenUsageAccumulator();
            return Flux.fromIterable(requests).index()
                    .flatMapSequential(entry -> {
                        int idx = entry.getT1().intValue();
                        StoryboardDtos.GenerateStoryboardRequest segRequest = entry.getT2();
                        if (isCanceled.getAsBoolean()) {
                            return Mono.empty();
                        }
                        TokenUsageAccumulator segAcc = new TokenUsageAccumulator(totalAcc);
                        TokenBillingContext billingContext = new TokenBillingContext(
                                userId, "comicDrama", "漫剧拆镜头", operationId, segAcc, null, sharedBillingRef);
                        long startNs = System.nanoTime();
                        StoryboardCallObserver callObserver = observer == null ? null : new StoryboardCallObserver() {
                            @Override
                            public void onAttemptStart(int attemptNumber) {
                                observer.onSegmentStart(idx, attemptNumber);
                            }

                            @Override
                            public void onRetry(int retryCount, String reason) {
                                observer.onSegmentRetry(idx, retryCount, reason);
                            }

                            @Override
                            public void onStreamDelta(String streamKind, String delta) {
                                observer.onSegmentStream(idx, streamKind, delta);
                            }
                        };
                        String segOpId = requests.size() == 1 ? operationId : operationId + ":s" + (idx + 1);
                        Mono<AgentScopeModelFactory.TextModelSelection> modelMono =
                                modelFactory.resolveBillableTextModel(modelValue, billingContext);
                        if (cancelSignal != null) {
                            modelMono = modelMono.takeUntilOther(sharedCancel);
                        }
                        return modelMono
                                .flatMap(model -> isCanceled.getAsBoolean()
                                        ? Mono.empty()
                                        : generateNormalizedStoryboard(
                                                userId, segOpId, model, segRequest, callObserver, sharedCancel, isCanceled))
                                .map(normalized -> {
                                    long durationMs = Math.max(0L, (System.nanoTime() - startNs) / 1_000_000L);
                                    TokenUsageSummary usage = segAcc.snapshot();
                                    StoryboardDtos.GenerateStoryboardResponse response = new StoryboardDtos.GenerateStoryboardResponse(
                                            normalized.shots(), normalized.assets(), usage.consumedCredits(), usage);
                                    if (observer != null) {
                                        observer.onSegmentComplete(idx, response, usage, durationMs);
                                    }
                                    return response;
                                })
                                .doOnError(err -> {
                                    if (observer != null && !isCanceled.getAsBoolean()) {
                                        long durationMs = Math.max(0L, (System.nanoTime() - startNs) / 1_000_000L);
                                        observer.onSegmentFailed(idx, errorMessage(err), segAcc.snapshot(), durationMs);
                                    }
                                })
                                .subscribeOn(Schedulers.boundedElastic());
                    }, concurrency)
                    .collectList()
                    .map(segments -> {
                        TokenUsageSummary total = totalAcc.snapshot();
                        return new StoryboardSegmentsResult(segments, total.consumedCredits(), total);
                    });
        });
    }

    /**
     * 根据用户确认后的镜头与资产合成全部中文最终提示词（按Token实时计费）。
     *
     * @param request ComposePromptsRequest 合成请求
     * @return Mono<ComposePromptsResponse> 按稳定镜头标识返回的提示词、实扣积分与Token消耗
     */
    public Mono<StoryboardDtos.ComposePromptsResponse> composePrompts(StoryboardDtos.ComposePromptsRequest request) {
        return composePrompts(request, UUID.randomUUID().toString());
    }

    /**
     * 供跨包业务（如画布全能创作）复用的提示词合成入口，按Token实时计费并归并单次合成流水。
     *
     * @param request 合成请求
     * @param operationId 稳定操作标识
     * @return 提示词、实扣积分与Token消耗
     */
    public Mono<StoryboardDtos.ComposePromptsResponse> composePromptsPublic(
            StoryboardDtos.ComposePromptsRequest request, String operationId) {
        return composePrompts(request, operationId);
    }

    /**
     * 供异步画布编排复用的提示词合成入口，显式传入用户 ID，避免切换线程后丢失请求上下文。
     *
     * @param userId 当前用户 ID
     * @param request 合成请求
     * @param operationId 稳定操作标识
     * @return 提示词、实扣积分与 Token 消耗
     */
    public Mono<StoryboardDtos.ComposePromptsResponse> composePromptsPublic(
            Long userId, StoryboardDtos.ComposePromptsRequest request, String operationId) {
        return composePromptsForUser(userId, request, operationId);
    }

    /**
     * 渲染资产设定图提示词文本（纯模板渲染，不创建生成任务、不扣费）。
     *
     * @param kind 资产类别（character / scene / prop）
     * @param name 资产名称
     * @param description 资产描述
     * @param visualStyle 整体视觉风格
     * @param sceneViewMode 场景视图类型，可为空
     * @return 渲染后的生图提示词
     */
    public String renderAssetImagePromptText(String kind, String name, String description,
                                             String visualStyle, String sceneViewMode) {
        return renderAssetImagePromptText(kind, name, description, visualStyle, sceneViewMode, "");
    }

    /**
     * 渲染包含时代氛围的资产图片提示词预览文本，供快照、报价与实际生图共享同一口径。
     *
     * @param kind 资产类别
     * @param name 资产名称
     * @param description 有效外观描述
     * @param visualStyle 整体视觉风格
     * @param sceneViewMode 场景视图类型，可为空
     * @param eraAtmosphere 时代氛围，可为空
     * @return 渲染后的提示词
     */
    public String renderAssetImagePromptText(String kind, String name, String description,
                                             String visualStyle, String sceneViewMode, String eraAtmosphere) {
        String normalizedKind = StringUtils.hasText(kind) ? kind.trim() : "character";
        String normalizedName = StringUtils.hasText(name) ? name.trim() : "未命名资产";
        String normalizedStyle = StringUtils.hasText(visualStyle) ? visualStyle.trim() : "电影感写实风格";
        String normalizedEra = eraAtmosphere == null ? "" : eraAtmosphere.trim();
        StoryboardDtos.StoryboardAsset asset = new StoryboardDtos.StoryboardAsset(
                "preview", normalizedKind, normalizedName, description == null ? "" : description.trim());
        StoryboardDtos.CreateAssetImageTaskRequest req = new StoryboardDtos.CreateAssetImageTaskRequest(
                "canvas-script", asset, normalizedStyle, "preview",
                new StoryboardDtos.AssetImageSettings("standard", "1k", "1:1", sceneViewMode, normalizedEra));
        return renderAssetImagePrompt(req);
    }

    /**
     * 供同包漫剧业务复用的提示词合成入口，按Token实时计费并归并单次合成流水。
     *
     * @param request 合成请求
     * @param operationId 稳定操作标识
     * @return 提示词、实扣积分与Token消耗
     */
    Mono<StoryboardDtos.ComposePromptsResponse> composePrompts(StoryboardDtos.ComposePromptsRequest request, String operationId) {
        validateComposeRequest(request);
        return currentUserProvider.currentUserId()
                .flatMap(userId -> composePromptsForUser(userId, request, operationId));
    }

    /**
     * 使用显式用户标识执行提示词合成与实时计费。
     *
     * @param userId 当前用户 ID
     * @param request 合成请求
     * @param operationId 稳定操作标识
     * @return 提示词、实扣积分与 Token 消耗
     */
    private Mono<StoryboardDtos.ComposePromptsResponse> composePromptsForUser(
            Long userId, StoryboardDtos.ComposePromptsRequest request, String operationId) {
        return composePromptsObserved(userId, request, operationId, null, null);
    }

    /**
     * 可观测、可取消的提示词合成入口，供漫剧异步进度操作复用。
     */
    /**
     * 解析基础文本模型选择（不绑定具体账务上下文），供批量提示词合成单次解析并跨镜头复用客户端。
     */
    Mono<AgentScopeModelFactory.TextModelSelection> resolveBaseTextModel(String modelValue) {
        return modelFactory.resolveTextModel(modelValue);
    }

    Mono<StoryboardDtos.ComposePromptsResponse> composePromptsObserved(
            Long userId, StoryboardDtos.ComposePromptsRequest request, String operationId,
            StoryboardCallObserver observer, Mono<Void> cancelSignal) {
        return composePromptsObserved(userId, request, operationId, observer, cancelSignal, null, null);
    }

    Mono<StoryboardDtos.ComposePromptsResponse> composePromptsObserved(
            Long userId, StoryboardDtos.ComposePromptsRequest request, String operationId,
            StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled, TokenUsageAccumulator providedAccumulator) {
        return composePromptsObserved(userId, request, operationId, observer, cancelSignal,
                externalCanceled, providedAccumulator, null, null);
    }

    /**
     * 可复用已解析模型客户端与共享 billingReference 的提示词合成入口（批量合成时避免 N 次查库与账单碎片化）。
     */
    Mono<StoryboardDtos.ComposePromptsResponse> composePromptsObserved(
            Long userId, StoryboardDtos.ComposePromptsRequest request, String operationId,
            StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled, TokenUsageAccumulator providedAccumulator,
            AgentScopeModelFactory.TextModelSelection baseSelection, String sharedBillingRef) {
        return Mono.deferContextual(ctx -> {
            try {
                validateComposeRequest(request);
            } catch (BusinessException ex) {
                return Mono.error(ex);
            }
            TokenUsageAccumulator accumulator = providedAccumulator != null ? providedAccumulator : new TokenUsageAccumulator();
            TokenBillingContext billingContext = StringUtils.hasText(sharedBillingRef)
                    ? new TokenBillingContext(userId, "comicDrama", COMPOSE_OPERATION_NAME, operationId, accumulator, null, sharedBillingRef)
                    : new TokenBillingContext(userId, "comicDrama", COMPOSE_OPERATION_NAME, operationId, accumulator);
            Mono<Void> sharedCancel = cancelSignal == null ? null : cancelSignal.cache();
            BooleanSupplier isCanceled = externalCanceled != null ? externalCanceled : () -> false;
            if (isCanceled.getAsBoolean()) {
                return Mono.empty();
            }
            Mono<AgentScopeModelFactory.TextModelSelection> modelMono = baseSelection != null
                    ? Mono.just(modelFactory.bindBilling(baseSelection, billingContext, ctx))
                    : modelFactory.resolveBillableTextModel(request.model(), billingContext);
            if (sharedCancel != null) {
                modelMono = modelMono.takeUntilOther(sharedCancel);
            }
            return modelMono
                    .flatMap(model -> isCanceled.getAsBoolean()
                            ? Mono.empty()
                            : composeValidatedPrompts(userId, operationId, model, request, observer, sharedCancel, isCanceled))
                    .map(prompts -> {
                        TokenUsageSummary usage = accumulator.snapshot();
                        return new StoryboardDtos.ComposePromptsResponse(prompts, usage.consumedCredits(), usage);
                    });
        });
    }

    /**
     * 为分镜资产创建图片生成任务，提示词由服务端按资产类别模板渲染。
     *
     * @param request CreateAssetImageTaskRequest 资产图片任务请求
     * @return Mono<AiGenerationTaskResponse> 已入队的AI任务
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createAssetImageTask(StoryboardDtos.CreateAssetImageTaskRequest request) {
        return createAssetImageTask(request, response -> Mono.empty());
    }

    /**
     * 为分镜资产创建图片任务，并在入队前执行持久化回调。
     *
     * @param request 资产图片任务请求
     * @param beforeEnqueue 入队前持久化回调
     * @return 已入队的AI任务
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createAssetImageTask(
            StoryboardDtos.CreateAssetImageTaskRequest request,
            Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> beforeEnqueue) {
        return createAssetImageTask(request, List.of(), beforeEnqueue);
    }

    /**
     * 为分镜资产创建图片任务。有参考图时走图生图，模型未配置该模式则拒绝。
     *
     * @param request 资产图片任务请求
     * @param references 参考图片，空列表表示文生图
     * @param beforeEnqueue 入队前持久化回调
     * @return 已入队的AI任务
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createAssetImageTask(
            StoryboardDtos.CreateAssetImageTaskRequest request,
            List<AiTaskDtos.AiTaskMediaReference> references,
            Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> beforeEnqueue) {
        return createAssetImageTask(request, references, AiTaskSources.STORYBOARD, beforeEnqueue);
    }

    /**
     * 为分镜或漫剧资产创建图片任务，支持显式指定任务触发来源。
     *
     * @param request CreateAssetImageTaskRequest 资产图片任务请求
     * @param references List<AiTaskDtos.AiTaskMediaReference> 参考图片，空列表表示文生图
     * @param generationSource String 任务触发来源，为空时默认使用分镜来源
     * @param beforeEnqueue Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> 入队前持久化回调
     * @return Mono<AiTaskDtos.AiGenerationTaskResponse> 已入队的AI任务
     */
    public Mono<AiTaskDtos.AiGenerationTaskResponse> createAssetImageTask(
            StoryboardDtos.CreateAssetImageTaskRequest request,
            List<AiTaskDtos.AiTaskMediaReference> references,
            String generationSource,
            Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> beforeEnqueue) {
        validateAssetImageRequest(request);
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = references == null || references.isEmpty() ? List.of() : List.copyOf(references);
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("count", 1);
        parameters.put("quality", request.settings().quality());
        parameters.put("resolution", request.settings().resolution());
        parameters.put("size", request.settings().size());
        parameters.put("storyboardNodeId", request.nodeId().trim());
        parameters.put("storyboardAssetId", request.asset().id().trim());
        String effectiveSource = StringUtils.hasText(generationSource) ? generationSource.trim() : AiTaskSources.STORYBOARD;
        AiTaskDtos.CreateAiTaskRequest taskRequest = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.IMAGE, renderAssetImagePrompt(request), request.model().trim(), parameters,
                imageReferences.isEmpty() ? null : imageReferences, null, effectiveSource);
        Mono<Void> supported = imageReferences.isEmpty() ? Mono.empty() : aiTaskService.requireImageToImage(request.model());
        return supported.then(aiTaskService.createTask(taskRequest, beforeEnqueue));
    }

    /**
     * 调用Agent生成分镜并完成结构化校验，单次模型输出格式不达标时自动按片段重试。
     *
     * @param userId Long 当前用户ID
     * @param operationId String 稳定操作标识
     * @param model TextModelSelection 已解析模型
     * @param request GenerateStoryboardRequest 生成请求
     * @return Mono<NormalizedStoryboard> 已规范化的镜头与资产
     */
    private Mono<NormalizedStoryboard> generateNormalizedStoryboard(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            StoryboardDtos.GenerateStoryboardRequest request) {
        return generateNormalizedStoryboard(userId, operationId, model, request, null, null);
    }

    private Mono<NormalizedStoryboard> generateNormalizedStoryboard(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            StoryboardDtos.GenerateStoryboardRequest request,
            StoryboardCallObserver observer, Mono<Void> cancelSignal) {
        return generateNormalizedStoryboard(userId, operationId, model, request, observer, cancelSignal, null);
    }

    private Mono<NormalizedStoryboard> generateNormalizedStoryboard(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            StoryboardDtos.GenerateStoryboardRequest request,
            StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("action", "generateStoryboard");
        input.put("scriptContent", request.scriptContent().trim());
        input.put("instruction", request.instruction().trim());
        input.put("visualStyle", request.visualStyle().trim());
        return callValidatedAgent(userId, operationId, model, input,
                StoryboardDtos.GeneratedStoryboardResult.class, this::normalizeGeneratedStoryboard,
                observer, cancelSignal, externalCanceled);
    }

    /**
     * 调用Agent合成全部镜头提示词并完成格式校验，单次模型输出格式不达标时自动重试。
     *
     * @param userId Long 当前用户ID
     * @param operationId String 稳定操作标识
     * @param model TextModelSelection 已解析模型
     * @param request ComposePromptsRequest 合成请求
     * @return Mono<List<StoryboardPrompt>> 已校验的镜头提示词列表
     */
    private Mono<List<StoryboardDtos.StoryboardPrompt>> composeValidatedPrompts(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            StoryboardDtos.ComposePromptsRequest request) {
        return composeValidatedPrompts(userId, operationId, model, request, null, null, null);
    }

    private Mono<List<StoryboardDtos.StoryboardPrompt>> composeValidatedPrompts(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            StoryboardDtos.ComposePromptsRequest request,
            StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled) {
        // 使用批内短序号 s1..sN 替代 36 位 UUID，避免模型转抄出错。
        Map<String, String> shortIdToRealId = new LinkedHashMap<>();
        Map<String, String> realIdToShortId = new LinkedHashMap<>();
        for (int i = 0; i < request.shots().size(); i++) {
            String realId = request.shots().get(i).id();
            String shortId = "s" + (i + 1);
            shortIdToRealId.put(shortId, realId);
            realIdToShortId.put(realId, shortId);
        }
        // 按「稳定前缀 -> 动态尾段」排列字段，最大化 OpenAI/Gemini/DashScope Prefix Cache 命中率。
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("action", "composePrompts");
        input.put("visualStyle", request.visualStyle().trim());
        if (StringUtils.hasText(request.aspectRatio())) {
            input.put("aspectRatio", request.aspectRatio().trim());
        }
        if (StringUtils.hasText(request.eraAtmosphere())) {
            input.put("eraAtmosphere", request.eraAtmosphere().trim());
        }
        input.put("scriptContent", request.scriptContent().trim());
        if (StringUtils.hasText(request.adjacentContext())) {
            input.put("adjacentContext", request.adjacentContext().trim());
        }
        input.put("instruction", request.instruction().trim());
        if (StringUtils.hasText(request.audioStrategy())) {
            input.put("audioStrategy", request.audioStrategy().trim());
        }
        if (StringUtils.hasText(request.mode())) {
            input.put("mode", request.mode().trim());
        }
        if (StringUtils.hasText(request.existingPrompt())) {
            input.put("existingPrompt", request.existingPrompt().trim());
        }
        if (request.referenceImages() != null && !request.referenceImages().isEmpty()) {
            input.put("referenceImages", request.referenceImages());
        }
        input.put("shots", buildComposeAgentShots(request, realIdToShortId));
        return callValidatedAgent(userId, operationId, model, input,
                StoryboardDtos.PromptCompositionResult.class,
                result -> validatePromptComposition(request.shots(), request.visualStyle(),
                        request.referenceImages(), shortIdToRealId, result),
                observer, cancelSignal, externalCanceled);
    }

    /**
     * 构建按镜头裁剪资产后的Agent输入，避免无关资产影响最终提示词；保留用户明确指定的单景别长镜头意图。
     */
    private List<Map<String, Object>> buildComposeAgentShots(
            StoryboardDtos.ComposePromptsRequest request,
            Map<String, String> realIdToShortId) {
        Map<String, StoryboardDtos.StoryboardAsset> assetsById = new LinkedHashMap<>();
        for (StoryboardDtos.StoryboardAsset asset : request.assets() == null ? List.<StoryboardDtos.StoryboardAsset>of() : request.assets()) {
            assetsById.put(asset.id(), asset);
        }
        return request.shots().stream().map(shot -> {
            boolean explicitSingleShotSize = StringUtils.hasText(shot.shotSize()) && !"多景别".equals(shot.shotSize().trim());
            boolean isMultiShotSegment = "多景别".equals(shot.shotSize())
                    || (!explicitSingleShotSize && shot.durationSeconds() != null && shot.durationSeconds() >= 10);
            String effectiveShotSize = isMultiShotSegment ? "多景别" : shot.shotSize();
            String rawCameraMovement = shot.cameraMovement() == null ? "" : shot.cameraMovement().trim();
            String effectiveCameraMovement = isMultiShotSegment && GENERIC_SINGLE_CAMERA_MOVEMENTS.contains(rawCameraMovement)
                    ? "" : shot.cameraMovement();
            Map<String, Object> input = new LinkedHashMap<>();
            input.put("id", realIdToShortId.getOrDefault(shot.id(), shot.id()));
            input.put("shotNumber", shot.shotNumber());
            input.put("durationSeconds", shot.durationSeconds());
            input.put("visualDescription", shot.visualDescription());
            if (StringUtils.hasText(shot.actionDescription())) {
                input.put("actionDescription", shot.actionDescription().trim());
            }
            if (StringUtils.hasText(shot.composition())) {
                input.put("composition", shot.composition().trim());
            }
            input.put("shotSize", effectiveShotSize);
            input.put("lightingAtmosphere", shot.lightingAtmosphere());
            input.put("dialogueVoiceover", shot.dialogueVoiceover());
            input.put("soundEffect", shot.soundEffect());
            input.put("cameraMovement", effectiveCameraMovement);
            if (StringUtils.hasText(shot.screenTextCallout())) {
                input.put("screenTextCallout", shot.screenTextCallout().trim());
            }
            input.put("associatedAssets", shot.assetIds().stream().map(assetsById::get).toList());
            return input;
        }).toList();
    }

    /**
     * 使用固定分镜Agent执行结构化调用与结果校验，对模型输出空结果或格式偏差自动重试最多两次。
     * <p>
     * 仅针对模型未提交结构化工具或返回内容未通过分镜结果校验的场景执行重试；
     * 网络超时或渠道SDK底层报错直接失败并走外层全额退费，避免无效等待。
     *
     * @param userId Long 当前用户ID
     * @param operationId String 稳定操作标识
     * @param model TextModelSelection 已解析模型
     * @param input Map<String, Object> Agent输入
     * @param resultType Class<T> 期望结构化结果类型
     * @param validator Function<T, R> 结构化业务校验转换器
     * @param <T> 原始结构化结果类型
     * @param <R> 校验通过后的领域结果类型
     * @return Mono<R> 校验通过后的结果
     */
    private <T, R> Mono<R> callValidatedAgent(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            Map<String, Object> input, Class<T> resultType, Function<T, R> validator) {
        return callValidatedAgent(userId, operationId, model, input, resultType, validator, null, null, null);
    }

    private <T, R> Mono<R> callValidatedAgent(
            Long userId, String operationId, AgentScopeModelFactory.TextModelSelection model,
            Map<String, Object> input, Class<T> resultType, Function<T, R> validator,
            StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled) {
        AtomicInteger attemptCounter = new AtomicInteger(0);
        AtomicBoolean canceled = new AtomicBoolean(false);
        java.util.concurrent.atomic.AtomicReference<String> lastValidationHint = new java.util.concurrent.atomic.AtomicReference<>("");
        BooleanSupplier isCanceled = () -> canceled.get()
                || (externalCanceled != null && externalCanceled.getAsBoolean());
        Mono<Void> sharedCancel = cancelSignal == null
                ? null
                : cancelSignal.doOnTerminate(() -> canceled.set(true)).cache();
        boolean isPromptCompose = resultType == StoryboardDtos.PromptCompositionResult.class;
        int timeoutSeconds = isPromptCompose
                ? Math.max(30, properties.getAi().getStoryboardAgent().getComposePromptTimeoutSeconds())
                : properties.timeoutSettings().storyboardAgentTimeoutSeconds();
        int maxFormatRetries = isPromptCompose ? 1 : 2;
        return Mono.defer(() -> {
                    if (isCanceled.getAsBoolean()) {
                        return Mono.empty();
                    }
                    int attemptNumber = attemptCounter.incrementAndGet();
                    if (observer != null) {
                        observer.onAttemptStart(attemptNumber);
                    }
                    String sessionIdentifier = attemptNumber == 1
                            ? "storyboard:" + operationId
                            : "storyboard:" + operationId + ":retry" + (attemptNumber - 1);
                    String retryHint = lastValidationHint.get();
                    String requestPayload;
                    if (StringUtils.hasText(retryHint)) {
                        Map<String, Object> retryInput = new LinkedHashMap<>(input);
                        retryInput.put("retryHint", "上一轮输出未通过校验，原因：" + retryHint + "。请严格修正后重新提交。");
                        requestPayload = JSON.toJSONString(retryInput);
                    } else {
                        requestPayload = JSON.toJSONString(input);
                    }
                    ReActAgent agent = isPromptCompose
                            ? agentFactory.storyboardPromptAgent(model.agentModel())
                            : agentFactory.storyboardSplitAgent(model.agentModel());
                    RuntimeContext.Builder contextBuilder = RuntimeContext.builder()
                            .sessionId(sessionIdentifier)
                            .userId(String.valueOf(userId));
                    if (observer != null) {
                        contextBuilder.put(StoryboardStreamMiddleware.StoryboardStreamContext.class,
                                new StoryboardStreamMiddleware.StoryboardStreamContext(observer::onStreamDelta));
                    }
                    Mono<Msg> callMono = agent.call(requestPayload, resultType, contextBuilder.build());
                    if (sharedCancel != null) {
                        callMono = callMono.takeUntilOther(sharedCancel);
                    }
                    return callMono
                            .timeout(Duration.ofSeconds(timeoutSeconds))
                            .switchIfEmpty(Mono.defer(() -> isCanceled.getAsBoolean()
                                    ? Mono.empty()
                                    : Mono.error(new RetryableAgentOutputException(new BusinessException(
                                            ErrorCode.THIRD_PARTY_CALL_ERROR,
                                            SystemMessage.of("business.storyboardAgentReturnedNoStructuredResult"))))))
                            .onErrorMap(exception -> isMissingStructuredOutput(exception)
                                    ? new RetryableAgentOutputException(new BusinessException(
                                            ErrorCode.THIRD_PARTY_CALL_ERROR,
                                            SystemMessage.of("business.storyboardAgentFailed", errorMessage(exception))))
                                    : exception)
                            .map(message -> {
                                try {
                                    T structuredResult = extractStructuredResult(message, resultType, operationId);
                                    return validator.apply(structuredResult);
                                } catch (BusinessException validationException) {
                                    lastValidationHint.set(errorMessage(validationException));
                                    throw new RetryableAgentOutputException(validationException);
                                }
                            })
                            .doFinally(signal -> agent.close());
                })
                // 对上游 429/502/503/504 限流或抖动执行指数退避重试（不消耗格式校验重试预算）。
                .retryWhen(Retry.backoff(2, Duration.ofSeconds(1))
                        .maxBackoff(Duration.ofSeconds(4))
                        .jitter(0.3)
                        .filter(err -> !isCanceled.getAsBoolean()
                                && !(err instanceof RetryableAgentOutputException)
                                && isTransientProviderError(err)))
                // 格式校验偏差带错因重试（提示词合成上限 1 次，避免无谓 3 倍扣费）；取消时立即停止。
                .retryWhen(Retry.max(maxFormatRetries).filter(err -> !isCanceled.getAsBoolean() && err instanceof RetryableAgentOutputException)
                        .doBeforeRetry(signal -> {
                            int retryCount = (int) signal.totalRetries() + 1;
                            String reason = errorMessage(signal.failure());
                            if (observer != null) {
                                observer.onRetry(retryCount, reason);
                            }
                            log.warn("分镜Agent输出未通过校验，准备带错因重试: operationId={}, retryCount={}, reason={}",
                                    operationId, retryCount, reason);
                        }))
                .onErrorMap(exception -> {
                    if (exception instanceof RetryableAgentOutputException retryableException) {
                        return retryableException.businessException();
                    }
                    if (exception.getCause() instanceof RetryableAgentOutputException retryableException) {
                        return retryableException.businessException();
                    }
                    return exception instanceof BusinessException
                            ? exception
                            : new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    SystemMessage.of("business.storyboardAgentFailed", errorMessage(exception)));
                });
    }

    private static boolean isTransientProviderError(Throwable error) {
        if (error == null) {
            return false;
        }
        String message = error.getMessage();
        return message != null && TRANSIENT_PROVIDER_ERROR_PATTERN.matcher(message).find();
    }

    /**
     * 从Agent消息中提取结构化结果；兼容模型在工具参数中使用字符串化JSON数组或直接输出完整JSON文本。
     *
     * @param message Msg Agent返回消息
     * @param resultType Class<T> 目标结构化类型
     * @param operationId String 稳定操作标识
     * @param <T> 结构化结果类型
     * @return T 解析后的结构化结果
     * @throws BusinessException 消息既无有效结构化输出也无可解析JSON文本时抛出
     */
    private <T> T extractStructuredResult(Msg message, Class<T> resultType, String operationId) {
        T structuredResult = null;
        RuntimeException structuredException = null;
        try {
            structuredResult = message.getStructuredData(resultType);
        } catch (RuntimeException exception) {
            structuredException = exception;
        }
        if (hasEffectiveStructuredItems(structuredResult)) {
            return structuredResult;
        }
        // 部分OpenAI兼容模型会把工具参数中的数组序列化为字符串，尝试读取原始Map修复后重新转换。
        if (message.hasStructuredData()) {
            try {
                Map<String, Object> rawStructuredData = message.getStructuredData(true);
                T repairedResult = parseStructuredJsonObject(new JSONObject(rawStructuredData), resultType);
                if (hasEffectiveStructuredItems(repairedResult)) {
                    log.warn("分镜Agent结构化参数存在字符串化数组，已按JSON结构完成解析: operationId={}, resultType={}",
                            operationId, resultType.getSimpleName());
                    return repairedResult;
                }
            } catch (RuntimeException ignored) {
                // 保留后续文本JSON解析机会。
            }
        }
        // 兼容模型未调用_structured_output工具但在正文中输出完整JSON对象的场景。
        String textContent = message.getTextContent();
        String jsonObjectText = extractJsonObjectText(textContent);
        if (jsonObjectText != null) {
            try {
                T textParsedResult = parseStructuredJsonObject(JSON.parseObject(jsonObjectText), resultType);
                if (hasEffectiveStructuredItems(textParsedResult)) {
                    log.warn("分镜Agent未通过结构化工具返回有效数据，已从正文JSON完成解析: operationId={}, resultType={}, textLength={}",
                            operationId, resultType.getSimpleName(), textContent.length());
                    return textParsedResult;
                }
            } catch (RuntimeException ignored) {
                // 正文JSON无法转换时走统一空结果异常。
            }
        }
        log.warn("分镜Agent未返回有效结构化内容: operationId={}, resultType={}, hasStructuredData={}, textLength={}",
                operationId, resultType.getSimpleName(), message.hasStructuredData(),
                textContent == null ? 0 : textContent.length());
        if (structuredResult != null) {
            return structuredResult;
        }
        if (structuredException != null && !isMissingStructuredOutput(structuredException)) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of("business.storyboardAgentFailed", errorMessage(structuredException)));
        }
        throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                SystemMessage.of("business.storyboardAgentReturnedNoStructuredResult"));
    }

    /**
     * 判断结构化结果是否已包含非空核心条目。
     *
     * @param result Object 待检查结果
     * @return boolean 包含有效镜头或提示词时为true
     */
    private static boolean hasEffectiveStructuredItems(Object result) {
        if (result == null) {
            return false;
        }
        if (result instanceof StoryboardDtos.GeneratedStoryboardResult storyboardResult) {
            return storyboardResult.shots() != null && !storyboardResult.shots().isEmpty();
        }
        if (result instanceof StoryboardDtos.PromptCompositionResult promptResult) {
            return promptResult.prompts() != null && !promptResult.prompts().isEmpty();
        }
        return true;
    }

    /**
     * 从模型正文中提取完整JSON对象字符串，支持去除Markdown代码块包裹。
     *
     * @param textContent String 模型原始正文
     * @return String 合法JSON对象字符串，不是JSON对象时返回null
     */
    private static String extractJsonObjectText(String textContent) {
        if (!StringUtils.hasText(textContent)) {
            return null;
        }
        String candidate = textContent.trim();
        if (candidate.startsWith("```")) {
            int firstNewlineIndex = candidate.indexOf('\n');
            int closingFenceIndex = candidate.lastIndexOf("```");
            if (firstNewlineIndex > 0 && closingFenceIndex > firstNewlineIndex) {
                candidate = candidate.substring(firstNewlineIndex + 1, closingFenceIndex).trim();
            }
        }
        return JSON.isValidObject(candidate) ? candidate : null;
    }

    /**
     * 将JSONObject逐层解析为目标结构化结果，兼容字符串化的数组字段。
     *
     * @param rootObject JSONObject 根JSON对象
     * @param resultType Class<T> 目标结构化类型
     * @param <T> 结构化结果类型
     * @return T 转换后的强类型结果
     */
    private static <T> T parseStructuredJsonObject(JSONObject rootObject, Class<T> resultType) {
        if (rootObject == null) {
            return null;
        }
        normalizeStringifiedArrayField(rootObject, "shots");
        normalizeStringifiedArrayField(rootObject, "assets");
        normalizeStringifiedArrayField(rootObject, "prompts");
        if (resultType == StoryboardDtos.GeneratedStoryboardResult.class) {
            List<StoryboardDtos.GeneratedStoryboardShot> shots = parseTypedList(
                    rootObject, "shots", StoryboardDtos.GeneratedStoryboardShot.class);
            List<StoryboardDtos.GeneratedStoryboardAsset> assets = parseTypedList(
                    rootObject, "assets", StoryboardDtos.GeneratedStoryboardAsset.class);
            return resultType.cast(new StoryboardDtos.GeneratedStoryboardResult(shots, assets));
        }
        if (resultType == StoryboardDtos.PromptCompositionResult.class) {
            List<StoryboardDtos.StoryboardPrompt> prompts = parseTypedList(
                    rootObject, "prompts", StoryboardDtos.StoryboardPrompt.class);
            return resultType.cast(new StoryboardDtos.PromptCompositionResult(prompts));
        }
        return JSON.parseObject(rootObject.toJSONString(), resultType);
    }

    /**
     * 将误序列化为字符串的JSON数组字段还原为真实数组。
     *
     * @param rootObject JSONObject 根JSON对象
     * @param fieldName String 数组字段名
     */
    private static void normalizeStringifiedArrayField(JSONObject rootObject, String fieldName) {
        Object fieldValue = rootObject.get(fieldName);
        if (fieldValue instanceof String rawArrayText && JSON.isValidArray(rawArrayText.trim())) {
            rootObject.put(fieldName, JSON.parseArray(rawArrayText.trim()));
        }
    }

    /**
     * 逐项将JSON数组元素反序列化为强类型Record，避免Fastjson2嵌套泛型列表保留JSONObject。
     *
     * @param rootObject JSONObject 根JSON对象
     * @param fieldName String 数组字段名
     * @param elementType Class<E> 数组元素类型
     * @param <E> 元素类型
     * @return List<E> 强类型列表，字段缺失时返回null
     */
    private static <E> List<E> parseTypedList(JSONObject rootObject, String fieldName, Class<E> elementType) {
        Object rawList = rootObject.get(fieldName);
        if (!(rawList instanceof List<?> items)) {
            return null;
        }
        List<E> parsedItems = new ArrayList<>(items.size());
        for (Object item : items) {
            parsedItems.add(item == null ? null : JSON.parseObject(JSON.toJSONString(item), elementType));
        }
        return parsedItems;
    }

    /**
     * 判断失败是否由模型未提交结构化结果导致，这类失败重试通常可以恢复。
     *
     * @param exception Throwable 失败原因
     * @return boolean 是否缺少结构化输出
     */
    private static boolean isMissingStructuredOutput(Throwable exception) {
        String message = exception.getMessage();
        return message != null
                && (message.contains("_structured_output") || message.contains("No structured data in message"));
    }

    /**
     * 标记可按片段重跑的模型结构化输出异常。
     */
    private static final class RetryableAgentOutputException extends RuntimeException {

        /** 原始业务异常。 */
        private final BusinessException businessException;

        /**
         * 构造可重试的模型输出异常。
         *
         * @param businessException BusinessException 校验失败对应的业务异常
         */
        private RetryableAgentOutputException(BusinessException businessException) {
            super(businessException.getMessage(), businessException);
            this.businessException = businessException;
        }

        /**
         * 获取原始业务异常。
         *
         * @return BusinessException 校验失败对应的业务异常
         */
        private BusinessException businessException() {
            return businessException;
        }
    }

    /**
     * 校验并规范化首次生成的分镜结果，补齐稳定标识和待生成提示词。
     *
     * @param result GeneratedStoryboardResult Agent结构化结果
     * @return NormalizedStoryboard 已规范化镜头与资产
     */
    private NormalizedStoryboard normalizeGeneratedStoryboard(StoryboardDtos.GeneratedStoryboardResult result) {
        if (result == null || result.shots() == null || result.shots().isEmpty()) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedNoValidShots"));
        }
        if (result.shots().size() > StoryboardDtos.MAX_SHOT_COUNT) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentExceededShotLimit"));
        }
        if (result.assets() != null && result.assets().size() > 300) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentExceededAssetLimit"));
        }
        List<StoryboardDtos.StoryboardAsset> assets = new ArrayList<>();
        Map<String, String> assetIdByReferenceKey = new LinkedHashMap<>();
        for (StoryboardDtos.GeneratedStoryboardAsset asset : result.assets() == null ? List.<StoryboardDtos.GeneratedStoryboardAsset>of() : result.assets()) {
            String kind = asset == null ? "" : normalizeRequiredText(asset.kind(), "分镜Agent返回的资产类别");
            if (asset == null || !ASSET_KINDS.contains(kind)) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedAnUnsupportedAssetCategory"));
            }
            String referenceKey = normalizeRequiredText(asset.referenceKey(), "分镜Agent返回的资产引用键");
            if (assetIdByReferenceKey.containsKey(referenceKey)) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedDuplicateAssetKeys"));
            }
            String assetId = UUID.randomUUID().toString();
            assetIdByReferenceKey.put(referenceKey, assetId);
            assets.add(new StoryboardDtos.StoryboardAsset(
                    assetId, kind, normalizeRequiredText(asset.name(), "分镜Agent返回的资产名称"),
                    normalizeOptionalText(asset.description())));
        }
        Set<Integer> shotNumbers = new LinkedHashSet<>();
        List<StoryboardDtos.StoryboardShot> shots = new ArrayList<>();
        for (StoryboardDtos.GeneratedStoryboardShot shot : result.shots()) {
            if (shot == null) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedAnEmptyShot"));
            }
            validateShotFields(shot.shotNumber(), shot.durationSeconds(), shot.visualDescription(), shot.shotSize(), shotNumbers, "分镜Agent返回的镜头");
            List<String> referenceKeyList = shot.assetReferenceKeys() == null ? List.of() : shot.assetReferenceKeys();
            Set<String> referencedAssetKeys = new LinkedHashSet<>();
            List<String> assetIds = new ArrayList<>();
            for (String referenceKeyValue : referenceKeyList) {
                String referenceKey = normalizeRequiredText(referenceKeyValue, "分镜Agent返回的镜头资产引用");
                if (!referencedAssetKeys.add(referenceKey)) {
                    throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedDuplicateShotAssetReferences"));
                }
                String assetId = assetIdByReferenceKey.get(referenceKey);
                if (assetId == null) {
                    throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReferencedMissingAssets"));
                }
                assetIds.add(assetId);
            }
            String rawCallout = normalizeOptionalText(shot.screenTextCallout());
            String callout = rawCallout.length() > 120 ? rawCallout.substring(0, 120).trim() : rawCallout;
            shots.add(new StoryboardDtos.StoryboardShot(
                    UUID.randomUUID().toString(), shot.shotNumber(), shot.durationSeconds(), shot.visualDescription().trim(), shot.shotSize().trim(),
                    normalizeOptionalText(shot.lightingAtmosphere()), normalizeOptionalText(shot.dialogueVoiceover()),
                    normalizeOptionalText(shot.soundEffect()), normalizeOptionalText(shot.cameraMovement()), "", List.copyOf(assetIds),
                    null, null, callout));
        }
        return new NormalizedStoryboard(List.copyOf(shots), List.copyOf(assets));
    }

    /**
     * 校验合成结果与输入镜头标识一一对应（兼容批内短序号 s1..sN 与原 UUID），
     * 执行确定性格式自愈、@图片N 完整性与越界校验，并拒绝非中文为主的最终提示词。
     */
    private List<StoryboardDtos.StoryboardPrompt> validatePromptComposition(
            List<StoryboardDtos.StoryboardShot> shots,
            String visualStyle,
            List<StoryboardDtos.PromptReferenceImage> referenceImages,
            Map<String, String> shortIdToRealId,
            StoryboardDtos.PromptCompositionResult result) {
        if (result == null || result.prompts() == null || result.prompts().size() != shots.size()) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardPromptCountDoesNotMatchShotCount"));
        }
        String normalizedVisualStyle = normalizeLineBreaks(normalizeRequiredText(visualStyle, "视觉风格"));
        Set<String> expectedShotIds = shots.stream().map(StoryboardDtos.StoryboardShot::id)
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
        Map<String, String> promptByShotId = new LinkedHashMap<>();
        for (StoryboardDtos.StoryboardPrompt prompt : result.prompts()) {
            String returnedId = prompt == null ? "" : normalizeRequiredText(prompt.shotId(), "分镜Agent返回的镜头标识");
            String resolvedShotId = shortIdToRealId.getOrDefault(returnedId, returnedId);
            String rawFinalPrompt = prompt == null ? "" : normalizeRequiredText(prompt.finalPrompt(), "分镜Agent返回的最终提示词");
            if (!expectedShotIds.contains(resolvedShotId) || promptByShotId.containsKey(resolvedShotId)) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedMissingDuplicateOrExtraShotIDs"));
            }
            StoryboardDtos.StoryboardShot shot = shots.stream().filter(item -> item.id().equals(resolvedShotId)).findFirst().orElseThrow();
            String finalPrompt = normalizeComposedPrompt(rawFinalPrompt, shot, normalizedVisualStyle, referenceImages);
            if (!isChinesePrompt(removeFirstOccurrence(normalizeLineBreaks(finalPrompt), normalizedVisualStyle))) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardFinalPromptsMustPrimarilyUseChinese"));
            }
            String formatError = diagnosePromptFormatError(finalPrompt, shot, normalizedVisualStyle, referenceImages);
            if (formatError != null) {
                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, formatError);
            }
            promptByShotId.put(resolvedShotId, finalPrompt);
        }
        if (!promptByShotId.keySet().equals(expectedShotIds)) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.storyboardAgentReturnedIncompleteShotIDs"));
        }
        return shots.stream().map(shot -> new StoryboardDtos.StoryboardPrompt(shot.id(), promptByShotId.get(shot.id()))).toList();
    }

    /** 确定性格式自愈：统一换行、修正 @图1->@图片1、剥离行首列表符、补齐原样 visualStyle 与剥离无参考图时的幻觉编号。 */
    private String normalizeComposedPrompt(
            String rawPrompt,
            StoryboardDtos.StoryboardShot shot,
            String visualStyle,
            List<StoryboardDtos.PromptReferenceImage> referenceImages) {
        String normalized = ComicDramaPromptReferences.stripReferenceSection(normalizeLineBreaks(rawPrompt));
        // 统一 @图1 / @Image 1 -> @图片1
        normalized = ALT_IMAGE_REF_PATTERN.matcher(normalized).replaceAll("@图片$1");
        // 若无参考图，确定性剥离模型幻觉编造的 @图片N
        if (referenceImages == null || referenceImages.isEmpty()) {
            normalized = IMAGE_REF_NUMBER_PATTERN.matcher(normalized).replaceAll("");
        }
        // 规范化标题括号与空行
        normalized = normalized.replaceAll("【分镜时间轴\\s*[（(]\\s*(\\d+)\\s*秒\\s*[）)]\\s*】", "【分镜时间轴（$1秒）】");
        normalized = normalized.replaceAll("\\n+(?=【分镜时间轴)", "\n\n");
        normalized = normalized.replaceAll("\\n+(?=【声音设计】)", "\n\n");

        // 剥离时间轴每行开头多余列表符
        int timelineHeaderIdx = normalized.indexOf("【分镜时间轴（");
        if (timelineHeaderIdx >= 0) {
            int lineEnd = normalized.indexOf('\n', timelineHeaderIdx);
            if (lineEnd > 0) {
                String before = normalized.substring(0, lineEnd + 1);
                String rest = normalized.substring(lineEnd + 1);
                int soundIdx = rest.indexOf("\n\n【声音设计】");
                String timelineBody = soundIdx >= 0 ? rest.substring(0, soundIdx) : rest;
                String after = soundIdx >= 0 ? rest.substring(soundIdx) : "";
                StringBuilder cleanedLines = new StringBuilder();
                for (String line : timelineBody.split("\n", -1)) {
                    String trimmed = line.trim();
                    if (!trimmed.isEmpty()) {
                        trimmed = LEADING_BULLET_PATTERN.matcher(trimmed).replaceFirst("");
                    }
                    if (cleanedLines.length() > 0) {
                        cleanedLines.append('\n');
                    }
                    cleanedLines.append(trimmed);
                }
                normalized = before + cleanedLines + after;
            }
        }
        // 若【视觉风格与约束】段因标点微调未逐字包含 visualStyle，确定性在段首补全原样 visualStyle。
        String styleHeader = "【视觉风格与约束】\n";
        if (normalized.startsWith(styleHeader) && shot != null && shot.durationSeconds() != null) {
            int endIdx = normalized.indexOf("\n\n【分镜时间轴");
            if (endIdx > styleHeader.length()) {
                String styleBody = normalized.substring(styleHeader.length(), endIdx).trim();
                if (!styleBody.contains(visualStyle)) {
                    String normStyle = normalizeLoosePunctuation(visualStyle);
                    String normBody = normalizeLoosePunctuation(styleBody);
                    if (!normBody.contains(normStyle)) {
                        normalized = styleHeader + visualStyle + "。" + styleBody + normalized.substring(endIdx);
                    }
                }
            }
        }
        return normalized.trim();
    }

    private static String normalizeLoosePunctuation(String text) {
        return text == null ? "" : text.replaceAll("[，,。.;；:：!！?？、\\s\"'“”‘’()（）]", "");
    }

    /**
     * 校验最终提示词格式与 @图片N 引用完整性；合法返回 null，否则返回明确中文诊断信息用于带错因重试。
     */
    private String diagnosePromptFormatError(
            String finalPrompt,
            StoryboardDtos.StoryboardShot shot,
            String visualStyle,
            List<StoryboardDtos.PromptReferenceImage> referenceImages) {
        if (shot == null || shot.durationSeconds() == null || shot.durationSeconds() <= 0) {
            return "镜头时长必须是正整数秒";
        }
        String normalizedPrompt = normalizeLineBreaks(finalPrompt).trim();
        String styleHeader = "【视觉风格与约束】\n";
        if (!normalizedPrompt.startsWith(styleHeader)) {
            return "第一段标题必须严格为「【视觉风格与约束】」并单独占一行";
        }
        if (FORBIDDEN_EMPTY_SECTION_PATTERN.matcher(normalizedPrompt).find()) {
            return "禁止输出「道具：无」或「声音：无」等空占位行";
        }
        Matcher timelineMatcher = Pattern.compile(
                "\\n[ \\t]*\\n【分镜时间轴（" + shot.durationSeconds() + "\\s*秒）】\\n")
                .matcher(normalizedPrompt);
        if (!timelineMatcher.find()) {
            return "缺少或格式错误的「【分镜时间轴（" + shot.durationSeconds() + "秒）】」段落标题";
        }
        int timelineHeaderStart = timelineMatcher.start();
        int timelineContentStart = timelineMatcher.end();
        if (timelineMatcher.find()) {
            return "不允许重复出现多个【分镜时间轴】段落";
        }
        String styleBody = normalizedPrompt.substring(styleHeader.length(), timelineHeaderStart).trim();
        if (!StringUtils.hasText(styleBody)) {
            return "【视觉风格与约束】内容不能为空";
        }
        if (!styleBody.contains(visualStyle)
                && !normalizeLoosePunctuation(styleBody).contains(normalizeLoosePunctuation(visualStyle))) {
            return "【视觉风格与约束】必须包含输入的 visualStyle";
        }
        Matcher soundMatcher = SOUND_SECTION_HEADER_PATTERN.matcher(normalizedPrompt);
        soundMatcher.region(timelineContentStart, normalizedPrompt.length());
        String timelineBody;
        if (soundMatcher.find()) {
            timelineBody = normalizedPrompt.substring(timelineContentStart, soundMatcher.start()).trim();
            String soundBody = normalizedPrompt.substring(soundMatcher.end()).trim();
            if (!StringUtils.hasText(soundBody) || "无".equals(soundBody) || "无。".equals(soundBody)) {
                return "【声音设计】正文不能为空或仅写「无」";
            }
            soundMatcher.region(soundMatcher.end(), normalizedPrompt.length());
            if (soundMatcher.find()) {
                return "不允许重复出现多个【声音设计】段落";
            }
        } else {
            timelineBody = normalizedPrompt.substring(timelineContentStart).trim();
            if (StringUtils.hasText(shot.dialogueVoiceover()) || StringUtils.hasText(shot.soundEffect())) {
                return "当前镜头存在对白或音效，必须输出【声音设计】段落";
            }
        }
        if (!StringUtils.hasText(timelineBody)) {
            return "【分镜时间轴】内容不能为空";
        }
        int expectedStart = 0;
        boolean hasLine = false;
        for (String rawLine : timelineBody.split("\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            hasLine = true;
            Matcher lineMatcher = TIMELINE_LINE_PATTERN.matcher(line);
            if (!lineMatcher.matches()) {
                return "时间轴行「" + (line.length() > 30 ? line.substring(0, 30) + "…" : line) + "」必须严格匹配「起-止秒（景别与运镜）：内容」";
            }
            int start;
            int end;
            try {
                start = Integer.parseInt(lineMatcher.group(1));
                end = Integer.parseInt(lineMatcher.group(2));
            } catch (NumberFormatException exception) {
                return "时间轴秒数必须为整秒整数";
            }
            if (start != expectedStart || end <= start
                    || !StringUtils.hasText(lineMatcher.group(3))
                    || !StringUtils.hasText(lineMatcher.group(4))) {
                return "时间轴必须从 0 秒开始首尾相接（当前期望起点 " + expectedStart + " 秒，实际为 " + start + "-" + end + " 秒）";
            }
            expectedStart = end;
        }
        if (!hasLine || expectedStart != shot.durationSeconds()) {
            return "时间轴必须完整覆盖 0-" + shot.durationSeconds() + " 秒（当前结束于 " + expectedStart + " 秒）";
        }
        // @图片N 越界与完整性护栏
        if (referenceImages != null && !referenceImages.isEmpty()) {
            int maxRef = referenceImages.size();
            Set<Integer> usedNums = new LinkedHashSet<>();
            Matcher refMatcher = IMAGE_REF_NUMBER_PATTERN.matcher(normalizedPrompt);
            while (refMatcher.find()) {
                int num;
                try {
                    num = Integer.parseInt(refMatcher.group(1));
                } catch (NumberFormatException ignored) {
                    continue;
                }
                if (num <= 0 || num > maxRef) {
                    return "正文引用了不存在的 @图片" + num + "，当前仅提供了 @图片1~@图片" + maxRef;
                }
                usedNums.add(num);
            }
            List<String> missingTags = new ArrayList<>();
            for (int i = 0; i < referenceImages.size(); i++) {
                StoryboardDtos.PromptReferenceImage ref = referenceImages.get(i);
                if (ref == null) {
                    continue;
                }
                int expectedNum = i + 1;
                if (!usedNums.contains(expectedNum)
                        && ("character".equals(ref.assetType()) || "storyboard".equals(ref.assetType()))) {
                    missingTags.add("@图片" + expectedNum + "（" + ref.name() + "）");
                }
            }
            if (!missingTags.isEmpty()) {
                return "【分镜时间轴】遗漏了关键参考图行内引用：" + String.join("、", missingTags);
            }
        }
        if (isPureOffscreenDialogue(shot.dialogueVoiceover())
                && containsPositiveLipSyncInstruction(normalizedPrompt)) {
            return "当前镜头台词为 OS/内心独白/旁白（画外音），禁止写「口型同步」「贴合口型」「对口型」等张嘴要求，请改为人物闭口表情表演并在【声音设计】中写明「不张嘴、不对口型」";
        }
        return null;
    }

    /**
     * 判断镜头台词是否全部为 OS、内心独白、旁白或画外音（仅检查说话人/标记头并继承多行续行状态，绝不扫描说话正文）。
     *
     * @param dialogueVoiceover String 镜头台词或旁白原文
     * @return boolean 存在非空台词行且每行均属于画外音块时返回 true
     */
    private static boolean isPureOffscreenDialogue(String dialogueVoiceover) {
        if (!StringUtils.hasText(dialogueVoiceover)) {
            return false;
        }
        boolean hasLine = false;
        boolean inOffscreenBlock = false;
        for (String rawLine : dialogueVoiceover.replace("\r\n", "\n").replace('\r', '\n').split("\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            hasLine = true;
            int colonIdx = findSpeakerColonIndex(line);
            if (colonIdx > 0 && colonIdx <= 40) {
                String header = line.substring(0, colonIdx);
                String afterColon = line.substring(colonIdx + 1);
                Matcher bracketMatcher = LEADING_BRACKET_MODIFIER_PATTERN.matcher(afterColon);
                if (bracketMatcher.find()) {
                    header = header + bracketMatcher.group();
                }
                if (OFFSCREEN_VOICEOVER_HEADER_PATTERN.matcher(header).find()) {
                    inOffscreenBlock = true;
                } else {
                    return false;
                }
            } else if (LEADING_OFFSCREEN_LINE_PATTERN.matcher(line).find()) {
                inOffscreenBlock = true;
            } else {
                Matcher bracketMatcher = LEADING_BRACKET_MODIFIER_PATTERN.matcher(line);
                if (bracketMatcher.find()
                        && OFFSCREEN_VOICEOVER_HEADER_PATTERN.matcher(bracketMatcher.group()).find()) {
                    inOffscreenBlock = true;
                } else if (!inOffscreenBlock) {
                    return false;
                }
            }
        }
        return hasLine;
    }

    /** 查找行内第一个中英文冒号位置，未找到时返回 -1。 */
    private static int findSpeakerColonIndex(String line) {
        int zhColon = line.indexOf('：');
        int enColon = line.indexOf(':');
        if (zhColon < 0) {
            return enColon;
        }
        if (enColon < 0) {
            return zhColon;
        }
        return Math.min(zhColon, enColon);
    }

    /**
     * 检测提示词中是否存在未被同一分句否定前缀修饰的正向口型同步指令。
     *
     * @param normalizedPrompt String 已规范化换行的提示词全文
     * @return boolean 存在至少一处正向口型同步要求时返回 true
     */
    private static boolean containsPositiveLipSyncInstruction(String normalizedPrompt) {
        Matcher matcher = LIP_SYNC_MENTION_PATTERN.matcher(normalizedPrompt);
        while (matcher.find()) {
            int start = matcher.start();
            int prefixStart = start;
            int minStart = Math.max(0, start - 12);
            while (prefixStart > minStart) {
                char ch = normalizedPrompt.charAt(prefixStart - 1);
                if (ch == '，' || ch == '。' || ch == '；' || ch == '！' || ch == '？' || ch == '、'
                        || ch == ',' || ch == ';' || ch == '\n') {
                    break;
                }
                prefixStart--;
            }
            String clausePrefix = normalizedPrompt.substring(prefixStart, start).trim();
            if (!LIP_SYNC_NEGATION_PREFIX_PATTERN.matcher(clausePrefix).find()) {
                return true;
            }
        }
        return false;
    }

    /**
     * 校验首次生成请求。
     *
     * @param request GenerateStoryboardRequest 生成请求
     * @return void 无返回值
     */
    private void validateGenerateRequest(StoryboardDtos.GenerateStoryboardRequest request) {
        if (request == null) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.storyboardGenerationRequestIsRequired"));
        }
        normalizeRequiredText(request.scriptContent(), "剧本文本");
        normalizeRequiredText(request.instruction(), "分镜描述");
        normalizeRequiredText(request.visualStyle(), "视觉风格");
        normalizeRequiredText(request.model(), "文本模型");
    }

    /**
     * 校验提示词合成请求及当前用户已编辑的镜头、资产。
     *
     * @param request ComposePromptsRequest 合成请求
     * @return void 无返回值
     */
    private void validateComposeRequest(StoryboardDtos.ComposePromptsRequest request) {
        if (request == null) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.promptCompositionRequestIsRequired"));
        }
        normalizeRequiredText(request.scriptContent(), "剧本文本");
        normalizeRequiredText(request.instruction(), "分镜描述");
        normalizeRequiredText(request.visualStyle(), "视觉风格");
        normalizeRequiredText(request.model(), "文本模型");
        if (request.shots() == null || request.shots().isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.atLeastOneShotIsRequired"));
        }
        if (request.shots().size() > StoryboardDtos.MAX_SHOT_COUNT) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMost100Shots"));
        }
        Set<String> assetIds = new LinkedHashSet<>();
        for (StoryboardDtos.StoryboardAsset asset : request.assets() == null ? List.<StoryboardDtos.StoryboardAsset>of() : request.assets()) {
            if (asset == null || !ASSET_KINDS.contains(normalizeRequiredText(asset.kind(), "资产类别"))) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.assetCategoryMustBeCharacterSceneOrProp"));
            }
            String assetId = normalizeRequiredText(asset.id(), "资产标识");
            if (!assetIds.add(assetId)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.assetIDsMustBeUnique"));
            }
            normalizeRequiredText(asset.name(), "资产名称");
        }
        Set<Integer> shotNumbers = new LinkedHashSet<>();
        Set<String> shotIds = new LinkedHashSet<>();
        for (StoryboardDtos.StoryboardShot shot : request.shots()) {
            if (shot == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.shotIsRequired"));
            }
            String shotId = normalizeRequiredText(shot.id(), "镜头标识");
            if (!shotIds.add(shotId)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.shotIDsMustBeUnique"));
            }
            validateShotFields(shot.shotNumber(), shot.durationSeconds(), shot.visualDescription(), shot.shotSize(), shotNumbers, "镜头");
            if (shot.assetIds() == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.shotLinkedAssetsAreRequired"));
            }
            Set<String> associatedAssetIds = new LinkedHashSet<>();
            for (String assetIdValue : shot.assetIds()) {
                String assetId = normalizeRequiredText(assetIdValue, "镜头关联资产标识");
                if (!associatedAssetIds.add(assetId)) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.linkedAssetIDsMustBeUnique"));
                }
                if (!assetIds.contains(assetId)) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.shotReferencesAMissingAsset"));
                }
            }
        }
    }

    /**
     * 校验资产图片任务请求。
     *
     * @param request CreateAssetImageTaskRequest 资产图片任务请求
     * @return void 无返回值
     */
    private void validateAssetImageRequest(StoryboardDtos.CreateAssetImageTaskRequest request) {
        if (request == null) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.assetImageTaskRequestIsRequired"));
        }
        normalizeRequiredText(request.nodeId(), "分镜节点标识");
        normalizeRequiredText(request.visualStyle(), "视觉风格");
        normalizeRequiredText(request.model(), "图片模型");
        if (request.asset() == null || request.settings() == null) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.assetAndImageParametersAreRequired"));
        }
        if (!ASSET_KINDS.contains(normalizeRequiredText(request.asset().kind(), "资产类别"))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.assetCategoryMustBeCharacterSceneOrProp"));
        }
        String sceneViewMode = request.settings().sceneViewMode();
        if (StringUtils.hasText(sceneViewMode) && !SCENE_VIEW_MODES.contains(sceneViewMode.trim())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "场景视图类型不受支持");
        }
        normalizeRequiredText(request.asset().id(), "资产标识");
        normalizeRequiredText(request.asset().name(), "资产名称");
    }

    /**
     * 按资产类别渲染资产图片提示词。
     * <p>模板中整行占位符都取不到值时省略该行，避免留下“描述：”这类空标签行。</p>
     *
     * @param request CreateAssetImageTaskRequest 资产图片任务请求
     * @return String 渲染后的提示词
     */
    private String renderAssetImagePrompt(StoryboardDtos.CreateAssetImageTaskRequest request) {
        StoryboardDtos.StoryboardAsset asset = request.asset();
        String eraAtmosphere = request.settings().eraAtmosphere() == null
                ? "" : request.settings().eraAtmosphere().trim();
        Map<String, String> values = Map.of(
                "name", asset.name().trim(),
                "description", asset.description() == null ? "" : asset.description().trim(),
                "visualStyle", request.visualStyle().trim(),
                "eraAtmosphere", eraAtmosphere);
        List<String> rendered = new ArrayList<>();
        for (String line : readAssetImagePromptSection(asset.kind().trim(), request.settings().sceneViewMode()).split("\n", -1)) {
            Matcher matcher = ASSET_PROMPT_PLACEHOLDER.matcher(line);
            StringBuilder text = new StringBuilder();
            boolean hasPlaceholder = false;
            boolean hasValue = false;
            while (matcher.find()) {
                hasPlaceholder = true;
                String value = values.get(matcher.group(1));
                if (value == null) {
                    log.warn("分镜资产图片提示词模板存在未知占位符: placeholder={}", matcher.group(1));
                    value = "";
                } else if (!value.isEmpty()) {
                    hasValue = true;
                }
                matcher.appendReplacement(text, Matcher.quoteReplacement(value));
            }
            matcher.appendTail(text);
            if (hasPlaceholder && !hasValue) {
                continue;
            }
            rendered.add(text.toString());
        }
        if (rendered.isEmpty()) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.storyboardImagePromptSectionIsEmpty", asset.kind()));
        }
        return String.join("\n", rendered).trim();
    }

    /**
     * 从模板中截取指定资产类别（及场景视图类型）的提示词段落。
     * <p>场景默认或 quadView 读取 {@code # scene}；panoramic/isometric 优先读取 {@code # scene:<mode>}，
     * 模板缺少子段落时回落 {@code # scene}，兼容历史自定义模板。</p>
     *
     * @param kind String 资产类别
     * @param sceneViewMode String 场景视图类型，可为空
     * @return String 该类别对应的提示词段落
     */
    private String readAssetImagePromptSection(String kind, String sceneViewMode) {
        if ("scene".equals(kind) && StringUtils.hasText(sceneViewMode)) {
            String mode = sceneViewMode.trim();
            if (!"quadView".equals(mode)) {
                Optional<String> modeSection = findAssetImagePromptSection("scene:" + mode);
                if (modeSection.isPresent()) {
                    return modeSection.get();
                }
            }
        }
        return findAssetImagePromptSection(kind).orElseThrow(() -> new BusinessException(
                ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.storyboardImagePromptHasNoCategorySection", kind)));
    }

    /**
     * 按段落标记查找资产图片提示词模板内容。
     *
     * @param sectionKey String 段落标题标识（如 scene、scene:isometric）
     * @return Optional&lt;String&gt; 命中的段落正文，未找到时返回空
     */
    private Optional<String> findAssetImagePromptSection(String sectionKey) {
        String currentKey = "";
        List<String> lines = new ArrayList<>();
        for (String line : promptTemplateService.get(PromptTemplateType.IMAGE_STORYBOARD_ASSET).split("\n", -1)) {
            Matcher matcher = ASSET_PROMPT_SECTION.matcher(line);
            if (matcher.matches()) {
                if (sectionKey.equals(currentKey)) {
                    return Optional.of(String.join("\n", lines).trim());
                }
                currentKey = matcher.group(1);
                lines.clear();
                continue;
            }
            if (!currentKey.isEmpty()) {
                lines.add(line);
            }
        }
        if (sectionKey.equals(currentKey)) {
            return Optional.of(String.join("\n", lines).trim());
        }
        return Optional.empty();
    }

    /**
     * 校验镜头关键字段与标准景别。
     *
     * @param shotNumber Integer 镜号
     * @param durationSeconds Integer 时长秒数
     * @param visualDescription String 画面描述
     * @param shotSize String 景别
     * @param shotNumbers Set<Integer> 已出现镜号
     * @param subject String 字段所属对象名称
     * @return void 无返回值
     */
    private void validateShotFields(Integer shotNumber, Integer durationSeconds, String visualDescription, String shotSize,
                                    Set<Integer> shotNumbers, String subject) {
        if (shotNumber == null || shotNumber < 1 || !shotNumbers.add(shotNumber)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.shotNumberMustBeAUniquePositiveInteger", subject));
        }
        if (durationSeconds == null || durationSeconds < 1 || durationSeconds > 600) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.durationMustBeAnIntegerFrom1To600Seconds", subject));
        }
        normalizeRequiredText(visualDescription, subject + "画面描述");
        if (!SHOT_SIZES.contains(normalizeRequiredText(shotSize, subject + "景别"))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidShotSize", subject));
        }
    }

    /**
     * 读取必填文本。
     *
     * @param value String 原始文本
     * @param fieldName String 字段名称
     * @return String 去除首尾空白后的文本
     */
    private String normalizeRequiredText(String value, String fieldName) {
        String normalized = value == null ? "" : value.trim();
        if (!StringUtils.hasText(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.isRequired", fieldName));
        }
        return normalized;
    }

    /**
     * 统一文本换行符。
     *
     * @param value String 原始文本
     * @return String 使用换行符的文本
     */
    private String normalizeLineBreaks(String value) {
        return value.replace("\r\n", "\n").replace('\r', '\n');
    }

    /**
     * 读取可选文本。
     *
     * @param value String 原始文本
     * @return String 去除首尾空白后的文本，缺失时为空字符串
     */
    private String normalizeOptionalText(String value) {
        return value == null ? "" : value.trim();
    }

    /**
     * 判断提示词是否以中文为主。
     *
     * @param value String 提示词
     * @return boolean 汉字数量至少为其他文字字母数量两倍时为true
     */
    private boolean isChinesePrompt(String value) {
        long chineseCharacterCount = 0;
        long otherLetterCount = 0;
        for (int codePoint : value.codePoints().toArray()) {
            Character.UnicodeScript script = Character.UnicodeScript.of(codePoint);
            if (script == Character.UnicodeScript.HAN) {
                chineseCharacterCount++;
            } else if (Character.isLetter(codePoint)) {
                otherLetterCount++;
            }
        }
        return chineseCharacterCount > 0 && chineseCharacterCount >= otherLetterCount * 2;
    }

    /**
     * 移除文本中首次出现的目标子串，避免原样保留的英文视觉风格干扰正文中文占比校验。
     *
     * @param value String 已统一换行符的提示词文本
     * @param target String 需要剔除一次的原样视觉风格文本
     * @return String 剔除首次命中内容后的文本；未命中时返回原文
     */
    private String removeFirstOccurrence(String value, String target) {
        int index = value.indexOf(target);
        if (index < 0) {
            return value;
        }
        return value.substring(0, index) + value.substring(index + target.length());
    }

    /**
     * 读取对用户安全的调用失败摘要。
     *
     * @param exception Throwable 异常
     * @return String 错误摘要
     */
    private String errorMessage(Throwable exception) {
        String message = exception.getMessage();
        return StringUtils.hasText(message) ? message.trim() : "服务暂不可用";
    }

    /**
     * 已规范化的首次生成分镜。
     *
     * @param shots List<StoryboardShot> 镜头列表
     * @param assets List<StoryboardAsset> 资产列表
     */
    private record NormalizedStoryboard(List<StoryboardDtos.StoryboardShot> shots,
                                        List<StoryboardDtos.StoryboardAsset> assets) {
    }
}
