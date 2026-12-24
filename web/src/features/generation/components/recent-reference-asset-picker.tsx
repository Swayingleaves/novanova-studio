"use client";

import { useTranslation } from "@/features/locale/use-translation";
import type { RecentReferenceAsset } from "@/features/generation/lib/recent-reference-assets";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { AudioLines, Check, Play } from "lucide-react";

type RecentReferenceAssetPickerProps = {
    assets: RecentReferenceAsset[];
    selectedUrls: string[];
    selectedStorageKeys?: string[];
    disabled?: boolean;
    onSelect: (asset: RecentReferenceAsset) => void;
};

export function RecentReferenceAssetPicker({
    assets,
    selectedUrls,
    selectedStorageKeys = [],
    disabled = false,
    onSelect,
}: RecentReferenceAssetPickerProps) {
    const translate = useTranslation();
    const selectedUrlSet = new Set(selectedUrls);
    const selectedStorageKeySet = new Set(selectedStorageKeys.filter(Boolean));
    return (
        <div className="w-[300px] p-2">
            <div className="mb-2 px-1 text-xs font-medium text-[var(--studio-muted)]">{translate("generation.recentUploads")}</div>
            {assets.length ? (
                <div className="grid grid-cols-5 gap-2">
                    {assets.map((asset) => (
                        <RecentReferenceAssetButton
                            key={asset.storageKey || asset.url}
                            asset={asset}
                            selectedUrlSet={selectedUrlSet}
                            selectedStorageKeySet={selectedStorageKeySet}
                            disabled={disabled}
                            onSelect={onSelect}
                        />
                    ))}
                </div>
            ) : (
                <div className="grid h-24 place-items-center text-xs text-[var(--studio-muted)]">{translate("generation.noRecentReferenceAssets")}</div>
            )}
        </div>
    );
}

/** 单个「最近上传」：有存储标识时先换取当前临时地址，避免直接渲染已过期的签名地址。 */
function RecentReferenceAssetButton({
    asset,
    selectedUrlSet,
    selectedStorageKeySet,
    disabled,
    onSelect,
}: {
    asset: RecentReferenceAsset;
    selectedUrlSet: Set<string>;
    selectedStorageKeySet: Set<string>;
    disabled: boolean;
    onSelect: (asset: RecentReferenceAsset) => void;
}) {
    const translate = useTranslation();
    const { url, onError } = useMediaUrl({ storageKey: asset.storageKey, url: asset.url, kind: asset.kind === "image" ? "image" : "media" });
    const selected =
        selectedUrlSet.has(url) ||
        selectedUrlSet.has(asset.url) ||
        Boolean(asset.storageKey && selectedStorageKeySet.has(asset.storageKey));
    const isVideo = asset.kind === "video";
    const isAudio = asset.kind === "audio";
    const actionLabel = selected
        ? translate(isAudio ? "generation.addedAsReferenceAudio" : isVideo ? "generation.addedAsReferenceVideo" : "generation.addedAsReference")
        : translate(isAudio ? "generation.addReferenceAudio" : isVideo ? "generation.addReferenceVideo" : "generation.addReferenceImage");
    const buttonTitle = isAudio && asset.name ? `${actionLabel} · ${asset.name}` : actionLabel;
    return (
        <button
            type="button"
            className="relative aspect-square overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface)] transition hover:border-[var(--studio-action)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={disabled || selected}
            title={buttonTitle}
            aria-label={buttonTitle}
            onClick={() => onSelect({ ...asset, url })}
        >
            {isAudio ? (
                <span className="flex size-full flex-col items-center justify-center gap-1 bg-[var(--studio-surface-hover)] px-1 text-[var(--studio-ink)]">
                    <AudioLines className="size-4 shrink-0 text-[var(--studio-action)]" aria-hidden="true" />
                    <span className="max-w-full truncate text-[10px] leading-tight text-[var(--studio-muted)]">{asset.name || translate("generation.audio")}</span>
                </span>
            ) : isVideo ? (
                <>
                    {/* 加 #t=0.1 让浏览器直接取首帧当封面，否则只加载元数据时是黑块。 */}
                    <video src={url.includes("#") ? url : `${url}#t=0.1`} className="size-full object-cover" muted playsInline preload="metadata" onError={onError} />
                    <span className="pointer-events-none absolute bottom-1 left-1 grid size-4 place-items-center rounded-full bg-black/55 text-white">
                        <Play className="size-2.5" fill="currentColor" />
                    </span>
                </>
            ) : (
                <img src={url} alt={translate("generation.recentReferenceAssets")} className="size-full object-cover" loading="lazy" onError={onError} />
            )}
            {selected ? (
                <span className="absolute inset-0 grid place-items-center bg-black/45 text-white">
                    <Check className="size-4" strokeWidth={2.5} />
                </span>
            ) : null}
        </button>
    );
}
