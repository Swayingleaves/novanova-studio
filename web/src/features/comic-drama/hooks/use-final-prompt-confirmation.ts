"use client";

import { useEffect, useRef } from "react";
import { App } from "antd";
import { useTranslation } from "@/features/locale/use-translation";
import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import { useComicDramaStore } from "../stores/use-comic-drama-store";

/**
 * 提示词合成费用确认 Hook：
 * 不再弹出居中 confirm 弹窗，而是向右侧 Nana助手对话流插入待确认任务卡片；
 * 用户确认后原地切换为执行进度，取消或切换项目均不启动生成。
 */
export function useFinalPromptConfirmation(projectId: string | undefined) {
    const { message } = App.useApp();
    const translate = useTranslation();
    const pushAgentEvent = useComicDramaStore((state) => state.pushAgentEvent);
    const updateAgentEvent = useComicDramaStore((state) => state.updateAgentEvent);
    const removeAgentEvent = useComicDramaStore((state) => state.removeAgentEvent);
    const pendingEventIdRef = useRef<string | null>(null);

    useEffect(() => () => {
        if (pendingEventIdRef.current) {
            removeAgentEvent(pendingEventIdRef.current);
            pendingEventIdRef.current = null;
        }
    }, [projectId, removeAgentEvent]);

    return (shotCount: number, unitPrice: CreditAmount, onConfirm: () => Promise<void>) => {
        if (!projectId) return;
        if (pendingEventIdRef.current) {
            removeAgentEvent(pendingEventIdRef.current);
            pendingEventIdRef.current = null;
        }
        let started = false;
        const totalCredits = creditText(creditAmount(unitPrice).mul(shotCount).toFixed());
        const eventId = pushAgentEvent({
            kind: "approval",
            status: "pending",
            title: translate("comicDrama.finalPromptPricingConfirmationTitle"),
            description: translate("comicDrama.finalPromptPricingConfirmationContent", {
                value0: shotCount,
                value1: creditText(unitPrice),
                value2: totalCredits,
            }),
            confirmLabel: translate("comicDrama.confirmAndGenerate"),
            cancelLabel: translate("comicDrama.cancel"),
            onCancel: () => {
                if (pendingEventIdRef.current === eventId) pendingEventIdRef.current = null;
            },
            onConfirm: async () => {
                if (started) return;
                if (useComicDramaStore.getState().workspace?.projectId !== projectId) {
                    message.warning(translate("comicDrama.finalPromptProjectChanged"));
                    updateAgentEvent(eventId, { status: "dismissed" });
                    if (pendingEventIdRef.current === eventId) pendingEventIdRef.current = null;
                    return;
                }
                started = true;
                if (pendingEventIdRef.current === eventId) pendingEventIdRef.current = null;
                updateAgentEvent(eventId, {
                    status: "running",
                    title: "正在合成最终视频提示词",
                    description: `正在为 ${shotCount} 个镜头合成并采用最终提示词（预计 ${totalCredits} 积分）…`,
                });
                try {
                    await onConfirm();
                    updateAgentEvent(eventId, {
                        kind: "info",
                        status: "done",
                        title: `已完成 ${shotCount} 个镜头的最终提示词合成`,
                        description: "已自动采用为最新提示词版本，可直接发起视频生成。",
                        confirmLabel: undefined,
                        cancelLabel: undefined,
                    });
                } catch {
                    removeAgentEvent(eventId);
                }
            },
        });
        pendingEventIdRef.current = eventId;
    };
}
