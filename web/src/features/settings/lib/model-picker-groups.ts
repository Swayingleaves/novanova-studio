import {
    modelOptionChannel,
    modelOptionName,
    resolveModelRequestConfig,
    type AiConfig,
    type ModelCapability,
    type VideoGenerationMode,
} from "@/features/settings/stores/use-config-store";
import {
    MODEL_ICON_MONOCHROME_KEYS,
    MODEL_ICON_OPTIONS,
    resolveModelIconByKey,
} from "@/features/settings/components/model-icon";
import { formatAudioBillingPriceBadge, resolveAudioBillingUnit } from "@/features/generation/lib/audio-billing";
import { SEEDANCE_REFERENCE_LIMITS } from "@/features/generation/lib/seedance-video";
import { resolveBillingMaximumDurationSeconds } from "@/features/generation/lib/video-billing";
import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import { formatContextWindowTokens, formatOffPeakScheduleSummary, formatTextBillingRate, hasPositiveTextBillingRate, resolveActiveTextBillingRate } from "@/shared/lib/token-billing";

export type ModelChannelGroup = {
    channelId: string;
    channelName: string;
    models: string[];
};

const DEFAULT_CHANNEL_GROUP_ID = "__default__";

/**
 * 将已排序的模型选项按所属渠道聚合为两层菜单分组，保留渠道和模型原有顺序。
 */
export function groupModelOptionsByChannel(
    options: string[],
    config: Pick<AiConfig, "channels">,
    fallbackChannelName: string,
): ModelChannelGroup[] {
    const groups = new Map<string, ModelChannelGroup>();
    for (const model of options) {
        const channel = modelOptionChannel(config as AiConfig, model);
        const channelId = channel?.id || DEFAULT_CHANNEL_GROUP_ID;
        const channelName = channel?.name?.trim() || fallbackChannelName;
        const existing = groups.get(channelId);
        if (existing) {
            existing.models.push(model);
        } else {
            groups.set(channelId, { channelId, channelName, models: [model] });
        }
    }
    return [...groups.values()];
}

/**
 * 计算当前激活的渠道 ID：优先保持用户悬停/点击的渠道，其次定位当前已选模型所属渠道，最后回退首个渠道。
 */
export function resolveActiveChannelId(
    groups: ModelChannelGroup[],
    currentModel: string,
    preferredChannelId?: string | null,
): string {
    if (!groups.length) return "";
    if (preferredChannelId && groups.some((group) => group.channelId === preferredChannelId)) {
        return preferredChannelId;
    }
    const matched = currentModel ? groups.find((group) => group.models.includes(currentModel)) : undefined;
    return matched?.channelId || groups[0].channelId;
}

export type ModelPickerGroupMode = "favorites" | "channel" | "model" | "billing";

export type ModelBillingGroupId = "second" | "generation" | "token" | "character" | "other";

export type ModelBillingGroup = {
    billingId: ModelBillingGroupId;
    billingName: string;
    models: string[];
};

const MODEL_BILLING_GROUP_ORDER: readonly ModelBillingGroupId[] = ["second", "generation", "token", "character", "other"];

const MODEL_BILLING_GROUP_LABELS: Record<ModelBillingGroupId, string> = {
    second: "按秒",
    generation: "按条",
    token: "按 Token",
    character: "按万字",
    other: "其他",
};

export type ModelFamilyGroup = {
    familyId: string;
    familyName: string;
    iconPath: string;
    monochrome: boolean;
    models: string[];
};

type ModelFamilyRule = {
    familyId: string;
    familyName: string;
    iconKey?: string;
    iconPath?: string;
    monochrome?: boolean;
    matches: (name: string, apiFormat?: string) => boolean;
};

const MODEL_FAMILY_RULES: readonly ModelFamilyRule[] = [
    {
        familyId: "seedance",
        familyName: "Seedance",
        iconPath: "/icons/bytedance.svg",
        matches: (name, apiFormat) => apiFormat === "seedance" || name.includes("seedance"),
    },
    {
        familyId: "seed-audio",
        familyName: "Seed Audio",
        iconPath: "/icons/bytedance.svg",
        monochrome: false,
        matches: (name) => name.includes("seed-audio"),
    },
    {
        familyId: "minimax",
        familyName: "MiniMax",
        iconPath: "/icons/minimax.svg",
        matches: (name, apiFormat) => apiFormat === "minimax" || name.includes("minimax") || name.includes("hailuo"),
    },
    {
        familyId: "kling",
        familyName: "Kling",
        iconPath: "/icons/kling.svg",
        matches: (name) => name.includes("kling"),
    },
    {
        familyId: "vidu",
        familyName: "Vidu",
        iconPath: "/icons/vidu.svg",
        matches: (name) => name.includes("vidu"),
    },
    {
        familyId: "wan",
        familyName: "Wan",
        iconPath: "/icons/qwen.svg",
        matches: (name) =>
            name.includes("happywan") || /(?:^|[^a-z0-9])wan(?:x)?(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "magi",
        familyName: "MAGI",
        iconPath: "/icons/sandai-color.svg",
        monochrome: true,
        matches: (name) =>
            name.includes("sandai")
            || /(?:^|[^a-z0-9])sand[-.]ai(?=$|[^a-z0-9])/.test(name)
            || /(?:^|[^a-z0-9])magi(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "muse",
        familyName: "Muse",
        iconPath: "/icons/meta-color.svg",
        matches: (name) => /(?:^|[^a-z0-9])muse(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "sora",
        familyName: "Sora",
        iconKey: "sora",
        matches: (name) => /(?:^|[^a-z0-9])sora(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "veo",
        familyName: "Veo",
        iconPath: "/icons/gemini.svg",
        matches: (name) => /(?:^|[^a-z0-9])veo(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "flux",
        familyName: "Flux",
        iconKey: "flux",
        matches: (name) => /(?:^|[^a-z0-9])flux(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "gpt",
        familyName: "GPT",
        iconPath: "/icons/openai.svg",
        monochrome: true,
        matches: (name) => name.includes("gpt") || name.includes("openai") || name.includes("dall-e") || name.includes("dalle"),
    },
    {
        familyId: "claude",
        familyName: "Claude",
        iconPath: "/icons/claude.svg",
        matches: (name) => name.includes("claude") || name.includes("anthropic"),
    },
    {
        familyId: "gemini",
        familyName: "Gemini",
        iconPath: "/icons/gemini.svg",
        matches: (name) => name.includes("gemini") || name.includes("imagen") || name.includes("banana"),
    },
    {
        familyId: "deepseek",
        familyName: "DeepSeek",
        iconPath: "/icons/deepseek.svg",
        matches: (name) => name.includes("deepseek"),
    },
    {
        familyId: "qwen",
        familyName: "Qwen",
        iconPath: "/icons/qwen.svg",
        matches: (name, apiFormat) => apiFormat === "dashscope" || name.includes("qwen"),
    },
    {
        familyId: "glm",
        familyName: "GLM",
        iconPath: "/icons/glm.svg",
        matches: (name) => name.includes("glm"),
    },
    {
        familyId: "grok",
        familyName: "Grok",
        iconPath: "/icons/grok.svg",
        monochrome: true,
        matches: (name) => name.includes("grok"),
    },
    {
        familyId: "runway",
        familyName: "Runway",
        iconKey: "runway",
        matches: (name) => name.includes("runway") || /(?:^|[^a-z0-9])gen[-_]?[34](?=$|[^a-z0-9])/.test(name),
    },
    {
        familyId: "luma",
        familyName: "Luma",
        iconKey: "luma",
        matches: (name) => name.includes("luma") || /(?:^|[^a-z0-9])ray[-_]?\d+(?=$|[^a-z0-9])/.test(name),
    },
    {
        familyId: "pika",
        familyName: "Pika",
        iconKey: "pika",
        matches: (name) => /(?:^|[^a-z0-9])pika(?=$|[^a-z0-9]|\d)/.test(name),
    },
    {
        familyId: "agnes",
        familyName: "Agnes",
        iconPath: "/icons/agnes.svg",
        matches: (name, apiFormat) => apiFormat === "agnes" || name.includes("agnes"),
    },
    {
        familyId: "midjourney",
        familyName: "Midjourney",
        iconKey: "midjourney",
        monochrome: true,
        matches: (name) => name.includes("midjourney") || /(?:^|[^a-z0-9])mj[-_]?v\d/.test(name),
    },
];

const OTHER_MODEL_FAMILY_ID = "__other__";

/**
 * 解析单个模型所属的聚合系列（结合模型真实名、展示名、渠道协议与自定义品牌图标）。
 */
export function resolveModelFamily(
    model: string,
    config: Partial<Pick<AiConfig, "channels" | "modelDisplayNames" | "modelIcons">>,
    fallbackName = "其他",
): Omit<ModelFamilyGroup, "models"> {
    const trimmed = model.trim();
    const rawName = modelOptionName(trimmed).toLowerCase();
    const displayName = (config.modelDisplayNames?.[trimmed] || "").toLowerCase();
    const combinedName = displayName && displayName !== rawName ? `${rawName} ${displayName}` : rawName;
    const apiFormat = trimmed ? resolveModelRequestConfig(config as AiConfig, trimmed).apiFormat : undefined;

    for (const rule of MODEL_FAMILY_RULES) {
        if (rule.matches(combinedName, apiFormat)) {
            const iconPath = rule.iconPath || (rule.iconKey ? resolveModelIconByKey(rule.iconKey) : "");
            const monochrome = Boolean(rule.monochrome || (rule.iconKey && MODEL_ICON_MONOCHROME_KEYS.has(rule.iconKey)));
            return {
                familyId: rule.familyId,
                familyName: rule.familyName,
                iconPath,
                monochrome,
            };
        }
    }

    const configuredIconKey = config.modelIcons?.[trimmed];
    if (configuredIconKey && configuredIconKey !== "clapperboard") {
        const option = MODEL_ICON_OPTIONS.find((item) => item.value === configuredIconKey);
        if (option && option.path) {
            return {
                familyId: `icon:${option.value}`,
                familyName: option.label,
                iconPath: option.path,
                monochrome: MODEL_ICON_MONOCHROME_KEYS.has(option.value),
            };
        }
    }

    return {
        familyId: OTHER_MODEL_FAMILY_ID,
        familyName: fallbackName,
        iconPath: "",
        monochrome: false,
    };
}

/**
 * 将模型选项按模型系列/品牌聚合，保留首次出现顺序，并将未归类的「其他」置底。
 */
export function groupModelOptionsByModelFamily(
    options: string[],
    config: Partial<Pick<AiConfig, "channels" | "modelDisplayNames" | "modelIcons">>,
    fallbackName = "其他",
): ModelFamilyGroup[] {
    const groups = new Map<string, ModelFamilyGroup>();
    for (const model of options) {
        const family = resolveModelFamily(model, config, fallbackName);
        const existing = groups.get(family.familyId);
        if (existing) {
            existing.models.push(model);
        } else {
            groups.set(family.familyId, { ...family, models: [model] });
        }
    }
    const list = [...groups.values()];
    const otherIndex = list.findIndex((item) => item.familyId === OTHER_MODEL_FAMILY_ID);
    if (otherIndex >= 0 && otherIndex < list.length - 1) {
        const [otherGroup] = list.splice(otherIndex, 1);
        list.push(otherGroup);
    }
    return list;
}

/**
 * 计算按模型聚合视图下的当前激活系列：优先悬停/点击，其次当前选中模型所属系列，最后回退首个系列。
 */
export function resolveActiveModelFamilyId(
    groups: ModelFamilyGroup[],
    currentModel: string,
    preferredFamilyId?: string | null,
): string {
    if (!groups.length) return "";
    if (preferredFamilyId && groups.some((group) => group.familyId === preferredFamilyId)) {
        return preferredFamilyId;
    }
    const matched = currentModel ? groups.find((group) => group.models.includes(currentModel)) : undefined;
    return matched?.familyId || groups[0].familyId;
}

/**
 * 解析单个模型在选择器中的计费方式分组（与价格标签推导口径保持一致）。
 */
export function resolveModelBillingGroupId(
    config: Partial<Pick<AiConfig, "modelCosts" | "videoModelBillingConfigurations">>,
    model: string,
    capability?: ModelCapability,
): ModelBillingGroupId {
    const trimmed = model.trim();
    if (!trimmed) return "other";

    const costEntry = findModelCostEntry(config, trimmed, capability);
    const effectiveType = capability || costEntry?.taskType;

    if (effectiveType === "video") {
        const videoConfig = config.videoModelBillingConfigurations?.find((item) => item.model === trimmed)?.videoBillingConfiguration;
        const unitKey = videoConfig?.billingUnit || costEntry?.unit;
        if (unitKey === "second") return "second";
        if (unitKey === "token") return "token";
        if (unitKey === "generation") return "generation";
        return "other";
    }

    if (effectiveType === "image") {
        const imageBilling = costEntry?.imageBillingConfiguration;
        if (imageBilling?.billingUnit === "token" || (costEntry?.unit === "token" && imageBilling)) {
            return "token";
        }
        if (costEntry?.unit === "second") return "second";
        if (costEntry?.unit === "token") return "token";
        if (costEntry?.unit === "generation" || costEntry?.resolutionPrices || costEntry?.credits !== undefined) {
            return "generation";
        }
        return "other";
    }

    if (effectiveType === "text") {
        if (costEntry?.unit === "token" || costEntry?.textBillingConfiguration) return "token";
        if (costEntry?.unit === "second") return "second";
        if (costEntry?.unit === "generation") return "generation";
        return "other";
    }

    if (effectiveType === "audio") {
        if (!costEntry) return "other";
        const unitKey = resolveAudioBillingUnit(costEntry.audioBillingConfiguration, costEntry.unit);
        if (unitKey === "second") return "second";
        if (unitKey === "token") return "token";
        if (unitKey === "character") return "character";
        return "generation";
    }

    if (costEntry?.unit === "second") return "second";
    if (costEntry?.unit === "token") return "token";
    if (costEntry?.unit === "generation") return "generation";
    return "other";
}

/**
 * 将模型选项按计费方式聚合，固定按「按秒 / 按条 / 按 Token / 其他」顺序输出非空分组。
 */
export function groupModelOptionsByBillingUnit(
    options: string[],
    config: Partial<Pick<AiConfig, "modelCosts" | "videoModelBillingConfigurations">>,
    capability?: ModelCapability,
    otherLabel = MODEL_BILLING_GROUP_LABELS.other,
): ModelBillingGroup[] {
    const buckets = new Map<ModelBillingGroupId, string[]>();
    for (const model of options) {
        const billingId = resolveModelBillingGroupId(config, model, capability);
        const list = buckets.get(billingId);
        if (list) list.push(model);
        else buckets.set(billingId, [model]);
    }
    const groups: ModelBillingGroup[] = [];
    for (const billingId of MODEL_BILLING_GROUP_ORDER) {
        const models = buckets.get(billingId);
        if (!models?.length) continue;
        groups.push({
            billingId,
            billingName: billingId === "other" ? otherLabel : MODEL_BILLING_GROUP_LABELS[billingId],
            models,
        });
    }
    return groups;
}

/**
 * 仅当列表中存在至少两种已知计费方式（不含「其他」）时，才需要展示「按计费」聚合切换。
 */
export function hasMultipleBillingUnits(groups: ModelBillingGroup[]): boolean {
    return groups.filter((group) => group.billingId !== "other").length > 1;
}

/**
 * 计算按计费聚合视图下的当前激活分组：优先悬停/点击，其次当前选中模型所属分组，最后回退首个分组。
 */
export function resolveActiveBillingGroupId(
    groups: ModelBillingGroup[],
    currentModel: string,
    preferredBillingId?: string | null,
): string {
    if (!groups.length) return "";
    if (preferredBillingId && groups.some((group) => group.billingId === preferredBillingId)) {
        return preferredBillingId;
    }
    const matched = currentModel ? groups.find((group) => group.models.includes(currentModel)) : undefined;
    return matched?.billingId || groups[0].billingId;
}

function findModelCostEntry(
    config: Partial<Pick<AiConfig, "modelCosts">>,
    trimmedModel: string,
    capability?: ModelCapability,
) {
    return (
        (capability
            ? config.modelCosts?.find((item) => item.model === trimmedModel && item.taskType === capability)
            : undefined)
        || config.modelCosts?.find((item) => item.model === trimmedModel)
    );
}

export type ModelSuccessRateTone = "green" | "yellow" | "red";

/** 根据 0-100 成功率区间映射绿/黄/红三色指示灯（>=80 绿，50-79 黄，<50 红）。 */
export function resolveModelSuccessRateTone(successRate: number): ModelSuccessRateTone {
    if (successRate >= 80) return "green";
    if (successRate >= 50) return "yellow";
    return "red";
}

export type ModelOptionPriceBadge = {
    /** 紧凑展示文案，如 "5/次"、"2~10/次"、"10/秒"、"免费"、"预扣 2/次"。 */
    label: string;
    /** 悬停详细说明，如各分辨率/分档价目明细或实扣结算说明。 */
    title: string;
    /** 是否为 0 积分免费模型。 */
    isFree: boolean;
    /** 是否开启按实际费用结算（提交预扣，完成后多退少补）。 */
    actualCostSettlement?: boolean;
};

/**
 * 判断模型是否处于按实际费用结算（提交预扣，完成后多退少补）模式。
 * 仅对图片和视频模型生效；兼容模型级 actualCostSettlement 标记与渠道级 evolinkCostSettlementEnabled 开关。
 */
function isChannelSettlementPricingPositive(channel: { creditsPerYuan?: number | string | null; priceMultiplier?: number | string | null }): boolean {
    const creditsPerYuan = channel.creditsPerYuan === null || channel.creditsPerYuan === undefined || channel.creditsPerYuan === ""
        ? 10
        : Number(channel.creditsPerYuan);
    const multiplier = channel.priceMultiplier === null || channel.priceMultiplier === undefined || channel.priceMultiplier === ""
        ? 1
        : Number(channel.priceMultiplier);
    return Number.isFinite(creditsPerYuan) && creditsPerYuan > 0 && Number.isFinite(multiplier) && multiplier > 0;
}

export function isModelActualCostSettlement(
    config: Partial<Pick<AiConfig, "channels" | "modelCosts">>,
    model: string,
    capability?: ModelCapability,
): boolean {
    const trimmed = model.trim();
    if (!trimmed) return false;
    const costEntry = findModelCostEntry(config, trimmed, capability);
    const effectiveType = capability || costEntry?.taskType;
    if (effectiveType !== "image" && effectiveType !== "video" && effectiveType !== "audio") {
        return false;
    }
    if (typeof costEntry?.actualCostSettlement === "boolean") {
        return costEntry.actualCostSettlement;
    }
    if (costEntry?.isCustomModel) {
        return false;
    }
    const channel = config.channels ? modelOptionChannel(config as AiConfig, trimmed) : undefined;
    return Boolean(
        channel &&
        channel.apiFormat === "evolink" &&
        channel.evolinkCostSettlementEnabled &&
        isChannelSettlementPricingPositive(channel),
    );
}

function applyActualCostSettlementBadge(
    badge: ModelOptionPriceBadge | null,
    actualCost: boolean,
    unit: "次" | "秒" | "1M Token" | "万字",
    isTokenPriced = false,
): ModelOptionPriceBadge | null {
    if (!actualCost) return badge;
    if (!badge) {
        return {
            label: "按实结算",
            title: "任务完成后按实际费用结算",
            isFree: false,
            actualCostSettlement: true,
        };
    }
    if (isTokenPriced) {
        return {
            label: badge.label === "免费" ? "按实结算" : badge.label,
            isFree: false,
            actualCostSettlement: true,
            title: `按实际费用多退少补（${badge.title}；若未返回实扣费用则按 Token 结算）`,
        };
    }
    if (badge.isFree) {
        return {
            label: `预扣 0/${unit}`,
            title: `提交时预扣 0 积分/${unit}，任务完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`,
            isFree: false,
            actualCostSettlement: true,
        };
    }
    const title = badge.title.startsWith("消耗 ")
        ? `提交时预扣 ${badge.title.slice(3)}，任务完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`
        : `提交时预扣（${badge.title}），任务完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`;
    return {
        label: `预扣 ${badge.label}`,
        title,
        isFree: false,
        actualCostSettlement: true,
    };
}

function parseValidCreditAmount(value: CreditAmount | null | undefined) {
    if (value === null || value === undefined || value === "") return null;
    try {
        const amount = creditAmount(value);
        return amount.isFinite() && amount.gte(0) ? amount : null;
    } catch {
        return null;
    }
}

/**
 * 解析模型在选择器中的价格展示文案，支持图片分辨率分档、视频模式/分辨率分档以及按次/按秒计费。
 */
export function resolveModelOptionPrice(
    config: Partial<Pick<AiConfig, "channels" | "modelCosts" | "videoModelBillingConfigurations">>,
    model: string,
    capability?: ModelCapability,
): ModelOptionPriceBadge | null {
    const trimmed = model.trim();
    if (!trimmed) return null;

    const costEntry = findModelCostEntry(config, trimmed, capability);

    const effectiveType = capability || costEntry?.taskType;
    const actualCost = isModelActualCostSettlement(config, trimmed, capability);

    // 1. 视频模型：优先读取分档计费表，汇总区间价格；无分档时回退基础单价。
    if (effectiveType === "video") {
        const videoConfig = config.videoModelBillingConfigurations?.find((item) => item.model === trimmed)?.videoBillingConfiguration;
        const unitKey = videoConfig?.billingUnit || costEntry?.unit;
        const unit = unitKey === "token" ? "1M Token" : unitKey === "second" ? "秒" : "次";
        const isTokenPriced = unitKey === "token";
        const tieredAmounts: ReturnType<typeof creditAmount>[] = [];
        if (videoConfig?.modePrices) {
            for (const resolutionMap of Object.values(videoConfig.modePrices)) {
                if (!resolutionMap) continue;
                for (const price of Object.values(resolutionMap)) {
                    const parsed = parseValidCreditAmount(price);
                    if (parsed) tieredAmounts.push(parsed);
                }
            }
        }
        if (videoConfig?.referenceVideoInputPrices) {
            for (const price of Object.values(videoConfig.referenceVideoInputPrices)) {
                const parsed = parseValidCreditAmount(price);
                if (parsed) tieredAmounts.push(parsed);
            }
        }
        if (tieredAmounts.length) {
            return applyActualCostSettlementBadge(buildPriceRangeBadge(tieredAmounts, unit), actualCost, unit, isTokenPriced);
        }
        const fallback = parseValidCreditAmount(costEntry?.credits);
        return applyActualCostSettlementBadge(fallback ? buildPriceRangeBadge([fallback], unit) : null, actualCost, unit, isTokenPriced);
    }

    // 2. 图片模型：若按 Token 计费则展示输入/输出费率；否则若配置了 1K/2K/4K/8K 分辨率价目表，展示价格区间并在悬停提示各档明细。
    if (effectiveType === "image") {
        const imageBilling = costEntry?.imageBillingConfiguration;
        if (imageBilling?.billingUnit === "token" || (costEntry?.unit === "token" && imageBilling)) {
            const inText = creditText(imageBilling.inputCreditsPerMillion ?? 0);
            const outText = creditText(imageBilling.outputCreditsPerMillion ?? 0);
            const imgText =
                imageBilling.imageInputCreditsPerMillion !== null &&
                imageBilling.imageInputCreditsPerMillion !== undefined &&
                String(imageBilling.imageInputCreditsPerMillion).trim() !== ""
                    ? creditText(imageBilling.imageInputCreditsPerMillion)
                    : inText;
            return applyActualCostSettlementBadge(
                {
                    label: `入${inText}/出${outText} · 1M`,
                    title: `按 Token 结算（文本输入 ${inText}、图片输入 ${imgText}、输出 ${outText} 积分/100万 Token）`,
                    isFree: Number(inText) === 0 && Number(imgText) === 0 && Number(outText) === 0,
                },
                actualCost,
                "1M Token",
                true,
            );
        }
        const resolutionEntries: Array<[string, ReturnType<typeof creditAmount>]> = [];
        if (costEntry?.resolutionPrices) {
            for (const [resolution, price] of Object.entries(costEntry.resolutionPrices)) {
                const parsed = parseValidCreditAmount(price);
                if (parsed) resolutionEntries.push([resolution, parsed]);
            }
        }
        if (resolutionEntries.length) {
            const amounts = resolutionEntries.map(([, amount]) => amount);
            const detail = resolutionEntries.map(([res, amount]) => `${res}: ${creditText(amount)}`).join(" · ");
            return applyActualCostSettlementBadge(buildPriceRangeBadge(amounts, "次", `${detail} 积分/次`), actualCost, "次");
        }
    }

    // 3. 文本模型：按每百万 Token 费率展示，未配置或单价全为 0 时显示免费；开启分时段计费时展示当前时段单价。
    if (effectiveType === "text") {
        const textBilling = costEntry?.textBillingConfiguration;
        const contextLabel = textBilling?.maxContextWindowTokens
            ? formatContextWindowTokens(textBilling.maxContextWindowTokens)
            : "";
        const contextSummary = contextLabel ? `最大上下文 ${contextLabel} · ` : "";
        if (!hasPositiveTextBillingRate(textBilling) || !textBilling) {
            return {
                label: "免费",
                title: contextSummary ? `${contextSummary}免费使用（0 积分）` : "免费使用（0 积分）",
                isFree: true,
            };
        }
        const activeRate = resolveActiveTextBillingRate(textBilling, new Date(), 0);
        const inText = creditText(activeRate.inputCreditsPerMillion || 0);
        const outText = creditText(activeRate.outputCreditsPerMillion || 0);
        const periodLabel = activeRate.period === "peak" ? "高峰 " : activeRate.period === "off_peak" ? "空闲 " : "";
        const hasTiers = Boolean(textBilling.inputLengthTiers?.some((tier) => tier && tier.minInputTokens > 0));
        const scheduleSummary = textBilling.offPeakPricing?.enabled
            ? ` · ${formatOffPeakScheduleSummary(textBilling.offPeakPricing)}`
            : "";
        return {
            label: `${periodLabel}${inText}/${outText} · 1M${hasTiers ? " 起" : periodLabel ? "" : " Token"}`,
            title: `${contextSummary}${formatTextBillingRate(textBilling)}（按实际消耗实时结算${scheduleSummary}）`,
            isFree: false,
        };
    }

    // 4. 音频模型：支持按次、按秒、按 Token、按万字符四维计费徽章。
    if (effectiveType === "audio") {
        return formatAudioBillingPriceBadge(
            costEntry?.audioBillingConfiguration,
            costEntry?.credits,
            actualCost,
            costEntry?.unit,
        );
    }

    // 5. 普通按次模型
    const unit = costEntry?.unit === "second" ? "秒" : "次";
    const baseAmount = parseValidCreditAmount(costEntry?.credits);
    if (!baseAmount) return applyActualCostSettlementBadge(null, actualCost, unit);
    return applyActualCostSettlementBadge(buildPriceRangeBadge([baseAmount], unit), actualCost, unit);
}

function buildPriceRangeBadge(
    amounts: Array<ReturnType<typeof creditAmount>>,
    unit: "次" | "秒" | "1M Token" | "万字",
    customTitle?: string,
): ModelOptionPriceBadge {
    let min = amounts[0];
    let max = amounts[0];
    for (const amount of amounts) {
        if (amount.lt(min)) min = amount;
        if (amount.gt(max)) max = amount;
    }
    if (max.eq(0)) {
        return { label: "免费", title: customTitle || "免费使用（0 积分）", isFree: true };
    }
    if (min.eq(max)) {
        const text = creditText(min);
        return {
            label: `${text}/${unit}`,
            title: customTitle || `消耗 ${text} 积分/${unit}`,
            isFree: false,
        };
    }
    const minText = creditText(min);
    const maxText = creditText(max);
    return {
        label: `${minText}~${maxText}/${unit}`,
        title: customTitle || `消耗 ${minText}~${maxText} 积分/${unit}`,
        isFree: false,
    };
}

export type ModelOptionSpecs = {
    /** 支持的最大时长文案，如 "最长 30s"、"时长不限" */
    maxDurationLabel: string | null;
    /** 支持输入的最大图片数量 */
    maxImageCount: number;
    /** 支持输入的最大视频数量 */
    maxVideoCount: number;
    /** 支持输入的最大音频数量 */
    maxAudioCount: number;
    /** 文本模型最大上下文窗口标签，如 "上下文 1M" */
    contextWindowLabel?: string | null;
    /** 文本模型输入长度阶梯定价提示，如 ">272K 阶梯价" */
    inputTierHint?: string | null;
};

const BUILTIN_VIDEO_MAX_AUDIO_COUNT = 3;

/**
 * 解析模型在选择器中的规格能力摘要：视频模型展示时长与媒体输入上限；文本模型展示上下文窗口与阶梯价提示。
 */
export function resolveModelOptionSpecs(
    config: Partial<Pick<AiConfig, "videoModelBillingConfigurations" | "modelCosts">>,
    model: string,
    capability?: ModelCapability,
): ModelOptionSpecs | null {
    const trimmed = model.trim();
    if (!trimmed) return null;

    if (capability === "text") {
        const costEntry =
            config.modelCosts?.find((item) => item.model === trimmed && item.taskType === "text")
            || config.modelCosts?.find((item) => item.model === trimmed);
        const textBilling = costEntry?.textBillingConfiguration;
        const contextLabel = textBilling?.maxContextWindowTokens
            ? formatContextWindowTokens(textBilling.maxContextWindowTokens)
            : "";
        const tiers = (textBilling?.inputLengthTiers || [])
            .filter((tier) => tier && Number(tier.minInputTokens) > 0)
            .sort((a, b) => a.minInputTokens - b.minInputTokens);
        const firstTierLabel = tiers.length ? formatContextWindowTokens(tiers[0].minInputTokens) : "";
        if (!contextLabel && !firstTierLabel) {
            return null;
        }
        return {
            maxDurationLabel: null,
            maxImageCount: 0,
            maxVideoCount: 0,
            maxAudioCount: 0,
            contextWindowLabel: contextLabel ? `上下文 ${contextLabel}` : null,
            inputTierHint: firstTierLabel
                ? (tiers.length > 1 ? `>${firstTierLabel} 等${tiers.length}档阶梯` : `>${firstTierLabel} 阶梯价`)
                : null,
        };
    }

    if (capability && capability !== "video") return null;

    const entry = config.videoModelBillingConfigurations?.find((item) => item.model === trimmed);
    if (!entry) return null;

    const capabilities = entry.capabilities || [];
    const constraintsMap = entry.videoGenerationConstraints || {};
    const constraintEntries = (Object.entries(constraintsMap) as Array<[VideoGenerationMode, NonNullable<typeof constraintsMap[VideoGenerationMode]>]>)
        .filter(([mode, value]) => Boolean(value) && (!capabilities.length || capabilities.includes(mode)));

    // 1. 自定义模型展示已启用模式的最高上限，普通模型展示基础配置的上限。
    let maxDurationLabel: string | null = null;
    if (entry.isCustomModel && constraintEntries.length) {
        const constraintMaxValues = constraintEntries
            .map(([, item]) => item.maximumDurationSeconds)
            .filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0);
        if (constraintMaxValues.length) {
            maxDurationLabel = `最长 ${Math.max(...constraintMaxValues)}s`;
        }
    }
    if (!entry.isCustomModel && entry.videoBillingConfiguration) {
        const billingMax = resolveBillingMaximumDurationSeconds(entry.videoBillingConfiguration);
        maxDurationLabel = billingMax === null ? "时长不限" : `最长 ${billingMax}s`;
    }

    // 2. 支持输入的图片、视频、音频数量上限
    let maxImageCount = 0;
    let maxVideoCount = 0;
    let maxAudioCount = 0;
    if (entry.isCustomModel && constraintEntries.length) {
        const audioAllowed = capabilities.includes("audio-input");
        for (const [mode, item] of constraintEntries) {
            if (typeof item.maximumImageCount === "number" && Number.isSafeInteger(item.maximumImageCount) && item.maximumImageCount > maxImageCount) {
                maxImageCount = item.maximumImageCount;
            }
            if (mode === "reference-to-video" && typeof item.maximumVideoCount === "number" && Number.isSafeInteger(item.maximumVideoCount) && item.maximumVideoCount > maxVideoCount) {
                maxVideoCount = item.maximumVideoCount;
            }
            if (audioAllowed && mode !== "video-upscale" && mode !== "deep-motion-capture"
                && typeof item.maximumAudioCount === "number" && Number.isSafeInteger(item.maximumAudioCount) && item.maximumAudioCount > maxAudioCount) {
                maxAudioCount = item.maximumAudioCount;
            }
        }
    } else {
        // 非自定义模型：后台基础与计费配置了数量上限时直接使用，未配置时按能力推断默认值
        const billing = entry.videoBillingConfiguration;
        const supportsReference = capabilities.includes("reference-to-video");
        const supportsAudio = capabilities.includes("audio-input");
        maxImageCount = billing?.maximumReferenceImageCount ?? (supportsReference
            ? SEEDANCE_REFERENCE_LIMITS.images
            : capabilities.includes("first-last-frame-to-video")
                ? 2
                : capabilities.includes("image-to-video")
                    ? 1
                    : 0);
        maxVideoCount = billing?.maximumReferenceVideoCount ?? (supportsReference ? SEEDANCE_REFERENCE_LIMITS.videos : 0);
        maxAudioCount = supportsAudio ? (billing?.maximumReferenceAudioCount ?? BUILTIN_VIDEO_MAX_AUDIO_COUNT) : 0;
    }

    return {
        maxDurationLabel,
        maxImageCount,
        maxVideoCount,
        maxAudioCount,
    };
}
