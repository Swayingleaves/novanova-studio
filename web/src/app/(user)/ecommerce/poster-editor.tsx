"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, CopyPlus, Download, ImagePlus, Save, Trash2, X } from "lucide-react";
import { saveAs } from "file-saver";
import "@/features/comic-drama/components/storyboard-fonts.css";
import { getStoryboardFonts } from "@/features/comic-drama/components/storyboard-fonts";
import { exportProduct, readPhoto } from "@/features/ecommerce/product-composition";
import { applyLayout, layerNames, layoutNames, moveLayer, posterFont, posterSizes, pricePattern, renderPoster, updateCopy,
    type LayerKind, type PosterBox, type PosterDocument, type PosterLayer } from "@/features/ecommerce/poster";
import { getImageBlob, uploadImage } from "@/features/storage/services/image-storage";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { deletePosterDraft, getPosterDraft, listPosterDrafts, savePosterDraft, type PosterDraft, type ProductDetails } from "@/services/api/ecommerce";
import { field } from "./creation-options";

const button = "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm! hover:bg-[var(--studio-surface-hover)] aria-pressed:bg-[var(--studio-primary-soft)] aria-pressed:text-[var(--studio-action)]! disabled:cursor-default disabled:opacity-40";
const small = "min-w-0 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2";
const fonts = ["notoSansSc", "notoSerifSc", "lxgwWenKai"] as const;

export function PosterCopy({ sheet, editing, details, change, onBusy }: {
    sheet: PosterDocument; editing: boolean; details: ProductDetails; change: (sheet: PosterDocument) => void; onBusy: (value: boolean) => void;
}) {
    const [error, setError] = useState("");
    const text = (kind: LayerKind) => sheet.layers.find(layer => layer.kind === kind)!.text;
    const price = text("price");
    return <>
        {editing && <>
            <div className="flex flex-wrap gap-1" role="group" aria-label="海报版式">
                {(Object.keys(layoutNames) as PosterDocument["layout"][]).map(layout =>
                    <button key={layout} className={button} aria-pressed={sheet.layout === layout} onClick={() => change(applyLayout(layout, sheet))}>{layoutNames[layout]}</button>)}
            </div>
            <div className="flex items-center justify-between gap-4">
                <label className="flex min-w-0 items-center gap-2">画幅
                    <select aria-label="海报画幅" className={small} value={sheet.width + "×" + sheet.height} onChange={event => {
                        const [width, height] = event.target.value.split("×").map(Number);
                        change({ ...sheet, width, height });
                    }}>
                        {Object.entries(posterSizes).map(([key, size]) => <option value={size.join("×")} key={key}>{key} · {size.join("×")}</option>)}
                    </select>
                </label>
                <label className="flex shrink-0 items-center gap-2">底色<input className="size-8 cursor-pointer" type="color" value={sheet.background} onChange={event => change({ ...sheet, background: event.target.value })} /></label>
            </div>
        </>}
        <div className="space-y-3">
            {details.name && <button className={button} onClick={() => change(updateCopy(sheet, { title: details.name!.slice(0, 80), subtitle: details.highlights?.slice(0, 80) }))}>填入商品名称和卖点</button>}
            <label className="block">海报标题<input className={field} maxLength={80} placeholder="输入主标题" value={text("title")} onChange={event => change(updateCopy(sheet, { title: event.target.value }))} /></label>
            <label className="block">副标题<textarea rows={2} className={field} maxLength={80} placeholder="可选" value={text("subtitle")} onChange={event => change(updateCopy(sheet, { subtitle: event.target.value }))} /></label>
            <label className="block">价格（元）<input inputMode="decimal" placeholder="可选" className={field} maxLength={12} value={price} onChange={event => change(updateCopy(sheet, { price: event.target.value }))} /></label>
            {price && !pricePattern.test(price) && <p role="alert">价格最多 9 位整数和 2 位小数。</p>}
        </div>
        <div className="flex items-center gap-2">
            <label className={button + " focus-within:ring-2"}><ImagePlus size={16} />{sheet.logoKey ? "更换海报标志" : "添加海报标志"}
                <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={async event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    onBusy(true);
                    setError("");
                    try { change({ ...sheet, logoKey: (await uploadImage(file, { compress: false })).storageKey }); }
                    catch (reason) { setError((reason as Error).message); }
                    finally { onBusy(false); }
                }} />
            </label>
            {sheet.logoKey && <button title="移除海报标志" aria-label="移除海报标志" className={button} onClick={() => change({ ...sheet, logoKey: undefined })}><X size={15} /></button>}
        </div>
        {error && <p role="alert">{error}</p>}
    </>;
}

async function readImage(key: string) {
    const blob = await getImageBlob(key);
    if (!blob) throw new Error("海报素材不可用，请检查原图和标志。");
    return readPhoto(blob);
}

export function PosterEditor({ draft, onChange, onOpen, busy, onBusy }: {
    draft: PosterDraft; onChange: (draft: PosterDraft) => void; onOpen: (draft: PosterDraft) => Promise<void>;
    busy: boolean; onBusy: (value: boolean) => void;
}) {
    const sheet = draft.document;
    const client = useQueryClient();
    const listKey = [teamStorageKey("ecommercePosterDrafts")];
    const drafts = useQuery({ queryKey: listKey, queryFn: listPosterDrafts });
    const canvas = useRef<HTMLCanvasElement>(null);
    const [selected, setSelected] = useState<LayerKind>("title");
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const [renderError, setRenderError] = useState("");
    const [rendered, setRendered] = useState("");
    const [sizes, setSizes] = useState<Partial<Record<LayerKind, number>>>({});
    const [boxes, setBoxes] = useState<PosterBox[]>([]);
    const drag = useRef<{ layer: PosterLayer; left: number; top: number; height: number } | null>(null);
    const signature = JSON.stringify(sheet);
    const [savedSignature, setSavedSignature] = useState("");
    const layer = sheet.layers.find(item => item.kind === selected)!;
    const index = sheet.layers.indexOf(layer);
    const text = selected !== "base" && selected !== "logo";
    const preview = useQuery({
        queryKey: [...listKey, "images", sheet.baseKey, sheet.logoKey],
        queryFn: async () => {
            const base = sheet.baseKey ? await readImage(sheet.baseKey) : await readPhoto(await (await fetch("/ecommerce/bouquet.webp")).blob());
            const logo = sheet.logoKey ? await readImage(sheet.logoKey) : undefined;
            return { base, logo };
        },
        retry: false, staleTime: Infinity, gcTime: 0,
    });

    useEffect(() => {
        let active = true;
        setRendered("");
        setRenderError("");
        const images = preview.data;
        if (!images) return;
        const doc = sheet.baseKey ? sheet : updateCopy(sheet, {
            title: sheet.layers.find(item => item.kind === "title")?.text || "春日花礼",
            subtitle: sheet.layers.find(item => item.kind === "subtitle")?.text || "把春天带回家",
        });
        // 等待真实字体可用后再绘制，避免导出时字体和换行发生变化。
        const required = new Set(doc.layers.filter(item => item.text).map(posterFont));
        void Promise.all([...required].map(async font => {
            if (!(await document.fonts.load(font)).length) throw new Error("海报字体加载失败");
        })).then(() => {
            if (!active || !canvas.current) return;
            const result = renderPoster(canvas.current, doc, images.base, images.logo);
            setBoxes(result.boxes);
            setSizes(result.sizes);
            if (result.overflow.length) setRenderError(result.overflow.join("、") + "超出可用区域，请调整位置、宽度或缩短文案。");
            setRendered(signature);
        }).catch(reason => { if (active) setRenderError(reason.message); });
        return () => { active = false; };
    }, [signature, preview.data]);

    function patch(patch: Partial<PosterLayer>) {
        const layers = sheet.layers.map(item => item.kind === selected ? { ...item, ...patch } : item);
        onChange({ ...draft, document: { ...sheet, layers } });
        setNotice("");
    }

    function reorder(direction: number) {
        const layers = [...sheet.layers];
        layers.splice(index, 1);
        layers.splice(index + direction, 0, layer);
        onChange({ ...draft, document: { ...sheet, layers } });
    }

    async function perform(action: () => Promise<void>) {
        setError("");
        setNotice("");
        onBusy(true);
        try { await action(); }
        catch (reason) { setError((reason as Error).message); }
        finally { onBusy(false); }
    }

    async function save(copy: boolean) {
        const summary = await savePosterDraft(copy ? { ...draft, draftId: undefined, version: 0 } : draft);
        onChange({ ...draft, ...summary });
        await client.invalidateQueries({ queryKey: listKey });
        setSavedSignature(JSON.stringify([draft.name, sheet]));
        setNotice("草稿已保存 · 版本 " + summary.version);
    }

    async function open(id: string) {
        if (sheet.baseKey && !window.confirm("打开草稿将替换当前内容。确认继续？")) return;
        const restored = await getPosterDraft(id);
        await onOpen(restored);
        setSelected("title");
        setSavedSignature(JSON.stringify([restored.name, restored.document]));
        setNotice("已打开草稿 · 版本 " + restored.version);
    }

    const price = sheet.layers.find(item => item.kind === "price")!.text;
    const ready = !!sheet.baseKey && !!preview.data && rendered === signature && !renderError && (!price || pricePattern.test(price));
    const problem = error || preview.error?.message || drafts.error?.message || renderError;
    return <fieldset disabled={busy} className="min-w-0 space-y-3 self-start text-sm">
        <div className="flex flex-wrap items-center gap-2">
            <select aria-label="打开海报草稿" className={small + " basis-36 grow sm:max-w-48"} value="" onChange={event => void perform(() => open(event.target.value))}>
                <option disabled value="">我的草稿（{drafts.data?.length || 0}）</option>
                {drafts.data?.map(item => <option key={item.draftId} value={item.draftId}>{item.name} · {item.version}</option>)}
            </select>
            <input aria-label="草稿名称" placeholder="草稿名称" maxLength={100} className={small + " basis-36 grow"} value={draft.name} onChange={event => onChange({ ...draft, name: event.target.value })} />
            <button title="保存草稿" className={button} disabled={!ready || !draft.name.trim()} onClick={() => void perform(() => save(false))}><Save size={16} />保存草稿</button>
            {draft.draftId && <>
                <button title="另存为新草稿" aria-label="另存为新草稿" className={button} disabled={!ready || !draft.name.trim()} onClick={() => void perform(() => save(true))}><CopyPlus size={16} /></button>
                <button className={button} title="删除草稿" aria-label="删除草稿" onClick={() => void perform(async () => {
                    if (!window.confirm("删除这份草稿？当前画布仍可编辑。")) return;
                    await deletePosterDraft(draft.draftId!, draft.version);
                    onChange({ ...draft, draftId: undefined, version: 0 });
                    await client.invalidateQueries({ queryKey: listKey });
                    setNotice("已删除草稿");
                })}><Trash2 size={16} /></button>
            </>}
            <button className={button + " bg-[var(--studio-action)] text-[var(--studio-action-foreground)]! hover:bg-[var(--studio-action-hover)]!"} disabled={!ready}
                onClick={() => void perform(async () => saveAs(await exportProduct(canvas.current!), (draft.name.trim() || "营销海报") + ".png"))}><Download size={16} />导出 PNG</button>
        </div>
        {problem && <p role="alert">{problem}</p>}
        {notice && <p role="status">{draft.draftId && savedSignature !== JSON.stringify([draft.name, sheet]) ? "有未保存的更改" : notice}</p>}
        <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-lg bg-[var(--studio-surface-raised)] p-3">
            {preview.isPending && <p>正在载入素材…</p>}
            <canvas ref={canvas} aria-label="海报预览" className="block max-h-[57vh] max-w-full touch-none" hidden={!preview.data} style={{ cursor: sheet.baseKey ? "move" : "default" }}
                onPointerDown={event => {
                    if (!sheet.baseKey || busy || event.button !== 0 || !event.isPrimary) return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    const x = (event.clientX - rect.left) / rect.width * sheet.width;
                    const y = (event.clientY - rect.top) / rect.height * sheet.height;
                    const hit = [...boxes].reverse().find(box => x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height);
                    if (!hit) return;
                    setSelected(hit.kind);
                    drag.current = { layer: sheet.layers.find(item => item.kind === hit.kind)!, left: event.clientX, top: event.clientY, height: hit.height / sheet.height * 1000 };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={event => {
                    const start = drag.current;
                    if (!start || !event.isPrimary || busy) return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    patch(moveLayer(start.layer, (event.clientX - start.left) / rect.width * 1000, (event.clientY - start.top) / rect.height * 1000, start.height));
                }}
                onLostPointerCapture={() => { drag.current = null; }} />
            <span className="text-xs text-[var(--studio-muted)]">{!sheet.baseKey && "示例素材 · "}{sheet.width} × {sheet.height} · 0 积分</span>
        </div>
        <div className="flex flex-wrap items-center gap-1 max-sm:[&>button]:px-2!" role="group" aria-label="图层">
            {sheet.layers.map(item => <button key={item.kind} className={button} aria-pressed={item === layer} onClick={() => setSelected(item.kind)}>{layerNames[item.kind]}</button>)}
            <button disabled={index === 4} className={button} title="上移一层" aria-label="上移一层" onClick={() => reorder(1)}><ArrowUp size={16} /></button>
            <button disabled={!index} className={button} title="下移一层" aria-label="下移一层" onClick={() => reorder(-1)}><ArrowDown size={16} /></button>
        </div>
        {text && <div className="flex flex-wrap items-center gap-2">
            <select aria-label="字体" className={small} value={layer.font} onChange={event => patch({ font: event.target.value as PosterLayer["font"] })}>
                {fonts.map(font => <option key={font} value={font}>{getStoryboardFonts()[font].label}</option>)}
            </select>
            <label className="flex items-center gap-2">字号上限<input key={[selected,draft.draftId,layer.fontSize].join("-")} className={small + " w-20"} type="number" min={12} max={240} defaultValue={layer.fontSize} onBlur={event => {
                const size = Math.max(12, Math.min(240, Math.round(Number(event.target.value))));
                event.target.value = String(size);
                if (size !== layer.fontSize) patch({ fontSize: size });
            }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
            {sizes[selected] && sizes[selected] !== layer.fontSize && <span className="text-xs text-[var(--studio-muted)]">适配至 {sizes[selected]} px</span>}
            <input type="color" aria-label="文字颜色" value={layer.color} className="size-8 cursor-pointer" onChange={event => patch({ color: event.target.value })} />
            <button className={button} aria-pressed={layer.bold} title="加粗" aria-label="加粗" onClick={() => patch({ bold: !layer.bold })}><Bold size={16} /></button>
            {([["left", "左对齐", AlignLeft], ["center", "居中", AlignCenter], ["right", "右对齐", AlignRight]] as const).map(([alignment, label, Icon]) =>
                <button className={button} key={alignment} title={label} aria-label={label} aria-pressed={layer.alignment === alignment} onClick={() => patch({ alignment })}><Icon size={16} /></button>)}
        </div>}
        <div className="grid grid-cols-3 gap-3">
            {(["width","x","y"] as const).map(key => <label className="block" key={key}>{({ width: "宽度", x: "水平", y: "垂直" })[key]} · {layer[key] / 10}%
                <input type="range" className="block w-full min-w-0 cursor-pointer accent-[var(--studio-action)]" min={key === "width" ? 10 : 0} max={key === "x" ? 1000 - layer.width : key === "y" ? 999 : 1000}
                    value={layer[key]} onChange={event => {
                        const value = Number(event.target.value);
                        patch(key === "width" ? { width: value, x: Math.min(layer.x, 1000 - value) } : { [key]: value });
                    }} /></label>)}
        </div>
    </fieldset>;
}
