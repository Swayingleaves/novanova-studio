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
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class MartLLMProviderAdapterTest {
    private static final String BASE = "https://api.martllm.com/v1";
    private static final String KEY = "mart_fixture";
    private final AiHttpClient client = mock(AiHttpClient.class);
    private final AiMediaSupport media = mock(AiMediaSupport.class);
    private final MartLLMProviderAdapter adapter = new MartLLMProviderAdapter(client, media, new NovanovaProperties());

    private static AiTaskDtos.AiTaskMediaReference ref(String url, String role) {
        return new AiTaskDtos.AiTaskMediaReference(null, null, "image/png", null, url, role, null, null);
    }

    private AiTaskExecutionContext context(String type, String baseUrl, Map<String, Object> params,
                                           List<AiTaskDtos.AiTaskMediaReference> images, String mode,
                                           List<AiTaskDtos.AiTaskMediaReference> audios) {
        var task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType(type);
        String model = "image".equals(type) ? "bytedance/seedream-v5-5" : "alibaba/happy-wan/image-to-video";
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", "MartLLM", baseUrl, " " + KEY + " ", "martllm", List.of(model)),
                model, false, "", new AiTaskDtos.CreateAiTaskRequest(type, "a lake at dawn", model, params, images,
                        List.of(), "imagePage", null, null, mode, audios),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
    }

    private void httpUrlsAreLinks() {
        when(media.isHttpUrl(anyString())).thenAnswer(call -> call.<String>getArgument(0).matches("https?://.+"));
    }

    private void resolveReferencesAsIs() {
        when(media.resolveReferenceUrl(eq(7L), any())).thenAnswer(call ->
                Mono.just(call.<AiTaskDtos.AiTaskMediaReference>getArgument(1).url()));
    }

    @Test
    void imageWithReferencesUsesEditsAndDownloadsWithKeyOnlyFromApiHost() {
        httpUrlsAreLinks();
        resolveReferencesAsIs();
        var context = context("image", " https://api.martllm.com/v1/ ", Map.of("size", "16:9", "count", 2),
                List.of(ref("https://cdn.example/a.png", null), ref("https://cdn.example/b.png", null)), null, List.of());
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/images/edits"), any())).thenAnswer(call -> {
            AiTaskDtos.AiChannelConfig channel = call.getArgument(0);
            assertEquals(KEY, channel.apiKey());
            Map<String, Object> body = call.getArgument(3);
            assertEquals("bytedance/seedream-v5-5", body.get("model"));
            assertEquals(2, body.get("n"));
            assertEquals("16:9", body.get("aspect_ratio"));
            assertEquals(List.of("https://cdn.example/a.png", "https://cdn.example/b.png"), body.get("input_images"));
            return Mono.just(JSONObject.parseObject("{\"data\":[{\"url\":\"" + BASE + "/media/artifacts/j1/0\"},"
                    + "{\"url\":\"https://elsewhere.example/1.png\"}]}"));
        });
        when(media.storeGeneratedMediaUrl(eq(7L), eq("image"), anyString(), eq("image/png"), isNull(), isNull(), isNull(), any()))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(2, adapter.execute(context).block().getJSONArray("items").size());
        verify(media).storeGeneratedMediaUrl(eq(7L), eq("image"), eq(BASE + "/media/artifacts/j1/0"), eq("image/png"),
                isNull(), isNull(), isNull(), eq(KEY));
        verify(media).storeGeneratedMediaUrl(eq(7L), eq("image"), eq("https://elsewhere.example/1.png"), eq("image/png"),
                isNull(), isNull(), isNull(), isNull());
    }

    @Test
    void textImageUsesGenerationsAndCustomParametersOverride() {
        httpUrlsAreLinks();
        var context = context("image", BASE, Map.of("size", "1024x1024", "resolution", "auto"), List.of(), null, List.of());
        context.customBodyParameters().putAll(Map.of("resolution", "2K", "max_cost", 0.05));
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/images/generations"), any())).thenAnswer(call -> {
            Map<String, Object> body = call.getArgument(3);
            assertEquals("1024x1024", body.get("size"));
            assertEquals("2K", body.get("resolution"));
            assertEquals(0.05, body.get("max_cost"));
            assertFalse(body.containsKey("input_images"));
            assertFalse(body.containsKey("n"));
            return Mono.just(JSONObject.parseObject("{\"data\":[{\"url\":\"" + BASE + "/files/file_1/content\"}]}"));
        });
        when(media.storeGeneratedMediaUrl(eq(7L), eq("image"), anyString(), anyString(), isNull(), isNull(), isNull(), eq(KEY)))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(1, adapter.execute(context).block().getJSONArray("items").size());
    }

    @Test
    void videoSubmitsOnceWithIdempotencyKeyThenPollsAndStores() {
        resolveReferencesAsIs();
        var context = context("video", BASE, Map.of("seconds", 5, "size", "1280x720", "resolution", "720p", "generateAudio", true),
                List.of(ref("https://cdn.example/end.png", "last_frame"), ref("https://cdn.example/start.png", "first_frame")),
                "first-last-frame-to-video",
                List.of(new AiTaskDtos.AiTaskMediaReference(null, null, "audio/mpeg", null, "https://cdn.example/v.mp3", null, null, null)));
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/video/generations"), any(), anyMap())).thenAnswer(call -> {
            Map<String, Object> body = call.getArgument(3);
            Map<String, String> headers = call.getArgument(4);
            assertEquals("novanova-task-1", headers.get("Idempotency-Key"));
            assertEquals(5, body.get("duration_seconds"));
            assertEquals("16:9", body.get("aspect_ratio"));
            assertEquals("720p", body.get("resolution"));
            assertEquals("https://cdn.example/start.png", body.get("image_url"));
            assertEquals("https://cdn.example/end.png", body.get("end_image_url"));
            assertFalse(body.containsKey("input_images"));
            assertEquals("https://cdn.example/v.mp3", body.get("audio_url"));
            assertEquals(true, body.get("audio"));
            return Mono.just(JSONObject.of("id", "job_1", "status", "queued"));
        });
        AtomicInteger polls = new AtomicInteger();
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), eq(BASE + "/video/generations/job_1"), isNull())).thenAnswer(call ->
                Mono.just(polls.incrementAndGet() == 1
                        ? JSONObject.of("id", "job_1", "status", "running", "progress", 0.4)
                        : JSONObject.parseObject("{\"id\":\"job_1\",\"status\":\"succeeded\",\"results\":[{\"url\":\""
                                + BASE + "/media/artifacts/job_1/0\",\"content_type\":\"video/mp4\"}]}")));
        when(media.storeGeneratedMediaUrl(eq(7L), eq("video"), eq(BASE + "/media/artifacts/job_1/0"), eq("video/mp4"),
                isNull(), isNull(), isNull(), eq(KEY))).thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        StepVerifier.withVirtualTime(() -> adapter.execute(context))
                .thenAwait(Duration.ofMinutes(5))
                .assertNext(result -> assertEquals("job_1", result.getString("providerTaskId")))
                .verifyComplete();
        verify(client, times(1)).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any(), anyMap());
    }

    @Test
    void resumeOnlyPollsTheSavedJobAndSurfacesItsFailure() {
        var context = context("video", BASE, Map.of(), List.of(), null, List.of());
        context.task().setProviderTaskId("job_2");
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), eq(BASE + "/video/generations/job_2"), isNull())).thenReturn(Mono.just(
                JSONObject.parseObject("{\"id\":\"job_2\",\"status\":\"failed\",\"error\":{\"code\":\"content_policy\",\"message\":\"The prompt was refused\"}}")));
        StepVerifier.withVirtualTime(() -> adapter.execute(context))
                .thenAwait(Duration.ofMinutes(1))
                .expectErrorSatisfies(error -> {
                    assertInstanceOf(AiProviderException.class, error);
                    assertTrue(error.getMessage().contains("refused"), error.getMessage());
                })
                .verify();
        verify(client, never()).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any(), anyMap());
    }

    @Test
    void rejectsOtherHostsAndMalformedRecoveryIdsBeforeAnyCall() {
        var proxy = context("image", "https://relay.example/v1", Map.of(), List.of(), null, List.of());
        assertThrows(BusinessException.class, () -> adapter.execute(proxy).block());
        var resumed = context("video", BASE, Map.of(), List.of(), null, List.of());
        resumed.task().setProviderTaskId("../balance");
        assertThrows(BusinessException.class, () -> adapter.execute(resumed).block());
        verifyNoInteractions(client);
    }

    @Test
    void pollingKeepsGoingAfterServerErrorsButStopsOnClientErrors() {
        assertTrue(MartLLMProviderAdapter.retryable(AiErrorSupport.providerException(503, "{}", "polling")));
        assertTrue(MartLLMProviderAdapter.retryable(AiErrorSupport.providerException(429, "{}", "polling")));
        assertTrue(MartLLMProviderAdapter.retryable(new IllegalStateException("connection reset")));
        assertFalse(MartLLMProviderAdapter.retryable(AiErrorSupport.providerException(401,
                "{\"error\":{\"code\":\"invalid_api_key\"}}", "polling")));
        assertFalse(MartLLMProviderAdapter.retryable(AiErrorSupport.providerException(404, "{}", "polling")));
    }

    @Test
    void ratioReducesPixelSizes() {
        assertEquals("16:9", MartLLMProviderAdapter.ratio("1920x1080"));
        assertEquals("9:16", MartLLMProviderAdapter.ratio("9:16"));
        assertEquals("", MartLLMProviderAdapter.ratio("auto"));
        assertEquals("", MartLLMProviderAdapter.ratio("0x0"));
        assertEquals("", MartLLMProviderAdapter.ratio("0:0"));
        assertEquals("1:2", MartLLMProviderAdapter.ratio("99999999999999999999x199999999999999999998"));
    }

    @Test
    void imageBodyDropsZeroSizes() {
        var body = MartLLMProviderAdapter.imageBody("m", "p", Map.of(), "0x0", List.of(), new JSONObject());
        assertFalse(body.containsKey("size"));
        assertFalse(body.containsKey("aspect_ratio"));
        assertEquals("2048x1152", MartLLMProviderAdapter.imageBody("m", "p", Map.of(), "2048x1152", List.of(), new JSONObject()).get("size"));
    }

    @Test
    void dataUrlImageResultIsStoredInlineNotDownloaded() {
        var context = context("image", BASE, Map.of(), List.of(), null, List.of());
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), eq(BASE + "/images/generations"), any())).thenReturn(Mono.just(
                JSONObject.parseObject("{\"data\":[{\"url\":\"data:image/png;base64,iVBORw0KGgo=\",\"mimeType\":\"image/png\"}]}")));
        when(media.isHttpUrl(anyString())).thenReturn(false);
        when(media.storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0)))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(1, adapter.execute(context).block().getJSONArray("items").size());
        verify(media, never()).storeGeneratedMediaUrl(anyLong(), anyString(), anyString(), anyString(), any(), any(), any(), any());
    }

    @Test
    void framesAreChosenByIndexSoTheSameImageCanAlsoBeAReference() {
        var refs = List.of(ref("https://cdn.example/a.png", " First_Frame "), ref("https://cdn.example/a.png", "reference"),
                ref("https://cdn.example/b.png", null));
        var urls = refs.stream().map(AiTaskDtos.AiTaskMediaReference::url).toList();
        var body = MartLLMProviderAdapter.videoBody("m", "p", Map.of(), "reference-to-video", refs, urls, List.of(), List.of(),
                new JSONObject());
        assertEquals("https://cdn.example/a.png", body.get("image_url"));
        assertEquals(List.of("https://cdn.example/a.png", "https://cdn.example/b.png"), body.get("input_images"));
    }

    @Test
    void lastFrameAtIndexZeroDoesNotAlsoBecomeTheFirstFrame() {
        var refs = List.of(ref("https://cdn.example/end.png", "last_frame"), ref("https://cdn.example/x.png", null));
        var urls = refs.stream().map(AiTaskDtos.AiTaskMediaReference::url).toList();
        var body = MartLLMProviderAdapter.videoBody("m", "p", Map.of(), "image-to-video", refs, urls, List.of(), List.of(),
                new JSONObject());
        assertEquals("https://cdn.example/x.png", body.get("image_url"));
        assertEquals("https://cdn.example/end.png", body.get("end_image_url"));
        assertFalse(body.containsKey("input_images"));
    }

    @Test
    void severalAudioReferencesGoAsAList() {
        var body = MartLLMProviderAdapter.videoBody("m", "p", Map.of(), "reference-to-video", List.of(), List.of(), List.of(),
                List.of("https://cdn.example/1.mp3", "https://cdn.example/2.mp3"), new JSONObject());
        assertEquals(List.of("https://cdn.example/1.mp3", "https://cdn.example/2.mp3"), body.get("audio_url"));
    }

    @Test
    void cancellationIsRecognised() {
        assertTrue(MartLLMProviderAdapter.isCancelled(new BusinessException(com.novanovastudio.common.ErrorCode.BUSINESS_ERROR,
                com.novanovastudio.common.SystemMessage.of("business.taskCanceled"))));
        assertFalse(MartLLMProviderAdapter.isCancelled(new IllegalStateException("x")));
    }
}
