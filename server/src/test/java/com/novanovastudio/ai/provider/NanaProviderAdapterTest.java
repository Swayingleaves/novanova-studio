package com.novanovastudio.ai.provider;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.SeedanceFrameSupport;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Mono;

/**
 * NANA-API 渠道适配器测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-20 18:30
 */
class NanaProviderAdapterTest {

    /**
     * NANA-API 应同时支持文本、图片和视频任务。
     *
     * @return void 无返回值
     */
    @Test
    void shouldSupportTextImageAndVideoTasks() {
        NanaProviderAdapter adapter = new NanaProviderAdapter(null, null, new NovanovaProperties(), null);

        Assertions.assertEquals("nana", adapter.apiFormat());
        Assertions.assertTrue(adapter.supports(AiTaskTypes.TEXT));
        Assertions.assertTrue(adapter.supports(AiTaskTypes.IMAGE));
        Assertions.assertTrue(adapter.supports(AiTaskTypes.VIDEO));
    }

    /**
     * Seedance 请求应使用文档定义的内容数组、比例和分辨率。
     *
     * @return void 无返回值
     */
    @Test
    void shouldBuildSeedancePayloadWithReferencesAndRoles() {
        JSONObject payload = toJsonObject(NanaProviderAdapter.buildSeedancePayload(
                "doubao-seedance-2-0-mini-260615", "让图片1中的人物动起来",
                Map.of("size", "1280x720", "resolution", "1080p", "seconds", "8", "watermark", false),
                List.of("https://example.com/first.png"), List.of("https://example.com/reference.mp4"), List.of("https://example.com/audio.mp3"),
                "reference-to-video", List.of(), null));

        Assertions.assertEquals("doubao-seedance-2-0-mini-260615", payload.getString("model"));
        Assertions.assertEquals("16:9", payload.getString("ratio"));
        Assertions.assertEquals("1080p", payload.getString("resolution"));
        Assertions.assertEquals(8, payload.getIntValue("duration"));
        Assertions.assertFalse(payload.getBooleanValue("watermark"));
        JSONArray content = payload.getJSONArray("content");
        Assertions.assertEquals("让图片1中的人物动起来", content.getJSONObject(0).getString("text"));
        Assertions.assertEquals("reference_image", content.getJSONObject(1).getString("role"));
        Assertions.assertEquals("reference_video", content.getJSONObject(2).getString("role"));
        Assertions.assertEquals("reference_audio", content.getJSONObject(3).getString("role"));
    }

    /**
     * 官转仅首尾帧模式强制覆盖固定比例和自定义请求中的比例，图生视频与普通参考视频可自由选择比例。
     */
    @Test
    void shouldForceAdaptiveForSeedanceFramesOnly() {
        Map<String, Object> settings = Map.of("size", "16:9", "resolution", "720p", "seconds", "6");
        String model = "doubao-seedance-2-0-fast";
        JSONObject custom = JSONObject.of("ratio", "4:3", "watermark", true);
        JSONObject singleWithoutCustom = toJsonObject(NanaProviderAdapter.buildSeedancePayload(model, "生成产品视频", settings,
                List.of("first.png"), List.of(), List.of(), "image-to-video", List.of(), null));
        Assertions.assertEquals("16:9", singleWithoutCustom.getString("ratio"));
        Assertions.assertEquals("first_frame", singleWithoutCustom.getJSONArray("content").getJSONObject(1).getString("role"));
        JSONObject single = toJsonObject(NanaProviderAdapter.buildSeedancePayload(model, "生成产品视频", settings,
                List.of("first.png"), List.of(), List.of(), "image-to-video", List.of(), custom));
        Assertions.assertEquals("4:3", single.getString("ratio"));
        Assertions.assertEquals("first_frame", single.getJSONArray("content").getJSONObject(1).getString("role"));
        Assertions.assertTrue(single.getBooleanValue("watermark"));
        Assertions.assertEquals(6, single.getIntValue("duration"));
        for (String mode : List.of("first-last-frame-to-video", "reference-to-video")) {
            List<String> roles = mode.equals("reference-to-video") ? List.of("first_frame", "last_frame") : List.of();
            JSONObject pair = toJsonObject(NanaProviderAdapter.buildSeedancePayload(model, "转场", settings,
                    List.of("first.png", "last.png"), List.of(), List.of(), mode, roles, custom));
            Assertions.assertEquals("adaptive", pair.getString("ratio"));
            Assertions.assertEquals("last_frame", pair.getJSONArray("content").getJSONObject(2).getString("role"));
        }
        Assertions.assertEquals("4:3", NanaProviderAdapter.buildSeedancePayload(model, "参考视频", settings,
                List.of(), List.of("video.mp4"), List.of(), "reference-to-video", List.of(), custom).get("ratio"));
    }

    /**
     * 任务快照仅在官转首尾帧受限协议下改写画幅，图生视频及其他协议保留用户所选画幅。
     */
    @Test
    void shouldRecordEffectiveFrameRatioWithoutChangingOtherProtocols() {
        String model = "doubao-seedance-2-0-fast";
        var first = new AiTaskDtos.AiTaskMediaReference("1", "首帧", "image/png", "first.png", "");
        var last = new AiTaskDtos.AiTaskMediaReference("2", "尾帧", "image/png", "last.png", "");
        var imageRequest = new AiTaskDtos.CreateAiTaskRequest("video", "产品展示", model,
                Map.of("size", "16:9", "seconds", "6"), List.of(first), List.of(), "videoPage", null, null, "image-to-video");
        Assertions.assertSame(imageRequest, SeedanceFrameSupport.normalizeRequest(imageRequest, "nana", model, "seedance"));

        var firstLastRequest = new AiTaskDtos.CreateAiTaskRequest("video", "首尾帧转场", model,
                Map.of("size", "16:9", "seconds", "6"), List.of(first, last), List.of(), "videoPage", null, null, "first-last-frame-to-video");
        var normalized = SeedanceFrameSupport.normalizeRequest(firstLastRequest, "nana", model, "seedance");
        Assertions.assertEquals(Map.of("size", "adaptive", "seconds", "6"), normalized.parameters());
        Assertions.assertSame(firstLastRequest.references(), normalized.references());
        Assertions.assertSame(firstLastRequest, SeedanceFrameSupport.normalizeRequest(firstLastRequest, "nana", model, "dashscope"));
        Assertions.assertSame(firstLastRequest, SeedanceFrameSupport.normalizeRequest(firstLastRequest, "seedance", model, "openai"));
        Assertions.assertEquals("16:9", firstLastRequest.parameters().get("size"));
    }

    /**
     * Wan 请求应使用 input.media 与 parameters 结构。
     *
     * @return void 无返回值
     */
    @Test
    void shouldBuildWanPayloadWithMediaAndParameters() {
        JSONObject payload = toJsonObject(NanaProviderAdapter.buildWanPayload(
                "wan3.0-video", "首帧为图片1，尾帧为图片2",
                Map.of("size", "9:16", "resolution", "720p", "seconds", "-1", "watermark", true),
                List.of("https://example.com/first.png", "https://example.com/last.png"), List.of("https://example.com/reference.mp4"), List.of(),
                "first-last-frame-to-video", List.of()));

        JSONObject input = payload.getJSONObject("input");
        Assertions.assertEquals("wan3.0-video", payload.getString("model"));
        Assertions.assertEquals("首帧为图片1，尾帧为图片2", input.getString("prompt"));
        JSONArray media = input.getJSONArray("media");
        Assertions.assertEquals("first_frame", media.getJSONObject(0).getString("type"));
        Assertions.assertEquals("last_frame", media.getJSONObject(1).getString("type"));
        Assertions.assertEquals("reference_video", media.getJSONObject(2).getString("type"));
        JSONObject parameters = payload.getJSONObject("parameters");
        Assertions.assertEquals("9:16", parameters.getString("ratio"));
        Assertions.assertEquals("720P", parameters.getString("resolution"));
        Assertions.assertEquals(-1, parameters.getIntValue("duration"));
        Assertions.assertTrue(parameters.getBooleanValue("watermark"));
    }

    /**
     * 漫剧业务角色 subject 应归一为 reference_image，且 Seedance 首帧与参考素材混用时统一降级为 reference_image。
     */
    @Test
    void shouldNormalizeSubjectAndAvoidMixingFrameWithReferenceRolesForSeedance() {
        Map<String, Object> settings = Map.of("size", "9:16", "resolution", "480p", "seconds", "7");
        String model = "doubao-seedance-2-5";

        JSONObject fiveSubjects = toJsonObject(NanaProviderAdapter.buildSeedancePayload(
                model, "漫剧镜头", settings,
                List.of("1.png", "2.png", "3.png", "4.png", "5.png"), List.of(), List.of(),
                "image-to-video", List.of("subject", "subject", "subject", "subject", "subject"), null));
        for (int index = 1; index <= 5; index++) {
            Assertions.assertEquals("reference_image", fiveSubjects.getJSONArray("content").getJSONObject(index).getString("role"));
        }

        JSONObject mixedStoryboardAndAssets = toJsonObject(NanaProviderAdapter.buildSeedancePayload(
                model, "分镜加资产", settings,
                List.of("storyboard.png", "char.png", "scene.png"), List.of(), List.of(),
                "image-to-video", List.of("first_frame", "subject", "subject"), null));
        for (int index = 1; index <= 3; index++) {
            Assertions.assertEquals("reference_image", mixedStoryboardAndAssets.getJSONArray("content").getJSONObject(index).getString("role"));
        }

        JSONObject multiImageEmptyRoles = toJsonObject(NanaProviderAdapter.buildSeedancePayload(
                model, "多图无角色", settings,
                List.of("a.png", "b.png"), List.of(), List.of(),
                "image-to-video", List.of(), null));
        for (int index = 1; index <= 2; index++) {
            Assertions.assertEquals("reference_image", multiImageEmptyRoles.getJSONArray("content").getJSONObject(index).getString("role"));
        }

        JSONObject frameWithVideo = toJsonObject(NanaProviderAdapter.buildSeedancePayload(
                model, "首帧加视频", settings,
                List.of("first.png"), List.of("ref.mp4"), List.of(),
                "reference-to-video", List.of("first_frame"), null));
        Assertions.assertEquals("reference_image", frameWithVideo.getJSONArray("content").getJSONObject(1).getString("role"));
        Assertions.assertEquals("reference_video", frameWithVideo.getJSONArray("content").getJSONObject(2).getString("role"));

        JSONObject wanSubjects = toJsonObject(NanaProviderAdapter.buildWanPayload(
                "wan3.0-video", "漫剧参考", settings,
                List.of("a.png", "b.png"), List.of(), List.of(),
                "image-to-video", List.of("subject", "subject")));
        JSONArray wanMedia = wanSubjects.getJSONObject("input").getJSONArray("media");
        Assertions.assertEquals("reference_image", wanMedia.getJSONObject(0).getString("type"));
        Assertions.assertEquals("reference_image", wanMedia.getJSONObject(1).getString("type"));
    }

    /**
     * Seedance 完成响应应从 content.video_url 读取视频地址。
     *
     * @return void 无返回值
     */
    @Test
    void shouldReadSeedanceCompletedVideoUrl() {
        JSONObject response = JSON.parseObject("""
                {"status":"succeeded","duration":4,"content":{"video_url":"https://example.com/video.mp4"}}
                """);

        NanaProviderAdapter.VideoTaskState state = NanaProviderAdapter.readSeedanceState(response);

        Assertions.assertEquals("succeeded", state.status());
        Assertions.assertEquals("https://example.com/video.mp4", state.videoUrl());
        Assertions.assertEquals(4, state.durationSeconds().intValue());
    }

    /**
     * Wan 完成响应应从 output.results 读取视频地址，并兼容直接返回 output.video_url 的结构。
     *
     * @return void 无返回值
     */
    @Test
    void shouldReadWanCompletedVideoUrl() {
        JSONObject resultsResponse = JSON.parseObject("""
                {"output":{"task_id":"task-1","task_status":"SUCCEEDED","results":[{"url":"https://example.com/wan.mp4"}]},"progress":100}
                """);

        NanaProviderAdapter.VideoTaskState resultsState = NanaProviderAdapter.readWanState(resultsResponse);

        Assertions.assertEquals("succeeded", resultsState.status());
        Assertions.assertEquals("https://example.com/wan.mp4", resultsState.videoUrl());
        Assertions.assertEquals(100, resultsState.progress());

        JSONObject directUrlResponse = JSON.parseObject("""
                {"output":{"task_id":"task-2","task_status":"SUCCEEDED","video_url":"https://example.com/wan-direct.mp4","kz_video_url":"https://example.com/wan-direct.mp4"}}
                """);

        NanaProviderAdapter.VideoTaskState directUrlState = NanaProviderAdapter.readWanState(directUrlResponse);

        Assertions.assertEquals("succeeded", directUrlState.status());
        Assertions.assertEquals("https://example.com/wan-direct.mp4", directUrlState.videoUrl());
    }

    /**
     * 比例转换应把像素尺寸映射到最近的支持比例。
     *
     * @return void 无返回值
     */
    @Test
    void shouldNormalizeAspectRatioFromPixelSize() {
        Assertions.assertEquals("16:9", NanaProviderAdapter.normalizeAspectRatio("1280x720"));
        Assertions.assertEquals("9:16", NanaProviderAdapter.normalizeAspectRatio("720x1280"));
        Assertions.assertEquals("adaptive", NanaProviderAdapter.normalizeAspectRatio("auto"));
    }

    /**
     * 视频协议路由应仅按模型配置的协议标识分发，未配置或未知值统一默认 OpenAI。
     *
     * @return void 无返回值
     */
    @Test
    void shouldResolveVideoProtocolFromConfiguration() {
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.OPENAI,
                NanaProviderAdapter.resolveVideoProtocol(null));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.OPENAI,
                NanaProviderAdapter.resolveVideoProtocol("  "));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.OPENAI,
                NanaProviderAdapter.resolveVideoProtocol("openai"));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.SEEDANCE,
                NanaProviderAdapter.resolveVideoProtocol("seedance"));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.SEEDANCE,
                NanaProviderAdapter.resolveVideoProtocol(" SEEDANCE "));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.DASHSCOPE,
                NanaProviderAdapter.resolveVideoProtocol("dashscope"));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.KLING,
                NanaProviderAdapter.resolveVideoProtocol("kling"));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.KLING,
                NanaProviderAdapter.resolveVideoProtocol(" KLING "));
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.OPENAI,
                NanaProviderAdapter.resolveVideoProtocol("unknown"));
    }

    /**
     * NANA-API 的 DashScope 视频协议应使用原生 /api/v1 创建与查询路径。
     *
     * @return void 无返回值
     */
    @Test
    void shouldExecuteDashScopeVideoTaskWithNativeApiV1Paths() {
        AiHttpClient aiHttpClient = mock(AiHttpClient.class);
        AiMediaSupport mediaSupport = mock(AiMediaSupport.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
        NanaProviderAdapter adapter = new NanaProviderAdapter(aiHttpClient, mediaSupport, properties, null);

        String videoUrl = "https://example.com/nana-wan.mp4";
        when(aiHttpClient.sendJsonRequest(any(), eq("POST"),
                eq("/api/v1/services/aigc/video-generation/video-synthesis"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"output\":{\"task_id\":\"wan-task-1\"}}")));
        when(aiHttpClient.sendJsonRequest(any(), eq("GET"),
                eq("/api/v1/tasks/wan-task-1"), isNull()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"output\":{\"task_id\":\"wan-task-1\",\"task_status\":\"SUCCEEDED\",\"results\":[{\"url\":\"" + videoUrl + "\"}]},\"progress\":100}")));
        when(mediaSupport.isHttpUrl(videoUrl)).thenReturn(true);
        when(mediaSupport.storeGeneratedMediaUrl(eq(1L), eq(AiTaskTypes.VIDEO), eq(videoUrl),
                eq("video/mp4"), isNull(), isNull(), isNull()))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse(
                        "media:test", videoUrl, 12L, "video/mp4", null, null, null, null, videoUrl)));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("nana-task-1");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "nana-channel", "NANA官方", "https://api.novanovastudio.cn/v1", "sk-nana-test", "nana", List.of("wan3.0-video"));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "生成风景视频", "wan3.0-video",
                Map.of("size", "16:9", "resolution", "720p", "seconds", "5"),
                List.of(), List.of(), "videoPage", null, null, "text-to-video");
        AiTaskExecutionContext context = new AiTaskExecutionContext(
                task, channel, "wan3.0-video", false, null, new JSONObject(), request,
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(),
                false, Map.of(), false, null, providerTaskId -> Mono.empty(), "dashscope");

        JSONObject result = adapter.execute(context).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("wan-task-1", result.getString("providerTaskId"));
        Assertions.assertEquals(videoUrl, result.getJSONObject("item").getString("url"));

        ArgumentCaptor<AiTaskDtos.AiChannelConfig> createChannelCaptor = ArgumentCaptor.forClass(AiTaskDtos.AiChannelConfig.class);
        verify(aiHttpClient).sendJsonRequest(createChannelCaptor.capture(), eq("POST"),
                eq("/api/v1/services/aigc/video-generation/video-synthesis"), any());
        Assertions.assertEquals("https://api.novanovastudio.cn", createChannelCaptor.getValue().baseUrl());

        ArgumentCaptor<AiTaskDtos.AiChannelConfig> queryChannelCaptor = ArgumentCaptor.forClass(AiTaskDtos.AiChannelConfig.class);
        verify(aiHttpClient).sendJsonRequest(queryChannelCaptor.capture(), eq("GET"),
                eq("/api/v1/tasks/wan-task-1"), isNull());
        Assertions.assertEquals("https://api.novanovastudio.cn", queryChannelCaptor.getValue().baseUrl());
    }

    /**
     * 可灵 Kling v2 请求应按模式路由到 text-to-video / image-to-video / omni-video，并正确处理比例、时长与水印。
     *
     * @return void 无返回值
     */
    @Test
    void shouldBuildKlingPayloadsForTextImageFirstLastAndOmniModes() {
        var t2v = NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "海边日落",
                Map.of("size", "1:1", "resolution", "1080p", "seconds", "8", "watermark", false),
                List.of(), List.of(), "text-to-video", List.of());
        Assertions.assertEquals("text-to-video", t2v.endpoint());
        JSONObject t2vJson = toJsonObject(t2v.payload());
        Assertions.assertEquals("海边日落", t2vJson.getString("prompt"));
        Assertions.assertEquals("1:1", t2vJson.getJSONObject("settings").getString("aspect_ratio"));
        Assertions.assertEquals("1080p", t2vJson.getJSONObject("settings").getString("resolution"));
        Assertions.assertEquals(8, t2vJson.getJSONObject("settings").getIntValue("duration"));
        Assertions.assertFalse(t2vJson.getJSONObject("options").getJSONObject("watermark_info").getBooleanValue("enabled"));

        Assertions.assertEquals("21:9", toJsonObject(NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "宽屏", Map.of("size", "21:9"), List.of(), List.of(), "text-to-video", List.of()).payload())
                .getJSONObject("settings").getString("aspect_ratio"));
        Assertions.assertEquals("16:9", toJsonObject(NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "自动", Map.of("size", "auto"), List.of(), List.of(), "text-to-video", List.of()).payload())
                .getJSONObject("settings").getString("aspect_ratio"));
        Assertions.assertEquals("16:9", toJsonObject(NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "4比3", Map.of("size", "4:3"), List.of(), List.of(), "text-to-video", List.of()).payload())
                .getJSONObject("settings").getString("aspect_ratio"));
        Assertions.assertEquals("9:16", toJsonObject(NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "3比4", Map.of("size", "3:4"), List.of(), List.of(), "text-to-video", List.of()).payload())
                .getJSONObject("settings").getString("aspect_ratio"));

        var i2v = NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "镜头推进",
                Map.of("size", "16:9", "resolution", "1080p", "seconds", "5"),
                List.of("https://example.com/first.png"), List.of(), "image-to-video", List.of());
        Assertions.assertEquals("image-to-video", i2v.endpoint());
        JSONObject i2vJson = toJsonObject(i2v.payload());
        Assertions.assertFalse(i2vJson.getJSONObject("settings").containsKey("aspect_ratio"));
        Assertions.assertEquals("first_frame", i2vJson.getJSONArray("contents").getJSONObject(1).getString("type"));

        var firstLast = NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "首尾帧转场",
                Map.of("size", "16:9", "resolution", "720p", "seconds", "6"),
                List.of("https://example.com/first.png", "https://example.com/last.png"), List.of(),
                "first-last-frame-to-video", List.of());
        Assertions.assertEquals("image-to-video", firstLast.endpoint());
        JSONObject firstLastJson = toJsonObject(firstLast.payload());
        Assertions.assertFalse(firstLastJson.getJSONObject("settings").containsKey("aspect_ratio"));
        Assertions.assertEquals("first_frame", firstLastJson.getJSONArray("contents").getJSONObject(1).getString("type"));
        Assertions.assertEquals("last_frame", firstLastJson.getJSONArray("contents").getJSONObject(2).getString("type"));

        var omni = NanaProviderAdapter.buildKlingPayload(
                "kling-4.0", "参考人物与动作",
                Map.of("size", "auto", "resolution", "1080p", "seconds", "7"),
                List.of("https://example.com/ref.png"), List.of("https://example.com/motion.mp4"),
                "reference-to-video", List.of());
        Assertions.assertEquals("omni-video", omni.endpoint());
        JSONObject omniJson = toJsonObject(omni.payload());
        Assertions.assertEquals("adaptive", omniJson.getJSONObject("settings").getString("aspect_ratio"));
        Assertions.assertEquals("refer_image", omniJson.getJSONArray("contents").getJSONObject(1).getString("type"));
        Assertions.assertEquals("image_1", omniJson.getJSONArray("contents").getJSONObject(1).getString("id"));
        Assertions.assertEquals("feature_video", omniJson.getJSONArray("contents").getJSONObject(2).getString("type"));
        Assertions.assertEquals("video_1", omniJson.getJSONArray("contents").getJSONObject(2).getString("id"));

        var flash = NanaProviderAdapter.buildKlingPayload(
                "kling-4.0-flash", "快速生成",
                Map.of("resolution", "1080p", "seconds", "30"),
                List.of(), List.of(), "text-to-video", List.of());
        Assertions.assertEquals("text-to-video", flash.endpoint());
        JSONObject flashJson = toJsonObject(flash.payload());
        Assertions.assertEquals("720p", flashJson.getJSONObject("settings").getString("resolution"));
        Assertions.assertEquals(20, flashJson.getJSONObject("settings").getIntValue("duration"));
    }

    /**
     * 可灵 Kling v2 状态解析应支持成功、失败与非零业务码。
     *
     * @return void 无返回值
     */
    @Test
    void shouldReadKlingCompletedAndFailedStates() {
        JSONObject succeeded = JSON.parseObject("""
                {"code":0,"message":"SUCCEED","data":[{"id":"kz-cgt-1","status":"succeeded","outputs":[{"type":"video","url":"https://example.com/kling.mp4","duration":"5.0"}],"usage":{"output_duration":"5.0"}}]}
                """);
        NanaProviderAdapter.VideoTaskState successState = NanaProviderAdapter.readKlingState(succeeded);
        Assertions.assertEquals("succeeded", successState.status());
        Assertions.assertEquals("https://example.com/kling.mp4", successState.videoUrl());
        Assertions.assertEquals(5, successState.durationSeconds().intValue());

        JSONObject failed = JSON.parseObject("""
                {"code":0,"message":"SUCCEED","data":[{"id":"kz-cgt-2","status":"failed","message":"内容审核未通过"}]}
                """);
        NanaProviderAdapter.VideoTaskState failedState = NanaProviderAdapter.readKlingState(failed);
        Assertions.assertEquals("failed", failedState.status());
        Assertions.assertEquals("内容审核未通过", failedState.failureMessage());

        JSONObject errorCode = JSON.parseObject("""
                {"code":1201,"message":"invalid parameter"}
                """);
        NanaProviderAdapter.VideoTaskState errorState = NanaProviderAdapter.readKlingState(errorCode);
        Assertions.assertEquals("failed", errorState.status());
        Assertions.assertEquals("invalid parameter", errorState.failureMessage());
    }

    /**
     * NANA-API 的可灵 Kling v2 视频协议应使用原生 /v2/kling 创建与查询路径。
     *
     * @return void 无返回值
     */
    @Test
    void shouldExecuteKlingVideoTaskWithNativeV2KlingPaths() {
        AiHttpClient aiHttpClient = mock(AiHttpClient.class);
        AiMediaSupport mediaSupport = mock(AiMediaSupport.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
        NanaProviderAdapter adapter = new NanaProviderAdapter(aiHttpClient, mediaSupport, properties, null);

        String videoUrl = "https://example.com/nana-kling.mp4";
        when(aiHttpClient.sendJsonRequest(any(), eq("POST"),
                eq("/v2/kling/text-to-video/kling-4.0"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"code\":0,\"message\":\"SUCCEED\",\"data\":{\"id\":\"kling-task-1\",\"status\":\"submitted\"}}")));
        when(aiHttpClient.sendJsonRequest(any(), eq("GET"),
                eq("/v2/kling/tasks?task_ids=kling-task-1"), isNull()))
                .thenReturn(Mono.just(JSON.parseObject(
                        "{\"code\":0,\"message\":\"SUCCEED\",\"data\":[{\"id\":\"kling-task-1\",\"status\":\"succeeded\",\"outputs\":[{\"type\":\"video\",\"url\":\"" + videoUrl + "\",\"duration\":\"5.0\"}],\"usage\":{\"output_duration\":\"5.0\"}}]}")));
        when(mediaSupport.isHttpUrl(videoUrl)).thenReturn(true);
        when(mediaSupport.storeGeneratedMediaUrl(eq(1L), eq(AiTaskTypes.VIDEO), eq(videoUrl),
                eq("video/mp4"), isNull(), isNull(), eq(5000)))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse(
                        "media:kling", videoUrl, 12L, "video/mp4", null, null, null, null, videoUrl)));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("nana-kling-1");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "nana-channel", "NANA官方", "https://api.novanovastudio.cn/v1", "sk-nana-test", "nana", List.of("kling-4.0"));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "海边日落", "kling-4.0",
                Map.of("size", "16:9", "resolution", "720p", "seconds", "5"),
                List.of(), List.of(), "videoPage", null, null, "text-to-video");
        AiTaskExecutionContext context = new AiTaskExecutionContext(
                task, channel, "kling-4.0", false, null, new JSONObject(), request,
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(),
                false, Map.of(), false, null, providerTaskId -> Mono.empty(), "kling");

        JSONObject result = adapter.execute(context).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("kling-task-1", result.getString("providerTaskId"));
        Assertions.assertEquals(videoUrl, result.getJSONObject("item").getString("url"));

        ArgumentCaptor<AiTaskDtos.AiChannelConfig> createChannelCaptor = ArgumentCaptor.forClass(AiTaskDtos.AiChannelConfig.class);
        verify(aiHttpClient).sendJsonRequest(createChannelCaptor.capture(), eq("POST"),
                eq("/v2/kling/text-to-video/kling-4.0"), any());
        Assertions.assertEquals("https://api.novanovastudio.cn", createChannelCaptor.getValue().baseUrl());

        ArgumentCaptor<AiTaskDtos.AiChannelConfig> queryChannelCaptor = ArgumentCaptor.forClass(AiTaskDtos.AiChannelConfig.class);
        verify(aiHttpClient).sendJsonRequest(queryChannelCaptor.capture(), eq("GET"),
                eq("/v2/kling/tasks?task_ids=kling-task-1"), isNull());
        Assertions.assertEquals("https://api.novanovastudio.cn", queryChannelCaptor.getValue().baseUrl());
    }

    /**
     * 转换请求体为 JSON 对象。
     *
     * @param payload Map<String, Object> 请求体
     * @return JSONObject JSON 请求体
     */
    private static JSONObject toJsonObject(Map<String, Object> payload) {
        return JSON.parseObject(JSON.toJSONString(payload));
    }
}
