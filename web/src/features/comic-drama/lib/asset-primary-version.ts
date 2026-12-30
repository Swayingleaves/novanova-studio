import type { ComicDramaAssetVersion, ComicDramaMediaResult } from "../types";

function hasMediaUrl(media?: ComicDramaMediaResult | null): boolean {
    if (!media || media.mediaType !== "image") return false;
    if (media.status !== "completed" && media.status !== "needsUpdate") return false;
    const item = (media.resultData?.item as Record<string, unknown> | undefined)
        ?? (Array.isArray(media.resultData?.items) ? (media.resultData.items[0] as Record<string, unknown> | undefined) : undefined);
    if (!item) return false;
    return Boolean(item.url || item.previewUrl || item.publicUrl || item.storageKey || item.objectKey);
}

function mediaUrlOf(media?: ComicDramaMediaResult | null): string {
    if (!media) return "";
    const item = (media.resultData?.item as Record<string, unknown> | undefined)
        ?? (Array.isArray(media.resultData?.items) ? (media.resultData.items[0] as Record<string, unknown> | undefined) : undefined);
    if (!item) return "";
    return String(item.url || item.previewUrl || item.publicUrl || "");
}

function referenceImageUrlOf(version?: ComicDramaAssetVersion | null): string {
    const refs = version?.referenceMedia;
    if (!Array.isArray(refs) || refs.length === 0) return "";
    for (const ref of refs) {
        const record = ref as Record<string, unknown>;
        const url = String(record.url || record.previewUrl || record.publicUrl || "");
        if (url || record.storageKey || record.objectKey) {
            return url;
        }
    }
    return "";
}

function hasAnyReferenceMedia(version?: ComicDramaAssetVersion | null): boolean {
    const refs = version?.referenceMedia;
    if (!Array.isArray(refs) || refs.length === 0) return false;
    return refs.some((ref) => {
        const record = ref as Record<string, unknown>;
        return Boolean(record.url || record.previewUrl || record.publicUrl || record.storageKey || record.objectKey);
    });
}

function findLatestImageMedia(versionId: string, mediaList: ComicDramaMediaResult[]): ComicDramaMediaResult | undefined {
    let best: ComicDramaMediaResult | undefined;
    for (const media of mediaList) {
        if (media.targetType !== "assetVersion" || media.targetId !== versionId) continue;
        if (!hasMediaUrl(media)) continue;
        if (!best) {
            best = media;
            continue;
        }
        const adoptedDiff = Number(Boolean(media.adopted)) - Number(Boolean(best.adopted));
        if (adoptedDiff > 0) {
            best = media;
        } else if (adoptedDiff === 0 && (media.updatedAt || media.createdAt || "") > (best.updatedAt || best.createdAt || "")) {
            best = media;
        }
    }
    return best;
}

function isVersionGenerating(versionId: string, mediaList: ComicDramaMediaResult[]): boolean {
    return mediaList.some((media) =>
        media.targetType === "assetVersion"
        && media.targetId === versionId
        && media.mediaType === "image"
        && (media.status === "queued" || media.status === "processing"));
}

/**
 * 解析单一资产的主载体（严格镜像后端 listPreferredReusableAssetVersions 优先级）：
 * 非归档 -> 有可用图（生成图或参考图） -> 正在生成中 -> variantType === 'default' -> 最新创建时间 -> id。
 */
export function resolvePrimaryAssetVersion(
    versions: ComicDramaAssetVersion[],
    mediaList: ComicDramaMediaResult[] = [],
): ComicDramaAssetVersion | null {
    const active = versions.filter((v) => v.status !== "archived");
    if (active.length === 0) return null;
    if (active.length === 1) return active[0];
    const ranked = [...active].sort((a, b) => {
        const aHasImg = Boolean(findLatestImageMedia(a.id, mediaList) || hasAnyReferenceMedia(a));
        const bHasImg = Boolean(findLatestImageMedia(b.id, mediaList) || hasAnyReferenceMedia(b));
        if (aHasImg !== bHasImg) return aHasImg ? -1 : 1;

        const aGen = isVersionGenerating(a.id, mediaList);
        const bGen = isVersionGenerating(b.id, mediaList);
        if (aGen !== bGen) return aGen ? -1 : 1;

        const aDefault = a.variantType === "default";
        const bDefault = b.variantType === "default";
        if (aDefault !== bDefault) return aDefault ? -1 : 1;

        const aTime = a.createdAt || a.updatedAt || "";
        const bTime = b.createdAt || b.updatedAt || "";
        if (aTime !== bTime) return bTime.localeCompare(aTime);
        return a.id.localeCompare(b.id);
    });
    return ranked[0];
}

/** 解析单个资产的主展示图（兼容老项目多版本下图片挂在非默认旧版本的情况）。 */
export function resolveAssetPrimaryImageUrl(
    versions: ComicDramaAssetVersion[],
    mediaList: ComicDramaMediaResult[] = [],
): { url: string; version: ComicDramaAssetVersion | null; media?: ComicDramaMediaResult } {
    const primary = resolvePrimaryAssetVersion(versions, mediaList);
    if (!primary) return { url: "", version: null };
    const media = findLatestImageMedia(primary.id, mediaList);
    if (media) {
        const url = mediaUrlOf(media);
        if (url) return { url, version: primary, media };
    }
    const refUrl = referenceImageUrlOf(primary);
    return { url: refUrl, version: primary, media };
}

/** 判断某资产名下任一（含存量历史旧版本）载体是否已被目标镜头绑定，防止重复关联。 */
export function hasAnyLinkedVersionForAsset(
    assetVersions: ComicDramaAssetVersion[],
    linkedVersionIds: string[],
): boolean {
    if (!assetVersions.length || !linkedVersionIds.length) return false;
    const linkedSet = new Set(linkedVersionIds);
    return assetVersions.some((v) => linkedSet.has(v.id));
}
