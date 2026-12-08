"use client";

import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { AudioLines, Pause, Play } from "lucide-react";

import { activateCanvasAudio, releaseCanvasAudio } from "@/features/canvas/services/canvas-audio-playback";
import { useTranslation } from "@/features/locale/use-translation";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { cn } from "@/shared/lib/utils";
import type { AudioAsset } from "../stores/use-asset-store";

type AudioAssetCoverProps = {
    asset: AudioAsset;
    className?: string;
    onOpen?: () => void;
    compact?: boolean;
};

/** 音频资产卡片封面：展示波形与时长，支持卡片内直接试听（同一时间仅播一条）。 */
export function AudioAssetCover({ asset, className, onOpen, compact = false }: AudioAssetCoverProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const audioRef = useRef<HTMLAudioElement>(null);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [loadedDuration, setLoadedDuration] = useState(0);
    const [failed, setFailed] = useState(false);

    const media = useMediaUrl({
        storageKey: asset.data.storageKey,
        objectStorage: asset.data.objectStorage,
        url: asset.data.url,
        kind: "media",
    });
    const source = media.url || asset.data.url;
    const durationSeconds = (asset.data.durationMs && asset.data.durationMs > 0 ? asset.data.durationMs / 1000 : 0) || loadedDuration;
    const progress = durationSeconds > 0 ? Math.min(1, Math.max(0, currentTime / durationSeconds)) : 0;
    const peaks = asset.data.waveformPeaks || [];

    useEffect(() => {
        const audio = audioRef.current;
        if (audio) {
            if (source) audio.src = source;
            else audio.removeAttribute("src");
        }
        setPlaying(false);
        setCurrentTime(0);
        setFailed(false);
        return () => {
            if (!audio) return;
            releaseCanvasAudio(audio);
            audio.removeAttribute("src");
            audio.load();
        };
    }, [source]);

    const togglePlayback = async () => {
        const audio = audioRef.current;
        if (!audio || !source) return;
        if (playing || !audio.paused) {
            audio.pause();
            setPlaying(false);
            return;
        }
        if (!audio.getAttribute("src")) {
            audio.src = source;
        }
        activateCanvasAudio(audio);
        if (failed) audio.load();
        if (audio.ended) audio.currentTime = 0;
        try {
            await audio.play();
            setFailed(false);
        } catch (error) {
            setPlaying(false);
            if (error instanceof DOMException && error.name === "AbortError") return;
            setFailed(true);
            message.error(translate("assets.audioPlaybackFailed"));
        }
    };

    const visualBody = (
        <div className="relative flex size-full items-center justify-center overflow-hidden bg-[var(--studio-surface-raised)] px-4 py-3">
            {peaks.length ? (
                <svg className="h-full w-full" viewBox="0 0 512 100" preserveAspectRatio="none" aria-hidden="true">
                    {peaks.map((peak, index) => {
                        const step = 512 / peaks.length;
                        const x = index * step + step / 2;
                        return (
                            <line
                                key={index}
                                x1={x}
                                x2={x}
                                y1={50 - Math.max(2, peak * 40)}
                                y2={50 + Math.max(2, peak * 40)}
                                stroke={index / peaks.length <= progress ? "var(--studio-primary)" : "var(--studio-line-strong)"}
                                strokeWidth={2.2}
                                strokeLinecap="round"
                            />
                        );
                    })}
                </svg>
            ) : (
                <AudioLines className={cn("text-[var(--studio-faint)]", compact ? "size-8" : "size-10")} aria-hidden="true" />
            )}

            {durationSeconds > 0 ? (
                <span className="pointer-events-none absolute bottom-2.5 left-3 rounded-md bg-[var(--studio-panel-solid)]/85 px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--studio-ink)]">
                    {playing || currentTime > 0 ? `${formatAudioTime(currentTime)} / ${formatAudioTime(durationSeconds)}` : formatAudioTime(durationSeconds)}
                </span>
            ) : null}
        </div>
    );

    return (
        <div className={cn("relative aspect-[4/3] w-full overflow-hidden", className)}>
            <audio
                ref={audioRef}
                src={source || undefined}
                preload="metadata"
                onLoadedMetadata={(event) => {
                    const duration = event.currentTarget.duration;
                    if (Number.isFinite(duration) && duration > 0) setLoadedDuration(duration);
                }}
                onPlay={(event) => {
                    activateCanvasAudio(event.currentTarget);
                    setPlaying(true);
                }}
                onPause={() => setPlaying(false)}
                onEnded={() => {
                    setPlaying(false);
                    setCurrentTime(0);
                }}
                onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                onError={() => {
                    setFailed(true);
                    media.onError();
                }}
            />

            {onOpen ? (
                <button
                    type="button"
                    className="block size-full text-left"
                    aria-label={asset.title}
                    onClick={onOpen}
                >
                    {visualBody}
                </button>
            ) : visualBody}

            <button
                type="button"
                disabled={!source}
                aria-label={playing ? translate("assets.pauseAudio") : translate("assets.playAudio")}
                title={playing ? translate("assets.pauseAudio") : translate("assets.playAudio")}
                onClick={(event) => {
                    event.stopPropagation();
                    void togglePlayback();
                }}
                className="absolute bottom-2 right-2.5 z-10 grid size-9 place-items-center rounded-full border border-[var(--studio-line-strong)] bg-[var(--studio-panel-solid)]/90 text-[var(--studio-ink)]! shadow-sm transition hover:border-[var(--studio-primary)] hover:text-[var(--studio-primary)]! disabled:cursor-not-allowed disabled:opacity-45"
            >
                {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4 translate-x-0.5" aria-hidden="true" />}
            </button>
        </div>
    );
}
