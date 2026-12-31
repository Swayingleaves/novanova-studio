"use client";
import { SettingsRatioGlyph } from "./creation-settings-modal";
import { currentLanguageTag } from "@/features/locale/translate";

import { useTranslation } from "@/features/locale/use-translation";


import { App, Button, Input, Modal, Popover, Segmented, Tooltip } from "antd";
import type { TextAreaRef } from "antd/es/input/TextArea";
import { Fragment, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Bot, Copy, LoaderCircle, Maximize2, Square, X } from "lucide-react";

import type { CreationComposerProps, CreationStyleOption } from "@/features/generation/components/creation-workspace-types";
import {
    isComposerComponentEnabled,
    orderedLeftComposerComponentKeys,
    resolveEffectiveCreationMode,
} from "@/features/generation/lib/creation-composer-config";
import type { CreationMode } from "@/features/generation/lib/creation-mode-preference";
import {
    useCreationComposerConfigStore,
    useCreationComposerModuleConfig,
} from "@/features/generation/stores/use-creation-composer-config-store";
import type { CreationComposerComponentKey } from "@/services/api/creation-composer-config";
import { CreditCostDisplay, formatActualCostSettlementTooltip } from "@/features/generation/constants/credits";
import { GenerationStyleCover, GenerationStyleMenu } from "@/features/generation/components/generation-style-picker";
import { filterGenerationStyles, MAX_GENERATION_STYLE_SELECTION_COUNT } from "@/features/generation/lib/generation-style-library";
import { getStyleCommandRange, parseGenerationStyleMessage, removeStyleCommand } from "@/features/generation/lib/style-command";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useSpaceBrand } from "@/features/team/use-space-brand";
import { ComposerEffect } from "@/features/generation/components/composer-effect";
import { ReferencePromptInput, type ReferencePromptInputHandle } from "@/features/generation/components/reference-prompt-input";
import { AgentSkillChips, AgentSkillSelector } from "@/features/skill-market/components/agent-skill-selector";

export function CreationComposer({
    composerModule,
    modelPicker,
    agentLabel,
    value,
    placeholder,
    references,
    referencesSlot,
    imageReferences,
    styleOptions,
    selectedStyles,
    styleLoading,
    styleError,
    selectedSkill,
    selectedSkills,
    skillOptions,
    skillLoading,
    skillTargetType,
    actions,
    creationMode,
    onCreationModeChange,
    chatModeLocked = false,
    running,
    queued = false,
    canSubmit,
    creditCost,
    actualCostSettlement = false,
    creditLabel,
    creditTooltip,
    quoteUnavailableReason,
    compact,
    focusWhenValueSet,
    stopping,
    onChange,
    onStyleSelect,
    onStyleRemove,
    onSkillRemove,
    onSkillsChange,
    onRefreshSkills,
    onPasteImages,
    onSubmit,
    onStop,
    notice,
    embedded = false,
    headerExtra,
}: CreationComposerProps) {
    const translate = useTranslation();
    const brand = useSpaceBrand();
    const copyText = useCopyText();
    const { message } = App.useApp();
    const inputRef = useRef<TextAreaRef>(null);
    const referenceInputRef = useRef<ReferencePromptInputHandle>(null);
    const expandedInputRef = useRef<ReferencePromptInputHandle>(null);
    const focusedValueRef = useRef(false);
    const [promptModalOpen, setPromptModalOpen] = useState(false);
    const activeReferenceInput = promptModalOpen ? expandedInputRef : referenceInputRef;
    const [styleMenuOpen, setStyleMenuOpenState] = useState(false);
    const [styleQuery, setStyleQuery] = useState("");
    const [styleCommand, setStyleCommand] = useState<{ start: number; end: number } | null>(null);
    const [highlightedStyleIndex, setHighlightedStyleIndex] = useState(0);
    const moduleConfig = useCreationComposerModuleConfig(composerModule);
    useEffect(() => {
        if (!composerModule) return;
        void useCreationComposerConfigStore.getState().refresh();
        const reload = () => {
            if (document.visibilityState !== "hidden") void useCreationComposerConfigStore.getState().refresh();
        };
        window.addEventListener("focus", reload);
        document.addEventListener("visibilitychange", reload);
        return () => {
            window.removeEventListener("focus", reload);
            document.removeEventListener("visibilitychange", reload);
        };
    }, [composerModule]);

    const styleEnabled = isComposerComponentEnabled(moduleConfig, "style");
    const skillEnabled = isComposerComponentEnabled(moduleConfig, "skill");
    const uploadEnabled = isComposerComponentEnabled(moduleConfig, "upload");
    const promptLibraryEnabled = isComposerComponentEnabled(moduleConfig, "prompt-library");
    const assetsEnabled = isComposerComponentEnabled(moduleConfig, "assets");
    const modeEnabled = isComposerComponentEnabled(moduleConfig, "mode");
    const optimizePromptEnabled = isComposerComponentEnabled(moduleConfig, "optimize-prompt");
    const leftComponentOrder = useMemo(() => orderedLeftComposerComponentKeys(moduleConfig), [moduleConfig]);

    const toolbarActions = actions.filter((action) => action.placement !== "submit");
    const submitActions = actions.filter(
        (action) => action.placement === "submit" && (action.key !== "optimize-prompt" || optimizePromptEnabled),
    );
    const requestActive = running || queued;
    const effectiveCreationMode = resolveEffectiveCreationMode(creationMode ?? "agent", moduleConfig);
    const chatMode = effectiveCreationMode === "chat";
    const availableStyles = styleOptions ?? [];
    const activeStyles: CreationStyleOption[] = chatMode || !styleEnabled ? [] : selectedStyles ?? [];
    const activeSkill = chatMode ? null : selectedSkill;
    const stackedSkills = useMemo(
        () => (chatMode || !skillEnabled ? [] : selectedSkills ?? (activeSkill ? [activeSkill] : [])),
        [activeSkill, chatMode, selectedSkills, skillEnabled],
    );
    const filteredStyles = useMemo(() => {
        return filterGenerationStyles(availableStyles, styleQuery);
    }, [availableStyles, styleQuery, translate.locale]);

    const focusInput = (start = value.length, end = start) => {
        if (imageReferences) {
            activeReferenceInput.current?.focus();
            activeReferenceInput.current?.setSelectionRange(start, end);
        } else {
            const textarea = inputRef.current?.resizableTextArea?.textArea;
            textarea?.focus();
            textarea?.setSelectionRange(start, end);
        }
    };

    useEffect(() => {
        if (!focusWhenValueSet || !value.trim() || focusedValueRef.current) return;
        focusedValueRef.current = true;
        requestAnimationFrame(() => focusInput());
    }, [focusWhenValueSet, value]);

    useEffect(() => {
        setHighlightedStyleIndex((current) => Math.min(current, Math.max(0, filteredStyles.length - 1)));
    }, [filteredStyles.length]);

    useEffect(() => {
        if (!chatMode && styleEnabled) return;
        setStyleMenuOpenState(false);
        setStyleCommand(null);
        setStyleQuery("");
    }, [chatMode, styleEnabled]);

    const updatePrompt = (nextValue: string, cursor: number) => {
        onChange(nextValue);
        const command = chatMode || !styleEnabled ? null : getStyleCommandRange(nextValue, cursor);
        if (!command) {
            setStyleCommand(null);
            closeStyleMenu();
            return;
        }
        setStyleCommand({ start: command.start, end: command.end });
        setStyleQuery(command.query);
        setStyleMenuOpenState(true);
    };

    const chooseStyle = (style: NonNullable<CreationComposerProps["styleOptions"]>[number]) => {
        if (activeStyles.some((selected) => selected.id === style.id)) {
            message.info(translate("generation.styleAlreadySelected"));
            return;
        }
        onStyleSelect?.(style);
        if (styleCommand) {
            const nextValue = removeStyleCommand(value, styleCommand.start, styleCommand.end);
            onChange(nextValue);
            requestAnimationFrame(() => focusInput(styleCommand.start));
        }
        setStyleCommand(null);
        setStyleQuery("");
        closeStyleMenu();
    };

    const closeStyleMenu = () => {
        setStyleMenuOpenState(false);
        setStyleCommand(null);
        setStyleQuery("");
        setHighlightedStyleIndex(0);
    };
    const openStyleMenu = () => {
        setStyleCommand(null);
        setStyleQuery("");
        setHighlightedStyleIndex(0);
        setStyleMenuOpenState(true);
        requestAnimationFrame(() => focusInput());
    };

    const pasteStyleMessage = (pastedText: string) => {
        if (chatMode || !styleEnabled || !onStyleSelect) return false;
        const parsed = parseGenerationStyleMessage(pastedText, availableStyles);
        if (!parsed) return false;
        const textarea = inputRef.current?.resizableTextArea?.textArea;
        const selection = activeReferenceInput.current?.getSelection();
        const start = selection?.start ?? textarea?.selectionStart ?? value.length;
        const end = selection?.end ?? textarea?.selectionEnd ?? start;
        const additions = parsed.styles.filter((style) => !activeStyles.some((selected) => selected.id === style.id));
        const remaining = Math.max(0, MAX_GENERATION_STYLE_SELECTION_COUNT - activeStyles.length);
        if (additions.length > remaining) {
            message.warning(translate("generation.selectUpToStyles", { value0: MAX_GENERATION_STYLE_SELECTION_COUNT }));
        }
        const nextValue = `${value.slice(0, start)}${parsed.prompt}${value.slice(end)}`;
        additions.slice(0, remaining).forEach((style) => onStyleSelect(style));
        onChange(nextValue);
        setStyleCommand(null);
        setStyleQuery("");
        closeStyleMenu();
        requestAnimationFrame(() => focusInput(start + parsed.prompt.length));
        return true;
    };

    const handlePaste = (event: ClipboardEvent) => {
        const pastedText = event.clipboardData.getData("text/plain");
        if (pasteStyleMessage(pastedText)) {
            event.preventDefault();
            return;
        }
        const images = Array.from(event.clipboardData.items)
            .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
            .map((item) => item.getAsFile())
            .filter((file): file is File => file !== null);
        if (!images.length || !onPasteImages) return;
        event.preventDefault();
        onPasteImages(images);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.nativeEvent.isComposing) return;
        if (styleMenuOpen) {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                setHighlightedStyleIndex((current) => Math.min(current + 1, Math.max(0, filteredStyles.length - 1)));
                return;
            }
            if (event.key === "ArrowUp") {
                event.preventDefault();
                setHighlightedStyleIndex((current) => Math.max(0, current - 1));
                return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                const style = filteredStyles[highlightedStyleIndex];
                if (style) chooseStyle(style);
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                closeStyleMenu();
                return;
            }
        }
    };

    const renderAction = (action: CreationComposerProps["actions"][number]) => {
        // 设置摘要按「比例 · 分辨率 · 秒数」重排，并在最左侧补一个按真实比例绘制的小图标。
        const summary = action.className?.includes("creation-composer-action-settings") && action.label.includes("|") ? splitSettingsSummary(action.label) : null;
        const summaryText = summary ? summary.text : action.label;
        const button = (
            <Button
                size="small"
                data-tour={`composer-${action.key}`}
                className={["creation-composer-action", action.iconOnly ? "creation-composer-action-icon" : "", action.className].filter(Boolean).join(" ")}
                icon={summary ? <SettingsRatioGlyph ratio={summary.ratio} /> : action.icon}
                disabled={action.disabled}
                loading={action.loading}
                onClick={action.onClick}
                aria-label={action.iconOnly ? summaryText : undefined}
            >
                {action.iconOnly ? null : <span className="creation-composer-action-label">{summaryText}</span>}
            </Button>
        );
        const trigger = action.popoverContent ? (
            <Popover content={action.popoverContent} trigger="hover" placement="topLeft" mouseEnterDelay={0.1} mouseLeaveDelay={0.15}>
                {button}
            </Popover>
        ) : (
            <Tooltip title={summaryText}>{button}</Tooltip>
        );
        if (action.className?.includes("creation-composer-action-settings")) {
            return <div key={action.key} className="creation-composer-settings-slot">{trigger}</div>;
        }
        return <Fragment key={action.key}>{trigger}{action.trailing}</Fragment>;
    };

    return (
        <div className="creation-composer-band">
            <div className={`group relative mx-auto w-full max-w-5xl${embedded ? "" : " lg:-left-4"}`}>
                <ComposerEffect />
                <div
                    className={`creation-composer-tray px-3 py-3 sm:px-4${compact ? " creation-composer-tray-compact" : ""}`}
                    data-composer-effect-tray="true"
                >
                    <div className="creation-composer-head">
                        <span className="inline-flex min-w-0 items-center gap-2">
                            <span className="inline-flex shrink-0 items-center gap-1.5">
                                <span className="inline-flex shrink-0 items-center gap-1" aria-hidden="true">
                                    <Bot className="size-3.5" strokeWidth={1.6} />
                                    <span className="size-1.5 rounded-full bg-[var(--studio-action)] shadow-[0_0_0_3px_var(--studio-primary-soft)]" />
                                </span>
                                <span className="sr-only">{translate("generation.agentReady")}</span>
                                <span className="truncate">{agentLabel ?? brand.agentName}</span>
                            </span>
                            {headerExtra}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-2">
                            <span>{queued ? translate("generation.queued") : running ? translate("generation.generating") : `共 ${value.length} 字`}</span>
                            <Tooltip title="弹窗查看提示词">
                                <button
                                    type="button"
                                    aria-label="弹窗查看提示词"
                                    className="inline-flex size-6 items-center justify-center rounded text-[var(--studio-muted)]! opacity-75 transition hover:bg-[var(--studio-surface-hover)] hover:opacity-100"
                                    onClick={() => setPromptModalOpen(true)}
                                >
                                    <Maximize2 className="size-3.5" aria-hidden="true" />
                                </button>
                            </Tooltip>
                        </span>
                    </div>
                    {notice}

                    {references.length || activeStyles.length || stackedSkills.length || referencesSlot ? (
                        <div className={`flex flex-wrap items-center gap-2 overflow-hidden transition-all duration-200 ${compact ? "invisible mb-0 max-h-0 opacity-0" : "mb-3 max-h-56 opacity-100"}`}>
                            {onSkillsChange ? (
                                <AgentSkillChips
                                    variant="creation"
                                    selectedSkills={stackedSkills}
                                    onRemove={(id) => onSkillsChange(stackedSkills.filter((item) => item.id !== id))}
                                />
                            ) : activeSkill ? (
                                <div className="creation-composer-chip">
                                    <GenerationStyleCover style={activeSkill} className="size-5 shrink-0 overflow-hidden rounded-sm" />
                                    <span className="min-w-0 max-w-32 truncate text-xs font-medium text-[var(--studio-muted)]">{activeSkill.name}</span>
                                    <button type="button" className="creation-composer-chip-remove" onClick={onSkillRemove} aria-label={translate("generation.removeSkill", { value0: activeSkill.name })}>
                                        <X className="size-3.5" />
                                    </button>
                                </div>
                            ) : null}
                            {activeStyles.map((style) => (
                                <div key={`style-${style.id}`} className="creation-composer-chip">
                                    <GenerationStyleCover style={style} thumbnail="user" className="size-5 shrink-0 overflow-hidden rounded-sm" />
                                    <span className="min-w-0 max-w-32 truncate text-xs font-medium text-[var(--studio-muted)]">{style.name}</span>
                                    <button type="button" className="creation-composer-chip-remove" onClick={() => onStyleRemove?.(style.id)} aria-label={translate("generation.removeStyle", { value0: style.name })}>
                                        <X className="size-3.5" />
                                    </button>
                                </div>
                            ))}
                            {referencesSlot}
                            {references.map((item) => (
                                <div key={item.id} className="creation-composer-chip">
                                    <div className="shrink-0">{item.preview}</div>
                                    <span className="min-w-0 max-w-32 truncate text-xs font-medium text-[var(--studio-muted)]">{item.label}</span>
                                    <button type="button" className="creation-composer-chip-remove" onClick={item.onRemove} aria-label={translate("generation.remove", { value0: item.label })}>
                                        <X className="size-3.5" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    ) : null}

                    <div className={`creation-composer-input-shell relative${compact ? " creation-composer-input-shell-compact" : ""}`}>
                        {imageReferences ? <ReferencePromptInput
                            ref={referenceInputRef}
                            value={value}
                            placeholder={placeholder}
                            images={imageReferences}
                            compact={compact}
                            onChange={updatePrompt}
                            onKeyDown={handleKeyDown}
                            onPaste={handlePaste}
                        /> : <Input.TextArea
                            ref={inputRef}
                            value={value}
                            autoSize={compact ? { minRows: 1, maxRows: 6 } : { minRows: 3, maxRows: 6 }}
                            placeholder={placeholder}
                            className="creation-composer-textarea"
                            onChange={(event) => updatePrompt(event.target.value, event.target.selectionStart ?? event.target.value.length)}
                            onPaste={handlePaste}
                            onKeyDown={handleKeyDown}
                        />}
                    </div>

                    <div className={`creation-composer-toolbar flex flex-nowrap items-center gap-2 overflow-hidden transition-all duration-200 ${compact ? "invisible mt-0 max-h-0 opacity-0" : embedded ? "mt-3 max-h-none opacity-100" : "mt-3 max-h-24 opacity-100"}`}>
                        <div className="creation-composer-toolbar-main">
                            {(() => {
                                const actionByKey = new Map(toolbarActions.map((action) => [action.key, action]));
                                const leftSlots = new Map<CreationComposerComponentKey, ReactNode>();
                                if (styleEnabled) {
                                    leftSlots.set(
                                        "style",
                                        <GenerationStyleMenu
                                            key="composer-style"
                                            styles={availableStyles}
                                            selected={activeStyles}
                                            loading={styleLoading}
                                            error={styleError}
                                            open={styleMenuOpen}
                                            disabled={chatMode}
                                            query={styleQuery}
                                            highlightedIndex={highlightedStyleIndex}
                                            placement="topLeft"
                                            dataTour="composer-style"
                                            onOpenChange={(open) => {
                                                if (open) openStyleMenu();
                                                else closeStyleMenu();
                                            }}
                                            onQueryChange={setStyleQuery}
                                            onHighlightedIndexChange={setHighlightedStyleIndex}
                                            onSelect={chooseStyle}
                                        />,
                                    );
                                }
                                if (skillEnabled && onSkillsChange) {
                                    leftSlots.set(
                                        "skill",
                                        <AgentSkillSelector
                                            key="composer-skill"
                                            variant="creation"
                                            skillOptions={skillOptions ?? []}
                                            selectedSkills={stackedSkills}
                                            loading={skillLoading}
                                            disabled={chatMode}
                                            defaultImportTargetType={skillTargetType || "general"}
                                            onChange={onSkillsChange}
                                            onRefreshSkills={onRefreshSkills}
                                        />,
                                    );
                                }
                                const uploadAction = actionByKey.get("upload");
                                if (uploadEnabled && uploadAction) {
                                    leftSlots.set("upload", renderAction(uploadAction));
                                }
                                const promptLibraryAction = actionByKey.get("prompt-library");
                                if (promptLibraryEnabled && promptLibraryAction) {
                                    leftSlots.set("prompt-library", renderAction(promptLibraryAction));
                                }
                                const assetsAction = actionByKey.get("assets");
                                if (assetsEnabled && assetsAction) {
                                    leftSlots.set("assets", renderAction(assetsAction));
                                }
                                const extraActions = toolbarActions.filter(
                                    (action) => action.key !== "upload" && action.key !== "prompt-library" && action.key !== "assets",
                                );
                                return (
                                    <>
                                        {leftComponentOrder.map((key) => leftSlots.get(key) ?? null)}
                                        {modelPicker}
                                        {extraActions.map(renderAction)}
                                    </>
                                );
                            })()}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {modeEnabled ? (
                                <Tooltip title={requestActive ? translate("generation.modeSwitchLocked") : chatModeLocked ? translate("generation.skillMarketAgentOnly") : chatMode ? translate("generation.switchToAgentMode") : translate("generation.switchToChatMode")}>
                                    <span className="inline-flex h-9 items-center" data-tour="composer-mode">
                                        <Segmented
                                            className="creation-composer-mode"
                                            value={chatMode && !chatModeLocked ? "chat" : "agent"}
                                            options={[
                                                { label: translate("generation.agentModeShort"), value: "agent" },
                                                { label: translate("generation.chatModeShort"), value: "chat", disabled: chatModeLocked },
                                            ]}
                                            disabled={requestActive}
                                            onChange={(value) => {
                                                if (chatModeLocked && value === "chat") return;
                                                onCreationModeChange?.(value as CreationMode);
                                            }}
                                        />
                                    </span>
                                </Tooltip>
                            ) : null}
                            {submitActions.map(renderAction)}
                            {requestActive && onStop ? (
                                <Tooltip title={queued ? translate("generation.leaveQueue") : translate("generation.stopGeneration")}>
                                    <Button
                                        type="primary"
                                        size="small"
                                        className="creation-composer-submit"
                                        disabled={stopping}
                                        loading={stopping}
                                        onClick={onStop}
                                        aria-label={stopping ? translate("generation.stoppingGeneration") : queued ? translate("generation.leaveQueue") : translate("generation.stopGeneration")}
                                        icon={<Square className="size-3.5 fill-current" strokeWidth={2.2} />}
                                    />
                                </Tooltip>
                            ) : (
                                (() => {
                                    const showActualCost = Boolean(actualCostSettlement && !creditLabel && creditCost !== undefined && creditCost !== null);
                                    const actualCostTooltip = showActualCost ? formatActualCostSettlementTooltip(creditCost!) : undefined;
                                    return (
                                        <Tooltip
                                            title={
                                                !queued && !running && creditCost === null
                                                    ? quoteUnavailableReason?.trim() || translate("generation.quoteUnavailableForThisConfiguration")
                                                    : !queued && !running && (creditTooltip || actualCostTooltip)
                                                      ? creditTooltip || actualCostTooltip
                                                      : undefined
                                            }
                                        >
                                            <span className="inline-flex">
                                                <button
                                                    type="button"
                                                    data-tour="creation-submit"
                                                    className="creation-composer-submit-trigger creation-composer-submit-trigger-cost"
                                                    disabled={!canSubmit || requestActive}
                                                    onClick={onSubmit}
                                                    aria-label={queued ? translate("generation.queued") : running ? translate("generation.generating") : creditLabel ? creditLabel : creditCost === undefined ? translate("generation.generate") : creditCost === null ? quoteUnavailableReason?.trim() || translate("generation.quoteUnavailableForThisConfiguration") : showActualCost ? `生成，${actualCostTooltip}` : translate("generation.generateCostsCredits", { value0: creditCost.toLocaleString(currentLanguageTag()) })}
                                                >
                                                    {queued || running ? (
                                                        queued ? translate("generation.queued") : translate("generation.generating")
                                                    ) : (
                                                        <>
                                                            {creditLabel ? (
                                                                <span className="text-xs font-medium">{creditLabel}</span>
                                                            ) : creditCost === undefined ? null : creditCost === null ? (
                                                                <span className="text-xs font-medium">{translate("generation.quoteUnavailable")}</span>
                                                            ) : (
                                                                <CreditCostDisplay creditCost={creditCost} actualCostSettlement={showActualCost} hideTooltip={showActualCost} className="text-xs font-medium" />
                                                            )}
                                                            <ArrowUp className="size-[18px] shrink-0" strokeWidth={2.1} />
                                                        </>
                                                    )}
                                                </button>
                                            </span>
                                        </Tooltip>
                                    );
                                })()
                            )}
                        </div>
                    </div>
                </div>
            </div>
            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-7">
                        <span>提示词</span>
                        <span className="text-xs font-normal text-[var(--studio-muted)]">
                            共 {value.length} 字
                        </span>
                    </div>
                }
                open={promptModalOpen}
                centered
                width="min(860px, 92vw)"
                mask={{ closable: true }}
                destroyOnHidden
                onCancel={() => setPromptModalOpen(false)}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <Button icon={<Copy className="size-3.5" />} disabled={!value} onClick={() => copyText(value)}>
                            复制提示词
                        </Button>
                        <Button type="primary" onClick={() => setPromptModalOpen(false)}>
                            完成
                        </Button>
                    </div>
                }
            >
                <div className="h-[65dvh] rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3.5 transition focus-within:border-[var(--studio-primary-line)] focus-within:ring-2 focus-within:ring-[var(--studio-primary-soft)]">
                    {imageReferences ? (
                        <ReferencePromptInput
                            ref={expandedInputRef}
                            expanded
                            value={value}
                            placeholder={placeholder}
                            images={imageReferences}
                            onChange={onChange}
                            onPaste={handlePaste}
                        />
                    ) : (
                        <textarea
                            value={value}
                            placeholder={placeholder}
                            aria-label="提示词内容"
                            className="thin-scrollbar block size-full resize-none bg-transparent text-[15px] leading-7 text-[var(--studio-ink)] outline-none"
                            onChange={(event) => onChange(event.target.value)}
                        />
                    )}
                </div>
            </Modal>
        </div>
    );
}

/**
 * 拆分设置摘要（如「720p|16:9|5s」），把比例段提到最前并改用「 · 」连接。
 * <p>
 * 图片摘要是「画质|清晰度|比例」，视频摘要是「清晰度|比例|秒数」，统一后按钮展示顺序一致。
 */
function splitSettingsSummary(label: string) {
    const segments = label.split("|").map((item) => item.trim()).filter(Boolean);
    const ratioIndex = segments.findIndex((item) => /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(item));
    if (ratioIndex > 0) {
        const [ratio] = segments.splice(ratioIndex, 1);
        segments.unshift(ratio);
    }
    return { ratio: ratioIndex >= 0 ? segments[0] : "", text: segments.join(" · ") };
}
