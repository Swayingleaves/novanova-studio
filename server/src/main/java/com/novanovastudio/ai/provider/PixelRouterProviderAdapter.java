package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos.AiChannelConfig;
import java.util.concurrent.TimeoutException;
import lombok.extern.slf4j.Slf4j;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

/** Pixel Router 文生图、文生视频。只提交一次，服务重启后使用已保存的任务编号。 */
@Slf4j
@Component
@RequiredArgsConstructor
public class PixelRouterProviderAdapter implements AiProviderAdapter {
    private static final String ENDPOINT = "https://pixelrouter.ai/v1/generations";
    private final AiHttpClient client;
    private final AiMediaSupport media;
    private final NovanovaProperties properties;

    @Override
    public String apiFormat() {
        return "pixelrouter";
    }

    @Override
    public boolean supports(String type) {
        return AiTaskTypes.IMAGE.equals(type) || AiTaskTypes.VIDEO.equals(type);
    }

    /**
     * 根据已保存的任务编号选择恢复轮询或幂等提交。
     *
     * @param context 任务上下文
     * @return 已转存的媒体及供应商任务编号
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return Mono.defer(() -> {
            var request = context.request();
            String type = context.task().getTaskType();
            if (!supports(type) || !AiTaskParameterReader.safeReferences(request.references()).isEmpty()
                    || !AiTaskParameterReader.safeReferences(request.videoReferences()).isEmpty()
                    || !AiTaskParameterReader.safeReferences(request.audioReferences()).isEmpty()
                    || AiTaskParameterReader.intParameter(request.parameters(), "count", 1, 1, 100) != 1) {
                return Mono.error(invalid("unsupported"));
            }
            var channel = channel(context);
            boolean sandbox = channel.apiKey().startsWith("pr_test_");
            String existing = context.existingProviderTaskId();
            if (!existing.isBlank()) {
                log.info("恢复 Pixel Router 任务，任务编号={}", context.task().getId());
                return poll(context, validId(existing, sandbox));
            }

            var body = AiRequestBodySupport.mergeCustomBodyParameters(Map.of(), context.customBodyParameters());
            boolean video = AiTaskTypes.VIDEO.equals(type);
            body.put("model", context.model());
            body.put("type", type);
            body.put("prompt", request.prompt());
            Object limit = body.getOrDefault("max_cost", video ? 0.80 : 0.10);
            if (!(limit instanceof Number price) || !Double.isFinite(price.doubleValue()) || price.doubleValue() < 0) {
                return Mono.error(invalid("budget"));
            }
            body.put("max_cost", limit);
            String size = AiTaskParameterReader.parameterText(request.parameters(), "size", "").trim();
            if ("16:9".equals(size) || "9:16".equals(size) || (!video && "1:1".equals(size))) {
                body.put("aspect_ratio", size);
            }
            // 沙盒使用预录样例，不接受时长参数。
            if (video && !sandbox) {
                body.put("duration", AiTaskParameterReader.intParameter(request.parameters(), "seconds", 5, 1, 60));
            } else {
                body.remove("duration");
            }
            return context.isCancelRequested().flatMap(cancel -> {
                if (cancel) return Mono.error(cancelled());
                log.info("提交 Pixel Router 任务，任务编号={}，类型={}，沙盒={}", context.task().getId(), type, sandbox);
                return client.sendBearerJsonUrlRequest(channel, "POST", ENDPOINT, body,
                        Map.of("Idempotency-Key", "novanova-" + context.task().getId()));
            }).flatMap(receipt -> {
                String id = validId(receipt.getString("id"), sandbox);
                return context.recordProviderTaskId(id).then(Mono.defer(() -> handle(context, id, receipt)));
            });
        }).timeout(AiTaskPollingSupport.taskWaitTimeout(properties, context.task().getTaskType()))
                .onErrorMap(TimeoutException.class, e -> AiErrorSupport.providerPollingTimeout("Pixel Router 任务等待超时"))
                .flatMap(receipt -> store(context, receipt))
                .doOnError(e -> log.error("Pixel Router 任务失败，任务编号={}，异常类型={}",
                        context.task().getId(), e.getClass().getSimpleName()));
    }

    /** 规范化渠道配置，避免把密钥发往非官方地址。 */
    private static AiChannelConfig channel(AiTaskExecutionContext context) {
        var c = context.channel();
        String base = c.baseUrl() == null ? "" : c.baseUrl().trim().replaceFirst("/+$", "");
        if (!"https://pixelrouter.ai/v1".equals(base) || c.apiKey() == null || c.apiKey().isBlank()) {
            throw invalid("channel");
        }
        return new AiChannelConfig(c.id(), c.name(), base, c.apiKey().trim(), c.apiFormat(), c.models(), c.modelGroups());
    }

    /** 使用统一的业务错误和本地化提示。 */
    private static BusinessException invalid(String reason) {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.pixelRouter." + reason));
    }

    /** 与任务队列使用相同的取消提示。 */
    private static BusinessException cancelled() {
        return new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"));
    }

    /** 恢复前绑定任务环境，禁止路径注入。 */
    private static String validId(String id, boolean sandbox) {
        if (id == null || !id.matches((sandbox ? "gen_" : "live_") + "[a-f0-9-]{36}")) {
            throw invalid("id");
        }
        return id;
    }

    /** 恢复时只读取原任务，禁止重复提交。 */
    private Mono<JSONObject> poll(AiTaskExecutionContext context, String id) {
        return context.isCancelRequested().flatMap(cancel -> {
            if (cancel) return Mono.error(cancelled());
            return client.sendBearerJsonUrlRequest(channel(context), "GET", ENDPOINT + "/" + id, null)
                    .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                    .flatMap(receipt -> handle(context, id, receipt));
        });
    }

    /**
     * 校验任务回执，必要时继续轮询。提交时已指定费用上限。
     *
     * @param context 任务上下文
     * @param id 原任务编号
     * @param job 当前回执
     * @return 已完成的任务回执
     */
    private Mono<JSONObject> handle(AiTaskExecutionContext context, String id, JSONObject job) {
        boolean sandbox = id.startsWith("gen_");
        Object sandboxFlag = job.get("sandbox");
        if (!id.equals(job.getString("id")) || (sandboxFlag != null && !Boolean.valueOf(sandbox).equals(sandboxFlag))) {
            return Mono.error(invalid("id"));
        }
        String status = job.getString("status");
        if ("pending".equals(status) || "unknown".equals(status)) {
            int delay = AiTaskParameterReader.intParameter(job, "retry_after_seconds",
                    AiTaskPollingSupport.pollingIntervalSeconds(properties), 1, 10);
            int progress = Math.max(10, Math.min(99, AiTaskPollingSupport.readProgress(job, 10)));
            return context.updateRunningProgress(progress).then(Mono.delay(Duration.ofSeconds(delay)))
                    .flatMap(ignore -> poll(context, id));
        }
        if (!"completed".equals(status)) {
            return Mono.error(AiErrorSupport.providerTaskFailure(job, "Pixel Router 任务失败"));
        }
        return Mono.just(job);
    }

    /**
     * 在任务等待计时结束后转存媒体，允许回执返回规范模型名或省略模型名。
     *
     * @param context 任务上下文
     * @param job 已核对任务编号和环境的完成回执
     * @return 转存结果及供应商任务编号
     */
    private Mono<JSONObject> store(AiTaskExecutionContext context, JSONObject job) {
        String id = job.getString("id");
        boolean sandbox = id.startsWith("gen_");
        String url = job.getString("output");
        String type = context.task().getTaskType();
        if (sandbox && url != null && url.matches("(/media/)?[a-zA-Z0-9_-]+[.](jpg|webp|png|mp4)")) {
            url = "https://pixelrouter.ai/media/" + url.substring(url.lastIndexOf('/') + 1);
        }
        if (!type.equals(job.getString("type"))
                || url == null || !url.startsWith("https://") || (sandbox && !url.startsWith("https://pixelrouter.ai/media/"))) {
            return Mono.error(AiErrorSupport.providerTaskFailure(job, "Pixel Router 任务结果无效"));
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
