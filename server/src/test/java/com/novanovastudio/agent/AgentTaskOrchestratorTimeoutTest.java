package com.novanovastudio.agent;

import com.novanovastudio.config.NovanovaProperties;
import java.lang.reflect.Method;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 验证 {@link AgentTaskOrchestrator} 前端画布工具超时与平台任务等待配置对齐。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 18:00
 */
class AgentTaskOrchestratorTimeoutTest {

    /**
     * 未注入配置时，视频/图片生成工具超时应回退到默认视频等待超时加轮询缓冲（不低于 15 分钟），普通工具保持 30 秒。
     *
     * @throws Exception 反射调用失败时抛出
     */
    @Test
    void shouldUseDefaultVideoWaitTimeoutWithBufferWhenPropertiesNotInjected() throws Exception {
        AgentTaskOrchestrator orchestrator = newOrchestrator();

        Assertions.assertEquals(Duration.ofSeconds(940), invokeFrontendToolTimeout(orchestrator, "canvas_generate_video", Map.of()));
        Assertions.assertEquals(Duration.ofSeconds(940), invokeFrontendToolTimeout(orchestrator, "canvas_run_generation", Map.of()));
        Assertions.assertEquals(Duration.ofSeconds(940), invokeFrontendToolTimeout(orchestrator, "canvas_create_generation_flow", Map.of("autoRun", true)));
        Assertions.assertEquals(Duration.ofSeconds(30), invokeFrontendToolTimeout(orchestrator, "canvas_create_generation_flow", Map.of("autoRun", false)));
        Assertions.assertEquals(Duration.ofSeconds(30), invokeFrontendToolTimeout(orchestrator, "canvas_create_text_node", Map.of()));
    }

    /**
     * 注入平台超时配置后，生成类工具超时应跟随 {@code videoTaskWaitTimeoutSeconds} 和轮询缓冲动态放大。
     *
     * @throws Exception 反射调用失败时抛出
     */
    @Test
    void shouldAlignFrontendGenerationToolTimeoutWithConfiguredPlatformTimeouts() throws Exception {
        AgentTaskOrchestrator orchestrator = newOrchestrator();
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(new NovanovaProperties.RuntimeTimeouts(
                60, 600, 600, 600, 300, 1200, 1800, 120_000, 20, 5));
        orchestrator.setProperties(properties);

        Duration timeout = invokeFrontendToolTimeout(orchestrator, "canvas_generate_video", Map.of());
        Assertions.assertEquals(Duration.ofSeconds(1270), timeout);
        Assertions.assertEquals(Duration.ofSeconds(30), invokeFrontendToolTimeout(orchestrator, "canvas_update_node", Map.of()));
    }

    private AgentTaskOrchestrator newOrchestrator() {
        return new AgentTaskOrchestrator(null, null, null, null, null, null, null, null, List.of(), new AgentExecutionRegistry());
    }

    private Duration invokeFrontendToolTimeout(AgentTaskOrchestrator orchestrator, String toolName, Map<String, Object> args) throws Exception {
        Method method = AgentTaskOrchestrator.class.getDeclaredMethod("frontendToolTimeout", String.class, Map.class);
        method.setAccessible(true);
        return (Duration) method.invoke(orchestrator, toolName, args);
    }
}
