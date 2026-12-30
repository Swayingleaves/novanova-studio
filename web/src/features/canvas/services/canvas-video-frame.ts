/** 截取节点正在显示的画面；支持直链跨域 Range 寻帧时优先直取，失败再回退媒体流下载。 */
export async function captureCanvasVideoFrame(
    video: HTMLVideoElement | "first" | "last",
    readVideo: () => Promise<Blob | null>,
    signal: AbortSignal,
    directUrl?: string,
): Promise<Blob> {
    signal.throwIfAborted();
    if (typeof video === "string") return captureFrameWithFallback(video, readVideo, signal, directUrl);
    video.pause();
    if (video.seeking) await waitForFrame(video, "seeked", signal);
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitForFrame(video, "loadeddata", signal);
    signal.throwIfAborted();
    const time = video.currentTime;
    try {
        return await encodeFrame(video);
    } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "SecurityError") throw error;
    }

    return captureFrameWithFallback(time, readVideo, signal, directUrl || video.currentSrc);
}

/** 优先尝试带 CORS 的直链寻帧（避免整段下载大视频），失败且未取消时回退流式下载。 */
async function captureFrameWithFallback(
    time: number | "first" | "last",
    readVideo: () => Promise<Blob | null>,
    signal: AbortSignal,
    directUrl?: string,
): Promise<Blob> {
    const trimmedUrl = directUrl?.trim();
    if (trimmedUrl) {
        try {
            return await captureVideoSourceFrame(trimmedUrl, time, signal, {
                crossOrigin: "anonymous",
                preload: time === "first" || time === 0 ? "auto" : "metadata",
            });
        } catch (error) {
            if (signal.aborted) throw error;
        }
    }
    return captureStoredFrame(time, readVideo, signal);
}

/** 下载视频 Blob 后使用独立播放器定位画面，保留画布播放器的播放进度。 */
async function captureStoredFrame(time: number | "first" | "last", readVideo: () => Promise<Blob | null>, signal: AbortSignal): Promise<Blob> {
    signal.throwIfAborted();
    const blob = await readVideo();
    signal.throwIfAborted();
    if (!blob) throw new Error("Video is unavailable");
    const source = URL.createObjectURL(blob);
    try {
        return await captureVideoSourceFrame(source, time, signal);
    } finally {
        URL.revokeObjectURL(source);
    }
}

/** 使用独立播放器从指定来源定位并编码目标帧。 */
async function captureVideoSourceFrame(
    source: string,
    time: number | "first" | "last",
    signal: AbortSignal,
    options?: { crossOrigin?: string; preload?: HTMLVideoElement["preload"] },
): Promise<Blob> {
    signal.throwIfAborted();
    const copy = document.createElement("video");
    try {
        if (options?.crossOrigin) copy.crossOrigin = options.crossOrigin;
        copy.preload = options?.preload ?? "auto";
        const metadataWaiter = createFrameWaiter(copy, ["loadedmetadata"], signal);
        try {
            copy.src = source;
            if (copy.readyState < HTMLMediaElement.HAVE_METADATA) {
                await metadataWaiter.promise;
            } else {
                metadataWaiter.cancel();
            }
        } catch (error) {
            metadataWaiter.cancel();
            throw error;
        }
        // 播放到结尾时取最后可解码的画面，而不是跳到时长界外。
        if (time === "last" && !Number.isFinite(copy.duration)) throw new Error("无法读取视频时长");
        const end = Math.max(0, copy.duration - 0.000001);
        const position = time === "first" ? 0 : time === "last" ? end : Number.isFinite(end) ? Math.min(time, end) : time;
        if (position !== copy.currentTime) {
            const seekWaiter = createFrameWaiter(copy, ["seeked"], signal);
            try {
                copy.currentTime = position;
                await seekWaiter.promise;
            } catch (error) {
                seekWaiter.cancel();
                throw error;
            }
        }
        if (copy.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            copy.preload = "auto";
            await createFrameWaiter(copy, ["loadeddata", "canplay"], signal).promise;
        }
        return await encodeFrame(copy);
    } finally {
        copy.removeAttribute("src");
        copy.load();
    }
}

function encodeFrame(video: HTMLVideoElement): Promise<Blob> {
    if (!video.videoWidth || !video.videoHeight) throw new Error("Video frame is unavailable");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    context.drawImage(video, 0, 0);
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the video frame")), "image/png");
    });
}

function waitForFrame(video: HTMLVideoElement, eventName: "loadedmetadata" | "loadeddata" | "seeked", signal: AbortSignal): Promise<void> {
    return createFrameWaiter(video, [eventName], signal).promise;
}

/** 创建可显式取消的媒体事件等待器，避免跳过 await 或同步抛错时泄漏定时器与触发未处理拒绝。 */
function createFrameWaiter(
    video: HTMLVideoElement,
    eventNames: ReadonlyArray<"loadedmetadata" | "loadeddata" | "canplay" | "seeked">,
    signal: AbortSignal,
): { promise: Promise<void>; cancel: () => void } {
    let settled = false;
    let cleanup = () => {};
    let resolveWait = () => {};
    const promise = new Promise<void>((resolve, reject) => {
        resolveWait = resolve;
        if (signal.aborted) {
            settled = true;
            reject(signal.reason);
            return;
        }
        if (video.error) {
            settled = true;
            reject(new Error("Could not decode the video frame"));
            return;
        }
        const finish = (callback: () => void) => {
            if (settled) return;
            settled = true;
            cleanup();
            callback();
        };
        const ready = () => finish(resolve);
        const failed = () => finish(() => reject(new Error("Could not decode the video frame")));
        const aborted = () => finish(() => reject(signal.reason));
        const timer = setTimeout(failed, 15_000);
        cleanup = () => {
            clearTimeout(timer);
            for (const eventName of eventNames) {
                video.removeEventListener(eventName, ready);
            }
            video.removeEventListener("error", failed);
            signal.removeEventListener("abort", aborted);
        };
        for (const eventName of eventNames) {
            video.addEventListener(eventName, ready);
        }
        video.addEventListener("error", failed);
        signal.addEventListener("abort", aborted);
    });
    return {
        promise,
        cancel: () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolveWait();
        },
    };
}
