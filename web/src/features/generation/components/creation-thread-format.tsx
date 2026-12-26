import { Palette } from "lucide-react";

import { currentLanguageTag } from "@/features/locale/translate";
import type { GenerationStyleSnapshot } from "@/services/api/server-content";

/** 渲染一轮创作所用的风格快照标签。 */
export function renderGenerationStyleSnapshots(snapshots?: GenerationStyleSnapshot[]) {
    if (!snapshots?.length) return null;
    return (
        <div className="flex flex-wrap gap-2">
            {snapshots.map((snapshot) => (
                <span
                    key={`generation-style-${snapshot.id}`}
                    title={snapshot.stylePrompt}
                    className="inline-flex max-w-52 items-center gap-1.5 rounded-full border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-2.5 py-1 text-xs font-medium text-[var(--studio-ink)]"
                >
                    <Palette className="size-3.5 shrink-0 text-[var(--studio-action)]" />
                    <span className="truncate">{snapshot.name}</span>
                </span>
            ))}
        </div>
    );
}

/** 会话列表中的更新时间。 */
export function formatConversationTime(value: number): string {
    return new Date(value).toLocaleString(currentLanguageTag(), {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

/** 线程分组标题：今天、昨天或具体日期，今天与昨天文案由调用方按页面传入。 */
export function formatThreadSectionLabel(value: number, todayLabel: string, yesterdayLabel: string): string {
    const date = new Date(value);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date >= today && date < tomorrow) return todayLabel;
    if (date >= yesterday && date < today) return yesterdayLabel;
    return date.toLocaleDateString(currentLanguageTag(), {
        month: "long",
        day: "numeric",
    });
}
