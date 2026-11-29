"use client";

import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Modal, Progress, Radio, Select, Space, Tabs, Tag } from "antd";
import { CheckCircle2, Clapperboard, Film, Layers, Pencil, Play, Sparkles } from "lucide-react";

import { ModelPicker } from "@/features/settings/components/model-picker";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { estimateComicDramaGeneration } from "@/services/api/comic-drama";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import {
    loadShotGenerationLastUsedSettings,
    loadShotImageLastUsedSettings,
    readShotGenerationLastUsedSettingsCache,
    readShotImageLastUsedSettingsCache,
    saveShotGenerationLastUsedSettings,
    saveShotImageLastUsedSettings,
} from "../lib/shot-generation-last-used-settings";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaBatchTask } from "../types";

type BatchGenerationModalProps = {
    open: boolean;
    onClose: () => void;
};

/** P1 批量生产计划与进度监控弹窗。 */
export function BatchGenerationModal({ open, onClose }: BatchGenerationModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const { handleGenerationError } = useComicDramaErrorGuide();
    const config = useEffectiveConfig();
    const workspace = useComicDramaStore((state) => state.workspace);
    const createBatchTask = useComicDramaStore((state) => state.createBatchTask);
    const navigateToFieldHighlight = useComicDramaStore((state) => state.navigateToFieldHighlight);

    const [activeTab, setActiveTab] = useState<string>("create");
    const [scopeType, setScopeType] = useState<string>("uncompleted");
    const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>("");
    const [taskType, setTaskType] = useState<"image" | "video">("image");
    const [model, setModel] = useState<string>("");
    const [aspectRatio, setAspectRatio] = useState<string>(workspace?.settings.aspectRatio || "16:9");
    const [submitting, setSubmitting] = useState(false);
    const [stalePromptShotIds, setStalePromptShotIds] = useState<string[]>([]);

    useEffect(() => {
        void loadShotGenerationLastUsedSettings().catch(() => undefined);
        void loadShotImageLastUsedSettings().catch(() => undefined);
    }, []);

    const applyLastUsedForTaskType = (type: "image" | "video") => {
        const lastVideo = readShotGenerationLastUsedSettingsCache();
        const lastImage = readShotImageLastUsedSettingsCache();
        if (type === "video") {
            setModel(lastVideo.model && config.videoModels.includes(lastVideo.model) ? lastVideo.model : config.videoModel || "");
            setAspectRatio(lastVideo.size && ["9:16", "16:9", "1:1"].includes(lastVideo.size)
                ? lastVideo.size
                : workspace?.settings.aspectRatio || "16:9");
        } else {
            setModel(lastImage.model && config.imageModels.includes(lastImage.model) ? lastImage.model : config.imageModel || "");
            setAspectRatio(lastImage.size && ["9:16", "16:9", "1:1"].includes(lastImage.size)
                ? lastImage.size
                : workspace?.settings.aspectRatio || "16:9");
        }
    };

    // 打开弹窗时优先恢复上次选择的模型与比例，无记录时跟随项目生产设置的画面方向
    useEffect(() => {
        if (!open) return;
        applyLastUsedForTaskType(taskType);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const rememberBatchSelection = (nextType: "image" | "video", patch: { model?: string; aspectRatio?: string }) => {
        if (nextType === "video") {
            const prev = readShotGenerationLastUsedSettingsCache();
            void saveShotGenerationLastUsedSettings({
                model: patch.model ?? (model || prev.model || ""),
                size: patch.aspectRatio ?? (aspectRatio || prev.size || ""),
                vquality: prev.vquality || config.vquality || "720p",
            }).catch(() => undefined);
        } else {
            void saveShotImageLastUsedSettings({
                ...(patch.model !== undefined ? { model: patch.model } : {}),
                ...(patch.aspectRatio !== undefined ? { size: patch.aspectRatio } : {}),
            }).catch(() => undefined);
        }
    };

    const shots = workspace?.shots || [];
    const episodes = workspace?.scriptProject?.episodes || [];
    const batchTasks = workspace?.batchTasks || [];

    // Target shots based on scope
    const targetShots = useMemo(() => {
        if (scopeType === "all") return shots;
        if (scopeType === "episode" && selectedEpisodeId) {
            return shots.filter((s) => s.sourceEpisodeId === selectedEpisodeId);
        }
        // Default: uncompleted shots only
        return shots.filter((s) => s.productionStatus !== "completed");
    }, [shots, scopeType, selectedEpisodeId]);

    const targetIds = useMemo(() => targetShots.map((s) => s.id), [targetShots]);
    const targetIdsKey = targetIds.join(",");

    // 批量生成视频时检测是否存在参考图片已变化的镜头，给出非阻断提示和修改最终提示词入口
    useEffect(() => {
        if (!open || taskType !== "video" || !workspace?.projectId || !model || targetIds.length === 0) {
            setStalePromptShotIds([]);
            return;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            estimateComicDramaGeneration({
                projectId: workspace.projectId,
                targetType: "shot",
                targetIds,
                model,
                settings: { mediaType: "video", size: aspectRatio },
            })
                .then((res) => {
                    if (!cancelled) setStalePromptShotIds(res.stalePromptShotIds || []);
                })
                .catch(() => {
                    if (!cancelled) setStalePromptShotIds([]);
                });
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [open, taskType, workspace?.projectId, model, targetIdsKey, aspectRatio, targetIds]);

    const adoptedPromptShotIdSet = useMemo(
        () => new Set((workspace?.promptVersions || []).filter((item) => item.status === "adopted").map((item) => item.shotId)),
        [workspace?.promptVersions],
    );
    const missingPromptTargetShots = useMemo(
        () => targetShots.filter((shot) => !adoptedPromptShotIdSet.has(shot.id)),
        [targetShots, adoptedPromptShotIdSet],
    );

    const staleTargetShots = useMemo(() => {
        const staleSet = new Set(stalePromptShotIds);
        return targetShots.filter((shot) => staleSet.has(shot.id));
    }, [targetShots, stalePromptShotIds]);

    const handleCreateBatch = async () => {
        if (targetIds.length === 0) {
            message.warning(translate("comicDrama.noShotsInThisRangeNeedGeneration"));
            return;
        }
        if (!model) {
            message.warning(translate("comicDrama.selectAGenerationModel"));
            return;
        }

        setSubmitting(true);
        try {
            await createBatchTask({
                scope: scopeType,
                targetIds,
                taskType,
                model,
                settings: {
                    mediaType: taskType,
                    // 后端与各家适配器读 size 而不是 aspectRatio
                    size: aspectRatio,
                },
            });
            message.success(translate("comicDrama.batchTaskCreatedForCountShots", { value0: targetIds.length }));
            setActiveTab("monitor");
        } catch (error) {
            handleGenerationError(error, { onBeforeNavigate: onClose });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            title={
                <div className="flex items-center gap-2">
                    <Layers className="size-5 text-[var(--studio-primary)]" />
                    <span>{translate("comicDrama.batchProduction")}</span>
                </div>
            }
            open={open}
            onCancel={onClose}
            footer={null}
            width={640}
        >
            <Tabs
                activeKey={activeTab}
                onChange={setActiveTab}
                items={[
                    {
                        key: "create",
                        label: translate("comicDrama.startBatchGeneration"),
                        children: (
                            <div className="flex flex-col gap-4 py-2">
                                <Alert
                                    type="info"
                                    showIcon
                                    title={translate("comicDrama.batchTasksGenerateMediaInShotOrder")}
                                    description={translate("comicDrama.generationUsesEachShotSAdoptedPromptCompletedShotsAre")}
                                />

                                <div>
                                    <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.generationRange")}</label>
                                    <Select
                                        className="mt-1 w-full"
                                        value={scopeType}
                                        onChange={(val) => {
                                            setScopeType(val);
                                            if (val === "episode" && !selectedEpisodeId) {
                                                setSelectedEpisodeId(episodes[0]?.id || "");
                                            }
                                        }}
                                        options={[
                                            { value: "uncompleted", label: translate("comicDrama.unfinishedShotsCount", { value0: shots.filter((s) => s.productionStatus !== "completed").length }) },
                                            { value: "all", label: translate("comicDrama.allShotsCount", { value0: shots.length }) },
                                            { value: "episode", label: translate("comicDrama.generateByEpisode") },
                                        ]}
                                    />
                                </div>

                                {scopeType === "episode" && (
                                    <div>
                                        <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.selectEpisode")}</label>
                                        <Select
                                            className="mt-1 w-full"
                                            value={selectedEpisodeId}
                                            onChange={setSelectedEpisodeId}
                                            options={episodes.map((ep) => ({
                                                value: ep.id,
                                                label: translate("comicDrama.episodeCountCount", { value0: ep.episodeNumber, value1: ep.title || translate("comicDrama.untitled") }),
                                            }))}
                                        />
                                    </div>
                                )}

                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.mediaType")}</label>
                                        <Select
                                            className="mt-1 w-full"
                                            value={taskType}
                                            onChange={(val: "image" | "video") => {
                                                setTaskType(val);
                                                applyLastUsedForTaskType(val);
                                            }}
                                            options={[
                                                { value: "image", label: translate("comicDrama.storyboardImage") },
                                                { value: "video", label: translate("comicDrama.shotVideo") },
                                            ]}
                                        />
                                    </div>

                                    <div>
                                        <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.aspectRatio")}</label>
                                        <Select
                                            className="mt-1 w-full"
                                            value={aspectRatio}
                                            onChange={(val) => {
                                                setAspectRatio(val);
                                                rememberBatchSelection(taskType, { aspectRatio: val });
                                            }}
                                            options={[
                                                { value: "9:16", label: translate("comicDrama.message916Portrait") },
                                                { value: "16:9", label: translate("comicDrama.message169Landscape") },
                                                { value: "1:1", label: translate("comicDrama.message11Square") },
                                            ]}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.generationModel")}</label>
                                    <div className="mt-1">
                                        <ModelPicker
                                            config={config}
                                            capability={taskType === "video" ? "video" : "image"}
                                            value={model}
                                            onChange={(val) => {
                                                setModel(val);
                                                rememberBatchSelection(taskType, { model: val });
                                            }}
                                            fullWidth
                                        />
                                    </div>
                                </div>

                                {missingPromptTargetShots.length > 0 ? (
                                    <Alert
                                        type="warning"
                                        showIcon
                                        title={
                                            missingPromptTargetShots.length === 1
                                                ? `镜头 #${String(missingPromptTargetShots[0].shotNumber).padStart(2, "0")} 尚无已采用的最终提示词`
                                                : `镜头 ${missingPromptTargetShots.slice(0, 3).map((item) => `#${String(item.shotNumber).padStart(2, "0")}`).join("、")}${missingPromptTargetShots.length > 3 ? ` 等 ${missingPromptTargetShots.length} 个镜头` : ""}尚无已采用的最终提示词`
                                        }
                                        description={
                                            <div className="space-y-2 text-xs">
                                                <div>
                                                    批量生成前需要先为这些镜头生成或填写最终提示词，补齐后即可发起生成。
                                                </div>
                                                <div>
                                                    <Button
                                                        size="small"
                                                        type="primary"
                                                        icon={<Sparkles className="size-3" />}
                                                        onClick={() => {
                                                            onClose();
                                                            navigateToFieldHighlight({
                                                                area: "inspector",
                                                                field: "finalPrompt",
                                                                shotId: missingPromptTargetShots[0].id,
                                                            });
                                                        }}
                                                    >
                                                        去生成最终提示词
                                                    </Button>
                                                </div>
                                            </div>
                                        }
                                    />
                                ) : null}

                                {missingPromptTargetShots.length === 0 && staleTargetShots.length > 0 ? (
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
                                                    可能在生成最终提示词后新增或更换了资产图。您可以直接开始批量生成（沿用原提示词正文），也可以先修改最终提示词后再生成。
                                                </div>
                                                <div>
                                                    <Button
                                                        size="small"
                                                        icon={<Pencil className="size-3" />}
                                                        onClick={() => {
                                                            onClose();
                                                            navigateToFieldHighlight({
                                                                area: "inspector",
                                                                field: "finalPrompt",
                                                                shotId: staleTargetShots[0].id,
                                                            });
                                                        }}
                                                    >
                                                        修改最终提示词
                                                    </Button>
                                                </div>
                                            </div>
                                        }
                                    />
                                ) : null}

                                <div className="mt-3 flex items-center justify-between border-t border-[var(--studio-line)] pt-3">
                                    <span className="text-xs text-[var(--studio-muted)]">
                                        {translate("comicDrama.targets")}<strong className="text-[var(--studio-ink)]">{targetIds.length}</strong> {translate("comicDrama.shots")}</span>
                                    <Button
                                        type="primary"
                                        loading={submitting}
                                        disabled={targetIds.length === 0}
                                        icon={<Sparkles className="size-4" />}
                                        onClick={handleCreateBatch}
                                    >
                                        {translate("comicDrama.startBatchGeneration_77cd21")}</Button>
                                </div>
                            </div>
                        ),
                    },
                    {
                        key: "monitor",
                        label: translate("comicDrama.progressCount", { value0: batchTasks.length }),
                        children: (
                            <div className="flex flex-col gap-3 py-2">
                                {batchTasks.length === 0 ? (
                                    <div className="py-8 text-center text-xs text-[var(--studio-muted)]">
                                        {translate("comicDrama.noBatchProductionTasksYet")}</div>
                                ) : (
                                    batchTasks.map((task) => {
                                        const percent =
                                            task.totalCount > 0
                                                ? Math.round((task.completedCount / task.totalCount) * 100)
                                                : 0;

                                        return (
                                            <div
                                                key={task.id}
                                                className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4 shadow-sm"
                                            >
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <Tag color={task.batchType === "video" ? "purple" : "blue"}>
                                                            {task.batchType === "video" ? translate("comicDrama.videoBatch") : translate("comicDrama.imageBatch")}
                                                        </Tag>
                                                        <span className="font-semibold text-[var(--studio-ink)]">{translate("comicDrama.countShots_cfb6a3", { value0: task.totalCount })}</span>
                                                    </div>
                                                    <Tag
                                                        color={
                                                            task.status === "completed"
                                                                ? "success"
                                                                : task.status === "failed"
                                                                  ? "error"
                                                                  : "processing"
                                                        }
                                                    >
                                                        {task.status === "completed"
                                                            ? translate("comicDrama.allCompleted")
                                                            : task.status === "failed"
                                                              ? translate("comicDrama.failed")
                                                              : translate("comicDrama.queued")}
                                                    </Tag>
                                                </div>

                                                <div className="mt-3">
                                                    <Progress percent={percent} size="small" />
                                                </div>

                                                <div className="mt-2 flex items-center justify-between text-xs text-[var(--studio-muted)]">
                                                    <span>{translate("comicDrama.completedCountQueuedCountFailedCount_991ddb", { value0: task.completedCount, value1: task.queuedCount, value2: task.failedCount })}</span>
                                                    <span>{translate("comicDrama.estimatedCostCountCredits_715a6a", { value0: task.estimatedCredits })}</span>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        ),
                    },
                ]}
            />
        </Modal>
    );
}
