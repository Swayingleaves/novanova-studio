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
 * Agnes 渠道适配器首尾帧协议测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-19 18:05
 */
class AgnesProviderAdapterTest {

    /**
     * Agnes 首尾帧模式必须使用 mode=keyframe 并传 first_frame / last_frame，
     * 且不得附带 images 数组或向 prompt 追加参考图标签。
     *
     * @return void 无返回值
     */
    @Test
    void shouldSendKeyframePayloadForFirstLastFrameMode() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("agnes-flf-task");
        task.setTaskType("video");
        task.setUserId(7L);
        AiTaskDtos.AiTaskMediaReference first = new AiTaskDtos.AiTaskMediaReference(
                "i1", "first.png", "image/png", "image:1", "https://example.com/first.png", "first_frame");
        AiTaskDtos.AiTaskMediaReference last = new AiTaskDtos.AiTaskMediaReference(
                "i2", "last.png", "image/png", "image:2", "https://example.com/last.png", "last_frame");
        Mockito.when(media.resolveReferenceUrl(7L, first)).thenReturn(Mono.just(first.url()));
        Mockito.when(media.resolveReferenceUrl(7L, last)).thenReturn(Mono.just(last.url()));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "video", "镜头从白天平稳过渡到夜晚", "agnes-video-2.5",
                Map.of("resolution", "720p", "seconds", "5", "size", "16:9"),
                List.of(first, last), List.of(), "videoPage", null, null,
                VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "测试", "https://example.com/v1", "key", "agnes", List.of(request.model()));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/videos"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    Assertions.assertEquals("keyframe", payload.get("mode"));
                    Assertions.assertEquals(first.url(), payload.get("first_frame"));
                    Assertions.assertEquals(last.url(), payload.get("last_frame"));
                    Assertions.assertFalse(payload.containsKey("images"));
                    Assertions.assertEquals("镜头从白天平稳过渡到夜晚", payload.get("prompt"));
                    return Mono.error(new IllegalStateException("测试已捕获请求"));
                });

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, request.model(), false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
        StepVerifier.create(new AgnesProviderAdapter(client, media, new NovanovaProperties()).execute(context))
                .expectErrorMessage("测试已捕获请求").verify();
    }
}
