"use client";

import { create } from "zustand";

import type { VideoCompositionTask } from "@/services/api/video-composition";
import type { StoryboardExportProgress, SynthesizedEpisodeVideo } from "../lib/browser-storyboard-export";
import type { EpisodeExportResolution, EpisodeSynthesisSnapshot } from "../lib/episode-video-synthesis-plan";

const MAX_COMPLETED_LOCAL_RESULTS = 3;

export type EpisodeSynthesisPhase = "idle" | "synthesizing" | "uploading";

export type EpisodeSynthesisTask = {
    taskKey: string;
    projectId: string;
    episodeId: string;
    resolution: EpisodeExportResolution;
    phase: EpisodeSynthesisPhase;
    synthesisProgress: StoryboardExportProgress;
    synthesisError: string;
    localResult: SynthesizedEpisodeVideo | null;
    uploadProgress: StoryboardExportProgress;
    updatedAt: number;
};

type SynthesisCallbacks = {
    onSuccess?: (result: SynthesizedEpisodeVideo) => void;
    onError?: (message: string) => void;
};

type UploadCallbacks = {
    onBeforeUpload?: () => Promise<boolean>;
    onSuccess?: () => void;
    onError?: (message: string) => void;
};

export type EpisodeSynthesisStoreDeps = {
    synthesize?: (
        snapshot: EpisodeSynthesisSnapshot,
        options: {
            resolution: EpisodeExportResolution;
            onProgress: (progress: StoryboardExportProgress) => void;
            signal: AbortSignal;
        },
    ) => Promise<SynthesizedEpisodeVideo>;
    upload?: (params: {
        projectId: string;
        episodeId: string | null;
        synthesized: SynthesizedEpisodeVideo;
        onProgress: (progress: StoryboardExportProgress) => void;
    }) => Promise<VideoCompositionTask>;
    onUploaded?: (projectId: string, episodeId: string, saved: VideoCompositionTask) => Promise<void> | void;
    revokeUrl?: (url: string) => void;
    now?: () => number;
};

export type EpisodeSynthesisStoreState = {
    tasks: Record<string, EpisodeSynthesisTask>;
    setResolution: (projectId: string, episodeId: string, resolution: EpisodeExportResolution) => void;
    touchTask: (projectId: string, episodeId: string) => void;
    clearError: (projectId: string, episodeId: string) => void;
    discardLocalResult: (projectId: string, episodeId: string) => void;
    startSynthesis: (params: {
        projectId: string;
        episodeId: string;
        snapshot: EpisodeSynthesisSnapshot;
        resolution: EpisodeExportResolution;
    } & SynthesisCallbacks) => Promise<void>;
    cancelSynthesis: (projectId: string, episodeId: string) => void;
    uploadLocalResult: (params: {
        projectId: string;
        episodeId: string;
    } & UploadCallbacks) => Promise<void>;
    clearAllTasks: () => void;
};

/** 生成按项目与分集隔离的全局合成任务键。 */
export function buildEpisodeSynthesisTaskKey(projectId: string, episodeId?: string | null): string {
    return `${projectId || ""}::${episodeId || "all"}`;
}

function defaultRevokeBlobUrl(url: string): void {
    try {
        URL.revokeObjectURL(url);
    } catch {
        // 忽略已失效 URL 的释放异常。
    }
}

async function defaultSynthesize(
    snapshot: EpisodeSynthesisSnapshot,
    options: {
        resolution: EpisodeExportResolution;
        onProgress: (progress: StoryboardExportProgress) => void;
        signal: AbortSignal;
    },
): Promise<SynthesizedEpisodeVideo> {
    const { synthesizeEpisodeVideoInBrowser } = await import("../lib/browser-storyboard-export");
    return synthesizeEpisodeVideoInBrowser(snapshot, options);
}

async function defaultUpload(params: {
    projectId: string;
    episodeId: string | null;
    synthesized: SynthesizedEpisodeVideo;
    onProgress: (progress: StoryboardExportProgress) => void;
}): Promise<VideoCompositionTask> {
    const { uploadSynthesizedEpisodeVideo } = await import("../lib/browser-storyboard-export");
    return uploadSynthesizedEpisodeVideo(params);
}

async function defaultOnUploaded(projectId: string, episodeId: string, saved: VideoCompositionTask): Promise<void> {
    const { useComicDramaStore } = await import("./use-comic-drama-store");
    const comicState = useComicDramaStore.getState();
    if (comicState.workspace?.projectId === projectId) {
        comicState.setEpisodeExport(episodeId, saved);
    }
}

/**
 * 创建漫剧浏览器端成片合成与上传全局任务 Store（支持依赖注入便于 Node 单测）。
 * 切出成片面板、切换分集或跳转站内其他页面时不会中断或丢失任务进度与本地成片结果；
 * 仅在用户主动取消、或登出/切换账号时释放资源。
 */
export function createEpisodeSynthesisStore(deps: EpisodeSynthesisStoreDeps = {}) {
    const synthesize = deps.synthesize ?? defaultSynthesize;
    const upload = deps.upload ?? defaultUpload;
    const onUploaded = deps.onUploaded ?? defaultOnUploaded;
    const revokeUrl = deps.revokeUrl ?? defaultRevokeBlobUrl;
    const now = deps.now ?? (() => Date.now());

    // 非响应式控制器映射与清空版本号，防止切页/登出时的竞态回写。
    const abortControllers = new Map<string, AbortController>();
    let clearedGeneration = 0;

    const safeRevoke = (url?: string | null): void => {
        if (url) revokeUrl(url);
    };

    const createEmptyTask = (projectId: string, episodeId: string): EpisodeSynthesisTask => {
        const normalizedEpisodeId = episodeId || "all";
        return {
            taskKey: buildEpisodeSynthesisTaskKey(projectId, normalizedEpisodeId),
            projectId,
            episodeId: normalizedEpisodeId,
            resolution: "720p",
            phase: "idle",
            synthesisProgress: { percent: 0, message: "" },
            synthesisError: "",
            localResult: null,
            uploadProgress: { percent: 0, message: "" },
            updatedAt: now(),
        };
    };

    const evictExcessLocalResults = (
        tasks: Record<string, EpisodeSynthesisTask>,
        keepTaskKey: string,
    ): Record<string, EpisodeSynthesisTask> => {
        const candidates = Object.values(tasks)
            .filter((item) => item.localResult && item.phase === "idle" && item.taskKey !== keepTaskKey)
            .sort((a, b) => b.updatedAt - a.updatedAt);

        // keepTaskKey 本身也占 1 份，因此其余已完成结果最多保留 MAX_COMPLETED_LOCAL_RESULTS - 1 份。
        const keepOtherCount = Math.max(0, MAX_COMPLETED_LOCAL_RESULTS - 1);
        if (candidates.length <= keepOtherCount) return tasks;

        const next = { ...tasks };
        for (const stale of candidates.slice(keepOtherCount)) {
            safeRevoke(stale.localResult?.blobUrl);
            next[stale.taskKey] = {
                ...stale,
                localResult: null,
                updatedAt: now(),
            };
        }
        return next;
    };

    return create<EpisodeSynthesisStoreState>()((set, get) => ({
        tasks: {},

        setResolution: (projectId, episodeId, resolution) => {
            if (!projectId) return;
            const normalizedEpisodeId = episodeId || "all";
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, normalizedEpisodeId);
            set((state) => {
                const current = state.tasks[taskKey] ?? createEmptyTask(projectId, normalizedEpisodeId);
                if (current.resolution === resolution) return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: { ...current, resolution, updatedAt: now() },
                    },
                };
            });
        },

        touchTask: (projectId, episodeId) => {
            if (!projectId) return;
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, episodeId);
            set((state) => {
                const current = state.tasks[taskKey];
                // 仅刷新正在展示的已完成本地预览活跃时间，防止后台新合成完成时误淘汰当前播放的视频。
                if (!current?.localResult || current.phase !== "idle") return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: { ...current, updatedAt: now() },
                    },
                };
            });
        },

        clearError: (projectId, episodeId) => {
            if (!projectId) return;
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, episodeId);
            set((state) => {
                const current = state.tasks[taskKey];
                if (!current || !current.synthesisError) return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: { ...current, synthesisError: "", updatedAt: now() },
                    },
                };
            });
        },

        discardLocalResult: (projectId, episodeId) => {
            if (!projectId) return;
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, episodeId);
            const current = get().tasks[taskKey];
            if (!current?.localResult || current.phase === "uploading") return;
            safeRevoke(current.localResult.blobUrl);
            set((state) => {
                const latest = state.tasks[taskKey];
                if (!latest) return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: { ...latest, localResult: null, updatedAt: now() },
                    },
                };
            });
        },

        startSynthesis: async ({ projectId, episodeId, snapshot, resolution, onSuccess, onError }) => {
            if (!projectId) return;
            const normalizedEpisodeId = episodeId || "all";
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, normalizedEpisodeId);
            const existing = get().tasks[taskKey];
            if (existing?.phase === "synthesizing" || existing?.phase === "uploading") return;

            abortControllers.get(taskKey)?.abort();
            const controller = new AbortController();
            abortControllers.set(taskKey, controller);
            const capturedGeneration = clearedGeneration;

            set((state) => {
                const current = state.tasks[taskKey] ?? createEmptyTask(projectId, normalizedEpisodeId);
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: {
                            ...current,
                            resolution,
                            phase: "synthesizing",
                            synthesisError: "",
                            synthesisProgress: { percent: 2, message: "正在初始化浏览器视频编码器…" },
                            updatedAt: now(),
                        },
                    },
                };
            });

            try {
                const result = await synthesize(snapshot, {
                    resolution,
                    signal: controller.signal,
                    onProgress: (progress) => {
                        if (capturedGeneration !== clearedGeneration || controller.signal.aborted) return;
                        if (abortControllers.get(taskKey) !== controller) return;
                        set((state) => {
                            const latest = state.tasks[taskKey];
                            if (!latest || latest.phase !== "synthesizing") return state;
                            return {
                                tasks: {
                                    ...state.tasks,
                                    [taskKey]: {
                                        ...latest,
                                        synthesisProgress: progress,
                                        updatedAt: now(),
                                    },
                                },
                            };
                        });
                    },
                });

                if (capturedGeneration !== clearedGeneration || controller.signal.aborted || abortControllers.get(taskKey) !== controller) {
                    safeRevoke(result.blobUrl);
                    return;
                }

                set((state) => {
                    const latest = state.tasks[taskKey] ?? createEmptyTask(projectId, normalizedEpisodeId);
                    if (latest.localResult?.blobUrl && latest.localResult.blobUrl !== result.blobUrl) {
                        safeRevoke(latest.localResult.blobUrl);
                    }
                    const updated: Record<string, EpisodeSynthesisTask> = {
                        ...state.tasks,
                        [taskKey]: {
                            ...latest,
                            phase: "idle",
                            synthesisProgress: { percent: 100, message: "本地合成完成" },
                            synthesisError: "",
                            localResult: result,
                            updatedAt: now(),
                        },
                    };
                    return { tasks: evictExcessLocalResults(updated, taskKey) };
                });
                onSuccess?.(result);
            } catch (error) {
                if (capturedGeneration !== clearedGeneration || abortControllers.get(taskKey) !== controller) {
                    return;
                }
                if (error instanceof DOMException && error.name === "AbortError") {
                    return;
                }
                const msg = error instanceof Error ? error.message : "浏览器端成片合成失败";
                set((state) => {
                    const latest = state.tasks[taskKey] ?? createEmptyTask(projectId, normalizedEpisodeId);
                    return {
                        tasks: {
                            ...state.tasks,
                            [taskKey]: {
                                ...latest,
                                phase: "idle",
                                synthesisError: msg,
                                synthesisProgress: { percent: 0, message: "" },
                                updatedAt: now(),
                            },
                        },
                    };
                });
                onError?.(msg);
            } finally {
                if (abortControllers.get(taskKey) === controller) {
                    abortControllers.delete(taskKey);
                    set((state) => {
                        const latest = state.tasks[taskKey];
                        if (!latest || latest.phase !== "synthesizing") return state;
                        return {
                            tasks: {
                                ...state.tasks,
                                [taskKey]: {
                                    ...latest,
                                    phase: "idle",
                                    synthesisProgress: { percent: 0, message: "" },
                                    updatedAt: now(),
                                },
                            },
                        };
                    });
                }
            }
        },

        cancelSynthesis: (projectId, episodeId) => {
            if (!projectId) return;
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, episodeId);
            const controller = abortControllers.get(taskKey);
            if (controller) {
                abortControllers.delete(taskKey);
                controller.abort();
            }
            set((state) => {
                const current = state.tasks[taskKey];
                if (!current || current.phase !== "synthesizing") return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: {
                            ...current,
                            phase: "idle",
                            synthesisProgress: { percent: 0, message: "" },
                            updatedAt: now(),
                        },
                    },
                };
            });
        },

        uploadLocalResult: async ({ projectId, episodeId, onBeforeUpload, onSuccess, onError }) => {
            if (!projectId) return;
            const normalizedEpisodeId = episodeId || "all";
            const taskKey = buildEpisodeSynthesisTaskKey(projectId, normalizedEpisodeId);
            const current = get().tasks[taskKey];
            const synthesized = current?.localResult;
            if (!synthesized || current.phase !== "idle") return;

            const capturedGeneration = clearedGeneration;
            set((state) => {
                const latest = state.tasks[taskKey];
                if (!latest) return state;
                return {
                    tasks: {
                        ...state.tasks,
                        [taskKey]: {
                            ...latest,
                            phase: "uploading",
                            uploadProgress: { percent: 5, message: "正在准备上传…" },
                            updatedAt: now(),
                        },
                    },
                };
            });

            try {
                if (onBeforeUpload) {
                    const ok = await onBeforeUpload();
                    // 防止 onBeforeUpload 异步执行期间登出/切号后仍携带新账号身份继续上传旧账号视频。
                    if (capturedGeneration !== clearedGeneration) return;
                    if (!ok) {
                        set((state) => {
                            const latest = state.tasks[taskKey];
                            if (!latest) return state;
                            return {
                                tasks: {
                                    ...state.tasks,
                                    [taskKey]: {
                                        ...latest,
                                        phase: "idle",
                                        uploadProgress: { percent: 0, message: "" },
                                        updatedAt: now(),
                                    },
                                },
                            };
                        });
                        return;
                    }
                }

                if (capturedGeneration !== clearedGeneration) return;

                const saved = await upload({
                    projectId,
                    episodeId: normalizedEpisodeId === "all" ? null : normalizedEpisodeId,
                    synthesized,
                    onProgress: (progress) => {
                        if (capturedGeneration !== clearedGeneration) return;
                        set((state) => {
                            const latest = state.tasks[taskKey];
                            if (!latest || latest.phase !== "uploading") return state;
                            return {
                                tasks: {
                                    ...state.tasks,
                                    [taskKey]: {
                                        ...latest,
                                        uploadProgress: progress,
                                        updatedAt: now(),
                                    },
                                },
                            };
                        });
                    },
                });

                if (capturedGeneration !== clearedGeneration) return;

                await onUploaded(projectId, normalizedEpisodeId, saved);

                if (capturedGeneration !== clearedGeneration) return;

                safeRevoke(synthesized.blobUrl);
                set((state) => {
                    const latest = state.tasks[taskKey];
                    if (!latest) return state;
                    return {
                        tasks: {
                            ...state.tasks,
                            [taskKey]: {
                                ...latest,
                                phase: "idle",
                                localResult: null,
                                uploadProgress: { percent: 0, message: "" },
                                updatedAt: now(),
                            },
                        },
                    };
                });
                onSuccess?.();
            } catch (error) {
                if (capturedGeneration !== clearedGeneration) return;
                const msg = error instanceof Error ? error.message : "上传保存成片失败";
                set((state) => {
                    const latest = state.tasks[taskKey];
                    if (!latest) return state;
                    return {
                        tasks: {
                            ...state.tasks,
                            [taskKey]: {
                                ...latest,
                                phase: "idle",
                                uploadProgress: { percent: 0, message: "" },
                                updatedAt: now(),
                            },
                        },
                    };
                });
                onError?.(msg);
            }
        },

        clearAllTasks: () => {
            clearedGeneration += 1;
            for (const controller of abortControllers.values()) {
                controller.abort();
            }
            abortControllers.clear();

            const currentTasks = get().tasks;
            for (const task of Object.values(currentTasks)) {
                safeRevoke(task.localResult?.blobUrl);
            }
            set({ tasks: {} });
        },
    }));
}

export const useEpisodeSynthesisStore = createEpisodeSynthesisStore();

// 单向监听登录态变更：退出登录或切换账号时自动中止任务并释放本地成片 Blob，避免跨账号残留。
if (typeof window !== "undefined") {
    void import("@/features/auth/stores/use-user-store").then(({ useUserStore }) => {
        let lastUserId: string | null = useUserStore.getState().user?.id ?? null;
        useUserStore.subscribe((state) => {
            const nextUserId = state.user?.id ?? null;
            if (lastUserId && lastUserId !== nextUserId) {
                useEpisodeSynthesisStore.getState().clearAllTasks();
            }
            lastUserId = nextUserId;
        });
    });
}
