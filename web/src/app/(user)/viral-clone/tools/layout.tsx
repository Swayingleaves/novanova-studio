"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { Menu } from "lucide-react";
import { useParams } from "@/shared/lib/team-navigation";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { viralCloneModes, type ViralCloneKey } from "@/features/viral-clone/modes";
import { getViralCloneTool } from "@/services/api/viral-clone";
import { CloneTool } from "../clone-tool";
import { ViralCloneShell } from "../viral-clone-shell";
import "../../ecommerce/tools/workbench.css";

export default function ViralCloneToolsLayout({ children }: { children: ReactNode }) {
    const user = useUserStore((state) => state.user?.id);
    const team = useTeamStore((state) => state.team?.id);
    return (
        <>
            {children}
            <Workbench key={user + "/" + team} />
        </>
    );
}

/** 爆款复刻自定义模式工作台（复用共享左侧导航壳，仅渲染当前激活模式）。 */
function Workbench() {
    const { mode } = useParams<{ mode: string }>();
    const [mobileOpen, setMobileOpen] = useState(false);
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
    const current = tools.find((item) => item.key === mode);

    useEffect(() => {
        setMobileOpen(false);
    }, [mode]);

    if (!current) return null;

    return (
        <ViralCloneShell
            activeKey={current.key as ViralCloneKey}
            mobileOpen={mobileOpen}
            onMobileClose={() => setMobileOpen(false)}
        >
            <div key={current.key} className="workbench-tool h-full">
                <header className="flex min-w-0 items-center gap-3 px-4 py-3">
                    <button
                        type="button"
                        className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)] xl:hidden"
                        aria-label="打开爆款复刻导航"
                        onClick={() => setMobileOpen(true)}
                    >
                        <Menu size={18} />
                    </button>
                    <img
                        src={"/viral-clone/" + current.key + ".webp"}
                        alt=""
                        className="size-9 shrink-0 rounded-[8px] object-cover"
                    />
                    <div className="min-w-0">
                        <h1 className="truncate font-semibold text-[var(--studio-ink)]">{current.name}</h1>
                        <p className="truncate text-xs text-[var(--studio-muted)]">
                            {current.description || current.summary}
                        </p>
                    </div>
                </header>
                <CloneTool toolKey={current.key as ViralCloneKey} />
            </div>
        </ViralCloneShell>
    );
}
