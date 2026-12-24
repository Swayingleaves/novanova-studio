"use client";

import { useEffect, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, DatePicker, Input, Modal, Pagination, Select, Space, Switch, Table, Tag, type TableProps } from "antd";
import { Edit, Plus, RefreshCw, ShieldBan, Trash2 } from "lucide-react";

import {
    createAdminIpBlacklistRule,
    deleteAdminIpBlacklistRule,
    listAdminIpBlacklist,
    updateAdminIpBlacklistRule,
    type ServerIpBlacklistRule,
} from "@/services/api/server";

const PAGE_SIZE = 20;
const QUERY_KEY = "admin-ip-blacklist";

/** 快捷封禁时长选项（小时），null 表示永久 */
const QUICK_DURATION_OPTIONS: Array<{ label: string; hours: number | null }> = [
    { label: "1 小时", hours: 1 },
    { label: "24 小时", hours: 24 },
    { label: "7 天", hours: 24 * 7 },
    { label: "30 天", hours: 24 * 30 },
    { label: "永久", hours: null },
];

type RuleModalProps = {
    open: boolean;
    editing?: ServerIpBlacklistRule | null;
    initialIp?: string;
    initialRemark?: string;
    onClose: () => void;
    onSuccess?: () => void;
};

/**
 * IP 黑名单新增/编辑弹窗（同时供「IP 封禁」列表页与「API 记录」一键封禁复用）。
 */
export function IpBlacklistRuleModal({ open, editing, initialIp, initialRemark, onClose, onSuccess }: RuleModalProps) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [ipRule, setIpRule] = useState("");
    const [enabled, setEnabled] = useState(true);
    const [expiresAt, setExpiresAt] = useState<Dayjs | null>(null);
    const [remark, setRemark] = useState("");

    useEffect(() => {
        if (!open) return;
        if (editing) {
            setIpRule(editing.ipRule);
            setEnabled(editing.enabled);
            setExpiresAt(editing.expiresAt ? dayjs(editing.expiresAt) : null);
            setRemark(editing.remark ?? "");
        } else {
            setIpRule(initialIp ?? "");
            setEnabled(true);
            setExpiresAt(null);
            setRemark(initialRemark ?? "");
        }
    }, [open, editing, initialIp, initialRemark]);

    const saveMutation = useMutation({
        mutationFn: async () => {
            const trimmedIp = ipRule.trim();
            if (!trimmedIp) {
                throw new Error("请输入要封禁的 IP 地址或 CIDR 网段");
            }
            const payload = {
                ipRule: trimmedIp,
                enabled,
                expiresAt: expiresAt ? expiresAt.toISOString() : null,
                remark: remark.trim(),
            };
            if (editing) {
                return updateAdminIpBlacklistRule({ id: editing.id, ...payload });
            }
            return createAdminIpBlacklistRule(payload);
        },
        onSuccess: async () => {
            message.success(editing ? "封禁规则已更新" : "已添加 IP 封禁规则");
            await queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
            onSuccess?.();
            onClose();
        },
        onError: (error: unknown) => {
            message.error(error instanceof Error ? error.message : "保存失败，请检查输入格式");
        },
    });

    return (
        <Modal
            title={
                <span className="inline-flex items-center gap-2">
                    <ShieldBan className="size-4" />
                    {editing ? "编辑 IP 封禁规则" : "添加 IP 封禁规则"}
                </span>
            }
            open={open}
            onCancel={onClose}
            onOk={() => saveMutation.mutate()}
            okText={editing ? "保存修改" : "确认封禁"}
            cancelText="取消"
            confirmLoading={saveMutation.isPending}
            mask={{ closable: false }}
            destroyOnHidden
        >
            <div className="space-y-4 pt-2">
                <div>
                    <label className="mb-1.5 block text-sm font-medium text-[var(--studio-ink)]">IP 地址或 CIDR 网段</label>
                    <Input
                        value={ipRule}
                        onChange={(event) => setIpRule(event.target.value)}
                        placeholder="例如 198.65.44.61 或 198.65.44.0/24"
                        maxLength={64}
                        className="w-full!"
                    />
                    <p className="mt-1 text-xs text-[var(--studio-muted)]">
                        支持单个 IPv4/IPv6 或 CIDR 网段。系统会自动阻止封禁本地回环地址及您当前请求的 IP。
                    </p>
                </div>

                <div>
                    <label className="mb-1.5 block text-sm font-medium text-[var(--studio-ink)]">封禁有效期</label>
                    <DatePicker
                        showTime
                        value={expiresAt}
                        onChange={setExpiresAt}
                        placeholder="留空表示永久封禁"
                        className="w-full!"
                        allowClear
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        {QUICK_DURATION_OPTIONS.map((option) => (
                            <Button
                                key={option.label}
                                size="small"
                                type="default"
                                onClick={() => setExpiresAt(option.hours === null ? null : dayjs().add(option.hours, "hour"))}
                            >
                                {option.label}
                            </Button>
                        ))}
                    </div>
                </div>

                <div>
                    <label className="mb-1.5 block text-sm font-medium text-[var(--studio-ink)]">备注</label>
                    <Input.TextArea
                        value={remark}
                        onChange={(event) => setRemark(event.target.value)}
                        placeholder="填写封禁原因，方便后续审计"
                        maxLength={255}
                        rows={2}
                        className="w-full!"
                    />
                </div>

                <div className="flex items-center justify-between rounded border border-[var(--studio-border)] px-3 py-2">
                    <span className="text-sm text-[var(--studio-ink)]">立即启用该规则</span>
                    <Switch checked={enabled} onChange={setEnabled} />
                </div>
            </div>
        </Modal>
    );
}

/**
 * 管理员 IP 黑名单管理页面。
 */
export function IpBlacklistManagement() {
    const { message, modal } = App.useApp();
    const queryClient = useQueryClient();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(PAGE_SIZE);
    const [keywordInput, setKeywordInput] = useState("");
    const [keyword, setKeyword] = useState("");
    const [enabledFilter, setEnabledFilter] = useState<"enabled" | "disabled" | undefined>();
    const [modalOpen, setModalOpen] = useState(false);
    const [editingRule, setEditingRule] = useState<ServerIpBlacklistRule | null>(null);

    const query = useQuery({
        queryKey: [QUERY_KEY, page, pageSize, keyword, enabledFilter],
        queryFn: () =>
            listAdminIpBlacklist({
                page,
                pageSize,
                keyword: keyword || undefined,
                enabled: enabledFilter === undefined ? undefined : enabledFilter === "enabled",
            }),
    });

    const toggleMutation = useMutation({
        mutationFn: (record: ServerIpBlacklistRule) =>
            updateAdminIpBlacklistRule({
                id: record.id,
                ipRule: record.ipRule,
                enabled: !record.enabled,
                expiresAt: record.expiresAt,
                remark: record.remark,
            }),
        onSuccess: async (_, record) => {
            message.success(record.enabled ? "已禁用该规则" : "已启用该规则");
            await queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
        },
        onError: (error: unknown) => {
            message.error(error instanceof Error ? error.message : "切换状态失败");
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteAdminIpBlacklistRule(id),
        onSuccess: async () => {
            message.success("已删除封禁规则");
            await queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
        },
        onError: (error: unknown) => {
            message.error(error instanceof Error ? error.message : "删除失败");
        },
    });

    const confirmDelete = (record: ServerIpBlacklistRule) => {
        modal.confirm({
            title: "确认解封并删除规则？",
            content: `删除后将立即解除对 ${record.ipRule} 的应用层访问限制。`,
            okText: "确认删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => deleteMutation.mutateAsync(record.id),
        });
    };

    const isExpired = (expiresAt: string | null) => Boolean(expiresAt && dayjs(expiresAt).isBefore(dayjs()));

    const columns: TableProps<ServerIpBlacklistRule>["columns"] = [
        {
            title: "IP / CIDR 规则",
            dataIndex: "ipRule",
            key: "ipRule",
            width: 220,
            render: (value: string) => <span className="font-mono text-sm text-[var(--studio-ink)]">{value}</span>,
        },
        {
            title: "状态",
            key: "status",
            width: 150,
            render: (_, record) => {
                const expired = isExpired(record.expiresAt);
                if (!record.enabled) {
                    return <Tag color="default">已禁用</Tag>;
                }
                if (expired) {
                    return <Tag color="orange">已过期</Tag>;
                }
                return <Tag color="red">封禁中</Tag>;
            },
        },
        {
            title: "启用开关",
            dataIndex: "enabled",
            key: "enabled",
            width: 110,
            render: (value: boolean, record) => (
                <Switch
                    checked={value}
                    loading={toggleMutation.isPending && toggleMutation.variables?.id === record.id}
                    onChange={() => toggleMutation.mutate(record)}
                />
            ),
        },
        {
            title: "有效期",
            dataIndex: "expiresAt",
            key: "expiresAt",
            width: 190,
            render: (value: string | null) =>
                value ? (
                    <span className={isExpired(value) ? "text-[var(--studio-faint)] line-through" : "tabular-nums text-[var(--studio-ink)]"}>
                        {dayjs(value).format("YYYY-MM-DD HH:mm:ss")}
                    </span>
                ) : (
                    <Tag color="blue">永久</Tag>
                ),
        },
        {
            title: "备注",
            dataIndex: "remark",
            key: "remark",
            ellipsis: true,
            render: (value: string) => value || <span className="text-[var(--studio-faint)]">-</span>,
        },
        {
            title: "更新时间",
            dataIndex: "updatedAt",
            key: "updatedAt",
            width: 180,
            render: (value: string) => (value ? dayjs(value).format("YYYY-MM-DD HH:mm:ss") : "-"),
        },
        {
            title: "操作",
            key: "actions",
            width: 140,
            render: (_, record) => (
                <Space size={4}>
                    <Button
                        type="link"
                        size="small"
                        icon={<Edit className="size-3.5" />}
                        onClick={() => {
                            setEditingRule(record);
                            setModalOpen(true);
                        }}
                    >
                        编辑
                    </Button>
                    <Button
                        type="link"
                        size="small"
                        danger
                        icon={<Trash2 className="size-3.5" />}
                        onClick={() => confirmDelete(record)}
                    >
                        删除
                    </Button>
                </Space>
            ),
        },
    ];

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <Input.Search
                        allowClear
                        value={keywordInput}
                        onChange={(event) => {
                            const value = event.target.value;
                            setKeywordInput(value);
                            if (!value) {
                                setKeyword("");
                                setPage(1);
                            }
                        }}
                        onSearch={() => {
                            setKeyword(keywordInput);
                            setPage(1);
                        }}
                        placeholder="搜索 IP、网段或备注"
                        className="w-64"
                    />
                    <Select<"enabled" | "disabled" | undefined>
                        allowClear
                        placeholder="全部状态"
                        value={enabledFilter}
                        onChange={(value) => {
                            setEnabledFilter(value);
                            setPage(1);
                        }}
                        className="w-32"
                        options={[
                            { value: "enabled", label: "已启用" },
                            { value: "disabled", label: "已禁用" },
                        ]}
                    />
                    <Button icon={<RefreshCw className="size-4" />} onClick={() => void query.refetch()}>
                        刷新
                    </Button>
                </div>

                <Button
                    type="primary"
                    icon={<Plus className="size-4" />}
                    onClick={() => {
                        setEditingRule(null);
                        setModalOpen(true);
                    }}
                >
                    添加封禁规则
                </Button>
            </div>

            <div className="mb-3 rounded border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                规则在应用层实时生效（拦截所有经过后端的请求，放行健康检查与 OPTIONS 预检）。多实例部署下其他节点最长 30 秒内自动同步；若前面经过 Nginx/CDN，请确认服务端已正确配置 TRUSTED_PROXY_ADDRESSES。
            </div>

            <Table<ServerIpBlacklistRule>
                rowKey="id"
                columns={columns}
                dataSource={query.data?.rules ?? []}
                loading={query.isLoading}
                pagination={false}
                scroll={{ x: 1_050 }}
            />

            {query.data && query.data.total > 0 ? (
                <div className="mt-4 flex justify-end">
                    <Pagination
                        current={page}
                        pageSize={pageSize}
                        total={query.data.total}
                        showSizeChanger
                        pageSizeOptions={[10, 20, 50, 100]}
                        onChange={setPage}
                        onShowSizeChange={(_, size) => {
                            setPageSize(size);
                            setPage(1);
                        }}
                    />
                </div>
            ) : null}

            <IpBlacklistRuleModal
                open={modalOpen}
                editing={editingRule}
                onClose={() => setModalOpen(false)}
            />
        </div>
    );
}
