package com.novanovastudio.ai;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;

/**
 * 文本模型通用思考强度配置校验与跨渠道映射工具。
 * <p>
 * 统一对外暴露 {@code default} / {@code low} / {@code medium} / {@code high} / {@code max} 五档：
 * {@code default} 表示跟随模型默认，不强制下发强度覆写字段；其余四档按各渠道协议映射为对应参数或推理预算。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 22:02
 */
public final class ThinkingEffortSupport {

    /** 默认档位：跟随模型本身行为，不强行传思考强度参数。 */
    public static final String DEFAULT = "default";
    /** 低档位：偏向快速响应与低 Token 消耗。 */
    public static final String LOW = "low";
    /** 中档位：速度与推理深度的均衡档。 */
    public static final String MEDIUM = "medium";
    /** 高档位：适合复杂规划与深度推理。 */
    public static final String HIGH = "high";
    /** 极高档位：极限推理预算。 */
    public static final String MAX = "max";

    /** DTO {@code @Pattern} 校验正则。 */
    public static final String VALIDATION_REGEXP = "default|low|medium|high|max";

    /** 合法思考强度集合。 */
    public static final Set<String> SUPPORTED = Set.of(DEFAULT, LOW, MEDIUM, HIGH, MAX);

    private ThinkingEffortSupport() {
    }

    /**
     * 规范化运行时思考强度，缺失或未知值回退为 {@code default}。
     *
     * @param effort String 原始配置值
     * @return String 规范化档位（default/low/medium/high/max）
     */
    public static String normalizeOrDefault(String effort) {
        if (effort == null || effort.isBlank()) {
            return DEFAULT;
        }
        String normalized = effort.trim().toLowerCase(Locale.ROOT);
        return SUPPORTED.contains(normalized) ? normalized : DEFAULT;
    }

    /**
     * 校验并规范化接口入参的思考强度；空值使用 {@code default}，非法值抛出业务参数异常。
     *
     * @param effort String 接口入参值
     * @return String 规范化档位
     */
    public static String validateAndNormalize(String effort) {
        if (effort == null || effort.isBlank()) {
            return DEFAULT;
        }
        String normalized = effort.trim().toLowerCase(Locale.ROOT);
        if (!SUPPORTED.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.thinkingIntensityMustBeHighOrMax"));
        }
        return normalized;
    }

    /**
     * 判断配置是否显式指定了非 {@code default} 档位。
     *
     * @param effort String 思考强度
     * @return boolean 显式指定档位时返回 true
     */
    public static boolean isExplicit(String effort) {
        return !DEFAULT.equals(normalizeOrDefault(effort));
    }

    /**
     * 解析 OpenAI / DeepSeek Chat Completions 渠道应下发的 {@code reasoning_effort}。
     * {@code default} 时返回空，避免覆盖模型默认行为。
     *
     * @param effort String 通用思考强度
     * @return Optional&lt;String&gt; 需下发的 reasoning_effort 值
     */
    public static Optional<String> openAiReasoningEffort(String effort) {
        String normalized = normalizeOrDefault(effort);
        return DEFAULT.equals(normalized) ? Optional.empty() : Optional.of(normalized);
    }

    /**
     * 解析 OpenAI Responses API 应下发的 {@code reasoning.effort}。
     * {@code default} 时返回空；{@code max} 映射为标准枚举 {@code high}。
     *
     * @param effort String 通用思考强度
     * @return Optional&lt;String&gt; 需下发的 reasoning.effort 值
     */
    public static Optional<String> openAiResponsesReasoningEffort(String effort) {
        String normalized = normalizeOrDefault(effort);
        return switch (normalized) {
            case LOW, MEDIUM, HIGH -> Optional.of(normalized);
            case MAX -> Optional.of(HIGH);
            default -> Optional.empty();
        };
    }

    /**
     * 解析 OpenRouter {@code reasoning} 请求体对象。
     * {@code default} 时仅开启 {@code enabled=true}，其余档位传递具体 {@code effort}。
     *
     * @param effort String 通用思考强度
     * @return Map&lt;String, Object&gt; OpenRouter reasoning 对象
     */
    public static Map<String, Object> openRouterReasoningParam(String effort) {
        String normalized = normalizeOrDefault(effort);
        if (DEFAULT.equals(normalized)) {
            return Map.of("enabled", true);
        }
        return Map.of("effort", normalized);
    }

    /**
     * 解析 Gemini {@code thinkingBudget}（Token 预算）。
     * {@code default} 时不设置预算，由模型使用默认动态思考策略。
     *
     * @param effort String 通用思考强度
     * @return OptionalInt thinkingBudget 数值
     */
    public static OptionalInt geminiThinkingBudget(String effort) {
        return switch (normalizeOrDefault(effort)) {
            case LOW -> OptionalInt.of(2048);
            case MEDIUM -> OptionalInt.of(8192);
            case HIGH -> OptionalInt.of(16384);
            case MAX -> OptionalInt.of(24576);
            default -> OptionalInt.empty();
        };
    }

    /**
     * 解析 Anthropic {@code thinking.budget_tokens}（Token 预算）。
     *
     * @param effort String 通用思考强度
     * @return int budget_tokens 数值
     */
    public static int anthropicThinkingBudget(String effort) {
        return switch (normalizeOrDefault(effort)) {
            case LOW -> 2048;
            case MEDIUM -> 4096;
            case MAX -> 16384;
            case DEFAULT, HIGH -> 8192;
            default -> 8192;
        };
    }
}
