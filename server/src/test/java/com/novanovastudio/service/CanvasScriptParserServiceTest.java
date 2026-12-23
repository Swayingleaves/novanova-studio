package com.novanovastudio.service;

import com.novanovastudio.dto.CanvasScriptDtos.ParsedCanvasScript;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 画布剧本解析服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 12:35
 */
class CanvasScriptParserServiceTest {

    private final CanvasScriptParserService service = new CanvasScriptParserService(
            new ScriptSourceParser(),
            new ScriptDirectImportParser());

    @Test
    void shouldParseStructuredMarkdownSectionsAndAssets() {
        String markdown = """
                # 《倒数第三名》原创剧本

                ## 故事大纲
                重庆女孩苏以晴追剧时穿进台湾校园剧。

                ## 人物小传
                ### 苏以晴
                - 类型：主角
                - 人物设定：直爽机灵的穿越者

                ## 场景设计
                ### 恒屿高中教室
                - 类型：室内
                - 氛围：阳光明媚的青春教室

                ## 道具设计
                ### 退学申请书
                - 类型：证据
                - 作用：姜予乐准备签字的关键文件

                ## 分集剧本
                ### 第一集
                1-1 | 苏以晴家客厅 夜/内
                出场人物：苏以晴
                △ 苏以晴坐在沙发前追剧。
                苏以晴：莫签！
                """;

        ParsedCanvasScript parsed = service.parseMarkdownOrText(markdown, "倒数第三名.md", "md");

        Assertions.assertEquals("倒数第三名", parsed.title());
        Assertions.assertEquals(5, parsed.sections().size());
        Assertions.assertEquals("outline", parsed.sections().get(0).key());
        Assertions.assertEquals("episodes", parsed.sections().get(4).key());
        Assertions.assertFalse(parsed.episodes().isEmpty());
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "character".equals(a.kind()) && "苏以晴".equals(a.name())));
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "scene".equals(a.kind()) && "恒屿高中教室".equals(a.name())));
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "prop".equals(a.kind()) && "退学申请书".equals(a.name())));
    }

    @Test
    void shouldFallbackToEpisodesSectionForPlainScriptText() {
        String text = """
                第一集 启程
                1-1 车站 外/日
                出场人物：林夏
                △ 林夏拉着行李箱站在站台边。
                林夏：出发吧。
                """;

        ParsedCanvasScript parsed = service.parseMarkdownOrText(text, "启程.txt", "txt");

        Assertions.assertFalse(parsed.sections().isEmpty());
        Assertions.assertTrue(parsed.sections().stream().anyMatch(s -> "episodes".equals(s.key())));
        Assertions.assertEquals(1, parsed.episodes().size());
        Assertions.assertTrue(parsed.episodes().getFirst().scenes().size() >= 1);
    }

    @Test
    void shouldExtractDocxScriptViaPoi(@TempDir Path tempDir) throws Exception {
        Path docxPath = tempDir.resolve("sample.docx");
        try (XWPFDocument document = new XWPFDocument();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (String line : new String[]{
                    "第一集",
                    "1-1 客厅 夜/内",
                    "△ 灯光温暖，陈默推门而入。",
                    "陈默：我回来了。"
            }) {
                XWPFParagraph p = document.createParagraph();
                p.createRun().setText(line);
            }
            document.write(out);
            Files.write(docxPath, out.toByteArray());
        }

        ScriptSourceParser sourceParser = new ScriptSourceParser();
        ScriptSourceParser.ParsedSource extracted = sourceParser.parse(docxPath, "docx", null, "script");
        ParsedCanvasScript parsed = service.parseMarkdownOrText(extracted.text(), "sample.docx", "docx");

        Assertions.assertEquals("docx", parsed.sourceFormat());
        Assertions.assertTrue(parsed.markdown().contains("陈默：我回来了。"));
        Assertions.assertFalse(parsed.sections().isEmpty());
    }

    @Test
    void shouldParseBracketedChineseScriptWithPlainCharacterBlocksAndScenePrefix() {
        String text = """
                《岁华老酱坊》
                赛道：亲情代偿·种田经营

                【人物清单】
                孙玉兰
                设定：60岁退休老工人，岁华酱坊最后一代传人
                性格：质朴坚韧
                能力：古法酿酱绝技
                陈建国
                设定：玉兰收养的大儿子
                性格：急功近利

                【故事梗概】
                孙玉兰本在乡镇过着平静退休生活，为庇护三个子女重启废弃酱坊。

                第1集 《滚烫的酱耙》
                场1 外景 街头/豪宅外/巷口 (极速蒙太奇) 白天
                人物：陈建国，林招娣
                △ 泥水飞溅。
                陈建国：彪哥！再宽限两天！

                场2 外景 岁华酱坊大门外 白天
                人物：孙玉兰，陈建国
                △ 破败的岁华酱坊。
                孙玉兰：退出去。
                """;

        ParsedCanvasScript parsed = service.parseMarkdownOrText(text, "岁华老酱坊.docx", "docx");

        Assertions.assertEquals("岁华老酱坊", parsed.title());
        Assertions.assertEquals(3, parsed.sections().size());
        Assertions.assertEquals("characters", parsed.sections().get(0).key());
        Assertions.assertEquals("outline", parsed.sections().get(1).key());
        Assertions.assertEquals("episodes", parsed.sections().get(2).key());
        Assertions.assertFalse(parsed.sections().get(1).content().contains("第1集"));
        Assertions.assertTrue(parsed.sections().get(2).content().contains("第1集"));
        Assertions.assertEquals(1, parsed.episodes().size());
        Assertions.assertEquals(2, parsed.episodes().getFirst().scenes().size());
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "character".equals(a.kind()) && "孙玉兰".equals(a.name())));
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "character".equals(a.kind()) && "陈建国".equals(a.name())));
    }

    @Test
    void shouldParseRealUploadedDocxIfPresent() {
        Path realDocx = Path.of("C:\\Users\\Administrator\\.gemini\\antigravity\\brain\\b832ad5a-7732-4177-b532-b3c163e08959\\.user_uploaded\\media_1798000252131_04ad5450.docx");
        if (!Files.exists(realDocx)) {
            return;
        }
        ScriptSourceParser.ParsedSource extracted = new ScriptSourceParser().parse(realDocx, "docx", null, "script");
        ParsedCanvasScript parsed = service.parseMarkdownOrText(extracted.text(), "岁华老酱坊.docx", "docx");
        int totalScenes = parsed.episodes().stream().mapToInt(ep -> ep.scenes().size()).sum();
        System.out.println("REAL_DOCX_STATS title=" + parsed.title()
                + ", sections=" + parsed.sections().stream().map(s -> s.key() + ":" + s.title()).toList()
                + ", episodes=" + parsed.episodes().size()
                + ", totalScenes=" + totalScenes
                + ", characters=" + parsed.assets().stream().filter(a -> "character".equals(a.kind())).map(a -> a.name()).toList());
        Assertions.assertEquals("岁华老酱坊", parsed.title());
        Assertions.assertEquals(35, parsed.episodes().size());
        Assertions.assertTrue(totalScenes >= 100);
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "character".equals(a.kind()) && "孙玉兰".equals(a.name())));
        Assertions.assertTrue(parsed.assets().stream().anyMatch(a -> "character".equals(a.kind()) && "钱大有".equals(a.name())));
    }
}
