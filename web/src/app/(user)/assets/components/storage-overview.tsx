"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Empty, Modal, Skeleton, Space, Tag, Tooltip } from "antd";
import { Cloud, History, Plus } from "lucide-react";
import { currentLanguageTag } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { storageCapacityChangedEvent } from "@/features/storage/capacity-events";
import { useStorageCapacity } from "@/features/storage/use-storage-capacity";
import { formatStorageFileBytes, formatStorageGigabytes, storageUsageSegments } from "@/features/storage/capacity-format";
import { StorageCapacityModal } from "@/features/storage/components/storage-capacity-modal";
import { listMyStorageCapacityRecords } from "@/services/api/storage";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

/** 两个资产页签共用真实容量总览、永久扩容入口与扩容记录弹窗。 */
export function StorageOverview() {
    const translate = useTranslation();
    const client = useQueryClient();
    const capacity = useStorageCapacity(true);
    const [expansionOpen, setExpansionOpen] = useState(false);
    const [recordsOpen, setRecordsOpen] = useState(false);
    const recordsQuery = useQuery({
        queryKey: ["storageCapacityRecords"],
        queryFn: listMyStorageCapacityRecords,
        enabled: recordsOpen,
        staleTime: 0,
    });
    const data = capacity.data;
    const usage = data ? storageUsageSegments(data) : null;

    useEffect(() => {
        const refresh = () => {
            void client.invalidateQueries({ queryKey: ["storageCapacityRecords"] });
        };
        window.addEventListener(storageCapacityChangedEvent, refresh);
        return () => window.removeEventListener(storageCapacityChangedEvent, refresh);
    }, [client]);

    return (
        <section className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 sm:p-5" aria-label={translate("storage.cloudStorage")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--studio-ink)]">
                    <Cloud className="size-4 text-[var(--studio-muted)]" aria-hidden />
                    {translate("storage.cloudStorage")}
                </h2>
                <Space size={8}>
                    <Button icon={<History className="size-4" aria-hidden />} onClick={() => setRecordsOpen(true)}>
                        {translate("storage.capacityRecords")}
                    </Button>
                    <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setExpansionOpen(true)}>
                        {translate("storage.expandCapacity")}
                    </Button>
                </Space>
            </div>
            {capacity.isError ? (
                <Alert
                    className="mt-4"
                    type="error"
                    showIcon
                    title={translate("storage.capacityLoadFailed")}
                    action={
                        <Button size="small" onClick={() => void capacity.refetch()}>
                            {translate("storage.retry")}
                        </Button>
                    }
                />
            ) : null}
            {data && usage ? (
                <div className="mt-4 space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
                        <p className="tabular-nums text-[var(--studio-ink)]">
                            <span className="text-2xl font-semibold">{formatStorageGigabytes(data.usedBytes)}</span>
                            <span className="ml-1 text-sm text-[var(--studio-muted)]">
                                {" "}
                                / {formatStorageGigabytes(data.totalBytes)} G {translate("storage.usedLabel")}
                            </span>
                        </p>
                        <p className="text-sm text-[var(--studio-muted)]">
                            {translate("storage.availableCapacity")} <span className="tabular-nums text-[var(--studio-ink)]">{formatStorageGigabytes(usage.availableBytes)} G</span>
                        </p>
                    </div>
                    <div
                        className="flex h-4 overflow-hidden rounded-sm bg-[var(--studio-surface-hover)]"
                        role="img"
                        aria-label={translate("storage.usageBarDescription", { value0: formatStorageGigabytes(data.usedBytes), value1: formatStorageGigabytes(data.totalBytes), value2: formatStorageGigabytes(data.reservedBytes) })}
                    >
                        {usage.categories.map((item, index) => (item.percentage > 0 ? <div key={item.category} className="h-full shrink-0" style={{ width: `${item.percentage}%`, backgroundColor: `var(--chart-${index + 1})` }} aria-hidden /> : null))}
                        {usage.reservedPercentage > 0 ? (
                            <div
                                className="h-full shrink-0 bg-[var(--studio-muted)]"
                                style={{ width: `${usage.reservedPercentage}%`, backgroundImage: "repeating-linear-gradient(135deg, transparent, transparent 3px, var(--studio-surface) 3px, var(--studio-surface) 5px)" }}
                                aria-hidden
                            />
                        ) : null}
                    </div>
                    <ul className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
                        {usage.categories.map((item, index) => (
                            <li key={item.category} className="min-w-0 text-xs">
                                <div className="flex items-center gap-1.5 text-[var(--studio-muted)]">
                                    <span className="size-2 shrink-0 rounded-xs" style={{ backgroundColor: `var(--chart-${index + 1})` }} aria-hidden />
                                    {translate(`storage.fileCategory_${item.category}`)}
                                </div>
                                <Tooltip title={translate("storage.fileCount", { value0: item.fileCount })}>
                                    <p className="mt-1 tabular-nums text-[var(--studio-ink)]">
                                        {formatStorageGigabytes(item.usedBytes)} G <span className="text-[var(--studio-muted)]">· {item.fileCount}</span>
                                    </p>
                                </Tooltip>
                            </li>
                        ))}
                        <li className="min-w-0 text-xs">
                            <p className="text-[var(--studio-muted)]">{translate("storage.reservedCapacity")}</p>
                            <p className="mt-1 tabular-nums text-[var(--studio-ink)]">{formatStorageGigabytes(data.reservedBytes)} G</p>
                        </li>
                    </ul>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--studio-line)] pt-3 text-xs text-[var(--studio-muted)]">
                        <span>
                            {translate("storage.freeCapacity")} {formatStorageGigabytes(data.freeBytes)} G
                        </span>
                        <span>
                            {translate("storage.purchasedCapacity")} {formatStorageGigabytes(data.purchasedBytes)} G
                        </span>
                        {data.pendingDeletionBytes !== "0" ? <span>{translate("storage.pendingDeletionCapacity", { value0: formatStorageGigabytes(data.pendingDeletionBytes) })}</span> : null}
                    </div>
                    {usage.exceededBytes !== "0" ? <Alert type="warning" showIcon title={translate("storage.exceededCapacity", { value0: formatStorageGigabytes(usage.exceededBytes) })} /> : null}
                </div>
            ) : !capacity.isError ? (
                <Skeleton className="mt-4" active paragraph={{ rows: 3 }} />
            ) : null}
            <StorageCapacityModal open={expansionOpen} onClose={() => setExpansionOpen(false)} />
            <Modal
                title={translate("storage.capacityRecords")}
                open={recordsOpen}
                centered
                width={600}
                style={{ maxWidth: "calc(100vw - 32px)" }}
                mask={{ closable: true }}
                footer={null}
                onCancel={() => setRecordsOpen(false)}
            >
                <div className="py-1">
                    {recordsQuery.isPending ? (
                        <Skeleton active paragraph={{ rows: 4 }} />
                    ) : recordsQuery.isError ? (
                        <Alert
                            type="error"
                            showIcon
                            title={translate("storage.capacityRecordsLoadFailed")}
                            action={
                                <Button size="small" onClick={() => void recordsQuery.refetch()}>
                                    {translate("storage.retry")}
                                </Button>
                            }
                        />
                    ) : !recordsQuery.data?.length ? (
                        <Empty description={translate("storage.noCapacityRecords")} />
                    ) : (
                        <div className="flex max-h-96 flex-col gap-2.5 overflow-y-auto pr-1">
                            {recordsQuery.data.map((record) => {
                                const isNegative = record.changeBytes.startsWith("-");
                                const absBytes = isNegative ? record.changeBytes.slice(1) : record.changeBytes;
                                const formattedSize = formatStorageFileBytes(absBytes);
                                const deltaLabel = `${isNegative ? "-" : "+"}${formattedSize}`;
                                const hasCredits = creditAmount(record.credits || "0").gt(0);
                                const summary =
                                    record.recordType === "purchase"
                                        ? record.title || translate("storage.permanentExpansion")
                                        : translate(isNegative ? "storage.capacityRecordAdminDeducted" : "storage.capacityRecordAdminAdded", { value0: formattedSize });
                                return (
                                    <div
                                        key={`${record.recordType}-${record.id}`}
                                        className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-2.5 text-sm"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                <Tag color={isNegative ? "red" : "green"} className="m-0! tabular-nums">
                                                    {deltaLabel}
                                                </Tag>
                                                <Tag color={record.recordType === "purchase" ? "blue" : "purple"} className="m-0!">
                                                    {translate(record.recordType === "purchase" ? "storage.capacityRecordTypePurchase" : "storage.capacityRecordTypeAdmin")}
                                                </Tag>
                                                <span className="font-medium text-[var(--studio-ink)]">{summary}</span>
                                            </div>
                                            <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                                                {hasCredits
                                                    ? translate("storage.capacityRecordDeductedCredits", { value0: creditText(record.credits) })
                                                    : translate("storage.capacityRecordFree")}
                                            </span>
                                        </div>
                                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--studio-muted)]">
                                            <span>{record.reason || "—"}</span>
                                            <span className="tabular-nums">{new Date(record.createdAt).toLocaleString(currentLanguageTag())}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </Modal>
        </section>
    );
}
