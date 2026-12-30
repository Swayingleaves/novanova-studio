import assert from "node:assert/strict";
import test from "node:test";

import type { SynthesizedEpisodeVideo } from "../lib/browser-storyboard-export.ts";
import type { EpisodeSynthesisSnapshot } from "../lib/episode-video-synthesis-plan.ts";
import type { VideoCompositionTask } from "@/services/api/video-composition";
import {
    buildEpisodeSynthesisTaskKey,
    createEpisodeSynthesisStore,
} from "./use-episode-synthesis-store.ts";

function makeSnapshot(projectId: string, episodeId: string): EpisodeSynthesisSnapshot {
    return {
        projectId,
        episodeId,
        aspectRatio: "9:16",
        shots: [],
        texts: [],
        audioTracks: [],
    };
}

function makeResult(blobUrl: string, resolution: "720p" | "1080p" = "720p"): SynthesizedEpisodeVideo {
    return {
        blob: new Blob(["video"], { type: "video/mp4" }),
        blobUrl,
        cover: null,
        width: resolution === "1080p" ? 1080 : 720,
        height: resolution === "1080p" ? 1920 : 1280,
        durationMs: 1000,
        includedShotCount: 1,
        resolution,
    };
}

function makeSavedTask(id: string): VideoCompositionTask {
    return {
        id,
        status: "succeeded",
        resultData: { url: `https://example.com/${id}.mp4` },
    } as unknown as VideoCompositionTask;
}

test("同分集并发启动防重入且实时更新合成进度", async () => {
    let calls = 0;
    let resolveSynth!: (res: SynthesizedEpisodeVideo) => void;
    let emitProgress!: (p: { percent: number; message: string }) => void;
    let successCount = 0;

    const store = createEpisodeSynthesisStore({
        synthesize: async (_snapshot, options) => {
            calls += 1;
            emitProgress = options.onProgress;
            return new Promise<SynthesizedEpisodeVideo>((resolve) => {
                resolveSynth = resolve;
            });
        },
    });

    const p1 = store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-1",
        snapshot: makeSnapshot("proj-1", "ep-1"),
        resolution: "720p",
        onSuccess: () => {
            successCount += 1;
        },
    });
    const p2 = store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-1",
        snapshot: makeSnapshot("proj-1", "ep-1"),
        resolution: "1080p",
    });

    assert.equal(calls, 1);
    emitProgress({ percent: 45, message: "正在合成…" });
    const key = buildEpisodeSynthesisTaskKey("proj-1", "ep-1");
    assert.equal(store.getState().tasks[key]?.phase, "synthesizing");
    assert.equal(store.getState().tasks[key]?.synthesisProgress.percent, 45);

    resolveSynth(makeResult("blob:ep1-v1"));
    await Promise.all([p1, p2]);

    assert.equal(successCount, 1);
    assert.equal(store.getState().tasks[key]?.phase, "idle");
    assert.equal(store.getState().tasks[key]?.localResult?.blobUrl, "blob:ep1-v1");
});

test("取消后立即重启合成：旧任务晚返回/报错/进度不污染新任务且立即释放旧 blobUrl", async () => {
    const revoked: string[] = [];
    const runs: Array<{
        signal: AbortSignal;
        onProgress: (p: { percent: number; message: string }) => void;
        resolve: (res: SynthesizedEpisodeVideo) => void;
        reject: (err: unknown) => void;
    }> = [];
    let errorCalls = 0;

    const store = createEpisodeSynthesisStore({
        revokeUrl: (url) => revoked.push(url),
        synthesize: async (_snapshot, options) => {
            return new Promise<SynthesizedEpisodeVideo>((resolve, reject) => {
                runs.push({ signal: options.signal, onProgress: options.onProgress, resolve, reject });
            });
        },
    });

    const p1 = store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-1",
        snapshot: makeSnapshot("proj-1", "ep-1"),
        resolution: "720p",
        onError: () => {
            errorCalls += 1;
        },
    });
    assert.equal(runs.length, 1);

    store.getState().cancelSynthesis("proj-1", "ep-1");
    assert.equal(runs[0].signal.aborted, true);

    const key = buildEpisodeSynthesisTaskKey("proj-1", "ep-1");
    assert.equal(store.getState().tasks[key]?.phase, "idle");

    const p2 = store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-1",
        snapshot: makeSnapshot("proj-1", "ep-1"),
        resolution: "1080p",
    });
    assert.equal(runs.length, 2);

    // 旧任务迟到发进度与返回结果：绝不能污染新任务，且旧 blobUrl 应立即释放。
    runs[0].onProgress({ percent: 99, message: "stale" });
    assert.notEqual(store.getState().tasks[key]?.synthesisProgress.percent, 99);
    runs[0].resolve(makeResult("blob:stale"));
    await p1;
    assert.deepEqual(revoked, ["blob:stale"]);
    assert.equal(store.getState().tasks[key]?.phase, "synthesizing");
    assert.equal(errorCalls, 0);

    // 新任务正常完成。
    runs[1].resolve(makeResult("blob:fresh", "1080p"));
    await p2;
    assert.equal(store.getState().tasks[key]?.localResult?.blobUrl, "blob:fresh");
    assert.equal(store.getState().tasks[key]?.localResult?.resolution, "1080p");
});

test("上传防重入、onBeforeUpload 失败/取消恢复空闲态，且期间登出/清空严禁继续上传", async () => {
    const revoked: string[] = [];
    let uploadCalls = 0;
    let uploadedSavedId: string | null = null;
    let resolveBeforeUpload!: (ok: boolean) => void;

    const store = createEpisodeSynthesisStore({
        revokeUrl: (url) => revoked.push(url),
        synthesize: async () => makeResult("blob:up-1"),
        upload: async () => {
            uploadCalls += 1;
            return makeSavedTask(`saved-${uploadCalls}`);
        },
        onUploaded: (_projectId, _episodeId, saved) => {
            uploadedSavedId = saved.id;
        },
    });

    await store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-1",
        snapshot: makeSnapshot("proj-1", "ep-1"),
        resolution: "720p",
    });

    const key = buildEpisodeSynthesisTaskKey("proj-1", "ep-1");

    // 1. onBeforeUpload 返回 false：恢复空闲态，不触发上传。
    await store.getState().uploadLocalResult({
        projectId: "proj-1",
        episodeId: "ep-1",
        onBeforeUpload: async () => false,
    });
    assert.equal(uploadCalls, 0);
    assert.equal(store.getState().tasks[key]?.phase, "idle");

    // 2. onBeforeUpload 抛错：恢复空闲态，不触发上传。
    let errMsg = "";
    await store.getState().uploadLocalResult({
        projectId: "proj-1",
        episodeId: "ep-1",
        onBeforeUpload: async () => {
            throw new Error("保存草稿失败");
        },
        onError: (msg) => {
            errMsg = msg;
        },
    });
    assert.equal(uploadCalls, 0);
    assert.equal(errMsg, "保存草稿失败");
    assert.equal(store.getState().tasks[key]?.phase, "idle");

    // 3. onBeforeUpload 异步在途期间调用 clearAllTasks()（登出/切号）：即使返回 true 也绝不能继续上传。
    const pendingUpload = store.getState().uploadLocalResult({
        projectId: "proj-1",
        episodeId: "ep-1",
        onBeforeUpload: () => new Promise<boolean>((resolve) => {
            resolveBeforeUpload = resolve;
        }),
    });
    store.getState().clearAllTasks();
    assert.deepEqual(revoked, ["blob:up-1"]);
    resolveBeforeUpload(true);
    await pendingUpload;
    assert.equal(uploadCalls, 0);
    assert.equal(uploadedSavedId, null);
    assert.deepEqual(store.getState().tasks, {});

    // 4. 正常上传成功并释放旧 Blob。
    await store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-2",
        snapshot: makeSnapshot("proj-1", "ep-2"),
        resolution: "720p",
    });
    await Promise.all([
        store.getState().uploadLocalResult({ projectId: "proj-1", episodeId: "ep-2" }),
        store.getState().uploadLocalResult({ projectId: "proj-1", episodeId: "ep-2" }),
    ]);
    assert.equal(uploadCalls, 1);
    assert.equal(uploadedSavedId, "saved-1");
    assert.equal(store.getState().tasks[buildEpisodeSynthesisTaskKey("proj-1", "ep-2")]?.localResult, null);
    assert.equal(revoked.includes("blob:up-1"), true);
});

test("LRU 最多保留 3 份已完成本地成片，并保护刚 touchTask 的预览项", async () => {
    const revoked: string[] = [];
    let clock = 1000;
    let seq = 0;

    const store = createEpisodeSynthesisStore({
        revokeUrl: (url) => revoked.push(url),
        now: () => {
            clock += 10;
            return clock;
        },
        synthesize: async (_snapshot, options) => {
            seq += 1;
            return makeResult(`blob:lru-${seq}`, options.resolution);
        },
    });

    for (const ep of ["ep-1", "ep-2", "ep-3"]) {
        await store.getState().startSynthesis({
            projectId: "proj-1",
            episodeId: ep,
            snapshot: makeSnapshot("proj-1", ep),
            resolution: "720p",
        });
    }

    // 用户回到 ep-1 预览播放，刷新活跃度；此时 ep-2 成为最久未用。
    store.getState().touchTask("proj-1", "ep-1");

    await store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-4",
        snapshot: makeSnapshot("proj-1", "ep-4"),
        resolution: "720p",
    });

    assert.ok(store.getState().tasks[buildEpisodeSynthesisTaskKey("proj-1", "ep-1")]?.localResult);
    assert.equal(store.getState().tasks[buildEpisodeSynthesisTaskKey("proj-1", "ep-2")]?.localResult, null);
    assert.ok(store.getState().tasks[buildEpisodeSynthesisTaskKey("proj-1", "ep-3")]?.localResult);
    assert.ok(store.getState().tasks[buildEpisodeSynthesisTaskKey("proj-1", "ep-4")]?.localResult);
    assert.deepEqual(revoked, ["blob:lru-2"]);
});

test("clearAllTasks() 中止所有在途合成并释放全部本地 Blob URL", async () => {
    const revoked: string[] = [];
    let activeSignal!: AbortSignal;

    const store = createEpisodeSynthesisStore({
        revokeUrl: (url) => revoked.push(url),
        synthesize: async (snapshot, options) => {
            if (snapshot.episodeId === "ep-running") {
                activeSignal = options.signal;
                return new Promise<SynthesizedEpisodeVideo>(() => undefined);
            }
            return makeResult("blob:done-1");
        },
    });

    await store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-done",
        snapshot: makeSnapshot("proj-1", "ep-done"),
        resolution: "720p",
    });
    void store.getState().startSynthesis({
        projectId: "proj-1",
        episodeId: "ep-running",
        snapshot: makeSnapshot("proj-1", "ep-running"),
        resolution: "720p",
    });

    store.getState().clearAllTasks();
    assert.equal(activeSignal.aborted, true);
    assert.deepEqual(revoked, ["blob:done-1"]);
    assert.deepEqual(store.getState().tasks, {});
});
