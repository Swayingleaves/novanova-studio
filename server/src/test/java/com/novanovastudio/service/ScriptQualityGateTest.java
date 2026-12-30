package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 剧本三维分级规则质量门禁测试：致命硬伤触发重试，软性工艺建议不触发重试，微剧与压缩动作豁免防误杀。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:30
 */
class ScriptQualityGateTest {

    @Test
    void shouldRequireRetryForSevereOutlineOrMissingActionInFullEpisode() {
        ScriptDtos.EpisodeSummary ep = new ScriptDtos.EpisodeSummary("ep1", 1, "第1集", "", "", "", "", "", "", 90, "draft", 0);
        ScriptDtos.Scene sc1 = new ScriptDtos.Scene("s1", "", 1, "场1", "interior", "夜", "冲突", "", "", "", "", 0,
                List.of("c1"), List.of(new ScriptDtos.ScriptBlock("b1", "dialogue", "c1", "滚！", "original", 0)));
        ScriptDtos.Scene sc2 = new ScriptDtos.Scene("s2", "", 2, "场2", "interior", "夜", "转折", "", "", "", "", 1,
                List.of("c1"), List.of(new ScriptDtos.ScriptBlock("b2", "dialogue", "c1", "你敢？", "original", 0)));
        JSONObject draft = JSON.parseObject(JSON.toJSONString(new ScriptDtos.EpisodeDetail(ep, List.of(sc1, sc2))));

        ScriptQualityGate.Report report = ScriptQualityGate.inspect(draft, "episodeDraft", "episode", "comicDrama", 90);
        assertTrue(report.requiresRetry());
        assertTrue(report.hardIssues().stream().anyMatch(msg -> msg.contains("大纲感")));
        assertTrue(report.hardIssues().stream().anyMatch(msg -> msg.contains("action")));
    }

    @Test
    void shouldEmitWarningsOnlyWithoutRetryForClichesOrTalkingHeadAndExemptCondense() {
        ScriptDtos.EpisodeSummary ep = new ScriptDtos.EpisodeSummary("ep1", 1, "第1集", "", "", "", "", "", "", 30, "draft", 0);
        ScriptDtos.Scene sc = new ScriptDtos.Scene("s1", "", 1, "场1", "interior", "日", "对峙", "", "", "", "", 0,
                List.of("c1", "c2", "c3", "c4", "c5", "c6"),
                List.of(
                        new ScriptDtos.ScriptBlock("b1", "action", "", "他五味杂陈，眼中闪过一丝寒光，空气仿佛凝固。", "original", 0),
                        new ScriptDtos.ScriptBlock("b2", "dialogue", "c1", "说吧，你到底是谁派来的？".repeat(2), "original", 1),
                        new ScriptDtos.ScriptBlock("b3", "dialogue", "c2", "我谁也不是。", "original", 2),
                        new ScriptDtos.ScriptBlock("b4", "dialogue", "c3", "你撒谎！", "original", 3)));
        JSONObject draft = JSON.parseObject(JSON.toJSONString(new ScriptDtos.EpisodeDetail(ep, List.of(sc))));

        ScriptQualityGate.Report report = ScriptQualityGate.inspect(draft, "episodeDraft", "episode", "comicDrama", 30);
        assertFalse(report.requiresRetry(), "软性套话、站桩与人数建议绝不应触发二次重试");
        assertTrue(report.warnings().stream().anyMatch(msg -> msg.contains("站桩")));
        assertTrue(report.warnings().stream().anyMatch(msg -> msg.contains("抽象套话")));
        assertTrue(report.warnings().stream().anyMatch(msg -> msg.contains("崩脸")));

        // condense 动作豁免体量下限硬拦截
        ScriptQualityGate.Report condenseReport = ScriptQualityGate.inspect(draft, "condense", "episode", "comicDrama", 180);
        assertFalse(condenseReport.requiresRetry());
    }
}
