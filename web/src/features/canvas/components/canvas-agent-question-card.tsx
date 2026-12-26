"use client";

import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, HelpCircle } from "lucide-react";
import { useTranslation } from "@/features/locale/use-translation";
import type { SuspendedQuestionPayload } from "../../../services/api/canvas-agent";
import { useCanvasTheme } from "./canvas-theme-provider";

type AnswerState = Record<string, { selectedValues: string[]; customText: string }>;

type CanvasAgentQuestionCardProps = {
    payload: SuspendedQuestionPayload;
    submitting?: boolean;
    onSubmit: (answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>, skipped: boolean) => void;
};

/**
 * 画布多步提问挂起卡片（ask_user_questions）。
 * 支持 1~5 题分页切换、单/多选方案与自定义补充，提交后从断点恢复 Agent 循环。
 */
export function CanvasAgentQuestionCard({ payload, submitting = false, onSubmit }: CanvasAgentQuestionCardProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const questions = payload.questions || [];
    const [index, setIndex] = useState(0);
    const [answersById, setAnswersById] = useState<AnswerState>({});

    useEffect(() => {
        setIndex(0);
        const initial: AnswerState = {};
        questions.forEach((q) => {
            const firstValue = q.options?.[0]?.value;
            initial[q.id] = {
                selectedValues: firstValue ? [firstValue] : [],
                customText: "",
            };
        });
        setAnswersById(initial);
    }, [payload.callId]);

    if (!questions.length) return null;
    const currentIndex = Math.min(index, questions.length - 1);
    const current = questions[currentIndex];
    const currentAnswer = answersById[current.id] || { selectedValues: [], customText: "" };

    function toggleOption(value: string) {
        setAnswersById((prev) => {
            const cur = prev[current.id] || { selectedValues: [], customText: "" };
            const selected = current.multiple
                ? cur.selectedValues.includes(value)
                    ? cur.selectedValues.filter((item) => item !== value)
                    : [...cur.selectedValues, value]
                : [value];
            return { ...prev, [current.id]: { ...cur, selectedValues: selected } };
        });
    }

    function updateCustomText(text: string) {
        setAnswersById((prev) => {
            const cur = prev[current.id] || { selectedValues: [], customText: "" };
            return { ...prev, [current.id]: { ...cur, customText: text } };
        });
    }

    function handleContinue() {
        if (currentIndex < questions.length - 1) {
            setIndex(currentIndex + 1);
            return;
        }
        const formatted = questions.map((q) => {
            const ans = answersById[q.id];
            return {
                questionId: q.id,
                selectedValues: ans?.selectedValues || [],
                ...(ans?.customText?.trim() ? { customText: ans.customText.trim() } : {}),
            };
        });
        onSubmit(formatted, false);
    }

    return (
        <section
            className="rounded-xl border p-3.5 text-xs"
            style={{
                borderColor: theme.toolbar.border,
                background: `color-mix(in srgb, ${theme.node.text} 4%, ${theme.node.panel})`,
                color: theme.node.text,
            }}
        >
            <div className="mb-2.5 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-1.5">
                    <HelpCircle className="mt-0.5 size-3.5 shrink-0" style={{ color: theme.node.muted }} />
                    <span className="font-medium leading-5">{current.question}</span>
                </div>
                {questions.length > 1 ? (
                    <div className="flex shrink-0 items-center gap-1 text-[11px]" style={{ color: theme.node.muted }}>
                        <button
                            type="button"
                            disabled={currentIndex === 0 || submitting}
                            onClick={() => setIndex((i) => Math.max(0, i - 1))}
                            className="grid size-5 place-items-center rounded disabled:opacity-35"
                            aria-label={translate("chat.questionPrevious")}
                        >
                            <ChevronLeft className="size-3.5" />
                        </button>
                        <span className="tabular-nums">
                            {currentIndex + 1}/{questions.length}
                        </span>
                        <button
                            type="button"
                            disabled={currentIndex >= questions.length - 1 || submitting}
                            onClick={() => setIndex((i) => Math.min(questions.length - 1, i + 1))}
                            className="grid size-5 place-items-center rounded disabled:opacity-35"
                            aria-label={translate("chat.questionNext")}
                        >
                            <ChevronRight className="size-3.5" />
                        </button>
                    </div>
                ) : null}
            </div>

            <div className="space-y-1.5">
                {current.options.map((opt, optIdx) => {
                    const selected = currentAnswer.selectedValues.includes(opt.value);
                    return (
                        <button
                            key={opt.value}
                            type="button"
                            disabled={submitting}
                            onClick={() => toggleOption(opt.value)}
                            className="flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left text-xs! transition-colors"
                            style={{
                                borderColor: selected
                                    ? `color-mix(in srgb, ${theme.node.text} 42%, transparent)`
                                    : theme.toolbar.border,
                                background: selected
                                    ? `color-mix(in srgb, ${theme.node.text} 9%, transparent)`
                                    : "transparent",
                            }}
                        >
                            <span
                                className="mt-0.5 grid size-4 shrink-0 place-items-center rounded text-[11px] font-medium"
                                style={{
                                    background: selected ? theme.node.text : `color-mix(in srgb, ${theme.node.text} 10%, transparent)`,
                                    color: selected ? theme.node.panel : theme.node.muted,
                                }}
                            >
                                {selected ? <Check className="size-2.5" strokeWidth={3} /> : optIdx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="font-medium leading-5">{opt.label}</div>
                                {opt.description ? (
                                    <div className="mt-0.5 text-[11px] leading-4" style={{ color: theme.node.muted }}>
                                        {opt.description}
                                    </div>
                                ) : null}
                            </div>
                        </button>
                    );
                })}
            </div>

            {current.allowCustom !== false ? (
                <input
                    type="text"
                    disabled={submitting}
                    value={currentAnswer.customText}
                    onChange={(e) => updateCustomText(e.target.value)}
                    placeholder={translate("chat.questionCustomPlaceholder")}
                    className="mt-2 w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-xs outline-none"
                    style={{
                        borderColor: theme.toolbar.border,
                        color: theme.node.text,
                    }}
                />
            ) : null}

            <div className="mt-3 flex items-center justify-end gap-2">
                <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onSubmit([], true)}
                    className="rounded-lg px-2.5 py-1 text-xs! transition-opacity hover:opacity-80 disabled:opacity-40"
                    style={{ color: theme.node.muted }}
                >
                    {translate("chat.questionSkip")}
                </button>
                <button
                    type="button"
                    disabled={submitting}
                    onClick={handleContinue}
                    className="rounded-lg px-3 py-1 text-xs! font-medium transition-opacity hover:opacity-90 disabled:opacity-45"
                    style={{
                        background: theme.node.text,
                        color: theme.node.panel,
                    }}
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
