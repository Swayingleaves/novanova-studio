"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Modal } from "antd";
import {
    ArrowLeft,
    Copy,
    Layers,
    Loader2,
    Plus,
    RefreshCw,
    Sparkles,
    Trash2,
    XCircle,
} from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import {
    AUDIO_STRATEGY_OPTIONS,
    JOB_STATUS_LABELS,
    type AudioStrategy,
} from "@/features/viral-clone/modes";
import { notifyCompletedViralCloneJob } from "@/features/ai-task/lib/task-completion-notification";
import {
    subscribeComposeComplete,
    useComposeQueueStore,
} from "@/features/viral-clone/compose-queue-store";
import { isWebCodecsSupported } from "@/features/media/browser-media";
import {
    cancelViralCloneBatch,
    createBatchFromBlueprint,
    deleteViralCloneBlueprint,
    getViralCloneTool,
    listViralCloneBatches,
    listViralCloneBlueprints,
    listViralClonePersonas,
    quoteBatchFromBlueprint,
    retryFailedBatchVariants,
    type BatchVariantInput,
    type ViralCloneBlueprint,
} from "@/services/api/viral-clone";
import { listProducts } from "@/services/api/ecommerce";
import { CloneDetailDrawer } from "../clone-detail-drawer";

const SCOPE_TABS = [
    { key: "", label: "全部蓝图" },
    { key: "official", label: "官方广场" },
    { key: "personal", label: "我的蓝图" },
    { key: "team", label: "团队共享" },
] as const;

const BATCH_STATUS_LABELS: Record<string, string> = {
    running: "执行中",
    success: "全部完成",
    partialSuccess: "部分成功",
    failed: "失败",
    canceled: "已取消",
};

type VariantDraft = {
    id: string;
    label: string;
    personaId: string;
    productId: string;
    notes: string;
    audioStrategy: AudioStrategy;
};

export default function ViralCloneBlueprintsPage() {
    const client = useQueryClient();
    const { modal, message } = App.useApp();
    const enqueueCompose = useComposeQueueStore((state) => state.enqueueCompose);
    const prevBatchJobStatusRef = useRef<Map<string, string>>(new Map());
    const composeProgressByJob = useComposeQueueStore((state) => state.progressByJobId);
    const activeComposeId = useComposeQueueStore((state) => state.activeJobId);
    const composeQueue = useComposeQueueStore((state) => state.queue);

    const [scope, setScope] = useState("");
    const [selectedBlueprint, setSelectedBlueprint] = useState<ViralCloneBlueprint | null>(null);
    const [batchTitle, setBatchTitle] = useState("");
    const [variants, setVariants] = useState<VariantDraft[]>([]);
    const [aspectRatio, setAspectRatio] = useState<"auto" | "9:16" | "16:9" | "1:1" | "3:4" | "4:3" | "21:9">("auto");
    const [resolution, setResolution] = useState("720p");
    const [submitting, setSubmitting] = useState(false);
    const [detailJobId, setDetailJobId] = useState<string | null>(null);

    const blueprintsQuery = useQuery({
        queryKey: ["viralCloneBlueprints", scope],
        queryFn: () => listViralCloneBlueprints(scope),
    });
    const batchesQuery = useQuery({
        queryKey: ["viralCloneBatches"],
        queryFn: () => listViralCloneBatches(),
        refetchInterval: (q) => (q.state.data?.some((b) => b.status === "running") ? 4000 : false),
    });
    const personasQuery = useQuery({ queryKey: ["viralClonePersonas"], queryFn: listViralClonePersonas });
    const productsQuery = useQuery({ queryKey: ["ecommerceProducts"], queryFn: listProducts });
    const toolQuery = useQuery({
        queryKey: ["viralCloneTool", selectedBlueprint?.toolKey || "singleShot"],
        queryFn: () => getViralCloneTool(selectedBlueprint?.toolKey || "singleShot"),
        enabled: Boolean(selectedBlueprint),
    });

    useEffect(() => {
        return subscribeComposeComplete(() => {
            void client.invalidateQueries({ queryKey: ["viralCloneBatches"] });
        });
    }, [client]);

    // 批次看板自动串行合片处于 composing 态的变体，并在变体跃迁为 success 时触发完成提醒。
    useEffect(() => {
        if (!batchesQuery.data?.length) return;
        const canAutoCompose = isWebCodecsSupported();
        for (const batch of batchesQuery.data) {
            for (const job of batch.jobs) {
                const prev = prevBatchJobStatusRef.current.get(job.jobId);
                if (prev && prev !== "success" && job.status === "success") {
                    notifyCompletedViralCloneJob(job.jobId);
                }
                prevBatchJobStatusRef.current.set(job.jobId, job.status);
                if (canAutoCompose && job.status === "composing") {
                    enqueueCompose(job.jobId);
                }
            }
        }
    }, [batchesQuery.data, enqueueCompose]);

    const templateKey = toolQuery.data?.settings?.templates?.[0]?.key || "";
    const batchQuoteQuery = useQuery({
        queryKey: ["viralCloneBatchQuote", selectedBlueprint?.id, templateKey, resolution, variants.length],
        queryFn: () =>
            quoteBatchFromBlueprint({
                blueprintId: selectedBlueprint!.id,
                templateKey,
                resolution,
                variantCount: variants.length,
            }),
        enabled: Boolean(selectedBlueprint && templateKey && variants.length > 0),
        retry: false,
    });

    function openBatchModal(bp: ViralCloneBlueprint) {
        setSelectedBlueprint(bp);
        setBatchTitle(`${bp.title} · 批量变体`);
        const defaultAudio = bp.spec?.defaultAudioStrategy || "native";
        setVariants([
            { id: crypto.randomUUID(), label: "变体 1", personaId: "", productId: "", notes: "", audioStrategy: defaultAudio },
            { id: crypto.randomUUID(), label: "变体 2", personaId: "", productId: "", notes: "", audioStrategy: defaultAudio },
        ]);
    }

    function addVariant() {
        if (variants.length >= 10) return;
        const defaultAudio = selectedBlueprint?.spec?.defaultAudioStrategy || "native";
        setVariants((prev) => [
            ...prev,
            {
                id: crypto.randomUUID(),
                label: `变体 ${prev.length + 1}`,
                personaId: "",
                productId: "",
                notes: "",
                audioStrategy: defaultAudio,
            },
        ]);
    }

    const canSubmitBatch = useMemo(() => {
        if (!selectedBlueprint || !templateKey || variants.length === 0 || submitting) return false;
        if (batchQuoteQuery.data && !batchQuoteQuery.data.sufficientBalance) return false;
        return true;
    }, [batchQuoteQuery.data, selectedBlueprint, submitting, templateKey, variants.length]);

    async function submitBatch() {
        if (!selectedBlueprint || !canSubmitBatch) return;
        setSubmitting(true);
        try {
            const payloadVariants: BatchVariantInput[] = variants.map((v) => {
                const persona = personasQuery.data?.find((p) => p.personaId === v.personaId);
                const product = productsQuery.data?.find((p) => p.productId === v.productId);
                return {
                    label: v.label,
                    characterKeys: persona ? persona.profile.storageKeys.slice(0, 3) : [],
                    personaId: persona?.personaId,
                    personaSnapshot: persona?.profile,
                    productKeys: product ? product.profile.storageKeys.slice(0, 3) : [],
                    productId: product?.productId,
                    productDetails: product?.profile.details,
                    notes: v.notes,
                    audioStrategy: v.audioStrategy,
                };
            });
            await createBatchFromBlueprint({
                requestId: crypto.randomUUID(),
                blueprintId: selectedBlueprint.id,
                title: batchTitle,
                templateKey,
                aspectRatio,
                resolution,
                variants: payloadVariants,
            });
            message.success(`已创建 ${variants.length} 组变体任务（已跳过原片拆解，节省积分与等待时间）`);
            setSelectedBlueprint(null);
            await client.invalidateQueries({ queryKey: ["viralCloneBatches"] });
            await client.invalidateQueries({ queryKey: ["viralCloneBlueprints"] });
        } catch (reason) {
            message.error((reason as Error).message || "批量提交失败");
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <main className="studio-page h-full overflow-y-auto px-5 pt-16 pb-10 md:px-10 md:pt-8">
            <div className="mx-auto max-w-6xl space-y-8">
                <header className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <Link
                            href="/viral-clone"
                            className="flex items-center gap-1 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs hover:bg-[var(--studio-surface)]"
                        >
                            <ArrowLeft size={14} />返回工作台
                        </Link>
                        <div>
                            <h1 className="studio-title flex items-center gap-2 text-xl font-semibold">
                                <Layers className="size-5 text-[var(--studio-action)]" />爆款蓝图与批量变体
                            </h1>
                            <p className="text-xs text-[var(--studio-muted)]">
                                原片拆解一次，沉淀可复用蓝图；一键换人、换品、改文案批量派生多条变体
                            </p>
                        </div>
                    </div>
                    {(activeComposeId || composeQueue.length > 0) && (
                        <div className="rounded-full bg-[var(--studio-primary-soft)] px-3 py-1.5 text-xs text-[var(--studio-action)]">
                            本地合片队列执行中（排队剩余 {composeQueue.length} 条，请勿关闭窗口）
                        </div>
                    )}
                </header>

                {/* 蓝图筛选与列表 */}
                <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="蓝图范围筛选">
                            {SCOPE_TABS.map((tab) => (
                                <button
                                    key={tab.key}
                                    type="button"
                                    aria-pressed={scope === tab.key}
                                    onClick={() => setScope(tab.key)}
                                    className="cursor-pointer rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel)] px-3 py-1.5 text-xs! aria-pressed:border-[var(--studio-action)] aria-pressed:bg-[var(--studio-primary-soft)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                        <button
                            type="button"
                            onClick={() => void client.invalidateQueries({ queryKey: ["viralCloneBlueprints"] })}
                            className="flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface)]"
                        >
                            <RefreshCw size={13} />刷新
                        </button>
                    </div>

                    {blueprintsQuery.isPending ? (
                        <p className="text-sm text-[var(--studio-muted)]">正在加载蓝图…</p>
                    ) : !blueprintsQuery.data?.length ? (
                        <div className="rounded-xl border border-dashed border-[var(--studio-line)] bg-[var(--studio-panel)] p-10 text-center text-sm text-[var(--studio-muted)]">
                            暂无爆款蓝图。完成任意多镜头复刻任务后，在详情抽屉点击「存为爆款蓝图」即可沉淀复用。
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {blueprintsQuery.data.map((bp) => (
                                <article
                                    key={bp.id}
                                    className="flex flex-col overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)]"
                                >
                                    <div className="relative aspect-video bg-[var(--studio-surface)]">
                                        {bp.coverUrl ? (
                                            <img src={bp.coverUrl} alt={bp.title} className="size-full object-cover" />
                                        ) : (
                                            <div className="grid size-full place-content-center text-xs text-[var(--studio-muted)]">
                                                暂无封面
                                            </div>
                                        )}
                                        <span className="absolute top-2 left-2 rounded-full bg-black/65 px-2 py-0.5 text-[11px] text-white">
                                            {bp.scope === "official" ? "官方广场" : bp.scope === "team" ? "团队共享" : "个人私有"}
                                        </span>
                                    </div>
                                    <div className="flex flex-1 flex-col gap-2 p-3.5 text-xs">
                                        <h3 className="studio-title line-clamp-1 text-sm font-semibold">{bp.title}</h3>
                                        <p className="text-[var(--studio-muted)]">
                                            {bp.shotCount} 镜 · {(bp.durationMs / 1000).toFixed(1)}s · 已复用 {bp.useCount} 次
                                        </p>
                                        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                                            <button
                                                type="button"
                                                onClick={() => openBatchModal(bp)}
                                                className="flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--studio-action)] px-3 py-1.5 text-xs! font-medium text-[var(--studio-action-foreground)]!"
                                            >
                                                <Copy size={13} />一键批量变体
                                            </button>
                                            {bp.ownedByMe && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        modal.confirm({
                                                            title: "删除爆款蓝图",
                                                            centered: true,
                                                            content: "采用软删除，不影响已派生的历史任务和批次。",
                                                            okText: "确认删除",
                                                            okButtonProps: { danger: true },
                                                            onOk: async () => {
                                                                await deleteViralCloneBlueprint(bp.id);
                                                                message.success("已删除蓝图");
                                                                await client.invalidateQueries({ queryKey: ["viralCloneBlueprints"] });
                                                            },
                                                        });
                                                    }}
                                                    className="cursor-pointer rounded-lg p-1.5 text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-raised)]"
                                                    aria-label="删除蓝图"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </section>

                {/* 批次结果看板 */}
                <section className="space-y-4">
                    <h2 className="studio-title text-lg font-semibold">最近批量变体批次</h2>
                    {!batchesQuery.data?.length ? (
                        <p className="text-xs text-[var(--studio-muted)]">尚未发起批量变体任务。</p>
                    ) : (
                        <div className="space-y-3">
                            {batchesQuery.data.map((batch) => (
                                <article
                                    key={batch.batchId}
                                    className="space-y-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 text-xs"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <strong className="studio-title text-sm">{batch.title}</strong>
                                            <span className="rounded-full bg-[var(--studio-primary-soft)] px-2.5 py-0.5 font-medium text-[var(--studio-action)]">
                                                {BATCH_STATUS_LABELS[batch.status] || batch.status}
                                            </span>
                                            <span className="text-[var(--studio-muted)]">
                                                成功 {batch.completedCount} / 失败 {batch.failedCount} / 总计 {batch.totalCount}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {batch.failedCount > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        await retryFailedBatchVariants(batch.batchId);
                                                        message.success("已发起重试全部失败变体");
                                                        await client.invalidateQueries({ queryKey: ["viralCloneBatches"] });
                                                    }}
                                                    className="flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--studio-action)] px-2.5 py-1 text-xs! text-[var(--studio-action)]!"
                                                >
                                                    <RefreshCw size={12} />重试失败变体
                                                </button>
                                            )}
                                            {batch.status === "running" && (
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        await cancelViralCloneBatch(batch.batchId);
                                                        message.success("已停止未完成变体");
                                                        await client.invalidateQueries({ queryKey: ["viralCloneBatches"] });
                                                    }}
                                                    className="flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--studio-line)] px-2.5 py-1 text-xs!"
                                                >
                                                    <XCircle size={12} />停止批次
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                        {batch.jobs.map((job, idx) => {
                                            const compProg = composeProgressByJob[job.jobId];
                                            return (
                                                <div
                                                    key={job.jobId}
                                                    className="flex flex-col gap-1.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2.5"
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-medium text-[var(--studio-title)]">变体 #{idx + 1}</span>
                                                        <span className="text-[11px] text-[var(--studio-muted)]">
                                                            {compProg
                                                                ? `合片 ${compProg.percent}%`
                                                                : job.status === "batchQueued"
                                                                    ? "队列等待"
                                                                    : JOB_STATUS_LABELS[job.status] || job.status}
                                                        </span>
                                                    </div>
                                                    {job.status === "success" && job.resultUrl ? (
                                                        <video src={job.resultUrl} poster={job.resultCoverUrl} controls playsInline className="aspect-video w-full rounded bg-black object-contain" />
                                                    ) : (
                                                        <progress className="h-1.5 w-full accent-[var(--studio-action)]" value={compProg ? compProg.percent : job.progress} max={100} />
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setDetailJobId(job.jobId)}
                                                        className="mt-auto cursor-pointer self-start text-[11px]! text-[var(--studio-action)]! hover:underline"
                                                    >
                                                        查看详情 / 编辑字幕
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </section>
            </div>

            {/* 批量变体生成器 Modal */}
            <Modal
                open={Boolean(selectedBlueprint)}
                onCancel={() => setSelectedBlueprint(null)}
                footer={null}
                width={760}
                title={selectedBlueprint ? `批量派生变体 · ${selectedBlueprint.title}` : "批量派生变体"}
                mask={{ closable: true }}
            >
                {selectedBlueprint && (
                    <div className="space-y-4 text-xs">
                        <div className="rounded-lg bg-[var(--studio-primary-soft)] px-3 py-2 text-[var(--studio-action)]">
                            已复用蓝图 {selectedBlueprint.shotCount} 镜拆解结构，批量提交将<strong>跳过原片拆解</strong>以节省时间与积分。
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <label className="block">
                                <span className="text-[var(--studio-muted)]">批次标题</span>
                                <input
                                    value={batchTitle}
                                    onChange={(e) => setBatchTitle(e.target.value)}
                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                />
                            </label>
                            <label className="block">
                                <span className="text-[var(--studio-muted)]">画面比例</span>
                                <select
                                    value={aspectRatio}
                                    onChange={(e) => setAspectRatio(e.target.value as typeof aspectRatio)}
                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                >
                                    <option value="auto">自动</option>
                                    <option value="9:16">9:16 竖屏</option>
                                    <option value="16:9">16:9 横屏</option>
                                    <option value="1:1">1:1 方屏</option>
                                    <option value="3:4">3:4</option>
                                    <option value="4:3">4:3</option>
                                </select>
                            </label>
                            <label className="block">
                                <span className="text-[var(--studio-muted)]">视频分辨率</span>
                                <select
                                    value={resolution}
                                    onChange={(e) => setResolution(e.target.value)}
                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                >
                                    <option value="720p">720p</option>
                                    <option value="1080p">1080p</option>
                                </select>
                            </label>
                        </div>

                        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                            {variants.map((v, idx) => (
                                <div key={v.id} className="space-y-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                                    <div className="flex items-center justify-between gap-2">
                                        <strong className="text-[var(--studio-title)]">变体 #{idx + 1}</strong>
                                        {variants.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => setVariants((prev) => prev.filter((item) => item.id !== v.id))}
                                                className="cursor-pointer text-[11px]! text-[var(--studio-muted)]! hover:text-[var(--studio-action)]!"
                                            >
                                                移除
                                            </button>
                                        )}
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-3">
                                        <select
                                            value={v.personaId}
                                            onChange={(e) =>
                                                setVariants((prev) =>
                                                    prev.map((item) => (item.id === v.id ? { ...item, personaId: e.target.value } : item)),
                                                )
                                            }
                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                        >
                                            <option value="">不换角色（可选角色档案）</option>
                                            {personasQuery.data?.map((p) => (
                                                <option key={p.personaId} value={p.personaId}>
                                                    {p.profile.name}
                                                </option>
                                            ))}
                                        </select>
                                        <select
                                            value={v.productId}
                                            onChange={(e) =>
                                                setVariants((prev) =>
                                                    prev.map((item) => (item.id === v.id ? { ...item, productId: e.target.value } : item)),
                                                )
                                            }
                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                        >
                                            <option value="">不换商品（可选电商商品）</option>
                                            {productsQuery.data?.map((p) => (
                                                <option key={p.productId} value={p.productId}>
                                                    {p.profile.details.name || "未命名商品"}
                                                </option>
                                            ))}
                                        </select>
                                        <select
                                            value={v.audioStrategy}
                                            onChange={(e) =>
                                                setVariants((prev) =>
                                                    prev.map((item) =>
                                                        item.id === v.id ? { ...item, audioStrategy: e.target.value as AudioStrategy } : item,
                                                    ),
                                                )
                                            }
                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                        >
                                            {AUDIO_STRATEGY_OPTIONS.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <input
                                        value={v.notes}
                                        onChange={(e) =>
                                            setVariants((prev) =>
                                                prev.map((item) => (item.id === v.id ? { ...item, notes: e.target.value } : item)),
                                            )
                                        }
                                        placeholder="该变体专属卖点/改写要求（可选）"
                                        className="block w-full rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                    />
                                </div>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                                type="button"
                                disabled={variants.length >= 10}
                                onClick={addVariant}
                                className="flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! disabled:opacity-45"
                            >
                                <Plus size={13} />添加变体（{variants.length}/10）
                            </button>
                            {batchQuoteQuery.data && (
                                <span className={batchQuoteQuery.data.sufficientBalance ? "text-[var(--studio-muted)]" : "font-medium text-red-500"}>
                                    单条约 {batchQuoteQuery.data.perVariantCredits} × {batchQuoteQuery.data.variantCount} = 总计约 {batchQuoteQuery.data.totalCredits} 积分
                                    （可用余额 {batchQuoteQuery.data.availableBalance}）
                                </span>
                            )}
                        </div>

                        <button
                            type="button"
                            disabled={!canSubmitBatch}
                            onClick={() => void submitBatch()}
                            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--studio-action)] py-2.5 text-sm! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                        >
                            {submitting ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                            {submitting ? "正在创建批量变体…" : `一键创建 ${variants.length} 组变体`}
                        </button>
                    </div>
                )}
            </Modal>

            {detailJobId && (
                <CloneDetailDrawer jobId={detailJobId} onClose={() => setDetailJobId(null)} />
            )}
        </main>
    );
}
