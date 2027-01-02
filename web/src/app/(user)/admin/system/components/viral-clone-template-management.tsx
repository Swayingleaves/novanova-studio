"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
    Alert,
    App,
    AutoComplete,
    Button,
    Collapse,
    Drawer,
    Dropdown,
    Input,
    InputNumber,
    Modal,
    Select,
    Switch,
    Table,
    Tag,
    type MenuProps,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
    ArrowDown,
    ArrowUp,
    Copy,
    ImagePlus,
    Loader2,
    MoreHorizontal,
    Plus,
    RefreshCw,
    Trash2,
    Video,
} from "lucide-react";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import { ReferencePromptInput } from "@/features/generation/components/reference-prompt-input";
import {
    reconcileImageMentions,
    type PromptImageReference,
} from "@/features/generation/lib/image-reference-mentions";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { uploadImage } from "@/features/storage/services/image-storage";
import { captureVideoFirstFrameJpeg } from "@/features/media/browser-media";
import { uploadServerMedia } from "@/services/api/server-media";
import { AUDIO_STRATEGY_OPTIONS, CLONE_MODE_OPTIONS, type AudioStrategy, type CloneMode } from "@/features/viral-clone/modes";
import {
    adminListViralCloneTemplates,
    batchUpdateViralCloneTemplates,
    copyViralCloneTemplate,
    getViralCloneTemplateSettings,
    saveViralCloneTemplate,
    saveViralCloneTemplateSettings,
    type AdminCloneTemplate,
    type TemplateGlobalSettings,
    type TemplateImageSlot,
    type TemplateModelOverrides,
} from "@/services/api/viral-clone";

const STATUS_OPTIONS = [
    { label: "全部状态", value: "" },
    { label: "已上架", value: "published" },
    { label: "已下架", value: "offline" },
    { label: "草稿", value: "draft" },
];

const ASPECT_RATIO_OPTIONS = [
    { label: "跟随原视频", value: "auto" },
    { label: "9:16 竖屏", value: "9:16" },
    { label: "16:9 横屏", value: "16:9" },
    { label: "3:4", value: "3:4" },
    { label: "4:3", value: "4:3" },
    { label: "1:1 方屏", value: "1:1" },
];

const RESOLUTION_OPTIONS = [
    { label: "480p", value: "480p" },
    { label: "720p", value: "720p" },
    { label: "1080p", value: "1080p" },
];

const QUALITY_OPTIONS = [
    { label: "低（low）", value: "low" },
    { label: "中（medium）", value: "medium" },
    { label: "高（high）", value: "high" },
];

const IMAGE_RES_OPTIONS = [
    { label: "1K", value: "1K" },
    { label: "2K", value: "2K" },
    { label: "4K", value: "4K" },
];

type EditableImageSlot = {
    uid: string;
    label: string;
    description: string;
    required: boolean;
};

function createSlotUid() {
    return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildDefaultSlots(maxImages = 1): EditableImageSlot[] {
    const count = Math.max(1, Math.min(9, maxImages || 1));
    if (count === 1) {
        return [{ uid: createSlotUid(), label: "替换人物图", description: "请上传清晰正面人像照片", required: true }];
    }
    return Array.from({ length: count }, (_, idx) => ({
        uid: createSlotUid(),
        label: `参考图 ${idx + 1}`,
        description: "",
        required: idx === 0,
    }));
}

function toEditableSlots(template: AdminCloneTemplate | null): EditableImageSlot[] {
    if (!template) return buildDefaultSlots(1);
    if (template.imageSlots?.length) {
        return [...template.imageSlots]
            .sort((a, b) => a.index - b.index)
            .map((s) => ({
                uid: createSlotUid(),
                label: s.label || "",
                description: s.description || "",
                required: Boolean(s.required),
            }));
    }
    return buildDefaultSlots(template.maxImages || 1);
}

function buildPromptReferences(slots: EditableImageSlot[], videoUrl: string, videoKey: string): PromptImageReference[] {
    return [
        {
            id: "video:source",
            label: "视频1",
            name: "原参考视频",
            kind: "video",
            previewUrl: videoUrl,
            storageKey: videoKey || undefined,
        },
        ...slots.map((slot, idx) => ({
            id: slot.uid,
            label: `图片${idx + 1}`,
            name: slot.label.trim() || `参考图 ${idx + 1}`,
            kind: "image" as const,
            previewUrl: "",
        })),
    ];
}

function formatDuration(ms: number) {
    return `${(ms / 1000).toFixed(1)}s`;
}

export function ViralCloneTemplateManagement() {
    const { modal, message } = App.useApp();
    const client = useQueryClient();
    const config = useEffectiveConfig();

    const imageModels = useMemo(
        () =>
            config.imageModels.filter((model) =>
                config.modelCapabilities.some(
                    (item) => item.model === model && item.capabilities.includes("image-to-image"),
                ),
            ),
        [config.imageModels, config.modelCapabilities],
    );
    const videoModels = useMemo(
        () =>
            config.videoModels.filter((model) =>
                config.modelCapabilities.some(
                    (item) =>
                        item.model === model &&
                        (item.capabilities.includes("image-to-video") ||
                            item.capabilities.includes("reference-to-video")),
                ),
            ),
        [config.videoModels, config.modelCapabilities],
    );

    // 全局默认配置表单。
    const settingsQuery = useQuery({
        queryKey: ["viralCloneTemplateSettings"],
        queryFn: getViralCloneTemplateSettings,
    });
    const [globalForm, setGlobalForm] = useState<TemplateGlobalSettings | null>(null);
    const [savingGlobal, setSavingGlobal] = useState(false);

    useEffect(() => {
        if (settingsQuery.data) {
            setGlobalForm(settingsQuery.data);
        }
    }, [settingsQuery.data]);

    // 列表筛选与分页状态。
    const [keyword, setKeyword] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("");
    const [statusFilter, setStatusFilter] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchCategoryOpen, setBatchCategoryOpen] = useState(false);
    const [batchCategoryValue, setBatchCategoryValue] = useState("");
    const [togglingId, setTogglingId] = useState<string | null>(null);
    const [previewVideo, setPreviewVideo] = useState<{ title: string; url: string } | null>(null);

    // 新增 / 编辑抽屉。
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<AdminCloneTemplate | null>(null);

    const listQuery = useQuery({
        queryKey: ["viralCloneAdminTemplates", keyword, categoryFilter, statusFilter, page, pageSize],
        queryFn: () =>
            adminListViralCloneTemplates({
                keyword,
                category: categoryFilter,
                status: statusFilter,
                page,
                pageSize,
            }),
    });

    const categories = listQuery.data?.categories || [];
    const globalWarning = useMemo(() => {
        if (!globalForm) return false;
        const missingVideo = !globalForm.defaultVideoModel || !videoModels.includes(globalForm.defaultVideoModel);
        const missingImage =
            globalForm.defaultCloneMode === "storyboard" &&
            (!globalForm.defaultImageModel || !imageModels.includes(globalForm.defaultImageModel));
        return missingVideo || missingImage;
    }, [globalForm, imageModels, videoModels]);

    async function handleSaveGlobal() {
        if (!globalForm) return;
        setSavingGlobal(true);
        try {
            const newVersion = await saveViralCloneTemplateSettings(globalForm);
            setGlobalForm((prev) => (prev ? { ...prev, version: newVersion } : prev));
            await client.invalidateQueries({ queryKey: ["viralCloneTemplateSettings"] });
            await client.invalidateQueries({ queryKey: ["viralClonePublicTemplates"] });
            message.success("全局默认复刻配置已保存");
        } catch (reason) {
            message.error((reason as Error).message || "保存全局配置失败");
        } finally {
            setSavingGlobal(false);
        }
    }

    async function handleToggleStatus(record: AdminCloneTemplate, checked: boolean) {
        setTogglingId(record.id);
        try {
            await batchUpdateViralCloneTemplates({
                ids: [record.id],
                action: checked ? "publish" : "offline",
            });
            message.success(checked ? "已上架" : "已下架");
            await client.invalidateQueries({ queryKey: ["viralCloneAdminTemplates"] });
            await client.invalidateQueries({ queryKey: ["viralClonePublicTemplates"] });
        } catch (reason) {
            message.error((reason as Error).message || "状态切换失败");
        } finally {
            setTogglingId(null);
        }
    }

    async function handleBatchAction(action: "publish" | "offline" | "delete" | "category", category?: string) {
        if (!selectedIds.length) return;
        try {
            const affected = await batchUpdateViralCloneTemplates({
                ids: selectedIds,
                action,
                ...(action === "category" ? { category: category || "" } : {}),
            });
            message.success(`已处理 ${affected} 个模板`);
            setSelectedIds([]);
            setBatchCategoryOpen(false);
            await client.invalidateQueries({ queryKey: ["viralCloneAdminTemplates"] });
            await client.invalidateQueries({ queryKey: ["viralClonePublicTemplates"] });
        } catch (reason) {
            message.error((reason as Error).message || "批量操作失败");
        }
    }

    const columns: ColumnsType<AdminCloneTemplate> = [
        {
            title: "模板封面与标题",
            key: "title",
            width: 280,
            render: (_, record) => (
                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        aria-label={`预览 ${record.title}`}
                        onClick={() => setPreviewVideo({ title: record.title, url: record.sourceVideoUrl })}
                        className="relative h-16 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[4px] border border-[var(--studio-line)] bg-[var(--studio-media)]"
                    >
                        {record.coverUrl ? (
                            <img src={record.coverUrl} alt="" className="size-full object-cover" />
                        ) : (
                            <Video size={14} className="mx-auto text-[var(--studio-muted)]" />
                        )}
                    </button>
                    <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[var(--studio-ink)]">
                            {record.title}
                        </div>
                        <div className="truncate text-xs text-[var(--studio-muted)]">
                            {record.description || "暂无简介"}
                        </div>
                    </div>
                </div>
            ),
        },
        {
            title: "分类",
            dataIndex: "category",
            width: 110,
            render: (val: string) => <Tag>{val || "未分类"}</Tag>,
        },
        {
            title: "时长",
            dataIndex: "durationMs",
            width: 80,
            align: "right",
            render: (val: number) => <span className="tabular-nums">{formatDuration(val)}</span>,
        },
        {
            title: "链路 / 模型",
            key: "model",
            width: 180,
            render: (_, record) => (
                <div className="space-y-0.5 text-xs">
                    <div className="flex items-center gap-1.5">
                        <span className={record.hasOverride ? "font-medium text-[var(--studio-action)]" : "text-[var(--studio-muted)]"}>
                            {record.hasOverride ? "已覆盖" : "跟随全局"}
                        </span>
                        <span className="text-[var(--studio-muted)]">
                            · {record.effectiveCloneMode === "direct" ? "直出" : "首帧精控"} · 最多 {record.maxImages || 1} 图
                        </span>
                    </div>
                    <div className="truncate text-[var(--studio-faint)]">
                        {record.effectiveVideoModel || "未配置模型"}
                    </div>
                </div>
            ),
        },
        {
            title: "复刻次数",
            dataIndex: "useCount",
            width: 90,
            align: "right",
            render: (val: number) => <span className="tabular-nums">{val}</span>,
        },
        {
            title: "排序权重",
            dataIndex: "sortWeight",
            width: 90,
            align: "right",
            render: (val: number) => <span className="tabular-nums">{val}</span>,
        },
        {
            title: "上架状态",
            key: "status",
            width: 92,
            align: "center",
            render: (_, record) => (
                <Switch
                    size="small"
                    checked={record.status === "published"}
                    loading={togglingId === record.id}
                    onChange={(checked) => void handleToggleStatus(record, checked)}
                />
            ),
        },
        {
            title: "操作",
            key: "actions",
            width: 160,
            align: "right",
            fixed: "right",
            render: (_, record) => {
                const menuItems: MenuProps["items"] = [
                    {
                        key: "preview",
                        label: "预览原视频",
                        onClick: () => setPreviewVideo({ title: record.title, url: record.sourceVideoUrl }),
                    },
                    {
                        key: "toggle",
                        label: record.status === "published" ? "下架" : "上架",
                        onClick: () => void handleToggleStatus(record, record.status !== "published"),
                    },
                    { type: "divider" },
                    {
                        key: "delete",
                        danger: true,
                        label: "删除",
                        onClick: () => {
                            modal.confirm({
                                title: `删除模板「${record.title}」`,
                                centered: true,
                                content: "采用软删除，不影响已生成的历史作品与进行中任务。",
                                okText: "确认删除",
                                okButtonProps: { danger: true },
                                onOk: async () => {
                                    await batchUpdateViralCloneTemplates({ ids: [record.id], action: "delete" });
                                    message.success("已删除模板");
                                    await client.invalidateQueries({ queryKey: ["viralCloneAdminTemplates"] });
                                    await client.invalidateQueries({ queryKey: ["viralClonePublicTemplates"] });
                                },
                            });
                        },
                    },
                ];
                return (
                    <div className="flex items-center justify-end gap-1">
                        <Button
                            type="link"
                            size="small"
                            onClick={() => {
                                setEditingItem(record);
                                setDrawerOpen(true);
                            }}
                        >
                            编辑
                        </Button>
                        <Button
                            type="link"
                            size="small"
                            icon={<Copy size={13} />}
                            onClick={async () => {
                                try {
                                    await copyViralCloneTemplate(record.id);
                                    message.success("已复制为新草稿模板");
                                    await client.invalidateQueries({ queryKey: ["viralCloneAdminTemplates"] });
                                } catch (reason) {
                                    message.error((reason as Error).message || "复制失败");
                                }
                            }}
                        >
                            复制
                        </Button>
                        <Dropdown menu={{ items: menuItems }} trigger={["click"]}>
                            <Button
                                type="text"
                                size="small"
                                aria-label="更多操作"
                                icon={<MoreHorizontal size={15} />}
                            />
                        </Dropdown>
                    </div>
                );
            },
        },
    ];

    return (
        <div className="space-y-5">
            {/* 全局默认模型配置区 */}
            <section className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4">
                {globalWarning && (
                    <Alert
                        type="warning"
                        showIcon
                        className="mb-4!"
                        title="全局默认复刻模型尚未就绪"
                        description="请配置有效的默认视频模型（首帧精控链路需同时配置生图模型），否则前端用户无法在模板广场发起复刻。"
                    />
                )}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className="text-sm font-semibold text-[var(--studio-ink)]">全局默认模型配置</h2>
                        <p className="text-xs text-[var(--studio-muted)]">
                            所有未单独覆盖的复刻模板均自动继承此默认配置
                        </p>
                    </div>
                    <Button
                        type="primary"
                        loading={savingGlobal}
                        disabled={!globalForm}
                        onClick={() => void handleSaveGlobal()}
                    >
                        保存全局配置
                    </Button>
                </div>

                {globalForm && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认执行链路
                                </label>
                                <Select
                                    className="w-full!"
                                    value={globalForm.defaultCloneMode}
                                    onChange={(val) =>
                                        setGlobalForm((prev) =>
                                            prev ? { ...prev, defaultCloneMode: val as CloneMode } : prev,
                                        )
                                    }
                                    options={CLONE_MODE_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认视频模型 *
                                </label>
                                <ModelPicker
                                    config={config}
                                    capability="video"
                                    modelOptions={videoModels}
                                    value={globalForm.defaultVideoModel}
                                    allowClear
                                    fullWidth
                                    placeholder="选择视频生成模型"
                                    onChange={(val) =>
                                        setGlobalForm((prev) => (prev ? { ...prev, defaultVideoModel: val } : prev))
                                    }
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认首帧生图模型{globalForm.defaultCloneMode === "storyboard" ? " *" : "（选填）"}
                                </label>
                                <ModelPicker
                                    config={config}
                                    capability="image"
                                    modelOptions={imageModels}
                                    value={globalForm.defaultImageModel}
                                    allowClear
                                    fullWidth
                                    placeholder="选择首帧图生图模型"
                                    onChange={(val) =>
                                        setGlobalForm((prev) => (prev ? { ...prev, defaultImageModel: val } : prev))
                                    }
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认输出分辨率
                                </label>
                                <Select
                                    className="w-full!"
                                    value={globalForm.defaultResolution}
                                    onChange={(val) =>
                                        setGlobalForm((prev) => (prev ? { ...prev, defaultResolution: val } : prev))
                                    }
                                    options={RESOLUTION_OPTIONS}
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认画面比例
                                </label>
                                <Select
                                    className="w-full!"
                                    value={globalForm.defaultAspectRatio}
                                    onChange={(val) =>
                                        setGlobalForm((prev) => (prev ? { ...prev, defaultAspectRatio: val } : prev))
                                    }
                                    options={ASPECT_RATIO_OPTIONS}
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                                    默认音频策略
                                </label>
                                <Select
                                    className="w-full!"
                                    value={globalForm.defaultAudioStrategy}
                                    onChange={(val) =>
                                        setGlobalForm((prev) =>
                                            prev ? { ...prev, defaultAudioStrategy: val as AudioStrategy } : prev,
                                        )
                                    }
                                    options={AUDIO_STRATEGY_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
                                />
                            </div>
                        </div>

                        {globalForm.defaultAudioStrategy === "keepSource" && (
                            <p className="text-xs text-[var(--studio-warning)]">
                                提示：保留原视频音轨需要在桌面 Chrome/Edge 浏览器打开页面完成自动合片；推荐默认使用「模型原生配音」以实现全端服务端直出成片。
                            </p>
                        )}

                        <div className="flex flex-wrap items-center gap-4 pt-1">
                            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--studio-text)]">
                                <Switch
                                    size="small"
                                    checked={globalForm.enabled}
                                    onChange={(checked) =>
                                        setGlobalForm((prev) => (prev ? { ...prev, enabled: checked } : prev))
                                    }
                                />
                                <span>全站开放「复刻模板」默认入口</span>
                            </label>
                        </div>
                    </div>
                )}
            </section>

            {/* 筛选栏 + 批量操作 + 高密度列表 */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <Input
                            allowClear
                            value={keyword}
                            onChange={(e) => {
                                setKeyword(e.target.value);
                                setPage(1);
                            }}
                            placeholder="搜索模板标题/分类"
                            className="w-60!"
                        />
                        <Select
                            allowClear
                            value={categoryFilter || undefined}
                            onChange={(val) => {
                                setCategoryFilter(val || "");
                                setPage(1);
                            }}
                            placeholder="全部分类"
                            className="w-36!"
                            options={categories.map((c) => ({ label: `${c.name} (${c.count})`, value: c.name }))}
                        />
                        <Select
                            value={statusFilter}
                            onChange={(val) => {
                                setStatusFilter(val);
                                setPage(1);
                            }}
                            className="w-32!"
                            options={STATUS_OPTIONS}
                        />
                        <Button
                            onClick={() => {
                                setKeyword("");
                                setCategoryFilter("");
                                setStatusFilter("");
                                setPage(1);
                            }}
                        >
                            重置
                        </Button>
                    </div>
                    <Button
                        type="primary"
                        icon={<Plus size={15} />}
                        onClick={() => {
                            setEditingItem(null);
                            setDrawerOpen(true);
                        }}
                    >
                        新增模板
                    </Button>
                </div>

                {selectedIds.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                            <span className="font-medium text-[var(--studio-action)]">
                                已选中 {selectedIds.length} 项
                            </span>
                            <Button type="link" size="small" onClick={() => setSelectedIds([])}>
                                取消选择
                            </Button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button size="small" onClick={() => void handleBatchAction("publish")}>
                                批量上架
                            </Button>
                            <Button size="small" onClick={() => void handleBatchAction("offline")}>
                                批量下架
                            </Button>
                            <Button
                                size="small"
                                onClick={() => {
                                    setBatchCategoryValue("");
                                    setBatchCategoryOpen(true);
                                }}
                            >
                                批量改分类
                            </Button>
                            <Button
                                size="small"
                                danger
                                onClick={() =>
                                    modal.confirm({
                                        title: `批量删除 ${selectedIds.length} 个模板`,
                                        centered: true,
                                        content: "采用软删除，不影响历史任务与作品。",
                                        okText: "确认删除",
                                        okButtonProps: { danger: true },
                                        onOk: () => handleBatchAction("delete"),
                                    })
                                }
                            >
                                批量删除
                            </Button>
                        </div>
                    </div>
                )}

                <Table<AdminCloneTemplate>
                    rowKey="id"
                    size="middle"
                    loading={listQuery.isPending}
                    columns={columns}
                    dataSource={listQuery.data?.items || []}
                    scroll={{ x: 1080 }}
                    rowSelection={{
                        selectedRowKeys: selectedIds,
                        onChange: (keys) => setSelectedIds(keys as string[]),
                    }}
                    pagination={{
                        current: page,
                        pageSize,
                        total: listQuery.data?.total || 0,
                        showSizeChanger: true,
                        pageSizeOptions: [20, 50, 100],
                        showTotal: (t) => `共 ${t} 个模板`,
                        onChange: (p, ps) => {
                            setPage(p);
                            setPageSize(ps);
                        },
                    }}
                />
            </section>

            {/* 新增 / 编辑抽屉 */}
            <TemplateEditDrawer
                open={drawerOpen}
                editing={editingItem}
                categories={categories.map((c) => c.name)}
                imageModels={imageModels}
                videoModels={videoModels}
                config={config}
                onClose={() => setDrawerOpen(false)}
                onSaved={async () => {
                    setDrawerOpen(false);
                    await client.invalidateQueries({ queryKey: ["viralCloneAdminTemplates"] });
                    await client.invalidateQueries({ queryKey: ["viralClonePublicTemplates"] });
                }}
            />

            {/* 批量修改分类 */}
            <Modal
                open={batchCategoryOpen}
                onCancel={() => setBatchCategoryOpen(false)}
                onOk={() => void handleBatchAction("category", batchCategoryValue)}
                okText="确认修改"
                centered
                width={420}
                title="批量修改模板分类"
                mask={{ closable: true }}
            >
                <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">目标分类</label>
                <AutoComplete
                    className="w-full!"
                    value={batchCategoryValue}
                    onChange={setBatchCategoryValue}
                    options={categories.map((c) => ({ value: c.name }))}
                    placeholder="选择或输入新分类名"
                />
            </Modal>

            {/* 原视频快速预览 */}
            <Modal
                open={Boolean(previewVideo)}
                onCancel={() => setPreviewVideo(null)}
                footer={null}
                centered
                destroyOnHidden
                width="min(560px, calc(100vw - 32px))"
                title={previewVideo?.title || "预览原视频"}
                mask={{ closable: true }}
            >
                {previewVideo?.url && (
                    <video
                        src={previewVideo.url}
                        controls
                        autoPlay
                        playsInline
                        className="max-h-[70dvh] w-full rounded-[8px] bg-[var(--studio-media)] object-contain"
                    />
                )}
            </Modal>
        </div>
    );
}

function TemplateEditDrawer({
    open,
    editing,
    categories,
    imageModels,
    videoModels,
    config,
    onClose,
    onSaved,
}: {
    open: boolean;
    editing: AdminCloneTemplate | null;
    categories: string[];
    imageModels: string[];
    videoModels: string[];
    config: ReturnType<typeof useEffectiveConfig>;
    onClose: () => void;
    onSaved: () => Promise<void>;
}) {
    const { message } = App.useApp();
    const videoFileRef = useRef<HTMLInputElement | null>(null);
    const coverFileRef = useRef<HTMLInputElement | null>(null);
    const currentVideoFileRef = useRef<File | null>(null);

    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [category, setCategory] = useState("");
    const [slots, setSlots] = useState<EditableImageSlot[]>(() => buildDefaultSlots(1));
    const [sortWeight, setSortWeight] = useState(0);
    const [prompt, setPrompt] = useState("");
    const [framePrompt, setFramePrompt] = useState("");
    const [cloneMode, setCloneMode] = useState<"" | CloneMode>("");
    const [audioStrategy, setAudioStrategy] = useState<"" | AudioStrategy>("");
    const [overrides, setOverrides] = useState<TemplateModelOverrides>({});
    const [sourceVideoKey, setSourceVideoKey] = useState("");
    const [sourceVideoUrl, setSourceVideoUrl] = useState("");
    const [sourceFrameKey, setSourceFrameKey] = useState("");
    const [sourceFrameUrl, setSourceFrameUrl] = useState("");
    const [coverStorageKey, setCoverStorageKey] = useState("");
    const [coverUrl, setCoverUrl] = useState("");
    const [durationMs, setDurationMs] = useState(0);
    const [width, setWidth] = useState(720);
    const [height, setHeight] = useState(1280);
    const [uploadingVideo, setUploadingVideo] = useState(false);
    const [uploadingCover, setUploadingCover] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open) return;
        currentVideoFileRef.current = null;
        if (editing) {
            setTitle(editing.title);
            setDescription(editing.description || "");
            setCategory(editing.category || "");
            setSlots(toEditableSlots(editing));
            setSortWeight(editing.sortWeight || 0);
            setPrompt(editing.prompt || "");
            setFramePrompt(editing.framePrompt || "");
            setCloneMode(editing.cloneMode || "");
            setAudioStrategy(editing.audioStrategy || "");
            setOverrides(editing.modelOverrides || {});
            setSourceVideoKey(editing.sourceVideoKey);
            setSourceVideoUrl(editing.sourceVideoUrl);
            setSourceFrameKey(editing.sourceFrameKey || "");
            setSourceFrameUrl(editing.sourceFrameUrl || "");
            setCoverStorageKey(editing.coverStorageKey || "");
            setCoverUrl(editing.coverUrl || "");
            setDurationMs(editing.durationMs);
            setWidth(editing.width);
            setHeight(editing.height);
        } else {
            setTitle("");
            setDescription("");
            setCategory("");
            setSlots(buildDefaultSlots(1));
            setSortWeight(0);
            setPrompt("");
            setFramePrompt("");
            setCloneMode("");
            setAudioStrategy("");
            setOverrides({});
            setSourceVideoKey("");
            setSourceVideoUrl("");
            setSourceFrameKey("");
            setSourceFrameUrl("");
            setCoverStorageKey("");
            setCoverUrl("");
            setDurationMs(0);
            setWidth(720);
            setHeight(1280);
        }
    }, [editing, open]);

    async function probeVideoMeta(file: File) {
        return new Promise<{ width: number; height: number; durationMs: number }>((resolve) => {
            const url = URL.createObjectURL(file);
            const video = document.createElement("video");
            video.preload = "metadata";
            video.muted = true;
            video.onloadedmetadata = () => {
                URL.revokeObjectURL(url);
                resolve({
                    width: video.videoWidth || 720,
                    height: video.videoHeight || 1280,
                    durationMs: Math.max(1000, Math.round((video.duration || 5) * 1000)),
                });
            };
            video.onerror = () => {
                URL.revokeObjectURL(url);
                resolve({ width: 720, height: 1280, durationMs: 5000 });
            };
            video.src = url;
        });
    }

    async function handleUploadVideo(file: File) {
        setUploadingVideo(true);
        try {
            currentVideoFileRef.current = file;
            const meta = await probeVideoMeta(file);
            // 零 FFmpeg：浏览器端提取首帧 JPEG 同时作为首帧图（storyboard 用）与默认封面。
            const firstFrame = await captureVideoFirstFrameJpeg(file, 1080, 0.9);
            let frameKey = "";
            let frameUrl = "";
            if (firstFrame) {
                const uploadedFrame = await uploadServerMedia(
                    firstFrame.blob,
                    {
                        kind: "image",
                        mimeType: "image/jpeg",
                        width: firstFrame.width,
                        height: firstFrame.height,
                    },
                    `template-frame-${Date.now()}.jpg`,
                );
                frameKey = uploadedFrame.storageKey;
                frameUrl = uploadedFrame.url;
            }
            const uploadedVideo = await uploadServerMedia(
                file,
                {
                    kind: "video",
                    mimeType: file.type || "video/mp4",
                    width: meta.width,
                    height: meta.height,
                    durationMs: meta.durationMs,
                    ...(frameKey ? { metadata: { coverStorageKey: frameKey } } : {}),
                },
                file.name,
            );
            setSourceVideoKey(uploadedVideo.storageKey);
            setSourceVideoUrl(uploadedVideo.url);
            setDurationMs(uploadedVideo.durationMs || meta.durationMs);
            setWidth(uploadedVideo.width || meta.width);
            setHeight(uploadedVideo.height || meta.height);
            if (frameKey) {
                setSourceFrameKey(frameKey);
                setSourceFrameUrl(frameUrl);
                if (!coverStorageKey) {
                    setCoverStorageKey(frameKey);
                    setCoverUrl(frameUrl);
                }
            }
            message.success("参考视频已上传并自动提取首帧封面");
        } catch (reason) {
            message.error((reason as Error).message || "上传参考视频失败");
        } finally {
            setUploadingVideo(false);
        }
    }

    async function handleReplaceCover(file: File) {
        setUploadingCover(true);
        try {
            const img = await uploadImage(file, { compress: true });
            setCoverStorageKey(img.storageKey);
            setCoverUrl(img.url);
            message.success("封面已替换");
        } catch (reason) {
            message.error((reason as Error).message || "上传封面失败");
        } finally {
            setUploadingCover(false);
        }
    }

    async function handleRecaptureFrame() {
        const file = currentVideoFileRef.current;
        if (!file) {
            message.info("请先重新选择本地视频后再重截首帧");
            return;
        }
        setUploadingCover(true);
        try {
            const frame = await captureVideoFirstFrameJpeg(file, 1080, 0.9);
            if (!frame) throw new Error("截取首帧失败");
            const uploaded = await uploadServerMedia(
                frame.blob,
                { kind: "image", mimeType: "image/jpeg", width: frame.width, height: frame.height },
                `template-frame-${Date.now()}.jpg`,
            );
            setSourceFrameKey(uploaded.storageKey);
            setSourceFrameUrl(uploaded.url);
            setCoverStorageKey(uploaded.storageKey);
            setCoverUrl(uploaded.url);
            message.success("已重新截取首帧封面");
        } catch (reason) {
            message.error((reason as Error).message || "重截首帧失败");
        } finally {
            setUploadingCover(false);
        }
    }

    const promptReferences = useMemo(
        () => buildPromptReferences(slots, sourceVideoUrl, sourceVideoKey),
        [slots, sourceVideoUrl, sourceVideoKey],
    );

    function applySlotsWithReconcile(nextSlots: EditableImageSlot[]) {
        const prevRefs = buildPromptReferences(slots, sourceVideoUrl, sourceVideoKey);
        const nextRefs = buildPromptReferences(nextSlots, sourceVideoUrl, sourceVideoKey);
        setSlots(nextSlots);
        setPrompt((curr) => reconcileImageMentions(curr, prevRefs, nextRefs));
        setFramePrompt((curr) => reconcileImageMentions(curr, prevRefs, nextRefs));
    }

    function handleAddSlot() {
        if (slots.length >= 9) return;
        setSlots((prev) => [
            ...prev,
            {
                uid: createSlotUid(),
                label: `参考图 ${prev.length + 1}`,
                description: "",
                required: false,
            },
        ]);
    }

    function handleRemoveSlot(uid: string) {
        if (slots.length <= 1) return;
        const filtered = slots.filter((s) => s.uid !== uid);
        const ensured = filtered.some((s) => s.required)
            ? filtered
            : filtered.map((s, idx) => (idx === 0 ? { ...s, required: true } : s));
        applySlotsWithReconcile(ensured);
    }

    function handleMoveSlot(index: number, delta: -1 | 1) {
        const target = index + delta;
        if (target < 0 || target >= slots.length) return;
        const next = [...slots];
        [next[index], next[target]] = [next[target], next[index]];
        applySlotsWithReconcile(next);
    }

    function handleUpdateSlot(uid: string, patch: Partial<Omit<EditableImageSlot, "uid">>) {
        setSlots((prev) => prev.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
    }

    async function submit(targetStatus: "draft" | "published" | "offline") {
        if (!title.trim()) {
            message.warning("请填写模板名称");
            return;
        }
        if (!sourceVideoKey) {
            message.warning("请先上传参考视频");
            return;
        }
        if (!prompt.trim()) {
            message.warning("请填写自动复刻提示词");
            return;
        }
        const emptySlotIdx = slots.findIndex((s) => !s.label.trim());
        if (emptySlotIdx !== -1) {
            message.warning(`请填写第 ${emptySlotIdx + 1} 个图片槽位的标题`);
            return;
        }
        if (!slots.some((s) => s.required)) {
            message.warning("请至少保留一个必填图片槽位");
            return;
        }
        const imageSlotsPayload: TemplateImageSlot[] = slots.map((s, idx) => ({
            index: idx + 1,
            label: s.label.trim(),
            description: s.description.trim(),
            required: s.required,
        }));
        setSaving(true);
        try {
            await saveViralCloneTemplate({
                id: editing?.id,
                version: editing?.version || 0,
                title: title.trim(),
                description: description.trim(),
                category: category.trim(),
                coverStorageKey: coverStorageKey || sourceFrameKey || undefined,
                sourceVideoKey,
                sourceFrameKey: sourceFrameKey || undefined,
                durationMs: durationMs || 5000,
                width: width || 720,
                height: height || 1280,
                cloneMode,
                prompt: prompt.trim(),
                framePrompt: framePrompt.trim(),
                audioStrategy,
                modelOverrides: overrides,
                maxImages: imageSlotsPayload.length,
                imageSlots: imageSlotsPayload,
                sortWeight: sortWeight || 0,
                status: targetStatus,
            });
            message.success(
                targetStatus === "published" ? "模板已保存并上架" : "模板已保存",
            );
            await onSaved();
        } catch (reason) {
            message.error((reason as Error).message || "保存模板失败");
        } finally {
            setSaving(false);
        }
    }

    const overrideCount = [
        cloneMode,
        audioStrategy,
        overrides.videoModel,
        overrides.imageModel,
        overrides.resolution,
        overrides.aspectRatio,
        overrides.imageQuality,
        overrides.imageResolution,
    ].filter(Boolean).length;

    return (
        <Drawer
            open={open}
            onClose={onClose}
            placement="right"
            destroyOnHidden
            mask={{ closable: false }}
            styles={{ wrapper: { width: "min(94vw, 680px)" } }}
            title={editing ? `编辑复刻模板 · ${editing.title}` : "新增复刻模板"}
            footer={
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button onClick={onClose}>取消</Button>
                    {editing ? (
                        <Button
                            type="primary"
                            loading={saving}
                            onClick={() =>
                                void submit(
                                    editing.status === "published" || editing.status === "offline"
                                        ? editing.status
                                        : "draft",
                                )
                            }
                        >
                            保存更改
                        </Button>
                    ) : (
                        <>
                            <Button loading={saving} onClick={() => void submit("draft")}>
                                保存为草稿
                            </Button>
                            <Button type="primary" loading={saving} onClick={() => void submit("published")}>
                                保存并上架
                            </Button>
                        </>
                    )}
                </div>
            }
        >
            <div className="space-y-5 text-sm">
                {/* 1. 参考视频与封面 */}
                <section className="space-y-3">
                    <h3 className="text-sm font-semibold text-[var(--studio-ink)]">参考视频与封面</h3>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            icon={uploadingVideo ? <Loader2 size={14} className="animate-spin" /> : <Video size={14} />}
                            loading={uploadingVideo}
                            onClick={() => videoFileRef.current?.click()}
                        >
                            {sourceVideoKey ? "更换参考视频" : "上传参考视频"}
                        </Button>
                        <input
                            ref={videoFileRef}
                            type="file"
                            accept="video/mp4,video/quicktime,video/webm"
                            className="sr-only"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void handleUploadVideo(file);
                            }}
                        />
                        {durationMs > 0 && (
                            <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                                时长 {formatDuration(durationMs)} · 分辨率 {width}×{height}
                            </span>
                        )}
                    </div>

                    {sourceVideoUrl && (
                        <video
                            src={sourceVideoUrl}
                            controls
                            playsInline
                            className="max-h-52 w-full rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)] object-contain"
                        />
                    )}

                    <div className="flex items-center gap-3 rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                        <div className="aspect-[9/16] w-16 shrink-0 overflow-hidden rounded-[6px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                            {coverUrl || sourceFrameUrl ? (
                                <img src={coverUrl || sourceFrameUrl} alt="封面预览" className="size-full object-cover" />
                            ) : (
                                <div className="grid size-full place-content-center text-[var(--studio-muted)]">
                                    <ImagePlus size={18} />
                                </div>
                            )}
                        </div>
                        <div className="space-y-1.5">
                            <p className="text-xs text-[var(--studio-muted)]">
                                上传视频后自动提取首帧作为封面与精控模式首帧基准。
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    size="small"
                                    loading={uploadingCover}
                                    onClick={() => coverFileRef.current?.click()}
                                >
                                    替换封面
                                </Button>
                                <Button
                                    size="small"
                                    icon={<RefreshCw size={12} />}
                                    disabled={!currentVideoFileRef.current}
                                    onClick={() => void handleRecaptureFrame()}
                                >
                                    重截首帧
                                </Button>
                                <input
                                    ref={coverFileRef}
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    className="sr-only"
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = "";
                                        if (file) void handleReplaceCover(file);
                                    }}
                                />
                            </div>
                        </div>
                    </div>
                </section>

                {/* 2. 基础信息 */}
                <section className="grid gap-4 sm:grid-cols-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            模板名称 *
                        </label>
                        <Input
                            maxLength={80}
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="例如：海边夕阳氛围感回眸"
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            模板分类
                        </label>
                        <AutoComplete
                            className="w-full!"
                            value={category}
                            onChange={setCategory}
                            options={categories.map((c) => ({ value: c }))}
                            placeholder="选择或输入分类"
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            排序权重（越大越靠前）
                        </label>
                        <InputNumber
                            className="w-full!"
                            min={0}
                            max={999999}
                            precision={0}
                            value={sortWeight}
                            onChange={(val) => setSortWeight(Number(val) || 0)}
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            公开简介（选填，用户端可见）
                        </label>
                        <Input
                            maxLength={300}
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="简短介绍适合什么场景或人像"
                        />
                    </div>
                </section>

                {/* 3. 上传图片槽位配置（1~9 项，对应 @图片1 ~ @图片N） */}
                <section className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--studio-ink)]">
                                上传图片槽位配置
                            </h3>
                            <p className="text-xs text-[var(--studio-muted)]">
                                自定义每个上传位置的标题与说明，与提示词中的 @图片1 ~ @图片{slots.length} 一一对应（最多 9 项）
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                                共 {slots.length} / 9 项
                            </span>
                            <Button
                                size="small"
                                icon={<Plus size={13} />}
                                disabled={slots.length >= 9}
                                onClick={handleAddSlot}
                            >
                                添加图片位
                            </Button>
                        </div>
                    </div>

                    <div className="space-y-2.5">
                        {slots.map((slot, idx) => (
                            <div
                                key={slot.uid}
                                className="space-y-2 rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3"
                            >
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--studio-primary-soft)] px-2 py-0.5 text-xs font-medium tabular-nums text-[var(--studio-action)]">
                                        @图片{idx + 1}
                                    </span>
                                    <div className="min-w-[160px] flex-1">
                                        <Input
                                            size="small"
                                            maxLength={24}
                                            value={slot.label}
                                            onChange={(e) => handleUpdateSlot(slot.uid, { label: e.target.value })}
                                            placeholder="槽位标题，如：左侧男性角色"
                                        />
                                    </div>
                                    <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                        <Switch
                                            size="small"
                                            checked={slot.required}
                                            onChange={(checked) => {
                                                if (!checked && slots.filter((s) => s.required).length <= 1) {
                                                    message.warning("请至少保留一个必填图片槽位");
                                                    return;
                                                }
                                                handleUpdateSlot(slot.uid, { required: checked });
                                            }}
                                        />
                                        <span>{slot.required ? "必填" : "选填"}</span>
                                    </label>
                                    <div className="flex shrink-0 items-center gap-0.5">
                                        <Button
                                            type="text"
                                            size="small"
                                            aria-label="上移槽位"
                                            disabled={idx === 0}
                                            icon={<ArrowUp size={13} />}
                                            onClick={() => handleMoveSlot(idx, -1)}
                                        />
                                        <Button
                                            type="text"
                                            size="small"
                                            aria-label="下移槽位"
                                            disabled={idx === slots.length - 1}
                                            icon={<ArrowDown size={13} />}
                                            onClick={() => handleMoveSlot(idx, 1)}
                                        />
                                        <Button
                                            type="text"
                                            size="small"
                                            danger
                                            aria-label="删除槽位"
                                            disabled={slots.length <= 1}
                                            icon={<Trash2 size={13} />}
                                            onClick={() => handleRemoveSlot(slot.uid)}
                                        />
                                    </div>
                                </div>
                                <Input
                                    size="small"
                                    maxLength={120}
                                    value={slot.description}
                                    onChange={(e) => handleUpdateSlot(slot.uid, { description: e.target.value })}
                                    placeholder="用户端上传引导说明（可选），如：正面清晰人像，不提供时按场景自动适配"
                                />
                            </div>
                        ))}
                    </div>
                </section>

                {/* 4. 自动复刻提示词（支持 @ 引用原视频与图片槽位） */}
                <section className="space-y-3">
                    <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                            <label className="block text-xs font-medium text-[var(--studio-muted)]">
                                自动复刻提示词（必填，仅服务端使用） *
                            </label>
                            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                <span className="tabular-nums">{prompt.length} / 4000 字</span>
                                <PromptExpandButton
                                    title="自动复刻提示词"
                                    value={prompt}
                                    maxLength={4000}
                                    references={promptReferences}
                                    placeholder="输入 @ 可引用 @视频1 和 @图片1 ~ @图片N…"
                                    onChange={setPrompt}
                                />
                            </span>
                        </div>
                        <div className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 transition focus-within:border-[var(--studio-primary-line)] focus-within:ring-2 focus-within:ring-[var(--studio-primary-soft)]">
                            <ReferencePromptInput
                                value={prompt}
                                images={promptReferences}
                                placeholder="描述原视频动作、运镜节奏与替换要求，输入 @ 可快速引用 @视频1 与各图片槽位…"
                                onChange={(next) => setPrompt(next.slice(0, 4000))}
                                onPaste={() => undefined}
                            />
                        </div>
                        <p className="mt-1 text-[11px] text-[var(--studio-faint)]">
                            输入 @ 可引用原视频（@视频1）和上方已配置的图片槽位（@图片1 ~ @图片{slots.length}）；此提示词仅在服务端调用模型时自动填入，不会对普通用户展示。
                        </p>
                    </div>
                    <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                            <label className="block text-xs font-medium text-[var(--studio-muted)]">
                                首帧换人提示词（选填，首帧精控模式专用）
                            </label>
                            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                <span className="tabular-nums">{framePrompt.length} / 4000 字</span>
                                <PromptExpandButton
                                    title="首帧换人提示词"
                                    value={framePrompt}
                                    maxLength={4000}
                                    references={promptReferences}
                                    placeholder="留空时自动复用上方视频提示词，输入 @ 可引用素材…"
                                    onChange={setFramePrompt}
                                />
                            </span>
                        </div>
                        <div className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2 transition focus-within:border-[var(--studio-primary-line)] focus-within:ring-2 focus-within:ring-[var(--studio-primary-soft)]">
                            <ReferencePromptInput
                                compact
                                value={framePrompt}
                                images={promptReferences}
                                placeholder="留空时自动复用上方视频提示词，输入 @ 可引用素材…"
                                onChange={(next) => setFramePrompt(next.slice(0, 4000))}
                                onPaste={() => undefined}
                            />
                        </div>
                    </div>
                </section>

                {/* 4. 默认折叠的单模板高级覆写 */}
                <Collapse
                    items={[
                        {
                            key: "override",
                            label: (
                                <div className="flex items-center gap-2 text-xs font-medium">
                                    <span>单模板高级模型覆盖（留空继承全局默认）</span>
                                    {overrideCount > 0 && <Tag>{`已覆盖 ${overrideCount} 项`}</Tag>}
                                </div>
                            ),
                            children: (
                                <div className="grid gap-3.5 sm:grid-cols-2">
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">执行链路</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={cloneMode || undefined}
                                            onChange={(val) => setCloneMode((val as CloneMode) || "")}
                                            options={CLONE_MODE_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">音频策略</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={audioStrategy || undefined}
                                            onChange={(val) => setAudioStrategy((val as AudioStrategy) || "")}
                                            options={AUDIO_STRATEGY_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">视频生成模型</label>
                                        <ModelPicker
                                            config={config}
                                            capability="video"
                                            modelOptions={videoModels}
                                            value={overrides.videoModel || ""}
                                            allowClear
                                            fullWidth
                                            placeholder="继承全局默认"
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, videoModel: val }))}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">首帧生图模型</label>
                                        <ModelPicker
                                            config={config}
                                            capability="image"
                                            modelOptions={imageModels}
                                            value={overrides.imageModel || ""}
                                            allowClear
                                            fullWidth
                                            placeholder="继承全局默认"
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, imageModel: val }))}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">输出分辨率</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={overrides.resolution || undefined}
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, resolution: val || "" }))}
                                            options={RESOLUTION_OPTIONS}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">画面比例</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={overrides.aspectRatio || undefined}
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, aspectRatio: val || "" }))}
                                            options={ASPECT_RATIO_OPTIONS}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">首帧画质</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={overrides.imageQuality || undefined}
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, imageQuality: val || "" }))}
                                            options={QUALITY_OPTIONS}
                                        />
                                    </div>
                                    <div>
                                        <label className="mb-1.5 block text-xs text-[var(--studio-muted)]">首帧清晰度</label>
                                        <Select
                                            allowClear
                                            className="w-full!"
                                            placeholder="继承全局默认"
                                            value={overrides.imageResolution || undefined}
                                            onChange={(val) => setOverrides((prev) => ({ ...prev, imageResolution: val || "" }))}
                                            options={IMAGE_RES_OPTIONS}
                                        />
                                    </div>
                                </div>
                            ),
                        },
                    ]}
                />

                {editing && (
                    <div className="flex justify-end">
                        <Button
                            type="text"
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={async () => {
                                await batchUpdateViralCloneTemplates({ ids: [editing.id], action: "delete" });
                                message.success("已删除模板");
                                await onSaved();
                            }}
                        >
                            删除此模板
                        </Button>
                    </div>
                )}
            </div>
        </Drawer>
    );
}
