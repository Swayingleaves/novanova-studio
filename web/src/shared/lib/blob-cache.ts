import localforage from "localforage";

/**
 * 创建按原始字节缓存远程媒体的 IndexedDB 缓存：命中本地缓存后不再请求对象存储，同一键的并发请求只发一次。
 *
 * @param storeName   localforage 存储名
 * @param cacheKey    由地址计算缓存键，返回空串表示不缓存
 * @param failureText 读取失败时的日志文案，缺省则静默
 */
export function createBlobCache(storeName: string, cacheKey: (url: string) => string, failureText?: string) {
    const store = localforage.createInstance({ name: "novanova-studio", storeName });
    const inflight = new Map<string, Promise<Blob | null>>();

    return function loadBlob(url: string): Promise<Blob | null> {
        const key = cacheKey(url);
        if (!key) return Promise.resolve(null);
        const current = inflight.get(key);
        if (current) return current;
        const task = (async () => {
            const cached = await store.getItem<Blob>(key).catch(() => null);
            if (cached instanceof Blob && cached.size > 0) return cached;
            try {
                const response = await fetch(url);
                if (!response.ok) return null;
                const blob = await response.blob();
                if (!blob.size) return null;
                await store.setItem(key, blob).catch(() => undefined);
                return blob;
            } catch (error) {
                if (failureText) console.error(failureText, key, error);
                return null;
            }
        })();
        inflight.set(key, task);
        void task.finally(() => {
            if (inflight.get(key) === task) inflight.delete(key);
        });
        return task;
    };
}
