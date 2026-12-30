package com.novanovastudio.ai;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.util.StringUtils;

/**
 * 跨视频渠道参考图引用语法方言适配器。
 * <p>
 * 漫剧最终视频提示词统一以 Seedance 的 {@code @图片N} 与 {@code 【参考资产】} 存储；
 * 下发给可灵、单图万相、OpenAI 兼容（Veo/Sora）或无声模型前，按各渠道真实协议翻译或降级。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 01:30
 */
public final class VideoPromptReferenceDialect {

    /** 解析【参考资产】段内每一项：@图片N 为角色/场景/道具「名称」... */
    private static final Pattern REF_ENTRY_PATTERN = Pattern.compile(
            "@图片(\\d+)\\s*为(?:角色|场景|道具)「([^」]+)」");

    /** 匹配【参考资产】受控段落（避免误吞后续非【标题行）。 */
    private static final Pattern REF_SECTION_PATTERN = Pattern.compile(
            "(?:^|\\n)[ \\t]*【参考资产】[ \\t]*\\n[^\\n【]*");

    /** 匹配正文中的 @图片N 或 @图片N（名称）。 */
    private static final Pattern INLINE_REF_PATTERN = Pattern.compile(
            "@图片(\\d+)(?:[（(]([^）)\\r\\n]{1,40})[）)])?");

    /** 匹配【声音设计】整段。 */
    private static final Pattern SOUND_SECTION_PATTERN = Pattern.compile(
            "\\n+[ \\t]*【声音设计】[\\s\\S]*$");

    private VideoPromptReferenceDialect() {
    }

    /**
     * Seedance 适配：若首帧角色被 {@link VideoGenerationMode#resolveNonMixedImageRoles} 降级为 reference_image，
     * 同步修正【参考资产】中首帧描述，避免角色协议与提示词语义冲突。
     */
    public static String adaptForSeedance(String prompt, List<String> originalRoles, List<String> resolvedRoles, String mode) {
        if (!StringUtils.hasText(prompt) || resolvedRoles == null || resolvedRoles.isEmpty()) {
            return prompt;
        }
        String originalFirst = VideoGenerationMode.imageRole(originalRoles, 0, mode);
        if ("first_frame".equals(originalFirst) && "reference_image".equals(resolvedRoles.getFirst())) {
            return prompt.replace("@图片1 为分镜首帧与构图参考", "@图片1 为分镜初始构图与场景参考")
                    .replace("以 @图片1 为首帧", "参考 @图片1 的初始构图");
        }
        return prompt;
    }

    /**
     * 可灵（Kling omni-video / image-to-video）适配：
     * <ul>
     *   <li>first_frame / last_frame 对应的 @图片N 替换为「首帧画面」/「尾帧画面」；</li>
     *   <li>refer_image 按实际分配的 {@code image_1, image_2...} 编号翻译为 {@code <<<image_M>>>}；</li>
     *   <li>剥离或改写【参考资产】块，避免可灵错位或忽略编号。</li>
     * </ul>
     */
    public static String adaptForKling(String prompt, List<String> imageRoles, String mode, int imageCount) {
        if (!StringUtils.hasText(prompt) || imageCount <= 0) {
            return stripReferenceSection(prompt);
        }
        Map<Integer, String> namesByNum = parseReferenceNames(prompt);
        Map<Integer, String> replacementByNum = new LinkedHashMap<>();
        int referIndex = 0;
        for (int i = 0; i < imageCount; i++) {
            String role = VideoGenerationMode.imageRole(imageRoles, i, mode);
            int num = i + 1;
            if ("first_frame".equals(role)) {
                replacementByNum.put(num, "首帧画面");
            } else if ("last_frame".equals(role)) {
                replacementByNum.put(num, "尾帧画面");
            } else {
                referIndex++;
                String token = "<<<image_" + referIndex + ">>>";
                String name = namesByNum.get(num);
                replacementByNum.put(num, StringUtils.hasText(name) ? token + "（" + name + "）" : token);
            }
        }
        String withoutHeader = stripReferenceSection(prompt);
        return rewriteInlineRefs(withoutHeader, replacementByNum, namesByNum);
    }

    /**
     * 单图/限额模式适配（如 DashScope 万相 IMAGE_TO_VIDEO 仅提交首张图）：
     * 仅保留编号 <= submittedCount 的引用，其余降级为纯角色/场景名称；
     * 若紧随被降级引用后已出现同名文本，跳过重复拼接以避免产生叠词。
     */
    public static String adaptForSingleImageModel(String prompt, int submittedCount) {
        if (!StringUtils.hasText(prompt)) {
            return prompt;
        }
        if (submittedCount <= 0) {
            return adaptForGenericModel(prompt);
        }
        Map<Integer, String> namesByNum = parseReferenceNames(prompt);
        Matcher matcher = INLINE_REF_PATTERN.matcher(prompt);
        StringBuilder rewritten = new StringBuilder();
        int cursor = 0;
        while (matcher.find()) {
            if (matcher.start() < cursor) {
                continue;
            }
            rewritten.append(prompt, cursor, matcher.start());
            int num = parsePositiveInt(matcher.group(1));
            if (num <= submittedCount) {
                rewritten.append(matcher.group(0));
                cursor = matcher.end();
                continue;
            }
            String name = StringUtils.hasText(matcher.group(2))
                    ? matcher.group(2).trim()
                    : namesByNum.getOrDefault(num, "");
            if (StringUtils.hasText(name)) {
                int afterSpaces = skipHorizontalSpaces(prompt, matcher.end());
                if (prompt.startsWith(name, afterSpaces)) {
                    cursor = afterSpaces;
                    continue;
                }
            }
            rewritten.append(name);
            cursor = matcher.end();
        }
        rewritten.append(prompt, cursor, prompt.length());
        // 清理【参考资产】中超出 submittedCount 的条目
        String result = rewritten.toString();
        if (submittedCount == 1 && result.contains("【参考资产】")) {
            Matcher sectionMatcher = REF_SECTION_PATTERN.matcher(result);
            if (sectionMatcher.find()) {
                String section = sectionMatcher.group(0);
                String firstEntry = section.split("[；;。]")[0].trim();
                if (!firstEntry.contains("@图片1")) {
                    result = stripReferenceSection(result);
                } else {
                    String replacement = (section.startsWith("\n") ? "\n" : "") + firstEntry + "。";
                    result = sectionMatcher.replaceFirst(Matcher.quoteReplacement(replacement));
                }
            }
        }
        return result.replaceAll("\\n{3,}", "\n\n").trim();
    }

    /**
     * 通用/海外模型适配（OpenAI 兼容 / Veo / Sora）：
     * 剥离中文【参考资产】块，并将行内 @图片N（名称）替换为干净的资产名，防止标签被渲染为画面文字。
     * 若紧随 @图片N 后已出现同名文本（如「@图片1 陈钥」），跳过重复拼接以避免产生叠词。
     */
    public static String adaptForGenericModel(String prompt) {
        if (!StringUtils.hasText(prompt)) {
            return prompt;
        }
        Map<Integer, String> namesByNum = parseReferenceNames(prompt);
        String withoutHeader = stripReferenceSection(prompt);
        Matcher matcher = INLINE_REF_PATTERN.matcher(withoutHeader);
        StringBuilder rewritten = new StringBuilder();
        int cursor = 0;
        while (matcher.find()) {
            if (matcher.start() < cursor) {
                continue;
            }
            rewritten.append(withoutHeader, cursor, matcher.start());
            int num = parsePositiveInt(matcher.group(1));
            String replacement = StringUtils.hasText(matcher.group(2))
                    ? matcher.group(2).trim()
                    : namesByNum.getOrDefault(num, "");
            if (StringUtils.hasText(replacement)) {
                int afterSpaces = skipHorizontalSpaces(withoutHeader, matcher.end());
                if (withoutHeader.startsWith(replacement, afterSpaces)) {
                    cursor = afterSpaces;
                    continue;
                }
            }
            rewritten.append(replacement);
            cursor = matcher.end();
        }
        rewritten.append(withoutHeader, cursor, withoutHeader.length());
        return rewritten.toString().replaceAll("\\n{3,}", "\n\n").trim();
    }

    /** 跳过紧跟引用标记之后的水平空白字符（半角空格/制表符/全角空格），返回首个非空白字符下标。 */
    private static int skipHorizontalSpaces(String text, int index) {
        int current = index;
        while (current < text.length()) {
            char ch = text.charAt(current);
            if (ch != ' ' && ch != '\t' && ch != '\u3000') {
                break;
            }
            current++;
        }
        return current;
    }

    /**
     * 目标视频模型不支持原生音频时，剥离【声音设计】段释放视觉 Token 注意力预算。
     */
    public static String stripSoundSectionIfSilent(String prompt, boolean supportsAudio) {
        if (!StringUtils.hasText(prompt) || supportsAudio) {
            return prompt;
        }
        return SOUND_SECTION_PATTERN.matcher(prompt).replaceAll("").trim();
    }

    private static Map<Integer, String> parseReferenceNames(String prompt) {
        Map<Integer, String> map = new LinkedHashMap<>();
        Matcher matcher = REF_ENTRY_PATTERN.matcher(prompt);
        while (matcher.find()) {
            int num = parsePositiveInt(matcher.group(1));
            if (num > 0) {
                map.putIfAbsent(num, matcher.group(2).trim());
            }
        }
        return map;
    }

    private static String stripReferenceSection(String prompt) {
        if (!StringUtils.hasText(prompt)) {
            return "";
        }
        return REF_SECTION_PATTERN.matcher(prompt).replaceAll("\n").replaceAll("\\n{3,}", "\n\n").trim();
    }

    private static String rewriteInlineRefs(String body, Map<Integer, String> replacementByNum, Map<Integer, String> namesByNum) {
        Matcher matcher = INLINE_REF_PATTERN.matcher(body);
        StringBuilder rewritten = new StringBuilder();
        while (matcher.find()) {
            int num = parsePositiveInt(matcher.group(1));
            String replacement = replacementByNum.get(num);
            if (replacement == null) {
                replacement = StringUtils.hasText(matcher.group(2))
                        ? matcher.group(2).trim()
                        : namesByNum.getOrDefault(num, matcher.group(0));
            }
            matcher.appendReplacement(rewritten, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(rewritten);
        return rewritten.toString().replaceAll("\\n{3,}", "\n\n").trim();
    }

    private static int parsePositiveInt(String text) {
        try {
            return Integer.parseInt(text);
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }
}
