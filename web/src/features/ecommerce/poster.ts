import { getStoryboardFonts } from "@/features/comic-drama/components/storyboard-fonts";

export const layoutNames = { launch: "新品发布", sale: "限时特惠", catalog: "品牌画册" };
export const layerNames = { base: "底图", title: "标题", subtitle: "副标题", price: "价格", logo: "标志" };
export const posterSizes = { "1:1": [1080, 1080], "3:4": [1080, 1440], "4:5": [1080, 1350], "9:16": [1080, 1920], "16:9": [1920, 1080] };
export const pricePattern = /^[0-9]{1,9}(?:\.[0-9]{1,2})?$/;

export type LayerKind = keyof typeof layerNames;
export type PosterLayer = {
    kind: LayerKind;
    x: number;
    y: number;
    width: number;
    text: string;
    font: "notoSansSc" | "notoSerifSc" | "lxgwWenKai";
    fontSize: number;
    bold: boolean;
    color: string;
    alignment: "left" | "center" | "right";
};
export type PosterDocument = {
    baseKey: string;
    logoKey?: string;
    width: number;
    height: number;
    layout: keyof typeof layoutNames;
    background: string;
    layers: PosterLayer[];
};
export type PosterBox = { kind: LayerKind; x: number; y: number; width: number; height: number };

export function applyLayout(layout: PosterDocument["layout"], previous?: PosterDocument): PosterDocument {
    const sale = layout === "sale";
    const catalog = layout === "catalog";
    const ink = sale ? "#fff7e7" : catalog ? "#25392c" : "#18242b";
    function layer(kind: LayerKind, x: number, y: number, width: number, fontSize: number): PosterLayer {
        return {
            kind, x, y, width, fontSize,
            text: previous?.layers.find(item => item.kind === kind)?.text || "",
            color: kind === "price" ? (sale ? "#ffe197" : "#b53321") : ink,
            font: catalog ? "notoSerifSc" : "notoSansSc",
            bold: kind === "price" || kind === "title",
            alignment: catalog ? "left" : "center",
        };
    }
    return {
        width: previous?.width || 1080, height: previous?.height || 1440,
        baseKey: previous?.baseKey || "", logoKey: previous?.logoKey,
        layout, background: sale ? "#ac201d" : catalog ? "#edf0e4" : "#f7f5ef",
        layers: [
            catalog ? layer("base", 440, 210, 550, 36) : layer("base", 85, sale ? 65 : 265, 830, 36),
            catalog ? layer("title", 55, 300, 340, 62) : layer("title", 140, sale ? 675 : 45, 720, 72),
            catalog ? layer("subtitle", 55, 535, 340, 32) : layer("subtitle", 120, sale ? 793 : 175, 760, 34),
            catalog ? layer("price", 55, 740, 430, 58) : layer("price", 100, 865, 800, 72),
            layer("logo", 30, 25, 95, 36),
        ],
    };
}

export function updateCopy(document: PosterDocument, values: Partial<Record<LayerKind, string>>): PosterDocument {
    return { ...document, layers: document.layers.map(layer => ({ ...layer, text: values[layer.kind] ?? layer.text })) };
}

export function posterOptions(document: PosterDocument, mode: "底图" | "整图") {
    const options: Record<string, string> = { 模式: mode };
    if (mode === "整图") for (const layer of document.layers) {
        if (layer.text.trim() && ["title", "subtitle", "price"].includes(layer.kind)) options[layerNames[layer.kind]] = layer.text.trim();
    }
    return options;
}

export function moveLayer(layer: PosterLayer, dx: number, dy: number, height: number): PosterLayer {
    return {
        ...layer,
        x: Math.max(0, Math.min(1000 - layer.width, Math.round(layer.x + dx))),
        y: Math.max(0, Math.min(1000 - Math.ceil(height), Math.round(layer.y + dy))),
    };
}

// 按用户感知的字符换行，保留显式换行和组合字符。
export function wrapPosterText(text: string, width: number, measure: (value: string) => number) {
    const segmenter = new Intl.Segmenter("zh", { granularity: "grapheme" });
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
        let line = "";
        for (const { segment } of segmenter.segment(paragraph)) {
            if (line && measure(line + segment) > width) {
                lines.push(line);
                line = "";
            }
            line += segment;
        }
        lines.push(line);
    }
    return lines;
}

export function posterFont(layer: PosterLayer) {
    return (layer.bold ? "700 " : "400 ") + layer.fontSize + "px " + getStoryboardFonts()[layer.font].cssFamily;
}

// 预览和导出复用同一张原始尺寸画布。返回可命中的图层矩形，不将辅助框画入成品。
export function renderPoster(canvas: HTMLCanvasElement, document: PosterDocument, base: HTMLCanvasElement, logo?: HTMLCanvasElement) {
    const { width, height } = document;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建海报画布");
    context.fillStyle = document.background;
    context.fillRect(0, 0, width, height);
    const boxes: PosterBox[] = [];
    const overflow: string[] = [];
    const sizes: Partial<Record<LayerKind, number>> = {};
    for (const layer of document.layers) {
        const { kind } = layer;
        const x = layer.x * width / 1000;
        const y = layer.y * height / 1000;
        const available = layer.width * width / 1000;
        if (kind === "base" || kind === "logo") {
            const image = kind === "base" ? base : logo;
            if (!image) continue;
            const region = kind === "logo" ? 0.17 : { launch: 0.57, sale: 0.58, catalog: 0.72 }[document.layout];
            const scale = Math.min(available / image.width, Math.min(height * region, height - y) / image.height);
            const w = image.width * scale;
            const h = image.height * scale;
            const left = x + (available - w) / 2;
            context.drawImage(image, left, y, w, h);
            boxes.push({ kind, x: left, y, width: w, height: h });
        } else if (layer.text) {
            context.font = posterFont(layer);
            context.textBaseline = "middle";
            context.textAlign = layer.alignment;
            context.fillStyle = layer.color;
            const measure = (text: string) => context.measureText(text).width;
            // 模板按画幅预留文案高度，字号为用户指定的上限。价格始终保持单行。
            const region = document.layout === "catalog"
                ? { title: 0.225, subtitle: 0.19, price: 0.22 }
                : { title: document.layout === "sale" ? 0.108 : 0.123, subtitle: 0.068, price: 0.115 };
            const limit = Math.min(height - y, height * region[kind]);
            const layout = (size: number) => {
                context.font = posterFont({ ...layer, fontSize: size });
                return kind === "price" ? ["¥" + layer.text] : wrapPosterText(layer.text, available, measure);
            };
            let low = 12;
            let high = layer.fontSize;
            while (low < high) {
                const size = Math.ceil((low + high) / 2);
                const lines = layout(size);
                if (size * 1.32 * lines.length <= limit && lines.every(line => measure(line) <= available)) low = size;
                else high = size - 1;
            }
            sizes[kind] = low;
            const lines = layout(low);
            const lineHeight = low * 1.32;
            const total = lineHeight * lines.length;
            const offset = { left: 0, center: 0.5, right: 1 }[layer.alignment] * available;
            if (total > limit || lines.some(line => measure(line) > available)) overflow.push(layerNames[kind]);
            lines.forEach((line, index) => context.fillText(line, x + offset, y + (index + 0.5) * lineHeight));
            boxes.push({ kind, x, y, width: available, height: total });
        }
    }
    return { boxes, overflow, sizes };
}
