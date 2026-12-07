package com.novanovastudio.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ToolSchema;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Token 估算器单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 10:25
 */
class TokenEstimatorTest {

    @Test
    void shouldReturnZeroForEmptyInputs() {
        assertEquals(0L, TokenEstimator.estimateInputTokens(null, null));
        assertEquals(0L, TokenEstimator.estimateInputTokens(List.of(), List.of()));
        assertEquals(0L, TokenEstimator.estimateTextTokens(null));
        assertEquals(0L, TokenEstimator.estimateTextTokens(""));
    }

    @Test
    void shouldEstimateCjkAndLatinAndToolSchemas() {
        Msg userMsg = Msg.builder()
                .name("user")
                .content(List.<ContentBlock>of(TextBlock.builder().text("请帮我把这段剧情拆分为三个紧凑镜头").build()))
                .build();
        ToolSchema schema = ToolSchema.builder()
                .name("split_shots")
                .description("Split scene into structured shots")
                .parameters(Map.of("type", "object", "properties", Map.of("count", Map.of("type", "integer"))))
                .build();
        long inputTokens = TokenEstimator.estimateInputTokens(List.of(userMsg), List.of(schema));
        assertTrue(inputTokens >= 15L, "中文与工具定义应估算出合理正数 Token");

        StringBuilder out = new StringBuilder();
        TokenEstimator.appendOutputBlocks(List.of(
                TextBlock.builder().text("第一镜：特写人物眼神。").build(),
                ToolUseBlock.builder().id("call_1").name("update_shot").input(Map.of("shotNumber", 1)).build()
        ), out);
        long outputTokens = TokenEstimator.estimateTextTokens(out);
        assertTrue(outputTokens > 0L, "输出内容块（含工具调用）应估算出正数 Token");
    }
}
