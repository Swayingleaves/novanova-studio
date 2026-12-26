"use client";

import { useEffect, useRef } from "react";
import { useQueries } from "@tanstack/react-query";
import { useRouter } from "@/shared/lib/team-navigation";
import { viralCloneModes } from "@/features/viral-clone/modes";
import { getViralCloneTool } from "@/services/api/viral-clone";

/** 爆款复刻入口：优先跳转到第一个已上架的复刻模式，全部下架时进入总览页。 */
export default function ViralClonePage() {
    const router = useRouter();
    const redirected = useRef(false);
    const queries = useQueries({
        queries: viralCloneModes.map((item) => ({
            queryKey: ["viralCloneTool", item.key],
            queryFn: () => getViralCloneTool(item.key),
        })),
    });
    const pending = queries.some((query) => query.isPending);

    useEffect(() => {
        if (pending || redirected.current) return;
        redirected.current = true;
        const firstEnabled = viralCloneModes.find((_, index) => queries[index].data?.settings?.enabled === true);
        router.replace(firstEnabled ? "/viral-clone/tools/" + firstEnabled.key : "/viral-clone/overview");
    }, [pending, queries, router]);

    return (
        <main className="studio-page flex h-full items-center justify-center bg-[var(--studio-page)] text-sm text-[var(--studio-muted)]">
            正在进入爆款复刻…
        </main>
    );
}
