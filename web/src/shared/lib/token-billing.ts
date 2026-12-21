import { creditAmount, creditText, type CreditAmount } from "./credit-amounts";

/** 故事知识库分析容量可选覆盖配置（未配置项使用系统内置默认值）。 */
export type StoryBibleCapacityConfiguration = {
    contextWindowTokens?: number | null;
    maximumInputCharacters?: number | null;
    maximumOutputTokens?: number | null;
    maximumSupplementCalls?: number | null;
};

/** 单日高峰时间段（左闭右开 [start, end)，24 小时制 HH:mm）。 */
export type PeakTimeWindow = {
    start: string;
    end: string;
};

/** 高级分时段计费配置（默认关闭；开启后命中高峰星期与时段按基准单价，其余按空闲单价）。 */
export type OffPeakPricingConfiguration = {
    enabled: boolean;
    timezone: string;
    /** 高峰星期列表（ISO-8601：1=周一 .. 7=周日）。 */
    peakDaysOfWeek: number[];
    peakWindows: PeakTimeWindow[];
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    cacheWriteCreditsPerMillion?: CreditAmount | null;
};

/** 按完整输入长度阶梯定价档位（当单次调用总输入 Token 严格大于 minInputTokens 时全量命中）。 */
export type InputLengthPricingTier = {
    minInputTokens: number;
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    cacheWriteCreditsPerMillion?: CreditAmount | null;
    offPeakInputCreditsPerMillion?: CreditAmount | null;
    offPeakOutputCreditsPerMillion?: CreditAmount | null;
    offPeakCachedInputCreditsPerMillion?: CreditAmount | null;
    offPeakCacheWriteCreditsPerMillion?: CreditAmount | null;
};

/** 当前计费时段类型。 */
export type TextBillingPeriod = "standard" | "peak" | "off_peak";

/** 按时刻与输入长度解析后的生效计费单价。 */
export type ResolvedTextBillingRate = {
    period: TextBillingPeriod;
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion: CreditAmount | null;
    cacheWriteCreditsPerMillion: CreditAmount | null;
    matchedMinInputTokens?: number | null;
};

/** 文本模型请求协议类型。 */
export type TextModelProtocol = "chatCompletions" | "responses";

/** 文本模型按 Token 实时计费配置（单位：积分 / 100 万 Token）。 */
export type TextBillingConfiguration = {
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    cacheWriteCreditsPerMillion?: CreditAmount | null;
    storyBibleCapacity?: StoryBibleCapacityConfiguration | null;
    offPeakPricing?: OffPeakPricingConfiguration | null;
    maxContextWindowTokens?: number | null;
    inputLengthTiers?: InputLengthPricingTier[] | null;
    textProtocol?: TextModelProtocol | null;
};

/** 单次对话、草稿或任务返回的 Token 与积分消耗汇总。 */
export type TokenUsageSummary = {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    cacheWriteTokens?: number;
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

/** DeepSeek 官方默认高峰星期（北京时间周一至周五，不含法定节假日判断）。 */
export const DEEPSEEK_PEAK_DAYS: number[] = [1, 2, 3, 4, 5];

/** DeepSeek 官方默认高峰时间段（09:00-12:00、14:00-18:00）。 */
export const DEEPSEEK_PEAK_WINDOWS: PeakTimeWindow[] = [
    { start: "09:00", end: "12:00" },
    { start: "14:00", end: "18:00" },
];

/** 创建空文本模型 Token 计费配置（免费）。 */
export function createTextBillingConfiguration(): TextBillingConfiguration {
    return {
        inputCreditsPerMillion: "0",
        outputCreditsPerMillion: "0",
        cachedInputCreditsPerMillion: null,
        cacheWriteCreditsPerMillion: null,
        storyBibleCapacity: null,
        offPeakPricing: null,
        maxContextWindowTokens: null,
        inputLengthTiers: null,
        textProtocol: null,
    };
}

/** 按 1K = 1,000 格式化上下文窗口或阶梯阈值（如 272000 -> "272K"，1000000 -> "1M"）。 */
export function formatContextWindowTokens(tokens: number | null | undefined): string {
    if (tokens === null || tokens === undefined) return "";
    const safe = Math.floor(Number(tokens));
    if (!Number.isFinite(safe) || safe <= 0) return "";
    if (safe >= 1_000_000) {
        const m = safe / 1_000_000;
        return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, "")}M`;
    }
    if (safe >= 1_000) {
        const k = safe / 1_000;
        return `${Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, "")}K`;
    }
    return String(safe);
}

/** 构造默认 DeepSeek 峰谷规则（空闲单价按当前高峰基准单价的 50% 预填）。 */
export function createDeepSeekOffPeakPricing(
    base?: TextBillingConfiguration | null,
): OffPeakPricingConfiguration {
    const baseInput = creditAmount(base?.inputCreditsPerMillion ?? 0);
    const baseOutput = creditAmount(base?.outputCreditsPerMillion ?? 0);
    const hasBaseCached =
        base?.cachedInputCreditsPerMillion !== null &&
        base?.cachedInputCreditsPerMillion !== undefined &&
        String(base.cachedInputCreditsPerMillion).trim() !== "";
    const hasBaseCacheWrite =
        base?.cacheWriteCreditsPerMillion !== null &&
        base?.cacheWriteCreditsPerMillion !== undefined &&
        String(base.cacheWriteCreditsPerMillion).trim() !== "";
    return {
        enabled: true,
        timezone: "Asia/Shanghai",
        peakDaysOfWeek: [...DEEPSEEK_PEAK_DAYS],
        peakWindows: DEEPSEEK_PEAK_WINDOWS.map((window) => ({ ...window })),
        inputCreditsPerMillion: baseInput.gt(0) ? creditText(baseInput.div(2)) : "0",
        outputCreditsPerMillion: baseOutput.gt(0) ? creditText(baseOutput.div(2)) : "0",
        cachedInputCreditsPerMillion: hasBaseCached
            ? creditText(creditAmount(base!.cachedInputCreditsPerMillion!).div(2))
            : null,
        cacheWriteCreditsPerMillion: hasBaseCacheWrite
            ? creditText(creditAmount(base!.cacheWriteCreditsPerMillion!).div(2))
            : null,
    };
}

/** 解析严格 HH:mm 格式的时间为当日分钟数；allowEndOfDay 为 true 时支持 24:00。 */
export function parsePeakTimeMinutes(value: string | null | undefined, allowEndOfDay = false): number | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    const match = /^(\d{2}):(\d{2})$/.exec(trimmed);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) {
        return null;
    }
    if (hour === 24) {
        return allowEndOfDay && minute === 0 ? 24 * 60 : null;
    }
    if (hour < 0 || hour > 23) return null;
    const total = hour * 60 + minute;
    if (allowEndOfDay && total <= 0) return null;
    return total;
}

function formatMinutesAsHHmm(totalMinutes: number): string {
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function normalizeOffPeakPricingConfiguration(
    raw: OffPeakPricingConfiguration | null | undefined,
): OffPeakPricingConfiguration | null {
    if (!raw || !raw.enabled) {
        return null;
    }
    const timezone = typeof raw.timezone === "string" && raw.timezone.trim()
        ? raw.timezone.trim()
        : "Asia/Shanghai";

    const daySet = new Set<number>();
    for (const day of raw.peakDaysOfWeek || []) {
        const numericDay = Number(day);
        if (Number.isInteger(numericDay) && numericDay >= 1 && numericDay <= 7) {
            daySet.add(numericDay);
        }
    }
    const peakDaysOfWeek = Array.from(daySet).sort((a, b) => a - b);

    const parsedWindows: Array<{ startMin: number; endMin: number; window: PeakTimeWindow }> = [];
    for (const window of raw.peakWindows || []) {
        const startMin = parsePeakTimeMinutes(window?.start, false);
        const endMin = parsePeakTimeMinutes(window?.end, true);
        if (startMin !== null && endMin !== null && endMin > startMin) {
            parsedWindows.push({
                startMin,
                endMin,
                window: {
                    start: formatMinutesAsHHmm(startMin),
                    end: formatMinutesAsHHmm(endMin),
                },
            });
        }
    }
    parsedWindows.sort((a, b) => (a.startMin - b.startMin) || (a.endMin - b.endMin));
    const seenWindows = new Set<string>();
    const peakWindows: PeakTimeWindow[] = [];
    for (const item of parsedWindows) {
        const key = `${item.window.start}-${item.window.end}`;
        if (!seenWindows.has(key)) {
            seenWindows.add(key);
            peakWindows.push(item.window);
        }
    }

    return {
        enabled: true,
        timezone,
        peakDaysOfWeek,
        peakWindows,
        inputCreditsPerMillion: creditText(raw.inputCreditsPerMillion ?? 0),
        outputCreditsPerMillion: creditText(raw.outputCreditsPerMillion ?? 0),
        cachedInputCreditsPerMillion:
            raw.cachedInputCreditsPerMillion !== null &&
            raw.cachedInputCreditsPerMillion !== undefined &&
            String(raw.cachedInputCreditsPerMillion).trim() !== ""
                ? creditText(raw.cachedInputCreditsPerMillion)
                : null,
        cacheWriteCreditsPerMillion:
            raw.cacheWriteCreditsPerMillion !== null &&
            raw.cacheWriteCreditsPerMillion !== undefined &&
            String(raw.cacheWriteCreditsPerMillion).trim() !== ""
                ? creditText(raw.cacheWriteCreditsPerMillion)
                : null,
    };
}

function normalizeInputLengthTiers(
    raw: InputLengthPricingTier[] | null | undefined,
    offPeakEnabled: boolean,
): InputLengthPricingTier[] | null {
    if (!raw?.length) {
        return null;
    }
    const sorted = [...raw]
        .filter((tier) => tier && Number.isFinite(Number(tier.minInputTokens)) && Number(tier.minInputTokens) > 0)
        .map((tier) => ({
            minInputTokens: Math.floor(Number(tier.minInputTokens)),
            inputCreditsPerMillion: creditText(tier.inputCreditsPerMillion ?? 0),
            outputCreditsPerMillion: creditText(tier.outputCreditsPerMillion ?? 0),
            cachedInputCreditsPerMillion: normalizeNullableRate(tier.cachedInputCreditsPerMillion),
            cacheWriteCreditsPerMillion: normalizeNullableRate(tier.cacheWriteCreditsPerMillion),
            offPeakInputCreditsPerMillion: offPeakEnabled ? normalizeNullableRate(tier.offPeakInputCreditsPerMillion) : null,
            offPeakOutputCreditsPerMillion: offPeakEnabled ? normalizeNullableRate(tier.offPeakOutputCreditsPerMillion) : null,
            offPeakCachedInputCreditsPerMillion: offPeakEnabled ? normalizeNullableRate(tier.offPeakCachedInputCreditsPerMillion) : null,
            offPeakCacheWriteCreditsPerMillion: offPeakEnabled ? normalizeNullableRate(tier.offPeakCacheWriteCreditsPerMillion) : null,
        }))
        .sort((a, b) => a.minInputTokens - b.minInputTokens);
    const deduped: InputLengthPricingTier[] = [];
    const seen = new Set<number>();
    for (const tier of sorted) {
        if (seen.has(tier.minInputTokens)) continue;
        seen.add(tier.minInputTokens);
        deduped.push(tier);
    }
    return deduped.length ? deduped : null;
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
    const offPeakPricing = normalizeOffPeakPricingConfiguration(configuration.offPeakPricing);
    const maxContextWindowTokens =
        configuration.maxContextWindowTokens != null && Number(configuration.maxContextWindowTokens) > 0
            ? Math.floor(Number(configuration.maxContextWindowTokens))
            : null;
    const normalizedProtocol =
        configuration.textProtocol === "responses" || configuration.textProtocol === "chatCompletions"
            ? configuration.textProtocol
            : null;
    return {
        inputCreditsPerMillion: creditText(configuration.inputCreditsPerMillion ?? 0),
        outputCreditsPerMillion: creditText(configuration.outputCreditsPerMillion ?? 0),
        cachedInputCreditsPerMillion: normalizeNullableRate(configuration.cachedInputCreditsPerMillion),
        cacheWriteCreditsPerMillion: normalizeNullableRate(configuration.cacheWriteCreditsPerMillion),
        storyBibleCapacity: normalizedCapacity,
        offPeakPricing,
        maxContextWindowTokens,
        inputLengthTiers: normalizeInputLengthTiers(configuration.inputLengthTiers, Boolean(offPeakPricing?.enabled)),
        textProtocol: normalizedProtocol,
    };
}

const WEEKDAY_TO_ISO: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
};

function resolveZonedDayAndMinute(now: Date, timeZone: string): { dayOfWeek: number; minuteOfDay: number } {
    const safeZone = timeZone?.trim() || "Asia/Shanghai";
    let formatter: Intl.DateTimeFormat;
    try {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: safeZone,
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        });
    } catch {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: "Asia/Shanghai",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        });
    }
    const parts = formatter.formatToParts(now);
    const weekdayPart = parts.find((part) => part.type === "weekday")?.value || "Mon";
    const rawHour = Number(parts.find((part) => part.type === "hour")?.value || 0);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
    return {
        dayOfWeek: WEEKDAY_TO_ISO[weekdayPart] ?? 1,
        minuteOfDay: hour * 60 + minute,
    };
}

function isPeakAtDate(offPeak: OffPeakPricingConfiguration, now: Date): boolean {
    if (!offPeak.enabled || !offPeak.peakDaysOfWeek?.length || !offPeak.peakWindows?.length) {
        return false;
    }
    const { dayOfWeek, minuteOfDay } = resolveZonedDayAndMinute(now, offPeak.timezone);
    if (!offPeak.peakDaysOfWeek.includes(dayOfWeek)) {
        return false;
    }
    return offPeak.peakWindows.some((window) => {
        const startMin = parsePeakTimeMinutes(window?.start, false);
        const endMin = parsePeakTimeMinutes(window?.end, true);
        return startMin !== null && endMin !== null && endMin > startMin
            && minuteOfDay >= startMin && minuteOfDay < endMin;
    });
}

function normalizeNullableRate(value: CreditAmount | null | undefined): CreditAmount | null {
    if (value === null || value === undefined || String(value).trim() === "") {
        return null;
    }
    return creditText(value);
}

function matchInputLengthTier(
    tiers: InputLengthPricingTier[] | null | undefined,
    inputTokens: number,
): InputLengthPricingTier | null {
    if (!tiers?.length || !Number.isFinite(inputTokens) || inputTokens <= 0) {
        return null;
    }
    let best: InputLengthPricingTier | null = null;
    for (const tier of tiers) {
        if (!tier || !Number.isFinite(Number(tier.minInputTokens)) || Number(tier.minInputTokens) <= 0) {
            continue;
        }
        if (inputTokens > tier.minInputTokens && (!best || tier.minInputTokens > best.minInputTokens)) {
            best = tier;
        }
    }
    return best;
}

/** 按给定时刻与输入长度解析文本模型当前生效的计费时段与四项单价。 */
export function resolveActiveTextBillingRate(
    billing: TextBillingConfiguration | null | undefined,
    now: Date = new Date(),
    inputTokens = 0,
): ResolvedTextBillingRate {
    const offPeak = billing?.offPeakPricing;
    const period: TextBillingPeriod = !offPeak?.enabled
        ? "standard"
        : isPeakAtDate(offPeak, now)
            ? "peak"
            : "off_peak";

    const matchedTier = matchInputLengthTier(billing?.inputLengthTiers, inputTokens);
    if (matchedTier) {
        const tierInput = creditText(matchedTier.inputCreditsPerMillion ?? 0);
        const tierOutput = creditText(matchedTier.outputCreditsPerMillion ?? 0);
        const tierCached = normalizeNullableRate(matchedTier.cachedInputCreditsPerMillion);
        const tierCacheWrite = normalizeNullableRate(matchedTier.cacheWriteCreditsPerMillion);
        if (period === "off_peak") {
            const offPeakIn = normalizeNullableRate(matchedTier.offPeakInputCreditsPerMillion);
            const offPeakOut = normalizeNullableRate(matchedTier.offPeakOutputCreditsPerMillion);
            const offPeakCached = normalizeNullableRate(matchedTier.offPeakCachedInputCreditsPerMillion);
            const offPeakWrite = normalizeNullableRate(matchedTier.offPeakCacheWriteCreditsPerMillion);
            return {
                period,
                inputCreditsPerMillion: offPeakIn ?? tierInput,
                outputCreditsPerMillion: offPeakOut ?? tierOutput,
                cachedInputCreditsPerMillion: offPeakCached ?? (offPeakIn !== null ? offPeakIn : tierCached),
                cacheWriteCreditsPerMillion: offPeakWrite ?? tierCacheWrite,
                matchedMinInputTokens: matchedTier.minInputTokens,
            };
        }
        return {
            period,
            inputCreditsPerMillion: tierInput,
            outputCreditsPerMillion: tierOutput,
            cachedInputCreditsPerMillion: tierCached,
            cacheWriteCreditsPerMillion: tierCacheWrite,
            matchedMinInputTokens: matchedTier.minInputTokens,
        };
    }

    const baseInput = creditText(billing?.inputCreditsPerMillion ?? 0);
    const baseOutput = creditText(billing?.outputCreditsPerMillion ?? 0);
    const baseCached = normalizeNullableRate(billing?.cachedInputCreditsPerMillion);
    const baseCacheWrite = normalizeNullableRate(billing?.cacheWriteCreditsPerMillion);
    if (period === "off_peak" && offPeak) {
        return {
            period: "off_peak",
            inputCreditsPerMillion: creditText(offPeak.inputCreditsPerMillion ?? 0),
            outputCreditsPerMillion: creditText(offPeak.outputCreditsPerMillion ?? 0),
            cachedInputCreditsPerMillion: normalizeNullableRate(offPeak.cachedInputCreditsPerMillion),
            cacheWriteCreditsPerMillion: normalizeNullableRate(offPeak.cacheWriteCreditsPerMillion),
            matchedMinInputTokens: null,
        };
    }
    return {
        period,
        inputCreditsPerMillion: baseInput,
        outputCreditsPerMillion: baseOutput,
        cachedInputCreditsPerMillion: baseCached,
        cacheWriteCreditsPerMillion: baseCacheWrite,
        matchedMinInputTokens: null,
    };
}

function hasPositiveRateValues(rate: {
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    cacheWriteCreditsPerMillion?: CreditAmount | null;
}): boolean {
    return (
        creditAmount(rate.inputCreditsPerMillion || 0).greaterThan(0) ||
        creditAmount(rate.outputCreditsPerMillion || 0).greaterThan(0) ||
        (rate.cachedInputCreditsPerMillion !== null &&
            rate.cachedInputCreditsPerMillion !== undefined &&
            String(rate.cachedInputCreditsPerMillion).trim() !== "" &&
            creditAmount(rate.cachedInputCreditsPerMillion).greaterThan(0)) ||
        (rate.cacheWriteCreditsPerMillion !== null &&
            rate.cacheWriteCreditsPerMillion !== undefined &&
            String(rate.cacheWriteCreditsPerMillion).trim() !== "" &&
            creditAmount(rate.cacheWriteCreditsPerMillion).greaterThan(0))
    );
}

/** 判断文本模型是否配置了任何正数 Token 单价（含启用中的空闲时段单价与输入长度阶梯单价）。 */
export function hasPositiveTextBillingRate(
    billing: TextBillingConfiguration | null | undefined,
): boolean {
    if (!billing) return false;
    if (hasPositiveRateValues(billing)) return true;
    const offPeakEnabled = Boolean(billing.offPeakPricing?.enabled);
    if (offPeakEnabled && hasPositiveRateValues(billing.offPeakPricing!)) return true;
    return Boolean(
        billing.inputLengthTiers?.some((tier) =>
            hasPositiveRateValues(tier) ||
            (offPeakEnabled && hasPositiveRateValues({
                inputCreditsPerMillion: tier.offPeakInputCreditsPerMillion ?? tier.inputCreditsPerMillion,
                outputCreditsPerMillion: tier.offPeakOutputCreditsPerMillion ?? tier.outputCreditsPerMillion,
                cachedInputCreditsPerMillion: tier.offPeakCachedInputCreditsPerMillion ?? tier.cachedInputCreditsPerMillion,
                cacheWriteCreditsPerMillion: tier.offPeakCacheWriteCreditsPerMillion ?? tier.cacheWriteCreditsPerMillion,
            })),
        ),
    );
}

/** 判断文本模型在给定时刻是否存在正数 Token 单价（与服务端 hasPositiveRateAt 保持一致）。 */
export function isTextBillingPositiveAt(
    billing: TextBillingConfiguration | null | undefined,
    now: Date = new Date(),
): boolean {
    if (!billing) return false;
    const baseRates = resolveActiveTextBillingRate(billing, now, 0);
    if (hasPositiveRateValues(baseRates)) return true;
    const isOffPeak = baseRates.period === "off_peak";
    return Boolean(
        billing.inputLengthTiers?.some((tier) => {
            if (!tier) return false;
            return isOffPeak
                ? hasPositiveRateValues({
                    inputCreditsPerMillion: tier.offPeakInputCreditsPerMillion ?? tier.inputCreditsPerMillion,
                    outputCreditsPerMillion: tier.offPeakOutputCreditsPerMillion ?? tier.outputCreditsPerMillion,
                    cachedInputCreditsPerMillion: tier.offPeakCachedInputCreditsPerMillion ?? tier.cachedInputCreditsPerMillion,
                    cacheWriteCreditsPerMillion: tier.offPeakCacheWriteCreditsPerMillion ?? tier.cacheWriteCreditsPerMillion,
                })
                : hasPositiveRateValues(tier);
        }),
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

/** 格式化分时段规则摘要（供模型选择器提示与后台实时预览使用）。 */
export function formatOffPeakScheduleSummary(
    offPeak: OffPeakPricingConfiguration | null | undefined,
): string {
    if (!offPeak?.enabled) return "";
    const tzLabel = offPeak.timezone === "Asia/Shanghai" ? "北京时间" : (offPeak.timezone || "Asia/Shanghai");
    const dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    const days = [...new Set((offPeak.peakDaysOfWeek || []).filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b);
    let daysText = "无高峰日";
    if (days.length === 7) {
        daysText = "每天";
    } else if (days.length === 5 && days.every((d, i) => d === i + 1)) {
        daysText = "周一至周五";
    } else if (days.length > 0) {
        daysText = days.map((d) => dayNames[d - 1]).join("、");
    }
    const windowsText = (offPeak.peakWindows || [])
        .filter((w) => w?.start && w?.end)
        .map((w) => `${w.start}-${w.end}`)
        .join("、");
    if (!days.length || !windowsText) {
        return `${tzLabel} 全天空闲`;
    }
    return `${tzLabel} ${daysText} ${windowsText} 高峰，其余空闲`;
}

function formatRateNumbers(resolved: {
    inputCreditsPerMillion: CreditAmount;
    outputCreditsPerMillion: CreditAmount;
    cachedInputCreditsPerMillion?: CreditAmount | null;
    cacheWriteCreditsPerMillion?: CreditAmount | null;
}): string {
    const inputText = creditText(resolved.inputCreditsPerMillion || 0);
    const outputText = creditText(resolved.outputCreditsPerMillion || 0);
    const cachedText =
        resolved.cachedInputCreditsPerMillion !== null &&
        resolved.cachedInputCreditsPerMillion !== undefined &&
        String(resolved.cachedInputCreditsPerMillion).trim() !== ""
            ? ` · 缓存 ${creditText(resolved.cachedInputCreditsPerMillion)}`
            : "";
    const cacheWriteText =
        resolved.cacheWriteCreditsPerMillion !== null &&
        resolved.cacheWriteCreditsPerMillion !== undefined &&
        String(resolved.cacheWriteCreditsPerMillion).trim() !== ""
            ? ` · 缓存写入 ${creditText(resolved.cacheWriteCreditsPerMillion)}`
            : "";
    return `输入 ${inputText} / 输出 ${outputText}${cachedText}${cacheWriteText}`;
}

/** 格式化按输入长度阶梯单价摘要（如 ">272K：输入 4 / 输出 30"）。 */
export function formatInputLengthTiersSummary(
    billing: TextBillingConfiguration | null | undefined,
    now: Date = new Date(),
): string {
    const tiers = (billing?.inputLengthTiers || [])
        .filter((tier) => tier && Number(tier.minInputTokens) > 0)
        .sort((a, b) => a.minInputTokens - b.minInputTokens);
    if (!tiers.length) return "";
    return tiers
        .map((tier) => {
            const active = resolveActiveTextBillingRate(billing, now, tier.minInputTokens + 1);
            const rateText = hasPositiveRateValues(active) ? formatRateNumbers(active) : "免费";
            return `>${formatContextWindowTokens(tier.minInputTokens)}：${rateText}`;
        })
        .join("；");
}

/** 格式化每百万 Token 积分单价展示文案（支持高峰/空闲分时段前缀及输入长度阶梯）。 */
export function formatTextBillingRate(
    billing: TextBillingConfiguration | null | undefined,
    now: Date = new Date(),
): string {
    if (!billing) {
        return "免费";
    }
    const tiers = (billing.inputLengthTiers || [])
        .filter((tier) => tier && Number(tier.minInputTokens) > 0)
        .sort((a, b) => a.minInputTokens - b.minInputTokens);
    const resolved = resolveActiveTextBillingRate(billing, now, 0);
    const prefix = resolved.period === "peak" ? "高峰 · " : resolved.period === "off_peak" ? "空闲 · " : "";
    if (!tiers.length) {
        if (!hasPositiveRateValues(resolved)) {
            return `${prefix}免费`;
        }
        return `${prefix}${formatRateNumbers(resolved)} 积分 / 100万 Token`;
    }
    if (!hasPositiveTextBillingRate(billing)) {
        return `${prefix}免费`;
    }
    const baseLabel = `≤${formatContextWindowTokens(tiers[0].minInputTokens)} ${hasPositiveRateValues(resolved) ? formatRateNumbers(resolved) : "免费"}`;
    const tierSummary = formatInputLengthTiersSummary(billing, now);
    return `${prefix}${baseLabel}；${tierSummary} 积分 / 100万 Token`;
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
