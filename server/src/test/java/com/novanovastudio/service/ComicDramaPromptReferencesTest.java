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
}
