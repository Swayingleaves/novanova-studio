"use client";

import { Loader2 } from "lucide-react";
import type { ComicDramaActiveOperation } from "../types";

type ShotSplitSkeletonProps = {
    viewMode: "list" | "grid" | "preview";
    operation?: ComicDramaActiveOperation | null;
};

const LIST_SKELETON_COUNT = 4;
const GRID_SKELETON_COUNT = 6;

/** AI 拆镜头进行中时在左侧分镜工作区展示的骨架屏，结构和真实视图保持一致。 */
export function ShotSplitSkeleton({ viewMode, operation }: ShotSplitSkeletonProps) {
    const hasProgress = Boolean(operation && operation.totalCount > 0);
    const totalCount = operation?.totalCount || 0;
    const completedCount = operation?.completedCount || 0;
    const percent = hasProgress ? Math.min(100, Math.round((completedCount / totalCount) * 100)) : 0;
    const runningItem = operation?.items.find((item) => item.status === "running");

    const title = operation?.title?.trim() || "正在 AI 拆分镜头…";
    const subtitle = hasProgress
        ? `已完成 ${completedCount}/${totalCount}${runningItem?.name ? ` · 当前：${runningItem.name}` : ""}`
        : "正在解析剧本并生成分镜草稿，请稍候…";

    return (
        <div
            data-shot-split-skeleton="true"
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="flex w-full flex-col gap-3"
        >
            {/* 顶部进度状态条 */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color-mix(in_srgb,var(--studio-action)_32%,var(--studio-line))] bg-[var(--studio-surface-raised)] px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--studio-action)_14%,transparent)] text-[var(--studio-action)]">
                        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--studio-ink)]">{title}</div>
                        <div className="truncate text-[11px] text-[var(--studio-muted)] tabular-nums">{subtitle}</div>
                    </div>
                </div>
                {hasProgress ? (
                    <div className="flex shrink-0 items-center gap-2.5">
                        <div className="h-1.5 w-28 overflow-hidden rounded-full bg-[var(--studio-line)]" aria-hidden="true">
                            <div
                                className="h-full rounded-full bg-[var(--studio-action)] transition-all duration-300 motion-reduce:transition-none"
                                style={{ width: `${Math.max(percent, 6)}%` }}
                            />
                        </div>
                        <span className="font-mono text-xs font-semibold text-[var(--studio-ink)] tabular-nums">
                            {completedCount}/{totalCount}
                        </span>
                    </div>
                ) : (
                    <span className="rounded-full bg-[var(--studio-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--studio-muted)]">
                        生成中…
                    </span>
                )}
            </div>

            {viewMode === "preview" ? (
                /* 成片预览骨架 */
                <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
                    <div className="relative flex min-h-[340px] flex-1 items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)]">
                        <div className="studio-skeleton studio-skeleton-media absolute inset-0 opacity-70" aria-hidden="true" />
                        <div className="relative z-10 flex flex-col items-center gap-2 px-4 text-center">
                            <div className="studio-skeleton min-h-0! h-4 w-40 rounded" aria-hidden="true" />
                            <div className="studio-skeleton min-h-0! h-3 w-56 rounded" aria-hidden="true" />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-4 py-2.5">
                        <div className="flex items-center gap-2">
                            <div className="studio-skeleton min-h-0! size-6 rounded" aria-hidden="true" />
                            <div className="studio-skeleton min-h-0! h-6 w-24 rounded" aria-hidden="true" />
                            <div className="studio-skeleton min-h-0! size-6 rounded" aria-hidden="true" />
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="studio-skeleton min-h-0! h-6 w-20 rounded" aria-hidden="true" />
                            <div className="studio-skeleton min-h-0! h-6 w-24 rounded" aria-hidden="true" />
                        </div>
                    </div>
                </div>
            ) : viewMode === "grid" ? (
                /* 故事板网格骨架 */
                <div className="grid w-full grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-hidden="true">
                    {Array.from({ length: GRID_SKELETON_COUNT }, (_, idx) => (
                        <div
                            key={idx}
                            className="flex flex-col overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)]"
                        >
                            <div className="p-2 pb-0">
                                <div className="aspect-video w-full overflow-hidden rounded-lg border border-[var(--studio-line)]">
                                    <div className="studio-skeleton studio-skeleton-media h-full w-full" />
                                </div>
                            </div>
                            <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                            <div className="studio-skeleton min-h-0! h-5 w-11 rounded" />
                                            <div className="studio-skeleton min-h-0! h-3.5 w-16 rounded" />
                                        </div>
                                        <div className="studio-skeleton min-h-0! h-5 w-14 rounded" />
                                    </div>
                                    <div className="space-y-1.5">
                                        <div className="studio-skeleton min-h-0! h-3 w-full rounded" />
                                        <div className="studio-skeleton min-h-0! h-3 w-4/5 rounded" />
                                    </div>
                                </div>
                                <div className="flex items-center justify-between gap-2 border-t border-[var(--studio-line)] pt-2">
                                    <div className="flex items-center gap-1.5">
                                        <div className="studio-skeleton min-h-0! size-6 rounded" />
                                        <div className="studio-skeleton min-h-0! h-3.5 w-14 rounded" />
                                    </div>
                                    <div className="studio-skeleton min-h-0! h-6 w-12 rounded" />
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                /* 分镜清单骨架（对齐四栏响应式布局） */
                <div className="flex w-full flex-col gap-2.5" aria-hidden="true">
                    {Array.from({ length: LIST_SKELETON_COUNT }, (_, idx) => (
                        <div
                            key={idx}
                            className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3"
                        >
                            {/* 顶部元信息与操作条骨架 */}
                            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--studio-line)] pb-2">
                                <div className="flex items-center gap-2">
                                    <div className="studio-skeleton min-h-0! h-4 w-8 rounded" />
                                    <div className="studio-skeleton min-h-0! h-5 w-12 rounded" />
                                    <div className="studio-skeleton min-h-0! h-4 w-10 rounded" />
                                    <div className="studio-skeleton min-h-0! h-5 w-16 rounded" />
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <div className="studio-skeleton min-h-0! h-6 w-16 rounded" />
                                    <div className="studio-skeleton min-h-0! h-6 w-12 rounded" />
                                    <div className="studio-skeleton min-h-0! size-6 rounded" />
                                </div>
                            </div>

                            {/* 四栏内容骨架 */}
                            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[176px_minmax(0,1.4fr)_minmax(200px,0.85fr)] 2xl:grid-cols-[188px_minmax(0,1.45fr)_minmax(220px,0.85fr)_minmax(260px,1fr)]">
                                {/* 第 1 栏：画面预览槽 */}
                                <div className="aspect-video w-full overflow-hidden rounded-lg border border-[var(--studio-line)]">
                                    <div className="studio-skeleton studio-skeleton-media h-full w-full" />
                                </div>

                                {/* 第 2 栏：画面描述、对白与运镜 */}
                                <div className="min-w-0 space-y-2">
                                    <div className="studio-skeleton min-h-0! h-3 w-20 rounded" />
                                    <div className="studio-skeleton min-h-0! h-3.5 w-full rounded" />
                                    <div className="studio-skeleton min-h-0! h-3.5 w-11/12 rounded" />
                                    <div className="studio-skeleton min-h-0! h-3.5 w-3/4 rounded" />
                                </div>

                                {/* 第 3 栏：关联资产与氛围 */}
                                <div className="min-w-0 space-y-2 border-t border-[var(--studio-line)] pt-2 lg:border-l lg:border-t-0 lg:pl-3.5 lg:pt-0">
                                    <div className="studio-skeleton min-h-0! h-3 w-20 rounded" />
                                    <div className="flex items-center gap-1.5">
                                        <div className="studio-skeleton min-h-0! h-6 w-14 rounded-full!" />
                                        <div className="studio-skeleton min-h-0! h-6 w-14 rounded-full!" />
                                    </div>
                                    <div className="studio-skeleton min-h-0! h-3 w-4/5 rounded" />
                                </div>

                                {/* 第 4 栏：最终视频提示词 */}
                                <div className="min-w-0 space-y-2 border-t border-[var(--studio-line)] pt-2 lg:col-span-3 2xl:col-span-1 2xl:border-l 2xl:border-t-0 2xl:pl-3.5 2xl:pt-0">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="studio-skeleton min-h-0! h-3 w-24 rounded" />
                                        <div className="studio-skeleton min-h-0! h-5 w-16 rounded" />
                                    </div>
                                    <div className="studio-skeleton min-h-0! h-3 w-full rounded" />
                                    <div className="studio-skeleton min-h-0! h-3 w-5/6 rounded" />
                                    <div className="studio-skeleton min-h-0! h-3 w-2/3 rounded" />
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
