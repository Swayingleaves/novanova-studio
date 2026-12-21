package com.novanovastudio.ai.provider;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class PixelRouterProviderAdapterTest {
    private final AiHttpClient client = mock(AiHttpClient.class);
    private final AiMediaSupport media = mock(AiMediaSupport.class);
    private final PixelRouterProviderAdapter adapter = new PixelRouterProviderAdapter(client, media, new NovanovaProperties());
    private final String id = "live_11111111-1111-1111-1111-111111111111";

    private AiTaskExecutionContext context() {
        return context("image", "pr_live_fixture", Map.of("size", "16:9"));
    }

    private AiTaskExecutionContext context(String type, String key, Map<String, Object> params) {
        return context(type, key, params, "auto");
    }

    private AiTaskExecutionContext context(String type, String key, Map<String, Object> params, String model) {
        var task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType(type);
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", "Pixel Router", " https://pixelrouter.ai/v1/ ", key, "pixelrouter", List.of(model)),
                model, false, "", new AiTaskDtos.CreateAiTaskRequest(type, "湖泊", model,
                        params, List.of(), List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
    }

    @Test
    void resumeOnlyReadsExistingJob() {
        var context = context();
        context.task().setProviderTaskId(id);
        var job = JSONObject.of("id", id, "status", "completed", "type", "image", "model", "test/image",
                "output", "https://example.org/image");
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), endsWith(id), isNull())).thenReturn(Mono.just(job));
        when(media.storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0)))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(id, adapter.execute(context).block().getString("providerTaskId"));
        verify(client, never()).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any(), anyMap());
    }

    @Test
    void rejectsMalformedRecoveryId() {
        var context = context();
        context.task().setProviderTaskId("../invalid");
        assertThrows(BusinessException.class, () -> adapter.execute(context).block());
        verifyNoInteractions(client);
    }

    @Test
    void malformedDurationAndSizeUseSafeDefaultsAndPreserveConfiguredLimit() {
        var context = context("video", " pr_live_fixture ", Map.of("seconds", "auto", "size", "1920x1080"));
        context.customBodyParameters().putAll(Map.of("max_cost", 1.25, "model", "bad", "resolution", "720p", "aspect_ratio", "9:16"));
        when(client.sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any(), anyMap())).thenAnswer(call -> {
            AiTaskDtos.AiChannelConfig channel = call.getArgument(0);
            assertEquals("pr_live_fixture", channel.apiKey());
            Map<String, Object> body = call.getArgument(3);
            assertEquals(1.25, body.get("max_cost"));
            assertEquals(5, body.get("duration"));
            assertEquals("720p", body.get("resolution"));
            assertEquals("auto", body.get("model"));
            assertEquals("9:16", body.get("aspect_ratio"));
            return Mono.just(JSONObject.of("id", id, "status", "failed", "error", "Insufficient balance"));
        });
        var failure = assertThrows(AiProviderException.class, () -> adapter.execute(context).block());
        assertTrue(failure.getMessage().contains("Insufficient balance"));
    }

    @Test
    void negativeBudgetFailsBeforeSending() {
        var context = context();
        context.customBodyParameters().put("max_cost", -1);
        assertThrows(BusinessException.class, () -> adapter.execute(context).block());
        verifyNoInteractions(client);
    }

    @Test
    void savesSandboxSampleAndDoesNotDiscardCompletedMediaOnPriceMismatch() {
        var context = context("image", " pr_test_fixture ", Map.of("size", ""));
        String sampleId = id.replace("live_", "gen_");
        context.task().setProviderTaskId(sampleId);
        var job = JSONObject.of("id", sampleId, "status", "completed", "type", "image", "model", "test/image",
                "sandbox", true, "cost_usd", 1.0, "output", "/media/ocean.png");
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), endsWith(sampleId), isNull())).thenReturn(Mono.just(job));
        when(media.storeGeneratedImageItem(eq(7L), argThat(item ->
                "https://pixelrouter.ai/media/ocean.png".equals(item.getString("url"))), isNull(), isNull(), eq(0)))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(sampleId, adapter.execute(context).block().getString("providerTaskId"));
    }

    @Test
    void rejectsSandboxTaskOnLiveChannel() {
        var context = context();
        context.task().setProviderTaskId(id.replace("live_", "gen_"));
        assertThrows(BusinessException.class, () -> adapter.execute(context).block());
        verifyNoInteractions(client);
    }

    @Test
    void acceptsCanonicalOrMissingModelAndNullEnvironment() {
        var context = context("image", "pr_live_fixture", Map.of(), "alias");
        context.task().setProviderTaskId(id);
        var job = JSONObject.of("id", id, "status", "completed", "type", "image",
                "model", "test/image", "output", "https://example.org/image");
        job.put("sandbox", null);
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), endsWith(id), isNull())).thenReturn(Mono.just(job));
        when(media.storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0)))
                .thenReturn(Mono.just(mock(PersistenceDtos.UploadedMediaResponse.class)));
        assertEquals(id, adapter.execute(context).block().getString("providerTaskId"));
        job.remove("model");
        assertEquals(id, adapter.execute(context).block().getString("providerTaskId"));
        job.put("sandbox", true);
        assertThrows(BusinessException.class, () -> adapter.execute(context).block());
        verify(media, times(2)).storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0));
    }

    @Test
    void completedMediaStorageCanOutlastPollingDeadline() {
        var context = context();
        context.task().setProviderTaskId(id);
        var job = JSONObject.of("id", id, "status", "completed", "type", "image",
                "output", "https://example.org/image");
        when(client.sendBearerJsonUrlRequest(any(), eq("GET"), endsWith(id), isNull())).thenReturn(Mono.just(job));
        Duration delay = Duration.ofSeconds(new NovanovaProperties().timeoutSettings().taskWaitTimeoutSeconds() + 1L);
        when(media.storeGeneratedImageItem(eq(7L), any(), isNull(), isNull(), eq(0)))
                .thenAnswer(call -> Mono.delay(delay).thenReturn(mock(PersistenceDtos.UploadedMediaResponse.class)));
        StepVerifier.withVirtualTime(() -> adapter.execute(context))
                .thenAwait(delay)
                .assertNext(result -> assertEquals(id, result.getString("providerTaskId")))
                .verifyComplete();
    }
}
