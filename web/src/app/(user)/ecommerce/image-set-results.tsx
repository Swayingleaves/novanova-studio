"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Download, Pause, RefreshCw, RotateCcw, Square, X } from "lucide-react";
import { saveAs } from "file-saver";
import { createZip } from "@/shared/lib/zip";
import { activeAttempt, imageKinds, pendingPositions, successfulVersions, totalCredits } from "@/features/ecommerce/image-set";
import { extractProduct, readPhoto, whiteProduct } from "@/features/ecommerce/product-composition";
import { normalizeImageTaskResult } from "@/features/generation/api/image-task-result";
import { getImageBlob, uploadImage } from "@/features/storage/services/image-storage";
import { downloadMedia, resolveMediaBlob } from "@/features/storage/services/media-download";
import { applyAiWatermark } from "@/features/watermark/lib/apply-watermark";
import { useWatermarkStore } from "@/features/watermark/stores/use-watermark-store";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { confirmMainImage, getImageSet, quoteRemainingItems, stopImageSet, submitImageSetItem,
    type ImageSetAttempt, type ImageSetProgress } from "@/services/api/ecommerce";
import { cancelAiTask } from "@/services/api/server";
import { restorePhoto } from "./product-library";
import { ProductResults } from "./product-history";

const button = "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-2 hover:bg-[var(--studio-surface-hover)] disabled:cursor-default disabled:opacity-50";
const primary = "inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-action)] px-3 py-2 text-[var(--studio-action-foreground)]! disabled:opacity-50";

/** 串行受理，断开时不替用户重试。下一次由服务端进度确定未提交的位置。 */
export async function submitPositions(progress: ImageSetProgress, positions: number[], prices: number[], signal: AbortSignal, notify: (value: string) => void) {
    const { setId, plan } = progress.record;
    let foreground: HTMLCanvasElement | undefined;
    for (const position of positions) {
        if (signal.aborted) return;
        const item = plan.items[position - 1];
        const attempt = progress.attempts.filter(entry => entry.position === position).length + 1;
        notify("正在处理第 " + position + " 张" + imageKinds[item.kind]);
        let whiteKey: string | undefined;
        if (item.kind === "white") {
            if (!foreground) {
                const original = await getImageBlob(plan.input.storageKeys[0]);
                if (!original) throw new Error("原图无法读取。");
                const photo = await readPhoto(original);
                if (signal.aborted) return;
                foreground = (await extractProduct(photo, signal, true)).foreground;
            }
            const blob = await whiteProduct(foreground, item.size, plan.input.resolution);
            if (signal.aborted) return;
            whiteKey = (await uploadImage(blob, { compress: false })).storageKey;
        }
        if (signal.aborted) return;
        await submitImageSetItem({ setId, position, attempt, requestId: crypto.randomUUID(), credits: prices[position - 1], whiteKey });
    }
}

function WhiteResult({ storageKey }: { storageKey: string }) {
    const image = useQuery({ queryKey: [teamStorageKey("ecommerceWhite"), storageKey], queryFn: () => restorePhoto(storageKey) });
    const [error, setError] = useState("");
    return <>
        {image.data && <a href={image.data.url} target="_blank" rel="noreferrer"><img alt="白底图结果" src={image.data.url} className="mx-auto max-h-[46vh] w-full rounded-lg object-contain" /></a>}
        <button className={button} onClick={() => void downloadMedia({ storageKey }, "白底图.png").catch(reason => setError(reason.message))}><Download size={15} />下载图片</button>
        {(error || image.error) && <p role="alert">{error || image.error?.message}</p>}
    </>;
}

async function downloadSet(progress: ImageSetProgress, versions: ImageSetAttempt[], signal: AbortSignal) {
    const settings = await useWatermarkStore.getState().requestChoice();
    const files = [];
    for (const version of versions) {
        if (signal.aborted) return;
        const media = version.whiteKey ? { storageKey: version.whiteKey }
            : normalizeImageTaskResult(version.task?.resultData, () => version.requestId)[0];
        const blob = await resolveMediaBlob(media);
        const data = settings.removeWatermark ? blob : await applyAiWatermark(blob);
        const kind = progress.record.plan.items[version.position - 1].kind;
        const extension = data.type.split("/")[1];
        if (!data.type.startsWith("image/") || !extension) throw new Error("无法识别第 " + version.position + " 张图片的格式。");
        files.push({ name: String(version.position).padStart(2, "0") + "-" + imageKinds[kind] + "-第" + version.attempt + "版." + extension, data });
    }
    const archive = await createZip(files);
    if (!signal.aborted) saveAs(archive, "商品套图.zip");
}

export function ImageSetResults({ setId, submitting, onRetry }: { setId: string; submitting: boolean; onRetry: () => void }) {
    const client = useQueryClient();
    const historyKey = [teamStorageKey("ecommerceImageSets")];
    const query = useQuery({
        queryKey: [...historyKey, setId], queryFn: () => getImageSet(setId),
        refetchInterval: query => submitting || query.state.data?.attempts.some(activeAttempt) ? 3000 : false,
    });
    const [selection, setSelection] = useState<Record<number, number>>({});
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const running = useRef<AbortController | null>(null);
    useEffect(() => () => running.current?.abort(), []);
    const progress = query.data;
    if (!progress) return <p role="status">{query.error?.message || "正在读取套图…"} <button className={button} onClick={() => void query.refetch()}>刷新</button></p>;
    const { record, attempts } = progress;
    const { plan, selectedAttempt, stopped } = record;
    const waiting = !!plan.mainPosition && !selectedAttempt;
    const pending = pendingPositions(progress);
    const rows = plan.items.map((item, index) => {
        const position = index + 1;
        const latest = attempts.filter(entry => entry.position === position).at(-1);
        const versions = successfulVersions(progress, position);
        const version = versions.find(entry => entry.attempt === selection[position]) || versions[0];
        const main = position === plan.mainPosition;
        return { item, position, latest, versions, version, main };
    });
    const available = rows.flatMap(row => row.version ? [row.version] : []);
    const busy = submitting || !!status;
    async function perform(label: string, action: (signal: AbortSignal) => Promise<void>) {
        if (running.current) return;
        const controller = new AbortController();
        running.current = controller;
        setStatus(label);
        setError("");
        try { await action(controller.signal); }
        catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message); }
        finally {
            await query.refetch();
            void client.invalidateQueries({ queryKey: [...historyKey, "list"] });
            running.current = null;
            setStatus("");
        }
    }

    async function submit(positions: number[], signal: AbortSignal) {
        onRetry();
        const prices = await quoteRemainingItems(setId);
        if (signal.aborted) return;
        const total = totalCredits(prices, positions);
        const detail = positions.map(position => "第 " + position + " 张" + imageKinds[plan.items[position - 1].kind] + " · " + prices[position - 1] + " 积分").join("\n");
        if (!window.confirm(detail + "\n本次预计 " + total + " 积分，确认提交？")) return;
        await submitPositions(progress!, positions, prices, signal, setStatus);
        setSelection(current => Object.fromEntries(Object.entries(current).filter(([key]) => !positions.includes(Number(key)))));
    }

    function cancel(version: ImageSetAttempt) {
        const task = version.task!;
        const sent = !!task.providerRequestSent;
        if (window.confirm(sent ? "此任务已发送给供应商，取消将放弃退款。确认取消？" : "确认取消这张图的生成？")) {
            void perform("正在取消", async () => { await cancelAiTask(task.id, { forfeitRefund: sent }); });
        }
    }

    return <section className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto font-medium">{plan.input.details?.name || "商品套图"} · 已出图 {available.length} / {rows.length}
                {stopped ? " · 已停止" : waiting && available.length > 0 ? " · 待确认主视觉" : ""}</h2>
            <button title="刷新进度" className={button} disabled={busy} onClick={() => void query.refetch()}><RefreshCw size={16} /></button>
            {!stopped && (pending.length > 0 || waiting) && <button className={button} disabled={busy} onClick={() => {
                if (window.confirm("停止后不能再提交或重做。已提交的任务继续执行，仍可单独取消。")) void perform("正在停止", async () => {
                    await stopImageSet(setId);
                });
            }}><Square size={14} />停止后续提交</button>}
            <button className={button} disabled={busy || !available.length} onClick={() => void perform("正在打包", signal => downloadSet(progress, available, signal))}><Archive size={16} />打包下载（{available.length}）</button>
            {!!pending.length && <button className={primary} disabled={busy || !!query.error} onClick={() => void perform("正在报价", signal => submit(pending, signal))}>
                继续提交 {pending.length} 张
            </button>}
        </div>
        {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
        {status && <p role="status">{status} {status.startsWith("正在处理") && <button className={button} onClick={() => running.current?.abort()}><Pause size={15} />暂停提交</button>}</p>}
        <div className="grid gap-4 @min-[470px]:grid-cols-2">
            {rows.map(({ item, position, latest, versions, version, main }) => <article key={position} className="min-w-0 space-y-3 rounded-lg bg-[var(--studio-surface)] p-3">
                <div className="flex items-center gap-2">
                    <h3 className="mr-auto font-medium">{position} · {imageKinds[item.kind]} <span className="text-[var(--studio-muted)]">{item.size}</span></h3>
                    {main && <span className="text-xs text-[var(--studio-action)]">{selectedAttempt ? "主视觉 · 第 " + selectedAttempt + " 版" : "主视觉"}</span>}
                </div>
                {version && (version.whiteKey ? <WhiteResult storageKey={version.whiteKey} /> : <ProductResults task={version.task!} toolKey="imageSet" />)}
                {latest && latest.task && latest.task.status !== "success" && <ProductResults task={latest.task} toolKey="imageSet" />}
                {latest && !latest.task && !latest.whiteKey && <p>最新任务已清理</p>}
                {!latest && <p className="grid min-h-32 place-items-center text-[var(--studio-muted)]">{stopped ? "未提交 · 已停止" : waiting && !main ? "等待主视觉" : "未提交"}</p>}
                {item.note && <p className="text-xs break-words text-[var(--studio-muted)]">{item.note}</p>}
                <div className="flex flex-wrap items-center gap-2">
                    {versions.length > 1 && <select aria-label={"第 " + position + " 张版本"} className="rounded-md bg-[var(--studio-panel)] p-2" value={version.attempt}
                        onChange={event => setSelection({ ...selection, [position]: Number(event.target.value) })}>
                        {versions.map(entry => <option key={entry.attempt} value={entry.attempt}>第 {entry.attempt} 版</option>)}
                    </select>}
                    {latest && activeAttempt(latest) ? <button className={button} disabled={busy} onClick={() => cancel(latest)}><X size={15} />取消生成</button>
                        : !stopped && latest && !(main && selectedAttempt) && <>
                            <button className={button} disabled={busy || !!query.error} onClick={() => void perform("正在报价", signal => submit([position], signal))}><RotateCcw size={15} />重新生成</button>
                            {main && version && <button className={primary} disabled={busy || !!query.error} onClick={() => {
                                if (window.confirm("采用第 " + version.attempt + " 版作为主视觉？确认后将锁定此图，剩余图片需另行确认报价。"))
                                    void perform("正在确认", async () => { await confirmMainImage(setId, version.attempt); });
                            }}><Check size={15} />采用主视觉</button>}
                        </>}
                </div>
            </article>)}
        </div>
    </section>;
}
