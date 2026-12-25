"use client";

import type { ReactNode } from "react";
import Link, { useParams } from "@/shared/lib/team-navigation";
import { ArrowLeft, Flame, Users } from "lucide-react";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { normalizeScenarioToolKey } from "@/features/viral-clone/modes";
import { CloneTool } from "../clone-tool";
import "../../ecommerce/tools/workbench.css";

/**
 * 兼容旧路由 `/viral-clone/tools/[mode]`：
 * 移除多模式隐藏 DOM 保活（防止多 CloneHistory 重复触发合片），统一渲染单一工作台并映射场景预设。
 */
export default function ViralCloneToolsLayout({ children }: { children: ReactNode }) {
    const user = useUserStore((state) => state.user?.id);
    const team = useTeamStore((state) => state.team?.id);
    const { mode } = useParams<{ mode: string }>();
    const initialPreset = normalizeScenarioToolKey(mode);

    return (
        <>
            {children}
            <main
                key={user + "/" + team}
                className="studio-page flex h-full min-w-0 flex-col bg-[var(--studio-page)] pt-14 text-sm md:pt-0"
            >
                <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-panel)] px-5 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                        <Link
                            href="/viral-clone/overview"
                            className="flex shrink-0 items-center gap-1 text-xs text-[var(--studio-muted)] hover:text-[var(--studio-action)]"
                        >
                            <ArrowLeft size={14} />总览
                        </Link>
                        <Flame className="size-5 shrink-0 text-[var(--studio-action)]" />
                        <div className="min-w-0">
                            <h1 className="studio-title truncate text-base font-semibold">短视频一键复刻</h1>
                            <p className="truncate text-xs text-[var(--studio-muted)]">
                                统一工作台 · 自动识别镜头切点并匹配最优复刻路线
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <Link
                            href="/viral-clone/blueprints"
                            className="rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs hover:bg-[var(--studio-surface)]"
                        >
                            爆款蓝图 / 批量
                        </Link>
                        <Link
                            href="/viral-clone/personas"
                            className="flex items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs hover:bg-[var(--studio-surface)]"
                        >
                            <Users size={14} />我的角色/商品
                        </Link>
                    </div>
                </header>
                <div className="workbench-tool min-h-0 flex-1">
                    <CloneTool toolKey={initialPreset} unified />
                </div>
            </main>
        </>
    );
}
