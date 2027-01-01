"use client";

import { currentLanguageTag } from "@/features/locale/translate";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { useCallback, useEffect, useRef, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { App, Button, DatePicker, Image as AntdImage, Input, Modal, Segmented, Select, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Image as ImageIcon, Plus, Send, Trash2, Upload } from "lucide-react";
import { listAdminNotifications, createAdminNotification, publishAdminNotification, deleteAdminNotification, updateAdminNotification, type BannerActionType, type NotificationType, type SystemNotification } from "@/services/api/server-content";
import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { ANNOUNCEMENT_TARGET_PAGE_OPTIONS, announcementTargetCapability, BANNER_RECHARGE_PATH, resolveBannerActionLabel } from "@/features/notification/lib/announcement-action";
import { AnnouncementPopupPreviewModal } from "@/features/notification/components/announcement-popup-modal";
import { DEFAULT_ANNOUNCEMENT_ACTION_LABEL } from "@/features/notification/lib/announcement-popup-policy";
import { NotificationBannerBar } from "@/features/notification/components/top-notification-banner";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionLabel, selectableModelsByCapability, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { uploadImage } from "@/features/storage/services/image-storage";

export function NotificationManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const [notifications, setNotifications] = useState<SystemNotification[]>([]);
    const [typeFilter, setTypeFilter] = useState<"all" | NotificationType>("all");
    const [loading, setLoading] = useState(false);
    const [createOpen, setCreateOpen] = useState(false);
    const [newTitle, setNewTitle] = useState("");
    const [newContent, setNewContent] = useState("");
    const [newImageUrl, setNewImageUrl] = useState("");
    const [newTargetPath, setNewTargetPath] = useState("");
    const [newTargetModel, setNewTargetModel] = useState("");
    const [newActionLabel, setNewActionLabel] = useState("");
    const [uploadingCreateImage, setUploadingCreateImage] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [editId, setEditId] = useState<number | null>(null);
    const [editTitle, setEditTitle] = useState("");
    const [editContent, setEditContent] = useState("");
    const [editImageUrl, setEditImageUrl] = useState("");
    const [editTargetPath, setEditTargetPath] = useState("");
    const [editTargetModel, setEditTargetModel] = useState("");
    const [editActionLabel, setEditActionLabel] = useState("");
    const [uploadingEditImage, setUploadingEditImage] = useState(false);
    const [bannerModalMode, setBannerModalMode] = useState<"create" | "edit" | null>(null);
    const [bannerEditId, setBannerEditId] = useState<number | null>(null);
    const [bannerTitle, setBannerTitle] = useState("");
    const [bannerActionType, setBannerActionType] = useState<BannerActionType>("trial");
    const [bannerTargetPath, setBannerTargetPath] = useState("/image");
    const [bannerTargetModel, setBannerTargetModel] = useState("");
    const [bannerActionLabel, setBannerActionLabel] = useState("");
    const [bannerCountdownEndAt, setBannerCountdownEndAt] = useState<Dayjs | null>(null);
    const [savingBanner, setSavingBanner] = useState(false);
    const [assetPickerTarget, setAssetPickerTarget] = useState<"create" | "edit" | null>(null);
    const [previewNotification, setPreviewNotification] = useState<SystemNotification | null>(null);
    const [previewBanner, setPreviewBanner] = useState<SystemNotification | null>(null);
    const createImageInputRef = useRef<HTMLInputElement>(null);
    const editImageInputRef = useRef<HTMLInputElement>(null);

    const loadNotifications = useCallback(async () => {
        setLoading(true);
        try {
            const result = await listAdminNotifications(typeFilter === "all" ? undefined : typeFilter);
            setNotifications(result.notifications || []);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToLoadAnnouncements"));
        } finally {
            setLoading(false);
        }
    }, [message, typeFilter]);

    useEffect(() => {
        void loadNotifications();
    }, [loadNotifications]);

    const handleUploadAnnouncementImage = async (file: File | undefined, target: "create" | "edit") => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        const setUploading = target === "create" ? setUploadingCreateImage : setUploadingEditImage;
        const setUrl = target === "create" ? setNewImageUrl : setEditImageUrl;
        setUploading(true);
        try {
            const uploaded = await uploadImage(file);
            setUrl(uploaded.url);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleOpenAssetPicker = (target: "create" | "edit") => {
        void useAssetStore.getState().hydrateAssets();
        setAssetPickerTarget(target);
    };

    const handleInsertAssetImage = async (payload: InsertAssetPayload) => {
        const target = assetPickerTarget;
        if (!target) return;
        if (payload.kind !== "image") {
            message.warning("请选择图片类型的资产");
            return;
        }
        setAssetPickerTarget(null);
        const setUploading = target === "create" ? setUploadingCreateImage : setUploadingEditImage;
        const setUrl = target === "create" ? setNewImageUrl : setEditImageUrl;
        const directUrl = payload.objectStorage?.url?.trim() || (/^https?:\/\//i.test(payload.dataUrl || "") ? payload.dataUrl.trim() : "");
        if (directUrl) {
            setUrl(directUrl);
            return;
        }
        if (!payload.dataUrl) {
            message.error("所选资产缺少有效图片地址");
            return;
        }
        setUploading(true);
        try {
            const uploaded = await uploadImage(payload.dataUrl);
            setUrl(uploaded.url);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleCreate = async () => {
        const title = newTitle.trim();
        const content = newContent.trim();
        const imageUrl = newImageUrl.trim();
        if (!title && !content && !imageUrl) {
            message.warning("标题、内容和图片至少填写一项");
            return;
        }
        try {
            await createAdminNotification({
                title,
                content,
                imageUrl: imageUrl || null,
                targetPath: newTargetPath.trim() || null,
                targetModel: newTargetPath.trim() ? newTargetModel.trim() || null : null,
                actionLabel: newTargetPath.trim() ? newActionLabel.trim() || null : null,
            });
            message.success(translate("administration.announcementCreated"));
            setCreateOpen(false);
            setNewTitle("");
            setNewContent("");
            setNewImageUrl("");
            setNewTargetPath("");
            setNewTargetModel("");
            setNewActionLabel("");
            await loadNotifications();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCreateAnnouncement"));
        }
    };

    const openCreateBanner = () => {
        setBannerEditId(null);
        setBannerTitle("");
        setBannerActionType("trial");
        setBannerTargetPath("/image");
        setBannerTargetModel("");
        setBannerActionLabel("");
        setBannerCountdownEndAt(null);
        setBannerModalMode("create");
    };

    const openEditBanner = (record: SystemNotification) => {
        setBannerEditId(record.id);
        setBannerTitle(record.title || "");
        setBannerActionType(record.bannerActionType === "recharge" ? "recharge" : "trial");
        setBannerTargetPath(record.targetPath || "/image");
        setBannerTargetModel(record.targetModel || "");
        setBannerActionLabel(record.actionLabel || "");
        setBannerCountdownEndAt(record.countdownEndAt ? dayjs(record.countdownEndAt) : null);
        setBannerModalMode("edit");
    };

    const handleSaveBanner = async () => {
        const title = bannerTitle.trim();
        if (!title) {
            message.warning("请输入横幅通知文案");
            return;
        }
        const isRecharge = bannerActionType === "recharge";
        const targetPath = isRecharge ? BANNER_RECHARGE_PATH : bannerTargetPath.trim();
        const targetModel = isRecharge ? null : bannerTargetModel.trim() || null;
        if (!isRecharge) {
            if (!targetPath) {
                message.warning("请选择试用跳转页面");
                return;
            }
            const capability = announcementTargetCapability(targetPath);
            if (!targetModel && capability && selectableModelsByCapability(effectiveConfig, capability).length > 0) {
                message.warning("请选择跳转后预选的具体模型");
                return;
            }
        }
        const payload = {
            title,
            notificationType: "banner" as const,
            bannerActionType,
            targetPath,
            targetModel,
            actionLabel: bannerActionLabel.trim() || null,
            countdownEndAt: bannerCountdownEndAt ? bannerCountdownEndAt.toISOString() : null,
        };
        setSavingBanner(true);
        try {
            if (bannerModalMode === "edit" && bannerEditId !== null) {
                await updateAdminNotification({ id: bannerEditId, ...payload });
                message.success("横幅通知已更新");
            } else {
                await createAdminNotification(payload);
                message.success("横幅通知已创建");
            }
            setBannerModalMode(null);
            setBannerEditId(null);
            await loadNotifications();
            void useNotificationStore.getState().loadBanners({ force: true });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存横幅通知失败");
        } finally {
            setSavingBanner(false);
        }
    };

    const handleEdit = (record: SystemNotification) => {
        if (record.notificationType === "banner") {
            openEditBanner(record);
            return;
        }
        setEditId(record.id);
        setEditTitle(record.title || "");
        setEditContent(record.content || "");
        setEditImageUrl(record.imageUrl || "");
        setEditTargetPath(record.targetPath || "");
        setEditTargetModel(record.targetModel || "");
        setEditActionLabel(record.actionLabel || "");
        setEditOpen(true);
    };

    const handleEditSave = async () => {
        if (editId === null) return;
        const title = editTitle.trim();
        const content = editContent.trim();
        const imageUrl = editImageUrl.trim();
        if (!title && !content && !imageUrl) {
            message.warning("标题、内容和图片至少填写一项");
            return;
        }
        try {
            await updateAdminNotification({
                id: editId,
                notificationType: "announcement",
                title,
                content,
                imageUrl: imageUrl || null,
                targetPath: editTargetPath.trim() || null,
                targetModel: editTargetPath.trim() ? editTargetModel.trim() || null : null,
                actionLabel: editTargetPath.trim() ? editActionLabel.trim() || null : null,
            });
            message.success(translate("administration.announcementUpdated"));
            setEditOpen(false);
            setEditId(null);
            setEditImageUrl("");
            setEditTargetPath("");
            setEditTargetModel("");
            setEditActionLabel("");
            await loadNotifications();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateAnnouncement"));
        }
    };

    const handlePublish = (id: number) => {
        modal.confirm({
            title: translate("administration.confirmPublish"),
            content: translate("administration.allUsersWillSeeThisAnnouncementAfterPublishingPublish"),
            okText: translate("administration.publish"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await publishAdminNotification(id);
                    message.success(translate("administration.announcementPublished"));
                    await loadNotifications();
                    void useNotificationStore.getState().loadBanners({ force: true });
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToPublishAnnouncement"));
                }
            },
        });
    };

    const handleDelete = (record: SystemNotification) => {
        const label = record.notificationType === "banner" ? "横幅通知" : "公告";
        modal.confirm({
            title: `确认删除该${label}？`,
            content: `删除后用户将不再看到该${label}，且无法恢复。`,
            okText: translate("administration.delete"),
            okType: "danger",
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminNotification(record.id);
                    message.success(`${label}已删除`);
                    await loadNotifications();
                    void useNotificationStore.getState().loadBanners({ force: true });
                    void useNotificationStore.getState().loadNotifications({ force: true });
                } catch (error) {
                    message.error(error instanceof Error ? error.message : `删除${label}失败`);
                }
            },
        });
    };

    const columns: ColumnsType<SystemNotification> = [
        {
            title: "类型",
            dataIndex: "notificationType",
            width: 100,
            render: (type?: NotificationType) =>
                type === "banner" ? <Tag color="blue">横幅通知</Tag> : <Tag>公告</Tag>,
        },
        {
            title: translate("administration.title"),
            dataIndex: "title",
            ellipsis: true,
            render: (text: string, record) => text?.trim() || (record.imageUrl ? "（图片公告）" : "-"),
        },
        { title: translate("administration.content"), dataIndex: "content", ellipsis: true, render: (text: string) => text || "-" },
        {
            title: "图片",
            dataIndex: "imageUrl",
            width: 96,
            render: (url?: string | null) =>
                url ? (
                    <AntdImage src={url} alt="公告图片" width={48} height={32} className="rounded object-cover" />
                ) : (
                    "-"
                ),
        },
        {
            title: "引导跳转",
            dataIndex: "targetPath",
            width: 240,
            render: (path: string | null | undefined, record) => {
                if (record.notificationType === "banner") {
                    const isRecharge = record.bannerActionType === "recharge";
                    return (
                        <div className="space-y-0.5 text-xs">
                            <div className="flex flex-wrap items-center gap-1 font-medium text-[var(--studio-ink)]">
                                <Tag color={isRecharge ? "gold" : "cyan"} className="mr-0!">
                                    {isRecharge ? "充值" : "试用"}
                                </Tag>
                                <span>
                                    {resolveBannerActionLabel(record)} → {path || "-"}
                                </span>
                            </div>
                            {record.targetModel ? (
                                <div className="truncate text-[var(--studio-muted)]" title={modelOptionLabel(effectiveConfig, record.targetModel)}>
                                    模型：{modelOptionLabel(effectiveConfig, record.targetModel)}
                                </div>
                            ) : null}
                            {record.countdownEndAt ? (
                                <div className="text-[var(--studio-faint)]">
                                    倒计时截止：{new Date(record.countdownEndAt).toLocaleString(currentLanguageTag())}
                                </div>
                            ) : null}
                        </div>
                    );
                }
                return path ? (
                    <div className="space-y-0.5 text-xs">
                        <div className="font-medium text-[var(--studio-ink)]">
                            {record.actionLabel?.trim() || DEFAULT_ANNOUNCEMENT_ACTION_LABEL} → {path}
                        </div>
                        {record.targetModel ? (
                            <div className="truncate text-[var(--studio-muted)]" title={modelOptionLabel(effectiveConfig, record.targetModel)}>
                                {modelOptionLabel(effectiveConfig, record.targetModel)}
                            </div>
                        ) : null}
                    </div>
                ) : (
                    "-"
                );
            },
        },
        {
            title: translate("administration.priority"),
            dataIndex: "priority",
            width: 100,
            render: (priority: string) => (priority === "high" ? <Tag color="red">{translate("administration.high")}</Tag> : <Tag>{translate("administration.regular")}</Tag>),
        },
        {
            title: translate("administration.status"),
            dataIndex: "status",
            width: 100,
            render: (status: number) => (status === 1 ? <Tag color="green">{translate("administration.published")}</Tag> : <Tag>{translate("administration.draft")}</Tag>),
        },
        {
            title: translate("administration.publishedAt"),
            dataIndex: "publishedAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.createdAt"),
            dataIndex: "createdAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.actions"),
            width: 260,
            render: (_, record) => (
                <span className="inline-flex gap-1">
                    <Button
                        size="small"
                        onClick={() => {
                            if (record.notificationType === "banner") setPreviewBanner(record);
                            else setPreviewNotification(record);
                        }}
                    >
                        预览
                    </Button>
                    <Button size="small" onClick={() => handleEdit(record)}>
                        {translate("administration.edit")}</Button>
                    {record.status === 0 ? (
                        <Button size="small" icon={<Send className="size-3.5" />} onClick={() => handlePublish(record.id)}>
                            {translate("administration.publish")}</Button>
                    ) : null}
                    <Button size="small" danger onClick={() => handleDelete(record)}>
                        {translate("administration.delete")}
                    </Button>
                </span>
            ),
        },
    ];

    const renderImageUploader = (target: "create" | "edit", imageUrl: string, uploading: boolean) => {
        const inputRef = target === "create" ? createImageInputRef : editImageInputRef;
        const clearUrl = target === "create" ? () => setNewImageUrl("") : () => setEditImageUrl("");
        return (
            <div className="space-y-2">
                <input
                    ref={inputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        void handleUploadAnnouncementImage(file, target);
                    }}
                />
                <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[var(--studio-ink)]">公告图片（可选）</label>
                    <div className="flex items-center gap-2">
                        <Button size="small" icon={<ImageIcon className="size-3.5" />} disabled={uploading} onClick={() => handleOpenAssetPicker(target)}>
                            从我的资产选择
                        </Button>
                        <Button size="small" icon={<Upload className="size-3.5" />} loading={uploading} onClick={() => inputRef.current?.click()}>
                            {imageUrl ? "更换图片" : "上传图片"}
                        </Button>
                        {imageUrl ? (
                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} disabled={uploading} onClick={clearUrl}>
                                移除
                            </Button>
                        ) : null}
                    </div>
                </div>
                {imageUrl ? (
                    <div className="flex justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-2">
                        <AntdImage src={imageUrl} alt="公告图片预览" className="max-h-48 w-auto object-contain" />
                    </div>
                ) : (
                    <div className="rounded-lg border border-dashed border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3 py-4 text-center text-xs text-[var(--studio-muted)]">
                        支持纯图片公告；标题、内容、图片三者至少填写一项
                    </div>
                )}
            </div>
        );
    };

    const renderActionFields = (
        targetPath: string,
        setTargetPath: (value: string) => void,
        targetModel: string,
        setTargetModel: (value: string) => void,
        actionLabel: string,
        setActionLabel: (value: string) => void,
    ) => {
        const capability = announcementTargetCapability(targetPath);
        return (
            <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                <div className="text-xs font-semibold text-[var(--studio-ink)]">点击引导跳转（可选）</div>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">目标页面</label>
                        <Select
                            allowClear
                            value={targetPath || undefined}
                            placeholder="选择跳转页面（留空则无跳转按钮）"
                            className="w-full!"
                            options={ANNOUNCEMENT_TARGET_PAGE_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(value) => {
                                const nextPath = value || "";
                                setTargetPath(nextPath);
                                if (!nextPath) {
                                    setTargetModel("");
                                    setActionLabel("");
                                } else {
                                    const nextCap = announcementTargetCapability(nextPath);
                                    if (nextCap && nextCap !== capability) {
                                        setTargetModel("");
                                    }
                                }
                            }}
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案</label>
                        <Input
                            value={actionLabel}
                            maxLength={32}
                            disabled={!targetPath}
                            placeholder={`默认：${DEFAULT_ANNOUNCEMENT_ACTION_LABEL}`}
                            onChange={(e) => setActionLabel(e.target.value)}
                        />
                    </div>
                </div>
                {targetPath ? (
                    <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                            <label className="block text-xs font-medium text-[var(--studio-ink)]">跳转后预选模型（可选）</label>
                            {targetModel ? (
                                <button
                                    type="button"
                                    className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    onClick={() => setTargetModel("")}
                                >
                                    清除模型
                                </button>
                            ) : null}
                        </div>
                        <ModelPicker
                            config={effectiveConfig}
                            value={targetModel}
                            onChange={setTargetModel}
                            capability={capability}
                            fullWidth
                            placeholder="可选：选择用户点击后自动切换的模型"
                        />
                    </div>
                ) : null}
            </div>
        );
    };

    const bannerTargetCapability = announcementTargetCapability(bannerTargetPath);

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Segmented
                    value={typeFilter}
                    onChange={(value) => setTypeFilter(value as "all" | NotificationType)}
                    options={[
                        { label: "全部", value: "all" },
                        { label: "公告", value: "announcement" },
                        { label: "横幅通知", value: "banner" },
                    ]}
                />
                <Space>
                    <Button icon={<Plus className="size-4" />} onClick={openCreateBanner}>
                        新建横幅通知
                    </Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                        {translate("administration.newAnnouncement")}</Button>
                </Space>
            </div>
            <Table rowKey="id" columns={columns} dataSource={notifications} loading={loading} pagination={false} />

            <Modal
                title={translate("administration.newAnnouncement")}
                open={createOpen}
                width={580}
                mask={{ closable: false }}
                onOk={handleCreate}
                okButtonProps={{ disabled: uploadingCreateImage }}
                onCancel={() => setCreateOpen(false)}
                okText={translate("administration.create")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.announcementTitle")}（可选）</label>
                        <Input value={newTitle} maxLength={200} onChange={(e) => setNewTitle(e.target.value)} placeholder="可选，留空可仅发送正文或图片" />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.content")}（可选）</label>
                        <Input.TextArea value={newContent} onChange={(e) => setNewContent(e.target.value)} rows={4} placeholder={translate("administration.announcementContentOptional")} />
                    </div>
                    {renderImageUploader("create", newImageUrl, uploadingCreateImage)}
                    {renderActionFields(newTargetPath, setNewTargetPath, newTargetModel, setNewTargetModel, newActionLabel, setNewActionLabel)}
                </div>
            </Modal>

            <Modal
                title={translate("administration.editAnnouncement")}
                open={editOpen}
                width={580}
                mask={{ closable: false }}
                onOk={handleEditSave}
                okButtonProps={{ disabled: uploadingEditImage }}
                onCancel={() => setEditOpen(false)}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.announcementTitle")}（可选）</label>
                        <Input value={editTitle} maxLength={200} onChange={(e) => setEditTitle(e.target.value)} placeholder="可选，留空可仅发送正文或图片" />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.content")}（可选）</label>
                        <Input.TextArea value={editContent} onChange={(e) => setEditContent(e.target.value)} rows={4} placeholder={translate("administration.announcementContentOptional")} />
                    </div>
                    {renderImageUploader("edit", editImageUrl, uploadingEditImage)}
                    {renderActionFields(editTargetPath, setEditTargetPath, editTargetModel, setEditTargetModel, editActionLabel, setEditActionLabel)}
                </div>
            </Modal>

            <AssetPickerModal
                open={assetPickerTarget !== null}
                defaultTab="image"
                onInsert={(payload) => void handleInsertAssetImage(payload)}
                onClose={() => setAssetPickerTarget(null)}
            />

            <AnnouncementPopupPreviewModal
                notification={previewNotification}
                onClose={() => setPreviewNotification(null)}
                onTryAction={(item) => {
                    const modelText = item.targetModel ? `，并预选模型「${modelOptionLabel(effectiveConfig, item.targetModel)}」` : "";
                    message.info(`预览模式：点击后将跳转到 ${item.targetPath}${modelText}`);
                }}
            />

            <Modal
                title={bannerModalMode === "edit" ? "编辑横幅通知" : "新建横幅通知"}
                open={bannerModalMode !== null}
                width={580}
                mask={{ closable: false }}
                onOk={() => void handleSaveBanner()}
                confirmLoading={savingBanner}
                onCancel={() => {
                    setBannerModalMode(null);
                    setBannerEditId(null);
                }}
                okText={bannerModalMode === "edit" ? translate("administration.save") : translate("administration.create")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">横幅文案</label>
                        <Input
                            value={bannerTitle}
                            maxLength={200}
                            onChange={(e) => setBannerTitle(e.target.value)}
                            placeholder="例如：SD2.5 Flash 限时低价体验，点击立即试用"
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">跳转类型</label>
                        <Segmented
                            value={bannerActionType}
                            onChange={(value) => {
                                const nextType = value as BannerActionType;
                                setBannerActionType(nextType);
                                if (nextType === "trial" && !bannerTargetPath) {
                                    setBannerTargetPath("/image");
                                }
                            }}
                            options={[
                                { label: "试用", value: "trial" },
                                { label: "充值", value: "recharge" },
                            ]}
                        />
                    </div>
                    {bannerActionType === "trial" ? (
                        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">目标页面</label>
                                    <Select
                                        value={bannerTargetPath || undefined}
                                        placeholder="选择试用页面"
                                        className="w-full!"
                                        options={ANNOUNCEMENT_TARGET_PAGE_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                                        onChange={(value) => {
                                            const nextPath = value || "";
                                            setBannerTargetPath(nextPath);
                                            const nextCap = announcementTargetCapability(nextPath);
                                            if (nextCap && nextCap !== bannerTargetCapability) {
                                                setBannerTargetModel("");
                                            }
                                        }}
                                    />
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案（可选）</label>
                                    <Input
                                        value={bannerActionLabel}
                                        maxLength={32}
                                        placeholder="默认：去试用"
                                        onChange={(e) => setBannerActionLabel(e.target.value)}
                                    />
                                </div>
                            </div>
                            <div>
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                    <label className="block text-xs font-medium text-[var(--studio-ink)]">预选模型</label>
                                    {bannerTargetModel ? (
                                        <button
                                            type="button"
                                            className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                            onClick={() => setBannerTargetModel("")}
                                        >
                                            清除模型
                                        </button>
                                    ) : null}
                                </div>
                                <ModelPicker
                                    config={effectiveConfig}
                                    value={bannerTargetModel}
                                    onChange={setBannerTargetModel}
                                    capability={bannerTargetCapability}
                                    fullWidth
                                    placeholder="选择点击横幅后自动选中的模型"
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                            <div className="text-xs text-[var(--studio-muted)]">
                                用户点击横幅后将直接跳转至购买积分页面（{BANNER_RECHARGE_PATH}）。
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案（可选）</label>
                                <Input
                                    value={bannerActionLabel}
                                    maxLength={32}
                                    placeholder="默认：立即充值"
                                    onChange={(e) => setBannerActionLabel(e.target.value)}
                                />
                            </div>
                        </div>
                    )}
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">倒计时结束时间（可选）</label>
                        <DatePicker
                            showTime
                            allowClear
                            value={bannerCountdownEndAt}
                            onChange={(value) => setBannerCountdownEndAt(value)}
                            format="YYYY-MM-DD HH:mm:ss"
                            placeholder="不填则不显示倒计时"
                            className="w-full!"
                        />
                    </div>
                </div>
            </Modal>

            <Modal
                title="横幅通知预览"
                open={previewBanner !== null}
                width={880}
                footer={null}
                onCancel={() => setPreviewBanner(null)}
            >
                {previewBanner ? (
                    <div className="space-y-3 pt-2">
                        <div className="overflow-hidden rounded-lg border border-[var(--studio-line)]">
                            <NotificationBannerBar
                                banner={previewBanner}
                                onAction={(item) => {
                                    if (item.bannerActionType === "recharge") {
                                        message.info(`预览模式：点击后将跳转到购买积分页面（${BANNER_RECHARGE_PATH}）`);
                                        return;
                                    }
                                    const modelText = item.targetModel ? `，并选中模型「${modelOptionLabel(effectiveConfig, item.targetModel)}」` : "";
                                    message.info(`预览模式：点击后将跳转到 ${item.targetPath}${modelText}`);
                                }}
                                onClose={() => message.info("预览模式：用户点击右侧关闭按钮后将在本次会话内隐藏该横幅")}
                            />
                        </div>
                        <div className="text-xs text-[var(--studio-muted)]">
                            实际效果将全宽显示在用户端所有非管理后台页面的最上方。
                        </div>
                    </div>
                ) : null}
            </Modal>
        </div>
    );
}
