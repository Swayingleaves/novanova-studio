import { uploadImage, type UploadedImage } from "@/features/storage/services/image-storage";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { serverGet, serverPost } from "./server-request";

export type ReferenceLibraryType = "pose" | "costume" | "portrait" | "character" | "prop" | "scene";
export type PoseRenderMode = "model" | "depth";
export type CostumeStyleGroup = "all" | "realistic" | "anime";

export type ReferenceLibraryMeta = {
    type: ReferenceLibraryType;
    labelKey: string;
    descriptionKey: string;
    hasBuiltin: boolean;
};

/** 资产库参考图库 6 个子菜单统一元配置。 */
export const REFERENCE_GALLERY_LIBRARIES: readonly ReferenceLibraryMeta[] = [
    { type: "pose", labelKey: "assets.poseLibrary", descriptionKey: "assets.poseLibraryDesc", hasBuiltin: true },
    { type: "costume", labelKey: "assets.costumeLibrary", descriptionKey: "assets.costumeLibraryDesc", hasBuiltin: true },
    { type: "portrait", labelKey: "assets.portraitLibrary", descriptionKey: "assets.portraitLibraryDesc", hasBuiltin: true },
    { type: "character", labelKey: "assets.characterLibrary", descriptionKey: "assets.characterLibraryDesc", hasBuiltin: true },
    { type: "prop", labelKey: "assets.propLibrary", descriptionKey: "assets.propLibraryDesc", hasBuiltin: true },
    { type: "scene", labelKey: "assets.sceneLibrary", descriptionKey: "assets.sceneLibraryDesc", hasBuiltin: true },
] as const;

export function findReferenceLibraryMeta(rawType: string | undefined): ReferenceLibraryMeta | undefined {
    if (!rawType) return undefined;
    return REFERENCE_GALLERY_LIBRARIES.find((item) => item.type === rawType);
}

export type ReferenceGalleryItem = {
    id: string;
    libraryType: ReferenceLibraryType;
    sourceItemId?: string | null;
    title: string;
    category?: string | null;
    subCategory?: string | null;
    tags: string[];
    promptKeywords?: string | null;
    thumbnailUrl: string;
    imageUrl: string;
    metadata?: Record<string, unknown> | null;
    builtin: boolean;
    owner: boolean;
    createdAt?: string | null;
};

export type ListReferenceGalleryParams = {
    libraryType: ReferenceLibraryType;
    category?: string;
    subCategory?: string;
    angle?: string;
    styleGroup?: string;
    hotOnly?: boolean;
    keyword?: string;
    page?: number;
    pageSize?: number;
};

export type ListReferenceGalleryResponse = {
    items: ReferenceGalleryItem[];
    total: number;
    page: number;
    pageSize: number;
    categories: string[];
    subCategories: string[];
    angles: string[];
};

export type CreateReferenceGalleryInput = {
    libraryType: ReferenceLibraryType;
    title: string;
    category?: string;
    subCategory?: string;
    tags?: string[];
    promptKeywords?: string;
    thumbnailUrl?: string;
    imageUrl: string;
    metadata?: Record<string, unknown>;
};

export function listReferenceGalleryItems(params: ListReferenceGalleryParams) {
    const search = new URLSearchParams();
    search.set("libraryType", params.libraryType);
    if (params.category) search.set("category", params.category);
    if (params.subCategory) search.set("subCategory", params.subCategory);
    if (params.angle) search.set("angle", params.angle);
    if (params.styleGroup && params.styleGroup !== "all") search.set("styleGroup", params.styleGroup);
    if (params.hotOnly) search.set("hotOnly", "true");
    if (params.keyword?.trim()) search.set("keyword", params.keyword.trim());
    search.set("page", String(params.page ?? 1));
    search.set("pageSize", String(params.pageSize ?? 24));
    return serverGet<ListReferenceGalleryResponse>(`/referenceGallery/listItems?${search.toString()}`);
}

export function createReferenceGalleryItem(input: CreateReferenceGalleryInput) {
    return serverPost<ReferenceGalleryItem>("/referenceGallery/createItem", input);
}

export function deleteReferenceGalleryItem(id: string) {
    return serverPost<string>("/referenceGallery/deleteItem", { id });
}

/** 按图库条目获取附件链接，浏览者无需拥有上传者的媒体文件。 */
export function getReferenceGalleryDownloadUrl(id: string) {
    return serverGet<string>(`/referenceGallery/getDownloadUrl?id=${encodeURIComponent(id)}`);
}

/** 读取参考图在指定模式下的缩略图与原图地址（姿势库支持切换深度图）。 */
export function resolveReferenceDisplayUrls(item: ReferenceGalleryItem, useDepth = false): { thumb: string; image: string; isDepth: boolean } {
    if (useDepth && item.metadata) {
        const depthThumb = typeof item.metadata.depthThumbnailUrl === "string" ? item.metadata.depthThumbnailUrl : "";
        const depthImg = typeof item.metadata.depthImageUrl === "string" ? item.metadata.depthImageUrl : "";
        if (depthImg || depthThumb) {
            return { thumb: depthThumb || depthImg, image: depthImg || depthThumb, isDepth: true };
        }
    }
    return { thumb: item.thumbnailUrl || item.imageUrl, image: item.imageUrl, isDepth: false };
}

const uploadedReferenceCache = new Map<string, UploadedImage>();

/**
 * 将参考图条目准备为可供生图/视频/画布/我的资产直接使用的媒体对象（确保带有 storageKey）。
 * 若条目元数据中已包含 storageKey 且非深度图模式则直接复用；否则按需上传并缓存于当前会话。
 */
export async function resolveReferenceImageForInsert(item: ReferenceGalleryItem, options?: { useDepth?: boolean }): Promise<UploadedImage> {
    const useDepth = Boolean(options?.useDepth);
    const { image, isDepth } = resolveReferenceDisplayUrls(item, useDepth);
    const metadata = item.metadata ?? {};
    const existingStorageKey = !isDepth && typeof metadata.storageKey === "string" ? metadata.storageKey.trim() : "";
    if (existingStorageKey) {
        return {
            url: image,
            storageKey: existingStorageKey,
            width: typeof metadata.width === "number" ? metadata.width : 0,
            height: typeof metadata.height === "number" ? metadata.height : 0,
            bytes: typeof metadata.bytes === "number" ? metadata.bytes : 0,
            mimeType: typeof metadata.mimeType === "string" && metadata.mimeType ? metadata.mimeType : inferImageMimeType(image),
            objectStorage: metadata.objectStorage as ObjectStorageFile | undefined,
        };
    }

    const cacheKey = `${item.id}:${isDepth ? "depth" : "model"}`;
    const cached = uploadedReferenceCache.get(cacheKey);
    if (cached) return cached;

    const uploaded = await uploadImage(image);
    uploadedReferenceCache.set(cacheKey, uploaded);
    return uploaded;
}

function inferImageMimeType(url: string): string {
    const clean = url.split("?")[0].toLowerCase();
    if (clean.endsWith(".png")) return "image/png";
    if (clean.endsWith(".webp")) return "image/webp";
    if (clean.endsWith(".gif")) return "image/gif";
    return "image/jpeg";
}
