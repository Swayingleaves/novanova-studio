"use client";

import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import {
    createDeepSeekOffPeakPricing,
    DEEPSEEK_PEAK_DAYS,
    DEEPSEEK_PEAK_WINDOWS,
    formatOffPeakScheduleSummary,
    formatTextBillingRate,
    parsePeakTimeMinutes,
    type OffPeakPricingConfiguration,
    type PeakTimeWindow,
    type TextBillingConfiguration,
} from "@/shared/lib/token-billing";
import { Button, Input, InputNumber, Select, Switch } from "antd";
import { Plus, Trash2 } from "lucide-react";

const DAY_OPTIONS = [
    { value: 1, label: "周一" },
    { value: 2, label: "周二" },
    { value: 3, label: "周三" },
    { value: 4, label: "周四" },
    { value: 5, label: "周五" },
    { value: 6, label: "周六" },
    { value: 7, label: "周日" },
] as const;

const TIMEZONE_OPTIONS = [
    { value: "Asia/Shanghai", label: "Asia/Shanghai（北京时间 UTC+8）" },
    { value: "UTC", label: "UTC（协调世界时）" },
    { value: "Asia/Tokyo", label: "Asia/Tokyo（东京时间 UTC+9）" },
    { value: "America/New_York", label: "America/New_York（美东时间）" },
    { value: "America/Los_Angeles", label: "America/Los_Angeles（美西时间）" },
    { value: "Europe/London", label: "Europe/London（伦敦时间）" },
];

type Props = {
    value: TextBillingConfiguration;
    onChange: (next: TextBillingConfiguration) => void;
};

/** 校验单条高峰时间段是否满足 HH:mm 且结束时间晚于开始时间。 */
export function isPeakWindowValid(window: PeakTimeWindow): boolean {
    const startMin = parsePeakTimeMinutes(window?.start, false);
    const endMin = parsePeakTimeMinutes(window?.end, true);
    return startMin !== null && endMin !== null && endMin > startMin;
}

/** 校验开启中的分时段计费配置，存在格式错误时返回中文提示。 */
export function findOffPeakPricingIssue(
    billing: TextBillingConfiguration | null | undefined,
): string | null {
    const offPeak = billing?.offPeakPricing;
    if (!offPeak?.enabled) return null;
    for (let index = 0; index < (offPeak.peakWindows || []).length; index += 1) {
        if (!isPeakWindowValid(offPeak.peakWindows[index])) {
            return `第 ${index + 1} 条高峰时间段格式无效（需为 24 小时制 HH:mm 且结束时间晚于开始时间）`;
        }
    }
    return null;
}

/** 文本模型「高级配置」分时段计费编辑器（默认关闭，开启后配置高峰星期/时段与独立空闲三价）。 */
export function TextOffPeakPricingEditor({ value, onChange }: Props) {
    const offPeak = value.offPeakPricing;
    const enabled = Boolean(offPeak?.enabled);

    const updateOffPeak = (patch: Partial<OffPeakPricingConfiguration>) => {
        const base = offPeak?.enabled ? offPeak : createDeepSeekOffPeakPricing(value);
        onChange({
            ...value,
            offPeakPricing: {
                ...base,
                ...patch,
                enabled: true,
            },
        });
    };

    const handleToggle = (checked: boolean) => {
        if (!checked) {
            onChange({ ...value, offPeakPricing: null });
            return;
        }
        onChange({
            ...value,
            offPeakPricing: createDeepSeekOffPeakPricing(value),
        });
    };

    const handleApplyDeepSeekPreset = () => {
        const current = offPeak?.enabled ? offPeak : createDeepSeekOffPeakPricing(value);
        const presetRates = createDeepSeekOffPeakPricing(value);
        const hasExistingInput = creditAmount(current.inputCreditsPerMillion || 0).gt(0);
        const hasExistingOutput = creditAmount(current.outputCreditsPerMillion || 0).gt(0);
        const hasExistingCached =
            current.cachedInputCreditsPerMillion !== null &&
            current.cachedInputCreditsPerMillion !== undefined &&
            String(current.cachedInputCreditsPerMillion).trim() !== "" &&
            creditAmount(current.cachedInputCreditsPerMillion).gt(0);
        const hasExistingCacheWrite =
            current.cacheWriteCreditsPerMillion !== null &&
            current.cacheWriteCreditsPerMillion !== undefined &&
            String(current.cacheWriteCreditsPerMillion).trim() !== "" &&
            creditAmount(current.cacheWriteCreditsPerMillion).gt(0);
        updateOffPeak({
            timezone: "Asia/Shanghai",
            peakDaysOfWeek: [...DEEPSEEK_PEAK_DAYS],
            peakWindows: DEEPSEEK_PEAK_WINDOWS.map((window) => ({ ...window })),
            inputCreditsPerMillion: hasExistingInput ? current.inputCreditsPerMillion : presetRates.inputCreditsPerMillion,
            outputCreditsPerMillion: hasExistingOutput ? current.outputCreditsPerMillion : presetRates.outputCreditsPerMillion,
            cachedInputCreditsPerMillion: hasExistingCached
                ? current.cachedInputCreditsPerMillion
                : presetRates.cachedInputCreditsPerMillion,
            cacheWriteCreditsPerMillion: hasExistingCacheWrite
                ? current.cacheWriteCreditsPerMillion
                : presetRates.cacheWriteCreditsPerMillion,
        });
    };

    const selectedDays = offPeak?.peakDaysOfWeek || [];
    const toggleDay = (day: number) => {
        const exists = selectedDays.includes(day);
        const nextDays = exists
            ? selectedDays.filter((item) => item !== day)
            : [...selectedDays, day].sort((a, b) => a - b);
        updateOffPeak({ peakDaysOfWeek: nextDays });
    };

    const windows = offPeak?.peakWindows || [];
    const updateWindow = (index: number, patch: Partial<PeakTimeWindow>) => {
        const nextWindows = windows.map((item, i) => (i === index ? { ...item, ...patch } : item));
        updateOffPeak({ peakWindows: nextWindows });
    };
    const addWindow = () => {
        const hasMorning = windows.some((w) => w.start === "09:00" && w.end === "12:00");
        const nextItem: PeakTimeWindow = hasMorning
            ? { start: "14:00", end: "18:00" }
            : { start: "09:00", end: "12:00" };
        updateOffPeak({ peakWindows: [...windows, nextItem] });
    };
    const removeWindow = (index: number) => {
        updateOffPeak({ peakWindows: windows.filter((_, i) => i !== index) });
    };

    const currentTimezone = offPeak?.timezone || "Asia/Shanghai";
    const timezoneOptions = TIMEZONE_OPTIONS.some((option) => option.value === currentTimezone)
        ? TIMEZONE_OPTIONS
        : [{ value: currentTimezone, label: currentTimezone }, ...TIMEZONE_OPTIONS];

    return (
        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="text-sm font-semibold">高级配置</div>
                    <div className="text-xs text-[var(--studio-muted)]">
                        开启后可按高峰 / 空闲时段分别配置单价，默认关闭
                    </div>
                </div>
                <Switch checked={enabled} onChange={handleToggle} />
            </div>

            {enabled && offPeak ? (
                <div className="space-y-4 border-t border-[var(--studio-line)] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[var(--studio-muted)]">
                            命中以下高峰星期与时间段时按上方高峰单价计费，其余时间按下方空闲单价计费（不含法定节假日判断）
                        </span>
                        <Button size="small" onClick={handleApplyDeepSeekPreset}>
                            套用 DeepSeek 峰谷规则
                        </Button>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                        <label className="block">
                            <span className="mb-1.5 block text-sm font-semibold">空闲输入单价</span>
                            <InputNumber<string>
                                min="0"
                                stringMode
                                precision={6}
                                suffix="积分 / 100万 Token"
                                className="w-full!"
                                value={String(offPeak.inputCreditsPerMillion ?? "0")}
                                onChange={(val) => updateOffPeak({ inputCreditsPerMillion: creditText(val || "0") })}
                            />
                        </label>
                        <label className="block">
                            <span className="mb-1.5 block text-sm font-semibold">空闲输出单价</span>
                            <InputNumber<string>
                                min="0"
                                stringMode
                                precision={6}
                                suffix="积分 / 100万 Token"
                                className="w-full!"
                                value={String(offPeak.outputCreditsPerMillion ?? "0")}
                                onChange={(val) => updateOffPeak({ outputCreditsPerMillion: creditText(val || "0") })}
                            />
                        </label>
                        <label className="block">
                            <span className="mb-1.5 block text-sm font-semibold">空闲缓存命中输入单价（可选）</span>
                            <InputNumber<string>
                                min="0"
                                stringMode
                                precision={6}
                                suffix="积分 / 100万 Token"
                                placeholder="留空按空闲输入单价"
                                className="w-full!"
                                value={
                                    offPeak.cachedInputCreditsPerMillion !== null &&
                                    offPeak.cachedInputCreditsPerMillion !== undefined &&
                                    String(offPeak.cachedInputCreditsPerMillion).trim() !== ""
                                        ? creditText(offPeak.cachedInputCreditsPerMillion)
                                        : undefined
                                }
                                onChange={(val) =>
                                    updateOffPeak({
                                        cachedInputCreditsPerMillion:
                                            val === null || val === undefined || String(val).trim() === ""
                                                ? null
                                                : creditText(val),
                                    })
                                }
                            />
                        </label>
                        <label className="block">
                            <span className="mb-1.5 block text-sm font-semibold">空闲缓存写入单价（可选）</span>
                            <InputNumber<string>
                                min="0"
                                stringMode
                                precision={6}
                                suffix="积分 / 100万 Token"
                                placeholder="留空表示不计此项"
                                className="w-full!"
                                value={
                                    offPeak.cacheWriteCreditsPerMillion !== null &&
                                    offPeak.cacheWriteCreditsPerMillion !== undefined &&
                                    String(offPeak.cacheWriteCreditsPerMillion).trim() !== ""
                                        ? creditText(offPeak.cacheWriteCreditsPerMillion)
                                        : undefined
                                }
                                onChange={(val) =>
                                    updateOffPeak({
                                        cacheWriteCreditsPerMillion:
                                            val === null || val === undefined || String(val).trim() === ""
                                                ? null
                                                : creditText(val),
                                    })
                                }
                            />
                        </label>
                    </div>

                    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
                        <div>
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sm font-semibold">高峰星期</span>
                                <div className="flex items-center gap-1">
                                    <Button
                                        size="small"
                                        type="text"
                                        onClick={() => updateOffPeak({ peakDaysOfWeek: [1, 2, 3, 4, 5] })}
                                    >
                                        工作日
                                    </Button>
                                    <Button
                                        size="small"
                                        type="text"
                                        onClick={() => updateOffPeak({ peakDaysOfWeek: [1, 2, 3, 4, 5, 6, 7] })}
                                    >
                                        每天
                                    </Button>
                                    <Button
                                        size="small"
                                        type="text"
                                        onClick={() => updateOffPeak({ peakDaysOfWeek: [] })}
                                    >
                                        清空
                                    </Button>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {DAY_OPTIONS.map((day) => {
                                    const active = selectedDays.includes(day.value);
                                    return (
                                        <Button
                                            key={day.value}
                                            size="small"
                                            type={active ? "primary" : "default"}
                                            onClick={() => toggleDay(day.value)}
                                        >
                                            {day.label}
                                        </Button>
                                    );
                                })}
                            </div>
                        </div>

                        <label className="block">
                            <span className="mb-1.5 block text-sm font-semibold">时区</span>
                            <Select
                                className="w-full!"
                                value={currentTimezone}
                                options={timezoneOptions}
                                onChange={(tz) => updateOffPeak({ timezone: tz })}
                            />
                        </label>
                    </div>

                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold">高峰时间段</span>
                            <Button size="small" icon={<Plus className="size-3.5" />} onClick={addWindow}>
                                添加高峰时段
                            </Button>
                        </div>
                        {windows.length === 0 ? (
                            <div className="text-xs text-[var(--studio-muted)]">
                                尚未添加高峰时间段，当前全部时间将按空闲单价计费。
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-2">
                                {windows.map((window, index) => {
                                    const startValid = parsePeakTimeMinutes(window.start, false) !== null;
                                    const endValid = parsePeakTimeMinutes(window.end, true) !== null;
                                    const orderValid = isPeakWindowValid(window);
                                    const hasRowError = !startValid || !endValid || !orderValid;
                                    return (
                                        <div
                                            key={`${index}`}
                                            className="flex items-center gap-1.5 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-2 py-1.5"
                                        >
                                            <Input
                                                size="small"
                                                className="w-20!"
                                                placeholder="09:00"
                                                maxLength={5}
                                                status={!startValid || hasRowError ? "error" : undefined}
                                                value={window.start}
                                                onChange={(event) => updateWindow(index, { start: event.target.value })}
                                            />
                                            <span className="text-xs text-[var(--studio-muted)]">—</span>
                                            <Input
                                                size="small"
                                                className="w-20!"
                                                placeholder="12:00"
                                                maxLength={5}
                                                status={!endValid || hasRowError ? "error" : undefined}
                                                value={window.end}
                                                onChange={(event) => updateWindow(index, { end: event.target.value })}
                                            />
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                aria-label="删除高峰时段"
                                                icon={<Trash2 className="size-3.5" />}
                                                onClick={() => removeWindow(index)}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        <div className="text-xs text-[var(--studio-muted)]">
                            24 小时制 HH:mm，左闭右开（例如 09:00 - 12:00 表示 09:00 含至 12:00 不含，跨至当天结束可填 24:00）
                        </div>
                    </div>

                    <div className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                        <div>当前实时费率：{formatTextBillingRate(value)}</div>
                        <div className="mt-0.5">规则摘要：{formatOffPeakScheduleSummary(offPeak)}</div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
