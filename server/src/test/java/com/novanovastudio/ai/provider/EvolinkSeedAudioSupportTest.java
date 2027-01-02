package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * Evolink Seed Audio 1.5 参数校验、槽位拼装、提示词转换、请求体构造与响应解析单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-02 19:35
 */
class EvolinkSeedAudioSupportTest {

    @Test
    void shouldResolveAllFourModelsExactIgnoringCaseAndWhitespace() {
        Assertions.assertEquals(EvolinkSeedAudioSupport.Mode.GENERATION,
                EvolinkSeedAudioSupport.resolveMode(" seed-audio-1.5 ").orElseThrow());
        Assertions.assertEquals(EvolinkSeedAudioSupport.Mode.VIDEO_TO_AUDIO,
                EvolinkSeedAudioSupport.resolveMode("SEED-AUDIO-1.5-VIDEO-TO-AUDIO").orElseThrow());
        Assertions.assertEquals(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING,
                EvolinkSeedAudioSupport.resolveMode("seed-audio-1.5-video-dubbing").orElseThrow());
        Assertions.assertEquals(EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION,
                EvolinkSeedAudioSupport.resolveMode("seed-audio-1.5-audio-separation").orElseThrow());

        Assertions.assertTrue(EvolinkSeedAudioSupport.isSeedAudioModel("seed-audio-1.5"));
        Assertions.assertTrue(EvolinkSeedAudioSupport.isVideoDubbingModel("seed-audio-1.5-video-dubbing"));
        Assertions.assertFalse(EvolinkSeedAudioSupport.isVideoDubbingModel("seed-audio-1.5"));
        Assertions.assertFalse(EvolinkSeedAudioSupport.isSeedAudioModel("seed-audio-1.5-extra"));
        Assertions.assertTrue(EvolinkSeedAudioSupport.resolveMode(null).isEmpty());
    }

    @Test
    void shouldEnforceImageAndAudioMutualExclusionInGenerationMode() {
        var img = new AiTaskDtos.AiTaskMediaReference("i1", "a.png", "image/png", "img:1", "https://example.com/a.png");
        var aud = new AiTaskDtos.AiTaskMediaReference("a1", "a.wav", "audio/wav", "aud:1", "https://example.com/a.wav");

        var bothRefs = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "旁白：“你好”", "seed-audio-1.5", Map.of(),
                List.of(img), List.of(), "audioPage", null, null, null, List.of(aud));
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, bothRefs));

        var imageAndSpeakerSlot = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "旁白：“你好”", "seed-audio-1.5",
                Map.of("seedAudio", Map.of("audioSlots", List.of(Map.of("kind", "speaker", "voiceType", "zh_female_vv")))),
                List.of(img), List.of(), "audioPage", null, null, null, List.of());
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, imageAndSpeakerSlot));
    }

    @Test
    void shouldAssembleMixedAudioSlotsAndValidateCoverage() {
        JSONObject params = JSON.parseObject("""
                {
                  "seedAudio": {
                    "audioSlots": [
                      {"kind": "speaker", "voiceType": "speaker://zh_female_vv_uranus_bigtts"},
                      {"kind": "audio", "refIndex": 1},
                      {"kind": "audio", "refIndex": 0}
                    ],
                    "format": "ogg_opus",
                    "sampleRate": 48000,
                    "speechRate": 10,
                    "loudnessRate": -10,
                    "pitchRate": 2,
                    "subtitles": true
                  }
                }
                """);
        var aud0 = new AiTaskDtos.AiTaskMediaReference("a0", "0.wav", "audio/wav", "aud:0", "https://example.com/0.wav");
        var aud1 = new AiTaskDtos.AiTaskMediaReference("a1", "1.mp3", "audio/mpeg", "aud:1", "https://example.com/1.mp3");

        var request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "用`音频1`和音频2以及参考音频3对话：“你好”", "seed-audio-1.5", params,
                List.of(), List.of(), "audioPage", null, null, null, List.of(aud0, aud1));

        EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, request);
        Map<String, Object> seedAudio = EvolinkSeedAudioSupport.readSeedAudioParameters(params);
        List<String> assembled = EvolinkSeedAudioSupport.assembleAudioUrls(
                EvolinkSeedAudioSupport.Mode.GENERATION, seedAudio,
                List.of("https://signed.example/0.wav", "https://signed.example/1.mp3"));
        Assertions.assertEquals(List.of(
                "speaker://zh_female_vv_uranus_bigtts",
                "https://signed.example/1.mp3",
                "https://signed.example/0.wav"), assembled);

        Map<String, Object> payload = EvolinkSeedAudioSupport.buildPayload(
                EvolinkSeedAudioSupport.Mode.GENERATION, "seed-audio-1.5", request.prompt(), params,
                List.of(), List.of(), assembled, null);
        Assertions.assertEquals("用参考音频1和参考音频2以及参考音频3对话：“你好”", payload.get("prompt"));
        Assertions.assertEquals(assembled, payload.get("audio_urls"));
        Assertions.assertEquals("ogg_opus", payload.get("format"));
        Assertions.assertEquals(48000, payload.get("sample_rate"));
        Assertions.assertEquals(10, payload.get("speech_rate"));
        Assertions.assertEquals(-10, payload.get("loudness_rate"));
        Assertions.assertEquals(2, payload.get("pitch_rate"));
        Assertions.assertEquals(Boolean.TRUE, payload.get("subtitles"));
        Assertions.assertFalse(payload.containsKey("return_video"));

        // 缺少覆盖全部 audioReferences 时必须拒绝。
        JSONObject incomplete = JSON.parseObject("""
                {"seedAudio":{"audioSlots":[{"kind":"audio","refIndex":0}]}}
                """);
        var incompleteReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "测试", "seed-audio-1.5", incomplete,
                List.of(), List.of(), "audioPage", null, null, null, List.of(aud0, aud1));
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, incompleteReq));

        // 重复 refIndex 时必须拒绝。
        JSONObject dup = JSON.parseObject("""
                {"seedAudio":{"audioSlots":[{"kind":"audio","refIndex":0},{"kind":"audio","refIndex":0}]}}
                """);
        var dupReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "测试", "seed-audio-1.5", dup,
                List.of(), List.of(), "audioPage", null, null, null, List.of(aud0));
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, dupReq));
    }

    @Test
    void shouldNormalizePromptAudioReferencesWithoutDoublePrefix() {
        String prompt = "用`音频1`和音频2以及参考音频1和`参考音频3`，不要改音频9。";
        String normalized = EvolinkSeedAudioSupport.normalizePromptAudioReferences(prompt, 3);
        Assertions.assertEquals("用参考音频1和参考音频2以及参考音频1和参考音频3，不要改音频9。", normalized);
    }

    @Test
    void shouldValidateOggOpusSampleRateStrictly() {
        JSONObject invalidOgg = JSON.parseObject("""
                {"seedAudio":{"format":"ogg_opus","sampleRate":24000}}
                """);
        var req = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "测试：“你好”", "seed-audio-1.5", invalidOgg,
                List.of(), List.of(), "audioPage");
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.GENERATION, req));
    }

    @Test
    void shouldValidateVideoDubbingLanguagesCaseSensitivelyAndGlossariesLimit() {
        var vid = new AiTaskDtos.AiTaskMediaReference("v1", "clip.mp4", "video/mp4", "vid:1", "https://example.com/clip.mp4");

        // 所有 30 个官方大小写语种均应通过且 buildPayload 不写 prompt / 空 dialogue_enhancement / 未传 return_video。
        for (String lang : EvolinkSeedAudioSupport.TARGET_LANGUAGES) {
            JSONObject params = JSON.parseObject("{\"seedAudio\":{\"targetLanguage\":\"" + lang + "\",\"dialogueEnhancement\":\"\"}}");
            var req = new AiTaskDtos.CreateAiTaskRequest(
                    AiTaskTypes.AUDIO, "", "seed-audio-1.5-video-dubbing", params,
                    List.of(), List.of(vid), "audioPage");
            EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, req);
            Map<String, Object> payload = EvolinkSeedAudioSupport.buildPayload(
                    EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, "seed-audio-1.5-video-dubbing", "", params,
                    List.of(), List.of(vid.url()), List.of(), null);
            Assertions.assertFalse(payload.containsKey("prompt"));
            Assertions.assertFalse(payload.containsKey("dialogue_enhancement"));
            Assertions.assertFalse(payload.containsKey("return_video"));
            Assertions.assertEquals(lang, payload.get("target_language"));
        }

        // 错误大小写必须拒绝。
        for (String wrong : List.of("pt-br", "es-es", "ZH", "NO")) {
            var req = new AiTaskDtos.CreateAiTaskRequest(
                    AiTaskTypes.AUDIO, "", "seed-audio-1.5-video-dubbing",
                    Map.of("seedAudio", Map.of("targetLanguage", wrong)),
                    List.of(), List.of(vid), "audioPage");
            Assertions.assertThrows(BusinessException.class,
                    () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, req));
        }

        // glossaries 1000 条通过，1001 条拒绝。
        List<Map<String, String>> thousand = new ArrayList<>();
        for (int i = 0; i < 1000; i++) {
            thousand.add(Map.of("source", "s" + i, "target", "t" + i));
        }
        var ok1000 = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "", "seed-audio-1.5-video-dubbing",
                Map.of("seedAudio", Map.of("targetLanguage", "en", "glossaries", thousand)),
                List.of(), List.of(vid), "audioPage");
        EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, ok1000);

        List<Map<String, String>> over = new ArrayList<>(thousand);
        over.add(Map.of("source", "s1000", "target", "t1000"));
        var bad1001 = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "", "seed-audio-1.5-video-dubbing",
                Map.of("seedAudio", Map.of("targetLanguage", "en", "glossaries", over)),
                List.of(), List.of(vid), "audioPage");
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, bad1001));

        // glossaries 与 customSubtitleStorageKey 互斥。
        var conflict = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "", "seed-audio-1.5-video-dubbing",
                Map.of("seedAudio", Map.of(
                        "targetLanguage", "en",
                        "glossaries", List.of(Map.of("source", "A", "target", "B")),
                        "customSubtitleStorageKey", "subtitle:1")),
                List.of(), List.of(vid), "audioPage");
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.VIDEO_DUBBING, conflict));
    }

    @Test
    void shouldForbidSpeakerAndExtraParamsForAudioSeparation() {
        var speakerRef = new AiTaskDtos.AiTaskMediaReference(
                "s1", "speaker", "audio/mpeg", null, "speaker://zh_female_vv_uranus_bigtts");
        var speakerReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "拆成两轨", "seed-audio-1.5-audio-separation", Map.of(),
                List.of(), List.of(), "audioPage", null, null, null, List.of(speakerRef));
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION, speakerReq));

        var aud = new AiTaskDtos.AiTaskMediaReference("a1", "mix.wav", "audio/wav", "audio:1", "https://example.com/mix.wav");
        var forbiddenParamReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "拆成两轨", "seed-audio-1.5-audio-separation",
                Map.of("seedAudio", Map.of("speechRate", 0)),
                List.of(), List.of(), "audioPage", null, null, null, List.of(aud));
        Assertions.assertThrows(BusinessException.class,
                () -> EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION, forbiddenParamReq));

        var validReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "拆成两轨", "seed-audio-1.5-audio-separation",
                Map.of("seedAudio", Map.of("format", "mp3", "sampleRate", 44100)),
                List.of(), List.of(), "audioPage", null, null, null, List.of(aud));
        EvolinkSeedAudioSupport.validateRequest(EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION, validReq);
        Map<String, Object> payload = EvolinkSeedAudioSupport.buildPayload(
                EvolinkSeedAudioSupport.Mode.AUDIO_SEPARATION, "seed-audio-1.5-audio-separation", "拆成两轨",
                validReq.parameters(), List.of(), List.of(), List.of(aud.url()), null);
        Assertions.assertEquals(List.of("model", "prompt", "audio_urls", "format", "sample_rate"),
                new ArrayList<>(payload.keySet()));
    }

    @Test
    void shouldParseResultDataAndFallbackResults() {
        JSONObject richResponse = JSON.parseObject("""
                {
                  "results": [
                    "https://cdn.example/vocal.mp3",
                    "https://cdn.example/bgm.mp3"
                  ],
                  "result_data": [
                    {
                      "audio_url": "https://cdn.example/vocal.mp3",
                      "video_url": "https://cdn.example/out.mp4",
                      "track_type": "speaker",
                      "description": "人声轨",
                      "duration": 12.5,
                      "subtitles": [{"format": "srt", "url": "https://cdn.example/target.srt"}],
                      "source_subtitles": [{"format": "jsonl", "url": "https://cdn.example/source.jsonl"}]
                    },
                    {
                      "audio_url": "https://cdn.example/bgm.mp3",
                      "track_type": "bgm",
                      "description": "背景音乐",
                      "duration": 12.5
                    }
                  ]
                }
                """);
        var tracks = EvolinkSeedAudioSupport.parseCompletedTracks(richResponse);
        Assertions.assertEquals(2, tracks.size());
        Assertions.assertEquals("speaker", tracks.get(0).trackType());
        Assertions.assertEquals("人声轨", tracks.get(0).description());
        Assertions.assertEquals("https://cdn.example/out.mp4", tracks.get(0).videoUrl());
        Assertions.assertEquals(1, tracks.get(0).subtitles().size());
        Assertions.assertEquals("srt", tracks.get(0).subtitles().get(0).format());
        Assertions.assertEquals(1, tracks.get(0).sourceSubtitles().size());
        Assertions.assertEquals("bgm", tracks.get(1).trackType());

        JSONObject fallbackResponse = JSON.parseObject("""
                {"results": ["https://cdn.example/only.wav"]}
                """);
        var fallbackTracks = EvolinkSeedAudioSupport.parseCompletedTracks(fallbackResponse);
        Assertions.assertEquals(1, fallbackTracks.size());
        Assertions.assertEquals("https://cdn.example/only.wav", fallbackTracks.get(0).audioUrl());
        Assertions.assertEquals("audio/ogg", EvolinkSeedAudioSupport.mimeTypeForFormat("ogg_opus"));
        Assertions.assertEquals("audio/pcm", EvolinkSeedAudioSupport.mimeTypeForFormat("pcm"));
        Assertions.assertEquals("audio/mpeg", EvolinkSeedAudioSupport.mimeTypeForFormat("mp3"));
        Assertions.assertEquals("audio/wav", EvolinkSeedAudioSupport.mimeTypeForFormat(null));
    }
}
