export const viralCloneModes = [
    { key: "singleShot", name: "短视频一键复刻", group: "core", badge: "推荐", summary: "自动识别单/多镜头切点，智能匹配直出或首帧精控" },
    { key: "characterSwap", name: "人物换角复刻", group: "core", badge: "换角", summary: "保持场景姿态，精准替换出镜人物" },
    { key: "productPromo", name: "商品带货复刻", group: "scenario", badge: "带货", summary: "联动商品库，复刻爆款种草演示" },
    { key: "talkingHead", name: "口播数字人复刻", group: "scenario", badge: "口播", summary: "复刻口播神态手势并支持改写台词" },
] as const;

export type ViralCloneKey = (typeof viralCloneModes)[number]["key"] | "multiShot";

export const viralCloneGroups = [
    { name: "核心复刻", keys: ["singleShot", "characterSwap"] as ViralCloneKey[] },
    { name: "专项场景", keys: ["productPromo", "talkingHead"] as ViralCloneKey[] },
] as const;

export type AudioStrategy = "native" | "keepSource" | "mute";

/** 统一主工作台业务场景预设（取消人工单/多镜入口，交由智能路由自动判定）。 */
export const viralCloneScenarioPresets = [
    { key: "singleShot", label: "通用复刻", badge: "通用", summary: "智能识别单/多镜头，自动匹配直出或精控" },
    { key: "characterSwap", label: "人物换角", badge: "换角", summary: "保持场景姿态，精准替换出镜人物" },
    { key: "productPromo", label: "商品带货", badge: "带货", summary: "联动商品库，复刻爆款种草演示" },
    { key: "talkingHead", label: "口播复刻", badge: "口播", summary: "复刻口播神态手势并支持改写台词" },
] as const;

export function normalizeScenarioToolKey(mode?: string | null): ViralCloneKey {
    if (mode === "characterSwap" || mode === "productPromo" || mode === "talkingHead") {
        return mode;
    }
    return "singleShot";
}

export type CloneMode = "direct" | "storyboard";

export const CLONE_MODE_OPTIONS: Array<{ value: CloneMode; label: string; hint: string }> = [
    { value: "direct", label: "直出复刻", hint: "跳过拆解和首帧，直接将原视频 + 替换图 + 提示词发给视频模型" },
    { value: "storyboard", label: "首帧精控", hint: "先拆解脚本并生成替换首帧图，再逐镜生成视频并合片" },
];

export type RoutePreference = "auto" | CloneMode;

export const ROUTE_PREFERENCE_OPTIONS: Array<{ value: RoutePreference; label: string; hint: string }> = [
    { value: "auto", label: "智能路由（推荐）", hint: "单镜且支持全能参考时走直出，多镜或超上限自动走首帧精控" },
    ...CLONE_MODE_OPTIONS,
];

export function defaultCloneModeForTool(toolKey: ViralCloneKey): CloneMode {
    return toolKey === "singleShot" ? "direct" : "storyboard";
}

export const DEFAULT_MAX_SHOT_DURATION_SECONDS = 15;

export type SegmentStrategy = "auto" | "cut";

export const SEGMENT_STRATEGY_OPTIONS: Array<{ value: SegmentStrategy; label: string; hint: string }> = [
    { value: "auto", label: "智能防膨胀合并（推荐）", hint: "按条计费合并为最少段数；按秒/Token 计费自动合并低于模型最小时长的短镜，防止总时长膨胀和重复扣费" },
    { value: "cut", label: "按转场精细逐镜（画质优先）", hint: "保留原视频真实转场切点逐镜独立生成；若短镜低于模型最小时长，总生成时长会高于原片" },
];

export const AUDIO_STRATEGY_OPTIONS: Array<{ value: AudioStrategy; label: string; hint: string }> = [
    { value: "native", label: "模型原生配音", hint: "由视频模型按台词与氛围生成声音" },
    { value: "keepSource", label: "保留原视频音轨", hint: "合成时贴回原视频声音（浏览器本地处理）" },
    { value: "mute", label: "静音无声", hint: "输出纯画面无音轨成片" },
];

export const JOB_STATUS_LABELS: Record<string, string> = {
    pending: "排队中",
    analyzing: "拆解分析中",
    waitingScript: "待确认脚本",
    generatingFrames: "生成首帧图中",
    waitingFrames: "待确认首帧图",
    generatingVideos: "生成视频中",
    composing: "待合成成片",
    success: "已完成",
    failed: "失败",
    canceled: "已取消",
};

export const SHOT_STATUS_LABELS: Record<string, string> = {
    pending: "待处理",
    frameRunning: "生首帧中",
    frameReady: "首帧就绪",
    videoRunning: "生视频中",
    success: "已完成",
    failed: "失败",
};

const BUILTIN_TEMPLATE_KEYS: Record<ViralCloneKey, readonly string[]> = {
    singleShot: ["faithful", "cinematic", "vibrant"],
    multiShot: ["storyline", "fastCut", "vlog"],
    characterSwap: ["faceAndStyle", "fashionLook"],
    productPromo: ["unboxDemo", "lifestyleUse"],
    talkingHead: ["knowledgeShare", "emotionalHook"],
};

const MERGED_MULTI_SHOT_TEMPLATES = new Set(["storyline", "fastCut", "vlog"]);

/**
 * 若内置模板尚未配置自定义封面，则返回站内预设示意图地址。
 */
export function resolveBuiltinTemplateCover(toolKey: ViralCloneKey, templateKey: string, coverUrl?: string): string {
    if (coverUrl && coverUrl.trim()) return coverUrl;
    if (toolKey === "singleShot" && MERGED_MULTI_SHOT_TEMPLATES.has(templateKey)) {
        return `/viral-clone/templates/multiShot-${templateKey}.webp`;
    }
    if (BUILTIN_TEMPLATE_KEYS[toolKey]?.includes(templateKey)) {
        return `/viral-clone/templates/${toolKey}-${templateKey}.webp`;
    }
    return "";
}
