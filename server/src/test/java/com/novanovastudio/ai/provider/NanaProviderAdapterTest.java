package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.SeedanceFrameSupport;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.config.NovanovaProperties;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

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
     * Wan 完成响应应从 output.results 读取视频地址。
     *
     * @return void 无返回值
     */
    @Test
    void shouldReadWanCompletedVideoUrl() {
        JSONObject response = JSON.parseObject("""
                {"output":{"task_id":"task-1","task_status":"SUCCEEDED","results":[{"url":"https://example.com/wan.mp4"}]},"progress":100}
                """);

        NanaProviderAdapter.VideoTaskState state = NanaProviderAdapter.readWanState(response);

        Assertions.assertEquals("succeeded", state.status());
        Assertions.assertEquals("https://example.com/wan.mp4", state.videoUrl());
        Assertions.assertEquals(100, state.progress());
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
        Assertions.assertEquals(NanaProviderAdapter.VideoProtocol.OPENAI,
                NanaProviderAdapter.resolveVideoProtocol("unknown"));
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
