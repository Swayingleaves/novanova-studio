import type {
    ImageBillingConfiguration,
    ModelCapability,
    ModelChannel,
    TextBillingConfiguration,
    VideoBillingConfiguration,
    VideoGenerationMode,
    VideoResolution,
} from "@/features/settings/stores/use-config-store";
import type { ServerModelConfig } from "@/services/api/server-channels";

export type NanaCatalogPeakWindow = {
    start: string;
    end: string;
};

export type NanaCatalogOffPeakPricing = {
    enabled: boolean;
    timezone?: string;
    peak_days_of_week?: number[];
    peak_windows?: NanaCatalogPeakWindow[];
    input_cny_per_million?: string;
    output_cny_per_million?: string;
    cached_input_cny_per_million?: string;
    cache_write_cny_per_million?: string;
};

export type NanaCatalogInputTier = {
    min_input_tokens: number;
    input_cny_per_million?: string;
    output_cny_per_million?: string;
    cached_input_cny_per_million?: string;
    cache_write_cny_per_million?: string;
    off_peak_input_cny_per_million?: string;
    off_peak_output_cny_per_million?: string;
    off_peak_cached_input_cny_per_million?: string;
    off_peak_cache_write_cny_per_million?: string;
};

export type NanaCatalogModelItem = {
    id: string;
    display_name?: string;
    description?: string;
    icon?: string;
    model_type?: "video" | "image" | "text" | string;
    service_status?: string;
    groups?: string[];
    effective_group?: string;
    group_ratio?: string;
    capabilities?: string[];
    video_protocol?: "openai" | "seedance" | "dashscope" | "kling" | string;
    text_protocol?: "chatCompletions" | "responses" | string;
    convert_image_size_to_pixels?: boolean;
    video?: {
        billing_unit?: "generation" | "second" | "token" | string;
        min_duration_seconds?: number;
        max_duration_seconds?: number;
        max_reference_image_count?: number;
        max_reference_video_count?: number;
        max_reference_audio_count?: number;
        motion_capture_billing_unit?: "generation" | "second" | string;
        minimum_pre_charge_cny?: string;
        mode_prices_cny?: Record<string, Record<string, string>>;
        reference_video_input_prices_cny?: Record<string, string>;
    } | null;
    image?: {
        billing_unit?: "generation" | "token" | string;
        unit_price_cny?: string;
        resolution_prices_cny?: Record<string, string>;
        input_cny_per_million?: string;
        image_input_cny_per_million?: string;
        output_cny_per_million?: string;
        minimum_pre_charge_cny?: string;
    } | null;
    text?: {
        input_cny_per_million?: string;
        output_cny_per_million?: string;
        cached_input_cny_per_million?: string;
        cache_write_cny_per_million?: string;
        max_context_window_tokens?: number;
        off_peak_pricing?: NanaCatalogOffPeakPricing | null;
        input_length_tiers?: NanaCatalogInputTier[] | null;
    } | null;
};

export type NanaCatalogSnapshot = {
    success?: boolean;
    catalog_version?: string;
    currency?: string;
    usd_to_cny_rate?: string;
    data?: NanaCatalogModelItem[];
};

export type NanaPricingRule = {
    creditsPerYuan: string | number;
    priceMultiplier: string | number;
    roundingMode: "ceil" | "round" | "none";
    roundingScale: number;
};

export const DEFAULT_NANA_PRICING_RULE: NanaPricingRule = {
    creditsPerYuan: 10,
    priceMultiplier: 1,
    roundingMode: "round",
    roundingScale: 2,
};

/** 从渠道对象提取积分换算规则。 */
export function getChannelNanaPricingRule(channel?: Partial<ModelChannel> | null): NanaPricingRule {
    return {
        creditsPerYuan: channel?.creditsPerYuan ?? DEFAULT_NANA_PRICING_RULE.creditsPerYuan,
        priceMultiplier: channel?.priceMultiplier ?? DEFAULT_NANA_PRICING_RULE.priceMultiplier,
        roundingMode:
            channel?.priceRoundingMode === "ceil" || channel?.priceRoundingMode === "none"
                ? channel.priceRoundingMode
                : "round",
        roundingScale:
            typeof channel?.priceRoundingScale === "number" && Number.isFinite(channel.priceRoundingScale)
                ? Math.max(0, Math.min(6, Math.trunc(channel.priceRoundingScale)))
                : 2,
    };
}

/** 解析渠道保存的官方目录 JSON 快照。 */
export function parseNanaCatalogSnapshot(raw?: string | null): NanaCatalogSnapshot | null {
    if (!raw || !raw.trim()) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? (parsed as NanaCatalogSnapshot) : null;
    } catch {
        return null;
    }
}

/** 在渠道快照中查找指定模型条目。 */
export function findNanaCatalogItem(channel: Partial<ModelChannel> | undefined, modelName: string): NanaCatalogModelItem | null {
    const snapshot = parseNanaCatalogSnapshot(channel?.catalogSnapshot);
    if (!snapshot?.data?.length) return null;
    return snapshot.data.find((item) => item?.id === modelName) ?? null;
}

/** 在模型选择弹窗中优先按官方目录 model_type 过滤模型（目录缺失时返回全部）。 */
export function filterChannelModelsByType(channel: ModelChannel, modelType: ModelCapability): string[] {
    if (channel.apiFormat !== "nana") return channel.models;
    const snapshot = parseNanaCatalogSnapshot(channel.catalogSnapshot);
    if (!snapshot?.data?.length) return channel.models;
    const typeMap = new Map<string, string>();
    for (const item of snapshot.data) {
        if (item?.id && item.model_type) {
            typeMap.set(item.id, item.model_type.toLowerCase());
        }
    }
    if (!typeMap.size) return channel.models;
    const matched = channel.models.filter((model) => {
        const declared = typeMap.get(model);
        return !declared || declared === modelType;
    });
    return matched.length ? matched : channel.models;
}

// 用十进制整数 BigInt 做精确乘法与取整，与后端 BigDecimal 规则严格一致。
function parseScaledDecimal(raw: string | number | null | undefined): { value: bigint; scale: number } | null {
    if (raw === null || raw === undefined) return null;
    const text = String(raw).trim();
    if (!text) return null;
    const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
    if (!match) return null;
    const sign = match[1] === "-" ? BigInt(-1) : BigInt(1);
    const intPart = match[2];
    const fracPart = match[3] ?? "";
    const exp = match[4] ? Number.parseInt(match[4], 10) : 0;
    const digits = BigInt(intPart + fracPart) * sign;
    const scale = fracPart.length - exp;
    if (scale >= 0) {
        return { value: digits, scale };
    }
    return { value: digits * BigInt(10) ** BigInt(-scale), scale: 0 };
}

function formatScaledDecimal(value: bigint, scale: number, stripTrailingZeros: boolean): string {
    if (value <= BigInt(0)) return "0";
    if (scale <= 0) return (value * BigInt(10) ** BigInt(-scale)).toString();
    const padded = value.toString().padStart(scale + 1, "0");
    const intPart = padded.slice(0, padded.length - scale);
    let fracPart = padded.slice(padded.length - scale);
    if (stripTrailingZeros) {
        fracPart = fracPart.replace(/0+$/, "");
    }
    return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function roundScaledBigInt(value: bigint, currentScale: number, targetScale: number, mode: "ceil" | "round"): bigint {
    if (currentScale <= targetScale) {
        return value * BigInt(10) ** BigInt(targetScale - currentScale);
    }
    const factor = BigInt(10) ** BigInt(currentScale - targetScale);
    const quotient = value / factor;
    const remainder = value % factor;
    if (remainder === BigInt(0)) return quotient;
    if (mode === "ceil") return quotient + BigInt(1);
    // HALF_UP
    return remainder * BigInt(2) >= factor ? quotient + BigInt(1) : quotient;
}

/** 按渠道换算规则将人民币金额字符串精确换算为积分字符串。 */
export function convertCnyToCreditsString(
    cnyRaw: string | number | null | undefined,
    rule: NanaPricingRule,
): string | null {
    const cny = parseScaledDecimal(cnyRaw);
    const rate = parseScaledDecimal(rule.creditsPerYuan);
    const mult = parseScaledDecimal(rule.priceMultiplier);
    if (!cny || !rate || !mult) return null;
    if (cny.value <= BigInt(0) || rate.value <= BigInt(0) || mult.value <= BigInt(0)) return "0";
    const rawValue = cny.value * rate.value * mult.value;
    const rawScale = cny.scale + rate.scale + mult.scale;
    const targetScale = Math.max(0, Math.min(6, Math.trunc(rule.roundingScale)));
    if (rule.roundingMode === "none") {
        const rounded = roundScaledBigInt(rawValue, rawScale, 6, "round");
        return formatScaledDecimal(rounded, 6, true);
    }
    const rounded = roundScaledBigInt(rawValue, rawScale, targetScale, rule.roundingMode);
    return formatScaledDecimal(rounded, targetScale, true);
}

/** 基于官方渠道快照，为新启用的模型自动补齐协议、能力、计费方式与完整价目表。 */
export function applyNanaCatalogToDraftModelConfig(
    base: ServerModelConfig,
    channel: Partial<ModelChannel> | undefined,
): ServerModelConfig {
    if (!channel || channel.apiFormat !== "nana") return base;
    const item = findNanaCatalogItem(channel, base.modelName);
    if (!item) {
        return {
            ...base,
            followOfficialSync: true,
            officialSyncStatus: "synced",
        };
    }
    const rule = getChannelNanaPricingRule(channel);
    const next: ServerModelConfig = {
        ...base,
        capabilities: item.capabilities?.length ? [...item.capabilities] : base.capabilities,
        displayName:
            item.display_name && item.display_name.trim() && item.display_name.trim() !== base.modelName
                ? item.display_name.trim()
                : base.displayName,
        modelIcon: item.icon?.trim() || base.modelIcon,
        description: item.description?.trim() || base.description,
        followOfficialSync: true,
        officialSyncStatus: "synced",
    };

    if (base.modelType === "video" && item.video) {
        const billingUnit =
            item.video.billing_unit === "second" || item.video.billing_unit === "token"
                ? item.video.billing_unit
                : "generation";
        const maxRefImages = item.video.max_reference_image_count ?? 9;
        const maxRefVideos = item.video.max_reference_video_count ?? 3;
        const maxRefAudios = item.video.max_reference_audio_count ?? 3;
        const nextCaps = [...next.capabilities];
        if (maxRefImages > 0 && !nextCaps.includes("image-to-video")) {
            nextCaps.push("image-to-video");
        }
        if (maxRefVideos > 0 && !nextCaps.includes("reference-to-video")) {
            nextCaps.push("reference-to-video");
        }
        if (maxRefAudios > 0 && !nextCaps.includes("audio-input")) {
            nextCaps.push("audio-input");
        }
        next.capabilities = nextCaps;
        const modePrices: Partial<Record<VideoGenerationMode, Partial<Record<VideoResolution, string>>>> = {};
        if (item.video.mode_prices_cny) {
            for (const [mode, resMap] of Object.entries(item.video.mode_prices_cny)) {
                const modeKey = mode.trim();
                if (!modeKey || modeKey.toLowerCase() === "audio-input") continue;
                const target: Partial<Record<VideoResolution, string>> = {};
                for (const [res, price] of Object.entries(resMap || {})) {
                    const converted = convertCnyToCreditsString(price, rule);
                    if (converted !== null) target[res as VideoResolution] = converted;
                }
                if (Object.keys(target).length) {
                    modePrices[modeKey as VideoGenerationMode] = target;
                }
            }
        }
        if (maxRefImages > 0 && !modePrices["image-to-video"]) {
            const fallback = modePrices["text-to-video"] ?? modePrices["reference-to-video"];
            if (fallback) {
                modePrices["image-to-video"] = { ...fallback };
            }
        }
        if (maxRefVideos > 0 && !modePrices["reference-to-video"]) {
            const fallback = modePrices["image-to-video"] ?? modePrices["text-to-video"];
            if (fallback) {
                modePrices["reference-to-video"] = { ...fallback };
            }
        }
        const refPrices: Partial<Record<VideoResolution, string>> = {};
        if (item.video.reference_video_input_prices_cny) {
            for (const [res, price] of Object.entries(item.video.reference_video_input_prices_cny)) {
                const converted = convertCnyToCreditsString(price, rule);
                if (converted !== null) refPrices[res as VideoResolution] = converted;
            }
        }
        const protocol =
            item.video_protocol === "seedance" ||
            item.video_protocol === "dashscope" ||
            item.video_protocol === "kling"
                ? item.video_protocol
                : "openai";
        const rawMaxDuration =
            item.video.max_duration_seconds === -1
                ? -1
                : typeof item.video.max_duration_seconds === "number" && item.video.max_duration_seconds >= 1
                  ? item.video.max_duration_seconds
                  : null;
        const resolvedMinDuration =
            typeof item.video.min_duration_seconds === "number" && item.video.min_duration_seconds >= 1
                ? item.video.min_duration_seconds
                : rawMaxDuration !== null && rawMaxDuration > 0
                  ? Math.min(3, rawMaxDuration)
                  : 3;
        const resolvedMaxDuration =
            rawMaxDuration === null
                ? Math.max(15, resolvedMinDuration)
                : rawMaxDuration === -1
                  ? -1
                  : Math.max(rawMaxDuration, resolvedMinDuration);
        const videoBilling: VideoBillingConfiguration = {
            billingUnit,
            minimumDurationSeconds: resolvedMinDuration,
            maximumDurationSeconds: resolvedMaxDuration,
            modePrices,
            referenceVideoInputPrices: Object.keys(refPrices).length ? refPrices : undefined,
            maximumReferenceImageCount: maxRefImages,
            maximumReferenceVideoCount: maxRefVideos,
            maximumReferenceAudioCount: maxRefAudios,
            videoProtocol: protocol,
            minimumPreChargeCredits: convertCnyToCreditsString(item.video.minimum_pre_charge_cny, rule),
            motionCaptureBillingUnit:
                item.video.motion_capture_billing_unit === "second" ||
                item.video.motion_capture_billing_unit === "generation"
                    ? item.video.motion_capture_billing_unit
                    : undefined,
        };
        next.creditUnit = billingUnit;
        next.creditCost = 0;
        next.videoBillingConfiguration = videoBilling;
    } else if (base.modelType === "image" && item.image) {
        const billingUnit = item.image.billing_unit === "token" ? "token" : "generation";
        const resolutionPrices: Partial<Record<"1K" | "2K" | "4K" | "8K", string>> = {};
        if (item.image.resolution_prices_cny) {
            for (const [res, price] of Object.entries(item.image.resolution_prices_cny)) {
                const converted = convertCnyToCreditsString(price, rule);
                if (converted !== null) {
                    resolutionPrices[res.toUpperCase() as "1K" | "2K" | "4K" | "8K"] = converted;
                }
            }
        }
        const imageBilling: ImageBillingConfiguration = {
            billingUnit,
            resolutionPrices,
            inputCreditsPerMillion: convertCnyToCreditsString(item.image.input_cny_per_million, rule),
            imageInputCreditsPerMillion: convertCnyToCreditsString(item.image.image_input_cny_per_million, rule),
            outputCreditsPerMillion: convertCnyToCreditsString(item.image.output_cny_per_million, rule),
            minimumPreChargeCredits: convertCnyToCreditsString(item.image.minimum_pre_charge_cny, rule),
        };
        next.convertImageSizeToPixels = Boolean(item.convert_image_size_to_pixels);
        next.creditUnit = billingUnit;
        next.imageBillingConfiguration = imageBilling;
        next.creditCost =
            billingUnit === "token"
                ? 0
                : convertCnyToCreditsString(item.image.unit_price_cny, rule) ??
                  resolutionPrices["1K"] ??
                  Object.values(resolutionPrices)[0] ??
                  0;
    } else if (base.modelType === "text" && item.text) {
        const offPeak = item.text.off_peak_pricing?.enabled
            ? {
                  enabled: true,
                  timezone: item.text.off_peak_pricing.timezone || "Asia/Shanghai",
                  peakDaysOfWeek: item.text.off_peak_pricing.peak_days_of_week || [],
                  peakWindows: item.text.off_peak_pricing.peak_windows || [],
                  inputCreditsPerMillion: convertCnyToCreditsString(item.text.off_peak_pricing.input_cny_per_million, rule) ?? "0",
                  outputCreditsPerMillion: convertCnyToCreditsString(item.text.off_peak_pricing.output_cny_per_million, rule) ?? "0",
                  cachedInputCreditsPerMillion: convertCnyToCreditsString(item.text.off_peak_pricing.cached_input_cny_per_million, rule),
                  cacheWriteCreditsPerMillion: convertCnyToCreditsString(item.text.off_peak_pricing.cache_write_cny_per_million, rule),
              }
            : null;
        const tiers = item.text.input_length_tiers?.length
            ? item.text.input_length_tiers.map((tier) => ({
                  minInputTokens: tier.min_input_tokens,
                  inputCreditsPerMillion: convertCnyToCreditsString(tier.input_cny_per_million, rule) ?? "0",
                  outputCreditsPerMillion: convertCnyToCreditsString(tier.output_cny_per_million, rule) ?? "0",
                  cachedInputCreditsPerMillion: convertCnyToCreditsString(tier.cached_input_cny_per_million, rule),
                  cacheWriteCreditsPerMillion: convertCnyToCreditsString(tier.cache_write_cny_per_million, rule),
                  offPeakInputCreditsPerMillion: convertCnyToCreditsString(tier.off_peak_input_cny_per_million, rule),
                  offPeakOutputCreditsPerMillion: convertCnyToCreditsString(tier.off_peak_output_cny_per_million, rule),
                  offPeakCachedInputCreditsPerMillion: convertCnyToCreditsString(tier.off_peak_cached_input_cny_per_million, rule),
                  offPeakCacheWriteCreditsPerMillion: convertCnyToCreditsString(tier.off_peak_cache_write_cny_per_million, rule),
              }))
            : null;
        const textBilling: TextBillingConfiguration = {
            inputCreditsPerMillion: convertCnyToCreditsString(item.text.input_cny_per_million, rule) ?? "0",
            outputCreditsPerMillion: convertCnyToCreditsString(item.text.output_cny_per_million, rule) ?? "0",
            cachedInputCreditsPerMillion: convertCnyToCreditsString(item.text.cached_input_cny_per_million, rule),
            cacheWriteCreditsPerMillion: convertCnyToCreditsString(item.text.cache_write_cny_per_million, rule),
            maxContextWindowTokens: item.text.max_context_window_tokens ?? null,
            offPeakPricing: offPeak,
            inputLengthTiers: tiers,
            textProtocol: item.text_protocol === "responses" ? "responses" : "chatCompletions",
        };
        next.creditUnit = "token";
        next.creditCost = 0;
        next.textBillingConfiguration = textBilling;
    }

    return next;
}
