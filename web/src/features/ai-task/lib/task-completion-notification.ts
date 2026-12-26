import { useUserStore } from "@/features/auth/stores/use-user-store";
import { translateMessage } from "@/features/locale/translate";

/** 本地存储键前缀，按 userId 隔离不同账号的提醒偏好。 */
const SETTINGS_KEY_PREFIX = "novanova.task-completion-notification";
const SEEN_TASKS_KEY_PREFIX = "novanova.task-notify-seen";
const BATCH_QUEUE_KEY_PREFIX = "novanova.task-notify-batch";
const LAST_PLAYED_KEY_PREFIX = "novanova.task-notify-last-play";

/** 短时间连续完成的合并窗口（毫秒）。 */
export const BATCH_MERGE_WINDOW_MS = 2_000;
/** 非主标签页兜底冲刷的延迟（毫秒），防止主标签页被关闭或节流导致队列卡住。 */
const FALLBACK_FLUSH_GRACE_MS = 350;
/** 已通知 taskId 去重记录保留时长（毫秒）。 */
export const SEEN_TASK_TTL_MS = 5 * 60 * 1_000;
/** 已通知 taskId 去重记录最大条数。 */
export const SEEN_TASK_MAX_ENTRIES = 200;
/** 跨标签页提示音最小播放间隔（毫秒），避免并发竞态连响。 */
export const MIN_SOUND_INTERVAL_MS = 1_800;

export type TaskCompletionNotificationSettings = {
    /** 生成完成后播放提示音。 */
    soundEnabled: boolean;
    /** 页面在后台或未聚焦时弹出浏览器桌面通知。 */
    browserNotificationEnabled: boolean;
    /** 是否已在用户发起生成时自动申请过浏览器通知权限。 */
    permissionRequested: boolean;
};

export type BrowserNotificationPermissionState = "unsupported" | NotificationPermission;

export type CompletedMediaTaskEntry = {
    id: string;
    taskType: "image" | "video";
    generationSource?: string;
};

export type TaskCompletionCandidate = {
    id: string;
    taskType?: string;
    status?: string;
    requestData?: unknown;
};

type BatchQueuePayload = {
    leaderId: string;
    windowStart: number;
    flushAt: number;
    tasks: CompletedMediaTaskEntry[];
};

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type CoordinatorDeps = {
    getUserId: () => string;
    getStorage: () => KeyValueStorage | null;
    now: () => number;
    setTimeoutFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => void;
    tabId: string;
    isPageBackground: () => boolean;
    playSound: () => void;
    showNotification: (payload: { title: string; body: string; tag: string }) => void;
    getPermission: () => BrowserNotificationPermissionState;
};

type WindowWithWebkitAudioContext = Window & {
    webkitAudioContext?: typeof AudioContext;
};

export const DEFAULT_TASK_NOTIFICATION_SETTINGS: TaskCompletionNotificationSettings = {
    soundEnabled: true,
    browserNotificationEnabled: true,
    permissionRequested: false,
};

let sharedAudioContext: AudioContext | null = null;

/** 生成当前标签页标识，用于跨标签页批次主从选举。 */
function createTabId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 按用户 ID 拼接 localStorage 键名，避免同浏览器多账号互相串配置。 */
function scopedKey(prefix: string, userId?: string | number | null): string {
    const resolved = userId !== undefined && userId !== null && String(userId).trim()
        ? String(userId).trim()
        : "";
    return resolved ? `${prefix}:${resolved}` : prefix;
}

/** 读取当前登录用户 ID 字符串。 */
function currentUserId(): string {
    return useUserStore.getState().user?.id || "";
}

/** 安全获取浏览器 localStorage，SSR 或受限环境下返回 null。 */
function browserStorage(): KeyValueStorage | null {
    if (typeof window === "undefined") return null;
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

/** 安全读取 JSON 对象。 */
function readJson<T>(storage: KeyValueStorage, key: string): T | null {
    try {
        const raw = storage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

/** 安全写入 JSON，隐私模式或配额不足时静默忽略。 */
function writeJson(storage: KeyValueStorage, key: string, value: unknown): void {
    try {
        storage.setItem(key, JSON.stringify(value));
    } catch {
        // 忽略存储写入失败，不影响主业务流程。
    }
}

/** 安全删除键。 */
function removeKey(storage: KeyValueStorage, key: string): void {
    try {
        storage.removeItem(key);
    } catch {
        // 忽略存储删除失败。
    }
}

/** 读取本地提醒设置；缺省或损坏时回落到默认开启。 */
export function readTaskNotificationSettings(
    userId?: string | number | null,
    storage: KeyValueStorage | null = browserStorage(),
): TaskCompletionNotificationSettings {
    if (!storage) return { ...DEFAULT_TASK_NOTIFICATION_SETTINGS };
    const resolvedUserId = userId === undefined ? currentUserId() : userId;
    const parsed = readJson<Partial<TaskCompletionNotificationSettings>>(
        storage,
        scopedKey(SETTINGS_KEY_PREFIX, resolvedUserId),
    );
    if (!parsed || typeof parsed !== "object") {
        return { ...DEFAULT_TASK_NOTIFICATION_SETTINGS };
    }
    return {
        soundEnabled: parsed.soundEnabled !== false,
        browserNotificationEnabled: parsed.browserNotificationEnabled !== false,
        permissionRequested: Boolean(parsed.permissionRequested),
    };
}

/** 写入本地提醒设置。 */
export function writeTaskNotificationSettings(
    settings: TaskCompletionNotificationSettings,
    userId?: string | number | null,
    storage: KeyValueStorage | null = browserStorage(),
): void {
    if (!storage) return;
    const resolvedUserId = userId === undefined ? currentUserId() : userId;
    writeJson(storage, scopedKey(SETTINGS_KEY_PREFIX, resolvedUserId), {
        soundEnabled: settings.soundEnabled !== false,
        browserNotificationEnabled: settings.browserNotificationEnabled !== false,
        permissionRequested: Boolean(settings.permissionRequested),
    });
}

/** 读取当前浏览器桌面通知授权状态。 */
export function getBrowserNotificationPermission(): BrowserNotificationPermissionState {
    if (typeof window === "undefined" || typeof window.Notification === "undefined") {
        return "unsupported";
    }
    return window.Notification.permission;
}

/**
 * 申请浏览器桌面通知权限。
 * 自动触发时仅在开关开启且尚未询问过的情况下发起一次，避免反复打扰用户。
 */
export async function requestBrowserNotificationPermission(
    options: { automatic?: boolean; userId?: string | number | null } = {},
): Promise<BrowserNotificationPermissionState> {
    const current = getBrowserNotificationPermission();
    if (current !== "default") return current;
    const userId = options.userId === undefined ? currentUserId() : options.userId;
    const settings = readTaskNotificationSettings(userId);
    if (options.automatic) {
        if (!settings.browserNotificationEnabled || settings.permissionRequested) {
            return current;
        }
        // 在调用前先落盘，避免并发发起任务时重复触发浏览器授权框。
        writeTaskNotificationSettings({ ...settings, permissionRequested: true }, userId);
    } else if (!settings.permissionRequested) {
        writeTaskNotificationSettings({ ...settings, permissionRequested: true }, userId);
    }
    try {
        const result = await Promise.resolve(window.Notification.requestPermission());
        return result;
    } catch {
        return getBrowserNotificationPermission();
    }
}

/** 获取或创建共享 Web Audio 上下文。 */
function getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (sharedAudioContext && sharedAudioContext.state !== "closed") {
        return sharedAudioContext;
    }
    const AudioContextCtor = window.AudioContext || (window as WindowWithWebkitAudioContext).webkitAudioContext;
    if (!AudioContextCtor) return null;
    try {
        sharedAudioContext = new AudioContextCtor();
        return sharedAudioContext;
    } catch {
        return null;
    }
}

/** 在用户首次交互时解锁 Web Audio 上下文，提升后台任务完成时播放提示音的成功率。 */
export function installTaskNotificationAudioUnlock(): () => void {
    if (typeof window === "undefined") return () => undefined;
    const unlock = () => {
        const ctx = getAudioContext();
        if (!ctx || ctx.state !== "suspended") return;
        void ctx.resume().catch(() => undefined);
    };
    window.addEventListener("pointerdown", unlock, { passive: true, capture: true });
    window.addEventListener("keydown", unlock, { passive: true, capture: true });
    return () => {
        window.removeEventListener("pointerdown", unlock, { capture: true });
        window.removeEventListener("keydown", unlock, { capture: true });
    };
}

/** 在已就绪的 AudioContext 上调度一段柔和清脆的双音提示音。 */
function scheduleCompletionChime(ctx: AudioContext): void {
    const startTime = ctx.currentTime + 0.01;
    const notes = [
        { frequency: 880, offset: 0, duration: 0.34, gain: 0.11 },
        { frequency: 1318.51, offset: 0.11, duration: 0.46, gain: 0.1 },
    ];
    for (const note of notes) {
        const oscillator = ctx.createOscillator();
        const gainNode = ctx.createGain();
        const noteStart = startTime + note.offset;
        const noteEnd = noteStart + note.duration;

        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(note.frequency, noteStart);

        gainNode.gain.setValueAtTime(0.0001, noteStart);
        gainNode.gain.linearRampToValueAtTime(note.gain, noteStart + 0.015);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

        oscillator.connect(gainNode);
        gainNode.connect(ctx.destination);
        oscillator.start(noteStart);
        oscillator.stop(noteEnd + 0.02);
    }
}

/** 播放任务完成提示音（Web Audio API 合成，零外部资源依赖）。 */
export function playCompletionChime(): boolean {
    const ctx = getAudioContext();
    if (!ctx) return false;
    try {
        if (ctx.state === "running") {
            scheduleCompletionChime(ctx);
            return true;
        }
        void ctx.resume()
            .then(() => {
                if (ctx.state === "running") scheduleCompletionChime(ctx);
            })
            .catch(() => undefined);
        return true;
    } catch {
        return false;
    }
}

/** 从任务的 requestData 中提取生成来源标识。 */
function extractGenerationSource(requestData: unknown): string | undefined {
    if (!requestData || typeof requestData !== "object") return undefined;
    const source = (requestData as Record<string, unknown>).generationSource;
    return typeof source === "string" && source.trim() ? source.trim() : undefined;
}

/** 将服务端 generationSource 映射为可展示的本地化来源名称。 */
function generationSourceLabel(source?: string): string {
    switch (source) {
        case "imagePage":
            return translateMessage("common.taskSourceImagePage");
        case "videoPage":
            return translateMessage("common.taskSourceVideoPage");
        case "canvas":
            return translateMessage("common.infiniteCanvas");
        case "storyboard":
            return translateMessage("common.taskSourceStoryboard");
        case "script":
            return translateMessage("common.scriptCreation");
        case "comicDrama":
        case "drama":
            return translateMessage("common.comicDramaCreation");
        case "ecommerce":
            return translateMessage("common.ecommerce");
        case "viralClone":
            return translateMessage("common.viralClone");
        case "mcpPlugin":
            return translateMessage("common.agentPlugin");
        default:
            return "";
    }
}

/** 构造单任务或 2 秒合并批次的桌面通知标题、正文与去重 tag。 */
export function formatCompletionNotification(tasks: CompletedMediaTaskEntry[]): { title: string; body: string; tag: string } {
    const sortedIds = tasks.map((item) => item.id).sort();
    const tag = `novanova-task-complete:${sortedIds.join(",")}`;
    if (tasks.length === 1) {
        const task = tasks[0];
        const title = task.taskType === "video"
            ? translateMessage("common.taskNotifyVideoCompletedTitle")
            : translateMessage("common.taskNotifyImageCompletedTitle");
        const source = generationSourceLabel(task.generationSource);
        const body = source
            ? translateMessage("common.taskNotifySingleBodyWithSource", { source })
            : translateMessage("common.taskNotifySingleBody");
        return { title, body, tag };
    }
    const imageCount = tasks.filter((item) => item.taskType === "image").length;
    const videoCount = tasks.filter((item) => item.taskType === "video").length;
    const title = translateMessage("common.taskNotifyBatchCompletedTitle");
    let body: string;
    if (imageCount > 0 && videoCount > 0) {
        body = translateMessage("common.taskNotifyBatchBodyMixed", { total: tasks.length, imageCount, videoCount });
    } else if (videoCount > 0) {
        body = translateMessage("common.taskNotifyBatchBodyVideoOnly", { count: videoCount });
    } else {
        body = translateMessage("common.taskNotifyBatchBodyImageOnly", { count: imageCount });
    }
    return { title, body, tag };
}

/** 裁剪过期的已通知 taskId 记录，避免 localStorage 无限增长。 */
function pruneSeenMap(raw: Record<string, number> | null, now: number): Record<string, number> {
    if (!raw || typeof raw !== "object") return {};
    const validEntries = Object.entries(raw)
        .filter((entry): entry is [string, number] => typeof entry[1] === "number" && now - entry[1] < SEEN_TASK_TTL_MS)
        .sort((left, right) => right[1] - left[1])
        .slice(0, SEEN_TASK_MAX_ENTRIES);
    return Object.fromEntries(validEntries);
}

/** 判断当前标签页是否处于后台或未聚焦状态。 */
function isCurrentPageBackground(): boolean {
    if (typeof document === "undefined") return false;
    return document.hidden || !document.hasFocus();
}

/** 弹出浏览器原生桌面通知，点击后聚焦当前标签页。 */
function showBrowserNotification(payload: { title: string; body: string; tag: string }): void {
    if (typeof window === "undefined" || typeof window.Notification === "undefined") return;
    try {
        const notification = new window.Notification(payload.title, {
            body: payload.body,
            tag: payload.tag,
        });
        notification.onclick = () => {
            window.focus();
            notification.close();
        };
    } catch {
        // 忽略受限环境下的通知异常。
    }
}

/**
 * 创建任务完成提示协调器：负责按 taskId 跨标签页去重、2 秒批量合并以及主从兜底冲刷。
 */
export function createTaskCompletionCoordinator(deps: CoordinatorDeps) {
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const localSeen = new Map<string, number>();

    const clearTimer = () => {
        if (flushTimer === null) return;
        deps.clearTimeoutFn(flushTimer);
        flushTimer = null;
    };

    const scheduleFlush = (delayMs: number) => {
        clearTimer();
        flushTimer = deps.setTimeoutFn(() => {
            flushTimer = null;
            flush();
        }, Math.max(0, delayMs));
    };

    const pruneLocalSeen = (now: number) => {
        for (const [taskId, timestamp] of localSeen.entries()) {
            if (now - timestamp >= SEEN_TASK_TTL_MS) localSeen.delete(taskId);
        }
        while (localSeen.size > SEEN_TASK_MAX_ENTRIES) {
            const oldestKey = localSeen.keys().next().value;
            if (!oldestKey) break;
            localSeen.delete(oldestKey);
        }
    };

    const flush = () => {
        const userId = deps.getUserId();
        const storage = deps.getStorage();
        if (!storage) return;
        const now = deps.now();
        const batchKey = scopedKey(BATCH_QUEUE_KEY_PREFIX, userId);
        const batch = readJson<BatchQueuePayload>(storage, batchKey);
        if (!batch || !Array.isArray(batch.tasks) || batch.tasks.length === 0) return;

        // 只有主标签页到达窗口终点，或兜底时间已到时才允许冲刷并清理队列。
        if (batch.leaderId !== deps.tabId && now < batch.flushAt) {
            scheduleFlush(batch.flushAt + FALLBACK_FLUSH_GRACE_MS - now);
            return;
        }
        if (batch.leaderId === deps.tabId && now < batch.flushAt) {
            scheduleFlush(batch.flushAt - now);
            return;
        }

        removeKey(storage, batchKey);
        const settings = readTaskNotificationSettings(userId, storage);

        if (settings.soundEnabled) {
            const lastPlayedKey = scopedKey(LAST_PLAYED_KEY_PREFIX, userId);
            const lastPlayedAt = readJson<number>(storage, lastPlayedKey) ?? 0;
            if (now - lastPlayedAt >= MIN_SOUND_INTERVAL_MS) {
                writeJson(storage, lastPlayedKey, now);
                deps.playSound();
            }
        }

        if (settings.browserNotificationEnabled && deps.getPermission() === "granted" && deps.isPageBackground()) {
            deps.showNotification(formatCompletionNotification(batch.tasks));
        }
    };

    const enqueueCompletedEntry = (entry: CompletedMediaTaskEntry) => {
        const userId = deps.getUserId();
        const storage = deps.getStorage();
        const settings = readTaskNotificationSettings(userId, storage);
        if (!settings.soundEnabled && !settings.browserNotificationEnabled) return;

        const now = deps.now();
        pruneLocalSeen(now);
        if (localSeen.has(entry.id)) return;

        if (!storage) {
            localSeen.set(entry.id, now);
            if (settings.soundEnabled) deps.playSound();
            if (settings.browserNotificationEnabled && deps.getPermission() === "granted" && deps.isPageBackground()) {
                deps.showNotification(formatCompletionNotification([entry]));
            }
            return;
        }

        const seenKey = scopedKey(SEEN_TASKS_KEY_PREFIX, userId);
        const seen = pruneSeenMap(readJson<Record<string, number>>(storage, seenKey), now);
        if (seen[entry.id]) {
            localSeen.set(entry.id, seen[entry.id]);
            return;
        }
        seen[entry.id] = now;
        localSeen.set(entry.id, now);
        writeJson(storage, seenKey, seen);

        const batchKey = scopedKey(BATCH_QUEUE_KEY_PREFIX, userId);
        const existing = readJson<BatchQueuePayload>(storage, batchKey);
        const canJoin = existing
            && Array.isArray(existing.tasks)
            && existing.tasks.length > 0
            && now <= existing.flushAt + FALLBACK_FLUSH_GRACE_MS;

        if (canJoin) {
            if (!existing.tasks.some((item) => item.id === entry.id)) {
                existing.tasks.push(entry);
                writeJson(storage, batchKey, existing);
            }
            if (existing.leaderId === deps.tabId) {
                scheduleFlush(existing.flushAt - now);
            } else {
                scheduleFlush(existing.flushAt + FALLBACK_FLUSH_GRACE_MS - now);
            }
            return;
        }

        const nextBatch: BatchQueuePayload = {
            leaderId: deps.tabId,
            windowStart: now,
            flushAt: now + BATCH_MERGE_WINDOW_MS,
            tasks: [entry],
        };
        writeJson(storage, batchKey, nextBatch);
        scheduleFlush(BATCH_MERGE_WINDOW_MS);
    };

    const handleCompletedTask = (task: TaskCompletionCandidate, previousStatus?: string) => {
        if (!task?.id || task.status !== "success" || previousStatus === "success") return;
        if (task.taskType !== "image" && task.taskType !== "video") return;

        const generationSource = extractGenerationSource(task.requestData);
        // 爆款复刻的图片和视频属于工作流中间子任务，不代表最终成片完成，避免逐镜刷屏提醒。
        if (generationSource === "viralClone") return;

        enqueueCompletedEntry({
            id: task.id,
            taskType: task.taskType,
            generationSource,
        });
    };

    const handleCompletedViralCloneJob = (jobId: string) => {
        const trimmed = jobId.trim();
        if (!trimmed) return;
        enqueueCompletedEntry({
            id: `viral-clone:${trimmed}`,
            taskType: "video",
            generationSource: "viralClone",
        });
    };

    const reset = () => {
        clearTimer();
        localSeen.clear();
    };

    return { handleCompletedTask, handleCompletedViralCloneJob, flush, reset };
}

const defaultCoordinator = createTaskCompletionCoordinator({
    getUserId: currentUserId,
    getStorage: browserStorage,
    now: () => Date.now(),
    setTimeoutFn: (callback, ms) => setTimeout(callback, ms),
    clearTimeoutFn: (timer) => clearTimeout(timer),
    tabId: createTabId(),
    isPageBackground: isCurrentPageBackground,
    playSound: () => {
        playCompletionChime();
    },
    showNotification: showBrowserNotification,
    getPermission: getBrowserNotificationPermission,
});

/** 处理实时收到的 AI 生成任务完成事件（仅图片/视频成功状态触发）。 */
export function handleCompletedAiTask(task: TaskCompletionCandidate, previousStatus?: string): void {
    defaultCoordinator.handleCompletedTask(task, previousStatus);
}

/** 处理爆款复刻最终成片完成事件（跨标签页按 jobId 去重，复用全局提示音与桌面通知设置）。 */
export function notifyCompletedViralCloneJob(jobId: string): void {
    defaultCoordinator.handleCompletedViralCloneJob(jobId);
}

/** 退出登录时清理尚未冲刷的本地批次定时器与内存缓存。 */
export function clearPendingTaskNotificationBatch(): void {
    defaultCoordinator.reset();
}
