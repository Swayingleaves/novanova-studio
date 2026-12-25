"use client";

import Link from "@/shared/lib/team-navigation";
import { Flame, Users } from "lucide-react";
import { CloneTool } from "./clone-tool";
import "../ecommerce/tools/workbench.css";

/** 爆款复刻统一主工作台入口：场景预设一键切换，由智能路由自动判定直出或精控。 */
export default function ViralClonePage() {
    return (
        <main className="studio-page flex h-full min-w-0 flex-col bg-[var(--studio-page)] pt-14 text-sm md:pt-0">
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-panel)] px-5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                    <Flame className="size-5 shrink-0 text-[var(--studio-action)]" />
                    <div className="min-w-0">
                        <h1 className="studio-title truncate text-base font-semibold">短视频一键复刻</h1>
                        <p className="truncate text-xs text-[var(--studio-muted)]">
                            上传参考视频并选择替换素材，自动检测镜头切点并匹配直出或精控模式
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
                        href="/viral-clone/overview"
                        className="rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs hover:bg-[var(--studio-surface)]"
                    >
                        模式总览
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
                <CloneTool toolKey="singleShot" unified />
            </div>
        </main>
    );
}
