"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Alert,
    App,
    Button,
    Checkbox,
    Empty,
    Input,
    Modal,
    Progress,
    Select,
    Spin,
    Table,
    Tabs,
    Tag,
} from "antd";
import {
    CheckCircle2,
    FileText,
    Merge,
    RefreshCw,
    Save,
    Sparkles,
    Wand2,
} from "lucide-react";

import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { useModelConfigurationGuard } from "@/features/settings/hooks/use-model-configuration-guard";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import {
    confirmDirectImport,
    getDirectImportPreview,
    getScriptSourceImportStatus,
    quoteDirectImportAiEnrich,
    quoteDirectImportAiRecognize,
    reparseDirectImport,
    runDirectImportAiEnrich,
    runDirectImportAiRecognize,
    saveDirectImportPreview,
} from "@/services/api/script";
import { formatTextBillingRate, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { useTranslation } from "@/features/locale/use-translation";
import { getCharacterGenderGroups, getCharacterGenderLabel, normalizeCharacterGender } from "../lib/character-gender";
import { useScriptStore } from "../stores/use-script-store";
import type {
    DirectImportBlockDraft,
    DirectImportCharacterDraft,
    DirectImportEpisodeDraft,
    DirectImportLocationDraft,
    DirectImportPreview,
    DirectImportSceneDraft,
    ScriptSourceImportStatus,
} from "../types";

const POLL_INTERVAL_MS = 2500;

const BLOCK_TYPE_OPTIONS: Array<{ value: DirectImportBlockDraft["blockType"]; label: string }> = [
    { value: "action", label: "动作" },
    { value: "dialogue", label: "对白" },
    { value: "narration", label: "旁白" },
    { value: "transition", label: "转场" },
];

const IO_OPTIONS: Array<{ value: DirectImportSceneDraft["interiorExterior"]; label: string }> = [
    { value: "interior", label: "内景" },
    { value: "exterior", label: "外景" },
    { value: "mixed", label: "内外景" },
];

/** 合并重复人物/地点时用于统计出现次数。 */
function countCharacterUses(preview: DirectImportPreview, characterId: string): number {
    let count = 0;
    for (const ep of preview.episodes) {
        for (const sc of ep.scenes) {
            if (sc.characterIds.includes(characterId)) count++;
            for (const blk of sc.blocks) {
                if (blk.blockType === "dialogue" && blk.characterId === characterId) count++;
            }
        }
    }
    return count;
}

function countLocationUses(preview: DirectImportPreview, locationId: string): number {
    let count = 0;
    for (const ep of preview.episodes) {
        for (const sc of ep.scenes) {
            if (sc.locationId === locationId) count++;
        }
    }
    return count;
}

function formatCostEstimate(minCredits?: number | string | null, maxCredits?: number | string | null): string {
    if (minCredits == null && maxCredits == null) return "按实际 Token 计费";
    const minText = String(minCredits ?? 0);
    const maxText = String(maxCredits ?? minCredits ?? 0);
    return minText === maxText ? `${minText} 积分` : `${minText} ~ ${maxText} 积分`;
}

/** 剧本免改编直导预览、校对、AI 行级标注与确认入库工作区。 */
export function ScriptDirectImportPanel({
    onOpenEpisodes,
    onOpenSource,
    onOpenComicDrama,
}: {
    onOpenEpisodes: () => void;
    onOpenSource: () => void;
    onOpenComicDrama: () => void;
}) {
    const { message, modal } = App.useApp();
    const translate = useTranslation();
    const project = useScriptStore((state) => state.project);
    const assistantModel = useScriptStore((state) => state.assistantModel);
    const reloadProject = useScriptStore((state) => state.reloadProject);
    const config = useEffectiveConfig();
    const ensureModelConfiguration = useModelConfigurationGuard();

    const projectId = project?.id || "";
    const activeModel = assistantModel || config.textModel;

    const [sourceStatus, setSourceStatus] = useState<ScriptSourceImportStatus | null>(null);
    const [preview, setPreview] = useState<DirectImportPreview | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [errorText, setErrorText] = useState("");
    const [activeTab, setActiveTab] = useState("episodes");
    const [selectedEpisodeId, setSelectedEpisodeId] = useState("");
    const [checkedEpisodeIds, setCheckedEpisodeIds] = useState<string[]>([]);

    // 人物/地点去重合并勾选
    const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
    const [primaryCharId, setPrimaryCharId] = useState("");
    const [selectedLocIds, setSelectedLocIds] = useState<string[]>([]);
    const [primaryLocId, setPrimaryLocId] = useState("");

    const statusRef = useRef<ScriptSourceImportStatus | null>(null);

    const loadPreview = useCallback(async () => {
        if (!projectId) return;
        const data = await getDirectImportPreview(projectId);
        setPreview(data);
        setDirty(false);
        setErrorText("");
        setSelectedEpisodeId((current) =>
            data.episodes.some((ep) => ep.id === current) ? current : (data.episodes[0]?.id || ""),
        );
    }, [projectId]);

    const loadStatusAndPreview = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        try {
            const st = await getScriptSourceImportStatus(projectId);
            statusRef.current = st;
            setSourceStatus(st);
            if (st.status === "completed") {
                await loadPreview();
            }
        } catch (error) {
            setErrorText(error instanceof Error ? error.message : "加载直导预览失败，请稍后重试");
        } finally {
            setLoading(false);
        }
    }, [loadPreview, projectId]);

    useEffect(() => {
        void loadStatusAndPreview();
    }, [loadStatusAndPreview]);

    // 原文解析进行中时轮询，完成后自动拉取直导预览
    useEffect(() => {
        if (!projectId) return;
        const timer = window.setInterval(() => {
            const current = statusRef.current;
            if (!current || current.status === "completed" || current.status === "failed") return;
            void getScriptSourceImportStatus(projectId).then(async (next) => {
                statusRef.current = next;
                setSourceStatus(next);
                if (next.status === "completed") {
                    await loadPreview();
                }
            }).catch(() => undefined);
        }, POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [loadPreview, projectId]);

    const selectedEpisode = useMemo(
        () => preview?.episodes.find((ep) => ep.id === selectedEpisodeId) || null,
        [preview, selectedEpisodeId],
    );

    const abnormalEpisodeIds = useMemo(
        () => preview?.episodes.filter((ep) => ep.needsAiReview).map((ep) => ep.id) || [],
        [preview],
    );

    const charOptions = useMemo(
        () => (preview?.characters || []).map((c) => ({ value: c.id, label: c.name })),
        [preview?.characters],
    );

    const locOptions = useMemo(
        () => (preview?.locations || []).map((l) => ({ value: l.id, label: l.name })),
        [preview?.locations],
    );

    const updatePreview = (updater: (draft: DirectImportPreview) => DirectImportPreview) => {
        setPreview((current) => (current ? updater(current) : current));
        setDirty(true);
    };

    const updateEpisode = (episodeId: string, updater: (ep: DirectImportEpisodeDraft) => DirectImportEpisodeDraft) => {
        updatePreview((current) => ({
            ...current,
            episodes: current.episodes.map((ep) => (ep.id === episodeId ? updater(ep) : ep)),
        }));
    };

    const updateScene = (
        episodeId: string,
        sceneId: string,
        updater: (sc: DirectImportSceneDraft) => DirectImportSceneDraft,
    ) => {
        updateEpisode(episodeId, (ep) => ({
            ...ep,
            scenes: ep.scenes.map((sc) => (sc.id === sceneId ? updater(sc) : sc)),
        }));
    };

    const updateBlock = (
        episodeId: string,
        sceneId: string,
        blockId: string,
        updater: (blk: DirectImportBlockDraft) => DirectImportBlockDraft,
    ) => {
        updateScene(episodeId, sceneId, (sc) => ({
            ...sc,
            blocks: sc.blocks.map((blk) => (blk.id === blockId ? updater(blk) : blk)),
        }));
    };

    const saveEdits = async (quiet = false): Promise<DirectImportPreview | null> => {
        if (!preview) return null;
        setBusy(true);
        try {
            const saved = await saveDirectImportPreview(projectId, preview.revision, preview);
            setPreview(saved);
            setDirty(false);
            if (!quiet) message.success("已保存直导预览校对");
            return saved;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存校对失败，请刷新后重试");
            return null;
        } finally {
            setBusy(false);
        }
    };

    const handleReparse = () => {
        if (!preview) return;
        modal.confirm({
            title: "重新运行免费规则解析？",
            content: "将基于原始剧本正文重新切分分集、场次和正文块，当前预览中的人工校对和 AI 标注会被覆盖。",
            okText: "确认重解析",
            cancelText: "取消",
            onOk: async () => {
                setBusy(true);
                try {
                    const next = await reparseDirectImport(projectId, preview.revision);
                    setPreview(next);
                    setDirty(false);
                    setCheckedEpisodeIds([]);
                    setSelectedEpisodeId(next.episodes[0]?.id || "");
                    message.success("已重新完成免费规则解析");
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "重新解析失败");
                } finally {
                    setBusy(false);
                }
            },
        });
    };

    const triggerAiRecognize = async (episodeIds: string[]) => {
        if (!preview) return;
        if (!episodeIds.length) {
            message.warning("请先勾选需要 AI 识别的分集");
            return;
        }
        if (!ensureModelConfiguration("text", activeModel)) return;
        let current = preview;
        if (dirty) {
            const saved = await saveEdits(true);
            if (!saved) return;
            current = saved;
        }
        setBusy(true);
        try {
            const quote = await quoteDirectImportAiRecognize({
                projectId,
                expectedRevision: current.revision,
                episodeIds,
                model: activeModel,
            });
            const rate = formatTextBillingRate(
                quote.billingConfiguration ?? resolveModelTextBillingConfiguration(config.modelCosts, activeModel),
            );
            modal.confirm({
                title: `AI 智能识别（${quote.episodeCount} 集 · 共 ${quote.lineCount} 行）`,
                content: (
                    <div className="mt-2 space-y-2 text-sm text-[var(--studio-text)]">
                        <p>模型仅返回批内行号范围与结构标签（分集 / 场次 / 动作 / 对白 / 旁白 / 转场 / 说话人），服务端直接从原稿逐字切片回填，<strong>100% 保留原文、绝不改编</strong>。</p>
                        <p className="text-xs text-[var(--studio-muted)]">模型：{quote.model} · 费率：{rate}</p>
                        <p className="text-xs text-[var(--studio-muted)]">预估消耗：{formatCostEstimate(quote.costEstimate?.estimatedMinCredits, quote.costEstimate?.estimatedMaxCredits)}</p>
                    </div>
                ),
                okText: "确认并开始识别",
                cancelText: "取消",
                onOk: async () => {
                    setBusy(true);
                    try {
                        const result = await runDirectImportAiRecognize({
                            projectId,
                            expectedRevision: quote.revision,
                            episodeIds,
                            model: quote.model || activeModel,
                        });
                        setPreview(result.preview);
                        setDirty(false);
                        setCheckedEpisodeIds([]);
                        void refreshCreditWallets().catch(() => undefined);
                        message.success(`已完成 ${result.updatedEpisodes} 集 AI 行级结构识别`);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "AI 智能识别失败");
                    } finally {
                        setBusy(false);
                    }
                },
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 识别报价失败");
        } finally {
            setBusy(false);
        }
    };

    const triggerAiEnrich = async () => {
        if (!preview) return;
        if (!ensureModelConfiguration("text", activeModel)) return;
        let current = preview;
        if (dirty) {
            const saved = await saveEdits(true);
            if (!saved) return;
            current = saved;
        }
        setBusy(true);
        try {
            const quote = await quoteDirectImportAiEnrich({
                projectId,
                expectedRevision: current.revision,
                model: activeModel,
            });
            const rate = formatTextBillingRate(
                quote.billingConfiguration ?? resolveModelTextBillingConfiguration(config.modelCosts, activeModel),
            );
            modal.confirm({
                title: "AI 补全设定与梗概（不改动正文）",
                content: (
                    <div className="mt-2 space-y-2 text-sm text-[var(--studio-text)]">
                        <p>将基于已解析的剧本内容，补全概览梗概、{quote.characterCount} 位人物设定、{quote.locationCount} 个地点描述及 {quote.episodeCount} 集摘要，<strong>不会修改任何场次或正文块</strong>。</p>
                        <p className="text-xs text-[var(--studio-muted)]">模型：{quote.model} · 费率：{rate}</p>
                        <p className="text-xs text-[var(--studio-muted)]">预估消耗：{formatCostEstimate(quote.costEstimate?.estimatedMinCredits, quote.costEstimate?.estimatedMaxCredits)}</p>
                    </div>
                ),
                okText: "确认补全",
                cancelText: "取消",
                onOk: async () => {
                    setBusy(true);
                    try {
                        const result = await runDirectImportAiEnrich({
                            projectId,
                            expectedRevision: quote.revision,
                            model: quote.model || activeModel,
                        });
                        setPreview(result.preview);
                        setDirty(false);
                        void refreshCreditWallets().catch(() => undefined);
                        message.success("已补全概览、人物、地点与分集摘要");
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "AI 补全设定失败");
                    } finally {
                        setBusy(false);
                    }
                },
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 补全报价失败");
        } finally {
            setBusy(false);
        }
    };

    const handleConfirmImport = async () => {
        if (!preview) return;
        let current = preview;
        if (dirty) {
            const saved = await saveEdits(true);
            if (!saved) return;
            current = saved;
        }
        const alreadyConfirmed = current.status === "confirmed";
        modal.confirm({
            title: alreadyConfirmed ? "确认重新写入正式剧本？" : "确认导入到正式剧本？",
            content: (
                <div className="mt-2 space-y-2 text-sm text-[var(--studio-text)]">
                    <p>将事务性写入 {current.stats.episodeCount} 集、{current.stats.sceneCount} 场、{current.stats.blockCount} 段正文，以及 {current.stats.characterCount} 位人物、{current.stats.locationCount} 个地点（正文块来源标记为 original）。</p>
                    {alreadyConfirmed ? (
                        <p className="text-xs text-[var(--studio-warning)]">写入前会自动保存检查点版本「重新直导前」；若已进入漫剧创作，下游内容会标记为「需要更新」。</p>
                    ) : null}
                </div>
            ),
            okText: "确认导入",
            cancelText: "再核对一下",
            onOk: async () => {
                setBusy(true);
                try {
                    const result = await confirmDirectImport(projectId, current.revision);
                    await reloadProject();
                    await loadPreview();
                    message.success(
                        `已写入正式剧本：${result.episodeCount} 集 / ${result.sceneCount} 场 / ${result.blockCount} 段`,
                    );
                } catch (error) {
                    message.error(error instanceof Error ? error.message : "确认导入失败");
                } finally {
                    setBusy(false);
                }
            },
        });
    };

    const mergeCharacters = () => {
        if (!preview || selectedCharIds.length < 2) {
            message.warning("请先勾选至少 2 个需要合并的人物");
            return;
        }
        const targetId = selectedCharIds.includes(primaryCharId) ? primaryCharId : selectedCharIds[0];
        const target = preview.characters.find((c) => c.id === targetId);
        if (!target) return;
        const dropIds = new Set(selectedCharIds.filter((id) => id !== targetId));
        const inheritedGender = normalizeCharacterGender(target.gender)
            || preview.characters
                .filter((c) => dropIds.has(c.id))
                .map((c) => normalizeCharacterGender(c.gender))
                .find(Boolean)
            || "";
        updatePreview((current) => ({
            ...current,
            characters: current.characters
                .filter((c) => !dropIds.has(c.id))
                .map((c) => (c.id === targetId && !normalizeCharacterGender(c.gender) && inheritedGender ? { ...c, gender: inheritedGender } : c)),
            episodes: current.episodes.map((ep) => ({
                ...ep,
                scenes: ep.scenes.map((sc) => {
                    const mappedCharIds = Array.from(
                        new Set(sc.characterIds.map((id) => (dropIds.has(id) ? targetId : id))),
                    );
                    const blocks = sc.blocks.map((blk) =>
                        blk.blockType === "dialogue" && dropIds.has(blk.characterId)
                            ? { ...blk, characterId: targetId, characterName: target.name }
                            : blk,
                    );
                    return { ...sc, characterIds: mappedCharIds, blocks };
                }),
            })),
        }));
        setSelectedCharIds([]);
        setPrimaryCharId("");
        message.success(`已合并为「${target.name}」，请点击「保存校对」持久化`);
    };

    const mergeLocations = () => {
        if (!preview || selectedLocIds.length < 2) {
            message.warning("请先勾选至少 2 个需要合并的地点");
            return;
        }
        const targetId = selectedLocIds.includes(primaryLocId) ? primaryLocId : selectedLocIds[0];
        const target = preview.locations.find((l) => l.id === targetId);
        if (!target) return;
        const dropIds = new Set(selectedLocIds.filter((id) => id !== targetId));
        updatePreview((current) => ({
            ...current,
            locations: current.locations.filter((l) => !dropIds.has(l.id)),
            episodes: current.episodes.map((ep) => ({
                ...ep,
                scenes: ep.scenes.map((sc) =>
                    dropIds.has(sc.locationId)
                        ? { ...sc, locationId: targetId, locationName: target.name }
                        : sc,
                ),
            })),
        }));
        setSelectedLocIds([]);
        setPrimaryLocId("");
        message.success(`已合并为「${target.name}」，请点击「保存校对」持久化`);
    };

    if (loading) {
        return (
            <section className="flex min-h-0 flex-1 items-center justify-center p-6">
                <Spin />
                <span className="ml-3 text-sm text-[var(--studio-muted)]">正在加载直导预览…</span>
            </section>
        );
    }

    if (sourceStatus && (sourceStatus.status === "queued" || sourceStatus.status === "running")) {
        return (
            <section className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
                <Spin />
                <p className="text-sm text-[var(--studio-text)]">正在读取原稿并执行免费规则解析，请稍候…</p>
                <p className="text-xs text-[var(--studio-faint)]">文件：{sourceStatus.fileName}</p>
            </section>
        );
    }

    if (sourceStatus?.status === "failed") {
        return (
            <section className="min-h-0 flex-1 p-6">
                <Alert
                    type="error"
                    showIcon
                    title="原稿解析失败"
                    description={sourceStatus.errorMessage || "请前往「原文」页切换编码或重新解析。"}
                    action={<Button size="small" onClick={onOpenSource}>前往原文页</Button>}
                />
            </section>
        );
    }

    if (errorText && !preview) {
        return (
            <section className="flex min-h-0 flex-1 items-center justify-center p-6">
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={errorText}>
                    <Button onClick={() => void loadStatusAndPreview()}>重试</Button>
                </Empty>
            </section>
        );
    }

    if (!preview) return null;

    const charColumns = [
        {
            title: "人物名称",
            dataIndex: "name",
            key: "name",
            render: (_: string, record: DirectImportCharacterDraft) => (
                <Input
                    size="small"
                    value={record.name}
                    maxLength={120}
                    onChange={(event) => {
                        const nextName = event.target.value;
                        updatePreview((current) => ({
                            ...current,
                            characters: current.characters.map((c) =>
                                c.id === record.id ? { ...c, name: nextName } : c,
                            ),
                            episodes: current.episodes.map((ep) => ({
                                ...ep,
                                scenes: ep.scenes.map((sc) => ({
                                    ...sc,
                                    blocks: sc.blocks.map((blk) =>
                                        blk.characterId === record.id ? { ...blk, characterName: nextName } : blk,
                                    ),
                                })),
                            })),
                        }));
                    }}
                />
            ),
        },
        {
            title: "出现次数",
            key: "count",
            width: 90,
            render: (_: unknown, record: DirectImportCharacterDraft) => (
                <span className="text-xs text-[var(--studio-muted)]">{countCharacterUses(preview, record.id)}</span>
            ),
        },
        {
            title: "性别 / 性别特征",
            key: "gender",
            width: 156,
            render: (_: unknown, record: DirectImportCharacterDraft) => (
                <Select
                    size="small"
                    className="w-full!"
                    placeholder="未设性别"
                    status={!normalizeCharacterGender(record.gender) ? "warning" : undefined}
                    value={normalizeCharacterGender(record.gender) || undefined}
                    popupMatchSelectWidth={260}
                    options={getCharacterGenderGroups(translate).map((g) => ({
                        label: g.label,
                        options: g.options.map((opt) => ({ value: opt.value, label: opt.shortLabel, shortLabel: opt.shortLabel, hint: opt.hint })),
                    }))}
                    optionRender={(option) => {
                        const data = option.data as { shortLabel?: string; hint?: string; label?: string };
                        return (
                            <div className="py-0.5">
                                <div className="text-xs text-[var(--studio-ink)]">{data.shortLabel ?? data.label}</div>
                                {data.hint ? <div className="text-[11px] text-[var(--studio-muted)]">{data.hint}</div> : null}
                            </div>
                        );
                    }}
                    labelRender={(props) => getCharacterGenderLabel(String(props.value ?? ""), translate) || String(props.label ?? "")}
                    onChange={(val) =>
                        updatePreview((cur) => ({
                            ...cur,
                            characters: cur.characters.map((c) =>
                                c.id === record.id ? { ...c, gender: val } : c,
                            ),
                        }))
                    }
                />
            ),
        },
        {
            title: "身份 / 年龄 / 简介",
            key: "bio",
            render: (_: unknown, record: DirectImportCharacterDraft) => (
                <div className="flex flex-col gap-1">
                    <div className="flex gap-2">
                        <Input
                            size="small"
                            placeholder="身份"
                            value={record.identity}
                            onChange={(e) =>
                                updatePreview((cur) => ({
                                    ...cur,
                                    characters: cur.characters.map((c) =>
                                        c.id === record.id ? { ...c, identity: e.target.value } : c,
                                    ),
                                }))
                            }
                        />
                        <Input
                            size="small"
                            placeholder="年龄"
                            className="max-w-28"
                            value={record.age}
                            onChange={(e) =>
                                updatePreview((cur) => ({
                                    ...cur,
                                    characters: cur.characters.map((c) =>
                                        c.id === record.id ? { ...c, age: e.target.value } : c,
                                    ),
                                }))
                            }
                        />
                    </div>
                    <Input
                        size="small"
                        placeholder="原稿小传或 AI 补全的背景设定"
                        value={record.backgroundStory}
                        onChange={(e) =>
                            updatePreview((cur) => ({
                                ...cur,
                                characters: cur.characters.map((c) =>
                                    c.id === record.id ? { ...c, backgroundStory: e.target.value } : c,
                                ),
                            }))
                        }
                    />
                </div>
            ),
        },
    ];

    const locColumns = [
        {
            title: "地点名称",
            dataIndex: "name",
            key: "name",
            render: (_: string, record: DirectImportLocationDraft) => (
                <Input
                    size="small"
                    value={record.name}
                    maxLength={160}
                    onChange={(event) => {
                        const nextName = event.target.value;
                        updatePreview((current) => ({
                            ...current,
                            locations: current.locations.map((l) =>
                                l.id === record.id ? { ...l, name: nextName } : l,
                            ),
                            episodes: current.episodes.map((ep) => ({
                                ...ep,
                                scenes: ep.scenes.map((sc) =>
                                    sc.locationId === record.id ? { ...sc, locationName: nextName } : sc,
                                ),
                            })),
                        }));
                    }}
                />
            ),
        },
        {
            title: "场次数",
            key: "count",
            width: 80,
            render: (_: unknown, record: DirectImportLocationDraft) => (
                <span className="text-xs text-[var(--studio-muted)]">{countLocationUses(preview, record.id)}</span>
            ),
        },
        {
            title: "常见时间 / 氛围",
            key: "meta",
            render: (_: unknown, record: DirectImportLocationDraft) => (
                <div className="flex gap-2">
                    <Input
                        size="small"
                        placeholder="常见时间"
                        className="max-w-32"
                        value={record.defaultTime}
                        onChange={(e) =>
                            updatePreview((cur) => ({
                                ...cur,
                                locations: cur.locations.map((l) =>
                                    l.id === record.id ? { ...l, defaultTime: e.target.value } : l,
                                ),
                            }))
                        }
                    />
                    <Input
                        size="small"
                        placeholder="氛围描述"
                        value={record.atmosphere}
                        onChange={(e) =>
                            updatePreview((cur) => ({
                                ...cur,
                                locations: cur.locations.map((l) =>
                                    l.id === record.id ? { ...l, atmosphere: e.target.value } : l,
                                ),
                            }))
                        }
                    />
                </div>
            ),
        },
    ];

    return (
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--studio-bg)]">
            {/* 顶部状态与主操作栏 */}
            <header className="flex flex-wrap items-center gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-4 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <FileText className="size-4 text-[var(--studio-primary)]" aria-hidden="true" />
                        <span className="truncate text-sm font-semibold text-[var(--studio-ink)]">{preview.fileName}</span>
                        <Tag color={preview.status === "confirmed" ? "green" : "blue"}>
                            {preview.status === "confirmed" ? "已写入正式剧本" : "待核对"}
                        </Tag>
                        {dirty ? <Tag color="gold">有未保存校对</Tag> : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--studio-faint)]">
                        <span>{preview.stats.episodeCount} 集</span>
                        <span>{preview.stats.sceneCount} 场</span>
                        <span>{preview.stats.blockCount} 段正文</span>
                        <span>{preview.stats.characterCount} 人物</span>
                        <span>{preview.stats.locationCount} 地点</span>
                        <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                            <span className="shrink-0 whitespace-nowrap">覆盖率</span>
                            <Progress
                                percent={Math.round(preview.stats.coverageRate)}
                                size="small"
                                className="mb-0! w-24! shrink-0"
                                strokeColor="var(--studio-primary)"
                            />
                        </span>
                        {preview.stats.reviewLines > 0 ? (
                            <span className="text-[var(--studio-warning)]">待核对 {preview.stats.reviewLines} 段</span>
                        ) : null}
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button size="small" icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={handleReparse}>
                        重新规则解析
                    </Button>
                    <Button
                        size="small"
                        icon={<Wand2 className="size-3.5" />}
                        loading={busy}
                        onClick={() => void triggerAiEnrich()}
                    >
                        AI 补全设定
                    </Button>
                    <Button
                        size="small"
                        icon={<Sparkles className="size-3.5" />}
                        loading={busy}
                        disabled={!checkedEpisodeIds.length}
                        onClick={() => void triggerAiRecognize(checkedEpisodeIds)}
                    >
                        AI 识别（{checkedEpisodeIds.length}）
                    </Button>
                    <Button
                        size="small"
                        icon={<Save className="size-3.5" />}
                        disabled={!dirty || busy}
                        loading={busy}
                        onClick={() => void saveEdits(false)}
                    >
                        保存校对
                    </Button>
                    <Button
                        size="small"
                        type="primary"
                        icon={<CheckCircle2 className="size-3.5" />}
                        loading={busy}
                        onClick={() => void handleConfirmImport()}
                    >
                        {preview.status === "confirmed" ? "重新写入正式剧本" : "确认导入到正式剧本"}
                    </Button>
                </div>
            </header>

            {/* 提示条 */}
            {preview.status === "confirmed" ? (
                <Alert
                    banner
                    type="success"
                    showIcon
                    title="已写入正式剧本（所有正文块标记为 original，未做改编）。"
                    action={
                        <div className="flex gap-2">
                            <Button size="small" onClick={onOpenEpisodes}>查看分集剧本</Button>
                            <Button size="small" type="primary" onClick={onOpenComicDrama}>进入漫剧创作</Button>
                        </div>
                    }
                />
            ) : preview.warning ? (
                <Alert
                    banner
                    type="warning"
                    showIcon
                    title={preview.warning}
                    action={
                        abnormalEpisodeIds.length ? (
                            <Button
                                size="small"
                                onClick={() => setCheckedEpisodeIds(abnormalEpisodeIds)}
                            >
                                勾选全部异常集（{abnormalEpisodeIds.length}）
                            </Button>
                        ) : undefined
                    }
                />
            ) : null}

            {/* 主体：左分集列表 + 右多标签校对区 */}
            <div className="grid min-h-0 flex-1 lg:grid-cols-[260px_minmax(0,1fr)]">
                <aside className="flex min-h-0 flex-col border-r border-[var(--studio-line)] bg-[var(--studio-panel-solid)]">
                    <div className="flex items-center justify-between border-b border-[var(--studio-line)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                        <span>分集目录（{preview.episodes.length}）</span>
                        <div className="flex gap-2">
                            {abnormalEpisodeIds.length ? (
                                <button
                                    type="button"
                                    className="text-xs! text-[var(--studio-primary)]! hover:underline"
                                    onClick={() => setCheckedEpisodeIds(abnormalEpisodeIds)}
                                >
                                    选异常
                                </button>
                            ) : null}
                            {checkedEpisodeIds.length ? (
                                <button
                                    type="button"
                                    className="text-xs! text-[var(--studio-muted)]! hover:underline"
                                    onClick={() => setCheckedEpisodeIds([])}
                                >
                                    清空
                                </button>
                            ) : null}
                        </div>
                    </div>
                    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
                        {preview.episodes.map((ep) => {
                            const active = ep.id === selectedEpisodeId;
                            const checked = checkedEpisodeIds.includes(ep.id);
                            return (
                                <div
                                    key={ep.id}
                                    className={`flex items-center gap-2 rounded-lg px-2 py-2 transition-colors ${
                                        active
                                            ? "bg-[var(--studio-primary-soft)]"
                                            : "hover:bg-[var(--studio-surface-hover)]"
                                    }`}
                                >
                                    <Checkbox
                                        checked={checked}
                                        onChange={(e) =>
                                            setCheckedEpisodeIds((cur) =>
                                                e.target.checked
                                                    ? [...cur, ep.id]
                                                    : cur.filter((id) => id !== ep.id),
                                            )
                                        }
                                    />
                                    <button
                                        type="button"
                                        className="min-w-0 flex-1 text-left"
                                        onClick={() => {
                                            setSelectedEpisodeId(ep.id);
                                            setActiveTab("episodes");
                                        }}
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <span className="truncate text-sm! font-medium text-[var(--studio-ink)]!">
                                                第{ep.episodeNumber}集 {ep.title !== `第${ep.episodeNumber}集` ? ep.title : ""}
                                            </span>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-[var(--studio-faint)]">
                                            <span>{ep.sceneCount}场 · {ep.blockCount}段</span>
                                            {ep.sourceMethod === "ai" ? (
                                                <Tag color="purple" className="mr-0 text-[10px]! leading-4!">AI</Tag>
                                            ) : null}
                                            {ep.needsAiReview ? (
                                                <Tag color="gold" className="mr-0 text-[10px]! leading-4!">建议核对</Tag>
                                            ) : null}
                                        </div>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </aside>

                <div className="flex min-h-0 flex-col overflow-hidden">
                    <Tabs
                        activeKey={activeTab}
                        onChange={setActiveTab}
                        className="flex min-h-0 flex-1 flex-col px-4 pt-2 sm:px-6 [&_.ant-tabs-content-holder]:min-h-0 [&_.ant-tabs-content-holder]:flex-1 [&_.ant-tabs-content-holder]:overflow-y-auto [&_.ant-tabs-content]:pb-6"
                        items={[
                            {
                                key: "episodes",
                                label: "分集正文预览",
                                children: selectedEpisode ? (
                                    <div className="space-y-4">
                                        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4">
                                            <label className="block min-w-52 flex-1 text-xs text-[var(--studio-muted)]">
                                                第{selectedEpisode.episodeNumber}集标题
                                                <Input
                                                    className="mt-1"
                                                    value={selectedEpisode.title}
                                                    maxLength={160}
                                                    onChange={(e) =>
                                                        updateEpisode(selectedEpisode.id, (ep) => ({ ...ep, title: e.target.value }))
                                                    }
                                                />
                                            </label>
                                            <Button
                                                size="small"
                                                icon={<Sparkles className="size-3.5" />}
                                                loading={busy}
                                                onClick={() => void triggerAiRecognize([selectedEpisode.id])}
                                            >
                                                本集 AI 智能识别
                                            </Button>
                                            <label className="block w-full text-xs text-[var(--studio-muted)]">
                                                本集摘要（可选，或点顶部「AI 补全设定」）
                                                <Input.TextArea
                                                    className="mt-1"
                                                    rows={2}
                                                    value={selectedEpisode.summary}
                                                    onChange={(e) =>
                                                        updateEpisode(selectedEpisode.id, (ep) => ({ ...ep, summary: e.target.value }))
                                                    }
                                                />
                                            </label>
                                        </div>

                                        {selectedEpisode.scenes.map((sc, scIdx) => (
                                            <div
                                                key={sc.id}
                                                className="space-y-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4"
                                            >
                                                <div className="grid gap-3 md:grid-cols-4">
                                                    <label className="block text-xs text-[var(--studio-muted)]">
                                                        场次 {scIdx + 1} 标题
                                                        <Input
                                                            className="mt-1"
                                                            size="small"
                                                            value={sc.title}
                                                            onChange={(e) =>
                                                                updateScene(selectedEpisode.id, sc.id, (cur) => ({
                                                                    ...cur,
                                                                    title: e.target.value,
                                                                }))
                                                            }
                                                        />
                                                    </label>
                                                    <label className="block text-xs text-[var(--studio-muted)]">
                                                        地点
                                                        <Select
                                                            className="mt-1 w-full!"
                                                            size="small"
                                                            allowClear
                                                            placeholder="未指定地点"
                                                            options={locOptions}
                                                            value={sc.locationId || undefined}
                                                            onChange={(val) => {
                                                                const loc = preview.locations.find((l) => l.id === val);
                                                                updateScene(selectedEpisode.id, sc.id, (cur) => ({
                                                                    ...cur,
                                                                    locationId: val || "",
                                                                    locationName: loc?.name || "",
                                                                }));
                                                            }}
                                                        />
                                                    </label>
                                                    <label className="block text-xs text-[var(--studio-muted)]">
                                                        内外景
                                                        <Select
                                                            className="mt-1 w-full!"
                                                            size="small"
                                                            options={IO_OPTIONS}
                                                            value={sc.interiorExterior}
                                                            onChange={(val) =>
                                                                updateScene(selectedEpisode.id, sc.id, (cur) => ({
                                                                    ...cur,
                                                                    interiorExterior: val,
                                                                }))
                                                            }
                                                        />
                                                    </label>
                                                    <label className="block text-xs text-[var(--studio-muted)]">
                                                        时间
                                                        <Input
                                                            className="mt-1"
                                                            size="small"
                                                            placeholder="如：日 / 夜 / 黄昏"
                                                            value={sc.timeDescription}
                                                            onChange={(e) =>
                                                                updateScene(selectedEpisode.id, sc.id, (cur) => ({
                                                                    ...cur,
                                                                    timeDescription: e.target.value,
                                                                }))
                                                            }
                                                        />
                                                    </label>
                                                </div>

                                                <label className="block text-xs text-[var(--studio-muted)]">
                                                    出场人物
                                                    <Select
                                                        mode="multiple"
                                                        size="small"
                                                        className="mt-1 w-full!"
                                                        placeholder="选择本场出场人物"
                                                        options={charOptions}
                                                        value={sc.characterIds}
                                                        onChange={(ids) =>
                                                            updateScene(selectedEpisode.id, sc.id, (cur) => ({
                                                                ...cur,
                                                                characterIds: ids,
                                                            }))
                                                        }
                                                    />
                                                </label>

                                                <div className="space-y-2 border-t border-[var(--studio-line)] pt-3">
                                                    {sc.blocks.map((blk) => (
                                                        <div
                                                            key={blk.id}
                                                            className={`flex flex-wrap items-start gap-2 rounded-lg border p-2 ${
                                                                blk.needsReview
                                                                    ? "border-[var(--studio-warning)] bg-[var(--studio-primary-soft)]"
                                                                    : "border-[var(--studio-line)]"
                                                            }`}
                                                        >
                                                            <span className="w-12 shrink-0 pt-1 text-right text-[11px] text-[var(--studio-faint)]">
                                                                L{blk.startLine}
                                                            </span>
                                                            <Select
                                                                size="small"
                                                                className="w-24!"
                                                                options={BLOCK_TYPE_OPTIONS}
                                                                value={blk.blockType}
                                                                onChange={(nextType) =>
                                                                    updateBlock(selectedEpisode.id, sc.id, blk.id, (cur) => ({
                                                                        ...cur,
                                                                        blockType: nextType,
                                                                        characterId: nextType === "dialogue" ? cur.characterId : "",
                                                                        characterName: nextType === "dialogue" ? cur.characterName : "",
                                                                        needsReview: false,
                                                                        sourceMethod: "manual",
                                                                    }))
                                                                }
                                                            />
                                                            {blk.blockType === "dialogue" ? (
                                                                <Select
                                                                    size="small"
                                                                    allowClear
                                                                    placeholder="说话人"
                                                                    className="w-32!"
                                                                    options={charOptions}
                                                                    value={blk.characterId || undefined}
                                                                    onChange={(cid) => {
                                                                        const ch = preview.characters.find((c) => c.id === cid);
                                                                        updateBlock(selectedEpisode.id, sc.id, blk.id, (cur) => ({
                                                                            ...cur,
                                                                            characterId: cid || "",
                                                                            characterName: ch?.name || "",
                                                                            needsReview: false,
                                                                            sourceMethod: "manual",
                                                                        }));
                                                                    }}
                                                                />
                                                            ) : null}
                                                            <Input.TextArea
                                                                autoSize={{ minRows: 1, maxRows: 6 }}
                                                                className="min-w-52 flex-1"
                                                                value={blk.content}
                                                                onChange={(e) =>
                                                                    updateBlock(selectedEpisode.id, sc.id, blk.id, (cur) => ({
                                                                        ...cur,
                                                                        content: e.target.value,
                                                                        needsReview: false,
                                                                        sourceMethod: "manual",
                                                                    }))
                                                                }
                                                            />
                                                            {blk.needsReview ? <Tag color="gold" className="mr-0">待核对</Tag> : null}
                                                            {blk.sourceMethod === "ai" ? <Tag color="purple" className="mr-0">AI</Tag> : null}
                                                        </div>
                                                    ))}
                                                    {!sc.blocks.length ? (
                                                        <p className="text-xs text-[var(--studio-faint)]">本场暂无正文块</p>
                                                    ) : null}
                                                </div>
                                            </div>
                                        ))}

                                        {!selectedEpisode.scenes.length ? (
                                            <Empty description="本集未识别出场次，可点击上方「本集 AI 智能识别」" />
                                        ) : null}
                                    </div>
                                ) : (
                                    <Empty description="请选择左侧分集" />
                                ),
                            },
                            {
                                key: "characters",
                                label: `人物去重（${preview.characters.length}）`,
                                children: (
                                    <div className="space-y-3">
                                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3">
                                            <span className="text-xs text-[var(--studio-muted)]">
                                                勾选重复人物（如「林母」与「母亲」），选择保留的主人物后一键合并并重写所有场次与对白引用：
                                            </span>
                                            <Select
                                                size="small"
                                                className="w-40!"
                                                placeholder="保留为主人物"
                                                disabled={selectedCharIds.length < 2}
                                                value={selectedCharIds.includes(primaryCharId) ? primaryCharId : selectedCharIds[0]}
                                                options={preview.characters
                                                    .filter((c) => selectedCharIds.includes(c.id))
                                                    .map((c) => ({ value: c.id, label: c.name }))}
                                                onChange={setPrimaryCharId}
                                            />
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<Merge className="size-3.5" />}
                                                disabled={selectedCharIds.length < 2}
                                                onClick={mergeCharacters}
                                            >
                                                合并所选（{selectedCharIds.length}）
                                            </Button>
                                        </div>
                                        <Table
                                            rowKey="id"
                                            size="small"
                                            pagination={false}
                                            columns={charColumns}
                                            dataSource={preview.characters}
                                            rowSelection={{
                                                selectedRowKeys: selectedCharIds,
                                                onChange: (keys) => setSelectedCharIds(keys.map(String)),
                                            }}
                                        />
                                    </div>
                                ),
                            },
                            {
                                key: "locations",
                                label: `地点去重（${preview.locations.length}）`,
                                children: (
                                    <div className="space-y-3">
                                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3">
                                            <span className="text-xs text-[var(--studio-muted)]">
                                                勾选重复地点（如「办公室」与「林氏办公室」），选择保留的主地点后一键合并：
                                            </span>
                                            <Select
                                                size="small"
                                                className="w-40!"
                                                placeholder="保留为主地点"
                                                disabled={selectedLocIds.length < 2}
                                                value={selectedLocIds.includes(primaryLocId) ? primaryLocId : selectedLocIds[0]}
                                                options={preview.locations
                                                    .filter((l) => selectedLocIds.includes(l.id))
                                                    .map((l) => ({ value: l.id, label: l.name }))}
                                                onChange={setPrimaryLocId}
                                            />
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<Merge className="size-3.5" />}
                                                disabled={selectedLocIds.length < 2}
                                                onClick={mergeLocations}
                                            >
                                                合并所选（{selectedLocIds.length}）
                                            </Button>
                                        </div>
                                        <Table
                                            rowKey="id"
                                            size="small"
                                            pagination={false}
                                            columns={locColumns}
                                            dataSource={preview.locations}
                                            rowSelection={{
                                                selectedRowKeys: selectedLocIds,
                                                onChange: (keys) => setSelectedLocIds(keys.map(String)),
                                            }}
                                        />
                                    </div>
                                ),
                            },
                            {
                                key: "header",
                                label: "头部信息 / 概览",
                                children: (
                                    <div className="max-w-3xl space-y-4 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-5">
                                        <label className="block text-sm text-[var(--studio-text)]">
                                            剧名 / 项目标题
                                            <Input
                                                className="mt-1"
                                                maxLength={120}
                                                value={preview.header.title}
                                                onChange={(e) =>
                                                    updatePreview((cur) => ({
                                                        ...cur,
                                                        header: { ...cur.header, title: e.target.value },
                                                    }))
                                                }
                                            />
                                        </label>
                                        <label className="block text-sm text-[var(--studio-text)]">
                                            题材类型
                                            <Input
                                                className="mt-1"
                                                maxLength={80}
                                                value={preview.header.genre}
                                                onChange={(e) =>
                                                    updatePreview((cur) => ({
                                                        ...cur,
                                                        header: { ...cur.header, genre: e.target.value },
                                                    }))
                                                }
                                            />
                                        </label>
                                        <label className="block text-sm text-[var(--studio-text)]">
                                            一句话梗概
                                            <Input.TextArea
                                                className="mt-1"
                                                rows={2}
                                                maxLength={2000}
                                                value={preview.header.logline}
                                                onChange={(e) =>
                                                    updatePreview((cur) => ({
                                                        ...cur,
                                                        header: { ...cur.header, logline: e.target.value },
                                                    }))
                                                }
                                            />
                                        </label>
                                        <label className="block text-sm text-[var(--studio-text)]">
                                            故事简介
                                            <Input.TextArea
                                                className="mt-1"
                                                rows={6}
                                                maxLength={20000}
                                                value={preview.header.synopsis}
                                                onChange={(e) =>
                                                    updatePreview((cur) => ({
                                                        ...cur,
                                                        header: { ...cur.header, synopsis: e.target.value },
                                                    }))
                                                }
                                            />
                                        </label>
                                        <label className="block text-sm text-[var(--studio-text)]">
                                            叙事风格
                                            <Input.TextArea
                                                className="mt-1"
                                                rows={2}
                                                maxLength={8000}
                                                value={preview.header.narrativeStyle}
                                                onChange={(e) =>
                                                    updatePreview((cur) => ({
                                                        ...cur,
                                                        header: { ...cur.header, narrativeStyle: e.target.value },
                                                    }))
                                                }
                                            />
                                        </label>
                                    </div>
                                ),
                            },
                        ]}
                    />
                </div>
            </div>
        </section>
    );
}
