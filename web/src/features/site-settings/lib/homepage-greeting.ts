export const HOMEPAGE_GREETING_MAX_LENGTH = 80;

export type GreetingFontKey = "default" | "bricolage" | "syne" | "fredoka" | "serif" | "mono";

export type AppliedGreetingFontKey = Exclude<GreetingFontKey, "default">;

export type GreetingFontSpan = {
    start: number;
    end: number;
    fontKey: AppliedGreetingFontKey;
};

export type GreetingFontPreset = {
    key: GreetingFontKey;
    label: string;
    sample: string;
    hint?: string;
    fontFamily?: string;
    className?: string;
};

export const GREETING_FONT_PRESETS: readonly GreetingFontPreset[] = [
    { key: "default", label: "默认", sample: "Aa" },
    {
        key: "bricolage",
        label: "Bricolage",
        sample: "Aa",
        hint: "几何圆润无衬线（拉丁字母全集）",
        fontFamily: '"Novanova Bricolage", sans-serif',
    },
    {
        key: "syne",
        label: "Syne",
        sample: "Aa",
        hint: "潮流几何宽体（拉丁字母全集）",
        fontFamily: '"Novanova Syne", sans-serif',
    },
    {
        key: "fredoka",
        label: "Fredoka",
        sample: "na",
        hint: "圆润品牌圆体（内置子集仅含 N/A/n/a 字母）",
        fontFamily: '"Nana Fredoka", "Novanova Bricolage", sans-serif',
        className: "inline-block px-[0.04em] align-baseline text-[1.12em] leading-none font-medium",
    },
    {
        key: "serif",
        label: "衬线",
        sample: "宋",
        hint: "系统衬线字体（中文/英文通用）",
        fontFamily: 'Georgia, "Noto Serif SC", "Songti SC", "Times New Roman", serif',
    },
    {
        key: "mono",
        label: "等宽",
        sample: "01",
        hint: "系统等宽字体（中文/英文通用）",
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    },
];

const APPLIED_FONT_KEY_SET = new Set<string>(
    GREETING_FONT_PRESETS.filter((item) => item.key !== "default").map((item) => item.key),
);

const PRESET_BY_KEY = new Map<GreetingFontKey, GreetingFontPreset>(
    GREETING_FONT_PRESETS.map((item) => [item.key, item]),
);

export function getGreetingFontPreset(fontKey: GreetingFontKey): GreetingFontPreset {
    return PRESET_BY_KEY.get(fontKey) ?? GREETING_FONT_PRESETS[0];
}

/** 归一化分段字体数组：过滤非法项、裁剪越界、排序并去除重叠（前段优先），合并相邻同字体区间。 */
export function normalizeGreetingFontSpans(
    rawSpans: readonly Partial<GreetingFontSpan>[] | null | undefined,
    textLength: number,
): GreetingFontSpan[] {
    if (!Array.isArray(rawSpans) || textLength <= 0) return [];
    const valid: GreetingFontSpan[] = [];
    for (const entry of rawSpans) {
        if (!entry || typeof entry.fontKey !== "string" || !APPLIED_FONT_KEY_SET.has(entry.fontKey)) continue;
        const start = Math.max(0, Math.min(textLength, Math.floor(Number(entry.start))));
        const end = Math.max(0, Math.min(textLength, Math.floor(Number(entry.end))));
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        valid.push({ start, end, fontKey: entry.fontKey as AppliedGreetingFontKey });
    }
    valid.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));
    const merged: GreetingFontSpan[] = [];
    for (const span of valid) {
        const last = merged[merged.length - 1];
        if (!last) {
            merged.push(span);
            continue;
        }
        if (span.start < last.end) {
            if (span.end <= last.end) continue;
            merged.push({ ...span, start: last.end });
        } else if (span.start === last.end && span.fontKey === last.fontKey) {
            last.end = span.end;
        } else {
            merged.push(span);
        }
    }
    return merged;
}

/** 为 [start, end) 应用指定字体；会自动拆分或清除重叠区间，fontKey 为 default 时清除该选区字体。 */
export function applyGreetingFontSpan(
    spans: readonly GreetingFontSpan[],
    rawStart: number,
    rawEnd: number,
    fontKey: GreetingFontKey,
    textLength: number,
): GreetingFontSpan[] {
    const start = Math.max(0, Math.min(textLength, Math.floor(rawStart)));
    const end = Math.max(0, Math.min(textLength, Math.floor(rawEnd)));
    if (end <= start) return normalizeGreetingFontSpans(spans, textLength);

    const next: GreetingFontSpan[] = [];
    for (const span of spans) {
        if (span.end <= start || span.start >= end) {
            next.push(span);
            continue;
        }
        if (span.start < start) {
            next.push({ start: span.start, end: start, fontKey: span.fontKey });
        }
        if (span.end > end) {
            next.push({ start: end, end: span.end, fontKey: span.fontKey });
        }
    }
    if (fontKey !== "default") {
        next.push({ start, end, fontKey });
    }
    return normalizeGreetingFontSpans(next, textLength);
}

/** 在文本发生插入/删除/替换时同步平移和裁剪既有字体区间，避免字体错位。 */
export function adjustGreetingSpansForTextEdit(
    prevText: string,
    nextText: string,
    spans: readonly GreetingFontSpan[],
): GreetingFontSpan[] {
    if (!spans.length || !nextText.length) return [];
    if (prevText === nextText) return normalizeGreetingFontSpans(spans, nextText.length);

    let prefix = 0;
    const minLen = Math.min(prevText.length, nextText.length);
    while (prefix < minLen && prevText[prefix] === nextText[prefix]) {
        prefix += 1;
    }

    let suffix = 0;
    while (
        suffix < minLen - prefix &&
        prevText[prevText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
    ) {
        suffix += 1;
    }

    const oldChangeEnd = prevText.length - suffix;
    const newChangeEnd = nextText.length - suffix;
    const delta = nextText.length - prevText.length;

    const adjusted: GreetingFontSpan[] = [];
    for (const span of spans) {
        // 完全在修改区域之前
        if (span.end <= prefix) {
            adjusted.push(span);
            continue;
        }
        // 完全在修改区域之后
        if (span.start >= oldChangeEnd) {
            adjusted.push({
                start: span.start + delta,
                end: span.end + delta,
                fontKey: span.fontKey,
            });
            continue;
        }
        // 与修改区域重叠：保留未改动的前缀或后缀部分，避免新输入文本意外继承旧字体
        const keptStart = span.start < prefix ? span.start : newChangeEnd;
        const keptEnd = span.end > oldChangeEnd ? span.end + delta : prefix;
        if (span.start < prefix && span.end > oldChangeEnd) {
            if (prefix > span.start) {
                adjusted.push({ start: span.start, end: prefix, fontKey: span.fontKey });
            }
            if (span.end + delta > newChangeEnd) {
                adjusted.push({ start: newChangeEnd, end: span.end + delta, fontKey: span.fontKey });
            }
        } else if (keptEnd > keptStart) {
            adjusted.push({ start: keptStart, end: keptEnd, fontKey: span.fontKey });
        }
    }
    return normalizeGreetingFontSpans(adjusted, nextText.length);
}

/** 构造默认欢迎词的 nana 特色字体片段（仅在未配置自定义欢迎词时使用）。 */
export function defaultGreetingSpansForText(text: string): GreetingFontSpan[] {
    const start = text.toLowerCase().indexOf("nana");
    if (start < 0) return [];
    return [{ start, end: start + 4, fontKey: "fredoka" }];
}

/** 按字体区间拆分欢迎词文本，返回连续的可渲染片段数组。 */
export function buildGreetingSegments(
    text: string,
    spans: readonly GreetingFontSpan[],
): Array<{ text: string; fontKey: GreetingFontKey }> {
    if (!text) return [];
    const normalized = normalizeGreetingFontSpans(spans, text.length);
    if (!normalized.length) return [{ text, fontKey: "default" }];

    const segments: Array<{ text: string; fontKey: GreetingFontKey }> = [];
    let cursor = 0;
    for (const span of normalized) {
        if (span.start > cursor) {
            segments.push({ text: text.slice(cursor, span.start), fontKey: "default" });
        }
        segments.push({ text: text.slice(span.start, span.end), fontKey: span.fontKey });
        cursor = span.end;
    }
    if (cursor < text.length) {
        segments.push({ text: text.slice(cursor), fontKey: "default" });
    }
    return segments;
}

/** 生成用于脏检查与默认态比对的稳定签名。 */
export function greetingDraftSignature(draft: {
    text: string | null;
    showLogo: boolean;
    spans: readonly GreetingFontSpan[];
}): string {
    const trimmed = draft.text?.trim() || "";
    return JSON.stringify({
        text: trimmed || null,
        showLogo: Boolean(draft.showLogo),
        spans: trimmed ? normalizeGreetingFontSpans(draft.spans, trimmed.length) : [],
    });
}
