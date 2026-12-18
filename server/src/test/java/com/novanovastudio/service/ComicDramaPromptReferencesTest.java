package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository.ShotReferenceImage;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 漫剧参考图片说明与稳定身份校验测试。
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-28 10:00
 */
class ComicDramaPromptReferencesTest {

    /** 验证多角色、场景、道具和首帧使用连续编号、前置插入及默认后缀清洗。 */
    @Test
    void shouldDescribeEveryReferenceInSubmissionOrder() {
        List<ShotReferenceImage> images = List.of(image("storyboard", "分镜画面", "frame", "frame.png", ""),
                image("character", "林青—日常装", "actor-one", "actor.png", ""),
                image("character", "陈钥-初始版本", "actor-two", "actor-two.png", ""),
                image("scene", "修复舱—默认外观", "garden", "garden.png", ""),
                image("prop", "折扇", "fan", "fan.png", ""));
        String schemeABody = """
                【视觉风格与约束】
                国漫写实 3D；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒（中景推镜）：@图片3（陈钥）在 @图片4 内苏醒。
                """.trim();
        JSONObject snapshot = ComicDramaPromptReferences.snapshot(schemeABody, images, new JSONObject());
        String expectedInstructions = "【参考资产】\n"
                + "@图片1 为分镜首帧与构图参考；"
                + "@图片2 为角色「林青—日常装」的外观与服装参考；"
                + "@图片3 为角色「陈钥」的外观与服装参考；"
                + "@图片4 为场景「修复舱」的背景与环境参考；"
                + "@图片5 为道具「折扇」的外观参考。";
        assertEquals(expectedInstructions, snapshot.getString("referenceInstructions"));
        assertEquals("""
                【视觉风格与约束】
                国漫写实 3D；画面纯净无字幕、无文字、无水印。

                %s

                【分镜时间轴（5秒）】
                0-5秒（中景推镜）：@图片3（陈钥）在 @图片4 内苏醒。
                """.formatted(expectedInstructions).trim(), ComicDramaPromptReferences.fullPrompt(snapshot));
        assertEquals(List.of(1, 2, 3, 4, 5), snapshot.getJSONArray("referenceImages").stream()
                .map(value -> ((JSONObject) value).getIntValue("imageNumber")).toList());
        assertDoesNotThrow(() -> ComicDramaPromptReferences.validate(version(JSON.parseObject(snapshot.toJSONString())), images, 1));

        // 无分镜时间轴标题的普通正文，参考资产前置拼接
        JSONObject plainSnapshot = ComicDramaPromptReferences.snapshot(" 正文 ", List.of(images.get(2)), new JSONObject());
        assertEquals("【参考资产】\n@图片1 为角色「陈钥」的外观与服装参考。\n\n正文",
                ComicDramaPromptReferences.fullPrompt(plainSnapshot));
    }

    /** 验证资产名清洗与重映射：移除默认版本后缀，并单遍互换/剔除行内 @图片N 引用。 */
    @Test
    void shouldCleanDefaultVersionNamesAndRemapInlineRefsSafely() {
        assertEquals("陈钥", ComicDramaPromptReferences.formatAssetDisplayName("陈钥", "初始版本"));
        assertEquals("修复舱", ComicDramaPromptReferences.formatAssetDisplayName("修复舱", "默认外观"));
        assertEquals("林青（日常装）", ComicDramaPromptReferences.formatAssetDisplayName("林青", "日常装"));
        assertEquals("陈钥", ComicDramaPromptReferences.cleanDisplayName("陈钥-初始版本"));
        assertEquals("林青—日常装", ComicDramaPromptReferences.cleanDisplayName("林青—日常装"));

        ShotReferenceImage frame = image("storyboard", "分镜画面", "frame", "frame.png", "");
        ShotReferenceImage actor = image("character", "陈钥-初始版本", "actor", "actor.png", "");
        ShotReferenceImage scene = image("scene", "修复舱-默认外观", "scene", "scene.png", "");
        var savedRefs = ComicDramaPromptReferences.mapping(List.of(frame, actor, scene));
        var imageTaskRefs = ComicDramaPromptReferences.mapping(List.of(scene, actor));

        String originalBody = "以 @图片1 为首帧，@图片2（陈钥）站在 @图片3 中，随后 @图片2 转身。";
        String remapped = ComicDramaPromptReferences.remapInlineImageRefs(originalBody, savedRefs, imageTaskRefs);
        assertEquals("以 分镜画面 为首帧，@图片2（陈钥）站在 @图片1 中，随后 @图片2 转身。", remapped);
    }

    /** 存储键相同且媒体身份相同时，签名地址刷新不应让提示词过期。 */
    @Test
    void shouldIgnoreSignedUrlRefreshButRejectMediaOrLocationChanges() {
        ShotReferenceImage original = image("character", "林青", "media", "actor.png", "https://example.test/old");
        ComicDramaDtos.PromptVersion version = version(ComicDramaPromptReferences.snapshot("正文", List.of(original), new JSONObject()));
        assertDoesNotThrow(() -> ComicDramaPromptReferences.validate(version,
                List.of(image("character", "林青", "media", "actor.png", "https://example.test/new")), 8));
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(version,
                List.of(image("character", "林青", "replacement", "actor.png", "")), 8));
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(version,
                List.of(image("character", "林青", "media", "replacement.png", "")), 8));
        ShotReferenceImage urlOnly = image("scene", "庭院", "garden", null, "https://example.test/old");
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(
                version(ComicDramaPromptReferences.snapshot("正文", List.of(urlOnly), new JSONObject())),
                List.of(image("scene", "庭院", "garden", null, "https://example.test/new")), 8));
    }

    /** 新增、删除、重排以及同数量换图均需要重新生成最终提示词。 */
    @Test
    void shouldRejectAllOrderedReferenceChanges() {
        ShotReferenceImage actor = image("character", "林青", "actor", "actor.png", "");
        ShotReferenceImage scene = image("scene", "庭院", "garden", "garden.png", "");
        ShotReferenceImage frame = image("storyboard", "分镜画面", "frame", "frame.png", "");
        ComicDramaDtos.PromptVersion version = version(ComicDramaPromptReferences.snapshot("正文", List.of(actor, scene), new JSONObject()));
        for (List<ShotReferenceImage> changed : List.of(List.of(actor), List.of(scene, actor),
                List.of(frame, actor, scene), List.of(actor, frame), List.<ShotReferenceImage>of())) {
            BusinessException error = assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(version, changed, 12));
            assertEquals("镜头12：参考图片已变化，请重新生成最终提示词", error.getMessage());
        }
    }

    /** 旧版只有无图任务可直接使用，文字资产不产生图片编号。 */
    @Test
    void shouldSupportTextOnlyVersionsAndRequireSnapshotForImages() {
        ComicDramaDtos.PromptVersion legacy = version(new JSONObject());
        assertDoesNotThrow(() -> ComicDramaPromptReferences.validate(legacy, List.of(), 1));
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(legacy,
                List.of(image("prop", "折扇", "fan", "fan.png", "")), 1));
        JSONObject snapshot = ComicDramaPromptReferences.snapshot("无图资产文字描述", List.of(), new JSONObject());
        assertEquals("无图资产文字描述", ComicDramaPromptReferences.fullPrompt(snapshot));
        assertTrue(snapshot.getJSONArray("referenceImages").isEmpty());
    }

    /** 构造指定媒体身份的参考图片。
     * @param type 资产类型
     * @param name 资产名称
     * @param mediaId 媒体身份
     * @param storageKey 存储键
     * @param url 图片地址
     * @return 参考图片
     */
    private static ShotReferenceImage image(String type, String name, String mediaId, String storageKey, String url) {
        return new ShotReferenceImage("storyboard".equals(type) ? "shot" : "assetVersion", name, type, mediaId,
                new AiTaskDtos.AiTaskMediaReference(mediaId, name, "image/png", storageKey, url, "subject"));
    }

    /** 构造绑定指定快照的提示词版本。
     * @param snapshot 来源快照
     * @return 测试提示词版本
     */
    private static ComicDramaDtos.PromptVersion version(JSONObject snapshot) {
        return new ComicDramaDtos.PromptVersion("prompt", "shot", 1, "ai", "正文", snapshot,
                "model", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
    }
}
