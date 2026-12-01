"use client";

import { use, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Empty, Input, Modal, Pagination, Select, Spin, Tag } from "antd";
import { Copy, Download, FolderPlus, Plus, Search, Trash2, Upload } from "lucide-react";

import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { uploadImage, type UploadedImage } from "@/features/storage/services/image-storage";
import {
    createReferenceGalleryItem,
    deleteReferenceGalleryItem,
    findReferenceLibraryMeta,
    listReferenceGalleryItems,
    resolveReferenceImageForInsert,
    type ReferenceGalleryItem,
} from "@/services/api/reference-gallery";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useRouter } from "@/shared/lib/team-navigation";

export default function ReferenceGalleryPage({ params }: { params: Promise<{ category: string }> }) {
    const { category: rawCategory } = use(params);
    const translate = useTranslation();
    const router = useRouter();
    const queryClient = useQueryClient();
    const { message } = App.useApp();
    const copyText = useCopyText();
    const addAsset = useAssetStore((state) => state.addAsset);

    const libraryMeta = findReferenceLibraryMeta(rawCategory);
    const libraryType = libraryMeta?.type;

    const [keyword, setKeyword] = useState("");
    const [debouncedKeyword, setDebouncedKeyword] = useState("");
    const [selectedCategory, setSelectedCategory] = useState<string | undefined>(undefined);
    const [selectedSubCategory, setSelectedSubCategory] = useState<string | undefined>(undefined);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(24);
    const [previewItem, setPreviewItem] = useState<ReferenceGalleryItem | null>(null);
    const [deletingItem, setDeletingItem] = useState<ReferenceGalleryItem | null>(null);
    const [createOpen, setCreateOpen] = useState(false);
    const [savingAssetId, setSavingAssetId] = useState<string | null>(null);

    /* 非法子库路径自动重定向到动作姿势库 */
    useEffect(() => {
        if (!libraryMeta) {
            router.replace("/assets/reference/pose");
        }
    }, [libraryMeta, router]);

    /* 切换子库时重置筛选与分页 */
    useEffect(() => {
        setKeyword("");
        setDebouncedKeyword("");
        setSelectedCategory(undefined);
        setSelectedSubCategory(undefined);
        setPage(1);
    }, [libraryType]);

    /* 关键词防抖 */
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedKeyword(keyword.trim());
            setPage(1);
        }, 250);
        return () => window.clearTimeout(timer);
    }, [keyword]);

    const query = useQuery({
        queryKey: ["reference-gallery", libraryType, selectedCategory ?? "", selectedSubCategory ?? "", debouncedKeyword, page, pageSize],
        queryFn: () =>
            listReferenceGalleryItems({
                libraryType: libraryType!,
                category: selectedCategory,
                subCategory: selectedSubCategory,
                keyword: debouncedKeyword,
                page,
                pageSize,
            }),
        enabled: Boolean(libraryType),
    });

    if (!libraryMeta || !libraryType) return null;

    const data = query.data;
    const items = data?.items ?? [];
    const total = data?.total ?? 0;
    const categories = data?.categories ?? [];
    const subCategories = data?.subCategories ?? [];

    const handleSaveToMyAssets = async (item: ReferenceGalleryItem) => {
        setSavingAssetId(item.id);
        try {
            const uploaded = await resolveReferenceImageForInsert(item);
            addAsset({
                kind: "image",
                title: item.title,
                coverUrl: uploaded.url,
                tags: item.tags,
                source: translate(libraryMeta.labelKey),
                note: item.promptKeywords || undefined,
                data: {
                    dataUrl: uploaded.url,
                    storageKey: uploaded.storageKey,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                    objectStorage: uploaded.objectStorage,
                },
                metadata: {
                    source: "reference-gallery",
                    referenceId: item.id,
                    libraryType: item.libraryType,
                },
            });
            message.success(translate("assets.savedToMyAssets"));
        } catch {
            message.error(translate("assets.failedToPrepareReferenceImage"));
        } finally {
            setSavingAssetId(null);
        }
    };

    const handleDownload = (item: ReferenceGalleryItem) => {
        const anchor = document.createElement("a");
        anchor.href = item.imageUrl;
        anchor.download = `${item.title || item.id}`;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.click();
    };

    const handleConfirmDelete = async () => {
        if (!deletingItem) return;
        try {
            await deleteReferenceGalleryItem(deletingItem.id);
            message.success(translate("assets.referenceDeleted"));
            setDeletingItem(null);
            if (previewItem?.id === deletingItem.id) setPreviewItem(null);
            await queryClient.invalidateQueries({ queryKey: ["reference-gallery", libraryType] });
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("common.serverRequestFailed_5ed90b"));
        }
    };

    return (
        <main className="px-4 py-6 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-col gap-5">
                <header className="flex flex-col gap-4 border-b border-[var(--studio-line)] pb-5 lg:flex-row lg:items-end lg:justify-between">
                    <div>
                        <p className="studio-caption text-xs">{translate("assets.referenceGallery")}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-2.5">
                            <h1 className="studio-title text-2xl font-semibold">{translate(libraryMeta.labelKey)}</h1>
                            <Tag className="m-0">{translate("assets.totalReferenceCount", { value0: total })}</Tag>
                        </div>
                        <p className="studio-subtitle mt-2 text-sm">{translate(libraryMeta.descriptionKey)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                            {translate("assets.addReference")}
                        </Button>
                    </div>
                </header>

                <section
                    className="studio-glass flex flex-col gap-3 rounded-lg p-3 lg:flex-row lg:items-center"
                    aria-label={translate("assets.filterAssets")}
                >
                    <Input
                        allowClear
                        prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                        value={keyword}
                        placeholder={translate("assets.searchReferencePlaceholder")}
                        className="lg:max-w-md"
                        onChange={(event) => setKeyword(event.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                        {categories.length ? (
                            <Select
                                allowClear
                                value={selectedCategory}
                                placeholder={translate("assets.allCategories")}
                                className="min-w-[160px]"
                                options={categories.map((cat) => ({ label: cat, value: cat }))}
                                onChange={(value) => {
                                    setSelectedCategory(value);
                                    setSelectedSubCategory(undefined);
                                    setPage(1);
                                }}
                            />
                        ) : null}
                        {subCategories.length ? (
                            <Select
                                allowClear
                                value={selectedSubCategory}
                                placeholder={translate("assets.allSubCategories")}
                                className="min-w-[160px]"
                                options={subCategories.map((sub) => ({ label: sub, value: sub }))}
                                onChange={(value) => {
                                    setSelectedSubCategory(value);
                                    setPage(1);
                                }}
                            />
                        ) : null}
                    </div>
                </section>

                {query.isPending ? (
                    <div className="flex h-64 items-center justify-center">
                        <Spin />
                    </div>
                ) : items.length ? (
                    <section className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {items.map((item) => (
                            <article key={item.id} className="studio-panel-solid flex flex-col overflow-hidden">
                                <button
                                    type="button"
                                    className="group relative block w-full overflow-hidden bg-[var(--studio-surface-raised)] text-left"
                                    onClick={() => setPreviewItem(item)}
                                >
                                    <img
                                        src={item.thumbnailUrl || item.imageUrl}
                                        alt={item.title}
                                        loading="lazy"
                                        className="aspect-[3/4] w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                    />
                                    <span className="absolute right-2 top-2 rounded bg-[var(--studio-rail)]/85 px-1.5 py-0.5 text-[11px] text-[var(--studio-ink)] backdrop-blur-xs">
                                        {item.builtin ? translate("assets.builtinBadge") : translate("assets.customBadge")}
                                    </span>
                                </button>
                                <div className="flex flex-1 flex-col p-3">
                                    <h2 className="studio-title line-clamp-2 text-sm font-medium leading-snug" title={item.title}>
                                        {item.title}
                                    </h2>
                                    <div className="mt-2 flex flex-wrap gap-1">
                                        {item.category ? <Tag className="m-0 text-[11px]">{item.category}</Tag> : null}
                                        {item.subCategory && item.subCategory !== item.category ? (
                                            <Tag className="m-0 text-[11px]">{item.subCategory}</Tag>
                                        ) : null}
                                    </div>
                                    <div className="mt-auto flex flex-wrap gap-1 pt-3">
                                        <Button
                                            size="small"
                                            icon={<FolderPlus className="size-3.5" />}
                                            loading={savingAssetId === item.id}
                                            onClick={() => void handleSaveToMyAssets(item)}
                                        >
                                            {translate("assets.saveToMyAssets")}
                                        </Button>
                                        {item.promptKeywords ? (
                                            <Button
                                                size="small"
                                                icon={<Copy className="size-3.5" />}
                                                onClick={() => copyText(item.promptKeywords!, translate("assets.keywordsCopied"))}
                                                aria-label={translate("assets.copyKeywords")}
                                                title={translate("assets.copyKeywords")}
                                            />
                                        ) : null}
                                        {item.owner ? (
                                            <Button
                                                size="small"
                                                danger
                                                icon={<Trash2 className="size-3.5" />}
                                                onClick={() => setDeletingItem(item)}
                                                aria-label={translate("assets.delete")}
                                                title={translate("assets.delete")}
                                            />
                                        ) : null}
                                    </div>
                                </div>
                            </article>
                        ))}
                    </section>
                ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("assets.noReferencesFound")} className="py-20">
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                            {translate("assets.addReference")}
                        </Button>
                    </Empty>
                )}

                {total > pageSize ? (
                    <Pagination
                        className="self-center"
                        current={page}
                        pageSize={pageSize}
                        total={total}
                        showSizeChanger
                        pageSizeOptions={[24, 48, 72]}
                        onChange={(nextPage, nextPageSize) => {
                            setPage(nextPage);
                            setPageSize(nextPageSize);
                        }}
                    />
                ) : null}
            </div>

            {/* 详情预览弹窗 */}
            <Modal
                title={previewItem?.title}
                open={Boolean(previewItem)}
                onCancel={() => setPreviewItem(null)}
                footer={null}
                width={820}
                centered
                mask={{ closable: true }}
                destroyOnHidden
            >
                {previewItem ? (
                    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_280px]">
                        <div className="flex items-center justify-center overflow-hidden rounded-lg bg-[var(--studio-surface-raised)]">
                            <img src={previewItem.imageUrl} alt={previewItem.title} className="max-h-[70vh] w-full object-contain" />
                        </div>
                        <div className="flex flex-col gap-4">
                            <div>
                                <p className="studio-caption text-xs">{translate("assets.categoryLabel")}</p>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {previewItem.category ? <Tag className="m-0">{previewItem.category}</Tag> : null}
                                    {previewItem.subCategory ? <Tag className="m-0">{previewItem.subCategory}</Tag> : null}
                                </div>
                            </div>
                            {previewItem.tags.length ? (
                                <div>
                                    <p className="studio-caption text-xs">{translate("assets.tags")}</p>
                                    <div className="mt-1.5 flex flex-wrap gap-1">
                                        {previewItem.tags.map((tag) => (
                                            <Tag key={tag} className="m-0 text-xs">
                                                {tag}
                                            </Tag>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                            {previewItem.promptKeywords ? (
                                <div>
                                    <p className="studio-caption text-xs">{translate("assets.keywordsLabel")}</p>
                                    <p className="mt-1.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2.5 text-xs leading-5 text-[var(--studio-text)]">
                                        {previewItem.promptKeywords}
                                    </p>
                                </div>
                            ) : null}
                            <div className="mt-auto flex flex-col gap-2 pt-2">
                                <Button
                                    type="primary"
                                    icon={<FolderPlus className="size-4" />}
                                    loading={savingAssetId === previewItem.id}
                                    onClick={() => void handleSaveToMyAssets(previewItem)}
                                >
                                    {translate("assets.saveToMyAssets")}
                                </Button>
                                {previewItem.promptKeywords ? (
                                    <Button
                                        icon={<Copy className="size-4" />}
                                        onClick={() => copyText(previewItem.promptKeywords!, translate("assets.keywordsCopied"))}
                                    >
                                        {translate("assets.copyKeywords")}
                                    </Button>
                                ) : null}
                                <Button icon={<Download className="size-4" />} onClick={() => handleDownload(previewItem)}>
                                    {translate("assets.download")}
                                </Button>
                                {previewItem.owner ? (
                                    <Button danger icon={<Trash2 className="size-4" />} onClick={() => setDeletingItem(previewItem)}>
                                        {translate("assets.delete")}
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                    </div>
                ) : null}
            </Modal>

            {/* 删除确认弹窗 */}
            <Modal
                title={translate("assets.deleteReference")}
                open={Boolean(deletingItem)}
                okText={translate("assets.confirmDeletion")}
                cancelText={translate("assets.cancel")}
                okButtonProps={{ danger: true }}
                mask={{ closable: true }}
                onOk={() => void handleConfirmDelete()}
                onCancel={() => setDeletingItem(null)}
            >
                <p>
                    「{deletingItem?.title}
                    {translate("assets.deleteReferenceConfirm")}
                </p>
            </Modal>

            {/* 新增自定义参考图弹窗 */}
            <CreateReferenceDialog
                open={createOpen}
                libraryType={libraryType}
                libraryLabel={translate(libraryMeta.labelKey)}
                onClose={() => setCreateOpen(false)}
                onCreated={async () => {
                    setCreateOpen(false);
                    await queryClient.invalidateQueries({ queryKey: ["reference-gallery", libraryType] });
                }}
            />
        </main>
    );
}

function CreateReferenceDialog({
    open,
    libraryType,
    libraryLabel,
    onClose,
    onCreated,
}: {
    open: boolean;
    libraryType: NonNullable<ReturnType<typeof findReferenceLibraryMeta>>["type"];
    libraryLabel: string;
    onClose: () => void;
    onCreated: () => Promise<void>;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [title, setTitle] = useState("");
    const [category, setCategory] = useState("");
    const [subCategory, setSubCategory] = useState("");
    const [tagsText, setTagsText] = useState("");
    const [promptKeywords, setPromptKeywords] = useState("");
    const [imageUrl, setImageUrl] = useState("");
    const [uploadedMeta, setUploadedMeta] = useState<UploadedImage | null>(null);
    const [uploading, setUploading] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!open) return;
        setTitle("");
        setCategory("");
        setSubCategory("");
        setTagsText("");
        setPromptKeywords("");
        setImageUrl("");
        setUploadedMeta(null);
    }, [open]);

    const handleFileUpload = async (file?: File) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.warning(translate("assets.selectAnImageFile"));
            return;
        }
        setUploading(true);
        try {
            const uploaded = await uploadImage(file);
            setUploadedMeta(uploaded);
            setImageUrl(uploaded.url);
            if (!title.trim()) {
                setTitle(file.name.replace(/\.[^.]+$/, ""));
            }
        } catch {
            message.error(translate("assets.failedToUploadAssetImage"));
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const handleSubmit = async () => {
        if (!title.trim()) {
            message.warning(translate("assets.enterATitle"));
            return;
        }
        if (!imageUrl.trim()) {
            message.warning(translate("assets.selectAnImageFile"));
            return;
        }
        setSubmitting(true);
        try {
            const tags = tagsText
                .split(/[,，\s]+/)
                .map((item) => item.trim())
                .filter(Boolean);
            await createReferenceGalleryItem({
                libraryType,
                title: title.trim(),
                category: category.trim() || undefined,
                subCategory: subCategory.trim() || undefined,
                tags,
                promptKeywords: promptKeywords.trim() || undefined,
                thumbnailUrl: imageUrl.trim(),
                imageUrl: imageUrl.trim(),
                metadata: uploadedMeta
                    ? {
                          storageKey: uploadedMeta.storageKey,
                          width: uploadedMeta.width,
                          height: uploadedMeta.height,
                          bytes: uploadedMeta.bytes,
                          mimeType: uploadedMeta.mimeType,
                          objectStorage: uploadedMeta.objectStorage,
                      }
                    : undefined,
            });
            message.success(translate("assets.referenceSaved"));
            await onCreated();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("common.serverRequestFailed_5ed90b"));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            title={`${translate("assets.addReference")} · ${libraryLabel}`}
            open={open}
            okText={translate("assets.save")}
            cancelText={translate("assets.cancel")}
            confirmLoading={submitting}
            mask={{ closable: true }}
            onOk={() => void handleSubmit()}
            onCancel={onClose}
            destroyOnHidden
        >
            <div className="flex flex-col gap-3.5 pt-2">
                <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.image")}</label>
                    <div className="flex gap-2">
                        <Input
                            value={imageUrl}
                            placeholder={translate("assets.imageURLOrLocalUpload")}
                            onChange={(event) => {
                                setImageUrl(event.target.value);
                                setUploadedMeta(null);
                            }}
                        />
                        <Button icon={<Upload className="size-4" />} loading={uploading} onClick={() => fileInputRef.current?.click()}>
                            {translate("assets.upload")}
                        </Button>
                        <input
                            ref={fileInputRef}
                            hidden
                            type="file"
                            accept="image/*"
                            onChange={(event) => void handleFileUpload(event.target.files?.[0])}
                        />
                    </div>
                    {imageUrl ? (
                        <div className="mt-2 overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                            <img src={imageUrl} alt={title || libraryLabel} className="max-h-48 w-full object-contain" />
                        </div>
                    ) : null}
                </div>

                <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.title")}</label>
                    <Input value={title} placeholder={translate("assets.aSearchableAssetName")} onChange={(event) => setTitle(event.target.value)} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.categoryLabel")}</label>
                        <Input value={category} placeholder={translate("assets.categoryPlaceholder")} onChange={(event) => setCategory(event.target.value)} />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.subCategoryLabel")}</label>
                        <Input value={subCategory} placeholder={translate("assets.subCategoryPlaceholder")} onChange={(event) => setSubCategory(event.target.value)} />
                    </div>
                </div>

                <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.tags")}</label>
                    <Input value={tagsText} placeholder="逗号或空格分隔" onChange={(event) => setTagsText(event.target.value)} />
                </div>

                <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("assets.keywordsLabel")}</label>
                    <Input.TextArea
                        rows={2}
                        value={promptKeywords}
                        placeholder={translate("assets.keywordsPlaceholder")}
                        onChange={(event) => setPromptKeywords(event.target.value)}
                    />
                </div>
            </div>
        </Modal>
    );
}
