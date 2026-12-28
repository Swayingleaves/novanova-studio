import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { currentLanguageTag } from "@/features/locale/translate";

import { translateMessage as translate } from "@/features/locale/translate";
import { AudioLines, CalendarCheck, Cloud, Coins, Gift, Image as ImageIcon, MessageSquareText, RotateCcw, ShoppingCart, Sparkles, TimerOff, UserCog, UserPlus, Video } from "lucide-react";

import type { ServerGenerationSource, ServerGenerationTaskType } from "@/services/api/server-ai-task";
import type { ServerCreditDirection, ServerCreditDistributionItem, ServerCreditSource, ServerCreditTransactionType, ServerUserCreditTransaction } from "@/services/api/server-credits";

export const CREDIT_TRANSACTION_PAGE_SIZE = 20;

/** 积分明细方向筛选选项。 */
/** 按调用方语言生成显示文案，业务值保持不变。 */
export const createCreditDirectionOptions = (translator: typeof translate = translate): { label: string; value: "all" | ServerCreditDirection }[] => [
    {
        get label() {
            return translator("credits.all");
        },
        value: "all",
    },
    {
        get label() {
            return translator("credits.add");
        },
        value: "add",
    },
    {
        get label() {
            return translator("credits.usage");
        },
        value: "spend",
    },
];

export const CREDIT_DIRECTION_OPTIONS = createCreditDirectionOptions();

/** 积分明细来源筛选选项。 */
/** 按调用方语言生成显示文案，业务值保持不变。 */
export const createCreditSourceOptions = (translator: typeof translate = translate): { label: string; value: "all" | ServerCreditSource }[] => [
    {
        get label() {
            return translator("credits.allSources");
        },
        value: "all",
    },
    {
        get label() {
            return translator("storage.permanentExpansion");
        },
        value: "storage_purchase",
    },
    {
        get label() {
            return translator("storage.storageAdjustment");
        },
        value: "storage_adjustment",
    },
    {
        get label() {
            return translator("storage.historicalMonthlyStorage");
        },
        value: "storage_charge",
    },
    {
        get label() {
            return translator("credits.imageGeneration");
        },
        value: "image",
    },
    {
        get label() {
            return translator("credits.videoGeneration");
        },
        value: "video",
    },
    {
        get label() {
            return translator("credits.audioGeneration");
        },
        value: "audio",
    },
    {
        get label() {
            return translator("credits.textGeneration");
        },
        value: "text",
    },
    {
        get label() {
            return translator("credits.redeemCode");
        },
        value: "card_redeem",
    },
    {
        get label() {
            return translator("credits.adminAdjustment");
        },
        value: "admin_adjustment",
    },
    {
        get label() {
            return translator("credits.taskRefund");
        },
        value: "task_refund",
    },
    {
        get label() {
            return translator("credits.initialGrant");
        },
        value: "initial_grant",
    },
    {
        get label() {
            return translator("credits.referralReward");
        },
        value: "invitation_reward",
    },
    {
        get label() {
            return translator("credits.dailyCheckIn");
        },
        value: "daily_check_in",
    },
    {
        get label() {
            return translator("credits.creditExpiration");
        },
        value: "credit_expired",
    },
    {
        get label() {
            return translator("credits.creditPurchase");
        },
        value: "credit_purchase",
    },
    {
        get label() {
            return translator("credits.firstPurchaseBonusTitle");
        },
        value: "first_purchase_bonus",
    },
];

export const CREDIT_SOURCE_OPTIONS = createCreditSourceOptions();

type ChartDataItem = {
    name: string;
    value: number;
};

/**
 * 将后端任务类型转换为中文文案。
 *
 * @param generationType 图片、视频、音频或文本任务类型
 * @return 中文任务类型文案
 */
export function generationTypeLabel(generationType: ServerGenerationTaskType) {
    if (generationType === "video") return translate("credits.videoGeneration");
    if (generationType === "audio") return translate("credits.audioGeneration");
    if (generationType === "text") return translate("credits.textGeneration");
    return translate("credits.imageGeneration");
}

/**
 * 获取积分流水类型对应的展示图标。
 *
 * @param transaction 积分流水记录
 * @return 对应的 lucide 图标组件
 */
export function creditTransactionIcon(transaction: Pick<ServerUserCreditTransaction, "transactionType" | "generationType">) {
    if (transaction.transactionType === "token_charge") return MessageSquareText;
    if (transaction.transactionType === "task_charge" || transaction.transactionType === "task_requery_charge") {
        if (transaction.generationType === "video") return Video;
        if (transaction.generationType === "audio") return AudioLines;
        if (transaction.generationType === "text") return MessageSquareText;
        return ImageIcon;
    }
    if (transaction.transactionType === "task_refund") return RotateCcw;
    if (transaction.transactionType === "card_redeem") return Coins;
    if (transaction.transactionType === "storage_purchase" || transaction.transactionType === "storage_adjustment" || transaction.transactionType === "storage_charge") return Cloud;
    if (transaction.transactionType === "admin_adjustment") return UserCog;
    if (transaction.transactionType === "invitation_reward") return UserPlus;
    if (transaction.transactionType === "daily_check_in") return CalendarCheck;
    if (transaction.transactionType === "credit_expired") return TimerOff;
    if (transaction.transactionType === "credit_purchase") return ShoppingCart;
    if (transaction.transactionType === "first_purchase_bonus") return Sparkles;
    return Gift;
}

/**
 * 将积分流水类型转换为中文文案。
 *
 * @param transactionType 积分流水类型
 * @return 中文流水类型文案
 */
export function creditTransactionTypeLabel(transactionType: ServerCreditTransactionType | null | undefined) {
    if (transactionType === "storage_purchase") return translate("storage.permanentExpansion");
    if (transactionType === "storage_adjustment") return translate("storage.storageAdjustment");
    if (transactionType === "storage_charge") return translate("storage.historicalMonthlyStorage");
    if (transactionType === "task_requery_charge") return translate("credits.taskRequeryCharge");
    if (transactionType === "task_charge") return translate("credits.taskCharge");
    if (transactionType === "token_charge") return translate("credits.tokenCharge");
    if (transactionType === "task_refund") return translate("credits.taskRefund");
    if (transactionType === "admin_adjustment") return translate("credits.adminAdjustment");
    if (transactionType === "card_redeem") return translate("credits.redeemCode");
    if (transactionType === "initial_grant") return translate("credits.initialGrant");
    if (transactionType === "invitation_reward") return translate("credits.referralReward");
    if (transactionType === "daily_check_in") return translate("credits.dailyCheckIn");
    if (transactionType === "credit_expired") return translate("credits.creditExpiration");
    if (transactionType === "credit_purchase") return translate("credits.creditPurchase");
    if (transactionType === "first_purchase_bonus") return translate("credits.firstPurchaseBonusTitle");
    return translate("credits.unknownType");
}

/**
 * 格式化带符号的积分变动。
 *
 * @param changeAmount 有符号积分变动，正数增加、负数消耗，可为空
 * @return 带符号千分位文本，如 +1,000 / -500
 */
export function formatCreditChange(changeAmount: CreditAmount | null | undefined) {
    const amount = changeAmount ?? 0;
    return (creditAmount(amount).greaterThan(0) ? "+" : "") + formatCredits(amount);
}

/** 同步业务操作流水的原因格式：业务名称 + 扣费或退款 + 服务端对账用的内部操作标识。 */
const OPERATION_REASON_PATTERN = /^(.+?)(?:扣费|退款)（操作ID：[^）]*）$/;

/**
 * 去掉业务操作流水原因里的内部操作标识。
 *
 * @param reason 流水原因，可为空
 * @return 面向用户展示的业务名称，格式不匹配时原样返回
 */
function operationReasonLabel(reason: string | null | undefined) {
    const text = (reason ?? "").trim();
    const matched = OPERATION_REASON_PATTERN.exec(text);
    return matched ? matched[1].trim() : text;
}

/**
 * 组装积分明细详情文案：任务流水显示生成类型与模型，其余显示变动原因。
 *
 * <p>漫剧生成最终提示词等同步业务操作没有生成任务记录，类型与模型都为空，只能回退用流水原因说明这笔记账。</p>
 *
 * @param transactionType 积分流水类型
 * @param generationType 生成任务类型，非任务流水为 null
 * @param model 模型展示名，非任务流水为 null
 * @param reason 变动原因
 * @return 详情文案
 */
export function creditTransactionDetail(
    transactionType: ServerCreditTransactionType,
    generationType: ServerGenerationTaskType | null,
    model: string | null,
    reason: string | null | undefined,
    tokenMeta?: Pick<ServerUserCreditTransaction, "inputTokens" | "outputTokens" | "cachedTokens" | "cacheWriteTokens" | "tokenEstimated" | "generationSource">,
) {
    if (transactionType === "token_charge") {
        const typeLabel = generationTypeLabel(generationType ?? "text");
        const sourcePart = tokenMeta?.generationSource ? generationSourceLabel(tokenMeta.generationSource) : "";
        const header = [typeLabel, sourcePart, model].filter(Boolean).join(" · ");
        const hasTokens = tokenMeta?.inputTokens != null || tokenMeta?.outputTokens != null;
        if (!hasTokens) return header || operationReasonLabel(reason);
        const tokenParts: string[] = [];
        const callMatch = typeof reason === "string" ? /共\s*(\d+)\s*次调用/.exec(reason) : null;
        if (callMatch && Number(callMatch[1]) > 1) {
            tokenParts.push(`共 ${Number(callMatch[1]).toLocaleString("zh-CN")} 次调用`);
        }
        tokenParts.push(
            `输入 ${Number(tokenMeta?.inputTokens || 0).toLocaleString("zh-CN")}`,
            `输出 ${Number(tokenMeta?.outputTokens || 0).toLocaleString("zh-CN")}`,
        );
        if ((tokenMeta?.cachedTokens ?? 0) > 0) {
            tokenParts.push(`缓存 ${Number(tokenMeta?.cachedTokens || 0).toLocaleString("zh-CN")}`);
        }
        if ((tokenMeta?.cacheWriteTokens ?? 0) > 0) {
            tokenParts.push(`缓存写入 ${Number(tokenMeta?.cacheWriteTokens || 0).toLocaleString("zh-CN")}`);
        }
        const suffix = tokenMeta?.tokenEstimated ? " · 估算" : "";
        return `${header}（${tokenParts.join(" / ")}${suffix}）`;
    }
    if (transactionType === "task_charge" || transactionType === "task_requery_charge" || transactionType === "task_refund") {
        const typeLabel = generationType ? generationTypeLabel(generationType) : "";
        const detail = model ? `${typeLabel} · ${model}` : typeLabel;
        return detail || operationReasonLabel(reason);
    }
    return reason ?? "";
}

/**
 * 将生成来源转换为中文文案。
 *
 * @param generationSource 生成来源，可为空
 * @return 中文生成来源文案
 */
export function generationSourceLabel(generationSource: ServerGenerationSource | null | undefined) {
    if (generationSource === "ecommerce") return translate("common.ecommerce");
    if (generationSource === "viralClone") return translate("common.viralClone");
    if (generationSource === "imagePage") return translate("credits.imageCreation");
    if (generationSource === "videoPage") return translate("credits.videoCreation");
    if (generationSource === "canvas") return translate("credits.infiniteCanvas");
    if (generationSource === "storyboard") return translate("credits.storyboardScript");
    if (generationSource === "script") return translate("credits.scriptCreation");
    if (generationSource === "comicDrama" || generationSource === "drama") return translate("credits.comicDramaCreation");
    if (generationSource === "mcpPlugin") return translate("common.agentPlugin");
    return translate("credits.notRecorded");
}

/**
 * 规范化图片、视频与文本 / Agent 消耗分布，保证图表顺序稳定。
 *
 * @param items 后端任务类型消耗分布
 * @return 可直接用于图表的非零数据
 */
export function normalizeGenerationDistribution(items: ServerCreditDistributionItem[]): ChartDataItem[] {
    const consumedCreditsByType = new Map(items.map((item) => [item.name, item.consumedCredits]));
    return [
        { name: translate("credits.imageGeneration"), value: Number(consumedCreditsByType.get("image") || 0) },
        { name: translate("credits.videoGeneration"), value: Number(consumedCreditsByType.get("video") || 0) },
        { name: translate("credits.audioGeneration"), value: Number(consumedCreditsByType.get("audio") || 0) },
        { name: translate("credits.textGeneration"), value: Number(consumedCreditsByType.get("text") || 0) },
    ].filter((item) => creditAmount(item.value).greaterThan(0));
}

/**
 * 将模型分布转换为图表数据。
 *
 * @param items 后端模型消耗分布
 * @return 可直接用于图表的数据
 */
export function normalizeModelDistribution(items: ServerCreditDistributionItem[]): ChartDataItem[] {
    return items.filter((item) => creditAmount(item.consumedCredits).greaterThan(0)).map((item) => ({ name: item.name, value: Number(item.consumedCredits) }));
}

/**
 * 格式化积分数值。
 *
 * @param credits 积分数量
 * @return 带千分位的积分文本
 */
export function formatCredits(credits: CreditAmount | null | undefined) {
    const [integer, fraction = ""] = creditText(credits ?? 0).split(".");
    const formatter = new Intl.NumberFormat(currentLanguageTag(), {
        minimumFractionDigits: fraction.length,
        maximumFractionDigits: fraction.length,
    });
    return formatter.formatToParts(integer === "-0" ? -0 : BigInt(integer))
        .map((part) => part.type === "fraction" ? fraction : part.value).join("");
}

/**
 * 格式化扣费时间。
 *
 * @param createdAt 服务端扣费时间
 * @return 上海时区的中文时间文本
 */
export function formatCreditTime(createdAt: string) {
    return new Intl.DateTimeFormat(currentLanguageTag(), {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).format(new Date(createdAt));
}
