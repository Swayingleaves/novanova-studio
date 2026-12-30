import type { ComicDramaPromptVersion, ComicDramaSettings, ComicDramaShot } from "../types";

/** 提示词快照中的结构化参考图片条目。 */
export type PromptReferenceEntry = {
    imageNumber: number;
    sourceType: string;
    sourceId: string;
    assetType: string;
    mediaId?: string;
    name: string;
    purpose: string;
    role?: string;
    storageKey?: string;
    url?: string;
};

const REFERENCE_SECTION_RE = /(?:^|\n)[ \t]*【参考资产】[ \t]*\n[^\n【]*/g;
const TIMELINE_SECTION_HEADER_RE = /\n+(?=【分镜时间轴)/;
const CONTROLLED_SUBTITLE_SECTION_RE = /(?:^|\n)[ \t]*【字幕约束】[ \t]*\n[^\n【]*/g;
const TIMELINE_DURATION_HEADER_RE = /【分镜时间轴\s*[（(]\s*(\d+)\s*秒\s*[）)]\s*】/;

/** 剥离正文中的【参考资产】只读说明段，防止重复保存或粘贴导致叠加。 */
export function stripReferenceSection(text: string): string {
    if (!text?.trim()) return "";
    return text
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(REFERENCE_SECTION_RE, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/** 读取可编辑正文，旧版本保留原有文本。 */
export function readPromptBody(version?: ComicDramaPromptVersion | null): string {
    const body = version?.sourceSnapshot?.promptBody;
    const raw = typeof body === "string" ? body : version?.prompt || "";
    return stripReferenceSection(raw);
}

/** 读取由系统维护的参考图片说明。 */
export function readReferenceInstructions(version?: ComicDramaPromptVersion | null): string {
    const instructions = version?.sourceSnapshot?.referenceInstructions;
    return typeof instructions === "string" ? instructions : "";
}

/** 解析提示词快照中的结构化参考图片条目列表。 */
export function parseReferenceEntries(version?: ComicDramaPromptVersion | null): PromptReferenceEntry[] {
    const raw = version?.sourceSnapshot?.referenceImages;
    if (!Array.isArray(raw)) return [];
    const entries: PromptReferenceEntry[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const obj = item as Record<string, unknown>;
        const imageNumber = Number(obj.imageNumber || 0);
        if (!Number.isFinite(imageNumber) || imageNumber <= 0) continue;
        entries.push({
            imageNumber,
            sourceType: String(obj.sourceType || ""),
            sourceId: String(obj.sourceId || ""),
            assetType: String(obj.assetType || ""),
            mediaId: typeof obj.mediaId === "string" ? obj.mediaId : undefined,
            name: String(obj.name || ""),
            purpose: String(obj.purpose || ""),
            role: typeof obj.role === "string" ? obj.role : undefined,
            storageKey: typeof obj.storageKey === "string" ? obj.storageKey : undefined,
            url: typeof obj.url === "string" ? obj.url : undefined,
        });
    }
    return entries.sort((a, b) => a.imageNumber - b.imageNumber);
}

/** 复制时合并当前正文与来源版本的系统说明（方案 A 自动插在【分镜时间轴】之前，其余正文前置）。 */
export function fullPromptWithBody(body: string, version?: ComicDramaPromptVersion | null): string {
    const normalizedBody = stripReferenceSection(body);
    const instructions = readReferenceInstructions(version);
    if (!instructions) return normalizedBody;
    if (!normalizedBody) return instructions;
    const match = TIMELINE_SECTION_HEADER_RE.exec(normalizedBody);
    if (match && match.index !== undefined) {
        return `${normalizedBody.slice(0, match.index)}\n\n${instructions}\n\n${normalizedBody.slice(match.index + match[0].length)}`;
    }
    return `${instructions}\n\n${normalizedBody}`;
}

/** 校验提示词中声明的时间轴秒数是否与当前镜头规划时长一致。 */
export function validatePromptTimelineDuration(body: string, plannedSeconds?: number | string | null): string | null {
    if (!body?.trim() || plannedSeconds === undefined || plannedSeconds === null) return null;
    const match = TIMELINE_DURATION_HEADER_RE.exec(body);
    if (!match) return null;
    const promptSec = Number(match[1]);
    const shotSec = Math.max(1, Math.round(Number(plannedSeconds)));
    if (!Number.isFinite(promptSec) || !Number.isFinite(shotSec)) return null;
    if (promptSec !== shotSec) {
        return `提示词时间轴为 ${promptSec} 秒，但当前镜头规划时长为 ${shotSec} 秒，建议 AI 重写或手动调整`;
    }
    return null;
}

/**
 * 实时计算已采用提示词是否已过期（Stale），并返回简短可读原因：
 * 1. 绑定参考图数量/身份相对快照发生变更；
 * 2. 镜头核心设定（时长/画面/对白/运镜/字幕/画风）相对快照发生变更；
 * 3. 时间轴总秒数与镜头规划时长不一致。
 */
export function computePromptStaleReason(
    shot: ComicDramaShot,
    adoptedPrompt: ComicDramaPromptVersion | null | undefined,
    settings: ComicDramaSettings | null | undefined,
    assetImageByVersionId: Map<string, string>,
    hasStoryboardImage = false,
): string | null {
    if (!adoptedPrompt || !adoptedPrompt.prompt?.trim()) return null;
    const snap = adoptedPrompt.sourceSnapshot as Record<string, unknown> | undefined;
    const reasons: string[] = [];

    // 1. 参考图变更检查
    const savedRefs = parseReferenceEntries(adoptedPrompt);
    const currentRefKeys: string[] = [];
    if (hasStoryboardImage) {
        currentRefKeys.push(`shot:${shot.id}`);
    }
    for (const vid of shot.assetVersionIds || []) {
        if (assetImageByVersionId.has(vid)) {
            currentRefKeys.push(`assetVersion:${vid}`);
        }
    }
    if (savedRefs.length > 0 || currentRefKeys.length > 0) {
        const savedRefKeys = savedRefs.map((entry) => `${entry.sourceType}:${entry.sourceId}`);
        if (savedRefKeys.join("|") !== currentRefKeys.join("|")) {
            reasons.push("参考图已变更");
        }
    }

    // 2. 核心镜头设定变更检查（仅在快照记录了对应字段时比对，避免旧版本误报）
    if (snap) {
        const snapDur = snap.durationSeconds;
        if (snapDur !== undefined && snapDur !== null && Math.round(Number(snapDur)) !== Math.round(Number(shot.durationSeconds || 0))) {
            reasons.push("时长已改");
        }
        const snapVis = typeof snap.visualDescription === "string" ? snap.visualDescription.trim() : null;
        if (snapVis !== null && snapVis !== (shot.visualDescription || "").trim()) {
            reasons.push("画面描述已改");
        }
        const snapDlg = typeof snap.dialogueVoiceover === "string" ? snap.dialogueVoiceover.trim() : null;
        if (snapDlg !== null && snapDlg !== (shot.dialogueVoiceover || "").trim()) {
            reasons.push("对白已改");
        }
        const snapCam = typeof snap.cameraMovement === "string" ? snap.cameraMovement.trim() : null;
        if (snapCam !== null && snapCam !== (shot.cameraMovement || "").trim()) {
            reasons.push("运镜已改");
        }
        const snapSub = snap.includeSubtitles;
        if (typeof snapSub === "boolean" && snapSub !== Boolean(shot.includeSubtitles)) {
            reasons.push("字幕设置已改");
        }
        const snapStyle = typeof snap.visualStyle === "string" ? snap.visualStyle.trim() : null;
        const effectiveStyle = (shot.styleOverride || settings?.visualStyle || "").trim();
        if (snapStyle !== null && effectiveStyle && snapStyle !== effectiveStyle && !shot.styleOverride) {
            reasons.push("画风已改");
        }
        if ("screenTextCallout" in snap) {
            const snapCallout = typeof snap.screenTextCallout === "string" ? snap.screenTextCallout.trim() : "";
            if (snapCallout !== (shot.screenTextCallout || "").trim()) {
                reasons.push("画面花字已改");
            }
        }
    }

    // 3. 时间轴与规划时长不一致
    const durationErr = validatePromptTimelineDuration(adoptedPrompt.prompt, shot.durationSeconds);
    if (durationErr && !reasons.includes("时长已改")) {
        reasons.push("时间轴秒数不匹配");
    }

    return reasons.length > 0 ? reasons.join(" · ") : null;
}

const NO_SUBTITLE_CONSTRAINT = "画面纯净无字幕、无文字、无水印";
const WATERMARK_ONLY_CONSTRAINT = "画面无水印";
const NO_SUBTITLE_CONSTRAINT_RE = /画面纯净无字幕(?:[、，,]?无文字)?(?:[、，,]?无水印)?/g;
const WATERMARK_ONLY_RE = /画面无水印/;
const AUTO_SUBTITLE_SEGMENT_RE =
    /(?:\r?\n)?【字幕】[^\r\n]*|(?:\r?\n)?(?:(?:\d+(?:\.\d+)?\s*[~～\-—至到]\s*\d+(?:\.\d+)?\s*秒(?:台词时段)?|仅在人物开口说出台词的对应时段)[，,]?)?画面底部居中同步显示清晰简洁的中文字幕(?:「[^」]*」)?，字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。|(?:\r?\n)?(?:(?:\d+(?:\.\d+)?\s*[~～\-—至到]\s*\d+(?:\.\d+)?\s*秒|对应台词时段)显示中文字幕「[^」]*」[；;、，,]?)+画面底部居中、字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。/g;
const NEGATIVE_SUBTITLE_PHRASE_RE =
    /(?:画面纯净)?(?:画面)?(?:无|不要|不显示|不出现|不含|禁止出现|禁止)(?:任何)?(?:文字[与和、]?|中文)?字幕(?:[、，,]?无文字)?[，、。]?/g;
const AI_SUBTITLE_SENTENCE_RE =
    /[，,；;]?\s*(?:仅在[^，。；！？\r\n]*|画面底部[^，。；！？\r\n]*|屏幕底部[^，。；！？\r\n]*)?(?:同步)?(?:显示|呈现|叠加|配有)(?:清晰简洁的)?(?:中文)?字幕(?:「[^」]*」)?(?:[，,][^。；！？\r\n]*不遮挡[^。；！？\r\n]*)?(?:[，,][^。；！？\r\n]*不显示字幕)?/g;
const TIME_SLICE_RE =
    /(\d+(?:\.\d+)?)\s*([~～\-—至到])\s*(\d+(?:\.\d+)?)\s*秒(?:\s*[（(][^）)\r\n]*[）)])?\s*[：:]([^；;\r\n]+)/g;
const SOUND_SECTION_INSERT_RE = /\n[ \t]*\n【声音设计】/;
const TIMELINE_SECTION_BOUNDARY_RE = /\n[ \t]*\n【分镜时间轴/;
const SPEAKER_PREFIX_RE = /^([\u4e00-\u9fa5A-Za-z0-9·]{1,12})[：:]\s*(.+)$/;
const SPEECH_CUE_RE = /说出|开口|低声|沉声|喊|说道|台词|旁白|嘴唇开合|冷笑说|问道|轻声说|喝道/;

function stripOuterQuotes(value: string): string {
    let s = value.trim();
    while (
        s.length >= 2 && (
            (s.startsWith("“") && s.endsWith("”"))
            || (s.startsWith("\"") && s.endsWith("\""))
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

function ensureNoSubtitleInStyleSection(prompt: string): string {
    const styleIdx = prompt.indexOf("【视觉风格与约束】");
    if (styleIdx < 0 || prompt.includes("无字幕")) return prompt;
    const afterStyle = prompt.slice(styleIdx);
    const boundaryMatch = TIMELINE_SECTION_BOUNDARY_RE.exec(afterStyle);
    const sectionEnd = boundaryMatch && boundaryMatch.index !== undefined ? styleIdx + boundaryMatch.index : prompt.length;
    const styleSection = prompt.slice(styleIdx, sectionEnd);
    let updatedStyle: string;
    if (WATERMARK_ONLY_RE.test(styleSection)) {
        updatedStyle = styleSection.replace(WATERMARK_ONLY_RE, NO_SUBTITLE_CONSTRAINT);
    } else {
        const trimmedStyle = styleSection.replace(/\s+$/, "");
        const prefix = trimmedStyle.endsWith("。") || trimmedStyle.endsWith("；") ? "" : "；";
        updatedStyle = `${trimmedStyle}${prefix}${NO_SUBTITLE_CONSTRAINT}。`;
    }
    return `${prompt.slice(0, styleIdx)}${updatedStyle}${prompt.slice(sectionEnd)}`;
}

/** 与服务端保持一致：使用独立受控【字幕约束】段同步增删最终提示词字幕说明，绝不误删时间戳与画面动作。 */
export function syncSubtitleInPromptBody(body: string, includeSubtitles: boolean, dialogueVoiceover?: string): string {
    if (!body.trim()) return body;
    const normalized = stripReferenceSection(body);
    let cleaned = normalized.replace(CONTROLLED_SUBTITLE_SECTION_RE, "\n");
    cleaned = cleaned.replace(AUTO_SUBTITLE_SEGMENT_RE, "").trim();
    if (!includeSubtitles) {
        cleaned = cleaned.replace(AI_SUBTITLE_SENTENCE_RE, "");
        cleaned = cleaned.replace(/[，,]{2,}/g, "，").replace(/[，,]\s*([。；;\n])/g, "$1");
        cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
        return ensureNoSubtitleInStyleSection(cleaned);
    }
    cleaned = cleaned.replace(NO_SUBTITLE_CONSTRAINT_RE, WATERMARK_ONLY_CONSTRAINT);
    cleaned = cleaned.replace(NEGATIVE_SUBTITLE_PHRASE_RE, "").trim();
    cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
    const lines = parseDialogueLines(dialogueVoiceover);
    const slices: Array<{ rangeLabel: string; content: string }> = [];
    for (const match of cleaned.matchAll(TIME_SLICE_RE)) {
        const rangeLabel = match[2] === "-" ? `${match[1]}-${match[3]}秒` : `${match[1]}~${match[3]} 秒`;
        slices.push({ rangeLabel, content: match[4] });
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
    const section = `【字幕约束】\n${clause}`;
    const soundHeaderMatch = SOUND_SECTION_INSERT_RE.exec(cleaned);
    if (soundHeaderMatch && soundHeaderMatch.index !== undefined) {
        return `${cleaned.slice(0, soundHeaderMatch.index)}\n\n${section}${cleaned.slice(soundHeaderMatch.index)}`;
    }
    const sceneSectionIndex = cleaned.indexOf("\n场景：");
    if (sceneSectionIndex > 0) {
        return `${cleaned.slice(0, sceneSectionIndex)}\n\n${section}${cleaned.slice(sceneSectionIndex)}`;
    }
    return cleaned ? `${cleaned}\n\n${section}` : section;
}
