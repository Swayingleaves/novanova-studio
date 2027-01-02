"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button, Drawer, Input, Segmented } from "antd";
import {
    AlertCircle,
    ArrowUpRight,
    Clapperboard,
    Film,
    Flame,
    Loader2,
    Menu,
    Search,
    SearchX,
    VolumeX,
} from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import {
    listViralCloneJobs,
    listViralCloneTemplates,
    type PublicCloneTemplate,
    type TemplateSort,
} from "@/services/api/viral-clone";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { ViralCloneShell } from "../viral-clone-shell";
import { CloneHistory } from "../clone-history";
import { CloneDetailDrawer, viralCloneHistoryKey } from "../clone-detail-drawer";
import { TemplateCloneModal } from "./template-clone-modal";

const PAGE_SIZE = 24;

function formatDuration(ms: number) {
    const totalSec = Math.max(1, Math.round(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, "0")}`;
}

function formatUseCount(count: number) {
    if (count >= 10000) return `${(count / 10000).toFixed(1)}w`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
    return `${count} 次`;
}

export default function ViralCloneTemplatesPage() {
    const userId = useUserStore((state) => state.user?.id);
    const teamId = useTeamStore((state) => state.team?.id);
    return <TemplatesSquare key={`${userId}/${teamId}`} />;
}

function TemplatesSquare() {
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const [keywordInput, setKeywordInput] = useState("");
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState("");
    const [sort, setSort] = useState<TemplateSort>("recommended");
    const [selectedTemplate, setSelectedTemplate] = useState<PublicCloneTemplate | null>(null);
    const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
    const [detailJobId, setDetailJobId] = useState<string | null>(null);

    // 桌面端单实例悬停静音预览控制。
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [playingId, setPlayingId] = useState<string | null>(null);
    const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const loadMoreRef = useRef<HTMLDivElement | null>(null);

    // 300ms 搜索防抖。
    useEffect(() => {
        const timer = setTimeout(() => setKeyword(keywordInput.trim()), 300);
        return () => clearTimeout(timer);
    }, [keywordInput]);

    const templatesQuery = useInfiniteQuery({
        queryKey: ["viralClonePublicTemplates", keyword, category, sort],
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
            listViralCloneTemplates({
                keyword,
                category,
                sort,
                page: pageParam,
                pageSize: PAGE_SIZE,
            }),
        getNextPageParam: (lastPage) =>
            lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
    });

    // 顶层共享缓存轻量同步「我的作品」进行中角标数。
    const jobsBadgeQuery = useQuery({
        queryKey: [...viralCloneHistoryKey(), "", "", 1],
        queryFn: () => listViralCloneJobs("", "", 1),
        refetchInterval: (q) => (q.state.data?.active ? 3000 : false),
    });
    const activeBadgeCount = (jobsBadgeQuery.data?.active || 0) + (jobsBadgeQuery.data?.waiting || 0);

    const items = useMemo(
        () => templatesQuery.data?.pages.flatMap((page) => page.items) || [],
        [templatesQuery.data?.pages],
    );
    const firstPage = templatesQuery.data?.pages[0];
    const categories = firstPage?.categories || [];
    const total = firstPage?.total || 0;
    const hubDisabled = firstPage?.enabled === false;
    const hasFilter = Boolean(keyword || category);

    // 触底自动加载下一页。
    useEffect(() => {
        const node = loadMoreRef.current;
        if (!node || !templatesQuery.hasNextPage || templatesQuery.isFetchingNextPage) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) {
                    void templatesQuery.fetchNextPage();
                }
            },
            { root: scrollContainerRef.current, rootMargin: "240px" },
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [templatesQuery.fetchNextPage, templatesQuery.hasNextPage, templatesQuery.isFetchingNextPage, items.length]);

    function stopHoverPreview() {
        if (hoverTimerRef.current) {
            clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = null;
        }
        setHoveredId(null);
        setPlayingId(null);
    }

    function startHoverPreview(id: string) {
        if (typeof window === "undefined") return;
        const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (!canHover || reduced) return;
        stopHoverPreview();
        hoverTimerRef.current = setTimeout(() => {
            setHoveredId(id);
        }, 300);
    }

    useEffect(() => {
        return () => {
            if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
        };
    }, []);

    return (
        <ViralCloneShell
            activeKey="templates"
            mobileOpen={mobileNavOpen}
            onMobileClose={() => setMobileNavOpen(false)}
        >
            <div
                ref={scrollContainerRef}
                onScroll={stopHoverPreview}
                className="h-full overflow-y-auto"
            >
                <div className="mx-auto w-full max-w-[1480px] px-5 pt-5 pb-12 sm:px-8 md:pt-8">
                    {/* 第一层：透明融入背景的纯净标题区，仅此层预留右上角全局浮动栏安全区 */}
                    <header className="flex items-start gap-2.5 md:pr-[var(--studio-floating-actions-width,24rem)]">
                        <button
                            type="button"
                            aria-label="打开爆款复刻导航"
                            onClick={() => setMobileNavOpen(true)}
                            className="-ml-2 flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)] xl:hidden"
                        >
                            <Menu size={18} />
                        </button>
                        <div className="min-w-0">
                            <h1 className="text-2xl leading-8 font-semibold text-[var(--studio-ink)]">
                                复刻模板
                            </h1>
                            <p className="mt-1 text-sm text-[var(--studio-muted)]">
                                挑选爆款视频模板，上传参考图片即可一键生成同款
                            </p>
                        </div>
                    </header>

                    {/* 第二层：无黑块轻盈控制条（无分类时搜索与排序左起排布，杜绝大片空洞） */}
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)]/70 pb-4">
                        {categories.length > 0 ? (
                            <div className="hide-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-0.5">
                                {[{ name: "", count: total }, ...categories].map((cat) => {
                                    const active = category === cat.name;
                                    return (
                                        <button
                                            key={cat.name || "__all__"}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setCategory(cat.name)}
                                            className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs! transition-colors ${
                                                active
                                                    ? "border-[var(--studio-action)] bg-[var(--studio-action)] font-semibold text-[var(--studio-action-foreground)]!"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-surface)] font-medium text-[var(--studio-text)]! hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                                            }`}
                                        >
                                            {cat.name || "全部"}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
                                <div className="w-full sm:w-64">
                                    <Input
                                        allowClear
                                        value={keywordInput}
                                        onChange={(e) => setKeywordInput(e.target.value)}
                                        placeholder="搜索模板名称或场景…"
                                        prefix={<Search size={15} className="text-[var(--studio-muted)]" />}
                                    />
                                </div>
                                <Segmented
                                    value={sort}
                                    onChange={(val) => setSort(val as TemplateSort)}
                                    options={[
                                        { label: "推荐", value: "recommended" },
                                        { label: "最热", value: "hot" },
                                        { label: "最新", value: "latest" },
                                    ]}
                                />
                            </div>
                        )}

                        <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-2.5 sm:w-auto">
                            {categories.length > 0 && (
                                <>
                                    <div className="w-full sm:w-56 lg:w-64">
                                        <Input
                                            allowClear
                                            value={keywordInput}
                                            onChange={(e) => setKeywordInput(e.target.value)}
                                            placeholder="搜索模板名称或场景…"
                                            prefix={<Search size={15} className="text-[var(--studio-muted)]" />}
                                        />
                                    </div>
                                    <Segmented
                                        value={sort}
                                        onChange={(val) => setSort(val as TemplateSort)}
                                        options={[
                                            { label: "推荐", value: "recommended" },
                                            { label: "最热", value: "hot" },
                                            { label: "最新", value: "latest" },
                                        ]}
                                    />
                                </>
                            )}

                            <button
                                type="button"
                                onClick={() => setHistoryDrawerOpen(true)}
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-3 text-xs! font-medium whitespace-nowrap text-[var(--studio-ink)]! transition-colors hover:border-[var(--studio-action)] hover:text-[var(--studio-action)]!"
                            >
                                <Film size={14} />
                                <span>我的作品</span>
                                {activeBadgeCount > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--studio-action)]">
                                        <span className="size-1.5 animate-pulse rounded-full bg-[var(--studio-action)] motion-reduce:animate-none" />
                                        {activeBadgeCount}
                                    </span>
                                )}
                            </button>
                        </div>
                    </div>

                    {/* 内容主体 */}
                    {hubDisabled ? (
                        <div className="studio-empty mt-6 flex min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
                            <Clapperboard size={36} strokeWidth={1.4} className="text-[var(--studio-muted)]" />
                            <strong className="text-sm font-semibold text-[var(--studio-ink)]">
                                复刻模板入口暂未开放
                            </strong>
                            <p className="text-xs text-[var(--studio-muted)]">
                                可前往自定义复刻模式上传任意参考视频进行创作
                            </p>
                            <Link href="/viral-clone/tools/singleShot">
                                <Button type="primary">前往自定义复刻</Button>
                            </Link>
                        </div>
                    ) : templatesQuery.isPending ? (
                        <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-5 2xl:grid-cols-6">
                            {Array.from({ length: 12 }).map((_, idx) => (
                                <div
                                    key={idx}
                                    className="studio-skeleton studio-skeleton-media aspect-[9/16] rounded-[8px] border border-[var(--studio-line)]"
                                />
                            ))}
                        </div>
                    ) : templatesQuery.isError ? (
                        <div className="studio-empty mt-6 flex min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-center">
                            <AlertCircle size={34} className="text-[var(--studio-danger)]" />
                            <p role="alert" className="text-sm text-[var(--studio-text)]">
                                {(templatesQuery.error as Error).message || "加载复刻模板失败"}
                            </p>
                            <Button onClick={() => void templatesQuery.refetch()}>重新加载</Button>
                        </div>
                    ) : items.length === 0 ? (
                        <div className="studio-empty mt-6 flex min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
                            {hasFilter ? (
                                <>
                                    <SearchX size={34} strokeWidth={1.4} className="text-[var(--studio-muted)]" />
                                    <strong className="text-sm font-semibold text-[var(--studio-ink)]">
                                        未找到匹配的复刻模板
                                    </strong>
                                    <Button
                                        onClick={() => {
                                            setKeywordInput("");
                                            setKeyword("");
                                            setCategory("");
                                        }}
                                    >
                                        清空筛选条件
                                    </Button>
                                </>
                            ) : (
                                <>
                                    <Clapperboard size={36} strokeWidth={1.4} className="text-[var(--studio-muted)]" />
                                    <strong className="text-sm font-semibold text-[var(--studio-ink)]">
                                        暂无可用复刻模板
                                    </strong>
                                    <p className="text-xs text-[var(--studio-muted)]">
                                        暂未上架预设模板，可直接使用自定义模式上传参考视频复刻
                                    </p>
                                    <Link href="/viral-clone/tools/singleShot">
                                        <Button type="primary">前往自定义复刻</Button>
                                    </Link>
                                </>
                            )}
                        </div>
                    ) : (
                        <>
                            <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-5 2xl:grid-cols-6">
                                {items.map((item) => {
                                    const isHovered = hoveredId === item.id;
                                    const isPlaying = playingId === item.id;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onMouseEnter={() => startHoverPreview(item.id)}
                                            onMouseLeave={stopHoverPreview}
                                            onClick={() => {
                                                stopHoverPreview();
                                                setSelectedTemplate(item);
                                            }}
                                            className="group relative aspect-[9/16] w-full cursor-pointer overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)] text-left transition-[transform,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-[var(--studio-action)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                                        >
                                            {item.coverUrl ? (
                                                <img
                                                    src={item.coverUrl}
                                                    alt={item.title}
                                                    loading="lazy"
                                                    className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                                />
                                            ) : (
                                                <div className="grid size-full place-content-center text-[var(--studio-muted)]">
                                                    <Clapperboard size={28} strokeWidth={1.4} />
                                                </div>
                                            )}

                                            {isHovered && item.sourceVideoUrl && (
                                                <video
                                                    src={item.sourceVideoUrl}
                                                    muted
                                                    loop
                                                    playsInline
                                                    autoPlay
                                                    preload="metadata"
                                                    onPlaying={() => setPlayingId(item.id)}
                                                    className={`absolute inset-0 size-full object-cover transition-opacity duration-200 ${
                                                        isPlaying ? "opacity-100" : "opacity-0"
                                                    }`}
                                                />
                                            )}

                                            {/* 顶部角标：分类（有值才显）、时长与静音预览状态 */}
                                            {item.category && (
                                                <span className="pointer-events-none absolute top-2 left-2 max-w-[60%] truncate rounded-[4px] bg-black/50 px-1.5 py-0.5 text-[11px] font-medium text-white/92 backdrop-blur-[6px]">
                                                    {item.category}
                                                </span>
                                            )}
                                            <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1">
                                                {isHovered && (
                                                    <span className="flex size-5 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-[6px]">
                                                        {isPlaying ? (
                                                            <VolumeX size={11} />
                                                        ) : (
                                                            <Loader2 size={11} className="animate-spin" />
                                                        )}
                                                    </span>
                                                )}
                                                <span className="rounded-[4px] bg-black/55 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-[6px]">
                                                    {formatDuration(item.durationMs)}
                                                </span>
                                            </div>

                                            {/* 底部自然暗渐隐信息层 */}
                                            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/38 to-transparent px-3 pt-12 pb-2.5">
                                                <span className="block truncate text-[13px]! leading-5 font-semibold text-white!">
                                                    {item.title}
                                                </span>
                                                <div className="mt-1 flex items-center justify-between gap-2 text-[11px]! leading-4 text-white/78!">
                                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                                        {item.useCount > 0 ? (
                                                            <>
                                                                <Flame size={11} />
                                                                {formatUseCount(item.useCount)}
                                                            </>
                                                        ) : (
                                                            "最新上架"
                                                        )}
                                                    </span>
                                                    <span className="inline-flex translate-x-1 items-center gap-0.5 font-medium text-white! opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100 motion-reduce:transition-none">
                                                        复刻 <ArrowUpRight size={12} />
                                                    </span>
                                                </div>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* 仅在翻页中、存在下一页或已翻页时才展示底部提示，避免冷启动少量模板冷清 */}
                            <div ref={loadMoreRef} className="mt-6 flex items-center justify-center">
                                {templatesQuery.isFetchingNextPage ? (
                                    <span className="inline-flex items-center gap-2 text-xs text-[var(--studio-muted)]">
                                        <Loader2 size={14} className="animate-spin" />
                                        正在加载更多模板…
                                    </span>
                                ) : templatesQuery.hasNextPage ? (
                                    <Button onClick={() => void templatesQuery.fetchNextPage()}>
                                        加载更多
                                    </Button>
                                ) : (templatesQuery.data?.pages.length ?? 0) > 1 ? (
                                    <span className="text-xs text-[var(--studio-faint)]">
                                        已展示全部 {total} 个模板
                                    </span>
                                ) : null}
                            </div>
                        </>
                    )}
                </div>
            </div>

            <TemplateCloneModal
                template={selectedTemplate}
                onClose={() => setSelectedTemplate(null)}
                onOpenDetail={(jobId) => {
                    setSelectedTemplate(null);
                    setDetailJobId(jobId);
                }}
            />

            <Drawer
                open={historyDrawerOpen}
                onClose={() => setHistoryDrawerOpen(false)}
                placement="right"
                size="large"
                styles={{ wrapper: { width: "min(92vw, 680px)" } }}
                title="我的复刻作品"
            >
                <div className="@container">
                    <CloneHistory
                        toolKey=""
                        onOpenDetail={(jobId) => setDetailJobId(jobId)}
                    />
                </div>
            </Drawer>

            {detailJobId && (
                <CloneDetailDrawer
                    jobId={detailJobId}
                    onClose={() => setDetailJobId(null)}
                />
            )}
        </ViralCloneShell>
    );
}
