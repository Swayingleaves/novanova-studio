"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, Empty, Input, Modal, Tag } from "antd";
import { Search, Sparkles } from "lucide-react";
import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import { formatCreditTime } from "@/app/(user)/credits/credit-page-utils";
import { partitionImagePassAllowedModels } from "@/features/credits/image-pass";
import { modelOptionLabel, selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@/features/settings/stores/use-config-store";

export type ImagePassRuleDetail = {
    name: string;
    description?: string | null;
    priceAmount?: string | null;
    durationDays?: number | null;
    dailyLimit: number;
    usedToday?: number | null;
    remainingToday?: number | null;
    allowedModels?: string[] | null;
    maxResolution?: string | null;
    bonusCredits?: CreditAmount | null;
    expiresAt?: string | null;
};

type ImagePassRuleModalProps = {
    open: boolean;
    detail: ImagePassRuleDetail | null;
    /** 管理端查看详情时一并显示已下线/已删除模型，普通用户侧默认隐藏避免误导。 */
    showUnavailableModels?: boolean;
    onClose: () => void;
};

/**
 * 生图畅享卡规则详情弹窗：展示权益核心参数、完整适用模型列表（支持搜索滚动）及扣费/退还规则说明。
 */
export function ImagePassRuleModal({ open, detail, showUnavailableModels = false, onClose }: ImagePassRuleModalProps) {
    const hydrated = useConfigStore((state) => state.hydrated);
    const config = useEffectiveConfig();
    const [modelKeyword, setModelKeyword] = useState("");

    useEffect(() => {
        if (!open) {
            setModelKeyword("");
        }
    }, [open, detail?.name]);

    const availableModels = useMemo(
        () => (hydrated ? selectableModelsByCapability(config, "image") : undefined),
        [hydrated, config],
    );

    const partitioned = useMemo(
        () => partitionImagePassAllowedModels(detail?.allowedModels, availableModels),
        [detail?.allowedModels, availableModels],
    );

    const resolvedActiveModels = useMemo(
        () =>
            partitioned.activeModels.map((key) => ({
                key,
                label: modelOptionLabel(config, key),
            })),
        [config, partitioned.activeModels],
    );

    const resolvedUnavailableModels = useMemo(
        () =>
            partitioned.unavailableModels.map((key) => ({
                key,
                label: modelOptionLabel(config, key),
            })),
        [config, partitioned.unavailableModels],
    );

    const kw = modelKeyword.trim().toLowerCase();
    const filteredActiveModels = useMemo(() => {
        if (!kw) return resolvedActiveModels;
        return resolvedActiveModels.filter(
            (item) => item.label.toLowerCase().includes(kw) || item.key.toLowerCase().includes(kw),
        );
    }, [kw, resolvedActiveModels]);

    const filteredUnavailableModels = useMemo(() => {
        if (!kw) return resolvedUnavailableModels;
        return resolvedUnavailableModels.filter(
            (item) => item.label.toLowerCase().includes(kw) || item.key.toLowerCase().includes(kw),
        );
    }, [kw, resolvedUnavailableModels]);

    const totalDisplayedCount =
        resolvedActiveModels.length + (showUnavailableModels ? resolvedUnavailableModels.length : 0);

    const giftCredits = detail?.bonusCredits ? creditAmount(detail.bonusCredits) : creditAmount(0);
    const resolutionText = detail?.maxResolution ? `最高 ${detail.maxResolution}` : "不限分辨率";

    return (
        <Modal
            open={open && Boolean(detail)}
            onCancel={onClose}
            footer={null}
            centered
            width={600}
            mask={{ closable: true }}
            title={
                <span className="inline-flex items-center gap-2">
                    <Sparkles className="size-4 text-[var(--studio-primary)]" />
                    <span>{detail ? `${detail.name} · 规则详情` : "规则详情"}</span>
                </span>
            }
        >
            {detail ? (
                <div className="space-y-4 pt-2">
                    {detail.description ? (
                        <p className="text-sm leading-6 text-[var(--studio-muted)]">{detail.description}</p>
                    ) : null}

                    <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3 text-xs sm:grid-cols-3">
                        {detail.priceAmount ? (
                            <div>
                                <div className="text-[var(--studio-muted)]">价格</div>
                                <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">¥ {detail.priceAmount}</div>
                            </div>
                        ) : null}
                        {detail.durationDays != null ? (
                            <div>
                                <div className="text-[var(--studio-muted)]">有效期</div>
                                <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">{detail.durationDays} 天</div>
                            </div>
                        ) : null}
                        <div>
                            <div className="text-[var(--studio-muted)]">每日上限</div>
                            <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">{detail.dailyLimit} 张/天</div>
                        </div>
                        <div>
                            <div className="text-[var(--studio-muted)]">分辨率限制</div>
                            <div className="mt-0.5 font-semibold text-[var(--studio-ink)]">{resolutionText}</div>
                        </div>
                        {giftCredits.gt(0) ? (
                            <div>
                                <div className="text-[var(--studio-muted)]">附赠积分</div>
                                <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">{creditText(giftCredits)} 积分</div>
                            </div>
                        ) : null}
                        {detail.remainingToday != null ? (
                            <div>
                                <div className="text-[var(--studio-muted)]">今日剩余</div>
                                <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">
                                    {detail.remainingToday} / {detail.dailyLimit} 张
                                </div>
                            </div>
                        ) : null}
                        {detail.expiresAt ? (
                            <div className="col-span-2 sm:col-span-3">
                                <div className="text-[var(--studio-muted)]">到期时间</div>
                                <div className="mt-0.5 font-semibold tabular-nums text-[var(--studio-ink)]">{formatCreditTime(detail.expiresAt)}</div>
                            </div>
                        ) : null}
                    </div>

                    <div>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--studio-ink)]">
                                <span>
                                    {partitioned.unlimited
                                        ? "适用图片模型"
                                        : `适用图片模型（共 ${resolvedActiveModels.length} 个）`}
                                </span>
                                {showUnavailableModels && resolvedUnavailableModels.length > 0 ? (
                                    <Tag color="warning" className="m-0">
                                        含 {resolvedUnavailableModels.length} 个已下线
                                    </Tag>
                                ) : null}
                            </div>
                            {!partitioned.unlimited && totalDisplayedCount > 8 ? (
                                <Input
                                    value={modelKeyword}
                                    allowClear
                                    size="small"
                                    prefix={<Search className="size-3.5 text-[var(--studio-muted)]" />}
                                    placeholder="搜索模型名称或渠道"
                                    className="w-48!"
                                    onChange={(event) => setModelKeyword(event.target.value)}
                                />
                            ) : null}
                        </div>

                        {partitioned.unlimited ? (
                            <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3 py-2.5 text-xs text-[var(--studio-muted)]">
                                全部可用图片模型均支持畅享免积分。
                            </div>
                        ) : resolvedActiveModels.length === 0 && !showUnavailableModels ? (
                            <Alert
                                type="warning"
                                showIcon
                                title="当前畅享卡指定的模型均已下线或暂不可用，生图时将自动按正常积分计费。"
                            />
                        ) : (
                            <div className="max-h-56 space-y-3 overflow-y-auto rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                                {resolvedActiveModels.length > 0 ? (
                                    filteredActiveModels.length > 0 ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {filteredActiveModels.map((item) => (
                                                <Tag key={item.key} className="m-0">
                                                    {item.label}
                                                </Tag>
                                            ))}
                                        </div>
                                    ) : kw && !(showUnavailableModels && filteredUnavailableModels.length > 0) ? (
                                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的模型" />
                                    ) : null
                                ) : (
                                    <div className="text-xs text-[var(--studio-muted)]">当前没有在线可用的适用模型</div>
                                )}

                                {showUnavailableModels && filteredUnavailableModels.length > 0 ? (
                                    <div className="border-t border-[var(--studio-line)] pt-2.5">
                                        <div className="mb-1.5 text-xs text-[var(--studio-muted)]">
                                            已下线 / 已删除模型（{resolvedUnavailableModels.length} 个，生图时不会命中）
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 opacity-75">
                                            {filteredUnavailableModels.map((item) => (
                                                <Tag key={item.key} color="default" className="m-0">
                                                    {item.label}（已下线）
                                                </Tag>
                                            ))}
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        )}
                    </div>

                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                        <div className="mb-1.5 text-xs font-semibold text-[var(--studio-ink)]">使用规则说明</div>
                        <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-[var(--studio-muted)]">
                            <li>每日免积分额度按北京时间（UTC+8）00:00 重置，当日未用完不结转至次日。</li>
                            <li>单次生图（含批量多张）命中适用模型、分辨率且当日剩余张数充足时自动免扣积分；超额或超出范围时自动按积分正常计费。</li>
                            <li>配置了最高分辨率时，默认/自动（AUTO）分辨率统一按 2K 判定。</li>
                            <li>权益仅在平台个人空间生效，团队空间不适用；任务失败或提交给供应商前取消将自动退还当日已扣张数。</li>
                            <li>同一时间最多持有 1 张生效畅享卡；有效期内续购同款自动顺延有效期；购买畅享卡不触发也不消耗首充赠送。</li>
                        </ul>
                    </div>
                </div>
            ) : null}
        </Modal>
    );
}
