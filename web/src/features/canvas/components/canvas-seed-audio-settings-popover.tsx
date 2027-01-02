"use client";

import { useState } from "react";
import { App, Button, Input, InputNumber, Segmented, Slider, Switch } from "antd";
import { Plus, RotateCcw, SlidersHorizontal, Trash2, Upload } from "lucide-react";

import {
    normalizeSeedAudioSettings,
    parseSeedAudioGlossaryText,
    SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS,
    SEED_AUDIO_FORMATS,
    SEED_AUDIO_MAX_GLOSSARIES,
    SEED_AUDIO_MODE_SPECS,
    SEED_AUDIO_SAMPLE_RATES,
    type EvolinkSeedAudioMode,
    type SeedAudioDialogueEnhancement,
    type SeedAudioFormat,
    type SeedAudioGlossaryEntry,
    type SeedAudioSampleRate,
    type SeedAudioSettings,
} from "@/features/generation/lib/evolink-seed-audio";
import { uploadMediaFile } from "@/features/storage/services/file-storage";
import { SettingsPopoverShell } from "./settings-popover-shell";

type CanvasSeedAudioSettingsPopoverProps = {
    mode: EvolinkSeedAudioMode;
    settings?: SeedAudioSettings | null;
    onChange: (next: SeedAudioSettings) => void;
    onOpenChange?: (open: boolean) => void;
};

/**
 * Evolink Seed Audio 1.5 四模式参数设置浮层。
 * 所有枚举项使用 Chip 或 Segmented，杜绝在 Popover 内混用被裁切或误关闭的原生下拉。
 */
export function CanvasSeedAudioSettingsPopover({
    mode,
    settings,
    onChange,
    onOpenChange,
}: CanvasSeedAudioSettingsPopoverProps) {
    const { message } = App.useApp();
    const spec = SEED_AUDIO_MODE_SPECS[mode];
    const current = normalizeSeedAudioSettings(mode, settings);
    const [uploadingSrt, setUploadingSrt] = useState(false);
    const [glossaryPasteText, setGlossaryPasteText] = useState("");
    const [showPasteBox, setShowPasteBox] = useState(false);

    const patch = (partial: Partial<SeedAudioSettings>) => {
        const nextFormat = partial.format ?? current.format ?? "mp3";
        const nextSampleRate =
            nextFormat === "ogg_opus"
                ? 48000
                : (partial.sampleRate ?? current.sampleRate ?? 44100);
        onChange({
            ...current,
            ...partial,
            format: nextFormat,
            sampleRate: nextSampleRate,
        });
    };

    const rateLabel = `${Math.round((current.sampleRate ?? 44100) / 100) / 10}k`;
    const formatLabel = SEED_AUDIO_FORMATS.find((item) => item.value === current.format)?.label || "MP3";
    const summary = `${formatLabel} · ${rateLabel}`;

    const handleUploadSubtitle = async (file: File) => {
        if (!/\.srt$/i.test(file.name)) {
            message.warning("请上传 .srt 格式字幕文件");
            return;
        }
        setUploadingSrt(true);
        try {
            const uploaded = await uploadMediaFile(file, "subtitle");
            patch({
                translationControlMode: "subtitle",
                customSubtitleStorageKey: uploaded.storageKey,
                customSubtitleUrl: uploaded.url || undefined,
                customSubtitleName: file.name,
            });
            message.success("自定义字幕已上传");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "字幕上传失败");
        } finally {
            setUploadingSrt(false);
        }
    };

    const glossaries = current.glossaries ?? [];

    const updateGlossary = (index: number, nextEntry: Partial<SeedAudioGlossaryEntry>) => {
        const next = glossaries.map((entry, idx) => (idx === index ? { ...entry, ...nextEntry } : entry));
        patch({ translationControlMode: "glossary", glossaries: next });
    };

    const removeGlossary = (index: number) => {
        patch({
            translationControlMode: "glossary",
            glossaries: glossaries.filter((_, idx) => idx !== index),
        });
    };

    const applyPastedGlossaries = () => {
        const parsed = parseSeedAudioGlossaryText(glossaryPasteText);
        if (!parsed.length) {
            message.warning("未识别到有效词条，请使用「源词=译词」格式按行输入");
            return;
        }
        const merged = [...glossaries, ...parsed].slice(0, SEED_AUDIO_MAX_GLOSSARIES);
        patch({ translationControlMode: "glossary", glossaries: merged });
        setGlossaryPasteText("");
        setShowPasteBox(false);
        message.success(`已添加 ${parsed.length} 对术语`);
    };

    return (
        <SettingsPopoverShell
            summary={summary}
            icon={<SlidersHorizontal className="size-3.5" />}
            width={360}
            placement="topRight"
            onOpenChange={onOpenChange}
        >
            <div className="space-y-4">
                {/* 输出格式 */}
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                        输出格式
                    </label>
                    <Segmented
                        block
                        value={current.format}
                        options={SEED_AUDIO_FORMATS.map((item) => ({
                            value: item.value,
                            label: item.label,
                        }))}
                        onChange={(value) => patch({ format: value as SeedAudioFormat })}
                    />
                </div>

                {/* 采样率 */}
                <div>
                    <div className="mb-1.5 flex items-center justify-between">
                        <label className="block text-xs font-medium text-[var(--studio-muted)]">
                            采样率
                        </label>
                        {current.format === "ogg_opus" ? (
                            <span className="text-[11px] text-[var(--studio-warning)]">
                                OGG Opus 仅支持 48 kHz
                            </span>
                        ) : null}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                        {SEED_AUDIO_SAMPLE_RATES.map((rate) => {
                            const active = current.sampleRate === rate.value;
                            const locked = current.format === "ogg_opus" && rate.value !== 48000;
                            return (
                                <button
                                    key={rate.value}
                                    type="button"
                                    disabled={locked}
                                    onClick={() => patch({ sampleRate: rate.value as SeedAudioSampleRate })}
                                    className={`rounded-md border px-2 py-1 text-xs! tabular-nums transition-colors ${
                                        active
                                            ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                            : locked
                                                ? "cursor-not-allowed border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-faint)]! opacity-45"
                                                : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]"
                                    }`}
                                >
                                    {rate.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* 语速 / 音量 / 音调（仅 seed-audio-1.5 & video-to-audio） */}
                {spec.supportsSpeechControls ? (
                    <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-[var(--studio-muted)]">语音调节</span>
                            <Button
                                type="text"
                                size="small"
                                icon={<RotateCcw className="size-3" />}
                                onClick={() => patch({ speechRate: 0, loudnessRate: 0, pitchRate: 0 })}
                            >
                                重置
                            </Button>
                        </div>

                        <div className="grid grid-cols-[minmax(0,1fr)_84px] items-center gap-2">
                            <div>
                                <label className="mb-0.5 block text-[11px] text-[var(--studio-muted)]">语速 (-50 ~ 100)</label>
                                <Slider
                                    min={-50}
                                    max={100}
                                    value={current.speechRate ?? 0}
                                    onChange={(value) => patch({ speechRate: value })}
                                />
                            </div>
                            <InputNumber
                                size="small"
                                className="w-full!"
                                min={-50}
                                max={100}
                                precision={0}
                                value={current.speechRate ?? 0}
                                onChange={(value) => patch({ speechRate: typeof value === "number" ? value : 0 })}
                            />
                        </div>

                        <div className="grid grid-cols-[minmax(0,1fr)_84px] items-center gap-2">
                            <div>
                                <label className="mb-0.5 block text-[11px] text-[var(--studio-muted)]">音量 (-50 ~ 100)</label>
                                <Slider
                                    min={-50}
                                    max={100}
                                    value={current.loudnessRate ?? 0}
                                    onChange={(value) => patch({ loudnessRate: value })}
                                />
                            </div>
                            <InputNumber
                                size="small"
                                className="w-full!"
                                min={-50}
                                max={100}
                                precision={0}
                                value={current.loudnessRate ?? 0}
                                onChange={(value) => patch({ loudnessRate: typeof value === "number" ? value : 0 })}
                            />
                        </div>

                        <div className="grid grid-cols-[minmax(0,1fr)_84px] items-center gap-2">
                            <div>
                                <label className="mb-0.5 block text-[11px] text-[var(--studio-muted)]">音调 (-12 ~ 12)</label>
                                <Slider
                                    min={-12}
                                    max={12}
                                    value={current.pitchRate ?? 0}
                                    onChange={(value) => patch({ pitchRate: value })}
                                />
                            </div>
                            <InputNumber
                                size="small"
                                className="w-full!"
                                min={-12}
                                max={12}
                                precision={0}
                                value={current.pitchRate ?? 0}
                                onChange={(value) => patch({ pitchRate: typeof value === "number" ? value : 0 })}
                            />
                        </div>
                    </div>
                ) : null}

                {/* 视频译配专属：人声增强 */}
                {spec.supportsDialogueEnhancement ? (
                    <div className="border-t border-[var(--studio-line)] pt-3">
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            人声增强
                        </label>
                        <Segmented
                            block
                            value={current.dialogueEnhancement ?? ""}
                            options={SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS.map((item) => ({
                                value: item.value,
                                label: item.label,
                            }))}
                            onChange={(value) =>
                                patch({ dialogueEnhancement: value as SeedAudioDialogueEnhancement | "" })
                            }
                        />
                    </div>
                ) : null}

                {/* 字幕与合成视频开关 */}
                {spec.supportsSubtitles || spec.supportsSourceSubtitles || spec.supportsReturnVideo ? (
                    <div className="space-y-2.5 border-t border-[var(--studio-line)] pt-3">
                        {spec.supportsReturnVideo ? (
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <div className="text-xs font-medium text-[var(--studio-text)]">返回合成视频</div>
                                    <div className="text-[11px] text-[var(--studio-muted)]">完成后在右侧自动生成带音轨的视频节点</div>
                                </div>
                                <Switch
                                    size="small"
                                    checked={Boolean(current.returnVideo)}
                                    onChange={(checked) => patch({ returnVideo: checked })}
                                />
                            </div>
                        ) : null}

                        {spec.supportsSubtitles ? (
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <div className="text-xs font-medium text-[var(--studio-text)]">
                                        {spec.supportsSourceSubtitles ? "生成目标语言字幕" : "生成字幕文件"}
                                    </div>
                                    <div className="text-[11px] text-[var(--studio-muted)]">同时输出 SRT 与 JSONL 时间轴</div>
                                </div>
                                <Switch
                                    size="small"
                                    checked={Boolean(current.subtitles)}
                                    onChange={(checked) => patch({ subtitles: checked })}
                                />
                            </div>
                        ) : null}

                        {spec.supportsSourceSubtitles ? (
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <div className="text-xs font-medium text-[var(--studio-text)]">生成原语言字幕</div>
                                    <div className="text-[11px] text-[var(--studio-muted)]">用于双语对照预览与提取</div>
                                </div>
                                <Switch
                                    size="small"
                                    checked={Boolean(current.sourceSubtitles)}
                                    onChange={(checked) => patch({ sourceSubtitles: checked })}
                                />
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {/* 视频译配专属：翻译控制（术语表与自定义 SRT 严格互斥） */}
                {spec.supportsTranslationControl ? (
                    <div className="space-y-2.5 border-t border-[var(--studio-line)] pt-3">
                        <label className="block text-xs font-medium text-[var(--studio-muted)]">
                            翻译控制（互斥）
                        </label>
                        <Segmented
                            block
                            value={current.translationControlMode ?? "none"}
                            options={[
                                { value: "none", label: "无" },
                                { value: "glossary", label: "术语表" },
                                { value: "subtitle", label: "自定义 SRT" },
                            ]}
                            onChange={(value) => {
                                const modeVal = value as "none" | "glossary" | "subtitle";
                                if (modeVal === "glossary") {
                                    patch({
                                        translationControlMode: "glossary",
                                        customSubtitleStorageKey: undefined,
                                        customSubtitleUrl: undefined,
                                        customSubtitleName: undefined,
                                    });
                                } else if (modeVal === "subtitle") {
                                    patch({
                                        translationControlMode: "subtitle",
                                        glossaries: [],
                                    });
                                } else {
                                    patch({
                                        translationControlMode: "none",
                                        glossaries: [],
                                        customSubtitleStorageKey: undefined,
                                        customSubtitleUrl: undefined,
                                        customSubtitleName: undefined,
                                    });
                                }
                            }}
                        />

                        {current.translationControlMode === "glossary" ? (
                            <div className="space-y-2">
                                <div className="flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
                                    <span>共 {glossaries.length}/{SEED_AUDIO_MAX_GLOSSARIES} 对</span>
                                    <div className="flex items-center gap-1">
                                        <Button
                                            type="text"
                                            size="small"
                                            onClick={() => setShowPasteBox((v) => !v)}
                                        >
                                            批量粘贴
                                        </Button>
                                        <Button
                                            type="text"
                                            size="small"
                                            icon={<Plus className="size-3" />}
                                            disabled={glossaries.length >= SEED_AUDIO_MAX_GLOSSARIES}
                                            onClick={() =>
                                                patch({
                                                    translationControlMode: "glossary",
                                                    glossaries: [...glossaries, { source: "", target: "" }],
                                                })
                                            }
                                        >
                                            新增
                                        </Button>
                                    </div>
                                </div>

                                {showPasteBox ? (
                                    <div className="space-y-1.5 rounded-md border border-[var(--studio-line)] p-2">
                                        <Input.TextArea
                                            rows={3}
                                            placeholder={"每行一对，例如：\nNovanova=诺瓦诺瓦\nAI Agent=智能体"}
                                            value={glossaryPasteText}
                                            onChange={(event) => setGlossaryPasteText(event.target.value)}
                                        />
                                        <div className="flex justify-end gap-1.5">
                                            <Button size="small" onClick={() => setShowPasteBox(false)}>
                                                取消
                                            </Button>
                                            <Button type="primary" size="small" onClick={applyPastedGlossaries}>
                                                导入词条
                                            </Button>
                                        </div>
                                    </div>
                                ) : null}

                                <div className="max-h-[160px] space-y-1.5 overflow-y-auto pr-0.5">
                                    {glossaries.map((entry, idx) => (
                                        <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_28px] gap-1.5">
                                            <Input
                                                size="small"
                                                placeholder="原文"
                                                value={entry.source}
                                                onChange={(event) => updateGlossary(idx, { source: event.target.value })}
                                            />
                                            <Input
                                                size="small"
                                                placeholder="译文"
                                                value={entry.target}
                                                onChange={(event) => updateGlossary(idx, { target: event.target.value })}
                                            />
                                            <Button
                                                type="text"
                                                size="small"
                                                danger
                                                aria-label="删除术语"
                                                icon={<Trash2 className="size-3.5" />}
                                                onClick={() => removeGlossary(idx)}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        {current.translationControlMode === "subtitle" ? (
                            <div className="space-y-2">
                                <div className="flex items-center gap-2">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-xs text-[var(--studio-ink)] hover:bg-[var(--studio-surface-hover)]">
                                        <Upload className="size-3.5" />
                                        <span>{uploadingSrt ? "上传中..." : "上传 .srt 文件"}</span>
                                        <input
                                            type="file"
                                            accept=".srt,application/x-subrip,text/plain"
                                            className="hidden"
                                            disabled={uploadingSrt}
                                            onChange={(event) => {
                                                const file = event.target.files?.[0];
                                                event.target.value = "";
                                                if (file) void handleUploadSubtitle(file);
                                            }}
                                        />
                                    </label>
                                    {current.customSubtitleName || current.customSubtitleStorageKey ? (
                                        <span className="truncate text-xs text-[var(--studio-muted)]">
                                            {current.customSubtitleName || "已上传 SRT"}
                                        </span>
                                    ) : null}
                                </div>
                                <div>
                                    <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">
                                        或填写公网 SRT 地址
                                    </label>
                                    <Input
                                        size="small"
                                        placeholder="https://example.com/subtitle.srt"
                                        value={current.customSubtitleUrl ?? ""}
                                        onChange={(event) =>
                                            patch({
                                                translationControlMode: "subtitle",
                                                customSubtitleUrl: event.target.value,
                                                customSubtitleStorageKey: undefined,
                                                customSubtitleName: undefined,
                                            })
                                        }
                                    />
                                </div>
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </SettingsPopoverShell>
    );
}
