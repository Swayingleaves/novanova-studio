package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.config.NovanovaProperties;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * Seedance渠道适配器测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-28 11:45
 */
class SeedanceProviderAdapterTest {

    /**
     * Seedance适配器应声明视频和语音任务能力。
     *
     * @return void 无返回值
     */
    @Test
    void shouldSupportVideoAndSpeechTasks() {
        SeedanceProviderAdapter adapter = new SeedanceProviderAdapter(null, null, new NovanovaProperties());

        Assertions.assertEquals("seedance", adapter.apiFormat());
        Assertions.assertTrue(adapter.supports(AiTaskTypes.VIDEO));
        Assertions.assertTrue(adapter.supports(AiTaskTypes.AUDIO));
        Assertions.assertFalse(adapter.supports(AiTaskTypes.IMAGE));
        Assertions.assertFalse(adapter.supports(AiTaskTypes.TEXT));
    }

    /**
     * 语音参数应转换成 seed-audio 的 text_prompt、参考音频和 speech_rate。
     */
    @Test
    void shouldBuildSeedanceSpeechPayload() {
        JSONObject payload = toJsonObject(SeedanceProviderAdapter.buildSpeechPayload(
                "seed-audio-1.0", "你好", Map.of("speed", 2, "pitch", -4, "volume", 1.5), List.of(), List.of("https://example.com/a.mp3")));

        Assertions.assertEquals("seed-audio-1.0", payload.getString("model"));
        Assertions.assertEquals("你好", payload.getString("text_prompt"));
        Assertions.assertEquals("mp3", payload.getJSONObject("audio_config").getString("format"));
        Assertions.assertEquals(100, payload.getJSONObject("audio_config").getIntValue("speech_rate"));
        Assertions.assertEquals(50, payload.getJSONObject("audio_config").getIntValue("loudness_rate"));
        Assertions.assertEquals(-4, payload.getJSONObject("audio_config").getIntValue("pitch_rate"));
        Assertions.assertEquals("https://example.com/a.mp3", payload.getJSONArray("references").getJSONObject(0).getString("audio_url"));
    }

    /**
     * 通用视频参数应转换为Seedance请求字段。
     *
     * @return void 无返回值
     */
    @Test
    void shouldBuildSeedanceVideoParameters() {
        JSONObject payload = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(
                "doubao-seedance-2-0-260128",
                "城市夜景",
                Map.of("size", "1280x720", "resolution", "1080p", "seconds", "8", "watermark", true),
                List.of(),
                List.of()
        ));

        Assertions.assertEquals("doubao-seedance-2-0-260128", payload.getString("model"));
        Assertions.assertEquals("16:9", payload.getString("ratio"));
        Assertions.assertEquals("1080p", payload.getString("resolution"));
        Assertions.assertEquals(8, payload.getIntValue("duration"));
        Assertions.assertTrue(payload.getBooleanValue("watermark"));
        Assertions.assertEquals("城市夜景", payload.getJSONArray("content").getJSONObject(0).getString("text"));
    }

    /**
     * 图片和视频引用应转换为Seedance多模态内容并带有稳定编号。
     *
     * @return void 无返回值
     */
    @Test
    void shouldBuildSeedanceReferenceContent() {
        JSONObject payload = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(
                "doubao-seedance-2-0-260128",
                "让图片1中的人物进入视频1的场景",
                Map.of("size", "adaptive", "resolution", "720p", "seconds", "-1"),
                List.of("https://example.com/reference.png"),
                List.of("https://example.com/reference.mp4")
        ));
        JSONArray content = payload.getJSONArray("content");

        Assertions.assertEquals(3, content.size());
        Assertions.assertEquals("让图片1中的人物进入视频1的场景", content.getJSONObject(0).getString("text"));
        Assertions.assertEquals("image_url", content.getJSONObject(1).getString("type"));
        Assertions.assertEquals("reference_image", content.getJSONObject(1).getString("role"));
        Assertions.assertEquals("https://example.com/reference.png",
                content.getJSONObject(1).getJSONObject("image_url").getString("url"));
        Assertions.assertEquals("video_url", content.getJSONObject(2).getString("type"));
        Assertions.assertEquals("reference_video", content.getJSONObject(2).getString("role"));
        Assertions.assertEquals("https://example.com/reference.mp4",
                content.getJSONObject(2).getJSONObject("video_url").getString("url"));
        Assertions.assertEquals(-1, payload.getIntValue("duration"));
        Assertions.assertFalse(payload.containsKey("watermark"));
    }

    /**
     * 显式图生视频模式应把首张图片标记为首帧。
     *
     * @return void 无返回值
     */
    @Test
    void shouldUseFirstFrameRoleForExplicitImageToVideoMode() {
        JSONObject payload = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(
                "doubao-seedance-2-0-260128",
                "让人物转身",
                Map.of("size", "16:9", "resolution", "720p", "seconds", "5"),
                List.of("https://example.com/first.png"),
                List.of(),
                "image-to-video"
        ));

        Assertions.assertEquals("16:9", payload.getString("ratio"));
        Assertions.assertEquals("first_frame", payload.getJSONArray("content").getJSONObject(1).getString("role"));
    }

    /**
     * 方舟 2.5 仅首尾帧跟随首图，图生视频与普通参考素材仍可指定画幅。
     */
    @Test
    void shouldApplyFrameConstraintsToSeedance25() {
        String model = "doubao-seedance-2-5-260628";
        Map<String, Object> settings = Map.of("size", "9:16");
        Assertions.assertEquals("9:16", SeedanceProviderAdapter.buildRequestPayload(model, "首帧", settings,
                List.of("first.png"), List.of(), "image-to-video").get("ratio"));
        JSONObject pair = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(model, "首尾帧", settings,
                List.of("first.png", "last.png"), List.of(), "first-last-frame-to-video"));
        Assertions.assertEquals("adaptive", pair.getString("ratio"));
        Assertions.assertEquals("first_frame", pair.getJSONArray("content").getJSONObject(1).getString("role"));
        Assertions.assertEquals("last_frame", pair.getJSONArray("content").getJSONObject(2).getString("role"));
        Assertions.assertEquals("9:16", SeedanceProviderAdapter.buildRequestPayload(model, "参考素材", settings,
                List.of("image.png"), List.of("video.mp4"), "reference-to-video").get("ratio"));
    }

    /**
     * 业务角色 subject 应归一为 reference_image，且首帧与参考图混用时统一降级为 reference_image。
     */
    @Test
    void shouldNormalizeSubjectAndAvoidMixingFrameWithReferenceRoles() {
        Map<String, Object> settings = Map.of("size", "9:16", "resolution", "720p", "seconds", "5");

        JSONObject subjects = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(
                "doubao-seedance-2-5-260628", "漫剧", settings,
                List.of("a.png", "b.png"), List.of(), List.of(),
                "image-to-video", List.of("subject", "subject"), null));
        Assertions.assertEquals("reference_image", subjects.getJSONArray("content").getJSONObject(1).getString("role"));
        Assertions.assertEquals("reference_image", subjects.getJSONArray("content").getJSONObject(2).getString("role"));

        JSONObject mixed = toJsonObject(SeedanceProviderAdapter.buildRequestPayload(
                "doubao-seedance-2-5-260628", "分镜加资产", settings,
                List.of("first.png", "asset.png"), List.of(), List.of(),
                "image-to-video", List.of("first_frame", "subject"), null));
        Assertions.assertEquals("reference_image", mixed.getJSONArray("content").getJSONObject(1).getString("role"));
        Assertions.assertEquals("reference_image", mixed.getJSONArray("content").getJSONObject(2).getString("role"));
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
