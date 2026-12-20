package com.novanovastudio.agent;

import com.novanovastudio.config.NovanovaProperties;
import java.time.Duration;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

/**
 * 验证 {@link AgenticLoopRunner} 的工具执行超时与外层流超时跟随平台视频/任务等待配置对齐。
 */
class AgenticLoopRunnerTimeoutTest {

    @Test
    void shouldUseDefaultVideoWaitTimeoutWithBufferWhenPropertiesNotInjected() {
        AgenticLoopRunner runner = new AgenticLoopRunner(
                Mockito.mock(AgentSessionService.class),
                Mockito.mock(AgentEventEmitter.class),
                Mockito.mock(AgentExecutionRegistry.class));

        Duration toolTimeout = runner.resolveToolExecutionTimeout();
        Duration loopTimeout = runner.resolveLoopStreamTimeout(toolTimeout);

        Assertions.assertEquals(Duration.ofSeconds(940), toolTimeout);
        Assertions.assertTrue(toolTimeout.compareTo(Duration.ofMinutes(5)) > 0);
        Assertions.assertEquals(Duration.ofSeconds(1060), loopTimeout);
        Assertions.assertTrue(loopTimeout.compareTo(toolTimeout) > 0);
    }

    @Test
    void shouldAlignToolAndLoopTimeoutsWithConfiguredPlatformTimeouts() {
        AgenticLoopRunner runner = new AgenticLoopRunner(
                Mockito.mock(AgentSessionService.class),
                Mockito.mock(AgentEventEmitter.class),
                Mockito.mock(AgentExecutionRegistry.class));
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(new NovanovaProperties.RuntimeTimeouts(
                60, 600, 600, 600, 300, 1200, 1800, 120_000, 20, 5));
        runner.setProperties(properties);

        Duration toolTimeout = runner.resolveToolExecutionTimeout();
        Duration loopTimeout = runner.resolveLoopStreamTimeout(toolTimeout);

        Assertions.assertEquals(Duration.ofSeconds(1270), toolTimeout);
        Assertions.assertEquals(Duration.ofSeconds(1390), loopTimeout);
    }
}
