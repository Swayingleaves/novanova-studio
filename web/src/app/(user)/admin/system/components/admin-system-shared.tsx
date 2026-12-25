"use client";

import { creditAmount } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Empty, Skeleton, Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import { type SkillReviewStatus } from "@/services/api/server-content";
import { type ServerAdminCreditTransaction } from "@/services/api/server-credits";
import { AdminUserLabel } from "./admin-user-label";
import type { SkillMode, SkillType } from "@/services/api/server-content";
import { creditTransactionDetail, creditTransactionIcon, creditTransactionTypeLabel, formatCreditChange, formatCredits, formatCreditTime } from "@/app/(user)/credits/credit-page-utils";
import { useCopyText } from "@/shared/hooks/use-copy-text";

export const PAGE_SIZE = 20;

export const CreditChart = dynamic(() => import("@/app/(user)/credits/components/credit-chart").then((module) => module.CreditChart), {
    ssr: false,
    loading: () => <Skeleton active className="px-5 py-6" paragraph={{ rows: 7 }} />,
});

/** 用户增长趋势图依赖浏览器 API，按需加载避免影响首屏。 */
export const UserTrendChart = dynamic(() => import("./user-trend-chart").then((module) => module.UserTrendChart), {
    ssr: false,
    loading: () => <Skeleton active className="px-5 py-6" paragraph={{ rows: 7 }} />,
});

export type GenerationTypeFilter = "all" | "image" | "video" | "audio" | "text";

export type TrendUnit = "day" | "month";

/** 积分统计页签：消耗统计与收入统计。 */
export type CreditStatisticsTab = "usage" | "revenue";

/** 积分明细里的用户邮箱：超出列宽时省略，悬停查看完整内容，点击复制邮箱。 */
export function AdminCreditEmail({ email }: { email: string }) {
    const translate = useTranslation();
    const copyText = useCopyText();
    if (!email) return null;
    return (
        <Tooltip title={email} placement="topLeft" styles={{ container: { maxWidth: 480, overflowWrap: "anywhere" } }}>
            <button
                type="button"
                className="mt-0.5 block max-w-full cursor-pointer border-0 bg-transparent p-0 text-left text-xs text-[var(--studio-muted)] transition-colors hover:text-[var(--studio-ink)]"
                // 按钮默认最小宽度会撑开表格列；先把宽度压到 0，再由单元格撑满。overflow 写在行内，避免被组件样式盖掉。
                style={{ width: 0, minWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                aria-label={`${translate("administration.copyEmail")}：${email}`}
                onClick={() => copyText(email, translate("administration.emailCopied"))}
            >
                {email}
            </button>
        </Tooltip>
    );
}

export const createAdminCreditColumns = (translator: typeof translate = translate): ColumnsType<ServerAdminCreditTransaction> => ([
    {
        get title() { return translator("administration.user"); },
        width: 220,
        onCell: () => ({ style: { maxWidth: 220, overflow: "hidden" } }),
        render: (_, transaction) => (
            <div className="w-0 min-w-full overflow-hidden">
                <div className="truncate font-medium text-[var(--studio-ink)]">
                    <AdminUserLabel name={transaction.nickname || transaction.username || transaction.email} />
                </div>
                <AdminCreditEmail email={transaction.email} />
            </div>
        ),
    },
    {
        get title() { return translator("administration.type"); },
        dataIndex: "transactionType",
        width: 132,
        render: (transactionType: ServerAdminCreditTransaction["transactionType"], record) => {
            const Icon = creditTransactionIcon(record);
            return <span className="inline-flex items-center gap-2 text-[var(--studio-text)]"><Icon className="size-4 text-[var(--studio-primary)]" />{creditTransactionTypeLabel(transactionType)}</span>;
        },
    },
    {
        get title() { return translator("administration.details"); },
        dataIndex: "reason",
        ellipsis: true,
        render: (_, record) => <span className="text-[var(--studio-muted)]">{creditTransactionDetail(record.transactionType, record.generationType, record.model, record.reason, record)}</span>,
    },
    {
        get title() { return translator("administration.creditChange"); },
        dataIndex: "changeAmount",
        width: 128,
        align: "right",
        render: (changeAmount: CreditAmount) => <span className={`font-medium tabular-nums ${creditAmount(changeAmount).greaterThan(0) ? "text-[var(--studio-primary)]" : "text-[var(--studio-ink)]"}`}>{formatCreditChange(changeAmount)}</span>,
    },
    {
        get title() { return translator("administration.balanceSnapshot"); },
        dataIndex: "balanceAfter",
        width: 128,
        align: "right",
        render: (balanceAfter: CreditAmount) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCredits(balanceAfter)}</span>,
    },
    {
        get title() { return translator("administration.time"); },
        dataIndex: "createdAt",
        width: 176,
        render: (createdAt: string) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCreditTime(createdAt)}</span>,
    },
]);

/**
 * 渲染管理员图表面板。
 *
 * @param props 标题、加载、空状态、空状态文案和图表内容
 * @return 图表面板
 */
export function AdminChartPanel({ title, loading, empty, emptyText, extra, className, children }: { title: string; loading: boolean; empty: boolean; emptyText?: string; extra?: ReactNode; className?: string; children: ReactNode }) {
    const translate = useTranslation();
    return (
        <section className={`min-w-0 border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 md:p-5 ${className || ""}`}>
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium text-[var(--studio-ink)]">{title}</h3>
                {extra}
            </div>
            <div className="mt-2">
                {loading ? <Skeleton active className="py-5" paragraph={{ rows: 6 }} /> : null}
                {!loading && empty ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText || translate("administration.noUsageDataInThisPeriod")} className="py-9" /> : null}
                {!loading && !empty ? children : null}
            </div>
        </section>
    );
}

export type PromptFormValues = {
    title: string;
    prompt: string;
    category: string;
    tagsText?: string;
    coverUrl?: string;
    preview?: string;
    githubUrl?: string;
    sortOrder?: number;
    status?: number;
};

export type GenerationStyleFormValues = {
    generationType: "image" | "video";
    name: string;
    stylePrompt: string;
    coverUrl: string;
    category: string;
    sortOrder?: number;
    status?: number;
};

export function splitTags(value?: string) {
    if (!value) return [];
    return value
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean);
}

export type SkillFormValues = {
    name: string;
    targetType: SkillType;
    skillMode?: SkillMode;
    description?: string;
    systemPrompt: string;
    aspectRatio?: string;
    coverUrl?: string;
    sortOrder?: number;
    status?: number;
    category?: string;
    subtitle?: string;
    workflowId?: string;
};

export const skillReviewLabels: Record<SkillReviewStatus, string> = {
    private: "skillMarket.private",
    pending: "skillMarket.pending",
    published: "skillMarket.published",
    rejected: "skillMarket.rejected",
};
