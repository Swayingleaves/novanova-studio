"use client";

import { Tooltip } from "antd";
import { Coins } from "lucide-react";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { formatTokenCount, formatTokenUsageCompact, type TokenUsageSummary } from "@/shared/lib/token-billing";
import { cn } from "@/shared/lib/utils";

type TokenUsageBadgeProps = {
    usage?: TokenUsageSummary | null;
    className?: string;
};

/** 展示单轮对话、草稿或任务的实扣积分与 Token 消耗明细。 */
export function TokenUsageBadge({ usage, className }: TokenUsageBadgeProps) {
    if (!usage || (usage.callCount <= 0 && usage.totalTokens <= 0 && creditAmount(usage.consumedCredits || 0).lte(0))) {
        return null;
    }

    const compactText = formatTokenUsageCompact(usage);
    const credits = creditAmount(usage.consumedCredits || 0);
    const tooltipContent = (
        <div className="space-y-1 text-xs leading-5">
            <div>输入：{formatTokenCount(usage.inputTokens)} tokens</div>
            <div>输出：{formatTokenCount(usage.outputTokens)} tokens</div>
            {usage.cachedTokens > 0 ? <div>缓存命中：{formatTokenCount(usage.cachedTokens)} tokens</div> : null}
            {(usage.cacheWriteTokens ?? 0) > 0 ? <div>缓存写入：{formatTokenCount(usage.cacheWriteTokens)} tokens</div> : null}
            <div>调用次数：{usage.callCount} 次</div>
            <div>实际扣费：{credits.greaterThan(0) ? `${creditText(credits)} 积分` : "免费"}</div>
            {usage.estimated ? <div className="opacity-80">上游未返回用量，已按字符数估算</div> : null}
        </div>
    );

    return (
        <Tooltip title={tooltipContent}>
            <span
                className={cn(
                    "inline-flex items-center gap-1 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--studio-muted)] select-none",
                    className,
                )}
            >
                <Coins className="size-3 shrink-0" />
                <span>{compactText}</span>
            </span>
        </Tooltip>
    );
}
