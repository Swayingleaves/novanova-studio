"use client";
import { translateMessage as translate } from "@/features/locale/translate";


import { testObjectStorage } from "@/services/api/server-channels";
import { registerRemoteMedia, uploadRemoteMediaToObjectStorage, uploadServerMedia } from "@/services/api/server-media";
import type { ObjectStorageConfig, ObjectStorageFile } from "@/shared/types/object-storage";

type ObjectStorageUploadKind = "image" | "video" | "audio";
type UploadObjectInput = {
    body: Blob;
    kind: ObjectStorageUploadKind;
    fileName?: string;
    mimeType?: string;
};

export function isObjectStorageReady(config: ObjectStorageConfig) {
    if (config.provider === "localStorage") {
        const publicBaseUrl = config.publicBaseUrl.trim();
        return !publicBaseUrl || /^https?:\/\/[^/\s]+/i.test(publicBaseUrl);
    }
    if (!config.accessKey.trim() || !config.secretKey.trim() || !config.bucket.trim() || !config.region.trim()) return false;
    if (config.provider === "aliyunOss") return Boolean(config.endpoint.trim());
    if (config.provider === "cloudflareR2") return Boolean(config.endpoint.trim() && config.publicBaseUrl.trim());
    return config.provider !== "qiniuKodo" || Boolean(config.publicBaseUrl.trim());
}

export async function uploadObjectToStorage(input: UploadObjectInput): Promise<ObjectStorageFile> {
    const media = await uploadServerMedia(
        input.body,
        {
            kind: input.kind,
            mimeType: input.mimeType || input.body.type || (input.kind === "image" ? "image/png" : input.kind === "audio" ? "audio/mpeg" : "video/mp4"),
        },
        input.fileName || (input.kind === "image" ? "image.png" : input.kind === "audio" ? "audio.mp3" : "video.mp4"),
    );
    if (!media.objectStorage) throw new Error(translate("storage.serverReturnedNoObjectStorageFile"));
    return media.objectStorage;
}

export async function uploadRemoteObjectToStorage(input: { storageKey?: string; sourceUrl: string; kind: ObjectStorageUploadKind; mimeType?: string }): Promise<ObjectStorageFile> {
    const storageKey = input.storageKey?.trim() ? input.storageKey.trim() : (await registerRemoteMedia({ kind: input.kind, sourceUrl: input.sourceUrl, mimeType: input.mimeType })).storageKey;
    const media = await uploadRemoteMediaToObjectStorage(storageKey);
    if (!media.objectStorage) throw new Error(translate("storage.serverReturnedNoObjectStorageFile"));
    return media.objectStorage;
}

export async function testObjectStorageUpload(config: ObjectStorageConfig) {
    if (!isObjectStorageReady(config)) throw new Error(objectStorageReadyMessage(config));
    return testObjectStorage(config);
}

export function buildObjectStoragePublicUrl(config: ObjectStorageConfig, key: string) {
    const baseUrl = config.publicBaseUrl.trim().replace(/\/+$/, "");
    const path = key
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
    if (config.provider === "localStorage") {
        if (baseUrl) return `${baseUrl}/api/v1/storage/local/read/${path}`;
        return `/api/v1/storage/local/read/${path}`;
    }
    if (baseUrl) return `${baseUrl}/${path}`;
    if (config.provider === "tencentCos") return `https://${config.bucket.trim()}.cos.${config.region.trim()}.myqcloud.com/${path}`;
    if (config.provider === "aliyunOss") {
        const endpoint = new URL(config.endpoint.trim());
        return `${endpoint.protocol}//${config.bucket.trim()}.${endpoint.host}/${path}`;
    }
    if (config.provider === "cloudflareR2") throw new Error(translate("storage.cloudflareR2RequiresAPublicURL"));
    throw new Error(translate("storage.qiniuKodoRequiresAPublicURL"));
}

export function objectStorageReadyMessage(config?: ObjectStorageConfig) {
    if (!config) return translate("storage.objectStorageNotFound");
    if (config.provider === "localStorage") {
        const publicBaseUrl = config.publicBaseUrl.trim();
        if (publicBaseUrl && !/^https?:\/\/[^/\s]+/i.test(publicBaseUrl)) {
            return translate("storage.enterValidLocalStoragePublicURL");
        }
        return translate("storage.incompleteObjectStorageConfiguration");
    }
    if (!config.accessKey.trim() || !config.secretKey.trim() || !config.bucket.trim() || !config.region.trim()) {
        return translate("storage.enterAccessKeySecretKeyBucketAndRegion");
    }
    if (config.provider === "aliyunOss" && !config.endpoint.trim()) return translate("storage.enterAlibabaCloudOSSEndpoint");
    if (config.provider === "cloudflareR2" && !config.endpoint.trim()) return translate("storage.enterCloudflareR2Endpoint");
    if (config.provider === "cloudflareR2" && !config.publicBaseUrl.trim()) return translate("storage.enterCloudflareR2PublicURL");
    if (config.provider === "qiniuKodo" && !config.publicBaseUrl.trim()) return translate("storage.enterQiniuKodoPublicURL");
    return translate("storage.incompleteObjectStorageConfiguration");
}
