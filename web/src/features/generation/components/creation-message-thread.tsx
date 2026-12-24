"use client";
import { useTranslation } from "@/features/locale/use-translation";
import { ASK_USER_CONFIRM, ASK_USER_MODEL_CONFIG, ASK_USER_UPLOAD_IMAGE, ASK_USER_UPLOAD_VIDEO, CONTINUE_AFTER_MODEL_CONFIG, SKILL_CONFIRM_MESSAGE } from "@/features/skill-market/lib/skill-prompt-actions";
import { useActionLabel } from "@/features/locale/use-action-label";
import { extractWhitemodelScene, stripWhitemodelSceneBlock } from "@/features/whitemodel/solver";
import { WhitemodelPreviewCard } from "@/features/whitemodel/whitemodel-preview-card";


import { Button, Input, Modal, Tooltip } from "antd";
import { ArrowRight, Check, ChevronRight, Copy, PenLine } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "@/shared/lib/team-navigation";

import { composeDialogueText } from "@/features/generation/components/agent-activity";
import { StreamingReplyBubble } from "@/features/generation/components/streaming-reply-bubble";
import type { CreationMessageThreadProps } from "@/features/generation/components/creation-workspace-types";
import { AgentQuestionEcho } from "@/shared/components/agent-question-echo";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { matchChoiceReply } from "@/shared/lib/agent-question-echo";
import { storeInitialPromptForNavigation } from "@/shared/lib/initial-prompt";

// 底部判定阈值需覆盖输入框紧凑/展开的高度差：输入框展开时滚动视口变矮，
// 若阈值太小，滚到底展开输入框后会因差值超限被误判为“未到底”而缩回（震荡）。
const AT_BOTTOM_THRESHOLD = 180;

export function CreationMessageThread({ sections, emptyState, onAtBottomChange, onActionReply, onPromptEdit, onUploadImage, onUploadVideo, onAdjustDuration, onOpenModelSettings }: CreationMessageThreadProps) {
    const translate = useTranslation();
    const actionLabel = useActionLabel();
    const scrollRef = useRef<HTMLDivElement>(null);
    const keepPinnedToBottomRef = useRef(true);
    const latestFreshUserRoundIdRef = useRef<string | null>(null);
    const copyText = useCopyText();
    const router = useRouter();

    const isAtBottom = () => {
        const el = scrollRef.current;
        return !el || el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_THRESHOLD;
    };

    const scrollToBottom = () => {
        const el = scrollRef.current;
        if (!el) {
            return;
        }
        el.scrollTop = el.scrollHeight;
    };

    const latestSection = sections[sections.length - 1];
    const latestRound = latestSection?.rounds[latestSection.rounds.length - 1];
    const latestFreshUserRoundId = latestRound?.userText && !latestRound.statusText && !latestRound.assistantText && !latestRound.resultContent ? latestRound.id : null;
    const hasNewFreshUserRound = latestFreshUserRoundId !== null && latestFreshUserRoundId !== latestFreshUserRoundIdRef.current;

    // 内容新增后，如果用户原本就在底部，或首次出现新的用户消息，则自动贴到底部。
    useLayoutEffect(() => {
        if (keepPinnedToBottomRef.current || hasNewFreshUserRound) {
            scrollToBottom();
            keepPinnedToBottomRef.current = true;
            onAtBottomChange?.(true);
        } else {
            const atBottom = isAtBottom();
            // 内容更新后若实际已在底部，同步 pinned 语义，避免后续渲染误判。
            if (atBottom) {
                keepPinnedToBottomRef.current = true;
            }
            onAtBottomChange?.(atBottom);
        }
        latestFreshUserRoundIdRef.current = latestFreshUserRoundId;
    }, [hasNewFreshUserRound, latestFreshUserRoundId, onAtBottomChange, sections]);

    const handleScroll = () => {
        const atBottom = isAtBottom();
        keepPinnedToBottomRef.current = atBottom;
        onAtBottomChange?.(atBottom);
    };

    const handleBubbleHeightChange = useCallback(() => {
        if (keepPinnedToBottomRef.current) {
            scrollToBottom();
        }
    }, []);

    return (
        <div ref={scrollRef} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto" onScroll={handleScroll}>
            {sections.length ? (
                <div className="mx-auto w-full max-w-5xl px-4 pb-6 pt-6 sm:px-6">
                    {sections.map((section) => (
                        <section key={section.id} className="mb-10 last:mb-0">
                            <div className="mb-5 flex items-center gap-3">
                                <h2 className="text-sm font-semibold text-[var(--studio-muted)]">{section.label}</h2>
                                <div className="h-px flex-1 bg-[var(--studio-line)]" />
                            </div>
                            <div className="space-y-8">
                                {section.rounds.map((round, roundIndex) => {
                                    const nextRound = section.rounds[roundIndex + 1];
                                    const choiceAnswered = Boolean(nextRound?.userText?.trim());
                                    return (
                                    <article key={round.id} className="space-y-4">
                                        {round.userText || round.userAttachments ? (
                                            <div className="flex justify-end">
                                                <div className="group flex w-fit max-w-[92%] flex-col items-end sm:max-w-[82%]">
                                                    {round.userAttachments ? <div className="mb-3">{round.userAttachments}</div> : null}
                                                    {round.userText ? (
                                                        <div className="relative rounded-[28px] bg-[rgba(83,96,116,0.08)] px-5 py-4 pr-14">
                                                            <MessageCopyButton side="right" placement="inside" onClick={() => copyText(round.userCopyText || round.userText, translate("generation.userMessageCopied"))} />
                                                            <p className="whitespace-pre-wrap text-sm leading-7 text-[var(--studio-ink)] sm:text-[15px]">{round.userContent ?? round.userText}</p>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            </div>
                                        ) : null}
                                        <div className="space-y-3">
                                            {round.questionEchoes?.length ? (
                                                <div className="max-w-3xl space-y-2.5">
                                                    {round.questionEchoes.map((echo) => (
                                                        <AgentQuestionEcho key={echo.id} item={echo} />
                                                    ))}
                                                </div>
                                            ) : null}
                                            {(() => {
                                                const rawDialogueText = composeDialogueText(round.assistantText, round.activities);
                                                const whitemodelScene = extractWhitemodelScene(rawDialogueText, round.draftedPrompts);
                                                const dialogueText = stripWhitemodelSceneBlock(rawDialogueText);
                                                const showAnimatedBubble = Boolean(round.streamingReply || round.thinkingReply || round.awaitingReply);
                                                const isThinkingState = Boolean((round.thinkingReply || round.awaitingReply) && !dialogueText);
                                                const showStatusText = Boolean(round.statusText && (!dialogueText || round.statusText.startsWith("❌")));
                                                return (
                                                    <>
                                                        {showAnimatedBubble ? (
                                                            <StreamingReplyBubble
                                                                animated
                                                                text={dialogueText}
                                                                thinking={isThinkingState}
                                                                thinkingLabel={translate("chat.thinking")}
                                                                loading={Boolean(dialogueText)}
                                                                onHeightChange={handleBubbleHeightChange}
                                                            />
                                                        ) : dialogueText ? (
                                                            <div className="group inline-flex max-w-3xl items-start gap-2">
                                                                <div className="min-w-0 flex-1">
                                                                    <StreamingReplyBubble animated={false} text={dialogueText} />
                                                                </div>
                                                                <MessageCopyButton
                                                                    side="right"
                                                                    placement="inline"
                                                                    onClick={() => copyText(dialogueText, translate("generation.assistantMessageCopied"))}
                                                                />
                                                            </div>
                                                        ) : null}
                                                        {whitemodelScene ? (
                                                            <div className="max-w-3xl">
                                                                <WhitemodelPreviewCard scene={whitemodelScene} />
                                                            </div>
                                                        ) : null}
                                                        {showStatusText ? <div className="text-xs font-medium text-[var(--studio-muted)]">{round.statusText}</div> : null}
                                                    </>
                                                );
                                            })()}
                                            {round.resultContent}
                                            {round.choiceSettingsContent ? <div className="max-w-3xl">{round.choiceSettingsContent}</div> : null}
                                            {round.action?.type === "navigate" && round.action.href ? (
                                                <div className="pt-1">
                                                    <Button
                                                        type="primary"
                                                        size="small"
                                                        icon={<ArrowRight className="size-3.5" />}
                                                        onClick={() => {
                                                            const action = round.action;
                                                            if (!action || action.type !== "navigate" || !action.href) return;
                                                            if (action.initialPrompt) storeInitialPromptForNavigation(action.initialPrompt);
                                                            router.push(action.href);
                                                        }}
                                                    >
                                                        {actionLabel(round.action)}
                                                    </Button>
                                                </div>
                                            ) : null}
                                            {round.action?.type === "choice" && round.action.options?.length ? (
                                                choiceAnswered ? (
                                                    <ChoiceHistoryBar
                                                        choices={round.action.options}
                                                        selectedAnswer={nextRound?.userText}
                                                    />
                                                ) : (
                                                    <ChoiceGroup
                                                        options={round.action.options}
                                                        assistantText={round.assistantText}
                                                        draftedPrompts={round.draftedPrompts}
                                                        onReply={(value) => onActionReply?.(value)}
                                                        onPromptEdit={onPromptEdit}
                                                        onUpload={onUploadImage}
                                                        onUploadVideo={onUploadVideo}
                                                        onAdjustDuration={onAdjustDuration}
                                                        onOpenModelSettings={onOpenModelSettings}
                                                        disabledReasons={round.choiceDisabledReasons}
                                                    />
                                                )
                                            ) : null}
                                            {round.actionBar ? <div className="pt-1">{round.actionBar}</div> : null}
                                        </div>
                                    </article>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </div>
            ) : (
                emptyState
            )}
        </div>
    );
}

/** 选项按钮组：单选点击即发；multiple 标记整组多选（勾选后确认提交，多个 value 用顿号拼接）；action=upload_image 触发参考图上传；action=adjust_video_duration 只打开时长设置，不发送消息。 */
export function ChoiceGroup({
    options,
    assistantText,
    draftedPrompts,
    onReply,
    onPromptEdit,
    onUpload,
    onUploadVideo,
    onAdjustDuration,
    onOpenModelSettings,
    disabledReasons,
}: {
    options: { label: string; value: string; multiple?: boolean; action?: string }[];
    assistantText?: string;
    onReply: (value: string) => void;
    draftedPrompts?: Record<string, string>;
    onPromptEdit?: (value: string, assistantText?: string, draftedPrompts?: Record<string, string>) => void;
    onUpload?: () => void;
    onUploadVideo?: () => void;
    onAdjustDuration?: (seconds: string) => void;
    onOpenModelSettings?: () => void;
    /** 需要禁用的选项及禁用原因，key 为选项 value。 */
    disabledReasons?: Record<string, string>;
}) {
    const translate = useTranslation();
    const actionLabel = useActionLabel();
    const multiple = options.some((option) => option.multiple);
    const [selected, setSelected] = useState<string[]>([]);
    const [customOpen, setCustomOpen] = useState(false);
    const [customValue, setCustomValue] = useState("");

    /** 上传视频要先于“上传”开头的文案判断，否则「上传视频」会被当成图片上传。 */
    const isVideoUploadOption = (option: { label: string; action?: string }) => option.action === ASK_USER_UPLOAD_VIDEO || /^(上传视频|upload video)/i.test(option.label);
    /** 识别"上传图片"类选项：优先专用 action，兜底按按钮文案（label）以"上传"开头判定；
     *  不能用 value 判断——"确认生成"按钮的 value 是完整提示词，可能包含"上传"字样（如"以用户上传的产品图片为基准"）。 */
    const isImageUploadOption = (option: { label: string; value: string; multiple?: boolean; action?: string }) => option.action === "upload_image" || option.action === ASK_USER_UPLOAD_IMAGE || (!isVideoUploadOption(option) && /^(上传|upload\b)/i.test(option.label));

    /** 点击选项：上传类选项直接打开文件选择；否则单选发送或多选切换选中。 */
    const reservedAction = (action?: string) => action === "adjust_video_duration" || action === "continue_after_duration" || action === ASK_USER_MODEL_CONFIG || action === CONTINUE_AFTER_MODEL_CONFIG || action === ASK_USER_CONFIRM || action === ASK_USER_UPLOAD_IMAGE || action === ASK_USER_UPLOAD_VIDEO;
    const durationAdjustment = options.every((option) => reservedAction(option.action));
    const handleOptionClick = (option: { label: string; value: string; multiple?: boolean; action?: string }) => {
        if (disabledReasons?.[option.value]) return;
        if (option.action === "adjust_video_duration") {
            onAdjustDuration?.(option.value);
            return;
        }
        if (option.action === ASK_USER_MODEL_CONFIG) {
            onOpenModelSettings?.();
            return;
        }
        if (option.action === ASK_USER_CONFIRM) {
            onReply(SKILL_CONFIRM_MESSAGE);
            return;
        }
        if (isVideoUploadOption(option)) {
            onUploadVideo?.();
            return;
        }
        if (isImageUploadOption(option)) {
            onUpload?.();
            return;
        }
        if (multiple) {
            toggle(option.value);
            return;
        }
        if (option.value === "修改提示词重新生成" || option.value === "重新调整提示词") {
            if (onPromptEdit) onPromptEdit(option.value, assistantText, draftedPrompts);
            else onReply(option.value);
            return;
        }
        onReply(option.value);
    };

    const toggle = (value: string) => {
        setSelected((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]));
    };

    const submitMulti = () => {
        if (!selected.length) return;
        onReply(selected.join("、"));
    };

    const submitCustom = () => {
        const text = customValue.trim();
        if (!text) return;
        setCustomOpen(false);
        setCustomValue("");
        onReply(text);
    };

    const customButton = (
        <Button
            className="creation-choice-custom-button"
            icon={<PenLine className="size-3.5" />}
            onClick={() => {
                setCustomValue("");
                setCustomOpen(true);
            }}
        >
            {translate("generation.custom")}</Button>
    );
    const customModal = (
        <Modal title={translate("generation.customInput")} open={customOpen} onOk={submitCustom} onCancel={() => setCustomOpen(false)} okText={translate("generation.send")} cancelText={translate("generation.cancel")} destroyOnHidden>
            <Input.TextArea value={customValue} rows={4} autoFocus placeholder={translate("generation.enterStyleContentOrAdditionalInstructionsToSendTo")} onChange={(event) => setCustomValue(event.target.value)} />
        </Modal>
    );

    const isVerticalList = options.length > 1;

    if (!multiple) {
        if (isVerticalList) {
            return (
                <div className="flex flex-col gap-1.5 pt-2">
                    {options.map((option, index) => {
                        const disabledReason = disabledReasons?.[option.value];
                        const row = (
                            <button
                                key={option.value}
                                type="button"
                                disabled={Boolean(disabledReason)}
                                onClick={() => handleOptionClick(option)}
                                className="group flex w-full items-center gap-2.5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2.5 text-left text-sm! leading-5 text-[var(--studio-ink)]! transition-colors hover:border-[var(--studio-action)] hover:bg-[var(--studio-primary-soft)] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[var(--studio-primary-soft)] text-xs! font-semibold text-[var(--studio-action)]!">
                                    {index + 1}
                                </span>
                                <span className="min-w-0 flex-1 break-words">{actionLabel(option)}</span>
                                <ChevronRight className="size-4 shrink-0 text-[var(--studio-muted)]! opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
                            </button>
                        );
                        return disabledReason ? (
                            <Tooltip key={option.value} title={disabledReason}>
                                {row}
                            </Tooltip>
                        ) : (
                            row
                        );
                    })}
                    {durationAdjustment ? null : (
                        <button
                            type="button"
                            onClick={() => {
                                setCustomValue("");
                                setCustomOpen(true);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-[var(--studio-line)] bg-transparent px-3 py-2 text-left text-xs! leading-5 text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-action)] hover:bg-[var(--studio-primary-soft)] hover:text-[var(--studio-ink)]!"
                        >
                            <PenLine className="size-3.5 shrink-0" />
                            <span>{translate("generation.custom")}</span>
                        </button>
                    )}
                    {durationAdjustment ? null : customModal}
                </div>
            );
        }
        return (
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
                {options.map((option) => {
                    const disabledReason = disabledReasons?.[option.value];
                    const button = (
                        <Button key={option.value} className="creation-choice-button" disabled={Boolean(disabledReason)} onClick={() => handleOptionClick(option)}>
                            {actionLabel(option)}
                        </Button>
                    );
                    return disabledReason ? (
                        <Tooltip key={option.value} title={disabledReason}>
                            {button}
                        </Tooltip>
                    ) : (
                        button
                    );
                })}
                {durationAdjustment ? null : customButton}
                {durationAdjustment ? null : customModal}
            </div>
        );
    }

    return (
        <div className="space-y-2.5 pt-2">
            <div className={isVerticalList ? "flex flex-col gap-1.5" : "flex flex-wrap items-center gap-2.5"}>
                {options.map((option, index) => {
                    const disabledReason = disabledReasons?.[option.value];
                    const checked = selected.includes(option.value);
                    const control = isVerticalList ? (
                        <button
                            key={option.value}
                            type="button"
                            disabled={Boolean(disabledReason)}
                            onClick={() => handleOptionClick(option)}
                            className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm! leading-5 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                                checked
                                    ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-ink)]!"
                                    : "border-[var(--studio-line)] bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]! hover:border-[var(--studio-action)] hover:bg-[var(--studio-primary-soft)]"
                            }`}
                        >
                            <span
                                className={`grid size-5 shrink-0 place-items-center rounded-md border text-xs! ${
                                    checked
                                        ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                        : "border-[var(--studio-line)] text-[var(--studio-muted)]!"
                                }`}
                            >
                                {checked ? <Check className="size-3.5" /> : index + 1}
                            </span>
                            <span className="min-w-0 flex-1 break-words">{actionLabel(option)}</span>
                        </button>
                    ) : (
                        <Button
                            key={option.value}
                            className={checked ? "creation-choice-button creation-choice-multi creation-choice-selected" : "creation-choice-button creation-choice-multi"}
                            disabled={Boolean(disabledReason)}
                            onClick={() => handleOptionClick(option)}
                        >
                            {actionLabel(option)}
                        </Button>
                    );
                    return disabledReason ? (
                        <Tooltip key={option.value} title={disabledReason}>
                            {control}
                        </Tooltip>
                    ) : (
                        control
                    );
                })}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
                <Button type="primary" size="small" disabled={!selected.length} onClick={submitMulti}>
                    {selected.length ? translate("generation.confirmSelected", { value0: selected.length }) : translate("generation.confirmSelection")}
                </Button>
                {customButton}
            </div>
            {customModal}
        </div>
    );
}

/** 历史记录中的选项条：高亮回显用户实际选择的项或自定义回答；时长不一致的确认项在提供回调时仍可点击。 */
export function ChoiceHistoryBar({
    choices,
    selectedAnswer,
    onSelect,
}: {
    choices: { label: string; value: string; multiple?: boolean; action?: string }[];
    selectedAnswer?: string;
    onSelect?: (choice: { label: string; value: string; multiple?: boolean; action?: string }) => void;
}) {
    const translate = useTranslation();
    const actionLabel = useActionLabel();
    const { matchedValues, customReply } = matchChoiceReply(choices, selectedAnswer);
    const hasMatch = matchedValues.length > 0;
    const isVerticalList = choices.length > 1;
    if (isVerticalList) {
        return (
            <div className="flex flex-col gap-1.5 pt-2">
                {choices.map((choice, index) => {
                    const interactive = Boolean(onSelect) && choice.action === "adjust_video_duration";
                    const selected = matchedValues.includes(choice.value);
                    return (
                        <button
                            key={`${choice.action || "choice"}-${choice.value}`}
                            type="button"
                            disabled={!interactive}
                            onClick={interactive ? () => onSelect?.(choice) : undefined}
                            className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs! leading-5 ${
                                selected
                                    ? "border-[var(--studio-action)] bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-ink)]!"
                                    : interactive
                                      ? "cursor-pointer border-[var(--studio-line)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)]!"
                                      : `cursor-default border-[var(--studio-line)] bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]! ${hasMatch ? "opacity-55" : "opacity-75"}`
                            }`}
                        >
                            <span
                                className={`grid size-4 shrink-0 place-items-center rounded text-[11px]! font-medium ${
                                    selected
                                        ? "bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                        : "bg-[var(--studio-primary-soft)]"
                                }`}
                            >
                                {selected ? <Check className="size-3" strokeWidth={2.5} /> : index + 1}
                            </span>
                            <span className="min-w-0 flex-1 break-words">{actionLabel(choice)}</span>
                            {selected ? (
                                <span className="shrink-0 text-[11px] font-normal text-[var(--studio-muted)]">
                                    {translate("chat.choiceSelectedTag")}
                                </span>
                            ) : null}
                        </button>
                    );
                })}
                {customReply ? (
                    <div className="border-l border-[var(--studio-line)] pl-3 text-xs leading-5 text-[var(--studio-muted)]">
                        <span className="text-[var(--studio-faint)]">{translate("chat.choiceCustomReplyLabel")}：</span>
                        <span className="break-words text-[var(--studio-ink)]">{customReply}</span>
                    </div>
                ) : null}
            </div>
        );
    }
    return (
        <div className="space-y-1.5 pt-2">
            <div className="flex flex-wrap items-center gap-2.5">
                {choices.map((choice) => {
                    const interactive = Boolean(onSelect) && choice.action === "adjust_video_duration";
                    const selected = matchedValues.includes(choice.value);
                    return (
                        <Button
                            key={`${choice.action || "choice"}-${choice.value}`}
                            className={
                                selected
                                    ? "creation-choice-button creation-choice-selected"
                                    : interactive
                                      ? "creation-choice-button"
                                      : "creation-choice-button creation-choice-readonly"
                            }
                            disabled={!interactive}
                            onClick={interactive ? () => onSelect?.(choice) : undefined}
                        >
                            {selected ? <Check className="mr-1 inline size-3.5" /> : null}
                            {actionLabel(choice)}
                        </Button>
                    );
                })}
            </div>
            {customReply ? (
                <div className="border-l border-[var(--studio-line)] pl-3 text-xs leading-5 text-[var(--studio-muted)]">
                    <span className="text-[var(--studio-faint)]">{translate("chat.choiceCustomReplyLabel")}：</span>
                    <span className="break-words text-[var(--studio-ink)]">{customReply}</span>
                </div>
            ) : null}
        </div>
    );
}

function MessageCopyButton({ onClick, side, placement = "edge" }: { onClick: () => void; side: "left" | "right"; placement?: "inside" | "edge" | "inline" }) {
    const translate = useTranslation();
    const positionStyle: CSSProperties | undefined =
        placement === "inline"
            ? undefined
            : placement === "inside"
              ? side === "left"
                  ? { top: 8, left: 8 }
                  : { top: 8, right: 8 }
              : side === "left"
                ? { top: 0, left: 8, transform: "translateY(-50%)" }
                : { top: 0, right: 8, transform: "translateY(-50%)" };
    const className =
        placement === "inline"
            ? "!relative !mt-1 !h-8 !w-8 !min-w-0 !shrink-0 !self-start !rounded-full !border !border-[var(--studio-line)] !bg-[var(--studio-panel-solid)] !p-0 !text-[var(--studio-muted)] opacity-0 pointer-events-none shadow-sm transition group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto hover:!border-[var(--studio-primary-line)] hover:!text-[var(--studio-ink)]"
            : "!absolute z-10 !h-8 !w-8 !min-w-0 !rounded-full !border !border-[var(--studio-line)] !bg-[var(--studio-panel-solid)] !p-0 !text-[var(--studio-muted)] opacity-0 pointer-events-none shadow-sm transition group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto hover:!border-[var(--studio-primary-line)] hover:!text-[var(--studio-ink)]";
    return (
        <Tooltip title={translate("generation.copyMessage")}>
            <Button size="small" type="text" aria-label={translate("generation.copyMessage")} style={positionStyle} className={className} icon={<Copy className="size-3.5" />} onClick={onClick} />
        </Tooltip>
    );
}
