package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.ThinkingEffortSupport;
import io.agentscope.core.message.Base64Source;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.ImageBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.Source;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.message.URLSource;
import io.agentscope.core.model.ChatModelBase;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.ModelException;
import io.agentscope.core.model.ModelUtils;
import io.agentscope.core.model.ToolChoice;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.model.transport.HttpRequest;
import io.agentscope.core.model.transport.HttpTransport;
import io.agentscope.core.model.transport.HttpTransportFactory;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;

/**
 * OpenAI Responses API（{@code /responses}）流式文本模型适配器。
 * <p>
 * 复用 AgentScope {@link ChatModelBase} 与共享 {@link HttpTransport}，使 GPT-5、o3、o4-mini
 * 等推理模型能够通过 {@code reasoning.summary = "auto"} 实时流式输出 {@link ThinkingBlock}，
 * 同时兼容多轮工具调用、{@link ToolChoice.Specific} 结构化回退路径及 Token 实时计费。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-19 14:25
 */
@Slf4j
public class OpenAIResponsesChatModel extends ChatModelBase {

    /** 供应商标识，用于异常与重试日志。 */
    private static final String PROVIDER = "openai-responses";

    /** OpenAI 官方默认 Responses 接口地址。 */
    private static final String DEFAULT_RESPONSES_URL = "https://api.openai.com/v1/responses";

    /** 识别 baseUrl 末尾版本号（如 /v1、/v2）。 */
    private static final Pattern TRAILING_VERSION = Pattern.compile(".*/v\\d+$");

    /** 渠道 API Key。 */
    private final String apiKey;

    /** 渠道基础地址。 */
    private final String baseUrl;

    /** 模型编码。 */
    private final String modelName;

    /** 是否开启思考摘要输出。 */
    private final boolean thinkingEnabled;

    /** 通用思考强度（default / low / medium / high / max）。 */
    private final String reasoningEffort;

    /** 默认生成参数。 */
    private final GenerateOptions defaultOptions;

    /** 管理员配置的自定义请求体覆盖参数。 */
    private final JSONObject customBodyParameters;

    /** 底层 HTTP 传输实例（默认包装 CacheWriteUsageSupport）。 */
    private final HttpTransport httpTransport;

    /**
     * 构造 OpenAI Responses API 模型适配器。
     */
    private OpenAIResponsesChatModel(Builder builder) {
        this.apiKey = builder.apiKey;
        this.baseUrl = builder.baseUrl;
        this.modelName = builder.modelName;
        this.thinkingEnabled = builder.thinkingEnabled;
        this.reasoningEffort = builder.reasoningEffort;
        this.defaultOptions = builder.defaultOptions != null ? builder.defaultOptions : GenerateOptions.builder().build();
        this.customBodyParameters = builder.customBodyParameters == null
                ? new JSONObject()
                : new JSONObject(builder.customBodyParameters);
        this.httpTransport = builder.httpTransport != null
                ? builder.httpTransport
                : CacheWriteUsageSupport.wrapHttpTransport(HttpTransportFactory.getDefault());
    }

    /** 创建 Builder 实例。 */
    public static Builder builder() {
        return new Builder();
    }

    @Override
    public String getModelName() {
        return modelName;
    }

    @Override
    protected Flux<ChatResponse> doStream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
        Instant startTime = Instant.now();
        Flux<ChatResponse> responseFlux = Flux.defer(() -> {
            GenerateOptions mergedOptions = GenerateOptions.mergeOptions(options, defaultOptions);
            String effectiveApiKey = mergedOptions != null && StringUtils.hasText(mergedOptions.getApiKey())
                    ? mergedOptions.getApiKey() : apiKey;
            String effectiveBaseUrl = mergedOptions != null && StringUtils.hasText(mergedOptions.getBaseUrl())
                    ? mergedOptions.getBaseUrl() : baseUrl;
            String url = resolveResponsesUrl(effectiveBaseUrl);
            JSONObject requestBody = buildRequestBody(messages, tools, mergedOptions);
            Map<String, String> headers = new LinkedHashMap<>();
            headers.put("Content-Type", "application/json");
            headers.put("Accept", "text/event-stream");
            if (StringUtils.hasText(effectiveApiKey)) {
                headers.put("Authorization", "Bearer " + effectiveApiKey.trim());
            }
            if (mergedOptions != null && mergedOptions.getAdditionalHeaders() != null) {
                headers.putAll(mergedOptions.getAdditionalHeaders());
            }
            HttpRequest httpRequest = HttpRequest.builder()
                    .url(url)
                    .method("POST")
                    .headers(headers)
                    .body(requestBody.toJSONString())
                    .build();
            log.debug("OpenAI Responses streaming request: url={}, model={}, messageCount={}, toolCount={}",
                    url, modelName, messages == null ? 0 : messages.size(), tools == null ? 0 : tools.size());
            return parseSseStream(httpTransport.stream(httpRequest), startTime);
        });
        return ModelUtils.applyTimeoutAndRetry(responseFlux, options, defaultOptions, modelName, PROVIDER);
    }

    /**
     * 将渠道 baseUrl 规整为 {@code /responses} 完整请求地址。
     *
     * @param baseUrl String 原始渠道基础地址
     * @return String 完整 Responses 接口 URL
     */
    static String resolveResponsesUrl(String baseUrl) {
        if (!StringUtils.hasText(baseUrl)) {
            return DEFAULT_RESPONSES_URL;
        }
        String trimmed = baseUrl.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        if (trimmed.isEmpty()) {
            return DEFAULT_RESPONSES_URL;
        }
        if (trimmed.endsWith("/responses")) {
            return trimmed;
        }
        if (trimmed.endsWith("/chat/completions")) {
            return trimmed.substring(0, trimmed.length() - "/chat/completions".length()) + "/responses";
        }
        if (TRAILING_VERSION.matcher(trimmed).matches()) {
            return trimmed + "/responses";
        }
        return trimmed + "/v1/responses";
    }

    /**
     * 构造 OpenAI Responses API 请求体。
     *
     * @param messages      List&lt;Msg&gt; AgentScope 对话消息列表
     * @param tools         List&lt;ToolSchema&gt; 可调用工具列表
     * @param mergedOptions GenerateOptions 合并后的生成参数
     * @return JSONObject Fastjson2 请求体对象
     */
    JSONObject buildRequestBody(List<Msg> messages, List<ToolSchema> tools, GenerateOptions mergedOptions) {
        JSONObject body = new JSONObject();
        body.put("model", modelName);
        body.put("stream", true);
        body.put("store", false);

        List<String> instructions = new ArrayList<>();
        JSONArray inputItems = new JSONArray();
        if (messages != null) {
            for (Msg msg : messages) {
                if (msg == null) {
                    continue;
                }
                if (msg.getRole() == MsgRole.SYSTEM) {
                    String text = extractSystemText(msg);
                    if (StringUtils.hasText(text)) {
                        instructions.add(text);
                    }
                    continue;
                }
                appendInputItems(msg, inputItems);
            }
        }
        if (!instructions.isEmpty()) {
            body.put("instructions", String.join("\n\n", instructions));
        }
        body.put("input", inputItems);

        if (tools != null && !tools.isEmpty()) {
            JSONArray formattedTools = new JSONArray();
            for (ToolSchema tool : tools) {
                if (tool == null || !StringUtils.hasText(tool.getName())) {
                    continue;
                }
                JSONObject item = new JSONObject();
                item.put("type", "function");
                item.put("name", tool.getName());
                if (StringUtils.hasText(tool.getDescription())) {
                    item.put("description", tool.getDescription());
                }
                item.put("parameters", tool.getParameters() != null
                        ? tool.getParameters()
                        : Map.of("type", "object", "properties", Map.of()));
                if (Boolean.TRUE.equals(tool.getStrict())) {
                    item.put("strict", true);
                }
                formattedTools.add(item);
            }
            if (!formattedTools.isEmpty()) {
                body.put("tools", formattedTools);
            }
        }

        if (mergedOptions != null) {
            Object toolChoice = mapToolChoice(mergedOptions.getToolChoice());
            if (toolChoice != null) {
                body.put("tool_choice", toolChoice);
            }
            if (mergedOptions.getTemperature() != null) {
                body.put("temperature", mergedOptions.getTemperature());
            }
            if (mergedOptions.getTopP() != null) {
                body.put("top_p", mergedOptions.getTopP());
            }
            Integer maxTokens = mergedOptions.getMaxCompletionTokens() != null
                    ? mergedOptions.getMaxCompletionTokens()
                    : mergedOptions.getMaxTokens();
            if (maxTokens != null && maxTokens > 0) {
                body.put("max_output_tokens", maxTokens);
            }
            if (mergedOptions.getParallelToolCalls() != null) {
                body.put("parallel_tool_calls", mergedOptions.getParallelToolCalls());
            }
        }

        if (thinkingEnabled) {
            JSONObject reasoning = new JSONObject();
            reasoning.put("summary", "auto");
            ThinkingEffortSupport.openAiResponsesReasoningEffort(reasoningEffort)
                    .ifPresent(effort -> reasoning.put("effort", effort));
            body.put("reasoning", reasoning);
        }

        if (!customBodyParameters.isEmpty()) {
            body.putAll(customBodyParameters);
        }
        if (mergedOptions != null && mergedOptions.getAdditionalBodyParams() != null
                && !mergedOptions.getAdditionalBodyParams().isEmpty()) {
            body.putAll(mergedOptions.getAdditionalBodyParams());
        }
        // 流式解析依赖 SSE，禁止被自定义参数关闭。
        body.put("stream", true);
        return body;
    }

    /**
     * 解析 OpenAI Responses API SSE 文本流为 AgentScope {@link ChatResponse} 流。
     *
     * @param rawStream Flux&lt;String&gt; 底层传输返回的行/片段流
     * @param startTime Instant 请求开始时间
     * @return Flux&lt;ChatResponse&gt; 解析后的模型响应流
     */
    Flux<ChatResponse> parseSseStream(Flux<String> rawStream, Instant startTime) {
        return Flux.defer(() -> {
            StreamState state = new StreamState();
            return rawStream.concatMapIterable(rawChunk -> {
                if (rawChunk == null || rawChunk.isEmpty()) {
                    return List.of();
                }
                List<ChatResponse> emitted = new ArrayList<>();
                String[] lines = rawChunk.split("\\r?\\n");
                for (String rawLine : lines) {
                    handleSseLine(rawLine, startTime, state, emitted);
                }
                return emitted;
            });
        });
    }

    private void handleSseLine(String rawLine, Instant startTime, StreamState state, List<ChatResponse> emitted) {
        if (rawLine == null) {
            return;
        }
        String trimmed = rawLine.trim();
        if (trimmed.isEmpty() || trimmed.startsWith("event:") || trimmed.startsWith(":")) {
            return;
        }
        if (trimmed.startsWith("data:")) {
            trimmed = trimmed.substring(5).trim();
        }
        if (trimmed.isEmpty() || "[DONE]".equals(trimmed) || trimmed.charAt(0) != '{') {
            return;
        }
        JSONObject root;
        try {
            root = JSON.parseObject(trimmed);
        } catch (Exception ignored) {
            log.debug("忽略无法解析的 Responses SSE 行: {}", trimmed);
            return;
        }
        if (root == null) {
            return;
        }
        String eventType = root.getString("type");
        if (!StringUtils.hasText(eventType)) {
            return;
        }
        switch (eventType) {
            case "response.created" -> {
                JSONObject response = root.getJSONObject("response");
                if (response != null && StringUtils.hasText(response.getString("id"))) {
                    state.responseId = response.getString("id");
                }
            }
            case "response.reasoning_summary_part.added" -> {
                if (state.emittedAnySummary) {
                    state.pendingSummarySeparator = true;
                }
            }
            case "response.reasoning_summary_text.delta" -> {
                String delta = root.getString("delta");
                if (StringUtils.hasLength(delta)) {
                    String key = partKey(root.getString("item_id"), root.getIntValue("summary_index"));
                    state.summaryDeltaKeys.add(key);
                    String content = state.consumeSummarySeparator() + delta;
                    state.emittedAnySummary = true;
                    emitted.add(responseOf(state.responseId, List.of(ThinkingBlock.builder().thinking(content).build()),
                            null, null));
                }
            }
            case "response.reasoning_summary_text.done" -> {
                String text = root.getString("text");
                String key = partKey(root.getString("item_id"), root.getIntValue("summary_index"));
                if (StringUtils.hasLength(text) && !state.summaryDeltaKeys.contains(key)) {
                    state.summaryDeltaKeys.add(key);
                    String content = state.consumeSummarySeparator() + text;
                    state.emittedAnySummary = true;
                    emitted.add(responseOf(state.responseId, List.of(ThinkingBlock.builder().thinking(content).build()),
                            null, null));
                }
            }
            case "response.output_text.delta" -> {
                String delta = root.getString("delta");
                if (StringUtils.hasLength(delta)) {
                    String key = partKey(root.getString("item_id"), root.getIntValue("content_index"));
                    state.textDeltaKeys.add(key);
                    emitted.add(responseOf(state.responseId, List.of(TextBlock.builder().text(delta).build()),
                            null, null));
                }
            }
            case "response.output_text.done" -> {
                String text = root.getString("text");
                String key = partKey(root.getString("item_id"), root.getIntValue("content_index"));
                if (StringUtils.hasLength(text) && !state.textDeltaKeys.contains(key)) {
                    state.textDeltaKeys.add(key);
                    emitted.add(responseOf(state.responseId, List.of(TextBlock.builder().text(text).build()),
                            null, null));
                }
            }
            case "response.output_item.added" -> {
                JSONObject item = root.getJSONObject("item");
                if (item != null && "function_call".equals(item.getString("type"))) {
                    String itemId = firstNonEmpty(item.getString("id"), item.getString("call_id"));
                    if (StringUtils.hasText(itemId)) {
                        PendingToolCall pending = state.pendingToolCalls.computeIfAbsent(itemId, ignored -> new PendingToolCall());
                        if (StringUtils.hasText(item.getString("call_id"))) {
                            pending.callId = item.getString("call_id");
                        }
                        if (StringUtils.hasText(item.getString("name"))) {
                            pending.name = item.getString("name");
                        }
                    }
                }
            }
            case "response.function_call_arguments.delta" -> {
                String itemId = root.getString("item_id");
                String delta = root.getString("delta");
                if (StringUtils.hasText(itemId) && StringUtils.hasLength(delta)) {
                    PendingToolCall pending = state.pendingToolCalls.computeIfAbsent(itemId, ignored -> new PendingToolCall());
                    pending.arguments.append(delta);
                }
            }
            case "response.output_item.done" -> {
                JSONObject item = root.getJSONObject("item");
                if (item != null && "function_call".equals(item.getString("type"))) {
                    emitToolCallIfNeeded(item, state, emitted);
                }
            }
            case "response.completed", "response.incomplete" -> {
                JSONObject response = root.getJSONObject("response");
                if (response != null) {
                    if (StringUtils.hasText(response.getString("id"))) {
                        state.responseId = response.getString("id");
                    }
                    emitFallbackOutputs(response.getJSONArray("output"), state, emitted);
                }
                ChatUsage usage = parseUsage(response == null ? null : response.getJSONObject("usage"), startTime);
                String finishReason = state.hasToolCall
                        ? "tool_calls"
                        : ("response.incomplete".equals(eventType) ? "length" : "stop");
                emitted.add(responseOf(state.responseId, List.of(), usage, finishReason));
            }
            case "response.failed" -> {
                JSONObject response = root.getJSONObject("response");
                String message = extractErrorMessage(response == null ? root : response.getJSONObject("error"));
                throw new ModelException("OpenAI Responses API failed: " + message, modelName, PROVIDER);
            }
            case "error" -> {
                String message = extractErrorMessage(root.getJSONObject("error") != null ? root.getJSONObject("error") : root);
                throw new ModelException("OpenAI Responses API error: " + message, modelName, PROVIDER);
            }
            default -> {
                // 其他生命周期事件无需转为内容块。
            }
        }
    }

    private void emitFallbackOutputs(JSONArray output, StreamState state, List<ChatResponse> emitted) {
        if (output == null || output.isEmpty()) {
            return;
        }
        for (int i = 0; i < output.size(); i++) {
            JSONObject item = output.getJSONObject(i);
            if (item == null) {
                continue;
            }
            String type = item.getString("type");
            if ("function_call".equals(type)) {
                emitToolCallIfNeeded(item, state, emitted);
            } else if ("reasoning".equals(type)) {
                JSONArray summary = item.getJSONArray("summary");
                if (summary != null) {
                    for (int s = 0; s < summary.size(); s++) {
                        JSONObject part = summary.getJSONObject(s);
                        if (part == null) {
                            continue;
                        }
                        String key = partKey(item.getString("id"), s);
                        String text = part.getString("text");
                        if (StringUtils.hasLength(text) && !state.summaryDeltaKeys.contains(key)) {
                            state.summaryDeltaKeys.add(key);
                            if (state.emittedAnySummary) {
                                state.pendingSummarySeparator = true;
                            }
                            String content = state.consumeSummarySeparator() + text;
                            state.emittedAnySummary = true;
                            emitted.add(responseOf(state.responseId, List.of(ThinkingBlock.builder().thinking(content).build()),
                                    null, null));
                        }
                    }
                }
            } else if ("message".equals(type)) {
                JSONArray content = item.getJSONArray("content");
                if (content != null) {
                    for (int c = 0; c < content.size(); c++) {
                        JSONObject part = content.getJSONObject(c);
                        if (part == null || !"output_text".equals(part.getString("type"))) {
                            continue;
                        }
                        String key = partKey(item.getString("id"), c);
                        String text = part.getString("text");
                        if (StringUtils.hasLength(text) && !state.textDeltaKeys.contains(key)) {
                            state.textDeltaKeys.add(key);
                            emitted.add(responseOf(state.responseId, List.of(TextBlock.builder().text(text).build()),
                                    null, null));
                        }
                    }
                }
            }
        }
    }

    private void emitToolCallIfNeeded(JSONObject item, StreamState state, List<ChatResponse> emitted) {
        String itemId = firstNonEmpty(item.getString("id"), item.getString("call_id"));
        PendingToolCall pending = StringUtils.hasText(itemId) ? state.pendingToolCalls.get(itemId) : null;
        String callId = firstNonEmpty(
                item.getString("call_id"),
                pending == null ? null : pending.callId,
                itemId,
                "call_" + UUID.randomUUID().toString().replace("-", ""));
        if (!state.emittedToolCallIds.add(callId)) {
            return;
        }
        String name = firstNonEmpty(item.getString("name"), pending == null ? null : pending.name, "");
        String rawArgs = StringUtils.hasText(item.getString("arguments"))
                ? item.getString("arguments")
                : (pending != null ? pending.arguments.toString() : "{}");
        Map<String, Object> parsedArgs = parseToolArguments(rawArgs);
        state.hasToolCall = true;
        ToolUseBlock toolUse = ToolUseBlock.builder()
                .id(callId)
                .name(name)
                .input(parsedArgs)
                .content(rawArgs)
                .build();
        emitted.add(responseOf(state.responseId, List.of(toolUse), null, null));
    }

    private Map<String, Object> parseToolArguments(String rawArgs) {
        if (!StringUtils.hasText(rawArgs)) {
            return new HashMap<>();
        }
        try {
            JSONObject obj = JSON.parseObject(rawArgs);
            return obj == null ? new HashMap<>() : new LinkedHashMap<>(obj);
        } catch (Exception ignored) {
            return new HashMap<>();
        }
    }

    private ChatUsage parseUsage(JSONObject usage, Instant startTime) {
        if (usage == null) {
            return null;
        }
        int inputTokens = Math.max(0, usage.getIntValue("input_tokens"));
        int outputTokens = Math.max(0, usage.getIntValue("output_tokens"));
        int cachedTokens = 0;
        JSONObject inputDetails = usage.getJSONObject("input_tokens_details");
        if (inputDetails != null) {
            cachedTokens = Math.max(0, inputDetails.getIntValue("cached_tokens"));
        }
        double seconds = Math.max(0.0, Duration.between(startTime, Instant.now()).toMillis() / 1000.0);
        return ChatUsage.builder()
                .inputTokens(inputTokens)
                .outputTokens(outputTokens)
                .cachedTokens(cachedTokens)
                .time(seconds)
                .build();
    }

    private ChatResponse responseOf(String responseId, List<ContentBlock> content, ChatUsage usage, String finishReason) {
        return ChatResponse.builder()
                .id(StringUtils.hasText(responseId) ? responseId : UUID.randomUUID().toString())
                .content(content)
                .usage(usage)
                .finishReason(finishReason)
                .build();
    }

    private String extractSystemText(Msg msg) {
        List<String> parts = new ArrayList<>();
        if (msg.getContent() != null) {
            for (ContentBlock block : msg.getContent()) {
                if (block instanceof TextBlock textBlock && StringUtils.hasText(textBlock.getText())) {
                    parts.add(textBlock.getText());
                }
            }
        }
        if (parts.isEmpty() && StringUtils.hasText(msg.getTextContent())) {
            parts.add(msg.getTextContent());
        }
        return String.join("\n", parts);
    }

    private void appendInputItems(Msg msg, JSONArray inputItems) {
        List<ContentBlock> blocks = msg.getContent();
        if (blocks == null || blocks.isEmpty()) {
            return;
        }
        JSONArray currentMessageParts = new JSONArray();
        boolean assistant = msg.getRole() == MsgRole.ASSISTANT;
        for (ContentBlock block : blocks) {
            if (block instanceof ToolResultBlock toolResult) {
                flushMessageParts(assistant ? "assistant" : "user", currentMessageParts, inputItems);
                JSONObject item = new JSONObject();
                item.put("type", "function_call_output");
                item.put("call_id", firstNonEmpty(toolResult.getId(), ""));
                item.put("output", extractToolResultText(toolResult));
                inputItems.add(item);
            } else if (block instanceof ToolUseBlock toolUse) {
                flushMessageParts(assistant ? "assistant" : "user", currentMessageParts, inputItems);
                JSONObject item = new JSONObject();
                item.put("type", "function_call");
                item.put("call_id", firstNonEmpty(toolUse.getId(), ""));
                item.put("name", firstNonEmpty(toolUse.getName(), ""));
                item.put("arguments", StringUtils.hasText(toolUse.getContent())
                        ? toolUse.getContent()
                        : JSON.toJSONString(toolUse.getInput() == null ? Map.of() : toolUse.getInput()));
                inputItems.add(item);
            } else if (block instanceof ThinkingBlock) {
                // 不回放历史思考文本，避免额外输入 Token 与不兼容参数错误。
            } else if (block instanceof TextBlock textBlock) {
                String text = textBlock.getText();
                if (text != null) {
                    JSONObject part = new JSONObject();
                    part.put("type", assistant ? "output_text" : "input_text");
                    part.put("text", text);
                    currentMessageParts.add(part);
                }
            } else if (block instanceof ImageBlock imageBlock && !assistant) {
                String imageUrl = toImageUrl(imageBlock.getSource());
                if (StringUtils.hasText(imageUrl)) {
                    JSONObject part = new JSONObject();
                    part.put("type", "input_image");
                    part.put("image_url", imageUrl);
                    currentMessageParts.add(part);
                }
            }
        }
        flushMessageParts(assistant ? "assistant" : "user", currentMessageParts, inputItems);
    }

    private void flushMessageParts(String role, JSONArray parts, JSONArray inputItems) {
        if (parts.isEmpty()) {
            return;
        }
        JSONObject message = new JSONObject();
        message.put("type", "message");
        message.put("role", role);
        message.put("content", new JSONArray(parts));
        inputItems.add(message);
        parts.clear();
    }

    private String extractToolResultText(ToolResultBlock toolResult) {
        if (toolResult.getOutput() == null || toolResult.getOutput().isEmpty()) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        for (ContentBlock block : toolResult.getOutput()) {
            if (block instanceof TextBlock textBlock && textBlock.getText() != null) {
                parts.add(textBlock.getText());
            } else if (block != null) {
                parts.add(JSON.toJSONString(block));
            }
        }
        return String.join("\n", parts);
    }

    private String toImageUrl(Source source) {
        if (source instanceof URLSource urlSource) {
            return urlSource.getUrl();
        }
        if (source instanceof Base64Source base64Source && StringUtils.hasText(base64Source.getData())) {
            String mediaType = StringUtils.hasText(base64Source.getMediaType())
                    ? base64Source.getMediaType() : "image/png";
            return "data:" + mediaType + ";base64," + base64Source.getData();
        }
        return null;
    }

    private Object mapToolChoice(ToolChoice toolChoice) {
        if (toolChoice == null) {
            return null;
        }
        if (toolChoice instanceof ToolChoice.Auto) {
            return "auto";
        }
        if (toolChoice instanceof ToolChoice.None) {
            return "none";
        }
        if (toolChoice instanceof ToolChoice.Required) {
            return "required";
        }
        if (toolChoice instanceof ToolChoice.Specific specific && StringUtils.hasText(specific.toolName())) {
            return Map.of("type", "function", "name", specific.toolName());
        }
        return null;
    }

    private String extractErrorMessage(JSONObject error) {
        if (error == null) {
            return "unknown error";
        }
        String message = error.getString("message");
        if (StringUtils.hasText(message)) {
            return message;
        }
        return error.toJSONString();
    }

    private static String partKey(String itemId, int index) {
        return (itemId == null ? "" : itemId) + ":" + index;
    }

    private static String firstNonEmpty(String... values) {
        if (values == null) {
            return "";
        }
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value;
            }
        }
        return "";
    }

    /** 单次流式调用的增量聚合状态。 */
    private static final class StreamState {
        private String responseId = "";
        private boolean emittedAnySummary = false;
        private boolean pendingSummarySeparator = false;
        private boolean hasToolCall = false;
        private final Set<String> summaryDeltaKeys = new HashSet<>();
        private final Set<String> textDeltaKeys = new HashSet<>();
        private final Set<String> emittedToolCallIds = new HashSet<>();
        private final Map<String, PendingToolCall> pendingToolCalls = new HashMap<>();

        private String consumeSummarySeparator() {
            if (pendingSummarySeparator) {
                pendingSummarySeparator = false;
                return "\n\n";
            }
            return "";
        }
    }

    /** 流式接收中的 function_call 缓冲。 */
    private static final class PendingToolCall {
        private String callId = "";
        private String name = "";
        private final StringBuilder arguments = new StringBuilder();
    }

    /** OpenAIResponsesChatModel 构建器。 */
    public static final class Builder {
        private String apiKey;
        private String baseUrl;
        private String modelName;
        private boolean thinkingEnabled = true;
        private String reasoningEffort = ThinkingEffortSupport.DEFAULT;
        private GenerateOptions defaultOptions;
        private JSONObject customBodyParameters;
        private HttpTransport httpTransport;

        public Builder apiKey(String apiKey) {
            this.apiKey = apiKey;
            return this;
        }

        public Builder baseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
            return this;
        }

        public Builder modelName(String modelName) {
            this.modelName = modelName;
            return this;
        }

        public Builder thinkingEnabled(boolean thinkingEnabled) {
            this.thinkingEnabled = thinkingEnabled;
            return this;
        }

        public Builder reasoningEffort(String reasoningEffort) {
            this.reasoningEffort = reasoningEffort;
            return this;
        }

        public Builder defaultOptions(GenerateOptions defaultOptions) {
            this.defaultOptions = defaultOptions;
            return this;
        }

        public Builder customBodyParameters(JSONObject customBodyParameters) {
            this.customBodyParameters = customBodyParameters;
            return this;
        }

        public Builder httpTransport(HttpTransport httpTransport) {
            this.httpTransport = httpTransport;
            return this;
        }

        public OpenAIResponsesChatModel build() {
            return new OpenAIResponsesChatModel(this);
        }
    }
}
