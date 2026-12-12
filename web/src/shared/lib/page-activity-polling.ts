export type DeduplicatedLoadOptions = {
    /** 为 true 时跳过单飞复用与冷却窗口，强制发起新请求。 */
    force?: boolean;
};

/**
 * 为异步拉取函数附加单飞去重与冷却窗口。
 * 并发调用时复用在途请求；冷却期内非强制调用直接返回上次成功结果。
 */
export function createDeduplicatedLoader<T>(
    fetcher: () => Promise<T>,
    cooldownMs: number,
    now: () => number = () => Date.now(),
): (options?: DeduplicatedLoadOptions) => Promise<T | undefined> {
    let inFlight: Promise<T> | null = null;
    let hasCompleted = false;
    let lastCompletedAt = 0;
    let lastValue: T | undefined;
    let latestRequestId = 0;

    return async (options?: DeduplicatedLoadOptions): Promise<T | undefined> => {
        const force = Boolean(options?.force);
        if (!force && inFlight) {
            return inFlight;
        }
        if (!force && hasCompleted && now() - lastCompletedAt < cooldownMs) {
            return lastValue;
        }

        const requestId = ++latestRequestId;
        const promise = fetcher()
            .then((result) => {
                if (requestId === latestRequestId) {
                    lastValue = result;
                    lastCompletedAt = now();
                    hasCompleted = true;
                }
                return result;
            })
            .finally(() => {
                if (inFlight === promise) {
                    inFlight = null;
                }
            });

        inFlight = promise;
        return promise;
    };
}

export type PageActivityPollingEnv = {
    now: () => number;
    isVisible: () => boolean;
    setTimeout: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
    addVisibilityListener: (handler: () => void) => () => void;
    addActivityListener: (handler: () => void) => () => void;
};

export type PageActivityPollingOptions = {
    /** 定时轮询间隔（毫秒）；为 0 或未传时仅在切回可见或交互恢复时触发。 */
    intervalMs?: number;
    /** 连续无交互进入挂机暂停的阈值（毫秒），默认 10 分钟。 */
    idleTimeoutMs?: number;
    /** 启动且页面可见时是否立即触发一次，默认 true。 */
    immediate?: boolean;
    /** 到达轮询周期或恢复活跃时执行的回调。 */
    onTick: () => void;
    /** 可选运行环境注入，便于单元测试使用虚拟时钟与事件源。 */
    env?: Partial<PageActivityPollingEnv>;
};

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
const ACTIVITY_THROTTLE_MS = 1_000;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;

function createBrowserEnv(overrides?: Partial<PageActivityPollingEnv>): PageActivityPollingEnv {
    return {
        now: overrides?.now ?? (() => Date.now()),
        isVisible:
            overrides?.isVisible ??
            (() => (typeof document === "undefined" ? true : document.visibilityState === "visible")),
        setTimeout: overrides?.setTimeout ?? ((handler, ms) => globalThis.setTimeout(handler, ms)),
        clearTimeout: overrides?.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle)),
        addVisibilityListener:
            overrides?.addVisibilityListener ??
            ((handler) => {
                if (typeof document === "undefined") return () => {};
                document.addEventListener("visibilitychange", handler);
                return () => document.removeEventListener("visibilitychange", handler);
            }),
        addActivityListener:
            overrides?.addActivityListener ??
            ((handler) => {
                if (typeof window === "undefined") return () => {};
                ACTIVITY_EVENTS.forEach((eventName) => window.addEventListener(eventName, handler, { passive: true }));
                return () => ACTIVITY_EVENTS.forEach((eventName) => window.removeEventListener(eventName, handler));
            }),
    };
}

/**
 * 启动仅在页面活跃态（可见且未挂机）运行的调度器。
 * 页面隐藏或连续无交互超过阈值时暂停轮询；切回可见或重新交互时立即触发一次回调并恢复调度。
 */
export function startPageActivityPolling(options: PageActivityPollingOptions): () => void {
    const env = createBrowserEnv(options.env);
    const intervalMs = options.intervalMs ?? 0;
    const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    const immediate = options.immediate ?? true;

    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let pausedByIdle = false;
    let wasHidden = !env.isVisible();
    let lastActivityAt = env.now();

    const clearPollTimer = () => {
        if (pollTimer !== null) {
            env.clearTimeout(pollTimer);
            pollTimer = null;
        }
    };

    const clearTimers = () => {
        clearPollTimer();
        if (idleTimer !== null) {
            env.clearTimeout(idleTimer);
            idleTimer = null;
        }
    };

    const schedulePoll = () => {
        clearPollTimer();
        if (stopped || intervalMs <= 0 || !env.isVisible() || pausedByIdle) return;
        pollTimer = env.setTimeout(() => {
            pollTimer = null;
            if (stopped || !env.isVisible() || pausedByIdle) return;
            options.onTick();
            schedulePoll();
        }, intervalMs);
    };

    const scheduleIdleCheck = () => {
        if (idleTimer !== null) {
            env.clearTimeout(idleTimer);
            idleTimer = null;
        }
        if (stopped || idleTimeoutMs <= 0 || !env.isVisible() || pausedByIdle) return;
        const remainingMs = Math.max(0, idleTimeoutMs - (env.now() - lastActivityAt));
        idleTimer = env.setTimeout(() => {
            idleTimer = null;
            if (stopped || !env.isVisible()) return;
            if (env.now() - lastActivityAt >= idleTimeoutMs) {
                pausedByIdle = true;
                clearPollTimer();
                return;
            }
            scheduleIdleCheck();
        }, remainingMs);
    };

    const handleVisibilityChange = () => {
        if (stopped) return;
        if (!env.isVisible()) {
            wasHidden = true;
            clearTimers();
            return;
        }
        const shouldRefresh = wasHidden || pausedByIdle;
        wasHidden = false;
        pausedByIdle = false;
        lastActivityAt = env.now();
        if (shouldRefresh) {
            options.onTick();
        }
        schedulePoll();
        scheduleIdleCheck();
    };

    const handleUserActivity = () => {
        if (stopped || !env.isVisible()) return;
        const currentNow = env.now();
        if (pausedByIdle) {
            pausedByIdle = false;
            lastActivityAt = currentNow;
            options.onTick();
            schedulePoll();
            scheduleIdleCheck();
            return;
        }
        if (currentNow - lastActivityAt < ACTIVITY_THROTTLE_MS) return;
        lastActivityAt = currentNow;
        scheduleIdleCheck();
    };

    const removeVisibility = env.addVisibilityListener(handleVisibilityChange);
    const removeActivity = env.addActivityListener(handleUserActivity);

    if (env.isVisible()) {
        if (immediate) {
            options.onTick();
        }
        schedulePoll();
        scheduleIdleCheck();
    }

    return () => {
        if (stopped) return;
        stopped = true;
        clearTimers();
        removeVisibility();
        removeActivity();
    };
}
