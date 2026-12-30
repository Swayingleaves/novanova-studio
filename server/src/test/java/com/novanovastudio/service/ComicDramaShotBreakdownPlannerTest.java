package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.StoryboardDtos;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * {@link ComicDramaShotBreakdownPlanner} 资产归一去重与花字透传单元测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-30 16:45
 */
class ComicDramaShotBreakdownPlannerTest {

    @Test
    void shouldNormalizePropNamesByStrippingModifiersAndPossessives() {
        assertEquals("实验记录本", ComicDramaShotBreakdownPlanner.normalizePropName("翻开的实验记录本"));
        assertEquals("实验记录本", ComicDramaShotBreakdownPlanner.normalizePropName("桌上的 一本 实验记录本"));
        assertEquals("记录本", ComicDramaShotBreakdownPlanner.normalizePropName("陈钥的记录本"));
        assertEquals("实验记录本", ComicDramaShotBreakdownPlanner.normalizePropName("陈钥的沾血的实验记录本"));
        // 全角与空白归一
        assertEquals("实验记录本", ComicDramaShotBreakdownPlanner.normalizePropName("实 验　记录本"));
        // 剥离后不足2字时保留原形态，避免过度剥离
        assertEquals("一把刀", ComicDramaShotBreakdownPlanner.normalizePropName("一把刀"));
    }

    @Test
    void shouldDetectAndNormalizeSceneHeadingLikeNames() {
        assertTrue(ComicDramaShotBreakdownPlanner.isSceneHeadingLikeName("第1场 审讯室"));
        assertTrue(ComicDramaShotBreakdownPlanner.isSceneHeadingLikeName("场 2 走廊"));
        assertTrue(ComicDramaShotBreakdownPlanner.isSceneHeadingLikeName("1-2·夜"));
        assertTrue(ComicDramaShotBreakdownPlanner.isSceneHeadingLikeName("审讯室（内景·夜）"));
        assertFalse(ComicDramaShotBreakdownPlanner.isSceneHeadingLikeName("审讯室"));

        Map<String, String> scriptLocations = Map.of("地下审讯室", "loc-1", "档案库", "loc-2");
        assertEquals("地下审讯室", ComicDramaShotBreakdownPlanner.normalizeSceneLocationName(
                "第1场 地下审讯室（内景·夜）", "档案库", scriptLocations));
        assertEquals("档案库", ComicDramaShotBreakdownPlanner.normalizeSceneLocationName(
                "第3场 未知标题", "档案库", Map.of()));
    }

    @Test
    void shouldMergeNormalizedAssetsAndPreserveScreenTextCallout() {
        StoryboardDtos.GenerateStoryboardRequest dummyReq = new StoryboardDtos.GenerateStoryboardRequest(
                "剧本", "指令", "写实", "m1");
        ComicDramaShotBreakdownPlanner.SegmentPlan seg1 = new ComicDramaShotBreakdownPlanner.SegmentPlan(
                "ep-1", "sc-1", "摘录1", 1, dummyReq, "地下审讯室");
        ComicDramaShotBreakdownPlanner.SegmentPlan seg2 = new ComicDramaShotBreakdownPlanner.SegmentPlan(
                "ep-1", "sc-2", "摘录2", 1, dummyReq, "地下审讯室");
        ComicDramaShotBreakdownPlanner.BreakdownPlan plan = new ComicDramaShotBreakdownPlanner.BreakdownPlan(
                List.of(seg1, seg2), "汇总", "ep-1", "", "全文", 1L, "digest");

        StoryboardDtos.StoryboardAsset scene1 = new StoryboardDtos.StoryboardAsset("a1", "scene", "第1场 审讯室", "冷灰墙面");
        StoryboardDtos.StoryboardAsset prop1 = new StoryboardDtos.StoryboardAsset("p1", "prop", "翻开的实验记录本", "薄本");
        StoryboardDtos.StoryboardShot shot1 = new StoryboardDtos.StoryboardShot(
                "s1", 1, 5, "特写翻开的本子", "特写", "冷光", "", "", "固定", "",
                List.of("a1", "p1"), null, null, "实验编号：164");

        StoryboardDtos.StoryboardAsset scene2 = new StoryboardDtos.StoryboardAsset("a2", "scene", "地下审讯室", "冷灰墙面与铁门");
        StoryboardDtos.StoryboardAsset prop2 = new StoryboardDtos.StoryboardAsset("p2", "prop", "实验记录本", "泛黄硬壳实验记录本，红印清晰");
        StoryboardDtos.StoryboardShot shot2 = new StoryboardDtos.StoryboardShot(
                "s2", 1, 5, "特写记录本封面", "特写", "冷光", "", "", "固定", "",
                List.of("a2", "p2"), null, null, "");

        StoryboardAgentService.StoryboardSegmentsResult result = new StoryboardAgentService.StoryboardSegmentsResult(
                List.of(
                        new StoryboardDtos.GenerateStoryboardResponse(List.of(shot1), List.of(scene1, prop1), BigDecimal.ZERO),
                        new StoryboardDtos.GenerateStoryboardResponse(List.of(shot2), List.of(scene2, prop2), BigDecimal.ZERO)),
                BigDecimal.ZERO);

        JSONObject merged = ComicDramaShotBreakdownPlanner.mergeSegmentResults(plan, result, "short");
        JSONArray assets = merged.getJSONArray("assets");
        assertEquals(2, assets.size());
        JSONObject mergedScene = assets.getJSONObject(0);
        assertEquals("地下审讯室", mergedScene.getString("name"));
        assertEquals("冷灰墙面与铁门", mergedScene.getString("description"));
        JSONObject mergedProp = assets.getJSONObject(1);
        assertEquals("实验记录本", mergedProp.getString("name"));
        assertEquals("泛黄硬壳实验记录本，红印清晰", mergedProp.getString("description"));

        JSONArray shots = merged.getJSONArray("shots");
        assertEquals("实验编号：164", shots.getJSONObject(0).getString("screenTextCallout"));
        assertEquals(List.of("a1", "p1"), shots.getJSONObject(1).getJSONArray("assetIds").toJavaList(String.class));
    }
}
