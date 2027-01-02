"use client";

import { useEffect, useRef } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter } from "@/shared/lib/team-navigation";
import { viralCloneModes } from "@/features/viral-clone/modes";
import { getViralCloneTool, listViralCloneTemplates } from "@/services/api/viral-clone";

/** 爆款复刻入口：默认优先进入「复刻模板」广场，若已关闭则回退首个已上架自定义模式。 */
export default function ViralClonePage() {
    const router = useRouter();
    const redirected = useRef(false);

    const templatesProbe = useQuery({
        queryKey: ["viralCloneTemplatesProbe"],
        queryFn: () => listViralCloneTemplates({ page: 1, pageSize: 1 }),
        staleTime: 30000,
    });

    const queries = useQueries({
        queries: viralCloneModes.map((item) => ({
            queryKey: ["viralCloneTool", item.key],
            queryFn: () => getViralCloneTool(item.key),
            enabled: templatesProbe.isFetched && templatesProbe.data?.enabled === false,
        })),
    });

    useEffect(() => {
        if (redirected.current || !templatesProbe.isFetched) return;
        if (templatesProbe.data?.enabled !== false) {
            redirected.current = true;
            router.replace("/viral-clone/templates");
            return;
        }
        if (queries.some((q) => q.isPending)) return;
        redirected.current = true;
        const firstEnabled = viralCloneModes.find((_, index) => queries[index].data?.settings?.enabled === true);
        router.replace(firstEnabled ? "/viral-clone/tools/" + firstEnabled.key : "/viral-clone/overview");
    }, [queries, router, templatesProbe.data?.enabled, templatesProbe.isFetched]);

    return (
        <main className="studio-page flex h-full items-center justify-center text-sm text-[var(--studio-muted)]">
            正在进入爆款复刻…
        </main>
    );
}
