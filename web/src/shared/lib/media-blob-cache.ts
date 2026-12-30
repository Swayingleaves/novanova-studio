import localforage from "localforage";

const DEFAULT_CACHE_NAME = "novanova-synthesis-media-v1";
const DEFAULT_META_STORE_NAME = "synthesis_media_cache_meta";
const META_INDEX_KEY = "index:v1";
const CACHE_KEY_ORIGIN = "https://novanova-media-cache.local/v1/";

const DEFAULT_L1_MAX_BYTES = 150 * 1024 * 1024;
const DEFAULT_L1_MAX_ENTRIES = 30;
const DEFAULT_L2_MAX_BYTES = 500 * 1024 * 1024;
const DEFAULT_L2_MAX_SINGLE_FILE_BYTES = 100 * 1024 * 1024;
const META_PERSIST_THROTTLE_MS = 2000;
const MAX_QUOTA_RETRY_ROUNDS = 3;

export type MediaBlobCacheLayer = "l1" | "l2" | "network" | "none";

export type MediaBlobLoadResult = {
    blob: Blob | null;
    fromCache: boolean;
    layer: MediaBlobCacheLayer;
};

export type MediaCacheMetaEntry = {
    size: number;
    lastUsedAt: number;
};

export type CacheLike = {
    match(request: string): Promise<Response | undefined>;
    put(request: string, response: Response): Promise<void>;
    delete(request: string): Promise<boolean>;
    keys(): Promise<readonly { url: string }[]>;
};

export type CacheStorageLike = {
    open(cacheName: string): Promise<CacheLike>;
    delete(cacheName: string): Promise<boolean>;
};

export type MetadataStoreLike<T> = {
    getItem(key: string): Promise<T | null>;
    setItem(key: string, value: T): Promise<unknown>;
    removeItem(key: string): Promise<void>;
};

export type MediaBlobCacheOptions = {
    cacheName?: string;
    metaStoreName?: string;
    l1MaxBytes?: number;
    l1MaxEntries?: number;
    l2MaxBytes?: number;
    l2MaxSingleFileBytes?: number;
    cacheStorage?: CacheStorageLike | null;
    metadataStore?: MetadataStoreLike<Record<string, MediaCacheMetaEntry>> | null;
    now?: () => number;
};

type L1Entry = {
    blob: Blob;
    size: number;
    lastUsedAt: number;
};

type InflightEntry = {
    generation: number;
    controller: AbortController;
    promise: Promise<MediaBlobLoadResult>;
    activeWaiters: number;
    settled: boolean;
};

/** 构造统一的取消异常，与前端 AbortError 判断保持一致。 */
export function createSynthesisAbortError(message = "已取消成片合成"): DOMException {
    return new DOMException(message, "AbortError");
}

/** 判断异常是否为取消异常（DOMException AbortError）。 */
export function isAbortError(error: unknown): boolean {
    if (error instanceof DOMException && error.name === "AbortError") return true;
    if (typeof error === "object" && error !== null && "name" in error) {
        return (error as { name?: unknown }).name === "AbortError";
    }
    return false;
}

function isQuotaExceededError(error: unknown): boolean {
    if (typeof error !== "object" || error === null) return false;
    const candidate = error as { name?: unknown; code?: unknown };
    return (
        candidate.name === "QuotaExceededError"
        || candidate.name === "NS_ERROR_DOM_QUOTA_REACHED"
        || candidate.code === 22
        || candidate.code === 1014
    );
}

function toCacheUrl(key: string): string {
    return `${CACHE_KEY_ORIGIN}${encodeURIComponent(key)}`;
}

function fromCacheUrl(url: string): string | null {
    if (!url.startsWith(CACHE_KEY_ORIGIN)) return null;
    try {
        return decodeURIComponent(url.slice(CACHE_KEY_ORIGIN.length));
    } catch {
        return null;
    }
}

function createSyntheticResponse(blob: Blob): Response {
    return new Response(blob, {
        status: 200,
        headers: {
            "Content-Type": blob.type || "application/octet-stream",
            "Content-Length": String(blob.size),
        },
    });
}

function getDefaultCacheStorage(): CacheStorageLike | null {
    try {
        if (typeof window === "undefined" || typeof globalThis.caches === "undefined") {
            return null;
        }
        return globalThis.caches as unknown as CacheStorageLike;
    } catch {
        // 严格隐私模式、沙箱 iframe 或非安全上下文中访问 caches getter 本身可能抛 SecurityError。
        return null;
    }
}

function createDefaultMetadataStore(storeName: string): MetadataStoreLike<Record<string, MediaCacheMetaEntry>> | null {
    if (typeof window === "undefined") return null;
    try {
        return localforage.createInstance({
            name: "novanova-studio",
            storeName,
        }) as unknown as MetadataStoreLike<Record<string, MediaCacheMetaEntry>>;
    } catch {
        return null;
    }
}

/**
 * 以有界并发执行异步任务列表；若外部 signal 取消或任意任务抛出错误，
 * 立即停止派发后续任务并将首个异常抛出。
 */
export async function runWithConcurrency<T>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>,
    signal?: AbortSignal,
): Promise<void> {
    if (signal?.aborted) {
        throw createSynthesisAbortError();
    }
    if (items.length === 0) return;

    const workerCount = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
    let nextIndex = 0;
    let firstError: unknown = null;
    let hasError = false;

    const runWorker = async () => {
        while (!hasError) {
            if (signal?.aborted) {
                if (!hasError) {
                    hasError = true;
                    firstError = createSynthesisAbortError();
                }
                return;
            }
            const currentIndex = nextIndex;
            if (currentIndex >= items.length) return;
            nextIndex += 1;
            try {
                await worker(items[currentIndex], currentIndex);
            } catch (error) {
                if (!hasError) {
                    hasError = true;
                    firstError = error;
                }
                return;
            }
        }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (hasError) throw firstError;
}

/**
 * 创建两级媒体二进制缓存（L1 内存 LRU + L2 Cache Storage 持久化）。
 * 支持串行化元数据维护、双向漂移自愈、配额退避淘汰、同键并发去重及登出竞态隔离。
 */
export function createMediaBlobCache(options: MediaBlobCacheOptions = {}) {
    const cacheName = options.cacheName ?? DEFAULT_CACHE_NAME;
    const metaStoreName = options.metaStoreName ?? DEFAULT_META_STORE_NAME;
    const l1MaxBytes = options.l1MaxBytes ?? DEFAULT_L1_MAX_BYTES;
    const l1MaxEntries = options.l1MaxEntries ?? DEFAULT_L1_MAX_ENTRIES;
    const l2MaxBytes = options.l2MaxBytes ?? DEFAULT_L2_MAX_BYTES;
    const l2MaxSingleFileBytes = options.l2MaxSingleFileBytes ?? DEFAULT_L2_MAX_SINGLE_FILE_BYTES;
    const now = options.now ?? (() => Date.now());

    const hasExplicitCacheStorage = "cacheStorage" in options;
    const hasExplicitMetadataStore = "metadataStore" in options;
    let cachedMetaStore: MetadataStoreLike<Record<string, MediaCacheMetaEntry>> | null | undefined;

    const getCacheStorage = (): CacheStorageLike | null => {
        return hasExplicitCacheStorage ? (options.cacheStorage ?? null) : getDefaultCacheStorage();
    };

    const getMetadataStore = (): MetadataStoreLike<Record<string, MediaCacheMetaEntry>> | null => {
        if (hasExplicitMetadataStore) return options.metadataStore ?? null;
        if (cachedMetaStore === undefined) {
            cachedMetaStore = createDefaultMetadataStore(metaStoreName);
        }
        return cachedMetaStore;
    };

    const l1 = new Map<string, L1Entry>();
    const inflight = new Map<string, InflightEntry>();
    let metaMap = new Map<string, MediaCacheMetaEntry>();
    let metaLoaded = false;
    let lastMetaPersistAt = 0;
    let metaDirty = false;
    let metaVersion = 0;
    let generation = 0;
    let metaQueue: Promise<void> = Promise.resolve();

    const markMetaDirty = (): void => {
        metaDirty = true;
        metaVersion += 1;
    };

    const promoteMetaEntry = (key: string, entry: MediaCacheMetaEntry): void => {
        metaMap.delete(key);
        metaMap.set(key, entry);
    };

    const enqueueMetaTask = <T>(task: () => Promise<T>): Promise<T> => {
        const run = metaQueue.then(task, task);
        metaQueue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    };

    const totalL1Bytes = (): number => {
        let total = 0;
        for (const entry of l1.values()) total += entry.size;
        return total;
    };

    const evictL1Overflow = (keepKey?: string): void => {
        while (l1.size > l1MaxEntries || (l1.size > 0 && totalL1Bytes() > l1MaxBytes)) {
            let oldestKey: string | null = null;
            let oldestAt = Number.POSITIVE_INFINITY;
            for (const [entryKey, entry] of l1.entries()) {
                if (entryKey === keepKey) continue;
                if (entry.lastUsedAt < oldestAt) {
                    oldestAt = entry.lastUsedAt;
                    oldestKey = entryKey;
                }
            }
            if (!oldestKey) break;
            l1.delete(oldestKey);
        }
    };

    const putL1 = (key: string, blob: Blob): void => {
        if (!key || !blob || blob.size <= 0) return;
        // 超单层上限直接跳过写入，避免单文件把其他热缓存全部驱逐。
        if (blob.size > l1MaxBytes || l1MaxEntries <= 0) return;
        l1.delete(key);
        l1.set(key, { blob, size: blob.size, lastUsedAt: now() });
        evictL1Overflow(key);
    };

    const getL1 = (key: string): Blob | null => {
        const entry = l1.get(key);
        if (!entry) return null;
        if (!entry.blob || entry.blob.size <= 0) {
            l1.delete(key);
            return null;
        }
        const currentTime = now();
        entry.lastUsedAt = currentTime;
        // 移至 Map 队尾以保证同毫秒连续命中时仍按真实 LRU 顺序淘汰。
        l1.delete(key);
        l1.set(key, entry);
        // 同步刷新内存中的 L2 LRU 活跃时间戳（零磁盘 IO），防止热条目在 L2 淘汰时被误判为最旧。
        const meta = metaMap.get(key);
        if (meta) {
            meta.lastUsedAt = currentTime;
            promoteMetaEntry(key, meta);
            markMetaDirty();
        }
        return entry.blob;
    };

    const openL2Cache = async (): Promise<CacheLike | null> => {
        const storage = getCacheStorage();
        if (!storage) return null;
        try {
            return await storage.open(cacheName);
        } catch {
            return null;
        }
    };

    const totalL2Bytes = (): number => {
        let total = 0;
        for (const entry of metaMap.values()) {
            total += Math.max(0, Number.isFinite(entry.size) ? entry.size : 0);
        }
        return total;
    };

    const persistMetaLocked = async (force = false): Promise<void> => {
        const currentTime = now();
        if (!force && !metaDirty) return;
        if (!force && currentTime - lastMetaPersistAt < META_PERSIST_THROTTLE_MS) return;
        const store = getMetadataStore();
        if (!store) {
            metaDirty = false;
            lastMetaPersistAt = currentTime;
            return;
        }
        const versionSnapshot = metaVersion;
        const serialized: Record<string, MediaCacheMetaEntry> = {};
        for (const [entryKey, entry] of metaMap.entries()) {
            serialized[entryKey] = { size: entry.size, lastUsedAt: entry.lastUsedAt };
        }
        try {
            await store.setItem(META_INDEX_KEY, serialized);
            lastMetaPersistAt = currentTime;
            // 仅在持久化期间没有新的元数据变更时才清零脏标记，避免覆盖并发 getL1 更新。
            if (metaVersion === versionSnapshot) {
                metaDirty = false;
            }
        } catch {
            // 隐私模式或存储受限时静默降级，不中断主流程。
        }
    };

    const ensureMetaInitializedLocked = async (cache: CacheLike, expectedGeneration: number): Promise<boolean> => {
        if (expectedGeneration !== generation) return false;
        if (metaLoaded) return true;

        const nextMeta = new Map<string, MediaCacheMetaEntry>();
        const store = getMetadataStore();
        if (store) {
            try {
                const stored = await store.getItem(META_INDEX_KEY);
                if (stored && typeof stored === "object") {
                    for (const [entryKey, entry] of Object.entries(stored)) {
                        if (
                            entry
                            && typeof entry === "object"
                            && Number.isFinite(entry.size)
                            && entry.size > 0
                            && Number.isFinite(entry.lastUsedAt)
                        ) {
                            nextMeta.set(entryKey, { size: entry.size, lastUsedAt: entry.lastUsedAt });
                        }
                    }
                }
            } catch {
                // 元数据不可读时从空索引起步，由下方对账回收孤儿条目。
            }
        }

        if (expectedGeneration !== generation) return false;

        let changed = false;
        try {
            const requests = await cache.keys();
            if (expectedGeneration !== generation) return false;
            const actualKeys = new Set<string>();
            for (const req of requests) {
                const parsedKey = fromCacheUrl(req.url);
                if (!parsedKey) continue;
                actualKeys.add(parsedKey);
                if (!nextMeta.has(parsedKey)) {
                    // Cache 中有但索引缺失的孤儿条目直接删除，避免不可控空间泄漏。
                    await cache.delete(toCacheUrl(parsedKey)).catch(() => false);
                }
            }
            for (const entryKey of Array.from(nextMeta.keys())) {
                if (!actualKeys.has(entryKey)) {
                    // 索引中有但已被浏览器回收的幽灵条目直接剔除。
                    nextMeta.delete(entryKey);
                    changed = true;
                }
            }
        } catch {
            // cache.keys() 异常时不阻断，继续按已有索引工作。
        }

        if (expectedGeneration !== generation) return false;
        metaMap = nextMeta;
        metaLoaded = true;
        if (changed) {
            markMetaDirty();
            await persistMetaLocked(true);
        }
        return true;
    };

    const deleteOldestEntriesLocked = async (
        cache: CacheLike,
        shouldContinue: (removedBytes: number, removedCount: number, remainingCount: number) => boolean,
        excludeKey?: string,
    ): Promise<number> => {
        const candidates = Array.from(metaMap.entries())
            .filter(([entryKey]) => entryKey !== excludeKey)
            .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);

        let removedBytes = 0;
        let removedCount = 0;
        for (const [entryKey, entry] of candidates) {
            if (!shouldContinue(removedBytes, removedCount, candidates.length - removedCount)) break;
            await cache.delete(toCacheUrl(entryKey)).catch(() => false);
            metaMap.delete(entryKey);
            removedBytes += Math.max(0, entry.size);
            removedCount += 1;
            markMetaDirty();
        }
        return removedBytes;
    };

    const readFromL2 = async (key: string, expectedGeneration: number): Promise<Blob | null> => {
        return enqueueMetaTask(async () => {
            if (expectedGeneration !== generation) return null;
            const cache = await openL2Cache();
            if (!cache) return null;
            const ready = await ensureMetaInitializedLocked(cache, expectedGeneration);
            if (!ready) return null;

            const cacheUrl = toCacheUrl(key);
            let response: Response | undefined;
            try {
                response = await cache.match(cacheUrl);
            } catch {
                return null;
            }
            if (expectedGeneration !== generation) return null;

            if (!response) {
                // 索引存在但 Cache 实际已缺失，立即剔除幽灵记录。
                if (metaMap.delete(key)) {
                    markMetaDirty();
                    await persistMetaLocked(true);
                }
                return null;
            }

            let blob: Blob;
            try {
                blob = await response.blob();
            } catch {
                await cache.delete(cacheUrl).catch(() => false);
                if (metaMap.delete(key)) {
                    markMetaDirty();
                    await persistMetaLocked(true);
                }
                return null;
            }

            if (expectedGeneration !== generation) return null;

            if (!blob || blob.size <= 0) {
                // 空体/损坏缓存直接删除并回源重拉。
                await cache.delete(cacheUrl).catch(() => false);
                if (metaMap.delete(key)) {
                    markMetaDirty();
                    await persistMetaLocked(true);
                }
                return null;
            }

            const existing = metaMap.get(key);
            const currentTime = now();
            if (!existing) {
                // 命中 Cache 但索引缺失时补录元数据，并在超限时执行淘汰。
                promoteMetaEntry(key, { size: blob.size, lastUsedAt: currentTime });
                markMetaDirty();
                if (totalL2Bytes() > l2MaxBytes) {
                    await deleteOldestEntriesLocked(
                        cache,
                        () => totalL2Bytes() > l2MaxBytes,
                        key,
                    );
                }
                await persistMetaLocked(true);
            } else {
                existing.size = blob.size;
                existing.lastUsedAt = currentTime;
                promoteMetaEntry(key, existing);
                markMetaDirty();
                await persistMetaLocked(false);
            }

            return blob;
        });
    };

    const writeToL2 = async (
        key: string,
        blob: Blob,
        expectedGeneration: number,
        signal?: AbortSignal,
    ): Promise<void> => {
        if (!key || !blob || blob.size <= 0 || signal?.aborted) return;
        if (blob.size > l2MaxSingleFileBytes || blob.size > l2MaxBytes) return;

        await enqueueMetaTask(async () => {
            if (expectedGeneration !== generation || signal?.aborted) return;
            const cache = await openL2Cache();
            if (!cache) return;
            const ready = await ensureMetaInitializedLocked(cache, expectedGeneration);
            if (!ready || signal?.aborted) return;

            const cacheUrl = toCacheUrl(key);
            const prevSize = metaMap.get(key)?.size ?? 0;
            const currentTotal = Math.max(0, totalL2Bytes() - prevSize);

            if (currentTotal + blob.size > l2MaxBytes) {
                await deleteOldestEntriesLocked(
                    cache,
                    () => Math.max(0, totalL2Bytes() - (metaMap.get(key)?.size ?? 0)) + blob.size > l2MaxBytes,
                    key,
                );
                if (expectedGeneration !== generation || signal?.aborted) return;
            }

            let written = false;
            for (let round = 0; round < MAX_QUOTA_RETRY_ROUNDS; round += 1) {
                if (expectedGeneration !== generation || signal?.aborted) return;
                try {
                    await cache.put(cacheUrl, createSyntheticResponse(blob));
                    written = true;
                    break;
                } catch (error) {
                    if (!isQuotaExceededError(error) || round === MAX_QUOTA_RETRY_ROUNDS - 1) {
                        break;
                    }
                    const currentBytes = totalL2Bytes();
                    if (round === 0) {
                        // 第 1 轮：释放至少 max(当前文件大小, 总量的 25%)。
                        const targetRelease = Math.max(blob.size, currentBytes * 0.25);
                        const removed = await deleteOldestEntriesLocked(
                            cache,
                            (removedBytes) => removedBytes < targetRelease,
                            key,
                        );
                        if (removed <= 0) break;
                    } else {
                        // 第 2 轮：释放最旧的 50% 条目（至少 1 条）。
                        const totalCandidates = Array.from(metaMap.keys()).filter((k) => k !== key).length;
                        const targetCount = Math.max(1, Math.ceil(totalCandidates * 0.5));
                        const removed = await deleteOldestEntriesLocked(
                            cache,
                            (_removedBytes, removedCount) => removedCount < targetCount,
                            key,
                        );
                        if (removed <= 0) break;
                    }
                }
            }

            if (expectedGeneration !== generation || signal?.aborted) {
                // 写期间发生了登出/清空或全部等待者取消，立刻回滚防止脏数据残留。
                if (written) {
                    await cache.delete(cacheUrl).catch(() => false);
                }
                return;
            }

            if (written) {
                promoteMetaEntry(key, { size: blob.size, lastUsedAt: now() });
                markMetaDirty();
                await persistMetaLocked(true);
            } else if (metaDirty) {
                await persistMetaLocked(true);
            }
        });
    };

    const waitForInflight = (
        key: string,
        entry: InflightEntry,
        callerSignal?: AbortSignal,
    ): Promise<MediaBlobLoadResult> => {
        if (callerSignal?.aborted) {
            return Promise.reject(createSynthesisAbortError());
        }
        entry.activeWaiters += 1;

        return new Promise<MediaBlobLoadResult>((resolve, reject) => {
            let released = false;

            const onAbort = () => {
                if (released || entry.settled) return;
                released = true;
                entry.activeWaiters = Math.max(0, entry.activeWaiters - 1);
                if (entry.activeWaiters === 0) {
                    if (inflight.get(key) === entry) inflight.delete(key);
                    entry.controller.abort();
                }
                reject(createSynthesisAbortError());
            };

            if (callerSignal) {
                callerSignal.addEventListener("abort", onAbort, { once: true });
            }

            entry.promise.then(
                (result) => {
                    if (callerSignal) callerSignal.removeEventListener("abort", onAbort);
                    if (released) return;
                    released = true;
                    resolve(result);
                },
                (error) => {
                    if (callerSignal) callerSignal.removeEventListener("abort", onAbort);
                    if (released) return;
                    released = true;
                    reject(error);
                },
            );
        });
    };

    const getOrLoad = (
        key: string,
        fetcher: (signal: AbortSignal) => Promise<Blob | null>,
        signal?: AbortSignal,
    ): Promise<MediaBlobLoadResult> => {
        if (!key) {
            if (signal?.aborted) return Promise.reject(createSynthesisAbortError());
            const controller = new AbortController();
            const onAbort = () => controller.abort();
            if (signal) signal.addEventListener("abort", onAbort, { once: true });
            return fetcher(controller.signal)
                .then((blob) => {
                    if (signal?.aborted) throw createSynthesisAbortError();
                    if (!blob || blob.size <= 0) return { blob: null, fromCache: false, layer: "none" as const };
                    return { blob, fromCache: false, layer: "network" as const };
                })
                .finally(() => {
                    if (signal) signal.removeEventListener("abort", onAbort);
                });
        }

        if (signal?.aborted) {
            return Promise.reject(createSynthesisAbortError());
        }

        const l1Hit = getL1(key);
        if (l1Hit) {
            return Promise.resolve({ blob: l1Hit, fromCache: true, layer: "l1" });
        }

        const existingInflight = inflight.get(key);
        if (existingInflight && existingInflight.generation === generation) {
            return waitForInflight(key, existingInflight, signal);
        }

        const capturedGeneration = generation;
        const controller = new AbortController();
        const entry: InflightEntry = {
            generation: capturedGeneration,
            controller,
            promise: Promise.resolve({ blob: null, fromCache: false, layer: "none" }),
            activeWaiters: 0,
            settled: false,
        };

        entry.promise = (async (): Promise<MediaBlobLoadResult> => {
            const l2Hit = await readFromL2(key, capturedGeneration);
            if (controller.signal.aborted) {
                throw createSynthesisAbortError();
            }
            if (l2Hit) {
                if (capturedGeneration === generation) {
                    putL1(key, l2Hit);
                }
                return { blob: l2Hit, fromCache: true, layer: "l2" };
            }

            const downloaded = await fetcher(controller.signal);
            if (controller.signal.aborted) {
                throw createSynthesisAbortError();
            }
            if (!downloaded || downloaded.size <= 0) {
                return { blob: null, fromCache: false, layer: "none" };
            }
            // 仅在未触发登出/清空且未被中止时写回两级缓存，避免跨账号污染。
            if (capturedGeneration === generation) {
                putL1(key, downloaded);
                await writeToL2(key, downloaded, capturedGeneration, controller.signal);
            }
            return { blob: downloaded, fromCache: false, layer: "network" };
        })().finally(() => {
            entry.settled = true;
            if (inflight.get(key) === entry) {
                inflight.delete(key);
            }
        });

        inflight.set(key, entry);
        return waitForInflight(key, entry, signal);
    };

    const remove = async (key: string): Promise<void> => {
        if (!key) return;
        l1.delete(key);
        const expectedGeneration = generation;
        await enqueueMetaTask(async () => {
            if (expectedGeneration !== generation) return;
            const cache = await openL2Cache();
            if (cache) {
                await cache.delete(toCacheUrl(key)).catch(() => false);
                const ready = await ensureMetaInitializedLocked(cache, expectedGeneration);
                if (ready && metaMap.delete(key)) {
                    markMetaDirty();
                    await persistMetaLocked(true);
                }
            } else if (metaMap.delete(key)) {
                markMetaDirty();
                await persistMetaLocked(true);
            }
        });
    };

    const clear = async (): Promise<void> => {
        generation += 1;
        l1.clear();
        // 清空 inflight，确保登出/切号后新账号同 key 请求不会复用旧账号的在途请求。
        inflight.clear();
        metaMap = new Map<string, MediaCacheMetaEntry>();
        metaLoaded = false;
        metaDirty = false;
        metaVersion += 1;
        lastMetaPersistAt = 0;

        await enqueueMetaTask(async () => {
            const storage = getCacheStorage();
            if (storage) {
                try {
                    await storage.delete(cacheName);
                } catch {
                    // 静默忽略浏览器缓存删除异常。
                }
            }
            const store = getMetadataStore();
            if (store) {
                try {
                    await store.removeItem(META_INDEX_KEY);
                } catch {
                    // 静默忽略元数据删除异常。
                }
            }
        });
    };

    return {
        getOrLoad,
        delete: remove,
        clear,
    };
}

/** 漫剧合成成片默认两级本地媒体缓存单例（L1=150MB/30条，L2=500MB/单文件≤100MB）。 */
export const synthesisMediaCache = createMediaBlobCache();
