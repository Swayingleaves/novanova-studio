package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.novanovastudio.dto.ScriptDirectImportDtos.AiTagSegment;
import com.novanovastudio.dto.ScriptDirectImportDtos.BlockDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.EpisodeDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.Preview;
import com.novanovastudio.dto.ScriptDirectImportDtos.SceneDraft;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 剧本免改编直导规则解析器与 AI 行级标签逐字回填测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
class ScriptDirectImportParserTest {

    private final ScriptDirectImportParser parser = new ScriptDirectImportParser();

    /** 验证中文短剧格式、头部信息、人物小传、OS/VO 归类及旁白转场解析。 */
    @Test
    void parsesChineseShortDramaAndPreservesOsMarkerAsDialogue() {
        String script = """
                # 剧名：雨夜回声
                一句话梗概：失忆调音师在雨夜重返旧琴房寻找真相。
                题材：悬疑
                故事梗概：暴雨夜，旧琴房传出二十年前的旋律。
                林知夏回到家乡，一步步揭开失踪案。
                人物表：
                林知夏（女，28岁，调音师）：冷静克制，听力敏锐。
                周启明（男，35岁，律师）：温和谨慎。

                ## 第1集 重返琴房
                1-1 夜 内 咖啡馆
                出场人物：林知夏、周启明
                △ 窗外暴雨倾盆，林知夏指尖轻敲杯壁。
                林知夏（轻声）：你迟到了十分钟。
                林知夏（OS）：他袖口的雨痕是新的。
                旁白：雨声吞没了两人的沉默。
                【闪回】
                这是一句没有明确格式的散文描写。
                """;

        Preview preview = parser.parse("doc-1", "proj-1", "雨夜回声.md", "默认标题", script, 0);

        assertEquals("雨夜回声", preview.header().title());
        assertEquals("失忆调音师在雨夜重返旧琴房寻找真相。", preview.header().logline());
        assertEquals("悬疑", preview.header().genre());
        assertTrue(preview.header().synopsis().contains("林知夏回到家乡"));
        assertEquals(2, preview.characters().size());
        assertEquals("28岁", preview.characters().getFirst().age());
        assertEquals(1, preview.locations().size());
        assertEquals("咖啡馆", preview.locations().getFirst().name());
        assertEquals(1, preview.episodes().size());

        EpisodeDraft ep = preview.episodes().getFirst();
        assertEquals(1, ep.episodeNumber());
        assertEquals("重返琴房", ep.title());
        assertEquals(1, ep.scenes().size());
        SceneDraft sc = ep.scenes().getFirst();
        assertEquals("interior", sc.interiorExterior());
        assertEquals("夜", sc.timeDescription());
        assertEquals(2, sc.characterIds().size());
        assertEquals(6, sc.blocks().size());

        assertEquals("action", sc.blocks().get(0).blockType());
        assertEquals("窗外暴雨倾盆，林知夏指尖轻敲杯壁。", sc.blocks().get(0).content());
        assertFalse(sc.blocks().get(0).needsReview());

        assertEquals("dialogue", sc.blocks().get(1).blockType());
        assertEquals("（轻声）你迟到了十分钟。", sc.blocks().get(1).content());
        assertEquals("林知夏", sc.blocks().get(1).characterName());

        // 带角色名的 OS 必须归为 dialogue 并保留 characterId 与（OS）标记
        assertEquals("dialogue", sc.blocks().get(2).blockType());
        assertEquals("（OS）他袖口的雨痕是新的。", sc.blocks().get(2).content());
        assertFalse(sc.blocks().get(2).characterId().isEmpty());

        assertEquals("narration", sc.blocks().get(3).blockType());
        assertEquals("", sc.blocks().get(3).characterId());

        assertEquals("transition", sc.blocks().get(4).blockType());
        assertEquals("【闪回】", sc.blocks().get(4).content());

        // 未命中规则的行原样保留并标记待核对
        assertEquals("action", sc.blocks().get(5).blockType());
        assertTrue(sc.blocks().get(5).needsReview());
        assertEquals("这是一句没有明确格式的散文描写。", sc.blocks().get(5).content());
    }

    /** 验证英文 Fountain / INT. / EXT. 格式与无集号单集短片兜底。 */
    @Test
    void parsesEnglishFountainWithoutEpisodeHeading() {
        String script = """
                EXT. HARBOR - NIGHT
                Cold fog drifts across the dock.

                ALICE (V.O.)
                We should have left before midnight.

                CUT TO:
                """;

        Preview preview = parser.parse("doc-2", "proj-2", "harbor.txt", "Harbor", script, 0);

        assertEquals(1, preview.episodes().size());
        SceneDraft scene = preview.episodes().getFirst().scenes().getFirst();
        assertEquals("exterior", scene.interiorExterior());
        assertEquals("NIGHT", scene.timeDescription());
        assertEquals("HARBOR", scene.locationName());
        assertEquals(3, scene.blocks().size());
        assertEquals("dialogue", scene.blocks().get(1).blockType());
        assertEquals("ALICE", scene.blocks().get(1).characterName());
        assertTrue(scene.blocks().get(1).content().startsWith("(V.O.)"));
        assertEquals("transition", scene.blocks().get(2).blockType());
    }

    /** 验证 AI 行级标注严格从原文逐字切片回填，绝不丢弃遗漏行。 */
    @Test
    void appliesAiLineTagsVerbatimWithoutDroppingUncoveredLines() {
        String script = """
                第1集 初遇
                旧书店 黄昏 内景
                林知夏推门走进来。
                林知夏（画外音）：那本乐谱还在吗？
                遗漏未标注的一行原稿。
                """;

        Preview initial = parser.parse("doc-3", "proj-3", "book.txt", "旧书店", script, 0);
        List<String> lines = parser.splitLines(script);
        EpisodeDraft ep = initial.episodes().getFirst();
        List<String> epLines = lines.subList(ep.startLine() - 1, ep.endLine());

        List<AiTagSegment> tags = List.of(
                new AiTagSegment(1, 1, "episode", "初遇", "", "", "", ""),
                new AiTagSegment(2, 2, "scene", "旧书店黄昏", "interior", "黄昏", "旧书店", ""),
                new AiTagSegment(3, 3, "action", "", "", "", "", ""),
                new AiTagSegment(4, 4, "dialogue", "", "", "", "", "林知夏")
        );

        Preview updated = parser.applyAiLineTags(initial, ep.id(), ep.startLine(), epLines, tags, lines);
        SceneDraft sc = updated.episodes().getFirst().scenes().getFirst();

        assertEquals("旧书店", sc.locationName());
        assertEquals("黄昏", sc.timeDescription());
        assertEquals(3, sc.blocks().size());
        BlockDraft dialogue = sc.blocks().get(1);
        assertEquals("dialogue", dialogue.blockType());
        assertEquals("林知夏", dialogue.characterName());
        assertEquals("（画外音）那本乐谱还在吗？", dialogue.content());

        // 未被模型覆盖的第 5 行必须被自动保留为待核对动作块
        BlockDraft uncovered = sc.blocks().get(2);
        assertEquals("遗漏未标注的一行原稿。", uncovered.content());
        assertTrue(uncovered.needsReview());
    }

    /** 验证 AI 短剧方括号三分段场次头、剧名/集数/本集标题/本集结束、声音/屏幕文字及中文多行对白格式。 */
    @Test
    void parsesAiShortDramaBracketedPipeAndMultiLineDialogue() {
        String script = """
                # 《末世守护》AI短剧全12集剧本
                > 改编自原著《末世守护》
                > 格式标准：场景头＋动作＋台词

                ---

                剧名：末世守护
                集数：第1集
                本集标题：倒计时三秒

                【内景｜鹿呦公寓客厅｜日（晴转骤雨）】
                △ 落地窗外晴空万里。
                【声音】叮——
                520（系统音）
                （清清嗓子）
                距离末世降临还有三……
                鹿呦（OS・发颤）
                哥……不要！
                【屏幕文字】
                涤树净世：驱散一切污浊。

                【内景／外景｜高底盘越野车与主干道｜傍晚・暴雨】
                △ 暴雨砸向车窗。
                【本集结束】
                """;

        Preview preview = parser.parse("doc-4", "proj-4", "末世守护.md", "默认", script, 0);

        assertEquals("末世守护", preview.header().title());
        assertTrue(preview.header().synopsis().contains("改编自原著"));
        assertEquals(1, preview.episodes().size());
        assertEquals(2, preview.characters().size());
        assertEquals(0, preview.stats().reviewLines());

        EpisodeDraft ep = preview.episodes().getFirst();
        assertEquals("倒计时三秒", ep.title());
        assertEquals(2, ep.scenes().size());
        assertEquals("场次1 鹿呦公寓客厅", ep.scenes().get(0).title());
        assertEquals("interior", ep.scenes().get(0).interiorExterior());
        assertEquals("场次2 高底盘越野车与主干道", ep.scenes().get(1).title());
        assertEquals("mixed", ep.scenes().get(1).interiorExterior());

        List<BlockDraft> blocks = ep.scenes().get(0).blocks();
        assertEquals(5, blocks.size());
        assertEquals("action", blocks.get(1).blockType());
        assertEquals("【声音】叮——", blocks.get(1).content());
        assertEquals("dialogue", blocks.get(2).blockType());
        assertEquals("520", blocks.get(2).characterName());
        assertTrue(blocks.get(2).content().contains("（系统音）"));
        assertTrue(blocks.get(2).content().contains("（清清嗓子）"));
        assertEquals("dialogue", blocks.get(3).blockType());
        assertEquals("鹿呦", blocks.get(3).characterName());
        assertTrue(blocks.get(3).content().startsWith("（OS・发颤）"));
        assertEquals("narration", blocks.get(4).blockType());
    }
}
