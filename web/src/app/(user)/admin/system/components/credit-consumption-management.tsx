"use client";

import { listTeams } from "@/services/api/team";
import { creditAmount } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { useMemo, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, DatePicker, Empty, Input, Pagination, Segmented, Select, Skeleton, Table, Tabs } from "antd";
import { Search } from "lucide-react";
import { listServerUsers } from "@/services/api/server-auth";
import { getAdminCreditOverview, listAdminCreditTransactions, type ServerAdminCreditTransaction, type ServerCreditDirection, type ServerCreditSource } from "@/services/api/server-credits";
import { type ServerUserProfile } from "@/features/auth/stores/use-user-store";
import { adminCreditFilterKey, adminCreditUserLabel } from "../admin-credit-utils";
import { RevenueStatistics } from "./revenue-statistics";
import { createCreditDirectionOptions, createCreditSourceOptions, CREDIT_TRANSACTION_PAGE_SIZE, formatCredits, normalizeGenerationDistribution, normalizeModelDistribution } from "@/app/(user)/credits/credit-page-utils";
import { TaskRecordPanel } from "@/app/(user)/credits/components/task-record-panel";
import { AdminChartPanel, CreditChart, PAGE_SIZE, createAdminCreditColumns, type CreditStatisticsTab, type GenerationTypeFilter, type TrendUnit } from "@/app/(user)/admin/system/components/admin-system-shared";

/**
 * 渲染管理员积分统计与明细。
 *
 * @return 积分明细管理内容
 */
export function CreditConsumptionManagement() {
    const [filterTeamId, setFilterTeamId] = useState<number | undefined>();
    const teamsQuery = useQuery({ queryKey: ["adminTeams"], queryFn: listTeams });
    const translate = useTranslation();
    const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [generationType, setGenerationType] = useState<GenerationTypeFilter>("all");
    const [trendUnit, setTrendUnit] = useState<TrendUnit>("day");
    const [detailDateRange, setDetailDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [detailDirection, setDetailDirection] = useState<"all" | ServerCreditDirection>("all");
    const [detailSource, setDetailSource] = useState<"all" | ServerCreditSource>("all");
    const [hideTokenUsage, setHideTokenUsage] = useState(false);
    const [statisticsTab, setStatisticsTab] = useState<CreditStatisticsTab>("usage");
    const [detailKeyword, setDetailKeyword] = useState("");
    const [detailSearchKeyword, setDetailSearchKeyword] = useState("");
    const [selectedUser, setSelectedUser] = useState<ServerUserProfile | null>(null);
    const [userKeyword, setUserKeyword] = useState("");
    const [page, setPage] = useState(1);

    const userQuery = useQuery({
        queryKey: ["admin-credit-users", userKeyword],
        queryFn: () => listServerUsers({ page: 1, pageSize: PAGE_SIZE, keyword: userKeyword || undefined }),
    });
    const userOptions = useMemo(() => {
        const users = userQuery.data?.users || [];
        return selectedUser && !users.some((user) => user.id === selectedUser.id) ? [selectedUser, ...users] : users;
    }, [selectedUser, userQuery.data?.users, translate.locale]);
    const filters = useMemo(
        () => ({
            filterTeamId,
            userId: selectedUser?.id,
            startDate: dateRange[0].format("YYYY-MM-DD"),
            endDate: dateRange[1].format("YYYY-MM-DD"),
            generationType: generationType === "all" ? undefined : generationType,
        }),
        [dateRange, generationType, selectedUser?.id, filterTeamId, translate.locale],
    );
    const filterKey = adminCreditFilterKey(filters);
    // 明细筛选独立于上方统计范围，与个人中心积分明细保持一致；空间与用户仍沿用上方选择
    const detailFilters = useMemo(
        () => ({
            filterTeamId,
            userId: selectedUser?.id,
            startDate: detailDateRange[0].format("YYYY-MM-DD"),
            endDate: detailDateRange[1].format("YYYY-MM-DD"),
            direction: detailDirection === "all" ? undefined : detailDirection,
            source: detailSource === "all" ? undefined : detailSource,
            keyword: detailSearchKeyword || undefined,
            excludeToken: hideTokenUsage || undefined,
        }),
        [detailDateRange, detailDirection, detailSource, detailSearchKeyword, hideTokenUsage, selectedUser?.id, filterTeamId, translate.locale],
    );
    const overviewQuery = useQuery({
        queryKey: ["admin-credit-overview", filterTeamId, ...filterKey, trendUnit],
        queryFn: () => getAdminCreditOverview({ ...filters, trendUnit }),
    });
    const transactionsQuery = useQuery({
        queryKey: ["admin-credit-transactions", filterTeamId, detailFilters.userId ?? null, detailFilters.startDate, detailFilters.endDate, detailFilters.direction ?? null, detailFilters.source ?? null, detailFilters.keyword ?? null, detailFilters.excludeToken ?? false, page],
        queryFn: () => listAdminCreditTransactions({ ...detailFilters, page, pageSize: CREDIT_TRANSACTION_PAGE_SIZE }),
    });

    const overview = overviewQuery.data;
    const transactions = transactionsQuery.data;
    const generationDistribution = useMemo(() => normalizeGenerationDistribution(overview?.generationTypeDistribution || []), [overview?.generationTypeDistribution, translate.locale]);
    const modelDistribution = useMemo(() => normalizeModelDistribution(overview?.modelDistribution || []), [overview?.modelDistribution, translate.locale]);
    const trend = useMemo(() => (overview?.trend || []).map((item) => ({ name: item.period, value: Number(item.consumedCredits) })), [overview?.trend, translate.locale]);
    const totalConsumed = trend.reduce<CreditAmount>((total, item) => creditAmount(total).plus(item.value).toFixed(), 0);
    const hasError = overviewQuery.isError || transactionsQuery.isError;

    const resetPage = () => setPage(1);
    /** 查询按钮与搜索框回车共用：关键词变化时更新筛选条件，否则只刷新当前结果。 */
    const queryTransactions = () => {
        const keyword = detailKeyword.trim();
        if (keyword !== detailSearchKeyword) {
            setDetailSearchKeyword(keyword);
            resetPage();
            return;
        }
        void transactionsQuery.refetch();
    };

    return (
        <div>
            <div className="flex flex-wrap items-center gap-3"><Select className="w-48" allowClear placeholder="全部空间" value={filterTeamId} options={[{ value: 0, label: "平台空间" }, ...(teamsQuery.data || []).map((team) => ({ value: team.id, label: team.name }))]} onChange={(value) => { setFilterTeamId(value); setPage(1); }} />
                <Select
                    className="w-72 max-w-full"
                    value={selectedUser?.id}
                    options={userOptions.map((user) => ({ value: user.id, label: adminCreditUserLabel(user) }))}
                    showSearch
                    allowClear
                    filterOption={false}
                    placeholder={translate("administration.allUsersSearchNameOrEmail")}
                    notFoundContent={userQuery.isFetching ? <Skeleton active paragraph={false} title={{ width: "70%" }} /> : translate("administration.noMatchingUsers")}
                    onSearch={setUserKeyword}
                    onChange={(userId) => {
                        setSelectedUser(userOptions.find((user) => user.id === userId) || null);
                        resetPage();
                    }}
                    onClear={() => {
                        setSelectedUser(null);
                        resetPage();
                    }}
                />
                <DatePicker.RangePicker
                    value={dateRange}
                    allowClear={false}
                    disabledDate={(date) => date.isAfter(dayjs(), "day")}
                    presets={[
                        { label: translate("administration.today"), value: [dayjs().startOf("day"), dayjs().endOf("day")] },
                        { label: translate("administration.last7Days"), value: [dayjs().subtract(6, "day"), dayjs()] },
                        { label: translate("administration.last30Days"), value: [dayjs().subtract(29, "day"), dayjs()] },
                        { label: translate("administration.thisMonth"), value: [dayjs().startOf("month"), dayjs()] },
                    ]}
                    onChange={(nextDateRange) => {
                        if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                        setDateRange([nextDateRange[0], nextDateRange[1]]);
                        resetPage();
                    }}
                />
                <Segmented
                    value={generationType}
                    options={[
                        { label: translate("administration.all"), value: "all" },
                        { label: translate("administration.generateImage"), value: "image" },
                        { label: translate("administration.generateVideo"), value: "video" },
                        { label: translate("administration.generateAudio"), value: "audio" },
                        { label: translate("administration.generateText"), value: "text" },
                    ]}
                    onChange={(value) => {
                        setGenerationType(value as GenerationTypeFilter);
                        resetPage();
                    }}
                />
            </div>

            {statisticsTab === "usage" && hasError ? (
                <Alert
                    className="mt-5"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadCreditData")}
                    action={
                        <Button
                            size="small"
                            onClick={() => {
                                void overviewQuery.refetch();
                                void transactionsQuery.refetch();
                            }}
                        >
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}

            <section className="mt-6">
                <Tabs
                    activeKey={statisticsTab}
                    onChange={(key) => setStatisticsTab(key as CreditStatisticsTab)}
                    items={[
                        {
                            key: "usage",
                            label: translate("administration.usageStatistics"),
                            children: (
                                <div>
                                    <p className="mb-4 text-sm text-[var(--studio-muted)]">
                                        {selectedUser ? translate("administration.thisPeriod", { value0: adminCreditUserLabel(selectedUser) }) : translate("administration.allUsersThisPeriod")}{translate("administration.totalUsage")}{formatCredits(totalConsumed)} {translate("administration.credits")}</p>
                                    <div className="grid gap-4 lg:grid-cols-2">
                                        <AdminChartPanel title={translate("administration.imageVsVideoUsage")} loading={overviewQuery.isLoading} empty={!generationDistribution.length}>
                                            <CreditChart type="pie" data={generationDistribution} ariaLabel={translate("administration.adminImageAndVideoUsageChart")} />
                                        </AdminChartPanel>
                                        <AdminChartPanel title={translate("administration.usageByModel")} loading={overviewQuery.isLoading} empty={!modelDistribution.length}>
                                            <CreditChart type="pie" data={modelDistribution} ariaLabel={translate("administration.adminCreditUsageByModel")} />
                                        </AdminChartPanel>
                                        <AdminChartPanel
                                            className="lg:col-span-2"
                                            title={translate("administration.creditUsageTrend")}
                                            loading={overviewQuery.isLoading}
                                            empty={!trend.some((item) => creditAmount(item.value).greaterThan(0))}
                                            extra={
                                                <Segmented
                                                    value={trendUnit}
                                                    size="small"
                                                    options={[
                                                        { label: translate("administration.daily"), value: "day" },
                                                        { label: translate("administration.monthly"), value: "month" },
                                                    ]}
                                                    onChange={(value) => setTrendUnit(value as TrendUnit)}
                                                />
                                            }
                                        >
                                            <CreditChart type="bar" data={trend} ariaLabel={translate("administration.adminCreditUsageBarChart")} />
                                        </AdminChartPanel>
                                    </div>
                                </div>
                            ),
                        },
                        {
                            key: "revenue",
                            label: translate("administration.revenueStatistics"),
                            children: <RevenueStatistics userId={selectedUser?.id} startDate={filters.startDate} endDate={filters.endDate} />,
                        },
                    ]}
                />
            </section>

            {statisticsTab === "usage" ? (
                <section className="mt-8 border-t border-[var(--studio-line)] pt-6">
                    <Tabs
                        defaultActiveKey="transactions"
                        destroyOnHidden
                        items={[
                            {
                                key: "transactions",
                                label: translate("administration.creditDetails"),
                                children: (
                                    <div>
                                        <div className="mb-4 flex flex-wrap items-center gap-3">
                                            <DatePicker.RangePicker
                                                value={detailDateRange}
                                                allowClear={false}
                                                disabledDate={(date) => date.isAfter(dayjs(), "day")}
                                                onChange={(nextDateRange) => {
                                                    if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                                                    setDetailDateRange([nextDateRange[0], nextDateRange[1]]);
                                                    resetPage();
                                                }}
                                            />
                                            <Segmented
                                                value={detailDirection}
                                                options={createCreditDirectionOptions(translate)}
                                                onChange={(value) => {
                                                    setDetailDirection(value as "all" | ServerCreditDirection);
                                                    resetPage();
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
                                                    resetPage();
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
                                                    resetPage();
                                                }}
                                            >
                                                {translate("credits.hideTokenUsage")}
                                            </Checkbox>
                                            <div className="flex items-center gap-3">
                                                <Input
                                                    placeholder={translate("administration.searchDisplayNameUsernameOrEmail")}
                                                    value={detailKeyword}
                                                    onChange={(event) => setDetailKeyword(event.target.value)}
                                                    onPressEnter={(event) => {
                                                        if (!event.nativeEvent.isComposing) queryTransactions();
                                                    }}
                                                    className="w-64 max-w-full"
                                                    prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                                                    aria-label={translate("administration.searchDisplayNameUsernameOrEmail")}
                                                    allowClear
                                                />
                                                <Button icon={<Search className="size-4" />} loading={transactionsQuery.isFetching} onClick={queryTransactions}>
                                                    {translate("administration.query")}
                                                </Button>
                                            </div>
                                            <span className="ml-auto text-sm tabular-nums text-[var(--studio-muted)]">{transactions?.total || 0} {translate("administration.records")}</span>
                                        </div>
                                        <Table<ServerAdminCreditTransaction>
                                            rowKey="id"
                                            tableLayout="fixed"
                                            columns={createAdminCreditColumns(translate)}
                                            dataSource={transactions?.transactions || []}
                                            loading={transactionsQuery.isLoading}
                                            pagination={false}
                                            scroll={{ x: 1_100 }}
                                            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("administration.noTransactionsInThisPeriod")} /> }}
                                        />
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
                                children: <TaskRecordPanel admin />,
                            },
                        ]}
                    />
                </section>
            ) : null}
        </div>
    );
}
