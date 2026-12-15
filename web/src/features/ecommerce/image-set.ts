import { IMAGE_ASPECT_RATIOS } from "@/features/generation/lib/image-size-mappings";
import type { ImageSetAttempt, ImageSetItem, ImageSetProgress } from "@/services/api/ecommerce";

export const imageKinds = { white: "白底图", main: "主图", scene: "场景图", detail: "细节图", poster: "营销海报" };

export function presetItems(professional = false): ImageSetItem[] {
    const items: ImageSetItem[] = [
        { kind: "white", size: "1:1", note: "" },
        { kind: "main", size: "1:1", note: "正面展示商品全貌，主体清晰" },
        { kind: "scene", size: "3:4", note: "日常使用环境，自然光" },
        { kind: "scene", size: "3:4", note: "搭配同风格道具，俯拍构图" },
        { kind: "detail", size: "1:1", note: "突出表面纹理和材质" },
    ];
    if (professional) {
        items.splice(2, 0, { kind: "main", size: "4:5", note: "侧前方视角，表现商品轮廓" });
        items.splice(5, 0, { kind: "scene", size: "16:9", note: "远景横幅，左侧留白" });
        items.push({ kind: "detail", size: "1:1", note: "展示实物的加工细节" }, { kind: "poster", size: "3:4", note: "新品上市，简洁排版" });
    }
    return items;
}

export function suggestedItems(content: string): ImageSetItem[] {
    const invalid = new Error("规划结果格式不正确，已保留当前方案。");
    let result;
    try { result = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "")); }
    catch { throw invalid; }
    const items = result?.items;
    if (!Array.isArray(items) || items.length < 5 || items.length > 9 || !items.some(item => item?.kind === "main")) throw invalid;
    return items.map(item => {
        if (!item || typeof item.kind !== "string" || !Object.hasOwn(imageKinds, item.kind) || !IMAGE_ASPECT_RATIOS.includes(item.size)
            || typeof item.note !== "string" || item.note.length > 100) throw invalid;
        return { kind: item.kind, size: item.size, note: item.kind === "white" ? "" : item.note };
    });
}

export function mainPosition(items: ImageSetItem[], selection: number | undefined) {
    if (items.length === 1) return 0;
    if (selection !== undefined && selection <= items.length) return selection;
    const index = items.findIndex(item => item.kind === "main");
    return index < 0 ? -1 : index + 1;
}

export function pendingPositions({ record, attempts }: ImageSetProgress) {
    if (record.stopped) return [];
    const main = record.plan.mainPosition;
    return record.plan.items.map((_, index) => index + 1).filter(position =>
        (!main || record.selectedAttempt || main === position) && !attempts.some(item => item.position === position));
}

export function activeAttempt(item: ImageSetAttempt) {
    return item.task?.status === "pending" || item.task?.status === "running";
}

export function successfulVersions(progress: ImageSetProgress, position: number) {
    const { record, attempts } = progress;
    const locked = position === record.plan.mainPosition && record.selectedAttempt;
    return attempts.filter(item => item.position === position && (item.whiteKey || item.task?.status === "success"))
        .sort((a, b) => a.attempt === locked ? -1 : b.attempt === locked ? 1 : b.attempt - a.attempt);
}

export function totalCredits(prices: number[], positions: number[]) {
    const total = positions.reduce((sum, position) => {
        const price = prices[position - 1];
        if (!Number.isFinite(price) || price < 0) throw new Error("分项报价不完整，请重新报价。");
        return sum + price;
    }, 0);
    return Number(total.toFixed(8));
}
