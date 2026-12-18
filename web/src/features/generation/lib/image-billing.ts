import type { ModelCreditCost } from "@/features/generation/constants/credit-calculation";
import { IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";
import { creditAmount, type CreditAmount } from "@/shared/lib/credit-amounts";

/** 图片清晰度支持查询所需的最小模型计费信息。 */
export type ImageResolutionLookupModelCost = Pick<
    ModelCreditCost,
    "model" | "taskType" | "unit" | "resolutionPrices" | "imageBillingConfiguration"
>;

/**
 * 判断图片清晰度单价是否为合法配置（非空且不小于 0 的有限数字）。
 *
 * @param value unknown 待校验的积分单价
 * @return boolean 是否为合法的图片清晰度单价
 */
export function isValidImageResolutionPrice(value: unknown): value is CreditAmount {
    if (typeof value !== "number" && typeof value !== "string") return false;
    const text = String(value).trim();
    if (text === "") return false;
    try {
        const amount = creditAmount(text);
        return amount.isFinite() && !amount.isNegative();
    } catch {
        return false;
    }
}

function findImageModelCost(
    modelCosts: ReadonlyArray<ImageResolutionLookupModelCost> | undefined,
    model: string | undefined,
): ImageResolutionLookupModelCost | undefined {
    const trimmedModel = (model || "").trim();
    if (!trimmedModel || !modelCosts?.length) return undefined;
    return modelCosts.find((item) => item.taskType === "image" && item.model === trimmedModel);
}

function isTokenBilledImageModel(cost: ImageResolutionLookupModelCost): boolean {
    return cost.imageBillingConfiguration?.billingUnit === "token"
        || (cost.unit === "token" && Boolean(cost.imageBillingConfiguration));
}

function readConfiguredImageResolutionPrices(
    cost: ImageResolutionLookupModelCost,
): ImageResolution[] {
    const resolutionPrices = cost.imageBillingConfiguration?.resolutionPrices ?? cost.resolutionPrices;
    if (!resolutionPrices) return [];
    return IMAGE_RESOLUTIONS.filter((resolution) => isValidImageResolutionPrice(resolutionPrices[resolution]));
}

/**
 * 判断图片模型是否配置了按清晰度分档的有效价格；按 Token 计费或全部留空时返回 false。
 *
 * @param modelCosts 模型计费配置列表
 * @param model 目标图片模型标识
 * @return boolean 是否存在至少一档有效的清晰度价格
 */
export function hasConfiguredImageResolutionPrices(
    modelCosts: ReadonlyArray<ImageResolutionLookupModelCost> | undefined,
    model: string | undefined,
): boolean {
    const cost = findImageModelCost(modelCosts, model);
    if (!cost || isTokenBilledImageModel(cost)) return false;
    return readConfiguredImageResolutionPrices(cost).length > 0;
}

/**
 * 获取图片模型支持的清晰度列表。
 * <p>
 * 若按次计费且至少配置了一档清晰度价格，则仅返回已配置价格的档位；
 * 若按 Token 计费、未配置任何清晰度价格或未匹配到模型，则返回全部清晰度（1K、2K、4K、8K）。
 *
 * @param modelCosts 模型计费配置列表
 * @param model 目标图片模型标识
 * @return ImageResolution[] 支持的清晰度列表（按 1K/2K/4K/8K 顺序）
 */
export function availableImageResolutions(
    modelCosts: ReadonlyArray<ImageResolutionLookupModelCost> | undefined,
    model: string | undefined,
): ImageResolution[] {
    const cost = findImageModelCost(modelCosts, model);
    if (!cost || isTokenBilledImageModel(cost)) return [...IMAGE_RESOLUTIONS];
    const configured = readConfiguredImageResolutionPrices(cost);
    return configured.length > 0 ? configured : [...IMAGE_RESOLUTIONS];
}

/**
 * 根据当前选择的清晰度与模型支持的清晰度列表，解析实际可用的图片清晰度。
 *
 * @param modelCosts 模型计费配置列表
 * @param model 目标图片模型标识
 * @param currentResolution 当前清晰度取值
 * @return ImageResolution 落在支持范围内的清晰度
 */
export function resolveSupportedImageResolution(
    modelCosts: ReadonlyArray<ImageResolutionLookupModelCost> | undefined,
    model: string | undefined,
    currentResolution?: string,
): ImageResolution {
    const supported = availableImageResolutions(modelCosts, model);
    const normalized = (currentResolution || "").trim().toUpperCase();
    if (supported.includes(normalized as ImageResolution)) {
        return normalized as ImageResolution;
    }
    if (!normalized && supported.includes("2K")) {
        return "2K";
    }
    return supported[0] ?? "2K";
}

/**
 * 切换图片模型或加载历史配置后，校准当前清晰度。
 * <p>
 * 仅当当前清晰度与校准结果不一致时返回新的清晰度；无需调整或模型为空时返回 undefined。
 *
 * @param config 包含模型计费列表与当前清晰度的配置对象
 * @param nextModel 目标图片模型标识
 * @param currentResolution 可选显式传入的当前清晰度
 * @return ImageResolution | undefined 需要更新的目标清晰度
 */
export function reconcileImageResolutionForModel(
    config: { modelCosts?: ReadonlyArray<ImageResolutionLookupModelCost>; imageResolution?: string },
    nextModel: string | undefined,
    currentResolution?: string,
): ImageResolution | undefined {
    if (!(nextModel || "").trim()) return undefined;
    const current = (currentResolution ?? config.imageResolution ?? "").trim().toUpperCase();
    const resolved = resolveSupportedImageResolution(config.modelCosts, nextModel, current);
    return resolved !== current ? resolved : undefined;
}
