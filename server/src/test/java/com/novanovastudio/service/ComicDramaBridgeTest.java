package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 剧本↔漫剧零损耗桥接核心函数单元测试：验证外观继承、版本独立性、摘录隔离、作用域指纹与摘要过期检测。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:30
 */
class ComicDramaBridgeTest {

    @Test
    void shouldInheritScriptVisualDescriptionsAndDeriveOrientation() {
        ScriptDtos.Character ch = new ScriptDtos.Character("c1", "林知夏", "女主", "26", "设计师", "主角",
                "冷静", "", "", "", "", "", "高马尾，黑色风衣", "轻敲指节", "短句利落", "绝不混入背景故事", "", 0);
        String charDesc = ComicDramaService.buildCharacterVisualDescription(ch, "盲抽描述");
        assertTrue(charDesc.contains("高马尾，黑色风衣") && charDesc.contains("轻敲指节"));
        assertFalse(charDesc.contains("绝不混入背景故事"));
        assertFalse(charDesc.contains("盲抽描述"));

        ScriptDtos.Location loc = new ScriptDtos.Location("l1", "茶楼", "密谈场所", "", "夜", "小雨", "暖黄昏暗", "茶具", "", 0);
        String locDesc = ComicDramaService.buildLocationVisualDescription(loc, "盲抽地点");
        assertTrue(locDesc.contains("密谈场所") && locDesc.contains("暖黄昏暗") && locDesc.contains("茶具"));

        assertEquals("landscape", ComicDramaService.deriveOrientation("16:9"));
        assertEquals("portrait", ComicDramaService.deriveOrientation("9:16"));
        assertEquals("square", ComicDramaService.deriveOrientation("1:1"));

        ComicDramaDtos.Asset asset = new ComicDramaDtos.Asset("a1", "character", "c1", "林知夏", "日常白衬衫", null, "active", 0, null, null);
        ComicDramaDtos.AssetVersion variant = new ComicDramaDtos.AssetVersion("v1", "a1", "战损版", "costume", "撕裂黑衣，脸颊擦伤", List.of(), null, "active", 0, null, null);
        ComicDramaDtos.AssetVersion blank = new ComicDramaDtos.AssetVersion("v2", "a1", "默认", "default", "", List.of(), null, "active", 0, null, null);
        assertEquals("撕裂黑衣，脸颊擦伤", ComicDramaService.effectiveAppearanceDescription(asset, variant));
        assertEquals("日常白衬衫", ComicDramaService.effectiveAppearanceDescription(asset, blank));
    }

    @Test
    void shouldSeparateCleanExcerptFromEnhancedPromptAndDetectScopeDigestChanges() {
        ComicDramaRepository.SceneGenerationSource s1 = new ComicDramaRepository.SceneGenerationSource(
                "ep1", 1, 90, "sc1", 1, "茶楼相遇", "茶楼", "interior", "夜",
                "林知夏（OS·压低声音）：他果然来了。", "他果然来了。", "", "国漫3D", 90, 1L,
                "建立敌我关系", "", "", "", "", "闪电照亮茶杯", "摔杯", "黑衣人推门",
                "冷寂压抑", "暴雨", "青瓷杯", "9:16", "民国", "上海", "冷峻悬疑", "林知夏（黑衣）", "c1|林知夏|黑衣");
        ComicDramaDtos.GenerateShotDraftRequest req = new ComicDramaDtos.GenerateShotDraftRequest(
                "proj1", "ep1", null, 4, "紧凑", "", "short", "model", true);

        ComicDramaShotBreakdownPlanner.BreakdownPlan plan = ComicDramaShotBreakdownPlanner.buildPlan(List.of(s1), req);
        String cleanExcerpt = plan.segments().getFirst().scriptExcerpt();
        String agentInput = plan.segments().getFirst().agentRequest().scriptContent();
        assertFalse(cleanExcerpt.contains("民国"), "纯净落库摘录不得混入世界观参考头");
        assertTrue(agentInput.contains("剧情与视觉设定参考") && agentInput.contains("闪电照亮茶杯") && agentInput.contains("林知夏（黑衣）"));

        String digestA = ComicDramaShotBreakdownPlanner.computeScopeDigest("episode", "ep1", List.of(s1));
        ComicDramaRepository.SceneGenerationSource s1Changed = s1.withCharacters("林知夏（白衣）", "c1|林知夏|白衣");
        String digestB = ComicDramaShotBreakdownPlanner.computeScopeDigest("episode", "ep1", List.of(s1Changed));
        assertNotEquals(digestA, digestB);
    }

    @Test
    void shouldChangePromptInputDigestWhenAssetDescriptionChanges() {
        ComicDramaDtos.Shot shot = new ComicDramaDtos.Shot(
                "sh1", "ep1", "sc1", "原文", 1, 0, BigDecimal.valueOf(5), "近景", "居中",
                "画面", "动作", "推镜", "冷光", "", "", "", false, "active", List.of("v1"), 0, null, null);
        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 10, 90, 900, "portrait", "9:16", "国漫3D", "民国", "抖音", "短剧");
        StoryboardDtos.StoryboardAsset a1 = new StoryboardDtos.StoryboardAsset("v1", "character", "林知夏", "黑衣");
        StoryboardDtos.StoryboardAsset a2 = new StoryboardDtos.StoryboardAsset("v1", "character", "林知夏", "白衣战损");
        String d1 = ComicDramaPromptReferences.computeInputDigest(shot, settings, List.of(a1), List.of());
        String d2 = ComicDramaPromptReferences.computeInputDigest(shot, settings, List.of(a2), List.of());
        assertNotEquals(d1, d2);
    }
}
