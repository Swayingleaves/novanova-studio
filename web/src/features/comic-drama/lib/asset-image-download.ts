import type {
    ComicDramaAsset,
    ComicDramaAssetVersion,
    ComicDramaMediaResult,
} from "../types";
import { resolvePrimaryAssetVersion } from "./asset-primary-version";

/** 资产图片下载所需的可定位来源信息。 */
export type AssetImageSource = {
    url: string;
    storageKey?: string;
    mimeType?: string;
};

/** 关联了所属资产与版本的可下载图片条目。 */
export type DownloadableAssetImage = {
    asset: ComicDramaAsset;
    version: ComicDramaAssetVersion;
    source: AssetImageSource;
};

const MIME_EXTENSION_MAP: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
};

const VALID_URL_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"]);

/** 从任意结构化对象中提取可用的 url、storageKey 与 mimeType。 */
function extractSourceFromRecord(raw: unknown): AssetImageSource | null {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const url = typeof item.url === "string" ? item.url.trim() : "";
    const storageKey = typeof item.storageKey === "string" && item.storageKey.trim()
        ? item.storageKey.trim()
        : undefined;
    const mimeType = typeof item.mimeType === "string" && item.mimeType.trim()
        ? item.mimeType.trim()
        : undefined;
    if (!url && !storageKey) return null;
    return { url, storageKey, mimeType };
}

/**
 * 解析单个资产版本的图片下载来源。
 * 优先读取已完成或待更新的 AI 生成图，未命中时回退手动上传的参考图。
 */
export function resolveAssetVersionImageSource(
    version: ComicDramaAssetVersion,
    media: ComicDramaMediaResult[],
): AssetImageSource | null {
    const matched = media.find((item) => item.targetType === "assetVersion"
        && item.targetId === version.id
        && (item.status === "completed" || item.status === "needsUpdate"));
    if (matched) {
        const resultData = matched.resultData;
        const items = Array.isArray(resultData?.items) ? resultData.items : [];
        const candidate = resultData?.item && typeof resultData.item === "object"
            ? resultData.item
            : items[0];
        const generatedSource = extractSourceFromRecord(candidate);
        if (generatedSource) return generatedSource;
    }

    if (Array.isArray(version.referenceMedia)) {
        for (const item of version.referenceMedia) {
            const refSource = extractSourceFromRecord(item);
            if (refSource) return refSource;
        }
    }
    return null;
}

/** 按主载体优先级读取资产当前主展示图对应的可下载条目，确保与卡片缩略图一致。 */
export function resolveAssetPrimaryImage(
    asset: ComicDramaAsset,
    versions: ComicDramaAssetVersion[],
    media: ComicDramaMediaResult[],
): DownloadableAssetImage | null {
    const primary = resolvePrimaryAssetVersion(versions, media);
    if (primary) {
        const primarySource = resolveAssetVersionImageSource(primary, media);
        if (primarySource) {
            return { asset, version: primary, source: primarySource };
        }
    }
    for (const version of versions) {
        const source = resolveAssetVersionImageSource(version, media);
        if (source) {
            return { asset, version, source };
        }
    }
    return null;
}

/** 收集指定资产列表下每个资产的主展示图条目（每项资产最多 1 张）。 */
export function collectDownloadableAssetImages(
    assets: ComicDramaAsset[],
    versionsByAsset: Record<string, ComicDramaAssetVersion[]>,
    media: ComicDramaMediaResult[],
): DownloadableAssetImage[] {
    const collected: DownloadableAssetImage[] = [];
    for (const asset of assets) {
        const primary = resolveAssetPrimaryImage(asset, versionsByAsset[asset.id] || [], media);
        if (primary) {
            collected.push(primary);
        }
    }
    return collected;
}

/** 清洗文件名片段中的空白、首尾点号及系统非法字符。 */
export function sanitizeFileNameSegment(value: string, fallback: string): string {
    const cleaned = value
        .trim()
        .replace(/^\.+|\.+$/g, "")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .trim();
    return cleaned || fallback;
}

/** 优先根据 MIME 类型推断图片后缀，其次解析 URL 路径后缀，最后回退 png。 */
export function inferImageExtension(mimeType?: string, url?: string): string {
    const normalizedMime = mimeType?.split(";")[0]?.trim().toLowerCase() || "";
    if (normalizedMime && MIME_EXTENSION_MAP[normalizedMime]) {
        return MIME_EXTENSION_MAP[normalizedMime];
    }

    const rawUrl = url?.trim() || "";
    if (rawUrl && !rawUrl.startsWith("data:")) {
        const pathOnly = rawUrl.split(/[?#]/)[0] || "";
        const dotIndex = pathOnly.lastIndexOf(".");
        const slashIndex = pathOnly.lastIndexOf("/");
        if (dotIndex > slashIndex && dotIndex >= 0) {
            const ext = pathOnly.slice(dotIndex + 1).toLowerCase();
            if (VALID_URL_EXTENSIONS.has(ext)) {
                return ext === "jpeg" ? "jpg" : ext;
            }
        }
    }
    return "png";
}

/** 构造安全的资产图片下载文件名（默认仅使用纯资产名）。 */
export function buildAssetImageFileName(
    assetName: string,
    _versionName: string | undefined,
    mimeType?: string,
    url?: string,
): string {
    const safeAssetName = sanitizeFileNameSegment(assetName, "asset");
    return `${safeAssetName}.${inferImageExtension(mimeType, url)}`;
}

/** 为 ZIP 包内重名路径追加递增序号后缀，避免条目互相覆盖。 */
export function dedupeZipEntryName(path: string, used: Set<string>): string {
    if (!used.has(path)) {
        used.add(path);
        return path;
    }

    const slashIndex = path.lastIndexOf("/");
    const dir = slashIndex >= 0 ? path.slice(0, slashIndex + 1) : "";
    const fileName = slashIndex >= 0 ? path.slice(slashIndex + 1) : path;
    const dotIndex = fileName.lastIndexOf(".");
    const stem = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
    const ext = dotIndex > 0 ? fileName.slice(dotIndex) : "";

    let index = 2;
    let candidate = `${dir}${stem}-${index}${ext}`;
    while (used.has(candidate)) {
        index += 1;
        candidate = `${dir}${stem}-${index}${ext}`;
    }
    used.add(candidate);
    return candidate;
}
