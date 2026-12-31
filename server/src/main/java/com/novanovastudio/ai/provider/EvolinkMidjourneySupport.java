package com.novanovastudio.ai.provider;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.util.StringUtils;

/**
 * Evolink Midjourney 图片系列（mj-v8.2 / mj-v8.1 / mj-v7）协议解析、校验与请求体构造工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-31 11:45
 */
public final class EvolinkMidjourneySupport {

    /** Midjourney 单次最多支持的参考图数量。 */
    public static final int MAX_REFERENCE_IMAGES = 20;

    /** seed 参数最大允许值（32 位无符号整数上限）。 */
    private static final long MAX_SEED = 4294967295L;
    /** 单张输入图片 URL 最大长度。 */
    private static final int MAX_IMAGE_URL_LENGTH = 1024;

    /** V8.2 正文描述最大长度。 */
    private static final int V8_2_MAX_BODY_LENGTH = 1024;
    /** V8.2 最终提示词最大长度。 */
    private static final int V8_2_MAX_PROMPT_LENGTH = 2048;
    /** V8.1 最终提示词最大长度。 */
    private static final int V8_1_MAX_PROMPT_LENGTH = 1024;
    /** V7 最终提示词最大长度。 */
    private static final int V7_MAX_PROMPT_LENGTH = 8192;

    /** 正整数画幅比例格式（如 16:9）。 */
    private static final Pattern ASPECT_RATIO_PATTERN = Pattern.compile("^[1-9]\\d*:[1-9]\\d*$");
    /** HTTP(S) 图片链接 token 格式。 */
    private static final Pattern URL_TOKEN_PATTERN = Pattern.compile("(?i)^https?://\\S+$");
    /** 识别手写 Midjourney flag 的正则（支持独立开头或空白分隔）。 */
    private static final Pattern FLAG_PATTERN = Pattern.compile(
            "(?:^|\\s)(--(?:ar|chaos|c|stylize|s|exp|quality|q|raw|tile|no|seed|iw|sref|sw|sv|weird|w|p|oref|ow|cref|cw|stop|edit))(?=\\s|$)",
            Pattern.CASE_INSENSITIVE);

    /** V8.2/V8.1 允许的速度模式。 */
    private static final Set<String> V8_SPEEDS = Set.of("fast", "draft");
    /** V7 允许的速度模式。 */
    private static final Set<String> V7_SPEEDS = Set.of("fast", "draft", "turbo");
    /** V8.2/V8.1 顶层画质档位。 */
    private static final Set<String> V8_QUALITIES = Set.of("standard", "hd");
    /** 各版本允许的 --q 细节质量值。 */
    private static final Set<Integer> V8_2_DETAIL_QUALITIES = Set.of(1, 2, 3, 4);
    private static final Set<Integer> V8_1_DETAIL_QUALITIES = Set.of(1, 4);
    private static final Set<Integer> V7_DETAIL_QUALITIES = Set.of(1, 2, 4);
    /** V8.2/V8.1 禁止的旧版或跨版本 flag。 */
    private static final List<String> V8_FORBIDDEN_FLAGS = List.of("oref", "ow", "cref", "cw", "stop", "edit");

    /** 禁止实例化工具类。 */
    private EvolinkMidjourneySupport() {
    }

    /**
     * 受支持的 Evolink Midjourney 图片模型版本。
     *
     * @author   zhenglin.cn.cq@gmail.com
     * @date     2026-12-31 11:45
     */
    public enum Version {
        /** Midjourney V8.2（精确模型名 mj-v8.2）。 */
        V8_2("mj-v8.2"),
        /** Midjourney V8.1（精确模型名 mj-v8.1）。 */
        V8_1("mj-v8.1"),
        /** Midjourney V7（精确模型名 mj-v7）。 */
        V7("mj-v7");

        /** 规范化模型标识。 */
        private final String modelId;

        /**
         * 构造 Midjourney 版本枚举。
         *
         * @param modelId String 规范化模型标识
         */
        Version(String modelId) {
            this.modelId = modelId;
        }

        /**
         * 获取规范化模型标识。
         *
         * @return String 模型标识
         */
        public String modelId() {
            return modelId;
        }
    }

    /**
     * 按模型名精确解析 Midjourney 图片版本，排除任何派生操作模型。
     *
     * @param model String 模型名称
     * @return Optional<Version> 命中的 Midjourney 版本，不匹配时返回空
     */
    public static Optional<Version> resolveVersion(String model) {
        if (model == null) {
            return Optional.empty();
        }
        String normalized = model.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "mj-v8.2" -> Optional.of(Version.V8_2);
            case "mj-v8.1" -> Optional.of(Version.V8_1);
            case "mj-v7" -> Optional.of(Version.V7);
            default -> Optional.empty();
        };
    }

    /**
     * 判断模型名是否精确匹配受支持的 Midjourney 图片生成模型。
     *
     * @param model String 模型名称
     * @return boolean 仅当精确匹配 mj-v8.2 / mj-v8.1 / mj-v7 时返回 true
     */
    public static boolean isMidjourneyImageModel(String model) {
        return resolveVersion(model).isPresent();
    }

    /**
     * 校验参数并构造 Evolink Midjourney 图片生成请求体。
     *
     * @param model String 模型名称
     * @param rawPrompt String 用户原始提示词
     * @param parameters Map<String, Object> 任务参数（可包含 size 与 nested midjourney 对象）
     * @param imageUrls List<String> 已解析的参考图片公网地址列表
     * @return Map<String, Object> Evolink 请求体（不含 size / resolution / image_urls / n）
     * @throws BusinessException 参数格式、互斥规则、依赖关系或长度限制校验失败时抛出
     */
    public static Map<String, Object> buildPayload(
            String model,
            String rawPrompt,
            Map<String, Object> parameters,
            List<String> imageUrls) {
        Version version = resolveVersion(model)
                .orElseThrow(() -> invalid("business.midjourneyUnsupportedModel", model));
        Map<String, Object> safeParams = parameters == null ? Map.of() : parameters;
        Map<String, Object> mj = readMidjourneyMap(safeParams.get("midjourney"));

        List<String> normalizedImageUrls = normalizeImageUrls(imageUrls);
        String trimmedRaw = rawPrompt == null ? "" : rawPrompt.trim();
        ParsedPrompt parsed = parsePrompt(trimmedRaw);
        Map<String, String> handwritten = parsed.flags();
        boolean hasBody = StringUtils.hasText(parsed.bodyText());
        int totalImages = normalizedImageUrls.size() + parsed.leadingImageUrls().size();

        if (totalImages > MAX_REFERENCE_IMAGES) {
            throw invalid("business.midjourneyTooManyImages", MAX_REFERENCE_IMAGES);
        }
        validateImageUrlLengths(normalizedImageUrls);
        validateImageUrlLengths(parsed.leadingImageUrls());

        // 解析结构化字段（空串与 null 视为缺省）。
        String speed = readEnumText(mj, "speed", "fast").toLowerCase(Locale.ROOT);
        Set<String> allowedSpeeds = version == Version.V7 ? V7_SPEEDS : V8_SPEEDS;
        if (!allowedSpeeds.contains(speed)) {
            throw invalid("business.midjourneyInvalidSpeed", version.modelId(), speed);
        }

        String quality = null;
        if (version != Version.V7) {
            quality = readEnumText(mj, "quality", "standard").toLowerCase(Locale.ROOT);
            if (!V8_QUALITIES.contains(quality)) {
                throw invalid("business.midjourneyInvalidQuality");
            }
        }

        Integer detailQuality = readInteger(mj, "detailQuality");
        Integer stylize = readIntegerInRange(mj, "stylize", 0, 1000);
        Integer chaos = readIntegerInRange(mj, "chaos", 0, 100);
        Integer exp = readIntegerInRange(mj, "exp", 0, 100);
        Integer weird = readIntegerInRange(mj, "weird", 0, 3000);
        Boolean raw = readBoolean(mj, "raw");
        Boolean tile = readBoolean(mj, "tile");
        String noText = readTrimmedString(mj, "no");
        Long seed = readLongInRange(mj, "seed", 0L, MAX_SEED);
        BigDecimal iw = readDecimalInRange(mj, "iw", BigDecimal.ZERO, BigDecimal.valueOf(3));
        String sref = readTrimmedString(mj, "sref");
        Integer sw = readIntegerInRange(mj, "sw", 0, 1000);
        Integer sv = readInteger(mj, "sv");
        String personalize = readTrimmedString(mj, "personalize");
        String oref = readTrimmedString(mj, "oref");
        Integer ow = readIntegerInRange(mj, "ow", 1, 1000);
        validateSrefUrlLengths(sref);
        validateSrefUrlLengths(handwritten.get("sref"));
        validateSingleImageUrlLength(oref);
        validateSingleImageUrlLength(handwritten.get("oref"));

        // 校验 --q / detailQuality 允许集合（手写值可解析为数值时同样校验）。
        int effectiveQ = validateAndResolveDetailQuality(version, detailQuality, handwritten);

        // 校验 --sv 版本约束。
        validateSv(version, sv, handwritten);

        // 垫图与正文组合校验。
        boolean hasStylize = handwritten.containsKey("stylize") || (stylize != null && stylize != 100);
        boolean hasWeird = handwritten.containsKey("weird") || (weird != null && weird != 0);
        if (totalImages == 0 && !hasBody) {
            throw invalid("business.promptIsRequired");
        }
        if (totalImages == 1 && !hasBody) {
            throw invalid("business.midjourneySingleImageRequiresPrompt");
        }
        if (totalImages >= 2 && !hasBody && (hasStylize || hasWeird)) {
            throw invalid("business.midjourneyMultiImageNoStylizeOrWeird");
        }

        // 计算有效标记位（同时覆盖结构化参数与 prompt 手写 flag）。
        boolean hasTile = handwritten.containsKey("tile") || Boolean.TRUE.equals(tile);
        boolean hasPersonalize = handwritten.containsKey("p") || StringUtils.hasText(personalize);
        boolean hasSeed = handwritten.containsKey("seed") || seed != null;
        boolean hasSref = handwritten.containsKey("sref") || StringUtils.hasText(sref);
        boolean hasSw = handwritten.containsKey("sw") || (sw != null && sw != 100);
        boolean hasSv = handwritten.containsKey("sv") || sv != null;
        boolean hasIw = handwritten.containsKey("iw") || (iw != null && iw.compareTo(BigDecimal.ONE) != 0);
        boolean hasOref = handwritten.containsKey("oref") || StringUtils.hasText(oref);
        boolean hasOw = handwritten.containsKey("ow") || (ow != null && ow != 100);

        // 版本专属互斥规则。
        if (version != Version.V7) {
            if ("draft".equals(speed) && "hd".equals(quality)) {
                throw invalid("business.midjourneyDraftConflictsWithHd");
            }
            if ("draft".equals(speed) && hasTile) {
                throw invalid("business.midjourneyDraftConflictsWithTile");
            }
            if (hasWeird && hasPersonalize) {
                throw invalid("business.midjourneyWeirdConflictsWithPersonalize");
            }
            for (String forbidden : V8_FORBIDDEN_FLAGS) {
                boolean forbiddenPresent = handwritten.containsKey(forbidden)
                        || ("oref".equals(forbidden) && StringUtils.hasText(oref))
                        || ("ow".equals(forbidden) && ow != null);
                if (forbiddenPresent) {
                    throw invalid("business.midjourneyForbiddenFlag", version.modelId(), "--" + forbidden);
                }
            }
        } else {
            if ("turbo".equals(speed) && hasSeed) {
                throw invalid("business.midjourneyTurboConflictsWithSeed");
            }
            if (effectiveQ == 4 && hasOref) {
                throw invalid("business.midjourneyQuality4ConflictsWithOref");
            }
            if (StringUtils.hasText(personalize)) {
                throw invalid("business.midjourneyForbiddenFlag", version.modelId(), "--p");
            }
        }

        // 依赖关系校验。
        if ((hasSw || hasSv) && !hasSref) {
            throw invalid("business.midjourneySwSvRequiresSref");
        }
        if (hasIw && totalImages == 0) {
            throw invalid("business.midjourneyIwRequiresReferenceImage");
        }
        if (hasSref && !hasBody) {
            throw invalid("business.midjourneySrefRequiresPrompt");
        }
        if (hasOref && !hasBody) {
            throw invalid("business.midjourneyOrefRequiresPrompt");
        }
        if (hasOw && !hasOref) {
            throw invalid("business.midjourneyOwRequiresOref");
        }

        // 处理 size -> --ar 转换，非法比例（非 auto 且非正整数比例）直接拒绝。
        String aspectRatioFlag = resolveAspectRatioFlag(safeParams.get("size"), handwritten.containsKey("ar"));

        // 按契约顺序拼装最终 prompt：前置参考图 URL + 原始 prompt + 未手写且非默认的结构化 flag。
        List<String> promptParts = new ArrayList<>();
        promptParts.addAll(normalizedImageUrls);
        if (StringUtils.hasText(trimmedRaw)) {
            promptParts.add(trimmedRaw);
        }
        if (aspectRatioFlag != null) {
            promptParts.add(aspectRatioFlag);
        }
        if (!handwritten.containsKey("q") && detailQuality != null && detailQuality != 1) {
            promptParts.add("--q " + detailQuality);
        }
        if (!handwritten.containsKey("stylize") && stylize != null && stylize != 100) {
            promptParts.add("--s " + stylize);
        }
        if (!handwritten.containsKey("chaos") && chaos != null && chaos != 0) {
            promptParts.add("--c " + chaos);
        }
        if (!handwritten.containsKey("exp") && exp != null && exp != 0) {
            promptParts.add("--exp " + exp);
        }
        if (!handwritten.containsKey("weird") && weird != null && weird != 0) {
            promptParts.add("--w " + weird);
        }
        if (!handwritten.containsKey("raw") && Boolean.TRUE.equals(raw)) {
            promptParts.add("--raw");
        }
        if (!handwritten.containsKey("tile") && Boolean.TRUE.equals(tile)) {
            promptParts.add("--tile");
        }
        if (!handwritten.containsKey("no") && StringUtils.hasText(noText)) {
            promptParts.add("--no " + noText);
        }
        if (!handwritten.containsKey("seed") && seed != null) {
            promptParts.add("--seed " + seed);
        }
        if (!handwritten.containsKey("iw") && iw != null && iw.compareTo(BigDecimal.ONE) != 0) {
            promptParts.add("--iw " + formatDecimal(iw));
        }
        if (!handwritten.containsKey("sref") && StringUtils.hasText(sref)) {
            promptParts.add("--sref " + sref);
        }
        if (!handwritten.containsKey("sw") && sw != null && sw != 100) {
            promptParts.add("--sw " + sw);
        }
        if (!handwritten.containsKey("sv") && sv != null) {
            promptParts.add("--sv " + sv);
        }
        if (version != Version.V7 && !handwritten.containsKey("p") && StringUtils.hasText(personalize)) {
            promptParts.add("--p " + personalize);
        }
        if (version == Version.V7 && !handwritten.containsKey("oref") && StringUtils.hasText(oref)) {
            promptParts.add("--oref " + oref);
        }
        if (version == Version.V7 && !handwritten.containsKey("ow") && ow != null && ow != 100) {
            promptParts.add("--ow " + ow);
        }

        String finalPrompt = String.join(" ", promptParts).trim();
        validatePromptLength(version, parsed.bodyText(), finalPrompt);

        // 顶层请求体严禁包含 size / resolution / image_urls / n。
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", model.trim());
        payload.put("prompt", finalPrompt);
        if (version != Version.V7) {
            payload.put("quality", quality);
        }
        payload.put("model_params", Map.of("speed", speed));
        return payload;
    }

    /**
     * 校验正文描述及最终提示词长度限制。
     *
     * @param version Version 模型版本
     * @param bodyText String 剥离首部 URL 与尾部参数后的正文
     * @param finalPrompt String 最终拼接完成的提示词
     * @throws BusinessException 超出版本长度限制时抛出
     */
    private static void validatePromptLength(Version version, String bodyText, String finalPrompt) {
        if (version == Version.V8_2) {
            if (bodyText.length() > V8_2_MAX_BODY_LENGTH) {
                throw invalid("business.midjourneyBodyTooLong", version.modelId(), V8_2_MAX_BODY_LENGTH);
            }
            if (finalPrompt.length() > V8_2_MAX_PROMPT_LENGTH) {
                throw invalid("business.midjourneyPromptTooLong", version.modelId(), V8_2_MAX_PROMPT_LENGTH);
            }
            return;
        }
        int maxPromptLength = version == Version.V8_1 ? V8_1_MAX_PROMPT_LENGTH : V7_MAX_PROMPT_LENGTH;
        if (finalPrompt.length() > maxPromptLength) {
            throw invalid("business.midjourneyPromptTooLong", version.modelId(), maxPromptLength);
        }
    }

    /**
     * 校验并计算最终生效的 --q 细节质量值。
     *
     * @param version Version 模型版本
     * @param detailQuality Integer 结构化传入的 detailQuality
     * @param handwritten Map<String, String> 手写 flag 映射
     * @return int 生效的 --q 值（默认 1）
     * @throws BusinessException 值不在当前版本允许集合内时抛出
     */
    private static int validateAndResolveDetailQuality(
            Version version, Integer detailQuality, Map<String, String> handwritten) {
        Set<Integer> allowed = switch (version) {
            case V8_2 -> V8_2_DETAIL_QUALITIES;
            case V8_1 -> V8_1_DETAIL_QUALITIES;
            case V7 -> V7_DETAIL_QUALITIES;
        };
        String allowedText = allowed.stream().sorted().map(String::valueOf)
                .reduce((a, b) -> a + "/" + b).orElse("");
        if (handwritten.containsKey("q")) {
            String rawQ = handwritten.get("q");
            if (StringUtils.hasText(rawQ)) {
                String firstToken = rawQ.trim().split("\\s+")[0];
                BigDecimal parsedDecimal = tryParseDecimal(firstToken);
                if (parsedDecimal == null) {
                    throw invalid("business.midjourneyInvalidDetailQuality", version.modelId(), firstToken, allowedText);
                }
                int parsedInt;
                try {
                    parsedInt = parsedDecimal.intValueExact();
                } catch (ArithmeticException ex) {
                    throw invalid("business.midjourneyInvalidDetailQuality", version.modelId(), firstToken, allowedText);
                }
                if (!allowed.contains(parsedInt)) {
                    throw invalid("business.midjourneyInvalidDetailQuality", version.modelId(), firstToken, allowedText);
                }
                return parsedInt;
            }
            return 1;
        }
        if (detailQuality != null) {
            if (!allowed.contains(detailQuality)) {
                throw invalid("business.midjourneyInvalidDetailQuality", version.modelId(), detailQuality, allowedText);
            }
            return detailQuality;
        }
        return 1;
    }

    /**
     * 校验 --sv 风格版本参数。
     *
     * @param version Version 模型版本
     * @param sv Integer 结构化传入的 sv
     * @param handwritten Map<String, String> 手写 flag 映射
     * @throws BusinessException 不符合当前版本约束时抛出
     */
    private static void validateSv(Version version, Integer sv, Map<String, String> handwritten) {
        if (version == Version.V8_1) {
            if (sv != null || handwritten.containsKey("sv")) {
                throw invalid("business.midjourneyForbiddenFlag", version.modelId(), "--sv");
            }
            return;
        }
        if (sv != null) {
            if (version == Version.V8_2 && sv != 6) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), sv, "6");
            }
            if (version == Version.V7 && (sv < 1 || sv > 6)) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), sv, "1..6");
            }
        }
        if (handwritten.containsKey("sv") && StringUtils.hasText(handwritten.get("sv"))) {
            String firstToken = handwritten.get("sv").trim().split("\\s+")[0];
            String allowedText = version == Version.V8_2 ? "6" : "1..6";
            BigDecimal parsedDecimal = tryParseDecimal(firstToken);
            if (parsedDecimal == null) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), firstToken, allowedText);
            }
            int parsedInt;
            try {
                parsedInt = parsedDecimal.intValueExact();
            } catch (ArithmeticException ex) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), firstToken, allowedText);
            }
            if (version == Version.V8_2 && parsedInt != 6) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), firstToken, allowedText);
            }
            if (version == Version.V7 && (parsedInt < 1 || parsedInt > 6)) {
                throw invalid("business.midjourneyInvalidSv", version.modelId(), firstToken, allowedText);
            }
        }
    }

    /**
     * 将通用 size 参数转换为 --ar 比例参数。
     *
     * @param rawSize Object 通用 size 参数
     * @param hasHandwrittenAr boolean 用户提示词是否已手写 --ar
     * @return String 需要追加的 --ar 片段，无需追加时返回 null
     * @throws BusinessException size 非空且既非 auto 也非正整数比例格式时抛出
     */
    private static String resolveAspectRatioFlag(Object rawSize, boolean hasHandwrittenAr) {
        if (rawSize == null) {
            return null;
        }
        String size = String.valueOf(rawSize).trim();
        if (size.isEmpty() || "auto".equalsIgnoreCase(size)) {
            return null;
        }
        if (!ASPECT_RATIO_PATTERN.matcher(size).matches()) {
            throw invalid("business.midjourneyInvalidAspectRatio", size);
        }
        return hasHandwrittenAr ? null : "--ar " + size;
    }

    /**
     * 解析原始提示词的首部图片 URL、纯文本正文与尾部手写 flag 集合。
     *
     * @param trimmedRaw String 已去首尾空白的原始提示词
     * @return ParsedPrompt 解析结果
     */
    private static ParsedPrompt parsePrompt(String trimmedRaw) {
        if (!StringUtils.hasText(trimmedRaw)) {
            return new ParsedPrompt(List.of(), "", Map.of());
        }
        // 提取开头连续的 HTTP(S) 图片 URL。
        List<String> leadingUrls = new ArrayList<>();
        int cursor = 0;
        int length = trimmedRaw.length();
        while (cursor < length) {
            int tokenStart = cursor;
            while (tokenStart < length && Character.isWhitespace(trimmedRaw.charAt(tokenStart))) {
                tokenStart++;
            }
            if (tokenStart >= length) {
                break;
            }
            int tokenEnd = tokenStart;
            while (tokenEnd < length && !Character.isWhitespace(trimmedRaw.charAt(tokenEnd))) {
                tokenEnd++;
            }
            String token = trimmedRaw.substring(tokenStart, tokenEnd);
            if (!URL_TOKEN_PATTERN.matcher(token).matches()) {
                cursor = tokenStart;
                break;
            }
            leadingUrls.add(token);
            cursor = tokenEnd;
        }
        String remainder = trimmedRaw.substring(cursor).trim();
        if (!StringUtils.hasText(remainder)) {
            return new ParsedPrompt(leadingUrls, "", Map.of());
        }

        // 查找已识别 flag 出现位置，将其前文本视作正文描述，并记录所有已识别 flag 及其值。
        Matcher matcher = FLAG_PATTERN.matcher(remainder);
        int firstFlagIndex = -1;
        List<FlagMatch> matches = new ArrayList<>();
        while (matcher.find()) {
            int flagStart = matcher.start(1);
            int flagEnd = matcher.end(1);
            if (firstFlagIndex < 0) {
                firstFlagIndex = flagStart;
            }
            matches.add(new FlagMatch(canonicalFlagName(matcher.group(1)), flagStart, flagEnd));
        }
        if (matches.isEmpty()) {
            return new ParsedPrompt(leadingUrls, remainder, Map.of());
        }
        String bodyText = remainder.substring(0, firstFlagIndex).trim();
        Map<String, String> flags = new LinkedHashMap<>();
        for (int index = 0; index < matches.size(); index++) {
            FlagMatch current = matches.get(index);
            int valueEnd = index + 1 < matches.size() ? matches.get(index + 1).start() : remainder.length();
            String value = remainder.substring(current.end(), valueEnd).trim();
            if ("raw".equals(current.name()) || "tile".equals(current.name())) {
                flags.putIfAbsent(current.name(), "");
            } else {
                flags.put(current.name(), value);
            }
        }
        return new ParsedPrompt(leadingUrls, bodyText, flags);
    }

    /**
     * 归一化手写 flag 名称（合并简写与全称）。
     *
     * @param rawFlag String 原始 flag（含 -- 前缀）
     * @return String 归一化键名
     */
    private static String canonicalFlagName(String rawFlag) {
        String name = rawFlag.substring(2).toLowerCase(Locale.ROOT);
        return switch (name) {
            case "c" -> "chaos";
            case "s" -> "stylize";
            case "quality" -> "q";
            case "w" -> "weird";
            default -> name;
        };
    }

    /**
     * 兼容读取 Map 与 Fastjson2 JSONObject 形态的 midjourney 嵌套参数。
     *
     * @param raw Object 原始参数值
     * @return Map<String, Object> 标准化后的参数映射
     * @throws BusinessException 参数既非 null 也非 Map 对象时抛出
     */
    private static Map<String, Object> readMidjourneyMap(Object raw) {
        if (raw == null) {
            return Map.of();
        }
        if (!(raw instanceof Map<?, ?> rawMap)) {
            throw invalid("business.midjourneyInvalidParameters");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : rawMap.entrySet()) {
            if (entry.getKey() != null) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        return result;
    }

    /**
     * 校验列表中每张输入图片 URL 长度不超过上限。
     *
     * @param urls List<String> 图片 URL 列表
     * @throws BusinessException 任意 URL 超过 1024 字符时抛出
     */
    private static void validateImageUrlLengths(List<String> urls) {
        if (urls == null || urls.isEmpty()) {
            return;
        }
        for (String url : urls) {
            validateSingleImageUrlLength(url);
        }
    }

    /**
     * 校验单张输入图片 URL 长度不超过上限（忽略非空值之外的空值）。
     *
     * @param url String 单个 URL 字符串
     * @throws BusinessException URL 超过 1024 字符时抛出
     */
    private static void validateSingleImageUrlLength(String url) {
        if (StringUtils.hasText(url) && url.trim().length() > MAX_IMAGE_URL_LENGTH) {
            throw invalid("business.midjourneyImageUrlTooLong", MAX_IMAGE_URL_LENGTH);
        }
    }

    /**
     * 校验 --sref 参数中的 HTTP(S) URL 长度不超过上限（先剥离可选 ::权重 后缀）。
     *
     * @param rawSref String 结构化或手写的 --sref 参数值
     * @throws BusinessException 任意 HTTP(S) URL 超过 1024 字符时抛出
     */
    private static void validateSrefUrlLengths(String rawSref) {
        if (!StringUtils.hasText(rawSref)) {
            return;
        }
        for (String token : rawSref.trim().split("\\s+")) {
            String withoutWeight = token.replaceFirst("::\\d+(?:\\.\\d+)?$", "");
            if (URL_TOKEN_PATTERN.matcher(withoutWeight).matches() && withoutWeight.length() > MAX_IMAGE_URL_LENGTH) {
                throw invalid("business.midjourneyImageUrlTooLong", MAX_IMAGE_URL_LENGTH);
            }
        }
    }

    /**
     * 过滤并清理参考图 URL 列表。
     *
     * @param imageUrls List<String> 原始参考图地址列表
     * @return List<String> 非空且去除首尾空白的 URL 列表
     */
    private static List<String> normalizeImageUrls(List<String> imageUrls) {
        if (imageUrls == null || imageUrls.isEmpty()) {
            return List.of();
        }
        List<String> normalized = new ArrayList<>(imageUrls.size());
        for (String url : imageUrls) {
            if (StringUtils.hasText(url)) {
                normalized.add(url.trim());
            }
        }
        return normalized;
    }

    /**
     * 读取可选字符串参数，缺省或空串返回 null。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @return String 去除首尾空白的字符串，未提供时返回 null
     */
    private static String readTrimmedString(Map<String, Object> map, String key) {
        Object value = map.get(key);
        if (value == null) {
            return null;
        }
        String text = String.valueOf(value).trim();
        return text.isEmpty() ? null : text;
    }

    /**
     * 读取带默认值的枚举字符串参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @param defaultValue String 默认值
     * @return String 参数值或默认值
     */
    private static String readEnumText(Map<String, Object> map, String key, String defaultValue) {
        String text = readTrimmedString(map, key);
        return text == null ? defaultValue : text;
    }

    /**
     * 读取可选布尔参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @return Boolean 解析后的布尔值，未提供时返回 null
     * @throws BusinessException 无法识别为布尔值时抛出
     */
    private static Boolean readBoolean(Map<String, Object> map, String key) {
        Object value = map.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = String.valueOf(value).trim();
        if (text.isEmpty()) {
            return null;
        }
        if ("true".equalsIgnoreCase(text)) {
            return Boolean.TRUE;
        }
        if ("false".equalsIgnoreCase(text)) {
            return Boolean.FALSE;
        }
        throw invalid("business.midjourneyInvalidBooleanParameter", key);
    }

    /**
     * 读取可选整数参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @return Integer 整数值，未提供时返回 null
     * @throws BusinessException 非整数格式时抛出
     */
    private static Integer readInteger(Map<String, Object> map, String key) {
        Long value = readLong(map, key);
        if (value == null) {
            return null;
        }
        if (value < Integer.MIN_VALUE || value > Integer.MAX_VALUE) {
            throw invalid("business.midjourneyInvalidNumberParameter", key);
        }
        return value.intValue();
    }

    /**
     * 读取并校验指定闭区间内的整数参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @param min int 最小值
     * @param max int 最大值
     * @return Integer 校验后的整数，未提供时返回 null
     * @throws BusinessException 格式错误或超出范围时抛出
     */
    private static Integer readIntegerInRange(Map<String, Object> map, String key, int min, int max) {
        Integer value = readInteger(map, key);
        if (value != null && (value < min || value > max)) {
            throw invalid("business.midjourneyParameterOutOfRange", key, min, max);
        }
        return value;
    }

    /**
     * 读取可选长整数参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @return Long 长整数值，未提供时返回 null
     * @throws BusinessException 非整数格式时抛出
     */
    private static Long readLong(Map<String, Object> map, String key) {
        BigDecimal decimal = readDecimal(map, key);
        if (decimal == null) {
            return null;
        }
        try {
            return decimal.longValueExact();
        } catch (ArithmeticException ex) {
            throw invalid("business.midjourneyInvalidNumberParameter", key);
        }
    }

    /**
     * 读取并校验指定闭区间内的长整数参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @param min long 最小值
     * @param max long 最大值
     * @return Long 校验后的长整数，未提供时返回 null
     * @throws BusinessException 格式错误或超出范围时抛出
     */
    private static Long readLongInRange(Map<String, Object> map, String key, long min, long max) {
        Long value = readLong(map, key);
        if (value != null && (value < min || value > max)) {
            throw invalid("business.midjourneyParameterOutOfRange", key, min, max);
        }
        return value;
    }

    /**
     * 读取可选浮点参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @return BigDecimal 数值，未提供时返回 null
     * @throws BusinessException 非数字格式时抛出
     */
    private static BigDecimal readDecimal(Map<String, Object> map, String key) {
        Object value = map.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean) {
            throw invalid("business.midjourneyInvalidNumberParameter", key);
        }
        String text = String.valueOf(value).trim();
        if (text.isEmpty()) {
            return null;
        }
        BigDecimal parsed = tryParseDecimal(text);
        if (parsed == null) {
            throw invalid("business.midjourneyInvalidNumberParameter", key);
        }
        return parsed;
    }

    /**
     * 读取并校验指定闭区间内的浮点参数。
     *
     * @param map Map<String, Object> Midjourney 参数映射
     * @param key String 字段名
     * @param min BigDecimal 最小值
     * @param max BigDecimal 最大值
     * @return BigDecimal 校验后的数值，未提供时返回 null
     * @throws BusinessException 格式错误或超出范围时抛出
     */
    private static BigDecimal readDecimalInRange(Map<String, Object> map, String key, BigDecimal min, BigDecimal max) {
        BigDecimal value = readDecimal(map, key);
        if (value != null && (value.compareTo(min) < 0 || value.compareTo(max) > 0)) {
            throw invalid("business.midjourneyParameterOutOfRange", key, formatDecimal(min), formatDecimal(max));
        }
        return value;
    }

    /**
     * 尝试解析十进制数值字符串，失败返回 null。
     *
     * @param text String 待解析文本
     * @return BigDecimal 解析结果，非法格式时返回 null
     */
    private static BigDecimal tryParseDecimal(String text) {
        try {
            return new BigDecimal(text);
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    /**
     * 格式化数值并去除无意义尾零（避免科学计数法）。
     *
     * @param value BigDecimal 数值
     * @return String 简洁十进制字符串
     */
    private static String formatDecimal(BigDecimal value) {
        BigDecimal normalized = value.stripTrailingZeros();
        return normalized.compareTo(BigDecimal.ZERO) == 0 ? "0" : normalized.toPlainString();
    }

    /**
     * 构造参数校验业务异常。
     *
     * @param key String 国际化消息键
     * @param args Object... 消息占位参数
     * @return BusinessException 参数无效异常
     */
    private static BusinessException invalid(String key, Object... args) {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(key, args));
    }

    /**
     * 原始提示词解析结果。
     *
     * @param leadingImageUrls List<String> 提示词首部已有图片 URL 列表
     * @param bodyText String 剥离首部 URL 与尾部参数后的纯文本描述
     * @param flags Map<String, String> 已识别的手写 flag 映射
     */
    private record ParsedPrompt(List<String> leadingImageUrls, String bodyText, Map<String, String> flags) {
    }

    /**
     * 正则命中的单个 flag 位置信息。
     *
     * @param name String 归一化 flag 名称
     * @param start int flag 在 remainder 中的起始下标
     * @param end int flag 在 remainder 中的结束下标
     */
    private record FlagMatch(String name, int start, int end) {
    }
}
