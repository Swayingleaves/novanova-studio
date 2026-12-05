"use client";

import { useState } from "react";
import { App, Button, Form, Input, Modal, Select } from "antd";
import { Download, FileUp, Upload } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { ModelConfigTextArea } from "@/app/(user)/admin/system/components/model-config-textarea";
import { SkillPromptLabel } from "@/features/skill-market/components/skill-prompt-help";
import { SkillMarkdownImportModal } from "@/features/skill-market/components/skill-markdown-import-modal";
import { formatSkillMarkdown } from "@/features/skill-market/lib/skill-markdown";
import { SKILL_PROMPT_ACTIONS } from "@/features/skill-market/lib/skill-prompt-actions";
import { uploadImage } from "@/features/storage/services/image-storage";
import { createUserSkill, updateUserSkill, type SaveUserSkillInput, type SkillMarketCategory, type SkillMineCard, type SkillMode, type SkillPendingRevision, type SkillType, type SkillUsageStep } from "@/services/api/server";

type SkillEditorValues = {
    name: string;
    subtitle?: string;
    description?: string;
    category?: SkillMarketCategory | null;
    targetType: SkillType;
    skillMode: SkillMode;
    coverUrl?: string;
    audience?: string;
    systemPrompt: string;
    aspectRatio?: string;
    usageSteps?: SkillUsageStep[];
    workflowId?: string;
};

const categories: SkillMarketCategory[] = ["image", "video", "ecommerce", "portrait", "viralReplica"];

function emptySteps(): SkillUsageStep[] {
    return [
        { title: "", detail: "" },
        { title: "", detail: "" },
        { title: "", detail: "" },
    ];
}

function toFormValues(skill?: SkillMineCard & { systemPrompt?: string | null; audience?: string; usageSteps?: SkillUsageStep[]; workflowId?: string | null; pendingRevision?: SkillPendingRevision | null }): SkillEditorValues {
    const draft = skill?.pendingRevision;
    const source = draft ? { ...skill, ...draft } : skill;
    const steps = [...(source?.usageSteps || [])];
    while (steps.length < 3) steps.push({ title: "", detail: "" });
    return {
        name: source?.name || "",
        subtitle: source?.subtitle || "",
        description: source?.description || "",
        category: source?.category ?? undefined,
        targetType: source?.targetType || "general",
        skillMode: source?.skillMode === "rule" ? "rule" : "workflow",
        coverUrl: source?.coverUrl || "",
        audience: source?.audience || "",
        systemPrompt: source?.systemPrompt || "",
        aspectRatio: source?.aspectRatio || "16:9",
        usageSteps: steps.slice(0, 3),
        workflowId: source?.workflowId || "",
    };
}

type SkillEditorModalProps = {
    open: boolean;
    skill?: (SkillMineCard & { systemPrompt?: string | null; audience?: string; usageSteps?: SkillUsageStep[]; workflowId?: string | null }) | null;
    onClose: () => void;
    onSaved: () => void;
};

export function SkillEditorModal({ open, skill, onClose, onSaved }: SkillEditorModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [form] = Form.useForm<SkillEditorValues>();
    const [uploading, setUploading] = useState(false);
    const [importMdOpen, setImportMdOpen] = useState(false);
    const [coverFile, setCoverFile] = useState<File | null>(null);
    const [coverPreview, setCoverPreview] = useState("");
    const category = Form.useWatch("category", form);
    const targetType = Form.useWatch("targetType", form);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const targetLocked = category === "image" || category === "video";
    const shownCover = coverPreview || coverUrl;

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
            message.error(translate("skillMarket.selectAnImageFile"));
            return;
        }
        setCoverFile(file);
        setCoverPreview((current) => {
            if (current.startsWith("blob:")) URL.revokeObjectURL(current);
            return URL.createObjectURL(file);
        });
    };

    const save = async () => {
        let values: SkillEditorValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        setUploading(true);
        try {
            let cover = values.coverUrl?.trim() || "";
            if (coverFile) cover = (await uploadImage(coverFile, { compress: true })).url;
            const resolvedTarget = values.category === "image" ? "image" : values.category === "video" ? "video" : values.targetType;
            const input: SaveUserSkillInput = {
                name: values.name.trim(),
                subtitle: values.subtitle?.trim() || "",
                description: values.description?.trim() || "",
                category: resolvedTarget === "canvasSettingGraph" ? null : values.category || null,
                targetType: resolvedTarget,
                skillMode: values.skillMode || "workflow",
                coverUrl: cover,
                audience: values.audience?.trim() || "",
                systemPrompt: values.systemPrompt.trim(),
                aspectRatio: values.aspectRatio || "16:9",
                usageSteps: (values.usageSteps || []).map((step) => ({ title: step?.title?.trim() || "", detail: step?.detail?.trim() || "" })),
                workflowId: values.workflowId?.trim() || null,
            };
            if (skill) {
                await updateUserSkill({ ...input, id: skill.id });
                message.success(skill.reviewStatus === "published" ? translate("skillMarket.updateSubmitted") : translate("skillMarket.updatedSuccess"));
            } else {
                await createUserSkill(input);
                message.success(translate("skillMarket.createdSuccess"));
            }
            clearCoverFile();
            onSaved();
            onClose();
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setUploading(false);
        }
    };

    const handleExportMd = () => {
        const values = form.getFieldsValue();
        const markdown = formatSkillMarkdown({
            name: values.name || "未命名技能",
            description: values.description || "",
            targetType: values.targetType || "general",
            skillMode: values.skillMode || "workflow",
            aspectRatio: values.aspectRatio || "16:9",
            workflowId: values.workflowId || "",
            systemPrompt: values.systemPrompt || "",
        });
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${(values.name || "skill").replace(/[\\/:*?"<>|]/g, "_")}.SKILL.md`;
        link.click();
        URL.revokeObjectURL(url);
        message.success(translate("skillMarket.exportedSkillMd"));
    };

    return (
        <>
        <Modal
            title={
                <div className="flex items-center justify-between gap-3 pr-8">
                    <span>{skill ? translate("skillMarket.editSkill") : translate("skillMarket.createSkill")}</span>
                    <div className="flex items-center gap-2">
                        <Button size="small" icon={<FileUp className="size-3.5" />} onClick={() => setImportMdOpen(true)}>
                            {translate("skillMarket.importSkillMd")}
                        </Button>
                        <Button size="small" icon={<Download className="size-3.5" />} onClick={handleExportMd}>
                            {translate("skillMarket.exportSkillMd")}
                        </Button>
                    </div>
                </div>
            }
            open={open}
            onOk={save}
            onCancel={onClose}
            okText={translate("skillMarket.save")}
            cancelText={translate("skillMarket.cancel")}
            confirmLoading={uploading}
            mask={{ closable: !uploading }}
            width={740}
            afterOpenChange={(visible) => {
                clearCoverFile();
                if (visible) form.setFieldsValue(toFormValues(skill || undefined));
            }}
        >
            <Form form={form} layout="vertical" initialValues={toFormValues(skill || undefined)}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Form.Item name="name" label={translate("skillMarket.name")} rules={[{ required: true, message: translate("skillMarket.nameRequired") }]}>
                        <Input maxLength={100} />
                    </Form.Item>
                    <Form.Item name="category" label={translate("skillMarket.category")}>
                        <Select
                            allowClear
                            disabled={targetType === "canvasSettingGraph"}
                            placeholder={translate("skillMarket.optionalCategoryPlaceholder")}
                            options={categories.map((item) => ({ value: item, label: translate(`skillMarket.${item}`) }))}
                            onChange={(value: SkillMarketCategory | undefined) => {
                                if (value === "image" || value === "video") form.setFieldValue("targetType", value);
                            }}
                        />
                    </Form.Item>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Form.Item name="targetType" label={translate("skillMarket.targetType")} rules={[{ required: true }]}>
                        <Select
                            disabled={targetLocked}
                            options={[
                                { value: "general", label: translate("skillMarket.general") },
                                { value: "canvas", label: translate("skillMarket.canvas") },
                                { value: "image", label: translate("skillMarket.image") },
                                { value: "video", label: translate("skillMarket.video") },
                                { value: "canvasSettingGraph", label: translate("skillMarket.canvasSettingGraph") },
                            ]}
                            onChange={(value: SkillType) => {
                                if (value === "canvasSettingGraph") form.setFieldValue("category", undefined);
                            }}
                        />
                    </Form.Item>
                    <Form.Item name="skillMode" label={translate("skillMarket.skillMode")}>
                        <Select
                            options={[
                                { value: "workflow", label: translate("skillMarket.skillModeWorkflow") },
                                { value: "rule", label: translate("skillMarket.skillModeRule") },
                            ]}
                        />
                    </Form.Item>
                    <Form.Item name="aspectRatio" label={translate("skillMarket.aspectRatio")}>
                        <Select
                            options={[
                                { value: "16:9", label: "16:9" },
                                { value: "9:16", label: "9:16" },
                                { value: "1:1", label: "1:1" },
                                { value: "4:3", label: "4:3" },
                                { value: "3:4", label: "3:4" },
                            ]}
                        />
                    </Form.Item>
                </div>
                <Form.Item
                    name="workflowId"
                    label={translate("skillMarket.workflowId")}
                    extra={translate("skillMarket.optionalWorkflowIdHint")}
                    rules={[
                        { pattern: /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63})?$/, message: translate("skillMarket.workflowIdInvalid") },
                    ]}
                >
                    <Input maxLength={64} placeholder="fight-storyboard（可留空）" />
                </Form.Item>
                <Form.Item name="subtitle" label={translate("skillMarket.subtitle")}>
                    <Input maxLength={200} placeholder={translate("skillMarket.subtitlePlaceholder")} />
                </Form.Item>
                <Form.Item name="coverUrl" label={translate("skillMarket.cover")}>
                    <Input onChange={() => { if (coverFile) clearCoverFile(); }} />
                </Form.Item>
                <div className="mb-4 flex items-center gap-3">
                    <div className="h-20 w-28 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-media)]">
                        {shownCover ? <img src={shownCover} alt="" className="size-full object-cover" /> : null}
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[var(--studio-line)] px-3 py-1.5 text-sm text-[var(--studio-ink)]">
                        <Upload className="size-3.5" />
                        {translate("skillMarket.uploadCover")}
                        <input
                            hidden
                            type="file"
                            accept="image/*"
                            onChange={(event) => {
                                selectCover(event.target.files?.[0]);
                                event.target.value = "";
                            }}
                        />
                    </label>
                </div>
                <Form.Item name="description" label={translate("skillMarket.description")}>
                    <Input.TextArea rows={4} maxLength={4000} placeholder={translate("skillMarket.descriptionPlaceholder")} />
                </Form.Item>
                <Form.Item name="audience" label={translate("skillMarket.audience")}>
                    <Input.TextArea rows={2} maxLength={1000} placeholder={translate("skillMarket.audiencePlaceholder")} />
                </Form.Item>
                <div className="mb-2 text-sm text-[var(--studio-ink)]">{translate("skillMarket.usageSteps")}</div>
                {[0, 1, 2].map((index) => (
                    <div key={index} className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                        <Form.Item name={["usageSteps", index, "title"]} label={`${index + 1}. ${translate("skillMarket.stepTitle")}`}>
                            <Input maxLength={40} />
                        </Form.Item>
                        <Form.Item name={["usageSteps", index, "detail"]} label={translate("skillMarket.stepDetail")}>
                            <Input maxLength={300} />
                        </Form.Item>
                    </div>
                ))}
                <Form.Item name="systemPrompt" label={<SkillPromptLabel text={translate("skillMarket.systemPrompt")} />} rules={[{ required: true, message: translate("skillMarket.promptRequired") }]}>
                    <ModelConfigTextArea
                        title={translate("skillMarket.systemPrompt")}
                        placeholder={translate("skillMarket.promptPlaceholder")}
                        minRows={8}
                        maxRows={12}
                        mentions={SKILL_PROMPT_ACTIONS.map((action) => ({ label: translate(`skillMarket.${action.labelKey}`), token: action.token }))}
                    />
                </Form.Item>
            </Form>
        </Modal>
        <SkillMarkdownImportModal
            open={importMdOpen}
            mode="populate"
            defaultTargetType={targetType || "general"}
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
        </>
    );
}
