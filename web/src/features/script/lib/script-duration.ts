import type { ScriptBlock, ScriptScene } from "../types";

/** 统一口径：去除空白字符后统计有效字数。 */
export function countVisibleScriptChars(text: string | null | undefined): number {
    if (!text) return 0;
    return text.replace(/\s+/g, "").length;
}

/** 节奏健康状态：仅在设置了 targetDurationSeconds > 0 且正文非空时返回。 */
export type DurationHealthStatus = "short" | "balanced" | "long" | null;

export type SceneDurationStats = {
    estimatedSeconds: number;
    totalChars: number;
    spokenChars: number;
    actionChars: number;
    dialogueRatioPercent: number;
};

export type EpisodeDurationStats = SceneDurationStats & {
    targetSeconds: number;
    status: DurationHealthStatus;
    sceneSeconds: number[];
};

/** 按 spoken(dialogue+narration)/4 + action(action+transition)/12 计算单场真实估算秒数。 */
export function estimateSingleSceneDuration(scene: Pick<ScriptScene, "blocks">): SceneDurationStats {
    let spokenChars = 0;
    let actionChars = 0;
    for (const block of scene.blocks || []) {
        const len = countVisibleScriptChars(block.content);
        if (block.blockType === "dialogue" || block.blockType === "narration") {
            spokenChars += len;
        } else {
            actionChars += len;
        }
    }
    const totalChars = spokenChars + actionChars;
    const rawSeconds = spokenChars / 4 + actionChars / 12;
    const estimatedSeconds = totalChars === 0 ? 0 : Math.max(1, Math.round(rawSeconds));
    const dialogueRatioPercent = totalChars === 0 ? 0 : Math.round((spokenChars * 100) / totalChars);
    return { estimatedSeconds, totalChars, spokenChars, actionChars, dialogueRatioPercent };
}

/** 计算整集真实时长、各场真实秒数及相对目标时长的健康度状态。 */
export function estimateEpisodeDuration(
    scenes: Array<Pick<ScriptScene, "blocks">>,
    targetDurationSeconds: number,
): EpisodeDurationStats {
    let spokenChars = 0;
    let actionChars = 0;
    const sceneSeconds: number[] = [];
    for (const scene of scenes || []) {
        const stats = estimateSingleSceneDuration(scene);
        spokenChars += stats.spokenChars;
        actionChars += stats.actionChars;
        sceneSeconds.push(stats.estimatedSeconds);
    }
    const totalChars = spokenChars + actionChars;
    const rawSeconds = spokenChars / 4 + actionChars / 12;
    const estimatedSeconds = totalChars === 0 ? 0 : Math.max(1, Math.round(rawSeconds));
    const dialogueRatioPercent = totalChars === 0 ? 0 : Math.round((spokenChars * 100) / totalChars);
    const targetSeconds = Math.max(0, Math.round(targetDurationSeconds || 0));
    let status: DurationHealthStatus = null;
    if (targetSeconds > 0 && totalChars > 0) {
        const ratio = rawSeconds / targetSeconds;
        if (ratio < 0.75) {
            status = "short";
        } else if (ratio > 1.25) {
            status = "long";
        } else {
            status = "balanced";
        }
    }
    return { estimatedSeconds, totalChars, spokenChars, actionChars, dialogueRatioPercent, targetSeconds, status, sceneSeconds };
}

/** 将秒数格式化为紧凑中文/英文时长文本。 */
export function formatScriptSeconds(seconds: number): string {
    const safe = Math.max(0, Math.round(seconds));
    if (safe < 60) return `${safe}s`;
    const minutes = Math.floor(safe / 60);
    const remain = safe % 60;
    return remain > 0 ? `${minutes}m${remain}s` : `${minutes}m`;
}

/** 对白传递方式选项（与服务端 ScriptDtos.ScriptBlock.deliveryType 对齐）。 */
export const SCRIPT_DELIVERY_TYPES: Array<{ value: NonNullable<ScriptBlock["deliveryType"]>; shortLabel: string }> = [
    { value: "normal", shortLabel: "" },
    { value: "os", shortLabel: "OS" },
    { value: "vo", shortLabel: "VO" },
    { value: "phone", shortLabel: "电话" },
    { value: "broadcast", shortLabel: "广播" },
];
