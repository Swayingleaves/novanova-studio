import test from "node:test";
import assert from "node:assert/strict";
import type { StorageCapacity } from "@/services/api/storage";
import { formatStorageDeltaGigabytes, previewStorageCapacityAdjustment } from "./user-storage-capacity-utils";

function makeCapacity(freeBytes: string, purchasedBytes: string, usedBytes = "0"): StorageCapacity {
    const totalBytes = String(BigInt(freeBytes) + BigInt(purchasedBytes));
    return {
        freeBytes,
        purchasedBytes,
        totalBytes,
        usedBytes,
        reservedBytes: "0",
        pendingDeletionBytes: "0",
        categories: [],
    };
}

test("previewStorageCapacityAdjustment 正确计算正数扩容、合法扣减与超额扣减", () => {
    const capacity = makeCapacity("2000000000", "5000000000", "1900000000");

    assert.deepEqual(previewStorageCapacityAdjustment(capacity, 10), {
        nextPurchasedBytes: "15000000000",
        nextTotalBytes: "17000000000",
        exceedsPurchased: false,
    });
    assert.deepEqual(previewStorageCapacityAdjustment(capacity, -3), {
        nextPurchasedBytes: "2000000000",
        nextTotalBytes: "4000000000",
        exceedsPurchased: false,
    });
    assert.deepEqual(previewStorageCapacityAdjustment(capacity, -6), {
        nextPurchasedBytes: "-1000000000",
        nextTotalBytes: "1000000000",
        exceedsPurchased: true,
    });
    assert.equal(previewStorageCapacityAdjustment(capacity, 0), null);
    assert.equal(previewStorageCapacityAdjustment(capacity, null), null);
    assert.equal(previewStorageCapacityAdjustment(null, 5), null);
});

test("formatStorageDeltaGigabytes 正确格式化带符号容量变动", () => {
    assert.equal(formatStorageDeltaGigabytes("10000000000"), "+10 G");
    assert.equal(formatStorageDeltaGigabytes("-5000000000"), "-5 G");
    assert.equal(formatStorageDeltaGigabytes("1500000000"), "+1.5 G");
    assert.equal(formatStorageDeltaGigabytes("-250000000"), "-0.25 G");
});
