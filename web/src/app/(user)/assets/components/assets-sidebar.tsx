"use client";

import { useState } from "react";
import Link, { usePathname } from "@/shared/lib/team-navigation";
import {
    BookImage,
    Box,
    ChevronDown,
    ChevronRight,
    FolderHeart,
    Image as ImageIcon,
    Mountain,
    PersonStanding,
    Shirt,
    Sparkles,
    Users,
    type LucideIcon,
} from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { REFERENCE_GALLERY_LIBRARIES, type ReferenceLibraryType } from "@/services/api/reference-gallery";
import { cn } from "@/shared/lib/utils";

const LIBRARY_ICONS: Record<ReferenceLibraryType, LucideIcon> = {
    pose: PersonStanding,
    costume: Shirt,
    portrait: Sparkles,
    character: Users,
    prop: Box,
    scene: Mountain,
};

/** 资产库页面左侧二级导航菜单（桌面端固定侧栏，移动端顶部紧凑切换条）。 */
export function AssetsSidebar() {
    const translate = useTranslation();
    const pathname = usePathname();
    const [referenceExpanded, setReferenceExpanded] = useState(true);

    const isMyAssets = pathname === "/assets" || pathname === "/assets/";
    const activeReferenceType = REFERENCE_GALLERY_LIBRARIES.find(
        (item) => pathname === `/assets/reference/${item.type}` || pathname.startsWith(`/assets/reference/${item.type}/`),
    )?.type;

    return (
        <>
            {/* 桌面端二级左侧导航 */}
            <aside
                aria-label={translate("assets.assetLibrary")}
                className="hidden h-full w-56 shrink-0 flex-col border-r border-[var(--studio-line)] bg-[var(--studio-rail)] md:flex"
            >
                <div className="flex h-[72px] shrink-0 items-center gap-2 border-b border-[var(--studio-line)] px-4">
                    <ImageIcon className="size-4 text-[var(--studio-primary)]" aria-hidden="true" />
                    <span className="studio-title text-sm font-semibold">{translate("assets.assetLibrary")}</span>
                </div>

                <nav className="hide-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
                    <Link
                        href="/assets"
                        className={cn(
                            "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition",
                            isMyAssets
                                ? "bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]"
                                : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]",
                        )}
                        aria-current={isMyAssets ? "page" : undefined}
                    >
                        <FolderHeart className="size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{translate("assets.myAssets")}</span>
                    </Link>

                    <div className="mt-2">
                        <button
                            type="button"
                            onClick={() => setReferenceExpanded((prev) => !prev)}
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs! font-semibold uppercase tracking-wide text-[var(--studio-muted)]! transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                            aria-expanded={referenceExpanded}
                        >
                            <span className="flex items-center gap-2">
                                <BookImage className="size-4 shrink-0" aria-hidden="true" />
                                <span>{translate("assets.referenceGallery")}</span>
                            </span>
                            {referenceExpanded ? (
                                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                            )}
                        </button>

                        {referenceExpanded ? (
                            <div className="mt-1 flex flex-col gap-0.5 pl-2">
                                {REFERENCE_GALLERY_LIBRARIES.map((library) => {
                                    const Icon = LIBRARY_ICONS[library.type];
                                    const active = activeReferenceType === library.type;
                                    return (
                                        <Link
                                            key={library.type}
                                            href={`/assets/reference/${library.type}`}
                                            className={cn(
                                                "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition",
                                                active
                                                    ? "bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-primary)]"
                                                    : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]",
                                            )}
                                            aria-current={active ? "page" : undefined}
                                        >
                                            <Icon className="size-4 shrink-0" aria-hidden="true" />
                                            <span className="truncate">{translate(library.labelKey)}</span>
                                        </Link>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>
                </nav>
            </aside>

            {/* 移动端顶部紧凑切换条 */}
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--studio-line)] bg-[var(--studio-rail)] px-4 pb-2.5 pt-14 md:hidden">
                <Link
                    href="/assets"
                    className={cn(
                        "shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition",
                        isMyAssets
                            ? "bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]"
                            : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)]",
                    )}
                >
                    {translate("assets.myAssets")}
                </Link>
                {REFERENCE_GALLERY_LIBRARIES.map((library) => {
                    const active = activeReferenceType === library.type;
                    return (
                        <Link
                            key={library.type}
                            href={`/assets/reference/${library.type}`}
                            className={cn(
                                "shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition",
                                active
                                    ? "bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]"
                                    : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)]",
                            )}
                        >
                            {translate(library.labelKey)}
                        </Link>
                    );
                })}
            </div>
        </>
    );
}
