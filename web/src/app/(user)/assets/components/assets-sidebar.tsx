"use client";

import { useEffect, useState } from "react";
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

import { ASSET_LIBRARIES, type AssetLibraryMeta } from "@/features/assets/lib/asset-library";
import type { AssetLibrary } from "@/features/assets/stores/use-asset-store";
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

const ASSET_LIBRARY_ICONS: Record<AssetLibrary, LucideIcon> = {
    character: Users,
    item: Box,
    scene: Mountain,
};

/** 资产库页面左侧二级导航菜单（桌面端固定侧栏，移动端顶部紧凑切换条）。 */
export function AssetsSidebar() {
    const translate = useTranslation();
    const pathname = usePathname();
    const [myAssetsExpanded, setMyAssetsExpanded] = useState(true);
    const [referenceExpanded, setReferenceExpanded] = useState(true);

    const isMyAssets = pathname === "/assets" || pathname === "/assets/";
    const activeAssetLibrary = ASSET_LIBRARIES.find(
        (item) => pathname === `/assets/library/${item.type}` || pathname.startsWith(`/assets/library/${item.type}/`),
    )?.type;
    const activeReferenceType = REFERENCE_GALLERY_LIBRARIES.find(
        (item) => pathname === `/assets/reference/${item.type}` || pathname.startsWith(`/assets/reference/${item.type}/`),
    )?.type;

    useEffect(() => {
        if (activeAssetLibrary) setMyAssetsExpanded(true);
    }, [activeAssetLibrary]);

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
                    <div>
                        <div
                            className={cn(
                                "flex items-center rounded-lg pr-1",
                                isMyAssets ? "bg-[var(--studio-primary-soft)]" : "hover:bg-[var(--studio-surface-hover)]",
                            )}
                        >
                            <Link
                                href="/assets"
                                className={cn(
                                    "flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-sm font-medium transition",
                                    isMyAssets
                                        ? "text-[var(--studio-primary)]"
                                        : "text-[var(--studio-text)] hover:text-[var(--studio-ink)]",
                                )}
                                aria-current={isMyAssets ? "page" : undefined}
                            >
                                <FolderHeart className="size-4 shrink-0" aria-hidden="true" />
                                <span className="truncate">{translate("assets.myAssets")}</span>
                            </Link>
                            <button
                                type="button"
                                onClick={() => setMyAssetsExpanded((prev) => !prev)}
                                className="rounded-md p-1.5 text-[var(--studio-muted)]! transition hover:text-[var(--studio-ink)]!"
                                aria-expanded={myAssetsExpanded}
                                aria-label={translate("assets.myAssets")}
                            >
                                {myAssetsExpanded ? (
                                    <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                    <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                                )}
                            </button>
                        </div>
                        {myAssetsExpanded ? (
                            <div className="mt-1 flex flex-col gap-0.5 pl-2">
                                {ASSET_LIBRARIES.map((library) => (
                                    <AssetLibraryLink key={library.type} library={library} active={activeAssetLibrary === library.type} />
                                ))}
                            </div>
                        ) : null}
                    </div>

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
                {ASSET_LIBRARIES.map((library) => {
                    const active = activeAssetLibrary === library.type;
                    return (
                        <Link
                            key={library.type}
                            href={`/assets/library/${library.type}`}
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

function AssetLibraryLink({ library, active }: { library: AssetLibraryMeta; active: boolean }) {
    const translate = useTranslation();
    const Icon = ASSET_LIBRARY_ICONS[library.type];
    return (
        <Link
            href={`/assets/library/${library.type}`}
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
}
