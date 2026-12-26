import assert from "node:assert/strict";
import test from "node:test";

import { createCanvasMediaLoadQueue } from "./canvas-media-load-queue";

test("并发媒体加载队列遵守并发上限并唤醒等待者", () => {
    const queue = createCanvasMediaLoadQueue(2, 5_000);
    const granted: string[] = [];

    const first = queue.acquire("normal", () => granted.push("first"));
    const second = queue.acquire("normal", () => granted.push("second"));
    const third = queue.acquire("normal", () => granted.push("third"));

    assert.deepEqual(granted, ["first", "second"]);
    assert.deepEqual(queue.getStats(), { active: 2, queued: 1 });

    // 重复释放同一个槽位不应提前释放其他任务占用的槽位。
    first.release();
    first.release();
    assert.deepEqual(granted, ["first", "second", "third"]);
    assert.deepEqual(queue.getStats(), { active: 2, queued: 0 });

    second.release();
    third.release();
    assert.deepEqual(queue.getStats(), { active: 0, queued: 0 });
});

test("高优先级项插队到普通项之前，promote 可提升等待中的任务", () => {
    const queue = createCanvasMediaLoadQueue(1, 5_000);
    const granted: string[] = [];

    const active = queue.acquire("high", () => granted.push("active"));
    const normalA = queue.acquire("normal", () => granted.push("normalA"));
    const normalB = queue.acquire("normal", () => granted.push("normalB"));
    const highA = queue.acquire("high", () => granted.push("highA"));

    normalB.promote();
    assert.deepEqual(granted, ["active"]);

    active.release();
    assert.deepEqual(granted, ["active", "highA"]);
    highA.release();
    assert.deepEqual(granted, ["active", "highA", "normalB"]);
    normalB.release();
    assert.deepEqual(granted, ["active", "highA", "normalB", "normalA"]);
    normalA.release();
    assert.deepEqual(queue.getStats(), { active: 0, queued: 0 });
});

test("等待项释放后会从队列移除，不占并发槽位", () => {
    const queue = createCanvasMediaLoadQueue(1, 5_000);
    const granted: string[] = [];

    const first = queue.acquire("high", () => granted.push("first"));
    const canceled = queue.acquire("high", () => granted.push("canceled"));
    const next = queue.acquire("normal", () => granted.push("next"));

    canceled.release();
    assert.deepEqual(queue.getStats(), { active: 1, queued: 1 });

    first.release();
    assert.deepEqual(granted, ["first", "next"]);
    next.release();
    assert.deepEqual(queue.getStats(), { active: 0, queued: 0 });
});

test("槽位超时后自动释放并唤醒后续等待者", async () => {
    const queue = createCanvasMediaLoadQueue(1, 30);
    const granted: string[] = [];

    queue.acquire("normal", () => granted.push("first"));
    const second = queue.acquire("normal", () => granted.push("second"));

    assert.deepEqual(granted, ["first"]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(granted, ["first", "second"]);
    second.release();
    assert.deepEqual(queue.getStats(), { active: 0, queued: 0 });
});
