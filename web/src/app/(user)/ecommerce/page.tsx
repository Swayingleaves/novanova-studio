"use client";

import { useEffect, useRef } from "react";
import { useQueries } from "@tanstack/react-query";
import { useRouter } from "@/shared/lib/team-navigation";
import { creationTools } from "@/features/ecommerce/creation-tools";
import { getProductImageTool } from "@/services/api/ecommerce";

/** 电商工具箱入口：优先跳转到第一个已上架的创作工具，全部下架时进入总览页。 */
export default function EcommercePage() {
    const router = useRouter();
    const redirected = useRef(false);
    const queries = useQueries({
        queries: creationTools.map((item) => ({
            queryKey: ["productImageTool", item.key],
            queryFn: () => getProductImageTool(item.key),
        })),
    });
    const pending = queries.some((query) => query.isPending);

    useEffect(() => {
        if (pending || redirected.current) return;
        redirected.current = true;
        const firstEnabled = creationTools.find((_, index) => queries[index].data?.settings?.enabled === true);
        router.replace(firstEnabled ? "/ecommerce/tools/" + firstEnabled.key : "/ecommerce/overview");
    }, [pending, queries, router]);

    return (
        <main className="studio-page flex h-full items-center justify-center bg-[var(--studio-page)] text-sm text-[var(--studio-muted)]">
            正在进入电商工具箱…
        </main>
    );
}
