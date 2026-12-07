import { creditAmount, creditText, type CreditAmount } from "./credit-amounts";

/** 故事知识库分析容量可选覆盖配置（未配置项使用系统内置默认值）。 */
export type StoryBibleCapacityConfiguration = {
    contextWindowTokens?: number | null;
    maximumInputCharacters?: number | null;
    maximumOutputTokens?: number | null;
    maximumSupplementCalls?: number | null;
};

/** 文本模型按 Token 实时计费配置（单位：积分 / 100 万 Token）。 */
export type TextBillingConfiguration = {
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    storyBibleCapacity?: StoryBibleCapacityConfiguration | null;
};

/** 单次对话、草稿或任务返回的 Token 与积分消耗汇总。 */
export type TokenUsageSummary = {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    totalTokens: number;
    callCount: number;
    estimated: boolean;
    consumedCredits: CreditAmount;
};

/** 任务启动前基于批次数、上下文和模型单价估算的 Token 与积分消耗区间。 */
export type TokenCostEstimate = {
    estimatedInputTokensMin: number;
    estimatedInputTokensMax: number;
    estimatedOutputTokensMin: number;
    estimatedOutputTokensMax: number;
    estimatedMinCredits: CreditAmount;
    estimatedMaxCredits: CreditAmount;
};

/** 默认故事知识库分析容量，与后端 StoryBibleSupport 保持一致。 */
export const DEFAULT_STORY_BIBLE_CAPACITY: Required<StoryBibleCapacityConfiguration> = {
    contextWindowTokens: 128000,
    maximumInputCharacters: 30000,
    maximumOutputTokens: 8192,
    maximumSupplementCalls: 10,
};

/** 创建空文本模型 Token 计费配置（免费）。 */
export function createTextBillingConfiguration(): TextBillingConfiguration {
    return {
        inputCreditsPerMillion: "0",
        outputCreditsPerMillion: "0",
        cachedInputCreditsPerMillion: null,
        storyBibleCapacity: null,
    };
}

/** 归一化服务端返回的文本模型 Token 计费配置。 */
export function normalizeTextBillingConfiguration(
    configuration: TextBillingConfiguration | null | undefined,
): TextBillingConfiguration | null {
    if (!configuration) {
        return null;
    }
    const capacity = configuration.storyBibleCapacity;
    const normalizedCapacity = capacity && (
        (capacity.contextWindowTokens != null && capacity.contextWindowTokens > 0) ||
        (capacity.maximumInputCharacters != null && capacity.maximumInputCharacters > 0) ||
        (capacity.maximumOutputTokens != null && capacity.maximumOutputTokens > 0) ||
        (capacity.maximumSupplementCalls != null && capacity.maximumSupplementCalls >= 0)
    )
        ? {
            contextWindowTokens: capacity.contextWindowTokens != null && capacity.contextWindowTokens > 0
                ? Math.floor(capacity.contextWindowTokens) : null,
            maximumInputCharacters: capacity.maximumInputCharacters != null && capacity.maximumInputCharacters > 0
                ? Math.floor(capacity.maximumInputCharacters) : null,
            maximumOutputTokens: capacity.maximumOutputTokens != null && capacity.maximumOutputTokens > 0
                ? Math.floor(capacity.maximumOutputTokens) : null,
            maximumSupplementCalls: capacity.maximumSupplementCalls != null && capacity.maximumSupplementCalls >= 0
                ? Math.floor(capacity.maximumSupplementCalls) : null,
        }
        : null;
    return {
        inputCreditsPerMillion: creditText(configuration.inputCreditsPerMillion ?? 0),
        outputCreditsPerMillion: creditText(configuration.outputCreditsPerMillion ?? 0),
        cachedInputCreditsPerMillion:
            configuration.cachedInputCreditsPerMillion !== null &&
            configuration.cachedInputCreditsPerMillion !== undefined &&
            String(configuration.cachedInputCreditsPerMillion).trim() !== ""
                ? creditText(configuration.cachedInputCreditsPerMillion)
                : null,
        storyBibleCapacity: normalizedCapacity,
    };
}

/** 判断文本模型是否配置了任何正数 Token 单价。 */
export function hasPositiveTextBillingRate(
    billing: TextBillingConfiguration | null | undefined,
): boolean {
    if (!billing) return false;
    return (
        creditAmount(billing.inputCreditsPerMillion).greaterThan(0) ||
        creditAmount(billing.outputCreditsPerMillion).greaterThan(0) ||
        (billing.cachedInputCreditsPerMillion !== null &&
            billing.cachedInputCreditsPerMillion !== undefined &&
            creditAmount(billing.cachedInputCreditsPerMillion).greaterThan(0))
    );
}

/** 从 modelCosts 列表中查找指定模型的文本 Token 计费配置。 */
export function resolveModelTextBillingConfiguration(
    modelCosts: Array<{ model: string; textBillingConfiguration?: TextBillingConfiguration | null }> | null | undefined,
    model: string | null | undefined,
): TextBillingConfiguration | null {
    if (!model || !modelCosts?.length) return null;
    const entry = modelCosts.find((item) => item.model === model);
    return entry?.textBillingConfiguration ?? null;
}

/** 格式化每百万 Token 积分单价展示文案。 */
export function formatTextBillingRate(
    billing: TextBillingConfiguration | null | undefined,
): string {
    if (!hasPositiveTextBillingRate(billing) || !billing) {
        return "免费";
    }
    const inputText = creditText(billing.inputCreditsPerMillion || 0);
    const outputText = creditText(billing.outputCreditsPerMillion || 0);
    const cachedText =
        billing.cachedInputCreditsPerMillion !== null &&
        billing.cachedInputCreditsPerMillion !== undefined &&
        String(billing.cachedInputCreditsPerMillion).trim() !== ""
            ? ` · 缓存 ${creditText(billing.cachedInputCreditsPerMillion)}`
            : "";
    return `输入 ${inputText} / 输出 ${outputText}${cachedText} 积分 / 100万 Token`;
}

/** 格式化 Token 数量（例如 1,250 或 12.5k）。 */
export function formatTokenCount(count: number | null | undefined): string {
    const safe = Math.max(0, Math.floor(Number(count) || 0));
    if (safe >= 1_000_000) {
        return `${(safe / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
    }
    if (safe >= 10_000) {
        return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    }
    return safe.toLocaleString("zh-CN");
}

/** 格式化单轮或单任务的简洁 Token 与积分消耗摘要。 */
export function formatTokenUsageCompact(usage: TokenUsageSummary | null | undefined): string {
    if (!usage) return "";
    const credits = creditAmount(usage.consumedCredits || 0);
    const tokenText = `${formatTokenCount(usage.totalTokens)} tokens`;
    const estSuffix = usage.estimated ? "（估算）" : "";
    if (credits.greaterThan(0)) {
        return `消耗 ${creditText(credits)} 积分 · ${tokenText}${estSuffix}`;
    }
    return `${tokenText}${estSuffix}`;
}

/** 格式化预估 Token 区间（例如 12,000 或 12.0k ~ 28.5k）。 */
export function formatTokenRange(min: number | null | undefined, max: number | null | undefined): string {
    const safeMin = Math.max(0, Math.floor(Number(min) || 0));
    const safeMax = Math.max(safeMin, Math.floor(Number(max) || 0));
    if (safeMin === safeMax) return formatTokenCount(safeMin);
    return `${formatTokenCount(safeMin)} ~ ${formatTokenCount(safeMax)}`;
}

/** 格式化预估消耗积分区间（免费 / 单点 / 上下限区间）。 */
export function formatEstimatedCreditRange(estimate: TokenCostEstimate | null | undefined): string {
    if (!estimate) return "按实际 Token 实时结算";
    const maxVal = creditAmount(estimate.estimatedMaxCredits || 0);
    if (maxVal.lte(0)) return "免费（0 积分）";
    const minVal = creditAmount(estimate.estimatedMinCredits || 0);
    if (minVal.eq(maxVal)) return `预计约 ${creditText(maxVal)} 积分`;
    return `预计约 ${creditText(minVal)} ~ ${creditText(maxVal)} 积分`;
}
