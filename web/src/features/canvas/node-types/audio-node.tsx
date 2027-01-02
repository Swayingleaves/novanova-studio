"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { NodeResizer, type Node, type NodeProps } from "@xyflow/react";
import { AudioLines, Captions, Download, Pause, Play } from "lucide-react";
import { App, theme as antDesignTheme } from "antd";
import type { CanvasAudioNode } from "../types";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeTitle, NodeError, NodeHoverSurface, NodeMediaLoading } from "./shared";
import { MAX_WAVEFORM_DECODE_BYTES, readAudioMetadata } from "@/features/storage/services/audio-storage";
import { getMediaBlob } from "@/features/storage/services/file-storage";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { formatTrackTypeLabel } from "@/features/generation/lib/evolink-seed-audio";
import { audioNodeTrimRange } from "../utils/audio-trim";
import { useMediaUrl } from "@/shared/hooks/use-media-url";

import { activateCanvasAudio, releaseCanvasAudio } from "../services/canvas-audio-playback";

/** 进度滑块自己消费的按键；其余按键（如 Delete）要放行给画布快捷键。 */
const AUDIO_SEEK_KEYS = ["ArrowLeft", "ArrowRight", "Home", "End"];

/** 节点还没有时长时，用播放器读到的真实时长作为结束位置。 */
function readablePlaybackEnd(audio: HTMLAudioElement | null, trimEndSeconds: number) {
    if (trimEndSeconds > 0) return trimEndSeconds;
    const seconds = audio?.duration;
    return Number.isFinite(seconds) && (seconds || 0) > 0 ? seconds || 0 : 0;
}

/** 在画布内部播放音频，播放状态不写入文档，卸载时释放媒体资源。 */
export const AudioNode = memo(function AudioNode({ data, selected }: NodeProps<Node<CanvasAudioNode>>) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const actions = useNodeActions();
    const { token } = antDesignTheme.useToken();
    const { message } = App.useApp();
    const audioRef = useRef<HTMLAudioElement>(null);
    const waveformRef = useRef<HTMLDivElement>(null);
    const playbackRequestRef = useRef(false);
    const playbackPointerRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const waveformPointerRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const seekPointerIdRef = useRef<number | null>(null);
    const [mediaDurationMs, setMediaDurationMs] = useState(0);
    const waveformRequestRef = useRef("");
    const onAudioMetadataRef = useRef(actions.onAudioMetadata);
    onAudioMetadataRef.current = actions.onAudioMetadata;
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [failed, setFailed] = useState(false);
    // 有存储键时通过接口换取当前临时地址，地址过期后由加载错误触发续签。
    const media = useMediaUrl({ storageKey: data.content.storageKey, url: data.content.source, objectStorage: data.content.objectStorage, kind: "media" });
    const audioSource = media.url || data.content.source;
    const isPcmAudio = Boolean(data.content.mimeType?.toLowerCase().includes("pcm")) || /\.pcm(?:[?#]|$)/i.test(data.content.storageKey || data.content.source || "");
    const hasSubtitles = Boolean((data.content.subtitles?.length ?? 0) > 0 || (data.content.sourceSubtitles?.length ?? 0) > 0);
    const trackLabel = data.content.trackType ? formatTrackTypeLabel(data.content.trackType) : "";
    const isOversizedForWaveform = Boolean(data.content.bytes && data.content.bytes > MAX_WAVEFORM_DECODE_BYTES);
    const storedDurationMs = data.content.durationMilliseconds && data.content.durationMilliseconds > 0 ? data.content.durationMilliseconds : 0;
    const trim = audioNodeTrimRange({ ...data.content, durationMilliseconds: storedDurationMs || mediaDurationMs || undefined });
    const trimStart = trim.startMs / 1000;
    const trimEnd = trim.endMs / 1000;
    const duration = trim.durationMs / 1000;
    const progress = duration ? Math.min(1, Math.max(0, (currentTime - trimStart) / duration)) : 0;

    const updatePlaybackTime = useCallback((time: number) => {
        const audio = audioRef.current;
        if (!audio || !duration) return;
        const nextTime = Math.min(trimEnd, Math.max(trimStart, time));
        audio.currentTime = nextTime;
        audio.pause();
        setCurrentTime(nextTime);
        setPlaying(false);
    }, [duration, trimEnd, trimStart]);

    const updatePlaybackPosition = useCallback((clientX: number) => {
        const waveform = waveformRef.current;
        if (!waveform || !duration) return;
        const bounds = waveform.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width));
        updatePlaybackTime(trimStart + ratio * (trimEnd - trimStart));
    }, [duration, trimEnd, trimStart, updatePlaybackTime]);

    const handleSeekPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
        if (!selected || !duration || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        seekPointerIdRef.current = event.pointerId;
        updatePlaybackPosition(event.clientX);
    }, [duration, selected, updatePlaybackPosition]);

    const handleSeekPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
        if (seekPointerIdRef.current !== event.pointerId) return;
        updatePlaybackPosition(event.clientX);
    }, [updatePlaybackPosition]);

    const handleSeekPointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
        if (seekPointerIdRef.current !== event.pointerId) return;
        seekPointerIdRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }, []);

    const handleSeekKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
        if (!selected || !duration || !AUDIO_SEEK_KEYS.includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 1 : 0.1;
        const nextTime = event.key === "Home" ? trimStart : event.key === "End" ? trimEnd : currentTime + (event.key === "ArrowRight" ? step : -step);
        updatePlaybackTime(nextTime);
    }, [currentTime, duration, selected, trimEnd, trimStart, updatePlaybackTime]);

    useEffect(() => {
        const audio = audioRef.current;
        if (audio) {
            audio.src = audioSource;
        }
        setPlaying(false);
        setCurrentTime(trimStart);
        setFailed(false);
        playbackRequestRef.current = false;
        playbackPointerRef.current = null;
        waveformPointerRef.current = null;
        return () => {
            if (!audio) return;
            playbackRequestRef.current = false;
            releaseCanvasAudio(audio);
            audio.removeAttribute("src");
            audio.load();
        };
    }, [audioSource, trimStart, trimEnd]);

    useEffect(() => {
        const storageKey = data.content.storageKey || "";
        const peaks = data.content.waveformPeaks;
        if (!audioSource || peaks.length > 0 || isPcmAudio || isOversizedForWaveform) return;
        const requestKey = storageKey || audioSource;
        if (waveformRequestRef.current === requestKey) return;
        waveformRequestRef.current = requestKey;
        let cancelled = false;
        void (async () => {
            try {
                // 对象存储地址通常不允许浏览器跨域读字节，上传路径是本地解码后写入波形。生成结果改走本站下载再解码。
                const blob = storageKey
                    ? await getMediaBlob(storageKey)
                    : await fetch(audioSource).then((response) => (response.ok ? response.blob() : null));
                if (!blob || cancelled || blob.size > MAX_WAVEFORM_DECODE_BYTES) return;
                const metadata = await readAudioMetadata(blob);
                if (cancelled) return;
                setMediaDurationMs(metadata.durationMs);
                onAudioMetadataRef.current?.(data.id, metadata);
            } catch {
                if (!cancelled && waveformRequestRef.current === requestKey) waveformRequestRef.current = "";
            }
        })();
        return () => {
            cancelled = true;
            if (waveformRequestRef.current === requestKey) waveformRequestRef.current = "";
        };
    }, [audioSource, data.content.storageKey, data.content.waveformPeaks.length, data.id, isOversizedForWaveform, isPcmAudio]);

    /** 点击后才允许播放，播放失败保留替换和重试入口。 */
    const togglePlayback = async () => {
        const audio = audioRef.current;
        if (!audio) return;
        if (!audio.paused) {
            playbackRequestRef.current = false;
            return audio.pause();
        }
        activateCanvasAudio(audio);
        if (failed) audio.load();
        const end = readablePlaybackEnd(audio, trimEnd);
        if (end > 0 && (audio.ended || audio.currentTime < trimStart || audio.currentTime >= end - 0.01)) audio.currentTime = trimStart;
        playbackRequestRef.current = true;
        try {
            await audio.play();
            setFailed(false);
        } catch (error) {
            playbackRequestRef.current = false;
            if (error instanceof DOMException && error.name === "AbortError") return;
            setFailed(true);
            message.error(translate("canvas.audioPlaybackFailedRetryOrReplaceFile"));
        }
    };

    return <>
        <NodeResizer minWidth={280} minHeight={150} isVisible={selected} lineStyle={{ borderColor: theme.node.activeStroke }} handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }} onResizeEnd={(_, frame) => actions.onResize?.(data.id, frame.width, frame.height, { x: frame.x, y: frame.y })} />
        <NodeHoverSurface nodeId={data.id} className="relative flex h-full w-full select-none flex-col rounded-lg border p-3" style={{ background: theme.node.fill, borderColor: selected ? theme.node.activeStroke : theme.node.stroke, color: theme.node.text }}>
            <CanvasNodeTitle nodeId={data.id} title={data.title} defaultTitle={translate("canvas.audio")} onTitleChange={actions.onTitleChange} />
            {data.execution.phase === "running" ? <NodeMediaLoading progress={data.execution.progress} /> : data.execution.phase === "failed" ? <NodeError node={data} /> : data.content.source && isPcmAudio ? <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-lg p-3" data-canvas-no-zoom style={{ background: theme.node.panel, color: theme.node.muted }}>
                <div className="flex items-center gap-1.5 self-start">
                    {trackLabel ? <span title={data.content.trackDescription || trackLabel} className="rounded bg-[var(--studio-surface-raised)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--studio-text)]">{trackLabel}</span> : null}
                    <span className="rounded bg-[var(--studio-surface-raised)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">PCM</span>
                    {hasSubtitles ? <span className="inline-flex items-center gap-1 rounded bg-[var(--studio-surface-raised)] px-1.5 py-0.5 text-[11px] text-[var(--studio-text)]"><Captions className="size-3" />字幕</span> : null}
                </div>
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
                    <span className="text-xs text-[var(--studio-muted)]">浏览器不支持直接播放原始 PCM 音频</span>
                    <a
                        href={audioSource}
                        download={`${data.title || "audio"}.pcm`}
                        className="nodrag nopan inline-flex items-center gap-1.5 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2.5 py-1 text-xs! text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)]"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <Download className="size-3.5" />
                        下载 PCM 文件
                    </a>
                </div>
            </div> : data.content.source ? <div className="flex min-h-0 flex-1 flex-col gap-2" data-canvas-no-zoom onDoubleClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (AUDIO_SEEK_KEYS.includes(event.key)) event.stopPropagation(); }}>
                <audio ref={audioRef} src={audioSource} preload="metadata" onLoadedMetadata={(event) => { const seconds = event.currentTarget.duration; if (Number.isFinite(seconds) && seconds > 0) { const durationMs = Math.round(seconds * 1000); setMediaDurationMs(durationMs); if (!storedDurationMs) onAudioMetadataRef.current?.(data.id, { durationMs }); } event.currentTarget.currentTime = trimStart; setCurrentTime(trimStart); }} onPlay={(event) => { if (!playbackRequestRef.current) { event.currentTarget.pause(); return; } playbackRequestRef.current = false; activateCanvasAudio(event.currentTarget); setPlaying(true); }} onPause={() => { playbackRequestRef.current = false; setPlaying(false); }} onEnded={() => { playbackRequestRef.current = false; const end = readablePlaybackEnd(audioRef.current, trimEnd); setPlaying(false); setCurrentTime(end || trimEnd); }} onError={() => { setFailed(true); media.onError(); }} onTimeUpdate={(event) => { const time = event.currentTarget.currentTime; const end = readablePlaybackEnd(event.currentTarget, trimEnd); if (end > 0 && time >= end) { event.currentTarget.pause(); event.currentTarget.currentTime = end; } setCurrentTime(end > 0 ? Math.min(end, Math.max(trimStart, time)) : time); }} />
                <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg focus-within:outline focus-within:outline-2 focus-within:outline-offset-2" style={{ background: theme.node.panel }}>
                    {trackLabel || hasSubtitles ? (
                        <div className="pointer-events-none absolute left-2 top-2 z-20 flex items-center gap-1">
                            {trackLabel ? (
                                <span title={data.content.trackDescription || trackLabel} className="rounded border border-[var(--studio-line)] bg-[var(--studio-surface)]/90 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--studio-ink)]">
                                    {trackLabel}
                                </span>
                            ) : null}
                            {hasSubtitles ? (
                                <span className="inline-flex items-center gap-1 rounded border border-[var(--studio-line)] bg-[var(--studio-surface)]/90 px-1.5 py-0.5 text-[11px] leading-none text-[var(--studio-text)]" title="已附带字幕">
                                    <Captions className="size-3" />
                                    字幕
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                    <svg className="pointer-events-none absolute inset-0 h-full w-full p-4" viewBox="0 0 512 100" preserveAspectRatio="none" aria-hidden="true">
                        {data.content.waveformPeaks.map((peak, index) => <line key={index} x1={index * 4 + 2} x2={index * 4 + 2} y1={50 - Math.max(1, peak * 44)} y2={50 + Math.max(1, peak * 44)} stroke={index / 128 <= progress ? theme.node.text : theme.node.muted} strokeWidth={2} strokeLinecap="round" />)}
                    </svg>
                    <div className="absolute inset-0 p-4">
                        <div
                            ref={waveformRef}
                            className="relative h-full w-full"
                            onPointerDown={(event) => {
                                waveformPointerRef.current = selected && duration && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey
                                    ? { x: event.clientX, y: event.clientY, moved: false }
                                    : null;
                            }}
                            onPointerMove={(event) => {
                                const pointer = waveformPointerRef.current;
                                if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 3) {
                                    pointer.moved = true;
                                }
                            }}
                            onPointerCancel={() => {
                                waveformPointerRef.current = null;
                            }}
                            onClick={(event) => {
                                const pointer = waveformPointerRef.current;
                                waveformPointerRef.current = null;
                                if (!selected || !duration || !pointer || pointer.moved) return;
                                updatePlaybackPosition(event.clientX);
                            }}
                        >
                            <div role="slider" tabIndex={selected && duration ? 0 : -1} aria-label={translate("canvas.audioProgress")} aria-valuemin={trimStart} aria-valuemax={trimEnd} aria-valuenow={Math.min(trimEnd, Math.max(trimStart, currentTime))} aria-valuetext={`${formatAudioTime(Math.max(0, currentTime - trimStart))} / ${formatAudioTime(duration)}`} className={`${selected ? "pointer-events-auto" : "pointer-events-none"} nodrag nopan absolute inset-y-0 z-10 w-4 -translate-x-1/2 cursor-ew-resize touch-none`} style={{ left: `${progress * 100}%` }} onPointerDown={handleSeekPointerDown} onPointerMove={handleSeekPointerMove} onPointerUp={handleSeekPointerUp} onPointerCancel={handleSeekPointerUp} onClick={(event) => event.stopPropagation()} onKeyDown={handleSeekKeyDown}>
                                <span className="absolute left-1/2 top-0 h-full w-1 -translate-x-1/2 rounded-full" style={{ background: token.colorError }} />
                            </div>
                        </div>
                    </div>
                </div>
                <div className="relative flex h-8 shrink-0 items-center justify-between text-sm tabular-nums" style={{ color: theme.node.muted }}>
                    <span>{formatAudioTime(Math.max(0, currentTime - trimStart))} / {formatAudioTime(duration)}</span>
                    <button type="button" aria-label={playing ? translate("canvas.pauseAudio") : failed ? translate("canvas.retryAudioPlayback") : translate("canvas.playAudio")} title={playing ? translate("canvas.pause") : translate("canvas.play_c33961")} className="nodrag nopan absolute left-1/2 grid size-8 -translate-x-1/2 place-items-center rounded-full border focus-visible:outline-2" style={{ borderColor: theme.node.stroke }} onPointerDown={(event) => { event.stopPropagation(); playbackPointerRef.current = { x: event.clientX, y: event.clientY, moved: false }; }} onPointerMove={(event) => { const pointer = playbackPointerRef.current; if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 3) pointer.moved = true; }} onClick={(event) => { const pointer = playbackPointerRef.current; playbackPointerRef.current = null; if (pointer?.moved) return; void togglePlayback(); }}>{playing ? <Pause className="size-4" /> : <Play className="size-4" />}</button>
                    {failed ? <button type="button" className="nodrag nopan text-xs" onClick={() => actions.onUpload(data)}>{translate("canvas.playbackFailedReplaceFile")}</button> : <AudioLines className="size-4" aria-hidden="true" />}
                </div>
            </div> : <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2" style={{ color: theme.node.muted }}>
                <AudioLines className="size-9 opacity-35" />
                <span className="text-xl">{translate("canvas.emptyAudioNode")}</span>
            </div>}
            <CanvasConnectionHandles />
        </NodeHoverSurface>
    </>;
});
