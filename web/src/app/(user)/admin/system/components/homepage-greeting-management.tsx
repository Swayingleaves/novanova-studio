"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, App, Button, Input, Skeleton, Tooltip, type InputRef } from "antd";
import { Plus, RotateCcw, Type, X } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import {
    adjustGreetingSpansForTextEdit,
    applyGreetingFontSpan,
    buildGreetingSegments,
    defaultGreetingSpansForText,
    getGreetingFontPreset,
    GREETING_FONT_PRESETS,
    greetingDraftSignature,
    HOMEPAGE_GREETING_MAX_LENGTH,
    normalizeGreetingFontSpans,
    type GreetingFontKey,
    type GreetingFontSpan,
} from "@/features/site-settings/lib/homepage-greeting";
import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import { useSpaceBrand } from "@/features/team/use-space-brand";
import { getSiteSettings, saveHomepageGreetingSettings } from "@/services/api/site-settings";
import { cn } from "@/shared/lib/utils";

type GreetingDraft = {
    text: string;
    showLogo: boolean;
    spans: GreetingFontSpan[];
};

const DEFAULT_DRAFT: GreetingDraft = {
    text: "",
    showLogo: true,
    spans: [],
};

/**
 * 平台管理员「首页欢迎词」可视化编辑组件。
 * 支持实时预览、悬停隐藏/恢复品牌 Logo、以及选中任意文字分段配置不同字体。
 */
export function HomepageGreetingManagement() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const brand = useSpaceBrand();
    const inputRef = useRef<InputRef>(null);

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [baseline, setBaseline] = useState<GreetingDraft>(DEFAULT_DRAFT);
    const [draft, setDraft] = useState<GreetingDraft>(DEFAULT_DRAFT);
    const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });

    const defaultGreetingText = translate("page.greeting");

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const settings = await getSiteSettings();
            const text = settings.homepageGreetingText?.trim() || "";
            const loaded: GreetingDraft = {
                text,
                showLogo: typeof settings.homepageGreetingShowLogo === "boolean" ? settings.homepageGreetingShowLogo : true,
                spans: text ? normalizeGreetingFontSpans(settings.homepageGreetingSpans, text.length) : [],
            };
            setBaseline(loaded);
            setDraft(loaded);
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : "加载首页欢迎词配置失败");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadSettings();
    }, [loadSettings]);

    const dirty = greetingDraftSignature(draft) !== greetingDraftSignature(baseline);
    const isDefault = greetingDraftSignature(draft) === greetingDraftSignature(DEFAULT_DRAFT);

    const hasCustomText = Boolean(draft.text.trim());
    const previewText = hasCustomText ? draft.text : defaultGreetingText;
    const previewSpans = useMemo(
        () => (hasCustomText ? normalizeGreetingFontSpans(draft.spans, draft.text.length) : defaultGreetingSpansForText(previewText)),
        [draft.spans, draft.text.length, hasCustomText, previewText],
    );
    const previewSegments = useMemo(
        () => buildGreetingSegments(previewText, previewSpans),
        [previewSpans, previewText],
    );

    const selectedText =
        selection.end > selection.start && draft.text.length > 0
            ? draft.text.slice(selection.start, selection.end)
            : "";

    const syncSelectionFromInput = () => {
        const element = inputRef.current?.input;
        if (!element) return;
        const start = element.selectionStart ?? 0;
        const end = element.selectionEnd ?? start;
        setSelection({ start, end });
    };

    const handleTextChange = (nextText: string) => {
        const clipped = nextText.slice(0, HOMEPAGE_GREETING_MAX_LENGTH);
        setDraft((prev) => ({
            ...prev,
            text: clipped,
            spans: clipped ? adjustGreetingSpansForTextEdit(prev.text, clipped, prev.spans) : [],
        }));
        setSelection({ start: 0, end: 0 });
    };

    const applyFontToSelection = (fontKey: GreetingFontKey) => {
        if (selection.end <= selection.start || !draft.text) {
            message.info("请先在下方输入框中选中需要设置字体的文字");
            return;
        }
        setDraft((prev) => ({
            ...prev,
            spans: applyGreetingFontSpan(prev.spans, selection.start, selection.end, fontKey, prev.text.length),
        }));
        // 保持选区焦点，方便连续预览切换不同字体
        requestAnimationFrame(() => {
            const element = inputRef.current?.input;
            if (!element) return;
            element.focus();
            element.setSelectionRange(selection.start, selection.end);
        });
    };

    const removeSpan = (target: GreetingFontSpan) => {
        setDraft((prev) => ({
            ...prev,
            spans: prev.spans.filter((item) => !(item.start === target.start && item.end === target.end)),
        }));
    };

    const focusGreetingInput = () => {
        // 如果当前是默认占位状态，点击预览文字时带入默认文案方便直接选中改字或改字体
        if (!draft.text.trim()) {
            const defaultSpans = defaultGreetingSpansForText(defaultGreetingText);
            setDraft((prev) => ({
                ...prev,
                text: defaultGreetingText.slice(0, HOMEPAGE_GREETING_MAX_LENGTH),
                spans: defaultSpans,
            }));
        }
        requestAnimationFrame(() => {
            inputRef.current?.focus();
        });
    };

    const resetToDefault = () => {
        setDraft(DEFAULT_DRAFT);
        setSelection({ start: 0, end: 0 });
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const trimmed = draft.text.trim();
            // 去除首尾空白时同步修正字体区间偏移
            const leadingTrim = draft.text.length - draft.text.trimStart().length;
            const adjustedSpans = trimmed
                ? normalizeGreetingFontSpans(
                      draft.spans.map((span) => ({
                          ...span,
                          start: span.start - leadingTrim,
                          end: span.end - leadingTrim,
                      })),
                      trimmed.length,
                  )
                : [];
            const saved = await saveHomepageGreetingSettings({
                text: trimmed || null,
                showLogo: draft.showLogo,
                spans: adjustedSpans,
            });
            useSiteSettingsStore.getState().setSettings(saved);
            const nextDraft: GreetingDraft = {
                text: saved.homepageGreetingText || "",
                showLogo: saved.homepageGreetingShowLogo,
                spans: saved.homepageGreetingText
                    ? normalizeGreetingFontSpans(saved.homepageGreetingSpans, saved.homepageGreetingText.length)
                    : [],
            };
            setBaseline(nextDraft);
            setDraft(nextDraft);
            message.success("首页欢迎词已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存首页欢迎词失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="min-w-0 max-w-5xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2.5">
                <div className="min-w-0 flex-1 text-xs leading-5 text-[var(--studio-muted)]">
                    <strong className="mr-1.5 text-[var(--studio-ink)]">首页欢迎词：</strong>
                    修改首页顶部欢迎语（最多 {HOMEPAGE_GREETING_MAX_LENGTH} 字），留空沿用系统默认多语言文案；左侧 Logo 复用「站点品牌与页头页尾」配置，悬停 Logo 点 × 可隐藏。在下方输入框选中任意文字即可分段设置不同字体。
                </div>
                <div className="flex shrink-0 gap-2">
                    <Button
                        icon={<RotateCcw className="size-3.5" />}
                        disabled={loading || saving || isDefault}
                        onClick={resetToDefault}
                    >
                        恢复默认
                    </Button>
                    <Button
                        type="primary"
                        disabled={loading || !dirty || saving}
                        loading={saving}
                        onClick={() => void handleSave()}
                    >
                        保存
                    </Button>
                </div>
            </div>

            {loading ? (
                <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-8">
                    <Skeleton active title={{ width: "48%" }} paragraph={{ rows: 2 }} />
                </div>
            ) : loadError ? (
                <Alert
                    type="error"
                    showIcon
                    title="加载首页欢迎词配置失败"
                    description={loadError}
                    action={
                        <Button size="small" onClick={() => void loadSettings()}>
                            重新加载
                        </Button>
                    }
                />
            ) : (
                <>
                    {/* 实时所见即所得预览卡片 */}
                    <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-surface)] px-5 py-10 sm:px-8 sm:py-12">
                        <div className="mx-auto flex max-w-[860px] flex-col items-center">
                            <h1 className="flex flex-wrap items-center justify-center gap-3 text-center text-[clamp(26px,3vw,40px)] font-medium tracking-tight text-[var(--studio-ink)]">
                                <span className="group/logo relative inline-flex shrink-0 items-center">
                                    {draft.showLogo ? (
                                        <>
                                            <img
                                                src={brand.logoUrl}
                                                alt={brand.name}
                                                className="size-10 shrink-0 object-contain sm:size-12"
                                            />
                                            <button
                                                type="button"
                                                aria-label="隐藏左侧 Logo"
                                                title="隐藏左侧 Logo（复用站点品牌图标）"
                                                disabled={saving}
                                                onClick={() => setDraft((prev) => ({ ...prev, showLogo: false }))}
                                                className="absolute -right-1.5 -top-1.5 z-20 inline-flex size-4.5 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] text-[10px]! text-[var(--studio-ink)]! opacity-0 shadow-sm transition hover:border-red-500/60 hover:bg-red-500 hover:text-white! focus-visible:opacity-100 group-hover/logo:opacity-100"
                                            >
                                                <X className="size-2.5" strokeWidth={2.5} />
                                            </button>
                                        </>
                                    ) : (
                                        <Tooltip title="点击恢复显示左侧品牌 Logo">
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => setDraft((prev) => ({ ...prev, showLogo: true }))}
                                                className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-xl border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] px-2.5 text-xs! font-normal text-[var(--studio-muted)]! opacity-80 transition hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]! hover:opacity-100"
                                            >
                                                <Plus className="size-3.5" />
                                                <span>Logo</span>
                                            </button>
                                        </Tooltip>
                                    )}
                                </span>

                                <Tooltip title="点击编辑欢迎词">
                                    <span
                                        role="button"
                                        tabIndex={0}
                                        onClick={focusGreetingInput}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                focusGreetingInput();
                                            }
                                        }}
                                        className="cursor-text rounded-lg border border-transparent px-1.5 py-0.5 transition hover:border-dashed hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-soft)]"
                                    >
                                        {previewSegments.map((segment, index) => {
                                            const preset = getGreetingFontPreset(segment.fontKey);
                                            if (segment.fontKey === "default") {
                                                return <span key={index}>{segment.text}</span>;
                                            }
                                            return (
                                                <span
                                                    key={index}
                                                    style={preset.fontFamily ? { fontFamily: preset.fontFamily } : undefined}
                                                    className={preset.className}
                                                >
                                                    {segment.text}
                                                </span>
                                            );
                                        })}
                                    </span>
                                </Tooltip>
                            </h1>

                            <div className="pointer-events-none mt-5 flex justify-center select-none opacity-90" aria-hidden="true">
                                <div className="relative grid grid-cols-2 rounded-full bg-[var(--studio-panel)] p-1">
                                    <span className="inline-flex items-center justify-center rounded-full bg-[var(--studio-action)] px-5 py-1.5 text-sm font-medium text-[var(--studio-action-foreground)]">
                                        {translate("page.generate")}
                                    </span>
                                    <span className="inline-flex items-center justify-center rounded-full px-5 py-1.5 text-sm text-[var(--studio-muted)]">
                                        {translate("page.canvas")}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* 文案与分段字体编辑区 */}
                    <div className="space-y-4 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 sm:p-5">
                        <div>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                                <label htmlFor="homepage-greeting-input" className="block text-xs font-semibold text-[var(--studio-ink)]">
                                    欢迎词文案
                                </label>
                                {!hasCustomText ? (
                                    <button
                                        type="button"
                                        onClick={focusGreetingInput}
                                        className="cursor-pointer text-xs! text-[var(--studio-action)]! hover:underline"
                                    >
                                        带入默认文案进行编辑
                                    </button>
                                ) : (
                                    <span className="text-xs text-[var(--studio-muted)]">
                                        选中文字后可点击下方字体按钮单独设置
                                    </span>
                                )}
                            </div>
                            <Input
                                ref={inputRef}
                                id="homepage-greeting-input"
                                size="large"
                                value={draft.text}
                                maxLength={HOMEPAGE_GREETING_MAX_LENGTH}
                                showCount
                                allowClear
                                disabled={saving}
                                placeholder={`留空沿用默认：${defaultGreetingText}`}
                                onChange={(event) => handleTextChange(event.target.value)}
                                onSelect={syncSelectionFromInput}
                                onMouseUp={syncSelectionFromInput}
                                onKeyUp={syncSelectionFromInput}
                            />
                        </div>

                        <div className="space-y-2 border-t border-[var(--studio-line)] pt-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--studio-ink)]">
                                    <Type className="size-3.5" aria-hidden="true" />
                                    <span>分段字体</span>
                                    {selectedText ? (
                                        <span className="rounded bg-[var(--studio-surface-soft)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--studio-action)]">
                                            已选中：「{selectedText}」
                                        </span>
                                    ) : (
                                        <span className="text-[11px] font-normal text-[var(--studio-muted)]">
                                            先在上方输入框选中文字
                                        </span>
                                    )}
                                </div>
                                {draft.spans.length > 0 ? (
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => setDraft((prev) => ({ ...prev, spans: [] }))}
                                        className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    >
                                        清除全部字体
                                    </button>
                                ) : null}
                            </div>

                            <div className="flex flex-wrap gap-2">
                                {GREETING_FONT_PRESETS.map((preset) => (
                                    <Tooltip key={preset.key} title={preset.hint || "清除选中文字的自定义字体"}>
                                        <button
                                            type="button"
                                            disabled={saving || !hasCustomText}
                                            onMouseDown={(event) => {
                                                // 防止点击字体按钮时输入框失去选区
                                                event.preventDefault();
                                            }}
                                            onClick={() => applyFontToSelection(preset.key)}
                                            className={cn(
                                                "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs! transition disabled:cursor-not-allowed disabled:opacity-45",
                                                selectedText
                                                    ? "border-[var(--studio-line-strong)] bg-[var(--studio-surface)] text-[var(--studio-ink)]! hover:border-[var(--studio-action)] hover:bg-[var(--studio-surface-hover)]"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]!",
                                            )}
                                        >
                                            <span
                                                style={preset.fontFamily ? { fontFamily: preset.fontFamily } : undefined}
                                                className="text-sm font-medium leading-none"
                                            >
                                                {preset.sample}
                                            </span>
                                            <span>{preset.label}</span>
                                        </button>
                                    </Tooltip>
                                ))}
                            </div>

                            {draft.spans.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <span className="text-[11px] text-[var(--studio-muted)]">已应用：</span>
                                    {draft.spans.map((span) => {
                                        const preset = getGreetingFontPreset(span.fontKey);
                                        const snippet = draft.text.slice(span.start, span.end);
                                        return (
                                            <span
                                                key={`${span.start}-${span.end}-${span.fontKey}`}
                                                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-2 py-0.5 text-xs text-[var(--studio-ink)]"
                                            >
                                                <span style={preset.fontFamily ? { fontFamily: preset.fontFamily } : undefined}>
                                                    「{snippet}」
                                                </span>
                                                <span className="text-[11px] text-[var(--studio-muted)]">{preset.label}</span>
                                                <button
                                                    type="button"
                                                    aria-label={`移除「${snippet}」的字体`}
                                                    disabled={saving}
                                                    onClick={() => removeSpan(span)}
                                                    className="inline-flex cursor-pointer items-center justify-center text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                                >
                                                    <X className="size-3" />
                                                </button>
                                            </span>
                                        );
                                    })}
                                </div>
                            ) : null}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
