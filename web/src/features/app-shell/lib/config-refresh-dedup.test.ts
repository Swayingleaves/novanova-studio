import assert from "node:assert/strict";
import test from "node:test";

import { createDeduplicatedLoader } from "../../../shared/lib/page-activity-polling.ts";

test("切回工作台连续触发 visibilitychange 与 focus（并发在途）仅发送一次配置请求", async () => {
    let calls = 0;
    let resolveFetch!: (value: string) => void;
    const loader = createDeduplicatedLoader(
        () => {
            calls += 1;
            return new Promise<string>((resolve) => {
                resolveFetch = resolve;
            });
        },
        3_000,
    );

    const first = loader();
    const second = loader();
    assert.equal(calls, 1);

    resolveFetch("ok");
    const [r1, r2] = await Promise.all([first, second]);
    assert.equal(r1, "ok");
    assert.equal(r2, "ok");
});

test("切回工作台先完成 visibilitychange 再触发 focus 时命中短冷却窗口，不重复请求", async () => {
    let nowMs = 1_000;
    let calls = 0;
    const loader = createDeduplicatedLoader(
        async () => {
            calls += 1;
            return `v${calls}`;
        },
        3_000,
        () => nowMs,
    );

    // 首次加载
    assert.equal(await loader(), "v1");
    assert.equal(calls, 1);

    // 超过冷却窗口后切回页面，连续触发 visibilitychange 与 focus
    nowMs = 10_000;
    assert.equal(await loader(), "v2");
    nowMs = 10_200;
    assert.equal(await loader(), "v2");
    assert.equal(calls, 2);

    // 主动刷新传入 force: true，立即绕过冷却窗口
    assert.equal(await loader({ force: true }), "v3");
    assert.equal(calls, 3);
});

test("配置请求失败时不写入冷却窗口，允许立即重试", async () => {
    let nowMs = 5_000;
    let calls = 0;
    const loader = createDeduplicatedLoader(
        async () => {
            calls += 1;
            if (calls === 1) {
                throw new Error("network error");
            }
            return "recovered";
        },
        3_000,
        () => nowMs,
    );

    await assert.rejects(() => loader(), /network error/);
    assert.equal(calls, 1);

    // 仅过 100ms 仍可立即重试成功
    nowMs = 5_100;
    assert.equal(await loader(), "recovered");
    assert.equal(calls, 2);
});
