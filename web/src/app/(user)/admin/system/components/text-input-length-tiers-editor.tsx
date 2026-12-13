"use client";

import { creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import {
    formatContextWindowTokens,
    type InputLengthPricingTier,
    type TextBillingConfiguration,
} from "@/shared/lib/token-billing";
import { Button, InputNumber } from "antd";
import { Plus, Trash2 } from "lucide-react";

const THRESHOLD_PRESETS = [
    { label: "128K", tokens: 128_000 },
    { label: "200K", tokens: 200_000 },
    { label: "272K", tokens: 272_000 },
    { label: "512K", tokens: 512_000 },
] as const;

type Props = {
    value: TextBillingConfiguration;
    onChange: (next: TextBillingConfiguration) => void;
};

/** 校验输入长度阶梯定价配置，存在无效阈值、重复阈值或超过最大上下文窗口时返回中文提示。 */
export function findInputLengthTiersIssue(
    billing: TextBillingConfiguration | null | undefined,
): string | null {
    const tiers = billing?.inputLengthTiers || [];
    if (!tiers.length) return null;
    const maxContext = billing?.maxContextWindowTokens;
    const seen = new Set<number>();
    for (let index = 0; index < tiers.length; index += 1) {
        const threshold = Number(tiers[index]?.minInputTokens);
        if (!Number.isInteger(threshold) || threshold < 1000) {
            return `第 ${index + 1} 档输入长度阈值无效（需为不小于 1,000 的整数 Token）`;
        }
        if (maxContext != null && maxContext > 0 && threshold >= maxContext) {
            return `第 ${index + 1} 档输入长度阈值（${formatContextWindowTokens(threshold)}）必须小于最大上下文窗口（${formatContextWindowTokens(maxContext)}）`;
        }
        if (seen.has(threshold)) {
            return `输入长度阶梯阈值重复：${formatContextWindowTokens(threshold)}`;
        }
        seen.add(threshold);
    }
    return null;
}

function nullableRateValue(rate: CreditAmount | null | undefined): string | undefined {
    if (rate === null || rate === undefined || String(rate).trim() === "") {
        return undefined;
    }
    return creditText(rate);
}

function parseNullableRate(value: string | null | undefined): CreditAmount | null {
    if (value === null || value === undefined || String(value).trim() === "") {
        return null;
    }
    return creditText(value);
}

/** 文本模型「按输入长度阶梯定价」编辑器（支持多档阈值与分时段组合配置）。 */
export function TextInputLengthTiersEditor({ value, onChange }: Props) {
    const tiers = value.inputLengthTiers || [];
    const offPeakEnabled = Boolean(value.offPeakPricing?.enabled);

    const updateTiers = (nextTiers: InputLengthPricingTier[]) => {
        onChange({
            ...value,
            inputLengthTiers: nextTiers.length ? nextTiers : null,
        });
    };

    const addTier = () => {
        const used = new Set(tiers.map((tier) => tier.minInputTokens));
        const defaultThreshold =
            THRESHOLD_PRESETS.find((preset) => !used.has(preset.tokens))?.tokens ??
            ((tiers.length ? Math.max(...tiers.map((tier) => tier.minInputTokens || 0)) : 272_000) + 100_000);
        updateTiers([
            ...tiers,
            {
                minInputTokens: defaultThreshold,
                inputCreditsPerMillion: value.inputCreditsPerMillion ?? "0",
                outputCreditsPerMillion: value.outputCreditsPerMillion ?? "0",
                cachedInputCreditsPerMillion: value.cachedInputCreditsPerMillion ?? null,
                cacheWriteCreditsPerMillion: value.cacheWriteCreditsPerMillion ?? null,
                offPeakInputCreditsPerMillion: null,
                offPeakOutputCreditsPerMillion: null,
                offPeakCachedInputCreditsPerMillion: null,
                offPeakCacheWriteCreditsPerMillion: null,
            },
        ]);
    };

    const updateTier = (index: number, patch: Partial<InputLengthPricingTier>) => {
        updateTiers(tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)));
    };

    const removeTier = (index: number) => {
        updateTiers(tiers.filter((_, i) => i !== index));
    };

    const sortedThresholds = tiers
        .map((tier) => Number(tier.minInputTokens))
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
    const firstThresholdLabel = sortedThresholds.length
        ? formatContextWindowTokens(sortedThresholds[0])
        : null;

    return (
        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="text-sm font-semibold">按输入长度阶梯定价</div>
                    <div className="text-xs text-[var(--studio-muted)]">
                        {firstThresholdLabel
                            ? `完整输入 ≤ ${firstThresholdLabel} 按上方基准单价；超过对应阈值时，本次调用全部输入与输出按命中档位单价计费（1K = 1,000）`
                            : "可选配置长上下文阶梯价（如 > 272K）；未命中任何阶梯时按上方基准单价计费（1K = 1,000）"}
                    </div>
                </div>
                <Button size="small" icon={<Plus className="size-3.5" />} onClick={addTier}>
                    添加阶梯档位
                </Button>
            </div>

            {tiers.length ? (
                <div className="space-y-3 border-t border-[var(--studio-line)] pt-3">
                    {tiers.map((tier, index) => {
                        const thresholdPreview = formatContextWindowTokens(tier.minInputTokens);
                        return (
                            <div
                                key={`${index}-${tier.minInputTokens}`}
                                className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-xs font-semibold">
                                            档位 {index + 1}：完整输入 &gt;{" "}
                                            {thresholdPreview || "未设置"}
                                            {thresholdPreview ? `（${Number(tier.minInputTokens).toLocaleString("en-US")} tokens）` : ""}
                                        </span>
                                        <div className="flex flex-wrap items-center gap-1">
                                            {THRESHOLD_PRESETS.map((preset) => (
                                                <Button
                                                    key={preset.label}
                                                    size="small"
                                                    type={tier.minInputTokens === preset.tokens ? "primary" : "default"}
                                                    onClick={() => updateTier(index, { minInputTokens: preset.tokens })}
                                                >
                                                    {preset.label}
                                                </Button>
                                            ))}
                                        </div>
                                    </div>
                                    <Button
                                        size="small"
                                        type="text"
                                        danger
                                        icon={<Trash2 className="size-3.5" />}
                                        onClick={() => removeTier(index)}
                                    >
                                        删除
                                    </Button>
                                </div>

                                <div className="grid gap-3 md:grid-cols-3">
                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">
                                            触发阈值（严格大于生效）
                                        </span>
                                        <InputNumber
                                            min={1000}
                                            precision={0}
                                            suffix="Tokens"
                                            className="w-full!"
                                            value={tier.minInputTokens}
                                            onChange={(val) =>
                                                updateTier(index, {
                                                    minInputTokens: val === null || val === undefined ? 0 : Math.floor(Number(val)),
                                                })
                                            }
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">
                                            {offPeakEnabled ? "高峰输入单价" : "输入单价"}
                                        </span>
                                        <InputNumber<string>
                                            min="0"
                                            stringMode
                                            precision={6}
                                            suffix="积分 / 100万 Token"
                                            className="w-full!"
                                            value={String(tier.inputCreditsPerMillion ?? "0")}
                                            onChange={(val) => updateTier(index, { inputCreditsPerMillion: creditText(val || "0") })}
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">
                                            {offPeakEnabled ? "高峰输出单价" : "输出单价"}
                                        </span>
                                        <InputNumber<string>
                                            min="0"
                                            stringMode
                                            precision={6}
                                            suffix="积分 / 100万 Token"
                                            className="w-full!"
                                            value={String(tier.outputCreditsPerMillion ?? "0")}
                                            onChange={(val) => updateTier(index, { outputCreditsPerMillion: creditText(val || "0") })}
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">
                                            {offPeakEnabled ? "高峰缓存命中输入单价（可选）" : "缓存命中输入单价（可选）"}
                                        </span>
                                        <InputNumber<string>
                                            min="0"
                                            stringMode
                                            precision={6}
                                            suffix="积分 / 100万 Token"
                                            placeholder="留空按本档输入单价"
                                            className="w-full!"
                                            value={nullableRateValue(tier.cachedInputCreditsPerMillion)}
                                            onChange={(val) => updateTier(index, { cachedInputCreditsPerMillion: parseNullableRate(val) })}
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-[var(--studio-muted)]">
                                            {offPeakEnabled ? "高峰缓存写入单价（可选）" : "缓存写入单价（可选）"}
                                        </span>
                                        <InputNumber<string>
                                            min="0"
                                            stringMode
                                            precision={6}
                                            suffix="积分 / 100万 Token"
                                            placeholder="留空表示不计此项"
                                            className="w-full!"
                                            value={nullableRateValue(tier.cacheWriteCreditsPerMillion)}
                                            onChange={(val) => updateTier(index, { cacheWriteCreditsPerMillion: parseNullableRate(val) })}
                                        />
                                    </label>
                                </div>

                                {offPeakEnabled ? (
                                    <div className="space-y-2 border-t border-dashed border-[var(--studio-line)] pt-3">
                                        <div className="text-xs font-medium text-[var(--studio-muted)]">
                                            空闲时段单价（可选，留空默认沿用本档高峰单价）
                                        </div>
                                        <div className="grid gap-3 md:grid-cols-2">
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-[var(--studio-muted)]">空闲输入单价</span>
                                                <InputNumber<string>
                                                    min="0"
                                                    stringMode
                                                    precision={6}
                                                    suffix="积分 / 100万 Token"
                                                    placeholder="留空按本档高峰输入单价"
                                                    className="w-full!"
                                                    value={nullableRateValue(tier.offPeakInputCreditsPerMillion)}
                                                    onChange={(val) => updateTier(index, { offPeakInputCreditsPerMillion: parseNullableRate(val) })}
                                                />
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-[var(--studio-muted)]">空闲输出单价</span>
                                                <InputNumber<string>
                                                    min="0"
                                                    stringMode
                                                    precision={6}
                                                    suffix="积分 / 100万 Token"
                                                    placeholder="留空按本档高峰输出单价"
                                                    className="w-full!"
                                                    value={nullableRateValue(tier.offPeakOutputCreditsPerMillion)}
                                                    onChange={(val) => updateTier(index, { offPeakOutputCreditsPerMillion: parseNullableRate(val) })}
                                                />
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-[var(--studio-muted)]">空闲缓存命中输入单价</span>
                                                <InputNumber<string>
                                                    min="0"
                                                    stringMode
                                                    precision={6}
                                                    suffix="积分 / 100万 Token"
                                                    placeholder="留空按本档空闲/高峰规则"
                                                    className="w-full!"
                                                    value={nullableRateValue(tier.offPeakCachedInputCreditsPerMillion)}
                                                    onChange={(val) => updateTier(index, { offPeakCachedInputCreditsPerMillion: parseNullableRate(val) })}
                                                />
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-[var(--studio-muted)]">空闲缓存写入单价</span>
                                                <InputNumber<string>
                                                    min="0"
                                                    stringMode
                                                    precision={6}
                                                    suffix="积分 / 100万 Token"
                                                    placeholder="留空按本档高峰缓存写入单价"
                                                    className="w-full!"
                                                    value={nullableRateValue(tier.offPeakCacheWriteCreditsPerMillion)}
                                                    onChange={(val) => updateTier(index, { offPeakCacheWriteCreditsPerMillion: parseNullableRate(val) })}
                                                />
                                            </label>
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
