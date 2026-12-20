"use client";

import { Image, Popover } from "antd";
import { ImagePlus, LoaderCircle, X } from "lucide-react";

import { RecentReferenceAssetPicker } from "@/features/generation/components/recent-reference-asset-picker";
import type { FirstLastFrameSlotKey } from "@/features/generation/lib/first-last-frame-slots";
import type { RecentReferenceAsset } from "@/features/generation/lib/recent-reference-assets";
import type { ReferenceImage } from "@/features/generation/types/image";
import { useTranslation } from "@/features/locale/use-translation";
import { useMediaUrl } from "@/shared/hooks/use-media-url";

type FirstLastFrameUploaderProps = {
    firstFrame: ReferenceImage | null;
    lastFrame: ReferenceImage | null;
    uploadingIds?: readonly string[];
    recentImages: RecentReferenceAsset[];
    disabled?: boolean;
    onUploadFile: (slot: FirstLastFrameSlotKey, file: File) => void;
    onSelectRecent: (slot: FirstLastFrameSlotKey, asset: RecentReferenceAsset) => void;
    onRemove: (slot: FirstLastFrameSlotKey) => void;
};

/**
 * 首尾帧模式专用双图上传器：固定展示「首帧」「尾帧」两个槽位，
 * 空槽悬停时浮现「最近上传」图片弹窗支持快捷添加。
 */
export function FirstLastFrameUploader({
    firstFrame,
    lastFrame,
    uploadingIds = [],
    recentImages,
    disabled = false,
    onUploadFile,
    onSelectRecent,
    onRemove,
}: FirstLastFrameUploaderProps) {
    const translate = useTranslation();
    const uploadingSet = new Set(uploadingIds);
    const slots: Array<{ key: FirstLastFrameSlotKey; label: string; frame: ReferenceImage | null }> = [
        { key: "first", label: translate("video.firstFrame"), frame: firstFrame },
        { key: "last", label: translate("video.lastFrame"), frame: lastFrame },
    ];

    return (
        <div className="flex items-center gap-2.5">
            {slots.map(({ key, label, frame }) =>
                frame ? (
                    <FilledFrameSlot
                        key={key}
                        frame={frame}
                        label={label}
                        uploading={uploadingSet.has(frame.id)}
                        disabled={disabled}
                        onRemove={() => onRemove(key)}
                    />
                ) : (
                    <Popover
                        key={key}
                        trigger="hover"
                        placement="topLeft"
                        mouseEnterDelay={0.1}
                        mouseLeaveDelay={0.15}
                        content={
                            <RecentReferenceAssetPicker
                                assets={recentImages}
                                selectedUrls={[]}
                                selectedStorageKeys={[]}
                                disabled={disabled}
                                onSelect={(asset) => onSelectRecent(key, asset)}
                            />
                        }
                    >
                        <label
                            className={`flex size-16 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)]/50 text-[var(--studio-muted)] transition ${
                                disabled
                                    ? "cursor-not-allowed opacity-50"
                                    : "cursor-pointer hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]"
                            }`}
                        >
                            <ImagePlus className="size-4" strokeWidth={1.8} aria-hidden="true" />
                            <span className="text-[11px] leading-none">{label}</span>
                            <input
                                type="file"
                                disabled={disabled}
                                accept="image/png,image/jpeg,image/webp,image/*"
                                className="sr-only"
                                aria-label={label}
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    if (file) onUploadFile(key, file);
                                    event.target.value = "";
                                }}
                            />
                        </label>
                    </Popover>
                ),
            )}
        </div>
    );
}

/** 已填充的首帧/尾帧缩略图槽位，支持续签临时地址、预览与移除。 */
function FilledFrameSlot({
    frame,
    label,
    uploading,
    disabled,
    onRemove,
}: {
    frame: ReferenceImage;
    label: string;
    uploading: boolean;
    disabled: boolean;
    onRemove: () => void;
}) {
    const translate = useTranslation();
    const media = useMediaUrl({
        storageKey: frame.storageKey,
        url: frame.dataUrl,
        objectStorage: frame.objectStorage,
        kind: "image",
    });

    return (
        <div className="relative size-16 overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)]">
            <Image
                src={media.url || frame.dataUrl}
                alt={frame.name || label}
                width={64}
                height={64}
                style={{ objectFit: "cover" }}
                preview={uploading ? false : { mask: translate("video.preview") }}
                onError={media.onError}
            />
            {uploading ? (
                <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/40 text-white">
                    <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                </span>
            ) : null}
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55 py-0.5 text-center text-[10px] font-medium leading-tight text-white">
                {uploading ? translate("video.uploading", { value0: label }) : label}
            </span>
            {disabled ? null : (
                <button
                    type="button"
                    aria-label={translate("generation.remove", { value0: label })}
                    onClick={(event) => {
                        event.stopPropagation();
                        onRemove();
                    }}
                    className="absolute top-1 right-1 z-10 grid size-4 cursor-pointer place-items-center rounded-full bg-black/60 text-white! transition hover:bg-black/80"
                >
                    <X className="size-2.5" aria-hidden="true" />
                </button>
            )}
        </div>
    );
}
