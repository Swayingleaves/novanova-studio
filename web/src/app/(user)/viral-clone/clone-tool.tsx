"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Popover, Tooltip } from "antd";
import {
    ImagePlus,
    Loader2,
    PackageOpen,
    Scissors,
    Sparkles,
    Trash2,
    Video,
    X,
} from "lucide-react";
import { useRouter } from "@/shared/lib/team-navigation";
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
import { clipVideoBlobInBrowser, captureVideoFirstFrameJpeg } from "@/features/media/browser-media";
import { prepareViralCloneBreakdownInBrowser } from "@/features/viral-clone/segment-video";
import { downloadServerMedia, getServerMediaInfo, uploadServerMedia } from "@/services/api/server-media";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { useEffectiveConfig, type VideoGenerationMode, type VideoResolution } from "@/features/settings/stores/use-config-store";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { listProducts, type Photo, type Product } from "@/services/api/ecommerce";
import { productsKey, restorePhoto } from "../ecommerce/product-library";
import {
    AUDIO_STRATEGY_OPTIONS,
    CLONE_MODE_OPTIONS,
    DEFAULT_MAX_SHOT_DURATION_SECONDS,
    MAX_SHOT_DURATION_OPTIONS,
    defaultCloneModeForTool,
    resolveBuiltinTemplateCover,
    type AudioStrategy,
    type CloneMode,
    type ViralCloneKey,
} from "@/features/viral-clone/modes";
import {
    buildMultiShotTransferDraft,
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

export function CloneTool({ toolKey }: { toolKey: ViralCloneKey }) {
    const router = useRouter();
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
    const [cloneMode, setCloneMode] = useState<CloneMode>(() => defaultCloneModeForTool(toolKey));
    const [maxShotDurationSeconds, setMaxShotDurationSeconds] = useState<number>(DEFAULT_MAX_SHOT_DURATION_SECONDS);
    const [pauseAtCheckpoints, setPauseAtCheckpoints] = useState(false);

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

    const effectiveTemplateKey = templateKey || settings?.templates[0]?.key || "";
    const effectiveImageModel = imageModel || settings?.defaultImageModel || config.defaultImageModel || imageModels[0] || "";
    const effectiveVideoModel = videoModel || settings?.defaultVideoModel || config.defaultVideoModel || videoModels[0] || "";
    const videoSupportsReference = useMemo(() => {
        if (!effectiveVideoModel) return false;
        const caps = config.modelCapabilities.find((item) => item.model === effectiveVideoModel)?.capabilities || [];
        return caps.includes("reference-to-video");
    }, [config.modelCapabilities, effectiveVideoModel]);
    const effectiveCloneMode: CloneMode = cloneMode === "direct" && videoSupportsReference ? "direct" : "storyboard";
    const isDirectMode = effectiveCloneMode === "direct";

    // 与服务端传参顺序保持完全一致：原参考视频（视频1）、替换人物图 + 替换商品图（图片1/图片2...）。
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
        if (!sourceVideo?.durationMs || !settings) return;
        if (skipNextTrimReset.current) {
            skipNextTrimReset.current = false;
            return;
        }
        const totalSec = Math.ceil(sourceVideo.durationMs / 1000);
        setTrimRange({ startSec: 0, endSec: Math.min(totalSec, settings.maxDurationSeconds) });
    }, [sourceVideo?.storageKey, sourceVideo?.durationMs, settings?.maxDurationSeconds]);

    // 从 localforage 恢复未提交的复刻草稿。
    useEffect(() => {
        let active = true;
        setDraftHydrated(false);
        async function hydrateDraft() {
            try {
                const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
                const urlSourceVideoKey = params?.get("sourceVideo")?.trim() || "";
                const draft = await loadViralCloneDraft(userId, toolKey);
                if (!active) return;
                if (!draft && !urlSourceVideoKey) return;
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
                    if (draft.cloneMode === "direct" || draft.cloneMode === "storyboard") setCloneMode(draft.cloneMode);
                    if (draft.maxShotDurationSeconds) setMaxShotDurationSeconds(draft.maxShotDurationSeconds);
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
                    const nextUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ""}${window.location.hash}`;
                    window.history.replaceState(null, "", nextUrl);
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

    // 草稿就绪后自动防抖持久化到 localforage。
    const currentDraft: ViralCloneDraft = useMemo(
        () => ({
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
            maxShotDurationSeconds,
            cloneMode,
            updatedAt: 0,
        }),
        [
            aspectRatio,
            audioStrategy,
            characterPhotos,
            cloneMode,
            imageModel,
            imageQuality,
            imageResolution,
            maxShotDurationSeconds,
            notes,
            pauseAtCheckpoints,
            productPhotos,
            resolution,
            selectedPersona,
            selectedProduct,
            sourceVideo?.storageKey,
            templateKey,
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

    /** 将当前视频与素材写入多镜头复刻草稿，并通过 URL 参数触发跨模式恢复。 */
    async function handleSwitchToMultiShot() {
        if (!sourceVideo?.storageKey) return;
        try {
            const existing = await loadViralCloneDraft(userId, "multiShot");
            const transferred = buildMultiShotTransferDraft(currentDraft, existing);
            await saveViralCloneDraft(userId, "multiShot", transferred);
        } catch {
            // 本地草稿写入失败时仍通过 URL 携带原视频参数完成跳转。
        }
        router.push(
            `/viral-clone/tools/multiShot?sourceVideo=${encodeURIComponent(sourceVideo.storageKey)}&t=${Date.now()}`,
        );
    }

    // 支持从角色档案页或电商商品页通过 URL 查询参数快速预填。
    useEffect(() => {
        if (!draftHydrated) return;
        const params = new URLSearchParams(window.location.search);
        const personaId = params.get("persona");
        const productId = params.get("product");
        if (personaId && personasQuery.data) {
            const found = personasQuery.data.find((p) => p.personaId === personaId);
            if (found) void applyPersona(found);
        }
        if (productId && productsQuery.data) {
            const found = productsQuery.data.find((p) => p.productId === productId);
            if (found) void applyProduct(found);
        }
    }, [draftHydrated, personasQuery.data, productsQuery.data]);

    const overDurationLimit = Boolean(
        sourceVideo?.durationMs &&
            settings &&
            sourceVideo.durationMs > (settings.maxDurationSeconds + 1) * 1000,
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
            maxShotDurationSeconds,
            cloneMode: effectiveCloneMode,
        };
    }, [
        aspectRatio,
        audioStrategy,
        characterPhotos,
        effectiveCloneMode,
        effectiveImageModel,
        effectiveTemplateKey,
        effectiveVideoModel,
        imageQuality,
        imageResolution,
        isDirectMode,
        maxShotDurationSeconds,
        notes,
        pauseAtCheckpoints,
        productPhotos,
        resolution,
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
          })
        : "";
    const [stableQuoteKey, setStableQuoteKey] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setStableQuoteKey(quoteKey), 300);
        return () => clearTimeout(timer);
    }, [quoteKey]);

    const ready = Boolean(
        settings?.enabled &&
            inputPayload &&
            !overDurationLimit &&
            (isDirectMode || imageModels.includes(effectiveImageModel)) &&
            videoModels.includes(effectiveVideoModel),
    );

    const quote = useQuery({
        queryKey: ["viralCloneQuote", stableQuoteKey],
        queryFn: () => quoteViralCloneJob(inputPayload!),
        enabled: ready && !busy && stableQuoteKey === quoteKey && Boolean(inputPayload),
        // 切换模型/分辨率/拆解上限时保留上一次报价，避免底部提示高度来回塌陷导致上方滚动区闪动。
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
                : await reuseOrUploadImage({
                      dataUrl: asset.url,
                      mimeType: "image/png",
                  });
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
        setSourceVideo(null);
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
            const sourceBlob = await downloadServerMedia(sourceVideo.storageKey);
            if (!sourceBlob || sourceBlob.size === 0) {
                throw new Error("下载源视频失败，无法裁剪");
            }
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
            setCloneMode(prev.cloneMode === "direct" || prev.cloneMode === "storyboard" ? prev.cloneMode : defaultCloneModeForTool(toolKey));
            setMaxShotDurationSeconds(prev.maxShotDurationSeconds ?? DEFAULT_MAX_SHOT_DURATION_SECONDS);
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
        if (pendingReq.current?.key !== quoteKey) {
            pendingReq.current = { key: quoteKey, id: crypto.randomUUID() };
        }
        try {
            let finalInput = inputPayload;
            if (inputPayload.cloneMode !== "direct" && settings) {
                const prepared = await prepareViralCloneBreakdownInBrowser({
                    sourceVideoKey: inputPayload.sourceVideoKey,
                    maxDurationSeconds: settings.maxDurationSeconds,
                    maxShots: settings.maxShots,
                    maxShotDurationSeconds: inputPayload.maxShotDurationSeconds ?? DEFAULT_MAX_SHOT_DURATION_SECONDS,
                    includeClips: quote.data?.videoMode === "reference-to-video",
                });
                finalInput = {
                    ...inputPayload,
                    sourceWidth: prepared.sourceWidth,
                    sourceHeight: prepared.sourceHeight,
                    sourceDurationMs: prepared.sourceDurationMs,
                    preparedShots: prepared.preparedShots,
                };
            }
            const detail = await createViralCloneJob(pendingReq.current.id, finalInput);
            pendingReq.current = null;
            setSourceVideo(null);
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
            setBusy(false);
        }
    }

    const selectedTemplate = settings?.templates.find((t) => t.key === effectiveTemplateKey);

    return (
        <WorkPanels
            works={<CloneHistory toolKey={toolKey} onOpenDetail={setDetailJobId} />}
        >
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

                        {/* 原参考视频与主体替换输入区 */}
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
                                    <span>
                                        上限 {settings.maxDurationSeconds} 秒 · {settings.maxShots > 1 ? `最多 ${settings.maxShots} 镜` : "单镜"}
                                    </span>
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
                                        onClick={() => setSourceVideo(null)}
                                        className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs! text-[var(--studio-muted)]!"
                                    >
                                        <X size={13} />清除
                                    </button>
                                )}
                            </div>
                            {videoLoading && !sourceVideo && (
                                <div
                                    role="status"
                                    aria-live="polite"
                                    className="flex h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--studio-action)] bg-[var(--studio-surface)] p-4 text-center"
                                >
                                    <Loader2 size={24} className="animate-spin text-[var(--studio-action)]" />
                                    <span className="text-xs font-medium text-[var(--studio-title)]">
                                        {videoLoading === "loading" ? "正在加载资产库视频…" : "正在上传并解析视频信息…"}
                                    </span>
                                    {uploadingFileName && (
                                        <span className="max-w-full truncate text-[11px] text-[var(--studio-muted)]">
                                            {uploadingFileName}
                                        </span>
                                    )}
                                </div>
                            )}
                            {sourceVideo && (
                                <div className="space-y-2">
                                    <div className="relative overflow-hidden rounded-lg bg-[var(--studio-surface)]">
                                        <video
                                            src={sourceVideo.url}
                                            controls
                                            playsInline
                                            className="max-h-52 w-full rounded-lg object-contain"
                                        />
                                        {videoLoading && (
                                            <div
                                                role="status"
                                                aria-live="polite"
                                                className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--studio-panel)]/80 backdrop-blur-[2px]"
                                            >
                                                <Loader2 size={24} className="animate-spin text-[var(--studio-action)]" />
                                                <span className="text-xs font-medium text-[var(--studio-title)]">
                                                    {videoLoading === "clipping"
                                                        ? "正在裁剪视频片段…"
                                                        : videoLoading === "loading"
                                                            ? "正在读取新视频…"
                                                            : "正在上传替换视频…"}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--studio-muted)]">
                                        {sourceVideo.width && sourceVideo.height ? `${sourceVideo.width}×${sourceVideo.height} · ` : ""}
                                        {sourceVideo.durationMs ? `时长 ${(sourceVideo.durationMs / 1000).toFixed(1)} 秒` : "已就绪"}
                                    </p>
                                    {overDurationLimit && (
                                        <div className="space-y-2 rounded-lg border border-[var(--studio-action)] bg-[var(--studio-primary-soft)] p-3 text-xs">
                                            <p className="font-medium text-[var(--studio-action)]">
                                                原视频超出当前模式上限（{settings.maxDurationSeconds} 秒），请截取核心片段或切换「多镜头全片复刻」。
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
                                                    disabled={Boolean(videoLoading) || busy}
                                                    onClick={() => void handleClipSourceVideo()}
                                                    className="flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--studio-action)] px-3 py-1.5 text-xs! text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                                >
                                                    {videoLoading === "clipping" ? (
                                                        <Loader2 size={13} className="animate-spin" />
                                                    ) : (
                                                        <Scissors size={13} />
                                                    )}
                                                    {videoLoading === "clipping" ? "裁剪中…" : "快捷裁剪"}
                                                </button>
                                                {toolKey !== "multiShot" && (
                                                    <button
                                                        type="button"
                                                        disabled={Boolean(videoLoading) || busy}
                                                        onClick={() => void handleSwitchToMultiShot()}
                                                        className="cursor-pointer rounded-lg border border-[var(--studio-action)] px-2.5 py-1.5 text-xs! text-[var(--studio-action)]! disabled:opacity-50"
                                                    >
                                                        切换多镜头复刻
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 替换人物图（可选） */}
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
                                            <option value="">从我的角色档案一键填入…</option>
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

                            {/* 替换商品图（带货模式默认展开，其他模式折叠） */}
                            <details open={toolKey === "productPromo"} className="border-t border-[var(--studio-line)] pt-2">
                                <summary className="flex cursor-pointer items-center justify-between text-xs font-medium text-[var(--studio-title)]">
                                    <span className="flex items-center gap-1.5">
                                        <PackageOpen size={14} />替换商品参考图（可选{productPhotos.length ? ` · 已选 ${productPhotos.length} 张` : ""}）
                                    </span>
                                </summary>
                                <div className="mt-2.5 space-y-2">
                                    {productsQuery.data && productsQuery.data.length > 0 && (
                                        <select
                                            aria-label="从电商我的商品选择"
                                            value={selectedProduct?.productId || ""}
                                            onChange={(e) => {
                                                const found = productsQuery.data?.find((p) => p.productId === e.target.value);
                                                if (found) void applyProduct(found);
                                                else setSelectedProduct(null);
                                            }}
                                            className="w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-xs"
                                        >
                                            <option value="">联动电商「我的商品」一键填入…</option>
                                            {productsQuery.data.map((p) => (
                                                <option key={p.productId} value={p.productId}>
                                                    {p.profile.details.name || "未命名商品"}
                                                </option>
                                            ))}
                                        </select>
                                    )}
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
                            </details>
                        </section>
                    </div>

                    {/* 底部 Composer：补充要求、音频策略、关键节点暂停开关与模型报价 */}
                    <div className="workbench-composer">
                        <div className="workbench-inputs space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                {selectedTemplate && (
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--studio-primary-soft)] px-2.5 py-1 text-xs text-[var(--studio-action)]">
                                        模板 · {selectedTemplate.name}
                                    </span>
                                )}
                                <div
                                    className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--studio-surface-raised)] p-0.5"
                                    role="group"
                                    aria-label="复刻生成模式"
                                >
                                    {CLONE_MODE_OPTIONS.map((opt) => {
                                        const disabled = opt.value === "direct" && !videoSupportsReference;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                disabled={disabled}
                                                title={
                                                    disabled
                                                        ? "当前所选视频模型不支持全能参考，无法使用直出复刻"
                                                        : opt.hint
                                                }
                                                aria-pressed={effectiveCloneMode === opt.value}
                                                onClick={() => setCloneMode(opt.value)}
                                                className="cursor-pointer rounded-md px-2.5 py-1 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]! disabled:cursor-not-allowed disabled:opacity-45"
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                                {!isDirectMode && (
                                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--studio-title)]">
                                        <input
                                            type="checkbox"
                                            checked={pauseAtCheckpoints}
                                            onChange={(e) => setPauseAtCheckpoints(e.target.checked)}
                                        />
                                        <span>关键节点暂停确认（脚本 / 首帧图可修改重抽）</span>
                                    </label>
                                )}
                                <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                    <span>共 {notes.length} 字</span>
                                    <PromptExpandButton
                                        title="补充创作要求"
                                        value={notes}
                                        maxLength={2000}
                                        placeholder={
                                            toolKey === "talkingHead"
                                                ? "输入改写后的口播台词、语速情绪或穿搭场景要求（可选）…"
                                                : "描述需要重点保留或调整的动作细节、商品卖点、口播台词等（可选）…"
                                        }
                                        onChange={setNotes}
                                    />
                                </span>
                            </div>

                            <div className="min-h-[56px] max-h-[140px] overflow-y-auto py-1">
                                <ReferencePromptInput
                                    value={notes}
                                    images={promptReferences}
                                    placeholder={
                                        promptReferences.length > 0
                                            ? toolKey === "talkingHead"
                                                ? "输入改写后的口播台词或要求，输入 @ 可引用上方视频与图片…"
                                                : "描述替换要求或动作细节，输入 @ 可引用上方视频与图片…"
                                            : toolKey === "talkingHead"
                                                ? "输入改写后的口播台词、语速情绪或穿搭场景要求（可选）…"
                                                : "描述需要重点保留或调整的动作细节、商品卖点、口播台词等（可选）…"
                                    }
                                    onChange={(nextValue) => setNotes(nextValue.slice(0, 2000))}
                                    onPaste={() => undefined}
                                />
                            </div>

                            {/* 音频策略分段 */}
                            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="音频策略">
                                {AUDIO_STRATEGY_OPTIONS.map((opt) => (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        title={opt.hint}
                                        aria-pressed={audioStrategy === opt.value}
                                        onClick={() => setAudioStrategy(opt.value)}
                                        className="cursor-pointer rounded-md py-1.5 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>

                            {/* 单镜拆解时长上限（首帧精控的多镜头模式可调） */}
                            {!isDirectMode && settings.maxShots > 1 && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="shrink-0 text-[11px] font-medium text-[var(--studio-muted)]">
                                        单镜拆解上限
                                    </span>
                                    <div
                                        className="grid flex-1 grid-cols-5 gap-1 rounded-lg bg-[var(--studio-surface-raised)] p-1"
                                        role="group"
                                        aria-label="单镜拆解时长上限"
                                    >
                                        {MAX_SHOT_DURATION_OPTIONS.map((sec) => (
                                            <button
                                                key={sec}
                                                type="button"
                                                aria-pressed={maxShotDurationSeconds === sec}
                                                onClick={() => setMaxShotDurationSeconds(sec)}
                                                className="cursor-pointer rounded-md py-1 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                            >
                                                {sec}s
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* 视频与首帧图模型配置（对齐图片页/视频页统一风格） */}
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
                                            const caps =
                                                config.modelCapabilities.find((item) => item.model === nextModel)?.capabilities || [];
                                            const nextMode: VideoGenerationMode = caps.includes("reference-to-video")
                                                ? "reference-to-video"
                                                : "image-to-video";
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
                                                if (nextResolution) {
                                                    setImageResolution(nextResolution);
                                                }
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

                            {!videoModels.length && (
                                <p className="text-xs">当前空间暂无支持图生视频或全能参考的视频模型，请联系管理员配置。</p>
                            )}
                            {!isDirectMode && !imageModels.length && (
                                <p className="text-xs">当前空间暂无支持图生图的首帧生图模型，请联系管理员配置。</p>
                            )}
                            {isDirectMode && (
                                <p className="text-[11px] text-[var(--studio-muted)]">
                                    直出模式：跳过拆解与首帧生图，直接将原参考视频 + 替换参考图 + 提示词发给视频模型。
                                    {!videoSupportsReference ? "（当前模型不支持全能参考）" : ""}
                                </p>
                            )}
                            {quote.error && <p role="alert" className="text-xs">{quote.error.message}</p>}
                            {quote.data && (
                                <p className="text-xs text-[var(--studio-muted)]">
                                    {isDirectMode
                                        ? `直出复刻（整段直发 · ${quote.data.videoMode === "reference-to-video" ? "全能参考" : quote.data.videoMode}）`
                                        : `${settings.maxShots > 1 ? `按单镜上限 ${maxShotDurationSeconds}s · ` : ""}预计拆解 ${quote.data.estimatedShots} 镜 · 优先轨：${quote.data.videoMode === "reference-to-video" ? "全能参考（原片动作直驱）" : "首帧图生视频"}`}
                                    {quote.data.analysisTokenBilled
                                        ? ` · 首帧与视频参考约 ${quote.data.totalCredits} 积分（不含视频拆解，视频拆解按实际 Token 用量另行结算）`
                                        : ` · 参考总积分约 ${quote.data.totalCredits}`}
                                </p>
                            )}
                            {error && error !== quote.error?.message && <p role="alert" className="text-xs">{error}</p>}
                        </div>

                        <button
                            type="button"
                            disabled={!ready || busy}
                            onClick={() => void submitJob()}
                            className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--studio-action)] p-3 font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                        >
                            <Sparkles size={16} />
                            {busy ? "提交中…" : "开始爆款复刻"}
                            {quote.data
                                ? quote.data.analysisTokenBilled
                                    ? ` · 约 ${quote.data.totalCredits} 积分 + 拆解按量`
                                    : ` · 约 ${quote.data.totalCredits} 积分`
                                : ""}
                        </button>
                        <p className="text-xs leading-4 text-[var(--studio-muted)]">
                            按拆解分析、首帧图、视频生成实际步骤分步扣费；失败步骤自动退费，暂停取消不扣后续费用。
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
                    videoGenerationMode: (
                        config.modelCapabilities
                            .find((item) => item.model === effectiveVideoModel)
                            ?.capabilities.includes("reference-to-video")
                            ? "reference-to-video"
                            : "image-to-video"
                    ) as VideoGenerationMode,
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
