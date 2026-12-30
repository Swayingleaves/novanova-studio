"use client";

import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";

import { useEffect, useState, type ReactNode } from "react";
import { App, Button, Modal, Select, Space } from "antd";
import { Sparkles } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { estimateComicDramaGeneration } from "@/services/api/comic-drama";
import { availableImageResolutions, resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import {
    assetImageShapeHint,
    getAssetGenSizeOptions,
    normalizeAssetGenSizeOption,
    parseAssetGenSizeOption,
} from "../lib/asset-image-options";
import {
    loadAssetImageLastUsedSettings,
    readAssetImageLastUsedSettingsCache,
    resolveAssetSizeBucket,
    saveAssetImageLastUsedSettings,
} from "../lib/shot-generation-last-used-settings";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaAssetType } from "../types";

/**
 * 批量生成资产图弹窗：选择模型、画质、清晰度、比例，弹出即按所选模型实时显示总积分，确认后一次性创建任务。
 * 资产库的批量生成与镜头清单的「生成本镜头资产」共用。
 */
export function AssetImageBatchModal({ open, versionIds, assetTypes, versionNameMap, focusOnSubmit = true, notice, onClose, onSubmitted }: {
    open: boolean;
    /** 要生成的资产版本，调用方已剔除生成中的版本。 */
    versionIds: string[];
    assetTypes: ComicDramaAssetType[];
    /** 目标载体ID -> 可读资产名称（如「陈钥」），用于对话框实时追踪卡片。 */
    versionNameMap?: Record<string, string>;
    /** 提交后是否自动展开并聚焦右侧 Nana助手，默认 true；抽屉内发起时可传 false。 */
    focusOnSubmit?: boolean;
    /** 目标数量之外的补充说明，如跳过的资产。 */
    notice?: ReactNode;
    onClose: () => void;
    onSubmitted?: () => void;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const { handleGenerationError } = useComicDramaErrorGuide();
    const config = useEffectiveConfig();
    const workspace = useComicDramaStore((state) => state.workspace);
    const createGenerationTask = useComicDramaStore((state) => state.createGenerationTask);
    const recordMediaTrackerCard = useComicDramaStore((state) => state.recordMediaTrackerCard);
    const [model, setModel] = useState("");
    const [quality, setQuality] = useState("medium");
    const [resolution, setResolution] = useState("2K");
    const [size, setSize] = useState("1:1");
    const [credits, setCredits] = useState<CreditAmount | null>(null);
    const [estimating, setEstimating] = useState(false);
    const [generating, setGenerating] = useState(false);
    const aspectRatio = workspace?.settings.aspectRatio || "";
    const typesKey = assetTypes.join(",");
    const idsKey = versionIds.join(",");
    const sizeBucket = resolveAssetSizeBucket(assetTypes);

    // 预热上次资产图生成配置，打开弹窗时可立即恢复。
    useEffect(() => {
        void loadAssetImageLastUsedSettings().catch(() => undefined);
    }, []);

    // 每次打开优先沿用上次选择的模型、画质、清晰度以及当前资产类别的比例；无记录或模型已失效时回落默认值。
    useEffect(() => {
        if (!open) return;
        const apply = (lastUsed: ReturnType<typeof readAssetImageLastUsedSettingsCache>) => {
            const types = typesKey ? (typesKey.split(",") as ComicDramaAssetType[]) : [];
            const bucket = resolveAssetSizeBucket(types);
            const nextModel = lastUsed.model && config.imageModels.includes(lastUsed.model) ? lastUsed.model : config.imageModel || "";
            setModel(nextModel);
            setQuality(lastUsed.quality || config.quality || "medium");
            setResolution(
                resolveSupportedImageResolution(
                    config.modelCosts,
                    nextModel,
                    lastUsed.resolution || config.imageResolution || "2K",
                ),
            );
            setSize(normalizeAssetGenSizeOption(lastUsed.sizeByCategory?.[bucket], types, aspectRatio));
        };
        const cached = readAssetImageLastUsedSettingsCache();
        if (cached.model || cached.quality || cached.resolution || cached.sizeByCategory) {
            apply(cached);
        } else {
            apply({});
            void loadAssetImageLastUsedSettings().then((loaded) => apply(loaded)).catch(() => undefined);
        }
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    const rememberAssetSettings = (patch: { model?: string; quality?: string; resolution?: string; size?: string }) => {
        void saveAssetImageLastUsedSettings({
            ...patch,
            ...(patch.size ? { sizeBucket } : {}),
        }).catch(() => undefined);
    };

    // 弹窗打开后按当前所选参数实时估算总积分
    useEffect(() => {
        if (!open || !model || !workspace || versionIds.length === 0) {
            setCredits(null);
            return;
        }
        let cancelled = false;
        setEstimating(true);
        const parsedSize = parseAssetGenSizeOption(size);
        estimateComicDramaGeneration({
            projectId: workspace.projectId,
            targetType: "assetVersion",
            targetIds: versionIds,
            model,
            settings: {
                mediaType: "image",
                quality,
                resolution,
                size: parsedSize.size,
                ...(parsedSize.sceneViewMode ? { sceneViewMode: parsedSize.sceneViewMode } : {}),
            },
        })
            .then((res) => { if (!cancelled) setCredits(res.estimatedCredits); })
            .catch(() => { if (!cancelled) setCredits(null); })
            .finally(() => { if (!cancelled) setEstimating(false); });
        return () => { cancelled = true; };
    }, [open, model, quality, resolution, size, idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleGenerate = async () => {
        if (!model) {
            message.warning(translate("comicDrama.selectAGenerationModelFirst"));
            return;
        }
        if (versionIds.length === 0) {
            message.warning(translate("comicDrama.noneOfTheSelectedAssetsHaveVersions"));
            return;
        }
        if (!workspace?.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空", { onBeforeNavigate: onClose });
            return;
        }
        setGenerating(true);
        try {
            const parsedSize = parseAssetGenSizeOption(size);
            const result = await createGenerationTask({
                targetType: "assetVersion",
                targetIds: versionIds,
                model,
                settings: {
                    mediaType: "image",
                    quality,
                    resolution,
                    size: parsedSize.size,
                    ...(parsedSize.sceneViewMode ? { sceneViewMode: parsedSize.sceneViewMode } : {}),
                },
            });
            const charged = creditAmount(result.chargedCredits ?? 0);
            recordMediaTrackerCard(
                {
                    mediaType: "image",
                    modelLabel: modelOptionName(model),
                    chargedCredits: charged.greaterThan(0) ? creditText(charged) : undefined,
                    items: result.mediaResults.map((item, idx) => ({
                        mediaId: item.id,
                        targetId: item.targetId,
                        name: versionNameMap?.[item.targetId] || `资产图 #${idx + 1}`,
                    })),
                },
                { focus: focusOnSubmit },
            );
            message.success(translate("comicDrama.createdCountAssetImageTasksCheckProgressInTheMedia", { value0: result.taskCount }));
            onSubmitted?.();
            onClose();
        } catch (error) {
            handleGenerationError(error, { onBeforeNavigate: onClose });
        } finally {
            setGenerating(false);
        }
    };

    const sharedType = assetTypes.length > 0 && assetTypes.every((item) => item === assetTypes[0]) ? assetTypes[0] : null;
    const modalTitle = sharedType === "character"
        ? "批量生成人物资产图"
        : sharedType === "scene"
            ? "批量生成场景资产图"
            : sharedType === "prop"
                ? "批量生成道具资产图"
                : translate("comicDrama.generateAssetImagesInBatch");

    const parsedSize = parseAssetGenSizeOption(size);
    const resolutionOptions = availableImageResolutions(config.modelCosts, model);

    return (
        <Modal title={modalTitle} open={open} onCancel={onClose} footer={null} width={600} mask={{ closable: true }}>
            <div className="flex flex-col gap-4 py-2">
                <div className="rounded-lg bg-[var(--studio-panel-solid)] p-3 text-xs leading-5 text-[var(--studio-muted)]">
                    {translate("comicDrama.batchAssetTargets", { value0: versionIds.length })}
                    {notice}
                </div>
                <div>
                    <label className="block text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.generationModel")}</label>
                    <div className="mt-1">
                        <ModelPicker
                            config={config}
                            capability="image"
                            value={model}
                            onChange={(val) => {
                                setModel(val);
                                const nextResolution = resolveSupportedImageResolution(config.modelCosts, val, resolution);
                                if (nextResolution !== resolution) {
                                    setResolution(nextResolution);
                                    rememberAssetSettings({ model: val, resolution: nextResolution });
                                } else {
                                    rememberAssetSettings({ model: val });
                                }
                            }}
                            fullWidth
                        />
                    </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                    <div>
                        <label className="block text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.imageQuality")}</label>
                        <Select
                            className="mt-1 w-full!"
                            value={quality}
                            onChange={(val) => {
                                setQuality(val);
                                rememberAssetSettings({ quality: val });
                            }}
                            options={[
                                { value: "low", label: translate("comicDrama.lowQuality") },
                                { value: "medium", label: translate("comicDrama.standardQuality") },
                                { value: "high", label: translate("comicDrama.highQuality") },
                            ]}
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.resolution")}</label>
                        <Select
                            className="mt-1 w-full!"
                            value={resolution}
                            onChange={(val) => {
                                setResolution(val);
                                rememberAssetSettings({ resolution: val });
                            }}
                            options={resolutionOptions.map((value) => ({ value, label: value }))}
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.aspectRatio")}</label>
                        <Select
                            className="mt-1 w-full!"
                            value={size}
                            onChange={(val) => {
                                setSize(val);
                                rememberAssetSettings({ size: val });
                            }}
                            options={getAssetGenSizeOptions(translate, assetTypes)}
                            popupMatchSelectWidth={false}
                        />
                    </div>
                </div>
                <div className="rounded-lg bg-[var(--studio-panel-solid)] p-3 text-xs leading-5 text-[var(--studio-muted)]">
                    {translate("comicDrama.theServerBuildsPromptsFromAssetAndVersionNames_bcf6cd", {
                        value0: workspace?.settings.visualStyle || translate("comicDrama.notSet_55a04b"),
                        value1: assetImageShapeHint(assetTypes, translate, parsedSize.sceneViewMode),
                    })}
                </div>
                <div className="mt-2 flex items-center justify-between border-t border-[var(--studio-line)] pt-3">
                    <div className="text-xs text-[var(--studio-muted)]">
                        {estimating ? "…" : credits !== null ? (
                            <span>{translate("comicDrama.estimatedCost_4225d2")}<strong className="text-[var(--studio-warning)]">{credits}</strong> {translate("comicDrama.credits")}</span>
                        ) : null}
                    </div>
                    <Space>
                        <Button onClick={onClose}>{translate("comicDrama.cancel")}</Button>
                        <Button type="primary" loading={generating} disabled={versionIds.length === 0} icon={<Sparkles className="size-4" />} onClick={handleGenerate}>
                            {translate("comicDrama.generateCountImages_4f0a0a", { value0: versionIds.length })}
                        </Button>
                    </Space>
                </div>
            </div>
        </Modal>
    );
}
