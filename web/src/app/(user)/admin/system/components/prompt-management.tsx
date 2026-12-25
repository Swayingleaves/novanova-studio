"use client";

import { currentLanguageTag } from "@/features/locale/translate";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type Key, useCallback, useEffect, useRef, useState } from "react";
import { App, Button, Form, Input, InputNumber, Modal, Pagination, Segmented, Select, Tag } from "antd";
import { Edit, Plus, Power, Search, Trash2, Upload } from "lucide-react";
import { listAdminPrompts, createAdminPrompt, updateAdminPrompt, updateAdminPromptStatus, deleteAdminPrompts, type ServerPrompt } from "@/services/api/server-content";
import { uploadImage } from "@/features/storage/services/image-storage";
import { PAGE_SIZE, splitTags, type PromptFormValues } from "@/app/(user)/admin/system/components/admin-system-shared";

export function PromptManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<PromptFormValues>();
    const [prompts, setPrompts] = useState<ServerPrompt[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState<string | undefined>();
    const [status, setStatus] = useState<number | undefined>();
    const [editOpen, setEditOpen] = useState(false);
    const [editingPrompt, setEditingPrompt] = useState<ServerPrompt | null>(null);
    const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
    const [coverMode, setCoverMode] = useState<"upload" | "url">("upload");
    const [coverFile, setCoverFile] = useState<File | null>(null);
    const [coverPreview, setCoverPreview] = useState("");
    const [saving, setSaving] = useState(false);
    const coverInputRef = useRef<HTMLInputElement>(null);

    const selectCoverFile = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverFile(file);
        setCoverPreview(URL.createObjectURL(file));
    };

    const previewCoverUrl = () => {
        const url = String(form.getFieldValue("coverUrl") || "").trim();
        if (!/^https?:\/\//i.test(url)) {
            message.error(translate("administration.enterAValidImageURL"));
            return;
        }
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverFile(null);
        setCoverPreview(url);
    };

    const closeEdit = () => {
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverPreview("");
        setCoverFile(null);
        setEditOpen(false);
    };

    const loadPrompts = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminPrompts({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    category,
                    status,
                });
                setPrompts(result.items);
                setTotal(result.total);
                setCategoryOptions(result.categories || []);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadPrompts"));
            } finally {
                setLoading(false);
            }
        },
        [category, keyword, message, page, status],
    );

    useEffect(() => {
        void loadPrompts(page);
    }, [loadPrompts, page]);

    const openCreate = () => {
        setEditingPrompt(null);
        setCoverMode("upload");
        setCoverFile(null);
        setCoverPreview("");
        form.setFieldsValue({ status: 1, sortOrder: 1000, title: "", prompt: "", category: "", tagsText: "", coverUrl: "", preview: "", githubUrl: "" });
        setEditOpen(true);
    };

    const openEdit = (prompt: ServerPrompt) => {
        setEditingPrompt(prompt);
        setCoverMode(prompt.coverUrl ? "url" : "upload");
        setCoverFile(null);
        setCoverPreview(prompt.coverUrl || "");
        form.setFieldsValue({
            title: prompt.title,
            prompt: prompt.prompt,
            category: prompt.category,
            tagsText: prompt.tags.join("，"),
            coverUrl: prompt.coverUrl,
            preview: prompt.preview,
            githubUrl: prompt.githubUrl,
            sortOrder: prompt.sortOrder ?? 1000,
            status: prompt.status ?? 1,
        });
        setEditOpen(true);
    };

    const savePrompt = async () => {
        let values: PromptFormValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        setSaving(true);
        try {
            let coverUrlValue = values.coverUrl?.trim() || "";
            if (coverFile) {
                const uploaded = await uploadImage(coverFile);
                coverUrlValue = uploaded.url;
            }
            const input = {
                title: values.title.trim(),
                prompt: values.prompt.trim(),
                category: values.category.trim(),
                tags: splitTags(values.tagsText),
                coverUrl: coverUrlValue,
                preview: values.preview?.trim() || "",
                sourceUrl: values.githubUrl?.trim() || "",
                status: values.status ?? 1,
                sortOrder: values.sortOrder ?? 1000,
            };
            if (editingPrompt) {
                await updateAdminPrompt({ id: editingPrompt.id, ...input });
                message.success(translate("administration.promptUpdated"));
            } else {
                await createAdminPrompt(input);
                message.success(translate("administration.promptCreated"));
            }
            closeEdit();
            await loadPrompts(editingPrompt ? page : 1);
            if (!editingPrompt) setPage(1);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToSavePrompt"));
        } finally {
            setSaving(false);
        }
    };

    const handleStatusChange = (prompt: ServerPrompt) => {
        const nextStatus = prompt.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enablePrompt") : translate("administration.disablePrompt"),
            content: nextStatus === 1 ? translate("administration.enabledPromptsAppearInThePromptLibrary") : translate("administration.disabledPromptsAreHiddenFromUsers"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminPromptStatus(prompt.id, nextStatus);
                    message.success(translate("administration.promptStatusUpdated"));
                    await loadPrompts(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdatePromptStatus"));
                }
            },
        });
    };

    const handleDelete = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deletePrompt"),
            content: translate("administration.thesePromptsWillDisappearFromUserAndAdminLists"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminPrompts(ids);
                    message.success(translate("administration.promptDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = prompts.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadPrompts(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeletePrompt"));
                }
            },
        });
    };

    const handleSearch = () => {
        setPage(1);
        void loadPrompts(1);
    };

    const toggleSelectedPrompt = (promptId: number, checked: boolean) => {
        setSelectedRowKeys((keys) => (checked ? Array.from(new Set([...keys, promptId])) : keys.filter((key) => key !== promptId)));
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <Input.Search
                        placeholder={translate("administration.searchTitleContentOrCategory")}
                        value={keyword}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={handleSearch}
                        className="w-64"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Select<string>
                        placeholder={translate("administration.category")}
                        value={category}
                        onChange={(value) => {
                            setCategory(value);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        onClear={() => {
                            setCategory(undefined);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        allowClear
                        showSearch
                        className="w-44"
                        options={categoryOptions.map((item) => ({ label: item, value: item }))}
                    />
                    <Select<number>
                        placeholder={translate("administration.status")}
                        value={status}
                        onChange={(value) => {
                            setStatus(value);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        onClear={() => {
                            setStatus(undefined);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        allowClear
                        className="w-28"
                        options={[
                            { label: translate("administration.enable"), value: 1 },
                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                        ]}
                    />
                    <Button danger disabled={!selectedRowKeys.length} icon={<Trash2 className="size-4" />} onClick={() => handleDelete(selectedRowKeys.map(Number))}>
                        {translate("administration.deleteSelected")}</Button>
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                    {translate("administration.addPrompt")}</Button>
            </div>
            {loading ? (
                <div className="studio-empty flex min-h-60 items-center justify-center">
                    <span className="text-sm">{translate("administration.loading")}</span>
                </div>
            ) : prompts.length ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {prompts.map((prompt) => {
                        const selected = selectedRowKeys.includes(prompt.id);
                        return (
                            <article key={prompt.id} className="studio-panel-solid group flex min-h-[360px] flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)]">
                                <div className="relative aspect-[4/3] overflow-hidden bg-[var(--studio-media)]">
                                    {prompt.coverUrl ? (
                                        <img src={prompt.coverUrl} alt={prompt.title} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                    ) : (
                                        <div className="studio-empty flex h-full w-full items-center justify-center text-xs">{translate("administration.noCover")}</div>
                                    )}
                                    <label className="absolute left-3 top-3 inline-flex cursor-pointer items-center rounded-md border border-[var(--studio-line)] bg-[var(--studio-glass-strong)] px-2 py-1 text-xs backdrop-blur">
                                        <input type="checkbox" className="mr-1.5" checked={selected} onChange={(event) => toggleSelectedPrompt(prompt.id, event.target.checked)} />
                                        {translate("administration.select")}</label>
                                    <Tag color={prompt.status === 1 ? "green" : "red"} className="absolute right-3 top-3 m-0">
                                        {prompt.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                    </Tag>
                                </div>
                                <div className="flex min-h-0 flex-1 flex-col p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <h3 className="studio-title line-clamp-2 text-sm font-semibold leading-5">{prompt.title}</h3>
                                        <span className="studio-caption shrink-0 text-xs">#{prompt.sortOrder ?? 1000}</span>
                                    </div>
                                    <p className="studio-subtitle mt-2 line-clamp-4 text-xs leading-5">{prompt.prompt}</p>
                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                        <Tag className="m-0 text-[11px]">{prompt.category}</Tag>
                                        {prompt.tags.slice(0, 3).map((tag) => (
                                            <Tag key={tag} className="m-0 text-[11px]">
                                                {tag}
                                            </Tag>
                                        ))}
                                        {prompt.tags.length > 3 ? <Tag className="m-0 text-[11px]">+{prompt.tags.length - 3}</Tag> : null}
                                    </div>
                                    <div className="mt-auto pt-4">
                                        <div className="studio-caption mb-3 text-xs">{translate("administration.updated")}{prompt.updatedAt ? new Date(prompt.updatedAt).toLocaleString(currentLanguageTag()) : "-"}</div>
                                        <div className="grid grid-cols-3 gap-2">
                                            <Button size="small" icon={<Edit className="size-3.5" />} onClick={() => openEdit(prompt)}>
                                                {translate("administration.edit")}</Button>
                                            <Button size="small" icon={<Power className="size-3.5" />} onClick={() => handleStatusChange(prompt)}>
                                                {prompt.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}
                                            </Button>
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => handleDelete([prompt.id])}>
                                                {translate("administration.delete")}</Button>
                                        </div>
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            ) : (
                <div className="studio-empty flex min-h-60 items-center justify-center text-sm">{translate("administration.noPrompts")}</div>
            )}
            <div className="mt-4 flex justify-end">
                <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
            </div>

            <Modal title={editingPrompt ? translate("administration.editPrompt") : translate("administration.addPrompt")} open={editOpen} onOk={savePrompt} onCancel={closeEdit} okText={translate("administration.save")} cancelText={translate("administration.cancel")} confirmLoading={saving} width={880}>
                <Form form={form} layout="vertical" className="mt-2">
                    <div className="flex h-[560px] gap-5">
                        <div className="flex w-60 shrink-0 flex-col gap-3">
                            <div className="studio-empty flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-media)]">
                                {coverPreview ? (
                                    <img src={coverPreview} alt={translate("administration.coverPreview")} className="h-full w-full object-contain" />
                                ) : (
                                    <span className="text-xs">{translate("administration.noCover")}</span>
                                )}
                            </div>
                            <Segmented
                                block
                                value={coverMode}
                                onChange={(value) => setCoverMode(value as "upload" | "url")}
                                options={[
                                    { label: translate("administration.uploadImage"), value: "upload" },
                                    { label: translate("administration.uploadURL"), value: "url" },
                                ]}
                            />
                            <input
                                ref={coverInputRef}
                                type="file"
                                accept="image/*"
                                hidden
                                onChange={(event) => {
                                    selectCoverFile(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            {coverMode === "upload" ? (
                                <>
                                    <Form.Item name="coverUrl" hidden className="mb-0">
                                        <Input />
                                    </Form.Item>
                                    <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                        {translate("administration.selectImageAndPreview")}</Button>
                                    {coverFile ? <div className="studio-caption truncate text-xs">{coverFile.name}</div> : null}
                                </>
                            ) : (
                                <>
                                    <Form.Item name="coverUrl" className="mb-0">
                                        <Input placeholder="https://..." allowClear onPressEnter={previewCoverUrl} />
                                    </Form.Item>
                                    <Button icon={<Upload className="size-3.5" />} onClick={previewCoverUrl}>
                                        {translate("administration.uploadAndPreview")}</Button>
                                </>
                            )}
                        </div>
                        <div className="min-w-0 flex-1 overflow-y-auto pr-1">
                            <Form.Item name="title" label={translate("administration.title")} rules={[{ required: true, message: translate("administration.enterATitle") }]}>
                                <Input placeholder={translate("administration.enterPromptTitle")} />
                            </Form.Item>
                            <Form.Item name="prompt" label={translate("administration.promptContent")} rules={[{ required: true, message: translate("administration.enterPromptContent") }]}>
                                <Input.TextArea rows={6} placeholder={translate("administration.enterPromptContent")} />
                            </Form.Item>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterACategory") }]}>
                                    <Input placeholder={translate("administration.eGPhotographyPosterCharacter")} />
                                </Form.Item>
                                <Form.Item name="tagsText" label={translate("administration.tags")}>
                                    <Input placeholder={translate("administration.separateTagsWithCommas")} />
                                </Form.Item>
                            </div>
                            <Form.Item name="preview" label={translate("administration.previewContent")}>
                                <Input.TextArea rows={3} placeholder={translate("administration.markdownImagePreviewContent")} />
                            </Form.Item>
                            <Form.Item name="githubUrl" label={translate("administration.sourceURL")}>
                                <Input placeholder="https://..." />
                            </Form.Item>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Form.Item name="sortOrder" label={translate("administration.sort")}>
                                    <InputNumber className="w-full" min={0} precision={0} />
                                </Form.Item>
                                <Form.Item name="status" label={translate("administration.status")}>
                                    <Select<number>
                                        options={[
                                            { label: translate("administration.enable"), value: 1 },
                                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                                        ]}
                                    />
                                </Form.Item>
                            </div>
                        </div>
                    </div>
                </Form>
            </Modal>
        </div>
    );
}
