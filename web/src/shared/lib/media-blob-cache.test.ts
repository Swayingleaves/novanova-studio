import assert from "node:assert/strict";
import test from "node:test";

import {
    createMediaBlobCache,
    isAbortError,
    runWithConcurrency,
    type CacheLike,
    type CacheStorageLike,
    type MediaCacheMetaEntry,
    type MetadataStoreLike,
} from "./media-blob-cache.ts";

function makeBlob(byteLength: number, fill = 65, type = "video/mp4"): Blob {
    const data = new Uint8Array(byteLength);
    data.fill(fill);
    return new Blob([data], { type });
}

function createFakeQuotaError(): Error {
    const err = new Error("Quota exceeded");
    err.name = "QuotaExceededError";
    return err;
}

function createMockCacheStorage(options?: {
    onPut?: (url: string, response: Response, currentBytes: number) => void;
    failOpen?: Error;
}) {
    const cachesMap = new Map<string, Map<string, Response>>();
    const deletedCaches: string[] = [];

    const totalBytesIn = (bucket: Map<string, Response>) => {
        let sum = 0;
        for (const res of bucket.values()) {
            sum += Number(res.headers.get("Content-Length") || 0);
        }
        return sum;
    };

    const storage: CacheStorageLike = {
        async open(cacheName: string): Promise<CacheLike> {
            if (options?.failOpen) throw options.failOpen;
            let bucket = cachesMap.get(cacheName);
            if (!bucket) {
                bucket = new Map<string, Response>();
                cachesMap.set(cacheName, bucket);
            }
            const ref = bucket;
            return {
                async match(request: string) {
                    const hit = ref.get(request);
                    return hit ? hit.clone() : undefined;
                },
                async put(request: string, response: Response) {
                    options?.onPut?.(request, response, totalBytesIn(ref));
                    ref.set(request, response.clone());
                },
                async delete(request: string) {
                    return ref.delete(request);
                },
                async keys() {
                    return Array.from(ref.keys()).map((url) => ({ url }));
                },
            };
        },
        async delete(cacheName: string) {
            deletedCaches.push(cacheName);
            return cachesMap.delete(cacheName);
        },
    };

    return {
        storage,
        cachesMap,
        deletedCaches,
        getBucket(cacheName = "test-cache") {
            return cachesMap.get(cacheName) ?? new Map<string, Response>();
        },
    };
}

function createMockMetadataStore() {
    const data = new Map<string, Record<string, MediaCacheMetaEntry>>();
    const store: MetadataStoreLike<Record<string, MediaCacheMetaEntry>> = {
        async getItem(key: string) {
            const val = data.get(key);
            return val ? structuredClone(val) : null;
        },
        async setItem(key: string, value: Record<string, MediaCacheMetaEntry>) {
            data.set(key, structuredClone(value));
            return value;
        },
        async removeItem(key: string) {
            data.delete(key);
        },
    };
    return { store, data };
}

test("首次拉取走网络，同会话二次读取命中 L1，模拟刷新新实例命中 L2 并回填 L1", async () => {
    const { storage } = createMockCacheStorage();
    const { store } = createMockMetadataStore();
    let clock = 1000;
    let fetchCount = 0;

    const fetcher = async () => {
        fetchCount += 1;
        return makeBlob(100, 1);
    };

    const cache1 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
        now: () => clock,
    });

    const r1 = await cache1.getOrLoad("shot/a.mp4", fetcher);
    assert.equal(r1.fromCache, false);
    assert.equal(r1.layer, "network");
    assert.equal(r1.blob?.size, 100);
    assert.equal(fetchCount, 1);

    clock += 10;
    const r2 = await cache1.getOrLoad("shot/a.mp4", fetcher);
    assert.equal(r2.fromCache, true);
    assert.equal(r2.layer, "l1");
    assert.equal(r2.blob?.size, 100);
    assert.equal(fetchCount, 1);

    // 新建实例模拟浏览器刷新（L1 为空，共享 L2）。
    const cache2 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
        now: () => clock,
    });

    clock += 10;
    const r3 = await cache2.getOrLoad("shot/a.mp4", fetcher);
    assert.equal(r3.fromCache, true);
    assert.equal(r3.layer, "l2");
    assert.equal(r3.blob?.size, 100);
    assert.equal(fetchCount, 1);

    // 命中 L2 后应已回填 L1。
    const r4 = await cache2.getOrLoad("shot/a.mp4", fetcher);
    assert.equal(r4.fromCache, true);
    assert.equal(r4.layer, "l1");
    assert.equal(fetchCount, 1);
});

test("L1 与 L2 按 LRU 淘汰旧条目，命中刷新活跃度，超单文件上限跳过对应层", async () => {
    const { storage, getBucket } = createMockCacheStorage();
    const { store, data } = createMockMetadataStore();
    let clock = 1000;

    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
        l1MaxBytes: 250,
        l1MaxEntries: 10,
        l2MaxBytes: 250,
        l2MaxSingleFileBytes: 180,
        now: () => {
            clock += 10;
            return clock;
        },
    });

    await cache.getOrLoad("k1", async () => makeBlob(100, 1));
    await cache.getOrLoad("k2", async () => makeBlob(100, 2));

    // 访问 k1，使其比 k2 更新。
    const hitK1 = await cache.getOrLoad("k1", async () => makeBlob(100, 9));
    assert.equal(hitK1.layer, "l1");

    // 写入 k3 (100)，总字节超 250，应淘汰最久未用的 k2 而保留 k1 与 k3。
    await cache.getOrLoad("k3", async () => makeBlob(100, 3));
    const bucket = getBucket();
    assert.equal(bucket.size, 2);
    const index = data.get("index:v1")!;
    assert.ok(index["k1"]);
    assert.ok(!index["k2"]);
    assert.ok(index["k3"]);

    // 超过 l2MaxSingleFileBytes (180) 但未超过 l1MaxBytes (250) 时，跳过 L2，不清空现有 L2 条目。
    const bigRes = await cache.getOrLoad("big", async () => makeBlob(220, 4));
    assert.equal(bigRes.layer, "network");
    assert.equal(bigRes.blob?.size, 220);
    assert.ok(data.get("index:v1")!["k1"]);
    assert.ok(data.get("index:v1")!["k3"]);
    assert.ok(!data.get("index:v1")!["big"]);

    // 超过 l1MaxBytes (250) 时，跳过 L1/L2 直接返回，不清空现有缓存。
    let hugeFetch = 0;
    const hugeRes = await cache.getOrLoad("huge", async () => {
        hugeFetch += 1;
        return makeBlob(300, 5);
    });
    assert.equal(hugeRes.blob?.size, 300);
    assert.equal(hugeFetch, 1);
    const hugeRes2 = await cache.getOrLoad("huge", async () => {
        hugeFetch += 1;
        return makeBlob(300, 5);
    });
    assert.equal(hugeRes2.layer, "network");
    assert.equal(hugeFetch, 2);
});

test("QuotaExceededError 执行渐进退避淘汰后重试成功；持续失败或不可用时静默降级", async () => {
    let putAttempts = 0;
    const mock1 = createMockCacheStorage({
        onPut(_url, response) {
            putAttempts += 1;
            const len = Number(response.headers.get("Content-Length") || 0);
            if (len === 120 && putAttempts <= 3) {
                // 写入新文件第 1 次触发配额错误，淘汰后第 2 次重试成功。
                throw createFakeQuotaError();
            }
        },
    });
    const meta1 = createMockMetadataStore();
    let clock = 1000;
    const cache1 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: mock1.storage,
        metadataStore: meta1.store,
        l2MaxBytes: 1000,
        now: () => {
            clock += 10;
            return clock;
        },
    });

    await cache1.getOrLoad("old1", async () => makeBlob(100, 1));
    await cache1.getOrLoad("old2", async () => makeBlob(100, 2));
    const res = await cache1.getOrLoad("new1", async () => makeBlob(120, 3));
    assert.equal(res.blob?.size, 120);
    assert.equal(res.layer, "network");
    // 第 1 轮淘汰后重试写入成功，old1 被淘汰，new1 已写入索引。
    assert.ok(!meta1.data.get("index:v1")!["old1"]);
    assert.ok(meta1.data.get("index:v1")!["new1"]);

    // 持续抛 QuotaExceededError 时静默降级为纯 L1，不抛错。
    const mock2 = createMockCacheStorage({
        onPut() {
            throw createFakeQuotaError();
        },
    });
    const meta2 = createMockMetadataStore();
    const cache2 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: mock2.storage,
        metadataStore: meta2.store,
    });
    let calls = 0;
    const load2 = await cache2.getOrLoad("x", async () => {
        calls += 1;
        return makeBlob(50, 7);
    });
    assert.equal(load2.blob?.size, 50);
    const load2Hit = await cache2.getOrLoad("x", async () => {
        calls += 1;
        return makeBlob(50, 7);
    });
    assert.equal(load2Hit.layer, "l1");
    assert.equal(calls, 1);

    // caches 不可用（SecurityError / null）时同样静默降级。
    const cache3 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: null,
        metadataStore: null,
    });
    const load3 = await cache3.getOrLoad("y", async () => makeBlob(40, 8));
    assert.equal(load3.blob?.size, 40);
    const load3Hit = await cache3.getOrLoad("y", async () => makeBlob(40, 9));
    assert.equal(load3Hit.layer, "l1");
});

test("双向漂移自愈：自动清理幽灵索引、孤儿 Cache 条目以及 0 字节损坏缓存", async () => {
    const { storage, getBucket } = createMockCacheStorage();
    const { store, data } = createMockMetadataStore();
    const bucket = await storage.open("test-cache");

    // 预置：1 个孤儿条目（无索引）、1 个 0 字节损坏条目（有索引）、1 个幽灵索引（无 Cache）。
    await bucket.put("https://novanova-media-cache.local/v1/orphan", new Response(makeBlob(60, 1), {
        status: 200,
        headers: { "Content-Length": "60" },
    }));
    await bucket.put("https://novanova-media-cache.local/v1/zero", new Response(new Blob([]), {
        status: 200,
        headers: { "Content-Length": "0" },
    }));
    await store.setItem("index:v1", {
        ghost: { size: 90, lastUsedAt: 100 },
        zero: { size: 10, lastUsedAt: 200 },
    });

    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
    });

    let zeroFetched = 0;
    const zeroResult = await cache.getOrLoad("zero", async () => {
        zeroFetched += 1;
        return makeBlob(88, 3);
    });
    assert.equal(zeroResult.fromCache, false);
    assert.equal(zeroResult.layer, "network");
    assert.equal(zeroResult.blob?.size, 88);
    assert.equal(zeroFetched, 1);

    const actualBucket = getBucket();
    // 孤儿条目已被删除，幽灵索引已清除。
    assert.equal(actualBucket.has("https://novanova-media-cache.local/v1/orphan"), false);
    const indexAfter = data.get("index:v1")!;
    assert.equal("ghost" in indexAfter, false);
    assert.equal(indexAfter["zero"]?.size, 88);
});

test("同 Key 并发去重：单方取消不影响其他等待者，全部取消立即 abort 底层且不污染缓存", async () => {
    const { storage, getBucket } = createMockCacheStorage();
    const { store } = createMockMetadataStore();
    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
    });

    // 场景 A：A 与 B 并发请求同一 key，仅 A 取消 -> fetcher 只执行 1 次，A 抛 AbortError，B 正常拿到结果。
    let fetchCountA = 0;
    let signalA: AbortSignal | undefined;
    let resolveA!: (blob: Blob) => void;
    let markFetcherAStarted!: () => void;
    const fetcherAStarted = new Promise<void>((resolve) => {
        markFetcherAStarted = resolve;
    });
    const fetcherA = (sig: AbortSignal) => {
        fetchCountA += 1;
        signalA = sig;
        markFetcherAStarted();
        return new Promise<Blob>((resolve) => {
            resolveA = resolve;
        });
    };

    const ctrlA = new AbortController();
    const ctrlB = new AbortController();
    const pA = cache.getOrLoad("shared-key", fetcherA, ctrlA.signal);
    const pB = cache.getOrLoad("shared-key", fetcherA, ctrlB.signal);
    await fetcherAStarted;
    assert.equal(fetchCountA, 1);

    ctrlA.abort();
    await assert.rejects(() => pA, (err) => isAbortError(err));
    assert.equal(signalA?.aborted, false);

    resolveA(makeBlob(120, 5));
    const resB = await pB;
    assert.equal(resB.layer, "network");
    assert.equal(resB.blob?.size, 120);

    // 场景 B：全部 waiter 取消 -> 底层 signal 立即 aborted，且不写入缓存。
    let signalB: AbortSignal | undefined;
    let markFetcherBStarted!: () => void;
    const fetcherBStarted = new Promise<void>((resolve) => {
        markFetcherBStarted = resolve;
    });
    const fetcherB = (sig: AbortSignal) => {
        signalB = sig;
        markFetcherBStarted();
        return new Promise<Blob | null>((_resolve, reject) => {
            sig.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        });
    };

    const ctrlC = new AbortController();
    const ctrlD = new AbortController();
    const pC = cache.getOrLoad("cancel-all", fetcherB, ctrlC.signal);
    const pD = cache.getOrLoad("cancel-all", fetcherB, ctrlD.signal);
    await fetcherBStarted;
    ctrlC.abort();
    await assert.rejects(() => pC, (err) => isAbortError(err));
    assert.equal(signalB?.aborted, false);

    ctrlD.abort();
    await assert.rejects(() => pD, (err) => isAbortError(err));
    assert.equal(signalB?.aborted, true);
    assert.equal(getBucket().has("https://novanova-media-cache.local/v1/cancel-all"), false);
});

test("clear() 的 generation 竞态隔离：在途下载完成后不会污染已清空的 L1/L2", async () => {
    const { storage, getBucket, deletedCaches } = createMockCacheStorage();
    const { store, data } = createMockMetadataStore();
    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
    });

    await cache.getOrLoad("existing", async () => makeBlob(50, 1));
    assert.equal(getBucket().size, 1);

    let resolveInflight!: (blob: Blob) => void;
    const pendingLoad = cache.getOrLoad("inflight-before-clear", async () => {
        return new Promise<Blob>((resolve) => {
            resolveInflight = resolve;
        });
    });

    await cache.clear();
    assert.ok(deletedCaches.includes("test-cache"));
    assert.equal(data.size, 0);

    // 清空完成后，旧的在途下载才返回：调用者仍收到结果，但绝不能写回 L1/L2。
    resolveInflight(makeBlob(77, 2));
    const finished = await pendingLoad;
    assert.equal(finished.blob?.size, 77);

    let reloadCalled = false;
    const afterClear = await cache.getOrLoad("inflight-before-clear", async () => {
        reloadCalled = true;
        return makeBlob(99, 3);
    });
    assert.equal(reloadCalled, true);
    assert.equal(afterClear.layer, "network");
    assert.equal(afterClear.blob?.size, 99);
});

test("runWithConcurrency 控制最大并发数并在失败或取消时立即停止派发", async () => {
    let active = 0;
    let maxActive = 0;
    const completed: number[] = [];

    await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        completed.push(item);
    });

    assert.ok(maxActive <= 3, `expected maxActive <= 3, got ${maxActive}`);
    assert.equal(completed.length, 7);

    // 单任务失败时停止后续任务并抛首个错误。
    const startedOnError: number[] = [];
    await assert.rejects(
        () =>
            runWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
                startedOnError.push(item);
                if (item === 1) throw new Error("boom");
                await new Promise((resolve) => setTimeout(resolve, 20));
            }),
        /boom/,
    );
    assert.ok(startedOnError.length < 5);

    // 外部 signal 已中止时直接抛 AbortError。
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(
        () => runWithConcurrency([1, 2], 2, async () => undefined, ctrl.signal),
        (err) => isAbortError(err),
    );
});

test("clear() 清空 inflight，切号后新请求同 key 不复用旧在途请求并正常写入缓存", async () => {
    const { storage } = createMockCacheStorage();
    const { store } = createMockMetadataStore();
    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
    });

    let resolveOld!: (blob: Blob) => void;
    let oldStarted!: () => void;
    const oldStartedPromise = new Promise<void>((resolve) => {
        oldStarted = resolve;
    });
    const oldReq = cache.getOrLoad("shared", () => {
        oldStarted();
        return new Promise<Blob>((resolve) => {
            resolveOld = resolve;
        });
    });
    await oldStartedPromise;

    await cache.clear();

    let newFetchCalls = 0;
    const newReq = await cache.getOrLoad("shared", async () => {
        newFetchCalls += 1;
        return makeBlob(111, 9);
    });
    assert.equal(newFetchCalls, 1);
    assert.equal(newReq.blob?.size, 111);

    // 旧请求迟到完成，不应覆盖新账号已写入的缓存。
    resolveOld(makeBlob(222, 1));
    await oldReq;

    const hit = await cache.getOrLoad("shared", async () => {
        newFetchCalls += 1;
        return makeBlob(333, 2);
    });
    assert.equal(newFetchCalls, 1);
    assert.equal(hit.layer, "l1");
    assert.equal(hit.blob?.size, 111);
});

test("globalThis.caches getter 抛 SecurityError 或 open 失败时静默降级为纯 L1", async () => {
    const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const origCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
    Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });
    Object.defineProperty(globalThis, "caches", {
        configurable: true,
        get() {
            throw new DOMException("blocked", "SecurityError");
        },
    });
    try {
        const cache = createMediaBlobCache({ cacheName: "test-cache", metadataStore: null });
        let calls = 0;
        const r1 = await cache.getOrLoad("sec-err", async () => {
            calls += 1;
            return makeBlob(48, 5);
        });
        const r2 = await cache.getOrLoad("sec-err", async () => {
            calls += 1;
            return makeBlob(48, 6);
        });
        assert.equal(calls, 1);
        assert.equal(r1.blob?.size, 48);
        assert.equal(r2.layer, "l1");
        await cache.clear();
    } finally {
        if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
        else delete (globalThis as Record<string, unknown>).window;
        if (origCaches) Object.defineProperty(globalThis, "caches", origCaches);
        else delete (globalThis as Record<string, unknown>).caches;
    }

    const failOpenMock = createMockCacheStorage({
        failOpen: new DOMException("open denied", "SecurityError"),
    });
    const cache2 = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: failOpenMock.storage,
        metadataStore: null,
    });
    const res1 = await cache2.getOrLoad("open-err", async () => makeBlob(32, 4));
    const res2 = await cache2.getOrLoad("open-err", async () => makeBlob(32, 7));
    assert.equal(res1.blob?.size, 32);
    assert.equal(res2.layer, "l1");
});

test("同毫秒连续命中保持真实 LRU 淘汰顺序，且 delete(key) 同步清除 L1 与 L2", async () => {
    const { storage, getBucket } = createMockCacheStorage();
    const { store, data } = createMockMetadataStore();
    const cache = createMediaBlobCache({
        cacheName: "test-cache",
        cacheStorage: storage,
        metadataStore: store,
        l1MaxBytes: 250,
        l2MaxBytes: 250,
        now: () => 1000,
    });

    await cache.getOrLoad("a", async () => makeBlob(100, 1));
    await cache.getOrLoad("b", async () => makeBlob(100, 2));
    // 同毫秒内访问 a，使 b 成为最久未用。
    const hitA = await cache.getOrLoad("a", async () => makeBlob(100, 9));
    assert.equal(hitA.layer, "l1");

    await cache.getOrLoad("c", async () => makeBlob(100, 3));
    const idx = data.get("index:v1")!;
    assert.ok(idx["a"]);
    assert.ok(!idx["b"]);
    assert.ok(idx["c"]);

    await cache.delete("a");
    assert.equal(getBucket().has("https://novanova-media-cache.local/v1/a"), false);
    assert.equal("a" in data.get("index:v1")!, false);
    let refetchA = 0;
    const afterDel = await cache.getOrLoad("a", async () => {
        refetchA += 1;
        return makeBlob(100, 8);
    });
    assert.equal(refetchA, 1);
    assert.equal(afterDel.layer, "network");
});
