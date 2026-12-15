"use client";

import { useQuery } from "@tanstack/react-query";
import { creationTools, type CreationKey } from "@/features/ecommerce/creation-tools";
import { BookmarkPlus, Download } from "lucide-react";
import { useState, useContext, useEffect, type ReactNode } from "react";
import { normalizeImageTaskResult } from "@/features/generation/api/image-task-result";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { downloadMedia } from "@/features/storage/services/media-download";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { listProductImages, type ProductImageInput } from "@/services/api/ecommerce";
import { cancelAiTask, type ServerAiTask } from "@/services/api/server";
import { WorkView, EmptyWorks } from "./work-panels";
import { restorePhoto } from "./product-library";
import Link from "@/shared/lib/team-navigation";

export const historyKey = () => [teamStorageKey("ecommerceRuns")];

type BackgroundAction = { onBase?: (storageKey: string) => void };

export function ProductResults({ task, toolKey, onBase }: { task: ServerAiTask; toolKey: CreationKey } & BackgroundAction) {
    const title = creationTools.find(item => item.key === toolKey)!.name;
    const [error, setError] = useState("");
    const addAsset = useAssetStore(state => state.addAsset);
    const assets = useAssetStore(state => state.assets);
    if (task.status !== "success") {
        return <p role="status" className="text-sm">{task.errorMessage || ({ pending: "排队中", running: "生成中 " + task.progress + "%", failed: "生成失败", canceled: "已取消" })[task.status]}</p>;
    }
    let images;
    try {
        images = normalizeImageTaskResult(task.resultData, () => task.id);
    } catch {
        return <p role="alert">任务没有返回可用图片</p>;
    }
    return <>
        {images.map((image, index) => (
            <div key={index} className="relative">
                <a href={image.dataUrl} target="_blank" rel="noreferrer"><img src={image.dataUrl} alt={title + " " + (index + 1)} className="mx-auto max-h-[58vh] w-full rounded-lg object-contain" /></a>
                {image.storageKey && onBase && <button className="absolute top-2 left-2 cursor-pointer rounded-md bg-[var(--studio-panel)] p-2 text-xs!" onClick={() => onBase(image.storageKey!)}>用作海报底图</button>}
                {image.storageKey && <details className="absolute bottom-2 left-2 rounded-lg bg-[var(--studio-panel)] p-2 text-xs">
                    <summary className="cursor-pointer">继续处理</summary>
                    <div className="mt-2 grid gap-2">{creationTools.filter(item => item.key !== toolKey).map(item =>
                        <Link key={item.key} href={"/ecommerce/tools/" + item.key + "?source=" + encodeURIComponent(image.storageKey!)}>{item.name}</Link>
                    )}</div>
                </details>}
                <button type="button" aria-label="保存到素材库" title="保存到素材库"
                    className="absolute right-12 bottom-2 cursor-pointer rounded-full bg-[var(--studio-panel)] p-2 disabled:opacity-50"
                    disabled={assets.some(asset => asset.metadata?.ecommerceTask === task.id && asset.metadata?.imageIndex === index)}
                    onClick={() => addAsset({
                        kind: "image", title: title + " " + (index + 1), source: "电商工具箱", coverUrl: "", tags: [],
                        data: { ...image, width: image.width || 0, height: image.height || 0, bytes: image.bytes || 0, mimeType: image.mimeType || "image/png" },
                        metadata: { ecommerceTask: task.id, imageIndex: index },
                    })}><BookmarkPlus className="size-4" /></button>
                <button type="button" aria-label="下载图片" className="absolute right-2 bottom-2 cursor-pointer rounded-full bg-[var(--studio-panel)] p-2" onClick={() => {
                    const extension = image.mimeType?.split("/")[1] || "png";
                    void downloadMedia(image, title + "-" + (index + 1) + "." + extension).catch(reason => setError(reason.message));
                }}><Download className="size-4" /></button>
            </div>
        ))}
        {error && <p role="alert">{error}</p>}
    </>;
}

const states: Record<string, string> = { "": "全部", running: "进行中", success: "已完成", failed: "失败", canceled: "已取消", waiting: "待继续" };

export function WorkList({ status, page, data, error, change, children, sets = false }: {
    status: string; page: number; data?: { total: number; active: number }; error: Error | null;
    change: (value: { status: string; page: number }) => void; children: ReactNode; sets?: boolean;
}) {
    const { setActive } = useContext(WorkView);
    useEffect(() => setActive(data?.active || 0), [data?.active, setActive]);
    useEffect(() => {
        if (data && page > 1 && data.total <= (page - 1) * 20) change({ status, page: page - 1 });
    }, [page, status, data, change]);
    return <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="studio-title font-semibold">{sets ? "套图作品" : "图片作品"} · {data?.total ?? "…"}</h2>
            <div className="flex flex-wrap gap-1">
                {Object.keys(states).filter(key => sets || key !== "waiting").map(key =>
                    <button key={key} aria-pressed={key === status} onClick={() => change({ status: key, page: 1 })}
                        className="rounded-full px-2.5 py-2 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-semibold aria-pressed:text-[var(--studio-action)]!">
                        {states[key]}{key === "running" && data?.active ? " " + data.active : ""}
                    </button>)}
            </div>
        </div>
        {error ? <p role="alert">{error.message}</p> : !data ? <p>正在读取作品…</p> : !data.total ?
            <EmptyWorks text={status ? "没有符合条件的作品" : "生成后，作品会显示在这里"} /> : children}
        {data && data.total > 20 && <div className="my-4 flex items-center justify-center gap-4">
            <button className="p-2 disabled:opacity-40" disabled={page <= 1} onClick={() => change({ status, page: page - 1 })}>上一页</button>
            {page} / {Math.ceil(data.total / 20)}
            <button className="p-2 disabled:opacity-40" disabled={page * 20 >= data.total} onClick={() => change({ status, page: page + 1 })}>下一页</button>
        </div>}
    </>;
}

function TaskProgress({ task, refresh }: { task: ServerAiTask; refresh: () => void }) {
    const [now, setNow] = useState(Date.now);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    const seconds = Math.max(0, Math.floor((now - Date.parse(task.createdAt)) / 1000));
    const sent = !!task.providerRequestSent;
    return <div className="flex min-h-52 flex-col items-center justify-center gap-3 rounded-lg bg-[var(--studio-primary-soft)] p-4">
        <strong>{task.status === "pending" ? "排队中" : "生成中 · " + task.progress + "%"}</strong>
        <progress className="w-3/4 accent-[var(--studio-action)]" value={task.progress} max={100} />
        {Number.isFinite(seconds) && <span className="text-xs">已用时 {Math.floor(seconds / 60)} 分 {seconds % 60} 秒</span>}
        <button disabled={busy} onClick={async () => {
            if (!window.confirm(sent ? "已发送给供应商，取消将放弃退款。确认取消？" : "确认取消生成？")) return;
            setBusy(true);
            try { await cancelAiTask(task.id, { forfeitRefund: sent }); }
            catch (reason) { setError((reason as Error).message); }
            finally { setBusy(false); refresh(); }
        }}>取消生成</button>
        {error && <p role="alert">{error}</p>}
    </div>;
}

function OriginalPhoto({ storageKey }: { storageKey: string }) {
    const { data, error } = useQuery({ queryKey: [teamStorageKey("originalPhoto"), storageKey], queryFn: () => restorePhoto(storageKey) });
    return data ? <img className="max-h-[58vh] w-full object-contain" alt="商品原图" src={data.url} /> : <p>{error?.message || "正在读取原图…"}</p>;
}

export function ProductHistory({ toolKey, onReuse, onBase, busy }: { toolKey?: CreationKey; onReuse?: (input: ProductImageInput) => void; busy?: boolean } & BackgroundAction) {
    const [{ status, page }, change] = useState({ status: "", page: 1 });
    const [original, setOriginal] = useState("");
    const { edit } = useContext(WorkView);
    const { data, error, refetch } = useQuery({
        queryKey: [...historyKey(), toolKey, status, page], queryFn: () => listProductImages(toolKey, status, page),
        refetchInterval: query => query.state.data?.active ? 5000 : false,
    });
    const cards = <div className={"grid items-start gap-3 " + (toolKey ? "@min-[520px]:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3")}>
        {data?.items.map(({ task, input }) => (
            <article key={task.id} className="min-w-0 space-y-3 break-words rounded-xl bg-[var(--studio-surface)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <strong>{creationTools.find(item => item.key === input.toolKey)?.name} · {input.options["目标色"] || input.options["模式"] || input.size}</strong>
                    <time dateTime={task.createdAt} className="text-[var(--studio-muted)]">
                        {new Date(task.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                    </time>
                </div>
                {task.status === "pending" || task.status === "running" ? <TaskProgress task={task} refresh={refetch} /> :
                    original === task.id ? <OriginalPhoto storageKey={input.storageKeys[0]} /> :
                    <ProductResults task={task} toolKey={input.toolKey} onBase={onBase} />}
                <div className="flex flex-wrap justify-between gap-3 text-sm">
                    {onReuse ? <button disabled={busy} className="text-[var(--studio-action)]! disabled:opacity-50" onClick={() => { onReuse(input); edit(); }}>复用参数和原图</button>
                        : <Link className="text-[var(--studio-action)]" href={"/ecommerce/tools/" + input.toolKey + "?reuse=" + task.id}>复用参数和原图</Link>}
                    {task.status === "success" && <button onClick={() => setOriginal(original === task.id ? "" : task.id)}>{original === task.id ? "查看结果" : "查看原图"}</button>}
                </div>
            </article>
        ))}
    </div>;
    if (!toolKey) return error ? <p role="alert">{error.message}</p> : !data ? <p>正在读取记录…</p> : data.items.length ? cards : <p>制作的商品图会出现在这里。</p>;
    return <WorkList data={data} status={status} page={page} change={change} error={error}>{cards}</WorkList>;
}
