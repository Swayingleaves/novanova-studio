import assert from "node:assert/strict";
import test from "node:test";

import {
    BATCH_MERGE_WINDOW_MS,
    createTaskCompletionCoordinator,
    formatCompletionNotification,
    readTaskNotificationSettings,
    writeTaskNotificationSettings,
} from "./task-completion-notification";

function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
        getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
        removeItem: (key: string) => {
            map.delete(key);
        },
    };
}

function createFakeClock(start = 10_000) {
    let now = start;
    let nextId = 1;
    const timers = new Map<number, { at: number; callback: () => void }>();

    return {
        now: () => now,
        setTimeoutFn: (callback: () => void, ms: number) => {
            const id = nextId++;
            timers.set(id, { at: now + ms, callback });
            return id as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => {
            timers.delete(timer as unknown as number);
        },
        advanceBy: (ms: number) => {
            const target = now + ms;
            while (true) {
                const due = [...timers.entries()]
                    .filter(([, entry]) => entry.at <= target)
                    .sort((left, right) => left[1].at - right[1].at)[0];
                if (!due) break;
                const [id, entry] = due;
                timers.delete(id);
                now = entry.at;
                entry.callback();
            }
            now = target;
        },
    };
}

test("设置默认开启，并按 userId 隔离读写", () => {
    const storage = createMemoryStorage();
    assert.deepEqual(readTaskNotificationSettings("u1", storage), {
        soundEnabled: true,
        browserNotificationEnabled: true,
        permissionRequested: false,
    });

    writeTaskNotificationSettings(
        { soundEnabled: false, browserNotificationEnabled: true, permissionRequested: true },
        "u1",
        storage,
    );

    assert.deepEqual(readTaskNotificationSettings("u1", storage), {
        soundEnabled: false,
        browserNotificationEnabled: true,
        permissionRequested: true,
    });
    assert.deepEqual(readTaskNotificationSettings("u2", storage), {
        soundEnabled: true,
        browserNotificationEnabled: true,
        permissionRequested: false,
    });
});

test("格式化单任务与合并批次通知文案", () => {
    const singleVideo = formatCompletionNotification([
        { id: "t1", taskType: "video", generationSource: "videoPage" },
    ]);
    assert.equal(singleVideo.title, "视频生成已完成");
    assert.equal(singleVideo.body, "来自视频生成页面，请返回查看。");
    assert.equal(singleVideo.tag, "novanova-task-complete:t1");

    const singleComic = formatCompletionNotification([
        { id: "t2", taskType: "image", generationSource: "comicDrama" },
    ]);
    assert.equal(singleComic.title, "图片生成已完成");
    assert.equal(singleComic.body, "来自漫剧创作，请返回查看。");

    const mixedBatch = formatCompletionNotification([
        { id: "b", taskType: "video", generationSource: "canvas" },
        { id: "a", taskType: "image", generationSource: "imagePage" },
        { id: "c", taskType: "image", generationSource: "ecommerce" },
    ]);
    assert.equal(mixedBatch.title, "生成任务已完成");
    assert.equal(mixedBatch.body, "有 3 个任务已完成（2 个图片、1 个视频）。");
    assert.equal(mixedBatch.tag, "novanova-task-complete:a,b,c");
});

test("仅在图片和视频成功时触发，忽略文本、音频、失败和重复成功事件", () => {
    const storage = createMemoryStorage();
    const clock = createFakeClock();
    let soundCount = 0;
    const notifications: Array<{ title: string; body: string; tag: string }> = [];

    const coordinator = createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        tabId: "tab-a",
        isPageBackground: () => true,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });

    coordinator.handleCompletedTask({ id: "t-text", taskType: "text", status: "success" });
    coordinator.handleCompletedTask({ id: "t-audio", taskType: "audio", status: "success" });
    coordinator.handleCompletedTask({ id: "t-failed", taskType: "image", status: "failed" });
    coordinator.handleCompletedTask({ id: "t-canceled", taskType: "video", status: "canceled" });
    coordinator.handleCompletedTask({ id: "t-already", taskType: "image", status: "success" }, "success");
    coordinator.handleCompletedTask({ id: "t-viral-img", taskType: "image", status: "success", requestData: { generationSource: "viralClone" } });
    coordinator.handleCompletedTask({ id: "t-viral-vid", taskType: "video", status: "success", requestData: { generationSource: "viralClone" } });
    clock.advanceBy(BATCH_MERGE_WINDOW_MS + 500);

    assert.equal(soundCount, 0);
    assert.equal(notifications.length, 0);
});

test("跨标签页按 taskId 去重，并在 2 秒窗口内合并提示音和通知", () => {
    const storage = createMemoryStorage();
    const clock = createFakeClock();
    let soundCount = 0;
    const notifications: Array<{ title: string; body: string; tag: string }> = [];

    const createTab = (tabId: string, background: boolean) => createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        tabId,
        isPageBackground: () => background,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });

    const tabA = createTab("tab-a", true);
    const tabB = createTab("tab-b", true);

    tabA.handleCompletedTask({ id: "task-1", taskType: "image", status: "success", requestData: { generationSource: "imagePage" } });
    tabB.handleCompletedTask({ id: "task-1", taskType: "image", status: "success", requestData: { generationSource: "imagePage" } });
    clock.advanceBy(600);
    tabB.handleCompletedTask({ id: "task-2", taskType: "video", status: "success", requestData: { generationSource: "videoPage" } });

    assert.equal(soundCount, 0);
    assert.equal(notifications.length, 0);

    clock.advanceBy(BATCH_MERGE_WINDOW_MS);

    assert.equal(soundCount, 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].body, "有 2 个任务已完成（1 个图片、1 个视频）。");
});

test("前台可见时只播放提示音，不弹出桌面通知；关闭开关后静默", () => {
    const storage = createMemoryStorage();
    const clock = createFakeClock();
    let soundCount = 0;
    const notifications: Array<{ title: string; body: string; tag: string }> = [];

    const coordinator = createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        tabId: "tab-a",
        isPageBackground: () => false,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });

    coordinator.handleCompletedTask({ id: "task-fg", taskType: "video", status: "success", requestData: { generationSource: "canvas" } });
    clock.advanceBy(BATCH_MERGE_WINDOW_MS);

    assert.equal(soundCount, 1);
    assert.equal(notifications.length, 0);

    writeTaskNotificationSettings(
        { soundEnabled: false, browserNotificationEnabled: false, permissionRequested: true },
        "user-1",
        storage,
    );
    coordinator.handleCompletedTask({ id: "task-muted", taskType: "image", status: "success" });
    clock.advanceBy(BATCH_MERGE_WINDOW_MS);

    assert.equal(soundCount, 1);
    assert.equal(notifications.length, 0);
});

test("主标签页未冲刷时非主标签页兜底冲刷合并批次", () => {
    const storage = createMemoryStorage();
    const clock = createFakeClock();
    let soundCount = 0;
    const notifications: Array<{ title: string; body: string; tag: string }> = [];

    const tabA = createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: () => 0 as unknown as ReturnType<typeof setTimeout>,
        clearTimeoutFn: () => undefined,
        tabId: "tab-closed",
        isPageBackground: () => true,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });
    const tabB = createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        tabId: "tab-alive",
        isPageBackground: () => true,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });

    tabA.handleCompletedTask({ id: "task-x", taskType: "image", status: "success" });
    clock.advanceBy(400);
    tabB.handleCompletedTask({ id: "task-y", taskType: "image", status: "success" });

    clock.advanceBy(BATCH_MERGE_WINDOW_MS + 500);

    assert.equal(soundCount, 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].body, "有 2 个图片生成任务已完成。");
});

test("爆款复刻最终成片完成时触发提醒并跨标签页去重", () => {
    const storage = createMemoryStorage();
    const clock = createFakeClock();
    let soundCount = 0;
    const notifications: Array<{ title: string; body: string; tag: string }> = [];

    const createTab = (tabId: string) => createTaskCompletionCoordinator({
        getUserId: () => "user-1",
        getStorage: () => storage,
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        tabId,
        isPageBackground: () => true,
        playSound: () => { soundCount += 1; },
        showNotification: (payload) => { notifications.push(payload); },
        getPermission: () => "granted",
    });

    const tabA = createTab("tab-a");
    const tabB = createTab("tab-b");

    tabA.handleCompletedViralCloneJob("job-99");
    tabB.handleCompletedViralCloneJob("job-99");
    clock.advanceBy(BATCH_MERGE_WINDOW_MS);

    assert.equal(soundCount, 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].title, "视频生成已完成");
    assert.equal(notifications[0].body, "来自爆款复刻，请返回查看。");
    assert.equal(notifications[0].tag, "novanova-task-complete:viral-clone:job-99");
});
