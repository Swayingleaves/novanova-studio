package com.novanovastudio.ai.provider;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import com.novanovastudio.service.PersistenceService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.publisher.Mono;

/**
 * 阿里云百炼 DashScope 原生适配器测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-10 21:40
 */
class DashScopeProviderAdapterTest {

    /** 第三方 HTTP 客户端 */
    private AiHttpClient aiHttpClient;

    /** 媒体持久化服务 */
    private PersistenceService persistenceService;

    /** 待测 DashScope 适配器 */
    private DashScopeProviderAdapter adapter;

    @BeforeEach
    void setUp() {
        aiHttpClient = mock(AiHttpClient.class);
        persistenceService = mock(PersistenceService.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
        adapter = new DashScopeProviderAdapter(
                aiHttpClient,
                new AiMediaSupport(aiHttpClient, persistenceService, properties),
                properties);
    }

    /** 验证 DashScope URL 规范化能够兼容根地址、/api/v1 及兼容模式后缀。 */
    @Test
    void shouldNormalizeDashScopeUrls() {
        Assertions.assertEquals("https://dashscope.aliyuncs.com",
                AiHttpClient.normalizeDashScopeBaseUrl("https://dashscope.aliyuncs.com/"));
        Assertions.assertEquals("https://dashscope.aliyuncs.com",
                AiHttpClient.normalizeDashScopeBaseUrl("https://dashscope.aliyuncs.com/api/v1/"));
        Assertions.assertEquals("https://dashscope.aliyuncs.com",
                AiHttpClient.normalizeDashScopeBaseUrl("https://dashscope.aliyuncs.com/compatible-mode/v1"));
        Assertions.assertEquals("https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation",
                AiHttpClient.buildDashScopeUrl("https://dashscope.aliyuncs.com/api/v1", "/services/aigc/text-generation/generation"));
    }

    /** 纯文本生成应调用 text-generation 原生接口并提取回复内容。 */
    @Test
    void shouldExecuteNativeTextGenerationTask() {
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation"), any()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"output\":{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"你好，百炼\"}}]}}")));

        AiTaskExecutionContext context = context(AiTaskTypes.TEXT, "qwen-plus", "你好", Map.of(), List.of(), List.of(), List.of(), null, null);
        JSONObject result = adapter.execute(context).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("你好，百炼", result.getString("content"));
    }

    /** Qwen-Image 同步多模态生图应把尺寸从 x 转为 * 并转存图片。 */
    @Test
    void shouldExecuteSyncMultimodalImageTask() {
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"), any()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"output\":{\"choices\":[{\"message\":{\"content\":[{\"image\":\"https://dashscope.oss/img1.png\"}]}}]}}")));
        when(aiHttpClient.downloadRemoteBinary(eq("https://dashscope.oss/img1.png"), eq("image/png"), any()))
                .thenReturn(Mono.just(new com.novanovastudio.ai.GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE),
                eq("generated.png"), eq("image/png"), any(byte[].class), isNull(), isNull(), isNull(), eq("https://dashscope.oss/img1.png")))
                .thenReturn(Mono.just(media("https://dashscope.oss/img1.png", "image/png")));

        AiTaskExecutionContext context = context(AiTaskTypes.IMAGE, "qwen-image-plus", "画一只猫",
                Map.of("size", "1024x1024", "count", 1), List.of(), List.of(), List.of(), null, null);
        JSONObject result = adapter.execute(context).block();

        ArgumentCaptor<Object> bodyCaptor = ArgumentCaptor.forClass(Object.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"), bodyCaptor.capture());
        JSONObject sent = JSON.parseObject(JSON.toJSONString(bodyCaptor.getValue()));
        Assertions.assertEquals("1024*1024", sent.getJSONObject("parameters").getString("size"));
        Assertions.assertEquals("https://dashscope.oss/img1.png",
                result.getJSONArray("items").getJSONObject(0).getString("url"));
    }

    /** 万相首尾帧视频任务应附带 X-DashScope-Async 请求头并走 image2video 端点与任务轮询。 */
    @Test
    void shouldExecuteKeyframeVideoTaskWithAsyncHeaderAndPolling() {
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/image2video/video-synthesis"),
                any(), eq(Map.of("X-DashScope-Async", "enable"))))
                .thenReturn(Mono.just(JSON.parseObject("{\"output\":{\"task_id\":\"ds-video-1\",\"task_status\":\"PENDING\"}}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"),
                eq("https://dashscope.aliyuncs.com/api/v1/tasks/ds-video-1"), isNull()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"output\":{\"task_id\":\"ds-video-1\",\"task_status\":\"SUCCEEDED\",\"video_url\":\"https://dashscope.oss/video.mp4\"}}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq("https://dashscope.oss/video.mp4"), eq("video/mp4"), any(), org.mockito.ArgumentMatchers.anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO),
                eq("generated.mp4"), eq("video/mp4"), any(), isNull(), isNull(), isNull(), eq("https://dashscope.oss/video.mp4")))
                .thenReturn(Mono.just(media("https://dashscope.oss/video.mp4", "video/mp4")));

        List<AiTaskDtos.AiTaskMediaReference> refs = List.of(
                new AiTaskDtos.AiTaskMediaReference("i1", "first.png", "image/png", null, "https://storage.example/first.png"),
                new AiTaskDtos.AiTaskMediaReference("i2", "last.png", "image/png", null, "https://storage.example/last.png"));
        AiTaskExecutionContext context = context(AiTaskTypes.VIDEO, "wan2.2-kf2v-flash", "平滑过渡",
                Map.of("seconds", "5", "size", "16:9", "resolution", "720p", "generateAudio", false),
                refs, List.of(), List.of(), "first-last-frame-to-video", null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertNotNull(result);
        Assertions.assertEquals("ds-video-1", result.getString("providerTaskId"));
        Assertions.assertEquals("https://dashscope.oss/video.mp4", result.getJSONObject("item").getString("url"));

        ArgumentCaptor<Object> bodyCaptor = ArgumentCaptor.forClass(Object.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/image2video/video-synthesis"),
                bodyCaptor.capture(), eq(Map.of("X-DashScope-Async", "enable")));
        JSONObject sent = JSON.parseObject(JSON.toJSONString(bodyCaptor.getValue()));
        Assertions.assertEquals("https://storage.example/first.png", sent.getJSONObject("input").getString("first_frame_url"));
        Assertions.assertEquals("https://storage.example/last.png", sent.getJSONObject("input").getString("last_frame_url"));
        Assertions.assertEquals("720P", sent.getJSONObject("parameters").getString("resolution"));
        Assertions.assertFalse(sent.getJSONObject("parameters").containsKey("size"));
        Assertions.assertEquals(false, sent.getJSONObject("parameters").getBoolean("audio"));
    }

    /** Qwen-TTS 语音合成应调用多模态接口并保存音频地址。 */
    @Test
    void shouldExecuteAudioTtsTask() {
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"),
                eq("https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"), any()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"output\":{\"audio\":{\"url\":\"https://dashscope.oss/tts.wav\"}}}")));
        when(aiHttpClient.downloadRemoteBinary(eq("https://dashscope.oss/tts.wav"), eq("audio/wav"), any()))
                .thenReturn(Mono.just(new com.novanovastudio.ai.GeneratedBinary(new byte[] {1, 2, 3}, "audio/wav")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.AUDIO),
                eq("generated.wav"), eq("audio/wav"), any(byte[].class), isNull(), isNull(), isNull(), eq("https://dashscope.oss/tts.wav")))
                .thenReturn(Mono.just(media("https://dashscope.oss/tts.wav", "audio/wav")));

        AiTaskExecutionContext context = context(AiTaskTypes.AUDIO, "qwen3-tts-flash", "你好世界",
                Map.of("voice", "Cherry", "language", "Chinese"), List.of(), List.of(), List.of(), null, null);
        JSONObject result = adapter.execute(context).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("https://dashscope.oss/tts.wav", result.getJSONObject("item").getString("url"));
    }

    private static AiTaskExecutionContext context(String taskType, String model, String prompt,
                                                  Map<String, Object> parameters,
                                                  List<AiTaskDtos.AiTaskMediaReference> references,
                                                  List<AiTaskDtos.AiTaskMediaReference> videoReferences,
                                                  List<AiTaskDtos.AiTaskMediaReference> audioReferences,
                                                  String videoMode, String existingProviderTaskId) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId("ds-task-1");
        task.setUserId(1L);
        task.setTaskType(taskType);
        task.setProviderTaskId(existingProviderTaskId);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "ds-channel", "阿里云百炼", "https://dashscope.aliyuncs.com", "sk-ds-test", "dashscope", List.of(model));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                taskType, prompt, model, parameters, references, videoReferences, "page",
                List.of(), List.of(), videoMode, audioReferences);
        return new AiTaskExecutionContext(
                task, channel, model, true, "medium", new JSONObject(), request,
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(),
                false, Map.of(), false, null, providerTaskId -> Mono.empty());
    }

    private static PersistenceDtos.UploadedMediaResponse media(String url, String mimeType) {
        return new PersistenceDtos.UploadedMediaResponse("media:test", url, 12L, mimeType, null, null, null, null, url);
    }
}
