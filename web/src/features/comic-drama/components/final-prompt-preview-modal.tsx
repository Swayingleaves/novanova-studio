"use client";

import { useEffect, useState } from "react";
import { Alert, App, Button, Input, Modal } from "antd";
import { Copy, Pencil, Save, Sparkles } from "lucide-react";

import { useCopyText } from "@/shared/hooks/use-copy-text";
import { fullPromptWithBody, readPromptBody } from "../lib/prompt-references";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaPromptVersion, ComicDramaShot } from "../types";
import { PromptReferenceInstructions } from "./prompt-reference-instructions";

type FinalPromptPreviewModalProps = {
    open: boolean;
    shot: ComicDramaShot | null;
    promptVersion?: ComicDramaPromptVersion | null;
    /** 外部尚未保存的草稿文本（例如右侧镜头精调里正在编辑的内容）。 */
    overrideText?: string;
    /** 若传入则在模态框内保存编辑时直接回写外部草稿，否则调用 store.savePrompt 落库。 */
    onApplyDraft?: (nextText: string) => void;
    /** 可选：允许在放大弹窗内触发 AI 重新合成。 */
    onComposePrompt?: (shot: ComicDramaShot) => void;
    composingPrompt?: boolean;
    /** 打开时直接进入编辑态（用于“修改最终提示词”引导）。 */
    defaultEditing?: boolean;
    /** 保存手动编辑时同步刷新当前最新参考图片快照。 */
    syncReferencesOnSave?: boolean;
    /** 顶部参考图片变化提示文案。 */
    referenceChangedHint?: string;
    /** 只读模式（如视频生成确认弹窗内仅查看与复制）。 */
    readOnly?: boolean;
    onClose: () => void;
};

/** 漫剧最终视频提示词放大查看 / 复制 / 就地编辑弹窗。 */
export function FinalPromptPreviewModal({
    open,
    shot,
    promptVersion,
    overrideText,
    onApplyDraft,
    onComposePrompt,
    composingPrompt = false,
    defaultEditing = false,
    syncReferencesOnSave = false,
    referenceChangedHint,
    readOnly = false,
    onClose,
}: FinalPromptPreviewModalProps) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const savePrompt = useComicDramaStore((state) => state.savePrompt);

    const initialBody = overrideText !== undefined ? overrideText : readPromptBody(promptVersion);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(initialBody);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open) return;
        setDraft(overrideText !== undefined ? overrideText : readPromptBody(promptVersion));
        setEditing(!readOnly && defaultEditing);
    }, [open, promptVersion, overrideText, readOnly, defaultEditing]);

    if (!shot) return null;

    const fullText = fullPromptWithBody(draft, promptVersion);

    const handleSave = async () => {
        const trimmed = draft.trim();
        if (!trimmed) {
            message.warning("提示词内容不能为空");
            return;
        }
        if (onApplyDraft) {
            onApplyDraft(trimmed);
            setEditing(false);
            message.success("已同步到当前镜头提示词，点击「保存修改」落库");
            return;
        }
        setSaving(true);
        try {
            await savePrompt(shot.id, trimmed, undefined, promptVersion?.id, syncReferencesOnSave);
            message.success(`镜头 #${shot.shotNumber} 最终提示词已保存并采用`);
            setEditing(false);
            if (defaultEditing) onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存提示词失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={
                <div className="flex flex-wrap items-center gap-2 pr-6">
                    <span className="font-mono text-sm font-semibold text-[var(--studio-action)]">
                        #{String(shot.shotNumber).padStart(2, "0")}
                    </span>
                    <span>最终视频提示词</span>
                    {promptVersion ? (
                        <span className="rounded-full border border-[var(--studio-line)] px-2 py-0.5 text-[11px] font-normal text-[var(--studio-muted)]">
                            v{promptVersion.versionNumber}
                        </span>
                    ) : null}
                </div>
            }
            open={open}
            onCancel={onClose}
            width={780}
            mask={{ closable: true }}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Button
                            icon={<Copy className="size-3.5" />}
                            disabled={!fullText.trim()}
                            onClick={() => copyText(fullText, "已复制完整最终提示词")}
                        >
                            复制全文
                        </Button>
                        {!readOnly && onComposePrompt ? (
                            <Button
                                icon={<Sparkles className="size-3.5" />}
                                loading={composingPrompt}
                                onClick={() => {
                                    onClose();
                                    onComposePrompt(shot);
                                }}
                            >
                                {promptVersion ? "AI 重写" : "AI 合成"}
                            </Button>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        {!readOnly ? (
                            editing ? (
                                <>
                                    <Button onClick={() => { setDraft(initialBody); setEditing(false); }}>取消编辑</Button>
                                    <Button type="primary" icon={<Save className="size-3.5" />} loading={saving} onClick={() => void handleSave()}>
                                        {onApplyDraft ? "应用到编辑区" : "保存并采用"}
                                    </Button>
                                </>
                            ) : (
                                <Button icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>
                                    编辑提示词
                                </Button>
                            )
                        ) : null}
                        <Button type={editing ? "default" : "primary"} onClick={onClose}>关闭</Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-3 py-1">
                {referenceChangedHint ? (
                    <Alert type="warning" showIcon title={referenceChangedHint} />
                ) : null}
                {editing ? (
                    <Input.TextArea
                        rows={12}
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        placeholder="输入或修改最终视频提示词…"
                        className="text-sm leading-6"
                    />
                ) : (
                    <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-[var(--studio-line)] bg-[var(--studio-page)] p-4 text-sm leading-7 text-[var(--studio-ink)] whitespace-pre-wrap break-words">
                        {draft.trim() || "暂未生成最终提示词"}
                    </div>
                )}
                <PromptReferenceInstructions version={promptVersion} />
            </div>
        </Modal>
    );
}
