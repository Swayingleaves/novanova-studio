import type { CanvasResourceReference } from "./canvas-resource-references";

export type AutoLinkCandidate = Pick<CanvasResourceReference, "id" | "label" | "title">;

export type AutoLinkResult = {
    prompt: string;
    insertedCount: number;
    matchedAssetCount: number;
    alreadyAnnotatedCount: number;
};

const MEDIA_EXT_PATTERN = /\.(png|jpe?g|webp|gif|bmp|svg|avif|mp4|mov|webm|m4v|mkv|avi|mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/;

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeMatchName(title: string): string {
    return title.trim().replace(MEDIA_EXT_PATTERN, "").trim();
}

function formatMentionTag(label: string): string {
    const trimmed = label.trim();
    if (!trimmed) return "";
    return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

function hasValidAsciiBoundaries(text: string, start: number, end: number, match: string): boolean {
    if (match.length === 0) return false;
    const first = match[0];
    const last = match[match.length - 1];
    if (ASCII_WORD_CHAR.test(first) && start > 0 && ASCII_WORD_CHAR.test(text[start - 1])) {
        return false;
    }
    if (ASCII_WORD_CHAR.test(last) && end < text.length && ASCII_WORD_CHAR.test(text[end])) {
        return false;
    }
    return true;
}

/**
 * 扫描提示词并保留原文，在每次匹配到的已关联参考素材名称后就地标注 `(@引用标签)`。
 * - 自动去除常见媒体文件扩展名；
 * - 按名称长度降序优先匹配长名；
 * - 英文/数字边界防止把单词内部字符误判为短名（如 `A` 不匹配 `cat`）；
 * - 跳过已标注的 `(@标签)` / `（@标签）` / `(标签)` / `（标签）`，保证重复点击幂等。
 */
export function autoLinkPromptReferences(prompt: string, references: readonly AutoLinkCandidate[]): AutoLinkResult {
    if (!prompt || references.length === 0) {
        return { prompt, insertedCount: 0, matchedAssetCount: 0, alreadyAnnotatedCount: 0 };
    }

    const candidateByLowerName = new Map<string, { id: string; name: string; rawLabel: string; mentionTag: string }>();
    const protectedLabels = new Set<string>();

    for (const ref of references) {
        const rawLabel = ref.label.trim().replace(/^@+/, "");
        const mentionTag = formatMentionTag(rawLabel);
        if (!rawLabel || !mentionTag) continue;
        protectedLabels.add(mentionTag);
        protectedLabels.add(rawLabel);

        const name = normalizeMatchName(ref.title);
        if (!name) continue;
        const lowerName = name.toLowerCase();
        if (lowerName === rawLabel.toLowerCase() || lowerName === mentionTag.toLowerCase()) continue;
        if (!candidateByLowerName.has(lowerName)) {
            candidateByLowerName.set(lowerName, { id: ref.id, name, rawLabel, mentionTag });
        }
    }

    const candidates = Array.from(candidateByLowerName.values()).sort((a, b) => b.name.length - a.name.length);
    if (candidates.length === 0) {
        return { prompt, insertedCount: 0, matchedAssetCount: 0, alreadyAnnotatedCount: 0 };
    }

    const sortedProtectedLabels = Array.from(protectedLabels)
        .filter((label) => label.length > 0)
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp);

    const parts = [
        "\\(@[^)\\n]+\\)",
        "（@[^）\\n]+）",
        ...sortedProtectedLabels,
        ...candidates.map((item) => escapeRegExp(item.name)),
    ];
    const tokenRegex = new RegExp(parts.join("|"), "gi");

    const protectedLowerSet = new Set(Array.from(protectedLabels).map((label) => label.toLowerCase()));
    const matchedIds = new Set<string>();
    let insertedCount = 0;
    let alreadyAnnotatedCount = 0;

    const nextPrompt = prompt.replace(tokenRegex, (match, offset: number) => {
        if (match.startsWith("(@") || match.startsWith("（@")) return match;
        const lower = match.toLowerCase();
        const candidate = candidateByLowerName.get(lower);
        if (!candidate) {
            if (protectedLowerSet.has(lower)) return match;
            return match;
        }
        const end = offset + match.length;
        if (!hasValidAsciiBoundaries(prompt, offset, end, match)) {
            return match;
        }

        const trailing = prompt.slice(end);
        const alreadyPattern = new RegExp(`^\\s*[\\(（]@?${escapeRegExp(candidate.rawLabel)}[\\)）]`, "i");
        if (alreadyPattern.test(trailing)) {
            alreadyAnnotatedCount += 1;
            return match;
        }

        matchedIds.add(candidate.id);
        insertedCount += 1;
        return `${match}(${candidate.mentionTag})`;
    });

    return {
        prompt: nextPrompt,
        insertedCount,
        matchedAssetCount: matchedIds.size,
        alreadyAnnotatedCount,
    };
}
