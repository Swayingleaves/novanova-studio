package com.novanovastudio.ai.provider;

import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * Evolink 渠道适配器首尾帧协议测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-19 18:05
 */
class EvolinkProviderAdapterTest {

    /**
     * Wan 系列模型在首尾帧模式下应发送 image_start 与 image_end，且不发送 image_urls。
     *
     * @return void 无返回值
     */
    @Test
    void shouldSendImageStartAndEndForWanFirstLastFrame() {
        verifyFirstLastFramePayload("wan3.0-image-to-video", true);
    }

    /**
     * 非 Wan 系列模型（如 Seedance）在首尾帧模式下仍通过 image_urls 顺序传递首尾帧。
     *
     * @return void 无返回值
     */
    @Test
    void shouldKeepImageUrlsForSeedanceFirstLastFrame() {
        verifyFirstLastFramePayload("seedance-2.6-image-to-video", false);
    }

    private void verifyFirstLastFramePayload(String model, boolean expectStartEndFields) {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("evolink-flf-task");
        task.setTaskType("video");
        task.setUserId(7L);
        AiTaskDtos.AiTaskMediaReference first = new AiTaskDtos.AiTaskMediaReference(
                "i1", "first.png", "image/png", "image:1", "https://example.com/first.png", "first_frame");
        AiTaskDtos.AiTaskMediaReference last = new AiTaskDtos.AiTaskMediaReference(
                "i2", "last.png", "image/png", "image:2", "https://example.com/last.png", "last_frame");
        Mockito.when(media.resolveReferenceUrl(7L, first)).thenReturn(Mono.just(first.url()));
        Mockito.when(media.resolveReferenceUrl(7L, last)).thenReturn(Mono.just(last.url()));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "video", "首尾帧转场", model,
                Map.of("seconds", "5", "resolution", "720p", "size", "adaptive"),
                List.of(first, last), List.of(), "videoPage", null, null,
                VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "测试", "https://example.com", "key", "evolink", List.of(model));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/videos/generations"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    if (expectStartEndFields) {
                        Assertions.assertEquals(first.url(), payload.get("image_start"));
                        Assertions.assertEquals(last.url(), payload.get("image_end"));
                        Assertions.assertFalse(payload.containsKey("image_urls"));
                    } else {
                        Assertions.assertEquals(List.of(first.url(), last.url()), payload.get("image_urls"));
                        Assertions.assertFalse(payload.containsKey("image_start"));
                        Assertions.assertFalse(payload.containsKey("image_end"));
                    }
                    return Mono.error(new IllegalStateException("测试已捕获请求"));
                });

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, model, false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
        StepVerifier.create(new EvolinkProviderAdapter(client, media, new NovanovaProperties()).execute(context))
                .expectErrorMessage("测试已捕获请求").verify();
    }
}
