"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";


import { productionParameterLabel } from "../lib/production-labels";

import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Checkbox, Modal, Space, Spin } from "antd";
import { Coins, Maximize2, Pencil, Sparkles } from "lucide-react";

import { VideoSettingsPanel, sizeFromAspectRatio } from "@/features/generation/components/video-settings-panel";
import { readVideoGenerationConstraintIssue } from "@/features/generation/lib/video-generation-constraints";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionName, useEffectiveConfig, type VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { estimateComicDramaGeneration, listComicDramaAssetVersionsByIds, readComicDramaMediaUrl, startComposeComicDramaPromptsAsync } from "@/services/api/comic-drama";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { formatTextBillingRate, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import { loadShotGenerationLastUsedSettings, readShotGenerationLastUsedSettingsCache, saveShotGenerationLastUsedSettings, type ShotGenerationLastUsedSettings } from "../lib/shot-generation-last-used-settings";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaAssetVersion, ComicDramaPromptVersion, ComicDramaShot } from "../types";
import { countShotReferenceImages } from "../lib/shot-reference-images";
import { FinalPromptPreviewModal } from "./final-prompt-preview-modal";

type VideoConfigKey = "videoGenerationMode" | "vquality" | "size" | "videoSeconds" | "videoWatermark" | "videoAudio";

type ShotGenerationModalProps = {
    /** 弹窗是否可见 */
    open: boolean;
    /** 目标镜头 id；单个镜头即就地生成该镜头，多个镜头按同一套参数批量提交 */
    shotIds: string[];
    /** 关闭弹窗 */
    onClose: () => void;
};

/**
 * 分镜板就地配置并生成镜头视频的弹窗。
 *
 * 参数面板与提交载荷和「媒体生成中心」的生成弹窗保持同一套口径（同一 VideoSettingsPanel、
 * 同一 settings 键名），区别只是目标镜头由当前页面直接给定，因此不需要跳转阶段。
 * 传入多个镜头时按同一套参数批量提交，供分镜板右上角「批量媒体生成」使用。
 */
export function ShotGenerationModal({ open, shotIds, onClose }: ShotGenerationModalProps) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const { handleGenerationError } = useComicDramaErrorGuide();
    const config = useEffectiveConfig();
    const workspace = useComicDramaStore((state) => state.workspace);
    const activeOperations = useComicDramaStore((state) => state.activeOperations);
    const createGenerationTask = useComicDramaStore((state) => state.createGenerationTask);
    const runningComposeOp = useMemo(
        () => activeOperations.find((op) => op.kind === "composePrompts" && op.status === "running") || null,
        [activeOperations],
    );
    const recordMediaTrackerCard = useComicDramaStore((state) => state.recordMediaTrackerCard);
    const recordAgentCard = useComicDramaStore((state) => state.recordAgentCard);
    const upsertActiveOperation = useComicDramaStore((state) => state.upsertActiveOperation);
    const navigateToFieldHighlight = useComicDramaStore((state) => state.navigateToFieldHighlight);

    const [model, setModel] = useState<string>("");
    const [size, setSize] = useState<string>("16:9");
    const [vquality, setVquality] = useState<string>("720p");
    const [videoSeconds, setVideoSeconds] = useState<string>("5");
    /** 批量模式下勾选要生成的镜头，打开弹窗时默认全选 */
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [estimatedCredits, setEstimatedCredits] = useState<CreditAmount | null>(null);
    const [estimateError, setEstimateError] = useState("");
    const [stalePromptShotIds, setStalePromptShotIds] = useState<string[]>([]);
    const [estimating, setEstimating] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [previewShotId, setPreviewShotId] = useState<string | null>(null);
    const [previewDefaultEditing, setPreviewDefaultEditing] = useState(false);
    const [referenceState, setReferenceState] = useState<{ key: string; versions: ComicDramaAssetVersion[]; error: string } | null>(null);

    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const settingsTheme = canvasThemes[resolvedTheme];

    const shots = useMemo(
        () => shotIds.map((id) => workspace?.shots.find((item) => item.id === id)).filter((item): item is ComicDramaShot => Boolean(item)),
        [shotIds, workspace]
    );
    const isBatch = shotIds.length > 1;
    const activeShot = shots[0];
    const projectId = workspace?.projectId;
    const assetVersionIdsKey = JSON.stringify([...new Set(shots.flatMap((shot) => shot.assetVersionIds || []))]);
    const referenceKey = `${projectId || ""}:${assetVersionIdsKey}`;
    const referencesLoading = open && Boolean(projectId) && referenceState?.key !== referenceKey;
    const referenceError = referencesLoading ? "" : referenceState?.error || "";

    // 上传参考图保存在资产版本中，加载成功后才允许报价和提交，避免漏算成文生视频。
    useEffect(() => {
        if (!open || !projectId) {
            if (!open) setReferenceState(null);
            return;
        }
        let cancelled = false;
        setReferenceState(null);
        const versionIds = JSON.parse(assetVersionIdsKey) as string[];
        listComicDramaAssetVersionsByIds(projectId, versionIds)
            .then((versions) => {
                if (!cancelled) setReferenceState({ key: referenceKey, versions, error: "" });
            })
            .catch((error) => {
                if (!cancelled) setReferenceState({ key: referenceKey, versions: [], error: error instanceof Error ? error.message : "加载参考图片失败，请重新打开生成窗口" });
            });
        return () => { cancelled = true; };
    }, [open, projectId, assetVersionIdsKey, referenceKey]);

    // 每个镜头各自使用其已采用的最终提示词，口径与镜头清单一致。
    const adoptedPrompts = useMemo(() => {
        const promptsByShotId = new Map<string, ComicDramaPromptVersion>();
        for (const prompt of workspace?.promptVersions || []) {
            if (prompt.status !== "adopted") continue;
            const current = promptsByShotId.get(prompt.shotId);
            if (!current || prompt.versionNumber > current.versionNumber) {
                promptsByShotId.set(prompt.shotId, prompt);
            }
        }
        return promptsByShotId;
    }, [workspace]);
    const finalVideoPrompt = activeShot ? adoptedPrompts.get(activeShot.id) || null : null;

    // 已经产出成品的镜头：重新生成会覆盖当前视频，卡片上必须先标出来。
    // needsUpdate 只是上游有变更，历史结果仍然保留，同样算「已有视频」。
    const shotsWithVideo = useMemo(() => {
        const ids = new Set<string>();
        for (const media of workspace?.media || []) {
            if (media.targetType !== "shot" || media.mediaType !== "video") continue;
            if (media.status !== "completed" && media.status !== "needsUpdate") continue;
            if (!readComicDramaMediaUrl(media.resultData)) continue;
            ids.add(media.targetId);
        }
        return ids;
    }, [workspace]);

    // 分镜图、已采用资产图和上传参考图均按服务端的实际选择规则计数。
    const referenceCountByShot = useMemo(() => {
        const counts = new Map<string, number>();
        for (const shot of shots) {
            counts.set(shot.id, countShotReferenceImages(shot, workspace?.media || [], referenceState?.versions || []));
        }
        return counts;
    }, [workspace, referenceState, shots]);
    const referenceCount = activeShot ? referenceCountByShot.get(activeShot.id) || 0 : 0;

    // 批量只提交勾选的镜头，单镜头模式固定为当前镜头
    const targetShots = isBatch ? shots.filter((shot) => selectedIds.includes(shot.id)) : shots;
    const targetIds = targetShots.map((shot) => shot.id);
    const shotsWithPromptCount = targetShots.filter((shot) => adoptedPrompts.has(shot.id)).length;
    const shotsWithReferenceCount = targetShots.filter((shot) => (referenceCountByShot.get(shot.id) || 0) > 0).length;
    const allSelected = shots.length > 0 && targetShots.length === shots.length;
    const videoGenerationMode: VideoGenerationMode = (isBatch ? shotsWithReferenceCount > 0 : referenceCount > 0) ? "image-to-video" : "text-to-video";
    const constraintIssue = referencesLoading || referenceError ? "" : targetShots.map((shot) => {
        const imageCount = referenceCountByShot.get(shot.id) || 0;
        const seconds = isBatch ? shot.durationSeconds : videoSeconds;
        const issue = readVideoGenerationConstraintIssue({ config, model, mode: imageCount ? "image-to-video" : "text-to-video", size, seconds, imageCount });
        return issue ? `${shot.shotNumber}：${issue}` : "";
    }).find(Boolean) || "";

    // 与生成页一致：适配器读 size/resolution/seconds
    const taskSettings = useMemo(
        () => ({
            mediaType: "video",
            size,
            resolution: vquality,
            ...(isBatch ? { usePlannedShotDuration: true } : { seconds: videoSeconds }),
            videoGenerationMode: isBatch ? undefined : videoGenerationMode,
        }),
        [size, vquality, videoSeconds, isBatch, videoGenerationMode]
    );

    // 页面加载时预热上次配置，打开弹窗即可同步恢复，避免面板先显示默认值再跳变。
    useEffect(() => {
        void loadShotGenerationLastUsedSettings().catch((error) => console.error("读取上次镜头生成配置失败", error));
    }, []);

    // 每次打开默认全选镜头；模型、比例、清晰度优先沿用上次选择，没有记录时回到项目画幅与默认模型配置。
    // 单镜头默认沿用分镜时长；批量由服务端逐镜头使用规划时长。
    useEffect(() => {
        if (!open || shots.length === 0) return;
        const lastUsed = readShotGenerationLastUsedSettingsCache();
        setSelectedIds(shots.map((shot) => shot.id));
        // 上次使用的模型可能已被删除或停用，不可用时整组回落到默认配置。
        setModel(lastUsed.model && config.videoModels.includes(lastUsed.model) ? lastUsed.model : config.videoModel || "");
    // 跟随项目生产设置的画面方向（9:16 等），并按当前模型换算成它接受的 size 取值
        setSize(lastUsed.size || sizeFromAspectRatio(config, workspace?.settings.aspectRatio));
        setVquality(lastUsed.vquality || config.vquality || "720p");
        setVideoSeconds(isBatch ? "5" : String(activeShot?.durationSeconds || config.videoSeconds || "5"));
        setEstimatedCredits(null);
        setStalePromptShotIds([]);
        // 只在打开的那一帧重置一次，避免配置变化打断正在调整的参数
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const missingPromptShots = useMemo(
        () => targetShots.filter((shot) => !adoptedPrompts.has(shot.id)),
        [targetShots, adoptedPrompts],
    );

    // 模型、勾选范围或提示词版本变化后自动估算总价并检测参考图是否相对最终提示词发生变化。
    const targetIdsKey = targetIds.join(",");
    const adoptedPromptsKey = targetShots.map((shot) => adoptedPrompts.get(shot.id)?.id || "").join(",");
    useEffect(() => {
        setEstimateError("");
        if (
            !open
            || !projectId
            || !model
            || targetIds.length === 0
            || missingPromptShots.length > 0
            || constraintIssue
            || referencesLoading
            || referenceError
        ) {
            setEstimatedCredits(null);
            setStalePromptShotIds([]);
            setEstimating(false);
            return;
        }
        let cancelled = false;
        setEstimating(true);
        // 轻微延迟，避免快速连改参数时连续打请求
        const timer = setTimeout(() => {
            estimateComicDramaGeneration({ projectId, targetType: "shot", targetIds, model, settings: taskSettings })
                .then((res) => {
                    if (!cancelled) {
                        setEstimatedCredits(res.estimatedCredits);
                        setStalePromptShotIds(res.stalePromptShotIds || []);
                    }
                })
                .catch((error) => {
                    if (!cancelled) {
                        setEstimatedCredits(null);
                        setStalePromptShotIds([]);
                        setEstimateError(error instanceof Error ? error.message : translate("comicDrama.estimateFailed"));
                    }
                })
                .finally(() => {
                    if (!cancelled) setEstimating(false);
                });
        }, 300);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, projectId, model, targetIdsKey, adoptedPromptsKey, missingPromptShots.length, taskSettings, constraintIssue, referencesLoading, referenceError, referenceState]);

    const stalePromptShotIdSet = useMemo(() => new Set(stalePromptShotIds), [stalePromptShotIds]);
    const staleTargetShots = useMemo(
        () => targetShots.filter((shot) => stalePromptShotIdSet.has(shot.id)),
        [targetShots, stalePromptShotIdSet],
    );

    const openPromptEditor = (shotId: string, startEditing: boolean) => {
        setPreviewDefaultEditing(startEditing);
        setPreviewShotId(shotId);
    };

    const handleComposeMissingPrompts = (
        shotsToCompose: ComicDramaShot[],
        preset?: { instruction?: string; mode?: "regenerate" | "refine" },
    ) => {
        if (shotsToCompose.length === 0) return;
        if (runningComposeOp) {
            message.info("当前已有提示词合成任务在运行中，请等待完成");
            return;
        }
        const latestWorkspace = useComicDramaStore.getState().workspace;
        if (!latestWorkspace || !config.textModel) {
            setPreviewShotId(null);
            onClose();
            navigateToFieldHighlight({ area: "inspector", field: "finalPrompt", shotId: shotsToCompose[0].id });
            return;
        }
        const targetModel = config.textModel;
        const modelDisplay = modelOptionName(targetModel);
        const rateText = formatTextBillingRate(resolveModelTextBillingConfiguration(config.modelCosts, targetModel));
        const confirmTitle = shotsToCompose.length === 1
            ? `${preset?.mode === "refine" ? "精修" : "生成"}镜头 #${shotsToCompose[0].shotNumber} 最终视频提示词`
            : `批量合成 ${shotsToCompose.length} 个镜头提示词`;
        const confirmDesc = `使用文本模型「${modelDisplay}」（${rateText}），按实际消耗 Token 实时结算。确认后将在当前弹窗内实时展示进度，完成后自动重新报价，无需离开生视频配置。`;
        modal.confirm({
            title: confirmTitle,
            content: confirmDesc,
            okText: "确认生成",
            cancelText: "取消",
            onOk: async () => {
                setPreviewShotId(null);
                recordAgentCard({
                    title: confirmTitle,
                    tag: modelDisplay,
                    description: confirmDesc,
                    outcome: "confirmed",
                }, { focus: false });
                try {
                    const started = await startComposeComicDramaPromptsAsync({
                        projectId: latestWorkspace.projectId,
                        expectedRevision: latestWorkspace.revision,
                        shotIds: shotsToCompose.map((item) => item.id),
                        model: targetModel,
                        confirmed: true,
                        instruction: preset?.instruction || undefined,
                        mode: preset?.mode || "regenerate",
                    });
                    upsertActiveOperation(started.operation, started.sessionId);
                } catch (error) {
                    recordAgentCard({
                        title: `${confirmTitle}启动失败`,
                        tag: modelDisplay,
                        description: error instanceof Error ? error.message : "合成提示词失败",
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error, { shotId: shotsToCompose[0].id });
                }
            },
        });
    };

    const handleComposePromptFromModal = (
        shot: ComicDramaShot,
        preset?: { instruction?: string; mode?: "regenerate" | "refine" },
    ) => {
        handleComposeMissingPrompts([shot], preset);
    };

    const handleCreate = async () => {
        if (referencesLoading) return;
        if (referenceError) {
            message.warning(referenceError);
            return;
        }
        if (constraintIssue || estimateError) {
            handleGenerationError(constraintIssue || estimateError, {
                shotId: activeShot?.id,
                onBeforeNavigate: onClose,
            });
            return;
        }
        if (!model) {
            message.warning(translate("comicDrama.selectAGenerationModelFirst"));
            return;
        }
        if (targetIds.length === 0) {
            message.warning(translate("comicDrama.selectAtLeastOneShot"));
            return;
        }
        setGenerating(true);
        try {
            const res = await createGenerationTask({ targetType: "shot", targetIds, model, settings: taskSettings });
            const shotById = new Map(shots.map((shot) => [shot.id, shot]));
            const charged = creditAmount(res.chargedCredits ?? 0);
            recordMediaTrackerCard(
                {
                    mediaType: "video",
                    modelLabel: modelOptionName(model),
                    chargedCredits: charged.greaterThan(0) ? creditText(charged) : undefined,
                    items: res.mediaResults.map((item, idx) => {
                        const shot = shotById.get(item.targetId);
                        return {
                            mediaId: item.id,
                            targetId: item.targetId,
                            name: shot ? `镜头 #${shot.shotNumber}` : `镜头 ${idx + 1}`,
                        };
                    }),
                },
                { focus: true },
            );
            message.success(isBatch ? translate("comicDrama.createdCountVideoGenerationTasksStoryboardProgressWillUpdateAutomatically", { value0: res.taskCount }) : translate("comicDrama.videoGenerationTaskCreatedStoryboardProgressWillUpdateAutomatically"));
            onClose();
        } catch (error) {
            handleGenerationError(error, { shotId: activeShot?.id, onBeforeNavigate: onClose });
        } finally {
            setGenerating(false);
        }
    };

    /** 记住本次选择，供下一次打开（含切换到下一个镜头）沿用。 */
    const rememberShotGenerationSettings = (patch: Partial<ShotGenerationLastUsedSettings>) => {
        void saveShotGenerationLastUsedSettings({ model, size, vquality, ...patch })
            .catch((error) => console.error("保存上次镜头生成配置失败", error));
    };

    const handleSettingChange = (key: VideoConfigKey, value: string) => {
        if (key === "size") {
            setSize(value);
            rememberShotGenerationSettings({ size: value });
        } else if (key === "vquality") {
            setVquality(value);
            rememberShotGenerationSettings({ vquality: value });
        } else if (key === "videoSeconds") setVideoSeconds(value);
    };

    const previewShot = previewShotId ? shots.find((item) => item.id === previewShotId) || null : null;

    return (
        <>
        <Modal
            title={isBatch ? translate("comicDrama.batchVideoGenerationCountCountSelected", { value0: targetShots.length, value1: shots.length }) : translate("comicDrama.generateVideoForShotCount", { value0: String(activeShot?.shotNumber || 0).padStart(2, "0") })}
            open={open}
            onCancel={onClose}
            footer={null}
            width={isBatch ? 1040 : 820}
            destroyOnHidden
        >
            <div className="flex gap-4 py-2">
                {/* 左：镜头勾选与剧情提示词 */}
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-line)] pb-2">
                        {isBatch ? (
                            <Checkbox
                                indeterminate={targetShots.length > 0 && !allSelected}
                                checked={allSelected}
                                onChange={(e) => setSelectedIds(e.target.checked ? shots.map((shot) => shot.id) : [])}
                            >
                                <span className="text-xs font-medium text-[var(--studio-ink)]">{translate("comicDrama.selectShotsToGenerate")}</span>
                            </Checkbox>
                        ) : (
                            <span className="text-xs font-medium text-[var(--studio-ink)]">{translate("comicDrama.shotPrompt")}</span>
                        )}
                        <span className="text-[10px] text-[var(--studio-muted)]">
                            {isBatch
                                ? translate("comicDrama.countSelectedAdoptedPromptsCountCount", { value0: targetShots.length, value1: shotsWithPromptCount, value2: targetShots.length })
                                : finalVideoPrompt
                                    ? translate("comicDrama.adoptedVCount", { value0: finalVideoPrompt.versionNumber })
                                    : translate("comicDrama.noFinalPromptAdoptedYet")}
                        </span>
                    </div>

                    <div className="flex max-h-[62vh] flex-col gap-2 overflow-y-auto pr-1">
                        {shots.map((shot) => {
                            const shotPrompt = adoptedPrompts.get(shot.id);
                            const selected = !isBatch || selectedIds.includes(shot.id);
                            return (
                                <div
                                    key={shot.id}
                                    onClick={
                                        isBatch
                                            ? () =>
                                                  setSelectedIds((current) =>
                                                      selected ? current.filter((id) => id !== shot.id) : [...current, shot.id]
                                                  )
                                            : undefined
                                    }
                                    className={`rounded-lg border p-2.5 transition-colors ${
                                        isBatch ? "cursor-pointer hover:border-[var(--studio-line-strong)]" : ""
                                    } ${
                                        selected
                                            ? "border-[var(--studio-primary)] bg-[var(--studio-surface-soft)]"
                                            : "border-[var(--studio-line)] opacity-60"
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        {isBatch && (
                                            <Checkbox
                                                checked={selectedIds.includes(shot.id)}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) =>
                                                    setSelectedIds((current) =>
                                                        e.target.checked ? [...current, shot.id] : current.filter((id) => id !== shot.id)
                                                    )
                                                }
                                                aria-label={translate("comicDrama.selectShotCount", { value0: shot.shotNumber })}
                                            />
                                        )}
                                        <span className="font-mono text-xs font-semibold text-[var(--studio-ink)]">#{shot.shotNumber}</span>
                                        <span className="text-[10px] text-[var(--studio-muted)]">{productionParameterLabel(shot.shotSize || "", translate) || translate("comicDrama.shotSizeNotSet")}</span>
                                        <span className="text-[10px] text-[var(--studio-muted)]">{shot.durationSeconds}s</span>
                                        <div className="ml-auto flex items-center gap-1.5">
                                            {stalePromptShotIdSet.has(shot.id) ? (
                                                <>
                                                    <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                                                        参考图已变化
                                                    </span>
                                                    <Button
                                                        size="small"
                                                        type="link"
                                                        className="!h-auto !p-0 text-[11px]!"
                                                        icon={<Pencil className="size-3" />}
                                                        onClick={(e) => { e.stopPropagation(); openPromptEditor(shot.id, true); }}
                                                    >
                                                        修改最终提示词
                                                    </Button>
                                                </>
                                            ) : null}
                                            {shotsWithVideo.has(shot.id) ? (
                                                <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600">
                                                    {translate("comicDrama.videoAlreadyGeneratedRegeneratingWillOverwriteIt")}
                                                </span>
                                            ) : null}
                                            {shotPrompt ? (
                                                <>
                                                    <span className="text-[10px] text-[var(--studio-muted)]">{translate("comicDrama.promptVcount_1b1160", { value0: shotPrompt.versionNumber })}</span>
                                                    <Button
                                                        size="small"
                                                        type="text"
                                                        icon={<Maximize2 className="size-3" />}
                                                        title="放大查看最终提示词"
                                                        aria-label={`放大查看镜头 #${shot.shotNumber} 最终提示词`}
                                                        onClick={(e) => { e.stopPropagation(); openPromptEditor(shot.id, false); }}
                                                    />
                                                </>
                                            ) : (
                                                <>
                                                    <span className="text-[10px] text-amber-500">{translate("comicDrama.missingFinalPrompt")}</span>
                                                    <Button
                                                        size="small"
                                                        type="link"
                                                        className="!h-auto !p-0 text-[11px]!"
                                                        icon={<Sparkles className="size-3" />}
                                                        onClick={(e) => { e.stopPropagation(); handleComposeMissingPrompts([shot]); }}
                                                    >
                                                        AI 生成
                                                    </Button>
                                                    <Button
                                                        size="small"
                                                        type="link"
                                                        className="!h-auto !p-0 text-[11px]!"
                                                        icon={<Pencil className="size-3" />}
                                                        onClick={(e) => { e.stopPropagation(); openPromptEditor(shot.id, true); }}
                                                    >
                                                        填写
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    {/* 正文完整展示，过长时卡片内独立滚动；阻止冒泡，避免选中复制提示词时误切换勾选 */}
                                    <div
                                        onClick={(e) => e.stopPropagation()}
                                        className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap break-words pr-1 text-xs leading-5 text-[var(--studio-text)]"
                                    >
                                        {shotPrompt?.prompt || shot.visualDescription || translate("comicDrama.noPromptOrVisualDescription")}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* 右：生成配置 */}
                <div className="flex w-[420px] shrink-0 flex-col gap-4 border-l border-[var(--studio-line)] pl-4">
                    <div>
                        <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.generationModel")}</label>
                        <div className="mt-1">
                            <ModelPicker
                                config={config}
                                capability="video"
                                value={model}
                                onChange={(value) => {
                                    setModel(value);
                                    setEstimatedCredits(null);
                                    rememberShotGenerationSettings({ model: value });
                                }}
                                fullWidth
                            />
                        </div>
                    </div>

                    <div className="rounded-xl border border-[var(--studio-line)] p-3">
                        <VideoSettingsPanel
                            config={{
                                ...config,
                                // 面板按 config.videoModel 决定为哪个渠道模型展示比例/清晰度/时长，必须传入弹窗里选中的模型
                                videoModel: model || config.videoModel,
                                size,
                                vquality,
                                videoSeconds,
                                videoGenerationMode,
                            }}
                            onConfigChange={handleSettingChange}
                            theme={settingsTheme}
                            showTitle={false}
                            showGenerationMode={false}
                            // 批量时各镜头分镜时长不一致，无法用一个值代表，直接隐藏时长项
                            showDuration={!isBatch}
                            className="space-y-4 px-0 py-0"
                        />
                    </div>

                    <p className="text-xs text-[var(--studio-muted)]">
                        {referencesLoading ? "正在核对参考图片…" : referenceError ? "参考图片尚未核对成功" : isBatch
                            ? translate("comicDrama.countShotsSelectedCountWithReferenceImagesForImageTo", { value0: targetShots.length, value1: shotsWithReferenceCount, value2: targetShots.length - shotsWithReferenceCount })
                            : referenceCount > 0
                                ? translate("comicDrama.useCountGeneratedImagesAsReferencesImageToVideo", { value0: referenceCount })
                                : translate("comicDrama.noReferenceImageForThisShotItWillUseText")}
                    </p>

                    <div className="mt-auto flex flex-col gap-3 border-t border-[var(--studio-line)] pt-3">
                        {runningComposeOp ? (
                            <Alert
                                type="info"
                                showIcon
                                title={`正在合成最终提示词 (${runningComposeOp.completedCount}/${runningComposeOp.totalCount})`}
                                description="合成完成后将自动刷新提示词并重新计算视频报价，您可保持当前窗口打开。"
                            />
                        ) : null}
                        {missingPromptShots.length > 0 ? (
                            <Alert
                                type="warning"
                                showIcon
                                title={
                                    missingPromptShots.length === 1
                                        ? `镜头 #${String(missingPromptShots[0].shotNumber).padStart(2, "0")} 尚无已采用的最终提示词`
                                        : `镜头 ${missingPromptShots.slice(0, 3).map((item) => `#${String(item.shotNumber).padStart(2, "0")}`).join("、")}${missingPromptShots.length > 3 ? ` 等 ${missingPromptShots.length} 个镜头` : ""}尚无已采用的最终提示词`
                                }
                                description={
                                    <div className="space-y-2 text-xs">
                                        <div>
                                            生成视频前需要先为镜头生成或填写最终视频提示词，补齐后即可继续生成视频。
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<Sparkles className="size-3" />}
                                                onClick={() => handleComposeMissingPrompts(missingPromptShots)}
                                            >
                                                {missingPromptShots.length === 1 ? "AI 生成最终提示词" : `AI 补齐提示词 (${missingPromptShots.length})`}
                                            </Button>
                                            <Button
                                                size="small"
                                                icon={<Pencil className="size-3" />}
                                                onClick={() => openPromptEditor(missingPromptShots[0].id, true)}
                                            >
                                                手动填写
                                            </Button>
                                        </div>
                                    </div>
                                }
                            />
                        ) : null}
                        {missingPromptShots.length === 0 && staleTargetShots.length > 0 ? (
                            <Alert
                                type="warning"
                                showIcon
                                title={
                                    staleTargetShots.length === 1
                                        ? `镜头 #${String(staleTargetShots[0].shotNumber).padStart(2, "0")} 参考图片已变化`
                                        : `镜头 ${staleTargetShots.slice(0, 3).map((item) => `#${String(item.shotNumber).padStart(2, "0")}`).join("、")}${staleTargetShots.length > 3 ? ` 等 ${staleTargetShots.length} 个镜头` : ""}参考图片已变化`
                                }
                                description={
                                    <div className="space-y-2 text-xs">
                                        <div>
                                            可能在生成最终提示词后新增或更换了资产图。您可以直接点击下方确认继续使用原提示词生成，也可以先优化最终提示词后再生成。
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<Sparkles className="size-3" />}
                                                onClick={() => handleComposeMissingPrompts(staleTargetShots)}
                                            >
                                                一键 AI 重写 ({staleTargetShots.length})
                                            </Button>
                                            <Button
                                                size="small"
                                                icon={<Pencil className="size-3" />}
                                                onClick={() => openPromptEditor(staleTargetShots[0].id, true)}
                                            >
                                                手动修改
                                            </Button>
                                        </div>
                                    </div>
                                }
                            />
                        ) : null}
                        {missingPromptShots.length === 0 && (constraintIssue || estimateError || referenceError) ? (
                            <p role="alert" className="text-xs text-[var(--studio-danger)]">{constraintIssue || estimateError || referenceError}</p>
                        ) : null}
                        {/* 价格放在确认按钮正上方，用色块与大号数字提高可读性 */}
                        <div className="flex min-h-[52px] items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                            <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--studio-muted)]">
                                <Coins className="size-4 text-amber-500" />
                                {translate("comicDrama.estimatedTotal")}</span>
                            {estimating ? (
                                <span className="flex items-center gap-2 text-xs text-[var(--studio-muted)]">
                                    <Spin size="small" />
                                    {translate("comicDrama.calculating")}</span>
                            ) : estimatedCredits !== null ? (
                                <span className="text-xl font-semibold leading-none text-amber-500">
                                    {estimatedCredits}
                                    <span className="ml-1 text-xs font-normal">{translate("comicDrama.credits")}</span>
                                </span>
                            ) : (
                                <span className="text-xs text-[var(--studio-muted)]">
                                    {targetIds.length === 0
                                        ? translate("comicDrama.noShotsSelected")
                                        : missingPromptShots.length > 0
                                            ? "请先生成最终提示词"
                                            : translate("comicDrama.estimateFailed")}
                                </span>
                            )}
                        </div>

                        <div className="flex items-center justify-end">
                            <Space>
                                <Button onClick={onClose}>{translate("comicDrama.cancel")}</Button>
                                <Button
                                    type="primary"
                                    loading={generating}
                                    disabled={targetIds.length === 0 || Boolean(constraintIssue || estimateError || referenceError) || estimating || referencesLoading || estimatedCredits === null}
                                    icon={<Sparkles className="size-4" />}
                                    onClick={handleCreate}
                                >
                                    {isBatch ? translate("comicDrama.confirmBatchGenerationCount", { value0: targetShots.length }) : translate("comicDrama.confirmGeneration")}
                                </Button>
                            </Space>
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
        <FinalPromptPreviewModal
            open={Boolean(previewShot)}
            shot={previewShot}
            promptVersion={previewShot ? adoptedPrompts.get(previewShot.id) || null : null}
            defaultEditing={previewDefaultEditing}
            syncReferencesOnSave
            referenceChangedHint={
                previewShot && stalePromptShotIdSet.has(previewShot.id)
                    ? "该镜头的参考图片已变化：您可以直接调整下方提示词正文并点击「保存并采用」（会自动同步最新参考图说明），或点击「AI 重写」重新合成。"
                    : undefined
            }
            onComposePrompt={handleComposePromptFromModal}
            onClose={() => {
                setPreviewShotId(null);
                setPreviewDefaultEditing(false);
            }}
        />
        </>
    );
}
