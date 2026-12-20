package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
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
 * ImagineArt渠道适配器测试，HTTP与媒体存储全部用mock，不发真实请求。
 */
class ImagineArtProviderAdapterTest {

    /**
     * ImagineArt只声明图片和视频能力。
     */
    @Test
    void shouldSupportImageAndVideoTasksOnly() {
        ImagineArtProviderAdapter adapter = new ImagineArtProviderAdapter(null, null, new NovanovaProperties());

        Assertions.assertEquals("imagineart", adapter.apiFormat());
        Assertions.assertTrue(adapter.supports(AiTaskTypes.IMAGE));
        Assertions.assertTrue(adapter.supports(AiTaskTypes.VIDEO));
        Assertions.assertFalse(adapter.supports(AiTaskTypes.TEXT));
        Assertions.assertFalse(adapter.supports(AiTaskTypes.AUDIO));
    }

    /**
     * 文生图走imagineart-2.0，带参考图自动切到edit变体并传image_urls。
     */
    @Test
    void shouldBuildImagePayloadAndSwitchToEditModelWithReferences() {
        JSONObject plain = toJsonObject(ImagineArtProviderAdapter.buildImagePayload(
                "imagineart-2.0", "分镜静帧", Map.of("size", "1280x720"), List.of()));
        Assertions.assertEquals("imagineart-2.0", plain.getString("model"));
        Assertions.assertEquals("16:9", plain.getJSONObject("input").getString("aspect_ratio"));
        Assertions.assertFalse(plain.getJSONObject("input").containsKey("image_urls"));

        JSONObject edit = toJsonObject(ImagineArtProviderAdapter.buildImagePayload(
                "imagineart-2.0", "换个角度", Map.of("size", "9:16"), List.of("https://example.com/a.png")));
        Assertions.assertEquals("imagineart-2.0-edit", edit.getString("model"));
        Assertions.assertEquals(List.of("https://example.com/a.png"),
                edit.getJSONObject("input").getJSONArray("image_urls").toJavaList(String.class));

        Assertions.assertThrows(BusinessException.class, () -> ImagineArtProviderAdapter.buildImagePayload(
                "imagineart-2.0", "多张", Map.of("count", 3), List.of()));

        // imagineart-2.0 does not declare an adaptive aspect ratio; omit it.
        JSONObject adaptive = toJsonObject(ImagineArtProviderAdapter.buildImagePayload(
                "imagineart-2.0", "自适应", Map.of("size", "adaptive"), List.of()));
        Assertions.assertFalse(adaptive.getJSONObject("input").containsKey("aspect_ratio"));
    }

    /**
     * 文生视频参数映射：时长夹到4到15秒，分辨率写大写P，比例就近靠档。
     */
    @Test
    void shouldBuildTextToVideoPayload() {
        JSONObject payload = toJsonObject(ImagineArtProviderAdapter.buildVideoPayload(
                "seedance-2.0", "城市夜景", Map.of("seconds", "30", "resolution", "720p", "size", "4:3"),
                "text-to-video", List.of(), List.of(), List.of()));
        JSONObject input = payload.getJSONObject("input");

        Assertions.assertEquals("seedance-2.0", payload.getString("model"));
        Assertions.assertEquals(15, input.getIntValue("duration"));
        Assertions.assertEquals("720P", input.getString("resolution"));
        Assertions.assertEquals("4:3", input.getString("aspect_ratio"));
        // generate_audio is only declared on the -references variant.
        Assertions.assertFalse(input.containsKey("generate_audio"));
    }

    /**
     * 首尾帧切到frames变体，全能参考切到references变体，显式模型不改。
     */
    @Test
    void shouldSwitchSeedanceVariantByMaterial() {
        List<AiTaskDtos.AiTaskMediaReference> frames = List.of(
                new AiTaskDtos.AiTaskMediaReference("1", "首帧", "image/png", "k1", "https://example.com/first.png", "first_frame", null, null),
                new AiTaskDtos.AiTaskMediaReference("2", "尾帧", "image/png", "k2", "https://example.com/last.png", "last_frame", null, null));
        JSONObject framePayload = toJsonObject(ImagineArtProviderAdapter.buildVideoPayload(
                "seedance-2.0", "转身", Map.of("seconds", 5), "first-last-frame-to-video", frames,
                List.of("https://example.com/first.png", "https://example.com/last.png"), List.of()));
        Assertions.assertEquals("seedance-2.0-frames", framePayload.getString("model"));
        Assertions.assertEquals("https://example.com/first.png", framePayload.getJSONObject("input").getString("image_url"));
        Assertions.assertEquals("https://example.com/last.png", framePayload.getJSONObject("input").getString("end_image_url"));

        JSONObject referencePayload = toJsonObject(ImagineArtProviderAdapter.buildVideoPayload(
                "seedance-2.0", "参考动作", Map.of("generateAudio", false), "reference-to-video",
                List.of(new AiTaskDtos.AiTaskMediaReference("1", "参考图", "image/png", "k1", "https://example.com/ref.png")),
                List.of("https://example.com/ref.png"), List.of()));
        Assertions.assertEquals("seedance-2.0-references", referencePayload.getString("model"));
        Assertions.assertEquals(List.of("https://example.com/ref.png"),
                referencePayload.getJSONObject("input").getJSONArray("reference_image_urls").toJavaList(String.class));
        Assertions.assertTrue(referencePayload.getJSONObject("input").containsKey("generate_audio"));
        Assertions.assertFalse(referencePayload.getJSONObject("input").getBooleanValue("generate_audio"));
        Assertions.assertFalse(framePayload.getJSONObject("input").containsKey("generate_audio"));
        // Video references are not declared on seedance-2.0-references.
        Assertions.assertThrows(BusinessException.class, () -> ImagineArtProviderAdapter.buildVideoPayload(
                "seedance-2.0", "参考动作", Map.of(), "reference-to-video",
                List.of(new AiTaskDtos.AiTaskMediaReference("1", "参考图", "image/png", "k1", "https://example.com/ref.png")),
                List.of("https://example.com/ref.png"), List.of("https://example.com/ref.mp4")));

        JSONObject explicit = toJsonObject(ImagineArtProviderAdapter.buildVideoPayload(
                "kling-2.6-pro", "显式模型", Map.of(), "image-to-video",
                List.of(new AiTaskDtos.AiTaskMediaReference("1", "首帧", "image/png", "k1", "https://example.com/first.png")),
                List.of("https://example.com/first.png"), List.of()));
        Assertions.assertEquals("kling-2.6-pro", explicit.getString("model"));

        // Seedance duration clamping / resolution casing must not leak to other models.
        JSONObject kling = toJsonObject(ImagineArtProviderAdapter.buildVideoPayload(
                "kling-2.6-pro", "长镜头", Map.of("seconds", 30, "resolution", "1080p"), "text-to-video",
                List.of(), List.of(), List.of()));
        Assertions.assertEquals(30, kling.getJSONObject("input").getIntValue("duration"));
        Assertions.assertEquals("1080p", kling.getJSONObject("input").getString("resolution"));
    }

    /**
     * 首尾帧和参考素材混用要显性报错，不能静默丢素材。
     */
    @Test
    void shouldRejectMixedFramesAndReferences() {
        List<AiTaskDtos.AiTaskMediaReference> mixed = List.of(
                new AiTaskDtos.AiTaskMediaReference("1", "首帧", "image/png", "k1", "https://example.com/first.png", "first_frame", null, null),
                new AiTaskDtos.AiTaskMediaReference("2", "参考图", "image/png", "k2", "https://example.com/ref.png"));
        Assertions.assertThrows(BusinessException.class, () -> ImagineArtProviderAdapter.buildVideoPayload(
                "seedance-2.0", "混用", Map.of(), "reference-to-video", mixed,
                List.of("https://example.com/first.png", "https://example.com/ref.png"), List.of()));
    }

    /**
     * 完成响应的data.images / data.videos地址解析，兼容对象和字符串写法。
     */
    @Test
    void shouldParseResultUrlsFromDataPayload() {
        JSONObject response = JSON.parseObject("{\"data\":{\"status\":\"completed\","
                + "\"videos\":[{\"url\":\"https://example.com/out.mp4\"}],\"images\":[\"https://example.com/out.png\"]}}");
        JSONObject data = ImagineArtProviderAdapter.dataPayload(response);

        Assertions.assertEquals(List.of("https://example.com/out.mp4"), ImagineArtProviderAdapter.resultUrls(data, "videos"));
        Assertions.assertEquals(List.of("https://example.com/out.png"), ImagineArtProviderAdapter.resultUrls(data, "images"));
        Assertions.assertEquals(List.of(), ImagineArtProviderAdapter.resultUrls(data, "audios"));
    }

    /**
     * 执行入口走mock的创建加轮询：记录供应商ID，完成后转存视频。
     */
    @Test
    void shouldCreatePollAndStoreVideoWithMockedHttp() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("imagineart-task");
        task.setTaskType("video");
        task.setUserId(7L);
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "video", "纸船", "seedance-2.0", Map.of("seconds", 5, "resolution", "720p", "size", "16:9"),
                List.of(), List.of(), "canvas", null, null, "text-to-video", List.of());
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "ImagineArt", "https://api.imagine.art/v1", "key", "imagineart", List.of("seedance-2.0"));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/video/generate"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    Assertions.assertEquals("seedance-2.0", payload.get("model"));
                    return Mono.just(JSON.parseObject("{\"data\":{\"id\":\"gen-1\",\"status\":\"pending\"}}"));
                });
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("GET"),
                        ArgumentMatchers.eq("/generations/gen-1/status"), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"data\":{\"status\":\"completed\",\"videos\":[{\"url\":\"https://example.com/out.mp4\"}]}}")));
        Mockito.when(media.storeGeneratedMediaUrl(7L, "video", "https://example.com/out.mp4", "video/mp4", null, null, null))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse(
                        "video:out", "https://storage.example.com/out.mp4", 10L, "video/mp4", null, null, null, null)));
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, request.model(), false, "high",
                new JSONObject(), request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(),
                false, null, false, null, id -> Mono.empty());

        StepVerifier.create(new ImagineArtProviderAdapter(client, media, properties).execute(context))
                .assertNext(result -> {
                    Assertions.assertEquals("gen-1", result.getString("providerTaskId"));
                    Assertions.assertEquals("https://storage.example.com/out.mp4",
                            result.getJSONObject("item").getString("url"));
                })
                .verifyComplete();
        Assertions.assertEquals("gen-1", task.getProviderTaskId());
    }

    /**
     * 供应商返回failed时把失败原因抛给任务层，不当成空结果。
     */
    @Test
    void shouldSurfaceFailedStatus() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("imagineart-failed");
        task.setTaskType("image");
        task.setUserId(7L);
        task.setProviderTaskId("gen-2");
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "image", "静帧", "imagineart-2.0", Map.of(), List.of(), List.of(), "canvas", null, null, null, List.of());
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "ImagineArt", "https://api.imagine.art/v1", "key", "imagineart", List.of("imagineart-2.0"));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("GET"),
                        ArgumentMatchers.eq("/generations/gen-2/status"), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"data\":{\"status\":\"failed\",\"message\":\"content rejected\"}}")));
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, request.model(), false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());

        StepVerifier.create(new ImagineArtProviderAdapter(client, media, properties).execute(context))
                .expectErrorMatches(error -> error.getMessage() != null && error.getMessage().contains("content rejected"))
                .verify();
    }

    /**
     * 将请求映射转换为便于断言的Fastjson2对象。
     *
     * @param value Map<String, Object> 请求映射
     * @return JSONObject JSON对象
     */
    private JSONObject toJsonObject(Map<String, Object> value) {
        return JSON.parseObject(JSON.toJSONString(value));
    }
}
