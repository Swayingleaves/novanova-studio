package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * Evolink 渠道适配器首尾帧协议测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-19 18:05
 */
class EvolinkProviderAdapterTest {

    /**
     * Wan 系列模型在首尾帧模式下应发送 image_start 与 image_end，且不发送 image_urls。
     *
     * @return void 无返回值
     */
    @Test
    void shouldSendImageStartAndEndForWanFirstLastFrame() {
        verifyFirstLastFramePayload("wan3.0-image-to-video", true);
    }

    /**
     * 非 Wan 系列模型（如 Seedance）在首尾帧模式下仍通过 image_urls 顺序传递首尾帧。
     *
     * @return void 无返回值
     */
    @Test
    void shouldKeepImageUrlsForSeedanceFirstLastFrame() {
        verifyFirstLastFramePayload("seedance-2.6-image-to-video", false);
    }

    private void verifyFirstLastFramePayload(String model, boolean expectStartEndFields) {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("evolink-flf-task");
        task.setTaskType("video");
        task.setUserId(7L);
        AiTaskDtos.AiTaskMediaReference first = new AiTaskDtos.AiTaskMediaReference(
                "i1", "first.png", "image/png", "image:1", "https://example.com/first.png", "first_frame");
        AiTaskDtos.AiTaskMediaReference last = new AiTaskDtos.AiTaskMediaReference(
                "i2", "last.png", "image/png", "image:2", "https://example.com/last.png", "last_frame");
        Mockito.when(media.resolveReferenceUrl(7L, first)).thenReturn(Mono.just(first.url()));
        Mockito.when(media.resolveReferenceUrl(7L, last)).thenReturn(Mono.just(last.url()));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "video", "首尾帧转场", model,
                Map.of("seconds", "5", "resolution", "720p", "size", "adaptive"),
                List.of(first, last), List.of(), "videoPage", null, null,
                VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO);
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "测试", "https://example.com", "key", "evolink", List.of(model));
        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/videos/generations"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    if (expectStartEndFields) {
                        Assertions.assertEquals(first.url(), payload.get("image_start"));
                        Assertions.assertEquals(last.url(), payload.get("image_end"));
                        Assertions.assertFalse(payload.containsKey("image_urls"));
                    } else {
                        Assertions.assertEquals(List.of(first.url(), last.url()), payload.get("image_urls"));
                        Assertions.assertFalse(payload.containsKey("image_start"));
                        Assertions.assertFalse(payload.containsKey("image_end"));
                    }
                    return Mono.error(new IllegalStateException("测试已捕获请求"));
                });

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, model, false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());
        StepVerifier.create(new EvolinkProviderAdapter(client, media, new NovanovaProperties()).execute(context))
                .expectErrorMessage("测试已捕获请求").verify();
    }

    /**
     * Evolink Midjourney 图片请求应排除通用 size/resolution/image_urls/n，携带 quality 与 model_params.speed，并保序并发转存多图。
     */
    @Test
    void shouldSendMidjourneyPayloadAndStoreMultipleResultsInOrder() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        AiGenerationTask task = new AiGenerationTask();
        task.setId("evolink-mj-task");
        task.setTaskType("image");
        task.setUserId(9L);

        AiTaskDtos.AiTaskMediaReference ref = new AiTaskDtos.AiTaskMediaReference(
                "r1", "ref.png", "image/png", "image:9", "https://example.com/ref.png");
        Mockito.when(media.resolveReferenceUrl(9L, ref)).thenReturn(Mono.just(ref.url()));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "image", "cyber cat", "mj-v8.2",
                Map.of("size", "16:9", "resolution", "2K", "quality", "high", "count", 4,
                        "midjourney", Map.of("speed", "fast", "quality", "hd", "stylize", 250)),
                List.of(ref), List.of(), "imagePage");
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel", "Evolink", "https://api.evolink.ai/v1", "key", "evolink", List.of("mj-v8.2"));

        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/images/generations"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    Assertions.assertEquals("mj-v8.2", payload.get("model"));
                    Assertions.assertEquals("https://example.com/ref.png cyber cat --ar 16:9 --s 250", payload.get("prompt"));
                    Assertions.assertEquals("hd", payload.get("quality"));
                    Assertions.assertEquals(Map.of("speed", "fast"), payload.get("model_params"));
                    Assertions.assertFalse(payload.containsKey("size"));
                    Assertions.assertFalse(payload.containsKey("resolution"));
                    Assertions.assertFalse(payload.containsKey("image_urls"));
                    Assertions.assertFalse(payload.containsKey("n"));
                    JSONObject created = new JSONObject();
                    created.put("id", "mj-provider-1");
                    return Mono.just(created);
                });

        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("GET"),
                        ArgumentMatchers.eq("/tasks/mj-provider-1"), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(JSONObject.of(
                        "status", "completed",
                        "progress", 100,
                        "results", List.of(
                                "https://cdn.example/1.png",
                                "https://cdn.example/2.png",
                                "https://cdn.example/3.png",
                                "https://cdn.example/4.png"))));

        AtomicInteger active = new AtomicInteger();
        AtomicInteger maxConcurrent = new AtomicInteger();
        Mockito.when(client.downloadRemoteBinary(ArgumentMatchers.anyString(), ArgumentMatchers.eq("image/png")))
                .thenAnswer(invocation -> {
                    String url = invocation.getArgument(0);
                    // 第一张最慢、第四张最快，验证 flatMapSequential 保序且确实并发执行
                    long delayMs = switch (url) {
                        case "https://cdn.example/1.png" -> 120;
                        case "https://cdn.example/2.png" -> 80;
                        case "https://cdn.example/3.png" -> 40;
                        default -> 10;
                    };
                    return Mono.defer(() -> {
                        int now = active.incrementAndGet();
                        maxConcurrent.accumulateAndGet(now, Math::max);
                        return Mono.delay(Duration.ofMillis(delayMs))
                                .map(ignored -> new GeneratedBinary(new byte[]{1}, "image/png"))
                                .doFinally(signal -> active.decrementAndGet());
                    });
                });
        Mockito.when(media.storeGeneratedMedia(ArgumentMatchers.eq(9L), ArgumentMatchers.eq("image"),
                        ArgumentMatchers.anyString(), ArgumentMatchers.any(),
                        ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.anyString()))
                .thenAnswer(invocation -> {
                    String sourceUrl = invocation.getArgument(7);
                    String id = sourceUrl.substring(sourceUrl.lastIndexOf('/') + 1);
                    return Mono.just(new PersistenceDtos.UploadedMediaResponse(
                            "key/" + id, sourceUrl, 1L, "image/png", null, null, null, null));
                });

        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(NovanovaProperties.RuntimeTimeouts.defaults().withAiTaskPollingIntervalSeconds(1));

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, "mj-v8.2", false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());

        JSONObject result = new EvolinkProviderAdapter(client, media, properties).execute(context).block();
        Assertions.assertNotNull(result);
        Assertions.assertEquals("mj-provider-1", result.getString("providerTaskId"));
        var items = result.getJSONArray("items");
        Assertions.assertEquals(4, items.size());
        Assertions.assertEquals("key/1.png", items.getJSONObject(0).getString("storageKey"));
        Assertions.assertEquals("key/2.png", items.getJSONObject(1).getString("storageKey"));
        Assertions.assertEquals("key/3.png", items.getJSONObject(2).getString("storageKey"));
        Assertions.assertEquals("key/4.png", items.getJSONObject(3).getString("storageKey"));
        Assertions.assertTrue(maxConcurrent.get() >= 2, "多图转存应并发执行，实际最大并发=" + maxConcurrent.get());
    }

    /**
     * Evolink 适配器应声明支持 audio，并完成多轨音频 + 伴生视频 + 字幕（含字幕异常降级保留原 URL）保序转存。
     */
    @Test
    void shouldSupportAudioAndStoreMultiTrackWithCompanionVideoAndSubtitleFallback() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(NovanovaProperties.RuntimeTimeouts.defaults().withAiTaskPollingIntervalSeconds(1));
        EvolinkProviderAdapter adapter = new EvolinkProviderAdapter(client, media, properties);
        Assertions.assertTrue(adapter.supports("audio"));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("evolink-audio-task");
        task.setTaskType("audio");
        task.setUserId(11L);

        AiTaskDtos.AiTaskMediaReference videoRef = new AiTaskDtos.AiTaskMediaReference(
                "v1", "clip.mp4", "video/mp4", "video:1", "https://example.com/clip.mp4");
        Mockito.when(media.resolveReferenceUrl(11L, videoRef)).thenReturn(Mono.just(videoRef.url()));
        Mockito.when(media.resolveStorageKeyUrl(11L, "subtitle:custom"))
                .thenReturn(Mono.just("https://signed.example/custom.srt"));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "audio", "", "seed-audio-1.5-video-dubbing",
                Map.of("seedAudio", Map.of(
                        "targetLanguage", "ja",
                        "customSubtitleStorageKey", "subtitle:custom",
                        "subtitles", true,
                        "sourceSubtitles", true,
                        "format", "mp3")),
                List.of(), List.of(videoRef), "audioPage");
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "ch-evo", "Evolink", "https://api.evolink.ai/v1", "key", "evolink", List.of("seed-audio-1.5-video-dubbing"));

        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("POST"),
                        ArgumentMatchers.eq("/audios/generations"), ArgumentMatchers.any()))
                .thenAnswer(invocation -> {
                    Map<?, ?> payload = invocation.getArgument(3);
                    Assertions.assertFalse(payload.containsKey("prompt"));
                    Assertions.assertEquals("ja", payload.get("target_language"));
                    Assertions.assertEquals("https://signed.example/custom.srt", payload.get("custom_subtitle_url"));
                    Assertions.assertEquals("mp3", payload.get("format"));
                    return Mono.just(JSONObject.of("id", "evo-audio-1"));
                });

        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("GET"),
                        ArgumentMatchers.eq("/tasks/evo-audio-1"), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(com.alibaba.fastjson2.JSON.parseObject("""
                        {
                          "status": "completed",
                          "progress": 100,
                          "results": ["https://cdn.example/track1.mp3", "https://cdn.example/track2.mp3"],
                          "result_data": [
                            {
                              "audio_url": "https://cdn.example/track1.mp3",
                              "video_url": "https://cdn.example/dubbed.mp4",
                              "track_type": "speaker",
                              "description": "配音轨",
                              "duration": 10.2,
                              "subtitles": [{"format": "srt", "url": "https://cdn.example/ja.srt"}],
                              "source_subtitles": [{"format": "jsonl", "url": "https://cdn.example/zh.jsonl"}]
                            },
                            {
                              "audio_url": "https://cdn.example/track2.mp3",
                              "track_type": "bgm",
                              "description": "背景乐",
                              "duration": 10.2
                            }
                          ],
                          "usage": {
                            "billed_seconds": 11,
                            "credits_used": 2.2,
                            "credits_reserved": 10.0,
                            "cost": {"cny": 0.35}
                          }
                        }
                        """)));

        Mockito.when(media.storeGeneratedMediaUrl(ArgumentMatchers.eq(11L), ArgumentMatchers.eq("audio"),
                        ArgumentMatchers.anyString(), ArgumentMatchers.eq("audio/mpeg"),
                        ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.eq(10200)))
                .thenAnswer(inv -> {
                    String url = inv.getArgument(2);
                    String name = url.substring(url.lastIndexOf('/') + 1);
                    return Mono.just(new PersistenceDtos.UploadedMediaResponse("audio:" + name, "https://oss/" + name, 100L, "audio/mpeg", null, null, 10200, null));
                });
        Mockito.when(media.storeGeneratedMediaUrl(ArgumentMatchers.eq(11L), ArgumentMatchers.eq("video"),
                        ArgumentMatchers.eq("https://cdn.example/dubbed.mp4"), ArgumentMatchers.eq("video/mp4"),
                        ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.eq(10200)))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse("video:dubbed", "https://oss/dubbed.mp4", 200L, "video/mp4", null, null, 10200, null)));
        // 目标字幕成功转存；原语言字幕抛错应降级保留原 URL 不失败整单任务。
        Mockito.when(media.storeGeneratedSubtitleUrl(11L, "https://cdn.example/ja.srt", "srt"))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse("subtitle:ja", "https://oss/ja.srt", 50L, "application/x-subrip", null, null, null, null)));
        Mockito.when(media.storeGeneratedSubtitleUrl(11L, "https://cdn.example/zh.jsonl", "jsonl"))
                .thenReturn(Mono.error(new RuntimeException("字幕下载失败")));

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, "seed-audio-1.5-video-dubbing", false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());

        JSONObject result = adapter.execute(context).block();
        Assertions.assertNotNull(result);
        Assertions.assertEquals("evo-audio-1", result.getString("providerTaskId"));
        Assertions.assertEquals("videoDubbing", result.getString("seedAudioMode"));
        Assertions.assertEquals(2, result.getJSONArray("items").size());
        JSONObject item0 = result.getJSONObject("item");
        Assertions.assertEquals("audio:track1.mp3", item0.getString("storageKey"));
        Assertions.assertEquals("video:dubbed", item0.getJSONObject("video").getString("storageKey"));
        Assertions.assertEquals("subtitle:ja", item0.getJSONArray("subtitles").getJSONObject(0).getString("storageKey"));
        Assertions.assertEquals("https://cdn.example/zh.jsonl", item0.getJSONArray("sourceSubtitles").getJSONObject(0).getString("url"));
        Assertions.assertEquals(Boolean.TRUE, item0.getJSONArray("sourceSubtitles").getJSONObject(0).getBoolean("temporaryStorage"));
        Assertions.assertEquals("audio:track2.mp3", result.getJSONArray("items").getJSONObject(1).getString("storageKey"));
        Assertions.assertEquals("11", result.getJSONObject("usage").getString("billedSeconds"));
        Assertions.assertEquals("0.35", result.getJSONObject("usage").getJSONObject("cost").getString("cny"));
    }

    /**
     * 已有 providerTaskId 的音频任务恢复时应直接轮询，绝不重复提交 POST /audios/generations。
     */
    @Test
    void shouldResumeAudioPollingWithoutDuplicatePost() {
        AiHttpClient client = Mockito.mock(AiHttpClient.class);
        AiMediaSupport media = Mockito.mock(AiMediaSupport.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceTimeoutSettings(NovanovaProperties.RuntimeTimeouts.defaults().withAiTaskPollingIntervalSeconds(1));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("evolink-audio-resume");
        task.setTaskType("audio");
        task.setUserId(11L);
        task.setProviderTaskId("existing-audio-task-9");

        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "ch-evo", "Evolink", "https://api.evolink.ai/v1", "key", "evolink", List.of("seed-audio-1.5"));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "audio", "旁白：“恢复测试”", "seed-audio-1.5", Map.of(), List.of(), List.of(), "audioPage");

        Mockito.when(client.sendJsonRequest(ArgumentMatchers.eq(channel), ArgumentMatchers.eq("GET"),
                        ArgumentMatchers.eq("/tasks/existing-audio-task-9"), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(JSONObject.of(
                        "status", "completed",
                        "progress", 100,
                        "results", List.of("https://cdn.example/recovered.wav"))));
        Mockito.when(media.storeGeneratedMediaUrl(ArgumentMatchers.eq(11L), ArgumentMatchers.eq("audio"),
                        ArgumentMatchers.eq("https://cdn.example/recovered.wav"), ArgumentMatchers.eq("audio/wav"),
                        ArgumentMatchers.isNull(), ArgumentMatchers.isNull(), ArgumentMatchers.isNull()))
                .thenReturn(Mono.just(new PersistenceDtos.UploadedMediaResponse(
                        "audio:recovered", "https://oss/recovered.wav", 100L, "audio/wav", null, null, null, null)));

        AiTaskExecutionContext context = new AiTaskExecutionContext(task, channel, "seed-audio-1.5", false, "high",
                request, () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty());

        JSONObject result = new EvolinkProviderAdapter(client, media, properties).execute(context).block();
        Assertions.assertNotNull(result);
        Assertions.assertEquals("existing-audio-task-9", result.getString("providerTaskId"));
        Mockito.verify(client, Mockito.never()).sendJsonRequest(
                ArgumentMatchers.any(), ArgumentMatchers.eq("POST"), ArgumentMatchers.anyString(), ArgumentMatchers.any());
    }
}
