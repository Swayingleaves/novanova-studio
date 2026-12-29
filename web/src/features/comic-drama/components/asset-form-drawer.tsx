"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Drawer, Form, Input, Select, Spin } from "antd";
import { FolderOpen, ImagePlus, Trash2, Upload } from "lucide-react";

import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { useTranslation } from "@/features/locale/use-translation";
import { listComicDramaAssetVersions } from "@/services/api/comic-drama";
import { uploadServerMedia } from "@/services/api/server-media";
import {
    buildLibraryAssetDescription,
    COMIC_DRAMA_ASSET_TYPE_LABELS,
} from "../lib/link-library-asset";
import { resolvePrimaryAssetVersion } from "../lib/asset-primary-version";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type {
    ComicDramaAsset,
    ComicDramaAssetInput,
    ComicDramaAssetType,
    ComicDramaAssetVersion,
    ComicDramaShot,
} from "../types";

type AssetFormValues = ComicDramaAssetInput & {
    voiceDescription?: string;
};

type UploadedAssetImage = {
    id: string;
    storageKey: string;
    url: string;
    mimeType: string;
    name: string;
};

type AssetFormDrawerProps = {
    open: boolean;
    editingAsset?: ComicDramaAsset | null;
    defaultAssetType?: ComicDramaAssetType;
    /** 传入时，新建资产后会自动关联到该镜头。 */
    targetShot?: ComicDramaShot | null;
    onClose: () => void;
    onSaved?: () => void;
};

const ASSET_TYPE_LABELS = COMIC_DRAMA_ASSET_TYPE_LABELS;

function readFirstReferenceMedia(version?: ComicDramaAssetVersion | null): UploadedAssetImage | null {
    if (!version || !Array.isArray(version.referenceMedia)) return null;
    for (const raw of version.referenceMedia) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Record<string, unknown>;
        const url = typeof item.url === "string" ? item.url.trim() : "";
        const storageKey = typeof item.storageKey === "string" ? item.storageKey.trim() : "";
        if (!url && !storageKey) continue;
        return {
            id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `ref_${Date.now()}`,
            storageKey,
            url,
            mimeType: typeof item.mimeType === "string" && item.mimeType.trim() ? item.mimeType.trim() : "image/png",
            name: typeof item.name === "string" ? item.name : "",
        };
    }
    return null;
}

/** 漫剧新建 / 编辑视觉资产抽屉（支持上传资产图，并可在指定镜头场景下保存后自动关联）。 */
export function AssetFormDrawer({
    open,
    editingAsset = null,
    defaultAssetType = "character",
    targetShot = null,
    onClose,
    onSaved,
}: AssetFormDrawerProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const workspace = useComicDramaStore((state) => state.workspace);
    const saveAsset = useComicDramaStore((state) => state.saveAsset);
    const saveAssetVersion = useComicDramaStore((state) => state.saveAssetVersion);
    const saveShot = useComicDramaStore((state) => state.saveShot);

    const [form] = Form.useForm<AssetFormValues>();
    const assetType = Form.useWatch("assetType", form);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [uploadedImage, setUploadedImage] = useState<UploadedAssetImage | null>(null);
    const [initialVersion, setInitialVersion] = useState<ComicDramaAssetVersion | null>(null);
    const [imageTouched, setImageTouched] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        setImageTouched(false);
        setUploadedImage(null);
        setInitialVersion(null);
        setAssetPickerOpen(false);
        if (editingAsset) {
            const voiceDesc = typeof editingAsset.voicePreference?.voiceDescription === "string"
                ? editingAsset.voicePreference.voiceDescription
                : "";
            form.setFieldsValue({
                id: editingAsset.id,
                assetType: editingAsset.assetType,
                sourceEntityId: editingAsset.sourceEntityId,
                name: editingAsset.name,
                description: editingAsset.description,
                voiceDescription: voiceDesc,
                usageStatus: editingAsset.usageStatus,
                voicePreference: editingAsset.voicePreference,
                revision: editingAsset.revision,
            });
            if (workspace?.projectId) {
                let cancelled = false;
                listComicDramaAssetVersions(workspace.projectId, editingAsset.id)
                    .then((versions) => {
                        if (cancelled) return;
                        const primary = resolvePrimaryAssetVersion(versions, workspace.media || []);
                        setInitialVersion(primary);
                        setUploadedImage(readFirstReferenceMedia(primary));
                    })
                    .catch(() => undefined);
                return () => { cancelled = true; };
            }
        } else {
            form.resetFields();
            form.setFieldsValue({
                id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                assetType: defaultAssetType,
                name: "",
                description: "",
                voiceDescription: "",
                usageStatus: "active",
                voicePreference: {},
                revision: 0,
            });
        }
    }, [open, editingAsset, defaultAssetType, form, workspace?.projectId]);

    const handleFileSelect = async (file: File) => {
        if (!file.type.startsWith("image/")) {
            message.warning("请选择图片文件");
            return;
        }
        if (file.size > 20 * 1024 * 1024) {
            message.warning("图片大小不能超过 20MB");
            return;
        }
        setUploading(true);
        try {
            const media = await uploadServerMedia(
                file,
                { kind: "image", mimeType: file.type || "image/png" },
                file.name || "asset.png",
            );
            setUploadedImage({
                id: `ref_${Date.now()}`,
                storageKey: media.storageKey,
                url: media.url,
                mimeType: media.mimeType || file.type || "image/png",
                name: file.name || "",
            });
            setImageTouched(true);
            // 若用户还没填资产名，用文件名（去后缀）自动预填，减少重复输入
            const currentName = String(form.getFieldValue("name") || "").trim();
            if (!currentName && file.name) {
                const baseName = file.name.replace(/\.[^.]+$/, "").trim();
                if (baseName) form.setFieldValue("name", baseName.slice(0, 40));
            }
            message.success("资产图上传成功");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "上传图片失败");
        } finally {
            setUploading(false);
        }
    };

    const handlePickFromLibrary = (payload: InsertAssetPayload) => {
        setAssetPickerOpen(false);
        if (payload.kind !== "image") {
            message.warning("仅支持选择图片类资产");
            return;
        }
        setUploadedImage({
            id: `ref_${Date.now()}`,
            storageKey: payload.storageKey || "",
            url: payload.dataUrl,
            mimeType: payload.mimeType || "image/png",
            name: payload.title || "",
        });
        setImageTouched(true);
        const currentName = String(form.getFieldValue("name") || "").trim();
        if (!currentName && payload.title?.trim()) {
            form.setFieldValue("name", payload.title.trim().slice(0, 40));
        }
        const currentDescription = String(form.getFieldValue("description") || "").trim();
        if (!currentDescription) {
            const desc = buildLibraryAssetDescription(payload);
            if (desc) form.setFieldValue("description", desc);
        }
        message.success("已从资产库选取图片");
    };

    const handleSave = async () => {
        if (uploading) {
            message.warning("图片正在上传中，请稍候");
            return;
        }
        setSaving(true);
        try {
            const { voiceDescription, ...values } = await form.validateFields();
            const nextVoicePreference: Record<string, unknown> = { ...(editingAsset?.voicePreference ?? {}) };
            const trimmedVoice = typeof voiceDescription === "string" ? voiceDescription.trim() : "";
            if (values.assetType === "character" && trimmedVoice) {
                nextVoicePreference.voiceDescription = trimmedVoice;
            } else {
                delete nextVoicePreference.voiceDescription;
            }
            const savedAsset = await saveAsset({
                ...values,
                sourceEntityId: editingAsset?.sourceEntityId ?? null,
                voicePreference: nextVoicePreference,
            });

            const nextReferenceMedia = uploadedImage
                ? [{
                    id: uploadedImage.id,
                    storageKey: uploadedImage.storageKey,
                    url: uploadedImage.url,
                    mimeType: uploadedImage.mimeType,
                    name: savedAsset.name,
                }]
                : [];

            let linkedVersion: ComicDramaAssetVersion | null = null;
            const projectId = workspace?.projectId;
            if (!editingAsset) {
                if ((uploadedImage || targetShot) && projectId) {
                    const versions = await listComicDramaAssetVersions(projectId, savedAsset.id);
                    const primary = resolvePrimaryAssetVersion(versions, workspace?.media || []);
                    if (primary) {
                        linkedVersion = uploadedImage
                            ? await saveAssetVersion({
                                id: primary.id,
                                assetId: savedAsset.id,
                                versionName: primary.versionName || "默认外观",
                                variantType: primary.variantType || "default",
                                appearanceDescription: savedAsset.description ?? "",
                                referenceMedia: nextReferenceMedia,
                                attributes: primary.attributes || {},
                                status: primary.status || "active",
                                revision: primary.revision,
                            })
                            : primary;
                    }
                }
            } else if (imageTouched && projectId) {
                let primary = initialVersion;
                if (!primary) {
                    const versions = await listComicDramaAssetVersions(projectId, savedAsset.id);
                    primary = resolvePrimaryAssetVersion(versions, workspace?.media || []);
                }
                if (primary) {
                    await saveAssetVersion({
                        id: primary.id,
                        assetId: savedAsset.id,
                        versionName: primary.versionName || "默认外观",
                        variantType: primary.variantType || "default",
                        appearanceDescription: savedAsset.description ?? "",
                        referenceMedia: nextReferenceMedia,
                        attributes: primary.attributes || {},
                        status: primary.status || "active",
                        revision: primary.revision,
                    });
                }
            }

            if (targetShot && linkedVersion) {
                const latestShot = useComicDramaStore.getState().workspace?.shots.find((item) => item.id === targetShot.id) || targetShot;
                const nextAssetVersionIds = latestShot.assetVersionIds.includes(linkedVersion.id)
                    ? latestShot.assetVersionIds
                    : [...latestShot.assetVersionIds, linkedVersion.id];
                await saveShot({
                    id: latestShot.id,
                    sourceEpisodeId: latestShot.sourceEpisodeId,
                    sourceSceneId: latestShot.sourceSceneId,
                    sourceScriptExcerpt: latestShot.sourceScriptExcerpt,
                    shotNumber: latestShot.shotNumber,
                    sortOrder: latestShot.sortOrder,
                    durationSeconds: latestShot.durationSeconds,
                    shotSize: latestShot.shotSize,
                    composition: latestShot.composition,
                    visualDescription: latestShot.visualDescription,
                    actionDescription: latestShot.actionDescription,
                    cameraMovement: latestShot.cameraMovement,
                    lightingAtmosphere: latestShot.lightingAtmosphere,
                    dialogueVoiceover: latestShot.dialogueVoiceover,
                    soundDescription: latestShot.soundDescription,
                    styleOverride: latestShot.styleOverride,
                    includeSubtitles: Boolean(latestShot.includeSubtitles),
                    productionStatus: latestShot.productionStatus,
                    assetVersionIds: nextAssetVersionIds,
                    revision: latestShot.revision,
                });
                message.success(`已新建${ASSET_TYPE_LABELS[savedAsset.assetType]}资产「${savedAsset.name}」并关联到镜头 #${latestShot.shotNumber}`);
            } else {
                message.success(editingAsset ? translate("comicDrama.assetUpdated") : translate("comicDrama.assetCreated"));
            }

            onSaved?.();
            onClose();
        } catch (error) {
            if (error instanceof Error && error.message) {
                message.error(error.message);
            }
        } finally {
            setSaving(false);
        }
    };

    const drawerTitle = editingAsset
        ? translate("comicDrama.editVisualAsset")
        : targetShot
            ? `添加${ASSET_TYPE_LABELS[defaultAssetType]}资产 · 镜头 #${String(targetShot.shotNumber).padStart(2, "0")}`
            : translate("comicDrama.newVisualAsset");

    return (
        <Drawer
            title={drawerTitle}
            open={open}
            onClose={onClose}
            size="large"
            destroyOnHidden
            extra={
                <Button type="primary" loading={saving} disabled={uploading} onClick={() => void handleSave()}>
                    {targetShot ? "保存并关联" : translate("comicDrama.save")}
                </Button>
            }
        >
            <Form form={form} layout="vertical">
                <Form.Item name="id" hidden>
                    <Input />
                </Form.Item>
                <Form.Item name="revision" hidden>
                    <Input />
                </Form.Item>

                <Form.Item
                    name="assetType"
                    label={translate("comicDrama.assetType")}
                    rules={[{ required: true, message: translate("comicDrama.selectAnAssetType") }]}
                >
                    <Select
                        options={[
                            { value: "character", label: translate("comicDrama.character_41f8f3") },
                            { value: "scene", label: translate("comicDrama.scene_5b0cfe") },
                            { value: "prop", label: translate("comicDrama.prop_2ca2eb") },
                        ]}
                    />
                </Form.Item>

                <Form.Item
                    name="name"
                    label={translate("comicDrama.assetName")}
                    rules={[{ required: true, message: translate("comicDrama.enterAnAssetName") }]}
                >
                    <Input placeholder={translate("comicDrama.forExampleAWanderingSwordsmanAnInnLobbyAWooden")} />
                </Form.Item>

                {/* 上传或从资产库选择参考图 */}
                <div className="mb-5">
                    <label className="mb-1.5 block text-sm text-[var(--studio-ink)]">
                        资产图片（可选，支持本地上传或从资产库选择）
                    </label>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void handleFileSelect(file);
                        }}
                    />
                    {uploadedImage ? (
                        <div className="flex items-start gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-page)] p-3">
                            <img
                                src={uploadedImage.url}
                                alt={uploadedImage.name || "已上传资产图"}
                                className="size-24 shrink-0 rounded-lg border border-[var(--studio-line)] object-cover"
                            />
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                <div className="truncate text-xs font-medium text-[var(--studio-ink)]">
                                    {uploadedImage.name || "已上传参考图片"}
                                </div>
                                <div className="text-[11px] text-[var(--studio-muted)]">
                                    保存后将自动作为该资产的参考图，用于镜头关联展示与视频生成参考。
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        size="small"
                                        icon={<FolderOpen className="size-3.5" />}
                                        disabled={uploading}
                                        onClick={() => setAssetPickerOpen(true)}
                                    >
                                        从资产库选择
                                    </Button>
                                    <Button
                                        size="small"
                                        icon={<Upload className="size-3.5" />}
                                        loading={uploading}
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        本地替换
                                    </Button>
                                    <Button
                                        size="small"
                                        danger
                                        icon={<Trash2 className="size-3.5" />}
                                        onClick={() => {
                                            setUploadedImage(null);
                                            setImageTouched(true);
                                        }}
                                    >
                                        移除
                                    </Button>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-page)] px-4 py-5 text-center">
                            <div className="flex flex-col items-center gap-1.5">
                                {uploading ? (
                                    <Spin size="small" />
                                ) : (
                                    <ImagePlus className="size-6 text-[var(--studio-muted)]" />
                                )}
                                <span className="text-xs font-medium text-[var(--studio-ink)]">
                                    {uploading ? "正在上传图片…" : "添加资产参考图"}
                                </span>
                                <span className="text-[11px] text-[var(--studio-muted)]">
                                    支持从全局资产库选取，或上传本地 PNG / JPG / WebP（单张不超过 20MB）
                                </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<FolderOpen className="size-3.5" />}
                                    disabled={uploading}
                                    onClick={() => setAssetPickerOpen(true)}
                                >
                                    从资产库选择
                                </Button>
                                <Button
                                    size="small"
                                    icon={<Upload className="size-3.5" />}
                                    loading={uploading}
                                    onClick={() => fileInputRef.current?.click()}
                                >
                                    上传本地图片
                                </Button>
                            </div>
                        </div>
                    )}
                </div>

                <Form.Item
                    name="description"
                    label={translate("comicDrama.appearanceAndVisualFeatures")}
                    tooltip={translate("comicDrama.describeAppearanceClothingLightingTexturesAndDistinctiveFeatures")}
                >
                    <Input.TextArea rows={4} placeholder={translate("comicDrama.describeTheAssetSVisualBaseline")} />
                </Form.Item>

                {assetType === "character" ? (
                    <Form.Item
                        name="voiceDescription"
                        label="角色声线 / 音色描述（用于视频对白一致）"
                        tooltip="填写年龄段、性别音色、语气语速等特征，合成视频提示词时会自动注入对白与声音设计中"
                    >
                        <Input.TextArea
                            rows={2}
                            maxLength={500}
                            placeholder="如：年轻男性，低沉略带沙哑，语速偏慢克制；或：清冷御姐音，吐字干脆"
                        />
                    </Form.Item>
                ) : null}

                <Form.Item name="usageStatus" label={translate("comicDrama.usageStatus")}>
                    <Select
                        options={[
                            { value: "active", label: translate("comicDrama.active") },
                            { value: "needsUpdate", label: translate("comicDrama.needsUpdate_66840b") },
                            { value: "archived", label: translate("comicDrama.archived") },
                        ]}
                    />
                </Form.Item>
            </Form>
            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="my-assets"
                imageOnly
                onInsert={handlePickFromLibrary}
                onClose={() => setAssetPickerOpen(false)}
            />
        </Drawer>
    );
}
