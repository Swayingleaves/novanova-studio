"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Modal } from "antd";
import { Pause, Play, Scissors } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import type { CanvasVideoNode } from "../types";
import { useCanvasTheme } from "./canvas-theme-provider";

type CanvasNodeVideoTrimDialogProps = {
    node: CanvasVideoNode | null;
    open: boolean;
    loading: boolean;
    onClose: () => void;
    onConfirm: (startMs: number, endMs: number) => void;
};

const MINIMUM_CLIP_MILLISECONDS = 100;
type TrimDragTarget = "start" | "end" | "range";

/** 将毫秒格式化为 MM:SS.d（精确到 0.1 秒）。 */
function formatTrimTime(milliseconds: number): string {
    const safeMs = Number.isFinite(milliseconds) ? Math.max(0, Math.round(milliseconds)) : 0;
    const totalTenths = Math.round(safeMs / 100);
    const tenths = totalTenths % 10;
    const totalSeconds = Math.floor(totalTenths / 10);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${tenths}`;
}

function clamp(value: number, minimum: number, maximum: number) {
    return Math.min(maximum, Math.max(minimum, value));
}

/** 视频节点时间裁剪对话框，裁剪结果在服务端生成真实 MP4 后以新节点保存。 */
export function CanvasNodeVideoTrimDialog({ node, open, loading, onClose, onConfirm }: CanvasNodeVideoTrimDialogProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const videoMedia = useMediaUrl({
        storageKey: node?.content.storageKey,
        url: node?.content.source,
        objectStorage: node?.content.objectStorage,
        kind: "media",
    });
    const videoSource = videoMedia.url || node?.content.source || "";
    const initialDurationMs = node?.content.durationMilliseconds && node.content.durationMilliseconds > 0
        ? Math.round(node.content.durationMilliseconds)
        : 0;

    const [durationMs, setDurationMs] = useState(initialDurationMs);
    const [startMs, setStartMs] = useState(0);
    const [endMs, setEndMs] = useState(initialDurationMs);
    const [previewTimeMs, setPreviewTimeMs] = useState(0);
    const [previewPlaying, setPreviewPlaying] = useState(false);

    const videoRef = useRef<HTMLVideoElement>(null);
    const timelineRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open || !node) return;
        const baseDuration = node.content.durationMilliseconds && node.content.durationMilliseconds > 0
            ? Math.round(node.content.durationMilliseconds)
            : 0;
        setDurationMs(baseDuration);
        setStartMs(0);
        setEndMs(baseDuration);
        setPreviewTimeMs(0);
        setPreviewPlaying(false);
    }, [node?.id, open]);

    useEffect(() => {
        const video = videoRef.current;
        if (!open || !video) return;
        video.pause();
        return () => {
            video.pause();
        };
    }, [node?.id, videoSource, open]);

    // 选区变更时保证播放位置保持在区间内。
    useEffect(() => {
        const video = videoRef.current;
        if (!open || !video || !durationMs) return;
        const startSec = startMs / 1000;
        const endSec = endMs / 1000;
        if (video.currentTime < startSec || video.currentTime > endSec) {
            video.pause();
            const targetSec = video.currentTime < startSec ? startSec : endSec;
            video.currentTime = targetSec;
            setPreviewTimeMs(targetSec * 1000);
            setPreviewPlaying(false);
        }
    }, [durationMs, endMs, open, startMs]);

    const selectedDurationMs = Math.max(0, endMs - startMs);
    const startPercent = durationMs ? (startMs / durationMs) * 100 : 0;
    const endPercent = durationMs ? (endMs / durationMs) * 100 : 0;
    const previewPercent = durationMs ? clamp((previewTimeMs / durationMs) * 100, 0, 100) : 0;

    const seekPreviewToMs = (targetMs: number) => {
        const video = videoRef.current;
        if (!video) return;
        if (!video.paused) video.pause();
        const clampedMs = clamp(targetMs, 0, durationMs);
        video.currentTime = clampedMs / 1000;
        setPreviewTimeMs(clampedMs);
        setPreviewPlaying(false);
    };

    const updateStart = (value: number) => {
        const nextStart = clamp(Math.round(value), 0, Math.max(0, endMs - MINIMUM_CLIP_MILLISECONDS));
        setStartMs(nextStart);
        seekPreviewToMs(nextStart);
    };

    const updateEnd = (value: number) => {
        const nextEnd = clamp(Math.round(value), Math.min(durationMs, startMs + MINIMUM_CLIP_MILLISECONDS), durationMs);
        setEndMs(nextEnd);
        seekPreviewToMs(nextEnd);
    };

    const reset = () => {
        setStartMs(0);
        setEndMs(durationMs);
        seekPreviewToMs(0);
    };

    const togglePreview = async () => {
        const video = videoRef.current;
        if (!video || !videoSource || selectedDurationMs < MINIMUM_CLIP_MILLISECONDS) return;
        if (!video.paused) {
            video.pause();
            return;
        }
        const startSec = startMs / 1000;
        const endSec = endMs / 1000;
        if (video.currentTime < startSec || video.currentTime >= endSec - 0.02) {
            video.currentTime = startSec;
        }
        try {
            await video.play();
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return;
            setPreviewPlaying(false);
        }
    };

    const beginDrag = (target: TrimDragTarget, event: ReactPointerEvent) => {
        if (!durationMs || loading) return;
        const timeline = timelineRef.current?.getBoundingClientRect();
        if (!timeline || timeline.width <= 0) return;
        event.preventDefault();
        event.stopPropagation();
        const originStart = startMs;
        const originEnd = endMs;
        const originDuration = originEnd - originStart;

        const onMove = (moveEvent: PointerEvent) => {
            const deltaMs = ((moveEvent.clientX - event.clientX) / timeline.width) * durationMs;
            if (target === "start") {
                const nextStart = Math.round(clamp(originStart + deltaMs, 0, originEnd - MINIMUM_CLIP_MILLISECONDS));
                setStartMs(nextStart);
                seekPreviewToMs(nextStart);
            } else if (target === "end") {
                const minimumEnd = Math.min(durationMs, originStart + MINIMUM_CLIP_MILLISECONDS);
                const nextEnd = Math.round(clamp(originEnd + deltaMs, minimumEnd, durationMs));
                setEndMs(nextEnd);
                seekPreviewToMs(nextEnd);
            } else {
                const nextStart = Math.round(clamp(originStart + deltaMs, 0, Math.max(0, durationMs - originDuration)));
                setStartMs(nextStart);
                setEndMs(nextStart + originDuration);
                seekPreviewToMs(nextStart);
            }
        };

        const onRelease = () => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onRelease);
            document.removeEventListener("pointercancel", onRelease);
        };
        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onRelease);
        document.addEventListener("pointercancel", onRelease);
    };

    const adjustByKeyboard = (target: "start" | "end", event: ReactKeyboardEvent) => {
        if (loading) return;
        const step = event.shiftKey ? 1000 : 100;
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const delta = event.key === "ArrowLeft" ? -step : step;
        if (target === "start") updateStart(startMs + delta);
        else updateEnd(endMs + delta);
    };

    return (
        <Modal
            title={
                <span className="flex items-center gap-2">
                    <Scissors className="size-4" />
                    {translate("canvas.trimVideoTitle")}
                </span>
            }
            open={open && Boolean(node)}
            centered
            destroyOnHidden
            width={680}
            closable={!loading}
            mask={{ closable: !loading }}
            onCancel={() => {
                if (!loading) onClose();
            }}
            footer={[
                <Button key="reset" disabled={!durationMs || loading} onClick={reset}>
                    {translate("canvas.resetRange")}
                </Button>,
                <Button key="cancel" disabled={loading} onClick={onClose}>
                    {translate("canvas.cancel")}
                </Button>,
                <Button
                    key="confirm"
                    type="primary"
                    loading={loading}
                    disabled={!videoSource || !durationMs || selectedDurationMs < MINIMUM_CLIP_MILLISECONDS || loading}
                    onClick={() => onConfirm(startMs, endMs)}
                >
                    {loading ? translate("canvas.videoTrimming") : translate("canvas.videoTrimConfirm")}
                </Button>,
            ]}
        >
            {node ? (
                <div className="space-y-4">
                    <div className="truncate text-sm" style={{ color: theme.node.text }}>
                        {node.title}
                    </div>
                    <div className="overflow-hidden rounded-lg border bg-black/90" style={{ borderColor: theme.node.stroke }}>
                        <video
                            ref={videoRef}
                            src={videoSource}
                            preload="metadata"
                            playsInline
                            className="block max-h-[44vh] w-full cursor-pointer object-contain"
                            onClick={() => void togglePreview()}
                            onError={node.content.storageKey ? videoMedia.onError : undefined}
                            onLoadedMetadata={(event) => {
                                const rawDuration = event.currentTarget.duration;
                                if (Number.isFinite(rawDuration) && rawDuration > 0) {
                                    const realDurationMs = Math.round(rawDuration * 1000);
                                    setDurationMs(realDurationMs);
                                    setStartMs(0);
                                    setEndMs(realDurationMs);
                                    setPreviewTimeMs(0);
                                    event.currentTarget.currentTime = 0;
                                }
                            }}
                            onPlay={() => setPreviewPlaying(true)}
                            onPause={() => setPreviewPlaying(false)}
                            onEnded={() => {
                                setPreviewPlaying(false);
                                setPreviewTimeMs(endMs);
                            }}
                            onTimeUpdate={(event) => {
                                const currentSec = event.currentTarget.currentTime;
                                const endSec = endMs / 1000;
                                if (durationMs > 0 && currentSec >= endSec) {
                                    event.currentTarget.pause();
                                    event.currentTarget.currentTime = startMs / 1000;
                                    setPreviewTimeMs(startMs);
                                    setPreviewPlaying(false);
                                    return;
                                }
                                setPreviewTimeMs(Math.max(startMs, currentSec * 1000));
                            }}
                        />
                    </div>

                    <div className="relative h-16 overflow-hidden rounded-lg border" style={{ background: theme.node.panel, borderColor: theme.node.stroke }}>
                        <div ref={timelineRef} className="absolute inset-x-4 inset-y-2">
                            <div
                                className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full"
                                style={{ background: theme.node.stroke }}
                            />
                            <div
                                className="absolute inset-y-0 touch-none cursor-grab border-l-2 border-r-2 active:cursor-grabbing"
                                style={{
                                    left: `${startPercent}%`,
                                    right: `${100 - endPercent}%`,
                                    background: `${theme.node.activeStroke}22`,
                                    borderColor: theme.node.activeStroke,
                                }}
                                onPointerDown={(event) => beginDrag("range", event)}
                            />
                            <div
                                className="pointer-events-none absolute inset-y-0 w-0.5"
                                style={{ left: `${previewPercent}%`, background: theme.node.activeStroke }}
                            />
                            <button
                                type="button"
                                role="slider"
                                aria-label={translate("canvas.adjustTrimStart")}
                                aria-valuemin={0}
                                aria-valuemax={durationMs}
                                aria-valuenow={Math.round(startMs)}
                                aria-valuetext={formatTrimTime(startMs)}
                                disabled={!durationMs || loading}
                                className="nodrag nopan absolute top-1/2 z-20 h-10 w-5 -translate-x-1/2 -translate-y-1/2 touch-none cursor-ew-resize rounded-full border-2 shadow disabled:cursor-not-allowed disabled:opacity-50"
                                style={{ left: `${startPercent}%`, borderColor: theme.node.activeStroke, background: theme.node.panel }}
                                onPointerDown={(event) => beginDrag("start", event)}
                                onKeyDown={(event) => adjustByKeyboard("start", event)}
                            />
                            <button
                                type="button"
                                role="slider"
                                aria-label={translate("canvas.adjustTrimEnd")}
                                aria-valuemin={0}
                                aria-valuemax={durationMs}
                                aria-valuenow={Math.round(endMs)}
                                aria-valuetext={formatTrimTime(endMs)}
                                disabled={!durationMs || loading}
                                className="nodrag nopan absolute top-1/2 z-20 h-10 w-5 -translate-x-1/2 -translate-y-1/2 touch-none cursor-ew-resize rounded-full border-2 shadow disabled:cursor-not-allowed disabled:opacity-50"
                                style={{ left: `${endPercent}%`, borderColor: theme.node.activeStroke, background: theme.node.panel }}
                                onPointerDown={(event) => beginDrag("end", event)}
                                onKeyDown={(event) => adjustByKeyboard("end", event)}
                            />
                        </div>
                    </div>

                    <div className="flex items-center justify-center gap-3 text-xs tabular-nums" style={{ color: theme.node.muted }}>
                        <button
                            type="button"
                            aria-label={previewPlaying ? translate("canvas.videoTrimPause") : translate("canvas.videoTrimPlaySelection")}
                            title={previewPlaying ? translate("canvas.videoTrimPause") : translate("canvas.videoTrimPlaySelection")}
                            disabled={!videoSource || !durationMs || selectedDurationMs < MINIMUM_CLIP_MILLISECONDS || loading}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs! transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
                            style={{ borderColor: theme.node.activeStroke, color: theme.node.activeStroke }}
                            onClick={() => void togglePreview()}
                        >
                            {previewPlaying ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
                            <span>{previewPlaying ? translate("canvas.videoTrimPause") : translate("canvas.videoTrimPlaySelection")}</span>
                        </button>
                        <span>
                            {formatTrimTime(Math.max(0, previewTimeMs - startMs))} / {formatTrimTime(selectedDurationMs)}
                        </span>
                    </div>

                    <div className="grid grid-cols-3 gap-3 text-center text-xs tabular-nums" style={{ color: theme.node.muted }}>
                        <div>
                            <div className="mb-1 opacity-60">{translate("canvas.videoTrimStart")}</div>
                            <strong style={{ color: theme.node.text }}>{formatTrimTime(startMs)}</strong>
                        </div>
                        <div>
                            <div className="mb-1 opacity-60">{translate("canvas.videoTrimDuration")}</div>
                            <strong style={{ color: theme.node.activeStroke }}>{formatTrimTime(selectedDurationMs)}</strong>
                        </div>
                        <div>
                            <div className="mb-1 opacity-60">{translate("canvas.videoTrimEnd")}</div>
                            <strong style={{ color: theme.node.text }}>{formatTrimTime(endMs)}</strong>
                        </div>
                    </div>

                    <p className="text-xs" style={{ color: theme.node.muted }}>
                        {translate("canvas.trimVideoHint")}
                    </p>
                </div>
            ) : null}
        </Modal>
    );
}
