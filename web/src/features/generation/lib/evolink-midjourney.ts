import type { AiConfig } from "@/features/settings/stores/use-config-store";
import { modelOptionChannel, modelOptionName, resolveModelRequestConfig } from "@/features/settings/stores/use-config-store";
import { translateMessage as defaultTranslate } from "@/features/locale/translate";

export type EvolinkMidjourneyVersion = "v8.2" | "v8.1" | "v7";
export type MidjourneySpeed = "fast" | "draft" | "turbo";
export type MidjourneyQuality = "standard" | "hd";

export type MidjourneyImageParams = {
    speed?: MidjourneySpeed;
    quality?: MidjourneyQuality;
    detailQuality?: number;
    stylize?: number;
    chaos?: number;
    exp?: number;
    weird?: number;
    raw?: boolean;
    tile?: boolean;
    no?: string;
    seed?: number | string;
    iw?: number;
    sref?: string;
    sw?: number;
    sv?: number;
    personalize?: string;
    oref?: string;
    ow?: number;
};

export const DEFAULT_MIDJOURNEY_IMAGE_PARAMS = {
    speed: "fast" as MidjourneySpeed,
    quality: "standard" as MidjourneyQuality,
    detailQuality: 1,
    stylize: 100,
    chaos: 0,
    exp: 0,
    weird: 0,
    raw: false,
    tile: false,
    iw: 1,
    sw: 100,
    ow: 100,
};

const EXACT_MODEL_TO_VERSION: Record<string, EvolinkMidjourneyVersion> = {
    "mj-v8.2": "v8.2",
    "mj-v8.1": "v8.1",
    "mj-v7": "v7",
};

export const MIDJOURNEY_SPEED_OPTIONS_BY_VERSION: Record<EvolinkMidjourneyVersion, readonly MidjourneySpeed[]> = {
    "v8.2": ["fast", "draft"],
    "v8.1": ["fast", "draft"],
    v7: ["fast", "draft", "turbo"],
};

export const MIDJOURNEY_DETAIL_QUALITY_OPTIONS_BY_VERSION: Record<EvolinkMidjourneyVersion, readonly number[]> = {
    "v8.2": [1, 2, 3, 4],
    "v8.1": [1, 4],
    v7: [1, 2, 4],
};

export const MIDJOURNEY_SV_OPTIONS_BY_VERSION: Record<EvolinkMidjourneyVersion, readonly number[]> = {
    "v8.2": [6],
    "v8.1": [],
    v7: [1, 2, 3, 4, 5, 6],
};

export function supportsMidjourneyQuality(version: EvolinkMidjourneyVersion): boolean {
    return version === "v8.2" || version === "v8.1";
}

export function supportsMidjourneyPersonalize(version: EvolinkMidjourneyVersion): boolean {
    return version === "v8.2" || version === "v8.1";
}

export function supportsMidjourneyOref(version: EvolinkMidjourneyVersion): boolean {
    return version === "v7";
}

/**
 * 仅当渠道 apiFormat === "evolink" 且剥离 channelId:: 前缀后的模型名精确匹配 mj-v8.2 / mj-v8.1 / mj-v7 时返回对应版本。
 * 严格排除 -variation / -remix / -edit / -upscale 等派生模型。
 */
export function resolveEvolinkMidjourneyVersion(
    config: Partial<AiConfig> | undefined,
    model?: string,
): EvolinkMidjourneyVersion | null {
    if (!config) return null;
    const targetModel = (model || config.imageModel || config.model || "").trim();
    if (!targetModel) return null;

    const fullConfig = config as AiConfig;
    const resolved = resolveModelRequestConfig(fullConfig, targetModel);
    const hasChannelPrefix = targetModel.includes("::");
    const channelApiFormat = hasChannelPrefix
        ? modelOptionChannel(fullConfig, targetModel)?.apiFormat
        : resolved.apiFormat;
    if (channelApiFormat !== "evolink") return null;

    const normalizedName = modelOptionName(resolved.model || targetModel).trim().toLowerCase();
    return EXACT_MODEL_TO_VERSION[normalizedName] ?? null;
}

export function isEvolinkMidjourneyModel(config: Partial<AiConfig> | undefined, model?: string): boolean {
    return resolveEvolinkMidjourneyVersion(config, model) !== null;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number, decimals = 2): number {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    const clamped = Math.min(max, Math.max(min, num));
    const factor = 10 ** decimals;
    return Math.round(clamped * factor) / factor;
}

function trimOptionalText(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
}

function normalizeRawSeed(value: unknown): number | string | undefined {
    if (value === null || value === undefined) return undefined;
    if (typeof value === "number") {
        if (!Number.isFinite(value)) return undefined;
        return value;
    }
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed ? trimmed : undefined;
    }
    return undefined;
}

function isValidSeedValue(value: number | string | undefined): boolean {
    if (value === undefined) return true;
    const text = typeof value === "number" ? String(value) : value.trim();
    if (!text) return true;
    if (!/^\d+$/.test(text)) return false;
    const num = Number(text);
    return Number.isSafeInteger(num) && num >= 0 && num <= 4294967295;
}

function isHttpUrl(value: string): boolean {
    try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

/**
 * 将参数归一化到指定 MJ 版本支持范围内，并自动清理版本不支持或互斥的字段。
 */
export function normalizeMidjourneyParamsForVersion(
    version: EvolinkMidjourneyVersion,
    params?: MidjourneyImageParams,
): MidjourneyImageParams {
    const input = params || {};
    const allowedSpeeds = MIDJOURNEY_SPEED_OPTIONS_BY_VERSION[version];
    let speed: MidjourneySpeed = input.speed && allowedSpeeds.includes(input.speed)
        ? input.speed
        : input.speed === "turbo" && !allowedSpeeds.includes("turbo")
            ? "fast"
            : DEFAULT_MIDJOURNEY_IMAGE_PARAMS.speed;

    const isV8Draft = supportsMidjourneyQuality(version) && speed === "draft";
    const isV7Turbo = version === "v7" && speed === "turbo";

    const allowedDetailQualities = MIDJOURNEY_DETAIL_QUALITY_OPTIONS_BY_VERSION[version];
    const detailQuality = input.detailQuality !== undefined && allowedDetailQualities.includes(Number(input.detailQuality))
        ? Number(input.detailQuality)
        : DEFAULT_MIDJOURNEY_IMAGE_PARAMS.detailQuality;

    const normalized: MidjourneyImageParams = {
        speed,
        detailQuality,
        stylize: clampInt(input.stylize, 0, 1000, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize),
        chaos: clampInt(input.chaos, 0, 100, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.chaos),
        exp: clampInt(input.exp, 0, 100, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.exp),
        weird: clampInt(input.weird, 0, 3000, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird),
        raw: Boolean(input.raw),
        tile: isV8Draft ? false : Boolean(input.tile),
        iw: clampFloat(input.iw, 0, 3, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw),
        sw: clampInt(input.sw, 0, 1000, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.sw),
    };

    if (supportsMidjourneyQuality(version)) {
        normalized.quality = isV8Draft
            ? "standard"
            : input.quality === "hd"
                ? "hd"
                : "standard";
    }

    const no = trimOptionalText(input.no);
    if (no) normalized.no = no;

    if (!isV7Turbo) {
        const seed = normalizeRawSeed(input.seed);
        if (seed !== undefined) normalized.seed = seed;
    }

    const sref = trimOptionalText(input.sref);
    if (sref) normalized.sref = sref;

    const allowedSv = MIDJOURNEY_SV_OPTIONS_BY_VERSION[version];
    if (allowedSv.length && input.sv !== undefined && allowedSv.includes(Number(input.sv))) {
        normalized.sv = Number(input.sv);
    }

    if (supportsMidjourneyPersonalize(version)) {
        const personalize = trimOptionalText(input.personalize);
        if (personalize) normalized.personalize = personalize;
    }

    if (supportsMidjourneyOref(version)) {
        const oref = trimOptionalText(input.oref);
        if (oref) normalized.oref = oref;
        normalized.ow = clampInt(input.ow, 1, 1000, DEFAULT_MIDJOURNEY_IMAGE_PARAMS.ow);
    }

    return normalized;
}

/**
 * 剔除空值、默认值与当前版本不支持或未启用的联动字段，生成发往服务端的精简参数对象。
 */
export function compactMidjourneyParams(
    version: EvolinkMidjourneyVersion,
    params?: MidjourneyImageParams,
): MidjourneyImageParams {
    const normalized = normalizeMidjourneyParamsForVersion(version, params);
    const result: MidjourneyImageParams = {};

    if (normalized.speed && normalized.speed !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.speed) {
        result.speed = normalized.speed;
    }
    if (supportsMidjourneyQuality(version) && normalized.quality === "hd") {
        result.quality = "hd";
    }
    if (normalized.detailQuality !== undefined && normalized.detailQuality !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.detailQuality) {
        result.detailQuality = normalized.detailQuality;
    }
    if (normalized.stylize !== undefined && normalized.stylize !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize) {
        result.stylize = normalized.stylize;
    }
    if (normalized.chaos !== undefined && normalized.chaos !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.chaos) {
        result.chaos = normalized.chaos;
    }
    if (normalized.exp !== undefined && normalized.exp !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.exp) {
        result.exp = normalized.exp;
    }
    if (normalized.weird !== undefined && normalized.weird !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird) {
        result.weird = normalized.weird;
    }
    if (normalized.raw) {
        result.raw = true;
    }
    if (normalized.tile) {
        result.tile = true;
    }
    if (normalized.no) {
        result.no = normalized.no;
    }
    if (normalized.seed !== undefined && isValidSeedValue(normalized.seed)) {
        const text = typeof normalized.seed === "number" ? String(normalized.seed) : normalized.seed.trim();
        if (text) result.seed = Number(text);
    }
    if (normalized.iw !== undefined && normalized.iw !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw) {
        result.iw = normalized.iw;
    }
    if (normalized.sref) {
        result.sref = normalized.sref;
        if (normalized.sw !== undefined && normalized.sw !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.sw) {
            result.sw = normalized.sw;
        }
        if (normalized.sv !== undefined) {
            result.sv = normalized.sv;
        }
    }
    if (supportsMidjourneyPersonalize(version) && normalized.personalize) {
        result.personalize = normalized.personalize;
    }
    if (supportsMidjourneyOref(version) && normalized.oref) {
        result.oref = normalized.oref;
        if (normalized.ow !== undefined && normalized.ow !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.ow) {
            result.ow = normalized.ow;
        }
    }

    return result;
}

/**
 * 统计进阶参数折叠区已配置的非默认项数量（不包含 speed 与 quality）。
 */
export function countActiveMidjourneyAdvancedParams(
    version: EvolinkMidjourneyVersion,
    params?: MidjourneyImageParams,
): number {
    const normalized = normalizeMidjourneyParamsForVersion(version, params);
    let count = 0;
    if (normalized.detailQuality !== undefined && normalized.detailQuality !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.detailQuality) count += 1;
    if (normalized.stylize !== undefined && normalized.stylize !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize) count += 1;
    if (normalized.chaos !== undefined && normalized.chaos !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.chaos) count += 1;
    if (normalized.exp !== undefined && normalized.exp !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.exp) count += 1;
    if (normalized.weird !== undefined && normalized.weird !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird) count += 1;
    if (normalized.raw) count += 1;
    if (normalized.tile) count += 1;
    if (normalized.no) count += 1;
    if (normalized.seed !== undefined) count += 1;
    if (normalized.iw !== undefined && normalized.iw !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw) count += 1;
    if (normalized.sref) {
        count += 1;
        if (normalized.sw !== undefined && normalized.sw !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.sw) count += 1;
        if (normalized.sv !== undefined) count += 1;
    }
    if (supportsMidjourneyPersonalize(version) && normalized.personalize) count += 1;
    if (supportsMidjourneyOref(version) && normalized.oref) {
        count += 1;
        if (normalized.ow !== undefined && normalized.ow !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.ow) count += 1;
    }
    return count;
}

type MidjourneyTranslator = (key: string, values?: Record<string, unknown>) => string;

const fallbackTranslator: MidjourneyTranslator = (key, values) =>
    defaultTranslate(key as Parameters<typeof defaultTranslate>[0], values as Parameters<typeof defaultTranslate>[1]);

const PROMPT_TOTAL_LIMIT_BY_VERSION: Record<EvolinkMidjourneyVersion, number> = {
    "v8.2": 2048,
    "v8.1": 1024,
    v7: 8192,
};

function isValidSrefToken(token: string): boolean {
    if (!token) return false;
    if (token.toLowerCase() === "random") return true;
    if (/^\d+(?:::\d+(?:\.\d+)?)?$/.test(token)) return true;
    const withoutWeight = token.replace(/::\d+(?:\.\d+)?$/, "");
    return isHttpUrl(withoutWeight);
}

function splitLeadingHttpUrls(prompt: string): { leadingUrls: string[]; body: string } {
    const tokens = prompt.trim().split(/\s+/).filter(Boolean);
    const leadingUrls: string[] = [];
    let index = 0;
    while (index < tokens.length && isHttpUrl(tokens[index])) {
        leadingUrls.push(tokens[index]);
        index += 1;
    }
    const remainder = tokens.slice(index).join(" ");
    const flagMatch = remainder.match(/(?:^|\s)--[a-z]+(?=\s|$)/i);
    const body = flagMatch && flagMatch.index !== undefined
        ? remainder.slice(0, flagMatch.index).trim()
        : remainder;
    return { leadingUrls, body };
}

export function validateMidjourneyParams(
    version: EvolinkMidjourneyVersion,
    params: MidjourneyImageParams | undefined,
    context: { prompt: string; referenceCount: number },
    translate: MidjourneyTranslator = fallbackTranslator,
): { errors: string[]; warnings: string[] } {
    const input = params || {};
    const errors: string[] = [];
    const warnings: string[] = [];

    const speed: MidjourneySpeed = input.speed || DEFAULT_MIDJOURNEY_IMAGE_PARAMS.speed;
    const isV8Draft = supportsMidjourneyQuality(version) && speed === "draft";
    const isV7Turbo = version === "v7" && speed === "turbo";

    const trimmedPrompt = context.prompt.trim();
    const { leadingUrls, body: promptBody } = splitLeadingHttpUrls(trimmedPrompt);
    const hasBodyText = promptBody.length > 0;
    const totalRefCount = context.referenceCount + leadingUrls.length;

    if (!trimmedPrompt && context.referenceCount < 2) {
        errors.push(translate("generation.mjErrPromptOrRefsRequired"));
    }

    const totalLimit = PROMPT_TOTAL_LIMIT_BY_VERSION[version];
    if (trimmedPrompt.length > totalLimit) {
        errors.push(translate("generation.mjErrPromptTooLong", { value0: totalLimit }));
    }
    if (version === "v8.2" && promptBody.length > 1024) {
        errors.push(translate("generation.mjErrBodyTooLong", { value0: 1024 }));
    }

    if (supportsMidjourneyQuality(version) && isV8Draft && input.quality === "hd") {
        errors.push(translate("generation.mjErrDraftHdConflict"));
    }

    if (isV8Draft && input.tile) {
        errors.push(translate("generation.mjErrDraftTileConflict"));
    }

    if (isV7Turbo && normalizeRawSeed(input.seed) !== undefined) {
        errors.push(translate("generation.mjErrTurboSeedConflict"));
    }

    if (!isV7Turbo) {
        const seed = normalizeRawSeed(input.seed);
        if (seed !== undefined && !isValidSeedValue(seed)) {
            errors.push(translate("generation.mjErrInvalidSeed"));
        }
    }

    const sref = trimOptionalText(input.sref);
    if (sref && sref.toLowerCase() !== "random") {
        const urls = sref.split(/\s+/).filter(Boolean);
        if (!urls.every(isValidSrefToken)) {
            errors.push(translate("generation.mjErrInvalidSref"));
        }
    }

    const oref = supportsMidjourneyOref(version) ? trimOptionalText(input.oref) : undefined;
    if (oref) {
        if (!isHttpUrl(oref)) {
            errors.push(translate("generation.mjErrInvalidOref"));
        }
        if (Number(input.detailQuality) === 4) {
            errors.push(translate("generation.mjErrOrefQualityConflict"));
        }
    }

    if ((sref || oref) && !hasBodyText) {
        errors.push(translate("generation.mjErrRefRequiresPrompt"));
    }

    if (input.iw !== undefined && Number.isFinite(Number(input.iw)) && Number(input.iw) !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw && totalRefCount === 0) {
        errors.push(translate("generation.mjErrIwRequiresRef"));
    }

    const hasCustomStylize = input.stylize !== undefined && Number.isFinite(Number(input.stylize)) && Number(input.stylize) !== DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize;
    const hasCustomWeird = input.weird !== undefined && Number.isFinite(Number(input.weird)) && Number(input.weird) > DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird;
    if (!hasBodyText && totalRefCount >= 2 && (hasCustomStylize || hasCustomWeird)) {
        errors.push(translate("generation.mjErrPureImageNoStylizeWeird"));
    }

    if (supportsMidjourneyPersonalize(version)) {
        const personalize = trimOptionalText(input.personalize);
        const weird = Number(input.weird ?? 0);
        if (personalize && Number.isFinite(weird) && weird > 0) {
            errors.push(translate("generation.mjErrPersonalizeWeirdConflict"));
        }
    }

    const exp = Number(input.exp ?? 0);
    if (Number.isFinite(exp) && exp > 25) {
        warnings.push(translate("generation.mjWarnExpHigh"));
    }

    return { errors, warnings };
}

export function formatMidjourneySettingsSummary(
    version: EvolinkMidjourneyVersion,
    params: MidjourneyImageParams | undefined,
    size: string | undefined,
    translate: MidjourneyTranslator = fallbackTranslator,
): string {
    const normalized = normalizeMidjourneyParamsForVersion(version, params);
    const speedLabel = normalized.speed === "draft"
        ? "Draft"
        : normalized.speed === "turbo"
            ? "Turbo"
            : "Fast";
    const parts: string[] = [speedLabel];

    if (supportsMidjourneyQuality(version)) {
        parts.push(normalized.quality === "hd" ? translate("generation.mjQualityHdShort") : translate("generation.mjQualityStandardShort"));
    }

    parts.push((size || "1:1").trim() || "1:1");

    const advancedCount = countActiveMidjourneyAdvancedParams(version, normalized);
    if (advancedCount > 0) {
        parts.push(translate("generation.mjAdvancedSummary", { value0: advancedCount }));
    }

    return parts.join(" · ");
}
