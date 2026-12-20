package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageDeltaUsage;
import com.anthropic.models.messages.RawMessageStreamEvent;
import com.anthropic.models.messages.Usage;
import io.agentscope.core.model.transport.HttpRequest;
import io.agentscope.core.model.transport.HttpResponse;
import io.agentscope.core.model.transport.HttpTransport;
import io.agentscope.core.model.transport.HttpTransportException;
import java.util.concurrent.atomic.AtomicLong;
import reactor.core.publisher.Flux;

/**
 * 文本模型上游响应中缓存写入（Cache Creation / Cache Write）Token 采集辅助工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 12:30
 */
public final class CacheWriteUsageSupport {

    /** Reactor Context 中存放单次底层模型调用缓存写入 Token 计数的键。 */
    public static final String CACHE_WRITE_TOKENS_CONTEXT_KEY = "novanova.billing.cacheWriteTokens";

    private CacheWriteUsageSupport() {
    }

    /**
     * 包装 AgentScope HttpTransport，在 OpenAI 兼容流式响应到达时旁路解析缓存写入 Token 数并写入当前调用上下文。
     * <p>
     * 包装层不关闭底层共享 HttpTransport，避免影响其他并发模型调用。
     *
     * @param delegate HttpTransport 底层传输实例
     * @return HttpTransport 具备缓存写入 Token 采集能力的传输包装器
     */
    public static HttpTransport wrapHttpTransport(HttpTransport delegate) {
        if (delegate == null) {
            return null;
        }
        return new HttpTransport() {
            @Override
            public HttpResponse execute(HttpRequest request) throws HttpTransportException {
                return delegate.execute(request);
            }

            @Override
            public Flux<String> stream(HttpRequest request) {
                return Flux.deferContextual(ctx -> {
                    AtomicLong ref = ctx.getOrDefault(CACHE_WRITE_TOKENS_CONTEXT_KEY, null);
                    if (ref != null) {
                        ref.set(0L);
                    }
                    Flux<String> upstream = delegate.stream(request);
                    if (ref == null) {
                        return upstream;
                    }
                    return upstream.doOnNext(chunk -> {
                        long extracted = extractOpenAiCacheWriteTokens(chunk);
                        if (extracted > 0L) {
                            ref.set(extracted);
                        }
                    });
                });
            }

            @Override
            public void close() {
                // 不关闭共享的默认 HttpTransport
            }
        };
    }

    /**
     * 从 OpenAI 兼容渠道的流式事件文本或 JSON 中提取缓存写入 Token 数。
     *
     * @param rawPayload String 原始响应片段（支持带或不带 {@code data:} 前缀）
     * @return long 提取到的缓存写入 Token 数，未包含或解析失败时返回 0
     */
    public static long extractOpenAiCacheWriteTokens(String rawPayload) {
        if (rawPayload == null || rawPayload.isEmpty()) {
            return 0L;
        }
        String trimmed = rawPayload.trim();
        if (trimmed.startsWith("data:")) {
            trimmed = trimmed.substring(5).trim();
        }
        if (trimmed.isEmpty() || "[DONE]".equals(trimmed) || trimmed.charAt(0) != '{') {
            return 0L;
        }
        if (!trimmed.contains("\"usage\"") || !trimmed.contains("cache")) {
            return 0L;
        }
        try {
            JSONObject root = JSON.parseObject(trimmed);
            if (root == null) {
                return 0L;
            }
            JSONObject usage = root.getJSONObject("usage");
            if (usage == null) {
                JSONObject response = root.getJSONObject("response");
                usage = response == null ? null : response.getJSONObject("usage");
            }
            if (usage == null) {
                return 0L;
            }
            JSONObject promptDetails = usage.getJSONObject("prompt_tokens_details");
            if (promptDetails != null) {
                long value = firstPositiveLong(
                        promptDetails.getLong("cache_write_tokens"),
                        promptDetails.getLong("cache_creation_input_tokens"));
                if (value > 0L) {
                    return value;
                }
            }
            JSONObject inputDetails = usage.getJSONObject("input_tokens_details");
            if (inputDetails != null) {
                long value = firstPositiveLong(
                        inputDetails.getLong("cache_write_tokens"),
                        inputDetails.getLong("cache_creation_input_tokens"));
                if (value > 0L) {
                    return value;
                }
            }
            return firstPositiveLong(
                    usage.getLong("cache_creation_input_tokens"),
                    usage.getLong("cache_write_tokens"));
        } catch (Exception ignored) {
            return 0L;
        }
    }

    /**
     * 从 Anthropic 流式事件中采集 {@code cacheCreationInputTokens} 并更新单次调用计数。
     *
     * @param event RawMessageStreamEvent Anthropic 流式事件
     * @param ref   AtomicLong 单次调用缓存写入计数引用
     */
    static void recordAnthropicStreamEvent(RawMessageStreamEvent event, AtomicLong ref) {
        if (event == null || ref == null) {
            return;
        }
        if (event.isMessageStart()) {
            Message message = event.asMessageStart().message();
            if (message != null && message.usage() != null) {
                recordAnthropicUsage(message.usage(), ref);
            }
            return;
        }
        if (event.isMessageDelta()) {
            MessageDeltaUsage deltaUsage = event.asMessageDelta().usage();
            if (deltaUsage != null) {
                deltaUsage.cacheCreationInputTokens().ifPresent(tokens -> {
                    if (tokens > 0L) {
                        ref.set(tokens);
                    }
                });
            }
        }
    }

    /**
     * 从 Anthropic 完整响应 Usage 中采集 {@code cacheCreationInputTokens}。
     *
     * @param usage Usage Anthropic 响应 Usage
     * @param ref   AtomicLong 单次调用缓存写入计数引用
     */
    static void recordAnthropicUsage(Usage usage, AtomicLong ref) {
        if (usage == null || ref == null) {
            return;
        }
        usage.cacheCreationInputTokens().ifPresent(tokens -> {
            if (tokens > 0L) {
                ref.set(tokens);
            }
        });
    }

    private static long firstPositiveLong(Long... candidates) {
        if (candidates == null) {
            return 0L;
        }
        for (Long candidate : candidates) {
            if (candidate != null && candidate > 0L) {
                return candidate;
            }
        }
        return 0L;
    }
}
