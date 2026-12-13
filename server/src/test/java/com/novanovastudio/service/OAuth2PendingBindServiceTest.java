package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.ReactiveValueOperations;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * OAuth2 待绑定邮箱上下文服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:45
 */
class OAuth2PendingBindServiceTest {

    /**
     * 验证创建待绑定令牌时 Redis 键使用哈希，不暴露原始令牌。
     */
    @Test
    @DisplayName("创建待绑定令牌时Redis键不包含原始令牌")
    void shouldStoreHashedPendingBindToken() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        ReactiveValueOperations<String, String> valueOperations = mock(ReactiveValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        when(valueOperations.set(anyString(), anyString(), any(Duration.class))).thenReturn(Mono.just(true));
        OAuth2PendingBindService service = new OAuth2PendingBindService(redisTemplate);
        var context = new OAuth2PendingBindService.PendingBindContext("douyin", "抖音", "_000openId", "小抖", "https://example.com/a.png", 5L);

        String bindToken = service.create(context).block();

        ArgumentCaptor<String> keyCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> jsonCaptor = ArgumentCaptor.forClass(String.class);
        verify(valueOperations).set(keyCaptor.capture(), jsonCaptor.capture(), any(Duration.class));
        assertFalse(keyCaptor.getValue().contains(bindToken));
        assertEquals(context, JSON.parseObject(jsonCaptor.getValue(), OAuth2PendingBindService.PendingBindContext.class));
    }

    /**
     * 验证读取不销毁上下文，消费后再次消费失败。
     */
    @Test
    @DisplayName("待绑定令牌支持先查看再一次性消费")
    void shouldPeekAndConsumeOnce() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        ReactiveValueOperations<String, String> valueOperations = mock(ReactiveValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        var context = new OAuth2PendingBindService.PendingBindContext("douyin", "抖音", "_000openId", "小抖", "", null);
        String json = JSON.toJSONString(context);
        when(valueOperations.get(anyString())).thenReturn(Mono.just(json));
        when(valueOperations.getAndDelete(anyString())).thenReturn(Mono.just(json), Mono.empty());
        OAuth2PendingBindService service = new OAuth2PendingBindService(redisTemplate);

        StepVerifier.create(service.peek("token-1")).expectNext(context).verifyComplete();
        StepVerifier.create(service.consume("token-1")).expectNext(context).verifyComplete();
        StepVerifier.create(service.consume("token-1")).expectError(BusinessException.class).verify();
    }
}
