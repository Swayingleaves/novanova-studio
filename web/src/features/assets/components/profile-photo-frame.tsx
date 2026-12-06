"use client";

import { useState } from "react";
import { Image } from "antd";

import type { CharacterStageImage } from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { useMediaUrl } from "@/shared/hooks/use-media-url";

/** 设定卡弹窗共用的图片预览与上传槽位（支持点击放大预览、更新与可选移除）。 */
export function ProfilePhotoFrame({
    label,
    image,
    uploading,
    readOnly,
    aspectRatioMode = "natural",
    onPick,
    onRemove,
}: {
    label: string;
    image: CharacterStageImage | null;
    uploading: boolean;
    readOnly: boolean;
    aspectRatioMode?: "natural" | "grid";
    onPick: () => void;
    onRemove?: () => void;
}) {
    const translate = useTranslation();
    const [previewOpen, setPreviewOpen] = useState(false);
    const media = useMediaUrl({
        storageKey: image?.storageKey,
        objectStorage: image?.objectStorage,
        url: image?.dataUrl,
        kind: "image",
    });
    const displayUrl = media.url || image?.dataUrl || "";
    const ratio = image?.width && image?.height ? image.height / image.width : 1;
    const openPreview = () => {
        if (displayUrl) setPreviewOpen(true);
    };

    return (
        <div
            className="flex min-h-0 flex-col"
            style={aspectRatioMode === "natural" ? { flex: `${ratio} 1 0` } : undefined}
        >
            <span className="mb-2 block shrink-0 text-xs text-[var(--studio-muted)]">{label}</span>
            <div
                role="button"
                tabIndex={0}
                onClick={() => {
                    if (uploading) return;
                    if (displayUrl) openPreview();
                    else if (!readOnly) onPick();
                }}
                onKeyDown={(event) => {
                    if (uploading || (event.key !== "Enter" && event.key !== " ")) return;
                    event.preventDefault();
                    if (displayUrl) openPreview();
                    else if (!readOnly) onPick();
                }}
                className={`relative grid flex-1 place-items-center overflow-hidden rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-panel)] ${
                    aspectRatioMode === "grid" ? "aspect-[4/3] min-h-0" : "min-h-24"
                } ${displayUrl ? "cursor-zoom-in" : ""}`}
            >
                {displayUrl ? (
                    <img
                        src={displayUrl}
                        alt={label}
                        onError={image?.storageKey ? media.onError : undefined}
                        className="h-full w-full object-contain"
                    />
                ) : (
                    <span className="px-3 text-center text-xs! text-[var(--studio-faint)]!">
                        {translate(readOnly ? "assets.noImageSelected" : "assets.selectImage")}
                    </span>
                )}
                {displayUrl && !readOnly ? (
                    <div className="absolute right-2 top-2 flex gap-1">
                        {onRemove ? (
                            <button
                                type="button"
                                className="rounded-md bg-black/55 px-2 py-1 text-xs! text-white!"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onRemove();
                                }}
                            >
                                {translate("assets.delete")}
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="rounded-md bg-black/55 px-2 py-1 text-xs! text-white!"
                            onClick={(event) => {
                                event.stopPropagation();
                                onPick();
                            }}
                        >
                            {translate("assets.updateLibraryImage")}
                        </button>
                    </div>
                ) : null}
            </div>
            {displayUrl ? (
                <Image
                    alt={label}
                    src={displayUrl}
                    styles={{ root: { display: "none" } }}
                    preview={{ open: previewOpen, onOpenChange: setPreviewOpen }}
                />
            ) : null}
        </div>
    );
}
