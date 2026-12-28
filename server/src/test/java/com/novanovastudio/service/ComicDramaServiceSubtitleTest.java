package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.novanovastudio.dto.ComicDramaDtos;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 漫剧最终视频提示词字幕受控段同步与指令去重单元测试。
 */
class ComicDramaServiceSubtitleTest {

    private static ComicDramaDtos.Shot shotWithSubtitle(boolean includeSubtitles, String dialogue) {
        return new ComicDramaDtos.Shot(
                "s1", "ep-1", "sc-1", "剧本正文", 1, 0, BigDecimal.valueOf(5),
                "中景", "", "陈钥推开舱门", "缓缓推进", "推进", "冷色逆光",
                dialogue, "舱门摩擦声", "", includeSubtitles,
                "draft", List.of(), 0, null, null);
    }

    @Test
    void shouldKeepTimelineIntactWhenDisablingSubtitles() {
        String prompt = """
                【视觉风格与约束】
                3D国漫写实；画面无水印。

                【分镜时间轴（5秒）】
                0-5秒（中景缓推）：陈钥转头开口，画面底部居中同步显示清晰简洁的中文字幕「你好」。

                【声音设计】
                低沉男声。
                """;
        String synced = ComicDramaService.syncSubtitleInFinalPrompt(prompt, shotWithSubtitle(false, "陈钥：你好。"));
        assertTrue(synced.contains("0-5秒（中景缓推）：陈钥转头开口"));
        assertTrue(synced.contains("画面纯净无字幕、无文字、无水印"));
        assertFalse(synced.contains("【字幕约束】"));
    }

    @Test
    void shouldRefreshControlledSubtitleSectionWhenDialogueChanges() {
        String prompt = """
                【视觉风格与约束】
                3D国漫写实；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒（中景）：陈钥低声开口。

                【字幕约束】
                0-5秒台词时段，画面底部居中同步显示清晰简洁的中文字幕「旧台词」。

                【声音设计】
                低沉男声。
                """;
        String synced = ComicDramaService.syncSubtitleInFinalPrompt(prompt, shotWithSubtitle(true, "陈钥：新台词。"));
        assertFalse(synced.contains("旧台词"));
        assertTrue(synced.contains("新台词"));
        assertTrue(synced.contains("【字幕约束】"));
        assertTrue(synced.contains("画面无水印"));
    }

    @Test
    void shouldNotDuplicateVisualDescriptionInBuildComposeInstruction() {
        ComicDramaDtos.Shot shot = shotWithSubtitle(true, "陈钥：你来了。");
        String instruction = ComicDramaService.buildComposeInstruction(shot, "加强冷暖光反差", "refine");
        assertFalse(instruction.contains("陈钥推开舱门"));
        assertTrue(instruction.contains("加强冷暖光反差"));
        assertTrue(instruction.contains("局部精修模式"));
    }
}
