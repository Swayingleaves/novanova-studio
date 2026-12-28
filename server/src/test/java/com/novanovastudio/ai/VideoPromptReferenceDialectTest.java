package com.novanovastudio.ai;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * {@link VideoPromptReferenceDialect} 跨渠道参考图引用方言适配单元测试。
 */
class VideoPromptReferenceDialectTest {

    private static final String SAMPLE_PROMPT = """
            【视觉风格与约束】
            电影感写实风格。

            【参考资产】
            @图片1 为分镜首帧与构图参考；@图片2 为角色「陈钥」的外观与服装参考；@图片3 为场景「修复舱」的背景与环境参考。

            【分镜时间轴（5秒）】
            0-5秒（中景）：以 @图片1 为首帧，@图片2（陈钥）在 @图片3（修复舱）内醒来。

            【声音设计】
            低沉机械运转声。
            """;

    @Test
    void shouldAdaptKlingFirstFrameAndReferImageIndexes() {
        String adapted = VideoPromptReferenceDialect.adaptForKling(
                SAMPLE_PROMPT,
                List.of("first_frame", "subject", "subject"),
                VideoGenerationMode.IMAGE_TO_VIDEO,
                3);
        assertFalse(adapted.contains("【参考资产】"));
        assertTrue(adapted.contains("首帧画面"));
        assertTrue(adapted.contains("<<<image_1>>>（陈钥）"));
        assertTrue(adapted.contains("<<<image_2>>>（修复舱）"));
    }

    @Test
    void shouldDowngradeExtraRefsForSingleImageModel() {
        String adapted = VideoPromptReferenceDialect.adaptForSingleImageModel(SAMPLE_PROMPT, 1);
        assertTrue(adapted.contains("@图片1"));
        assertFalse(adapted.contains("@图片2"));
        assertFalse(adapted.contains("@图片3"));
        assertTrue(adapted.contains("陈钥"));
        assertTrue(adapted.contains("修复舱"));
    }

    @Test
    void shouldAdaptSeedanceDowngradedFirstFrameRole() {
        String adapted = VideoPromptReferenceDialect.adaptForSeedance(
                SAMPLE_PROMPT,
                List.of("first_frame", "subject"),
                List.of("reference_image", "reference_image"),
                VideoGenerationMode.IMAGE_TO_VIDEO);
        assertTrue(adapted.contains("分镜初始构图与场景参考"));
        assertTrue(adapted.contains("参考 @图片1 的初始构图"));
    }

    @Test
    void shouldStripLabelsAndHeaderForGenericModelAndSilentAudio() {
        String generic = VideoPromptReferenceDialect.adaptForGenericModel(SAMPLE_PROMPT);
        assertFalse(generic.contains("【参考资产】"));
        assertFalse(generic.contains("@图片"));
        assertTrue(generic.contains("陈钥"));

        String silent = VideoPromptReferenceDialect.stripSoundSectionIfSilent(generic, false);
        assertFalse(silent.contains("【声音设计】"));
    }
}
