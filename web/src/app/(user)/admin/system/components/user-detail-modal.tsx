"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Avatar, Button, Modal, Skeleton, Tag, Tooltip } from "antd";
import { CircleHelp, Copy, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { formatCredits } from "@/app/(user)/credits/credit-page-utils";
import { oauth2ProviderIconPath } from "@/features/auth/lib/oauth2-provider-icons";
import { currentLanguageTag } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { formatStorageGigabytes, storageUsageSegments } from "@/features/storage/capacity-format";
import { getServerUserDetail } from "@/services/api/server-auth";
import { getAdminUserStorageCapacity } from "@/services/api/storage";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { creditAmount } from "@/shared/lib/credit-amounts";
import { adminCreditUserLabel } from "../admin-credit-utils";
import { UserStorageCapacityModal, type UserStorageCapacityTarget } from "./user-storage-capacity-modal";

/** 只读用户详情，关闭后释放查询，下次打开重新获取该用户的最新数据。 */
export function UserDetailModal({ userId, onClose }: { userId: number; onClose: () => void }) {
    const translate = useTranslation();
    const copyText = useCopyText();
    const [storageTarget, setStorageTarget] = useState<UserStorageCapacityTarget | null>(null);
    const { data, isError, isPending, refetch } = useQuery({
        queryKey: ["admin-user-detail", userId],
        queryFn: ({ signal }) => getServerUserDetail(userId, signal),
        gcTime: 0,
        staleTime: 0,
        retry: false,
    });
    const storageQuery = useQuery({
        queryKey: ["admin-user-storage-capacity", userId],
        queryFn: ({ signal }) => getAdminUserStorageCapacity(userId, signal),
        gcTime: 0,
        staleTime: 0,
        retry: false,
    });
    const { user, statistics } = data ?? {};
    const storageCapacity = storageQuery.data?.capacity;
    const storageSegments = storageCapacity ? storageUsageSegments(storageCapacity) : null;
    const locked = user?.passwordLockedUntil && new Date(user.passwordLockedUntil).getTime() > Date.now();
    const formatTime = (value: string) => value ? new Date(value).toLocaleString(currentLanguageTag()) : translate("profile.noRecords");
    const formatPayment = (value: string) => `¥ ${creditAmount(value).toFixed(2)}`;
    const copyButton = (value: string, label: string) => (
        <Tooltip title={label}>
            <Button type="text" size="small" aria-label={label} icon={<Copy className="size-3.5" />} onClick={() => copyText(value)} />
        </Tooltip>
    );
    const help = (hint: string) => (
        <Tooltip title={hint} trigger={["hover", "focus", "click"]}>
            <button type="button" aria-label={hint} className="inline-flex cursor-help align-middle text-[var(--studio-muted)]!">
                <CircleHelp className="size-3.5" />
            </button>
        </Tooltip>
    );
    const field = (label: string, value: ReactNode) => (
        <div className="flex min-w-0 items-baseline gap-2">
            <dt className="w-20 shrink-0 text-[var(--studio-muted)]">{label}</dt>
            <dd className="mb-0! min-w-0 leading-6">{value}</dd>
        </div>
    );
    const metric = (label: string, value: string, hint?: string) => (
        <div>
            <dt className="flex items-center gap-1 text-xs text-[var(--studio-muted)]">{label}{hint && help(hint)}</dt>
            <dd className="mt-1! mb-0! text-base font-medium tabular-nums">{value}</dd>
        </div>
    );

    return (
        <Modal open centered title={translate("administration.userDetail")} width={704} onCancel={onClose} footer={null}
            styles={{ body: { maxHeight: "calc(100dvh - 120px)", overflowY: "auto" } }}>
            {isPending && <Skeleton active avatar paragraph={{ rows: 7 }} />}
            {isError && <Alert type="error" showIcon title={translate("administration.failedToLoadUserDetail")}
                action={<Button size="small" onClick={() => void refetch()}>{translate("profile.retry")}</Button>} />}
            {data && user && statistics && (
                <div className="divide-y divide-[var(--studio-line)] pr-1 text-sm text-[var(--studio-ink)] [overflow-wrap:anywhere]">
                    <section className="pt-2 pb-4">
                        <div className="flex items-center gap-3">
                            <Avatar size={44} src={user.avatar || undefined} icon={<UserRound className="size-5" />} className="shrink-0" />
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <strong className="text-base font-semibold"><span className="sr-only">{translate("profile.displayName")} </span>{user.nickname}</strong>
                                    <Tag>{user.role === "admin" ? translate("profile.administrator") : translate("profile.user")}</Tag>
                                    <Tag color={user.status === 1 ? "success" : "error"}>{user.status === 1 ? translate("administration.normal") : translate("administration.disable")}</Tag>
                                </div>
                                <div className="flex items-center gap-1 text-xs text-[var(--studio-muted)]">
                                    {translate("profile.userID")} <span className="tabular-nums">{user.id}</span>
                                    {copyButton(String(user.id), translate("administration.copyUserId"))}
                                </div>
                            </div>
                        </div>
                        <dl className="mt-4! mb-0! grid gap-x-5 gap-y-2 sm:grid-cols-2">
                            {field(translate("profile.username"), user.username)}
                            {field(translate("profile.email"), user.email ? (
                                <span className="inline-flex max-w-full items-center gap-1">
                                    <span>{user.email}</span>{copyButton(user.email, translate("administration.copyEmail"))}
                                </span>
                            ) : translate("administration.emailNotBound"))}
                            {field(translate("profile.registeredAt"), formatTime(data.registeredAt))}
                            {field(translate("profile.lastSignIn"), formatTime(user.lastLoginAt))}
                            {field(translate("administration.passwordLock"), locked && user.passwordLockedUntil
                                ? <Tag color="warning">{translate("administration.lockedUntil")} {formatTime(user.passwordLockedUntil)}</Tag>
                                : translate("administration.unlocked"))}
                            {field(translate("administration.accountRemark"), user.remark || translate("administration.none"))}
                        </dl>
                    </section>
                    <section className="py-4">
                        <h3 className="mb-3! text-sm font-semibold">{translate("administration.personalWallet")}</h3>
                        <dl className="mb-0! grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {metric(translate("administration.availableCredits"), formatCredits(user.creditBalance))}
                            {metric(translate("administration.totalConsumedCredits"), formatCredits(statistics.consumedCredits), translate("administration.consumptionHint"))}
                            {metric(translate("administration.totalPaidAmount"), formatPayment(statistics.totalPaidAmount))}
                            {metric(translate("administration.totalRechargeAmount"), formatPayment(statistics.rechargeAmount))}
                            {metric(translate("administration.imagePassAmount"), formatPayment(statistics.imagePassAmount))}
                        </dl>
                    </section>
                    <section className="py-4">
                        <div className="mb-3 flex items-center justify-between gap-2">
                            <h3 className="mb-0! text-sm font-semibold">{translate("administration.storageQuotaSection")}</h3>
                            <Button size="small" onClick={() => setStorageTarget({ userId: user.id, label: adminCreditUserLabel(user) })}>
                                {translate("administration.adjustStorage")}
                            </Button>
                        </div>
                        {storageQuery.isPending ? (
                            <Skeleton active title={false} paragraph={{ rows: 1 }} />
                        ) : storageQuery.isError ? (
                            <Alert
                                type="error"
                                showIcon
                                title={translate("administration.failedToLoadUserStorage")}
                                action={
                                    <Button size="small" onClick={() => void storageQuery.refetch()}>
                                        {translate("profile.retry")}
                                    </Button>
                                }
                            />
                        ) : storageCapacity && storageSegments ? (
                            <dl className="mb-0! grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {metric(translate("administration.storageUsedTotal"), `${formatStorageGigabytes(storageCapacity.usedBytes)} / ${formatStorageGigabytes(storageCapacity.totalBytes)} G`)}
                                {metric(translate("administration.storageFreeQuota"), `${formatStorageGigabytes(storageCapacity.freeBytes)} G`)}
                                {metric(translate("administration.storagePurchasedQuota"), `${formatStorageGigabytes(storageCapacity.purchasedBytes)} G`)}
                                {metric(translate("administration.storageAvailableQuota"), `${formatStorageGigabytes(storageSegments.availableBytes)} G`)}
                            </dl>
                        ) : null}
                    </section>
                    <section className="py-4">
                        <h3 className="mb-3! flex items-center gap-1.5 text-sm font-semibold">{translate("administration.usageSummary")}{help(translate("administration.taskCountHint"))}</h3>
                        <dl className="mb-0! grid grid-cols-3 gap-3">
                            {metric(translate("administration.successfulImageTasks"), statistics.imageTaskCount.toLocaleString(currentLanguageTag()))}
                            {metric(translate("administration.successfulVideoTasks"), statistics.videoTaskCount.toLocaleString(currentLanguageTag()))}
                            {metric(translate("administration.invitedUserCount"), statistics.invitedUserCount.toLocaleString(currentLanguageTag()))}
                        </dl>
                    </section>
                    <section className="pt-4">
                        <h3 className="mb-2! text-sm font-semibold">{translate("administration.thirdPartyAccounts")}</h3>
                        {data.linkedIdentities.length === 0 && <span className="text-[var(--studio-muted)]">{translate("profile.noLinkedAccounts")}</span>}
                        {data.linkedIdentities.map((identity) => {
                            const icon = oauth2ProviderIconPath(identity.providerId);
                            return (
                                <div key={identity.providerId} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                                    {icon && <img src={icon} alt="" className="size-4" />}
                                    <span className="font-medium">{identity.displayName}</span>
                                    {identity.nickname && <span>{identity.nickname}</span>}
                                    <span className="w-full text-xs text-[var(--studio-muted)] sm:ml-auto sm:w-auto">{translate("profile.linkedAt", { value0: formatTime(identity.linkedAt) })}</span>
                                </div>
                            );
                        })}
                    </section>
                </div>
            )}
            <UserStorageCapacityModal
                target={storageTarget}
                onClose={() => setStorageTarget(null)}
                onAdjusted={() => void storageQuery.refetch()}
            />
        </Modal>
    );
}
