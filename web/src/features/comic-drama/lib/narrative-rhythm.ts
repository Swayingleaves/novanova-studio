/** 漫剧分镜拆解与一键出集共用的默认叙事节奏。 */
export const DEFAULT_NARRATIVE_RHYTHM = "紧凑利落";

/** 与后端 DTO @Size(max = 120) 保持一致的叙事节奏最大长度。 */
export const MAX_NARRATIVE_RHYTHM_LENGTH = 120;

/** 叙事节奏预设选项结构。 */
export type NarrativeRhythmPreset = {
    /** 写入接口与分镜指令的节奏名称。 */
    value: string;
    /** 展示在下拉项右侧的简短节奏说明，帮助区分适用场景。 */
    hint: string;
};

/** 内置叙事节奏预设：前 4 项保持原有选项顺序，后续补充常见漫剧/短剧节奏。 */
export const NARRATIVE_RHYTHM_PRESETS: readonly NarrativeRhythmPreset[] = [
    { value: "紧凑利落", hint: "快切推进、直奔冲突" },
    { value: "高潮反转", hint: "层层递进、转折爆发" },
    { value: "舒缓写意", hint: "长镜留白、氛围沉浸" },
    { value: "激烈打斗", hint: "高频动作、强冲击切镜" },
    { value: "快节奏爽感", hint: "短平快钩子、强情绪反馈" },
    { value: "悬疑铺垫", hint: "线索递进、暗藏张力" },
    { value: "细腻抒情", hint: "微表情特写、情绪流转" },
    { value: "轻松喜剧", hint: "反差停顿、轻快俏皮" },
    { value: "对话博弈", hint: "正反打交锋、潜台词特写" },
    { value: "惊悚压抑", hint: "低频逼近、突发惊吓" },
    { value: "史诗宏大", hint: "大景调度、厚重推进" },
    { value: "蒙太奇快剪", hint: "多线交错、浓缩时空" },
];

/**
 * 根据当前输入筛选叙事节奏预设。
 * 输入为空或与任一预设名称精确一致时返回全部预设，便于已有默认值时点开直接切换；
 * 否则按名称或说明进行不区分大小写的包含匹配，纯自定义文案无匹配时返回空列表。
 */
export function filterNarrativeRhythmPresets(input: string): readonly NarrativeRhythmPreset[] {
    const query = input.trim().toLowerCase();
    if (!query || NARRATIVE_RHYTHM_PRESETS.some((item) => item.value.toLowerCase() === query)) {
        return NARRATIVE_RHYTHM_PRESETS;
    }
    return NARRATIVE_RHYTHM_PRESETS.filter(
        (item) => item.value.toLowerCase().includes(query) || item.hint.toLowerCase().includes(query),
    );
}

/**
 * 规范化输入中的叙事节奏文本：兜底空值并限制最大长度。
 * 保留首尾以外及输入过程中的空格，避免输入法或短语录入时空格被意外清除。
 */
export function normalizeNarrativeRhythmInput(value?: string): string {
    return (value ?? "").slice(0, MAX_NARRATIVE_RHYTHM_LENGTH);
}

/**
 * 规范化待提交的叙事节奏文本：去除首尾空白并截断至后端允许的最大长度。
 */
export function finalizeNarrativeRhythm(value?: string): string {
    return (value ?? "").trim().slice(0, MAX_NARRATIVE_RHYTHM_LENGTH);
}
