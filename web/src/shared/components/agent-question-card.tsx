"use client";

import { Check, ChevronLeft, ChevronRight, ImageIcon, Settings2, Upload, VideoIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ASK_USER_MODEL_CONFIG, ASK_USER_UPLOAD_IMAGE, ASK_USER_UPLOAD_VIDEO } from "@/features/skill-market/lib/skill-prompt-actions";
import type { AgentQuestionOption, SuspendedQuestionPayload } from "@/services/api/canvas-agent";
import { useTranslation } from "@/features/locale/use-translation";

type QuestionAnswerEntry = {
    questionId: string;
    selectedValues: string[];
    customText?: string;
};

export type QuestionAttachedReference = {
    id: string;
    name: string;
    kind: "image" | "video";
};

type AgentQuestionCardProps = {
    payload: SuspendedQuestionPayload;
    submitting?: boolean;
    /** 当前已挂载到输入框、随本卡片一起提交的参考素材摘要。 */
    attachedReferences?: QuestionAttachedReference[];
    onUploadImage?: () => void;
    onUploadVideo?: () => void;
    onOpenModelConfig?: () => void;
    onSubmit: (answers: QuestionAnswerEntry[], skipped: boolean) => void;
};

function resolveOptionAction(action?: string): "upload_image" | "upload_video" | "model_config" | null {
    const normalized = (action || "").trim().replace(/^@/, "");
    if (normalized === "upload_image" || normalized === ASK_USER_UPLOAD_IMAGE) return "upload_image";
    if (normalized === "upload_video" || normalized === ASK_USER_UPLOAD_VIDEO) return "upload_video";
    if (normalized === ASK_USER_MODEL_CONFIG) return "model_config";
    return null;
}

/** 通用创作页的多步交互提问卡片（由 ask_user_questions 工具触发，回答后断点恢复）。 */
export function AgentQuestionCard({
    payload,
    submitting = false,
    attachedReferences = [],
    onUploadImage,
    onUploadVideo,
    onOpenModelConfig,
    onSubmit,
}: AgentQuestionCardProps) {
    const translate = useTranslation();
    const questions = payload.questions || [];
    const [currentIndex, setCurrentIndex] = useState(0);
    const [answers, setAnswers] = useState<Record<string, { selectedValues: string[]; customText: string }>>({});

    useEffect(() => {
        setCurrentIndex(0);
        setAnswers({});
    }, [payload.callId]);

    if (!questions.length) {
        return null;
    }

    const current = questions[Math.min(currentIndex, questions.length - 1)];
    const currentAnswer = answers[current.id] || { selectedValues: [], customText: "" };

    const handleOptionClick = (option: AgentQuestionOption) => {
        if (submitting) return;
        const action = resolveOptionAction(option.action);
        if (action === "upload_image" && onUploadImage) {
            onUploadImage();
            setAnswers((prev) => {
                const existing = prev[current.id] || { selectedValues: [], customText: "" };
                const nextValues = current.multiple
                    ? existing.selectedValues.includes(option.value)
                        ? existing.selectedValues
                        : [...existing.selectedValues, option.value]
                    : [option.value];
                return { ...prev, [current.id]: { ...existing, selectedValues: nextValues } };
            });
            return;
        }
        if (action === "upload_video" && onUploadVideo) {
            onUploadVideo();
            setAnswers((prev) => {
                const existing = prev[current.id] || { selectedValues: [], customText: "" };
                const nextValues = current.multiple
                    ? existing.selectedValues.includes(option.value)
                        ? existing.selectedValues
                        : [...existing.selectedValues, option.value]
                    : [option.value];
                return { ...prev, [current.id]: { ...existing, selectedValues: nextValues } };
            });
            return;
        }
        if (action === "model_config" && onOpenModelConfig) {
            onOpenModelConfig();
            setAnswers((prev) => {
                const existing = prev[current.id] || { selectedValues: [], customText: "" };
                const nextValues = current.multiple
                    ? existing.selectedValues.includes(option.value)
                        ? existing.selectedValues
                        : [...existing.selectedValues, option.value]
                    : [option.value];
                return { ...prev, [current.id]: { ...existing, selectedValues: nextValues } };
            });
            return;
        }
        setAnswers((prev) => {
            const existing = prev[current.id] || { selectedValues: [], customText: "" };
            const selected = existing.selectedValues.includes(option.value);
            const nextValues = current.multiple
                ? selected
                    ? existing.selectedValues.filter((item) => item !== option.value)
                    : [...existing.selectedValues, option.value]
                : selected
                  ? []
                  : [option.value];
            return { ...prev, [current.id]: { ...existing, selectedValues: nextValues } };
        });
    };

    const updateCustomText = (text: string) => {
        setAnswers((prev) => {
            const existing = prev[current.id] || { selectedValues: [], customText: "" };
            return { ...prev, [current.id]: { ...existing, customText: text } };
        });
    };

    const handleContinue = () => {
        if (currentIndex < questions.length - 1) {
            setCurrentIndex((index) => index + 1);
            return;
        }
        const formatted: QuestionAnswerEntry[] = questions.map((question) => {
            const entry = answers[question.id] || { selectedValues: [], customText: "" };
            const custom = entry.customText.trim();
            return {
                questionId: question.id,
                selectedValues: entry.selectedValues,
                ...(custom ? { customText: custom } : {}),
            };
        });
        onSubmit(formatted, false);
    };

    const hasUploadOption = current.options.some((option) => {
        const action = resolveOptionAction(option.action);
        return action === "upload_image" || action === "upload_video";
    });
    const visibleAttached = hasUploadOption ? attachedReferences : [];

    return (
        <section
            aria-label={current.question}
            className="rounded-2xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3.5 text-[var(--studio-ink)] shadow-sm"
        >
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-[var(--studio-line)] text-[10px] font-semibold text-[var(--studio-muted)]">
                        ?
                    </span>
                    <div className="min-w-0 text-xs font-medium leading-5 text-[var(--studio-ink)]">
                        {current.question}
                    </div>
                </div>
                {questions.length > 1 ? (
                    <div className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--studio-muted)]">
                        <button
                            type="button"
                            disabled={submitting || currentIndex === 0}
                            onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
                            className="grid size-5 place-items-center rounded text-xs! text-[var(--studio-muted)]! transition-opacity hover:opacity-80 disabled:opacity-30"
                            aria-label={translate("chat.questionPrevious")}
                        >
                            <ChevronLeft className="size-3.5" />
                        </button>
                        <span>
                            {currentIndex + 1}/{questions.length}
                        </span>
                        <button
                            type="button"
                            disabled={submitting || currentIndex >= questions.length - 1}
                            onClick={() => setCurrentIndex((index) => Math.min(questions.length - 1, index + 1))}
                            className="grid size-5 place-items-center rounded text-xs! text-[var(--studio-muted)]! transition-opacity hover:opacity-80 disabled:opacity-30"
                            aria-label={translate("chat.questionNext")}
                        >
                            <ChevronRight className="size-3.5" />
                        </button>
                    </div>
                ) : null}
            </div>

            <div className="mt-2.5 space-y-1.5">
                {current.options.map((option, optionIndex) => {
                    const selected = currentAnswer.selectedValues.includes(option.value);
                    const action = resolveOptionAction(option.action);
                    const showActionIcon =
                        (action === "upload_image" && Boolean(onUploadImage)) ||
                        (action === "upload_video" && Boolean(onUploadVideo)) ||
                        (action === "model_config" && Boolean(onOpenModelConfig));
                    return (
                        <button
                            key={option.value}
                            type="button"
                            disabled={submitting}
                            onClick={() => handleOptionClick(option)}
                            className={`flex w-full items-start gap-2.5 rounded-xl border px-2.5 py-2 text-left text-xs! text-[var(--studio-ink)]! transition-colors ${
                                selected
                                    ? "border-[var(--studio-ink)]/40 bg-[var(--studio-ink)]/[0.06]"
                                    : "border-[var(--studio-line)] bg-transparent hover:bg-[var(--studio-ink)]/[0.03]"
                            }`}
                        >
                            <span
                                className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded text-[11px] font-medium ${
                                    selected
                                        ? "bg-[var(--studio-action)] text-[var(--studio-action-foreground)]"
                                        : "bg-[var(--studio-ink)]/[0.08] text-[var(--studio-muted)]"
                                }`}
                            >
                                {selected ? <Check className="size-2.5" strokeWidth={3} /> : optionIndex + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="font-medium leading-5 text-[var(--studio-ink)]">{option.label}</div>
                                {option.description ? (
                                    <div className="mt-0.5 text-[11px] leading-4 text-[var(--studio-muted)]">
                                        {option.description}
                                    </div>
                                ) : null}
                            </div>
                            {showActionIcon ? (
                                action === "model_config" ? (
                                    <Settings2 className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-muted)]" aria-hidden="true" />
                                ) : (
                                    <Upload className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-muted)]" aria-hidden="true" />
                                )
                            ) : null}
                        </button>
                    );
                })}
            </div>

            {visibleAttached.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[var(--studio-muted)]">
                        {translate("chat.questionAttachedAssets", { count: visibleAttached.length })}
                    </span>
                    {visibleAttached.map((ref) => (
                        <span
                            key={ref.id}
                            className="inline-flex max-w-44 items-center gap-1 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-hover)] px-2 py-0.5 text-[11px] text-[var(--studio-ink)]"
                            title={ref.name}
                        >
                            {ref.kind === "video" ? (
                                <VideoIcon className="size-3 shrink-0 text-[var(--studio-action)]" aria-hidden="true" />
                            ) : (
                                <ImageIcon className="size-3 shrink-0 text-[var(--studio-action)]" aria-hidden="true" />
                            )}
                            <span className="truncate">{ref.name}</span>
                        </span>
                    ))}
                </div>
            ) : null}

            {current.allowCustom !== false ? (
                <input
                    type="text"
                    disabled={submitting}
                    value={currentAnswer.customText}
                    onChange={(event) => updateCustomText(event.target.value)}
                    placeholder={translate("chat.questionCustomPlaceholder")}
                    className="mt-2 w-full rounded-xl border border-[var(--studio-line)] bg-transparent px-2.5 py-1.5 text-xs text-[var(--studio-ink)] outline-none placeholder:text-[var(--studio-muted)] focus:border-[var(--studio-ink)]/40"
                />
            ) : null}

            <div className="mt-3 flex items-center justify-end gap-2">
                <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onSubmit([], true)}
                    className="rounded-lg px-2.5 py-1 text-xs! text-[var(--studio-muted)]! transition-opacity hover:opacity-80 disabled:opacity-40"
                >
                    {translate("chat.questionSkip")}
                </button>
                <button
                    type="button"
                    disabled={submitting}
                    onClick={handleContinue}
                    className="rounded-lg bg-[var(--studio-action)] px-3 py-1 text-xs! font-medium! text-[var(--studio-action-foreground)]! transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                    {submitting
                        ? translate("chat.questionSubmitting")
                        : currentIndex < questions.length - 1
                          ? translate("chat.questionNext")
                          : translate("chat.questionContinue")}
                </button>
            </div>
        </section>
    );
}
