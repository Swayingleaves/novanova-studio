package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.*;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

/** Pixel Router 文生图、文生视频。只提交一次，服务重启后使用已保存的任务编号。 */
@Component
@RequiredArgsConstructor
public class PixelRouterProviderAdapter implements AiProviderAdapter {
    private static final String ENDPOINT = "https://pixelrouter.ai/v1/generations";
    private final AiHttpClient client;
    private final AiMediaSupport media;

    @Override
    public String apiFormat() {
        return "pixelrouter";
    }

    @Override
    public boolean supports(String type) {
        return AiTaskTypes.IMAGE.equals(type) || AiTaskTypes.VIDEO.equals(type);
    }

    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return Mono.defer(() -> {
            var request = context.request();
            String type = context.task().getTaskType();
            if (!supports(type) || !AiTaskParameterReader.safeReferences(request.references()).isEmpty()
                    || !AiTaskParameterReader.safeReferences(request.videoReferences()).isEmpty()
                    || !AiTaskParameterReader.safeReferences(request.audioReferences()).isEmpty()
                    || AiTaskParameterReader.intParameter(request.parameters(), "count", 1, 1, 100) != 1) {
                return Mono.error(new IllegalArgumentException("Pixel Router 仅支持单个文生图或文生视频任务"));
            }
            if (!"https://pixelrouter.ai/v1".equals(context.channel().baseUrl())
                    || context.channel().apiKey() == null || !context.channel().apiKey().startsWith("pr_live_")) {
                return Mono.error(new IllegalArgumentException("请检查 Pixel Router 地址及正式密钥"));
            }
            String existing = context.existingProviderTaskId();
            if (!existing.isBlank()) return poll(context, validId(existing));

            JSONObject body = JSONObject.of("model", context.model(), "type", type, "prompt", request.prompt(),
                    "max_cost", limit(type));
            String size = AiTaskParameterReader.parameterText(request.parameters(), "size", "16:9");
            if (!"auto".equals(size)) body.put("aspect_ratio", size);
            AiTaskParameterReader.putNonAuto(body, request.parameters(), "resolution");
            if (AiTaskTypes.VIDEO.equals(type)) {
                body.put("duration", Integer.valueOf(AiTaskParameterReader.parameterText(request.parameters(), "seconds", "5")));
            }
            return context.isCancelRequested().flatMap(cancel -> {
                if (cancel) return Mono.error(new IllegalStateException("任务已取消"));
                return client.sendBearerJsonUrlRequest(context.channel(), "POST", ENDPOINT, body,
                        Map.of("Idempotency-Key", "novanova-" + context.task().getId()));
            }).flatMap(receipt -> {
                String id = validId(receipt.getString("id"));
                return context.recordProviderTaskId(id).then(Mono.defer(() -> handle(context, id, receipt)));
            });
        }).timeout(Duration.ofMinutes(AiTaskTypes.VIDEO.equals(context.task().getTaskType()) ? 92 : 30));
    }

    private static double limit(String type) {
        return AiTaskTypes.VIDEO.equals(type) ? 0.80 : 0.10;
    }

    private static String validId(String id) {
        if (id == null || !id.matches("live_[a-f0-9-]{36}")) throw new IllegalStateException("无效任务编号");
        return id;
    }

    /** 恢复时只读取原任务，禁止重复提交。 */
    private Mono<JSONObject> poll(AiTaskExecutionContext context, String id) {
        return context.isCancelRequested().flatMap(cancel -> {
            if (cancel) return Mono.error(new IllegalStateException("任务已取消"));
            return client.sendBearerJsonUrlRequest(context.channel(), "GET", ENDPOINT + "/" + id, null)
                    .flatMap(receipt -> handle(context, id, receipt));
        });
    }

    private Mono<JSONObject> handle(AiTaskExecutionContext context, String id, JSONObject job) {
        if (!id.equals(job.getString("id")) || !Boolean.FALSE.equals(job.get("sandbox"))) {
            return Mono.error(new IllegalStateException("任务信息不匹配"));
        }
        String status = job.getString("status");
        if ("pending".equals(status) || "unknown".equals(status)) {
            int delay = Math.max(1, job.getIntValue("retry_after_seconds", 5));
            return Mono.delay(Duration.ofSeconds(delay)).flatMap(ignore -> poll(context, id));
        }
        String url = job.getString("output");
        String type = context.task().getTaskType();
        if (!"completed".equals(status) || !type.equals(job.getString("type"))
                || !("auto".equals(context.model()) || context.model().equals(job.getString("model")))
                || !(job.get("cost_usd") instanceof Number cost) || !(cost.doubleValue() >= 0 && cost.doubleValue() <= limit(type))
                || url == null || !url.startsWith("https://")) {
            return Mono.error(new IllegalStateException("请检查 Pixel Router 任务 " + id));
        }
        Long user = context.task().getUserId();
        if (AiTaskTypes.IMAGE.equals(type)) {
            return media.storeGeneratedImageItem(user, JSONObject.of("url", url), null, null, 0)
                    .map(item -> JSONObject.of("items", List.of(item), "providerTaskId", id));
        }
        return media.storeGeneratedMediaUrl(user, type, url, "video/mp4", null, null, null)
                .map(item -> JSONObject.of("item", item, "providerTaskId", id));
    }
}
