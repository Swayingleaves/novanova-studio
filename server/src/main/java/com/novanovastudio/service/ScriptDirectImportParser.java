package com.novanovastudio.service;

import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiTagSegment;
import com.novanovastudio.dto.ScriptDirectImportDtos.BlockDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.CharacterDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.CoverageStats;
import com.novanovastudio.dto.ScriptDirectImportDtos.EpisodeDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.HeaderMeta;
import com.novanovastudio.dto.ScriptDirectImportDtos.LocationDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.Preview;
import com.novanovastudio.dto.ScriptDirectImportDtos.SceneDraft;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 已写好剧本的确定性免改编解析器与 AI 行级标签逐字回填器。
 * <p>
 * 支持中文短剧/网剧格式（第X集、1-1/第X场、日/夜/内/外、△动作、角色（情绪）：台词、OS/VO/画外音/旁白）、
 * Markdown 标题格式及英文标准格式（INT./EXT./Fountain）。不丢弃、不改写任何原稿正文。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
@Component
public class ScriptDirectImportParser {

    /** 行首 Markdown 标题与粗体修饰。 */
    private static final Pattern MD_PREFIX = Pattern.compile("^#{1,6}[ \\t]+");
    /** 分集标题匹配（含“第X集”、“集数：第X集”、Episode X、EP X）。 */
    private static final Pattern EPISODE_META_LINE = Pattern.compile(
            "^集数\\s*[：:]\\s*(?:第\\s*([0-9一二三四五六七八九十百千万零〇两]+)\\s*集|([0-9]+))\\s*$");
    private static final Pattern EPISODE_TITLE_META_LINE = Pattern.compile(
            "^(?:本集标题|分集标题|集标题)\\s*[：:]\\s*(.+)$");
    private static final Pattern EPISODE_END_MARKER = Pattern.compile(
            "^[【\\[]\\s*(?:本集结束|本集完|第.+集完|完)\\s*[】\\]]$");
    private static final Pattern EPISODE_HEADER = Pattern.compile(
            "^(?:第\\s*([0-9一二三四五六七八九十百千万零〇两]+)\\s*集|Episode\\s+([0-9]+)|EP\\.?\\s*([0-9]+))(?:\\s*[：:·—\\-_｜|]?\\s*(.*))?$",
            Pattern.CASE_INSENSITIVE);
    /** 书名号剧名提取，用于 Markdown 一级标题兜底。 */
    private static final Pattern BOOK_TITLE_EXTRACT = Pattern.compile("《([^》]{1,60})》");
    /** 方括号三分段场次头：【内景｜地点｜时间】 / 【外景／幻境｜地点｜时间】 / 【内景／外景｜地点｜时间】。 */
    private static final Pattern BRACKETED_PIPE_SCENE = Pattern.compile(
            "^[【\\[]([^｜|】\\]]{1,24})[｜|]([^｜|】\\]]{1,80})[｜|]([^】\\]]{1,40})[】\\]]$");
    /** 方括号音效 cue：【声音】... */
    private static final Pattern BRACKETED_SOUND_CUE = Pattern.compile("^[【\\[]\\s*(?:声音|音效|配乐|BGM)\\s*[】\\]]\\s*(.*)$", Pattern.CASE_INSENSITIVE);
    /** 方括号屏幕文字 cue：【屏幕文字】... */
    private static final Pattern BRACKETED_SCREEN_TEXT = Pattern.compile("^[【\\[]\\s*(?:屏幕文字|字幕|画面文字|花字|屏显)\\s*[】\\]]\\s*(.*)$");
    /** 中文短剧/场号匹配（如 1-1 夜 内 客厅 / 第2场 街道 外 日 / 场次1：...）。 */
    private static final Pattern CN_NUMBERED_SCENE = Pattern.compile(
            "^([0-9]{1,3}\\s*[-－—]\\s*[0-9]{1,3}[A-Za-z]?)(?:[ \\t：:、·—\\-]+(.*)|$)$");
    private static final Pattern CN_NAMED_SCENE = Pattern.compile(
            "^(第\\s*[0-9一二三四五六七八九十百千万零〇两]+\\s*场|场次\\s*[：:]?\\s*[0-9一二三四五六七八九十百千万零〇两]+|场\\s*[0-9一二三四五六七八九十百千万零〇两]+)(?:[ \\t：:、·—\\-]+(.*)|$)$");
    /** 英文标准场次头（INT./EXT./INT./EXT./I/E.）。 */
    private static final Pattern EN_SCENE_HEADER = Pattern.compile(
            "^(?:([0-9]+[A-Za-z]?)[.\\s]+)?(INT\\.?\\s*/\\s*EXT\\.?|EXT\\.?\\s*/\\s*INT\\.?|I\\s*/\\s*E\\.?|INT\\.?|EXT\\.?)[ \\t]+(.+?)(?:[ \\t]+[-—–][ \\t]+([^\\n]+))?$",
            Pattern.CASE_INSENSITIVE);
    /** 转场行匹配。 */
    private static final Pattern TRANSITION_LINE = Pattern.compile(
            "^(?:[【\\[]\\s*(?:闪回|闪回结束|切回|转场|黑场|淡入|淡出|叠化|字幕|切至|片头|片尾|回忆|回忆结束|时间推移)\\s*[】\\]].*"
                    + "|(?:转场|切至|画面切至|镜头切至|字幕)\\s*[：:].+"
                    + "|(?:黑场|黑屏|白场|淡入|淡出|叠化|闪回|闪回结束|CUT TO|FADE IN|FADE OUT|FADE TO BLACK|DISSOLVE TO|FLASHBACK|END FLASHBACK)\\s*[：:.]?)$",
            Pattern.CASE_INSENSITIVE);
    /** 无角色旁白/画外音行匹配。 */
    private static final Pattern NARRATION_LINE = Pattern.compile(
            "^(?:旁白|画外音|解说|独白|内心独白|字幕旁白|OS|O\\.S\\.|VO|V\\.O\\.|NARRATOR)(?:\\s*[（(\\[【][^）)\\]】]{1,12}[）)\\]】])?\\s*[：:]\\s*(.+)$",
            Pattern.CASE_INSENSITIVE);
    /** 显式动作标记行（△、▲、▶、动作：、画面：）。 */
    private static final Pattern ACTION_PREFIX = Pattern.compile("^(?:[△▲▶▷]+\\s*|(?:动作|画面)\\s*[：:]\\s*)(.+)$");
    /** 常见技术/场务标注行（保持为 action 但不触发未识别警告）。 */
    private static final Pattern STAGE_NOTE_PREFIX = Pattern.compile(
            "^(?:音效|配乐|音乐|BGM|SFX|VFX|镜头|景别|运镜|特写|近景|中景|全景|远景|道具|服化|备注|提示|说明|注)\\s*[：:]\\s*.+$",
            Pattern.CASE_INSENSITIVE);
    /** 场次内元数据行（出场人物 / 地点 / 时间）。 */
    private static final Pattern SCENE_CAST_LINE = Pattern.compile("^(?:出场人物|主要人物|出场角色|人物|角色|出场)\\s*[：:]\\s*(.+)$");
    private static final Pattern SCENE_LOCATION_LINE = Pattern.compile("^(?:场景|地点)\\s*[：:]\\s*(.+)$");
    private static final Pattern SCENE_TIME_LINE = Pattern.compile("^(?:时间)\\s*[：:]\\s*(.+)$");
    /** 单行中文/通用对白：说话人（可选情绪/OS/VO）：台词。 */
    private static final Pattern SINGLE_LINE_DIALOGUE = Pattern.compile(
            "^([^：:（）()\\[\\]【】\\n]{1,16}?)\\s*((?:[（(\\[【][^）)\\]】]{1,24}[）)\\]】]\\s*)*)[：:]\\s*(.+)$");
    /** 英文 Fountain 独立角色提示行。 */
    private static final Pattern FOUNTAIN_CUE = Pattern.compile(
            "^([A-Z][A-Z0-9 .'-]{1,26})(?:\\s*\\(([^)]{1,18})\\))?$");
    /** 中文多行角色提示行（允许纯数字角色名如 520，括号修饰最多 36 字）。 */
    private static final Pattern CN_SPEAKER_CUE_WITH_PAREN = Pattern.compile(
            "^([^：:（）()\\[\\]【】<>《》\\s]{1,12})\\s*((?:[（(][^）)]{1,36}[）)]\\s*)+)$");
    private static final Pattern CN_BARE_SPEAKER_CUE = Pattern.compile(
            "^([\\p{IsHan}A-Za-z0-9·]{1,8})$");
    /** 独立括号表演/语气提示行，如 （清清嗓子）。 */
    private static final Pattern STANDALONE_PAREN = Pattern.compile("^[（(][^）)]{1,48}[）)]$");
    /** 头部信息标签。 */
    private static final Pattern HEADER_TITLE = Pattern.compile("^(?:剧名|片名|标题|书名)\\s*[：:]\\s*(.+)$");
    private static final Pattern HEADER_LOGLINE = Pattern.compile("^(?:一句话梗概|一句话卖点|核心卖点|卖点|Logline)\\s*[：:]\\s*(.+)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern HEADER_SYNOPSIS = Pattern.compile("^(?:故事梗概|剧情简介|故事简介|简介|大纲|Synopsis)\\s*[：:]\\s*(.*)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern HEADER_GENRE = Pattern.compile("^(?:题材|类型|流派)\\s*[：:]\\s*(.+)$");
    private static final Pattern HEADER_STYLE = Pattern.compile("^(?:叙事风格|风格|基调)\\s*[：:]\\s*(.+)$");
    private static final Pattern HEADER_CAST_SECTION = Pattern.compile("^(?:人物表|角色表|主要人物|人物小传|角色介绍|人物设定|角色设定)\\s*[：:]?\\s*$");
    /** 人物小传条目：林知夏（女，28岁，民宿主理人）：…… 或 - 林知夏：…… */
    private static final Pattern BIO_ENTRY = Pattern.compile(
            "^(?:[-*•·]|[0-9]{1,2}[.、])?\\s*([^：:（）()\\-—\\s]{1,12})\\s*(?:[（(]([^）)]{1,40})[）)])?\\s*[：:—\\-]+\\s*(.+)$");
    /** 非说话人保留关键字（避免被单行对白规则误判）。 */
    private static final Set<String> NON_SPEAKER_LABELS = Set.of(
            "时间", "地点", "场景", "人物", "出场人物", "出场角色", "出场", "角色", "道具", "服化",
            "音效", "配乐", "音乐", "bgm", "sfx", "vfx", "备注", "提示", "说明", "注", "注记",
            "镜头", "画面", "景别", "运镜", "特写", "近景", "中景", "全景", "远景", "动作",
            "字幕", "转场", "切至", "画面切至", "镜头切至", "剧名", "片名", "标题", "书名",
            "梗概", "一句话梗概", "一句话卖点", "核心卖点", "卖点", "logline", "故事梗概",
            "剧情简介", "故事简介", "简介", "大纲", "synopsis", "题材", "类型", "流派",
            "风格", "叙事风格", "基调", "编剧", "导演", "字数", "时长", "人物表", "角色表",
            "主要人物", "人物小传", "角色介绍", "人物设定", "角色设定", "旁白", "画外音",
            "解说", "独白", "内心独白", "字幕旁白", "os", "o.s.", "vo", "v.o.", "narrator",
            "scene", "time", "location", "title", "note", "notes");
    /** 纯装饰分隔线。 */
    private static final Pattern PURE_DIVIDER = Pattern.compile("^[\\-*—–=_~·•\\s]{2,}$");
    /** 内/外景词表。 */
    private static final Pattern IO_MIXED = Pattern.compile("(?:INT\\.?\\s*/\\s*EXT\\.?|EXT\\.?\\s*/\\s*INT\\.?|I\\s*/\\s*E\\.?|内外景|内/外|外/内|内外)", Pattern.CASE_INSENSITIVE);
    private static final Pattern IO_INT = Pattern.compile("(?:内景|(?<![\\p{L}])INT\\.?(?![\\p{L}])|(?<![\\p{L}])内(?![\\p{L}]))", Pattern.CASE_INSENSITIVE);
    private static final Pattern IO_EXT = Pattern.compile("(?:外景|(?<![\\p{L}])EXT\\.?(?![\\p{L}])|(?<![\\p{L}])外(?![\\p{L}]))", Pattern.CASE_INSENSITIVE);
    /** 时间词表。 */
    private static final Pattern TIME_TOKEN = Pattern.compile(
            "(?:凌晨|清晨|早晨|早上|上午|中午|正午|午后|下午|傍晚|黄昏|入夜|深夜|夜晚|夜里|白天|日间|日|夜|晨|午|晚"
                    + "|EARLY\\s+MORNING|MORNING|AFTERNOON|EVENING|NIGHT|DAWN|DUSK|SUNSET|SUNRISE|DAY|LATER|CONTINUOUS|SAME\\s+TIME)",
            Pattern.CASE_INSENSITIVE);
    /** 说话人拆分括号修饰，例如 “林知夏（愤怒）”。 */
    private static final Pattern LEADING_QUALIFIERS = Pattern.compile("^((?:[（(\\[【][^）)\\]】]{1,24}[）)\\]】]\\s*)+)(.*)$");
    /** 人物列表分隔符。 */
    private static final Pattern CAST_SPLIT = Pattern.compile("[、，,/；;\\s]+");

    /**
     * 执行确定性规则解析，返回待核对的直导预览对象。
     *
     * @param documentId String 原文文档标识
     * @param projectId String 剧本项目标识
     * @param fileName String 原始文件名
     * @param defaultTitle String 默认项目名
     * @param normalizedText String 规范化原文正文
     * @param sourceRevision long 原文修订号
     * @return Preview 初始预览快照
     */
    public Preview parse(String documentId, String projectId, String fileName, String defaultTitle,
                         String normalizedText, long sourceRevision) {
        List<String> lines = splitLines(normalizedText);
        Map<String, MutableCharacter> characters = new LinkedHashMap<>();
        Map<String, MutableLocation> locations = new LinkedHashMap<>();
        List<MutableEpisode> episodes = new ArrayList<>();

        String title = defaultTitle == null ? "" : defaultTitle.trim();
        boolean titleFromHeader = false;
        String logline = "";
        StringBuilder synopsisBuilder = new StringBuilder();
        String genre = "";
        String narrativeStyle = "";

        boolean inSynopsis = false;
        boolean inCastSection = false;
        boolean startedBody = false;

        MutableEpisode currentEpisode = null;
        MutableScene currentScene = null;
        int sceneAutoSeq = 0;

        for (int index = 0; index < lines.size(); index++) {
            int lineNo = index + 1;
            String rawLine = lines.get(index);
            String rawTrimmed = rawLine.trim();
            String cleaned = cleanLineForMatch(rawLine);
            if (cleaned.isEmpty()) {
                if (inSynopsis && synopsisBuilder.length() > 0 && !synopsisBuilder.toString().endsWith("\n")) {
                    synopsisBuilder.append('\n');
                }
                continue;
            }
            if (PURE_DIVIDER.matcher(cleaned).matches()) {
                inSynopsis = false;
                continue;
            }

            // 0. 剧名 / 集数 / 本集标题 / 【本集结束】 等标准元信息行
            Matcher repeatTitleMatcher = HEADER_TITLE.matcher(cleaned);
            if (repeatTitleMatcher.matches()) {
                if (!titleFromHeader) {
                    title = stripWrappingBold(repeatTitleMatcher.group(1).trim());
                    titleFromHeader = true;
                }
                inSynopsis = false;
                inCastSection = false;
                continue;
            }
            Matcher epMetaMatcher = EPISODE_META_LINE.matcher(cleaned);
            if (epMetaMatcher.matches()) {
                startedBody = true;
                inSynopsis = false;
                inCastSection = false;
                String rawNum = epMetaMatcher.group(1) != null ? epMetaMatcher.group(1) : epMetaMatcher.group(2);
                int number = parseChineseOrArabicNumber(rawNum);
                if (number <= 0) {
                    number = episodes.size() + 1;
                }
                currentEpisode = new MutableEpisode(stableId(documentId, "ep:" + lineNo), number,
                        "第" + number + "集", lineNo, lineNo, "rule");
                episodes.add(currentEpisode);
                currentScene = null;
                sceneAutoSeq = 0;
                continue;
            }
            Matcher epTitleMetaMatcher = EPISODE_TITLE_META_LINE.matcher(cleaned);
            if (epTitleMetaMatcher.matches() && currentEpisode != null) {
                String epTitle = epTitleMetaMatcher.group(1).trim();
                if (StringUtils.hasText(epTitle)) {
                    currentEpisode.title = epTitle.length() > 160 ? epTitle.substring(0, 160) : epTitle;
                }
                currentEpisode.endLine = lineNo;
                continue;
            }
            if (EPISODE_END_MARKER.matcher(cleaned).matches()) {
                if (currentEpisode != null) {
                    currentEpisode.endLine = lineNo;
                }
                currentScene = null;
                continue;
            }

            // 1. 分集标题优先判定
            EpisodeHeading episodeHeading = parseEpisodeHeading(cleaned);
            if (episodeHeading != null) {
                startedBody = true;
                inSynopsis = false;
                inCastSection = false;
                int number = episodeHeading.number() > 0 ? episodeHeading.number() : episodes.size() + 1;
                String epTitle = StringUtils.hasText(episodeHeading.title())
                        ? episodeHeading.title() : "第" + number + "集";
                currentEpisode = new MutableEpisode(stableId(documentId, "ep:" + lineNo), number, epTitle, lineNo, lineNo, "rule");
                episodes.add(currentEpisode);
                currentScene = null;
                sceneAutoSeq = 0;
                continue;
            }

            // 2. 场次标题判定（兼容 【内景｜地点｜时间】、1-1、第X场、INT./EXT.）
            SceneHeading sceneHeading = parseSceneHeading(cleaned);
            if (sceneHeading != null) {
                startedBody = true;
                inSynopsis = false;
                inCastSection = false;
                if (currentEpisode == null) {
                    currentEpisode = new MutableEpisode(stableId(documentId, "ep:1"), 1,
                            StringUtils.hasText(title) ? title : "第1集", lineNo, lineNo, "rule");
                    episodes.add(currentEpisode);
                }
                sceneAutoSeq++;
                MutableLocation location = ensureLocation(documentId, locations, sceneHeading.locationName(),
                        sceneHeading.timeDescription());
                String sceneId = stableId(documentId, "sc:" + lineNo);
                String sceneTitle = buildSceneTitle(sceneHeading, sceneAutoSeq);
                currentScene = new MutableScene(sceneId, sceneHeading.sceneCode(), sceneTitle,
                        location == null ? "" : location.id,
                        location == null ? "" : location.name,
                        sceneHeading.interiorExterior(),
                        sceneHeading.timeDescription(),
                        lineNo, lineNo,
                        location == null && !StringUtils.hasText(sceneHeading.timeDescription()),
                        "rule");
                currentEpisode.scenes.add(currentScene);
                currentEpisode.endLine = lineNo;
                continue;
            }

            // 3. 正文尚未开始时的头部信息、Markdown 文档头与人物小传提取
            if (!startedBody) {
                if (rawTrimmed.startsWith("#")) {
                    Matcher bookTitle = BOOK_TITLE_EXTRACT.matcher(cleaned);
                    if (!titleFromHeader && bookTitle.find()) {
                        title = bookTitle.group(1).trim();
                        titleFromHeader = true;
                    }
                    continue;
                }
                if (rawTrimmed.startsWith(">")) {
                    String note = rawTrimmed.replaceFirst("^>+\\s*", "").trim();
                    if (StringUtils.hasText(note)) {
                        appendWithNewline(synopsisBuilder, note);
                    }
                    continue;
                }
                Matcher loglineMatcher = HEADER_LOGLINE.matcher(cleaned);
                if (loglineMatcher.matches()) {
                    logline = loglineMatcher.group(1).trim();
                    inSynopsis = false;
                    inCastSection = false;
                    continue;
                }
                Matcher genreMatcher = HEADER_GENRE.matcher(cleaned);
                if (genreMatcher.matches()) {
                    genre = genreMatcher.group(1).trim();
                    inSynopsis = false;
                    inCastSection = false;
                    continue;
                }
                Matcher styleMatcher = HEADER_STYLE.matcher(cleaned);
                if (styleMatcher.matches()) {
                    narrativeStyle = styleMatcher.group(1).trim();
                    inSynopsis = false;
                    inCastSection = false;
                    continue;
                }
                Matcher synopsisMatcher = HEADER_SYNOPSIS.matcher(cleaned);
                if (synopsisMatcher.matches()) {
                    String inline = synopsisMatcher.group(1).trim();
                    if (StringUtils.hasText(inline)) {
                        appendWithNewline(synopsisBuilder, inline);
                    }
                    inSynopsis = true;
                    inCastSection = false;
                    continue;
                }
                if (HEADER_CAST_SECTION.matcher(cleaned).matches()) {
                    inCastSection = true;
                    inSynopsis = false;
                    continue;
                }
                if (inCastSection) {
                    if (parseCharacterBio(documentId, characters, cleaned)) {
                        continue;
                    }
                    inCastSection = false;
                }
                if (inSynopsis) {
                    appendWithNewline(synopsisBuilder, cleaned);
                    continue;
                }
            }

            // 4. 确保存在所属分集与场次
            if (currentEpisode == null) {
                startedBody = true;
                currentEpisode = new MutableEpisode(stableId(documentId, "ep:1"), 1,
                        StringUtils.hasText(title) ? title : "第1集", lineNo, lineNo, "rule");
                episodes.add(currentEpisode);
            }
            currentEpisode.endLine = lineNo;

            // 5. 场次内元数据行：出场人物 / 地点 / 时间
            Matcher castMatcher = SCENE_CAST_LINE.matcher(cleaned);
            if (castMatcher.matches()) {
                if (currentScene == null) {
                    currentScene = ensureScene(documentId, currentEpisode, null, lineNo, ++sceneAutoSeq);
                }
                for (String name : parseCastNames(castMatcher.group(1))) {
                    MutableCharacter character = ensureCharacter(documentId, characters, name);
                    if (character != null) {
                        currentScene.characterIds.add(character.id);
                    }
                }
                currentScene.endLine = lineNo;
                continue;
            }
            Matcher locMatcher = SCENE_LOCATION_LINE.matcher(cleaned);
            if (locMatcher.matches() && currentScene != null && !StringUtils.hasText(currentScene.locationId)) {
                MutableLocation location = ensureLocation(documentId, locations,
                        locMatcher.group(1).trim(), currentScene.timeDescription);
                if (location != null) {
                    currentScene.locationId = location.id;
                    currentScene.locationName = location.name;
                    currentScene.needsReview = false;
                }
                currentScene.endLine = lineNo;
                continue;
            }
            Matcher timeMatcher = SCENE_TIME_LINE.matcher(cleaned);
            if (timeMatcher.matches() && currentScene != null && !StringUtils.hasText(currentScene.timeDescription)) {
                currentScene.timeDescription = timeMatcher.group(1).trim();
                currentScene.endLine = lineNo;
                continue;
            }

            if (currentScene == null) {
                currentScene = ensureScene(documentId, currentEpisode, null, lineNo, ++sceneAutoSeq);
            }
            currentScene.endLine = lineNo;

            // 6. 转场
            if (TRANSITION_LINE.matcher(cleaned).matches()) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo), "transition", "", "",
                        rawLine.trim(), lineNo, lineNo, false, "rule"));
                continue;
            }

            // 6.1 方括号声音提示：【声音】...
            if (BRACKETED_SOUND_CUE.matcher(cleaned).matches()) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo), "action", "", "",
                        rawLine.trim(), lineNo, lineNo, false, "rule"));
                continue;
            }

            // 6.2 方括号屏幕文字：【屏幕文字】（支持多行，归为旁白且逐字保留）
            if (BRACKETED_SCREEN_TEXT.matcher(cleaned).matches()) {
                StringBuilder screenText = new StringBuilder(rawLine.trim());
                int endLine = lineNo;
                int cursor = index + 1;
                while (cursor < lines.size()) {
                    String nextRaw = lines.get(cursor);
                    String nextCleaned = cleanLineForMatch(nextRaw);
                    if (nextCleaned.isEmpty() || nextCleaned.startsWith("△") || nextCleaned.startsWith("▲")
                            || nextCleaned.startsWith("【") || parseEpisodeHeading(nextCleaned) != null
                            || parseSceneHeading(nextCleaned) != null || EPISODE_END_MARKER.matcher(nextCleaned).matches()
                            || PURE_DIVIDER.matcher(nextCleaned).matches()) {
                        break;
                    }
                    appendWithNewline(screenText, nextRaw.trim());
                    endLine = cursor + 1;
                    cursor++;
                }
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo + "-" + endLine), "narration", "", "",
                        screenText.toString(), lineNo, endLine, false, "rule"));
                currentScene.endLine = endLine;
                currentEpisode.endLine = endLine;
                index = cursor - 1;
                continue;
            }

            // 7. 无说话人旁白 / 画外音
            Matcher narrationMatcher = NARRATION_LINE.matcher(cleaned);
            if (narrationMatcher.matches()) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo), "narration", "", "",
                        narrationMatcher.group(1).trim(), lineNo, lineNo, false, "rule"));
                continue;
            }

            // 8. 显式动作标记（△ / 动作： / 画面：）
            Matcher actionMatcher = ACTION_PREFIX.matcher(cleaned);
            if (actionMatcher.matches()) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo), "action", "", "",
                        actionMatcher.group(1).trim(), lineNo, lineNo, false, "rule"));
                continue;
            }

            // 9. 技术 / 场务标注行（保持为 action，不标记待核对）
            if (STAGE_NOTE_PREFIX.matcher(cleaned).matches()) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(documentId, "blk:" + lineNo), "action", "", "",
                        rawLine.trim(), lineNo, lineNo, false, "rule"));
                continue;
            }

            // 10. 单行对白（保留（OS）/（VO）/（画外音）/（情绪）在正文中）
            DialogueLine dialogue = parseSingleLineDialogue(cleaned);
            if (dialogue != null) {
                MutableCharacter character = ensureCharacter(documentId, characters, dialogue.speaker());
                if (character != null) {
                    currentScene.characterIds.add(character.id);
                    currentScene.blocks.add(new BlockDraft(
                            stableId(documentId, "blk:" + lineNo), "dialogue",
                            character.id, character.name, dialogue.content(),
                            lineNo, lineNo, false, "rule"));
                    continue;
                }
            }

            // 11. 英文 Fountain 独立角色提示行 + 后续台词行
            Matcher cueMatcher = FOUNTAIN_CUE.matcher(cleaned);
            if (cueMatcher.matches() && index + 1 < lines.size()) {
                String speaker = normalizeName(cueMatcher.group(1));
                String cueParen = cueMatcher.group(2) == null ? "" : "(" + cueMatcher.group(2).trim() + ")";
                if (!NON_SPEAKER_LABELS.contains(speaker.toLowerCase(Locale.ROOT))) {
                    int cursor = index + 1;
                    while (cursor < lines.size() && lines.get(cursor).trim().isEmpty()) {
                        cursor++;
                    }
                    if (cursor < lines.size() && isFountainDialogueContinuation(lines.get(cursor))) {
                        StringBuilder speech = new StringBuilder();
                        if (StringUtils.hasText(cueParen)) {
                            speech.append(cueParen);
                        }
                        int endLine = lineNo;
                        while (cursor < lines.size()) {
                            String nextRaw = lines.get(cursor);
                            String nextTrimmed = nextRaw.trim();
                            if (nextTrimmed.isEmpty() || parseEpisodeHeading(cleanLineForMatch(nextRaw)) != null
                                    || parseSceneHeading(cleanLineForMatch(nextRaw)) != null
                                    || TRANSITION_LINE.matcher(cleanLineForMatch(nextRaw)).matches()) {
                                break;
                            }
                            appendWithNewline(speech, nextTrimmed);
                            endLine = cursor + 1;
                            cursor++;
                        }
                        MutableCharacter character = ensureCharacter(documentId, characters, speaker);
                        if (character != null && speech.length() > 0) {
                            currentScene.characterIds.add(character.id);
                            currentScene.blocks.add(new BlockDraft(
                                    stableId(documentId, "blk:" + lineNo + "-" + endLine), "dialogue",
                                    character.id, character.name, speech.toString().trim(),
                                    lineNo, endLine, false, "rule"));
                            currentScene.endLine = endLine;
                            currentEpisode.endLine = endLine;
                            index = cursor - 1;
                            continue;
                        }
                    }
                }
            }

            // 11.1 中文多行角色提示行（如：520（系统音）\n（清清嗓子）\n台词 或 鹿呦\n（皱眉嘀咕）\n台词）
            MultiLineCue cnCue = parseChineseMultiLineCue(cleaned, lines, index);
            if (cnCue != null) {
                MutableCharacter character = ensureCharacter(documentId, characters, cnCue.speaker());
                if (character != null) {
                    currentScene.characterIds.add(character.id);
                    currentScene.blocks.add(new BlockDraft(
                            stableId(documentId, "blk:" + lineNo + "-" + cnCue.endLine()), "dialogue",
                            character.id, character.name, cnCue.content(),
                            lineNo, cnCue.endLine(), false, "rule"));
                    currentScene.endLine = cnCue.endLine();
                    currentEpisode.endLine = cnCue.endLine();
                    index = cnCue.endLine() - 1;
                    continue;
                }
            }

            // 12. 未命中规则的正文行：原样保留为 action 并标记待核对，避免丢弃任何内容。
            currentScene.blocks.add(new BlockDraft(
                    stableId(documentId, "blk:" + lineNo), "action", "", "",
                    rawLine.trim(), lineNo, lineNo, true, "rule"));
        }

        // 若整份文本全为空白以外无结构，保底保留第1集
        if (episodes.isEmpty()) {
            episodes.add(new MutableEpisode(stableId(documentId, "ep:1"), 1,
                    StringUtils.hasText(title) ? title : "第1集", 1, Math.max(1, lines.size()), "rule"));
        }

        List<CharacterDraft> characterDrafts = characters.values().stream().map(MutableCharacter::toDraft).toList();
        List<LocationDraft> locationDrafts = locations.values().stream().map(MutableLocation::toDraft).toList();
        List<EpisodeDraft> episodeDrafts = new ArrayList<>(episodes.size());
        for (int i = 0; i < episodes.size(); i++) {
            episodeDrafts.add(episodes.get(i).toDraft(i + 1));
        }

        HeaderMeta header = new HeaderMeta(title, logline, synopsisBuilder.toString().trim(), genre, narrativeStyle);
        CoverageStats stats = computeStats(lines, characterDrafts, locationDrafts, episodeDrafts);
        String warning = buildWarning(stats, episodeDrafts);
        return new Preview(documentId, projectId, fileName, "direct", "ready",
                0L, sourceRevision, warning, header, stats, characterDrafts, locationDrafts, episodeDrafts, null);
    }

    /**
     * 将 AI 返回的批内行号范围标签逐字映射回原文，重建指定分集的场次与正文块。
     * <p>
     * 模型不负责转抄正文，所有 {@code content} 均直接切片自 {@code normalizedLines}，保证 100% 逐字保真。
     *
     * @param preview Preview 当前预览快照
     * @param episodeId String 目标分集标识
     * @param globalStartLine int 目标分集在规范化原文中的全局起始行号（1起，包含）
     * @param episodeLines List&lt;String&gt; 目标分集的原始行列表
     * @param segments List&lt;AiTagSegment&gt; AI 返回的批内行号标注片段
     * @param allNormalizedLines List&lt;String&gt; 完整原文行列表（用于重算覆盖率）
     * @return Preview 更新后的预览快照
     */
    public Preview applyAiLineTags(Preview preview, String episodeId, int globalStartLine,
                                   List<String> episodeLines, List<AiTagSegment> segments,
                                   List<String> allNormalizedLines) {
        int lineCount = episodeLines.size();
        if (lineCount == 0) {
            return preview;
        }
        Map<String, MutableCharacter> characters = new LinkedHashMap<>();
        for (CharacterDraft c : preview.characters()) {
            characters.put(normalizeKey(c.name()), MutableCharacter.from(c));
        }
        Map<String, MutableLocation> locations = new LinkedHashMap<>();
        for (LocationDraft l : preview.locations()) {
            locations.put(normalizeKey(l.name()), MutableLocation.from(l));
        }

        // 归一化、过滤并排序模型返回的片段（重叠行以先覆盖的片段为准）
        boolean[] assigned = new boolean[lineCount + 1];
        List<AiTagSegment> ordered = (segments == null ? List.<AiTagSegment>of() : segments).stream()
                .filter(seg -> seg != null && seg.startLine() >= 1 && seg.startLine() <= lineCount)
                .map(seg -> new AiTagSegment(
                        seg.startLine(),
                        Math.min(lineCount, Math.max(seg.startLine(), seg.endLine())),
                        normalizeTagKind(seg.kind()),
                        safeTrim(seg.title()),
                        normalizeInteriorExterior(seg.interiorExterior()),
                        safeTrim(seg.timeDescription()),
                        safeTrim(seg.locationName()),
                        safeTrim(seg.speaker())))
                .sorted(Comparator.comparingInt(AiTagSegment::startLine).thenComparingInt(AiTagSegment::endLine))
                .toList();

        List<AiTagSegment> merged = new ArrayList<>();
        for (AiTagSegment seg : ordered) {
            int start = seg.startLine();
            while (start <= seg.endLine() && assigned[start]) {
                start++;
            }
            if (start > seg.endLine()) {
                continue;
            }
            int end = start;
            while (end + 1 <= seg.endLine() && !assigned[end + 1]) {
                end++;
            }
            for (int line = start; line <= end; line++) {
                assigned[line] = true;
            }
            merged.add(new AiTagSegment(start, end, seg.kind(), seg.title(), seg.interiorExterior(),
                    seg.timeDescription(), seg.locationName(), seg.speaker()));
        }

        // 任何遗漏的非空行必须回填为待核对动作块，绝不丢弃原文。
        for (int line = 1; line <= lineCount; line++) {
            if (!assigned[line] && StringUtils.hasText(episodeLines.get(line - 1))) {
                merged.add(new AiTagSegment(line, line, "action", "", "interior", "", "", ""));
                assigned[line] = true;
            }
        }
        merged.sort(Comparator.comparingInt(AiTagSegment::startLine));

        EpisodeDraft target = preview.episodes().stream()
                .filter(ep -> ep.id().equals(episodeId)).findFirst().orElse(null);
        if (target == null) {
            return preview;
        }
        MutableEpisode rebuilt = new MutableEpisode(target.id(), target.episodeNumber(), target.title(),
                globalStartLine, globalStartLine + lineCount - 1, "ai");
        rebuilt.summary = target.summary();
        MutableScene currentScene = null;
        int sceneSeq = 0;

        for (AiTagSegment seg : merged) {
            int absStart = globalStartLine + seg.startLine() - 1;
            int absEnd = globalStartLine + seg.endLine() - 1;
            String verbatim = joinNonEmptyLines(episodeLines, seg.startLine(), seg.endLine());
            if (!StringUtils.hasText(verbatim)) {
                continue;
            }
            String kind = seg.kind();
            if ("meta".equals(kind)) {
                // 出场人物行仍然把人物绑定到当前场次
                String cleaned = cleanLineForMatch(verbatim);
                Matcher castMatcher = SCENE_CAST_LINE.matcher(cleaned);
                if (castMatcher.matches() && currentScene != null) {
                    for (String name : parseCastNames(castMatcher.group(1))) {
                        MutableCharacter character = ensureCharacter(preview.documentId(), characters, name);
                        if (character != null) {
                            currentScene.characterIds.add(character.id);
                        }
                    }
                }
                continue;
            }
            if ("episode".equals(kind)) {
                EpisodeHeading heading = parseEpisodeHeading(cleanLineForMatch(verbatim));
                if (StringUtils.hasText(seg.title())) {
                    rebuilt.title = seg.title();
                } else if (heading != null && StringUtils.hasText(heading.title())) {
                    rebuilt.title = heading.title();
                }
                continue;
            }
            if ("scene".equals(kind)) {
                sceneSeq++;
                SceneHeading fallbackHeading = parseSceneHeading(cleanLineForMatch(verbatim));
                String locName = StringUtils.hasText(seg.locationName())
                        ? seg.locationName() : (fallbackHeading == null ? "" : fallbackHeading.locationName());
                String timeDesc = StringUtils.hasText(seg.timeDescription())
                        ? seg.timeDescription() : (fallbackHeading == null ? "" : fallbackHeading.timeDescription());
                String io = StringUtils.hasText(seg.interiorExterior())
                        ? seg.interiorExterior()
                        : (fallbackHeading == null ? "interior" : fallbackHeading.interiorExterior());
                MutableLocation location = ensureLocation(preview.documentId(), locations, locName, timeDesc);
                String scTitle = StringUtils.hasText(seg.title())
                        ? seg.title()
                        : (StringUtils.hasText(locName) ? locName : cleanLineForMatch(verbatim));
                if (scTitle.length() > 160) {
                    scTitle = scTitle.substring(0, 160);
                }
                currentScene = new MutableScene(
                        stableId(preview.documentId(), "ai-sc:" + episodeId + ":" + absStart),
                        fallbackHeading == null ? "" : fallbackHeading.sceneCode(),
                        scTitle,
                        location == null ? "" : location.id,
                        location == null ? "" : location.name,
                        io, timeDesc, absStart, absEnd, false, "ai");
                rebuilt.scenes.add(currentScene);
                continue;
            }

            currentScene = ensureScene(preview.documentId(), rebuilt, currentScene, absStart, ++sceneSeq);
            currentScene.endLine = Math.max(currentScene.endLine, absEnd);

            if ("dialogue".equals(kind)) {
                String speaker = normalizeName(seg.speaker());
                if (!StringUtils.hasText(speaker)) {
                    DialogueLine parsed = parseSingleLineDialogue(cleanLineForMatch(verbatim));
                    if (parsed != null) {
                        speaker = parsed.speaker();
                    }
                }
                MutableCharacter character = ensureCharacter(preview.documentId(), characters, speaker);
                if (character != null) {
                    String content = stripSpeakerPrefixPreservingParenthetical(verbatim, character.name);
                    currentScene.characterIds.add(character.id);
                    currentScene.blocks.add(new BlockDraft(
                            stableId(preview.documentId(), "ai-blk:" + episodeId + ":" + absStart),
                            "dialogue", character.id, character.name, content, absStart, absEnd, false, "ai"));
                    continue;
                }
                // 模型标为 dialogue 但无有效说话人时降级为旁白并提示核对，不丢失原文。
                currentScene.blocks.add(new BlockDraft(
                        stableId(preview.documentId(), "ai-blk:" + episodeId + ":" + absStart),
                        "narration", "", "", verbatim, absStart, absEnd, true, "ai"));
                continue;
            }
            if ("narration".equals(kind)) {
                String content = verbatim;
                Matcher m = NARRATION_LINE.matcher(cleanLineForMatch(verbatim));
                if (m.matches()) {
                    content = m.group(1).trim();
                }
                currentScene.blocks.add(new BlockDraft(
                        stableId(preview.documentId(), "ai-blk:" + episodeId + ":" + absStart),
                        "narration", "", "", content, absStart, absEnd, false, "ai"));
                continue;
            }
            if ("transition".equals(kind)) {
                currentScene.blocks.add(new BlockDraft(
                        stableId(preview.documentId(), "ai-blk:" + episodeId + ":" + absStart),
                        "transition", "", "", verbatim, absStart, absEnd, false, "ai"));
                continue;
            }
            // 默认 action：去掉纯装饰 △ 前缀，保留其余逐字原文
            String content = verbatim;
            Matcher actionMatcher = ACTION_PREFIX.matcher(verbatim);
            if (actionMatcher.matches()) {
                content = actionMatcher.group(1).trim();
            }
            boolean uncovered = ordered.stream().noneMatch(o -> o.startLine() <= seg.startLine() && seg.endLine() <= o.endLine());
            currentScene.blocks.add(new BlockDraft(
                    stableId(preview.documentId(), "ai-blk:" + episodeId + ":" + absStart),
                    "action", "", "", content, absStart, absEnd, uncovered, "ai"));
        }

        List<EpisodeDraft> updatedEpisodes = new ArrayList<>(preview.episodes().size());
        for (EpisodeDraft ep : preview.episodes()) {
            updatedEpisodes.add(ep.id().equals(episodeId) ? rebuilt.toDraft(ep.episodeNumber()) : ep);
        }
        List<CharacterDraft> updatedChars = characters.values().stream().map(MutableCharacter::toDraft).toList();
        List<LocationDraft> updatedLocs = locations.values().stream().map(MutableLocation::toDraft).toList();
        CoverageStats stats = computeStats(allNormalizedLines, updatedChars, updatedLocs, updatedEpisodes);
        return new Preview(preview.documentId(), preview.projectId(), preview.fileName(), preview.importMode(),
                preview.status(), preview.revision(), preview.sourceRevision(), buildWarning(stats, updatedEpisodes),
                preview.header(), stats, updatedChars, updatedLocs, updatedEpisodes, preview.confirmedAt());
    }

    /**
     * 按当前预览内容重新计算覆盖率与异常标记。
     *
     * @param normalizedText String 规范化原文
     * @param characters List&lt;CharacterDraft&gt; 人物列表
     * @param locations List&lt;LocationDraft&gt; 地点列表
     * @param episodes List&lt;EpisodeDraft&gt; 分集列表
     * @return CoverageStats 最新统计
     */
    public CoverageStats computeStats(String normalizedText, List<CharacterDraft> characters,
                                      List<LocationDraft> locations, List<EpisodeDraft> episodes) {
        return computeStats(splitLines(normalizedText), characters, locations, episodes);
    }

    /**
     * 生成非致命解析提示。
     *
     * @param stats CoverageStats 覆盖率统计
     * @param episodes List&lt;EpisodeDraft&gt; 分集列表
     * @return String 提示文案
     */
    public String buildWarning(CoverageStats stats, List<EpisodeDraft> episodes) {
        long abnormal = episodes.stream().filter(EpisodeDraft::needsAiReview).count();
        if (abnormal == 0 && stats.reviewLines() == 0) {
            return "";
        }
        return "共识别 " + stats.episodeCount() + " 集、" + stats.sceneCount() + " 场、" + stats.blockCount()
                + " 段正文；其中 " + abnormal + " 集建议核对或使用「AI 智能识别」（待核对 " + stats.reviewLines() + " 段）。";
    }

    /**
     * 将规范化原文切分为 1 起行列表。
     *
     * @param text String 规范化原文
     * @return List&lt;String&gt; 行列表
     */
    public List<String> splitLines(String text) {
        if (text == null || text.isEmpty()) {
            return List.of();
        }
        return List.of(text.split("\n", -1));
    }

    private CoverageStats computeStats(List<String> lines, List<CharacterDraft> characters,
                                       List<LocationDraft> locations, List<EpisodeDraft> episodes) {
        int totalLines = lines.size();
        int nonEmptyLines = 0;
        for (String line : lines) {
            if (StringUtils.hasText(line)) {
                nonEmptyLines++;
            }
        }
        int sceneCount = 0;
        int blockCount = 0;
        int reviewBlocks = 0;
        Set<Integer> classifiedLineNos = new LinkedHashSet<>();
        for (EpisodeDraft ep : episodes) {
            for (SceneDraft sc : ep.scenes()) {
                sceneCount++;
                if (sc.startLine() > 0 && sc.startLine() <= totalLines && StringUtils.hasText(lines.get(sc.startLine() - 1))) {
                    classifiedLineNos.add(sc.startLine());
                }
                for (BlockDraft blk : sc.blocks()) {
                    blockCount++;
                    if (blk.needsReview()) {
                        reviewBlocks++;
                    } else if (blk.startLine() > 0) {
                        for (int ln = blk.startLine(); ln <= Math.min(totalLines, Math.max(blk.startLine(), blk.endLine())); ln++) {
                            if (StringUtils.hasText(lines.get(ln - 1))) {
                                classifiedLineNos.add(ln);
                            }
                        }
                    }
                }
            }
        }
        int classifiedLines = classifiedLineNos.size();
        double rate = nonEmptyLines == 0 ? 100.0 : Math.min(100.0, Math.round(classifiedLines * 1000.0 / nonEmptyLines) / 10.0);
        return new CoverageStats(totalLines, nonEmptyLines, classifiedLines, reviewBlocks,
                episodes.size(), sceneCount, blockCount, characters.size(), locations.size(), rate);
    }

    private EpisodeHeading parseEpisodeHeading(String cleaned) {
        Matcher matcher = EPISODE_HEADER.matcher(cleaned);
        if (!matcher.matches()) {
            return null;
        }
        String rawNum = matcher.group(1) != null ? matcher.group(1)
                : (matcher.group(2) != null ? matcher.group(2) : matcher.group(3));
        String title = safeTrim(matcher.group(4));
        if (title.length() > 50 || endsWithSentencePunctuation(title)) {
            return null;
        }
        return new EpisodeHeading(parseChineseOrArabicNumber(rawNum), title);
    }

    private SceneHeading parseSceneHeading(String cleaned) {
        if (cleaned.length() > 120 || endsWithSentencePunctuation(cleaned)) {
            return null;
        }
        Matcher bracketed = BRACKETED_PIPE_SCENE.matcher(cleaned);
        if (bracketed.matches()) {
            String ioPart = safeTrim(bracketed.group(1));
            String location = safeTrim(bracketed.group(2));
            String time = safeTrim(bracketed.group(3));
            String io = parseInteriorExterior(ioPart);
            return new SceneHeading("", io, time, cleanLocationName(location));
        }
        Matcher en = EN_SCENE_HEADER.matcher(cleaned);
        if (en.matches()) {
            String code = safeTrim(en.group(1));
            String ioRaw = en.group(2);
            String location = safeTrim(en.group(3));
            String time = safeTrim(en.group(4));
            String io = parseInteriorExterior(ioRaw);
            return new SceneHeading(code, io, time, cleanLocationName(location));
        }
        Matcher cnNum = CN_NUMBERED_SCENE.matcher(cleaned);
        if (cnNum.matches()) {
            String code = cnNum.group(1).replaceAll("\\s+", "");
            String rest = safeTrim(cnNum.group(2));
            return parseChineseSceneMeta(code, rest);
        }
        Matcher cnNamed = CN_NAMED_SCENE.matcher(cleaned);
        if (cnNamed.matches()) {
            String code = cnNamed.group(1).replaceAll("\\s+", "");
            String rest = safeTrim(cnNamed.group(2));
            return parseChineseSceneMeta(code, rest);
        }
        return null;
    }

    private SceneHeading parseChineseSceneMeta(String code, String rest) {
        String io = "interior";
        if (IO_MIXED.matcher(rest).find()) {
            io = "mixed";
        } else if (IO_EXT.matcher(rest).find()) {
            io = "exterior";
        } else if (IO_INT.matcher(rest).find()) {
            io = "interior";
        }
        String time = "";
        Matcher timeMatcher = TIME_TOKEN.matcher(rest);
        if (timeMatcher.find()) {
            time = timeMatcher.group().trim();
        }
        String loc = rest;
        loc = IO_MIXED.matcher(loc).replaceAll(" ");
        loc = IO_INT.matcher(loc).replaceAll(" ");
        loc = IO_EXT.matcher(loc).replaceAll(" ");
        loc = TIME_TOKEN.matcher(loc).replaceAll(" ");
        loc = loc.replaceAll("[（()）\\[\\]【】/·—–\\-，,：:]+", " ").replaceAll("\\s+", " ").trim();
        return new SceneHeading(code, io, time, cleanLocationName(loc));
    }

    private DialogueLine parseSingleLineDialogue(String cleaned) {
        Matcher matcher = SINGLE_LINE_DIALOGUE.matcher(cleaned);
        if (!matcher.matches()) {
            return null;
        }
        String rawSpeaker = normalizeName(matcher.group(1));
        String qualifiers = safeTrim(matcher.group(2));
        String spoken = safeTrim(matcher.group(3));
        if (!StringUtils.hasText(rawSpeaker) || !StringUtils.hasText(spoken)) {
            return null;
        }
        String lower = rawSpeaker.toLowerCase(Locale.ROOT);
        if (NON_SPEAKER_LABELS.contains(lower)) {
            return null;
        }
        if (rawSpeaker.matches(".*[，。！？；\"'“”‘’<>《》].*") || rawSpeaker.matches("^[0-9△▲▶•*\\-].*")) {
            return null;
        }
        // 带角色名的 OS/VO/画外音/电话 统一保留为 dialogue，标记原样写入正文。
        String content = StringUtils.hasText(qualifiers) ? qualifiers + spoken : spoken;
        return new DialogueLine(rawSpeaker, content);
    }

    private MultiLineCue parseChineseMultiLineCue(String cleaned, List<String> lines, int index) {
        if (index + 1 >= lines.size() || cleaned.startsWith("△") || cleaned.startsWith("▲")
                || cleaned.startsWith("【") || cleaned.startsWith(">") || cleaned.startsWith("#")) {
            return null;
        }
        String speaker;
        String qualifier = "";
        Matcher withParen = CN_SPEAKER_CUE_WITH_PAREN.matcher(cleaned);
        if (withParen.matches()) {
            speaker = normalizeName(withParen.group(1));
            qualifier = safeTrim(withParen.group(2)).replaceAll("\\s+", "");
        } else {
            Matcher bare = CN_BARE_SPEAKER_CUE.matcher(cleaned);
            if (!bare.matches()) {
                return null;
            }
            speaker = normalizeName(bare.group(1));
            // 裸数字或超短无关符号不做无括号说话人判定，避免误切正文编号。
            if (speaker.matches("[0-9]+")) {
                return null;
            }
        }
        if (!StringUtils.hasText(speaker) || NON_SPEAKER_LABELS.contains(speaker.toLowerCase(Locale.ROOT))) {
            return null;
        }
        // 必须紧接非空对白或独立括号表演提示行（中间不隔空行）。
        String nextRaw = lines.get(index + 1);
        String nextCleaned = cleanLineForMatch(nextRaw);
        if (nextCleaned.isEmpty() || nextCleaned.startsWith("△") || nextCleaned.startsWith("▲")
                || nextCleaned.startsWith("【") || nextCleaned.startsWith(">") || nextCleaned.startsWith("#")
                || PURE_DIVIDER.matcher(nextCleaned).matches() || parseEpisodeHeading(nextCleaned) != null
                || parseSceneHeading(nextCleaned) != null || EPISODE_META_LINE.matcher(nextCleaned).matches()
                || EPISODE_END_MARKER.matcher(nextCleaned).matches() || HEADER_TITLE.matcher(nextCleaned).matches()
                || TRANSITION_LINE.matcher(nextCleaned).matches() || ACTION_PREFIX.matcher(nextCleaned).matches()) {
            return null;
        }
        StringBuilder content = new StringBuilder();
        if (StringUtils.hasText(qualifier)) {
            content.append(qualifier);
        }
        int cursor = index + 1;
        int endLine = index + 1;
        while (cursor < lines.size()) {
            String curRaw = lines.get(cursor);
            String curTrimmed = curRaw.trim();
            String curCleaned = cleanLineForMatch(curRaw);
            if (curCleaned.isEmpty() || curCleaned.startsWith("△") || curCleaned.startsWith("▲")
                    || curCleaned.startsWith("【") || PURE_DIVIDER.matcher(curCleaned).matches()
                    || parseEpisodeHeading(curCleaned) != null || parseSceneHeading(curCleaned) != null
                    || EPISODE_END_MARKER.matcher(curCleaned).matches()
                    || TRANSITION_LINE.matcher(curCleaned).matches()
                    || (cursor > index + 1 && (CN_SPEAKER_CUE_WITH_PAREN.matcher(curCleaned).matches()
                            || parseSingleLineDialogue(curCleaned) != null
                            || NARRATION_LINE.matcher(curCleaned).matches()
                            || isFollowingBareCue(curCleaned, lines, cursor)))) {
                break;
            }
            if (STANDALONE_PAREN.matcher(curCleaned).matches()) {
                content.append(curTrimmed);
            } else {
                if (content.length() > 0 && !content.toString().endsWith("）") && !content.toString().endsWith(")")) {
                    content.append('\n');
                }
                content.append(curTrimmed);
            }
            endLine = cursor + 1;
            cursor++;
        }
        if (endLine <= index + 1 || content.length() == 0) {
            return null;
        }
        return new MultiLineCue(speaker, content.toString().trim(), endLine);
    }

    private boolean parseCharacterBio(String documentId, Map<String, MutableCharacter> characters, String cleaned) {
        Matcher matcher = BIO_ENTRY.matcher(cleaned);
        if (!matcher.matches()) {
            return false;
        }
        String name = normalizeName(matcher.group(1));
        String meta = safeTrim(matcher.group(2));
        String desc = safeTrim(matcher.group(3));
        if (!StringUtils.hasText(name) || NON_SPEAKER_LABELS.contains(name.toLowerCase(Locale.ROOT))) {
            return false;
        }
        MutableCharacter character = ensureCharacter(documentId, characters, name);
        if (character == null) {
            return false;
        }
        if (StringUtils.hasText(meta)) {
            for (String part : meta.split("[，,/、；;\\s]+")) {
                String token = part.trim();
                if (token.matches("^[0-9]{1,3}岁$")) {
                    character.age = token;
                } else if (StringUtils.hasText(token)) {
                    String parsedGender = ScriptDtos.Character.normalizeGender(token);
                    if (StringUtils.hasText(parsedGender)) {
                        if (!StringUtils.hasText(character.gender)) {
                            character.gender = parsedGender;
                        }
                    } else {
                        character.identity = appendPipe(character.identity, token);
                    }
                }
            }
        }
        if (StringUtils.hasText(desc)) {
            character.backgroundStory = appendWithSpace(character.backgroundStory, desc);
        }
        return true;
    }

    private String stripSpeakerPrefixPreservingParenthetical(String verbatim, String speaker) {
        String trimmed = verbatim.trim();
        Matcher m = SINGLE_LINE_DIALOGUE.matcher(trimmed);
        if (m.matches()) {
            String candidate = normalizeName(m.group(1));
            if (normalizeKey(candidate).equals(normalizeKey(speaker))
                    || candidate.contains(speaker) || speaker.contains(candidate)) {
                String qual = safeTrim(m.group(2));
                String spoken = safeTrim(m.group(3));
                return StringUtils.hasText(qual) ? qual + spoken : spoken;
            }
        }
        // Fountain 两行格式：首行是角色提示行，余下是台词
        int nl = trimmed.indexOf('\n');
        if (nl > 0) {
            String first = cleanLineForMatch(trimmed.substring(0, nl));
            String rest = trimmed.substring(nl + 1).trim();
            Matcher cue = FOUNTAIN_CUE.matcher(first);
            if (cue.matches() && StringUtils.hasText(rest)) {
                String paren = cue.group(2) == null ? "" : "(" + cue.group(2).trim() + ")";
                return StringUtils.hasText(paren) ? paren + rest : rest;
            }
        }
        Matcher lead = LEADING_QUALIFIERS.matcher(trimmed);
        if (lead.matches()) {
            return trimmed;
        }
        return trimmed;
    }

    private boolean isFountainDialogueContinuation(String line) {
        String cleaned = cleanLineForMatch(line);
        if (cleaned.isEmpty()) {
            return false;
        }
        if (parseEpisodeHeading(cleaned) != null || parseSceneHeading(cleaned) != null
                || TRANSITION_LINE.matcher(cleaned).matches() || ACTION_PREFIX.matcher(cleaned).matches()) {
            return false;
        }
        return true;
    }

    private List<String> parseCastNames(String raw) {
        List<String> names = new ArrayList<>();
        for (String token : CAST_SPLIT.split(raw.trim())) {
            String cleaned = normalizeName(token.replaceAll("[（(][^）)]*[）)]", ""));
            if (StringUtils.hasText(cleaned) && cleaned.length() <= 16
                    && !NON_SPEAKER_LABELS.contains(cleaned.toLowerCase(Locale.ROOT))) {
                names.add(cleaned);
            }
        }
        return names;
    }

    private MutableScene ensureScene(String documentId, MutableEpisode episode, MutableScene current,
                                     int lineNo, int seq) {
        if (current != null) {
            return current;
        }
        MutableScene created = new MutableScene(
                stableId(documentId, "sc-auto:" + episode.id + ":" + lineNo),
                "", "场次 " + seq, "", "", "interior", "", lineNo, lineNo, true, "rule");
        episode.scenes.add(created);
        return created;
    }

    private MutableCharacter ensureCharacter(String documentId, Map<String, MutableCharacter> characters, String rawName) {
        String name = normalizeName(rawName);
        if (!StringUtils.hasText(name)) {
            return null;
        }
        String key = normalizeKey(name);
        return characters.computeIfAbsent(key, ignored ->
                new MutableCharacter(stableId(documentId, "char:" + key), name));
    }

    private MutableLocation ensureLocation(String documentId, Map<String, MutableLocation> locations,
                                           String rawName, String defaultTime) {
        String name = cleanLocationName(rawName);
        if (!StringUtils.hasText(name)) {
            return null;
        }
        String key = normalizeKey(name);
        return locations.computeIfAbsent(key, ignored ->
                new MutableLocation(stableId(documentId, "loc:" + key), name, safeTrim(defaultTime)));
    }

    private String buildSceneTitle(SceneHeading heading, int seq) {
        StringBuilder sb = new StringBuilder();
        if (StringUtils.hasText(heading.sceneCode())) {
            sb.append(heading.sceneCode());
        } else {
            sb.append("场次").append(seq);
        }
        if (StringUtils.hasText(heading.locationName())) {
            sb.append(' ').append(heading.locationName());
        }
        return sb.toString().length() > 160 ? sb.substring(0, 160) : sb.toString();
    }

    private String joinNonEmptyLines(List<String> lines, int startLine, int endLine) {
        StringBuilder sb = new StringBuilder();
        for (int ln = startLine; ln <= endLine; ln++) {
            String raw = lines.get(ln - 1).trim();
            if (raw.isEmpty()) {
                continue;
            }
            if (sb.length() > 0) {
                sb.append('\n');
            }
            sb.append(raw);
        }
        return sb.toString();
    }

    private String cleanLineForMatch(String raw) {
        if (raw == null) {
            return "";
        }
        String s = raw.trim();
        s = MD_PREFIX.matcher(s).replaceFirst("");
        s = stripWrappingBold(s);
        return s.trim();
    }

    private String stripWrappingBold(String text) {
        if (text.length() >= 4 && text.startsWith("**") && text.endsWith("**")) {
            return text.substring(2, text.length() - 2).trim();
        }
        return text;
    }

    private String normalizeName(String raw) {
        if (raw == null) {
            return "";
        }
        String cleaned = stripWrappingBold(raw.trim()).replaceAll("^[\\s*#•·\\-]+", "").replaceAll("[\\s*：:]+$", "");
        return cleaned.length() > 40 ? cleaned.substring(0, 40) : cleaned;
    }

    private String cleanLocationName(String raw) {
        String s = stripWrappingBold(safeTrim(raw)).replaceAll("[\\s]+", " ").trim();
        return s.length() > 80 ? s.substring(0, 80) : s;
    }

    private String normalizeKey(String name) {
        return name == null ? "" : name.replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
    }

    private boolean isFollowingBareCue(String curCleaned, List<String> lines, int cursor) {
        if (cursor + 1 >= lines.size()) {
            return false;
        }
        Matcher bare = CN_BARE_SPEAKER_CUE.matcher(curCleaned);
        if (!bare.matches() || curCleaned.matches("[0-9]+")
                || NON_SPEAKER_LABELS.contains(curCleaned.toLowerCase(Locale.ROOT))) {
            return false;
        }
        String next = cleanLineForMatch(lines.get(cursor + 1));
        return StringUtils.hasText(next) && !next.startsWith("△") && !next.startsWith("【");
    }

    private String parseInteriorExterior(String raw) {
        String s = safeTrim(raw).toUpperCase(Locale.ROOT);
        if (s.contains("内外") || (s.contains("内") && s.contains("外"))
                || IO_MIXED.matcher(s).find()) {
            return "mixed";
        }
        if (s.startsWith("EXT") || s.contains("外")) {
            return "exterior";
        }
        return "interior";
    }

    private String normalizeInteriorExterior(String raw) {
        String s = safeTrim(raw).toLowerCase(Locale.ROOT);
        return switch (s) {
            case "exterior", "外", "外景" -> "exterior";
            case "mixed", "内外", "内外景", "内/外" -> "mixed";
            default -> "interior";
        };
    }

    private String normalizeTagKind(String raw) {
        String s = safeTrim(raw).toLowerCase(Locale.ROOT);
        return switch (s) {
            case "episode", "scene", "action", "dialogue", "narration", "transition", "meta" -> s;
            default -> "action";
        };
    }

    private boolean endsWithSentencePunctuation(String text) {
        if (!StringUtils.hasText(text)) {
            return false;
        }
        char last = text.charAt(text.length() - 1);
        return last == '。' || last == '！' || last == '？' || last == '!' || last == '?';
    }

    private int parseChineseOrArabicNumber(String raw) {
        if (!StringUtils.hasText(raw)) {
            return 0;
        }
        String trimmed = raw.trim();
        if (trimmed.matches("[0-9]+")) {
            try {
                return Integer.parseInt(trimmed);
            } catch (NumberFormatException ignored) {
                return 0;
            }
        }
        int total = 0;
        int current = 0;
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            int digit = chineseDigit(ch);
            if (digit >= 0) {
                current = digit;
            } else {
                int unit = switch (ch) {
                    case '十' -> 10;
                    case '百' -> 100;
                    case '千' -> 1000;
                    case '万' -> 10000;
                    default -> 0;
                };
                if (unit == 10000) {
                    total = (total + current) * unit;
                    current = 0;
                } else if (unit > 0) {
                    total += (current == 0 ? 1 : current) * unit;
                    current = 0;
                }
            }
        }
        return total + current;
    }

    private int chineseDigit(char ch) {
        return switch (ch) {
            case '零', '〇' -> 0;
            case '一' -> 1;
            case '二', '两' -> 2;
            case '三' -> 3;
            case '四' -> 4;
            case '五' -> 5;
            case '六' -> 6;
            case '七' -> 7;
            case '八' -> 8;
            case '九' -> 9;
            default -> -1;
        };
    }

    private String safeTrim(String text) {
        return text == null ? "" : text.trim();
    }

    private void appendWithNewline(StringBuilder sb, String line) {
        if (sb.length() > 0 && !sb.toString().endsWith("\n")) {
            sb.append('\n');
        }
        sb.append(line);
    }

    private String appendPipe(String existing, String part) {
        return StringUtils.hasText(existing) ? existing + "、" + part : part;
    }

    private String appendWithSpace(String existing, String part) {
        return StringUtils.hasText(existing) ? existing + " " + part : part;
    }

    private String stableId(String documentId, String suffix) {
        return UUID.nameUUIDFromBytes(("direct-import:" + documentId + ":" + suffix)
                .getBytes(StandardCharsets.UTF_8)).toString();
    }

    private record EpisodeHeading(int number, String title) { }

    private record SceneHeading(String sceneCode, String interiorExterior, String timeDescription, String locationName) { }

    private record DialogueLine(String speaker, String content) { }

    private record MultiLineCue(String speaker, String content, int endLine) { }

    private static final class MutableCharacter {
        private final String id;
        private final String name;
        private String gender = "";
        private String identity = "";
        private String age = "";
        private String occupation = "";
        private String roleType = "";
        private String personality = "";
        private String appearanceDescription = "";
        private String backgroundStory = "";
        private String speechStyle = "";

        private MutableCharacter(String id, String name) {
            this.id = id;
            this.name = name;
        }

        private static MutableCharacter from(CharacterDraft draft) {
            MutableCharacter item = new MutableCharacter(draft.id(), draft.name());
            item.gender = ScriptDtos.Character.normalizeGender(draft.gender());
            item.identity = draft.identity() == null ? "" : draft.identity();
            item.age = draft.age() == null ? "" : draft.age();
            item.occupation = draft.occupation() == null ? "" : draft.occupation();
            item.roleType = draft.roleType() == null ? "" : draft.roleType();
            item.personality = draft.personality() == null ? "" : draft.personality();
            item.appearanceDescription = draft.appearanceDescription() == null ? "" : draft.appearanceDescription();
            item.backgroundStory = draft.backgroundStory() == null ? "" : draft.backgroundStory();
            item.speechStyle = draft.speechStyle() == null ? "" : draft.speechStyle();
            return item;
        }

        private CharacterDraft toDraft() {
            return new CharacterDraft(id, name, gender, identity, age, occupation, roleType,
                    personality, appearanceDescription, backgroundStory, speechStyle);
        }
    }

    private static final class MutableLocation {
        private final String id;
        private final String name;
        private String defaultTime;
        private String atmosphere = "";
        private String spacePurpose = "";

        private MutableLocation(String id, String name, String defaultTime) {
            this.id = id;
            this.name = name;
            this.defaultTime = defaultTime;
        }

        private static MutableLocation from(LocationDraft draft) {
            MutableLocation item = new MutableLocation(draft.id(), draft.name(),
                    draft.defaultTime() == null ? "" : draft.defaultTime());
            item.atmosphere = draft.atmosphere() == null ? "" : draft.atmosphere();
            item.spacePurpose = draft.spacePurpose() == null ? "" : draft.spacePurpose();
            return item;
        }

        private LocationDraft toDraft() {
            return new LocationDraft(id, name, defaultTime, atmosphere, spacePurpose);
        }
    }

    private static final class MutableScene {
        private final String id;
        private final String sceneCode;
        private final String title;
        private String locationId;
        private String locationName;
        private final String interiorExterior;
        private String timeDescription;
        private final int startLine;
        private int endLine;
        private boolean needsReview;
        private final String sourceMethod;
        private final Set<String> characterIds = new LinkedHashSet<>();
        private final List<BlockDraft> blocks = new ArrayList<>();

        private MutableScene(String id, String sceneCode, String title, String locationId, String locationName,
                             String interiorExterior, String timeDescription, int startLine, int endLine,
                             boolean needsReview, String sourceMethod) {
            this.id = id;
            this.sceneCode = sceneCode;
            this.title = title;
            this.locationId = locationId;
            this.locationName = locationName;
            this.interiorExterior = interiorExterior;
            this.timeDescription = timeDescription;
            this.startLine = startLine;
            this.endLine = endLine;
            this.needsReview = needsReview;
            this.sourceMethod = sourceMethod;
        }

        private SceneDraft toDraft() {
            return new SceneDraft(id, sceneCode, title, locationId, locationName, interiorExterior,
                    timeDescription, "", startLine, endLine, needsReview, sourceMethod,
                    List.copyOf(characterIds), List.copyOf(blocks));
        }
    }

    private static final class MutableEpisode {
        private final String id;
        private final int episodeNumber;
        private String title;
        private String summary = "";
        private final int startLine;
        private int endLine;
        private final String sourceMethod;
        private final List<MutableScene> scenes = new ArrayList<>();

        private MutableEpisode(String id, int episodeNumber, String title, int startLine, int endLine,
                               String sourceMethod) {
            this.id = id;
            this.episodeNumber = episodeNumber;
            this.title = title;
            this.startLine = startLine;
            this.endLine = endLine;
            this.sourceMethod = sourceMethod;
        }

        private EpisodeDraft toDraft(int normalizedEpisodeNumber) {
            List<SceneDraft> sceneDrafts = scenes.stream().map(MutableScene::toDraft).toList();
            int blockCount = 0;
            int reviewCount = 0;
            boolean missingMeta = sceneDrafts.isEmpty();
            for (SceneDraft sc : sceneDrafts) {
                blockCount += sc.blocks().size();
                if (sc.needsReview() || !StringUtils.hasText(sc.locationId()) || !StringUtils.hasText(sc.timeDescription())) {
                    missingMeta = true;
                }
                for (BlockDraft blk : sc.blocks()) {
                    if (blk.needsReview()) {
                        reviewCount++;
                    }
                }
            }
            boolean needsAi = !"ai".equals(sourceMethod) && (missingMeta || reviewCount > 0);
            int num = episodeNumber > 0 ? episodeNumber : normalizedEpisodeNumber;
            return new EpisodeDraft(id, num, title, summary, startLine, endLine,
                    sceneDrafts.size(), blockCount, reviewCount, needsAi, sourceMethod, sceneDrafts);
        }
    }
}
