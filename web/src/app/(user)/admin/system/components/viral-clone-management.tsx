"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import { viralCloneModes, type ViralCloneKey } from "@/features/viral-clone/modes";
import { uploadImage } from "@/features/storage/services/image-storage";
import {
    getViralCloneTool,
    saveViralCloneTool,
    type ViralCloneTool,
    type ViralCloneToolSettings,
} from "@/services/api/viral-clone";
import { modelOptionLabel, useEffectiveConfig } from "@/features/settings/stores/use-config-store";

const field = "block mt-2 w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-2";

export function ViralCloneManagement() {
    const [key, setKey] = useState<ViralCloneKey>("singleShot");
    return (
        <>
            <nav className="mb-5 flex flex-wrap gap-3" aria-label="爆款复刻配置">
                {viralCloneModes.map((item) => (
                    <button
                        type="button"
                        key={item.key}
                        aria-pressed={item.key === key}
                        onClick={() => setKey(item.key)}
                        className="cursor-pointer border-b-2 border-transparent py-2 text-sm! aria-pressed:border-[var(--studio-action)] aria-pressed:text-[var(--studio-action)]!"
                    >
                        {item.name}
                    </button>
                ))}
            </nav>
            <ToolSettings key={key} toolKey={key} />
        </>
    );
}

function ToolSettings({ toolKey }: { toolKey: ViralCloneKey }) {
    const [tool, setTool] = useState<ViralCloneTool>();
    const [notice, setNotice] = useState("");
    const [saving, setSaving] = useState(false);
    const config = useEffectiveConfig();
    const client = useQueryClient();

    const textModels = config.textModels || [];
    const imageModels = config.imageModels.filter((model) =>
        config.modelCapabilities.some((item) => item.model === model && item.capabilities.includes("image-to-image")),
    );
    const videoModels = config.videoModels.filter((model) =>
        config.modelCapabilities.some(
            (item) =>
                item.model === model &&
                (item.capabilities.includes("image-to-video") || item.capabilities.includes("reference-to-video")),
        ),
    );

    useEffect(() => {
        setNotice("");
        void getViralCloneTool(toolKey, true)
            .then(setTool)
            .catch((error) => setNotice((error as Error).message));
    }, [toolKey]);

    if (!tool) return <p className="text-sm text-[var(--studio-muted)]">{notice || "正在加载配置…"}</p>;

    const settings = tool.settings;
    function update(changes: Partial<ViralCloneToolSettings>) {
        setNotice("");
        setTool((current) => current && { ...current, settings: { ...current.settings, ...changes } });
    }

    return (
        <form
            className="max-w-3xl"
            onSubmit={async (event) => {
                event.preventDefault();
                setSaving(true);
                setNotice("");
                try {
                    const version = await saveViralCloneTool(tool);
                    setTool({ ...tool, version });
                    await client.invalidateQueries({ queryKey: ["viralCloneTool"] });
                    setNotice("爆款复刻模式配置已发布");
                } catch (reason) {
                    setNotice((reason as Error).message);
                } finally {
                    setSaving(false);
                }
            }}
        >
            <fieldset disabled={saving} className="flex flex-col gap-5 text-sm">
                <h2 className="studio-title text-lg font-semibold">{settings.name}</h2>
                <label className="flex cursor-pointer items-center gap-2">
                    <input
                        type="checkbox"
                        checked={settings.enabled}
                        onChange={(e) => update({ enabled: e.target.checked })}
                    />
                    <span>上架该复刻模式</span>
                </label>

                <label className="block">
                    模式名称
                    <input
                        required
                        maxLength={40}
                        className={field}
                        value={settings.name}
                        onChange={(e) => update({ name: e.target.value })}
                    />
                </label>

                <label className="block">
                    模式介绍
                    <textarea
                        required
                        maxLength={300}
                        className={field}
                        value={settings.description}
                        onChange={(e) => update({ description: e.target.value })}
                    />
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block">
                        原视频最大允许时长（秒，5~300）
                        <input
                            type="number"
                            min={5}
                            max={300}
                            required
                            className={field}
                            value={settings.maxDurationSeconds}
                            onChange={(e) => update({ maxDurationSeconds: Number(e.target.value) })}
                        />
                    </label>
                    <label className="block">
                        最多拆解镜头数（1~24）
                        <input
                            type="number"
                            min={1}
                            max={24}
                            required
                            className={field}
                            value={settings.maxShots}
                            onChange={(e) => update({ maxShots: Number(e.target.value) })}
                        />
                    </label>
                </div>

                <label className="block">
                    视频拆解多模态分析模型（不选则使用平台默认文本模型）
                    <select
                        className={field}
                        value={settings.analysisModel}
                        onChange={(e) => update({ analysisModel: e.target.value })}
                    >
                        <option value="">使用平台默认文本模型</option>
                        {Array.from(new Set([...textModels, ...(settings.analysisModel ? [settings.analysisModel] : [])])).map(
                            (model) => (
                                <option key={model} value={model}>
                                    {modelOptionLabel(config, model, false)}
                                </option>
                            ),
                        )}
                    </select>
                </label>

                <label className="block">
                    允许的首帧图生图模型（不选则开放全部可用图生图模型）
                    <select
                        multiple
                        className={field}
                        value={settings.imageModels}
                        onChange={(e) =>
                            update({
                                imageModels: Array.from(e.target.selectedOptions, (opt) => opt.value),
                                defaultImageModel: "",
                            })
                        }
                    >
                        {Array.from(new Set([...imageModels, ...settings.imageModels])).map((model) => (
                            <option key={model} value={model}>
                                {modelOptionLabel(config, model, false)}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="block">
                    默认首帧图生图模型
                    <select
                        className={field}
                        value={settings.defaultImageModel}
                        onChange={(e) => update({ defaultImageModel: e.target.value })}
                    >
                        <option value="">使用空间默认图片模型</option>
                        {(settings.imageModels.length ? settings.imageModels : imageModels).map((model) => (
                            <option key={model} value={model}>
                                {modelOptionLabel(config, model, false)}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="block">
                    允许的视频生成模型（不选则开放全部图生视频/全能参考模型）
                    <select
                        multiple
                        className={field}
                        value={settings.videoModels}
                        onChange={(e) =>
                            update({
                                videoModels: Array.from(e.target.selectedOptions, (opt) => opt.value),
                                defaultVideoModel: "",
                            })
                        }
                    >
                        {Array.from(new Set([...videoModels, ...settings.videoModels])).map((model) => (
                            <option key={model} value={model}>
                                {modelOptionLabel(config, model, false)}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="block">
                    默认视频生成模型
                    <select
                        className={field}
                        value={settings.defaultVideoModel}
                        onChange={(e) => update({ defaultVideoModel: e.target.value })}
                    >
                        <option value="">使用空间默认视频模型</option>
                        {(settings.videoModels.length ? settings.videoModels : videoModels).map((model) => (
                            <option key={model} value={model}>
                                {modelOptionLabel(config, model, false)}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="block">
                    模式系统提示词
                    <textarea
                        required
                        maxLength={4000}
                        rows={4}
                        className={field}
                        value={settings.instruction || ""}
                        onChange={(e) => update({ instruction: e.target.value })}
                    />
                </label>

                <h3 className="font-semibold">效果模板</h3>
                {settings.templates.map((template, index) => {
                    const change = (patch: Partial<typeof template>) =>
                        update({
                            templates: settings.templates.map((item) =>
                                item === template ? { ...item, ...patch } : item,
                            ),
                        });
                    return (
                        <div className="rounded-xl border border-[var(--studio-line)] p-4" key={template.key}>
                            <div className="flex flex-wrap items-center gap-3">
                                {template.coverUrl && (
                                    <img className="w-32 rounded-lg" alt="封面预览" src={template.coverUrl} />
                                )}
                                <label className="cursor-pointer rounded-lg border border-[var(--studio-line)] px-3 py-2 focus-within:ring-2">
                                    {template.coverUrl ? "替换封面" : "上传封面"}
                                    <input
                                        type="file"
                                        className="sr-only"
                                        accept="image/png,image/jpeg,image/webp"
                                        onChange={async (e) => {
                                            const file = e.target.files?.[0];
                                            e.target.value = "";
                                            if (!file) return;
                                            setSaving(true);
                                            try {
                                                const image = await uploadImage(file, { compress: true });
                                                change({ coverUrl: image.url });
                                            } catch (reason) {
                                                setNotice((reason as Error).message);
                                            } finally {
                                                setSaving(false);
                                            }
                                        }}
                                    />
                                </label>
                                {template.coverUrl && (
                                    <button
                                        type="button"
                                        className="cursor-pointer text-xs!"
                                        onClick={() => change({ coverUrl: "" })}
                                    >
                                        清除封面
                                    </button>
                                )}
                            </div>
                            <label className="mt-3 block">
                                分类
                                <input
                                    maxLength={32}
                                    className={field}
                                    value={template.category || ""}
                                    onChange={(e) => change({ category: e.target.value })}
                                />
                            </label>
                            <label className="mt-3 block">
                                公开简介
                                <input
                                    maxLength={160}
                                    className={field}
                                    value={template.description || ""}
                                    onChange={(e) => change({ description: e.target.value })}
                                />
                            </label>
                            <label className="mt-3 block">
                                模板名称
                                <input
                                    required
                                    maxLength={40}
                                    className={field}
                                    value={template.name}
                                    onChange={(e) => change({ name: e.target.value })}
                                />
                            </label>
                            <label className="mt-3 block">
                                内部指令
                                <textarea
                                    required
                                    maxLength={4000}
                                    className={field}
                                    value={template.instruction || ""}
                                    onChange={(e) => change({ instruction: e.target.value })}
                                />
                            </label>
                            <div className="mt-3 flex items-center gap-4">
                                <button
                                    type="button"
                                    disabled={!index}
                                    className="cursor-pointer text-xs! disabled:opacity-40"
                                    onClick={() => {
                                        const list = [...settings.templates];
                                        [list[index - 1], list[index]] = [list[index], list[index - 1]];
                                        update({ templates: list });
                                    }}
                                >
                                    上移
                                </button>
                                <button
                                    type="button"
                                    disabled={settings.templates.length === 1}
                                    className="cursor-pointer text-xs! disabled:opacity-40"
                                    onClick={() =>
                                        update({
                                            templates: settings.templates.filter((item) => item !== template),
                                        })
                                    }
                                >
                                    移除
                                </button>
                            </div>
                        </div>
                    );
                })}

                <button
                    type="button"
                    className="cursor-pointer self-start text-sm!"
                    onClick={() =>
                        update({
                            templates: [
                                ...settings.templates,
                                { key: nanoid(), name: "", instruction: "", category: "", description: "", coverUrl: "" },
                            ],
                        })
                    }
                >
                    ＋ 添加模板
                </button>
                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        className="cursor-pointer rounded-full bg-[var(--studio-action)] px-6 py-2 text-sm! text-[var(--studio-action-foreground)]!"
                    >
                        {saving ? "发布中…" : "发布配置"}
                    </button>
                    <button
                        type="button"
                        disabled={saving}
                        className="cursor-pointer rounded-full border border-[var(--studio-line)] px-4 py-2 text-xs! text-[var(--studio-title)]! hover:border-[var(--studio-action)] disabled:opacity-50"
                        onClick={async () => {
                            setSaving(true);
                            setNotice("");
                            try {
                                const version = await saveViralCloneTool(tool);
                                setTool({ ...tool, version });
                                for (const item of viralCloneModes) {
                                    if (item.key === toolKey) continue;
                                    const other = await getViralCloneTool(item.key, true);
                                    await saveViralCloneTool({
                                        ...other,
                                        settings: {
                                            ...other.settings,
                                            analysisModel: settings.analysisModel,
                                            imageModels: settings.imageModels,
                                            defaultImageModel: settings.defaultImageModel,
                                            videoModels: settings.videoModels,
                                            defaultVideoModel: settings.defaultVideoModel,
                                            maxDurationSeconds: settings.maxDurationSeconds,
                                            maxShots: settings.maxShots,
                                        },
                                    });
                                }
                                await client.invalidateQueries({ queryKey: ["viralCloneTool"] });
                                setNotice("已同步全局模型与时长/镜头上限到全部场景");
                            } catch (reason) {
                                setNotice((reason as Error).message);
                            } finally {
                                setSaving(false);
                            }
                        }}
                    >
                        同步模型与上限到全部场景
                    </button>
                </div>
                <p role="status" className="text-xs">{notice}</p>
            </fieldset>
        </form>
    );
}
