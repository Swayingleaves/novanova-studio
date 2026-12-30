/** 屏幕坐标下的磁吸对齐触发阈值（像素）。 */
export const ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX = 6;
/** 缩放极小/极大时换算后的世界坐标吸附阈值下限（像素）。 */
export const ALIGNMENT_SNAP_MIN_WORLD_PX = 2;
/** 缩放极小/极大时换算后的世界坐标吸附阈值上限（像素）。 */
export const ALIGNMENT_SNAP_MAX_WORLD_PX = 24;
/** 判断两个锚点坐标视为共线/重合的容差（世界像素）。 */
export const ALIGNMENT_COINCIDENCE_EPSILON = 0.5;

/** 参与对齐计算的节点矩形（世界坐标）。 */
export type AlignmentRect = {
    /** 节点唯一标识。 */
    id: string;
    /** 左上角 X 坐标。 */
    x: number;
    /** 左上角 Y 坐标。 */
    y: number;
    /** 矩形宽度。 */
    width: number;
    /** 矩形高度。 */
    height: number;
};

/** 对齐后需要绘制的一条参考线（世界坐标）。 */
export type AlignmentGuide = {
    /** 参考线方向：horizontal 为水平线，vertical 为垂直线。 */
    orientation: "horizontal" | "vertical";
    /** 参考线固定轴坐标（水平线为 Y，垂直线为 X）。 */
    position: number;
    /** 参考线主轴起点（水平线为 X，垂直线为 Y）。 */
    start: number;
    /** 参考线主轴终点（水平线为 X，垂直线为 Y）。 */
    end: number;
};

/** 单次拖拽帧的磁吸偏移与参考线结果。 */
export type AlignmentSnapResult = {
    /** X 轴需要叠加的磁吸偏移量。 */
    deltaX: number;
    /** Y 轴需要叠加的磁吸偏移量。 */
    deltaY: number;
    /** 是否命中 X 轴（垂直参考线）对齐。 */
    snappedX: boolean;
    /** 是否命中 Y 轴（水平参考线）对齐。 */
    snappedY: boolean;
    /** 需要渲染的对齐参考线列表（每个轴向最多一条）。 */
    guides: AlignmentGuide[];
};

type AnchorCandidate = {
    /** 拖拽组锚点值。 */
    draggedValue: number;
    /** 目标节点锚点值。 */
    targetValue: number;
    /** 同距离时的锚点优先级：数值越小越优先。 */
    priority: number;
};

type AxisMatch = {
    /** 使锚点重合所需叠加的偏移量。 */
    delta: number;
    /** 偏移绝对值。 */
    absDelta: number;
    /** 锚点配对优先级。 */
    priority: number;
    /** 垂直于对齐轴方向的矩形间距（用于同优先级取最近邻）。 */
    crossDistance: number;
    /** 对齐后的目标坐标。 */
    position: number;
};

/**
 * 依据当前画布缩放倍率计算世界坐标吸附阈值。
 *
 * @param zoom 当前画布缩放倍率
 * @returns 限制在 [2, 24] 世界像素范围内的吸附阈值
 */
export function resolveAlignmentSnapThreshold(zoom: number): number {
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    const rawThreshold = ALIGNMENT_SNAP_THRESHOLD_SCREEN_PX / safeZoom;
    return Math.max(ALIGNMENT_SNAP_MIN_WORLD_PX, Math.min(ALIGNMENT_SNAP_MAX_WORLD_PX, rawThreshold));
}

/**
 * 将多个节点矩形合并为统一外接包围盒。
 *
 * @param rects 节点矩形集合
 * @returns 合并后的外接包围盒；无有效矩形时返回 null
 */
export function computeGroupBounds(rects: readonly AlignmentRect[]): AlignmentRect | null {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let hasValid = false;

    for (const rect of rects) {
        if (!isValidAlignmentRect(rect)) continue;
        hasValid = true;
        minX = Math.min(minX, rect.x);
        minY = Math.min(minY, rect.y);
        maxX = Math.max(maxX, rect.x + rect.width);
        maxY = Math.max(maxY, rect.y + rect.height);
    }

    if (!hasValid) return null;
    return {
        id: "__group__",
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
    };
}

/**
 * 计算拖拽节点（或选区包围盒）相对候选节点的最佳磁吸偏移与参考线。
 *
 * @param draggedRects 正在拖拽的节点矩形集合
 * @param candidateRects 参与对齐比较的候选节点矩形集合
 * @param threshold 世界坐标吸附阈值
 * @returns 磁吸偏移量和待渲染参考线
 */
export function computeAlignmentSnap(
    draggedRects: readonly AlignmentRect[],
    candidateRects: readonly AlignmentRect[],
    threshold: number,
): AlignmentSnapResult {
    const groupBox = computeGroupBounds(draggedRects);
    if (!groupBox || !Number.isFinite(threshold) || threshold <= 0 || candidateRects.length === 0) {
        return { deltaX: 0, deltaY: 0, snappedX: false, snappedY: false, guides: [] };
    }

    const validCandidates = candidateRects.filter(isValidAlignmentRect);
    if (validCandidates.length === 0) {
        return { deltaX: 0, deltaY: 0, snappedX: false, snappedY: false, guides: [] };
    }

    const verticalMatch = findBestAxisMatch(groupBox, validCandidates, "vertical", threshold);
    const horizontalMatch = findBestAxisMatch(groupBox, validCandidates, "horizontal", threshold);

    const deltaX = verticalMatch ? verticalMatch.delta : 0;
    const deltaY = horizontalMatch ? horizontalMatch.delta : 0;
    const snappedBox: AlignmentRect = {
        ...groupBox,
        x: groupBox.x + deltaX,
        y: groupBox.y + deltaY,
    };

    const guides: AlignmentGuide[] = [];
    // 基于最终吸附后的包围盒计算起止区间，保证双向同时吸附时交点端点严丝合缝。
    if (verticalMatch) {
        guides.push(buildCollinearGuide("vertical", verticalMatch.position, snappedBox, validCandidates));
    }
    if (horizontalMatch) {
        guides.push(buildCollinearGuide("horizontal", horizontalMatch.position, snappedBox, validCandidates));
    }

    return {
        deltaX,
        deltaY,
        snappedX: Boolean(verticalMatch),
        snappedY: Boolean(horizontalMatch),
        guides,
    };
}

/**
 * 判断两组参考线在几何上是否一致，用于避免无意义的 UI 重渲染。
 *
 * @param left 原参考线数组
 * @param right 新参考线数组
 * @returns 数量、方向及坐标误差均在 0.01 以内时返回 true
 */
export function areAlignmentGuidesEqual(left: readonly AlignmentGuide[], right: readonly AlignmentGuide[]): boolean {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index];
        const b = right[index];
        if (
            a.orientation !== b.orientation
            || Math.abs(a.position - b.position) >= 0.01
            || Math.abs(a.start - b.start) >= 0.01
            || Math.abs(a.end - b.end) >= 0.01
        ) {
            return false;
        }
    }
    return true;
}

function isValidAlignmentRect(rect: AlignmentRect): boolean {
    return (
        Number.isFinite(rect.x)
        && Number.isFinite(rect.y)
        && Number.isFinite(rect.width)
        && Number.isFinite(rect.height)
        && rect.width > 0
        && rect.height > 0
    );
}

function computeIntervalGap(startA: number, endA: number, startB: number, endB: number): number {
    if (endA < startB) return startB - endA;
    if (endB < startA) return startA - endB;
    return 0;
}

function buildAnchorCandidates(
    draggedBox: AlignmentRect,
    targetBox: AlignmentRect,
    orientation: "vertical" | "horizontal",
): AnchorCandidate[] {
    const draggedStart = orientation === "vertical" ? draggedBox.x : draggedBox.y;
    const draggedSize = orientation === "vertical" ? draggedBox.width : draggedBox.height;
    const draggedEnd = draggedStart + draggedSize;
    const draggedCenter = draggedStart + draggedSize / 2;

    const targetStart = orientation === "vertical" ? targetBox.x : targetBox.y;
    const targetSize = orientation === "vertical" ? targetBox.width : targetBox.height;
    const targetEnd = targetStart + targetSize;
    const targetCenter = targetStart + targetSize / 2;

    // 优先级：起点对齐 > 终点对齐 > 中心对齐 > 边对边紧贴。
    return [
        { draggedValue: draggedStart, targetValue: targetStart, priority: 0 },
        { draggedValue: draggedEnd, targetValue: targetEnd, priority: 1 },
        { draggedValue: draggedCenter, targetValue: targetCenter, priority: 2 },
        { draggedValue: draggedStart, targetValue: targetEnd, priority: 3 },
        { draggedValue: draggedEnd, targetValue: targetStart, priority: 4 },
    ];
}

function isBetterAxisMatch(candidate: AxisMatch, current: AxisMatch | null): boolean {
    if (!current) return true;
    const distanceDiff = candidate.absDelta - current.absDelta;
    if (Math.abs(distanceDiff) > ALIGNMENT_COINCIDENCE_EPSILON) {
        return distanceDiff < 0;
    }
    if (candidate.priority !== current.priority) {
        return candidate.priority < current.priority;
    }
    if (candidate.crossDistance !== current.crossDistance) {
        return candidate.crossDistance < current.crossDistance;
    }
    return candidate.absDelta < current.absDelta;
}

function findBestAxisMatch(
    groupBox: AlignmentRect,
    candidates: readonly AlignmentRect[],
    orientation: "vertical" | "horizontal",
    threshold: number,
): AxisMatch | null {
    let best: AxisMatch | null = null;

    for (const target of candidates) {
        const crossDistance =
            orientation === "vertical"
                ? computeIntervalGap(groupBox.y, groupBox.y + groupBox.height, target.y, target.y + target.height)
                : computeIntervalGap(groupBox.x, groupBox.x + groupBox.width, target.x, target.x + target.width);

        for (const anchor of buildAnchorCandidates(groupBox, target, orientation)) {
            const delta = anchor.targetValue - anchor.draggedValue;
            const absDelta = Math.abs(delta);
            if (absDelta > threshold) continue;
            const match: AxisMatch = {
                delta,
                absDelta,
                priority: anchor.priority,
                crossDistance,
                position: anchor.targetValue,
            };
            if (isBetterAxisMatch(match, best)) {
                best = match;
            }
        }
    }

    return best;
}

function isRectOnAxisPosition(rect: AlignmentRect, orientation: "vertical" | "horizontal", position: number): boolean {
    const start = orientation === "vertical" ? rect.x : rect.y;
    const size = orientation === "vertical" ? rect.width : rect.height;
    const center = start + size / 2;
    const end = start + size;
    return (
        Math.abs(start - position) <= ALIGNMENT_COINCIDENCE_EPSILON
        || Math.abs(center - position) <= ALIGNMENT_COINCIDENCE_EPSILON
        || Math.abs(end - position) <= ALIGNMENT_COINCIDENCE_EPSILON
    );
}

function buildCollinearGuide(
    orientation: "vertical" | "horizontal",
    position: number,
    snappedBox: AlignmentRect,
    candidates: readonly AlignmentRect[],
): AlignmentGuide {
    let start = orientation === "vertical" ? snappedBox.y : snappedBox.x;
    let end = start + (orientation === "vertical" ? snappedBox.height : snappedBox.width);

    for (const candidate of candidates) {
        if (!isRectOnAxisPosition(candidate, orientation, position)) continue;
        const candidateStart = orientation === "vertical" ? candidate.y : candidate.x;
        const candidateEnd = candidateStart + (orientation === "vertical" ? candidate.height : candidate.width);
        start = Math.min(start, candidateStart);
        end = Math.max(end, candidateEnd);
    }

    return { orientation, position, start, end };
}
