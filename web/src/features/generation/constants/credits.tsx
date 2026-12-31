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
 * 渲染统一的积分消耗内容。
 *
 * @param creditCost 本次操作消耗的积分
 * @param className 自定义样式类名
 * @param props span 元素属性
 * @return 积分图标与数值
 */
export function CreditCostDisplay({ creditCost, className, ...props }: ComponentProps<"span"> & { creditCost: CreditAmount }) {
    const translate = useTranslation();
    const formattedCreditCost = creditCost.toLocaleString(currentLanguageTag());
    const description = translate("generation.costsCredits", { value0: formattedCreditCost });
    return (
        <span {...props} className={`inline-flex items-center gap-1 tabular-nums ${className ?? ""}`}>
            <Tooltip title={description}>
                <CreditSymbol className="cursor-help" aria-label={description} />
            </Tooltip>
            {formattedCreditCost}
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
