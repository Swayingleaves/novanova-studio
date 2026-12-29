"use client";

import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Input, Select, Tag } from "antd";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { getCharacterGenderGroups, getCharacterGenderLabel } from "../lib/character-gender";
import type { ScriptCharacter, ScriptLocation } from "../types";

/** 隐藏的技术字段：不向编剧展示底层标识、排序号或状态码。 */
const HIDDEN_TECH_KEYS = new Set([
    "id",
    "sortOrder",
    "completionStatus",
    "origin",
    "outlineSectionId",
    "episodeId",
    "sceneId",
    "sourceCharacterId",
    "targetCharacterId",
    "characterId",
    "locationId",
    "characterIds",
    "selectedIndex",
    "episodeNumber",
    "sceneNumber",
]);

/** 字段中文标签映射。 */
const FIELD_LABELS: Record<string, string> = {
    title: "标题",
    name: "名称",
    contentType: "内容形式",
    genre: "题材",
    logline: "一句话创意",
    synopsis: "故事梗概",
    targetEpisodeCount: "目标集数",
    targetDurationSeconds: "目标时长（秒）",
    narrativeStyle: "叙事风格",
    theme: "故事主题",
    mainPlot: "主线剧情",
    mainConflict: "主要冲突",
    endingDirection: "结局方向",
    summary: "剧情概要",
    keyEvents: "关键事件",
    climax: "本集高潮",
    openingHook: "开场钩子",
    endingHook: "结尾悬念",
    deliveryType: "发声方式",
    emotionCue: "语气/微表情",
    sectionType: "段落类型",
    content: "内容",
    eventType: "事件类型",
    description: "说明",
    roleType: "角色定位",
    gender: "性别 / 性别特征",
    identity: "身份",
    age: "年龄",
    occupation: "职业",
    personality: "性格特征",
    valuesDescription: "价值观",
    goal: "核心目标",
    desire: "内心渴望",
    fear: "深层恐惧",
    motivation: "行动动机",
    appearanceDescription: "外貌特征",
    habits: "行为习惯",
    speechStyle: "语言风格",
    backgroundStory: "背景故事",
    characterArc: "成长弧线",
    relationshipType: "关系类型",
    storyStage: "阶段",
    conflictDescription: "冲突点",
    era: "时代背景",
    region: "地域空间",
    socialBackground: "社会背景",
    overallTone: "整体基调",
    itemType: "条目类型",
    spacePurpose: "空间用途",
    narrativeRole: "叙事作用",
    defaultTime: "常见时段",
    weather: "常见天气",
    atmosphere: "空间氛围",
    keyObjects: "关键物件",
    mainEvents: "主要事件",
    sceneGoal: "场次目标",
    actionSummary: "动作概要",
    transitionDescription: "转场说明",
    previousRelation: "承接上场",
    nextRelation: "引出下场",
    timeDescription: "时间",
    interiorExterior: "内外景",
};

const GROUP_LABELS: Record<string, string> = {
    overview: "故事概览",
    episode: "分集信息",
    worldSetting: "世界观基调",
    sections: "大纲结构段",
    events: "关键事件",
    characters: "人物设定",
    relations: "人物关系",
    worldItems: "世界观条目",
    locations: "场景地点",
    episodes: "分集规划",
    scenes: "场次与正文",
    blocks: "剧本正文块",
};

const ENUM_VALUE_LABELS: Record<string, string> = {
    interior: "内景",
    exterior: "外景",
    mixed: "内外景",
    action: "动作",
    dialogue: "对白",
    narration: "旁白",
    transition: "转场",
    act: "幕",
    mainPlot: "主线",
    subplot: "副线",
    characterArc: "人物弧",
    rule: "规则",
    organization: "组织",
    faction: "势力",
    hierarchy: "等级",
    restriction: "限制",
    history: "历史事件",
    plot: "剧情",
    conflict: "冲突",
    suspense: "悬念",
    twist: "反转",
    climax: "高潮",
    ending: "结局",
    male: "男",
    female: "女",
    masculine: "偏男性特征",
    feminine: "偏女性特征",
    androgynous: "中性",
    none: "无性别",
    comicDrama: "漫剧",
    liveActionShort: "真人短剧",
    animation: "动画",
    advertisement: "广告",
    musicVideo: "MV",
    storyShort: "剧情短片",
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function formatScalar(key: string, value: unknown): string {
    if (value === null || value === undefined || value === "") return "";
    const str = String(value).trim();
    if (!str) return "";
    if (["interiorExterior", "sectionType", "itemType", "eventType", "contentType", "blockType", "gender"].includes(key)) {
        return ENUM_VALUE_LABELS[str] || str;
    }
    return str;
}

/** 提取可展示的标量字段列表（自动过滤技术字段）。 */
function extractDisplayFields(sourceObj: Record<string, unknown> | undefined, draftObj: Record<string, unknown> | undefined) {
    const keys = new Set<string>([
        ...Object.keys(draftObj || {}),
        ...Object.keys(sourceObj || {}),
    ]);
    const rows: Array<{ key: string; label: string; oldVal: string; newVal: string; changed: boolean }> = [];
    for (const key of keys) {
        if (HIDDEN_TECH_KEYS.has(key)) continue;
        const rawOld = sourceObj?.[key];
        const rawNew = draftObj?.[key];
        if (Array.isArray(rawOld) || Array.isArray(rawNew) || isRecord(rawOld) || isRecord(rawNew)) continue;
        const oldVal = formatScalar(key, rawOld);
        const newVal = formatScalar(key, rawNew);
        if (!oldVal && !newVal) continue;
        rows.push({
            key,
            label: FIELD_LABELS[key] || key,
            oldVal,
            newVal,
            changed: oldVal !== newVal,
        });
    }
    return rows;
}

function entryDisplayName(entry: Record<string, unknown>, fallbackPrefix: string, index: number): string {
    const epNum = typeof entry.episodeNumber === "number" ? `第 ${entry.episodeNumber} 集 · ` : "";
    const scNum = typeof entry.sceneNumber === "number" ? `第 ${entry.sceneNumber} 场 · ` : "";
    const name = entry.name ?? entry.title ?? entry.summary;
    const text = typeof name === "string" && name.trim() ? name.trim() : `${fallbackPrefix} ${index + 1}`;
    return `${epNum}${scNum}${text}`;
}

function findMatchingSourceItem(
    sourceList: Record<string, unknown>[],
    draftItem: Record<string, unknown>,
    index: number,
): Record<string, unknown> | undefined {
    const id = typeof draftItem.id === "string" ? draftItem.id : "";
    if (id) {
        const byId = sourceList.find((s) => s.id === id);
        if (byId) return byId;
    }
    if (typeof draftItem.sceneNumber === "number") {
        const byNum = sourceList.find((s) => s.sceneNumber === draftItem.sceneNumber);
        if (byNum) return byNum;
    }
    if (typeof draftItem.episodeNumber === "number") {
        const byNum = sourceList.find((s) => s.episodeNumber === draftItem.episodeNumber);
        if (byNum) return byNum;
    }
    const name = typeof draftItem.name === "string" ? draftItem.name.trim() : "";
    if (name) {
        const byName = sourceList.find((s) => typeof s.name === "string" && s.name.trim() === name);
        if (byName) return byName;
    }
    if (sourceList.length === 1 && index === 0) return sourceList[0];
    return undefined;
}

/** 深拷贝并在指定路径更新字段，支持在阅读视图中直接微调文案。 */
function cloneWithPathUpdate(root: Record<string, unknown>, path: Array<string | number>, nextValue: string): Record<string, unknown> {
    const cloned = JSON.parse(JSON.stringify(root)) as Record<string, unknown>;
    let cursor: unknown = cloned;
    for (let i = 0; i < path.length - 1; i++) {
        const key = path[i];
        if (cursor && typeof cursor === "object") {
            cursor = (cursor as Record<string | number, unknown>)[key];
        } else {
            return cloned;
        }
    }
    if (cursor && typeof cursor === "object") {
        (cursor as Record<string | number, unknown>)[path[path.length - 1]] = nextValue;
    }
    return cloned;
}

type ScriptDraftDiffViewProps = {
    sourceData: Record<string, unknown>;
    draftData: Record<string, unknown>;
    characters: ScriptCharacter[];
    locations: ScriptLocation[];
    /** 用户在右栏直接微调文案后回写草稿对象（实时同步原始 JSON）。 */
    onUpdateDraftData?: (next: Record<string, unknown>) => void;
};

/**
 * 方案二：剧本 AI 草稿左右双栏对照视图（Side-by-Side Diff）。
 * 左栏「当前正式版（改前）」、右栏「AI 草稿（改后）」，自动过滤技术字段、翻译人物与地点名称，
 * 场次支持展开阅读完整动作/对白并支持右栏原地微调。
 */
export function ScriptDraftDiffView({
    sourceData,
    draftData,
    characters,
    locations,
    onUpdateDraftData,
}: ScriptDraftDiffViewProps) {
    const translate = useTranslation();
    const [onlyChanged, setOnlyChanged] = useState(true);
    const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
    const [editingPathKey, setEditingPathKey] = useState<string | null>(null);
    const [editingValue, setEditingValue] = useState("");

    // 合并正式项目与当前草稿中的人物/地点字典，确保新增人物或地点也能翻译成中文名。
    const characterNameMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const c of characters) map.set(c.id, c.name);
        if (Array.isArray(draftData.characters)) {
            for (const c of draftData.characters) {
                if (isRecord(c) && typeof c.id === "string" && typeof c.name === "string") {
                    map.set(c.id, c.name);
                }
            }
        }
        return map;
    }, [characters, draftData.characters]);

    const locationNameMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const l of locations) map.set(l.id, l.name);
        if (Array.isArray(draftData.locations)) {
            for (const l of draftData.locations) {
                if (isRecord(l) && typeof l.id === "string" && typeof l.name === "string") {
                    map.set(l.id, l.name);
                }
            }
        }
        return map;
    }, [draftData.locations, locations]);

    const beginEdit = (pathKey: string, initial: string) => {
        setEditingPathKey(pathKey);
        setEditingValue(initial);
    };

    const commitEdit = (path: Array<string | number>) => {
        if (onUpdateDraftData) {
            onUpdateDraftData(cloneWithPathUpdate(draftData, path, editingValue));
        }
        setEditingPathKey(null);
    };

    const isExpanded = (key: string, defaultOpen: boolean) => (
        key in expandedMap ? expandedMap[key] : defaultOpen
    );

    const toggleExpand = (key: string, defaultOpen: boolean) => {
        setExpandedMap((prev) => ({ ...prev, [key]: !(key in prev ? prev[key] : defaultOpen) }));
    };

    const setAllScenesExpanded = (sceneKeys: string[], open: boolean) => {
        setExpandedMap((prev) => {
            const next = { ...prev };
            for (const key of sceneKeys) next[key] = open;
            return next;
        });
    };

    /** 渲染一组标量字段的左右双栏对照表。 */
    const renderSplitFieldTable = (
        title: string,
        sourceObj: Record<string, unknown> | undefined,
        draftObj: Record<string, unknown> | undefined,
        basePath: Array<string | number>,
    ) => {
        const allRows = extractDisplayFields(sourceObj, draftObj);
        const changedCount = allRows.filter((r) => r.changed).length;
        const rows = onlyChanged ? allRows.filter((r) => r.changed) : allRows;
        if (!allRows.length) return null;

        return (
            <section key={title} className="overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2">
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--studio-ink)]">{title}</span>
                        {changedCount > 0 ? (
                            <Tag color="green" className="mr-0">{changedCount} 处变动</Tag>
                        ) : (
                            <Tag className="mr-0">无变动</Tag>
                        )}
                    </div>
                    <span className="text-[11px] text-[var(--studio-muted)]">左：当前正式版 · 右：AI 草稿</span>
                </div>

                {!rows.length ? (
                    <div className="px-3.5 py-3 text-xs text-[var(--studio-muted)]">
                        该区块字段均未改动（取消勾选「仅看有变动的字段」可查看全部）。
                    </div>
                ) : (
                    <>
                        <div className="hidden grid-cols-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-1.5 text-[11px] font-medium text-[var(--studio-muted)] md:grid">
                            <span>当前正式版（改前）</span>
                            <span className="pl-3">AI 草稿（改后）</span>
                        </div>
                        <div className="divide-y divide-[var(--studio-line)]">
                            {rows.map((row) => {
                                const path = [...basePath, row.key];
                                const pathKey = path.join(".");
                                const isEditing = editingPathKey === pathKey;
                                const canInlineEdit = Boolean(onUpdateDraftData) && typeof draftObj?.[row.key] === "string";
                                return (
                                    <div key={row.key} className="grid grid-cols-1 divide-y divide-[var(--studio-line)] text-xs md:grid-cols-2 md:divide-x md:divide-y-0">
                                        {/* 左栏：改前 */}
                                        <div
                                            className="p-3"
                                            style={row.changed && row.oldVal ? {
                                                background: "color-mix(in srgb, #ef4444 7%, transparent)",
                                                borderLeft: "3px solid color-mix(in srgb, #ef4444 70%, transparent)",
                                            } : undefined}
                                        >
                                            <div className="mb-1 text-[11px] font-medium text-[var(--studio-muted)]">{row.label}</div>
                                            <p className={`whitespace-pre-wrap break-words leading-5 ${row.oldVal ? "text-[var(--studio-text)]" : "italic text-[var(--studio-faint)]"}`}>
                                                {row.oldVal || "（原为空）"}
                                            </p>
                                        </div>

                                        {/* 右栏：改后 */}
                                        <div
                                            className="p-3"
                                            style={row.changed ? {
                                                background: "color-mix(in srgb, #22c55e 8%, transparent)",
                                                borderLeft: "3px solid color-mix(in srgb, #22c55e 75%, transparent)",
                                            } : undefined}
                                        >
                                            <div className="mb-1 flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--studio-muted)]">
                                                    <span>{row.label}</span>
                                                    {row.changed ? (
                                                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                                            {row.oldVal ? "已改写" : "新增"}
                                                        </span>
                                                    ) : null}
                                                </div>
                                                {canInlineEdit && !isEditing ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => beginEdit(pathKey, String(draftObj?.[row.key] ?? ""))}
                                                        className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px]! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                                                    >
                                                        <Pencil className="size-3" />
                                                        <span>微调</span>
                                                    </button>
                                                ) : null}
                                            </div>
                                            {isEditing ? (
                                                <div className="space-y-2">
                                                    {row.key === "gender" ? (
                                                        <Select
                                                            size="small"
                                                            className="w-full!"
                                                            value={editingValue || undefined}
                                                            options={getCharacterGenderGroups(translate).map((g) => ({
                                                                label: g.label,
                                                                options: g.options.map((opt) => ({ value: opt.value, label: opt.shortLabel })),
                                                            }))}
                                                            labelRender={(props) => getCharacterGenderLabel(String(props.value ?? ""), translate) || String(props.label ?? "")}
                                                            onChange={(val) => setEditingValue(val)}
                                                        />
                                                    ) : (
                                                        <Input.TextArea
                                                            autoSize={{ minRows: 2, maxRows: 8 }}
                                                            value={editingValue}
                                                            onChange={(e) => setEditingValue(e.target.value)}
                                                            className="text-xs"
                                                        />
                                                    )}
                                                    <div className="flex justify-end gap-1.5">
                                                        <Button size="small" onClick={() => setEditingPathKey(null)}>取消</Button>
                                                        <Button size="small" type="primary" onClick={() => commitEdit(path)}>保存微调</Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <p className={`whitespace-pre-wrap break-words leading-5 ${row.newVal ? "text-[var(--studio-ink)]" : "italic text-[var(--studio-faint)]"}`}>
                                                    {row.newVal || "（已清空）"}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </section>
        );
    };

    /** 渲染剧本正文块列表的左右双栏对照。 */
    const renderBlocksSplit = (
        sourceBlocks: Record<string, unknown>[],
        draftBlocks: Record<string, unknown>[],
        basePath: Array<string | number>,
    ) => {
        if (!draftBlocks.length && !sourceBlocks.length) {
            return <p className="text-xs text-[var(--studio-faint)]">暂无正文块</p>;
        }
        const total = Math.max(draftBlocks.length, sourceBlocks.length);
        const pairs: Array<{ oldBlock?: Record<string, unknown>; newBlock?: Record<string, unknown>; draftIndex: number }> = [];
        for (let i = 0; i < draftBlocks.length; i++) {
            const newBlock = draftBlocks[i];
            const oldBlock = findMatchingSourceItem(sourceBlocks, newBlock, i) ?? (sourceBlocks.length === draftBlocks.length ? sourceBlocks[i] : undefined);
            pairs.push({ oldBlock, newBlock, draftIndex: i });
        }
        if (draftBlocks.length === 0 && total > 0) {
            for (const oldBlock of sourceBlocks) pairs.push({ oldBlock, draftIndex: -1 });
        }

        const blockLabel = (blk: Record<string, unknown> | undefined) => {
            if (!blk) return "";
            const type = String(blk.blockType || "action");
            if (type === "dialogue") {
                const charId = typeof blk.characterId === "string" ? blk.characterId : "";
                const name = characterNameMap.get(charId) || "未指定人物";
                return `对白 · ${name}`;
            }
            return ENUM_VALUE_LABELS[type] || type;
        };

        return (
            <div className="space-y-2">
                {pairs.map((pair, idx) => {
                    const oldText = typeof pair.oldBlock?.content === "string" ? pair.oldBlock.content.trim() : "";
                    const newText = typeof pair.newBlock?.content === "string" ? pair.newBlock.content.trim() : "";
                    const changed = oldText !== newText || blockLabel(pair.oldBlock) !== blockLabel(pair.newBlock);
                    if (onlyChanged && !changed && sourceBlocks.length > 0) return null;

                    const path = [...basePath, pair.draftIndex, "content"];
                    const pathKey = path.join(".");
                    const isEditing = editingPathKey === pathKey;

                    return (
                        <div key={`${pathKey}-${idx}`} className="grid grid-cols-1 gap-2 text-xs md:grid-cols-2">
                            {/* 左栏：原正文块 */}
                            <div
                                className="rounded-lg border border-[var(--studio-line)] p-2.5"
                                style={changed && oldText ? {
                                    background: "color-mix(in srgb, #ef4444 7%, var(--studio-panel-solid))",
                                    borderLeft: "3px solid color-mix(in srgb, #ef4444 70%, transparent)",
                                } : { background: "var(--studio-surface-soft)" }}
                            >
                                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-[var(--studio-muted)]">
                                    <span>{pair.oldBlock ? blockLabel(pair.oldBlock) : "原正文"}</span>
                                    {changed && oldText ? <span className="text-[10px] text-rose-500">改前</span> : null}
                                </div>
                                <p className={`whitespace-pre-wrap break-words leading-5 ${oldText ? "text-[var(--studio-text)]" : "italic text-[var(--studio-faint)]"}`}>
                                    {oldText || "（原无此段）"}
                                </p>
                            </div>

                            {/* 右栏：新正文块（支持原地微调） */}
                            <div
                                className="rounded-lg border border-[var(--studio-line)] p-2.5"
                                style={changed ? {
                                    background: "color-mix(in srgb, #22c55e 8%, var(--studio-panel-solid))",
                                    borderLeft: "3px solid color-mix(in srgb, #22c55e 75%, transparent)",
                                } : { background: "var(--studio-panel-solid)" }}
                            >
                                <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-medium text-[var(--studio-ink)]">
                                        {pair.newBlock ? blockLabel(pair.newBlock) : "草稿"}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                        {changed ? (
                                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                                {oldText ? "已改写" : "新增"}
                                            </span>
                                        ) : null}
                                        {onUpdateDraftData && pair.draftIndex >= 0 && !isEditing ? (
                                            <button
                                                type="button"
                                                onClick={() => beginEdit(pathKey, String(pair.newBlock?.content ?? ""))}
                                                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px]! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                                            >
                                                <Pencil className="size-3" />
                                                <span>微调</span>
                                            </button>
                                        ) : null}
                                    </div>
                                </div>
                                {isEditing ? (
                                    <div className="space-y-2">
                                        <Input.TextArea
                                            autoSize={{ minRows: 2, maxRows: 8 }}
                                            value={editingValue}
                                            onChange={(e) => setEditingValue(e.target.value)}
                                            className="text-xs"
                                        />
                                        <div className="flex justify-end gap-1.5">
                                            <Button size="small" onClick={() => setEditingPathKey(null)}>取消</Button>
                                            <Button size="small" type="primary" onClick={() => commitEdit(path)}>保存微调</Button>
                                        </div>
                                    </div>
                                ) : (
                                    <p className={`whitespace-pre-wrap break-words leading-5 ${newText ? "text-[var(--studio-ink)]" : "italic text-[var(--studio-faint)]"}`}>
                                        {newText || "（已删除）"}
                                    </p>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };

    /** 渲染场次列表（可展开阅读完整双栏剧本正文）。 */
    const renderScenesSection = (sourceScenes: Record<string, unknown>[], draftScenes: Record<string, unknown>[]) => {
        if (!draftScenes.length) return null;
        const sceneKeys = draftScenes.map((s, i) => `scene:${String(s.id || i)}`);
        const addedCount = draftScenes.filter((s, i) => !findMatchingSourceItem(sourceScenes, s, i)).length;
        const updatedCount = draftScenes.length - addedCount;

        return (
            <section key="scenes" className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--studio-ink)]">场次与剧本正文</span>
                        {addedCount > 0 ? <Tag color="green" className="mr-0">新增 {addedCount} 场</Tag> : null}
                        {updatedCount > 0 ? <Tag color="blue" className="mr-0">更新 {updatedCount} 场</Tag> : null}
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                        <button
                            type="button"
                            onClick={() => setAllScenesExpanded(sceneKeys, true)}
                            className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                        >
                            全部展开
                        </button>
                        <span className="text-[var(--studio-line-strong)]">|</span>
                        <button
                            type="button"
                            onClick={() => setAllScenesExpanded(sceneKeys, false)}
                            className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                        >
                            全部收起
                        </button>
                    </div>
                </div>

                {draftScenes.map((scene, index) => {
                    const matched = findMatchingSourceItem(sourceScenes, scene, index);
                    const key = sceneKeys[index];
                    const defaultOpen = index === 0 || draftScenes.length <= 2;
                    const open = isExpanded(key, defaultOpen);
                    const locId = typeof scene.locationId === "string" ? scene.locationId : "";
                    const locName = locationNameMap.get(locId) || "";
                    const ie = formatScalar("interiorExterior", scene.interiorExterior);
                    const timeDesc = typeof scene.timeDescription === "string" ? scene.timeDescription.trim() : "";
                    const metaText = [locName, ie, timeDesc].filter(Boolean).join(" · ");
                    const draftBlocks = Array.isArray(scene.blocks) ? (scene.blocks.filter(isRecord)) : [];
                    const sourceBlocks = Array.isArray(matched?.blocks) ? (matched.blocks.filter(isRecord)) : [];

                    return (
                        <div key={key} className="overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]">
                            <button
                                type="button"
                                onClick={() => toggleExpand(key, defaultOpen)}
                                className="flex w-full cursor-pointer items-center justify-between gap-2 bg-[var(--studio-surface-soft)] px-3.5 py-2.5 text-left text-xs! transition-colors hover:bg-[var(--studio-surface-hover)]"
                            >
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    {open ? <ChevronDown className="size-3.5 shrink-0 text-[var(--studio-muted)]" /> : <ChevronRight className="size-3.5 shrink-0 text-[var(--studio-muted)]" />}
                                    <span className={`font-semibold ${matched ? "text-[var(--studio-primary)]" : "text-emerald-600 dark:text-emerald-400"}`}>
                                        {matched ? "～" : "＋"} {entryDisplayName(scene, "场次", index)}
                                    </span>
                                    {metaText ? (
                                        <span className="rounded bg-[var(--studio-panel-solid)] px-2 py-0.5 text-[11px] text-[var(--studio-muted)]">
                                            {metaText}
                                        </span>
                                    ) : null}
                                </div>
                                <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">
                                    {open ? "收起" : `展开正文（${draftBlocks.length} 段）`}
                                </span>
                            </button>

                            {open ? (
                                <div className="space-y-3 border-t border-[var(--studio-line)] p-3.5">
                                    {renderSplitFieldTable("场次要点", matched, scene, ["scenes", index])}
                                    <div>
                                        <div className="mb-2 text-[11px] font-semibold text-[var(--studio-muted)]">
                                            正文对照（左：当前正式版 · 右：AI 草稿）
                                        </div>
                                        {renderBlocksSplit(sourceBlocks, draftBlocks, ["scenes", index, "blocks"])}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </section>
        );
    };

    /** 渲染数组类条目（大纲结构段、关键事件、人物、人物关系、世界观条目、地点、分集规划）的可展开双栏对照。 */
    const renderEntityArraySection = (arrayKey: string, sourceList: Record<string, unknown>[], draftList: Record<string, unknown>[]) => {
        if (!draftList.length) return null;
        const label = GROUP_LABELS[arrayKey] || FIELD_LABELS[arrayKey] || arrayKey;
        const addedCount = draftList.filter((item, i) => !findMatchingSourceItem(sourceList, item, i)).length;
        const updatedCount = draftList.length - addedCount;

        const formatRelationTitle = (rel: Record<string, unknown>, idx: number) => {
            const src = characterNameMap.get(String(rel.sourceCharacterId || "")) || "角色A";
            const dst = characterNameMap.get(String(rel.targetCharacterId || "")) || "角色B";
            const relType = typeof rel.relationshipType === "string" && rel.relationshipType.trim() ? ` · ${rel.relationshipType.trim()}` : "";
            return `${src} → ${dst}${relType || ` #${idx + 1}`}`;
        };

        return (
            <section key={arrayKey} className="space-y-2">
                <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--studio-ink)]">{label}</span>
                    {addedCount > 0 ? <Tag color="green" className="mr-0">新增 {addedCount}</Tag> : null}
                    {updatedCount > 0 ? <Tag color="blue" className="mr-0">更新 {updatedCount}</Tag> : null}
                </div>

                {draftList.map((entry, index) => {
                    const matched = findMatchingSourceItem(sourceList, entry, index);
                    const key = `${arrayKey}:${String(entry.id || index)}`;
                    const defaultOpen = index < 2 || draftList.length <= 3;
                    const open = isExpanded(key, defaultOpen);
                    const title = arrayKey === "relations"
                        ? formatRelationTitle(entry, index)
                        : entryDisplayName(entry, label, index);
                    return (
                        <div key={key} className="overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]">
                            <button
                                type="button"
                                onClick={() => toggleExpand(key, defaultOpen)}
                                className="flex w-full cursor-pointer items-center justify-between gap-2 bg-[var(--studio-surface-soft)] px-3.5 py-2 text-left text-xs! hover:bg-[var(--studio-surface-hover)]"
                            >
                                <span className={`truncate font-medium ${matched ? "text-[var(--studio-primary)]" : "text-emerald-600 dark:text-emerald-400"}`}>
                                    {matched ? "～" : "＋"} {title}
                                </span>
                                {open ? <ChevronDown className="size-3.5 shrink-0 text-[var(--studio-muted)]" /> : <ChevronRight className="size-3.5 shrink-0 text-[var(--studio-muted)]" />}
                            </button>
                            {open ? (
                                <div className="p-3">
                                    {renderSplitFieldTable(title, matched, entry, [arrayKey, index])}
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </section>
        );
    };

    // 组合全部需要渲染的区块
    const sections: React.ReactNode[] = [];

    // 1. 故事方向候选草稿：拿选中的 candidate 与当前 overview 对比
    if (Array.isArray(draftData.candidates)) {
        const idx = typeof draftData.selectedIndex === "number" ? draftData.selectedIndex : 0;
        const selected = draftData.candidates[idx];
        if (isRecord(selected)) {
            sections.push(renderSplitFieldTable("所选方向对比（故事概览）", sourceData, selected, ["candidates", idx]));
        }
    }

    // 2. 顶层标量字段（例如直接优化单场时顶层的 title / sceneGoal / overview 字段）
    const topScalarRows = extractDisplayFields(sourceData, draftData);
    if (topScalarRows.length > 0 && !Array.isArray(draftData.candidates)) {
        sections.push(renderSplitFieldTable("基础信息对比", sourceData, draftData, []));
    }

    // 3. 顶层子对象（episode、worldSetting、overview 等）
    for (const [key, value] of Object.entries(draftData)) {
        if (key === "candidates") continue;
        if (isRecord(value)) {
            const srcObj = isRecord(sourceData[key]) ? sourceData[key] : undefined;
            sections.push(renderSplitFieldTable(GROUP_LABELS[key] || FIELD_LABELS[key] || key, srcObj, value, [key]));
        }
    }

    // 4. 顶层数组（scenes、blocks、sections、events、characters、relations、worldItems、locations、episodes）
    for (const [key, value] of Object.entries(draftData)) {
        if (key === "candidates" || !Array.isArray(value)) continue;
        const draftItems = value.filter(isRecord);
        const sourceItems = Array.isArray(sourceData[key]) ? sourceData[key].filter(isRecord) : [];
        if (key === "scenes") {
            sections.push(renderScenesSection(sourceItems, draftItems));
        } else if (key === "blocks") {
            sections.push(
                <section key="blocks" className="space-y-2">
                    <div className="text-sm font-semibold text-[var(--studio-ink)]">剧本正文对比</div>
                    {renderBlocksSplit(sourceItems, draftItems, ["blocks"])}
                </section>,
            );
        } else {
            sections.push(renderEntityArraySection(key, sourceItems, draftItems));
        }
    }

    const visibleSections = sections.filter(Boolean);
    if (!visibleSections.length) {
        return (
            <Alert
                type="info"
                showIcon
                title={translate("script.noChangesToPreview")}
                description={translate("script.theModelReturnedNoRecognizableContentDiscardThisDraftAnd")}
            />
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3 py-2 text-xs">
                <span className="text-[var(--studio-muted)]">
                    左右双栏对照（左：当前正式版 · 右：AI 草稿），支持点击任意字段或正文「微调」直接修改。
                </span>
                <Checkbox checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} className="text-xs">
                    <span className="text-xs text-[var(--studio-ink)]">仅看有变动的字段</span>
                </Checkbox>
            </div>
            {visibleSections}
        </div>
    );
}
