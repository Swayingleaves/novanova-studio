"use client";

import { useState } from "react";
import { Popover } from "antd";
import { FolderOpen, Layers, Loader2, Plus, Upload } from "lucide-react";

import { COMIC_DRAMA_ASSET_TYPE_LABELS } from "../lib/link-library-asset";
import type { ComicDramaAssetType } from "../types";

type ShotAssetAddButtonProps = {
    assetType: ComicDramaAssetType;
    size?: "sm" | "md";
    loading?: boolean;
    disabled?: boolean;
    onPickFromProject: () => void;
    onPickFromLibrary: () => void;
    onCreateAndUpload: () => void;
};

/** 镜头关联资产区域的「+」按钮：鼠标悬停（或点击）弹出「从当前项目资产库选择 / 从全局资产库选择 / 新建并上传」三入口。 */
export function ShotAssetAddButton({
    assetType,
    size = "sm",
    loading = false,
    disabled = false,
    onPickFromProject,
    onPickFromLibrary,
    onCreateAndUpload,
}: ShotAssetAddButtonProps) {
    const [open, setOpen] = useState(false);
    const label = COMIC_DRAMA_ASSET_TYPE_LABELS[assetType];
    const sizeClass = size === "md" ? "size-9 rounded-md" : "size-7 rounded";
    const iconClass = size === "md" ? "size-4" : "size-3.5";

    const content = (
        <div
            className="flex min-w-[176px] flex-col gap-0.5 p-0.5"
            onClick={(e) => e.stopPropagation()}
        >
            <button
                type="button"
                disabled={disabled || loading}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    onPickFromProject();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs! font-medium text-[var(--studio-ink)]! transition-colors hover:bg-[var(--studio-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
                <Layers className="size-3.5 shrink-0 text-[var(--studio-action)]" />
                <span>从当前项目资产库选择</span>
            </button>
            <button
                type="button"
                disabled={disabled || loading}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    onPickFromLibrary();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs! font-medium text-[var(--studio-ink)]! transition-colors hover:bg-[var(--studio-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
                <FolderOpen className="size-3.5 shrink-0 text-[var(--studio-muted)]" />
                <span>从全局资产库选择</span>
            </button>
            <button
                type="button"
                disabled={disabled || loading}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    onCreateAndUpload();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs! font-medium text-[var(--studio-ink)]! transition-colors hover:bg-[var(--studio-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
                <Upload className="size-3.5 shrink-0 text-[var(--studio-muted)]" />
                <span>新建并上传</span>
            </button>
        </div>
    );

    return (
        <Popover
            content={content}
            trigger={["hover", "click"]}
            placement="bottomLeft"
            open={disabled || loading ? false : open}
            onOpenChange={(next) => setOpen(disabled || loading ? false : next)}
            styles={{ container: { padding: 4 } }}
            mouseEnterDelay={0.08}
            mouseLeaveDelay={0.15}
        >
            <button
                type="button"
                disabled={disabled || loading}
                onClick={(e) => e.stopPropagation()}
                aria-label={`添加${label}资产`}
                className={`flex ${sizeClass} shrink-0 cursor-pointer items-center justify-center border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]! disabled:cursor-wait disabled:opacity-60`}
            >
                {loading ? <Loader2 className={`${iconClass} animate-spin`} /> : <Plus className={iconClass} />}
            </button>
        </Popover>
    );
}
