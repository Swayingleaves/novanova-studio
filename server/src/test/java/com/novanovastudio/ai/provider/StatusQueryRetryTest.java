package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 内置视频渠道状态查询遇到瞬态失败时的重试测试，HTTP与媒体存储全部用mock。
 */
class StatusQueryRetryTest {

    /** 上游任务ID，同时满足 Pixel Router 的编号格式。 */
    private static final String PROVIDER_TASK_ID = "live_11111111-1111-1111-1111-111111111111";

    /** 各渠道完成响应的合集：前者用 completed，后者用 succeeded。 */
    private static final String COMPLETED = "{'id':'" + PROVIDER_TASK_ID + "','type':'video','status':'completed',"
            + "'url':'https://e.com/v.mp4','output':'https://e.com/v.mp4','results':['https://e.com/v.mp4'],'videos':['https://e.com/v.mp4']}";
    private static final String SUCCEEDED = "{'status':'succeeded','content':{'video_url':'https://e.com/v.mp4'},"
            + "'output':{'task_status':'SUCCEEDED','video_url':'https://e.com/v.mp4'},"
            + "'task':{'status':'succeeded','content':{'url':'https://e.com/v.mp4'}}}";

    private final NovanovaProperties properties = new NovanovaProperties();
    private final AtomicInteger queries = new AtomicInteger();
    private final AiMediaSupport media = Mockito.mock(AiMediaSupport.class, call -> call.getMethod().getReturnType() == boolean.class
            ? true : Mono.just(new PersistenceDtos.UploadedMediaResponse("video:out", "https://s.com/v.mp4", 10L, "video/mp4", null, null, null, null)));

    static Stream<String> formats() {
        return Stream.of("agnes", "dashscope", "evolink", "imagineart", "minimax", "nana", "newapi", "openai", "pixelrouter", "seedance");
    }

    /** 一次连接中断不能让已经在上游出片的任务失败，恢复后继续取回同一个任务。 */
    @ParameterizedTest(name = "{0}")
    @MethodSource("formats")
    void shouldKeepPaidTaskWhenOneStatusQueryIsInterrupted(String format) {
        StepVerifier.withVirtualTime(() -> execute(format, 1, new IOException("Connection reset")))
                .thenAwait(Duration.ofMinutes(1))
                .assertNext(result -> Assertions.assertEquals("https://s.com/v.mp4", result.getJSONObject("item").getString("url")))
                .verifyComplete();
        Assertions.assertEquals(2, queries.get());
    }

    /** 网关 5xx 同样重试；一直不恢复时抛出原始错误，保留错误分类。 */
    @Test
    void shouldReportOriginalErrorWhenGatewayStaysDown() {
        Throwable badGateway = AiErrorSupport.providerException(502, "Bad Gateway", "polling");
        StepVerifier.withVirtualTime(() -> execute("seedance", Integer.MAX_VALUE, badGateway))
                .thenAwait(Duration.ofMinutes(1))
                .verifyErrorSatisfies(error -> Assertions.assertSame(badGateway, error));
        Assertions.assertEquals(4, queries.get());
    }

    /** 鉴权失败重试没有意义，立即失败。 */
    @Test
    void shouldNotRetryRejectedStatusQuery() {
        StepVerifier.withVirtualTime(() -> execute("seedance", 1, AiErrorSupport.providerException(401, "", "polling")))
                .thenAwait(Duration.ofMinutes(1))
                .verifyError();
        Assertions.assertEquals(1, queries.get());
    }

    /** 恢复一个已有上游编号的任务，前 failures 次状态查询返回指定错误。 */
    private Mono<JSONObject> execute(String format, int failures, Throwable failure) {
        String finished = List.of("dashscope", "minimax", "nana", "seedance").contains(format) ? SUCCEEDED : COMPLETED;
        AiHttpClient client = Mockito.mock(AiHttpClient.class, call -> Mono.defer(() -> {
            Assertions.assertEquals("GET", call.getArgument(1), "恢复轮询不能重新提交");
            return queries.getAndIncrement() < failures ? Mono.error(failure) : Mono.just(JSON.parseObject(finished));
        }));
        AiProviderAdapter adapter = switch (format) {
            case "agnes" -> new AgnesProviderAdapter(client, media, properties);
            case "dashscope" -> new DashScopeProviderAdapter(client, media, properties);
            case "evolink" -> new EvolinkProviderAdapter(client, media, properties);
            case "imagineart" -> new ImagineArtProviderAdapter(client, media, properties);
            case "minimax" -> new MiniMaxProviderAdapter(client, media, properties);
            case "nana" -> new NanaProviderAdapter(client, media, properties, null);
            case "newapi" -> new NewApiProviderAdapter(client, media, properties);
            case "openai" -> new OpenAiProviderAdapter(client, media, properties);
            case "pixelrouter" -> new PixelRouterProviderAdapter(client, media, properties);
            default -> new SeedanceProviderAdapter(client, media, properties);
        };
        AiGenerationTask task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType("video");
        task.setProviderTaskId(PROVIDER_TASK_ID);
        String model = "MiniMax-H3";
        return adapter.execute(new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", format, "https://pixelrouter.ai/v1", "key", format, List.of(model)),
                model, false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest("video", "纸船", model, Map.of(), List.of(), List.of(), "canvas"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(),
                false, null, false, null, id -> Mono.empty(), "seedance"));
    }
}
