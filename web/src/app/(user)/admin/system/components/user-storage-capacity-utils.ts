import Decimal from "decimal.js";
import type { StorageCapacity } from "@/services/api/storage";

/** 1 G 等于十亿字节，与后端永久容量口径一致。 */
export const STORAGE_GIGABYTE_BYTES = 1_000_000_000;

/** 管理员弹窗中常用的快捷扩容档位（单位 G）。 */
export const STORAGE_ADJUSTMENT_PRESETS = [1, 5, 10, 50, 100] as const;

export type StorageAdjustmentPreview = {
    nextPurchasedBytes: string;
    nextTotalBytes: string;
    exceedsPurchased: boolean;
};

/**
 * 预览按整数 G 调整后的永久扩容与总容量；变动为空或为 0 时返回 null。
 */
export function previewStorageCapacityAdjustment(
    capacity: StorageCapacity | null | undefined,
    changeGigabytes: number | null | undefined,
): StorageAdjustmentPreview | null {
    if (!capacity || changeGigabytes === null || changeGigabytes === undefined || !Number.isInteger(changeGigabytes) || changeGigabytes === 0) {
        return null;
    }
    const delta = new Decimal(changeGigabytes).mul(STORAGE_GIGABYTE_BYTES);
    const nextPurchased = new Decimal(capacity.purchasedBytes).plus(delta);
    const nextTotal = new Decimal(capacity.freeBytes).plus(nextPurchased);
    return {
        nextPurchasedBytes: nextPurchased.toFixed(0),
        nextTotalBytes: nextTotal.toFixed(0),
        exceedsPurchased: nextPurchased.lt(0),
    };
}

/**
 * 将容量变动字节数格式化为带符号的 G 字符串（如 +10 G / -5 G）。
 */
export function formatStorageDeltaGigabytes(changeBytes: string): string {
    const gigabytes = new Decimal(changeBytes).div(STORAGE_GIGABYTE_BYTES).toDecimalPlaces(2);
    const prefix = gigabytes.gt(0) ? "+" : "";
    return `${prefix}${gigabytes.toString()} G`;
}
