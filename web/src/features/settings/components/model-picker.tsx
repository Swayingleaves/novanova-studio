"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AudioLines, Check, ChevronDown, ChevronRight, Clapperboard, Clock, Coins, Image as ImageIcon, Layers, Maximize2, Video, Zap } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { App } from "antd";

import { cn } from "@/shared/lib/utils";
import {
    modelOptionChannel,
    modelOptionLabel,
    modelOptionLabelWithRealName,
    modelOptionName,
    resolveModelRequestConfig,
    selectableModelsByCapability,
    sortModelOptions,
    useConfigStore,
    type AiConfig,
    type ModelCapability,
} from "@/features/settings/stores/use-config-store";
import {
    groupModelOptionsByBillingUnit,
    groupModelOptionsByChannel,
    groupModelOptionsByModelFamily,
    hasMultipleBillingUnits,
    resolveActiveBillingGroupId,
    resolveActiveChannelId,
    resolveActiveModelFamilyId,
    resolveModelOptionPrice,
    resolveModelOptionSpecs,
    resolveModelSuccessRateTone,
    type ModelBillingGroupId,
    type ModelOptionPriceBadge,
    type ModelOptionSpecs,
    type ModelPickerGroupMode,
    type ModelSuccessRateTone,
} from "@/features/settings/lib/model-picker-groups";
import type { ModelSuccessRateStats } from "@/services/api/server";

import { MODEL_ICON_MONOCHROME_KEYS, isMonochromeModelIcon, resolveModelIcon, resolveModelIconByKey } from "./model-icon";

const MODEL_PICKER_OPEN_EVENT = "model-picker-open";
const GROUP_HOVER_DELAY_MS = 150;
const MODEL_PICKER_GROUP_BY_STORAGE_KEY = "novanova:model-picker-group-by";

function readSavedGroupMode(): ModelPickerGroupMode {
    if (typeof window === "undefined") return "channel";
    try {
        const saved = window.localStorage.getItem(MODEL_PICKER_GROUP_BY_STORAGE_KEY);
        return saved === "model" || saved === "billing" ? saved : "channel";
    } catch {
        return "channel";
    }
}

function writeSavedGroupMode(mode: ModelPickerGroupMode) {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(MODEL_PICKER_GROUP_BY_STORAGE_KEY, mode);
    } catch {
        // 忽略隐私模式或禁用存储异常。
    }
}

const SUCCESS_RATE_DOT_CLASS: Record<ModelSuccessRateTone, string> = {
    green: "bg-emerald-500",
    yellow: "bg-amber-500",
    red: "bg-rose-500",
};

const SUCCESS_RATE_TEXT_CLASS: Record<ModelSuccessRateTone, string> = {
    green: "text-emerald-600 dark:text-emerald-400",
    yellow: "text-amber-600 dark:text-amber-400",
    red: "text-rose-600 dark:text-rose-400",
};

type ModelPickerProps = {
    config: AiConfig;
    value?: string;
    onChange: (model: string) => void;
    capability?: ModelCapability;
    className?: string;
    fullWidth?: boolean;
    placeholder?: string;
    onMissingConfig?: () => void;
    modelOptions?: string[];
    showRealName?: boolean;
    /** 是否在名称后附带渠道名，工具栏等空间紧张的位置传 false。 */
    showChannel?: boolean;
    /** 容器较窄时是否折叠为仅显示模型图标（依赖外层 `@container` 宽度响应）。 */
    collapseToIconWhenNarrow?: boolean;
};

export function ModelPicker({
    config,
    value,
    onChange,
    capability,
    className,
    fullWidth = false,
    placeholder = translate("settings.selectModel"),
    onMissingConfig,
    modelOptions,
    showRealName = false,
    showChannel = true,
    collapseToIconWhenNarrow = false,
}: ModelPickerProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const pickerId = useId();
    const [open, setOpen] = useState(false);
    const [groupMode, setGroupMode] = useState<ModelPickerGroupMode>(() => readSavedGroupMode());
    const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
    const groupHoverTimer = useRef<number | undefined>(undefined);
    const current = value || "";
    const options = useMemo(() => createModelOptions(config, capability, value, modelOptions), [capability, config, modelOptions, value, translate.locale]);
    const channelGroups = useMemo(
        () => groupModelOptionsByChannel(options, config, translate("settings.defaultChannel")),
        [config, options, translate],
    );
    const familyGroups = useMemo(
        () => groupModelOptionsByModelFamily(options, config, "其他"),
        [config, options],
    );
    const billingGroups = useMemo(
        () => groupModelOptionsByBillingUnit(options, config, capability, "其他"),
        [capability, config, options],
    );
    const showBillingGroupTab = useMemo(() => hasMultipleBillingUnits(billingGroups), [billingGroups]);
    // 列表只有单一计费方式时不展示「按计费」页签，回退到按渠道显示但保留用户偏好。
    const effectiveGroupMode: ModelPickerGroupMode = groupMode === "billing" && !showBillingGroupTab ? "channel" : groupMode;
    const leftGroups = useMemo(
        () =>
            effectiveGroupMode === "model"
                ? familyGroups.map((group) => ({
                      id: group.familyId,
                      label: group.familyName,
                      count: group.models.length,
                      models: group.models,
                      iconPath: group.iconPath,
                      monochrome: group.monochrome,
                      billingId: undefined as ModelBillingGroupId | undefined,
                  }))
                : effectiveGroupMode === "billing"
                  ? billingGroups.map((group) => ({
                        id: group.billingId,
                        label: group.billingName,
                        count: group.models.length,
                        models: group.models,
                        iconPath: "",
                        monochrome: false,
                        billingId: group.billingId,
                    }))
                  : channelGroups.map((group) => ({
                        id: group.channelId,
                        label: group.channelName,
                        count: group.models.length,
                        models: group.models,
                        iconPath: "",
                        monochrome: false,
                        billingId: undefined as ModelBillingGroupId | undefined,
                    })),
        [billingGroups, channelGroups, effectiveGroupMode, familyGroups],
    );
    const activeGroupId =
        effectiveGroupMode === "model"
            ? resolveActiveModelFamilyId(familyGroups, current, hoveredGroupId)
            : effectiveGroupMode === "billing"
              ? resolveActiveBillingGroupId(billingGroups, current, hoveredGroupId)
              : resolveActiveChannelId(channelGroups, current, hoveredGroupId);
    const activeGroup = leftGroups.find((group) => group.id === activeGroupId) || leftGroups[0];

    const triggerLabel = (model: string) => {
        if (!showChannel) return config.modelDisplayNames?.[model.trim()] || modelOptionName(model);
        return showRealName ? modelOptionLabelWithRealName(config, model) : modelOptionLabel(config, model);
    };

    const itemLabel = (model: string) => {
        const trimmed = model.trim();
        if (showRealName) return modelOptionLabelWithRealName(config, trimmed, false);
        return config.modelDisplayNames?.[trimmed] || modelOptionName(trimmed);
    };

    useEffect(() => {
        const closeWhenOtherPickerOpens = (event: Event) => {
            const activePickerId = event instanceof CustomEvent ? event.detail : "";
            if (activePickerId !== pickerId) setOpen(false);
        };
        window.addEventListener(MODEL_PICKER_OPEN_EVENT, closeWhenOtherPickerOpens);
        return () => window.removeEventListener(MODEL_PICKER_OPEN_EVENT, closeWhenOtherPickerOpens);
    }, [pickerId]);

    const cancelGroupHover = () => window.clearTimeout(groupHoverTimer.current);

    useEffect(() => cancelGroupHover, [open, effectiveGroupMode]);

    // 移向右侧列表时可能斜穿其他分组，只有在目标分组停留后才切换。
    const scheduleGroupHover = (groupId: string) => {
        cancelGroupHover();
        if (groupId !== activeGroupId) {
            groupHoverTimer.current = window.setTimeout(() => setHoveredGroupId(groupId), GROUP_HOVER_DELAY_MS);
        }
    };

    const handleOpenChange = (nextOpen: boolean) => {
        if (nextOpen && !options.length) {
            if (onMissingConfig) onMissingConfig();
            else message.warning(translate("settings.contactAdministratorForModel"));
            return;
        }
        if (nextOpen) {
            setGroupMode(readSavedGroupMode());
            setHoveredGroupId(null);
            window.dispatchEvent(new CustomEvent(MODEL_PICKER_OPEN_EVENT, { detail: pickerId }));
            void useConfigStore.getState().refreshModelSuccessRates();
        }
        setOpen(nextOpen);
    };

    const switchGroupMode = (nextMode: ModelPickerGroupMode) => {
        if (nextMode === groupMode) return;
        setGroupMode(nextMode);
        setHoveredGroupId(null);
        writeSavedGroupMode(nextMode);
    };

    const selectModel = (model: string) => {
        onChange(model);
        setOpen(false);
    };

    return (
        <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
            <PopoverPrimitive.Trigger asChild>
                <button
                    type="button"
                    data-state={open ? "open" : "closed"}
                    className={cn(
                        "canvas-composer-model-picker flex h-8 w-fit max-w-full cursor-pointer items-center justify-between gap-2 rounded-full border border-input bg-transparent px-3 text-sm! font-normal text-foreground! shadow-sm transition-colors outline-none select-none",
                        fullWidth
                            ? "w-full min-w-0 justify-start"
                            : collapseToIconWhenNarrow
                              ? "size-7 min-w-0! shrink-0 justify-center gap-0 px-0 @[460px]:w-auto @[460px]:max-w-[168px] @[460px]:justify-start @[460px]:gap-1.5 @[460px]:px-2.5"
                              : "min-w-[9rem] justify-start",
                        "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20",
                        "data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/20",
                        className,
                    )}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    aria-label={current ? triggerLabel(current) : placeholder}
                    title={current ? triggerLabel(current) : placeholder}
                >
                    <ModelIcon config={config} model={current} />
                    <span className={cn("canvas-model-picker-text min-w-0 flex-1 truncate text-left", collapseToIconWhenNarrow && "hidden @[460px]:inline")}>{current ? triggerLabel(current) : placeholder}</span>
                    {current ? <ModelSuccessRateIndicator stats={config.modelSuccessRateStats?.[current.trim()]} compact className={collapseToIconWhenNarrow ? "hidden @[460px]:inline-flex" : undefined} /> : null}
                    <ChevronDown className={cn("pointer-events-none size-4 shrink-0 text-muted-foreground", collapseToIconWhenNarrow && "hidden @[460px]:block")} />
                </button>
            </PopoverPrimitive.Trigger>
            {open ? (
                <PopoverPrimitive.Portal>
                    <PopoverPrimitive.Content
                        data-canvas-no-zoom
                        data-model-picker-content
                        align="start"
                        side="bottom"
                        sideOffset={6}
                        collisionPadding={12}
                        className="z-[1200] w-[680px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-border/70 bg-popover text-popover-foreground shadow-xl outline-none"
                        onPointerDown={(event) => event.stopPropagation()}
                        onMouseDown={(event) => event.stopPropagation()}
                        onWheel={(event) => event.stopPropagation()}
                    >
                        {leftGroups.length ? (
                            <div className="flex h-[min(480px,70dvh,var(--radix-popover-content-available-height))] flex-col">
                                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
                                    <span className="text-xs text-muted-foreground">
                                        {effectiveGroupMode === "model"
                                            ? "按模型系列聚合 · 选择渠道"
                                            : effectiveGroupMode === "billing"
                                              ? "按计费方式聚合 · 选择模型"
                                              : "按渠道聚合 · 选择模型"}
                                    </span>
                                    <div className="inline-flex shrink-0 items-center rounded-md border border-border/60 bg-muted/40 p-0.5" role="group" aria-label="分组维度">
                                        {(
                                            [
                                                { mode: "channel", label: "按渠道" },
                                                { mode: "model", label: "按模型" },
                                                ...(showBillingGroupTab ? [{ mode: "billing", label: "按计费" }] : []),
                                            ] as ReadonlyArray<{ mode: ModelPickerGroupMode; label: string }>
                                        ).map((tab) => {
                                            const active = effectiveGroupMode === tab.mode;
                                            return (
                                                <button
                                                    key={tab.mode}
                                                    type="button"
                                                    aria-pressed={active}
                                                    className={cn(
                                                        "cursor-pointer rounded px-2 py-0.5 text-xs! leading-4 transition-colors",
                                                        active
                                                            ? "bg-accent font-medium text-accent-foreground! shadow-xs"
                                                            : "text-muted-foreground! hover:text-foreground!",
                                                    )}
                                                    onClick={() => switchGroupMode(tab.mode)}
                                                >
                                                    {tab.label}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                                <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
                                    <div
                                        className="flex max-h-24 shrink-0 flex-wrap gap-1 overflow-y-auto border-b border-border/60 p-1.5 sm:block sm:max-h-none sm:w-40 sm:border-r sm:border-b-0"
                                        role="listbox"
                                        aria-label={
                                            effectiveGroupMode === "model"
                                                ? "model-families"
                                                : effectiveGroupMode === "billing"
                                                  ? "billing-units"
                                                  : "channels"
                                        }
                                    >
                                        {leftGroups.map((group) => {
                                            const active = group.id === activeGroup?.id;
                                            const containsSelected = Boolean(current && group.models.includes(current));
                                            return (
                                                <button
                                                    key={group.id}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={active}
                                                    title={group.label}
                                                    className={cn(
                                                        "flex max-w-full cursor-pointer items-center justify-between gap-1 rounded-lg px-1.5 py-2 text-left text-sm! font-medium transition-colors sm:w-full",
                                                        active
                                                            ? "bg-accent text-accent-foreground!"
                                                            : "text-popover-foreground! hover:bg-accent/60",
                                                    )}
                                                    onPointerEnter={(event) => {
                                                        if (event.pointerType === "mouse") scheduleGroupHover(group.id);
                                                    }}
                                                    onPointerLeave={cancelGroupHover}
                                                    onClick={() => {
                                                        cancelGroupHover();
                                                        setHoveredGroupId(group.id);
                                                    }}
                                                >
                                                    <span className="flex min-w-0 items-center gap-1">
                                                        {containsSelected ? <span className="size-1.5 shrink-0 rounded-full bg-[var(--studio-primary)]" /> : null}
                                                        {effectiveGroupMode === "model" ? (
                                                            <span className={cn("model-picker-icon flex size-4 shrink-0 items-center justify-center rounded", group.monochrome && "model-picker-icon-monochrome")}>
                                                                {group.iconPath ? (
                                                                    <img src={group.iconPath} alt="" className={cn("size-3.5 rounded-[2px]", group.iconPath === "/icons/qwen.svg" && "model-icon-qwen")} />
                                                                ) : (
                                                                    <Clapperboard className="size-3.5 opacity-70" />
                                                                )}
                                                            </span>
                                                        ) : effectiveGroupMode === "billing" && group.billingId && group.billingId !== "other" ? (
                                                            <span className="flex size-4 shrink-0 items-center justify-center opacity-75">
                                                                {group.billingId === "second" ? (
                                                                    <Clock className="size-3.5" aria-hidden="true" />
                                                                ) : group.billingId === "token" ? (
                                                                    <Coins className="size-3.5" aria-hidden="true" />
                                                                ) : (
                                                                    <Layers className="size-3.5" aria-hidden="true" />
                                                                )}
                                                            </span>
                                                        ) : null}
                                                        <span className="wrap-anywhere">{group.label}</span>
                                                    </span>
                                                    <span className="flex shrink-0 items-center gap-1 text-xs! text-muted-foreground!">
                                                        <span>{group.count}</span>
                                                        <ChevronRight className="hidden size-3.5 opacity-70 sm:block" />
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div key={activeGroupId} className="min-w-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label="models">
                                        {activeGroup?.models.map((model) => {
                                            const selected = model === current;
                                            const description = config.modelDescriptions?.[model.trim()];
                                            const price = resolveModelOptionPrice(config, model, capability);
                                            const specs = resolveModelOptionSpecs(config, model, capability);
                                            const channelName =
                                                effectiveGroupMode === "model" || effectiveGroupMode === "billing"
                                                    ? modelOptionChannel(config, model)?.name?.trim() || translate("settings.defaultChannel")
                                                    : "";
                                            const modelText = itemLabel(model);
                                            return (
                                                <button
                                                    key={model}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={selected}
                                                    className={cn(
                                                        "flex w-full cursor-pointer flex-col rounded-lg px-2.5 py-2 text-left transition-colors",
                                                        selected
                                                            ? "bg-accent text-accent-foreground!"
                                                            : "text-popover-foreground! hover:bg-accent/60",
                                                    )}
                                                    onClick={() => selectModel(model)}
                                                >
                                                    <span className="flex w-full items-start gap-2">
                                                        <ModelIcon config={config} model={model} />
                                                        <span className="min-w-0 flex-1 text-sm! font-medium wrap-anywhere" title={channelName || modelText}>
                                                            {channelName || modelText}
                                                        </span>
                                                        {selected ? <Check className="mt-0.5 size-4 shrink-0 text-[var(--studio-primary)]" /> : null}
                                                    </span>
                                                    {channelName ? (
                                                        <span className="mt-0.5 pl-7 text-sm! wrap-anywhere" title={modelText}>
                                                            {modelText}
                                                        </span>
                                                    ) : null}
                                                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-7 empty:hidden">
                                                        {price ? <ModelPriceBadge price={price} /> : null}
                                                        <ModelSuccessRateIndicator stats={config.modelSuccessRateStats?.[model.trim()]} />
                                                    </span>
                                                    {specs ? <ModelSpecsBadges specs={specs} /> : null}
                                                    {description ? (
                                                        <span
                                                            className="mt-1 line-clamp-2 pl-7 text-xs! leading-4 break-words text-muted-foreground!"
                                                            title={description}
                                                        >
                                                            {description}
                                                        </span>
                                                    ) : null}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="px-3 py-4 text-center text-sm text-muted-foreground">
                                {translate("settings.contactAdministratorForModel")}
                            </div>
                        )}
                    </PopoverPrimitive.Content>
                </PopoverPrimitive.Portal>
            ) : null}
        </PopoverPrimitive.Root>
    );
}

function createModelOptions(config: AiConfig, capability: ModelCapability | undefined, value: string | undefined, modelOptions?: string[]) {
    const retainedLocalValue = config.channelMode === "local" && !capability ? [value] : [];
    const configured = selectableModelsByCapability(config, capability);
    const filtered = modelOptions ? configured.filter((model) => modelOptions.includes(model)) : configured;
    return sortModelOptions([...retainedLocalValue, ...filtered].filter(isFilledText), config);
}

function isFilledText(value: string | undefined): value is string {
    return Boolean(value?.trim());
}

/** 模型价格胶囊标签，清晰展示按次/按秒单价或区间价。 */
function ModelPriceBadge({ price }: { price: ModelOptionPriceBadge }) {
    return (
        <span
            title={price.title}
            className={cn(
                "inline-flex max-w-full items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px]! font-medium leading-none tabular-nums wrap-anywhere",
                price.isFree
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]",
            )}
        >
            {!price.isFree ? <Zap className="size-2.5 shrink-0 fill-current" strokeWidth={2.4} aria-hidden="true" /> : null}
            <span>{price.label}</span>
        </span>
    );
}

/** 模型最近调用成功率指示灯与百分比展示，无调用记录时不渲染。 */
function ModelSuccessRateIndicator({ stats, compact = false, className }: { stats?: ModelSuccessRateStats; compact?: boolean; className?: string }) {
    const translate = useTranslation();
    if (!stats || stats.totalCount <= 0) return null;
    const rate = Math.max(0, Math.min(100, Math.round(stats.successRate)));
    const tone = resolveModelSuccessRateTone(rate);
    const tooltip = translate("settings.modelSuccessRateTooltip", {
        days: stats.windowDays,
        rate,
        succeeded: stats.succeededCount,
        total: stats.totalCount,
    });
    return (
        <span
            title={tooltip}
            aria-label={tooltip}
            className={cn(
                "inline-flex shrink-0 items-center gap-1 text-xs! font-medium tabular-nums",
                SUCCESS_RATE_TEXT_CLASS[tone],
                className,
            )}
        >
            <span className={cn("size-2 shrink-0 rounded-full", SUCCESS_RATE_DOT_CLASS[tone])} aria-hidden="true" />
            {compact ? <span className="hidden sm:inline">{rate}%</span> : <span>{rate}%</span>}
        </span>
    );
}

/** 展示模型规格标签：文本模型展示上下文窗口与阶梯价提示，视频模型展示最大时长及媒体输入上限。 */
function ModelSpecsBadges({ specs }: { specs: ModelOptionSpecs }) {
    const items: Array<{ key: string; icon: React.ReactNode; label: string; active: boolean }> =
        specs.contextWindowLabel || specs.inputTierHint
            ? [
                ...(specs.contextWindowLabel
                    ? [{ key: "context", icon: <Maximize2 className="size-3 shrink-0" aria-hidden="true" />, label: specs.contextWindowLabel, active: true }]
                    : []),
                ...(specs.inputTierHint
                    ? [{ key: "tier", icon: <Layers className="size-3 shrink-0" aria-hidden="true" />, label: specs.inputTierHint, active: true }]
                    : []),
            ]
            : [
                ...(specs.maxDurationLabel
                    ? [{ key: "duration", icon: <Clock className="size-3 shrink-0" aria-hidden="true" />, label: specs.maxDurationLabel, active: true }]
                    : []),
                { key: "image", icon: <ImageIcon className="size-3 shrink-0" aria-hidden="true" />, label: `图 ${specs.maxImageCount}`, active: specs.maxImageCount > 0 },
                { key: "video", icon: <Video className="size-3 shrink-0" aria-hidden="true" />, label: `视频 ${specs.maxVideoCount}`, active: specs.maxVideoCount > 0 },
                { key: "audio", icon: <AudioLines className="size-3 shrink-0" aria-hidden="true" />, label: `音频 ${specs.maxAudioCount}`, active: specs.maxAudioCount > 0 },
            ];
    return (
        <span className="mt-1 flex flex-wrap items-center gap-1 pl-7">
            {items.map((item) => (
                <span
                    key={item.key}
                    className={cn(
                        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]! leading-3.5 tabular-nums",
                        item.active
                            ? "bg-muted/80 text-muted-foreground!"
                            : "bg-muted/40 text-muted-foreground/55!",
                    )}
                >
                    {item.icon}
                    <span>{item.label}</span>
                </span>
            ))}
        </span>
    );
}

/** 模型图标：优先使用管理端配置的图标，其次按模型名和接口格式自动匹配。 */
export function ModelIcon({ config, model }: { config: AiConfig; model: string }) {
    const modelName = model ? modelOptionName(model) : "";
    const apiFormat = model ? resolveModelRequestConfig(config, model).apiFormat : undefined;
    const configuredKey = model ? config.modelIcons?.[model] : undefined;
    const icon = configuredKey ? resolveModelIconByKey(configuredKey) : model ? resolveModelIcon(modelName, apiFormat) : "";
    const monochrome = configuredKey ? MODEL_ICON_MONOCHROME_KEYS.has(configuredKey) : model ? isMonochromeModelIcon(modelName, apiFormat) : false;
    const qwenIcon = icon === "/icons/qwen.svg";

    return (
        <span className={cn("model-picker-icon flex size-5 shrink-0 items-center justify-center rounded-md", monochrome && "model-picker-icon-monochrome", qwenIcon && "model-icon-qwen")}>
            {icon ? <img src={icon} alt="" className={cn("size-4 rounded-[3px]", qwenIcon && "model-icon-qwen")} /> : <Clapperboard className="size-4 opacity-70" />}
        </span>
    );
}
