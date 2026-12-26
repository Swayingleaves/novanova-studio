/** 画布主区图片与视频封面的并发加载上限，避免同时抢占同一对象存储域名连接池。 */
export const MAX_CONCURRENT_CANVAS_IMAGE_LOADS = 6;

/** 单个媒体加载槽位的最长占用时间，防止异常挂起永久占槽。 */
export const CANVAS_IMAGE_LOAD_TIMEOUT_MS = 20_000;

export type CanvasMediaLoadPriority = "high" | "normal";

export type CanvasMediaLoadSlotHandle = {
    release: () => void;
    promote: () => void;
};

type Waiter = {
    priority: CanvasMediaLoadPriority;
    grant: () => void;
};

/**
 * 创建可隔离测试的并发媒体加载队列。
 * high 优先级项（视口附近）排在 normal 项之前，视口外项不会被永久阻断。
 */
export function createCanvasMediaLoadQueue(
    maxConcurrent = MAX_CONCURRENT_CANVAS_IMAGE_LOADS,
    timeoutMs = CANVAS_IMAGE_LOAD_TIMEOUT_MS,
) {
    let active = 0;
    const waiters: Waiter[] = [];

    const insertWaiter = (waiter: Waiter) => {
        if (waiter.priority === "high") {
            const firstNormalIndex = waiters.findIndex((item) => item.priority === "normal");
            if (firstNormalIndex >= 0) {
                waiters.splice(firstNormalIndex, 0, waiter);
                return;
            }
        }
        waiters.push(waiter);
    };

    const acquire = (priority: CanvasMediaLoadPriority, onGranted: () => void): CanvasMediaLoadSlotHandle => {
        let released = false;
        let granted = false;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        const release = () => {
            if (released) return;
            released = true;
            if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
                timeoutId = undefined;
            }
            if (granted) {
                granted = false;
                active = Math.max(0, active - 1);
                const next = waiters.shift();
                if (next) next.grant();
            } else {
                const index = waiters.indexOf(waiter);
                if (index >= 0) waiters.splice(index, 1);
            }
        };

        const waiter: Waiter = {
            priority,
            grant: () => {
                if (released) return;
                granted = true;
                active += 1;
                timeoutId = setTimeout(release, timeoutMs);
                onGranted();
            },
        };

        const promote = () => {
            if (released || granted || waiter.priority === "high") return;
            const index = waiters.indexOf(waiter);
            if (index < 0) return;
            waiters.splice(index, 1);
            waiter.priority = "high";
            insertWaiter(waiter);
        };

        if (active < maxConcurrent) {
            waiter.grant();
        } else {
            insertWaiter(waiter);
        }

        return { release, promote };
    };

    return {
        acquire,
        getStats: () => ({ active, queued: waiters.length }),
    };
}

const defaultCanvasImageLoadQueue = createCanvasMediaLoadQueue();

/** 申请画布主区图片/视频封面加载槽位。 */
export function acquireCanvasImageLoadSlot(
    priority: CanvasMediaLoadPriority,
    onGranted: () => void,
): CanvasMediaLoadSlotHandle {
    return defaultCanvasImageLoadQueue.acquire(priority, onGranted);
}

/** 判断元素当前是否位于浏览器视口或其外扩边距内。 */
export function isElementNearViewport(element: HTMLElement, margin = 240): boolean {
    if (typeof window === "undefined") return true;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    return (
        rect.right >= -margin &&
        rect.bottom >= -margin &&
        rect.left <= viewportWidth + margin &&
        rect.top <= viewportHeight + margin
    );
}
