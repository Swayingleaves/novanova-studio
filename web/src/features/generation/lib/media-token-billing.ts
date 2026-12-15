import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { ImageBillingConfiguration, VideoBillingConfiguration } from "@/features/settings/stores/use-config-store";

const ONE_MILLION = 1_000_000;

function estimateImageOutputTokens(resolution?: string): number {
    switch ((resolution || "").trim().toUpperCase()) {
        case "2K":
            return 4000;
        case "4K":
            return 8000;
        case "8K":
            return 16000;
        default:
            return 2000;
    }
}

function estimateVideoTokensPerSecond(resolution?: string): number {
    switch ((resolution || "").trim().toLowerCase()) {
        case "480p":
            return 10_000;
        case "1080p":
        case "1088p":
            return 45_000;
        case "1440p":
        case "2k":
            return 80_000;
        case "4k":
            return 180_000;
        default:
            return 20_000;
    }
}

function applyMinimumPreCharge(estimated: ReturnType<typeof creditAmount>, minimum?: CreditAmount | null): CreditAmount {
    if (minimum === null || minimum === undefined || String(minimum).trim() === "") {
        return creditText(estimated);
    }
    const minimumAmount = creditAmount(minimum);
    return creditText(minimumAmount.gt(estimated) ? minimumAmount : estimated);
}

/**
 * 与后端 MediaTokenBillingSupport 保持一致的图片按 Token 计费预扣估算。
 */
export function estimateImageTokenPreCharge(
    configuration: ImageBillingConfiguration,
    options: { resolution?: string; count?: number; referenceImageCount?: number; promptLength?: number },
): CreditAmount {
    const count = Math.max(1, Math.floor(Math.abs(options.count ?? 1) || 1));
    const refCount = Math.max(0, Math.floor(options.referenceImageCount ?? 0));
    const promptLength = Math.max(0, Math.floor(options.promptLength ?? 0));
    const textInputTokens = Math.max(200, promptLength);
    const imageInputTokens = refCount * 1000;
    const outputTokens = estimateImageOutputTokens(options.resolution) * count;

    const textRate = creditAmount(configuration.inputCreditsPerMillion ?? 0);
    const imageRate =
        configuration.imageInputCreditsPerMillion !== null &&
        configuration.imageInputCreditsPerMillion !== undefined &&
        String(configuration.imageInputCreditsPerMillion).trim() !== ""
            ? creditAmount(configuration.imageInputCreditsPerMillion)
            : textRate;
    const outputRate = creditAmount(configuration.outputCreditsPerMillion ?? 0);

    const estimated = textRate
        .times(textInputTokens)
        .div(ONE_MILLION)
        .plus(imageRate.times(imageInputTokens).div(ONE_MILLION))
        .plus(outputRate.times(outputTokens).div(ONE_MILLION));

    return applyMinimumPreCharge(estimated, configuration.minimumPreChargeCredits);
}

/**
 * 与后端 MediaTokenBillingSupport 保持一致的视频按 Token 计费预扣估算。
 */
export function estimateVideoTokenPreCharge(
    configuration: VideoBillingConfiguration,
    ratePerMillion: CreditAmount,
    resolution: string,
    seconds: number,
): CreditAmount {
    const tokens = estimateVideoTokensPerSecond(resolution) * Math.max(1, Math.floor(seconds || 1));
    const estimated = creditAmount(ratePerMillion).times(tokens).div(ONE_MILLION);
    return applyMinimumPreCharge(estimated, configuration.minimumPreChargeCredits);
}
