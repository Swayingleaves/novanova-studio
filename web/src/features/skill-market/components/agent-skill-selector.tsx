"use client";

import { useMemo, useState } from "react";
import { Button, Input, Popover, Tooltip } from "antd";
import { Check, FileUp, Layers, Sparkles, X } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { GenerationStyleCover } from "@/features/generation/components/generation-style-picker";
import type { SkillOption, SkillType } from "@/services/api/server-content";
import { SkillMarkdownImportModal } from "./skill-markdown-import-modal";

/**
 * 按「主流程单选互斥、补充规则多选叠加」规则切换已选技能列表。
 */
export function toggleStackedSkill(current: SkillOption[], candidate: SkillOption): SkillOption[] {
    const exists = current.some((item) => item.id === candidate.id);
    if (exists) {
        return current.filter((item) => item.id !== candidate.id);
    }
    if (candidate.skillMode === "rule") {
        return [...current, candidate];
    }
    const rules = current.filter((item) => item.skillMode === "rule");
    return [candidate, ...rules];
}

/** 根据技能ID列表从最新候选集还原选中技能对象。 */
export function resolveSelectedSkillsByIds(ids: number[] | undefined, options: SkillOption[]): SkillOption[] {
    if (!ids?.length || !options.length) return [];
    const byId = new Map(options.map((item) => [item.id, item]));
    const result: SkillOption[] = [];
    for (const id of ids) {
        const matched = byId.get(id);
        if (matched && !result.some((existing) => existing.id === matched.id)) {
            result.push(matched);
        }
    }
    return result;
}

type AgentSkillSelectorProps = {
    skillOptions: SkillOption[];
    selectedSkills: SkillOption[];
    onChange: (next: SkillOption[]) => void;
    onRefreshSkills?: () => Promise<void> | void;
    defaultImportTargetType?: SkillType;
    onSkillCreated?: (skill: SkillOption) => void;
    disabled?: boolean;
    loading?: boolean;
    compact?: boolean;
    variant?: "default" | "creation";
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    placement?: "topLeft" | "topRight" | "bottomLeft" | "bottomRight";
    label?: string;
    labelClassName?: string;
    triggerClassName?: string;
    triggerStyle?: React.CSSProperties;
};

export function AgentSkillSelector({
    skillOptions,
    selectedSkills,
    onChange,
    onRefreshSkills,
    defaultImportTargetType = "general",
    onSkillCreated,
    disabled = false,
    loading = false,
    compact = false,
    variant = "default",
    open: controlledOpen,
    onOpenChange,
    placement = "topLeft",
    label,
    labelClassName,
    triggerClassName,
    triggerStyle,
}: AgentSkillSelectorProps) {
    const translate = useTranslation();
    const [internalOpen, setInternalOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [importOpen, setImportOpen] = useState(false);
    const isControlled = controlledOpen !== undefined;
    const open = isControlled ? controlledOpen : internalOpen;

    const setOpen = (next: boolean) => {
        if (!isControlled) setInternalOpen(next);
        onOpenChange?.(next);
        if (next) {
            void onRefreshSkills?.();
        }
    };

    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) return skillOptions;
        return skillOptions.filter(
            (item) =>
                item.name.toLowerCase().includes(keyword) ||
                (item.description || "").toLowerCase().includes(keyword),
        );
    }, [skillOptions, query]);

    const workflowSkills = useMemo(() => filtered.filter((item) => item.skillMode !== "rule"), [filtered]);
    const ruleSkills = useMemo(() => filtered.filter((item) => item.skillMode === "rule"), [filtered]);

    const handleToggle = (skill: SkillOption) => {
        const next = toggleStackedSkill(selectedSkills, skill);
        onChange(next);
        if (skill.skillMode !== "rule") {
            setOpen(false);
        }
    };

    const renderGroup = (title: string, items: SkillOption[], isRule: boolean) => {
        if (!items.length) return null;
        return (
            <div className="mb-1.5 last:mb-0">
                <div className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[var(--studio-muted)]">
                    {isRule ? <Layers className="size-3" /> : <Sparkles className="size-3" />}
                    <span>{title}</span>
                </div>
                {items.map((skill) => {
                    const active = selectedSkills.some((item) => item.id === skill.id);
                    return (
                        <button
                            key={skill.id}
                            type="button"
                            onClick={() => handleToggle(skill)}
                            className={`flex w-full cursor-pointer items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-[color-mix(in_srgb,var(--studio-ink)_6%,transparent)] ${
                                active ? "bg-[color-mix(in_srgb,#f59e0b_12%,transparent)]" : ""
                            }`}
                        >
                            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                                {active ? <Check className="size-3.5 text-[#f59e0b]" /> : null}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs! font-medium text-[var(--studio-ink)]">
                                    {skill.name}
                                </span>
                                {skill.description ? (
                                    <span className="line-clamp-1 block text-[11px] text-[var(--studio-muted)]">
                                        {skill.description}
                                    </span>
                                ) : null}
                            </span>
                        </button>
                    );
                })}
            </div>
        );
    };

    const content = (
        <div className="w-72">
            <div className="mb-2 flex items-center gap-1.5">
                <Input
                    size="small"
                    allowClear
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={translate("skillMarket.searchPlaceholder")}
                    className="flex-1"
                />
                <Tooltip title={translate("skillMarket.importSkillMd")}>
                    <button
                        type="button"
                        onClick={() => {
                            setOpen(false);
                            setImportOpen(true);
                        }}
                        className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--studio-line)] px-2 text-[11px]! text-[var(--studio-ink)]! transition hover:border-[var(--studio-primary-line)]"
                    >
                        <FileUp className="size-3" />
                        <span>MD</span>
                    </button>
                </Tooltip>
            </div>
            {selectedSkills.length > 0 ? (
                <button
                    type="button"
                    onClick={() => onChange([])}
                    className="mb-1.5 flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1 text-[11px]! text-[var(--studio-muted)]! hover:bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]"
                >
                    <span>{translate("skillMarket.clearSkills")}</span>
                    <X className="size-3" />
                </button>
            ) : null}
            <div className="max-h-64 overflow-y-auto pr-0.5">
                {loading && !skillOptions.length ? (
                    <div className="px-2.5 py-4 text-center text-xs text-[var(--studio-muted)]">
                        加载中…
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="px-2.5 py-4 text-center text-xs text-[var(--studio-muted)]">
                        {translate("skillMarket.noSkillsAvailable")}
                    </div>
                ) : (
                    <>
                        {renderGroup(translate("skillMarket.workflowSlotLabel"), workflowSkills, false)}
                        {renderGroup(translate("skillMarket.ruleSlotLabel"), ruleSkills, true)}
                    </>
                )}
            </div>
        </div>
    );

    const activeCountBadge =
        selectedSkills.length > 0 ? (
            <span className="ml-0.5 rounded-full bg-[var(--studio-primary-soft)] px-1.5 py-0 text-[11px] font-medium text-[var(--studio-ink)]">
                {selectedSkills.length}
            </span>
        ) : null;

    const triggerButton =
        variant === "creation" ? (
            <span className="inline-flex">
                <Tooltip
                    open={open ? false : undefined}
                    title={
                        disabled
                            ? translate("generation.unavailableInChatMode")
                            : selectedSkills.length
                              ? selectedSkills.map((item) => item.name).join("、")
                              : translate("skillMarket.skillSelector")
                    }
                >
                    <Button
                        size="small"
                        className={`creation-composer-action ${compact ? "creation-composer-action-icon" : ""}`}
                        icon={<Sparkles className="size-3.5" />}
                        disabled={disabled}
                        aria-expanded={open}
                        aria-haspopup="dialog"
                        aria-label={label || translate("skillMarket.skillSelector")}
                    >
                        {compact ? null : (
                            <span className="creation-composer-action-label inline-flex items-center gap-1">
                                <span>{label || translate("skillMarket.skillSelector")}</span>
                                {activeCountBadge}
                            </span>
                        )}
                    </Button>
                </Tooltip>
            </span>
        ) : (
            <Tooltip
                open={open ? false : undefined}
                title={
                    selectedSkills.length
                        ? selectedSkills.map((item) => item.name).join("、")
                        : translate("skillMarket.skillSelector")
                }
            >
                <button
                    type="button"
                    disabled={disabled}
                    style={triggerStyle}
                    className={
                        triggerClassName ||
                        `inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 text-xs! transition-opacity hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-45 ${
                            selectedSkills.length > 0
                                ? "bg-[var(--studio-surface-hover)] text-[var(--studio-ink)]! opacity-100"
                                : "text-[var(--studio-muted)]! opacity-85"
                        }`
                    }
                    aria-label={label || translate("skillMarket.skillSelector")}
                >
                    <Sparkles className="size-3.5 shrink-0" />
                    {!compact ? <span className={labelClassName}>{label || translate("skillMarket.skillSelector")}</span> : null}
                    {activeCountBadge}
                </button>
            </Tooltip>
        );

    return (
        <>
            <Popover
                open={open}
                onOpenChange={(next) => {
                    if (!disabled) setOpen(next);
                }}
                trigger="click"
                placement={placement}
                arrow={false}
                autoAdjustOverflow
                getPopupContainer={() => document.body}
                destroyOnHidden
                styles={{
                    root: { filter: "none" },
                    container: {
                        padding: 10,
                        background: "var(--studio-surface)",
                        border: "1px solid var(--studio-line)",
                        borderRadius: 8,
                        boxShadow: "var(--studio-shadow)",
                    },
                }}
                content={content}
            >
                {triggerButton}
            </Popover>

            <SkillMarkdownImportModal
                open={importOpen}
                mode="save"
                defaultTargetType={defaultImportTargetType}
                onClose={() => setImportOpen(false)}
                onImported={(created) => {
                    onSkillCreated?.(created);
                    onChange(toggleStackedSkill(selectedSkills, created));
                    void onRefreshSkills?.();
                }}
            />
        </>
    );
}

export function AgentSkillChips({
    selectedSkills,
    onRemove,
    variant = "default",
}: {
    selectedSkills: SkillOption[];
    onRemove: (id: number) => void;
    variant?: "default" | "creation";
}) {
    if (!selectedSkills.length) return null;
    if (variant === "creation") {
        return (
            <>
                {selectedSkills.map((skill) => {
                    const isRule = skill.skillMode === "rule";
                    return (
                        <div key={`skill-${skill.id}`} className="creation-composer-chip" title={skill.description || skill.name}>
                            <GenerationStyleCover
                                style={skill}
                                className="size-5 shrink-0 overflow-hidden rounded-sm"
                                fallbackIcon={isRule ? <Layers className="size-3.5 text-[var(--studio-muted)]" /> : <Sparkles className="size-3.5 text-[var(--studio-muted)]" />}
                            />
                            <span className="min-w-0 max-w-32 truncate text-xs font-medium text-[var(--studio-muted)]">
                                {skill.name}
                            </span>
                            <button
                                type="button"
                                className="creation-composer-chip-remove"
                                onClick={() => onRemove(skill.id)}
                                aria-label={`移除技能 ${skill.name}`}
                            >
                                <X className="size-3.5" />
                            </button>
                        </div>
                    );
                })}
            </>
        );
    }
    return (
        <>
            {selectedSkills.map((skill) => {
                const isRule = skill.skillMode === "rule";
                return (
                    <span
                        key={skill.id}
                        className="inline-flex max-w-[180px] items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                        style={{
                            background: isRule
                                ? "color-mix(in srgb, #3b82f6 15%, transparent)"
                                : "color-mix(in srgb, #f59e0b 16%, transparent)",
                            color: isRule ? "#3b82f6" : "#f59e0b",
                        }}
                        title={skill.description || skill.name}
                    >
                        {isRule ? <Layers className="size-3 shrink-0" /> : <Sparkles className="size-3 shrink-0" />}
                        <span className="truncate">{skill.name}</span>
                        <button
                            type="button"
                            onClick={() => onRemove(skill.id)}
                            className="cursor-pointer opacity-75 hover:opacity-100"
                            aria-label={`移除技能 ${skill.name}`}
                        >
                            <X className="size-3" />
                        </button>
                    </span>
                );
            })}
        </>
    );
}
