"use client";

import { createContext, useState, type ReactNode } from "react";
import { Check, Images, Search } from "lucide-react";
import type { ProductImageTemplate } from "@/services/api/ecommerce";

export const WorkView = createContext({ edit: () => {}, setActive: (_count: number) => {} });

export function WorkPanels({ works, children }: { works: ReactNode; children: ReactNode }) {
    const [showWorks, setShowWorks] = useState(false);
    const [active, setActive] = useState(0);
    return <WorkView.Provider value={{ edit: () => setShowWorks(false), setActive }}>
        <div className="workbench-switch">
            {["创作", "作品"].map((name, index) => <button key={name} aria-pressed={showWorks === !!index}
                className="min-h-10 border-b-2 border-transparent aria-pressed:border-[var(--studio-action)] aria-pressed:text-[var(--studio-action)]!"
                onClick={() => setShowWorks(!!index)}>{name}{index && active ? " · " + active + " 进行中" : null}</button>)}
        </div>
        <div className="workbench-editor" data-inactive={showWorks}>{children}</div>
        <section aria-label="当前工具作品" className="workbench-works @container" data-inactive={!showWorks}>{works}</section>
    </WorkView.Provider>;
}

export function EmptyWorks({ text }: { text: string }) {
    return <div className="grid min-h-[45vh] place-content-center justify-items-center gap-3 text-center text-sm text-[var(--studio-muted)]">
        <Images strokeWidth={1.4} size={36} />
        <p>{text}</p>
    </div>;
}

export function TemplateGallery({ templates, selected, onSelect }: {
    templates: ProductImageTemplate[]; selected: string; onSelect: (key: string) => void;
}) {
    const [category, setCategory] = useState("");
    const [search, setSearch] = useState("");
    const categories = Array.from(new Set(templates.map(item => item.category?.trim()).filter(Boolean)));
    const filtered = templates.filter(item => (!category || item.category?.trim() === category)
        && [item.name, item.description, item.category].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
    return <section className="space-y-3" aria-label="效果模板">
        <div className="flex gap-2 overflow-x-auto">
            {["", ...categories].map(name => <button key={name} aria-pressed={category === name} onClick={() => setCategory(name || "")}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)] aria-pressed:bg-[var(--studio-primary-soft)] aria-pressed:text-[var(--studio-action)]!">{name || "全部"}</button>)}
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 focus-within:border-[var(--studio-action)]">
            <Search size={15} /><input type="search" aria-label="搜索模板" placeholder="搜索模板或类型" value={search} className="w-full min-w-0 bg-transparent text-sm! outline-none" onChange={event => setSearch(event.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2.5 @min-[500px]:grid-cols-3">
            {filtered.map(item => <button key={item.key} aria-pressed={item.key === selected} onClick={() => onSelect(item.key)}
                className="group min-w-0 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-1.5 text-left hover:border-[var(--studio-line-strong)] aria-pressed:border-[var(--studio-action)]">
                {item.coverUrl && <div className="relative">
                    <img loading="lazy" className="aspect-[8/5] w-full rounded-lg object-cover" alt="" src={item.coverUrl} />
                    {(item.coverUrl.startsWith("/ecommerce/templates/") || item.coverUrl.startsWith("/viral-clone/templates/")) && <span className="absolute bottom-1 left-1 rounded bg-[var(--studio-panel)] px-1.5 text-xs">示意图</span>}
                    {item.key === selected && <Check className="absolute right-1.5 bottom-1.5 rounded-full bg-[var(--studio-action)] p-1 text-[var(--studio-action-foreground)]" size={22} />}
                </div>}
                <strong className="studio-title mx-1 mt-2 block truncate text-sm">{item.name}</strong>
                <span className="mx-1 my-1 block truncate text-xs text-[var(--studio-muted)]" title={item.description}>{item.description}</span>
            </button>)}
        </div>
        {!filtered.length && <p>没有匹配的模板</p>}
    </section>;
}
