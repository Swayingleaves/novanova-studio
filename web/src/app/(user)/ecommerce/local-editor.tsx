"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Paintbrush, RefreshCw } from "lucide-react";
import { saveAs } from "file-saver";
import { CanvasImageRepaintEditor, type CanvasImageRepaintHandle } from "@/features/canvas/components/canvas-image-repaint-editor";
import { CanvasThemeProvider } from "@/features/canvas/components/canvas-theme-provider";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { adjustSelection } from "@/features/ecommerce/local-adjustments";
import { composeProduct, exportProduct, extractProduct, readPhoto } from "@/features/ecommerce/product-composition";
import { getImageBlob } from "@/features/storage/services/image-storage";
import type { CreationKey } from "@/features/ecommerce/creation-tools";

const scenes = {
    无影棚: ["#f9fafb", "#d1d4da", "#f4f5f6"],
    暖光展台: ["#fff5dd", "#d7b290", "#f8e8d2"],
    暗调展台: ["#545761", "#171a20", "#343942"],
};
const button = "inline-flex items-center justify-center gap-2 rounded-lg cursor-pointer px-3 py-2 text-sm! hover:bg-[var(--studio-surface-hover)] disabled:opacity-40";

function protectedScene(foreground: HTMLCanvasElement, scene: keyof typeof scenes) {
    const background = document.createElement("canvas");
    background.width = foreground.width;
    background.height = foreground.height;
    const context = background.getContext("2d")!;
    const gradient = context.createLinearGradient(0, 0, 0, background.height);
    const colors = scenes[scene];
    gradient.addColorStop(0, colors[0]);
    gradient.addColorStop(0.72, colors[1]);
    gradient.addColorStop(1, colors[2]);
    context.fillStyle = gradient;
    context.fillRect(0, 0, background.width, background.height);
    return composeProduct(foreground, background);
}

export function LocalEditor({ source, toolKey, colors }: { source: string | File; toolKey: CreationKey; colors: string[] }) {
    const theme = useThemeStore(state => state.resolvedTheme);
    const brush = useRef<CanvasImageRepaintHandle>(null);
    const preview = useRef<HTMLDivElement>(null);
    const [original, setOriginal] = useState<HTMLCanvasElement>();
    const [foreground, setForeground] = useState<HTMLCanvasElement>();
    const [bounds, setBounds] = useState({ left: 0, top: 108, width: 0, height: 0 });
    const [scene, setScene] = useState<keyof typeof scenes>("无影棚");
    const [brightness, setBrightness] = useState(12);
    const [contrast, setContrast] = useState(1.06);
    const [result, setResult] = useState<HTMLCanvasElement>();
    const [selected, setSelected] = useState("");
    const [compare, setCompare] = useState(false);
    const [error, setError] = useState("");
    const protect = toolKey === "studio" || toolKey === "productImage";
    const recolor = toolKey === "recolor";

    useEffect(() => {
        if (selected && !colors.includes(selected)) {
            setResult(undefined);
            setCompare(false);
            setSelected("");
        }
    }, [colors, selected]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            const blob = typeof source === "string" ? await getImageBlob(source) : source;
            if (!blob) throw new Error("无法读取原图");
            const image = await readPhoto(blob);
            signal.throwIfAborted();
            if (protect) {
                const layer = await extractProduct(image, signal, true);
                signal.throwIfAborted();
                setForeground(layer.foreground);
            }
            setOriginal(image);
        }
        void load().catch(reason => { if (!signal.aborted) setError(reason.message); });
        return () => controller.abort();
    }, [source, protect]);

    useEffect(() => {
        if (foreground) setResult(protectedScene(foreground, scene));
    }, [foreground, scene]);

    useEffect(() => {
        const holder = preview.current;
        const canvas = compare ? original : result || original;
        if (!canvas || !holder) return;
        canvas.className = "block max-h-[56vh] max-w-full";
        holder.replaceChildren(canvas);
        const observer = new ResizeObserver(() => setBounds({ top: 108, left: (holder.clientWidth - canvas.clientWidth) / 2, width: canvas.clientWidth, height: canvas.clientHeight }));
        observer.observe(holder);
        observer.observe(canvas);
        return () => observer.disconnect();
    }, [original, result, compare]);

    function render(color?: string) {
        if (!original || !brush.current?.hasMask()) return setError("请先涂抹处理区域");
        try {
            const output = document.createElement("canvas");
            output.width = original.width;
            output.height = original.height;
            const context = output.getContext("2d")!;
            context.drawImage(brush.current.getMask(), 0, 0, output.width, output.height);
            const mask = context.getImageData(0, 0, output.width, output.height);
            const pixels = original.getContext("2d")!.getImageData(0, 0, output.width, output.height);
            adjustSelection(pixels.data, mask.data, { brightness, contrast, color });
            context.putImageData(pixels, 0, 0);
            setSelected(color || "");
            setResult(output);
            setCompare(false);
            setError("");
        } catch (reason) { setError((reason as Error).message); }
    }

    return <div className="w-full min-w-0 space-y-4 text-sm">
        {protect && <div className="flex flex-wrap gap-2">{(Object.keys(scenes) as (keyof typeof scenes)[]).map(key =>
            <button key={key} className={button + " aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!"} aria-pressed={scene === key} onClick={() => { setScene(key); setCompare(false); }}>{key}</button>
        )}</div>}
        {!original && !error && <p role="status">{protect ? "正在提取商品主体…" : "正在读取原图…"}</p>}
        <div className="relative min-w-0">
            <div ref={preview} className={protect ? "flex justify-center" : "flex justify-center pt-[108px]"} />
            {original && !protect && bounds.width > 0 && <div className={result ? "invisible" : ""}>
                <CanvasThemeProvider theme={canvasThemes[theme]}>
                    <CanvasImageRepaintEditor ref={brush} bounds={bounds} naturalWidth={original.width} naturalHeight={original.height} />
                </CanvasThemeProvider>
            </div>}
        </div>
        {original && !protect && <div className="flex flex-wrap items-center justify-center gap-2">
            {recolor ? colors.map(color => <button key={color} aria-pressed={!!result && selected === color} className={button + " aria-pressed:ring-1"} onClick={() => render(color)}>
                <span className="size-5 rounded-full" style={{ background: color }} />{color}
            </button>) : <>
                <label className="flex items-center gap-2">亮度<input type="range" min={-60} max={60} value={brightness} onChange={event => { setBrightness(Number(event.target.value)); setResult(undefined); }} /></label>
                <label className="flex items-center gap-2">对比度<input type="range" min={0.5} max={1.5} step={0.01} value={contrast} onChange={event => { setContrast(Number(event.target.value)); setResult(undefined); }} /></label>
                <button className={button} onClick={() => render()}><RefreshCw size={16} />预览精修</button>
            </>}
        </div>}
        {result && <div className="flex flex-wrap items-center justify-center gap-2">
            {!protect && <button className={button} onClick={() => { setResult(undefined); setCompare(false); }}><Paintbrush size={16} />调整选区</button>}
            <button className={button} onClick={() => setCompare(!compare)}>{compare ? "查看结果" : "查看原图"}</button>
            <button disabled={compare} className={button + " bg-[var(--studio-action)] text-[var(--studio-action-foreground)]! hover:bg-[var(--studio-action-hover)]!"} onClick={async () => {
                try { saveAs(await exportProduct(result), (protect ? scene : selected || "商品精修") + ".png"); }
                catch (reason) { setError((reason as Error).message); }
            }}><Download size={16} />导出 {selected} PNG</button>
        </div>}
        {error && <p role="alert">{error}</p>}
    </div>;
}
