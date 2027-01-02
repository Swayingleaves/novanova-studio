"use client";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { nanoid } from "nanoid";
import { App, Alert, Button, Collapse, Input, InputNumber, Modal, Popover, Spin, Tag, Tooltip } from "antd";
import {
    ArrowUp,
    BookOpenText,
    Check,
    ChevronDown,
    ChevronUp,
    FileCheck2,
    MessageSquarePlus,
    PanelRightClose,
    SlidersHorizontal,
    Sparkles,
    Trash2,
    Wand2,
    X,
} from "lucide-react";

import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { modelCreditBalance } from "@/features/team/credit-balance";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useRouter } from "@/shared/lib/team-navigation";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { useModelConfigurationGuard } from "@/features/settings/hooks/use-model-configuration-guard";
import { modelOptionLabel, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { updateAgentSessionSkills, type AgentTimelineItem } from "@/services/api/canvas-agent";
import { AgentSkillChips, AgentSkillSelector, resolveSelectedSkillsByIds } from "@/features/skill-market/components/agent-skill-selector";
import { listSkills, type SkillOption } from "@/services/api/server-content";
import {
    applyScriptAiDraft,
    cancelScriptAgentChat,
    chatScriptAgentStream,
    detectScriptSourceChapters,
    discardScriptAiDraft,
    episodeBodiesStatus,
    generateScriptDraft,
    getScriptAgentHistory,
    getStoryBibleAnalysisStatus,
    listActiveWholeBookAdaptation,
    listEpisodeBodies,
    resetScriptAgentSession,
    appendScriptAgentMessage,
    startEpisodeBodies,
    startStoryBibleAnalysis,
    startWholeBookAdaptation,
    submitScriptQuestionAnswers,
    wholeBookAdaptationStatus,
} from "@/services/api/script";
import { AgentQuestionCard } from "@/shared/components/agent-question-card";
import { buildAnsweredAskUserTimelineItem } from "@/shared/lib/agent-question-echo";
import {
    mergeTimelineItems,
    partitionTimelineByAssistantMessage,
    stripTrailingTimeline,
    StudioAgentTimeline,
} from "@/shared/components/studio-agent-timeline";
import { useProjectAgentSSE } from "@/shared/hooks/use-project-agent-sse";
import { StreamingReplyBubble } from "@/features/generation/components/streaming-reply-bubble";
import { TokenUsageBadge } from "@/shared/components/token-usage-badge";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import {
    formatEstimatedCreditRange,
    formatTextBillingRate,
    formatTokenRange,
    resolveModelTextBillingConfiguration,
    type TokenUsageSummary,
} from "@/shared/lib/token-billing";
import {
    NanaApprovalCard,
    NanaChatBubble,
    NanaComposerShell,
    NanaHeaderStatus,
    NanaThinkingRow,
} from "@/shared/components/nana-agent-ui";
import { isScriptAiDraftStale } from "../lib/script-episode-editing";
import { SCRIPT_AI_ACTIONS } from "../lib/script-ai-actions";
import {
    extractMessageDraftIds,
    formatScriptDraftSummary,
    selectUnlinkedDraftPlacements,
} from "../lib/script-draft-chat";
import { findNovelJobCardInsertIndex, parseStoryBibleTimestampMs } from "../lib/story-bible-progress-placement";
import {
    EpisodeBodiesLiveProgressCard,
    StoryBibleLiveProgressCard,
    WholeBookLiveProgressCard,
} from "./novel-job-progress-cards";
import { ScriptDraftDiffView } from "./script-draft-diff-view";
import { useScriptStore } from "../stores/use-script-store";
import type {
    OutlineSection,
    PendingNovelAction,
    ScriptAgentActionRecommendation,
    ScriptAgentHistoryMessage,
    ScriptAgentProposedWrite,
    ScriptAiDraft,
    ScriptCharacter,
    ScriptLocation,
    ScriptOverview,
    ScriptProjectDetail,
    ScriptWorkspaceSection,
    StoryBibleJob,
    WorldItem,
    WorldSetting,
} from "../types";

/** 动作清单由 `script-ai-actions.ts` 统一维护，后台定价表用的是同一份。 */
const getActions = (translate = translateMessage) => SCRIPT_AI_ACTIONS.map((item) => ({
    value: item.value, label: translate(item.labelKey), sections: item.sections,
})) as Array<{ value: string; label: string; sections: string[] }>;

/** 内容生成类动作编码集合（其余均为正文优化类动作）。 */
/** 对话框审批卡片确认按钮的文案，点击后同样作为用户消息写入对话记录。 */
const NOVEL_CONFIRM_TEXT = {
    detectChapters: "确认并识别章节",
    storyBibleAnalysis: "确认并开始分析",
    wholeBookAdaptation: "确认并开始改编",
    episodeBodies: "确认并开始生成",
} as const;

const GENERATION_ACTION_SET = new Set(["storyDirections", "outline", "characters", "world", "episodePlan", "episodeDraft"]);

/** 各工作区板块的中文显示名，用于上下文胶囊。 */
const SECTION_LABELS: Record<string, string> = {
    overview: "故事概览",
    outline: "故事大纲",
    characters: "人物设定",
    world: "世界观与地点",
    episodes: "分集正文",
    source: "小说原文",
    storyBible: "世界知识库",
    adaptation: "小说拆解",
};

/** 小说各子板块底部的快捷对话指令芯片。 */
const NOVEL_QUICK_PROMPTS: Record<string, Array<{ label: string; prompt: string }>> = {
    source: [
        { label: "总结当前章节", prompt: "请读取并总结当前章节的核心剧情、关键出场人物与戏剧冲突" },
        { label: "AI 识别章节", prompt: "请帮我评估当前章节目录是否需要执行 AI 智能识别章节并重建结构" },
        { label: "检查章节边界", prompt: "请帮我检查当前原文章节结构，看看哪些章节标题或边界需要校对确认" },
    ],
    storyBible: [
        { label: "启动知识库分析", prompt: "请先免费估算世界知识库全书分析的批次数与费率，确认后为我启动分析" },
        { label: "梳理待审条目", prompt: "请帮我查看当前世界知识库中的待审核条目并归纳要点，看看哪些可以直接确认" },
        { label: "分析人物关系", prompt: "请结合知识库人物与关系条目，帮我梳理当前核心人物关系网与矛盾" },
    ],
    adaptation: [
        { label: "规划全书拆解", prompt: "请先查看当前已确认的故事事件与故事线，并报价评估如何启动全书小说拆解" },
        { label: "解读改编策略", prompt: "请查看并解读当前全书拆解的AI策略、故事阶段划分与建议分集数" },
        { label: "查看拆解进度", prompt: "请查看当前全书拆解及逐集正文生成任务的最新进度，告诉我下一步该做什么" },
    ],
};

/**
 * 小说改编流程产出的动作中文名。
 * 那些草稿同样会进入「待确认草稿」列表 —— 这里是草稿唯一的应用入口（改编面板只负责生成），
 * 所以必须保留中文名映射与随时查看入口。
 */
const getNovelAdaptationLabels = (translate = translateMessage): Record<string, string> => ({
    novelAdaptationoverview: translate("script.novelAdaptationStoryOverview"),
    novelAdaptationoutline: translate("script.novelAdaptationStoryOutline"),
    novelAdaptationcharacters: translate("script.novelAdaptationCharactersAndRelationships"),
    novelAdaptationworld: translate("script.novelAdaptationWorldAndLocations"),
    novelAdaptationepisodes: translate("script.novelAdaptationEpisodePlanning"),
    novelAdaptationepisode: translate("script.novelAdaptationEpisodeText"),
});

/** 草稿标题：优先用助手动作名，其次是小说改编动作名，最后退回目标类型；能定位到分集时补上集号。 */
function draftTitle(draft: ScriptAiDraft, episodes: Array<{ id: string; episodeNumber: number }>, translate = translateMessage) {
    const label = getActions(translate).find((item) => item.value === draft.actionType)?.label
        || getNovelAdaptationLabels(translate)[draft.actionType]
        || (draft.actionType.startsWith("novelAdaptation") ? translate("script.novelAdaptationDraft") : translate("script.aiDraft"));
    if (draft.targetType === "episode" && draft.targetId) {
        const episode = episodes.find((item) => item.id === draft.targetId);
        if (episode) return translate("script.countEpisodeCount", { value0: label, value1: episode.episodeNumber });
    }
    return label;
}

type CardAiTarget = { targetType: "episode" | "scene"; targetId: string; label: string };

type ParsedMessageMeta = {
    recommendations?: ScriptAgentActionRecommendation[];
    proposedWrites?: ScriptAgentProposedWrite[];
    draftId?: string;
    draftIds?: string[];
    actionType?: string;
    actionLabel?: string;
    targetLabel?: string;
    tokenUsage?: TokenUsageSummary;
    timeline?: AgentTimelineItem[];
    approvalCard?: ApprovalCardRecord & { outcome: "confirmed" | "cancelled" };
};

/** 已处理的审批卡片快照，随对话历史保存。 */
type ApprovalCardRecord = { title: string; tag?: string; badge?: string; description?: string; warning?: string };

/** 对话框内联待确认操作（替代所有确认弹窗，统一在对话流中完成确认）。 */
type PendingChatConfirmation =
    | {
          kind: "generateDraft";
          actionType: string;
          actionLabel: string;
          actionInstruction: string;
          target: { targetType: string; targetId?: string; label: string };
          model: string;
          billingRate: string;
          durationSeconds?: number;
          clearComposerAfterStart?: boolean;
      }
    | {
          kind: "overwriteWrite";
          write: ScriptAgentProposedWrite;
          conflicts: string[];
      };

/** 故事概览字段中文名，用于写入提案预览与覆盖冲突提示。 */
const OVERVIEW_FIELD_LABELS: Record<string, string> = {
    title: "项目名称",
    genre: "题材",
    logline: "一句话创意",
    synopsis: "故事梗概",
    targetEpisodeCount: "目标集数",
    targetDurationSeconds: "目标总时长(秒)",
    narrativeStyle: "叙事风格",
    theme: "故事主题",
    mainPlot: "主线剧情",
    mainConflict: "主要冲突",
    endingDirection: "结局方向",
};

/** 检测写入提案的内容是否已经与当前剧本完全一致（防止刷新页面后再次误判为“覆盖已有内容”）。 */
function isProposedWriteAlreadyApplied(write: ScriptAgentProposedWrite, project: ScriptProjectDetail): boolean {
    const payload = write.payload || {};
    if (write.targetSection === "overview") {
        const patch = (payload.overview || {}) as Record<string, unknown>;
        const entries = Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== "");
        if (!entries.length) return false;
        return entries.every(([key, val]) => {
            const curVal = project.overview[key as keyof ScriptOverview];
            if (typeof val === "number") return curVal === val;
            return String(curVal ?? "").trim() === String(val).trim();
        });
    }
    if (write.targetSection === "outline") {
        const incoming = Array.isArray(payload.outlineSections) ? (payload.outlineSections as Array<Record<string, unknown>>) : [];
        if (!incoming.length || project.outlineSections.length !== incoming.length) return false;
        return incoming.every((sec, index) => {
            const cur = project.outlineSections[index];
            return Boolean(cur)
                && cur.title.trim() === String(sec.title || "").trim()
                && (cur.content || "").trim() === String(sec.content || "").trim();
        });
    }
    if (write.targetSection === "characters") {
        const incoming = Array.isArray(payload.characters) ? (payload.characters as Array<Record<string, unknown>>) : [];
        if (!incoming.length) return false;
        return incoming.every((raw) => {
            const name = String(raw.name || "").trim();
            const cur = project.characters.find((c) => c.name.trim() === name);
            if (!cur) return false;
            return (!raw.identity || cur.identity.trim() === String(raw.identity).trim())
                && (!raw.personality || cur.personality.trim() === String(raw.personality).trim())
                && (!raw.goal || cur.goal.trim() === String(raw.goal).trim());
        });
    }
    if (write.targetSection === "world") {
        const setting = (payload.worldSetting || {}) as Record<string, unknown>;
        for (const [key, val] of Object.entries(setting)) {
            if (typeof val === "string" && val.trim()) {
                const curVal = project.worldSetting?.[key as keyof WorldSetting];
                if (String(curVal ?? "").trim() !== val.trim()) return false;
            }
        }
        const incomingItems = Array.isArray(payload.worldItems) ? (payload.worldItems as Array<Record<string, unknown>>) : [];
        for (const raw of incomingItems) {
            const cur = project.worldItems.find((w) => w.name.trim() === String(raw.name || "").trim());
            if (!cur || (raw.description && cur.description.trim() !== String(raw.description).trim())) return false;
        }
        const incomingLocs = Array.isArray(payload.locations) ? (payload.locations as Array<Record<string, unknown>>) : [];
        for (const raw of incomingLocs) {
            const cur = project.locations.find((l) => l.name.trim() === String(raw.name || "").trim());
            if (!cur) return false;
        }
        return Object.keys(setting).length > 0 || incomingItems.length > 0 || incomingLocs.length > 0;
    }
    return false;
}

/** 将推荐动作映射到所属板块，用于过滤与本轮写入提案重复的推荐卡片。 */
function recommendationSection(actionType: string): string {
    return actionType === "storyDirections" ? "overview" : actionType;
}

/** 判断推荐的整块生成动作是否已在当前剧本中完成（已应用草稿或已有完整内容）。 */
function isRecommendationAlreadyCompleted(
    rec: ScriptAgentActionRecommendation,
    project: ScriptProjectDetail,
    drafts: ScriptAiDraft[],
): boolean {
    if (drafts.some((d) => d.status === "applied" && d.actionType === rec.actionType && (!rec.targetId || d.targetId === rec.targetId))) {
        return true;
    }
    switch (rec.actionType) {
        case "outline":
            return project.outlineSections.length > 0 && project.outlineSections.every((s) => Boolean(s.content?.trim()));
        case "characters":
            return project.characters.length > 0;
        case "world":
            return Boolean(
                project.worldSetting?.era?.trim()
                || project.worldSetting?.region?.trim()
                || project.worldSetting?.socialBackground?.trim()
                || project.worldSetting?.overallTone?.trim()
                || project.worldItems.length > 0
                || project.locations.length > 0,
            );
        case "episodePlan":
            return project.episodes.length > 0;
        case "episodeDraft": {
            const ep = rec.targetId ? project.episodes.find((item) => item.id === rec.targetId) : undefined;
            return Boolean(ep && ep.completionStatus !== "planning");
        }
        default:
            return false;
    }
}

function readAppliedWriteIds(projectId: string): string[] {
    if (typeof window === "undefined" || !projectId) return [];
    try {
        const raw = window.localStorage.getItem(`novanova:script-applied-writes:${projectId}`);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
        return [];
    }
}

function persistAppliedWriteIds(projectId: string, ids: string[]) {
    if (typeof window === "undefined" || !projectId) return;
    try {
        window.localStorage.setItem(`novanova:script-applied-writes:${projectId}`, JSON.stringify(ids.slice(-50)));
    } catch {
        // 忽略存储异常
    }
}

/** 实时检测待确认写入提案是否会覆盖当前剧本中已有内容。 */
function detectProposedWriteConflicts(write: ScriptAgentProposedWrite, project: ScriptProjectDetail): string[] {
    const conflicts: string[] = [];
    const payload = write.payload || {};
    if (write.targetSection === "overview") {
        const patch = (payload.overview || {}) as Record<string, unknown>;
        const cur = project.overview;
        for (const [key, val] of Object.entries(patch)) {
            if (val === undefined || val === null || val === "") continue;
            if (key === "targetEpisodeCount" && typeof val === "number") {
                if (cur.targetEpisodeCount > 1 && cur.targetEpisodeCount !== val) conflicts.push(OVERVIEW_FIELD_LABELS[key]);
                continue;
            }
            if (key === "targetDurationSeconds" && typeof val === "number") {
                if (cur.targetDurationSeconds > 0 && cur.targetDurationSeconds !== val) conflicts.push(OVERVIEW_FIELD_LABELS[key]);
                continue;
            }
            const curVal = cur[key as keyof ScriptOverview];
            if (typeof curVal === "string" && curVal.trim() && curVal.trim() !== String(val).trim()) {
                conflicts.push(OVERVIEW_FIELD_LABELS[key] || key);
            }
        }
    } else if (write.targetSection === "outline") {
        for (const sec of project.outlineSections || []) {
            if (sec.content?.trim()) conflicts.push(sec.title || "大纲结构段");
        }
    } else if (write.targetSection === "characters") {
        const incoming = Array.isArray(payload.characters) ? (payload.characters as Array<Record<string, unknown>>) : [];
        const existingNames = new Set((project.characters || []).map((c) => c.name.trim()).filter(Boolean));
        for (const ch of incoming) {
            const name = String(ch.name || "").trim();
            if (name && existingNames.has(name)) conflicts.push(`人物：${name}`);
        }
    } else if (write.targetSection === "world") {
        const setting = (payload.worldSetting || {}) as Record<string, unknown>;
        const settingLabels: Record<string, string> = { era: "时代背景", region: "地域空间", socialBackground: "社会背景", overallTone: "整体基调" };
        for (const [key, val] of Object.entries(setting)) {
            const curVal = project.worldSetting?.[key as keyof WorldSetting];
            if (typeof val === "string" && val.trim() && typeof curVal === "string" && curVal.trim() && curVal.trim() !== val.trim()) {
                conflicts.push(settingLabels[key] || key);
            }
        }
        const existingItems = new Set((project.worldItems || []).map((w) => w.name.trim()).filter(Boolean));
        for (const item of (Array.isArray(payload.worldItems) ? payload.worldItems : []) as Array<Record<string, unknown>>) {
            const name = String(item.name || "").trim();
            if (name && existingItems.has(name)) conflicts.push(`世界观条目：${name}`);
        }
        const existingLocs = new Set((project.locations || []).map((l) => l.name.trim()).filter(Boolean));
        for (const loc of (Array.isArray(payload.locations) ? payload.locations : []) as Array<Record<string, unknown>>) {
            const name = String(loc.name || "").trim();
            if (name && existingLocs.has(name)) conflicts.push(`场景地点：${name}`);
        }
    }
    return conflicts;
}

/** 将待确认写入提案整理为人类易读的字段预览行。 */
function formatProposedWritePreviewLines(write: ScriptAgentProposedWrite): string[] {
    const lines: string[] = [];
    const payload = write.payload || {};
    if (write.targetSection === "overview" && payload.overview && typeof payload.overview === "object") {
        for (const [key, val] of Object.entries(payload.overview as Record<string, unknown>)) {
            if (val === undefined || val === null || val === "") continue;
            const text = String(val).trim();
            lines.push(`${OVERVIEW_FIELD_LABELS[key] || key}：${text.length > 64 ? `${text.slice(0, 64)}…` : text}`);
        }
    } else if (write.targetSection === "outline" && Array.isArray(payload.outlineSections)) {
        for (const item of (payload.outlineSections as Array<Record<string, unknown>>).slice(0, 6)) {
            lines.push(`大纲段：${String(item.title || "未命名")}`);
        }
    } else if (write.targetSection === "characters" && Array.isArray(payload.characters)) {
        for (const item of (payload.characters as Array<Record<string, unknown>>).slice(0, 6)) {
            const role = item.roleType ? `（${String(item.roleType)}）` : "";
            lines.push(`人物：${String(item.name || "未命名")}${role}`);
        }
    } else if (write.targetSection === "world") {
        if (payload.worldSetting && typeof payload.worldSetting === "object") {
            const ws = payload.worldSetting as Record<string, unknown>;
            if (ws.era) lines.push(`时代：${String(ws.era)}`);
            if (ws.overallTone) lines.push(`基调：${String(ws.overallTone).slice(0, 60)}`);
        }
        if (Array.isArray(payload.worldItems) && payload.worldItems.length) {
            lines.push(`世界观条目：${(payload.worldItems as Array<Record<string, unknown>>).map((i) => String(i.name || "")).filter(Boolean).join("、")}`);
        }
        if (Array.isArray(payload.locations) && payload.locations.length) {
            lines.push(`场景地点：${(payload.locations as Array<Record<string, unknown>>).map((l) => String(l.name || "")).filter(Boolean).join("、")}`);
        }
    }
    return lines;
}

function parseMessageMeta(raw?: string | null): ParsedMessageMeta {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as ParsedMessageMeta;
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

/** 剧本工作台右侧 Nana助手对话面板（与画布 Nana助手保持一致的视觉、任务卡片与弹簧对话动效，完整保留全部 20 项动作与审核草稿流程）。 */
export function ScriptAiPanel({
    section,
    selectedEpisodeId,
    cardTarget,
    onCollapse,
}: {
    section: ScriptWorkspaceSection;
    selectedEpisodeId: string;
    cardTarget?: CardAiTarget;
    onCollapse?: () => void;
}) {
    const translate = useTranslation();
    const assistantName = translate("script.aiScriptAssistant");
    const { message } = App.useApp();
    const router = useRouter();
    useTeamStore((state) => state.wallets);
    useUserStore((state) => state.user?.creditBalance);
    const config = useEffectiveConfig();
    const ensureModelConfiguration = useModelConfigurationGuard();
    const project = useScriptStore((state) => state.project);
    const drafts = useScriptStore((state) => state.drafts);
    const aiTarget = useScriptStore((state) => state.aiTarget);
    const saveStatus = useScriptStore((state) => state.saveStatus);
    const pendingNovelAction = useScriptStore((state) => state.pendingNovelAction);
    const setPendingNovelAction = useScriptStore((state) => state.setPendingNovelAction);
    const storyBibleJob = useScriptStore((state) => state.storyBibleJob);
    const setStoryBibleJob = useScriptStore((state) => state.setStoryBibleJob);
    const wholeBookJob = useScriptStore((state) => state.wholeBookJob);
    const setWholeBookJob = useScriptStore((state) => state.setWholeBookJob);
    const episodeBodiesJob = useScriptStore((state) => state.episodeBodiesJob);
    const setEpisodeBodiesJob = useScriptStore((state) => state.setEpisodeBodiesJob);
    const episodeBodiesJobs = useScriptStore((state) => state.episodeBodiesJobs);
    const setEpisodeBodiesJobs = useScriptStore((state) => state.setEpisodeBodiesJobs);
    const storyBibleRefreshKey = useScriptStore((state) => state.novelRefreshKeys.storyBible);
    const adaptationRefreshKey = useScriptStore((state) => state.novelRefreshKeys.adaptation);
    const setAssistantModel = useScriptStore((state) => state.setAssistantModel);
    const replaceDrafts = useScriptStore((state) => state.replaceDrafts);
    const reloadProject = useScriptStore((state) => state.reloadProject);
    const bumpNovelRefresh = useScriptStore((state) => state.bumpNovelRefresh);
    const updateOverview = useScriptStore((state) => state.updateOverview);
    const updateOutline = useScriptStore((state) => state.updateOutline);
    const updateCharacters = useScriptStore((state) => state.updateCharacters);
    const updateWorld = useScriptStore((state) => state.updateWorld);
    const saveAll = useScriptStore((state) => state.saveAll);

    const [model, setModel] = useState("");
    const [applyingWriteId, setApplyingWriteId] = useState("");
    const [appliedWriteIds, setAppliedWriteIds] = useState<string[]>([]);
    const [pendingConfirmation, setPendingConfirmation] = useState<PendingChatConfirmation | null>(null);
    const [showDraftsTray, setShowDraftsTray] = useState(false);
    const [actionsPopoverOpen, setActionsPopoverOpen] = useState(false);

    // 选中的快捷动作模式：空字符串表示自由对话模式，有值表示处于对应草稿动作执行模式。
    const [selectedAction, setSelectedAction] = useState<string>(() => (
        cardTarget?.targetType === "scene" ? "polish"
            : cardTarget?.targetType === "episode" ? "episodeDraft"
                : ""
    ));
    const [inputText, setInputText] = useState("");
    const [episodeDurationSeconds, setEpisodeDurationSeconds] = useState<number>(180);

    const [messages, setMessages] = useState<ScriptAgentHistoryMessage[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [sendingChat, setSendingChat] = useState(false);
    const [runningDraft, setRunningDraft] = useState(false);
    const [runningNovelAction, setRunningNovelAction] = useState(false);
    const [refreshingStoryBibleJob, setRefreshingStoryBibleJob] = useState(false);
    const [refreshingWholeBookJob, setRefreshingWholeBookJob] = useState(false);
    const [refreshingEpisodeBodiesJob, setRefreshingEpisodeBodiesJob] = useState(false);
    const [runningActionLabel, setRunningActionLabel] = useState("");
    const [animatingMsgId, setAnimatingMsgId] = useState<string | null>(null);
    const [discardingId, setDiscardingId] = useState("");
    const [applyingDraftId, setApplyingDraftId] = useState("");
    const [resolvedUnlinkedDraftIds, setResolvedUnlinkedDraftIds] = useState<string[]>([]);
    const [syncingDraftIds, setSyncingDraftIds] = useState<string[]>([]);
    const [activeTurnDraftIds, setActiveTurnDraftIds] = useState<string[]>([]);

    const [preview, setPreview] = useState<ScriptAiDraft | null>(null);
    const [draftJson, setDraftJson] = useState("");
    const [sessionId, setSessionId] = useState("");
    const [skillOptions, setSkillOptions] = useState<SkillOption[]>([]);
    const [skillLoading, setSkillLoading] = useState(false);
    const [persistedSkillIds, setPersistedSkillIds] = useState<number[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<SkillOption[]>([]);
    const [historyTimeline, setHistoryTimeline] = useState<AgentTimelineItem[]>([]);
    const [submittingQuestion, setSubmittingQuestion] = useState(false);

    const projectId = project?.id;
    const projectDirtyRef = useRef(false);
    const turnDraftIdsRef = useRef<string[]>([]);
    const preTurnDraftIdsRef = useRef<Set<string> | null>(null);
    const recordTurnDraftIds = useCallback((ids: ReadonlyArray<string>) => {
        let changed = false;
        for (const raw of ids) {
            const id = typeof raw === "string" ? raw.trim() : "";
            if (id && !turnDraftIdsRef.current.includes(id)) {
                turnDraftIdsRef.current.push(id);
                changed = true;
            }
        }
        if (changed) {
            setActiveTurnDraftIds([...turnDraftIdsRef.current]);
        }
    }, []);
    const clearTurnDraftTracking = useCallback(() => {
        turnDraftIdsRef.current = [];
        preTurnDraftIdsRef.current = null;
        setActiveTurnDraftIds((prev) => (prev.length ? [] : prev));
    }, []);
    const isActiveTurnAttachedRef = useRef(false);
    const syncingHistoryRef = useRef(false);
    const streamingRunningRef = useRef(false);
    const sessionIdRef = useRef("");
    const syncSessionHistoryRef = useRef<(targetProjectId: string, initialLoad: boolean) => Promise<void>>(async () => undefined);
    const pushRecordRef = useRef<(role: "user" | "assistant", text: string, metaObject?: Record<string, unknown>) => void>(() => undefined);
    const trailingHistoryTimelineRef = useRef<AgentTimelineItem[]>([]);
    const resumingHistoryTurnRef = useRef(false);
    const {
        isRunning: streamingRunning,
        streamingText,
        liveTimeline,
        pendingQuestion,
        setPendingQuestion,
        bindSession,
        attachActiveTurn,
        getOpenSeq,
        runTurn,
        resumeQuestion,
        cancelTurn,
    } = useProjectAgentSSE({
        onConnected: () => {
            const activePid = useScriptStore.getState().project?.id;
            if (activePid && (streamingRunningRef.current || isActiveTurnAttachedRef.current || sessionIdRef.current)) {
                void syncSessionHistoryRef.current(activePid, false);
            }
        },
        onToolResult: (_callId, ok, _msg, data) => {
            if (ok && data?.sourceChanged) bumpNovelRefresh("source");
            if (ok && data?.storyBibleChanged) bumpNovelRefresh("storyBible");
            if (ok && data?.adaptationChanged) bumpNovelRefresh("adaptation");
            const generatedDraftId = ok && data?.draftGenerated && typeof data.draftId === "string" ? data.draftId.trim() : "";
            if (generatedDraftId) {
                recordTurnDraftIds([generatedDraftId]);
                setSyncingDraftIds((prev) => (prev.includes(generatedDraftId) ? prev : [...prev, generatedDraftId]));
            }
            if (ok && (data?.workspaceChanged || data?.draftGenerated)) {
                projectDirtyRef.current = true;
                void reloadProject().finally(() => {
                    if (generatedDraftId) {
                        setSyncingDraftIds((prev) => prev.filter((id) => id !== generatedDraftId));
                    }
                });
            }
            const charged = data?.chargedCredits !== undefined ? String(data.chargedCredits) : "";
            if (ok && charged && creditAmount(charged).greaterThan(0)) {
                void refreshCreditWallets().catch(() => undefined);
                message.info(data?.draftGenerated ? `本次草稿生成已消耗 ${charged} 积分` : `本次操作已消耗 ${charged} 积分`);
            }
        },
        onTaskComplete: ({ messageId, text, tokenUsage, timeline }) => {
            isActiveTurnAttachedRef.current = false;
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            const turnDraftIds = [...turnDraftIdsRef.current];
            clearTurnDraftTracking();
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline((prev) => stripTrailingTimeline(prev));
            const assistantId = messageId || `local_a_${Date.now()}`;
            setAnimatingMsgId(assistantId);
            setMessages((prev) => [
                ...prev,
                {
                    id: assistantId,
                    role: "assistant",
                    text: text || "已完成处理。",
                    meta: JSON.stringify({
                        kind: "scriptAgent",
                        tokenUsage: tokenUsage ?? undefined,
                        timeline: mergedTimeline,
                        ...(turnDraftIds.length ? { draftIds: turnDraftIds } : {}),
                    }),
                    createdAt: new Date().toISOString(),
                },
            ]);
            if (tokenUsage && creditAmount(tokenUsage.consumedCredits || 0).greaterThan(0)) {
                void refreshCreditWallets().catch(() => undefined);
            }
            if (projectDirtyRef.current) {
                projectDirtyRef.current = false;
                void reloadProject();
            }
        },
        onCanceled: (stoppedMsg, timeline) => {
            isActiveTurnAttachedRef.current = false;
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            const turnDraftIds = [...turnDraftIdsRef.current];
            clearTurnDraftTracking();
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline((prev) => stripTrailingTimeline(prev));
            pushRecordRef.current("assistant", stoppedMsg || "已停止生成。", {
                kind: "scriptAgent",
                timeline: mergedTimeline,
                ...(turnDraftIds.length ? { draftIds: turnDraftIds } : {}),
            });
        },
        onError: (err, timeline) => {
            isActiveTurnAttachedRef.current = false;
            clearTurnDraftTracking();
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            const preservedQuestions = mergedTimeline.filter((item) => item.kind === "ask-user" && item.status !== "waiting_user");
            resumingHistoryTurnRef.current = false;
            if (preservedQuestions.length > 0) {
                setHistoryTimeline((prev) => mergeTimelineItems(prev, preservedQuestions));
            }
            const errorText = err || `${assistantName}执行失败`;
            pushRecordRef.current("assistant", `执行失败：${errorText}`, { kind: "scriptAgent" });
            message.error(errorText);
        },
    });
    streamingRunningRef.current = streamingRunning;
    sessionIdRef.current = sessionId;
    const historyTimelineGroups = useMemo(
        () => partitionTimelineByAssistantMessage(historyTimeline),
        [historyTimeline],
    );
    trailingHistoryTimelineRef.current = historyTimelineGroups.trailing;

    const refreshSkills = useCallback(async () => {
        setSkillLoading(true);
        try {
            const result = await listSkills("general");
            setSkillOptions(result.skills || []);
        } catch {
            // 保留已有列表
        } finally {
            setSkillLoading(false);
        }
    }, []);

    useEffect(() => {
        void refreshSkills();
    }, [refreshSkills]);

    useEffect(() => {
        if (!persistedSkillIds.length || !skillOptions.length) return;
        setSelectedSkills(resolveSelectedSkillsByIds(persistedSkillIds, skillOptions));
        setPersistedSkillIds([]);
    }, [persistedSkillIds, skillOptions]);

    const scrollRef = useRef<HTMLDivElement>(null);
    const requestGeneration = useRef(0);
    const discardGeneration = useRef(0);

    const cardTargetType = cardTarget?.targetType;
    const cardTargetId = cardTarget?.targetId;
    const aiTargetType = aiTarget?.targetType;
    const aiTargetId = aiTarget?.targetId;

    const allActions = useMemo(() => getActions(translate), [translate.locale]);

    /** 当前上下文可用的全部动作（保持与原先动作下拉一致的过滤语义）。 */
    const options = useMemo(
        () => allActions.filter((item) => item.sections.includes(section)
            && (!cardTargetType || (cardTargetType === "episode"
                ? item.value === "episodeDraft"
                : !["episodePlan", "episodeDraft"].includes(item.value)))),
        [allActions, cardTargetType, section],
    );

    const generationOptions = useMemo(() => options.filter((item) => GENERATION_ACTION_SET.has(item.value)), [options]);
    const optimizationOptions = useMemo(() => options.filter((item) => !GENERATION_ACTION_SET.has(item.value)), [options]);

    /** 输入框底部直接露出的高频快捷芯片（其余全部收纳在「全部动作」弹层里）。 */
    const quickActionOptions = useMemo(() => {
        if (options.length <= 3) return options;
        const optimizing = cardTargetType === "scene" || (!cardTargetType && aiTargetType === "scene");
        const preferredKeys = optimizing
            ? ["polish", "dialogue", "conflict"]
            : ["episodeDraft", "episodePlan", "polish"];
        const picked = preferredKeys
            .map((key) => options.find((item) => item.value === key))
            .filter((item): item is { value: string; label: string; sections: string[] } => Boolean(item));
        return picked.length ? picked : options.slice(0, 3);
    }, [aiTargetType, cardTargetType, options]);

    const textBillingRate = useMemo(
        () => formatTextBillingRate(resolveModelTextBillingConfiguration(config.modelCosts, model)),
        [config.modelCosts, model],
    );
    const selectedActionLabel = allActions.find((item) => item.value === selectedAction)?.label || "";

    const directionCandidates = useMemo(() => preview?.actionType === "storyDirections" && Array.isArray(preview.draftData.candidates)
        ? preview.draftData.candidates as Array<Record<string, unknown>> : [], [preview]);

    /** 解析当前可编辑 JSON 供双栏差异视图实时联动；JSON 暂不合法时回退原始草稿。 */
    const livePreviewDraftData = useMemo(() => {
        if (!preview) return null;
        if (!draftJson) return preview.draftData;
        try {
            const parsed = JSON.parse(draftJson) as unknown;
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : preview.draftData;
        } catch {
            return preview.draftData;
        }
    }, [draftJson, preview]);

    const selectedDirectionIndex = useMemo(() => {
        if (!draftJson || preview?.actionType !== "storyDirections") return 0;
        try {
            const parsed = JSON.parse(draftJson) as { selectedIndex?: unknown };
            return typeof parsed.selectedIndex === "number" ? parsed.selectedIndex : 0;
        } catch {
            return 0;
        }
    }, [draftJson, preview?.actionType]);

    const visibleDrafts = useMemo(
        () => drafts.filter((draft) => draft.status === "pending" && (!cardTarget || (draft.targetType === cardTarget.targetType && draft.targetId === cardTarget.targetId))),
        [cardTarget, drafts],
    );

    const syncSessionHistory = useCallback(async (targetProjectId: string, initialLoad: boolean) => {
        if (!initialLoad && syncingHistoryRef.current) return;
        syncingHistoryRef.current = true;
        const openSeqBefore = getOpenSeq();
        try {
            const res = await getScriptAgentHistory(targetProjectId);
            if (useScriptStore.getState().project?.id !== targetProjectId) return;
            const sid = res.sessionId || "";
            setSessionId(sid);
            sessionIdRef.current = sid;
            const nextMessages = res.messages || [];
            const nextTimeline = res.timeline || [];
            setMessages(nextMessages);
            setHistoryTimeline(nextTimeline);
            if (initialLoad) {
                setPersistedSkillIds(res.skillIds || []);
                if (!(res.skillIds || []).length) setSelectedSkills([]);
            }
            if (res.activeTurn?.requestId) {
                recordTurnDraftIds(res.activeTurn.draftIds || []);
                if (partitionTimelineByAssistantMessage(nextTimeline).trailing.length > 0) {
                    resumingHistoryTurnRef.current = true;
                }
                isActiveTurnAttachedRef.current = true;
                attachActiveTurn({
                    sessionId: sid,
                    requestId: res.activeTurn.requestId,
                    timeline: res.activeTurn.liveTimeline || [],
                    streamingText: res.activeTurn.streamingText || "",
                });
                if (initialLoad && getOpenSeq() !== openSeqBefore) {
                    syncingHistoryRef.current = false;
                    void syncSessionHistoryRef.current(targetProjectId, false);
                }
                return;
            }
            const wasAttached = isActiveTurnAttachedRef.current || streamingRunningRef.current;
            isActiveTurnAttachedRef.current = false;
            if (initialLoad || wasAttached) {
                bindSession(sid);
                const hasSuspendedQuestion = Boolean(res.suspendedQuestion?.questions?.length);
                setPendingQuestion(hasSuspendedQuestion ? res.suspendedQuestion! : null);
                if (!hasSuspendedQuestion) {
                    clearTurnDraftTracking();
                }
            }
            if (!initialLoad && wasAttached) {
                void reloadProject();
            }
        } finally {
            syncingHistoryRef.current = false;
        }
    }, [attachActiveTurn, bindSession, clearTurnDraftTracking, getOpenSeq, recordTurnDraftIds, reloadProject, setPendingQuestion]);
    syncSessionHistoryRef.current = syncSessionHistory;

    useEffect(() => { if (!model && config.textModel) setModel(config.textModel); }, [config.textModel, model]);
    useEffect(() => { if (model) setAssistantModel(model); }, [model, setAssistantModel]);

    useEffect(() => {
        if (!projectId) return;
        let cancelled = false;
        setLoadingHistory(true);
        setAnimatingMsgId(null);
        bindSession("");
        syncSessionHistory(projectId, true)
            .catch(() => {
                if (!cancelled) {
                    isActiveTurnAttachedRef.current = false;
                    setSessionId("");
                    sessionIdRef.current = "";
                    bindSession("");
                    setMessages([]);
                    setHistoryTimeline([]);
                    setSelectedSkills([]);
                }
            })
            .finally(() => { if (!cancelled) setLoadingHistory(false); });
        return () => { cancelled = true; };
    }, [projectId, bindSession, syncSessionHistory]);

    useEffect(() => {
        if (cardTargetType === "scene") {
            setSelectedAction("polish");
            return;
        }
        if (cardTargetType === "episode") {
            setSelectedAction("episodeDraft");
            return;
        }
        setSelectedAction((prev) => (prev && options.some((item) => item.value === prev) ? prev : ""));
    }, [cardTargetId, cardTargetType, options]);

    useEffect(() => { if (preview) setDraftJson(JSON.stringify(preview.draftData, null, 2)); }, [preview]);

    // 分集卡片「AI」按钮发起的动作请求：在助手内预选对应动作，后续确认与生成都在对话流中完成。
    const aiActionRequest = useScriptStore((state) => state.aiActionRequest);
    const clearAiActionRequest = useScriptStore((state) => state.clearAiActionRequest);
    const executeActionRef = useRef<(params: Parameters<typeof executeAction>[0]) => void>(() => undefined);
    useEffect(() => {
        if (!aiActionRequest) return;
        const { action, target } = aiActionRequest;
        clearAiActionRequest();
        // 直接在对话流里弹出「待确认执行」卡片，用户确认后才生成。
        executeActionRef.current({
            actionType: action,
            actionInstruction: "",
            overrideTarget: { targetType: target.targetType, targetId: target.targetId, targetLabel: target.label },
        });
    }, [aiActionRequest, clearAiActionRequest]);

    useEffect(() => {
        if (!project) return;
        const activeEpisodeId = cardTargetType === "episode" ? cardTargetId
            : aiTargetType === "episode" ? aiTargetId : selectedEpisodeId;
        const matchedEpisode = project.episodes.find((item) => item.id === activeEpisodeId);
        if (matchedEpisode && matchedEpisode.targetDurationSeconds > 0) {
            setEpisodeDurationSeconds(Math.min(600, Math.max(30, matchedEpisode.targetDurationSeconds)));
            return;
        }
        const count = Math.max(1, project.overview.targetEpisodeCount);
        const totalSeconds = project.overview.targetDurationSeconds;
        const derived = totalSeconds > 0
            ? (count > 1 && totalSeconds >= count * 30 ? Math.round(totalSeconds / count) : totalSeconds)
            : 180;
        setEpisodeDurationSeconds(Math.min(600, Math.max(30, derived)));
    }, [aiTargetId, aiTargetType, cardTargetId, cardTargetType, project, selectedEpisodeId]);

    useEffect(() => {
        requestGeneration.current += 1;
        discardGeneration.current += 1;
        setPreview(null);
        setDraftJson("");
        setInputText("");
        setRunningDraft(false);
        setRunningActionLabel("");
        setSendingChat(false);
        setDiscardingId("");
        setApplyingDraftId("");
        setResolvedUnlinkedDraftIds([]);
        setSyncingDraftIds([]);
        clearTurnDraftTracking();
        isActiveTurnAttachedRef.current = false;
        syncingHistoryRef.current = false;
        resumingHistoryTurnRef.current = false;
        sessionIdRef.current = "";
        setPendingConfirmation(null);
        setAppliedWriteIds(projectId ? readAppliedWriteIds(projectId) : []);
    }, [clearTurnDraftTracking, projectId]);

    const scrollToBottom = useCallback(() => {
        const container = scrollRef.current;
        if (container) container.scrollTop = container.scrollHeight;
    }, []);

    useEffect(() => {
        scrollToBottom();
    }, [messages, sendingChat, streamingRunning, streamingText, liveTimeline, pendingQuestion, runningDraft, runningNovelAction, pendingConfirmation, pendingNovelAction, visibleDrafts.length, storyBibleJob?.processedUnits, storyBibleJob?.status, wholeBookJob?.processedUnits, wholeBookJob?.status, episodeBodiesJob?.processedEpisodes, episodeBodiesJob?.status, episodeBodiesJobs.length, scrollToBottom]);

    const hasSource = Boolean(project?.sourceType);
    const refreshStoryBibleJob = useCallback(async () => {
        if (!projectId || !hasSource) return;
        try {
            const next = await getStoryBibleAnalysisStatus(projectId);
            if (useScriptStore.getState().project?.id === projectId) {
                setStoryBibleJob(next || null);
            }
        } catch {
            // 忽略瞬时轮询失败，等待下一次刷新
        }
    }, [hasSource, projectId, setStoryBibleJob]);

    const refreshWholeBookJob = useCallback(async () => {
        if (!projectId || !hasSource) return;
        try {
            const jobs = await listActiveWholeBookAdaptation(projectId);
            if (useScriptStore.getState().project?.id === projectId) {
                setWholeBookJob(jobs[0] || null);
            }
        } catch {
            // 忽略瞬时轮询失败，等待下一次刷新
        }
    }, [hasSource, projectId, setWholeBookJob]);

    const refreshEpisodeBodiesJob = useCallback(async () => {
        if (!projectId || !hasSource) return;
        try {
            const next = await listEpisodeBodies(projectId);
            if (useScriptStore.getState().project?.id === projectId) {
                setEpisodeBodiesJobs(next || []);
            }
        } catch {
            // 忽略瞬时轮询失败，等待下一次刷新
        }
    }, [hasSource, projectId, setEpisodeBodiesJobs]);

    useEffect(() => {
        if (!projectId || !hasSource) return;
        void refreshStoryBibleJob();
    }, [hasSource, projectId, refreshStoryBibleJob, storyBibleRefreshKey]);

    useEffect(() => {
        if (!projectId || !hasSource) return;
        void refreshWholeBookJob();
        void refreshEpisodeBodiesJob();
    }, [adaptationRefreshKey, hasSource, projectId, refreshEpisodeBodiesJob, refreshWholeBookJob]);

    // 离开「故事知识库」页签后，若分析仍在运行则由右侧 Nana 助手接管轮询并在结束时刷新钱包
    const storyBibleJobActive = Boolean(storyBibleJob && ["queued", "running"].includes(storyBibleJob.status));
    useEffect(() => {
        if (!projectId || !hasSource || !storyBibleJobActive || section === "storyBible") return;
        const timer = window.setInterval(() => {
            void getStoryBibleAnalysisStatus(projectId).then((next) => {
                if (useScriptStore.getState().project?.id !== projectId) return;
                setStoryBibleJob(next || null);
                if (next && !["queued", "running"].includes(next.status)) {
                    void refreshCreditWallets().catch(() => undefined);
                }
            }).catch(() => undefined);
        }, 2500);
        return () => window.clearInterval(timer);
    }, [hasSource, projectId, section, setStoryBibleJob, storyBibleJobActive]);

    // 离开「小说改编」页签后，若全书拆解或逐集正文仍在运行则由右侧 Nana 助手接管轮询
    const wholeBookJobActive = Boolean(wholeBookJob && ["queued", "running"].includes(wholeBookJob.status));
    const activeWholeBookJobId = wholeBookJob?.jobId || "";
    useEffect(() => {
        if (!projectId || !hasSource || !wholeBookJobActive || !activeWholeBookJobId || section === "adaptation") return;
        const timer = window.setInterval(() => {
            void wholeBookAdaptationStatus(projectId, activeWholeBookJobId).then((next) => {
                if (useScriptStore.getState().project?.id !== projectId) return;
                setWholeBookJob(next);
                if (["awaiting", "completed", "failed", "canceled"].includes(next.status)) {
                    void refreshCreditWallets().catch(() => undefined);
                }
            }).catch(() => undefined);
        }, 3000);
        return () => window.clearInterval(timer);
    }, [activeWholeBookJobId, hasSource, projectId, section, setWholeBookJob, wholeBookJobActive]);

    const episodeBodiesJobActive = Boolean(episodeBodiesJob && ["queued", "running"].includes(episodeBodiesJob.status));
    const activeEpisodeBodiesJobId = episodeBodiesJob?.jobId || "";
    useEffect(() => {
        if (!projectId || !hasSource || !episodeBodiesJobActive || !activeEpisodeBodiesJobId || section === "adaptation") return;
        const timer = window.setInterval(() => {
            void episodeBodiesStatus(projectId, activeEpisodeBodiesJobId).then((next) => {
                if (useScriptStore.getState().project?.id !== projectId) return;
                setEpisodeBodiesJob(next);
                if (next.status !== "queued" && next.status !== "running") {
                    void refreshCreditWallets().catch(() => undefined);
                    if (next.status === "completed") void reloadProject();
                }
            }).catch(() => undefined);
        }, 3000);
        return () => window.clearInterval(timer);
    }, [activeEpisodeBodiesJobId, episodeBodiesJobActive, hasSource, projectId, reloadProject, section, setEpisodeBodiesJob]);

    if (!project) return null;

    const currentEpisode = project.episodes.find((ep) => ep.id === selectedEpisodeId);
    const contextLabel = cardTarget?.label
        || aiTarget?.label
        || (section === "episodes" && currentEpisode ? `第${currentEpisode.episodeNumber}集${currentEpisode.title ? ` · ${currentEpisode.title}` : ""}` : "")
        || SECTION_LABELS[section]
        || translate("script.currentSection");

    const isOverviewEmpty = !project.overview.logline?.trim() && !project.overview.synopsis?.trim();
    const isOutlineEmpty = !project.outlineSections?.length || project.outlineSections.some((item) => !item.content?.trim());

    const getBlockedReason = (actionType: string) => {
        if (actionType === "storyDirections" && isOverviewEmpty) {
            return translate("script.addALoglineOrSynopsisToTheStoryOverviewBefore");
        }
        if (actionType === "outline" && isOverviewEmpty) {
            return translate("script.addALoglineOrSynopsisToTheStoryOverviewBefore_966c69");
        }
        if (["characters", "world", "episodePlan", "episodeDraft"].includes(actionType) && isOutlineEmpty) {
            return translate("script.completeTheStoryOutlineBeforeUsingThisAiAction");
        }
        return "";
    };

    const selectedActionBlockedReason = selectedAction ? getBlockedReason(selectedAction) : "";

    const resolveTargetForAction = (
        actionType: string,
        overrideTarget?: { targetType?: string; targetId?: string; targetLabel?: string },
    ) => {
        if (actionType === "storyDirections") return { targetType: "overview", targetId: undefined, label: "故事概览" };
        if (["outline", "characters", "world"].includes(actionType)) {
            return { targetType: actionType, targetId: undefined, label: SECTION_LABELS[actionType] || actionType };
        }
        if (actionType === "episodePlan") return { targetType: "episodes", targetId: undefined, label: "分集规划" };
        if (overrideTarget?.targetType && overrideTarget.targetId) {
            return { targetType: overrideTarget.targetType, targetId: overrideTarget.targetId, label: overrideTarget.targetLabel || contextLabel };
        }
        if (actionType === "episodeDraft") {
            const epId = cardTarget?.targetId || (aiTarget?.targetType === "episode" ? aiTarget.targetId : selectedEpisodeId);
            return { targetType: "episode", targetId: epId || undefined, label: contextLabel };
        }
        if (cardTarget) return cardTarget;
        if (aiTarget) return aiTarget;
        return { targetType: "episode", targetId: selectedEpisodeId || undefined, label: contextLabel };
    };

    const starterPrompts = (() => {
        if (section === "source") {
            return project.sourceType
                ? [
                    "总结当前选中章节的核心剧情、出场人物和场景冲突",
                    "帮我检查原文章节目录是否需要 AI 识别章节或调整标题",
                ]
                : [
                    "当前项目还没有导入小说原文，想先聊聊我要改编的故事背景和核心设定",
                    "把一本长篇小说拆解改编成短剧剧本一般建议按什么节奏推进？",
                ];
        }
        if (section === "storyBible") {
            return project.sourceType
                ? [
                    "先帮我报价估算世界知识库分析范围和积分费率，再确认启动",
                    "列出当前待审的人物与核心事件，帮我排查重复或可确认条目",
                ]
                : [
                    "当前还没导入原文，可以先帮我设计主角与世界观设定再写入剧本",
                    "小说提炼成世界知识库时，重点应该整理哪些人物与事件规则？",
                ];
        }
        if (section === "adaptation") {
            return project.sourceType
                ? [
                    "帮我检查故事知识库确认情况，并规划全书小说拆解参数与集数",
                    "解读当前全书改编策略与各故事阶段（Arc）的推荐集数分配",
                ]
                : [
                    "当前项目未导入小说原文，可以先聊聊如何规划全剧分集节奏与大纲",
                    "请根据当前故事概览，帮我规划短剧分集结构与单集冲突节奏",
                ];
        }
        if (cardTarget) {
            return [
                `分析「${cardTarget.label}」现在的戏剧张力和节奏，给我具体修改建议`,
                `帮我想几个让「${cardTarget.label}」更有钩子和反转的改法`,
            ];
        }
        if (section === "overview") {
            return [
                "帮我打磨故事的一句话创意和核心冲突，让爽点和卖点更明确",
                "诊断当前故事概览还有哪些设定漏洞或可以强化的地方",
            ];
        }
        if (section === "outline") {
            return [
                "检查当前故事大纲的起承转合节奏，看看哪里容易平淡",
                "帮我构思一个更有张力的中段反转和高潮推进方案",
            ];
        }
        if (section === "characters") {
            return [
                "分析现有主角和对手的人物动机是否足够强烈、人物关系是否够有拉扯感",
                "帮我补充一个能制造持续冲突的关键配角设定思路",
            ];
        }
        if (section === "world") {
            return [
                "梳理当前世界观的核心规则与视觉化场景特色，方便后续转漫剧制作",
                "帮我检查世界观设定和主线冲突结合得是否紧密",
            ];
        }
        return [
            `诊断${currentEpisode ? `第${currentEpisode.episodeNumber}集` : "当前分集"}的节奏、对白和结尾钩子，给出优化建议`,
            "帮我头脑风暴下一场戏的冲突升级与镜头画面感",
        ];
    })();

    const handleSendChat = async (overrideText?: string) => {
        if (!project || sendingChat || streamingRunning || runningDraft) return;
        const text = (typeof overrideText === "string" ? overrideText : inputText).trim();
        if (!text) return;
        if (!ensureModelConfiguration("text", model || config.textModel)) return;
        if (typeof overrideText !== "string") setInputText("");
        setPendingQuestion(null);
        projectDirtyRef.current = false;
        clearTurnDraftTracking();
        preTurnDraftIdsRef.current = new Set(useScriptStore.getState().drafts.map((item) => item.id));
        resumingHistoryTurnRef.current = false;
        setHistoryTimeline((prev) => stripTrailingTimeline(prev));

        const optimisticUser: ScriptAgentHistoryMessage = {
            id: `local_u_${Date.now()}`,
            role: "user",
            text,
            createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, optimisticUser]);
        setSendingChat(true);
        const target = cardTarget || aiTarget;
        try {
            const started = await runTurn(() =>
                chatScriptAgentStream({
                    projectId: project.id,
                    section,
                    selectedEpisodeId: selectedEpisodeId || undefined,
                    targetType: target?.targetType,
                    targetId: target?.targetId,
                    targetLabel: target?.label || contextLabel,
                    message: text,
                    model: model || config.textModel || undefined,
                    skillIds: selectedSkills.map((item) => item.id),
                }),
            );
            if (started?.sessionId) {
                setSessionId(started.sessionId);
            }
        } catch (error) {
            clearTurnDraftTracking();
            const errorText = error instanceof Error ? error.message : `${assistantName}对话请求失败`;
            pushRecordRef.current("assistant", `请求失败：${errorText}`, { kind: "scriptAgent" });
            message.error(errorText);
        } finally {
            setSendingChat(false);
        }
    };

    const handleSubmitQuestionAnswers = async (
        answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>,
        skipped: boolean,
    ) => {
        if (!project || !sessionId || !pendingQuestion || submittingQuestion) return;
        const currentQuestion = pendingQuestion;
        const target = cardTarget || aiTarget;
        const answeredItem = buildAnsweredAskUserTimelineItem(currentQuestion, answers, skipped, Date.now());
        const prefixTimeline = trailingHistoryTimelineRef.current;
        resumingHistoryTurnRef.current = prefixTimeline.length > 0;
        if (!preTurnDraftIdsRef.current) {
            preTurnDraftIdsRef.current = new Set(useScriptStore.getState().drafts.map((item) => item.id));
        }
        setSubmittingQuestion(true);
        try {
            await resumeQuestion(
                () =>
                    submitScriptQuestionAnswers({
                        projectId: project.id,
                        sessionId,
                        callId: currentQuestion.callId,
                        skipped,
                        answers,
                        section,
                        selectedEpisodeId: selectedEpisodeId || undefined,
                        targetType: target?.targetType,
                        targetId: target?.targetId,
                        targetLabel: target?.label || contextLabel,
                        model: model || config.textModel || undefined,
                        skillIds: selectedSkills.map((item) => item.id),
                    }),
                { answeredItem, prefixTimeline },
            );
        } catch (error) {
            resumingHistoryTurnRef.current = false;
            const errorText = error instanceof Error ? error.message : `${assistantName}恢复执行失败`;
            pushRecordRef.current("assistant", `恢复执行失败：${errorText}`, { kind: "scriptAgent" });
            message.error(errorText);
        } finally {
            setSubmittingQuestion(false);
        }
    };

    /** 发起草稿生成前的校验，通过后在对话流中插入内联确认卡片（不再弹出遮挡弹窗）。 */
    const executeAction = (params: {
        actionType: string;
        actionInstruction: string;
        durationSeconds?: number;
        overrideTarget?: { targetType?: string; targetId?: string; targetLabel?: string };
        clearComposerAfterStart?: boolean;
    }) => {
        const { actionType, actionInstruction, durationSeconds, overrideTarget, clearComposerAfterStart } = params;
        if (!ensureModelConfiguration("text", model)) return;
        const blockedReason = getBlockedReason(actionType);
        if (blockedReason) {
            message.warning(blockedReason);
            return;
        }
        const target = resolveTargetForAction(actionType, overrideTarget);
        if ((actionType === "episodeDraft" || !["storyDirections", "outline", "characters", "world", "episodePlan"].includes(actionType)) && !target.targetId) {
            message.warning(translate("script.selectAnEpisodeSceneOrTextBlockAsTheAi"));
            return;
        }
        const actionLabel = allActions.find((item) => item.value === actionType)?.label || actionType;
        const effectiveDuration = ["episodePlan", "episodeDraft"].includes(actionType)
            ? (durationSeconds ?? episodeDurationSeconds)
            : undefined;

        setPendingConfirmation({
            kind: "generateDraft",
            actionType,
            actionLabel,
            actionInstruction,
            target: {
                targetType: target.targetType,
                targetId: target.targetId,
                label: target.label || contextLabel,
            },
            model,
            billingRate: textBillingRate,
            durationSeconds: effectiveDuration,
            clearComposerAfterStart,
        });
    };

    executeActionRef.current = executeAction;

    /** 追加一条对话记录：先更新界面，再写入会话历史，刷新后仍能还原完整交互。 */
    const pushRecord = (role: "user" | "assistant", text: string, metaObject?: Record<string, unknown>) => {
        if (!project) return;
        const id = `local_rec_${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const meta = metaObject ? JSON.stringify(metaObject) : undefined;
        if (role === "assistant") setAnimatingMsgId(id);
        setMessages((prev) => [...prev, { id, role, text, meta, createdAt: new Date().toISOString() }]);
        void appendScriptAgentMessage({ projectId: project.id, role, text, meta }).catch(() => undefined);
    };
    pushRecordRef.current = pushRecord;

    /** 把已处理（确认或取消）的审批卡片留在对话历史中。 */
    const recordApprovalCard = (card: ApprovalCardRecord, outcome: "confirmed" | "cancelled") => {
        pushRecord("assistant", card.title, { kind: "scriptAgent", approvalCard: { ...card, outcome } });
    };

    /** 用户在 Nana 对话流卡片中点击确认后，正式提交对应的小说分析 / 识别 / 拆解任务并触发中间面板刷新。 */
    const runConfirmedNovelAction = async (action: PendingNovelAction) => {
        if (!project || runningNovelAction) return;
        setPendingNovelAction(null);
        setRunningNovelAction(true);
        pushRecord("user", NOVEL_CONFIRM_TEXT[action.kind]);
        try {
            if (action.kind === "detectChapters") {
                const res = await detectScriptSourceChapters(project.id, action.expectedRevision, action.model);
                bumpNovelRefresh("source");
                if (res.tokenUsage && creditAmount(res.tokenUsage.consumedCredits || 0).greaterThan(0)) {
                    void refreshCreditWallets().catch(() => undefined);
                }
                pushRecord("assistant", `已完成 AI 识别章节：共切分 ${res.chapterCount} 个章节并自动确认结构修订（#${res.revision}）。`, {
                    kind: "scriptAgent",
                    tokenUsage: res.tokenUsage ?? undefined,
                });
                message.success(`已识别 ${res.chapterCount} 个章节并自动确认结构`);
            } else if (action.kind === "storyBibleAnalysis") {
                const job = await startStoryBibleAnalysis({
                    projectId: project.id,
                    model: action.model,
                    sectionIds: action.sectionIds,
                    clientRequestId: action.clientRequestId,
                    expectedCredits: action.quote.credits,
                    expectedSourceRevision: action.quote.sourceRevision,
                    expectedPricingRevision: action.quote.pricingRevision,
                });
                setStoryBibleJob(job || null);
                bumpNovelRefresh("storyBible");
                void refreshCreditWallets().catch(() => undefined);
                pushRecord("assistant", `已提交世界知识库后台分析任务（范围：${action.scopeLabel}，预计 ${action.quote.estimatedBatches} 批，${formatEstimatedCreditRange(action.quote.costEstimate)}）。请查看中间面板的实时进度条。`, { kind: "scriptAgent", storyBibleJobId: job?.jobId });
                if (job?.status) message.success(translate("script.analysisStarted"));
            } else if (action.kind === "wholeBookAdaptation") {
                const latest = useScriptStore.getState().project;
                if (!latest || latest.id !== project.id) {
                    throw new Error(translate("script.theCurrentProjectHasChangedStartAgain"));
                }
                const startedJob = await startWholeBookAdaptation({
                    projectId: project.id,
                    expectedRevision: latest.revision,
                    clientRequestId: action.clientRequestId,
                    model: action.model,
                    options: action.options,
                    expectedCredits: action.quote.credits,
                    expectedFingerprint: action.quote.fingerprint,
                });
                setWholeBookJob(startedJob || null);
                bumpNovelRefresh("adaptation");
                void refreshCreditWallets().catch(() => undefined);
                pushRecord("assistant", `已提交全书拆解后台任务（素材归纳与策略阶段，预计 ${action.quote.calls} 次调用，${formatEstimatedCreditRange(action.quote.costEstimate)}）。请查看实时任务进度与积分消耗。`, { kind: "scriptAgent", wholeBookJobId: startedJob?.jobId });
                message.success(translate("script.submittedSynthesizingSourcesAndCreatingTheBookStrategyInThe"));
            } else if (action.kind === "episodeBodies") {
                const latest = useScriptStore.getState().project;
                if (!latest || latest.id !== project.id) {
                    throw new Error(translate("script.theCurrentProjectHasChangedStartAgain"));
                }
                const startedBodiesJob = await startEpisodeBodies({
                    projectId: project.id,
                    expectedRevision: latest.revision,
                    clientRequestId: action.clientRequestId,
                    model: action.model,
                    mode: action.mode,
                    episodeIds: action.episodeIds,
                    expectedCredits: action.quote.credits,
                    expectedFingerprint: action.quote.fingerprint,
                });
                setEpisodeBodiesJob(startedBodiesJob || null);
                bumpNovelRefresh("adaptation");
                void refreshCreditWallets().catch(() => undefined);
                pushRecord("assistant", `已提交逐集正文批量生成任务（共 ${action.quote.episodes} 集，${formatEstimatedCreditRange(action.quote.costEstimate)}）。请查看实时任务进度与积分消耗。`, { kind: "scriptAgent", episodeBodiesJobId: startedBodiesJob?.jobId });
                message.success(translate("script.submittedGeneratingBodyTextForCountEpisodesInTheBackground", { value0: action.quote.episodes }));
            }
        } catch (error) {
            setPendingNovelAction(action);
            const errorText = error instanceof Error ? error.message : "操作启动失败，请稍后重试";
            message.error(errorText);
            pushRecord("assistant", `操作启动失败：${errorText}`);
        } finally {
            setRunningNovelAction(false);
        }
    };

    const chatConfirmationCard = (pending: PendingChatConfirmation): ApprovalCardRecord => pending.kind === "generateDraft"
        ? {
            title: `待确认执行 · ${pending.actionLabel}`,
            tag: pending.target.label,
            badge: "按实际消耗 Token 实时结算",
            description: [
                `模型：${modelOptionLabel(config, pending.model)}（${pending.billingRate}）`,
                pending.durationSeconds ? `单集目标时长：${pending.durationSeconds} 秒` : "",
                pending.actionInstruction.trim() ? `要求：${pending.actionInstruction.trim()}` : "",
                translate("script.aiResultsAreSavedAsReviewDraftsAndWillNot"),
            ].filter(Boolean).join("\n"),
        }
        : {
            title: `待确认覆盖 · ${SECTION_LABELS[pending.write.targetSection] || pending.write.targetSection}`,
            badge: "覆盖已有内容",
            description: `以下内容当前已存在，确认后将被替换为 ${assistantName} 提供的新内容：\n• ${pending.conflicts.join("、")}`,
        };

    const renderNovelApprovalCard = (action: PendingNovelAction) => {
        const estimate = action.kind === "detectChapters" ? action.costEstimate : action.quote.costEstimate;
        const badgeText = formatEstimatedCreditRange(estimate);
        const tokenLine = estimate && estimate.estimatedInputTokensMax > 0
            ? `预估 Token：输入 ${formatTokenRange(estimate.estimatedInputTokensMin, estimate.estimatedInputTokensMax)} / 输出 ${formatTokenRange(estimate.estimatedOutputTokensMin, estimate.estimatedOutputTokensMax)}`
            : "";
        const maxCredits = creditAmount(estimate?.estimatedMaxCredits ?? 0);
        const walletBalance = maxCredits.greaterThan(0) ? modelCreditBalance(action.model) : undefined;
        const balanceZero = walletBalance !== undefined && maxCredits.greaterThan(0) && creditAmount(walletBalance).lte(0);
        const balanceBelowMax = !balanceZero && walletBalance !== undefined && maxCredits.greaterThan(0)
            && creditAmount(walletBalance).lt(maxCredits);

        let title = "待确认任务";
        let tag = "";
        let detailLines: string[] = [];
        let confirmText = "确认并开始";

        if (action.kind === "detectChapters") {
            title = "待确认执行 · AI 识别章节标题";
            tag = `${action.candidateCount} 条候选行`;
            confirmText = "确认并识别章节";
            detailLines = [
                `模型：${modelOptionLabel(config, action.model)}（${action.billingRate}）`,
                `识别方式：仅分析全书独立短行标题（不发送正文），完成后自动确认结构修订`,
                tokenLine,
                "说明：按本次实际消耗 Token 实时结算，不预扣固定积分。",
            ].filter(Boolean);
        } else if (action.kind === "storyBibleAnalysis") {
            title = "待确认执行 · 世界知识库分析";
            tag = action.scopeLabel;
            confirmText = "确认并开始分析";
            detailLines = [
                `模型：${modelOptionLabel(config, action.model)}（${action.billingRate}）`,
                `计费字数：${action.quote.billableChars.toLocaleString(translate.locale)} 字 · 初始 ${action.quote.estimatedBatches} 批（含最多 ${action.quote.quickConfiguration.maximumSupplementCalls} 次补全）`,
                tokenLine,
                "说明：后台按每批实际消耗 Token 实时扣费，中途取消未执行批次不计费。",
            ].filter(Boolean);
        } else if (action.kind === "wholeBookAdaptation") {
            title = `待确认执行 · ${action.startLabel}`;
            tag = `预计 ${action.quote.calls} 次调用`;
            confirmText = "确认并开始改编";
            detailLines = [
                `模型：${modelOptionLabel(config, action.model)}（${action.billingRate}）`,
                `范围：全书已确认故事事实（素材归纳 + 全书策略阶段，停点后由你确认最终集数）`,
                tokenLine,
                action.hasExistingJob ? "注意：将创建一个新的改编任务，不会覆盖现有正式剧本内容。" : "",
                "说明：全书改编各阶段均按模型实际消耗 Token 实时结算，不在启动时预扣固定积分。",
            ].filter(Boolean);
        } else if (action.kind === "episodeBodies") {
            title = "待确认执行 · 批量生成分集正文";
            tag = `共 ${action.quote.episodes} 集`;
            confirmText = "确认并开始生成";
            detailLines = [
                `模型：${modelOptionLabel(config, action.model)}（${action.billingRate}）`,
                `预计调用：${action.quote.calls} 次 · 模式：${action.mode === "apply" ? "直接写入正式剧本（已自动保留检查点）" : "生成审核草稿"}`,
                tokenLine,
                "说明：后台按每集实际消耗 Token 实时结算，中途取消已完成分集保留、未执行分集不扣费。",
            ].filter(Boolean);
        }

        const warningText = balanceZero
            ? "当前可用积分不足，无法启动按 Token 计费的任务，请先充值积分后再确认。"
            : balanceBelowMax
                ? `当前可用余额约 ${creditText(walletBalance!)} 积分，低于预估上限（${creditText(maxCredits)} 积分），已发生的调用会全额计费。余额不足时会产生欠费，充值后先抵扣。`
                : undefined;

        const cardRecord: ApprovalCardRecord = { title, tag, badge: badgeText, description: detailLines.join("\n"), warning: warningText };

        return (
            <NanaApprovalCard
                title={title}
                tag={tag}
                badge={badgeText}
                description={cardRecord.description}
                warning={warningText}
                actions={
                    <>
                        <Button size="small" disabled={runningNovelAction} onClick={() => { recordApprovalCard(cardRecord, "cancelled"); setPendingNovelAction(null); }}>
                            {translate("script.cancel")}
                        </Button>
                        {balanceZero ? (
                            <Button size="small" type="primary" onClick={() => router.push("/credits/purchase")}>
                                前往充值
                            </Button>
                        ) : (
                            <Button
                                size="small"
                                type="primary"
                                loading={runningNovelAction}
                                onClick={() => { recordApprovalCard(cardRecord, "confirmed"); void runConfirmedNovelAction(action); }}
                            >
                                {confirmText}
                            </Button>
                        )}
                    </>
                }
            />
        );
    };

    /** 用户在对话框确认卡片中点击「确认执行」后，正式调用草稿生成并在对话流中展示进度与结果卡片。 */
    const runConfirmedDraftGeneration = async (confirmed: Extract<PendingChatConfirmation, { kind: "generateDraft" }>) => {
        const savedOk = await useScriptStore.getState().ensureSaved();
        if (!savedOk) {
            message.warning(useScriptStore.getState().saveError || translate("script.theScriptHasNewUnsavedChangesSaveBeforeConfirmingAgain"));
            return;
        }
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            message.warning(translate("script.theScriptProjectHasChangedStartTheAiActionAgain"));
            return;
        }
        if (confirmed.clearComposerAfterStart) {
            setInputText("");
        }
        const cleanInstruction = confirmed.actionInstruction.trim();
        const userText = cleanInstruction ? `【${confirmed.actionLabel}】${cleanInstruction}` : `【${confirmed.actionLabel}】按当前上下文生成审核草稿`;
        setMessages((prev) => [
            ...prev,
            { id: `local_act_u_${Date.now()}`, role: "user", text: userText, createdAt: new Date().toISOString() },
        ]);
        void appendScriptAgentMessage({ projectId: latestProject.id, role: "user", text: userText }).catch(() => undefined);
        const generation = ++requestGeneration.current;
        setRunningDraft(true);
        setRunningActionLabel(confirmed.actionLabel);
        try {
            const currentProjectId = latestProject.id;
            const draft = await generateScriptDraft({
                projectId: currentProjectId,
                expectedRevision: latestProject.revision,
                actionType: confirmed.actionType,
                targetType: confirmed.target.targetType,
                targetId: confirmed.target.targetId,
                instruction: cleanInstruction,
                model: confirmed.model,
                episodeDurationSeconds: confirmed.durationSeconds,
            });
            if (generation !== requestGeneration.current || useScriptStore.getState().project?.id !== currentProjectId) return;
            replaceDrafts([draft, ...useScriptStore.getState().drafts]);
            const msgId = `local_act_a_${draft.id}`;
            setAnimatingMsgId(msgId);
            const doneText = `已为「${confirmed.target.label}」生成「${confirmed.actionLabel}」审核草稿，请点击下方卡片预览差异并确认应用。`;
            const doneMeta = JSON.stringify({
                draftId: draft.id,
                actionType: confirmed.actionType,
                actionLabel: confirmed.actionLabel,
                targetLabel: confirmed.target.label,
                tokenUsage: draft.tokenUsage,
            });
            setMessages((prev) => [
                ...prev,
                { id: msgId, role: "assistant", text: doneText, meta: doneMeta, createdAt: new Date().toISOString() },
            ]);
            void appendScriptAgentMessage({ projectId: currentProjectId, role: "assistant", text: doneText, meta: doneMeta }).catch(() => undefined);
            if (draft.tokenUsage && creditAmount(draft.tokenUsage.consumedCredits || 0).greaterThan(0)) {
                void refreshCreditWallets().catch(() => undefined);
            }
            message.success(translate("script.aiDraftGeneratedReviewItBeforeApplying"));
        } catch (error) {
            if (generation === requestGeneration.current && useScriptStore.getState().project?.id === latestProject.id) {
                const errMsg = error instanceof Error ? error.message : translate("script.aiActionFailed");
                message.error(errMsg);
                const errId = `local_act_err_${Date.now()}`;
                setAnimatingMsgId(errId);
                const errText = `「${confirmed.actionLabel}」草稿生成失败：${errMsg}`;
                setMessages((prev) => [
                    ...prev,
                    { id: errId, role: "assistant", text: errText, createdAt: new Date().toISOString() },
                ]);
                void appendScriptAgentMessage({ projectId: latestProject.id, role: "assistant", text: errText }).catch(() => undefined);
            }
        } finally {
            if (generation === requestGeneration.current) {
                setRunningDraft(false);
                setRunningActionLabel("");
            }
        }
    };

    const handleComposerSubmit = () => {
        if (selectedAction) {
            executeAction({
                actionType: selectedAction,
                actionInstruction: inputText,
                durationSeconds: episodeDurationSeconds,
                clearComposerAfterStart: true,
            });
            return;
        }
        void handleSendChat();
    };

    const handleResetSession = async () => {
        if (!project || sendingChat || streamingRunning || runningDraft) return;
        try {
            const reset = await resetScriptAgentSession(project.id);
            const sid = reset.sessionId || "";
            setSessionId(sid);
            bindSession(sid);
            setMessages([]);
            clearTurnDraftTracking();
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline([]);
            setSelectedSkills([]);
            setPersistedSkillIds([]);
            setAnimatingMsgId(null);
            setPendingConfirmation(null);
            message.success(`已开启新的${assistantName}对话`);
            void refreshStoryBibleJob();
            void refreshWholeBookJob();
            void refreshEpisodeBodiesJob();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "重置会话失败");
        }
    };

    /** 执行待确认写入提案并立即保存：若已有内容冲突，先弹出二次覆盖确认框。 */
    const commitProposedWrite = async (write: ScriptAgentProposedWrite) => {
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            message.warning(translate("script.theScriptProjectHasChangedSelectTheAiDraftAgain"));
            return;
        }
        setApplyingWriteId(write.id);
        try {
            const payload = write.payload || {};
            if (write.targetSection === "overview" && payload.overview && typeof payload.overview === "object") {
                const patch = payload.overview as Partial<ScriptOverview>;
                updateOverview({
                    ...latestProject.overview,
                    ...(patch.title ? { title: patch.title } : {}),
                    ...(patch.genre !== undefined ? { genre: patch.genre } : {}),
                    ...(patch.logline !== undefined ? { logline: patch.logline } : {}),
                    ...(patch.synopsis !== undefined ? { synopsis: patch.synopsis } : {}),
                    ...(typeof patch.targetEpisodeCount === "number" ? { targetEpisodeCount: patch.targetEpisodeCount } : {}),
                    ...(typeof patch.targetDurationSeconds === "number" ? { targetDurationSeconds: patch.targetDurationSeconds } : {}),
                    ...(patch.narrativeStyle !== undefined ? { narrativeStyle: patch.narrativeStyle } : {}),
                    ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
                    ...(patch.mainPlot !== undefined ? { mainPlot: patch.mainPlot } : {}),
                    ...(patch.mainConflict !== undefined ? { mainConflict: patch.mainConflict } : {}),
                    ...(patch.endingDirection !== undefined ? { endingDirection: patch.endingDirection } : {}),
                });
            } else if (write.targetSection === "outline" && Array.isArray(payload.outlineSections)) {
                const nextSections: OutlineSection[] = (payload.outlineSections as Array<Record<string, unknown>>).map((sec, index) => ({
                    id: latestProject.outlineSections[index]?.id || nanoid(),
                    sectionType: (sec.sectionType as OutlineSection["sectionType"]) || "act",
                    title: String(sec.title || `第${index + 1}幕`),
                    content: String(sec.content || ""),
                    sortOrder: index,
                }));
                updateOutline(nextSections, latestProject.storyEvents);
            } else if (write.targetSection === "characters" && Array.isArray(payload.characters)) {
                const merged: ScriptCharacter[] = [...latestProject.characters];
                for (const raw of payload.characters as Array<Record<string, unknown>>) {
                    const name = String(raw.name || "").trim();
                    if (!name) continue;
                    const existingIndex = merged.findIndex((c) => c.name.trim() === name);
                    const base: ScriptCharacter = existingIndex >= 0 ? merged[existingIndex] : {
                        id: nanoid(), name, gender: "", identity: "", age: "", occupation: "", roleType: "", personality: "",
                        valuesDescription: "", goal: "", desire: "", fear: "", motivation: "",
                        appearanceDescription: "", habits: "", speechStyle: "", backgroundStory: "",
                        characterArc: "", sortOrder: merged.length,
                    };
                    const updated: ScriptCharacter = {
                        ...base,
                        name,
                        gender: String(raw.gender || base.gender || ""),
                        roleType: String(raw.roleType || base.roleType),
                        identity: String(raw.identity || base.identity),
                        age: String(raw.age || base.age),
                        occupation: String(raw.occupation || base.occupation),
                        personality: String(raw.personality || base.personality),
                        goal: String(raw.goal || base.goal),
                        desire: String(raw.desire || base.desire),
                        fear: String(raw.fear || base.fear),
                        motivation: String(raw.motivation || base.motivation),
                        appearanceDescription: String(raw.appearanceDescription || base.appearanceDescription),
                        speechStyle: String(raw.speechStyle || base.speechStyle),
                        backgroundStory: String(raw.backgroundStory || base.backgroundStory),
                        characterArc: String(raw.characterArc || base.characterArc),
                    };
                    if (existingIndex >= 0) merged[existingIndex] = updated;
                    else merged.push(updated);
                }
                updateCharacters(merged.map((c, sortOrder) => ({ ...c, sortOrder })), latestProject.characterRelations);
            } else if (write.targetSection === "world") {
                const settingPatch = (payload.worldSetting || {}) as Partial<WorldSetting>;
                const nextSetting: WorldSetting = {
                    ...latestProject.worldSetting,
                    ...(settingPatch.era ? { era: settingPatch.era } : {}),
                    ...(settingPatch.region ? { region: settingPatch.region } : {}),
                    ...(settingPatch.socialBackground ? { socialBackground: settingPatch.socialBackground } : {}),
                    ...(settingPatch.overallTone ? { overallTone: settingPatch.overallTone } : {}),
                };
                const mergedItems: WorldItem[] = [...latestProject.worldItems];
                if (Array.isArray(payload.worldItems)) {
                    for (const raw of payload.worldItems as Array<Record<string, unknown>>) {
                        const name = String(raw.name || "").trim();
                        if (!name) continue;
                        const idx = mergedItems.findIndex((w) => w.name.trim() === name);
                        const nextItem: WorldItem = {
                            id: idx >= 0 ? mergedItems[idx].id : nanoid(),
                            itemType: (raw.itemType as WorldItem["itemType"]) || (idx >= 0 ? mergedItems[idx].itemType : "rule"),
                            name,
                            description: String(raw.description || (idx >= 0 ? mergedItems[idx].description : "")),
                            sortOrder: idx >= 0 ? idx : mergedItems.length,
                        };
                        if (idx >= 0) mergedItems[idx] = nextItem;
                        else mergedItems.push(nextItem);
                    }
                }
                const mergedLocations: ScriptLocation[] = [...latestProject.locations];
                if (Array.isArray(payload.locations)) {
                    for (const raw of payload.locations as Array<Record<string, unknown>>) {
                        const name = String(raw.name || "").trim();
                        if (!name) continue;
                        const idx = mergedLocations.findIndex((l) => l.name.trim() === name);
                        const base: ScriptLocation = idx >= 0 ? mergedLocations[idx] : {
                            id: nanoid(), name, spacePurpose: "", narrativeRole: "", defaultTime: "",
                            weather: "", atmosphere: "", keyObjects: "", mainEvents: "", sortOrder: mergedLocations.length,
                        };
                        const nextLoc: ScriptLocation = {
                            ...base,
                            name,
                            spacePurpose: String(raw.spacePurpose || base.spacePurpose),
                            narrativeRole: String(raw.narrativeRole || base.narrativeRole),
                            defaultTime: String(raw.defaultTime || base.defaultTime),
                            weather: String(raw.weather || base.weather),
                            atmosphere: String(raw.atmosphere || base.atmosphere),
                            keyObjects: String(raw.keyObjects || base.keyObjects),
                        };
                        if (idx >= 0) mergedLocations[idx] = nextLoc;
                        else mergedLocations.push(nextLoc);
                    }
                }
                updateWorld(
                    nextSetting,
                    mergedItems.map((w, sortOrder) => ({ ...w, sortOrder })),
                    mergedLocations.map((l, sortOrder) => ({ ...l, sortOrder })),
                );
            }
            const saved = await saveAll();
            if (!saved) {
                message.error("写入后自动保存失败，请检查顶部保存状态或手动点击保存");
                return;
            }
            setAppliedWriteIds((prev) => {
                const next = prev.includes(write.id) ? prev : [...prev, write.id];
                persistAppliedWriteIds(project.id, next);
                return next;
            });
            message.success(`已确认${write.title}并保存`);
        } finally {
            setApplyingWriteId("");
        }
    };

    const handleConfirmProposedWrite = (write: ScriptAgentProposedWrite) => {
        const latestProject = useScriptStore.getState().project;
        if (!latestProject) return;
        const conflicts = detectProposedWriteConflicts(write, latestProject);
        if (conflicts.length > 0) {
            // 在对话流内展示覆盖确认卡片，不再弹出遮挡弹窗。
            setPendingConfirmation({ kind: "overwriteWrite", write, conflicts });
            return;
        }
        void commitProposedWrite(write);
    };

    /** 将已生成草稿应用到正式剧本（供对话卡片「确认应用」与差异弹窗共用）。 */
    const applyDraftPayload = async (draft: ScriptAiDraft, draftData: Record<string, unknown>) => {
        const savedOk = await useScriptStore.getState().ensureSaved();
        if (!savedOk) {
            message.warning(useScriptStore.getState().saveError || translate("script.saveScriptChangesBeforeApplyingAnAiDraft"));
            return;
        }
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            message.warning(translate("script.theScriptProjectHasChangedSelectTheAiDraftAgain"));
            return;
        }
        if (isScriptAiDraftStale(draft, latestProject.revision)) {
            message.warning(translate("script.thisDraftIsBasedOnAnOlderRevisionAndCannot"));
            return;
        }
        const isLinked = messages.some((item) => extractMessageDraftIds(parseMessageMeta(item.meta)).includes(draft.id));
        const generation = ++requestGeneration.current;
        setApplyingDraftId(draft.id);
        setRunningDraft(true);
        try {
            const currentProjectId = latestProject.id;
            await applyScriptAiDraft({ projectId: currentProjectId, expectedRevision: latestProject.revision, draftId: draft.id, draftData });
            if (generation !== requestGeneration.current || useScriptStore.getState().project?.id !== currentProjectId) return;
            replaceDrafts(useScriptStore.getState().drafts.map((item) => (item.id === draft.id ? { ...item, status: "applied" } : item)));
            if (!isLinked) {
                setResolvedUnlinkedDraftIds((prev) => (prev.includes(draft.id) ? prev : [...prev, draft.id]));
            }
            if (preview?.id === draft.id) setPreview(null);
            await reloadProject();
            message.success(translate("script.aiDraftAppliedAPreviousVersionWasSavedAutomatically"));
        } catch (error) {
            if (generation === requestGeneration.current && useScriptStore.getState().project?.id === latestProject.id) {
                message.error(error instanceof Error ? error.message : translate("script.couldNotApplyTheAiDraft"));
            }
        } finally {
            if (generation === requestGeneration.current) {
                setApplyingDraftId("");
                setRunningDraft(false);
            }
        }
    };

    const applyDraft = async () => {
        if (!preview) return;
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(draftJson) as Record<string, unknown>; } catch { message.error(translate("script.theDraftIsNotValidJson")); return; }
        await applyDraftPayload(preview, parsed);
    };

    const discard = async (draft: ScriptAiDraft) => {
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            message.warning(translate("script.theScriptProjectHasChangedSelectTheAiDraftAgain"));
            return;
        }
        const isLinked = messages.some((item) => extractMessageDraftIds(parseMessageMeta(item.meta)).includes(draft.id));
        const currentProjectId = latestProject.id;
        const generation = ++discardGeneration.current;
        setDiscardingId(draft.id);
        try {
            await discardScriptAiDraft(currentProjectId, latestProject.revision, draft.id);
            if (generation !== discardGeneration.current || useScriptStore.getState().project?.id !== currentProjectId) return;
            replaceDrafts(useScriptStore.getState().drafts.map((item) => (item.id === draft.id ? { ...item, status: "discarded" } : item)));
            if (!isLinked) {
                setResolvedUnlinkedDraftIds((prev) => (prev.includes(draft.id) ? prev : [...prev, draft.id]));
            }
            if (preview?.id === draft.id) setPreview(null);
            message.success(translate("script.draftDiscarded"));
        } catch (error) {
            if (generation === discardGeneration.current && useScriptStore.getState().project?.id === currentProjectId) {
                message.error(error instanceof Error ? error.message : translate("script.couldNotDiscardTheDraftTryAgain"));
            }
        } finally {
            if (generation === discardGeneration.current) setDiscardingId("");
        }
    };

    const showDurationBudget = selectedAction === "episodePlan" || selectedAction === "episodeDraft";
    const isBusy = sendingChat || streamingRunning || runningDraft || runningNovelAction;
    const canSubmitComposer = selectedAction
        ? !selectedActionBlockedReason && !isBusy
        : Boolean(inputText.trim()) && !isBusy;

    // 按分类估算当前剧本助手的上下文 Token 占用（32K 窗口，与服务端实际注入上下文对齐）。
    const contextUsage = (() => {
        const systemTokens = 650;
        const overviewChars =
            (project.overview.logline?.length || 0)
            + Math.min(project.overview.synopsis?.length || 0, 1200)
            + Math.min(project.overview.mainPlot?.length || 0, 1000)
            + Math.min(project.overview.mainConflict?.length || 0, 600);
        const outlineChars = (project.outlineSections || []).reduce((sum, sec) => sum + Math.min(sec.content?.length || 0, 450), 0);
        const overviewOutlineTokens = Math.round((overviewChars + outlineChars) / 2);
        const structureTokens = Math.round((Math.min(project.characters.length, 20) * 120 + project.worldItems.length * 40 + project.episodes.length * 140) / 2);
        const historyTokens = Math.round(messages.slice(-12).reduce((sum, item) => sum + Math.min(item.text.length, 800), 0) / 2);
        const actionTokens = options.length * 28;
        return {
            maxTokens: 32000,
            segments: [
                { key: "system", label: "系统提示词", color: "#6366f1", tokens: systemTokens },
                { key: "outline", label: "剧本概览与大纲", color: "#10b981", tokens: overviewOutlineTokens },
                { key: "messages", label: "对话消息", color: "#f59e0b", tokens: historyTokens },
                { key: "entities", label: "人物与分集设定", color: "#8b5cf6", tokens: structureTokens },
                { key: "actions", label: "可用动作目录", color: "#ec4899", tokens: actionTokens },
            ],
        };
    })();

    const renderActionMenuContent = () => (
        <div className="w-72 space-y-3">
            {generationOptions.length > 0 ? (
                <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-[var(--studio-muted)]">内容生成</div>
                    <div className="space-y-1">
                        {generationOptions.map((item) => {
                            const active = selectedAction === item.value;
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    onClick={() => {
                                        setSelectedAction(active ? "" : item.value);
                                        setActionsPopoverOpen(false);
                                    }}
                                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs! transition-colors ${
                                        active
                                            ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                            : "border-transparent text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)]"
                                    }`}
                                >
                                    <span className="truncate font-medium">{item.label}</span>
                                    <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">
                                        按 Token 计费
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            {optimizationOptions.length > 0 ? (
                <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-[var(--studio-muted)]">正文优化（14项）</div>
                    <div className="grid grid-cols-2 gap-1">
                        {optimizationOptions.map((item) => {
                            const active = selectedAction === item.value;
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    onClick={() => {
                                        setSelectedAction(active ? "" : item.value);
                                        setActionsPopoverOpen(false);
                                    }}
                                    className={`flex cursor-pointer items-center justify-between gap-1 rounded-md border px-2 py-1.5 text-left text-xs! transition-colors ${
                                        active
                                            ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                            : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-ink)]! hover:border-[var(--studio-line-strong)] hover:bg-[var(--studio-surface-hover)]"
                                    }`}
                                >
                                    <span className="truncate">{item.label}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}
        </div>
    );

    const novelJobEntries: Array<{ key: string; insertIndex: number; sortMs: number; node: ReactNode }> = [];
    if (storyBibleJob) {
        const insertIndex = findNovelJobCardInsertIndex(messages, storyBibleJob, "storyBibleJobId");
        const defaultExpanded = ["queued", "running"].includes(storyBibleJob.status) || insertIndex >= messages.length;
        novelJobEntries.push({
            key: `sb:${storyBibleJob.jobId}`,
            insertIndex,
            sortMs: parseStoryBibleTimestampMs(storyBibleJob.createdAt) ?? 0,
            node: (
                <StoryBibleLiveProgressCard
                    key={`sb:${storyBibleJob.jobId}:${defaultExpanded ? "1" : "0"}`}
                    job={storyBibleJob}
                    defaultExpanded={defaultExpanded}
                    refreshing={refreshingStoryBibleJob}
                    onRefresh={() => {
                        setRefreshingStoryBibleJob(true);
                        void refreshStoryBibleJob().finally(() => setRefreshingStoryBibleJob(false));
                    }}
                />
            ),
        });
    }
    if (wholeBookJob && !wholeBookJob.historical) {
        const insertIndex = findNovelJobCardInsertIndex(messages, wholeBookJob, "wholeBookJobId");
        const defaultExpanded = ["queued", "running", "awaiting"].includes(wholeBookJob.status) || insertIndex >= messages.length;
        novelJobEntries.push({
            key: `wb:${wholeBookJob.jobId}`,
            insertIndex,
            sortMs: parseStoryBibleTimestampMs(wholeBookJob.createdAt) ?? 0,
            node: (
                <WholeBookLiveProgressCard
                    key={`wb:${wholeBookJob.jobId}:${defaultExpanded ? "1" : "0"}`}
                    job={wholeBookJob}
                    defaultExpanded={defaultExpanded}
                    refreshing={refreshingWholeBookJob}
                    onRefresh={() => {
                        setRefreshingWholeBookJob(true);
                        void refreshWholeBookJob().finally(() => setRefreshingWholeBookJob(false));
                    }}
                />
            ),
        });
    }
    for (const ebJob of episodeBodiesJobs) {
        const insertIndex = findNovelJobCardInsertIndex(messages, ebJob, "episodeBodiesJobId");
        const isActive = ["queued", "running"].includes(ebJob.status);
        const isLatestFailed = ebJob.jobId === episodeBodiesJob?.jobId && ebJob.status === "failed";
        const defaultExpanded = isActive || isLatestFailed;
        novelJobEntries.push({
            key: `eb:${ebJob.jobId}`,
            insertIndex,
            sortMs: parseStoryBibleTimestampMs(ebJob.createdAt) ?? 0,
            node: (
                <EpisodeBodiesLiveProgressCard
                    key={`eb:${ebJob.jobId}`}
                    job={ebJob}
                    defaultExpanded={defaultExpanded}
                    refreshing={refreshingEpisodeBodiesJob}
                    onRefresh={() => {
                        setRefreshingEpisodeBodiesJob(true);
                        void refreshEpisodeBodiesJob().finally(() => setRefreshingEpisodeBodiesJob(false));
                    }}
                />
            ),
        });
    }
    novelJobEntries.sort((a, b) => a.sortMs - b.sortMs);
    const trailingNovelJobNodes = novelJobEntries
        .filter((entry) => messages.length === 0 || entry.insertIndex >= messages.length)
        .map((entry) => entry.node);

    /** 在对话消息流中直接渲染待审核 / 已处理的剧本草稿确认卡片。 */
    const renderDraftReviewCard = (
        draftId: string,
        options?: { fallbackLabel?: string; targetLabel?: string },
    ): ReactNode => {
        const draft = drafts.find((item) => item.id === draftId);
        if (!draft) {
            const syncing = syncingDraftIds.includes(draftId);
            return (
                <NanaApprovalCard
                    key={`draft-card-${draftId}`}
                    variant="done"
                    title={options?.fallbackLabel || "审核草稿"}
                    tag={options?.targetLabel}
                    badge={syncing ? "加载中" : "已归档"}
                    description={syncing ? "正在同步最新生成的草稿详情…" : "该草稿已应用或已丢弃，未留在待审核队列。"}
                />
            );
        }

        const title = draftTitle(draft, project.episodes, translate);
        const targetTag = options?.targetLabel || SECTION_LABELS[draft.targetType] || undefined;
        const summary = formatScriptDraftSummary(draft);
        if (draft.status === "applied") {
            return (
                <NanaApprovalCard
                    key={`draft-card-${draft.id}`}
                    variant="done"
                    title={title}
                    tag={targetTag}
                    badge="已应用"
                    description={[summary, "已确认并写入正式剧本（已自动保存上一版本快照）。"].filter(Boolean).join("\n")}
                />
            );
        }
        if (draft.status === "discarded") {
            return (
                <NanaApprovalCard
                    key={`draft-card-${draft.id}`}
                    variant="done"
                    title={title}
                    tag={targetTag}
                    badge="已丢弃"
                    description="该审核草稿已丢弃，未改动正式剧本。"
                />
            );
        }

        const stale = isScriptAiDraftStale(draft, project.revision);
        const isDirectionPicker = draft.actionType === "storyDirections";
        const busyOnOther = Boolean(applyingDraftId) && applyingDraftId !== draft.id;
        return (
            <NanaApprovalCard
                key={`draft-card-${draft.id}`}
                variant="pending"
                title={title}
                tag={targetTag}
                badge={stale ? translate("script.outdated") : "待审核"}
                description={[
                    summary,
                    "点击「确认应用」即可写入正式剧本（会自动保存上一版本快照，可随时回滚）。",
                ].filter(Boolean).join("\n")}
                warning={
                    stale
                        ? translate("script.thisDraftIsBasedOnAnOlderRevisionAndCannot")
                        : undefined
                }
                actions={
                    <>
                        <Button
                            size="small"
                            danger
                            icon={<Trash2 className="size-3.5" />}
                            loading={discardingId === draft.id}
                            disabled={Boolean(applyingDraftId) || (Boolean(discardingId) && discardingId !== draft.id)}
                            onClick={() => void discard(draft)}
                        >
                            {translate("script.discard")}
                        </Button>
                        <Button
                            size="small"
                            disabled={Boolean(applyingDraftId) || Boolean(discardingId)}
                            onClick={() => setPreview(draft)}
                        >
                            {translate("script.previewChanges")}
                        </Button>
                        <Button
                            size="small"
                            type="primary"
                            icon={<Check className="size-3.5" />}
                            loading={applyingDraftId === draft.id}
                            disabled={stale || busyOnOther || Boolean(discardingId)}
                            onClick={() => {
                                if (isDirectionPicker) {
                                    setPreview(draft);
                                    return;
                                }
                                void applyDraftPayload(draft, draft.draftData);
                            }}
                        >
                            {isDirectionPicker ? "选择方向并应用" : "确认应用"}
                        </Button>
                    </>
                }
            />
        );
    };

    // 收集已被对话消息绑定的草稿 ID，未绑定的存量/跨面板待审草稿同样按时间顺序内联渲染在对话流中。
    const linkedDraftIdSet = new Set<string>();
    for (const msg of messages) {
        for (const id of extractMessageDraftIds(parseMessageMeta(msg.meta))) {
            linkedDraftIdSet.add(id);
        }
    }
    const isTurnStreaming = sendingChat || streamingRunning || submittingQuestion;
    const unlinkedDraftEntries = selectUnlinkedDraftPlacements({
        drafts,
        messages,
        linkedDraftIds: linkedDraftIdSet,
        activeTurnDraftIds: new Set(activeTurnDraftIds),
        preTurnDraftIds: preTurnDraftIdsRef.current,
        resolvedUnlinkedDraftIds,
        cardTarget,
        isTurnStreaming,
    }).map(({ draft, insertIndex }) => ({
        id: draft.id,
        insertIndex,
        node: renderDraftReviewCard(draft.id),
    }));
    const trailingUnlinkedDraftNodes = unlinkedDraftEntries
        .filter((entry) => messages.length === 0 || entry.insertIndex >= messages.length)
        .map((entry) => entry.node);

    return (
        <aside className={`${cardTarget ? "h-[70vh]" : "h-full"} flex min-h-0 flex-col overflow-hidden bg-[var(--studio-panel-solid)]`}>
            {/* 顶部标题栏（与画布 Nana助手标题栏样式对齐） */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-line)] px-3.5 py-2.5 text-sm font-medium">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-[color-mix(in_srgb,var(--studio-ink)_8%,transparent)] text-[var(--studio-muted)]">
                        <BookOpenText className="size-3.5" />
                    </span>
                    <span className="truncate text-[13px] font-medium text-[var(--studio-ink)]">{assistantName}</span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    <NanaHeaderStatus active={isBusy} />
                    <button
                        type="button"
                        onClick={() => setShowDraftsTray((prev) => !prev)}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs! transition-colors ${
                            visibleDrafts.length > 0
                                ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]!"
                                : "border-[var(--studio-line)] text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)]"
                        }`}
                        title="查看待确认草稿"
                    >
                        <FileCheck2 className="size-3.5" />
                        <span>待审 {visibleDrafts.length}</span>
                        {showDraftsTray ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                    </button>
                    <Tooltip title={translate("canvas.newConversation")}>
                        <button
                            type="button"
                            onClick={() => void handleResetSession()}
                            disabled={isBusy}
                            className="grid size-7 cursor-pointer place-items-center rounded-lg text-[var(--studio-muted)]! opacity-70 transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
                            aria-label={translate("canvas.newConversation")}
                        >
                            <MessageSquarePlus className="size-4" />
                        </button>
                    </Tooltip>
                    {onCollapse ? (
                        <Tooltip title={`收起${assistantName}`}>
                            <button
                                type="button"
                                onClick={onCollapse}
                                className="grid size-7 cursor-pointer place-items-center rounded-lg text-[var(--studio-muted)]! opacity-70 transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]"
                                aria-label={`收起${assistantName}`}
                            >
                                <PanelRightClose className="size-4" />
                            </button>
                        </Tooltip>
                    ) : null}
                </div>
            </div>

            {/* 可展开的待确认草稿托盘（同时承接小说改编产出的待确认草稿） */}
            {showDraftsTray ? (
                <div className="max-h-56 shrink-0 space-y-2 overflow-y-auto border-b border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2.5">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--studio-ink)]">
                        <span>{translate("script.pendingDrafts")}（{visibleDrafts.length}）</span>
                        <button
                            type="button"
                            onClick={() => setShowDraftsTray(false)}
                            className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                        >
                            收起
                        </button>
                    </div>
                    {visibleDrafts.length === 0 ? (
                        <p className="text-xs text-[var(--studio-faint)]">{translate("script.noPendingDrafts")}</p>
                    ) : (
                        visibleDrafts.map((draft) => (
                            <div key={draft.id} className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        className="truncate text-left text-xs! font-medium text-[var(--studio-ink)]! hover:underline"
                                        onClick={() => setPreview(draft)}
                                    >
                                        {draftTitle(draft, project.episodes, translate)}
                                    </button>
                                    {isScriptAiDraftStale(draft, project.revision)
                                        ? <Tag color="orange" className="mr-0">{translate("script.outdated")}</Tag>
                                        : <Tag color="blue" className="mr-0">{translate("script.pendingApproval")}</Tag>}
                                </div>
                                <div className="mt-2 flex items-center gap-1.5">
                                    <Button size="small" type="primary" ghost onClick={() => setPreview(draft)}>
                                        {translate("script.previewChanges")}
                                    </Button>
                                    <Button
                                        size="small"
                                        danger
                                        icon={<Trash2 className="size-3.5" />}
                                        loading={discardingId === draft.id}
                                        disabled={Boolean(discardingId) && discardingId !== draft.id}
                                        onClick={() => void discard(draft)}
                                    >
                                        {translate("script.discard")}
                                    </Button>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            ) : null}

            {/* 中间可滚动对话消息流（与画布 Nana助手一致的排版、任务时间线与弹簧动效） */}
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                <div className="flex flex-col gap-3">
                    {loadingHistory ? (
                        <div className="flex items-center justify-center py-12">
                            <Spin size="small" />
                        </div>
                    ) : messages.length === 0 && !isBusy && !pendingConfirmation && !pendingQuestion && !pendingNovelAction && unlinkedDraftEntries.length === 0 && novelJobEntries.length === 0 ? (
                        <div className="space-y-4 py-6">
                            <div className="text-center">
                                <div className="text-sm font-medium text-[var(--studio-ink)]">{assistantName}已就绪</div>
                                <p className="mt-1.5 text-xs leading-5 text-[var(--studio-muted)]">
                                    可以直接与我讨论剧情走向、人物动机、场次冲突与对白节奏；也可在下方选择快捷动作或「全部动作」生成审核草稿，所有正式内容都由你确认后写入。
                                </p>
                            </div>
                            <div className="space-y-1.5">
                                {starterPrompts.map((prompt) => (
                                    <button
                                        key={prompt}
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleSendChat(prompt)}
                                        className="block w-full cursor-pointer rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_3%,var(--studio-panel-solid))] px-3 py-2 text-left text-xs! leading-5 text-[var(--studio-text)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]! disabled:opacity-50"
                                    >
                                        {prompt}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        messages.map((item, index) => {
                            const insertedCards = [
                                ...novelJobEntries.filter((entry) => entry.insertIndex === index).map((entry) => entry.node),
                                ...unlinkedDraftEntries.filter((entry) => entry.insertIndex === index).map((entry) => entry.node),
                            ];
                            if (item.role === "user") {
                                return (
                                    <Fragment key={item.id}>
                                        {insertedCards}
                                        <NanaChatBubble role="user" text={item.text} />
                                    </Fragment>
                                );
                            }
                            const meta = parseMessageMeta(item.meta);
                            const proposedWrites = meta.proposedWrites || [];
                            const proposedSections = new Set(proposedWrites.map((w) => w.targetSection));
                            const recommendations = (meta.recommendations || []).filter(
                                (rec) => !proposedSections.has(recommendationSection(rec.actionType)),
                            );
                            const messageDraftIds = extractMessageDraftIds(meta);
                            const linkedDraft = meta.draftId ? drafts.find((d) => d.id === meta.draftId && d.status === "pending") : undefined;
                            const firstDraftUsage = messageDraftIds
                                .map((id) => drafts.find((d) => d.id === id)?.tokenUsage)
                                .find(Boolean);
                            const roundTimeline = meta.timeline || historyTimelineGroups.byMessageId.get(item.id) || [];

                            return (
                                <Fragment key={item.id}>
                                    {insertedCards}
                                    <div className="space-y-2">
                                    {roundTimeline.length > 0 ? <StudioAgentTimeline items={roundTimeline} /> : null}
                                    {meta.draftId ? (
                                        <NanaThinkingRow
                                            title="执行步骤"
                                            preview={`${meta.actionLabel || "生成审核草稿"} · ${meta.targetLabel || contextLabel}`}
                                            steps={[{
                                                id: meta.draftId,
                                                label: `生成「${meta.actionLabel || "AI 草稿"}」（${meta.targetLabel || contextLabel}）`,
                                                status: "done",
                                            }]}
                                        />
                                    ) : null}

                                    {meta.approvalCard ? (
                                    <NanaApprovalCard
                                        variant={meta.approvalCard.outcome === "confirmed" ? "done" : "cancelled"}
                                        title={meta.approvalCard.title}
                                        tag={meta.approvalCard.tag}
                                        badge={meta.approvalCard.outcome === "confirmed" ? "已确认" : "已取消"}
                                        description={meta.approvalCard.description}
                                        warning={meta.approvalCard.warning}
                                    />
                                    ) : (
                                    <NanaChatBubble
                                        role="assistant"
                                        text={item.text}
                                        animated={item.id === animatingMsgId}
                                        onHeightChange={scrollToBottom}
                                    />
                                    )}

                                    {meta.tokenUsage || firstDraftUsage ? (
                                        <TokenUsageBadge usage={meta.tokenUsage ?? firstDraftUsage} />
                                    ) : null}

                                    {/* 待用户确认的结构化写入卡片（已有内容时提示确认覆盖；已写入内容刷新后保持已写入态） */}
                                    {proposedWrites.map((write) => {
                                        const applied = appliedWriteIds.includes(write.id) || isProposedWriteAlreadyApplied(write, project);
                                        const liveConflicts = applied ? [] : detectProposedWriteConflicts(write, project);
                                        const previewLines = formatProposedWritePreviewLines(write);
                                        return (
                                            <NanaApprovalCard
                                                key={write.id}
                                                variant={applied ? "done" : "pending"}
                                                title={write.title}
                                                tag={SECTION_LABELS[write.targetSection] || write.targetSection}
                                                badge={applied ? "已写入" : liveConflicts.length > 0 ? "将覆盖已有内容" : "待确认写入"}
                                                description={
                                                    previewLines.length
                                                        ? `${write.summary}\n${previewLines.slice(0, 6).map((line) => `• ${line}`).join("\n")}`
                                                        : write.summary
                                                }
                                                warning={
                                                    !applied && liveConflicts.length > 0
                                                        ? `检测到已有内容，确认时将二次提醒覆盖：${liveConflicts.slice(0, 5).join("、")}${liveConflicts.length > 5 ? " 等" : ""}`
                                                        : undefined
                                                }
                                                actions={
                                                    <Button
                                                        size="small"
                                                        type={applied ? "default" : "primary"}
                                                        danger={!applied && liveConflicts.length > 0}
                                                        disabled={applied || Boolean(applyingWriteId)}
                                                        loading={applyingWriteId === write.id}
                                                        icon={applied ? <Check className="size-3.5" /> : undefined}
                                                        onClick={() => handleConfirmProposedWrite(write)}
                                                    >
                                                        {applied ? "已写入并保存" : liveConflicts.length > 0 ? "确认覆盖写入" : "确认写入"}
                                                    </Button>
                                                }
                                            />
                                        );
                                    })}

                                    {/* 推荐动作卡片（自动感知是否已有待审草稿或对应板块已生成完成） */}
                                    {recommendations.map((rec, index) => {
                                        const recBlocked = getBlockedReason(rec.actionType);
                                        const pendingMatch = drafts.find(
                                            (d) => d.status === "pending" && d.actionType === rec.actionType && (!rec.targetId || d.targetId === rec.targetId),
                                        );
                                        const completed = !pendingMatch && isRecommendationAlreadyCompleted(rec, project, drafts);
                                        return (
                                            <NanaApprovalCard
                                                key={`${rec.actionType}-${index}`}
                                                variant={completed ? "done" : "pending"}
                                                title={rec.label}
                                                tag={rec.targetLabel}
                                                badge={pendingMatch ? "已有待审草稿" : completed ? "已生成" : "按 Token 计费"}
                                                description={rec.description}
                                                warning={completed ? undefined : recBlocked || undefined}
                                                actions={
                                                    pendingMatch ? (
                                                        <>
                                                            <Button
                                                                size="small"
                                                                disabled={Boolean(recBlocked) || runningDraft}
                                                                onClick={() => executeAction({
                                                                    actionType: rec.actionType,
                                                                    actionInstruction: rec.instruction || "",
                                                                    durationSeconds: rec.episodeDurationSeconds ?? undefined,
                                                                    overrideTarget: rec.targetId ? {
                                                                        targetType: rec.targetType,
                                                                        targetId: rec.targetId,
                                                                        targetLabel: rec.targetLabel,
                                                                    } : undefined,
                                                                })}
                                                            >
                                                                重新生成
                                                            </Button>
                                                            <Button size="small" type="primary" onClick={() => setPreview(pendingMatch)}>
                                                                {translate("script.previewChanges")}
                                                            </Button>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Button
                                                                size="small"
                                                                onClick={() => {
                                                                    setSelectedAction(rec.actionType);
                                                                    if (rec.instruction) setInputText(rec.instruction);
                                                                    if (rec.episodeDurationSeconds) setEpisodeDurationSeconds(rec.episodeDurationSeconds);
                                                                }}
                                                            >
                                                                填到输入框
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                type={completed ? "default" : "primary"}
                                                                disabled={Boolean(recBlocked) || runningDraft}
                                                                onClick={() => executeAction({
                                                                    actionType: rec.actionType,
                                                                    actionInstruction: rec.instruction || "",
                                                                    durationSeconds: rec.episodeDurationSeconds ?? undefined,
                                                                    overrideTarget: rec.targetId ? {
                                                                        targetType: rec.targetType,
                                                                        targetId: rec.targetId,
                                                                        targetLabel: rec.targetLabel,
                                                                    } : undefined,
                                                                })}
                                                            >
                                                                {completed ? "重新生成" : "生成草稿"}
                                                            </Button>
                                                        </>
                                                    )
                                                }
                                            />
                                        );
                                    })}

                                    {/* 对话流内联的已生成审核草稿确认卡片（支持直接预览或一键确认应用） */}
                                    {messageDraftIds.map((draftId) =>
                                        renderDraftReviewCard(draftId, {
                                            fallbackLabel: meta.actionLabel ? `${meta.actionLabel} · 审核草稿` : undefined,
                                            targetLabel: meta.targetLabel,
                                        }),
                                    )}
                                </div>
                                </Fragment>
                            );
                        })
                    )}

                    {historyTimelineGroups.trailing.length > 0 && liveTimeline.length === 0 ? (
                        <StudioAgentTimeline items={historyTimelineGroups.trailing} />
                    ) : null}

                    {trailingNovelJobNodes}

                    {liveTimeline.length > 0 ? <StudioAgentTimeline items={liveTimeline} active={streamingRunning} /> : null}

                    {streamingText ? (
                        <StreamingReplyBubble
                            animated
                            text={streamingText}
                            thinking={false}
                            onHeightChange={scrollToBottom}
                        />
                    ) : isBusy && liveTimeline.length === 0 ? (
                        <NanaThinkingRow
                            active
                            showBubble
                            title={runningDraft ? "正在生成草稿" : "正在思考"}
                            preview={runningDraft ? `执行「${runningActionLabel || selectedActionLabel}」· ${contextLabel}` : `阅读「${contextLabel}」上下文…`}
                            thinkingLabel={runningDraft ? "生成草稿中" : translate("chat.thinking")}
                        />
                    ) : isBusy ? (
                        <StreamingReplyBubble animated thinking text="" thinkingLabel={translate("chat.thinking")} />
                    ) : null}

                    {trailingUnlinkedDraftNodes}

                    {pendingQuestion ? (
                        <AgentQuestionCard
                            payload={pendingQuestion}
                            submitting={submittingQuestion}
                            onSubmit={(answers, skipped) => void handleSubmitQuestionAnswers(answers, skipped)}
                        />
                    ) : null}

                    {pendingConfirmation ? (
                        pendingConfirmation.kind === "generateDraft" ? (
                            <NanaApprovalCard
                                title={`待确认执行 · ${pendingConfirmation.actionLabel}`}
                                tag={pendingConfirmation.target.label}
                                badge="按实际消耗 Token 实时结算"
                                description={[
                                    `模型：${modelOptionLabel(config, pendingConfirmation.model)}（${pendingConfirmation.billingRate}）`,
                                    pendingConfirmation.durationSeconds ? `单集目标时长：${pendingConfirmation.durationSeconds} 秒` : "",
                                    pendingConfirmation.actionInstruction.trim() ? `要求：${pendingConfirmation.actionInstruction.trim()}` : "",
                                    translate("script.aiResultsAreSavedAsReviewDraftsAndWillNot"),
                                ].filter(Boolean).join("\n")}
                                actions={
                                    <>
                                        <Button size="small" onClick={() => { recordApprovalCard(chatConfirmationCard(pendingConfirmation), "cancelled"); setPendingConfirmation(null); }}>
                                            {translate("script.cancel")}
                                        </Button>
                                        <Button
                                            size="small"
                                            type="primary"
                                            onClick={() => {
                                                const next = pendingConfirmation;
                                                recordApprovalCard(chatConfirmationCard(next), "confirmed");
                                                setPendingConfirmation(null);
                                                void runConfirmedDraftGeneration(next);
                                            }}
                                        >
                                            {translate("script.confirm")}
                                        </Button>
                                    </>
                                }
                            />
                        ) : (
                            <NanaApprovalCard
                                title={`待确认覆盖 · ${SECTION_LABELS[pendingConfirmation.write.targetSection] || pendingConfirmation.write.targetSection}`}
                                badge="覆盖已有内容"
                                description={`以下内容当前已存在，确认后将被替换为 ${assistantName} 提供的新内容：\n• ${pendingConfirmation.conflicts.join("、")}`}
                                actions={
                                    <>
                                        <Button size="small" onClick={() => { recordApprovalCard(chatConfirmationCard(pendingConfirmation), "cancelled"); setPendingConfirmation(null); }}>
                                            {translate("script.cancel")}
                                        </Button>
                                        <Button
                                            size="small"
                                            type="primary"
                                            danger
                                            onClick={() => {
                                                const targetWrite = pendingConfirmation.write;
                                                recordApprovalCard(chatConfirmationCard(pendingConfirmation), "confirmed");
                                                setPendingConfirmation(null);
                                                void commitProposedWrite(targetWrite);
                                            }}
                                        >
                                            确认覆盖并保存
                                        </Button>
                                    </>
                                }
                            />
                        )
                    ) : null}

                    {pendingNovelAction ? renderNovelApprovalCard(pendingNovelAction) : null}
                </div>
            </div>

            {/* 底部圆角输入卡片（与画布 AgentChatComposer 保持一致） */}
            <NanaComposerShell
                value={inputText}
                disabled={isBusy}
                sending={isBusy}
                canSubmit={canSubmitComposer}
                submitIcon={selectedAction ? <Sparkles className="size-3.5" /> : <ArrowUp className="size-4" />}
                submitLabel={selectedAction ? "生成草稿" : translate("canvas.send")}
                placeholder={
                    selectedAction
                        ? `补充对「${selectedActionLabel}」的风格、篇幅或保留设定要求，留空也可直接生成…（Enter 执行）`
                        : ["source", "storyBible", "adaptation"].includes(section)
                            ? `和${assistantName}聊聊小说原文解读、知识库梳理或全书拆解…（Enter 发送）`
                            : `和${assistantName}聊聊剧情、人物、节奏或对白…（Enter 发送）`
                }
                onChange={setInputText}
                onSubmit={handleComposerSubmit}
                onStop={
                    streamingRunning && project?.id && sessionId
                        ? () => {
                            void cancelTurn((sid) => cancelScriptAgentChat(project.id, sid)).catch((error) => {
                                message.error(error instanceof Error ? error.message : "停止生成失败，请重试");
                            });
                        }
                        : undefined
                }
                topBar={
                    <>
                        <span className="inline-flex max-w-[160px] items-center gap-1 rounded-md border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_6%,transparent)] px-2 py-0.5 text-[11px] text-[var(--studio-ink)]">
                            <BookOpenText className="size-3 shrink-0 opacity-70" />
                            <span className="truncate">{contextLabel}</span>
                        </span>
                        <AgentSkillChips
                            selectedSkills={selectedSkills}
                            onRemove={(id) => {
                                const next = selectedSkills.filter((item) => item.id !== id);
                                setSelectedSkills(next);
                                if (sessionId) {
                                    void updateAgentSessionSkills({ sessionId, skillIds: next.map((item) => item.id) }).catch(() => undefined);
                                }
                            }}
                        />
                        {selectedAction ? (
                            <span
                                className="inline-flex max-w-[230px] items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                                style={{
                                    background: "color-mix(in srgb, #f59e0b 16%, transparent)",
                                    color: "#f59e0b",
                                }}
                            >
                                <Wand2 className="size-3 shrink-0" />
                                <span className="truncate">
                                    {selectedActionLabel} · 按 Token 实时结算
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setSelectedAction("")}
                                    className="cursor-pointer opacity-75 hover:opacity-100"
                                    title="退出动作模式，切回自由对话"
                                    aria-label="退出动作模式"
                                >
                                    <X className="size-3" />
                                </button>
                            </span>
                        ) : quickActionOptions.length > 0 ? (
                            quickActionOptions.slice(0, 2).map((item) => (
                                <button
                                    key={item.value}
                                    type="button"
                                    onClick={() => setSelectedAction(item.value)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]!"
                                >
                                    <Wand2 className="size-3 shrink-0 opacity-70" />
                                    <span className="truncate">{item.label}</span>
                                </button>
                            ))
                        ) : (
                            (NOVEL_QUICK_PROMPTS[section] || []).map((item) => (
                                <button
                                    key={item.label}
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleSendChat(item.prompt)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]! disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    <Sparkles className="size-3 shrink-0 opacity-70" />
                                    <span className="truncate">{item.label}</span>
                                </button>
                            ))
                        )}
                    </>
                }
                extraBar={
                    selectedAction && (showDurationBudget || selectedActionBlockedReason) ? (
                        <div className="space-y-1.5">
                            {showDurationBudget ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-[var(--studio-muted)]">单集时长</span>
                                    <InputNumber
                                        size="small"
                                        className="w-24!"
                                        min={30}
                                        max={600}
                                        step={15}
                                        suffix={translate("script.secondsUnit")}
                                        value={episodeDurationSeconds}
                                        onChange={(value) => value && setEpisodeDurationSeconds(value)}
                                    />
                                    {([60, 120, 180] as const).map((preset) => (
                                        <Button
                                            key={preset}
                                            size="small"
                                            type={episodeDurationSeconds === preset ? "primary" : "default"}
                                            onClick={() => setEpisodeDurationSeconds(preset)}
                                        >
                                            {preset === 60 ? translate("script.episodeDurationPreset1Min") : preset === 120 ? translate("script.episodeDurationPreset2Min") : translate("script.episodeDurationPreset3Min")}
                                        </Button>
                                    ))}
                                </div>
                            ) : null}
                            {selectedActionBlockedReason ? (
                                <Alert type="warning" showIcon title={selectedActionBlockedReason} className="text-xs" />
                            ) : null}
                        </div>
                    ) : undefined
                }
                leftControls={
                    <div className="flex items-center gap-1">
                        <AgentSkillSelector
                            skillOptions={skillOptions}
                            selectedSkills={selectedSkills}
                            loading={skillLoading}
                            disabled={isBusy}
                            defaultImportTargetType="general"
                            onChange={(next) => {
                                setSelectedSkills(next);
                                if (sessionId) {
                                    void updateAgentSessionSkills({ sessionId, skillIds: next.map((item) => item.id) }).catch(() => undefined);
                                }
                            }}
                            onRefreshSkills={refreshSkills}
                        />
                        {options.length > 0 ? (
                            <Popover
                                trigger="click"
                                placement="topLeft"
                                open={actionsPopoverOpen}
                                onOpenChange={setActionsPopoverOpen}
                                content={renderActionMenuContent()}
                            >
                                <Tooltip title={`全部动作 (${options.length})`}>
                                    <button
                                        type="button"
                                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 @[325px]:px-2 text-xs! transition-opacity hover:opacity-100 opacity-85"
                                        style={{
                                            color: selectedAction ? "var(--studio-ink)" : "var(--studio-muted)",
                                            background: selectedAction ? "color-mix(in srgb, var(--studio-ink) 10%, transparent)" : "transparent",
                                        }}
                                        aria-label={`全部动作 (${options.length})`}
                                    >
                                        <SlidersHorizontal className="size-3.5" />
                                        <span className="hidden @[325px]:inline">动作 ({options.length})</span>
                                    </button>
                                </Tooltip>
                            </Popover>
                        ) : null}
                    </div>
                }
                contextUsage={contextUsage}
                rightControls={
                    <ModelPicker
                        config={config}
                        value={model}
                        onChange={setModel}
                        capability="text"
                        showChannel={false}
                        collapseToIconWhenNarrow
                        placeholder={translate("canvas.selectTextModel")}
                    />
                }
            />

            {/* 草稿差异预览与应用弹窗（左右双栏对照视图） */}
            <Modal
                width={1080}
                title={translate("script.aiDraftChanges")}
                open={Boolean(preview)}
                mask={{ closable: !runningDraft }}
                onCancel={() => setPreview(null)}
                styles={{ body: { maxHeight: "74vh", overflowY: "auto" } }}
                footer={
                    <div className="flex justify-end gap-2">
                        <Button onClick={() => setPreview(null)}>{translate("script.reviewLater")}</Button>
                        <Button
                            type="primary"
                            icon={<Check className="size-4" />}
                            disabled={Boolean(preview && isScriptAiDraftStale(preview, project.revision))}
                            loading={runningDraft}
                            onClick={() => void applyDraft()}
                        >
                            {translate("script.apply")}
                        </Button>
                    </div>
                }
            >
                {preview ? (
                    <div>
                        {isScriptAiDraftStale(preview, project.revision) ? (
                            <Alert
                                type="warning"
                                showIcon
                                title={translate("script.projectContentHasChanged")}
                                description={translate("script.thisDraftIsBasedOnAnOlderRevisionAndCannot")}
                                className="mb-4"
                            />
                        ) : null}
                        {directionCandidates.length ? (
                            <div className="mb-4 grid gap-2 md:grid-cols-3">
                                {directionCandidates.map((candidate, index) => {
                                    const active = selectedDirectionIndex === index;
                                    return (
                                        <button
                                            key={index}
                                            type="button"
                                            className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                                                active
                                                    ? "border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)]/50"
                                                    : "border-[var(--studio-line)] hover:border-[var(--studio-primary-line)]"
                                            }`}
                                            onClick={() => {
                                                const next = { ...(livePreviewDraftData || preview.draftData), selectedIndex: index };
                                                setDraftJson(JSON.stringify(next, null, 2));
                                            }}
                                        >
                                            <strong className="text-sm text-[var(--studio-ink)]">
                                                {String(candidate.name || translate("script.directionCount", { value0: index + 1 }))}
                                            </strong>
                                            <p className="mt-2 text-xs leading-5 text-[var(--studio-muted)]">
                                                {String(candidate.logline || "")}
                                            </p>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                        <ScriptDraftDiffView
                            sourceData={preview.sourceData}
                            draftData={livePreviewDraftData || preview.draftData}
                            characters={project.characters}
                            locations={project.locations}
                            onUpdateDraftData={(next) => setDraftJson(JSON.stringify(next, null, 2))}
                        />
                        <Collapse
                            size="small"
                            className="mt-4"
                            items={[{
                                key: "json",
                                label: translate("script.advancedEditingRawJson"),
                                children: (
                                    <div className="grid gap-4 md:grid-cols-2">
                                        <label className="block text-sm font-medium text-[var(--studio-text)]">
                                            {translate("script.before")}
                                            <Input.TextArea className="mt-2 font-mono text-xs" rows={22} readOnly value={JSON.stringify(preview.sourceData, null, 2)} />
                                        </label>
                                        <label className="block text-sm font-medium text-[var(--studio-text)]">
                                            {translate("script.aiDraftEditable")}
                                            <Input.TextArea className="mt-2 font-mono text-xs" rows={22} value={draftJson} onChange={(event) => setDraftJson(event.target.value)} />
                                        </label>
                                    </div>
                                ),
                            }]}
                        />
                    </div>
                ) : null}
            </Modal>
        </aside>
    );
}
