"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import {
    Bold,
    Download,
    FileText,
    Heading,
    Italic,
    List,
    Minus,
    Plus,
    Redo2,
    Strikethrough,
    Undo2,
    X,
} from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import type { CanvasScriptContent, CanvasScriptNode, CanvasScriptSection } from "../types";
import { useCanvasTheme } from "./canvas-theme-provider";

type CanvasScriptEditorModalProps = {
    node: CanvasScriptNode | null;
    open: boolean;
    onClose: () => void;
    onUpdate: (nodeId: string, patch: Partial<CanvasScriptContent>) => void;
    onDownload: (node: CanvasScriptNode) => void;
};

type OutlineHeading = {
    id: string;
    level: number;
    text: string;
    index: number;
};

const scriptEditorExtensions: Extensions = [
    StarterKit.configure({ link: { openOnClick: false, protocols: ["https", "http", "mailto"] } }),
    TableKit,
    Markdown.configure({ markedOptions: { gfm: true } }),
];

/** 从 Markdown 文本中提取子标题大纲，供左侧悬浮导航点击定位。 */
function extractHeadings(markdown: string): OutlineHeading[] {
    const headings: OutlineHeading[] = [];
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    let index = 0;
    for (const line of lines) {
        const trimmed = line.trim();
        if (/^(`{3,}|~{3,})/.test(trimmed)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) continue;
        const mdMatch = /^(#{1,3})\s+(.+?)\s*$/.exec(trimmed);
        if (mdMatch) {
            const text = mdMatch[2].replace(/\*\*/g, "").trim();
            if (text) headings.push({ id: `h-${index}`, level: mdMatch[1].length, text, index });
            index += 1;
        }
    }
    return headings;
}

/** 合并所有章节为完整 Markdown 原文。 */
function mergeSectionsMarkdown(sections: CanvasScriptSection[]): string {
    return sections.map((sec) => sec.content.trim()).filter(Boolean).join("\n\n---\n\n");
}

/** 剧本节点全屏富文本/Markdown 编辑器弹窗（含顶部格式工具栏与左侧悬浮大纲目录）。 */
export function CanvasScriptEditorModal({
    node,
    open,
    onClose,
    onUpdate,
    onDownload,
}: CanvasScriptEditorModalProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const sections = node?.content.sections ?? [];
    const [activeSectionId, setActiveSectionId] = useState<string>("");
    const [zoomPercent, setZoomPercent] = useState(100);
    const [headings, setHeadings] = useState<OutlineHeading[]>([]);
    const editorContainerRef = useRef<HTMLDivElement>(null);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestNodeRef = useRef<CanvasScriptNode | null>(node);
    const activeSectionIdRef = useRef<string>("");
    const syncingContentRef = useRef(false);

    latestNodeRef.current = node;
    activeSectionIdRef.current = activeSectionId;

    const activeSection = useMemo(() => {
        if (!sections.length) return null;
        return sections.find((sec) => sec.id === activeSectionId) || sections[0];
    }, [activeSectionId, sections]);

    const persistMarkdown = useCallback(
        (markdown: string, targetSectionId?: string) => {
            const currentNode = latestNodeRef.current;
            if (!currentNode) return;
            const currentSections = currentNode.content.sections || [];
            const secId = targetSectionId || activeSectionIdRef.current || currentSections[0]?.id;
            if (!secId) {
                onUpdate(currentNode.id, { markdown });
                return;
            }
            const nextSections = currentSections.map((sec) =>
                sec.id === secId ? { ...sec, content: markdown } : sec,
            );
            const nextFullMarkdown = mergeSectionsMarkdown(nextSections);
            onUpdate(currentNode.id, {
                sections: nextSections,
                markdown: nextFullMarkdown,
                activeSectionId: secId,
            });
        },
        [onUpdate],
    );

    const editor = useEditor({
        extensions: scriptEditorExtensions,
        content: "",
        immediatelyRender: false,
        shouldRerenderOnTransaction: true,
        editorProps: {
            attributes: {
                class: "tiptap-script-editor focus:outline-none min-h-[70vh] leading-relaxed",
            },
        },
        onUpdate: ({ editor: currentEditor }) => {
            if (syncingContentRef.current) return;
            const md = currentEditor.getMarkdown();
            setHeadings(extractHeadings(md));
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            saveTimerRef.current = setTimeout(() => {
                persistMarkdown(md);
            }, 300);
        },
    });

    const flushPendingSave = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        if (!editor || !latestNodeRef.current) return;
        persistMarkdown(editor.getMarkdown());
    }, [editor, persistMarkdown]);

    // 打开时定位到节点当前激活章节
    useEffect(() => {
        if (!open || !node) return;
        const initialId = node.content.activeSectionId || node.content.sections?.[0]?.id || "";
        setActiveSectionId(initialId);
    }, [open, node?.id]);

    // 切换章节时向编辑器载入对应 Markdown
    useEffect(() => {
        if (!open || !editor || !activeSection) return;
        syncingContentRef.current = true;
        try {
            const content = activeSection.content || "";
            editor.commands.setContent(content, { emitUpdate: false, contentType: "markdown" });
            setHeadings(extractHeadings(content));
        } finally {
            syncingContentRef.current = false;
        }
    }, [open, editor, activeSection?.id]);

    // 清理防抖定时器 & ESC 关闭
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                flushPendingSave();
                onClose();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
        };
    }, [open, flushPendingSave, onClose]);

    const handleSwitchSection = (nextSectionId: string) => {
        if (nextSectionId === activeSection?.id) return;
        flushPendingSave();
        setActiveSectionId(nextSectionId);
    };

    const scrollToHeading = (heading: OutlineHeading) => {
        const container = editorContainerRef.current;
        if (!container) return;
        const nodes = container.querySelectorAll("h1, h2, h3");
        const target = nodes.item(heading.index) as HTMLElement | null;
        if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    };

    const cycleHeading = () => {
        if (!editor) return;
        if (editor.isActive("heading", { level: 1 })) editor.chain().focus().toggleHeading({ level: 2 }).run();
        else if (editor.isActive("heading", { level: 2 })) editor.chain().focus().toggleHeading({ level: 3 }).run();
        else if (editor.isActive("heading", { level: 3 })) editor.chain().focus().setParagraph().run();
        else editor.chain().focus().toggleHeading({ level: 1 }).run();
    };

    if (!open || !node) return null;

    const toolbarBtnClass = "inline-flex size-7 items-center justify-center rounded-md transition hover:opacity-80 disabled:opacity-35";

    const modalContent = (
        <div
            className="fixed inset-0 z-[1100] flex flex-col"
            style={{ background: theme.canvas.background, color: theme.node.text }}
        >
            {/* 顶部工具栏 */}
            <div
                className="flex h-12 shrink-0 items-center justify-between border-b px-4"
                style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}
            >
                <div className="flex min-w-0 items-center gap-2 text-xs font-medium">
                    <FileText className="size-4 shrink-0" style={{ color: theme.node.activeStroke }} />
                    <span className="truncate">
                        {translate("canvas.scriptNode")} - {node.title || translate("canvas.scriptNode")}
                    </span>
                </div>

                {/* 中央格式工具栏 */}
                <div className="flex items-center gap-1 text-xs">
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{ color: theme.node.text }}
                        disabled={!editor?.can().undo()}
                        onClick={() => editor?.chain().focus().undo().run()}
                        title={translate("canvas.undo")}
                    >
                        <Undo2 className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{ color: theme.node.text }}
                        disabled={!editor?.can().redo()}
                        onClick={() => editor?.chain().focus().redo().run()}
                        title={translate("canvas.redo")}
                    >
                        <Redo2 className="size-3.5" />
                    </button>
                    <div className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{ color: theme.node.text }}
                        onClick={() => setZoomPercent((prev) => Math.max(75, prev - 10))}
                    >
                        <Minus className="size-3.5" />
                    </button>
                    <span className="min-w-10 text-center text-[11px] tabular-nums" style={{ color: theme.node.muted }}>
                        {zoomPercent}%
                    </span>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{ color: theme.node.text }}
                        onClick={() => setZoomPercent((prev) => Math.min(150, prev + 10))}
                    >
                        <Plus className="size-3.5" />
                    </button>
                    <div className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{
                            color: editor?.isActive("heading") ? theme.node.activeStroke : theme.node.text,
                            background: editor?.isActive("heading") ? theme.toolbar.itemHover : "transparent",
                        }}
                        onClick={cycleHeading}
                        title={translate("canvas.scriptHeading")}
                    >
                        <Heading className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{
                            color: editor?.isActive("bulletList") ? theme.node.activeStroke : theme.node.text,
                            background: editor?.isActive("bulletList") ? theme.toolbar.itemHover : "transparent",
                        }}
                        onClick={() => editor?.chain().focus().toggleBulletList().run()}
                        title={translate("canvas.scriptBulletList")}
                    >
                        <List className="size-3.5" />
                    </button>
                    <div className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{
                            color: editor?.isActive("bold") ? theme.node.activeStroke : theme.node.text,
                            background: editor?.isActive("bold") ? theme.toolbar.itemHover : "transparent",
                        }}
                        onClick={() => editor?.chain().focus().toggleBold().run()}
                        title={translate("canvas.scriptBold")}
                    >
                        <Bold className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{
                            color: editor?.isActive("italic") ? theme.node.activeStroke : theme.node.text,
                            background: editor?.isActive("italic") ? theme.toolbar.itemHover : "transparent",
                        }}
                        onClick={() => editor?.chain().focus().toggleItalic().run()}
                        title={translate("canvas.scriptItalic")}
                    >
                        <Italic className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{
                            color: editor?.isActive("strike") ? theme.node.activeStroke : theme.node.text,
                            background: editor?.isActive("strike") ? theme.toolbar.itemHover : "transparent",
                        }}
                        onClick={() => editor?.chain().focus().toggleStrike().run()}
                        title={translate("canvas.scriptStrike")}
                    >
                        <Strikethrough className="size-3.5" />
                    </button>
                </div>

                {/* 右侧下载与关闭 */}
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs! transition hover:opacity-85"
                        style={{ color: theme.node.text, background: theme.toolbar.itemHover }}
                        onClick={() => {
                            flushPendingSave();
                            onDownload(latestNodeRef.current || node);
                        }}
                    >
                        <Download className="size-3.5" />
                        <span>{translate("canvas.downloadScript")}</span>
                    </button>
                    <button
                        type="button"
                        className={toolbarBtnClass}
                        style={{ color: theme.node.text }}
                        onClick={() => {
                            flushPendingSave();
                            onClose();
                        }}
                        aria-label={translate("canvas.close")}
                    >
                        <X className="size-4" />
                    </button>
                </div>
            </div>

            {/* 编辑主体：左侧悬浮目录 + 中央文档画布 */}
            <div className="relative flex min-h-0 flex-1 overflow-hidden">
                {/* 左侧悬浮大纲目录 */}
                <div
                    className="thin-scrollbar fixed left-6 top-1/2 z-10 max-h-[70vh] w-[200px] -translate-y-1/2 overflow-y-auto rounded-2xl border p-3 shadow-lg max-lg:hidden"
                    style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}
                >
                    <div className="flex flex-col gap-0.5">
                        {sections.map((section) => {
                            const active = section.id === activeSection?.id;
                            return (
                                <div key={section.id}>
                                    <button
                                        type="button"
                                        className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs! font-semibold transition"
                                        style={{
                                            color: active ? theme.node.activeStroke : theme.node.text,
                                            background: active ? theme.toolbar.itemHover : "transparent",
                                        }}
                                        onClick={() => handleSwitchSection(section.id)}
                                    >
                                        <span className="line-clamp-1">{section.title}</span>
                                    </button>
                                    {active && headings.length > 0 ? (
                                        <div className="mb-1 ml-2 mt-0.5 flex flex-col gap-0.5 border-l pl-2" style={{ borderColor: theme.toolbar.border }}>
                                            {headings.map((heading) => (
                                                <button
                                                    key={heading.id}
                                                    type="button"
                                                    className="w-full rounded px-1.5 py-1 text-left text-[11px]! leading-snug transition hover:opacity-100"
                                                    style={{
                                                        color: theme.node.muted,
                                                        paddingLeft: `${(heading.level - 1) * 8 + 6}px`,
                                                    }}
                                                    onClick={() => scrollToHeading(heading)}
                                                >
                                                    <span className="line-clamp-1">{heading.text}</span>
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* 中央滚动编辑区 */}
                <div className="thin-scrollbar min-w-0 flex-1 overflow-y-auto px-6 py-10">
                    <div
                        ref={editorContainerRef}
                        className="mx-auto w-full max-w-[780px] rounded-xl px-8 py-6 [&_h1]:mb-4 [&_h1]:mt-6 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-3 [&_h2]:mt-5 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_li]:my-1 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2.5 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6"
                        style={{
                            fontSize: `${Math.round((15 * zoomPercent) / 100)}px`,
                            color: theme.node.text,
                        }}
                    >
                        <EditorContent editor={editor} />
                    </div>
                </div>
            </div>
        </div>
    );

    return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
