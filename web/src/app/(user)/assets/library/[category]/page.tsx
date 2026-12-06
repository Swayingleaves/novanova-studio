"use client";

import { use, useEffect, useMemo, useState } from "react";
import { App, Button, Empty, Input, Modal, Pagination } from "antd";
import { Plus, Search } from "lucide-react";

import { findAssetLibrary } from "@/features/assets/lib/asset-library";
import { findAssetCanvasReferences } from "@/features/assets/lib/asset-canvas-references";
import { downloadAsset } from "@/features/assets/lib/asset-download";
import { paginateAssets, queryAssets } from "@/features/assets/lib/asset-query";
import { AssetLibraryCard } from "@/features/assets/components/asset-library-card";
import { useAssetStore, type Asset } from "@/features/assets/stores/use-asset-store";
import { useCanvasStore } from "@/features/canvas/stores/use-canvas-store";
import { useTranslation } from "@/features/locale/use-translation";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useRouter } from "@/shared/lib/team-navigation";
import { CharacterEntryDialog } from "./character-entry-dialog";
import { ItemEntryDialog } from "./item-entry-dialog";
import { SceneEntryDialog } from "./scene-entry-dialog";

export default function AssetLibraryPage({ params }: { params: Promise<{ category: string }> }) {
    const { category } = use(params);
    const translate = useTranslation();
    const router = useRouter();
    const { message } = App.useApp();
    const copyText = useCopyText();
    const libraryMeta = findAssetLibrary(category);
    const library = libraryMeta?.type;
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const removeAsset = useAssetStore((state) => state.removeAsset);

    const [keyword, setKeyword] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(12);
    const [editorOpen, setEditorOpen] = useState(false);
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
    const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
    const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);

    useEffect(() => {
        if (!libraryMeta) router.replace("/assets");
    }, [libraryMeta, router]);

    useEffect(() => {
        setKeyword("");
        setPage(1);
        setEditorOpen(false);
        setEditingAsset(null);
        setPreviewAsset(null);
        setDeletingAsset(null);
    }, [library]);

    const libraryAssets = useMemo(
        () => (library ? queryAssets(assets, { keyword, kind: "all", library }) : []),
        [assets, keyword, library],
    );
    const result = useMemo(() => paginateAssets(libraryAssets, page, pageSize), [libraryAssets, page, pageSize]);

    if (!libraryMeta || !library) return null;

    const openCreate = () => {
        setEditingAsset(null);
        setEditorOpen(true);
    };
    const copyAsset = (asset: Asset) => {
        if (asset.kind === "text") copyText(asset.data.content, translate("assets.textCopied"));
    };
    const confirmDelete = () => {
        if (!deletingAsset) return;
        removeAsset(deletingAsset.id);
        if (previewAsset?.id === deletingAsset.id) setPreviewAsset(null);
        setDeletingAsset(null);
        message.success(translate("assets.assetDeleted"));
    };
    const persist = (value: Parameters<typeof addAsset>[0]) => {
        if (editingAsset) {
            updateAsset(editingAsset.id, value);
            const { canvases } = findAssetCanvasReferences(useCanvasStore.getState().documents, editingAsset.id);
            message.success(
                canvases.length
                    ? translate("assets.assetUpdatedAndSynced", { value0: canvases.length })
                    : translate("assets.assetUpdated"),
            );
        } else {
            addAsset(value);
            message.success(translate("assets.assetSaved"));
        }
        setEditorOpen(false);
    };

    const Dialog = library === "character" ? CharacterEntryDialog : library === "item" ? ItemEntryDialog : SceneEntryDialog;

    return (
        <main className="px-4 py-6 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-col gap-5">
                <header className="flex flex-col gap-4 border-b border-[var(--studio-line)] pb-5 lg:flex-row lg:items-end lg:justify-between">
                    <div>
                        <p className="studio-caption text-xs">{translate("assets.myAssets")}</p>
                        <h1 className="studio-title mt-2 text-2xl font-semibold">{translate(libraryMeta.labelKey)}</h1>
                        <p className="studio-subtitle mt-2 text-sm">{translate(libraryMeta.descriptionKey)}</p>
                    </div>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("assets.addLibraryEntry")}
                    </Button>
                </header>

                <section className="studio-glass flex flex-col gap-3 rounded-lg p-3" aria-label={translate("assets.filterAssets")}>
                    <Input
                        allowClear
                        prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                        value={keyword}
                        placeholder={translate("assets.searchLibraryPlaceholder")}
                        className="sm:max-w-lg"
                        onChange={(event) => {
                            setKeyword(event.target.value);
                            setPage(1);
                        }}
                    />
                </section>

                {result.items.length ? (
                    <section className={library === "character" || library === "scene" ? "grid gap-5 sm:grid-cols-2" : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}>
                        {result.items.map((asset) => (
                            <AssetLibraryCard
                                key={asset.id}
                                asset={asset}
                                onPreview={() => setPreviewAsset(asset)}
                                onEdit={() => {
                                    setEditingAsset(asset);
                                    setEditorOpen(true);
                                }}
                                onCopy={() => copyAsset(asset)}
                                onDownload={() => downloadAsset(asset)}
                                onDelete={() => setDeletingAsset(asset)}
                            />
                        ))}
                    </section>
                ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("assets.noLibraryEntries")} className="py-20">
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                            {translate("assets.addLibraryEntry")}
                        </Button>
                    </Empty>
                )}

                {result.total > pageSize ? (
                    <Pagination
                        className="self-center"
                        current={result.page}
                        pageSize={result.pageSize}
                        total={result.total}
                        showSizeChanger
                        pageSizeOptions={[12, 24, 48]}
                        onChange={(nextPage, nextPageSize) => {
                            setPage(nextPage);
                            setPageSize(nextPageSize);
                        }}
                    />
                ) : null}
            </div>

            <Dialog
                open={editorOpen}
                asset={editingAsset}
                libraryLabel={translate(libraryMeta.labelKey)}
                onClose={() => setEditorOpen(false)}
                onSave={persist}
            />
            <Dialog
                readOnly
                open={Boolean(previewAsset)}
                asset={previewAsset}
                libraryLabel={translate(libraryMeta.labelKey)}
                onClose={() => setPreviewAsset(null)}
            />

            <Modal
                title={translate("assets.deleteAsset")}
                open={Boolean(deletingAsset)}
                okText={translate("assets.confirmDeletion")}
                cancelText={translate("assets.cancel")}
                okButtonProps={{ danger: true }}
                mask={{ closable: true }}
                onOk={confirmDelete}
                onCancel={() => setDeletingAsset(null)}
            >
                <p>
                    「{deletingAsset?.title}
                    {translate("assets.willBeRemovedFromTheLibraryThisCannotBe")}
                </p>
            </Modal>
        </main>
    );
}
