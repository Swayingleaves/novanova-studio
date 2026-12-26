"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Popover, Tooltip } from "antd";
import {
    ChevronDown,
    ImagePlus,
    Loader2,
    Scissors,
    Sparkles,
    Trash2,
    Video,
    X,
} from "lucide-react";
import { TemplateGallery, WorkPanels } from "../ecommerce/work-panels";
import { EcommerceImageSettings } from "../ecommerce/image-settings";
import { AssetPickerModal } from "@/features/assets/components/asset-picker-modal";
import { CreationSettingsModal, SettingsRatioGlyph } from "@/features/generation/components/creation-settings-modal";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import { ReferencePromptInput } from "@/features/generation/components/reference-prompt-input";
import {
    reconcileImageMentions,
    type PromptImageReference,
} from "@/features/generation/lib/image-reference-mentions";
import { seedanceReferenceLabel } from "@/features/generation/lib/seedance-video";
import {
    sizeFromAspectRatio,
    VideoSettingsPanel,
    videoResolutionLabel,
    videoSizeLabel,
} from "@/features/generation/components/video-settings-panel";
import { reconcileImageResolutionForModel } from "@/features/generation/lib/image-billing";
import { reconcileVideoSettingsForModel } from "@/features/generation/lib/video-billing";
import { RecentReferenceAssetPicker } from "@/features/generation/components/recent-reference-asset-picker";
import { useRecentReferenceAssets } from "@/features/generation/hooks/use-recent-reference-assets";
import type { RecentReferenceAsset } from "@/features/generation/lib/recent-reference-assets";
import { reuseOrUploadImage, uploadImage } from "@/features/storage/services/image-storage";
import { uploadMediaFile } from "@/features/storage/services/file-storage";
import {
    captureVideoFirstFrameJpeg,
    clipVideoBlobInBrowser,
    isWebCodecsSupported,
} from "@/features/media/browser-media";
import {
    resolveVideoModelBillingPolicy,
    type SegmentRange,
} from "@/features/viral-clone/billing-segment-policy";
import {
    analyzeVideoSegmentsLocally,
    computeViralCloneSegments,
    prepareViralCloneBreakdownInBrowser,
    type LocalSegmentAnalysis,
} from "@/features/viral-clone/segment-video";
import {
    evictSourceBlob,
    getOrDownloadSourceBlob,
    putSourceBlob,
} from "@/features/viral-clone/source-blob-cache";
import { getServerMediaInfo, uploadServerMedia } from "@/services/api/server-media";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { useEffectiveConfig, type VideoGenerationMode, type VideoResolution } from "@/features/settings/stores/use-config-store";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { listProducts, type Photo, type Product } from "@/services/api/ecommerce";
import { productsKey, restorePhoto } from "../ecommerce/product-library";
import {
    AUDIO_STRATEGY_OPTIONS,
    ROUTE_PREFERENCE_OPTIONS,
    SEGMENT_STRATEGY_OPTIONS,
    resolveBuiltinTemplateCover,
    type AudioStrategy,
    type CloneMode,
    type RoutePreference,
    type SegmentStrategy,
    type ViralCloneKey,
} from "@/features/viral-clone/modes";
import {
    clearViralCloneDraft,
    hasViralCloneDraftContent,
    loadViralCloneDraft,
    saveViralCloneDraft,
    type ViralCloneDraft,
} from "@/features/viral-clone/draft-storage";
import {
    createViralCloneJob,
    getViralCloneTool,
    listViralClonePersonas,
    quoteViralCloneJob,
    type ViralCloneInput,
    type ViralClonePersona,
} from "@/services/api/viral-clone";
import { personasKey } from "./personas/page";
import { CloneHistory } from "./clone-history";
import { CloneDetailDrawer, viralCloneHistoryKey } from "./clone-detail-drawer";

type UploadedVideo = {
    storageKey: string;
    url: string;
    width?: number;
    height?: number;
    durationMs?: number;
};

const VALID_ASPECT_RATIOS = new Set<string>(["auto", "9:16", "16:9", "1:1", "3:4", "4:3", "21:9"]);

const BILLING_UNIT_LABELS: Record<string, string> = {
    generation: "按条计费",
    second: "按秒计费",
    token: "按 Token 计费",
    unknown: "计费待同步",
};

export function CloneTool({ toolKey }: { toolKey: ViralCloneKey }) {
    const client = useQueryClient();
    const config = useEffectiveConfig();
    const theme = useThemeStore((state) => canvasThemes[state.resolvedTheme]);
    const userId = useUserStore((state) => state.user?.id);
    const { recentReferenceAssets, recordRecentReferenceAsset } = useRecentReferenceAssets(userId);

    const { data: tool, error: loadError } = useQuery({
        queryKey: ["viralCloneTool", toolKey],
        queryFn: () => getViralCloneTool(toolKey),
    });
    const personasQuery = useQuery({ queryKey: personasKey(), queryFn: listViralClonePersonas });
    const productsQuery = useQuery({ queryKey: productsKey(), queryFn: listProducts });

    const settings = tool?.settings;
    const imageModels = useMemo(
        () =>
            config.imageModels.filter(
                (m) =>
                    (!settings?.imageModels.length || settings.imageModels.includes(m)) &&
                    config.modelCapabilities.some((c) => c.model === m && c.capabilities.includes("image-to-image")),
            ),
        [config.imageModels, config.modelCapabilities, settings?.imageModels],
    );
    const videoModels = useMemo(
        () =>
            config.videoModels.filter(
                (m) =>
                    (!settings?.videoModels.length || settings.videoModels.includes(m)) &&
                    config.modelCapabilities.some(
                        (c) =>
                            c.model === m &&
                            (c.capabilities.includes("image-to-video") ||
                                c.capabilities.includes("reference-to-video")),
                    ),
            ),
        [config.modelCapabilities, config.videoModels, settings?.videoModels],
    );

    const [sourceVideo, setSourceVideo] = useState<UploadedVideo | null>(null);
    const [trimRange, setTrimRange] = useState({ startSec: 0, endSec: 15 });
    const [characterPhotos, setCharacterPhotos] = useState<Photo[]>([]);
    const [selectedPersona, setSelectedPersona] = useState<ViralClonePersona | null>(null);
    const [productPhotos, setProductPhotos] = useState<Photo[]>([]);
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [templateKey, setTemplateKey] = useState<string>("");
    const [aspectRatio, setAspectRatio] = useState<ViralCloneInput["aspectRatio"]>("auto");
    const [resolution, setResolution] = useState("720p");
    const [imageModel, setImageModel] = useState("");
    const [imageQuality, setImageQuality] = useState("medium");
    const [imageResolution, setImageResolution] = useState("2K");
    const [videoModel, setVideoModel] = useState("");
    const [videoSettingsOpen, setVideoSettingsOpen] = useState(false);
    const [notes, setNotes] = useState("");
    const [audioStrategy, setAudioStrategy] = useState<AudioStrategy>("native");
    const [routePreference, setRoutePreference] = useState<RoutePreference>("auto");
    const [segmentStrategy, setSegmentStrategy] = useState<SegmentStrategy>("auto");
    const [pauseAtCheckpoints, setPauseAtCheckpoints] = useState(false);

    // 阶段 1 本地切点分析结果（上传/选定后立即纯本地执行，0 上传）。
    const [localAnalysis, setLocalAnalysis] = useState<LocalSegmentAnalysis | null>(null);
    const [analyzingLocal, setAnalyzingLocal] = useState(false);
    const [localAnalysisError, setLocalAnalysisError] = useState("");
    const [localAnalysisKey, setLocalAnalysisKey] = useState("");

    // 阶段 2 提交预拆解实时进度。
    const [breakdownProgress, setBreakdownProgress] = useState("");

    const [pickerMode, setPickerMode] = useState<"video" | "character" | "product" | null>(null);
    const [detailJobId, setDetailJobId] = useState<string | null>(null);
    const [videoLoading, setVideoLoading] = useState<"" | "uploading" | "clipping" | "loading">("");
    const [uploadingFileName, setUploadingFileName] = useState("");
    const [uploadingImageTarget, setUploadingImageTarget] = useState<"" | "character" | "product">("");
    const [draftHydrated, setDraftHydrated] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const pendingReq = useRef<{ key: string; id: string } | null>(null);
    const skipNextTrimReset = useRef(false);
    const queryParamsConsumed = useRef(false);

    const webCodecsOk = useMemo(() => (typeof window === "undefined" ? true : isWebCodecsSupported()), []);
    const effectiveTemplateKey =
        settings?.templates.some((t) => t.key === templateKey)
            ? templateKey
            : settings?.templates[0]?.key || "";
    const effectiveImageModel = imageModel || settings?.defaultImageModel || config.defaultImageModel || imageModels[0] || "";
    const effectiveVideoModel = videoModel || settings?.defaultVideoModel || config.defaultVideoModel || videoModels[0] || "";
    const billingPolicy = useMemo(
        () => resolveVideoModelBillingPolicy(config, effectiveVideoModel, segmentStrategy),
        [config, effectiveVideoModel, segmentStrategy],
    );
    const videoSupportsReference = billingPolicy.supportsReferenceToVideo;

    const maxAllowedDuration = settings?.maxDurationSeconds ?? 60;
    const maxAllowedShots = settings?.maxShots ?? 12;
    const durationSec = sourceVideo?.durationMs ? sourceVideo.durationMs / 1000 : 0;
    const hasFreshAnalysis = Boolean(localAnalysis && localAnalysisKey === sourceVideo?.storageKey);

    const rawCutSegments = useMemo<SegmentRange[]>(() => {
        if (!hasFreshAnalysis || !localAnalysis) return [];
        return computeViralCloneSegments(
            localAnalysis.probe.durationMs,
            localAnalysis.cutsMs,
            maxAllowedShots > 1,
            maxAllowedShots,
            billingPolicy.maxDurationSeconds,
            { minShotDurationSeconds: billingPolicy.minDurationSeconds, packMode: "none" },
        );
    }, [
        billingPolicy.maxDurationSeconds,
        billingPolicy.minDurationSeconds,
        hasFreshAnalysis,
        localAnalysis,
        maxAllowedShots,
    ]);

    const effectiveSegments = useMemo<SegmentRange[]>(() => {
        if (!hasFreshAnalysis || !localAnalysis) return [];
        return computeViralCloneSegments(
            localAnalysis.probe.durationMs,
            localAnalysis.cutsMs,
            maxAllowedShots > 1,
            maxAllowedShots,
            billingPolicy.maxDurationSeconds,
            {
                minShotDurationSeconds: billingPolicy.minDurationSeconds,
                packMode: billingPolicy.packMode,
            },
        );
    }, [
        billingPolicy.maxDurationSeconds,
        billingPolicy.minDurationSeconds,
        billingPolicy.packMode,
        hasFreshAnalysis,
        localAnalysis,
        maxAllowedShots,
    ]);

    const rawCutCount = rawCutSegments.length;
    const hasOversizedSegment = useMemo(
        () => effectiveSegments.some((s) => s.endMs - s.startMs > (billingPolicy.maxDurationSeconds + 1) * 1000),
        [billingPolicy.maxDurationSeconds, effectiveSegments],
    );

    // 智能路由判定：以 rawCutCount（原始转场数）判断单/多镜，避免合并成 1 段的多转场视频被误送直出跳过分析与首帧精控。
    const { effectiveCloneMode, routeReason } = useMemo<{ effectiveCloneMode: CloneMode; routeReason: string }>(() => {
        if (routePreference === "storyboard") {
            return { effectiveCloneMode: "storyboard", routeReason: "已手动指定「首帧精控」" };
        }
        if (routePreference === "direct") {
            if (!videoSupportsReference) {
                return { effectiveCloneMode: "storyboard", routeReason: "当前视频模型不支持全能参考，已自动切换为「首帧精控」" };
            }
            if (durationSec > billingPolicy.referenceMaxSeconds + 1) {
                return {
                    effectiveCloneMode: "storyboard",
                    routeReason: `原视频超出单镜直出参考上限（${billingPolicy.referenceMaxSeconds}s），已自动切换为「首帧精控」`,
                };
            }
            return { effectiveCloneMode: "direct", routeReason: "已手动指定「直出复刻」" };
        }
        if (!videoSupportsReference) {
            return { effectiveCloneMode: "storyboard", routeReason: "当前视频模型仅支持图生视频，自动走「首帧精控」" };
        }
        if (localAnalysisError) {
            return { effectiveCloneMode: "storyboard", routeReason: "本地切点分析失败，暂按「首帧精控」规划" };
        }
        if (!sourceVideo?.storageKey) {
            return { effectiveCloneMode: "storyboard", routeReason: "上传视频后将自动检测切点并匹配最佳路由" };
        }
        if (!hasFreshAnalysis) {
            return { effectiveCloneMode: "storyboard", routeReason: "正在准备本地切点分析，暂按「首帧精控」规划" };
        }
        if (rawCutCount > 1) {
            if (billingPolicy.packMode === "fixedBilling" && effectiveSegments.length < rawCutCount) {
                return {
                    effectiveCloneMode: "storyboard",
                    routeReason: `检测到 ${rawCutCount} 个转场（按条计费已智能合并为 ${effectiveSegments.length} 段），走「首帧精控」`,
                };
            }
            if (billingPolicy.packMode === "minDuration" && effectiveSegments.length < rawCutCount) {
                return {
                    effectiveCloneMode: "storyboard",
                    routeReason: `检测到 ${rawCutCount} 个转场（已合并低于 ${billingPolicy.minDurationSeconds}s 的短镜为 ${effectiveSegments.length} 段，防时长膨胀），走「首帧精控」`,
                };
            }
            return { effectiveCloneMode: "storyboard", routeReason: `检测到 ${rawCutCount} 个转场镜头，自动匹配「多镜首帧精控」` };
        }
        if (durationSec > billingPolicy.referenceMaxSeconds + 1) {
            return {
                effectiveCloneMode: "storyboard",
                routeReason: `视频超过 ${billingPolicy.referenceMaxSeconds}s，自动匹配「多镜首帧精控」`,
            };
        }
        return { effectiveCloneMode: "direct", routeReason: "单镜短视频且模型支持全能参考，自动匹配「直出复刻 · 更省积分」" };
    }, [
        billingPolicy.minDurationSeconds,
        billingPolicy.packMode,
        billingPolicy.referenceMaxSeconds,
        durationSec,
        effectiveSegments.length,
        hasFreshAnalysis,
        localAnalysisError,
        rawCutCount,
        routePreference,
        sourceVideo?.storageKey,
        videoSupportsReference,
    ]);

    const isDirectMode = effectiveCloneMode === "direct";
    const sourceTotalSeconds = sourceVideo?.durationMs ? Math.round(sourceVideo.durationMs / 1000) : 0;
    const estimatedTotalSeconds =
        !isDirectMode && hasFreshAnalysis ? effectiveSegments.reduce((sum, s) => sum + s.durationSeconds, 0) : 0;
    const paddedShortCount =
        !isDirectMode && hasFreshAnalysis
            ? effectiveSegments.filter((s) => s.endMs - s.startMs < billingPolicy.minDurationSeconds * 1000).length
            : 0;
    const isMergedByPolicy =
        !isDirectMode &&
        billingPolicy.packMode !== "none" &&
        hasFreshAnalysis &&
        rawCutCount > effectiveSegments.length &&
        effectiveSegments.length > 0;
    const hasDurationInflation =
        !isDirectMode &&
        hasFreshAnalysis &&
        estimatedTotalSeconds > 0 &&
        sourceTotalSeconds > 0 &&
        estimatedTotalSeconds - sourceTotalSeconds >= Math.max(3, Math.ceil(sourceTotalSeconds * 0.15));

    // 与服务端传参顺序保持一致，供 @ 引用视频与参考图。
    const promptReferences = useMemo<PromptImageReference[]>(() => {
        const refs: PromptImageReference[] = [];
        if (sourceVideo?.storageKey && sourceVideo.url) {
            refs.push({
                id: `video:${sourceVideo.storageKey}`,
                name: "原参考视频",
                label: seedanceReferenceLabel("video", 0),
                previewUrl: sourceVideo.url,
                kind: "video",
            });
        }
        let imageIndex = 0;
        characterPhotos.forEach((photo, idx) => {
            refs.push({
                id: `char:${photo.storageKey}`,
                name: `人物参考图 ${idx + 1}`,
                label: seedanceReferenceLabel("image", imageIndex),
                previewUrl: photo.url,
                kind: "image",
            });
            imageIndex += 1;
        });
        productPhotos.forEach((photo, idx) => {
            refs.push({
                id: `prod:${photo.storageKey}`,
                name: `商品参考图 ${idx + 1}`,
                label: seedanceReferenceLabel("image", imageIndex),
                previewUrl: photo.url,
                kind: "image",
            });
            imageIndex += 1;
        });
        return refs;
    }, [characterPhotos, productPhotos, sourceVideo?.storageKey, sourceVideo?.url]);

    const previousPromptRefsRef = useRef<PromptImageReference[]>(promptReferences);
    useEffect(() => {
        const previous = previousPromptRefsRef.current;
        previousPromptRefsRef.current = promptReferences;
        if (previous === promptReferences) return;
        setNotes((current) => {
            const next = reconcileImageMentions(current, previous, promptReferences);
            return next === current ? current : next;
        });
    }, [promptReferences]);

    useEffect(() => {
        if (!effectiveImageModel) return;
        const nextResolution = reconcileImageResolutionForModel(config, effectiveImageModel, imageResolution);
        if (nextResolution) {
            setImageResolution(nextResolution);
        }
    }, [effectiveImageModel, imageResolution, config.modelCosts]);

    useEffect(() => {
        if (!effectiveVideoModel) return;
        const patch = reconcileVideoSettingsForModel(
            { ...config, vquality: resolution as VideoResolution },
            effectiveVideoModel,
            billingPolicy.preferredMode,
        );
        if (patch.vquality && patch.vquality !== resolution) {
            setResolution(patch.vquality);
        }
    }, [billingPolicy.preferredMode, config, effectiveVideoModel, resolution]);

    useEffect(() => {
        if (!sourceVideo?.durationMs || !settings) return;
        if (skipNextTrimReset.current) {
            skipNextTrimReset.current = false;
            return;
        }
        const totalSec = Math.ceil(sourceVideo.durationMs / 1000);
        setTrimRange({ startSec: 0, endSec: Math.min(totalSec, settings.maxDurationSeconds) });
    }, [sourceVideo?.storageKey, sourceVideo?.durationMs, settings?.maxDurationSeconds]);

    // 阶段 1：原视频上传或切换后立即在本地执行单遍切点分析（0 上传），驱动智能路由与精确报价。
    useEffect(() => {
        const key = sourceVideo?.storageKey;
        if (!key || !settings) {
            setLocalAnalysis(null);
            setLocalAnalysisKey("");
            setLocalAnalysisError("");
            return;
        }
        if (sourceVideo.durationMs && sourceVideo.durationMs > (maxAllowedDuration + 1) * 1000) {
            setLocalAnalysis(null);
            setLocalAnalysisKey("");
            setLocalAnalysisError("");
            return;
        }
        let active = true;
        setAnalyzingLocal(true);
        setLocalAnalysisError("");
        void analyzeVideoSegmentsLocally({
            sourceVideoKey: key,
            maxDurationSeconds: maxAllowedDuration,
            maxShots: maxAllowedShots,
            // 仅做一次性 probe + cutsMs 扫描，具体分段策略随计费规则在 useMemo 中实时重算。
            maxShotDurationSeconds: Math.max(4, Math.min(60, maxAllowedDuration)),
        })
            .then((result) => {
                if (!active) return;
                setLocalAnalysis(result);
                setLocalAnalysisKey(key);
            })
            .catch((reason) => {
                if (!active) return;
                setLocalAnalysis(null);
                setLocalAnalysisKey("");
                setLocalAnalysisError((reason as Error).message || "本地切点检测失败");
            })
            .finally(() => {
                if (active) setAnalyzingLocal(false);
            });
        return () => {
            active = false;
        };
    }, [maxAllowedDuration, maxAllowedShots, settings, sourceVideo?.durationMs, sourceVideo?.storageKey]);

    // 从统一草稿恢复未提交内容。
    useEffect(() => {
        let active = true;
        setDraftHydrated(false);
        async function hydrateDraft() {
            try {
                const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
                const urlSourceVideoKey = params?.get("sourceVideo")?.trim() || "";
                const draft = await loadViralCloneDraft(userId, toolKey);
                if (!active) return;
                if (draft) {
                    if (draft.templateKey) setTemplateKey(draft.templateKey);
                    if (draft.aspectRatio) setAspectRatio(draft.aspectRatio);
                    if (draft.resolution) setResolution(draft.resolution);
                    if (draft.imageModel) setImageModel(draft.imageModel);
                    if (draft.imageQuality) setImageQuality(draft.imageQuality);
                    if (draft.imageResolution) setImageResolution(draft.imageResolution);
                    if (draft.videoModel) setVideoModel(draft.videoModel);
                    if (draft.notes) setNotes(draft.notes);
                    if (draft.audioStrategy) setAudioStrategy(draft.audioStrategy);
                    if (draft.routePreference) setRoutePreference(draft.routePreference);
                    setSegmentStrategy(draft.segmentStrategy === "cut" ? "cut" : "auto");
                    setPauseAtCheckpoints(Boolean(draft.pauseAtCheckpoints));
                    if (draft.trimRange && !urlSourceVideoKey) {
                        skipNextTrimReset.current = true;
                        setTrimRange(draft.trimRange);
                    }
                }

                const resolvedSourceVideoKey = urlSourceVideoKey || draft?.sourceVideoKey;
                if (resolvedSourceVideoKey) {
                    if (active) setVideoLoading("loading");
                    try {
                        const info = await getServerMediaInfo(resolvedSourceVideoKey);
                        if (active) {
                            setSourceVideo({
                                storageKey: info.storageKey,
                                url: info.url,
                                width: info.width,
                                height: info.height,
                                durationMs: info.durationMs,
                            });
                        }
                    } catch {
                        // 原视频已清理时忽略恢复。
                    } finally {
                        if (active) setVideoLoading("");
                    }
                }
                if (params && (params.has("sourceVideo") || params.has("t"))) {
                    params.delete("sourceVideo");
                    params.delete("t");
                    const remaining = params.toString();
                    window.history.replaceState(null, "", `${window.location.pathname}${remaining ? `?${remaining}` : ""}${window.location.hash}`);
                }
                if (draft?.characterKeys.length) {
                    const chars = (
                        await Promise.all(draft.characterKeys.map((k) => restorePhoto(k).catch(() => null)))
                    ).filter((item): item is Photo => Boolean(item));
                    if (active && chars.length) {
                        setCharacterPhotos(chars);
                        if (draft.personaId && draft.personaSnapshot) {
                            setSelectedPersona({
                                personaId: draft.personaId,
                                version: 0,
                                profile: draft.personaSnapshot,
                            });
                        }
                    }
                }
                if (draft?.productKeys.length) {
                    const prods = (
                        await Promise.all(draft.productKeys.map((k) => restorePhoto(k).catch(() => null)))
                    ).filter((item): item is Photo => Boolean(item));
                    if (active && prods.length) {
                        setProductPhotos(prods);
                        if (draft.productId && draft.productDetails) {
                            setSelectedProduct({
                                productId: draft.productId,
                                version: 0,
                                profile: {
                                    details: draft.productDetails,
                                    storageKeys: prods.map((p) => p.storageKey),
                                },
                            });
                        }
                    }
                }
            } finally {
                if (active) setDraftHydrated(true);
            }
        }
        void hydrateDraft();
        return () => {
            active = false;
        };
    }, [toolKey, userId]);

    // 统一草稿防抖保存（切场景预设不丢失素材）。
    const currentDraft: ViralCloneDraft = useMemo(
        () => ({
            presetKey: toolKey,
            routePreference,
            segmentStrategy,
            sourceVideoKey: sourceVideo?.storageKey,
            trimRange,
            characterKeys: characterPhotos.map((p) => p.storageKey),
            personaId: selectedPersona?.personaId,
            personaSnapshot: selectedPersona?.profile,
            productKeys: productPhotos.map((p) => p.storageKey),
            productId: selectedProduct?.productId,
            productDetails: selectedProduct?.profile.details,
            templateKey,
            aspectRatio,
            resolution,
            imageModel,
            imageQuality,
            imageResolution,
            videoModel,
            notes,
            audioStrategy,
            pauseAtCheckpoints,
            maxShotDurationSeconds: billingPolicy.maxDurationSeconds,
            cloneMode: effectiveCloneMode,
            updatedAt: 0,
        }),
        [
            aspectRatio,
            audioStrategy,
            billingPolicy.maxDurationSeconds,
            characterPhotos,
            effectiveCloneMode,
            imageModel,
            imageQuality,
            imageResolution,
            notes,
            pauseAtCheckpoints,
            productPhotos,
            resolution,
            routePreference,
            segmentStrategy,
            selectedPersona,
            selectedProduct,
            sourceVideo?.storageKey,
            templateKey,
            toolKey,
            trimRange,
            videoModel,
        ],
    );
    const hasDraft = useMemo(() => hasViralCloneDraftContent(currentDraft), [currentDraft]);

    useEffect(() => {
        if (!draftHydrated) return;
        const timer = setTimeout(() => {
            void saveViralCloneDraft(userId, toolKey, currentDraft);
        }, 350);
        return () => clearTimeout(timer);
    }, [currentDraft, draftHydrated, toolKey, userId]);

    // 消费 ?persona= / ?product= 预填参数并立即 replaceState 清理，避免切预设重复覆盖用户新选素材。
    useEffect(() => {
        if (!draftHydrated || queryParamsConsumed.current) return;
        const params = new URLSearchParams(window.location.search);
        const personaId = params.get("persona");
        const productId = params.get("product");
        if (!personaId && !productId) {
            queryParamsConsumed.current = true;
            return;
        }
        let consumed = false;
        if (personaId && personasQuery.data) {
            const found = personasQuery.data.find((p) => p.personaId === personaId);
            if (found) void applyPersona(found);
            params.delete("persona");
            consumed = true;
        }
        if (productId && productsQuery.data) {
            const found = productsQuery.data.find((p) => p.productId === productId);
            if (found) void applyProduct(found);
            params.delete("product");
            consumed = true;
        }
        if (consumed) {
            queryParamsConsumed.current = !params.has("persona") && !params.has("product");
            const remaining = params.toString();
            window.history.replaceState(null, "", `${window.location.pathname}${remaining ? `?${remaining}` : ""}${window.location.hash}`);
        }
    }, [draftHydrated, personasQuery.data, productsQuery.data]);

    const overDurationLimit = Boolean(
        sourceVideo?.durationMs && settings && sourceVideo.durationMs > (settings.maxDurationSeconds + 1) * 1000,
    );

    const estimatedSegments = useMemo(
        () =>
            hasFreshAnalysis && !isDirectMode && effectiveSegments.length > 0
                ? effectiveSegments.map((s) => ({
                      startMs: s.startMs,
                      endMs: s.endMs,
                      durationSeconds: s.durationSeconds,
                  }))
                : undefined,
        [effectiveSegments, hasFreshAnalysis, isDirectMode],
    );

    const inputPayload: ViralCloneInput | null = useMemo(() => {
        if (!settings || !tool || !sourceVideo?.storageKey || !effectiveTemplateKey) return null;
        return {
            toolKey,
            version: tool.version,
            templateKey: effectiveTemplateKey,
            sourceVideoKey: sourceVideo.storageKey,
            characterKeys: characterPhotos.map((p) => p.storageKey),
            personaId: selectedPersona?.personaId,
            personaSnapshot: selectedPersona?.profile,
            productKeys: productPhotos.map((p) => p.storageKey),
            productId: selectedProduct?.productId,
            productDetails: selectedProduct?.profile.details,
            aspectRatio,
            resolution,
            imageModel: effectiveImageModel,
            videoModel: effectiveVideoModel,
            notes,
            audioStrategy,
            pauseAtCheckpoints: isDirectMode ? false : pauseAtCheckpoints,
            imageQuality,
            imageResolution,
            maxShotDurationSeconds: billingPolicy.maxDurationSeconds,
            cloneMode: effectiveCloneMode,
            estimatedSegments,
            autoRoute: routePreference === "auto",
        };
    }, [
        aspectRatio,
        audioStrategy,
        billingPolicy.maxDurationSeconds,
        characterPhotos,
        effectiveCloneMode,
        effectiveImageModel,
        effectiveTemplateKey,
        effectiveVideoModel,
        estimatedSegments,
        imageQuality,
        imageResolution,
        isDirectMode,
        notes,
        pauseAtCheckpoints,
        productPhotos,
        resolution,
        routePreference,
        selectedPersona,
        selectedProduct,
        settings,
        sourceVideo?.storageKey,
        tool,
        toolKey,
    ]);

    const quoteKey = inputPayload
        ? JSON.stringify({
              toolKey: inputPayload.toolKey,
              version: inputPayload.version,
              templateKey: inputPayload.templateKey,
              sourceVideoKey: inputPayload.sourceVideoKey,
              characterKeys: inputPayload.characterKeys,
              productKeys: inputPayload.productKeys,
              aspectRatio: inputPayload.aspectRatio,
              resolution: inputPayload.resolution,
              imageModel: inputPayload.imageModel,
              videoModel: inputPayload.videoModel,
              audioStrategy: inputPayload.audioStrategy,
              imageQuality: inputPayload.imageQuality,
              imageResolution: inputPayload.imageResolution,
              maxShotDurationSeconds: inputPayload.maxShotDurationSeconds,
              cloneMode: inputPayload.cloneMode,
              estimatedSegments: inputPayload.estimatedSegments,
          })
        : "";
    const [stableQuoteKey, setStableQuoteKey] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setStableQuoteKey(quoteKey), 250);
        return () => clearTimeout(timer);
    }, [quoteKey]);

    const ready = Boolean(
        settings?.enabled &&
            inputPayload &&
            !overDurationLimit &&
            !analyzingLocal &&
            (isDirectMode || imageModels.includes(effectiveImageModel)) &&
            videoModels.includes(effectiveVideoModel),
    );

    const quote = useQuery({
        queryKey: ["viralCloneQuote", stableQuoteKey],
        queryFn: () => quoteViralCloneJob(inputPayload!),
        enabled: ready && !busy && stableQuoteKey === quoteKey && Boolean(inputPayload),
        placeholderData: (previous) => previous,
        retry: false,
        staleTime: 30000,
    });

    async function applyPersona(persona: ViralClonePersona) {
        setBusy(true);
        setError("");
        try {
            const restored = await Promise.all(persona.profile.storageKeys.slice(0, 3).map(restorePhoto));
            setSelectedPersona(persona);
            setCharacterPhotos(restored);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function applyProduct(product: Product) {
        setBusy(true);
        setError("");
        try {
            const restored = await Promise.all(product.profile.storageKeys.slice(0, 3).map(restorePhoto));
            setSelectedProduct(product);
            setProductPhotos(restored);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function handleVideoUpload(file: File) {
        setVideoLoading("uploading");
        setUploadingFileName(file.name);
        setBusy(true);
        setError("");
        try {
            const uploaded = await uploadMediaFile(file, "video");
            // 立即写入有界内存 LRU 缓存，后续切点检测/裁剪/拆解零重复下载。
            putSourceBlob(uploaded.storageKey, file);
            setSourceVideo({
                storageKey: uploaded.storageKey,
                url: uploaded.url,
                width: uploaded.width,
                height: uploaded.height,
                durationMs: uploaded.durationMs,
            });
            recordRecentReferenceAsset({
                url: uploaded.url,
                storageKey: uploaded.storageKey,
                kind: "video",
                name: file.name,
                durationMs: uploaded.durationMs,
            });
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setVideoLoading("");
            setUploadingFileName("");
            setBusy(false);
        }
    }

    async function handleImageUpload(files: File[], target: "character" | "product") {
        const list = target === "character" ? characterPhotos : productPhotos;
        if (files.length + list.length > 3) {
            setError("同一类别最多上传 3 张参考图。");
            return;
        }
        setUploadingImageTarget(target);
        setBusy(true);
        setError("");
        try {
            for (const file of files) {
                const photo = await uploadImage(file, { compress: false });
                if (target === "character") {
                    setCharacterPhotos((prev) => [...prev, photo]);
                } else {
                    setProductPhotos((prev) => [...prev, photo]);
                }
                recordRecentReferenceAsset({
                    url: photo.url,
                    storageKey: photo.storageKey,
                    kind: "image",
                    name: file.name,
                });
            }
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setUploadingImageTarget("");
            setBusy(false);
        }
    }

    async function handleSelectRecentVideo(asset: RecentReferenceAsset) {
        if (videoLoading || busy) return;
        setVideoLoading("loading");
        setUploadingFileName(asset.name || "");
        setBusy(true);
        setError("");
        try {
            if (asset.storageKey) {
                const info = await getServerMediaInfo(asset.storageKey);
                setSourceVideo({
                    storageKey: info.storageKey,
                    url: info.url,
                    width: info.width,
                    height: info.height,
                    durationMs: info.durationMs,
                });
            } else {
                const uploaded = await uploadMediaFile(asset.url, "video", { durationMs: asset.durationMs });
                setSourceVideo({
                    storageKey: uploaded.storageKey,
                    url: uploaded.url,
                    width: uploaded.width,
                    height: uploaded.height,
                    durationMs: uploaded.durationMs,
                });
            }
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setVideoLoading("");
            setUploadingFileName("");
            setBusy(false);
        }
    }

    async function handleSelectRecentImage(asset: RecentReferenceAsset, target: "character" | "product") {
        if (busy) return;
        const currentList = target === "character" ? characterPhotos : productPhotos;
        if (currentList.length >= 3) {
            setError("同一类别最多选择 3 张参考图。");
            return;
        }
        if (asset.storageKey && currentList.some((p) => p.storageKey === asset.storageKey)) {
            return;
        }
        setUploadingImageTarget(target);
        setBusy(true);
        setError("");
        try {
            const photo = asset.storageKey
                ? await restorePhoto(asset.storageKey)
                : await reuseOrUploadImage({ dataUrl: asset.url, mimeType: "image/png" });
            if (target === "character") {
                setCharacterPhotos((prev) => (prev.some((p) => p.storageKey === photo.storageKey) ? prev : [...prev, photo]));
            } else {
                setProductPhotos((prev) => (prev.some((p) => p.storageKey === photo.storageKey) ? prev : [...prev, photo]));
            }
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setUploadingImageTarget("");
            setBusy(false);
        }
    }

    async function handleResetDraft() {
        if (sourceVideo?.storageKey) evictSourceBlob(sourceVideo.storageKey);
        setSourceVideo(null);
        setLocalAnalysis(null);
        setLocalAnalysisKey("");
        setLocalAnalysisError("");
        setCharacterPhotos([]);
        setSelectedPersona(null);
        setProductPhotos([]);
        setSelectedProduct(null);
        setTemplateKey("");
        setAspectRatio("auto");
        setResolution("720p");
        setImageModel("");
        setImageQuality("medium");
        setImageResolution("2K");
        setVideoModel("");
        setNotes("");
        setAudioStrategy("native");
        setRoutePreference("auto");
        setSegmentStrategy("auto");
        setPauseAtCheckpoints(false);
        setError("");
        await clearViralCloneDraft(userId, toolKey);
    }

    async function handleClipSourceVideo() {
        if (!sourceVideo || !settings) return;
        const startMs = Math.max(0, Math.round(trimRange.startSec * 1000));
        const endMs = Math.round(trimRange.endSec * 1000);
        if (endMs <= startMs || endMs - startMs > settings.maxDurationSeconds * 1000) {
            setError(`裁剪时长须在 1 ~ ${settings.maxDurationSeconds} 秒之间。`);
            return;
        }
        setVideoLoading("clipping");
        setBusy(true);
        setError("");
        try {
            const oldKey = sourceVideo.storageKey;
            const sourceBlob = await getOrDownloadSourceBlob(oldKey);
            const clippedLocal = await clipVideoBlobInBrowser(sourceBlob, startMs, endMs);
            const cover = await captureVideoFirstFrameJpeg(clippedLocal.blob);
            let coverStorageKey: string | undefined;
            if (cover) {
                const uploadedCover = await uploadServerMedia(
                    cover.blob,
                    { kind: "image", mimeType: "image/jpeg", width: cover.width, height: cover.height },
                    `video-clip-cover-${Date.now()}.jpg`,
                ).catch(() => null);
                coverStorageKey = uploadedCover?.storageKey;
            }
            const clipped = await uploadServerMedia(
                clippedLocal.blob,
                {
                    kind: "video",
                    mimeType: "video/mp4",
                    width: clippedLocal.width,
                    height: clippedLocal.height,
                    durationMs: clippedLocal.durationMs,
                    ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
                },
                `video-clip-${startMs}-${endMs}.mp4`,
            );
            // 缓存裁剪后的新片段并释放旧大原片内存。
            putSourceBlob(clipped.storageKey, clippedLocal.blob);
            if (oldKey !== clipped.storageKey) {
                evictSourceBlob(oldKey);
            }
            setSourceVideo({
                storageKey: clipped.storageKey,
                url: clipped.url,
                width: clipped.width,
                height: clipped.height,
                durationMs: clipped.durationMs,
            });
            recordRecentReferenceAsset({
                url: clipped.url,
                storageKey: clipped.storageKey,
                kind: "video",
                name: `裁剪片段_${startMs / 1000}-${endMs / 1000}s.mp4`,
                durationMs: clipped.durationMs,
            });
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setVideoLoading("");
            setBusy(false);
        }
    }

    async function handleReuseInput(prev: ViralCloneInput) {
        setBusy(true);
        setError("");
        try {
            const videoInfo = await getServerMediaInfo(prev.sourceVideoKey);
            const [chars, prods] = await Promise.all([
                Promise.all((prev.characterKeys || []).map(restorePhoto)),
                Promise.all((prev.productKeys || []).map(restorePhoto)),
            ]);
            setSourceVideo({
                storageKey: videoInfo.storageKey,
                url: videoInfo.url,
                width: videoInfo.width,
                height: videoInfo.height,
                durationMs: videoInfo.durationMs,
            });
            setCharacterPhotos(chars);
            setProductPhotos(prods);
            setTemplateKey(prev.templateKey);
            setAspectRatio(prev.aspectRatio);
            setResolution(prev.resolution);
            setImageModel(prev.imageModel);
            setImageQuality(prev.imageQuality || "medium");
            setImageResolution(prev.imageResolution || "2K");
            setVideoModel(prev.videoModel);
            setNotes(prev.notes);
            setAudioStrategy(prev.audioStrategy);
            setRoutePreference(
                prev.autoRoute
                    ? "auto"
                    : prev.cloneMode === "direct" || prev.cloneMode === "storyboard"
                        ? prev.cloneMode
                        : "auto",
            );
            setSegmentStrategy("auto");
            setPauseAtCheckpoints(prev.pauseAtCheckpoints);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function submitJob() {
        if (!ready || !inputPayload) return;
        setBusy(true);
        setError("");
        setBreakdownProgress("");
        if (pendingReq.current?.key !== quoteKey) {
            pendingReq.current = { key: quoteKey, id: crypto.randomUUID() };
        }
        try {
            let finalInput = inputPayload;
            if (inputPayload.cloneMode !== "direct" && settings) {
                const useFreshSegments = hasFreshAnalysis && effectiveSegments.length > 0;
                const prepared = await prepareViralCloneBreakdownInBrowser({
                    sourceVideoKey: inputPayload.sourceVideoKey,
                    maxDurationSeconds: settings.maxDurationSeconds,
                    maxShots: settings.maxShots,
                    maxShotDurationSeconds: billingPolicy.maxDurationSeconds,
                    minShotDurationSeconds: billingPolicy.minDurationSeconds,
                    packMode: billingPolicy.packMode,
                    // 直接依据本地模型能力判定是否裁剪 R2V 切片，避免报价防抖竞态漏切。
                    includeClips: billingPolicy.supportsReferenceToVideo,
                    precomputed: useFreshSegments ? localAnalysis : null,
                    segmentsOverride: useFreshSegments ? effectiveSegments : null,
                    onProgress: (msg) => setBreakdownProgress(msg),
                });
                finalInput = {
                    ...inputPayload,
                    sourceWidth: prepared.sourceWidth,
                    sourceHeight: prepared.sourceHeight,
                    sourceDurationMs: prepared.sourceDurationMs,
                    preparedShots: prepared.preparedShots,
                };
            }
            setBreakdownProgress("正在提交复刻任务…");
            const detail = await createViralCloneJob(pendingReq.current.id, finalInput);
            pendingReq.current = null;
            setSourceVideo(null);
            setLocalAnalysis(null);
            setLocalAnalysisKey("");
            setCharacterPhotos([]);
            setSelectedPersona(null);
            setProductPhotos([]);
            setSelectedProduct(null);
            setNotes("");
            await clearViralCloneDraft(userId, toolKey);
            await client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
            setDetailJobId(detail.jobId);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBreakdownProgress("");
            setBusy(false);
        }
    }

    return (
        <WorkPanels works={<CloneHistory toolKey={toolKey} onOpenDetail={setDetailJobId} />}>
            {loadError ? (
                <p role="alert" className="text-sm">{loadError.message}</p>
            ) : !settings ? (
                <p className="text-sm text-[var(--studio-muted)]">正在加载复刻配置…</p>
            ) : !settings.enabled ? (
                <p className="text-sm text-[var(--studio-muted)]">该复刻模式当前已下架</p>
            ) : (
                <>
                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
                        <TemplateGallery
                            templates={settings.templates.map((t) => ({
                                ...t,
                                coverUrl: resolveBuiltinTemplateCover(toolKey, t.key, t.coverUrl),
                            }))}
                            selected={effectiveTemplateKey}
                            onSelect={setTemplateKey}
                        />

                        {!webCodecsOk && (
                            <div role="alert" className="rounded-xl border border-[var(--studio-line-strong)] bg-[var(--studio-primary-soft)] p-3 text-xs text-[var(--studio-title)]">
                                当前浏览器不支持本地 WebCodecs 视频编码（多镜头合片与视频裁剪需在 HTTPS/localhost 下的桌面 Chrome 或 Edge 运行）。您仍可提交复刻并逐镜下载单镜视频。
                            </div>
                        )}

                        {/* 主操作区 1：上传原参考视频 */}
                        <section className="space-y-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="studio-title text-sm font-semibold">1. 上传原参考视频 *</h2>
                                <div className="flex items-center gap-2 text-xs text-[var(--studio-muted)]">
                                    {hasDraft && (
                                        <>
                                            <span className="rounded bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-[11px] text-[var(--studio-action)]">
                                                草稿已保存
                                            </span>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => void handleResetDraft()}
                                                className="flex cursor-pointer items-center gap-0.5 text-[11px]! text-[var(--studio-muted)]! hover:text-[var(--studio-action)]!"
                                            >
                                                <Trash2 size={11} />清空
                                            </button>
                                        </>
                                    )}
                                    <span>上限 {settings.maxDurationSeconds} 秒 · 最多 {settings.maxShots} 镜</span>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <Popover
                                    trigger="hover"
                                    placement="bottomLeft"
                                    mouseEnterDelay={0.1}
                                    mouseLeaveDelay={0.15}
                                    content={
                                        <RecentReferenceAssetPicker
                                            assets={recentReferenceAssets.filter((item) => item.kind === "video")}
                                            selectedUrls={sourceVideo ? [sourceVideo.url] : []}
                                            selectedStorageKeys={sourceVideo ? [sourceVideo.storageKey] : []}
                                            disabled={Boolean(videoLoading) || busy}
                                            onSelect={(asset) => void handleSelectRecentVideo(asset)}
                                        />
                                    }
                                >
                                    <label
                                        aria-busy={Boolean(videoLoading)}
                                        className={`flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs ${
                                            videoLoading || busy
                                                ? "cursor-wait border-[var(--studio-action)] bg-[var(--studio-primary-soft)] text-[var(--studio-action)]"
                                                : "cursor-pointer border-[var(--studio-line-strong)] hover:border-[var(--studio-action)]"
                                        }`}
                                    >
                                        {videoLoading ? (
                                            <Loader2 size={15} className="animate-spin text-[var(--studio-action)]" />
                                        ) : (
                                            <Video size={15} />
                                        )}
                                        <span>
                                            {videoLoading === "uploading"
                                                ? "正在上传视频…"
                                                : videoLoading === "clipping"
                                                    ? "正在裁剪视频…"
                                                    : videoLoading === "loading"
                                                        ? "正在读取视频…"
                                                        : sourceVideo
                                                            ? "更换原视频"
                                                            : "上传本地视频"}
                                        </span>
                                        <input
                                            type="file"
                                            disabled={Boolean(videoLoading) || busy}
                                            accept="video/mp4,video/quicktime,video/webm"
                                            className="sr-only"
                                            onChange={(e) => {
                                                const file = e.target.files?.[0];
                                                e.target.value = "";
                                                if (file) void handleVideoUpload(file);
                                            }}
                                        />
                                    </label>
                                </Popover>
                                <button
                                    type="button"
                                    disabled={Boolean(videoLoading) || busy}
                                    onClick={() => setPickerMode("video")}
                                    className="cursor-pointer rounded-lg bg-[var(--studio-surface-raised)] px-3 py-2 text-xs! disabled:opacity-50"
                                >
                                    从资产库选视频
                                </button>
                                {sourceVideo && !videoLoading && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSourceVideo(null);
                                            setLocalAnalysis(null);
                                            setLocalAnalysisKey("");
                                        }}
                                        className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs! text-[var(--studio-muted)]!"
                                    >
                                        <X size={13} />清除
                                    </button>
                                )}
                            </div>

                            {videoLoading && !sourceVideo && (
                                <div role="status" aria-live="polite" className="flex h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--studio-action)] bg-[var(--studio-surface)] p-4 text-center">
                                    <Loader2 size={24} className="animate-spin text-[var(--studio-action)]" />
                                    <span className="text-xs font-medium text-[var(--studio-title)]">
                                        {videoLoading === "loading" ? "正在加载资产库视频…" : "正在上传并解析视频信息…"}
                                    </span>
                                    {uploadingFileName && (
                                        <span className="max-w-full truncate text-[11px] text-[var(--studio-muted)]">{uploadingFileName}</span>
                                    )}
                                </div>
                            )}

                            {sourceVideo && (
                                <div className="space-y-2">
                                    <div className="relative overflow-hidden rounded-lg bg-[var(--studio-surface)]">
                                        <video src={sourceVideo.url} controls playsInline className="max-h-52 w-full rounded-lg object-contain" />
                                        {videoLoading && (
                                            <div role="status" aria-live="polite" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--studio-panel)]/80 backdrop-blur-[2px]">
                                                <Loader2 size={24} className="animate-spin text-[var(--studio-action)]" />
                                                <span className="text-xs font-medium text-[var(--studio-title)]">
                                                    {videoLoading === "clipping" ? "正在裁剪视频片段…" : "正在读取视频…"}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--studio-surface)] px-3 py-2 text-xs">
                                        <span className="text-[var(--studio-muted)]">
                                            {sourceVideo.width && sourceVideo.height ? `${sourceVideo.width}×${sourceVideo.height} · ` : ""}
                                            {sourceVideo.durationMs ? `时长 ${(sourceVideo.durationMs / 1000).toFixed(1)}s` : "已就绪"}
                                        </span>
                                        {analyzingLocal ? (
                                            <span className="inline-flex items-center gap-1 text-[var(--studio-action)]">
                                                <Loader2 size={12} className="animate-spin" />正在检测镜头切点…
                                            </span>
                                        ) : localAnalysisError ? (
                                            <span role="alert" className="text-[var(--studio-action)]">{localAnalysisError}</span>
                                        ) : (
                                            <span className="font-medium text-[var(--studio-action)]">
                                                {routeReason}
                                            </span>
                                        )}
                                    </div>
                                    {isMergedByPolicy && (
                                        <p className="rounded-lg bg-[var(--studio-primary-soft)] px-3 py-1.5 text-xs text-[var(--studio-action)]">
                                            {billingPolicy.packMode === "fixedBilling"
                                                ? `按条计费（单条 ${billingPolicy.minDurationSeconds}~${billingPolicy.maxDurationSeconds}s），已将 ${rawCutCount} 个转场智能合并为 ${effectiveSegments.length} 段省费（预计总时长约 ${estimatedTotalSeconds}s / 原片 ${sourceTotalSeconds}s）`
                                                : `已将 ${rawCutCount} 个转场中低于模型最小时长（${billingPolicy.minDurationSeconds}s）的短镜智能合并为 ${effectiveSegments.length} 段，预计总时长约 ${estimatedTotalSeconds}s（原片 ${sourceTotalSeconds}s）`}
                                        </p>
                                    )}
                                    {hasDurationInflation && paddedShortCount > 0 && (
                                        <p className="rounded-lg border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs text-[var(--studio-muted)]">
                                            {segmentStrategy === "cut"
                                                ? `当前「逐镜」保留了 ${paddedShortCount} 个低于 ${billingPolicy.minDurationSeconds}s 的短镜，预计生成总时长约 ${estimatedTotalSeconds}s（原片 ${sourceTotalSeconds}s）；可在高级设置切换为「智能防膨胀合并」降低成本。`
                                                : `受单段上限（${billingPolicy.maxDurationSeconds}s）限制，仍有 ${paddedShortCount} 个短镜无法继续合并，将按模型最小时长 ${billingPolicy.minDurationSeconds}s 计费（预计总时长约 ${estimatedTotalSeconds}s / 原片 ${sourceTotalSeconds}s）。`}
                                        </p>
                                    )}
                                    {!isDirectMode && hasFreshAnalysis && hasOversizedSegment && (
                                        <p className="rounded-lg border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs text-[var(--studio-muted)]">
                                            存在单段时长超出当前模型上限（{billingPolicy.maxDurationSeconds}s）的片段，建议裁剪原视频或切换更长时长的视频模型。
                                        </p>
                                    )}
                                    {overDurationLimit && (
                                        <div className="space-y-2 rounded-lg border border-[var(--studio-action)] bg-[var(--studio-primary-soft)] p-3 text-xs">
                                            <p className="font-medium text-[var(--studio-action)]">
                                                原视频超出上限（{settings.maxDurationSeconds} 秒），请先裁剪核心片段：
                                            </p>
                                            <div className="flex flex-wrap items-end gap-2">
                                                <label className="block">
                                                    <span className="text-[var(--studio-muted)]">开始(秒)</span>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        value={trimRange.startSec}
                                                        onChange={(e) => setTrimRange((r) => ({ ...r, startSec: Number(e.target.value) }))}
                                                        className="mt-1 block w-20 rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                                    />
                                                </label>
                                                <label className="block">
                                                    <span className="text-[var(--studio-muted)]">结束(秒)</span>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        value={trimRange.endSec}
                                                        onChange={(e) => setTrimRange((r) => ({ ...r, endSec: Number(e.target.value) }))}
                                                        className="mt-1 block w-20 rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                                    />
                                                </label>
                                                <button
                                                    type="button"
                                                    disabled={Boolean(videoLoading) || busy || !webCodecsOk}
                                                    onClick={() => void handleClipSourceVideo()}
                                                    className="flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--studio-action)] px-3 py-1.5 text-xs! text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                                >
                                                    {videoLoading === "clipping" ? <Loader2 size={13} className="animate-spin" /> : <Scissors size={13} />}
                                                    {videoLoading === "clipping" ? "裁剪中…" : "快捷裁剪"}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 主操作区 2：替换人物图 & 商品图 */}
                            <div className="border-t border-[var(--studio-line)] pt-3">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="studio-title text-sm font-semibold">2. 替换人物参考图（可选）</h3>
                                    {personasQuery.data && personasQuery.data.length > 0 && (
                                        <select
                                            aria-label="从我的角色档案选择"
                                            value={selectedPersona?.personaId || ""}
                                            onChange={(e) => {
                                                const found = personasQuery.data?.find((p) => p.personaId === e.target.value);
                                                if (found) void applyPersona(found);
                                                else setSelectedPersona(null);
                                            }}
                                            className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1 text-xs"
                                        >
                                            <option value="">从角色档案一键填入…</option>
                                            {personasQuery.data.map((p) => (
                                                <option key={p.personaId} value={p.personaId}>
                                                    {p.profile.name}（{p.profile.storageKeys.length}张）
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Popover
                                        trigger="hover"
                                        placement="topLeft"
                                        mouseEnterDelay={0.1}
                                        mouseLeaveDelay={0.15}
                                        content={
                                            <RecentReferenceAssetPicker
                                                assets={recentReferenceAssets.filter((item) => item.kind === "image")}
                                                selectedUrls={characterPhotos.map((p) => p.url)}
                                                selectedStorageKeys={characterPhotos.map((p) => p.storageKey)}
                                                disabled={busy || characterPhotos.length >= 3}
                                                onSelect={(asset) => void handleSelectRecentImage(asset, "character")}
                                            />
                                        }
                                    >
                                        <label className="flex size-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--studio-line-strong)] text-xs hover:border-[var(--studio-action)]">
                                            {uploadingImageTarget === "character" ? (
                                                <>
                                                    <Loader2 size={16} className="animate-spin text-[var(--studio-action)]" />
                                                    <span className="text-[11px] text-[var(--studio-action)]">上传中</span>
                                                </>
                                            ) : (
                                                <>
                                                    <ImagePlus size={16} />
                                                    <span className="text-[11px]">人物图</span>
                                                </>
                                            )}
                                            <input
                                                type="file"
                                                multiple
                                                disabled={busy}
                                                accept="image/png,image/jpeg,image/webp"
                                                className="sr-only"
                                                onChange={(e) => {
                                                    void handleImageUpload(Array.from(e.target.files || []), "character");
                                                    e.target.value = "";
                                                }}
                                            />
                                        </label>
                                    </Popover>
                                    <button
                                        type="button"
                                        disabled={characterPhotos.length >= 3 || busy}
                                        onClick={() => setPickerMode("character")}
                                        className="cursor-pointer rounded-lg bg-[var(--studio-surface-raised)] px-3 py-2 text-xs! disabled:opacity-40"
                                    >
                                        资产库选人
                                    </button>
                                    {characterPhotos.map((photo) => (
                                        <div key={photo.storageKey} className="relative">
                                            <img src={photo.url} alt="人物参考图" className="size-16 rounded-lg object-cover" />
                                            <button
                                                type="button"
                                                aria-label="移除人物图"
                                                onClick={() => {
                                                    setCharacterPhotos((prev) => prev.filter((p) => p !== photo));
                                                    setSelectedPersona(null);
                                                }}
                                                className="absolute -top-1 -right-1 cursor-pointer rounded-full bg-[var(--studio-panel)] p-0.5 shadow"
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="border-t border-[var(--studio-line)] pt-3">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="studio-title text-sm font-semibold">
                                        3. 替换商品参考图（可选{productPhotos.length ? ` · 已选 ${productPhotos.length} 张` : ""}）
                                    </h3>
                                    {productsQuery.data && productsQuery.data.length > 0 && (
                                        <select
                                            aria-label="从电商我的商品选择"
                                            value={selectedProduct?.productId || ""}
                                            onChange={(e) => {
                                                const found = productsQuery.data?.find((p) => p.productId === e.target.value);
                                                if (found) void applyProduct(found);
                                                else setSelectedProduct(null);
                                            }}
                                            className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1 text-xs"
                                        >
                                            <option value="">联动电商「我的商品」一键填入…</option>
                                            {productsQuery.data.map((p) => (
                                                <option key={p.productId} value={p.productId}>
                                                    {p.profile.details.name || "未命名商品"}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Popover
                                        trigger="hover"
                                        placement="topLeft"
                                        mouseEnterDelay={0.1}
                                        mouseLeaveDelay={0.15}
                                        content={
                                            <RecentReferenceAssetPicker
                                                assets={recentReferenceAssets.filter((item) => item.kind === "image")}
                                                selectedUrls={productPhotos.map((p) => p.url)}
                                                selectedStorageKeys={productPhotos.map((p) => p.storageKey)}
                                                disabled={busy || productPhotos.length >= 3}
                                                onSelect={(asset) => void handleSelectRecentImage(asset, "product")}
                                            />
                                        }
                                    >
                                        <label className="flex size-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--studio-line-strong)] text-xs hover:border-[var(--studio-action)]">
                                            {uploadingImageTarget === "product" ? (
                                                <>
                                                    <Loader2 size={16} className="animate-spin text-[var(--studio-action)]" />
                                                    <span className="text-[11px] text-[var(--studio-action)]">上传中</span>
                                                </>
                                            ) : (
                                                <>
                                                    <ImagePlus size={16} />
                                                    <span className="text-[11px]">商品图</span>
                                                </>
                                            )}
                                            <input
                                                type="file"
                                                multiple
                                                disabled={busy}
                                                accept="image/png,image/jpeg,image/webp"
                                                className="sr-only"
                                                onChange={(e) => {
                                                    void handleImageUpload(Array.from(e.target.files || []), "product");
                                                    e.target.value = "";
                                                }}
                                            />
                                        </label>
                                    </Popover>
                                    <button
                                        type="button"
                                        disabled={productPhotos.length >= 3 || busy}
                                        onClick={() => setPickerMode("product")}
                                        className="cursor-pointer rounded-lg bg-[var(--studio-surface-raised)] px-3 py-2 text-xs! disabled:opacity-40"
                                    >
                                        资产库选商品
                                    </button>
                                    {productPhotos.map((photo) => (
                                        <div key={photo.storageKey} className="relative">
                                            <img src={photo.url} alt="商品参考图" className="size-16 rounded-lg object-cover" />
                                            <button
                                                type="button"
                                                aria-label="移除商品图"
                                                onClick={() => {
                                                    setProductPhotos((prev) => prev.filter((p) => p !== photo));
                                                    setSelectedProduct(null);
                                                }}
                                                className="absolute -top-1 -right-1 cursor-pointer rounded-full bg-[var(--studio-panel)] p-0.5 shadow"
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </section>
                    </div>

                    {/* 底部极简 Composer：补充说明 + 折叠高级设置 + 一键提交 */}
                    <div className="workbench-composer">
                        <div className="workbench-inputs space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs text-[var(--studio-muted)]">
                                <span>4. 补充改动要求（可选，输入 @ 引用素材）</span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span>共 {notes.length} 字</span>
                                    <PromptExpandButton
                                        title="补充创作要求"
                                        value={notes}
                                        maxLength={2000}
                                        placeholder="描述需要替换或保留的细节、商品卖点、风格等（可选）…"
                                        onChange={setNotes}
                                    />
                                </span>
                            </div>

                            <div className="min-h-[48px] max-h-[120px] overflow-y-auto py-1">
                                <ReferencePromptInput
                                    value={notes}
                                    images={promptReferences}
                                    placeholder={
                                        promptReferences.length > 0
                                            ? "描述替换要求或动作细节，输入 @ 可引用上方视频与图片…"
                                            : "描述需要重点保留或调整的动作细节、商品卖点等（可选）…"
                                    }
                                    onChange={(nextValue) => setNotes(nextValue.slice(0, 2000))}
                                    onPaste={() => undefined}
                                />
                            </div>

                            {/* 折叠高级设置区（默认收起，保持主流程极简） */}
                            <details className="group rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2">
                                <summary className="flex! cursor-pointer list-none! items-center justify-between gap-2 text-xs font-medium text-[var(--studio-title)] [&::-webkit-details-marker]:hidden">
                                    <span>高级设置（路由：{isDirectMode ? "直出复刻" : "首帧精控"} · 音频：{AUDIO_STRATEGY_OPTIONS.find((o) => o.value === audioStrategy)?.label}）</span>
                                    <ChevronDown size={14} className="shrink-0 text-[var(--studio-muted)] transition-transform group-open:rotate-180" />
                                </summary>
                                <div className="mt-3 space-y-2.5 border-t border-[var(--studio-line)] pt-2.5">
                                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="复刻路由模式">
                                        {ROUTE_PREFERENCE_OPTIONS.map((opt) => (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                title={opt.hint}
                                                aria-pressed={routePreference === opt.value}
                                                onClick={() => setRoutePreference(opt.value)}
                                                className="cursor-pointer rounded-md py-1 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="音频策略">
                                        {AUDIO_STRATEGY_OPTIONS.map((opt) => (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                title={opt.hint}
                                                aria-pressed={audioStrategy === opt.value}
                                                onClick={() => setAudioStrategy(opt.value)}
                                                className="cursor-pointer rounded-md py-1 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                    {!isDirectMode && (
                                        <div className="space-y-1.5">
                                            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--studio-muted)]">
                                                <span>分段策略</span>
                                                <span>
                                                    {BILLING_UNIT_LABELS[billingPolicy.billingUnit] || "计费待同步"} · 单段 {billingPolicy.minDurationSeconds}~{billingPolicy.maxDurationSeconds}s
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="分段策略">
                                                {SEGMENT_STRATEGY_OPTIONS.map((opt) => (
                                                    <button
                                                        key={opt.value}
                                                        type="button"
                                                        title={opt.hint}
                                                        aria-pressed={segmentStrategy === opt.value}
                                                        onClick={() => setSegmentStrategy(opt.value)}
                                                        className="cursor-pointer rounded-md py-1 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    {!isDirectMode && (
                                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--studio-title)]">
                                            <input
                                                type="checkbox"
                                                checked={pauseAtCheckpoints}
                                                onChange={(e) => setPauseAtCheckpoints(e.target.checked)}
                                            />
                                            <span>关键节点暂停确认（脚本 / 锚点 / 首帧图可修改重抽）</span>
                                        </label>
                                    )}
                                    <div className="space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="w-8 shrink-0 text-[11px] font-medium text-[var(--studio-muted)]">视频</span>
                                            <ModelPicker
                                                config={config}
                                                capability="video"
                                                modelOptions={videoModels}
                                                showChannel={false}
                                                value={videoModels.includes(effectiveVideoModel) ? effectiveVideoModel : ""}
                                                placeholder="选择视频模型"
                                                onChange={(nextModel) => {
                                                    setVideoModel(nextModel);
                                                    const nextMode: VideoGenerationMode = resolveVideoModelBillingPolicy(
                                                        config,
                                                        nextModel,
                                                        segmentStrategy,
                                                    ).preferredMode;
                                                    const patch = reconcileVideoSettingsForModel(
                                                        { ...config, vquality: resolution as VideoResolution },
                                                        nextModel,
                                                        nextMode,
                                                    );
                                                    if (patch.vquality) setResolution(patch.vquality);
                                                }}
                                                className="creation-composer-model-picker min-w-0 max-w-52"
                                            />
                                            <Tooltip title={`${videoSizeLabel(aspectRatio)} · ${videoResolutionLabel(resolution)}`}>
                                                <Button
                                                    size="small"
                                                    className="creation-composer-action min-w-0"
                                                    aria-label={`视频设置，${videoSizeLabel(aspectRatio)} · ${videoResolutionLabel(resolution)}`}
                                                    icon={<SettingsRatioGlyph ratio={aspectRatio === "auto" ? "16:9" : aspectRatio} />}
                                                    onClick={() => setVideoSettingsOpen(true)}
                                                >
                                                    <span className="creation-composer-action-label">
                                                        {videoSizeLabel(aspectRatio)} · {videoResolutionLabel(resolution)}
                                                    </span>
                                                </Button>
                                            </Tooltip>
                                        </div>
                                        {!isDirectMode && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="w-8 shrink-0 text-[11px] font-medium text-[var(--studio-muted)]">首帧</span>
                                                <ModelPicker
                                                    config={config}
                                                    capability="image"
                                                    modelOptions={imageModels}
                                                    showChannel={false}
                                                    value={imageModels.includes(effectiveImageModel) ? effectiveImageModel : ""}
                                                    placeholder="选择生图模型"
                                                    onChange={(nextModel) => {
                                                        setImageModel(nextModel);
                                                        const nextResolution = reconcileImageResolutionForModel(config, nextModel, imageResolution);
                                                        if (nextResolution) setImageResolution(nextResolution);
                                                    }}
                                                    className="creation-composer-model-picker min-w-0 max-w-52"
                                                />
                                                <EcommerceImageSettings
                                                    title="首帧图设置"
                                                    model={effectiveImageModel}
                                                    value={{ quality: imageQuality, resolution: imageResolution }}
                                                    onChange={(patch) => {
                                                        if (patch.quality) setImageQuality(patch.quality);
                                                        if (patch.resolution) setImageResolution(patch.resolution);
                                                    }}
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </details>

                            {!isDirectMode && !imageModels.length && (
                                <p className="text-xs">当前空间暂无支持图生图的首帧生图模型，请联系管理员配置。</p>
                            )}
                            {quote.error && <p role="alert" className="text-xs">{quote.error.message}</p>}
                            {quote.data && (
                                <p className="text-xs text-[var(--studio-muted)]">
                                    {isDirectMode
                                        ? "直出复刻（1 镜整段直发 · 全能参考）"
                                        : isMergedByPolicy
                                            ? `首帧精控 · 智能合并 ${quote.data.estimatedShots} 段（原 ${rawCutCount} 镜） · 优先轨：${quote.data.videoMode === "reference-to-video" ? "全能参考" : "首帧图生视频"}`
                                            : `首帧精控 · 真实切分 ${quote.data.estimatedShots} 镜 · 优先轨：${quote.data.videoMode === "reference-to-video" ? "全能参考" : "首帧图生视频"}`}
                                    {!isDirectMode && estimatedTotalSeconds > 0
                                        ? ` · 预计总时长约 ${estimatedTotalSeconds}s`
                                        : ""}
                                    {quote.data.analysisTokenBilled
                                        ? ` · 首帧与视频参考约 ${quote.data.totalCredits} 积分（拆解按 Token 另计）`
                                        : ` · 参考总积分约 ${quote.data.totalCredits}`}
                                </p>
                            )}
                            {error && error !== quote.error?.message && <p role="alert" className="text-xs">{error}</p>}
                            {breakdownProgress && (
                                <div role="status" aria-live="polite" className="flex items-center gap-2 rounded-lg bg-[var(--studio-primary-soft)] px-3 py-1.5 text-xs text-[var(--studio-action)]">
                                    <Loader2 size={13} className="animate-spin shrink-0" />
                                    <span className="truncate">{breakdownProgress}</span>
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            disabled={!ready || busy}
                            onClick={() => void submitJob()}
                            className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--studio-action)] p-3 font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                        >
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                            {busy ? (breakdownProgress ? "拆解处理中…" : "提交中…") : "开始一键复刻"}
                            {quote.data
                                ? quote.data.analysisTokenBilled
                                    ? ` · 约 ${quote.data.totalCredits} 积分 + 拆解按量`
                                    : ` · 约 ${quote.data.totalCredits} 积分`
                                : ""}
                        </button>
                        <p className="text-xs leading-4 text-[var(--studio-muted)]">
                            按拆解分析、首帧图、视频生成实际步骤分步扣费；失败步骤自动退费，已完成镜头支持保留续跑不重复扣费。
                        </p>
                    </div>
                </>
            )}

            {pickerMode && (
                <AssetPickerModal
                    open
                    defaultTab={pickerMode === "video" ? "video" : "image"}
                    onClose={() => setPickerMode(null)}
                    onInsert={async (asset) => {
                        const mode = pickerMode;
                        setPickerMode(null);
                        setError("");
                        if (mode === "video") {
                            if (asset.kind !== "video") return setError("请选择视频素材。");
                            setVideoLoading("loading");
                            setUploadingFileName(asset.title || "");
                            setBusy(true);
                            try {
                                if (asset.storageKey) {
                                    const info = await getServerMediaInfo(asset.storageKey);
                                    setSourceVideo({
                                        storageKey: info.storageKey,
                                        url: info.url,
                                        width: info.width,
                                        height: info.height,
                                        durationMs: info.durationMs,
                                    });
                                } else {
                                    const uploaded = await uploadMediaFile(asset.url, "video");
                                    setSourceVideo({
                                        storageKey: uploaded.storageKey,
                                        url: uploaded.url,
                                        width: uploaded.width,
                                        height: uploaded.height,
                                        durationMs: uploaded.durationMs,
                                    });
                                }
                            } catch (reason) {
                                setError((reason as Error).message);
                            } finally {
                                setVideoLoading("");
                                setUploadingFileName("");
                                setBusy(false);
                            }
                            return;
                        }
                        if (asset.kind !== "image") return setError("请选择图片素材。");
                        const target = mode === "character" ? characterPhotos : productPhotos;
                        if (target.length >= 3) return setError("最多选择 3 张参考图。");
                        if (asset.storageKey && target.some((p) => p.storageKey === asset.storageKey)) {
                            return setError("请勿重复选择同一张图片。");
                        }
                        setUploadingImageTarget(mode);
                        setBusy(true);
                        try {
                            const photo = await reuseOrUploadImage(asset);
                            if (mode === "character") setCharacterPhotos((prev) => [...prev, photo]);
                            else setProductPhotos((prev) => [...prev, photo]);
                        } catch (reason) {
                            setError((reason as Error).message);
                        } finally {
                            setUploadingImageTarget("");
                            setBusy(false);
                        }
                    }}
                />
            )}

            {videoSettingsOpen && (() => {
                const videoPanelBaseConfig = {
                    ...config,
                    model: effectiveVideoModel,
                    videoModel: effectiveVideoModel,
                    videoGenerationMode: (videoSupportsReference ? "reference-to-video" : "image-to-video") as VideoGenerationMode,
                    vquality: resolution as VideoResolution,
                };
                return (
                    <CreationSettingsModal open title="视频设置" onClose={() => setVideoSettingsOpen(false)}>
                        <VideoSettingsPanel
                            theme={theme}
                            showTitle={false}
                            showGenerationMode={false}
                            followsFirstFrame={false}
                            showDuration={false}
                            showAudio={false}
                            className="space-y-4 px-0 py-0"
                            config={{
                                ...videoPanelBaseConfig,
                                size: sizeFromAspectRatio(
                                    videoPanelBaseConfig,
                                    aspectRatio === "auto" ? "adaptive" : aspectRatio,
                                ),
                            }}
                            onConfigChange={(key, next) => {
                                if (key === "size") {
                                    const label = videoSizeLabel(next);
                                    const mapped = label === "Auto" ? "auto" : label;
                                    if (VALID_ASPECT_RATIOS.has(mapped)) {
                                        setAspectRatio(mapped as ViralCloneInput["aspectRatio"]);
                                    }
                                } else if (key === "vquality") {
                                    setResolution(next.toLowerCase());
                                }
                            }}
                        />
                    </CreationSettingsModal>
                );
            })()}

            {detailJobId && (
                <CloneDetailDrawer
                    jobId={detailJobId}
                    onClose={() => setDetailJobId(null)}
                    onReuse={(prev) => void handleReuseInput(prev)}
                />
            )}
        </WorkPanels>
    );
}
