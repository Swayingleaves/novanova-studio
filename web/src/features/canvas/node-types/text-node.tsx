"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, useState, useRef, useEffect, useCallback, useMemo, type ComponentProps, type MouseEvent as ReactMouseEvent } from "react";
import { NodeResizer, type NodeProps, type Node } from "@xyflow/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CanvasTheme } from "@/shared/lib/canvas-theme";
import type { CanvasTextNode } from "../types";
import { useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeTitle, NodeError, NodeHoverSurface, NodeLoading } from "./shared";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";

type MarkdownComponents = NonNullable<ComponentProps<typeof ReactMarkdown>["components"]>;

/**
 * 预处理画布文本节点的 Markdown：
 * 统一换行符，并在非代码块、非表格行保留单行换行，兼容普通多行文本与标准 Markdown 文档。
 */
function prepareTextNodeMarkdown(text: string): string {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    return lines
        .map((line, index) => {
            const trimmed = line.trim();
            if (/^(`{3,}|~{3,})/.test(trimmed)) {
                inFence = !inFence;
                return line;
            }
            if (inFence || !trimmed || index === lines.length - 1) return line;
            const nextTrimmed = lines[index + 1]?.trim() ?? "";
            if (!nextTrimmed || trimmed.startsWith("|") || nextTrimmed.startsWith("|")) return line;
            return `${line}  `;
        })
        .join("\n");
}

function createTextNodeMarkdownComponents(theme: CanvasTheme): MarkdownComponents {
    const codeBg = theme.toolbar.itemHover;
    const borderColor = theme.node.stroke;
    return {
        a: ({ href, children }) => (
            <a
                href={href}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => event.stopPropagation()}
                className="underline underline-offset-2"
                style={{ color: theme.node.activeStroke }}
            >
                {children}
            </a>
        ),
        blockquote: ({ children }) => (
            <blockquote
                className="my-[0.5em] border-l-[3px] py-[0.1em] pl-[0.75em]"
                style={{ borderColor, color: theme.node.muted }}
            >
                {children}
            </blockquote>
        ),
        code: ({ className, children, ...props }) => (
            <code
                className={`rounded px-[0.3em] py-[0.1em] font-mono text-[0.88em] ${className ?? ""}`}
                style={{ background: codeBg }}
                {...props}
            >
                {children}
            </code>
        ),
        h1: ({ children }) => <h1 className="mb-[0.45em] mt-[0.75em] text-[1.35em] font-bold leading-[1.35]">{children}</h1>,
        h2: ({ children }) => <h2 className="mb-[0.4em] mt-[0.7em] text-[1.18em] font-bold leading-[1.4]">{children}</h2>,
        h3: ({ children }) => <h3 className="mb-[0.35em] mt-[0.6em] text-[1.06em] font-semibold leading-[1.45]">{children}</h3>,
        h4: ({ children }) => <h4 className="mb-[0.3em] mt-[0.5em] text-[1em] font-semibold leading-[1.45]">{children}</h4>,
        hr: () => <hr className="my-[0.7em] border-0 border-t" style={{ borderColor }} />,
        img: ({ src, alt }) => <img src={src} alt={alt ?? ""} className="my-[0.5em] max-w-full rounded-lg" />,
        input: ({ type, checked, disabled: _disabled, ...props }) =>
            type === "checkbox" ? (
                <input
                    type="checkbox"
                    checked={Boolean(checked)}
                    readOnly
                    tabIndex={-1}
                    className="pointer-events-none mr-[0.45em] inline-block size-[0.85em] align-middle"
                    style={{ accentColor: theme.node.activeStroke }}
                    {...props}
                />
            ) : (
                <input type={type} disabled={_disabled} {...props} />
            ),
        li: ({ className, children }) => (
            <li className={`my-[0.2em] ${className?.includes("task-list-item") ? "list-none" : "pl-[0.15em]"}`}>{children}</li>
        ),
        ol: ({ children }) => <ol className="my-[0.4em] list-decimal pl-[1.4em]">{children}</ol>,
        p: ({ children }) => <p className="my-[0.4em]">{children}</p>,
        pre: ({ children }) => (
            <pre
                className="my-[0.55em] overflow-x-auto rounded-xl border p-[0.7em] text-[0.86em] leading-[1.5] [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-inherit"
                style={{ borderColor, background: codeBg }}
            >
                {children}
            </pre>
        ),
        strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
        table: ({ children }) => (
            <div className="my-[0.55em] overflow-x-auto">
                <table className="w-full border-collapse text-left text-[0.84em] leading-[1.45]">{children}</table>
            </div>
        ),
        td: ({ children }) => (
            <td className="border px-[0.55em] py-[0.35em] align-top" style={{ borderColor }}>
                {children}
            </td>
        ),
        th: ({ children }) => (
            <th className="whitespace-nowrap border px-[0.55em] py-[0.35em] align-top font-semibold" style={{ borderColor, background: codeBg }}>
                {children}
            </th>
        ),
        ul: ({ className, children }) => (
            <ul className={`my-[0.4em] ${className?.includes("contains-task-list") ? "list-none pl-0" : "list-disc pl-[1.4em]"}`}>{children}</ul>
        ),
    };
}

export const TextNodeMarkdown = memo(function TextNodeMarkdown({ content, theme }: { content: string; theme: CanvasTheme }) {
    const markdown = useMemo(() => prepareTextNodeMarkdown(content), [content]);
    const components = useMemo(() => createTextNodeMarkdownComponents(theme), [theme]);
    return (
        <div className="min-w-0 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                {markdown}
            </ReactMarkdown>
        </div>
    );
});

export const TextNode = memo(function TextNode({ data, selected }: NodeProps<Node<CanvasTextNode>>) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const theme = useCanvasTheme();
    const [editing, setEditing] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
    const fontSize = Math.max(data.content.fontSize, 20);
    const borderColor = selected ? theme.node.activeStroke : theme.node.stroke;
    const [localContent, setLocalContent] = useState(data.content.text);
    // 生成中且还没有内容时显示加载态（文本增量会陆续写入，有内容后直接展示进度文本）
    const isLoading = data.execution.phase === "running" && !localContent;
    // 生成失败且没有内容时展示失败原因，避免留下一个看不出状态的空白节点
    const showsError = data.execution.phase === "failed" && !localContent;

    // Sync external content changes (when not editing)
    useEffect(() => {
        if (!editing) setLocalContent(data.content.text);
    }, [data.content.text, editing]);

    // 点击节点正文直接进入编辑：正文只在节点内修改，不与下方 AI 对话框同步
    const handleContentClick = useCallback(
        (event: ReactMouseEvent<HTMLDivElement>) => {
            const origin = pointerDownRef.current;
            pointerDownRef.current = null;
            // 拖动节点结束后浏览器仍会派发 click，按位移阈值排除，避免拖拽后误进入编辑
            if (origin && (Math.abs(event.clientX - origin.x) > 4 || Math.abs(event.clientY - origin.y) > 4)) return;
            event.preventDefault();
            event.stopPropagation();
            actions.onEditText(data);
            setEditing(true);
        },
        [actions, data],
    );

    useEffect(() => {
        if (editing) {
            const ta = textareaRef.current;
            ta?.focus();
            ta?.setSelectionRange(ta.value.length, ta.value.length);
        }
    }, [editing]);

    const textEditRequestVersion = useCanvasUiStore((state) => (state.textEditRequest?.nodeId === data.id ? state.textEditRequest.version : 0));

    useEffect(() => {
        if (!textEditRequestVersion) return;
        setEditing(true);
    }, [textEditRequestVersion]);

    // Click outside to stop editing
    useEffect(() => {
        if (!editing) return;
        const handlePointerDown = (e: PointerEvent) => {
            if (e.target instanceof Node && textareaRef.current?.contains(e.target)) return;
            setEditing(false);
        };
        window.addEventListener("pointerdown", handlePointerDown, true);
        return () => window.removeEventListener("pointerdown", handlePointerDown, true);
    }, [editing]);

    const textStyle = {
        fontSize: `${fontSize}px`,
        lineHeight: `${Math.round(fontSize * 1.65)}px`,
        color: theme.node.text,
    };

    return (
        <>
            <NodeResizer
                minWidth={220}
                minHeight={80}
                isVisible={selected}
                lineStyle={{ borderColor: theme.node.activeStroke }}
                handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }}
                onResizeEnd={(_, params) => {
                    actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y });
                }}
            />
            <NodeHoverSurface
                nodeId={data.id}
                className="relative flex select-none flex-col rounded-3xl border-2"
                style={{
                    width: "100%",
                    height: "100%",
                    background: theme.node.panel,
                    borderColor,
                    boxShadow: selected ? `0 0 0 1px ${theme.node.activeStroke}55` : undefined,
                }}
            >
                <CanvasNodeTitle nodeId={data.id} title={data.title} defaultTitle={translate("canvas.text_dd8186")} onTitleChange={actions.onTitleChange} />
                {editing ? (
                    <textarea
                        ref={textareaRef}
                        className="nodrag nopan nowheel h-full w-full resize-none overflow-y-auto whitespace-pre-wrap break-words border-none bg-transparent p-4 outline-none"
                        style={textStyle}
                        value={localContent}
                        onChange={(e) => {
                            const nextContent = e.target.value;
                            setLocalContent(nextContent);
                            actions.onContentChange?.(data.id, nextContent);
                        }}
                        onBlur={() => setEditing(false)}
                        onKeyDown={(e) => {
                            if (e.key === "Escape") setEditing(false);
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                    />
                ) : (
                    <div
                        className="flex h-full min-h-0 w-full flex-col overflow-hidden"
                        onPointerDown={(e) => {
                            pointerDownRef.current = { x: e.clientX, y: e.clientY };
                        }}
                        // 生成中不进入编辑态：否则内容回填会因编辑态被跳过，节点又会显示为空
                        onClick={isLoading ? undefined : handleContentClick}
                        onWheel={(e) => e.stopPropagation()}
                    >
                        {isLoading ? (
                            <NodeLoading />
                        ) : showsError ? (
                            <NodeError node={data} />
                        ) : (
                            <div className="h-full w-full cursor-text overflow-y-auto break-words p-4" style={textStyle}>
                                {localContent ? (
                                    <TextNodeMarkdown content={localContent} theme={theme} />
                                ) : (
                                    <span style={{ color: theme.node.placeholder }}>{translate("canvas.clickToEditText")}</span>
                                )}
                            </div>
                        )}
                    </div>
                )}
                <CanvasConnectionHandles />
            </NodeHoverSurface>
        </>
    );
});
