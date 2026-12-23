package com.novanovastudio.service;

import com.novanovastudio.dto.StoryboardDtos;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 画布剧本全能创作核心逻辑单元测试（引用重排与紧凑网格布局）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 15:30
 */
class CanvasScriptCreationServiceTest {

    @Test
    void shouldRemapSubsetAssetImageTagsWithoutChainCollision() {
        StoryboardDtos.StoryboardShot shot = new StoryboardDtos.StoryboardShot(
                "s1", 1, 5, "镜头画面", "中景", "柔光", "", "", "推进", "",
                List.of("a3", "a2"));
        Map<String, Integer> sceneIndex = Map.of("a1", 1, "a2", 2, "a3", 3);

        String remapped = CanvasScriptCreationService.remapShotImageTags(
                "【参考资产】@图片3（陈建国）、@图片2（孙玉兰）\n0-5秒：@图片3看向@图片2",
                shot, sceneIndex);

        Assertions.assertEquals(
                "【参考资产】@图片1（陈建国）、@图片2（孙玉兰）\n0-5秒：@图片1看向@图片2",
                remapped);
    }

    @Test
    void shouldComputeCompactSceneRowHeightForVideoGrid() {
        // 4 个镜头以内只需 1 行，行高取场景/分镜规划最大值 440
        double singleRow = CanvasScriptCreationService.computeSceneRowHeight(4);
        Assertions.assertEquals(440.0, singleRow);

        // 5~8 个镜头需要 2 行视频（2 * 340 + 72 = 752）
        double twoRows = CanvasScriptCreationService.computeSceneRowHeight(5);
        Assertions.assertEquals(752.0, twoRows);

        // 9 个镜头需要 3 行视频（3 * 340 + 2 * 72 = 1164）
        double threeRows = CanvasScriptCreationService.computeSceneRowHeight(9);
        Assertions.assertEquals(1164.0, threeRows);
    }
}
