package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.repository.ComicDramaRepository.ShotReferenceImage;
import java.util.ArrayList;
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
 * 漫剧提示词正文与系统参考图片说明的确定性组装、名称清洗及快照校验。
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

    /** 方案 A 时间轴标题定位正则，用于将【参考资产】自动插在分镜时间轴之前。 */
    private static final Pattern TIMELINE_SECTION_HEADER_PATTERN = Pattern.compile(
            "\\n[ \\t]*\\n(?=【分镜时间轴)");

    /** 正文行内图片引用正则，兼容 @图片1 或 @图片1（陈钥）。 */
    private static final Pattern INLINE_IMAGE_REF_PATTERN = Pattern.compile(
            "@图片(\\d+)(?:[（(]([^）)\\r\\n]{1,40})[）)])?");

    /** 禁止实例化纯函数工具类。 */
    private ComicDramaPromptReferences() {
    }

    /**
     * 格式化资产展示名称：默认版本名省略后缀，有意义版本名保留括号标注。
     *
     * @param assetName 资产主名称
     * @param versionName 资产版本名称
     * @return 清洗后的资产名称
     */
    public static String formatAssetDisplayName(String assetName, String versionName) {
        String base = assetName == null ? "" : assetName.trim();
        String version = versionName == null ? "" : versionName.trim();
        if (base.isEmpty()) {
            return cleanDisplayName(version);
        }
        if (version.isEmpty() || version.equals(base)
                || DEFAULT_VERSION_NAMES.contains(version.toLowerCase(Locale.ROOT))) {
            return base;
        }
        return base + "（" + version + "）";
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
     * 按实际提交顺序记录稳定图片身份，不记录会刷新的签名地址。
     *
     * @param references 已选中的有序图片
     * @return 有序图片映射
     */
    static JSONArray mapping(List<ShotReferenceImage> references) {
        JSONArray mapping = new JSONArray();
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
        JSONObject snapshot = new JSONObject(source);
        snapshot.put("promptBody", body == null ? "" : body.trim());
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
     * 当提交的参考图序列相对保存时发生变化（例如图片任务剔除分镜首帧或增删资产）时，
     * 按资产稳定身份单遍重映射正文行内的 @图片N 引用，避免编号错位或残留无效引用。
     *
     * @param body 提示词正文
     * @param savedRefs 保存时的有序参考图映射
     * @param currentRefs 当前提交的有序参考图映射
     * @return 重映射后的提示词正文
     */
    static String remapInlineImageRefs(String body, JSONArray savedRefs, JSONArray currentRefs) {
        if (!StringUtils.hasText(body) || savedRefs == null || savedRefs.isEmpty() || Objects.equals(savedRefs, currentRefs)) {
            return body;
        }
        Map<Integer, JSONObject> oldByNum = new LinkedHashMap<>();
        for (int index = 0; index < savedRefs.size(); index++) {
            JSONObject entry = savedRefs.getJSONObject(index);
            if (entry != null && entry.getIntValue("imageNumber") > 0) {
                oldByNum.put(entry.getIntValue("imageNumber"), entry);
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
        Matcher matcher = INLINE_IMAGE_REF_PATTERN.matcher(body);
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
                replacement = "分镜画面";
            } else {
                replacement = cleanDisplayName(oldEntry.getString("name"));
            }
            matcher.appendReplacement(rewritten, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(rewritten);
        return rewritten.toString();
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

    /**
     * 读取可编辑正文，旧版本无快照时保留原文。
     *
     * @param version 提示词版本
     * @return 正文
     */
    static String body(ComicDramaDtos.PromptVersion version) {
        JSONObject snapshot = version.sourceSnapshot();
        return snapshot != null && snapshot.containsKey("promptBody")
                ? snapshot.getString("promptBody") : version.prompt();
    }

    /**
     * 合并正文和只读说明，供展示、复制与视频提交共同使用。
     * <p>方案 A 正文优先将【参考资产】置于【分镜时间轴】之前，其余正文则整体前置。</p>
     *
     * @param snapshot 提示词快照
     * @return 完整提示词
     */
    static String fullPrompt(JSONObject snapshot) {
        String body = snapshot.getString("promptBody");
        String normalizedBody = body == null ? "" : body.trim();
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
                    + normalizedBody.substring(timelineMatcher.start());
        }
        return instructions + "\n\n" + normalizedBody;
    }

    /**
     * 判断当前提交的参考图片相比已采用提示词快照是否发生变化。
     *
     * @param version 已采用提示词
     * @param references 当前图片
     * @return 参考图片数量、顺序或媒体身份有变化时返回 true
     */
    static boolean hasReferenceChanges(ComicDramaDtos.PromptVersion version, List<ShotReferenceImage> references) {
        JSONArray current = mapping(references);
        JSONArray saved = version.sourceSnapshot() == null ? null : version.sourceSnapshot().getJSONArray("referenceImages");
        return saved == null ? !current.isEmpty() : !Objects.equals(saved, current);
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
}
