"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, Input, InputNumber, Modal, Skeleton, Space, Tag } from "antd";
import { currentLanguageTag } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { notifyStorageCapacityChanged } from "@/features/storage/capacity-events";
import { formatStorageGigabytes, storageUsageSegments } from "@/features/storage/capacity-format";
import { adjustAdminUserStorageCapacity, getAdminUserStorageCapacity } from "@/services/api/storage";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { formatStorageDeltaGigabytes, previewStorageCapacityAdjustment, STORAGE_ADJUSTMENT_PRESETS } from "./user-storage-capacity-utils";

export type UserStorageCapacityTarget = {
    userId: number;
    label: string;
};

/** 管理员查看并手动增减用户永久云存储容量的弹窗。 */
export function UserStorageCapacityModal({
    target,
    onClose,
    onAdjusted,
}: {
    target: UserStorageCapacityTarget | null;
    onClose: () => void;
    onAdjusted?: () => void;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [changeGigabytes, setChangeGigabytes] = useState<number | null>(null);
    const [deductCredits, setDeductCredits] = useState<string | null>(null);
    const [reason, setReason] = useState("");
    const [saving, setSaving] = useState(false);

    const query = useQuery({
        queryKey: ["admin-user-storage-capacity", target?.userId],
        queryFn: ({ signal }) => getAdminUserStorageCapacity(target!.userId, signal),
        enabled: Boolean(target),
        gcTime: 0,
        staleTime: 0,
        retry: false,
    });

    useEffect(() => {
        if (!target) return;
        setChangeGigabytes(null);
        setDeductCredits(null);
        setReason("");
    }, [target?.userId]);

    useEffect(() => {
        if (changeGigabytes !== null && changeGigabytes < 0 && deductCredits !== null) {
            setDeductCredits(null);
        }
    }, [changeGigabytes, deductCredits]);

    const capacity = query.data?.capacity;
    const adjustments = query.data?.adjustments ?? [];
    const segments = capacity ? storageUsageSegments(capacity) : null;
    const preview = previewStorageCapacityAdjustment(capacity, changeGigabytes);
    const exceedsPurchased = Boolean(preview?.exceedsPurchased);
    const isShrinking = changeGigabytes !== null && changeGigabytes < 0;
    const normalizedDeductCredits = !isShrinking && deductCredits && creditAmount(deductCredits).gt(0) ? deductCredits : undefined;
    const canSubmit = Boolean(target && capacity && changeGigabytes !== null && Number.isInteger(changeGigabytes) && changeGigabytes !== 0 && !exceedsPurchased && reason.trim());

    const submit = async () => {
        if (!target || !capacity) return;
        if (changeGigabytes === null || !Number.isInteger(changeGigabytes) || changeGigabytes === 0 || !reason.trim()) {
            message.warning(translate("administration.enterNonzeroStorageChangeAndReason"));
            return;
        }
        if (exceedsPurchased) {
            message.error(translate("administration.storageDeductionExceedsPurchased", { value0: formatStorageGigabytes(capacity.purchasedBytes) }));
            return;
        }
        setSaving(true);
        try {
            await adjustAdminUserStorageCapacity({
                userId: target.userId,
                changeGigabytes,
                reason: reason.trim(),
                ...(normalizedDeductCredits ? { deductCredits: normalizedDeductCredits } : {}),
            });
            notifyStorageCapacityChanged();
            message.success(translate("administration.userStorageAdjusted"));
            setChangeGigabytes(null);
            setDeductCredits(null);
            setReason("");
            onAdjusted?.();
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToAdjustUserStorage"));
        } finally {
            setSaving(false);
        }
    };

    const title = translate("administration.adjustStorageTitle", {
        value0: target ? `：${target.label}` : "",
    });

    return (
        <Modal
            title={title}
            open={Boolean(target)}
            centered
            width={560}
            style={{ maxWidth: "calc(100vw - 32px)" }}
            confirmLoading={saving}
            closable={!saving}
            mask={{ closable: !saving }}
            onCancel={() => !saving && onClose()}
            onOk={() => void submit()}
            okText={translate("administration.confirmAdjustment")}
            cancelText={translate("administration.cancel")}
            okButtonProps={{ disabled: !canSubmit }}
        >
            <div className="flex flex-col gap-4 py-1 text-sm text-[var(--studio-ink)]">
                {query.isPending ? (
                    <Skeleton active paragraph={{ rows: 4 }} />
                ) : query.isError ? (
                    <Alert
                        type="error"
                        showIcon
                        title={query.error instanceof Error ? query.error.message : translate("administration.failedToLoadUserStorage")}
                        action={
                            <Button size="small" onClick={() => void query.refetch()}>
                                {translate("administration.reload")}
                            </Button>
                        }
                    />
                ) : capacity && segments ? (
                    <>
                        <div className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3 sm:grid-cols-4">
                            <div>
                                <div className="text-xs text-[var(--studio-muted)]">{translate("administration.storageUsedTotal")}</div>
                                <div className="mt-1 font-medium tabular-nums">
                                    {formatStorageGigabytes(capacity.usedBytes)} / {formatStorageGigabytes(capacity.totalBytes)} G
                                </div>
                            </div>
                            <div>
                                <div className="text-xs text-[var(--studio-muted)]">{translate("administration.storageFreeQuota")}</div>
                                <div className="mt-1 font-medium tabular-nums">{formatStorageGigabytes(capacity.freeBytes)} G</div>
                            </div>
                            <div>
                                <div className="text-xs text-[var(--studio-muted)]">{translate("administration.storagePurchasedQuota")}</div>
                                <div className="mt-1 font-medium tabular-nums">{formatStorageGigabytes(capacity.purchasedBytes)} G</div>
                            </div>
                            <div>
                                <div className="text-xs text-[var(--studio-muted)]">{translate("administration.storageAvailableQuota")}</div>
                                <div className="mt-1 font-medium tabular-nums">{formatStorageGigabytes(segments.availableBytes)} G</div>
                            </div>
                        </div>

                        {segments.exceededBytes !== "0" ? (
                            <Alert
                                type="warning"
                                showIcon
                                title={translate("storage.exceededCapacity", { value0: formatStorageGigabytes(segments.exceededBytes) })}
                            />
                        ) : null}

                        <div>
                            <label className="mb-2 block text-sm text-[var(--studio-text)]">
                                {translate("administration.storageAdjustmentDeltaLabel")}
                            </label>
                            <Space size={[6, 6]} wrap className="mb-2">
                                {STORAGE_ADJUSTMENT_PRESETS.map((preset) => (
                                    <Button
                                        key={preset}
                                        size="small"
                                        type={changeGigabytes === preset ? "primary" : "default"}
                                        disabled={saving}
                                        onClick={() => setChangeGigabytes(preset)}
                                    >
                                        +{preset} G
                                    </Button>
                                ))}
                            </Space>
                            <InputNumber
                                value={changeGigabytes}
                                min={-1_000_000}
                                max={1_000_000}
                                precision={0}
                                suffix="G"
                                disabled={saving}
                                className="w-full!"
                                placeholder={translate("administration.storageAdjustmentDeltaPlaceholder")}
                                onChange={(value) => setChangeGigabytes(typeof value === "number" ? value : null)}
                            />
                            {preview ? (
                                <p className={`mt-1.5 mb-0! text-xs tabular-nums ${exceedsPurchased ? "text-red-500" : "text-[var(--studio-muted)]"}`}>
                                    {exceedsPurchased
                                        ? translate("administration.storageDeductionExceedsPurchased", { value0: formatStorageGigabytes(capacity.purchasedBytes) })
                                        : translate("administration.storageAfterAdjustmentPreview", {
                                              value0: formatStorageGigabytes(preview.nextTotalBytes),
                                              value1: formatStorageGigabytes(preview.nextPurchasedBytes),
                                          })}
                                </p>
                            ) : null}
                        </div>

                        <div>
                            <label className="mb-2 block text-sm text-[var(--studio-text)]">
                                {translate("administration.storageAdjustmentCreditsLabel")}
                            </label>
                            <InputNumber<string>
                                stringMode
                                value={isShrinking ? null : deductCredits}
                                min="0"
                                precision={6}
                                disabled={saving || isShrinking}
                                className="w-full!"
                                placeholder={translate("administration.storageAdjustmentCreditsPlaceholder")}
                                onChange={(value) => setDeductCredits(value === null || value === "" ? null : String(value))}
                            />
                            <p className="mt-1.5 mb-0! text-xs text-[var(--studio-muted)]">
                                {translate(isShrinking ? "administration.storageAdjustmentCreditsDisabledHint" : "administration.storageAdjustmentCreditsHint")}
                            </p>
                        </div>

                        <div className="pb-2">
                            <label className="mb-2 block text-sm text-[var(--studio-text)]">
                                {translate("administration.storageAdjustmentReasonLabel")}
                            </label>
                            <Input.TextArea
                                value={reason}
                                maxLength={200}
                                showCount
                                disabled={saving}
                                placeholder={translate("administration.storageAdjustmentReasonPlaceholder")}
                                autoSize={{ minRows: 2, maxRows: 4 }}
                                onChange={(event) => setReason(event.target.value)}
                            />
                        </div>

                        <div className="border-t border-[var(--studio-line)] pt-3">
                            <div className="mb-2 text-xs font-medium text-[var(--studio-muted)]">
                                {translate("administration.storageAdjustmentHistory")}
                            </div>
                            {adjustments.length === 0 ? (
                                <div className="text-xs text-[var(--studio-muted)]">{translate("administration.noStorageAdjustments")}</div>
                            ) : (
                                <div className="flex max-h-44 flex-col gap-2 overflow-y-auto pr-1">
                                    {adjustments.map((item) => {
                                        const isPositive = !item.changeBytes.startsWith("-");
                                        return (
                                            <div
                                                key={item.id}
                                                className="flex items-start justify-between gap-3 rounded-md border border-[var(--studio-line)] px-3 py-2 text-xs"
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <Tag color={isPositive ? "green" : "red"} className="m-0! tabular-nums">
                                                            {formatStorageDeltaGigabytes(item.changeBytes)}
                                                        </Tag>
                                                        <Tag color={creditAmount(item.deductedCredits || "0").gt(0) ? "orange" : "default"} className="m-0! tabular-nums">
                                                            {creditAmount(item.deductedCredits || "0").gt(0)
                                                                ? translate("storage.capacityRecordDeductedCredits", { value0: creditText(item.deductedCredits) })
                                                                : translate("storage.capacityRecordFree")}
                                                        </Tag>
                                                        <span className="truncate font-medium text-[var(--studio-ink)]">{item.reason}</span>
                                                    </div>
                                                    <div className="mt-1 text-[var(--studio-muted)]">
                                                        {item.operatorName} · {new Date(item.createdAt).toLocaleString(currentLanguageTag())}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </>
                ) : null}
            </div>
        </Modal>
    );
}
