"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { createStore, useStore } from "zustand";
import { ArrowLeft, Menu, PackageOpen, X } from "lucide-react";
import Link, { useParams } from "@/shared/lib/team-navigation";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { getProductImageTool } from "@/services/api/ecommerce";
import { creationTools } from "@/features/ecommerce/creation-tools";
import { photoTools } from "@/features/ecommerce/photo-tools";
import { CreationTool } from "../creation-tool";
import { ImageSetTool } from "../image-set";
import { LocalTool } from "../photo-tool";
import "./workbench.css";

const groups = [
    { name: "商品创作", keys: ["productImage", "studio", "retouch", "recolor", "referenceDesign"] },
    { name: "商品处理", keys: photoTools.map(item => item.key) as string[] },
    { name: "营销设计", keys: ["poster", "imageSet"] },
];
const descriptions = { cutout: "提取商品主体，保留透明背景", whiteBackground: "快速制作纯白商品图", replaceBackground: "更换背景颜色或图片" };

export default function ToolsLayout({ children }: { children: ReactNode }) {
    const user = useUserStore(state => state.user?.id);
    const team = useTeamStore(state => state.team?.id);
    return <>{children}<Workbench key={user + "/" + team} /></>;
}

function Workbench() {
    const { mode } = useParams<{ mode: string }>();
    const dialog = useRef<HTMLDialogElement>(null);
    const queries = useQueries({ queries: creationTools.map(item => ({
        queryKey: ["productImageTool", item.key], queryFn: () => getProductImageTool(item.key),
    })) });
    const tools = [...creationTools.map((item, index) => ({ ...item, ...queries[index].data?.settings })),
        ...photoTools.map(item => ({ ...item, description: descriptions[item.key], enabled: true }))];
    const current = tools.find(tool => tool.key === mode);
    // 每个工作台独立记录访问过的编辑器，保留表单、画布和进行中的异步操作。
    const [session] = useState(() => createStore(() => ({ editors: { [mode]: typeof window === "undefined" ? "" : window.location.search } })));
    const editors = useStore(session, state => state.editors);
    useEffect(() => {
        dialog.current?.close();
        const search = window.location.search;
        session.setState(({ editors }) => ({ editors: { ...editors, [mode]: search || editors[mode] || "" } }));
    }, [mode, session]);
    const navigation = <nav aria-label="电商工具" className="workbench-navigation px-3 py-4">
        <div className="mb-5 flex items-center justify-between px-2">
            <Link href="/ecommerce/overview" title="查看全部工具和最近生成" className="flex items-center gap-2 font-semibold"><ArrowLeft size={16} />电商工具箱</Link>
            <button className="xl:hidden" aria-label="关闭工具导航" onClick={() => dialog.current?.close()}><X size={18} /></button>
        </div>
        <Link href="/ecommerce/products" className="flex items-center gap-2 rounded-lg border border-[var(--studio-line)] px-3 py-2.5"><PackageOpen size={16} />我的商品</Link>
        {groups.map(group => <section key={group.name}>
            <h2 className="mt-5 mb-1 px-2 text-xs font-medium text-[var(--studio-muted)]">{group.name}</h2>
            {group.keys.map(key => {
                const item = tools.find(tool => tool.key === key);
                if (!item?.enabled) return null;
                return <Link key={key} href={"/ecommerce/tools/" + key} aria-current={key === mode ? "page" : undefined}
                    onClick={() => dialog.current?.close()} className="flex items-center gap-2.5 rounded-lg p-2 hover:bg-[var(--studio-surface-raised)]">
                    <img src={"/ecommerce/" + item.sample + ".webp"} alt="" className="size-9 rounded-lg object-cover" />
                    <span className="min-w-0"><strong className="studio-title block truncate">{item.name}</strong>
                        <span title={item.description} className="block truncate text-xs text-[var(--studio-muted)]">{item.description}</span></span>
                </Link>;
            })}
        </section>)}
        {queries.some(query => query.isError) && <p role="alert">部分工具加载失败</p>}
    </nav>;
    if (!current) return null;
    return <main className="studio-page flex h-full min-w-0 bg-[var(--studio-page)] pt-14 text-sm md:pt-0">
        <aside className="hidden w-[clamp(240px,16vw,280px)] shrink-0 overflow-y-auto border-r border-[var(--studio-line)] bg-[var(--studio-panel)] xl:block">{navigation}</aside>
        <dialog className="m-0 h-full max-h-full w-72 bg-[var(--studio-panel)] text-[var(--studio-text)]" ref={dialog} aria-label="选择工具">{navigation}</dialog>
        <div className="min-w-0 flex-1">
            {Object.entries(editors).map(([key, search]) => {
                const photo = photoTools.find(item => item.key === key);
                const creation = creationTools.find(item => item.key === key);
                return <div key={key + search} hidden={mode !== key} className="workbench-tool h-full">
                    <header className="flex min-w-0 items-center gap-3 px-4 py-3">
                        <button className="cursor-pointer p-2 xl:hidden" aria-label="切换工具" onClick={() => dialog.current?.showModal()}><Menu size={18} /></button>
                        <img src={"/ecommerce/" + current.sample + ".webp"} alt="" className="size-9 rounded-lg" />
                        <div className="min-w-0"><h1 className="studio-title truncate font-semibold">{current.name}</h1>
                            <p className="truncate text-xs text-[var(--studio-muted)]">{current.description}</p></div>
                    </header>
                    {photo ? <LocalTool tool={photo} /> : key === "imageSet" ? <ImageSetTool /> : creation && <CreationTool toolKey={creation.key} />}
                </div>;
            })}
        </div>
    </main>;
}
