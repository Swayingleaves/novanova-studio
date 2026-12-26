"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Input, Modal, Popover, Skeleton, Tooltip } from "antd";
import { Check, ImageOff, Palette, Search, X } from "lucide-react";

import { getGenerationStyleCoverPreview, getGenerationStyleThumbnail, listGenerationStyles, type GenerationStyleOption, type GenerationStyleType } from "@/services/api/server-content";
import { ALL_GENERATION_STYLE_CATEGORY, collectGenerationStyleCategories, filterGenerationStyles, isGenerationStyleSelected, MAX_GENERATION_STYLE_SELECTION_COUNT, usesGenerationStyleDefaultCover } from "@/features/generation/lib/generation-style-library";

export type GenerationStyleSelection = GenerationStyleOption;

type GenerationStyleMenuProps = {
    styles: GenerationStyleSelection[];
    selected: GenerationStyleSelection[];
    loading?: boolean;
    error?: string | null;
    open: boolean;
    onOpenChange?: (open: boolean) => void;
    onSelect: (style: GenerationStyleSelection) => void;
    query?: string;
    onQueryChange?: (query: string) => void;
    highlightedIndex?: number;
    onHighlightedIndexChange?: (index: number) => void;
    grouped?: boolean;
    placement?: "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight";
    iconOnly?: boolean;
    /** 供产品导览定位的锚点；由调用方传入，避免画布里的同款按钮也被打上标记。 */
    dataTour?: string;
    /** 禁用入口（如 Chat 模式不支持风格优化）。 */
    disabled?: boolean;
};

export function useGenerationStyles(generationType?: GenerationStyleType) {
    const translate = useTranslation();
    const [styles, setStyles] = useState<GenerationStyleOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);
        const types = generationType ? [generationType] : (["image", "video"] as const);
        Promise.all(types.map((type) => listGenerationStyles(type)))
            .then((responses) => {
                if (!active) return;
                setStyles(responses.flatMap((response) => response.styles || []));
            })
            .catch((reason) => {
                if (!active) return;
                setStyles([]);
                setError(reason instanceof Error ? reason.message : translate("generation.failedToLoadStyles"));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [generationType]);

    return { styles, loading, error };
}

export function GenerationStyleChips({ styles, onRemove, className = "" }: { styles: GenerationStyleSelection[]; onRemove?: (id: number) => void; className?: string }) {
    const translate = useTranslation();
    if (!styles.length) return null;
    return (
        <div className={`flex flex-wrap gap-2 ${className}`}>
            {styles.map((style) => (
                <span key={style.id} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-2 py-1 text-xs text-[var(--studio-text)]">
                    <GenerationStyleCover style={style} thumbnail="user" className="size-5 shrink-0 overflow-hidden rounded-sm" />
                    <span className="max-w-40 truncate">{style.name}</span>
                    {onRemove ? (
                        <button
                            type="button"
                            className="grid size-4 place-items-center rounded-sm text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]"
                            onClick={() => onRemove(style.id)}
                            aria-label={translate("generation.removeStyle", { value0: style.name })}
                        >
                            <X className="size-3" />
                        </button>
                    ) : null}
                </span>
            ))}
        </div>
    );
}

/** 运营预置风格库的统一锚点浮层。 */
export function GenerationStyleMenu({
    styles,
    selected,
    loading = false,
    error,
    open,
    onOpenChange,
    onSelect,
    query,
    onQueryChange,
    highlightedIndex = 0,
    onHighlightedIndexChange,
    grouped = false,
    placement = "topLeft",
    iconOnly = false,
    dataTour,
    disabled = false,
}: GenerationStyleMenuProps) {
    const translate = useTranslation();
    const [internalQuery, setInternalQuery] = useState("");
    const [category, setCategory] = useState(ALL_GENERATION_STYLE_CATEGORY);
    const [previewStyle, setPreviewStyle] = useState<GenerationStyleSelection | null>(null);
    const effectiveQuery = query ?? internalQuery;
    const categories = useMemo(() => collectGenerationStyleCategories(styles), [styles, translate.locale]);
    const filtered = useMemo(() => filterGenerationStyles(styles, effectiveQuery, category), [category, effectiveQuery, styles, translate.locale]);

    useEffect(() => {
        if (!open) {
            setCategory(ALL_GENERATION_STYLE_CATEGORY);
            setInternalQuery("");
            setPreviewStyle(null);
        }
    }, [open]);

    useEffect(() => {
        onHighlightedIndexChange?.(Math.min(highlightedIndex, Math.max(0, filtered.length - 1)));
    }, [filtered.length, highlightedIndex, onHighlightedIndexChange]);

    const updateQuery = (value: string) => {
        setInternalQuery(value);
        onQueryChange?.(value);
        onHighlightedIndexChange?.(0);
    };
    const close = () => {
        setCategory(ALL_GENERATION_STYLE_CATEGORY);
        setInternalQuery("");
        onQueryChange?.("");
        onHighlightedIndexChange?.(0);
        onOpenChange?.(false);
    };
    const handleOpenChange = (nextOpen: boolean) => {
        if (disabled) return;
        if (!nextOpen) {
            if (previewStyle) return;
            close();
            return;
        }
        onOpenChange?.(true);
    };
    const selectHighlighted = () => {
        const style = filtered[highlightedIndex];
        if (style) selectStyle(style);
    };
    const selectStyle = (style: GenerationStyleSelection) => {
        if (isGenerationStyleSelected(style.id, selected)) return;
        onSelect(style);
    };
    const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            onHighlightedIndexChange?.(Math.min(highlightedIndex + 1, Math.max(0, filtered.length - 1)));
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            onHighlightedIndexChange?.(Math.max(highlightedIndex - 1, 0));
        } else if (event.key === "Enter") {
            event.preventDefault();
            selectHighlighted();
        } else if (event.key === "Escape") {
            event.preventDefault();
            close();
        }
    };

    const content = (
        <div
            className="w-[min(39.1rem,calc(100vw-24px))] p-1"
            role="dialog"
            aria-label={translate("generation.styleLibrary")}
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                close();
            }}
        >
            <div className="flex items-center justify-between gap-3 px-2 pb-2 pt-1">
                <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--studio-ink)]">
                    <Palette className="size-4 shrink-0 text-[var(--studio-action)]" />
                    <span>{translate("generation.styleLibrary")}</span>
                </div>
                <span className="text-xs text-[var(--studio-muted)]">{translate("generation.maximum")}{MAX_GENERATION_STYLE_SELECTION_COUNT} {translate("generation.items")}</span>
            </div>
            <Input
                value={effectiveQuery}
                prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                placeholder={grouped ? translate("generation.searchImageOrVideoStyles") : translate("generation.searchStyleNameOrCategory")}
                className="mb-2"
                autoFocus
                onChange={(event) => updateQuery(event.target.value)}
                onKeyDown={handleSearchKeyDown}
            />
            <div className="thin-scrollbar mb-3 flex gap-1 overflow-x-auto px-0.5 pb-1">
                <CategoryButton
                    active={category === ALL_GENERATION_STYLE_CATEGORY}
                    onClick={() => {
                        setCategory(ALL_GENERATION_STYLE_CATEGORY);
                        onHighlightedIndexChange?.(0);
                    }}
                >
                    {translate("generation.all")}</CategoryButton>
                {categories.map((item) => (
                    <CategoryButton
                        key={item}
                        active={category === item}
                        onClick={() => {
                            setCategory(item);
                            onHighlightedIndexChange?.(0);
                        }}
                    >
                        {item}
                    </CategoryButton>
                ))}
            </div>
            {loading ? (
                <StyleLibrarySkeleton />
            ) : error ? (
                <StyleLibraryState icon={<ImageOff className="size-5" />} text={error} />
            ) : filtered.length ? (
                <div className="thin-scrollbar grid max-h-[min(34.5rem,calc(100vh-190px))] grid-cols-3 gap-2 overflow-y-auto pr-1 min-[400px]:grid-cols-4" role="listbox" aria-label={translate("generation.styles")}>
                    {filtered.map((style, index) => {
                        const isSelected = isGenerationStyleSelected(style.id, selected);
                        return (
                            <div
                                key={style.id}
                                className="group relative min-w-0"
                                onMouseEnter={() => onHighlightedIndexChange?.(index)}
                            >
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    aria-label={translate("generation.style", { value0: style.name, value1: style.generationType === "video" ? translate("generation.video") : translate("generation.image_d24c10"), value2: isSelected ? translate("generation.selected") : "" })}
                                    className={`relative w-full overflow-hidden rounded-md border text-left transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-action)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--studio-surface)] ${isSelected ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)]" : index === highlightedIndex ? "border-[var(--studio-line-strong)] bg-[var(--studio-surface-hover)]" : "border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-hover)]"}`}
                                    onClick={() => selectStyle(style)}
                                >
                                    <GenerationStyleCover style={style} thumbnail="user" className="aspect-[3/4] w-full" />
                                    <span className="absolute inset-x-0 bottom-0 h-16 bg-[linear-gradient(to_top,var(--studio-surface),transparent)]" aria-hidden="true" />
                                    <span className="absolute inset-x-0 bottom-0 p-2">
                                        <span className="block min-w-0 truncate text-xs font-medium text-[var(--studio-ink)] transition duration-200 group-hover:translate-x-2 group-hover:opacity-0 group-focus-within:translate-x-2 group-focus-within:opacity-0">{style.name}</span>
                                    </span>
                                    {isSelected ? (
                                        <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-[var(--studio-action)] text-[var(--studio-action-foreground)]">
                                            <Check className="size-3.5" strokeWidth={2.5} />
                                        </span>
                                    ) : null}
                                </button>
                                <StylePreviewStack style={style} onPreview={setPreviewStyle} />
                            </div>
                        );
                    })}
                </div>
            ) : (
                <StyleLibraryState icon={<Search className="size-5" />} text={translate("generation.noMatchingStyles")} />
            )}
        </div>
    );

    return (
        <>
            <Popover
                open={open}
                trigger="click"
                placement={placement}
                arrow={false}
                autoAdjustOverflow
                getPopupContainer={() => document.body}
                destroyOnHidden
                content={content}
                onOpenChange={handleOpenChange}
                styles={{
                    root: { filter: "none" },
                    container: { padding: 8, background: "var(--studio-surface)", border: "1px solid var(--studio-line)", borderRadius: 8, boxShadow: "var(--studio-shadow)" },
                }}
            >
                <span className="inline-flex">
                    <Tooltip title={disabled ? translate("generation.unavailableInChatMode") : selected[0] ? translate("generation.selectedStyle", { value0: selected[0].name }) : translate("generation.selectStyle")}>
                        <Button
                            size="small"
                            data-tour={dataTour}
                            className={`creation-composer-action ${iconOnly ? "creation-composer-action-icon" : ""}`}
                            icon={selected[0] ? <GenerationStyleCover style={selected[0]} thumbnail="user" className="size-4 shrink-0 overflow-hidden rounded-[4px]" fallbackIcon={<Palette className="size-3.5" />} /> : <Palette className="size-3.5" />}
                            disabled={disabled}
                            aria-expanded={open}
                            aria-haspopup="dialog"
                            aria-label={translate("generation.selectStyle")}
                        >
                            {iconOnly ? null : translate("generation.style_1bfde6")}
                        </Button>
                    </Tooltip>
                </span>
            </Popover>
            <GenerationStylePreviewModal style={previewStyle} onClose={() => setPreviewStyle(null)} />
        </>
    );
}

/** 风格卡片按需读取缩略图，原图在查看时加载。 */
export function GenerationStyleCover({
    style, className = "", fallbackIcon, thumbnail,
}: {
    style: Pick<GenerationStyleSelection, "coverUrl" | "name"> & Partial<Pick<GenerationStyleSelection, "id" | "thumbnailVersion">>;
    className?: string;
    fallbackIcon?: ReactNode;
    thumbnail?: "user" | "admin";
}) {
    const translate = useTranslation();
    const placeholder = useRef<HTMLSpanElement>(null);
    const [loadedThumbnail, setLoadedThumbnail] = useState<{ key: string; url: string }>();
    const [failedSource, setFailedSource] = useState("");
    const { id, thumbnailVersion } = style;
    const thumbnailKey = `${thumbnail}:${id}:${thumbnailVersion}`;
    const previewSource = usesGenerationStyleDefaultCover(style) ? "" : style.coverUrl;
    const source = thumbnail ? (loadedThumbnail?.key === thumbnailKey ? loadedThumbnail.url : "") : previewSource;

    useEffect(() => {
        if (!thumbnail || !id || !thumbnailVersion || !placeholder.current) return;
        let active = true;
        let objectUrl = "";
        const observer = new IntersectionObserver((entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            void getGenerationStyleThumbnail(id, thumbnailVersion, thumbnail === "admin")
                .then((blob) => {
                    if (!active || !blob?.size) return;
                    objectUrl = URL.createObjectURL(blob);
                    setLoadedThumbnail({ key: thumbnailKey, url: objectUrl });
                })
                .catch((error) => console.error("加载风格缩略图失败", error));
        });
        observer.observe(placeholder.current);
        return () => {
            active = false;
            observer.disconnect();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [id, thumbnail, thumbnailKey, thumbnailVersion]);

    if (!source || failedSource === source) {
        return (
            <span ref={placeholder} className={`grid place-items-center bg-[var(--studio-surface-raised)] text-[var(--studio-muted)] ${className}`}>
                {fallbackIcon ?? <ImageOff className="size-5" />}
                <span className="sr-only">{style.name}{translate("generation.defaultCover")}</span>
            </span>
        );
    }
    return <img src={source} alt="" width={3} height={4} loading="lazy" decoding="async" className={`block object-cover ${className}`} onError={() => setFailedSource(source)} />;
}

function StylePreviewStack({ style, onPreview }: { style: GenerationStyleSelection; onPreview: (style: GenerationStyleSelection) => void }) {
    const translate = useTranslation();
    const frameClasses = ["z-[1] -rotate-[8deg] -translate-y-1", "z-[3] -ml-5 rotate-[5deg] translate-y-1", "z-[2] -ml-5 -rotate-[4deg] -translate-y-2"];
    return (
        <span className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
            {[0, 1, 2].map((index) => (
                <button
                    type="button"
                    key={index}
                    className={`pointer-events-none relative size-9 overflow-hidden rounded-sm border border-white/80 bg-[var(--studio-surface-raised)] shadow-sm transition-[transform,opacity,border-color,box-shadow] duration-200 ease-out ${frameClasses[index]} translate-x-5 opacity-0 group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-x-0 group-focus-within:opacity-100 hover:z-10 hover:-translate-y-3 hover:rotate-0 hover:scale-110 hover:border-[var(--studio-action)] hover:shadow-lg focus-visible:z-10 focus-visible:-translate-y-3 focus-visible:rotate-0 focus-visible:scale-110 focus-visible:border-[var(--studio-action)] focus-visible:shadow-lg focus-visible:outline-none`}
                    style={{ transitionDelay: `${index * 50}ms` }}
                    aria-label={translate("generation.viewEnlargedPreview", { value0: style.name, value1: index + 1 })}
                    onClick={(event) => {
                        event.stopPropagation();
                        onPreview(style);
                    }}
                >
                    <GenerationStyleCover style={style} thumbnail="user" className="size-full" />
                </button>
            ))}
        </span>
    );
}

/** 打开查看弹窗后才获取封面原图，避免列表中的签名过期。 */
export function GenerationStylePreviewModal({
    style, onClose, admin = false,
}: {
    style: Pick<GenerationStyleSelection, "id" | "name"> | null;
    onClose: () => void;
    admin?: boolean;
}) {
    const styleId = style?.id;
    const [preview, setPreview] = useState<{ id: number; url: string }>();
    useEffect(() => {
        setPreview(undefined);
        if (!styleId) return;
        const controller = new AbortController();
        const showPreview = (url: string) => {
            if (!controller.signal.aborted) setPreview({ id: styleId, url });
        };
        void getGenerationStyleCoverPreview(styleId, admin, controller.signal)
            .then(showPreview, () => showPreview(""));
        return () => controller.abort();
    }, [admin, styleId]);

    return (
        <Modal title={style?.name} open={Boolean(style)} footer={null} centered destroyOnHidden focusable={{ focusTriggerAfterClose: false }} zIndex={1200} onCancel={onClose} styles={{ body: { display: "grid", minHeight: 320, placeItems: "center", padding: 16 } }}>
            {style && preview?.id === style.id ? (
                <GenerationStyleCover style={{ name: style.name, coverUrl: preview.url }} className="max-h-[70vh] h-auto w-auto max-w-full rounded-md object-contain" />
            ) : style ? <Skeleton.Image active /> : null}
        </Modal>
    );
}

function CategoryButton({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
    return (
        <button
            type="button"
            className={`shrink-0 rounded-md border px-2 py-1 text-xs transition ${active ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)] text-[var(--studio-ink)]" : "border-[var(--studio-line)] text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-text)]"}`}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function StyleLibrarySkeleton() {
    return (
        <div className="grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
                <Skeleton.Image key={index} active className="!h-auto !w-full [&_.ant-skeleton-image]:aspect-[3/4] [&_.ant-skeleton-image]:h-auto [&_.ant-skeleton-image]:w-full" />
            ))}
        </div>
    );
}

function StyleLibraryState({ icon, text }: { icon: ReactNode; text: string }) {
    return (
        <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-xs text-[var(--studio-muted)]">
            {icon}
            <span>{text}</span>
        </div>
    );
}
