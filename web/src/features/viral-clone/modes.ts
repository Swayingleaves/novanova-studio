export const viralCloneModes = [
    { key: "singleShot", name: "短视频一镜复刻", group: "core", badge: "推荐", summary: "15 秒内单镜高效复刻动作与运镜" },
    { key: "multiShot", name: "多镜头全片复刻", group: "core", badge: "长片", summary: "自动分镜切点→逐镜生成→自动合片" },
    { key: "characterSwap", name: "人物换角复刻", group: "core", badge: "换角", summary: "保持场景姿态，精准替换出镜人物" },
    { key: "productPromo", name: "商品带货复刻", group: "scenario", badge: "带货", summary: "联动商品库，复刻爆款种草演示" },
    { key: "talkingHead", name: "口播数字人复刻", group: "scenario", badge: "口播", summary: "复刻口播神态手势并支持改写台词" },
] as const;

export type ViralCloneKey = (typeof viralCloneModes)[number]["key"];

export const viralCloneGroups = [
    { name: "核心复刻", keys: ["singleShot", "multiShot", "characterSwap"] as ViralCloneKey[] },
    { name: "专项场景", keys: ["productPromo", "talkingHead"] as ViralCloneKey[] },
] as const;

export type AudioStrategy = "native" | "keepSource" | "mute";

export const AUDIO_STRATEGY_OPTIONS: Array<{ value: AudioStrategy; label: string; hint: string }> = [
    { value: "native", label: "模型原生配音", hint: "由视频模型按台词与氛围生成声音" },
    { value: "keepSource", label: "保留原视频音轨", hint: "成片后通过 FFmpeg 贴回原视频声音" },
    { value: "mute", label: "静音无声", hint: "输出纯画面无音轨成片" },
];

export const JOB_STATUS_LABELS: Record<string, string> = {
    pending: "排队中",
    analyzing: "拆解分析中",
    waitingScript: "待确认脚本",
    generatingFrames: "生成首帧图中",
    waitingFrames: "待确认首帧图",
    generatingVideos: "生成视频中",
    composing: "合片与音轨处理中",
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

/**
 * 若内置模板尚未配置自定义封面，则返回站内预设示意图地址。
 */
export function resolveBuiltinTemplateCover(toolKey: ViralCloneKey, templateKey: string, coverUrl?: string): string {
    if (coverUrl && coverUrl.trim()) return coverUrl;
    if (BUILTIN_TEMPLATE_KEYS[toolKey]?.includes(templateKey)) {
        return `/viral-clone/templates/${toolKey}-${templateKey}.webp`;
    }
    return "";
}
