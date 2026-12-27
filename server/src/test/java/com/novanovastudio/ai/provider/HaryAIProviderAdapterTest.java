package com.novanovastudio.ai.provider;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.MultipartPart;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/** HaryAI 渠道测试，响应按接口文档（haryai.com/docs/video.md、image.md）的结构编写。 */
class HaryAIProviderAdapterTest {
    private static final String BASE = "https://api.haryai.com/v1";
    private static final String VIDEO = "https://api.haryai.com/api/v3/contents/generations/tasks";
    private static final String SEEDANCE = "doubao-seedance-2-6-261215";
    private static final String SEEDREAM = "dola-seedream-5-5-261028";
    private static final String NANO_BANANA = "gemini-nano-banana-3";
    private static final String GPT_IMAGE = "gpt-image-2.6-sunburst";
    private final AiHttpClient client = mock(AiHttpClient.class);
    private final AiMediaSupport media = mock(AiMediaSupport.class);
    private final HaryAIProviderAdapter adapter = new HaryAIProviderAdapter(client, media, new NovanovaProperties());
    private final List<String> savedIds = new ArrayList<>();

    private static AiTaskDtos.AiTaskMediaReference ref(String url, String role) {
        return new AiTaskDtos.AiTaskMediaReference(null, null, "image/png", null, url, role, null, null);
    }

    private AiTaskExecutionContext context(String type, String baseUrl, String model, Map<String, Object> params,
                                           List<AiTaskDtos.AiTaskMediaReference> images, String mode, boolean cancelled) {
        var task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType(type);
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", "HaryAI", baseUrl, " test-key ", "haryai", List.of(model)),
                model, false, "", new JSONObject(), new AiTaskDtos.CreateAiTaskRequest(type, "a lake at dawn", model, params, images,
                        List.of(), "imagePage", null, null, mode, List.of()),
                () -> Mono.just(cancelled), progress -> Mono.empty(), delta -> Mono.empty(), false, null, false, null,
                id -> Mono.fromRunnable(() -> savedIds.add(id)));
    }

    private AiTaskExecutionContext video(Map<String, Object> params) {
        return context("video", " " + BASE + "/ ", SEEDANCE, params, List.of(), "text-to-video", false);
    }

    private void storesImages() {
        when(media.storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0)))
                .thenAnswer(call -> Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
    }

    private void storesVideo(String url) {
        when(media.storeGeneratedMediaUrl(eq(7L), eq("video"), eq(url), eq("video/mp4"), isNull(), isNull(), isNull()))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
    }

    private static JSONObject succeeded(String id) {
        return JSONObject.parseObject("{\"id\":\"" + id + "\",\"status\":\"succeeded\",\"content\":{\"video_url\":\"https://api.haryai.com/v/"
                + id + ".mp4\"},\"usage\":{\"completion_tokens\":108900,\"total_tokens\":108900}}");
    }

    @Test
    void videoIsSubmittedOnceAndSurvivesPollErrors() {
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(VIDEO), any())).thenAnswer(call -> {
            AiTaskDtos.AiChannelConfig channel = call.getArgument(0);
            assertEquals("test-key", channel.apiKey());
            Map<String, Object> body = call.getArgument(3);
            assertEquals(Map.of("model", SEEDANCE, "content", List.of(Map.of("type", "text", "text", "a lake at dawn")),
                    "ratio", "16:9", "resolution", "1080p", "duration", 8, "generate_audio", false), body);
            return Mono.just(JSONObject.of("id", "task_1"));
        });
        AtomicInteger polls = new AtomicInteger();
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), eq(VIDEO + "/task_1"), isNull())).thenAnswer(call -> switch (polls.incrementAndGet()) {
            case 1 -> Mono.just(JSONObject.of("id", "task_1", "status", "queued"));
            case 2 -> Mono.error(new IOException("connection reset"));
            case 3, 4, 5, 6, 7 -> Mono.error(AiErrorSupport.providerException(503, "{\"error\":{\"code\":\"InternalServiceError\",\"message\":\"Task request failed\"}}", "polling"));
            case 8 -> Mono.error(AiErrorSupport.providerException(429, "{\"error\":{\"code\":\"RateLimitExceeded\",\"message\":\"busy\"}}", "polling"));
            case 9 -> Mono.just(JSONObject.of("id", "task_1", "status", "running"));
            default -> Mono.just(succeeded("task_1"));
        });
        storesVideo("https://api.haryai.com/v/task_1.mp4");
        StepVerifier.withVirtualTime(() -> adapter.execute(video(Map.of("seconds", 8, "size", "16:9", "resolution", "1080p", "generateAudio", false))))
                .thenAwait(Duration.ofMinutes(10))
                .assertNext(result -> {
                    assertEquals("task_1", result.getString("providerTaskId"));
                    assertEquals(108900, result.getJSONObject("usage").getIntValue("totalTokens"));
                })
                .verifyComplete();
        assertEquals(List.of("task_1"), savedIds);
        verify(client, times(1)).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any());
    }

    @Test
    void lostSubmitReplyIsNotSentAgain() {
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(VIDEO), any())).thenReturn(Mono.error(new IOException("connection reset")));
        StepVerifier.withVirtualTime(() -> adapter.execute(video(Map.of())))
                .thenAwait(Duration.ofMinutes(10)).expectError(IOException.class).verify();
        verify(client, times(1)).sendBearerJsonUrlRequest(any(), anyString(), anyString(), any());
    }

    @Test
    void savedTaskIsOnlyPolledAndItsFailureIsShown() {
        var context = video(Map.of());
        context.task().setProviderTaskId("task_2");
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), eq(VIDEO + "/task_2"), isNull())).thenReturn(Mono.just(JSONObject.parseObject(
                "{\"id\":\"task_2\",\"status\":\"failed\",\"error\":{\"code\":\"OutputVideoSensitiveContentDetected\",\"message\":\"The output was refused\"}}")));
        StepVerifier.withVirtualTime(() -> adapter.execute(context)).thenAwait(Duration.ofMinutes(1))
                .expectErrorSatisfies(error -> {
                    assertInstanceOf(AiProviderException.class, error);
                    assertTrue(error.getMessage().contains("refused"), error.getMessage());
                }).verify();
        verify(client, never()).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any());
    }

    @Test
    void pollingStopsOnClientErrorsAndCancellation() {
        assertTrue(HaryAIProviderAdapter.retryable(AiErrorSupport.providerException(408, "{}", "polling")));
        assertFalse(HaryAIProviderAdapter.retryable(AiErrorSupport.providerException(401, "{}", "polling")));
        assertFalse(HaryAIProviderAdapter.retryable(AiErrorSupport.providerException(404,
                "{\"error\":{\"code\":\"NotFound\",\"message\":\"Task not found\"}}", "polling")));
        var cancelled = context("video", BASE, SEEDANCE, Map.of(), List.of(), "text-to-video", true);
        assertThrows(BusinessException.class, () -> adapter.execute(cancelled).block());
        verifyNoInteractions(client);
    }

    @Test
    void framesFollowTheirRolesAndTheFirstFrameSetsTheRatio() {
        var body = HaryAIProviderAdapter.videoBody(SEEDANCE, "p", Map.of("size", "16:9", "seconds", "5"), "first-last-frame-to-video",
                List.of(" Last_Frame ", "first_frame"), List.of("https://cdn.example/end.png", "https://cdn.example/start.png"),
                List.of(), List.of(), new JSONObject());
        assertEquals("adaptive", body.get("ratio"));
        assertEquals(List.of(Map.of("type", "text", "text", "p"),
                Map.of("type", "image_url", "image_url", Map.of("url", "https://cdn.example/end.png"), "role", "last_frame"),
                Map.of("type", "image_url", "image_url", Map.of("url", "https://cdn.example/start.png"), "role", "first_frame")), body.get("content"));
        assertFalse(body.containsKey("generate_audio"));
    }

    @Test
    void referencesKeepTheChosenRatioAndCustomParametersOverride() {
        var body = HaryAIProviderAdapter.videoBody(SEEDANCE, "p", Map.of("size", "9:16", "generateAudio", "true"), "reference-to-video",
                List.of(), List.of("https://cdn.example/a.png"), List.of("https://cdn.example/v.mp4"),
                List.of("https://cdn.example/1.mp3", "https://cdn.example/2.mp3"), JSONObject.of("generate_audio", false, "seed", 7));
        assertEquals("9:16", body.get("ratio"));
        assertEquals(false, body.get("generate_audio"));
        assertEquals(7, body.get("seed"));
        assertEquals(List.of("text", "reference_image", "reference_video", "reference_audio", "reference_audio"),
                ((List<?>) body.get("content")).stream().map(item -> ((Map<?, ?>) item).get("role") == null ? "text" : ((Map<?, ?>) item).get("role")).toList());
    }

    @Test
    void imageSizeFollowsEachModel() {
        assertEquals(Map.of("model", SEEDREAM, "prompt", "p", "size", "2048x1152", "n", 3, "response_format", "url"),
                HaryAIProviderAdapter.imageBody(SEEDREAM, "p", Map.of("count", 3, "resolution", "2K"), "2048x1152", null));
        assertEquals("2K", HaryAIProviderAdapter.imageBody(SEEDREAM, "p", Map.of("resolution", "2k"), "", null).get("size"));
        assertEquals(Map.of("model", NANO_BANANA, "prompt", "p", "aspect_ratio", "16:9", "image_size", "4K", "response_format", "url"),
                HaryAIProviderAdapter.imageBody(NANO_BANANA, "p", Map.of("count", 3, "resolution", "4K", "quality", "high"), "16:9", null));
        assertEquals(Map.of("model", GPT_IMAGE, "prompt", "p", "quality", "high"),
                HaryAIProviderAdapter.imageBody(GPT_IMAGE, "p", Map.of("resolution", "2K", "quality", "high"), "", null));
        assertFalse(HaryAIProviderAdapter.imageBody(SEEDREAM, "p", Map.of("resolution", "auto"), "0x0", null).containsKey("size"));
    }

    @Test
    void ratiosBecomePixelsForSeedreamInOneRequest() {
        storesImages();
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/images/generations"), any())).thenAnswer(call -> {
            Map<String, Object> body = call.getArgument(3);
            assertEquals("2048x1152", body.get("size"));
            assertEquals(2, body.get("n"));
            return Mono.just(JSONObject.parseObject("{\"data\":[{\"url\":\"https://cdn.example/1.png\",\"size\":\"2048x1152\"},"
                    + "{\"url\":\"data:image/png;base64,iVBORw0KGgo=\"}],\"usage\":{\"generated_images\":2}}"));
        });
        var context = context("image", BASE, SEEDREAM, Map.of("size", "16:9", "resolution", "2K", "count", 2), List.of(), null, false);
        assertEquals(2, adapter.execute(context).block().getJSONArray("items").size());
        verify(media).storeGeneratedImageItem(eq(7L), argThat(item -> item.getString("url").startsWith("data:image/png")), isNull(), isNull(), eq(0));
    }

    @Test
    void nanoBananaAsksOncePerImage() {
        storesImages();
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/images/generations"), any())).thenAnswer(call -> {
            assertFalse(call.<Map<String, Object>>getArgument(3).containsKey("n"));
            return Mono.just(JSONObject.parseObject("{\"data\":[{\"b64_json\":\"iVBORw0KGgo=\"}]}"));
        });
        var context = context("image", BASE, NANO_BANANA, Map.of("size", "16:9", "count", 3), List.of(), null, false);
        assertEquals(3, adapter.execute(context).block().getJSONArray("items").size());
        verify(client, times(3)).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any());
    }

    @Test
    void referenceImagesAreUploadedToEdits() {
        storesImages();
        when(media.resolveReferenceBinary(eq(7L), any(), eq("image/png"))).thenReturn(Mono.just(new GeneratedBinary(new byte[]{1}, "image/png")));
        when(media.fileExtension("image/png", "png")).thenReturn("png");
        when(client.formPart(anyString(), anyString())).thenCallRealMethod();
        when(client.filePart(anyString(), anyString(), anyString(), any())).thenCallRealMethod();
        List<String> sent = new ArrayList<>();
        when(client.sendMultipartRequest(any(), eq("/images/edits"), anyString(), any())).thenAnswer(call -> {
            for (MultipartPart part : call.<List<MultipartPart>>getArgument(3)) {
                sent.add(part.name() + "=" + (part.fileName() != null ? part.fileName() : new String(part.data(), StandardCharsets.UTF_8)));
            }
            return Mono.just(JSONObject.parseObject("{\"data\":[{\"b64_json\":\"iVBORw0KGgo=\"}],\"usage\":{\"input_tokens\":10,\"output_tokens\":820}}"));
        });
        var refs = List.of(ref("https://cdn.example/a.png", null), ref("https://cdn.example/b.png", null));
        var result = adapter.execute(context("image", BASE, GPT_IMAGE, Map.of("size", "1024x1024", "quality", "low"), refs, null, false)).block();
        assertEquals(List.of("model=" + GPT_IMAGE, "prompt=a lake at dawn", "size=1024x1024", "quality=low",
                "image[]=reference-1.png", "image[]=reference-2.png"), sent);
        assertEquals(820, result.getJSONObject("usage").getIntValue("outputTokens"));
        sent.clear();
        adapter.execute(context("image", BASE, SEEDREAM, Map.of(), refs, null, false)).block();
        assertEquals(List.of("image=reference-1.png", "image=reference-2.png"), sent.subList(sent.size() - 2, sent.size()));
    }

    @Test
    void otherHostsAndMalformedIdsAreRejectedBeforeAnyCall() {
        assertThrows(BusinessException.class, () -> adapter.execute(
                context("image", "https://relay.example/v1", SEEDREAM, Map.of(), List.of(), null, false)).block());
        var resumed = video(Map.of());
        resumed.task().setProviderTaskId("../models");
        assertThrows(BusinessException.class, () -> adapter.execute(resumed).block());
        verifyNoInteractions(client);
    }
}
