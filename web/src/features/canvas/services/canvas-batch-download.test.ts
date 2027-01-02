import assert from "node:assert/strict";
import test from "node:test";

import { createAudioNode, createImageNode, createScriptNode, createTextNode } from "../constants.ts";
import type { CanvasAudioNode, CanvasImageNode } from "../types.ts";
import { runCanvasBatchDownload, type CanvasBatchDownloadDependencies, type CanvasBatchDownloadZipEntry } from "./canvas-batch-download.ts";

const DEFAULT_NAMES = {
    text: "文本",
    script: "剧本",
    image: "图片",
    video: "视频",
    audio: "音频",
};

function makeImage(id: string, title: string, source = "https://example.com/a.jpg", bytes?: number): CanvasImageNode {
    const base = createImageNode({ id, title, position: { x: 0, y: 0 } });
    return {
        ...base,
        content: { ...base.content, source, bytes, mimeType: "image/jpeg" },
    };
}

function makeAudio(id: string, title: string, overrides?: Partial<CanvasAudioNode["content"]>): CanvasAudioNode {
    const base = createAudioNode({ id, title, position: { x: 0, y: 0 } });
    return {
        ...base,
        content: {
            ...base.content,
            source: "https://example.com/a.mp3",
            mimeType: "audio/mpeg",
            ...overrides,
        },
    };
}

function createMockDeps(overrides?: Partial<CanvasBatchDownloadDependencies>) {
    const saved: Array<{ blob: Blob; fileName: string }> = [];
    const zipped: CanvasBatchDownloadZipEntry[][] = [];
    let watermarkCalls = 0;

    const deps: CanvasBatchDownloadDependencies = {
        requestWatermarkChoice: async () => {
            watermarkCalls += 1;
            return { removeWatermark: true, acknowledged: true };
        },
        fetchMediaBlob: async () => new Blob([new Uint8Array(10)], { type: "image/jpeg" }),
        applyWatermark: async (blob) => new Blob([blob, new Uint8Array(5)], { type: "image/png" }),
        clipAudio: async () => ({
            blob: new Blob([new Uint8Array(16)], { type: "audio/wav" }),
            durationMs: 1000,
            mimeType: "audio/wav",
        }),
        createZip: async (entries) => {
            zipped.push(entries);
            return new Blob([new Uint8Array(20)], { type: "application/zip" });
        },
        saveFile: (blob, fileName) => {
            saved.push({ blob, fileName });
        },
        ...overrides,
    };

    return {
        deps,
        saved,
        zipped,
        getWatermarkCalls: () => watermarkCalls,
    };
}

test("阶段 1 预估超限直接快速拒绝，零网络请求且不弹水印窗", async () => {
    let fetchCalls = 0;
    const mock = createMockDeps({
        fetchMediaBlob: async () => {
            fetchCalls += 1;
            return new Blob([new Uint8Array(10)]);
        },
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [makeImage("i1", "图1", "https://example.com/1.jpg", 101)],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            maxBytes: 100,
        },
        mock.deps,
    );

    assert.equal(result.status, "size_limit_exceeded");
    if (result.status === "size_limit_exceeded") {
        assert.equal(result.stage, "estimate");
        assert.equal(result.actualBytes, 101);
        assert.equal(result.maxBytes, 100);
    }
    assert.equal(fetchCalls, 0);
    assert.equal(mock.getWatermarkCalls(), 0);
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});

test("限流并发峰值不超过 3 且仅对包含图片的批次弹 1 次水印确认", async () => {
    let active = 0;
    let peak = 0;
    const mock = createMockDeps({
        fetchMediaBlob: async () => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((resolve) => setTimeout(resolve, 15));
            active -= 1;
            return new Blob([new Uint8Array(8)], { type: "image/jpeg" });
        },
    });
    const nodes = Array.from({ length: 7 }, (_, i) => makeImage(`i-${i}`, "同名图"));
    const result = await runCanvasBatchDownload(
        {
            nodes,
            canvasTitle: "测试画布",
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            now: new Date(2027, 0, 2, 12, 0, 0),
        },
        mock.deps,
    );

    assert.equal(result.status, "completed");
    assert.ok(peak <= 3, `并发峰值应 <= 3，实际为 ${peak}`);
    assert.equal(mock.getWatermarkCalls(), 1);
    assert.equal(mock.zipped.length, 1);
    assert.equal(mock.zipped[0].length, 7);
    assert.equal(mock.zipped[0][0].name, "同名图.jpg");
    assert.equal(mock.zipped[0][1].name, "同名图-2.jpg");
    assert.equal(mock.saved[0].fileName, "测试画布-批量下载-20270102-120000.zip");
});

test("阶段 2 水印重编码后体积暴涨触发流式熔断且不调用 createZip 与 saveFile", async () => {
    const mock = createMockDeps({
        requestWatermarkChoice: async () => ({ removeWatermark: false, acknowledged: true }),
        fetchMediaBlob: async () => new Blob([new Uint8Array(50)], { type: "image/jpeg" }),
        applyWatermark: async () => new Blob([new Uint8Array(120)], { type: "image/png" }),
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [makeImage("i1", "图1", "https://example.com/1.jpg", 50)],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            maxBytes: 100,
        },
        mock.deps,
    );

    assert.equal(result.status, "size_limit_exceeded");
    if (result.status === "size_limit_exceeded") {
        assert.equal(result.stage, "stream");
        assert.equal(result.actualBytes, 120);
    }
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});

test("MediaSizeLimitError 透传触发流式熔断而不会被吞进 failedItems", async () => {
    const mock = createMockDeps({
        fetchMediaBlob: async () => {
            const error = new Error("too large") as Error & { maxBytes: number; actualBytes: number };
            error.name = "MediaSizeLimitError";
            error.maxBytes = 100;
            error.actualBytes = 180;
            throw error;
        },
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [makeImage("i1", "大图"), makeImage("i2", "图2")],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            maxBytes: 100,
        },
        mock.deps,
    );

    assert.equal(result.status, "size_limit_exceeded");
    if (result.status === "size_limit_exceeded") {
        assert.equal(result.stage, "stream");
        assert.equal(result.actualBytes, 180);
    }
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});

test("水印重编码时扩展名跟随 MIME 更新，且裁剪音频导出为 wav", async () => {
    let clippedRange: [number, number] | null = null;
    const mock = createMockDeps({
        requestWatermarkChoice: async () => ({ removeWatermark: false, acknowledged: true }),
        applyWatermark: async () => new Blob([new Uint8Array(12)], { type: "image/png" }),
        clipAudio: async (_blob, startMs, endMs) => {
            clippedRange = [startMs, endMs];
            return { blob: new Blob([new Uint8Array(24)], { type: "audio/wav" }), durationMs: 2000, mimeType: "audio/wav" };
        },
    });
    const nodes = [
        createTextNode({ id: "t1", title: "说明", position: { x: 0, y: 0 }, text: "hello" }),
        createScriptNode({ id: "s1", title: "脚本", position: { x: 0, y: 0 }, content: { markdown: "# title" } }),
        makeImage("i1", "封面", "https://example.com/cover.jpg"),
        makeAudio("a1", "配音", { durationMilliseconds: 5000, trimStartMilliseconds: 1000, trimEndMilliseconds: 3000 }),
    ];

    const result = await runCanvasBatchDownload(
        {
            nodes,
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
        },
        mock.deps,
    );

    assert.equal(result.status, "completed");
    assert.deepEqual(clippedRange, [1000, 3000]);
    assert.deepEqual(
        mock.zipped[0].map((entry) => entry.name),
        ["说明.txt", "脚本.md", "封面.png", "配音.wav"],
    );
});

test("无图片节点时不请求水印确认", async () => {
    const mock = createMockDeps();
    const result = await runCanvasBatchDownload(
        {
            nodes: [createTextNode({ id: "t1", title: "文本", position: { x: 0, y: 0 }, text: "内容" })],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
        },
        mock.deps,
    );

    assert.equal(result.status, "completed");
    assert.equal(mock.getWatermarkCalls(), 0);
});

test("部分失败仍打包其余成功文件，全失败不调用 createZip", async () => {
    const partialMock = createMockDeps({
        fetchMediaBlob: async (media) => {
            if (media.url?.includes("bad")) throw new Error("network error");
            return new Blob([new Uint8Array(10)], { type: "image/jpeg" });
        },
    });
    const partialResult = await runCanvasBatchDownload(
        {
            nodes: [makeImage("good", "好图", "https://example.com/good.jpg"), makeImage("bad", "坏图", "https://example.com/bad.jpg")],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
        },
        partialMock.deps,
    );

    assert.equal(partialResult.status, "completed");
    if (partialResult.status === "completed") {
        assert.equal(partialResult.succeededCount, 1);
        assert.equal(partialResult.failedItems.length, 1);
        assert.equal(partialResult.failedItems[0].nodeId, "bad");
    }
    assert.equal(partialMock.zipped.length, 1);
    assert.equal(partialMock.saved.length, 1);

    const allFailMock = createMockDeps({
        fetchMediaBlob: async () => {
            throw new Error("all failed");
        },
    });
    const allFailResult = await runCanvasBatchDownload(
        {
            nodes: [makeImage("bad1", "坏图1"), makeImage("bad2", "坏图2")],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
        },
        allFailMock.deps,
    );

    assert.equal(allFailResult.status, "completed");
    if (allFailResult.status === "completed") {
        assert.equal(allFailResult.succeededCount, 0);
        assert.equal(allFailResult.failedItems.length, 2);
    }
    assert.equal(allFailMock.zipped.length, 0);
    assert.equal(allFailMock.saved.length, 0);
});

test("外部 AbortSignal 取消时静默返回 aborted 且不触发保存", async () => {
    const controller = new AbortController();
    const mock = createMockDeps({
        requestWatermarkChoice: async () => {
            controller.abort();
            return { removeWatermark: true, acknowledged: true };
        },
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [makeImage("i1", "图1")],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            signal: controller.signal,
        },
        mock.deps,
    );

    assert.deepEqual(result, { status: "aborted" });
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});

test("并发完成 1 条后再触发 MediaSizeLimitError 时累计字节并中止整批", async () => {
    let signalAbortedAfterError = false;
    const mock = createMockDeps({
        fetchMediaBlob: async (media, options) => {
            if (media.url?.includes("ok-first")) {
                return new Blob([new Uint8Array(60)], { type: "image/jpeg" });
            }
            if (media.url?.includes("overflow")) {
                await new Promise((resolve) => setTimeout(resolve, 15));
                const error = new Error("overflow") as Error & { maxBytes: number; actualBytes: number };
                error.name = "MediaSizeLimitError";
                error.maxBytes = options.maxBytes;
                error.actualBytes = 55;
                throw error;
            }
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => resolve(undefined), 100);
                options.signal.addEventListener("abort", () => {
                    clearTimeout(timer);
                    signalAbortedAfterError = true;
                    reject(new DOMException("aborted", "AbortError"));
                });
            });
            return new Blob([new Uint8Array(10)], { type: "image/jpeg" });
        },
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [
                makeImage("i1", "先完成", "https://example.com/ok-first.jpg"),
                makeImage("i2", "超限", "https://example.com/overflow.jpg"),
                makeImage("i3", "慢请求", "https://example.com/slow.jpg"),
            ],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            maxBytes: 100,
        },
        mock.deps,
    );

    assert.equal(result.status, "size_limit_exceeded");
    if (result.status === "size_limit_exceeded") {
        assert.equal(result.stage, "stream");
        assert.equal(result.actualBytes, 115);
    }
    assert.equal(signalAbortedAfterError, true);
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});

test("3 路并发单文件均未超限但合计超过上限时触发流式熔断", async () => {
    const mock = createMockDeps({
        fetchMediaBlob: async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
            return new Blob([new Uint8Array(40)], { type: "image/jpeg" });
        },
    });
    const result = await runCanvasBatchDownload(
        {
            nodes: [
                makeImage("i1", "图1"),
                makeImage("i2", "图2"),
                makeImage("i3", "图3"),
            ],
            defaultCanvasTitle: "未命名",
            archiveSuffix: "批量下载",
            defaultFileNames: DEFAULT_NAMES,
            maxBytes: 100,
        },
        mock.deps,
    );

    assert.equal(result.status, "size_limit_exceeded");
    if (result.status === "size_limit_exceeded") {
        assert.equal(result.stage, "stream");
        assert.equal(result.actualBytes, 120);
        assert.equal(result.maxBytes, 100);
    }
    assert.equal(mock.zipped.length, 0);
    assert.equal(mock.saved.length, 0);
});
