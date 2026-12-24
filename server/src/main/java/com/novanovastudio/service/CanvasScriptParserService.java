package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.CanvasScriptDtos.ParsedCanvasScript;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptAssetMeta;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptEpisodeMeta;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptSceneMeta;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptSection;
import com.novanovastudio.dto.ScriptDirectImportDtos.BlockDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.CharacterDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.EpisodeDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.LocationDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.Preview;
import com.novanovastudio.dto.ScriptDirectImportDtos.SceneDraft;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.codec.multipart.FilePart;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 画布剧本文件上传与结构快解析服务。
 * <p>
 * 复用现有 {@link ScriptSourceParser}（Apache POI）提取 doc/docx/txt/md 正文，
 * 优先按剧本五大板块（故事大纲、人物小传、场景设计、道具设计、分集剧本）切分章节，
 * 同时调用 {@link ScriptDirectImportParser} 提取分集、场次与资产清单。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 12:18
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CanvasScriptParserService {

    /** 允许上传的剧本文件扩展名。 */
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of("doc", "docx", "txt", "md");

    /** 剧本展示日期格式。 */
    private static final DateTimeFormatter DATE_FORMATTER = DateTimeFormatter.ofPattern("yyyy/MM/dd");

    /** 一级/二级 Markdown 标题匹配。 */
    private static final Pattern TOP_HEADING = Pattern.compile("^(#{1,2})[ \\t]+(.+?)[ \\t]*$");

    /** 书名号标题提取。 */
    private static final Pattern BOOK_TITLE = Pattern.compile("《([^》]{1,60})》");

    /** 资产条目子标题（### / #### 名称）。 */
    private static final Pattern ASSET_SUB_HEADING = Pattern.compile("^#{2,4}[ \\t]+(.+?)[ \\t]*$");

    /** 列表加粗资产条目（- **名称**：描述）。 */
    private static final Pattern ASSET_BULLET_ENTRY = Pattern.compile(
            "^[-*•·][ \\t]+\\*{1,2}([^*：:\\n]{1,32})\\*{1,2}[ \\t]*[：:]?[ \\t]*(.*)$");

    /** 分集标题行，用于在非分集板块后自动切入「分集剧本」。 */
    private static final Pattern EPISODE_HEADING_LINE = Pattern.compile(
            "^(?:#{1,6}[ \\t]+)?(?:第\\s*[0-9一二三四五六七八九十百千万零〇两]+\\s*集|Episode\\s+[0-9]+|EP\\.?\\s*[0-9]+)(?:\\s|[《：:·—\\-_｜|]|$).*",
            Pattern.CASE_INSENSITIVE);

    /** 无 Markdown 符号的块级资产属性前缀行。 */
    private static final Pattern ASSET_ATTR_LINE = Pattern.compile(
            "^(?:[-*•·]\\s+)?(?:设定|人物设定|角色设定|性格|能力|外貌|年龄|身份|职业|标签|背景|类型|作用|戏剧作用|功能|氛围|空间|描述|简介)[：:]");

    /** 资产清单类泛标题，避免误识别为具体资产名。 */
    private static final Set<String> GENERIC_ASSET_HEADINGS = Set.of(
            "人物清单", "角色清单", "人物表", "角色表", "人物小传", "角色设计",
            "场景清单", "场景表", "场景设计", "地点清单",
            "道具清单", "道具表", "道具设计", "物品清单", "关键道具");

    /** 通用原文提取器（Apache POI + 编码检测）。 */
    private final ScriptSourceParser scriptSourceParser;

    /** 确定性剧本规则解析器。 */
    private final ScriptDirectImportParser directImportParser;

    /**
     * 解析用户上传的 doc/docx/txt/md 剧本文件。
     *
     * @param filePart 上传文件流
     * @return 解析完成的画布剧本结构
     */
    public Mono<ParsedCanvasScript> parseUploadedFile(FilePart filePart) {
        String originalFileName = filePart == null || !StringUtils.hasText(filePart.filename())
                ? "script.txt"
                : Path.of(filePart.filename()).getFileName().toString();
        String extension = extractExtension(originalFileName);
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "仅支持上传 doc、docx、txt、md 格式的剧本文件"));
        }
        return Mono.fromCallable(() -> Files.createTempFile("novanova-canvas-script-", "." + extension))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(tempFile -> filePart.transferTo(tempFile)
                        .then(Mono.fromCallable(() -> {
                            ScriptSourceParser.ParsedSource parsed = scriptSourceParser.parse(tempFile, extension, null, "script");
                            return parseMarkdownOrText(parsed.text(), originalFileName, extension);
                        }).subscribeOn(Schedulers.boundedElastic()))
                        .doFinally(signal -> deleteTempFileQuietly(tempFile)));
    }

    /**
     * 将规范化后的剧本 Markdown / 纯文本确定性解析为画布剧本结构。
     *
     * @param normalizedText 规范化正文（LF 换行）
     * @param fileName 原始文件名
     * @param sourceFormat 文件扩展名（doc / docx / txt / md）
     * @return 解析完成的画布剧本数据
     */
    public ParsedCanvasScript parseMarkdownOrText(String normalizedText, String fileName, String sourceFormat) {
        String text = normalizedText == null ? "" : normalizedText.replace("\r\n", "\n").replace('\r', '\n').trim();
        if (text.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "剧本文本不能为空");
        }
        String safeFileName = StringUtils.hasText(fileName) ? fileName.trim() : "未命名剧本.md";
        String defaultTitle = stripExtension(safeFileName);

        // 1. 先尝试按五大剧本板块（故事大纲、人物小传、场景设计、道具设计、分集剧本）切分。
        List<ScriptSection> sectionList = extractTopSections(text);
        boolean hasStructuredSections = sectionList.stream()
                .anyMatch(section -> Set.of("outline", "characters", "scenes", "props", "episodes").contains(section.key()));

        // 2. 构建用于直导解析器提取分集/场次的文本范围（有独立分集板块时优先用该板块避免大纲误匹配）。
        String episodeSource = text;
        if (hasStructuredSections) {
            episodeSource = sectionList.stream()
                    .filter(section -> "episodes".equals(section.key()))
                    .map(ScriptSection::content)
                    .findFirst()
                    .orElse(text);
        }
        Preview preview = directImportParser.parse("canvas-script", "canvas", safeFileName, defaultTitle, episodeSource, 1L);

        String title = resolveTitle(text, preview, defaultTitle);
        List<ScriptEpisodeMeta> episodes = convertEpisodes(preview, episodeSource);

        // 3. 若文档未包含五大固定板块，则按直导解析结果补齐可浏览章节，并完整保留正文。
        if (!hasStructuredSections) {
            sectionList = buildFallbackSections(text, preview);
        }

        // 4. 合并规则章节资产与直导解析器识别的人物/场景。
        List<ScriptAssetMeta> assets = mergeAssets(sectionList, preview);

        String createdDate = LocalDate.now().format(DATE_FORMATTER);
        String format = StringUtils.hasText(sourceFormat) ? sourceFormat.toLowerCase(Locale.ROOT) : extractExtension(safeFileName);
        log.info("画布剧本解析完成: fileName={}, title={}, sections={}, episodes={}, assets={}",
                safeFileName, title, sectionList.size(), episodes.size(), assets.size());
        return new ParsedCanvasScript(title, createdDate, safeFileName, format, text, sectionList, episodes, assets);
    }

    /** 按一级/二级标题或固定中文板块名识别剧本章节。 */
    private List<ScriptSection> extractTopSections(String text) {
        String[] lines = text.split("\n", -1);
        List<ScriptSection> sections = new ArrayList<>();
        String currentKey = null;
        String currentTitle = null;
        StringBuilder currentBody = new StringBuilder();
        int index = 0;

        for (String line : lines) {
            String trimmed = line.trim();
            String detectedTitle = null;
            Matcher headingMatcher = TOP_HEADING.matcher(trimmed);
            if (headingMatcher.matches()) {
                detectedTitle = stripMarkdownTitleDecorations(headingMatcher.group(2));
            } else if (matchCanonicalSectionKey(trimmed) != null && trimmed.length() <= 16) {
                detectedTitle = trimmed;
            }
            String matchedKey = detectedTitle == null ? null : matchCanonicalSectionKey(detectedTitle);
            if (matchedKey != null) {
                if (currentTitle != null && !currentBody.toString().trim().isEmpty()) {
                    sections.add(new ScriptSection("sec-" + (++index), currentKey, currentTitle, currentBody.toString().trim()));
                }
                currentKey = matchedKey;
                currentTitle = canonicalSectionTitle(matchedKey);
                currentBody = new StringBuilder();
                currentBody.append("# ").append(currentTitle).append("\n\n");
                continue;
            }
            if (currentTitle != null && !"episodes".equals(currentKey) && EPISODE_HEADING_LINE.matcher(trimmed).matches()) {
                if (!currentBody.toString().trim().isEmpty()) {
                    sections.add(new ScriptSection("sec-" + (++index), currentKey, currentTitle, currentBody.toString().trim()));
                }
                currentKey = "episodes";
                currentTitle = canonicalSectionTitle("episodes");
                currentBody = new StringBuilder();
                currentBody.append("# ").append(currentTitle).append("\n\n");
                currentBody.append(line).append('\n');
                continue;
            }
            if (currentTitle != null) {
                currentBody.append(line).append('\n');
            }
        }
        if (currentTitle != null && !currentBody.toString().trim().isEmpty()) {
            sections.add(new ScriptSection("sec-" + (++index), currentKey, currentTitle, currentBody.toString().trim()));
        }
        return sections;
    }

    /** 无固定五大板块时构造默认章节，确保完整原文不丢失。 */
    private List<ScriptSection> buildFallbackSections(String text, Preview preview) {
        List<ScriptSection> sections = new ArrayList<>();
        String synopsis = preview.header() == null ? "" : trimToEmpty(preview.header().synopsis());
        if (!synopsis.isEmpty()) {
            sections.add(new ScriptSection("sec-outline", "outline", "故事大纲", "# 故事大纲\n\n" + synopsis));
        }
        if (preview.characters() != null && !preview.characters().isEmpty()) {
            StringBuilder charMd = new StringBuilder("# 人物小传\n\n");
            for (CharacterDraft character : preview.characters()) {
                charMd.append("### ").append(character.name()).append("\n\n");
                if (StringUtils.hasText(character.backgroundStory())) {
                    charMd.append(character.backgroundStory().trim()).append("\n\n");
                } else if (StringUtils.hasText(character.identity())) {
                    charMd.append("- 身份：").append(character.identity().trim()).append("\n\n");
                }
            }
            sections.add(new ScriptSection("sec-characters", "characters", "人物小传", charMd.toString().trim()));
        }
        if (preview.locations() != null && !preview.locations().isEmpty()) {
            StringBuilder sceneMd = new StringBuilder("# 场景设计\n\n");
            for (LocationDraft location : preview.locations()) {
                sceneMd.append("### ").append(location.name()).append("\n\n");
                if (StringUtils.hasText(location.atmosphere())) {
                    sceneMd.append("- 氛围：").append(location.atmosphere().trim()).append("\n");
                }
                if (StringUtils.hasText(location.spacePurpose())) {
                    sceneMd.append("- 用途：").append(location.spacePurpose().trim()).append("\n");
                }
                sceneMd.append('\n');
            }
            sections.add(new ScriptSection("sec-scenes", "scenes", "场景设计", sceneMd.toString().trim()));
        }
        sections.add(new ScriptSection("sec-episodes", "episodes", "分集剧本", text));
        return sections;
    }

    /** 将直导预览结果转换为简洁的分集/场次元数据。 */
    private List<ScriptEpisodeMeta> convertEpisodes(Preview preview, String episodeSource) {
        String[] sourceLines = episodeSource.split("\n", -1);
        Map<String, String> characterNamesById = new LinkedHashMap<>();
        if (preview.characters() != null) {
            for (CharacterDraft character : preview.characters()) {
                characterNamesById.put(character.id(), character.name());
            }
        }
        List<ScriptEpisodeMeta> result = new ArrayList<>();
        List<EpisodeDraft> draftEpisodes = preview.episodes() == null ? List.of() : preview.episodes();
        for (EpisodeDraft ep : draftEpisodes) {
            List<ScriptSceneMeta> scenes = new ArrayList<>();
            if (ep.scenes() != null) {
                for (SceneDraft scene : ep.scenes()) {
                    List<String> cast = new ArrayList<>();
                    if (scene.characterIds() != null) {
                        for (String charId : scene.characterIds()) {
                            String charName = characterNamesById.get(charId);
                            if (StringUtils.hasText(charName) && !cast.contains(charName)) {
                                cast.add(charName);
                            }
                        }
                    }
                    String sceneText = sliceLines(sourceLines, scene.startLine(), scene.endLine());
                    if (sceneText.isBlank()) {
                        sceneText = joinBlocks(scene.blocks());
                    }
                    scenes.add(new ScriptSceneMeta(
                            trimToEmpty(scene.sceneCode()),
                            trimToEmpty(scene.title()),
                            trimToEmpty(scene.locationName()),
                            trimToEmpty(scene.timeDescription()),
                            trimToEmpty(scene.interiorExterior()),
                            cast,
                            sceneText.trim()));
                }
            }
            String epRaw = sliceLines(sourceLines, ep.startLine(), ep.endLine()).trim();
            if (epRaw.isEmpty()) {
                epRaw = scenes.stream().map(ScriptSceneMeta::content).reduce((a, b) -> a + "\n\n" + b).orElse("");
            }
            result.add(new ScriptEpisodeMeta(
                    Math.max(1, ep.episodeNumber()),
                    StringUtils.hasText(ep.title()) ? ep.title().trim() : "第" + ep.episodeNumber() + "集",
                    trimToEmpty(ep.summary()),
                    scenes,
                    epRaw));
        }
        return result;
    }

    /** 合并结构化章节与直导解析结果中的去重资产（人物、场景、道具）。 */
    private List<ScriptAssetMeta> mergeAssets(List<ScriptSection> sections, Preview preview) {
        Map<String, ScriptAssetMeta> merged = new LinkedHashMap<>();
        for (ScriptSection section : sections) {
            String kind = switch (section.key()) {
                case "characters" -> "character";
                case "scenes" -> "scene";
                case "props" -> "prop";
                default -> null;
            };
            if (kind == null) {
                continue;
            }
            for (ScriptAssetMeta parsed : parseAssetsFromSectionMarkdown(kind, section.content())) {
                putAsset(merged, parsed);
            }
        }
        if (preview.characters() != null) {
            for (CharacterDraft c : preview.characters()) {
                String desc = firstNonBlank(c.backgroundStory(), c.appearanceDescription(), c.personality(), c.identity());
                putAsset(merged, new ScriptAssetMeta("character", c.name(), desc));
            }
        }
        if (preview.locations() != null) {
            for (LocationDraft l : preview.locations()) {
                String desc = firstNonBlank(l.atmosphere(), l.spacePurpose(), l.defaultTime());
                putAsset(merged, new ScriptAssetMeta("scene", l.name(), desc));
            }
        }
        return List.copyOf(merged.values());
    }

    /** 从单个资产章节的 Markdown 中抽取名称与描述。 */
    private List<ScriptAssetMeta> parseAssetsFromSectionMarkdown(String kind, String markdown) {
        List<ScriptAssetMeta> list = new ArrayList<>();
        String[] lines = markdown.split("\n", -1);
        String currentName = null;
        StringBuilder currentDesc = new StringBuilder();

        for (int i = 0; i < lines.length; i++) {
            String trimmed = lines[i].trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            Matcher subHeading = ASSET_SUB_HEADING.matcher(trimmed);
            if (subHeading.matches()) {
                String heading = stripMarkdownTitleDecorations(subHeading.group(1));
                if (GENERIC_ASSET_HEADINGS.contains(heading) || heading.startsWith("#")) {
                    continue;
                }
                if (currentName != null) {
                    list.add(new ScriptAssetMeta(kind, currentName, currentDesc.toString().trim()));
                }
                currentName = heading;
                currentDesc = new StringBuilder();
                continue;
            }
            if (isPlainAssetNameLine(lines, i)) {
                if (currentName != null) {
                    list.add(new ScriptAssetMeta(kind, currentName, currentDesc.toString().trim()));
                }
                currentName = trimmed;
                currentDesc = new StringBuilder();
                continue;
            }
            if (currentName == null) {
                Matcher bullet = ASSET_BULLET_ENTRY.matcher(trimmed);
                if (bullet.matches()) {
                    String candidate = bullet.group(1).trim();
                    if (!GENERIC_ASSET_HEADINGS.contains(candidate) && candidate.length() <= 24) {
                        list.add(new ScriptAssetMeta(kind, candidate, bullet.group(2).trim()));
                    }
                }
                continue;
            }
            String cleanLine = trimmed.replaceAll("^[-*•·]\\s+", "");
            if (currentDesc.length() < 600) {
                if (currentDesc.length() > 0) {
                    currentDesc.append('；');
                }
                currentDesc.append(cleanLine);
            }
        }
        if (currentName != null) {
            list.add(new ScriptAssetMeta(kind, currentName, currentDesc.toString().trim()));
        }
        return list;
    }

    private void putAsset(Map<String, ScriptAssetMeta> target, ScriptAssetMeta candidate) {
        String name = trimToEmpty(candidate.name());
        if (name.isEmpty() || GENERIC_ASSET_HEADINGS.contains(name)) {
            return;
        }
        String key = candidate.kind() + "\u0000" + name;
        ScriptAssetMeta existing = target.get(key);
        if (existing == null || trimToEmpty(candidate.description()).length() > trimToEmpty(existing.description()).length()) {
            target.put(key, new ScriptAssetMeta(candidate.kind(), name, trimToEmpty(candidate.description())));
        }
    }

    private String resolveTitle(String text, Preview preview, String defaultTitle) {
        Matcher bookMatcher = BOOK_TITLE.matcher(text.length() > 400 ? text.substring(0, 400) : text);
        if (bookMatcher.find()) {
            return bookMatcher.group(1).trim();
        }
        if (preview.header() != null && StringUtils.hasText(preview.header().title())) {
            return preview.header().title().trim();
        }
        return StringUtils.hasText(defaultTitle) ? defaultTitle : "未命名剧本";
    }

    /** 判断当前行是否为无 Markdown 标记的独立资产名行（下一非空行需为设定/性格/能力等属性行）。 */
    private static boolean isPlainAssetNameLine(String[] lines, int index) {
        String candidate = lines[index].trim();
        if (candidate.isEmpty() || candidate.length() > 12 || GENERIC_ASSET_HEADINGS.contains(candidate)) {
            return false;
        }
        if (candidate.startsWith("#") || candidate.startsWith("-") || candidate.startsWith("*") || candidate.startsWith("•")) {
            return false;
        }
        if (candidate.matches(".*[：:，。；！？、（）()\\[\\]【】].*")) {
            return false;
        }
        for (int next = index + 1; next < lines.length; next++) {
            String nextTrimmed = lines[next].trim();
            if (nextTrimmed.isEmpty()) {
                continue;
            }
            return ASSET_ATTR_LINE.matcher(nextTrimmed).find();
        }
        return false;
    }

    private static String matchCanonicalSectionKey(String heading) {
        String cleaned = heading.replaceAll("^[\\d一二三四五六七八九十]+[、.．\\s]+", "")
                .replaceAll("^[【\\[]\\s*", "")
                .replaceAll("\\s*[】\\]]$", "")
                .replaceAll("[：:]+$", "")
                .trim();
        return switch (cleaned) {
            case "故事大纲", "剧情大纲", "大纲", "故事梗概", "剧情简介" -> "outline";
            case "人物小传", "人物设定", "角色小传", "角色设定", "人物设计", "角色设计", "人物表", "角色表", "人物清单", "角色清单" -> "characters";
            case "场景设计", "场景设定", "场景清单", "主要场景" -> "scenes";
            case "道具设计", "道具设定", "道具清单", "关键道具", "物品设计" -> "props";
            case "分集剧本", "剧本正文", "正文", "剧集正文", "分场剧本" -> "episodes";
            default -> null;
        };
    }

    private static String canonicalSectionTitle(String key) {
        return switch (key) {
            case "outline" -> "故事大纲";
            case "characters" -> "人物小传";
            case "scenes" -> "场景设计";
            case "props" -> "道具设计";
            case "episodes" -> "分集剧本";
            default -> "正文";
        };
    }

    private static String sliceLines(String[] lines, int startLine, int endLine) {
        if (lines.length == 0 || startLine <= 0 || endLine < startLine) {
            return "";
        }
        int from = Math.max(0, startLine - 1);
        int to = Math.min(lines.length, endLine);
        if (from >= to) {
            return "";
        }
        StringBuilder builder = new StringBuilder();
        for (int i = from; i < to; i++) {
            if (i > from) {
                builder.append('\n');
            }
            builder.append(lines[i]);
        }
        return builder.toString();
    }

    private static String joinBlocks(List<BlockDraft> blocks) {
        if (blocks == null || blocks.isEmpty()) {
            return "";
        }
        StringBuilder builder = new StringBuilder();
        for (BlockDraft block : blocks) {
            if (StringUtils.hasText(block.content())) {
                if (builder.length() > 0) {
                    builder.append('\n');
                }
                builder.append(block.content().trim());
            }
        }
        return builder.toString();
    }

    private static String stripMarkdownTitleDecorations(String value) {
        return value.replaceAll("^#{1,6}[ \\t]+", "")
                .replaceAll("[ \\t]+#+$", "")
                .replaceAll("^\\*+|\\*+$", "")
                .trim();
    }

    private static String extractExtension(String fileName) {
        int dot = fileName.lastIndexOf('.');
        if (dot < 0 || dot == fileName.length() - 1) {
            return "";
        }
        return fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String stripExtension(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot).trim() : fileName.trim();
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    private static String trimToEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static void deleteTempFileQuietly(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (IOException ex) {
            log.warn("清理临时剧本文件失败: path={}, message={}", path, ex.getMessage());
        }
    }
}
