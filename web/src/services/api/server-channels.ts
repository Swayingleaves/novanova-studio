"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { ImageSizeMappings } from "@/features/generation/lib/image-size-mappings";
import type { ObjectStorageConfig, ObjectStorageFile } from "@/shared/types/object-storage";
import type { ReasoningEffort } from "@/features/settings/lib/model-thinking-configuration";
import type { ApiCallFormat, AudioBillingConfiguration, CustomModelGroupConfig, ImageBillingConfiguration, ModelCreditUnit, TextBillingConfiguration, VideoBillingConfiguration, VideoGenerationConstraints, VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import { serverGet, serverPost } from "@/services/api/server-request";
import { resetRuntimeConfig } from "@/services/api/server-ai-task";

/** 单个模型在最近统计窗口内的调用成功率快照。 */
export type ModelSuccessRateStats = {
    successRate: number;
    succeededCount: number;
    totalCount: number;
    windowDays: number;
};

/** 平台模型成功率统计配置。 */
export type ModelStatsSettings = {
    successRateWindowDays: number;
};

export type ServerAiModelList = {
    models: Array<{
        value: string;
        label: string;
        capability: string;
        provider: string;
        apiFormat: ApiCallFormat;
        defaultModel: boolean;
        creditCost: CreditAmount;
        ownerTeamId?: number;
        creditUnit: ModelCreditUnit;
        capabilities: string[];
        videoBillingConfiguration: VideoBillingConfiguration | null;
        isCustomModel: boolean;
        videoGenerationConstraints: Partial<Record<VideoGenerationMode, VideoGenerationConstraints>>;
        imageBillingConfiguration: ImageBillingConfiguration | null;
        audioBillingConfiguration?: AudioBillingConfiguration | null;
        textBillingConfiguration?: TextBillingConfiguration | null;
        icon: string | null;
        description?: string | null;
        successRateStats?: ModelSuccessRateStats | null;
        actualCostSettlement?: boolean | null;
    }>;
    imageModels: string[];
    videoModels: string[];
    textModels: string[];
    audioModels: string[];
};

/** 后端渠道配置，对齐 AiChannelConfig record */
export type ServerChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    models: string[];
    modelGroups?: Record<string, string[]>;
    creditsPerYuan?: number | string | null;
    priceMultiplier?: number | string | null;
    priceRoundingMode?: "ceil" | "round" | "none" | null;
    priceRoundingScale?: number | null;
    autoSyncEnabled?: boolean | null;
    syncIntervalMinutes?: number | null;
    catalogVersion?: string | null;
    pendingCatalogVersion?: string | null;
    catalogSnapshot?: string | null;
    lastSyncedAt?: string | null;
    lastSyncStatus?: "idle" | "success" | "failed" | null;
    lastSyncError?: string | null;
    evolinkCostSettlementEnabled?: boolean | null;
};

/** 渠道列表响应 */
export type ServerChannelList = {
    channels: ServerChannel[];
};

export type ServerChannelModelList = {
    models: string[];
    modelGroups?: Record<string, string[]>;
    catalogVersion?: string | null;
    catalogSnapshot?: string | null;
};

export type SyncOfficialChannelResponse = {
    channelId: string;
    catalogVersion: string | null;
    pendingCatalogVersion: string | null;
    updated: boolean;
    modelCount: number;
    updatedModels: number;
    disabledModels: number;
    alertModels: number;
    status: "success" | "failed" | string;
    error: string | null;
};

export type EnableOfficialFollowResponse = {
    updatedCount: number;
    modelConfigs: ServerModelConfig[];
};

export type ServerModelConfig = {
    id: string;
    channelId: string;
    modelName: string;
    modelType: "image" | "video" | "text" | "audio";
    capabilities: string[];
    defaultModel: boolean;
    /** 是否开启，关闭后不出现在用户的模型下拉选择中。 */
    enabled: boolean;
    sortOrder: number;
    creditCost: CreditAmount;
    ownerTeamId?: number;
    creditUnit: ModelCreditUnit;
    thinkingEnabled: boolean;
    reasoningEffort: ReasoningEffort;
    requestConcurrency: number;
    convertImageSizeToPixels: boolean;
    evolinkQualityAsResolution?: boolean;
    imageSizeMappings: ImageSizeMappings | null;
    customBodyParameters: Record<string, unknown>;
    videoBillingConfiguration: VideoBillingConfiguration | null;
    imageBillingConfiguration: ImageBillingConfiguration | null;
    audioBillingConfiguration?: AudioBillingConfiguration | null;
    textBillingConfiguration?: TextBillingConfiguration | null;
    displayName: string | null;
    modelIcon: string | null;
    description?: string | null;
    isCustomModel: boolean;
    customModelConfig: Record<string, CustomModelGroupConfig>;
    successRateStats?: ModelSuccessRateStats | null;
    followOfficialSync?: boolean;
    officialSyncStatus?: "synced" | "unavailable" | "removed" | "manual";
    officialSyncedAt?: string | null;
};

export type TimeoutSettings = {
    aiRequestBodyTimeoutSeconds: number;
    storyboardAgentTimeoutSeconds: number;
    scriptAgentTimeoutSeconds: number;
    storyBibleAgentTimeoutSeconds: number;
    taskWaitTimeoutSeconds: number;
    videoTaskWaitTimeoutSeconds: number;
    videoCompositionExecutionTimeoutSeconds: number;
    tencentCosSocketTimeoutMilliseconds: number;
    aiTaskPollingIntervalSeconds: number;
    officialCatalogSyncIntervalMinutes: number;
};

/** 对象存储列表响应，复用 ObjectStorageConfig 类型 */
export type ServerObjectStorageList = {
    objectStorages: ObjectStorageConfig[];
};

export function listServerAiModels() {
    return serverGet<ServerAiModelList>("/ai/model/listModels");
}

export function listChannels() {
    return serverGet<ServerChannelList>("/config/channel/listChannels");
}

export function listObjectStorages() {
    return serverGet<ServerObjectStorageList>("/config/objectStorage/listObjectStorages");
}

export function createChannel(channel: ServerChannel) {
    return serverPost<ServerChannel>("/config/channel/createChannel", channel);
}

export function updateChannel(channel: ServerChannel) {
    return serverPost<ServerChannel>("/config/channel/updateChannel", channel);
}

export function refreshChannelModels(channel: Pick<ServerChannel, "baseUrl" | "apiKey" | "apiFormat">) {
    return serverPost<ServerChannelModelList>("/config/channel/refreshChannelModels", {
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    });
}

export function deleteChannel(channelId: string) {
    return serverPost("/config/channel/deleteChannel", { channelId });
}

export function syncOfficialChannelCatalog(channelId: string, applyUpdates = true) {
    return serverPost<SyncOfficialChannelResponse>("/config/channel/syncOfficialCatalog", {
        channelId,
        applyUpdates,
    });
}

export function enableOfficialModelFollow(params: {
    modelConfigIds?: string[];
    channelId?: string;
    follow?: boolean;
}) {
    return serverPost<EnableOfficialFollowResponse>("/config/model/enableOfficialFollow", params);
}

export function listModelConfigs() {
    return serverGet<{ modelConfigs: ServerModelConfig[] }>("/config/model/listModelConfigs");
}

export function createModelConfig(config: Omit<ServerModelConfig, "id" | "defaultModel">) {
    return serverPost<ServerModelConfig>("/config/model/createModelConfig", config);
}

export function updateModelConfig(
    config: Pick<
        ServerModelConfig,
        | "id"
        | "modelType"
        | "capabilities"
        | "enabled"
        | "sortOrder"
        | "creditCost"
        | "creditUnit"
        | "thinkingEnabled"
        | "reasoningEffort"
        | "requestConcurrency"
        | "convertImageSizeToPixels"
        | "evolinkQualityAsResolution"
        | "imageSizeMappings"
        | "customBodyParameters"
        | "videoBillingConfiguration"
        | "imageBillingConfiguration"
        | "audioBillingConfiguration"
        | "textBillingConfiguration"
        | "displayName"
        | "modelIcon"
        | "description"
        | "isCustomModel"
        | "customModelConfig"
        | "followOfficialSync"
    >,
) {
    return serverPost<ServerModelConfig>("/config/model/updateModelConfig", config);
}

export function getTimeoutSettings() {
    return serverGet<TimeoutSettings>("/config/timeout/getTimeoutSettings");
}

export async function updateTimeoutSettings(settings: TimeoutSettings) {
    const saved = await serverPost<TimeoutSettings>("/config/timeout/updateTimeoutSettings", settings);
    resetRuntimeConfig();
    return saved;
}

export function getModelStatsSettings() {
    return serverGet<ModelStatsSettings>("/admin/platform/getModelStatsSettings");
}

export function saveModelStatsSettings(successRateWindowDays: number) {
    return serverPost<ModelStatsSettings>("/admin/platform/saveModelStatsSettings", { successRateWindowDays });
}

export function deleteModelConfig(id: string) {
    return serverPost("/config/model/deleteModelConfig", { id });
}

export function setDefaultModel(id: string, modelType: ServerModelConfig["modelType"]) {
    return serverPost("/config/model/setDefaultModel", { id, modelType });
}

export function createObjectStorage(objectStorage: ObjectStorageConfig) {
    return serverPost<ObjectStorageConfig>("/config/objectStorage/createObjectStorage", objectStorage);
}

export function updateObjectStorage(objectStorage: ObjectStorageConfig) {
    return serverPost<ObjectStorageConfig>("/config/objectStorage/updateObjectStorage", objectStorage);
}

export function testObjectStorage(objectStorage: ObjectStorageConfig) {
    return serverPost<ObjectStorageFile>("/config/objectStorage/testObjectStorage", objectStorage);
}

export function deleteObjectStorage(storageId: string) {
    return serverPost("/config/objectStorage/deleteObjectStorage", { storageId });
}

export function setDefaultObjectStorage(storageId: string) {
    return serverPost("/config/objectStorage/setDefaultObjectStorage", { storageId });
}
