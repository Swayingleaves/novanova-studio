"use client";

import { listTeams } from "@/services/api/team";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { currentLanguageTag } from "@/features/locale/translate";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { useCallback, useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, DatePicker, Dropdown, Grid, Input, InputNumber, Modal, Pagination, Select, Skeleton, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { ChevronDown, Plus, Search } from "lucide-react";
import { adjustServerUserCredits, getServerUserStatistics, getServerUserTrend, unlockServerUserPassword, listServerUsers, updateServerUserRole, updateServerUserStatus, updateServerUserRemark, adminCreateUser } from "@/services/api/server-auth";
import { type ServerUserProfile, type ServerUserRole } from "@/features/auth/stores/use-user-store";
import { adminCreditUserLabel } from "../admin-credit-utils";
import { AdminUserLabel } from "./admin-user-label";
import { UserDetailModal } from "./user-detail-modal";
import { UserStorageCapacityModal, type UserStorageCapacityTarget } from "./user-storage-capacity-modal";
import { ResetAccountPasswordModal } from "./reset-account-password-modal";
import { AdminChartPanel, PAGE_SIZE, UserTrendChart } from "@/app/(user)/admin/system/components/admin-system-shared";

export function UserManagement() {
    const screens = Grid.useBreakpoint();
    const [filterTeamId, setFilterTeamId] = useState<number | undefined>();
    const teamsQuery = useQuery({ queryKey: ["adminTeams"], queryFn: listTeams });
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [users, setUsers] = useState<ServerUserProfile[]>([]);
    const [detailUserId, setDetailUserId] = useState<number | null>(null);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [searchKeyword, setSearchKeyword] = useState("");
    const [userIdKeyword, setUserIdKeyword] = useState("");
    const [filterRole, setFilterRole] = useState<string | undefined>();
    const [filterStatus, setFilterStatus] = useState<number | undefined>();
    const [filterCreatedAfter, setFilterCreatedAfter] = useState<string | undefined>();
    const [filterCreatedBefore, setFilterCreatedBefore] = useState<string | undefined>();
    const [createUserOpen, setCreateUserOpen] = useState(false);
    const [newUserAccount, setNewUserAccount] = useState("");
    const [passwordTarget, setPasswordTarget] = useState<ServerUserProfile | null>(null);
    const [newUserPassword, setNewUserPassword] = useState("");
    const [newUserNickname, setNewUserNickname] = useState("");
    const [newUserRole, setNewUserRole] = useState<string>("user");
    const [creditUser, setCreditUser] = useState<ServerUserProfile | null>(null);
    const [creditChangeAmount, setCreditChangeAmount] = useState<CreditAmount | null>(null);
    const [creditReason, setCreditReason] = useState("");
    const [creditSaving, setCreditSaving] = useState(false);
    const [storageTarget, setStorageTarget] = useState<UserStorageCapacityTarget | null>(null);
    const [remarkUser, setRemarkUser] = useState<ServerUserProfile | null>(null);
    const [remarkValue, setRemarkValue] = useState("");
    const [remarkSaving, setRemarkSaving] = useState(false);
    const statisticsQuery = useQuery({
        queryKey: ["admin-user-statistics", filterTeamId],
        queryFn: () => getServerUserStatistics(filterTeamId),
        refetchInterval: 30_000,
    });
    // 趋势图跟随搜索区的时间范围；没选范围时默认最近 30 天（含今天）
    const trendRange = useMemo(() => {
        const end = filterCreatedBefore ? dayjs(filterCreatedBefore) : dayjs();
        const start = filterCreatedAfter ? dayjs(filterCreatedAfter) : end.subtract(29, "day");
        return { startDate: start.format("YYYY-MM-DD"), endDate: end.format("YYYY-MM-DD") };
    }, [filterCreatedAfter, filterCreatedBefore]);
    const trendQuery = useQuery({
        queryKey: ["admin-user-trend", trendRange.startDate, trendRange.endDate, filterTeamId],
        queryFn: () => getServerUserTrend(trendRange.startDate, trendRange.endDate, filterTeamId),
    });

    const loadUsers = useCallback(
        async (nextPage = page) => {
            const normalizedUserId = userIdKeyword.trim();
            if (normalizedUserId && !/^[1-9]\d*$/.test(normalizedUserId)) {
                message.warning(translate("administration.enterAPositiveIntegerUserID"));
                return;
            }
            setLoading(true);
            try {
                const result = await listServerUsers({
                    page: nextPage,
                    filterTeamId,
                    pageSize: PAGE_SIZE,
                    keyword: searchKeyword || undefined,
                    userId: normalizedUserId || undefined,
                    role: filterRole,
                    status: filterStatus,
                    createdAfter: filterCreatedAfter,
                    createdBefore: filterCreatedBefore,
                });
                setUsers(result.users);
                setTotal(result.total);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadUsers"));
            } finally {
                setLoading(false);
            }
        },
        [message, page, searchKeyword, userIdKeyword, filterRole, filterStatus, filterCreatedAfter, filterCreatedBefore, filterTeamId],
    );

    useEffect(() => {
        void loadUsers(page);
    }, [loadUsers, page]);

    const handleSearch = () => {
        setPage(1);
        void loadUsers(1);
    };

    const handleCreateUser = async () => {
        if (!newUserAccount.trim() || !newUserPassword) {
            message.warning(translate("administration.enterAccountAndPassword"));
            return;
        }
        try {
            await adminCreateUser({ account: newUserAccount.trim(), password: newUserPassword, nickname: newUserNickname.trim() || undefined, role: newUserRole });
            message.success(translate("administration.userCreated"));
            setCreateUserOpen(false);
            setNewUserAccount("");
            setNewUserPassword("");
            setNewUserNickname("");
            setNewUserRole("user");
            setPage(1);
            await Promise.all([loadUsers(1), statisticsQuery.refetch(), trendQuery.refetch()]);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCreateUser"));
        }
    };

    const updateStatus = async (user: ServerUserProfile, status: number) => {
        try {
            await updateServerUserStatus(user.id, status);
            message.success(translate("administration.userStatusUpdated"));
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserStatus"));
        }
    };

    const openRemarkEditor = (user: ServerUserProfile) => {
        setRemarkUser(user);
        setRemarkValue(user.remark ?? "");
    };

    const saveRemark = async () => {
        if (!remarkUser) return;
        const normalized = remarkValue.trim();
        if (normalized.length > 20) {
            message.warning(translate("administration.userRemarkPlaceholder"));
            return;
        }
        setRemarkSaving(true);
        try {
            await updateServerUserRemark(remarkUser.id, normalized);
            message.success(translate("administration.userRemarkUpdated"));
            setRemarkUser(null);
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserRemark"));
        } finally {
            setRemarkSaving(false);
        }
    };

    const updateRole = async (user: ServerUserProfile, role: ServerUserRole) => {
        try {
            await updateServerUserRole(user.id, role);
            message.success(translate("administration.userRoleUpdated"));
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserRole"));
        }
    };

    const openCreditAdjustment = (user: ServerUserProfile) => {
        setCreditUser(user);
        setCreditChangeAmount(null);
        setCreditReason("");
    };

    const saveCreditAdjustment = async () => {
        if (!creditUser || !creditChangeAmount || !creditReason.trim()) {
            message.warning(translate("administration.enterANonzeroCreditChangeAndAReason"));
            return;
        }
        setCreditSaving(true);
        try {
            await adjustServerUserCredits({ userId: creditUser.id, changeAmount: creditChangeAmount, reason: creditReason.trim() });
            message.success(translate("administration.userCreditsAdjusted"));
            setCreditUser(null);
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToAdjustUserCredits"));
        } finally {
            setCreditSaving(false);
        }
    };

    const unlockPassword = (user: ServerUserProfile) => {
        modal.confirm({
            title: translate("administration.unlockPassword"),
            content: translate("administration.unlockPasswordSignInFor", { value0: user.nickname || user.email }),
            okText: translate("administration.unlock"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await unlockServerUserPassword(user.id);
                    message.success(translate("administration.passwordUnlocked"));
                    await loadUsers(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUnlockPassword"));
                }
            },
        });
    };

    const columns: ColumnsType<ServerUserProfile> = [
        {
            title: "ID",
            dataIndex: "id",
            width: 120,
            render: (value: number) => <span className="tabular-nums">{value}</span>,
        },
        {
            title: translate("administration.user"),
            dataIndex: "email",
            render: (_, user) => (
                <div>
                    <div className="studio-title font-medium">
                        <AdminUserLabel name={user.nickname || user.username || user.email} remark={user.remark} />
                    </div>
                    <div className="studio-caption mt-1 text-xs">{user.email}</div>
                </div>
            ),
        },
        {
            title: translate("administration.character"),
            dataIndex: "role",
            width: 160,
            render: (_, user) => (
                <Select<ServerUserRole>
                    value={user.role}
                    options={[
                        { label: translate("administration.user_f6a2fa"), value: "user" },
                        { label: translate("administration.administrator"), value: "admin" },
                    ]}
                    onChange={(role) => void updateRole(user, role)}
                    className="w-28"
                />
            ),
        },
        {
            title: translate("administration.status"),
            dataIndex: "status",
            width: 130,
            render: (status: number) => (status === 1 ? <Tag color="green">{translate("administration.normal")}</Tag> : <Tag color="red">{translate("administration.disable")}</Tag>),
        },
        {
            title: translate("administration.availableCredits"),
            dataIndex: "creditBalance",
            width: 120,
            render: (value: number) => <span className="font-medium tabular-nums">{value.toLocaleString(currentLanguageTag())}</span>,
        },
        {
            title: translate("administration.passwordLock"),
            dataIndex: "passwordLockedUntil",
            width: 200,
            render: (value: string | null) => {
                const lockedUntil = value ? new Date(value) : null;
                if (!lockedUntil || Number.isNaN(lockedUntil.getTime()) || lockedUntil.getTime() <= Date.now()) {
                    return <Tag>{translate("administration.unlocked")}</Tag>;
                }
                return <Tag color="orange">{translate("administration.lockedUntil")}{lockedUntil.toLocaleString(currentLanguageTag())}</Tag>;
            },
        },
        {
            title: translate("administration.createdAt"),
            dataIndex: "createdAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.actions"),
            width: 408,
            fixed: screens.md ? "end" : false,
            onCell: () => ({ style: { backgroundColor: "var(--studio-surface)" } }),
            render: (_, user) => (
                <Space size="small">
                    <Button onClick={() => setDetailUserId(user.id)}>{translate("administration.details")}</Button>
                    <Button onClick={() => openCreditAdjustment(user)}>{translate("administration.adjustCredits")}</Button>
                    <Button onClick={() => setStorageTarget({ userId: user.id, label: adminCreditUserLabel(user) })}>{translate("administration.adjustStorage")}</Button>
                    <Dropdown
                        trigger={["click"]}
                        menu={{ items: [
                            { key: "remark", label: translate("administration.userRemark"), onClick: () => openRemarkEditor(user) },
                            user.canResetPassword ? { key: "resetPassword", label: translate("administration.resetPassword"), onClick: () => setPasswordTarget(user) } : null,
                            user.passwordLockedUntil && new Date(user.passwordLockedUntil).getTime() > Date.now()
                                ? { key: "unlock", label: translate("administration.unlock"), onClick: () => unlockPassword(user) } : null,
                            { type: "divider" },
                            { key: "status", danger: user.status === 1, label: user.status === 1 ? translate("administration.disable") : translate("administration.enable"),
                                onClick: () => void updateStatus(user, user.status === 1 ? 0 : 1) },
                        ] }}
                    >
                        <Button>{translate("administration.moreActions")}<ChevronDown className="size-3.5" /></Button>
                    </Dropdown>
                </Space>
            ),
        },
    ];

    return (
        <div>
            <section className="mb-5 grid grid-cols-1 gap-px border border-[var(--studio-line)] bg-[var(--studio-line)] sm:grid-cols-2 lg:grid-cols-4" aria-label={translate("administration.userStatistics")}>
                {[
                    { label: translate("administration.totalUsers"), value: statisticsQuery.data?.totalUsers },
                    { label: translate("administration.newUsersThisMonth"), value: statisticsQuery.data?.monthlyNewUsers },
                    { label: translate("administration.newUsersToday"), value: statisticsQuery.data?.dailyNewUsers },
                    { label: translate("administration.onlineUsers"), value: statisticsQuery.data?.onlineUsers },
                ].map((item) => (
                    <div key={item.label} className="min-w-0 bg-[var(--studio-surface)] px-5 py-4">
                        <div className="text-sm text-[var(--studio-muted)]">{item.label}</div>
                        {statisticsQuery.isLoading ? <Skeleton.Input active size="small" className="mt-2 !h-8 !w-24" /> : <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--studio-ink)]">{item.value?.toLocaleString(currentLanguageTag()) ?? "--"}</div>}
                    </div>
                ))}
            </section>
            {statisticsQuery.isError ? (
                <Alert
                    className="mb-4"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadUserStatistics")}
                    action={
                        <Button size="small" onClick={() => void statisticsQuery.refetch()}>
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}
            {trendQuery.isError ? (
                <Alert
                    className="mb-4"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadUserTrend")}
                    action={
                        <Button size="small" onClick={() => void trendQuery.refetch()}>
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}
            <AdminChartPanel
                className="mb-5"
                title={translate("administration.userGrowthTrend")}
                loading={trendQuery.isLoading}
                empty={!trendQuery.data?.points?.length}
                emptyText={translate("administration.noUserTrendData")}
                extra={<span className="text-xs tabular-nums text-[var(--studio-muted)]">{trendQuery.data?.startDate || trendRange.startDate} ~ {trendQuery.data?.endDate || trendRange.endDate}</span>}
            >
                <UserTrendChart points={trendQuery.data?.points || []} ariaLabel={translate("administration.userTrendChart")} />
            </AdminChartPanel>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-auto flex-wrap items-center gap-3 sm:flex-1">
                    <Select className="w-48" allowClear placeholder="全部团队用户" value={filterTeamId} options={(teamsQuery.data || []).map((team) => ({ value: team.id, label: team.name }))} onChange={(value) => { setFilterTeamId(value); setPage(1); }} />
                    <Input.Search
                        placeholder={translate("administration.searchDisplayNameUsernameOrEmail")}
                        value={searchKeyword}
                        onChange={(e) => setSearchKeyword(e.target.value)}
                        onSearch={handleSearch}
                        className="max-w-64"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Input.Search
                        placeholder={translate("administration.userID_2b8eac")}
                        value={userIdKeyword}
                        onChange={(e) => setUserIdKeyword(e.target.value)}
                        onSearch={handleSearch}
                        className="w-40!"
                        inputMode="numeric"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Select<string>
                        placeholder={translate("administration.character")}
                        value={filterRole}
                        onChange={(value) => {
                            setFilterRole(value);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        onClear={() => {
                            setFilterRole(undefined);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        allowClear
                        className="w-28"
                        options={[
                            { label: translate("administration.user_f6a2fa"), value: "user" },
                            { label: translate("administration.administrator"), value: "admin" },
                        ]}
                    />
                    <Select<number>
                        placeholder={translate("administration.status")}
                        value={filterStatus}
                        onChange={(value) => {
                            setFilterStatus(value);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        onClear={() => {
                            setFilterStatus(undefined);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        allowClear
                        className="w-24"
                        options={[
                            { label: translate("administration.normal"), value: 1 },
                            { label: translate("administration.disable"), value: 0 },
                        ]}
                    />
                    <DatePicker.RangePicker
                        onChange={(dates) => {
                            // 起止都取本地自然日边界：只到当天零点会把结束日整天排除掉
                            setFilterCreatedAfter(dates?.[0]?.startOf("day").toISOString());
                            setFilterCreatedBefore(dates?.[1]?.endOf("day").toISOString());
                            setPage(1);
                            void loadUsers(1);
                        }}
                        className="w-60"
                    />
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateUserOpen(true)}>
                    {translate("administration.addUser")}</Button>
            </div>
            <Table rowKey="id" columns={columns} dataSource={users} loading={loading} pagination={false} scroll={{ x: 1_520 }} />
            <div className="mt-4 flex justify-end">
                <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
            </div>

            {detailUserId !== null && <UserDetailModal userId={detailUserId} onClose={() => setDetailUserId(null)} />}
            <UserStorageCapacityModal target={storageTarget} onClose={() => setStorageTarget(null)} />
            <ResetAccountPasswordModal target={passwordTarget ? { userId: passwordTarget.id, username: passwordTarget.username } : null} onClose={() => setPasswordTarget(null)} onReset={() => loadUsers(page)} />
            <Modal title={translate("administration.addUser")} open={createUserOpen} onOk={handleCreateUser} onCancel={() => setCreateUserOpen(false)} okText={translate("administration.create")} cancelText={translate("administration.cancel")}>
                <div className="flex flex-col gap-4">
                    <label className="block text-sm">{translate("auth.account")}<Input className="mt-2" value={newUserAccount} onChange={(e) => setNewUserAccount(e.target.value)} placeholder={translate("auth.enterAccount")} autoComplete="username" /></label>
                    <Input.Password value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} placeholder={translate("administration.passwordAtLeast8Characters")} />
                    <Input value={newUserNickname} onChange={(e) => setNewUserNickname(e.target.value)} placeholder={translate("administration.displayNameOptional")} />
                    <Select<string>
                        value={newUserRole}
                        onChange={setNewUserRole}
                        options={[
                            { label: translate("administration.user_f6a2fa"), value: "user" },
                            { label: translate("administration.administrator"), value: "admin" },
                        ]}
                    />
                </div>
            </Modal>

            <Modal
                title={translate("administration.adjustCredits_8df211", { value0: creditUser ? `：${adminCreditUserLabel(creditUser)}` : "" })}
                open={Boolean(creditUser)}
                confirmLoading={creditSaving}
                onOk={() => void saveCreditAdjustment()}
                onCancel={() => setCreditUser(null)}
                okText={translate("administration.confirmAdjustment")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4">
                    <div className="text-sm text-[var(--studio-muted)]">
                        {translate("administration.availableCredits_2aa38d")}<span className="font-medium tabular-nums text-[var(--studio-ink)]">{creditUser?.creditBalance.toLocaleString(currentLanguageTag()) ?? 0}</span>
                    </div>
                    <InputNumber<string> stringMode value={creditChangeAmount === null ? null : String(creditChangeAmount)} precision={6} className="w-full" placeholder={translate("administration.positiveToAddNegativeToDeduct")} onChange={(value) => setCreditChangeAmount(value === null ? null : value)} />
                    <div className="pb-5">
                        <Input.TextArea value={creditReason} maxLength={200} showCount placeholder={translate("administration.reasonForAdjustment")} autoSize={{ minRows: 3, maxRows: 5 }} onChange={(event) => setCreditReason(event.target.value)} />
                    </div>
                </div>
            </Modal>

            <Modal
                title={remarkUser ? `${translate("administration.setUserRemark")}：${remarkUser.nickname || remarkUser.username || remarkUser.email}` : translate("administration.setUserRemark")}
                open={Boolean(remarkUser)}
                confirmLoading={remarkSaving}
                mask={{ closable: true }}
                onOk={() => void saveRemark()}
                onCancel={() => setRemarkUser(null)}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
            >
                <div className="py-2">
                    <Input
                        value={remarkValue}
                        maxLength={20}
                        showCount
                        allowClear
                        placeholder={translate("administration.userRemarkPlaceholder")}
                        onChange={(event) => setRemarkValue(event.target.value)}
                        onPressEnter={() => void saveRemark()}
                    />
                </div>
            </Modal>
        </div>
    );
}
