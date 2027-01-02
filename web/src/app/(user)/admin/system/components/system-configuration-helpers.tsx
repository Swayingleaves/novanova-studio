"use client";

import { creditText } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { normalizeAudioBillingConfiguration, resolveAudioBillingUnit } from "@/features/generation/lib/audio-billing";
import { createTextBillingConfiguration, formatTextBillingRate, normalizeTextBillingConfiguration } from "@/shared/lib/token-billing";
import { currentLanguageTag } from "@/features/locale/translate";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { Button, Input, Segmented, Select } from "antd";
import { nanoid } from "nanoid";
import { CheckCircle2, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ModelIcon } from "@/features/settings/components/model-picker";
import { MODEL_CAPABILITY_OPTIONS, modelOptionChannel, modelOptionLabelWithRealName, sortModelOptions, type AiConfig, type ApiCallFormat, type CustomModelGroupConfig, type ModelCapability, type ModelChannel, type VideoBillingConfiguration, type VideoGenerationConstraints, type VideoGenerationMode, type VideoResolution } from "@/features/settings/stores/use-config-store";
import { DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS, DEFAULT_VIDEO_MINIMUM_DURATION_SECONDS, resolveBillingMaximumDurationSeconds, VIDEO_GENERATION_CAPABILITY_OPTIONS, createVideoBillingConfiguration } from "@/features/generation/lib/video-billing";
import { DEFAULT_REASONING_EFFORT } from "@/features/settings/lib/model-thinking-configuration";
import { type ServerModelConfig } from "@/services/api/server-channels";
import type { ObjectStorageConfig } from "@/shared/types/object-storage";
import { cloneImageSizeMappings, IMAGE_RESOLUTIONS, normalizeImageSizeMappings } from "@/features/generation/lib/image-size-mappings";
import { type ChannelModelGroup } from "./model-select-modal";
import { ModelConfigTextArea } from "./model-config-textarea";
import { isAudioCapableVideoMode, videoAudioConstraintModelIssue, videoConstraintConfigurationIssues } from "@/features/generation/lib/video-generation-constraints";

export function cloneChannels(channels: ModelChannel[]) {
    return channels.map((channel) => ({ ...channel, models: [...channel.models] }));
}

export function cloneModelConfigs(configs: ServerModelConfig[]) {
    return configs.map(cloneModelConfig);
}

export function cloneModelConfig(config: ServerModelConfig): ServerModelConfig {
    return {
        ...config,
        capabilities: [...config.capabilities],
        customBodyParameters: { ...(config.customBodyParameters || {}) },
        customModelConfig: cloneCustomModelConfig(config.customModelConfig),
        imageSizeMappings: config.modelType === "image" ? cloneImageSizeMappings(config.imageSizeMappings) : null,
        videoBillingConfiguration: config.modelType === "video" ? cloneVideoBillingConfiguration(config.videoBillingConfiguration || createVideoBillingConfiguration()) : null,
        imageBillingConfiguration: config.modelType === "image" && config.imageBillingConfiguration ? { ...config.imageBillingConfiguration, resolutionPrices: { ...(config.imageBillingConfiguration.resolutionPrices || {}) } } : null,
        audioBillingConfiguration: config.modelType === "audio" && config.audioBillingConfiguration ? { ...config.audioBillingConfiguration } : null,
        textBillingConfiguration: config.modelType === "text" ? normalizeTextBillingConfiguration(config.textBillingConfiguration) || createTextBillingConfiguration() : null,
    };
}

export function cloneCustomModelConfig(config: ServerModelConfig["customModelConfig"] | null | undefined): ServerModelConfig["customModelConfig"] {
    return structuredClone(config || {});
}

/** 校验全部启用的自定义视频模式，保留模式与字段便于定位。 */
export function customVideoConfigurationIssue(config: ServerModelConfig) {
    const mode = "deep-motion-capture";
    if (config.modelType === "video" && config.capabilities.includes(mode)) {
        const group = config.customModelConfig?.[mode];
        const billing = config.videoBillingConfiguration;
        if (!config.isCustomModel || group?.requestMethod === "GET") {
            return { mode, field: "requestMethod", message: translate("appShell.captureMethod") } as const;
        }
        if (!billing?.motionCaptureBillingUnit || billing.modePrices?.[mode]?.auto == null) {
            return { mode, field: "motionCaptureBillingUnit", message: translate("appShell.captureBilling") } as const;
        }
        if (!group?.aiRequestPrompt?.trim() && !group?.requestTemplate?.includes("{{videoUrl}}")) {
            return { mode, field: "requestTemplate", message: translate("appShell.captureSettings") } as const;
        }
    }
    if (!config.isCustomModel || config.modelType !== "video") return null;
    for (const { value: mode } of VIDEO_GENERATION_CAPABILITY_OPTIONS) {
        if (!config.capabilities.includes(mode)) continue;
        const issue = videoConstraintConfigurationIssues(mode, config.customModelConfig?.[mode]?.videoGenerationConstraints, config.capabilities.includes("audio-input"))[0];
        if (issue) return { mode, ...issue };
    }
    const constraintsByMode = Object.fromEntries(
        Object.entries(config.customModelConfig || {})
            .filter(([, group]) => group?.videoGenerationConstraints)
            .map(([mode, group]) => [mode, group.videoGenerationConstraints]),
    ) as Partial<Record<VideoGenerationMode, VideoGenerationConstraints>>;
    const audioModelIssue = videoAudioConstraintModelIssue(config.capabilities, constraintsByMode);
    if (audioModelIssue) {
        const firstAudioMode = VIDEO_GENERATION_CAPABILITY_OPTIONS.find(
            ({ value: mode }) => isAudioCapableVideoMode(mode) && config.capabilities.includes(mode),
        )?.value;
        if (firstAudioMode) return { mode: firstAudioMode, field: "maximumAudioCount" as const, message: audioModelIssue };
    }
    return null;
}

/**
 * 打开模型配置时默认折叠的能力项。
 * 视频折叠整个能力卡片（含分辨率价格），图片折叠自定义调用配置编辑器。
 * 非自定义模型不预置折叠：它没有自定义调用配置，展开更省一次点击。
 */
export function defaultCollapsedEditingCapabilities(config: ServerModelConfig) {
    if (!config.isCustomModel) return [];
    if (config.modelType === "video") return VIDEO_GENERATION_CAPABILITY_OPTIONS.map((option) => `video:${option.value}`);
    if (config.modelType === "image") return MODEL_CAPABILITY_OPTIONS.image.map((option) => `image:${option.value}`);
    return [];
}

export function normalizeModelConfigForSave(config: ServerModelConfig): ServerModelConfig {
    const supportedCapabilities = new Set(MODEL_CAPABILITY_OPTIONS[config.modelType].map((option) => option.value));
    const capabilities = config.capabilities.filter((capability) => supportedCapabilities.has(capability));
    const videoBillingConfiguration =
        config.modelType === "video" && config.videoBillingConfiguration
            ? {
                  ...config.videoBillingConfiguration,
                  motionCaptureBillingUnit: capabilities.includes("deep-motion-capture") ? config.videoBillingConfiguration.motionCaptureBillingUnit : undefined,
                  ...(!config.isCustomModel ? {
                      minimumDurationSeconds: config.videoBillingConfiguration.minimumDurationSeconds ?? DEFAULT_VIDEO_MINIMUM_DURATION_SECONDS,
                      maximumDurationSeconds: config.videoBillingConfiguration.maximumDurationSeconds ?? DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS,
                  } : {}),
                  modePrices: Object.fromEntries(
                      Object.entries(config.videoBillingConfiguration.modePrices || {}).filter(([mode]) => mode !== "audio-input" && supportedCapabilities.has(mode) && capabilities.includes(mode)),
                  ) as VideoBillingConfiguration["modePrices"],
                  referenceVideoInputPrices: capabilities.includes("reference-to-video") ? { ...(config.videoBillingConfiguration.referenceVideoInputPrices || {}) } : {},
              }
            : config.videoBillingConfiguration;
    // 自定义模型配置只保留已勾选能力的键，避免残留未启用能力的模板。
    const customModelConfig = config.isCustomModel
        ? Object.fromEntries(
              Object.entries(config.customModelConfig || {})
                  .filter(([mode]) => mode !== "audio-input" && supportedCapabilities.has(mode) && capabilities.includes(mode))
                  .map(([mode, group]) => [mode, normalizeCustomModelGroupForSave(group)]),
          )
        : {};
    const normalizedImageBilling = config.modelType === "image" ? normalizeImageBillingConfiguration(config.imageBillingConfiguration) : null;
    const normalizedAudioBilling = config.modelType === "audio" ? normalizeAudioBillingConfiguration(config.audioBillingConfiguration, config.creditUnit) : null;
    const normalizedCreditUnit =
        config.modelType === "text"
            ? "token"
            : config.modelType === "audio"
              ? resolveAudioBillingUnit(config.audioBillingConfiguration, config.creditUnit)
              : normalizedImageBilling?.billingUnit === "token"
                ? "token"
                : config.modelType === "image"
                  ? "generation"
                  : config.creditUnit;
    return {
        ...config,
        capabilities,
        creditCost: config.modelType === "text" ? "0" : config.creditCost,
        creditUnit: normalizedCreditUnit,
        videoBillingConfiguration,
        imageBillingConfiguration: normalizedImageBilling,
        audioBillingConfiguration: normalizedAudioBilling,
        textBillingConfiguration: config.modelType === "text" ? (normalizeTextBillingConfiguration(config.textBillingConfiguration) || createTextBillingConfiguration()) : null,
        isCustomModel: config.isCustomModel && config.modelType !== "text",
        convertImageSizeToPixels: config.modelType === "image" && Boolean(config.convertImageSizeToPixels),
        evolinkQualityAsResolution: config.modelType === "image" && Boolean(config.evolinkQualityAsResolution),
        imageSizeMappings: config.modelType === "image" ? normalizeImageSizeMappings(config.imageSizeMappings) : null,
        customModelConfig,
    };
}

/** 图片分辨率价格输入框的显示值，未配置时返回空串；Decimal 不接受空字符串。 */
export function formatImageResolutionPrice(price: CreditAmount | null | undefined) {
    return price === null || price === undefined || String(price).trim() === "" ? "" : creditText(price);
}

/** 图片分辨率价目表只保留已填写价格的档位（留空即表示不支持）；全空表示支持全部清晰度并沿用模型单价。 */
export function normalizeImageBillingConfiguration(configuration: ServerModelConfig["imageBillingConfiguration"]): ServerModelConfig["imageBillingConfiguration"] {
    const prices = Object.fromEntries(IMAGE_RESOLUTIONS.map((resolution) => [resolution, configuration?.resolutionPrices?.[resolution]]).filter(([, price]) => String(price ?? "").trim() !== "")) as Record<string, CreditAmount>;
    if (configuration?.billingUnit === "token") {
        const imageInputRaw = String(configuration.imageInputCreditsPerMillion ?? "").trim();
        const minPreChargeRaw = String(configuration.minimumPreChargeCredits ?? "").trim();
        return {
            resolutionPrices: prices,
            billingUnit: "token",
            inputCreditsPerMillion: creditText(configuration.inputCreditsPerMillion ?? 0),
            imageInputCreditsPerMillion: imageInputRaw === "" ? null : creditText(imageInputRaw),
            outputCreditsPerMillion: creditText(configuration.outputCreditsPerMillion ?? 0),
            minimumPreChargeCredits: minPreChargeRaw === "" ? null : creditText(minPreChargeRaw),
        };
    }
    return Object.keys(prices).length ? { resolutionPrices: prices } : null;
}

export function cloneObjectStorages(storages: ObjectStorageConfig[]) {
    return storages.map((storage) => ({ ...storage }));
}

const SEED_AUDIO_DEFAULT_CAPABILITIES: Record<string, string[]> = {
    "seed-audio-1.5": ["audio-generation"],
    "seed-audio-1.5-video-to-audio": ["video-to-audio"],
    "seed-audio-1.5-video-dubbing": ["video-dubbing"],
    "seed-audio-1.5-audio-separation": ["audio-separation"],
};

export function createDraftModelConfig(channelId: string, modelName: string, modelType: ModelCapability, apiFormat?: ApiCallFormat): ServerModelConfig {
    const seedAudioCapability =
        modelType === "audio" && apiFormat === "evolink"
            ? SEED_AUDIO_DEFAULT_CAPABILITIES[modelName.trim().toLowerCase()]
            : undefined;
    return {
        id: `draft-${nanoid()}`,
        channelId,
        modelName,
        modelType,
        capabilities: seedAudioCapability ? [...seedAudioCapability] : apiFormat === "nana" ? nanaDefaultCapabilities(modelName, modelType) : [],
        defaultModel: false,
        enabled: true,
        sortOrder: 0,
        creditCost: 0,
        creditUnit: modelType === "text" ? "token" : "generation",
        thinkingEnabled: true,
        reasoningEffort: DEFAULT_REASONING_EFFORT,
        requestConcurrency: modelType === "video" ? 10 : 1,
        convertImageSizeToPixels: false,
        evolinkQualityAsResolution: false,
        imageSizeMappings: modelType === "image" ? cloneImageSizeMappings() : null,
        customBodyParameters: {},
        videoBillingConfiguration: modelType === "video" ? createVideoBillingConfiguration() : null,
        imageBillingConfiguration: null,
        audioBillingConfiguration: null,
        textBillingConfiguration: modelType === "text" ? createTextBillingConfiguration() : null,
        displayName: null,
        modelIcon: null,
        description: null,
        isCustomModel: false,
        customModelConfig: {},
    };
}

/** NANA-API 模型按名称预置推荐能力，减少新增模型时的手工勾选；保存前仍可在模型弹窗中调整。 */
export function nanaDefaultCapabilities(modelName: string, modelType: ModelCapability): string[] {
    if (modelType === "text") return ["chat"];
    if (modelType === "image") return ["text-to-image", "image-to-image"];
    const name = modelName.trim().toLowerCase();
    if (name.includes("seedance")) return ["text-to-video", "image-to-video", "reference-to-video"];
    if (name.includes("minimax")) return name.includes("ref") ? ["reference-to-video"] : ["text-to-video"];
    if (/(?:^|[^a-z0-9])wan(?:x|\d)/.test(name)) return ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame-to-video"];
    return [];
}

export function sameValue(first: unknown, second: unknown) {
    return JSON.stringify(first) === JSON.stringify(second);
}

/** 返回模型列表行的紧凑计费摘要（如「按秒 · 3~15秒」或「1 积分/次」）。 */
export function formatModelBillingSummary(config: ServerModelConfig, translator: typeof translate) {
    if (config.modelType === "text") {
        return formatTextBillingRate(config.textBillingConfiguration);
    }
    if (config.modelType === "video") {
        const billing = config.videoBillingConfiguration;
        if (!billing) return "";
        const unitLabel =
            billing.billingUnit === "token"
                ? translator("appShell.perToken")
                : billing.billingUnit === "second"
                  ? translator("appShell.perSecond")
                  : translator("appShell.perRun");
        if (config.isCustomModel) return unitLabel;
        const min = billing.minimumDurationSeconds || 1;
        const max = resolveBillingMaximumDurationSeconds(billing);
        const range = max === null ? `${min}${translator("appShell.s")}+` : `${min}~${max}${translator("appShell.s")}`;
        return `${unitLabel} · ${range}`;
    }
    if (config.modelType === "image") {
        if (config.imageBillingConfiguration?.billingUnit === "token") {
            const inText = creditText(config.imageBillingConfiguration.inputCreditsPerMillion ?? 0);
            const outText = creditText(config.imageBillingConfiguration.outputCreditsPerMillion ?? 0);
            return `${translator("appShell.perToken")} · 入${inText}/出${outText}`;
        }
        const resolutionPrices = config.imageBillingConfiguration?.resolutionPrices;
        if (resolutionPrices) {
            const configured = IMAGE_RESOLUTIONS.flatMap((resolution) => {
                const raw = resolutionPrices[resolution];
                if (raw === null || raw === undefined || String(raw).trim() === "") return [];
                return [`${resolution} ${creditText(raw)}`];
            });
            if (configured.length) {
                return `${configured.join(" / ")} ${translator("appShell.creditsRun")}`;
            }
        }
    }
    if (config.modelType === "audio") {
        const audioUnit = resolveAudioBillingUnit(config.audioBillingConfiguration, config.creditUnit);
        if (audioUnit === "second") {
            return `${translator("appShell.perSecond")} · ${creditText(config.audioBillingConfiguration?.creditsPerSecond ?? 0)} ${translator("appShell.creditsPerSecondUnit")}`;
        }
        if (audioUnit === "token") {
            const inText = creditText(config.audioBillingConfiguration?.inputCreditsPerMillion ?? 0);
            const outText = creditText(config.audioBillingConfiguration?.outputCreditsPerMillion ?? 0);
            return `${translator("appShell.perToken")} · 入${inText}/出${outText}`;
        }
        if (audioUnit === "character") {
            return `${translator("appShell.perTenThousandChars")} · ${creditText(config.audioBillingConfiguration?.creditsPerTenThousandCharacters ?? 0)} ${translator("appShell.creditsPerTenThousandCharsUnit")}`;
        }
    }
    const cost = creditText(config.creditCost || 0);
    return `${cost} ${translator("appShell.creditsRun")}`;
}

export function sameModelConfigForUpdate(first: ServerModelConfig, second: ServerModelConfig) {
    return (
        first.modelType === second.modelType &&
        first.enabled === second.enabled &&
        first.sortOrder === second.sortOrder &&
        first.creditCost === second.creditCost &&
        first.creditUnit === second.creditUnit &&
        first.requestConcurrency === second.requestConcurrency &&
        first.convertImageSizeToPixels === second.convertImageSizeToPixels &&
        Boolean(first.evolinkQualityAsResolution) === Boolean(second.evolinkQualityAsResolution) &&
        sameValue(first.imageSizeMappings, second.imageSizeMappings) &&
        first.thinkingEnabled === second.thinkingEnabled &&
        first.reasoningEffort === second.reasoningEffort &&
        (first.displayName || null) === (second.displayName || null) &&
        (first.modelIcon || null) === (second.modelIcon || null) &&
        (first.description?.trim() || null) === (second.description?.trim() || null) &&
        first.isCustomModel === second.isCustomModel &&
        sameValue(first.capabilities, second.capabilities) &&
        sameValue(first.customBodyParameters, second.customBodyParameters) &&
        sameValue(first.customModelConfig, second.customModelConfig) &&
        sameValue(first.videoBillingConfiguration, second.videoBillingConfiguration) &&
        sameValue(first.imageBillingConfiguration, second.imageBillingConfiguration) &&
        sameValue(first.audioBillingConfiguration || null, second.audioBillingConfiguration || null) &&
        sameValue(first.textBillingConfiguration || null, second.textBillingConfiguration || null) &&
        Boolean(first.followOfficialSync) === Boolean(second.followOfficialSync)
    );
}

export function cloneVideoBillingConfiguration(configuration: VideoBillingConfiguration): VideoBillingConfiguration {
    return {
        ...configuration,
        modePrices: Object.fromEntries(Object.entries(configuration.modePrices || {}).map(([mode, prices]) => [mode, { ...prices }])) as VideoBillingConfiguration["modePrices"],
        referenceVideoInputPrices: { ...(configuration.referenceVideoInputPrices || {}) },
    };
}

export function updateVideoResolutionPrice(configuration: VideoBillingConfiguration, mode: VideoGenerationMode, resolution: VideoResolution, value: CreditAmount | null) {
    const modePrices = { ...(configuration.modePrices || {}) };
    const prices = { ...(modePrices[mode] || {}) };
    if (value === null) delete prices[resolution];
    else prices[resolution] = creditText(value);
    modePrices[mode] = prices;
    return { ...configuration, modePrices };
}

export function updateVideoReferenceVideoInputPrice(configuration: VideoBillingConfiguration, resolution: VideoResolution, value: CreditAmount | null) {
    const referenceVideoInputPrices = { ...(configuration.referenceVideoInputPrices || {}) };
    if (value === null) delete referenceVideoInputPrices[resolution];
    else referenceVideoInputPrices[resolution] = creditText(value);
    return { ...configuration, referenceVideoInputPrices };
}

export function clearVideoModePrices(configuration: VideoBillingConfiguration, mode: VideoGenerationMode): VideoBillingConfiguration {
    return {
        ...configuration,
        modePrices: { ...configuration.modePrices, [mode]: {} },
        ...(mode === "reference-to-video" ? { referenceVideoInputPrices: {} } : {}),
    };
}

export function modelConfigValue(config: Pick<ServerModelConfig, "channelId" | "modelName">) {
    return `${config.channelId}::${config.modelName}`;
}

export function uniqueModels(models: string[]) {
    return Array.from(new Set(models.map((model) => model.trim()).filter(Boolean)));
}

/** 按渠道聚合模型，供模型选择弹窗渲染。 */
export function createChannelModelGroups(config: AiConfig, models: string[], translator: typeof translate = translate): ChannelModelGroup[] {
    const channels = config.channels.map((channel) => ({ channelId: channel.id, channelName: channel.name.trim() || translator("appShell.unnamedChannel"), models: [] as string[] }));
    const channelsById = new Map(channels.map((channel) => [channel.channelId, channel]));
    const unassigned: string[] = [];
    for (const model of models) {
        const channel = channelsById.get(modelOptionChannel(config, model)?.id || "");
        if (channel) channel.models.push(model);
        else unassigned.push(model);
    }
    const groups: ChannelModelGroup[] = channels
        .filter((channel) => channel.models.length)
        .map((channel) => ({
            channelId: channel.channelId,
            channelName: channel.channelName,
            models: sortModelOptions(channel.models, config).map((model) => ({ value: model, label: modelOptionLabelWithRealName(config, model, false) })),
        }));
    if (unassigned.length) {
        groups.push({
            channelId: "",
            channelName: translator("appShell.noChannelModels"),
            models: sortModelOptions(unassigned, config).map((model) => ({ value: model, label: modelOptionLabelWithRealName(config, model, false) })),
        });
    }
    return groups;
}

/** 对比拉取结果和当前列表。新增的是接口多出来的，不存在的是列表里有但接口没返回的。 */
export function diffFetchedModels(previous: string[], fetched: string[]) {
    const previousSet = new Set(previous);
    const fetchedSet = new Set(fetched);
    return {
        added: fetched.filter((model) => !previousSet.has(model)),
        missing: previous.filter((model) => !fetchedSet.has(model)),
    };
}

export function ChannelModelDiffSummary({ channel, diff }: { channel: ModelChannel; diff?: { added: string[]; missing: string[] } }) {
    if (!diff) return null;
    const names = new Set(channel.models);
    const added = diff.added.filter((model) => names.has(model)).length;
    const missing = diff.missing.filter((model) => names.has(model)).length;
    if (!added && !missing) return null;
    return (
        <div className="text-xs">
            {added ? <span className="text-[var(--studio-primary)]">{translate("appShell.fetchedModelsAdded", { value0: added })}</span> : null}
            {added && missing ? <span className="text-[var(--studio-muted)]"> · </span> : null}
            {missing ? <span className="text-amber-600 dark:text-amber-400">{translate("appShell.fetchedModelsMissing", { value0: missing })}</span> : null}
        </div>
    );
}

/** 渠道模型列表：搜索、逐条移除，输入新名称后回车添加。 */
export function ChannelModelListEditor({ models, added = [], missing = [], disabled, placeholder, onChange }: { models: string[]; added?: string[]; missing?: string[]; disabled: boolean; placeholder: string; onChange: (models: string[]) => void }) {
    const [query, setQuery] = useState("");
    const keyword = query.trim();
    const addedSet = new Set(added);
    const missingSet = new Set(missing);
    const ordered = [...models].sort((left, right) => modelFetchRank(left, addedSet, missingSet) - modelFetchRank(right, addedSet, missingSet));
    const visible = keyword ? ordered.filter((model) => model.toLowerCase().includes(keyword.toLowerCase())) : ordered;
    const addedCount = models.filter((model) => addedSet.has(model)).length;
    const missingCount = models.filter((model) => missingSet.has(model)).length;
    const canAdd = Boolean(keyword) && !models.includes(keyword);
    const addModel = () => {
        if (!canAdd) return;
        onChange([...models, keyword]);
        setQuery("");
    };
    return (
        <div className="overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)]">
            <Input
                variant="borderless"
                allowClear
                prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                value={query}
                disabled={disabled}
                placeholder={placeholder}
                className="w-full!"
                onChange={(event) => setQuery(event.target.value)}
                onPressEnter={addModel}
            />
            <div className="flex items-center justify-between gap-2 border-t border-[var(--studio-line)] px-3 py-1.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
                    <span className="text-[var(--studio-muted)]">{translate("appShell.configuredModelCount", { value0: models.length })}</span>
                    {addedCount ? <span className="text-[var(--studio-primary)]">{translate("appShell.fetchedModelsAdded", { value0: addedCount })}</span> : null}
                    {missingCount ? <span className="text-amber-600 dark:text-amber-400">{translate("appShell.fetchedModelsMissing", { value0: missingCount })}</span> : null}
                </span>
                {models.length ? (
                    <button type="button" disabled={disabled} className="text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]! disabled:opacity-40" onClick={() => onChange([])}>
                        {translate("appShell.clearModelList")}
                    </button>
                ) : null}
            </div>
            <div className="max-h-56 overflow-y-auto border-t border-[var(--studio-line)]">
                {canAdd ? (
                    <button type="button" disabled={disabled} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm! text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-soft)] disabled:opacity-40" onClick={addModel}>
                        <Plus className="size-3.5 shrink-0 text-[var(--studio-muted)]" />
                        <span className="min-w-0 truncate">{translate("appShell.addTypedModel", { value0: keyword })}</span>
                    </button>
                ) : null}
                {visible.map((model) => (
                    <div key={model} className="flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--studio-surface-soft)]">
                        <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-[var(--studio-ink)]" title={model}>{model}</span>
                        {missingSet.has(model) ? <span className="shrink-0 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">{translate("appShell.missingFetchedModel")}</span> : null}
                        {addedSet.has(model) ? <span className="shrink-0 rounded bg-[var(--studio-primary-soft)] px-1.5 py-0.5 text-[11px] text-[var(--studio-primary)]">{translate("appShell.newFetchedModel")}</span> : null}
                        <button
                            type="button"
                            disabled={disabled}
                            aria-label={`${translate("appShell.remove")} ${model}`}
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! disabled:opacity-40"
                            onClick={() => onChange(models.filter((item) => item !== model))}
                        >
                            <X className="size-3.5" />
                        </button>
                    </div>
                ))}
                {!visible.length && !canAdd ? (
                    <div className="px-3 py-8 text-center text-xs text-[var(--studio-muted)]">
                        {models.length ? translate("appShell.noMatchingModels") : translate("appShell.noModelsInChannel")}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

export function modelFetchRank(model: string, added: Set<string>, missing: Set<string>) {
    if (missing.has(model)) return 0;
    if (added.has(model)) return 1;
    return 2;
}

/** 模型选择弹窗的触发器：展示已选模型，点击按钮打开弹窗。 */
export function ModelFieldTrigger({ config, models, multiple = false, placeholder, actionLabel, disabled, onOpen }: { config: AiConfig; models: string[]; multiple?: boolean; placeholder: string; actionLabel: string; disabled: boolean; onOpen: () => void }) {
    return (
        <div className="flex min-h-8 items-center gap-2 rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                {!models.length ? (
                    <span className="truncate text-sm text-[var(--studio-muted)]">{placeholder}</span>
                ) : multiple ? (
                    <>
                        {models.slice(0, 2).map((model) => (
                            <span key={model} className="max-w-[8.5rem] shrink-0 truncate rounded bg-[var(--studio-surface-hover)] px-1.5 py-0.5 text-xs text-[var(--studio-text)]">
                                {modelOptionLabelWithRealName(config, model)}
                            </span>
                        ))}
                        {models.length > 2 ? <span className="shrink-0 text-xs text-[var(--studio-muted)]">+{models.length - 2}</span> : null}
                    </>
                ) : (
                    <ModelOptionLabel config={config} model={models[0]} showChannel />
                )}
            </div>
            <Button size="small" disabled={disabled} onClick={onOpen}>
                {actionLabel}
            </Button>
        </div>
    );
}

/** 模型展示：图标 + 展示名，渠道后缀在关闭态展示。 */
export function ModelOptionLabel({ config, model, showChannel = false }: { config: AiConfig; model: string; showChannel?: boolean }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <ModelIcon config={config} model={model} />
            <span className="truncate">{modelOptionLabelWithRealName(config, model, showChannel)}</span>
        </span>
    );
}

/** 空的自定义模型分组配置。 */
export function emptyCustomModelGroup(): CustomModelGroupConfig {
    return {
        requestPath: "",
        requestMethod: "POST",
        requestModelName: "",
        requestTemplate: "",
        aiRequestPrompt: "",
        responseExample: "",
        resultPath: "",
        queryPath: "",
        queryMethod: "GET",
        queryRequestTemplate: "",
        aiQueryPrompt: "",
        queryResponseExample: "",
        queryResultPath: "",
    };
}

export const customRequestMethodOptions = [
    { value: "POST", label: "POST" },
    { value: "GET", label: "GET" },
];

/** 查询方法默认 GET，选项顺序与默认值保持一致。 */
export const customQueryMethodOptions = [
    { value: "GET", label: "GET" },
    { value: "POST", label: "POST" },
];

/** 自定义模型请求模板可插入的系统占位符。 */
export const customTemplatePlaceholderOptions = [
    { label: "{{prompt}}", value: "{{prompt}}" },
    { label: "{{model}}", value: "{{model}}" },
    { label: "{{references}}", value: "{{references}}" },
    { label: "{{videoReferences}}", value: "{{videoReferences}}" },
    { label: "{{videoUrl}}", value: "{{videoUrl}}" },
    { label: "{{audioReferences}}", value: "{{audioReferences}}" },
    { label: "{{size}}", value: "{{size}}" },
    { label: "{{resolution}}", value: "{{resolution}}" },
    { label: "{{seconds}}", value: "{{seconds}}" },
    { label: "{{count}}", value: "{{count}}" },
    { label: "{{taskId}}", value: "{{taskId}}" },
    { label: "{{speed}}", value: "{{speed}}" },
    { label: "{{responseFormat}}", value: "{{responseFormat}}" },
];

/** 清理自定义模型分组内全空的请求头映射，避免保存空对象造成草稿脏比对。 */
export function normalizeCustomHeadersForSave(headers: Record<string, string> | null | undefined): Record<string, string> | undefined {
    if (!headers) return undefined;
    const entries = Object.entries(headers)
        .map(([key, value]) => [key.trim(), value.trim()] as const)
        .filter(([key, value]) => key !== "" || value !== "");
    return entries.length ? Object.fromEntries(entries) : undefined;
}

export function normalizeCustomModelGroupForSave(group: CustomModelGroupConfig): CustomModelGroupConfig {
    return {
        ...group,
        requestHeaders: normalizeCustomHeadersForSave(group.requestHeaders),
        queryHeaders: normalizeCustomHeadersForSave(group.queryHeaders),
        usagePath: group.usagePath?.trim() || undefined,
    };
}

/** 自定义模型请求头键值对列表编辑器。 */
export type CustomHeaderRow = { id: string; key: string; value: string };

export function headersRecordToRows(headers: Record<string, string> | null | undefined): CustomHeaderRow[] {
    return Object.entries(headers || {}).map(([key, value]) => ({ id: nanoid(), key, value }));
}

export function serializeHeaderRows(rows: CustomHeaderRow[]): Record<string, string> | undefined {
    const entries = rows
        .map((row) => [row.key.trim(), row.value.trim()] as const)
        .filter(([key, value]) => key !== "" || value !== "");
    return entries.length ? Object.fromEntries(entries) : undefined;
}

export function CustomHeadersEditor({ label, hint, headers, onChange }: { label: string; hint: string; headers: Record<string, string> | null | undefined; onChange: (headers: Record<string, string> | undefined) => void }) {
    const translate = useTranslation();
    const externalKey = JSON.stringify(headers || null);
    const [rows, setRows] = useState<CustomHeaderRow[]>(() => headersRecordToRows(headers));
    const syncedExternalKeyRef = useRef(externalKey);

    useEffect(() => {
        if (syncedExternalKeyRef.current === externalKey) return;
        syncedExternalKeyRef.current = externalKey;
        const currentSerialized = JSON.stringify(serializeHeaderRows(rows) || null);
        if (currentSerialized !== externalKey) {
            setRows(headersRecordToRows(headers));
        }
    }, [externalKey, headers, rows]);

    const commitRows = (nextRows: CustomHeaderRow[]) => {
        setRows(nextRows);
        const serialized = serializeHeaderRows(nextRows);
        syncedExternalKeyRef.current = JSON.stringify(serialized || null);
        onChange(serialized);
    };

    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-[var(--studio-muted)]">{label}</div>
                <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => setRows((previous) => [...previous, { id: nanoid(), key: "", value: "" }])}>
                    {translate("appShell.addCustomHeader")}
                </Button>
            </div>
            {rows.length ? (
                <div className="space-y-1.5">
                    {rows.map((row) => (
                        <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-2">
                            <Input
                                value={row.key}
                                placeholder={translate("appShell.headerNamePlaceholder")}
                                onChange={(event) => commitRows(rows.map((item) => (item.id === row.id ? { ...item, key: event.target.value } : item)))}
                            />
                            <Input
                                value={row.value}
                                placeholder={translate("appShell.headerValuePlaceholder")}
                                onChange={(event) => commitRows(rows.map((item) => (item.id === row.id ? { ...item, value: event.target.value } : item)))}
                            />
                            <Button
                                size="small"
                                danger
                                type="text"
                                icon={<Trash2 className="size-3.5" />}
                                aria-label={translate("appShell.delete")}
                                onClick={() => commitRows(rows.filter((item) => item.id !== row.id))}
                            />
                        </div>
                    ))}
                </div>
            ) : null}
            <p className="text-xs text-[var(--studio-muted)]">{hint}</p>
        </div>
    );
}

/** 用同一模型的其他模式补全当前模式的空字段。 */
export function AutoFillButton({ onClick }: { onClick: () => void }) {
    const translate = useTranslation();
    return (
        <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={onClick}>
            {translate("appShell.autoFill")}
        </Button>
    );
}

/** 自定义模型单个能力/模式分组的调用配置编辑器。 */
export function CustomModelGroupEditor({ label, group, isVideo, isAudio = false, onAutoFill, onChange }: { label: string; group: CustomModelGroupConfig | undefined; isVideo: boolean; isAudio?: boolean; onAutoFill?: () => void; onChange: (group: CustomModelGroupConfig) => void }) {
    const translate = useTranslation();
    const current = { ...emptyCustomModelGroup(), ...(group || {}) };
    const update = (patch: Partial<CustomModelGroupConfig>) => onChange({ ...current, ...patch });
    const requestIsPost = current.requestMethod !== "GET";
    const queryIsPost = current.queryMethod !== "GET";
    // 统一按同步/异步开关决定是否走异步查询；同步态下保留残留查询字段但不显示或执行查询。
    const asyncEnabled = current.asyncQuery === true;
    const videoAsync = isVideo && asyncEnabled;
    const imageAsync = !isVideo && !isAudio && asyncEnabled;
    const audioAsync = isAudio && asyncEnabled;
    const audioFormat = current.audioResponseFormat === "pcm" || current.audioResponseFormat === "wav" ? current.audioResponseFormat : "mp3";
    const binaryAudio = isAudio && current.audioResultDelivery === "binary";
    const showResultPath = !(binaryAudio && !audioAsync);
    /** 放大弹窗标题带上能力/模式名称，避免多个分组同时展开时分不清正在编辑哪一项。 */
    const fieldTitle = (name: string) => `${name} · ${label}`;
    return (
        <div className="mt-3 space-y-3 rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--studio-muted)]">
                    {translate("appShell.customAPIConfiguration")}
                    {label}）
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Segmented
                        size="small"
                        value={asyncEnabled ? "async" : "sync"}
                        aria-label={translate("appShell.callMode")}
                        options={[
                            { value: "sync", label: translate("appShell.syncMode") },
                            { value: "async", label: translate("appShell.asyncMode") },
                        ]}
                        // 同步态写 undefined：服务端不落该键，写 false 会让草稿与基线永久判定为有改动
                        onChange={(value) => update({ asyncQuery: value === "async" ? true : undefined })}
                    />
                    {onAutoFill ? <AutoFillButton onClick={onAutoFill} /> : null}
                </div>
            </div>
            {videoAsync ? <p className="text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.asyncVideoQueryHint")}</p> : null}
            {imageAsync ? <p className="text-xs leading-5 text-[var(--studio-muted)]">{translate("appShell.asyncImageQueryHint")}</p> : null}
            {audioAsync ? (
                <p className="text-xs leading-5 text-[var(--studio-muted)]">
                    {translate(binaryAudio ? "appShell.asyncAudioBinaryQueryHint" : "appShell.asyncAudioQueryHint")}
                </p>
            ) : null}
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_112px]">
                <div>
                    <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.requestPath")}</div>
                    <Input value={current.requestPath} placeholder={translate("appShell.apiV1RequiredAppendedToBaseURL")} onChange={(event) => update({ requestPath: event.target.value })} />
                    <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.customEndpointPathHint")}</p>
                </div>
                <div>
                    <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.requestMethod")}</div>
                    <Select value={current.requestMethod} options={customRequestMethodOptions} className="w-full" onChange={(value: "GET" | "POST") => update({ requestMethod: value })} />
                </div>
            </div>
            <CustomHeadersEditor
                label={translate("appShell.customRequestHeaders")}
                hint={translate("appShell.customRequestHeadersHint")}
                headers={current.requestHeaders}
                onChange={(requestHeaders) => update({ requestHeaders })}
            />
            {isAudio ? (
                <div className="grid gap-3 md:grid-cols-2">
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.audioResponseFormat")}</div>
                        <Select
                            value={audioFormat}
                            options={[
                                { value: "mp3", label: "mp3" },
                                { value: "pcm", label: "pcm" },
                                { value: "wav", label: "wav" },
                            ]}
                            className="w-full!"
                            onChange={(value: "mp3" | "pcm" | "wav") => update({ audioResponseFormat: value })}
                        />
                    </div>
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.audioResultDelivery")}</div>
                        <Select
                            value={binaryAudio ? "binary" : "json"}
                            options={[
                                { value: "json", label: translate("appShell.audioResultJson") },
                                { value: "binary", label: translate("appShell.audioResultBinary") },
                            ]}
                            className="w-full!"
                            onChange={(value: "json" | "binary") => update({ audioResultDelivery: value })}
                        />
                    </div>
                </div>
            ) : null}
            <div className={`grid gap-3 ${showResultPath ? "md:grid-cols-2" : ""}`}>
                <div>
                    <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.modelRequestName")}</div>
                    <Input value={current.requestModelName} placeholder={translate("appShell.modelNameUsedByTheRequestBodyPlaceholder")} onChange={(event) => update({ requestModelName: event.target.value })} />
                </div>
                {showResultPath ? (
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate(asyncEnabled ? "appShell.resultPathTaskId" : "appShell.resultPath")}</div>
                        <Input value={current.resultPath} placeholder={translate(asyncEnabled ? "appShell.eGDataTaskId" : isVideo ? "appShell.eGDataVideoUrl" : isAudio ? "appShell.eGDataAudioUrl" : "appShell.eGDataImageUrl")} onChange={(event) => update({ resultPath: event.target.value })} />
                        {isAudio && !binaryAudio && !audioAsync ? <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.audioJsonAdaptiveHint")}</p> : null}
                    </div>
                ) : null}
            </div>
            {requestIsPost ? (
                <div className="space-y-2">
                    <div className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-2.5">
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.aIRequestPromptOptionalGeneratesRequestBody")}</div>
                        <ModelConfigTextArea
                            title={fieldTitle(translate("appShell.aiRequestPrompt"))}
                            value={current.aiRequestPrompt}
                            minRows={2}
                            maxRows={5}
                            placeholder={translate("appShell.eGBuildAComfyUIWorkflowBodyWithPrompt")}
                            onChange={(value) => update({ aiRequestPrompt: value })}
                        />
                        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.aIGeneratesRequestBodiesFromThePromptAndActual")}</p>
                    </div>
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.requestExampleJSONTemplateRequiredWithoutAIPrompt")}</div>
                        <p className="mb-1 text-xs text-[var(--studio-muted)]">
                            {translate("appShell.referenceActualParametersWithPlaceholdersEG")}
                            {"{{prompt}}"}
                            {translate("appShell.fieldsWithoutPlaceholdersAreSentAsEnteredAndMay")}
                        </p>
                        <ModelConfigTextArea
                            title={fieldTitle(translate("appShell.requestExample"))}
                            value={current.requestTemplate}
                            minRows={3}
                            maxRows={8}
                            mono
                            placeholders={isAudio ? [...customTemplatePlaceholderOptions, { label: "{{pitch}}", value: "{{pitch}}" }, { label: "{{volume}}", value: "{{volume}}" }, { label: "{{language}}", value: "{{language}}" }] : customTemplatePlaceholderOptions}
                            placeholder='{"model":"{{model}}","prompt":"{{prompt}}","image":{{references}}}'
                            onChange={(value) => update({ requestTemplate: value })}
                        />
                    </div>
                </div>
            ) : null}
            {binaryAudio && !audioAsync ? null : (
            <div>
                <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.responseExampleJSONStructure")}</div>
                <ModelConfigTextArea
                    title={fieldTitle(translate("appShell.responseExample"))}
                    value={current.responseExample}
                    minRows={2}
                    maxRows={6}
                    mono
                    placeholder='{"data":{"image":{"url":"https://..."}}}'
                    onChange={(value) => update({ responseExample: value })}
                />
            </div>
            )}
            {asyncEnabled ? (
                <>
                    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_112px]">
                        <div>
                            <div className="mb-1 text-xs text-[var(--studio-muted)]">
                                {translate("appShell.queryPathAsyncPollingSupports")}
                                {"{{taskId}}"}
                                {translate("appShell.placeholders")}
                            </div>
                            <Input value={current.queryPath} placeholder={translate("appShell.queryPathPlaceholder")} onChange={(event) => update({ queryPath: event.target.value })} />
                            <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.customEndpointPathHint")}</p>
                        </div>
                        <div>
                            <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.queryMethod")}</div>
                            <Select value={current.queryMethod} options={customQueryMethodOptions} className="w-full" onChange={(value: "GET" | "POST") => update({ queryMethod: value })} />
                        </div>
                    </div>
                    <CustomHeadersEditor
                        label={translate("appShell.customQueryHeaders")}
                        hint={translate("appShell.customQueryHeadersHint")}
                        headers={current.queryHeaders}
                        onChange={(queryHeaders) => update({ queryHeaders })}
                    />
                    {queryIsPost ? (
                        <div className="space-y-2">
                            <div className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-2.5">
                                <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.aIQueryPromptOptionalGeneratesQueryBody")}</div>
                                <ModelConfigTextArea
                                    title={fieldTitle(translate("appShell.aiQueryPrompt"))}
                                    value={current.aiQueryPrompt}
                                    minRows={2}
                                    maxRows={4}
                                    placeholder={translate("appShell.eGBuildQueryBodyFromTaskIDIncluding")}
                                    onChange={(value) => update({ aiQueryPrompt: value })}
                                />
                                <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.aIGeneratesQueryBodyUsingThisPromptAndTask")}</p>
                            </div>
                            <div>
                                <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.queryExampleJSONTemplateRequiredWithoutAIPrompt")}</div>
                                <p className="mb-1 text-xs text-[var(--studio-muted)]">
                                    {translate("appShell.use")}
                                    {"{{taskId}}"}
                                    {translate("appShell.referenceThePollingTaskIDFieldsWithoutPlaceholdersAre")}
                                </p>
                                <ModelConfigTextArea
                                    title={fieldTitle(translate("appShell.queryRequestExample"))}
                                    value={current.queryRequestTemplate}
                                    minRows={2}
                                    maxRows={6}
                                    mono
                                    placeholders={customTemplatePlaceholderOptions}
                                    placeholder='{"task_id":"{{taskId}}"}'
                                    onChange={(value) => update({ queryRequestTemplate: value })}
                                />
                            </div>
                        </div>
                    ) : null}
                    {binaryAudio ? null : (
                        <>
                            <div>
                                <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.queryResponseExampleJSON")}</div>
                                <ModelConfigTextArea
                                    title={fieldTitle(translate("appShell.queryResponseExample"))}
                                    value={current.queryResponseExample}
                                    minRows={2}
                                    maxRows={6}
                                    mono
                                    onChange={(value) => update({ queryResponseExample: value })}
                                />
                            </div>
                            <div>
                                <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.queryResultPathRequiredWithQueryPath")}</div>
                                <Input value={current.queryResultPath} placeholder={translate(isVideo ? "appShell.eGDataVideoUrl" : isAudio ? "appShell.eGDataAudioUrl" : "appShell.eGDataImageUrl")} onChange={(event) => update({ queryResultPath: event.target.value })} />
                            </div>
                        </>
                    )}
                </>
            ) : null}
            {binaryAudio ? null : (
                <>
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.resultUrlPrefix")}</div>
                        <Input
                            value={current.resultUrlPrefix ?? ""}
                            placeholder={translate("appShell.resultUrlPrefixPlaceholder")}
                            onChange={(event) => update({ resultUrlPrefix: event.target.value ? event.target.value : undefined })}
                        />
                        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.resultUrlPrefixHint")}</p>
                    </div>
                    <div>
                        <div className="mb-1 text-xs text-[var(--studio-muted)]">{translate("appShell.usagePath")}</div>
                        <Input
                            value={current.usagePath ?? ""}
                            placeholder={translate("appShell.usagePathPlaceholder")}
                            onChange={(event) => update({ usagePath: event.target.value ? event.target.value : undefined })}
                        />
                        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("appShell.usagePathHint")}</p>
                    </div>
                </>
            )}
        </div>
    );
}

export function apiFormatLabel(apiFormat: ApiCallFormat) {
    if (apiFormat === "openrouter") return "OpenRouter";
    if (apiFormat === "nana") return "NANA-API";
    if (apiFormat === "newapi") return "New API";
    if (apiFormat === "evolink") return "Evolink";
    if (apiFormat === "pixelrouter") return "Pixel Router";
    if (apiFormat === "martllm") return "MartLLM";
    if (apiFormat === "imagineart") return "ImagineArt";
    if (apiFormat === "agnes") return "Agnes";
    if (apiFormat === "gemini") return "Gemini";
    if (apiFormat === "anthropic") return "Anthropic";
    if (apiFormat === "seedance") return "Seedance";
    if (apiFormat === "minimax") return "MiniMax";
    if (apiFormat === "dashscope") return translate("appShell.dashscopeNative");
    if (apiFormat === "loopling") return "loopling";
    if (apiFormat === "custom") return translate("appShell.custom");
    return "OpenAI";
}

/** 调用格式显示名；NANA-API 额外带「官方」标记，区分官方中转站与其他兼容渠道。 */
export function apiFormatLabelNode(apiFormat: ApiCallFormat): ReactNode {
    const label = apiFormatLabel(apiFormat);
    if (apiFormat !== "nana") return label;
    return (
        <span className="inline-flex items-center gap-1.5">
            {label}
            <span className="inline-flex items-center gap-0.5 rounded-full border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-1.5 py-px text-[10px] font-medium leading-4 text-[var(--studio-primary)]">
                <CheckCircle2 className="size-2.5" />
                {translate("appShell.official")}
            </span>
        </span>
    );
}

export function formatTimestamp(value: string) {
    return new Date(value).toLocaleString(currentLanguageTag(), { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function isDefaultObjectStoragePlaceholder(storage: ObjectStorageConfig | undefined) {
    return storage?.id === "default" && storage.name === "默认对象存储" && storage.directory === "novanova-studio" && !storage.accessKey && !storage.secretKey && !storage.bucket && !storage.region && !storage.endpoint && !storage.publicBaseUrl;
}
