"use client";

import { creditText } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { createTextBillingConfiguration, DEFAULT_STORY_BIBLE_CAPACITY, formatContextWindowTokens } from "@/shared/lib/token-billing";
import { findOffPeakPricingIssue, TextOffPeakPricingEditor } from "./text-off-peak-pricing-editor";
import { findInputLengthTiersIssue, TextInputLengthTiersEditor } from "./text-input-length-tiers-editor";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { Alert, App, Button, Checkbox, Collapse, Form, Input, InputNumber, Modal, Radio, Segmented, Select, Space, Switch, Tabs } from "antd";
import { nanoid } from "nanoid";
import { AudioLines, Braces, ChevronDown, ChevronUp, Clapperboard, CloudUpload, Copy, CreditCard, Image, Info, Pencil, Plus, RefreshCw, Search, TextCursorInput, Trash2, Upload, Video, Wifi } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { canManageCurrentSpace, useTeamStore } from "@/features/team/stores/use-team-store";
import { ModelIcon } from "@/features/settings/components/model-picker";
import { groupModelOptionsByChannel } from "@/features/settings/lib/model-picker-groups";
import { MODEL_ICON_MONOCHROME_KEYS, MODEL_ICON_OPTIONS } from "@/features/settings/components/model-icon";
import { createModelCapabilityOptions, configFromModelConfigs, createModelChannel, createObjectStorageConfig, defaultBaseUrlForApiFormat, MODEL_CAPABILITY_OPTIONS, modelOptionChannel, modelOptionLabelWithRealName, normalizeModelOptionValue, sortModelOptions, useConfigStore, type ApiCallFormat, type AudioBillingUnit, type ModelCapability, type ModelChannel, type VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import { createAudioBillingConfiguration, resolveAudioBillingUnit } from "@/features/generation/lib/audio-billing";
import { createVideoGenerationCapabilityOptions, DEFAULT_VIDEO_MINIMUM_DURATION_SECONDS, UNLIMITED_VIDEO_DURATION_SECONDS, VIDEO_GENERATION_CAPABILITY_OPTIONS, VIDEO_RESOLUTION_OPTIONS, createVideoBillingConfiguration } from "@/features/generation/lib/video-billing";
import { isObjectStorageReady, objectStorageReadyMessage, testObjectStorageUpload } from "@/features/storage/services/object-storage";
import { isReasoningEffortDisabled, reasoningEffortOptions, supportsThinkingConfiguration, type ReasoningEffort } from "@/features/settings/lib/model-thinking-configuration";
import { createChannel, createModelConfig, createObjectStorage as createServerObjectStorage, deleteChannel as deleteServerChannel, deleteModelConfig, deleteObjectStorage as deleteServerObjectStorage, enableOfficialModelFollow, getModelStatsSettings, getTimeoutSettings, saveModelStatsSettings, syncOfficialChannelCatalog, updateTimeoutSettings, refreshChannelModels as refreshServerChannelModels, setDefaultModel, setDefaultObjectStorage as setServerDefaultObjectStorage, updateChannel as updateServerChannel, updateModelConfig, updateObjectStorage as updateServerObjectStorage, type ServerModelConfig, type TimeoutSettings } from "@/services/api/server-channels";
import { getCreditSettings, getCheckInRewardSettings, getFirstPurchaseBonusSettings, getInvitationRewardSettings, updateCheckInRewardSettings, updateCreditSettings, updateFirstPurchaseBonusSettings, updateInvitationRewardSettings } from "@/services/api/server-credits";
import type { ObjectStorageConfig, ObjectStorageProvider } from "@/shared/types/object-storage";
import { blockingModelConfigDependencyIssues, createDraftModelConfigs, modelConfigDependencyIssues, reconcileModelConfigDraft, updateModelConfigSelection } from "./model-config-draft";
import { applyNanaCatalogToDraftModelConfig, filterChannelModelsByType } from "./nana-catalog-mapper";
import { useConfigurationLeaveGuard } from "../use-configuration-leave-guard";
import { cloneImageSizeMappings, IMAGE_RESOLUTIONS, normalizeImageSizeMappings, type ImageResolution, type ImageSizeMappings } from "@/features/generation/lib/image-size-mappings";
import { isValidImageResolutionPrice } from "@/features/generation/lib/image-billing";
import { ImageSizeMappingsEditor } from "./image-size-mappings-editor";
import { ModelSelectModal, type ChannelModelGroup } from "./model-select-modal";
import { ModelConfigCopyModal } from "./model-config-copy-modal";
import { ModelConfigImportModal } from "./model-config-import-modal";
import { buildCustomModelTransferJson } from "./model-config-transfer";
import { applyCustomConfigCopy, copyModelConfig } from "./model-config-copy";
import type { CustomGroupField, CustomModelMode } from "./model-config-copy";
import { ModelConfigAutoFillModal } from "./model-config-auto-fill-modal";
import { VideoGenerationConstraintsEditor } from "./video-generation-constraints-editor";
import { isAudioCapableVideoMode, videoConstraintConfigurationIssues } from "@/features/generation/lib/video-generation-constraints";
import { CreditProductManagement } from "./credit-product-management";
import { ImagePassManagement } from "./image-pass-management";
import { getClientDownloadSettings, saveClientDownloadSettings, type ClientDownloadSettings } from "@/services/api/client-download-settings";
import { getSiteSettings, saveCreditStoreSettings } from "@/services/api/site-settings";
import { DEFAULT_SITE_SETTINGS, normalizeSiteSettings, useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import { AutoFillButton, ChannelModelDiffSummary, ChannelModelListEditor, CustomModelGroupEditor, ModelFieldTrigger, apiFormatLabelNode, clearVideoModePrices, cloneChannels, cloneModelConfig, cloneModelConfigs, cloneObjectStorages, createChannelModelGroups, createDraftModelConfig, customVideoConfigurationIssue, defaultCollapsedEditingCapabilities, diffFetchedModels, emptyCustomModelGroup, formatImageResolutionPrice, formatModelBillingSummary, formatTimestamp, isDefaultObjectStoragePlaceholder, modelConfigValue, normalizeModelConfigForSave, sameModelConfigForUpdate, sameValue, uniqueModels, updateVideoReferenceVideoInputPrice, updateVideoResolutionPrice } from "@/app/(user)/admin/system/components/system-configuration-helpers";

export type ConfigurationTabKey = "channels" | "models" | "credits" | "creditProducts" | "imagePasses" | "invitationReward" | "checkIn" | "firstPurchaseBonus" | "objectStorage" | "timeouts" | "modelStats" | "clientDownload" | "creditStore";

const isValidHttpUrl = (value: string) => {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
};

const defaultTimeoutSettings = (): TimeoutSettings => ({
    aiRequestBodyTimeoutSeconds: 60,
    storyboardAgentTimeoutSeconds: 600,
    scriptAgentTimeoutSeconds: 600,
    storyBibleAgentTimeoutSeconds: 600,
    taskWaitTimeoutSeconds: 300,
    videoTaskWaitTimeoutSeconds: 900,
    videoCompositionExecutionTimeoutSeconds: 1800,
    tencentCosSocketTimeoutMilliseconds: 120000,
    aiTaskPollingIntervalSeconds: 5,
    officialCatalogSyncIntervalMinutes: 5,
});

const timeoutSettingsSignature = (settings: TimeoutSettings) =>
    [
        settings.aiRequestBodyTimeoutSeconds,
        settings.storyboardAgentTimeoutSeconds,
        settings.scriptAgentTimeoutSeconds,
        settings.storyBibleAgentTimeoutSeconds,
        settings.taskWaitTimeoutSeconds,
        settings.videoTaskWaitTimeoutSeconds,
        settings.videoCompositionExecutionTimeoutSeconds,
        settings.tencentCosSocketTimeoutMilliseconds,
        settings.aiTaskPollingIntervalSeconds,
        settings.officialCatalogSyncIntervalMinutes,
    ].join(",");

type ModelGroup = {
    capability: ModelCapability;
    modelKey: "imageModel" | "videoModel" | "textModel" | "audioModel";
    modelsKey: "imageModels" | "videoModels" | "textModels" | "audioModels";
    defaultLabel: string;
    optionsLabel: string;
};

const createModelGroups = (translator: typeof translate = translate): ModelGroup[] => [
    {
        capability: "image",
        modelKey: "imageModel",
        modelsKey: "imageModels",
        get defaultLabel() {
            return translator("appShell.defaultImageModel");
        },
        get optionsLabel() {
            return translator("appShell.availableImageModels");
        },
    },
    {
        capability: "video",
        modelKey: "videoModel",
        modelsKey: "videoModels",
        get defaultLabel() {
            return translator("appShell.defaultVideoModel");
        },
        get optionsLabel() {
            return translator("appShell.availableVideoModels");
        },
    },
    {
        capability: "text",
        modelKey: "textModel",
        modelsKey: "textModels",
        get defaultLabel() {
            return translator("appShell.defaultTextModel");
        },
        get optionsLabel() {
            return translator("appShell.availableTextModels");
        },
    },
    {
        capability: "audio",
        modelKey: "audioModel",
        modelsKey: "audioModels",
        get defaultLabel() {
            return translator("appShell.defaultAudioModel");
        },
        get optionsLabel() {
            return translator("appShell.availableAudioModels");
        },
    },
];

const createCapabilityGroups = (translator: typeof translate = translate): Array<{ capability: ModelCapability; modelsKey: "textModels" | "imageModels" | "videoModels" | "audioModels"; label: string }> => [
    {
        capability: "text",
        modelsKey: "textModels",
        get label() {
            return translator("appShell.textModel");
        },
    },
    {
        capability: "image",
        modelsKey: "imageModels",
        get label() {
            return translator("appShell.imageModel");
        },
    },
    {
        capability: "video",
        modelsKey: "videoModels",
        get label() {
            return translator("appShell.videoModel");
        },
    },
    {
        capability: "audio",
        modelsKey: "audioModels",
        get label() {
            return translator("appShell.audioModel");
        },
    },
];

const modelIconSelectOptions = MODEL_ICON_OPTIONS.map((option) => ({
    value: option.value,
    searchText: `${option.label} ${option.value}`.toLowerCase(),
    label: (
        <span className="inline-flex items-center gap-2">
            {option.path ? (
                <span className={MODEL_ICON_MONOCHROME_KEYS.has(option.value) ? "model-picker-icon-monochrome inline-flex size-5 shrink-0 items-center justify-center rounded-md" : "inline-flex size-5 shrink-0 items-center justify-center rounded-md"}>
                    <img src={option.path} alt="" loading="lazy" className={option.value === "qwen" ? "model-icon-qwen size-4 rounded-[3px]" : "size-4 rounded-[3px]"} />
                </span>
            ) : option.value === "clapperboard" ? (
                <Clapperboard className="size-4 opacity-70" />
            ) : null}
            <span>{option.label}</span>
        </span>
    ),
}));

const createApiFormatOptions = (translator: typeof translate = translate): Array<{ label: ReactNode; value: ApiCallFormat }> => [
    { label: "OpenAI", value: "openai" },
    { label: "OpenRouter", value: "openrouter" },
    {
        get label() {
            return apiFormatLabelNode("nana");
        },
        value: "nana",
    },
    { label: "New API", value: "newapi" },
    { label: "Evolink", value: "evolink" },
    { label: "ImagineArt", value: "imagineart" },
    { label: "Gemini", value: "gemini" },
    { label: "Pixel Router", value: "pixelrouter" },
    { label: "MartLLM", value: "martllm" },
    { label: "Agnes", value: "agnes" },
    { label: "Anthropic", value: "anthropic" },
    { label: "Seedance", value: "seedance" },
    { label: "MiniMax", value: "minimax" },
    {
        get label() {
            return translator("appShell.dashscopeNative");
        },
        value: "dashscope",
    },
    { label: "loopling", value: "loopling" },
    {
        get label() {
            return translator("appShell.custom");
        },
        value: "custom",
    },
];

const createObjectStorageProviderOptions = (translator: typeof translate = translate): Array<{ label: string; value: ObjectStorageProvider }> => [
    {
        get label() {
            return translator("appShell.tencentCloudCOS");
        },
        value: "tencentCos",
    },
    {
        get label() {
            return translator("appShell.alibabaCloudOSS");
        },
        value: "aliyunOss",
    },
    {
        get label() {
            return translator("appShell.qiniuCloudKodo");
        },
        value: "qiniuKodo",
    },
    {
        get label() {
            return translator("appShell.cloudflareR2");
        },
        value: "cloudflareR2",
    },
    {
        get label() {
            return translator("appShell.localStorage");
        },
        value: "localStorage",
    },
];

const createQiniuRegionOptions = (translator: typeof translate = translate) => [
    {
        get label() {
            return translator("appShell.eastChinaZhejiangZ0");
        },
        value: "z0",
    },
    {
        get label() {
            return translator("appShell.eastChinaZhejiang2CnEast2");
        },
        value: "cn-east-2",
    },
    {
        get label() {
            return translator("appShell.northChinaHebeiZ1");
        },
        value: "z1",
    },
    {
        get label() {
            return translator("appShell.southChinaGuangdongZ2");
        },
        value: "z2",
    },
    {
        get label() {
            return translator("appShell.northAmericaLosAngelesNa0");
        },
        value: "na0",
    },
    {
        get label() {
            return translator("appShell.asiaPacificSingaporeAs0");
        },
        value: "as0",
    },
];

const createObjectStorageProviderFields = (
    translator: typeof translate = translate,
): Record<ObjectStorageProvider, { accessKeyLabel: string; secretKeyLabel: string; bucketPlaceholder: string; regionLabel: string; regionPlaceholder: string; endpointPlaceholder?: string; publicBaseUrlExtra: string }> => ({
    tencentCos: {
        accessKeyLabel: "SecretId",
        secretKeyLabel: "SecretKey",
        bucketPlaceholder: "example-1250000000",
        regionLabel: "Region",
        regionPlaceholder: "ap-guangzhou",
        get publicBaseUrlExtra() {
            return translator("appShell.defaultsToHttpsCosMyqcloudCom");
        },
    },
    aliyunOss: {
        accessKeyLabel: "AccessKey ID",
        secretKeyLabel: "AccessKey Secret",
        bucketPlaceholder: "example-bucket",
        get regionLabel() {
            return translator("appShell.regionID");
        },
        regionPlaceholder: "cn-hangzhou",
        get publicBaseUrlExtra() {
            return translator("appShell.leaveBlankToGenerateTheURLFromBucketAnd");
        },
    },
    qiniuKodo: {
        accessKeyLabel: "AccessKey",
        secretKeyLabel: "SecretKey",
        bucketPlaceholder: "example-bucket",
        get regionLabel() {
            return translator("appShell.region");
        },
        get regionPlaceholder() {
            return translator("appShell.selectARegion");
        },
        get publicBaseUrlExtra() {
            return translator("appShell.enterACDNOrCustomDomainBoundToThis");
        },
    },
    cloudflareR2: {
        accessKeyLabel: "Access Key ID",
        secretKeyLabel: "Secret Access Key",
        bucketPlaceholder: "example-bucket",
        regionLabel: "Region",
        regionPlaceholder: "auto",
        endpointPlaceholder: "https://<ACCOUNT_ID>.r2.cloudflarestorage.com",
        get publicBaseUrlExtra() {
            return translator("appShell.enterACloudflareR2PublicURL");
        },
    },
    localStorage: {
        accessKeyLabel: "",
        secretKeyLabel: "",
        bucketPlaceholder: "",
        regionLabel: "",
        regionPlaceholder: "",
        get publicBaseUrlExtra() {
            return translator("appShell.localStoragePublicUrlExtra");
        },
    },
});

export type SystemConfigurationHandle = {
    /** 当前「我的渠道」是否存在未保存的新增、编辑或删除更改 */
    hasUnsavedChannelChanges: () => boolean;
    /** 触发保存当前「我的渠道」草稿，保存成功返回 true */
    saveChannels: () => Promise<boolean>;
};

/**
 * 系统配置面板。
 *
 * @param activeTab 受控的当前配置页签，由管理后台左侧菜单驱动
 * @param onTabChange 页签变化回调，用于把当前页签同步给左侧菜单
 * @return 配置面板
 */
export const SystemConfiguration = forwardRef<SystemConfigurationHandle, { activeTab?: ConfigurationTabKey; onTabChange?: (tabKey: ConfigurationTabKey) => void }>(function SystemConfiguration(
    { activeTab: controlledActiveTab, onTabChange },
    ref,
) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const team = useTeamStore((state) => state.team);
    const config = useConfigStore((state) => state.config);
    const modelConfigs = useConfigStore((state) => state.modelConfigs);
    const objectStorages = useConfigStore((state) => state.objectStorages);
    const refreshChannels = useConfigStore((state) => state.refreshChannels);
    const refreshModelConfiguration = useConfigStore((state) => state.refreshModelConfiguration);
    const refreshObjectStorages = useConfigStore((state) => state.refreshObjectStorages);
    const [innerActiveTab, setInnerActiveTab] = useState<ConfigurationTabKey>("channels");
    const activeTab = controlledActiveTab ?? innerActiveTab;
    const [draftsReady, setDraftsReady] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [savingTab, setSavingTab] = useState<ConfigurationTabKey | "">("");
    const [loadingChannelId, setLoadingChannelId] = useState("");
    const [syncingChannelId, setSyncingChannelId] = useState("");
    const [updatingFollowModelId, setUpdatingFollowModelId] = useState("");
    const autoFetchedSignatureRef = useRef<Record<string, string>>({});
    const [modelListDiffs, setModelListDiffs] = useState<Record<string, { added: string[]; missing: string[] }>>({});
    const [refreshingObjectStorages, setRefreshingObjectStorages] = useState(false);
    const [testingObjectStorageId, setTestingObjectStorageId] = useState("");
    const [testedObjectStorageId, setTestedObjectStorageId] = useState("");
    const [objectStorageTestUrl, setObjectStorageTestUrl] = useState("");
    const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
    const [channelFormatFilter, setChannelFormatFilter] = useState<string>("");
    const [channelSearch, setChannelSearch] = useState("");
    const [activeModelCapabilityTab, setActiveModelCapabilityTab] = useState<ModelCapability>("image");
    const [modelCapabilitySearch, setModelCapabilitySearch] = useState("");
    const [modelCapabilityChannelFilter, setModelCapabilityChannelFilter] = useState<string>("");
    const [collapsedObjectStorageIds, setCollapsedObjectStorageIds] = useState<string[]>([]);
    const [channelBaseline, setChannelBaseline] = useState<ModelChannel[]>([]);
    const [draftChannels, setDraftChannels] = useState<ModelChannel[]>([]);
    const [modelConfigBaseline, setModelConfigBaseline] = useState<ServerModelConfig[]>([]);
    const [draftModelConfigs, setDraftModelConfigs] = useState<ServerModelConfig[]>([]);
    const [objectStorageBaseline, setObjectStorageBaseline] = useState<ObjectStorageConfig[]>([]);
    const [draftObjectStorages, setDraftObjectStorages] = useState<ObjectStorageConfig[]>([]);
    const [creditBaseline, setCreditBaseline] = useState<CreditAmount>(100);
    const [draftInitialCredits, setDraftInitialCredits] = useState<CreditAmount>(100);
    const [invitationRewardBaseline, setInvitationRewardBaseline] = useState<CreditAmount>(0);
    const [draftInvitationRewardCredits, setDraftInvitationRewardCredits] = useState<CreditAmount>(0);
    const [checkInBaseline, setCheckInBaseline] = useState<CreditAmount>(0);
    const [draftCheckInCredits, setDraftCheckInCredits] = useState<CreditAmount>(0);
    const [firstPurchaseBonusBaseline, setFirstPurchaseBonusBaseline] = useState<CreditAmount>(0);
    const [draftFirstPurchaseBonusPercent, setDraftFirstPurchaseBonusPercent] = useState<CreditAmount>(0);
    const [timeoutBaseline, setTimeoutBaseline] = useState<TimeoutSettings>(defaultTimeoutSettings);
    const [draftTimeoutSettings, setDraftTimeoutSettings] = useState<TimeoutSettings>(defaultTimeoutSettings);
    const [modelStatsBaselineDays, setModelStatsBaselineDays] = useState<number>(3);
    const [draftModelStatsDays, setDraftModelStatsDays] = useState<number>(3);
    const [clientDownloadBaseline, setClientDownloadBaseline] = useState<ClientDownloadSettings>({ macIntelUrl: null, macAppleSiliconUrl: null, windowsUrl: null });
    const [draftClientDownload, setDraftClientDownload] = useState<ClientDownloadSettings>({ macIntelUrl: null, macAppleSiliconUrl: null, windowsUrl: null });
    const [creditStoreBaselineUrl, setCreditStoreBaselineUrl] = useState<string>("");
    const [draftCreditStoreUrl, setDraftCreditStoreUrl] = useState<string>("");
    const [editingModelConfig, setEditingModelConfig] = useState<ServerModelConfig | null>(null);
    const [modelPicker, setModelPicker] = useState<{ capability: ModelCapability; mode: "options" | "default" } | null>(null);
    const [editingCustomBodyParameters, setEditingCustomBodyParameters] = useState("{}");
    const [collapsedEditingCapabilities, setCollapsedEditingCapabilities] = useState<string[]>([]);
    const [modelEditorTab, setModelEditorTab] = useState<"basic" | "capabilities" | "advanced">("basic");
    const [activeEditingVideoMode, setActiveEditingVideoMode] = useState<VideoGenerationMode>("text-to-video");
    const [activeEditingImageMode, setActiveEditingImageMode] = useState<string>("text-to-image");
    const [modelConfigCopyScope, setModelConfigCopyScope] = useState<"full" | "custom" | null>(null);
    const [modelConfigImportTarget, setModelConfigImportTarget] = useState<ServerModelConfig | null>(null);
    const [autoFillConfigMode, setAutoFillConfigMode] = useState<VideoGenerationMode | null>(null);
    const editingModelIsMedia = Boolean(editingModelConfig && (editingModelConfig.modelType === "image" || editingModelConfig.modelType === "video"));

    const resetChannelDraft = useCallback(() => {
        const channels = cloneChannels(useConfigStore.getState().managedChannels);
        setChannelBaseline(channels);
        setDraftChannels(cloneChannels(channels));
        setEditingChannelId(null);
    }, []);

    const resetModelConfigDraft = useCallback(() => {
        const configs = cloneModelConfigs(useConfigStore.getState().modelConfigs);
        setModelConfigBaseline(configs);
        setDraftModelConfigs(cloneModelConfigs(configs));
    }, []);

    const resetObjectStorageDraft = useCallback(() => {
        const storages = cloneObjectStorages(useConfigStore.getState().objectStorages);
        setObjectStorageBaseline(storages);
        setDraftObjectStorages(cloneObjectStorages(storages));
        setCollapsedObjectStorageIds(storages.map((storage) => storage.id));
    }, []);

    const resetAllDrafts = useCallback(() => {
        resetChannelDraft();
        resetModelConfigDraft();
        resetObjectStorageDraft();
        setTestedObjectStorageId("");
        setObjectStorageTestUrl("");
    }, [resetChannelDraft, resetModelConfigDraft, resetObjectStorageDraft]);

    useEffect(() => {
        if (!canManageCurrentSpace()) return;
        setDraftsReady(false);
        setLoadError("");
        let active = true;
        void Promise.all([
            refreshModelConfiguration(),
            refreshObjectStorages(),
            useTeamStore.getState().team ? Promise.resolve({ initialCredits: "0" }) : getCreditSettings(),
            useTeamStore.getState().team ? Promise.resolve({ invitationRewardCredits: "0" }) : getInvitationRewardSettings(),
            useTeamStore.getState().team ? Promise.resolve({ checkInCredits: "0" }) : getCheckInRewardSettings(),
            useTeamStore.getState().team ? Promise.resolve({ percent: "0" }) : getFirstPurchaseBonusSettings(),
            useTeamStore.getState().team ? Promise.resolve(defaultTimeoutSettings()) : getTimeoutSettings(),
            useTeamStore.getState().team ? Promise.resolve({ macIntelUrl: null, macAppleSiliconUrl: null, windowsUrl: null }) : getClientDownloadSettings(),
            useTeamStore.getState().team ? Promise.resolve({ successRateWindowDays: 3 }) : getModelStatsSettings(),
            useTeamStore.getState().team ? Promise.resolve(DEFAULT_SITE_SETTINGS) : getSiteSettings(),
        ])
            .then(([, , creditSettings, invitationRewardSettings, checkInSettings, firstPurchaseBonusSettings, timeoutSettings, clientDownloadSettings, modelStatsSettings, siteSettings]) => {
                if (!active) return;
                resetAllDrafts();
                setCreditBaseline(creditSettings.initialCredits);
                setDraftInitialCredits(creditSettings.initialCredits);
                setInvitationRewardBaseline(invitationRewardSettings.invitationRewardCredits);
                setDraftInvitationRewardCredits(invitationRewardSettings.invitationRewardCredits);
                setCheckInBaseline(checkInSettings.checkInCredits);
                setDraftCheckInCredits(checkInSettings.checkInCredits);
                setFirstPurchaseBonusBaseline(firstPurchaseBonusSettings.percent);
                setDraftFirstPurchaseBonusPercent(firstPurchaseBonusSettings.percent);
                const mergedTimeouts = { ...defaultTimeoutSettings(), ...timeoutSettings };
                setTimeoutBaseline(mergedTimeouts);
                setDraftTimeoutSettings(mergedTimeouts);
                const normalizedClientDownload: ClientDownloadSettings = {
                    macIntelUrl: clientDownloadSettings?.macIntelUrl || null,
                    macAppleSiliconUrl: clientDownloadSettings?.macAppleSiliconUrl || null,
                    windowsUrl: clientDownloadSettings?.windowsUrl || null,
                };
                setClientDownloadBaseline(normalizedClientDownload);
                setDraftClientDownload(normalizedClientDownload);
                const windowDays = modelStatsSettings?.successRateWindowDays && modelStatsSettings.successRateWindowDays >= 1
                    ? modelStatsSettings.successRateWindowDays
                    : 3;
                setModelStatsBaselineDays(windowDays);
                setDraftModelStatsDays(windowDays);
                const normalizedSite = normalizeSiteSettings(siteSettings);
                if (!useTeamStore.getState().team) {
                    useSiteSettingsStore.getState().setSettings(normalizedSite);
                }
                setCreditStoreBaselineUrl(normalizedSite.creditStoreUrl || "");
                setDraftCreditStoreUrl(normalizedSite.creditStoreUrl || "");
                setDraftsReady(true);
            })
            .catch((error) => {
                if (!active) return;
                setLoadError(error instanceof Error ? error.message : translate("appShell.failedToLoadConfiguration"));
            });
        return () => {
            active = false;
        };
    }, [loadAttempt, refreshModelConfiguration, refreshObjectStorages, resetAllDrafts]);

    const draftConfig = useMemo(() => {
        const nextConfig = configFromModelConfigs(draftChannels, draftModelConfigs, config);
        // 管理界面保留失效配置，允许用户看见并移除；业务模型目录仍只展示可用模型。
        for (const group of createModelGroups(translate)) nextConfig[group.modelsKey] = sortModelOptions(draftModelConfigs.filter((item) => item.modelType === group.capability).map(modelConfigValue), nextConfig);
        return nextConfig;
    }, [config, draftChannels, draftModelConfigs, translate.locale]);
    const dependencyIssues = useMemo(() => modelConfigDependencyIssues(channelBaseline, draftModelConfigs), [channelBaseline, draftModelConfigs, translate.locale]);
    // 「我的模型」的模型选择走弹窗：左侧渠道、右侧该渠道的模型。
    const modelGroups = useMemo(() => createChannelModelGroups(draftConfig, uniqueModels([...draftConfig.models, ...draftModelConfigs.map(modelConfigValue)]), translate), [draftConfig, draftModelConfigs, translate.locale]);
    const capabilityModelGroups = useMemo(() => new Map(createModelGroups(translate).map((group) => [group.capability, createChannelModelGroups(draftConfig, draftConfig[group.modelsKey], translate)])), [draftConfig, translate.locale]);
    const modelPickerGroup = modelPicker ? createModelGroups(translate).find((group) => group.capability === modelPicker.capability) : undefined;
    const modelPickerGroups: ChannelModelGroup[] = !modelPicker || !modelPickerGroup
        ? []
        : modelPicker.mode === "options"
          ? modelGroups.map((group) => {
                const channel = draftChannels.find((item) => item.id === group.channelId);
                if (!channel || channel.apiFormat !== "nana") return group;
                const allowed = new Set(filterChannelModelsByType(channel, modelPicker.capability));
                return {
                    ...group,
                    models: group.models.filter((item) => {
                        const rawName = item.value.includes("::") ? item.value.slice(item.value.indexOf("::") + 2) : item.value;
                        return allowed.has(rawName);
                    }),
                };
            })
          : capabilityModelGroups.get(modelPicker.capability) || [];
    const modelPickerValues = !modelPicker || !modelPickerGroup ? [] : modelPicker.mode === "options" ? draftConfig[modelPickerGroup.modelsKey] : draftConfig[modelPickerGroup.modelKey] ? [draftConfig[modelPickerGroup.modelKey]] : [];
    const channelsDirty = !sameValue(draftChannels, channelBaseline);
    const modelConfigsDirty = !sameValue(draftModelConfigs, modelConfigBaseline);
    const objectStoragesDirty = !sameValue(draftObjectStorages, objectStorageBaseline);
    const creditsDirty = draftInitialCredits !== creditBaseline;
    const invitationRewardDirty = draftInvitationRewardCredits !== invitationRewardBaseline;
    const checkInDirty = draftCheckInCredits !== checkInBaseline;
    const firstPurchaseBonusDirty = draftFirstPurchaseBonusPercent !== firstPurchaseBonusBaseline;
    const timeoutDirty = timeoutSettingsSignature(draftTimeoutSettings) !== timeoutSettingsSignature(timeoutBaseline);
    const modelStatsDirty = draftModelStatsDays !== modelStatsBaselineDays;
    const clientDownloadDirty =
        (draftClientDownload.macIntelUrl?.trim() || null) !== (clientDownloadBaseline.macIntelUrl?.trim() || null) ||
        (draftClientDownload.macAppleSiliconUrl?.trim() || null) !== (clientDownloadBaseline.macAppleSiliconUrl?.trim() || null) ||
        (draftClientDownload.windowsUrl?.trim() || null) !== (clientDownloadBaseline.windowsUrl?.trim() || null);
    const creditStoreDirty = draftCreditStoreUrl.trim() !== creditStoreBaselineUrl.trim();
    const editingModelBaseline = editingModelConfig && draftModelConfigs.find((item) => item.id === editingModelConfig.id);
    const modelEditorDirty = Boolean(editingModelConfig && (!sameValue(editingModelConfig, editingModelBaseline) || editingCustomBodyParameters !== JSON.stringify(editingModelBaseline?.customBodyParameters || {}, null, 2)));
    const hasUnsavedChanges = channelsDirty || modelConfigsDirty || objectStoragesDirty || creditsDirty || invitationRewardDirty || checkInDirty || firstPurchaseBonusDirty || timeoutDirty || modelStatsDirty || clientDownloadDirty || creditStoreDirty || modelEditorDirty;
    const isSaving = Boolean(savingTab);
    useConfigurationLeaveGuard(draftsReady && hasUnsavedChanges);

    const updateDraftChannel = (id: string, patch: Partial<ModelChannel>) => {
        setDraftChannels((channels) => channels.map((channel) => (channel.id === id ? { ...channel, ...patch, models: patch.models ? uniqueModels(patch.models) : channel.models } : channel)));
    };

    const updateChannelApiFormat = (channel: ModelChannel, apiFormat: ApiCallFormat) => {
        const baseUrl = !channel.baseUrl.trim() || channel.baseUrl.trim() === defaultBaseUrlForApiFormat(channel.apiFormat) ? defaultBaseUrlForApiFormat(apiFormat) : channel.baseUrl;
        const nextChannel: ModelChannel = { ...channel, apiFormat, baseUrl };
        updateDraftChannel(channel.id, { apiFormat, baseUrl });
        if (apiFormat === "nana") {
            maybeAutoFetchOfficialCatalog(nextChannel);
        }
    };

    const addChannel = () => {
        const channel = createModelChannel({ name: translate("appShell.channel", { value0: draftChannels.length + 1 }) });
        setDraftChannels((channels) => [channel, ...channels]);
        setEditingChannelId(channel.id);
    };

    const removeChannel = (id: string) => {
        modal.confirm({
            title: translate("appShell.confirmDeletion"),
            content: translate("appShell.thisChannelWillBeDeletedFromTheServerWhen"),
            okText: translate("appShell.delete"),
            okType: "danger",
            cancelText: translate("appShell.cancel"),
            onOk: () => {
                setDraftChannels((channels) => channels.filter((channel) => channel.id !== id));
                setEditingChannelId((current) => (current === id ? null : current));
            },
        });
    };

    const refreshChannelModels = async (channel: ModelChannel) => {
        if (!channel.baseUrl.trim() || !channel.apiKey.trim()) {
            message.error(translate("appShell.enterThisChannelSBaseURLAndAPIKey"));
            return;
        }
        setLoadingChannelId(channel.id);
        try {
            const result = await refreshServerChannelModels(channel);
            const diff = diffFetchedModels(channel.models, result.models);
            updateDraftChannel(channel.id, {
                models: [...channel.models, ...diff.added],
                modelGroups: result.modelGroups || {},
                ...(result.catalogVersion !== undefined ? { catalogVersion: result.catalogVersion } : {}),
                ...(result.catalogSnapshot !== undefined ? { catalogSnapshot: result.catalogSnapshot } : {}),
            });
            autoFetchedSignatureRef.current[channel.id] = `${channel.apiFormat}|${channel.baseUrl.trim()}|${channel.apiKey.trim()}`;
            setModelListDiffs((current) => ({ ...current, [channel.id]: channel.models.length ? diff : { added: [], missing: [] } }));
            const diffText = [diff.added.length ? translate("appShell.fetchedModelsAdded", { value0: diff.added.length }) : "", diff.missing.length ? translate("appShell.fetchedModelsMissing", { value0: diff.missing.length }) : ""].filter(Boolean).join("，");
            message.success(diffText ? `${channel.name}：${diffText}` : translate("appShell.modelsUpdatedSaveYourChanges", { value0: channel.name }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToLoadModels"));
        } finally {
            setLoadingChannelId("");
        }
    };

    const maybeAutoFetchOfficialCatalog = (channel: ModelChannel) => {
        if (channel.apiFormat !== "nana") return;
        const baseUrl = channel.baseUrl.trim();
        const apiKey = channel.apiKey.trim();
        if (!baseUrl || !apiKey || loadingChannelId === channel.id) return;
        const signature = `${channel.apiFormat}|${baseUrl}|${apiKey}`;
        if (autoFetchedSignatureRef.current[channel.id] === signature) return;
        autoFetchedSignatureRef.current[channel.id] = signature;
        void refreshChannelModels(channel);
    };

    const handleSyncOfficialCatalog = async (channel: ModelChannel) => {
        if (!channelBaseline.some((item) => item.id === channel.id)) {
            message.info("请先保存该官方渠道后再执行远程同步");
            return;
        }
        setSyncingChannelId(channel.id);
        try {
            const result = await syncOfficialChannelCatalog(channel.id, true);
            await refreshModelConfiguration();
            resetChannelDraft();
            resetModelConfigDraft();
            if (result.status === "failed") {
                message.error(`同步失败：${result.error || "中转站暂不可用，已保留旧配置"}`);
                return;
            }
            const details = [
                `模型 ${result.modelCount} 个`,
                result.updatedModels ? `更新 ${result.updatedModels} 个` : "",
                result.disabledModels ? `停用下架 ${result.disabledModels} 个` : "",
                result.alertModels ? `默认模型告警 ${result.alertModels} 个` : "",
            ].filter(Boolean).join("，");
            message.success(`官方目录同步完成：${details}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "官方目录同步失败");
        } finally {
            setSyncingChannelId("");
        }
    };

    const handleToggleModelOfficialFollow = async (params: { modelConfigIds?: string[]; channelId?: string; follow: boolean }) => {
        const key = params.modelConfigIds?.[0] || params.channelId || "batch";
        setUpdatingFollowModelId(key);
        try {
            const result = await enableOfficialModelFollow(params);
            await refreshModelConfiguration();
            resetModelConfigDraft();
            message.success(
                params.follow
                    ? `已为 ${result.updatedCount} 个模型开启跟随官方更新并完成同步`
                    : `已将 ${result.updatedCount} 个模型切换为手动锁定`,
            );
        } catch (error) {
            message.error(error instanceof Error ? error.message : "操作失败");
        } finally {
            setUpdatingFollowModelId("");
        }
    };

    const saveChannels = async (): Promise<boolean> => {
        const baselineById = new Map(channelBaseline.map((channel) => [channel.id, channel]));
        const draftIds = new Set(draftChannels.map((channel) => channel.id));
        const deletedChannels = channelBaseline.filter((channel) => !draftIds.has(channel.id));
        if (deletedChannels.some((channel) => modelConfigBaseline.some((model) => model.channelId === channel.id))) {
            message.error(translate("appShell.deleteLinkedModelsInMyModelsAndSaveBefore"));
            return false;
        }
        setSavingTab("channels");
        try {
            const channelIdMapping = new Map<string, string>();
            for (const channel of draftChannels) {
                const baseline = baselineById.get(channel.id);
                if (!baseline) {
                    const created = await createChannel(channel);
                    channelIdMapping.set(channel.id, created.id);
                } else if (!sameValue(channel, baseline)) {
                    await updateServerChannel(channel);
                }
            }
            for (const channel of deletedChannels) await deleteServerChannel(channel.id);
            await refreshModelConfiguration();
            resetChannelDraft();
            if (channelIdMapping.size) {
                setDraftModelConfigs((configs) =>
                    configs.map((configItem) => {
                        const mappedId = channelIdMapping.get(configItem.channelId);
                        return mappedId ? { ...configItem, channelId: mappedId } : configItem;
                    }),
                );
            }
            message.success(translate("appShell.channelConfigurationSaved"));
            return true;
        } catch (error) {
            await refreshChannels().catch(() => undefined);
            setChannelBaseline(cloneChannels(useConfigStore.getState().managedChannels));
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveChannelConfiguration"));
            return false;
        } finally {
            setSavingTab("");
        }
    };

    useImperativeHandle(ref, () => ({
        hasUnsavedChannelChanges: () => draftsReady && channelsDirty,
        saveChannels,
    }));

    const updateCapabilityModels = (group: ModelGroup, models: string[]) => {
        const values = uniqueModels(models.map((model) => normalizeModelOptionValue(model, draftChannels)).filter(Boolean));
        if (values.some((value) => !value.includes("::"))) {
            message.warning(translate("appShell.addModelsInMyChannelsBeforeConfiguringOptions"));
            return false;
        }
        setDraftModelConfigs((configs) => updateModelConfigSelection(configs, modelConfigBaseline, group.capability, values,
            (channelId, modelName, modelType) => {
                const channel = draftChannels.find((item) => item.id === channelId);
                const draft = createDraftModelConfig(channelId, modelName, modelType, channel?.apiFormat);
                return channel?.apiFormat === "nana" ? applyNanaCatalogToDraftModelConfig(draft, channel) : draft;
            }));
        return true;
    };

    const openModelConfigEditor = (configItem: ServerModelConfig) => {
        setEditingModelConfig(cloneModelConfig(configItem));
        setEditingCustomBodyParameters(JSON.stringify(configItem.customBodyParameters || {}, null, 2));
        setCollapsedEditingCapabilities(defaultCollapsedEditingCapabilities(configItem));
        setModelEditorTab("basic");
        const firstVideoMode = VIDEO_GENERATION_CAPABILITY_OPTIONS.find((item) => configItem.capabilities.includes(item.value))?.value || "text-to-video";
        setActiveEditingVideoMode(firstVideoMode);
        const firstImageMode = MODEL_CAPABILITY_OPTIONS.image.find((item) => configItem.capabilities.includes(item.value))?.value || "text-to-image";
        setActiveEditingImageMode(firstImageMode);
        setModelConfigCopyScope(null);
        setModelConfigImportTarget(null);
    };

    const toggleEditingCapabilityCollapsed = (capability: string) => {
        setCollapsedEditingCapabilities((capabilities) => (capabilities.includes(capability) ? capabilities.filter((item) => item !== capability) : [...capabilities, capability]));
    };

    const updateEditingModelConfig = (patch: Partial<ServerModelConfig>) => {
        setEditingModelConfig((configItem) => (configItem ? { ...configItem, ...patch } : configItem));
    };

    /** 把当前编辑中的完整配置复制成 JSON，便于在其他实例直接导入。 */
    const copyEditingModelConfig = () => {
        if (!editingModelConfig) return;
        let customBodyParameters = editingModelConfig.customBodyParameters;
        try {
            const parsed = JSON.parse(editingCustomBodyParameters.trim() || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                message.error(translate("appShell.customModelJSONMustBeAnObject"));
                return;
            }
            customBodyParameters = parsed as Record<string, unknown>;
        } catch {
            message.error(translate("appShell.invalidCustomModelJSON"));
            return;
        }
        copyText(buildCustomModelTransferJson({ ...editingModelConfig, customBodyParameters }), translate("appShell.customModelConfigCopied"));
    };

    /** 把导入的配置写入编辑副本，用户点确定后才会进入草稿。 */
    const importEditingModelConfig = (patch: Partial<ServerModelConfig>) => {
        if (!editingModelConfig) return;
        setEditingModelConfig((configItem) => (configItem ? { ...configItem, ...patch } : configItem));
        if (patch.customBodyParameters) setEditingCustomBodyParameters(JSON.stringify(patch.customBodyParameters, null, 2));
        setModelConfigImportTarget(null);
        message.success(translate("appShell.importConfigApplied"));
    };

    /** 复制只修改编辑副本，取消编辑时不影响页面草稿。 */
    const copyConfigFromModel = (source: ServerModelConfig, modes: CustomModelMode[]) => {
        if (!editingModelConfig || !modelConfigCopyScope) return;
        if (modelConfigCopyScope === "full") {
            // 重新初始化各页签，同步独立编辑的请求参数和当前能力模式。
            openModelConfigEditor(copyModelConfig(editingModelConfig, source));
            message.success(translate("appShell.copiedFullConfig"));
            return;
        }
        const { config: nextConfig, copiedModes } = applyCustomConfigCopy(editingModelConfig, source, modes);
        if (!copiedModes.length) return;
        setEditingModelConfig(nextConfig);
        setModelConfigCopyScope(null);
        message.success(translate("appShell.copiedCustomConfig", { value0: copiedModes.length }));
    };

    /** 用同一模型的其他模式补全当前模式的空字段，已有内容保持不变。 */
    const autoFillCustomConfig = (nextConfig: ServerModelConfig, filledFields: CustomGroupField[]) => {
        setEditingModelConfig(nextConfig);
        setAutoFillConfigMode(null);
        if (filledFields.length) message.success(translate("appShell.autoFilledFields", { value0: filledFields.length }));
    };

    /** 更新图片分辨率价格；若任意档位已设置价格，其余留空档位表示不支持；全部留空则支持全部档位并沿用模型单价。 */
    const updateImageResolutionPrice = (resolution: ImageResolution, value: string) => {
        setEditingModelConfig((configItem) => {
            if (!configItem) return configItem;
            const currentBilling = configItem.imageBillingConfiguration || { resolutionPrices: {} };
            const resolutionPrices = { ...(currentBilling.resolutionPrices || {}) };
            if (value.trim() === "") delete resolutionPrices[resolution];
            else resolutionPrices[resolution] = value;
            if (currentBilling.billingUnit !== "token" && !Object.keys(resolutionPrices).length) {
                return { ...configItem, imageBillingConfiguration: null };
            }
            return { ...configItem, imageBillingConfiguration: { ...currentBilling, resolutionPrices } };
        });
    };

    const saveModelConfigEditor = () => {
        if (!editingModelConfig) return;
        const issue = customVideoConfigurationIssue(editingModelConfig);
        if (issue) {
            setModelEditorTab("capabilities");
            setActiveEditingVideoMode(issue.mode);
            setCollapsedEditingCapabilities((current) => current.filter((key) => key !== `video:${issue.mode}`));
            message.error(issue.message);
            requestAnimationFrame(() => {
                const section = document.querySelector<HTMLElement>(`[data-video-constraints="${issue.mode}"]`);
                section?.scrollIntoView({ block: "center", behavior: "smooth" });
                section?.querySelector<HTMLElement>(`[id="${issue.mode}-${issue.field}"]`)?.focus();
            });
            return;
        }
        let customBodyParameters: Record<string, unknown>;
        let imageSizeMappings: ImageSizeMappings | null;
        try {
            const parsed = JSON.parse(editingCustomBodyParameters.trim() || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(translate("appShell.customModelJSONMustBeAnObject"));
            customBodyParameters = parsed as Record<string, unknown>;
            imageSizeMappings = editingModelConfig.modelType === "image" ? normalizeImageSizeMappings(editingModelConfig.imageSizeMappings) : null;
        } catch (error) {
            setModelEditorTab("advanced");
            message.error(error instanceof Error ? error.message : translate("appShell.invalidCustomModelJSON"));
            return;
        }
        const nextConfig = {
            ...editingModelConfig,
            customBodyParameters,
            imageSizeMappings,
            displayName: editingModelConfig.displayName === editingModelConfig.modelName ? null : editingModelConfig.displayName,
        };
        const previous = nextConfig.capabilities.includes("deep-motion-capture") && draftModelConfigs.find((item) =>
            item.id !== nextConfig.id && item.capabilities.includes("deep-motion-capture"));
        const apply = () => {
            setDraftModelConfigs((configs) => configs.map((item) => {
                if (item.id === nextConfig.id) return nextConfig;
                if (!previous || item.id !== previous.id) return item;
                return normalizeModelConfigForSave({ ...item, capabilities: item.capabilities.filter((mode) => mode !== "deep-motion-capture") });
            }));
            setEditingModelConfig(null);
            setModelConfigCopyScope(null);
        };
        if (!previous) return apply();
        modal.confirm({
            title: translate("appShell.captureReplace"),
            content: translate("appShell.captureReplaceDetail", { previous: previous.displayName || previous.modelName, next: nextConfig.displayName || nextConfig.modelName }),
            onOk: apply,
        });
    };

    const formatEditingCustomBodyParameters = () => {
        try {
            const parsed = JSON.parse(editingCustomBodyParameters.trim() || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(translate("appShell.customModelJSONMustBeAnObject"));
            setEditingCustomBodyParameters(JSON.stringify(parsed, null, 2));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.invalidCustomModelJSON"));
        }
    };

    const setDefaultDraftModel = (modelType: ModelCapability, model: string) => {
        setDraftModelConfigs((configs) => configs.map((configItem) => (configItem.modelType === modelType ? { ...configItem, defaultModel: modelConfigValue(configItem) === model } : configItem)));
    };

    /** 开关只改草稿，保存时随模型配置一起提交；关闭的模型不会出现在用户下拉中。 */
    const setDraftModelEnabled = (modelConfigId: string, enabled: boolean) => {
        setDraftModelConfigs((configs) => configs.map((configItem) => (configItem.id === modelConfigId ? { ...configItem, enabled } : configItem)));
    };

    const confirmModelPicker = (values: string[]) => {
        if (!modelPicker || !modelPickerGroup) return;
        if (modelPicker.mode === "options") {
            // 依赖失效的模型会被拒绝，保留弹窗让用户取消勾选。
            if (!updateCapabilityModels(modelPickerGroup, values)) return;
        } else {
            setDefaultDraftModel(modelPicker.capability, values[0] || "");
        }
        setModelPicker(null);
    };

    /** 弹窗里已存在的模型配置可以直接打开配置弹窗编辑，未保存的模型先确认加入再配置。 */
    const configurePickedModel = (model: string) => {
        const configItem = draftModelConfigs.find((item) => item.modelType === modelPicker?.capability && modelConfigValue(item) === model);
        if (configItem) openModelConfigEditor(configItem);
    };

    const saveModelConfigs = async () => {
        const invalid = draftModelConfigs.find((configuration) => customVideoConfigurationIssue(configuration));
        if (invalid) {
            openModelConfigEditor(invalid);
            message.error(customVideoConfigurationIssue(invalid)!.message);
            return;
        }
        for (const configuration of draftModelConfigs) {
            if (configuration.modelType !== "text") continue;
            const issue =
                findOffPeakPricingIssue(configuration.textBillingConfiguration) ||
                findInputLengthTiersIssue(configuration.textBillingConfiguration);
            if (issue) {
                openModelConfigEditor(configuration);
                message.error(issue);
                return;
            }
        }
        const baselineById = new Map(modelConfigBaseline.map((configItem) => [configItem.id, configItem]));
        // 未修改的旧失效配置不阻塞其他模型，新增、修改或设置默认时仍必须校验依赖。
        const blockingIssues = blockingModelConfigDependencyIssues(channelBaseline, draftModelConfigs, modelConfigBaseline, sameModelConfigForUpdate);
        if (blockingIssues.length) {
            message.error(translate("appShell.cannotSaveSaveItsChannelOrRemoveTheModel", { value0: blockingIssues.map(({ configuration, channelName, reason }) => `${channelName} / ${configuration.modelName}（${reason}）`).join("；") }));
            return;
        }
        const draftIds = new Set(draftModelConfigs.map((configItem) => configItem.id));
        let nextDrafts = draftModelConfigs;
        setSavingTab("models");
        try {
            nextDrafts = await createDraftModelConfigs(
                draftModelConfigs,
                modelConfigBaseline,
                async (configItem) => {
                    const normalizedConfig = normalizeModelConfigForSave(configItem);
                    return createModelConfig({
                        channelId: normalizedConfig.channelId,
                        modelName: normalizedConfig.modelName,
                        modelType: normalizedConfig.modelType,
                        capabilities: normalizedConfig.capabilities,
                        enabled: normalizedConfig.enabled,
                        sortOrder: normalizedConfig.sortOrder,
                        creditCost: normalizedConfig.creditCost,
                        creditUnit: normalizedConfig.creditUnit,
                        thinkingEnabled: normalizedConfig.thinkingEnabled,
                        reasoningEffort: normalizedConfig.reasoningEffort,
                        requestConcurrency: normalizedConfig.requestConcurrency,
                        convertImageSizeToPixels: normalizedConfig.convertImageSizeToPixels,
                        evolinkQualityAsResolution: Boolean(normalizedConfig.evolinkQualityAsResolution),
                        imageSizeMappings: normalizedConfig.imageSizeMappings,
                        customBodyParameters: normalizedConfig.customBodyParameters,
                        videoBillingConfiguration: normalizedConfig.videoBillingConfiguration,
                        imageBillingConfiguration: normalizedConfig.imageBillingConfiguration,
                        audioBillingConfiguration: normalizedConfig.audioBillingConfiguration,
                        textBillingConfiguration: normalizedConfig.textBillingConfiguration,
                        displayName: normalizedConfig.displayName,
                        modelIcon: normalizedConfig.modelIcon,
                        description: normalizedConfig.description ?? null,
                        isCustomModel: normalizedConfig.isCustomModel,
                        customModelConfig: normalizedConfig.customModelConfig,
                        followOfficialSync: normalizedConfig.followOfficialSync,
                    });
                },
                (configurations, saved) => {
                    nextDrafts = configurations;
                    baselineById.set(saved.id, saved);
                    setDraftModelConfigs(nextDrafts);
                    setModelConfigBaseline([...baselineById.values()]);
                },
            );
            for (const configItem of nextDrafts) {
                const baseline = baselineById.get(configItem.id);
                if (baseline && !sameModelConfigForUpdate(configItem, baseline)) {
                    const normalizedConfig = normalizeModelConfigForSave(configItem);
                    const saved = await updateModelConfig({
                        id: normalizedConfig.id,
                        modelType: normalizedConfig.modelType,
                        capabilities: normalizedConfig.capabilities,
                        enabled: normalizedConfig.enabled,
                        sortOrder: normalizedConfig.sortOrder,
                        creditCost: normalizedConfig.creditCost,
                        creditUnit: normalizedConfig.creditUnit,
                        thinkingEnabled: normalizedConfig.thinkingEnabled,
                        reasoningEffort: normalizedConfig.reasoningEffort,
                        requestConcurrency: normalizedConfig.requestConcurrency,
                        convertImageSizeToPixels: normalizedConfig.convertImageSizeToPixels,
                        evolinkQualityAsResolution: Boolean(normalizedConfig.evolinkQualityAsResolution),
                        imageSizeMappings: normalizedConfig.imageSizeMappings,
                        customBodyParameters: normalizedConfig.customBodyParameters,
                        videoBillingConfiguration: normalizedConfig.videoBillingConfiguration,
                        imageBillingConfiguration: normalizedConfig.imageBillingConfiguration,
                        audioBillingConfiguration: normalizedConfig.audioBillingConfiguration,
                        textBillingConfiguration: normalizedConfig.textBillingConfiguration,
                        displayName: normalizedConfig.displayName,
                        modelIcon: normalizedConfig.modelIcon,
                        description: normalizedConfig.description ?? null,
                        isCustomModel: normalizedConfig.isCustomModel,
                        customModelConfig: normalizedConfig.customModelConfig,
                        followOfficialSync: normalizedConfig.followOfficialSync,
                    });
                    baselineById.set(saved.id, saved);
                }
            }
            for (const group of createModelGroups(translate)) {
                const nextDefault = nextDrafts.find((configItem) => configItem.modelType === group.capability && configItem.defaultModel);
                const currentDefault = modelConfigBaseline.find((configItem) => configItem.modelType === group.capability && configItem.defaultModel);
                if (nextDefault && nextDefault.id !== currentDefault?.id) await setDefaultModel(nextDefault.id, group.capability);
            }
            for (const configItem of modelConfigBaseline) {
                if (!draftIds.has(configItem.id)) {
                    await deleteModelConfig(configItem.id);
                    baselineById.delete(configItem.id);
                }
            }
            await refreshModelConfiguration();
            resetModelConfigDraft();
            message.success(translate("appShell.modelConfigurationSaved"));
        } catch (error) {
            let refreshMessage = "";
            try {
                await refreshModelConfiguration();
                const persisted = cloneModelConfigs(useConfigStore.getState().modelConfigs);
                setModelConfigBaseline(persisted);
                nextDrafts = reconcileModelConfigDraft(nextDrafts, persisted);
            } catch {
                // 读取失败时只保留已经由创建响应确认的结果，不把旧缓存当作新快照。
                setModelConfigBaseline([...baselineById.values()]);
                refreshMessage = "；重新读取配置失败，已保留草稿和已成功保存的模型";
            }
            setDraftModelConfigs(nextDrafts);
            message.error(`${error instanceof Error ? error.message : translate("appShell.failedToSaveModelConfiguration")}${refreshMessage}`);
        } finally {
            setSavingTab("");
        }
    };

    const saveCreditSettings = async () => {
        setSavingTab("credits");
        try {
            const settings = await updateCreditSettings(draftInitialCredits);
            setCreditBaseline(settings.initialCredits);
            setDraftInitialCredits(settings.initialCredits);
            message.success(translate("appShell.creditSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveCreditSettings"));
        } finally {
            setSavingTab("");
        }
    };

    const saveInvitationRewardSettings = async () => {
        setSavingTab("invitationReward");
        try {
            const settings = await updateInvitationRewardSettings(draftInvitationRewardCredits);
            setInvitationRewardBaseline(settings.invitationRewardCredits);
            setDraftInvitationRewardCredits(settings.invitationRewardCredits);
            message.success(translate("appShell.referralSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveReferralSettings"));
        } finally {
            setSavingTab("");
        }
    };

    const saveCheckInRewardSettings = async () => {
        setSavingTab("checkIn");
        try {
            const settings = await updateCheckInRewardSettings({ checkInCredits: draftCheckInCredits });
            setCheckInBaseline(settings.checkInCredits);
            setDraftCheckInCredits(settings.checkInCredits);
            message.success(translate("appShell.checkInSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveCheckInSettings"));
        } finally {
            setSavingTab("");
        }
    };

    const saveFirstPurchaseBonusSettings = async () => {
        setSavingTab("firstPurchaseBonus");
        try {
            const settings = await updateFirstPurchaseBonusSettings(draftFirstPurchaseBonusPercent);
            setFirstPurchaseBonusBaseline(settings.percent);
            setDraftFirstPurchaseBonusPercent(settings.percent);
            message.success(translate("appShell.firstPurchaseBonusSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveFirstPurchaseBonus"));
        } finally {
            setSavingTab("");
        }
    };

    const saveTimeoutSettings = async () => {
        setSavingTab("timeouts");
        try {
            const settings = await updateTimeoutSettings(draftTimeoutSettings);
            setTimeoutBaseline(settings);
            setDraftTimeoutSettings(settings);
            message.success(translate("administration.timeoutSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.timeoutSettingsSaveFailed"));
        } finally {
            setSavingTab("");
        }
    };

    const saveModelStatsConfigSettings = async () => {
        setSavingTab("modelStats");
        try {
            const saved = await saveModelStatsSettings(draftModelStatsDays);
            const days = saved.successRateWindowDays;
            setModelStatsBaselineDays(days);
            setDraftModelStatsDays(days);
            await refreshModelConfiguration();
            message.success(translate("administration.modelStatsSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.modelStatsSettingsSaveFailed"));
        } finally {
            setSavingTab("");
        }
    };

    const saveClientDownloadConfigSettings = async () => {
        setSavingTab("clientDownload");
        try {
            const saved = await saveClientDownloadSettings({
                macIntelUrl: draftClientDownload.macIntelUrl?.trim() || null,
                macAppleSiliconUrl: draftClientDownload.macAppleSiliconUrl?.trim() || null,
                windowsUrl: draftClientDownload.windowsUrl?.trim() || null,
            });
            const normalized: ClientDownloadSettings = {
                macIntelUrl: saved.macIntelUrl || null,
                macAppleSiliconUrl: saved.macAppleSiliconUrl || null,
                windowsUrl: saved.windowsUrl || null,
            };
            setClientDownloadBaseline(normalized);
            setDraftClientDownload(normalized);
            message.success(translate("administration.clientDownloadSettingsSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.clientDownloadSettingsSaveFailed"));
        } finally {
            setSavingTab("");
        }
    };

    const saveCreditStoreConfigSettings = async () => {
        const trimmedUrl = draftCreditStoreUrl.trim();
        if (trimmedUrl && !isValidHttpUrl(trimmedUrl)) {
            message.error(translate("administration.creditStoreUrlInvalid"));
            return;
        }
        setSavingTab("creditStore");
        try {
            const saved = normalizeSiteSettings(await saveCreditStoreSettings(trimmedUrl || null));
            useSiteSettingsStore.getState().setSettings(saved);
            setCreditStoreBaselineUrl(saved.creditStoreUrl || "");
            setDraftCreditStoreUrl(saved.creditStoreUrl || "");
            message.success(translate("administration.creditStoreSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.creditStoreSaveFailed"));
        } finally {
            setSavingTab("");
        }
    };

    const updateDraftObjectStorage = (id: string, patch: Partial<ObjectStorageConfig>) => {
        setDraftObjectStorages((storages) => storages.map((storage) => (storage.id === id ? { ...storage, ...patch } : storage)));
    };

    const addObjectStorage = () => {
        const storage = createObjectStorageConfig({
            id: `draft-${nanoid()}`,
            name: translate("appShell.objectStorage", { value0: draftObjectStorages.length + 1 }),
            defaultStorage: draftObjectStorages.length === 0 || isDefaultObjectStoragePlaceholder(draftObjectStorages[0]),
        });
        setDraftObjectStorages((storages) => (isDefaultObjectStoragePlaceholder(storages[0]) ? [storage] : [storage, ...storages]));
        setCollapsedObjectStorageIds((ids) => [...ids, storage.id]);
    };

    const setDraftDefaultObjectStorage = (id: string) => {
        setDraftObjectStorages((storages) => storages.map((storage) => ({ ...storage, defaultStorage: storage.id === id })));
    };

    const toggleObjectStorageCollapsed = (id: string) => {
        setCollapsedObjectStorageIds((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
    };

    const removeObjectStorage = (id: string) => {
        const storage = draftObjectStorages.find((item) => item.id === id);
        if (!storage) return;
        if (draftObjectStorages.length <= 1) {
            message.warning(translate("appShell.keepAtLeastOneObjectStorage"));
            return;
        }
        if (storage.defaultStorage) {
            message.warning(translate("appShell.chooseAnotherDefaultBeforeDeletingThisStorage"));
            return;
        }
        modal.confirm({
            title: translate("appShell.confirmDeletion"),
            content: translate("appShell.thisObjectStorageConfigurationWillBeDeletedFromThe"),
            okText: translate("appShell.delete"),
            okType: "danger",
            cancelText: translate("appShell.cancel"),
            onOk: () => {
                setDraftObjectStorages((storages) => storages.filter((item) => item.id !== id));
                setCollapsedObjectStorageIds((ids) => ids.filter((item) => item !== id));
            },
        });
    };

    const refreshObjectStorageDrafts = async () => {
        setRefreshingObjectStorages(true);
        try {
            await refreshObjectStorages();
            resetObjectStorageDraft();
            message.success(translate("appShell.objectStorageRefreshed"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToRefreshObjectStorage"));
        } finally {
            setRefreshingObjectStorages(false);
        }
    };

    const handleRefreshObjectStorages = () => {
        if (!objectStoragesDirty) {
            void refreshObjectStorageDrafts();
            return;
        }
        modal.confirm({
            title: translate("appShell.discardUnsavedChanges"),
            content: translate("appShell.refreshingWillDiscardUnsavedChangesInTheObjectStorage"),
            okText: translate("appShell.discardAndRefresh"),
            okType: "danger",
            cancelText: translate("appShell.cancel"),
            onOk: refreshObjectStorageDrafts,
        });
    };

    const saveObjectStorages = async () => {
        const persistedStorageIds = new Set(objectStorageBaseline.filter((storage) => storage.id !== "default").map((storage) => storage.id));
        const baselineById = new Map(objectStorageBaseline.map((storage) => [storage.id, storage]));
        const draftIds = new Set(draftObjectStorages.map((storage) => storage.id));
        const selectedDefault = draftObjectStorages.find((storage) => storage.defaultStorage);
        if (!selectedDefault) {
            message.error(translate("appShell.setDefaultObjectStorage"));
            return;
        }
        const incompleteStorage = draftObjectStorages.find((storage) => !isObjectStorageReady(storage));
        if (incompleteStorage) {
            message.error(`${incompleteStorage.name}：${objectStorageReadyMessage(incompleteStorage)}`);
            return;
        }
        let nextDrafts = draftObjectStorages;
        setSavingTab("objectStorage");
        try {
            const savedStorageIds = new Map<string, string>();
            for (const storage of draftObjectStorages) {
                if (persistedStorageIds.has(storage.id)) continue;
                const saved = await createServerObjectStorage({ ...storage, id: storage.id === "default" ? "" : storage.id });
                savedStorageIds.set(storage.id, saved.id);
                nextDrafts = nextDrafts.map((item) => (item.id === storage.id ? saved : item));
            }
            if (savedStorageIds.size) setDraftObjectStorages(nextDrafts);
            for (const storage of nextDrafts) {
                const baseline = baselineById.get(storage.id);
                if (baseline && persistedStorageIds.has(storage.id) && !sameValue(storage, baseline)) {
                    await updateServerObjectStorage(storage);
                }
            }
            const nextDefault = nextDrafts.find((storage) => storage.defaultStorage);
            const currentDefault = objectStorageBaseline.find((storage) => storage.defaultStorage && persistedStorageIds.has(storage.id));
            if (nextDefault && nextDefault.id !== currentDefault?.id) await setServerDefaultObjectStorage(nextDefault.id);
            for (const storage of objectStorageBaseline) {
                if (persistedStorageIds.has(storage.id) && !draftIds.has(storage.id)) await deleteServerObjectStorage(storage.id);
            }
            await refreshObjectStorages();
            resetObjectStorageDraft();
            message.success(translate("appShell.objectStorageSaved"));
        } catch (error) {
            await refreshObjectStorages().catch(() => undefined);
            setObjectStorageBaseline(cloneObjectStorages(useConfigStore.getState().objectStorages));
            setDraftObjectStorages(nextDrafts);
            message.error(error instanceof Error ? error.message : translate("appShell.failedToSaveObjectStorage"));
        } finally {
            setSavingTab("");
        }
    };

    const testObjectStorage = async (storageId: string) => {
        if (objectStoragesDirty) {
            message.warning(translate("appShell.saveStorageConfigurationBeforeTesting"));
            return;
        }
        const storage = draftObjectStorages.find((item) => item.id === storageId);
        if (!storage || !isObjectStorageReady(storage)) {
            message.error(objectStorageReadyMessage(storage));
            return;
        }
        setTestingObjectStorageId(storageId);
        setTestedObjectStorageId("");
        setObjectStorageTestUrl("");
        try {
            const result = await testObjectStorageUpload(storage);
            updateDraftObjectStorage(storageId, { lastTestedAt: result.uploadedAt });
            setTestedObjectStorageId(storageId);
            setObjectStorageTestUrl(result.url);
            if (result.anonymousCheckStatus === "allowed" || (storage.provider !== "localStorage" && result.readCheckStatus === "skipped")) {
                message.warning(result.message || translate("appShell.storageTestSucceededSaveToRecordTestTime"));
            } else {
                message.success(result.message || translate("appShell.storageTestSucceededSaveToRecordTestTime"));
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("appShell.objectStorageTestFailed"));
        } finally {
            setTestingObjectStorageId("");
        }
    };

    const changeActiveTab = (tabKey: string) => {
        const nextTab = tabKey as ConfigurationTabKey;
        setInnerActiveTab(nextTab);
        onTabChange?.(nextTab);
    };

    if (!canManageCurrentSpace()) return null;

    return (
        <div className="min-w-0">
            {loadError ? (
                <Alert type="error" showIcon title={loadError} action={<Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{translate("appShell.retryConfiguration")}</Button>} />
            ) : !draftsReady ? (
                <div className="flex h-40 items-center justify-center text-sm text-[var(--studio-muted)]">{translate("appShell.loadingConfiguration")}</div>
            ) : (
                <Tabs
                    activeKey={activeTab}
                    onChange={changeActiveTab}
                    className="[&>.ant-tabs-nav]:hidden!"
                    items={[
                        {
                            key: "channels",
                            label: translate("appShell.myChannels"),
                            children: (() => {
                                const formatOptions = createApiFormatOptions(translate);
                                const formatCounts = new Map<ApiCallFormat, number>();
                                for (const channel of draftChannels) {
                                    formatCounts.set(channel.apiFormat, (formatCounts.get(channel.apiFormat) || 0) + 1);
                                }
                                const activeFormatTabs = formatOptions.filter((option) => formatCounts.has(option.value));
                                const effectiveFormat = channelFormatFilter && formatCounts.has(channelFormatFilter as ApiCallFormat) ? channelFormatFilter : "";
                                const keyword = channelSearch.trim().toLowerCase();
                                const filteredChannels = draftChannels.filter((channel) => {
                                    if (effectiveFormat && channel.apiFormat !== effectiveFormat) return false;
                                    if (!keyword) return true;
                                    return [channel.name, channel.baseUrl, ...channel.models].some((text) => text.toLowerCase().includes(keyword));
                                });
                                const editingChannel = editingChannelId ? draftChannels.find((item) => item.id === editingChannelId) || null : null;
                                return (
                                    <div>
                                        <div
                                            className={`sticky top-2 z-20 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 shadow-sm backdrop-blur-md transition-colors ${
                                                channelsDirty
                                                    ? "border-[var(--studio-primary-line)] bg-[var(--studio-panel)]/95"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-surface-soft)]/95"
                                            }`}
                                        >
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2 text-sm font-semibold">
                                                    <span>{translate("appShell.myChannels")}</span>
                                                    {channelsDirty ? (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--studio-primary)]">
                                                            <span className="size-1.5 rounded-full bg-[var(--studio-primary)]" />
                                                            {translate("appShell.unsavedChanges")}
                                                        </span>
                                                    ) : null}
                                                </div>
                                                <div className="mt-0.5 text-xs text-[var(--studio-muted)]">{translate("appShell.configureChannelAPIsUsedForGenerationHere")}</div>
                                            </div>
                                            <div className="flex shrink-0 gap-2">
                                                <Button type="primary" disabled={!channelsDirty || isSaving} loading={savingTab === "channels"} onClick={() => void saveChannels()}>
                                                    {translate("appShell.save")}
                                                </Button>
                                                <Button icon={<Plus className="size-4" />} disabled={isSaving} onClick={addChannel}>
                                                    {translate("appShell.addChannel")}
                                                </Button>
                                            </div>
                                        </div>

                                        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="tablist" aria-label={translate("appShell.aPIFormat")}>
                                                <button
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={!effectiveFormat}
                                                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs! font-medium transition-colors ${
                                                        !effectiveFormat
                                                            ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                            : "border-transparent bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:border-[var(--studio-line)] hover:text-[var(--studio-ink)]!"
                                                    }`}
                                                    onClick={() => setChannelFormatFilter("")}
                                                >
                                                    {translate("appShell.allFormats")} ({draftChannels.length})
                                                </button>
                                                {activeFormatTabs.map((option) => {
                                                    const active = effectiveFormat === option.value;
                                                    return (
                                                        <button
                                                            key={option.value}
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={active}
                                                            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs! font-medium transition-colors ${
                                                                active
                                                                    ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                                    : "border-transparent bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:border-[var(--studio-line)] hover:text-[var(--studio-ink)]!"
                                                            }`}
                                                            onClick={() => setChannelFormatFilter(option.value)}
                                                        >
                                                            <span>{apiFormatLabelNode(option.value)}</span>
                                                            <span>({formatCounts.get(option.value)})</span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <Input
                                                allowClear
                                                prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                                                placeholder={translate("appShell.searchChannels")}
                                                value={channelSearch}
                                                onChange={(event) => setChannelSearch(event.target.value)}
                                                className="w-full shrink-0 sm:w-60!"
                                            />
                                        </div>

                                        {filteredChannels.length ? (
                                            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                                                {filteredChannels.map((channel) => {
                                                    const hasKey = Boolean(channel.apiKey?.trim());
                                                    const canFetch = channel.apiFormat !== "custom";
                                                    return (
                                                        <section
                                                            key={channel.id}
                                                            className="flex flex-col justify-between rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 transition-colors hover:border-[var(--studio-primary-line)]/60"
                                                        >
                                                            <div>
                                                                <div className="flex items-start justify-between gap-2">
                                                                    <div className="min-w-0 flex-1">
                                                                        <div className="truncate text-sm font-semibold text-[var(--studio-ink)]" title={channel.name || translate("appShell.unnamedChannel")}>
                                                                            {channel.name || translate("appShell.unnamedChannel")}
                                                                        </div>
                                                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                                                            {apiFormatLabelNode(channel.apiFormat)}
                                                                        </div>
                                                                    </div>
                                                                    <span
                                                                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs ${
                                                                            hasKey
                                                                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                                                                : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                                                        }`}
                                                                    >
                                                                        <span className={`size-1.5 rounded-full ${hasKey ? "bg-emerald-500" : "bg-amber-500"}`} />
                                                                        {hasKey ? translate("appShell.apiKeyConfigured") : translate("appShell.apiKeyMissing")}
                                                                    </span>
                                                                </div>
                                                                <div className="mt-3 space-y-1.5">
                                                                    <div className="truncate rounded-md bg-[var(--studio-surface-soft)] px-2.5 py-1.5 font-mono text-xs text-[var(--studio-muted)]" title={channel.baseUrl || "-"}>
                                                                        {channel.baseUrl || "-"}
                                                                    </div>
                                                                    <div className="text-xs text-[var(--studio-muted)]">
                                                                        {translate("appShell.configured")} {channel.models.length} {translate("appShell.models")}
                                                                    </div>
                                                                                                    {channel.apiFormat === "nana" && channel.pendingCatalogVersion ? (
                                                                                                        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[11px] text-blue-600 dark:text-blue-400">
                                                                                                            有新版本待同步
                                                                                                        </span>
                                                                                                    ) : null}
                                                                                                    {channel.apiFormat === "nana" && channel.lastSyncStatus === "failed" ? (
                                                                                                        <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[11px] text-red-600 dark:text-red-400">
                                                                                                            同步失败
                                                                                                        </span>
                                                                                                    ) : null}
                                                                                                    <ChannelModelDiffSummary channel={channel} diff={modelListDiffs[channel.id]} />
                                                                </div>
                                                            </div>
                                                            <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--studio-line)] pt-3">
                                                                <div className="flex items-center gap-1.5">
                                                                    <Button size="small" icon={<Pencil className="size-3.5" />} disabled={isSaving} onClick={() => setEditingChannelId(channel.id)}>
                                                                        {translate("appShell.edit")}
                                                                    </Button>
                                                                    <Button
                                                                        size="small"
                                                                        disabled={isSaving || !canFetch}
                                                                        loading={loadingChannelId === channel.id}
                                                                        title={channel.apiFormat === "custom" ? translate("appShell.configureModelListManuallyForCustomFormats") : undefined}
                                                                        onClick={() => void refreshChannelModels(channel)}
                                                                    >
                                                                        {translate("appShell.fetchModels")}
                                                                    </Button>
                                                                </div>
                                                                <Button size="small" danger type="text" icon={<Trash2 className="size-3.5" />} disabled={isSaving} onClick={() => removeChannel(channel.id)} />
                                                            </div>
                                                        </section>
                                                    );
                                                })}
                                            </div>
                                        ) : (
                                            <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-10 text-center text-sm text-[var(--studio-muted)]">
                                                {translate("appShell.noMatchingChannels")}
                                            </div>
                                        )}

                                        <Modal
                                            title={editingChannel ? `${editingChannel.name || translate("appShell.unnamedChannel")} · ${translate("appShell.channelSettings")}` : translate("appShell.channelSettings")}
                                            open={Boolean(editingChannel)}
                                            centered
                                            width={680}
                                            destroyOnHidden
                                            footer={
                                                <div className="flex items-center justify-between gap-2">
                                                    {editingChannel ? (
                                                        <Button
                                                            disabled={isSaving || editingChannel.apiFormat === "custom"}
                                                            loading={loadingChannelId === editingChannel.id}
                                                            icon={<RefreshCw className="size-3.5" />}
                                                            onClick={() => void refreshChannelModels(editingChannel)}
                                                        >
                                                            {translate("appShell.fetchModels")}
                                                        </Button>
                                                    ) : <span />}
                                                    <Button type="primary" onClick={() => setEditingChannelId(null)}>
                                                        {translate("appShell.confirm")}
                                                    </Button>
                                                </div>
                                            }
                                            onCancel={() => setEditingChannelId(null)}
                                        >
                                            {editingChannel ? (
                                                <Form layout="vertical" requiredMark={false} className="mt-3">
                                                    <div className="grid gap-4 md:grid-cols-2">
                                                        <Form.Item label={translate("appShell.channelName")} className="mb-0">
                                                            <Input value={editingChannel.name} disabled={isSaving} onChange={(event) => updateDraftChannel(editingChannel.id, { name: event.target.value })} />
                                                        </Form.Item>
                                                        <Form.Item label={translate("appShell.aPIFormat")} className="mb-0">
                                                            <Select value={editingChannel.apiFormat} disabled={isSaving} options={createApiFormatOptions(translate)} onChange={(value: ApiCallFormat) => updateChannelApiFormat(editingChannel, value)} />
                                                        </Form.Item>
                                                        <Form.Item label="Base URL" className="mb-0">
                                                            <Space.Compact className="w-full">
                                                                <Input
                                                                    value={editingChannel.baseUrl}
                                                                    disabled={isSaving}
                                                                    onChange={(event) => updateDraftChannel(editingChannel.id, { baseUrl: event.target.value })}
                                                                    onBlur={() => maybeAutoFetchOfficialCatalog(editingChannel)}
                                                                />
                                                                <Button
                                                                    icon={<Copy className="size-3.5" />}
                                                                    disabled={!editingChannel.baseUrl.trim()}
                                                                    aria-label="复制 Base URL"
                                                                    onClick={() => copyText(editingChannel.baseUrl.trim(), "Base URL")}
                                                                />
                                                            </Space.Compact>
                                                        </Form.Item>
                                                        <Form.Item label="API Key" className="mb-0">
                                                            <Space.Compact className="w-full">
                                                                <Input.Password
                                                                    value={editingChannel.apiKey}
                                                                    disabled={isSaving}
                                                                    onChange={(event) => updateDraftChannel(editingChannel.id, { apiKey: event.target.value })}
                                                                    onBlur={() => maybeAutoFetchOfficialCatalog(editingChannel)}
                                                                />
                                                                <Button
                                                                    icon={<Copy className="size-3.5" />}
                                                                    disabled={!editingChannel.apiKey.trim()}
                                                                    aria-label="复制 API Key"
                                                                    onClick={() => copyText(editingChannel.apiKey.trim(), "API Key")}
                                                                />
                                                            </Space.Compact>
                                                        </Form.Item>
                                                        {editingChannel.apiFormat === "nana" ? (
                                                            <div className="md:col-span-2 space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3.5">
                                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                                    <div>
                                                                        <div className="text-sm font-semibold">官方目录同步与积分换算</div>
                                                                        <div className="text-xs text-[var(--studio-muted)]">
                                                                            修改换算比例、倍率或取整方式并保存后，将自动重算所有开启跟随的模型价格。
                                                                        </div>
                                                                    </div>
                                                                    <Button
                                                                        size="small"
                                                                        icon={<RefreshCw className="size-3.5" />}
                                                                        loading={syncingChannelId === editingChannel.id}
                                                                        disabled={isSaving}
                                                                        onClick={() => void handleSyncOfficialCatalog(editingChannel)}
                                                                    >
                                                                        立即同步
                                                                    </Button>
                                                                </div>
                                                                {editingChannel.pendingCatalogVersion ? (
                                                                    <Alert
                                                                        type="info"
                                                                        showIcon
                                                                        title={`检测到远程目录新版本（${editingChannel.pendingCatalogVersion.slice(0, 8)}），点击「立即同步」更新`}
                                                                    />
                                                                ) : null}
                                                                {editingChannel.lastSyncStatus === "failed" && editingChannel.lastSyncError ? (
                                                                    <Alert
                                                                        type="error"
                                                                        showIcon
                                                                        title={`上次同步失败（已保留旧快照）：${editingChannel.lastSyncError}`}
                                                                    />
                                                                ) : null}
                                                                <div className="grid gap-3 sm:grid-cols-2">
                                                                    <div>
                                                                        <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">1 元人民币换算积分</label>
                                                                        <InputNumber
                                                                            className="w-full!"
                                                                            min={0}
                                                                            precision={6}
                                                                            suffix="积分"
                                                                            disabled={isSaving}
                                                                            value={Number(editingChannel.creditsPerYuan ?? 10)}
                                                                            onChange={(value) => updateDraftChannel(editingChannel.id, { creditsPerYuan: value ?? 10 })}
                                                                        />
                                                                    </div>
                                                                    <div>
                                                                        <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">加价倍率</label>
                                                                        <InputNumber
                                                                            className="w-full!"
                                                                            min={0}
                                                                            step={0.1}
                                                                            precision={6}
                                                                            suffix="倍"
                                                                            disabled={isSaving}
                                                                            value={Number(editingChannel.priceMultiplier ?? 1)}
                                                                            onChange={(value) => updateDraftChannel(editingChannel.id, { priceMultiplier: value ?? 1 })}
                                                                        />
                                                                    </div>
                                                                    <div>
                                                                        <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">取整方式</label>
                                                                        <Select
                                                                            className="w-full!"
                                                                            disabled={isSaving}
                                                                            value={editingChannel.priceRoundingMode || "round"}
                                                                            options={[
                                                                                { value: "round", label: "四舍五入" },
                                                                                { value: "ceil", label: "向上取整" },
                                                                                { value: "none", label: "保留原精度（最多6位）" },
                                                                            ]}
                                                                            onChange={(value: "ceil" | "round" | "none") => updateDraftChannel(editingChannel.id, { priceRoundingMode: value })}
                                                                        />
                                                                    </div>
                                                                    <div>
                                                                        <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">保留小数位数</label>
                                                                        <InputNumber
                                                                            className="w-full!"
                                                                            min={0}
                                                                            max={6}
                                                                            precision={0}
                                                                            disabled={isSaving || editingChannel.priceRoundingMode === "none"}
                                                                            value={editingChannel.priceRoundingScale ?? 2}
                                                                            onChange={(value) => updateDraftChannel(editingChannel.id, { priceRoundingScale: value ?? 2 })}
                                                                        />
                                                                    </div>
                                                                    <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--studio-line)] px-3 py-2">
                                                                        <span className="text-xs font-medium">开启自动远程同步</span>
                                                                        <Switch
                                                                            size="small"
                                                                            disabled={isSaving}
                                                                            checked={editingChannel.autoSyncEnabled !== false}
                                                                            onChange={(checked) => updateDraftChannel(editingChannel.id, { autoSyncEnabled: checked })}
                                                                        />
                                                                    </div>
                                                                    <div>
                                                                        <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">定时拉取周期</label>
                                                                        <div className="rounded-md border border-[var(--studio-line)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                                                                            定时拉取间隔在「超时和轮询」中统一配置
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--studio-muted)]">
                                                                    <span>
                                                                        目录版本：{editingChannel.catalogVersion ? editingChannel.catalogVersion.slice(0, 12) : "未拉取"}
                                                                        {editingChannel.lastSyncedAt ? ` · 上次同步：${formatTimestamp(editingChannel.lastSyncedAt)}` : ""}
                                                                    </span>
                                                                    <Button
                                                                        size="small"
                                                                        type="link"
                                                                        loading={updatingFollowModelId === editingChannel.id}
                                                                        disabled={isSaving || !channelBaseline.some((item) => item.id === editingChannel.id)}
                                                                        onClick={() => void handleToggleModelOfficialFollow({ channelId: editingChannel.id, follow: true })}
                                                                    >
                                                                        全部存量模型开启跟随并同步
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        ) : null}
                                                        {editingChannel.apiFormat === "evolink" ? (
                                                            <div className="md:col-span-2 space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3.5">
                                                                <div className="flex items-center justify-between gap-3">
                                                                    <div>
                                                                        <div className="text-sm font-semibold">按实扣费用（usage.cost.cny）多退少补</div>
                                                                        <p className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                                                            默认关闭。开启后，图片、视频与音频任务完成时若响应包含有效的 usage.cost.cny，将按下方换算规则计算实际积分，并与预扣积分执行多退少补（优先于 Token 结算；缺失 cost.cny 或 &lt;= 0 时保留预扣不变；补扣允许扣成负数）。
                                                                        </p>
                                                                    </div>
                                                                    <Switch
                                                                        aria-label="按实扣费用（usage.cost.cny）多退少补"
                                                                        disabled={isSaving}
                                                                        checked={Boolean(editingChannel.evolinkCostSettlementEnabled)}
                                                                        onChange={(checked) => updateDraftChannel(editingChannel.id, { evolinkCostSettlementEnabled: checked })}
                                                                    />
                                                                </div>
                                                                {editingChannel.evolinkCostSettlementEnabled ? (
                                                                    <div className="grid gap-3 sm:grid-cols-2">
                                                                        <div>
                                                                            <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">1 元人民币换算积分</label>
                                                                            <InputNumber
                                                                                className="w-full!"
                                                                                min={0}
                                                                                precision={6}
                                                                                suffix="积分"
                                                                                disabled={isSaving}
                                                                                value={Number(editingChannel.creditsPerYuan ?? 10)}
                                                                                onChange={(value) => updateDraftChannel(editingChannel.id, { creditsPerYuan: value ?? 10 })}
                                                                            />
                                                                        </div>
                                                                        <div>
                                                                            <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">加价倍率</label>
                                                                            <InputNumber
                                                                                className="w-full!"
                                                                                min={0}
                                                                                step={0.1}
                                                                                precision={6}
                                                                                suffix="倍"
                                                                                disabled={isSaving}
                                                                                value={Number(editingChannel.priceMultiplier ?? 1)}
                                                                                onChange={(value) => updateDraftChannel(editingChannel.id, { priceMultiplier: value ?? 1 })}
                                                                            />
                                                                        </div>
                                                                        <div>
                                                                            <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">取整方式</label>
                                                                            <Select
                                                                                className="w-full!"
                                                                                disabled={isSaving}
                                                                                value={editingChannel.priceRoundingMode || "round"}
                                                                                options={[
                                                                                    { value: "round", label: "四舍五入" },
                                                                                    { value: "ceil", label: "向上取整" },
                                                                                    { value: "none", label: "保留原精度（最多6位）" },
                                                                                ]}
                                                                                onChange={(value: "ceil" | "round" | "none") => updateDraftChannel(editingChannel.id, { priceRoundingMode: value })}
                                                                            />
                                                                        </div>
                                                                        <div>
                                                                            <label className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">保留小数位数</label>
                                                                            <InputNumber
                                                                                className="w-full!"
                                                                                min={0}
                                                                                max={6}
                                                                                precision={0}
                                                                                disabled={isSaving || editingChannel.priceRoundingMode === "none"}
                                                                                value={editingChannel.priceRoundingScale ?? 2}
                                                                                onChange={(value) => updateDraftChannel(editingChannel.id, { priceRoundingScale: value ?? 2 })}
                                                                            />
                                                                        </div>
                                                                    </div>
                                                                ) : null}
                                                            </div>
                                                        ) : null}
                                                        <Form.Item label={translate("appShell.models_ea4bf0")} className="mb-0 md:col-span-2">
                                                            <ChannelModelListEditor
                                                                models={editingChannel.models}
                                                                added={modelListDiffs[editingChannel.id]?.added || []}
                                                                missing={modelListDiffs[editingChannel.id]?.missing || []}
                                                                disabled={isSaving}
                                                                placeholder={
                                                                    editingChannel.apiFormat === "custom"
                                                                        ? translate("appShell.enterModelNameCustomFormatsCannotFetchModels")
                                                                        : translate("appShell.enterModelNameOrFetchModels")
                                                                }
                                                                onChange={(models) => updateDraftChannel(editingChannel.id, { models })}
                                                            />
                                                        </Form.Item>
                                                    </div>
                                                </Form>
                                            ) : null}
                                        </Modal>
                                    </div>
                                );
                            })(),
                        },
                        {
                            key: "models",
                            label: translate("appShell.myModels"),
                            children: (
                                <Form layout="vertical" requiredMark={false}>
                                    {dependencyIssues.length ? (
                                        <Alert
                                            className="mb-4"
                                            type="warning"
                                            showIcon
                                            title={translate("appShell.someModelsDifferFromSavedChannelLists")}
                                            description={
                                                <div className="space-y-2">
                                                    <div>{translate("appShell.unchangedInvalidSettingsDoNotBlockOtherModelsSave")}</div>
                                                    {dependencyIssues.map(({ configuration, channelName, reason }) => (
                                                        <div key={configuration.id} className="flex flex-wrap items-center justify-between gap-2">
                                                            <span className="break-all">
                                                                {channelName} / {configuration.modelName}（{reason}）
                                                            </span>
                                                            <Button
                                                                size="small"
                                                                danger
                                                                disabled={isSaving}
                                                                aria-label={translate("appShell.removeConfiguration", { value0: channelName, value1: configuration.modelName })}
                                                                onClick={() => setDraftModelConfigs((configurations) => configurations.filter((item) => item.id !== configuration.id))}
                                                            >
                                                                {translate("appShell.remove")}
                                                            </Button>
                                                        </div>
                                                    ))}
                                                </div>
                                            }
                                        />
                                    ) : null}
                                    <div
                                        className={`sticky top-2 z-20 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 shadow-sm backdrop-blur-md transition-colors ${
                                            modelConfigsDirty
                                                ? "border-[var(--studio-primary-line)] bg-[var(--studio-panel)]/95"
                                                : "border-[var(--studio-line)] bg-[var(--studio-surface-soft)]/95"
                                        }`}
                                    >
                                        <div>
                                            <div className="flex items-center gap-2 text-sm font-semibold">
                                                <span>{translate("appShell.defaultModelsOptions")}</span>
                                                {modelConfigsDirty ? (
                                                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--studio-primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--studio-primary)]">
                                                        <span className="size-1.5 rounded-full bg-[var(--studio-primary)]" />
                                                        {translate("appShell.unsavedChanges")}
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.optionsControlModelDropdownsDisplayOrChannelNamesDistinguish")}</div>
                                        </div>
                                        <Button type="primary" disabled={!modelConfigsDirty || isSaving} loading={savingTab === "models"} onClick={() => void saveModelConfigs()}>
                                            {translate("appShell.save")}
                                        </Button>
                                    </div>
                                    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
                                        {createModelGroups(translate).map((group) => {
                                            const GroupIcon = group.capability === "image" ? Image : group.capability === "video" ? Video : group.capability === "audio" ? AudioLines : TextCursorInput;
                                            const selectedCount = draftConfig[group.modelsKey].length;
                                            return (
                                                <section key={group.capability} className="flex flex-col gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--studio-ink)]">
                                                            <GroupIcon className="size-4 text-[var(--studio-muted)]" />
                                                            <span>{group.optionsLabel.replace(/可选项$/, "")}</span>
                                                        </div>
                                                        <span className="rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-0.5 text-xs text-[var(--studio-muted)]">
                                                            {translate("appShell.configuredModelCount", { value0: selectedCount })}
                                                        </span>
                                                    </div>
                                                    <Form.Item label={group.defaultLabel} className="mb-0">
                                                        <ModelFieldTrigger
                                                            config={draftConfig}
                                                            models={draftConfig[group.modelKey] ? [draftConfig[group.modelKey]] : []}
                                                            placeholder={translate("settings.selectModel")}
                                                            actionLabel={translate("appShell.selectModels")}
                                                            disabled={isSaving}
                                                            onOpen={() => setModelPicker({ capability: group.capability, mode: "default" })}
                                                        />
                                                    </Form.Item>
                                                    <Form.Item label={group.optionsLabel} className="mb-0">
                                                        <ModelFieldTrigger
                                                            config={draftConfig}
                                                            models={draftConfig[group.modelsKey]}
                                                            multiple
                                                            placeholder={draftConfig.models.length ? translate("appShell.selectOrEnter", { value0: group.optionsLabel }) : translate("appShell.enterOrFetchChannelModelsFirst")}
                                                            actionLabel={translate("appShell.selectModels")}
                                                            disabled={isSaving}
                                                            onOpen={() => setModelPicker({ capability: group.capability, mode: "options" })}
                                                        />
                                                    </Form.Item>
                                                </section>
                                            );
                                        })}
                                    </div>
                                    {(() => {
                                        const capabilityGroups = createCapabilityGroups(translate);
                                        const activeGroup = capabilityGroups.find((group) => group.capability === activeModelCapabilityTab) || capabilityGroups[0];
                                        const activeModels = draftConfig[activeGroup.modelsKey];
                                        const allChannelGroups = groupModelOptionsByChannel(activeModels, draftConfig, translate("settings.defaultChannel"));
                                        const effectiveChannelFilter = allChannelGroups.some((group) => group.channelId === modelCapabilityChannelFilter) ? modelCapabilityChannelFilter : "";
                                        const keyword = modelCapabilitySearch.trim().toLowerCase();
                                        const filteredModels = activeModels.filter((model) => {
                                            const modelConfig = draftModelConfigs.find((item) => item.modelType === activeGroup.capability && modelConfigValue(item) === model);
                                            if (!modelConfig) return false;
                                            if (effectiveChannelFilter) {
                                                const channelId = modelOptionChannel(draftConfig, model)?.id || "__default__";
                                                if (channelId !== effectiveChannelFilter) return false;
                                            }
                                            if (!keyword) return true;
                                            const channelName = modelOptionChannel(draftConfig, model)?.name || "";
                                            return [modelConfig.displayName || "", modelConfig.modelName, channelName, modelConfig.description || ""].some((text) => text.toLowerCase().includes(keyword));
                                        });
                                        const groupedByChannel = groupModelOptionsByChannel(filteredModels, draftConfig, translate("settings.defaultChannel"));
                                        return (
                                            <div className="mt-5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                                <div className="flex flex-wrap items-start justify-between gap-3">
                                                    <div>
                                                        <div className="text-sm font-semibold">{translate("appShell.modelCapabilities")}</div>
                                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.editAModelToConfigureItsDisplayNameCredits")}</div>
                                                    </div>
                                                    <Segmented
                                                        value={activeGroup.capability}
                                                        options={capabilityGroups.map((group) => ({
                                                            value: group.capability,
                                                            label: `${group.label} (${draftConfig[group.modelsKey].length})`,
                                                        }))}
                                                        onChange={(nextValue) => {
                                                            setActiveModelCapabilityTab(nextValue as ModelCapability);
                                                            setModelCapabilityChannelFilter("");
                                                        }}
                                                    />
                                                </div>
                                                <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--studio-line)] pb-3">
                                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="tablist" aria-label={translate("appShell.allChannels")}>
                                                        <button
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={!effectiveChannelFilter}
                                                            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs! font-medium transition-colors ${
                                                                !effectiveChannelFilter
                                                                    ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                                    : "border-transparent bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:border-[var(--studio-line)] hover:text-[var(--studio-ink)]!"
                                                            }`}
                                                            onClick={() => setModelCapabilityChannelFilter("")}
                                                        >
                                                            {translate("appShell.allChannels")} ({activeModels.length})
                                                        </button>
                                                        {allChannelGroups.map((group) => {
                                                            const active = effectiveChannelFilter === group.channelId;
                                                            return (
                                                                <button
                                                                    key={group.channelId}
                                                                    type="button"
                                                                    role="tab"
                                                                    aria-selected={active}
                                                                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs! font-medium transition-colors ${
                                                                        active
                                                                            ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                                            : "border-transparent bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:border-[var(--studio-line)] hover:text-[var(--studio-ink)]!"
                                                                    }`}
                                                                    onClick={() => setModelCapabilityChannelFilter(group.channelId)}
                                                                >
                                                                    {group.channelName} ({group.models.length})
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    <Input
                                                        allowClear
                                                        prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                                                        placeholder={translate("appShell.searchModels")}
                                                        value={modelCapabilitySearch}
                                                        onChange={(event) => setModelCapabilitySearch(event.target.value)}
                                                        className="w-full shrink-0 sm:w-56!"
                                                    />
                                                </div>
                                                <div className="mt-3 space-y-3">
                                                    {groupedByChannel.length ? (
                                                        groupedByChannel.map((channelGroup) => (
                                                            <div key={channelGroup.channelId} className="overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)]">
                                                                {!effectiveChannelFilter ? (
                                                                    <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface-soft)]/80 px-4 py-2">
                                                                        <span className="truncate text-xs font-semibold text-[var(--studio-ink)]">{channelGroup.channelName}</span>
                                                                        <span className="shrink-0 rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-0.5 text-xs text-[var(--studio-muted)]">
                                                                            {channelGroup.models.length}
                                                                        </span>
                                                                    </div>
                                                                ) : null}
                                                                <div className="divide-y divide-[var(--studio-line)]">
                                                                    {channelGroup.models.map((model) => {
                                                                        const modelConfig = draftModelConfigs.find((item) => item.modelType === activeGroup.capability && modelConfigValue(item) === model);
                                                                        if (!modelConfig) return null;
                                                                        const displayName = modelConfig.displayName || modelConfig.modelName;
                                                                        const hasAlias = Boolean(modelConfig.displayName && modelConfig.displayName !== modelConfig.modelName);
                                                                        const billingSummary = formatModelBillingSummary(modelConfig, translate);
                                                                        return (
                                                                            <div key={model} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--studio-surface-soft)]/70">
                                                                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                                                                    <div className="mt-0.5 shrink-0">
                                                                                        <ModelIcon config={draftConfig} model={model} />
                                                                                    </div>
                                                                                    <div className="min-w-0 flex-1">
                                                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                                                            <span className="truncate text-sm font-medium text-[var(--studio-ink)]">{displayName}</span>
                                                                                            {hasAlias ? <span className="truncate text-xs text-[var(--studio-muted)]">({modelConfig.modelName})</span> : null}
                                                                                            {modelConfig.defaultModel ? (
                                                                                                <span className="rounded bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--studio-primary)]">
                                                                                                    {translate("appShell.default")}
                                                                                                </span>
                                                                                            ) : null}
                                                                                            {modelConfig.isCustomModel ? (
                                                                                                <span className="rounded border border-[var(--studio-line)] px-1.5 py-0.5 text-xs text-[var(--studio-muted)]">
                                                                                                    {translate("appShell.customModel")}
                                                                                                </span>
                                                                                            ) : null}
                                                                                            {draftChannels.find((ch) => ch.id === modelConfig.channelId)?.apiFormat === "nana" ? (
                                                                                                modelConfig.officialSyncStatus === "removed" || modelConfig.officialSyncStatus === "unavailable" ? (
                                                                                                    <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-xs font-medium text-red-600 dark:text-red-400">
                                                                                                        {modelConfig.officialSyncStatus === "removed" ? "中转站已下架" : "中转站不可用"}
                                                                                                        {modelConfig.defaultModel ? "（默认模型请切换）" : ""}
                                                                                                    </span>
                                                                                                ) : modelConfig.followOfficialSync ? (
                                                                                                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-600 dark:text-emerald-400">
                                                                                                        跟随官方
                                                                                                    </span>
                                                                                                ) : (
                                                                                                    <span className="rounded border border-[var(--studio-line)] px-1.5 py-0.5 text-xs text-[var(--studio-muted)]">
                                                                                                        手动锁定
                                                                                                    </span>
                                                                                                )
                                                                                            ) : null}
                                                                                        </div>
                                                                                        {modelConfig.description ? (
                                                                                            <div className="mt-1 truncate text-xs text-[var(--studio-muted)]" title={modelConfig.description}>
                                                                                                {modelConfig.description}
                                                                                            </div>
                                                                                        ) : null}
                                                                                    </div>
                                                                                </div>
                                                                                <div className="flex shrink-0 items-center gap-3">
                                                                                    <div className="hidden items-center gap-2 text-xs text-[var(--studio-muted)] md:flex">
                                                                                        {billingSummary ? <span className="tabular-nums">{billingSummary}</span> : null}
                                                                                        {modelConfig.capabilities.length ? (
                                                                                            <span className="rounded bg-[var(--studio-surface-soft)] px-1.5 py-0.5">
                                                                                                {translate("appShell.capabilityCount", { value0: modelConfig.capabilities.length })}
                                                                                            </span>
                                                                                        ) : null}
                                                                                    </div>
                                                                                    <span title={modelConfig.defaultModel ? translate("appShell.defaultModelCannotBeDisabled") : translate("appShell.disabledModelsHiddenFromUserDropdown")}>
                                                                                        <Switch
                                                                                            size="small"
                                                                                            checked={modelConfig.enabled}
                                                                                            checkedChildren={translate("appShell.modelEnabled")}
                                                                                            unCheckedChildren={translate("appShell.modelDisabled")}
                                                                                            disabled={isSaving || modelConfig.defaultModel}
                                                                                            onChange={(checked) => setDraftModelEnabled(modelConfig.id, checked)}
                                                                                        />
                                                                                    </span>
                                                                                    {draftChannels.find((ch) => ch.id === modelConfig.channelId)?.apiFormat === "nana" && !modelConfig.followOfficialSync && modelConfigBaseline.some((item) => item.id === modelConfig.id) ? (
                                                                                        <Button
                                                                                            size="small"
                                                                                            loading={updatingFollowModelId === modelConfig.id}
                                                                                            disabled={isSaving}
                                                                                            onClick={() => void handleToggleModelOfficialFollow({ modelConfigIds: [modelConfig.id], follow: true })}
                                                                                        >
                                                                                            跟随并同步
                                                                                        </Button>
                                                                                    ) : null}
                                                                                    <Button size="small" icon={<Pencil className="size-3.5" />} disabled={isSaving} onClick={() => openModelConfigEditor(modelConfig)}>
                                                                                        {translate("appShell.edit")}
                                                                                    </Button>
                                                                                </div>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] px-4 py-8 text-center text-sm text-[var(--studio-muted)]">
                                                            {translate("appShell.noMatchingModels")}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </Form>
                            ),
                        },
                        {
                            key: "credits",
                            label: translate("appShell.creditSettings"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("appShell.initialCreditsForNewUsers")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.appliesOnlyToNewRegisteredAdminCreatedOrFirst")}</div>
                                        <div className="mt-5 flex flex-wrap items-end gap-3">
                                            <Form.Item label={translate("appShell.initialCredits")} className="mb-0">
                                                <InputNumber<string> stringMode min="0" precision={6} value={String(draftInitialCredits)} disabled={isSaving} className="w-40" onChange={(value) => setDraftInitialCredits(creditText(value || "0"))} />
                                            </Form.Item>
                                            <Button type="primary" disabled={!creditsDirty || isSaving} loading={savingTab === "credits"} onClick={() => void saveCreditSettings()}>
                                                {translate("appShell.save")}
                                            </Button>
                                        </div>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "creditProducts",
                            label: translate("credits.creditProducts"),
                            children: <CreditProductManagement />,
                        },
                        {
                            key: "imagePasses",
                            label: "生图畅享卡",
                            children: <ImagePassManagement />,
                        },
                        {
                            key: "invitationReward",
                            label: translate("appShell.referralReward"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("appShell.referralRegistrationCredits")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.referralRewardsGoToTheInviterAfterEmailRegistration")}</div>
                                        <div className="mt-5 flex flex-wrap items-end gap-3">
                                            <Form.Item label={translate("appShell.creditsPerNewUser")} className="mb-0">
                                                <InputNumber<string>
                                                    stringMode
                                                    min="0"
                                                    precision={6}
                                                    value={String(draftInvitationRewardCredits)}
                                                    disabled={isSaving}
                                                    className="w-48"
                                                    onChange={(value) => setDraftInvitationRewardCredits(creditText(value || "0"))}
                                                />
                                            </Form.Item>
                                            <Button type="primary" disabled={!invitationRewardDirty || isSaving} loading={savingTab === "invitationReward"} onClick={() => void saveInvitationRewardSettings()}>
                                                {translate("appShell.save")}
                                            </Button>
                                        </div>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "checkIn",
                            label: translate("appShell.checkInCredits"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("appShell.dailyCheckInCredits")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.dailyCheckInGrantsTheseCreditsValidFor24")}</div>
                                        <div className="mt-5 flex flex-wrap items-end gap-3">
                                            <Form.Item label={translate("appShell.dailyCheckInCredits")} className="mb-0">
                                                <InputNumber<string> stringMode min="0" precision={6} value={String(draftCheckInCredits)} disabled={isSaving} className="w-40" onChange={(value) => setDraftCheckInCredits(creditText(value || "0"))} />
                                            </Form.Item>
                                            <Button type="primary" disabled={!checkInDirty || isSaving} loading={savingTab === "checkIn"} onClick={() => void saveCheckInRewardSettings()}>
                                                {translate("appShell.save")}
                                            </Button>
                                        </div>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "firstPurchaseBonus",
                            label: translate("appShell.firstPurchaseBonus"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("appShell.firstPurchaseBonus")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.firstPurchaseBonusDescription")}</div>
                                        <div className="mt-5 flex flex-wrap items-end gap-3">
                                            <Form.Item label={translate("appShell.firstPurchaseBonusPercent")} className="mb-0">
                                                <InputNumber<string>
                                                    stringMode
                                                    min="0"
                                                    max="100"
                                                    precision={2}
                                                    suffix="%"
                                                    value={String(draftFirstPurchaseBonusPercent)}
                                                    disabled={isSaving}
                                                    className="w-40"
                                                    onChange={(value) => setDraftFirstPurchaseBonusPercent(creditText(value || "0"))}
                                                />
                                            </Form.Item>
                                            <Button type="primary" disabled={!firstPurchaseBonusDirty || isSaving} loading={savingTab === "firstPurchaseBonus"} onClick={() => void saveFirstPurchaseBonusSettings()}>
                                                {translate("appShell.save")}
                                            </Button>
                                        </div>
                                        <div className="mt-3 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.firstPurchaseBonusRateHint")}</div>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "objectStorage",
                            label: translate("appShell.objectStorage_2caed1"),
                            children: (
                                <Form layout="vertical" requiredMark={false}>
                                    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 text-sm font-semibold">
                                                <CloudUpload className="size-4" />
                                                {translate("appShell.objectStorage_2caed1")}
                                            </div>
                                            <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.keysAreEncryptedOnTheServerDefaultStorageIs")}</div>
                                        </div>
                                        <div className="flex shrink-0 gap-2">
                                            <Button icon={<RefreshCw className="size-4" />} disabled={isSaving} loading={refreshingObjectStorages} onClick={handleRefreshObjectStorages}>
                                                {translate("appShell.refresh")}
                                            </Button>
                                            <Button type="primary" disabled={!objectStoragesDirty || isSaving} loading={savingTab === "objectStorage"} onClick={() => void saveObjectStorages()}>
                                                {translate("appShell.save")}
                                            </Button>
                                            <Button icon={<Plus className="size-4" />} disabled={isSaving} onClick={addObjectStorage}>
                                                {translate("appShell.add")}
                                            </Button>
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        {draftObjectStorages.map((storage) => {
                                            const collapsed = collapsedObjectStorageIds.includes(storage.id);
                                            const providerFields = createObjectStorageProviderFields(translate)[storage.provider];
                                            return (
                                                <section key={storage.id} className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3">
                                                    <div className={collapsed ? "flex items-center justify-between gap-3" : "mb-3 flex items-center justify-between gap-3"}>
                                                        <div className="min-w-0">
                                                            <div className="truncate text-sm font-semibold">{storage.name || translate("appShell.unnamedObjectStorage")}</div>
                                                            <div className="mt-1 text-xs text-[var(--studio-muted)]">
                                                                {storage.defaultStorage ? translate("appShell.default_bdefaa") : ""}
                                                                {storage.lastTestedAt ? translate("appShell.lastTested", { value0: formatTimestamp(storage.lastTestedAt) }) : translate("appShell.notTested")}
                                                            </div>
                                                        </div>
                                                        <div className="flex shrink-0 gap-2">
                                                            <Button size="small" icon={collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />} onClick={() => toggleObjectStorageCollapsed(storage.id)}>
                                                                {collapsed ? translate("appShell.expand") : translate("appShell.collapse")}
                                                            </Button>
                                                            <Button size="small" disabled={storage.defaultStorage || isSaving} onClick={() => setDraftDefaultObjectStorage(storage.id)}>
                                                                {translate("appShell.setAsDefault")}
                                                            </Button>
                                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} disabled={isSaving} onClick={() => removeObjectStorage(storage.id)} />
                                                        </div>
                                                    </div>
                                                    {collapsed ? null : (
                                                        <div className="grid gap-4 md:grid-cols-2">
                                                            <Form.Item label={translate("appShell.configurationName")} className="mb-0">
                                                                <Input value={storage.name} disabled={isSaving} onChange={(event) => updateDraftObjectStorage(storage.id, { name: event.target.value })} />
                                                            </Form.Item>
                                                            <Form.Item label={translate("appShell.provider")} className="mb-0">
                                                                <Select
                                                                    value={storage.provider}
                                                                    options={createObjectStorageProviderOptions(translate)}
                                                                    disabled={isSaving}
                                                                    onChange={(provider) =>
                                                                        updateDraftObjectStorage(storage.id, {
                                                                            provider: provider as ObjectStorageProvider,
                                                                            accessKey: "",
                                                                            secretKey: "",
                                                                            bucket: "",
                                                                            region: provider === "cloudflareR2" ? "auto" : "",
                                                                            endpoint: "",
                                                                            publicBaseUrl: "",
                                                                            lastTestedAt: "",
                                                                        })
                                                                    }
                                                                />
                                                            </Form.Item>
                                                            <Form.Item
                                                                label={translate("appShell.storageDirectory")}
                                                                extra={translate(storage.provider === "localStorage" ? "appShell.localStorageDirectoryExtra" : "appShell.uploadKeyDirectoryImagesOrVideosDateFilename")}
                                                                className={storage.provider === "localStorage" ? "mb-0 md:col-span-2" : "mb-0"}
                                                            >
                                                                <Input value={storage.directory} placeholder="novanova-studio" disabled={isSaving} onChange={(event) => updateDraftObjectStorage(storage.id, { directory: event.target.value })} />
                                                            </Form.Item>
                                                            {storage.provider === "localStorage" ? null : (
                                                                <>
                                                                    <Form.Item label={providerFields.accessKeyLabel} className="mb-0">
                                                                        <Input value={storage.accessKey} autoComplete="off" disabled={isSaving} onChange={(event) => updateDraftObjectStorage(storage.id, { accessKey: event.target.value })} />
                                                                    </Form.Item>
                                                                    <Form.Item label={providerFields.secretKeyLabel} className="mb-0">
                                                                        <Input.Password value={storage.secretKey} autoComplete="new-password" disabled={isSaving} onChange={(event) => updateDraftObjectStorage(storage.id, { secretKey: event.target.value })} />
                                                                    </Form.Item>
                                                                    <Form.Item label="Bucket" className="mb-0">
                                                                        <Input value={storage.bucket} placeholder={providerFields.bucketPlaceholder} disabled={isSaving} onChange={(event) => updateDraftObjectStorage(storage.id, { bucket: event.target.value })} />
                                                                    </Form.Item>
                                                                    <Form.Item label={providerFields.regionLabel} className="mb-0">
                                                                        {storage.provider === "qiniuKodo" ? (
                                                                            <Select
                                                                                value={storage.region || undefined}
                                                                                options={createQiniuRegionOptions(translate)}
                                                                                placeholder={providerFields.regionPlaceholder}
                                                                                disabled={isSaving}
                                                                                onChange={(region) => updateDraftObjectStorage(storage.id, { region })}
                                                                            />
                                                                        ) : (
                                                                            <Input
                                                                                value={storage.region}
                                                                                placeholder={providerFields.regionPlaceholder}
                                                                                disabled={isSaving}
                                                                                onChange={(event) => updateDraftObjectStorage(storage.id, { region: event.target.value })}
                                                                            />
                                                                        )}
                                                                    </Form.Item>
                                                                </>
                                                            )}
                                                            {storage.provider === "aliyunOss" || storage.provider === "cloudflareR2" ? (
                                                                <Form.Item label="Endpoint" extra={translate(storage.provider === "cloudflareR2" ? "appShell.enterACloudflareR2Endpoint" : "appShell.enterAnOSSEndpointIncludingHttpOrHttps")} className="mb-0 md:col-span-2">
                                                                    <Input
                                                                        value={storage.endpoint}
                                                                        placeholder={providerFields.endpointPlaceholder || "https://oss-cn-hangzhou.aliyuncs.com"}
                                                                        disabled={isSaving}
                                                                        onChange={(event) => updateDraftObjectStorage(storage.id, { endpoint: event.target.value })}
                                                                    />
                                                                </Form.Item>
                                                            ) : null}
                                                            <Form.Item label={translate("appShell.publicURL")} required={storage.provider === "qiniuKodo" || storage.provider === "cloudflareR2"} extra={providerFields.publicBaseUrlExtra} className="mb-0 md:col-span-2">
                                                                <Input
                                                                    value={storage.publicBaseUrl}
                                                                    placeholder={storage.provider === "localStorage" ? "https://your-domain.com" : "https://cdn.example.com"}
                                                                    disabled={isSaving}
                                                                    onChange={(event) => updateDraftObjectStorage(storage.id, { publicBaseUrl: event.target.value })}
                                                                />
                                                            </Form.Item>
                                                        </div>
                                                    )}
                                                    <div className="mt-4 flex flex-wrap items-center gap-2">
                                                        <Button icon={<Wifi className="size-4" />} disabled={!isObjectStorageReady(storage) || isSaving} loading={testingObjectStorageId === storage.id} onClick={() => void testObjectStorage(storage.id)}>
                                                            {translate("appShell.testUpload")}
                                                        </Button>
                                                        {objectStorageTestUrl && testedObjectStorageId === storage.id ? (
                                                            <Button type="link" className="h-auto p-0 text-xs" href={objectStorageTestUrl} target="_blank" rel="noreferrer">
                                                                {translate("appShell.openTestFile")}
                                                            </Button>
                                                        ) : null}
                                                    </div>
                                                </section>
                                            );
                                        })}
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "timeouts",
                            label: translate("administration.timeoutSettings"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-4xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("administration.timeoutSettings")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("administration.timeoutSettingsHint")}</div>
                                        <div className="mt-5 grid gap-x-6 gap-y-4 md:grid-cols-2">
                                            {([
                                                ["aiTaskPollingIntervalSeconds", "administration.pollingAiTaskInterval", "administration.pollingAiTaskIntervalHint", 300, "administration.timeoutSecondsUnit"],
                                                ["officialCatalogSyncIntervalMinutes", "administration.pollingOfficialCatalogSyncInterval", "administration.pollingOfficialCatalogSyncIntervalHint", 1440, "administration.timeoutMinutesUnit"],
                                                ["aiRequestBodyTimeoutSeconds", "administration.timeoutAiRequestBody", "administration.timeoutAiRequestBodyHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["storyboardAgentTimeoutSeconds", "administration.timeoutStoryboardAgent", "administration.timeoutStoryboardAgentHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["scriptAgentTimeoutSeconds", "administration.timeoutScriptAgent", "administration.timeoutScriptAgentHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["storyBibleAgentTimeoutSeconds", "administration.timeoutStoryBibleAgent", "administration.timeoutStoryBibleAgentHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["taskWaitTimeoutSeconds", "administration.timeoutTaskWait", "administration.timeoutTaskWaitHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["videoTaskWaitTimeoutSeconds", "administration.timeoutVideoTaskWait", "administration.timeoutVideoTaskWaitHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["videoCompositionExecutionTimeoutSeconds", "administration.timeoutVideoComposition", "administration.timeoutVideoCompositionHint", 86400, "administration.timeoutSecondsUnit"],
                                                ["tencentCosSocketTimeoutMilliseconds", "administration.timeoutCosSocket", "administration.timeoutCosSocketHint", 3600000, "administration.timeoutMillisecondsUnit"],
                                            ] as const).map(([key, labelKey, hintKey, max, unitKey]) => (
                                                <Form.Item key={key} label={<span className="block">{translate(labelKey)}</span>} extra={translate(hintKey)} className="mb-0">
                                                    <InputNumber
                                                        min={1}
                                                        max={max}
                                                        precision={0}
                                                        suffix={translate(unitKey)}
                                                        value={draftTimeoutSettings[key]}
                                                        disabled={isSaving}
                                                        className="w-full!"
                                                        onChange={(value) => setDraftTimeoutSettings((current) => ({ ...current, [key]: typeof value === "number" ? value : current[key] }))}
                                                    />
                                                </Form.Item>
                                            ))}
                                        </div>
                                        <Button type="primary" className="mt-5" disabled={!timeoutDirty || isSaving} loading={savingTab === "timeouts"} onClick={() => void saveTimeoutSettings()}>
                                            {translate("appShell.save")}
                                        </Button>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "modelStats",
                            label: translate("administration.modelStatsSettings"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("administration.modelStatsSettings")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("administration.modelStatsSettingsHint")}</div>
                                        <div className="mt-5">
                                            <Form.Item
                                                label={<span className="block">{translate("administration.modelSuccessRateWindowDays")}</span>}
                                                extra={translate("administration.modelSuccessRateWindowDaysHint")}
                                                className="mb-0"
                                            >
                                                <InputNumber
                                                    min={1}
                                                    max={365}
                                                    precision={0}
                                                    suffix={translate("administration.modelStatsDaysUnit")}
                                                    value={draftModelStatsDays}
                                                    disabled={isSaving}
                                                    className="w-full!"
                                                    onChange={(value) => setDraftModelStatsDays((current) => (typeof value === "number" ? value : current))}
                                                />
                                            </Form.Item>
                                        </div>
                                        <Button
                                            type="primary"
                                            className="mt-5"
                                            disabled={!modelStatsDirty || isSaving}
                                            loading={savingTab === "modelStats"}
                                            onClick={() => void saveModelStatsConfigSettings()}
                                        >
                                            {translate("appShell.save")}
                                        </Button>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "clientDownload",
                            label: translate("administration.clientDownloadSettings"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-2xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("administration.clientDownloadSettings")}</div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("administration.clientDownloadSettingsHint")}</div>
                                        <div className="mt-4 space-y-4">
                                            <Form.Item label={translate("administration.clientDownloadMacAppleSiliconUrl")} className="mb-0">
                                                <Input
                                                    maxLength={1024}
                                                    allowClear
                                                    placeholder={translate("administration.clientDownloadUrlPlaceholder")}
                                                    value={draftClientDownload.macAppleSiliconUrl || ""}
                                                    disabled={isSaving}
                                                    onChange={(event) => setDraftClientDownload((current) => ({ ...current, macAppleSiliconUrl: event.target.value || null }))}
                                                />
                                            </Form.Item>
                                            <Form.Item label={translate("administration.clientDownloadMacIntelUrl")} className="mb-0">
                                                <Input
                                                    maxLength={1024}
                                                    allowClear
                                                    placeholder={translate("administration.clientDownloadUrlPlaceholder")}
                                                    value={draftClientDownload.macIntelUrl || ""}
                                                    disabled={isSaving}
                                                    onChange={(event) => setDraftClientDownload((current) => ({ ...current, macIntelUrl: event.target.value || null }))}
                                                />
                                            </Form.Item>
                                            <Form.Item label={translate("administration.clientDownloadWindowsUrl")} className="mb-0">
                                                <Input
                                                    maxLength={1024}
                                                    allowClear
                                                    placeholder="https://example.com/downloads/novanova-studio-setup.exe"
                                                    value={draftClientDownload.windowsUrl || ""}
                                                    disabled={isSaving}
                                                    onChange={(event) => setDraftClientDownload((current) => ({ ...current, windowsUrl: event.target.value || null }))}
                                                />
                                            </Form.Item>
                                        </div>
                                        <Button
                                            type="primary"
                                            className="mt-5"
                                            disabled={!clientDownloadDirty || isSaving}
                                            loading={savingTab === "clientDownload"}
                                            onClick={() => void saveClientDownloadConfigSettings()}
                                        >
                                            {translate("appShell.save")}
                                        </Button>
                                    </div>
                                </Form>
                            ),
                        },
                        {
                            key: "creditStore",
                            label: translate("administration.creditStoreConfig"),
                            children: (
                                <Form layout="vertical" requiredMark={false} className="max-w-2xl">
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="flex items-center gap-2 text-sm font-semibold">
                                            <CreditCard className="size-4" aria-hidden="true" />
                                            {translate("administration.creditStoreConfig")}
                                        </div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">{translate("administration.creditStoreConfigHint")}</div>
                                        <div className="mt-4">
                                            <Form.Item
                                                label={<span className="block">{translate("administration.creditStoreUrl")}</span>}
                                                extra={translate("administration.creditStoreUrlHint")}
                                                className="mb-0"
                                            >
                                                <Input
                                                    maxLength={1024}
                                                    allowClear
                                                    placeholder="https://..."
                                                    value={draftCreditStoreUrl}
                                                    disabled={isSaving}
                                                    onChange={(event) => setDraftCreditStoreUrl(event.target.value)}
                                                />
                                            </Form.Item>
                                        </div>
                                        <Button
                                            type="primary"
                                            className="mt-5"
                                            disabled={!creditStoreDirty || isSaving}
                                            loading={savingTab === "creditStore"}
                                            onClick={() => void saveCreditStoreConfigSettings()}
                                        >
                                            {translate("appShell.save")}
                                        </Button>
                                    </div>
                                </Form>
                            ),
                        },
                    ].filter((item) => !team || !["credits", "creditProducts", "imagePasses", "invitationReward", "checkIn", "firstPurchaseBonus", "timeouts", "modelStats", "videoExport", "clientDownload", "creditStore"].includes(item.key))}
                />
            )}
            {modelPicker && modelPickerGroup ? (
                <ModelSelectModal
                    config={draftConfig}
                    title={modelPicker.mode === "options" ? modelPickerGroup.optionsLabel : modelPickerGroup.defaultLabel}
                    groups={modelPickerGroups}
                    value={modelPickerValues}
                    multiple={modelPicker.mode === "options"}
                    configurableValues={draftModelConfigs.filter((item) => item.modelType === modelPicker.capability).map(modelConfigValue)}
                    onConfigure={configurePickedModel}
                    onCancel={() => setModelPicker(null)}
                    onConfirm={confirmModelPicker}
                />
            ) : null}
            <Modal
                title={
                    editingModelConfig ? (
                        <div className="flex items-center gap-3">
                            {editingModelConfig.modelType === "video" ? (
                                <span className="flex size-10 items-center justify-center rounded-lg bg-violet-500/15 text-violet-500">
                                    <Video className="size-5" />
                                </span>
                            ) : null}
                            <div>
                                <div className="text-lg font-semibold">
                                    {modelOptionLabelWithRealName(draftConfig, modelConfigValue(editingModelConfig))} {translate("appShell.configure")}
                                </div>
                                {editingModelConfig.modelType === "video" ? <div className="mt-0.5 text-xs font-normal text-[var(--studio-muted)]">{translate("appShell.configureBillingResolutionPricesAndCapabilities")}</div> : null}
                            </div>
                        </div>
                    ) : (
                        translate("appShell.modelSettings")
                    )
                }
                open={Boolean(editingModelConfig)}
                centered
                // 从模型选择弹窗里打开配置时叠在弹窗之上。
                zIndex={modelPicker ? 1200 : undefined}
                width={editingModelConfig?.modelType === "video" ? 960 : 780}
                styles={{ body: { maxHeight: "72vh", overflowY: "auto", paddingTop: 8 } }}
                destroyOnHidden
                okText={translate("appShell.confirm")}
                cancelText={translate("appShell.cancel")}
                onCancel={() => setEditingModelConfig(null)}
                onOk={saveModelConfigEditor}
            >
                {editingModelConfig ? (() => {
                    const isVideo = editingModelConfig.modelType === "video" && editingModelIsMedia;
                    const editingModelChannel = draftChannels.find((item) => item.id === editingModelConfig.channelId);
                    const isNanaVideoModel = isVideo && !editingModelConfig.isCustomModel && editingModelChannel?.apiFormat === "nana";
                    const isImage = editingModelConfig.modelType === "image";
                    const isEvolinkImageModel = isImage && !editingModelConfig.isCustomModel && editingModelChannel?.apiFormat === "evolink";
                    const isAudio = editingModelConfig.modelType === "audio";
                    const isText = editingModelConfig.modelType === "text";
                    const supportsTextProtocol =
                        isText &&
                        !editingModelConfig.isCustomModel &&
                        (editingModelChannel?.apiFormat === "openai" || editingModelChannel?.apiFormat === "nana");
                    const videoModes = createVideoGenerationCapabilityOptions(translate);
                    const selectedVideoMode = videoModes.find((item) => item.value === activeEditingVideoMode) || videoModes[0];
                    const imageModes = createModelCapabilityOptions(translate).image;
                    const audioModes = createModelCapabilityOptions(translate).audio;
                    const selectedImageMode = imageModes.find((item) => item.value === activeEditingImageMode) || imageModes[0];
                    const hasVideoConstraintError = isVideo && Boolean(customVideoConfigurationIssue(editingModelConfig));

                    const basicTabContent = (
                        <div className="space-y-4">
                            <section className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                <div className="grid gap-4 md:grid-cols-2">
                                    <div>
                                        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                            {translate("appShell.displayName")}
                                            <Info className="size-3.5 text-[var(--studio-muted)]" />
                                        </div>
                                        <Input
                                            maxLength={255}
                                            placeholder={editingModelConfig.modelName}
                                            value={editingModelConfig.displayName || editingModelConfig.modelName}
                                            onChange={(event) => updateEditingModelConfig({ displayName: event.target.value.trim() || null })}
                                        />
                                        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.userFacingNameDefaultsToModelNameAndDoes")}</p>
                                    </div>
                                    <div>
                                        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                            {translate("appShell.displayIcon")}
                                            <Info className="size-3.5 text-[var(--studio-muted)]" />
                                        </div>
                                        <Select
                                            showSearch
                                            value={editingModelConfig.modelIcon || ""}
                                            options={modelIconSelectOptions}
                                            filterOption={(input, option) =>
                                                (option?.searchText || "").includes(input.trim().toLowerCase())
                                            }
                                            className="w-full!"
                                            onChange={(modelIcon: string) => updateEditingModelConfig({ modelIcon: modelIcon || null })}
                                        />
                                        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.displayIconAutoMatchDetectsItFromModelOr")}</p>
                                    </div>
                                </div>
                                <div>
                                    <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                        {translate("appShell.modelDescription")}
                                        <Info className="size-3.5 text-[var(--studio-muted)]" />
                                    </div>
                                    <Input.TextArea
                                        maxLength={500}
                                        showCount
                                        autoSize={{ minRows: 2, maxRows: 3 }}
                                        placeholder={translate("appShell.modelDescriptionPlaceholder")}
                                        value={editingModelConfig.description || ""}
                                        onChange={(event) => updateEditingModelConfig({ description: event.target.value || null })}
                                    />
                                    <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.modelDescriptionHelper")}</p>
                                </div>
                                {editingModelChannel?.apiFormat === "nana" ? (
                                    <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--studio-line)] px-3 py-2.5">
                                        <div>
                                            <div className="text-sm font-medium">跟随官方自动更新</div>
                                            <div className="text-xs text-[var(--studio-muted)]">
                                                开启后，中转站目录/价格变化或渠道换算规则修改时将自动更新此模型的计费与参数；关闭后可手动锁定不被覆盖。
                                            </div>
                                        </div>
                                        <Switch
                                            checked={Boolean(editingModelConfig.followOfficialSync)}
                                            onChange={(checked) =>
                                                updateEditingModelConfig({
                                                    followOfficialSync: checked,
                                                    officialSyncStatus: checked ? "synced" : "manual",
                                                })
                                            }
                                        />
                                    </div>
                                ) : null}
                            </section>

                            {isVideo ? (
                                <>
                                <section className={`grid gap-4 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4 ${editingModelConfig.isCustomModel ? "md:grid-cols-2" : "md:grid-cols-4"}`}>
                                    <div>
                                        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                            {translate("appShell.billingMethod")}
                                            <Info className="size-3.5 text-[var(--studio-muted)]" />
                                        </div>
                                        <Select
                                            value={editingModelConfig.videoBillingConfiguration?.billingUnit || "generation"}
                                            options={[
                                                { value: "generation", label: translate("appShell.perRun") },
                                                { value: "second", label: translate("appShell.perSecond") },
                                                { value: "token", label: translate("appShell.perToken") },
                                            ]}
                                            className="w-full"
                                            onChange={(billingUnit: ServerModelConfig["creditUnit"]) =>
                                                updateEditingModelConfig({
                                                    creditUnit: billingUnit,
                                                    videoBillingConfiguration: {
                                                        ...(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration()),
                                                        billingUnit,
                                                    },
                                                })
                                            }
                                        />
                                    </div>
                                    {!editingModelConfig.isCustomModel ? (
                                        <>
                                            <div>
                                                <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                                    {translate("appShell.minimumDurationS")}
                                                    <Info className="size-3.5 text-[var(--studio-muted)]" />
                                                </div>
                                                <InputNumber
                                                    min={1}
                                                    precision={0}
                                                    suffix={translate("appShell.s")}
                                                    className="w-full!"
                                                    value={editingModelConfig.videoBillingConfiguration?.minimumDurationSeconds ?? DEFAULT_VIDEO_MINIMUM_DURATION_SECONDS}
                                                    onChange={(value) => {
                                                        const current = editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration();
                                                        const nextMin = Math.max(1, Math.floor(Number(value) || 1));
                                                        updateEditingModelConfig({
                                                            videoBillingConfiguration: {
                                                                ...current,
                                                                minimumDurationSeconds: nextMin,
                                                                ...(current.maximumDurationSeconds != null && current.maximumDurationSeconds !== UNLIMITED_VIDEO_DURATION_SECONDS && current.maximumDurationSeconds < nextMin ? { maximumDurationSeconds: nextMin } : {}),
                                                            },
                                                        });
                                                    }}
                                                />
                                            </div>
                                            <div>
                                                <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                                    {translate("appShell.maximumDurationS")}
                                                    <Info className="size-3.5 text-[var(--studio-muted)]" />
                                                </div>
                                                <InputNumber
                                                    min={UNLIMITED_VIDEO_DURATION_SECONDS}
                                                    precision={0}
                                                    suffix={translate("appShell.s")}
                                                    placeholder={translate("appShell.maximumDurationPlaceholder")}
                                                    className="w-full!"
                                                    value={editingModelConfig.videoBillingConfiguration?.maximumDurationSeconds ?? null}
                                                    onChange={(value) =>
                                                        updateEditingModelConfig({
                                                            videoBillingConfiguration: {
                                                                ...(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration()),
                                                                maximumDurationSeconds: value === null || value === undefined ? null : Math.floor(Number(value)),
                                                            },
                                                        })
                                                    }
                                                />
                                            </div>
                                        </>
                                    ) : null}
                                    <div>
                                        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                                            {translate("appShell.concurrency")}
                                            <Info className="size-3.5 text-[var(--studio-muted)]" />
                                        </div>
                                        <InputNumber
                                            min={1}
                                            precision={0}
                                            suffix={translate("appShell.tasks")}
                                            className="w-full!"
                                            value={editingModelConfig.requestConcurrency}
                                            onChange={(value) => updateEditingModelConfig({ requestConcurrency: Math.max(1, Math.floor(Number(value) || 1)) })}
                                        />
                                    </div>
                                    {editingModelConfig.videoBillingConfiguration?.billingUnit === "token" ? (
                                        <div className="md:col-span-full space-y-2 border-t border-[var(--studio-line)] pt-3">
                                            <label className="block max-w-xs">
                                                <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.minimumPreChargeCredits")}</span>
                                                <InputNumber<string>
                                                    min="0"
                                                    stringMode
                                                    precision={6}
                                                    placeholder={translate("appShell.minimumPreChargePlaceholder")}
                                                    className="w-full!"
                                                    value={
                                                        editingModelConfig.videoBillingConfiguration?.minimumPreChargeCredits !== null &&
                                                        editingModelConfig.videoBillingConfiguration?.minimumPreChargeCredits !== undefined &&
                                                        String(editingModelConfig.videoBillingConfiguration.minimumPreChargeCredits).trim() !== ""
                                                            ? String(editingModelConfig.videoBillingConfiguration.minimumPreChargeCredits)
                                                            : undefined
                                                    }
                                                    onChange={(value) =>
                                                        updateEditingModelConfig({
                                                            videoBillingConfiguration: {
                                                                ...(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration()),
                                                                minimumPreChargeCredits: value === null || String(value).trim() === "" ? null : creditText(value),
                                                            },
                                                        })
                                                    }
                                                />
                                            </label>
                                            <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.videoTokenBillingHint")}</p>
                                        </div>
                                    ) : null}
                                </section>
                                {!editingModelConfig.isCustomModel ? (
                                    <section className="grid gap-4 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4 md:grid-cols-3">
                                        {([
                                            ["maximumReferenceImageCount", translate("appShell.maximumReferenceImageCount"), 9],
                                            ["maximumReferenceVideoCount", translate("appShell.maximumReferenceVideoCount"), 3],
                                            ["maximumReferenceAudioCount", translate("appShell.maximumReferenceAudioCount"), 3],
                                        ] as const).map(([key, label, fallback]) => (
                                            <label key={key} className="block">
                                                <span className="mb-1.5 block text-sm font-semibold">{label}</span>
                                                <InputNumber
                                                    min={0}
                                                    precision={0}
                                                    placeholder={translate("appShell.referenceCountPlaceholder", { value0: fallback })}
                                                    className="w-full!"
                                                    value={editingModelConfig.videoBillingConfiguration?.[key] ?? null}
                                                    onChange={(value) =>
                                                        updateEditingModelConfig({
                                                            videoBillingConfiguration: {
                                                                ...(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration()),
                                                                [key]: value === null || value === undefined ? null : Math.max(0, Math.floor(Number(value))),
                                                            },
                                                        })
                                                    }
                                                />
                                            </label>
                                        ))}
                                        <p className="text-xs text-[var(--studio-muted)] md:col-span-3">{translate("appShell.referenceCountHelper")}</p>
                                    </section>
                                ) : null}
                                {isNanaVideoModel ? (
                                    <section className="space-y-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">{translate("appShell.nanaVideoProtocol")}</div>
                                        <Radio.Group
                                            value={editingModelConfig.videoBillingConfiguration?.videoProtocol || "openai"}
                                            onChange={(event) =>
                                                updateEditingModelConfig({
                                                    videoBillingConfiguration: {
                                                        ...(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration()),
                                                        videoProtocol: event.target.value,
                                                    },
                                                })
                                            }
                                            options={[
                                                { value: "openai", label: translate("appShell.nanaVideoProtocolOpenai") },
                                                { value: "seedance", label: translate("appShell.nanaVideoProtocolSeedance") },
                                                { value: "dashscope", label: translate("appShell.nanaVideoProtocolDashscope") },
                                                { value: "kling", label: translate("appShell.nanaVideoProtocolKling") },
                                            ]}
                                        />
                                        <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.nanaVideoProtocolHelper")}</p>
                                    </section>
                                ) : null}
                                </>
                            ) : isText ? (
                                <>
                                {supportsTextProtocol ? (
                                    <section className="space-y-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="text-sm font-semibold">文本请求协议</div>
                                        <Radio.Group
                                            value={editingModelConfig.textBillingConfiguration?.textProtocol || "chatCompletions"}
                                            onChange={(event) => {
                                                const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                updateEditingModelConfig({
                                                    textBillingConfiguration: {
                                                        ...current,
                                                        textProtocol: event.target.value,
                                                    },
                                                });
                                            }}
                                            options={[
                                                { value: "chatCompletions", label: "Chat Completions (/chat/completions)" },
                                                { value: "responses", label: "OpenAI Responses (/responses)" },
                                            ]}
                                        />
                                        <p className="text-xs text-[var(--studio-muted)]">
                                            GPT-5、o3、o4-mini 等支持 OpenAI Responses API 的推理模型选择 OpenAI Responses 并开启思考后可实时返回思考过程摘要；DeepSeek 等通用兼容模型保持默认 Chat Completions。
                                        </p>
                                    </section>
                                ) : null}
                                <section className="space-y-4 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                    <div>
                                        <div className="text-sm font-semibold">按 Token 实时计费</div>
                                        <p className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                            用于剧本创作、漫剧创作、画布 Agent/对话与短剧创作；单价设为 0 表示免费调用。图片生成与视频生成页面的文本对话固定免费。
                                        </p>
                                    </div>
                                    <div className="grid gap-4 md:grid-cols-2">
                                        <label className="block">
                                            <span className="mb-1.5 block text-sm font-semibold">
                                                {editingModelConfig.textBillingConfiguration?.offPeakPricing?.enabled ? "高峰输入单价" : "输入单价"}
                                            </span>
                                            <InputNumber<string>
                                                min="0"
                                                stringMode
                                                precision={6}
                                                suffix="积分 / 100万 Token"
                                                className="w-full!"
                                                value={String(editingModelConfig.textBillingConfiguration?.inputCreditsPerMillion ?? "0")}
                                                onChange={(value) => {
                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                    updateEditingModelConfig({
                                                        creditUnit: "token",
                                                        creditCost: "0",
                                                        textBillingConfiguration: {
                                                            ...current,
                                                            inputCreditsPerMillion: creditText(value || "0"),
                                                        },
                                                    });
                                                }}
                                            />
                                        </label>
                                        <label className="block">
                                            <span className="mb-1.5 block text-sm font-semibold">
                                                {editingModelConfig.textBillingConfiguration?.offPeakPricing?.enabled ? "高峰输出单价" : "输出单价"}
                                            </span>
                                            <InputNumber<string>
                                                min="0"
                                                stringMode
                                                precision={6}
                                                suffix="积分 / 100万 Token"
                                                className="w-full!"
                                                value={String(editingModelConfig.textBillingConfiguration?.outputCreditsPerMillion ?? "0")}
                                                onChange={(value) => {
                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                    updateEditingModelConfig({
                                                        creditUnit: "token",
                                                        creditCost: "0",
                                                        textBillingConfiguration: {
                                                            ...current,
                                                            outputCreditsPerMillion: creditText(value || "0"),
                                                        },
                                                    });
                                                }}
                                            />
                                        </label>
                                        <label className="block">
                                            <span className="mb-1.5 block text-sm font-semibold">
                                                {editingModelConfig.textBillingConfiguration?.offPeakPricing?.enabled
                                                    ? "高峰缓存命中输入单价（可选）"
                                                    : "缓存命中输入单价（可选）"}
                                            </span>
                                            <InputNumber<string>
                                                min="0"
                                                stringMode
                                                precision={6}
                                                suffix="积分 / 100万 Token"
                                                placeholder="留空按输入单价计算"
                                                className="w-full!"
                                                value={
                                                    editingModelConfig.textBillingConfiguration?.cachedInputCreditsPerMillion !== null &&
                                                    editingModelConfig.textBillingConfiguration?.cachedInputCreditsPerMillion !== undefined &&
                                                    String(editingModelConfig.textBillingConfiguration?.cachedInputCreditsPerMillion).trim() !== ""
                                                        ? creditText(editingModelConfig.textBillingConfiguration.cachedInputCreditsPerMillion)
                                                        : undefined
                                                }
                                                onChange={(value) => {
                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                    updateEditingModelConfig({
                                                        creditUnit: "token",
                                                        creditCost: "0",
                                                        textBillingConfiguration: {
                                                            ...current,
                                                            cachedInputCreditsPerMillion:
                                                                value === null || value === undefined || String(value).trim() === ""
                                                                    ? null
                                                                    : creditText(value),
                                                        },
                                                    });
                                                }}
                                            />
                                        </label>
                                        <label className="block">
                                            <span className="mb-1.5 block text-sm font-semibold">
                                                {editingModelConfig.textBillingConfiguration?.offPeakPricing?.enabled
                                                    ? "高峰缓存写入单价（可选）"
                                                    : "缓存写入单价（可选）"}
                                            </span>
                                            <InputNumber<string>
                                                min="0"
                                                stringMode
                                                precision={6}
                                                suffix="积分 / 100万 Token"
                                                placeholder="留空表示不计此项"
                                                className="w-full!"
                                                value={
                                                    editingModelConfig.textBillingConfiguration?.cacheWriteCreditsPerMillion !== null &&
                                                    editingModelConfig.textBillingConfiguration?.cacheWriteCreditsPerMillion !== undefined &&
                                                    String(editingModelConfig.textBillingConfiguration?.cacheWriteCreditsPerMillion).trim() !== ""
                                                        ? creditText(editingModelConfig.textBillingConfiguration.cacheWriteCreditsPerMillion)
                                                        : undefined
                                                }
                                                onChange={(value) => {
                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                    updateEditingModelConfig({
                                                        creditUnit: "token",
                                                        creditCost: "0",
                                                        textBillingConfiguration: {
                                                            ...current,
                                                            cacheWriteCreditsPerMillion:
                                                                value === null || value === undefined || String(value).trim() === ""
                                                                    ? null
                                                                    : creditText(value),
                                                        },
                                                    });
                                                }}
                                            />
                                        </label>
                                    </div>
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div>
                                                <div className="text-sm font-semibold">最大上下文窗口（可选）</div>
                                                <div className="text-xs text-[var(--studio-muted)]">
                                                    1K = 1,000；留空时仅作展示默认值，故事知识库未单独覆写时自动复用此窗口
                                                </div>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1">
                                                {[
                                                    { label: "128K", tokens: 128_000 },
                                                    { label: "200K", tokens: 200_000 },
                                                    { label: "272K", tokens: 272_000 },
                                                    { label: "1M", tokens: 1_000_000 },
                                                ].map((preset) => (
                                                    <Button
                                                        key={preset.label}
                                                        size="small"
                                                        type={editingModelConfig.textBillingConfiguration?.maxContextWindowTokens === preset.tokens ? "primary" : "default"}
                                                        onClick={() => {
                                                            const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                            updateEditingModelConfig({
                                                                textBillingConfiguration: {
                                                                    ...current,
                                                                    maxContextWindowTokens: preset.tokens,
                                                                },
                                                            });
                                                        }}
                                                    >
                                                        {preset.label}
                                                    </Button>
                                                ))}
                                            </div>
                                        </div>
                                        <div className="mt-2.5 flex flex-wrap items-center gap-3">
                                            <label className="block min-w-[240px] flex-1">
                                                <span className="sr-only">最大上下文窗口 Token 数</span>
                                                <InputNumber
                                                    min={1000}
                                                    precision={0}
                                                    suffix="Tokens"
                                                    placeholder="留空不限制（例如 272000 或 1000000）"
                                                    className="w-full!"
                                                    value={editingModelConfig.textBillingConfiguration?.maxContextWindowTokens ?? undefined}
                                                    onChange={(value) => {
                                                        const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                        updateEditingModelConfig({
                                                            textBillingConfiguration: {
                                                                ...current,
                                                                maxContextWindowTokens:
                                                                    value === null || value === undefined ? null : Math.floor(Number(value)),
                                                            },
                                                        });
                                                    }}
                                                />
                                            </label>
                                            {editingModelConfig.textBillingConfiguration?.maxContextWindowTokens ? (
                                                <span className="text-xs font-medium text-[var(--studio-muted)] tabular-nums">
                                                    约 {formatContextWindowTokens(editingModelConfig.textBillingConfiguration.maxContextWindowTokens)}（
                                                    {editingModelConfig.textBillingConfiguration.maxContextWindowTokens.toLocaleString("en-US")} tokens）
                                                </span>
                                            ) : null}
                                        </div>
                                    </div>
                                    <TextOffPeakPricingEditor
                                        value={editingModelConfig.textBillingConfiguration || createTextBillingConfiguration()}
                                        onChange={(next) =>
                                            updateEditingModelConfig({
                                                creditUnit: "token",
                                                creditCost: "0",
                                                textBillingConfiguration: next,
                                            })
                                        }
                                    />
                                    <TextInputLengthTiersEditor
                                        value={editingModelConfig.textBillingConfiguration || createTextBillingConfiguration()}
                                        onChange={(next) =>
                                            updateEditingModelConfig({
                                                creditUnit: "token",
                                                creditCost: "0",
                                                textBillingConfiguration: next,
                                            })
                                        }
                                    />
                                    <div className="grid gap-4 md:grid-cols-2">
                                        {supportsThinkingConfiguration(editingModelConfig) ? (
                                            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3">
                                                <div>
                                                    <div className="mb-1.5 text-sm font-semibold">{translate("appShell.enableThinking")}</div>
                                                    <Switch checked={editingModelConfig.thinkingEnabled} onChange={(thinkingEnabled) => updateEditingModelConfig({ thinkingEnabled })} />
                                                </div>
                                                <div>
                                                    <div className="mb-1.5 text-sm font-semibold">{translate("appShell.thinkingIntensity")}</div>
                                                    <Select
                                                        className="w-full!"
                                                        value={editingModelConfig.reasoningEffort}
                                                        disabled={isReasoningEffortDisabled(false, editingModelConfig.thinkingEnabled)}
                                                        options={reasoningEffortOptions}
                                                        onChange={(reasoningEffort: ReasoningEffort) => updateEditingModelConfig({ reasoningEffort })}
                                                    />
                                                </div>
                                            </div>
                                        ) : null}
                                    </div>
                                    <Collapse
                                        ghost
                                        size="small"
                                        items={[
                                            {
                                                key: "storyBibleCapacity",
                                                label: <span className="text-xs font-medium text-[var(--studio-muted)]">故事知识库分析容量覆盖（可选，留空使用系统默认值）</span>,
                                                children: (
                                                    <div className="grid gap-3 pt-1 md:grid-cols-4">
                                                        <label className="block">
                                                            <span className="mb-1 block text-xs text-[var(--studio-muted)]">上下文窗口 Token</span>
                                                            <InputNumber
                                                                min={1000}
                                                                precision={0}
                                                                className="w-full!"
                                                                placeholder={String(editingModelConfig.textBillingConfiguration?.maxContextWindowTokens || DEFAULT_STORY_BIBLE_CAPACITY.contextWindowTokens)}
                                                                value={editingModelConfig.textBillingConfiguration?.storyBibleCapacity?.contextWindowTokens ?? undefined}
                                                                onChange={(value) => {
                                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                                    updateEditingModelConfig({
                                                                        textBillingConfiguration: {
                                                                            ...current,
                                                                            storyBibleCapacity: {
                                                                                ...(current.storyBibleCapacity || {}),
                                                                                contextWindowTokens: value === null || value === undefined ? null : Math.floor(Number(value)),
                                                                            },
                                                                        },
                                                                    });
                                                                }}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1 block text-xs text-[var(--studio-muted)]">单批最大字符数</span>
                                                            <InputNumber
                                                                min={1000}
                                                                precision={0}
                                                                className="w-full!"
                                                                placeholder={String(DEFAULT_STORY_BIBLE_CAPACITY.maximumInputCharacters)}
                                                                value={editingModelConfig.textBillingConfiguration?.storyBibleCapacity?.maximumInputCharacters ?? undefined}
                                                                onChange={(value) => {
                                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                                    updateEditingModelConfig({
                                                                        textBillingConfiguration: {
                                                                            ...current,
                                                                            storyBibleCapacity: {
                                                                                ...(current.storyBibleCapacity || {}),
                                                                                maximumInputCharacters: value === null || value === undefined ? null : Math.floor(Number(value)),
                                                                            },
                                                                        },
                                                                    });
                                                                }}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1 block text-xs text-[var(--studio-muted)]">预留输出 Token</span>
                                                            <InputNumber
                                                                min={512}
                                                                precision={0}
                                                                className="w-full!"
                                                                placeholder={String(DEFAULT_STORY_BIBLE_CAPACITY.maximumOutputTokens)}
                                                                value={editingModelConfig.textBillingConfiguration?.storyBibleCapacity?.maximumOutputTokens ?? undefined}
                                                                onChange={(value) => {
                                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                                    updateEditingModelConfig({
                                                                        textBillingConfiguration: {
                                                                            ...current,
                                                                            storyBibleCapacity: {
                                                                                ...(current.storyBibleCapacity || {}),
                                                                                maximumOutputTokens: value === null || value === undefined ? null : Math.floor(Number(value)),
                                                                            },
                                                                        },
                                                                    });
                                                                }}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1 block text-xs text-[var(--studio-muted)]">最大补分析次数</span>
                                                            <InputNumber
                                                                min={0}
                                                                precision={0}
                                                                className="w-full!"
                                                                placeholder={String(DEFAULT_STORY_BIBLE_CAPACITY.maximumSupplementCalls)}
                                                                value={editingModelConfig.textBillingConfiguration?.storyBibleCapacity?.maximumSupplementCalls ?? undefined}
                                                                onChange={(value) => {
                                                                    const current = editingModelConfig.textBillingConfiguration || createTextBillingConfiguration();
                                                                    updateEditingModelConfig({
                                                                        textBillingConfiguration: {
                                                                            ...current,
                                                                            storyBibleCapacity: {
                                                                                ...(current.storyBibleCapacity || {}),
                                                                                maximumSupplementCalls: value === null || value === undefined ? null : Math.floor(Number(value)),
                                                                            },
                                                                        },
                                                                    });
                                                                }}
                                                            />
                                                        </label>
                                                    </div>
                                                ),
                                            },
                                        ]}
                                    />
                                </section>
                                </>
                            ) : (
                                <section className="space-y-4 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                    <div className="grid gap-4 md:grid-cols-2">
                                        {isImage ? (
                                            <div>
                                                <label className="mb-1.5 block text-sm font-semibold">
                                                    <span className="inline-flex items-center gap-1.5">
                                                        {translate("appShell.billingMethod")}
                                                        <Info className="size-3.5 text-[var(--studio-muted)]" />
                                                    </span>
                                                </label>
                                                <Select
                                                    value={editingModelConfig.imageBillingConfiguration?.billingUnit === "token" ? "token" : "generation"}
                                                    options={[
                                                        { value: "generation", label: translate("appShell.perRun") },
                                                        { value: "token", label: translate("appShell.perToken") },
                                                    ]}
                                                    className="w-full!"
                                                    onChange={(billingUnit: "generation" | "token") => {
                                                        const current = editingModelConfig.imageBillingConfiguration || { resolutionPrices: {} };
                                                        updateEditingModelConfig({
                                                            creditUnit: billingUnit,
                                                            imageBillingConfiguration:
                                                                billingUnit === "token"
                                                                    ? {
                                                                          ...current,
                                                                          billingUnit: "token",
                                                                          inputCreditsPerMillion: current.inputCreditsPerMillion ?? "0",
                                                                          outputCreditsPerMillion: current.outputCreditsPerMillion ?? "0",
                                                                      }
                                                                    : {
                                                                          ...current,
                                                                          billingUnit: "generation",
                                                                      },
                                                        });
                                                    }}
                                                />
                                            </div>
                                        ) : isAudio ? (
                                            <div>
                                                <label className="mb-1.5 block text-sm font-semibold">
                                                    <span className="inline-flex items-center gap-1.5">
                                                        {translate("appShell.billingMethod")}
                                                        <Info className="size-3.5 text-[var(--studio-muted)]" />
                                                    </span>
                                                </label>
                                                <Select
                                                    value={resolveAudioBillingUnit(editingModelConfig.audioBillingConfiguration, editingModelConfig.creditUnit)}
                                                    options={[
                                                        { value: "generation", label: translate("appShell.perRun") },
                                                        { value: "second", label: translate("appShell.perSecond") },
                                                        { value: "token", label: translate("appShell.perToken") },
                                                        { value: "character", label: translate("appShell.perTenThousandChars") },
                                                    ]}
                                                    className="w-full!"
                                                    onChange={(billingUnit: AudioBillingUnit) => {
                                                        const current = editingModelConfig.audioBillingConfiguration;
                                                        const defaults = createAudioBillingConfiguration(billingUnit);
                                                        updateEditingModelConfig({
                                                            creditUnit: billingUnit,
                                                            audioBillingConfiguration:
                                                                billingUnit === "generation"
                                                                    ? null
                                                                    : {
                                                                          ...current,
                                                                          ...defaults,
                                                                          billingUnit,
                                                                          creditsPerSecond: current?.creditsPerSecond ?? defaults.creditsPerSecond,
                                                                          inputCreditsPerMillion: current?.inputCreditsPerMillion ?? defaults.inputCreditsPerMillion,
                                                                          outputCreditsPerMillion: current?.outputCreditsPerMillion ?? defaults.outputCreditsPerMillion,
                                                                          creditsPerTenThousandCharacters: current?.creditsPerTenThousandCharacters ?? defaults.creditsPerTenThousandCharacters,
                                                                          minimumPreChargeCredits: current?.minimumPreChargeCredits ?? null,
                                                                      },
                                                        });
                                                    }}
                                                />
                                            </div>
                                        ) : (
                                            <div>
                                                <label className="mb-1.5 block text-sm font-semibold">{translate("appShell.creditsPerRun")}</label>
                                                <InputNumber<string> min="0" stringMode precision={6} value={String(editingModelConfig.creditCost)} className="w-full!" onChange={(value) => updateEditingModelConfig({ creditCost: creditText(value || "0") })} />
                                            </div>
                                        )}
                                        {isImage || isAudio ? (
                                            <div>
                                                <label className="mb-1.5 block text-sm font-semibold">
                                                    <span className="inline-flex items-center gap-1.5">
                                                        {translate("appShell.concurrency")}
                                                        <Info className="size-3.5 text-[var(--studio-muted)]" />
                                                    </span>
                                                </label>
                                                <InputNumber
                                                    min={1}
                                                    precision={0}
                                                    suffix={translate("appShell.tasks")}
                                                    className="w-full!"
                                                    value={editingModelConfig.requestConcurrency}
                                                    onChange={(value) => updateEditingModelConfig({ requestConcurrency: Math.max(1, Math.floor(Number(value) || 1)) })}
                                                />
                                            </div>
                                        ) : null}
                                        {(isImage && editingModelConfig.imageBillingConfiguration?.billingUnit !== "token") ||
                                        (isAudio && resolveAudioBillingUnit(editingModelConfig.audioBillingConfiguration, editingModelConfig.creditUnit) === "generation") ? (
                                            <div>
                                                <label className="mb-1.5 block text-sm font-semibold">{translate("appShell.creditsPerRun")}</label>
                                                <InputNumber<string> min="0" stringMode precision={6} value={String(editingModelConfig.creditCost)} className="w-full!" onChange={(value) => updateEditingModelConfig({ creditCost: creditText(value || "0") })} />
                                            </div>
                                        ) : null}
                                        {supportsThinkingConfiguration(editingModelConfig) ? (
                                            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3">
                                                <div>
                                                    <div className="mb-1.5 text-sm font-semibold">{translate("appShell.enableThinking")}</div>
                                                    <Switch checked={editingModelConfig.thinkingEnabled} onChange={(thinkingEnabled) => updateEditingModelConfig({ thinkingEnabled })} />
                                                </div>
                                                <div>
                                                    <div className="mb-1.5 text-sm font-semibold">{translate("appShell.thinkingIntensity")}</div>
                                                    <Select
                                                        className="w-full!"
                                                        value={editingModelConfig.reasoningEffort}
                                                        disabled={isReasoningEffortDisabled(false, editingModelConfig.thinkingEnabled)}
                                                        options={reasoningEffortOptions}
                                                        onChange={(reasoningEffort: ReasoningEffort) => updateEditingModelConfig({ reasoningEffort })}
                                                    />
                                                </div>
                                            </div>
                                        ) : null}
                                    </div>
                                    {isImage && editingModelConfig.imageBillingConfiguration?.billingUnit === "token" ? (
                                        <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                                            <div className="grid gap-4 md:grid-cols-2">
                                                <label className="block">
                                                    <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.imageTokenTextInputPrice")}</span>
                                                    <InputNumber<string>
                                                        min="0"
                                                        stringMode
                                                        precision={6}
                                                        suffix={translate("appShell.creditsPerMillionToken")}
                                                        className="w-full!"
                                                        value={String(editingModelConfig.imageBillingConfiguration?.inputCreditsPerMillion ?? "0")}
                                                        onChange={(value) =>
                                                            updateEditingModelConfig({
                                                                creditUnit: "token",
                                                                imageBillingConfiguration: {
                                                                    ...(editingModelConfig.imageBillingConfiguration || { resolutionPrices: {} }),
                                                                    billingUnit: "token",
                                                                    inputCreditsPerMillion: creditText(value || "0"),
                                                                },
                                                            })
                                                        }
                                                    />
                                                </label>
                                                <label className="block">
                                                    <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.imageTokenImageInputPrice")}</span>
                                                    <InputNumber<string>
                                                        min="0"
                                                        stringMode
                                                        precision={6}
                                                        suffix={translate("appShell.creditsPerMillionToken")}
                                                        placeholder={translate("appShell.imageTokenImageInputPlaceholder")}
                                                        className="w-full!"
                                                        value={
                                                            editingModelConfig.imageBillingConfiguration?.imageInputCreditsPerMillion !== null &&
                                                            editingModelConfig.imageBillingConfiguration?.imageInputCreditsPerMillion !== undefined &&
                                                            String(editingModelConfig.imageBillingConfiguration.imageInputCreditsPerMillion).trim() !== ""
                                                                ? String(editingModelConfig.imageBillingConfiguration.imageInputCreditsPerMillion)
                                                                : undefined
                                                        }
                                                        onChange={(value) =>
                                                            updateEditingModelConfig({
                                                                creditUnit: "token",
                                                                imageBillingConfiguration: {
                                                                    ...(editingModelConfig.imageBillingConfiguration || { resolutionPrices: {} }),
                                                                    billingUnit: "token",
                                                                    imageInputCreditsPerMillion: value === null || String(value).trim() === "" ? null : creditText(value),
                                                                },
                                                            })
                                                        }
                                                    />
                                                </label>
                                                <label className="block">
                                                    <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.imageTokenOutputPrice")}</span>
                                                    <InputNumber<string>
                                                        min="0"
                                                        stringMode
                                                        precision={6}
                                                        suffix={translate("appShell.creditsPerMillionToken")}
                                                        className="w-full!"
                                                        value={String(editingModelConfig.imageBillingConfiguration?.outputCreditsPerMillion ?? "0")}
                                                        onChange={(value) =>
                                                            updateEditingModelConfig({
                                                                creditUnit: "token",
                                                                imageBillingConfiguration: {
                                                                    ...(editingModelConfig.imageBillingConfiguration || { resolutionPrices: {} }),
                                                                    billingUnit: "token",
                                                                    outputCreditsPerMillion: creditText(value || "0"),
                                                                },
                                                            })
                                                        }
                                                    />
                                                </label>
                                                <label className="block">
                                                    <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.minimumPreChargeCredits")}</span>
                                                    <InputNumber<string>
                                                        min="0"
                                                        stringMode
                                                        precision={6}
                                                        placeholder={translate("appShell.minimumPreChargePlaceholder")}
                                                        className="w-full!"
                                                        value={
                                                            editingModelConfig.imageBillingConfiguration?.minimumPreChargeCredits !== null &&
                                                            editingModelConfig.imageBillingConfiguration?.minimumPreChargeCredits !== undefined &&
                                                            String(editingModelConfig.imageBillingConfiguration.minimumPreChargeCredits).trim() !== ""
                                                                ? String(editingModelConfig.imageBillingConfiguration.minimumPreChargeCredits)
                                                                : undefined
                                                        }
                                                        onChange={(value) =>
                                                            updateEditingModelConfig({
                                                                creditUnit: "token",
                                                                imageBillingConfiguration: {
                                                                    ...(editingModelConfig.imageBillingConfiguration || { resolutionPrices: {} }),
                                                                    billingUnit: "token",
                                                                    minimumPreChargeCredits: value === null || String(value).trim() === "" ? null : creditText(value),
                                                                },
                                                            })
                                                        }
                                                    />
                                                </label>
                                            </div>
                                            <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.imageTokenBillingHint")}</p>
                                        </div>
                                    ) : isImage ? (() => {
                                        const hasAnyImageResolutionPrice = IMAGE_RESOLUTIONS.some((res) =>
                                            isValidImageResolutionPrice(editingModelConfig.imageBillingConfiguration?.resolutionPrices?.[res]),
                                        );
                                        const resolutionPricePlaceholder = hasAnyImageResolutionPrice
                                            ? translate("appShell.notSupported")
                                            : translate("appShell.inheritModelUnitPrice");
                                        return (
                                            <div className="border-t border-[var(--studio-line)] pt-3">
                                                <div className="text-sm font-semibold">{translate("appShell.imageResolutionPricing")}</div>
                                                <div className="mt-0.5 text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.imageResolutionPricingHint")}</div>
                                                <div className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                                                    {IMAGE_RESOLUTIONS.map((resolution) => (
                                                        <label key={resolution} className="block">
                                                            <span className="mb-1 block text-xs text-[var(--studio-muted)]">{resolution}</span>
                                                            <InputNumber<string>
                                                                stringMode
                                                                min="0"
                                                                precision={6}
                                                                className="w-full!"
                                                                placeholder={resolutionPricePlaceholder}
                                                                value={formatImageResolutionPrice(editingModelConfig.imageBillingConfiguration?.resolutionPrices?.[resolution])}
                                                                onChange={(value) => updateImageResolutionPrice(resolution, value === null || String(value).trim() === "" ? "" : creditText(value))}
                                                            />
                                                        </label>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })() : isAudio ? (() => {
                                        const audioBilling = editingModelConfig.audioBillingConfiguration;
                                        const audioUnit = resolveAudioBillingUnit(audioBilling, editingModelConfig.creditUnit);
                                        if (audioUnit === "generation") return null;
                                        const updateAudioBilling = (patch: Partial<NonNullable<ServerModelConfig["audioBillingConfiguration"]>>) => {
                                            const defaults = createAudioBillingConfiguration(audioUnit);
                                            updateEditingModelConfig({
                                                creditUnit: audioUnit,
                                                audioBillingConfiguration: {
                                                    ...defaults,
                                                    ...(audioBilling || {}),
                                                    ...patch,
                                                    billingUnit: audioUnit,
                                                },
                                            });
                                        };
                                        const minPreChargeValue =
                                            audioBilling?.minimumPreChargeCredits !== null &&
                                            audioBilling?.minimumPreChargeCredits !== undefined &&
                                            String(audioBilling.minimumPreChargeCredits).trim() !== ""
                                                ? String(audioBilling.minimumPreChargeCredits)
                                                : undefined;
                                        if (audioUnit === "second") {
                                            return (
                                                <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                                                    <div className="grid gap-4 md:grid-cols-2">
                                                        <label className="block">
                                                            <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.creditsPerSecond")}</span>
                                                            <InputNumber<string>
                                                                min="0"
                                                                stringMode
                                                                precision={6}
                                                                suffix={translate("appShell.creditsPerSecondUnit")}
                                                                className="w-full!"
                                                                value={String(audioBilling?.creditsPerSecond ?? "0")}
                                                                onChange={(value) => updateAudioBilling({ creditsPerSecond: creditText(value || "0") })}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.minimumPreChargeCredits")}</span>
                                                            <InputNumber<string>
                                                                min="0"
                                                                stringMode
                                                                precision={6}
                                                                placeholder={translate("appShell.minimumPreChargePlaceholder")}
                                                                className="w-full!"
                                                                value={minPreChargeValue}
                                                                onChange={(value) =>
                                                                    updateAudioBilling({
                                                                        minimumPreChargeCredits: value === null || String(value).trim() === "" ? null : creditText(value),
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                    </div>
                                                    <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.audioSecondBillingHint")}</p>
                                                </div>
                                            );
                                        }
                                        if (audioUnit === "token") {
                                            return (
                                                <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                                                    <div className="grid gap-4 md:grid-cols-2">
                                                        <label className="block">
                                                            <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.audioInputPrice")}</span>
                                                            <InputNumber<string>
                                                                min="0"
                                                                stringMode
                                                                precision={6}
                                                                suffix={translate("appShell.creditsMillionToken")}
                                                                className="w-full!"
                                                                value={String(audioBilling?.inputCreditsPerMillion ?? "0")}
                                                                onChange={(value) => updateAudioBilling({ inputCreditsPerMillion: creditText(value || "0") })}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.audioOutputPrice")}</span>
                                                            <InputNumber<string>
                                                                min="0"
                                                                stringMode
                                                                precision={6}
                                                                suffix={translate("appShell.creditsMillionToken")}
                                                                className="w-full!"
                                                                value={String(audioBilling?.outputCreditsPerMillion ?? "0")}
                                                                onChange={(value) => updateAudioBilling({ outputCreditsPerMillion: creditText(value || "0") })}
                                                            />
                                                        </label>
                                                        <label className="block">
                                                            <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.minimumPreChargeCredits")}</span>
                                                            <InputNumber<string>
                                                                min="0"
                                                                stringMode
                                                                precision={6}
                                                                placeholder={translate("appShell.minimumPreChargePlaceholder")}
                                                                className="w-full!"
                                                                value={minPreChargeValue}
                                                                onChange={(value) =>
                                                                    updateAudioBilling({
                                                                        minimumPreChargeCredits: value === null || String(value).trim() === "" ? null : creditText(value),
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                    </div>
                                                    <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.audioTokenBillingHint")}</p>
                                                </div>
                                            );
                                        }
                                        return (
                                            <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                                                <div className="grid gap-4 md:grid-cols-2">
                                                    <label className="block">
                                                        <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.creditsPerTenThousandChars")}</span>
                                                        <InputNumber<string>
                                                            min="0"
                                                            stringMode
                                                            precision={6}
                                                            suffix={translate("appShell.creditsPerTenThousandCharsUnit")}
                                                            className="w-full!"
                                                            value={String(audioBilling?.creditsPerTenThousandCharacters ?? "0")}
                                                            onChange={(value) => updateAudioBilling({ creditsPerTenThousandCharacters: creditText(value || "0") })}
                                                        />
                                                    </label>
                                                    <label className="block">
                                                        <span className="mb-1.5 block text-sm font-semibold">{translate("appShell.minimumChargeCredits")}</span>
                                                        <InputNumber<string>
                                                            min="0"
                                                            stringMode
                                                            precision={6}
                                                            placeholder={translate("appShell.minimumChargePlaceholder")}
                                                            className="w-full!"
                                                            value={minPreChargeValue}
                                                            onChange={(value) =>
                                                                updateAudioBilling({
                                                                    minimumPreChargeCredits: value === null || String(value).trim() === "" ? null : creditText(value),
                                                                })
                                                            }
                                                        />
                                                    </label>
                                                </div>
                                                <p className="text-xs text-[var(--studio-muted)]">{translate("appShell.audioCharacterBillingHint")}</p>
                                            </div>
                                        );
                                    })() : null}
                                </section>
                            )}
                        </div>
                    );

                    const customModelSwitchBar = editingModelConfig.modelType !== "text" ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-4 py-3">
                            <div>
                                <div className="flex items-center gap-1.5 text-sm font-semibold">
                                    {translate("appShell.customModel")}
                                    <Info className="size-3.5 text-[var(--studio-muted)]" />
                                </div>
                                <p className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                    {isVideo ? translate("appShell.useRequestAndResponseExamplesForEachModeTo") : translate("appShell.useRequestAndResponseExamplesForEachCapabilityTo")}
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {editingModelConfig.isCustomModel ? (
                                    <>
                                        <Button size="small" icon={<Copy className="size-3.5" />} disabled={isSaving} onClick={copyEditingModelConfig}>
                                            {translate("appShell.copyConfig")}
                                        </Button>
                                        <Button size="small" icon={<Upload className="size-3.5" />} disabled={isSaving} onClick={() => setModelConfigImportTarget(editingModelConfig)}>
                                            {translate("appShell.importConfig")}
                                        </Button>
                                    </>
                                ) : null}
                                <Switch checked={Boolean(editingModelConfig.isCustomModel)} onChange={(checked) => updateEditingModelConfig({ isCustomModel: checked })} />
                            </div>
                        </div>
                    ) : null;

                    const capabilitiesTabContent = isVideo ? (
                        <div className="space-y-3">
                            {customModelSwitchBar}
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-4 py-2.5">
                                <div className="flex items-center gap-3">
                                    <Switch
                                        size="small"
                                        aria-label={translate("appShell.audioInputSupported")}
                                        checked={editingModelConfig.capabilities.includes("audio-input")}
                                        disabled={isSaving}
                                        onChange={(checked) => {
                                            const nextCustomModelConfig =
                                                editingModelConfig.isCustomModel && !checked && editingModelConfig.customModelConfig
                                                    ? Object.fromEntries(
                                                          Object.entries(editingModelConfig.customModelConfig).map(([mode, group]) => {
                                                              if (!group?.videoGenerationConstraints || !isAudioCapableVideoMode(mode as VideoGenerationMode)) {
                                                                  return [mode, group];
                                                              }
                                                              return [
                                                                  mode,
                                                                  {
                                                                      ...group,
                                                                      videoGenerationConstraints: {
                                                                          ...group.videoGenerationConstraints,
                                                                          maximumAudioCount: mode === "reference-to-video" ? 0 : undefined,
                                                                      },
                                                                  },
                                                              ];
                                                          }),
                                                      )
                                                    : editingModelConfig.customModelConfig;
                                            setEditingModelConfig({
                                                ...editingModelConfig,
                                                capabilities: checked ? uniqueModels([...editingModelConfig.capabilities, "audio-input"]) : editingModelConfig.capabilities.filter((value) => value !== "audio-input"),
                                                ...(editingModelConfig.isCustomModel ? { customModelConfig: nextCustomModelConfig } : {}),
                                            });
                                        }}
                                    />
                                    <div>
                                        <span className="text-sm font-medium">{translate("appShell.audioInputSupported")}</span>
                                        <span className="ml-2 text-xs text-[var(--studio-muted)]">{translate("appShell.allowAudioReferencesForThisVideoModelUniversalReference")}</span>
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {editingModelConfig.isCustomModel ? (
                                        <Button size="small" icon={<Copy className="size-3.5" />} disabled={isSaving} onClick={() => setModelConfigCopyScope("custom")}>
                                            {translate("appShell.copyCustomCallOnly")}
                                        </Button>
                                    ) : null}
                                    <span className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-0.5 text-xs text-[var(--studio-muted)]">
                                        {translate("appShell.pricing")}
                                        {editingModelConfig.videoBillingConfiguration?.billingUnit === "token"
                                            ? translate("appShell.creditsMillionToken")
                                            : editingModelConfig.videoBillingConfiguration?.billingUnit === "second"
                                              ? translate("appShell.creditsS")
                                              : translate("appShell.creditsRun")}
                                    </span>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5" role="tablist">
                                {videoModes.map((mode) => {
                                    const active = mode.value === selectedVideoMode.value;
                                    const enabled = editingModelConfig.capabilities.includes(mode.value);
                                    const modeHasError =
                                        editingModelConfig.isCustomModel &&
                                        enabled &&
                                        videoConstraintConfigurationIssues(
                                            mode.value,
                                            editingModelConfig.customModelConfig?.[mode.value]?.videoGenerationConstraints,
                                            editingModelConfig.capabilities.includes("audio-input"),
                                        ).length > 0;
                                    return (
                                        <button
                                            key={mode.value}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm! font-medium transition-colors ${
                                                active
                                                    ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                            }`}
                                            onClick={() => setActiveEditingVideoMode(mode.value)}
                                        >
                                            <span className={`size-2 rounded-full ${modeHasError ? "bg-rose-500" : enabled ? "bg-emerald-500" : "bg-[var(--studio-line)]"}`} />
                                            <span>{mode.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            {(() => {
                                const mode = selectedVideoMode;
                                const prices = editingModelConfig.videoBillingConfiguration?.modePrices?.[mode.value] || {};
                                const referenceVideoInputPrices = editingModelConfig.videoBillingConfiguration?.referenceVideoInputPrices || {};
                                const capture = mode.value === "deep-motion-capture";
                                const billing = editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration();
                                const isReferenceMode = mode.value === "reference-to-video";
                                const modeEnabled = editingModelConfig.capabilities.includes(mode.value);
                                const description = capture ? translate("appShell.captureDescription") :
                                    mode.value === "text-to-video"
                                        ? translate("appShell.generateVideoFromText")
                                        : mode.value === "image-to-video"
                                          ? translate("appShell.generateVideoFromImage")
                                          : mode.value === "first-last-frame-to-video"
                                            ? translate("appShell.generateVideoFromFirstLastFrame")
                                            : mode.value === "video-upscale"
                                              ? translate("appShell.upscaleVideoDescription")
                                              : translate("appShell.generateVideoFromTextImagesAndMultimodalReferences");
                                return (
                                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-line)] pb-3">
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-sm font-semibold">{mode.label}</span>
                                                    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${modeEnabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-[var(--studio-panel)] text-[var(--studio-muted)]"}`}>
                                                        {modeEnabled ? translate("appShell.enabled") : translate("appShell.disabled")}
                                                    </span>
                                                </div>
                                                <p className="mt-0.5 text-xs text-[var(--studio-muted)]">{description}</p>
                                            </div>
                                            <Switch
                                                checked={modeEnabled}
                                                disabled={capture && !editingModelConfig.isCustomModel && !modeEnabled}
                                                onChange={(checked) =>
                                                    updateEditingModelConfig({
                                                        ...(capture && checked ? { videoBillingConfiguration: { ...billing, motionCaptureBillingUnit: "generation" } } : {}),
                                                        capabilities: checked ? uniqueModels([...editingModelConfig.capabilities, mode.value]) : editingModelConfig.capabilities.filter((value) => value !== mode.value),
                                                        ...(!checked ? { videoBillingConfiguration: clearVideoModePrices(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration(), mode.value) } : {}),
                                                    })
                                                }
                                            />
                                        </div>

                                        {capture ? (
                                            <div className="grid gap-3 pt-3 sm:grid-cols-2">
                                                <label className="block">
                                                    <span className="mb-1 block text-xs text-[var(--studio-muted)]">{translate("appShell.billingMethod")}</span>
                                                    <Select
                                                        className="w-full!" disabled={!modeEnabled}
                                                        value={billing.motionCaptureBillingUnit}
                                                        options={[{ value: "generation", label: translate("appShell.perRun") }, { value: "second", label: translate("appShell.perSecond") }]}
                                                        onChange={(motionCaptureBillingUnit) => updateEditingModelConfig({ videoBillingConfiguration: { ...billing, motionCaptureBillingUnit } })}
                                                    />
                                                </label>
                                                <label className="block">
                                                    <span className="mb-1 block text-xs text-[var(--studio-muted)]">{translate("appShell.capturePrice")}</span>
                                                    <InputNumber<string>
                                                        className="w-full!" disabled={!modeEnabled} stringMode min="0" precision={6}
                                                        value={prices.auto == null ? undefined : String(prices.auto)}
                                                        onChange={(value) => updateEditingModelConfig({ videoBillingConfiguration: updateVideoResolutionPrice(billing, mode.value, "auto", value) })}
                                                    />
                                                </label>
                                            </div>
                                        ) : (
                                        <div className="pt-3">
                                            <div className="mb-2 text-xs font-medium text-[var(--studio-muted)]">
                                                {translate("appShell.resolutionPricing")}
                                                {editingModelConfig.videoBillingConfiguration?.billingUnit === "token"
                                                    ? translate("appShell.creditsMillionToken")
                                                    : editingModelConfig.videoBillingConfiguration?.billingUnit === "second"
                                                      ? translate("appShell.creditsS")
                                                      : translate("appShell.creditsRun")}）
                                            </div>
                                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                                {VIDEO_RESOLUTION_OPTIONS.filter((resolution) => resolution.value !== "auto").map((resolution) =>
                                                    isReferenceMode ? (
                                                        <div key={resolution.value} className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2.5 py-2 space-y-2">
                                                            <div className="text-xs font-semibold text-[var(--studio-ink)]">{resolution.label}</div>
                                                            <label className="block">
                                                                <span className="block text-[11px] text-[var(--studio-muted)]">{translate("appShell.withoutVideoInput")}</span>
                                                                <InputNumber<string>
                                                                    stringMode
                                                                    min="0"
                                                                    precision={6}
                                                                    size="small"
                                                                    placeholder={translate("appShell.notConfigured")}
                                                                    value={prices[resolution.value] === undefined ? undefined : String(prices[resolution.value])}
                                                                    className="mt-1 w-full!"
                                                                    disabled={!modeEnabled}
                                                                    controls={false}
                                                                    onChange={(value) =>
                                                                        updateEditingModelConfig({
                                                                            videoBillingConfiguration: updateVideoResolutionPrice(
                                                                                editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration(),
                                                                                mode.value,
                                                                                resolution.value,
                                                                                value,
                                                                            ),
                                                                        })
                                                                    }
                                                                />
                                                            </label>
                                                            <label className="block">
                                                                <span className="block text-[11px] text-[var(--studio-muted)]">{translate("appShell.withVideoInput")}</span>
                                                                <InputNumber<string>
                                                                    stringMode
                                                                    min="0"
                                                                    precision={6}
                                                                    size="small"
                                                                    placeholder={translate("appShell.notConfigured")}
                                                                    value={referenceVideoInputPrices[resolution.value] === undefined ? undefined : String(referenceVideoInputPrices[resolution.value])}
                                                                    className="mt-1 w-full!"
                                                                    disabled={!modeEnabled}
                                                                    controls={false}
                                                                    onChange={(value) =>
                                                                        updateEditingModelConfig({
                                                                            videoBillingConfiguration: updateVideoReferenceVideoInputPrice(
                                                                                editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration(),
                                                                                resolution.value,
                                                                                value,
                                                                            ),
                                                                        })
                                                                    }
                                                                />
                                                            </label>
                                                        </div>
                                                    ) : (
                                                        <label key={resolution.value} className="block rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2.5 py-1.5">
                                                            <span className="block text-xs font-medium text-[var(--studio-muted)]">{resolution.label}</span>
                                                            <InputNumber<string>
                                                                stringMode
                                                                min="0"
                                                                precision={6}
                                                                size="small"
                                                                placeholder={translate("appShell.notConfigured")}
                                                                value={prices[resolution.value] === undefined ? undefined : String(prices[resolution.value])}
                                                                className="mt-1 w-full!"
                                                                disabled={!modeEnabled}
                                                                controls={false}
                                                                onChange={(value) =>
                                                                    updateEditingModelConfig({
                                                                        videoBillingConfiguration: updateVideoResolutionPrice(editingModelConfig.videoBillingConfiguration || createVideoBillingConfiguration(), mode.value, resolution.value, value),
                                                                    })
                                                                }
                                                            />
                                                        </label>
                                                    ),
                                                )}
                                            </div>
                                        </div>
                                        )}

                                        {modeEnabled && editingModelConfig.isCustomModel ? (
                                            <div>
                                                <div className="mt-3 flex items-center justify-between gap-3">
                                                    <span className="text-sm font-semibold">{translate("appShell.videoConstraintSection")}</span>
                                                    <AutoFillButton onClick={() => setAutoFillConfigMode(mode.value)} />
                                                </div>
                                                <VideoGenerationConstraintsEditor
                                                    mode={mode.value}
                                                    constraints={editingModelConfig.customModelConfig?.[mode.value]?.videoGenerationConstraints}
                                                    audioEnabled={editingModelConfig.capabilities.includes("audio-input")}
                                                    onChange={(videoGenerationConstraints) =>
                                                        updateEditingModelConfig({
                                                            customModelConfig: {
                                                                ...editingModelConfig.customModelConfig,
                                                                [mode.value]: { ...emptyCustomModelGroup(), ...editingModelConfig.customModelConfig?.[mode.value], videoGenerationConstraints },
                                                            },
                                                        })
                                                    }
                                                />
                                            </div>
                                        ) : null}

                                        {editingModelConfig.isCustomModel ? (
                                            <CustomModelGroupEditor
                                                label={mode.label}
                                                group={editingModelConfig.customModelConfig?.[mode.value]}
                                                isVideo
                                                onAutoFill={() => setAutoFillConfigMode(mode.value)}
                                                onChange={(group) =>
                                                    updateEditingModelConfig({
                                                        customModelConfig: { ...(editingModelConfig.customModelConfig || {}), [mode.value]: group },
                                                    })
                                                }
                                            />
                                        ) : null}
                                    </div>
                                );
                            })()}
                        </div>
                    ) : isImage && editingModelConfig.isCustomModel ? (
                        <div className="space-y-3">
                            {customModelSwitchBar}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5" role="tablist">
                                    {imageModes.map((option) => {
                                        const active = option.value === selectedImageMode.value;
                                        const enabled = editingModelConfig.capabilities.includes(option.value);
                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm! font-medium transition-colors ${
                                                    active
                                                        ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                                        : "border-[var(--studio-line)] bg-[var(--studio-panel)] text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                                }`}
                                                onClick={() => setActiveEditingImageMode(option.value)}
                                            >
                                                <span className={`size-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-[var(--studio-line)]"}`} />
                                                <span>{option.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                                <Button size="small" icon={<Copy className="size-3.5" />} disabled={isSaving} onClick={() => setModelConfigCopyScope("custom")}>
                                    {translate("appShell.copyCustomCallOnly")}
                                </Button>
                            </div>
                            <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-line)] pb-3">
                                    <span className="text-sm font-semibold">{selectedImageMode.label}</span>
                                    <Switch
                                        checked={editingModelConfig.capabilities.includes(selectedImageMode.value)}
                                        onChange={(checked) =>
                                            updateEditingModelConfig({
                                                capabilities: checked
                                                    ? uniqueModels([...editingModelConfig.capabilities, selectedImageMode.value])
                                                    : editingModelConfig.capabilities.filter((value) => value !== selectedImageMode.value),
                                            })
                                        }
                                    />
                                </div>
                                {editingModelConfig.capabilities.includes(selectedImageMode.value) ? (
                                    <CustomModelGroupEditor
                                        label={selectedImageMode.label}
                                        group={editingModelConfig.customModelConfig?.[selectedImageMode.value]}
                                        isVideo={false}
                                        onChange={(group) =>
                                            updateEditingModelConfig({
                                                customModelConfig: { ...(editingModelConfig.customModelConfig || {}), [selectedImageMode.value]: group },
                                            })
                                        }
                                    />
                                ) : null}
                            </div>
                        </div>
                    ) : isAudio && editingModelConfig.isCustomModel ? (
                        <div className="space-y-3">
                            {customModelSwitchBar}
                            {audioModes.map((option) => (
                                <div key={option.value} className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                    <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-line)] pb-3">
                                        <span className="text-sm font-semibold">{option.label}</span>
                                        <Switch
                                            checked={editingModelConfig.capabilities.includes(option.value)}
                                            onChange={(checked) =>
                                                updateEditingModelConfig({
                                                    capabilities: checked
                                                        ? uniqueModels([...editingModelConfig.capabilities, option.value])
                                                        : editingModelConfig.capabilities.filter((value) => value !== option.value),
                                                    customModelConfig: checked
                                                        ? {
                                                              ...(editingModelConfig.customModelConfig || {}),
                                                              [option.value]: editingModelConfig.customModelConfig?.[option.value] || {
                                                                  ...emptyCustomModelGroup(),
                                                                  audioResponseFormat: "mp3",
                                                                  audioResultDelivery: "json",
                                                              },
                                                          }
                                                        : editingModelConfig.customModelConfig,
                                                })
                                            }
                                        />
                                    </div>
                                    {editingModelConfig.capabilities.includes(option.value) ? (
                                        <CustomModelGroupEditor
                                            label={option.label}
                                            group={editingModelConfig.customModelConfig?.[option.value]}
                                            isVideo={false}
                                            isAudio
                                            onChange={(group) =>
                                                updateEditingModelConfig({
                                                    customModelConfig: { ...(editingModelConfig.customModelConfig || {}), [option.value]: group },
                                                })
                                            }
                                        />
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {customModelSwitchBar}
                            <section className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                <div className="mb-3 text-sm font-semibold">{translate("appShell.capabilities")}</div>
                                <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                                    {createModelCapabilityOptions(translate)[editingModelConfig.modelType].map((option) => (
                                        <Checkbox
                                            key={option.value}
                                            checked={editingModelConfig.capabilities.includes(option.value)}
                                            onChange={(event) =>
                                                updateEditingModelConfig({
                                                    capabilities: event.target.checked ? uniqueModels([...editingModelConfig.capabilities, option.value]) : editingModelConfig.capabilities.filter((value) => value !== option.value),
                                                })
                                            }
                                        >
                                            {option.label}
                                        </Checkbox>
                                    ))}
                                </div>
                            </section>
                        </div>
                    );

                    const advancedTabContent = (
                        <div className="space-y-4">
                            {isImage ? (
                                <section className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <div className="text-sm font-semibold">{translate("appShell.convertImageSizeToPixels")}</div>
                                            <p id="convert-image-size-to-pixels-description" className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                                {translate("appShell.convertImageSizeToPixelsDescription")}
                                            </p>
                                        </div>
                                        <Switch
                                            id="convert-image-size-to-pixels"
                                            aria-label={translate("appShell.convertImageSizeToPixels")}
                                            aria-describedby="convert-image-size-to-pixels-description"
                                            checked={Boolean(editingModelConfig.convertImageSizeToPixels)}
                                            onChange={(checked) => updateEditingModelConfig({ convertImageSizeToPixels: checked })}
                                        />
                                    </div>
                                    {editingModelConfig.convertImageSizeToPixels ? (
                                        <ImageSizeMappingsEditor value={editingModelConfig.imageSizeMappings ?? cloneImageSizeMappings()} onChange={(imageSizeMappings) => updateEditingModelConfig({ imageSizeMappings })} />
                                    ) : null}
                                </section>
                            ) : null}
                            {isEvolinkImageModel ? (
                                <section className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <div className="text-sm font-semibold">{translate("appShell.evolinkQualityAsResolution")}</div>
                                            <p id="evolink-quality-as-resolution-description" className="mt-0.5 text-xs text-[var(--studio-muted)]">
                                                {translate("appShell.evolinkQualityAsResolutionDescription")}
                                            </p>
                                        </div>
                                        <Switch
                                            id="evolink-quality-as-resolution"
                                            aria-label={translate("appShell.evolinkQualityAsResolution")}
                                            aria-describedby="evolink-quality-as-resolution-description"
                                            checked={Boolean(editingModelConfig.evolinkQualityAsResolution)}
                                            onChange={(checked) => updateEditingModelConfig({ evolinkQualityAsResolution: checked })}
                                        />
                                    </div>
                                </section>
                            ) : null}
                            <section className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-1.5 text-sm font-semibold">
                                        {translate("appShell.customJSONOptional")}
                                        <Info className="size-3.5 text-[var(--studio-muted)]" />
                                    </div>
                                    <Button size="small" icon={<Braces className="size-3.5" />} onClick={formatEditingCustomBodyParameters}>
                                        {translate("appShell.format")}
                                    </Button>
                                </div>
                                <Input.TextArea value={editingCustomBodyParameters} autoSize={{ minRows: 5, maxRows: 12 }} spellCheck={false} className="font-mono text-xs" onChange={(event) => setEditingCustomBodyParameters(event.target.value)} />
                                <p className="mt-2 text-xs text-[var(--studio-muted)]">{translate("appShell.mergedOnlyIntoJSONPOSTBodiesDuplicateFieldsOverride")}</p>
                            </section>
                        </div>
                    );

                    return (
                        <Tabs
                            activeKey={modelEditorTab}
                            tabBarExtraContent={
                                <Button size="small" icon={<Copy className="size-3.5" />} disabled={isSaving} onClick={() => setModelConfigCopyScope("full")}>
                                    {translate("appShell.copyModelConfigTitle")}
                                </Button>
                            }
                            onChange={(key) => setModelEditorTab(key as "basic" | "capabilities" | "advanced")}
                            items={[
                                { key: "basic", label: translate("appShell.editorTabBasic"), children: basicTabContent },
                                {
                                    key: "capabilities",
                                    label: (
                                        <span className="inline-flex items-center gap-1.5">
                                            <span>{translate("appShell.editorTabCapabilities")}</span>
                                            {hasVideoConstraintError ? <span className="size-2 rounded-full bg-rose-500" /> : null}
                                        </span>
                                    ),
                                    children: capabilitiesTabContent,
                                },
                                { key: "advanced", label: translate("appShell.editorTabAdvanced"), children: advancedTabContent },
                            ]}
                        />
                    );
                })() : null}
            </Modal>
            {modelConfigCopyScope && editingModelConfig ? (
                <ModelConfigCopyModal scope={modelConfigCopyScope} target={editingModelConfig} configs={draftModelConfigs} config={draftConfig} onCancel={() => setModelConfigCopyScope(null)} onCopy={copyConfigFromModel} />
            ) : null}
            {modelConfigImportTarget ? <ModelConfigImportModal target={modelConfigImportTarget} onCancel={() => setModelConfigImportTarget(null)} onImport={importEditingModelConfig} /> : null}
            {autoFillConfigMode && editingModelConfig ? <ModelConfigAutoFillModal config={editingModelConfig} mode={autoFillConfigMode} onCancel={() => setAutoFillConfigMode(null)} onFill={autoFillCustomConfig} /> : null}
        </div>
    );
});
