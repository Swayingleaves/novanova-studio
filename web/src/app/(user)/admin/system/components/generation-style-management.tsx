"use client";

import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type Key, useCallback, useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Empty, Form, Input, InputNumber, Modal, Pagination, Select, Skeleton, Space, Tooltip } from "antd";
import { Edit, Plus, Power, Trash2, Upload } from "lucide-react";
import { listAdminGenerationStyles, readAdminGenerationStyleCover, replaceAdminGenerationStyleCover, createAdminGenerationStyle, updateAdminGenerationStyle, updateAdminGenerationStyleStatus, deleteAdminGenerationStyles, type ServerGenerationStyle } from "@/services/api/server-content";
import { GenerationStyleCover, GenerationStylePreviewModal } from "@/features/generation/components/generation-style-picker";
import { readExternalGenerationStyleCover, uploadGenerationStyleCover } from "@/features/generation/lib/generation-style-cover-upload";
import { PAGE_SIZE, type GenerationStyleFormValues } from "@/app/(user)/admin/system/components/admin-system-shared";

/**
 * 管理员维护图片和视频生成风格。
 *
 * @return 风格管理内容
 */
export function GenerationStyleManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<GenerationStyleFormValues>();
    const [styles, setStyles] = useState<ServerGenerationStyle[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [keyword, setKeyword] = useState("");
    const [generationType, setGenerationType] = useState<"all" | "image" | "video">("all");
    const [status, setStatus] = useState<number | undefined>();
    const [loading, setLoading] = useState(false);
    const [refreshVersion, setRefreshVersion] = useState(0);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [editOpen, setEditOpen] = useState(false);
    const [editingStyle, setEditingStyle] = useState<ServerGenerationStyle | null>(null);
    const [previewStyle, setPreviewStyle] = useState<ServerGenerationStyle | null>(null);
    const [compressingStyles, setCompressingStyles] = useState<ReadonlySet<number>>(() => new Set());
    const [preparedCover, setPreparedCover] = useState<Awaited<ReturnType<typeof uploadGenerationStyleCover>> | null>(null);
    const [savingStyle, setSavingStyle] = useState(false);
    const [coverUploading, setCoverUploading] = useState(false);
    const coverInputRef = useRef<HTMLInputElement>(null);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const coverName = Form.useWatch("name", form) || translate("administration.styleCover");

    const loadStyles = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminGenerationStyles({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    generationType,
                    status,
                });
                setStyles(result.styles);
                setTotal(result.total);
                setSelectedRowKeys((current) => current.filter((id) => result.styles.some((style) => style.id === Number(id))));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadStyles"));
            } finally {
                setLoading(false);
            }
        },
        [generationType, keyword, message, page, status],
    );

    useEffect(() => {
        void loadStyles(page);
    }, [loadStyles, page, refreshVersion]);

    const openCreate = () => {
        setPreparedCover(null);
        setEditingStyle(null);
        form.setFieldsValue({ generationType: "image", name: "", stylePrompt: "", coverUrl: "", category: "", sortOrder: 1000, status: 1 });
        setEditOpen(true);
    };

    const openEdit = (style: ServerGenerationStyle) => {
        setPreparedCover(null);
        setEditingStyle(style);
        form.setFieldsValue({
            generationType: style.generationType,
            name: style.name,
            stylePrompt: style.stylePrompt,
            coverUrl: style.coverUrl || "",
            category: style.category || "",
            sortOrder: style.sortOrder ?? 1000,
            status: style.status ?? 1,
        });
        setEditOpen(true);
    };

    const saveStyle = async () => {
        if (coverUploading || savingStyle) return;
        setSavingStyle(true);
        try {
            const values = await form.validateFields();
            const enteredCoverUrl = values.coverUrl.trim();
            const updatedCover = editingStyle && enteredCoverUrl === editingStyle.coverUrl
                ? null
                : preparedCover?.coverUrl === enteredCoverUrl
                  ? preparedCover
                  : await uploadGenerationStyleCover(await readExternalGenerationStyleCover(enteredCoverUrl));
            const input = {
                generationType: values.generationType,
                name: values.name.trim(),
                stylePrompt: values.stylePrompt.trim(),
                coverUrl: updatedCover?.coverUrl,
                coverThumbnail: updatedCover?.coverThumbnail,
                category: values.category.trim(),
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
            };
            if (editingStyle) {
                await updateAdminGenerationStyle({ id: editingStyle.id, ...input });
                message.success(translate("administration.styleUpdated"));
            } else {
                if (!updatedCover) return;
                await createAdminGenerationStyle({ ...input, coverUrl: updatedCover.coverUrl });
                message.success(translate("administration.styleCreated"));
            }
            setEditOpen(false);
            await loadStyles(editingStyle ? page : 1);
            if (!editingStyle) setPage(1);
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setSavingStyle(false);
        }
    };

    const compressAndUpdateCover = async (style: ServerGenerationStyle) => {
        if (compressingStyles.has(style.id)) return;
        setCompressingStyles((current) => new Set(current).add(style.id));
        try {
            const storedCover = await readAdminGenerationStyleCover(style);
            const source = storedCover ?? await readExternalGenerationStyleCover(style.coverUrl);
            const { coverUrl, coverThumbnail } = await uploadGenerationStyleCover(source);
            await replaceAdminGenerationStyleCover({ id: style.id, coverRevision: style.coverRevision, coverUrl, coverThumbnail });
            message.success(translate("administration.styleCoverCompressed"));
            setRefreshVersion((current) => current + 1);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCompressStyleCover"));
        } finally {
            setCompressingStyles((current) => {
                const remaining = new Set(current);
                remaining.delete(style.id);
                return remaining;
            });
        }
    };

    const changeStatus = (style: ServerGenerationStyle) => {
        const nextStatus = style.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableStyle") : translate("administration.disableStyle"),
            content: nextStatus === 1 ? translate("administration.enabledStylesAreAvailableInImageAndVideoDialogs") : translate("administration.disabledStylesCannotBeSelectedHistoricalSnapshotsRemain"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminGenerationStyleStatus(style.id, nextStatus);
                    message.success(translate("administration.styleStatusUpdated"));
                    await loadStyles(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateStyleStatus"));
                }
            },
        });
    };

    const deleteStyles = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteStyle"),
            content: translate("administration.theseStylesWillNoLongerBeAvailableForNew"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminGenerationStyles(ids);
                    message.success(translate("administration.styleDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = styles.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadStyles(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeleteStyle"));
                }
            },
        });
    };

    const uploadCover = async (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        setCoverUploading(true);
        try {
            const cover = await uploadGenerationStyleCover(file);
            setPreparedCover(cover);
            form.setFieldValue("coverUrl", cover.coverUrl);
            message.success(translate("administration.coverUploaded"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUploadCover"));
        } finally {
            setCoverUploading(false);
        }
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Space wrap>
                    <Input.Search
                        value={keyword}
                        allowClear
                        placeholder={translate("administration.searchNameCategoryOrPrompt")}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={() => {
                            setPage(1);
                            void loadStyles(1);
                        }}
                    />
                    <Select
                        value={generationType}
                        options={[
                            { label: translate("administration.allTypes"), value: "all" },
                            { label: translate("administration.image"), value: "image" },
                            { label: translate("administration.video"), value: "video" },
                        ]}
                        onChange={(value) => {
                            setGenerationType(value);
                            setPage(1);
                        }}
                    />
                    <Select
                        allowClear
                        placeholder={translate("administration.allStatuses")}
                        value={status}
                        options={[
                            { label: translate("administration.enable"), value: 1 },
                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                        ]}
                        onChange={(value) => {
                            setStatus(value);
                            setPage(1);
                        }}
                    />
                </Space>
                <Space>
                    {selectedRowKeys.length ? (
                        <Button danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteStyles(selectedRowKeys.map(Number))}>
                            {translate("administration.deleteSelected")}</Button>
                    ) : null}
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addStyle")}</Button>
                </Space>
            </div>
            {loading ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {Array.from({ length: 10 }, (_, index) => (
                        <Skeleton.Image key={index} active className="!h-auto !w-full [&_.ant-skeleton-image]:aspect-[3/4] [&_.ant-skeleton-image]:h-auto [&_.ant-skeleton-image]:w-full" />
                    ))}
                </div>
            ) : styles.length ? (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {styles.map((style) => {
                            const selected = selectedRowKeys.includes(style.id);
                            return (
                                <article
                                    key={style.id}
                                    className={`group relative overflow-hidden rounded-md border bg-[var(--studio-surface)] transition ${selected ? "border-[var(--studio-action)] ring-1 ring-[var(--studio-action)]" : "border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"}`}
                                >
                                    <div className="relative aspect-[3/4] overflow-hidden bg-[var(--studio-surface-raised)]">
                                        <GenerationStyleCover style={style} thumbnail="admin" className="size-full transition duration-200 group-hover:scale-[1.02] motion-reduce:transform-none" />
                                        <span className="absolute left-2 top-2">
                                            <Checkbox
                                                checked={selected}
                                                aria-label={translate("administration.selectStyle", { value0: style.name })}
                                                onChange={(event) => setSelectedRowKeys((current) => (event.target.checked ? [...new Set([...current, style.id])] : current.filter((id) => id !== style.id)))}
                                            />
                                        </span>
                                        <span
                                            className={`absolute right-2 top-2 rounded-sm border px-1.5 py-0.5 text-[11px] ${style.status === 1 ? "border-[var(--studio-success)] text-[var(--studio-success)]" : "border-[var(--studio-line-strong)] text-[var(--studio-muted)]"}`}
                                        >
                                            {style.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                        </span>
                                        <span className="absolute bottom-2 left-2 rounded-sm bg-[var(--studio-surface)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">{style.generationType === "video" ? translate("administration.video") : translate("administration.image")}</span>
                                    </div>
                                    <div className="min-w-0 border-t border-[var(--studio-line)] p-2.5">
                                        <div className="flex min-w-0 items-center justify-between gap-2">
                                            <span className="truncate text-sm font-medium text-[var(--studio-ink)]" title={style.name}>
                                                {style.name}
                                            </span>
                                            <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">#{style.sortOrder}</span>
                                        </div>
                                        <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{style.category || translate("administration.uncategorized")}</p>
                                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
                                            <Button type="text" size="small" disabled={!style.coverUrl} onClick={() => setPreviewStyle(style)}>
                                                {translate("administration.viewStyleCover")}
                                            </Button>
                                            <Button type="text" size="small" disabled={!style.coverUrl} loading={compressingStyles.has(style.id)} onClick={() => void compressAndUpdateCover(style)}>
                                                {translate("administration.compressAndUpdateStyleCover")}
                                            </Button>
                                            <Tooltip title={translate("administration.edit")}>
                                                <Button type="text" size="small" shape="circle" icon={<Edit className="size-3.5" />} onClick={() => openEdit(style)} aria-label={translate("administration.editStyle", { value0: style.name })} />
                                            </Tooltip>
                                            <Tooltip title={style.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}>
                                                <Button type="text" size="small" shape="circle" icon={<Power className="size-3.5" />} onClick={() => changeStatus(style)} aria-label={translate("administration.style", { value0: style.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable"), value1: style.name })} />
                                            </Tooltip>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                    <div className="mt-5 flex justify-end">
                        <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
                    </div>
                </>
            ) : (
                <Empty description={translate("administration.noStyles")} className="border border-dashed border-[var(--studio-line)] py-12" />
            )}
            <Modal title={editingStyle ? translate("administration.editStyle_1fa17d") : translate("administration.addStyle")} open={editOpen} onOk={saveStyle} onCancel={() => setEditOpen(false)} okText={translate("administration.save")} cancelText={translate("administration.cancel")}
                confirmLoading={coverUploading || savingStyle} closable={!coverUploading && !savingStyle}
                keyboard={!coverUploading && !savingStyle} mask={{ closable: !coverUploading && !savingStyle }}
                cancelButtonProps={{ disabled: coverUploading || savingStyle }}
            >
                <Form form={form} layout="vertical">
                    <Form.Item name="name" label={translate("administration.styleName")} rules={[{ required: true, message: translate("administration.enterStyleName") }]}>
                        <Input placeholder={translate("administration.eGCinematic")} />
                    </Form.Item>
                    <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterStyleCategory") }]}>
                        <Input placeholder={translate("administration.eGPortraitChineseStyleCinematic")} maxLength={100} />
                    </Form.Item>
                    <Form.Item name="coverUrl" label={translate("administration.cover")} rules={[{ required: true, message: translate("administration.uploadOrEnterStyleCover") }]}>
                        <Input placeholder="https://..." />
                    </Form.Item>
                    <div className="mb-4 flex items-start gap-3">
                        <div className="h-28 w-[84px] shrink-0 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                            {editingStyle && coverUrl === editingStyle.coverUrl ? (
                                <GenerationStyleCover style={editingStyle} thumbnail="admin" className="size-full" />
                            ) : (
                                <GenerationStyleCover style={{ name: coverName, coverUrl: preparedCover?.coverUrl === coverUrl ? preparedCover.previewUrl : "" }} className="size-full" />
                            )}
                        </div>
                        <div className="min-w-0">
                            <input
                                ref={coverInputRef}
                                hidden
                                type="file"
                                accept="image/*"
                                onChange={(event) => {
                                    void uploadCover(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button icon={<Upload className="size-3.5" />} disabled={savingStyle} loading={coverUploading} onClick={() => coverInputRef.current?.click()}>
                                {translate("administration.uploadCover")}</Button>
                            <p className="mt-2 text-xs text-[var(--studio-muted)]">{translate("administration.styleCoverUploadDescription")}</p>
                        </div>
                    </div>
                    <Form.Item name="stylePrompt" label={translate("administration.stylePrompt")} rules={[{ required: true, message: translate("administration.enterStylePrompt") }]}>
                        <Input.TextArea rows={6} placeholder={translate("administration.describeStyleFeaturesToAddToThePrompt")} />
                    </Form.Item>
                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item name="generationType" label={translate("administration.type")} rules={[{ required: true, message: translate("administration.selectAType") }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="sortOrder" label={translate("administration.sort")}>
                            <InputNumber className="w-full" min={0} />
                        </Form.Item>
                        <Form.Item name="status" label={translate("administration.status")}>
                            <Select
                                options={[
                                    { label: translate("administration.enable"), value: 1 },
                                    { label: translate("administration.disable_4e6fd0"), value: 0 },
                                ]}
                            />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>
            <GenerationStylePreviewModal style={previewStyle} admin onClose={() => setPreviewStyle(null)} />
        </div>
    );
}
