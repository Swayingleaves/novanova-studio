import type Decimal from "decimal.js";

import { IMAGE_RESOLUTIONS } from "@/features/generation/lib/image-size-mappings";
import { VIDEO_RESOLUTION_OPTIONS } from "@/features/generation/lib/video-billing";
import type { AiConfig, VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import { creditAmount, type CreditAmount } from "@/shared/lib/credit-amounts";

type PricingConfig = Pick<AiConfig, "imageModels" | "videoModels" | "modelCosts" | "videoModelBillingConfigurations">;
const generationModes: VideoGenerationMode[] = ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame-to-video"];

/** 免费档位不能用于换算付费积分的购买力。 */
function minimumPrice(prices: (CreditAmount | undefined)[]) {
    let minimum: Decimal | undefined;
    for (const price of prices) {
        if (price == null || !String(price).trim()) continue;
        const amount = creditAmount(String(price).trim());
        if (!amount.isFinite() || amount.lte(0)) continue;
        if (!minimum || amount.lt(minimum)) minimum = amount;
    }
    return minimum;
}

/** 仅比较平台钱包可用的在售模型，排除按用量计费和已有视频处理。 */
export function minimumCreationPrices(config: PricingConfig) {
    const imagePrices: (CreditAmount | undefined)[] = [];
    const videoPrices: (CreditAmount | undefined)[] = [];
    const videoModels = new Set<string>();
    for (const cost of config.modelCosts) {
        if (cost.ownerTeamId !== 0) continue;
        if (cost.taskType === "video" && config.videoModels.includes(cost.model)) videoModels.add(cost.model);
        if (cost.taskType !== "image" || !config.imageModels.includes(cost.model)) continue;
        if (cost.unit !== "generation" || cost.imageBillingConfiguration?.billingUnit === "token") continue;
        // 服务端只要配置了清晰度档位，就不再使用模型基础单价。
        const tiers = cost.imageBillingConfiguration?.resolutionPrices ?? cost.resolutionPrices;
        if (tiers && Object.keys(tiers).length) imagePrices.push(...IMAGE_RESOLUTIONS.map((resolution) => tiers[resolution]));
        else imagePrices.push(cost.credits);
    }
    for (const entry of config.videoModelBillingConfigurations) {
        const billing = entry.videoBillingConfiguration;
        if (!videoModels.has(entry.model) || billing?.billingUnit !== "second") continue;
        for (const mode of generationModes) {
            if (!entry.capabilities.includes(mode)) continue;
            for (const { value } of VIDEO_RESOLUTION_OPTIONS) {
                videoPrices.push(billing.modePrices[mode]?.[value]);
                if (mode === "reference-to-video") videoPrices.push(billing.referenceVideoInputPrices?.[value]);
            }
        }
    }
    return { image: minimumPrice(imagePrices), videoSecond: minimumPrice(videoPrices) };
}

/** 按完整张数或整秒向下取整，避免四舍五入夸大可生成数量。 */
export function estimateCreationQuantity(credits: Decimal, price: Decimal | undefined, locale: string) {
    if (!price) return null;
    return BigInt(credits.dividedToIntegerBy(price).toFixed()).toLocaleString(locale);
}
