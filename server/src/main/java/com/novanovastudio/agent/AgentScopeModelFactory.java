package com.novanovastudio.agent;

import com.novanovastudio.service.ChannelModelConfigService;
import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiProviderAdapterRegistry;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.ThinkingEffortSupport;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.TextTokenBillingService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.model.transport.HttpTransportFactory;
import io.agentscope.extensions.model.dashscope.DashScopeChatModel;
import io.agentscope.extensions.model.gemini.GeminiChatModel;
import io.agentscope.extensions.model.openai.OpenAIChatModel;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 将平台默认文本模型配置适配为 AgentScope Model。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-23 00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class AgentScopeModelFactory {

    /** 平台配置服务 */
    private final PersistenceService persistenceService;

    /** AI渠道与模型配置服务。 */
    private final ChannelModelConfigService channelModelConfigService;
    /** 资源实际归属。 */
    private final com.novanovastudio.repository.TeamRepository teamRepository;
    /** 每次外部模型调用前重新检查团队。 */
    private final com.novanovastudio.service.TeamTaskScopeService teamTaskScopeService;
    /** 供应商适配器注册表 */
    private final AiProviderAdapterRegistry adapterRegistry;

    /** 模型调用成功率统计服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.novanovastudio.service.ModelSuccessRateService modelSuccessRateService;

    /** 文本模型按 Token 实时计费服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private TextTokenBillingService textTokenBillingService;

    /**
     * 设置 Token 计费服务，供单元测试直接注入。
     *
     * @param textTokenBillingService TextTokenBillingService 计费服务
     */
    public void setTextTokenBillingService(TextTokenBillingService textTokenBillingService) {
        this.textTokenBillingService = textTokenBillingService;
    }

    /**
     * 读取平台默认文本模型的完整解析结果（无计费装饰，供生图/生视频页与内部辅助调用）。
     *
     * @return Mono<TextModelSelection> 默认文本模型配置
     */
    public Mono<TextModelSelection> defaultTextModelSelection() {
        return Mono.deferContextual(modelContext -> teamTaskScopeService.requireCurrentActive()
                .then(Mono.zip(channelModelConfigService.getPlatformAiChannels(), channelModelConfigService.getPlatformModelConfigs()))
                .flatMap(tuple -> {
                    List<AiTaskDtos.AiChannelConfig> channels = tuple.getT1();
                    java.util.Optional<ResolvedTextModel> selectedModel = tuple.getT2().stream()
                            .filter(config -> AiTaskTypes.TEXT.equals(config.modelType()) && Boolean.TRUE.equals(config.defaultModel()))
                            .map(config -> channels.stream()
                                    .filter(channel -> config.channelId().equals(channel.id())
                                            && channel.models() != null
                                            && channel.models().contains(config.modelName())
                                            && StringUtils.hasText(channel.baseUrl())
                                            && StringUtils.hasText(channel.apiKey())
                                            && adapterRegistry.supports(channel, AiTaskTypes.TEXT))
                                    .findFirst()
                                    .map(channel -> new ResolvedTextModel(
                                            new AiTaskDtos.AiChannelConfig(channel.id(), channel.name(), channel.baseUrl(), channel.apiKey(), channel.apiFormat(), List.of(config.modelName())),
                                            config)))
                            .flatMap(java.util.Optional::stream)
                            .findFirst();
                    return selectedModel.map(model -> toTextModelSelection(model.channel(), model.config(), modelContext))
                            .orElseGet(() -> Mono.error(new IllegalStateException("未配置可用的默认文本模型")));
                }));
    }

    /**
     * 读取平台配置的默认文本模型并创建AgentScope模型（免费路径，不计费）。
     *
     * @return Mono<Model> AgentScope模型
     */
    public Mono<Model> defaultTextModel() {
        return defaultTextModelSelection().map(TextModelSelection::agentModel);
    }

    /**
     * 解析或回退到默认文本模型，并绑定按 Token 实时计费装饰器。
     *
     * @param selectedModel  String 可选模型编码（channelId::modelName），为空时回退平台默认文本模型
     * @param billingContext TokenBillingContext 本次调用链路的账务归属上下文
     * @return Mono<TextModelSelection> 带实时 Token 计费能力的模型选择
     */
    public Mono<TextModelSelection> resolveBillableTextModel(String selectedModel, TokenBillingContext billingContext) {
        return Mono.deferContextual(modelContext -> {
            Mono<TextModelSelection> base = StringUtils.hasText(selectedModel)
                    ? resolveTextModel(selectedModel)
                    : defaultTextModelSelection();
            return base.map(selection -> wrapSelectionWithBilling(selection, billingContext, modelContext));
        });
    }

    /**
     * 读取平台默认文本模型并绑定按 Token 实时计费装饰器。
     *
     * @param billingContext TokenBillingContext 本次调用链路的账务归属上下文
     * @return Mono<TextModelSelection> 带实时 Token 计费能力的默认文本模型
     */
    public Mono<TextModelSelection> defaultBillableTextModel(TokenBillingContext billingContext) {
        return resolveBillableTextModel(null, billingContext);
    }

    /**
     * 解析用户明确选择的文本模型，供独立业务Agent调用并读取模型配置。
     *
     * @param selectedModel String 前端传入的channelId::model编码
     * @return Mono<TextModelSelection> 已校验的AgentScope模型与计费配置
     */
    public Mono<TextModelSelection> resolveTextModel(String selectedModel) {
        if (!StringUtils.hasText(selectedModel)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.selectATextModelForCurrentOperation")));
        }
        String normalizedModel = selectedModel.trim();
        int separatorIndex = normalizedModel.indexOf("::");
        if (separatorIndex <= 0 || separatorIndex >= normalizedModel.length() - 2) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidSelectedTextModel")));
        }
        String channelId = normalizedModel.substring(0, separatorIndex);
        String modelName = normalizedModel.substring(separatorIndex + 2);
        return Mono.deferContextual(modelContext -> teamTaskScopeService.requireCurrentActive().then(Mono.zip(channelModelConfigService.getPlatformAiChannels(), channelModelConfigService.getPlatformModelConfigs())
                .flatMap(tuple -> {
                    PersistenceDtos.ModelConfig modelConfig = tuple.getT2().stream()
                            .filter(config -> AiTaskTypes.TEXT.equals(config.modelType())
                                    && channelId.equals(config.channelId())
                                    && modelName.equals(config.modelName()))
                            .findFirst()
                            .orElse(null);
                    if (modelConfig == null) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.textModelUnavailableAskTheAdministratorToCheckItsConfiguration")));
                    }
                    AiTaskDtos.AiChannelConfig channel = tuple.getT1().stream()
                            .filter(item -> channelId.equals(item.id())
                                    && item.models() != null
                                    && item.models().contains(modelName)
                                    && StringUtils.hasText(item.baseUrl())
                                    && StringUtils.hasText(item.apiKey())
                                    && adapterRegistry.supports(item, AiTaskTypes.TEXT))
                            .findFirst()
                            .orElse(null);
                    if (channel == null) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.textModelChannelUnavailableAskTheAdministratorToCheckIt")));
                    }
                    BigDecimal creditCost = modelConfig.creditCost() == null ? BigDecimal.ZERO : modelConfig.creditCost();
                    if (CreditAmounts.of(creditCost).compareTo(CreditAmounts.of(0)) < 0) {
                        return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidTextModelCreditConfiguration")));
                    }
                    AiTaskDtos.AiChannelConfig scopedChannel = new AiTaskDtos.AiChannelConfig(
                            channel.id(), channel.name(), channel.baseUrl(), channel.apiKey(), channel.apiFormat(), List.of(modelName));
                    return toTextModelSelection(scopedChannel, modelConfig, modelContext);
                })));
    }

    private Mono<TextModelSelection> toTextModelSelection(AiTaskDtos.AiChannelConfig channel,
                                                          PersistenceDtos.ModelConfig modelConfig,
                                                          reactor.util.context.ContextView modelContext) {
        BigDecimal creditCost = modelConfig.creditCost() == null ? BigDecimal.ZERO : modelConfig.creditCost();
        TextBillingConfiguration billingConfig = modelConfig.textBillingConfiguration() == null
                ? TextBillingConfiguration.zero() : modelConfig.textBillingConfiguration();
        String normalizedValue = modelConfig.channelId() + "::" + modelConfig.modelName();
        return teamRepository.findResource("model", modelConfig.id()).map(resource -> new TextModelSelection(
                guardModel(createModel(channel, thinkingEnabled(modelConfig.thinkingEnabled()), reasoningEffort(modelConfig.reasoningEffort()),
                        modelConfig.customBodyParameters(), billingConfig.effectiveTextProtocol()), modelConfig.id(), modelContext),
                modelConfig.id(),
                normalizedValue,
                modelConfig.modelName(),
                channel.name(),
                creditCost,
                resource.getLongValue("teamId"),
                billingConfig));
    }

    /**
     * 为已解析的基础文本模型选择动态绑定按 Token 实时计费上下文（用于任务拆单元独立统计同时共用合并账单）。
     *
     * @param baseSelection  TextModelSelection 基础文本模型选择
     * @param billingContext TokenBillingContext 账务上下文
     * @param modelContext   ContextView Reactor 团队上下文
     * @return TextModelSelection 绑定实时计费装饰器后的模型选择
     */
    public TextModelSelection bindBilling(TextModelSelection baseSelection,
                                          TokenBillingContext billingContext,
                                          reactor.util.context.ContextView modelContext) {
        return wrapSelectionWithBilling(baseSelection, billingContext, modelContext);
    }

    private TextModelSelection wrapSelectionWithBilling(TextModelSelection selection,
                                                        TokenBillingContext billingContext,
                                                        reactor.util.context.ContextView modelContext) {
        if (billingContext == null) {
            return selection;
        }
        reactor.util.context.ContextView billingReactorContext = selection.ownerTeamId() > 0
                ? reactor.util.context.Context.of(modelContext)
                        .put(com.novanovastudio.security.TeamScope.WALLET_KEY, selection.ownerTeamId())
                : modelContext;
        Model billableModel = wrapWithTokenBilling(
                selection.agentModel(),
                selection.modelConfigId(),
                selection.modelName(),
                selection.billingConfiguration(),
                billingContext,
                billingReactorContext);
        return new TextModelSelection(
                billableModel,
                selection.modelConfigId(),
                selection.modelValue(),
                selection.modelName(),
                selection.provider(),
                selection.creditCost(),
                selection.ownerTeamId(),
                selection.billingConfiguration());
    }

    private Model wrapWithTokenBilling(Model delegate,
                                       String modelConfigId,
                                       String modelName,
                                       TextBillingConfiguration billingConfig,
                                       TokenBillingContext billingContext,
                                       reactor.util.context.ContextView modelContext) {
        TextBillingConfiguration billing = billingConfig == null ? TextBillingConfiguration.zero() : billingConfig;
        return new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                Mono<Void> balanceCheck = (textTokenBillingService != null && billing.hasPositiveRate())
                        ? textTokenBillingService.requirePositiveBalance(
                                billingContext.userId(), modelConfigId, billing, billingContext.operationName())
                        : Mono.empty();
                return balanceCheck.thenMany(Flux.defer(() -> {
                    AtomicReference<ChatUsage> latestUsage = new AtomicReference<>();
                    AtomicLong cacheWriteTokensRef = new AtomicLong(0L);
                    StringBuilder outputChars = new StringBuilder();
                    AtomicBoolean settled = new AtomicBoolean(false);
                    AtomicBoolean errored = new AtomicBoolean(false);

                    Flux<ChatResponse> upstream = delegate.stream(messages, tools, options)
                            .contextWrite(context -> context.put(
                                    CacheWriteUsageSupport.CACHE_WRITE_TOKENS_CONTEXT_KEY, cacheWriteTokensRef))
                            .doOnNext(response -> {
                                if (response == null) {
                                    return;
                                }
                                ChatUsage usage = response.getUsage();
                                if (usage != null && (usage.getInputTokens() > 0
                                        || usage.getOutputTokens() > 0 || usage.getCachedTokens() > 0)) {
                                    latestUsage.set(usage);
                                }
                                synchronized (outputChars) {
                                    TokenEstimator.appendOutputBlocks(response.getContent(), outputChars);
                                }
                            })
                            .doOnError(error -> errored.set(true))
                            .doOnCancel(() -> {
                                if (errored.get() || !settled.compareAndSet(false, true)) {
                                    return;
                                }
                                ChatUsage usage = latestUsage.get();
                                String capturedOutput;
                                synchronized (outputChars) {
                                    capturedOutput = outputChars.toString();
                                }
                                if (usage == null && capturedOutput.isEmpty()) {
                                    return;
                                }
                                settleStreamUsage(billingContext, modelConfigId, modelName, billing,
                                        messages, tools, usage, cacheWriteTokensRef.get(), capturedOutput)
                                        .contextWrite(context -> context.putAll(modelContext))
                                        .subscribe(ignored -> { },
                                                err -> log.error("取消后Token扣费结算失败: modelConfigId={}, operation={}",
                                                        modelConfigId, billingContext.operationName(), err));
                            });

                    return upstream.concatWith(Flux.defer(() -> {
                        if (errored.get() || !settled.compareAndSet(false, true)) {
                            return Flux.empty();
                        }
                        ChatUsage usage = latestUsage.get();
                        String capturedOutput;
                        synchronized (outputChars) {
                            capturedOutput = outputChars.toString();
                        }
                        return settleStreamUsage(billingContext, modelConfigId, modelName, billing,
                                messages, tools, usage, cacheWriteTokensRef.get(), capturedOutput)
                                .contextWrite(context -> context.putAll(modelContext))
                                .thenMany(Flux.empty());
                    }));
                })).contextWrite(context -> context.putAll(modelContext));
            }

            @Override public String getModelName() { return delegate.getModelName(); }
            @Override public boolean supportsNativeStructuredOutput() { return delegate.supportsNativeStructuredOutput(); }
            @Override public boolean supportsNativeStructuredOutputWithTools() { return delegate.supportsNativeStructuredOutputWithTools(); }
            @Override public int getContextWindowSize() { return delegate.getContextWindowSize(); }
        };
    }

    private Mono<BigDecimal> settleStreamUsage(TokenBillingContext billingContext,
                                               String modelConfigId,
                                               String modelName,
                                               TextBillingConfiguration billing,
                                               List<Msg> messages,
                                               List<ToolSchema> tools,
                                               ChatUsage usage,
                                               long cacheWriteTokens,
                                               String capturedOutput) {
        if (textTokenBillingService == null) {
            return Mono.just(BigDecimal.ZERO);
        }
        boolean estimated = usage == null;
        if (estimated && (capturedOutput == null || capturedOutput.isEmpty())) {
            return Mono.just(BigDecimal.ZERO);
        }
        long inputTokens = estimated
                ? TokenEstimator.estimateInputTokens(messages, tools)
                : Math.max(0L, usage.getInputTokens());
        long outputTokens = estimated
                ? TokenEstimator.estimateTextTokens(capturedOutput)
                : Math.max(0L, usage.getOutputTokens());
        long cachedTokens = estimated ? 0L : Math.max(0L, usage.getCachedTokens());
        long safeCacheWriteTokens = estimated ? 0L : Math.max(0L, cacheWriteTokens);
        return textTokenBillingService.settleCall(
                billingContext, modelConfigId, modelName, billing,
                inputTokens, outputTokens, cachedTokens, safeCacheWriteTokens, estimated);
    }

    /**
     * 每次模型调用前重查授权，已发出的调用仍按原参数收尾。
     * @param model 创建时的模型参数
     * @param modelConfigId 固定模型标识
     * @param modelContext 模型创建时的原用户与空间
     * @return 带派发权限检查的模型
     */
    private Model guardModel(Model model, String modelConfigId, reactor.util.context.ContextView modelContext) {
        return new Model() {
            /** @param messages 消息 @param tools 工具 @param options 参数 @return 已验证的响应流 */
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                return teamTaskScopeService.requireCurrentActive().then(channelModelConfigService.getPlatformModelConfigs()
                        .filter(models -> models.stream().anyMatch(config -> modelConfigId.equals(config.id())))
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "模型授权已失效，停止后续调用"))))
                        .thenMany(Flux.defer(() -> {
                            java.util.concurrent.atomic.AtomicBoolean recorded = new java.util.concurrent.atomic.AtomicBoolean(false);
                            return model.stream(messages, tools, options)
                                    .doOnComplete(() -> {
                                        if (recorded.compareAndSet(false, true) && modelSuccessRateService != null) {
                                            modelSuccessRateService.recordCallResultAsync(modelConfigId, true);
                                        }
                                    })
                                    .doOnError(error -> {
                                        if (recorded.compareAndSet(false, true) && modelSuccessRateService != null) {
                                            modelSuccessRateService.recordCallResultAsync(modelConfigId, false);
                                        }
                                    })
                                    .doOnCancel(() -> recorded.set(true));
                        }))
                        .contextWrite(context -> context.putAll(modelContext));
            }
            /** @return 模型名称 */
            @Override public String getModelName() { return model.getModelName(); }
            /** @return 原生结构化能力 */
            @Override public boolean supportsNativeStructuredOutput() { return model.supportsNativeStructuredOutput(); }
            /** @return 原生工具结构化能力 */
            @Override public boolean supportsNativeStructuredOutputWithTools() { return model.supportsNativeStructuredOutputWithTools(); }
            /** @return 上下文窗口 */
            @Override public int getContextWindowSize() { return model.getContextWindowSize(); }
        };
    }

    /**
     * 为单次故事知识库快速分析请求设置管理员验证的最大输出Token数。
     * @param model Model 原模型
     * @param maximumOutputTokens int 最大输出Token数
     * @return Model 限制输出的模型
     */
    public Model withOutputLimit(Model model, int maximumOutputTokens) {
        return new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                GenerateOptions limited = GenerateOptions.mergeOptions(
                        GenerateOptions.builder().maxTokens(maximumOutputTokens).build(), options);
                return model.stream(messages, tools, limited);
            }

            @Override
            public String getModelName() { return model.getModelName(); }

            @Override
            public boolean supportsNativeStructuredOutput() { return model.supportsNativeStructuredOutput(); }

            @Override
            public boolean supportsNativeStructuredOutputWithTools() { return model.supportsNativeStructuredOutputWithTools(); }

            @Override
            public int getContextWindowSize() { return model.getContextWindowSize(); }
        };
    }

    /**
     * 按渠道格式创建AgentScope模型。
     *
     * @param channel AiChannelConfig 文本模型渠道
     * @return Model AgentScope模型
     */
    Model createModel(AiTaskDtos.AiChannelConfig channel) {
        return createModel(channel, true, "high", new JSONObject());
    }

    /**
     * 按渠道和思考配置创建AgentScope模型。
     *
     * @param channel AiChannelConfig 文本模型渠道
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @return Model AgentScope模型
     */
    Model createModel(AiTaskDtos.AiChannelConfig channel, boolean thinkingEnabled, String reasoningEffort) {
        return createModel(channel, thinkingEnabled, reasoningEffort, new JSONObject());
    }

    /**
     * 按渠道、思考配置和自定义请求体参数创建AgentScope模型。
     *
     * @param channel AiChannelConfig 文本模型渠道
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @param customBodyParameters JSONObject 自定义JSON请求体参数
     * @return Model AgentScope模型
     */
    Model createModel(AiTaskDtos.AiChannelConfig channel, boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        return createModel(channel, thinkingEnabled, reasoningEffort, customBodyParameters,
                TextBillingConfiguration.TEXT_PROTOCOL_CHAT_COMPLETIONS);
    }

    /**
     * 按渠道、思考配置、自定义请求体参数和文本请求协议创建AgentScope模型。
     *
     * @param channel AiChannelConfig 文本模型渠道
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @param customBodyParameters JSONObject 自定义JSON请求体参数
     * @param textProtocol String 文本请求协议（chatCompletions / responses）
     * @return Model AgentScope模型
     */
    Model createModel(AiTaskDtos.AiChannelConfig channel, boolean thinkingEnabled, String reasoningEffort,
                      JSONObject customBodyParameters, String textProtocol) {
        String modelName = channel.models().getFirst();
        boolean useResponses = TextBillingConfiguration.TEXT_PROTOCOL_RESPONSES.equalsIgnoreCase(textProtocol);
        return switch (adapterRegistry.normalizeApiFormat(channel.apiFormat())) {
            case "openai" -> useResponses
                    ? new StructuredOutputFallbackModel(OpenAIResponsesChatModel.builder()
                            .apiKey(channel.apiKey()).baseUrl(channel.baseUrl())
                            .httpTransport(CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault()))
                            .modelName(modelName).thinkingEnabled(thinkingEnabled).reasoningEffort(reasoningEffort)
                            .customBodyParameters(customBodyParameters).build())
                    : new StructuredOutputFallbackModel(OpenAIChatModel.builder()
                            .apiKey(channel.apiKey()).baseUrl(channel.baseUrl()).endpointPath("/chat/completions")
                            .httpTransport(CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault()))
                            .modelName(modelName).stream(true).generateOptions(openAiGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build());
            case "openrouter" -> new StructuredOutputFallbackModel(OpenAIChatModel.builder()
                    .apiKey(channel.apiKey()).baseUrl(channel.baseUrl()).endpointPath("/chat/completions")
                    .httpTransport(CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault()))
                    .modelName(modelName).stream(true).generateOptions(openRouterGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build());
            case "nana" -> useResponses
                    ? new StructuredOutputFallbackModel(OpenAIResponsesChatModel.builder()
                            .apiKey(channel.apiKey()).baseUrl(AiHttpClient.buildNanaBaseUrl(channel.baseUrl()))
                            .httpTransport(CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault()))
                            .modelName(modelName).thinkingEnabled(thinkingEnabled).reasoningEffort(reasoningEffort)
                            .customBodyParameters(customBodyParameters).build())
                    : new StructuredOutputFallbackModel(OpenAIChatModel.builder()
                            .apiKey(channel.apiKey()).baseUrl(AiHttpClient.buildNanaBaseUrl(channel.baseUrl())).endpointPath("/chat/completions")
                            .httpTransport(CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault()))
                            .modelName(modelName).stream(true)
                            .generateOptions(openAiGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build());
            case "gemini" -> GeminiChatModel.builder()
                    .apiKey(channel.apiKey()).baseUrl(channel.baseUrl()).modelName(modelName).streamEnabled(true)
                    .defaultOptions(geminiGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build();
            case "anthropic" -> CacheWriteAwareAnthropicChatModel.builder()
                    .apiKey(channel.apiKey()).baseUrl(channel.baseUrl()).modelName(modelName).stream(true)
                    .defaultOptions(anthropicGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build();
            case "dashscope" -> DashScopeChatModel.builder()
                    .apiKey(channel.apiKey()).baseUrl(AiHttpClient.normalizeDashScopeBaseUrl(channel.baseUrl()))
                    .modelName(modelName).stream(true).enableThinking(thinkingEnabled)
                    .defaultOptions(dashScopeGenerateOptions(thinkingEnabled, reasoningEffort, customBodyParameters)).build();
            default -> throw new IllegalStateException("AgentScope暂不支持该文本渠道格式: " + channel.apiFormat());
        };
    }

    /**
     * 构建Gemini文本调用的思考参数。
     * <p>
     * Gemini 2.5 Pro及非思考模型传入 thinkingBudget=0 会触发400错误，因此关闭思考模式时不设置 thinkingBudget。
     *
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @param customBodyParameters JSONObject 自定义JSON请求体参数
     * @return GenerateOptions AgentScope生成参数
     */
    private GenerateOptions geminiGenerateOptions(boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        GenerateOptions.Builder builder = GenerateOptions.builder()
                .additionalBodyParams(customBodyParameters == null ? Map.of() : customBodyParameters);
        if (thinkingEnabled) {
            ThinkingEffortSupport.geminiThinkingBudget(reasoningEffort).ifPresent(builder::thinkingBudget);
        }
        return builder.build();
    }

    /**
     * 构建Anthropic文本调用的思考参数。
     * <p>
     * 开启时按官方 Messages API 写入 thinking.type=enabled 与 budget_tokens；关闭时不注入该字段以兼容非思考模型。
     *
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @param customBodyParameters JSONObject 自定义JSON请求体参数
     * @return GenerateOptions AgentScope生成参数
     */
    private GenerateOptions anthropicGenerateOptions(boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        GenerateOptions.Builder builder = GenerateOptions.builder()
                .cacheControl(true)
                .additionalBodyParams(customBodyParameters == null ? Map.of() : customBodyParameters);
        if (thinkingEnabled) {
            int budgetTokens = ThinkingEffortSupport.anthropicThinkingBudget(reasoningEffort);
            builder.additionalBodyParam("thinking", Map.of("type", "enabled", "budget_tokens", budgetTokens));
        }
        return builder.build();
    }

    /**
     * 构建DashScope原生文本调用的思考与扩展请求体参数。
     *
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @param customBodyParameters JSONObject 自定义JSON请求体参数
     * @return GenerateOptions AgentScope生成参数
     */
    private GenerateOptions dashScopeGenerateOptions(boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        GenerateOptions.Builder builder = GenerateOptions.builder()
                .additionalBodyParams(customBodyParameters == null ? Map.of() : customBodyParameters);
        if (thinkingEnabled) {
            ThinkingEffortSupport.geminiThinkingBudget(reasoningEffort).ifPresent(builder::thinkingBudget);
        }
        return builder.build();
    }

    /**
     * 构建OpenAI兼容文本调用的思考参数。
     *
     * @param thinkingEnabled boolean 是否开启思考模式
     * @param reasoningEffort String 思考强度
     * @return GenerateOptions AgentScope生成参数
     */
    /** OpenRouter 使用 Chat Completions。开启思考时写 reasoning，关闭时不附带思考字段。 */
    private GenerateOptions openRouterGenerateOptions(boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        GenerateOptions.Builder builder = GenerateOptions.builder()
                .additionalBodyParams(customBodyParameters == null ? Map.of() : customBodyParameters);
        if (thinkingEnabled) {
            builder.additionalBodyParam("reasoning", ThinkingEffortSupport.openRouterReasoningParam(reasoningEffort));
        }
        return builder.build();
    }

    private GenerateOptions openAiGenerateOptions(boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters) {
        GenerateOptions.Builder builder = GenerateOptions.builder()
                .additionalBodyParams(customBodyParameters == null ? Map.of() : customBodyParameters)
                .additionalBodyParam("thinking", Map.of("type", thinkingEnabled ? "enabled" : "disabled"));
        if (thinkingEnabled) {
            ThinkingEffortSupport.openAiReasoningEffort(reasoningEffort).ifPresent(builder::reasoningEffort);
        }
        return builder.build();
    }

    /**
     * 获取思考模式开关。
     *
     * @param enabled Boolean 配置的开关
     * @return boolean 缺省时开启
     */
    private boolean thinkingEnabled(Boolean enabled) {
        return enabled == null || Boolean.TRUE.equals(enabled);
    }

    /**
     * 获取合法的思考强度。
     *
     * @param effort String 配置的强度
     * @return String default/low/medium/high/max
     */
    private String reasoningEffort(String effort) {
        return ThinkingEffortSupport.normalizeOrDefault(effort);
    }

    /**
     * 默认文本模型解析结果。
     *
     * @param channel AiChannelConfig 文本模型渠道
     * @param config ModelConfig 文本模型配置
     */
    private record ResolvedTextModel(AiTaskDtos.AiChannelConfig channel, PersistenceDtos.ModelConfig config) {
    }

    /**
     * 已解析的文本模型与计费配置。
     *
     * @param agentModel           Model AgentScope模型实例
     * @param modelConfigId        String 模型配置标识
     * @param modelValue           String 渠道模型编码
     * @param modelName            String 模型名称
     * @param provider             String 渠道名称
     * @param creditCost           BigDecimal 兼容字段
     * @param ownerTeamId          long 所属团队空间标识
     * @param billingConfiguration TextBillingConfiguration Token 计费与知识库容量配置
     */
    public record TextModelSelection(Model agentModel, String modelConfigId, String modelValue, String modelName,
                                     String provider, BigDecimal creditCost, long ownerTeamId,
                                     TextBillingConfiguration billingConfiguration) {
        /** 兼容不包含 TextBillingConfiguration 的旧构造调用。 */
        public TextModelSelection(Model agentModel, String modelConfigId, String modelValue, String modelName,
                                  String provider, BigDecimal creditCost, long ownerTeamId) {
            this(agentModel, modelConfigId, modelValue, modelName, provider, creditCost, ownerTeamId,
                    TextBillingConfiguration.zero());
        }
    }

    /**
     * OpenAI兼容模型的结构化输出适配器。
     * <p>
     * 部分兼容渠道不支持response_format JSON Schema参数，统一改用AgentScope的generate_response工具回退路径。
     */
    private static final class StructuredOutputFallbackModel implements Model {

        /** 实际执行请求的模型 */
        private final Model delegate;

        /**
         * 创建结构化输出回退模型。
         *
         * @param delegate Model 实际执行请求的模型
         */
        private StructuredOutputFallbackModel(Model delegate) {
            this.delegate = delegate;
        }

        /**
         * 转发模型流式请求。
         *
         * @param messages List<Msg> 对话消息
         * @param tools List<ToolSchema> 可调用工具
         * @param options GenerateOptions 生成参数
         * @return Flux<ChatResponse> 模型流式响应
         */
        @Override
        public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            return delegate.stream(messages, tools, options);
        }

        /**
         * 获取实际模型名称。
         *
         * @return String 模型名称
         */
        @Override
        public String getModelName() {
            return delegate.getModelName();
        }

        /**
         * 声明不使用原生结构化输出，避免上游收到response_format参数。
         *
         * @return boolean 始终为false
         */
        @Override
        public boolean supportsNativeStructuredOutput() {
            return false;
        }

        /**
         * 获取实际模型的上下文窗口大小。
         *
         * @return int 上下文窗口大小
         */
        @Override
        public int getContextWindowSize() {
            return delegate.getContextWindowSize();
        }
    }
}
