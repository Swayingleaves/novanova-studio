"use client";

import { useCallback } from "react";
import { App } from "antd";

import { useRouter } from "@/shared/lib/team-navigation";
import { useComicDramaStore, type ComicDramaFieldHighlight } from "../stores/use-comic-drama-store";

export type ComicDramaMissingGuide = {
    title: string;
    reason: string;
    hint: string;
    buttonText: string;
    target: Omit<ComicDramaFieldHighlight, "nonce">;
};

/**
 * 将漫剧生成报错解析为可直达修改的目标位置；无法识别为表单缺项时返回 null。
 */
export function resolveComicDramaMissingGuide(
    errorOrMessage: unknown,
    options?: { shotId?: string },
): ComicDramaMissingGuide | null {
    const raw = typeof errorOrMessage === "string"
        ? errorOrMessage
        : errorOrMessage instanceof Error
            ? errorOrMessage.message
            : "";
    const text = raw.trim();
    if (!text) return null;

    if (/视觉风格|visualStyle|visual style/i.test(text)) {
        return {
            title: "缺少必填项：默认视觉风格",
            reason: text,
            hint: "请先在「生产设置」中填写默认视觉风格（或点选风格预设）并保存，再重新发起生成。",
            buttonText: "去填写视觉风格",
            target: { area: "settings", settingsTab: "settings", field: "visualStyle" },
        };
    }

    if (/画面比例|aspectRatio|aspect ratio/i.test(text)) {
        return {
            title: "缺少必填项：画面比例",
            reason: text,
            hint: "请先在「生产设置」中选择全局画面比例并保存。",
            buttonText: "去设置画面比例",
            target: { area: "settings", settingsTab: "settings", field: "aspectRatio" },
        };
    }

    if (/项目类型|projectType/i.test(text)) {
        return {
            title: "缺少必填项：项目类型",
            reason: text,
            hint: "请先在「生产设置」中选择项目类型并保存。",
            buttonText: "去选择项目类型",
            target: { area: "settings", settingsTab: "settings", field: "projectType" },
        };
    }

    if (/画幅方向|orientation/i.test(text)) {
        return {
            title: "缺少必填项：画幅方向",
            reason: text,
            hint: "请先在「生产设置」中选择画幅方向并保存。",
            buttonText: "去设置画幅方向",
            target: { area: "settings", settingsTab: "settings", field: "orientation" },
        };
    }

    if (/目标集数|targetEpisodeCount/i.test(text)) {
        return {
            title: "缺少必填项：目标集数",
            reason: text,
            hint: "请先在「生产设置」中填写目标集数并保存。",
            buttonText: "去填写目标集数",
            target: { area: "settings", settingsTab: "settings", field: "targetEpisodeCount" },
        };
    }

    if (/没有可用剧本正文|剧本文本不能为空|镜头缺少来源剧本正文|未找到可拆分的剧本范围|scriptContent/i.test(text)) {
        return {
            title: "当前分集缺少可用剧本正文",
            reason: text,
            hint: "请先前往共享剧本工作台为当前分集补充场次与正文内容，再回到漫剧工作台拆镜头或生成。",
            buttonText: "去补充剧本正文",
            target: { area: "script" },
        };
    }

    if (/尚无已采用的提示词|最终提示词|提示词不能为空|prompt.*required/i.test(text)) {
        return {
            title: "镜头尚无已采用的最终提示词",
            reason: text,
            hint: "生成视频前需要先为该镜头生成最终视频提示词，点击下方按钮前往右侧「镜头精调」点击「AI 合成」或手动填写。",
            buttonText: "去生成最终提示词",
            target: { area: "inspector", field: "finalPrompt", shotId: options?.shotId },
        };
    }

    if (/分镜描述不能为空|画面描述不能为空|visualDescription/i.test(text)) {
        return {
            title: "镜头缺少画面描述",
            reason: text,
            hint: "请先在右侧「镜头精调」中补充该镜头的画面构图与视觉描述。",
            buttonText: "去填写画面描述",
            target: { area: "inspector", field: "visualDescription", shotId: options?.shotId },
        };
    }

    if (/时长必须|durationSeconds/i.test(text)) {
        return {
            title: "镜头时长设置无效",
            reason: text,
            hint: "请在右侧「镜头精调」中调整该镜头的时长后重试。",
            buttonText: "去修改时长",
            target: { area: "inspector", field: "durationSeconds", shotId: options?.shotId },
        };
    }

    if (/所选资产图不存在|还没有可用图片|参考资产图|视觉资产/i.test(text)) {
        return {
            title: "缺少可用的视觉资产图",
            reason: text,
            hint: "请先前往「视觉资产库」检查并补齐对应的资产设定图。",
            buttonText: "去资产库补图",
            target: { area: "assets" },
        };
    }

    return null;
}

/**
 * 漫剧生成缺项提示与直达修改 Hook：
 * 识别出可定位的缺项错误时，在右侧 Nana助手对话流中插入带「去修改」按钮的内联确认卡片，
 * 点击后直接跳转并高亮对应输入框；非缺项错误保持原有的 toast 提示。
 */
export function useComicDramaErrorGuide() {
    const { message } = App.useApp();
    const router = useRouter();
    const navigateToFieldHighlight = useComicDramaStore((state) => state.navigateToFieldHighlight);
    const pushAgentEvent = useComicDramaStore((state) => state.pushAgentEvent);

    const navigateToGuide = useCallback((guide: ComicDramaMissingGuide) => {
        if (guide.target.area === "script") {
            const scriptProjectId = useComicDramaStore.getState().workspace?.scriptProjectId;
            if (scriptProjectId) {
                router.push(`/script/${encodeURIComponent(scriptProjectId)}`);
            } else {
                navigateToFieldHighlight({ area: "settings", settingsTab: "readiness" });
            }
            return;
        }
        navigateToFieldHighlight(guide.target);
    }, [navigateToFieldHighlight, router]);

    const showMissingGuideModal = useCallback((
        guide: ComicDramaMissingGuide,
        options?: { onBeforeNavigate?: () => void },
    ) => {
        // 如果当前是从某个前置弹层（如一键出集、生图/生视频弹窗）触发，先关闭该弹层让右侧 Nana助手卡片立即可见。
        options?.onBeforeNavigate?.();
        pushAgentEvent({
            kind: "missing",
            status: "pending",
            title: guide.title,
            description: guide.reason,
            details: [guide.hint],
            confirmLabel: guide.buttonText,
            cancelLabel: "稍后再说",
            missingTarget: guide.target,
            missingActionLabel: guide.buttonText,
            onConfirm: () => {
                navigateToGuide(guide);
            },
        });
    }, [navigateToGuide, pushAgentEvent]);

    const handleGenerationError = useCallback((
        errorOrMessage: unknown,
        options?: {
            fallbackMessage?: string;
            shotId?: string;
            toastKey?: string;
            onBeforeNavigate?: () => void;
        },
    ): boolean => {
        const guide = resolveComicDramaMissingGuide(errorOrMessage, { shotId: options?.shotId });
        if (guide) {
            if (options?.toastKey) message.destroy(options.toastKey);
            showMissingGuideModal(guide, { onBeforeNavigate: options?.onBeforeNavigate });
            return true;
        }
        const fallback = options?.fallbackMessage || "操作失败，请重试";
        const text = typeof errorOrMessage === "string"
            ? errorOrMessage || fallback
            : errorOrMessage instanceof Error && errorOrMessage.message
                ? errorOrMessage.message
                : fallback;
        if (options?.toastKey) {
            message.error({ content: text, key: options.toastKey });
        } else {
            message.error(text);
        }
        return false;
    }, [message, showMissingGuideModal]);

    return {
        navigateToGuide,
        showMissingGuideModal,
        handleGenerationError,
    };
}
