"use client";

import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { ArrowUpRight, Flame, History, Users } from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { viralCloneModes } from "@/features/viral-clone/modes";
import { getViralCloneTool } from "@/services/api/viral-clone";
import { CloneHistory } from "../clone-history";
import { CloneDetailDrawer } from "../clone-detail-drawer";

export default function ViralCloneOverviewPage() {
    const [detailJobId, setDetailJobId] = useState<string | null>(null);
    const queries = useQueries({
        queries: viralCloneModes.map((item) => ({
            queryKey: ["viralCloneTool", item.key],
            queryFn: () => getViralCloneTool(item.key),
        })),
    });

    const available = viralCloneModes.flatMap((item, index) => {
        const settings = queries[index].data?.settings;
        if (!settings?.enabled) return [];
        return [{ ...item, name: settings.name, description: settings.description, maxDurationSeconds: settings.maxDurationSeconds, maxShots: settings.maxShots }];
    });

    return (
        <main className="studio-page h-full overflow-y-auto px-5 pt-16 pb-8 md:px-10 md:pt-8">
            <div className="mx-auto max-w-6xl">
                <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-4">
                        <h1 className="studio-title flex items-center gap-2 text-2xl font-semibold">
                            <Flame className="size-6 text-[var(--studio-action)]" />爆款复刻
                        </h1>
                        <Link
                            href="/viral-clone/templates"
                            className="flex items-center gap-1.5 rounded-[8px] border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-1.5 text-sm font-medium text-[var(--studio-action)] hover:opacity-90"
                        >
                            复刻模板
                        </Link>
                        <Link
                            href="/viral-clone/blueprints"
                            className="flex items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-sm hover:bg-[var(--studio-surface)]"
                        >
                            爆款蓝图 / 批量
                        </Link>
                        <Link
                            href="/viral-clone/personas"
                            className="flex items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-sm hover:bg-[var(--studio-surface)]"
                        >
                            <Users size={16} />我的角色/商品
                        </Link>
                    </div>
                </div>

                {queries.some((q) => q.isPending) && <p className="text-sm text-[var(--studio-muted)]">正在加载复刻模式…</p>}
                {queries.some((q) => q.error) && <p role="alert" className="text-sm">部分复刻模式加载失败，请刷新重试。</p>}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {available.map((item) => (
                        <Link
                            key={item.key}
                            href={"/viral-clone/tools/" + item.key}
                            className="group overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] transition hover:border-[var(--studio-action)]"
                        >
                            <div className="aspect-[8/5] overflow-hidden bg-[var(--studio-surface)]">
                                <img
                                    src={"/viral-clone/" + item.key + ".webp"}
                                    alt={item.name}
                                    className="size-full object-cover transition-transform group-hover:scale-105"
                                />
                            </div>
                            <div className="p-4">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <span className="rounded-full bg-[var(--studio-primary-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--studio-action)]">
                                        {item.badge}
                                    </span>
                                    <span className="text-xs text-[var(--studio-muted)]">
                                        上限 {item.maxDurationSeconds}s · {item.maxShots > 1 ? `最多 ${item.maxShots} 镜` : "单镜"}
                                    </span>
                                </div>
                                <h2 className="studio-title flex items-center justify-between gap-2 text-base font-semibold">
                                    {item.name}
                                    <ArrowUpRight size={16} className="shrink-0 text-[var(--studio-muted)] group-hover:text-[var(--studio-action)]" />
                                </h2>
                                <p className="mt-1.5 text-xs leading-5 text-[var(--studio-muted)]">{item.description}</p>
                            </div>
                        </Link>
                    ))}
                </div>

                <h2 className="studio-title mt-10 mb-5 flex items-center gap-2 text-lg font-semibold">
                    <History className="size-5" />最近复刻作品
                </h2>
                <CloneHistory onOpenDetail={setDetailJobId} />
            </div>

            {detailJobId && (
                <CloneDetailDrawer
                    jobId={detailJobId}
                    onClose={() => setDetailJobId(null)}
                />
            )}
        </main>
    );
}
