import type { ComicDramaAsset, ComicDramaAssetType, ComicDramaAssetVersion, ComicDramaMediaResult, ComicDramaShot } from "../types";

/** 与服务端实际参考图选择顺序一致的预览条目。 */
export type ShotReferencePreviewItem = {
    key: string;
    sourceType: "shot" | "assetVersion";
    sourceId: string;
    assetType: ComicDramaAssetType | "storyboard";
    mediaId?: string;
    storageKey?: string;
    url: string;
    name: string;
};

/** 从媒体条目中读取有效图片位置信息。 */
function readImageLocation(value: unknown): { storageKey?: string; url: string } | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Record<string, unknown>;
    const storageKey = typeof item.storageKey === "string" && item.storageKey.trim() ? item.storageKey.trim() : undefined;
    const url = typeof item.url === "string" && item.url.trim() ? item.url.trim() : "";
    if (!storageKey && !url) return null;
    return { storageKey, url };
}

/** 与服务端一致，仅使用非空地址或存储键判定图片是否有效。 */
function hasImageLocation(value: unknown): boolean {
    return readImageLocation(value) !== null;
}

/** 优先采用版本，再按创建时间和媒体标识选择；选中结果无效时不改选其他生成版本。 */
function pickSelectedGeneratedImage(media: ComicDramaMediaResult[], targetType: string, targetId: string): { mediaId: string; storageKey?: string; url: string } | null {
    const selected = media
        .filter((item) => item.targetType === targetType && item.targetId === targetId && item.mediaType === "image" && (item.status === "completed" || item.status === "needsUpdate"))
        .sort((left, right) => Number(right.adopted) - Number(left.adopted) || Date.parse(right.createdAt || "") - Date.parse(left.createdAt || "") || left.id.localeCompare(right.id))[0];
    if (!selected) return null;
    const items = selected.resultData.items;
    const loc = readImageLocation(selected.resultData.item ?? (Array.isArray(items) ? items[0] : undefined));
    return loc ? { mediaId: selected.id, ...loc } : null;
}

/** 读取资产版本上传参考图的首张有效预览地址。 */
export function readAssetVersionReferenceImageUrl(version?: ComicDramaAssetVersion | null): string {
    if (!version || !Array.isArray(version.referenceMedia)) return "";
    for (const item of version.referenceMedia) {
        if (!item || typeof item !== "object") continue;
        const url = (item as Record<string, unknown>).url;
        if (typeof url === "string" && url.trim()) return url.trim();
    }
    return "";
}

/** 按服务端实际选择规则收集预览列表：分镜首帧图置首，随后按绑定顺序收集资产版本生成图或首张有效上传图。 */
export function collectShotReferenceImages(
    shot: ComicDramaShot,
    media: ComicDramaMediaResult[],
    versions: ComicDramaAssetVersion[],
    assets: ComicDramaAsset[] = [],
): ShotReferencePreviewItem[] {
    const versionsById = new Map(versions.map((version) => [version.id, version]));
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
    const result: ShotReferencePreviewItem[] = [];

    const shotFrame = pickSelectedGeneratedImage(media, "shot", shot.id);
    if (shotFrame) {
        result.push({
            key: `shot:${shot.id}`,
            sourceType: "shot",
            sourceId: shot.id,
            assetType: "storyboard",
            mediaId: shotFrame.mediaId,
            storageKey: shotFrame.storageKey,
            url: shotFrame.url,
            name: `镜头 #${shot.shotNumber} 首帧`,
        });
    }

    for (const versionId of shot.assetVersionIds || []) {
        const version = versionsById.get(versionId);
        const asset = version ? assetsById.get(version.assetId) : undefined;
        const assetType: ComicDramaAssetType = asset?.assetType || "character";
        const name = asset?.name || version?.versionName || versionId;
        const generated = pickSelectedGeneratedImage(media, "assetVersion", versionId);
        if (generated) {
            result.push({
                key: `assetVersion:${versionId}`,
                sourceType: "assetVersion",
                sourceId: versionId,
                assetType,
                mediaId: generated.mediaId,
                storageKey: generated.storageKey,
                url: generated.url,
                name,
            });
            continue;
        }
        const uploaded = version?.referenceMedia?.map(readImageLocation).find((loc) => loc !== null);
        if (uploaded) {
            result.push({
                key: `assetVersion:${versionId}`,
                sourceType: "assetVersion",
                sourceId: versionId,
                assetType,
                storageKey: uploaded.storageKey,
                url: uploaded.url,
                name,
            });
        }
    }

    return result;
}

/** 按服务端实际选择规则计数：分镜图在前，每个资产选择生成图或首张有效上传图。 */
export function countShotReferenceImages(shot: ComicDramaShot, media: ComicDramaMediaResult[], versions: ComicDramaAssetVersion[]): number {
    return collectShotReferenceImages(shot, media, versions).length;
}
