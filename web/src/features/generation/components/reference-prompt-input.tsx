"use client";

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ComponentRef, type KeyboardEvent } from "react";
import { Popover } from "antd";
import { AudioLines, ImageIcon } from "lucide-react";
import CodeMirror, { Compartment, Decoration, EditorState, EditorView, ExternalChange, StateField, Transaction, WidgetType, minimalSetup, type DecorationSet, type ReactCodeMirrorRef } from "@uiw/react-codemirror";

import { useTranslation } from "@/features/locale/use-translation";
import { readCachedMediaUrl, resolveMediaUrl } from "@/features/storage/services/file-storage";
import { resolveImageUrl } from "@/features/storage/services/image-storage";
import { imageMentionPattern, readImageMentionCommand, type PromptImageReference } from "@/features/generation/lib/image-reference-mentions";

export type ReferencePromptInputHandle = {
    focus: () => void;
    getSelection: () => { start: number; end: number };
    setSelectionRange: (start: number, end: number) => void;
};

type ReferencePromptInputProps = {
    value: string;
    placeholder: string;
    images: PromptImageReference[];
    compact?: boolean;
    expanded?: boolean;
    onChange: (value: string, cursor: number) => void;
    onKeyDown?: (event: KeyboardEvent) => void;
    onPaste: (event: ClipboardEvent) => void;
};

/** 创建引用缩略图：图片直接裁切显示，视频显示首帧并叠加播放标记，音频显示波形图标。 */
function createReferenceThumbnail(reference: PromptImageReference, size: number, onMediaError?: (reference: PromptImageReference) => void) {
    const style = `width:${size}px;height:${size}px`;
    if (reference.kind === "audio") {
        const wrapper = document.createElement("span");
        wrapper.className = "mr-1 inline-grid place-items-center rounded-xs bg-[var(--studio-primary-soft)] text-[var(--studio-action)] align-middle";
        wrapper.style.cssText = style;
        const iconSize = Math.max(12, Math.round(size * 0.65));
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", String(iconSize));
        svg.setAttribute("height", String(iconSize));
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        for (const d of ["M2 10v3", "M6 6v11", "M10 3v18", "M14 8v7", "M18 5v13", "M22 10v3"]) {
            const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
            path.setAttribute("d", d);
            svg.appendChild(path);
        }
        wrapper.appendChild(svg);
        return wrapper;
    }
    if (reference.kind === "video") {
        const wrapper = document.createElement("span");
        wrapper.className = "relative mr-1 inline-block overflow-hidden rounded-xs bg-black/70 align-middle";
        wrapper.style.cssText = style;
        if (reference.previewUrl) {
            const frame = document.createElement("video");
            frame.src = reference.previewUrl;
            frame.muted = true;
            frame.playsInline = true;
            frame.preload = "metadata";
            frame.className = "block size-full object-cover";
            frame.onerror = () => onMediaError?.(reference);
            wrapper.appendChild(frame);
        }
        const marker = document.createElement("span");
        marker.className = "pointer-events-none absolute inset-0 grid place-items-center text-white";
        marker.style.fontSize = `${Math.max(8, Math.round(size * 0.38))}px`;
        marker.textContent = "▶";
        wrapper.appendChild(marker);
        return wrapper;
    }
    if (!reference.previewUrl) {
        const placeholder = document.createElement("span");
        placeholder.className = "mr-1 inline-grid place-items-center rounded-xs bg-[var(--studio-primary-soft)] text-[var(--studio-action)] align-middle";
        placeholder.style.cssText = style;
        const iconSize = Math.max(12, Math.round(size * 0.62));
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", String(iconSize));
        svg.setAttribute("height", String(iconSize));
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        rect.setAttribute("x", "3");
        rect.setAttribute("y", "3");
        rect.setAttribute("width", "18");
        rect.setAttribute("height", "18");
        rect.setAttribute("rx", "2");
        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        circle.setAttribute("cx", "9");
        circle.setAttribute("cy", "9");
        circle.setAttribute("r", "2");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21");
        svg.append(rect, circle, path);
        placeholder.appendChild(svg);
        return placeholder;
    }
    const thumbnail = document.createElement("img");
    thumbnail.src = reference.previewUrl;
    thumbnail.alt = "";
    thumbnail.draggable = false;
    thumbnail.className = "mr-1 inline-block rounded-xs object-cover align-middle";
    thumbnail.style.cssText = style;
    thumbnail.onerror = () => onMediaError?.(reference);
    return thumbnail;
}

/** 用不可拆分的行内缩略图展示素材引用，文档仍然保存可直接提交的纯文本。 */
class ReferenceWidget extends WidgetType {
    constructor(
        private readonly reference: PromptImageReference,
        private readonly onMediaError?: (reference: PromptImageReference) => void,
    ) {
        super();
    }

    eq(other: ReferenceWidget) {
        return this.reference.id === other.reference.id && this.reference.label === other.reference.label && this.reference.previewUrl === other.reference.previewUrl && this.reference.storageKey === other.reference.storageKey && this.reference.kind === other.reference.kind;
    }

    toDOM() {
        const chip = document.createElement("span");
        // 让编号文字与正文共用基线，缩略图只在行内居中，不参与决定文字基线。
        chip.className = "inline-block rounded-sm bg-[var(--studio-surface-hover)] px-1 text-[var(--studio-action)] align-baseline whitespace-nowrap";
        chip.setAttribute("data-reference-id", this.reference.id);
        chip.title = this.reference.name;
        chip.append(createReferenceThumbnail(this.reference, 20, this.onMediaError), document.createTextNode(`@${this.reference.label}`));
        return chip;
    }

    ignoreEvent() {
        return false;
    }
}

/** 为已知素材编号生成装饰与原子范围，交由编辑器统一处理光标、删除和撤销。 */
function referenceMentionExtension(references: PromptImageReference[], onMediaError?: (reference: PromptImageReference) => void) {
    const referencesByLabel = new Map(references.map((reference) => [reference.label, reference]));
    const pattern = imageMentionPattern([...referencesByLabel.keys()]);
    const decorate = (value: string) =>
        Decoration.set(pattern ? Array.from(value.matchAll(pattern), (match) => Decoration.replace({ widget: new ReferenceWidget(referencesByLabel.get(match[1])!, onMediaError) }).range(match.index!, match.index! + match[0].length)) : []);
    const field = StateField.define<DecorationSet>({
        create: (state) => decorate(state.doc.toString()),
        update: (decorations, transaction) => (transaction.docChanged ? decorate(transaction.newDoc.toString()) : decorations),
        provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
    });
    return field;
}

const promptTheme = EditorView.theme({
    "&": { backgroundColor: "transparent", color: "var(--studio-ink)", fontSize: "15px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.75", overflowY: "auto" },
    ".cm-content": { padding: "0", caretColor: "var(--studio-ink)", overflowWrap: "anywhere" },
    // 为行首光标保留空间，避免空内容时被滚动容器裁剪。
    ".cm-line": { padding: "0 2px" },
    ".cm-placeholder": { color: "var(--studio-faint)" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { background: "var(--studio-primary-soft)" },
    ".cm-cursor": { borderLeftColor: "var(--studio-ink)" },
});

const editingExtensions = minimalSetup({ highlightSpecialChars: false, syntaxHighlighting: false });
const externalPromptChanges = EditorState.transactionExtender.of((transaction) => (transaction.annotation(ExternalChange) ? { annotations: Transaction.addToHistory.of(false) } : null));

/** 支持 @ 引用图片、视频与音频的提示词输入框，复用 CodeMirror 的编辑和历史记录能力。 */
export const ReferencePromptInput = forwardRef<ReferencePromptInputHandle, ReferencePromptInputProps>(function ReferencePromptInput({ value, placeholder, images, compact, expanded, onChange, onKeyDown, onPaste }, ref) {
    const translate = useTranslation();
    const editorRef = useRef<ReactCodeMirrorRef>(null);
    const menuRef = useRef<ComponentRef<typeof Popover>>(null);
    const promptLabel = expanded ? "提示词内容" : translate("generation.prompt");
    const previousImagesRef = useRef(images);
    const editingCompartment = useMemo(() => new Compartment(), []);
    const listId = useId();
    const [command, setCommand] = useState<ReturnType<typeof readImageMentionCommand>>(null);
    const [highlightedIndex, setHighlightedIndex] = useState(0);
    const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
    const retriedKeysRef = useRef<Map<string, number>>(new Map());
    const refreshingKeysRef = useRef<Set<string>>(new Set());

    // 优先使用已刷新或缓存的临时签名地址，避免草稿/历史引用恢复后行内 @ 缩略图显示裂图。
    const resolvedImages = useMemo(
        () =>
            images.map((image) => {
                const storageKey = image.storageKey?.trim();
                if (!storageKey || image.kind === "audio") return image;
                const displayUrl = resolvedUrls[storageKey] || readCachedMediaUrl(storageKey) || image.previewUrl;
                return displayUrl === image.previewUrl ? image : { ...image, previewUrl: displayUrl };
            }),
        [images, resolvedUrls],
    );

    const handleMediaError = useCallback((reference: PromptImageReference) => {
        const storageKey = reference.storageKey?.trim();
        if (!storageKey || reference.kind === "audio") return;
        const attempts = retriedKeysRef.current.get(storageKey) ?? 0;
        if (attempts >= 2 || refreshingKeysRef.current.has(storageKey)) return;
        retriedKeysRef.current.set(storageKey, attempts + 1);
        refreshingKeysRef.current.add(storageKey);
        const resolver = reference.kind === "image" ? resolveImageUrl : resolveMediaUrl;
        void resolver(storageKey, reference.previewUrl, true)
            .then((nextUrl) => {
                if (nextUrl) setResolvedUrls((current) => (current[storageKey] === nextUrl ? current : { ...current, [storageKey]: nextUrl }));
            })
            .catch(() => undefined)
            .finally(() => refreshingKeysRef.current.delete(storageKey));
    }, []);

    useEffect(() => {
        let cancelled = false;
        const activeKeys = new Set(images.map((image) => image.storageKey?.trim()).filter((key): key is string => Boolean(key)));
        for (const key of retriedKeysRef.current.keys()) {
            if (!activeKeys.has(key)) retriedKeysRef.current.delete(key);
        }
        for (const image of images) {
            const storageKey = image.storageKey?.trim();
            if (!storageKey || image.kind === "audio" || resolvedUrls[storageKey] || readCachedMediaUrl(storageKey)) continue;
            if (refreshingKeysRef.current.has(storageKey)) continue;
            refreshingKeysRef.current.add(storageKey);
            const resolver = image.kind === "image" ? resolveImageUrl : resolveMediaUrl;
            void resolver(storageKey, image.previewUrl, false)
                .then((nextUrl) => {
                    if (!cancelled && nextUrl) setResolvedUrls((current) => (current[storageKey] === nextUrl ? current : { ...current, [storageKey]: nextUrl }));
                })
                .catch(() => undefined)
                .finally(() => refreshingKeysRef.current.delete(storageKey));
        }
        return () => {
            cancelled = true;
        };
    }, [images, resolvedUrls]);

    const candidates = resolvedImages.filter((image) => !image.disabled && `${image.label} ${image.name}`.toLocaleLowerCase().includes((command?.query ?? "").toLocaleLowerCase()));
    const activeIndex = Math.min(highlightedIndex, Math.max(0, candidates.length - 1));
    const extensions = useMemo(() => [promptTheme, EditorView.lineWrapping, externalPromptChanges, editingCompartment.of(editingExtensions), referenceMentionExtension(resolvedImages, handleMediaError)], [resolvedImages, handleMediaError, editingCompartment]);
    const accessibleExtensions = useMemo(
        () => [
            ...extensions,
            EditorView.contentAttributes.of({
                "aria-label": promptLabel,
                "aria-autocomplete": "list",
                "aria-haspopup": "listbox",
                ...(command ? { "aria-controls": listId, ...(candidates.length ? { "aria-activedescendant": `${listId}-${activeIndex}` } : {}) } : {}),
            }),
        ],
        [extensions, command, candidates.length, listId, activeIndex, promptLabel],
    );

    // 放大后编辑区上、下方空间都有限，将素材菜单定位在光标所在行。
    useLayoutEffect(() => {
        const view = editorRef.current?.view;
        if (!expanded || !command || !view) return;
        const positionMenu = () => {
            const menu = menuRef.current;
            const cursor = view.coordsAtPos(view.state.selection.main.head);
            if (!menu || !cursor) return;
            const bounds = view.dom.getBoundingClientRect();
            menu.nativeElement.style.top = `${cursor.top - bounds.top}px`;
            menu.nativeElement.style.bottom = `${bounds.bottom - cursor.bottom}px`;
            menu.forceAlign();
        };
        positionMenu();
        view.scrollDOM.addEventListener("scroll", positionMenu);
        window.addEventListener("resize", positionMenu);
        return () => {
            view.scrollDOM.removeEventListener("scroll", positionMenu);
            window.removeEventListener("resize", positionMenu);
        };
    }, [expanded, command]);

    useEffect(() => {
        if (command) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, command?.query, listId]);

    useEffect(() => {
        const previous = previousImagesRef.current;
        previousImagesRef.current = images;
        const labels = new Map(images.map((image) => [image.id, image.label]));
        const view = editorRef.current?.view;
        if (!view || !previous.some((image) => labels.get(image.id) !== image.label)) return;
        // 素材删除或重新编号后清空旧历史，防止撤销恢复已失效或指向其他图片的编号。
        view.dispatch({ effects: editingCompartment.reconfigure([]) });
        view.dispatch({ effects: editingCompartment.reconfigure(editingExtensions) });
    }, [images, editingCompartment]);

    useImperativeHandle(
        ref,
        () => ({
            focus: () => editorRef.current?.view?.focus(),
            getSelection: () => {
                const selection = editorRef.current?.view?.state.selection.main;
                return { start: selection?.from ?? value.length, end: selection?.to ?? value.length };
            },
            setSelectionRange: (start, end) => editorRef.current?.view?.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true }),
        }),
        [value.length],
    );

    const chooseReference = (reference: PromptImageReference) => {
        const view = editorRef.current?.view;
        if (!view || !command) return;
        const insert = `@${reference.label}`;
        view.dispatch({ changes: { from: command.start, to: command.end, insert }, selection: { anchor: command.start + insert.length }, userEvent: "input.complete" });
        setCommand(null);
        view.focus();
    };

    const referenceMenu = (
        <Popover
            ref={menuRef}
            open={command !== null}
            trigger={[]}
            placement="topLeft"
            content={
                <div id={listId} role="listbox" aria-label={translate("generation.uploadedImages")} className="max-h-[min(15rem,35dvh)] w-[min(19rem,calc(100vw-64px))] overflow-y-auto">
                    <div className="px-2 pb-2 text-xs text-[var(--studio-muted)]">{translate("generation.uploadedImages")}</div>
                    {candidates.length ? (
                        candidates.map((reference, index) => (
                            <button
                                id={`${listId}-${index}`}
                                key={reference.id}
                                type="button"
                                role="option"
                                tabIndex={-1}
                                aria-selected={index === activeIndex}
                                className={`flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[var(--studio-ink)] ${index === activeIndex ? "bg-[var(--studio-surface-hover)]" : "hover:bg-[var(--studio-surface-hover)]"}`}
                                onMouseDown={(event) => event.preventDefault()}
                                onMouseEnter={() => setHighlightedIndex(index)}
                                onClick={() => chooseReference(reference)}
                            >
                                {reference.kind === "audio" ? (
                                    <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-[var(--studio-primary-soft)] text-[var(--studio-action)]">
                                        <AudioLines className="size-4" aria-hidden="true" />
                                    </span>
                                ) : reference.kind === "video" ? (
                                    <span className="relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-sm bg-black/70">
                                        {reference.previewUrl && (
                                            <video src={reference.previewUrl} muted playsInline preload="metadata" className="size-full object-cover" onError={() => handleMediaError(reference)} />
                                        )}
                                        <span className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-white">▶</span>
                                    </span>
                                ) : reference.previewUrl ? (
                                    <img src={reference.previewUrl} alt="" width={36} height={36} className="size-9 shrink-0 rounded-sm object-cover" onError={() => handleMediaError(reference)} />
                                ) : (
                                    <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-[var(--studio-primary-soft)] text-[var(--studio-action)]">
                                        <ImageIcon className="size-4" aria-hidden="true" />
                                    </span>
                                )}
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-medium">@{reference.label}</span>
                                    <span className="block truncate text-xs text-[var(--studio-muted)]">{reference.name}</span>
                                </span>
                            </button>
                        ))
                    ) : (
                        <p className="px-2 py-3 text-sm text-[var(--studio-muted)]">{translate(images.some((image) => !image.disabled) ? "generation.noMatchingImages" : "generation.uploadImagesToMention")}</p>
                    )}
                </div>
            }
        >
            <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
        </Popover>
    );

    return (
        <div
            className={expanded ? "relative h-full min-w-0" : "relative min-w-0"}
            onBlur={() => setCommand(null)}
            onPasteCapture={(event) => {
                onPaste(event);
                if (event.defaultPrevented) event.stopPropagation();
            }}
            onKeyDownCapture={(event) => {
                if (event.nativeEvent.isComposing || editorRef.current?.view?.composing) return;
                if (command && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key) && !event.shiftKey) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key === "Escape") setCommand(null);
                    else if (event.key === "Enter") {
                        if (candidates[activeIndex]) chooseReference(candidates[activeIndex]);
                    } else setHighlightedIndex(Math.max(0, Math.min(candidates.length - 1, activeIndex + (event.key === "ArrowDown" ? 1 : -1))));
                    return;
                }
                onKeyDown?.(event);
                if (event.defaultPrevented) event.stopPropagation();
            }}
        >
            {referenceMenu}
            <CodeMirror
                ref={editorRef}
                value={value}
                placeholder={placeholder}
                className={expanded ? "h-full" : undefined}
                height={expanded ? "100%" : undefined}
                minHeight={expanded ? undefined : compact ? "26px" : "79px"}
                maxHeight={expanded ? undefined : "158px"}
                theme="none"
                basicSetup={false}
                indentWithTab={false}
                extensions={accessibleExtensions}
                onChange={(nextValue, update) => onChange(nextValue, update.state.selection.main.head)}
                onUpdate={(update) => {
                    if (!update.docChanged && !update.selectionSet) return;
                    const selection = update.state.selection.main;
                    // 完整图片标签已显示为原子芯片，移动光标到芯片后无需再次弹出菜单。
                    setCommand(
                        selection.empty && update.view.hasFocus && !update.view.composing
                            ? readImageMentionCommand(
                                  update.state.doc.toString(),
                                  selection.head,
                                  images.map((image) => image.label),
                              )
                            : null,
                    );
                    setHighlightedIndex(0);
                }}
            />
        </div>
    );
});
