import { uploadImage, type UploadedImage } from "@/features/storage/services/image-storage";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { serverGet, serverPost } from "./server";

export type ReferenceLibraryType = "pose" | "costume" | "portrait" | "character" | "prop" | "scene";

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
    { type: "character", labelKey: "assets.characterLibrary", descriptionKey: "assets.characterLibraryDesc", hasBuiltin: false },
    { type: "prop", labelKey: "assets.propLibrary", descriptionKey: "assets.propLibraryDesc", hasBuiltin: false },
    { type: "scene", labelKey: "assets.sceneLibrary", descriptionKey: "assets.sceneLibraryDesc", hasBuiltin: false },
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

const uploadedReferenceCache = new Map<string, UploadedImage>();

/**
 * 将参考图条目准备为可供生图/视频/画布/我的资产直接使用的媒体对象（确保带有 storageKey）。
 * 若条目元数据中已包含 storageKey 则直接复用；否则按需上传并缓存于当前会话。
 */
export async function resolveReferenceImageForInsert(item: ReferenceGalleryItem): Promise<UploadedImage> {
    const metadata = item.metadata ?? {};
    const existingStorageKey = typeof metadata.storageKey === "string" ? metadata.storageKey.trim() : "";
    if (existingStorageKey) {
        return {
            url: item.imageUrl,
            storageKey: existingStorageKey,
            width: typeof metadata.width === "number" ? metadata.width : 0,
            height: typeof metadata.height === "number" ? metadata.height : 0,
            bytes: typeof metadata.bytes === "number" ? metadata.bytes : 0,
            mimeType: typeof metadata.mimeType === "string" && metadata.mimeType ? metadata.mimeType : inferImageMimeType(item.imageUrl),
            objectStorage: metadata.objectStorage as ObjectStorageFile | undefined,
        };
    }

    const cached = uploadedReferenceCache.get(item.id);
    if (cached) return cached;

    const uploaded = await uploadImage(item.imageUrl);
    uploadedReferenceCache.set(item.id, uploaded);
    return uploaded;
}

function inferImageMimeType(url: string): string {
    const clean = url.split("?")[0].toLowerCase();
    if (clean.endsWith(".png")) return "image/png";
    if (clean.endsWith(".webp")) return "image/webp";
    if (clean.endsWith(".gif")) return "image/gif";
    return "image/jpeg";
}
