"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Empty, Input, Modal, Select } from "antd";
import { AudioLines, Check, Loader2, Play, RotateCcw, Search, Square, X } from "lucide-react";

import { activateCanvasAudio, releaseCanvasAudio } from "@/features/canvas/services/canvas-audio-playback";
import {
    SEED_AUDIO_MAX_SLOTS,
    type SeedAudioSlot,
} from "@/features/generation/lib/evolink-seed-audio";
import {
    filterSeedAudioVoices,
    findSeedAudioVoice,
    SEED_AUDIO_VOICE_LANGUAGES,
    SEED_AUDIO_VOICES,
    SEED_AUDIO_VOICE_SCENES,
    type SeedAudioVoice,
} from "@/features/generation/lib/evolink-seed-audio-voices";

type SeedAudioVoicePickerModalProps = {
    open: boolean;
    /** 当前混排槽位（含已连线音频与已选音色）。 */
    slots: readonly SeedAudioSlot[];
    /** 当前已连线参考音频显示名映射（下标对应 refIndex）。 */
    audioRefNames: readonly string[];
    onCancel: () => void;
    onConfirm: (nextSlots: SeedAudioSlot[]) => void;
};

/**
 * Seed Audio 1.5 官方 288 音色库选择器。
 * 遵循草稿确认模式，支持搜索、语种/方言筛选、场景分类切换、在线试听与上限 6 项混排预览。
 */
export function SeedAudioVoicePickerModal({
    open,
    slots,
    audioRefNames,
    onCancel,
    onConfirm,
}: SeedAudioVoicePickerModalProps) {
    const { message } = App.useApp();
    const audioRef = useRef<HTMLAudioElement>(null);
    const activeVoiceIdRef = useRef<string | null>(null);
    const switchingRef = useRef(false);

    const [draftSlots, setDraftSlots] = useState<SeedAudioSlot[]>([]);
    const [query, setQuery] = useState("");
    const [scene, setScene] = useState<string>("all");
    const [language, setLanguage] = useState<string>("all");
    const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);

    const stopPreview = useCallback(() => {
        activeVoiceIdRef.current = null;
        const audio = audioRef.current;
        if (audio) {
            switchingRef.current = true;
            try {
                releaseCanvasAudio(audio);
                audio.removeAttribute("src");
                audio.load();
            } finally {
                switchingRef.current = false;
            }
        }
        setPreviewingVoiceId(null);
        setPreviewLoading(false);
    }, []);

    const togglePreview = useCallback(
        async (voice: SeedAudioVoice) => {
            const audio = audioRef.current;
            if (!audio) return;
            if (activeVoiceIdRef.current === voice.voiceId) {
                stopPreview();
                return;
            }
            switchingRef.current = true;
            activeVoiceIdRef.current = voice.voiceId;
            setPreviewingVoiceId(voice.voiceId);
            setPreviewLoading(true);
            try {
                audio.src = voice.previewUrl;
                activateCanvasAudio(audio);
            } finally {
                switchingRef.current = false;
            }
            try {
                await audio.play();
            } catch (error) {
                if (error instanceof DOMException && error.name === "AbortError") return;
                if (activeVoiceIdRef.current !== voice.voiceId) return;
                stopPreview();
                message.error("试听加载失败，请稍后重试");
            }
        },
        [message, stopPreview],
    );

    useEffect(() => {
        if (open) {
            setDraftSlots(slots.map((slot) => ({ ...slot })));
            setQuery("");
            setScene("all");
            setLanguage("all");
        } else {
            stopPreview();
        }
    }, [open, slots, stopPreview]);

    useEffect(() => () => stopPreview(), [stopPreview]);

    const sceneCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const voice of SEED_AUDIO_VOICES) {
            counts.set(voice.scene, (counts.get(voice.scene) ?? 0) + 1);
        }
        return counts;
    }, []);

    const filteredVoices = useMemo(
        () => filterSeedAudioVoices({ query, scene, language }),
        [query, scene, language],
    );

    const selectedVoiceIndexMap = useMemo(() => {
        const map = new Map<string, number>();
        draftSlots.forEach((slot, idx) => {
            if (slot.type === "speaker") {
                map.set(slot.voiceId, idx + 1);
            }
        });
        return map;
    }, [draftSlots]);

    const totalCount = draftSlots.length;
    const isFull = totalCount >= SEED_AUDIO_MAX_SLOTS;

    const toggleVoice = (voiceId: string) => {
        setDraftSlots((prev) => {
            const exists = prev.some((slot) => slot.type === "speaker" && slot.voiceId === voiceId);
            if (exists) {
                return prev.filter((slot) => !(slot.type === "speaker" && slot.voiceId === voiceId));
            }
            if (prev.length >= SEED_AUDIO_MAX_SLOTS) return prev;
            return [...prev, { type: "speaker", voiceId }];
        });
    };

    const removeSpeaker = (voiceId: string) => {
        setDraftSlots((prev) => prev.filter((slot) => !(slot.type === "speaker" && slot.voiceId === voiceId)));
    };

    const resetFilters = () => {
        setQuery("");
        setScene("all");
        setLanguage("all");
    };

    return (
        <Modal
            open={open}
            title={
                <div className="flex items-center justify-between pr-6">
                    <span>官方音色库（共 {SEED_AUDIO_VOICES.length} 款）</span>
                    <span className="text-xs font-normal tabular-nums text-[var(--studio-muted)]">
                        已选 {totalCount}/{SEED_AUDIO_MAX_SLOTS}
                    </span>
                </div>
            }
            width="min(820px, calc(100vw - 32px))"
            centered
            destroyOnHidden
            mask={{ closable: true }}
            okText={`确认选择（${totalCount}/${SEED_AUDIO_MAX_SLOTS}）`}
            cancelText="取消"
            onCancel={onCancel}
            onOk={() => onConfirm(draftSlots)}
        >
            <div
                data-canvas-no-zoom
                onWheelCapture={(event) => event.stopPropagation()}
                className="flex flex-col gap-3"
            >
                <audio
                    ref={audioRef}
                    preload="none"
                    onPlaying={() => {
                        if (activeVoiceIdRef.current) setPreviewLoading(false);
                    }}
                    onPause={() => {
                        if (!switchingRef.current && activeVoiceIdRef.current) {
                            activeVoiceIdRef.current = null;
                            setPreviewingVoiceId(null);
                            setPreviewLoading(false);
                        }
                    }}
                    onEnded={() => {
                        activeVoiceIdRef.current = null;
                        setPreviewingVoiceId(null);
                        setPreviewLoading(false);
                    }}
                    onError={() => {
                        if (switchingRef.current || !activeVoiceIdRef.current) return;
                        activeVoiceIdRef.current = null;
                        setPreviewingVoiceId(null);
                        setPreviewLoading(false);
                        message.error("试听加载失败，请稍后重试");
                    }}
                />
                {/* 已选混排槽位预览条 */}
                <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--studio-muted)]">
                        <span>当前参考槽位（按顺序对应「参考音频1~{SEED_AUDIO_MAX_SLOTS}」）</span>
                        <span className="tabular-nums">
                            {totalCount}/{SEED_AUDIO_MAX_SLOTS}
                        </span>
                    </div>
                    {draftSlots.length === 0 ? (
                        <div className="py-1 text-xs text-[var(--studio-faint)]">
                            尚未选择音色或连线参考音频，点击下方音色卡片即可加入
                        </div>
                    ) : (
                        <div className="flex flex-wrap gap-1.5">
                            {draftSlots.map((slot, index) => {
                                if (slot.type === "audio") {
                                    const label = audioRefNames[slot.refIndex] || `连线音频 ${slot.refIndex + 1}`;
                                    return (
                                        <span
                                            key={`audio-${slot.refIndex}`}
                                            className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2 py-1 text-xs text-[var(--studio-text)]"
                                            title="已连线的参考音频需在画布或面板中移除"
                                        >
                                            <span className="rounded bg-[var(--studio-surface-raised)] px-1 text-[10px] font-medium tabular-nums text-[var(--studio-muted)]">
                                                {index + 1}
                                            </span>
                                            <AudioLines className="size-3 shrink-0 text-[var(--studio-muted)]" />
                                            <span className="max-w-[140px] truncate">{label}</span>
                                        </span>
                                    );
                                }
                                const voice = findSeedAudioVoice(slot.voiceId);
                                return (
                                    <span
                                        key={`speaker-${slot.voiceId}`}
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-action)] bg-[var(--studio-surface)] px-2 py-1 text-xs text-[var(--studio-ink)]"
                                    >
                                        <span className="rounded bg-[var(--studio-action)] px-1 text-[10px] font-medium tabular-nums text-[var(--studio-action-foreground)]">
                                            {index + 1}
                                        </span>
                                        <span className="max-w-[140px] truncate">{voice?.name || slot.voiceId}</span>
                                        <button
                                            type="button"
                                            aria-label={`移除音色 ${voice?.name || slot.voiceId}`}
                                            className="ml-0.5 inline-flex size-4 items-center justify-center rounded text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                                            onClick={() => removeSpeaker(slot.voiceId)}
                                        >
                                            <X className="size-3" />
                                        </button>
                                    </span>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* 搜索与语种筛选 */}
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                        allowClear
                        prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                        placeholder="搜索音色名称、voice_type 或语种/方言"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        className="flex-1"
                    />
                    <Select
                        value={language}
                        onChange={setLanguage}
                        className="w-full! sm:w-[180px]!"
                        options={[
                            { value: "all", label: "全部语种 / 方言" },
                            ...SEED_AUDIO_VOICE_LANGUAGES.map((tag) => ({ value: tag, label: tag })),
                        ]}
                    />
                </div>

                {/* 场景标签（带数量） */}
                <div className="flex flex-wrap gap-1.5">
                    <button
                        type="button"
                        onClick={() => setScene("all")}
                        className={`rounded-md border px-2.5 py-1 text-xs! transition-colors ${
                            scene === "all"
                                ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]"
                        }`}
                    >
                        全部 ({SEED_AUDIO_VOICES.length})
                    </button>
                    {SEED_AUDIO_VOICE_SCENES.map((item) => {
                        const active = scene === item;
                        return (
                            <button
                                key={item}
                                type="button"
                                onClick={() => setScene(item)}
                                className={`rounded-md border px-2.5 py-1 text-xs! transition-colors ${
                                    active
                                        ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                        : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]"
                                }`}
                            >
                                {item} ({sceneCounts.get(item) ?? 0})
                            </button>
                        );
                    })}
                </div>

                {/* 3 列音色网格 */}
                <div className="max-h-[420px] min-h-[240px] overflow-y-auto rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2">
                    {filteredVoices.length === 0 ? (
                        <div className="flex h-[240px] flex-col items-center justify-center gap-3">
                            <Empty description="未找到匹配的音色" />
                            <Button size="small" icon={<RotateCcw className="size-3.5" />} onClick={resetFilters}>
                                重置筛选
                            </Button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                            {filteredVoices.map((voice) => {
                                const orderNumber = selectedVoiceIndexMap.get(voice.voiceId);
                                const isSelected = orderNumber !== undefined;
                                const disabled = !isSelected && isFull;
                                const isPreviewing = previewingVoiceId === voice.voiceId;
                                const isPreviewLoading = isPreviewing && previewLoading;
                                return (
                                    <div
                                        key={voice.voiceId}
                                        role="button"
                                        tabIndex={disabled ? -1 : 0}
                                        aria-disabled={disabled}
                                        aria-pressed={isSelected}
                                        onClick={() => {
                                            if (!disabled) toggleVoice(voice.voiceId);
                                        }}
                                        onKeyDown={(event) => {
                                            if (disabled) return;
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                toggleVoice(voice.voiceId);
                                            }
                                        }}
                                        className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors ${
                                            isSelected
                                                ? "cursor-pointer border-[var(--studio-action)] bg-[var(--studio-surface-raised)]"
                                                : disabled
                                                    ? "cursor-not-allowed border-[var(--studio-line)] bg-[var(--studio-surface)]"
                                                    : "cursor-pointer border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-hover)]"
                                        }`}
                                    >
                                        <div className="flex w-full items-center justify-between gap-1.5">
                                            <span
                                                className={`truncate text-sm! font-medium text-[var(--studio-ink)]! ${
                                                    disabled ? "opacity-45" : ""
                                                }`}
                                            >
                                                {voice.name}
                                            </span>
                                            <div className="flex shrink-0 items-center gap-1">
                                                <button
                                                    type="button"
                                                    aria-label={isPreviewing ? `停止试听 ${voice.name}` : `试听 ${voice.name}`}
                                                    title={isPreviewing ? "停止试听" : "试听音色"}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        void togglePreview(voice);
                                                    }}
                                                    onKeyDown={(event) => event.stopPropagation()}
                                                    className={`inline-flex size-6 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                                                        isPreviewing
                                                            ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                                            : "border-[var(--studio-line)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]!"
                                                    }`}
                                                >
                                                    {isPreviewLoading ? (
                                                        <Loader2 className="size-3 animate-spin" />
                                                    ) : isPreviewing ? (
                                                        <Square className="size-2.5 fill-current" />
                                                    ) : (
                                                        <Play className="size-3 translate-x-[0.5px]" />
                                                    )}
                                                </button>
                                                {isSelected ? (
                                                    <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-0.5 rounded bg-[var(--studio-action)] px-1 text-[11px] font-semibold tabular-nums text-[var(--studio-action-foreground)]">
                                                        <Check className="size-3" />
                                                        {orderNumber}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </div>
                                        <div
                                            className={`flex w-full items-center gap-1.5 text-[11px] text-[var(--studio-muted)] ${
                                                disabled ? "opacity-45" : ""
                                            }`}
                                        >
                                            <span className="shrink-0 rounded bg-[var(--studio-surface-raised)] px-1.5 py-0.5">
                                                {voice.scene}
                                            </span>
                                            <span className="truncate" title={voice.languages}>
                                                {voice.languages}
                                            </span>
                                        </div>
                                        <span
                                            className={`w-full truncate font-mono text-[10px] text-[var(--studio-faint)] ${
                                                disabled ? "opacity-45" : ""
                                            }`}
                                            title={voice.voiceId}
                                        >
                                            {voice.voiceId}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className="text-xs text-[var(--studio-faint)]">
                    点击卡片右上角播放按钮可在线试听音色；可在提示词中通过「参考音频1」「参考音频2」指定每个槽位对应的角色。
                </div>
            </div>
        </Modal>
    );
}
