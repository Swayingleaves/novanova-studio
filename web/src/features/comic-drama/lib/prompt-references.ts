import type { ComicDramaPromptVersion } from "../types";

/** 读取可编辑正文，旧版本保留原有文本。 */
export function readPromptBody(version?: ComicDramaPromptVersion | null): string {
    const body = version?.sourceSnapshot?.promptBody;
    return typeof body === "string" ? body : version?.prompt || "";
}

/** 读取由系统维护的参考图片说明。 */
export function readReferenceInstructions(version?: ComicDramaPromptVersion | null): string {
    const instructions = version?.sourceSnapshot?.referenceInstructions;
    return typeof instructions === "string" ? instructions : "";
}

/** 复制时合并当前正文与来源版本的系统说明。 */
export function fullPromptWithBody(body: string, version?: ComicDramaPromptVersion | null): string {
    const instructions = readReferenceInstructions(version);
    return body.trim() + (instructions ? `\n\n${instructions}` : "");
}

const AUTO_SUBTITLE_SEGMENT_RE =
    /(?:\r?\n)?【字幕】[^\r\n]*|(?:\r?\n)?(?:(?:\d+(?:\.\d+)?\s*[~～\-—至到]\s*\d+(?:\.\d+)?\s*秒(?:台词时段)?|仅在人物开口说出台词的对应时段)[，,]?)?画面底部居中同步显示清晰简洁的中文字幕(?:「[^」]*」)?，字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。|(?:\r?\n)?(?:(?:\d+(?:\.\d+)?\s*[~～\-—至到]\s*\d+(?:\.\d+)?\s*秒|对应台词时段)显示中文字幕「[^」]*」[；;、，,]?)+画面底部居中、字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。/g;
const NEGATIVE_SUBTITLE_PHRASE_RE =
    /(?:画面)?(?:无|不要|不显示|不出现|不含|禁止出现|禁止)(?:任何)?(?:文字[与和、]?|中文)?字幕[，、。]?/g;
const AI_SUBTITLE_SENTENCE_RE =
    /(?:\r?\n)?[^。！？\r\n]*(?:显示|呈现|叠加|配有)[^。！？\r\n]*字幕[^。！？\r\n]*[。！？]?/g;
const TIME_SLICE_RE = /(\d+(?:\.\d+)?)\s*[~～\-—至到]\s*(\d+(?:\.\d+)?)\s*秒\s*[：:]([^；;\r\n]+)/g;
const SPEAKER_PREFIX_RE = /^([\u4e00-\u9fa5A-Za-z0-9·]{1,12})[：:]\s*(.+)$/;
const SPEECH_CUE_RE = /说出|开口|低声|沉声|喊|说道|台词|旁白|嘴唇开合|冷笑说|问道|轻声说|喝道/;

function stripOuterQuotes(value: string): string {
    let s = value.trim();
    while (
        s.length >= 2 && (
            (s.startsWith("“") && s.endsWith("”"))
            || (s.startsWith('"') && s.endsWith('"'))
            || (s.startsWith("「") && s.endsWith("」"))
        )
    ) {
        s = s.slice(1, -1).trim();
    }
    return s;
}

function normalizeForMatch(value: string): string {
    return value.replace(/[，。！？、；：,.!?;:“”"'‘’《》「」\s]/g, "");
}

function parseDialogueLines(dialogueVoiceover?: string): Array<{ speaker: string; text: string }> {
    if (!dialogueVoiceover?.trim()) return [];
    const lines: Array<{ speaker: string; text: string }> = [];
    for (const rawLine of dialogueVoiceover.split(/\r?\n/)) {
        const trimmed = stripOuterQuotes(rawLine);
        if (!trimmed) continue;
        const match = SPEAKER_PREFIX_RE.exec(trimmed);
        if (match) {
            const spoken = stripOuterQuotes(match[2]);
            if (spoken) lines.push({ speaker: match[1].trim(), text: spoken });
        } else {
            lines.push({ speaker: "", text: trimmed });
        }
    }
    return lines;
}

function findBestTimeRange(
    line: { speaker: string; text: string },
    slices: Array<{ rangeLabel: string; content: string }>,
): string {
    if (slices.length === 0) return "";
    const normLine = normalizeForMatch(line.text);
    if (normLine.length >= 2) {
        for (const slice of slices) {
            if (normalizeForMatch(slice.content).includes(normLine)) return slice.rangeLabel;
        }
        if (normLine.length >= 4) {
            const prefix = normLine.slice(0, Math.min(6, normLine.length));
            for (const slice of slices) {
                if (normalizeForMatch(slice.content).includes(prefix)) return slice.rangeLabel;
            }
        }
    }
    if (line.speaker) {
        for (const slice of slices) {
            if (slice.content.includes(line.speaker) && SPEECH_CUE_RE.test(slice.content)) return slice.rangeLabel;
        }
    }
    for (const slice of slices) {
        if (SPEECH_CUE_RE.test(slice.content)) return slice.rangeLabel;
    }
    return "";
}

/** 与服务端保持一致：切换「生成字幕」时同步增删最终提示词正文中的画面字幕说明（自动匹配台词所在秒数区间）。 */
export function syncSubtitleInPromptBody(body: string, includeSubtitles: boolean, dialogueVoiceover?: string): string {
    if (!body.trim()) return body;
    let cleaned = body.replace(AUTO_SUBTITLE_SEGMENT_RE, "").trim();
    if (!includeSubtitles) {
        cleaned = cleaned.replace(AI_SUBTITLE_SENTENCE_RE, "").trim();
        return cleaned.replace(/\n{3,}/g, "\n\n").trim();
    }
    cleaned = cleaned.replace(NEGATIVE_SUBTITLE_PHRASE_RE, "").trim();
    if (cleaned.includes("字幕")) {
        return cleaned.replace(/\n{3,}/g, "\n\n").trim();
    }
    const lines = parseDialogueLines(dialogueVoiceover);
    const slices: Array<{ rangeLabel: string; content: string }> = [];
    for (const match of cleaned.matchAll(TIME_SLICE_RE)) {
        slices.push({ rangeLabel: `${match[1]}~${match[2]} 秒`, content: match[3] });
    }
    let clause: string;
    if (lines.length === 0) {
        clause = "画面底部居中同步显示清晰简洁的中文字幕，字体干净易读且不遮挡画面主体。";
    } else if (lines.length === 1) {
        const range = findBestTimeRange(lines[0], slices);
        const prefix = range ? `${range}台词时段，` : "仅在人物开口说出台词的对应时段，";
        clause = `${prefix}画面底部居中同步显示清晰简洁的中文字幕「${lines[0].text}」，字体干净易读且不遮挡人物面部，其余无台词时段不显示字幕。`;
    } else {
        const joined = lines.map((line) => {
            const range = findBestTimeRange(line, slices);
            return `${range || "对应台词时段"}显示中文字幕「${line.text}」`;
        }).join("；");
        clause = `${joined}，画面底部居中、字体干净易读且不遮挡人物面部，其余无台词时段不显示字幕。`;
    }
    const sceneSectionIndex = cleaned.indexOf("\n场景：");
    if (sceneSectionIndex > 0) {
        return `${cleaned.slice(0, sceneSectionIndex)}\n${clause}${cleaned.slice(sceneSectionIndex)}`;
    }
    return cleaned ? `${cleaned}\n【字幕】${clause}` : `【字幕】${clause}`;
}
