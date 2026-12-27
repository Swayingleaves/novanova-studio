"use client";

import { create } from "zustand";

import { nanoid } from "nanoid";
import { deleteAsset, listAssets, saveAsset } from "@/services/api/server-media";
import { cleanupUnusedImages, resolveImageUrl, uploadImage } from "@/features/storage/services/image-storage";
import { cleanupUnusedMedia, resolveMediaUrl, uploadMediaFile } from "@/features/storage/services/file-storage";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { isOwnImageCover } from "../lib/asset-cover-request";

export type AssetKind = "text" | "image" | "video" | "audio";
/** 我的资产下的自建库：人物、物品、场景。未设置时表示普通素材。 */
export type AssetLibrary = "character" | "item" | "scene";
/** 人物库形象：默认，以及开启年龄后的少年、中年、老年。 */
export type CharacterStageKey = "default" | "youth" | "middle" | "elder";
export const CHARACTER_STAGE_KEYS = ["default", "youth", "middle", "elder"] as const satisfies readonly CharacterStageKey[];
/** 场景设定昼夜状态：默认，以及开启昼夜后的日景、夜景。 */
export type SceneStageKey = "default" | "day" | "night";
export const SCENE_STAGE_KEYS = ["default", "day", "night"] as const satisfies readonly SceneStageKey[];

/** 人物阶段里的一张图片。 */
export type CharacterStageImage = {
    dataUrl: string;
    storageKey?: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
    objectStorage?: ObjectStorageFile;
};

/** 人物阶段的一段语音。 */
export type CharacterVoice = {
    url: string;
    storageKey?: string;
    mimeType: string;
    bytes: number;
    durationMs?: number;
    fileName?: string;
    objectStorage?: ObjectStorageFile;
};

/** 某一个年龄段的完整人物设定。各阶段互不影响。 */
export type CharacterStage = {
    portrait?: CharacterStageImage;
    fourViewSheet?: CharacterStageImage;
    age?: string;
    gender?: string;
    height?: string;
    weight?: string;
    personality?: string;
    note?: string;
    voice?: CharacterVoice;
};

/** 人物库资料。只在人物库素材上使用。 */
export type CharacterProfile = {
    /** 为 true 时除默认形象外再编辑少年、中年、老年。 */
    ageStagesEnabled?: boolean;
    stages: Partial<Record<CharacterStageKey, CharacterStage>>;
};

/** 物品设定资料。只在物品设定素材上使用。 */
export type ItemProfile = {
    /** 物品主图（特写外观）。 */
    mainImage?: CharacterStageImage;
    /** 物品三视图（结构与比例关系）。 */
    threeViewSheet?: CharacterStageImage;
    /** 类别，例如武器、配饰、载具、信物。 */
    category?: string;
    /** 材质与质感描述。 */
    material?: string;
    /** 尺寸与参考比例描述。 */
    dimensions?: string;
    /** 外观与使用说明。 */
    note?: string;
};

/** 某一个昼夜状态的完整场景设定。各状态互不影响。 */
export type SceneStage = {
    /** 全景主图（建立镜头/封面）。 */
    panorama?: CharacterStageImage;
    /** 正视角。 */
    frontView?: CharacterStageImage;
    /** 侧视角。 */
    sideView?: CharacterStageImage;
    /** 俯视角。 */
    topView?: CharacterStageImage;
    /** 空间类型：indoor 室内、outdoor 室外、semiOutdoor 半室外。 */
    spaceType?: string;
    /** 光线色调。 */
    lighting?: string;
    /** 天气氛围。 */
    weather?: string;
    /** 陈设与环境说明。 */
    note?: string;
};

/** 场景设定资料。只在场景设定素材上使用。 */
export type SceneProfile = {
    /** 为 true 时除默认外再编辑日景、夜景。 */
    timeStagesEnabled?: boolean;
    stages: Partial<Record<SceneStageKey, SceneStage>>;
};
export type TextAsset = AssetBase<"text"> & { data: { content: string } };
export type ImageAsset = AssetBase<"image"> & { data: { dataUrl: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string; objectStorage?: ObjectStorageFile } };
export type VideoAsset = AssetBase<"video"> & { data: { url: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string; objectStorage?: ObjectStorageFile } };
export type AudioAsset = AssetBase<"audio"> & { data: { url: string; storageKey?: string; bytes: number; mimeType: string; durationMs?: number; waveformPeaks?: number[]; objectStorage?: ObjectStorageFile } };
export type Asset = TextAsset | ImageAsset | VideoAsset | AudioAsset;

type AssetBase<T extends AssetKind> = {
    id: string;
    kind: T;
    title: string;
    coverUrl: string;
    tags: string[];
    source?: string;
    note?: string;
    library?: AssetLibrary;
    characterProfile?: CharacterProfile;
    itemProfile?: ItemProfile;
    sceneProfile?: SceneProfile;
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
};

type AssetStore = {
    hydrated: boolean;
    assets: Asset[];
    hydrateAssets: () => Promise<void>;
    addAsset: (asset: Omit<Asset, "id" | "createdAt" | "updatedAt">) => string;
    updateAsset: (id: string, patch: Partial<Omit<Asset, "id" | "createdAt">>) => void;
    removeAsset: (id: string) => void;
    removeAssets: (ids: string[]) => Promise<void>;
    replaceAssets: (assets: Asset[]) => void;
    cleanupImages: (extra?: unknown) => void;
};

export const useAssetStore = create<AssetStore>()((set, get) => ({
    hydrated: false,
    assets: [],
    hydrateAssets: async () => {
        if (get().hydrated) return;
        const assets = await listAssets<Asset>();
        set({ assets: await Promise.all(assets.map(hydrateAsset)), hydrated: true });
    },
    addAsset: (asset) => {
        const now = new Date().toISOString();
        const id = nanoid();
        const nextAsset = { ...asset, id, createdAt: now, updatedAt: now } as Asset;
        set((state) => ({ assets: [nextAsset, ...state.assets] }));
        void persistAsset(nextAsset, (savedAsset) => {
            set((state) => ({ assets: state.assets.map((item) => (item.id === savedAsset.id ? savedAsset : item)) }));
        });
        return id;
    },
    updateAsset: (id, patch) => {
        let nextAsset: Asset | null = null;
        set((state) => ({
            assets: state.assets.map((asset) => {
                if (asset.id !== id) return asset;
                nextAsset = { ...asset, ...patch, updatedAt: new Date().toISOString() } as Asset;
                return nextAsset;
            }),
        }));
        if (nextAsset) void persistAsset(nextAsset, (savedAsset) => set((state) => ({ assets: state.assets.map((item) => (item.id === savedAsset.id ? savedAsset : item)) })));
    },
    removeAsset: (id) => {
        set((state) => ({ assets: state.assets.filter((asset) => asset.id !== id) }));
        get().cleanupImages({ assets: get().assets });
        void deleteAsset([id]).catch((error) => console.error("删除素材失败", error));
    },
    removeAssets: async (ids) => {
        const uniqueIds = [...new Set(ids)].filter(Boolean);
        if (!uniqueIds.length) return;
        await deleteAsset(uniqueIds);
        const idSet = new Set(uniqueIds);
        set((state) => ({ assets: state.assets.filter((asset) => !idSet.has(asset.id)) }));
    },
    replaceAssets: (assets) => {
        set({ assets });
        void Promise.all(assets.map((asset) => persistAsset(asset)));
    },
    cleanupImages: (extra) => {
        window.setTimeout(async () => {
            const { useCanvasStore } = await import("@/features/canvas/stores/use-canvas-store");
            await cleanupUnusedImages({ assets: get().assets, documents: useCanvasStore.getState().documents, extra });
            await cleanupUnusedMedia({ assets: get().assets, documents: useCanvasStore.getState().documents, extra });
        }, 0);
    },
}));

async function hydrateAsset(asset: Asset): Promise<Asset> {
    let next = asset;
    if (next.kind === "video" && next.data.storageKey) {
        const url = await resolveMediaUrl(next.data.storageKey, next.data.url);
        next = {
            ...next,
            data: {
                ...next.data,
                url,
                ...(url && next.data.objectStorage ? { objectStorage: { ...next.data.objectStorage, url } } : {}),
            },
        };
    } else if (next.kind === "audio" && next.data.storageKey) {
        const url = await resolveMediaUrl(next.data.storageKey, next.data.url);
        next = {
            ...next,
            data: {
                ...next.data,
                url,
                ...(url && next.data.objectStorage ? { objectStorage: { ...next.data.objectStorage, url } } : {}),
            },
        };
    } else if (next.kind === "image" && next.data.storageKey) {
        const dataUrl = await resolveImageUrl(next.data.storageKey, next.data.dataUrl);
        next = {
            ...next,
            coverUrl: isOwnImageCover(next) ? dataUrl : next.coverUrl,
            data: {
                ...next.data,
                dataUrl,
                ...(dataUrl && next.data.objectStorage ? { objectStorage: { ...next.data.objectStorage, url: dataUrl } } : {}),
            },
        };
    }
    if (next.characterProfile) next = { ...next, characterProfile: await hydrateCharacterProfile(next.characterProfile) };
    if (next.itemProfile) next = { ...next, itemProfile: await transformItemProfileImages(next.itemProfile, hydrateStageImage) };
    if (next.sceneProfile) next = { ...next, sceneProfile: await transformSceneProfileImages(next.sceneProfile, hydrateStageImage) };
    return next;
}

async function persistAsset(asset: Asset, onSaved?: (asset: Asset) => void) {
    try {
        const normalized = await normalizeAssetMedia(asset);
        onSaved?.(normalized);
        await saveAsset(normalized);
    } catch (error) {
        console.error("保存素材失败", error);
    }
}

async function normalizeAssetMedia(asset: Asset): Promise<Asset> {
    let nextAsset = asset;
    if (nextAsset.kind === "image") {
        if (nextAsset.data.dataUrl.startsWith("data:image/")) {
            const image = await uploadImage(nextAsset.data.dataUrl);
            nextAsset = { ...nextAsset, coverUrl: nextAsset.coverUrl === nextAsset.data.dataUrl ? image.url : nextAsset.coverUrl, data: { ...nextAsset.data, dataUrl: image.url, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType, objectStorage: image.objectStorage } };
        }
        if (nextAsset.coverUrl.startsWith("data:image/")) {
            const cover = await uploadImage(nextAsset.coverUrl);
            nextAsset = { ...nextAsset, coverUrl: cover.url };
        }
    } else if (nextAsset.kind === "video" && nextAsset.data.url.startsWith("data:")) {
        const video = await uploadMediaFile(nextAsset.data.url, "video");
        nextAsset = { ...nextAsset, data: { ...nextAsset.data, url: video.url, storageKey: video.storageKey, width: video.width || nextAsset.data.width, height: video.height || nextAsset.data.height, bytes: video.bytes, mimeType: video.mimeType, objectStorage: video.objectStorage } };
    } else if (nextAsset.kind === "audio" && nextAsset.data.url.startsWith("data:")) {
        const audio = await uploadMediaFile(nextAsset.data.url, "audio", { mimeType: nextAsset.data.mimeType, durationMs: nextAsset.data.durationMs });
        nextAsset = { ...nextAsset, data: { ...nextAsset.data, url: audio.url, storageKey: audio.storageKey, bytes: audio.bytes, mimeType: audio.mimeType, durationMs: audio.durationMs || nextAsset.data.durationMs, objectStorage: audio.objectStorage } };
    }
    if (nextAsset.characterProfile) nextAsset = { ...nextAsset, characterProfile: await normalizeCharacterProfile(nextAsset.characterProfile) };
    if (nextAsset.itemProfile) nextAsset = { ...nextAsset, itemProfile: await transformItemProfileImages(nextAsset.itemProfile, normalizeStageImage) };
    if (nextAsset.sceneProfile) nextAsset = { ...nextAsset, sceneProfile: await transformSceneProfileImages(nextAsset.sceneProfile, normalizeStageImage) };
    return nextAsset;
}

async function transformItemProfileImages(
    profile: ItemProfile,
    transform: (image?: CharacterStageImage) => Promise<CharacterStageImage | undefined>,
): Promise<ItemProfile> {
    return {
        ...profile,
        mainImage: await transform(profile.mainImage),
        threeViewSheet: await transform(profile.threeViewSheet),
    };
}

async function transformSceneProfileImages(
    profile: SceneProfile,
    transform: (image?: CharacterStageImage) => Promise<CharacterStageImage | undefined>,
): Promise<SceneProfile> {
    const stages: SceneProfile["stages"] = {};
    for (const key of SCENE_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        stages[key] = {
            ...stage,
            panorama: await transform(stage.panorama),
            frontView: await transform(stage.frontView),
            sideView: await transform(stage.sideView),
            topView: await transform(stage.topView),
        };
    }
    return { timeStagesEnabled: profile.timeStagesEnabled, stages };
}

async function normalizeCharacterProfile(profile: CharacterProfile): Promise<CharacterProfile> {
    const stages: CharacterProfile["stages"] = {};
    for (const key of CHARACTER_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        stages[key] = {
            ...stage,
            portrait: await normalizeStageImage(stage.portrait),
            fourViewSheet: await normalizeStageImage(stage.fourViewSheet),
            voice: await normalizeStageVoice(stage.voice),
        };
    }
    return { ageStagesEnabled: profile.ageStagesEnabled, stages };
}

async function hydrateCharacterProfile(profile: CharacterProfile): Promise<CharacterProfile> {
    const stages: CharacterProfile["stages"] = {};
    for (const key of CHARACTER_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        stages[key] = {
            ...stage,
            portrait: await hydrateStageImage(stage.portrait),
            fourViewSheet: await hydrateStageImage(stage.fourViewSheet),
            voice: await hydrateStageVoice(stage.voice),
        };
    }
    return { ageStagesEnabled: profile.ageStagesEnabled, stages };
}

async function normalizeStageImage(image?: CharacterStageImage): Promise<CharacterStageImage | undefined> {
    if (!image?.dataUrl) return image;
    if (!image.dataUrl.startsWith("data:image/")) return image;
    const uploaded = await uploadImage(image.dataUrl);
    return { dataUrl: uploaded.url, storageKey: uploaded.storageKey, width: uploaded.width, height: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType, objectStorage: uploaded.objectStorage };
}

async function hydrateStageImage(image?: CharacterStageImage): Promise<CharacterStageImage | undefined> {
    if (!image?.storageKey) return image;
    const dataUrl = await resolveImageUrl(image.storageKey, image.dataUrl);
    return {
        ...image,
        dataUrl,
        ...(dataUrl && image.objectStorage ? { objectStorage: { ...image.objectStorage, url: dataUrl } } : {}),
    };
}

async function normalizeStageVoice(voice?: CharacterVoice): Promise<CharacterVoice | undefined> {
    if (!voice?.url || !voice.url.startsWith("data:")) return voice;
    const uploaded = await uploadMediaFile(voice.url, "audio", { mimeType: voice.mimeType, durationMs: voice.durationMs });
    return { url: uploaded.url, storageKey: uploaded.storageKey, mimeType: uploaded.mimeType, bytes: uploaded.bytes, durationMs: uploaded.durationMs || voice.durationMs, fileName: voice.fileName, objectStorage: uploaded.objectStorage };
}

async function hydrateStageVoice(voice?: CharacterVoice): Promise<CharacterVoice | undefined> {
    if (!voice?.storageKey) return voice;
    const url = await resolveMediaUrl(voice.storageKey, voice.url);
    return {
        ...voice,
        url,
        ...(url && voice.objectStorage ? { objectStorage: { ...voice.objectStorage, url } } : {}),
    };
}
