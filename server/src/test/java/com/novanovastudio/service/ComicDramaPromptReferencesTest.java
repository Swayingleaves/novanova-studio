package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository.ShotReferenceImage;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * {@link ComicDramaPromptReferences} 剥离、首帧裁剪、引用重映射与指纹过期检测单元测试。
 */
class ComicDramaPromptReferencesTest {

    @Test
    void shouldStripExistingReferenceSectionIdempotently() {
        String text = """
                【视觉风格与约束】
                3D国漫写实，无水印。

                【参考资产】
                @图片1 为角色「陈钥」的外观与服装参考。

                【分镜时间轴（5秒）】
                0-5秒（中景缓推）：@图片1（陈钥）抬头望向舱门。
                """;
        String stripped = ComicDramaPromptReferences.stripReferenceSection(text);
        assertFalse(stripped.contains("【参考资产】"));
        assertTrue(stripped.contains("【视觉风格与约束】"));
        assertTrue(stripped.contains("【分镜时间轴（5秒）】"));
        assertEquals(stripped, ComicDramaPromptReferences.stripReferenceSection(stripped));
    }

    @Test
    void shouldInsertReferenceSectionEvenWithSingleNewlineBeforeTimeline() {
        JSONObject snapshot = new JSONObject();
        snapshot.put("promptBody", "【视觉风格与约束】\n国漫写实。\n【分镜时间轴（5秒）】\n0-5秒（中景）：陈钥行走。");
        snapshot.put("referenceInstructions", "【参考资产】\n@图片1 为角色「陈钥」的外观与服装参考。");

        String full = ComicDramaPromptReferences.fullPrompt(snapshot);
        int styleIdx = full.indexOf("【视觉风格与约束】");
        int refIdx = full.indexOf("【参考资产】");
        int timelineIdx = full.indexOf("【分镜时间轴（5秒）】");
        assertTrue(styleIdx >= 0 && styleIdx < refIdx && refIdx < timelineIdx);
    }

    @Test
    void shouldExtractFirstFramePromptWithoutSubsequentCutsOrSound() {
        String body = """
                【视觉风格与约束】
                3D电影质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（15秒）】
                0-5秒（全景缓推）：陈钥站在修复舱前，雾气散开。
                5-10秒（硬切特写）：手指缓缓握紧操纵杆。
                10-15秒（切回近景）：门禁红灯亮起。

                【声音设计】
                全程低沉机器运转声。
                """;
        ShotReferenceImage charRef = new ShotReferenceImage(
                "assetVersion", "v1", "character", "m1",
                new AiTaskDtos.AiTaskMediaReference("v1", "陈钥", "image/png", "cos/a.png", "https://example.com/a.png", "subject"));

        String firstFrame = ComicDramaPromptReferences.extractFirstFrameImagePrompt(body, List.of(charRef));
        assertTrue(firstFrame.contains("【首帧定格画面】"));
        assertTrue(firstFrame.contains("陈钥站在修复舱前"));
        assertFalse(firstFrame.contains("手指缓缓握紧"));
        assertFalse(firstFrame.contains("【声音设计】"));
        assertFalse(firstFrame.contains("无背景音乐"));
        assertTrue(firstFrame.contains("禁止多格拼图"));
    }

    @Test
    void shouldCleanRemovedStoryboardPhraseAndAnnotateNewAsset() {
        JSONArray savedRefs = new JSONArray();
        savedRefs.add(new JSONObject()
                .fluentPut("imageNumber", 1)
                .fluentPut("sourceType", "shot")
                .fluentPut("sourceId", "shot-1")
                .fluentPut("assetType", "storyboard")
                .fluentPut("mediaId", "m-sb"));

        JSONArray currentRefs = new JSONArray();
        currentRefs.add(new JSONObject()
                .fluentPut("imageNumber", 1)
                .fluentPut("sourceType", "assetVersion")
                .fluentPut("sourceId", "ver-chen")
                .fluentPut("assetType", "character")
                .fluentPut("name", "陈钥")
                .fluentPut("mediaId", "m-chen"));

        String body = "【分镜时间轴（5秒）】\n0-5秒（中景）：以 @图片1 为首帧，陈钥推开舱门。";
        String remapped = ComicDramaPromptReferences.remapInlineImageRefs(body, savedRefs, currentRefs);
        assertFalse(remapped.contains("以 分镜画面 为首帧"));
        assertTrue(remapped.contains("@图片1（陈钥）"));
    }

    @Test
    void shouldIgnoreSignedUrlQueryRefreshInHasReferenceChanges() {
        JSONArray saved = new JSONArray();
        saved.add(new JSONObject()
                .fluentPut("imageNumber", 1)
                .fluentPut("sourceType", "assetVersion")
                .fluentPut("sourceId", "v1")
                .fluentPut("url", "https://cdn.example.com/a.png?sign=old"));
        JSONObject snap = new JSONObject().fluentPut("referenceImages", saved);
        ComicDramaDtos.PromptVersion version = new ComicDramaDtos.PromptVersion(
                "p1", "s1", 1, "ai", "text", snap, "m", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
        ShotReferenceImage current = new ShotReferenceImage(
                "assetVersion", "v1", "character", "",
                new AiTaskDtos.AiTaskMediaReference("v1", "陈钥（新名）", "image/png", null, "https://cdn.example.com/a.png?sign=new", "subject"));

        assertFalse(ComicDramaPromptReferences.hasReferenceChanges(version, List.of(current)));
    }

    @Test
    void shouldEvaluateVideoStaleAcrossAllFourConditions() {
        ShotReferenceImage ref1 = new ShotReferenceImage(
                "assetVersion", "v1", "character", "m-v1",
                new AiTaskDtos.AiTaskMediaReference("v1", "陈钥", "image/png", "cos/v1.png", "https://cdn/v1.png?s=1", "subject"));
        ShotReferenceImage ref2 = new ShotReferenceImage(
                "assetVersion", "v2", "scene", "m-v2",
                new AiTaskDtos.AiTaskMediaReference("v2", "审讯室", "image/png", "cos/v2.png", "https://cdn/v2.png?s=1", "subject"));
        ComicDramaDtos.PromptVersion adopted = new ComicDramaDtos.PromptVersion(
                "pv-2", "s1", 2, "ai", "【视觉风格与约束】\n写实", new JSONObject(), "m", BigDecimal.ZERO, "adopted", OffsetDateTime.now());

        // 1. 新鲜视频（URL query 刷新不判定为过期）
        JSONArray freshRefs = ComicDramaPromptReferences.mapping(List.of(ref1));
        freshRefs.getJSONObject(0).put("url", "https://cdn/v1.png?s=old");
        ComicDramaDtos.MediaResult freshVideo = new ComicDramaDtos.MediaResult(
                "vid-1", "shot", "s1", "video", "t1",
                new JSONObject()
                        .fluentPut("videoGenerationMode", "image-to-video")
                        .fluentPut("referenceCount", 1)
                        .fluentPut("referenceImages", freshRefs)
                        .fluentPut("promptVersionId", "pv-2"),
                new JSONObject(), "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        assertFalse(ComicDramaPromptReferences.evaluateVideoStale(freshVideo, adopted, List.of(ref1)).stale());

        // 2. 四类过期条件同时触发
        ComicDramaDtos.MediaResult staleVideo = new ComicDramaDtos.MediaResult(
                "vid-2", "shot", "s1", "video", "t2",
                new JSONObject()
                        .fluentPut("videoGenerationMode", "text-to-video")
                        .fluentPut("referenceCount", 0)
                        .fluentPut("referenceImages", freshRefs)
                        .fluentPut("promptVersionId", "pv-1"),
                new JSONObject(), "needsUpdate", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        ComicDramaPromptReferences.VideoStaleEvaluation eval =
                ComicDramaPromptReferences.evaluateVideoStale(staleVideo, adopted, List.of(ref1, ref2));
        assertTrue(eval.stale());
        assertTrue(eval.reason().contains("上游设定已变更"));
        assertTrue(eval.reason().contains("已补齐参考图（旧视频为文生视频）"));
        assertTrue(eval.reason().contains("关联参考图已变更"));
        assertTrue(eval.reason().contains("最终提示词已更新"));
    }

    @Test
    void shouldHonorLegacyReferenceCountWhenModeAndReferenceImagesAreAbsent() {
        ShotReferenceImage ref1 = new ShotReferenceImage(
                "assetVersion", "v1", "character", "m-v1",
                new AiTaskDtos.AiTaskMediaReference("v1", "陈钥", "image/png", "cos/v1.png", "https://cdn/v1.png", "subject"));
        ShotReferenceImage ref2 = new ShotReferenceImage(
                "assetVersion", "v2", "scene", "m-v2",
                new AiTaskDtos.AiTaskMediaReference("v2", "审讯室", "image/png", "cos/v2.png", "https://cdn/v2.png", "subject"));

        ComicDramaDtos.MediaResult legacyTwoRefs = new ComicDramaDtos.MediaResult(
                "vid-legacy-2", "shot", "s1", "video", "t1",
                new JSONObject().fluentPut("referenceCount", 2),
                new JSONObject(), "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        assertFalse(ComicDramaPromptReferences.evaluateVideoStale(legacyTwoRefs, null, List.of(ref1, ref2)).stale());

        ComicDramaDtos.MediaResult legacyZeroRefs = new ComicDramaDtos.MediaResult(
                "vid-legacy-0", "shot", "s1", "video", "t2",
                new JSONObject().fluentPut("referenceCount", 0),
                new JSONObject(), "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        ComicDramaPromptReferences.VideoStaleEvaluation eval =
                ComicDramaPromptReferences.evaluateVideoStale(legacyZeroRefs, null, List.of(ref1, ref2));
        assertTrue(eval.stale());
        assertTrue(eval.reason().contains("已补齐参考图（旧视频为文生视频）"));
    }
}
