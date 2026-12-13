package com.novanovastudio.agent;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.http.StreamResponse;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.MessageParam;
import com.anthropic.models.messages.RawMessageStreamEvent;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.model.ChatModelBase;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.ModelException;
import io.agentscope.core.model.ModelUtils;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.model.transport.ProxyConfig;
import io.agentscope.extensions.model.anthropic.formatter.AnthropicBaseFormatter;
import io.agentscope.extensions.model.anthropic.formatter.AnthropicChatFormatter;
import io.agentscope.extensions.model.anthropic.formatter.AnthropicResponseParser;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import lombok.extern.slf4j.Slf4j;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 支持旁路采集 Anthropic 原生 {@code cacheCreationInputTokens} 的模型适配器。
 * <p>
 * 请求构造与响应解析完全复用 AgentScope {@link AnthropicChatFormatter} 与 {@link AnthropicResponseParser}，
 * 仅在流式事件进入解析前提取缓存写入 Token 数并写入当前调用的 Reactor Context。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 12:35
 */
@Slf4j
public class CacheWriteAwareAnthropicChatModel extends ChatModelBase {

    /** 默认最大输出 Token（与 AgentScope AnthropicChatModel 保持一致）。 */
    private static final long DEFAULT_MAX_TOKENS = 4096L;

    /** 模型名称。 */
    private final String modelName;

    /** 是否启用流式响应。 */
    private final boolean streamEnabled;

    /** Anthropic 官方 SDK 客户端。 */
    private final AnthropicClient client;

    /** 默认生成参数。 */
    private final GenerateOptions defaultOptions;

    /** AgentScope Anthropic 请求与响应格式化器。 */
    private final AnthropicBaseFormatter formatter;

    /**
     * 构造支持缓存写入 Token 采集的 Anthropic 模型实例。
     *
     * @param baseUrl        String 接口地址
     * @param apiKey         String API 密钥
     * @param modelName      String 模型名称
     * @param streamEnabled  boolean 是否流式输出
     * @param defaultOptions GenerateOptions 默认生成参数
     * @param formatter      AnthropicBaseFormatter 请求响应格式化器
     * @param proxy          ProxyConfig 可选代理配置
     * @param cacheTtl       String 可选缓存 TTL
     */
    public CacheWriteAwareAnthropicChatModel(
            String baseUrl,
            String apiKey,
            String modelName,
            boolean streamEnabled,
            GenerateOptions defaultOptions,
            AnthropicBaseFormatter formatter,
            ProxyConfig proxy,
            String cacheTtl) {
        this.modelName = modelName;
        this.streamEnabled = streamEnabled;
        this.defaultOptions = defaultOptions != null ? defaultOptions : GenerateOptions.builder().build();
        this.formatter = formatter != null ? formatter : new AnthropicChatFormatter();
        this.formatter.cacheTtl(cacheTtl);

        AnthropicOkHttpClient.Builder clientBuilder = AnthropicOkHttpClient.builder();
        if (apiKey != null) {
            clientBuilder.apiKey(apiKey);
        }
        if (baseUrl != null) {
            clientBuilder.baseUrl(baseUrl);
        }
        if (proxy != null) {
            clientBuilder.proxy(proxy.toJavaProxy());
        }
        this.client = clientBuilder.build();
    }

    /** 创建 Builder 实例。 */
    public static Builder builder() {
        return new Builder();
    }

    @Override
    protected Flux<ChatResponse> doStream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
        Instant startTime = Instant.now();
        Flux<ChatResponse> responseFlux = Flux.deferContextual(ctx -> {
            try {
                MessageCreateParams.Builder paramsBuilder = MessageCreateParams.builder()
                        .model(modelName)
                        .maxTokens(DEFAULT_MAX_TOKENS);
                GenerateOptions mergedOptions = GenerateOptions.mergeOptions(options, defaultOptions);
                boolean useCacheControl = mergedOptions != null && Boolean.TRUE.equals(mergedOptions.getCacheControl());

                formatter.applySystemMessage(paramsBuilder, messages, useCacheControl);
                List<Msg> conversationMessages = messages;
                if (messages != null && !messages.isEmpty() && messages.get(0).getRole() == MsgRole.SYSTEM) {
                    conversationMessages = messages.subList(1, messages.size());
                }
                List<MessageParam> formattedMessages = formatter.format(conversationMessages);
                if (useCacheControl) {
                    formattedMessages = formatter.applyCacheControl(formattedMessages);
                }
                for (MessageParam messageParam : formattedMessages) {
                    paramsBuilder.addMessage(messageParam);
                }
                formatter.applyOptions(paramsBuilder, options, defaultOptions);
                if (tools != null && !tools.isEmpty()) {
                    formatter.applyTools(paramsBuilder, tools);
                }
                MessageCreateParams params = paramsBuilder.build();

                AtomicLong cacheWriteRef = ctx.getOrDefault(CacheWriteUsageSupport.CACHE_WRITE_TOKENS_CONTEXT_KEY, null);
                if (cacheWriteRef != null) {
                    cacheWriteRef.set(0L);
                }

                if (streamEnabled) {
                    StreamResponse<RawMessageStreamEvent> streamResponse = client.messages().createStreaming(params);
                    Flux<RawMessageStreamEvent> eventFlux = Flux.fromStream(streamResponse.stream())
                            .subscribeOn(Schedulers.boundedElastic())
                            .doOnNext(event -> CacheWriteUsageSupport.recordAnthropicStreamEvent(event, cacheWriteRef));
                    return AnthropicResponseParser.parseStreamEvents(eventFlux, startTime)
                            .doFinally(signalType -> {
                                try {
                                    streamResponse.close();
                                } catch (Exception closeError) {
                                    log.debug("关闭 Anthropic 流式响应失败", closeError);
                                }
                            });
                }

                return Mono.fromFuture(client.async().messages().create(params))
                        .map(message -> {
                            if (message != null && message.usage() != null) {
                                CacheWriteUsageSupport.recordAnthropicUsage(message.usage(), cacheWriteRef);
                            }
                            return formatter.parseResponse(message, startTime);
                        })
                        .flux();
            } catch (Exception exception) {
                return Flux.error(new ModelException(
                        "Anthropic API call failed: " + exception.getMessage(),
                        exception,
                        modelName,
                        "anthropic"));
            }
        });
        return ModelUtils.applyTimeoutAndRetry(responseFlux, options, defaultOptions, modelName, "anthropic");
    }

    @Override
    public String getModelName() {
        return modelName;
    }

    /** {@link CacheWriteAwareAnthropicChatModel} 建造器。 */
    public static final class Builder {
        private String baseUrl;
        private String apiKey;
        private String modelName;
        private boolean streamEnabled = true;
        private GenerateOptions defaultOptions;
        private AnthropicBaseFormatter formatter;
        private ProxyConfig proxy;
        private String cacheTtl;

        public Builder baseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
            return this;
        }

        public Builder apiKey(String apiKey) {
            this.apiKey = apiKey;
            return this;
        }

        public Builder modelName(String modelName) {
            this.modelName = modelName;
            return this;
        }

        public Builder stream(boolean streamEnabled) {
            this.streamEnabled = streamEnabled;
            return this;
        }

        public Builder defaultOptions(GenerateOptions defaultOptions) {
            this.defaultOptions = defaultOptions;
            return this;
        }

        public Builder formatter(AnthropicBaseFormatter formatter) {
            this.formatter = formatter;
            return this;
        }

        public Builder proxy(ProxyConfig proxy) {
            this.proxy = proxy;
            return this;
        }

        public Builder cacheTtl(String cacheTtl) {
            this.cacheTtl = cacheTtl;
            return this;
        }

        public CacheWriteAwareAnthropicChatModel build() {
            return new CacheWriteAwareAnthropicChatModel(
                    baseUrl, apiKey, modelName, streamEnabled, defaultOptions, formatter, proxy, cacheTtl);
        }
    }
}
