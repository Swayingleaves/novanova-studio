"use client";

import { currentLanguageTag } from "@/features/locale/translate";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type Key, useCallback, useEffect, useState } from "react";
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Edit, Image as ImageIcon, Plus, Power, Trash2, Video } from "lucide-react";
import { listAdminHomepageShowcases, createAdminHomepageShowcase, updateAdminHomepageShowcase, updateAdminHomepageShowcaseStatus, deleteAdminHomepageShowcases, type HomepageShowcase } from "@/services/api/server-content";
import { getHomepageTargetPath } from "@/services/api/homepage-showcases";

export function HomepageShowcaseManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [items, setItems] = useState<HomepageShowcase[]>([]);
    const [loading, setLoading] = useState(false);
    const [editing, setEditing] = useState<HomepageShowcase | null>(null);
    const [open, setOpen] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [form] = Form.useForm();
    const previewMediaType = Form.useWatch("mediaType", form);
    const previewMediaUrl = Form.useWatch("mediaUrl", form);
    const previewThumbnailUrl = Form.useWatch("thumbnailUrl", form);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const result = await listAdminHomepageShowcases();
            setItems(result.items || []);
            setSelectedRowKeys((current) => current.filter((key) => result.items.some((item) => item.id === Number(key))));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToLoadShowcases"));
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void load();
    }, [load]);

    const openCreate = () => {
        setEditing(null);
        form.resetFields();
        form.setFieldsValue({ category: "视觉海报", creatorName: "Novanova Studio", mediaType: "image", targetType: "image", status: 1, sortOrder: 1000 });
        setOpen(true);
    };

    const openEdit = (item: HomepageShowcase) => {
        setEditing(item);
        form.setFieldsValue(item);
        setOpen(true);
    };

    const save = async () => {
        try {
            const values = await form.validateFields();
            const input = {
                title: values.title.trim(),
                description: values.description?.trim() || "",
                category: values.category.trim(),
                creatorName: values.creatorName.trim(),
                mediaType: values.mediaType,
                mediaUrl: values.mediaUrl.trim(),
                thumbnailUrl: values.thumbnailUrl?.trim() || "",
                targetType: values.targetType,
                targetPath: values.targetPath?.trim() || getHomepageTargetPath(values.targetType),
                promptContent: values.promptContent?.trim() || "",
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
            };
            if (editing) {
                await updateAdminHomepageShowcase({ id: editing.id, ...input });
                message.success(translate("administration.showcaseUpdated"));
            } else {
                await createAdminHomepageShowcase(input);
                message.success(translate("administration.showcaseCreated"));
            }
            setOpen(false);
            await load();
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        }
    };

    const toggleStatus = (item: HomepageShowcase) => {
        const nextStatus = item.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableShowcase") : translate("administration.disableShowcase"),
            content: nextStatus === 1 ? translate("administration.enabledContentAppearsInTheHomepageGallery") : translate("administration.disabledContentIsHiddenFromTheHomepage"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                await updateAdminHomepageShowcaseStatus(item.id, nextStatus);
                await load();
                message.success(translate("administration.showcaseStatusUpdated"));
            },
        });
    };

    const remove = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteShowcase"),
            content: translate("administration.theseItemsWillDisappearFromTheHomepageContinue"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                await deleteAdminHomepageShowcases(ids);
                setSelectedRowKeys([]);
                await load();
                message.success(translate("administration.showcaseDeleted"));
            },
        });
    };

    const columns: ColumnsType<HomepageShowcase> = [
        {
            title: translate("administration.preview"),
            width: 100,
            render: (_, item) =>
                item.mediaType === "video" ? <video src={item.mediaUrl} poster={item.thumbnailUrl || undefined} muted className="h-14 w-20 object-cover" /> : <img src={item.mediaUrl} alt={item.title} className="h-14 w-20 object-cover" />,
        },
        {
            title: translate("administration.title"),
            dataIndex: "title",
            render: (value: string, item) => (
                <div>
                    <div className="studio-title font-medium">{value}</div>
                    <div className="studio-caption mt-1 text-xs">{item.description || translate("administration.noDescription")}</div>
                </div>
            ),
        },
        { title: translate("administration.category"), dataIndex: "category", width: 110, render: (value: string) => <Tag>{value}</Tag> },
        { title: translate("administration.creator"), dataIndex: "creatorName", width: 140, ellipsis: true },
        { title: translate("administration.media"), dataIndex: "mediaType", width: 100, render: (value: HomepageShowcase["mediaType"]) => <Tag icon={value === "video" ? <Video className="size-3" /> : <ImageIcon className="size-3" />}>{value === "video" ? translate("administration.video") : translate("administration.image")}</Tag> },
        { title: translate("administration.entry"), dataIndex: "targetType", width: 100, render: (value: string) => (value === "canvas" ? translate("administration.canvas") : value === "asset" ? translate("administration.assets") : value === "video" ? translate("administration.video") : translate("administration.image")) },
        { title: translate("administration.sort"), dataIndex: "sortOrder", width: 80 },
        { title: translate("administration.status"), dataIndex: "status", width: 90, render: (value: number) => <Tag color={value === 1 ? "green" : "default"}>{value === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}</Tag> },
        { title: translate("administration.updatedAt"), dataIndex: "updatedAt", width: 180, render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-") },
        {
            title: translate("administration.actions"),
            key: "actions",
            width: 190,
            render: (_, item) => (
                <Space>
                    <Button size="small" icon={<Edit className="size-3.5" />} onClick={() => openEdit(item)}>
                        {translate("administration.edit")}</Button>
                    <Button size="small" icon={<Power className="size-3.5" />} onClick={() => toggleStatus(item)}>
                        {item.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}
                    </Button>
                    <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => remove([item.id])}>
                        {translate("administration.delete")}</Button>
                </Space>
            ),
        },
    ];

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <span className="studio-subtitle text-sm">{translate("administration.manageHomepageArtworkBuiltInSamplesAppearWhenEmpty")}</span>
                <Space>
                    <Button danger disabled={!selectedRowKeys.length} icon={<Trash2 className="size-4" />} onClick={() => remove(selectedRowKeys.map(Number))}>
                        {translate("administration.deleteSelected")}</Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addShowcase")}</Button>
                </Space>
            </div>
            <Table rowKey="id" rowSelection={{ selectedRowKeys, onChange: setSelectedRowKeys }} loading={loading} columns={columns} dataSource={items} pagination={false} locale={{ emptyText: translate("administration.noShowcases") }} />
            <Modal title={editing ? translate("administration.editHomepageShowcase") : translate("administration.addHomepageShowcase")} open={open} onOk={() => void save()} onCancel={() => setOpen(false)} okText={translate("administration.save")} cancelText={translate("administration.cancel")} width={720} destroyOnHidden>
                <Form form={form} layout="vertical" className="mt-3">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="title" label={translate("administration.title")} rules={[{ required: true, message: translate("administration.enterATitle") }]}>
                            <Input placeholder={translate("administration.eGArchitecturalCompositionAtNight")} />
                        </Form.Item>
                        <Form.Item name="description" label={translate("administration.description")}>
                            <Input placeholder={translate("administration.shortDescriptionForHomepageGallery")} />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterArtworkCategory") }]}>
                            <Input placeholder={translate("administration.eGVisualPoster")} maxLength={50} />
                        </Form.Item>
                        <Form.Item name="creatorName" label={translate("administration.creator")} rules={[{ required: true, message: translate("administration.enterCreatorName") }]}>
                            <Input placeholder={translate("administration.eGNovanovaStudio")} maxLength={100} />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="mediaType" label={translate("administration.mediaType")} rules={[{ required: true }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="targetType" label={translate("administration.targetEntry")} rules={[{ required: true }]}>
                            <Select
                                options={[
                                    { label: translate("administration.imageWorkspace"), value: "image" },
                                    { label: translate("administration.videoWorkspace"), value: "video" },
                                    { label: translate("administration.infiniteCanvas"), value: "canvas" },
                                    { label: translate("administration.assetLibrary"), value: "asset" },
                                ]}
                            />
                        </Form.Item>
                    </div>
                    <Form.Item name="mediaUrl" label={translate("administration.mediaURL")} rules={[{ required: true, type: "url", message: translate("administration.enterAValidMediaURL") }]}>
                        <Input placeholder="https://..." />
                    </Form.Item>
                    <Form.Item name="thumbnailUrl" label={translate("administration.videoThumbnailURL")} rules={[{ type: "url", message: translate("administration.enterAValidURL") }]}>
                        <Input placeholder={translate("administration.optionalForVideoLeaveEmptyForImages")} />
                    </Form.Item>
                    {previewMediaUrl ? (
                        <div className="mb-4 overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                            {previewMediaType === "video" ? (
                                <video src={previewMediaUrl} poster={previewThumbnailUrl || undefined} muted controls className="mx-auto max-h-64 w-full object-contain" />
                            ) : (
                                <img src={previewMediaUrl} alt={translate("administration.showcasePreview")} className="mx-auto max-h-64 w-full object-contain" />
                            )}
                        </div>
                    ) : null}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="targetPath" label={translate("administration.targetPath")}>
                            <Input placeholder={translate("administration.generatedFromTargetEntryEGImage")} />
                        </Form.Item>
                        <Form.Item name="sortOrder" label={translate("administration.sort")}>
                            <InputNumber className="w-full" min={0} precision={0} />
                        </Form.Item>
                    </div>
                    <Form.Item name="promptContent" label={translate("administration.linkPrompt")}>
                        <Input.TextArea rows={3} placeholder={translate("administration.promptUsedWhenOpeningTheArtwork")} />
                    </Form.Item>
                    <Form.Item name="status" label={translate("administration.status")}>
                        <Select
                            options={[
                                { label: translate("administration.enable"), value: 1 },
                                { label: translate("administration.disable_4e6fd0"), value: 0 },
                            ]}
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
