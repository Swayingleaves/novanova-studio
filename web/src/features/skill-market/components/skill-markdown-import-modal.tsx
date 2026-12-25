"use client";

import { useRef, useState } from "react";
import { App, Button, Input, Modal } from "antd";
import { FileCode2, Upload } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { createUserSkill, type SkillMode, type SkillOption, type SkillType } from "@/services/api/server-content";
import { parseSkillMarkdown, type ParsedSkillMarkdown } from "@/features/skill-market/lib/skill-markdown";

type SkillMarkdownImportModalProps = {
    open: boolean;
    mode?: "save" | "populate";
    defaultTargetType?: SkillType;
    defaultSkillMode?: SkillMode;
    onClose: () => void;
    onParsed?: (parsed: ParsedSkillMarkdown) => void;
    onImported?: (created: SkillOption) => void;
};

export function SkillMarkdownImportModal({
    open,
    mode = "save",
    defaultTargetType = "general",
    defaultSkillMode = "workflow",
    onClose,
    onParsed,
    onImported,
}: SkillMarkdownImportModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [content, setContent] = useState("");
    const [saving, setSaving] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleFileSelect = async (file: File | undefined) => {
        if (!file) return;
        try {
            const text = await file.text();
            setContent(text);
        } catch {
            message.error("读取文件失败");
        }
    };

    const handleConfirm = async () => {
        let parsed: ParsedSkillMarkdown;
        try {
            parsed = parseSkillMarkdown(content, {
                targetType: defaultTargetType,
                skillMode: defaultSkillMode,
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "解析 SKILL.md 失败");
            return;
        }

        if (mode === "populate") {
            onParsed?.(parsed);
            message.success(translate("skillMarket.importSkillMdApplied"));
            setContent("");
            onClose();
            return;
        }

        setSaving(true);
        try {
            const created = await createUserSkill({
                name: parsed.name,
                description: parsed.description,
                targetType: parsed.targetType,
                skillMode: parsed.skillMode,
                aspectRatio: parsed.aspectRatio,
                workflowId: parsed.workflowId || null,
                systemPrompt: parsed.systemPrompt,
                category: null,
            });
            message.success(translate("skillMarket.importSkillMdSuccess"));
            setContent("");
            onImported?.(created);
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入技能失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={
                <span className="inline-flex items-center gap-2">
                    <FileCode2 className="size-4" />
                    <span>{translate("skillMarket.importSkillMdTitle")}</span>
                </span>
            }
            open={open}
            onCancel={() => {
                if (!saving) onClose();
            }}
            onOk={() => void handleConfirm()}
            okText={translate("skillMarket.importSkillMdAction")}
            cancelText={translate("skillMarket.cancel")}
            confirmLoading={saving}
            mask={{ closable: !saving }}
            width={620}
            destroyOnHidden
        >
            <div className="space-y-3 pt-1">
                <p className="text-xs leading-5 text-[var(--studio-muted)]">
                    {translate("skillMarket.importSkillMdDescription")}
                </p>
                <div className="flex items-center justify-between gap-2">
                    <input
                        ref={fileInputRef}
                        hidden
                        type="file"
                        accept=".md,.markdown,.txt,text/markdown,text/plain"
                        onChange={(event) => {
                            void handleFileSelect(event.target.files?.[0]);
                            event.target.value = "";
                        }}
                    />
                    <Button
                        size="small"
                        icon={<Upload className="size-3.5" />}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        {translate("skillMarket.importSkillMdUpload")}
                    </Button>
                    <span className="text-[11px] text-[var(--studio-muted)]">
                        支持 targetType: general / canvas / image / video · skillMode: workflow / rule
                    </span>
                </div>
                <Input.TextArea
                    value={content}
                    onChange={(event) => setContent(event.target.value)}
                    placeholder={translate("skillMarket.importSkillMdPlaceholder")}
                    rows={12}
                    className="font-mono text-xs"
                />
            </div>
        </Modal>
    );
}
