import { backgroundBounds, foregroundOpacity, normalizeProductImage } from "./foreground";

export type ProductLayer = { original: HTMLCanvasElement; foreground: HTMLCanvasElement; transparentSource: boolean };

function surface(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法创建图片画布");
    return context;
}

export async function readPhoto(file: Blob) {
    if (!["image/jpeg", "image/webp", "image/png"].includes(file.type)) throw new Error("请选择 PNG、JPEG 或 WebP 图片");
    const bitmap = await createImageBitmap(file);
    try {
        if (bitmap.width * bitmap.height > 25000000 || Math.max(bitmap.width, bitmap.height) > 16384) throw new Error("图片过大，请使用不超过 2500 万像素、最长边 16384 像素的图片");
        const context = surface(bitmap.width, bitmap.height);
        context.drawImage(bitmap, 0, 0);
        return context.canvas;
    } finally {
        bitmap.close();
    }
}

function predict(input: Float32Array, signal: AbortSignal) {
    return new Promise<Float32Array>((resolve, reject) => {
        const worker = new Worker("/ecommerce/segment-worker.mjs", { type: "module" });
        const finish = () => {
            worker.terminate();
            clearTimeout(timeout);
            signal.removeEventListener("abort", cancel);
        };
        const fail = () => {
            finish();
            reject(new Error("本地识别失败，请检查模型文件和浏览器支持后重试。"));
        };
        const cancel = () => {
            finish();
            reject(new DOMException("已取消", "AbortError"));
        };
        const timeout = setTimeout(fail, 90000);
        signal.addEventListener("abort", cancel);
        worker.onerror = fail;
        worker.onmessageerror = fail;
        worker.onmessage = ({ data }) => {
            if (!(data instanceof Float32Array) || data.length !== 320 * 320) return fail();
            finish();
            resolve(data);
        };
        worker.postMessage(input, [input.buffer]);
    });
}

export async function extractProduct(original: HTMLCanvasElement, signal: AbortSignal, useExisting: boolean): Promise<ProductLayer> {
    const { width, height } = original;
    const context = original.getContext("2d")!;
    const pixels = context.getImageData(0, 0, width, height);
    let clear = 0;
    let visible = 0;
    for (let i = 3; i < pixels.data.length; i += 4) {
        if (!pixels.data[i]) clear++;
        else visible++;
    }
    if (!visible) throw new Error("整张图片都是透明的，请重新选择。");
    if (useExisting && clear > 0) return { original, foreground: original, transparentSource: true };

    const small = surface(320, 320);
    small.drawImage(original, 0, 0, 320, 320);
    const input = normalizeProductImage(small.getImageData(0, 0, 320, 320).data);
    const alpha = foregroundOpacity(await predict(input, signal));
    const mask = small.createImageData(320, 320);
    for (let i = 0; i < alpha.length; i++) mask.data[i * 4 + 3] = alpha[i];
    small.putImageData(mask, 0, 0);
    // 只缩放蒙版，原始商品颜色和位置不参与缩放。
    const result = surface(width, height);
    result.drawImage(original, 0, 0);
    result.globalCompositeOperation = "destination-in";
    result.drawImage(small.canvas, 0, 0, width, height);
    return { original, foreground: result.canvas, transparentSource: false };
}

export function composeProduct(foreground: HTMLCanvasElement, background: string | HTMLCanvasElement | null) {
    if (background === null) return foreground;
    const { width, height } = foreground;
    const context = surface(width, height);
    if (typeof background === "string") {
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
    } else {
        context.drawImage(background, ...backgroundBounds(width, height, background.width, background.height));
    }
    context.drawImage(foreground, 0, 0);
    return context.canvas;
}

export function exportProduct(canvas: HTMLCanvasElement) {
    return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
        if (blob?.size) resolve(blob);
        else reject(new Error("导出图片失败，请检查浏览器可用内存。"));
    }, "image/png"));
}

/** 长边按方案分辨率输出，短边适配画幅，在纯白背景上等比居中。 */
export function whiteProduct(foreground: HTMLCanvasElement, size: string, resolution: string) {
    const [horizontal, vertical] = size.split(":").map(Number);
    const longest = Number(resolution.replace("K", "")) * 1024;
    const unit = longest / Math.max(horizontal, vertical);
    const width = Math.round(horizontal * unit);
    const height = Math.round(vertical * unit);
    const context = surface(width, height);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    const scale = Math.min(width / foreground.width, height / foreground.height);
    const drawWidth = foreground.width * scale;
    const drawHeight = foreground.height * scale;
    context.drawImage(foreground, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    return exportProduct(context.canvas);
}
