"use client";

import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type Key, useCallback, useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, Empty, Form, Input, InputNumber, Modal, Pagination, Select, Skeleton, Space, Tabs, Tooltip } from "antd";
import { Check, Edit, Plus, Power, Trash2, Upload, X } from "lucide-react";
import { listAdminSkills, createAdminSkill, updateAdminSkill, updateAdminSkillStatus, deleteAdminSkills, reviewAdminSkill, type ServerSkill, type SkillReviewStatus } from "@/services/api/server-content";
import { ModelConfigTextArea } from "./model-config-textarea";
import { SkillPromptLabel } from "@/features/skill-market/components/skill-prompt-help";
import { SkillMarkdownImportModal } from "@/features/skill-market/components/skill-markdown-import-modal";
import type { SkillType } from "@/services/api/server-content";
import { SKILL_PROMPT_ACTIONS } from "@/features/skill-market/lib/skill-prompt-actions";
import { GenerationStyleCover } from "@/features/generation/components/generation-style-picker";
import { uploadImage } from "@/features/storage/services/image-storage";
import { PAGE_SIZE, skillReviewLabels, type SkillFormValues } from "@/app/(user)/admin/system/components/admin-system-shared";

export function SkillManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<SkillFormValues>();
    const [skills, setSkills] = useState<ServerSkill[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [keyword, setKeyword] = useState("");
    const [targetType, setTargetType] = useState<SkillType>("image");
    const [status, setStatus] = useState<number | undefined>();
    const [reviewStatus, setReviewStatus] = useState<"all" | SkillReviewStatus>("all");
    const [rejecting, setRejecting] = useState<ServerSkill | null>(null);
    const [rejectReason, setRejectReason] = useState("");
    const [loading, setLoading] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [editOpen, setEditOpen] = useState(false);
    const [importMdOpen, setImportMdOpen] = useState(false);
    const [editingSkill, setEditingSkill] = useState<ServerSkill | null>(null);
    const [coverUploading, setCoverUploading] = useState(false);
    const [coverFile, setCoverFile] = useState<File | null>(null);
    const [coverPreview, setCoverPreview] = useState("");
    const coverInputRef = useRef<HTMLInputElement>(null);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const shownCover = coverPreview || coverUrl;
    const coverName = Form.useWatch("name", form) || translate("administration.skillCover");
    const editingTargetType = Form.useWatch("targetType", form);

    const loadSkills = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminSkills({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    targetType,
                    status,
                    reviewStatus,
                });
                setSkills(result.skills);
                setTotal(result.total);
                setSelectedRowKeys((current) => current.filter((id) => result.skills.some((skill) => skill.id === Number(id))));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadSkills"));
            } finally {
                setLoading(false);
            }
        },
        [keyword, message, page, reviewStatus, status, targetType],
    );

    useEffect(() => {
        void loadSkills(page);
    }, [loadSkills, page]);

    const openCreate = () => {
        setEditingSkill(null);
        clearCoverFile();
        form.setFieldsValue({
            name: "",
            targetType,
            skillMode: "workflow",
            description: "",
            systemPrompt: "",
            aspectRatio: "16:9",
            coverUrl: "",
            sortOrder: 1000,
            status: 1,
            category: targetType === "image" || targetType === "video" ? targetType : undefined,
            subtitle: "",
            workflowId: "",
        });
        setEditOpen(true);
    };

    const openEdit = (skill: ServerSkill) => {
        setEditingSkill(skill);
        clearCoverFile();
        form.setFieldsValue({
            name: skill.name,
            targetType: skill.targetType,
            skillMode: skill.skillMode === "rule" ? "rule" : "workflow",
            description: skill.description || "",
            systemPrompt: skill.systemPrompt,
            aspectRatio: skill.aspectRatio || "16:9",
            coverUrl: skill.coverUrl || "",
            sortOrder: skill.sortOrder ?? 1000,
            status: skill.status ?? 1,
            category: skill.category || undefined,
            subtitle: skill.subtitle || "",
            workflowId: skill.workflowId || "",
        });
        setEditOpen(true);
    };

    const saveSkill = async () => {
        let values: SkillFormValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        setCoverUploading(true);
        try {
            let cover = (values.coverUrl || "").trim();
            if (coverFile) cover = (await uploadImage(coverFile, { compress: true })).url;
            const input = {
                name: values.name.trim(),
                targetType: values.targetType,
                skillMode: values.skillMode || "workflow",
                description: (values.description || "").trim(),
                systemPrompt: values.systemPrompt.trim(),
                aspectRatio: values.aspectRatio || "16:9",
                coverUrl: cover,
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
                category: values.targetType === "canvasSettingGraph" ? null : values.category || null,
                subtitle: values.subtitle?.trim() || "",
                audience: editingSkill?.audience || "",
                usageSteps: editingSkill?.usageSteps || [],
                workflowId: values.workflowId?.trim() || null,
            };
            if (editingSkill) {
                await updateAdminSkill({ id: editingSkill.id, ...input });
                message.success(translate("administration.skillUpdated"));
            } else {
                await createAdminSkill(input);
                message.success(translate("administration.skillCreated"));
            }
            clearCoverFile();
            setEditOpen(false);
            await loadSkills(editingSkill ? page : 1);
            if (!editingSkill) setPage(1);
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setCoverUploading(false);
        }
    };

    const clearCoverFile = () => {
        setCoverFile(null);
        setCoverPreview((current) => {
            if (current.startsWith("blob:")) URL.revokeObjectURL(current);
            return "";
        });
    };

    const selectCover = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        setCoverFile(file);
        setCoverPreview((current) => {
            if (current.startsWith("blob:")) URL.revokeObjectURL(current);
            return URL.createObjectURL(file);
        });
    };

    const changeStatus = (skill: ServerSkill) => {
        const nextStatus = skill.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableSkill") : translate("administration.disableSkill"),
            content: nextStatus === 1 ? translate("administration.enabledSkillsAreAvailableInImageAndVideoDialogs") : translate("administration.disabledSkillsAreUnavailableToUsers"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminSkillStatus(skill.id, nextStatus);
                    message.success(translate("administration.skillStatusUpdated"));
                    await loadSkills(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateSkillStatus"));
                }
            },
        });
    };

    const deleteSkills = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteSkill"),
            content: translate("administration.usersWillNoLongerBeAbleToSelectThese"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminSkills(ids);
                    message.success(translate("administration.skillDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = skills.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadSkills(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeleteSkill"));
                }
            },
        });
    };

    const reviewSkill = async (skill: ServerSkill, approved: boolean, reason = "") => {
        try {
            await reviewAdminSkill({ id: skill.id, approved, reason });
            message.success(approved ? translate("administration.skillApproved") : translate("administration.skillRejected"));
            setRejecting(null);
            setRejectReason("");
            await loadSkills(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateSkillStatus"));
        }
    };

    const reviewLabel = (skill: ServerSkill) => {
        if (skill.revisionStatus === "pending") return translate("skillMarket.updatePending");
        if (!skill.ownerUserId) return translate("skillMarket.official");
        return translate(skillReviewLabels[skill.reviewStatus || "published"] || "skillMarket.published");
    };

    return (
        <div>
            <Tabs
                activeKey={targetType}
                items={[
                    { key: "image", label: translate("administration.image") },
                    { key: "video", label: translate("administration.video") },
                    { key: "canvas", label: translate("administration.canvasAgent") },
                    { key: "general", label: translate("administration.generalAllEntries") },
                    { key: "canvasSettingGraph", label: translate("administration.canvasReferenceSheet") },
                ]}
                onChange={(value) => {
                    setTargetType(value as SkillType);
                    setSelectedRowKeys([]);
                    setPage(1);
                }}
            />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Space wrap>
                    <Input.Search
                        value={keyword}
                        allowClear
                        placeholder={translate("administration.searchSkillNameOrDescription")}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={() => {
                            setPage(1);
                            void loadSkills(1);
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
                    <Select
                        value={reviewStatus}
                        options={[
                            { label: translate("administration.reviewFilter"), value: "all" },
                            { label: translate("skillMarket.pending"), value: "pending" },
                            { label: translate("skillMarket.published"), value: "published" },
                            { label: translate("skillMarket.rejected"), value: "rejected" },
                            { label: translate("skillMarket.private"), value: "private" },
                        ]}
                        onChange={(value) => {
                            setReviewStatus(value);
                            setPage(1);
                        }}
                    />
                </Space>
                <Space>
                    {selectedRowKeys.length ? (
                        <Button danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteSkills(selectedRowKeys.map(Number))}>
                            {translate("administration.deleteSelected")}</Button>
                    ) : null}
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addSkill")}</Button>
                </Space>
            </div>
            {loading ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {Array.from({ length: 10 }, (_, index) => (
                        <Skeleton.Image key={index} active className="!h-auto !w-full [&_.ant-skeleton-image]:aspect-[3/4] [&_.ant-skeleton-image]:h-auto [&_.ant-skeleton-image]:w-full" />
                    ))}
                </div>
            ) : skills.length ? (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {skills.map((skill) => {
                            const selected = selectedRowKeys.includes(skill.id);
                            const needsReview = (skill.reviewStatus === "pending" || skill.revisionStatus === "pending") && Boolean(skill.ownerUserId);
                            return (
                                <article
                                    key={skill.id}
                                    className={`group relative overflow-hidden rounded-md border bg-[var(--studio-surface)] transition ${selected ? "border-[var(--studio-action)] ring-1 ring-[var(--studio-action)]" : "border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"}`}
                                >
                                    <div className="relative aspect-[3/4] overflow-hidden bg-[var(--studio-surface-raised)]">
                                        <GenerationStyleCover key={skill.coverUrl} style={{ name: skill.name, coverUrl: skill.coverUrl }} className="size-full transition duration-200 group-hover:scale-[1.02] motion-reduce:transform-none" />
                                        <span className="absolute left-2 top-2">
                                            <Checkbox
                                                checked={selected}
                                                aria-label={skill.name}
                                                onChange={(event) => setSelectedRowKeys((current) => (event.target.checked ? [...new Set([...current, skill.id])] : current.filter((id) => id !== skill.id)))}
                                            />
                                        </span>
                                        <span className={`absolute right-2 top-2 rounded-sm border px-1.5 py-0.5 text-[11px] ${skill.status === 1 ? "border-[var(--studio-success)] text-[var(--studio-success)]" : "border-[var(--studio-line-strong)] text-[var(--studio-muted)]"}`}>
                                            {skill.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                        </span>
                                        <span className="absolute bottom-2 left-2 max-w-[calc(100%-16px)] truncate rounded-sm bg-[var(--studio-surface)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">{reviewLabel(skill)}</span>
                                    </div>
                                    <div className="min-w-0 border-t border-[var(--studio-line)] p-2.5">
                                        <div className="flex min-w-0 items-center justify-between gap-2">
                                            <span className="truncate text-sm font-medium text-[var(--studio-ink)]" title={skill.name}>{skill.name}</span>
                                            <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">{skill.aspectRatio || "16:9"}</span>
                                        </div>
                                        <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{skill.subtitle || skill.description || (skill.category ? translate(`skillMarket.${skill.category}`) : translate("administration.uncategorized"))}</p>
                                        <div className="mt-2 flex items-center justify-end gap-1">
                                            <Tooltip title={translate("administration.edit")}>
                                                <Button type="text" size="small" shape="circle" icon={<Edit className="size-3.5" />} onClick={() => openEdit(skill)} aria-label={translate("administration.editSkill", { value0: skill.name })} />
                                            </Tooltip>
                                            {needsReview ? (
                                                <>
                                                    <Tooltip title={translate("administration.approve")}>
                                                        <Button type="text" size="small" shape="circle" icon={<Check className="size-3.5" />} onClick={() => void reviewSkill(skill, true)} aria-label={translate("administration.approve")} />
                                                    </Tooltip>
                                                    <Tooltip title={translate("administration.reject")}>
                                                        <Button type="text" size="small" shape="circle" icon={<X className="size-3.5" />} onClick={() => { setRejecting(skill); setRejectReason(""); }} aria-label={translate("administration.reject")} />
                                                    </Tooltip>
                                                </>
                                            ) : null}
                                            <Tooltip title={skill.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}>
                                                <Button type="text" size="small" shape="circle" icon={<Power className="size-3.5" />} onClick={() => changeStatus(skill)} aria-label={translate("administration.skill", { value0: skill.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable"), value1: skill.name })} />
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
                <Empty description={translate("administration.noSkills")} className="border border-dashed border-[var(--studio-line)] py-12" />
            )}
            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-8">
                        <span>{editingSkill ? translate("administration.editSkill_149fb4") : translate("administration.addSkill")}</span>
                        <Button size="small" onClick={() => setImportMdOpen(true)}>
                            {translate("skillMarket.importSkillMd")}
                        </Button>
                    </div>
                }
                open={editOpen}
                onOk={saveSkill}
                onCancel={() => { clearCoverFile(); setEditOpen(false); }}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
                width={660}
                confirmLoading={coverUploading}
            >
                <Form form={form} layout="vertical">
                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item name="name" label={translate("administration.skillName")} rules={[{ required: true, message: translate("administration.enterSkillName") }]}>
                            <Input placeholder={translate("administration.eGECommerceProductImages")} maxLength={100} />
                        </Form.Item>
                        <Form.Item name="targetType" label={translate("administration.targetType")} rules={[{ required: true, message: translate("administration.selectAType") }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                    { label: translate("administration.canvasAgent"), value: "canvas" },
                                    { label: translate("administration.generalAllEntries"), value: "general" },
                                    { label: translate("administration.canvasReferenceSheet"), value: "canvasSettingGraph" },
                                ]}
                                onChange={(value) => {
                                    if (value === "canvasSettingGraph") form.setFieldValue("category", undefined);
                                }}
                            />
                        </Form.Item>
                        <Form.Item name="skillMode" label={translate("administration.skillMode")}>
                            <Select
                                options={[
                                    { label: translate("administration.skillModeWorkflow"), value: "workflow" },
                                    { label: translate("administration.skillModeRule"), value: "rule" },
                                ]}
                            />
                        </Form.Item>
                    </div>
                    <Form.Item
                        name="workflowId"
                        label={translate("administration.workflowId")}
                        extra={translate("skillMarket.optionalWorkflowIdHint")}
                        rules={[
                            { pattern: /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63})?$/, message: translate("administration.workflowIdInvalid") },
                        ]}
                    >
                        <Input maxLength={64} placeholder="fight-storyboard（可留空）" />
                    </Form.Item>
                        <Form.Item name="description" label={translate("administration.skillIntroduction")}>
                        <Input.TextArea rows={2} maxLength={4000} placeholder={translate("administration.introductionShownInTheSkillSelector")} />
                    </Form.Item>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item name="category" label={translate("administration.skillCategory")}>
                            <Select
                                allowClear
                                disabled={editingTargetType === "canvasSettingGraph"}
                                options={[
                                    { label: translate("skillMarket.image"), value: "image" },
                                    { label: translate("skillMarket.video"), value: "video" },
                                    { label: translate("skillMarket.ecommerce"), value: "ecommerce" },
                                    { label: translate("skillMarket.portrait"), value: "portrait" },
                                    { label: translate("skillMarket.viralReplica"), value: "viralReplica" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="subtitle" label={translate("administration.oneLineIntro")}>
                            <Input maxLength={200} />
                        </Form.Item>
                    </div>
                    <Form.Item name="coverUrl" label={translate("administration.cover")}>
                        <Input placeholder={translate("administration.httpsOptional")} onChange={() => { if (coverFile) clearCoverFile(); }} />
                    </Form.Item>
                    <Form.Item name="aspectRatio" label={translate("administration.defaultAspectRatio")} rules={[{ required: true, message: translate("administration.selectDefaultAspectRatio") }]}>
                        <Select
                            options={[
                                { label: translate("administration.169Landscape"), value: "16:9" },
                                { label: translate("administration.916Portrait"), value: "9:16" },
                                { label: translate("administration.11Square"), value: "1:1" },
                                { label: "4:3", value: "4:3" },
                                { label: "3:4", value: "3:4" },
                            ]}
                        />
                    </Form.Item>
                    <div className="mb-4 flex items-start gap-3">
                        <div className="h-28 w-[84px] shrink-0 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                            <GenerationStyleCover key={shownCover} style={{ name: coverName, coverUrl: shownCover }} className="size-full" />
                        </div>
                        <div className="min-w-0">
                            <input
                                ref={coverInputRef}
                                hidden
                                type="file"
                                accept="image/*"
                                onChange={(event) => {
                                    selectCover(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                {translate("administration.uploadCover")}</Button>
                            <p className="mt-2 text-xs text-[var(--studio-muted)]">{translate("administration.publicStorageURLIsSavedAndShownInThe")}</p>
                        </div>
                    </div>
                    <Form.Item name="systemPrompt" label={<SkillPromptLabel text={translate("administration.workflowPrompt")} />} rules={[{ required: true, message: translate("administration.enterWorkflowPrompt") }]}>
                        <ModelConfigTextArea
                            title={translate("administration.workflowPrompt")}
                            placeholder={translate("administration.builtInGenerationInstructionsGuideAgentStepByStep")}
                            minRows={8}
                            maxRows={12}
                            mentions={SKILL_PROMPT_ACTIONS.map((action) => ({ label: translate(`skillMarket.${action.labelKey}`), token: action.token }))}
                        />
                    </Form.Item>
                    <div className="grid grid-cols-3 gap-3">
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
            <Modal
                title={translate("administration.reject")}
                open={Boolean(rejecting)}
                okText={translate("administration.reject")}
                cancelText={translate("administration.cancel")}
                onCancel={() => setRejecting(null)}
                onOk={() => rejecting && reviewSkill(rejecting, false, rejectReason.trim())}
            >
                <Input.TextArea rows={3} maxLength={500} value={rejectReason} placeholder={translate("administration.enterRejectReason")} onChange={(event) => setRejectReason(event.target.value)} />
            </Modal>
            <SkillMarkdownImportModal
                open={importMdOpen}
                mode="populate"
                defaultTargetType={targetType}
                onClose={() => setImportMdOpen(false)}
                onParsed={(parsed) => {
                    form.setFieldsValue({
                        name: parsed.name,
                        description: parsed.description,
                        targetType: parsed.targetType,
                        skillMode: parsed.skillMode,
                        aspectRatio: parsed.aspectRatio,
                        workflowId: parsed.workflowId || "",
                        systemPrompt: parsed.systemPrompt,
                    });
                }}
            />
        </div>
    );
}
