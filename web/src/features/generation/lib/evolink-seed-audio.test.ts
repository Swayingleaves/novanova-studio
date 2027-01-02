import assert from "node:assert/strict";
import test from "node:test";

import {
    buildSeedAudioTaskParameters,
    extractSubtitlePlainText,
    formatTrackTypeLabel,
    normalizeSeedAudioSettings,
    parseSeedAudioGlossaryText,
    reconcileSeedAudioSlots,
    resolveEvolinkSeedAudioMode,
    SEED_AUDIO_FORMATS,
    SEED_AUDIO_SAMPLE_RATES,
    SEED_AUDIO_TARGET_LANGUAGES,
    validateSeedAudioGeneration,
} from "./evolink-seed-audio.ts";
import {
    filterSeedAudioVoices,
    findSeedAudioVoice,
    SEED_AUDIO_VOICES,
} from "./evolink-seed-audio-voices.ts";
import { createModelChannel, defaultConfig, type AiConfig } from "@/features/settings/stores/use-config-store";

function makeEvolinkConfig(): AiConfig {
    const evolinkChannel = createModelChannel({
        id: "evolink-1",
        name: "Evolink",
        apiFormat: "evolink",
        models: [
            "seed-audio-1.5",
            "seed-audio-1.5-video-to-audio",
            "seed-audio-1.5-video-dubbing",
            "seed-audio-1.5-audio-separation",
            "custom-seed-audio",
        ],
    });
    const minimaxChannel = createModelChannel({
        id: "minimax-1",
        name: "MiniMax",
        apiFormat: "minimax",
        models: ["seed-audio-1.5"],
    });
    return {
        ...defaultConfig,
        channels: [evolinkChannel, minimaxChannel],
        models: [
            "evolink-1::seed-audio-1.5",
            "evolink-1::seed-audio-1.5-video-to-audio",
            "evolink-1::seed-audio-1.5-video-dubbing",
            "evolink-1::seed-audio-1.5-audio-separation",
            "evolink-1::custom-seed-audio",
            "minimax-1::seed-audio-1.5",
        ],
        audioModels: [
            "evolink-1::seed-audio-1.5",
            "evolink-1::seed-audio-1.5-video-to-audio",
            "evolink-1::seed-audio-1.5-video-dubbing",
            "evolink-1::seed-audio-1.5-audio-separation",
            "evolink-1::custom-seed-audio",
            "minimax-1::seed-audio-1.5",
        ],
        modelCosts: [
            {
                model: "evolink-1::seed-audio-1.5",
                taskType: "audio",
                credits: 1,
                unit: "generation",
                isCustomModel: false,
            },
            {
                model: "evolink-1::custom-seed-audio",
                taskType: "audio",
                credits: 1,
                unit: "generation",
                isCustomModel: true,
            },
        ],
    };
}

test("官方 288 音色库完整性：数量===288、voiceId 与 previewUrl 全局唯一且格式合法", () => {
    assert.equal(SEED_AUDIO_VOICES.length, 288);
    const seen = new Set<string>();
    const seenPreviewUrls = new Set<string>();
    for (const voice of SEED_AUDIO_VOICES) {
        assert.match(voice.voiceId, /^[A-Za-z0-9._-]+$/);
        assert.equal(seen.has(voice.voiceId), false, `重复 voiceId: ${voice.voiceId}`);
        seen.add(voice.voiceId);
        assert.ok(voice.name.length > 0);
        assert.ok(voice.scene.length > 0);
        assert.ok(voice.languageTags.length > 0);
        assert.match(voice.previewUrl, /^https:\/\/lf3-static\.bytednsdoc\.com\/.+\.(mp3|wav)$/);
        assert.equal(seenPreviewUrls.has(voice.previewUrl), false, `重复 previewUrl: ${voice.previewUrl}`);
        seenPreviewUrls.add(voice.previewUrl);
    }
    const found = findSeedAudioVoice(`speaker://${SEED_AUDIO_VOICES[0].voiceId}`);
    assert.equal(found?.voiceId, SEED_AUDIO_VOICES[0].voiceId);
    assert.ok(filterSeedAudioVoices({ query: SEED_AUDIO_VOICES[0].name }).length >= 1);
});

test("4 模式精确识别：仅 Evolink 非自定义且精确命中官方模型名", () => {
    const config = makeEvolinkConfig();
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::seed-audio-1.5"), "audio-generation");
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::seed-audio-1.5-video-to-audio"), "video-to-audio");
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::seed-audio-1.5-video-dubbing"), "video-dubbing");
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::seed-audio-1.5-audio-separation"), "audio-separation");
    assert.equal(resolveEvolinkSeedAudioMode(config, "minimax-1::seed-audio-1.5"), null);
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::custom-seed-audio"), null);
    assert.equal(resolveEvolinkSeedAudioMode(config, "evolink-1::unknown-model"), null);
    assert.equal(SEED_AUDIO_FORMATS.map((f) => f.value).join(","), "mp3,wav,ogg_opus");
    assert.equal(SEED_AUDIO_SAMPLE_RATES.length, 6);
    assert.equal(SEED_AUDIO_TARGET_LANGUAGES.length, 30);
});

test("槽位混排同步：精确保留音频与音色混合顺序，分离模式禁用 speaker", () => {
    const initial = [
        { type: "speaker" as const, voiceId: "zh_female_vv_uranus_bigtts" },
        { type: "audio" as const, refIndex: 0 },
        { type: "speaker" as const, voiceId: "zh_male_liufei_uranus_bigtts" },
        { type: "audio" as const, refIndex: 5 },
    ];
    const synced = reconcileSeedAudioSlots(initial, 2, { allowSpeakers: true });
    assert.deepEqual(synced, [
        { type: "speaker", voiceId: "zh_female_vv_uranus_bigtts" },
        { type: "audio", refIndex: 0 },
        { type: "speaker", voiceId: "zh_male_liufei_uranus_bigtts" },
        { type: "audio", refIndex: 1 },
    ]);

    const separationSynced = reconcileSeedAudioSlots(initial, 1, { allowSpeakers: false });
    assert.deepEqual(separationSynced, [{ type: "audio", refIndex: 0 }]);
});

test("4 模式互斥校验、ogg_opus 采样率锁定与参数构造", () => {
    // ogg_opus 自动锁定 48000
    const ogg = normalizeSeedAudioSettings("audio-generation", { format: "ogg_opus", sampleRate: 24000 });
    assert.equal(ogg.sampleRate, 48000);

    // 音频生成：图与音/音色互斥
    const imgAudioConflict = validateSeedAudioGeneration({
        mode: "audio-generation",
        prompt: "测试",
        imageCount: 1,
        videoCount: 0,
        audioCount: 1,
    });
    assert.equal(imgAudioConflict.valid, false);

    // 音频生成：图与音色也互斥
    const imgSpeakerConflict = validateSeedAudioGeneration({
        mode: "audio-generation",
        prompt: "测试",
        imageCount: 1,
        videoCount: 0,
        audioCount: 0,
        settings: { audioSlots: [{ type: "speaker", voiceId: "zh_female_vv_uranus_bigtts" }] },
    });
    assert.equal(imgSpeakerConflict.valid, false);

    // 视频译配：免 prompt，默认 returnVideo=true，必填目标语言
    const dubbingOk = validateSeedAudioGeneration({
        mode: "video-dubbing",
        prompt: "",
        imageCount: 0,
        videoCount: 1,
        videoDurationsSeconds: [12],
        audioCount: 0,
        settings: { targetLanguage: "en", translationControlMode: "glossary", glossaries: [{ source: "AI", target: "人工智能" }] },
    });
    assert.equal(dubbingOk.valid, true);
    const dubbingParams = buildSeedAudioTaskParameters("video-dubbing", {
        audioReferenceCount: 0,
        settings: {
            targetLanguage: "ja",
            dialogueEnhancement: "high",
            sourceSubtitles: true,
            subtitles: true,
            translationControlMode: "glossary",
            glossaries: [{ source: "Studio", target: "スタジオ" }],
        },
    });
    assert.equal(dubbingParams.returnVideo, true);
    assert.equal(dubbingParams.targetLanguage, "ja");
    assert.equal(dubbingParams.dialogueEnhancement, "high");
    assert.deepEqual(dubbingParams.glossaries, [{ source: "Studio", target: "スタジオ" }]);

    // 音轨分离：禁 speaker，仅支持 format/sampleRate
    const sepSpeaker = validateSeedAudioGeneration({
        mode: "audio-separation",
        prompt: "提取人声",
        imageCount: 0,
        videoCount: 0,
        audioCount: 1,
        audioDurationsSeconds: [10],
        audioSizesBytes: [1024 * 1024],
        settings: { audioSlots: [{ type: "speaker", voiceId: "zh_female_vv_uranus_bigtts" }] },
    });
    assert.equal(sepSpeaker.valid, false);
    const sepParams = buildSeedAudioTaskParameters("audio-separation", {
        audioReferenceCount: 1,
        settings: { format: "wav", sampleRate: 48000, speechRate: 20, subtitles: true },
    });
    assert.equal("speechRate" in sepParams, false);
    assert.equal("subtitles" in sepParams, false);
    assert.equal(sepParams.format, "wav");
    assert.equal(sepParams.sampleRate, 48000);
    assert.deepEqual(sepParams.audioSlots, [{ kind: "audio", refIndex: 0 }]);

    // audioSlots 严格按后端 EvolinkSeedAudioSupport 契约序列化为 kind + refIndex / voiceType
    const mixedParams = buildSeedAudioTaskParameters("audio-generation", {
        audioReferenceCount: 1,
        settings: {
            audioSlots: [
                { type: "speaker", voiceId: "zh_female_vv_uranus_bigtts" },
                { type: "audio", refIndex: 0 },
            ],
        },
    });
    assert.deepEqual(mixedParams.audioSlots, [
        { kind: "speaker", voiceType: "zh_female_vv_uranus_bigtts" },
        { kind: "audio", refIndex: 0 },
    ]);
});

test("辅助工具：音轨标签、术语批量粘贴、字幕纯文本提取", () => {
    assert.equal(formatTrackTypeLabel("vocal", 0), "人声");
    assert.equal(formatTrackTypeLabel("speaker", 0), "人声");
    assert.equal(formatTrackTypeLabel("sfx", 1), "音效");
    assert.equal(formatTrackTypeLabel("bgm", 2), "配乐");
    assert.deepEqual(parseSeedAudioGlossaryText("Novanova=诺瓦诺瓦\nAgent:智能体"), [
        { source: "Novanova", target: "诺瓦诺瓦" },
        { source: "Agent", target: "智能体" },
    ]);
    const srt = "1\n00:00:00,000 --> 00:00:02,000\n你好世界\n\n2\n00:00:02,500 --> 00:00:04,000\n欢迎使用";
    assert.equal(extractSubtitlePlainText(srt, "srt"), "你好世界\n欢迎使用");
    const jsonl = '{"char":"你","start":0.12,"end":0.36}\n{"char":"好","start":0.36,"end":0.6}\n{"char":"。","start":0.6,"end":0.6}';
    assert.equal(extractSubtitlePlainText(jsonl, "jsonl"), "你好。");
});
