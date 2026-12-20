package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import io.agentscope.core.message.Base64Source;
import io.agentscope.core.message.ImageBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.ModelException;
import io.agentscope.core.model.ToolChoice;
import io.agentscope.core.model.ToolSchema;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.test.StepVerifier;

/**
 * {@link OpenAIResponsesChatModel} 单元测试：验证 URL 规范化、请求体构建、SSE 思考摘要与工具调用解析及错误传播。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-19 14:35
 */
class OpenAIResponsesChatModelTest {

    @Test
    void shouldResolveResponsesUrlProperly() {
        Assertions.assertEquals("https://api.openai.com/v1/responses",
                OpenAIResponsesChatModel.resolveResponsesUrl(""));
        Assertions.assertEquals("https://api.openai.com/v1/responses",
                OpenAIResponsesChatModel.resolveResponsesUrl("https://api.openai.com/v1"));
        Assertions.assertEquals("https://api.openai.com/v1/responses",
                OpenAIResponsesChatModel.resolveResponsesUrl("https://api.openai.com/"));
        Assertions.assertEquals("https://proxy.example.com/v1/responses",
                OpenAIResponsesChatModel.resolveResponsesUrl("https://proxy.example.com/v1/chat/completions"));
        Assertions.assertEquals("https://proxy.example.com/v1/responses",
                OpenAIResponsesChatModel.resolveResponsesUrl("https://proxy.example.com/v1/responses/"));
    }

    @Test
    void shouldBuildResponsesRequestBodyWithToolsReasoningAndMessages() {
        OpenAIResponsesChatModel model = OpenAIResponsesChatModel.builder()
                .apiKey("test-key")
                .baseUrl("https://api.openai.com/v1")
                .modelName("gpt-5")
                .thinkingEnabled(true)
                .reasoningEffort("max")
                .build();

        List<Msg> messages = List.of(
                Msg.builder().role(MsgRole.SYSTEM).content(List.of(TextBlock.builder().text("你是编剧助手。").build())).build(),
                Msg.builder().role(MsgRole.USER).content(List.of(
                        TextBlock.builder().text("查看这张分镜图").build(),
                        new ImageBlock(new Base64Source("image/png", "YWJj")))).build(),
                Msg.builder().role(MsgRole.ASSISTANT).content(List.of(
                        ThinkingBlock.builder().thinking("历史思考不应回放").build(),
                        TextBlock.builder().text("我先调用工具。").build(),
                        new ToolUseBlock("call_1", "get_summary", Map.of("projectId", "p1"), "{\"projectId\":\"p1\"}", null))).build(),
                Msg.builder().role(MsgRole.TOOL).content(List.of(
                        ToolResultBlock.of("call_1", "get_summary", TextBlock.builder().text("{\"ok\":true}").build()))).build());

        ToolSchema tool = ToolSchema.builder()
                .name("generate_response")
                .description("返回结构化结果")
                .parameters(Map.of("type", "object", "properties", Map.of("title", Map.of("type", "string"))))
                .build();
        GenerateOptions options = GenerateOptions.builder()
                .toolChoice(new ToolChoice.Specific("generate_response"))
                .maxTokens(2048)
                .temperature(0.2)
                .build();

        JSONObject body = model.buildRequestBody(messages, List.of(tool), options);

        Assertions.assertEquals("gpt-5", body.getString("model"));
        Assertions.assertTrue(body.getBooleanValue("stream"));
        Assertions.assertFalse(body.getBooleanValue("store"));
        Assertions.assertEquals("你是编剧助手。", body.getString("instructions"));
        Assertions.assertEquals(2048, body.getIntValue("max_output_tokens"));
        Assertions.assertEquals(0.2, body.getDoubleValue("temperature"));

        JSONObject reasoning = body.getJSONObject("reasoning");
        Assertions.assertEquals("auto", reasoning.getString("summary"));
        Assertions.assertEquals("high", reasoning.getString("effort"));

        JSONObject toolChoice = body.getJSONObject("tool_choice");
        Assertions.assertEquals("function", toolChoice.getString("type"));
        Assertions.assertEquals("generate_response", toolChoice.getString("name"));

        JSONArray tools = body.getJSONArray("tools");
        Assertions.assertEquals(1, tools.size());
        Assertions.assertEquals("generate_response", tools.getJSONObject(0).getString("name"));

        JSONArray input = body.getJSONArray("input");
        Assertions.assertEquals(4, input.size());
        Assertions.assertEquals("message", input.getJSONObject(0).getString("type"));
        Assertions.assertEquals("input_image", input.getJSONObject(0).getJSONArray("content").getJSONObject(1).getString("type"));
        Assertions.assertEquals("message", input.getJSONObject(1).getString("type"));
        Assertions.assertEquals("assistant", input.getJSONObject(1).getString("role"));
        Assertions.assertEquals("function_call", input.getJSONObject(2).getString("type"));
        Assertions.assertEquals("call_1", input.getJSONObject(2).getString("call_id"));
        Assertions.assertEquals("function_call_output", input.getJSONObject(3).getString("type"));
        Assertions.assertEquals("{\"ok\":true}", input.getJSONObject(3).getString("output"));

        OpenAIResponsesChatModel disabledModel = OpenAIResponsesChatModel.builder()
                .modelName("gpt-5")
                .thinkingEnabled(false)
                .reasoningEffort("high")
                .build();
        JSONObject disabledBody = disabledModel.buildRequestBody(List.of(), List.of(), GenerateOptions.builder().build());
        Assertions.assertNull(disabledBody.getJSONObject("reasoning"));
    }

    @Test
    void shouldParseSseThinkingSummaryToolCallTextAndUsage() {
        OpenAIResponsesChatModel model = OpenAIResponsesChatModel.builder().modelName("gpt-5").build();
        Flux<String> sse = Flux.just(
                "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\"}}",
                "data: {\"type\":\"response.reasoning_summary_part.added\",\"item_id\":\"rs_1\",\"summary_index\":0}",
                "data: {\"type\":\"response.reasoning_summary_text.delta\",\"item_id\":\"rs_1\",\"summary_index\":0,\"delta\":\"先分析需求\"}",
                "data: {\"type\":\"response.reasoning_summary_text.done\",\"item_id\":\"rs_1\",\"summary_index\":0,\"text\":\"先分析需求\"}",
                "data: {\"type\":\"response.reasoning_summary_part.added\",\"item_id\":\"rs_1\",\"summary_index\":1}",
                "data: {\"type\":\"response.reasoning_summary_text.delta\",\"item_id\":\"rs_1\",\"summary_index\":1,\"delta\":\"再调用工具\"}",
                "data: {\"type\":\"response.output_item.added\",\"item\":{\"id\":\"fc_1\",\"type\":\"function_call\",\"call_id\":\"call_abc\",\"name\":\"script_read\"}}",
                "data: {\"type\":\"response.function_call_arguments.delta\",\"item_id\":\"fc_1\",\"delta\":\"{\\\"ep\\\":\"}",
                "data: {\"type\":\"response.function_call_arguments.delta\",\"item_id\":\"fc_1\",\"delta\":\"1}\"}",
                "data: {\"type\":\"response.output_item.done\",\"item\":{\"id\":\"fc_1\",\"type\":\"function_call\",\"call_id\":\"call_abc\",\"name\":\"script_read\",\"arguments\":\"{\\\"ep\\\":1}\"}}",
                "data: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg_1\",\"content_index\":0,\"delta\":\"已完成。\"}",
                "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"usage\":{\"input_tokens\":120,\"output_tokens\":45,\"input_tokens_details\":{\"cached_tokens\":30}}}}",
                "data: [DONE]");

        List<ChatResponse> responses = model.parseSseStream(sse, Instant.now()).collectList().block();
        Assertions.assertNotNull(responses);
        Assertions.assertEquals(5, responses.size());

        ThinkingBlock firstThink = (ThinkingBlock) responses.get(0).getContent().getFirst();
        ThinkingBlock secondThink = (ThinkingBlock) responses.get(1).getContent().getFirst();
        Assertions.assertEquals("先分析需求", firstThink.getThinking());
        Assertions.assertEquals("\n\n再调用工具", secondThink.getThinking());

        ToolUseBlock toolUse = (ToolUseBlock) responses.get(2).getContent().getFirst();
        Assertions.assertEquals("call_abc", toolUse.getId());
        Assertions.assertEquals("script_read", toolUse.getName());
        Assertions.assertEquals(1, toolUse.getInput().get("ep"));

        TextBlock text = (TextBlock) responses.get(3).getContent().getFirst();
        Assertions.assertEquals("已完成。", text.getText());

        ChatResponse finalResp = responses.get(4);
        Assertions.assertEquals("tool_calls", finalResp.getFinishReason());
        ChatUsage usage = finalResp.getUsage();
        Assertions.assertNotNull(usage);
        Assertions.assertEquals(120, usage.getInputTokens());
        Assertions.assertEquals(45, usage.getOutputTokens());
        Assertions.assertEquals(30, usage.getCachedTokens());
    }

    @Test
    void shouldFailOnResponsesErrorEvent() {
        OpenAIResponsesChatModel model = OpenAIResponsesChatModel.builder().modelName("gpt-5").build();
        Flux<String> sse = Flux.just(
                "data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"message\":\"insufficient_quota\"}}}");

        StepVerifier.create(model.parseSseStream(sse, Instant.now()))
                .expectErrorSatisfies(error -> {
                    Assertions.assertInstanceOf(ModelException.class, error);
                    Assertions.assertTrue(error.getMessage().contains("insufficient_quota"));
                })
                .verify();
    }
}
