export type ScriptNavSection =
    | "source"
    | "storyBible"
    | "adaptation"
    | "overview"
    | "outline"
    | "characters"
    | "world"
    | "episodes"
    | "versions";

export type ReadinessNavigation =
    | { kind: "section"; section: ScriptNavSection }
    | { kind: "aiDrafts" };

const VALID_SECTIONS = new Set<ScriptNavSection>([
    "source", "storyBible", "adaptation", "overview", "outline", "characters", "world", "episodes", "versions",
]);

/** 统一解析生产准备度/可拍性检查项的跳转目标（处理 locations→world、aiDrafts→打开助手）。 */
export function resolveReadinessNavigation(targetSection?: string | null): ReadinessNavigation {
    const normalized = (targetSection || "").trim();
    if (normalized === "aiDrafts" || normalized === "pendingAiDrafts") {
        return { kind: "aiDrafts" };
    }
    if (normalized === "locations") {
        return { kind: "section", section: "world" };
    }
    if (VALID_SECTIONS.has(normalized as ScriptNavSection)) {
        return { kind: "section", section: normalized as ScriptNavSection };
    }
    return { kind: "section", section: "overview" };
}

/** 校验并归一 URL 深链传入的 section 参数。 */
export function parseScriptSectionQuery(raw: string | null | undefined): ScriptNavSection | null {
    const nav = resolveReadinessNavigation(raw);
    return nav.kind === "section" && raw && (VALID_SECTIONS.has(raw as ScriptNavSection) || raw === "locations")
        ? nav.section
        : null;
}
