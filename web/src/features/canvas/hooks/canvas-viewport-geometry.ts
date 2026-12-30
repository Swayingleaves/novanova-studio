import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { CanvasPoint, CanvasViewTransform } from "../types";

type CanvasContainerOffset = {
    left: number;
    top: number;
};

export function convertScreenPointToCanvas(point: CanvasPoint, offset: CanvasContainerOffset, viewport: CanvasViewTransform): CanvasPoint {
    return {
        x: (point.x - offset.left - viewport.x) / viewport.k,
        y: (point.y - offset.top - viewport.y) / viewport.k,
    };
}

export function useCanvasViewportGeometry(
    containerRef: RefObject<HTMLDivElement | null>,
    viewportRef: RefObject<CanvasViewTransform>,
    onInitialViewport?: (viewport: CanvasViewTransform) => void,
) {
    const initializedRef = useRef(false);
    const sizeRef = useRef({ width: 1200, height: 720 });
    const [containerSize, setContainerSize] = useState({ width: 1200, height: 720 });
    const onInitialViewportRef = useRef(onInitialViewport);
    onInitialViewportRef.current = onInitialViewport;

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const measure = () => {
            const bounds = container.getBoundingClientRect();
            sizeRef.current = { width: bounds.width, height: bounds.height };
            setContainerSize((current) =>
                current.width === bounds.width && current.height === bounds.height ? current : { width: bounds.width, height: bounds.height },
            );
            if (initializedRef.current) return;
            initializedRef.current = true;
            onInitialViewportRef.current?.({ x: bounds.width / 2, y: bounds.height / 2, k: 1 });
        };

        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(container);
        return () => observer.disconnect();
    }, [containerRef]);

    const screenToCanvas = useCallback(
        (clientX: number, clientY: number) => {
            const bounds = containerRef.current?.getBoundingClientRect();
            return convertScreenPointToCanvas(
                { x: clientX, y: clientY },
                { left: bounds?.left || 0, top: bounds?.top || 0 },
                viewportRef.current,
            );
        },
        [containerRef, viewportRef],
    );

    const getCanvasCenter = useCallback(() => {
        const bounds = containerRef.current?.getBoundingClientRect();
        return screenToCanvas(
            (bounds?.left || 0) + (bounds?.width || sizeRef.current.width) / 2,
            (bounds?.top || 0) + (bounds?.height || sizeRef.current.height) / 2,
        );
    }, [containerRef, screenToCanvas]);

    return { size: containerSize, screenToCanvas, getCanvasCenter };
}
