import assert from "node:assert/strict";
import test from "node:test";

import { createDeduplicatedLoader, startPageActivityPolling } from "./page-activity-polling.ts";

type ScheduledTimer = {
    id: number;
    runAt: number;
    handler: () => void;
    cancelled: boolean;
};

function createFakeClockEnv(initialVisible = true) {
    let nowMs = 0;
    let visible = initialVisible;
    let nextTimerId = 1;
    const timers: ScheduledTimer[] = [];
    const visibilityListeners = new Set<() => void>();
    const activityListeners = new Set<() => void>();

    const env = {
        now: () => nowMs,
        isVisible: () => visible,
        setTimeout: (handler: () => void, ms: number) => {
            const timer: ScheduledTimer = {
                id: nextTimerId++,
                runAt: nowMs + Math.max(0, ms),
                handler,
                cancelled: false,
            };
            timers.push(timer);
            return timer.id as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimeout: (handle: ReturnType<typeof setTimeout>) => {
            const id = handle as unknown as number;
            const target = timers.find((item) => item.id === id);
            if (target) target.cancelled = true;
        },
        addVisibilityListener: (handler: () => void) => {
            visibilityListeners.add(handler);
            return () => visibilityListeners.delete(handler);
        },
        addActivityListener: (handler: () => void) => {
            activityListeners.add(handler);
            return () => activityListeners.delete(handler);
        },
    };

    const advanceBy = (ms: number) => {
        const targetNow = nowMs + ms;
        while (true) {
            const pending = timers
                .filter((item) => !item.cancelled && item.runAt <= targetNow)
                .sort((a, b) => a.runAt - b.runAt || a.id - b.id);
            const next = pending[0];
            if (!next) break;
            next.cancelled = true;
            nowMs = next.runAt;
            next.handler();
        }
        nowMs = targetNow;
    };

    const setVisible = (nextVisible: boolean) => {
        visible = nextVisible;
        visibilityListeners.forEach((listener) => listener());
    };

    const emitActivity = () => {
        activityListeners.forEach((listener) => listener());
    };

    return {
        env,
        advanceBy,
        setVisible,
        emitActivity,
    };
}

test("createDeduplicatedLoader 并发单飞去重与冷却窗口控制", async () => {
    let nowMs = 1_000;
    let calls = 0;
    let resolvePending: ((value: number) => void) | null = null;

    const loader = createDeduplicatedLoader(
        () => {
            calls += 1;
            return new Promise<number>((resolve) => {
                resolvePending = resolve;
            });
        },
        8_000,
        () => nowMs,
    );

    const p1 = loader();
    const p2 = loader();
    assert.equal(calls, 1);

    resolvePending!(42);
    assert.deepEqual(await Promise.all([p1, p2]), [42, 42]);

    // 冷却期内非强制调用跳过真实请求
    nowMs += 3_000;
    assert.equal(await loader(), 42);
    assert.equal(calls, 1);

    // 强制调用绕过冷却期
    const pForce = loader({ force: true });
    assert.equal(calls, 2);
    resolvePending!(99);
    assert.equal(await pForce, 99);

    // 冷却期结束后重新发起请求
    nowMs += 8_000;
    const pAfterCooldown = loader();
    assert.equal(calls, 3);
    resolvePending!(100);
    assert.equal(await pAfterCooldown, 100);
});

test("createDeduplicatedLoader 请求失败不计入冷却时间", async () => {
    let nowMs = 1_000;
    let calls = 0;

    const loader = createDeduplicatedLoader(
        async () => {
            calls += 1;
            if (calls === 1) {
                throw new Error("network error");
            }
            return "ok";
        },
        8_000,
        () => nowMs,
    );

    await assert.rejects(() => loader(), /network error/);
    nowMs += 500;
    assert.equal(await loader(), "ok");
    assert.equal(calls, 2);
});

test("startPageActivityPolling 后台隐藏时暂停，切回可见时立即刷新并恢复", () => {
    const clock = createFakeClockEnv(true);
    let ticks = 0;

    const stop = startPageActivityPolling({
        intervalMs: 60_000,
        idleTimeoutMs: 10 * 60_000,
        immediate: false,
        onTick: () => {
            ticks += 1;
        },
        env: clock.env,
    });

    clock.advanceBy(60_000);
    assert.equal(ticks, 1);

    // 切到后台并经过 5 分钟：不应再触发轮询
    clock.setVisible(false);
    clock.advanceBy(5 * 60_000);
    assert.equal(ticks, 1);

    // 切回前台：立即触发一次，并在 60 秒后继续按周期触发
    clock.setVisible(true);
    assert.equal(ticks, 2);

    clock.advanceBy(60_000);
    assert.equal(ticks, 3);

    stop();
    clock.advanceBy(120_000);
    assert.equal(ticks, 3);
});

test("startPageActivityPolling 连续无交互达到阈值时暂停，有交互后立即恢复", () => {
    const clock = createFakeClockEnv(true);
    let ticks = 0;

    const stop = startPageActivityPolling({
        intervalMs: 60_000,
        idleTimeoutMs: 10 * 60_000,
        immediate: false,
        onTick: () => {
            ticks += 1;
        },
        env: clock.env,
    });

    // 前 9 分钟共触发 9 次轮询，第 10 分钟到达挂机阈值后暂停第 10 次轮询
    clock.advanceBy(10 * 60_000);
    assert.equal(ticks, 9);

    // 再过 10 分钟仍处于挂机状态，不再增加
    clock.advanceBy(10 * 60_000);
    assert.equal(ticks, 9);

    // 用户重新产生交互：立即触发一次并恢复 60 秒轮询
    clock.emitActivity();
    assert.equal(ticks, 10);

    clock.advanceBy(60_000);
    assert.equal(ticks, 11);

    stop();
});

test("startPageActivityPolling intervalMs 为 0 时仅在恢复活跃时刷新", () => {
    const clock = createFakeClockEnv(true);
    let ticks = 0;

    const stop = startPageActivityPolling({
        intervalMs: 0,
        idleTimeoutMs: 10 * 60_000,
        immediate: false,
        onTick: () => {
            ticks += 1;
        },
        env: clock.env,
    });

    clock.advanceBy(5 * 60_000);
    assert.equal(ticks, 0);

    clock.setVisible(false);
    clock.advanceBy(60_000);
    clock.setVisible(true);
    assert.equal(ticks, 1);

    stop();
});
