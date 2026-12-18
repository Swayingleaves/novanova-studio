"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { createStore, useStore } from "zustand";
import { ArrowLeft, Menu, Users, X } from "lucide-react";
import Link, { useParams } from "@/shared/lib/team-navigation";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { viralCloneGroups, viralCloneModes, type ViralCloneKey } from "@/features/viral-clone/modes";
import { getViralCloneTool } from "@/services/api/viral-clone";
import { CloneTool } from "../clone-tool";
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

function Workbench() {
    const { mode } = useParams<{ mode: string }>();
    const dialog = useRef<HTMLDialogElement>(null);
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

    const [session] = useState(() =>
        createStore(() => ({
            editors: { [mode]: typeof window === "undefined" ? "" : window.location.search },
        })),
    );
    const editors = useStore(session, (state) => state.editors);

    useEffect(() => {
        dialog.current?.close();
        const search = window.location.search;
        session.setState(({ editors }) => ({
            editors: { ...editors, [mode]: search || editors[mode] || "" },
        }));
    }, [mode, session]);

    const navigation = (
        <nav aria-label="爆款复刻模式" className="workbench-navigation px-3 py-4">
            <div className="mb-5 flex items-center justify-between px-2">
                <Link
                    href="/viral-clone/overview"
                    title="查看全部复刻模式和最近作品"
                    className="flex items-center gap-2 font-semibold"
                >
                    <ArrowLeft size={16} />爆款复刻
                </Link>
                <button
                    type="button"
                    className="cursor-pointer xl:hidden"
                    aria-label="关闭模式导航"
                    onClick={() => dialog.current?.close()}
                >
                    <X size={18} />
                </button>
            </div>
            <Link
                href="/viral-clone/personas"
                className="flex items-center gap-2 rounded-lg border border-[var(--studio-line)] px-3 py-2.5 hover:bg-[var(--studio-surface-raised)]"
            >
                <Users size={16} />我的角色/商品
            </Link>
            {viralCloneGroups.map((group) => (
                <section key={group.name}>
                    <h2 className="mt-5 mb-1 px-2 text-xs font-medium text-[var(--studio-muted)]">
                        {group.name}
                    </h2>
                    {group.keys.map((key) => {
                        const item = tools.find((t) => t.key === key);
                        if (item && item.enabled === false) return null;
                        return (
                            <Link
                                key={key}
                                href={"/viral-clone/tools/" + key}
                                aria-current={key === mode ? "page" : undefined}
                                onClick={() => dialog.current?.close()}
                                className="flex items-center gap-2.5 rounded-lg p-2 hover:bg-[var(--studio-surface-raised)]"
                            >
                                <img src={"/viral-clone/" + key + ".webp"} alt="" className="size-9 shrink-0 rounded-lg object-cover" />
                                <span className="min-w-0">
                                    <strong className="studio-title block truncate">{item?.name || key}</strong>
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
            {queries.some((q) => q.isError) && <p role="alert" className="mt-3 px-2 text-xs">部分模式加载失败</p>}
        </nav>
    );

    if (!current) return null;

    return (
        <main className="studio-page flex h-full min-w-0 bg-[var(--studio-page)] pt-14 text-sm md:pt-0">
            <aside className="hidden w-[clamp(240px,16vw,280px)] shrink-0 overflow-y-auto border-r border-[var(--studio-line)] bg-[var(--studio-panel)] xl:block">
                {navigation}
            </aside>
            <dialog
                className="m-0 h-full max-h-full w-72 bg-[var(--studio-panel)] text-[var(--studio-text)]"
                ref={dialog}
                aria-label="选择复刻模式"
            >
                {navigation}
            </dialog>
            <div className="min-w-0 flex-1">
                {Object.entries(editors).map(([key, search]) => {
                    const matched = viralCloneModes.find((item) => item.key === key);
                    if (!matched) return null;
                    return (
                        <div key={key + search} hidden={mode !== key} className="workbench-tool h-full">
                            <header className="flex min-w-0 items-center gap-3 px-4 py-3">
                                <button
                                    type="button"
                                    className="cursor-pointer p-2 xl:hidden"
                                    aria-label="切换复刻模式"
                                    onClick={() => dialog.current?.showModal()}
                                >
                                    <Menu size={18} />
                                </button>
                                <img src={"/viral-clone/" + current.key + ".webp"} alt="" className="size-9 shrink-0 rounded-lg object-cover" />
                                <div className="min-w-0">
                                    <h1 className="studio-title truncate font-semibold">{current.name}</h1>
                                    <p className="truncate text-xs text-[var(--studio-muted)]">
                                        {current.description || current.summary}
                                    </p>
                                </div>
                            </header>
                            <CloneTool toolKey={matched.key as ViralCloneKey} />
                        </div>
                    );
                })}
            </div>
        </main>
    );
}
