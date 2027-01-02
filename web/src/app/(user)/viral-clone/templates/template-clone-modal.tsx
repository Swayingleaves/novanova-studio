"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Modal, Popover, Segmented } from "antd";
import {
    AlertCircle,
    BookmarkPlus,
    CheckCircle2,
    Download,
    FolderOpen,
    ImagePlus,
    Loader2,
    RefreshCw,
    UserRound,
    VolumeX,
    X,
} from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { AssetPickerModal } from "@/features/assets/components/asset-picker-modal";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { RecentReferenceAssetPicker } from "@/features/generation/components/recent-reference-asset-picker";
import { useRecentReferenceAssets } from "@/features/generation/hooks/use-recent-reference-assets";
import type { RecentReferenceAsset } from "@/features/generation/lib/recent-reference-assets";
import { reuseOrUploadImage, uploadImage } from "@/features/storage/services/image-storage";
import { downloadMedia } from "@/features/storage/services/media-download";
import { JOB_STATUS_LABELS } from "@/features/viral-clone/modes";
import {
    notifyCompletedViralCloneJob,
} from "@/features/ai-task/lib/task-completion-notification";
import {
    subscribeComposeComplete,
    useComposeQueueStore,
} from "@/features/viral-clone/compose-queue-store";
import { isWebCodecsSupported } from "@/features/media/browser-media";
import {
    cancelViralCloneJob,
    createViralCloneTemplateJob,
    getViralCloneJob,
    listViralClonePersonas,
    quoteViralCloneTemplateJob,
    retryViralCloneFailedShots,
    type PublicCloneTemplate,
    type TemplateImageSlot,
    type ViralClonePersona,
} from "@/services/api/viral-clone";
import { restorePhoto } from "../../ecommerce/product-library";
import type { Photo } from "@/services/api/ecommerce";
import { personasKey } from "../personas/page";
import { viralCloneHistoryKey } from "../clone-detail-drawer";

const ACTIVE_STATUSES = new Set([
    "pending",
    "analyzing",
    "generatingFrames",
    "generatingVideos",
    "composing",
]);

function formatDuration(ms: number) {
    const totalSec = Math.max(1, Math.round(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, "0")}`;
}

function resolveTemplateSlots(template: PublicCloneTemplate | null): TemplateImageSlot[] {
    if (!template) return [];
    if (template.imageSlots?.length) {
        return [...template.imageSlots].sort((a, b) => a.index - b.index);
    }
    const maxImages = Math.max(1, Math.min(9, template.maxImages ?? 1));
    if (maxImages === 1) {
        return [
            {
                index: 1,
                label: "替换人物图",
                description: "请上传 1 张清晰正面人像照片（支持点击、拖拽或 Ctrl+V 粘贴），五官清晰、无遮挡时换人效果更佳。",
                required: true,
            },
        ];
    }
    return Array.from({ length: maxImages }, (_, idx) => ({
        index: idx + 1,
        label: `参考图 ${idx + 1}`,
        description: "",
        required: idx === 0,
    }));
}

function formatCredits(value: number) {
    if (!Number.isFinite(value)) return "0";
    return Number(value.toFixed(4)).toString();
}

export function TemplateCloneModal({
    template,
    onClose,
    onOpenDetail,
}: {
    template: PublicCloneTemplate | null;
    onClose: () => void;
    onOpenDetail: (jobId: string) => void;
}) {
    const client = useQueryClient();
    const { modal, message } = App.useApp();
    const userId = useUserStore((state) => state.user?.id);
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const { recentReferenceAssets, recordRecentReferenceAsset } = useRecentReferenceAssets(userId);
    const enqueueCompose = useComposeQueueStore((state) => state.enqueueCompose);
    const abortCompose = useComposeQueueStore((state) => state.abortCompose);
    const composeProgressMap = useComposeQueueStore((state) => state.progressByJobId);

    const [slotPhotos, setSlotPhotos] = useState<Record<number, Photo>>({});
    const [activeSlotIndex, setActiveSlotIndex] = useState<number>(1);
    const [selectedPersona, setSelectedPersona] = useState<ViralClonePersona | null>(null);
    const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
    const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [formError, setFormError] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [activeJobId, setActiveJobId] = useState<string | null>(null);
    const [compareMode, setCompareMode] = useState<"result" | "compare">("result");
    const [retrying, setRetrying] = useState(false);
    const [syncPlaying, setSyncPlaying] = useState(false);

    const slots = useMemo(() => resolveTemplateSlots(template), [template]);
    const isMultiSlot = slots.length > 1;
    const uploading = uploadingSlot !== null;

    const requestIdRef = useRef<{ key: string; id: string } | null>(null);
    const prevJobStatusRef = useRef<string>("");
    const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
    const resultVideoRef = useRef<HTMLVideoElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const pendingFileSlotRef = useRef<number>(1);

    const personasQuery = useQuery({
        queryKey: personasKey(),
        queryFn: listViralClonePersonas,
        enabled: Boolean(template),
    });

    // 切换模板或关闭弹窗时重置状态。
    useEffect(() => {
        setSlotPhotos({});
        setActiveSlotIndex(resolveTemplateSlots(template)[0]?.index ?? 1);
        setSelectedPersona(null);
        setFormError("");
        setActiveJobId(null);
        setCompareMode("result");
        setUploadingSlot(null);
        setDragOverSlot(null);
        setSubmitting(false);
        setSyncPlaying(false);
        requestIdRef.current = null;
        prevJobStatusRef.current = "";
    }, [template?.id]);

    const slotImagesPayload = useMemo(
        () => slots.map((slot) => slotPhotos[slot.index]?.storageKey || ""),
        [slots, slotPhotos],
    );
    const uploadedKeys = useMemo(
        () => slotImagesPayload.filter(Boolean),
        [slotImagesPayload],
    );
    const uploadedUrls = useMemo(
        () => slots.map((slot) => slotPhotos[slot.index]?.url).filter((u): u is string => Boolean(u)),
        [slots, slotPhotos],
    );
    const missingRequiredSlots = useMemo(
        () => slots.filter((slot) => slot.required && !slotPhotos[slot.index]),
        [slots, slotPhotos],
    );
    const allRequiredFilled = slots.length > 0 && missingRequiredSlots.length === 0 && uploadedKeys.length >= 1;
    const quoteKey = template ? `${template.id}:${slotImagesPayload.join(",")}` : "";

    const quoteQuery = useQuery({
        queryKey: ["viralCloneTemplateQuote", quoteKey],
        queryFn: () =>
            quoteViralCloneTemplateJob({
                templateId: template!.id,
                slotImages: slotImagesPayload,
                characterKeys: uploadedKeys,
            }),
        enabled: Boolean(template && !activeJobId && allRequiredFilled),
        retry: false,
        staleTime: 20000,
    });

    const jobQuery = useQuery({
        queryKey: ["viralCloneJob", activeJobId],
        queryFn: () => getViralCloneJob(activeJobId!),
        enabled: Boolean(activeJobId),
        refetchInterval: (q) => {
            const st = q.state.data?.status;
            return st && ACTIVE_STATUSES.has(st) ? 2500 : false;
        },
    });

    const activeJob = jobQuery.data;
    const composeProgress = activeJobId ? composeProgressMap[activeJobId] : undefined;

    // 监听浏览器端合片完成事件（仅当模板为 keepSource 时需要）。
    useEffect(() => {
        return subscribeComposeComplete((completedId) => {
            if (completedId === activeJobId) {
                void client.invalidateQueries({ queryKey: ["viralCloneJob", activeJobId] });
                void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
            }
        });
    }, [activeJobId, client]);

    useEffect(() => {
        if (!activeJob) return;
        const prev = prevJobStatusRef.current;
        if (prev && prev !== "success" && activeJob.status === "success") {
            notifyCompletedViralCloneJob(activeJob.jobId);
            void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
        }
        prevJobStatusRef.current = activeJob.status;
        if (activeJob.status === "composing" && isWebCodecsSupported()) {
            enqueueCompose(activeJob.jobId);
        }
    }, [activeJob, client, enqueueCompose]);

    function findDuplicateSlotLabel(storageKey: string, targetSlotIndex: number): string | null {
        for (const slot of slots) {
            if (slot.index !== targetSlotIndex && slotPhotos[slot.index]?.storageKey === storageKey) {
                return slot.label;
            }
        }
        return null;
    }

    function applyPhotoToSlot(targetSlotIndex: number, photo: Photo) {
        const dupLabel = findDuplicateSlotLabel(photo.storageKey, targetSlotIndex);
        if (dupLabel) {
            setFormError(`该图片已在「${dupLabel}」中使用，请选择其他图片。`);
            return false;
        }
        setSlotPhotos((prev) => ({ ...prev, [targetSlotIndex]: photo }));
        setActiveSlotIndex(targetSlotIndex);
        setSelectedPersona(null);
        return true;
    }

    function removeSlotPhoto(slotIndex: number) {
        setSlotPhotos((prev) => {
            const next = { ...prev };
            delete next[slotIndex];
            return next;
        });
        setSelectedPersona(null);
    }

    function findDefaultTargetSlot(): number {
        const emptyRequired = slots.find((s) => s.required && !slotPhotos[s.index]);
        if (emptyRequired) return emptyRequired.index;
        const emptyAny = slots.find((s) => !slotPhotos[s.index]);
        if (emptyAny) return emptyAny.index;
        return activeSlotIndex || slots[0]?.index || 1;
    }

    async function handleFileForSlot(file: File, targetSlotIndex: number) {
        if (!file.type.startsWith("image/")) {
            setFormError("请选择有效的图片文件（PNG / JPG / WebP）。");
            return;
        }
        if (file.size > 15 * 1024 * 1024) {
            setFormError(`图片「${file.name}」超过 15MB，请压缩后重试。`);
            return;
        }
        setUploadingSlot(targetSlotIndex);
        setFormError("");
        try {
            const photo = await uploadImage(file, { compress: false });
            if (applyPhotoToSlot(targetSlotIndex, photo)) {
                recordRecentReferenceAsset({
                    url: photo.url,
                    storageKey: photo.storageKey,
                    kind: "image",
                    name: file.name,
                });
            }
        } catch (reason) {
            setFormError((reason as Error).message || "参考图上传失败，请重试。");
        } finally {
            setUploadingSlot(null);
        }
    }

    // 阶段一弹窗打开时支持 Ctrl+V 粘贴图片到首个空必填槽位（或当前选中槽位）。
    useEffect(() => {
        if (!template || activeJobId) return;
        function onPaste(event: ClipboardEvent) {
            const items = Array.from(event.clipboardData?.items || []);
            const file = items
                .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
                .map((item) => item.getAsFile())
                .find((f): f is File => Boolean(f));
            if (file) {
                event.preventDefault();
                void handleFileForSlot(file, findDefaultTargetSlot());
            }
        }
        window.addEventListener("paste", onPaste);
        return () => window.removeEventListener("paste", onPaste);
    });

    async function handleSelectPersonaForSlot(persona: ViralClonePersona, targetSlotIndex: number) {
        if (uploading || submitting) return;
        const firstKey = persona.profile.storageKeys[0];
        if (!firstKey) {
            setFormError("该角色档案尚未上传参考图。");
            return;
        }
        setUploadingSlot(targetSlotIndex);
        setFormError("");
        try {
            const photo = await restorePhoto(firstKey);
            if (applyPhotoToSlot(targetSlotIndex, photo)) {
                setSelectedPersona(persona);
            }
        } catch (reason) {
            setFormError((reason as Error).message || "读取角色档案图片失败");
        } finally {
            setUploadingSlot(null);
        }
    }

    async function handleSelectRecentForSlot(asset: RecentReferenceAsset, targetSlotIndex: number) {
        if (uploading || submitting) return;
        setUploadingSlot(targetSlotIndex);
        setFormError("");
        try {
            const photo = asset.storageKey
                ? await restorePhoto(asset.storageKey)
                : await reuseOrUploadImage({ dataUrl: asset.url, mimeType: "image/png" });
            applyPhotoToSlot(targetSlotIndex, photo);
        } catch (reason) {
            setFormError((reason as Error).message || "读取最近素材失败");
        } finally {
            setUploadingSlot(null);
        }
    }

    async function handleSubmit() {
        if (!template || !allRequiredFilled || submitting || uploading) return;
        if (quoteQuery.data && !quoteQuery.data.sufficientBalance) return;
        setSubmitting(true);
        setFormError("");
        const currentKey = `${template.id}:${slotImagesPayload.join(",")}`;
        if (requestIdRef.current?.key !== currentKey) {
            requestIdRef.current = { key: currentKey, id: crypto.randomUUID() };
        }
        try {
            const detail = await createViralCloneTemplateJob({
                requestId: requestIdRef.current.id,
                templateId: template.id,
                slotImages: slotImagesPayload,
                characterKeys: uploadedKeys,
                ...(selectedPersona?.personaId
                    ? {
                          personaId: selectedPersona.personaId,
                          personaSnapshot: selectedPersona.profile,
                      }
                    : {}),
            });
            requestIdRef.current = null;
            prevJobStatusRef.current = detail.status;
            setActiveJobId(detail.jobId);
            client.setQueryData(["viralCloneJob", detail.jobId], detail);
            void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
        } catch (reason) {
            setFormError((reason as Error).message || "发起复刻失败，请稍后重试。");
        } finally {
            setSubmitting(false);
        }
    }

    async function handleSaveAsset() {
        if (!activeJob?.resultData?.url || !activeJob.resultData.storageKey) return;
        const already = assets.some((a) => a.metadata?.viralCloneJobId === activeJob.jobId);
        if (already) return;
        addAsset({
            kind: "video",
            title: `${template?.title || activeJob.templateTitle || "爆款复刻"} · 成片`,
            coverUrl: activeJob.resultData.coverUrl || "",
            tags: ["爆款复刻", "复刻模板"],
            source: "爆款复刻",
            data: {
                url: activeJob.resultData.url,
                storageKey: activeJob.resultData.storageKey,
                width: activeJob.resultData.width || 720,
                height: activeJob.resultData.height || 1280,
                bytes: 0,
                mimeType: "video/mp4",
            },
            metadata: {
                viralCloneJobId: activeJob.jobId,
                templateId: activeJob.templateId,
            },
        });
        message.success("已保存到资产库");
    }

    function toggleSyncCompare() {
        const src = sourceVideoRef.current;
        const res = resultVideoRef.current;
        if (!src || !res) return;
        if (syncPlaying) {
            src.pause();
            res.pause();
            setSyncPlaying(false);
            return;
        }
        src.currentTime = 0;
        res.currentTime = 0;
        Promise.allSettled([src.play(), res.play()])
            .then(() => setSyncPlaying(true))
            .catch(() => setSyncPlaying(false));
    }

    const canSubmit =
        Boolean(template) &&
        allRequiredFilled &&
        !uploading &&
        !submitting &&
        !quoteQuery.isPending &&
        !quoteQuery.isError &&
        Boolean(quoteQuery.data?.sufficientBalance);

    const alreadySavedAsset = Boolean(
        activeJob && assets.some((a) => a.metadata?.viralCloneJobId === activeJob.jobId),
    );
    const displayPercent = composeProgress ? composeProgress.percent : activeJob?.progress || 10;

    return (
        <>
            <Modal
                open={Boolean(template)}
                onCancel={() => {
                    if (submitting) return;
                    onClose();
                }}
                footer={null}
                centered
                destroyOnHidden
                mask={{ closable: !submitting }}
                width={isMultiSlot && !activeJobId ? "min(960px, calc(100vw - 32px))" : "min(880px, calc(100vw - 32px))"}
                title={
                    template ? (
                        <div className="flex flex-wrap items-center gap-2 pr-6">
                            <span className="truncate font-semibold text-[var(--studio-ink)]">
                                {template.title}
                            </span>
                            {template.category && (
                                <span className="rounded-[4px] bg-[var(--studio-surface-raised)] px-2 py-0.5 text-xs font-normal text-[var(--studio-muted)]">
                                    {template.category}
                                </span>
                            )}
                            <span className="rounded-[4px] bg-[var(--studio-surface-raised)] px-2 py-0.5 text-xs font-normal tabular-nums text-[var(--studio-muted)]">
                                {formatDuration(template.durationMs)}
                            </span>
                        </div>
                    ) : null
                }
            >
                {template && !activeJobId && (
                    <div className="grid max-h-[calc(100dvh-136px)] grid-cols-1 gap-5 overflow-y-auto pt-1 md:grid-cols-[minmax(240px,296px)_1fr]">
                        {/* 左栏：原模板视频循环预览 */}
                        <div className="min-w-0">
                            <div className="relative aspect-[9/16] max-h-60 w-full overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)] md:max-h-[460px]">
                                <video
                                    src={template.sourceVideoUrl}
                                    poster={template.coverUrl}
                                    controls
                                    loop
                                    playsInline
                                    autoPlay
                                    muted
                                    className="size-full object-contain"
                                />
                            </div>
                            {template.description && (
                                <p className="mt-2.5 line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]">
                                    {template.description}
                                </p>
                            )}
                        </div>

                        {/* 右栏：按自定义槽位上传素材 + 积分预估 + 继续 */}
                        <div className="flex min-w-0 flex-col justify-between gap-4">
                            <div className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                    <h3 className="text-sm font-semibold text-[var(--studio-ink)]">
                                        {isMultiSlot ? "上传复刻素材" : slots[0]?.label || "上传替换人物图"}
                                        {!isMultiSlot && slots[0]?.required && (
                                            <span className="ml-1 text-[var(--studio-danger)]">*</span>
                                        )}
                                    </h3>
                                    <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                                        已传 {uploadedKeys.length} / {slots.length} 张
                                    </span>
                                </div>
                                <p className="text-xs leading-5 text-[var(--studio-muted)]">
                                    {isMultiSlot
                                        ? "请按各位置说明上传对应图片（支持点击、拖拽或 Ctrl+V 粘贴到空位）。"
                                        : slots[0]?.description ||
                                          "请上传 1 张清晰正面人像照片（支持点击、拖拽或 Ctrl+V 粘贴），五官清晰、无遮挡时换人效果更佳。"}
                                </p>

                                {/* 单图槽位：保留极简大卡槽交互 */}
                                {!isMultiSlot && slots[0] && (() => {
                                    const slot = slots[0];
                                    const photo = slotPhotos[slot.index];
                                    const isUploadingThis = uploadingSlot === slot.index;
                                    const isDraggingThis = dragOverSlot === slot.index;
                                    return (
                                        <div className="space-y-3">
                                            {Boolean(personasQuery.data?.length) && (
                                                <div className="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar">
                                                    {personasQuery.data!.map((persona) => {
                                                        const active = selectedPersona?.personaId === persona.personaId;
                                                        return (
                                                            <button
                                                                key={persona.personaId}
                                                                type="button"
                                                                disabled={uploading || submitting}
                                                                onClick={() => void handleSelectPersonaForSlot(persona, slot.index)}
                                                                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs! transition-colors ${
                                                                    active
                                                                        ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)] text-[var(--studio-action)]!"
                                                                        : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-text)]! hover:border-[var(--studio-line-strong)]"
                                                                }`}
                                                            >
                                                                <span className="max-w-24 truncate font-medium">
                                                                    {persona.profile.name}
                                                                </span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            <div
                                                className={`max-w-[200px] rounded-[8px] transition-colors ${
                                                    isDraggingThis ? "ring-2 ring-[var(--studio-action)]" : ""
                                                }`}
                                                onDragOver={(e) => {
                                                    e.preventDefault();
                                                    setDragOverSlot(slot.index);
                                                }}
                                                onDragLeave={() => setDragOverSlot(null)}
                                                onDrop={(e) => {
                                                    e.preventDefault();
                                                    setDragOverSlot(null);
                                                    const file = Array.from(e.dataTransfer.files || []).find((f) =>
                                                        f.type.startsWith("image/"),
                                                    );
                                                    if (file) void handleFileForSlot(file, slot.index);
                                                }}
                                            >
                                                {photo ? (
                                                    <div className="relative aspect-[3/4] overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                                                        <img
                                                            src={photo.url}
                                                            alt={slot.label}
                                                            className="size-full object-cover"
                                                        />
                                                        <button
                                                            type="button"
                                                            aria-label="移除该图片"
                                                            onClick={() => removeSlotPhoto(slot.index)}
                                                            className="absolute top-1.5 right-1.5 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white! transition-colors hover:bg-[var(--studio-danger)]"
                                                        >
                                                            <X size={13} />
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <Popover
                                                        trigger="hover"
                                                        placement="bottomLeft"
                                                        mouseEnterDelay={0.15}
                                                        content={
                                                            <RecentReferenceAssetPicker
                                                                assets={recentReferenceAssets.filter((item) => item.kind === "image")}
                                                                selectedUrls={uploadedUrls}
                                                                selectedStorageKeys={uploadedKeys}
                                                                disabled={uploading || submitting}
                                                                onSelect={(asset) => void handleSelectRecentForSlot(asset, slot.index)}
                                                            />
                                                        }
                                                    >
                                                        <button
                                                            type="button"
                                                            disabled={uploading || submitting}
                                                            onClick={() => {
                                                                pendingFileSlotRef.current = slot.index;
                                                                fileInputRef.current?.click();
                                                            }}
                                                            className="flex aspect-[3/4] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface)] text-center transition-colors hover:border-[var(--studio-action)] hover:bg-[var(--studio-surface-hover)] disabled:cursor-wait"
                                                        >
                                                            {isUploadingThis ? (
                                                                <Loader2 size={20} className="animate-spin text-[var(--studio-action)]" />
                                                            ) : (
                                                                <ImagePlus size={20} className="text-[var(--studio-muted)]" />
                                                            )}
                                                            <span className="text-xs! font-medium text-[var(--studio-ink)]!">
                                                                {isUploadingThis ? "上传中…" : "上传图片"}
                                                            </span>
                                                            <span className="text-[11px]! text-[var(--studio-faint)]!">
                                                                拖拽 / 粘贴
                                                            </span>
                                                        </button>
                                                    </Popover>
                                                )}
                                            </div>

                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <Button
                                                    icon={<FolderOpen size={14} />}
                                                    disabled={uploading || submitting}
                                                    onClick={() => {
                                                        setActiveSlotIndex(slot.index);
                                                        setAssetPickerOpen(true);
                                                    }}
                                                >
                                                    从资产库选择
                                                </Button>
                                                <Link
                                                    href="/viral-clone/personas"
                                                    className="text-xs text-[var(--studio-muted)] hover:text-[var(--studio-action)]"
                                                >
                                                    管理我的角色
                                                </Link>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* 多图槽位：2 列网格，每卡明确展示图号、标题、必填/选填、自定义说明及独立操作 */}
                                {isMultiSlot && (
                                    <div className="space-y-2.5">
                                        <div
                                            className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
                                                slots.length > 4 ? "thin-scrollbar max-h-[380px] overflow-y-auto pr-1" : ""
                                            }`}
                                        >
                                            {slots.map((slot) => {
                                                const photo = slotPhotos[slot.index];
                                                const isUploadingThis = uploadingSlot === slot.index;
                                                const isDraggingThis = dragOverSlot === slot.index;
                                                return (
                                                    <div
                                                        key={slot.index}
                                                        className={`flex flex-col gap-2 rounded-[8px] border p-2.5 transition-colors ${
                                                            isDraggingThis
                                                                ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)]"
                                                                : "border-[var(--studio-line)] bg-[var(--studio-surface)]"
                                                        }`}
                                                        onDragOver={(e) => {
                                                            e.preventDefault();
                                                            setDragOverSlot(slot.index);
                                                        }}
                                                        onDragLeave={() => setDragOverSlot(null)}
                                                        onDrop={(e) => {
                                                            e.preventDefault();
                                                            setDragOverSlot(null);
                                                            const file = Array.from(e.dataTransfer.files || []).find((f) =>
                                                                f.type.startsWith("image/"),
                                                            );
                                                            if (file) void handleFileForSlot(file, slot.index);
                                                        }}
                                                    >
                                                        <div className="flex items-center justify-between gap-1.5">
                                                            <div className="flex min-w-0 items-center gap-1.5">
                                                                <span className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--studio-action)]">
                                                                    图 {slot.index}
                                                                </span>
                                                                <span className="truncate text-xs font-medium text-[var(--studio-ink)]">
                                                                    {slot.label}
                                                                </span>
                                                            </div>
                                                            <span
                                                                className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[10px] font-medium ${
                                                                    slot.required
                                                                        ? "bg-[var(--studio-surface-raised)] text-[var(--studio-danger)]"
                                                                        : "bg-[var(--studio-surface-raised)] text-[var(--studio-faint)]"
                                                                }`}
                                                            >
                                                                {slot.required ? "必填" : "选填"}
                                                            </span>
                                                        </div>

                                                        {photo ? (
                                                            <div className="group relative h-28 w-full overflow-hidden rounded-[6px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                                                                <img
                                                                    src={photo.url}
                                                                    alt={slot.label}
                                                                    className="size-full object-cover"
                                                                />
                                                                <button
                                                                    type="button"
                                                                    aria-label={`移除${slot.label}`}
                                                                    onClick={() => removeSlotPhoto(slot.index)}
                                                                    className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white! transition-colors hover:bg-[var(--studio-danger)]"
                                                                >
                                                                    <X size={12} />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={uploading || submitting}
                                                                    onClick={() => {
                                                                        pendingFileSlotRef.current = slot.index;
                                                                        fileInputRef.current?.click();
                                                                    }}
                                                                    className="absolute right-1.5 bottom-1.5 cursor-pointer rounded-[4px] bg-black/65 px-2 py-0.5 text-[11px]! text-white! opacity-0 transition-opacity group-hover:opacity-100"
                                                                >
                                                                    更换
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <Popover
                                                                trigger="hover"
                                                                placement="bottomLeft"
                                                                mouseEnterDelay={0.15}
                                                                content={
                                                                    <RecentReferenceAssetPicker
                                                                        assets={recentReferenceAssets.filter((item) => item.kind === "image")}
                                                                        selectedUrls={uploadedUrls}
                                                                        selectedStorageKeys={uploadedKeys}
                                                                        disabled={uploading || submitting}
                                                                        onSelect={(asset) => void handleSelectRecentForSlot(asset, slot.index)}
                                                                    />
                                                                }
                                                            >
                                                                <button
                                                                    type="button"
                                                                    disabled={uploading || submitting}
                                                                    onClick={() => {
                                                                        pendingFileSlotRef.current = slot.index;
                                                                        fileInputRef.current?.click();
                                                                    }}
                                                                    className="flex h-28 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[6px] border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-bg)] text-center transition-colors hover:border-[var(--studio-action)] hover:bg-[var(--studio-surface-hover)] disabled:cursor-wait"
                                                                >
                                                                    {isUploadingThis ? (
                                                                        <Loader2 size={18} className="animate-spin text-[var(--studio-action)]" />
                                                                    ) : (
                                                                        <ImagePlus size={18} className="text-[var(--studio-muted)]" />
                                                                    )}
                                                                    <span className="text-xs! font-medium text-[var(--studio-ink)]!">
                                                                        {isUploadingThis ? "上传中…" : "上传图片"}
                                                                    </span>
                                                                    <span className="text-[10px]! text-[var(--studio-faint)]!">
                                                                        点击 / 拖拽
                                                                    </span>
                                                                </button>
                                                            </Popover>
                                                        )}

                                                        {slot.description && (
                                                            <p className="line-clamp-2 text-[11px] leading-4 text-[var(--studio-muted)]">
                                                                {slot.description}
                                                            </p>
                                                        )}

                                                        <div className="mt-auto flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                disabled={uploading || submitting}
                                                                onClick={() => {
                                                                    setActiveSlotIndex(slot.index);
                                                                    setAssetPickerOpen(true);
                                                                }}
                                                                className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-text)]! transition-colors hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]!"
                                                            >
                                                                <FolderOpen size={11} />
                                                                资产库
                                                            </button>
                                                            {Boolean(personasQuery.data?.length) && (
                                                                <Popover
                                                                    trigger="click"
                                                                    placement="bottomLeft"
                                                                    content={
                                                                        <div className="flex max-h-52 w-44 flex-col gap-1 overflow-y-auto">
                                                                            {personasQuery.data!.map((persona) => (
                                                                                <button
                                                                                    key={persona.personaId}
                                                                                    type="button"
                                                                                    onClick={() => void handleSelectPersonaForSlot(persona, slot.index)}
                                                                                    className="flex cursor-pointer items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-xs! text-[var(--studio-text)]! transition-colors hover:bg-[var(--studio-surface-hover)]"
                                                                                >
                                                                                    <span className="truncate font-medium">
                                                                                        {persona.profile.name}
                                                                                    </span>
                                                                                </button>
                                                                            ))}
                                                                        </div>
                                                                    }
                                                                >
                                                                    <button
                                                                        type="button"
                                                                        disabled={uploading || submitting}
                                                                        className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-text)]! transition-colors hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]!"
                                                                    >
                                                                        <UserRound size={11} />
                                                                        选角色
                                                                    </button>
                                                                </Popover>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        <div className="flex justify-end">
                                            <Link
                                                href="/viral-clone/personas"
                                                className="text-xs text-[var(--studio-muted)] hover:text-[var(--studio-action)]"
                                            >
                                                管理我的角色
                                            </Link>
                                        </div>
                                    </div>
                                )}

                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    className="sr-only"
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = "";
                                        if (file) void handleFileForSlot(file, pendingFileSlotRef.current);
                                    }}
                                />

                                {formError && (
                                    <p role="alert" className="text-xs text-[var(--studio-danger)]">
                                        {formError}
                                    </p>
                                )}
                            </div>

                            {/* 底部积分报价与「继续」按钮 */}
                            <div className="space-y-3 border-t border-[var(--studio-line)] pt-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    {!allRequiredFilled ? (
                                        <span className="text-[var(--studio-muted)]">
                                            {missingRequiredSlots.length > 0 && uploadedKeys.length > 0
                                                ? `还需上传：${missingRequiredSlots.map((s) => s.label).join("、")}`
                                                : isMultiSlot
                                                  ? "上传所有必填图片后自动计算预估积分"
                                                  : "上传参考图后自动计算预估积分"}
                                        </span>
                                    ) : quoteQuery.isPending ? (
                                        <span className="inline-flex items-center gap-2 text-[var(--studio-muted)]">
                                            <Loader2 size={13} className="animate-spin" />
                                            正在计算预估积分…
                                        </span>
                                    ) : quoteQuery.isError ? (
                                        <span role="alert" className="inline-flex items-center gap-2 text-[var(--studio-danger)]">
                                            <span>{(quoteQuery.error as Error).message || "报价失败"}</span>
                                            <button
                                                type="button"
                                                onClick={() => void quoteQuery.refetch()}
                                                className="cursor-pointer underline text-xs! text-[var(--studio-action)]!"
                                            >
                                                重试
                                            </button>
                                        </span>
                                    ) : quoteQuery.data ? (
                                        <>
                                            <span className="text-[var(--studio-muted)]">
                                                预计消耗
                                                <strong className="ml-1 text-sm font-semibold tabular-nums text-[var(--studio-ink)]">
                                                    {formatCredits(quoteQuery.data.totalCredits)} 积分
                                                </strong>
                                            </span>
                                            <span
                                                className={`tabular-nums ${
                                                    quoteQuery.data.sufficientBalance
                                                        ? "text-[var(--studio-muted)]"
                                                        : "font-medium text-[var(--studio-danger)]"
                                                }`}
                                            >
                                                可用余额 {formatCredits(quoteQuery.data.availableBalance)} 积分
                                                {!quoteQuery.data.sufficientBalance ? "（余额不足）" : ""}
                                            </span>
                                        </>
                                    ) : null}
                                </div>

                                {quoteQuery.data?.requiresBrowserCompose && (
                                    <p className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-1.5 text-[11px] text-[var(--studio-muted)]">
                                        该模板保留原视频音轨，生成完成后将在桌面 Chrome/Edge 浏览器内自动静默合成。
                                    </p>
                                )}

                                <Button
                                    type="primary"
                                    size="large"
                                    block
                                    loading={submitting}
                                    disabled={!canSubmit}
                                    className="h-11! font-semibold"
                                    onClick={() => void handleSubmit()}
                                >
                                    继续
                                </Button>
                                <p className="text-center text-[11px] text-[var(--studio-faint)]">
                                    点击继续后自动使用预设提示词与平台模型生成，失败步骤将自动退费
                                </p>
                            </div>
                        </div>
                    </div>
                )}

                {/* 阶段二：等待结果 / 成片展示 / 失败态 */}
                {template && activeJobId && (
                    <div className="space-y-4 pt-1">
                        {activeJob?.status === "success" && activeJob.resultData?.url ? (
                            <div>
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--studio-ink)]">
                                        <CheckCircle2 size={16} className="text-[var(--studio-success)]" />
                                        复刻完成
                                    </span>
                                    <Segmented
                                        size="small"
                                        value={compareMode}
                                        onChange={(val) => {
                                            setSyncPlaying(false);
                                            setCompareMode(val as "result" | "compare");
                                        }}
                                        options={[
                                            { label: "复刻成片", value: "result" },
                                            { label: "原片对比", value: "compare" },
                                        ]}
                                    />
                                </div>

                                {compareMode === "result" ? (
                                    <video
                                        src={activeJob.resultData.url}
                                        poster={activeJob.resultData.coverUrl}
                                        controls
                                        playsInline
                                        autoPlay
                                        className="mx-auto max-h-[460px] w-full rounded-[8px] bg-[var(--studio-media)] object-contain"
                                    />
                                ) : (
                                    <div className="space-y-2">
                                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                            <div className="space-y-1">
                                                <span className="block text-xs text-[var(--studio-muted)]">模板原片</span>
                                                <video
                                                    ref={sourceVideoRef}
                                                    src={template.sourceVideoUrl}
                                                    poster={template.coverUrl}
                                                    controls
                                                    playsInline
                                                    muted
                                                    className="max-h-[380px] w-full rounded-[8px] bg-[var(--studio-media)] object-contain"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <span className="block text-xs text-[var(--studio-muted)]">复刻成片</span>
                                                <video
                                                    ref={resultVideoRef}
                                                    src={activeJob.resultData.url}
                                                    poster={activeJob.resultData.coverUrl}
                                                    controls
                                                    playsInline
                                                    className="max-h-[380px] w-full rounded-[8px] bg-[var(--studio-media)] object-contain"
                                                />
                                            </div>
                                        </div>
                                        <div className="flex justify-center">
                                            <Button icon={<VolumeX size={14} />} onClick={toggleSyncCompare}>
                                                {syncPlaying ? "暂停同步对比" : "同步对比播放"}
                                            </Button>
                                        </div>
                                    </div>
                                )}

                                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--studio-line)] pt-3.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                            type="primary"
                                            icon={<Download size={15} />}
                                            onClick={() =>
                                                void downloadMedia(
                                                    {
                                                        storageKey: activeJob.resultData!.storageKey,
                                                        url: activeJob.resultData!.url,
                                                    },
                                                    `${template.title}-复刻成片.mp4`,
                                                ).catch((reason) => message.error((reason as Error).message || "下载失败"))
                                            }
                                        >
                                            下载成片
                                        </Button>
                                        <Button
                                            icon={<BookmarkPlus size={15} />}
                                            disabled={alreadySavedAsset}
                                            onClick={() => void handleSaveAsset()}
                                        >
                                            {alreadySavedAsset ? "已入资产库" : "保存到资产库"}
                                        </Button>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                            icon={<RefreshCw size={15} />}
                                            onClick={() => {
                                                setActiveJobId(null);
                                                setSlotPhotos({});
                                                setSelectedPersona(null);
                                                setCompareMode("result");
                                            }}
                                        >
                                            换人再复刻
                                        </Button>
                                        <Button
                                            type="text"
                                            onClick={() => onOpenDetail(activeJob.jobId)}
                                        >
                                            查看详情
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        ) : activeJob?.status === "failed" || activeJob?.status === "canceled" ? (
                            <div className="space-y-3 rounded-[8px] border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] p-6 text-center">
                                <AlertCircle size={32} className="mx-auto text-[var(--studio-danger)]" />
                                <h3 className="text-base font-semibold text-[var(--studio-ink)]">
                                    {activeJob.status === "canceled" ? "任务已取消" : "复刻生成失败"}
                                </h3>
                                <p role="alert" className="mx-auto max-w-md text-xs leading-5 text-[var(--studio-muted)]">
                                    {activeJob.errorMessage || "未完成的步骤积分将按系统规则自动退还。"}
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                                    <Button
                                        type="primary"
                                        onClick={() => {
                                            setActiveJobId(null);
                                            setFormError("");
                                        }}
                                    >
                                        换图重试
                                    </Button>
                                    {activeJob.status === "failed" && (
                                        <Button
                                            loading={retrying}
                                            onClick={async () => {
                                                setRetrying(true);
                                                try {
                                                    await retryViralCloneFailedShots(activeJob.jobId);
                                                    void jobQuery.refetch();
                                                    void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
                                                } catch (reason) {
                                                    message.error((reason as Error).message || "重试失败");
                                                } finally {
                                                    setRetrying(false);
                                                }
                                            }}
                                        >
                                            重新生成
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-4 py-4">
                                <div className="relative mx-auto aspect-[9/16] max-h-[340px] w-full max-w-[220px] overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                                    {template.coverUrl && (
                                        <img
                                            src={template.coverUrl}
                                            alt=""
                                            className="size-full scale-105 object-cover opacity-30 blur-[6px]"
                                        />
                                    )}
                                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
                                        <Loader2 size={28} className="animate-spin text-[var(--studio-action)]" />
                                        <span className="text-2xl font-semibold tabular-nums text-[var(--studio-ink)]">
                                            {displayPercent}%
                                        </span>
                                        <span className="text-xs text-[var(--studio-text)]">
                                            {composeProgress
                                                ? composeProgress.message || "正在合成成片…"
                                                : JOB_STATUS_LABELS[activeJob?.status || "generatingVideos"] || "正在生成复刻视频…"}
                                        </span>
                                    </div>
                                </div>

                                <div className="mx-auto h-1.5 w-full max-w-md overflow-hidden rounded-full bg-[var(--studio-surface-raised)]">
                                    <div
                                        className="h-full rounded-full bg-[var(--studio-action)] transition-[width] duration-300"
                                        style={{ width: `${Math.max(4, Math.min(100, displayPercent))}%` }}
                                    />
                                </div>

                                <p className="text-center text-xs text-[var(--studio-muted)]">
                                    正在使用模板自动生成中，可关闭弹窗继续浏览其他模板，完成后将自动通知。
                                </p>

                                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                                    <Button type="primary" onClick={onClose}>
                                        关闭并继续逛模板
                                    </Button>
                                    <Button onClick={() => onOpenDetail(activeJobId)}>
                                        查看完整详情
                                    </Button>
                                    <Button
                                        danger
                                        type="text"
                                        onClick={() => {
                                            modal.confirm({
                                                title: "停止复刻任务",
                                                centered: true,
                                                content: "将取消进行中的子任务，未开始步骤不再扣费。",
                                                okText: "确认停止",
                                                okButtonProps: { danger: true },
                                                onOk: async () => {
                                                    abortCompose(activeJobId);
                                                    await cancelViralCloneJob(activeJobId);
                                                    void jobQuery.refetch();
                                                    void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
                                                },
                                            });
                                        }}
                                    >
                                        停止任务
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </Modal>

            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="image"
                onClose={() => setAssetPickerOpen(false)}
                onInsert={async (asset) => {
                    setAssetPickerOpen(false);
                    if (asset.kind !== "image") {
                        setFormError("请选择图片素材。");
                        return;
                    }
                    const targetIndex = activeSlotIndex || slots[0]?.index || 1;
                    setUploadingSlot(targetIndex);
                    setFormError("");
                    try {
                        const photo = await reuseOrUploadImage(asset);
                        applyPhotoToSlot(targetIndex, photo);
                    } catch (reason) {
                        setFormError((reason as Error).message || "导入资产图片失败");
                    } finally {
                        setUploadingSlot(null);
                    }
                }}
            />
        </>
    );
}
