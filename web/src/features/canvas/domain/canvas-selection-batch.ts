import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio } from "@/features/generation/types/media";
import { isSingleVideoMode } from "@/features/generation/lib/video-generation-constraints";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type {
    CanvasAudioNode,
    CanvasImageNode,
    CanvasNode,
    CanvasScriptNode,
    CanvasTextNode,
    CanvasVideoNode,
    CanvasViewTransform,
} from "../types.ts";
import { readCanvasNodesBounds, type CanvasNodesBounds } from "./canvas-batch-connection.ts";
import { isAudioNode, isBackgroundNode, isImageNode, isScriptNode, isTextNode, isVideoNode } from "./canvas-node.ts";
import { audioReferenceIdentityKeys } from "../utils/audio-references.ts";

/** 批量下载单包最大体积（200 MB）。 */
export const CANVAS_BATCH_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
/** 批量下载并发拉取路数上限。 */
export const CANVAS_BATCH_DOWNLOAD_CONCURRENCY = 3;
/** 批量下载单个文件名主干最大字符数。 */
export const CANVAS_BATCH_DOWNLOAD_MAX_STEM_LENGTH = 64;
/** 框选圆角虚线外框左右留白（世界坐标 px）。 */
export const CANVAS_SELECTION_FRAME_PADDING_X = 40;
/** 框选圆角虚线外框底部留白（世界坐标 px）。 */
export const CANVAS_SELECTION_FRAME_PADDING_BOTTOM = 40;
/** 多选浮动工具栏底边与选区外框顶边的恒定间距（屏幕 px）。 */
export const CANVAS_SELECTION_TOOLBAR_GAP = 14;
/** 批量连线 `+` 按钮中心相对选区外框左右边的外移距离（屏幕 px）。 */
export const CANVAS_SELECTION_GROUP_CONNECT_OFFSET = 18;

const UTF8_ENCODER = new TextEncoder();

export type CanvasBatchExecutableNode = CanvasImageNode | CanvasVideoNode | CanvasAudioNode;
export type CanvasBatchDownloadableNode = CanvasTextNode | CanvasScriptNode | CanvasImageNode | CanvasVideoNode | CanvasAudioNode;

export type AnalyzeCanvasSelectionInput = {
    selectedNodeIds: Iterable<string>;
    allNodes: readonly CanvasNode[];
    hiddenBatchNodeIds?: ReadonlySet<string>;
    uploadingNodeIds?: ReadonlySet<string>;
    isNodeBusy?: (nodeId: string) => boolean;
};

export type CanvasSelectionBatchSummary = {
    visibleSelectedNodes: CanvasNode[];
    visibleSelectedNodeIds: string[];
    worldBounds: CanvasNodesBounds | null;
    executableNodes: CanvasBatchExecutableNode[];
    downloadableNodes: CanvasBatchDownloadableNode[];
    canAddToBackground: boolean;
    canArrange: boolean;
};

export type ComputeSelectionToolbarPositionInput = {
    worldBounds: CanvasNodesBounds;
    viewport: CanvasViewTransform;
    containerWidth: number;
    containerHeight: number;
    toolbarWidth: number;
    toolbarHeight: number;
    nodeTitleFontSize?: number;
    topInset?: number;
    bottomInset?: number;
    navigationRight?: number;
    horizontalPadding?: number;
};

export type SelectionToolbarPosition = {
    visible: boolean;
    left: number;
    top: number;
};

export type BatchReferencePlan = {
    referenceImages?: readonly ReferenceImage[];
    referenceAudios?: readonly ReferenceAudio[];
};

/** 汇总当前画布选区的多选工具栏与右键菜单批处理状态。 */
export function analyzeCanvasSelection(input: AnalyzeCanvasSelectionInput): CanvasSelectionBatchSummary {
    const selectedSet = new Set(input.selectedNodeIds);
    const hiddenIds = input.hiddenBatchNodeIds;
    const visibleSelectedNodes = input.allNodes.filter((node) => selectedSet.has(node.id) && !hiddenIds?.has(node.id));
    const visibleSelectedNodeIds = visibleSelectedNodes.map((node) => node.id);
    const worldBounds = visibleSelectedNodes.length ? readCanvasNodesBounds(visibleSelectedNodes) : null;
    const executableNodes = resolveBatchExecutableNodes(visibleSelectedNodes, input.allNodes, {
        hiddenBatchNodeIds: hiddenIds,
        uploadingNodeIds: input.uploadingNodeIds,
        isNodeBusy: input.isNodeBusy,
    });
    const downloadableNodes = resolveBatchDownloadableNodes(visibleSelectedNodes, input.allNodes);
    const canAddToBackground = visibleSelectedNodes.some((node) => !isBackgroundNode(node));
    const canArrange = visibleSelectedNodes.length >= 2;
    return {
        visibleSelectedNodes,
        visibleSelectedNodeIds,
        worldBounds,
        executableNodes,
        downloadableNodes,
        canAddToBackground,
        canArrange,
    };
}

/** 广度优先展开选中背景板的成员节点并去重防环，原始选区中已隐藏的批次子节点不作为独立入口加入。 */
export function expandBackgroundMembers(
    initialNodes: readonly CanvasNode[],
    allNodes: readonly CanvasNode[],
    hiddenBatchNodeIds?: ReadonlySet<string>,
): CanvasNode[] {
    const nodeById = new Map(allNodes.map((node) => [node.id, node]));
    const visited = new Set<string>();
    const queue: CanvasNode[] = [];
    const result: CanvasNode[] = [];

    for (const node of initialNodes) {
        if (hiddenBatchNodeIds?.has(node.id)) continue;
        if (visited.has(node.id)) continue;
        visited.add(node.id);
        queue.push(node);
    }

    while (queue.length > 0) {
        const current = queue.shift()!;
        result.push(current);
        if (!isBackgroundNode(current)) continue;
        for (const memberId of current.memberNodeIds) {
            if (visited.has(memberId)) continue;
            const member = nodeById.get(memberId);
            if (!member) continue;
            visited.add(memberId);
            queue.push(member);
        }
    }

    return result;
}

/** 筛选可执行整组生成的节点（含背景板成员展开，排除批次根、设定图、已有产物、运行中、上传中与忙碌节点）。 */
export function resolveBatchExecutableNodes(
    visibleSelectedNodes: readonly CanvasNode[],
    allNodes: readonly CanvasNode[],
    options?: {
        hiddenBatchNodeIds?: ReadonlySet<string>;
        uploadingNodeIds?: ReadonlySet<string>;
        isNodeBusy?: (nodeId: string) => boolean;
    },
): CanvasBatchExecutableNode[] {
    const expanded = expandBackgroundMembers(visibleSelectedNodes, allNodes, options?.hiddenBatchNodeIds);
    const result: CanvasBatchExecutableNode[] = [];
    for (const node of expanded) {
        if (options?.hiddenBatchNodeIds?.has(node.id)) continue;
        const isEligibleKind =
            (isImageNode(node) && !node.grouping.isRoot && !node.generation.settingGraph) ||
            isVideoNode(node) ||
            isAudioNode(node);
        if (!isEligibleKind) continue;
        const hasOutput = Boolean(node.content.source?.trim());
        const isRunning = node.execution.phase === "running";
        const isUploading = Boolean(options?.uploadingNodeIds?.has(node.id));
        const isBusy = Boolean(options?.isNodeBusy?.(node.id));
        if (!hasOutput && !isRunning && !isUploading && !isBusy) {
            result.push(node);
        }
    }
    return result;
}

/** 筛选可批量下载的节点：展开背景板成员与图片批次根的已生成子图（不受折叠状态限制），过滤空内容与不支持的类型。 */
export function resolveBatchDownloadableNodes(
    visibleSelectedNodes: readonly CanvasNode[],
    allNodes: readonly CanvasNode[],
): CanvasBatchDownloadableNode[] {
    const nodeById = new Map(allNodes.map((node) => [node.id, node]));
    const expanded = expandBackgroundMembers(visibleSelectedNodes, allNodes);
    const seenIds = new Set<string>();
    const result: CanvasBatchDownloadableNode[] = [];

    const pushUnique = (node: CanvasBatchDownloadableNode) => {
        if (seenIds.has(node.id)) return;
        seenIds.add(node.id);
        result.push(node);
    };

    for (const node of expanded) {
        if (isImageNode(node) && node.grouping.isRoot) {
            const generatedChildren = node.grouping.childIds
                .map((childId) => nodeById.get(childId))
                .filter((child): child is CanvasImageNode => Boolean(child && isImageNode(child) && child.content.source?.trim()));
            if (generatedChildren.length > 0) {
                for (const child of generatedChildren) pushUnique(child);
            } else if (node.content.source?.trim()) {
                pushUnique(node);
            }
            continue;
        }
        if (isTextNode(node)) {
            if (node.content.text?.trim()) pushUnique(node);
            continue;
        }
        if (isScriptNode(node)) {
            if (node.content.markdown?.trim()) pushUnique(node);
            continue;
        }
        if (isImageNode(node) || isVideoNode(node) || isAudioNode(node)) {
            if (node.content.source?.trim()) pushUnique(node);
        }
    }

    return result;
}

/** 计算框选圆角虚线外框顶部留白（世界坐标 px），保证顶部节点浮动名称完全落在框内。 */
export function computeSelectionFrameTopPadding(nodeTitleFontSize = 16): number {
    return Math.round(nodeTitleFontSize * 1.4) + 50;
}

/** 计算外扩留白后的框选虚线外框世界坐标矩形。 */
export function expandSelectionFrameBounds(worldBounds: CanvasNodesBounds, nodeTitleFontSize = 16): CanvasNodesBounds {
    const topPadding = computeSelectionFrameTopPadding(nodeTitleFontSize);
    return {
        left: worldBounds.left - CANVAS_SELECTION_FRAME_PADDING_X,
        top: worldBounds.top - topPadding,
        width: worldBounds.width + CANVAS_SELECTION_FRAME_PADDING_X * 2,
        height: worldBounds.height + topPadding + CANVAS_SELECTION_FRAME_PADDING_BOTTOM,
    };
}

/** 计算外扩选区外框左右外侧 `+` 批量连线按钮的屏幕锚点坐标。 */
export function computeSelectionGroupConnectAnchors(
    worldBounds: CanvasNodesBounds,
    viewport: CanvasViewTransform,
    nodeTitleFontSize = 16,
): { leftX: number; rightX: number; centerY: number } {
    const frameBounds = expandSelectionFrameBounds(worldBounds, nodeTitleFontSize);
    const frameLeft = viewport.x + frameBounds.left * viewport.k;
    const frameTop = viewport.y + frameBounds.top * viewport.k;
    const frameWidth = frameBounds.width * viewport.k;
    const frameHeight = frameBounds.height * viewport.k;
    return {
        leftX: frameLeft - CANVAS_SELECTION_GROUP_CONNECT_OFFSET,
        rightX: frameLeft + frameWidth + CANVAS_SELECTION_GROUP_CONNECT_OFFSET,
        centerY: frameTop + frameHeight / 2,
    };
}

/** 计算多选浮动工具栏相对画布容器的防裁切坐标（以外扩后的选区外框顶边为基准）。 */
export function computeSelectionToolbarPosition(input: ComputeSelectionToolbarPositionInput): SelectionToolbarPosition {
    const {
        worldBounds,
        viewport,
        containerWidth,
        containerHeight,
        toolbarWidth,
        toolbarHeight,
        nodeTitleFontSize = 16,
        topInset = 64,
        bottomInset = 72,
        navigationRight = 0,
        horizontalPadding = 12,
    } = input;

    if (
        !Number.isFinite(containerWidth) ||
        !Number.isFinite(containerHeight) ||
        containerWidth <= 0 ||
        containerHeight <= 0 ||
        !Number.isFinite(viewport.k) ||
        viewport.k <= 0
    ) {
        return { visible: false, left: 0, top: 0 };
    }

    const frameBounds = expandSelectionFrameBounds(worldBounds, nodeTitleFontSize);
    const screenLeft = viewport.x + frameBounds.left * viewport.k;
    const screenTop = viewport.y + frameBounds.top * viewport.k;
    const screenRight = screenLeft + frameBounds.width * viewport.k;
    const screenBottom = screenTop + frameBounds.height * viewport.k;

    if (screenRight < 0 || screenLeft > containerWidth || screenBottom < 0 || screenTop > containerHeight) {
        return { visible: false, left: 0, top: 0 };
    }

    const safeToolbarWidth = Number.isFinite(toolbarWidth) ? Math.max(0, toolbarWidth) : 0;
    const safeToolbarHeight = Number.isFinite(toolbarHeight) ? Math.max(0, toolbarHeight) : 0;

    const preferredTop = screenTop - CANVAS_SELECTION_TOOLBAR_GAP - safeToolbarHeight;
    const maxTop = Math.max(topInset, containerHeight - bottomInset - safeToolbarHeight);
    const top = Math.round(Math.max(topInset, Math.min(maxTop, preferredTop)));

    const canAvoidNavigation =
        navigationRight > 0 && containerWidth - (navigationRight + horizontalPadding) - horizontalPadding >= safeToolbarWidth;
    const minLeft = canAvoidNavigation ? Math.max(horizontalPadding, navigationRight + horizontalPadding) : horizontalPadding;
    const maxLeft = Math.max(minLeft, containerWidth - horizontalPadding - safeToolbarWidth);
    const preferredLeft = (screenLeft + screenRight) / 2 - safeToolbarWidth / 2;
    const left = Math.round(Math.max(minLeft, Math.min(maxLeft, preferredLeft)));

    return { visible: true, left, top };
}

/** 阶段 1 预估批量下载总字节数（文本按 UTF-8 编码实算，媒体累加有限正数字节数）。 */
export function estimateBatchDownloadBytes(nodes: readonly CanvasBatchDownloadableNode[]): number {
    let total = 0;
    for (const node of nodes) {
        if (isTextNode(node)) {
            total += UTF8_ENCODER.encode(node.content.text || "").byteLength;
            continue;
        }
        if (isScriptNode(node)) {
            total += UTF8_ENCODER.encode(node.content.markdown || "").byteLength;
            continue;
        }
        const bytes = node.content.bytes;
        if (typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0) {
            total += bytes;
        }
    }
    return total;
}

/** 清洗下载文件名主干，按 Unicode 码点安全截断（不破坏 emoji 代理对）。 */
export function sanitizeBatchDownloadStem(
    rawTitle: string | undefined,
    fallback: string,
    maxLength = CANVAS_BATCH_DOWNLOAD_MAX_STEM_LENGTH,
): string {
    const cleaned = (rawTitle || "")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^\.+|\.+$/g, "")
        .trim();
    const limit = Math.max(1, Math.floor(maxLength));
    const truncated = Array.from(cleaned).slice(0, limit).join("").trim().replace(/^\.+|\.+$/g, "").trim();
    return truncated || fallback;
}

const MIME_TO_EXTENSION: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/bmp": "bmp",
    "image/avif": "avif",
    "image/svg+xml": "svg",
    "image/heic": "heic",
    "image/tiff": "tiff",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-m4v": "m4v",
    "video/ogg": "ogv",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/flac": "flac",
};

function extensionFromMimeType(mimeType?: string): string | undefined {
    const normalized = (mimeType || "").split(";")[0]?.trim().toLowerCase();
    if (!normalized) return undefined;
    if (MIME_TO_EXTENSION[normalized]) return MIME_TO_EXTENSION[normalized];
    if (normalized.startsWith("image/")) return normalized.slice(6).replace(/[^a-z0-9]/g, "") || undefined;
    if (normalized.startsWith("video/")) return normalized.slice(6).replace(/[^a-z0-9]/g, "") || undefined;
    if (normalized.startsWith("audio/")) return normalized.slice(6).replace(/[^a-z0-9]/g, "") || undefined;
    return undefined;
}

function extensionFromSourceUrl(source?: string): string | undefined {
    const trimmed = (source || "").trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("data:")) {
        const mimeMatch = trimmed.match(/^data:([^;,]+)/i);
        return extensionFromMimeType(mimeMatch?.[1]);
    }
    const cleanPath = trimmed.split(/[?#]/)[0] || "";
    const match = cleanPath.match(/\.([a-zA-Z0-9]{2,5})$/);
    return match ? match[1].toLowerCase() : undefined;
}

/** 推导节点导出文件扩展名（水印重编码优先匹配实际 Blob MIME，裁剪音频固定为 wav）。 */
export function inferCanvasNodeDownloadExtension(
    node: CanvasBatchDownloadableNode,
    blobMimeType?: string,
    trimmedAudio?: boolean,
): string {
    if (isTextNode(node)) return "txt";
    if (isScriptNode(node)) return "md";
    if (isAudioNode(node)) {
        if (trimmedAudio) return "wav";
        return (
            extensionFromMimeType(blobMimeType) ||
            extensionFromMimeType(node.content.mimeType) ||
            extensionFromSourceUrl(node.content.source) ||
            "mp3"
        );
    }
    if (isImageNode(node)) {
        return (
            extensionFromMimeType(blobMimeType) ||
            extensionFromMimeType(node.content.mimeType) ||
            extensionFromSourceUrl(node.content.source) ||
            "png"
        );
    }
    return (
        extensionFromMimeType(blobMimeType) ||
        extensionFromMimeType(node.content.mimeType) ||
        extensionFromSourceUrl(node.content.source) ||
        "mp4"
    );
}

/** 大小写不敏感地为批量下载条目去重，重名依次追加 -2、-3 到扩展名前。 */
export function dedupeBatchDownloadFileName(fileName: string, usedLowerCaseNames: Set<string>): string {
    const normalized = fileName.trim();
    if (!usedLowerCaseNames.has(normalized.toLowerCase())) {
        usedLowerCaseNames.add(normalized.toLowerCase());
        return normalized;
    }
    const dotIndex = normalized.lastIndexOf(".");
    const hasExtension = dotIndex > 0 && dotIndex < normalized.length - 1;
    const stem = hasExtension ? normalized.slice(0, dotIndex) : normalized;
    const extension = hasExtension ? normalized.slice(dotIndex) : "";
    let counter = 2;
    while (true) {
        const candidate = `${stem}-${counter}${extension}`;
        const lower = candidate.toLowerCase();
        if (!usedLowerCaseNames.has(lower)) {
            usedLowerCaseNames.add(lower);
            return candidate;
        }
        counter += 1;
    }
}

function padTwo(value: number): string {
    return String(value).padStart(2, "0");
}

/** 生成批量下载 ZIP 归档文件名：${sanitizedTitle}-${suffix}-${YYYYMMDD-HHmmss}.zip。 */
export function buildBatchDownloadArchiveName(
    canvasTitle: string | undefined,
    defaultTitle: string,
    suffix: string,
    now: Date = new Date(),
): string {
    const title = sanitizeBatchDownloadStem(canvasTitle, defaultTitle);
    const cleanSuffix = sanitizeBatchDownloadStem(suffix, "export", 32);
    const stamp = `${now.getFullYear()}${padTwo(now.getMonth() + 1)}${padTwo(now.getDate())}-${padTwo(now.getHours())}${padTwo(now.getMinutes())}${padTwo(now.getSeconds())}`;
    return `${title}-${cleanSuffix}-${stamp}.zip`;
}

/** 将字节数格式化为可读 MB 字符串（保留 1 位小数）。 */
export function formatBatchDownloadSize(bytes: number): string {
    const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    const mb = safeBytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
}

function imageReferenceIdentityKey(reference: { objectStorage?: { url?: string }; url?: string; storageKey?: string; dataUrl?: string }): string {
    return reference.objectStorage?.url || reference.url || reference.storageKey || reference.dataUrl || "";
}

function isMissingImageObjectStorage(reference: ReferenceImage): boolean {
    return !reference.objectStorage?.url;
}

function isMissingAudioObjectStorage(reference: ReferenceAudio): boolean {
    return (
        !/^https?:\/\//i.test(reference.objectStorage?.url || "") ||
        reference.trimStartMs !== undefined ||
        reference.trimEndMs !== undefined
    );
}

/** 依据原始参考音频的全部候选身份键（含裁剪区间）构建上传结果映射表。 */
export function indexUploadedAudioReferences(
    originals: readonly ReferenceAudio[],
    uploaded: readonly ReferenceAudio[],
): Map<string, ReferenceAudio> {
    const map = new Map<string, ReferenceAudio>();
    originals.forEach((orig, index) => {
        const next = uploaded[index];
        if (!next) return;
        audioReferenceIdentityKeys(orig).forEach((key) => {
            if (!map.has(key)) map.set(key, next);
        });
    });
    return map;
}

/** 按参考音频的全部候选身份键匹配已上传/已裁剪结果，任一候选键命中即替换。 */
export function resolveUploadedAudioReference(
    audio: ReferenceAudio,
    uploadedByKey: ReadonlyMap<string, ReferenceAudio>,
): ReferenceAudio {
    for (const key of audioReferenceIdentityKeys(audio)) {
        const matched = uploadedByKey.get(key);
        if (matched) return matched;
    }
    return audio;
}

/** 整组执行视频节点提示词前置校验：仅单视频操作（超分/深度动作捕捉）允许空提示词。 */
export function isBatchVideoPromptSatisfied(
    prompt: string,
    videoGenerationMode?: VideoGenerationMode | null,
): boolean {
    return Boolean(prompt.trim()) || isSingleVideoMode(videoGenerationMode ?? undefined);
}

/** 汇总整批可执行计划中尚未上传对象存储的参考图与参考音频并去重（保留不同音频裁剪区间）。 */
export function collectBatchMissingReferences(plans: readonly BatchReferencePlan[]): {
    missingImages: ReferenceImage[];
    missingAudios: ReferenceAudio[];
} {
    const imageKeys = new Set<string>();
    const missingImages: ReferenceImage[] = [];
    const audioKeys = new Set<string>();
    const missingAudios: ReferenceAudio[] = [];

    for (const plan of plans) {
        for (const image of plan.referenceImages || []) {
            if (!isMissingImageObjectStorage(image)) continue;
            const key = imageReferenceIdentityKey(image) || image.id;
            if (imageKeys.has(key)) continue;
            imageKeys.add(key);
            missingImages.push(image);
        }
        for (const audio of plan.referenceAudios || []) {
            if (!isMissingAudioObjectStorage(audio)) continue;
            const keys = audioReferenceIdentityKeys(audio);
            if (keys.some((key) => audioKeys.has(key))) continue;
            keys.forEach((key) => audioKeys.add(key));
            missingAudios.push(audio);
        }
    }

    return { missingImages, missingAudios };
}
