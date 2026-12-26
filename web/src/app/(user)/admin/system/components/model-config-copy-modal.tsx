"use client";

import { App, Button, Input, Modal, Select, Tag } from "antd";
import { Copy, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { useTranslation } from "@/features/locale/use-translation";
import { groupModelOptionsByChannel } from "@/features/settings/lib/model-picker-groups";
import { compareModelOptions, createModelCapabilityOptions, modelOptionLabelWithRealName } from "@/features/settings/stores/use-config-store";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import type { ServerModelConfig } from "@/services/api/server-channels";

import { canCopyModelConfig, copyableCustomSourceModels, planCustomConfigCopy } from "./model-config-copy";
import type { CustomGroupField, CustomModelMode } from "./model-config-copy";
import { modelConfigIdentity } from "./model-config-draft";

/** 自定义调用配置各字段的界面名称，复制与自动填充共用。 */
export function customConfigFieldLabels(translate: ReturnType<typeof useTranslation>): Record<CustomGroupField, string> {
    return {
        videoGenerationConstraints: translate("generation.videoConstraintCopy"),
        requestPath: translate("appShell.requestPath"),
        requestModelName: translate("appShell.modelRequestName"),
        requestTemplate: translate("appShell.requestTemplate"),
        aiRequestPrompt: translate("appShell.aiRequestPrompt"),
        responseExample: translate("appShell.responseExample"),
        resultPath: translate("appShell.resultPath"),
        queryPath: translate("appShell.queryPath"),
        queryRequestTemplate: translate("appShell.queryRequestTemplate"),
        aiQueryPrompt: translate("appShell.aiQueryPrompt"),
        queryResponseExample: translate("appShell.queryResponseExample"),
        queryResultPath: translate("appShell.queryResultPath"),
        resultUrlPrefix: translate("appShell.resultUrlPrefix"),
        requestHeaders: translate("appShell.requestHeaders"),
        queryHeaders: translate("appShell.queryHeaders"),
        usagePath: translate("appShell.usagePath"),
        audioResponseFormat: translate("appShell.audioResponseFormat"),
        audioResultDelivery: translate("appShell.audioResultDelivery"),
    };
}

type ModelConfigCopyModalProps = {
    scope: "full" | "custom";
    /** 当前正在编辑的目标模型。 */
    target: ServerModelConfig;
    /** 候选来源，通常是当前空间草稿里的全部模型配置。 */
    configs: ServerModelConfig[];
    config: AiConfig;
    onCancel: () => void;
    onCopy: (source: ServerModelConfig, modes: CustomModelMode[]) => void;
};

/** 完整配置和自定义调用配置共用同类型模型的搜索与选择。 */
export function ModelConfigCopyModal({ scope, target, configs, config, onCancel, onCopy }: ModelConfigCopyModalProps) {
    const translate = useTranslation();
    const { modal } = App.useApp();
    const [query, setQuery] = useState("");
    const [channelId, setChannelId] = useState("");

    const full = scope === "full";
    const sources = useMemo(() => {
        const candidates = full ? configs.filter((source) => canCopyModelConfig(target, source)) : copyableCustomSourceModels(configs, target);
        return candidates.sort((first, second) => compareModelOptions(config, `${first.channelId}::${first.modelName}`, `${second.channelId}::${second.modelName}`));
    }, [config, configs, target, full]);
    const modelLabel = (model: ServerModelConfig) => modelOptionLabelWithRealName(config, `${model.channelId}::${model.modelName}`);
    const modeOptions = useMemo(() => createModelCapabilityOptions(translate)[target.modelType], [translate.locale, target.modelType]);
    const modeLabel = (mode: CustomModelMode) => modeOptions.find((option) => option.value === mode)?.label || mode;
    const fieldLabels = customConfigFieldLabels(translate);

    // 渠道数量按全部候选统计，搜索时保留可切换的渠道。
    const channelGroups = useMemo(() => {
        const models = sources.map((item) => `${item.channelId}::${item.modelName}`);
        return groupModelOptionsByChannel(models, config, translate("settings.defaultChannel"));
    }, [sources, config, translate.locale]);
    const keyword = query.trim().toLowerCase();
    const visibleSources = useMemo(() => {
        const selected = channelId ? new Set(channelGroups.find((group) => group.channelId === channelId)?.models) : null;
        return sources.filter((item) => {
            const model = `${item.channelId}::${item.modelName}`;
            if (selected && !selected.has(model)) return false;
            return !keyword || modelOptionLabelWithRealName(config, model).toLowerCase().includes(keyword);
        });
    }, [sources, config, channelGroups, channelId, keyword]);

    /** 复制单个来源模型：有内容冲突时先确认覆盖范围。 */
    const copyFrom = (source: ServerModelConfig) => {
        if (full) {
            modal.confirm({
                zIndex: 1400,
                title: translate("appShell.copyConfigOverwriteTitle"),
                content: <div className="wrap-anywhere">{translate("appShell.copyFullConfigConfirm", { value0: modelLabel(source), value1: modelLabel(target) })}</div>,
                okText: translate("appShell.overwriteAndCopy"),
                cancelText: translate("appShell.cancel"),
                onOk: () => onCopy(source, []),
            });
            return;
        }
        const rows = planCustomConfigCopy(source, target).filter((row) => row.sourceFilledFieldCount > 0);
        if (!rows.length) {
            modal.info({ zIndex: 1400, title: translate("appShell.copyConfigNoContent"), content: translate("appShell.copyConfigNoContentHint") });
            return;
        }
        const conflicting = rows.filter((row) => row.targetFilledFieldCount > 0);
        const modes = rows.map((row) => row.mode);
        if (!conflicting.length) {
            onCopy(source, modes);
            return;
        }
        modal.confirm({
            zIndex: 1400,
            title: translate("appShell.copyConfigOverwriteTitle"),
            content: (
                <div className="space-y-2 text-sm">
                    <div>{translate("appShell.theFollowingContentWillBeOverwritten")}</div>
                    <ul className="list-disc space-y-1 pl-5">
                        {conflicting.map((row) => (
                            <li key={row.mode}>
                                <span className="font-medium">{modeLabel(row.mode)}</span>
                                <span className="text-[var(--studio-muted)]">
                                    {" · "}
                                    {row.targetFilledFields.map((field) => fieldLabels[field]).join("、")}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            ),
            okText: translate("appShell.overwriteAndCopy"),
            cancelText: translate("appShell.cancel"),
            onOk: () => onCopy(source, modes),
        });
    };

    return (
        <Modal open centered width={720} zIndex={1300} title={translate("appShell.copyModelConfigTitle")} onCancel={onCancel} footer={<Button onClick={onCancel}>{translate("appShell.cancel")}</Button>}>
            <div className="space-y-3">
                <p className="text-xs leading-5 text-[var(--studio-muted)]">
                    {translate(full ? "appShell.copyFullConfigHint" : target.modelType === "image" ? "appShell.copyImageConfigHint" : "appShell.copyVideoConfigHint")}
                </p>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                    <Select
                        aria-label={translate("appShell.allChannels")}
                        className="w-full!"
                        showSearch={{ optionFilterProp: "label" }}
                        options={[
                            { value: "", label: `${translate("appShell.allChannels")} (${sources.length})` },
                            ...channelGroups.map((group) => ({ value: group.channelId, label: `${group.channelName} (${group.models.length})` })),
                        ]}
                        value={channelId}
                        onChange={setChannelId}
                    />
                    <Input allowClear prefix={<Search className="size-4 text-[var(--studio-muted)]" />} placeholder={translate("appShell.searchSourceModel")} value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
                    {visibleSources.length ? visibleSources.map((source) => {
                        const rows = full ? [] : planCustomConfigCopy(source, target).filter((row) => row.sourceFilledFieldCount > 0);
                        return (
                            <div key={modelConfigIdentity(source)} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm font-medium wrap-anywhere">{modelLabel(source)}</div>
                                    {!full && <div className="mt-1.5 flex flex-wrap gap-1">
                                        {rows.length ? rows.map((row) => (
                                            <Tag key={row.mode} className="!m-0">
                                                {modeLabel(row.mode)}
                                                <span className="ml-1 text-[var(--studio-muted)]">{row.sourceFilledFieldCount}</span>
                                            </Tag>
                                        )) : <span className="text-xs text-[var(--studio-muted)]">{translate("appShell.copyConfigSourceEmpty")}</span>}
                                    </div>}
                                </div>
                                <Button size="small" icon={<Copy className="size-3.5" />} disabled={!full && !rows.length} onClick={() => copyFrom(source)}>
                                    {translate("appShell.copyAction")}
                                </Button>
                            </div>
                        );
                    }) : <div className="py-6 text-center text-xs text-[var(--studio-muted)]">{translate(sources.length ? "appShell.noMatchingModels" : full ? "appShell.noOtherModelsOfType" : "appShell.noCopyableSourceModels")}</div>}
                </div>
            </div>
        </Modal>
    );
}
