"use client";

import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import dayjs, { type Dayjs } from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, DatePicker, Empty, Pagination, Segmented, Select, Skeleton, Table, Tabs, Tag, type TableProps } from "antd";
import { Sparkles, Zap } from "lucide-react";

import { useUserStore } from "@/features/auth/stores/use-user-store";
import { formatImagePassBriefScope } from "@/features/credits/image-pass";
import { ImagePassRuleModal } from "@/features/credits/image-pass-rule-modal";
import { useMyImagePass } from "@/features/credits/use-my-image-pass";
import { selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import Link from "@/shared/lib/team-navigation";
import {
    getCreditOverview,
    listCreditTransactions,
    type ServerCreditDirection,
    type ServerCreditSource,
    type ServerUserCreditTransaction,
} from "@/services/api/server";

import { createCreditDirectionOptions, createCreditSourceOptions, CREDIT_TRANSACTION_PAGE_SIZE, creditTransactionDetail, creditTransactionIcon, creditTransactionTypeLabel, formatCreditChange, formatCredits, formatCreditTime, normalizeGenerationDistribution, normalizeModelDistribution } from "./credit-page-utils";
import { TaskRecordPanel } from "./components/task-record-panel";

const CreditChart = dynamic(() => import("./components/credit-chart").then((module) => module.CreditChart), {
    ssr: false,
    loading: () => <Skeleton active className="px-5 py-6" paragraph={{ rows: 7 }} />,
});

type GenerationTypeFilter = "all" | "image" | "video" | "audio" | "text";
type TrendUnit = "day" | "month";
type CreditDetailTab = "transactions" | "tasks";

const createCreditTransactionColumns = (translator: typeof translate = translate): TableProps<ServerUserCreditTransaction>["columns"] => ([
    {
        get title() { return translator("credits.type"); },
        dataIndex: "transactionType",
        width: 132,
        render: (transactionType: ServerUserCreditTransaction["transactionType"], record) => {
            const Icon = creditTransactionIcon(record);
            return <span className="inline-flex items-center gap-2 text-[var(--studio-text)]"><Icon className="size-4 text-[var(--studio-primary)]" />{creditTransactionTypeLabel(transactionType)}</span>;
        },
    },
    {
        get title() { return translator("credits.details"); },
        dataIndex: "reason",
        ellipsis: true,
        render: (_, record) => <span className="text-[var(--studio-muted)]">{creditTransactionDetail(record.transactionType, record.generationType, record.model, record.reason, record)}</span>,
    },
    {
        get title() { return translator("credits.creditChange"); },
        dataIndex: "changeAmount",
        width: 128,
        align: "right",
        render: (changeAmount: CreditAmount) => <span className={`font-medium tabular-nums ${creditAmount(changeAmount).greaterThan(0) ? "text-[var(--studio-primary)]" : "text-[var(--studio-ink)]"}`}>{formatCreditChange(changeAmount)}</span>,
    },
    {
        get title() { return translator("credits.balanceSnapshot"); },
        dataIndex: "balanceAfter",
        width: 128,
        align: "right",
        render: (balanceAfter: CreditAmount) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCredits(balanceAfter)}</span>,
    },
    {
        get title() { return translator("credits.time"); },
        dataIndex: "createdAt",
        width: 176,
        render: (createdAt: string) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCreditTime(createdAt)}</span>,
    },
]);

/**
 * 渲染用户积分消耗统计页面。
 *
 * @return 积分统计页面
 */
export default function CreditsPage() {
    const translate = useTranslation();
    const user = useUserStore((state) => state.user);
    const configHydrated = useConfigStore((state) => state.hydrated);
    const modelConfig = useEffectiveConfig();
    const availableImageModels = useMemo(
        () => (configHydrated ? selectableModelsByCapability(modelConfig, "image") : undefined),
        [configHydrated, modelConfig],
    );
    const myPassQuery = useMyImagePass();
    const myPass = myPassQuery.data;
    const [passRuleOpen, setPassRuleOpen] = useState(false);
    const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [generationType, setGenerationType] = useState<GenerationTypeFilter>("all");
    const [trendUnit, setTrendUnit] = useState<TrendUnit>("day");
    const [detailDateRange, setDetailDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [detailDirection, setDetailDirection] = useState<"all" | ServerCreditDirection>("all");
    const [detailSource, setDetailSource] = useState<"all" | ServerCreditSource>("all");
    const [hideTokenUsage, setHideTokenUsage] = useState(false);
    const [activeTab, setActiveTab] = useState<CreditDetailTab>("transactions");
    const [page, setPage] = useState(1);

    const filters = useMemo(() => ({
        startDate: dateRange[0].format("YYYY-MM-DD"),
        endDate: dateRange[1].format("YYYY-MM-DD"),
        generationType: generationType === "all" ? undefined : generationType,
    }), [dateRange, generationType, translate.locale]);

    const detailFilters = useMemo(() => ({
        startDate: detailDateRange[0].format("YYYY-MM-DD"),
        endDate: detailDateRange[1].format("YYYY-MM-DD"),
        direction: detailDirection === "all" ? undefined : detailDirection,
        source: detailSource === "all" ? undefined : detailSource,
        excludeToken: hideTokenUsage || undefined,
    }), [detailDateRange, detailDirection, detailSource, hideTokenUsage, translate.locale]);

    const overviewQuery = useQuery({
        queryKey: ["credit-overview", filters.startDate, filters.endDate, filters.generationType, trendUnit],
        queryFn: () => getCreditOverview({ ...filters, trendUnit }),
    });
    const transactionsQuery = useQuery({
        queryKey: ["credit-transactions", detailFilters.startDate, detailFilters.endDate, detailFilters.direction, detailFilters.source, detailFilters.excludeToken ?? false, page],
        queryFn: () => listCreditTransactions({ ...detailFilters, page, pageSize: CREDIT_TRANSACTION_PAGE_SIZE }),
    });

    const overview = overviewQuery.data;
    const transactions = transactionsQuery.data;
    const generationDistribution = useMemo(() => normalizeGenerationDistribution(overview?.generationTypeDistribution || []), [overview?.generationTypeDistribution, translate.locale]);
    const modelDistribution = useMemo(() => normalizeModelDistribution(overview?.modelDistribution || []), [overview?.modelDistribution, translate.locale]);
    const trend = useMemo(() => (overview?.trend || []).map((item) => ({ name: item.period, value: Number(item.consumedCredits) })), [overview?.trend, translate.locale]);
    const totalConsumed = trend.reduce<CreditAmount>((total, item) => creditAmount(total).plus(item.value).toFixed(), 0);
    const hasOverviewError = overviewQuery.isError || transactionsQuery.isError;

    return (
        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 md:px-6 lg:px-8">
            <header className="flex flex-col gap-5 border-b border-[var(--studio-line)] pb-5 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className="text-2xl font-semibold text-[var(--studio-ink)]">{translate("credits.credits_10939f")}</h1>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-[var(--studio-muted)]">
                        <span className="inline-flex items-center gap-2">
                            <Zap className="size-4 fill-current text-[var(--studio-primary)]" />
                            <span>{translate("credits.availableCredits")}</span>
                            <strong className="font-semibold tabular-nums text-[var(--studio-ink)]">{formatCredits(user?.creditBalance || 0)}</strong>
                        </span>
                        {myPass?.hasActivePass ? (
                            <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-1 text-xs text-[var(--studio-ink)]">
                                <Sparkles className="size-3.5 text-[var(--studio-primary)]" />
                                <Tag color="cyan" className="m-0">{myPass.productName}</Tag>
                                <span className="tabular-nums font-medium">今日剩余 {myPass.remainingToday} / {myPass.dailyLimit} 张</span>
                                <span>· {formatImagePassBriefScope(myPass, availableImageModels)}</span>
                                {myPass.expiresAt ? <span>· 到期 {formatCreditTime(myPass.expiresAt)}</span> : null}
                                <button
                                    type="button"
                                    onClick={() => setPassRuleOpen(true)}
                                    className="cursor-pointer text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                >
                                    规则详情
                                </button>
                                <Link href="/credits/purchase" className="font-medium text-[var(--studio-action)] hover:underline">
                                    续费
                                </Link>
                            </span>
                        ) : null}
                    </div>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
                    <DatePicker.RangePicker
                        value={dateRange}
                        allowClear={false}
                        disabledDate={(date) => date.isAfter(dayjs(), "day")}
                        presets={[
                            { label: translate("credits.today"), value: [dayjs().startOf("day"), dayjs().endOf("day")] },
                            { label: translate("credits.last7Days"), value: [dayjs().subtract(6, "day"), dayjs()] },
                            { label: translate("credits.last30Days"), value: [dayjs().subtract(29, "day"), dayjs()] },
                            { label: translate("credits.thisMonth"), value: [dayjs().startOf("month"), dayjs()] },
                        ]}
                        onChange={(nextDateRange) => {
                            if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                            setDateRange([nextDateRange[0], nextDateRange[1]]);
                            setPage(1);
                        }}
                    />
                    <Segmented
                        value={generationType}
                        options={[
                            { label: translate("credits.all"), value: "all" },
                            { label: translate("credits.generateImage"), value: "image" },
                            { label: translate("credits.generateVideo"), value: "video" },
                            { label: translate("credits.generateAudio"), value: "audio" },
                            { label: translate("credits.generateText"), value: "text" },
                        ]}
                        onChange={(value) => {
                            setGenerationType(value as GenerationTypeFilter);
                            setPage(1);
                        }}
                    />
                </div>
            </header>

            {hasOverviewError ? (
                <Alert
                    className="mt-5"
                    type="error"
                    showIcon
                    title={translate("credits.failedToLoadCreditData")}
                    action={<Button size="small" onClick={() => { void overviewQuery.refetch(); void transactionsQuery.refetch(); }}>{translate("credits.reload")}</Button>}
                />
            ) : null}

            <section className="mt-7" aria-labelledby="credit-statistics-title">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 id="credit-statistics-title" className="text-base font-semibold text-[var(--studio-ink)]">{translate("credits.usageStatistics")}</h2>
                        <p className="mt-1 text-sm text-[var(--studio-muted)]">{translate("credits.totalUsageThisPeriod")}{formatCredits(totalConsumed)} {translate("credits.credits_10939f")}</p>
                    </div>
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                    <ChartPanel title={translate("credits.imageVsVideoUsage")} loading={overviewQuery.isLoading} empty={!generationDistribution.length}>
                        <CreditChart type="pie" data={generationDistribution} ariaLabel={translate("credits.imageAndVideoCreditUsageChart")} />
                    </ChartPanel>
                    <ChartPanel title={translate("credits.usageByModel")} loading={overviewQuery.isLoading} empty={!modelDistribution.length}>
                        <CreditChart type="pie" data={modelDistribution} ariaLabel={translate("credits.creditUsageByModel")} />
                    </ChartPanel>
                    <ChartPanel
                        className="lg:col-span-2"
                        title={translate("credits.creditUsageTrend")}
                        loading={overviewQuery.isLoading}
                        empty={!trend.some((item) => creditAmount(item.value).greaterThan(0))}
                        extra={<Segmented value={trendUnit} size="small" options={[{ label: translate("credits.daily"), value: "day" }, { label: translate("credits.monthly"), value: "month" }]} onChange={(value) => setTrendUnit(value as TrendUnit)} />}
                    >
                        <CreditChart type="bar" data={trend} ariaLabel={translate("credits.creditUsageBarChart")} />
                    </ChartPanel>
                </div>
            </section>

            <section className="mt-8 border-t border-[var(--studio-line)] pt-6">
                <Tabs
                    activeKey={activeTab}
                    destroyOnHidden
                    onChange={(key) => setActiveTab(key as CreditDetailTab)}
                    items={[
                        {
                            key: "transactions",
                            label: translate("credits.creditDetails"),
                            children: (
                                <div>
                                    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                                        <p className="text-sm text-[var(--studio-muted)]">{translate("credits.includesCreditGrantsAndUsageFiltersAreIndependentOf")}</p>
                                        <span className="text-sm tabular-nums text-[var(--studio-muted)]">{transactions?.total || 0} {translate("credits.records")}</span>
                                    </div>

                                    <div className="mb-4 flex flex-wrap items-center gap-3">
                                        <DatePicker.RangePicker
                                            value={detailDateRange}
                                            allowClear={false}
                                            disabledDate={(date) => date.isAfter(dayjs(), "day")}
                                            onChange={(nextDateRange) => {
                                                if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                                                setDetailDateRange([nextDateRange[0], nextDateRange[1]]);
                                                setPage(1);
                                            }}
                                        />
                                        <Segmented
                                            value={detailDirection}
                                            options={createCreditDirectionOptions(translate)}
                                            onChange={(value) => {
                                                setDetailDirection(value as "all" | ServerCreditDirection);
                                                setPage(1);
                                            }}
                                        />
                                        <Select
                                            value={detailSource}
                                            options={createCreditSourceOptions(translate)}
                                            className="w-40"
                                            onChange={(value) => {
                                                const nextSource = value as "all" | ServerCreditSource;
                                                setDetailSource(nextSource);
                                                if (nextSource === "text" || nextSource === "token_charge") {
                                                    setHideTokenUsage(false);
                                                }
                                                setPage(1);
                                            }}
                                        />
                                        <Checkbox
                                            checked={hideTokenUsage}
                                            onChange={(event) => {
                                                const checked = event.target.checked;
                                                setHideTokenUsage(checked);
                                                if (checked && (detailSource === "text" || detailSource === "token_charge")) {
                                                    setDetailSource("all");
                                                }
                                                setPage(1);
                                            }}
                                        >
                                            {translate("credits.hideTokenUsage")}
                                        </Checkbox>
                                    </div>

                                    <div className="hidden md:block">
                                        <Table<ServerUserCreditTransaction>
                                            rowKey="id"
                                            columns={createCreditTransactionColumns(translate)}
                                            dataSource={transactions?.transactions || []}
                                            loading={transactionsQuery.isLoading}
                                            pagination={false}
                                            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("credits.noTransactionsInThisPeriod")} /> }}
                                        />
                                    </div>
                                    <div className="md:hidden">
                                        {transactionsQuery.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : null}
                                        {!transactionsQuery.isLoading && !transactions?.transactions.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("credits.noTransactionsInThisPeriod")} /> : null}
                                        {transactions?.transactions.map((transaction) => {
                                            const Icon = creditTransactionIcon(transaction);
                                            return (
                                                <article key={transaction.id} className="border-b border-[var(--studio-line)] py-4">
                                                    <div className="flex items-start justify-between gap-3">
                                                        <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--studio-ink)]"><Icon className="size-4 shrink-0 text-[var(--studio-primary)]" />{creditTransactionTypeLabel(transaction.transactionType)}</span>
                                                        <span className={`shrink-0 text-sm font-semibold tabular-nums ${creditAmount(transaction.changeAmount).greaterThan(0) ? "text-[var(--studio-primary)]" : "text-[var(--studio-ink)]"}`}>{formatCreditChange(transaction.changeAmount)}</span>
                                                    </div>
                                                    <div className="mt-2 grid gap-1 text-xs text-[var(--studio-muted)]">
                                                        <span className="truncate">{creditTransactionDetail(transaction.transactionType, transaction.generationType, transaction.model, transaction.reason, transaction)}</span>
                                                        <span className="tabular-nums">{translate("credits.balance")}{formatCredits(transaction.balanceAfter)} · {formatCreditTime(transaction.createdAt)}</span>
                                                    </div>
                                                </article>
                                            );
                                        })}
                                    </div>
                                    {transactions && transactions.total > CREDIT_TRANSACTION_PAGE_SIZE ? (
                                        <div className="mt-5 flex justify-end">
                                            <Pagination current={page} pageSize={CREDIT_TRANSACTION_PAGE_SIZE} total={transactions.total} showSizeChanger={false} onChange={setPage} />
                                        </div>
                                    ) : null}
                                </div>
                            ),
                        },
                        {
                            key: "tasks",
                            label: translate("credits.taskRecords"),
                            children: (
                                <div className="flex flex-col gap-4">
                                    <p className="text-sm text-[var(--studio-muted)]">{translate("credits.taskRecordsHint")}</p>
                                    <TaskRecordPanel />
                                </div>
                            ),
                        },
                    ]}
                />
            </section>

            <ImagePassRuleModal
                open={passRuleOpen}
                detail={
                    myPass?.hasActivePass
                        ? {
                              name: myPass.productName || "生图畅享卡",
                              dailyLimit: myPass.dailyLimit,
                              usedToday: myPass.usedToday,
                              remainingToday: myPass.remainingToday,
                              allowedModels: myPass.allowedModels,
                              maxResolution: myPass.maxResolution,
                              expiresAt: myPass.expiresAt,
                          }
                        : null
                }
                onClose={() => setPassRuleOpen(false)}
            />
        </main>
    );
}

/**
 * 渲染单个积分图表面板。
 *
 * @param props 标题、加载、空状态和图表内容
 * @return 图表面板
 */
function ChartPanel({ title, loading, empty, extra, className, children }: { title: string; loading: boolean; empty: boolean; extra?: ReactNode; className?: string; children: ReactNode }) {
    const translate = useTranslation();
    return (
        <section className={`min-w-0 border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 md:p-5 ${className || ""}`}>
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium text-[var(--studio-ink)]">{title}</h3>
                {extra}
            </div>
            <div className="mt-2">
                {loading ? <Skeleton active className="py-5" paragraph={{ rows: 6 }} /> : null}
                {!loading && empty ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("credits.noUsageDataInThisPeriod")} className="py-9" /> : null}
                {!loading && !empty ? children : null}
            </div>
        </section>
    );
}
