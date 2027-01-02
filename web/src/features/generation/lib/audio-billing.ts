import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import type { AudioBillingConfiguration, AudioBillingUnit, ModelCreditUnit } from "@/features/settings/stores/use-config-store";

const ONE_MILLION = 1_000_000;
const TEN_THOUSAND = 10_000;
const DEFAULT_AUDIO_ESTIMATED_OUTPUT_TOKENS = 1_000;
const MIN_AUDIO_ESTIMATED_INPUT_TOKENS = 200;

/** 音频计费估算入参。 */
export interface AudioBillingEstimateOptions {
    /** 提示词全文（按字符计费时按 Unicode 码点计数）。 */
    prompt?: string;
    /** 提示词长度（按 Token 计费预扣估算用；未传时回退 prompt 字符长度）。 */
    promptLength?: number;
    /** 参考音视频时长（秒，按秒计费预扣估算用）。 */
    sourceDurationSeconds?: number;
    /** 请求次数，默认 1。 */
    count?: number;
    /** 当未传 audioBillingConfiguration 时用于回退推导计费单位。 */
    fallbackUnit?: ModelCreditUnit;
}

/** 音频模型价格徽章结构，与 ModelOptionPriceBadge 保持一致。 */
export interface AudioBillingPriceBadge {
    label: string;
    title: string;
    isFree: boolean;
    actualCostSettlement?: boolean;
}

function parseNonNegativeCredit(value: CreditAmount | null | undefined): ReturnType<typeof creditAmount> | null {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    try {
        const parsed = creditAmount(value);
        return parsed.isFinite() && parsed.gte(0) ? parsed : null;
    } catch {
        return null;
    }
}

function applyMinimumAmount(estimated: ReturnType<typeof creditAmount>, minimum?: CreditAmount | null): ReturnType<typeof creditAmount> {
    const minAmount = parseNonNegativeCredit(minimum);
    if (!minAmount) return estimated;
    return minAmount.gt(estimated) ? minAmount : estimated;
}

/**
 * 创建指定计费模式的默认音频计费配置。
 */
export function createAudioBillingConfiguration(billingUnit: AudioBillingUnit = "generation"): AudioBillingConfiguration {
    if (billingUnit === "second") {
        return {
            billingUnit: "second",
            creditsPerSecond: "0",
            minimumPreChargeCredits: null,
        };
    }
    if (billingUnit === "token") {
        return {
            billingUnit: "token",
            inputCreditsPerMillion: "0",
            outputCreditsPerMillion: "0",
            minimumPreChargeCredits: null,
        };
    }
    if (billingUnit === "character") {
        return {
            billingUnit: "character",
            creditsPerTenThousandCharacters: "0",
            minimumPreChargeCredits: null,
        };
    }
    return {
        billingUnit: "generation",
        minimumPreChargeCredits: null,
    };
}

/**
 * 解析音频模型当前生效的计费模式，默认回退为按次（generation）。
 */
export function resolveAudioBillingUnit(
    configuration?: AudioBillingConfiguration | null,
    fallbackUnit?: ModelCreditUnit,
): AudioBillingUnit {
    const candidate = configuration?.billingUnit ?? fallbackUnit;
    if (candidate === "second" || candidate === "token" || candidate === "character") {
        return candidate;
    }
    return "generation";
}

/**
 * 判断音频模型是否属于「提交预扣 + 完成后多退少补」的后结算模式。
 * 按秒（second）与按 Token（token）需要事后结算；按次（generation）与按万字符（character）为提交时确定性扣费。
 */
export function isAudioPostSettlementBilling(
    configuration?: AudioBillingConfiguration | null,
    fallbackUnit?: ModelCreditUnit,
): boolean {
    const unit = resolveAudioBillingUnit(configuration, fallbackUnit);
    return unit === "second" || unit === "token";
}

/**
 * 归一化音频计费配置；按次模式无额外字段需求时返回 null。
 */
export function normalizeAudioBillingConfiguration(
    configuration: AudioBillingConfiguration | null | undefined,
    fallbackUnit?: ModelCreditUnit,
): AudioBillingConfiguration | null {
    const unit = resolveAudioBillingUnit(configuration, fallbackUnit);
    if (unit === "generation") return null;
    const minAmount = parseNonNegativeCredit(configuration?.minimumPreChargeCredits);
    const minimumPreChargeCredits = minAmount ? creditText(minAmount) : null;
    if (unit === "second") {
        return {
            billingUnit: "second",
            creditsPerSecond: creditText(parseNonNegativeCredit(configuration?.creditsPerSecond) ?? 0),
            minimumPreChargeCredits,
        };
    }
    if (unit === "token") {
        return {
            billingUnit: "token",
            inputCreditsPerMillion: creditText(parseNonNegativeCredit(configuration?.inputCreditsPerMillion) ?? 0),
            outputCreditsPerMillion: creditText(parseNonNegativeCredit(configuration?.outputCreditsPerMillion) ?? 0),
            minimumPreChargeCredits,
        };
    }
    return {
        billingUnit: "character",
        creditsPerTenThousandCharacters: creditText(parseNonNegativeCredit(configuration?.creditsPerTenThousandCharacters) ?? 0),
        minimumPreChargeCredits,
    };
}

/**
 * 按 Unicode 码点统计提示词字符数，与 Java String.codePointCount 口径一致（正确处理中文与 Emoji）。
 */
export function countAudioPromptCodePoints(prompt?: string | null): number {
    const trimmed = (prompt ?? "").trim();
    if (!trimmed) return 0;
    return Array.from(trimmed).length;
}

/**
 * 根据音频生成模式解析参考音视频时长（秒），用于按秒计费提交与预估报价。
 */
export function resolveAudioSourceDurationSeconds(
    seedAudioMode: string | null | undefined,
    videos: ReadonlyArray<{ durationMs?: number | null }>,
    audios: ReadonlyArray<{ durationMs?: number | null }>,
): number | undefined {
    const firstDurationSeconds = (items: ReadonlyArray<{ durationMs?: number | null }>) => {
        const hit = items.find(
            (item) => typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs > 0,
        );
        return hit?.durationMs ? hit.durationMs / 1000 : undefined;
    };
    if (seedAudioMode === "video-to-audio" || seedAudioMode === "video-dubbing") {
        return firstDurationSeconds(videos);
    }
    if (seedAudioMode === "audio-separation") {
        return firstDurationSeconds(audios);
    }
    return firstDurationSeconds(videos) ?? firstDurationSeconds(audios);
}

/**
 * 与后端 MediaTokenBillingSupport 100% 一致的音频提交扣费 / 预扣估算公式。
 */
export function estimateAudioCreditCost(
    configuration: AudioBillingConfiguration | null | undefined,
    fallbackCredits: CreditAmount | null | undefined,
    options: AudioBillingEstimateOptions = {},
): CreditAmount {
    const count = Math.max(1, Math.floor(Math.abs(Number(options.count ?? 1)) || 1));
    const unit = resolveAudioBillingUnit(configuration, options.fallbackUnit);

    if (unit === "second") {
        const rawDuration = options.sourceDurationSeconds;
        const estimatedSeconds =
            typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
                ? Math.max(1, Math.ceil(rawDuration))
                : 1;
        const rate = parseNonNegativeCredit(configuration?.creditsPerSecond) ?? creditAmount(0);
        const estimated = applyMinimumAmount(rate.times(estimatedSeconds), configuration?.minimumPreChargeCredits);
        return creditText(estimated.times(count));
    }

    if (unit === "token") {
        const rawPromptLength =
            typeof options.promptLength === "number" && Number.isFinite(options.promptLength)
                ? options.promptLength
                : countAudioPromptCodePoints(options.prompt);
        const estimatedInputTokens = Math.max(MIN_AUDIO_ESTIMATED_INPUT_TOKENS, Math.max(0, Math.floor(rawPromptLength)));
        const inputRate = parseNonNegativeCredit(configuration?.inputCreditsPerMillion) ?? creditAmount(0);
        const outputRate = parseNonNegativeCredit(configuration?.outputCreditsPerMillion) ?? creditAmount(0);
        const rawEstimated = inputRate
            .times(estimatedInputTokens)
            .div(ONE_MILLION)
            .plus(outputRate.times(DEFAULT_AUDIO_ESTIMATED_OUTPUT_TOKENS).div(ONE_MILLION));
        const estimated = applyMinimumAmount(rawEstimated, configuration?.minimumPreChargeCredits);
        return creditText(estimated.times(count));
    }

    if (unit === "character") {
        const charCount = countAudioPromptCodePoints(options.prompt);
        const rate = parseNonNegativeCredit(configuration?.creditsPerTenThousandCharacters) ?? creditAmount(0);
        const rawEstimated = rate.times(charCount).div(TEN_THOUSAND);
        const estimated = applyMinimumAmount(rawEstimated, configuration?.minimumPreChargeCredits);
        return creditText(estimated.times(count));
    }

    const base = parseNonNegativeCredit(fallbackCredits) ?? creditAmount(0);
    return creditText(base.times(count));
}

/**
 * 格式化音频模型的选择器价格徽章：
 * - 按次：X/次
 * - 按秒：X/秒
 * - 按 Token：入X/出Y · 1M
 * - 按万字符：X/万字
 * 并兼容 actualCostSettlement 预扣前缀与清晰 hover 说明。
 */
export function formatAudioBillingPriceBadge(
    configuration: AudioBillingConfiguration | null | undefined,
    fallbackCredits: CreditAmount | null | undefined,
    actualCostSettlement = false,
    fallbackUnit?: ModelCreditUnit,
): AudioBillingPriceBadge | null {
    const unit = resolveAudioBillingUnit(configuration, fallbackUnit);
    const minAmount = parseNonNegativeCredit(configuration?.minimumPreChargeCredits);
    const minSuffix = minAmount ? `，最低${unit === "character" ? "计费" : "预扣"} ${creditText(minAmount)} 积分` : "";

    if (unit === "second") {
        const rate = parseNonNegativeCredit(configuration?.creditsPerSecond) ?? creditAmount(0);
        const rateText = creditText(rate);
        const isFree = rate.eq(0) && !minAmount;
        if (actualCostSettlement) {
            return {
                label: `预扣 ${rateText}/秒`,
                title: `提交时按估算秒数预扣（${rateText} 积分/秒${minSuffix}），完成后按实际生成秒数多退少补；若渠道返回实扣费用则优先按实扣结算。`,
                isFree: false,
                actualCostSettlement: true,
            };
        }
        return {
            label: isFree ? "免费" : `${rateText}/秒`,
            title: isFree
                ? "免费使用（0 积分）"
                : `按秒计费（${rateText} 积分/秒${minSuffix}；提交时预扣，完成后按实际生成秒数多退少补）`,
            isFree,
        };
    }

    if (unit === "token") {
        const inAmount = parseNonNegativeCredit(configuration?.inputCreditsPerMillion) ?? creditAmount(0);
        const outAmount = parseNonNegativeCredit(configuration?.outputCreditsPerMillion) ?? creditAmount(0);
        const inText = creditText(inAmount);
        const outText = creditText(outAmount);
        const isFree = inAmount.eq(0) && outAmount.eq(0) && !minAmount;
        if (actualCostSettlement) {
            return {
                label: isFree ? "按实结算" : `入${inText}/出${outText} · 1M`,
                title: `按实际费用多退少补（输入 ${inText}、输出 ${outText} 积分/100万 Token${minSuffix}；若未返回实扣费用则按 Token 结算）`,
                isFree: false,
                actualCostSettlement: true,
            };
        }
        return {
            label: isFree ? "免费" : `入${inText}/出${outText} · 1M`,
            title: isFree
                ? "免费使用（0 积分）"
                : `按 Token 计费（输入 ${inText}、输出 ${outText} 积分/100万 Token${minSuffix}；提交时预扣，完成后按实际用量多退少补）`,
            isFree,
        };
    }

    if (unit === "character") {
        const rate = parseNonNegativeCredit(configuration?.creditsPerTenThousandCharacters) ?? creditAmount(0);
        const rateText = creditText(rate);
        const isFree = rate.eq(0) && !minAmount;
        if (actualCostSettlement) {
            return {
                label: `预扣 ${rateText}/万字`,
                title: `提交时按字符数预扣（${rateText} 积分/1万字符${minSuffix}），完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`,
                isFree: false,
                actualCostSettlement: true,
            };
        }
        return {
            label: isFree ? "免费" : `${rateText}/万字`,
            title: isFree
                ? "免费使用（0 积分）"
                : `按万字符计费（${rateText} 积分/1万字符${minSuffix}；提交时按提示词字符数实时计算扣费）`,
            isFree,
        };
    }

    const base = parseNonNegativeCredit(fallbackCredits);
    if (!base) {
        if (!actualCostSettlement) return null;
        return {
            label: "按实结算",
            title: "任务完成后按实际费用结算",
            isFree: false,
            actualCostSettlement: true,
        };
    }
    const baseText = creditText(base);
    if (actualCostSettlement) {
        return {
            label: `预扣 ${baseText}/次`,
            title: `提交时预扣 ${baseText} 积分/次，任务完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`,
            isFree: false,
            actualCostSettlement: true,
        };
    }
    if (base.eq(0)) {
        return {
            label: "免费",
            title: "免费使用（0 积分）",
            isFree: true,
        };
    }
    return {
        label: `${baseText}/次`,
        title: `消耗 ${baseText} 积分/次`,
        isFree: false,
    };
}

/**
 * 格式化音频模型的预扣 / 后结算 Tooltip 说明文案（用于画布提交按钮等）。
 */
export function formatAudioPreChargeTooltip(
    creditCost: CreditAmount,
    configuration: AudioBillingConfiguration | null | undefined,
    actualCostSettlement = false,
    fallbackUnit?: ModelCreditUnit,
): string {
    const formatted = creditCost.toLocaleString();
    const unit = resolveAudioBillingUnit(configuration, fallbackUnit);
    if (actualCostSettlement) {
        const unitDesc = unit === "second" ? "实际生成秒数" : unit === "token" ? "实际 Token 用量" : "实际费用";
        return `提交时预扣 ${formatted} 积分，任务完成后优先按渠道实扣费用多退少补；若未返回实扣费用则按${unitDesc}结算。`;
    }
    if (unit === "second") {
        return `提交时预扣 ${formatted} 积分，任务完成后按实际生成秒数多退少补。`;
    }
    if (unit === "token") {
        return `提交时预扣 ${formatted} 积分，任务完成后按实际 Token 用量多退少补。`;
    }
    return `消耗 ${formatted} 积分`;
}
