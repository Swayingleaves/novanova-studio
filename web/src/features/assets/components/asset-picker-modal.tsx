"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Empty, Input, Modal, Pagination, Segmented, Select, Spin, Tag } from "antd";
import { BookImage, Box, Flame, FolderHeart, LoaderCircle, Mountain, PersonStanding, Search, Shirt, Sparkles, Users, type LucideIcon } from "lucide-react";

import { AssetCover } from "./asset-cover";
import { AudioAssetCover } from "./audio-asset-cover";
import { ASSET_LIBRARIES, assetLibraryLabelKey } from "@/features/assets/lib/asset-library";
import { paginateAssets, queryAssets } from "@/features/assets/lib/asset-query";
import { useAssetStore, type Asset, type AssetKind, type AssetLibrary, type CharacterProfile, type ItemProfile, type SceneProfile } from "@/features/assets/stores/use-asset-store";
import {
    listReferenceGalleryItems,
    REFERENCE_GALLERY_LIBRARIES,
    resolveReferenceDisplayUrls,
    resolveReferenceImageForInsert,
    type CostumeStyleGroup,
    type PoseRenderMode,
    type ReferenceGalleryItem,
    type ReferenceLibraryType,
} from "@/services/api/reference-gallery";
import { cn } from "@/shared/lib/utils";
import type { ObjectStorageFile } from "@/shared/types/object-storage";

type InsertAssetMeta = {
    assetId?: string;
    library?: AssetLibrary;
    note?: string;
    tags?: string[];
    characterProfile?: CharacterProfile;
    itemProfile?: ItemProfile;
    sceneProfile?: SceneProfile;
};

export type InsertAssetPayload = (
    | { kind: "text"; content: string; title: string }
    | { kind: "image"; dataUrl: string; title: string; storageKey?: string; mimeType: string; objectStorage?: ObjectStorageFile }
    | { kind: "video"; url: string; title: string; storageKey?: string; width?: number; height?: number; objectStorage?: ObjectStorageFile }
    | { kind: "audio"; url: string; title: string; storageKey?: string; mimeType: string; bytes?: number; durationMs?: number; waveformPeaks?: number[]; objectStorage?: ObjectStorageFile }
) &
    InsertAssetMeta;

type AssetPickerModalProps = {
    open: boolean;
    onInsert: (payload: InsertAssetPayload) => void;
    onClose: () => void;
    defaultTab?: string;
    /** 仅允许选择图片类资产（隐藏我的资产中的非图片筛选并过滤掉文本/视频/音频）。 */
    imageOnly?: boolean;
};

type MyAssetLibrarySource = `library:${AssetLibrary}`;
type PickerSource = "my-assets" | MyAssetLibrarySource | ReferenceLibraryType;

const MY_ASSET_PAGE_SIZE = 8;
const REFERENCE_PAGE_SIZE = 12;

const ASSET_LIBRARY_ICONS: Record<AssetLibrary, LucideIcon> = {
    character: Users,
    item: Box,
    scene: Mountain,
};

const LIBRARY_ICONS: Record<ReferenceLibraryType, LucideIcon> = {
    pose: PersonStanding,
    costume: Shirt,
    portrait: Sparkles,
    character: Users,
    prop: Box,
    scene: Mountain,
};

const createKindOptions = (translator: typeof translate = translate): Array<{ label: string; value: AssetKind | "all" }> => [
    { get label() { return translator("assets.all"); }, value: "all" },
    { get label() { return translator("assets.text"); }, value: "text" },
    { get label() { return translator("assets.image"); }, value: "image" },
    { get label() { return translator("assets.video"); }, value: "video" },
    { get label() { return translator("assets.audio"); }, value: "audio" },
];

export function AssetPickerModal({ open, onInsert, onClose, defaultTab, imageOnly = false }: AssetPickerModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const assets = useAssetStore((state) => state.assets);

    const [source, setSource] = useState<PickerSource>(() => readInitialSource(defaultTab));
    const [keyword, setKeyword] = useState("");
    const [kind, setKind] = useState<AssetKind | "all">(() => (imageOnly ? "image" : readInitialKind(defaultTab)));
    const [page, setPage] = useState(1);

    const [refKeyword, setRefKeyword] = useState("");
    const [debouncedRefKeyword, setDebouncedRefKeyword] = useState("");
    const [refCategory, setRefCategory] = useState<string | undefined>(undefined);
    const [refSubCategory, setRefSubCategory] = useState<string | undefined>(undefined);
    const [refAngle, setRefAngle] = useState<string | undefined>(undefined);
    const [poseMode, setPoseMode] = useState<PoseRenderMode>("model");
    const [costumeStyle, setCostumeStyle] = useState<CostumeStyleGroup>("all");
    const [hotOnly, setHotOnly] = useState(false);
    const [refPage, setRefPage] = useState(1);
    const [preparingId, setPreparingId] = useState<string | null>(null);
    const sessionTokenRef = useRef(0);

    /* 打开选择器时确保用户资产与设定分组已水合，并在指定默认页签时切换过去；关闭时使在途异步请求失效。 */
    useEffect(() => {
        sessionTokenRef.current += 1;
        setPreparingId(null);
        if (!open) return;
        void useAssetStore.getState().hydrateAssets();
        setKind(imageOnly ? "image" : readInitialKind(defaultTab));
        if (!defaultTab) return;
        setSource(readInitialSource(defaultTab));
        setPage(1);
    }, [defaultTab, imageOnly, open]);

    /* 参考图库关键词防抖 */
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedRefKeyword(refKeyword.trim());
            setRefPage(1);
        }, 250);
        return () => window.clearTimeout(timer);
    }, [refKeyword]);

    const activeMyAssetLibrary: AssetLibrary | undefined = source.startsWith("library:")
        ? (source.slice("library:".length) as AssetLibrary)
        : undefined;
    const isMyAssetSource = source === "my-assets" || Boolean(activeMyAssetLibrary);

    const effectiveKind: AssetKind | "all" = imageOnly ? "image" : activeMyAssetLibrary ? "all" : kind;
    const filteredAssets = useMemo(
        () => queryAssets(assets, { keyword, kind: effectiveKind, library: activeMyAssetLibrary }),
        [activeMyAssetLibrary, assets, effectiveKind, keyword, translate.locale],
    );
    const result = useMemo(() => paginateAssets(filteredAssets, page, MY_ASSET_PAGE_SIZE), [filteredAssets, page, translate.locale]);

    const activeReferenceType = isMyAssetSource ? null : (source as ReferenceLibraryType);
    const useDepth = activeReferenceType === "pose" && poseMode === "depth";

    const referenceQuery = useQuery({
        queryKey: [
            "asset-picker-reference",
            activeReferenceType,
            refCategory ?? "",
            refSubCategory ?? "",
            refAngle ?? "",
            costumeStyle,
            hotOnly ? "1" : "0",
            debouncedRefKeyword,
            refPage,
        ],
        queryFn: () =>
            listReferenceGalleryItems({
                libraryType: activeReferenceType!,
                category: refCategory,
                subCategory: refSubCategory,
                angle: activeReferenceType === "pose" ? refAngle : undefined,
                styleGroup: activeReferenceType === "costume" ? costumeStyle : undefined,
                hotOnly: activeReferenceType === "portrait" ? hotOnly : false,
                keyword: debouncedRefKeyword,
                page: refPage,
                pageSize: REFERENCE_PAGE_SIZE,
            }),
        enabled: open && Boolean(activeReferenceType),
    });

    const changeMyAssetsQuery = (next: { keyword?: string; kind?: AssetKind | "all" }) => {
        if (next.keyword !== undefined) setKeyword(next.keyword);
        if (next.kind !== undefined) setKind(next.kind);
        setPage(1);
    };

    const switchSource = (nextSource: PickerSource) => {
        sessionTokenRef.current += 1;
        setPreparingId(null);
        setSource(nextSource);
        setPage(1);
        setRefKeyword("");
        setDebouncedRefKeyword("");
        setRefCategory(undefined);
        setRefSubCategory(undefined);
        setRefAngle(undefined);
        setPoseMode("model");
        setCostumeStyle("all");
        setHotOnly(false);
        setRefPage(1);
    };

    const chooseReferenceItem = async (item: ReferenceGalleryItem) => {
        if (preparingId) return;
        const requestToken = sessionTokenRef.current;
        setPreparingId(item.id);
        try {
            const uploaded = await resolveReferenceImageForInsert(item, { useDepth });
            if (sessionTokenRef.current !== requestToken) return;
            onInsert({
                kind: "image",
                dataUrl: uploaded.url,
                storageKey: uploaded.storageKey,
                mimeType: uploaded.mimeType,
                title: useDepth ? `${item.title} (${translate("assets.poseDepthMap")})` : item.title,
                objectStorage: uploaded.objectStorage,
            });
        } catch {
            if (sessionTokenRef.current !== requestToken) return;
            message.error(translate("assets.failedToPrepareReferenceImage"));
        } finally {
            if (sessionTokenRef.current === requestToken) {
                setPreparingId(null);
            }
        }
    };

    return (
        <Modal
            title={translate("assets.selectFromAssetLibrary")}
            open={open}
            onCancel={onClose}
            footer={null}
            width={980}
            centered
            mask={{ closable: true }}
            destroyOnHidden
        >
            <div
                className="flex flex-col gap-4 md:flex-row"
                data-canvas-no-zoom
                onWheelCapture={(event) => event.stopPropagation()}
            >
                {/* 左侧资产来源导航 */}
                <aside className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--studio-line)] pb-2 md:w-44 md:flex-col md:border-b-0 md:border-r md:pb-0 md:pr-3">
                    <button
                        type="button"
                        onClick={() => switchSource("my-assets")}
                        className={cn(
                            "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs! font-medium transition md:w-full",
                            source === "my-assets"
                                ? "bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                : "text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]",
                        )}
                    >
                        <FolderHeart className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{translate("assets.myAssets")}</span>
                    </button>

                    <div className="flex shrink-0 gap-1 md:flex-col md:gap-0.5 md:pl-2">
                        {ASSET_LIBRARIES.map((library) => {
                            const Icon = ASSET_LIBRARY_ICONS[library.type];
                            const targetSource: MyAssetLibrarySource = `library:${library.type}`;
                            const active = source === targetSource;
                            return (
                                <button
                                    key={library.type}
                                    type="button"
                                    onClick={() => switchSource(targetSource)}
                                    className={cn(
                                        "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs! transition md:w-full",
                                        active
                                            ? "bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-primary)]!"
                                            : "text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]",
                                    )}
                                >
                                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span className="truncate">{translate(library.labelKey)}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="hidden items-center gap-1.5 px-2.5 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--studio-muted)] md:flex">
                        <BookImage className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>{translate("assets.referenceGallery")}</span>
                    </div>

                    {REFERENCE_GALLERY_LIBRARIES.map((library) => {
                        const Icon = LIBRARY_ICONS[library.type];
                        const active = source === library.type;
                        return (
                            <button
                                key={library.type}
                                type="button"
                                onClick={() => switchSource(library.type)}
                                className={cn(
                                    "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs! transition md:w-full",
                                    active
                                        ? "bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-primary)]!"
                                        : "text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]",
                                )}
                            >
                                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">{translate(library.labelKey)}</span>
                            </button>
                        );
                    })}
                </aside>

                {/* 右侧内容区 */}
                <div className="min-w-0 flex-1">
                    {isMyAssetSource ? (
                        <div className="grid gap-4">
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <Input
                                    allowClear
                                    prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                                    value={keyword}
                                    placeholder={activeMyAssetLibrary ? translate("assets.searchLibraryPlaceholder") : translate("assets.searchTitleTagsOrContent")}
                                    className="sm:max-w-sm"
                                    onChange={(event) => changeMyAssetsQuery({ keyword: event.target.value })}
                                />
                                {!activeMyAssetLibrary && !imageOnly ? (
                                    <Segmented
                                        options={createKindOptions(translate)}
                                        value={kind}
                                        onChange={(value) => changeMyAssetsQuery({ kind: value as AssetKind | "all" })}
                                    />
                                ) : null}
                            </div>

                            {result.items.length ? (
                                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                    {result.items.map((asset) => (
                                        <AssetChoiceCard key={asset.id} asset={asset} onChoose={() => onInsert(createInsertPayload(asset))} />
                                    ))}
                                </div>
                            ) : (
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("assets.noMatchingAssets")} className="py-14" />
                            )}

                            {result.totalPages > 1 ? (
                                <Pagination
                                    className="justify-self-center"
                                    size="small"
                                    current={result.page}
                                    pageSize={result.pageSize}
                                    total={result.total}
                                    showSizeChanger={false}
                                    onChange={setPage}
                                />
                            ) : null}
                        </div>
                    ) : (
                        <div className="grid gap-3.5">
                            {/* 模式与分组快捷栏 */}
                            <div className="flex flex-wrap items-center gap-2">
                                <Input
                                    allowClear
                                    prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                                    value={refKeyword}
                                    placeholder={translate("assets.searchReferencePlaceholder")}
                                    className="sm:max-w-[240px]"
                                    onChange={(event) => setRefKeyword(event.target.value)}
                                />
                                {activeReferenceType === "pose" ? (
                                    <Segmented
                                        size="small"
                                        value={poseMode}
                                        options={[
                                            { label: translate("assets.poseWhiteModel"), value: "model" },
                                            { label: translate("assets.poseDepthMap"), value: "depth" },
                                        ]}
                                        onChange={(value) => setPoseMode(value as PoseRenderMode)}
                                    />
                                ) : null}
                                {activeReferenceType === "costume" ? (
                                    <Segmented
                                        size="small"
                                        value={costumeStyle}
                                        options={[
                                            { label: translate("assets.styleAll"), value: "all" },
                                            { label: translate("assets.styleRealistic"), value: "realistic" },
                                            { label: translate("assets.styleAnime"), value: "anime" },
                                        ]}
                                        onChange={(value) => {
                                            setCostumeStyle(value as CostumeStyleGroup);
                                            setRefCategory(undefined);
                                            setRefPage(1);
                                        }}
                                    />
                                ) : null}
                                {referenceQuery.data?.categories?.length ? (
                                    <Select
                                        allowClear
                                        size="middle"
                                        value={refCategory}
                                        placeholder={translate("assets.allCategories")}
                                        className="min-w-[140px]"
                                        options={referenceQuery.data.categories.map((cat) => ({ label: cat, value: cat }))}
                                        onChange={(value) => {
                                            setRefCategory(value);
                                            setRefPage(1);
                                        }}
                                    />
                                ) : null}
                                {activeReferenceType === "pose" && referenceQuery.data?.angles?.length ? (
                                    <Select
                                        allowClear
                                        value={refAngle}
                                        placeholder={translate("assets.allAngles")}
                                        className="min-w-[110px]"
                                        options={referenceQuery.data.angles.map((angle) => ({ label: angle, value: angle }))}
                                        onChange={(value) => {
                                            setRefAngle(value);
                                            setRefPage(1);
                                        }}
                                    />
                                ) : null}
                                {activeReferenceType === "portrait" && referenceQuery.data?.subCategories?.length ? (
                                    <Select
                                        allowClear
                                        value={refSubCategory}
                                        placeholder={translate("assets.allHairLengths")}
                                        className="min-w-[110px]"
                                        options={referenceQuery.data.subCategories.map((sub) => ({ label: sub, value: sub }))}
                                        onChange={(value) => {
                                            setRefSubCategory(value);
                                            setRefPage(1);
                                        }}
                                    />
                                ) : null}
                                {activeReferenceType === "portrait" ? (
                                    <Button
                                        size="middle"
                                        type={hotOnly ? "primary" : "default"}
                                        icon={<Flame className="size-3.5" />}
                                        onClick={() => {
                                            setHotOnly((prev) => !prev);
                                            setRefPage(1);
                                        }}
                                    >
                                        {translate("assets.hotTop10")}
                                    </Button>
                                ) : null}
                            </div>

                            {referenceQuery.isPending ? (
                                <div className="flex h-64 items-center justify-center">
                                    <Spin />
                                </div>
                            ) : referenceQuery.data?.items?.length ? (
                                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                                    {referenceQuery.data.items.map((item) => (
                                        <ReferenceChoiceCard
                                            key={item.id}
                                            item={item}
                                            useDepth={useDepth}
                                            loading={preparingId === item.id}
                                            disabled={Boolean(preparingId)}
                                            onChoose={() => void chooseReferenceItem(item)}
                                        />
                                    ))}
                                </div>
                            ) : (
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("assets.noReferencesFound")} className="py-14" />
                            )}

                            {(referenceQuery.data?.total ?? 0) > REFERENCE_PAGE_SIZE ? (
                                <Pagination
                                    className="justify-self-center"
                                    size="small"
                                    current={refPage}
                                    pageSize={REFERENCE_PAGE_SIZE}
                                    total={referenceQuery.data?.total ?? 0}
                                    showSizeChanger={false}
                                    onChange={setRefPage}
                                />
                            ) : null}
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    );
}

function AssetChoiceCard({ asset, onChoose }: { asset: Asset; onChoose: () => void }) {
    const translate = useTranslation();
    const badge = asset.library ? translate(assetLibraryLabelKey(asset.library)) : assetKindLabel(asset.kind);
    const footer = (
        <div className="flex items-center justify-between gap-2 p-3">
            <span className="truncate text-sm font-medium">{asset.title}</span>
            <Tag className="m-0 shrink-0">{badge}</Tag>
        </div>
    );
    if (asset.kind === "audio") {
        return (
            <div className="studio-panel-solid overflow-hidden text-left transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)]">
                <AudioAssetCover asset={asset} onOpen={onChoose} compact />
                <button type="button" className="block w-full text-left" onClick={onChoose}>
                    {footer}
                </button>
            </div>
        );
    }
    return (
        <button type="button" className="studio-panel-solid overflow-hidden text-left transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)]" onClick={onChoose}>
            <AssetCover asset={asset} className="aspect-[4/3] w-full object-cover">
                <div className="studio-empty relative aspect-[4/3] overflow-hidden">
                    <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs">
                        <span className="line-clamp-5 w-full break-words">{asset.kind === "text" ? asset.data.content : asset.title}</span>
                    </div>
                </div>
            </AssetCover>
            {footer}
        </button>
    );
}

function ReferenceChoiceCard({
    item,
    useDepth,
    loading,
    disabled,
    onChoose,
}: {
    item: ReferenceGalleryItem;
    useDepth: boolean;
    loading: boolean;
    disabled: boolean;
    onChoose: () => void;
}) {
    const translate = useTranslation();
    const display = resolveReferenceDisplayUrls(item, useDepth);
    return (
        <button
            type="button"
            disabled={disabled}
            className="studio-panel-solid relative overflow-hidden text-left transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)] disabled:cursor-wait disabled:opacity-75"
            onClick={onChoose}
        >
            <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--studio-surface-raised)]">
                <img src={display.thumb} alt={item.title} loading="lazy" className="size-full object-cover" />
                {display.isDepth ? (
                    <span className="absolute left-1.5 top-1.5 rounded bg-[var(--studio-primary)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-action-foreground)]">
                        Depth
                    </span>
                ) : null}
                {loading ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[var(--studio-rail)]/80 text-xs text-[var(--studio-ink)]">
                        <LoaderCircle className="size-5 animate-spin text-[var(--studio-primary)]" />
                        <span>{translate("assets.preparingReferenceImage")}</span>
                    </div>
                ) : null}
            </div>
            <div className="flex items-center justify-between gap-2 p-2.5">
                <span className="truncate text-xs! font-medium text-[var(--studio-ink)]!" title={item.title}>
                    {item.title}
                </span>
                {item.category ? <Tag className="m-0 shrink-0 text-[10px]">{item.category}</Tag> : null}
            </div>
        </button>
    );
}

function createInsertPayload(asset: Asset): InsertAssetPayload {
    const libraryMeta: InsertAssetMeta = asset.library
        ? {
              assetId: asset.id,
              library: asset.library,
              note: asset.note,
              tags: asset.tags,
              characterProfile: asset.characterProfile,
              itemProfile: asset.itemProfile,
              sceneProfile: asset.sceneProfile,
          }
        : {};
    if (asset.kind === "text") return { kind: "text", content: asset.data.content, title: asset.title, ...libraryMeta };
    if (asset.kind === "image") {
        return {
            kind: "image",
            dataUrl: asset.data.dataUrl,
            storageKey: asset.data.storageKey,
            mimeType: asset.data.mimeType,
            title: asset.title,
            objectStorage: asset.data.objectStorage,
            ...libraryMeta,
        };
    }
    if (asset.kind === "audio") {
        return {
            kind: "audio",
            url: asset.data.url,
            storageKey: asset.data.storageKey,
            mimeType: asset.data.mimeType,
            bytes: asset.data.bytes,
            durationMs: asset.data.durationMs,
            waveformPeaks: asset.data.waveformPeaks,
            title: asset.title,
            objectStorage: asset.data.objectStorage,
            ...libraryMeta,
        };
    }
    return {
        kind: "video",
        url: asset.data.url,
        storageKey: asset.data.storageKey,
        title: asset.title,
        width: asset.data.width,
        height: asset.data.height,
        objectStorage: asset.data.objectStorage,
        ...libraryMeta,
    };
}

function readInitialKind(value?: string): AssetKind | "all" {
    return value === "text" || value === "image" || value === "video" || value === "audio" ? value : "all";
}

function readInitialSource(value?: string): PickerSource {
    if (value === "library:character" || value === "library:item" || value === "library:scene") {
        return value;
    }
    if (value && REFERENCE_GALLERY_LIBRARIES.some((item) => item.type === value)) {
        return value as ReferenceLibraryType;
    }
    return "my-assets";
}

function assetKindLabel(kind: AssetKind): string {
    return kind === "image"
        ? translate("assets.image")
        : kind === "video"
          ? translate("assets.video")
          : kind === "audio"
            ? translate("assets.audio")
            : translate("assets.text");
}
