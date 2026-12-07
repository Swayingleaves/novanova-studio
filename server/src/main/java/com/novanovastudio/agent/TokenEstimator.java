package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ToolSchema;
import java.util.List;

/**
 * 在上游模型渠道未返回 usage 时，基于字符类型权重估算输入与输出 Token 数。
 * <p>
 * CJK 字符按约 1.5 字符 / token 估算，其余字符（英文、数字、JSON、标点）按约 4 字符 / token 估算。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:57
 */
public final class TokenEstimator {

    private TokenEstimator() {
    }

    /**
     * 估算输入消息与工具定义的 Token 数。
     *
     * @param messages List&lt;Msg&gt; 输入消息列表
     * @param tools    List&lt;ToolSchema&gt; 工具定义列表
     * @return long 估算输入 Token 数
     */
    public static long estimateInputTokens(List<Msg> messages, List<ToolSchema> tools) {
        CharCounts counts = new CharCounts();
        if (messages != null) {
            for (Msg msg : messages) {
                if (msg == null) {
                    continue;
                }
                if (msg.getName() != null) {
                    counts.addText(msg.getName());
                }
                appendContentBlocks(counts, msg.getContent());
            }
        }
        if (tools != null && !tools.isEmpty()) {
            for (ToolSchema tool : tools) {
                if (tool == null) {
                    continue;
                }
                counts.addText(tool.getName());
                counts.addText(tool.getDescription());
                if (tool.getParameters() != null && !tool.getParameters().isEmpty()) {
                    counts.addText(JSON.toJSONString(tool.getParameters()));
                }
                if (tool.getOutputSchema() != null && !tool.getOutputSchema().isEmpty()) {
                    counts.addText(JSON.toJSONString(tool.getOutputSchema()));
                }
            }
        }
        return counts.toTokens();
    }

    /**
     * 估算单帧输出内容块列表对应的字符统计增量并写入缓冲区。
     *
     * @param blocks List&lt;ContentBlock&gt; 输出内容块
     * @param builder StringBuilder 输出文本累计缓冲
     */
    public static void appendOutputBlocks(List<ContentBlock> blocks, StringBuilder builder) {
        if (blocks == null || blocks.isEmpty() || builder == null) {
            return;
        }
        for (ContentBlock block : blocks) {
            appendBlockText(builder, block);
        }
    }

    /**
     * 将累计输出文本转换为估算 Token 数。
     *
     * @param outputText CharSequence 累计输出文本
     * @return long 估算输出 Token 数
     */
    public static long estimateTextTokens(CharSequence outputText) {
        if (outputText == null || outputText.isEmpty()) {
            return 0L;
        }
        CharCounts counts = new CharCounts();
        counts.addText(outputText);
        return counts.toTokens();
    }

    private static void appendContentBlocks(CharCounts counts, List<ContentBlock> blocks) {
        if (blocks == null) {
            return;
        }
        StringBuilder sb = new StringBuilder();
        for (ContentBlock block : blocks) {
            appendBlockText(sb, block);
        }
        counts.addText(sb);
    }

    private static void appendBlockText(StringBuilder sb, ContentBlock block) {
        switch (block) {
            case null -> { }
            case TextBlock text -> appendIfPresent(sb, text.getText());
            case ThinkingBlock thinking -> appendIfPresent(sb, thinking.getThinking());
            case ToolUseBlock toolUse -> {
                appendIfPresent(sb, toolUse.getName());
                appendIfPresent(sb, toolUse.getContent());
                if (toolUse.getInput() != null && !toolUse.getInput().isEmpty()) {
                    sb.append(JSON.toJSONString(toolUse.getInput()));
                }
            }
            case ToolResultBlock toolResult -> {
                appendIfPresent(sb, toolResult.getName());
                if (toolResult.getOutput() != null) {
                    for (ContentBlock child : toolResult.getOutput()) {
                        appendBlockText(sb, child);
                    }
                }
            }
            default -> appendIfPresent(sb, block.toString());
        }
    }

    private static void appendIfPresent(StringBuilder sb, String value) {
        if (value != null && !value.isEmpty()) {
            sb.append(value);
        }
    }

    /** 区分 CJK 与非 CJK 字符的计数器。 */
    private static final class CharCounts {
        private long cjkChars;
        private long otherChars;

        void addText(CharSequence text) {
            if (text == null || text.isEmpty()) {
                return;
            }
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                if (isCjk(c)) {
                    cjkChars++;
                } else {
                    otherChars++;
                }
            }
        }

        long toTokens() {
            if (cjkChars == 0 && otherChars == 0) {
                return 0L;
            }
            long cjkTokens = (long) Math.ceil(cjkChars / 1.5d);
            long otherTokens = (long) Math.ceil(otherChars / 4.0d);
            return Math.max(1L, cjkTokens + otherTokens);
        }

        private static boolean isCjk(char c) {
            Character.UnicodeBlock block = Character.UnicodeBlock.of(c);
            return block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS
                    || block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_A
                    || block == Character.UnicodeBlock.CJK_UNIFIED_IDEOGRAPHS_EXTENSION_B
                    || block == Character.UnicodeBlock.CJK_COMPATIBILITY_IDEOGRAPHS
                    || block == Character.UnicodeBlock.CJK_SYMBOLS_AND_PUNCTUATION
                    || block == Character.UnicodeBlock.HALFWIDTH_AND_FULLWIDTH_FORMS
                    || block == Character.UnicodeBlock.HIRAGANA
                    || block == Character.UnicodeBlock.KATAKANA
                    || block == Character.UnicodeBlock.HANGUL_SYLLABLES;
        }
    }
}
