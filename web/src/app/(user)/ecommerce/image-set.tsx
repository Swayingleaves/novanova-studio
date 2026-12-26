"use client";

import { useEffect, useRef, useState } from "react";
import { App } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ImagePlus, Plus, Sparkles, Trash2, X } from "lucide-react";
import { TemplateGallery, WorkPanels, WorkView } from "./work-panels";
import { WorkList } from "./product-history";
import { EcommerceImageSettings } from "./image-settings";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { modelOptionLabel, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { formatTextBillingRate, isTextBillingPositiveAt, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { uploadImage } from "@/features/storage/services/image-storage";
import { imageKinds, mainPosition, presetItems, suggestedItems, totalCredits } from "@/features/ecommerce/image-set";
import { createImageSet, generateProductImage, getProductImageTool, listImageSets, listProducts, quoteImageSet, quoteProductImage,
    type ImageSetItem, type ImageSetPlan, type Photo, type Product } from "@/services/api/ecommerce";
import { waitAiTask } from "@/services/api/server-ai-task";
import { ProductAssetPicker, ProductLibrary, productsKey, restorePhoto } from "./product-library";
import { field } from "./creation-options";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import { ImageSetResults, submitPositions } from "./image-set-results";

const control = "min-w-0 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-2";
const secondary = "inline-flex items-center justify-center gap-1.5 cursor-pointer rounded-lg px-2 py-2 hover:bg-[var(--studio-surface-hover)] disabled:opacity-50";
const programs = ["快速上新", "专业营销", "自定义"];

export function ImageSetTool() {
    const { modal } = App.useApp();
    const client = useQueryClient();
    const config = useEffectiveConfig();
    const historyKey = [teamStorageKey("ecommerceImageSets")];
    const [{ status, page }, change] = useState({ status: "", page: 1 });
    const history = useQuery({ queryKey: [...historyKey, "list", status, page], queryFn: () => listImageSets(status, page),
        refetchInterval: query => query.state.data?.active ? 5000 : false });
    const [setId, setSetId] = useState("");
    const { data: tool, error: toolError } = useQuery({ queryKey: ["productImageTool", "imageSet"], queryFn: () => getProductImageTool("imageSet") });
    const settings = tool?.settings;
    const [program, setProgram] = useState(0);
    const [items, setItems] = useState(() => presetItems());
    const [selection, setSelection] = useState<number>();
    const [photos, setPhotos] = useState<Photo[]>([]);
    const [archive, setArchive] = useState<Product>({ version: 0, profile: { details: {}, storageKeys: [] } });
    const [options, setOptions] = useState({ model: "", templateKey: "", quality: "medium", resolution: "2K", notes: "" });
    const [planner, setPlanner] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const creating = useRef<{ key: string; id: string } | null>(null);
    const controller = useRef<AbortController | null>(null);
    const models = config.imageModels.filter(model => (!settings?.models.length || settings.models.includes(model))
        && config.modelCapabilities.some(item => item.model === model && item.capabilities.includes("image-to-image")));
    const generated = items.some(item => item.kind !== "white");
    const model = generated ? options.model || settings?.defaultModel || config.defaultImageModel || "" : "localWhite";
    const templateKey = options.templateKey || settings?.templates[0]?.key || "";
    const textModel = planner || config.defaultTextModel || config.textModel;
    const product = { ...archive, profile: { ...archive.profile, storageKeys: photos.map(item => item.storageKey) } };
    const main = mainPosition(items, selection);
    const plan: ImageSetPlan = {
        input: { ...options, model, templateKey, version: tool?.version || 0, storageKeys: product.profile.storageKeys,
            toolKey: "imageSet", count: 1, size: "1:1", details: product.profile.details, options: {} },
        items, mainPosition: main,
    };
    const key = JSON.stringify(plan);
    const [stable, setStable] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setStable(key), 350);
        return () => clearTimeout(timer);
    }, [key]);
    useEffect(() => {
        if (!generated || !model) return;
        const nextResolution = resolveSupportedImageResolution(config.modelCosts, model, options.resolution);
        if (nextResolution !== options.resolution) {
            setOptions(previous => ({ ...previous, resolution: nextResolution }));
        }
    }, [generated, model, options.resolution, config.modelCosts]);
    const ready = !!settings?.enabled && !!photos.length && main >= 0 && (!generated || models.includes(model)) && stable === key && !busy && !setId;
    const quote = useQuery({ queryKey: [...historyKey, "quote", key], queryFn: () => quoteImageSet(plan), enabled: ready, retry: false, staleTime: 30000 });
    const prices = ready && !quote.error && !quote.isFetching && quote.data?.length === items.length ? quote.data : undefined;
    const all = items.map((_, index) => index + 1);
    const positions = main > 0 ? [main] : all;

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const source = params.get("source");
        const productId = params.get("product");
        let active = true;
        async function restore() {
            const item = productId ? (await client.fetchQuery({ queryKey: productsKey(), queryFn: listProducts })).find(item => item.productId === productId) : undefined;
            if (productId && !item) throw new Error("未找到保存的商品。");
            const restored = await Promise.all((item ? item.profile.storageKeys : [source!]).map(restorePhoto));
            if (active) {
                setPhotos(restored);
                if (item) setArchive(item);
            }
        }
        if (source || productId) {
            setBusy(true);
            void restore().catch(reason => { if (active) setError(reason.message); }).finally(() => { if (active) setBusy(false); });
        }
        return () => { active = false; controller.current?.abort(); };
    }, [client]);

    async function perform(action: () => Promise<void>) {
        setError("");
        setNotice("");
        setBusy(true);
        try { await action(); }
        catch (reason) { setError((reason as Error).message); }
        finally { setBusy(false); }
    }

    async function upload(files: File[]) {
        if (photos.length + files.length > 5) throw new Error("同一商品最多上传 5 张照片。");
        for (const file of files) {
            const photo = await uploadImage(file, { compress: false });
            setPhotos(previous => [...previous, photo]);
        }
    }

    function edit(next: ImageSetItem[], index?: number) {
        setProgram(2);
        setItems(next);
        if (index !== undefined && selection && next.length < items.length) {
            if (selection === index + 1) setSelection(undefined);
            else if (selection > index + 1) setSelection(selection - 1);
        }
    }

    async function suggest() {
        const request = { ...plan.input, model: textModel, options: { 智能规划: "是" } };
        const price = await quoteProductImage(request);
        const textBilling = resolveModelTextBillingConfiguration(config.modelCosts, textModel);
        const tokenBilled = isTextBillingPositiveAt(textBilling);
        const confirmed = await modal.confirm({
            title: "智能规划商品套图",
            centered: true,
            content: (
                <div className="space-y-2 break-words">
                    {tokenBilled ? (
                        <p>使用 {modelOptionLabel(config, textModel, false)} 规划套图，<strong>按实际 Token 用量结算</strong>（{formatTextBillingRate(textBilling)}）。</p>
                    ) : (
                        <p>使用 {modelOptionLabel(config, textModel, false)} 规划套图，预计消耗 <strong>{price} 积分</strong>。</p>
                    )}
                    <p>规划成功后，新方案将替换当前分项。你可以核对并修改方案后再生成图片。</p>
                </div>
            ),
            okText: "开始规划",
            cancelText: "取消",
        });
        if (!confirmed) return;
        const created = await generateProductImage(request, price, crypto.randomUUID());
        const task = await waitAiTask(created.id);
        const content = (task.resultData as { content?: string })?.content;
        if (!content) throw new Error("模型未返回规划建议。");
        edit(suggestedItems(content));
        setSelection(undefined);
        setNotice("已填入规划建议，请核对分项。");
    }

    async function start() {
        if (!prices || controller.current) return;
        if (!creating.current || creating.current.key !== key) creating.current = { key, id: crypto.randomUUID() };
        const id = creating.current.id;
        const runner = new AbortController();
        controller.current = runner;
        try {
            const record = await createImageSet(id, plan);
            creating.current = null;
            setSetId(id);
            change({ status: "", page: 1 });
            await submitPositions({ record, attempts: [] }, positions, prices, runner.signal, setNotice);
        } catch (reason) {
            if (runner.signal.aborted) return;
            await client.invalidateQueries({ queryKey: [...historyKey, "quote"] });
            throw reason;
        } finally {
            controller.current = null;
            setNotice("");
            void client.invalidateQueries({ queryKey: [...historyKey, "list"] });
            void client.invalidateQueries({ queryKey: [...historyKey, id] });
        }
    }

    return <WorkPanels works={<WorkList sets data={history.data} error={history.error} page={page} status={status} change={change}>
        <WorkView.Consumer>{({ edit }) => <div className="grid gap-3 @lg:grid-cols-2">
            {history.data?.items.map(entry => <button key={entry.setId} disabled={busy} aria-pressed={entry.setId === setId}
                onClick={() => { setSetId(entry.setId); setError(""); setNotice(""); edit(); }}
                className="min-w-0 space-y-3 rounded-xl bg-[var(--studio-panel)] p-4 text-left aria-pressed:ring-1 aria-pressed:ring-[var(--studio-action)]">
                <strong className="block truncate">{entry.name || "商品套图"} · {entry.completed} / {entry.count} 张</strong>
                <progress max={entry.count} value={entry.completed} className="w-full accent-[var(--studio-action)]" />
                <span className="block text-xs">{new Date(entry.createdAt).toLocaleString("zh-CN")} · {({ running: "进行中", waiting: "待继续", success: "已完成", failed: "失败", canceled: "已取消" } as Record<string, string>)[entry.status]}</span>
                <span className="block text-[var(--studio-action)]">查看套图</span>
            </button>)}
        </div>}</WorkView.Consumer>
    </WorkList>}>
        {(toolError || error) && <p role="alert">{error || toolError?.message}</p>}
        {notice && <p role="status">{notice} {controller.current && <button className={secondary} onClick={() => controller.current?.abort()}>暂停提交</button>}</p>}
        {setId ? <div className="min-h-0 flex-1 overflow-auto">
            <button disabled={busy} className={secondary} onClick={() => { setSetId(""); setError(""); setNotice(""); }}><Plus size={16} />返回编辑</button>
            <ImageSetResults key={setId} setId={setId} submitting={busy} onRetry={() => setError("")} />
        </div> : !settings ? <p>正在读取配置…</p> : !settings.enabled ? <p>商品套图已下架</p> : <>
            <div className="min-h-0 flex-1 overflow-y-auto">
                <fieldset disabled={busy} className="min-w-0 space-y-4">
                    {generated && <TemplateGallery templates={settings.templates} selected={templateKey} onSelect={templateKey => setOptions({ ...options, templateKey })} />}
                    <div className="grid grid-cols-3 rounded-lg bg-[var(--studio-surface-raised)] p-1">
                        {programs.map((name, index) => <button key={name} aria-pressed={program === index}
                            className="cursor-pointer rounded-md py-2 aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!"
                            onClick={() => { setProgram(index); if (index !== 2) { setItems(presetItems(index === 1)); setSelection(undefined); } }}>
                            {name}{index !== 2 && <span className="ml-1 hidden sm:inline">· {index ? 9 : 5} 张</span>}
                        </button>)}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-medium">图片清单 · {items.length} 张</h2>
                        <button className={secondary} disabled={items.length >= 20} onClick={() => edit([...items, { kind: "scene", size: "3:4", note: "" }])}><Plus size={16} />添加图片</button>
                    </div>
                    <div className="divide-y divide-[var(--studio-line)]">
                        {items.map((item, index) => {
                            const position = index + 1;
                            const patch = (change: Partial<ImageSetItem>) => edit(items.map((row, current) => current === index ? { ...row, ...change } : row));
                            return <div key={index} className="grid grid-cols-[20px_1fr_76px_54px_28px] items-center gap-2 py-2 sm:grid-cols-[24px_110px_80px_minmax(0,1fr)_62px_32px]">
                                <span className={position === main ? "text-[var(--studio-action)]" : "text-[var(--studio-muted)]"}>{String(position).padStart(2, "0")}</span>
                                <select aria-label={"用途 " + position} className={control} value={item.kind} onChange={event => patch({ kind: event.target.value as ImageSetItem["kind"], note: "" })}>
                                    {Object.entries(imageKinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                                </select>
                                <EcommerceImageSettings title={"第 " + position + " 张比例"} value={{ size: item.size }} onChange={patch} />
                                <input className={control + " col-span-full row-start-2 disabled:opacity-70 sm:col-span-1 sm:row-auto"} aria-label={"说明 " + position} disabled={item.kind === "white"}
                                    value={item.kind === "white" ? "首张照片 · 本机合成" : item.note} maxLength={200} placeholder="拍摄说明" onChange={event => patch({ note: event.target.value })} />
                                <span className="text-right text-xs tabular-nums">{prices ? prices[index] + " 积分" : item.kind === "white" ? "0 积分" : "待报价"}</span>
                                <button className={secondary} disabled={items.length === 1} title={"删除第 " + position + " 张"} onClick={() => edit(items.filter(row => row !== item), index)}><Trash2 size={15} /></button>
                            </div>;
                        })}
                    </div>
                </fieldset>
            </div>
            <div className="workbench-composer">
                <div className="workbench-inputs">
                <fieldset disabled={busy} className="min-w-0 space-y-2">
                    <div className="flex items-center justify-between"><h2 className="font-medium">商品照片</h2><span className="text-[var(--studio-muted)]">{photos.length} / 5</span></div>
                    <div className="flex flex-wrap gap-2">
                        {photos.map((photo, index) => <div key={photo.storageKey} className="relative size-16">
                            <img src={photo.url} alt={"商品照片 " + (index + 1)} className="size-full rounded-lg bg-[var(--studio-surface)] object-contain" />
                            <button aria-label={"移除照片 " + (index + 1)} className="absolute top-1 right-1 cursor-pointer rounded-full bg-[var(--studio-panel)] p-1" onClick={() => setPhotos(photos.filter(item => item !== photo))}><X size={14} /></button>
                        </div>)}
                        {photos.length < 5 && <label className={"flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-action)] " + (photos.length ? "size-16" : "h-16 grow")}>
                            <ImagePlus size={22} />{photos.length ? "添加" : "上传商品照片"}
                            <input hidden type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="上传商品照片" onChange={event => {
                                const files = Array.from(event.target.files || []); event.target.value = ""; void perform(() => upload(files));
                            }} />
                        </label>}
                        <ProductAssetPicker photos={photos} onChange={setPhotos} onBusy={setBusy} onError={setError} />
                    </div>
                    <ProductLibrary product={product} input={plan.input} onBusy={setBusy} onChange={setArchive} onSelect={item => void perform(async () => {
                        setPhotos(await Promise.all(item.profile.storageKeys.map(restorePhoto))); setArchive(item);
                    })} />
                    <div className="flex flex-wrap items-center gap-1.5">
                        {generated && <ModelPicker config={config} capability="image" modelOptions={models} showChannel={false}
                            value={models.includes(model) ? model : ""} placeholder={models.length ? "请选择模型" : "暂无可用的图生图模型"}
                            onChange={nextModel => setOptions({
                                ...options,
                                model: nextModel,
                                resolution: resolveSupportedImageResolution(config.modelCosts, nextModel, options.resolution),
                            })}
                            className="creation-composer-model-picker min-w-0 max-w-52" />}
                        <EcommerceImageSettings title="套图设置" model={generated ? model : undefined} value={{ quality: generated ? options.quality : undefined, resolution: options.resolution }}
                            onChange={patch => setOptions(previous => ({ ...previous, ...patch }))} />
                    </div>
                    {generated && (
                        <div>
                            <div className="flex items-center justify-between gap-2">
                                <label htmlFor="ecommerce-image-set-notes" className="block">补充要求</label>
                                <span className="inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                    <span>共 {options.notes.length} 字</span>
                                    <PromptExpandButton
                                        title="补充要求"
                                        value={options.notes}
                                        maxLength={1000}
                                        placeholder="如浅色台面、柔和自然光"
                                        onChange={next => setOptions({ ...options, notes: next })}
                                    />
                                </span>
                            </div>
                            <textarea id="ecommerce-image-set-notes" rows={2} maxLength={1000} className={field} value={options.notes} placeholder="如浅色台面、柔和自然光" onChange={event => setOptions({ ...options, notes: event.target.value })} />
                        </div>
                    )}
                    <div className="flex items-center gap-2">
                        <ModelPicker config={config} capability="text" modelOptions={config.textModels} showChannel={false}
                            value={config.textModels.includes(textModel) ? textModel : ""} onChange={setPlanner}
                            placeholder={config.textModels.length ? "选择规划模型" : "暂无规划模型"}
                            className="creation-composer-model-picker min-w-0 max-w-52" />
                        <button className={secondary + " shrink-0"} disabled={!photos.length || !config.textModels.includes(textModel)} onClick={() => void perform(suggest)}><Sparkles size={15} />智能规划</button>
                    </div>
                </fieldset>
                </div>
                <div className="space-y-2 border-t border-[var(--studio-line)] pt-2">
                    {items.length > 1 && <label className="flex items-center gap-3">
                        <span className="shrink-0 font-medium">生成顺序</span>
                        <select aria-label="生成顺序" disabled={busy} className={control + " flex-1 text-sm!"} value={main} onChange={event => setSelection(Number(event.target.value))}>
                            {main < 0 && <option value={-1} disabled>请选择主视觉或整套直接提交</option>}
                            <option value={0}>整套直接提交</option>
                            {items.map((item, index) => <option key={index} value={index + 1}>先确认主视觉 · 第 {index + 1} 张{imageKinds[item.kind]}</option>)}
                        </select>
                    </label>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>{prices ? "整套预计 " + totalCredits(prices, all) + " 积分" : !photos.length ? "待上传商品照片" : generated && !models.includes(model) ? "请选择可用的图生图模型" : quote.error?.message || (main < 0 ? "请选择生成顺序" : "正在报价…")}</span>
                        <button disabled={!prices} className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--studio-action)] px-4 py-3 text-[var(--studio-action-foreground)]! disabled:cursor-default disabled:opacity-50" onClick={() => void perform(start)}>
                            <Check size={16} />{main > 0 ? "生成主视觉" : "生成 " + items.length + " 张"}{prices && " · " + totalCredits(prices, positions) + " 积分"}
                        </button>
                    </div>
                </div>
            </div>
        </>}
    </WorkPanels>;
}
