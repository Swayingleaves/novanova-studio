package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiProviderRequestTracking;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * loopling 视频渠道测试：响应按真实接口的形状录制，HTTP与媒体存储全部用mock，不产生费用。
 */
class LooplingProviderAdapterTest {

    private static final String ID = "vgen_3f0c6a52-8d1e-4b7a-9c55-1f2e3d4c5b6a";
    private static final String QUEUED = "{'id':'" + ID + "','object':'video.generation','status':'queued','model':'happywan',"
            + "'estimated_seconds':150,'deadline_at':'1970-01-01T00:30:00.000Z','ink_reserved':8}";
    private static final String RUNNING = QUEUED.replace("queued", "running").replace("'ink_reserved'", "'progress':42,'ink_reserved'");
    private static final String SUCCEEDED = "{'id':'" + ID + "','object':'video.generation','status':'succeeded','model':'happywan',"
            + "'video':{'url':'https://files.example.com/clip.mp4?sig=1','content_type':'video/mp4','duration_seconds':2}}";
    private static final String FAILED = "{'id':'" + ID + "','status':'failed','ink_charged':0,"
            + "'error':{'code':'content_rejected','message':'The prompt was refused by the content check.','retryable':false}}";

    /** 虚拟时间，长于任何等待上限：任务没有按预期结束时测试会失败，而不是一直挂起。 */
    private static final Duration WAIT = Duration.ofHours(1);

    private final AiHttpClient client = Mockito.mock(AiHttpClient.class);
    private final AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
    private final LooplingProviderAdapter adapter = new LooplingProviderAdapter(client, media, new NovanovaProperties());

    /** 依次返回的提交、查询和上传结果；最后一个会重复返回。 */
    private final Deque<Object> submits = new ArrayDeque<>();
    private final Deque<Object> queries = new ArrayDeque<>();
    private final Deque<Object> uploads = new ArrayDeque<>();
    private final List<String> calls = new ArrayList<>();
    private final List<String> keys = new ArrayList<>();
    private final List<Map<String, Object>> bodies = new ArrayList<>();
    private final List<Integer> progress = new ArrayList<>();
    private final List<String> recorded = new ArrayList<>();
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private int sentMarks;

    @BeforeEach
    void setUp() {
        submits.add(QUEUED);
        queries.add(SUCCEEDED);
        Mockito.when(client.sendBearerJsonUrlRequest(ArgumentMatchers.any(), ArgumentMatchers.eq("POST"),
                ArgumentMatchers.eq("https://loopling.ai/v1/video/generations"), ArgumentMatchers.any(), ArgumentMatchers.anyMap())).thenAnswer(call -> tracked(() -> {
                    assertOfficialChannel(call.getArgument(0));
                    calls.add("submit");
                    bodies.add(call.getArgument(3));
                    keys.add(call.<Map<String, String>>getArgument(4).get("Idempotency-Key"));
                    return next(submits);
                }));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.any(), ArgumentMatchers.anyString(), ArgumentMatchers.anyString(), ArgumentMatchers.any())).thenAnswer(call -> {
            Supplier<Mono<JSONObject>> response = () -> {
                assertOfficialChannel(call.getArgument(0));
                calls.add(call.getArgument(1) + " " + call.getArgument(2));
                return "GET".equals(call.getArgument(1)) ? next(queries)
                        : Mono.error(error(409, "invalid_request_error", "The generation has been sent to the provider"));
            };
            return "GET".equals(call.getArgument(1)) ? Mono.defer(response) : tracked(response);
        });
        Mockito.when(client.sendMultipartRequest(ArgumentMatchers.any(), ArgumentMatchers.eq("/files"), ArgumentMatchers.anyString(), ArgumentMatchers.anyList()))
                .thenAnswer(call -> tracked(() -> {
                    calls.add("upload");
                    return next(uploads);
                }));
        Mockito.when(client.filePart(ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any())).thenCallRealMethod();
        Mockito.when(media.resolveReferenceBinary(ArgumentMatchers.eq(7L), ArgumentMatchers.any(), ArgumentMatchers.anyString()))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1}, "image/png")));
        Mockito.when(media.storeGeneratedMediaUrl(ArgumentMatchers.eq(7L), ArgumentMatchers.eq("video"), ArgumentMatchers.startsWith("https://files.example.com/clip.mp4"),
                ArgumentMatchers.eq("video/mp4"), ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse("video:out", "https://s.com/v.mp4", 10L, "video/mp4", null, null, null, null)));
    }

    /** 文生视频：提交一次、上报进度、保存任务ID，像素尺寸换成比例，请求只带项目名。 */
    @Test
    void shouldSubmitPollAndStoreTextToVideo() {
        queue(queries, RUNNING, SUCCEEDED);
        succeeds(context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of("seconds", "2", "size", "720x1280", "resolution", "480P", "generateAudio", false)));

        Assertions.assertEquals(List.of("submit", "GET /video/generations/" + ID, "GET /video/generations/" + ID), calls);
        Assertions.assertEquals(Map.of("model", "happywan", "prompt", "纸船", "duration", 2, "resolution", "480p", "aspect_ratio", "9:16",
                "generate_audio", false, "metadata", Map.of("client", "novanova-studio")), bodies.getFirst());
        Assertions.assertEquals(List.of("novanova-task-1"), keys);
        Assertions.assertEquals(List.of(ID), recorded);
        Assertions.assertEquals(List.of(10, 42), progress);
        // 下载走无密钥的转存入口，不使用带 Bearer 的重载。
        Mockito.verify(media, Mockito.never()).storeGeneratedMediaUrl(ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any(),
                ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any(), ArgumentMatchers.any());
    }

    /** 首尾帧逐个上传后按角色传文件ID；上传不算生成请求，不影响取消退款。 */
    @Test
    void shouldUploadFramesBeforeSubmitting() {
        queue(uploads, "{'id':'file_a'}", "{'id':'file_b'}");
        succeeds(context("seedance-2.5", VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO, Map.of("size", "adaptive"), image("first_frame"), image("last_frame")));

        Assertions.assertEquals(List.of("upload", "upload", "submit"), calls.subList(0, 3));
        Assertions.assertEquals("file_a", bodies.getFirst().get("first_frame_url"));
        Assertions.assertEquals("file_b", bodies.getFirst().get("last_frame_url"));
        Assertions.assertFalse(bodies.getFirst().containsKey("aspect_ratio"));
        Assertions.assertEquals(1, sentMarks);
    }

    /** happywan 有首帧、画幅选自动时明确传 adaptive，保持首帧的原始比例。 */
    @Test
    void shouldFollowFirstFrameOnHappyWan() {
        queue(uploads, "{'id':'file_a'}");
        succeeds(context("happywan", VideoGenerationMode.IMAGE_TO_VIDEO, Map.of("size", "auto"), image(null)));

        Assertions.assertEquals("file_a", bodies.getFirst().get("first_frame_url"));
        Assertions.assertEquals("adaptive", bodies.getFirst().get("aspect_ratio"));
    }

    /** 参考素材走 reference 字段，上传中断后重试。 */
    @Test
    void shouldSendReferenceImagesAndRetryInterruptedUpload() {
        queue(uploads, new IOException("Connection reset"), "{'id':'file_a'}");
        succeeds(context("seedance-2.5", VideoGenerationMode.REFERENCE_TO_VIDEO, Map.of(), image(null)));

        Assertions.assertEquals(List.of("file_a"), bodies.getFirst().get("reference_image_urls"));
        Assertions.assertFalse(bodies.getFirst().containsKey("first_frame_url"));
    }

    /** 图片加音频时页面按图生视频提交：首帧不能与参考素材同时传，图片改按参考图发送，音频逐段上传后传文件ID。 */
    @Test
    void shouldSendReferenceAudioBesideImage() {
        queue(uploads, "{'id':'file_image'}", "{'id':'file_audio_1'}", "{'id':'file_audio_2'}");
        succeeds(context("seedance-2.5", VideoGenerationMode.IMAGE_TO_VIDEO, Map.of(), image(null), audio(), audio()));

        Assertions.assertEquals(List.of("file_image"), bodies.getFirst().get("reference_image_urls"));
        Assertions.assertEquals(List.of("file_audio_1", "file_audio_2"), bodies.getFirst().get("reference_audio_urls"));
        Assertions.assertFalse(bodies.getFirst().containsKey("first_frame_url"));
    }

    /** 模型的自定义参数会合并进请求体，时长和尺寸的脏值使用安全默认值。 */
    @Test
    void shouldMergeCustomParametersAndTolerateDirtyValues() {
        AiTaskExecutionContext context = context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of("seconds", "5s", "size", "", "resolution", "auto"));
        context.customBodyParameters().putAll(Map.of("aspect_ratio", "9:16", "seed", 7));
        succeeds(context);

        Assertions.assertEquals(Map.of("model", "happywan", "prompt", "纸船", "duration", 5, "aspect_ratio", "9:16", "seed", 7,
                "metadata", Map.of("client", "novanova-studio")), bodies.getFirst());
    }

    /** 连接中断、网关页面、500 和 409 都不能说明是否受理，用同一个幂等键重发同一请求。 */
    @ParameterizedTest
    @ValueSource(strings = {"lost", "page", "empty", "500", "409"})
    void shouldRepeatUnclearSubmissionWithSameKey(String outcome) {
        queue(submits, switch (outcome) {
            case "lost" -> new IOException("Connection reset");
            case "page" -> AiErrorSupport.providerException(502, "<html>Bad gateway</html>", "submission");
            case "empty" -> "{}";
            case "500" -> error(500, "server_error", "Something went wrong");
            default -> error(409, "invalid_request_error", "This Idempotency-Key is in use by another request");
        }, QUEUED);
        succeeds(context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of()));

        Assertions.assertEquals(List.of("novanova-task-1", "novanova-task-1"), keys);
        Assertions.assertEquals(bodies.get(0), bodies.get(1));
        Assertions.assertEquals(List.of(ID), recorded);
    }

    /** 上游明确拒绝时未受理、不计费：展示上游说明，不重发。 */
    @ParameterizedTest
    @CsvSource({"400,invalid_request_error", "401,authentication_error", "402,insufficient_ink_error", "422,invalid_request_error",
            "429,rate_limit_error", "503,provider_error"})
    void shouldNotRepeatRefusedSubmission(int status, String type) {
        queue(submits, error(status, type, "Refused for a reason"));
        Throwable failure = fails(context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of()));

        Assertions.assertTrue(failure.getMessage().contains("Refused for a reason"));
        Assertions.assertEquals(List.of("submit"), calls);
    }

    /** 恢复任务只查询已保存的ID；查询中断不算任务失败。 */
    @Test
    void shouldResumeWithoutSubmittingAndSurviveInterruptedQueries() {
        AiTaskExecutionContext context = context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of());
        context.task().setProviderTaskId(ID);
        queue(queries, new IOException("Connection reset"), AiErrorSupport.providerException(502, "Bad Gateway", "polling"),
                error(429, "rate_limit_error", "Too many requests"), AiErrorSupport.malformedResponse("polling"), new IOException("Connection reset"), SUCCEEDED);
        succeeds(context);

        Assertions.assertEquals(6, calls.size());
        Assertions.assertFalse(calls.contains("submit"));
    }

    /** 平台等待上限是15分钟，上游截止时间更晚时继续等到截止时间后一分钟，不提前放弃仍会计费的任务。 */
    @Test
    void shouldWaitUntilUpstreamDeadline() {
        queue(queries, RUNNING);
        StepVerifier.withVirtualTime(() -> adapter.execute(context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of())))
                .expectSubscription().expectNoEvent(Duration.ofMinutes(31))
                .thenAwait(Duration.ofMinutes(1))
                .verifyErrorSatisfies(error -> Assertions.assertEquals("timeout", ((AiProviderException) error).getDetails().category()));
        // 预计耗时150秒，按15秒一次查询，不超过上游的频率限制。
        Assertions.assertTrue(calls.size() < 130, "查询次数 " + calls.size());
    }

    /** 失败终态展示上游原因；cancelled 的两种拼写都结束任务。 */
    @ParameterizedTest
    @CsvSource({"failed,refused by the content check", "cancelled,loopling任务生成失败", "canceled,loopling任务生成失败"})
    void shouldEndOnTerminalFailure(String status, String message) {
        queue(queries, "failed".equals(status) ? FAILED : "{'id':'" + ID + "','status':'" + status + "'}");
        Assertions.assertTrue(fails(context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of())).getMessage().contains(message));
        Assertions.assertEquals(List.of(ID), recorded);
    }

    /** 取消时通知上游；上游已开始生成而拒绝取消，不影响平台侧结果，也不写入已发送标记。 */
    @Test
    void shouldCancelUpstreamTask() {
        AiTaskExecutionContext context = context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of());
        context.task().setProviderTaskId(ID);
        cancelled.set(true);
        Assertions.assertInstanceOf(BusinessException.class, fails(context));
        Assertions.assertEquals(List.of("POST /video/generations/" + ID + "/cancel"), calls);
        Assertions.assertEquals(0, sentMarks);
    }

    /** 取消请求一直没有响应时最多等10秒，任务照样按取消结束。 */
    @Test
    void shouldNotWaitForSilentCancellation() {
        AiTaskExecutionContext context = context("happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of());
        context.task().setProviderTaskId(ID);
        cancelled.set(true);
        Mockito.doReturn(Mono.never()).when(client).sendJsonRequest(ArgumentMatchers.any(), ArgumentMatchers.eq("POST"), ArgumentMatchers.endsWith("/cancel"), ArgumentMatchers.any());
        StepVerifier.withVirtualTime(() -> execute(context)).thenAwait(Duration.ofSeconds(10))
                .expectError(BusinessException.class).verify(Duration.ofSeconds(30));
    }

    /** 只接受官方地址，密钥不会发往其他主机；不支持的单视频处理模式在发送前拒绝。 */
    @Test
    void shouldRefuseOtherHostsAndUnsupportedModes() {
        fails(context("https://proxy.example.com/v1", "happywan", VideoGenerationMode.TEXT_TO_VIDEO, Map.of()));
        fails(context("happywan", VideoGenerationMode.VIDEO_UPSCALE, Map.of()));
        Mockito.verifyNoInteractions(client);
    }

    /** 界面的像素尺寸取最接近的比例，自适应和无法识别的值不传。 */
    @ParameterizedTest
    @CsvSource({"16:9,16:9", "1680x720,21:9", "1080x1920,9:16", "auto,''", "adaptive,''", "0x720,''", "2:7,''"})
    void shouldMapSizeToAspectRatio(String size, String expected) {
        Assertions.assertEquals(expected, LooplingProviderAdapter.aspectRatio(size));
    }

    private void succeeds(AiTaskExecutionContext context) {
        StepVerifier.withVirtualTime(() -> execute(context)).thenAwait(WAIT).assertNext(result -> {
            Assertions.assertEquals(ID, result.getString("providerTaskId"));
            Assertions.assertEquals("https://s.com/v.mp4", result.getJSONObject("item").getString("url"));
        }).verifyComplete();
    }

    private Throwable fails(AiTaskExecutionContext context) {
        List<Throwable> failures = new ArrayList<>();
        StepVerifier.withVirtualTime(() -> execute(context)).thenAwait(WAIT).verifyErrorSatisfies(failures::add);
        return failures.getFirst();
    }

    /** 与 AiTaskService 一样，在上下文里放入「已发往供应商」标记器。 */
    private Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return adapter.execute(context).contextWrite(view -> view.put(AiProviderRequestTracking.CONTEXT_KEY, (Supplier<Mono<Boolean>>) () -> {
            sentMarks++;
            return Mono.just(!cancelled.get());
        }));
    }

    /** 与 AiHttpClient 一样，POST 发出前先写标记，任务已取消时不发送。 */
    private Mono<JSONObject> tracked(Supplier<Mono<JSONObject>> response) {
        return AiProviderRequestTracking.markIfPresent().flatMap(accepted -> accepted ? response.get() : Mono.error(new IllegalStateException("任务已取消")));
    }

    private static Mono<JSONObject> next(Deque<Object> responses) {
        Object response = responses.size() > 1 ? responses.poll() : responses.peek();
        return response instanceof Throwable failure ? Mono.error(failure) : Mono.just(JSON.parseObject((String) response));
    }

    private static void queue(Deque<Object> responses, Object... values) {
        responses.clear();
        responses.addAll(List.of(values));
    }

    private static AiProviderException error(int status, String type, String message) {
        return AiErrorSupport.providerException(status, JSONObject.of("error", JSONObject.of("type", type, "code", "some_code", "message", message)).toJSONString(), "submission");
    }

    private static void assertOfficialChannel(AiTaskDtos.AiChannelConfig channel) {
        Assertions.assertEquals("https://loopling.ai/v1", channel.baseUrl());
        Assertions.assertEquals("test-key", channel.apiKey());
    }

    private static AiTaskDtos.AiTaskMediaReference image(String role) {
        return new AiTaskDtos.AiTaskMediaReference("ref", "参考图", "image/png", "image:ref", null, role);
    }

    private static AiTaskDtos.AiTaskMediaReference audio() {
        return new AiTaskDtos.AiTaskMediaReference("ref", "参考音频", "audio/mpeg", "audio:ref", null);
    }

    private AiTaskExecutionContext context(String model, String mode, Map<String, Object> parameters, AiTaskDtos.AiTaskMediaReference... references) {
        return context(" https://loopling.ai/v1/ ", model, mode, parameters, references);
    }

    private AiTaskExecutionContext context(String baseUrl, String model, String mode, Map<String, Object> parameters, AiTaskDtos.AiTaskMediaReference... references) {
        Map<Boolean, List<AiTaskDtos.AiTaskMediaReference>> byAudio = Arrays.stream(references)
                .collect(Collectors.partitioningBy(reference -> reference.mimeType().startsWith("audio/")));
        AiGenerationTask task = new AiGenerationTask();
        task.setId("task-1");
        task.setUserId(7L);
        task.setTaskType("video");
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("1", "loopling", baseUrl, " test-key ", "loopling", List.of(model)),
                model, false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest("video", "纸船", model, parameters, byAudio.get(false), List.of(), "canvas",
                        null, null, mode, byAudio.get(true)),
                () -> Mono.just(cancelled.get()), value -> Mono.fromRunnable(() -> progress.add(value)), delta -> Mono.empty(),
                false, null, false, null, id -> Mono.fromRunnable(() -> recorded.add(id)));
    }
}
