package com.novanovastudio.ai.provider;

import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 画布语音语言对应的 MiniMax 音色，以及非中文文案的翻译。
 */
final class SpeechLanguageSupport {

    static final String DEFAULT_VOICE = "male-qn-qingse";

    private static final Map<String, String> VOICES = Map.of(
            "Chinese,Yue", "Cantonese_GentleLady",
            "English", "English_Graceful_Lady",
            "Japanese", "Japanese_KindLady");

    private static final Map<String, String> NAMES = Map.ofEntries(
            Map.entry("English", "英语"),
            Map.entry("Japanese", "日语"),
            Map.entry("Korean", "韩语"),
            Map.entry("Spanish", "西班牙语"),
            Map.entry("French", "法语"),
            Map.entry("Russian", "俄语"),
            Map.entry("German", "德语"),
            Map.entry("Portuguese", "葡萄牙语"),
            Map.entry("Arabic", "阿拉伯语"),
            Map.entry("Italian", "意大利语"),
            Map.entry("Indonesian", "印尼语"),
            Map.entry("Vietnamese", "越南语"),
            Map.entry("Turkish", "土耳其语"),
            Map.entry("Dutch", "荷兰语"),
            Map.entry("Ukrainian", "乌克兰语"),
            Map.entry("Thai", "泰语"),
            Map.entry("Polish", "波兰语"),
            Map.entry("Romanian", "罗马尼亚语"),
            Map.entry("Greek", "希腊语"),
            Map.entry("Czech", "捷克语"),
            Map.entry("Finnish", "芬兰语"),
            Map.entry("Hindi", "印地语"),
            Map.entry("Bulgarian", "保加利亚语"),
            Map.entry("Danish", "丹麦语"),
            Map.entry("Hebrew", "希伯来语"),
            Map.entry("Malay", "马来语"),
            Map.entry("Persian", "波斯语"),
            Map.entry("Slovak", "斯洛伐克语"),
            Map.entry("Swedish", "瑞典语"),
            Map.entry("Croatian", "克罗地亚语"),
            Map.entry("Filipino", "菲律宾语"),
            Map.entry("Hungarian", "匈牙利语"),
            Map.entry("Norwegian", "挪威语"),
            Map.entry("Slovenian", "斯洛文尼亚语"),
            Map.entry("Catalan", "加泰罗尼亚语"),
            Map.entry("Nynorsk", "尼诺斯克语"),
            Map.entry("Tamil", "泰米尔语"),
            Map.entry("Afrikaans", "阿非利卡语"));

    private static final Pattern JAPANESE_KANA = Pattern.compile("[\\u3040-\\u30ff]");
    private static final Pattern HANGUL = Pattern.compile("[\\uac00-\\ud7af]");
    private static final Pattern CJK = Pattern.compile("[\\u4e00-\\u9fff]");
    private static final Pattern CYRILLIC = Pattern.compile("[\\u0400-\\u04ff]");
    private static final Pattern ARABIC = Pattern.compile("[\\u0600-\\u06ff]");
    private static final Pattern THAI = Pattern.compile("[\\u0e00-\\u0e7f]");
    private static final Pattern HEBREW = Pattern.compile("[\\u0590-\\u05ff]");
    private static final Pattern GREEK = Pattern.compile("[\\u0370-\\u03ff]");
    private static final Pattern DEVANAGARI = Pattern.compile("[\\u0900-\\u097f]");
    private static final Pattern TAMIL = Pattern.compile("[\\u0b80-\\u0bff]");

    private SpeechLanguageSupport() {
    }

    /** 有对应系统音色时返回音色 ID，否则返回空。 */
    static String defaultVoice(String language) {
        return VOICES.get(language);
    }

    /**
     * 中文和粤语直接朗读原文。其他语言在文本还不是该文字时需要先翻译。
     */
    static boolean shouldTranslate(String language, String text) {
        if (!StringUtils.hasText(text) || !NAMES.containsKey(language)) return false;
        return !alreadyWrittenIn(language, text);
    }

    static Mono<String> translate(AgentScopeModelFactory factory, int timeoutSeconds, String text, String language) {
        String prompt = "把下面文本翻译成" + NAMES.get(language) + "。只返回译文，不要解释，不要加引号或 Markdown。品牌和专有名词可保留原文。\n\n" + text;
        return factory.defaultTextModel()
                .flatMap(model -> {
                    Msg userMsg = Msg.builder().role(MsgRole.USER).textContent(prompt).build();
                    return model.stream(List.of(userMsg), List.of(), GenerateOptions.builder().build())
                            .map(SpeechLanguageSupport::chatText)
                            .collectList()
                            .map(parts -> cleanTranslation(String.join("", parts)))
                            .timeout(Duration.ofSeconds(timeoutSeconds));
                })
                .flatMap(translated -> StringUtils.hasText(translated)
                        ? Mono.just(translated)
                        : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.speechTextTranslationFailed", "empty"))));
    }

    private static boolean alreadyWrittenIn(String language, String text) {
        return switch (language) {
            case "Japanese" -> JAPANESE_KANA.matcher(text).find();
            case "Korean" -> HANGUL.matcher(text).find();
            case "Thai" -> THAI.matcher(text).find();
            case "Arabic", "Persian" -> ARABIC.matcher(text).find();
            case "Hebrew" -> HEBREW.matcher(text).find();
            case "Greek" -> GREEK.matcher(text).find();
            case "Hindi" -> DEVANAGARI.matcher(text).find();
            case "Tamil" -> TAMIL.matcher(text).find();
            case "Russian", "Ukrainian", "Bulgarian" -> CYRILLIC.matcher(text).find();
            default -> !CJK.matcher(text).find();
        };
    }

    private static String chatText(ChatResponse response) {
        if (response == null || response.getContent() == null) return "";
        StringBuilder builder = new StringBuilder();
        response.getContent().forEach(block -> {
            if (block instanceof TextBlock text) builder.append(text.getText());
        });
        return builder.toString();
    }

    private static String cleanTranslation(String text) {
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.startsWith("```")) {
            int firstBreak = trimmed.indexOf('\n');
            int lastFence = trimmed.lastIndexOf("```");
            if (firstBreak >= 0 && lastFence > firstBreak) trimmed = trimmed.substring(firstBreak + 1, lastFence).trim();
        }
        if ((trimmed.startsWith("\"") && trimmed.endsWith("\"")) || (trimmed.startsWith("「") && trimmed.endsWith("」"))) {
            trimmed = trimmed.substring(1, trimmed.length() - 1).trim();
        }
        return trimmed;
    }
}
