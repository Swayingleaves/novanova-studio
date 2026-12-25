"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, X } from "lucide-react";
import { TemplateGallery, WorkPanels } from "./work-panels";
import { uploadImage } from "@/features/storage/services/image-storage";
import { EcommerceImageSettings } from "./image-settings";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { generateProductImage, getProductImageTool, quoteProductImage, listProductImages, listProducts, type Product, type PosterDraft, type Photo, type ProductImageInput } from "@/services/api/ecommerce";
import { waitAiTask, type ServerAiTask } from "@/services/api/server-ai-task";
import { historyKey, ProductHistory } from "./product-history";

import { creationTools, defaultElements, type CreationKey } from "@/features/ecommerce/creation-tools";
import { ColorOptions, DesignOptions, StudioOptions } from "./creation-options";
import { ProductAssetPicker, ProductLibrary, productsKey, restorePhoto } from "./product-library";
import { PosterCopy, PosterEditor } from "./poster-editor";
import { applyLayout, posterOptions, pricePattern, updateCopy } from "@/features/ecommerce/poster";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import { LocalEditor } from "./local-editor";

export function CreationTool({ toolKey }: { toolKey: CreationKey }) {
    const { data: tool, error: loadError } = useQuery({ queryKey: ["productImageTool", toolKey], queryFn: () => getProductImageTool(toolKey) });
    const sample = creationTools.find(item => item.key === toolKey)!.sample;
    const protect = toolKey === "productImage" || toolKey === "studio";
    const recolor = toolKey === "recolor";
    const poster = toolKey === "poster";
    const [posterMode, setPosterMode] = useState<"分层编辑" | "底图" | "整图">("分层编辑");
    const [draft, setDraft] = useState<PosterDraft>(() => ({ name: "未命名海报", version: 0, document: applyLayout("launch") }));
    const editing = poster && posterMode === "分层编辑";
    const reference = toolKey === "referenceDesign";
    const [file, setFile] = useState<File>();
    const [local, setLocal] = useState(false);
    const [special, setSpecial] = useState<Record<string, string>>(reference ? defaultElements : {});
    const [colors, setColors] = useState<string[]>(["#c94644"]);
    const [design, setDesign] = useState<Photo>();
    const [archive, setArchive] = useState<Product>({ version: 0, profile: { details: {}, storageKeys: [] } });
    const client = useQueryClient();
    const config = useEffectiveConfig();
    const settings = tool?.settings;
    const models = config.imageModels.filter(model => (!settings?.models.length || settings.models.includes(model))
        && config.modelCapabilities.some(item => item.model === model && item.capabilities.includes("image-to-image")));
    const [photos, setPhotos] = useState<Photo[]>([]);
    const [options, setOptions] = useState({ templateKey: undefined as string | undefined, size: "1:1", quality: "medium", resolution: "2K", count: 1, model: "", notes: "" });
    const [error, setError] = useState("");
    const [submission, setSubmission] = useState(0);
    const [busy, setBusy] = useState(false);
    const pending = useRef<{ key: string; ids: string[] } | null>(null);
    const model = options.model || settings?.defaultModel || config.defaultImageModel || "";
    const templateKey = options.templateKey ?? settings?.templates[0]?.key ?? "";
    const product = { ...archive, profile: { ...archive.profile, storageKeys: photos.map(item => item.storageKey) } };
    const sheet = { ...draft.document, baseKey: photos[0]?.storageKey || "" };
    const parameters = poster && posterMode !== "分层编辑" ? posterOptions(sheet, posterMode) : special;
    const input: ProductImageInput = {
        ...options, model, templateKey, version: tool?.version || 0, storageKeys: product.profile.storageKeys,
        toolKey, options: parameters, logoKey: poster && posterMode === "整图" ? sheet.logoKey : undefined, designKey: design?.storageKey, details: product.profile.details,
    };
    const requests = recolor ? colors.map(color => ({ ...input, count: 1, options: { 目标色: color } })) : [input];
    const ready = Boolean(!local && !editing && settings?.enabled && photos.length && models.includes(model) && settings.templates.some(t => t.key === templateKey)
        && (!poster || posterMode !== "整图" || (parameters["标题"] && (!parameters["价格"] || pricePattern.test(parameters["价格"]))))
        && (!reference || (design && Object.keys(special).length)) && requests.length
        && !(recolor && templateKey === "detail" && !options.notes.trim()));
    const key = JSON.stringify(requests);
    const [stable, setStable] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setStable(key), 400);
        return () => clearTimeout(timer);
    }, [key]);
    useEffect(() => {
        if (!model) return;
        const nextResolution = resolveSupportedImageResolution(config.modelCosts, model, options.resolution);
        if (nextResolution !== options.resolution) {
            setOptions(previous => ({ ...previous, resolution: nextResolution }));
        }
    }, [model, options.resolution, config.modelCosts]);
    const quote = useQuery({
        queryKey: [...historyKey(), "quote", key], queryFn: () => Promise.all(requests.map(quoteProductImage)),
        enabled: ready && !busy && stable === key, retry: false, staleTime: 30000,
    });
    const canGenerate = ready && !busy && stable === key && quote.data && !quote.isFetching && !quote.error;

    async function selectProduct(item: Product) {
        setBusy(true);
        setError("");
        try {
            const restored = await Promise.all(item.profile.storageKeys.map(restorePhoto));
            setPhotos(restored);
            setFile(undefined);
            setArchive(item);
            if (poster) {
                setDraft(current => ({
                    name: item.profile.details.name || "未命名海报", version: 0,
                    document: updateCopy({ ...applyLayout(current.document.layout), logoKey: item.profile.logoKey }, {
                        title: item.profile.details.name?.slice(0, 80), subtitle: item.profile.details.highlights?.slice(0, 80),
                    }),
                }));
            }
        } catch (reason) { setError((reason as Error).message); }
        finally { setBusy(false); }
    }

    async function openPoster(next: PosterDraft) {
        const base = await restorePhoto(next.document.baseKey);
        setPhotos([base]);
        setDraft(next);
        setArchive({ version: 0, profile: { details: {}, storageKeys: [base.storageKey] } });
        setError("");
    }

    async function useAsBackground(storageKey: string) {
        setBusy(true);
        try {
            const photo = await restorePhoto(storageKey);
            setPhotos([photo]);
            setArchive({ version: 0, profile: { details: archive.profile.details, storageKeys: [storageKey] } });
            setPosterMode("分层编辑");
            setError("");
        } catch (reason) { setError((reason as Error).message); }
        finally { setBusy(false); }
    }

    async function reuse(data: ProductImageInput) {
        setBusy(true);
        setError("");
        try {
            const restored = await Promise.all(data.storageKeys.map(restorePhoto));
            const referencePhoto = data.designKey ? await restorePhoto(data.designKey) : undefined;
            const { templateKey, size, resolution, quality = "medium", count, model, notes } = data;
            setOptions({ templateKey, size, resolution, quality, count, model, notes });
            setArchive({ version: 0, profile: { storageKeys: data.storageKeys, details: data.details || {} } });
            setDesign(referencePhoto);
            setPhotos(restored);
            if (poster) {
                setPosterMode(data.options["模式"] === "底图" ? "底图" : "整图");
                setDraft({ name: "未命名海报", version: 0, document: updateCopy({ ...applyLayout("launch"), logoKey: data.logoKey }, {
                    title: data.options["标题"], subtitle: data.options["副标题"], price: data.options["价格"],
                }) });
            } else if (data.options["目标色"]) setColors([data.options["目标色"]]);
            else setSpecial(data.options);
            setFile(undefined);
            setLocal(false);
        } catch (reason) { setError((reason as Error).message); }
        finally { setBusy(false); }
    }

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const source = params.get("source");
        const id = params.get("reuse");
        const productId = params.get("product");
        if (!source && !id && !productId) return;
        let active = true;
        async function restore() {
            setBusy(true);
            if (source) {
                const photo = await restorePhoto(source);
                if (active) setPhotos([photo]);
            } else if (productId) {
                const products = await client.fetchQuery({ queryKey: productsKey(), queryFn: listProducts });
                const item = products.find(item => item.productId === productId);
                if (!item) throw new Error("未找到保存的商品。");
                if (active) await selectProduct(item);
            } else {
                const runs = await client.fetchQuery({ queryKey: [...historyKey(), toolKey], queryFn: () => listProductImages(toolKey) });
                const run = runs.items.find(item => item.task.id === id);
                if (!run) throw new Error("未找到可复用的记录。");
                if (active) await reuse(run.input);
            }
        }
        void restore().catch(reason => { if (active) setError(reason.message); }).finally(() => { if (active) setBusy(false); });
        return () => { active = false; };
    }, [client, toolKey]);

    async function upload(files: File[]) {
        setError("");
        if (!editing && files.length + photos.length > 5) return setError("同一商品最多上传 5 张照片。");
        setBusy(true);
        try {
            for (const file of files) {
                const uploaded = await uploadImage(file, { compress: false });
                setPhotos(previous => editing ? [uploaded] : [...previous, uploaded]);
            }
        } catch (reason) {
            setError((reason as Error).message);
        } finally { setBusy(false); }
    }

    async function generate() {
        const prices = quote.data;
        if (!canGenerate || !prices) return;
        setBusy(true);
        setError("");
        if (pending.current?.key !== key) pending.current = { key, ids: requests.map(() => crypto.randomUUID()) };
        const ids = pending.current.ids;
        const created: ServerAiTask[] = [];
        try {
            // 网络中断后用原标识重新查询已受理的颜色，不重复扣费。
            for (const [index, request] of requests.entries()) {
                const task = await generateProductImage(request, prices[index], ids[index]);
                created.push(task);
                setSubmission(current => current + 1);
            }
            pending.current = null;
        } catch (reason) {
            setError("已受理 " + created.length + " 项，剩余提交未确认。" + (reason as Error).message);
            void quote.refetch();
        } finally {
            void client.invalidateQueries({ queryKey: historyKey() });
        }
        await Promise.all(created.map(async task => {
            try { await waitAiTask(task.id); }
            catch (reason) {
                setError((reason as Error).message + "，请核对作品列表。");
            }
        }));
        setBusy(false);
        void client.invalidateQueries({ queryKey: historyKey() });
    }

    const selected = settings?.templates.find(item => item.key === templateKey);
    return <WorkPanels works={<ProductHistory key={submission} toolKey={toolKey} onBase={poster && !busy ? useAsBackground : undefined} onReuse={reuse} busy={busy} />}>
        {loadError ? <p role="alert">{loadError.message}</p> : !settings ? <p>正在加载…</p> : !settings.enabled ? <p>该工具已下架</p> : <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
                <fieldset disabled={busy} className="min-w-0 space-y-3">
                        {poster && <div className="grid grid-cols-3 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="海报模式">
                            {(["分层编辑", "底图", "整图"] as const).map(mode =>
                                <button key={mode} aria-pressed={posterMode === mode} className="cursor-pointer rounded-md py-2 aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!" onClick={() => { setPosterMode(mode); setError(""); }}>
                                    {mode === "底图" ? "生成底图" : mode === "整图" ? "整图生成" : mode}
                                </button>)}
                        </div>}
                        {!poster && !reference && <div className="grid grid-cols-2 rounded-lg bg-[var(--studio-surface-raised)] p-1" role="group" aria-label="处理方式">
                            {["创意生成", protect ? "主体保护" : "手涂选区"].map((label, index) =>
                                <button key={label} aria-pressed={local === !!index} className="cursor-pointer rounded-md py-2 aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!" onClick={() => { setLocal(!!index); setError(""); }}>{label}</button>)}
                        </div>}
                    {!local && !editing && <TemplateGallery templates={settings.templates} selected={templateKey}
                        onSelect={templateKey => setOptions({ ...options, templateKey })} />}
                </fieldset>
                {editing && <PosterEditor draft={{ ...draft, document: sheet }} onChange={setDraft} onOpen={openPoster} busy={busy} onBusy={setBusy} />}
                {local && (file || photos.length ? <LocalEditor key={file ? file.name + file.lastModified : photos[0].storageKey} source={file || photos[0].storageKey} toolKey={toolKey} colors={colors} />
                    : <img className="mx-auto max-h-[42vh] rounded-lg" alt="示例素材" src={"/ecommerce/" + sample + ".webp"} />)}
                <fieldset disabled={busy} className="min-w-0 space-y-3">
                        {poster && posterMode !== "底图" && <PosterCopy sheet={sheet} editing={editing} details={archive.profile.details}
                            change={document => setDraft({ ...draft, document })} onBusy={setBusy} />}
                        {poster && posterMode === "整图" && <p className="text-xs text-[var(--studio-muted)]">整图为单张图片，文字和价格不可分层修改。</p>}
                        {recolor && <ColorOptions colors={colors} onChange={setColors} />}
                    {!editing && !local && <>
                        {reference && <DesignOptions values={special} onChange={setSpecial} design={design} onDesign={setDesign} onBusy={setBusy} />}
                        {toolKey === "studio" && <StudioOptions values={special} onChange={setSpecial} />}
                    </>}
                </fieldset>
            </div>
            <div className="workbench-composer">
                <div className="workbench-inputs">
                <fieldset disabled={busy} className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <label className="flex cursor-pointer flex-col size-20 justify-center items-center gap-1 rounded-lg border border-dashed border-[var(--studio-line-strong)] text-xs focus-within:ring-2">
                            <ImagePlus /><strong className="max-w-full truncate text-xs font-normal">{local ? file?.name || "选择本机照片" : editing ? "上传海报底图" : "上传商品照片"}</strong>

                            <input type="file" multiple={!local && !editing} accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => { if (local) setFile(event.target.files?.[0]); else void upload(Array.from(event.target.files || [])); event.target.value = ""; }} />
                        </label>
                        {!local && <ProductAssetPicker photos={photos} replace={editing} onChange={setPhotos} onBusy={setBusy} onError={setError} />}
                        {local && file ? <button className="flex items-center gap-2" onClick={() => setFile(undefined)}><X size={16} />移除本机照片</button> : <>
                        {!!photos.length && <div className="flex flex-wrap gap-2">{photos.map(photo => <button key={photo.storageKey} aria-label="移除照片" className="relative cursor-pointer" onClick={() => { setPhotos(photos.filter(item => item !== photo)); }}>
                            <img alt="参考图" className="size-20 rounded-lg object-cover" src={photo.url} /><X className="absolute top-0 right-0 rounded-full bg-[var(--studio-panel)]" size={16} />
                        </button>)}</div>}
                        </>}
                        </div>
                        {!local && <ProductLibrary key={JSON.stringify(product.profile.storageKeys)} product={product} onChange={item => {
                            if (poster && item.profile.logoKey !== archive.profile.logoKey) setDraft({ ...draft, document: { ...sheet, logoKey: item.profile.logoKey } });
                            setArchive(item);
                        }} onSelect={selectProduct} input={input} onBusy={setBusy} />}
                    {local && <p className="text-xs">本机处理 · 不消耗积分</p>}
                    {!editing && !local && <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            {selected ? (
                                <button type="button" aria-label="取消选择模板" className="flex items-center gap-2 rounded-full bg-[var(--studio-primary-soft)] px-3 py-1 text-xs! text-[var(--studio-action)]!"
                                    onClick={() => setOptions({ ...options, templateKey: "" })}>模板 · {selected.name}<X size={12} /></button>
                            ) : (
                                <span className="text-xs text-[var(--studio-muted)]">补充要求</span>
                            )}
                            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                <span>共 {options.notes.length} 字</span>
                                <PromptExpandButton
                                    title="补充要求"
                                    value={options.notes}
                                    maxLength={1000}
                                    placeholder={recolor ? "描述想调整的部位，例如仅修改手柄颜色" : "描述想要的画面、构图或商品卖点…"}
                                    onChange={next => setOptions({ ...options, notes: next })}
                                />
                            </span>
                        </div>
                        <textarea aria-label="补充要求" className="block w-full resize-none bg-transparent py-1 text-sm!" rows={2} maxLength={1000}
                            placeholder={recolor ? "描述想调整的部位，例如仅修改手柄颜色" : "描述想要的画面、构图或商品卖点…"} value={options.notes} onChange={event => setOptions({ ...options, notes: event.target.value })} />
                        <div className="flex flex-wrap items-center gap-1.5">
                            <ModelPicker config={config} capability="image" modelOptions={models} showChannel={false}
                                value={models.includes(model) ? model : ""} placeholder="请选择可用模型"
                                onChange={nextModel => setOptions({
                                    ...options,
                                    model: nextModel,
                                    resolution: resolveSupportedImageResolution(config.modelCosts, nextModel, options.resolution),
                                })}
                                className="creation-composer-model-picker min-w-0 max-w-52" />
                            <EcommerceImageSettings model={model} value={{ ...options, count: recolor ? undefined : options.count }}
                                onChange={patch => setOptions(previous => ({ ...previous, ...patch }))} />
                        </div>
                        {!models.length && <p>当前空间没有可用的图生图模型，请联系管理员配置。</p>}
                        {!settings.templates.some(t => t.key === templateKey) && <p>请选择效果模板。</p>}
                        {recolor && templateKey === "detail" && !options.notes.trim() && <p>请在补充要求中描述换色部位。</p>}
                        {quote.error && <p role="alert">{quote.error.message}</p>}
                        {recolor && ready && quote.data?.map((price, index) => <div key={colors[index]} className="flex items-center gap-2"><span className="size-4 rounded-full" style={{ background: colors[index] }} />{colors[index]} · {price} 积分</div>)}
                    </>}
                    {error && <p role="alert">{error}</p>}
                </fieldset>
                </div>
                {!editing && !local && <>
                        <button disabled={!canGenerate} className="cursor-pointer rounded-lg bg-[var(--studio-action)] p-3 font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50" onClick={generate}>
                            {busy ? "处理中…" : poster ? (posterMode === "底图" ? "生成无字底图" : "生成整张海报") : "生成图片"}{canGenerate && quote.data && " · 预计 " + Number(quote.data.reduce((sum, price) => sum + Number(price), 0).toFixed(6)) + " 积分"}
                        </button>
                        <p className="text-xs leading-4 text-[var(--studio-muted)]">适用的畅享卡优先抵扣。AI 可能改变商品细节，请核对包装与文字。</p>
                </>}
            </div>
        </>}
    </WorkPanels>;
}
