/** U²-NetP 将三通道按平面排列，归一化规则与离线评估一致。 */
export function normalizeProductImage(rgba: Uint8ClampedArray) {
    const count = rgba.length / 4;
    const output = new Float32Array(count * 3);
    const mean = [0.485, 0.456, 0.406];
    const deviation = [0.229, 0.224, 0.225];
    let maximum = 1;
    for (let i = 0; i < rgba.length; i += 4) maximum = Math.max(maximum, rgba[i], rgba[i + 1], rgba[i + 2]);
    for (let channel = 0; channel < 3; channel++) {
        for (let i = 0; i < count; i++) output[channel * count + i] = (rgba[i * 4 + channel] / maximum - mean[channel]) / deviation[channel];
    }
    return output;
}

/** 只把高置信度的主体内部设为全不透明，边缘保留渐变。 */
export function foregroundOpacity(scores: Float32Array) {
    let low = Infinity;
    let high = -Infinity;
    for (const value of scores) {
        low = Math.min(low, value);
        high = Math.max(high, value);
    }
    if (!Number.isFinite(high - low) || high - low < 0.000001) throw new Error("未识别到商品主体，请换一张轮廓清晰的照片。");
    const alpha = new Uint8ClampedArray(scores.length);
    for (let i = 0; i < scores.length; i++) {
        const ratio = (scores[i] - low) / (high - low);
        alpha[i] = ratio >= 0.98 ? 255 : ratio <= 0.02 ? 0 : ratio * 255;
    }
    return alpha;
}

/** 背景居中裁切，商品始终使用原图尺寸。 */
export function backgroundBounds(width: number, height: number, sourceWidth: number, sourceHeight: number) {
    const scale = Math.max(width / sourceWidth, height / sourceHeight);
    const w = sourceWidth * scale;
    const h = sourceHeight * scale;
    return [(width - w) / 2, (height - h) / 2, w, h] as const;
}
