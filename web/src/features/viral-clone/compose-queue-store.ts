"use client";

import { create } from "zustand";
import { composeViralCloneInBrowser, type BrowserComposeProgress } from "./browser-compose";
import type { AudioStrategy } from "./modes";
import { notifyCompletedViralCloneJob } from "@/features/ai-task/lib/task-completion-notification";
import { getViralCloneJob, type ViralCloneJobDetail } from "@/services/api/viral-clone";

const CHANNEL_NAME = "viral-clone-compose";
const LOCK_PREFIX = "novanova:viral-clone:compose:";
const LEASE_TTL_MS = 10_000;
const LEASE_HEARTBEAT_MS = 3_000;

type QueueItem = {
    jobId: string;
    audioStrategy?: AudioStrategy;
    force?: boolean;
};

type ComposeBroadcast =
    | { type: "progress"; jobId: string; progress: BrowserComposeProgress }
    | { type: "done"; jobId: string }
    | { type: "failed"; jobId: string; error: string }
    | { type: "released"; jobId: string };

type ComposeQueueState = {
    activeJobId: string | null;
    queue: string[];
    progressByJobId: Record<string, BrowserComposeProgress>;
    failedByJobId: Record<string, string>;
    externalTabJobIds: Record<string, boolean>;
    enqueueCompose: (jobId: string, options?: { audioStrategy?: AudioStrategy; force?: boolean; priority?: "front" | "back" }) => void;
    abortCompose: (jobId?: string) => void;
    clearFailure: (jobId: string) => void;
};

const pendingMap = new Map<string, QueueItem>();
const onCompleteListeners = new Set<(jobId: string) => void>();
let activeAbortController: AbortController | null = null;
let workerRunning = false;
let broadcast: BroadcastChannel | null = null;
let beforeUnloadAttached = false;

function getChannel(): BroadcastChannel | null {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
    if (!broadcast) {
        broadcast = new BroadcastChannel(CHANNEL_NAME);
        broadcast.onmessage = (event: MessageEvent<ComposeBroadcast>) => {
            const msg = event.data;
            if (!msg?.jobId) return;
            if (msg.type === "progress") {
                useComposeQueueStore.setState((state) => ({
                    externalTabJobIds: { ...state.externalTabJobIds, [msg.jobId]: true },
                    progressByJobId: { ...state.progressByJobId, [msg.jobId]: msg.progress },
                }));
            } else if (msg.type === "done" || msg.type === "released") {
                useComposeQueueStore.setState((state) => {
                    const nextExternal = { ...state.externalTabJobIds };
                    delete nextExternal[msg.jobId];
                    const nextProg = { ...state.progressByJobId };
                    delete nextProg[msg.jobId];
                    return { externalTabJobIds: nextExternal, progressByJobId: nextProg };
                });
                if (msg.type === "done") {
                    notifyJobChanged(msg.jobId);
                }
            } else if (msg.type === "failed") {
                useComposeQueueStore.setState((state) => {
                    const nextExternal = { ...state.externalTabJobIds };
                    delete nextExternal[msg.jobId];
                    const nextProg = { ...state.progressByJobId };
                    delete nextProg[msg.jobId];
                    return {
                        externalTabJobIds: nextExternal,
                        progressByJobId: nextProg,
                        failedByJobId: { ...state.failedByJobId, [msg.jobId]: msg.error },
                    };
                });
            }
        };
    }
    return broadcast;
}

function postBroadcast(message: ComposeBroadcast) {
    try {
        getChannel()?.postMessage(message);
    } catch {
        // 跨标签通信异常不影响当前标签页合片。
    }
}

function notifyJobChanged(jobId: string) {
    for (const listener of onCompleteListeners) {
        try {
            listener(jobId);
        } catch {
            // 忽略单个订阅回调异常。
        }
    }
}

/** 订阅任意合片完成事件以刷新 React Query 列表与详情。 */
export function subscribeComposeComplete(listener: (jobId: string) => void): () => void {
    getChannel();
    onCompleteListeners.add(listener);
    return () => {
        onCompleteListeners.delete(listener);
    };
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
    if (useComposeQueueStore.getState().activeJobId) {
        event.preventDefault();
        event.returnValue = "";
    }
}

function syncBeforeUnloadGuard(active: boolean) {
    if (typeof window === "undefined") return;
    if (active && !beforeUnloadAttached) {
        window.addEventListener("beforeunload", handleBeforeUnload);
        beforeUnloadAttached = true;
    } else if (!active && beforeUnloadAttached) {
        window.removeEventListener("beforeunload", handleBeforeUnload);
        beforeUnloadAttached = false;
    }
}

/** 跨标签页互斥锁：优先使用 Web Locks API，不支持时降级 localStorage TTL 租约。 */
async function withCrossTabLock(jobId: string, task: () => Promise<void>): Promise<boolean> {
    const lockKey = `${LOCK_PREFIX}${jobId}`;
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
        let acquired = false;
        await navigator.locks.request(lockKey, { ifAvailable: true }, async (lock) => {
            if (!lock) return;
            acquired = true;
            await task();
        });
        return acquired;
    }
    // 降级租约方案
    const token = `${Date.now()}-${Math.random()}`;
    const readLease = () => {
        try {
            const raw = localStorage.getItem(lockKey);
            return raw ? (JSON.parse(raw) as { token: string; exp: number }) : null;
        } catch {
            return null;
        }
    };
    const existing = readLease();
    if (existing && existing.exp > Date.now()) {
        return false;
    }
    try {
        localStorage.setItem(lockKey, JSON.stringify({ token, exp: Date.now() + LEASE_TTL_MS }));
    } catch {
        // localStorage 不可用时继续执行单页串行。
    }
    const timer = setInterval(() => {
        try {
            const cur = readLease();
            if (cur?.token === token) {
                localStorage.setItem(lockKey, JSON.stringify({ token, exp: Date.now() + LEASE_TTL_MS }));
            }
        } catch {
            // 忽略续期错误。
        }
    }, LEASE_HEARTBEAT_MS);
    try {
        await task();
        return true;
    } finally {
        clearInterval(timer);
        try {
            const cur = readLease();
            if (cur?.token === token) localStorage.removeItem(lockKey);
        } catch {
            // 忽略释放错误。
        }
    }
}

async function runSingleJob(item: QueueItem) {
    const { jobId } = item;
    const locked = await withCrossTabLock(jobId, async () => {
        let fresh: ViralCloneJobDetail;
        try {
            fresh = await getViralCloneJob(jobId);
        } catch (reason) {
            const msg = (reason as Error).message || "读取任务详情失败";
            useComposeQueueStore.setState((state) => ({
                failedByJobId: { ...state.failedByJobId, [jobId]: msg },
            }));
            postBroadcast({ type: "failed", jobId, error: msg });
            return;
        }

        // 二次确认服务端状态，防止并发或已完成任务重复合片上传。
        if (!item.force && fresh.status !== "composing") {
            return;
        }
        const allReady = fresh.shots.length > 0 && fresh.shots.every((s) => Boolean(s.videoStorageKey));
        if (!allReady) return;

        const controller = new AbortController();
        activeAbortController = controller;
        const strategy = item.audioStrategy || fresh.audioStrategy || "native";

        const initialProgress: BrowserComposeProgress = {
            phase: "downloading",
            percent: 0,
            message: "准备在浏览器中自动合成成片…",
        };
        useComposeQueueStore.setState((state) => ({
            activeJobId: jobId,
            progressByJobId: { ...state.progressByJobId, [jobId]: initialProgress },
        }));
        syncBeforeUnloadGuard(true);
        postBroadcast({ type: "progress", jobId, progress: initialProgress });

        try {
            await composeViralCloneInBrowser(
                fresh,
                strategy,
                (progress) => {
                    useComposeQueueStore.setState((state) => ({
                        progressByJobId: { ...state.progressByJobId, [jobId]: progress },
                    }));
                    postBroadcast({ type: "progress", jobId, progress });
                },
                controller.signal,
            );
            useComposeQueueStore.setState((state) => {
                const nextProg = { ...state.progressByJobId };
                delete nextProg[jobId];
                const nextFail = { ...state.failedByJobId };
                delete nextFail[jobId];
                return { progressByJobId: nextProg, failedByJobId: nextFail };
            });
            postBroadcast({ type: "done", jobId });
            notifyCompletedViralCloneJob(jobId);
            notifyJobChanged(jobId);
        } catch (reason) {
            const aborted = reason instanceof DOMException && reason.name === "AbortError";
            const msg = aborted ? "已停止合片" : (reason as Error).message || "浏览器合片失败";
            useComposeQueueStore.setState((state) => {
                const nextProg = { ...state.progressByJobId };
                delete nextProg[jobId];
                return {
                    progressByJobId: nextProg,
                    failedByJobId: { ...state.failedByJobId, [jobId]: msg },
                };
            });
            postBroadcast(aborted ? { type: "released", jobId } : { type: "failed", jobId, error: msg });
        } finally {
            if (activeAbortController === controller) {
                activeAbortController = null;
            }
            useComposeQueueStore.setState({ activeJobId: null });
            syncBeforeUnloadGuard(false);
        }
    });

    if (!locked) {
        useComposeQueueStore.setState((state) => ({
            externalTabJobIds: { ...state.externalTabJobIds, [jobId]: true },
        }));
    }
}

async function drainQueue() {
    if (workerRunning) return;
    workerRunning = true;
    try {
        while (true) {
            const { queue } = useComposeQueueStore.getState();
            if (queue.length === 0) break;
            const nextId = queue[0];
            useComposeQueueStore.setState({ queue: queue.slice(1) });
            const item = pendingMap.get(nextId) ?? { jobId: nextId };
            pendingMap.delete(nextId);
            await runSingleJob(item);
        }
    } finally {
        workerRunning = false;
    }
}

/**
 * 模块级单例浏览器自动合片队列 Store：
 * 脱离多模式 DOM 保活与详情抽屉 unmount 生命周期，严格单任务串行执行并支持跨标签互斥。
 */
export const useComposeQueueStore = create<ComposeQueueState>((set, get) => ({
    activeJobId: null,
    queue: [],
    progressByJobId: {},
    failedByJobId: {},
    externalTabJobIds: {},

    enqueueCompose: (jobId, options = {}) => {
        getChannel();
        const state = get();
        if (!jobId) return;
        if (state.activeJobId === jobId) return;
        if (!options.force && state.failedByJobId[jobId]) return;
        if (!options.force && state.externalTabJobIds[jobId]) return;

        pendingMap.set(jobId, {
            jobId,
            audioStrategy: options.audioStrategy,
            force: options.force,
        });
        const nextFail = { ...state.failedByJobId };
        if (options.force) delete nextFail[jobId];
        const filtered = state.queue.filter((id) => id !== jobId);
        const nextQueue = options.priority === "front" ? [jobId, ...filtered] : [...filtered, jobId];
        set({ queue: nextQueue, failedByJobId: nextFail });
        void drainQueue();
    },

    abortCompose: (jobId) => {
        const state = get();
        if (!jobId || state.activeJobId === jobId) {
            activeAbortController?.abort();
        }
        if (jobId) {
            pendingMap.delete(jobId);
            set({ queue: state.queue.filter((id) => id !== jobId) });
        } else {
            pendingMap.clear();
            set({ queue: [] });
        }
    },

    clearFailure: (jobId) => {
        set((state) => {
            const nextFail = { ...state.failedByJobId };
            delete nextFail[jobId];
            return { failedByJobId: nextFail };
        });
    },
}));
