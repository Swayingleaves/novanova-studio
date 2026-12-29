package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * 统一单集写作上下文构造器单元测试：验证分层表演卡、免疫 ScriptDraftReferences 异常与原著引文优先筛选。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:30
 */
class EpisodeWritingContextBuilderTest {

    @Test
    void shouldUseDisplayOnlyRelationsAndPreviousEpisodeWithoutCrashingDraftReferences() {
        ScriptDtos.Character c1 = new ScriptDtos.Character("uuid-c1", "林知夏", "女主", "26", "设计师", "主角",
                "冷静锋利", "底线清晰", "查清真相", "", "失去弟弟", "", "黑色长发", "敲指节", "短句利落", "背景".repeat(500), "成长", 0);
        ScriptDtos.Character c2 = new ScriptDtos.Character("uuid-c2", "顾言", "男二", "30", "律师", "对手",
                "克制", "", "隐瞒", "", "", "", "金丝眼镜", "推镜框", "绵里藏针", "", "", 1);
        ScriptDtos.Character c3Outside = new ScriptDtos.Character("uuid-c3", "路人甲", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", 2);
        ScriptDtos.Location locPrevOnly = new ScriptDtos.Location("uuid-loc-prev", "旧码头", "", "", "夜", "雨", "阴冷", "铁链", "", 0);
        ScriptDtos.Location locCurr = new ScriptDtos.Location("uuid-loc-curr", "茶楼", "密谈", "", "日", "晴", "静谧", "青瓷杯", "", 1);

        ScriptDtos.CharacterRelation rel = new ScriptDtos.CharacterRelation(
                "rel-1", c1.id(), c2.id(), "宿敌", "bidirectional", "开端", "立场对立", "", 0);
        ScriptDtos.EpisodeSummary prevSum = new ScriptDtos.EpisodeSummary(
                "ep-1", 1, "旧码头", "摘要", "", "", "对峙", "神秘来电", "黑雨中摔碎手机", 90, "complete", 0);
        ScriptDtos.Scene prevScene = new ScriptDtos.Scene(
                "sc-prev", locPrevOnly.id(), 1, "码头追逐", "exterior", "夜", "逃脱", "", "", "", "",
                0, List.of(c1.id(), c3Outside.id()),
                List.of(new ScriptDtos.ScriptBlock("b1", "dialogue", c3Outside.id(), "别跑！", "original", "vo", "喘息", 0)));
        ScriptDtos.EpisodeDetail prevDetail = new ScriptDtos.EpisodeDetail(prevSum, List.of(prevScene));

        Map<String, Object> context = new LinkedHashMap<>();
        Map<String, Object> projectView = new LinkedHashMap<>();
        // 当前子集仅包含 c1 与 locCurr，故意不含 prevScene 出现的 c3Outside 和 locPrevOnly，
        // 验证纯展示 relation 与 previousEpisodeContext 绝不会炸穿 ScriptDraftReferences。
        projectView.put("characters", EpisodeWritingContextBuilder.buildCharacterViews(List.of(c1), Set.of(c1.id())));
        projectView.put("locations", EpisodeWritingContextBuilder.buildLocationViews(List.of(locCurr), Set.of(locCurr.id())));
        context.put("project", projectView);
        context.put("characterRelations", EpisodeWritingContextBuilder.buildDisplayRelations(
                List.of(rel), List.of(c1, c2, c3Outside), Set.of(c1.id())));
        context.put("previousEpisodeContext", EpisodeWritingContextBuilder.buildPreviousEpisodeContext(
                prevSum, prevDetail, List.of(c1, c2, c3Outside), List.of(locPrevOnly, locCurr)));

        ScriptDraftReferences refs = assertDoesNotThrow(() -> new ScriptDraftReferences(context));
        JSONObject sent = refs.context();
        assertEquals("character1", sent.getJSONObject("project").getJSONArray("characters").getJSONObject(0).getString("id"));
        assertTrue(sent.getJSONObject("project").getJSONArray("characters").getJSONObject(0).containsKey("speechStyle"));
        assertFalse(sent.getJSONArray("characterRelations").getJSONObject(0).containsKey("sourceCharacterId"));
        assertEquals("顾言", sent.getJSONArray("characterRelations").getJSONObject(0).getString("targetName"));
        String line = sent.getJSONObject("previousEpisodeContext").getJSONArray("endingScenes")
                .getJSONObject(0).getJSONArray("lines").getString(0);
        assertTrue(line.contains("VO") && line.contains("喘息"));
    }

    @Test
    void shouldPrioritizeDialogueQuotesInSourceExcerptsAndStripFactIds() {
        List<JSONObject> stripped = EpisodeWritingContextBuilder.stripFactIdsToShortRefs(
                List.of(JSONObject.of("id", "uuid-123", "name", "反转")));
        assertEquals("f1", stripped.getFirst().getString("factRef"));
        assertFalse(stripped.getFirst().containsKey("id"));

        Map<String, List<StoryBibleDtos.Evidence>> map = new LinkedHashMap<>();
        map.put("平淡", List.of(new StoryBibleDtos.Evidence("ev1", null, 0, 10, "那天天气很好。")));
        map.put("高潮", List.of(new StoryBibleDtos.Evidence("ev2", null, 50, 80, "她冷声道：“真相永远不会陪你演戏！”")));
        List<JSONObject> picked = EpisodeWritingContextBuilder.selectPrioritySourceExcerpts(map);
        assertEquals("高潮", picked.getFirst().getString("fact"));
    }
}
