package com.novanovastudio.service;

import com.novanovastudio.dto.StoryboardDtos;
import java.util.ArrayList;
import java.util.LinkedHashMap;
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
    void shouldComputeSceneRowHeightCappedAtFourVerticalRows() {
        // 1 个镜头时最小行高取场景/分镜规划最大值 440
        Assertions.assertEquals(440.0, CanvasScriptCreationService.computeSceneRowHeight(1));

        // 4 个镜头竖排：4 * 320 + 3 * 64 = 1472
        Assertions.assertEquals(1472.0, CanvasScriptCreationService.computeSceneRowHeight(4));

        // 超过 4 个镜头换列成 4×2 / 4×3，不再继续拉高
        Assertions.assertEquals(1472.0, CanvasScriptCreationService.computeSceneRowHeight(5));
        Assertions.assertEquals(1472.0, CanvasScriptCreationService.computeSceneRowHeight(8));
        Assertions.assertEquals(1472.0, CanvasScriptCreationService.computeSceneRowHeight(9));
    }

    @Test
    void shouldComputeSceneBlockWidthForFourByNWrappingColumns() {
        // 1~4 个镜头：场次(460) + 140 + 分镜规划(540) + 140 + 1列视频(500) = 1780
        Assertions.assertEquals(1780.0, CanvasScriptCreationService.computeSceneBlockWidth(1));
        Assertions.assertEquals(1780.0, CanvasScriptCreationService.computeSceneBlockWidth(4));

        // 5~8 个镜头（4×2）：再增加 1 列视频(500) + 列间距(48) = 2328
        Assertions.assertEquals(2328.0, CanvasScriptCreationService.computeSceneBlockWidth(5));
        Assertions.assertEquals(2328.0, CanvasScriptCreationService.computeSceneBlockWidth(8));

        // 9~12 个镜头（4×3）：再增加 1 列视频(500) + 列间距(48) = 2876
        Assertions.assertEquals(2876.0, CanvasScriptCreationService.computeSceneBlockWidth(9));
    }

    @Test
    void shouldWrapVerticalOffsetsIntoFourByTwoGrid() {
        double[] row0 = CanvasScriptCreationService.computeVerticalWrapOffset(0, 4, 500, 320, 48, 64);
        double[] row3 = CanvasScriptCreationService.computeVerticalWrapOffset(3, 4, 500, 320, 48, 64);
        double[] col1Row0 = CanvasScriptCreationService.computeVerticalWrapOffset(4, 4, 500, 320, 48, 64);
        double[] col1Row3 = CanvasScriptCreationService.computeVerticalWrapOffset(7, 4, 500, 320, 48, 64);

        Assertions.assertArrayEquals(new double[]{0.0, 0.0}, row0);
        Assertions.assertArrayEquals(new double[]{0.0, 1152.0}, row3);
        Assertions.assertArrayEquals(new double[]{548.0, 0.0}, col1Row0);
        Assertions.assertArrayEquals(new double[]{548.0, 1152.0}, col1Row3);
    }

    @Test
    void shouldExposeDedicatedAssetZoneTitlesAndThemeColors() {
        Assertions.assertEquals("人物资产", CanvasScriptCreationService.assetZoneTitle("character"));
        Assertions.assertEquals("场景资产", CanvasScriptCreationService.assetZoneTitle("scene"));
        Assertions.assertEquals("道具资产", CanvasScriptCreationService.assetZoneTitle("prop"));
        Assertions.assertTrue(CanvasScriptCreationService.assetZoneColor("character").contains("var(--studio-info)"));
        Assertions.assertTrue(CanvasScriptCreationService.assetZoneColor("scene").contains("var(--studio-success)"));
        Assertions.assertTrue(CanvasScriptCreationService.assetZoneColor("prop").contains("var(--studio-warning)"));
        Assertions.assertEquals("16:9", CanvasScriptCreationService.defaultAssetSize("character"));
        Assertions.assertEquals("16:9", CanvasScriptCreationService.defaultAssetSize("scene"));
        Assertions.assertEquals("16:9", CanvasScriptCreationService.defaultAssetSize("prop"));
    }

    @Test
    void shouldDetectEpisodeNodeAndReuseDownstreamScenesWithoutCallingLlm() {
        CanvasScriptParserService parser = new CanvasScriptParserService(
                new ScriptSourceParser(), new ScriptDirectImportParser());
        CanvasScriptCreationService service = new CanvasScriptCreationService(parser, null, null, null);

        Map<String, Object> scriptNode = node("script-1", "script", "《岁华老酱坊》", Map.of(
                "markdown", "# 《岁华老酱坊》\n\n## 人物小传\n### 陈建国\n- 人物设定：岁华酱坊大儿子\n\n## 分集剧本\n第1集 《滚烫的酱粑》\n场1 外景 街头 日\n陈建国推着轮椅。"),
                0, 0, 760, 460);
        Map<String, Object> epNode = node("ep-1", "text", "第1集 · 《滚烫的酱粑》", Map.of(
                "text", "# 《滚烫的酱粑》\n\n包含场次：4 场"),
                900, 0, 420, 300);
        List<Map<String, Object>> nodes = new ArrayList<>(List.of(scriptNode, epNode));
        List<Map<String, Object>> conns = new ArrayList<>(List.of(conn("script-1", "ep-1")));
        for (int i = 1; i <= 4; i++) {
            String scId = "scene-" + i;
            nodes.add(node(scId, "text", "场" + i + " · 场景" + i, Map.of(
                    "text", "## 场" + i + " 场景" + i + "\n\n陈建国站在门前。"),
                    1500, (i - 1) * 400, 460, 340));
            conns.add(conn("ep-1", scId));
        }
        nodes.add(node("img-char-1", "image", "【角色】陈建国", Map.of(), 900, -500, 400, 225));
        nodes.add(bgNode("bg-char", "人物资产", List.of("img-char-1"), 856, -588, 488, 357));

        Map<String, Object> snapshot = Map.of("nodes", nodes, "connections", conns);
        Map<String, Object> result = service.parseScriptNodeStructure(1L, "req-1", epNode, snapshot, null).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("episode", result.get("nodeRole"));
        Assertions.assertEquals(false, result.get("needsEpisodeSelection"));
        Assertions.assertEquals(1, result.get("episodeCount"));
        Assertions.assertEquals(4, result.get("sceneCount"));
        @SuppressWarnings("unchecked")
        Map<String, Object> progress = (Map<String, Object>) result.get("existingCanvasProgress");
        Assertions.assertEquals(1, progress.get("existingEpisodeCount"));
        Assertions.assertEquals(4, progress.get("existingSceneCount"));
        Assertions.assertEquals(0, progress.get("existingStoryboardCount"));
        Assertions.assertEquals(4, progress.get("pendingSceneCount"));
        Assertions.assertEquals(1, progress.get("existingAssetImageCount"));
    }

    @Test
    void shouldSkipAlreadyCompletedEpisodeWithoutCreatingDuplicateNodes() {
        CanvasScriptParserService parser = new CanvasScriptParserService(
                new ScriptSourceParser(), new ScriptDirectImportParser());
        CanvasScriptCreationService service = new CanvasScriptCreationService(parser, null, null, null);

        Map<String, Object> epNode = node("ep-1", "text", "第1集 · 《滚烫的酱粑》", Map.of(
                "text", "# 《滚烫的酱粑》\n\n包含场次：4 场"),
                900, 0, 420, 300);
        List<Map<String, Object>> nodes = new ArrayList<>(List.of(epNode));
        List<Map<String, Object>> conns = new ArrayList<>();
        for (int i = 1; i <= 4; i++) {
            String scId = "scene-" + i;
            String bdId = "board-" + i;
            String vidId = "video-" + i;
            nodes.add(node(scId, "text", "场" + i + " · 场景" + i, Map.of(
                    "text", "## 场" + i + " 场景" + i + "\n\n剧情正文"),
                    1500, (i - 1) * 400, 460, 340));
            nodes.add(node(bdId, "text", "分镜规划 · 场" + i, Map.of("text", "共 1 个镜头"),
                    2100, (i - 1) * 400, 540, 440));
            nodes.add(node(vidId, "video", "镜" + i + " · 场" + i, Map.of(),
                    2780, (i - 1) * 400, 500, 320));
            conns.add(conn("ep-1", scId));
            conns.add(conn(scId, bdId));
            conns.add(conn(bdId, vidId));
        }
        nodes.add(node("img-char-1", "image", "【角色】陈建国", Map.of(), 900, -500, 400, 225));

        Map<String, Object> snapshot = Map.of("nodes", nodes, "connections", conns);
        Map<String, Object> result = service.runOmnipotentCreation(
                1L, "sess-1", "req-2", epNode, snapshot, List.of(), "16:9", "电影感", 5, null, null).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals(true, result.get("alreadyCompleted"));
        Assertions.assertEquals(0, result.get("createdEpisodeCount"));
        Assertions.assertEquals(0, result.get("createdSceneCount"));
        Assertions.assertEquals(0, result.get("createdStoryboardNodeCount"));
        Assertions.assertEquals(0, result.get("createdVideoNodeCount"));
        Assertions.assertEquals(1, result.get("reusedEpisodeCount"));
        Assertions.assertEquals(4, result.get("reusedSceneCount"));
        Assertions.assertEquals(4, result.get("reusedStoryboardNodeCount"));
        Assertions.assertEquals(4, result.get("reusedVideoNodeCount"));
        Assertions.assertEquals(1, result.get("reusedAssetImageNodeCount"));
        Assertions.assertEquals(false, result.get("canvasApplied"));
    }

    @Test
    void shouldDetectSceneNodeRoleAndFindExistingAssetsAndBoards() {
        Map<String, Object> scriptNode = node("script-1", "script", "测试剧本", Map.of("markdown", "正文"), 0, 0, 760, 460);
        Map<String, Object> epNode = node("ep-1", "text", "第1集 · 开篇", Map.of("text", "包含场次：1 场"), 900, 0, 420, 300);
        Map<String, Object> scNode = node("scene-1", "text", "场1 · 大门外", Map.of("text", "## 场1 大门外\n\n动作"), 1500, 0, 460, 340);
        Map<String, Object> imgChar = node("img-1", "image", "【角色】林招娣", Map.of(), 900, -500, 400, 225);
        Map<String, Object> imgProp = node("img-2", "image", "【道具】老酱缸", Map.of(), 1400, -500, 400, 225);
        Map<String, Object> bgChar = bgNode("bg-1", "人物资产", List.of("img-1"), 856, -588, 488, 357);
        Map<String, Object> bgProp = bgNode("bg-2", "道具资产", List.of("img-2"), 1356, -588, 488, 357);

        Map<String, Object> snapshot = Map.of(
                "nodes", List.of(scriptNode, epNode, scNode, imgChar, imgProp, bgChar, bgProp),
                "connections", List.of(conn("script-1", "ep-1"), conn("ep-1", "scene-1")));
        CanvasScriptCreationService.ExistingCanvasIndex index =
                CanvasScriptCreationService.ExistingCanvasIndex.fromSnapshot(snapshot);

        Assertions.assertEquals("script", index.detectSourceRole(scriptNode));
        Assertions.assertEquals("episode", index.detectSourceRole(epNode));
        Assertions.assertEquals("scene", index.detectSourceRole(scNode));
        Assertions.assertEquals("script-1", index.findAncestorScriptNode("scene-1").get("id"));
        Assertions.assertEquals(2, index.findExistingAssetNodesByKey().size());
        Assertions.assertEquals("img-1", index.findExistingAssetNodesByKey().get("character\u0000林招娣").get("id"));
        Assertions.assertEquals("img-2", index.findExistingAssetNodesByKey().get("prop\u0000老酱缸").get("id"));
        Assertions.assertEquals("bg-1", index.findExistingAssetBoardsByKind().get("character").get("id"));
        Assertions.assertEquals("bg-2", index.findExistingAssetBoardsByKind().get("prop").get("id"));
    }

    @Test
    void shouldAttachReferenceAssetsSectionBeforeTimelineLikeComicDrama() {
        List<StoryboardDtos.StoryboardAsset> assets = List.of(
                new StoryboardDtos.StoryboardAsset("a1", "character", "陈建国", "大儿子"),
                new StoryboardDtos.StoryboardAsset("a2", "scene", "酱坊院内", "老式院落"),
                new StoryboardDtos.StoryboardAsset("a3", "prop", "百年酱粑", "古法酱料"));
        String body = """
                【视觉风格与约束】
                电影感写实风格，画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒：@图片1在@图片2内抱起@图片3。""";

        String enriched = CanvasScriptCreationService.attachReferenceAssetsSection(body, assets);
        String expected = """
                【视觉风格与约束】
                电影感写实风格，画面纯净无字幕、无文字、无水印。

                【参考资产】
                @图片1 为角色「陈建国」的外观与服装参考；@图片2 为场景「酱坊院内」的背景与环境参考；@图片3 为道具「百年酱粑」的外观参考。

                【分镜时间轴（5秒）】
                0-5秒：@图片1在@图片2内抱起@图片3。""";

        Assertions.assertEquals(expected, enriched);
        // 幂等：已含【参考资产】时不重复插入
        Assertions.assertEquals(expected, CanvasScriptCreationService.attachReferenceAssetsSection(enriched, assets));
    }

    @Test
    void shouldBuildDetailedShotComposeInstruction() {
        StoryboardDtos.StoryboardShot shot = new StoryboardDtos.StoryboardShot(
                "s1", 1, 5, "陈建国推开院门", "中景", "黄昏逆光", "爹，我回来了", "木门吱呀声", "缓推", "",
                List.of("a1"));

        String instruction = CanvasScriptCreationService.buildShotComposeInstruction(shot);

        Assertions.assertTrue(instruction.contains("陈建国推开院门"));
        Assertions.assertTrue(instruction.contains("景别：中景"));
        Assertions.assertTrue(instruction.contains("运镜：缓推"));
        Assertions.assertTrue(instruction.contains("对白：爹，我回来了"));
        Assertions.assertTrue(instruction.contains("音效：木门吱呀声"));
        Assertions.assertTrue(instruction.contains("画面纯净无字幕、无文字、无水印"));
    }

    @Test
    void shouldAvoidOverlapWhenExistingAssetBoardOccupiesRightOfScriptNode() {
        Map<String, Object> scriptNode = node("script-1", "script", "《岁华老酱坊》", Map.of(), 0, 0, 760, 460);
        // 模拟旧版放在右侧下方的巨大人物资产背景板（y = 0..3300）
        Map<String, Object> bigCharBoard = bgNode("bg-char", "人物资产", List.of(), 900, 0, 1820, 3300);
        // 模拟位于上方资产带的已有背景板（y = -600..-160）
        Map<String, Object> upperSceneBoard = bgNode("bg-scene", "场景资产", List.of(), 900, -600, 1820, 440);

        Map<String, Object> snapshot = Map.of(
                "nodes", List.of(scriptNode, bigCharBoard, upperSceneBoard),
                "connections", List.of());
        CanvasScriptCreationService.ExistingCanvasIndex index =
                CanvasScriptCreationService.ExistingCanvasIndex.fromSnapshot(snapshot);

        // 分集树块必须自动避让到巨大人物资产背景板下方（3300 + 140 = 3440）
        double clearY = index.findClearStartY(900, 3800, 0, 1600, 140,
                java.util.Set.of("script-1"), List.of());
        Assertions.assertEquals(3440.0, clearY);

        // 上方资产带新建板必须自动避让到已有场景资产背景板右侧（900 + 1820 + 96 = 2816）
        double clearX = index.findClearStartX(900, 1000, -600, -160, 96,
                java.util.Set.of(), List.of());
        Assertions.assertEquals(2816.0, clearX);
    }

    private static Map<String, Object> node(String id, String kind, String title, Map<String, Object> content,
                                            double x, double y, double w, double h) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("kind", kind);
        m.put("title", title);
        m.put("content", content);
        m.put("frame", Map.of("position", Map.of("x", x, "y", y), "width", w, "height", h));
        return m;
    }

    private static Map<String, Object> bgNode(String id, String title, List<String> memberIds,
                                              double x, double y, double w, double h) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("kind", "background");
        m.put("title", title);
        m.put("memberNodeIds", memberIds);
        m.put("frame", Map.of("position", Map.of("x", x, "y", y), "width", w, "height", h));
        return m;
    }

    private static Map<String, Object> conn(String sourceId, String targetId) {
        return Map.of("source", Map.of("nodeId", sourceId), "target", Map.of("nodeId", targetId));
    }
}
