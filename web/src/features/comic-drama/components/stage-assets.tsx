"use client";

import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";


import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useMemo, useState } from "react";
import { App, Button, Card, Checkbox, Drawer, Empty, Form, Image, Input, Modal, Radio, Select, Skeleton, Space, Tabs, Tag, Tooltip } from "antd";
import { Bot, Check, Copy, Download, ExternalLink, ImagePlus, Layers, Loader2, Plus, RefreshCw, Sparkles, Trash2, User, Video, X } from "lucide-react";
import { saveAs } from "file-saver";

import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { estimateComicDramaGeneration, listComicDramaAssetVersions } from "@/services/api/comic-drama";
import { availableImageResolutions, resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { downloadMedia, resolveMediaBlob } from "@/features/storage/services/media-download";
import { applyAiWatermark } from "@/features/watermark/lib/apply-watermark";
import { useWatermarkStore } from "@/features/watermark/stores/use-watermark-store";
import { createZip } from "@/shared/lib/zip";
import { AssetDeleteImpactModal } from "./asset-delete-impact-modal";
import { AssetFormDrawer } from "./asset-form-drawer";
import { AssetImageBatchModal } from "./asset-image-batch-modal";
import {
    assetImageShapeHint,
    getAssetGenSizeOptions,
    normalizeAssetGenSizeOption,
    parseAssetGenSizeOption,
} from "../lib/asset-image-options";
import {
    buildAssetImageFileName,
    collectDownloadableAssetImages,
    dedupeZipEntryName,
    resolveAssetPrimaryImage,
    resolveAssetVersionImageSource,
    sanitizeFileNameSegment,
    type DownloadableAssetImage,
} from "../lib/asset-image-download";
import {
    loadAssetImageLastUsedSettings,
    readAssetImageLastUsedSettingsCache,
    saveAssetImageLastUsedSettings,
} from "../lib/shot-generation-last-used-settings";
import { useMediaAutoRefresh } from "../hooks/use-media-auto-refresh";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import { usePendingImpactTargets } from "../hooks/use-pending-impact-targets";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type {
    ComicDramaAsset,
    ComicDramaAssetInput,
    ComicDramaAssetType,
    ComicDramaAssetVersion,
    ComicDramaAssetVersionInput,
    ComicDramaMediaResult,
} from "../types";

const getAssetTypeConfig = (translate = translateMessage): Record<ComicDramaAssetType, { label: string; color: string }> => ({
    character: { label: translate("comicDrama.character"), color: "blue" },
    scene: { label: translate("comicDrama.scene"), color: "green" },
    prop: { label: translate("comicDrama.prop"), color: "purple" },
});

/** 资产版本变体类型文案。 */
const getVariantTypeLabels = (translate = translateMessage): Record<string, string> => ({
    default: translate("comicDrama.defaultBaseline"),
    costume: translate("comicDrama.costumeChange"),
    age: translate("comicDrama.agePeriod"),
    weather: translate("comicDrama.lightingWeather"),
    status: translate("comicDrama.damageTransformation"),
});

/** 版本表单只维护可编辑字段，其余字段在提交时补齐；外观描述统一取资产描述，不在版本表单里单独编辑。 */
type AssetVersionFormValues = Pick<ComicDramaAssetVersionInput, "id" | "versionName" | "variantType" | "appearanceDescription">;

/** 生成一个不会与历史版本冲突的版本标识。 */
function newVersionId(): string {
    return `ver_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 资产缩略图骨架屏：SkeletonNode 的 style 落在内层、styles.root 落在外层，两层都要给尺寸才能铺满父容器。 */
function ThumbSkeleton() {
    const translate = useTranslation();
    const fill = { width: "100%", height: "100%" };
    return <Skeleton.Image active styles={{ root: fill, content: fill }} />;
}

/** 读取某个资产版本已生成图片或手动上传参考图的预览地址。 */
function resolveVersionImageUrl(version: ComicDramaAssetVersion, media: ComicDramaMediaResult[]): string {
    return resolveAssetVersionImageSource(version, media)?.url || "";
}

/** 读取某个资产名下最新一张已完成生成或上传的图片地址。 */
function resolveAssetImageUrl(versions: ComicDramaAssetVersion[], media: ComicDramaMediaResult[]): string {
    for (const version of versions) {
        const url = resolveVersionImageUrl(version, media);
        if (url) return url;
    }
    return "";
}

/** 资产图任务是否还在排队或生成中。 */
function isRunningAssetImage(media: ComicDramaMediaResult): boolean {
    return media.status === "queued" || media.status === "processing";
}

/** 某个资产版本是否已有排队或生成中的资产图任务。 */
function versionHasRunningImage(versionId: string, media: ComicDramaMediaResult[]): boolean {
    return media.some((item) => item.targetType === "assetVersion" && item.targetId === versionId && isRunningAssetImage(item));
}

/** 资产下任一版本是否正在生成资产图。 */
function assetHasRunningImage(versions: ComicDramaAssetVersion[], media: ComicDramaMediaResult[]): boolean {
    return versions.some((version) => versionHasRunningImage(version.id, media));
}

/** 单次生成最多引用的已有资产图数量，与服务端限制一致。 */
const MAX_REFERENCE_ASSET_IMAGES = 8;

/** 已经生成出图片、可以作为图生图参考的资产版本。 */
type ReferenceAssetImage = {
    versionId: string;
    name: string;
    assetType: ComicDramaAssetType;
    url: string;
};

/** 按资产当前顺序收集各版本最新一张已完成图片。 */
function listReferenceAssetImages(
    assets: ComicDramaAsset[],
    versionsByAsset: Record<string, ComicDramaAssetVersion[]>,
    media: ComicDramaMediaResult[],
): ReferenceAssetImage[] {
    const images: ReferenceAssetImage[] = [];
    for (const asset of assets) {
        for (const version of versionsByAsset[asset.id] || []) {
            const url = resolveVersionImageUrl(version, media);
            if (!url) continue;
            images.push({
                versionId: version.id,
                name: `${asset.name} · ${version.versionName}`,
                assetType: asset.assetType,
                url,
            });
        }
    }
    return images;
}

/** 视觉资产与多版本管理阶段视图。 */
export function StageAssets() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const { handleGenerationError } = useComicDramaErrorGuide();
    const config = useEffectiveConfig();
    const pendingImpactTargets = usePendingImpactTargets();
    const workspace = useComicDramaStore((state) => state.workspace);
    const saveAsset = useComicDramaStore((state) => state.saveAsset);
    const saveAssetVersion = useComicDramaStore((state) => state.saveAssetVersion);
    const createGenerationTask = useComicDramaStore((state) => state.createGenerationTask);
    const recordMediaTrackerCard = useComicDramaStore((state) => state.recordMediaTrackerCard);

    const [typeFilter, setTypeFilter] = useState<string>("all");
    const [searchKeyword, setSearchKeyword] = useState<string>("");

    // Asset editing drawer
    const [assetDrawerOpen, setAssetDrawerOpen] = useState(false);
    const [editingAsset, setEditingAsset] = useState<ComicDramaAsset | null>(null);
    const [createAssetType, setCreateAssetType] = useState<ComicDramaAssetType>("character");
    const [versionsReloadNonce, setVersionsReloadNonce] = useState(0);
    const [deleteTargets, setDeleteTargets] = useState<ComicDramaAsset[]>([]);

    // Version management drawer
    const [versionDrawerOpen, setVersionDrawerOpen] = useState(false);
    const [activeAssetForVersions, setActiveAssetForVersions] = useState<ComicDramaAsset | null>(null);
    const [editingVersion, setEditingVersion] = useState<ComicDramaAssetVersion | null>(null);
    const [versionForm] = Form.useForm<AssetVersionFormValues>();

    // AI asset image generation modal
    const [genModalOpen, setGenModalOpen] = useState(false);
    const [targetVersion, setTargetVersion] = useState<ComicDramaAssetVersion | null>(null);
    const [targetAsset, setTargetAsset] = useState<ComicDramaAsset | null>(null);
    const [genModel, setGenModel] = useState<string>("");
    const [genQuality, setGenQuality] = useState<string>("medium");
    const [genResolution, setGenResolution] = useState<string>("2K");
    const [genSize, setGenSize] = useState<string>("1:1");
    const [generating, setGenerating] = useState(false);
    const [estimatedCredits, setEstimatedCredits] = useState<CreditAmount | null>(null);
    const [useReferenceAssets, setUseReferenceAssets] = useState(false);
    const [referenceVersionIds, setReferenceVersionIds] = useState<string[]>([]);
    const [referencePickerOpen, setReferencePickerOpen] = useState(false);
    const [referencePickerIds, setReferencePickerIds] = useState<string[]>([]);
    const [referenceKeyword, setReferenceKeyword] = useState("");

    // 真实资产版本与媒体状态同步
    const [versionsByAsset, setVersionsByAsset] = useState<Record<string, ComicDramaAssetVersion[]>>({});
    const [versionsLoaded, setVersionsLoaded] = useState(false);
    const [syncing, setSyncing] = useState(false);

    // 批量生成资产图
    const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
    const [batchModalOpen, setBatchModalOpen] = useState(false);
    const [quickBatchType, setQuickBatchType] = useState<ComicDramaAssetType | null>(null);
    // 资产图下载状态（放在所有早期 return 之前，保证 Hook 顺序稳定）
    const [downloadingVersionIds, setDownloadingVersionIds] = useState<string[]>([]);
    const [batchDownloading, setBatchDownloading] = useState(false);
    const assets = useMemo(() => workspace?.assets || [], [workspace]);
    const mediaList = useMemo(() => workspace?.media || [], [workspace]);
    const shots = workspace?.shots;
    const scriptProject = workspace?.scriptProject;
    const workspaceId = workspace?.projectId;

    // 只关心资产图的生成进度：镜头等其他媒体在跑时不必在资产库轮询
    const assetMedia = useMemo(() => mediaList.filter((item) => item.targetType === "assetVersion"), [mediaList]);
    const { autoRefreshing, runningCount, lastSyncedAt, syncNow } = useMediaAutoRefresh(assetMedia);

    // 载入全部资产的真实版本，卡片缩略图与版本抽屉共用同一份数据
    useEffect(() => {
        if (!workspaceId) return;
        let cancelled = false;
        Promise.all(assets.map(async (asset) => [asset.id, await listComicDramaAssetVersions(workspaceId, asset.id)] as const))
            .then((entries) => {
                if (!cancelled) setVersionsByAsset(Object.fromEntries(entries));
            })
            .catch(() => {
                if (!cancelled) message.error(translate("comicDrama.couldNotLoadAssetVersions"));
            })
            .finally(() => {
                if (!cancelled) setVersionsLoaded(true);
            });
        return () => {
            cancelled = true;
        };
    }, [workspaceId, assets, versionsReloadNonce, message]);

    // 从镜头清单跳转而来：展开全部资产，滚动到目标卡片并短暂高亮
    const focusAssetVersionId = useComicDramaStore((state) => state.focusAssetVersionId);
    const focusAssetVersion = useComicDramaStore((state) => state.focusAssetVersion);
    const [highlightAssetId, setHighlightAssetId] = useState<string | null>(null);
    useEffect(() => {
        if (!focusAssetVersionId || !versionsLoaded) return;
        const target = Object.entries(versionsByAsset).find(([, versions]) => versions.some((version) => version.id === focusAssetVersionId));
        focusAssetVersion(null);
        if (!target) return;
        setTypeFilter("all");
        setSearchKeyword("");
        setHighlightAssetId(target[0]);
        setTimeout(() => document.getElementById(`asset-card-${target[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
        setTimeout(() => setHighlightAssetId(null), 2500);
    }, [focusAssetVersionId, versionsLoaded, versionsByAsset, focusAssetVersion]);

    // 同一镜头引用同一资产的多个版本只计一次，与卡片上的「引用 N 镜头」一致
    const shotReferenceCounts = useMemo(() => {
        const assetIdByVersionId = new Map<string, string>();
        for (const [assetId, versions] of Object.entries(versionsByAsset)) {
            for (const version of versions) assetIdByVersionId.set(version.id, assetId);
        }
        const counts = new Map<string, number>();
        for (const shot of shots ?? []) {
            const referencedAssetIds = new Set<string>();
            for (const versionId of shot.assetVersionIds) {
                const assetId = assetIdByVersionId.get(versionId);
                if (assetId) referencedAssetIds.add(assetId);
            }
            for (const assetId of referencedAssetIds) {
                counts.set(assetId, (counts.get(assetId) ?? 0) + 1);
            }
        }
        return counts;
    }, [versionsByAsset, shots]);

    const filteredAssets = useMemo(() => {
        return assets
            .filter((asset) => {
                const matchesType = typeFilter === "all" || asset.assetType === typeFilter;
                const matchesSearch = !searchKeyword.trim() || asset.name.toLowerCase().includes(searchKeyword.toLowerCase()) || asset.description.toLowerCase().includes(searchKeyword.toLowerCase());
                return matchesType && matchesSearch;
            })
            .sort((left, right) => (shotReferenceCounts.get(right.id) ?? 0) - (shotReferenceCounts.get(left.id) ?? 0));
    }, [assets, typeFilter, searchKeyword, shotReferenceCounts]);

    const referenceAssetImages = useMemo(
        () => listReferenceAssetImages(assets, versionsByAsset, mediaList),
        [assets, versionsByAsset, mediaList],
    );
    const selectedReferenceVersionIds = useReferenceAssets
        ? referenceVersionIds.filter((versionId) => referenceAssetImages.some((image) => image.versionId === versionId))
        : [];
    const parsedGenSize = parseAssetGenSizeOption(genSize);
    const assetImageSettings = {
        mediaType: "image",
        quality: genQuality,
        resolution: genResolution,
        size: parsedGenSize.size,
        ...(parsedGenSize.sceneViewMode ? { sceneViewMode: parsedGenSize.sceneViewMode } : {}),
        ...(selectedReferenceVersionIds.length > 0 ? { referenceAssetVersionIds: selectedReferenceVersionIds } : {}),
    };

    // 弹窗打开后按所选模型与参数实时估算积分
    useEffect(() => {
        if (!genModalOpen || !targetVersion || !genModel || !workspaceId) {
            setEstimatedCredits(null);
            return;
        }
        let cancelled = false;
        estimateComicDramaGeneration({ projectId: workspaceId, targetType: "assetVersion", targetIds: [targetVersion.id], model: genModel, settings: assetImageSettings })
            .then((res) => { if (!cancelled) setEstimatedCredits(res.estimatedCredits); })
            .catch(() => { if (!cancelled) setEstimatedCredits(null); });
        return () => { cancelled = true; };
    }, [genModalOpen, targetVersion, genModel, genQuality, genResolution, genSize, selectedReferenceVersionIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!workspace) return null;

    // Open asset creation
    const openCreateAsset = (assetType: ComicDramaAssetType = "character") => {
        setEditingAsset(null);
        setCreateAssetType(assetType);
        setAssetDrawerOpen(true);
    };

    // Open asset edit
    const openEditAsset = (asset: ComicDramaAsset) => {
        setEditingAsset(asset);
        setCreateAssetType(asset.assetType);
        setAssetDrawerOpen(true);
    };

    // 为新建版本准备一个全新的版本标识，并默认预填主资产基准描述
    const resetVersionForm = (fallbackDescription = "") => {
        versionForm.setFieldsValue({
            id: newVersionId(),
            versionName: "",
            variantType: "costume",
            appearanceDescription: fallbackDescription,
        });
    };

    // Open version management for asset
    const openVersions = (asset: ComicDramaAsset) => {
        setActiveAssetForVersions(asset);
        setEditingVersion(null);
        versionForm.resetFields();
        resetVersionForm(asset.description ?? "");
        setVersionDrawerOpen(true);
    };

    // Edit existing version description independently
    const startEditVersion = (version: ComicDramaAssetVersion) => {
        setEditingVersion(version);
        versionForm.setFieldsValue({
            id: version.id,
            versionName: version.versionName,
            variantType: version.variantType,
            appearanceDescription: version.appearanceDescription || activeAssetForVersions?.description || "",
        });
    };

    // Save version
    const handleSaveVersion = async () => {
        if (!activeAssetForVersions) return;
        try {
            const values = await versionForm.validateFields();
            const desc = (values.appearanceDescription ?? "").trim();
            await saveAssetVersion({
                ...values,
                assetId: activeAssetForVersions.id,
                appearanceDescription: desc || activeAssetForVersions.description || "",
                referenceMedia: editingVersion?.referenceMedia ?? [],
                attributes: editingVersion?.attributes ?? {},
                status: editingVersion?.status ?? "active",
                revision: editingVersion ? editingVersion.revision : 0,
            });
            message.success(editingVersion ? translate("comicDrama.assetVersionUpdated") : translate("comicDrama.newVersionAdded"));
            setEditingVersion(null);
            versionForm.resetFields();
            resetVersionForm(activeAssetForVersions.description ?? "");
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        }
    };

    useEffect(() => {
        void loadAssetImageLastUsedSettings().catch(() => undefined);
    }, []);

    // Open AI image generation for an asset version
    const openAssetImageGen = (asset: ComicDramaAsset, version: ComicDramaAssetVersion) => {
        // 同一版本已有任务在跑时不允许再次提交，避免重复扣费与重复生成
        if (versionHasRunningImage(version.id, mediaList)) {
            message.warning(translate("comicDrama.assetImageIsGeneratingWaitForTheCurrentTask"));
            return;
        }
        const lastUsed = readAssetImageLastUsedSettingsCache();
        const nextModel = lastUsed.model && config.imageModels.includes(lastUsed.model) ? lastUsed.model : config.imageModel || "";
        setTargetAsset(asset);
        setTargetVersion(version);
        setGenModel(nextModel);
        setGenQuality(lastUsed.quality || config.quality || "medium");
        setGenResolution(
            resolveSupportedImageResolution(
                config.modelCosts,
                nextModel,
                lastUsed.resolution || config.imageResolution || "2K",
            ),
        );
        setGenSize(normalizeAssetGenSizeOption(lastUsed.sizeByCategory?.[asset.assetType], [asset.assetType], workspace.settings.aspectRatio));
        setEstimatedCredits(null);
        setUseReferenceAssets(false);
        setReferenceVersionIds([]);
        setReferencePickerOpen(false);
        setGenModalOpen(true);
    };

    const rememberSingleAssetSettings = (patch: { model?: string; quality?: string; resolution?: string; size?: string }) => {
        void saveAssetImageLastUsedSettings({
            ...patch,
            ...(patch.size && targetAsset ? { sizeBucket: targetAsset.assetType } : {}),
        }).catch(() => undefined);
    };

    // Trigger asset image generation
    const handleGenerateAssetImage = async () => {
        if (!targetVersion) return;
        // 弹窗打开期间任务可能已经由其他入口发起，提交前再确认一次
        if (versionHasRunningImage(targetVersion.id, mediaList)) {
            message.warning(translate("comicDrama.assetImageIsGeneratingWaitForTheCurrentTask"));
            return;
        }
        if (!genModel) {
            message.warning(translate("comicDrama.selectAGenerationModelFirst"));
            return;
        }
        if (useReferenceAssets && selectedReferenceVersionIds.length === 0) {
            message.warning(translate("comicDrama.selectReferenceAssetImages"));
            return;
        }
        if (!workspace?.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空", { onBeforeNavigate: () => setGenModalOpen(false) });
            return;
        }
        setGenerating(true);
        try {
            const result = await createGenerationTask({
                targetType: "assetVersion",
                targetIds: [targetVersion.id],
                model: genModel,
                settings: assetImageSettings,
            });
            const charged = creditAmount(result.chargedCredits ?? 0);
            recordMediaTrackerCard(
                {
                    mediaType: "image",
                    modelLabel: modelOptionName(genModel),
                    chargedCredits: charged.greaterThan(0) ? creditText(charged) : undefined,
                    items: result.mediaResults.map((item) => ({
                        mediaId: item.id,
                        targetId: item.targetId,
                        name: targetAsset ? `${targetAsset.name}-${targetVersion.versionName}` : targetVersion.versionName,
                    })),
                },
                { focus: false },
            );
            message.success(translate("comicDrama.assetImageTaskCreatedCheckProgressOnTheRightOr"));
            setGenModalOpen(false);
        } catch (error) {
            handleGenerationError(error, { onBeforeNavigate: () => setGenModalOpen(false) });
        } finally {
            setGenerating(false);
        }
    };

    const activeVersions = activeAssetForVersions ? versionsByAsset[activeAssetForVersions.id] || [] : [];

    // 从资产卡片直接为该资产最新版本生成资产图
    const handleCardImageGen = (asset: ComicDramaAsset) => {
        const latestVersion = versionsByAsset[asset.id]?.[0];
        if (!latestVersion) {
            message.warning(translate("comicDrama.thisAssetHasNoVersionsSaveOneFirst"));
            openVersions(asset);
            return;
        }
        openAssetImageGen(asset, latestVersion);
    };

    // 同步底层生成任务状态，让缩略图及时反映最新结果
    const handleSync = async () => {
        setSyncing(true);
        try {
            await syncNow();
            message.success(translate("comicDrama.latestGenerationStatusSynced"));
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setSyncing(false);
        }
    };

    const selectedAssets = assets.filter((asset) => selectedAssetIds.includes(asset.id));
    const selectedDownloadableImages = collectDownloadableAssetImages(selectedAssets, versionsByAsset, mediaList);
    const filteredDownloadableImages = collectDownloadableAssetImages(filteredAssets, versionsByAsset, mediaList);
    const batchDownloadTargets = selectedAssetIds.length > 0 ? selectedDownloadableImages : filteredDownloadableImages;

    /** 下载单个资产版本的图片（优先使用存储键走后端代理并遵循全局水印设置）。 */
    const handleDownloadAssetImage = async (entry: DownloadableAssetImage) => {
        if (downloadingVersionIds.includes(entry.version.id)) return;
        setDownloadingVersionIds((current) => [...current, entry.version.id]);
        try {
            const fileName = buildAssetImageFileName(
                entry.asset.name,
                entry.version.versionName,
                entry.source.mimeType,
                entry.source.url,
            );
            await downloadMedia(
                {
                    storageKey: entry.source.storageKey,
                    dataUrl: entry.source.url.startsWith("data:") ? entry.source.url : undefined,
                    url: entry.source.url,
                },
                fileName,
            );
        } catch (error) {
            message.error(error instanceof Error ? error.message : "资产图片下载失败");
        } finally {
            setDownloadingVersionIds((current) => current.filter((id) => id !== entry.version.id));
        }
    };

    /** 批量下载已选或当前筛选下已生成的资产图，多于 1 张时打包为 ZIP。 */
    const handleBatchDownloadAssets = async () => {
        if (batchDownloading) return;
        if (batchDownloadTargets.length === 0) {
            message.info("当前没有可下载的已生成资产图");
            return;
        }
        if (batchDownloadTargets.length === 1) {
            await handleDownloadAssetImage(batchDownloadTargets[0]);
            return;
        }
        setBatchDownloading(true);
        try {
            const watermarkSettings = await useWatermarkStore.getState().requestChoice();
            const typeConfig = getAssetTypeConfig(translate);
            const usedNames = new Set<string>();
            const files: Array<{ name: string; data: Blob }> = [];
            let failedCount = 0;

            for (const entry of batchDownloadTargets) {
                try {
                    const blob = await resolveMediaBlob({
                        storageKey: entry.source.storageKey,
                        dataUrl: entry.source.url.startsWith("data:") ? entry.source.url : undefined,
                        url: entry.source.url,
                    });
                    const data = watermarkSettings.removeWatermark ? blob : await applyAiWatermark(blob);
                    const typeLabel = sanitizeFileNameSegment(
                        typeConfig[entry.asset.assetType]?.label || entry.asset.assetType,
                        entry.asset.assetType,
                    );
                    const fileName = buildAssetImageFileName(
                        entry.asset.name,
                        entry.version.versionName,
                        data.type || entry.source.mimeType,
                        entry.source.url,
                    );
                    files.push({
                        name: dedupeZipEntryName(`${typeLabel}/${fileName}`, usedNames),
                        data,
                    });
                } catch {
                    failedCount += 1;
                }
            }

            if (files.length === 0) {
                message.error("资产图片下载失败");
                return;
            }
            const archive = await createZip(files);
            const projectPrefix = sanitizeFileNameSegment(workspace.scriptProject.overview.title || "漫剧", "漫剧");
            saveAs(archive, `${projectPrefix}-视觉资产.zip`);
            if (failedCount > 0) {
                message.warning(`已打包下载 ${files.length} 张资产图，${failedCount} 张下载失败`);
            } else {
                message.success(`已打包下载 ${files.length} 张资产图`);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "批量下载资产图失败");
        } finally {
            setBatchDownloading(false);
        }
    };
    // 批量生成统一以各资产的最新版本为目标；没有版本的资产会被跳过
    const latestVersions = selectedAssets
        .map((asset) => versionsByAsset[asset.id]?.[0])
        .filter((version): version is ComicDramaAssetVersion => Boolean(version));
    // 正在生成中的资产不能再提交，否则会重复建任务与重复扣费
    const batchTargetVersionIds = latestVersions
        .filter((version) => !versionHasRunningImage(version.id, mediaList))
        .map((version) => version.id);
    const busyAssetCount = latestVersions.length - batchTargetVersionIds.length;
    const skippedAssetCount = selectedAssets.length - latestVersions.length;

    const toggleAssetSelection = (assetId: string, checked: boolean) => {
        setSelectedAssetIds((current) => (checked ? [...current, assetId] : current.filter((id) => id !== assetId)));
    };

    const selectedInFilteredCount = filteredAssets.filter((asset) => selectedAssetIds.includes(asset.id)).length;

    // 全选/取消只作用于当前筛选结果，跨筛选已选的资产保留
    const toggleAllFiltered = (checked: boolean) => {
        const filteredIds = filteredAssets.map((asset) => asset.id);
        setSelectedAssetIds((current) => (checked
            ? Array.from(new Set([...current, ...filteredIds]))
            : current.filter((id) => !filteredIds.includes(id))));
    };

    // 一键选中当前筛选结果里还没有资产图的资产；正在生成中的资产不选，避免批量重复建任务
    const selectAssetsMissingImage = () => {
        const missing = filteredAssets.filter((asset) => {
            const versions = versionsByAsset[asset.id] || [];
            return !resolveAssetImageUrl(versions, mediaList) && !assetHasRunningImage(versions, mediaList);
        });
        if (missing.length === 0) {
            message.info(filteredAssets.length === 0 ? translate("comicDrama.noResultsMatchTheCurrentFilters") : translate("comicDrama.allFilteredAssetsAlreadyHaveImages"));
            return;
        }
        setSelectedAssetIds(missing.map((asset) => asset.id));
    };

    const openBatchGen = () => {
        setQuickBatchType(null);
        setBatchModalOpen(true);
    };

    /** 按单一资产类别（人物或场景）发起批量生图，避免混合构图冲突。 */
    const openCategoryBatchGen = (category: "character" | "scene") => {
        const categoryAssets = assets.filter((asset) => asset.assetType === category);
        const missing = categoryAssets.filter((asset) => {
            const versions = versionsByAsset[asset.id] || [];
            return versions.length > 0 && !resolveAssetImageUrl(versions, mediaList) && !assetHasRunningImage(versions, mediaList);
        });
        const targets = missing.length > 0
            ? missing
            : categoryAssets.filter((asset) => {
                const versions = versionsByAsset[asset.id] || [];
                return versions.length > 0 && !assetHasRunningImage(versions, mediaList);
            });
        if (targets.length === 0) {
            message.info(category === "character" ? "当前没有可批量生成的人物资产" : "当前没有可批量生成的场景资产");
            return;
        }
        setSelectedAssetIds(targets.map((asset) => asset.id));
        setQuickBatchType(category);
        setBatchModalOpen(true);
    };

    const pickerImages = referenceAssetImages.filter((image) => {
        const keyword = referenceKeyword.trim().toLowerCase();
        return !keyword || image.name.toLowerCase().includes(keyword);
    });
    const toggleReferencePicker = (versionId: string) => {
        if (referencePickerIds.includes(versionId)) {
            setReferencePickerIds((current) => current.filter((id) => id !== versionId));
            return;
        }
        if (referencePickerIds.length >= MAX_REFERENCE_ASSET_IMAGES) {
            message.warning(translate("comicDrama.atMostCountReferenceAssetImages", { value0: MAX_REFERENCE_ASSET_IMAGES }));
            return;
        }
        setReferencePickerIds((current) => [...current, versionId]);
    };

    return (
        <div className="flex flex-col gap-6">
            <header className="flex flex-col gap-2 border-b border-[var(--studio-line)] pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2 className="text-xl font-semibold text-[var(--studio-ink)]">{translate("comicDrama.visualAssetLibrary")}</h2>
                    <p className="mt-1 text-sm text-[var(--studio-muted)]">
                        {translate("comicDrama.manageVisualBaselinesForCharactersScenesAndPropsCreateVersions")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {autoRefreshing && (
                        <span className="flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                            <RefreshCw className="size-3.5 animate-spin" />
                            {translate("comicDrama.autoRefreshing")}{runningCount} {translate("comicDrama.running")}{lastSyncedAt && translate("comicDrama.lastCount", { value0: lastSyncedAt })}
                        </span>
                    )}
                    <Button icon={<RefreshCw className="size-4" />} loading={syncing} onClick={handleSync}>
                        {translate("comicDrama.syncStatus")}</Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => openCreateAsset("character")}>
                        {translate("comicDrama.newAsset")}</Button>
                </div>
            </header>

            {/* Filter & Search Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Radio.Group value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} buttonStyle="solid">
                    <Radio.Button value="all">{translate("comicDrama.allCount_e721fa", { value0: assets.length })}</Radio.Button>
                    <Radio.Button value="character">{translate("comicDrama.charactersCount_c4808b", { value0: assets.filter((a) => a.assetType === "character").length })}</Radio.Button>
                    <Radio.Button value="scene">{translate("comicDrama.scenesCount_b80c83", { value0: assets.filter((a) => a.assetType === "scene").length })}</Radio.Button>
                    <Radio.Button value="prop">{translate("comicDrama.propsCount_08e0b3", { value0: assets.filter((a) => a.assetType === "prop").length })}</Radio.Button>
                </Radio.Group>
                <div className="w-64">
                    <Input.Search
                        placeholder={translate("comicDrama.searchAssetNamesOrDescriptions")}
                        allowClear
                        value={searchKeyword}
                        onChange={(e) => setSearchKeyword(e.target.value)}
                    />
                </div>
            </div>

            {/* Selection & Batch Bar */}
            {assets.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                    <Checkbox
                        indeterminate={selectedInFilteredCount > 0 && selectedInFilteredCount < filteredAssets.length}
                        checked={filteredAssets.length > 0 && selectedInFilteredCount === filteredAssets.length}
                        onChange={(e) => toggleAllFiltered(e.target.checked)}
                    >{translate("comicDrama.selectCurrentCount_8b9873", { value0: filteredAssets.length })}</Checkbox>
                    <Button type="text" size="small" onClick={selectAssetsMissingImage}>
                        {translate("comicDrama.selectWithoutImages")}</Button>
                    <span className="text-xs text-[var(--studio-muted)]">{translate("comicDrama.countItemsSelected_380fef", { value0: selectedAssetIds.length })}</span>
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                        <Button
                            icon={<Download className="size-3.5" />}
                            loading={batchDownloading}
                            disabled={batchDownloadTargets.length === 0}
                            onClick={() => void handleBatchDownloadAssets()}
                        >
                            {selectedAssetIds.length > 0
                                ? `批量下载 (${selectedDownloadableImages.length})`
                                : `全部下载 (${filteredDownloadableImages.length})`}
                        </Button>
                        <Button
                            icon={<Sparkles className="size-3.5" />}
                            disabled={!assets.some((a) => a.assetType === "character")}
                            onClick={() => openCategoryBatchGen("character")}
                        >
                            批量生成人物
                        </Button>
                        <Button
                            icon={<Sparkles className="size-3.5" />}
                            disabled={!assets.some((a) => a.assetType === "scene")}
                            onClick={() => openCategoryBatchGen("scene")}
                        >
                            批量生成场景
                        </Button>
                        <Button
                            type="primary"
                            disabled={selectedAssetIds.length === 0}
                            icon={<Sparkles className="size-4" />}
                            onClick={openBatchGen}
                        >
                            {translate("comicDrama.generateAssetImagesInBatch")}</Button>
                        <Button
                            danger
                            disabled={selectedAssets.length === 0}
                            icon={<Trash2 className="size-3.5" />}
                            onClick={() => setDeleteTargets(selectedAssets)}
                        >
                            批量删除{selectedAssets.length > 0 ? ` (${selectedAssets.length})` : ""}
                        </Button>
                    </div>
                </div>
            )}

            {/* Assets Grid */}
            {filteredAssets.length === 0 ? (
                <Empty description={translate("comicDrama.noMatchingVisualAssets")}>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => openCreateAsset("character")}>
                        {translate("comicDrama.createFirstVisualAsset")}</Button>
                </Empty>
            ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredAssets.map((asset) => {
                        const typeInfo = getAssetTypeConfig(translate)[asset.assetType] || getAssetTypeConfig(translate).character;
                        const versions = versionsByAsset[asset.id] || [];
                        const primaryImage = resolveAssetPrimaryImage(asset, versions, mediaList);
                        const assetImageUrl = primaryImage?.source.url || "";
                        const cardDownloading = primaryImage ? downloadingVersionIds.includes(primaryImage.version.id) : false;
                        // 该资产任一版本正在生成时按钮保持 loading，任务结束后才能再次发起
                        const imageGenerating = assetHasRunningImage(versions, mediaList);
                        const shotCount = shotReferenceCounts.get(asset.id) ?? 0;

                        return (
                            <div
                                key={asset.id}
                                id={`asset-card-${asset.id}`}
                                className={`flex flex-col justify-between rounded-xl border bg-[var(--studio-panel-solid)] p-4 shadow-sm transition-all hover:border-[var(--studio-line-strong)] ${highlightAssetId === asset.id ? "border-[var(--studio-action)] ring-2 ring-[var(--studio-action)]" : "border-[var(--studio-line)]"}`}
                            >
                                <div className="flex flex-col gap-3">
                                    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg">
                                        {!versionsLoaded ? (
                                            <ThumbSkeleton />
                                        ) : assetImageUrl ? (
                                            <>
                                                <Image
                                                    src={assetImageUrl}
                                                    alt={asset.name}
                                                    className="size-full object-cover"
                                                    classNames={{ root: "size-full" }}
                                                    placeholder={<ThumbSkeleton />}
                                                />
                                                {primaryImage ? (
                                                    <Tooltip title="下载资产图">
                                                        <button
                                                            type="button"
                                                            aria-label={`下载 ${asset.name} 资产图`}
                                                            disabled={cardDownloading}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                void handleDownloadAssetImage(primaryImage);
                                                            }}
                                                            className="absolute right-2 top-2 z-10 flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white! backdrop-blur-xs transition-colors hover:bg-black/80 disabled:cursor-wait disabled:opacity-70"
                                                        >
                                                            {cardDownloading ? (
                                                                <Loader2 className="size-3.5 animate-spin" />
                                                            ) : (
                                                                <Download className="size-3.5" />
                                                            )}
                                                        </button>
                                                    </Tooltip>
                                                ) : null}
                                            </>
                                        ) : (
                                            <div className="flex size-full items-center justify-center rounded-lg border border-dashed border-[var(--studio-line)] text-[var(--studio-faint)]">
                                                <ImagePlus className="size-6" />
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <Checkbox
                                                checked={selectedAssetIds.includes(asset.id)}
                                                onChange={(e) => toggleAssetSelection(asset.id, e.target.checked)}
                                            />
                                            <span className="font-semibold text-[var(--studio-ink)]">{asset.name}</span>
                                            <Tag color={typeInfo.color}>{typeInfo.label}</Tag>
                                            {asset.usageStatus === "needsUpdate" || pendingImpactTargets.has(`asset:${asset.id}`) ? (
                                                <Tag color="warning">{translate("comicDrama.needsUpdate")}</Tag>
                                            ) : null}
                                        </div>
                                        <span className="text-xs text-[var(--studio-muted)]">{translate("comicDrama.referencesCountShots_b98767", { value0: shotCount })}</span>
                                    </div>

                                    <p className="line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]">
                                        {asset.description || translate("comicDrama.noVisualDescriptionYet")}
                                    </p>

                                    {asset.sourceEntityId && (
                                        <div className="text-xs text-[var(--studio-faint)]">{translate("comicDrama.scriptSourceCount_46a2f3", { value0: asset.sourceEntityId })}</div>
                                    )}
                                </div>

                                <div className="mt-4 flex flex-col gap-2 border-t border-[var(--studio-line)] pt-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <Button
                                            size="small"
                                            icon={<Layers className="size-3.5" />}
                                            onClick={() => openVersions(asset)}
                                        >{translate("comicDrama.versionsCount_f46fd3", { value0: versions.length > 0 ? `(${versions.length})` : "" })}</Button>
                                        <div className="flex items-center gap-1.5">
                                            <Button size="small" onClick={() => openEditAsset(asset)}>
                                                {translate("comicDrama.edit")}</Button>
                                            <Tooltip title="删除资产">
                                                <Button
                                                    size="small"
                                                    danger
                                                    type="text"
                                                    icon={<Trash2 className="size-3.5" />}
                                                    aria-label={`删除 ${asset.name}`}
                                                    onClick={() => setDeleteTargets([asset])}
                                                />
                                            </Tooltip>
                                        </div>
                                    </div>
                                    <Button
                                        size="small"
                                        type="primary"
                                        ghost
                                        className="w-full!"
                                        icon={<Sparkles className="size-3.5" />}
                                        loading={imageGenerating}
                                        onClick={() => handleCardImageGen(asset)}
                                    >
                                        {translate("comicDrama.generateAssetImage")}</Button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Asset Create/Edit Drawer（复用支持上传图片的公共抽屉） */}
            <AssetFormDrawer
                open={assetDrawerOpen}
                editingAsset={editingAsset}
                defaultAssetType={createAssetType}
                onClose={() => setAssetDrawerOpen(false)}
                onSaved={() => setVersionsReloadNonce((value) => value + 1)}
            />

            {/* Version Management Drawer */}
            <Drawer
                title={
                    activeAssetForVersions
                        ? translate("comicDrama.manageVersionsCount", { value0: activeAssetForVersions.name })
                        : translate("comicDrama.visualAssetVersions")
                }
                open={versionDrawerOpen}
                onClose={() => setVersionDrawerOpen(false)}
                size="large"
            >
                {activeAssetForVersions && (
                    <div className="flex flex-col gap-6">
                        <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4">
                            <h4 className="text-sm font-semibold text-[var(--studio-ink)]">
                                {translate("comicDrama.addAppearanceStateVersion")}</h4>
                            <p className="mt-1 text-xs text-[var(--studio-muted)]">
                                {translate("comicDrama.addVersionsSuchAsEverydayClothesOrBattleDamageFor")}</p>
                            <Form form={versionForm} layout="vertical" className="mt-4">
                                <Form.Item name="id" hidden>
                                    <Input />
                                </Form.Item>
                                <Form.Item
                                    name="versionName"
                                    label={translate("comicDrama.versionName")}
                                    rules={[{ required: true, message: translate("comicDrama.enterAVersionName") }]}
                                >
                                    <Input placeholder={translate("comicDrama.forExampleFirstAppearanceRainDamagedOutfit")} />
                                </Form.Item>
                                <Form.Item
                                    name="variantType"
                                    label={translate("comicDrama.variantType")}
                                >
                                    <Select
                                        className="w-full!"
                                        options={Object.entries(getVariantTypeLabels(translate)).map(([value, label]) => ({ value, label }))}
                                    />
                                </Form.Item>
                                <Form.Item
                                    name="appearanceDescription"
                                    label={translate("comicDrama.appearanceDescriptionLabel")}
                                >
                                    <Input.TextArea
                                        rows={3}
                                        maxLength={12000}
                                        placeholder={translate("comicDrama.appearanceDescriptionVersionPlaceholder")}
                                    />
                                </Form.Item>
                                <Space>
                                    <Button type="primary" onClick={handleSaveVersion}>
                                        {translate("comicDrama.saveVersion")}</Button>
                                    {editingVersion ? (
                                        <Button onClick={() => {
                                            setEditingVersion(null);
                                            versionForm.resetFields();
                                            resetVersionForm(activeAssetForVersions.description ?? "");
                                        }}>{translate("comicDrama.cancel")}</Button>
                                    ) : null}
                                </Space>
                            </Form>
                        </div>

                        {/* Existing Version List */}
                        <div className="flex flex-col gap-3">
                            <h4 className="text-sm font-semibold text-[var(--studio-ink)]">{translate("comicDrama.existingVersionsCount_7853c4", { value0: activeVersions.length })}</h4>
                            {activeVersions.length === 0 ? (
                                <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description={translate("comicDrama.thisAssetHasNoVersionsSaveOneAboveFirst")}
                                />
                            ) : (
                                activeVersions.map((version) => {
                                    const versionImageSource = resolveAssetVersionImageSource(version, mediaList);
                                    const versionImageUrl = versionImageSource?.url || "";
                                    const versionGenerating = versionHasRunningImage(version.id, mediaList);
                                    const versionDownloading = downloadingVersionIds.includes(version.id);

                                    return (
                                        <div
                                            key={version.id}
                                            className="flex items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] p-3"
                                        >
                                            <div className="flex min-w-0 gap-3">
                                                {versionImageUrl ? (
                                                    <Image
                                                        src={versionImageUrl}
                                                        alt={version.versionName}
                                                        className="size-16 rounded-md object-cover"
                                                        classNames={{ root: "shrink-0" }}
                                                        placeholder={<ThumbSkeleton />}
                                                    />
                                                ) : (
                                                    <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-dashed border-[var(--studio-line)] text-[var(--studio-faint)]">
                                                        <ImagePlus className="size-5" />
                                                    </div>
                                                )}
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-medium text-[var(--studio-ink)]">
                                                            {version.versionName}
                                                        </span>
                                                        <Tag>
                                                            {getVariantTypeLabels(translate)[version.variantType] || version.variantType}
                                                        </Tag>
                                                    </div>
                                                    <p className="mt-1 line-clamp-2 text-xs text-[var(--studio-muted)]">
                                                        {version.appearanceDescription || activeAssetForVersions.description || translate("comicDrama.noVersionAppearanceDescription")}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-2">
                                                <Button
                                                    size="small"
                                                    onClick={() => startEditVersion(version)}
                                                >
                                                    编辑
                                                </Button>
                                                {versionImageSource ? (
                                                    <Button
                                                        size="small"
                                                        icon={<Download className="size-3.5" />}
                                                        loading={versionDownloading}
                                                        onClick={() => void handleDownloadAssetImage({
                                                            asset: activeAssetForVersions,
                                                            version,
                                                            source: versionImageSource,
                                                        })}
                                                    >
                                                        下载
                                                    </Button>
                                                ) : null}
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    icon={<Sparkles className="size-3.5" />}
                                                    loading={versionGenerating}
                                                    onClick={() => openAssetImageGen(activeAssetForVersions, version)}
                                                >
                                                    {translate("comicDrama.generateAssetImageWithAi")}</Button>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}
            </Drawer>

            {/* AI Image Generation Modal */}
            <Modal
                title={translate("comicDrama.aiAssetImageGeneration")}
                open={genModalOpen}
                onCancel={() => {
                    setGenModalOpen(false);
                    setReferencePickerOpen(false);
                }}
                footer={null}
                width={600}
            >
                {targetAsset && targetVersion && (
                    <div className="flex flex-col gap-4 py-2">
                        <div className="rounded-lg bg-[var(--studio-panel-solid)] p-3 text-xs text-[var(--studio-muted)]">
                            {translate("comicDrama.assets")}<span className="font-semibold text-[var(--studio-ink)]">{targetAsset.name}</span> {translate("comicDrama.version")}<span className="font-semibold text-[var(--studio-ink)]">{targetVersion.versionName}</span>
                        </div>

                        <div>
                            <label className="text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.generationModel")}</label>
                            <div className="mt-1">
                                <ModelPicker
                                    config={config}
                                    capability="image"
                                    value={genModel}
                                    onChange={(val) => {
                                        setGenModel(val);
                                        const nextResolution = resolveSupportedImageResolution(config.modelCosts, val, genResolution);
                                        if (nextResolution !== genResolution) {
                                            setGenResolution(nextResolution);
                                            rememberSingleAssetSettings({ model: val, resolution: nextResolution });
                                        } else {
                                            rememberSingleAssetSettings({ model: val });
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
                                    className="mt-1 w-full"
                                    value={genQuality}
                                    onChange={(val) => {
                                        setGenQuality(val);
                                        rememberSingleAssetSettings({ quality: val });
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
                                    className="mt-1 w-full"
                                    value={genResolution}
                                    onChange={(val) => {
                                        setGenResolution(val);
                                        rememberSingleAssetSettings({ resolution: val });
                                    }}
                                    options={availableImageResolutions(config.modelCosts, genModel).map((value) => ({ value, label: value }))}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--studio-muted)]">{translate("comicDrama.aspectRatio")}</label>
                                <Select
                                    className="mt-1 w-full"
                                    value={genSize}
                                    onChange={(val) => {
                                        setGenSize(val);
                                        rememberSingleAssetSettings({ size: val });
                                    }}
                                    options={getAssetGenSizeOptions(translate, targetAsset ? [targetAsset.assetType] : undefined)}
                                    popupMatchSelectWidth={false}
                                />
                            </div>
                        </div>

                        <div>
                            <Checkbox
                                checked={useReferenceAssets}
                                onChange={(event) => {
                                    setUseReferenceAssets(event.target.checked);
                                    setEstimatedCredits(null);
                                    if (!event.target.checked) setReferenceVersionIds([]);
                                }}
                            >
                                {translate("comicDrama.useExistingAssetImages")}
                            </Checkbox>
                            {useReferenceAssets ? (
                                <div className="mt-2">
                                    <p className="text-xs leading-5 text-[var(--studio-muted)]">{translate("comicDrama.existingAssetImageReferenceHint")}</p>
                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                        {selectedReferenceVersionIds.map((versionId) => {
                                            const image = referenceAssetImages.find((item) => item.versionId === versionId);
                                            if (!image) return null;
                                            return (
                                                <div key={versionId} className="relative size-16">
                                                    <Image
                                                        src={image.url}
                                                        alt={image.name}
                                                        className="size-16 rounded-md object-cover"
                                                        classNames={{ root: "size-16 overflow-hidden rounded-md" }}
                                                    />
                                                    <button
                                                        type="button"
                                                        className="absolute -right-1 -top-1 z-10 flex size-5 items-center justify-center rounded-full bg-[var(--studio-ink)] text-[var(--studio-panel-solid)]"
                                                        aria-label={translate("comicDrama.removeReferenceAssetImage")}
                                                        onClick={() => setReferenceVersionIds((current) => current.filter((id) => id !== versionId))}
                                                    >
                                                        <X className="size-3" />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                        <button
                                            type="button"
                                            className="flex size-16 items-center justify-center rounded-md border border-dashed border-[var(--studio-line)] text-[var(--studio-muted)] transition-colors hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]"
                                            aria-label={translate("comicDrama.addReferenceAssetImage")}
                                            onClick={() => {
                                                setReferencePickerIds(selectedReferenceVersionIds);
                                                setReferenceKeyword("");
                                                setReferencePickerOpen(true);
                                            }}
                                        >
                                            <Plus className="size-5" />
                                        </button>
                                    </div>
                                </div>
                            ) : null}
                        </div>

                        <div className="rounded-lg bg-[var(--studio-panel-solid)] p-3 text-xs leading-5 text-[var(--studio-muted)]">{translate("comicDrama.theServerBuildsPromptsFromAssetAndVersionNames_bcf6cd", { value0: workspace.settings.visualStyle || translate("comicDrama.notSet_55a04b"), value1: assetImageShapeHint([targetAsset.assetType], translate, parsedGenSize.sceneViewMode) })}</div>

                        <div className="mt-2 flex items-center justify-between border-t border-[var(--studio-line)] pt-3">
                            <div className="text-xs text-[var(--studio-muted)]">
                                {estimatedCredits !== null ? (
                                    <span>{translate("comicDrama.estimatedCost_4225d2")}<strong className="text-amber-500">{estimatedCredits}</strong> {translate("comicDrama.credits")}</span>
                                ) : null}
                            </div>
                            <Space>
                                <Button onClick={() => {
                                    setGenModalOpen(false);
                                    setReferencePickerOpen(false);
                                }}>{translate("comicDrama.cancel")}</Button>
                                <Button
                                    type="primary"
                                    loading={generating}
                                    icon={<Sparkles className="size-4" />}
                                    onClick={handleGenerateAssetImage}
                                >
                                    {translate("comicDrama.confirmGeneration")}</Button>
                            </Space>
                        </div>
                    </div>
                )}
            </Modal>

            <Modal
                title={translate("comicDrama.chooseExistingAssetImages")}
                open={referencePickerOpen}
                onCancel={() => setReferencePickerOpen(false)}
                width={720}
                footer={(
                    <div className="flex items-center justify-between">
                        <span className="text-xs text-[var(--studio-muted)]">{translate("comicDrama.selectedReferenceCount", { value0: referencePickerIds.length })}</span>
                        <Space>
                            <Button onClick={() => setReferencePickerOpen(false)}>{translate("comicDrama.cancel")}</Button>
                            <Button
                                type="primary"
                                onClick={() => {
                                    setReferenceVersionIds(referencePickerIds);
                                    setEstimatedCredits(null);
                                    setReferencePickerOpen(false);
                                }}
                            >
                                {translate("comicDrama.confirmSelection")}
                            </Button>
                        </Space>
                    </div>
                )}
            >
                <div className="flex flex-col gap-3">
                    <Input.Search
                        allowClear
                        placeholder={translate("comicDrama.searchAssetImages")}
                        value={referenceKeyword}
                        onChange={(event) => setReferenceKeyword(event.target.value)}
                    />
                    {pickerImages.length === 0 ? (
                        <Empty description={translate("comicDrama.noGeneratedAssetImages")} />
                    ) : (
                        <div className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
                            {pickerImages.map((image) => {
                                const selected = referencePickerIds.includes(image.versionId);
                                const typeInfo = getAssetTypeConfig(translate)[image.assetType] || getAssetTypeConfig(translate).character;
                                return (
                                    <button
                                        key={image.versionId}
                                        type="button"
                                        className={`overflow-hidden rounded-lg border bg-[var(--studio-panel-solid)] text-left ${selected ? "border-[var(--studio-ink)]" : "border-[var(--studio-line)]"}`}
                                        onClick={() => toggleReferencePicker(image.versionId)}
                                    >
                                        <span className="relative block aspect-square">
                                            <img src={image.url} alt="" className="size-full object-cover" />
                                            {selected ? (
                                                <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-[var(--studio-ink)] text-[var(--studio-panel-solid)]">
                                                    <Check className="size-3" />
                                                </span>
                                            ) : null}
                                        </span>
                                        <span className="flex flex-col gap-1 p-2">
                                            <span className="line-clamp-2 text-xs font-medium text-[var(--studio-ink)]">{image.name}</span>
                                            <Tag className="w-fit" color={typeInfo.color}>{typeInfo.label}</Tag>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </Modal>

            <AssetImageBatchModal
                open={batchModalOpen}
                versionIds={batchTargetVersionIds}
                assetTypes={quickBatchType ? batchTargetVersionIds.map(() => quickBatchType) : selectedAssets.map((asset) => asset.assetType)}
                versionNameMap={Object.fromEntries(
                    assets.flatMap((asset) =>
                        (versionsByAsset[asset.id] || []).map((version) => [version.id, `${asset.name}-${version.versionName}`]),
                    ),
                )}
                focusOnSubmit={false}
                notice={(
                    <>
                        {skippedAssetCount > 0 ? <span className="text-amber-500">{translate("comicDrama.batchAssetsSkipped", { value0: skippedAssetCount })}</span> : null}
                        {busyAssetCount > 0 ? <span className="text-amber-500">{translate("comicDrama.batchAssetsGeneratingSkipped", { value0: busyAssetCount })}</span> : null}
                    </>
                )}
                onClose={() => { setBatchModalOpen(false); setQuickBatchType(null); }}
                onSubmitted={() => { setSelectedAssetIds([]); setQuickBatchType(null); }}
            />

            <AssetDeleteImpactModal
                open={deleteTargets.length > 0}
                assets={deleteTargets}
                onClose={() => setDeleteTargets([])}
                onDeleted={(deletedIds) => {
                    const deletedSet = new Set(deletedIds);
                    setSelectedAssetIds((prev) => prev.filter((id) => !deletedSet.has(id)));
                    if (activeAssetForVersions && deletedSet.has(activeAssetForVersions.id)) {
                        setVersionDrawerOpen(false);
                        setActiveAssetForVersions(null);
                    }
                    setVersionsReloadNonce((value) => value + 1);
                }}
            />
        </div>
    );
}
