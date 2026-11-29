import { teamStorageKey } from "@/features/team/stores/use-team-store";
import localforage from "localforage";
import type { ComicDramaAssetType } from "../types";

/** 视觉分镜板镜头视频生成的上次选择，切换镜头时沿用。 */
export type ShotGenerationLastUsedSettings = {
    /** 生成模型 */
    model: string;
    /** 画面比例对应的当前模型 size 取值 */
    size: string;
    /** 清晰度 */
    vquality: string;
};

/** 资产图按类别独立记忆比例，避免人物 3:2 与场景 16:9 互相覆盖。 */
export type AssetImageSizeBucket = "character" | "scene" | "prop" | "mixed";

/** 漫剧资产图（单张与批量共用）的上次生成选择。 */
export type AssetImageLastUsedSettings = {
    model: string;
    quality: string;
    resolution: string;
    sizeByCategory: Partial<Record<AssetImageSizeBucket, string>>;
};

/** 漫剧镜头图片生成的上次选择（媒体中心与批量生产共用）。 */
export type ShotImageLastUsedSettings = {
    model: string;
    size: string;
    quality: string;
    imageResolution: string;
};

const storage = localforage.createInstance({
    name: "novanova-studio",
    storeName: "comic_drama_shot_generation_settings",
});

let cached: ShotGenerationLastUsedSettings | null = null;
let cachedKey = "";
let writeQueue = Promise.resolve();

let assetCached: AssetImageLastUsedSettings | null = null;
let assetCachedKey = "";
let assetWriteQueue = Promise.resolve();

let shotImageCached: ShotImageLastUsedSettings | null = null;
let shotImageCachedKey = "";
let shotImageWriteQueue = Promise.resolve();

/** 根据本次批量资产类型列表确定比例记忆桶。 */
export function resolveAssetSizeBucket(assetTypes: ComicDramaAssetType[]): AssetImageSizeBucket {
    if (assetTypes.length > 0 && assetTypes.every((type) => type === assetTypes[0])) {
        return assetTypes[0];
    }
    return "mixed";
}

/** 同步读取已加载的上次配置；未加载完成或切换团队后返回空对象，由调用方回落到全局默认。 */
export function readShotGenerationLastUsedSettingsCache(): Partial<ShotGenerationLastUsedSettings> {
    return cached && cachedKey === teamStorageKey("shotGeneration") ? cached : {};
}

/** 读取上次使用的镜头生成配置，结果同时写入内存缓存供下次同步读取。 */
export async function loadShotGenerationLastUsedSettings(): Promise<Partial<ShotGenerationLastUsedSettings>> {
    const key = teamStorageKey("shotGeneration");
    if (cached && cachedKey === key) return cached;
    const saved = await storage.getItem<Partial<ShotGenerationLastUsedSettings>>(key);
    cachedKey = key;
    cached = { model: saved?.model || "", size: saved?.size || "", vquality: saved?.vquality || "" };
    return cached;
}

/** 保存镜头生成配置，按顺序写入避免并发覆盖，并同步更新内存缓存。 */
export function saveShotGenerationLastUsedSettings(settings: ShotGenerationLastUsedSettings): Promise<void> {
    const key = teamStorageKey("shotGeneration");
    cached = settings;
    cachedKey = key;
    writeQueue = writeQueue.catch(() => undefined).then(async () => {
        await storage.setItem(key, settings);
    });
    return writeQueue;
}

/** 同步读取已加载的上次资产图生成配置。 */
export function readAssetImageLastUsedSettingsCache(): Partial<AssetImageLastUsedSettings> {
    return assetCached && assetCachedKey === teamStorageKey("assetImageGeneration") ? assetCached : {};
}

/** 读取上次使用的资产图生成配置，同时刷新内存缓存。 */
export async function loadAssetImageLastUsedSettings(): Promise<Partial<AssetImageLastUsedSettings>> {
    const key = teamStorageKey("assetImageGeneration");
    if (assetCached && assetCachedKey === key) return assetCached;
    const saved = await storage.getItem<Partial<AssetImageLastUsedSettings>>(key);
    assetCachedKey = key;
    assetCached = {
        model: saved?.model || "",
        quality: saved?.quality || "",
        resolution: saved?.resolution || "",
        sizeByCategory: saved?.sizeByCategory ? { ...saved.sizeByCategory } : {},
    };
    return assetCached;
}

/** 保存资产图生成配置（支持局部合并与按资产类别记住画面比例）。 */
export function saveAssetImageLastUsedSettings(patch: {
    model?: string;
    quality?: string;
    resolution?: string;
    size?: string;
    sizeBucket?: AssetImageSizeBucket;
}): Promise<void> {
    const key = teamStorageKey("assetImageGeneration");
    const base: AssetImageLastUsedSettings = assetCached && assetCachedKey === key
        ? assetCached
        : { model: "", quality: "", resolution: "", sizeByCategory: {} };
    const next: AssetImageLastUsedSettings = {
        model: patch.model !== undefined ? patch.model : base.model,
        quality: patch.quality !== undefined ? patch.quality : base.quality,
        resolution: patch.resolution !== undefined ? patch.resolution : base.resolution,
        sizeByCategory: {
            ...base.sizeByCategory,
            ...(patch.size && patch.sizeBucket ? { [patch.sizeBucket]: patch.size } : {}),
        },
    };
    assetCached = next;
    assetCachedKey = key;
    assetWriteQueue = assetWriteQueue.catch(() => undefined).then(async () => {
        await storage.setItem(key, next);
    });
    return assetWriteQueue;
}

/** 同步读取已加载的上次镜头图片生成配置。 */
export function readShotImageLastUsedSettingsCache(): Partial<ShotImageLastUsedSettings> {
    return shotImageCached && shotImageCachedKey === teamStorageKey("shotImageGeneration") ? shotImageCached : {};
}

/** 读取上次使用的镜头图片生成配置，同时刷新内存缓存。 */
export async function loadShotImageLastUsedSettings(): Promise<Partial<ShotImageLastUsedSettings>> {
    const key = teamStorageKey("shotImageGeneration");
    if (shotImageCached && shotImageCachedKey === key) return shotImageCached;
    const saved = await storage.getItem<Partial<ShotImageLastUsedSettings>>(key);
    shotImageCachedKey = key;
    shotImageCached = {
        model: saved?.model || "",
        size: saved?.size || "",
        quality: saved?.quality || "",
        imageResolution: saved?.imageResolution || "",
    };
    return shotImageCached;
}

/** 保存镜头图片生成配置（支持局部合并）。 */
export function saveShotImageLastUsedSettings(patch: Partial<ShotImageLastUsedSettings>): Promise<void> {
    const key = teamStorageKey("shotImageGeneration");
    const base: ShotImageLastUsedSettings = shotImageCached && shotImageCachedKey === key
        ? shotImageCached
        : { model: "", size: "", quality: "", imageResolution: "" };
    const next: ShotImageLastUsedSettings = {
        model: patch.model !== undefined ? patch.model : base.model,
        size: patch.size !== undefined ? patch.size : base.size,
        quality: patch.quality !== undefined ? patch.quality : base.quality,
        imageResolution: patch.imageResolution !== undefined ? patch.imageResolution : base.imageResolution,
    };
    shotImageCached = next;
    shotImageCachedKey = key;
    shotImageWriteQueue = shotImageWriteQueue.catch(() => undefined).then(async () => {
        await storage.setItem(key, next);
    });
    return shotImageWriteQueue;
}
