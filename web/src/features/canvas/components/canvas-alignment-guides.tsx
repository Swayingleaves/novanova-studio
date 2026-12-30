"use client";

import { memo, useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import {
    experimental_useOnNodesChangeMiddleware,
    useStore,
    useStoreApi,
    type InternalNode,
    type Node,
    type NodeChange,
    type NodePositionChange,
    type XYPosition,
} from "@xyflow/react";

import {
    areAlignmentGuidesEqual,
    computeAlignmentSnap,
    resolveAlignmentSnapThreshold,
    type AlignmentGuide,
    type AlignmentRect,
} from "../domain/canvas-alignment-guides";
import { isBackgroundNode } from "../domain/canvas-node";
import type { CanvasNode } from "../types";
import { useCanvasTheme } from "./canvas-theme-provider";

type DragPositionChange = NodePositionChange & {
    position: XYPosition;
    dragging: boolean;
};

type CanvasAlignmentGuidesProps = {
    /** 是否启用拖拽对齐参考线与磁吸吸附。 */
    enabled: boolean;
    /** 供外部在拖拽结束等时机主动清空参考线的回调引用。 */
    clearRef?: MutableRefObject<(() => void) | null>;
};

/**
 * 画布节点拖拽对齐参考线与磁吸中间件。
 * <p>
 * 仅拦截 React Flow 拖拽产生的位置变更（`typeof change.dragging === "boolean"`），
 * 不会影响撤销/重做、一键整理、程序化 moveNodes 等无 `dragging` 标记的更新。
 */
export const CanvasAlignmentGuides = memo(function CanvasAlignmentGuides({
    enabled,
    clearRef,
}: CanvasAlignmentGuidesProps) {
    const store = useStoreApi();
    const [guides, setGuides] = useState<AlignmentGuide[]>([]);
    const guidesRef = useRef<AlignmentGuide[]>([]);
    const altPressedRef = useRef(false);
    // 区分真实鼠标/触控拖拽收尾帧与方向键微调等无前置拖拽的 dragging: false 变更。
    const isDraggingRef = useRef(false);

    const updateGuides = useCallback((nextGuides: AlignmentGuide[]) => {
        if (areAlignmentGuidesEqual(guidesRef.current, nextGuides)) return;
        guidesRef.current = nextGuides;
        setGuides(nextGuides);
    }, []);

    const clearGuides = useCallback(() => {
        if (guidesRef.current.length === 0) return;
        guidesRef.current = [];
        setGuides([]);
    }, []);

    useEffect(() => {
        if (!clearRef) return;
        const resetDragGuides = () => {
            isDraggingRef.current = false;
            clearGuides();
        };
        clearRef.current = resetDragGuides;
        return () => {
            if (clearRef.current === resetDragGuides) clearRef.current = null;
        };
    }, [clearGuides, clearRef]);

    useEffect(() => {
        if (!enabled) clearGuides();
    }, [clearGuides, enabled]);

    useEffect(() => {
        const isAltKey = (event: KeyboardEvent) => event.key === "Alt" || event.key === "AltGraph";
        const handleKeyDown = (event: KeyboardEvent) => {
            if (!isAltKey(event)) return;
            altPressedRef.current = true;
            clearGuides();
        };
        const handleKeyUp = (event: KeyboardEvent) => {
            if (!isAltKey(event)) return;
            altPressedRef.current = false;
        };
        const handleWindowBlur = () => {
            altPressedRef.current = false;
            isDraggingRef.current = false;
            clearGuides();
        };

        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("keyup", handleKeyUp);
        window.addEventListener("blur", handleWindowBlur);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("keyup", handleKeyUp);
            window.removeEventListener("blur", handleWindowBlur);
        };
    }, [clearGuides]);

    const middleware = useCallback(
        (changes: NodeChange<Node>[]) => {
            const dragChanges: DragPositionChange[] = [];
            let hasDraggingTrue = false;

            for (const change of changes) {
                if (!isDragPositionChange(change)) continue;
                dragChanges.push(change);
                if (change.dragging) hasDraggingTrue = true;
            }

            if (dragChanges.length === 0) return changes;

            // 没有前置拖拽中状态却收到 dragging: false，属于方向键微调等非拖拽更新，直接放行避免吸回原位。
            if (!hasDraggingTrue && !isDraggingRef.current) {
                return changes;
            }
            isDraggingRef.current = hasDraggingTrue;

            if (!enabled || altPressedRef.current) {
                clearGuides();
                return changes;
            }

            const { nodeLookup, transform } = store.getState();
            const excludedIds = new Set<string>();
            const draggedRects: AlignmentRect[] = [];

            for (const change of dragChanges) {
                excludedIds.add(change.id);
                const internalNode = nodeLookup.get(change.id);
                if (!internalNode) continue;

                // 拖动背景板时排除其成员节点，避免背景板吸附到自身内部成员。
                const nodeData = internalNode.data as CanvasNode | undefined;
                if (nodeData && isBackgroundNode(nodeData)) {
                    for (const memberId of nodeData.memberNodeIds) {
                        excludedIds.add(memberId);
                    }
                }

                const size = readInternalNodeSize(internalNode);
                if (!size) continue;
                draggedRects.push({
                    id: change.id,
                    x: change.position.x,
                    y: change.position.y,
                    width: size.width,
                    height: size.height,
                });
            }

            if (draggedRects.length === 0) {
                clearGuides();
                return changes;
            }

            const candidateRects: AlignmentRect[] = [];
            for (const internalNode of nodeLookup.values()) {
                if (excludedIds.has(internalNode.id) || internalNode.hidden) continue;
                const size = readInternalNodeSize(internalNode);
                if (!size) continue;
                candidateRects.push({
                    id: internalNode.id,
                    x: internalNode.position.x,
                    y: internalNode.position.y,
                    width: size.width,
                    height: size.height,
                });
            }

            const threshold = resolveAlignmentSnapThreshold(transform[2]);
            const result = computeAlignmentSnap(draggedRects, candidateRects, threshold);

            if (!hasDraggingTrue) {
                clearGuides();
            } else {
                updateGuides(result.guides);
            }

            if (!result.snappedX && !result.snappedY) return changes;

            return changes.map((change) => {
                if (!isDragPositionChange(change)) return change;
                return {
                    ...change,
                    position: {
                        x: change.position.x + result.deltaX,
                        y: change.position.y + result.deltaY,
                    },
                };
            });
        },
        [clearGuides, enabled, store, updateGuides],
    );

    experimental_useOnNodesChangeMiddleware(middleware);

    if (guides.length === 0) return null;
    return <CanvasAlignmentGuideLayer guides={guides} />;
});

/** 仅在存在参考线时订阅视口 transform，确保空闲缩放/平移零重渲染开销。 */
const CanvasAlignmentGuideLayer = memo(function CanvasAlignmentGuideLayer({
    guides,
}: {
    guides: readonly AlignmentGuide[];
}) {
    const theme = useCanvasTheme();
    const transform = useStore((state) => state.transform);
    const [translateX, translateY, zoom] = transform;
    const color = theme.canvas.selectionStroke;

    return (
        <svg className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-hidden" aria-hidden="true">
            {guides.map((guide) => {
                if (guide.orientation === "horizontal") {
                    const y = Math.round(guide.position * zoom + translateY) + 0.5;
                    const x1 = guide.start * zoom + translateX;
                    const x2 = guide.end * zoom + translateX;
                    return (
                        <g key={`h-${guide.position}`}>
                            <line x1={x1} y1={y} x2={x2} y2={y} stroke={color} strokeWidth={1.25} shapeRendering="crispEdges" />
                            <circle cx={x1} cy={y} r={3} fill={color} />
                            <circle cx={x2} cy={y} r={3} fill={color} />
                        </g>
                    );
                }

                const x = Math.round(guide.position * zoom + translateX) + 0.5;
                const y1 = guide.start * zoom + translateY;
                const y2 = guide.end * zoom + translateY;
                return (
                    <g key={`v-${guide.position}`}>
                        <line x1={x} y1={y1} x2={x} y2={y2} stroke={color} strokeWidth={1.25} shapeRendering="crispEdges" />
                        <circle cx={x} cy={y1} r={3} fill={color} />
                        <circle cx={x} cy={y2} r={3} fill={color} />
                    </g>
                );
            })}
        </svg>
    );
});

function isDragPositionChange(change: NodeChange<Node>): change is DragPositionChange {
    return change.type === "position" && typeof change.dragging === "boolean" && Boolean(change.position);
}

function readPositiveDimension(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function readInternalNodeSize(node: InternalNode<Node>): { width: number; height: number } | null {
    const measuredWidth = readPositiveDimension(node.measured?.width);
    const measuredHeight = readPositiveDimension(node.measured?.height);
    if (measuredWidth !== null && measuredHeight !== null) {
        return { width: measuredWidth, height: measuredHeight };
    }

    const styleWidth = readPositiveDimension(node.style?.width);
    const styleHeight = readPositiveDimension(node.style?.height);
    if (styleWidth !== null && styleHeight !== null) {
        return { width: styleWidth, height: styleHeight };
    }

    const frame = (node.data as CanvasNode | undefined)?.frame;
    const frameWidth = readPositiveDimension(frame?.width);
    const frameHeight = readPositiveDimension(frame?.height);
    if (frameWidth !== null && frameHeight !== null) {
        return { width: frameWidth, height: frameHeight };
    }

    return null;
}
