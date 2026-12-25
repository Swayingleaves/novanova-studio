"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookmarkPlus, Check, Download, ImagePlus, LoaderCircle, RefreshCw } from "lucide-react";
import { saveAs } from "file-saver";
import { nanoid } from "nanoid";
import { useRouter } from "@/shared/lib/team-navigation";
import { photoTools } from "@/features/ecommerce/photo-tools";
import { WorkPanels, EmptyWorks } from "./work-panels";
import { composeProduct, exportProduct, extractProduct, readPhoto, type ProductLayer } from "@/features/ecommerce/product-composition";
import { uploadImage } from "@/features/storage/services/image-storage";
import { useAssetStore, type ImageAsset } from "@/features/assets/stores/use-asset-store";
import { saveAsset } from "@/services/api/server-media";

const swatches = ["#c5dcd3", "#f2dfc4", "#f1c8c6", "#bed2ed", "#dad4f4", "#2e323a"];
const button = "inline-flex items-center justify-center gap-2 rounded-lg cursor-pointer px-3 py-2.5 text-sm! hover:bg-[var(--studio-surface-hover)] disabled:opacity-50 disabled:cursor-default";
const checker = "repeating-conic-gradient(var(--studio-line) 0 25%, var(--studio-surface) 0 50%) 0 / 24px 24px";

export function LocalTool({ tool }: { tool: typeof photoTools[number] }) {
    const router = useRouter();
    const mode = tool.key;
    const [works, setWorks] = useState<Blob[]>([]);
    const [layer, setLayer] = useState<ProductLayer>();
    const [color, setColor] = useState(swatches[0]);
    const [custom, setCustom] = useState<HTMLCanvasElement>();
    const [compare, setCompare] = useState(false);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [saved, setSaved] = useState(false);
    const [filename, setFilename] = useState("");
    const preview = useRef<HTMLDivElement>(null);
    const controller = useRef<AbortController | null>(null);
    const background = mode === "cutout" ? null : mode === "whiteBackground" ? "#ffffff" : custom || color;
    const title = photoTools.find(item => item.key === mode)!.name;

    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => {
        if (!preview.current) return;
        if (!layer) {
            preview.current.replaceChildren();
            return;
        }
        const canvas = compare ? layer.original : composeProduct(layer.foreground, background);
        canvas.className = "max-h-[42vh] max-w-full object-contain";
        canvas.setAttribute("aria-label", compare ? "原图" : title + "预览");
        preview.current.replaceChildren(canvas);
    }, [layer, compare, background, title]);

    async function perform(status: string, action: (signal: AbortSignal) => Promise<void>) {
        if (controller.current) return;
        const active = new AbortController();
        controller.current = active;
        setBusy(status);
        setError("");
        try {
            await action(active.signal);
        } catch (reason) {
            if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : "处理失败，请重试");
        } finally {
            controller.current = null;
            if (!active.signal.aborted) setBusy("");
        }
    }

    function load(file?: File) {
        void perform("识别商品主体", async signal => {
            let source: Blob;
            if (file) source = file;
            else {
                const response = await fetch("/ecommerce/" + tool!.sample + ".webp", { signal });
                if (!response.ok) throw new Error("示例图片加载失败");
                source = await response.blob();
            }
            const original = await readPhoto(source);
            signal.throwIfAborted();
            // 识别成功后一次替换，失败时保留上一张可用结果及文件名。
            const next = await extractProduct(original, signal, true);
            setFilename(file?.name || "示例 · " + tool!.product);
            setLayer(next);
            setSaved(false);
            setCompare(false);
        });
    }

    function output(target: "download" | "asset" | "main" | "session", result?: Blob) {
        if (!layer) return;
        void perform(target === "download" || target === "session" ? "导出图片" : "上传结果", async signal => {
            const blob = result || await exportProduct(composeProduct(layer.foreground, background));
            signal.throwIfAborted();
            if (target === "session") return setWorks(items => [blob, ...items]);
            if (target === "download") return saveAs(blob, title + ".png");
            const uploaded = await uploadImage(blob, { compress: false });
            signal.throwIfAborted();
            if (target === "main") {
                router.push("/ecommerce/tools/productImage?source=" + encodeURIComponent(uploaded.storageKey));
                return;
            }
            const now = new Date().toISOString();
            const asset: ImageAsset = {
                id: nanoid(), kind: "image", title, coverUrl: "", tags: [], source: "电商工具箱",
                createdAt: now, updatedAt: now, data: { ...uploaded, dataUrl: uploaded.url },
            };
            await saveAsset(asset);
            useAssetStore.setState(state => ({ assets: [asset, ...state.assets.filter(item => item.id !== asset.id)] }));
            if (!result) setSaved(true);
        });
    }

    return <WorkPanels works={<>
        <h2 className="mb-4 font-semibold">本次作品 · {works.length}</h2>
        <p className="mb-4 text-xs text-[var(--studio-muted)]">仅在本次工作台内保留，离开或刷新前请下载或保存到素材库。</p>
        {!works.length && <EmptyWorks text="点击「保存到本次作品」收集处理结果" />}
        <div className="grid gap-3 @lg:grid-cols-2">{works.map((blob, index) =>
            <LocalResult key={works.length - index} blob={blob} title={title} busy={!!busy} onSave={() => output("asset", blob)} />)}</div>
    </>}>
        <div className="min-h-0 flex-1 overflow-auto">
                    <section className="min-w-0">
                        <div className="relative grid min-h-52 place-items-center rounded-lg bg-[var(--studio-surface-raised)] p-3 md:min-h-[38vh]" style={{ background: layer && !compare && !background ? checker : undefined }}>
                            <div ref={preview} className="grid w-full min-w-0 place-items-center" />
                            {!layer && <img alt={"示例 · " + tool.product} className="absolute max-h-[90%] max-w-[90%] rounded-lg object-contain" src={"/ecommerce/" + tool.sample + ".webp"} />}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 truncate">{layer ? filename + " · " + layer.original.width + " × " + layer.original.height : "示例 · " + tool.product}</span>
                            {layer && <button className={button} aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? "查看结果" : "查看原图"}</button>}
                        </div>

                    </section>
        </div>
        <div className="workbench-composer">
            <div className="workbench-inputs"><fieldset disabled={!!busy} className="flex flex-wrap items-center gap-3">
                        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-[var(--studio-line-strong)] grow p-3 text-sm focus-within:ring-2"
                            onDragOver={event => event.preventDefault()} onDrop={event => {
                                event.preventDefault();
                                if (event.dataTransfer.files.length === 1) load(event.dataTransfer.files[0]);
                                else setError("请一次选择一张商品图");
                            }}>
                            <ImagePlus size={24} />{layer ? "更换商品图" : "选择商品图"}
                            <span className="text-xs text-[var(--studio-muted)]">PNG、JPEG、WebP</span>
                            <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={event => {
                                const file = event.target.files?.[0];
                                if (file) load(file);
                                event.target.value = "";
                            }} />
                        </label>
                        {!layer && <button className={button} onClick={() => load()}>使用示例</button>}
                        {layer?.transparentSource && <button className={button} onClick={() => void perform("识别商品主体", async signal => {
                            setLayer(await extractProduct(layer.original, signal, false));
                            setSaved(false);
                            setCompare(false);
                        })}><RefreshCw size={16} />已沿用原图透明区域，重新识别</button>}
                        {mode === "replaceBackground" && <>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                {swatches.map(swatch => <button key={swatch} aria-label={"背景色 " + swatch} title={swatch} aria-pressed={!custom && color === swatch} style={{ background: swatch }} className="size-8 cursor-pointer rounded-full aria-pressed:ring-2 aria-pressed:ring-[var(--studio-action)] aria-pressed:ring-offset-2" onClick={() => {
                                    setCustom(undefined);
                                    setColor(swatch);
                                    setCompare(false);
                                    setSaved(false);
                                }} />)}
                                <input aria-label="自定义背景色" type="color" value={color} className="size-9 cursor-pointer" onChange={event => {
                                    setCustom(undefined); setColor(event.target.value); setSaved(false); setCompare(false);
                                }} />
                            </div>
                            <label className={button + " border border-[var(--studio-line)] focus-within:ring-2"}>
                                <ImagePlus size={16} />{custom ? "更换背景图片" : "上传背景图片"}
                                <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    if (file) void perform("读取背景", async () => {
                                        setCustom(await readPhoto(file)); setCompare(false); setSaved(false);
                                    });
                                }} />
                            </label>
                        </>}
                        <p className="text-xs text-[var(--studio-muted)]">本机处理 · 不消耗积分</p>
                        {error && <p role="alert" className="break-words text-sm">{error}</p>}
                        {busy && <p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle className="animate-spin" size={16} />{busy}…</p>}

            </fieldset></div>
                        <fieldset disabled={!layer || !!busy || compare} className="flex flex-wrap justify-end gap-1">
                            <button className={button} onClick={() => output("session")}>保存到本次作品</button>
                            <button className={button} disabled={saved} onClick={() => output("asset")}>{saved ? <Check size={16} /> : <BookmarkPlus size={16} />}{saved ? "已保存" : "保存到素材库"}</button>
                            <button className={button} onClick={() => output("main")}><ArrowUpRight size={16} />制作主图</button>
                            <button className={button + " bg-[var(--studio-action)] text-[var(--studio-action-foreground)]! hover:bg-[var(--studio-action-hover)]!"} onClick={() => output("download")}><Download size={16} />导出 PNG</button>
                        </fieldset>

        </div>
    </WorkPanels>;
}

function LocalResult({ blob, title, busy, onSave }: { blob: Blob; title: string; busy: boolean; onSave: () => void }) {
    const [url, setUrl] = useState("");
    useEffect(() => {
        const preview = URL.createObjectURL(blob);
        setUrl(preview);
        return () => URL.revokeObjectURL(preview);
    }, [blob]);
    return <article className="rounded-lg bg-[var(--studio-surface)] p-2">
        {url && <a href={url} target="_blank" rel="noreferrer"><img alt={title} src={url} className="aspect-square w-full object-contain" style={{ background: checker }} /></a>}
        <div className="flex flex-wrap justify-between">
            <button className={button} onClick={() => saveAs(blob, title + ".png")}>下载</button>
            <button disabled={busy} className={button} onClick={onSave}>保存到素材库</button>
        </div>
    </article>;
}
