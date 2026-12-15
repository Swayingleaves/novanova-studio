"use client";

import { useRef, useState } from "react";
import { Check, Pipette, Plus, X } from "lucide-react";
import { readPhoto } from "@/features/ecommerce/product-composition";
import { referenceElements, studioSettings } from "@/features/ecommerce/creation-tools";
import { uploadImage } from "@/features/storage/services/image-storage";
import type { Photo } from "@/services/api/ecommerce";

export const field = "block mt-2 rounded-lg w-full min-w-0 bg-[var(--studio-surface-soft)] border border-[var(--studio-line)] p-2.5";
const palette = ["#c94644", "#f3ad4e", "#70b197", "#3774bc", "#9765bc", "#e6d8c8", "#343840"];
type Options = { values: Record<string, string>; onChange: (options: Record<string, string>) => void };

export function StudioOptions({ values, onChange }: Options) {
    return <details>
        <summary className="cursor-pointer">摄影参数</summary>
        <div className="mt-3 grid grid-cols-2 gap-3">
            {Object.entries(studioSettings).map(([key, items]) => <label className="block" key={key}>{key}
                <select className={field} value={values[key] || ""} onChange={event => {
                    const next = { ...values };
                    if (event.target.value) next[key] = event.target.value;
                    else delete next[key];
                    onChange(next);
                }}>
                    <option value="">沿用模板</option>
                    {items.map(item => <option key={item}>{item}</option>)}
                </select>
            </label>)}
        </div>
    </details>;
}

export function DesignOptions({ values, onChange, design, onDesign, onBusy }: Options & {
    design?: Photo; onDesign: (photo?: Photo) => void; onBusy: (busy: boolean) => void;
}) {
    const [error, setError] = useState("");
    return <div className="space-y-3">
        {design ? <button aria-label="移除设计参考图" className="relative cursor-pointer" onClick={() => onDesign()}>
            <img alt="设计参考图" src={design.url} className="h-28 rounded-lg object-contain" /><X className="absolute top-0 right-0 bg-[var(--studio-panel)]" size={16} />
        </button> : <label className="block cursor-pointer rounded-lg border border-dashed border-[var(--studio-line-strong)] p-4 text-center focus-within:ring-2">
            上传有权使用的设计参考图
            <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={async event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                onBusy(true);
                setError("");
                try { onDesign(await uploadImage(file, { compress: false })); }
                catch (reason) { setError((reason as Error).message); }
                finally { onBusy(false); }
            }} />
        </label>}
        {error && <p role="alert">{error}</p>}
        <div className="grid grid-cols-3 gap-2">{referenceElements.map(key =>
            <label key={key} className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={!!values[key]} onChange={event => {
                    const next = { ...values };
                    if (event.target.checked) next[key] = "是";
                    else delete next[key];
                    onChange(next);
                }} />{key}
            </label>)}</div>
    </div>;
}

export function ColorOptions({ colors, onChange }: { colors: string[]; onChange: (colors: string[]) => void }) {
    const [value, setValue] = useState(palette[0]);
    const [error, setError] = useState("");
    const sample = useRef<HTMLCanvasElement>(null);
    const valid = /^#[0-9a-f]{6}$/.test(value);
    function toggle(color: string) {
        setError("");
        if (colors.includes(color)) onChange(colors.filter(item => item !== color));
        else if (colors.length >= 4) setError("最多选择 4 种颜色");
        else onChange([...colors, color]);
    }
    return <div className="space-y-3">
        <p>目标色 · 每色一张</p>
        <div className="flex flex-wrap gap-3">{palette.map(color => <button key={color} aria-label={color} title={color} aria-pressed={colors.includes(color)}
            className="grid size-7 cursor-pointer place-items-center rounded-full aria-pressed:ring-2 aria-pressed:ring-[var(--studio-action)] aria-pressed:ring-offset-2"
            style={{ background: color }} onClick={() => toggle(color)}>{colors.includes(color) && <Check size={16} />}</button>)}</div>
        <div className="flex items-center gap-3">
            <input aria-label="自定义目标色" className="size-9 shrink-0 cursor-pointer" type="color" value={valid ? value : "#000000"} onChange={event => setValue(event.target.value)} />
            <input aria-label="十六进制色值" aria-invalid={!valid} maxLength={7} className={field + " mt-0!"} value={value} onChange={event => setValue(event.target.value.toLowerCase())} />
            <button aria-label="添加目标色" title="添加目标色" disabled={!valid || colors.includes(value)} className="cursor-pointer disabled:opacity-40" onClick={() => toggle(value)}><Plus size={18} /></button>
            <label className="flex shrink-0 cursor-pointer items-center gap-1 focus-within:ring-2"><Pipette size={16} />参考图取色
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setError("");
                    try {
                        const source = await readPhoto(file);
                        const canvas = sample.current;
                        if (!canvas) return;
                        canvas.width = source.width;
                        canvas.height = source.height;
                        canvas.getContext("2d")!.drawImage(source, 0, 0);
                        canvas.hidden = false;
                    } catch (reason) { setError((reason as Error).message); }
                }} />
            </label>
        </div>
        <canvas hidden className="max-h-56 max-w-full cursor-crosshair" aria-label="点击参考图取色" ref={sample} onClick={event => {
            const canvas = event.currentTarget;
            const rect = canvas.getBoundingClientRect();
            const pixel = canvas.getContext("2d")!.getImageData((event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height, 1, 1).data;
            if (!pixel[3]) return setError("请选择非透明区域");
            setValue("#" + Array.from(pixel.slice(0, 3), channel => channel.toString(16).padStart(2, "0")).join(""));
            setError("");
        }} />
        <div className="flex flex-wrap gap-3">{colors.map(color => <button key={color} className="flex cursor-pointer items-center gap-1 text-xs!" onClick={() => toggle(color)}>
            <span className="size-4 rounded-full" style={{ background: color }} />{color}<X size={14} />
        </button>)}</div>
        {error && <p role="alert">{error}</p>}
        <p className="text-xs text-[var(--studio-muted)]">光照和材质会影响实际色差。</p>
    </div>;
}
