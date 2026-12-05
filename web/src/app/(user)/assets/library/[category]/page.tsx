"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Empty, Form, Input, Modal, Pagination, Select } from "antd";
import { Plus, Search, Upload } from "lucide-react";

import { findAssetLibrary } from "@/features/assets/lib/asset-library";
import { paginateAssets, queryAssets } from "@/features/assets/lib/asset-query";
import { AssetLibraryCard } from "@/features/assets/components/asset-library-card";
import { AssetPreviewDialog } from "@/features/assets/components/asset-preview-dialog";
import { downloadAsset } from "@/features/assets/lib/asset-download";
import { useAssetStore, type Asset, type AssetLibrary, type ImageAsset } from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { uploadImage } from "@/features/storage/services/image-storage";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useRouter } from "@/shared/lib/team-navigation";
import { CharacterEntryDialog } from "./character-entry-dialog";

type LibraryFormValues = { title: string; note?: string; tags?: string[] };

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
        if (editingAsset) updateAsset(editingAsset.id, value);
        else addAsset(value);
        message.success(editingAsset ? translate("assets.assetUpdated") : translate("assets.assetSaved"));
        setEditorOpen(false);
    };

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
                    <section className={library === "character" ? "grid gap-5 sm:grid-cols-2" : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}>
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

            {library === "character" ? (
                <CharacterEntryDialog
                    open={editorOpen}
                    asset={editingAsset}
                    libraryLabel={translate(libraryMeta.labelKey)}
                    onClose={() => setEditorOpen(false)}
                    onSave={persist}
                />
            ) : (
                <LibraryEntryDialog
                    open={editorOpen}
                    asset={editingAsset}
                    library={library}
                    libraryLabel={translate(libraryMeta.labelKey)}
                    onClose={() => setEditorOpen(false)}
                    onSave={persist}
                />
            )}
            {library === "character" ? (
                <CharacterEntryDialog
                    readOnly
                    open={Boolean(previewAsset)}
                    asset={previewAsset}
                    libraryLabel={translate(libraryMeta.labelKey)}
                    onClose={() => setPreviewAsset(null)}
                />
            ) : (
                <AssetPreviewDialog
                    asset={previewAsset}
                    onClose={() => setPreviewAsset(null)}
                    onCopy={() => previewAsset && copyAsset(previewAsset)}
                    onDownload={() => previewAsset && downloadAsset(previewAsset)}
                />
            )}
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

function LibraryEntryDialog({
    open,
    asset,
    library,
    libraryLabel,
    onClose,
    onSave,
}: {
    open: boolean;
    asset: Asset | null;
    library: AssetLibrary;
    libraryLabel: string;
    onClose: () => void;
    onSave: (value: Parameters<ReturnType<typeof useAssetStore.getState>["addAsset"]>[0]) => void;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [form] = Form.useForm<LibraryFormValues>();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const [imageDraft, setImageDraft] = useState<ImageAsset["data"] | null>(null);
    const [uploading, setUploading] = useState(false);
    const title = Form.useWatch("title", form) || "";

    useEffect(() => {
        if (!open) return;
        setImageDraft(asset?.kind === "image" ? asset.data : null);
        form.setFieldsValue({
            title: asset?.title || "",
            note: asset?.note || (asset?.kind === "text" ? asset.data.content : ""),
            tags: asset?.tags || [],
        });
    }, [asset, form, open]);

    const uploadContent = async (file?: File) => {
        if (!file?.type.startsWith("image/")) return;
        setUploading(true);
        try {
            const image = await uploadImage(file);
            setImageDraft({
                dataUrl: image.url,
                storageKey: image.storageKey,
                width: image.width,
                height: image.height,
                bytes: image.bytes,
                mimeType: image.mimeType,
                objectStorage: image.objectStorage,
            });
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name.replace(/\.[^.]+$/, ""));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("assets.failedToUploadAssetImage"));
        } finally {
            setUploading(false);
        }
    };

    const save = async () => {
        const values = await form.validateFields();
        const note = values.note?.trim() || "";
        if (!imageDraft && !note) {
            message.error(translate("assets.libraryNeedImageOrDescription"));
            return;
        }
        const common = {
            library,
            title: values.title.trim(),
            coverUrl: imageDraft?.dataUrl || "",
            tags: values.tags || [],
            source: libraryLabel,
            note,
            metadata: { ...(asset?.metadata || {}), source: "asset-library", library },
        };
        if (imageDraft) onSave({ ...common, kind: "image", data: imageDraft });
        else onSave({ ...common, kind: "text", coverUrl: "", data: { content: note } });
    };

    return (
        <Modal
            title={asset ? translate("assets.editAsset") : translate("assets.addLibraryEntry")}
            open={open}
            width={720}
            okText={translate("assets.save")}
            cancelText={translate("assets.cancel")}
            confirmLoading={uploading}
            mask={{ closable: true }}
            destroyOnHidden
            onOk={() => void save()}
            onCancel={onClose}
        >
            <Form form={form} layout="vertical" requiredMark={false} className="pt-2">
                <Form.Item name="title" label={<span className="block">{translate("assets.title")}</span>} rules={[{ required: true, message: translate("assets.enterATitle") }]}>
                    <Input placeholder={translate("assets.aSearchableAssetName")} />
                </Form.Item>
                <Form.Item label={<span className="block">{translate("assets.libraryImage")}</span>}>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button icon={<Upload className="size-4" />} loading={uploading} onClick={() => imageInputRef.current?.click()}>
                            {translate("assets.selectImage")}
                        </Button>
                        {imageDraft ? (
                            <Button onClick={() => setImageDraft(null)}>{translate("assets.removeLibraryImage")}</Button>
                        ) : (
                            <span className="studio-caption text-xs">{translate("assets.noImageSelected")}</span>
                        )}
                    </div>
                    {imageDraft ? (
                        <img src={imageDraft.dataUrl} alt={title || libraryLabel} className="mt-3 max-h-64 w-full rounded-lg object-contain" />
                    ) : null}
                </Form.Item>
                <Form.Item name="note" label={<span className="block">{translate("assets.libraryDescription")}</span>}>
                    <Input.TextArea rows={5} placeholder={translate("assets.libraryDescriptionPlaceholder")} />
                </Form.Item>
                <Form.Item name="tags" label={<span className="block">{translate("assets.tags")}</span>}>
                    <Select mode="tags" tokenSeparators={[",", "，"]} placeholder={translate("assets.pressEnterToAdd")} />
                </Form.Item>
            </Form>
            <input
                ref={imageInputRef}
                hidden
                type="file"
                accept="image/*"
                onChange={(event) => {
                    void uploadContent(event.target.files?.[0]);
                    event.target.value = "";
                }}
            />
        </Modal>
    );
}
