"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, ScanSearch, X } from "lucide-react";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { AssetPickerModal } from "@/features/assets/components/asset-picker-modal";
import { resolveImageUrl, reuseOrUploadImage, uploadImage } from "@/features/storage/services/image-storage";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionLabel, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { formatTextBillingRate, isTextBillingPositiveAt, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { generateProductImage, listProducts, quoteProductImage, saveProduct, type Photo, type Product, type ProductDetails, type ProductImageInput } from "@/services/api/ecommerce";
import { waitAiTask } from "@/services/api/server-ai-task";

const fields = { name: "商品名称", category: "分类", brand: "品牌", description: "商品描述", highlights: "卖点", specifications: "规格", style: "默认风格" };
const field = "mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2";
export const productsKey = () => [teamStorageKey("ecommerceProducts")];

export async function restorePhoto(storageKey: string) {
    const url = await resolveImageUrl(storageKey, "", true);
    if (!url) throw new Error("部分图片已不可用，请重新上传。");
    return { storageKey, url };
}

export function ProductLibrary({ product, onChange, onSelect, input, onBusy }: {
    product: Product;
    onChange: (product: Product) => void;
    onSelect: (product: Product) => void;
    input: ProductImageInput;
    onBusy: (busy: boolean) => void;
}) {
    const client = useQueryClient();
    const { data, error } = useQuery({ queryKey: productsKey(), queryFn: listProducts });
    const { profile } = product;
    const { details, logoKey } = profile;
    const logo = useQuery({ queryKey: [...productsKey(), logoKey], enabled: !!logoKey, queryFn: () => restorePhoto(logoKey!) });
    const [message, setMessage] = useState("");
    const [suggestion, setSuggestion] = useState<ProductDetails>();
    const config = useEffectiveConfig();
    const [vision, setVision] = useState("");
    const model = vision || config.defaultTextModel || config.textModel;
    const change = (patch: Partial<Product["profile"]>) => {
        setMessage("");
        onChange({ ...product, profile: { ...profile, ...patch } });
    };

    async function perform(action: () => Promise<void>) {
        setMessage("");
        onBusy(true);
        try { await action(); }
        catch (reason) { setMessage((reason as Error).message); }
        finally { onBusy(false); }
    }

    async function recognize() {
        if (!model || !config.textModels.includes(model)) throw new Error("请先选择支持图片输入的文本模型。");
        const request = { ...input, model, count: 1, notes: "", options: { 智能识别: "是" }, details: undefined, logoKey: undefined };
        const price = await quoteProductImage(request);
        const textBilling = resolveModelTextBillingConfiguration(config.modelCosts, model);
        const costHint = isTextBillingPositiveAt(textBilling)
            ? "按实际 Token 用量结算（" + formatTextBillingRate(textBilling) + "）"
            : "预计 " + price + " 积分";
        if (!window.confirm("使用 " + modelOptionLabel(config, model, false) + " 识别当前商品，" + costHint + "。确认提交？")) return;
        const created = await generateProductImage(request, price, crypto.randomUUID());
        const result = await waitAiTask(created.id);
        const content = (result.resultData as { content?: string })?.content;
        if (!content) throw new Error("模型未返回识别结果");
        let parsed: ProductDetails;
        try { parsed = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "")); }
        catch { throw new Error("模型未返回有效的商品资料"); }
        const next: ProductDetails = {};
        for (const key of ["name", "brand", "category", "description", "highlights"] as const) {
            const value = parsed?.[key];
            if (typeof value === "string" && value.trim()) next[key] = value.trim().slice(0, ["description", "highlights"].includes(key) ? 500 : 100);
        }
        if (!Object.keys(next).length) throw new Error("没有可确认的商品信息");
        setSuggestion(next);
    }

    return <details className="border-y border-[var(--studio-line)] py-3" open={!!product.productId || undefined}>
        <summary className="cursor-pointer">我的商品 {details.name ? "· " + details.name : "（可选）"}</summary>
        {error && <p role="alert">{error.message}</p>}
        <select aria-label="选择已保存商品" className={field} value={product.productId || ""} onChange={event => {
            setMessage("");
            setSuggestion(undefined);
            const selected = data?.find(item => item.productId === event.target.value);
            if (selected) onSelect(selected);
            else onChange({ version: 0, profile: { details: {}, storageKeys: profile.storageKeys } });
        }}>
            <option value="">新商品</option>
            {data?.map(item => <option key={item.productId} value={item.productId}>{item.profile.details.name}</option>)}
        </select>
        {(input.toolKey === "studio" || input.toolKey === "productImage" || input.toolKey === "poster" || input.toolKey === "imageSet") && <div className="mt-3 flex items-center gap-2">
            <ModelPicker config={config} capability="text" modelOptions={config.textModels} showChannel={false}
                value={config.textModels.includes(model) ? model : ""} onChange={setVision}
                placeholder="选择视觉模型" className="creation-composer-model-picker min-w-0 max-w-52" />
            <button className="flex shrink-0 cursor-pointer items-center gap-1 disabled:opacity-40" disabled={!profile.storageKeys.length} onClick={() => void perform(recognize)}><ScanSearch size={16} />智能识别</button>
        </div>}
        {suggestion && <div className="mt-3 space-y-2">
            {Object.entries(suggestion).map(([key, value]) => <p key={key}>{fields[key as keyof ProductDetails]} · {value}</p>)}
            <button className="mr-4 cursor-pointer text-[var(--studio-action)]!" onClick={() => { change({ details: { ...details, ...suggestion } }); setSuggestion(undefined); }}>填入建议</button>
            <button className="cursor-pointer" onClick={() => setSuggestion(undefined)}>忽略</button>
        </div>}
        <div className="mt-3 grid grid-cols-2 gap-2">
            {(Object.keys(fields) as (keyof ProductDetails)[]).map(key => {
                const long = ["description", "highlights", "specifications"].includes(key);
                const Control = long ? "textarea" : "input";
                return <label className={long ? "col-span-2 block" : "block"} key={key}>{fields[key]}
                    <Control maxLength={long ? 500 : 100} className={field} value={details[key] || ""} onChange={event => change({ details: { ...details, [key]: event.target.value } })} />
                </label>;
            })}
        </div>
        <div className="my-4 flex items-center gap-2">
            {logo.data && <img className="size-10 object-contain" src={logo.data.url} alt="品牌标志" />}
            <label className="cursor-pointer focus-within:ring-2">{logoKey ? "更换" : "上传"}品牌标志<input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void perform(async () => change({ logoKey: (await uploadImage(file, { compress: false })).storageKey }));
            }} /></label>
            {logoKey && <button aria-label="移除品牌标志" onClick={() => change({ logoKey: undefined })}><X size={16} /></button>}
        </div>
        {logo.error && <p role="alert">{logo.error.message}</p>}
        <button disabled={!profile.storageKeys.length || !details.name?.trim()} className="flex cursor-pointer items-center gap-2 disabled:opacity-40" onClick={() => void perform(async () => {
            const saved = await saveProduct(product);
            onChange(saved);
            await client.invalidateQueries({ queryKey: productsKey() });
            setMessage("商品已保存");
        })}><Save size={16} />{product.productId ? "更新商品" : "保存商品"}</button>
        {message && <p role="status" className="mt-2">{message}</p>}
    </details>;
}

export function ProductAssetPicker({ photos, replace, onChange, onBusy, onError }: {
    photos: Photo[]; replace?: boolean; onChange: (photos: Photo[]) => void;
    onBusy: (busy: boolean) => void; onError: (message: string) => void;
}) {
    const [open, setOpen] = useState(false);
    return <>
        <button className="rounded-lg bg-[var(--studio-surface-raised)] px-3 py-2 text-xs!" disabled={!replace && photos.length >= 5}
            onClick={() => setOpen(true)}>从素材库选择</button>
        {open && <AssetPickerModal open defaultTab="image" onClose={() => setOpen(false)} onInsert={async asset => {
            setOpen(false);
            if (asset.kind !== "image") return onError("请选择图片素材。");
            if (!replace && asset.storageKey && photos.some(photo => photo.storageKey === asset.storageKey)) return onError("请勿重复选择同一张图片。");
            onBusy(true);
            onError("");
            try {
                const photo = await reuseOrUploadImage(asset);
                onChange(replace ? [photo] : [...photos, photo]);
            } catch (reason) { onError((reason as Error).message); }
            finally { onBusy(false); }
        }} />}
    </>;
}
