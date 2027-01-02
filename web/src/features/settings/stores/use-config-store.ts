"use client";

import { canManageCurrentSpace, useTeamStore } from "@/features/team/stores/use-team-store";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";


import { nanoid } from "nanoid";
import { useMemo } from "react";
import { create } from "zustand";

import { listChannels, listModelConfigs, listObjectStorages, listServerAiModels, type ModelSuccessRateStats, type ServerAiModelList, type ServerModelConfig } from "@/services/api/server-channels";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import type { ObjectStorageConfig } from "@/shared/types/object-storage";

import { normalizeChannelName } from "../lib/channel-name";
import { cloneImageSizeMappings } from "@/features/generation/lib/image-size-mappings";
import type { ImageResolution } from "@/features/generation/lib/image-size-mappings";
import { refreshModelConfigurationSnapshot } from "../lib/model-configuration-refresh";
import type { MidjourneyImageParams } from "@/features/generation/lib/evolink-midjourney";

import type { TextBillingConfiguration } from "@/shared/lib/token-billing";

export type { OffPeakPricingConfiguration, PeakTimeWindow, StoryBibleCapacityConfiguration, TextBillingConfiguration } from "@/shared/lib/token-billing";

export type ApiCallFormat = "openai" | "pixelrouter" | "martllm" | "openrouter" | "nana" | "newapi" | "evolink" | "imagineart" | "gemini" | "agnes" | "anthropic" | "seedance" | "minimax" | "dashscope" | "loopling" | "custom";
export type ModelCapability = "image" | "video" | "text" | "audio";
export type ModelCreditUnit = "generation" | "second" | "token" | "character";
export type AudioBillingUnit = "generation" | "second" | "token" | "character";
export interface AudioBillingConfiguration {
    billingUnit: AudioBillingUnit;
    creditsPerSecond?: CreditAmount | null;
    inputCreditsPerMillion?: CreditAmount | null;
    outputCreditsPerMillion?: CreditAmount | null;
    creditsPerTenThousandCharacters?: CreditAmount | null;
    minimumPreChargeCredits?: CreditAmount | null;
}
export type VideoGenerationMode = "text-to-video" | "image-to-video" | "reference-to-video" | "first-last-frame-to-video" | "video-upscale" | "deep-motion-capture";
export type VideoResolution = "auto" | "480p" | "720p" | "768p" | "1080p" | "1088p" | "1440p" | "2k" | "4k";
export type NanaVideoProtocol = "openai" | "seedance" | "dashscope" | "kling";
export type VideoBillingConfiguration = {
    motionCaptureBillingUnit?: "generation" | "second";
    billingUnit: ModelCreditUnit;
    minimumDurationSeconds?: number | null;
    maximumDurationSeconds?: number | null;
    modePrices: Partial<Record<VideoGenerationMode, Partial<Record<VideoResolution, CreditAmount>>>>;
    /** 全能参考模式下有视频输入时的分辨率单价表；未配置档位时沿用 modePrices["reference-to-video"] 的无视频输入价格。 */
    referenceVideoInputPrices?: Partial<Record<VideoResolution, CreditAmount>>;
    /** 非自定义模型最多参考图片数量，为空沿用默认值。 */
    maximumReferenceImageCount?: number | null;
    /** 非自定义模型最多参考视频数量，为空沿用默认值。 */
    maximumReferenceVideoCount?: number | null;
    /** 非自定义模型最多参考音频数量，为空沿用默认值。 */
    maximumReferenceAudioCount?: number | null;
    /** NANA-API 渠道非自定义视频模型的请求协议，默认 openai。 */
    videoProtocol?: NanaVideoProtocol | null;
    /** 按 Token 计费时的可选最低预扣积分。 */
    minimumPreChargeCredits?: CreditAmount | null;
};
/** 图片模型按 1K、2K、4K、8K 清晰度或按 Token 计费配置。 */
export type ImageBillingConfiguration = {
    resolutionPrices: Partial<Record<ImageResolution, CreditAmount>>;
    billingUnit?: "generation" | "token";
    inputCreditsPerMillion?: CreditAmount | null;
    imageInputCreditsPerMillion?: CreditAmount | null;
    outputCreditsPerMillion?: CreditAmount | null;
    minimumPreChargeCredits?: CreditAmount | null;
};
/** 自定义视频模式限制；草稿和未补全配置允许缺失字段，使用前必须统一校验。 */
export type VideoGenerationConstraints = {
    minimumDurationSeconds?: number | null;
    maximumDurationSeconds?: number | null;
    minimumImageCount?: number | null;
    maximumImageCount?: number | null;
    supportedAspectRatios?: string[];
    maximumVideoCount?: number | null;
    maximumAudioCount?: number | null;
    /** 生成音频：switchable 可开关（请求模板要写 {{generateAudio}}）、always 固定有声、none 不能出声，不填按模型默认。 */
    audioOutput?: "switchable" | "always" | "none" | null;
};
/** 自定义模型单能力/模式分组配置。 */
export type CustomModelGroupConfig = {
    requestPath: string;
    requestMethod: "GET" | "POST";
    requestModelName: string;
    requestTemplate: string;
    aiRequestPrompt: string;
    responseExample: string;
    resultPath: string;
    queryPath: string;
    queryMethod: "GET" | "POST";
    queryRequestTemplate: string;
    aiQueryPrompt: string;
    queryResponseExample: string;
    queryResultPath: string;
    /** true 为异步（提交响应取出任务 ID 后轮询查询接口），缺省或 false 为同步。 */
    asyncQuery?: boolean | null;
    /** 音频返回格式。 */
    audioResponseFormat?: "mp3" | "pcm" | "wav" | null;
    /** 音频结果交付：binary 为响应体直接是音频，json 为按结果路径解析。 */
    audioResultDelivery?: "binary" | "json" | null;
    /** 可选结果地址前缀：当接口返回相对路径而非 http(s):// 地址时，自动拼接此域名前缀。 */
    resultUrlPrefix?: string | null;
    /** 提交请求附加的自定义 HTTP 请求头。 */
    requestHeaders?: Record<string, string> | null;
    /** 异步查询轮询附加的自定义 HTTP 请求头。 */
    queryHeaders?: Record<string, string> | null;
    /** 可选 Token 用量 JSON 路径（如 usage 或 data.usage）。 */
    usagePath?: string | null;
    videoGenerationConstraints?: VideoGenerationConstraints | null;
};
export type VideoModelBillingConfiguration = {
    model: string;
    capabilities: string[];
    videoBillingConfiguration: VideoBillingConfiguration | null;
    isCustomModel?: boolean;
    videoGenerationConstraints?: Partial<Record<VideoGenerationMode, VideoGenerationConstraints>>;
};
export type ModelCapabilityConfig = { model: string; capabilities: string[] };

/** 按调用方语言生成显示文案，业务值保持不变。 */
export const createModelCapabilityOptions = (translator: typeof translate = translate): Record<ModelCapability, Array<{ value: string; label: string }>> => ({
    text: [
        { value: "chat", get label() { return translator("settings.chat"); } },
        { value: "vision", get label() { return translator("settings.imageUnderstanding"); } },
    ],
    image: [
        { value: "text-to-image", get label() { return translator("settings.textToImage"); } },
        { value: "image-to-image", get label() { return translator("settings.imageToImage"); } },
    ],
    video: [
        { value: "audio-input", get label() { return translator("settings.audioInputSupported"); } },
        { value: "text-to-video", get label() { return translator("settings.textToVideo"); } },
        { value: "image-to-video", get label() { return translator("settings.imageToVideo"); } },
        { value: "reference-to-video", get label() { return translator("settings.universalReference"); } },
        { value: "first-last-frame-to-video", get label() { return translator("settings.nativeFirstAndLastFrames"); } },
        { value: "video-upscale", get label() { return translator("settings.videoUpscale"); } },
        { value: "deep-motion-capture", get label() { return translator("generation.deepMotionCapture"); } },
    ],
    audio: [
        { value: "text-to-speech", get label() { return translator("settings.textToSpeech"); } },
        { value: "audio-generation", label: "音频生成" },
        { value: "video-to-audio", label: "按视频配音" },
        { value: "video-dubbing", label: "视频译配" },
        { value: "audio-separation", label: "音轨分离" },
    ],
});

export const MODEL_CAPABILITY_OPTIONS = createModelCapabilityOptions();

export type ModelChannel = {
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

export type AiConfig = {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    model: string;
    imageModel: string;
    videoModel: string;
    /** 系统配置的默认图片模型（新建对话时恢复用，不随用户临时切换改变）。 */
    defaultImageModel?: string;
    /** 系统配置的默认视频模型（新建对话时恢复用，不随用户临时切换改变）。 */
    defaultVideoModel?: string;
    /** 系统配置的默认文本模型。 */
    defaultTextModel?: string;
    textModel: string;
    audioModel: string;
    agentModel: string;
    videoSeconds: string;
    vquality: string;
    videoWatermark: string;
    /** 视频生成音频（"true" / "false"），只有能开关声音的模型才生效。 */
    videoAudio: string;
    videoGenerationMode: VideoGenerationMode;
    systemPrompt: string;
    models: string[];
    modelCosts: Array<{
        model: string;
        taskType: ModelCapability;
        credits: CreditAmount;
        ownerTeamId?: number;
        unit: ModelCreditUnit;
        resolutionPrices?: Partial<Record<ImageResolution, CreditAmount>>;
        imageBillingConfiguration?: ImageBillingConfiguration | null;
        audioBillingConfiguration?: AudioBillingConfiguration | null;
        textBillingConfiguration?: TextBillingConfiguration | null;
        isCustomModel?: boolean;
        actualCostSettlement?: boolean;
    }>;
    imageModels: string[];
    videoModels: string[];
    textModels: string[];
    audioModels: string[];
    modelCapabilities: ModelCapabilityConfig[];
    videoModelBillingConfigurations: VideoModelBillingConfiguration[];
    modelDisplayNames: Record<string, string>;
    modelIcons: Record<string, string>;
    modelDescriptions: Record<string, string>;
    modelSuccessRateStats?: Record<string, ModelSuccessRateStats>;
    quality: string;
    imageResolution: string;
    size: string;
    count: string;
    midjourney?: MidjourneyImageParams;
    canvasImageCount: string;
    canvasVideoCount: string;
};

type ConfigStore = {
    hydrated: boolean;
    hydratedUserId: string;
    config: AiConfig;
    objectStorage: ObjectStorageConfig;
    objectStorages: ObjectStorageConfig[];
    activeObjectStorageId: string;
    modelConfigs: ServerModelConfig[];
    managedChannels: ModelChannel[];
    hydrateConfig: () => Promise<void>;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    setChannels: (channels: ModelChannel[]) => void;
    updateObjectStorageConfig: <K extends keyof ObjectStorageConfig>(key: K, value: ObjectStorageConfig[K]) => void;
    selectObjectStorage: (id: string) => void;
    replaceObjectStorage: (sourceStorageId: string, storage: ObjectStorageConfig) => void;
    addObjectStorage: () => void;
    deleteObjectStorage: (id: string) => void;
    setDefaultObjectStorage: (id: string) => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    refreshChannels: () => Promise<void>;
    refreshModelConfiguration: () => Promise<void>;
    refreshModelSuccessRates: () => Promise<void>;
    refreshObjectStorages: () => Promise<void>;
};

const CHANNEL_MODEL_SEPARATOR = "::";
const LEGACY_SERVER_CHANNEL_ID = "server";

export const AGNES_IMAGE_MODEL = "agnes-image-2.1-flash";
export const AGNES_VIDEO_MODEL = "agnes-video-v2.0";

const defaultChannels: ModelChannel[] = [];

export const defaultConfig: AiConfig = {
    channelMode: "remote",
    baseUrl: "",
    apiKey: "",
    apiFormat: "openai",
    channels: defaultChannels,
    model: "",
    imageModel: "",
    videoModel: "",
    defaultImageModel: "",
    defaultVideoModel: "",
    defaultTextModel: "",
    textModel: "",
    audioModel: "",
    agentModel: "",
    videoSeconds: "5",
    vquality: "720p",
    videoWatermark: "false",
    videoAudio: "true",
    videoGenerationMode: "text-to-video",
    systemPrompt: "",
    models: [],
    modelCosts: [],
    imageModels: [],
    videoModels: [],
    textModels: [],
    audioModels: [],
    modelCapabilities: [],
    videoModelBillingConfigurations: [],
    modelDisplayNames: {},
    modelIcons: {},
    modelDescriptions: {},
    modelSuccessRateStats: {},
    quality: "medium",
    imageResolution: "2K",
    size: "1:1",
    count: "1",
    canvasImageCount: "1",
    canvasVideoCount: "1",
};

const defaultObjectStorage: ObjectStorageConfig = createObjectStorageConfig({
    id: "default",
    name: "默认对象存储",
    defaultStorage: true,
});

/** 配置初始化连续失败的自动重试次数与间隔（服务刚启动时首次请求易瞬时失败）。 */
const MAX_HYDRATE_CONFIG_RETRY_ATTEMPTS = 5;
const HYDRATE_CONFIG_RETRY_DELAY_MS = 2000;
let hydrateConfigRetryAttempts = 0;

/** 展开模型选择器时静默刷新成功率的最小间隔，与服务端 30 秒缓存窗口对齐。 */
const MODEL_STATS_REFRESH_THROTTLE_MS = 30_000;
let lastModelStatsRefreshAt = 0;
let pendingModelStatsRefresh: Promise<void> | null = null;

export const useConfigStore = create<ConfigStore>()((set, get) => ({
    hydrated: false,
    hydratedUserId: "",
    config: normalizeConfig(defaultConfig),
    objectStorage: defaultObjectStorage,
    objectStorages: [defaultObjectStorage],
    activeObjectStorageId: defaultObjectStorage.id,
    modelConfigs: [],
    managedChannels: [],
    hydrateConfig: async () => {
        const user = useUserStore.getState().user;
        if (!user || (get().hydrated && get().hydratedUserId === user.id)) return;
        if (!canManageCurrentSpace()) {
            const modelResult = await listServerAiModels().catch(() => null);
            // 服务刚启动等瞬时故障时不能提交空配置，否则整个会话都会处于“无模型可生成”状态；
            // 保持未就绪并稍后自动重试，成功后前端能力自动恢复（刷新页面也能立即恢复）。
            if (modelResult === null && hydrateConfigRetryAttempts < MAX_HYDRATE_CONFIG_RETRY_ATTEMPTS) {
                hydrateConfigRetryAttempts += 1;
                setTimeout(() => void useConfigStore.getState().hydrateConfig(), HYDRATE_CONFIG_RETRY_DELAY_MS);
                return;
            }
            hydrateConfigRetryAttempts = 0;
            set({
                hydrated: true,
                hydratedUserId: user.id,
                config: configFromServerModels(modelResult),
                modelConfigs: [],
                managedChannels: [],
                objectStorages: [defaultObjectStorage],
                activeObjectStorageId: defaultObjectStorage.id,
                objectStorage: defaultObjectStorage,
            });
            return;
        }
        const [channelResult, modelResult, storageResult] = await Promise.all([listChannels().catch(() => null), listModelConfigs().catch(() => null), listObjectStorages().catch(() => null)]);
        if ((channelResult === null || modelResult === null) && hydrateConfigRetryAttempts < MAX_HYDRATE_CONFIG_RETRY_ATTEMPTS) {
            hydrateConfigRetryAttempts += 1;
            setTimeout(() => void useConfigStore.getState().hydrateConfig(), HYDRATE_CONFIG_RETRY_DELAY_MS);
            return;
        }
        hydrateConfigRetryAttempts = 0;
        const channels = normalizeChannels(channelResult?.channels || defaultChannels);
        const modelConfigs = (modelResult?.modelConfigs || []).map(normalizeServerModelConfig);
        const objectStorages = normalizeObjectStorages(storageResult?.objectStorages || [defaultObjectStorage]);
        const activeObjectStorageId = resolveActiveObjectStorageId(objectStorages);
        set({
            hydrated: true,
            hydratedUserId: user.id,
            config: useTeamStore.getState().team ? configFromServerModels(await listServerAiModels()) : configFromModelConfigs(channels, modelConfigs),
            modelConfigs,
            managedChannels: channels,
            objectStorages,
            activeObjectStorageId,
            objectStorage: objectStorages.find((item) => item.id === activeObjectStorageId) || objectStorages[0],
        });
    },
    updateConfig: (key, value) => {
        set((state) => {
            const config = normalizeConfig({ ...state.config, [key]: value });
            return { config };
        });
    },
    setChannels: (channels) => {
        set((state) => {
            const config = normalizeConfig({ ...state.config, channels: normalizeChannels(channels) });
            return { config };
        });
    },
    updateObjectStorageConfig: (key, value) => {
        set((state) => {
            const objectStorages = state.objectStorages.map((item) => (item.id === state.activeObjectStorageId ? { ...item, [key]: value } : item));
            const objectStorage = objectStorages.find((item) => item.id === state.activeObjectStorageId) || objectStorages[0];
            return { objectStorage, objectStorages };
        });
    },
    selectObjectStorage: (id) => {
        set((state) => {
            const objectStorage = state.objectStorages.find((item) => item.id === id) || state.objectStorage;
            return { activeObjectStorageId: objectStorage.id, objectStorage };
        });
    },
    replaceObjectStorage: (sourceStorageId, storage) => {
        set((state) => {
            const persistedStorage = createObjectStorageConfig(storage);
            // 保存和刷新并发时，以刚保存的服务端结果覆盖旧快照，避免刷新把表单字段重置为空。
            const objectStorages = state.objectStorages.map((item) => (item.id === sourceStorageId ? persistedStorage : item));
            const activeObjectStorageId = state.activeObjectStorageId === sourceStorageId ? persistedStorage.id : state.activeObjectStorageId;
            const objectStorage = objectStorages.find((item) => item.id === activeObjectStorageId) || objectStorages[0];
            return { objectStorage, objectStorages, activeObjectStorageId };
        });
    },
    addObjectStorage: () => {
        const storage = createObjectStorageConfig({ name: translate("settings.objectStorage", { value0: get().objectStorages.length + 1 }) });
        set((state) => {
            const objectStorages = [...state.objectStorages, storage];
            return { objectStorage: storage, objectStorages, activeObjectStorageId: storage.id };
        });
    },
    deleteObjectStorage: (id) => {
        set((state) => {
            const kept = state.objectStorages.filter((item) => item.id !== id);
            const objectStorages = normalizeObjectStorages(kept.length ? kept : [defaultObjectStorage]);
            const activeObjectStorageId = resolveActiveObjectStorageId(objectStorages, state.activeObjectStorageId === id ? undefined : state.activeObjectStorageId);
            const objectStorage = objectStorages.find((item) => item.id === activeObjectStorageId) || objectStorages[0];
            return { objectStorage, objectStorages, activeObjectStorageId };
        });
    },
    setDefaultObjectStorage: (id) => {
        set((state) => {
            const objectStorages = normalizeObjectStorages(state.objectStorages.map((item) => ({ ...item, defaultStorage: item.id === id })));
            const objectStorage = objectStorages.find((item) => item.id === id) || objectStorages[0];
            return { objectStorage, objectStorages, activeObjectStorageId: objectStorage.id };
        });
    },
    isAiConfigReady: (config, model) => {
        const selectedModel = model || config.model || config.imageModel || config.textModel;
        return Boolean(selectedModel && config.models.includes(normalizeModelOptionValue(selectedModel, config.channels)));
    },
    refreshChannels: async () => {
        const data = await listChannels();
        set((state) => {
            const managedChannels = normalizeChannels(data.channels);
            const config = useTeamStore.getState().team ? state.config : normalizeConfig({ ...state.config, channels: managedChannels });
            return { config, managedChannels };
        });
    },
    refreshModelConfiguration: () =>
        refreshModelConfigurationSnapshot(listChannels, listModelConfigs, (channels, modelConfigurations) => {
            lastModelStatsRefreshAt = Date.now();
            set((state) => {
                const normalizedChannels = normalizeChannels(channels);
                return {
                    managedChannels: normalizedChannels,
                    modelConfigs: modelConfigurations.map(normalizeServerModelConfig),
                    config: configFromModelConfigs(normalizedChannels, modelConfigurations, state.config),
                };
            });
        }).then(async () => { if (useTeamStore.getState().team) set({ config: configFromServerModels(await listServerAiModels()) }); }),
    refreshModelSuccessRates: async () => {
        const user = useUserStore.getState().user;
        if (!user || !get().hydrated) return;
        const now = Date.now();
        if (pendingModelStatsRefresh) return pendingModelStatsRefresh;
        if (now - lastModelStatsRefreshAt < MODEL_STATS_REFRESH_THROTTLE_MS) return;
        lastModelStatsRefreshAt = now;
        // 仅刷新模型成功率映射，避免覆盖用户当前已选模型与生成参数。
        const task = (async () => {
            try {
                if (!canManageCurrentSpace() || useTeamStore.getState().team) {
                    const modelList = await listServerAiModels();
                    const statsMap = Object.fromEntries(
                        (modelList.models || [])
                            .filter((model) => model.successRateStats && model.successRateStats.totalCount > 0)
                            .map((model) => [model.value, model.successRateStats!]),
                    );
                    set((state) => ({ config: { ...state.config, modelSuccessRateStats: statsMap } }));
                    return;
                }
                const modelResult = await listModelConfigs();
                const modelConfigs = (modelResult.modelConfigs || []).map(normalizeServerModelConfig);
                const statsMap = Object.fromEntries(
                    modelConfigs
                        .filter((item) => item.successRateStats && item.successRateStats.totalCount > 0)
                        .map((item) => [`${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`, item.successRateStats!]),
                );
                set((state) => ({ config: { ...state.config, modelSuccessRateStats: statsMap } }));
            } catch {
                // 静默刷新失败不打断用户选择模型
            }
        })();
        pendingModelStatsRefresh = task;
        try {
            await task;
        } finally {
            if (pendingModelStatsRefresh === task) {
                pendingModelStatsRefresh = null;
            }
        }
    },
    refreshObjectStorages: async () => {
        const data = await listObjectStorages();
        const objectStorages = normalizeObjectStorages(data.objectStorages);
        set((state) => {
            const activeObjectStorageId = resolveActiveObjectStorageId(objectStorages, state.activeObjectStorageId);
            return {
                objectStorages,
                activeObjectStorageId,
                objectStorage: objectStorages.find((item) => item.id === activeObjectStorageId) || objectStorages[0],
            };
        });
    },
}));

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => normalizeConfig(config), [config]);
}

export function buildApiUrl(baseUrl: string, path: string) {
    const base = normalizeApiBaseUrl(baseUrl);
    const suffix = path.startsWith("/") ? path : `/${path}`;
    return `${base}${suffix}`;
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
    if (apiFormat === "pixelrouter") return "https://pixelrouter.ai/v1";
    if (apiFormat === "martllm") return "https://api.martllm.com/v1";
    if (apiFormat === "openrouter") return "https://openrouter.ai/api/v1";
    if (apiFormat === "nana") return "https://api.nanai.tv/v1";
    if (apiFormat === "newapi") return "";
    if (apiFormat === "evolink") return "https://api.evolink.ai/v1";
    if (apiFormat === "imagineart") return "https://api.imagine.art/v1";
    if (apiFormat === "gemini") return "https://generativelanguage.googleapis.com/v1beta";
    if (apiFormat === "anthropic") return "https://api.anthropic.com/v1";
    if (apiFormat === "seedance") return "https://ark.cn-beijing.volces.com/api/v3";
    if (apiFormat === "minimax") return "https://api.minimaxi.com";
    if (apiFormat === "dashscope") return "https://dashscope.aliyuncs.com";
    if (apiFormat === "loopling") return "https://loopling.ai/v1";
    if (apiFormat === "agnes") return "";
    if (apiFormat === "custom") return "";
    return "https://api.openai.com/v1";
}

function normalizeModelGroups(input?: Record<string, string[]>): Record<string, string[]> {
    if (!input) return {};
    const result: Record<string, string[]> = {};
    for (const [modelName, groups] of Object.entries(input)) {
        const key = modelName.trim();
        if (!key || !Array.isArray(groups)) continue;
        const normalized = uniqueText(groups);
        if (normalized.length) result[key] = normalized;
    }
    return result;
}

export function createModelChannel(input: Partial<ModelChannel> = {}): ModelChannel {
    const apiFormat = normalizeApiFormat(input.apiFormat);
    return {
        id: input.id?.trim() || nanoid(),
        name: normalizeChannelName(input.name),
        baseUrl: input.baseUrl ?? defaultBaseUrlForApiFormat(apiFormat),
        apiKey: input.apiKey ?? "",
        apiFormat,
        models: uniqueText(input.models || []),
        modelGroups: normalizeModelGroups(input.modelGroups),
        creditsPerYuan: input.creditsPerYuan,
        priceMultiplier: input.priceMultiplier,
        priceRoundingMode: input.priceRoundingMode,
        priceRoundingScale: input.priceRoundingScale,
        autoSyncEnabled: input.autoSyncEnabled,
        syncIntervalMinutes: input.syncIntervalMinutes,
        catalogVersion: input.catalogVersion,
        pendingCatalogVersion: input.pendingCatalogVersion,
        catalogSnapshot: input.catalogSnapshot,
        lastSyncedAt: input.lastSyncedAt,
        lastSyncStatus: input.lastSyncStatus,
        lastSyncError: input.lastSyncError,
        evolinkCostSettlementEnabled: input.evolinkCostSettlementEnabled,
    };
}

export function normalizeModelOptionValue(model: string, channels: ModelChannel[]) {
    const trimmed = model.trim();
    if (!trimmed) return "";
    const parsed = parseModelOption(trimmed);
    if (parsed?.channelId === LEGACY_SERVER_CHANNEL_ID) return "";
    if (parsed) return `${parsed.channelId}${CHANNEL_MODEL_SEPARATOR}${parsed.model}`;
    const owner = channels.find((channel) => channel.models.includes(trimmed));
    return owner ? `${owner.id}${CHANNEL_MODEL_SEPARATOR}${trimmed}` : trimmed;
}

export function modelOptionName(model: string) {
    return parseModelOption(model)?.model || model.trim();
}

export function modelOptionLabel(config: AiConfig, model: string, showChannel = true) {
    const value = model.trim();
    const parsed = parseModelOption(value);
    if (!parsed) return value;
    const displayName = config.modelDisplayNames?.[value] || parsed.model;
    if (!showChannel) return displayName;
    const channel = config.channels.find((item) => item.id === parsed.channelId);
    return channel?.name ? `${displayName}（${channel.name}）` : displayName;
}

/** 管理端「我的模型」页签专用：同时展示展示名与真实模型名，如「（dsf-v4）deepseek-v4-flash（渠道名）」。 */
export function modelOptionLabelWithRealName(config: AiConfig, model: string, showChannel = true) {
    const value = model.trim();
    const parsed = parseModelOption(value);
    if (!parsed) return value;
    const realName = parsed.model;
    const displayName = config.modelDisplayNames?.[value];
    const channel = config.channels.find((item) => item.id === parsed.channelId);
    const channelName = channel?.name;
    const displayPrefix = displayName ? `（${displayName}）` : "";
    const channelSuffix = showChannel && channelName ? `（${channelName}）` : "";
    return `${displayPrefix}${realName}${channelSuffix}`;
}

/** 模型选项所属的渠道；没有渠道前缀或渠道已被删除时返回 undefined。 */
export function modelOptionChannel(config: AiConfig, model: string) {
    const parsed = parseModelOption(model.trim());
    return parsed ? config.channels.find((channel) => channel.id === parsed.channelId) : undefined;
}

const MODEL_NAME_COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

/** 按自然字典序比较模型或渠道名称（忽略大小写，数字分段按数值比较）。 */
export function compareModelNames(first: string, second: string): number {
    const normalizedFirst = first.trim();
    const normalizedSecond = second.trim();
    return MODEL_NAME_COLLATOR.compare(normalizedFirst, normalizedSecond) || normalizedFirst.localeCompare(normalizedSecond);
}

/** 按展示名称、真实模型名、渠道名称及完整值比较模型选项，保证同名及同系列模型排列在一起。 */
export function compareModelOptions(config: Pick<AiConfig, "channels" | "modelDisplayNames">, first: string, second: string): number {
    const firstValue = first.trim();
    const secondValue = second.trim();
    const firstDisplayName = config.modelDisplayNames?.[firstValue] || modelOptionName(firstValue);
    const secondDisplayName = config.modelDisplayNames?.[secondValue] || modelOptionName(secondValue);
    return (
        compareModelNames(firstDisplayName, secondDisplayName)
        || compareModelNames(modelOptionName(firstValue), modelOptionName(secondValue))
        || compareModelNames(modelOptionChannel(config as AiConfig, firstValue)?.name || "", modelOptionChannel(config as AiConfig, secondValue)?.name || "")
        || compareModelNames(firstValue, secondValue)
    );
}

/** 对模型选项列表去重并按模型名称自然排序。 */
export function sortModelOptions(models: string[], config: Pick<AiConfig, "channels" | "modelDisplayNames">): string[] {
    return uniqueText(models).sort((first, second) => compareModelOptions(config, first, second));
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueText(channels.flatMap((channel) => channel.models.map((model) => `${channel.id}${CHANNEL_MODEL_SEPARATOR}${model}`)));
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    return sortModelOptions(capability ? capabilityModels(config, capability) : config.models, config);
}

export function resolveModelRequestConfig(config: AiConfig, model: string): AiConfig {
    const normalized = normalizeConfig(config);
    const selectedModel = model || normalized.model || normalized.imageModel;
    const parsed = parseModelOption(selectedModel);
    if (!parsed) return { ...normalized, model: selectedModel };
    const channel = normalized.channels.find((item) => item.id === parsed.channelId);
    if (!channel) return { ...normalized, model: selectedModel };
    return {
        ...normalized,
        model: parsed.model,
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    };
}

function isChannelEvolinkCostSettlementActive(channel: ModelChannel | undefined): boolean {
    if (!channel || channel.apiFormat !== "evolink" || !channel.evolinkCostSettlementEnabled) {
        return false;
    }
    const creditsPerYuan = channel.creditsPerYuan === null || channel.creditsPerYuan === undefined || channel.creditsPerYuan === ""
        ? 10
        : Number(channel.creditsPerYuan);
    const multiplier = channel.priceMultiplier === null || channel.priceMultiplier === undefined || channel.priceMultiplier === ""
        ? 1
        : Number(channel.priceMultiplier);
    return Number.isFinite(creditsPerYuan) && creditsPerYuan > 0 && Number.isFinite(multiplier) && multiplier > 0;
}

function normalizeConfig(config: Partial<AiConfig> = {}): AiConfig {
    const channels = normalizeChannels(config.channels || defaultChannels);
    const models = modelOptionsFromChannels(channels);
    const next: AiConfig = {
        ...defaultConfig,
        ...config,
        channels,
        models,
    };
    if (next.modelCosts.length && channels.length) {
        const channelById = new Map(channels.map((channel) => [channel.id, channel]));
        next.modelCosts = next.modelCosts.map((cost) => {
            const parsed = parseModelOption(cost.model);
            const channel = parsed ? channelById.get(parsed.channelId) : undefined;
            if (!channel) return cost;
            if (channel.apiFormat !== "evolink" || typeof channel.evolinkCostSettlementEnabled === "boolean") {
                const actualCostSettlement =
                    (cost.taskType === "image" || cost.taskType === "video" || cost.taskType === "audio") &&
                    !cost.isCustomModel &&
                    isChannelEvolinkCostSettlementActive(channel);
                if (cost.actualCostSettlement !== actualCostSettlement) {
                    return { ...cost, actualCostSettlement };
                }
            }
            return cost;
        });
    }
    next.models = sortModelOptions(models, next);
    next.imageModels = sortModelOptions(normalizeCapabilityList(next.imageModels, next.models, channels), next);
    next.videoModels = sortModelOptions(normalizeCapabilityList(next.videoModels, next.models, channels), next);
    next.textModels = sortModelOptions(normalizeCapabilityList(next.textModels, next.models, channels), next);
    next.audioModels = sortModelOptions(normalizeCapabilityList(next.audioModels, next.models, channels), next);
    next.imageModel = normalizeSelectedModel(next.imageModel, next.imageModels, channels);
    next.videoModel = normalizeSelectedModel(next.videoModel, next.videoModels, channels);
    next.defaultImageModel = normalizeSelectedModel(next.defaultImageModel, next.imageModels, channels) || next.imageModels[0] || "";
    next.defaultVideoModel = normalizeSelectedModel(next.defaultVideoModel, next.videoModels, channels) || next.videoModels[0] || "";
    next.defaultTextModel = normalizeSelectedModel(next.defaultTextModel, next.textModels, channels) || next.textModels[0] || "";
    next.textModel = normalizeSelectedModel(next.textModel, next.textModels, channels);
    next.audioModel = normalizeSelectedModel(next.audioModel, next.audioModels, channels);
    next.model = normalizeSelectedModel(next.model, next.models, channels) || next.imageModel || next.textModel || next.videoModel;
    next.agentModel = normalizeSelectedModel(next.agentModel, next.textModels, channels) || next.textModel;
    next.baseUrl = next.baseUrl || channels[0]?.baseUrl || "";
    next.apiKey = next.apiKey || channels[0]?.apiKey || "";
    next.apiFormat = normalizeApiFormat(next.apiFormat || channels[0]?.apiFormat);
    next.channelMode = next.channelMode === "local" ? "local" : "remote";
    next.videoGenerationMode = ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame-to-video", "video-upscale"].includes(next.videoGenerationMode)
        ? next.videoGenerationMode : "text-to-video";
    return next;
}

export function configFromModelConfigs(channels: ModelChannel[], modelConfigs: ServerModelConfig[], current: Partial<AiConfig> = {}) {
    // 管理端关闭的模型只保留在配置里供重新开启，不进入各能力可选项和默认模型。
    const selectableConfigs = modelConfigs.filter((item) => item.enabled !== false);
    const valuesByType = (type: ModelCapability) => selectableConfigs.filter((item) => item.modelType === type).map((item) => `${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`);
    const defaultByType = (type: ModelCapability) => {
        const item = selectableConfigs.find((config) => config.modelType === type && config.defaultModel);
        return item ? `${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}` : "";
    };
    return normalizeConfig({
        ...current,
        channels,
        imageModels: valuesByType("image"),
        videoModels: valuesByType("video"),
        textModels: valuesByType("text"),
        audioModels: valuesByType("audio"),
        imageModel: defaultByType("image"),
        videoModel: defaultByType("video"),
        defaultImageModel: defaultByType("image"),
        defaultVideoModel: defaultByType("video"),
        defaultTextModel: defaultByType("text"),
        textModel: defaultByType("text"),
        audioModel: defaultByType("audio"),
        modelCapabilities: modelConfigs.map((item) => ({
            model: `${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`,
            capabilities: item.capabilities,
        })),
        videoModelBillingConfigurations: modelConfigs
            .filter((item) => item.modelType === "video")
            .map((item) => ({
                model: `${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`,
                capabilities: item.capabilities,
                videoBillingConfiguration: item.videoBillingConfiguration || null,
                isCustomModel: item.isCustomModel,
                videoGenerationConstraints: Object.fromEntries(Object.entries(item.customModelConfig || {})
                    .filter(([, group]) => group.videoGenerationConstraints)
                    .map(([mode, group]) => [mode, group.videoGenerationConstraints!])),
            })),
        modelDisplayNames: Object.fromEntries(
            modelConfigs
                .filter((item) => item.displayName && item.displayName !== item.modelName)
                .map((item) => [`${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`, item.displayName!]),
        ),
        modelIcons: Object.fromEntries(
            modelConfigs
                .filter((item) => item.modelIcon)
                .map((item) => [`${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`, item.modelIcon!]),
        ),
        modelDescriptions: Object.fromEntries(
            modelConfigs
                .filter((item) => item.description?.trim())
                .map((item) => [`${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`, item.description!.trim()]),
        ),
        modelSuccessRateStats: Object.fromEntries(
            modelConfigs
                .filter((item) => item.successRateStats && item.successRateStats.totalCount > 0)
                .map((item) => [`${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`, item.successRateStats!]),
        ),
        modelCosts: modelConfigs.map((item) => {
            const channel = channels.find((entry) => entry.id === item.channelId);
            const actualCostSettlement =
                (item.modelType === "image" || item.modelType === "video" || item.modelType === "audio") &&
                !item.isCustomModel &&
                isChannelEvolinkCostSettlementActive(channel);
            return {
                model: `${item.channelId}${CHANNEL_MODEL_SEPARATOR}${item.modelName}`,
                taskType: item.modelType,
                credits: item.creditCost,
                ownerTeamId: item.ownerTeamId,
                unit: normalizeModelCreditUnit(item.creditUnit, item.modelType),
                resolutionPrices: item.imageBillingConfiguration?.resolutionPrices,
                imageBillingConfiguration: item.modelType === "image" ? (item.imageBillingConfiguration ?? null) : null,
                audioBillingConfiguration: item.modelType === "audio" ? (item.audioBillingConfiguration ?? null) : null,
                textBillingConfiguration: item.modelType === "text" ? (item.textBillingConfiguration ?? null) : null,
                isCustomModel: Boolean(item.isCustomModel),
                actualCostSettlement,
            };
        }),
    });
}

export function configFromServerModels(modelList: ServerAiModelList | null) {
    const models = modelList?.models || [];
    const channels = new Map<string, ModelChannel>();
    for (const model of models) {
        const parsed = parseModelOption(model.value);
        if (!parsed) continue;
        const channel =
            channels.get(parsed.channelId) ||
            createModelChannel({
                id: parsed.channelId,
                name: model.provider,
                apiFormat: model.apiFormat,
                baseUrl: "",
                apiKey: "",
                models: [],
                evolinkCostSettlementEnabled: false,
            });
        if (!channel.models.includes(parsed.model)) channel.models.push(parsed.model);
        if (model.actualCostSettlement && normalizeApiFormat(model.apiFormat) === "evolink") {
            channel.evolinkCostSettlementEnabled = true;
        }
        channels.set(parsed.channelId, channel);
    }
    const defaultByType = (capability: ModelCapability) => models.find((model) => model.capability === capability && model.defaultModel)?.value || "";
    return normalizeConfig({
        channels: [...channels.values()],
        imageModels: modelList?.imageModels || [],
        videoModels: modelList?.videoModels || [],
        textModels: modelList?.textModels || [],
        audioModels: modelList?.audioModels || [],
        imageModel: defaultByType("image"),
        videoModel: defaultByType("video"),
        defaultImageModel: defaultByType("image"),
        defaultVideoModel: defaultByType("video"),
        defaultTextModel: defaultByType("text"),
        textModel: defaultByType("text"),
        audioModel: defaultByType("audio"),
        modelCosts: models.map((model) => ({
            model: model.value,
            taskType: model.capability as ModelCapability,
            credits: model.creditCost,
            ownerTeamId: model.ownerTeamId,
            unit: normalizeModelCreditUnit(model.creditUnit, model.capability as ModelCapability),
            resolutionPrices: model.imageBillingConfiguration?.resolutionPrices,
            imageBillingConfiguration: model.capability === "image" ? (model.imageBillingConfiguration ?? null) : null,
            audioBillingConfiguration: model.capability === "audio" ? (model.audioBillingConfiguration ?? null) : null,
            textBillingConfiguration: model.capability === "text" ? (model.textBillingConfiguration ?? null) : null,
            isCustomModel: Boolean(model.isCustomModel),
            actualCostSettlement: Boolean(model.actualCostSettlement),
        })),
        modelCapabilities: models.map((model) => ({ model: model.value, capabilities: model.capabilities || [] })),
        videoModelBillingConfigurations: models
            .filter((model) => model.capability === "video")
            .map((model) => ({
                model: model.value,
                capabilities: model.capabilities || [],
                videoBillingConfiguration: model.videoBillingConfiguration || null,
                isCustomModel: model.isCustomModel,
                videoGenerationConstraints: model.videoGenerationConstraints || {},
            })),
        modelDisplayNames: Object.fromEntries(
            models
                .filter((model) => model.label && model.label !== modelOptionName(model.value))
                .map((model) => [model.value, model.label]),
        ),
        modelIcons: Object.fromEntries(
            models
                .filter((model) => model.icon)
                .map((model) => [model.value, model.icon!]),
        ),
        modelDescriptions: Object.fromEntries(
            models
                .filter((model) => model.description?.trim())
                .map((model) => [model.value, model.description!.trim()]),
        ),
        modelSuccessRateStats: Object.fromEntries(
            models
                .filter((model) => model.successRateStats && model.successRateStats.totalCount > 0)
                .map((model) => [model.value, model.successRateStats!]),
        ),
    });
}

function normalizeCapabilityList(models: string[] | undefined, allModels: string[], channels: ModelChannel[]) {
    const normalized = uniqueText((models || []).map((model) => normalizeModelOptionValue(model, channels)));
    return normalized.filter((model) => allModels.includes(model));
}

function normalizeSelectedModel(model: string | undefined, options: string[], channels: ModelChannel[]) {
    const value = normalizeModelOptionValue(model || "", channels);
    if (!options.length || !value) return "";
    if (options.includes(value)) return value;
    const byName = options.find((item) => modelOptionName(item) === value || modelOptionName(item) === modelOptionName(value));
    return byName || "";
}

function normalizeChannels(channels: Array<Partial<ModelChannel>>): ModelChannel[] {
    const normalized = channels.map((channel) => createModelChannel(channel)).filter((channel) => channel.id);
    return normalized.filter((channel) => channel.id !== LEGACY_SERVER_CHANNEL_ID);
}

function normalizeObjectStorages(storages: Array<Partial<ObjectStorageConfig>>): ObjectStorageConfig[] {
    const normalized = storages.map((storage) => createObjectStorageConfig(storage));
    const list = normalized.length ? normalized : [defaultObjectStorage];
    const hasDefault = list.some((storage) => storage.defaultStorage);
    return list.map((storage, index) => ({ ...storage, defaultStorage: hasDefault ? storage.defaultStorage : index === 0 }));
}

export function createObjectStorageConfig(input: Partial<ObjectStorageConfig> = {}): ObjectStorageConfig {
    return {
        id: input.id?.trim() || nanoid(),
        name: input.name?.trim() || translate("settings.unnamedObjectStorage"),
        provider: input.provider || "tencentCos",
        accessKey: input.accessKey || "",
        secretKey: input.secretKey || "",
        bucket: input.bucket || "",
        region: input.region || "",
        endpoint: input.endpoint || "",
        directory: input.directory || "novanova-studio",
        publicBaseUrl: input.publicBaseUrl || "",
        lastTestedAt: input.lastTestedAt || "",
        defaultStorage: Boolean(input.defaultStorage),
    };
}

function resolveActiveObjectStorageId(storages: ObjectStorageConfig[], preferredId?: string) {
    if (preferredId && storages.some((storage) => storage.id === preferredId)) return preferredId;
    return storages.find((storage) => storage.defaultStorage)?.id || storages[0].id;
}

function capabilityModels(config: AiConfig, capability: ModelCapability) {
    if (capability === "image") return config.imageModels;
    if (capability === "video") return config.videoModels;
    if (capability === "audio") return config.audioModels;
    return config.textModels;
}

function parseModelOption(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index <= 0 || index >= value.length - CHANNEL_MODEL_SEPARATOR.length) return null;
    return {
        channelId: value.slice(0, index),
        model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length),
    };
}

function normalizeApiFormat(value: unknown): ApiCallFormat {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : value;
    if (normalized === "pixelrouter" || normalized === "martllm" || normalized === "openrouter" || normalized === "nana" || normalized === "newapi" || normalized === "evolink" || normalized === "imagineart" || normalized === "gemini" || normalized === "agnes" || normalized === "anthropic" || normalized === "seedance" || normalized === "minimax" || normalized === "dashscope" || normalized === "loopling" || normalized === "custom") return normalized;
    return "openai";
}

/** 归一化模型计费单位：文本固定 token，图片支持 generation/token，视频支持 generation/second/token，音频支持 generation/second/token/character。 */
export function normalizeModelCreditUnit(value: unknown, modelType: ModelCapability): ModelCreditUnit {
    if (modelType === "text") return "token";
    if (modelType === "audio") {
        if (value === "second" || value === "token" || value === "character") return value;
        return "generation";
    }
    if (value === "token" && (modelType === "image" || modelType === "video")) return "token";
    return modelType === "video" && value === "second" ? "second" : "generation";
}

/** 归一化服务端模型配置，兼容未返回计费单位的历史接口。 */
export function normalizeServerModelConfig(config: ServerModelConfig): ServerModelConfig {
    return {
        ...config,
        displayName: config.displayName || null,
        modelIcon: config.modelIcon || null,
        customBodyParameters: isJsonObject(config.customBodyParameters) ? { ...config.customBodyParameters } : {},
        isCustomModel: Boolean(config.isCustomModel),
        // 未返回该字段的历史响应按开启处理，避免升级后所有模型被隐藏。
        enabled: config.enabled !== false,
        customModelConfig: config.customModelConfig || {},
        creditUnit: normalizeModelCreditUnit(config.creditUnit, config.modelType),
        requestConcurrency: normalizeModelRequestConcurrency(config.requestConcurrency, config.modelType),
        convertImageSizeToPixels: config.modelType === "image" && Boolean(config.convertImageSizeToPixels),
        evolinkQualityAsResolution: config.modelType === "image" && Boolean(config.evolinkQualityAsResolution),
        imageSizeMappings: config.modelType === "image" ? cloneImageSizeMappings(config.imageSizeMappings) : null,
        imageBillingConfiguration: config.modelType === "image" && config.imageBillingConfiguration
            ? {
                  ...config.imageBillingConfiguration,
                  resolutionPrices: { ...(config.imageBillingConfiguration.resolutionPrices || {}) },
              }
            : null,
        audioBillingConfiguration: config.modelType === "audio" && config.audioBillingConfiguration
            ? { ...config.audioBillingConfiguration }
            : null,
        textBillingConfiguration: config.modelType === "text" ? (config.textBillingConfiguration ?? null) : null,
    };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** 归一化模型同时并发数，视频模型缺省使用默认值 10，其余模型使用默认值 1。 */
export function normalizeModelRequestConcurrency(value: unknown, modelType?: ModelCapability) {
    const fallback = modelType === "video" ? 10 : 1;
    return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

function normalizeApiBaseUrl(baseUrl: string) {
    return baseUrl.trim().replace(/\/+$/, "");
}

function uniqueText(items: string[]) {
    return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean)));
}
