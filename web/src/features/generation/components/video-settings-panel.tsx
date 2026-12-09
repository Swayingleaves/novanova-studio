"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Segmented, Tooltip } from "antd";
import { Info } from "lucide-react";

import { ImageSettingsTheme } from "@/features/generation/components/image-settings-panel";
import { agnesVideoRatioOptions, isAgnesVideoConfig, normalizeAgnesVideoRatio, normalizeAgnesVideoSeconds } from "@/features/generation/lib/agnes-video";
import { isMiniMaxH3VideoConfig, normalizeMiniMaxH3Duration, normalizeMiniMaxH3Ratio } from "@/features/generation/lib/minimax-h3-video";
import { isSeedanceVideoConfig, normalizeSeedanceRatio } from "@/features/generation/lib/seedance-video";
import { readVideoAudioOutput, videoAudioOn } from "@/features/generation/lib/video-audio";
import { readVideoDurationRange } from "@/features/generation/lib/video-duration";
import { readCustomVideoConstraints, readVideoGenerationConstraintIssue, readVideoModelConfiguration } from "@/features/generation/lib/video-generation-constraints";
import { createVideoGenerationModeOptions, VIDEO_RESOLUTION_OPTIONS, availableVideoResolutions, reconcileVideoSettingsForModel, resolveBillingMaximumDurationSeconds } from "@/features/generation/lib/video-billing";
import { canvasThemes, type CanvasTheme } from "@/shared/lib/canvas-theme";
import { resolveModelRequestConfig, type AiConfig, type VideoGenerationMode, type VideoResolution } from "@/features/settings/stores/use-config-store";

/** 视频设置面板支持的配置键。 */
export type VideoConfigKey = "videoGenerationMode" | "vquality" | "size" | "videoSeconds" | "videoWatermark" | "videoAudio";

type VideoSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: VideoConfigKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    showGenerationMode?: boolean;
    showDuration?: boolean;
    /** 显示「生成音频」开关（按模型能力禁用做不到的选项）。 */
    showAudio?: boolean;
    resolutionOptions?: VideoResolution[];
    className?: string;
    showCount?: boolean;
    onCountChange?: (value: string) => void;
    /** 超分模式下已检测到的原视频时长（向上取整秒），未接入视频时为 null。 */
    upscaleVideoDurationSeconds?: number | null;
};

type RatioPreset = {
    value: "adaptive" | "16:9" | "4:3" | "1:1" | "3:4" | "9:16" | "21:9";
    label: string;
    width: number;
    height: number;
};

const RATIO_PRESETS: RatioPreset[] = [
    { value: "adaptive", label: "Auto", width: 16, height: 9 },
    { value: "16:9", label: "16:9", width: 16, height: 9 },
    { value: "4:3", label: "4:3", width: 4, height: 3 },
    { value: "1:1", label: "1:1", width: 1, height: 1 },
    { value: "3:4", label: "3:4", width: 3, height: 4 },
    { value: "9:16", label: "9:16", width: 9, height: 16 },
    { value: "21:9", label: "21:9", width: 21, height: 9 },
];

const VIDEO_COUNT_PRESETS = [1, 2, 4] as const;
const AGNES_RATIOS = new Set<string>(agnesVideoRatioOptions.map((item) => item.value));
const GENERIC_SIZE_BY_RATIO: Record<RatioPreset["value"], string> = {
    adaptive: "auto",
    "16:9": "1280x720",
    "4:3": "960x720",
    "1:1": "720x720",
    "3:4": "720x960",
    "9:16": "720x1280",
    "21:9": "1680x720",
};

/** 渲染统一的视频设置面板，并按当前模型禁用不支持的配置。 */
export function VideoSettingsPanel({
    config,
    onConfigChange,
    theme,
    showTitle = true,
    showGenerationMode = true,
    showDuration = true,
    showAudio = true,
    resolutionOptions,
    className = "w-[388px] space-y-4 px-1 py-0.5",
    showCount = false,
    onCountChange,
    upscaleVideoDurationSeconds,
}: VideoSettingsPanelProps) {
    const translate = useTranslation();
    const upscaleMode = config.videoGenerationMode === "video-upscale";
    const resolved = resolveModelRequestConfig(config, config.videoModel || config.model);
    const seedance = isSeedanceVideoConfig(resolved);
    const agnes = isAgnesVideoConfig(resolved);
    const miniMaxH3 = isMiniMaxH3VideoConfig(resolved);
    const customVideo = Boolean(readVideoModelConfiguration(config)?.isCustomModel);
    const constraints = readCustomVideoConstraints(config);
    const constraintIssue = readVideoGenerationConstraintIssue({ config, requireReferences: false });
    const ratio = customVideo ? resolved.size === "auto" ? "adaptive" : resolved.size : resolveRatio(resolved.size, seedance, agnes, miniMaxH3);
    const resolution = normalizeConfiguredResolution(resolved.vquality);
    const pricedResolutions = resolutionOptions || availableVideoResolutions(config, config.videoModel || config.model, config.videoGenerationMode);
    const resolutionPresets = [
        ...VIDEO_RESOLUTION_OPTIONS.filter((item) => pricedResolutions.includes(item.value)),
        ...(!pricedResolutions.includes(resolution as (typeof pricedResolutions)[number]) && VIDEO_RESOLUTION_OPTIONS.some((item) => item.value === resolution) ? VIDEO_RESOLUTION_OPTIONS.filter((item) => item.value === resolution) : []),
    ];
    const providerDurationRange = readVideoDurationRange(config);
    const billingConfig = config.videoModelBillingConfigurations.find((item) => item.model === (config.videoModel || config.model))?.videoBillingConfiguration;
    const billingMinimumDuration = billingConfig?.minimumDurationSeconds || 1;
    const billingMaximumDuration = resolveBillingMaximumDurationSeconds(billingConfig);
    const customMinimumDuration = constraints?.minimumDurationSeconds;
    const customMaximumDuration = constraints?.maximumDurationSeconds;
    const customDurationConfigured = !customVideo || typeof customMinimumDuration === "number" && Number.isSafeInteger(customMinimumDuration)
        && typeof customMaximumDuration === "number" && Number.isSafeInteger(customMaximumDuration);
    const durationUnlimited = !customVideo && billingMaximumDuration === null;
    const durationRange = customVideo && typeof customMinimumDuration === "number" && Number.isSafeInteger(customMinimumDuration)
        && typeof customMaximumDuration === "number" && Number.isSafeInteger(customMaximumDuration)
        ? { min: Math.max(customMinimumDuration, billingMinimumDuration), max: billingMaximumDuration !== null ? Math.min(customMaximumDuration, billingMaximumDuration) : customMaximumDuration, unlimited: false }
        : { min: Math.max(providerDurationRange.min, billingMinimumDuration), max: billingMaximumDuration ?? providerDurationRange.max, unlimited: durationUnlimited };
    const durationRangeAvailable = customDurationConfigured && (durationRange.unlimited || durationRange.min <= durationRange.max);
    const displayDurationRange = durationRangeAvailable ? durationRange : providerDurationRange;
    const seconds = resolveSeconds(resolved, seedance, agnes, miniMaxH3, displayDurationRange);
    const [durationDraft, setDurationDraft] = useState(seconds);
    const sliderMax = durationRange.unlimited ? Math.max(durationRange.min, durationRange.max, durationDraft, 60) : durationRange.max;
    const count = normalizeVideoGenerationCount(config.canvasVideoCount);
    // 生成音频：能开关的模型两个都能选；固定有声的「关闭」置灰、不能出声的「开启」置灰；接口没有开关的两个都置灰，按模型默认
    const audioOutput = readVideoAudioOutput(config);
    const audioOn = videoAudioOn(config);
    const audioNote = audioOutput === "always" ? translate("generation.generateAudioAlways")
        : audioOutput === "none" ? translate("generation.generateAudioUnsupported")
        : audioOutput === "unknown" ? translate("generation.generateAudioModelDefault") : "";
    const updateAudio = (value: "true" | "false") => {
        if (audioOutput === "switchable" && value !== config.videoAudio) onConfigChange("videoAudio", value);
    };

    useEffect(() => setDurationDraft(seconds), [seconds]);

    // 切换视频模型/生成模式或打开包含历史残留配置的设置面板时，
    // 自动校准分辨率、比例、模式与时长，避免旧模型不支持的配置导致“当前模式未配置所选分辨率价格”或按钮不可点。
    useEffect(() => {
        const currentModel = config.videoModel || config.model;
        if (!currentModel) return;
        const patch = reconcileVideoSettingsForModel(config, currentModel, config.videoGenerationMode, resolutionOptions);
        if (patch.vquality && patch.vquality !== config.vquality) {
            onConfigChange("vquality", patch.vquality);
        }
        if (!upscaleMode && patch.size && patch.size !== config.size) {
            onConfigChange("size", patch.size);
        }
        if (!upscaleMode && patch.videoSeconds && patch.videoSeconds !== config.videoSeconds) {
            onConfigChange("videoSeconds", patch.videoSeconds);
        }
    }, [config, onConfigChange, resolutionOptions, upscaleMode]);

    const commitDuration = (value: number) => {
        const normalized = String(customVideo ? value : normalizeDurationDraft(String(value), durationRange));
        if (normalized === config.videoSeconds) return;
        onConfigChange("videoSeconds", normalized);
    };

    const updateRatio = (value: RatioPreset["value"]) => {
        onConfigChange("size", customVideo ? value === "adaptive" ? "auto" : value : seedance || agnes || miniMaxH3 ? value : GENERIC_SIZE_BY_RATIO[value]);
    };

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={className} style={{ color: theme.node.text }} onMouseDown={stopDown}>
                {showTitle ? <div className="text-base font-semibold">{translate("generation.videoSettings")}</div> : null}
                {constraintIssue ? <p role="alert" className="text-xs text-[var(--studio-danger)]">{constraintIssue}</p> : null}

                {showGenerationMode ? (
                    <Field label={translate("generation.generationMode")} theme={theme}>
                        <Segmented block options={createVideoGenerationModeOptions(translate)} value={config.videoGenerationMode} onChange={(value) => onConfigChange("videoGenerationMode", String(value))} />
                    </Field>
                ) : null}

                {!upscaleMode ? (
                    <Field label={translate("generation.aspectRatio")} theme={theme}>
                        <div className="grid grid-cols-5 gap-2">
                            {RATIO_PRESETS.map((preset) => {
                                const disabled = customVideo ? !constraints?.supportedAspectRatios?.includes(preset.value === "adaptive" ? "auto" : preset.value) : !supportsRatio(preset.value, seedance, agnes, miniMaxH3);
                                return <RatioButton key={preset.value} preset={preset} active={ratio === preset.value} disabled={disabled} theme={theme} onClick={() => updateRatio(preset.value)} />;
                            })}
                        </div>
                    </Field>
                ) : null}

                <Field label={translate("generation.resolution")} theme={theme}>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {resolutionPresets.map((item) => {
                            const displayItem = item.label;
                            const configured = pricedResolutions.includes(item.value);
                            const disabled = !configured;
                            const disabledReason = translate("generation.noPriceForThisResolutionInThisMode");
                            return (
                                <OptionButton key={item.value} active={resolution === item.value} disabled={disabled} disabledReason={disabledReason} theme={theme} onClick={() => onConfigChange("vquality", item.value)}>
                                    {displayItem}
                                </OptionButton>
                            );
                        })}
                        {!resolutionPresets.length ? (
                            <span className="text-xs" style={{ color: theme.node.muted }}>
                                {translate("generation.noResolutionPricesForThisMode")}</span>
                        ) : null}
                    </div>
                </Field>

                {showDuration ? (
                    <Field label={translate("generation.videoDuration")} theme={theme}>
                        {customVideo && durationRangeAvailable ? <p className="text-xs" style={{ color: theme.node.muted }}>{translate("generation.videoConstraintDurationBounds", { minimum: durationRange.min, maximum: durationRange.max })}</p> : null}
                        {upscaleMode ? (
                            <div className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.text }}>
                                {typeof upscaleVideoDurationSeconds === "number" && upscaleVideoDurationSeconds > 0
                                    ? translate("generation.videoUpscaleDetectedDuration", { seconds: upscaleVideoDurationSeconds })
                                    : translate("generation.videoUpscaleWaitingForVideo")}
                            </div>
                        ) : customVideo && !customDurationConfigured ? (
                            <div role="alert" className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                                {constraintIssue || translate("generation.videoConstraintDurationRange", { minimum: "?", maximum: "?", current: config.videoSeconds })}
                            </div>
                        ) : !durationRangeAvailable ? (
                            <div className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                                {translate("generation.minimumOutputCountForThisConfiguration")}{durationRange.min} {translate("generation.sButThisModelSupportsUpTo")}{durationRange.max} {translate("generation.sGenerationUnavailable")}</div>
                        ) : (
                            <VideoDurationSlider
                                min={durationRange.min}
                                max={sliderMax}
                                inputMax={durationRange.unlimited ? undefined : durationRange.max}
                                value={durationDraft}
                                theme={theme}
                                ariaLabel={translate("generation.videoDuration")}
                                onChange={(nextValue) => setDurationDraft(customVideo ? nextValue : normalizeDurationDraft(String(nextValue), durationRange))}
                                onCommit={commitDuration}
                            />
                        )}
                    </Field>
                ) : null}

                {showAudio ? (
                    <Field label={translate("generation.generateAudio")} hint={translate("generation.generateAudioHint")} theme={theme}>
                        <div className="grid grid-cols-2 gap-2">
                            <OptionButton active={audioOn === true} disabled={audioOutput === "none" || audioOutput === "unknown"} disabledReason={audioNote} theme={theme} onClick={() => updateAudio("true")}>
                                {translate("generation.generateAudioOn")}
                            </OptionButton>
                            <OptionButton active={audioOn === false} disabled={audioOutput === "always" || audioOutput === "unknown"} disabledReason={audioNote} theme={theme} onClick={() => updateAudio("false")}>
                                {translate("generation.generateAudioOff")}
                            </OptionButton>
                        </div>
                        {audioNote ? <p className="text-xs" style={{ color: theme.node.muted }}>{audioNote}</p> : null}
                    </Field>
                ) : null}

                {showCount ? (
                    <Field label={translate("generation.outputCount")} theme={theme}>
                        <div className="grid grid-cols-3 gap-2">
                            {VIDEO_COUNT_PRESETS.map((item) => (
                                <OptionButton key={item} active={count === item} theme={theme} onClick={() => onCountChange?.(String(item))}>
                                    {item}{translate("generation.items")}</OptionButton>
                            ))}
                        </div>
                    </Field>
                ) : null}
            </div>
        </ImageSettingsTheme>
    );
}

function Field({ label, hint, theme, children }: { label: string; hint?: string; theme: CanvasTheme; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <div className="flex items-center gap-1 text-sm font-semibold" style={{ color: theme.node.muted }}>
                {label}
                {hint ? (
                    <Tooltip title={hint}>
                        <Info className="size-3.5 shrink-0 cursor-help" aria-label={hint} />
                    </Tooltip>
                ) : null}
            </div>
            {children}
        </div>
    );
}

/**
 * 计算视频时长滑动条的刻度点列表，保证首尾为最小/最大秒数且相邻刻度不拥挤。
 */
export function buildDurationTicks(min: number, max: number): number[] {
    if (max <= min) return [min];
    const span = max - min;
    const step = span <= 6 ? 1 : span <= 14 ? 2 : span <= 45 ? 5 : Math.max(10, Math.ceil(span / 8 / 5) * 5);
    const minGap = Math.max(1, step * 0.55);
    const ticks: number[] = [min];
    const firstTick = Math.ceil(min / step) * step;
    for (let current = firstTick; current < max; current += step) {
        if (current - min >= minGap && max - current >= minGap) {
            ticks.push(current);
        }
    }
    ticks.push(max);
    return ticks;
}

function VideoDurationSlider({
    min,
    max,
    inputMax,
    value,
    theme,
    ariaLabel,
    onChange,
    onCommit,
}: {
    min: number;
    max: number;
    inputMax?: number;
    value: number;
    theme: CanvasTheme;
    ariaLabel: string;
    onChange: (value: number) => void;
    onCommit: (value: number) => void;
}) {
    const ticks = buildDurationTicks(min, max);
    const span = Math.max(1, max - min);
    const clampedValue = Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
    const percent = max <= min ? 0 : ((clampedValue - min) / span) * 100;
    const isDark = theme.canvas.background !== canvasThemes.light.canvas.background;
    const trackBg = theme.toolbar.itemHover;
    const fillBg = theme.node.activeStroke;
    const tickColor = theme.node.faint;
    const activeTickColor = theme.toolbar.activeGradientText;
    const inputBg = isDark ? theme.toolbar.itemHover : theme.node.fill;

    return (
        <div
            className="flex items-start gap-3 rounded-xl border px-3 py-2.5"
            style={{ borderColor: theme.node.stroke, background: theme.node.fill }}
            onMouseDown={stopDown}
        >
            <div className="min-w-0 flex-1 pt-1.5">
                <div className="relative flex h-5 items-center">
                    <div className="relative h-3 w-full overflow-hidden rounded-[5px] border" style={{ background: trackBg, borderColor: theme.node.stroke }}>
                        <div className="h-full rounded-l-[4px]" style={{ width: `${percent}%`, background: fillBg }} />
                        {ticks.slice(1, -1).map((tick) => {
                            const tickPercent = ((tick - min) / span) * 100;
                            const passed = tickPercent <= percent;
                            return (
                                <span
                                    key={tick}
                                    aria-hidden="true"
                                    className="pointer-events-none absolute top-1/2 h-1.5 w-[1.5px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                                    style={{ left: `${tickPercent}%`, background: passed ? activeTickColor : tickColor, opacity: passed ? 0.55 : 0.7 }}
                                />
                            );
                        })}
                    </div>
                    <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 h-5 w-2 -translate-x-1/2 -translate-y-1/2 rounded-[3px] shadow-sm"
                        style={{
                            left: `${percent}%`,
                            background: isDark ? theme.node.text : theme.node.fill,
                            border: isDark ? `1px solid ${theme.node.stroke}` : `1.5px solid ${theme.node.activeStroke}`,
                        }}
                    />
                    <input
                        type="range"
                        min={min}
                        max={max}
                        step={1}
                        value={clampedValue}
                        aria-label={ariaLabel}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        onMouseDown={stopDown}
                        onChange={(event) => onChange(Number(event.currentTarget.value))}
                        onMouseUp={(event) => onCommit(Number(event.currentTarget.value))}
                        onTouchEnd={(event) => onCommit(Number(event.currentTarget.value))}
                        onKeyUp={(event) => onCommit(Number(event.currentTarget.value))}
                    />
                </div>
                <div className="relative mt-2 h-4 select-none">
                    {ticks.map((tick, index) => {
                        const tickPercent = max <= min ? 0 : ((tick - min) / span) * 100;
                        const isFirst = index === 0;
                        const isLast = index === ticks.length - 1;
                        const translateX = isFirst ? "0%" : isLast ? "-100%" : "-50%";
                        const isCurrent = tick === clampedValue;
                        return (
                            <button
                                key={tick}
                                type="button"
                                className="absolute top-0 cursor-pointer bg-transparent p-0 text-[11px]! leading-4 tabular-nums transition-opacity hover:opacity-100"
                                style={{
                                    left: `${tickPercent}%`,
                                    transform: `translateX(${translateX})`,
                                    color: isCurrent ? theme.node.text : theme.node.muted,
                                    opacity: isCurrent ? 1 : 0.85,
                                }}
                                onMouseDown={stopDown}
                                onClick={() => {
                                    onChange(tick);
                                    onCommit(tick);
                                }}
                            >
                                {tick}
                            </button>
                        );
                    })}
                </div>
            </div>
            <label
                className="flex h-10 w-[82px] shrink-0 cursor-text items-center justify-between rounded-lg border px-2.5"
                style={{ borderColor: theme.node.stroke, background: inputBg }}
                onMouseDown={stopDown}
            >
                <input
                    type="number"
                    min={min}
                    max={inputMax}
                    value={value}
                    aria-label={ariaLabel}
                    className="w-full min-w-0 bg-transparent text-left text-base! font-medium tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    style={{ color: theme.node.text }}
                    onMouseDown={stopDown}
                    onChange={(event) => onChange(Number(event.currentTarget.value))}
                    onBlur={() => onCommit(value)}
                    onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.currentTarget.blur();
                    }}
                />
                <span className="ml-1 shrink-0 text-xs" style={{ color: theme.node.muted }}>
                    s
                </span>
            </label>
        </div>
    );
}

function RatioButton({ preset, active, disabled, theme, onClick }: { preset: RatioPreset; active: boolean; disabled: boolean; theme: CanvasTheme; onClick: () => void }) {
    const translate = useTranslation();
    return (
        <button
            type="button"
            disabled={disabled}
            title={disabled ? translate("generation.thisVideoModelDoesNotSupportThisAspectRatio") : undefined}
            className="flex h-[78px] min-w-0 flex-col items-center justify-center gap-2 rounded-lg border text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, color: active ? "var(--studio-action-foreground)" : theme.node.text, background: active ? theme.node.activeStroke : "transparent" }}
            onMouseDown={stopDown}
            onClick={onClick}
        >
            <RatioGlyph width={preset.width} height={preset.height} color={active ? "var(--studio-action-foreground)" : theme.node.text} />
            <span>{preset.label}</span>
        </button>
    );
}

function OptionButton({ active, disabled = false, disabledReason, theme, onClick, children }: { active: boolean; disabled?: boolean; disabledReason?: string; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            disabled={disabled}
            title={disabled ? disabledReason : undefined}
            className="h-10 rounded-lg border text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, color: active ? "var(--studio-action-foreground)" : theme.node.text, background: active ? theme.node.activeStroke : "transparent" }}
            onMouseDown={stopDown}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function RatioGlyph({ width, height, color }: { width: number; height: number; color: string }) {
    const ratio = width / height;
    const glyphWidth = ratio >= 1 ? 18 : Math.max(7, 18 * ratio);
    const glyphHeight = ratio >= 1 ? Math.max(7, 18 / ratio) : 18;
    return (
        <span className="grid h-5 w-6 place-items-center">
            <span className="rounded-[2px] border" style={{ width: glyphWidth, height: glyphHeight, borderColor: color }} />
        </span>
    );
}

function resolveRatio(size: string, seedance: boolean, agnes: boolean, miniMaxH3: boolean): RatioPreset["value"] {
    if (seedance) return normalizeSeedanceRatio(size) as RatioPreset["value"];
    if (agnes) return normalizeAgnesVideoRatio(size);
    if (miniMaxH3) return normalizeMiniMaxH3Ratio(size);
    if (size === "auto") return "adaptive";
    const matched = Object.entries(GENERIC_SIZE_BY_RATIO).find(([, value]) => value === size)?.[0];
    if (matched) return matched as RatioPreset["value"];
    const dimensions = size.match(/^(\d+)x(\d+)$/);
    if (!dimensions) return "16:9";
    return nearestRatio(Number(dimensions[1]) / Number(dimensions[2]));
}

/**
 * 把项目画幅比例转换为当前视频模型可用的 size 取值。
 * <p>
 * 通用模型使用 `宽x高` 像素串，Seedance/Agnes/MiniMaxH3 直接使用比例串；
 * 生成入口初始化画幅时必须走这里，否则把 `9:16` 直接塞给通用模型会在面板里被解析成 16:9。
 *
 * @param config 当前AI配置（需含 videoModel）
 * @param ratio 项目画幅比例，例如 9:16
 * @return 该模型可用的 size 取值
 */
export function sizeFromAspectRatio(config: AiConfig, ratio?: string): string {
    const normalized = (ratio || "").trim();
    if (!normalized) return config.size || "16:9";
    const resolved = resolveModelRequestConfig(config, config.videoModel || config.model);
    if (readVideoModelConfiguration(config)?.isCustomModel) return normalized === "adaptive" ? "auto" : normalized;
    if (isSeedanceVideoConfig(resolved) || isAgnesVideoConfig(resolved) || isMiniMaxH3VideoConfig(resolved)) {
        return normalized;
    }
    return GENERIC_SIZE_BY_RATIO[normalized as RatioPreset["value"]] || normalized;
}

function normalizeConfiguredResolution(value: string) {
    const normalized = value.trim().toLowerCase();
    if (normalized === "768") return "768p";
    if (normalized === "1080") return "1080p";
    if (normalized === "480") return "480p";
    if (normalized === "720") return "720p";
    if (normalized === "2160p") return "4k";
    return normalized;
}

function resolveSeconds(config: AiConfig, _seedance: boolean, _agnes: boolean, _miniMaxH3: boolean, range: { min: number; max: number }) {
    const raw = Number(config.videoSeconds);
    return Number.isSafeInteger(raw) ? raw : range.min;
}

function supportsRatio(ratio: RatioPreset["value"], seedance: boolean, agnes: boolean, miniMaxH3: boolean) {
    if (seedance || miniMaxH3) return true;
    if (agnes) return AGNES_RATIOS.has(ratio);
    return true;
}

function nearestRatio(value: number): RatioPreset["value"] {
    return RATIO_PRESETS.filter((item) => item.value !== "adaptive").reduce((best, item) => (Math.abs(item.width / item.height - value) < Math.abs(best.width / best.height - value) ? item : best)).value;
}

function normalizeDurationDraft(value: string, range: { min: number; max: number; unlimited?: boolean }) {
    const seconds = Math.floor(Number(value) || range.min);
    return range.unlimited ? Math.max(range.min, seconds) : Math.max(range.min, Math.min(range.max, seconds));
}

function stopDown(event: MouseEvent) {
    event.stopPropagation();
}

export function normalizeVideoGenerationCount(value: string | number): 1 | 2 | 4 {
    const count = Math.floor(Math.abs(Number(value)) || 1);
    return count === 2 || count === 4 ? count : 1;
}

export function videoResolutionLabel(value: string): string {
    const normalizedValue = value.trim().toLowerCase();
    if (normalizedValue === "auto") return "Auto";
    if (normalizedValue === "2k") return "2K";
    if (normalizedValue === "768p" || normalizedValue === "768") return "768P";
    const normalized = normalizeVideoResolutionValue(value);
    // 统一用大写 P，与清晰度选项按钮的 720P / 1080P 写法保持一致。
    return normalized.toUpperCase() === "4K" ? "4K" : `${normalized.toUpperCase()}P`;
}

export function videoSizeLabel(value: string): string {
    if (value === "adaptive" || value === "auto") return "Auto";
    const ratio = RATIO_PRESETS.find((item) => item.value === value);
    if (ratio) return ratio.label;
    const genericRatio = Object.entries(GENERIC_SIZE_BY_RATIO).find(([, size]) => size === value)?.[0];
    return genericRatio === "adaptive" ? "Auto" : genericRatio || value;
}

export function videoSecondsLabel(value: string, config?: AiConfig): string {
    if (String(value).trim() === "-1") return translate("generation.smart");
    if (config && isMiniMaxH3VideoConfig(config)) return `${normalizeMiniMaxH3Duration(value)}s`;
    if (config && isAgnesVideoConfig(config)) return `${normalizeAgnesVideoSeconds(value, config.vquality)}s`;
    const seconds = Math.max(1, Math.floor(Number(value) || 6));
    if (!config) return `${seconds}s`;
    const range = readVideoDurationRange(config);
    return `${range.unlimited ? seconds : Math.min(range.max, seconds)}s`;
}

export function normalizeVideoSizeValue(value: string): string {
    if (value === "auto") return "auto";
    if (/^\d+x\d+$/.test(value || "")) return value;
    return GENERIC_SIZE_BY_RATIO[value as RatioPreset["value"]] || GENERIC_SIZE_BY_RATIO["16:9"];
}

export function normalizeVideoResolutionValue(value: string): string {
    const normalized = value.toLowerCase();
    if (normalized === "480p" || normalized === "low") return "480";
    if (normalized === "720p" || normalized === "auto" || normalized === "high" || normalized === "medium") return "720";
    if (normalized === "4k" || normalized === "2160p") return "4K";
    return normalized.replace(/p$/i, "") || "720";
}
