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
    /(?:\r?\n)?【字幕】[^\r\n]*|(?:\r?\n)?画面底部居中同步显示清晰简洁的中文字幕(?:「[^」]*」)?，字体干净易读且不遮挡(?:人物面部|画面主体)。/g;
const NEGATIVE_SUBTITLE_PHRASE_RE =
    /(?:画面)?(?:无|不要|不显示|不出现|不含|禁止出现|禁止)(?:任何)?(?:文字[与和、]?|中文)?字幕[，、。]?/g;
const AI_SUBTITLE_SENTENCE_RE =
    /(?:\r?\n)?[^。！？\r\n]*(?:显示|呈现|叠加|配有)[^。！？\r\n]*字幕[^。！？\r\n]*[。！？]?/g;

/** 与服务端保持一致：切换「生成字幕」时同步增删最终提示词正文中的画面字幕说明。 */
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
    const dialogue = (dialogueVoiceover || "").trim();
    const clause = dialogue
        ? `画面底部居中同步显示清晰简洁的中文字幕「${dialogue}」，字体干净易读且不遮挡人物面部。`
        : "画面底部居中同步显示清晰简洁的中文字幕，字体干净易读且不遮挡画面主体。";
    const sceneSectionIndex = cleaned.indexOf("\n场景：");
    if (sceneSectionIndex > 0) {
        return cleaned.slice(0, sceneSectionIndex) + clause + cleaned.slice(sceneSectionIndex);
    }
    return cleaned ? `${cleaned}\n【字幕】${clause}` : `【字幕】${clause}`;
}
