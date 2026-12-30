"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Checkbox, Input, InputNumber, Modal, Tag } from "antd";
import { Check, Pencil, Sparkles, Trash2 } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaShot, ComicDramaShotDraft } from "../types";

type ShotDraftModalProps = {
    draft: ComicDramaShotDraft | null;
    open: boolean;
    onClose: () => void;
};

type DraftAssetItem = {
    id: string;
    kind: string;
    name: string;
    description?: string;
};

const ASSET_KIND_LABELS: Record<string, string> = {
    character: "角色",
    scene: "场景",
    prop: "道具",
};

const SHOT_COMPARE_FIELDS: Array<{ key: string; label: string; multiline?: boolean }> = [
    { key: "visualDescription", label: "画面描述", multiline: true },
    { key: "dialogueVoiceover", label: "对白 / 旁白", multiline: true },
    { key: "cameraMovement", label: "运镜调度" },
    { key: "lightingAtmosphere", label: "光影氛围" },
    { key: "soundDescription", label: "音效描述" },
    { key: "screenTextCallout", label: "画面花字提示" },
];

function readShotField(shot: ComicDramaShot | Record<string, unknown> | undefined, key: string): string {
    if (!shot) return "";
    const raw = (shot as Record<string, unknown>)[key];
    if (raw === null || raw === undefined) return "";
    return String(raw).trim();
}

function readShotDuration(shot: ComicDramaShot | Record<string, unknown> | undefined): number {
    if (!shot) return 0;
    const raw = (shot as Record<string, unknown>).durationSeconds;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 3;
}

/** 镜头拆分草稿审核弹窗：与剧本创作一致的左右双栏差异对照视图，支持右栏原地微调。 */
export function ShotDraftModal({ draft, open, onClose }: ShotDraftModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const workspace = useComicDramaStore((state) => state.workspace);
    const confirmShotDraft = useComicDramaStore((state) => state.confirmShotDraft);
    const updateShotDraft = useComicDramaStore((state) => state.updateShotDraft);
    const discardShotDraft = useComicDramaStore((state) => state.discardShotDraft);

    const [draftShots, setDraftShots] = useState<Array<Record<string, unknown>>>([]);
    const [onlyChanged, setOnlyChanged] = useState(false);
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [discarding, setDiscarding] = useState(false);
    const [confirmingDiscard, setConfirmingDiscard] = useState(false);
    const [confirmingOverwrite, setConfirmingOverwrite] = useState(false);

    useEffect(() => {
        if (draft && draft.draftData) {
            const rawShots = Array.isArray(draft.draftData.shots) ? draft.draftData.shots : [];
            setDraftShots(rawShots as Array<Record<string, unknown>>);
        } else {
            setDraftShots([]);
        }
        setEditingIndex(null);
        setConfirmingDiscard(false);
        setConfirmingOverwrite(false);
    }, [draft, open]);

    const originalShotsJson = useMemo(
        () => JSON.stringify(Array.isArray(draft?.draftData?.shots) ? draft.draftData.shots : []),
        [draft],
    );
    const hasLocalEdits = useMemo(
        () => JSON.stringify(draftShots) !== originalShotsJson,
        [draftShots, originalShotsJson],
    );

    // 解析草稿内提取出的视觉资产字典，用于将镜头 assetIds 翻译为可读名称。
    const { draftAssets, draftAssetNameMap } = useMemo(() => {
        const raw = Array.isArray(draft?.draftData?.assets) ? draft.draftData.assets : [];
        const list: DraftAssetItem[] = [];
        const map = new Map<string, string>();
        for (const item of raw) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            const id = String(rec.id || "").trim();
            const name = String(rec.name || "").trim();
            const kind = String(rec.kind || "").trim();
            if (!id || !name) continue;
            list.push({ id, kind, name, description: String(rec.description || "").trim() });
            map.set(id, `${ASSET_KIND_LABELS[kind] ? `${ASSET_KIND_LABELS[kind]}：` : ""}${name}`);
        }
        return { draftAssets: list, draftAssetNameMap: map };
    }, [draft]);

    // 计算当前草稿确认生效后将被覆盖替换的原有镜头列表与受影响媒体数量，与后端替换范围规则保持一致。
    const { replacedShots, affectedMediaCount } = useMemo(() => {
        if (!draft || !workspace) return { replacedShots: [] as ComicDramaShot[], affectedMediaCount: 0 };
        const scopeType = (draft.scopeType || "").trim();
        let scopeId = (draft.scopeId || "").trim();
        if (!scopeId) {
            scopeId = scopeType === "scene"
                ? String(draft.draftData.sourceSceneId || "").trim()
                : scopeType === "episode" ? String(draft.draftData.sourceEpisodeId || "").trim() : "";
        }
        const episodes = workspace.scriptProject.episodes;
        const singleEpisodeProject = episodes.length === 1 && episodes[0].id === scopeId;
        const matched = workspace.shots
            .filter((existing) => (
                scopeType === "scene" && scopeId
                    ? (existing.sourceSceneId || "").trim() === scopeId
                    : scopeType === "episode" && scopeId
                        ? ((existing.sourceEpisodeId || "").trim() === scopeId
                            || (singleEpisodeProject && !(existing.sourceEpisodeId || "").trim()))
                        : true
            ))
            .sort((a, b) => a.sortOrder - b.sortOrder);

        if (matched.length === 0) return { replacedShots: [], affectedMediaCount: 0 };
        const replacedIds = new Set(matched.map((item) => item.id));
        let mediaCount = 0;
        for (const media of workspace.media) {
            if (media.targetType === "shot" && replacedIds.has(media.targetId)
                && ["queued", "processing", "completed", "needsUpdate"].includes(media.status)) {
                mediaCount++;
            }
        }
        return { replacedShots: matched, affectedMediaCount: mediaCount };
    }, [draft, workspace]);

    // 组装左右成对镜头行及变动统计。
    const { pairs, addedCount, changedCount, removedCount } = useMemo(() => {
        const maxLen = Math.max(replacedShots.length, draftShots.length);
        const list: Array<{
            index: number;
            oldShot?: ComicDramaShot;
            newShot?: Record<string, unknown>;
            status: "added" | "changed" | "removed" | "same";
            changedKeys: Set<string>;
        }> = [];
        let added = 0;
        let changed = 0;
        let removed = 0;

        for (let i = 0; i < maxLen; i++) {
            const oldShot = replacedShots[i];
            const newShot = draftShots[i];
            const changedKeys = new Set<string>();
            let status: "added" | "changed" | "removed" | "same" = "same";

            if (!oldShot && newShot) {
                status = "added";
                added++;
            } else if (oldShot && !newShot) {
                status = "removed";
                removed++;
            } else if (oldShot && newShot) {
                if (readShotField(oldShot, "shotSize") !== readShotField(newShot, "shotSize")) changedKeys.add("shotSize");
                if (readShotDuration(oldShot) !== readShotDuration(newShot)) changedKeys.add("durationSeconds");
                for (const field of SHOT_COMPARE_FIELDS) {
                    if (readShotField(oldShot, field.key) !== readShotField(newShot, field.key)) {
                        changedKeys.add(field.key);
                    }
                }
                if (changedKeys.size > 0) {
                    status = "changed";
                    changed++;
                }
            }
            list.push({ index: i, oldShot, newShot, status, changedKeys });
        }

        return { pairs: list, addedCount: added, changedCount: changed, removedCount: removed };
    }, [replacedShots, draftShots]);

    const visiblePairs = useMemo(
        () => (onlyChanged && replacedShots.length > 0 ? pairs.filter((pair) => pair.status !== "same") : pairs),
        [onlyChanged, replacedShots.length, pairs],
    );

    if (!draft) return null;

    const handleFieldChange = (index: number, field: string, value: unknown) => {
        setDraftShots((prev) => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const handleDeleteDraftShot = (index: number) => {
        if (draftShots.length <= 1) {
            message.warning(translate("comicDrama.keepAtLeastOneShotInTheDraft"));
            return;
        }
        setDraftShots((prev) => prev.filter((_, i) => i !== index));
        if (editingIndex === index) setEditingIndex(null);
        else if (editingIndex !== null && editingIndex > index) setEditingIndex(editingIndex - 1);
    };

    const handleSaveEdits = async () => {
        setSaving(true);
        try {
            await updateShotDraft(draft.id, { ...draft.draftData, shots: draftShots });
            message.success(translate("comicDrama.shotDraftAdjustmentsSaved"));
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setSaving(false);
        }
    };

    const executeConfirm = async () => {
        setConfirming(true);
        try {
            if (hasLocalEdits) {
                await updateShotDraft(draft.id, { ...draft.draftData, shots: draftShots });
            }
            await confirmShotDraft(draft.id);
            message.success(replacedShots.length > 0
                ? translate("comicDrama.shotDraftReplacedExistingSuccess", { value0: replacedShots.length })
                : translate("comicDrama.shotDraftApprovedAndAppendedToTheShotList"));
            onClose();
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setConfirming(false);
            setConfirmingOverwrite(false);
        }
    };

    const handleConfirmClick = () => {
        if (affectedMediaCount > 0 && !confirmingOverwrite) {
            setConfirmingOverwrite(true);
            setConfirmingDiscard(false);
            return;
        }
        void executeConfirm();
    };

    const executeDiscard = async () => {
        setDiscarding(true);
        try {
            await discardShotDraft(draft.id);
            message.info(translate("comicDrama.shotBreakdownDraftDiscarded"));
            onClose();
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setDiscarding(false);
            setConfirmingDiscard(false);
        }
    };

    const statusBadge = (status: "added" | "changed" | "removed" | "same") => {
        if (status === "added") {
            return <span className="rounded px-1.5 py-0.5 text-[11px] font-medium text-emerald-500 bg-emerald-500/12">新增</span>;
        }
        if (status === "changed") {
            return <span className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-500 bg-amber-500/12">变更</span>;
        }
        if (status === "removed") {
            return <span className="rounded px-1.5 py-0.5 text-[11px] font-medium text-rose-500 bg-rose-500/12">移除</span>;
        }
        return <span className="rounded px-1.5 py-0.5 text-[11px] text-[var(--studio-faint)] bg-[var(--studio-surface-raised)]">未变</span>;
    };

    return (
        <Modal
            title={
                <div className="flex flex-wrap items-center gap-2 pr-6">
                    <Sparkles className="size-4 text-[var(--studio-action)]" />
                    <span>AI 镜头草稿差异预览</span>
                    <span className="rounded-full border border-[var(--studio-line)] px-2 py-0.5 text-[11px] font-normal text-[var(--studio-muted)] tabular-nums">
                        原有 {replacedShots.length} 镜 → 草稿 {draftShots.length} 镜
                    </span>
                    {addedCount > 0 ? <Tag color="green" className="m-0!">+{addedCount} 新增</Tag> : null}
                    {changedCount > 0 ? <Tag color="gold" className="m-0!">~{changedCount} 变更</Tag> : null}
                    {removedCount > 0 ? <Tag color="red" className="m-0!">-{removedCount} 移除</Tag> : null}
                </div>
            }
            open={open}
            onCancel={onClose}
            width={1080}
            mask={{ closable: true }}
            destroyOnHidden
            footer={null}
            styles={{ body: { paddingTop: 12 } }}
        >
            <div className="flex flex-col gap-3">
                {/* 顶部摘要与工具栏 */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-page)] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 space-y-1 text-[var(--studio-muted)]">
                        <div className="truncate">
                            {translate("comicDrama.modelCountActualCostCountCreditsAwaitingApproval_265d32", { value0: draft.model, value1: draft.chargedCredits })}
                        </div>
                        {draft.instruction ? (
                            <div className="truncate text-[11px] text-[var(--studio-faint)]">
                                {translate("comicDrama.instructionsCount_4ef0ac", { value0: draft.instruction })}
                            </div>
                        ) : null}
                    </div>
                    {replacedShots.length > 0 ? (
                        <Checkbox checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)}>
                            <span className="text-xs text-[var(--studio-text)]">仅看有变动的镜头</span>
                        </Checkbox>
                    ) : null}
                </div>

                {replacedShots.length > 0 ? (
                    <Alert
                        type={affectedMediaCount > 0 ? "warning" : "info"}
                        showIcon
                        title={affectedMediaCount > 0
                            ? translate("comicDrama.shotDraftReplaceSummaryWarning", { value0: replacedShots.length, value1: affectedMediaCount })
                            : translate("comicDrama.shotDraftReplaceSummaryInfo", { value0: draftShots.length, value1: replacedShots.length })}
                    />
                ) : null}

                {draftAssets.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] px-3 py-2 text-xs">
                        <span className="font-medium text-[var(--studio-muted)]">草稿关联资产 ({draftAssets.length})：</span>
                        {draftAssets.map((asset) => (
                            <span
                                key={asset.id}
                                className="rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-2 py-0.5 text-[11px] text-[var(--studio-text)]"
                                title={asset.description || asset.name}
                            >
                                {ASSET_KIND_LABELS[asset.kind] ? `${ASSET_KIND_LABELS[asset.kind]} · ` : ""}{asset.name}
                            </span>
                        ))}
                    </div>
                ) : null}

                {/* 左右双栏列头 */}
                <div className="hidden grid-cols-2 gap-3 px-1 text-xs font-semibold text-[var(--studio-muted)] md:grid">
                    <div className="flex items-center justify-between rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] px-3 py-1.5">
                        <span>修改前（当前正式镜头）</span>
                        <span className="font-mono text-[11px] tabular-nums">{replacedShots.length} 镜</span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-1.5 text-[var(--studio-action)]">
                        <span>AI 草稿（改后 · 支持原地微调）</span>
                        <span className="font-mono text-[11px] tabular-nums">{draftShots.length} 镜</span>
                    </div>
                </div>

                {/* 左右对照滚动区 */}
                <div className="max-h-[54vh] space-y-3 overflow-y-auto pr-1">
                    {visiblePairs.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[var(--studio-line)] py-10 text-center text-xs text-[var(--studio-muted)]">
                            当前筛选条件下没有差异镜头
                        </div>
                    ) : (
                        visiblePairs.map(({ index, oldShot, newShot, status, changedKeys }) => {
                            const isEditing = editingIndex === index && Boolean(newShot);
                            const linkedAssetIds = Array.isArray(newShot?.assetIds) ? (newShot.assetIds as string[]) : [];

                            return (
                                <div
                                    key={index}
                                    className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-page)] p-3 md:grid-cols-2"
                                >
                                    {/* 左栏：当前正式镜头（修改前） */}
                                    <div className="flex flex-col rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3">
                                        {oldShot ? (
                                            <>
                                                <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--studio-line)] pb-2">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="font-mono text-xs font-semibold text-[var(--studio-ink)]">
                                                            #{String(oldShot.shotNumber).padStart(2, "0")}
                                                        </span>
                                                        <span className={`rounded border px-1.5 py-0.5 text-[11px] ${changedKeys.has("shotSize") ? "border-amber-500/40 bg-amber-500/10 text-amber-500" : "border-[var(--studio-line)] text-[var(--studio-muted)]"}`}>
                                                            {oldShot.shotSize || "中景"}
                                                        </span>
                                                        <span className={`font-mono text-[11px] tabular-nums ${changedKeys.has("durationSeconds") ? "font-semibold text-amber-500" : "text-[var(--studio-muted)]"}`}>
                                                            {readShotDuration(oldShot)}s
                                                        </span>
                                                    </div>
                                                    {status === "removed" ? statusBadge("removed") : null}
                                                </div>
                                                <div className="space-y-2 text-xs">
                                                    {SHOT_COMPARE_FIELDS.map((field) => {
                                                        const val = readShotField(oldShot, field.key);
                                                        if (!val && !changedKeys.has(field.key)) return null;
                                                        return (
                                                            <div
                                                                key={field.key}
                                                                className={`rounded-md px-2 py-1 ${changedKeys.has(field.key) ? "bg-rose-500/8 text-[var(--studio-ink)]" : "text-[var(--studio-text)]"}`}
                                                            >
                                                                <span className="mr-1.5 text-[11px] font-medium text-[var(--studio-muted)]">{field.label}：</span>
                                                                <span className="whitespace-pre-wrap leading-5">{val || "（空）"}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </>
                                        ) : (
                                            <div className="flex flex-1 items-center justify-center py-6 text-xs text-[var(--studio-faint)]">
                                                （原分镜中无对应镜头）
                                            </div>
                                        )}
                                    </div>

                                    {/* 右栏：AI 草稿镜头（改后 · 可原地微调） */}
                                    <div
                                        className={`flex flex-col rounded-lg border p-3 ${
                                            status === "added"
                                                ? "border-emerald-500/35 bg-[color-mix(in_srgb,#10b981_4%,var(--studio-panel-solid))]"
                                                : status === "changed"
                                                    ? "border-amber-500/35 bg-[color-mix(in_srgb,#f59e0b_4%,var(--studio-panel-solid))]"
                                                    : "border-[var(--studio-line)] bg-[var(--studio-panel-solid)]"
                                        }`}
                                    >
                                        {newShot ? (
                                            <>
                                                <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--studio-line)] pb-2">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className="font-mono text-xs font-semibold text-[var(--studio-action)]">
                                                            #{String(index + 1).padStart(2, "0")}
                                                        </span>
                                                        {statusBadge(status)}
                                                        {!isEditing ? (
                                                            <>
                                                                <span className="rounded border border-[var(--studio-line)] px-1.5 py-0.5 text-[11px] text-[var(--studio-text)]">
                                                                    {readShotField(newShot, "shotSize") || "中景"}
                                                                </span>
                                                                <span className="font-mono text-[11px] text-[var(--studio-muted)] tabular-nums">
                                                                    {readShotDuration(newShot)}s
                                                                </span>
                                                            </>
                                                        ) : null}
                                                    </div>
                                                    <div className="flex items-center gap-1">
                                                        <Button
                                                            type="text"
                                                            size="small"
                                                            icon={isEditing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
                                                            onClick={() => setEditingIndex(isEditing ? null : index)}
                                                        >
                                                            {isEditing ? "完成" : "微调"}
                                                        </Button>
                                                        <Button
                                                            type="text"
                                                            danger
                                                            size="small"
                                                            icon={<Trash2 className="size-3.5" />}
                                                            onClick={() => handleDeleteDraftShot(index)}
                                                            aria-label={`删除草稿镜头 #${index + 1}`}
                                                        />
                                                    </div>
                                                </div>

                                                {isEditing ? (
                                                    <div className="space-y-2.5 text-xs">
                                                        <div className="grid grid-cols-2 gap-2">
                                                            <div>
                                                                <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">景别</label>
                                                                <Input
                                                                    size="small"
                                                                    value={String(newShot.shotSize || "中景")}
                                                                    onChange={(e) => handleFieldChange(index, "shotSize", e.target.value)}
                                                                />
                                                            </div>
                                                            <div>
                                                                <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">时长（秒）</label>
                                                                <InputNumber
                                                                    size="small"
                                                                    min={0.5}
                                                                    max={60}
                                                                    step={0.5}
                                                                    className="w-full!"
                                                                    value={readShotDuration(newShot)}
                                                                    onChange={(val) => handleFieldChange(index, "durationSeconds", val || 3)}
                                                                />
                                                            </div>
                                                        </div>
                                                        {SHOT_COMPARE_FIELDS.map((field) => (
                                                            <div key={field.key}>
                                                                <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">{field.label}</label>
                                                                {field.multiline ? (
                                                                    <Input.TextArea
                                                                        rows={2}
                                                                        value={String(newShot[field.key] || "")}
                                                                        onChange={(e) => handleFieldChange(index, field.key, e.target.value)}
                                                                    />
                                                                ) : (
                                                                    <Input
                                                                        size="small"
                                                                        value={String(newShot[field.key] || "")}
                                                                        onChange={(e) => handleFieldChange(index, field.key, e.target.value)}
                                                                    />
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="space-y-2 text-xs">
                                                        {SHOT_COMPARE_FIELDS.map((field) => {
                                                            const val = readShotField(newShot, field.key);
                                                            if (!val && !changedKeys.has(field.key)) return null;
                                                            const isFieldChanged = status === "added" || changedKeys.has(field.key);
                                                            return (
                                                                <div
                                                                    key={field.key}
                                                                    className={`rounded-md px-2 py-1 ${
                                                                        isFieldChanged
                                                                            ? status === "added"
                                                                                ? "bg-emerald-500/8 text-[var(--studio-ink)]"
                                                                                : "bg-amber-500/10 text-[var(--studio-ink)]"
                                                                            : "text-[var(--studio-text)]"
                                                                    }`}
                                                                >
                                                                    <span className="mr-1.5 text-[11px] font-medium text-[var(--studio-muted)]">{field.label}：</span>
                                                                    <span className="whitespace-pre-wrap leading-5">{val || "（空）"}</span>
                                                                </div>
                                                            );
                                                        })}
                                                        {linkedAssetIds.length > 0 ? (
                                                            <div className="flex flex-wrap items-center gap-1 pt-1">
                                                                <span className="text-[11px] text-[var(--studio-faint)]">关联资产：</span>
                                                                {linkedAssetIds.map((assetId) => (
                                                                    <span
                                                                        key={assetId}
                                                                        className="rounded-full border border-[var(--studio-line)] bg-[var(--studio-page)] px-2 py-0.5 text-[10.5px] text-[var(--studio-muted)]"
                                                                    >
                                                                        {draftAssetNameMap.get(assetId) || assetId}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        ) : null}
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div className="flex flex-1 items-center justify-center py-6 text-xs text-rose-500/80 line-through">
                                                确认应用后将移除该原有镜头
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {/* 内联二次确认提示条（不弹出嵌套 modal.confirm） */}
                {confirmingOverwrite ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs">
                        <span className="text-[var(--studio-ink)]">
                            {translate("comicDrama.confirmOverwriteExistingShotsContent", {
                                value0: replacedShots.length,
                                value1: draftShots.length,
                                value2: affectedMediaCount,
                            })}
                        </span>
                        <div className="flex items-center gap-2">
                            <Button size="small" onClick={() => setConfirmingOverwrite(false)}>取消</Button>
                            <Button size="small" type="primary" danger loading={confirming} onClick={() => void executeConfirm()}>
                                {translate("comicDrama.confirmOverwriteAction")}
                            </Button>
                        </div>
                    </div>
                ) : null}

                {confirmingDiscard ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs">
                        <span className="text-[var(--studio-ink)]">
                            {translate("comicDrama.existingShotsWillRemainUnchangedTheDraftWillBeArchived")}
                        </span>
                        <div className="flex items-center gap-2">
                            <Button size="small" onClick={() => setConfirmingDiscard(false)}>取消</Button>
                            <Button size="small" type="primary" danger loading={discarding} onClick={() => void executeDiscard()}>
                                {translate("comicDrama.confirmDiscard")}
                            </Button>
                        </div>
                    </div>
                ) : null}

                {/* 底部操作栏 */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-line)] pt-3">
                    <div className="flex items-center gap-2">
                        <Button
                            danger
                            disabled={confirming || discarding}
                            onClick={() => {
                                setConfirmingDiscard(true);
                                setConfirmingOverwrite(false);
                            }}
                        >
                            {translate("comicDrama.discardDraft")}
                        </Button>
                        {hasLocalEdits ? (
                            <Button loading={saving} disabled={confirming} onClick={() => void handleSaveEdits()}>
                                {translate("comicDrama.saveAdjustments")}
                            </Button>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose} disabled={confirming || discarding}>稍后处理</Button>
                        <Button type="primary" loading={confirming} onClick={handleConfirmClick}>
                            {translate("comicDrama.approveAsProductionShots")}
                        </Button>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
