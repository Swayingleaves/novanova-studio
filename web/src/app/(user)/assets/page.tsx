"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { App, Button, Checkbox, Empty, Input, Modal, Pagination, Segmented, Tabs } from "antd";
import { Download, Plus, Search, Trash2, Upload } from "lucide-react";

import { AssetEditorDialog } from "@/features/assets/components/asset-editor-dialog";
import { AssetLibraryCard } from "@/features/assets/components/asset-library-card";
import { AssetPreviewDialog } from "@/features/assets/components/asset-preview-dialog";
import { downloadAsset } from "@/features/assets/lib/asset-download";
import { paginateAssets, queryAssets } from "@/features/assets/lib/asset-query";
import { exportAssets, readAssetPackage } from "@/features/assets/lib/asset-transfer";
import { useAssetStore, type Asset, type AssetKind } from "@/features/assets/stores/use-asset-store";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useRouter, useSearchParams } from "@/shared/lib/team-navigation";
import { StorageOverview } from "./components/storage-overview";
import { CloudFiles } from "./components/cloud-files";

const createKindOptions = (translator: typeof translate = translate): Array<{ label: string; value: AssetKind | "all" }> => [
    {
        get label() {
            return translator("assets.all");
        },
        value: "all",
    },
    {
        get label() {
            return translator("assets.text");
        },
        value: "text",
    },
    {
        get label() {
            return translator("assets.image");
        },
        value: "image",
    },
    {
        get label() {
            return translator("assets.video");
        },
        value: "video",
    },
    {
        get label() {
            return translator("assets.audio");
        },
        value: "audio",
    },
];

export default function AssetsPage() {
    const translate = useTranslation();
    const router = useRouter();
    const searchParameters = useSearchParams();
    const activeTab = searchParameters.get("tab") === "cloudFiles" ? "cloudFiles" : "favorites";
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const copyText = useCopyText();
    const importInputRef = useRef<HTMLInputElement>(null);
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const removeAsset = useAssetStore((state) => state.removeAsset);
    const removeAssets = useAssetStore((state) => state.removeAssets);
    const [keyword, setKeyword] = useState("");
    const [kind, setKind] = useState<AssetKind | "all">("all");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(12);
    const [editorOpen, setEditorOpen] = useState(false);
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
    const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
    const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
    const [batchDeleting, setBatchDeleting] = useState(false);
    const filteredAssets = useMemo(() => queryAssets(assets, { keyword, kind, library: "general" }), [assets, keyword, kind, translate.locale]);
    const result = useMemo(() => paginateAssets(filteredAssets, page, pageSize), [filteredAssets, page, pageSize, translate.locale]);
    const currentPageIds = useMemo(() => result.items.map((asset) => asset.id), [result.items]);
    const activeSelectedIds = useMemo(() => selectedIds.filter((id) => currentPageIds.includes(id)), [selectedIds, currentPageIds]);
    const allCurrentSelected = currentPageIds.length > 0 && activeSelectedIds.length === currentPageIds.length;
    const someCurrentSelected = activeSelectedIds.length > 0 && activeSelectedIds.length < currentPageIds.length;

    const changeQuery = (next: { keyword?: string; kind?: AssetKind | "all" }) => {
        if (next.keyword !== undefined) setKeyword(next.keyword);
        if (next.kind !== undefined) setKind(next.kind);
        setPage(1);
        setSelectedIds([]);
    };
    const toggleAssetSelected = (id: string, checked: boolean) => {
        setSelectedIds((current) => (checked ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id)));
    };
    const toggleSelectAllCurrent = (checked: boolean) => {
        setSelectedIds(checked ? currentPageIds : []);
    };
    const openCreate = () => {
        setEditingAsset(null);
        setEditorOpen(true);
    };
    const openEdit = (asset: Asset) => {
        setEditingAsset(asset);
        setEditorOpen(true);
    };
    const copyAsset = (asset: Asset) => {
        if (asset.kind === "text") copyText(asset.data.content, translate("assets.textCopied"));
    };
    const exportAll = async () => {
        if (!assets.length) return void message.warning(translate("assets.noAssetsToExport"));
        await exportAssets(assets);
    };
    const importPackage = async (file?: File) => {
        if (!file) return;
        try {
            const importedAssets = await readAssetPackage(file);
            importedAssets.forEach((asset) => addAsset(createImportedAsset(asset)));
            message.success(translate("assets.importedAssets", { value0: importedAssets.length }));
        } catch {
            message.error(translate("assets.invalidAssetArchiveChooseAnotherFile"));
        } finally {
            if (importInputRef.current) importInputRef.current.value = "";
        }
    };
    const confirmDelete = () => {
        if (!deletingAsset) return;
        removeAsset(deletingAsset.id);
        setSelectedIds((current) => current.filter((id) => id !== deletingAsset.id));
        setDeletingAsset(null);
        message.success(translate("assets.assetDeleted"));
    };
    const confirmBatchDelete = async () => {
        if (!activeSelectedIds.length || batchDeleting) return;
        setBatchDeleting(true);
        try {
            const count = activeSelectedIds.length;
            await removeAssets(activeSelectedIds);
            setSelectedIds([]);
            setBatchDeleteOpen(false);
            message.success(translate("assets.assetsDeleted", { value0: count }));
            void queryClient.invalidateQueries({ queryKey: ["storageCapacity"] });
            void queryClient.invalidateQueries({ queryKey: ["storageFiles"] });
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("assets.batchDeleteAssetsFailed"));
        } finally {
            setBatchDeleting(false);
        }
    };

    return (
        <main className="px-4 py-6 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-col gap-5">
                <header className="flex flex-col gap-4 border-b border-[var(--studio-line)] pb-5 lg:flex-row lg:items-end lg:justify-between">
                    <div>
                        <p className="studio-caption text-xs">{translate("assets.contentResources")}</p>
                        <h1 className="studio-title mt-2 text-2xl font-semibold">{translate("assets.myAssets")}</h1>
                        <p className="studio-subtitle mt-2 text-sm">{translate("assets.manageTextImagesAndVideosCentrallyForReuseIn")}</p>
                    </div>
                    {activeTab === "favorites" ? (
                        <div className="flex flex-wrap gap-2">
                            <Button icon={<Download className="size-4" />} onClick={() => void exportAll()}>
                                {translate("assets.export")}
                            </Button>
                            <Button icon={<Upload className="size-4" />} onClick={() => importInputRef.current?.click()}>
                                {translate("assets.import")}
                            </Button>
                            <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                                {translate("assets.addAsset")}
                            </Button>
                        </div>
                    ) : null}
                </header>
                <StorageOverview />
                <Tabs
                    activeKey={activeTab}
                    destroyOnHidden
                    onChange={(tab) => router.replace(tab === "cloudFiles" ? "/assets?tab=cloudFiles" : "/assets", { scroll: false })}
                    items={[
                        {
                            key: "favorites",
                            label: translate("storage.assetFavorites"),
                            children: (
                                <div className="flex flex-col gap-5">
                                    <section className="studio-glass flex flex-col gap-3 rounded-lg p-3 sm:flex-row sm:items-center sm:justify-between" aria-label={translate("assets.filterAssets")}>
                                        <Input
                                            allowClear
                                            prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                                            value={keyword}
                                            placeholder={translate("assets.searchTitleContentTagsOrSource")}
                                            className="sm:max-w-lg"
                                            onChange={(event) => changeQuery({ keyword: event.target.value })}
                                        />
                                        <Segmented options={createKindOptions(translate)} value={kind} onChange={(value) => changeQuery({ kind: value as AssetKind | "all" })} />
                                    </section>

                                    {result.items.length ? (
                                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2">
                                            <div className="flex flex-wrap items-center gap-3">
                                                <Checkbox
                                                    checked={allCurrentSelected}
                                                    indeterminate={someCurrentSelected}
                                                    onChange={(event) => toggleSelectAllCurrent(event.target.checked)}
                                                >
                                                    <span className="text-xs text-[var(--studio-text)]">{translate("assets.selectAllOnPage")}</span>
                                                </Checkbox>
                                                {activeSelectedIds.length ? (
                                                    <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                                                        {translate("assets.selectedAssetCount", { value0: activeSelectedIds.length })}
                                                    </span>
                                                ) : null}
                                            </div>
                                            {activeSelectedIds.length ? (
                                                <div className="flex items-center gap-2">
                                                    <Button type="text" size="small" onClick={() => setSelectedIds([])}>
                                                        {translate("assets.clearSelection")}
                                                    </Button>
                                                    <Button
                                                        danger
                                                        size="small"
                                                        icon={<Trash2 className="size-3.5" aria-hidden />}
                                                        onClick={() => setBatchDeleteOpen(true)}
                                                    >
                                                        {translate("assets.batchDelete")}
                                                    </Button>
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : null}

                                    {result.items.length ? (
                                        <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                            {result.items.map((asset) => (
                                                <AssetLibraryCard
                                                    key={asset.id}
                                                    asset={asset}
                                                    selectable
                                                    selected={activeSelectedIds.includes(asset.id)}
                                                    onSelectedChange={(checked) => toggleAssetSelected(asset.id, checked)}
                                                    onPreview={() => setPreviewAsset(asset)}
                                                    onEdit={() => openEdit(asset)}
                                                    onCopy={() => copyAsset(asset)}
                                                    onDownload={() => downloadAsset(asset)}
                                                    onDelete={() => setDeletingAsset(asset)}
                                                />
                                            ))}
                                        </section>
                                    ) : (
                                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("assets.noAssetsFound")} className="py-20" />
                                    )}

                                    {result.total ? (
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
                                                setSelectedIds([]);
                                            }}
                                        />
                                    ) : null}
                                </div>
                            ),
                        },
                        { key: "cloudFiles", label: translate("storage.cloudFiles"), children: <CloudFiles /> },
                    ]}
                />
            </div>

            <AssetEditorDialog open={editorOpen} asset={editingAsset} onClose={() => setEditorOpen(false)} />
            <AssetPreviewDialog asset={previewAsset} onClose={() => setPreviewAsset(null)} onCopy={() => previewAsset && copyAsset(previewAsset)} onDownload={() => previewAsset && downloadAsset(previewAsset)} />
            <input ref={importInputRef} hidden type="file" accept="application/zip,.zip" onChange={(event) => void importPackage(event.target.files?.[0])} />
            <Modal
                title={translate("assets.deleteAsset")}
                open={Boolean(deletingAsset)}
                okText={translate("assets.confirmDeletion")}
                cancelText={translate("assets.cancel")}
                okButtonProps={{ danger: true }}
                onOk={confirmDelete}
                onCancel={() => setDeletingAsset(null)}
            >
                <p>
                    「{deletingAsset?.title}
                    {translate("assets.willBeRemovedFromTheLibraryThisCannotBe")}
                </p>
            </Modal>
            <Modal
                title={translate("assets.batchDeleteAssetsTitle")}
                open={batchDeleteOpen}
                okText={translate("assets.confirmDeletion")}
                cancelText={translate("assets.cancel")}
                okButtonProps={{ danger: true }}
                confirmLoading={batchDeleting}
                closable={!batchDeleting}
                mask={{ closable: !batchDeleting }}
                onOk={() => void confirmBatchDelete()}
                onCancel={() => !batchDeleting && setBatchDeleteOpen(false)}
            >
                <p>{translate("assets.batchDeleteAssetsConfirm", { value0: activeSelectedIds.length })}</p>
            </Modal>
        </main>
    );
}

function createImportedAsset(asset: Asset): Parameters<ReturnType<typeof useAssetStore.getState>["addAsset"]>[0] {
    const payload = { ...asset } as Record<string, unknown>;
    delete payload.id;
    delete payload.createdAt;
    delete payload.updatedAt;
    return payload as Parameters<ReturnType<typeof useAssetStore.getState>["addAsset"]>[0];
}
