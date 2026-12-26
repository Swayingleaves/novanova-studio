import test from "node:test";
import assert from "node:assert/strict";
import type { StorageCapacity } from "@/services/api/storage";
import {
    evaluateStorageQuotaForTask,
    inspectTaskTemporaryMedia,
    isTemporaryMediaItem,
    notifyTemporaryStorageTaskResult,
    resetStorageQuotaNoticeState,
    SUBMIT_WARNING_COOLDOWN_MS,
    useStorageQuotaNoticeStore,
    warnStorageBeforeGeneration,
} from "./storage-quota-notice";

function makeCapacity(totalBytes: string, usedBytes: string, reservedBytes = "0"): StorageCapacity {
    return {
        freeBytes: totalBytes,
        purchasedBytes: "0",
        totalBytes,
        usedBytes,
        reservedBytes,
        pendingDeletionBytes: "0",
        categories: [],
    };
}

test("isTemporaryMediaItem 准确区分云存储文件与临时外链", () => {
    assert.equal(isTemporaryMediaItem({ url: "https://provider.example/a.mp4", objectStorage: { key: "k", url: "https://cos.example/a.mp4" } }), false);
    assert.equal(isTemporaryMediaItem({ url: "https://provider.example/a.mp4", objectStorage: { key: "k" }, temporaryStorage: true }), false);
    assert.equal(isTemporaryMediaItem({ url: "https://provider.example/a.mp4", objectStorage: { url: "https://cos.example/a.mp4" } }), false);
    assert.equal(isTemporaryMediaItem({ url: "https://provider.example/a.mp4" }), true);
    assert.equal(isTemporaryMediaItem({ url: "http://provider.example/a.png", objectStorage: null }), true);
    assert.equal(isTemporaryMediaItem({ url: "", temporaryStorage: true }), true);
    assert.equal(isTemporaryMediaItem({ url: "data:image/png;base64,abc" }), false);
    assert.equal(isTemporaryMediaItem({ url: "" }), false);
    assert.equal(isTemporaryMediaItem(null), false);
});

test("evaluateStorageQuotaForTask 按任务类型识别已满与低容量", () => {
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "2000000000"), "video")?.level, "full");
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "1941977301"), "video")?.level, "low");
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "1800000000"), "video"), null);
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "1995000000"), "image")?.level, "low");
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "1980000000"), "image"), null);
    assert.equal(evaluateStorageQuotaForTask(makeCapacity("2000000000", "2000000000"), "text"), null);
    assert.equal(evaluateStorageQuotaForTask(null, "video"), null);
});

test("inspectTaskTemporaryMedia 识别 item 与 items 中的临时链接和配额标记", () => {
    assert.deepEqual(
        inspectTaskTemporaryMedia({
            id: "t1",
            taskType: "video",
            status: "success",
            resultData: { item: { url: "https://temp.example/v.mp4", temporaryStorage: true, storageQuotaExceeded: true } },
        }),
        { hasTemporary: true, quotaExceeded: true },
    );
    assert.deepEqual(
        inspectTaskTemporaryMedia({
            id: "t2",
            taskType: "image",
            status: "success",
            resultData: {
                items: [
                    { url: "https://cos.example/1.png", objectStorage: { key: "k1", url: "https://cos.example/1.png" } },
                    { url: "https://temp.example/2.png", temporaryStorage: true },
                ],
            },
        }),
        { hasTemporary: true, quotaExceeded: false },
    );
    assert.deepEqual(
        inspectTaskTemporaryMedia({
            id: "t3",
            taskType: "video",
            status: "running",
            resultData: { item: { url: "https://temp.example/v.mp4", temporaryStorage: true, storageQuotaExceeded: true } },
        }),
        { hasTemporary: false, quotaExceeded: false },
    );
    assert.deepEqual(
        inspectTaskTemporaryMedia({
            id: "t4",
            taskType: "video",
            status: "success",
            resultData: { item: { url: "https://cos.example/v.mp4", objectStorage: { key: "k1", url: "https://cos.example/v.mp4" } } },
        }),
        { hasTemporary: false, quotaExceeded: false },
    );
});

test("useStorageQuotaNoticeStore 支持提交冷却去重、完成按 taskId 去重与 scope 重置", () => {
    resetStorageQuotaNoticeState();
    const store = useStorageQuotaNoticeStore.getState();
    store.setScope("user-1:0");
    store.setCapacity(makeCapacity("2000000000", "2000000000"));

    warnStorageBeforeGeneration("video", 1_000);
    const firstSeq = useStorageQuotaNoticeStore.getState().seq;
    assert.equal(useStorageQuotaNoticeStore.getState().notice?.kind, "submitFull");

    // 冷却期内重复提交不应再次弹窗。
    warnStorageBeforeGeneration("image", 1_000 + SUBMIT_WARNING_COOLDOWN_MS - 1);
    assert.equal(useStorageQuotaNoticeStore.getState().seq, firstSeq);

    // 超过冷却期后允许再次提示。
    warnStorageBeforeGeneration("image", 1_000 + SUBMIT_WARNING_COOLDOWN_MS);
    assert.equal(useStorageQuotaNoticeStore.getState().seq, firstSeq + 1);

    notifyTemporaryStorageTaskResult({
        id: "task-abc",
        taskType: "video",
        status: "success",
        resultData: { item: { url: "https://temp.example/v.mp4", temporaryStorage: true, storageQuotaExceeded: true } },
    });
    const resultSeq = useStorageQuotaNoticeStore.getState().seq;
    assert.equal(useStorageQuotaNoticeStore.getState().notice?.kind, "resultQuota");

    // 相同 taskId 去重。
    notifyTemporaryStorageTaskResult({
        id: "task-abc",
        taskType: "video",
        status: "success",
        resultData: { item: { url: "https://temp.example/v.mp4", temporaryStorage: true, storageQuotaExceeded: true } },
    });
    assert.equal(useStorageQuotaNoticeStore.getState().seq, resultSeq);

    // 切换用户/团队作用域后清空状态并重置去重记录。
    useStorageQuotaNoticeStore.getState().openExpansionModal();
    useStorageQuotaNoticeStore.getState().setScope("user-2:0");
    assert.equal(useStorageQuotaNoticeStore.getState().capacity, null);
    assert.equal(useStorageQuotaNoticeStore.getState().notice, null);
    assert.equal(useStorageQuotaNoticeStore.getState().expansionModalOpen, false);

    notifyTemporaryStorageTaskResult({
        id: "task-abc",
        taskType: "video",
        status: "success",
        resultData: { item: { url: "https://temp.example/v.mp4", temporaryStorage: true, storageQuotaExceeded: true } },
    });
    assert.equal(useStorageQuotaNoticeStore.getState().notice?.taskId, "task-abc");
});
