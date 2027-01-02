"use client";

import { useRef, useState } from "react";
import { Button, Modal, Tooltip } from "antd";
import { Copy, Maximize2 } from "lucide-react";

import { ReferencePromptInput, type ReferencePromptInputHandle } from "@/features/generation/components/reference-prompt-input";
import type { PromptImageReference } from "@/features/generation/lib/image-reference-mentions";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { cn } from "@/shared/lib/utils";

type PromptExpandButtonProps = {
    value: string;
    onChange?: (value: string) => void;
    title?: string;
    placeholder?: string;
    maxLength?: number;
    readOnly?: boolean;
    disabled?: boolean;
    tooltip?: string;
    copyLabel?: string;
    className?: string;
    /** 传入后在放大弹窗内启用与 AI 对话框一致的 @ 素材引用补全与芯片渲染。 */
    references?: PromptImageReference[];
};

/**
 * 提示词/对话输入右上角放大按钮与弹窗编辑器，视觉与图片/视频生成页 AI 对话框保持一致。
 */
export function PromptExpandButton({
    value,
    onChange,
    title = "提示词",
    placeholder,
    maxLength,
    readOnly = false,
    disabled = false,
    tooltip = "弹窗查看提示词",
    copyLabel = "复制提示词",
    className,
    references,
}: PromptExpandButtonProps) {
    const [open, setOpen] = useState(false);
    const copyText = useCopyText();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const refInputRef = useRef<ReferencePromptInputHandle>(null);
    const useReferenceEditor = Boolean(references) && !readOnly;

    return (
        <>
            <Tooltip title={tooltip}>
                <button
                    type="button"
                    aria-label={tooltip}
                    disabled={disabled}
                    className={cn(
                        "inline-flex size-6 cursor-pointer items-center justify-center rounded text-[var(--studio-muted)]! opacity-75 transition hover:bg-[var(--studio-surface-hover)] hover:opacity-100 disabled:cursor-default disabled:opacity-40",
                        className,
                    )}
                    onClick={() => setOpen(true)}
                >
                    <Maximize2 className="size-3.5" aria-hidden="true" />
                </button>
            </Tooltip>
            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-7">
                        <span>{title}</span>
                        <span className="text-xs font-normal text-[var(--studio-muted)]">
                            {maxLength ? `共 ${value.length} / ${maxLength} 字` : `共 ${value.length} 字`}
                        </span>
                    </div>
                }
                open={open}
                centered
                width="min(860px, 92vw)"
                mask={{ closable: true }}
                destroyOnHidden
                afterOpenChange={(nextOpen) => {
                    if (!nextOpen || readOnly) return;
                    if (useReferenceEditor) {
                        const input = refInputRef.current;
                        if (!input) return;
                        input.focus();
                        const end = value.length;
                        input.setSelectionRange(end, end);
                        return;
                    }
                    const textarea = textareaRef.current;
                    if (!textarea) return;
                    textarea.focus();
                    const end = textarea.value.length;
                    textarea.setSelectionRange(end, end);
                }}
                onCancel={() => setOpen(false)}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <Button icon={<Copy className="size-3.5" />} disabled={!value} onClick={() => copyText(value)}>
                            {copyLabel}
                        </Button>
                        <Button type="primary" onClick={() => setOpen(false)}>
                            完成
                        </Button>
                    </div>
                }
            >
                <div className="h-[65dvh] rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3.5 transition focus-within:border-[var(--studio-primary-line)] focus-within:ring-2 focus-within:ring-[var(--studio-primary-soft)]">
                    {useReferenceEditor ? (
                        <ReferencePromptInput
                            ref={refInputRef}
                            expanded
                            value={value}
                            images={references!}
                            placeholder={placeholder || ""}
                            onChange={(next) => onChange?.(maxLength ? next.slice(0, maxLength) : next)}
                            onPaste={() => undefined}
                        />
                    ) : (
                        <textarea
                            ref={textareaRef}
                            value={value}
                            readOnly={readOnly}
                            maxLength={maxLength}
                            placeholder={placeholder}
                            aria-label={title}
                            className="thin-scrollbar block size-full resize-none bg-transparent text-[15px] leading-7 text-[var(--studio-ink)] outline-none"
                            onChange={(event) => onChange?.(event.target.value)}
                        />
                    )}
                </div>
            </Modal>
        </>
    );
}
