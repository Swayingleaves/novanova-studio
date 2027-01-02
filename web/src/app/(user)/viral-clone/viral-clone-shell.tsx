"use client";

import { type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { Drawer } from "antd";
import { ArrowLeft, Layers, LayoutGrid, Users, X } from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { viralCloneGroups, viralCloneModes, type ViralCloneKey } from "@/features/viral-clone/modes";
import { getViralCloneTool } from "@/services/api/viral-clone";
import "../ecommerce/tools/workbench.css";

/** 爆款复刻共享左侧导航壳（桌面常驻侧栏 + 移动端 Ant Design 抽屉）。 */
export function ViralCloneShell({
    activeKey,
    mobileOpen,
    onMobileClose,
    children,
}: {
    activeKey: ViralCloneKey | "templates";
    mobileOpen: boolean;
    onMobileClose: () => void;
    children: ReactNode;
}) {
    const queries = useQueries({
        queries: viralCloneModes.map((item) => ({
            queryKey: ["viralCloneTool", item.key],
            queryFn: () => getViralCloneTool(item.key),
        })),
    });

    const tools = viralCloneModes.map((item, index) => ({
        ...item,
        ...queries[index].data?.settings,
    }));

    const isTemplatesActive = activeKey === "templates";

    const navigation = (
        <nav aria-label="爆款复刻导航" className="workbench-navigation px-3 py-4">
            <div className="mb-4 flex items-center justify-between px-2">
                <Link
                    href="/viral-clone/overview"
                    title="查看全部复刻模式和最近作品"
                    className="flex items-center gap-2 font-semibold text-[var(--studio-ink)] transition-colors hover:text-[var(--studio-action)]"
                >
                    <ArrowLeft size={16} />
                    <span>爆款复刻</span>
                </Link>
                <button
                    type="button"
                    className="cursor-pointer rounded-md p-1.5 text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] xl:hidden"
                    aria-label="关闭导航"
                    onClick={onMobileClose}
                >
                    <X size={18} />
                </button>
            </div>

            {/* 置顶核心入口：复刻模板 */}
            <Link
                href="/viral-clone/templates"
                aria-current={isTemplatesActive ? "page" : undefined}
                onClick={onMobileClose}
                className={`flex items-center gap-2.5 rounded-[8px] border px-2.5 py-2.5 transition-colors ${
                    isTemplatesActive
                        ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-action)] shadow-[inset_3px_0_0_var(--studio-action)]"
                        : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-ink)] hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-hover)]"
                }`}
            >
                <span
                    className={`flex size-8 shrink-0 items-center justify-center rounded-md ${
                        isTemplatesActive
                            ? "bg-[var(--studio-action)] text-[var(--studio-action-foreground)]"
                            : "bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]"
                    }`}
                >
                    <LayoutGrid size={17} />
                </span>
                <span className="min-w-0">
                    <strong className="block truncate text-sm font-semibold">复刻模板</strong>
                    <span className="block truncate text-[11px] text-[var(--studio-muted)]">
                        选爆款·换人一键成片
                    </span>
                </span>
            </Link>

            <div className="mt-2.5 space-y-1.5">
                <Link
                    href="/viral-clone/personas"
                    onClick={onMobileClose}
                    className="flex items-center gap-2 rounded-[8px] border border-[var(--studio-line)] px-3 py-2 text-sm text-[var(--studio-text)] transition-colors hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]"
                >
                    <Users size={16} />
                    <span>我的角色/商品</span>
                </Link>
                <Link
                    href="/viral-clone/blueprints"
                    onClick={onMobileClose}
                    className="flex items-center gap-2 rounded-[8px] border border-[var(--studio-line)] px-3 py-2 text-sm text-[var(--studio-text)] transition-colors hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]"
                >
                    <Layers size={16} />
                    <span>爆款蓝图 / 批量</span>
                </Link>
            </div>

            <div className="mt-4 border-t border-[var(--studio-line)] pt-2">
                {viralCloneGroups.map((group) => (
                    <section key={group.name}>
                        <h2 className="mt-4 mb-1 px-2 text-xs font-medium text-[var(--studio-muted)]">
                            {group.name}
                        </h2>
                        {group.keys.map((key) => {
                            const item = tools.find((t) => t.key === key);
                            if (item && item.enabled === false) return null;
                            const active = key === activeKey;
                            return (
                                <Link
                                    key={key}
                                    href={"/viral-clone/tools/" + key}
                                    aria-current={active ? "page" : undefined}
                                    onClick={onMobileClose}
                                    className="flex items-center gap-2.5 rounded-[8px] p-2 transition-colors hover:bg-[var(--studio-surface-hover)]"
                                >
                                    <img
                                        src={"/viral-clone/" + key + ".webp"}
                                        alt=""
                                        className="size-9 shrink-0 rounded-[8px] object-cover"
                                    />
                                    <span className="min-w-0">
                                        <strong className="block truncate text-sm font-medium text-[var(--studio-ink)]">
                                            {item?.name || key}
                                        </strong>
                                        <span
                                            title={item?.description || item?.summary}
                                            className="block truncate text-xs text-[var(--studio-muted)]"
                                        >
                                            {item?.description || item?.summary}
                                        </span>
                                    </span>
                                </Link>
                            );
                        })}
                    </section>
                ))}
            </div>
            {queries.some((q) => q.isError) && (
                <p role="alert" className="mt-3 px-2 text-xs text-[var(--studio-danger)]">
                    部分模式加载失败
                </p>
            )}
        </nav>
    );

    return (
        <main className="studio-page flex h-full min-w-0 pt-14 text-sm md:pt-0">
            <aside className="hidden w-[clamp(240px,16vw,280px)] shrink-0 overflow-y-auto border-r border-[var(--studio-line)] bg-[var(--studio-panel)] xl:block">
                {navigation}
            </aside>
            <Drawer
                open={mobileOpen}
                onClose={onMobileClose}
                placement="left"
                size={280}
                closable={false}
                styles={{ body: { padding: 0 }, wrapper: { width: 280 } }}
                className="xl:hidden"
            >
                {navigation}
            </Drawer>
            <div className="min-w-0 flex-1">{children}</div>
        </main>
    );
}
