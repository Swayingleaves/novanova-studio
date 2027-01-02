import type { Asset } from "@/features/assets/stores/use-asset-store";
import { imageReferenceLabel } from "@/features/generation/lib/image-reference-prompt";
import { seedanceReferenceLabel } from "@/features/generation/lib/seedance-video";
import { translateMessage as translate } from "@/features/locale/translate";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { isAssetCardNode, isAudioNode, isImageNode, isScriptNode, isTextNode, isVideoCompositionNode, isVideoNode } from "../domain/canvas-node";
import type { CanvasConnection, CanvasNode } from "../types";
import {
    resolveAssetCardOutputs,
    resolveAssetCardSnapshot,
    type AssetCardReferenceOptions,
} from "./asset-card-references";
import { audioReferenceIdentityKeys } from "./audio-references";
import { audioNodeTrimRange } from "./audio-trim";

export type CanvasResourceKind = "image" | "video" | "text" | "audio";

export type CanvasResourceReference = {
    id: string;
    nodeId: string;
    kind: CanvasResourceKind;
    label: string;
    title: string;
    durationMs?: number;
    bytes?: number;
    previewUrl?: string;
    storageKey?: string;
    objectStorage?: ObjectStorageFile;
    trimStartMs?: number;
    trimEndMs?: number;
    text?: string;
    active: boolean;
};

export type GraphIndex = {
    nodeById: Map<string, CanvasNode>;
    parentNodesById: Map<string, CanvasNode[]>;
    childNodesById: Map<string, CanvasNode[]>;
};

export function buildCanvasResourceReferences(
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    contextNodeId?: string | null,
    options?: AssetCardReferenceOptions,
): CanvasResourceReference[] {
    if (!contextNodeId) return mapReferences(nodes, false, options);

    // 已引用资产按连线解析顺序置于候选列表前部，保证与参考内容区域的编号顺序一致。
    const targetNode = options?.targetNode ?? nodes.find((node) => node.id === contextNodeId);
    const resolvedOptions = { ...options, targetNode };
    const referencedNodes = getMentionResourceNodes(contextNodeId, nodes, connections, resolvedOptions.assets);
    const referencedIds = new Set(referencedNodes.map((node) => node.id));
    const orderedNodes = [...referencedNodes, ...nodes.filter((node) => !referencedIds.has(node.id))];
    return mapReferences(orderedNodes, (node) => referencedIds.has(node.id), resolvedOptions);
}

export type CanvasPendingMediaReference = {
    id: string;
    nodeId: string;
    kind: Exclude<CanvasResourceKind, "text">;
    title: string;
    /** 是否存在从该上游节点直接连入目标节点的连线；合成节点展开的间接上游不可直接断开。 */
    canRemove: boolean;
};

export function buildNodeMentionReferences(
    node: CanvasNode,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    options?: AssetCardReferenceOptions,
): CanvasResourceReference[] {
    const resolvedOptions = { ...options, targetNode: options?.targetNode ?? node };
    return mapReferences(getMentionResourceNodes(node.id, nodes, connections, resolvedOptions.assets), true, resolvedOptions);
}

/** 提取已直接连入目标节点、但尚无可用媒体内容的占位上游节点，仅用于界面提示，不参与报价与生成。 */
export function buildPendingMediaReferences(
    node: CanvasNode,
    nodes: CanvasNode[],
    connections: CanvasConnection[],
    options?: AssetCardReferenceOptions,
): CanvasPendingMediaReference[] {
    const graph = buildGraphIndex(nodes, connections);
    const directParents = graph.parentNodesById.get(node.id) || [];
    const directParentIds = new Set(directParents.map((parentNode) => parentNode.id));
    const upstreamNodes = directParents.flatMap((parentNode) => {
        if (isVideoCompositionNode(parentNode)) {
            return parentNode.composition.inputVideoNodeIds
                .map((inputNodeId) => graph.nodeById.get(inputNodeId))
                .filter((inputNode): inputNode is CanvasNode => Boolean(inputNode));
        }
        return [parentNode];
    });

    const pending: CanvasPendingMediaReference[] = [];
    uniqueNodes(upstreamNodes)
        .filter((upstreamNode) => upstreamNode.id !== node.id)
        .forEach((upstreamNode) => {
            const canRemove = directParentIds.has(upstreamNode.id);
            if (isImageNode(upstreamNode) && !upstreamNode.content.source) {
                pending.push({ id: upstreamNode.id, nodeId: upstreamNode.id, kind: "image", title: upstreamNode.title || "", canRemove });
                return;
            }
            if (isVideoNode(upstreamNode) && !upstreamNode.content.source) {
                pending.push({ id: upstreamNode.id, nodeId: upstreamNode.id, kind: "video", title: upstreamNode.title || "", canRemove });
                return;
            }
            if (isAudioNode(upstreamNode) && !upstreamNode.content.source) {
                pending.push({ id: upstreamNode.id, nodeId: upstreamNode.id, kind: "audio", title: upstreamNode.title || "", canRemove });
                return;
            }
            if (isAssetCardNode(upstreamNode)) {
                // 基于资产卡快照本身判定是否为空，避免因当前目标模式、音频能力或勾选过滤而被误报为无可用内容。
                const snapshot = resolveAssetCardSnapshot(upstreamNode, options?.assets);
                const hasAnySnapshotContent = Boolean(
                    snapshot.portraitCover?.source ||
                        snapshot.fourViewSheet?.source ||
                        snapshot.threeViewSheet?.source ||
                        snapshot.sceneViews.panorama?.source ||
                        snapshot.sceneViews.frontView?.source ||
                        snapshot.sceneViews.sideView?.source ||
                        snapshot.sceneViews.topView?.source ||
                        snapshot.voice?.url ||
                        snapshot.plainText.trim(),
                );
                if (!hasAnySnapshotContent) {
                    pending.push({ id: upstreamNode.id, nodeId: upstreamNode.id, kind: "image", title: snapshot.title || upstreamNode.title || "", canRemove });
                }
            }
        });
    return pending;
}

export function buildNodeGenerationReferences(node: CanvasNode): CanvasResourceReference[] {
    if (!isImageNode(node) && !isVideoNode(node) && !isAudioNode(node)) return [];

    const countByKind: Record<"image" | "video", number> = { image: 0, video: 0 };
    const persistedReferences: Array<{ reference: string; objectStorage?: { url: string; key: string; mimeType: string }; forcedKind?: "video" }> = isAudioNode(node)
        ? [
              ...(node.content.references || []).map((reference) => ({
                  reference,
                  objectStorage: findObjectStorage(node.content.referenceObjectStorages || [], reference),
              })),
              ...(node.content.videoReferences || []).map((reference) => ({
                  reference,
                  objectStorage: findObjectStorage(node.content.videoReferenceObjectStorages || [], reference),
                  forcedKind: "video" as const,
              })),
          ]
        : [
              ...node.generation.references.map((reference) => ({ reference, objectStorage: findObjectStorage(node.generation.referenceObjectStorages, reference) })),
              ...(isVideoNode(node) ? (node.generation.videoReferences || []).map((reference) => ({ reference, objectStorage: findObjectStorage(node.generation.videoReferenceObjectStorages || [], reference), forcedKind: "video" as const })) : []),
          ];
    const mediaReferences: CanvasResourceReference[] = persistedReferences.flatMap(({ reference, objectStorage, forcedKind }, index) => {
        const previewUrl = objectStorage?.url || (reference.startsWith("http") || reference.startsWith("data:") ? reference : "");
        if (!previewUrl) return [];

        const kind = forcedKind || objectStorage?.mimeType.startsWith("video/") || /^(?:video:|.*\.(mp4|webm|mov|m4v)(?:[?#]|$))/i.test(reference) ? "video" : "image";
        countByKind[kind] += 1;
        const label = kind === "image" ? translate("canvas.reference", { value0: countByKind.image }) : translate("canvas.referenceVideo_8d15ff", { value0: countByKind.video });
        return [
            {
                id: `${node.id}-generation-reference-${index}`,
                nodeId: `${node.id}-generation-reference-${index}`,
                kind,
                label,
                title: label,
                previewUrl,
                storageKey: objectStorage?.key,
                active: true,
            },
        ];
    });
    return [
        ...mediaReferences,
        ...(isVideoNode(node) || isAudioNode(node)
            ? ((isAudioNode(node) ? node.content.audioReferences : node.generation.audioReferences) || []).map((audio, index) => ({
                  id: audio.id,
                  nodeId: `${node.id}-audio-reference-${index}`,
                  kind: "audio" as const,
                  label: translate("canvas.audio_770332", { value0: index + 1 }),
                  title: audio.name,
                  previewUrl: audio.url,
                  storageKey: audio.storageKey,
                  objectStorage: audio.objectStorage,
                  trimStartMs: audio.trimStartMs,
                  trimEndMs: audio.trimEndMs,
                  durationMs: audio.durationMs,
                  bytes: audio.bytes,
                  active: true,
              }))
            : []),
    ];
}

function findObjectStorage(files: Array<{ url: string; key: string; mimeType: string }>, reference: string) {
    const key = reference.replace(/^(?:image|video):/, "");
    return files.find((file) => file.url === reference || file.key === key);
}

export function getMentionResourceNodes(nodeId: string, nodes: CanvasNode[], connections: CanvasConnection[], assets?: readonly Asset[]): CanvasNode[] {
    return resolveContextResourceNodes(nodeId, buildGraphIndex(nodes, connections), true, assets);
}

export function getGenerationResourceNodes(nodeId: string, nodes: CanvasNode[], connections: CanvasConnection[], assets?: readonly Asset[]): CanvasNode[] {
    return resolveContextResourceNodes(nodeId, buildGraphIndex(nodes, connections), false, assets);
}

export function getGenerationResourceNodesFromIndex(nodeId: string, graph: GraphIndex, assets?: readonly Asset[]): CanvasNode[] {
    return resolveContextResourceNodes(nodeId, graph, false, assets);
}

export function labelForKind(kind: CanvasResourceKind, index: number) {
    if (kind === "audio") return translate("canvas.audio_770332", { value0: index + 1 });
    if (kind === "image") return imageReferenceLabel(index);
    if (kind === "video") return seedanceReferenceLabel("video", index);
    return translate("canvas.text_923647", { value0: index + 1 });
}

function resolveContextResourceNodes(nodeId: string, graph: GraphIndex, includeSelf: boolean, assets?: readonly Asset[]): CanvasNode[] {
    const directResources = readDirectResourceInputs(nodeId, graph, assets);
    if (directResources.length) return directResources;

    const currentNode = graph.nodeById.get(nodeId);
    return includeSelf && currentNode && resolveResourceKind(currentNode, assets) ? [currentNode] : [];
}

function readDirectResourceInputs(nodeId: string, graph: GraphIndex, assets?: readonly Asset[]): CanvasNode[] {
    const resources = (graph.parentNodesById.get(nodeId) || []).flatMap((node) => {
        if (isVideoCompositionNode(node)) {
            return node.composition.inputVideoNodeIds
                .map((inputNodeId) => graph.nodeById.get(inputNodeId))
                .filter((inputNode): inputNode is CanvasNode => Boolean(inputNode && resolveResourceKind(inputNode, assets)));
        }
        return resolveResourceKind(node, assets) ? [node] : [];
    });
    return uniqueNodes(resources);
}

function mapReferences(
    nodes: CanvasNode[],
    active: boolean | ((node: CanvasNode) => boolean) = false,
    options?: AssetCardReferenceOptions,
): CanvasResourceReference[] {
    const countByKind: Record<CanvasResourceKind, number> = { image: 0, video: 0, text: 0, audio: 0 };
    const references: CanvasResourceReference[] = [];
    const audioKeys = new Set<string>();

    uniqueNodes(nodes).forEach((node) => {
        const isActive = typeof active === "function" ? active(node) : active;
        if (isAssetCardNode(node)) {
            const outputs = resolveAssetCardOutputs(node, options);
            outputs.images.forEach((item) => {
                const label = labelForKind("image", countByKind.image);
                countByKind.image += 1;
                references.push({
                    id: item.id,
                    nodeId: node.id,
                    kind: "image",
                    label,
                    title: item.title,
                    previewUrl: item.image.dataUrl,
                    storageKey: item.image.storageKey,
                    objectStorage: item.image.objectStorage,
                    active: isActive,
                });
            });
            if (outputs.audio) {
                const keys = audioReferenceIdentityKeys({
                    id: outputs.audio.id,
                    storageKey: outputs.audio.audio.storageKey,
                    objectStorage: outputs.audio.audio.objectStorage,
                    previewUrl: outputs.audio.audio.url,
                    durationMs: outputs.audio.audio.durationMs,
                });
                if (!keys.some((key) => audioKeys.has(key))) {
                    keys.forEach((key) => audioKeys.add(key));
                    const label = labelForKind("audio", countByKind.audio);
                    countByKind.audio += 1;
                    references.push({
                        id: outputs.audio.id,
                        nodeId: node.id,
                        kind: "audio",
                        label,
                        title: outputs.audio.title,
                        previewUrl: outputs.audio.audio.url,
                        storageKey: outputs.audio.audio.storageKey,
                        objectStorage: outputs.audio.audio.objectStorage,
                        durationMs: outputs.audio.audio.durationMs,
                        bytes: outputs.audio.audio.bytes,
                        active: isActive,
                    });
                }
            }
            if (!outputs.images.length && !outputs.audio && (outputs.text || outputs.snapshot.plainText)) {
                const textContent = (outputs.snapshot.plainText || outputs.text).trim();
                if (textContent) {
                    const label = labelForKind("text", countByKind.text);
                    countByKind.text += 1;
                    references.push({
                        id: node.id,
                        nodeId: node.id,
                        kind: "text",
                        label,
                        title: outputs.snapshot.title || label,
                        text: textContent,
                        active: isActive,
                    });
                }
            }
            return;
        }

        const kind = resolveResourceKind(node, options?.assets);
        if (!kind) return;
        if (isAudioNode(node)) {
            const trim = audioNodeTrimRange(node.content);
            const isTrimmed = trim.startMs > 0 || trim.endMs < trim.originalDurationMs;
            const keys = audioReferenceIdentityKeys({ id: node.id, storageKey: node.content.storageKey, objectStorage: node.content.objectStorage, previewUrl: node.content.source, trimStartMs: isTrimmed ? trim.startMs : undefined, trimEndMs: isTrimmed ? trim.endMs : undefined, durationMs: trim.durationMs });
            if (keys.some((key) => audioKeys.has(key))) return;
            keys.forEach((key) => audioKeys.add(key));
        }

        const label = labelForKind(kind, countByKind[kind]);
        countByKind[kind] += 1;
        references.push({
            id: node.id,
            nodeId: node.id,
            kind,
            label,
            title: node.title || label,
            previewUrl: readPreviewUrl(node, options?.assets),
            storageKey: isAudioNode(node) || isVideoNode(node) ? node.content.storageKey : undefined,
            objectStorage: isAudioNode(node) || isVideoNode(node) ? node.content.objectStorage : undefined,
            trimStartMs: isAudioNode(node) && audioNodeTrimRange(node.content).startMs > 0 ? audioNodeTrimRange(node.content).startMs : undefined,
            trimEndMs: isAudioNode(node) && audioNodeTrimRange(node.content).endMs < audioNodeTrimRange(node.content).originalDurationMs ? audioNodeTrimRange(node.content).endMs : undefined,
            durationMs: isAudioNode(node) ? audioNodeTrimRange(node.content).durationMs : isVideoNode(node) ? node.content.durationMilliseconds : undefined,
            text: kind === "text" ? readTextContent(node, options?.assets) : undefined,
            active: isActive,
        });
    });

    return references;
}

export function buildGraphIndex(nodes: CanvasNode[], connections: CanvasConnection[]): GraphIndex {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const parentNodesById = new Map<string, CanvasNode[]>();
    const childNodesById = new Map<string, CanvasNode[]>();

    for (const connection of connections) {
        const sourceNode = nodeById.get(connection.source.nodeId);
        const targetNode = nodeById.get(connection.target.nodeId);
        if (!sourceNode || !targetNode) continue;
        appendLinkedNode(parentNodesById, targetNode.id, sourceNode);
        appendLinkedNode(childNodesById, sourceNode.id, targetNode);
    }

    return { nodeById, parentNodesById, childNodesById };
}

function appendLinkedNode(targetMap: Map<string, CanvasNode[]>, key: string, node: CanvasNode): void {
    const linkedNodes = targetMap.get(key);
    if (linkedNodes) linkedNodes.push(node);
    else targetMap.set(key, [node]);
}

function resolveResourceKind(node: CanvasNode, assets?: readonly Asset[]): CanvasResourceKind | null {
    if (isAudioNode(node) && node.content.source) return "audio";
    if (isImageNode(node) && node.content.source) return "image";
    if (isAssetCardNode(node)) {
        const outputs = resolveAssetCardOutputs(node, { assets });
        if (outputs.images.length) return "image";
        if (outputs.text || outputs.snapshot.plainText) return "text";
        if (outputs.audio) return "audio";
        return null;
    }
    if (isVideoNode(node) && node.content.source) return "video";
    if (isTextNode(node) && readTextContent(node, assets)) return "text";
    if (isScriptNode(node) && node.content.markdown.trim()) return "text";
    return null;
}

function readPreviewUrl(node: CanvasNode, assets?: readonly Asset[]): string | undefined {
    if (isAssetCardNode(node)) return resolveAssetCardSnapshot(node, assets).portraitCover?.source;
    return isAudioNode(node) || isImageNode(node) || isVideoNode(node) ? node.content.source : undefined;
}

function readTextContent(node: CanvasNode, assets?: readonly Asset[]): string {
    if (isTextNode(node)) return node.content.text.trim();
    if (isScriptNode(node)) return node.content.markdown.trim();
    if (isAssetCardNode(node)) {
        return resolveAssetCardSnapshot(node, assets).plainText;
    }
    return isImageNode(node) || isVideoNode(node) ? node.generation.prompt.trim() : "";
}

function uniqueNodes(nodes: CanvasNode[]): CanvasNode[] {
    const seen = new Set<string>();
    return nodes.filter((node) => {
        if (seen.has(node.id)) return false;
        seen.add(node.id);
        return true;
    });
}
