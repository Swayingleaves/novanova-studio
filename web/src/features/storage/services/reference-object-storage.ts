"use client";
import { translateMessage as translate } from "@/features/locale/translate";


import { clipAudioBlobInBrowser } from "@/features/media/browser-media";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server-media";
import { getImageBlob } from "@/features/storage/services/image-storage";
import { uploadObjectToStorage, uploadRemoteObjectToStorage } from "@/features/storage/services/object-storage";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio } from "@/features/generation/types/media";
import type { ObjectStorageFile } from "@/shared/types/object-storage";

export type ReferenceVideoUploadInput = {
    sourceUrl?: string;
    storageKey?: string;
    mimeType?: string;
    objectStorage?: ObjectStorageFile;
};

export function findMissingReferenceObjectStorageImages(references: ReferenceImage[]) {
    return references.filter((image) => !image.objectStorage?.url);
}

export async function uploadMissingReferenceImagesToObjectStorage(references: ReferenceImage[]) {
    const uploadedById = new Map<string, ReferenceImage>();
    const missing = findMissingReferenceObjectStorageImages(references);
    await Promise.all(
        missing.map(async (image, index) => {
            const remoteSource = resolveRemoteReferenceSource(image);
            if (remoteSource) {
                const objectStorage = await uploadRemoteObjectToStorage({
                    ...remoteSource,
                    kind: "image",
                    mimeType: image.type,
                });
                uploadedById.set(image.id, { ...image, objectStorage });
                return;
            }
            const blob = await readReferenceImageBlob(image);
            if (!blob) throw new Error(translate("storage.failedToReadAddItAgainBeforeGenerating", { value0: image.name || `参考图${index + 1}` }));
            const objectStorage = await uploadObjectToStorage({
                body: blob,
                kind: "image",
                fileName: image.name || `reference-${index + 1}.png`,
                mimeType: image.type || blob.type || "image/png",
            });
            uploadedById.set(image.id, { ...image, objectStorage });
        }),
    );
    return references.map((image) => uploadedById.get(image.id) || image);
}

/** 查找未上传到对象存储或带有待裁剪区间的参考音频。 */
export function findMissingReferenceObjectStorageAudios(references: ReferenceAudio[]) {
    return references.filter(
        (audio) =>
            !/^https?:\/\//i.test(audio.objectStorage?.url || "") ||
            audio.trimStartMs !== undefined ||
            audio.trimEndMs !== undefined,
    );
}

/** 将缺少对象存储地址或需要区间裁剪的参考音频在浏览器端处理后上传。 */
export async function uploadMissingReferenceAudiosToObjectStorage(references: ReferenceAudio[]) {
    const missing = findMissingReferenceObjectStorageAudios(references);
    const uploadedById = new Map<string, ReferenceAudio>();
    await Promise.all(
        missing.map(async (audio, index) => {
            const hasTrim = audio.trimStartMs !== undefined || audio.trimEndMs !== undefined;
            if (hasTrim) {
                const sourceBlob = audio.storageKey
                    ? await downloadServerMedia(audio.storageKey)
                    : audio.url
                      ? await (await fetch(audio.url)).blob()
                      : null;
                if (!sourceBlob || sourceBlob.size === 0) {
                    throw new Error(translate("storage.hasNoUploadedMediaForCloudStorage", { value0: audio.name || `参考音频${index + 1}` }));
                }
                const startMs = Math.max(0, audio.trimStartMs ?? 0);
                const endMs = audio.trimEndMs ?? audio.durationMs ?? 0;
                const clipped = await clipAudioBlobInBrowser(sourceBlob, startMs, endMs > startMs ? endMs : startMs + 600_000);
                const uploaded = await uploadServerMedia(
                    clipped.blob,
                    { kind: "audio", mimeType: clipped.mimeType, durationMs: clipped.durationMs },
                    `audio-ref-${startMs}-${endMs}.wav`,
                );
                uploadedById.set(audio.id, {
                    ...audio,
                    storageKey: uploaded.storageKey,
                    url: uploaded.url,
                    type: clipped.mimeType,
                    durationMs: uploaded.durationMs || clipped.durationMs,
                    objectStorage: uploaded.objectStorage,
                    trimStartMs: undefined,
                    trimEndMs: undefined,
                });
                return;
            }
            if (!audio.storageKey || !audio.url) {
                throw new Error(translate("storage.hasNoUploadedMediaForCloudStorage", { value0: audio.name || `参考音频${index + 1}` }));
            }
            const objectStorage = await uploadRemoteObjectToStorage({ storageKey: audio.storageKey, sourceUrl: audio.url, kind: "audio", mimeType: audio.type });
            uploadedById.set(audio.id, { ...audio, objectStorage });
        }),
    );
    return references.map((audio) => uploadedById.get(audio.id) || audio);
}

/** 查找缺少对象存储公网地址的参考视频。 */
export function findMissingReferenceObjectStorageVideos(references: ReferenceVideoUploadInput[]) {
    return references.filter((video) => !/^https?:\/\//i.test(video.objectStorage?.url || ""));
}

/** 将缺少对象存储公网地址的参考视频转存至对象存储，返回回填后的列表。 */
export async function uploadMissingReferenceVideosToObjectStorage(references: ReferenceVideoUploadInput[]) {
    const missingIndexes = references
        .map((video, index) => (!/^https?:\/\//i.test(video.objectStorage?.url || "") ? index : -1))
        .filter((index) => index >= 0);
    if (!missingIndexes.length) return references;
    const uploadedByIndex = new Map<number, ObjectStorageFile>();
    await Promise.all(
        missingIndexes.map(async (index) => {
            const video = references[index];
            const remoteSourceUrl = /^https?:\/\//i.test(video.sourceUrl || "") ? video.sourceUrl! : "";
            if (video.storageKey || remoteSourceUrl) {
                const objectStorage = await uploadRemoteObjectToStorage({
                    storageKey: video.storageKey,
                    sourceUrl: remoteSourceUrl,
                    kind: "video",
                    mimeType: video.mimeType || "video/mp4",
                });
                uploadedByIndex.set(index, objectStorage);
                return;
            }
            if (!video.sourceUrl) {
                throw new Error(translate("storage.hasNoUploadedMediaForCloudStorage", { value0: `参考视频${index + 1}` }));
            }
            const blob = await (await fetch(video.sourceUrl)).blob();
            if (!blob.size) {
                throw new Error(translate("storage.hasNoUploadedMediaForCloudStorage", { value0: `参考视频${index + 1}` }));
            }
            const objectStorage = await uploadObjectToStorage({
                body: blob,
                kind: "video",
                fileName: `reference-video-${index + 1}.mp4`,
                mimeType: video.mimeType || blob.type || "video/mp4",
            });
            uploadedByIndex.set(index, objectStorage);
        }),
    );
    return references.map((video, index) =>
        uploadedByIndex.has(index) ? { ...video, objectStorage: uploadedByIndex.get(index) } : video,
    );
}

function resolveRemoteReferenceSource(image: ReferenceImage) {
    const sourceUrl = [image.dataUrl, image.url].find((url) => /^https?:\/\//i.test(url || "")) || "";
    return image.storageKey || sourceUrl ? { storageKey: image.storageKey, sourceUrl } : null;
}

async function readReferenceImageBlob(image: ReferenceImage) {
    if (image.storageKey) return getImageBlob(image.storageKey);
    const url = image.dataUrl || image.url;
    if (!url) return null;
    return (await fetch(url)).blob();
}
