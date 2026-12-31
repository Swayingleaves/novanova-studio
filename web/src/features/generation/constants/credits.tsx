"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { normalizeChargedCredits } from "@/features/generation/lib/result-credits";

import { currentLanguageTag } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import type { ComponentProps } from "react";
import { Zap } from "lucide-react";
import { Tooltip } from "antd";

export { requestCreditCost } from "./credit-calculation";
export type { CreditCostOptions, ModelCreditCost } from "./credit-calculation";

/**
 * 渲染积分符号（闪电图标）。
 *
 * @param props span 元素属性
 * @return 渲染结果
 */
export function CreditSymbol({ className, ...props }: ComponentProps<"span">) {
    return (
        <span {...props} className={`inline-flex items-center justify-center ${className ?? ""}`}>
            <Zap className="size-[1em] fill-current" strokeWidth={2.4} />
        </span>
    );
}

/**
 * 格式化多退少补模型的预扣结算悬停说明。
 *
 * @param creditCost 提交时预扣的积分数量
 * @return 面向用户的中文规则说明
 */
export function formatActualCostSettlementTooltip(creditCost: CreditAmount): string {
    const formatted = creditCost.toLocaleString(currentLanguageTag());
    return `提交时预扣 ${formatted} 积分，任务完成后按实际费用多退少补；若未返回实扣费用则按预扣结算。`;
}

/**
 * 渲染统一的积分消耗内容。
 *
 * @param creditCost 本次操作消耗或预扣的积分
 * @param actualCostSettlement 是否按实际费用多退少补结算
 * @param hideTooltip 是否隐藏内层 Tooltip（外层按钮已统一提供 Tooltip 时避免双层提示）
 * @param className 自定义样式类名
 * @param props span 元素属性
 * @return 积分图标与数值
 */
export function CreditCostDisplay({
    creditCost,
    actualCostSettlement = false,
    hideTooltip = false,
    className,
    ...props
}: ComponentProps<"span"> & {
    creditCost: CreditAmount;
    actualCostSettlement?: boolean;
    hideTooltip?: boolean;
}) {
    const translate = useTranslation();
    const formattedCreditCost = creditCost.toLocaleString(currentLanguageTag());
    const description = actualCostSettlement
        ? formatActualCostSettlementTooltip(creditCost)
        : translate("generation.costsCredits", { value0: formattedCreditCost });
    const displayText = actualCostSettlement ? `预扣 ${formattedCreditCost}` : formattedCreditCost;
    if (actualCostSettlement && !hideTooltip) {
        return (
            <Tooltip title={description}>
                <span {...props} className={`inline-flex cursor-help items-center gap-1 whitespace-nowrap tabular-nums ${className ?? ""}`} aria-label={description}>
                    <CreditSymbol aria-hidden="true" />
                    {displayText}
                </span>
            </Tooltip>
        );
    }
    return (
        <span {...props} className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${className ?? ""}`}>
            {hideTooltip ? (
                <CreditSymbol aria-hidden="true" />
            ) : (
                <Tooltip title={description}>
                    <CreditSymbol className="cursor-help" aria-label={description} />
                </Tooltip>
            )}
            {displayText}
        </span>
    );
}

/**
 * 渲染单条生成结果的实际消耗积分徽章；历史记录未记录扣费时不展示。
 *
 * @param chargedCredits 本次结果实际消耗积分
 * @param imagePassCovered 是否由生图畅享卡抵扣
 * @param className 自定义样式类名
 * @return 积分徽章节点或 null
 */
export function ResultCreditCostBadge({
    chargedCredits,
    imagePassCovered,
    className,
}: {
    chargedCredits?: CreditAmount | null;
    imagePassCovered?: boolean;
    className?: string;
}) {
    const translate = useTranslation();
    const normalized = normalizeChargedCredits(chargedCredits);
    if (normalized === undefined) return null;
    const tooltip = imagePassCovered
        ? translate("generation.resultCoveredByImagePassTooltip")
        : translate("generation.resultConsumedCreditsTooltip", { value0: normalized });
    return (
        <Tooltip title={tooltip}>
            <span
                data-testid="result-credit-cost"
                className={`inline-flex items-center gap-1 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums text-[var(--studio-text)] ${className ?? ""}`}
            >
                <CreditSymbol className="text-[var(--studio-action)]" />
                <span>{translate("generation.resultConsumedCredits", { value0: normalized })}</span>
            </span>
        </Tooltip>
    );
}
