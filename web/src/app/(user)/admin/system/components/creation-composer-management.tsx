"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Alert, App, Button, Segmented, Skeleton, Tooltip } from "antd";
import {
    ArrowUp,
    BookOpen,
    Bot,
    FolderPlus,
    Lock,
    Maximize2,
    Palette,
    Plus,
    RotateCcw,
    SlidersHorizontal,
    Sparkles,
    Upload,
    X,
} from "lucide-react";

import {
    creationComposerConfigSignature,
    defaultCreationComposerConfigMap,
    defaultCreationComposerModuleConfig,
    isComposerComponentEnabled,
    LEFT_COMPOSER_COMPONENT_KEYS,
    mergeCreationComposerConfigs,
    toSaveCreationComposerConfigInput,
} from "@/features/generation/lib/creation-composer-config";
import type { CreationMode } from "@/features/generation/lib/creation-mode-preference";
import { useCreationComposerConfigStore } from "@/features/generation/stores/use-creation-composer-config-store";
import {
    listCreationComposerConfigs,
    saveCreationComposerConfig,
    type CreationComposerComponentKey,
    type CreationComposerModuleConfig,
    type CreationComposerModuleKey,
} from "@/services/api/creation-composer-config";
import { cn } from "@/shared/lib/utils";

type ConfigMap = Record<CreationComposerModuleKey, CreationComposerModuleConfig>;

type ModuleMeta = {
    key: CreationComposerModuleKey;
    label: string;
    agentLabel: string;
    placeholder: string;
    modelLabel: string;
    settingsLabel: string;
    uploadLabel: string;
    description: string;
};

const MODULE_OPTIONS: readonly ModuleMeta[] = [
    {
        key: "image",
        label: "图片",
        agentLabel: "Image Agent",
        placeholder: "描述画面主体、风格、构图、光线和用途...",
        modelLabel: "gpt-image-2...",
        settingsLabel: "1:1 · 标准 · 2K",
        uploadLabel: "参考图",
        description: "控制图片生成页（/image）底部 AI 对话框的组件显隐、左侧工具栏排序及隐藏模式切换后的默认模式。",
    },
    {
        key: "video",
        label: "视频",
        agentLabel: "Video Agent",
        placeholder: "描述镜头运动、主体动作、氛围与视觉风格...",
        modelLabel: "veo-3...",
        settingsLabel: "16:9 · 720p · 5s",
        uploadLabel: "参考素材",
        description: "控制视频生成页（/video）底部 AI 对话框的配置；首尾帧模式仍会自动替换为首尾帧上传槽位。",
    },
    {
        key: "homepage",
        label: "首页",
        agentLabel: "Image Agent",
        placeholder: "描述你的画面或视频创意...",
        modelLabel: "gpt-image-2...",
        settingsLabel: "1:1 · 标准 · 2K",
        uploadLabel: "参考图/素材",
        description: "控制首页创作入口 AI 对话框的配置；切换图片/视频创作类型时共享该模块规则。",
    },
];

const LEFT_KEY_SET = new Set<string>(LEFT_COMPOSER_COMPONENT_KEYS);

const COMPONENT_META: Record<
    CreationComposerComponentKey,
    { label: string; icon: ReactNode; area: "left" | "right" }
> = {
    style: { label: "风格", icon: <Palette className="size-3.5" />, area: "left" },
    skill: { label: "技能包", icon: <Sparkles className="size-3.5" />, area: "left" },
    upload: { label: "参考图", icon: <Upload className="size-3.5" />, area: "left" },
    "prompt-library": { label: "提示词库", icon: <BookOpen className="size-3.5" />, area: "left" },
    assets: { label: "资产库", icon: <FolderPlus className="size-3.5" />, area: "left" },
    mode: { label: "Agent / Chat 切换", icon: <SlidersHorizontal className="size-3.5" />, area: "right" },
    "optimize-prompt": { label: "AI 优化提示词", icon: <Sparkles className="size-3.5" />, area: "right" },
};

/**
 * 平台管理员可视化 AI 对话框配置组件。
 * 支持按图片 / 视频 / 首页独立配置组件显隐、左侧工具栏拖拽排序及隐藏模式切换后的默认锁定模式。
 */
export function CreationComposerManagement() {
    const { message } = App.useApp();
    const [activeModule, setActiveModule] = useState<CreationComposerModuleKey>("image");
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [baselines, setBaselines] = useState<ConfigMap>(() => defaultCreationComposerConfigMap());
    const [drafts, setDrafts] = useState<ConfigMap>(() => defaultCreationComposerConfigMap());
    const [draggingKey, setDraggingKey] = useState<CreationComposerComponentKey | null>(null);
    const [dropTargetKey, setDropTargetKey] = useState<CreationComposerComponentKey | null>(null);

    const loadConfigs = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const list = await listCreationComposerConfigs();
            const merged = mergeCreationComposerConfigs(list);
            setBaselines(merged);
            setDrafts(merged);
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : "加载 AI 对话框配置失败");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadConfigs();
    }, [loadConfigs]);

    const currentMeta = MODULE_OPTIONS.find((item) => item.key === activeModule) ?? MODULE_OPTIONS[0];
    const currentDraft = drafts[activeModule];
    const currentBaseline = baselines[activeModule];
    const dirty =
        creationComposerConfigSignature(currentDraft) !== creationComposerConfigSignature(currentBaseline);
    const isDefault =
        creationComposerConfigSignature(currentDraft) ===
        creationComposerConfigSignature(defaultCreationComposerModuleConfig(activeModule));

    const updateCurrentDraft = (updater: (current: CreationComposerModuleConfig) => CreationComposerModuleConfig) => {
        setDrafts((prev) => ({
            ...prev,
            [activeModule]: updater(prev[activeModule]),
        }));
    };

    const setComponentEnabled = (componentKey: CreationComposerComponentKey, enabled: boolean) => {
        updateCurrentDraft((current) => ({
            ...current,
            items: current.items.map((item) =>
                item.componentKey === componentKey ? { ...item, enabled } : item,
            ),
        }));
    };

    const setDefaultCreationMode = (nextMode: CreationMode) => {
        updateCurrentDraft((current) => ({
            ...current,
            defaultCreationMode: nextMode,
        }));
    };

    const reorderLeftItems = (fromKey: CreationComposerComponentKey, targetKey: CreationComposerComponentKey) => {
        if (fromKey === targetKey || !LEFT_KEY_SET.has(fromKey) || !LEFT_KEY_SET.has(targetKey)) return;
        updateCurrentDraft((current) => {
            const left = current.items.filter((item) => LEFT_KEY_SET.has(item.componentKey));
            const right = current.items.filter((item) => !LEFT_KEY_SET.has(item.componentKey));
            const fromIndex = left.findIndex((item) => item.componentKey === fromKey);
            const toIndex = left.findIndex((item) => item.componentKey === targetKey);
            if (fromIndex < 0 || toIndex < 0) return current;
            const nextLeft = [...left];
            const [moved] = nextLeft.splice(fromIndex, 1);
            nextLeft.splice(toIndex, 0, moved);
            const merged = [...nextLeft, ...right].map((item, index) => ({
                ...item,
                sortOrder: index,
            }));
            return { ...current, items: merged };
        });
    };

    const resetCurrentModule = () => {
        updateCurrentDraft(() => defaultCreationComposerModuleConfig(activeModule));
    };

    const handleSaveCurrentModule = async () => {
        setSaving(true);
        try {
            const saved = await saveCreationComposerConfig(toSaveCreationComposerConfigInput(currentDraft));
            const normalized = mergeCreationComposerConfigs([saved])[activeModule];
            setBaselines((prev) => ({ ...prev, [activeModule]: normalized }));
            setDrafts((prev) => ({ ...prev, [activeModule]: normalized }));
            useCreationComposerConfigStore.getState().setModuleConfig(normalized);
            message.success(`已保存「${currentMeta.label}」AI 对话框配置`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存 AI 对话框配置失败");
        } finally {
            setSaving(false);
        }
    };

    const modeEnabled = isComposerComponentEnabled(currentDraft, "mode");
    const optimizeEnabled = isComposerComponentEnabled(currentDraft, "optimize-prompt");
    const leftItems = currentDraft.items.filter((item) => LEFT_KEY_SET.has(item.componentKey));
    const hiddenItems = currentDraft.items.filter((item) => !item.enabled);
    const lockedToChat = !modeEnabled && currentDraft.defaultCreationMode === "chat";

    const componentLabel = (key: CreationComposerComponentKey) =>
        key === "upload" ? currentMeta.uploadLabel : COMPONENT_META[key].label;

    return (
        <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Segmented
                    value={activeModule}
                    onChange={(value) => {
                        setDraggingKey(null);
                        setDropTargetKey(null);
                        setActiveModule(value as CreationComposerModuleKey);
                    }}
                    options={MODULE_OPTIONS.map((mod) => {
                        const modDirty =
                            creationComposerConfigSignature(drafts[mod.key]) !==
                            creationComposerConfigSignature(baselines[mod.key]);
                        return {
                            value: mod.key,
                            label: (
                                <span className="inline-flex items-center gap-1.5 px-1">
                                    <span>{mod.label}</span>
                                    {modDirty ? (
                                        <span
                                            className="size-1.5 rounded-full bg-[var(--studio-action)]"
                                            aria-label="有未保存修改"
                                        />
                                    ) : null}
                                </span>
                            ),
                        };
                    })}
                />
                <div className="flex shrink-0 gap-2">
                    <Button
                        icon={<RotateCcw className="size-3.5" />}
                        disabled={loading || saving || isDefault}
                        onClick={resetCurrentModule}
                    >
                        恢复默认
                    </Button>
                    <Button
                        type="primary"
                        disabled={loading || !dirty || saving}
                        loading={saving}
                        onClick={() => void handleSaveCurrentModule()}
                    >
                        保存
                    </Button>
                </div>
            </div>

            <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2.5 text-xs leading-5 text-[var(--studio-muted)]">
                <strong className="mr-1.5 text-[var(--studio-ink)]">{currentMeta.label}模块：</strong>
                {currentMeta.description}
                <span className="ml-1">
                    鼠标悬停已显示组件右上角点 × 隐藏，左侧 5 个组件支持直接拖拽调整顺序，点击虚线 + 或下方托盘可恢复显示。
                </span>
            </div>

            {loading ? (
                <div className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-6">
                    <Skeleton active paragraph={{ rows: 4 }} />
                </div>
            ) : loadError ? (
                <Alert
                    type="error"
                    showIcon
                    title="加载 AI 对话框配置失败"
                    description={loadError}
                    action={
                        <Button size="small" onClick={() => void loadConfigs()}>
                            重新加载
                        </Button>
                    }
                />
            ) : (
                <>
                    <div className="overflow-x-auto rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 sm:p-5">
                        <div className="creation-composer-tray mx-auto w-full min-w-[920px] max-w-6xl px-3 py-3 sm:px-4">
                            <div className="creation-composer-head">
                                <span className="inline-flex min-w-0 items-center gap-2">
                                    <span className="inline-flex shrink-0 items-center gap-1.5">
                                        <span className="inline-flex shrink-0 items-center gap-1" aria-hidden="true">
                                            <Bot className="size-3.5" strokeWidth={1.6} />
                                            <span className="size-1.5 rounded-full bg-[var(--studio-action)] shadow-[0_0_0_3px_var(--studio-primary-soft)]" />
                                        </span>
                                        <span className="truncate">{currentMeta.agentLabel}</span>
                                    </span>
                                    {activeModule === "homepage" ? (
                                        <span className="inline-flex items-center rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">
                                            图片 / 视频
                                        </span>
                                    ) : null}
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-2">
                                    <span>共 0 字</span>
                                    <Tooltip title="固定显示（不可隐藏）">
                                        <span className="inline-flex size-6 items-center justify-center rounded text-[var(--studio-muted)] opacity-60">
                                            <Maximize2 className="size-3.5" aria-hidden="true" />
                                        </span>
                                    </Tooltip>
                                </span>
                            </div>

                            <div className="min-h-[84px] py-2 text-sm text-[var(--studio-faint)] select-none">
                                {currentMeta.placeholder}
                            </div>

                            <div className="creation-composer-toolbar mt-3 flex flex-nowrap items-center justify-between gap-2 overflow-visible pt-3.5! pb-2.5!">
                                <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-visible">
                                    {leftItems.map((item) => {
                                        const key = item.componentKey;
                                        const label = componentLabel(key);
                                        const disabledByChatLock =
                                            lockedToChat && (key === "style" || key === "skill");
                                        const isDragging = draggingKey === key;
                                        const isDropTarget = dropTargetKey === key && draggingKey !== key;

                                        return (
                                            <div
                                                key={key}
                                                draggable={!saving}
                                                onDragStart={(event) => {
                                                    setDraggingKey(key);
                                                    event.dataTransfer.effectAllowed = "move";
                                                    event.dataTransfer.setData("text/plain", key);
                                                }}
                                                onDragOver={(event) => {
                                                    if (!draggingKey || draggingKey === key) return;
                                                    event.preventDefault();
                                                    setDropTargetKey(key);
                                                }}
                                                onDragLeave={(event) => {
                                                    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                                                    setDropTargetKey((prev) => (prev === key ? null : prev));
                                                }}
                                                onDrop={(event) => {
                                                    event.preventDefault();
                                                    if (draggingKey) reorderLeftItems(draggingKey, key);
                                                    setDraggingKey(null);
                                                    setDropTargetKey(null);
                                                }}
                                                onDragEnd={() => {
                                                    setDraggingKey(null);
                                                    setDropTargetKey(null);
                                                }}
                                                className={cn(
                                                    "group/item relative inline-flex shrink-0 rounded-md transition",
                                                    isDragging && "opacity-45",
                                                    isDropTarget && "ring-2 ring-[var(--studio-action)] ring-offset-1 ring-offset-[var(--studio-panel)]",
                                                )}
                                            >
                                                {item.enabled ? (
                                                    <>
                                                        <Tooltip
                                                            title={
                                                                disabledByChatLock
                                                                    ? "已锁定为 Chat 模式，用户端该项将被禁用；可拖拽排序或点右上角 × 隐藏"
                                                                    : "可拖拽调整顺序，悬停点右上角 × 隐藏"
                                                            }
                                                        >
                                                            <div
                                                                className={cn(
                                                                    "inline-flex h-8 cursor-grab items-center gap-1.5 whitespace-nowrap rounded-md border border-transparent px-2 text-xs text-[var(--studio-text)] transition hover:border-[var(--studio-line)] hover:bg-[var(--studio-surface-hover)] active:cursor-grabbing",
                                                                    disabledByChatLock && "opacity-55",
                                                                )}
                                                            >
                                                                {COMPONENT_META[key].icon}
                                                                <span>{label}</span>
                                                            </div>
                                                        </Tooltip>
                                                        <button
                                                            type="button"
                                                            aria-label={`隐藏${label}`}
                                                            title={`隐藏${label}`}
                                                            disabled={saving}
                                                            onClick={() => setComponentEnabled(key, false)}
                                                            className="absolute -right-1 -top-2 z-20 inline-flex size-4 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] text-[10px]! text-[var(--studio-ink)]! opacity-0 shadow-sm transition hover:border-red-500/60 hover:bg-red-500 hover:text-white! focus-visible:opacity-100 group-hover/item:opacity-100"
                                                        >
                                                            <X className="size-2.5" strokeWidth={2.5} />
                                                        </button>
                                                    </>
                                                ) : (
                                                    <Tooltip title={`点击恢复显示「${label}」（也可拖拽调整位置）`}>
                                                        <button
                                                            type="button"
                                                            disabled={saving}
                                                            onClick={() => setComponentEnabled(key, true)}
                                                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] px-2 text-xs! text-[var(--studio-muted)]! opacity-70 transition hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]! hover:opacity-100"
                                                        >
                                                            <Plus className="size-3" />
                                                            <span>{label}</span>
                                                        </button>
                                                    </Tooltip>
                                                )}
                                            </div>
                                        );
                                    })}

                                    <Tooltip title="模型选择器（固定显示，不可隐藏或排序）">
                                        <span className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-2 text-xs text-[var(--studio-muted)] opacity-85 select-none">
                                            <Lock className="size-3 shrink-0 text-[var(--studio-faint)]" />
                                            <span>{currentMeta.modelLabel}</span>
                                        </span>
                                    </Tooltip>

                                    <Tooltip title="更多设置（固定显示，不可隐藏或排序）">
                                        <span className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-2 text-xs text-[var(--studio-muted)] opacity-85 select-none">
                                            <Lock className="size-3 shrink-0 text-[var(--studio-faint)]" />
                                            <span>{currentMeta.settingsLabel}</span>
                                        </span>
                                    </Tooltip>
                                </div>

                                <div className="flex shrink-0 items-center gap-2">
                                    <div className="group/item relative inline-flex">
                                        {modeEnabled ? (
                                            <>
                                                <span className="inline-flex h-9 items-center">
                                                    <Segmented
                                                        className="creation-composer-mode pointer-events-none"
                                                        value="agent"
                                                        options={[
                                                            { label: "Agent", value: "agent" },
                                                            { label: "Chat", value: "chat" },
                                                        ]}
                                                    />
                                                </span>
                                                <button
                                                    type="button"
                                                    aria-label="隐藏 Agent / Chat 切换"
                                                    title="隐藏 Agent / Chat 切换"
                                                    disabled={saving}
                                                    onClick={() => setComponentEnabled("mode", false)}
                                                    className="absolute -right-1 -top-2 z-20 inline-flex size-4 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] text-[10px]! text-[var(--studio-ink)]! opacity-0 shadow-sm transition hover:border-red-500/60 hover:bg-red-500 hover:text-white! focus-visible:opacity-100 group-hover/item:opacity-100"
                                                >
                                                    <X className="size-2.5" strokeWidth={2.5} />
                                                </button>
                                            </>
                                        ) : (
                                            <Tooltip title="点击恢复显示「Agent / Chat 切换」">
                                                <button
                                                    type="button"
                                                    disabled={saving}
                                                    onClick={() => setComponentEnabled("mode", true)}
                                                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] px-2 text-xs! text-[var(--studio-muted)]! opacity-75 transition hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]! hover:opacity-100"
                                                >
                                                    <Plus className="size-3" />
                                                    <span>Agent/Chat</span>
                                                </button>
                                            </Tooltip>
                                        )}
                                    </div>

                                    <div className="group/item relative inline-flex">
                                        {optimizeEnabled ? (
                                            <>
                                                <Tooltip title="AI 优化提示词（悬停点右上角 × 隐藏）">
                                                    <span className="inline-flex size-8 items-center justify-center rounded-md border border-transparent text-[var(--studio-text)] transition hover:border-[var(--studio-line)] hover:bg-[var(--studio-surface-hover)]">
                                                        <Sparkles className="size-3.5" />
                                                    </span>
                                                </Tooltip>
                                                <button
                                                    type="button"
                                                    aria-label="隐藏 AI 优化提示词"
                                                    title="隐藏 AI 优化提示词"
                                                    disabled={saving}
                                                    onClick={() => setComponentEnabled("optimize-prompt", false)}
                                                    className="absolute -right-1 -top-2 z-20 inline-flex size-4 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] text-[10px]! text-[var(--studio-ink)]! opacity-0 shadow-sm transition hover:border-red-500/60 hover:bg-red-500 hover:text-white! focus-visible:opacity-100 group-hover/item:opacity-100"
                                                >
                                                    <X className="size-2.5" strokeWidth={2.5} />
                                                </button>
                                            </>
                                        ) : (
                                            <Tooltip title="点击恢复显示「AI 优化提示词」">
                                                <button
                                                    type="button"
                                                    aria-label="恢复显示 AI 优化提示词"
                                                    disabled={saving}
                                                    onClick={() => setComponentEnabled("optimize-prompt", true)}
                                                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]! opacity-75 transition hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]! hover:opacity-100"
                                                >
                                                    <Plus className="size-3.5" />
                                                </button>
                                            </Tooltip>
                                        )}
                                    </div>

                                    <Tooltip title="发送 / 积分按钮（固定显示，不可隐藏）">
                                        <span className="creation-composer-submit-trigger creation-composer-submit-trigger-cost pointer-events-none select-none opacity-90">
                                            <span className="text-xs font-medium">5</span>
                                            <ArrowUp className="size-[18px] shrink-0" strokeWidth={2.1} />
                                        </span>
                                    </Tooltip>
                                </div>
                            </div>
                        </div>
                    </div>

                    {!modeEnabled ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-3">
                            <div>
                                <div className="text-sm font-medium text-[var(--studio-ink)]">
                                    默认锁定模式
                                </div>
                                <div className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                    已隐藏「Agent / Chat 切换」，用户端将忽略本地历史选择并强制使用此处设置的模式；锁定为 Chat 时，风格与技能包将同步不可用。
                                </div>
                            </div>
                            <Segmented
                                value={currentDraft.defaultCreationMode}
                                disabled={saving}
                                options={[
                                    { label: "Agent", value: "agent" },
                                    { label: "Chat", value: "chat" },
                                ]}
                                onChange={(value) => setDefaultCreationMode(value as CreationMode)}
                            />
                        </div>
                    ) : null}

                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[var(--studio-ink)]">
                                已隐藏组件（{hiddenItems.length}）
                            </span>
                            <span className="text-xs text-[var(--studio-muted)]">
                                点击 + 可恢复显示到对话框原位置
                            </span>
                        </div>
                        {hiddenItems.length ? (
                            <div className="flex flex-wrap gap-2">
                                {hiddenItems.map((item) => {
                                    const label = componentLabel(item.componentKey);
                                    return (
                                        <button
                                            key={item.componentKey}
                                            type="button"
                                            disabled={saving}
                                            onClick={() => setComponentEnabled(item.componentKey, true)}
                                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] px-2.5 py-1 text-xs! text-[var(--studio-ink)]! transition hover:border-[var(--studio-action)] hover:bg-[var(--studio-surface-hover)]"
                                        >
                                            <Plus className="size-3.5" />
                                            {COMPONENT_META[item.componentKey].icon}
                                            <span>{label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="text-xs text-[var(--studio-muted)]">
                                全部组件均已显示。鼠标悬停上方对话框中的组件即可隐藏，左侧 5 个组件支持拖拽排序。
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
