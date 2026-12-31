"use client";

import { useRef, useState, type ChangeEvent, type MouseEvent, type ReactNode } from "react";
import { App, Button, Input, InputNumber, Select, Slider, Switch } from "antd";
import { ChevronDown, ChevronRight, RotateCcw, Shuffle, Upload } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { IMAGE_ASPECT_RATIOS } from "@/features/generation/lib/image-size-mappings";
import { uploadImage } from "@/features/storage/services/image-storage";
import type { CanvasTheme } from "@/shared/lib/canvas-theme";
import {
    countActiveMidjourneyAdvancedParams,
    DEFAULT_MIDJOURNEY_IMAGE_PARAMS,
    MIDJOURNEY_DETAIL_QUALITY_OPTIONS_BY_VERSION,
    MIDJOURNEY_SPEED_OPTIONS_BY_VERSION,
    MIDJOURNEY_SV_OPTIONS_BY_VERSION,
    normalizeMidjourneyParamsForVersion,
    supportsMidjourneyOref,
    supportsMidjourneyPersonalize,
    supportsMidjourneyQuality,
    type EvolinkMidjourneyVersion,
    type MidjourneyImageParams,
    type MidjourneyQuality,
    type MidjourneySpeed,
} from "@/features/generation/lib/evolink-midjourney";

type MidjourneySettingsSectionProps = {
    version: EvolinkMidjourneyVersion;
    params?: MidjourneyImageParams;
    onChange: (next: MidjourneyImageParams) => void;
    size: string;
    onSizeChange: (size: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

type RatioPreset = {
    value: string;
    label: string;
    w: number;
    h: number;
};

const RATIO_PRESETS: RatioPreset[] = IMAGE_ASPECT_RATIOS.map((value) => {
    const [w, h] = value.split(":").map(Number);
    return { value, label: value, w, h };
});

export function MidjourneySettingsSection({
    version,
    params,
    onChange,
    size,
    onSizeChange,
    theme,
    showTitle = true,
    className = "w-[320px] space-y-3.5 px-1 py-0.5",
}: MidjourneySettingsSectionProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [uploadingSref, setUploadingSref] = useState(false);
    const [uploadingOref, setUploadingOref] = useState(false);
    const srefFileInputRef = useRef<HTMLInputElement>(null);
    const orefFileInputRef = useRef<HTMLInputElement>(null);

    const normalized = normalizeMidjourneyParamsForVersion(version, params);
    const speed = normalized.speed || DEFAULT_MIDJOURNEY_IMAGE_PARAMS.speed;
    const speedOptions = MIDJOURNEY_SPEED_OPTIONS_BY_VERSION[version];
    const detailQualityOptions = MIDJOURNEY_DETAIL_QUALITY_OPTIONS_BY_VERSION[version];
    const svOptions = MIDJOURNEY_SV_OPTIONS_BY_VERSION[version];
    const showQuality = supportsMidjourneyQuality(version);
    const showPersonalize = supportsMidjourneyPersonalize(version);
    const showOref = supportsMidjourneyOref(version);
    const isV8Draft = showQuality && speed === "draft";
    const isV7Turbo = version === "v7" && speed === "turbo";
    const hasSref = Boolean(normalized.sref?.trim());
    const isRandomSref = (normalized.sref || "").trim().toLowerCase() === "random";
    const hasOref = Boolean(normalized.oref?.trim());
    const activeAdvancedCount = countActiveMidjourneyAdvancedParams(version, normalized);
    const matchedRatio = RATIO_PRESETS.find((preset) => preset.value === size) ?? RATIO_PRESETS[0];

    const emitChange = (patch: Partial<MidjourneyImageParams>) => {
        const next = normalizeMidjourneyParamsForVersion(version, {
            ...normalized,
            ...patch,
        });
        onChange(next);
    };

    const handleSpeedChange = (nextSpeed: MidjourneySpeed) => {
        const notices: string[] = [];
        if (showQuality && nextSpeed === "draft") {
            if (params?.quality === "hd") {
                notices.push(translate("generation.mjSwitchedQualityToStandard"));
            }
            if (params?.tile) {
                notices.push(translate("generation.mjSwitchedTileOff"));
            }
        }
        if (version === "v7" && nextSpeed === "turbo" && params?.seed !== undefined && String(params.seed).trim() !== "") {
            notices.push(translate("generation.mjClearedSeedForTurbo"));
        }
        emitChange({ speed: nextSpeed });
        if (notices.length) {
            message.info(notices.join(" "));
        }
    };

    const handleQualityChange = (nextQuality: MidjourneyQuality) => {
        if (isV8Draft && nextQuality === "hd") return;
        emitChange({ quality: nextQuality });
    };

    const handleResetAdvanced = (event: MouseEvent) => {
        event.stopPropagation();
        const resetNext: MidjourneyImageParams = {
            speed,
            ...(showQuality ? { quality: normalized.quality || "standard" } : {}),
            detailQuality: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.detailQuality,
            stylize: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize,
            chaos: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.chaos,
            exp: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.exp,
            weird: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird,
            raw: false,
            tile: false,
            iw: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw,
            sw: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.sw,
            ...(showOref ? { ow: DEFAULT_MIDJOURNEY_IMAGE_PARAMS.ow } : {}),
        };
        onChange(normalizeMidjourneyParamsForVersion(version, resetNext));
    };

    const handleSrefUpload = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setUploadingSref(true);
        try {
            const uploaded = await uploadImage(file);
            const publicUrl = uploaded.objectStorage?.url || uploaded.url;
            if (!publicUrl) throw new Error(translate("generation.mjUploadFailed"));
            const current = (normalized.sref || "").trim();
            const nextSref = !current || current.toLowerCase() === "random"
                ? publicUrl
                : `${current} ${publicUrl}`;
            emitChange({ sref: nextSref });
            message.success(translate("generation.mjUploadSuccess"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("generation.mjUploadFailed"));
        } finally {
            setUploadingSref(false);
        }
    };

    const handleOrefUpload = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setUploadingOref(true);
        try {
            const uploaded = await uploadImage(file);
            const publicUrl = uploaded.objectStorage?.url || uploaded.url;
            if (!publicUrl) throw new Error(translate("generation.mjUploadFailed"));
            emitChange({ oref: publicUrl });
            message.success(translate("generation.mjUploadSuccess"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("generation.mjUploadFailed"));
        } finally {
            setUploadingOref(false);
        }
    };

    const toggleRandomSref = () => {
        emitChange({ sref: isRandomSref ? undefined : "random" });
    };

    const speedLabel = (item: MidjourneySpeed) =>
        item === "draft" ? "Draft" : item === "turbo" ? "Turbo" : "Fast";

    return (
        <div className={className} style={{ color: theme.node.text }} onMouseDown={stopAndBlur}>
            {showTitle ? (
                <div className="text-base font-semibold" style={{ color: theme.node.text }}>
                    {translate("generation.imageSettings")}
                </div>
            ) : null}

            <div
                className="rounded-lg border px-2.5 py-2 text-xs leading-relaxed"
                style={{
                    borderColor: theme.node.stroke,
                    background: theme.toolbar.panel,
                    color: theme.node.muted,
                }}
            >
                {version === "v7" ? translate("generation.mjNoticeV7") : translate("generation.mjNoticeV8")}
            </div>

            <Field label={translate("generation.mjSpeed")} theme={theme}>
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${speedOptions.length}, 1fr)` }}>
                    {speedOptions.map((item) => (
                        <Chip
                            key={item}
                            active={speed === item}
                            theme={theme}
                            onMouseDown={stopDown}
                            onClick={() => handleSpeedChange(item)}
                        >
                            {speedLabel(item)}
                        </Chip>
                    ))}
                </div>
            </Field>

            {showQuality ? (
                <Field label={translate("generation.mjQuality")} theme={theme}>
                    <div className="grid grid-cols-2 gap-2">
                        <Chip
                            active={(normalized.quality || "standard") === "standard"}
                            theme={theme}
                            onMouseDown={stopDown}
                            onClick={() => handleQualityChange("standard")}
                        >
                            {translate("generation.mjQualityStandard")}
                        </Chip>
                        <Chip
                            active={normalized.quality === "hd"}
                            disabled={isV8Draft}
                            theme={theme}
                            onMouseDown={stopDown}
                            onClick={() => handleQualityChange("hd")}
                        >
                            {translate("generation.mjQualityHd")}
                        </Chip>
                    </div>
                    {isV8Draft ? (
                        <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                            {translate("generation.mjDraftHdConflict")}
                        </p>
                    ) : null}
                </Field>
            ) : null}

            <Field label={translate("generation.aspectRatio")} theme={theme}>
                <div className="grid grid-cols-5 gap-2">
                    {RATIO_PRESETS.map((preset) => {
                        const active = matchedRatio.value === preset.value;
                        return (
                            <button
                                key={preset.value}
                                type="button"
                                className="flex h-20 flex-col items-center justify-center gap-1 rounded-lg border text-xs! transition-colors"
                                style={{
                                    borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                                    color: active ? "var(--studio-action-foreground)" : theme.node.text,
                                    background: active ? theme.node.activeStroke : "transparent",
                                }}
                                onMouseDown={stopDown}
                                onClick={() => onSizeChange(preset.value)}
                            >
                                <RatioGlyph
                                    w={preset.w}
                                    h={preset.h}
                                    color={active ? "var(--studio-action-foreground)" : theme.node.text}
                                />
                                {preset.label}
                            </button>
                        );
                    })}
                </div>
            </Field>

            <div className="rounded-lg border" style={{ borderColor: theme.node.stroke }}>
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <button
                        type="button"
                        aria-expanded={advancedOpen}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm! font-semibold"
                        style={{ color: theme.node.text }}
                        onMouseDown={stopDown}
                        onClick={() => setAdvancedOpen((prev) => !prev)}
                    >
                        {advancedOpen ? (
                            <ChevronDown className="size-4 shrink-0" style={{ color: theme.node.muted }} />
                        ) : (
                            <ChevronRight className="size-4 shrink-0" style={{ color: theme.node.muted }} />
                        )}
                        <span className="truncate">{translate("generation.mjAdvancedParams")}</span>
                        {activeAdvancedCount > 0 ? (
                            <span
                                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                                style={{
                                    background: theme.node.activeStroke,
                                    color: "var(--studio-action-foreground)",
                                }}
                            >
                                {translate("generation.mjAdvancedConfigured", { value0: activeAdvancedCount })}
                            </span>
                        ) : null}
                    </button>
                    {activeAdvancedCount > 0 ? (
                        <button
                            type="button"
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs! transition-opacity hover:opacity-80"
                            style={{ color: theme.node.muted }}
                            onMouseDown={stopDown}
                            onClick={handleResetAdvanced}
                        >
                            <RotateCcw className="size-3" />
                            {translate("generation.mjResetAdvanced")}
                        </button>
                    ) : null}
                </div>

                {advancedOpen ? (
                    <div className="space-y-3 border-t px-3 py-3" style={{ borderColor: theme.node.stroke }}>
                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                {translate("generation.mjDetailQuality")}
                            </label>
                            <div
                                className="grid gap-1.5"
                                style={{ gridTemplateColumns: `repeat(${detailQualityOptions.length}, 1fr)` }}
                            >
                                {detailQualityOptions.map((q) => {
                                    const conflictWithOref = showOref && hasOref && q === 4;
                                    return (
                                        <Chip
                                            key={q}
                                            active={(normalized.detailQuality ?? 1) === q}
                                            disabled={conflictWithOref}
                                            compact
                                            theme={theme}
                                            onMouseDown={stopDown}
                                            onClick={() => {
                                                if (!conflictWithOref) emitChange({ detailQuality: q });
                                            }}
                                        >
                                            {q}
                                        </Chip>
                                    );
                                })}
                            </div>
                            {showOref && hasOref ? (
                                <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                                    {translate("generation.mjDetailQualityOrefConflict")}
                                </p>
                            ) : null}
                        </div>

                        <SliderField
                            label={translate("generation.mjStylize")}
                            value={normalized.stylize ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.stylize}
                            min={0}
                            max={1000}
                            step={10}
                            theme={theme}
                            onChange={(val) => emitChange({ stylize: val })}
                        />

                        <SliderField
                            label={translate("generation.mjChaos")}
                            value={normalized.chaos ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.chaos}
                            min={0}
                            max={100}
                            step={1}
                            theme={theme}
                            onChange={(val) => emitChange({ chaos: val })}
                        />

                        <SliderField
                            label={translate("generation.mjExp")}
                            value={normalized.exp ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.exp}
                            min={0}
                            max={100}
                            step={1}
                            theme={theme}
                            onChange={(val) => emitChange({ exp: val })}
                            hint={(normalized.exp ?? 0) > 25 ? translate("generation.mjExpHighWarning") : undefined}
                        />

                        <SliderField
                            label={translate("generation.mjWeird")}
                            value={normalized.weird ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.weird}
                            min={0}
                            max={3000}
                            step={50}
                            theme={theme}
                            onChange={(val) => emitChange({ weird: val })}
                        />

                        <div className="grid grid-cols-2 gap-3 pt-0.5">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs" style={{ color: theme.node.muted }}>
                                    {translate("generation.mjRaw")}
                                </span>
                                <Switch
                                    size="small"
                                    checked={Boolean(normalized.raw)}
                                    onChange={(checked) => emitChange({ raw: checked })}
                                />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs" style={{ color: theme.node.muted }}>
                                    {translate("generation.mjTile")}
                                </span>
                                <Switch
                                    size="small"
                                    disabled={isV8Draft}
                                    checked={Boolean(normalized.tile)}
                                    onChange={(checked) => emitChange({ tile: checked })}
                                />
                            </div>
                        </div>
                        {isV8Draft ? (
                            <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                                {translate("generation.mjDraftTileConflict")}
                            </p>
                        ) : null}

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                {translate("generation.mjNo")}
                            </label>
                            <Input
                                value={normalized.no || ""}
                                placeholder={translate("generation.mjNoPlaceholder")}
                                className="w-full!"
                                onMouseDown={stopDown}
                                onChange={(event) => emitChange({ no: event.target.value })}
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                {translate("generation.mjSeed")}
                            </label>
                            <Input
                                value={normalized.seed !== undefined ? String(normalized.seed) : ""}
                                placeholder={translate("generation.mjSeedPlaceholder")}
                                disabled={isV7Turbo}
                                className="w-full!"
                                onMouseDown={stopDown}
                                onChange={(event) => {
                                    const val = event.target.value.trim();
                                    emitChange({ seed: val ? val : undefined });
                                }}
                            />
                            {isV7Turbo ? (
                                <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                                    {translate("generation.mjTurboSeedConflict")}
                                </p>
                            ) : null}
                        </div>

                        <SliderField
                            label={translate("generation.mjImageWeight")}
                            value={normalized.iw ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.iw}
                            min={0}
                            max={3}
                            step={0.1}
                            theme={theme}
                            onChange={(val) => emitChange({ iw: val })}
                        />

                        <div className="space-y-2 border-t pt-2.5" style={{ borderColor: theme.node.stroke }}>
                            <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                {translate("generation.mjSref")}
                            </label>
                            <Input
                                value={normalized.sref || ""}
                                placeholder={translate("generation.mjSrefPlaceholder")}
                                className="w-full!"
                                onMouseDown={stopDown}
                                onChange={(event) => emitChange({ sref: event.target.value })}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                                <input
                                    ref={srefFileInputRef}
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(event) => void handleSrefUpload(event)}
                                />
                                <Button
                                    size="small"
                                    icon={<Upload className="size-3.5" />}
                                    loading={uploadingSref}
                                    onMouseDown={stopDown}
                                    onClick={() => srefFileInputRef.current?.click()}
                                >
                                    {translate("generation.mjUploadStyleImage")}
                                </Button>
                                <Button
                                    size="small"
                                    type={isRandomSref ? "primary" : "default"}
                                    icon={<Shuffle className="size-3.5" />}
                                    onMouseDown={stopDown}
                                    onClick={toggleRandomSref}
                                >
                                    {translate("generation.mjRandomStyle")}
                                </Button>
                            </div>
                            <SliderField
                                label={translate("generation.mjStyleWeight")}
                                value={normalized.sw ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.sw}
                                min={0}
                                max={1000}
                                step={10}
                                disabled={!hasSref}
                                theme={theme}
                                onChange={(val) => emitChange({ sw: val })}
                            />
                            {svOptions.length === 1 && svOptions[0] === 6 ? (
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs" style={{ color: theme.node.muted }}>
                                        {translate("generation.mjStyleVersion")} (6)
                                    </span>
                                    <Switch
                                        size="small"
                                        disabled={!hasSref}
                                        checked={normalized.sv === 6}
                                        onChange={(checked) => emitChange({ sv: checked ? 6 : undefined })}
                                    />
                                </div>
                            ) : svOptions.length > 1 ? (
                                <div className="space-y-1.5">
                                    <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                        {translate("generation.mjStyleVersion")}
                                    </label>
                                    <Select
                                        allowClear
                                        disabled={!hasSref}
                                        className="w-full!"
                                        value={normalized.sv}
                                        placeholder="—"
                                        options={svOptions.map((sv) => ({ value: sv, label: `SV ${sv}` }))}
                                        onChange={(val) => emitChange({ sv: val ?? undefined })}
                                    />
                                </div>
                            ) : null}
                        </div>

                        {showPersonalize ? (
                            <div className="space-y-1.5 border-t pt-2.5" style={{ borderColor: theme.node.stroke }}>
                                <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                    {translate("generation.mjPersonalize")}
                                </label>
                                <Input
                                    value={normalized.personalize || ""}
                                    placeholder={translate("generation.mjPersonalizePlaceholder")}
                                    className="w-full!"
                                    onMouseDown={stopDown}
                                    onChange={(event) => emitChange({ personalize: event.target.value })}
                                />
                                {Boolean(normalized.personalize) && (normalized.weird ?? 0) > 0 ? (
                                    <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                                        {translate("generation.mjPersonalizeWeirdConflict")}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}

                        {showOref ? (
                            <div className="space-y-2 border-t pt-2.5" style={{ borderColor: theme.node.stroke }}>
                                <div className="flex items-center justify-between gap-2">
                                    <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                                        {translate("generation.mjOref")}
                                    </label>
                                    <span
                                        className="rounded border px-1.5 py-0.5 text-[11px]"
                                        style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                                    >
                                        {translate("generation.mjOrefCostHint")}
                                    </span>
                                </div>
                                <Input
                                    value={normalized.oref || ""}
                                    placeholder={translate("generation.mjOrefPlaceholder")}
                                    className="w-full!"
                                    onMouseDown={stopDown}
                                    onChange={(event) => emitChange({ oref: event.target.value })}
                                />
                                <div>
                                    <input
                                        ref={orefFileInputRef}
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={(event) => void handleOrefUpload(event)}
                                    />
                                    <Button
                                        size="small"
                                        icon={<Upload className="size-3.5" />}
                                        loading={uploadingOref}
                                        onMouseDown={stopDown}
                                        onClick={() => orefFileInputRef.current?.click()}
                                    >
                                        {translate("generation.mjUploadOrefImage")}
                                    </Button>
                                </div>
                                {hasOref && normalized.detailQuality === 4 ? (
                                    <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                                        {translate("generation.mjOrefQualityConflict")}
                                    </p>
                                ) : null}
                                <SliderField
                                    label={translate("generation.mjObjectWeight")}
                                    value={normalized.ow ?? DEFAULT_MIDJOURNEY_IMAGE_PARAMS.ow}
                                    min={1}
                                    max={1000}
                                    step={10}
                                    disabled={!hasOref}
                                    theme={theme}
                                    onChange={(val) => emitChange({ ow: val })}
                                />
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function Field({ label, theme, children }: { label: string; theme: CanvasTheme; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <span className="block text-sm font-semibold" style={{ color: theme.node.muted }}>
                {label}
            </span>
            {children}
        </div>
    );
}

function Chip({
    active,
    disabled = false,
    compact = false,
    theme,
    onMouseDown,
    onClick,
    children,
}: {
    active: boolean;
    disabled?: boolean;
    compact?: boolean;
    theme: CanvasTheme;
    onMouseDown: (event: MouseEvent) => void;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            className={`${compact ? "h-8" : "h-10"} rounded-lg border text-xs! transition-colors ${disabled ? "cursor-not-allowed opacity-45" : ""}`}
            style={{
                borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                color: active ? "var(--studio-action-foreground)" : theme.node.text,
                background: active ? theme.node.activeStroke : "transparent",
            }}
            onMouseDown={onMouseDown}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function SliderField({
    label,
    value,
    min,
    max,
    step,
    disabled = false,
    hint,
    theme,
    onChange,
}: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    disabled?: boolean;
    hint?: string;
    theme: CanvasTheme;
    onChange: (value: number) => void;
}) {
    return (
        <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium" style={{ color: theme.node.muted }}>
                    {label}
                </label>
                <InputNumber
                    size="small"
                    className="w-20!"
                    min={min}
                    max={max}
                    step={step}
                    disabled={disabled}
                    value={value}
                    onMouseDown={stopDown}
                    onChange={(next) => {
                        if (typeof next === "number" && Number.isFinite(next)) onChange(next);
                    }}
                />
            </div>
            <Slider
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                value={value}
                onChange={(next) => onChange(next)}
            />
            {hint ? (
                <p className="text-xs leading-snug" style={{ color: theme.node.muted }}>
                    {hint}
                </p>
            ) : null}
        </div>
    );
}

function RatioGlyph({ w, h, color }: { w: number; h: number; color: string }) {
    if (!w || !h) return <span className="h-5 w-5" />;
    const r = w / h;
    const boxW = r >= 1 ? 22 : Math.max(8, 22 * r);
    const boxH = r >= 1 ? Math.max(8, 22 / r) : 22;
    return (
        <span className="grid h-5 w-6 place-items-center">
            <span className="rounded-[2px] border" style={{ width: boxW, height: boxH, borderColor: color }} />
        </span>
    );
}

function stopDown(event: MouseEvent) {
    event.stopPropagation();
}

function stopAndBlur(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (document.activeElement instanceof HTMLElement && event.currentTarget.contains(document.activeElement)) {
        document.activeElement.blur();
    }
}
