package com.novanovastudio.ai.provider;

import com.novanovastudio.common.TextUtils;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiJsonUtils;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.TextTaskUsageSupport;
import com.novanovastudio.ai.ThinkingEffortSupport;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.AiTaskDtos;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * OpenRouter 渠道适配器。文本走 OpenAI Chat Completions，地址默认 https://openrouter.ai/api/v1。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class OpenRouterProviderAdapter implements AiProviderAdapter {

    private final AiHttpClient aiHttpClient;
    private final AiMediaSupport mediaSupport;
    private final NovanovaProperties properties;

    @Override
    public String apiFormat() {
        return "openrouter";
    }

    @Override
    public boolean supports(String taskType) {
        return AiTaskTypes.TEXT.equals(taskType) || AiTaskTypes.AUDIO.equals(taskType);
    }

    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        if (AiTaskTypes.AUDIO.equals(context.task().getTaskType())) {
            return executeAudioTask(context);
        }
        if (!AiTaskTypes.TEXT.equals(context.task().getTaskType())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.openAICompatibleChannelDoesNotSupportThisTaskType")));
        }
        List<AiTaskDtos.AiTaskMediaReference> references = AiTaskParameterReader.safeReferences(context.request().references());
        return resolveReferenceUrls(context.task().getUserId(), references)
                .flatMap(imageUrls -> {
                    Map<String, Object> payload = new LinkedHashMap<>();
                    payload.put("model", context.model());
                    List<Map<String, Object>> messages = new ArrayList<>();
                    String systemPrompt = AiTaskParameterReader.stringParameter(context.request().parameters(), "systemPrompt", "");
                    if (StringUtils.hasText(systemPrompt)) {
                        messages.add(Map.of("role", "system", "content", systemPrompt));
                    }
                    if (imageUrls.isEmpty()) {
                        messages.add(Map.of("role", "user", "content", context.request().prompt()));
                    } else {
                        List<Map<String, Object>> contentParts = new ArrayList<>();
                        contentParts.add(Map.of("type", "text", "text", context.request().prompt()));
                        for (int i = 0; i < imageUrls.size(); i++) {
                            if (i < references.size() && StringUtils.hasText(references.get(i).name())) {
                                contentParts.add(Map.of("type", "text", "text", "[图" + (i + 1) + ": " + references.get(i).name().trim() + "]"));
                            }
                            contentParts.add(Map.of("type", "image_url", "image_url", Map.of("url", imageUrls.get(i))));
                        }
                        messages.add(Map.of("role", "user", "content", contentParts));
                    }
                    payload.put("messages", messages);
                    if ("json_object".equals(AiTaskParameterReader.stringParameter(context.request().parameters(), "responseFormat", ""))) {
                        payload.put("response_format", Map.of("type", "json_object"));
                    }
                    if (context.thinkingEnabled()) {
                        payload.put("reasoning", ThinkingEffortSupport.openRouterReasoningParam(context.reasoningEffort()));
                    }
                    return aiHttpClient.sendJsonRequest(context.channel(), "POST", "/chat/completions", AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                            .map(AiJsonUtils::responsePayload)
                            .map(response -> {
                                JSONObject result = AiJsonUtils.jsonObject(Map.of("content", requireText(response)));
                                TextTaskUsageSupport.attachUsage(result, response);
                                return result;
                            });
                });
    }

    /**
     * 调用 OpenRouter 语音合成接口，把返回的音频字节存成媒体。
     *
     * @param context AiTaskExecutionContext 音频任务上下文
     * @return Mono<JSONObject> 含 item 的生成结果
     */
    private Mono<JSONObject> executeAudioTask(AiTaskExecutionContext context) {
        String format = speechFormat(AiTaskParameterReader.stringParameter(context.request().parameters(), "responseFormat", "mp3"));
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", context.request().prompt());
        payload.put("response_format", format);
        String voice = AiTaskParameterReader.stringParameter(context.request().parameters(), "voice", "");
        if (StringUtils.hasText(voice)) payload.put("voice", voice.trim());
        String instructions = AiTaskParameterReader.stringParameter(context.request().parameters(), "instructions", "");
        if (StringUtils.hasText(instructions)) payload.put("instructions", instructions.trim());
        double speed = speechSpeed(context.request().parameters());
        payload.put("speed", speed);
        Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
        log.info("OpenRouter语音请求: taskId={}, model={}, path=/audio/speech, speed={}", context.task().getId(), context.model(), speed);
        return aiHttpClient.postJsonForBinary(context.channel(), "/audio/speech", body, AiMediaSupport.mimeForSpeechFormat(format), "speech")
                .flatMap(binary -> {
                    if (binary.data() == null || binary.data().length == 0) {
                        return Mono.error(AiErrorSupport.malformedResponse("execution"));
                    }
                    String mimeType = speechMimeType(binary.mimeType(), format);
                    if (mimeType.contains("json") || isJsonPayload(binary.data())) {
                        return Mono.error(AiErrorSupport.providerException(200, new String(binary.data(), StandardCharsets.UTF_8), "execution"));
                    }
                    GeneratedBinary audio = new GeneratedBinary(binary.data(), mimeType);
                    String fileName = "speech." + speechExtension(mimeType, format);
                    return Mono.fromCallable(() -> {
                                Integer durationMs = probeSpeechDuration(audio.data(), fileName);
                                return durationMs == null ? -1 : durationMs;
                            })
                            .subscribeOn(Schedulers.boundedElastic())
                            .flatMap(durationMs -> mediaSupport.storeGeneratedMedia(context.task().getUserId(), AiTaskTypes.AUDIO, fileName, audio, null, null, durationMs < 0 ? null : durationMs))
                            .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
                });
    }

    /** 读取合成音频时长。探测失败时仍保存文件，画布改用播放器时长。 */
    private Integer probeSpeechDuration(byte[] data, String fileName) {
        try {
            return AudioMediaProbe.probe(data, fileName, properties).durationMs();
        } catch (RuntimeException exception) {
            log.info("OpenRouter语音时长读取失败，节点改用播放器时长: fileName={}, message={}", fileName, exception.getMessage());
            return null;
        }
    }

    /** 语速限制在 0.5 到 2，按 0.1 取整，缺省为 1。 */
    private static double speechSpeed(Map<String, Object> parameters) {
        Object value = parameters == null ? null : parameters.get("speed");
        double parsed = 1;
        if (value instanceof Number number) {
            parsed = number.doubleValue();
        } else if (value instanceof String text) {
            try {
                parsed = Double.parseDouble(text.trim());
            } catch (NumberFormatException ignored) {
                parsed = 1;
            }
        }
        if (!Double.isFinite(parsed)) return 1;
        double clamped = Math.max(0.5, Math.min(2, parsed));
        return Math.round(clamped * 10d) / 10d;
    }

    private static String speechFormat(String value) {
        return AiMediaSupport.speechFormat(value, Set.of("pcm", "wav"));
    }

    private static String speechMimeType(String contentType, String format) {
        String mimeType = contentType == null ? "" : contentType.split(";", 2)[0].trim().toLowerCase();
        if (!StringUtils.hasText(mimeType) || "application/octet-stream".equals(mimeType)) return AiMediaSupport.mimeForSpeechFormat(format);
        return mimeType;
    }

    private static String speechExtension(String mimeType, String format) {
        if (mimeType.contains("wav")) return "wav";
        if (mimeType.contains("pcm")) return "pcm";
        if (mimeType.contains("mpeg") || mimeType.contains("mp3")) return "mp3";
        return format;
    }

    private static boolean isJsonPayload(byte[] data) {
        for (byte value : data) {
            if (value == ' ' || value == '\n' || value == '\r' || value == '\t') continue;
            return value == '{' || value == '[';
        }
        return false;
    }

    private Mono<List<String>> resolveReferenceUrls(Long userId, List<AiTaskDtos.AiTaskMediaReference> references) {
        if (references == null || references.isEmpty()) {
            return Mono.just(List.of());
        }
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(userId, reference))
                .filter(StringUtils::hasText)
                .collectList();
    }

    private static String requireText(JSONObject response) {
        JSONArray choices = response == null ? null : response.getJSONArray("choices");
        JSONObject message = choices == null || choices.isEmpty() ? null : choices.getJSONObject(0).getJSONObject("message");
        String text = message == null ? "" : TextUtils.firstNonEmpty(message.getString("content"));
        if (!StringUtils.hasText(text)) {
            throw AiErrorSupport.malformedResponse("execution");
        }
        return text;
    }
}
