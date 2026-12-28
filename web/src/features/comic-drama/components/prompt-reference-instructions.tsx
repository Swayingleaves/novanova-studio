import { ImageOff } from "lucide-react";

import { parseReferenceEntries, readReferenceInstructions } from "../lib/prompt-references";
import type { ComicDramaPromptVersion } from "../types";

const ASSET_TYPE_LABELS: Record<string, string> = {
    character: "角色",
    scene: "场景",
    prop: "道具",
    storyboard: "首帧",
};

/** 图文联动展示系统维护的参考资产映射条（无结构化数组时优雅回退纯文本说明）。 */
export function PromptReferenceInstructions({
    version,
    assetImageByVersionId,
    storyboardImageUrl,
}: {
    version?: ComicDramaPromptVersion | null;
    assetImageByVersionId?: Map<string, string>;
    storyboardImageUrl?: string;
}) {
    const entries = parseReferenceEntries(version);
    const instructions = readReferenceInstructions(version);
    if (entries.length === 0 && !instructions) return null;

    return (
        <section
            aria-label="参考资产说明（系统维护，只读）"
            className="mt-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3 text-sm text-[var(--studio-text)]"
        >
            <p className="mb-2 text-xs text-[var(--studio-muted)]">
                系统维护，只读；生成与复制时自动置于分镜时间轴之前。
            </p>
            {entries.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                    {entries.map((entry) => {
                        const liveUrl = entry.assetType === "storyboard"
                            ? storyboardImageUrl
                            : assetImageByVersionId?.get(entry.sourceId);
                        const thumbUrl = liveUrl || entry.url || "";
                        const missingLive = assetImageByVersionId !== undefined
                            && entry.assetType !== "storyboard"
                            && !assetImageByVersionId.has(entry.sourceId);
                        return (
                            <div
                                key={`${entry.imageNumber}-${entry.sourceId}`}
                                className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${
                                    missingLive
                                        ? "border-[var(--studio-danger)] bg-[color-mix(in_srgb,var(--studio-danger)_8%,transparent)]"
                                        : "border-[var(--studio-line)] bg-[var(--studio-panel-solid)]"
                                }`}
                                title={entry.purpose}
                            >
                                <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded bg-[var(--studio-page)]">
                                    {thumbUrl && !missingLive ? (
                                        <img src={thumbUrl} alt={entry.name} className="h-full w-full object-cover" />
                                    ) : (
                                        <ImageOff className="size-3.5 text-[var(--studio-danger)]" />
                                    )}
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1">
                                        <span className="rounded bg-[var(--studio-primary-soft)] px-1 py-0.5 font-mono text-[10px] font-medium text-[var(--studio-action)]">
                                            @图片{entry.imageNumber}
                                        </span>
                                        <span className="truncate font-medium text-[var(--studio-ink)]">
                                            {entry.name || ASSET_TYPE_LABELS[entry.assetType] || "参考图"}
                                        </span>
                                        {missingLive ? (
                                            <span className="rounded bg-[var(--studio-danger)] px-1 py-0.5 text-[10px] text-white">缺图</span>
                                        ) : null}
                                    </div>
                                    <div className="truncate text-[10px] text-[var(--studio-muted)]">
                                        {ASSET_TYPE_LABELS[entry.assetType] || "参考"} · {entry.purpose}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <p className="m-0 whitespace-pre-wrap break-words">{instructions}</p>
            )}
        </section>
    );
}
