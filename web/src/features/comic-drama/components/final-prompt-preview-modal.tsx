"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Input, Modal, Popover, Select, Tag } from "antd";
import { Copy, GitCompare, History, Pencil, RotateCcw, Save, Sparkles } from "lucide-react";

import { useCopyText } from "@/shared/hooks/use-copy-text";
import {
    fullPromptWithBody,
    parseReferenceEntries,
    readPromptBody,
    validatePromptTimelineDuration,
} from "../lib/prompt-references";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaPromptVersion, ComicDramaShot } from "../types";
import { PromptReferenceInstructions } from "./prompt-reference-instructions";

const QUICK_REFINE_TAGS = [
    "强化电影光影",
    "运镜更平滑",
    "突出人物微表情",
    "精简动作防穿帮",
];

type FinalPromptPreviewModalProps = {
    open: boolean;
    shot: ComicDramaShot | null;
    promptVersion?: ComicDramaPromptVersion | null;
    /** 外部尚未保存的草稿文本（例如右侧镜头精调里正在编辑的内容）。 */
    overrideText?: string;
    /** 若传入则在模态框内保存编辑时直接回写外部草稿，否则调用 store.savePrompt 落库。 */
    onApplyDraft?: (nextText: string) => void;
    /** 可选：允许在放大弹窗内触发 AI 重新合成或带指令精修。 */
    onComposePrompt?: (shot: ComicDramaShot, options?: { instruction?: string; mode?: "regenerate" | "refine" }) => void;
    composingPrompt?: boolean;
    /** 打开时直接进入编辑态（用于“修改最终提示词”引导）。 */
    defaultEditing?: boolean;
    /** 保存手动编辑时同步刷新当前最新参考图片快照。 */
    syncReferencesOnSave?: boolean;
    /** 顶部参考图片变化或过期提示文案。 */
    referenceChangedHint?: string;
    /** 可选：资产缩略图映射，用于图文参考条与正文 @图片N 悬浮预览。 */
    assetImageByVersionId?: Map<string, string>;
    /** 可选：当前镜头分镜首帧图 URL。 */
    storyboardImageUrl?: string;
    /** 只读模式（如视频生成确认弹窗内仅查看与复制）。 */
    readOnly?: boolean;
    onClose: () => void;
};

/** 简易行级 Diff（对比旧版与当前采用版）。 */
function buildLineDiff(oldText: string, newText: string): Array<{ type: "same" | "add" | "remove"; line: string }> {
    const oldLines = oldText.split("\n");
    const newLines = newText.split("\n");
    const result: Array<{ type: "same" | "add" | "remove"; line: string }> = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i++) {
        const a = oldLines[i];
        const b = newLines[i];
        if (a === b) {
            if (a !== undefined) result.push({ type: "same", line: a });
        } else {
            if (a !== undefined) result.push({ type: "remove", line: a });
            if (b !== undefined) result.push({ type: "add", line: b });
        }
    }
    return result;
}

/** 漫剧最终视频提示词放大查看 / 历史版本对比回滚 / @图片N 悬浮 / 带指令精修弹窗。 */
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
    assetImageByVersionId,
    storyboardImageUrl,
    readOnly = false,
    onClose,
}: FinalPromptPreviewModalProps) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const savePrompt = useComicDramaStore((state) => state.savePrompt);
    const allPromptVersions = useComicDramaStore((state) => state.workspace?.promptVersions || []);

    const shotVersions = useMemo(() => {
        if (!shot) return [];
        return allPromptVersions
            .filter((item) => item.shotId === shot.id)
            .sort((a, b) => b.versionNumber - a.versionNumber);
    }, [allPromptVersions, shot]);

    const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
    const [showDiff, setShowDiff] = useState(false);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState("");
    const [saving, setSaving] = useState(false);
    const [refineOpen, setRefineOpen] = useState(false);
    const [refineInstruction, setRefineInstruction] = useState("");

    const activeVersion = useMemo(() => {
        if (selectedVersionId) {
            return shotVersions.find((v) => v.id === selectedVersionId) || promptVersion || null;
        }
        return promptVersion || shotVersions[0] || null;
    }, [selectedVersionId, shotVersions, promptVersion]);

    const isViewingHistory = Boolean(promptVersion && activeVersion && activeVersion.id !== promptVersion.id);
    const initialBody = !isViewingHistory && overrideText !== undefined
        ? overrideText
        : readPromptBody(activeVersion);

    useEffect(() => {
        if (!open) return;
        setSelectedVersionId(promptVersion?.id || null);
        setShowDiff(false);
        setRefineOpen(false);
        setRefineInstruction("");
        setDraft(overrideText !== undefined ? overrideText : readPromptBody(promptVersion));
        setEditing(!readOnly && defaultEditing);
    }, [open, promptVersion, overrideText, readOnly, defaultEditing]);

    useEffect(() => {
        if (!open) return;
        setDraft(initialBody);
    }, [initialBody, open]);

    if (!shot) return null;

    const fullText = fullPromptWithBody(draft, activeVersion);
    const durationWarning = validatePromptTimelineDuration(draft, shot.durationSeconds);
    const refEntries = parseReferenceEntries(activeVersion);
    const refByNum = new Map(refEntries.map((entry) => [entry.imageNumber, entry]));
    const currentAdoptedBody = readPromptBody(promptVersion);
    const diffRows = showDiff && isViewingHistory ? buildLineDiff(readPromptBody(activeVersion), currentAdoptedBody) : [];

    const handleSave = async () => {
        const trimmed = draft.trim();
        if (!trimmed) {
            message.warning("提示词内容不能为空");
            return;
        }
        if (onApplyDraft && !isViewingHistory) {
            onApplyDraft(trimmed);
            setEditing(false);
            message.success("已同步到当前镜头提示词，点击「保存修改」落库");
            return;
        }
        setSaving(true);
        try {
            await savePrompt(shot.id, trimmed, undefined, activeVersion?.id, syncReferencesOnSave);
            message.success(
                isViewingHistory
                    ? `已恢复 v${activeVersion?.versionNumber} 并采用为最新版本`
                    : `镜头 #${shot.shotNumber} 最终提示词已保存并采用`,
            );
            setEditing(false);
            setSelectedVersionId(null);
            if (defaultEditing) onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存提示词失败");
        } finally {
            setSaving(false);
        }
    };

    const handleRestoreHistory = async () => {
        if (!activeVersion) return;
        const body = readPromptBody(activeVersion).trim();
        if (!body) return;
        setSaving(true);
        try {
            await savePrompt(shot.id, body, undefined, activeVersion.id, syncReferencesOnSave);
            message.success(`已恢复 v${activeVersion.versionNumber} 并采用为最新版本`);
            setSelectedVersionId(null);
            setShowDiff(false);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "恢复版本失败");
        } finally {
            setSaving(false);
        }
    };

    const renderHighlightedText = (text: string) => {
        if (!text.trim()) return "暂未生成最终提示词";
        const parts = text.split(/(@图片\d+)/g);
        return parts.map((part, idx) => {
            const match = /^@图片(\d+)$/.exec(part);
            if (!match) return <Fragment key={idx}>{part}</Fragment>;
            const entry = refByNum.get(Number(match[1]));
            if (!entry) {
                return (
                    <span key={idx} className="rounded bg-[var(--studio-primary-soft)] px-1 font-mono text-[12px] text-[var(--studio-action)]">
                        {part}
                    </span>
                );
            }
            const liveUrl = entry.assetType === "storyboard"
                ? storyboardImageUrl
                : assetImageByVersionId?.get(entry.sourceId);
            const imgUrl = liveUrl || entry.url || "";
            return (
                <Popover
                    key={idx}
                    trigger="hover"
                    content={
                        <div className="flex max-w-[200px] items-center gap-2">
                            {imgUrl ? (
                                <img src={imgUrl} alt={entry.name} className="size-12 rounded object-cover" />
                            ) : null}
                            <div className="min-w-0 text-xs">
                                <div className="font-medium text-[var(--studio-ink)]">{part} · {entry.name}</div>
                                <div className="text-[11px] text-[var(--studio-muted)]">{entry.purpose}</div>
                            </div>
                        </div>
                    }
                >
                    <span className="cursor-pointer rounded bg-[var(--studio-primary-soft)] px-1 font-mono text-[12px] font-medium text-[var(--studio-action)]">
                        {part}
                    </span>
                </Popover>
            );
        });
    };

    return (
        <Modal
            title={
                <div className="flex flex-wrap items-center gap-2 pr-6">
                    <span className="font-mono text-sm font-semibold text-[var(--studio-action)]">
                        #{String(shot.shotNumber).padStart(2, "0")}
                    </span>
                    <span>最终视频提示词</span>
                    {shotVersions.length > 0 ? (
                        <Select
                            size="small"
                            className="min-w-[190px]"
                            value={activeVersion?.id}
                            onChange={(val) => {
                                setSelectedVersionId(val);
                                setShowDiff(false);
                                setEditing(false);
                            }}
                            options={shotVersions.map((ver) => ({
                                value: ver.id,
                                label: `v${ver.versionNumber} · ${ver.sourceType === "manual" ? "手动" : "AI"}${
                                    ver.id === promptVersion?.id ? "（当前采用）" : ""
                                }`,
                            }))}
                        />
                    ) : null}
                    {isViewingHistory ? (
                        <Tag color="gold" className="m-0! text-[11px]">
                            <History className="mr-1 inline size-3" />
                            历史版本
                        </Tag>
                    ) : null}
                </div>
            }
            open={open}
            onCancel={onClose}
            width={820}
            mask={{ closable: true }}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            icon={<Copy className="size-3.5" />}
                            disabled={!fullText.trim()}
                            onClick={() => copyText(fullText, "已复制完整最终提示词")}
                        >
                            复制全文
                        </Button>
                        {isViewingHistory ? (
                            <>
                                <Button
                                    icon={<GitCompare className="size-3.5" />}
                                    onClick={() => setShowDiff((cur) => !cur)}
                                >
                                    {showDiff ? "隐藏对比" : "对比当前版"}
                                </Button>
                                {!readOnly ? (
                                    <Button
                                        type="primary"
                                        icon={<RotateCcw className="size-3.5" />}
                                        loading={saving}
                                        onClick={() => void handleRestoreHistory()}
                                    >
                                        恢复并采用此版
                                    </Button>
                                ) : null}
                            </>
                        ) : null}
                        {!readOnly && onComposePrompt && !isViewingHistory ? (
                            <>
                                <Button
                                    icon={<Sparkles className="size-3.5" />}
                                    loading={composingPrompt}
                                    onClick={() => {
                                        if (promptVersion) {
                                            setRefineOpen((cur) => !cur);
                                        } else {
                                            onClose();
                                            onComposePrompt(shot, { mode: "regenerate" });
                                        }
                                    }}
                                >
                                    {promptVersion ? "AI 精修/重写" : "AI 合成"}
                                </Button>
                            </>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[var(--studio-muted)]">{draft.length} 字</span>
                        {!readOnly && !isViewingHistory ? (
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
                {durationWarning ? (
                    <Alert type="warning" showIcon title={durationWarning} />
                ) : null}

                {refineOpen && onComposePrompt && !readOnly && !isViewingHistory ? (
                    <div className="space-y-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                        <div className="text-xs font-medium text-[var(--studio-ink)]">
                            导演微调指令（可选，留空则按当前设定整体重写）
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {QUICK_REFINE_TAGS.map((tag) => (
                                <button
                                    key={tag}
                                    type="button"
                                    onClick={() => setRefineInstruction((cur) => cur.trim() ? `${cur.trim()}，${tag}` : tag)}
                                    className="cursor-pointer rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-2.5 py-0.5 text-[11px]! text-[var(--studio-text)]! hover:border-[var(--studio-action)] hover:text-[var(--studio-action)]!"
                                >
                                    + {tag}
                                </button>
                            ))}
                        </div>
                        <Input.TextArea
                            rows={2}
                            value={refineInstruction}
                            onChange={(e) => setRefineInstruction(e.target.value)}
                            placeholder="例如：镜头推进再慢一点，加强霓虹雨夜冷暖反差，人物表情更克制…"
                        />
                        <div className="flex justify-end gap-2">
                            <Button size="small" onClick={() => setRefineOpen(false)}>收起</Button>
                            <Button
                                size="small"
                                onClick={() => {
                                    onClose();
                                    onComposePrompt(shot, { instruction: refineInstruction.trim() || undefined, mode: "regenerate" });
                                }}
                            >
                                整体重写
                            </Button>
                            <Button
                                size="small"
                                type="primary"
                                icon={<Sparkles className="size-3" />}
                                onClick={() => {
                                    onClose();
                                    onComposePrompt(shot, { instruction: refineInstruction.trim() || undefined, mode: "refine" });
                                }}
                            >
                                定向精修
                            </Button>
                        </div>
                    </div>
                ) : null}

                {showDiff && isViewingHistory ? (
                    <div className="max-h-[55vh] overflow-y-auto rounded-xl border border-[var(--studio-line)] bg-[var(--studio-page)] p-3 font-mono text-xs leading-6">
                        <div className="mb-2 text-[11px] text-[var(--studio-muted)]">
                            左侧红色：v{activeVersion?.versionNumber} 旧版 · 绿色：v{promptVersion?.versionNumber} 当前采用版
                        </div>
                        {diffRows.map((row, index) => (
                            <div
                                key={index}
                                className={`whitespace-pre-wrap break-words px-2 ${
                                    row.type === "remove"
                                        ? "bg-[color-mix(in_srgb,var(--studio-danger)_14%,transparent)] text-[var(--studio-danger)]"
                                        : row.type === "add"
                                            ? "bg-[color-mix(in_srgb,var(--studio-success)_14%,transparent)] text-[var(--studio-success)]"
                                            : "text-[var(--studio-ink)]"
                                }`}
                            >
                                {row.type === "remove" ? "- " : row.type === "add" ? "+ " : "  "}
                                {row.line || " "}
                            </div>
                        ))}
                    </div>
                ) : editing ? (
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
                        {renderHighlightedText(draft)}
                    </div>
                )}
                <PromptReferenceInstructions
                    version={activeVersion}
                    assetImageByVersionId={assetImageByVersionId}
                    storyboardImageUrl={storyboardImageUrl}
                />
            </div>
        </Modal>
    );
}
