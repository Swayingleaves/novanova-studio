export type ObjectStorageProvider = "tencentCos" | "aliyunOss" | "qiniuKodo" | "cloudflareR2" | "localStorage";

export type ObjectStorageConfig = {
    id: string;
    name: string;
    provider: ObjectStorageProvider;
    accessKey: string;
    secretKey: string;
    bucket: string;
    region: string;
    endpoint: string;
    directory: string;
    publicBaseUrl: string;
    lastTestedAt: string;
    defaultStorage: boolean;
};

export type ObjectStorageFile = {
    provider: ObjectStorageProvider;
    url: string;
    key: string;
    bucket: string;
    region: string;
    bytes: number;
    mimeType: string;
    uploadedAt: string;
    readCheckStatus?: "passed" | "skipped";
    anonymousCheckStatus?: "blocked" | "allowed" | "skipped";
    message?: string;
};
