package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.repository.ComicDramaRepository.ShotReferenceImage;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.util.StringUtils;

/**
 * 漫剧提示词正文与系统参考图片说明的确定性组装、名称清洗、首帧裁剪及快照校验。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-28 10:00
 */
public final class ComicDramaPromptReferences {

    /** 资产版本属于默认命名时，展示与提示词中省略版本后缀。 */
    private static final Set<String> DEFAULT_VERSION_NAMES = Set.of(
            "初始版本", "默认外观", "默认版本", "default");

    /** 从旧格式拼接名中剥离默认版本后缀的正则。 */
    private static final Pattern TRAILING_DEFAULT_VERSION_PATTERN = Pattern.compile(
            "\\s*[-—－]\\s*(?:初始版本|默认外观|默认版本|default)\\s*$", Pattern.CASE_INSENSITIVE);

    /** 方案 A 时间轴标题定位正则（兼容单换行或多换行），用于将【参考资产】稳定插在分镜时间轴之前。 */
    private static final Pattern TIMELINE_SECTION_HEADER_PATTERN = Pattern.compile(
            "\\n+(?=【分镜时间轴)");

    /** 剥离已存在的【参考资产】只读说明段（单行受控正文，避免误吞后续非【标题行）。 */
    private static final Pattern REFERENCE_SECTION_PATTERN = Pattern.compile(
            "(?:^|\\n)[ \\t]*【参考资产】[ \\t]*\\n[^\\n【]*");

    /** 剥离【声音设计】及其后续段落，供静态首帧图裁剪使用。 */
    private static final Pattern SOUND_SECTION_FROM_HEADER_PATTERN = Pattern.compile(
            "\\n+[ \\t]*【声音设计】[\\s\\S]*$");

    /** 剥离【字幕约束】段，供静态首帧图裁剪使用。 */
    private static final Pattern SUBTITLE_SECTION_PATTERN = Pattern.compile(
            "\\n+[ \\t]*【字幕约束】\\s*(?:\\n[^\\n【]*)*");

    /** 静态首帧图中移除纯音频负向约束短语。 */
    private static final Pattern AUDIO_ONLY_CONSTRAINT_PATTERN = Pattern.compile(
            "(?:无背景音乐|无配乐|保留环境音|无音效|无需人声|不要背景音乐)[、，,；;。]*");

    /** 方案 A 时间轴单行提取，用于首帧图截取第 1 段定格画面。 */
    private static final Pattern FIRST_TIMELINE_SLICE_PATTERN = Pattern.compile(
            "^(?:\\d+(?:\\.\\d+)?\\s*[-~～—至到]\\s*\\d+(?:\\.\\d+)?\\s*秒)\\s*(?:[（(]([^）)\\r\\n]+)[）)])?\\s*[：:]\\s*(.+)$");

    /** 正文行内图片引用正则，兼容 @图片1 或 @图片1（陈钥）。 */
    private static final Pattern INLINE_IMAGE_REF_PATTERN = Pattern.compile(
            "@图片(\\d+)(?:[（(]([^）)\\r\\n]{1,40})[）)])?");

    /** 移除分镜首帧引用时，优先清理完整首帧引导短语。 */
    private static final Pattern FIRST_FRAME_PHRASE_PATTERN = Pattern.compile(
            "以\\s*@图片(%d)(?:[（(][^）)\\r\\n]{1,40}[）)])?\\s*为(?:首帧|初始画面|开场帧)[，,、；;\\s]*");

    /** 禁止实例化纯函数工具类。 */
    private ComicDramaPromptReferences() {
    }

    /**
     * 格式化资产展示名称：单资产模式下仅返回纯净资产主名称（主名称为空时回退清洗后的版本名）。
     *
     * @param assetName 资产主名称
     * @param versionName 资产版本名称
     * @return 清洗后的资产名称
     */
    public static String formatAssetDisplayName(String assetName, String versionName) {
        String base = cleanDisplayName(assetName);
        if (!base.isEmpty()) {
            return base;
        }
        return cleanDisplayName(versionName);
    }

    /**
     * 剥离已拼接名称末尾的默认版本后缀（如“陈钥-初始版本” -> “陈钥”）。
     *
     * @param rawName 原始名称
     * @return 清洗后的名称
     */
    static String cleanDisplayName(String rawName) {
        if (rawName == null) {
            return "";
        }
        String trimmed = rawName.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        return TRAILING_DEFAULT_VERSION_PATTERN.matcher(trimmed).replaceFirst("").trim();
    }

    /**
     * 确定性剥离正文中的【参考资产】只读说明段，防止多次保存或助手编辑时无限叠加。
     *
     * @param text 原始提示词文本
     * @return 不含【参考资产】段落的正文
     */
    public static String stripReferenceSection(String text) {
        if (!StringUtils.hasText(text)) {
            return text == null ? "" : text.trim();
        }
        String normalized = text.replace("\r\n", "\n").replace('\r', '\n');
        String stripped = REFERENCE_SECTION_PATTERN.matcher(normalized).replaceAll("\n");
        return stripped.replaceAll("\\n{3,}", "\n\n").trim();
    }

    /**
     * 按实际提交顺序记录稳定图片身份，不记录会刷新的签名地址。
     *
     * @param references 已选中的有序图片
     * @return 有序图片映射
     */
    static JSONArray mapping(List<ShotReferenceImage> references) {
        JSONArray mapping = new JSONArray();
        if (references == null) {
            return mapping;
        }
        for (ShotReferenceImage image : references) {
            JSONObject entry = new JSONObject();
            entry.put("imageNumber", mapping.size() + 1);
            entry.put("sourceType", image.sourceType());
            entry.put("sourceId", image.sourceId());
            entry.put("assetType", image.assetType());
            entry.put("mediaId", image.mediaId());
            entry.put("name", cleanDisplayName(image.reference().name()));
            entry.put("purpose", purpose(image.assetType()));
            entry.put("role", image.reference().role());
            if (StringUtils.hasText(image.reference().storageKey())) {
                entry.put("storageKey", image.reference().storageKey());
            } else {
                entry.put("url", image.reference().url());
            }
            mapping.add(entry);
        }
        return mapping;
    }

    /**
     * 构造提供给分镜提示词 Agent 的有序参考图标签列表，便于正文直接行内绑定 @图片N。
     *
     * @param references 当前镜头可用有序图片
     * @return 有序参考图列表
     */
    static List<StoryboardDtos.PromptReferenceImage> agentReferenceImages(List<ShotReferenceImage> references) {
        if (references == null || references.isEmpty()) {
            return List.of();
        }
        List<StoryboardDtos.PromptReferenceImage> result = new ArrayList<>(references.size());
        for (int index = 0; index < references.size(); index++) {
            ShotReferenceImage image = references.get(index);
            result.add(new StoryboardDtos.PromptReferenceImage(
                    "@图片" + (index + 1),
                    image.assetType(),
                    cleanDisplayName(image.reference().name()),
                    purpose(image.assetType())));
        }
        return List.copyOf(result);
    }

    /**
     * 按资产类型说明图片用途，避免把多个角色都标为主要人物。
     *
     * @param assetType 资产或分镜类型
     * @return 图片用途
     * @throws BusinessException 图片来源类型不受支持
     */
    private static String purpose(String assetType) {
        return switch (assetType) {
            case "character" -> "外观与服装参考";
            case "scene" -> "背景与环境参考";
            case "prop" -> "外观参考";
            case "storyboard" -> "首帧与构图参考";
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的参考图片资产类型：" + assetType);
        };
    }

    /**
     * 创建与当前有序图片绑定的提示词快照。
     *
     * @param body 可编辑正文
     * @param references 实际图片顺序
     * @param source 原有业务来源快照
     * @return 正文、系统说明与映射快照
     */
    static JSONObject snapshot(String body, List<ShotReferenceImage> references, JSONObject source) {
        JSONObject snapshot = source == null ? new JSONObject() : new JSONObject(source);
        snapshot.put("promptBody", stripReferenceSection(body));
        JSONArray mapping = mapping(references);
        snapshot.put("referenceImages", mapping);
        String instructions = mapping.stream().map(value -> {
            JSONObject image = (JSONObject) value;
            int number = image.getIntValue("imageNumber");
            String name = image.getString("name");
            String purpose = image.getString("purpose");
            return switch (image.getString("assetType")) {
                case "character" -> "@图片" + number + " 为角色「" + name + "」的" + purpose;
                case "scene" -> "@图片" + number + " 为场景「" + name + "」的" + purpose;
                case "prop" -> "@图片" + number + " 为道具「" + name + "」的" + purpose;
                default -> "@图片" + number + " 为分镜" + purpose;
            };
        }).collect(java.util.stream.Collectors.joining("；"));
        snapshot.put("referenceInstructions", instructions.isEmpty() ? "" : "【参考资产】\n" + instructions + "。");
        return snapshot;
    }

    /**
     * 为静态分镜首帧图（mediaType=image）裁剪提示词：
     * 仅保留风格约束（去纯音频词）、重映射后的参考资产、以及时间轴第 1 段开场定格画面，
     * 彻底剥离后续硬切段落、字幕约束与【声音设计】，避免生图模型输出多格拼图。
     *
     * @param body 已重映射后的提示词正文
     * @param assetRefs 实际提交给生图模型的参考资产列表（不含分镜首帧自身）
     * @return 适合单张静态分镜首帧生成的提示词正文
     */
    public static String extractFirstFrameImagePrompt(String body, List<ShotReferenceImage> assetRefs) {
        String cleaned = stripReferenceSection(body);
        if (!StringUtils.hasText(cleaned)) {
            return "";
        }
        cleaned = SOUND_SECTION_FROM_HEADER_PATTERN.matcher(cleaned).replaceAll("").trim();
        cleaned = SUBTITLE_SECTION_PATTERN.matcher(cleaned).replaceAll("").trim();

        int timelineIdx = cleaned.indexOf("【分镜时间轴");
        if (timelineIdx < 0) {
            return cleaned + "\n单幅电影定格静帧画面，禁止多格拼图或分屏。";
        }
        int lineBreakAfterHeader = cleaned.indexOf('\n', timelineIdx);
        String stylePart = cleaned.substring(0, timelineIdx).trim();
        stylePart = AUDIO_ONLY_CONSTRAINT_PATTERN.matcher(stylePart).replaceAll("");
        stylePart = stylePart.replaceAll("[；;、，,]{2,}", "；").replaceAll("；\\s*。", "。").trim();

        String timelineBody = lineBreakAfterHeader >= 0
                ? cleaned.substring(lineBreakAfterHeader + 1).trim()
                : "";
        String firstFrameDesc = "";
        for (String rawLine : timelineBody.split("\\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }
            Matcher slice = FIRST_TIMELINE_SLICE_PATTERN.matcher(line);
            if (slice.matches()) {
                String camera = slice.group(1) == null ? "" : slice.group(1).trim();
                String content = slice.group(2).trim();
                firstFrameDesc = StringUtils.hasText(camera) ? "（" + camera + "）" + content : content;
            } else {
                firstFrameDesc = line;
            }
            break;
        }
        JSONObject tmpSnapshot = snapshot(stylePart, assetRefs == null ? List.of() : assetRefs, new JSONObject());
        String refInstructions = tmpSnapshot.getString("referenceInstructions");
        StringBuilder out = new StringBuilder();
        if (StringUtils.hasText(stylePart)) {
            out.append(stylePart).append("\n\n");
        }
        if (StringUtils.hasText(refInstructions)) {
            out.append(refInstructions).append("\n\n");
        }
        out.append("【首帧定格画面】\n");
        if (StringUtils.hasText(firstFrameDesc)) {
            out.append(firstFrameDesc);
            if (!firstFrameDesc.endsWith("。")) {
                out.append("。");
            }
            out.append("\n");
        }
        out.append("要求：单幅电影定格静帧画面，构图清晰稳定，禁止多格拼图、分屏、字幕与水印。");
        return out.toString().trim();
    }

    /**
     * 当提交的参考图序列相对保存时发生变化（例如图片任务剔除分镜首帧或增删资产）时，
     * 按资产稳定身份单遍重映射正文行内的 @图片N 引用，清理已移除的首帧引导短语，
     * 并为新增参考资产在时间轴首次出现处自动补标 @图片N。
     *
     * @param body 提示词正文
     * @param savedRefs 保存时的有序参考图映射
     * @param currentRefs 当前提交的有序参考图映射
     * @return 重映射后的提示词正文
     */
    static String remapInlineImageRefs(String body, JSONArray savedRefs, JSONArray currentRefs) {
        if (!StringUtils.hasText(body)) {
            return body;
        }
        if (savedRefs == null || savedRefs.isEmpty()) {
            return annotateNewlyAddedAssets(body, Set.of(), currentRefs);
        }
        if (referenceIdentitiesEqual(savedRefs, currentRefs)) {
            return body;
        }
        Map<Integer, JSONObject> oldByNum = new LinkedHashMap<>();
        Set<String> savedSourceKeys = new HashSet<>();
        for (int index = 0; index < savedRefs.size(); index++) {
            JSONObject entry = savedRefs.getJSONObject(index);
            if (entry != null && entry.getIntValue("imageNumber") > 0) {
                oldByNum.put(entry.getIntValue("imageNumber"), entry);
                String sourceKey = sourceIdentityKey(entry);
                if (sourceKey != null) {
                    savedSourceKeys.add(sourceKey);
                }
            }
        }
        Map<String, Integer> currentBySource = new LinkedHashMap<>();
        Map<String, Integer> currentByMedia = new LinkedHashMap<>();
        if (currentRefs != null) {
            for (int index = 0; index < currentRefs.size(); index++) {
                JSONObject entry = currentRefs.getJSONObject(index);
                if (entry == null || entry.getIntValue("imageNumber") <= 0) {
                    continue;
                }
                int number = entry.getIntValue("imageNumber");
                String sourceKey = sourceIdentityKey(entry);
                if (sourceKey != null) {
                    currentBySource.putIfAbsent(sourceKey, number);
                }
                String mediaId = entry.getString("mediaId");
                if (StringUtils.hasText(mediaId)) {
                    currentByMedia.putIfAbsent(mediaId, number);
                }
            }
        }

        // 先清理已被移除的 storyboard 首帧引导短语，避免出现“以 分镜画面 为首帧”。
        String working = body;
        for (Map.Entry<Integer, JSONObject> item : oldByNum.entrySet()) {
            JSONObject oldEntry = item.getValue();
            if (!"storyboard".equals(oldEntry.getString("assetType"))) {
                continue;
            }
            String sourceKey = sourceIdentityKey(oldEntry);
            boolean stillPresent = (sourceKey != null && currentBySource.containsKey(sourceKey))
                    || (StringUtils.hasText(oldEntry.getString("mediaId"))
                        && currentByMedia.containsKey(oldEntry.getString("mediaId")));
            if (!stillPresent) {
                Pattern phrase = Pattern.compile(String.format(FIRST_FRAME_PHRASE_PATTERN.pattern(), item.getKey()));
                working = phrase.matcher(working).replaceAll("");
            }
        }

        Matcher matcher = INLINE_IMAGE_REF_PATTERN.matcher(working);
        StringBuilder rewritten = new StringBuilder();
        while (matcher.find()) {
            int oldNum;
            try {
                oldNum = Integer.parseInt(matcher.group(1));
            } catch (NumberFormatException exception) {
                matcher.appendReplacement(rewritten, Matcher.quoteReplacement(matcher.group(0)));
                continue;
            }
            JSONObject oldEntry = oldByNum.get(oldNum);
            if (oldEntry == null) {
                matcher.appendReplacement(rewritten, Matcher.quoteReplacement(matcher.group(0)));
                continue;
            }
            String sourceKey = sourceIdentityKey(oldEntry);
            Integer newNum = sourceKey != null ? currentBySource.get(sourceKey) : null;
            if (newNum == null && StringUtils.hasText(oldEntry.getString("mediaId"))) {
                newNum = currentByMedia.get(oldEntry.getString("mediaId"));
            }
            String replacement;
            if (newNum != null) {
                String suffix = matcher.group(0).substring(("@图片" + matcher.group(1)).length());
                replacement = "@图片" + newNum + suffix;
            } else if (StringUtils.hasText(matcher.group(2))) {
                replacement = matcher.group(2).trim();
            } else if ("storyboard".equals(oldEntry.getString("assetType"))) {
                replacement = "";
            } else {
                replacement = cleanDisplayName(oldEntry.getString("name"));
            }
            matcher.appendReplacement(rewritten, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(rewritten);
        return annotateNewlyAddedAssets(rewritten.toString(), savedSourceKeys, currentRefs);
    }

    /** 为补图后新增的参考资产在【分镜时间轴】首次出现处自动补标 @图片N（资产名）。 */
    private static String annotateNewlyAddedAssets(String body, Set<String> savedSourceKeys, JSONArray currentRefs) {
        if (!StringUtils.hasText(body) || currentRefs == null || currentRefs.isEmpty()) {
            return body;
        }
        int timelineIdx = body.indexOf("【分镜时间轴");
        if (timelineIdx < 0) {
            return body;
        }
        String prefix = body.substring(0, timelineIdx);
        String timelineAndAfter = body.substring(timelineIdx);
        int soundIdx = timelineAndAfter.indexOf("\n【声音设计】");
        String timelinePart = soundIdx >= 0 ? timelineAndAfter.substring(0, soundIdx) : timelineAndAfter;
        String suffixPart = soundIdx >= 0 ? timelineAndAfter.substring(soundIdx) : "";

        // 按名称长度降序处理，避免短名抢先匹配长名。
        List<JSONObject> additions = new ArrayList<>();
        for (int i = 0; i < currentRefs.size(); i++) {
            JSONObject entry = currentRefs.getJSONObject(i);
            if (entry == null) {
                continue;
            }
            String assetType = entry.getString("assetType");
            if (!"character".equals(assetType) && !"scene".equals(assetType) && !"prop".equals(assetType)) {
                continue;
            }
            String sourceKey = sourceIdentityKey(entry);
            if (sourceKey != null && savedSourceKeys.contains(sourceKey)) {
                continue;
            }
            String name = cleanDisplayName(entry.getString("name"));
            // 去除括号版本名用于正文自然语言匹配
            String baseName = name.replaceAll("[（(][^）)]*[）)]$", "").trim();
            int num = entry.getIntValue("imageNumber");
            if (num <= 0 || baseName.length() < 2) {
                continue;
            }
            String tag = "@图片" + num;
            if (timelinePart.contains(tag)) {
                continue;
            }
            additions.add(entry);
        }
        additions.sort(Comparator.comparingInt(
                (JSONObject entry) -> cleanDisplayName(entry.getString("name")).replaceAll("[（(][^）)]*[）)]$", "").trim().length())
                .reversed());
        for (JSONObject entry : additions) {
            int num = entry.getIntValue("imageNumber");
            String tag = "@图片" + num;
            String baseName = cleanDisplayName(entry.getString("name")).replaceAll("[（(][^）)]*[）)]$", "").trim();
            Pattern namePattern = Pattern.compile("(?<!@图片\\d{0,2}[（(]?)" + Pattern.quote(baseName));
            Matcher m = namePattern.matcher(timelinePart);
            if (m.find()) {
                timelinePart = timelinePart.substring(0, m.start())
                        + tag + "（" + baseName + "）"
                        + timelinePart.substring(m.end());
            }
        }
        return prefix + timelinePart + suffixPart;
    }

    /** 构造用于跨编号匹配的稳定来源键。 */
    private static String sourceIdentityKey(JSONObject entry) {
        String sourceType = entry.getString("sourceType");
        String sourceId = entry.getString("sourceId");
        if (!StringUtils.hasText(sourceType) || !StringUtils.hasText(sourceId)) {
            return null;
        }
        return sourceType + "\u0000" + sourceId;
    }

    /** 规范化比较两组参考图片的核心身份序列（忽略签名 URL query 参数与名称微调）。 */
    static boolean referenceIdentitiesEqual(JSONArray left, JSONArray right) {
        List<String> leftIds = identityList(left);
        List<String> rightIds = identityList(right);
        return Objects.equals(leftIds, rightIds);
    }

    private static List<String> identityList(JSONArray refs) {
        if (refs == null || refs.isEmpty()) {
            return List.of();
        }
        List<String> list = new ArrayList<>(refs.size());
        for (int i = 0; i < refs.size(); i++) {
            JSONObject entry = refs.getJSONObject(i);
            if (entry == null) {
                continue;
            }
            String mediaKey = StringUtils.hasText(entry.getString("storageKey"))
                    ? entry.getString("storageKey").trim()
                    : (StringUtils.hasText(entry.getString("mediaId"))
                        ? entry.getString("mediaId").trim()
                        : stripUrlQuery(entry.getString("url")));
            list.add(entry.getIntValue("imageNumber")
                    + "|" + safe(entry.getString("sourceType"))
                    + "|" + safe(entry.getString("sourceId"))
                    + "|" + mediaKey);
        }
        return list;
    }

    private static String stripUrlQuery(String url) {
        if (!StringUtils.hasText(url)) {
            return "";
        }
        String trimmed = url.trim();
        int q = trimmed.indexOf('?');
        return q >= 0 ? trimmed.substring(0, q) : trimmed;
    }

    /**
     * 计算镜头提示词合成输入的规范化 SHA-256 指纹，用于全维度过期（Stale）检测。
     */
    public static String computeInputDigest(
            ComicDramaDtos.Shot shot,
            ComicDramaDtos.ProductionSettings settings,
            List<StoryboardDtos.StoryboardAsset> assets,
            List<ShotReferenceImage> references) {
        String effectiveStyle = shot != null && StringUtils.hasText(shot.styleOverride())
                ? shot.styleOverride().trim()
                : (settings == null ? "" : safe(settings.visualStyle()));
        StringBuilder sb = new StringBuilder(512);
        if (shot != null) {
            String durationText = shot.durationSeconds() == null ? ""
                    : shot.durationSeconds().setScale(0, RoundingMode.HALF_UP).toPlainString();
            sb.append("dur=").append(durationText).append('\n');
            sb.append("size=").append(safe(shot.shotSize())).append('\n');
            sb.append("comp=").append(safe(shot.composition())).append('\n');
            sb.append("vis=").append(safe(shot.visualDescription())).append('\n');
            sb.append("act=").append(safe(shot.actionDescription())).append('\n');
            sb.append("cam=").append(safe(shot.cameraMovement())).append('\n');
            sb.append("light=").append(safe(shot.lightingAtmosphere())).append('\n');
            sb.append("dlg=").append(safe(shot.dialogueVoiceover())).append('\n');
            sb.append("snd=").append(safe(shot.soundDescription())).append('\n');
            sb.append("callout=").append(safe(shot.screenTextCallout())).append('\n');
            sb.append("sub=").append(shot.includeSubtitles()).append('\n');
        }
        sb.append("style=").append(effectiveStyle).append('\n');
        sb.append("era=").append(settings == null ? "" : safe(settings.eraAtmosphere())).append('\n');
        sb.append("ar=").append(settings == null ? "" : safe(settings.aspectRatio())).append('\n');
        if (assets != null) {
            for (StoryboardDtos.StoryboardAsset asset : assets) {
                if (asset == null) {
                    continue;
                }
                sb.append("asset=").append(safe(asset.id()))
                        .append('|').append(safe(asset.name()))
                        .append('|').append(safe(asset.description()))
                        .append('|').append(safe(asset.voiceProfile()))
                        .append('\n');
            }
        }
        for (String id : identityList(mapping(references))) {
            sb.append("ref=").append(id).append('\n');
        }
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(sb.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 24);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    /**
     * 判断已采用提示词是否因输入字段或参考图片变化而过期。
     */
    public static boolean isPromptStale(
            ComicDramaDtos.PromptVersion version,
            String currentDigest,
            List<ShotReferenceImage> currentRefs) {
        if (version == null || !StringUtils.hasText(version.prompt())) {
            return true;
        }
        if (hasReferenceChanges(version, currentRefs)) {
            return true;
        }
        String savedDigest = version.sourceSnapshot() == null
                ? null : version.sourceSnapshot().getString("inputDigest");
        if (StringUtils.hasText(savedDigest) && StringUtils.hasText(currentDigest)) {
            return !savedDigest.equals(currentDigest);
        }
        return false;
    }

    /** 视频结果过期判定结果。 */
    public record VideoStaleEvaluation(boolean stale, String reason) {
        public static final VideoStaleEvaluation FRESH = new VideoStaleEvaluation(false, "");
    }

    /**
     * 评估已有视频结果是否因上游变更、补齐参考图、参考图变更或提示词更新而过期。
     */
    public static VideoStaleEvaluation evaluateVideoStale(
            ComicDramaDtos.MediaResult videoMedia,
            ComicDramaDtos.PromptVersion adoptedPrompt,
            List<ShotReferenceImage> currentRefs) {
        if (videoMedia == null) {
            return VideoStaleEvaluation.FRESH;
        }
        List<String> reasons = new ArrayList<>();
        JSONObject snapshot = videoMedia.inputSnapshot();
        List<ShotReferenceImage> safeCurrentRefs = currentRefs == null ? List.of() : currentRefs;
        JSONArray savedRefs = snapshot == null ? null : snapshot.getJSONArray("referenceImages");

        if ("needsUpdate".equals(videoMedia.status())) {
            reasons.add("上游设定已变更");
        }
        if (!safeCurrentRefs.isEmpty() && snapshot != null) {
            String savedMode = snapshot.getString("videoGenerationMode");
            boolean hasRefCount = snapshot.containsKey("referenceCount") && snapshot.get("referenceCount") != null;
            int savedRefCount = hasRefCount ? snapshot.getIntValue("referenceCount") : -1;
            boolean savedEmptyRefs = savedRefs == null || savedRefs.isEmpty();
            boolean wasTextToVideo = VideoGenerationMode.TEXT_TO_VIDEO.equals(savedMode)
                    || (hasRefCount && savedRefCount == 0)
                    || (!StringUtils.hasText(savedMode) && !hasRefCount && savedEmptyRefs);
            if (wasTextToVideo) {
                reasons.add("已补齐参考图（旧视频为文生视频）");
            }
        }
        if (savedRefs != null && !savedRefs.isEmpty()
                && !referenceIdentitiesEqual(savedRefs, mapping(safeCurrentRefs))) {
            reasons.add("关联参考图已变更");
        }
        if (adoptedPrompt != null) {
            String savedPromptVersionId = snapshot == null ? null : snapshot.getString("promptVersionId");
            if (StringUtils.hasText(savedPromptVersionId)) {
                if (!savedPromptVersionId.equals(adoptedPrompt.id())) {
                    reasons.add("最终提示词已更新");
                }
            } else if (snapshot != null && StringUtils.hasText(snapshot.getString("prompt"))) {
                String savedBody = stripReferenceSection(snapshot.getString("prompt"));
                String adoptedBody = stripReferenceSection(adoptedPrompt.prompt());
                if (!savedBody.equals(adoptedBody)) {
                    reasons.add("最终提示词已更新");
                }
            }
        }
        return reasons.isEmpty()
                ? VideoStaleEvaluation.FRESH
                : new VideoStaleEvaluation(true, String.join(" · ", reasons));
    }

    /**
     * 读取可编辑正文，旧版本无快照时保留原文。
     *
     * @param version 提示词版本
     * @return 正文
     */
    public static String body(ComicDramaDtos.PromptVersion version) {
        if (version == null) {
            return "";
        }
        JSONObject snapshot = version.sourceSnapshot();
        String raw = snapshot != null && snapshot.containsKey("promptBody")
                ? snapshot.getString("promptBody") : version.prompt();
        return stripReferenceSection(raw);
    }

    /**
     * 合并正文和只读说明，供展示、复制与视频提交共同使用。
     * <p>方案 A 正文优先将【参考资产】置于【分镜时间轴】之前，其余正文则整体前置。</p>
     *
     * @param snapshot 提示词快照
     * @return 完整提示词
     */
    static String fullPrompt(JSONObject snapshot) {
        String normalizedBody = stripReferenceSection(snapshot.getString("promptBody"));
        String instructions = snapshot.getString("referenceInstructions");
        if (!StringUtils.hasText(instructions)) {
            return normalizedBody;
        }
        if (normalizedBody.isEmpty()) {
            return instructions;
        }
        Matcher timelineMatcher = TIMELINE_SECTION_HEADER_PATTERN.matcher(normalizedBody);
        if (timelineMatcher.find()) {
            return normalizedBody.substring(0, timelineMatcher.start())
                    + "\n\n" + instructions
                    + "\n\n" + normalizedBody.substring(timelineMatcher.end());
        }
        return instructions + "\n\n" + normalizedBody;
    }

    /**
     * 判断当前提交的参考图片相比已采用提示词快照是否发生变化（仅比较核心身份四元组）。
     *
     * @param version 已采用提示词
     * @param references 当前图片
     * @return 参考图片数量、顺序或媒体身份有变化时返回 true
     */
    static boolean hasReferenceChanges(ComicDramaDtos.PromptVersion version, List<ShotReferenceImage> references) {
        JSONArray current = mapping(references);
        JSONArray saved = version == null || version.sourceSnapshot() == null
                ? null : version.sourceSnapshot().getJSONArray("referenceImages");
        return saved == null ? !current.isEmpty() : !referenceIdentitiesEqual(saved, current);
    }

    /**
     * 在报价、建任务与扣费前核对当前图片和提示词版本。
     *
     * @param version 已采用提示词
     * @param references 当前图片
     * @param shotNumber 镜头序号
     * @throws BusinessException 参考图片已变化或旧版本缺少必要映射
     */
    static void validate(ComicDramaDtos.PromptVersion version, List<ShotReferenceImage> references, int shotNumber) {
        if (hasReferenceChanges(version, references)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "镜头" + shotNumber + "：参考图片已变化，请重新生成最终提示词");
        }
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }
}
