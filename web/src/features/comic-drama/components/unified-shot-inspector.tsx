"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Input, InputNumber, Select, Tag, Tooltip } from "antd";
import { AlertTriangle, AtSign, ImagePlus, Loader2, Maximize2, Play, RefreshCw, Save, Sparkles, Square, Trash2, Video, X } from "lucide-react";

import { readComicDramaMediaUrl } from "@/services/api/comic-drama";
import { unlinkShotAssetVersion } from "../lib/link-library-asset";
import { computePromptStaleReason, readPromptBody, syncSubtitleInPromptBody } from "../lib/prompt-references";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaAssetType, ComicDramaMediaResult, ComicDramaPromptVersion, ComicDramaShot } from "../types";
import { FinalPromptPreviewModal } from "./final-prompt-preview-modal";
import { ShotAssetAddButton } from "./shot-asset-add-button";

export type ShotAssetVersionMeta = {
    assetId: string;
    assetType: ComicDramaAssetType;
    assetName: string;
    versionName: string;
};

const ASSET_GROUP_ORDER: Array<{ type: ComicDramaAssetType; label: string; batchLabel: string; missingLabel: string }> = [
    { type: "character", label: "人物", batchLabel: "批量生成人物", missingLabel: "补人物图" },
    { type: "scene", label: "场景", batchLabel: "批量生成场景", missingLabel: "补场景图" },
    { type: "prop", label: "道具", batchLabel: "批量生成道具", missingLabel: "补道具图" },
];

const SHOT_SIZE_OPTIONS = [
    { value: "多景别", label: "多景别（长镜复合）" },
    { value: "远景", label: "远景" },
    { value: "全景", label: "全景" },
    { value: "中景", label: "中景" },
    { value: "近景", label: "近景" },
    { value: "特写", label: "特写" },
    { value: "大特写", label: "大特写" },
];

type UnifiedShotInspectorProps = {
    shot: ComicDramaShot | null;
    media?: ComicDramaMediaResult;
    storyboardImageMedia?: ComicDramaMediaResult;
    videoStaleReason?: string;
    adoptedPrompt?: ComicDramaPromptVersion;
    assetImageByVersionId: Map<string, string>;
    assetVersionMetaMap: Map<string, ShotAssetVersionMeta>;
    composingPrompt: boolean;
    /** 当前正在停止中的媒体任务 ID 集合（每个任务独立并发取消）。 */
    stoppingMediaIds?: ReadonlySet<string>;
    onOpenBigPreview: () => void;
    onMentionInAgent: (shotId: string) => void;
    onComposePrompt: (shot: ComicDramaShot, options?: { instruction?: string; mode?: "regenerate" | "refine" }) => void;
    onGenerateVideo: (shotId: string) => void;
    onGenerateStoryboardImage?: (shot: ComicDramaShot) => void;
    onStopVideo?: (media: ComicDramaMediaResult) => void;
    onGenerateShotAssets: (shot: ComicDramaShot, assetType?: ComicDramaAssetType, onlyMissing?: boolean) => void;
    onAddShotAsset: (shot: ComicDramaShot, assetType: ComicDramaAssetType) => void;
    onPickShotAssetFromProject: (shot: ComicDramaShot, assetType: ComicDramaAssetType) => void;
    onPickShotAssetFromLibrary: (shot: ComicDramaShot, assetType: ComicDramaAssetType) => void;
    linkingAssetKey?: string | null;
    onDeleteShot: (shot: ComicDramaShot) => void;
};

/** 右侧单镜精调与小窗预览面板（无 3D 翻转，边看画面边改参数与提示词）。 */
export function UnifiedShotInspector({
    shot,
    media,
    storyboardImageMedia,
    videoStaleReason,
    adoptedPrompt,
    assetImageByVersionId,
    assetVersionMetaMap,
    composingPrompt,
    stoppingMediaIds,
    onOpenBigPreview,
    onMentionInAgent,
    onComposePrompt,
    onGenerateVideo,
    onGenerateStoryboardImage,
    onStopVideo,
    onGenerateShotAssets,
    onAddShotAsset,
    onPickShotAssetFromProject,
    onPickShotAssetFromLibrary,
    linkingAssetKey = null,
    onDeleteShot,
}: UnifiedShotInspectorProps) {
    const { message, modal } = App.useApp();
    const workspaceSettings = useComicDramaStore((state) => state.workspace?.settings);
    const saveShot = useComicDramaStore((state) => state.saveShot);
    const savePrompt = useComicDramaStore((state) => state.savePrompt);
    const focusAssetVersion = useComicDramaStore((state) => state.focusAssetVersion);
    const fieldHighlight = useComicDramaStore((state) => state.fieldHighlight);
    const clearFieldHighlight = useComicDramaStore((state) => state.clearFieldHighlight);

    const [shotSize, setShotSize] = useState("中景");
    const [cameraMovement, setCameraMovement] = useState("固定镜头");
    const [durationSeconds, setDurationSeconds] = useState<number>(5);
    const [visualDescription, setVisualDescription] = useState("");
    const [dialogueVoiceover, setDialogueVoiceover] = useState("");
    const [lightingAtmosphere, setLightingAtmosphere] = useState("");
    const [soundDescription, setSoundDescription] = useState("");
    const [screenTextCallout, setScreenTextCallout] = useState("");
    const [includeSubtitles, setIncludeSubtitles] = useState(false);
    const [promptDraft, setPromptDraft] = useState("");
    const [saving, setSaving] = useState(false);
    const [promptModalOpen, setPromptModalOpen] = useState(false);
    const [highlightedField, setHighlightedField] = useState<string | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const lastShotIdRef = useRef<string | null>(null);
    const promptDirtyRef = useRef(false);

    // 仅在切换镜头时全量重置镜头设定字段，避免后台刷新/异步合成覆盖用户正在编辑的未保存草稿。
    useEffect(() => {
        if (!shot) return;
        if (lastShotIdRef.current !== shot.id) {
            lastShotIdRef.current = shot.id;
            promptDirtyRef.current = false;
            setShotSize(shot.shotSize || "中景");
            setCameraMovement(shot.cameraMovement || "固定镜头");
            setDurationSeconds(Number(shot.durationSeconds || 5));
            setVisualDescription(shot.visualDescription || "");
            setDialogueVoiceover(shot.dialogueVoiceover || "");
            setLightingAtmosphere(shot.lightingAtmosphere || "");
            setSoundDescription(shot.soundDescription || "");
            setScreenTextCallout(shot.screenTextCallout || "");
            setIncludeSubtitles(Boolean(shot.includeSubtitles));
            setPromptDraft(readPromptBody(adoptedPrompt || null));
        }
    }, [shot, adoptedPrompt]);

    // 同一镜头后台提示词刷新时，仅在提示词输入框未脏时更新 promptDraft。
    useEffect(() => {
        if (!shot || lastShotIdRef.current !== shot.id || promptDirtyRef.current) return;
        setPromptDraft(readPromptBody(adoptedPrompt || null));
    }, [shot, adoptedPrompt]);

    useEffect(() => {
        if (fieldHighlight?.area !== "inspector" || !fieldHighlight.field || !shot) return;
        if (fieldHighlight.shotId && fieldHighlight.shotId !== shot.id) return;
        const targetField = fieldHighlight.field;
        setHighlightedField(targetField);
        const focusTimer = window.setTimeout(() => {
            const targetEl = containerRef.current?.querySelector<HTMLElement>(`[data-comic-drama-field="${targetField}"]`);
            if (!targetEl) return;
            targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
            const focusable = targetEl.querySelector<HTMLElement>("textarea, input");
            focusable?.focus();
        }, 180);
        const clearTimer = window.setTimeout(() => {
            setHighlightedField((current) => (current === targetField ? null : current));
            clearFieldHighlight();
        }, 5500);
        return () => {
            window.clearTimeout(focusTimer);
            window.clearTimeout(clearTimer);
        };
    }, [fieldHighlight, shot, clearFieldHighlight]);

    if (!shot) {
        return (
            <div className="flex h-full items-center justify-center p-6 text-center text-xs text-[var(--studio-muted)]">
                选中左侧任意镜头，即可在此实时预览画面、微调参数与最终提示词。
            </div>
        );
    }

    const mediaUrl = media ? readComicDramaMediaUrl(media.resultData) : "";
    const isVideo = media?.mediaType === "video" && Boolean(mediaUrl);
    const storyboardImageUrl = storyboardImageMedia
        ? readComicDramaMediaUrl(storyboardImageMedia.resultData)
        : media?.mediaType === "image"
            ? mediaUrl
            : "";
    const storyboardImageLoading = storyboardImageMedia?.status === "queued" || storyboardImageMedia?.status === "processing";
    const storyboardImageFailed = storyboardImageMedia?.status === "failed";
    const promptStaleReason = computePromptStaleReason(
        shot, adoptedPrompt || null, workspaceSettings || null, assetImageByVersionId, Boolean(storyboardImageUrl),
    );
    const hasUnsavedShotChanges = Boolean(
        shotSize !== (shot.shotSize || "中景")
        || cameraMovement !== (shot.cameraMovement || "固定镜头")
        || Number(durationSeconds || 0) !== Number(shot.durationSeconds || 0)
        || visualDescription !== (shot.visualDescription || "")
        || dialogueVoiceover !== (shot.dialogueVoiceover || "")
        || lightingAtmosphere !== (shot.lightingAtmosphere || "")
        || soundDescription !== (shot.soundDescription || "")
        || screenTextCallout !== (shot.screenTextCallout || "")
        || Boolean(includeSubtitles) !== Boolean(shot.includeSubtitles),
    );

    const handleSave = async (): Promise<boolean> => {
        setSaving(true);
        try {
            await saveShot({
                id: shot.id,
                sourceEpisodeId: shot.sourceEpisodeId,
                sourceSceneId: shot.sourceSceneId,
                sourceScriptExcerpt: shot.sourceScriptExcerpt,
                shotNumber: shot.shotNumber,
                sortOrder: shot.sortOrder,
                durationSeconds: Number(durationSeconds || 3),
                shotSize,
                composition: shot.composition,
                visualDescription,
                actionDescription: shot.actionDescription,
                cameraMovement,
                lightingAtmosphere,
                dialogueVoiceover,
                soundDescription,
                screenTextCallout: screenTextCallout.trim(),
                styleOverride: shot.styleOverride,
                includeSubtitles,
                productionStatus: shot.productionStatus,
                assetVersionIds: shot.assetVersionIds,
                revision: shot.revision,
            });
            const latestPromptAfterSave = (useComicDramaStore.getState().workspace?.promptVersions || [])
                .filter((item) => item.shotId === shot.id && item.status === "adopted")
                .sort((a, b) => b.versionNumber - a.versionNumber)[0] || adoptedPrompt || null;
            const trimmedPrompt = promptDraft.trim();
            if (trimmedPrompt && trimmedPrompt !== readPromptBody(latestPromptAfterSave)) {
                // 若存在参考图或设定变更，同步刷新参考图快照避免继续误报过期。
                await savePrompt(shot.id, trimmedPrompt, undefined, latestPromptAfterSave?.id, Boolean(promptStaleReason));
            }
            promptDirtyRef.current = false;
            message.success(`镜头 #${shot.shotNumber} 修改已保存`);
            return true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存镜头失败");
            return false;
        } finally {
            setSaving(false);
        }
    };

    const handleComposeClick = (options?: { instruction?: string; mode?: "regenerate" | "refine" }) => {
        if (hasUnsavedShotChanges) {
            modal.confirm({
                title: "当前镜头有未保存的改动",
                content: "AI 将基于已保存的镜头描述、时长和对白生成提示词。是否先保存改动再开始合成？",
                okText: "先保存并 AI 合成",
                cancelText: "不保存，直接合成",
                onOk: async () => {
                    const ok = await handleSave();
                    if (ok) {
                        const freshShot = useComicDramaStore.getState().workspace?.shots.find((s) => s.id === shot.id) || shot;
                        onComposePrompt(freshShot, options);
                    }
                },
                onCancel: () => onComposePrompt(shot, options),
            });
            return;
        }
        onComposePrompt(shot, options);
    };

    const clearIfHighlighted = (field: string) => {
        if (highlightedField === field) {
            setHighlightedField(null);
            clearFieldHighlight();
        }
    };

    const fieldHighlightClass = (field: string) => highlightedField === field ? "studio-field-highlight p-1.5 -m-1.5" : "";
    const highlightTag = (field: string) => highlightedField === field ? (
        <span className="ml-1.5 inline-flex items-center rounded bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-action)]">
            请在此补充
        </span>
    ) : null;

    return (
        <div ref={containerRef} className="flex flex-col">
            {/* 小窗视频预览 */}
            <div className="border-b border-[var(--studio-line)] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[var(--studio-ink)]">#{String(shot.shotNumber).padStart(2, "0")}</span>
                        <Tag className="!m-0 text-[11px]">{shot.shotSize || "中景"}</Tag>
                    </div>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => onMentionInAgent(shot.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                        >
                            <AtSign className="size-3" />
                            <span>问 AI</span>
                        </button>
                        <button
                            type="button"
                            onClick={onOpenBigPreview}
                            className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                        >
                            <Maximize2 className="size-3" />
                            <span>大屏</span>
                        </button>
                    </div>
                </div>

                <div className={`relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border bg-black ${!isVideo && !mediaUrl && (media?.status === "processing" || media?.status === "queued") ? "border-[color-mix(in_srgb,var(--studio-action)_36%,var(--studio-line))]" : "border-[var(--studio-line)]"}`}>
                    {isVideo ? (
                        <video src={mediaUrl} controls playsInline className="h-full w-full object-contain" />
                    ) : mediaUrl ? (
                        <img src={mediaUrl} alt={`镜头 #${shot.shotNumber}`} className="h-full w-full object-contain" />
                    ) : media?.status === "processing" || media?.status === "queued" ? (
                        (() => {
                            const stopping = Boolean(stoppingMediaIds?.has(media.id));
                            const isQueued = media.status === "queued";
                            const statusText = stopping ? "正在停止…" : isQueued ? "排队等待中" : "视频渲染中";
                            return (
                                <div
                                    className="relative flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden bg-[var(--studio-surface-raised)] p-4 text-center"
                                    role="status"
                                    aria-live="polite"
                                    aria-label={statusText}
                                >
                                    <div className="studio-skeleton studio-skeleton-media pointer-events-none absolute inset-0 opacity-55" aria-hidden="true" />
                                    <div
                                        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_0%,color-mix(in_srgb,var(--studio-action)_12%,transparent)_0%,transparent_72%)]"
                                        aria-hidden="true"
                                    />
                                    <div className="relative z-10 flex flex-col items-center gap-1">
                                        <div className="flex items-center gap-1.5">
                                            <Loader2 className="size-4 shrink-0 animate-spin text-[var(--studio-action)] motion-reduce:animate-none" aria-hidden="true" />
                                            <span className="text-xs font-medium text-[var(--studio-ink)]">{statusText}</span>
                                        </div>
                                        <span className="text-[11px] text-[var(--studio-muted)]">
                                            {isQueued ? "等待调度执行，完成后自动更新" : "完成后自动更新预览"}
                                        </span>
                                    </div>
                                    {media.taskId && onStopVideo ? (
                                        <button
                                            type="button"
                                            disabled={stopping}
                                            onClick={() => onStopVideo(media)}
                                            className="relative z-10 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--studio-line-strong)] bg-[color-mix(in_srgb,var(--studio-surface)_86%,transparent)] px-3 py-1 text-[11px]! font-medium leading-none text-[var(--studio-text)]! transition-colors hover:border-[color-mix(in_srgb,var(--studio-danger)_55%,var(--studio-line))] hover:bg-[color-mix(in_srgb,var(--studio-danger)_12%,var(--studio-surface))] hover:text-[var(--studio-danger)]! disabled:cursor-not-allowed disabled:opacity-55"
                                        >
                                            {stopping ? (
                                                <Loader2 className="size-2.5 shrink-0 animate-spin" aria-hidden="true" />
                                            ) : (
                                                <Square className="size-2.5 shrink-0 fill-current" aria-hidden="true" />
                                            )}
                                            <span>{stopping ? "停止中" : "停止生成"}</span>
                                        </button>
                                    ) : null}
                                    <div
                                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] animate-pulse bg-[color-mix(in_srgb,var(--studio-action)_65%,transparent)] motion-reduce:animate-none"
                                        aria-hidden="true"
                                    />
                                </div>
                            );
                        })()
                    ) : (
                        <div className="flex flex-col items-center gap-2 p-4 text-center">
                            <Video className="size-6 text-[var(--studio-muted)]" />
                            <span className="text-xs text-[var(--studio-muted)]">
                                {media?.status === "failed"
                                    ? `生成失败：${media.failureReason || "请重试"}`
                                    : "当前镜头尚未生成视频"}
                            </span>
                            <Button size="small" type="primary" icon={<Play className="size-3" />} onClick={() => onGenerateVideo(shot.id)}>
                                生成本镜视频
                            </Button>
                        </div>
                    )}
                </div>

                {isVideo && videoStaleReason ? (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-[color-mix(in_srgb,var(--studio-warning)_40%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_10%,transparent)] px-2.5 py-1.5 text-[11px] text-[var(--studio-warning)]">
                        <Tooltip title={`视频已过期 · ${videoStaleReason}`}>
                            <div className="flex min-w-0 items-center gap-1.5">
                                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate font-medium">视频已过期 · {videoStaleReason}</span>
                            </div>
                        </Tooltip>
                        <button
                            type="button"
                            onClick={() => onGenerateVideo(shot.id)}
                            className="shrink-0 cursor-pointer rounded border border-[color-mix(in_srgb,var(--studio-warning)_45%,var(--studio-line))] bg-[var(--studio-surface)] px-2 py-0.5 text-[11px]! font-medium text-[var(--studio-warning)]! hover:bg-[color-mix(in_srgb,var(--studio-warning)_16%,var(--studio-surface))]"
                        >
                            重新生成
                        </button>
                    </div>
                ) : null}
            </div>

            {/* 镜头参数与最终提示词原地编辑 */}
            <div className="space-y-3 p-3.5">
                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <label className="mb-1 block text-xs text-[var(--studio-muted)]">景别</label>
                        <Select size="small" className="w-full" value={shotSize} onChange={setShotSize} options={SHOT_SIZE_OPTIONS} />
                    </div>
                    <div data-comic-drama-field="durationSeconds" className={fieldHighlightClass("durationSeconds")}>
                        <label className="mb-1 block text-xs text-[var(--studio-muted)]">时长(s){highlightTag("durationSeconds")}</label>
                        <InputNumber size="small" min={0.5} max={120} step={0.5} className="w-full!" value={durationSeconds} onChange={(v) => { setDurationSeconds(Number(v || 3)); clearIfHighlighted("durationSeconds"); }} />
                    </div>
                </div>

                <div>
                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">运镜与调度</label>
                    <Input.TextArea
                        rows={2}
                        value={cameraMovement}
                        onChange={(e) => setCameraMovement(e.target.value)}
                        placeholder="如：缓慢推进、横向摇摄，或完整的运镜调度描述…"
                    />
                </div>

                <div data-comic-drama-field="visualDescription" className={fieldHighlightClass("visualDescription")}>
                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">画面构图与视觉描述{highlightTag("visualDescription")}</label>
                    <Input.TextArea rows={3} value={visualDescription} onChange={(e) => { setVisualDescription(e.target.value); clearIfHighlighted("visualDescription"); }} placeholder="描述主体、构图、动作与环境…" />
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                        <label className="mb-1 block text-xs text-[var(--studio-muted)]">对白 / 旁白</label>
                        <Input size="small" value={dialogueVoiceover} onChange={(e) => setDialogueVoiceover(e.target.value)} placeholder="无台词/纯画面" />
                    </div>
                    <div>
                        <label className="mb-1 block text-xs text-[var(--studio-muted)]">光线与氛围</label>
                        <Input size="small" value={lightingAtmosphere} onChange={(e) => setLightingAtmosphere(e.target.value)} placeholder="如：霓虹雨夜、暖阳斜照" />
                    </div>
                </div>

                <div>
                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">音效描述</label>
                    <Input size="small" value={soundDescription} onChange={(e) => setSoundDescription(e.target.value)} placeholder="如：急促雨声、金属碰撞" />
                </div>

                <div data-comic-drama-field="screenTextCallout" className={fieldHighlightClass("screenTextCallout")}>
                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">
                        <Tooltip title="选填：用于说明画面上的关键数据、地点或标签（如仪表读数、时间戳），可在多轨精剪中一键同步到花字轨">
                            <span>画面关键信息花字{highlightTag("screenTextCallout")}</span>
                        </Tooltip>
                    </label>
                    <Input
                        size="small"
                        allowClear
                        maxLength={80}
                        className="w-full!"
                        value={screenTextCallout}
                        onChange={(e) => { setScreenTextCallout(e.target.value); clearIfHighlighted("screenTextCallout"); }}
                        placeholder="如：扫描屏：无创口，无瘢痕（选填，将自动渲染到时间轴上方花字轨）"
                    />
                </div>

                <div className={`rounded-lg border px-2.5 py-2 ${includeSubtitles ? "border-[color-mix(in_srgb,var(--studio-warning)_40%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_8%,var(--studio-page))]" : "border-[var(--studio-line)] bg-[var(--studio-page)]"}`}>
                    <Tooltip title="视频生成模型直出文字容易出现笔画粘连或错字；推荐关闭此项，改在多轨精剪中使用「同步台词与花字」叠加清晰矢量字幕">
                        <Checkbox
                            checked={includeSubtitles}
                            onChange={(e) => {
                                const next = e.target.checked;
                                setIncludeSubtitles(next);
                                setPromptDraft((current) =>
                                    current.trim() ? syncSubtitleInPromptBody(current, next, dialogueVoiceover) : current,
                                );
                            }}
                        >
                            <span className="text-xs font-medium text-[var(--studio-ink)]">AI 画面内嵌字幕（不推荐，易乱码）</span>
                        </Checkbox>
                    </Tooltip>
                    <p className={`mt-1 mb-0 pl-6 text-[11px] leading-4 ${includeSubtitles ? "text-[var(--studio-warning)]" : "text-[var(--studio-muted)]"}`}>
                        {includeSubtitles
                            ? "已开启：提示词将要求模型直接渲染中文字幕，可能产生乱码或重影。"
                            : "推荐保持关闭：使用纯净无字画面，在多轨精剪中一键同步台词与花字轨获得清晰字幕。"}
                    </p>
                </div>

                <div data-comic-drama-field="finalPrompt" className={fieldHighlightClass("finalPrompt")}>
                    <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="block text-xs text-[var(--studio-muted)]">
                            最终视频提示词 {adoptedPrompt ? `(v${adoptedPrompt.versionNumber})` : "(未生成)"}
                            {promptStaleReason ? (
                                <span className="ml-1.5 rounded bg-[color-mix(in_srgb,var(--studio-warning)_16%,transparent)] px-1.5 py-0.5 text-[10px] text-[var(--studio-warning)]">
                                    需更新
                                </span>
                            ) : null}
                            {highlightTag("finalPrompt")}
                        </label>
                        <div className="flex items-center gap-0.5">
                            <Button
                                size="small"
                                type="text"
                                icon={<Maximize2 className="size-3" />}
                                title="放大查看/历史版本/精修"
                                aria-label="放大查看或编辑最终提示词"
                                onClick={() => setPromptModalOpen(true)}
                            >
                                放大
                            </Button>
                            <Button
                                size="small"
                                type="text"
                                icon={<Sparkles className="size-3" />}
                                loading={composingPrompt}
                                disabled={composingPrompt}
                                onClick={() => handleComposeClick()}
                            >
                                {composingPrompt ? "合成中…" : adoptedPrompt ? "AI 重写" : "AI 写提示词"}
                            </Button>
                        </div>
                    </div>
                    {promptStaleReason ? (
                        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-md border border-[color-mix(in_srgb,var(--studio-warning)_35%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_8%,transparent)] px-2 py-1 text-[11px] text-[var(--studio-warning)]">
                            <span className="truncate">{promptStaleReason}</span>
                            <button
                                type="button"
                                disabled={composingPrompt}
                                onClick={() => handleComposeClick()}
                                className="shrink-0 cursor-pointer text-[11px]! font-medium text-[var(--studio-warning)]! underline disabled:opacity-50"
                            >
                                同步重写
                            </button>
                        </div>
                    ) : null}
                    <Input.TextArea
                        rows={4}
                        value={promptDraft}
                        onChange={(e) => {
                            promptDirtyRef.current = true;
                            setPromptDraft(e.target.value);
                            clearIfHighlighted("finalPrompt");
                        }}
                        placeholder="保存时将自动采用为最新提示词，视频生成直接读取这里的内容…"
                    />
                </div>

                {/* 关联视觉资产：按人物 / 场景 / 道具分组展示，各自配备独立批量生图按钮与尾部添加按钮 */}
                <div>
                    <div className="mb-1.5 flex items-center justify-between">
                        <span className="text-xs text-[var(--studio-muted)]">本镜参考资产 ({shot.assetVersionIds.length})</span>
                    </div>
                    <div className="space-y-2.5">
                        {/* 分镜首帧图状态卡：有图时作为 @图片1 锚定置首 */}
                        <div className={`rounded-lg border p-2 ${storyboardImageUrl ? "border-[color-mix(in_srgb,var(--studio-action)_40%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-action)_6%,var(--studio-page))]" : "border-[var(--studio-line)] bg-[var(--studio-page)]"}`}>
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                    {storyboardImageLoading ? (
                                        <span className="flex size-10 shrink-0 items-center justify-center rounded border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                                            <Loader2 className="size-4 animate-spin text-[var(--studio-action)] motion-reduce:animate-none" aria-hidden="true" />
                                        </span>
                                    ) : storyboardImageUrl ? (
                                        <img src={storyboardImageUrl} alt={`镜头 #${shot.shotNumber} 首帧图`} className="size-10 shrink-0 rounded border border-[color-mix(in_srgb,var(--studio-action)_45%,var(--studio-line))] object-cover" />
                                    ) : (
                                        <span className="flex size-10 shrink-0 items-center justify-center rounded border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]">
                                            <ImagePlus className="size-4" aria-hidden="true" />
                                        </span>
                                    )}
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-[11px] font-medium text-[var(--studio-ink)]">分镜首帧图</span>
                                            {storyboardImageUrl ? (
                                                <span className="rounded bg-[color-mix(in_srgb,var(--studio-action)_14%,transparent)] px-1 py-0.5 text-[10px] font-medium text-[var(--studio-action)]">
                                                    @图片1 锚定
                                                </span>
                                            ) : storyboardImageLoading ? (
                                                <span className="text-[10px] text-[var(--studio-info)]">生成中…</span>
                                            ) : storyboardImageFailed ? (
                                                <span className="text-[10px] text-[var(--studio-danger)]">生成失败</span>
                                            ) : (
                                                <span className="text-[10px] text-[var(--studio-muted)]">未锚定</span>
                                            )}
                                        </div>
                                        <p className="m-0 truncate text-[10.5px] text-[var(--studio-muted)]">
                                            {storyboardImageUrl
                                                ? "生视频时作为第 1 张参考图稳定构图"
                                                : storyboardImageFailed
                                                    ? storyboardImageMedia?.failureReason || "点击右侧重试生成首帧图"
                                                    : "选填，生成后作为 @图片1 锁住镜头构图"}
                                        </p>
                                    </div>
                                </div>
                                {onGenerateStoryboardImage && !storyboardImageLoading ? (
                                    <button
                                        type="button"
                                        onClick={() => onGenerateStoryboardImage(shot)}
                                        className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border px-2 py-1 text-[11px]! font-medium transition-colors ${
                                            storyboardImageFailed
                                                ? "border-[color-mix(in_srgb,var(--studio-danger)_45%,var(--studio-line))] bg-[var(--studio-surface)] text-[var(--studio-danger)]!"
                                                : storyboardImageUrl
                                                    ? "border-[var(--studio-line-strong)] bg-[var(--studio-surface)] text-[var(--studio-ink)]! hover:border-[var(--studio-action)]"
                                                    : "border-[color-mix(in_srgb,var(--studio-action)_45%,var(--studio-line))] bg-[var(--studio-surface)] text-[var(--studio-action)]! hover:bg-[color-mix(in_srgb,var(--studio-action)_10%,var(--studio-surface))]"
                                        }`}
                                    >
                                        {storyboardImageUrl ? <RefreshCw className="size-3" /> : <Sparkles className="size-3" />}
                                        <span>{storyboardImageFailed ? "重试" : storyboardImageUrl ? "重绘首帧" : "生成首帧图"}</span>
                                    </button>
                                ) : null}
                            </div>
                        </div>
                        {ASSET_GROUP_ORDER.map((group) => {
                            const groupIds = shot.assetVersionIds.filter((versionId) => {
                                const meta = assetVersionMetaMap.get(versionId);
                                return meta ? meta.assetType === group.type : group.type === "character";
                            });
                            const missingCount = groupIds.filter((id) => !assetImageByVersionId.has(id)).length;
                            return (
                                <div key={group.type} className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] p-2">
                                    <div className="mb-1.5 flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-medium text-[var(--studio-muted)]">
                                            {group.label} ({groupIds.length})
                                        </span>
                                        {groupIds.length > 0 ? (
                                            <button
                                                type="button"
                                                onClick={() => onGenerateShotAssets(shot, group.type, missingCount > 0)}
                                                className={`cursor-pointer text-[11px]! font-medium hover:underline ${
                                                    missingCount > 0 ? "text-[var(--studio-warning)]!" : "text-[var(--studio-action)]!"
                                                }`}
                                            >
                                                {missingCount > 0 ? `${group.missingLabel} (${missingCount})` : group.batchLabel}
                                            </button>
                                        ) : null}
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {groupIds.map((versionId) => {
                                            const imgUrl = assetImageByVersionId.get(versionId);
                                            const meta = assetVersionMetaMap.get(versionId);
                                            const displayName = meta?.assetName || versionId.split("_")[1] || versionId;
                                            return (
                                                <div key={versionId} className="group relative inline-flex">
                                                    <button
                                                        type="button"
                                                        onClick={() => focusAssetVersion(versionId)}
                                                        className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-1 pr-2 text-xs! text-[var(--studio-ink)]! hover:border-[var(--studio-action)]"
                                                        title={meta ? `${meta.assetName}（点击在资产库查看）` : "点击在资产库中查看"}
                                                    >
                                                        {imgUrl ? (
                                                            <img src={imgUrl} alt={displayName} className="size-7 rounded object-cover" />
                                                        ) : (
                                                            <span className="flex size-7 items-center justify-center rounded border border-dashed border-[var(--studio-warning)] text-[10px] text-[var(--studio-warning)]">
                                                                缺图
                                                            </span>
                                                        )}
                                                        <span className="max-w-24 truncate">{displayName}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            modal.confirm({
                                                                title: `解除「${displayName}」与镜头 #${String(shot.shotNumber).padStart(2, "0")} 的关联？`,
                                                                content: "仅移除本镜的关联关系，不会删除视觉资产库中的该资产。",
                                                                okText: "确认解除",
                                                                okButtonProps: { danger: true },
                                                                cancelText: "取消",
                                                                onOk: async () => {
                                                                    try {
                                                                        const shotNumber = await unlinkShotAssetVersion(shot, versionId);
                                                                        message.success(`已解除「${displayName}」与镜头 #${shotNumber} 的关联`);
                                                                    } catch (error) {
                                                                        message.error(error instanceof Error ? error.message : "解除关联失败");
                                                                    }
                                                                },
                                                            });
                                                        }}
                                                        title={`解除「${displayName}」关联`}
                                                        aria-label={`解除「${displayName}」与镜头 #${shot.shotNumber} 的关联`}
                                                        className="absolute -right-1.5 -top-1.5 z-10 flex size-4 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! opacity-0 shadow-xs transition-all hover:border-[var(--studio-danger)] hover:bg-[var(--studio-danger)] hover:text-white! group-hover:opacity-100 focus-visible:opacity-100"
                                                    >
                                                        <X className="size-2.5" />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                        <ShotAssetAddButton
                                            assetType={group.type}
                                            size="md"
                                            loading={linkingAssetKey === `${shot.id}:${group.type}`}
                                            disabled={Boolean(linkingAssetKey)}
                                            onPickFromProject={() => onPickShotAssetFromProject(shot, group.type)}
                                            onPickFromLibrary={() => onPickShotAssetFromLibrary(shot, group.type)}
                                            onCreateAndUpload={() => onAddShotAsset(shot, group.type)}
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* 底部主操作 */}
                <div className="flex items-center gap-2 border-t border-[var(--studio-line)] pt-3">
                    <Button icon={<Save className="size-3.5" />} loading={saving} onClick={() => void handleSave()}>
                        保存修改
                    </Button>
                    <Button type="primary" className="flex-1" icon={<Sparkles className="size-3.5" />} onClick={() => onGenerateVideo(shot.id)}>
                        {isVideo ? "重生成视频" : "生成视频"}
                    </Button>
                    <Button danger type="text" icon={<Trash2 className="size-3.5" />} onClick={() => onDeleteShot(shot)} title="删除该镜头" />
                </div>
            </div>
            <FinalPromptPreviewModal
                open={promptModalOpen}
                shot={shot}
                promptVersion={adoptedPrompt || null}
                overrideText={promptDraft}
                onApplyDraft={(nextText) => {
                    promptDirtyRef.current = true;
                    setPromptDraft(nextText);
                    clearIfHighlighted("finalPrompt");
                }}
                onComposePrompt={(_shot, options) => handleComposeClick(options)}
                composingPrompt={composingPrompt}
                syncReferencesOnSave={Boolean(promptStaleReason)}
                referenceChangedHint={promptStaleReason || undefined}
                assetImageByVersionId={assetImageByVersionId}
                storyboardImageUrl={storyboardImageUrl}
                onClose={() => setPromptModalOpen(false)}
            />
        </div>
    );
}
