package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.ComicDramaDtos;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * {@link ComicDramaService} 视频路由与单镜邻镜上下文纯函数单元测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-30 16:45
 */
class ComicDramaServiceTest {

    @Test
    void shouldResolveShotVideoModeDeterministicallyAndRejectUnsupportedRefModels() {
        ComicDramaService.ResolvedVideoMode zeroRefs = ComicDramaService.resolveShotVideoMode(
                0, Set.of(VideoGenerationMode.TEXT_TO_VIDEO), 1);
        assertEquals(VideoGenerationMode.TEXT_TO_VIDEO, zeroRefs.mode());
        assertTrue(zeroRefs.warning().contains("文生视频"));

        assertThrows(BusinessException.class, () -> ComicDramaService.resolveShotVideoMode(
                0, Set.of(VideoGenerationMode.IMAGE_TO_VIDEO), 1));

        assertThrows(BusinessException.class, () -> ComicDramaService.resolveShotVideoMode(
                2, Set.of(VideoGenerationMode.TEXT_TO_VIDEO), 2));

        ComicDramaService.ResolvedVideoMode multiR2v = ComicDramaService.resolveShotVideoMode(
                3, Set.of(VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO), 3);
        assertEquals(VideoGenerationMode.REFERENCE_TO_VIDEO, multiR2v.mode());
        assertEquals("", multiR2v.warning());

        ComicDramaService.ResolvedVideoMode multiI2vAllowed = ComicDramaService.resolveShotVideoMode(
                4, Set.of(VideoGenerationMode.TEXT_TO_VIDEO, VideoGenerationMode.IMAGE_TO_VIDEO), 6, 6, 4);
        assertEquals(VideoGenerationMode.IMAGE_TO_VIDEO, multiI2vAllowed.mode());
        assertEquals("", multiI2vAllowed.warning());

        ComicDramaService.ResolvedVideoMode multiSingleOnly = ComicDramaService.resolveShotVideoMode(
                3, Set.of(VideoGenerationMode.IMAGE_TO_VIDEO), 1, 9, 4);
        assertEquals(VideoGenerationMode.IMAGE_TO_VIDEO, multiSingleOnly.mode());
        assertTrue(multiSingleOnly.warning().contains("单张参考图"));

        assertThrows(BusinessException.class, () -> ComicDramaService.resolveShotVideoMode(
                7, Set.of(VideoGenerationMode.IMAGE_TO_VIDEO), 6, 6, 4));

        assertThrows(BusinessException.class, () -> ComicDramaService.resolveShotVideoMode(
                10, Set.of(VideoGenerationMode.REFERENCE_TO_VIDEO), 9, 9, 4));

        ComicDramaService.ResolvedVideoMode singleRef = ComicDramaService.resolveShotVideoMode(
                1, Set.of(VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO), 5);
        assertEquals(VideoGenerationMode.IMAGE_TO_VIDEO, singleRef.mode());

        ComicDramaService.ResolvedVideoMode singleRefR2vOnly = ComicDramaService.resolveShotVideoMode(
                1, Set.of(VideoGenerationMode.REFERENCE_TO_VIDEO), 6);
        assertEquals(VideoGenerationMode.REFERENCE_TO_VIDEO, singleRefR2vOnly.mode());
    }

    @Test
    void shouldBuildAdjacentContextWithSameAndCrossSceneMarkersAndCapLength() {
        ComicDramaDtos.Shot prev = new ComicDramaDtos.Shot(
                "s1", "ep1", "sc1", "", 1, 0, BigDecimal.valueOf(5),
                "近景", "", "陈钥推开玻璃门" + "A".repeat(150), "起身前行",
                "缓推", "冷青顶光", "陈钥：有人吗？", "", "", false, "draft",
                List.of(), 0L, null, null, "门牌：B2");
        ComicDramaDtos.Shot current = new ComicDramaDtos.Shot(
                "s2", "ep1", "sc1", "", 2, 1, BigDecimal.valueOf(5),
                "中景", "", "陈钥停下脚步", "",
                "固定", "冷光", "", "", "", false, "draft",
                List.of(), 0L, null, null, "");
        ComicDramaDtos.Shot next = new ComicDramaDtos.Shot(
                "s3", "ep1", "sc2", "", 3, 2, BigDecimal.valueOf(5),
                "全景", "", "走廊尽头红灯闪烁", "",
                "拉远", "暗红频闪", "旁白：倒计时开始", "", "", false, "draft",
                List.of(), 0L, null, null, "00:30");

        String ctx = ComicDramaService.buildAdjacentContext(current, List.of(prev, current, next));
        assertNotNull(ctx);
        assertTrue(ctx.contains("【同场衔接】上一镜 #1"));
        assertTrue(ctx.contains("动作：起身前行"));
        assertTrue(ctx.contains("对白/OS：陈钥：有人吗？"));
        assertTrue(ctx.contains("花字：门牌：B2"));
        assertTrue(ctx.contains("【跨场切换】下一镜 #3"));
        assertTrue(ctx.length() <= 1800);
    }
}
