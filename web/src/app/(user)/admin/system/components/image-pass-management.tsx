"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Empty, Form, Input, InputNumber, Modal, Select, Switch, Tabs, Table, Tag } from "antd";
import { Ban, CalendarPlus, Gift, Pencil, Plus, Search, Sparkles } from "lucide-react";
import { creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import { formatImagePassBriefScope, partitionImagePassAllowedModels } from "@/features/credits/image-pass";
import { ImagePassRuleModal, type ImagePassRuleDetail } from "@/features/credits/image-pass-rule-modal";
import { modelOptionLabelWithRealName, selectableModelsByCapability, useConfigStore } from "@/features/settings/stores/use-config-store";
import { formatCreditTime } from "@/app/(user)/credits/credit-page-utils";
import { listServerUsers } from "@/services/api/server-auth";
import { createAdminImagePassProduct, extendAdminUserImagePass, grantAdminUserImagePass, listAdminImagePassProducts, listAdminUserImagePasses, revokeAdminUserImagePass, updateAdminImagePassProduct, updateAdminImagePassProductStatus, type ServerAdminUserImagePassItem, type ServerImagePassProduct } from "@/services/api/server-credits";

type ProductFormValues = {
    name: string;
    description: string;
    priceAmount: string;
    durationDays: number;
    dailyLimit: number;
    allowedModels: string[];
    maxResolution: string | null;
    bonusCredits: CreditAmount;
    sortOrder: number;
    enabled: boolean;
};

type GrantFormValues = {
    userId: number;
    productId: number;
    durationDays?: number | null;
    remark?: string;
};

type ExtendFormValues = {
    extraDays: number;
    remark?: string;
};

const RESOLUTION_OPTIONS = [
    { value: "", label: "不限分辨率" },
    { value: "1K", label: "最高 1K" },
    { value: "2K", label: "最高 2K" },
    { value: "4K", label: "最高 4K" },
    { value: "8K", label: "最高 8K" },
];

const PASS_STATUS_META: Record<string, { color: string; label: string }> = {
    scheduled: { color: "processing", label: "待生效" },
    active: { color: "success", label: "生效中" },
    expired: { color: "default", label: "已过期" },
    revoked: { color: "error", label: "已撤销" },
};

/**
 * 管理员生图畅享卡商品配置与用户权益发放/续期/撤销管理面板。
 */
export function ImagePassManagement() {
    const { message, modal } = App.useApp();
    const configHydrated = useConfigStore((state) => state.hydrated);
    const config = useConfigStore((state) => state.config);
    const [activeSubTab, setActiveSubTab] = useState<"products" | "userPasses">("products");

    // 商品 CRUD 状态
    const [productForm] = Form.useForm<ProductFormValues>();
    const [editingProduct, setEditingProduct] = useState<ServerImagePassProduct | null>(null);
    const [productModalOpen, setProductModalOpen] = useState(false);
    const [savingProduct, setSavingProduct] = useState(false);

    // 用户权益管理状态
    const [statusFilter, setStatusFilter] = useState<string>("all");
    const [keyword, setKeyword] = useState("");
    const [appliedKeyword, setAppliedKeyword] = useState("");
    const [page, setPage] = useState(1);

    // 手动发放弹窗
    const [grantForm] = Form.useForm<GrantFormValues>();
    const [grantModalOpen, setGrantModalOpen] = useState(false);
    const [grantSaving, setGrantSaving] = useState(false);
    const [userSearchKeyword, setUserSearchKeyword] = useState("");

    // 续期弹窗
    const [extendForm] = Form.useForm<ExtendFormValues>();
    const [extendingPass, setExtendingPass] = useState<ServerAdminUserImagePassItem | null>(null);
    const [extendSaving, setExtendSaving] = useState(false);
    const [ruleDetail, setRuleDetail] = useState<ImagePassRuleDetail | null>(null);

    const productsQuery = useQuery({
        queryKey: ["admin-image-pass-products"],
        queryFn: listAdminImagePassProducts,
    });
    const products = productsQuery.data || [];

    const userPassesQuery = useQuery({
        queryKey: ["admin-user-image-passes", statusFilter, appliedKeyword, page],
        queryFn: () =>
            listAdminUserImagePasses({
                status: statusFilter === "all" ? undefined : statusFilter,
                keyword: appliedKeyword || undefined,
                page,
                pageSize: 20,
            }),
    });

    const userSearchQuery = useQuery({
        queryKey: ["admin-image-pass-user-search", userSearchKeyword],
        queryFn: () => listServerUsers({ page: 1, pageSize: 20, keyword: userSearchKeyword.trim() || undefined }),
        enabled: grantModalOpen,
    });

    const availableImageModels = useMemo(
        () => (configHydrated ? selectableModelsByCapability(config, "image") : undefined),
        [configHydrated, config],
    );
    const availableModelSet = useMemo(() => new Set(availableImageModels || []), [availableImageModels]);
    const imageModelOptions = selectableModelsByCapability(config, "image").map((model) => ({
        value: model,
        label: modelOptionLabelWithRealName(config, model),
    }));
    const selectedAllowedModels = Form.useWatch("allowedModels", productForm) || [];
    const unavailableSelectedModels = useMemo(
        () => (configHydrated ? selectedAllowedModels.filter((model) => Boolean(model) && !availableModelSet.has(model)) : []),
        [configHydrated, selectedAllowedModels, availableModelSet],
    );
    const selectModelOptions = useMemo(
        () => [
            ...imageModelOptions,
            ...unavailableSelectedModels.map((model) => ({
                value: model,
                label: `${modelOptionLabelWithRealName(config, model)}（已下线）`,
            })),
        ],
        [imageModelOptions, unavailableSelectedModels, config],
    );

    const openCreateProduct = () => {
        setEditingProduct(null);
        productForm.setFieldsValue({
            name: "生图畅享月卡",
            description: "有效期内每日免费畅享生图，超出每日上限后自动按积分正常生图",
            priceAmount: "99.00",
            durationDays: 30,
            dailyLimit: 99,
            allowedModels: [],
            maxResolution: "",
            bonusCredits: "0",
            sortOrder: products.length ? Math.max(...products.map((item) => item.sortOrder)) + 10 : 10,
            enabled: true,
        });
        setProductModalOpen(true);
    };

    const openEditProduct = (product: ServerImagePassProduct) => {
        setEditingProduct(product);
        productForm.setFieldsValue({
            name: product.name,
            description: product.description || "",
            priceAmount: product.priceAmount,
            durationDays: product.durationDays,
            dailyLimit: product.dailyLimit,
            allowedModels: product.allowedModels || [],
            maxResolution: product.maxResolution || "",
            bonusCredits: product.bonusCredits ?? "0",
            sortOrder: product.sortOrder,
            enabled: product.enabled,
        });
        setProductModalOpen(true);
    };

    const saveProduct = async () => {
        const values = await productForm.validateFields();
        setSavingProduct(true);
        try {
            const payload = {
                name: values.name.trim(),
                description: (values.description || "").trim(),
                priceAmount: String(values.priceAmount),
                durationDays: Number(values.durationDays),
                dailyLimit: Number(values.dailyLimit),
                allowedModels: values.allowedModels || [],
                maxResolution: values.maxResolution ? values.maxResolution : null,
                bonusCredits: creditText(values.bonusCredits || "0"),
                sortOrder: Number(values.sortOrder),
                enabled: Boolean(values.enabled),
            };
            if (editingProduct) {
                await updateAdminImagePassProduct({ id: editingProduct.id, ...payload });
            } else {
                await createAdminImagePassProduct(payload);
            }
            await productsQuery.refetch();
            setProductModalOpen(false);
            message.success("生图畅享卡商品已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSavingProduct(false);
        }
    };

    const toggleProductStatus = async (product: ServerImagePassProduct, enabled: boolean) => {
        try {
            await updateAdminImagePassProductStatus(product.id, enabled);
            await productsQuery.refetch();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "更新状态失败");
        }
    };

    const openGrantModal = () => {
        grantForm.resetFields();
        if (products.length) {
            const defaultProduct = products.find((item) => item.enabled) || products[0];
            grantForm.setFieldsValue({ productId: defaultProduct.id, durationDays: defaultProduct.durationDays });
        }
        setUserSearchKeyword("");
        setGrantModalOpen(true);
    };

    const submitGrant = async () => {
        const values = await grantForm.validateFields();
        setGrantSaving(true);
        try {
            await grantAdminUserImagePass({
                userId: Number(values.userId),
                productId: Number(values.productId),
                durationDays: values.durationDays ? Number(values.durationDays) : null,
                remark: values.remark?.trim() || null,
            });
            await userPassesQuery.refetch();
            setGrantModalOpen(false);
            message.success("生图畅享卡已发放");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "发放失败");
        } finally {
            setGrantSaving(false);
        }
    };

    const openExtendModal = (item: ServerAdminUserImagePassItem) => {
        setExtendingPass(item);
        extendForm.setFieldsValue({ extraDays: 30, remark: "" });
    };

    const submitExtend = async () => {
        if (!extendingPass) return;
        const values = await extendForm.validateFields();
        setExtendSaving(true);
        try {
            await extendAdminUserImagePass({
                passId: extendingPass.passId,
                extraDays: Number(values.extraDays),
                remark: values.remark?.trim() || null,
            });
            await userPassesQuery.refetch();
            setExtendingPass(null);
            message.success("权益有效期已顺延");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "续期失败");
        } finally {
            setExtendSaving(false);
        }
    };

    const confirmRevoke = (item: ServerAdminUserImagePassItem) => {
        modal.confirm({
            title: `确定撤销 ${item.nickname || item.username} 的「${item.productName}」？`,
            content: "撤销后该用户将立即停止使用畅享卡额度，生图恢复按积分正常计费。",
            okText: "确认撤销",
            okButtonProps: { danger: true },
            centered: true,
            onOk: async () => {
                await revokeAdminUserImagePass({ passId: item.passId, remark: "管理员手动撤销" });
                await userPassesQuery.refetch();
                message.success("已撤销该用户的生图畅享卡");
            },
        });
    };

    return (
        <div className="min-w-0">
            <Tabs
                activeKey={activeSubTab}
                onChange={(key) => setActiveSubTab(key as "products" | "userPasses")}
                items={[
                    {
                        key: "products",
                        label: "生图畅享卡商品",
                        children: (
                            <div>
                                <div className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                                    <div>
                                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--studio-ink)]">
                                            <Sparkles className="size-4 text-[var(--studio-primary)]" />
                                            <span>生图畅享卡商品配置</span>
                                        </div>
                                        <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">
                                            支持配置周期畅享卡（如 99 元/月、每日 99 张）。仅在平台个人空间生效，超额或不在适用模型/分辨率范围内时自动回退积分扣费。
                                        </div>
                                    </div>
                                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreateProduct}>
                                        新增畅享卡
                                    </Button>
                                </div>
                                <Table<ServerImagePassProduct>
                                    rowKey="id"
                                    loading={productsQuery.isLoading}
                                    dataSource={products}
                                    locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂未配置生图畅享卡商品" /> }}
                                    scroll={{ x: 980 }}
                                    columns={[
                                        {
                                            title: "商品名称",
                                            dataIndex: "name",
                                            width: 180,
                                            render: (name: string, record) => (
                                                <div>
                                                    <div className="font-medium text-[var(--studio-ink)]">{name}</div>
                                                    {record.description ? (
                                                        <div className="line-clamp-1 text-xs text-[var(--studio-muted)]" title={record.description}>
                                                            {record.description}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            ),
                                        },
                                        {
                                            title: "价格",
                                            dataIndex: "priceAmount",
                                            width: 100,
                                            render: (value: string) => <span className="font-medium tabular-nums">¥ {value}</span>,
                                        },
                                        {
                                            title: "有效天数",
                                            dataIndex: "durationDays",
                                            width: 100,
                                            render: (days: number) => <span className="tabular-nums">{days} 天</span>,
                                        },
                                        {
                                            title: "每日上限",
                                            dataIndex: "dailyLimit",
                                            width: 110,
                                            render: (limit: number) => <span className="tabular-nums">{limit} 张/天</span>,
                                        },
                                        {
                                            title: "适用范围",
                                            key: "scope",
                                            width: 260,
                                            render: (_, record) => {
                                                const partitioned = partitionImagePassAllowedModels(record.allowedModels, availableImageModels);
                                                return (
                                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                                        <span>{formatImagePassBriefScope(record, availableImageModels)}</span>
                                                        {partitioned.unavailableModels.length > 0 ? (
                                                            <Tag color="warning" className="m-0">
                                                                含 {partitioned.unavailableModels.length} 个已下线
                                                            </Tag>
                                                        ) : null}
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setRuleDetail({
                                                                    name: record.name,
                                                                    description: record.description,
                                                                    priceAmount: record.priceAmount,
                                                                    durationDays: record.durationDays,
                                                                    dailyLimit: record.dailyLimit,
                                                                    allowedModels: record.allowedModels,
                                                                    maxResolution: record.maxResolution,
                                                                    bonusCredits: record.bonusCredits,
                                                                })
                                                            }
                                                            className="cursor-pointer text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                                        >
                                                            查看详情
                                                        </button>
                                                    </div>
                                                );
                                            },
                                        },
                                        {
                                            title: "附赠积分",
                                            dataIndex: "bonusCredits",
                                            width: 110,
                                            render: (bonus: CreditAmount) => <span className="tabular-nums">{creditText(bonus || 0)}</span>,
                                        },
                                        { title: "排序", dataIndex: "sortOrder", width: 80 },
                                        {
                                            title: "状态",
                                            dataIndex: "enabled",
                                            width: 110,
                                            render: (enabled: boolean, record) => (
                                                <Switch
                                                    checked={enabled}
                                                    checkedChildren="启用"
                                                    unCheckedChildren="停用"
                                                    onChange={(checked) => void toggleProductStatus(record, checked)}
                                                />
                                            ),
                                        },
                                        {
                                            title: "操作",
                                            width: 100,
                                            render: (_, record) => (
                                                <Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => openEditProduct(record)}>
                                                    编辑
                                                </Button>
                                            ),
                                        },
                                    ]}
                                />
                            </div>
                        ),
                    },
                    {
                        key: "userPasses",
                        label: "用户权益持有",
                        children: (
                            <div className="space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Select
                                            value={statusFilter}
                                            className="w-32!"
                                            options={[
                                                { value: "all", label: "全部状态" },
                                                { value: "scheduled", label: "待生效" },
                                                { value: "active", label: "生效中" },
                                                { value: "expired", label: "已过期" },
                                                { value: "revoked", label: "已撤销" },
                                            ]}
                                            onChange={(value) => {
                                                setStatusFilter(value);
                                                setPage(1);
                                            }}
                                        />
                                        <Input
                                            value={keyword}
                                            allowClear
                                            placeholder="搜索用户名 / 邮箱 / 卡名"
                                            className="w-60!"
                                            onChange={(event) => setKeyword(event.target.value)}
                                            onPressEnter={() => {
                                                setAppliedKeyword(keyword);
                                                setPage(1);
                                            }}
                                        />
                                        <Button
                                            icon={<Search className="size-3.5" />}
                                            onClick={() => {
                                                setAppliedKeyword(keyword);
                                                setPage(1);
                                            }}
                                        >
                                            筛选
                                        </Button>
                                    </div>
                                    <Button type="primary" icon={<Gift className="size-4" />} onClick={openGrantModal}>
                                        手动发放畅享卡
                                    </Button>
                                </div>

                                <Table<ServerAdminUserImagePassItem>
                                    rowKey="passId"
                                    loading={userPassesQuery.isLoading}
                                    dataSource={userPassesQuery.data?.items || []}
                                    scroll={{ x: 1120 }}
                                    pagination={{
                                        current: page,
                                        pageSize: 20,
                                        total: userPassesQuery.data?.total || 0,
                                        showSizeChanger: false,
                                        onChange: setPage,
                                    }}
                                    locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无用户权益记录" /> }}
                                    columns={[
                                        {
                                            title: "用户",
                                            key: "user",
                                            width: 180,
                                            render: (_, record) => (
                                                <div>
                                                    <div className="font-medium text-[var(--studio-ink)]">{record.nickname || record.username}</div>
                                                    <div className="text-xs text-[var(--studio-muted)]">{record.email || record.username}</div>
                                                </div>
                                            ),
                                        },
                                        {
                                            title: "权益商品",
                                            dataIndex: "productName",
                                            width: 150,
                                        },
                                        {
                                            title: "今日已用 / 上限",
                                            key: "usage",
                                            width: 140,
                                            render: (_, record) => (
                                                <span className="tabular-nums">
                                                    {record.usedToday} / {record.dailyLimit} 张
                                                </span>
                                            ),
                                        },
                                        {
                                            title: "适用范围",
                                            key: "scope",
                                            width: 250,
                                            render: (_, record) => {
                                                const partitioned = partitionImagePassAllowedModels(record.allowedModels, availableImageModels);
                                                return (
                                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                                        <span>{formatImagePassBriefScope(record, availableImageModels)}</span>
                                                        {partitioned.unavailableModels.length > 0 ? (
                                                            <Tag color="warning" className="m-0">
                                                                含 {partitioned.unavailableModels.length} 个已下线
                                                            </Tag>
                                                        ) : null}
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setRuleDetail({
                                                                    name: record.productName,
                                                                    dailyLimit: record.dailyLimit,
                                                                    usedToday: record.usedToday,
                                                                    remainingToday: Math.max(0, record.dailyLimit - record.usedToday),
                                                                    allowedModels: record.allowedModels,
                                                                    maxResolution: record.maxResolution,
                                                                    expiresAt: record.expiresAt,
                                                                })
                                                            }
                                                            className="cursor-pointer text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                                        >
                                                            查看详情
                                                        </button>
                                                    </div>
                                                );
                                            },
                                        },
                                        {
                                            title: "状态",
                                            dataIndex: "status",
                                            width: 96,
                                            render: (status: string) => {
                                                const meta = PASS_STATUS_META[status] || { color: "default", label: status };
                                                return <Tag color={meta.color}>{meta.label}</Tag>;
                                            },
                                        },
                                        {
                                            title: "来源",
                                            dataIndex: "source",
                                            width: 100,
                                            render: (source: string) => (source === "admin_grant" ? "后台发放" : "用户购买"),
                                        },
                                        {
                                            title: "到期时间",
                                            dataIndex: "expiresAt",
                                            width: 170,
                                            render: (expiresAt: string) => <span className="tabular-nums text-xs">{formatCreditTime(expiresAt)}</span>,
                                        },
                                        {
                                            title: "备注",
                                            dataIndex: "remark",
                                            width: 150,
                                            ellipsis: true,
                                            render: (remark: string | null) => <span className="text-xs text-[var(--studio-muted)]">{remark || "-"}</span>,
                                        },
                                        {
                                            title: "操作",
                                            key: "actions",
                                            width: 160,
                                            render: (_, record) =>
                                                record.status === "active" ? (
                                                    <div className="flex items-center gap-1">
                                                        <Button size="small" icon={<CalendarPlus className="size-3.5" />} onClick={() => openExtendModal(record)}>
                                                            续期
                                                        </Button>
                                                        <Button size="small" danger icon={<Ban className="size-3.5" />} onClick={() => confirmRevoke(record)}>
                                                            撤销
                                                        </Button>
                                                    </div>
                                                ) : (
                                                    <span className="text-xs text-[var(--studio-muted)]">-</span>
                                                ),
                                        },
                                    ]}
                                />
                            </div>
                        ),
                    },
                ]}
            />

            <Modal
                open={productModalOpen}
                title={editingProduct ? "编辑生图畅享卡商品" : "新增生图畅享卡商品"}
                confirmLoading={savingProduct}
                width={620}
                onCancel={() => setProductModalOpen(false)}
                onOk={() => void saveProduct()}
                mask={{ closable: false }}
                destroyOnHidden
            >
                <Form form={productForm} layout="vertical" requiredMark={false} className="pt-2">
                    <div className="grid gap-4 md:grid-cols-2">
                        <Form.Item name="name" label="商品名称" rules={[{ required: true, message: "请输入商品名称" }]}>
                            <Input maxLength={100} placeholder="例如：生图畅享月卡" />
                        </Form.Item>
                        <Form.Item name="priceAmount" label="价格（元）" rules={[{ required: true, message: "请输入金额" }]}>
                            <InputNumber<string> stringMode min="0.01" precision={2} suffix="元" className="w-full!" />
                        </Form.Item>
                    </div>
                    <Form.Item name="description" label="商品简介与卖点说明">
                        <Input.TextArea maxLength={500} showCount autoSize={{ minRows: 2, maxRows: 3 }} placeholder="例如：每月畅享高速生图，每日上限 99 张，超出后自动按积分计费" />
                    </Form.Item>
                    <div className="grid gap-4 md:grid-cols-3">
                        <Form.Item name="durationDays" label="有效天数" rules={[{ required: true, message: "请输入有效天数" }]}>
                            <InputNumber min={1} max={3650} precision={0} suffix="天" className="w-full!" />
                        </Form.Item>
                        <Form.Item name="dailyLimit" label="每日生图上限" rules={[{ required: true, message: "请输入每日上限" }]}>
                            <InputNumber min={1} max={100000} precision={0} suffix="张/天" className="w-full!" />
                        </Form.Item>
                        <Form.Item name="bonusCredits" label="附赠积分（可选）">
                            <InputNumber<string> stringMode min="0" precision={6} suffix="积分" className="w-full!" />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Form.Item
                            name="allowedModels"
                            label="适用图片模型（留空表示全部）"
                            extra={
                                unavailableSelectedModels.length > 0 ? (
                                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-500">
                                        <span>当前包含 {unavailableSelectedModels.length} 个已下线模型</span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                productForm.setFieldValue(
                                                    "allowedModels",
                                                    selectedAllowedModels.filter((item) => availableModelSet.has(item)),
                                                )
                                            }
                                            className="cursor-pointer text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                        >
                                            一键清理已下线模型
                                        </button>
                                    </div>
                                ) : undefined
                            }
                        >
                            <Select
                                mode="multiple"
                                allowClear
                                showSearch
                                optionFilterProp="label"
                                placeholder="留空表示适用所有图片模型"
                                options={selectModelOptions}
                                className="w-full!"
                            />
                        </Form.Item>
                        <Form.Item name="maxResolution" label="最高适用分辨率">
                            <Select options={RESOLUTION_OPTIONS} className="w-full!" />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Form.Item name="sortOrder" label="展示排序" rules={[{ required: true, message: "请输入排序" }]}>
                            <InputNumber min={0} precision={0} className="w-full!" />
                        </Form.Item>
                        <Form.Item name="enabled" label="启用状态" valuePropName="checked" className="mb-0">
                            <Switch checkedChildren="启用" unCheckedChildren="停用" />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>

            <Modal
                open={grantModalOpen}
                title="手动发放生图畅享卡"
                confirmLoading={grantSaving}
                onCancel={() => setGrantModalOpen(false)}
                onOk={() => void submitGrant()}
                mask={{ closable: false }}
                destroyOnHidden
            >
                <Form form={grantForm} layout="vertical" requiredMark={false} className="pt-2">
                    <Form.Item name="userId" label="目标用户" rules={[{ required: true, message: "请选择用户" }]}>
                        <Select
                            showSearch
                            filterOption={false}
                            placeholder="输入用户名或邮箱搜索"
                            onSearch={setUserSearchKeyword}
                            loading={userSearchQuery.isFetching}
                            options={(userSearchQuery.data?.users || []).map((user) => ({
                                value: Number(user.id),
                                label: `${user.nickname || user.username} (${user.email || user.username})`,
                            }))}
                            className="w-full!"
                        />
                    </Form.Item>
                    <Form.Item name="productId" label="生图畅享卡商品" rules={[{ required: true, message: "请选择商品" }]}>
                        <Select
                            options={products.map((product) => ({
                                value: product.id,
                                label: `${product.name}（${product.durationDays}天 · ${product.dailyLimit}张/天）`,
                            }))}
                            onChange={(productId) => {
                                const found = products.find((item) => item.id === productId);
                                if (found) grantForm.setFieldValue("durationDays", found.durationDays);
                            }}
                            className="w-full!"
                        />
                    </Form.Item>
                    <Form.Item name="durationDays" label="有效天数（可覆写）">
                        <InputNumber min={1} max={3650} precision={0} suffix="天" className="w-full!" />
                    </Form.Item>
                    <Form.Item name="remark" label="备注（可选）" className="mb-0">
                        <Input maxLength={500} placeholder="例如：活动赠送 / 客服补偿" />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                open={Boolean(extendingPass)}
                title={`为「${extendingPass?.productName || ""}」续期`}
                confirmLoading={extendSaving}
                onCancel={() => setExtendingPass(null)}
                onOk={() => void submitExtend()}
                mask={{ closable: false }}
                destroyOnHidden
            >
                <Form form={extendForm} layout="vertical" requiredMark={false} className="pt-2">
                    <Form.Item name="extraDays" label="增加有效天数" rules={[{ required: true, message: "请输入续期天数" }]}>
                        <InputNumber min={1} max={3650} precision={0} suffix="天" className="w-full!" />
                    </Form.Item>
                    <Form.Item name="remark" label="备注（可选）" className="mb-0">
                        <Input maxLength={500} placeholder="例如：延长体验有效期" />
                    </Form.Item>
                </Form>
            </Modal>

            <ImagePassRuleModal
                open={Boolean(ruleDetail)}
                detail={ruleDetail}
                showUnavailableModels
                onClose={() => setRuleDetail(null)}
            />
        </div>
    );
}
