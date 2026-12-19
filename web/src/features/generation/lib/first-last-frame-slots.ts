import type { ReferenceImage } from "@/features/generation/types/image";

/** 首尾帧槽位标识：first 表示首帧，last 表示尾帧。 */
export type FirstLastFrameSlotKey = "first" | "last";

/** 首尾帧两个独立槽位对应的参考图。 */
export type FirstLastFrameSlots = {
    first: ReferenceImage | null;
    last: ReferenceImage | null;
};

/**
 * 读取参考图数组中的首帧与尾帧槽位。
 * <p>
 * 列表中只要任意一张图片显式携带 frameRole，就严格按槽位角色读取，避免先上传尾帧或删除首帧时串位；
 * 否则兼容旧的按数组顺序读取（[0]=首帧，[1]=尾帧）。
 *
 * @param references 当前参考图列表
 * @returns 首帧和尾帧对应的参考图对象（空槽为 null）
 */
export function readFirstLastFrameSlots(references: readonly ReferenceImage[]): FirstLastFrameSlots {
    const hasExplicitRole = references.some((item) => item.frameRole === "first" || item.frameRole === "last");
    if (hasExplicitRole) {
        return {
            first: references.find((item) => item.frameRole === "first") ?? null,
            last: references.find((item) => item.frameRole === "last") ?? null,
        };
    }
    return {
        first: references[0] ?? null,
        last: references[1] ?? null,
    };
}

/**
 * 更新首帧或尾帧槽位，并始终按 [首帧, 尾帧] 顺序输出非空列表。
 *
 * @param references 当前参考图列表
 * @param slot 目标槽位（first 或 last）
 * @param image 新图片；传 null 表示清空该槽位
 * @returns 更新后的参考图列表，保证落库与请求参数顺序与槽位一致
 */
export function setFirstLastFrameSlot(
    references: readonly ReferenceImage[],
    slot: FirstLastFrameSlotKey,
    image: ReferenceImage | null,
): ReferenceImage[] {
    const slots = readFirstLastFrameSlots(references);
    const nextSlots: FirstLastFrameSlots = {
        ...slots,
        [slot]: image ? { ...image, frameRole: slot } : null,
    };
    const result: ReferenceImage[] = [];
    if (nextSlots.first) result.push({ ...nextSlots.first, frameRole: "first" });
    if (nextSlots.last) result.push({ ...nextSlots.last, frameRole: "last" });
    return result;
}

/**
 * 将参考图列表归一化为首尾帧结构：最多保留 2 张，并补齐 first/last 角色。
 *
 * @param references 原始参考图列表
 * @returns 归一化后的首尾帧参考图列表
 */
export function normalizeReferencesForFirstLastFrame(references: readonly ReferenceImage[]): ReferenceImage[] {
    const slots = readFirstLastFrameSlots(references);
    const result: ReferenceImage[] = [];
    if (slots.first) result.push({ ...slots.first, frameRole: "first" });
    if (slots.last) result.push({ ...slots.last, frameRole: "last" });
    return result;
}

/**
 * 按先首帧后尾帧的顺序返回当前空槽列表。
 *
 * @param references 当前参考图列表
 * @returns 仍可填入图片的空槽键数组
 */
export function findEmptyFirstLastFrameSlots(references: readonly ReferenceImage[]): FirstLastFrameSlotKey[] {
    const slots = readFirstLastFrameSlots(references);
    const empty: FirstLastFrameSlotKey[] = [];
    if (!slots.first) empty.push("first");
    if (!slots.last) empty.push("last");
    return empty;
}
