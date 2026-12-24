package com.novanovastudio.task;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.novanovastudio.dto.AiTaskDtos;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.listener.ReactiveRedisMessageListenerContainer;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.Disposable;

/**
 * AI任务事件发布器订阅与回收一致性测试。
 */
class AiTaskEventPublisherTest {

    @Test
    void shouldKeepActiveSubscriberAndCleanupWhenLastCancels() {
        AiTaskEventPublisher publisher = new AiTaskEventPublisher(
                mock(ReactiveStringRedisTemplate.class),
                mock(ReactiveRedisMessageListenerContainer.class));

        List<String> userEvents1 = new CopyOnWriteArrayList<>();
        List<String> userEvents2 = new CopyOnWriteArrayList<>();

        Disposable first = publisher.subscribe(42L).subscribe(event -> userEvents1.add(event.type()));
        Disposable second = publisher.subscribe(42L).subscribe(event -> userEvents2.add(event.type()));

        @SuppressWarnings("unchecked")
        Map<String, Object> userSinks = (Map<String, Object>) ReflectionTestUtils.getField(publisher, "userSinks");
        assertEquals(1, userSinks.size());
        assertEquals(List.of("ping"), userEvents1);
        assertEquals(List.of("ping"), userEvents2);

        first.dispose();
        assertEquals(1, userSinks.size());

        second.dispose();
        assertTrue(userSinks.isEmpty());

        List<String> taskEvents = new CopyOnWriteArrayList<>();
        Disposable watch1 = publisher.watchTask("task-1").subscribe(event -> taskEvents.add(event.type()));
        Disposable watch2 = publisher.watchTask("task-1").subscribe(event -> taskEvents.add(event.type()));
        @SuppressWarnings("unchecked")
        Map<String, Object> taskSinks = (Map<String, Object>) ReflectionTestUtils.getField(publisher, "taskSinks");
        assertEquals(1, taskSinks.size());
        watch1.dispose();
        assertEquals(1, taskSinks.size());
        watch2.dispose();
        assertTrue(taskSinks.isEmpty());
    }
}
