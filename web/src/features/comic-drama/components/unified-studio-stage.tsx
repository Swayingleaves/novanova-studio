"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Dropdown, Empty, Modal, Spin, Tag, Tooltip } from "antd";
import {
    AlertCircle,
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    AtSign,
    ChevronDown,
    ChevronUp,
    Clapperboard,
    Columns2,
    Copy,
    Download,
    Film,
    Image as ImageIcon,
    LayoutGrid,
    List,
    Loader2,
    Maximize2,
    PanelRightClose,
    Pause,
    Play,
    Plus,
    RefreshCw,
    SkipBack,
    SkipForward,
    SlidersHorizontal,
    Sparkles,
    Square,
    Trash2,
    Video,
    X,
} from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { cancelAiTasksWithRefundPolicy } from "@/features/generation/lib/cancel-provider-generation";
import { getAiTaskInfo } from "@/services/api/server-ai-task";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useResizableRightPanel } from "@/shared/hooks/use-resizable-right-panel";
import { NANA_COLLAPSED_RAIL_WIDTH, NanaCollapsedRail } from "@/shared/components/nana-agent-ui";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { formatTextBillingRate, formatTokenCount, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { sizeFromAspectRatio } from "@/features/generation/components/video-settings-panel";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { readVideoGenerationConstraintIssue } from "@/features/generation/lib/video-generation-constraints";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { useMediaAutoRefresh } from "../hooks/use-media-auto-refresh";
import { usePendingImpactTargets } from "../hooks/use-pending-impact-targets";
import { formatCardErrorMessage, formatSplitConfigDetails, readPipelinePendingVideoShotIds } from "../lib/agent-card-history";
import { DEFAULT_NARRATIVE_RHYTHM } from "../lib/narrative-rhythm";
import { useComicDramaStore, type ComicDramaComposePromptPayload, type ComicDramaSplitDraftPayload } from "../stores/use-comic-drama-store";
import {
    estimateComicDramaGeneration,
    listComicDramaAssetVersions,
    listComicDramaAssetVersionsByIds,
    readComicDramaMediaUrl,
    resumeComicDramaPipeline,
    startComicDramaPipeline,
    startComposeComicDramaPromptsAsync,
    startGenerateComicDramaShotDraftAsync,
} from "@/services/api/comic-drama";
import type {
    ComicDramaAgentActionSuggestion,
    ComicDramaAssetType,
    ComicDramaAssetVersion,
    ComicDramaEpisodePipeline,
    ComicDramaMediaResult,
    ComicDramaPromptVersion,
    ComicDramaShot,
} from "../types";
import { normalizeAssetGenSizeOption, parseAssetGenSizeOption } from "../lib/asset-image-options";
import {
    loadAssetImageLastUsedSettings,
    loadShotGenerationLastUsedSettings,
    resolveAssetSizeBucket,
    type AssetImageLastUsedSettings,
    type ShotGenerationLastUsedSettings,
} from "../lib/shot-generation-last-used-settings";
import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { collectShotReferenceImages, countShotReferenceImages, readAssetVersionReferenceImageUrl } from "../lib/shot-reference-images";
import { evaluateShotVideoStaleness } from "../lib/video-staleness";
import {
    COMIC_DRAMA_ASSET_TYPE_LABELS,
    linkLibraryAssetToShot,
    unlinkShotAssetVersion,
} from "../lib/link-library-asset";
import { computePromptStaleReason, readPromptBody } from "../lib/prompt-references";
import { AssetFormDrawer } from "./asset-form-drawer";
import { AssetImageBatchModal } from "./asset-image-batch-modal";
import { ComicDramaAgentPanel } from "./comic-drama-agent-panel";
import { EpisodeMergedVideoPanel } from "./episode-merged-video-panel";
import { FinalPromptPreviewModal } from "./final-prompt-preview-modal";
import { ProjectAssetPickerModal } from "./project-asset-picker-modal";
import { ShotAssetAddButton } from "./shot-asset-add-button";
import { ShotDeleteImpactModal } from "./shot-delete-impact-modal";
import { ShotDraftModal } from "./shot-draft-modal";
import { ShotGenerationModal } from "./shot-generation-modal";
import { ShotSplitSkeleton } from "./shot-split-skeleton";
import { StageStoryboard } from "./stage-storyboard";
import { UnifiedShotInspector, type ShotAssetVersionMeta } from "./unified-shot-inspector";

const INLINE_ASSET_GROUPS: Array<{ type: ComicDramaAssetType; label: string; batchLabel: string; missingLabel: string }> = [
    { type: "character", label: "人物", batchLabel: "批量生成人物", missingLabel: "补人物图" },
    { type: "scene", label: "场景", batchLabel: "批量生成场景", missingLabel: "补场景图" },
    { type: "prop", label: "道具", batchLabel: "批量生成道具", missingLabel: "补道具图" },
];

type MainViewMode = "list" | "grid" | "preview" | "timeline";
type ShotFilter = "all" | "missingVideo" | "staleVideo" | "missingPrompt" | "stalePrompt" | "failed";
type RightTab = "agent" | "inspector";

function latestShotMedia(media: ComicDramaMediaResult[], shotId: string): ComicDramaMediaResult | undefined {
    const runningVideo = media.find(
        (item) => item.targetType === "shot" && item.targetId === shotId && item.mediaType === "video" && (item.status === "queued" || item.status === "processing"),
    );
    if (runningVideo) return runningVideo;
    const video = media.find((item) => item.targetType === "shot" && item.targetId === shotId && item.mediaType === "video" && item.adopted)
        || media.find((item) => item.targetType === "shot" && item.targetId === shotId && item.mediaType === "video");
    if (video) return video;
    return media.find((item) => item.targetType === "shot" && item.targetId === shotId && item.mediaType === "image" && item.adopted)
        || media.find((item) => item.targetType === "shot" && item.targetId === shotId && item.mediaType === "image");
}

function fmtSeconds(sec: number): string {
    const safe = Math.max(0, sec);
    const mins = Math.floor(safe / 60);
    const rem = (safe - mins * 60).toFixed(1).padStart(4, "0");
    return `${String(mins).padStart(2, "0")}:${rem}`;
}

type UnifiedStudioStageProps = {
    episodeId: string;
    pauseAutoSave: boolean;
    onOpenOneClick: () => void;
    onOpenOneClickForEpisode?: (episodeId?: string | null) => void;
    onPipelineStarted?: (pipeline: ComicDramaEpisodePipeline, suggestionKey?: string) => void;
    pendingVideoConfirmPipeline?: ComicDramaEpisodePipeline | null;
    onOpenPipelineVideoConfirm?: (pipeline: ComicDramaEpisodePipeline) => void;
    onClosePipelineVideoConfirm?: () => void;
    externalFilter?: ShotFilter;
    isPipelineSplitting?: boolean;
};

/** 漫剧一体化主工作台：合并镜头清单、视觉分镜、成片预览、Nana助手、单镜精调与可折叠多轨精剪。 */
export function UnifiedStudioStage({
    episodeId,
    pauseAutoSave,
    onOpenOneClick,
    onOpenOneClickForEpisode,
    onPipelineStarted,
    pendingVideoConfirmPipeline = null,
    onOpenPipelineVideoConfirm,
    onClosePipelineVideoConfirm,
    externalFilter,
    isPipelineSplitting = false,
}: UnifiedStudioStageProps) {
    const translate = useTranslation();
    const assistantName = translate("comicDrama.nanaAgent");
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const config = useEffectiveConfig();
    const pendingImpactTargets = usePendingImpactTargets();

    const workspace = useComicDramaStore((state) => state.workspace);
    const syncMedia = useComicDramaStore((state) => state.syncMedia);
    const selectedShotId = useComicDramaStore((state) => state.selectedShotId);
    const setSelectedShotId = useComicDramaStore((state) => state.setSelectedShotId);
    const saveShot = useComicDramaStore((state) => state.saveShot);
    const reorderShots = useComicDramaStore((state) => state.reorderShots);
    const generateShotDraft = useComicDramaStore((state) => state.generateShotDraft);
    const composePromptsBatch = useComicDramaStore((state) => state.composePromptsBatch);
    const createGenerationTask = useComicDramaStore((state) => state.createGenerationTask);
    const focusAssetVersion = useComicDramaStore((state) => state.focusAssetVersion);
    const setActiveStage = useComicDramaStore((state) => state.setActiveStage);
    const fieldHighlight = useComicDramaStore((state) => state.fieldHighlight);
    const agentFocusNonce = useComicDramaStore((state) => state.agentFocusNonce);
    const pushAgentEvent = useComicDramaStore((state) => state.pushAgentEvent);
    const removeAgentEvent = useComicDramaStore((state) => state.removeAgentEvent);
    const recordAgentCard = useComicDramaStore((state) => state.recordAgentCard);
    const agentEvents = useComicDramaStore((state) => state.agentEvents);
    const activeOperations = useComicDramaStore((state) => state.activeOperations);
    const upsertActiveOperation = useComicDramaStore((state) => state.upsertActiveOperation);
    const agentSplittingEpisodeId = useComicDramaStore((state) => state.agentSplittingEpisodeId);
    const upsertEpisodePipeline = useComicDramaStore((state) => state.upsertEpisodePipeline);
    const latestCompletedDraftNonce = useComicDramaStore((state) => state.latestCompletedDraftNonce);
    const recordMediaTrackerCard = useComicDramaStore((state) => state.recordMediaTrackerCard);
    const episodeExportRequest = useComicDramaStore((state) => state.episodeExportRequest);
    const clearEpisodeExportRequest = useComicDramaStore((state) => state.clearEpisodeExportRequest);
    const { handleGenerationError } = useComicDramaErrorGuide();

    const [viewMode, setViewMode] = useState<MainViewMode>("list");
    const [previewSubMode, setPreviewSubMode] = useState<"shots" | "merged">("shots");
    const [mergedAutoStartNonce, setMergedAutoStartNonce] = useState(0);
    const [filter, setFilter] = useState<ShotFilter>("all");
    const [rightOpen, setRightOpenState] = useState(true);
    const setRightOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
        setRightOpenState((prev) => {
            const value = typeof next === "function" ? next(prev) : next;
            try {
                window.localStorage.setItem("novanova:comic-drama-nana-collapsed", value ? "0" : "1");
            } catch {
                // 忽略隐私模式或配额导致的存储异常
            }
            return value;
        });
    }, []);
    useEffect(() => {
        try {
            if (window.localStorage.getItem("novanova:comic-drama-nana-collapsed") === "1") {
                setRightOpenState(false);
            }
        } catch {
            // 忽略存储读取异常
        }
    }, []);
    const [rightTab, setRightTab] = useState<RightTab>("agent");
    const [splitRightMode, setSplitRightMode] = useState(false);
    const {
        width: rightPanelWidth,
        isResizing: rightPanelResizing,
        minWidth: rightPanelMinWidth,
        maxWidth: rightPanelMaxWidth,
        startResize: startRightPanelResize,
        resizeWithKeyboard: resizeRightPanelWithKeyboard,
        resetWidth: resetRightPanelWidth,
    } = useResizableRightPanel({
        defaultWidth: 380,
        minWidth: 320,
        maxWidth: 720,
        minMainWidth: splitRightMode ? 680 : 360,
        storageKey: "novanova:comic-drama-nana-width",
        onCollapse: () => setRightOpen(false),
    });
    const [mentionedShotIds, setMentionedShotIds] = useState<string[]>([]);

    // 弹窗与异步状态
    const [splittingEpisodeId, setSplittingEpisodeId] = useState<string | null>(null);
    const [togglingSubtitleShotId, setTogglingSubtitleShotId] = useState<string | null>(null);

    const [draftReviewOpen, setDraftReviewOpen] = useState(false);
    const prevDraftNonceRef = useRef(latestCompletedDraftNonce);
    useEffect(() => {
        if (latestCompletedDraftNonce > prevDraftNonceRef.current) {
            prevDraftNonceRef.current = latestCompletedDraftNonce;
            setDraftReviewOpen(true);
        }
    }, [latestCompletedDraftNonce]);
    const [previewPromptShotId, setPreviewPromptShotId] = useState<string | null>(null);

    // Nana助手新增交互卡片或任务状态时，自动展开右侧面板并切到 Nana助手标签
    useEffect(() => {
        if (agentFocusNonce <= 0) return;
        setRightOpen(true);
        if (!splitRightMode) setRightTab("agent");
    }, [agentFocusNonce, splitRightMode]);

    // 缺项点击「去修改」指向镜头精调时，自动展开右侧面板并切到镜头精调标签
    useEffect(() => {
        if (fieldHighlight?.area !== "inspector") return;
        if (fieldHighlight.shotId) setSelectedShotId(fieldHighlight.shotId);
        setRightOpen(true);
        if (!splitRightMode) setRightTab("inspector");
    }, [fieldHighlight, setSelectedShotId, splitRightMode]);
    const [generationShotIds, setGenerationShotIds] = useState<string[]>([]);
    const [failedMediaDetail, setFailedMediaDetail] = useState<{ shot: ComicDramaShot; media: ComicDramaMediaResult } | null>(null);
    const [videoPreviewShotId, setVideoPreviewShotId] = useState<string | null>(null);
    const [deleteTargetShot, setDeleteTargetShot] = useState<ComicDramaShot | null>(null);
    const [assetBatch, setAssetBatch] = useState<{ versionIds: string[]; types: ComicDramaAssetType[] } | null>(null);
    const [loadingAssetBatchId, setLoadingAssetBatchId] = useState<string | null>(null);
    const [composingShotId, setComposingShotId] = useState<string | null>(null);
    const [batchComposing, setBatchComposing] = useState(false);
    const [stoppingMediaIds, setStoppingMediaIds] = useState<ReadonlySet<string>>(() => new Set());
    const stoppingMediaIdsRef = useRef<Set<string>>(new Set());

    /** 停止进行中的镜头视频任务：每个媒体任务独立并发取消，沿用统一的退款确认策略。 */
    const handleStopMedia = async (media: ComicDramaMediaResult) => {
        if (!media.taskId || stoppingMediaIdsRef.current.has(media.id)) return;
        stoppingMediaIdsRef.current.add(media.id);
        setStoppingMediaIds(new Set(stoppingMediaIdsRef.current));
        try {
            const info = await getAiTaskInfo(media.taskId).catch(() => null);
            if (info && info.status !== "pending" && info.status !== "running") {
                await syncMedia();
                message.info(translate("drama.mediaAlreadyFinished"));
                return;
            }
            const outcome = await cancelAiTasksWithRefundPolicy([media.taskId], modal);
            if (outcome === "declined" || outcome === "empty") return;
            await syncMedia();
            message.success(translate(outcome === "forfeited" ? "generation.generationStoppedWithoutRefund" : "generation.generationStoppedCreditsRefunded"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("chat.failedToStopGeneration"));
        } finally {
            stoppingMediaIdsRef.current.delete(media.id);
            setStoppingMediaIds(new Set(stoppingMediaIdsRef.current));
        }
    };

    // 连续预览播放状态
    const [previewPlaying, setPreviewPlaying] = useState(false);
    const previewVideoRef = useRef<HTMLVideoElement>(null);
    // 已生成视频从元数据读取的真实时长（按媒体 ID 缓存），避免与分镜规划时长混淆。
    const [actualVideoDurations, setActualVideoDurations] = useState<Record<string, number>>({});
    const recordVideoDuration = (mediaId: string | undefined, duration: number) => {
        if (!mediaId || !Number.isFinite(duration) || duration <= 0) return;
        setActualVideoDurations((prev) => {
            const existing = prev[mediaId];
            if (existing !== undefined && Math.abs(existing - duration) < 0.05) return prev;
            return { ...prev, [mediaId]: duration };
        });
    };

    const promptModel = config.textModel || "";
    const promptBillingRate = useMemo(
        () => formatTextBillingRate(resolveModelTextBillingConfiguration(config.modelCosts, promptModel)),
        [config.modelCosts, promptModel],
    );

    // 同步多轨精剪模式到 store.activeStage，保证未保存时间轴离开拦截生效
    useEffect(() => {
        setActiveStage(viewMode === "timeline" ? "storyboard" : "shots");
    }, [viewMode, setActiveStage]);

    useEffect(() => {
        if (externalFilter) {
            setFilter(externalFilter);
            if (viewMode === "preview" || viewMode === "timeline") {
                setViewMode("list");
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [externalFilter]);

    // 自动轮询进行中的媒体任务（资产图 + 镜头视频）
    const activeMedia = useMemo(() => workspace?.media || [], [workspace]);
    useMediaAutoRefresh(activeMedia);

    const episodeShots = useMemo(() => {
        const all = workspace?.shots || [];
        return all
            .filter((shot) => !episodeId || episodeId === "all" || shot.sourceEpisodeId === episodeId)
            .sort((a, b) => a.sortOrder - b.sortOrder);
    }, [workspace?.shots, episodeId]);

    // 切换分集或删除镜头后保证选中有效镜头
    useEffect(() => {
        if (episodeShots.length === 0) {
            if (selectedShotId) setSelectedShotId(null);
            return;
        }
        if (!selectedShotId || !episodeShots.some((shot) => shot.id === selectedShotId)) {
            setSelectedShotId(episodeShots[0].id);
        }
    }, [episodeShots, selectedShotId, setSelectedShotId]);

    const adoptedPrompts = useMemo(() => {
        const map = new Map<string, ComicDramaPromptVersion>();
        for (const prompt of workspace?.promptVersions || []) {
            if (prompt.status !== "adopted") continue;
            const existing = map.get(prompt.shotId);
            if (!existing || prompt.versionNumber > existing.versionNumber) {
                map.set(prompt.shotId, prompt);
            }
        }
        return map;
    }, [workspace?.promptVersions]);

    const [createAssetTarget, setCreateAssetTarget] = useState<{ shot: ComicDramaShot; assetType: ComicDramaAssetType } | null>(null);
    const [projectAssetPickerTarget, setProjectAssetPickerTarget] = useState<{ shot: ComicDramaShot; assetType: ComicDramaAssetType } | null>(null);
    const [assetPickerTarget, setAssetPickerTarget] = useState<{ shot: ComicDramaShot; assetType: ComicDramaAssetType } | null>(null);
    const [linkingAssetKey, setLinkingAssetKey] = useState<string | null>(null);
    const linkingAssetRef = useRef(false);
    const [uploadedAssetImageMap, setUploadedAssetImageMap] = useState<Map<string, string>>(() => new Map());

    const handlePickLibraryAsset = async (payload: InsertAssetPayload) => {
        const target = assetPickerTarget;
        if (!target || linkingAssetRef.current || linkingAssetKey) return;
        linkingAssetRef.current = true;
        setAssetPickerTarget(null);
        const key = `${target.shot.id}:${target.assetType}`;
        setLinkingAssetKey(key);
        const typeLabel = COMIC_DRAMA_ASSET_TYPE_LABELS[target.assetType];
        try {
            const result = await linkLibraryAssetToShot({
                shot: target.shot,
                assetType: target.assetType,
                payload,
            });
            if (result.status === "alreadyLinked") {
                message.info(`${typeLabel}资产「${result.asset.name}」已关联到镜头 #${result.shotNumber}`);
            } else if (result.status === "reused") {
                message.success(`已复用项目中的${typeLabel}资产「${result.asset.name}」并关联到镜头 #${result.shotNumber}`);
            } else {
                message.success(`已从资产库添加${typeLabel}资产「${result.asset.name}」并关联到镜头 #${result.shotNumber}`);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "关联资产库资产失败");
        } finally {
            linkingAssetRef.current = false;
            setLinkingAssetKey(null);
        }
    };

    const assetImageByVersionId = useMemo(() => {
        const map = new Map<string, string>();
        for (const media of activeMedia) {
            if (media.targetType !== "assetVersion" || media.mediaType !== "image") continue;
            if (media.status !== "completed" && media.status !== "needsUpdate") continue;
            const url = readComicDramaMediaUrl(media.resultData);
            if (url && !map.has(media.targetId)) map.set(media.targetId, url);
        }
        // 未通过 AI 生图但已手动上传参考图的资产版本，直接展示上传图
        for (const [versionId, url] of uploadedAssetImageMap.entries()) {
            if (url && !map.has(versionId)) map.set(versionId, url);
        }
        return map;
    }, [activeMedia, uploadedAssetImageMap]);

    const generatingAssetVersionIds = useMemo(
        () => new Set(activeMedia.filter((m) => m.targetType === "assetVersion" && (m.status === "queued" || m.status === "processing")).map((m) => m.targetId)),
        [activeMedia],
    );

    // 批量加载本集镜头引用的资产版本元数据及手动上传图，用于在每镜中区分展示「人物」「场景」「道具」。
    const allShotAssetVersionIdsKey = useMemo(() => {
        const ids = Array.from(new Set(episodeShots.flatMap((shot) => shot.assetVersionIds || []))).sort();
        return JSON.stringify(ids);
    }, [episodeShots]);
    const [assetVersionMetaMap, setAssetVersionMetaMap] = useState<Map<string, ShotAssetVersionMeta>>(() => new Map());
    const [episodeAssetVersions, setEpisodeAssetVersions] = useState<ComicDramaAssetVersion[]>([]);

    useEffect(() => {
        const projectId = workspace?.projectId;
        const assets = workspace?.assets || [];
        const versionIds = JSON.parse(allShotAssetVersionIdsKey) as string[];
        if (!projectId || versionIds.length === 0) {
            setAssetVersionMetaMap(new Map());
            setUploadedAssetImageMap(new Map());
            setEpisodeAssetVersions([]);
            return;
        }
        let cancelled = false;
        const assetById = new Map(assets.map((asset) => [asset.id, asset]));
        listComicDramaAssetVersionsByIds(projectId, versionIds)
            .then((versions) => {
                if (cancelled) return;
                const next = new Map<string, ShotAssetVersionMeta>();
                const nextUploaded = new Map<string, string>();
                for (const version of versions) {
                    const asset = assetById.get(version.assetId);
                    if (!asset) continue;
                    next.set(version.id, {
                        assetId: asset.id,
                        assetType: asset.assetType,
                        assetName: asset.name,
                        versionName: version.versionName,
                    });
                    const uploadedUrl = readAssetVersionReferenceImageUrl(version);
                    if (uploadedUrl) {
                        nextUploaded.set(version.id, uploadedUrl);
                    }
                }
                setAssetVersionMetaMap(next);
                setUploadedAssetImageMap(nextUploaded);
                setEpisodeAssetVersions(versions);
            })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [workspace?.projectId, workspace?.assets, allShotAssetVersionIdsKey]);

    const shotMediaMap = useMemo(() => {
        const map = new Map<string, ComicDramaMediaResult>();
        for (const shot of episodeShots) {
            const media = latestShotMedia(activeMedia, shot.id);
            if (media) map.set(shot.id, media);
        }
        return map;
    }, [episodeShots, activeMedia]);

    const shotStoryboardImageMediaMap = useMemo(() => {
        const map = new Map<string, ComicDramaMediaResult>();
        for (const shot of episodeShots) {
            const imgMedia = activeMedia.find(
                (item) => item.targetType === "shot" && item.targetId === shot.id && item.mediaType === "image" && (item.status === "queued" || item.status === "processing"),
            ) || activeMedia.find(
                (item) => item.targetType === "shot" && item.targetId === shot.id && item.mediaType === "image" && item.adopted,
            ) || activeMedia.find(
                (item) => item.targetType === "shot" && item.targetId === shot.id && item.mediaType === "image",
            );
            if (imgMedia) map.set(shot.id, imgMedia);
        }
        return map;
    }, [episodeShots, activeMedia]);

    // 订阅运行中的提示词合成与拆镜头异步任务，同步左侧主区骨架屏与工具栏按钮态。
    const runningComposeOp = useMemo(
        () => activeOperations.find((op) => op.kind === "composePrompts" && op.status === "running") || null,
        [activeOperations],
    );
    const runningSplitOp = useMemo(
        () => activeOperations.find((op) =>
            op.kind === "splitShots"
            && op.status === "running"
            && (!workspace?.projectId || op.projectId === workspace.projectId)
            && (episodeId === "all" || !op.episodeId || op.episodeId === episodeId),
        ) || null,
        [activeOperations, workspace?.projectId, episodeId],
    );
    const isLocalSplitting = Boolean(
        splittingEpisodeId && (episodeId === "all" || splittingEpisodeId === episodeId),
    );
    const isAgentSplitting = Boolean(
        agentSplittingEpisodeId && (episodeId === "all" || agentSplittingEpisodeId === episodeId),
    );
    const isSplittingShots = isLocalSplitting || Boolean(runningSplitOp) || isAgentSplitting || Boolean(isPipelineSplitting);
    const runningPromptShotIds = useMemo(() => {
        const set = new Set<string>();
        if (runningComposeOp) {
            for (const item of runningComposeOp.items) {
                if (item.status !== "done" && item.status !== "failed") {
                    set.add(item.id);
                }
            }
        }
        return set;
    }, [runningComposeOp]);

    const promptStaleByShotId = useMemo(() => {
        const map = new Map<string, string>();
        for (const shot of episodeShots) {
            const prompt = adoptedPrompts.get(shot.id);
            const imgMedia = shotStoryboardImageMediaMap.get(shot.id);
            const hasStoryboardImg = Boolean(imgMedia && readComicDramaMediaUrl(imgMedia.resultData));
            const reason = computePromptStaleReason(shot, prompt || null, workspace?.settings || null, assetImageByVersionId, hasStoryboardImg);
            if (reason) map.set(shot.id, reason);
        }
        return map;
    }, [episodeShots, adoptedPrompts, shotStoryboardImageMediaMap, workspace?.settings, assetImageByVersionId]);

    const videoStaleByShotId = useMemo(() => {
        const map = new Map<string, string>();
        const assets = workspace?.assets || [];
        for (const shot of episodeShots) {
            const videoMedia = shotMediaMap.get(shot.id);
            if (!videoMedia || videoMedia.mediaType !== "video" || !readComicDramaMediaUrl(videoMedia.resultData)) continue;
            const currentRefs = collectShotReferenceImages(shot, activeMedia, episodeAssetVersions, assets);
            const result = evaluateShotVideoStaleness({
                videoMedia,
                adoptedPrompt: adoptedPrompts.get(shot.id) || null,
                currentRefs,
            });
            if (result.stale) map.set(shot.id, result.reason);
        }
        return map;
    }, [episodeShots, shotMediaMap, activeMedia, episodeAssetVersions, workspace?.assets, adoptedPrompts]);

    const staleVideoShotsSummary = useMemo(
        () => episodeShots
            .filter((shot) => videoStaleByShotId.has(shot.id))
            .map((shot) => ({ shotId: shot.id, shotNumber: shot.shotNumber, reason: videoStaleByShotId.get(shot.id) || "需重生成" })),
        [episodeShots, videoStaleByShotId],
    );

    const filteredShots = useMemo(() => {
        if (filter === "missingVideo") {
            return episodeShots.filter((shot) => {
                const m = shotMediaMap.get(shot.id);
                return !(m && m.mediaType === "video" && (m.status === "completed" || m.status === "needsUpdate") && readComicDramaMediaUrl(m.resultData));
            });
        }
        if (filter === "staleVideo") {
            return episodeShots.filter((shot) => videoStaleByShotId.has(shot.id));
        }
        if (filter === "missingPrompt") {
            return episodeShots.filter((shot) => !adoptedPrompts.has(shot.id));
        }
        if (filter === "stalePrompt") {
            return episodeShots.filter((shot) => promptStaleByShotId.has(shot.id));
        }
        if (filter === "failed") {
            return episodeShots.filter((shot) => shotMediaMap.get(shot.id)?.status === "failed");
        }
        return episodeShots;
    }, [episodeShots, filter, shotMediaMap, videoStaleByShotId, adoptedPrompts, promptStaleByShotId]);

    const previewableVideoShots = useMemo(() => {
        const hasValidVideo = (shot: ComicDramaShot) => {
            const m = shotMediaMap.get(shot.id);
            return Boolean(m && m.mediaType === "video" && readComicDramaMediaUrl(m.resultData));
        };
        const fromFiltered = filteredShots.filter(hasValidVideo);
        if (!videoPreviewShotId || fromFiltered.some((shot) => shot.id === videoPreviewShotId)) {
            return fromFiltered;
        }
        return episodeShots.filter(hasValidVideo);
    }, [filteredShots, episodeShots, shotMediaMap, videoPreviewShotId]);
    const videoPreviewIndex = videoPreviewShotId
        ? previewableVideoShots.findIndex((shot) => shot.id === videoPreviewShotId)
        : -1;
    const videoPreviewShot = videoPreviewShotId
        ? previewableVideoShots[videoPreviewIndex] || episodeShots.find((shot) => shot.id === videoPreviewShotId) || null
        : null;
    const videoPreviewMedia = videoPreviewShot ? shotMediaMap.get(videoPreviewShot.id) : undefined;
    const videoPreviewUrl = videoPreviewMedia?.mediaType === "video"
        ? readComicDramaMediaUrl(videoPreviewMedia.resultData)
        : "";
    const prevPreviewShot = videoPreviewIndex > 0 ? previewableVideoShots[videoPreviewIndex - 1] : null;
    const nextPreviewShot = videoPreviewIndex >= 0 && videoPreviewIndex < previewableVideoShots.length - 1
        ? previewableVideoShots[videoPreviewIndex + 1]
        : null;

    const stats = useMemo(() => {
        let missingVideo = 0;
        let staleVideo = 0;
        let failed = 0;
        let missingPrompt = 0;
        let stalePrompt = 0;
        for (const shot of episodeShots) {
            const m = shotMediaMap.get(shot.id);
            const hasVideo = Boolean(m && m.mediaType === "video" && (m.status === "completed" || m.status === "needsUpdate") && readComicDramaMediaUrl(m.resultData));
            if (!hasVideo) missingVideo += 1;
            if (videoStaleByShotId.has(shot.id)) staleVideo += 1;
            if (m?.status === "failed") failed += 1;
            if (!adoptedPrompts.has(shot.id)) missingPrompt += 1;
            if (promptStaleByShotId.has(shot.id)) stalePrompt += 1;
        }
        const totalDuration = episodeShots.reduce((acc, s) => acc + Number(s.durationSeconds || 0), 0);
        return { missingVideo, staleVideo, failed, missingPrompt, stalePrompt, totalDuration };
    }, [episodeShots, shotMediaMap, videoStaleByShotId, adoptedPrompts, promptStaleByShotId]);

    if (!workspace) return null;

    const activeShot = episodeShots.find((shot) => shot.id === selectedShotId) || episodeShots[0] || null;
    const activeShotIndex = activeShot ? episodeShots.findIndex((shot) => shot.id === activeShot.id) : -1;
    const pendingDraft = workspace.shotDrafts.find((draft) => draft.status === "pending") || null;

    const openSplitModal = (suggestionKey?: string) => {
        if (!workspace.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空");
            return;
        }
        const targetEpisodeId = episodeId !== "all" ? episodeId : workspace.scriptProject.episodes[0]?.id;
        const targetEp = workspace.scriptProject.episodes.find((item) => item.id === targetEpisodeId);
        const targetEpLabel = targetEp ? `第${targetEp.episodeNumber}集《${targetEp.title || "未命名"}》` : "当前分集";
        const cardTitle = `待确认 · AI 拆分镜头（${targetEpLabel}）`;
        const cardDescription = "将基于当前分集剧本正文自动拆分为连续镜头草稿，确认参数后开始拆分；生成后可在左右对比弹窗中审阅生效。";
        const eventId = pushAgentEvent({
            kind: "splitConfig",
            status: "pending",
            title: cardTitle,
            description: cardDescription,
            confirmLabel: "确认拆镜头",
            cancelLabel: "取消",
            splitDefaults: {
                episodeId: targetEpisodeId,
                rhythm: DEFAULT_NARRATIVE_RHYTHM,
                shotDuration: "medium",
                shotCount: null,
                focus: "",
                model: config.textModel || "",
            },
            onConfirm: async (payload?: ComicDramaSplitDraftPayload) => {
                if (!payload?.model) {
                    message.warning("请先选择拆镜头使用的文本模型");
                    return;
                }
                const modelDisplay = modelOptionName(payload.model);
                recordAgentCard({
                    title: cardTitle,
                    tag: modelDisplay,
                    description: cardDescription,
                    details: formatSplitConfigDetails(payload, modelDisplay),
                    outcome: "confirmed",
                    suggestionKey,
                });
                removeAgentEvent(eventId);
                if (!useComicDramaStore.getState().workspace?.settings.visualStyle?.trim()) {
                    recordAgentCard({
                        title: `AI 拆分镜头失败 · ${targetEpLabel}`,
                        tag: modelDisplay,
                        description: "视觉风格不能为空",
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError("视觉风格不能为空");
                    return;
                }
                setSplittingEpisodeId(payload.episodeId || episodeId || "all");
                try {
                    const started = await startGenerateComicDramaShotDraftAsync({
                        projectId: workspace.projectId,
                        episodeId: payload.episodeId,
                        shotCount: payload.shotCount ?? undefined,
                        rhythm: payload.rhythm,
                        focus: payload.focus,
                        shotDuration: payload.shotDuration,
                        model: payload.model,
                        confirmed: true,
                    });
                    upsertActiveOperation(started.operation, started.sessionId);
                } catch (error) {
                    recordAgentCard({
                        title: `AI 拆分镜头启动失败 · ${targetEpLabel}`,
                        tag: modelDisplay,
                        description: formatCardErrorMessage(error, "AI 拆镜头失败"),
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error, { fallbackMessage: "AI 拆镜头失败" });
                } finally {
                    setSplittingEpisodeId(null);
                }
            },
        });
    };

    const handleAddManualShot = async () => {
        const nextNumber = workspace.shots.length > 0 ? Math.max(...workspace.shots.map((s) => s.shotNumber)) + 1 : 1;
        try {
            const saved = await saveShot({
                id: `shot_${Date.now()}`,
                sourceEpisodeId: episodeId !== "all" ? episodeId : workspace.scriptProject.episodes[0]?.id,
                sourceSceneId: undefined,
                sourceScriptExcerpt: "",
                shotNumber: nextNumber,
                sortOrder: workspace.shots.length,
                durationSeconds: 5,
                shotSize: "中景",
                composition: "",
                visualDescription: `新建镜头：可在右侧「镜头精调」编辑画面描述或直接让 ${assistantName} 完善。`,
                actionDescription: "",
                cameraMovement: "固定镜头",
                lightingAtmosphere: "",
                dialogueVoiceover: "",
                soundDescription: "",
                styleOverride: "",
                includeSubtitles: false,
                productionStatus: "draft",
                assetVersionIds: [],
                revision: 0,
            });
            setSelectedShotId(saved.id);
            setRightOpen(true);
            if (!splitRightMode) setRightTab("inspector");
            message.success(`已添加镜头 #${saved.shotNumber}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "添加镜头失败");
        }
    };

    const handleToggleShotSubtitles = async (shot: ComicDramaShot, checked: boolean) => {
        if (togglingSubtitleShotId === shot.id) return;
        setTogglingSubtitleShotId(shot.id);
        try {
            await saveShot({
                id: shot.id,
                sourceEpisodeId: shot.sourceEpisodeId,
                sourceSceneId: shot.sourceSceneId,
                sourceScriptExcerpt: shot.sourceScriptExcerpt,
                shotNumber: shot.shotNumber,
                sortOrder: shot.sortOrder,
                durationSeconds: shot.durationSeconds,
                shotSize: shot.shotSize,
                composition: shot.composition,
                visualDescription: shot.visualDescription,
                actionDescription: shot.actionDescription,
                cameraMovement: shot.cameraMovement,
                lightingAtmosphere: shot.lightingAtmosphere,
                dialogueVoiceover: shot.dialogueVoiceover,
                soundDescription: shot.soundDescription,
                styleOverride: shot.styleOverride,
                includeSubtitles: checked,
                productionStatus: shot.productionStatus,
                assetVersionIds: shot.assetVersionIds,
                revision: shot.revision,
            });
            const hasAdoptedPrompt = adoptedPrompts.has(shot.id);
            message.success(
                checked
                    ? (hasAdoptedPrompt
                        ? `镜头 #${shot.shotNumber} 已开启画面字幕，并已自动同步到最终提示词`
                        : `镜头 #${shot.shotNumber} 已开启画面字幕，AI 合成提示词时将自动包含字幕显示`)
                    : (hasAdoptedPrompt
                        ? `镜头 #${shot.shotNumber} 已关闭画面字幕，并已同步更新最终提示词`
                        : `镜头 #${shot.shotNumber} 已关闭画面字幕`),
            );
        } catch (error) {
            message.error(error instanceof Error ? error.message : "更新字幕开关失败");
        } finally {
            setTogglingSubtitleShotId(null);
        }
    };

    const handleMoveShot = async (index: number, direction: "up" | "down") => {
        const targetIndex = direction === "up" ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= filteredShots.length) return;
        const moving = filteredShots[index];
        const swapping = filteredShots[targetIndex];
        const allOrdered = [...workspace.shots].sort((a, b) => a.sortOrder - b.sortOrder).map((s) => s.id);
        const posA = allOrdered.indexOf(moving.id);
        const posB = allOrdered.indexOf(swapping.id);
        if (posA < 0 || posB < 0) return;
        allOrdered[posA] = swapping.id;
        allOrdered[posB] = moving.id;
        try {
            await reorderShots(allOrdered);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "调整镜头顺序失败");
        }
    };

    const resolveAssetBatchTargets = async (
        shots: ComicDramaShot[],
        onlyMissing = true,
        filterType?: ComicDramaAssetType,
    ): Promise<{ versionIds: string[]; types: ComicDramaAssetType[] } | null> => {
        const candidateIds = new Set<string>();
        for (const shot of shots) {
            for (const versionId of shot.assetVersionIds) {
                if (generatingAssetVersionIds.has(versionId)) continue;
                if (onlyMissing && assetImageByVersionId.has(versionId)) continue;
                candidateIds.add(versionId);
            }
        }
        if (candidateIds.size === 0) {
            message.info(filterType === "character"
                ? "没有需要生成的人物资产图"
                : filterType === "scene"
                    ? "没有需要生成的场景资产图"
                    : "没有需要补齐的资产图");
            return null;
        }
        const typeByVersionId = new Map<string, ComicDramaAssetType>();
        for (const id of candidateIds) {
            const meta = assetVersionMetaMap.get(id);
            if (meta) typeByVersionId.set(id, meta.assetType);
        }
        if ([...candidateIds].some((id) => !typeByVersionId.has(id))) {
            await Promise.all(workspace.assets.map(async (asset) => {
                for (const version of await listComicDramaAssetVersions(workspace.projectId, asset.id)) {
                    if (candidateIds.has(version.id)) typeByVersionId.set(version.id, asset.assetType);
                }
            }));
        }
        const versionIds = [...candidateIds].filter((id) => {
            const assetType = typeByVersionId.get(id);
            if (!assetType) return false;
            return filterType ? assetType === filterType : true;
        });
        if (versionIds.length === 0) {
            message.info(filterType === "character"
                ? "没有找到可生成的人物资产"
                : filterType === "scene"
                    ? "没有找到可生成的场景资产"
                    : "没有找到可生成的资产");
            return null;
        }
        return { versionIds, types: versionIds.map((id) => typeByVersionId.get(id)!) };
    };

    const openAssetBatchForShots = async (shots: ComicDramaShot[], onlyMissing = true, filterType?: ComicDramaAssetType) => {
        const targetKey = `${shots.length === 1 ? shots[0].id : "__episode__"}:${filterType || "all"}`;
        setLoadingAssetBatchId(targetKey);
        try {
            const resolved = await resolveAssetBatchTargets(shots, onlyMissing, filterType);
            if (resolved) setAssetBatch(resolved);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载资产失败");
        } finally {
            setLoadingAssetBatchId(null);
        }
    };

    const handleComposeSinglePrompt = (
        shot: ComicDramaShot,
        preset?: { instruction?: string; mode?: "regenerate" | "refine" },
    ) => {
        if (runningComposeOp) {
            setRightOpen(true);
            setRightTab("agent");
            message.info("当前已有提示词合成任务在运行中，请等待完成或先在右侧取消");
            return;
        }
        if (!workspace.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空");
            return;
        }
        if (!promptModel) {
            message.warning("请先在模型设置中选择默认文本模型");
            return;
        }
        const existingPrompt = adoptedPrompts.get(shot.id);
        const hasExistingPrompt = Boolean(existingPrompt);
        const missingAssetCount = (shot.assetVersionIds || []).filter((id) => !assetImageByVersionId.has(id)).length;
        const actionVerb = preset?.mode === "refine" ? "精修" : hasExistingPrompt ? "重写" : "生成";
        const modelDisplay = modelOptionName(promptModel);
        const cardTitle = `待确认 · AI ${actionVerb}镜头 #${shot.shotNumber} 最终提示词`;
        const cardDescription = `按实际消耗 Token 实时结算（${promptBillingRate}）。可选择模型或补充导演微调指令，确认后流式生成并自动采用。`;
        setSelectedShotId(shot.id);
        setMentionedShotIds((prev) => (prev.includes(shot.id) ? prev : [...prev, shot.id]));
        const eventId = pushAgentEvent({
            dedupeKey: `composePrompt:${shot.id}`,
            kind: "composeConfig",
            status: "pending",
            title: cardTitle,
            tag: modelDisplay,
            description: cardDescription,
            confirmLabel: hasExistingPrompt ? `确认${actionVerb}` : "确认生成",
            cancelLabel: "取消",
            composeDefaults: {
                model: promptModel,
                instruction: preset?.instruction || "",
                mode: preset?.mode || "regenerate",
                missingAssetCount,
                manualEditWarning: existingPrompt?.sourceType === "manual",
                onFixMissingAssets: missingAssetCount > 0
                    ? () => void openAssetBatchForShots([shot], true)
                    : undefined,
            },
            onConfirm: async (rawPayload) => {
                const payload = rawPayload as ComicDramaComposePromptPayload | undefined;
                const effectiveModel = payload?.model || promptModel;
                const effectiveDisplay = modelOptionName(effectiveModel);
                recordAgentCard({
                    title: cardTitle,
                    tag: effectiveDisplay,
                    description: payload?.instruction
                        ? `${cardDescription}\n微调指令：${payload.instruction}`
                        : cardDescription,
                    outcome: "confirmed",
                });
                removeAgentEvent(eventId);
                const latestWorkspace = useComicDramaStore.getState().workspace;
                if (!latestWorkspace?.settings.visualStyle?.trim()) {
                    recordAgentCard({
                        title: `镜头 #${shot.shotNumber} 最终提示词${actionVerb}失败`,
                        tag: effectiveDisplay,
                        description: "视觉风格不能为空",
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError("视觉风格不能为空");
                    return;
                }
                setComposingShotId(shot.id);
                try {
                    const started = await startComposeComicDramaPromptsAsync({
                        projectId: latestWorkspace.projectId,
                        expectedRevision: latestWorkspace.revision,
                        shotIds: [shot.id],
                        model: effectiveModel,
                        confirmed: true,
                        instruction: payload?.instruction || undefined,
                        mode: payload?.mode || "regenerate",
                    });
                    upsertActiveOperation(started.operation, started.sessionId);
                } catch (error) {
                    recordAgentCard({
                        title: `镜头 #${shot.shotNumber} 最终提示词${actionVerb}启动失败`,
                        tag: effectiveDisplay,
                        description: formatCardErrorMessage(error, "生成最终提示词失败"),
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error, { fallbackMessage: "生成最终提示词失败", shotId: shot.id });
                } finally {
                    setComposingShotId(null);
                }
            },
        });
    };

    const executeBatchComposePrompts = async (
        targets: string[],
        options?: {
            showAgentCard?: boolean;
            rethrowOnError?: boolean;
            suggestionKey?: string;
            model?: string;
            instruction?: string;
            mode?: "regenerate" | "refine";
            skipUnchanged?: boolean;
        },
    ): Promise<boolean> => {
        const effectiveModel = options?.model || promptModel;
        const modelDisplay = modelOptionName(effectiveModel);
        if (options?.showAgentCard) {
            setBatchComposing(true);
            try {
                const latestWorkspace = useComicDramaStore.getState().workspace;
                if (!latestWorkspace) return false;
                const started = await startComposeComicDramaPromptsAsync({
                    projectId: latestWorkspace.projectId,
                    expectedRevision: latestWorkspace.revision,
                    shotIds: targets,
                    model: effectiveModel,
                    confirmed: true,
                    instruction: options?.instruction || undefined,
                    mode: options?.mode || "regenerate",
                    skipUnchanged: options?.skipUnchanged,
                });
                upsertActiveOperation(started.operation, started.sessionId);
                if (options.suggestionKey) {
                    recordAgentCard({
                        title: `已启动批量合成 ${targets.length} 个镜头提示词`,
                        tag: modelDisplay,
                        description: "已在下方展开实时逐镜进度卡片，可点击任一镜头查看生成流或中途取消。",
                        outcome: "confirmed",
                        suggestionKey: options.suggestionKey,
                    }, { focus: false });
                }
                return true;
            } catch (error) {
                recordAgentCard({
                    title: "批量合成提示词启动失败",
                    tag: modelDisplay,
                    description: formatCardErrorMessage(error, "批量合成提示词失败"),
                    outcome: "error",
                }, { focus: false });
                handleGenerationError(error, { fallbackMessage: "批量合成提示词失败", shotId: targets[0] });
                if (options?.rethrowOnError) throw error;
                return false;
            } finally {
                setBatchComposing(false);
            }
        }
        setBatchComposing(true);
        let handledError = false;
        try {
            const res = await composePromptsBatch(workspace.projectId, targets, effectiveModel);
            if (res.succeededShotIds.length === 0 && res.failureMessage) {
                handledError = true;
                handleGenerationError(res.failureMessage, { fallbackMessage: "批量合成提示词失败", shotId: targets[0] });
                if (options?.rethrowOnError) throw new Error(res.failureMessage);
                return false;
            }
            if (res.failedShotIds.length > 0) {
                message.warning(`已合成 ${res.succeededShotIds.length} 个镜头，失败 ${res.failedShotIds.length} 个`);
            } else {
                message.success(`已为 ${res.succeededShotIds.length} 个镜头合成并采用最终提示词`);
            }
            return true;
        } catch (error) {
            if (!handledError) {
                handleGenerationError(error, { fallbackMessage: "批量合成提示词失败", shotId: targets[0] });
            }
            if (options?.rethrowOnError) throw error;
            return false;
        } finally {
            setBatchComposing(false);
        }
    };

    const handleBatchComposeMissingPrompts = (shotIds?: string[], overrideLabel?: string, overrideModel?: string) => {
        if (runningComposeOp) {
            setRightOpen(true);
            setRightTab("agent");
            message.info("当前已有提示词合成任务在运行中，请等待完成或先在右侧取消");
            return;
        }
        if (!workspace.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空");
            return;
        }
        const targets = shotIds && shotIds.length > 0
            ? shotIds
            : episodeShots.filter((shot) => !adoptedPrompts.has(shot.id)).map((shot) => shot.id);
        if (targets.length === 0) {
            message.info("当前分集所有镜头均已具备最终提示词");
            return;
        }
        const targetModel = overrideModel || promptModel;
        if (!targetModel) {
            message.warning("请先在模型设置中选择默认文本模型");
            return;
        }
        const targetShotObjs = targets
            .map((id) => workspace.shots.find((s) => s.id === id))
            .filter((s): s is ComicDramaShot => Boolean(s));
        const missingAssetIds = new Set<string>();
        for (const s of targetShotObjs) {
            for (const vid of s.assetVersionIds || []) {
                if (!assetImageByVersionId.has(vid)) missingAssetIds.add(vid);
            }
        }
        const hasManualEdit = targets.some((id) => adoptedPrompts.get(id)?.sourceType === "manual");
        const modelDisplay = modelOptionName(targetModel);
        const cardTitle = overrideLabel || `待确认 · 批量合成 ${targets.length} 个镜头提示词`;
        const cardDescription = `按实际消耗 Token 实时结算（${promptBillingRate}）。可选择模型或补充统一导演指令，确认后流式生成并采用最新版本。`;
        const eventId = pushAgentEvent({
            dedupeKey: `composePromptsBatch:${episodeId}`,
            kind: "composeConfig",
            status: "pending",
            title: cardTitle,
            tag: modelDisplay,
            description: cardDescription,
            confirmLabel: "确认生成",
            cancelLabel: "取消",
            composeDefaults: {
                model: targetModel,
                instruction: "",
                mode: "regenerate",
                missingAssetCount: missingAssetIds.size,
                manualEditWarning: hasManualEdit,
                onFixMissingAssets: missingAssetIds.size > 0
                    ? () => void openAssetBatchForShots(targetShotObjs, true)
                    : undefined,
            },
            onConfirm: async (rawPayload) => {
                const payload = rawPayload as ComicDramaComposePromptPayload | undefined;
                const chosenModel = payload?.model || targetModel;
                const chosenDisplay = modelOptionName(chosenModel);
                recordAgentCard({
                    title: cardTitle,
                    tag: chosenDisplay,
                    description: payload?.instruction
                        ? `${cardDescription}\n微调指令：${payload.instruction}`
                        : cardDescription,
                    outcome: "confirmed",
                });
                removeAgentEvent(eventId);
                await executeBatchComposePrompts(targets, {
                    showAgentCard: true,
                    model: chosenModel,
                    instruction: payload?.instruction || undefined,
                    mode: payload?.mode || "regenerate",
                });
            },
        });
    };

    // 响应外部「合成成片 / 一键导出 / 5.成片」跳转请求
    useEffect(() => {
        if (!episodeExportRequest) return;
        setViewMode("preview");
        setPreviewSubMode("merged");
        setPreviewPlaying(false);
        if (episodeExportRequest.autoStart) {
            setMergedAutoStartNonce((n) => n + 1);
        } else {
            setMergedAutoStartNonce(0);
        }
        clearEpisodeExportRequest();
    }, [episodeExportRequest, clearEpisodeExportRequest]);

    const openMergedPreview = (autoStart = false) => {
        setViewMode("preview");
        setPreviewSubMode("merged");
        setPreviewPlaying(false);
        if (autoStart) {
            setMergedAutoStartNonce((n) => n + 1);
        } else {
            setMergedAutoStartNonce(0);
        }
    };

    // 离开本集成片子视图时重置自动合成信号，避免重新挂载时残留触发
    useEffect(() => {
        if (viewMode !== "preview" || previewSubMode !== "merged") {
            setMergedAutoStartNonce(0);
        }
    }, [viewMode, previewSubMode]);

    const handleExportCurrentEpisode = async (): Promise<boolean> => {
        openMergedPreview(true);
        return true;
    };

    const handleMentionShot = (shotId: string) => {
        setSelectedShotId(shotId);
        setRightOpen(true);
        if (!splitRightMode) setRightTab("agent");
        setMentionedShotIds((prev) => (prev.includes(shotId) ? prev : [...prev, shotId]));
    };

    const handleOpenInspectorForShot = (shotId: string) => {
        setSelectedShotId(shotId);
        setRightOpen(true);
        if (!splitRightMode) setRightTab("inspector");
    };

    // 响应 AI 制片助手建议卡片：在对话内确认后直接进入预扣费与生成扣费流程，不再弹出二次预算确认窗
    const handleAgentSuggestion = async (
        suggestion: ComicDramaAgentActionSuggestion,
        suggestionKey: string,
        overrideModel?: string,
    ): Promise<boolean> => {
        switch (suggestion.actionType) {
            case "oneClickEpisode": {
                const needsSplit = episodeShots.length === 0;
                const readyAssetVersionIds = new Set(
                    activeMedia
                        .filter((item) => item.targetType === "assetVersion" && item.mediaType === "image"
                            && (item.status === "completed" || item.status === "needsUpdate") && readComicDramaMediaUrl(item.resultData))
                        .map((item) => item.targetId),
                );
                const missingAssetVersionIds = Array.from(
                    new Set(episodeShots.flatMap((shot) => shot.assetVersionIds).filter((id) => !readyAssetVersionIds.has(id))),
                );
                const missingPromptShotIds = episodeShots.map((shot) => shot.id).filter((id) => !adoptedPrompts.has(id));
                const completedVideoShotIds = new Set(
                    activeMedia
                        .filter((item) => item.targetType === "shot" && item.mediaType === "video"
                            && (item.status === "completed" || item.status === "needsUpdate") && readComicDramaMediaUrl(item.resultData))
                        .map((item) => item.targetId),
                );
                const missingVideoShotIds = episodeShots.map((shot) => shot.id).filter((id) => !completedVideoShotIds.has(id));
                const includeSplit = needsSplit;
                const includeAssets = needsSplit || missingAssetVersionIds.length > 0;
                const includePrompts = needsSplit || missingPromptShotIds.length > 0;
                const includeVideos = needsSplit || missingVideoShotIds.length > 0;
                const includeExport = false;
                if (!includeSplit && !includeAssets && !includePrompts && !includeVideos) {
                    message.info("当前分集所有步骤均已完成");
                    return true;
                }
                if ((includeSplit || includeAssets || includePrompts) && !workspace.settings.visualStyle?.trim()) {
                    handleGenerationError("视觉风格不能为空");
                    return false;
                }
                const [lastAsset, lastVideo] = await Promise.all([
                    loadAssetImageLastUsedSettings().catch(() => ({} as Partial<AssetImageLastUsedSettings>)),
                    loadShotGenerationLastUsedSettings().catch(() => ({} as Partial<ShotGenerationLastUsedSettings>)),
                ]);
                const textModel = config.textModel || "";
                const imageModel = lastAsset.model && config.imageModels.includes(lastAsset.model) ? lastAsset.model : config.imageModel || "";
                const videoModel = lastVideo.model && config.videoModels.includes(lastVideo.model) ? lastVideo.model : config.videoModel || "";
                const videoResolution = lastVideo.vquality || config.vquality || "720p";
                const videoSize = sizeFromAspectRatio(config, workspace.settings.aspectRatio);
                if ((includeSplit || includePrompts) && !textModel) {
                    message.warning("请选择用于拆镜头与合成提示词的文本模型");
                    return false;
                }
                if (includeAssets && !imageModel) {
                    message.warning("请选择用于补齐资产图的生图模型");
                    return false;
                }
                if (includeVideos && !videoModel) {
                    message.warning("请选择用于生成镜头视频的视频模型");
                    return false;
                }
                const eventId = pushAgentEvent({
                    kind: "info",
                    status: "running",
                    title: "正在启动一键出集流水线",
                    description: "正在校验余额并提交后台生成任务…",
                });
                try {
                    const pipeline = await startComicDramaPipeline({
                        projectId: workspace.projectId,
                        episodeId: episodeId === "all" ? null : episodeId,
                        executionMode: "auto",
                        includeSplit,
                        includeAssets,
                        includePrompts,
                        includeVideos,
                        includeExport,
                        textModel,
                        imageModel,
                        videoModel,
                        shotDuration: "medium",
                        rhythm: DEFAULT_NARRATIVE_RHYTHM,
                        videoSize,
                        videoResolution,
                        confirmed: true,
                        suggestionKey,
                    });
                    onPipelineStarted?.(pipeline, suggestionKey);
                    void refreshCreditWallets().catch(() => undefined);
                    removeAgentEvent(eventId);
                    message.success("单集一键出集流水线已启动");
                    return true;
                } catch (error) {
                    removeAgentEvent(eventId);
                    recordAgentCard({
                        title: "启动一键出集失败",
                        description: formatCardErrorMessage(error, "启动一键出集失败"),
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error, { fallbackMessage: "启动一键出集失败" });
                    return false;
                }
            }
            case "splitEpisode":
                openSplitModal(suggestionKey);
                return true;
            case "generateAssets": {
                if (!workspace.settings.visualStyle?.trim()) {
                    handleGenerationError("视觉风格不能为空");
                    return false;
                }
                const targetShots = suggestion.shotIds.length > 0
                    ? workspace.shots.filter((s) => suggestion.shotIds.includes(s.id))
                    : episodeShots;
                if (suggestion.shotIds.length > 0 && targetShots.length === 0) {
                    message.warning("目标镜头已不存在");
                    return false;
                }
                let resolved: { versionIds: string[]; types: ComicDramaAssetType[] } | null = null;
                try {
                    resolved = await resolveAssetBatchTargets(targetShots, true);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "加载资产失败");
                    return false;
                }
                if (!resolved) return true;
                const lastUsed = await loadAssetImageLastUsedSettings().catch(() => ({} as Partial<AssetImageLastUsedSettings>));
                const model = lastUsed.model && config.imageModels.includes(lastUsed.model) ? lastUsed.model : config.imageModel || "";
                if (!model) {
                    message.warning(translate("comicDrama.selectAGenerationModelFirst"));
                    return false;
                }
                const quality = lastUsed.quality || config.quality || "medium";
                const resolution = resolveSupportedImageResolution(
                    config.modelCosts,
                    model,
                    lastUsed.resolution || config.imageResolution || "2K",
                );
                const bucket = resolveAssetSizeBucket(resolved.types);
                const parsedSize = parseAssetGenSizeOption(
                    normalizeAssetGenSizeOption(lastUsed.sizeByCategory?.[bucket], resolved.types, workspace.settings.aspectRatio || ""),
                );
                const eventId = pushAgentEvent({
                    kind: "info",
                    status: "running",
                    title: `正在提交 ${resolved.versionIds.length} 个资产图生成任务`,
                    description: `使用模型「${modelOptionName(model)}」，正在预扣积分并创建任务…`,
                });
                try {
                    const result = await createGenerationTask({
                        targetType: "assetVersion",
                        targetIds: resolved.versionIds,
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
                    const costText = charged.greaterThan(0) ? `本次预扣 ${creditText(charged)} 积分` : "本次免费";
                    removeAgentEvent(eventId);
                    recordMediaTrackerCard(
                        {
                            mediaType: "image",
                            modelLabel: modelOptionName(model),
                            chargedCredits: charged.greaterThan(0) ? creditText(charged) : undefined,
                            items: result.mediaResults.map((item, idx) => {
                                const meta = assetVersionMetaMap.get(item.targetId);
                                return {
                                    mediaId: item.id,
                                    targetId: item.targetId,
                                    name: meta ? meta.assetName : `资产图 #${idx + 1}`,
                                };
                            }),
                        },
                        { suggestionKey },
                    );
                    message.success(`${translate("comicDrama.createdCountAssetImageTasksCheckProgressInTheMedia", { value0: result.taskCount })}（${costText}）`);
                    return true;
                } catch (error) {
                    removeAgentEvent(eventId);
                    recordAgentCard({
                        title: "提交资产图生成任务失败",
                        tag: modelOptionName(model),
                        description: formatCardErrorMessage(error, "提交资产图生成任务失败"),
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error);
                    return false;
                }
            }
            case "composePrompts": {
                if (!workspace.settings.visualStyle?.trim()) {
                    handleGenerationError("视觉风格不能为空");
                    return false;
                }
                const effectiveModel = overrideModel || promptModel;
                if (!effectiveModel) {
                    message.warning("请先在模型设置中选择默认文本模型");
                    return false;
                }
                const targets = suggestion.shotIds.length > 0
                    ? suggestion.shotIds.filter((id) => workspace.shots.some((s) => s.id === id))
                    : episodeShots.filter((shot) => !adoptedPrompts.has(shot.id) || promptStaleByShotId.has(shot.id)).map((shot) => shot.id);
                if (suggestion.shotIds.length > 0 && targets.length === 0) {
                    message.warning("目标镜头已不存在");
                    return false;
                }
                if (targets.length === 0) {
                    message.info("当前分集所有镜头均已具备最新最终提示词");
                    return true;
                }
                return await executeBatchComposePrompts(targets, { showAgentCard: true, suggestionKey, model: effectiveModel });
            }
            case "generateVideos": {
                const rawTargets = suggestion.shotIds.length > 0
                    ? suggestion.shotIds.filter((id) => workspace.shots.some((s) => s.id === id))
                    : episodeShots.filter((shot) => {
                        const m = shotMediaMap.get(shot.id);
                        return !(m && m.mediaType === "video" && (m.status === "completed" || m.status === "needsUpdate") && readComicDramaMediaUrl(m.resultData));
                    }).map((shot) => shot.id);
                if (suggestion.shotIds.length > 0 && rawTargets.length === 0) {
                    message.warning("目标镜头已不存在");
                    return false;
                }
                const targetIds = rawTargets.length > 0 ? rawTargets : episodeShots.map((s) => s.id);
                if (targetIds.length === 0) {
                    message.info("当前分集暂无可生成的镜头");
                    return true;
                }
                const targetShots = targetIds
                    .map((id) => workspace.shots.find((s) => s.id === id))
                    .filter((s): s is ComicDramaShot => Boolean(s));
                const missingPromptShots = targetShots.filter((shot) => !adoptedPrompts.has(shot.id));
                if (missingPromptShots.length > 0) {
                    message.warning(`镜头 ${missingPromptShots.map((s) => `#${s.shotNumber}`).join("、")} 尚未生成最终提示词，请先合成最终提示词`);
                    return false;
                }
                const lastUsed = await loadShotGenerationLastUsedSettings().catch(() => ({} as Partial<ShotGenerationLastUsedSettings>));
                const model = lastUsed.model && config.videoModels.includes(lastUsed.model) ? lastUsed.model : config.videoModel || "";
                if (!model) {
                    message.warning(translate("comicDrama.selectAGenerationModelFirst"));
                    return false;
                }
                const size = lastUsed.size || sizeFromAspectRatio(config, workspace.settings.aspectRatio);
                const resolution = lastUsed.vquality || config.vquality || "720p";
                const isBatch = targetShots.length > 1;
                const versionIds = [...new Set(targetShots.flatMap((shot) => shot.assetVersionIds || []))];
                const versions = versionIds.length > 0
                    ? await listComicDramaAssetVersionsByIds(workspace.projectId, versionIds).catch(() => [])
                    : [];
                const refCounts = targetShots.map((shot) => countShotReferenceImages(shot, activeMedia, versions));
                const constraintIssue = targetShots.map((shot, idx) => {
                    const imageCount = refCounts[idx] || 0;
                    const seconds = isBatch ? shot.durationSeconds : String(shot.durationSeconds || config.videoSeconds || "5");
                    const issue = readVideoGenerationConstraintIssue({
                        config,
                        model,
                        mode: imageCount > 0 ? "image-to-video" : "text-to-video",
                        size,
                        seconds,
                        imageCount,
                    });
                    return issue ? `${shot.shotNumber}：${issue}` : "";
                }).find(Boolean) || "";
                if (constraintIssue) {
                    handleGenerationError(constraintIssue, { shotId: targetShots[0]?.id });
                    return false;
                }
                const settings = {
                    mediaType: "video",
                    size,
                    resolution,
                    ...(isBatch
                        ? { usePlannedShotDuration: true }
                        : {
                            seconds: String(targetShots[0].durationSeconds || config.videoSeconds || "5"),
                            videoGenerationMode: (refCounts[0] || 0) > 0 ? "image-to-video" : "text-to-video",
                        }),
                };
                const eventId = pushAgentEvent({
                    kind: "info",
                    status: "running",
                    title: `正在提交 ${targetIds.length} 个镜头视频生成任务`,
                    description: `使用模型「${modelOptionName(model)}」，正在预扣积分并创建任务…`,
                });
                try {
                    const res = await createGenerationTask({ targetType: "shot", targetIds, model, settings });
                    const charged = creditAmount(res.chargedCredits ?? 0);
                    const costText = charged.greaterThan(0) ? `本次预扣 ${creditText(charged)} 积分` : "本次免费";
                    removeAgentEvent(eventId);
                    const shotById = new Map(workspace.shots.map((shot) => [shot.id, shot]));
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
                        { suggestionKey },
                    );
                    message.success(
                        `${isBatch
                            ? translate("comicDrama.createdCountVideoGenerationTasksStoryboardProgressWillUpdateAutomatically", { value0: res.taskCount })
                            : translate("comicDrama.videoGenerationTaskCreatedStoryboardProgressWillUpdateAutomatically")}（${costText}）`,
                    );
                    return true;
                } catch (error) {
                    removeAgentEvent(eventId);
                    recordAgentCard({
                        title: "提交镜头视频生成任务失败",
                        tag: modelOptionName(model),
                        description: formatCardErrorMessage(error, "提交镜头视频生成任务失败"),
                        outcome: "error",
                    }, { focus: false });
                    handleGenerationError(error, { shotId: targetIds[0] });
                    return false;
                }
            }
            case "exportVideo": {
                const ok = await handleExportCurrentEpisode();
                if (ok) {
                    recordAgentCard({
                        title: "已启动当前分集成片导出",
                        description: "已切换至成片预览并开始合成当前分集视频。",
                        outcome: "done",
                        suggestionKey,
                    });
                }
                return ok;
            }
            default:
                return true;
        }
    };

    const handleGenerateStoryboardImage = async (shot: ComicDramaShot) => {
        const lastUsed = await loadAssetImageLastUsedSettings().catch(() => ({} as Partial<AssetImageLastUsedSettings>));
        const model = lastUsed.model && config.imageModels.includes(lastUsed.model) ? lastUsed.model : config.imageModel || "";
        if (!model) {
            message.warning(translate("comicDrama.selectAGenerationModelFirst"));
            return;
        }
        const quality = lastUsed.quality || config.quality || "medium";
        const resolution = resolveSupportedImageResolution(
            config.modelCosts,
            model,
            lastUsed.resolution || config.imageResolution || "2K",
        );
        const size = workspace.settings.aspectRatio || config.size || "16:9";
        const settings: Record<string, unknown> = { mediaType: "image", quality, resolution, size };
        let estimatedText = "报价获取失败";
        try {
            const quote = await estimateComicDramaGeneration({
                projectId: workspace.projectId,
                targetType: "shot",
                targetIds: [shot.id],
                model,
                settings,
            });
            const credits = creditAmount(quote.estimatedCredits ?? 0);
            estimatedText = credits.greaterThan(0) ? `预计消耗 ${creditText(credits)} 积分` : "预计免费";
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("comicDrama.estimateFailed"));
            return;
        }
        modal.confirm({
            title: `生成镜头 #${String(shot.shotNumber).padStart(2, "0")} 分镜首帧图`,
            content: (
                <div className="space-y-1.5 text-xs leading-5 text-[var(--studio-text)]">
                    <p className="m-0">模型：<strong>{modelOptionName(model)}</strong>（{resolution} · {size}）</p>
                    <p className="m-0 text-[var(--studio-warning)] font-medium">{estimatedText}（失败自动退还）</p>
                    <p className="m-0 text-[var(--studio-muted)]">生成完成后将作为 @图片1 锚定本镜首帧构图，用于后续视频生成。</p>
                </div>
            ),
            okText: "确认生成",
            cancelText: "取消",
            onOk: async () => {
                try {
                    const res = await createGenerationTask({
                        targetType: "shot",
                        targetIds: [shot.id],
                        model,
                        settings,
                    });
                    const charged = creditAmount(res.chargedCredits ?? 0);
                    recordMediaTrackerCard(
                        {
                            mediaType: "image",
                            modelLabel: modelOptionName(model),
                            chargedCredits: charged.greaterThan(0) ? creditText(charged) : undefined,
                            items: res.mediaResults.map((item) => ({
                                mediaId: item.id,
                                targetId: item.targetId,
                                name: `镜头 #${shot.shotNumber} 首帧图`,
                            })),
                        },
                        { focus: true },
                    );
                    message.success(`已提交镜头 #${shot.shotNumber} 分镜首帧图生成任务`);
                } catch (error) {
                    handleGenerationError(error, { shotId: shot.id });
                }
            },
        });
    };

    const renderShotStatusTag = (shot: ComicDramaShot, media?: ComicDramaMediaResult) => {
        const pendingUpdate = pendingImpactTargets.has(`shot:${shot.id}`);
        const videoStaleReason = videoStaleByShotId.get(shot.id);
        if (media?.status === "processing" || media?.status === "queued") {
            return (
                <Tag className="m-0! inline-flex! items-center! gap-1! border-[var(--studio-primary-line)]! bg-[var(--studio-primary-soft)]! text-[var(--studio-action)]!">
                    <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    <span>{media.status === "queued" ? "排队中" : "渲染中"}</span>
                </Tag>
            );
        }
        if (media?.status === "failed") {
            return <Tag color="error" className="!m-0">视频失败</Tag>;
        }
        if (media && media.mediaType === "video" && (media.status === "completed" || media.status === "needsUpdate") && readComicDramaMediaUrl(media.resultData)) {
            if (videoStaleReason) {
                return (
                    <Tooltip title={`视频已过期 · ${videoStaleReason}`}>
                        <Tag className="m-0! inline-flex! items-center! gap-1! border-[color-mix(in_srgb,var(--studio-warning)_45%,var(--studio-line))]! bg-[color-mix(in_srgb,var(--studio-warning)_12%,transparent)]! text-[var(--studio-warning)]!">
                            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                            <span>已过期</span>
                        </Tag>
                    </Tooltip>
                );
            }
            return pendingUpdate
                ? <Tag color="warning" className="!m-0">需更新</Tag>
                : <Tag color="success" className="!m-0">已完成</Tag>;
        }
        return <Tag className="!m-0">待生视频</Tag>;
    };

    const renderShotThumb = (shot: ComicDramaShot, media: ComicDramaMediaResult | undefined, compact: boolean) => {
        const url = media ? readComicDramaMediaUrl(media.resultData) : "";
        const isVid = media?.mediaType === "video" && Boolean(url);
        const boxCls = compact ? "aspect-video w-full" : "aspect-video w-full";

        if (isVid && media) {
            const actualDuration = actualVideoDurations[media.id];
            const plannedDuration = Number(shot.durationSeconds || 0);
            const hasDurationMismatch =
                actualDuration !== undefined && plannedDuration > 0 && Math.abs(actualDuration - plannedDuration) >= 0.5;
            return (
                <div
                    className={`group relative ${boxCls} cursor-pointer overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black`}
                    onClick={(e) => {
                        e.stopPropagation();
                        setSelectedShotId(shot.id);
                        setVideoPreviewShotId(shot.id);
                    }}
                >
                    <video
                        src={url.includes("#") ? url : `${url}#t=0.001`}
                        muted
                        playsInline
                        preload="metadata"
                        onLoadedMetadata={(e) => recordVideoDuration(media.id, e.currentTarget.duration)}
                        className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                        <span className="flex size-8 items-center justify-center rounded-full bg-black/75 text-white">
                            <Play className="size-4" />
                        </span>
                    </div>
                    <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                        #{String(shot.shotNumber).padStart(2, "0")}
                    </span>
                    {videoStaleByShotId.has(shot.id) ? (
                        <Tooltip title={`视频已过期 · ${videoStaleByShotId.get(shot.id)}`}>
                            <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded border border-[color-mix(in_srgb,var(--studio-warning)_55%,transparent)] bg-[color-mix(in_srgb,var(--studio-warning)_25%,rgb(0_0_0/75%))] px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-warning)]">
                                <AlertTriangle className="size-2.5 shrink-0" aria-hidden="true" />
                                <span>已过期</span>
                            </span>
                        </Tooltip>
                    ) : null}
                    {actualDuration !== undefined ? (
                        <span
                            title={
                                hasDurationMismatch
                                    ? `视频实际时长 ${actualDuration.toFixed(1)}s（分镜规划 ${plannedDuration.toFixed(1)}s）`
                                    : `视频实际时长 ${actualDuration.toFixed(1)}s`
                            }
                            className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white tabular-nums"
                        >
                            {actualDuration.toFixed(1)}s
                        </span>
                    ) : null}
                </div>
            );
        }
        if (media?.status === "queued" || media?.status === "processing") {
            const stopping = stoppingMediaIds.has(media.id);
            const isQueued = media.status === "queued";
            const statusText = stopping ? "正在停止…" : isQueued ? "排队等待中" : "视频渲染中";
            return (
                <div
                    className={`relative flex ${boxCls} flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--studio-action)_36%,var(--studio-line))] bg-[var(--studio-surface-raised)] p-2 text-center`}
                    role="status"
                    aria-live="polite"
                    aria-label={statusText}
                >
                    <div className="studio-skeleton studio-skeleton-media pointer-events-none absolute inset-0 opacity-55" aria-hidden="true" />
                    <div
                        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_0%,color-mix(in_srgb,var(--studio-action)_12%,transparent)_0%,transparent_72%)]"
                        aria-hidden="true"
                    />
                    <div className="relative z-10 flex items-center gap-1.5">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--studio-action)] motion-reduce:animate-none" aria-hidden="true" />
                        <span className="text-xs font-medium text-[var(--studio-ink)]">{statusText}</span>
                    </div>
                    {media.taskId ? (
                        <button
                            type="button"
                            disabled={stopping}
                            onClick={(e) => {
                                e.stopPropagation();
                                void handleStopMedia(media);
                            }}
                            className="relative z-10 inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--studio-line-strong)] bg-[color-mix(in_srgb,var(--studio-surface)_86%,transparent)] px-2.5 py-1 text-[11px]! font-medium leading-none text-[var(--studio-text)]! transition-colors hover:border-[color-mix(in_srgb,var(--studio-danger)_55%,var(--studio-line))] hover:bg-[color-mix(in_srgb,var(--studio-danger)_12%,var(--studio-surface))] hover:text-[var(--studio-danger)]! disabled:cursor-not-allowed disabled:opacity-55"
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
        }
        if (media?.status === "failed") {
            const stopped = media.failureReason === "任务已取消";
            const openDetail = () => setFailedMediaDetail({ shot, media });
            return (
                <div
                    role="button"
                    tabIndex={0}
                    title={stopped ? "点击查看停止说明" : "点击查看失败原因"}
                    onClick={(e) => {
                        e.stopPropagation();
                        openDetail();
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            openDetail();
                        }
                    }}
                    className={`flex ${boxCls} cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-[var(--studio-danger)] bg-[var(--studio-surface-raised)] p-2 text-center transition-colors hover:bg-[color-mix(in_srgb,var(--studio-danger)_8%,var(--studio-surface-raised))]`}
                >
                    <AlertCircle className="size-4 text-[var(--studio-danger)]" />
                    <span className="text-[11px] text-[var(--studio-danger)]">
                        {stopped ? "已停止 · 点击查看" : "点击查看原因"}
                    </span>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setGenerationShotIds([shot.id]);
                        }}
                        className="mt-0.5 cursor-pointer rounded border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2 py-0.5 text-xs! text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)]"
                    >
                        重试本镜
                    </button>
                </div>
            );
        }
        return (
            <div className={`flex ${boxCls} flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] p-2 text-center`}>
                <Video className="size-4 text-[var(--studio-muted)]" />
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        setGenerationShotIds([shot.id]);
                    }}
                    className="cursor-pointer rounded border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2 py-0.5 text-xs! text-[var(--studio-ink)]! hover:border-[var(--studio-action)]"
                >
                    生成本镜
                </button>
            </div>
        );
    };

    const confirmUnlinkShotAsset = (shot: ComicDramaShot, versionId: string, displayName: string) => {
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
    };

    const renderInlineAssets = (shot: ComicDramaShot, showAllGroups = true) => {
        const assetVersionIds = shot.assetVersionIds || [];
        if (!showAllGroups && assetVersionIds.length === 0) return null;
        return (
            <div className="space-y-2">
                {INLINE_ASSET_GROUPS.map((group) => {
                    const rawGroupIds = assetVersionIds.filter((versionId) => {
                        const meta = assetVersionMetaMap.get(versionId);
                        return meta ? meta.assetType === group.type : group.type === "character";
                    });
                    // 存量多版本若同一资产绑了多个旧版本，按 assetId 去重并优先保留有图项，避免界面出现重复胶囊
                    const dedupedByAsset = new Map<string, string>();
                    const groupIds: string[] = [];
                    for (const versionId of rawGroupIds) {
                        const meta = assetVersionMetaMap.get(versionId);
                        if (!meta) {
                            groupIds.push(versionId);
                            continue;
                        }
                        const existingId = dedupedByAsset.get(meta.assetId);
                        if (!existingId) {
                            dedupedByAsset.set(meta.assetId, versionId);
                            groupIds.push(versionId);
                        } else if (!assetImageByVersionId.has(existingId) && assetImageByVersionId.has(versionId)) {
                            dedupedByAsset.set(meta.assetId, versionId);
                            const idx = groupIds.indexOf(existingId);
                            if (idx >= 0) groupIds[idx] = versionId;
                        }
                    }
                    if (!showAllGroups && groupIds.length === 0) return null;
                    const missingIds = groupIds.filter((id) => !assetImageByVersionId.has(id) && !generatingAssetVersionIds.has(id));
                    const loadingKey = `${shot.id}:${group.type}`;
                    const isBatchLoading = loadingAssetBatchId === loadingKey;
                    const hasMissing = missingIds.length > 0;

                    return (
                        <div key={group.type} className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="shrink-0 text-[11px] font-medium text-[var(--studio-muted)]">
                                    {group.label}
                                </span>
                                {groupIds.map((versionId) => {
                                    const img = assetImageByVersionId.get(versionId);
                                    const loading = generatingAssetVersionIds.has(versionId);
                                    const meta = assetVersionMetaMap.get(versionId);
                                    const name = meta?.assetName || group.label;
                                    return (
                                        <div key={versionId} className="group relative inline-flex">
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    focusAssetVersion(versionId);
                                                }}
                                                title={img ? `${name}（点击查看资产详情）` : `${name} · 缺少资产图，点击前往资产库或右侧批量生成`}
                                                className={`flex h-7 cursor-pointer items-center gap-1 overflow-hidden rounded border pr-1.5 text-[11px]! ${
                                                    img
                                                        ? "border-[var(--studio-line)] bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                        : "border-dashed border-[var(--studio-warning)] bg-[var(--studio-surface-raised)] text-[var(--studio-warning)]!"
                                                }`}
                                            >
                                                <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden">
                                                    {loading ? (
                                                        <Loader2 className="size-3.5 animate-spin" />
                                                    ) : img ? (
                                                        <img src={img} alt={name} className="h-full w-full object-cover" />
                                                    ) : (
                                                        <ImageIcon className="size-3.5" />
                                                    )}
                                                </span>
                                                <span className="max-w-16 truncate">{name}</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    confirmUnlinkShotAsset(shot, versionId, name);
                                                }}
                                                title={`解除「${name}」关联`}
                                                aria-label={`解除「${name}」与镜头 #${shot.shotNumber} 的关联`}
                                                className="absolute -right-1.5 -top-1.5 z-10 flex size-4 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! opacity-0 shadow-xs transition-all hover:border-[var(--studio-danger)] hover:bg-[var(--studio-danger)] hover:text-white! group-hover:opacity-100 focus-visible:opacity-100"
                                            >
                                                <X className="size-2.5" />
                                            </button>
                                        </div>
                                    );
                                })}
                                <ShotAssetAddButton
                                    assetType={group.type}
                                    size="sm"
                                    loading={linkingAssetKey === loadingKey}
                                    disabled={Boolean(linkingAssetKey)}
                                    onPickFromProject={() => setProjectAssetPickerTarget({ shot, assetType: group.type })}
                                    onPickFromLibrary={() => setAssetPickerTarget({ shot, assetType: group.type })}
                                    onCreateAndUpload={() => setCreateAssetTarget({ shot, assetType: group.type })}
                                />
                                {groupIds.length > 0 ? (
                                    <button
                                        type="button"
                                        disabled={isBatchLoading}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            void openAssetBatchForShots([shot], hasMissing, group.type);
                                        }}
                                        className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px]! font-medium transition-colors hover:bg-[var(--studio-surface-hover)] ${
                                            hasMissing
                                                ? "border-dashed border-[var(--studio-warning)] text-[var(--studio-warning)]!"
                                                : "border-[var(--studio-line)] text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                        }`}
                                    >
                                        {isBatchLoading ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                                        <span>{hasMissing ? `${group.missingLabel} (${missingIds.length})` : group.batchLabel}</span>
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };

    const activePreviewMedia = activeShot ? shotMediaMap.get(activeShot.id) : undefined;
    const activePreviewUrl = activePreviewMedia ? readComicDramaMediaUrl(activePreviewMedia.resultData) : "";
    const activePreviewIsVideo = activePreviewMedia?.mediaType === "video" && Boolean(activePreviewUrl);

    const stepPreviewShot = (delta: number) => {
        if (episodeShots.length === 0) return;
        const nextIdx = (Math.max(0, activeShotIndex) + delta + episodeShots.length) % episodeShots.length;
        setSelectedShotId(episodeShots[nextIdx].id);
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 overflow-hidden">
                {/* 主工作区：分镜清单 / 故事板网格 / 成片预览 / 多轨精剪 */}
                <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    {viewMode === "timeline" ? (
                        <StageStoryboard
                            pauseAutoSave={pauseAutoSave}
                            externalEpisodeId={episodeId}
                            onCollapseTimeline={() => setViewMode("list")}
                        />
                    ) : (
                        <>
                            {/* 主区紧凑工具栏 */}
                            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface)] px-4 py-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <div className="inline-flex rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] p-0.5">
                                        {([
                                            { key: "list", label: "分镜清单", icon: List },
                                            { key: "grid", label: "故事板网格", icon: LayoutGrid },
                                            { key: "preview", label: "成片预览", icon: Film },
                                        ] as const).map((item) => {
                                            const Icon = item.icon;
                                            const active = viewMode === item.key;
                                            return (
                                                <button
                                                    key={item.key}
                                                    type="button"
                                                    onClick={() => setViewMode(item.key)}
                                                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs! font-medium transition-colors ${
                                                        active
                                                            ? "bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                            : "text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                                    }`}
                                                >
                                                    <Icon className="size-3.5" />
                                                    <span>{item.label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {viewMode !== "preview" && episodeShots.length > 0 ? (
                                        <div className="flex items-center gap-1">
                                            {([
                                                { key: "all" as const, label: `全部 (${episodeShots.length})` },
                                                { key: "missingVideo" as const, label: `缺视频 (${stats.missingVideo})` },
                                                ...(stats.staleVideo > 0 ? [{ key: "staleVideo" as const, label: `视频已过期 (${stats.staleVideo})` }] : []),
                                                ...(stats.missingPrompt > 0 ? [{ key: "missingPrompt" as const, label: `缺提示词 (${stats.missingPrompt})` }] : []),
                                                ...(stats.stalePrompt > 0 ? [{ key: "stalePrompt" as const, label: `需更新 (${stats.stalePrompt})` }] : []),
                                                ...(stats.failed > 0 ? [{ key: "failed" as const, label: `失败 (${stats.failed})` }] : []),
                                            ] satisfies Array<{ key: ShotFilter; label: string }>).map((chip) => (
                                                <button
                                                    key={chip.key}
                                                    type="button"
                                                    onClick={() => setFilter(chip.key)}
                                                    className={`cursor-pointer rounded-md border px-2 py-1 text-xs! font-medium transition-colors ${
                                                        filter === chip.key
                                                            ? "border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                            : "border-transparent text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)]"
                                                    }`}
                                                >
                                                    {chip.label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="hidden text-xs text-[var(--studio-muted)] tabular-nums sm:inline">
                                        {episodeShots.length} 镜 · 约 {stats.totalDuration.toFixed(1)}s
                                    </span>
                                    {isSplittingShots ? (
                                        <Button
                                            size="small"
                                            loading
                                            onClick={() => {
                                                setRightOpen(true);
                                                setRightTab("agent");
                                            }}
                                        >
                                            {runningSplitOp && runningSplitOp.totalCount > 0
                                                ? `拆镜头中 (${runningSplitOp.completedCount}/${runningSplitOp.totalCount})`
                                                : "拆镜头中…"}
                                        </Button>
                                    ) : (
                                        <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={() => openSplitModal()}>
                                            AI 拆镜头
                                        </Button>
                                    )}
                                    {episodeShots.length > 0 ? (
                                        runningComposeOp ? (
                                            <Button
                                                size="small"
                                                loading
                                                onClick={() => {
                                                    setRightOpen(true);
                                                    setRightTab("agent");
                                                }}
                                            >
                                                提示词合成中 ({runningComposeOp.completedCount}/{runningComposeOp.totalCount})
                                            </Button>
                                        ) : stats.missingPrompt > 0 ? (
                                            <Button
                                                size="small"
                                                loading={batchComposing}
                                                onClick={() => handleBatchComposeMissingPrompts()}
                                            >
                                                补齐提示词 ({stats.missingPrompt})
                                            </Button>
                                        ) : (
                                            <Dropdown
                                                menu={{
                                                    items: [
                                                        ...(stats.stalePrompt > 0
                                                            ? [{
                                                                key: "stale",
                                                                label: `重合成已过期提示词 (${stats.stalePrompt})`,
                                                                onClick: () => handleBatchComposeMissingPrompts(
                                                                    episodeShots.filter((s) => promptStaleByShotId.has(s.id)).map((s) => s.id),
                                                                    `待确认 · 同步重写 ${stats.stalePrompt} 个已过期提示词`,
                                                                ),
                                                            }]
                                                            : []),
                                                        {
                                                            key: "all",
                                                            label: `批量重写本集全部 (${episodeShots.length})`,
                                                            onClick: () => handleBatchComposeMissingPrompts(
                                                                episodeShots.map((s) => s.id),
                                                                `待确认 · 批量重写本集 ${episodeShots.length} 个镜头提示词`,
                                                            ),
                                                        },
                                                    ],
                                                }}
                                            >
                                                <Button size="small" loading={batchComposing}>
                                                    {stats.stalePrompt > 0 ? `需更新 (${stats.stalePrompt})` : "重写提示词"}
                                                    <ChevronDown className="ml-1 inline size-3" />
                                                </Button>
                                            </Dropdown>
                                        )
                                    ) : null}
                                    {episodeShots.length > 0 ? (
                                        <Button
                                            size="small"
                                            onClick={() => setGenerationShotIds(episodeShots.map((s) => s.id))}
                                        >
                                            批量生视频
                                        </Button>
                                    ) : null}
                                    {episodeShots.length > 0 ? (
                                        <Tooltip title={episodeShots.length - stats.missingVideo === 0 ? "请先生成至少一个镜头视频" : "前往本集成片页，确认清晰度后在浏览器端本地合成 MP4"}>
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<Film className="size-3.5" />}
                                                disabled={episodeShots.length - stats.missingVideo === 0}
                                                onClick={() => openMergedPreview(false)}
                                            >
                                                合成成片
                                            </Button>
                                        </Tooltip>
                                    ) : null}
                                    <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => void handleAddManualShot()}>
                                        加一镜
                                    </Button>
                                </div>
                            </div>

                            {/* 拆镜头进行中提示条（仅在已有镜头时显示，避免遮挡旧列表） */}
                            {isSplittingShots && episodeShots.length > 0 ? (
                                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--studio-action)_28%,var(--studio-line))] bg-[var(--studio-surface-raised)] px-4 py-2">
                                    <div className="flex min-w-0 items-center gap-2 text-xs">
                                        <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--studio-action)] motion-reduce:animate-none" aria-hidden="true" />
                                        <span className="truncate font-semibold text-[var(--studio-ink)]">
                                            {runningSplitOp?.title?.trim() || "正在 AI 拆分镜头…"}
                                        </span>
                                        {runningSplitOp && runningSplitOp.totalCount > 0 ? (
                                            <span className="shrink-0 font-mono text-[var(--studio-muted)] tabular-nums">
                                                {runningSplitOp.completedCount}/{runningSplitOp.totalCount}
                                            </span>
                                        ) : null}
                                    </div>
                                    <Button
                                        size="small"
                                        onClick={() => {
                                            setRightOpen(true);
                                            setRightTab("agent");
                                        }}
                                    >
                                        查看进度
                                    </Button>
                                </div>
                            ) : null}

                            {/* 待确认拆镜头草稿提示条 */}
                            {pendingDraft ? (
                                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-4 py-2.5">
                                    <div className="flex items-center gap-2 text-xs">
                                        <Sparkles className="size-4 text-[var(--studio-action)]" />
                                        <span className="font-semibold text-[var(--studio-ink)]">存在待确认的 AI 镜头拆分草稿</span>
                                        <span className="text-[var(--studio-muted)]">审阅并确认后将写入本集正式分镜。</span>
                                    </div>
                                    <Button size="small" type="primary" onClick={() => setDraftReviewOpen(true)}>
                                        审核并确认草稿
                                    </Button>
                                </div>
                            ) : null}

                            {/* 主内容滚动区 */}
                            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                                {episodeShots.length === 0 ? (
                                    isSplittingShots ? (
                                        <ShotSplitSkeleton
                                            viewMode={viewMode}
                                            operation={runningSplitOp}
                                        />
                                    ) : (
                                        <div className="mx-auto my-12 max-w-md rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface)] p-8 text-center">
                                            <Clapperboard className="mx-auto mb-3 size-8 text-[var(--studio-muted)]" />
                                            <h3 className="text-base font-semibold text-[var(--studio-ink)]">当前分集还没有镜头</h3>
                                            <p className="mt-1.5 text-xs leading-5 text-[var(--studio-muted)]">
                                                点击「一键出集」可自动串联拆镜头、补齐资产图、合成提示词与批量出视频；也可先手动或用 AI 拆分分镜。
                                            </p>
                                            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                                                <Button type="primary" icon={<Sparkles className="size-4" />} onClick={onOpenOneClick}>
                                                    一键出集
                                                </Button>
                                                <Button icon={<Clapperboard className="size-4" />} onClick={() => openSplitModal()}>
                                                    先仅 AI 拆镜头
                                                </Button>
                                                <Button icon={<Plus className="size-4" />} onClick={() => void handleAddManualShot()}>
                                                    手动加一镜
                                                </Button>
                                            </div>
                                        </div>
                                    )
                                ) : viewMode === "preview" ? (
                                    /* 成片预览视图：支持「逐镜连播」与「本集成片（本地合成 / 预览 / 上传）」切换 */
                                    <div className="mx-auto flex h-full max-w-4xl flex-col gap-3">
                                        <div className="flex shrink-0 items-center justify-between gap-2">
                                            <div className="inline-flex rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-0.5">
                                                {([
                                                    { key: "shots" as const, label: "逐镜连播" },
                                                    { key: "merged" as const, label: "本集成片" },
                                                ]).map((tab) => (
                                                    <button
                                                        key={tab.key}
                                                        type="button"
                                                        onClick={() => {
                                                            setPreviewSubMode(tab.key);
                                                            if (tab.key === "merged") setPreviewPlaying(false);
                                                        }}
                                                        className={`cursor-pointer rounded-md px-3 py-1 text-xs! font-medium transition-colors ${
                                                            previewSubMode === tab.key
                                                                ? "bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                                : "text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                                        }`}
                                                    >
                                                        {tab.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <Button size="small" onClick={() => setViewMode("timeline")}>
                                                进入多轨精剪
                                            </Button>
                                        </div>

                                        {previewSubMode === "merged" ? (
                                            <EpisodeMergedVideoPanel
                                                episodeId={episodeId}
                                                staleShots={staleVideoShotsSummary}
                                                onRegenerateStaleShots={(ids) => setGenerationShotIds(ids)}
                                                autoStartNonce={mergedAutoStartNonce}
                                            />
                                        ) : (
                                        <>
                                        <div className="relative flex min-h-[340px] flex-1 items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black">
                                            {activePreviewIsVideo ? (
                                                <video
                                                    ref={previewVideoRef}
                                                    key={activePreviewUrl}
                                                    src={activePreviewUrl}
                                                    autoPlay={previewPlaying}
                                                    controls
                                                    playsInline
                                                    onLoadedMetadata={(e) => recordVideoDuration(activePreviewMedia?.id, e.currentTarget.duration)}
                                                    onEnded={() => {
                                                        if (previewPlaying && activeShotIndex < episodeShots.length - 1) {
                                                            stepPreviewShot(1);
                                                        } else {
                                                            setPreviewPlaying(false);
                                                        }
                                                    }}
                                                    className="h-full max-h-[60dvh] w-full object-contain"
                                                />
                                            ) : activePreviewUrl ? (
                                                <img src={activePreviewUrl} alt="" className="h-full max-h-[60dvh] w-full object-contain" />
                                            ) : activePreviewMedia?.status === "queued" || activePreviewMedia?.status === "processing" ? (
                                                <div className="flex flex-col items-center gap-2 p-6 text-center">
                                                    <Loader2 className="size-8 animate-spin text-[var(--studio-action)] motion-reduce:animate-none" />
                                                    <div className="text-sm font-medium text-white">
                                                        镜头 #{activeShot?.shotNumber} {activePreviewMedia.status === "queued" ? "排队等待中" : "视频渲染中"}
                                                    </div>
                                                    {activePreviewMedia.taskId ? (
                                                        <Button
                                                            size="small"
                                                            danger
                                                            icon={<Square className="size-3" />}
                                                            loading={stoppingMediaIds.has(activePreviewMedia.id)}
                                                            disabled={stoppingMediaIds.has(activePreviewMedia.id)}
                                                            onClick={() => void handleStopMedia(activePreviewMedia)}
                                                        >
                                                            停止生成
                                                        </Button>
                                                    ) : null}
                                                </div>
                                            ) : activePreviewMedia?.status === "failed" && activeShot ? (
                                                <div
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => setFailedMediaDetail({ shot: activeShot, media: activePreviewMedia })}
                                                    onKeyDown={(e) => {
                                                        if (e.key === "Enter" || e.key === " ") {
                                                            e.preventDefault();
                                                            setFailedMediaDetail({ shot: activeShot, media: activePreviewMedia });
                                                        }
                                                    }}
                                                    className="flex max-w-md cursor-pointer flex-col items-center gap-2 p-6 text-center"
                                                >
                                                    <AlertCircle className="size-8 text-[var(--studio-danger)]" />
                                                    <div className="text-sm font-medium text-white">
                                                        镜头 #{activeShot.shotNumber} {activePreviewMedia.failureReason === "任务已取消" ? "视频生成已停止" : "视频生成失败"}
                                                    </div>
                                                    <div className="line-clamp-2 text-xs text-white/75">
                                                        {activePreviewMedia.failureReason?.trim() || "点击查看详细失败原因"}
                                                    </div>
                                                    <div className="mt-1 flex items-center gap-2">
                                                        <Button
                                                            size="small"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setFailedMediaDetail({ shot: activeShot, media: activePreviewMedia });
                                                            }}
                                                        >
                                                            查看失败原因
                                                        </Button>
                                                        <Button
                                                            type="primary"
                                                            size="small"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setGenerationShotIds([activeShot.id]);
                                                            }}
                                                        >
                                                            重试本镜
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col items-center gap-2 p-6 text-center">
                                                    <Video className="size-8 text-[var(--studio-muted)]" />
                                                    <div className="text-sm font-medium text-white">
                                                        镜头 #{activeShot?.shotNumber} 尚未生成视频
                                                    </div>
                                                    {activeShot ? (
                                                        <Button type="primary" size="small" onClick={() => setGenerationShotIds([activeShot.id])}>
                                                            立即生成本镜视频
                                                        </Button>
                                                    ) : null}
                                                </div>
                                            )}

                                            {activeShot ? (
                                                <div className="absolute left-3 top-3 flex items-center gap-1.5">
                                                    <span className="rounded bg-black/75 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                                                        #{String(activeShot.shotNumber).padStart(2, "0")} · {activeShot.shotSize || (Number(activeShot.durationSeconds || 0) >= 10 ? "多景别" : "中景")}
                                                    </span>
                                                    <span className="rounded bg-black/65 px-2 py-0.5 text-xs text-white/90">
                                                        {activeShot.cameraMovement || "固定镜头"}
                                                    </span>
                                                </div>
                                            ) : null}

                                            {activeShot ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleMentionShot(activeShot.id)}
                                                    className="absolute right-3 top-3 inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/20 bg-black/75 px-2.5 py-1 text-xs! text-white! hover:bg-black"
                                                >
                                                    <AtSign className="size-3.5" />
                                                    <span>针对这镜问 AI</span>
                                                </button>
                                            ) : null}
                                        </div>

                                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-4 py-2.5">
                                            <div className="flex items-center gap-2">
                                                <Button size="small" icon={<SkipBack className="size-3.5" />} onClick={() => stepPreviewShot(-1)} />
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    icon={previewPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                                                    onClick={() => {
                                                        const next = !previewPlaying;
                                                        setPreviewPlaying(next);
                                                        if (previewVideoRef.current) {
                                                            if (next) void previewVideoRef.current.play().catch(() => {});
                                                            else previewVideoRef.current.pause();
                                                        }
                                                    }}
                                                >
                                                    {previewPlaying ? "暂停连播" : "连续播放"}
                                                </Button>
                                                <Button size="small" icon={<SkipForward className="size-3.5" />} onClick={() => stepPreviewShot(1)} />
                                                <span className="ml-1 font-mono text-xs text-[var(--studio-muted)] tabular-nums">
                                                    第 {activeShotIndex + 1} / {episodeShots.length} 镜
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {activeShot ? (
                                                    <Button size="small" onClick={() => handleOpenInspectorForShot(activeShot.id)}>
                                                        精调当前镜
                                                    </Button>
                                                ) : null}
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    icon={<Film className="size-3.5" />}
                                                    disabled={episodeShots.length - stats.missingVideo === 0}
                                                    onClick={() => openMergedPreview(false)}
                                                >
                                                    合成整集 MP4
                                                </Button>
                                                <Button size="small" onClick={() => setViewMode("timeline")}>
                                                    进入多轨精剪
                                                </Button>
                                            </div>
                                        </div>
                                        </>
                                        )}
                                    </div>
                                ) : filteredShots.length === 0 ? (
                                    <Empty description="当前筛选条件下没有镜头" />
                                ) : viewMode === "grid" ? (
                                    /* 故事板网格视图：宽屏自适应 3~4 列铺满 */
                                    <div className="grid w-full grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                                        {filteredShots.map((shot) => {
                                            const media = shotMediaMap.get(shot.id);
                                            const selected = shot.id === activeShot?.id;
                                            return (
                                                <div
                                                    key={shot.id}
                                                    onClick={() => setSelectedShotId(shot.id)}
                                                    className={`flex cursor-pointer flex-col overflow-hidden rounded-lg border transition-colors ${
                                                        selected
                                                            ? "border-[var(--studio-action)] bg-[var(--studio-surface-raised)]"
                                                            : "border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)]"
                                                    }`}
                                                >
                                                    <div className="p-2 pb-0">{renderShotThumb(shot, media, true)}</div>
                                                    <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                                                        <div className="space-y-1.5">
                                                            <div className="flex items-center justify-between gap-1.5">
                                                                <div className="flex min-w-0 items-center gap-1.5">
                                                                    <Tag className="!m-0 shrink-0 text-[11px]">{shot.shotSize || (Number(shot.durationSeconds || 0) >= 10 ? "多景别" : "中景")}</Tag>
                                                                    <span className="truncate text-xs text-[var(--studio-muted)]" title={shot.cameraMovement || "固定镜头"}>
                                                                        {shot.cameraMovement || "固定镜头"}
                                                                    </span>
                                                                </div>
                                                                {renderShotStatusTag(shot, media)}
                                                            </div>
                                                            <p className="line-clamp-2 text-xs leading-5 text-[var(--studio-ink)]">
                                                                {shot.visualDescription || "暂无画面描述"}
                                                            </p>
                                                        </div>
                                                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--studio-line)] pt-2">
                                                            <div className="flex items-center gap-2">
                                                                {renderInlineAssets(shot, false) || <span className="text-[11px] text-[var(--studio-faint)]">无绑定资产</span>}
                                                                <Tooltip title="勾选后，AI 合成最终视频提示词时会要求画面显示字幕">
                                                                    <Checkbox
                                                                        checked={Boolean(shot.includeSubtitles)}
                                                                        disabled={togglingSubtitleShotId === shot.id}
                                                                        onClick={(e) => e.stopPropagation()}
                                                                        onChange={(e) => void handleToggleShotSubtitles(shot, e.target.checked)}
                                                                        className="text-[11px]!"
                                                                    >
                                                                        <span className="text-[11px] text-[var(--studio-muted)]">内嵌字幕</span>
                                                                    </Checkbox>
                                                                </Tooltip>
                                                            </div>
                                                            <div className="flex items-center gap-1">
                                                                {media?.mediaType === "video" && (media.status === "completed" || media.status === "needsUpdate") && readComicDramaMediaUrl(media.resultData) ? (
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<RefreshCw className="size-3" />}
                                                                        onClick={(e) => { e.stopPropagation(); setGenerationShotIds([shot.id]); }}
                                                                    >
                                                                        重生成
                                                                    </Button>
                                                                ) : null}
                                                                <Button size="small" type="text" onClick={(e) => { e.stopPropagation(); setPreviewPromptShotId(shot.id); }}>
                                                                    {runningPromptShotIds.has(shot.id) ? "合成中…" : !adoptedPrompts.has(shot.id) ? "缺词" : promptStaleByShotId.has(shot.id) ? "需更新" : `v${adoptedPrompts.get(shot.id)!.versionNumber}`}
                                                                </Button>
                                                                <Button size="small" type="text" onClick={(e) => { e.stopPropagation(); handleMentionShot(shot.id); }}>
                                                                    @AI
                                                                </Button>
                                                                <Button size="small" onClick={(e) => { e.stopPropagation(); handleOpenInspectorForShot(shot.id); }}>
                                                                    精调
                                                                </Button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    /* 默认：全宽多列分镜清单（铺满工作区，避免宽屏两侧留空，长运镜文案不再撑爆标签） */
                                    <div className="flex w-full flex-col gap-2.5">
                                        {filteredShots.map((shot, idx) => {
                                            const media = shotMediaMap.get(shot.id);
                                            const prompt = adoptedPrompts.get(shot.id);
                                            const selected = shot.id === activeShot?.id;
                                            return (
                                                <div
                                                    key={shot.id}
                                                    onClick={() => setSelectedShotId(shot.id)}
                                                    className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                                                        selected
                                                            ? "border-[var(--studio-action)] bg-[var(--studio-surface-raised)]"
                                                            : "border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)]"
                                                    }`}
                                                >
                                                    {/* 顶部单行元信息与操作条 */}
                                                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--studio-line)] pb-2">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="font-mono text-xs font-semibold text-[var(--studio-ink)] tabular-nums">
                                                                #{String(shot.shotNumber).padStart(2, "0")}
                                                            </span>
                                                            <Tag className="!m-0 text-[11px]">{shot.shotSize || (Number(shot.durationSeconds || 0) >= 10 ? "多景别" : "中景")}</Tag>
                                                            <span
                                                                title="分镜规划时长"
                                                                className="font-mono text-xs text-[var(--studio-muted)] tabular-nums"
                                                            >
                                                                {Number(shot.durationSeconds || 0).toFixed(1)}s
                                                            </span>
                                                            {renderShotStatusTag(shot, media)}
                                                            <Tooltip title="勾选后，AI 合成最终视频提示词时会要求画面显示字幕">
                                                                <Checkbox
                                                                    checked={Boolean(shot.includeSubtitles)}
                                                                    disabled={togglingSubtitleShotId === shot.id}
                                                                    onClick={(e) => e.stopPropagation()}
                                                                    onChange={(e) => void handleToggleShotSubtitles(shot, e.target.checked)}
                                                                >
                                                                    <span className="text-xs text-[var(--studio-muted)]">内嵌字幕</span>
                                                                </Checkbox>
                                                            </Tooltip>
                                                        </div>

                                                        <div className="flex items-center gap-1">
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                disabled={idx === 0}
                                                                icon={<ArrowUp className="size-3.5" />}
                                                                onClick={(e) => { e.stopPropagation(); void handleMoveShot(idx, "up"); }}
                                                                title="上移"
                                                            />
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                disabled={idx === filteredShots.length - 1}
                                                                icon={<ArrowDown className="size-3.5" />}
                                                                onClick={(e) => { e.stopPropagation(); void handleMoveShot(idx, "down"); }}
                                                                title="下移"
                                                            />
                                                            <Button
                                                                size="small"
                                                                icon={<AtSign className="size-3" />}
                                                                onClick={(e) => { e.stopPropagation(); handleMentionShot(shot.id); }}
                                                            >
                                                                AI 改这镜
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                icon={<SlidersHorizontal className="size-3" />}
                                                                onClick={(e) => { e.stopPropagation(); handleOpenInspectorForShot(shot.id); }}
                                                            >
                                                                精调
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                danger
                                                                icon={<Trash2 className="size-3.5" />}
                                                                onClick={(e) => { e.stopPropagation(); setDeleteTargetShot(shot); }}
                                                                title="删除镜头"
                                                            />
                                                        </div>
                                                    </div>

                                                    {/* 四栏响应式主体：画面预览 | 剧情与运镜 | 关联资产与光影 | 最终视频提示词 */}
                                                    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[176px_minmax(0,1.4fr)_minmax(200px,0.85fr)] 2xl:grid-cols-[188px_minmax(0,1.45fr)_minmax(220px,0.85fr)_minmax(260px,1fr)]">
                                                        {/* 第 1 栏：视频/分镜图预览槽（垂直居中，完成后下方提供重新生成入口） */}
                                                        <div className="flex flex-col items-center justify-center gap-1.5">
                                                            {renderShotThumb(shot, media, false)}
                                                            {media?.mediaType === "video" && (media.status === "completed" || media.status === "needsUpdate") && readComicDramaMediaUrl(media.resultData) ? (
                                                                <Button
                                                                    size="small"
                                                                    icon={<RefreshCw className="size-3" />}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setGenerationShotIds([shot.id]);
                                                                    }}
                                                                    className="w-full!"
                                                                >
                                                                    重新生成
                                                                </Button>
                                                            ) : null}
                                                        </div>

                                                        {/* 第 2 栏：画面描述、对白与运镜调度 */}
                                                        <div className="min-w-0 space-y-1.5">
                                                            <div className="text-[11px] font-medium text-[var(--studio-muted)]">画面构图与内容</div>
                                                            <p className="text-xs leading-5 text-[var(--studio-ink)]">
                                                                {shot.visualDescription || "暂无画面描述"}
                                                            </p>
                                                            {shot.cameraMovement ? (
                                                                <p className="line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]" title={shot.cameraMovement}>
                                                                    <span className="font-medium text-[var(--studio-text)]">运镜：</span>
                                                                    {shot.cameraMovement}
                                                                </p>
                                                            ) : null}
                                                            {shot.dialogueVoiceover ? (
                                                                <p className="text-xs leading-5 text-[var(--studio-text)]">
                                                                    <span className="font-medium text-[var(--studio-muted)]">对白：</span>
                                                                    “{shot.dialogueVoiceover}”
                                                                </p>
                                                            ) : null}
                                                            {shot.screenTextCallout?.trim() ? (
                                                                <p className="text-xs leading-5 text-[var(--studio-info)]">
                                                                    <span className="font-medium opacity-80">花字：</span>
                                                                    {shot.screenTextCallout.trim()}
                                                                </p>
                                                            ) : null}
                                                        </div>

                                                        {/* 第 3 栏：关联视觉资产与光影音效 */}
                                                        <div className="min-w-0 space-y-2 border-t border-[var(--studio-line)] pt-2 lg:border-l lg:border-t-0 lg:pl-3.5 lg:pt-0">
                                                            <div className="text-[11px] font-medium text-[var(--studio-muted)]">关联资产与氛围</div>
                                                            {renderInlineAssets(shot) || (
                                                                <span className="block text-xs text-[var(--studio-faint)]">未绑定视觉资产</span>
                                                            )}
                                                            {shot.lightingAtmosphere ? (
                                                                <p className="line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]" title={shot.lightingAtmosphere}>
                                                                    光影：{shot.lightingAtmosphere}
                                                                </p>
                                                            ) : null}
                                                            {shot.soundDescription ? (
                                                                <p className="line-clamp-1 text-xs text-[var(--studio-faint)]" title={shot.soundDescription}>
                                                                    音效：{shot.soundDescription}
                                                                </p>
                                                            ) : null}
                                                        </div>

                                                        {/* 第 4 栏：最终视频提示词（宽屏独立成列，中小屏折到下方） */}
                                                        <div className="flex min-w-0 flex-col gap-1.5 border-t border-[var(--studio-line)] pt-2 lg:col-span-3 2xl:col-span-1 2xl:border-l 2xl:border-t-0 2xl:pl-3.5 2xl:pt-0">
                                                            <div className="flex shrink-0 items-center justify-between gap-2">
                                                                <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--studio-muted)]">
                                                                    <span>最终视频提示词 {prompt ? `· v${prompt.versionNumber}` : ""}</span>
                                                                    {promptStaleByShotId.has(shot.id) ? (
                                                                        <Tooltip title={promptStaleByShotId.get(shot.id)}>
                                                                            <span className="rounded bg-[color-mix(in_srgb,var(--studio-warning)_16%,transparent)] px-1 py-0.5 text-[10px] text-[var(--studio-warning)]">
                                                                                需更新
                                                                            </span>
                                                                        </Tooltip>
                                                                    ) : null}
                                                                </span>
                                                                <div className="flex items-center gap-0.5">
                                                                    {prompt ? (
                                                                        <Button
                                                                            size="small"
                                                                            type="text"
                                                                            icon={<Maximize2 className="size-3" />}
                                                                            title="放大查看最终提示词 / 历史版本"
                                                                            aria-label={`放大查看镜头 #${shot.shotNumber} 最终提示词`}
                                                                            onClick={(e) => { e.stopPropagation(); setPreviewPromptShotId(shot.id); }}
                                                                        />
                                                                    ) : null}
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        loading={composingShotId === shot.id || runningPromptShotIds.has(shot.id)}
                                                                        disabled={Boolean(runningComposeOp) || composingShotId === shot.id}
                                                                        icon={<Sparkles className="size-3" />}
                                                                        onClick={(e) => { e.stopPropagation(); handleComposeSinglePrompt(shot); }}
                                                                    >
                                                                        {runningPromptShotIds.has(shot.id) ? "合成中…" : prompt ? "重写" : "AI 写提示词"}
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                            {prompt ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); setPreviewPromptShotId(shot.id); }}
                                                                    className="flex flex-1 cursor-pointer items-start rounded-md p-1 -m-1 text-left transition-colors hover:bg-[var(--studio-surface-hover)]"
                                                                    title="点击放大查看完整提示词"
                                                                >
                                                                    <p className="m-0 line-clamp-8 text-xs! leading-5 text-[var(--studio-text)]!">
                                                                        {prompt.prompt}
                                                                    </p>
                                                                </button>
                                                            ) : (
                                                                <p className="text-xs leading-5 text-[var(--studio-faint)]">
                                                                    暂未生成，点击右上角「AI 写提示词」或使用顶栏「补齐提示词」批量生成。
                                                                </p>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </section>

                {/* 宽屏并排模式下的独立「镜头精调」栏 */}
                {rightOpen && splitRightMode ? (
                    <aside className="hidden w-[340px] shrink-0 flex-col overflow-hidden border-l border-[var(--studio-line)] bg-[var(--studio-surface)] xl:flex">
                        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--studio-line)] bg-[var(--studio-rail)] px-3.5">
                            <span className="text-xs font-semibold text-[var(--studio-ink)]">镜头精调与小窗预览</span>
                            <Button size="small" type="text" onClick={() => setSplitRightMode(false)}>合并</Button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto">
                            <UnifiedShotInspector
                                shot={activeShot}
                                media={activeShot ? shotMediaMap.get(activeShot.id) : undefined}
                                storyboardImageMedia={activeShot ? shotStoryboardImageMediaMap.get(activeShot.id) : undefined}
                                videoStaleReason={activeShot ? videoStaleByShotId.get(activeShot.id) : undefined}
                                adoptedPrompt={activeShot ? adoptedPrompts.get(activeShot.id) : undefined}
                                assetImageByVersionId={assetImageByVersionId}
                                assetVersionMetaMap={assetVersionMetaMap}
                                composingPrompt={Boolean(activeShot && (composingShotId === activeShot.id || runningPromptShotIds.has(activeShot.id)))}
                                stoppingMediaIds={stoppingMediaIds}
                                onOpenBigPreview={() => setViewMode("preview")}
                                onMentionInAgent={handleMentionShot}
                                onComposePrompt={handleComposeSinglePrompt}
                                onGenerateVideo={(shotId) => setGenerationShotIds([shotId])}
                                onGenerateStoryboardImage={(shot) => void handleGenerateStoryboardImage(shot)}
                                onStopVideo={(item) => void handleStopMedia(item)}
                                onGenerateShotAssets={(shot, assetType, onlyMissing = true) => void openAssetBatchForShots([shot], onlyMissing, assetType)}
                                onAddShotAsset={(shot, assetType) => setCreateAssetTarget({ shot, assetType })}
                                onPickShotAssetFromProject={(shot, assetType) => setProjectAssetPickerTarget({ shot, assetType })}
                                onPickShotAssetFromLibrary={(shot, assetType) => setAssetPickerTarget({ shot, assetType })}
                                linkingAssetKey={linkingAssetKey}
                                onDeleteShot={setDeleteTargetShot}
                            />
                        </div>
                    </aside>
                ) : null}

                {/* 右侧常驻协作栏：默认「Nana助手」，可切「镜头精调」或宽屏并排，支持左边界拖拽调宽 */}
                {/* 保持 ComicDramaAgentPanel 常驻挂载（收起或切到镜头精调时用 CSS hidden），防止 SSE 断开漏收异步操作完成事件 */}
                <aside
                    className={`relative flex shrink-0 flex-col border-l border-[var(--studio-line)] bg-[var(--studio-surface)] ${rightPanelResizing ? "select-none" : "transition-[width] duration-150 ease-out motion-reduce:transition-none"}`}
                    style={{ width: rightOpen ? rightPanelWidth : NANA_COLLAPSED_RAIL_WIDTH }}
                >
                        {rightOpen ? (
                            <button
                                type="button"
                                className="group absolute inset-y-0 left-0 z-40 w-3 -translate-x-1/2 cursor-col-resize touch-none outline-none"
                                onPointerDown={startRightPanelResize}
                                onKeyDown={resizeRightPanelWithKeyboard}
                                onDoubleClick={resetRightPanelWidth}
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={translate("canvas.resizeCanvasAgent")}
                                aria-valuemin={rightPanelMinWidth}
                                aria-valuemax={Math.round(rightPanelMaxWidth)}
                                aria-valuenow={Math.round(rightPanelWidth)}
                                title={translate("canvas.dragToResizeDoubleClickToReset")}
                            >
                                <span className="absolute left-1/2 top-1/2 h-12 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--studio-muted)] opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-80 group-active:opacity-100" />
                            </button>
                        ) : null}
                        <div className={rightOpen ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}>
                        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-rail)] px-3">
                            {splitRightMode ? (
                                <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--studio-ink)]">
                                    <span className="size-1.5 rounded-full bg-[var(--studio-action)]" />
                                    <span>{assistantName}</span>
                                </span>
                            ) : (
                                <div className="inline-flex rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] p-0.5">
                                    <button
                                        type="button"
                                        onClick={() => setRightTab("agent")}
                                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs! font-medium transition-colors ${
                                            rightTab === "agent"
                                                ? "bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                : "text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                        }`}
                                    >
                                        <span className="size-1.5 rounded-full bg-[var(--studio-action)]" />
                                        <span>{assistantName}</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRightTab("inspector")}
                                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs! font-medium transition-colors ${
                                            rightTab === "inspector"
                                                ? "bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]!"
                                                : "text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                        }`}
                                    >
                                        镜头精调
                                    </button>
                                </div>
                            )}

                            <div className="flex shrink-0 items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setSplitRightMode((prev) => !prev)}
                                    className="hidden cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! xl:inline-flex"
                                    title={`宽屏同时并排显示「镜头精调」与「${assistantName}」`}
                                >
                                    <Columns2 className="size-3.5" />
                                    <span>{splitRightMode ? "合并" : "并排"}</span>
                                </button>
                                <Tooltip title={splitRightMode ? "收起右侧协作栏" : `收起${assistantName}`}>
                                    <button
                                        type="button"
                                        onClick={() => setRightOpen(false)}
                                        className="grid size-7 cursor-pointer place-items-center rounded-lg text-[var(--studio-muted)]! opacity-70 transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]"
                                        aria-label={splitRightMode ? "收起右侧协作栏" : `收起${assistantName}`}
                                    >
                                        <PanelRightClose className="size-4" />
                                    </button>
                                </Tooltip>
                            </div>
                        </div>

                        <div className={splitRightMode || rightTab === "agent" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                            <ComicDramaAgentPanel
                                episodeId={episodeId}
                                episodeShots={episodeShots}
                                selectedShotId={activeShot?.id || null}
                                mentionedShotIds={mentionedShotIds}
                                onRemoveMention={(id) => setMentionedShotIds((prev) => prev.filter((item) => item !== id))}
                                onClearMentions={() => setMentionedShotIds([])}
                                onAttachCurrentShot={() => {
                                    if (activeShot) handleMentionShot(activeShot.id);
                                }}
                                onExecuteSuggestion={handleAgentSuggestion}
                                onOpenDraftReview={() => setDraftReviewOpen(true)}
                                onPreviewPromptShot={(shotId) => setPreviewPromptShotId(shotId)}
                                onRetryComposePrompts={(shotIds, model) => handleBatchComposeMissingPrompts(shotIds, `待确认 · 重试 ${shotIds.length} 个镜头提示词合成`, model)}
                                onStopMedia={handleStopMedia}
                                stoppingMediaIds={stoppingMediaIds}
                                onOpenOneClickForEpisode={onOpenOneClickForEpisode}
                                onOpenPipelineVideoConfirm={onOpenPipelineVideoConfirm}
                            />
                        </div>
                        {!(splitRightMode || rightTab === "agent") ? (
                            <div className="min-h-0 flex-1 overflow-y-auto">
                                <UnifiedShotInspector
                                    shot={activeShot}
                                    media={activeShot ? shotMediaMap.get(activeShot.id) : undefined}
                                    storyboardImageMedia={activeShot ? shotStoryboardImageMediaMap.get(activeShot.id) : undefined}
                                    videoStaleReason={activeShot ? videoStaleByShotId.get(activeShot.id) : undefined}
                                    adoptedPrompt={activeShot ? adoptedPrompts.get(activeShot.id) : undefined}
                                    assetImageByVersionId={assetImageByVersionId}
                                    assetVersionMetaMap={assetVersionMetaMap}
                                    composingPrompt={Boolean(activeShot && (composingShotId === activeShot.id || runningPromptShotIds.has(activeShot.id)))}
                                    stoppingMediaIds={stoppingMediaIds}
                                    onOpenBigPreview={() => setViewMode("preview")}
                                    onMentionInAgent={handleMentionShot}
                                    onComposePrompt={handleComposeSinglePrompt}
                                    onGenerateVideo={(shotId) => setGenerationShotIds([shotId])}
                                    onGenerateStoryboardImage={(shot) => void handleGenerateStoryboardImage(shot)}
                                    onStopVideo={(item) => void handleStopMedia(item)}
                                    onGenerateShotAssets={(shot, assetType, onlyMissing = true) => void openAssetBatchForShots([shot], onlyMissing, assetType)}
                                    onAddShotAsset={(shot, assetType) => setCreateAssetTarget({ shot, assetType })}
                                    onPickShotAssetFromProject={(shot, assetType) => setProjectAssetPickerTarget({ shot, assetType })}
                                    onPickShotAssetFromLibrary={(shot, assetType) => setAssetPickerTarget({ shot, assetType })}
                                    linkingAssetKey={linkingAssetKey}
                                    onDeleteShot={setDeleteTargetShot}
                                />
                            </div>
                        ) : null}
                        </div>
                        {!rightOpen ? (
                            <NanaCollapsedRail
                                label={assistantName}
                                active={activeOperations.some((op) => op.status === "running")}
                                badgeCount={agentEvents.filter((item) => item.status === "pending").length}
                                onExpand={() => setRightOpen(true)}
                            />
                        ) : null}
                    </aside>
            </div>

            {/* 底部可折叠 48px 节奏条（不在多轨精剪模式时展示） */}
            {viewMode !== "timeline" ? (
                <footer className="flex h-12 shrink-0 items-center justify-between gap-3 border-t border-[var(--studio-line)] bg-[var(--studio-rail)] px-4">
                    <div className="flex shrink-0 items-center gap-2">
                        <Button
                            size="small"
                            icon={<Play className="size-3.5" />}
                            disabled={episodeShots.length === 0}
                            onClick={() => {
                                setViewMode("preview");
                                setPreviewPlaying(true);
                            }}
                        >
                            连播
                        </Button>
                        <span className="font-mono text-xs text-[var(--studio-muted)] tabular-nums">
                            {episodeShots.length} 镜 · {fmtSeconds(stats.totalDuration)}
                        </span>
                    </div>

                    {/* 比例节奏色块条 */}
                    <div className="flex h-6 min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                        {episodeShots.length === 0 ? (
                            <span className="text-xs text-[var(--studio-faint)]">拆完镜头后将在此展示全集节奏条</span>
                        ) : (
                            episodeShots.map((shot) => {
                                const media = shotMediaMap.get(shot.id);
                                const hasVideo = Boolean(media && media.mediaType === "video" && (media.status === "completed" || media.status === "needsUpdate") && readComicDramaMediaUrl(media.resultData));
                                const videoStaleReason = videoStaleByShotId.get(shot.id);
                                const isFailed = media?.status === "failed";
                                const isRunning = media?.status === "queued" || media?.status === "processing";
                                const selected = shot.id === activeShot?.id;
                                const pct = stats.totalDuration > 0 ? Math.max(4, (Number(shot.durationSeconds || 3) / stats.totalDuration) * 100) : 10;
                                return (
                                    <Tooltip key={shot.id} title={videoStaleReason ? `镜头 #${shot.shotNumber} · ${shot.durationSeconds}s · 视频已过期（${videoStaleReason}）` : `镜头 #${shot.shotNumber} · ${shot.durationSeconds}s`}>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedShotId(shot.id)}
                                            style={{ width: `${pct}%` }}
                                            className={`h-full min-w-[34px] cursor-pointer truncate rounded border px-1.5 text-left font-mono text-[11px]! text-[var(--studio-ink)]! transition-colors ${
                                                selected
                                                    ? "border-[var(--studio-action)]"
                                                    : "border-[var(--studio-line-strong)]"
                                            } ${
                                                hasVideo && videoStaleReason
                                                    ? "bg-[color-mix(in_srgb,var(--studio-warning)_22%,var(--studio-surface))]"
                                                    : hasVideo
                                                        ? "bg-[color-mix(in_srgb,var(--studio-success)_18%,var(--studio-surface))]"
                                                        : isFailed
                                                            ? "bg-[color-mix(in_srgb,var(--studio-danger)_18%,var(--studio-surface))]"
                                                            : isRunning
                                                                ? "bg-[var(--studio-primary-soft)]"
                                                                : "bg-[var(--studio-surface-raised)]"
                                            }`}
                                        >
                                            #{String(shot.shotNumber).padStart(2, "0")}
                                        </button>
                                    </Tooltip>
                                );
                            })
                        )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                        <Button size="small" icon={<ChevronUp className="size-3.5" />} onClick={() => setViewMode("timeline")}>
                            展开多轨精剪
                        </Button>
                        <Button
                            size="small"
                            icon={<Download className="size-3.5" />}
                            disabled={episodeShots.length - stats.missingVideo === 0}
                            onClick={() => openMergedPreview(false)}
                        >
                            合成成片
                        </Button>
                    </div>
                </footer>
            ) : null}

            {/* 复用既有核心弹窗：镜头左右对比审核、单镜/批量视频生成、批量资产图、删除影响确认 */}
            <ShotDraftModal draft={pendingDraft} open={draftReviewOpen} onClose={() => setDraftReviewOpen(false)} />
            <ShotGenerationModal open={generationShotIds.length > 0} shotIds={generationShotIds} onClose={() => setGenerationShotIds([])} />
            <ShotGenerationModal
                open={Boolean(pendingVideoConfirmPipeline && episodeShots.length > 0)}
                shotIds={episodeShots.map((s) => s.id)}
                initialSelectedIds={readPipelinePendingVideoShotIds(pendingVideoConfirmPipeline)}
                initialPreset={pendingVideoConfirmPipeline ? {
                    model: typeof pendingVideoConfirmPipeline.config?.videoModel === "string" ? pendingVideoConfirmPipeline.config.videoModel : undefined,
                    size: typeof pendingVideoConfirmPipeline.config?.videoSize === "string" ? pendingVideoConfirmPipeline.config.videoSize : undefined,
                    vquality: typeof pendingVideoConfirmPipeline.config?.videoResolution === "string" ? pendingVideoConfirmPipeline.config.videoResolution : undefined,
                    generateAudio: typeof pendingVideoConfirmPipeline.config?.generateAudio === "boolean" ? pendingVideoConfirmPipeline.config.generateAudio : undefined,
                } : undefined}
                onClose={() => onClosePipelineVideoConfirm?.()}
                onConfirmSubmit={pendingVideoConfirmPipeline ? async (payload) => {
                    const resumed = await resumeComicDramaPipeline(
                        pendingVideoConfirmPipeline.projectId,
                        pendingVideoConfirmPipeline.id,
                        {
                            videoModel: payload.model,
                            videoSize: payload.size,
                            videoResolution: payload.resolution,
                            generateAudio: payload.generateAudio,
                            targetShotIds: payload.targetIds,
                        },
                    );
                    upsertEpisodePipeline(resumed);
                    message.success(`已确认视频配置，开始批量生成 ${payload.targetIds.length} 个镜头视频`);
                } : undefined}
            />
            <AssetImageBatchModal
                open={Boolean(assetBatch)}
                versionIds={assetBatch?.versionIds || []}
                assetTypes={assetBatch?.types || []}
                versionNameMap={Object.fromEntries(
                    Array.from(assetVersionMetaMap.entries()).map(([id, meta]) => [id, meta.assetName]),
                )}
                focusOnSubmit
                onClose={() => setAssetBatch(null)}
            />
            <ShotDeleteImpactModal
                shot={deleteTargetShot}
                open={Boolean(deleteTargetShot)}
                onClose={() => setDeleteTargetShot(null)}
            />
            <FinalPromptPreviewModal
                open={Boolean(previewPromptShotId)}
                shot={previewPromptShotId ? episodeShots.find((s) => s.id === previewPromptShotId) || workspace.shots.find((s) => s.id === previewPromptShotId) || null : null}
                promptVersion={previewPromptShotId ? adoptedPrompts.get(previewPromptShotId) || null : null}
                composingPrompt={Boolean(previewPromptShotId && (composingShotId === previewPromptShotId || runningPromptShotIds.has(previewPromptShotId)))}
                syncReferencesOnSave={Boolean(previewPromptShotId && promptStaleByShotId.has(previewPromptShotId))}
                referenceChangedHint={previewPromptShotId ? promptStaleByShotId.get(previewPromptShotId) || undefined : undefined}
                assetImageByVersionId={assetImageByVersionId}
                storyboardImageUrl={
                    previewPromptShotId && shotMediaMap.get(previewPromptShotId)?.mediaType === "image"
                        ? readComicDramaMediaUrl(shotMediaMap.get(previewPromptShotId)!.resultData)
                        : ""
                }
                onComposePrompt={handleComposeSinglePrompt}
                onClose={() => setPreviewPromptShotId(null)}
            />
            <AssetFormDrawer
                open={Boolean(createAssetTarget)}
                defaultAssetType={createAssetTarget?.assetType || "character"}
                targetShot={createAssetTarget?.shot || null}
                onClose={() => setCreateAssetTarget(null)}
            />
            <ProjectAssetPickerModal
                open={Boolean(projectAssetPickerTarget)}
                targetShot={projectAssetPickerTarget?.shot || null}
                defaultAssetType={projectAssetPickerTarget?.assetType || "character"}
                onClose={() => setProjectAssetPickerTarget(null)}
            />
            <AssetPickerModal
                open={Boolean(assetPickerTarget)}
                defaultTab="my-assets"
                imageOnly
                onInsert={(payload) => void handlePickLibraryAsset(payload)}
                onClose={() => setAssetPickerTarget(null)}
            />
            <Modal
                title={
                    videoPreviewShot ? (
                        <div className="flex flex-wrap items-center gap-2 pr-6">
                            <span className="font-mono text-sm font-semibold text-[var(--studio-ink)]">
                                #{String(videoPreviewShot.shotNumber).padStart(2, "0")}
                            </span>
                            <Tag className="!m-0 text-[11px]">{videoPreviewShot.shotSize || "中景"}</Tag>
                            <span className="font-mono text-xs font-normal text-[var(--studio-muted)] tabular-nums">
                                {(() => {
                                    const actual = videoPreviewMedia ? actualVideoDurations[videoPreviewMedia.id] : undefined;
                                    const planned = Number(videoPreviewShot.durationSeconds || 0);
                                    return actual !== undefined
                                        ? `${actual.toFixed(1)}s`
                                        : planned > 0
                                            ? `${planned.toFixed(1)}s`
                                            : "";
                                })()}
                            </span>
                        </div>
                    ) : null
                }
                open={Boolean(videoPreviewShot && videoPreviewUrl)}
                onCancel={() => setVideoPreviewShotId(null)}
                width={760}
                centered
                mask={{ closable: true }}
                destroyOnHidden
                footer={
                    videoPreviewShot ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Button
                                    icon={<SkipBack className="size-3.5" />}
                                    disabled={!prevPreviewShot}
                                    onClick={() => {
                                        if (!prevPreviewShot) return;
                                        setSelectedShotId(prevPreviewShot.id);
                                        setVideoPreviewShotId(prevPreviewShot.id);
                                    }}
                                >
                                    上一镜
                                </Button>
                                <Button
                                    icon={<SkipForward className="size-3.5" />}
                                    disabled={!nextPreviewShot}
                                    onClick={() => {
                                        if (!nextPreviewShot) return;
                                        setSelectedShotId(nextPreviewShot.id);
                                        setVideoPreviewShotId(nextPreviewShot.id);
                                    }}
                                >
                                    下一镜
                                </Button>
                            </div>
                            <div className="flex items-center gap-2">
                                <Button
                                    icon={<RefreshCw className="size-3.5" />}
                                    onClick={() => {
                                        const shotId = videoPreviewShot.id;
                                        setVideoPreviewShotId(null);
                                        setGenerationShotIds([shotId]);
                                    }}
                                >
                                    重新生成
                                </Button>
                                <Button type="primary" onClick={() => setVideoPreviewShotId(null)}>
                                    关闭
                                </Button>
                            </div>
                        </div>
                    ) : null
                }
            >
                {videoPreviewShot && videoPreviewUrl ? (
                    <div className="space-y-3 pt-1">
                        <div className="flex items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black">
                            <video
                                key={videoPreviewUrl}
                                src={videoPreviewUrl}
                                controls
                                autoPlay
                                playsInline
                                onLoadedMetadata={(e) => {
                                    if (videoPreviewMedia) {
                                        recordVideoDuration(videoPreviewMedia.id, e.currentTarget.duration);
                                    }
                                }}
                                className="max-h-[68vh] w-full object-contain"
                            />
                        </div>
                        {(videoPreviewShot.visualDescription || videoPreviewShot.dialogueVoiceover) ? (
                            <div className="space-y-1.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2 text-xs leading-relaxed text-[var(--studio-text)]">
                                {videoPreviewShot.visualDescription ? (
                                    <p className="m-0">{videoPreviewShot.visualDescription}</p>
                                ) : null}
                                {videoPreviewShot.dialogueVoiceover ? (
                                    <p className="m-0 text-[var(--studio-muted)]">
                                        对白：{videoPreviewShot.dialogueVoiceover}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </Modal>
            <Modal
                title={
                    failedMediaDetail ? (
                        <div className="flex flex-wrap items-center gap-2 pr-6">
                            <AlertCircle className="size-4 shrink-0 text-[var(--studio-danger)]" />
                            <span className="font-mono text-sm font-semibold text-[var(--studio-danger)]">
                                #{String(failedMediaDetail.shot.shotNumber).padStart(2, "0")}
                            </span>
                            <span>
                                {failedMediaDetail.media.failureReason === "任务已取消" ? "视频生成已停止" : "视频生成失败原因"}
                            </span>
                        </div>
                    ) : null
                }
                open={Boolean(failedMediaDetail)}
                onCancel={() => setFailedMediaDetail(null)}
                width={560}
                mask={{ closable: true }}
                destroyOnHidden
                footer={
                    failedMediaDetail ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Button
                                icon={<Copy className="size-3.5" />}
                                disabled={!failedMediaDetail.media.failureReason?.trim()}
                                onClick={() => {
                                    const reason = failedMediaDetail.media.failureReason?.trim();
                                    if (reason) copyText(reason, "已复制失败原因");
                                }}
                            >
                                复制原因
                            </Button>
                            <div className="flex items-center gap-2">
                                <Button onClick={() => setFailedMediaDetail(null)}>关闭</Button>
                                <Button
                                    type="primary"
                                    onClick={() => {
                                        const shotId = failedMediaDetail.shot.id;
                                        setFailedMediaDetail(null);
                                        setGenerationShotIds([shotId]);
                                    }}
                                >
                                    重试本镜
                                </Button>
                            </div>
                        </div>
                    ) : null
                }
            >
                {failedMediaDetail ? (
                    <div className="space-y-3 pt-1">
                        <div className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--studio-danger)] bg-[var(--studio-surface-raised)] p-3 text-sm leading-relaxed text-[var(--studio-ink)] select-text">
                            {failedMediaDetail.media.failureReason?.trim() || "暂无详细失败原因，请稍后重试或查看后台任务日志。"}
                        </div>
                        {failedMediaDetail.media.taskId || failedMediaDetail.media.updatedAt ? (
                            <div className="space-y-1 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                                {failedMediaDetail.media.taskId ? (
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="truncate font-mono">任务 ID：{failedMediaDetail.media.taskId}</span>
                                        <button
                                            type="button"
                                            onClick={() => copyText(failedMediaDetail.media.taskId || "", "已复制任务 ID")}
                                            className="shrink-0 cursor-pointer text-xs! text-[var(--studio-action)]! hover:underline"
                                        >
                                            复制
                                        </button>
                                    </div>
                                ) : null}
                                {failedMediaDetail.media.updatedAt ? (
                                    <div>
                                        {failedMediaDetail.media.failureReason === "任务已取消" ? "停止时间" : "失败时间"}：{new Date(failedMediaDetail.media.updatedAt).toLocaleString("zh-CN", { hour12: false })}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </Modal>
        </div>
    );
}
