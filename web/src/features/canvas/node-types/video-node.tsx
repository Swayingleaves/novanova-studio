"use client";
import { isSingleVideoMode } from "@/features/generation/lib/video-generation-constraints";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, useEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from "react";
import { NodeResizer, type NodeProps, type Node } from "@xyflow/react";
import { Camera, Maximize2, Pause, Play, Video, Volume2, VolumeX } from "lucide-react";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { activateCanvasAudio, releaseCanvasAudio } from "../services/canvas-audio-playback";
import type { CanvasVideoNode } from "../types";
import { useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeGenerationMeta, CanvasNodeTitle, NodeError, NodeHoverSurface, NodeMediaLoading, NodeMediaUnavailable, TemporaryMediaBadge } from "./shared";
import { isTemporaryMediaItem } from "@/features/storage/storage-quota-notice";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { loadVideoCanvasCover } from "@/features/generation/lib/video-list-cover";
import { acquireCanvasImageLoadSlot, isElementNearViewport, type CanvasMediaLoadSlotHandle } from "../utils/canvas-media-load-queue";
import { useMediaUrl } from "@/shared/hooks/use-media-url";

/** 同一时刻最多并发加载 4 个未播放视频的 metadata，避免大画布占满连接池与解码器。 */
const MAX_CONCURRENT_VIDEO_METADATA_LOADS = 4;
const VIDEO_METADATA_SLOT_TIMEOUT_MS = 15_000;
let activeVideoMetadataLoads = 0;
const pendingVideoMetadataWaiters: Array<() => void> = [];

function acquireVideoMetadataSlot(onGranted: () => void): () => void {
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
            activeVideoMetadataLoads = Math.max(0, activeVideoMetadataLoads - 1);
            const next = pendingVideoMetadataWaiters.shift();
            if (next) next();
        } else {
            const index = pendingVideoMetadataWaiters.indexOf(grant);
            if (index >= 0) pendingVideoMetadataWaiters.splice(index, 1);
        }
    };

    const grant = () => {
        if (released) return;
        granted = true;
        activeVideoMetadataLoads += 1;
        timeoutId = setTimeout(release, VIDEO_METADATA_SLOT_TIMEOUT_MS);
        onGranted();
    };

    if (activeVideoMetadataLoads < MAX_CONCURRENT_VIDEO_METADATA_LOADS) {
        grant();
    } else {
        pendingVideoMetadataWaiters.push(grant);
    }
    return release;
}

export const VideoNode = memo(function VideoNode({ data, selected }: NodeProps<Node<CanvasVideoNode>>) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const { onCaptureVideoFrame } = actions;
    const theme = useCanvasTheme();
    const hasContent = Boolean(data.content.source);
    // 单视频处理沿用原片比例，不能把普通视频上次选择的尺寸标成输出分辨率。
    const { naturalWidth, naturalHeight } = data.frame;
    const displayedSize = isSingleVideoMode(data.generation.videoGenerationMode)
        ? hasContent && naturalWidth && naturalHeight ? `${naturalWidth}x${naturalHeight}` : undefined
        : data.generation.size;
    const isLoading = data.execution.phase === "running";
    const isError = data.execution.phase === "failed";
    // 记录加载失败的媒体地址，地址变化（重新生成/替换）后自动恢复显示。
    const [failedSource, setFailedSource] = useState<string | null>(null);
    // 有存储键时通过接口换取当前临时地址，地址过期后由渲染错误触发续签。
    const media = useMediaUrl({ storageKey: data.content.storageKey, url: data.content.source, objectStorage: data.content.objectStorage, kind: "media" });
    const displaySource = media.url || data.content.source;
    const isTemporaryExternalMedia = hasContent && isTemporaryMediaItem({ url: data.content.source, objectStorage: data.content.objectStorage });
    const isMediaUnavailable = hasContent && (failedSource === data.content.source || (Boolean(data.content.storageKey) && media.failed));
    const borderColor = selected ? theme.node.activeStroke : isError ? "#ef4444" : theme.node.stroke;

    return (
        <>
            <NodeResizer
                minWidth={220}
                minHeight={160}
                keepAspectRatio
                isVisible={selected}
                lineStyle={{ borderColor: theme.node.activeStroke }}
                handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }}
                onResizeEnd={(_, params) => {
                    actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y });
                }}
            />
            <NodeHoverSurface
                nodeId={data.id}
                className="relative flex select-none flex-col rounded-3xl border-2"
                style={{
                    width: "100%",
                    height: "100%",
                    background: hasContent && !isMediaUnavailable ? theme.canvas.background : theme.node.fill,
                    borderColor,
                    boxShadow: selected ? `0 0 0 1px ${theme.node.activeStroke}55` : undefined,
                }}
            >
                <CanvasNodeTitle nodeId={data.id} title={data.title} defaultTitle={translate("canvas.video")} onTitleChange={actions.onTitleChange} />
                <CanvasNodeGenerationMeta
                    selected={selected}
                    model={data.generation.model}
                    resolution={data.generation.quality}
                    size={displayedSize}
                />
                {isLoading ? (
                    <NodeMediaLoading progress={data.execution.progress} />
                ) : isError ? (
                    <NodeError node={data} />
                ) : isMediaUnavailable ? (
                    <NodeMediaUnavailable kind="video" temporary={isTemporaryExternalMedia} onRetry={() => { setFailedSource(null); media.retry(); }} />
                ) : hasContent ? (
                    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
                        <CanvasVideoPlayer
                            storageKey={data.content.storageKey}
                            source={displaySource}
                            reloadVersion={media.reloadVersion}
                            onDimensions={(width, height) => actions.onMediaDimensions?.(data.id, data.content.source, width, height)}
                            onMediaError={() => { if (data.content.storageKey) media.onError(); else setFailedSource(data.content.source); }}
                            onPreview={() => actions.onViewVideo(data)}
                            onCapture={onCaptureVideoFrame ? (video) => onCaptureVideoFrame(data, video) : undefined}
                        />
                        {isTemporaryExternalMedia ? <TemporaryMediaBadge /> : null}
                    </div>
                ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xl" style={{ color: theme.node.placeholder }}>
                        <Video className="size-9 opacity-35" />
                        <span>{translate("canvas.emptyVideoNode")}</span>
                    </div>
                )}
                <CanvasConnectionHandles />
            </NodeHoverSurface>
        </>
    );
});

type CanvasVideoPlayerProps = {
    storageKey?: string;
    source: string;
    reloadVersion: number;
    onDimensions: (width: number, height: number) => void;
    onMediaError: () => void;
    onPreview: () => void;
    onCapture?: (video: HTMLVideoElement) => Promise<void>;
};

const CONTROL_BUTTON = "grid size-7 shrink-0 place-items-center rounded-md hover:bg-[var(--canvas-video-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] disabled:opacity-40";
const COVER_RETRY_DELAYS_MS = [400, 1200] as const;

function CanvasVideoPlayer({ storageKey, source, reloadVersion, onDimensions, onMediaError, onPreview, onCapture }: CanvasVideoPlayerProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const wrapperRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const releaseSlotRef = useRef<(() => void) | null>(null);
    const coverSlotRef = useRef<CanvasMediaLoadSlotHandle | null>(null);
    const coverRetryCountRef = useRef(0);
    const coverRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mountedRef = useRef(true);
    const [inViewport, setInViewport] = useState(() => typeof IntersectionObserver === "undefined");
    const [coverUrl, setCoverUrl] = useState("");
    const [coverStatus, setCoverStatus] = useState<"loading" | "ready" | "none">(storageKey ? "loading" : "none");
    const [coverReloadVersion, setCoverReloadVersion] = useState(0);
    const [coverSlotReady, setCoverSlotReady] = useState(false);
    const [videoActivated, setVideoActivated] = useState(false);
    const [pendingAutoPlay, setPendingAutoPlay] = useState(false);
    const [metadataSlotReady, setMetadataSlotReady] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [muted, setMuted] = useState(true);
    const [frameReady, setFrameReady] = useState(false);
    const [capturing, setCapturing] = useState(false);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (coverRetryTimerRef.current !== null) {
                clearTimeout(coverRetryTimerRef.current);
                coverRetryTimerRef.current = null;
            }
            coverSlotRef.current?.release();
            coverSlotRef.current = null;
        };
    }, []);

    useEffect(() => {
        const element = wrapperRef.current;
        if (!element || typeof IntersectionObserver === "undefined") {
            setInViewport(true);
            return;
        }
        // 首帧同步判断一次视口范围，避免 ReactFlow 缩放变换下 IntersectionObserver 延迟回调。
        if (isElementNearViewport(element, 200)) {
            setInViewport(true);
        }
        const observer = new IntersectionObserver(
            (entries) => {
                const visible = entries.some((entry) => entry.isIntersecting);
                setInViewport(visible);
            },
            { rootMargin: "200px" },
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (coverRetryTimerRef.current !== null) {
            clearTimeout(coverRetryTimerRef.current);
            coverRetryTimerRef.current = null;
        }
        coverRetryCountRef.current = 0;
        setCoverReloadVersion(0);
        setCoverSlotReady(false);
        if (!storageKey) {
            setCoverUrl("");
            setCoverStatus("none");
            return;
        }
        let cancelled = false;
        setCoverStatus("loading");
        void loadVideoCanvasCover(storageKey)
            .then((url) => {
                if (cancelled) return;
                if (url) {
                    setCoverUrl(url);
                    setCoverStatus("ready");
                    return;
                }
                setCoverUrl("");
                setCoverStatus("none");
            })
            .catch(() => {
                if (!cancelled) {
                    setCoverUrl("");
                    setCoverStatus("none");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [storageKey]);

    useEffect(() => {
        if (inViewport) coverSlotRef.current?.promote();
    }, [inViewport]);

    const releaseCoverSlot = () => {
        coverSlotRef.current?.release();
        coverSlotRef.current = null;
    };

    const needsCoverSlot = coverStatus === "ready" && Boolean(coverUrl) && !videoActivated;

    useEffect(() => {
        if (!needsCoverSlot) {
            releaseCoverSlot();
            return;
        }
        if (coverSlotReady) return;
        const element = wrapperRef.current;
        const priority = element && isElementNearViewport(element, 240) ? "high" : "normal";
        const slot = acquireCanvasImageLoadSlot(priority, () => {
            if (mountedRef.current) setCoverSlotReady(true);
        });
        coverSlotRef.current = slot;
        return () => {
            slot.release();
            if (coverSlotRef.current === slot) coverSlotRef.current = null;
        };
    }, [coverSlotReady, needsCoverSlot]);

    // 滚动离开视口且处于暂停状态时，若有封面可回退到封面以释放解码器。
    useEffect(() => {
        if (!inViewport && !playing && videoActivated && coverStatus === "ready") {
            setVideoActivated(false);
            setPendingAutoPlay(false);
            setFrameReady(false);
        }
    }, [coverStatus, inViewport, playing, videoActivated]);

    const needsMetadataSlot = !videoActivated && coverStatus === "none" && inViewport;

    useEffect(() => {
        if (!needsMetadataSlot) {
            releaseSlotRef.current?.();
            releaseSlotRef.current = null;
            setMetadataSlotReady(false);
            return;
        }
        const release = acquireVideoMetadataSlot(() => setMetadataSlotReady(true));
        releaseSlotRef.current = release;
        return () => {
            release();
            if (releaseSlotRef.current === release) releaseSlotRef.current = null;
        };
    }, [needsMetadataSlot]);

    const releaseMetadataSlot = () => {
        releaseSlotRef.current?.();
        releaseSlotRef.current = null;
    };

    useEffect(() => {
        const video = videoRef.current;
        return () => {
            releaseMetadataSlot();
            if (video) releaseCanvasAudio(video);
        };
    }, []);

    // 媒体地址或手动重试变化时，清理上一轮播放状态。
    useEffect(() => {
        setCurrentTime(0);
        setDuration(0);
        setPlaying(false);
        setFrameReady(false);
    }, [source, reloadVersion]);

    const handleCoverError = () => {
        releaseCoverSlot();
        if (!storageKey || coverRetryTimerRef.current !== null) {
            setCoverUrl("");
            setCoverStatus("none");
            return;
        }
        const attempt = coverRetryCountRef.current;
        if (attempt >= COVER_RETRY_DELAYS_MS.length) {
            setCoverUrl("");
            setCoverStatus("none");
            return;
        }
        coverRetryCountRef.current = attempt + 1;
        const delayMs = COVER_RETRY_DELAYS_MS[attempt];
        coverRetryTimerRef.current = setTimeout(() => {
            coverRetryTimerRef.current = null;
            if (!mountedRef.current) return;
            if (attempt === 0) {
                setCoverReloadVersion((version) => version + 1);
                return;
            }
            void loadVideoCanvasCover(storageKey, { forceRefresh: true })
                .then((nextUrl) => {
                    if (!mountedRef.current) return;
                    if (nextUrl) {
                        setCoverUrl(nextUrl);
                        setCoverReloadVersion((version) => version + 1);
                        return;
                    }
                    setCoverUrl("");
                    setCoverStatus("none");
                })
                .catch(() => {
                    if (!mountedRef.current) return;
                    setCoverUrl("");
                    setCoverStatus("none");
                });
        }, delayMs);
    };

    const showVideoElement = videoActivated || (coverStatus === "none" && inViewport && metadataSlotReady);

    const syncFrame = ({ currentTarget: video }: SyntheticEvent<HTMLVideoElement>) => {
        setCurrentTime(video.currentTime);
        setFrameReady(!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0);
    };
    const syncDuration = ({ currentTarget: video }: SyntheticEvent<HTMLVideoElement>) => {
        setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    const togglePlayback = () => {
        if (capturing) return;
        const video = videoRef.current;
        if (!video) {
            setPendingAutoPlay(true);
            setVideoActivated(true);
            return;
        }
        if (video.paused) void video.play().catch(() => undefined);
        else video.pause();
    };
    const captureFrame = async () => {
        const video = videoRef.current;
        if (!onCapture || capturing) return;
        if (!video) {
            setPendingAutoPlay(false);
            setVideoActivated(true);
            return;
        }
        setCapturing(true);
        try {
            await onCapture(video);
        } finally {
            setCapturing(false);
        }
    };
    const timeLabel = `${formatAudioTime(currentTime)} / ${formatAudioTime(duration)}`;

    return (
        <div ref={wrapperRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
            {showVideoElement ? (
                <video
                    key={`${source}#${reloadVersion}`}
                    ref={videoRef}
                    src={source}
                    className="pointer-events-none block min-h-0 w-full flex-1 object-contain"
                    data-canvas-no-zoom
                    autoPlay={pendingAutoPlay}
                    muted={muted}
                    playsInline
                    preload={videoActivated ? "auto" : "metadata"}
                    onLoadedMetadata={({ currentTarget }) => {
                        releaseMetadataSlot();
                        onDimensions(currentTarget.videoWidth, currentTarget.videoHeight);
                    }}
                    onDurationChange={syncDuration}
                    onLoadedData={(event) => {
                        releaseMetadataSlot();
                        syncFrame(event);
                    }}
                    onTimeUpdate={syncFrame}
                    onSeeking={() => setFrameReady(false)}
                    onSeeked={syncFrame}
                    onPlay={({ currentTarget }) => {
                        setPendingAutoPlay(false);
                        if (currentTarget.paused) return;
                        activateCanvasAudio(currentTarget);
                        setPlaying(true);
                    }}
                    onPause={() => setPlaying(false)}
                    onEnded={() => setPlaying(false)}
                    onError={() => {
                        releaseMetadataSlot();
                        setFrameReady(false);
                        onMediaError();
                    }}
                />
            ) : coverStatus === "ready" && coverUrl && coverSlotReady ? (
                <img
                    key={`${storageKey || coverUrl}#${coverReloadVersion}`}
                    src={coverUrl}
                    alt=""
                    decoding="async"
                    className="pointer-events-none block min-h-0 w-full flex-1 object-contain"
                    draggable={false}
                    onLoad={releaseCoverSlot}
                    onError={handleCoverError}
                />
            ) : (
                <div className="flex min-h-0 w-full flex-1 items-center justify-center" style={{ color: theme.node.placeholder }}>
                    <Video className="size-8 opacity-30" aria-hidden="true" />
                </div>
            )}
            <div
                data-canvas-video-controls
                data-canvas-no-zoom
                className="nodrag nopan nowheel absolute inset-x-0 bottom-0 flex h-8 shrink-0 items-center gap-1 px-1.5"
                style={{ background: theme.node.panel, color: theme.node.text, "--canvas-video-control-hover": `color-mix(in srgb, ${theme.node.text} 10%, transparent)` } as CSSProperties}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
            >
                <button type="button" className={CONTROL_BUTTON} aria-label={translate(playing ? "canvas.pause" : "canvas.play_c33961")} disabled={capturing} onClick={togglePlayback}>
                    {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <input
                    type="range"
                    className="min-w-0 flex-1 cursor-pointer focus-visible:outline-2 disabled:cursor-default"
                    aria-label={translate("canvas.videoNodeProgress")}
                    aria-valuetext={timeLabel}
                    title={timeLabel}
                    style={{ accentColor: theme.node.activeStroke }}
                    min={0}
                    max={duration || 1}
                    step={0.05}
                    value={Math.min(currentTime, duration)}
                    disabled={!duration || capturing}
                    onChange={(event) => {
                        const video = videoRef.current;
                        if (!video) return;
                        const time = event.currentTarget.valueAsNumber;
                        if (time !== video.currentTime) {
                            video.currentTime = time;
                            setFrameReady(false);
                        }
                        setCurrentTime(time);
                    }}
                />
                <button type="button" className={CONTROL_BUTTON} aria-label={translate(muted ? "canvas.videoNodeUnmute" : "canvas.videoNodeMute")} onClick={() => setMuted((value) => !value)}>
                    {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                </button>
                {onCapture ? (
                    <button type="button" className={CONTROL_BUTTON} aria-label={translate("canvas.captureVideoFrame")} title={translate("canvas.captureVideoFrame")} disabled={!frameReady || capturing} aria-busy={capturing} onClick={() => void captureFrame()}>
                        <Camera className="size-4" />
                    </button>
                ) : null}
                <button type="button" className={CONTROL_BUTTON} aria-label={translate("canvas.playEnlargedVideo")} title={translate("canvas.playEnlargedVideo")} onClick={onPreview}>
                    <Maximize2 className="size-4" />
                </button>
            </div>
        </div>
    );
}
