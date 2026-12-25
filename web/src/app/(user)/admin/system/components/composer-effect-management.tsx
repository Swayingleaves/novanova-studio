"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, App, Button, Skeleton, Slider, Switch } from "antd";
import { Check, RotateCcw, X } from "lucide-react";

import {
    COMPOSER_EFFECT_THEME_LIST,
    ComposerEffectCanvas,
    getComposerEffectThemeMeta,
    type ComposerEffectCascadeTargets,
} from "@/features/generation/components/composer-effect";
import { useTranslation } from "@/features/locale/use-translation";
import {
    DEFAULT_SITE_SETTINGS,
    normalizeSiteSettings,
    useSiteSettingsStore,
} from "@/features/site-settings/stores/use-site-settings-store";
import {
    getSiteSettings,
    saveComposerEffectSettings,
    type ComposerEffectTheme,
    type SaveComposerEffectSettingsRequest,
} from "@/services/api/site-settings";
import { cn } from "@/shared/lib/utils";

const DEFAULT_DRAFT: SaveComposerEffectSettingsRequest = {
    enabled: DEFAULT_SITE_SETTINGS.composerEffectEnabled,
    theme: DEFAULT_SITE_SETTINGS.composerEffectTheme,
    density: DEFAULT_SITE_SETTINGS.composerEffectDensity,
    pileHeight: DEFAULT_SITE_SETTINGS.composerEffectPileHeight,
    cascadeEnabled: DEFAULT_SITE_SETTINGS.composerEffectCascadeEnabled,
};

function draftSignature(draft: SaveComposerEffectSettingsRequest) {
    return `${draft.enabled ? 1 : 0}|${draft.theme}|${draft.density}|${draft.pileHeight}|${draft.cascadeEnabled ? 1 : 0}`;
}

/**
 * 平台管理员「对话框上方动效」配置组件。
 * 支持总开关、5 套预设主题切换、飘落密度/堆积高度滑块调节与实时所见即所得预览。
 */
export function ComposerEffectManagement() {
    const translate = useTranslation();
    const { message } = App.useApp();

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [baseline, setBaseline] = useState<SaveComposerEffectSettingsRequest>(DEFAULT_DRAFT);
    const [draft, setDraft] = useState<SaveComposerEffectSettingsRequest>(DEFAULT_DRAFT);
    const previewStageRef = useRef<HTMLDivElement>(null);
    const previewTopSlotRef = useRef<HTMLDivElement>(null);
    const previewTrayRef = useRef<HTMLDivElement>(null);
    const previewLowerRef = useRef<HTMLDivElement>(null);
    const [previewCascade, setPreviewCascade] = useState<ComposerEffectCascadeTargets | null>(null);

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const normalized = normalizeSiteSettings(await getSiteSettings());
            useSiteSettingsStore.getState().setSettings(normalized);
            const loaded: SaveComposerEffectSettingsRequest = {
                enabled: normalized.composerEffectEnabled,
                theme: normalized.composerEffectTheme,
                density: normalized.composerEffectDensity,
                pileHeight: normalized.composerEffectPileHeight,
                cascadeEnabled: normalized.composerEffectCascadeEnabled,
            };
            setBaseline(loaded);
            setDraft(loaded);
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : translate("administration.composerEffectLoadFailed"));
        } finally {
            setLoading(false);
        }
    }, [translate]);

    useEffect(() => {
        void loadSettings();
    }, [loadSettings]);

    useEffect(() => {
        if (!draft.cascadeEnabled || loading || loadError) {
            setPreviewCascade(null);
            return;
        }
        const stageEl = previewStageRef.current;
        const topSlotEl = previewTopSlotRef.current;
        const trayEl = previewTrayRef.current;
        if (!stageEl || !topSlotEl || !trayEl) {
            setPreviewCascade(null);
            return;
        }
        setPreviewCascade({ stageEl, topSlotEl, trayEl, lowerEl: previewLowerRef.current });
    }, [draft.cascadeEnabled, loading, loadError]);

    const dirty = draftSignature(draft) !== draftSignature(baseline);
    const isDefault = draftSignature(draft) === draftSignature(DEFAULT_DRAFT);
    const activeMeta = getComposerEffectThemeMeta(draft.theme);

    const handleSave = async () => {
        setSaving(true);
        try {
            const saved = normalizeSiteSettings(await saveComposerEffectSettings(draft));
            useSiteSettingsStore.getState().setSettings(saved);
            const next: SaveComposerEffectSettingsRequest = {
                enabled: saved.composerEffectEnabled,
                theme: saved.composerEffectTheme,
                density: saved.composerEffectDensity,
                pileHeight: saved.composerEffectPileHeight,
                cascadeEnabled: saved.composerEffectCascadeEnabled,
            };
            setBaseline(next);
            setDraft(next);
            message.success(translate("administration.composerEffectSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.composerEffectSaveFailed"));
        } finally {
            setSaving(false);
        }
    };

    const describeTheme = (key: ComposerEffectTheme) => {
        switch (key) {
            case "firecracker":
                return translate("administration.composerEffectDescFirecracker");
            case "flower":
                return translate("administration.composerEffectDescFlower");
            case "leaf":
                return translate("administration.composerEffectDescLeaf");
            case "confetti":
                return translate("administration.composerEffectDescConfetti");
            case "apple":
                return translate("administration.composerEffectDescApple");
            case "christmas":
                return translate("administration.composerEffectDescChristmas");
            case "snow":
            default:
                return translate("administration.composerEffectDescSnow");
        }
    };

    return (
        <div className="min-w-0 max-w-5xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2.5">
                <div className="min-w-0 flex-1 text-xs leading-5 text-[var(--studio-muted)]">
                    <strong className="mr-1.5 text-[var(--studio-ink)]">
                        {translate("administration.composerEffectTitle")}：
                    </strong>
                    {translate("administration.composerEffectHint")}
                </div>
                <div className="flex shrink-0 gap-2">
                    <Button
                        icon={<RotateCcw className="size-3.5" />}
                        disabled={loading || saving || isDefault}
                        onClick={() => setDraft(DEFAULT_DRAFT)}
                    >
                        {translate("administration.composerEffectReset")}
                    </Button>
                    <Button
                        type="primary"
                        disabled={loading || !dirty || saving}
                        loading={saving}
                        onClick={() => void handleSave()}
                    >
                        {translate("appShell.save")}
                    </Button>
                </div>
            </div>

            {loading ? (
                <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-8">
                    <Skeleton active paragraph={{ rows: 5 }} />
                </div>
            ) : loadError ? (
                <Alert
                    type="error"
                    showIcon
                    title={translate("administration.composerEffectLoadFailed")}
                    description={loadError}
                    action={
                        <Button size="small" onClick={() => void loadSettings()}>
                            {translate("administration.reload")}
                        </Button>
                    }
                />
            ) : (
                <>
                    {/* 实时所见即所得预览卡片 */}
                    <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-surface)] px-5 pt-6 pb-5 sm:px-8">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[var(--studio-muted)]">
                                {translate("administration.composerEffectPreviewLabel")}
                            </span>
                            <span
                                className={cn(
                                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                    draft.enabled
                                        ? "bg-emerald-500/12 text-emerald-500"
                                        : "bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]",
                                )}
                            >
                                {draft.enabled
                                    ? translate("administration.composerEffectStatusEnabled")
                                    : translate("administration.composerEffectStatusDisabled")}
                            </span>
                        </div>

                        {draft.cascadeEnabled ? (
                            <div
                                ref={previewStageRef}
                                className="relative mx-auto w-full max-w-4xl overflow-hidden px-4 pb-12 sm:px-10"
                            >
                                <div className="mx-auto max-w-2xl">
                                    <div ref={previewTopSlotRef} className="relative z-20 h-[96px] w-full">
                                        <span className="pointer-events-none absolute top-2 right-2 inline-flex h-7 items-center gap-1 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 text-xs text-[var(--studio-muted)] shadow-[var(--studio-shadow)]">
                                            {translate(activeMeta.hideKey)}
                                            <X className="size-3" strokeWidth={2} aria-hidden="true" />
                                        </span>
                                    </div>
                                    <div
                                        ref={previewTrayRef}
                                        className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-5 text-xs text-[var(--studio-muted)]"
                                    >
                                        {translate("administration.composerEffectPreviewComposer")}
                                    </div>
                                </div>
                                <div ref={previewLowerRef} className="mt-4 grid grid-cols-5 gap-2">
                                    {Array.from({ length: 5 }).map((_, index) => (
                                        <div
                                            key={index}
                                            className="h-10 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)]"
                                        />
                                    ))}
                                </div>
                                {previewCascade ? (
                                    <div
                                        className="pointer-events-none absolute inset-x-0 z-[15] overflow-hidden"
                                        style={{ top: 0, height: 96 }}
                                        aria-hidden="true"
                                    >
                                        <ComposerEffectCanvas
                                            theme={draft.theme}
                                            density={draft.density}
                                            pileHeight={draft.pileHeight}
                                            cascade={previewCascade}
                                            className="block size-full"
                                        />
                                    </div>
                                ) : null}
                            </div>
                        ) : (
                            <div className="mx-auto max-w-3xl">
                                <div className="relative h-[108px] w-full overflow-hidden rounded-t-xl">
                                    <ComposerEffectCanvas
                                        theme={draft.theme}
                                        density={draft.density}
                                        pileHeight={draft.pileHeight}
                                    />
                                    <span className="pointer-events-none absolute top-2 right-2 inline-flex h-7 items-center gap-1 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 text-xs text-[var(--studio-muted)] shadow-[var(--studio-shadow)]">
                                        {translate(activeMeta.hideKey)}
                                        <X className="size-3" strokeWidth={2} aria-hidden="true" />
                                    </span>
                                </div>
                                <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-3.5 text-xs text-[var(--studio-muted)]">
                                    {translate("administration.composerEffectPreviewComposer")}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 开关与参数配置 */}
                    <div className="space-y-5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 sm:p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <div className="text-sm font-semibold text-[var(--studio-ink)]">
                                    {translate("administration.composerEffectEnableLabel")}
                                </div>
                                <div className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                    {translate("administration.composerEffectEnableHint")}
                                </div>
                            </div>
                            <Switch
                                checked={draft.enabled}
                                disabled={saving}
                                onChange={(enabled) => setDraft((prev) => ({ ...prev, enabled }))}
                            />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--studio-line)] pt-4">
                            <div>
                                <div className="text-sm font-semibold text-[var(--studio-ink)]">
                                    {translate("administration.composerEffectCascadeLabel")}
                                </div>
                                <div className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                    {translate("administration.composerEffectCascadeHint")}
                                </div>
                            </div>
                            <Switch
                                checked={draft.cascadeEnabled}
                                disabled={saving}
                                onChange={(cascadeEnabled) => setDraft((prev) => ({ ...prev, cascadeEnabled }))}
                            />
                        </div>

                        <div className="border-t border-[var(--studio-line)] pt-4">
                            <div className="mb-3 text-xs font-semibold text-[var(--studio-ink)]">
                                {translate("administration.composerEffectThemeLabel")}
                            </div>
                            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                                {COMPOSER_EFFECT_THEME_LIST.map((item) => {
                                    const Icon = item.icon;
                                    const selected = draft.theme === item.key;
                                    return (
                                        <button
                                            key={item.key}
                                            type="button"
                                            disabled={saving}
                                            onClick={() => setDraft((prev) => ({ ...prev, theme: item.key }))}
                                            className={cn(
                                                "relative flex cursor-pointer flex-col items-start rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                                                selected
                                                    ? "border-[var(--studio-action)] bg-[var(--studio-surface-soft)]"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)]",
                                            )}
                                        >
                                            {selected ? (
                                                <span className="absolute top-2.5 right-2.5 inline-flex size-4 items-center justify-center rounded-full bg-[var(--studio-action)] text-[var(--studio-action-foreground)]">
                                                    <Check className="size-2.5" strokeWidth={3} aria-hidden="true" />
                                                </span>
                                            ) : null}
                                            <div className="flex items-center gap-2">
                                                <span className="inline-flex size-7 items-center justify-center rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] text-[var(--studio-ink)]">
                                                    <Icon className="size-3.5" aria-hidden="true" />
                                                </span>
                                                <span className="text-sm! font-medium text-[var(--studio-ink)]!">
                                                    {translate(item.labelKey)}
                                                </span>
                                            </div>
                                            <div className="mt-2 text-[11px]! leading-4 text-[var(--studio-muted)]!">
                                                {describeTheme(item.key)}
                                            </div>
                                            <div className="mt-2.5 flex items-center gap-1">
                                                {item.swatches.map((color) => (
                                                    <span
                                                        key={color}
                                                        className="size-2.5 rounded-full border border-black/10"
                                                        style={{ backgroundColor: color }}
                                                    />
                                                ))}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="grid gap-6 border-t border-[var(--studio-line)] pt-4 md:grid-cols-2">
                            <div>
                                <div className="mb-1 flex items-center justify-between gap-2">
                                    <label className="block text-xs font-semibold text-[var(--studio-ink)]">
                                        {translate("administration.composerEffectDensityLabel")}
                                    </label>
                                    <span className="text-xs text-[var(--studio-muted)]">{draft.density}%</span>
                                </div>
                                <Slider
                                    min={20}
                                    max={100}
                                    step={5}
                                    disabled={saving}
                                    value={draft.density}
                                    marks={{
                                        20: translate("administration.composerEffectDensityGentle"),
                                        60: translate("administration.composerEffectDensityMedium"),
                                        100: translate("administration.composerEffectDensityHeavy"),
                                    }}
                                    onChange={(density) => setDraft((prev) => ({ ...prev, density }))}
                                />
                            </div>

                            <div>
                                <div className="mb-1 flex items-center justify-between gap-2">
                                    <label className="block text-xs font-semibold text-[var(--studio-ink)]">
                                        {translate("administration.composerEffectPileHeightLabel")}
                                    </label>
                                    <span className="text-xs text-[var(--studio-muted)]">{draft.pileHeight} px</span>
                                </div>
                                <Slider
                                    min={0}
                                    max={28}
                                    step={2}
                                    disabled={saving}
                                    value={draft.pileHeight}
                                    marks={{
                                        0: translate("administration.composerEffectPileNone"),
                                        8: translate("administration.composerEffectPileLow"),
                                        16: translate("administration.composerEffectPileMedium"),
                                        28: translate("administration.composerEffectPileThick"),
                                    }}
                                    onChange={(pileHeight) => setDraft((prev) => ({ ...prev, pileHeight }))}
                                />
                            </div>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
