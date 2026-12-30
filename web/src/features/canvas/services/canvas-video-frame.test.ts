import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { captureCanvasVideoFrame } from "./canvas-video-frame";

class TestVideo extends EventTarget {
    seeking = false;
    readyState = 2;
    videoWidth = 320;
    videoHeight = 180;
    currentTime = 2;
    error = null;
    paused = false;

    pause() { this.paused = true; }
}

function withCanvas(t: TestContext) {
    const raw = new Blob(["frame"], { type: "image/png" });
    const drawn: number[] = [];
    const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (video: TestVideo) => drawn.push(video.currentTime) }),
        toBlob: (callback: (blob: Blob) => void, type: string) => {
            assert.equal(type, "image/png");
            callback(raw);
        },
    };
    const old = Object.getOwnPropertyDescriptors(globalThis);
    Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
    Object.defineProperty(globalThis, "HTMLMediaElement", { configurable: true, value: { HAVE_CURRENT_DATA: 2 } });
    t.after(() => {
        for (const name of ["document", "HTMLMediaElement"] as const) {
            if (old[name]) Object.defineProperty(globalThis, name, old[name]);
            else Reflect.deleteProperty(globalThis, name);
        }
    });
    return { raw, canvas, drawn };
}

class MockSourceVideo extends EventTarget {
    seeking = false;
    readyState = 0;
    videoWidth = 320;
    videoHeight = 180;
    error = null;
    paused = false;
    crossOrigin = "";
    preload = "";
    duration = 12;
    private _src = "";
    private _currentTime = 0;
    private readonly onSetSrc?: (video: MockSourceVideo, value: string) => void;
    private readonly onSetCurrentTime?: (video: MockSourceVideo, value: number) => void;

    constructor(handlers: {
        duration?: number;
        readyState?: number;
        onSetSrc?: (video: MockSourceVideo, value: string) => void;
        onSetCurrentTime?: (video: MockSourceVideo, value: number) => void;
    }) {
        super();
        if (handlers.duration !== undefined) this.duration = handlers.duration;
        if (handlers.readyState !== undefined) this.readyState = handlers.readyState;
        this.onSetSrc = handlers.onSetSrc;
        this.onSetCurrentTime = handlers.onSetCurrentTime;
    }

    pause() { this.paused = true; }

    get src() { return this._src; }
    set src(value: string) {
        this._src = value;
        this.onSetSrc?.(this, value);
    }

    get currentTime() { return this._currentTime; }
    set currentTime(value: number) {
        this._currentTime = value;
        this.onSetCurrentTime?.(this, value);
    }

    removeAttribute() {
        this._src = "";
    }

    load() {}
}

function withVideoElements(t: TestContext, onCreateVideo: () => MockSourceVideo) {
    const raw = new Blob(["frame"], { type: "image/png" });
    const drawn: number[] = [];
    const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (video: TestVideo) => drawn.push(video.currentTime) }),
        toBlob: (callback: (blob: Blob) => void, type: string) => {
            assert.equal(type, "image/png");
            callback(raw);
        },
    };
    const old = Object.getOwnPropertyDescriptors(globalThis);
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: { createElement: (tag: string) => (tag === "video" ? onCreateVideo() : canvas) },
    });
    Object.defineProperty(globalThis, "HTMLMediaElement", {
        configurable: true,
        value: { HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 },
    });
    Object.defineProperty(globalThis, "URL", {
        configurable: true,
        value: { createObjectURL: () => "blob:fallback", revokeObjectURL: () => {} },
    });
    t.after(() => {
        for (const name of ["document", "HTMLMediaElement", "URL"] as const) {
            if (old[name]) Object.defineProperty(globalThis, name, old[name]);
            else Reflect.deleteProperty(globalThis, name);
        }
    });
    return { raw, canvas, drawn };
}

test("直链支持 CORS 寻帧截尾帧时不调用 readVideo", async (t) => {
    const created: MockSourceVideo[] = [];
    const assignedSrcs: string[] = [];
    const { raw, drawn } = withVideoElements(t, () => {
        const element = new MockSourceVideo({
            duration: 12,
            readyState: 0,
            onSetSrc: (video, value) => {
                assignedSrcs.push(value);
                queueMicrotask(() => {
                    video.readyState = 2;
                    video.dispatchEvent(new Event("loadedmetadata"));
                });
            },
            onSetCurrentTime: (video) => {
                queueMicrotask(() => video.dispatchEvent(new Event("seeked")));
            },
        });
        created.push(element);
        return element;
    });

    const result = await captureCanvasVideoFrame(
        "last",
        async () => assert.fail("直链截帧成功时不应下载整段视频"),
        new AbortController().signal,
        "https://cdn.example.com/large.mp4",
    );
    assert.equal(result, raw);
    assert.equal(created.length, 1);
    assert.equal(created[0].crossOrigin, "anonymous");
    assert.equal(created[0].preload, "metadata");
    assert.deepEqual(assignedSrcs, ["https://cdn.example.com/large.mp4"]);
    assert.equal(created[0].src, "");
    assert.ok(Math.abs(drawn[0] - (12 - 0.000001)) < 1e-9);
});

test("直链截帧失败时自动回退到 readVideo 流式下载截帧", async (t) => {
    let attempts = 0;
    let readVideoCalled = 0;
    const { raw } = withVideoElements(t, () => {
        const attempt = ++attempts;
        return new MockSourceVideo({
            duration: 5,
            readyState: 0,
            onSetSrc: (video) => {
                queueMicrotask(() => {
                    if (attempt === 1) {
                        video.dispatchEvent(new Event("error"));
                    } else {
                        video.readyState = 2;
                        video.dispatchEvent(new Event("loadedmetadata"));
                    }
                });
            },
        });
    });

    const result = await captureCanvasVideoFrame(
        "first",
        async () => {
            readVideoCalled += 1;
            return new Blob(["video"], { type: "video/mp4" });
        },
        new AbortController().signal,
        "https://no-cors.example.com/large.mp4",
    );
    assert.equal(result, raw);
    assert.equal(readVideoCalled, 1);
});

test("signal 取消时直链失败不会继续回退调用 readVideo", async (t) => {
    const controller = new AbortController();
    let readVideoCalled = 0;
    withVideoElements(t, () => new MockSourceVideo({
        duration: 5,
        readyState: 0,
        onSetSrc: () => {
            queueMicrotask(() => controller.abort());
        },
    }));

    await assert.rejects(
        captureCanvasVideoFrame(
            "last",
            async () => {
                readVideoCalled += 1;
                return new Blob(["video"], { type: "video/mp4" });
            },
            controller.signal,
            "https://cdn.example.com/large.mp4",
        ),
        { name: "AbortError" },
    );
    assert.equal(readVideoCalled, 0);
});

test("同步 readyState >= HAVE_METADATA 时跳过等待且不会泄漏定时器或触发未处理拒绝", async (t) => {
    const controller = new AbortController();
    const { raw } = withVideoElements(t, () => new MockSourceVideo({
        duration: 8,
        readyState: 2,
    }));

    const result = await captureCanvasVideoFrame(
        "first",
        async () => assert.fail("同步就绪时不应触发回退"),
        controller.signal,
        "https://cdn.example.com/cached.mp4",
    );
    assert.equal(result, raw);
    // 立即触发 abort 验证跳过 await 的 waiter 监听已经被正确清理。
    controller.abort();
});

test("HTMLVideoElement 触发 SecurityError 时回退直链并在失败后走 readVideo", async (t) => {
    let calls = 0;
    let readVideoCalled = 0;
    const raw = new Blob(["frame"], { type: "image/png" });
    const old = Object.getOwnPropertyDescriptors(globalThis);
    const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: () => {} }),
        toBlob: (callback: (blob: Blob) => void) => {
            calls += 1;
            if (calls === 1) throw new DOMException("Tainted canvas", "SecurityError");
            callback(raw);
        },
    };
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: {
            createElement: (tag: string) =>
                tag === "video"
                    ? new MockSourceVideo({
                          duration: 10,
                          readyState: 0,
                          onSetSrc: (video, value) => {
                              queueMicrotask(() => {
                                  if (value.startsWith("https://")) {
                                      video.dispatchEvent(new Event("error"));
                                  } else {
                                      video.readyState = 2;
                                      video.dispatchEvent(new Event("loadedmetadata"));
                                  }
                              });
                          },
                          onSetCurrentTime: (video) => {
                              queueMicrotask(() => video.dispatchEvent(new Event("seeked")));
                          },
                      })
                    : canvas,
        },
    });
    Object.defineProperty(globalThis, "HTMLMediaElement", {
        configurable: true,
        value: { HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 },
    });
    Object.defineProperty(globalThis, "URL", {
        configurable: true,
        value: { createObjectURL: () => "blob:fallback", revokeObjectURL: () => {} },
    });
    t.after(() => {
        for (const name of ["document", "HTMLMediaElement", "URL"] as const) {
            if (old[name]) Object.defineProperty(globalThis, name, old[name]);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    const video = new TestVideo();
    const result = await captureCanvasVideoFrame(
        video as unknown as HTMLVideoElement,
        async () => {
            readVideoCalled += 1;
            return new Blob(["video"], { type: "video/mp4" });
        },
        new AbortController().signal,
        "https://no-cors.example.com/large.mp4",
    );
    assert.equal(result, raw);
    assert.equal(readVideoCalled, 1);
});

test("视频仍在跳转时，截帧等待目标画面并保留原始尺寸", async (t) => {
    const { raw, canvas, drawn } = withCanvas(t);
    const video = new TestVideo();
    video.seeking = true;
    const result = captureCanvasVideoFrame(video as unknown as HTMLVideoElement, async () => assert.fail("不应下载可直接截取的视频"), new AbortController().signal);
    assert.equal(video.paused, true);
    assert.deepEqual(drawn, []);
    video.currentTime = 3.5;
    video.seeking = false;
    video.dispatchEvent(new Event("seeked"));
    assert.equal(await result, raw);
    assert.deepEqual(drawn, [3.5]);
    assert.deepEqual([canvas.width, canvas.height], [320, 180]);
});

test("切换画布时取消等待中的截帧，随后到达的事件不会绘制", async (t) => {
    const { drawn } = withCanvas(t);
    const video = new TestVideo();
    video.seeking = true;
    const controller = new AbortController();
    const result = captureCanvasVideoFrame(video as unknown as HTMLVideoElement, async () => assert.fail("不应下载已取消的视频"), controller.signal);
    controller.abort();
    await assert.rejects(result, { name: "AbortError" });
    video.dispatchEvent(new Event("seeked"));
    assert.deepEqual(drawn, []);
});
