"use client";

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Eraser, Paintbrush, Redo2, SquareDashed, Undo2, X } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { useCanvasTheme } from "./canvas-theme-provider";

const MASK_LONG_EDGE = 1280;
const HISTORY_LIMIT = 30;

type RepaintTool = "brush" | "rect" | "eraser";

export type CanvasImageRepaintHandle = {
    hasMask: () => boolean;
    /** 返回独立透明选区，调用方按原图尺寸绘制。 */
    getMask: () => HTMLCanvasElement;
    exportMarkedImage: (source: Blob) => Promise<Blob | null>;
};

export const CanvasImageRepaintEditor = forwardRef<CanvasImageRepaintHandle, {
    bounds: { left: number; top: number; width: number; height: number };
    naturalWidth: number;
    naturalHeight: number;
    onClose?: () => void;
}>(function CanvasImageRepaintEditor({ bounds, naturalWidth, naturalHeight, onClose }, ref) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const displayRef = useRef<HTMLCanvasElement>(null);
    const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
    const toolRef = useRef<RepaintTool>("brush");
    const sizeRef = useRef(56);
    const drawingRef = useRef<{ x: number; y: number } | null>(null);
    const historyRef = useRef<ImageData[]>([]);
    const futureRef = useRef<ImageData[]>([]);
    const [tool, setTool] = useState<RepaintTool>("brush");
    const [brushSize, setBrushSize] = useState(56);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const [draft, setDraft] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

    const mask = useMemo(() => {
        const canvas = document.createElement("canvas");
        const longEdge = Math.max(naturalWidth, naturalHeight, 1);
        const scale = Math.min(1, MASK_LONG_EDGE / longEdge);
        canvas.width = Math.max(1, Math.round(naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(naturalHeight * scale));
        return canvas;
    }, [naturalHeight, naturalWidth]);

    const checker = useMemo(() => {
        const tile = document.createElement("canvas");
        tile.width = 16;
        tile.height = 16;
        const context = tile.getContext("2d");
        if (!context) return null;
        context.fillStyle = "#f7f7f7";
        context.fillRect(0, 0, 16, 16);
        context.fillStyle = "#d0d0d0";
        context.fillRect(0, 0, 8, 8);
        context.fillRect(8, 8, 8, 8);
        return tile;
    }, []);

    toolRef.current = tool;
    sizeRef.current = brushSize;

    const syncHistory = () => {
        setCanUndo(historyRef.current.length > 0);
        setCanRedo(futureRef.current.length > 0);
    };

    const redraw = () => {
        const canvas = displayRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context || !checker) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        const pixelRatio = window.devicePixelRatio || 1;
        const pixelWidth = Math.round(width * pixelRatio);
        const pixelHeight = Math.round(height * pixelRatio);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, width, height);
        context.globalCompositeOperation = "source-over";
        context.drawImage(mask, 0, 0, width, height);
        const pattern = context.createPattern(checker, "repeat");
        if (!pattern) return;
        context.globalCompositeOperation = "source-in";
        context.fillStyle = pattern;
        context.fillRect(0, 0, width, height);
        context.globalCompositeOperation = "source-over";
    };

    useLayoutEffect(() => {
        redraw();
    }, [bounds.height, bounds.width, checker, mask]);

    const maskPoint = (event: ReactPointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return {
            x: ((event.clientX - rect.left) / Math.max(rect.width, 1)) * mask.width,
            y: ((event.clientY - rect.top) / Math.max(rect.height, 1)) * mask.height,
            radius: Math.max(1, (sizeRef.current / 2) * (mask.width / Math.max(rect.width, 1))),
        };
    };

    const remember = () => {
        const context = mask.getContext("2d");
        if (!context) return;
        historyRef.current.push(context.getImageData(0, 0, mask.width, mask.height));
        if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
        futureRef.current = [];
        syncHistory();
    };

    const paintDot = (x: number, y: number, radius: number, erase: boolean) => {
        const context = mask.getContext("2d");
        if (!context) return;
        context.globalCompositeOperation = erase ? "destination-out" : "source-over";
        context.fillStyle = "#ffffff";
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
    };

    const paintLine = (fromX: number, fromY: number, toX: number, toY: number, radius: number, erase: boolean) => {
        const context = mask.getContext("2d");
        if (!context) return;
        context.globalCompositeOperation = erase ? "destination-out" : "source-over";
        context.strokeStyle = "#ffffff";
        context.lineWidth = radius * 2;
        context.lineCap = "round";
        context.lineJoin = "round";
        context.beginPath();
        context.moveTo(fromX, fromY);
        context.lineTo(toX, toY);
        context.stroke();
    };

    const undo = () => {
        const previous = historyRef.current.pop();
        const context = mask.getContext("2d");
        if (!previous || !context) return;
        futureRef.current.push(context.getImageData(0, 0, mask.width, mask.height));
        context.putImageData(previous, 0, 0);
        syncHistory();
        redraw();
    };

    const redo = () => {
        const next = futureRef.current.pop();
        const context = mask.getContext("2d");
        if (!next || !context) return;
        historyRef.current.push(context.getImageData(0, 0, mask.width, mask.height));
        context.putImageData(next, 0, 0);
        syncHistory();
        redraw();
    };

    const undoRef = useRef(undo);
    const redoRef = useRef(redo);
    undoRef.current = undo;
    redoRef.current = redo;

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target;
            if (target instanceof Element && target.closest("input,textarea,select,[contenteditable='true']")) return;
            const key = event.key.toLowerCase();
            const primary = event.ctrlKey || event.metaKey;
            if (primary && !event.altKey && key === "z") {
                event.preventDefault();
                event.stopPropagation();
                if (event.shiftKey) redoRef.current();
                else undoRef.current();
                return;
            }
            if (primary && !event.altKey && key === "y") {
                event.preventDefault();
                event.stopPropagation();
                redoRef.current();
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose?.();
                return;
            }
            if (event.key === "Delete" || event.key === "Backspace") {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [onClose]);

    useImperativeHandle(ref, () => ({
        hasMask: () => maskHasPaint(mask),
        getMask: () => mask,
        exportMarkedImage: async (source) => {
            if (!maskHasPaint(mask)) return null;
            const bitmap = await createImageBitmap(source);
            try {
                const output = document.createElement("canvas");
                output.width = bitmap.width;
                output.height = bitmap.height;
                const outputContext = output.getContext("2d");
                const mark = document.createElement("canvas");
                mark.width = bitmap.width;
                mark.height = bitmap.height;
                const markContext = mark.getContext("2d");
                if (!outputContext || !markContext) return null;
                outputContext.drawImage(bitmap, 0, 0);
                markContext.drawImage(mask, 0, 0, mark.width, mark.height);
                markContext.globalCompositeOperation = "source-in";
                markContext.fillStyle = "#FF00FF";
                markContext.fillRect(0, 0, mark.width, mark.height);
                outputContext.drawImage(mark, 0, 0);
                return await new Promise<Blob | null>((resolve) => output.toBlob((blob) => resolve(blob), "image/png"));
            } finally {
                bitmap.close();
            }
        },
    }), [mask]);

    const placeCursor = (event: ReactPointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setCursor({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    };

    const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // 指针可能已经释放，继续按当前位置涂抹。
        }
        const point = maskPoint(event);
        if (toolRef.current === "rect") {
            drawingRef.current = { x: point.x, y: point.y };
            return;
        }
        remember();
        paintDot(point.x, point.y, point.radius, toolRef.current === "eraser");
        drawingRef.current = { x: point.x, y: point.y };
        redraw();
    };

    const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        placeCursor(event);
        const drawing = drawingRef.current;
        if (!drawing) return;
        const point = maskPoint(event);
        if (toolRef.current === "rect") {
            const rect = event.currentTarget.getBoundingClientRect();
            setDraft({
                x: (Math.min(drawing.x, point.x) / mask.width) * rect.width,
                y: (Math.min(drawing.y, point.y) / mask.height) * rect.height,
                width: (Math.abs(point.x - drawing.x) / mask.width) * rect.width,
                height: (Math.abs(point.y - drawing.y) / mask.height) * rect.height,
            });
            return;
        }
        paintLine(drawing.x, drawing.y, point.x, point.y, point.radius, toolRef.current === "eraser");
        drawingRef.current = { x: point.x, y: point.y };
        redraw();
    };

    const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
        const drawing = drawingRef.current;
        drawingRef.current = null;
        if (!drawing || toolRef.current !== "rect") {
            setDraft(null);
            return;
        }
        const point = maskPoint(event);
        const width = Math.abs(point.x - drawing.x);
        const height = Math.abs(point.y - drawing.y);
        setDraft(null);
        if (width < 2 && height < 2) return;
        remember();
        const context = mask.getContext("2d");
        if (!context) return;
        context.globalCompositeOperation = "source-over";
        context.fillStyle = "#ffffff";
        context.fillRect(Math.min(drawing.x, point.x), Math.min(drawing.y, point.y), width, height);
        redraw();
    };

    const toolButton = (id: RepaintTool, label: string, icon: ReactNode) => {
        const active = tool === id;
        return (
            <button
                type="button"
                aria-label={label}
                aria-pressed={active}
                className="grid size-8 place-items-center rounded-lg"
                style={{ background: active ? theme.toolbar.activeBg : "transparent", color: active ? theme.toolbar.activeText : theme.node.text }}
                onMouseEnter={(event) => { if (!active) event.currentTarget.style.background = theme.toolbar.itemHover; }}
                onMouseLeave={(event) => { if (!active) event.currentTarget.style.background = "transparent"; }}
                onClick={() => setTool(id)}
            >
                {icon}
            </button>
        );
    };

    return (
        <>
            <div
                data-canvas-repaint
                data-canvas-no-zoom
                className="absolute z-[75] touch-none"
                style={{ left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height, cursor: tool === "rect" ? "crosshair" : "none" }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onPointerLeave={() => { if (!drawingRef.current) setCursor(null); }}
                onDoubleClick={(event) => event.stopPropagation()}
                onContextMenu={(event) => event.preventDefault()}
                onWheel={(event) => event.stopPropagation()}
            >
                <canvas ref={displayRef} className="h-full w-full" />
                {draft ? (
                    <div
                        className="pointer-events-none absolute border border-white"
                        style={{
                            left: draft.x,
                            top: draft.y,
                            width: draft.width,
                            height: draft.height,
                            background: "repeating-conic-gradient(#f7f7f7 0% 25%, #d0d0d0 0% 50%) 0 0 / 16px 16px",
                        }}
                    />
                ) : null}
                {cursor && tool !== "rect" ? (
                    <div
                        className="pointer-events-none absolute rounded-full border border-white"
                        style={{ left: cursor.x, top: cursor.y, width: brushSize, height: brushSize, transform: "translate(-50%, -50%)", boxShadow: "0 0 0 1px rgba(0,0,0,.45)" }}
                    />
                ) : null}
            </div>
            <div
                data-canvas-repaint
                data-canvas-no-zoom
                className={onClose ? "absolute z-[85] flex items-center gap-1 rounded-2xl border px-2 py-1 shadow-[0_8px_28px_rgba(15,23,42,.18)]" : "absolute z-[85] flex w-full max-w-sm flex-wrap items-center justify-center gap-1 rounded-lg border py-1"}
                style={{ left: bounds.left + bounds.width / 2, top: onClose ? Math.max(64, bounds.top - 44) : bounds.top - 8, transform: "translate(-50%, -100%)", background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
            >
                {onClose && <><button type="button" className="grid size-8 place-items-center rounded-lg" aria-label={translate("canvas.closeRepaint")} onClick={onClose}>
                    <X className="size-4" />
                </button>
                <span className="pr-1 text-sm!">{translate("canvas.repaint")}</span>
                <span className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                </>}
                {toolButton("brush", translate("canvas.repaintBrush"), <Paintbrush className="size-4" />)}
                {toolButton("rect", translate("canvas.repaintRectangle"), <SquareDashed className="size-4" />)}
                {toolButton("eraser", translate("canvas.repaintEraser"), <Eraser className="size-4" />)}
                <span className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                <input
                    type="range"
                    min={12}
                    max={180}
                    value={brushSize}
                    aria-label={translate("canvas.repaintBrushSize")}
                    className="w-24 cursor-pointer"
                    style={{ accentColor: theme.toolbar.activeGradient }}
                    onChange={(event) => setBrushSize(Number(event.target.value))}
                />
                <span className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                <button type="button" className="grid size-8 place-items-center rounded-lg disabled:opacity-40" aria-label={translate("canvas.repaintUndo")} disabled={!canUndo} onClick={undo}>
                    <Undo2 className="size-4" />
                </button>
                <button type="button" className="grid size-8 place-items-center rounded-lg disabled:opacity-40" aria-label={translate("canvas.repaintRedo")} disabled={!canRedo} onClick={redo}>
                    <Redo2 className="size-4" />
                </button>
            </div>
        </>
    );
});

function maskHasPaint(mask: HTMLCanvasElement) {
    const context = mask.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    const pixels = context.getImageData(0, 0, mask.width, mask.height).data;
    for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] > 8) return true;
    }
    return false;
}
