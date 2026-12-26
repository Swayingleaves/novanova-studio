"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { creationTools, type CreationKey } from "@/features/ecommerce/creation-tools";
import { uploadImage } from "@/features/storage/services/image-storage";
import { nanoid } from "nanoid";
import { getProductImageTool, publishProductImageTool, type ProductImageTool } from "@/services/api/ecommerce";
import { ModelMultiPicker, ModelPicker } from "@/features/settings/components/model-picker";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";

const field = "block mt-2 w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2";

export function EcommerceManagement() {
    const [key, setKey] = useState<CreationKey>("productImage");
    return <>
        <nav className="mb-5 flex flex-wrap gap-3" aria-label="电商工具配置">{creationTools.map(item =>
            <button type="button" key={item.key} className="cursor-pointer border-b-2 border-transparent py-2 aria-pressed:border-[var(--studio-action)] aria-pressed:text-[var(--studio-action)]!" aria-pressed={item.key === key} onClick={() => setKey(item.key)}>{item.name}</button>
        )}</nav>
        <ToolSettings key={key} toolKey={key} />
    </>;
}

function ToolSettings({ toolKey }: { toolKey: CreationKey }) {
    const [tool, setTool] = useState<ProductImageTool>();
    const [notice, setNotice] = useState("");
    const [saving, setSaving] = useState(false);
    const config = useEffectiveConfig();
    const client = useQueryClient();
    const models = config.imageModels.filter(model => config.modelCapabilities.some(item => item.model === model && item.capabilities.includes("image-to-image")));
    useEffect(() => {
        void getProductImageTool(toolKey, true).then(setTool).catch(error => setNotice(error.message));
    }, [toolKey]);
    if (!tool) return <p>{notice || "正在加载配置…"}</p>;
    const settings = tool.settings;
    function update(changes: Partial<ProductImageTool["settings"]>) {
        setNotice("");
        setTool(current => current && { ...current, settings: { ...current.settings, ...changes } });
    }
    return (
        <form className="max-w-3xl" onSubmit={async event => {
            event.preventDefault();
            if (settings.models.length > 0 && !settings.defaultModel) {
                setNotice("已限制允许的模型，请同时选择一个默认模型");
                return;
            }
            setSaving(true);
            try {
                const version = await publishProductImageTool(tool);
                setTool({ ...tool, version });
                await client.invalidateQueries({ queryKey: ["productImageTool"] });
                setNotice("工具配置已发布");
            } catch (reason) { setNotice((reason as Error).message); }
            finally { setSaving(false); }
        }}>
            <fieldset disabled={saving} className="flex flex-col gap-5 text-sm">
                <h2 className="studio-title text-lg font-semibold">{settings.name}</h2>
                <label><input type="checkbox" checked={settings.enabled} onChange={event => update({ enabled: event.target.checked })} /> 上架工具</label>
                <label>工具名称<input required maxLength={40} className={field} value={settings.name} onChange={event => update({ name: event.target.value })} /></label>
                <label>介绍<textarea required maxLength={300} className={field} value={settings.description} onChange={event => update({ description: event.target.value })} /></label>
                <div className="space-y-2">
                    <span className="block">允许的模型（不选则开放全部可用图生图模型）</span>
                    <ModelMultiPicker
                        config={config}
                        capability="image"
                        modelOptions={models}
                        values={settings.models}
                        fullWidth
                        disabled={saving}
                        placeholder="不选则开放全部可用图生图模型"
                        onChange={next => update({
                            models: next,
                            defaultModel: !next.length || next.includes(settings.defaultModel) ? settings.defaultModel : "",
                        })}
                    />
                </div>
                <div className="space-y-2">
                    <span className="block">默认模型</span>
                    <ModelPicker
                        config={config}
                        capability="image"
                        modelOptions={settings.models.length ? settings.models : models}
                        value={settings.defaultModel}
                        allowClear={!settings.models.length}
                        fullWidth
                        disabled={saving}
                        placeholder={settings.models.length ? "请选择默认模型" : "使用空间默认图片模型"}
                        onChange={val => update({ defaultModel: val })}
                    />
                </div>
                <label>系统提示词<textarea required maxLength={4000} rows={4} className={field} value={settings.instruction} onChange={event => update({ instruction: event.target.value })} /></label>
                <h3 className="font-semibold">效果模板</h3>
                {settings.templates.map((template, index) => {
                    const change = (patch: Partial<typeof template>) => update({ templates: settings.templates.map(item => item === template ? { ...item, ...patch } : item) });
                    return <div className="rounded-xl border border-[var(--studio-line)] p-4" key={template.key}>
                        <div className="flex flex-wrap items-center gap-3">
                            {template.coverUrl && <img className="w-32 rounded-lg" alt="封面预览" src={template.coverUrl} />}
                            <label className="cursor-pointer rounded-lg border border-[var(--studio-line)] px-3 py-2 focus-within:ring-2">
                                {template.coverUrl ? "替换封面" : "上传封面"}
                                <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={async event => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    if (!file) return;
                                    setSaving(true);
                                    try {
                                        const image = await uploadImage(file, { compress: true });
                                        change({ coverUrl: image.url });
                                    } catch (reason) { setNotice((reason as Error).message); }
                                    finally { setSaving(false); }
                                }} />
                            </label>
                            {template.coverUrl && <button type="button" onClick={() => change({ coverUrl: "" })}>清除封面</button>}
                        </div>
                        <label className="mt-3 block">分类<input maxLength={32} className={field} value={template.category || ""} onChange={event => change({ category: event.target.value })} /></label>
                        <label className="mt-3 block">公开简介<input maxLength={160} className={field} value={template.description || ""} onChange={event => change({ description: event.target.value })} /></label>
                        <label className="mt-3 block">模板名称<input aria-label="模板名称" required maxLength={40} className={field} value={template.name} onChange={event => change({ name: event.target.value })} /></label>
                        <label className="mt-3 block">内部指令<textarea aria-label="模板指令" required maxLength={4000} className={field} value={template.instruction} onChange={event => change({ instruction: event.target.value })} /></label>
                        <button type="button" disabled={!index} className="mt-3 mr-5 cursor-pointer disabled:opacity-40" onClick={() => {
                            const list = [...settings.templates];
                            [list[index - 1], list[index]] = [list[index], list[index - 1]];
                            update({ templates: list });
                        }}>上移</button>
                        <button type="button" className="cursor-pointer disabled:opacity-40" disabled={settings.templates.length === 1} onClick={() => update({ templates: settings.templates.filter(item => item !== template) })}>移除</button>
                    </div>;
                })}
                <button type="button" className="cursor-pointer self-start" onClick={() => update({ templates: [...settings.templates, { key: nanoid(), name: "", instruction: "" }] })}>＋ 添加模板</button>
                <button className="cursor-pointer self-start rounded-full bg-[var(--studio-action)] px-6 py-2 text-[var(--studio-action-foreground)]!">{saving ? "发布中…" : "发布配置"}</button>
                <p role="status">{notice}</p>
            </fieldset>
        </form>
    );
}
