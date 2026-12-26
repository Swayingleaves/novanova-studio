import type { SkillMode, SkillType } from "@/services/api/server-content";

export type ParsedSkillMarkdown = {
    name: string;
    description: string;
    targetType: SkillType;
    skillMode: SkillMode;
    aspectRatio: string;
    workflowId?: string;
    systemPrompt: string;
};

const VALID_TARGET_TYPES: ReadonlySet<string> = new Set<SkillType>([
    "image",
    "video",
    "canvas",
    "general",
    "canvasSettingGraph",
]);

const VALID_SKILL_MODES: ReadonlySet<string> = new Set<SkillMode>(["workflow", "rule"]);

function unquoteYamlValue(raw: string): string {
    const trimmed = raw.trim();
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
    ) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function normalizeFrontmatterKey(key: string): string {
    return key.trim().toLowerCase().replace(/[_-]/g, "");
}

function normalizeTargetType(raw: string | undefined, fallback: SkillType): SkillType {
    if (!raw) return fallback;
    const candidate = raw.trim();
    if (VALID_TARGET_TYPES.has(candidate)) {
        return candidate as SkillType;
    }
    const lower = candidate.toLowerCase();
    if (lower === "canvassettinggraph" || lower === "settinggraph") return "canvasSettingGraph";
    if (lower === "all" || lower === "global") return "general";
    return fallback;
}

function normalizeSkillMode(raw: string | undefined, fallback: SkillMode): SkillMode {
    if (!raw) return fallback;
    const lower = raw.trim().toLowerCase();
    if (VALID_SKILL_MODES.has(lower)) return lower as SkillMode;
    if (lower === "rules" || lower === "guideline" || lower === "guidelines" || lower === "style") return "rule";
    return fallback;
}

function firstMarkdownHeading(markdown: string): string {
    const match = /^\s*#\s+(.+?)\s*$/m.exec(markdown);
    return match ? match[1].trim() : "";
}

/**
 * 解析标准 SKILL.md（YAML Frontmatter + Markdown 正文）。
 * 支持无 frontmatter 的纯 Markdown：正文第一行 `# 标题` 自动作为技能名称，其余内容作为系统提示词。
 */
export function parseSkillMarkdown(
    rawText: string,
    defaults: { targetType?: SkillType; skillMode?: SkillMode; fallbackName?: string } = {},
): ParsedSkillMarkdown {
    const normalizedText = rawText.replace(/\r\n?/g, "\n").trim();
    const defaultTargetType = defaults.targetType ?? "general";
    const defaultSkillMode = defaults.skillMode ?? "workflow";

    if (!normalizedText) {
        throw new Error("SKILL.md 内容不能为空");
    }

    const frontmatter: Record<string, string> = {};
    let body = normalizedText;

    const frontmatterMatch = /^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/.exec(normalizedText);
    if (frontmatterMatch) {
        const yamlLines = frontmatterMatch[1].split("\n");
        body = (frontmatterMatch[2] ?? "").trim();

        let currentMultilineKey: string | null = null;
        let multilineBuffer: string[] = [];

        const flushMultiline = () => {
            if (currentMultilineKey) {
                frontmatter[currentMultilineKey] = multilineBuffer.join("\n").trim();
                currentMultilineKey = null;
                multilineBuffer = [];
            }
        };

        for (const line of yamlLines) {
            if (currentMultilineKey) {
                if (/^[ \t]+/.test(line) || line.trim() === "") {
                    multilineBuffer.push(line.replace(/^[ \t]{1,2}/, ""));
                    continue;
                }
                flushMultiline();
            }

            const trimmedLine = line.trim();
            if (!trimmedLine || trimmedLine.startsWith("#")) continue;

            const colonIndex = line.indexOf(":");
            if (colonIndex <= 0) continue;
            const normalizedKey = normalizeFrontmatterKey(line.slice(0, colonIndex));
            const rawValue = line.slice(colonIndex + 1).trim();
            if (rawValue === "|" || rawValue === ">") {
                currentMultilineKey = normalizedKey;
                multilineBuffer = [];
            } else {
                frontmatter[normalizedKey] = unquoteYamlValue(rawValue);
            }
        }
        flushMultiline();
    }

    if (!body) {
        throw new Error("SKILL.md 正文（系统提示词）不能为空");
    }

    const name =
        frontmatter.name ||
        frontmatter.title ||
        firstMarkdownHeading(body) ||
        defaults.fallbackName?.trim() ||
        "";
    if (!name) {
        throw new Error("请提供技能名称（frontmatter 的 name 字段或首行 # 标题）");
    }

    const aspectRatio = /^\d+:\d+$/.test(frontmatter.aspectratio || "")
        ? frontmatter.aspectratio
        : "16:9";
    const workflowId = frontmatter.workflowid || frontmatter.workflow || "";

    return {
        name: name.slice(0, 100),
        description: (frontmatter.description || frontmatter.subtitle || "").slice(0, 4000),
        targetType: normalizeTargetType(frontmatter.targettype || frontmatter.scope || frontmatter.target, defaultTargetType),
        skillMode: normalizeSkillMode(frontmatter.skillmode || frontmatter.mode, defaultSkillMode),
        aspectRatio,
        workflowId: workflowId.trim() || undefined,
        systemPrompt: body,
    };
}

/**
 * 将技能配置序列化为标准 SKILL.md 文本，便于导出或分享。
 */
export function formatSkillMarkdown(skill: {
    name: string;
    description?: string | null;
    targetType?: SkillType | string;
    skillMode?: SkillMode | string;
    aspectRatio?: string | null;
    workflowId?: string | null;
    systemPrompt: string;
}): string {
    const lines: string[] = ["---"];
    lines.push(`name: ${JSON.stringify(skill.name || "")}`);
    if (skill.description?.trim()) {
        lines.push(`description: ${JSON.stringify(skill.description.trim())}`);
    }
    lines.push(`targetType: ${skill.targetType || "general"}`);
    lines.push(`skillMode: ${skill.skillMode || "workflow"}`);
    if (skill.aspectRatio?.trim()) {
        lines.push(`aspectRatio: ${skill.aspectRatio.trim()}`);
    }
    if (skill.workflowId?.trim()) {
        lines.push(`workflowId: ${skill.workflowId.trim()}`);
    }
    lines.push("---", "", (skill.systemPrompt || "").trim(), "");
    return lines.join("\n");
}
