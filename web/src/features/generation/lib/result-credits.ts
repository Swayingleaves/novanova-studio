import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

type JsonRecord = Record<string, unknown>;

export type ResultCreditInfo = {
    chargedCredits?: string;
    imagePassCovered?: boolean;
};

/** 规范化积分文本，仅接受有限非负数并去除多余小数零。 */
export function normalizeChargedCredits(value: unknown): string | undefined {
    if (typeof value !== "string" && typeof value !== "number") return undefined;
    const raw = typeof value === "string" ? value.trim() : String(value);
    if (!raw) return undefined;
    try {
        const amount = creditAmount(raw);
        if (!amount.isFinite() || amount.isNegative()) return undefined;
        return creditText(amount);
    } catch {
        return undefined;
    }
}

/** 将单次任务总扣费按产出条数均分，避免多图卡片重复显示整单价格。 */
export function splitChargedCredits(total: unknown, itemCount: number): string | undefined {
    const normalized = normalizeChargedCredits(total);
    if (normalized === undefined) return undefined;
    if (!Number.isFinite(itemCount) || itemCount <= 1) return normalized;
    return creditText(creditAmount(normalized).div(itemCount));
}

/** 按结算优先级从任务请求/结果快照提取最终扣除积分与畅享卡标记。 */
export function readTaskChargedCredits(task: { requestData?: unknown; resultData?: unknown }): ResultCreditInfo {
    const requestData = asRecord(task.requestData);
    const resultData = asRecord(task.resultData);
    if (requestData?.imagePassCovered === true) {
        return { chargedCredits: "0", imagePassCovered: true };
    }
    const candidates = [
        readNested(resultData, "costSettlement", "actualCredits"),
        readNested(resultData, "tokenSettlement", "actualCredits"),
        requestData?.chargedCredits,
        readNested(requestData, "videoBilling", "chargedCredits"),
    ];
    for (const candidate of candidates) {
        const normalized = normalizeChargedCredits(candidate);
        if (normalized !== undefined) {
            return { chargedCredits: normalized };
        }
    }
    return {};
}

function asRecord(value: unknown): JsonRecord | undefined {
    return typeof value === "object" && value !== null ? (value as JsonRecord) : undefined;
}

function readNested(root: JsonRecord | undefined, sectionKey: string, valueKey: string): unknown {
    const section = asRecord(root?.[sectionKey]);
    return section?.[valueKey];
}
