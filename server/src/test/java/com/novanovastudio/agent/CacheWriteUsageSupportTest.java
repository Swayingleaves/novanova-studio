package com.novanovastudio.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.agentscope.core.model.transport.HttpRequest;
import io.agentscope.core.model.transport.HttpResponse;
import io.agentscope.core.model.transport.HttpTransport;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.test.StepVerifier;

/**
 * 上游缓存写入 Token 提取辅助单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 12:45
 */
class CacheWriteUsageSupportTest {

    @Test
    void shouldExtractCacheWriteTokensFromOpenAiCompatiblePayloads() {
        String openRouterChunk = """
                data: {"id":"gen-1","usage":{"prompt_tokens":1500,"completion_tokens":120,"prompt_tokens_details":{"cached_tokens":300,"cache_write_tokens":800}}}
                """;
        assertEquals(800L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens(openRouterChunk));

        String dashScopeChunk = """
                {"usage":{"prompt_tokens":2000,"completion_tokens":50,"prompt_tokens_details":{"cache_creation_input_tokens":1200,"cached_tokens":0}}}
                """;
        assertEquals(1200L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens(dashScopeChunk));

        String topLevelChunk = """
                {"usage":{"prompt_tokens":900,"completion_tokens":40,"cache_creation_input_tokens":450}}
                """;
        assertEquals(450L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens(topLevelChunk));

        String topLevelWriteChunk = """
                {"usage":{"prompt_tokens":900,"completion_tokens":40,"cache_write_tokens":260}}
                """;
        assertEquals(260L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens(topLevelWriteChunk));

        assertEquals(0L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens("data: [DONE]"));
        assertEquals(0L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens("{\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}"));
        assertEquals(0L, CacheWriteUsageSupport.extractOpenAiCacheWriteTokens("not-json"));
    }

    @Test
    void shouldPopulateContextRefFromWrappedHttpTransportWithoutClosingSharedDelegate() {
        AtomicBoolean closed = new AtomicBoolean(false);
        HttpTransport delegate = new HttpTransport() {
            @Override
            public HttpResponse execute(HttpRequest request) {
                return null;
            }

            @Override
            public Flux<String> stream(HttpRequest request) {
                return Flux.just(
                        "{\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}",
                        "{\"usage\":{\"prompt_tokens\":1200,\"completion_tokens\":30,\"prompt_tokens_details\":{\"cache_write_tokens\":640}}}",
                        "[DONE]"
                );
            }

            @Override
            public void close() {
                closed.set(true);
            }
        };

        HttpTransport wrapped = CacheWriteUsageSupport.wrapHttpTransport(delegate);
        AtomicLong cacheWriteRef = new AtomicLong(99L);

        StepVerifier.create(wrapped.stream(null)
                        .contextWrite(ctx -> ctx.put(CacheWriteUsageSupport.CACHE_WRITE_TOKENS_CONTEXT_KEY, cacheWriteRef)))
                .expectNextCount(3)
                .verifyComplete();

        assertEquals(640L, cacheWriteRef.get());
        wrapped.close();
        assertEquals(false, closed.get());
    }
}
