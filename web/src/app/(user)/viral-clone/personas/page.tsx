"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Edit3, ImagePlus, PackageOpen, Plus, Trash2, Users, X } from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { reuseOrUploadImage, uploadImage } from "@/features/storage/services/image-storage";
import { AssetPickerModal } from "@/features/assets/components/asset-picker-modal";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { listProducts, type Photo, type Product } from "@/services/api/ecommerce";
import { productsKey, restorePhoto } from "../../ecommerce/product-library";
import {
    deleteViralClonePersona,
    listViralClonePersonas,
    saveViralClonePersona,
    type ViralClonePersona,
} from "@/services/api/viral-clone";
import { viralCloneModes } from "@/features/viral-clone/modes";

export const personasKey = () => [teamStorageKey("viralClonePersonas")];

const EMPTY_FORM = {
    name: "",
    gender: "",
    appearance: "",
    speakingStyle: "",
    notes: "",
};

function PersonaCard({
    persona,
    onEdit,
    onDeleted,
}: {
    persona: ViralClonePersona;
    onEdit: (persona: ViralClonePersona) => void;
    onDeleted: () => void;
}) {
    const firstKey = persona.profile.storageKeys[0];
    const thumb = useQuery({ queryKey: [...personasKey(), firstKey], queryFn: () => restorePhoto(firstKey) });
    const [error, setError] = useState("");
    return (
        <article className="flex flex-col gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 sm:flex-row sm:items-start">
            {thumb.data && (
                <img
                    src={thumb.data.url}
                    alt={persona.profile.name}
                    className="size-20 shrink-0 rounded-lg object-cover"
                />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2">
                    <h2 className="studio-title text-base font-semibold">{persona.profile.name}</h2>
                    {persona.profile.gender && (
                        <span className="rounded-full bg-[var(--studio-surface-raised)] px-2 py-0.5 text-xs text-[var(--studio-muted)]">
                            {persona.profile.gender}
                        </span>
                    )}
                    <span className="text-xs text-[var(--studio-muted)]">
                        {persona.profile.storageKeys.length} 张参考图
                    </span>
                </div>
                {persona.profile.appearance && (
                    <p className="text-xs text-[var(--studio-muted)]">外貌特征：{persona.profile.appearance}</p>
                )}
                {persona.profile.speakingStyle && (
                    <p className="text-xs text-[var(--studio-muted)]">口播风格：{persona.profile.speakingStyle}</p>
                )}
                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                    {viralCloneModes.map((mode) => (
                        <Link
                            key={mode.key}
                            href={`/viral-clone/tools/${mode.key}?persona=${persona.personaId}`}
                            className="text-[var(--studio-action)] hover:underline"
                        >
                            用于{mode.name}
                        </Link>
                    ))}
                </div>
                {error && <p role="alert" className="text-xs">{error}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
                <button
                    type="button"
                    aria-label="编辑角色"
                    className="cursor-pointer rounded-lg p-2 text-xs! hover:bg-[var(--studio-surface-raised)]"
                    onClick={() => onEdit(persona)}
                >
                    <Edit3 size={16} />
                </button>
                <button
                    type="button"
                    aria-label="删除角色"
                    className="cursor-pointer rounded-lg p-2 text-xs! hover:bg-[var(--studio-surface-raised)]"
                    onClick={async () => {
                        if (!persona.personaId || !window.confirm(`删除角色「${persona.profile.name}」？历史复刻任务不受影响。`)) return;
                        try {
                            await deleteViralClonePersona(persona.personaId, persona.version);
                            onDeleted();
                        } catch (reason) {
                            setError((reason as Error).message);
                        }
                    }}
                >
                    <Trash2 size={16} />
                </button>
            </div>
        </article>
    );
}

function LinkedProductRow({ product }: { product: Product }) {
    const key = product.profile.storageKeys[0];
    const thumb = useQuery({ queryKey: [...productsKey(), key], queryFn: () => restorePhoto(key) });
    const name = product.profile.details.name || "未命名商品";
    return (
        <article className="flex items-start gap-4 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4">
            {thumb.data && <img src={thumb.data.url} alt={name} className="size-16 shrink-0 rounded-lg object-contain" />}
            <div className="min-w-0 flex-1 space-y-1">
                <h2 className="studio-title text-base font-medium">{name}</h2>
                <p className="text-xs text-[var(--studio-muted)]">
                    {[product.profile.details.brand, product.profile.details.category, `${product.profile.storageKeys.length} 张商品图`]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                    <Link
                        href={`/viral-clone/tools/productPromo?product=${product.productId}`}
                        className="text-[var(--studio-action)] hover:underline"
                    >
                        带货复刻使用此商品
                    </Link>
                    <Link
                        href={`/viral-clone/tools/singleShot?product=${product.productId}`}
                        className="text-[var(--studio-muted)] hover:text-[var(--studio-action)]"
                    >
                        一键复刻使用
                    </Link>
                </div>
            </div>
        </article>
    );
}

export default function ViralClonePersonasPage() {
    const client = useQueryClient();
    const [tab, setTab] = useState<"personas" | "products">("personas");
    const [editingId, setEditingId] = useState<string | undefined>();
    const [editingVersion, setEditingVersion] = useState(0);
    const [showEditor, setShowEditor] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [photos, setPhotos] = useState<Photo[]>([]);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const personasQuery = useQuery({ queryKey: personasKey(), queryFn: listViralClonePersonas });
    const productsQuery = useQuery({ queryKey: productsKey(), queryFn: listProducts });

    function openNew() {
        setEditingId(undefined);
        setEditingVersion(0);
        setForm(EMPTY_FORM);
        setPhotos([]);
        setError("");
        setShowEditor(true);
    }

    async function openEdit(persona: ViralClonePersona) {
        setBusy(true);
        setError("");
        try {
            const restored = await Promise.all(persona.profile.storageKeys.map(restorePhoto));
            setEditingId(persona.personaId);
            setEditingVersion(persona.version);
            setForm({
                name: persona.profile.name,
                gender: persona.profile.gender || "",
                appearance: persona.profile.appearance || "",
                speakingStyle: persona.profile.speakingStyle || "",
                notes: persona.profile.notes || "",
            });
            setPhotos(restored);
            setShowEditor(true);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function handleUpload(files: File[]) {
        if (files.length + photos.length > 5) {
            setError("每个角色最多上传 5 张参考图。");
            return;
        }
        setBusy(true);
        setError("");
        try {
            for (const file of files) {
                const uploaded = await uploadImage(file, { compress: false });
                setPhotos((prev) => [...prev, uploaded]);
            }
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function handleSave(event: React.FormEvent) {
        event.preventDefault();
        if (!form.name.trim()) return setError("请填写角色名称。");
        if (!photos.length) return setError("请至少上传 1 张角色参考图。");
        setBusy(true);
        setError("");
        try {
            await saveViralClonePersona({
                personaId: editingId,
                version: editingVersion,
                profile: {
                    name: form.name.trim(),
                    gender: form.gender.trim() || undefined,
                    appearance: form.appearance.trim() || undefined,
                    speakingStyle: form.speakingStyle.trim() || undefined,
                    notes: form.notes.trim() || undefined,
                    storageKeys: photos.map((p) => p.storageKey),
                },
            });
            await client.invalidateQueries({ queryKey: personasKey() });
            setShowEditor(false);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <main className="studio-page h-full overflow-y-auto p-5 pt-16 md:p-8">
            <div className="mx-auto max-w-4xl">
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                    <Link href="/viral-clone/tools/singleShot" className="inline-flex items-center gap-2 text-sm hover:text-[var(--studio-action)]">
                        <ArrowLeft size={16} />返回爆款复刻工作台
                    </Link>
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--studio-surface-raised)] p-1">
                        <button
                            type="button"
                            aria-pressed={tab === "personas"}
                            onClick={() => setTab("personas")}
                            className="flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!"
                        >
                            <Users size={14} />我的角色档案 ({personasQuery.data?.length ?? 0})
                        </button>
                        <button
                            type="button"
                            aria-pressed={tab === "products"}
                            onClick={() => setTab("products")}
                            className="flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:text-[var(--studio-action)]!"
                        >
                            <PackageOpen size={14} />我的商品 ({productsQuery.data?.length ?? 0})
                        </button>
                    </div>
                </div>

                {tab === "personas" && (
                    <section className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h1 className="studio-title text-2xl font-semibold">我的角色档案</h1>
                                <p className="mt-1 text-xs text-[var(--studio-muted)]">
                                    保存常用出镜人物、参考图与口播风格，在爆款复刻中一键换角使用。
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={openNew}
                                className="flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--studio-action)] px-4 py-2 text-xs! font-medium text-[var(--studio-action-foreground)]!"
                            >
                                <Plus size={15} />新建角色档案
                            </button>
                        </div>

                        {showEditor && (
                            <form onSubmit={handleSave} className="space-y-4 rounded-xl border border-[var(--studio-line-strong)] bg-[var(--studio-panel)] p-5 text-sm">
                                <div className="flex items-center justify-between">
                                    <h2 className="studio-title font-semibold">{editingId ? "编辑角色档案" : "新建角色档案"}</h2>
                                    <button type="button" onClick={() => setShowEditor(false)} className="cursor-pointer p-1 text-xs!">
                                        <X size={16} />
                                    </button>
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <label className="block">
                                        <span className="text-xs text-[var(--studio-muted)]">角色名称 *</span>
                                        <input
                                            required
                                            maxLength={80}
                                            value={form.name}
                                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                                            placeholder="例如：时尚穿搭主播小柒"
                                            className="mt-1.5 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 text-sm"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-xs text-[var(--studio-muted)]">性别 / 角色定位</span>
                                        <input
                                            maxLength={32}
                                            value={form.gender}
                                            onChange={(e) => setForm({ ...form, gender: e.target.value })}
                                            placeholder="例如：女性 / 25岁都市达人"
                                            className="mt-1.5 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 text-sm"
                                        />
                                    </label>
                                </div>
                                <div>
                                    <div className="flex items-center justify-between gap-2">
                                        <label htmlFor="persona-appearance" className="block text-xs text-[var(--studio-muted)]">外貌与穿搭特征（用于首帧生成一致性约束）</label>
                                        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                            <span>共 {form.appearance.length} 字</span>
                                            <PromptExpandButton
                                                title="外貌与穿搭特征"
                                                value={form.appearance}
                                                maxLength={500}
                                                placeholder="例如：齐肩微卷黑发，淡雅日常妆，气质亲和"
                                                onChange={(next) => setForm({ ...form, appearance: next })}
                                            />
                                        </span>
                                    </div>
                                    <textarea
                                        id="persona-appearance"
                                        rows={2}
                                        maxLength={500}
                                        value={form.appearance}
                                        onChange={(e) => setForm({ ...form, appearance: e.target.value })}
                                        placeholder="例如：齐肩微卷黑发，淡雅日常妆，气质亲和"
                                        className="mt-1.5 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 text-sm"
                                    />
                                </div>
                                <label className="block">
                                    <span className="text-xs text-[var(--studio-muted)]">口播语气与表达风格</span>
                                    <input
                                        maxLength={300}
                                        value={form.speakingStyle}
                                        onChange={(e) => setForm({ ...form, speakingStyle: e.target.value })}
                                        placeholder="例如：语速明快、热情真诚、带手部强调动作"
                                        className="mt-1.5 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 text-sm"
                                    />
                                </label>
                                <div>
                                    <span className="block text-xs text-[var(--studio-muted)]">角色参考图 *（1~5 张清晰正脸/半身照）</span>
                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                        <label className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--studio-line-strong)] text-xs hover:border-[var(--studio-action)]">
                                            <ImagePlus size={18} />
                                            <span>本地上传</span>
                                            <input
                                                type="file"
                                                multiple
                                                accept="image/png,image/jpeg,image/webp"
                                                className="sr-only"
                                                onChange={(e) => {
                                                    void handleUpload(Array.from(e.target.files || []));
                                                    e.target.value = "";
                                                }}
                                            />
                                        </label>
                                        <button
                                            type="button"
                                            disabled={photos.length >= 5}
                                            onClick={() => setPickerOpen(true)}
                                            className="cursor-pointer rounded-lg bg-[var(--studio-surface-raised)] px-3 py-2 text-xs! disabled:opacity-40"
                                        >
                                            从资产库选择
                                        </button>
                                        {photos.map((photo) => (
                                            <div key={photo.storageKey} className="relative">
                                                <img src={photo.url} alt="角色参考图" className="size-20 rounded-lg object-cover" />
                                                <button
                                                    type="button"
                                                    aria-label="移除参考图"
                                                    onClick={() => setPhotos((prev) => prev.filter((p) => p !== photo))}
                                                    className="absolute -top-1.5 -right-1.5 cursor-pointer rounded-full bg-[var(--studio-panel)] p-0.5 shadow"
                                                >
                                                    <X size={13} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                                {error && <p role="alert" className="text-xs">{error}</p>}
                                <div className="flex items-center gap-3">
                                    <button
                                        type="submit"
                                        disabled={busy}
                                        className="cursor-pointer rounded-lg bg-[var(--studio-action)] px-5 py-2 text-sm! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                    >
                                        {busy ? "保存中…" : "保存角色"}
                                    </button>
                                    <button type="button" onClick={() => setShowEditor(false)} className="cursor-pointer px-3 py-2 text-xs!">
                                        取消
                                    </button>
                                </div>
                            </form>
                        )}

                        {personasQuery.isPending && <p className="text-sm text-[var(--studio-muted)]">正在加载角色档案…</p>}
                        {personasQuery.error && <p role="alert" className="text-sm">{personasQuery.error.message}</p>}
                        {personasQuery.data?.length === 0 && !showEditor && (
                            <p className="text-sm text-[var(--studio-muted)]">还没有保存专属角色档案，点击右上角「新建角色档案」开始创建。</p>
                        )}
                        <div className="space-y-3">
                            {personasQuery.data?.map((item) => (
                                <PersonaCard
                                    key={item.personaId}
                                    persona={item}
                                    onEdit={(p) => void openEdit(p)}
                                    onDeleted={() => void client.invalidateQueries({ queryKey: personasKey() })}
                                />
                            ))}
                        </div>
                    </section>
                )}

                {tab === "products" && (
                    <section className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h1 className="studio-title text-2xl font-semibold">我的商品（联动电商资产）</h1>
                                <p className="mt-1 text-xs text-[var(--studio-muted)]">
                                    直接复用电商工具箱「我的商品」资料，一键带入「商品带货复刻」工作流。
                                </p>
                            </div>
                            <Link
                                href="/ecommerce/products"
                                className="rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs hover:bg-[var(--studio-surface)]"
                            >
                                前往电商商品库管理
                            </Link>
                        </div>
                        {productsQuery.isPending && <p className="text-sm text-[var(--studio-muted)]">正在加载商品…</p>}
                        {productsQuery.error && <p role="alert" className="text-sm">{productsQuery.error.message}</p>}
                        {productsQuery.data?.length === 0 && (
                            <p className="text-sm text-[var(--studio-muted)]">
                                暂无已保存商品，可前往 <Link href="/ecommerce/tools/productImage" className="text-[var(--studio-action)]">电商工具箱</Link> 建立商品档案，或在复刻页直接上传商品图。
                            </p>
                        )}
                        <div className="space-y-3">
                            {productsQuery.data?.map((product) => (
                                <LinkedProductRow key={product.productId} product={product} />
                            ))}
                        </div>
                    </section>
                )}
            </div>

            {pickerOpen && (
                <AssetPickerModal
                    open
                    defaultTab="image"
                    onClose={() => setPickerOpen(false)}
                    onInsert={async (asset) => {
                        setPickerOpen(false);
                        if (asset.kind !== "image") return setError("请选择图片素材。");
                        if (asset.storageKey && photos.some((p) => p.storageKey === asset.storageKey)) {
                            return setError("请勿重复选择同一张图片。");
                        }
                        setBusy(true);
                        try {
                            const photo = await reuseOrUploadImage(asset);
                            setPhotos((prev) => [...prev, photo]);
                        } catch (reason) {
                            setError((reason as Error).message);
                        } finally {
                            setBusy(false);
                        }
                    }}
                />
            )}
        </main>
    );
}
