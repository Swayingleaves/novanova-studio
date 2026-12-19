package com.novanovastudio.ai.provider;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.*;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

class PixelRouterProviderAdapterTest {
    private final AiHttpClient client = mock(AiHttpClient.class);
    private final AiMediaSupport media = mock(AiMediaSupport.class);
    private final PixelRouterProviderAdapter adapter = new PixelRouterProviderAdapter(client, media);
    private final String id = "live_11111111-1111-1111-1111-111111111111";

    private AiTaskExecutionContext context() {
        var task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType(AiTaskTypes.IMAGE);
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", "Pixel Router", "https://pixelrouter.ai/v1", "pr_live_fixture", "pixelrouter", List.of("auto")),
                "auto", false, "", new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "湖泊", "auto",
                        Map.of("size", "16:9"), List.of(), List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
    }

    @Test
    void resumeOnlyReadsExistingJob() {
        var context = context();
        context.task().setProviderTaskId(id);
        var job = JSONObject.of("id", id, "status", "completed", "type", "image", "model", "test/image",
                "sandbox", false, "cost_usd", 0.02, "output", "https://example.org/image");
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
        assertThrows(IllegalStateException.class, () -> adapter.execute(context).block());
        verifyNoInteractions(client);
    }
}
