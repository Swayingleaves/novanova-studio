export type Adjustment = { brightness: number; contrast: number; color?: string };

// 蒙版只参与混合强度计算，保留原始透明通道和选区外的每个像素。
export function adjustSelection(pixels: Uint8ClampedArray, mask: Uint8ClampedArray, options: Adjustment) {
    if (pixels.length !== mask.length) throw new Error("选区尺寸与商品图不一致");
    const color = options.color;
    if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new Error("目标色无效");
    const channels = color && [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));
    let sum = 0;
    let weight = 0;
    for (let index = 0; index < pixels.length; index += 4) {
        const alpha = mask[index + 3] * pixels[index + 3];
        if (!alpha) continue;
        weight += alpha;
        sum += luminance(pixels, index) * alpha;
    }
    if (!weight) throw new Error("请先在商品上涂抹需要处理的区域");
    const average = sum / weight;
    for (let index = 0; index < pixels.length; index += 4) {
        if (!mask[index + 3] || !pixels[index + 3]) continue;
        const opacity = mask[index + 3] / 255;
        const shade = luminance(pixels, index) - average;
        for (let channel = 0; channel < 3; channel++) {
            const original = pixels[index + channel];
            const adjusted = channels ? channels[channel] + shade : (original - 128) * options.contrast + 128 + options.brightness;
            pixels[index + channel] = original + opacity * (Math.max(0, Math.min(255, adjusted)) - original);
        }
    }
}

function luminance(pixels: Uint8ClampedArray, index: number) {
    return pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722;
}
