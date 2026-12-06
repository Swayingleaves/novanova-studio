"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Form, Input, Modal, Select } from "antd";

import { AssetCanvasReferenceAlert, confirmAssetSyncUpdate, useAssetCanvasReferences } from "@/features/assets/components/asset-canvas-reference-notice";
import { ProfilePhotoFrame } from "@/features/assets/components/profile-photo-frame";
import { compactItemProfile, firstItemCover, itemProfileSummary } from "@/features/assets/lib/setting-profiles";
import {
    useAssetStore,
    type Asset,
    type CharacterStageImage,
    type ItemProfile,
} from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { uploadImage } from "@/features/storage/services/image-storage";

type ItemFormValues = {
    title: string;
    tags?: string[];
    category?: string;
    material?: string;
    dimensions?: string;
    note?: string;
};

type ItemImageSlot = "mainImage" | "threeViewSheet";

export function ItemEntryDialog({
    open,
    asset,
    libraryLabel,
    readOnly = false,
    onClose,
    onSave,
}: {
    open: boolean;
    asset: Asset | null;
    libraryLabel: string;
    readOnly?: boolean;
    onClose: () => void;
    onSave?: (value: Parameters<ReturnType<typeof useAssetStore.getState>["addAsset"]>[0]) => void;
}) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<ItemFormValues>();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadSlot = useRef<ItemImageSlot>("mainImage");
    const [mainImage, setMainImage] = useState<CharacterStageImage | null>(null);
    const [threeViewSheet, setThreeViewSheet] = useState<CharacterStageImage | null>(null);
    const [uploading, setUploading] = useState(false);
    const referenceSummary = useAssetCanvasReferences(asset?.id, open && !readOnly);

    useEffect(() => {
        if (!open) return;
        const profile = asset?.itemProfile;
        setMainImage(profile?.mainImage || (asset?.kind === "image" ? asset.data : null));
        setThreeViewSheet(profile?.threeViewSheet || null);
        form.setFieldsValue({
            title: asset?.title || "",
            tags: asset?.tags || [],
            category: profile?.category || "",
            material: profile?.material || "",
            dimensions: profile?.dimensions || "",
            note: profile?.note || asset?.note || (asset?.kind === "text" ? asset.data.content : ""),
        });
    }, [asset, form, open]);

    const uploadSlotImage = async (slot: ItemImageSlot, file?: File) => {
        if (!file?.type.startsWith("image/")) return;
        setUploading(true);
        try {
            const image = await uploadImage(file);
            const nextImage: CharacterStageImage = {
                dataUrl: image.url,
                storageKey: image.storageKey,
                width: image.width,
                height: image.height,
                bytes: image.bytes,
                mimeType: image.mimeType,
                objectStorage: image.objectStorage,
            };
            if (slot === "mainImage") setMainImage(nextImage);
            else setThreeViewSheet(nextImage);
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name.replace(/\.[^.]+$/, ""));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("assets.failedToUploadAssetImage"));
        } finally {
            setUploading(false);
        }
    };

    const save = async () => {
        const values = await form.validateFields();
        const profile: ItemProfile | undefined = compactItemProfile({
            mainImage: mainImage || undefined,
            threeViewSheet: threeViewSheet || undefined,
            category: values.category,
            material: values.material,
            dimensions: values.dimensions,
            note: values.note,
        });
        if (!profile) {
            message.error(translate("assets.itemNeedContent"));
            return;
        }
        const cover = firstItemCover(profile);
        const summary = itemProfileSummary(profile);
        const common = {
            library: "item" as const,
            title: values.title.trim(),
            tags: values.tags || [],
            source: libraryLabel,
            note: summary || undefined,
            itemProfile: profile,
            metadata: { ...(asset?.metadata || {}), source: "asset-library", library: "item" },
        };
        const next = cover
            ? { ...common, kind: "image" as const, coverUrl: cover.dataUrl, data: cover }
            : { ...common, kind: "text" as const, coverUrl: "", data: { content: summary || values.title.trim() } };

        confirmAssetSyncUpdate({
            modal,
            summary: referenceSummary,
            translate,
            onConfirm: () => onSave?.(next),
        });
    };

    const caption = (text: string) => <span className="block text-xs text-[var(--studio-muted)]">{text}</span>;

    return (
        <Modal
            open={open}
            width={1000}
            centered
            footer={null}
            className="auth-modal"
            mask={{ closable: true }}
            destroyOnHidden
            styles={{ body: { padding: 0 } }}
            onCancel={onClose}
        >
            <div className="grid lg:h-[min(86vh,760px)] lg:grid-cols-[55%_45%]">
                <aside className="auth-showcase flex min-h-[420px] flex-col gap-4 p-6 lg:h-full lg:min-h-0 lg:p-8">
                    <ProfilePhotoFrame
                        readOnly={readOnly}
                        label={translate("assets.itemMainImage")}
                        image={mainImage}
                        uploading={uploading}
                        onPick={() => {
                            uploadSlot.current = "mainImage";
                            imageInputRef.current?.click();
                        }}
                        onRemove={() => setMainImage(null)}
                    />
                    <ProfilePhotoFrame
                        readOnly={readOnly}
                        label={translate("assets.itemThreeView")}
                        image={threeViewSheet}
                        uploading={uploading}
                        onPick={() => {
                            uploadSlot.current = "threeViewSheet";
                            imageInputRef.current?.click();
                        }}
                        onRemove={() => setThreeViewSheet(null)}
                    />
                </aside>
                <Form form={form} disabled={readOnly} layout="vertical" requiredMark={false} className="flex min-h-[420px] min-w-0 flex-col lg:h-full lg:min-h-0">
                    <div className="flex-1 overflow-y-auto px-6 pb-6 pt-12 lg:px-9 lg:pt-11">
                        <h2 className="mb-5 text-xl font-semibold tracking-tight text-[var(--studio-ink)]">
                            {readOnly ? translate("assets.viewAsset") : asset ? translate("assets.editAsset") : translate("assets.addLibraryEntry")}
                        </h2>
                        {!readOnly && asset ? <AssetCanvasReferenceAlert summary={referenceSummary} className="mb-4" /> : null}
                        <Form.Item name="title" label={caption(translate("assets.itemName"))} rules={[{ required: true, message: translate("assets.enterATitle") }]}>
                            <Input placeholder={translate("assets.itemNamePlaceholder")} />
                        </Form.Item>
                        <Form.Item name="tags" label={caption(translate("assets.tags"))}>
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder={translate("assets.pressEnterToAdd")} />
                        </Form.Item>
                        <div className="grid gap-x-4 sm:grid-cols-2">
                            <Form.Item name="category" label={caption(translate("assets.itemCategory"))}>
                                <Input placeholder={translate("assets.itemCategoryPlaceholder")} />
                            </Form.Item>
                            <Form.Item name="material" label={caption(translate("assets.itemMaterial"))}>
                                <Input placeholder={translate("assets.itemMaterialPlaceholder")} />
                            </Form.Item>
                            <Form.Item name="dimensions" label={caption(translate("assets.itemDimensions"))} className="sm:col-span-2">
                                <Input placeholder={translate("assets.itemDimensionsPlaceholder")} />
                            </Form.Item>
                            <Form.Item name="note" label={caption(translate("assets.itemAppearance"))} className="sm:col-span-2">
                                <Input.TextArea rows={4} placeholder={translate("assets.itemAppearancePlaceholder")} />
                            </Form.Item>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 border-t border-[var(--studio-line)] px-6 py-4 lg:px-9">
                        <Button disabled={false} onClick={onClose}>{translate("assets.cancel")}</Button>
                        {readOnly ? null : (
                            <Button type="primary" loading={uploading} onClick={() => void save()}>
                                {translate("assets.save")}
                            </Button>
                        )}
                    </div>
                </Form>
            </div>
            {readOnly ? null : (
                <input
                    ref={imageInputRef}
                    hidden
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        void uploadSlotImage(uploadSlot.current, file);
                    }}
                />
            )}
        </Modal>
    );
}
