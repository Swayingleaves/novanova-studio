"use client";
import { ShareResultButton } from "@/features/shared-work/components/share-result-button";
import { formatConversationTime, formatThreadSectionLabel, renderGenerationStyleSnapshots } from "@/features/generation/components/creation-thread-format";
import { useGenerationShareSources } from "@/features/shared-work/use-generation-share-sources";
import { useInsufficientCreditsPrompt } from "@/features/credits/use-insufficient-credits-prompt";
import { showInsufficientCredits } from "@/features/credits/insufficient-credits";

import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

import type { CreditAmount } from "@/shared/lib/credit-amounts";

import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { AudioLines, BookOpen, Cloud, CloudUpload, Download, FolderPlus, Cog, HelpCircle, Link2, LoaderCircle, Play, RefreshCw, Sparkles, Upload, VideoIcon } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Image, Input, Modal, Tag, Tooltip, Typography } from "antd";
import { nanoid } from "nanoid";

import { bindPendingVideoSize, renderPendingVideoToolCall, VideoGeneratingCard } from "./components/pending-video-tool-call";
import { renderPendingImageToolCall } from "@/app/(user)/image/components/pending-image-tool-call";
import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { modelCreditRequirement, useModelCreditBalance } from "@/features/team/credit-balance";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import type { AgentAttachment } from "@/services/api/canvas-agent";
import { CreationWorkspace } from "@/features/generation/components/creation-workspace";
import { FirstLastFrameUploader } from "@/features/generation/components/first-last-frame-uploader";
import { RecentReferenceAssetPicker } from "@/features/generation/components/recent-reference-asset-picker";
import { ImageSettingsPanel } from "@/features/generation/components/image-settings-panel";
import { MEDIA_FALLBACK_IMAGE, MediaPreview, useMediaFallback } from "@/features/generation/components/media-fallback";
import { useVideoListCover, VideoListCover } from "@/features/generation/components/video-list-cover";
import { createAndSaveVideoListCover } from "@/features/generation/lib/video-list-cover";
import { sizeFromAspectRatio, VideoSettingsPanel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@/features/generation/components/video-settings-panel";
import { videoAudioParameter } from "@/features/generation/lib/video-audio";
import type { CreationComposerAction, CreationConversationItem, CreationReferenceChip, CreationStyleOption, CreationThreadRound, CreationThreadSection } from "@/features/generation/components/creation-workspace-types";
import { requiresSeedanceFrameRatio, seedanceReferenceLabel, SEEDANCE_REFERENCE_LIMITS } from "@/features/generation/lib/seedance-video";
import { audioSupportedModesForVideoModel, readVideoGenerationConstraintIssue, readVideoModelConfiguration, videoModelSupportsAudioInMode } from "@/features/generation/lib/video-generation-constraints";
import { probeVideoDurationSeconds, readVideoDurationRange } from "@/features/generation/lib/video-duration";
import { formatBytes, formatDuration } from "@/features/generation/lib/image-utils";
import { formatVideoGenerationSettingsSummary } from "@/features/generation/lib/generation-settings-summary";
import {
    findEmptyFirstLastFrameSlots,
    normalizeReferencesForFirstLastFrame,
    readFirstLastFrameSlots,
    setFirstLastFrameSlot,
    type FirstLastFrameSlotKey,
} from "@/features/generation/lib/first-last-frame-slots";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/features/generation/types/media";
import { PromptSelectDialog } from "@/features/prompts/components/prompt-select-dialog";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { isModelActualCostSettlement } from "@/features/settings/lib/model-picker-groups";
import { useConfigStore, useEffectiveConfig, type AiConfig, type VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import { resolveMediaStorageInfo, resolveMediaUrl, uploadMediaFile } from "@/features/storage/services/file-storage";
import { isTemporaryMediaItem } from "@/features/storage/storage-quota-notice";
import { downloadMedia } from "@/features/storage/services/media-download";
import { createMediaDownloadFileName } from "@/features/storage/services/media-download-name";
import { resolveImageUrl, uploadImage } from "@/features/storage/services/image-storage";
import { isAudioFile, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { uploadRemoteObjectToStorage } from "@/features/storage/services/object-storage";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import { useHomepageCreationDraft } from "@/features/homepage/hooks/use-homepage-creation-draft";
import { consumeHomepageCreationHandoff, peekHomepageCreationHandoff } from "@/features/homepage/lib/homepage-creation-handoff";
import { useSkillCreationHandoff } from "@/features/skill-market/hooks/use-skill-creation-handoff";
import { consumeSkillCreationHandoff, peekSkillCreationHandoff, skillMarketKickoff } from "@/features/skill-market/lib/skill-creation-handoff";
import { ASK_USER_MODEL_CONFIG, CONTINUE_AFTER_MODEL_CONFIG, MODEL_CONFIG_CONFIRMED_MESSAGE } from "@/features/skill-market/lib/skill-prompt-actions";
import { clearResumedSkillConversation, skillOptionFromSnapshot, writeResumedSkillConversation } from "@/features/skill-market/lib/skill-conversation-resume";
import { clearInitialPromptFromLocation, readInitialPromptFromLocation } from "@/shared/lib/initial-prompt";
import { clearNewConversationDraft, loadNewConversationDraft, peekNewConversationDraft, sanitizeDraftReferences, saveNewConversationDraft } from "@/features/generation/lib/new-conversation-draft";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { useAgentChatSSE } from "@/features/chat/use-agent-chat-sse";
import { useModelConfigurationGuard } from "@/features/settings/hooks/use-model-configuration-guard";
import { useAgentThinking } from "@/features/chat/use-agent-thinking";
import type { AgentActivityState, ChatAttachment, ChatMessageItem, ToolCallState } from "@/features/chat/types";
import { buildChatThreadSection } from "@/features/generation/components/chat-thread-section";
import { chatAttachmentsToMentionReferences, PromptMentionText } from "@/features/generation/components/prompt-mention-text";
import { ChoiceGroup, ChoiceHistoryBar } from "@/features/generation/components/creation-message-thread";
import { ResultDetailDialog, type ResultDetail } from "@/features/generation/components/result-detail-dialog";
import {
    createToolExecutionActivity,
    finishRoundAgentActivities,
    finishRunningAgentActivities,
    mergePlanTaskActivityMessage,
    normalizeHistoricalAgentActivities,
    updateAgentActivityMessage,
    upsertAgentActivityMessage,
} from "@/features/generation/components/agent-activity";
import { hasPendingVideoConversation } from "@/features/generation/lib/generation-conversation-recovery";
import { useGenerationConversations } from "@/features/generation/hooks/use-generation-conversations";
import { getGenerationConversationStatus, hasRunningGeneration, type GenerationLogStatusFields } from "@/features/generation/lib/generation-log-status";
import { selectVideoGenerationAttachments } from "@/features/generation/lib/generation-retry";
import { audioReferenceAttachments, imageReferenceAttachments, referenceMediaType, referenceMediaUrl, videoReferenceAttachments } from "@/features/generation/lib/reference-attachments";
import { usePromptOptimization } from "@/features/generation/hooks/use-prompt-optimization";
import { useCreationMode } from "@/features/generation/hooks/use-creation-mode";
import { isComposerComponentEnabled } from "@/features/generation/lib/creation-composer-config";
import { useCreationComposerModuleConfig } from "@/features/generation/stores/use-creation-composer-config-store";
import type { CreationMode } from "@/features/generation/lib/creation-mode-preference";
import { useRecentReferenceAssets } from "@/features/generation/hooks/use-recent-reference-assets";
import type { RecentReferenceAsset } from "@/features/generation/lib/recent-reference-assets";
import { reconcileImageMentions, type PromptImageReference } from "@/features/generation/lib/image-reference-mentions";
import { saveVideoLastUsedSettings, type VideoLastUsedSettings } from "@/features/generation/lib/last-used-generation-settings";
import { resolveDefaultVideoConversationSettings, resolveVideoConversationSettings, type RestoredVideoConversationSettings } from "@/features/generation/lib/conversation-settings-restore";
import { formatGenerationStyleMessage } from "@/features/generation/lib/style-command";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { availableVideoModelsForMode, quoteVideoGeneration, readVideoModelBillingConfiguration, reconcileVideoSettingsForModel, resolveBuiltinVideoReferenceLimits, resolveVideoModeForInput, videoGenerationReferenceIssue } from "@/features/generation/lib/video-billing";
import { requestCreditCost, ResultCreditCostBadge } from "@/features/generation/constants/credits";
import { normalizeChargedCredits, splitChargedCredits } from "@/features/generation/lib/result-credits";
import { cancelAiTasksWithRefundPolicy, runCancelWithProviderRequestPolicy } from "@/features/generation/lib/cancel-provider-generation";
import { getAgentSessionSkills, getAgentSessionState, updateAgentSessionSkills, type AgentTimelineItem, type SuspendedQuestionPayload } from "@/services/api/canvas-agent";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { AgentQuestionCard } from "@/shared/components/agent-question-card";
import { attachAskUserEchoesToRounds, buildAnsweredAskUserTimelineItem, injectAskUserEchoesIntoHistoryMessages, readAskUserCallId } from "@/shared/lib/agent-question-echo";
import { mergeTimelineItems } from "@/shared/lib/agent-timeline";
import { getAiTaskPollingIntervalMilliseconds, quoteVideoWorkflow as quoteVideoWorkflowOnServer, waitAiTask, type ServerVideoWorkflowQuote, type ServerVideoWorkflowStageQuote } from "@/services/api/server-ai-task";
import { listGenerationStyles, listSkills, type GenerationStyleSnapshot, type SkillOption } from "@/services/api/server-content";
import { deleteGenerationLogs, getAgentSessionHistory, markGenerationLogViewed, renameGenerationLogTitle } from "@/services/api/server-media";
import { findLatestPlayableVideo, hasPlayableVideoUrl } from "./video-display";
import { PoseWhitemodelCard } from "@/features/whitemodel/pose-whitemodel-card";
import { RequeryFailedTaskButton } from "@/features/ai-task/requery-failed-task-button";

type GeneratedVideo = {
    id: string;
    url: string;
    sourceUrl?: string;
    storageKey: string;
    durationMs: number;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
    objectStorage?: ObjectStorageFile;
};

type GenerationResult = {
    id: string;
    taskId?: string;
    status: "pending" | "running" | "success" | "failed" | "canceled";
    canRequery?: boolean;
    progress?: number;
    video?: GeneratedVideo;
    error?: string;
    chargedCredits?: string;
    imagePassCovered?: boolean;
};

type WorkflowOutput = {
    id?: string;
    role?: string;
    taskId?: string;
    taskType?: "image" | "video" | string;
    url?: string;
    sourceUrl?: string;
    storageKey?: string;
    key?: string;
    mimeType?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    bytes?: number;
    objectStorage?: ObjectStorageFile;
    chargedCredits?: string;
    imagePassCovered?: boolean;
};

type WorkflowStage = {
    role: string;
    displayName: string;
    planTaskId: string;
    taskId?: string;
    status: "pending" | "running" | "success" | "failed" | "canceled" | "skipped";
    progress?: number;
    outputs?: WorkflowOutput[];
    error?: string;
    blocking?: boolean;
    chargedCredits?: string;
    imagePassCovered?: boolean;
};

type WorkflowTaskSnapshot = {
    planTaskId?: string;
    taskId?: string;
    role?: string;
    status?: string;
};

type RoundConfig = Pick<AiConfig, "model" | "videoModel" | "size" | "vquality" | "videoSeconds" | "videoWatermark"> & {
    imageModel?: string;
    videoGenerationMode?: AiConfig["videoGenerationMode"];
    /** 生成音频：待生成轮次记作 videoAudio，任务参数记作 generateAudio。 */
    videoAudio?: boolean | string;
    generateAudio?: boolean | string;
    resolution?: string;
    seconds?: string | number;
    watermark?: boolean | string;
    imageSize?: string;
    imageResolution?: string;
    imageQuality?: string;
};

/** 工作流草案轮的图片参数选择：按草案轮次ID绑定，每轮重新选择。 */
type WorkflowImageSelection = {
    roundId: string;
    imageModel: string;
    size: string;
    quality: string;
    imageResolution: string;
};

/** 工作流图片确认轮的视频参数选择：按图片确认轮次ID绑定，确认生成视频前必须显式确认比例/清晰度/时长。 */
type WorkflowVideoSelection = {
    roundId: string;
    size: string;
    resolution: string;
    seconds: string;
};

type Round = {
    id: string;
    prompt: string;
    generationPrompt?: string;
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    /** 生成该轮时用户选择的技能快照 */
    skill?: { id: number; name: string; targetType: string } | null;
    /** 对话轮次中系统提供的选项（历史只读展示，不可再点击） */
    choices?: { label: string; value: string; multiple?: boolean; action?: string }[];
    references: ReferenceImage[];
    videoReferences: ReferenceVideo[];
    audioReferences?: ReferenceAudio[];
    config: RoundConfig;
    /** 纯对话轮次（技能引导/澄清问答）无生成结果，可为空 */
    assistantText?: string;
    result?: GenerationResult;
    workflowType?: string;
    workflowStatus?: string;
    draftedPrompts?: Record<string, string>;
    stages?: WorkflowStage[];
    tasks?: WorkflowTaskSnapshot[];
    outputs?: WorkflowOutput[];
    error?: string;
    createdAt: number;
    activities?: AgentActivityState[];
};

type Conversation = GenerationLogStatusFields & {
    id: string;
    title: string;
    rounds: Round[];
    createdAt: number;
    updatedAt: number;
};

export default function VideoPage() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uploadChoiceInputRef = useRef<HTMLInputElement>(null);
    const localVideoFilesRef = useRef<Map<string, File>>(new Map());
    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const configHydrated = useConfigStore((state) => state.hydrated);
    const userId = useUserStore((state) => state.user?.id);
    const creditBalance = useModelCreditBalance("video");
    const addAsset = useAssetStore((state) => state.addAsset);
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const theme = canvasThemes[resolvedTheme];
    const { optimizingOperationId, optimizePrompt } = usePromptOptimization();
    const ensureModelConfiguration = useModelConfigurationGuard();
    const { recentReferenceAssets, recordRecentReferenceAsset } = useRecentReferenceAssets(userId);
    const isPromptOptimizing = optimizingOperationId === "video-page";

    const [activeId, setActiveId] = useState<string | null>(null);
    const activeIdRef = useRef(activeId);
    const { conversations, setConversations, conversationsRef, refreshConversations, loadMoreConversations, conversationsLoading, hasMoreConversations, conversationsError, retryConversations } = useGenerationConversations("video", userId, activeIdRef, normalizeConversation);
    useGenerationShareSources(conversations, "video");
    const [conversationHistory, setConversationHistory] = useState<{ id: string; messages: ChatMessageItem[]; loading: boolean; error: string } | null>(null);
    const historyRequestVersion = useRef(0);
    const [prompt, setPrompt] = useState("");
    const [styleOptions, setStyleOptions] = useState<CreationStyleOption[]>([]);
    const [selectedStyles, setSelectedStyles] = useState<CreationStyleOption[]>([]);
    const [styleLoading, setStyleLoading] = useState(false);
    const [styleError, setStyleError] = useState<string | null>(null);
    const [skillOptions, setSkillOptions] = useState<SkillOption[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<SkillOption[]>([]);
    const selectedSkill = useMemo(() => selectedSkills.find((item) => item.skillMode !== "rule") || null, [selectedSkills]);
    const setSelectedSkill = useCallback((skill: SkillOption | null) => {
        setSelectedSkills((current) =>
            skill
                ? [skill, ...current.filter((item) => item.skillMode === "rule" && item.id !== skill.id)]
                : current.filter((item) => item.skillMode === "rule"),
        );
    }, []);
    const [serverWorkflowQuote, setServerWorkflowQuote] = useState<ServerVideoWorkflowQuote | null>(null);
    const [workflowImageSelection, setWorkflowImageSelection] = useState<WorkflowImageSelection | null>(null);
    const [workflowVideoSelection, setWorkflowVideoSelection] = useState<WorkflowVideoSelection | null>(null);
    const [skillLoading, setSkillLoading] = useState(false);
    const [skillError, setSkillError] = useState<string | null>(null);
    const [references, setReferences] = useState<ReferenceImage[]>([]);
    const [videoReferences, setVideoReferences] = useState<ReferenceVideo[]>([]);
    const [audioReferences, setAudioReferences] = useState<ReferenceAudio[]>([]);
    const [uploadingReferenceIds, setUploadingReferenceIds] = useState<string[]>([]);
    const [upscaleDetectedSeconds, setUpscaleDetectedSeconds] = useState<number | null>(null);
    const isFirstLastFrameMode = config.videoGenerationMode === "first-last-frame-to-video" && !selectedSkill?.workflowType;
    const firstLastFrameSupportsAudio = isFirstLastFrameMode && videoModelSupportsAudioInMode(effectiveConfig, effectiveConfig.videoModel || effectiveConfig.model, "first-last-frame-to-video");
    const firstLastFrameSlots = useMemo(() => readFirstLastFrameSlots(references), [references]);
    const recentImageAssets = useMemo(() => recentReferenceAssets.filter((asset) => asset.kind === "image"), [recentReferenceAssets]);
    useEffect(() => {
        if (!isFirstLastFrameMode) return;
        if (videoReferences.length) setVideoReferences([]);
        if (audioReferences.length && !firstLastFrameSupportsAudio) setAudioReferences([]);
        setReferences((current) => {
            const normalized = normalizeReferencesForFirstLastFrame(current);
            const changed =
                normalized.length !== current.length ||
                normalized.some((item, index) => item.id !== current[index]?.id || item.frameRole !== current[index]?.frameRole);
            return changed ? normalized : current;
        });
    }, [isFirstLastFrameMode, firstLastFrameSupportsAudio, videoReferences.length, audioReferences.length]);
    const uploadFirstLastFrameFile = async (slot: FirstLastFrameSlotKey, file: File): Promise<ReferenceImage | null> => {
        if (!file.type.startsWith("image/")) {
            message.warning(translate("video.firstLastFrameImagesOnly"));
            return null;
        }
        if (file.size > SEEDANCE_REFERENCE_LIMITS.imageMaxBytes) {
            message.warning(translate("video.referenceImagesOver30MBIgnored"));
            return null;
        }
        const placeholder: ReferenceImage = {
            id: nanoid(),
            name: file.name,
            type: file.type,
            dataUrl: URL.createObjectURL(file),
            frameRole: slot,
        };
        setReferences((current) => setFirstLastFrameSlot(current, slot, placeholder));
        setUploadingReferenceIds((current) => [...current, placeholder.id]);
        try {
            const image = await uploadImage(file);
            recordRecentReferenceAsset({ kind: "image", url: image.objectStorage?.url || image.url, storageKey: image.storageKey, name: file.name });
            const uploadedReference: ReferenceImage = {
                ...placeholder,
                type: image.mimeType,
                dataUrl: image.url,
                storageKey: image.storageKey,
                objectStorage: image.objectStorage,
                frameRole: slot,
            };
            setReferences((current) => current.map((reference) => (reference.id === placeholder.id ? uploadedReference : reference)));
            return uploadedReference;
        } catch (error) {
            setReferences((current) => current.filter((reference) => reference.id !== placeholder.id));
            message.error(error instanceof Error ? error.message : translate("video.failedToUploadReference", { value0: placeholder.name }));
            return null;
        } finally {
            URL.revokeObjectURL(placeholder.dataUrl);
            setUploadingReferenceIds((current) => current.filter((id) => id !== placeholder.id));
        }
    };
    const selectRecentFirstLastFrame = (slot: FirstLastFrameSlotKey, asset: RecentReferenceAsset) => {
        if (asset.kind !== "image") {
            message.warning(translate("video.firstLastFrameImagesOnly"));
            return;
        }
        setReferences((current) =>
            setFirstLastFrameSlot(current, slot, {
                id: nanoid(),
                name: asset.name || translate("video.recentReferenceImages"),
                type: "image/*",
                dataUrl: asset.url,
                storageKey: asset.storageKey,
                frameRole: slot,
            }),
        );
    };
    const removeFirstLastFrame = (slot: FirstLastFrameSlotKey) => {
        setReferences((current) => setFirstLastFrameSlot(current, slot, null));
    };
    const newDraftHydratedRef = useRef(false);
    const { mode: creationMode, changeMode: changeCreationMode } = useCreationMode("video");
    const composerConfig = useCreationComposerModuleConfig("video");
    const composerStyleEnabled = isComposerComponentEnabled(composerConfig, "style");
    const composerSkillEnabled = isComposerComponentEnabled(composerConfig, "skill");
    const effectiveSelectedStyles = composerStyleEnabled && creationMode !== "chat" ? selectedStyles : [];
    const effectiveSelectedSkills = (composerSkillEnabled || Boolean(activeId)) && creationMode !== "chat" ? selectedSkills : [];
    const effectiveSelectedSkill = effectiveSelectedSkills.find((item) => item.skillMode !== "rule") || null;
    const [skillMarketTaskActive, setSkillMarketTaskActive] = useState(false);
    const skillTaskLockedRef = useRef(false);
    // Chat 模式不走 Agent 规划，风格与技能都不参与生成，切换时清空避免残留
    const handleCreationModeChange = (nextMode: CreationMode) => {
        if (skillTaskLockedRef.current && nextMode === "chat") return;
        if (nextMode === "chat") {
            setSelectedStyles([]);
            setSelectedSkills([]);
            clearResumedSkillConversation("video");
        }
        changeCreationMode(nextMode);
    };
    const imageReferences = useMemo<PromptImageReference[]>(() => references.map((reference, index) => ({
        id: reference.id,
        name: reference.name,
        label: seedanceReferenceLabel("image", index),
        previewUrl: reference.dataUrl,
        ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
        kind: "image",
        disabled: uploadingReferenceIds.includes(reference.id),
    })), [references, uploadingReferenceIds, translate.locale]);
    // 参考视频同样参与 @ 引用；编号跳过不可播放的视频，与上方素材 chip 保持一致。
    const videoMentionReferences = useMemo<PromptImageReference[]>(() => videoReferences
        .filter((reference) => hasPlayableVideoUrl(reference.url))
        .map((reference, index) => ({
            id: reference.id,
            name: reference.name,
            label: seedanceReferenceLabel("video", index),
            previewUrl: reference.url,
            ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
            kind: "video",
            disabled: uploadingReferenceIds.includes(reference.id),
        })), [videoReferences, uploadingReferenceIds, translate.locale]);
    // 参考音频同样参与 @ 引用，编号与上方素材 chip 保持一致。
    const audioMentionReferences = useMemo<PromptImageReference[]>(() => audioReferences.map((reference, index) => ({
        id: reference.id,
        name: reference.name,
        label: seedanceReferenceLabel("audio", index),
        previewUrl: reference.url,
        ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
        kind: "audio",
        disabled: uploadingReferenceIds.includes(reference.id),
    })), [audioReferences, uploadingReferenceIds, translate.locale]);
    const promptReferences = useMemo(() => [...imageReferences, ...videoMentionReferences, ...audioMentionReferences], [imageReferences, videoMentionReferences, audioMentionReferences]);
    const previousImageReferencesRef = useRef<PromptImageReference[]>([]);

    useEffect(() => {
        const previous = previousImageReferencesRef.current;
        previousImageReferencesRef.current = promptReferences;
        const currentLabels = new Map(promptReferences.map((reference) => [reference.id, reference.label]));
        if (!previous.some((reference) => currentLabels.get(reference.id) !== reference.label)) return;
        // 素材删除、上传失败或语言切换后，按素材标识更新编号，避免引用指向其他素材。
        setPrompt((current) => reconcileImageMentions(current, previous, promptReferences));
    }, [promptReferences]);
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [videoChoicePickerOpen, setVideoChoicePickerOpen] = useState(false);
    const [poseWhitemodelJobs, setPoseWhitemodelJobs] = useState<
        Record<string, { source: File | string; videoName: string; previewVideoUrl: string }>
    >({});
    const [durationContinueReady, setDurationContinueReady] = useState(false);
    const [durationContinuePrompt, setDurationContinuePrompt] = useState("");
    const durationAdjustPendingRef = useRef(false);
    const [modelConfigContinueReady, setModelConfigContinueReady] = useState(false);
    const [modelConfigRoundId, setModelConfigRoundId] = useState("");
    const modelConfigPendingRef = useRef(false);
    const initialDefaultsAppliedRef = useRef(false);
    const restoredConversationIdRef = useRef<string | null>(null);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [promptEditDialogOpen, setPromptEditDialogOpen] = useState(false);
    const [promptEditValue, setPromptEditValue] = useState({ firstFrame: "", lastFrame: "", video: "" });
    const [promptEditMode, setPromptEditMode] = useState<"single" | "three">("single");
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [resultDetail, setResultDetail] = useState<ResultDetail | null>(null);
    const [uploadingObjectStorageId, setUploadingObjectStorageId] = useState("");
    const [managementMode, setManagementMode] = useState(false);
    const [pendingStopping, setPendingStopping] = useState(false);
    const initialPromptAppliedRef = useRef(false);
    const homepageStartedRef = useRef(false);
    const homepageDraft = useHomepageCreationDraft("video");
    const skillHandoff = useSkillCreationHandoff("video");
    const skillHandoffAppliedRef = useRef(false);
    const skillHandoffStartedRef = useRef(false);
    const skillMarketEntryRef = useRef(false);
    if (skillHandoff || peekSkillCreationHandoff("video")) skillMarketEntryRef.current = true;
    const [homepageReady, setHomepageReady] = useState(false);
    const [focusInitialPrompt, setFocusInitialPrompt] = useState(false);

    useEffect(() => {
        if (initialPromptAppliedRef.current) return;
        const initialPrompt = readInitialPromptFromLocation();
        if (!initialPrompt) return;
        initialPromptAppliedRef.current = true;
        setPrompt(initialPrompt);
        setFocusInitialPrompt(true);
        clearInitialPromptFromLocation();
    }, []);

    useEffect(() => {
        let active = true;
        newDraftHydratedRef.current = false;
        void loadNewConversationDraft("video", userId).then((draft) => {
            if (!active) return;
            newDraftHydratedRef.current = true;
            if (!draft || activeIdRef.current || chatMessagesRef.current.length > 0 || homepageDraft || skillHandoff || initialPromptAppliedRef.current) return;
            setPrompt(draft.prompt);
            setReferences(draft.references);
            setVideoReferences(draft.videoReferences || []);
            setAudioReferences(draft.audioReferences || []);
        });
        return () => {
            active = false;
        };
    }, [userId, homepageDraft, skillHandoff]);

    useEffect(() => {
        if (!homepageDraft) return;
        setPrompt(homepageDraft.prompt);
        setReferences(homepageDraft.images);
        setVideoReferences(homepageDraft.videos);
        setSelectedStyles(homepageDraft.creationMode === "chat" ? [] : homepageDraft.styles);
        setSelectedSkills(
            homepageDraft.creationMode === "chat"
                ? []
                : homepageDraft.skills?.length
                  ? homepageDraft.skills
                  : homepageDraft.skill
                    ? [homepageDraft.skill]
                    : [],
        );
        changeCreationMode(homepageDraft.creationMode);
        setFocusInitialPrompt(true);
        setHomepageReady(true);
    }, [homepageDraft, changeCreationMode]);

    useEffect(() => {
        if (!skillHandoff || skillHandoffAppliedRef.current) return;
        skillHandoffAppliedRef.current = true;
        // 技能市场的「去创作」每次都新开对话，不接着上次的技能会话。
        clearResumedSkillConversation("video");
        restoredConversationIdRef.current = null;
        initialDefaultsAppliedRef.current = false;
        activeIdRef.current = null;
        setActiveId(null);
        setChatMessages([]);
        chatMessagesRef.current = [];
        setLastConversationAttachments([]);
        setToolCalls([]);
        toolCallsRef.current = [];
        resetThinkings();
        setStreamingText(null);
        streamingTextRef.current = null;
        clearDurationContinue();
        clearModelConfigContinue();
        resetSession();
        setLastConversationAttachments([]);
        setReferences([]);
        setVideoReferences([]);
        setSelectedSkill(skillHandoff.skill);
        setSkillMarketTaskActive(true);
        changeCreationMode("agent");
        setPrompt(skillMarketKickoff(skillHandoff.skill.name));
        setFocusInitialPrompt(true);
        updateVideoSettings("videoGenerationMode", "text-to-video");
    }, [skillHandoff, changeCreationMode]);

    useEffect(() => {
        if (!activeId || !selectedSkill) return;
        writeResumedSkillConversation("video", { sessionId: activeId, skill: selectedSkill });
    }, [activeId, selectedSkill]);

    useEffect(() => {
        if (!selectedSkill) return;
        const full = skillOptions.find((skill) => skill.id === selectedSkill.id);
        if (!full || (full.workflowType === selectedSkill.workflowType && full.aspectRatio === selectedSkill.aspectRatio && full.description === selectedSkill.description && full.coverUrl === selectedSkill.coverUrl)) return;
        setSelectedSkill(full);
    }, [skillOptions, selectedSkill]);

    useEffect(() => {
        let cancelled = false;
        setStyleLoading(true);
        setStyleError(null);
        void listGenerationStyles("video")
            .then((result) => {
                if (!cancelled) setStyleOptions(result.styles);
            })
            .catch((error) => {
                if (!cancelled) setStyleError(error instanceof Error ? error.message : translate("video.failedToLoadVideoStyles"));
            })
            .finally(() => {
                if (!cancelled) setStyleLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [message]);

    const refreshSkills = useCallback(async () => {
        setSkillLoading(true);
        setSkillError(null);
        try {
            const result = await listSkills("video");
            setSkillOptions(result.skills);
        } catch (error) {
            setSkillError(error instanceof Error ? error.message : translate("video.failedToLoadSkills"));
        } finally {
            setSkillLoading(false);
        }
    }, []);

    useEffect(() => {
        void refreshSkills();
    }, [refreshSkills]);

    const handleSkillsChange = useCallback(
        (next: SkillOption[]) => {
            setSelectedSkills(next);
            if (!next.some((item) => item.skillMode !== "rule")) {
                clearResumedSkillConversation("video");
            }
            if (activeIdRef.current) {
                void updateAgentSessionSkills({
                    sessionId: activeIdRef.current,
                    entrySource: "videoPage",
                    skillIds: next.map((item) => item.id),
                }).catch(() => undefined);
            }
        },
        [],
    );

    const manualModeLockedRef = useRef(false);
    const prevReferenceTotalRef = useRef(0);
    const inputSnapshotRef = useRef({ imageCount: 0, videoCount: 0, audioCount: 0, hasText: false, hasInheritedReferences: false });

    const applyVideoConversationSettings = useCallback((settings: RestoredVideoConversationSettings) => {
        updateConfig("videoModel", settings.videoModel);
        updateConfig("videoGenerationMode", settings.videoGenerationMode);
        updateConfig("vquality", settings.vquality);
        updateConfig("size", settings.size);
        updateConfig("videoSeconds", settings.videoSeconds);
        updateConfig("videoWatermark", settings.videoWatermark);
        updateConfig("videoAudio", settings.videoAudio);
    }, [updateConfig]);

    const updateVideoSettings = useCallback((key: keyof VideoLastUsedSettings, value: string) => {
        updateConfig(key, value);
        void saveVideoLastUsedSettings({ [key]: value }).catch((error) => console.error("保存上次视频生成设置失败", error));
    }, [updateConfig]);

    const handleVideoSettingsChange = (key: keyof VideoLastUsedSettings, value: string) => {
        if (String(config[key]) !== value && key === "videoGenerationMode") {
            manualModeLockedRef.current = true;
        }
        updateVideoSettings(key, value);
    };

    /** 工作流图片面板的键映射到本轮草案的图片参数选择（count 不适用，固定单张）。 */
    const handleWorkflowImageSettingChange = (key: "quality" | "imageResolution" | "size" | "count", value: string) => {
        if (key === "count") return;
        if (key === "quality") updateWorkflowImageSelection({ quality: value });
        else if (key === "imageResolution") updateWorkflowImageSelection({ imageResolution: value });
        else updateWorkflowImageSelection({ size: value });
    };

    // Agent chat state
    const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
    // 记录当前对话最近一次随消息发出的参考素材，避免失败轮次尚未落库时无法在同对话直接重试或改词重发。
    const [lastConversationAttachments, setLastConversationAttachments] = useState<AgentAttachment[]>([]);

    useEffect(() => {
        if (!newDraftHydratedRef.current) return;
        if (activeId || chatMessages.length > 0 || homepageDraft || skillHandoff) return;
        void saveNewConversationDraft("video", userId, {
            prompt,
            references: sanitizeDraftReferences(references, uploadingReferenceIds),
            videoReferences: sanitizeDraftReferences(videoReferences, uploadingReferenceIds),
            audioReferences: sanitizeDraftReferences(audioReferences, uploadingReferenceIds),
        });
    }, [activeId, chatMessages.length, prompt, references, videoReferences, audioReferences, uploadingReferenceIds, userId, homepageDraft, skillHandoff]);
    const { completedThinkings, activeThinking, onThoughtDelta, onThoughtComplete, resetThinkings } = useAgentThinking();
    const [toolCalls, setToolCalls] = useState<ToolCallState[]>([]);
    const [streamingText, setStreamingText] = useState<{ messageId: string; text: string } | null>(null);
    const [pendingQuestion, setPendingQuestion] = useState<SuspendedQuestionPayload | null>(null);
    const [sessionTimeline, setSessionTimeline] = useState<AgentTimelineItem[]>([]);
    const [submittingQuestion, setSubmittingQuestion] = useState(false);
    const activeConversation = conversations.find((item) => item.id === activeId) || null;
    useEffect(() => {
        if (!configHydrated) return;
        if (!activeId) {
            if (!initialDefaultsAppliedRef.current && !homepageDraft && !homepageStartedRef.current && !peekHomepageCreationHandoff("video")) {
                initialDefaultsAppliedRef.current = true;
                applyVideoConversationSettings(resolveDefaultVideoConversationSettings(effectiveConfig));
            }
            return;
        }
        if (activeConversation && restoredConversationIdRef.current !== activeConversation.id) {
            restoredConversationIdRef.current = activeConversation.id;
            applyVideoConversationSettings(resolveVideoConversationSettings(activeConversation.rounds, effectiveConfig));
        }
    }, [configHydrated, activeId, activeConversation, effectiveConfig, homepageDraft, applyVideoConversationSettings]);
    const currentTaskUsesSkill = skillMarketTaskActive || chatMessages.some((message) => Boolean(message.skill)) || Boolean(activeConversation?.rounds.some((round) => round.skill));
    skillTaskLockedRef.current = currentTaskUsesSkill;
    useEffect(() => {
        if (!currentTaskUsesSkill || creationMode !== "chat") return;
        changeCreationMode("agent");
    }, [currentTaskUsesSkill, creationMode, changeCreationMode]);
    const latestRound = activeConversation?.rounds.at(-1);
    // 实时对话中的草案待确认轮：SSE 聊天区最后一条携带 choice 动作且含"确认生成"选项的助手消息。
    // 不依赖后端落库时序（saveClarificationRound 是异步落库，latestRound 可能尚未刷新），
    // 用户点"确认生成"的瞬间即用聊天区实时消息判定。
    const liveDraftChoiceRound = (() => {
        for (let index = chatMessages.length - 1; index >= 0; index--) {
            const message = chatMessages[index];
            if (message.role === "assistant") {
                return message.action?.type === "choice" && message.action.options?.some((option) => option.value === "确认生成") ? message : null;
            }
        }
        return null;
    })();
    // 实时对话中的图片待确认轮：最后一条携带 choice 动作且含"用这些图片生成视频"选项的助手消息。
    // 图片阶段完成后询问用户"用这些图片生成视频 / 修改提示词重新生成"。
    const liveImageConfirmChoiceRound = (() => {
        for (let index = chatMessages.length - 1; index >= 0; index--) {
            const message = chatMessages[index];
            if (message.role === "assistant") {
                return message.action?.type === "choice" && message.action.options?.some((option) => option.value === "用这些图片生成视频") ? message : null;
            }
        }
        return null;
    })();
    // 历史刷新场景兜底：最新落库轮次是 clarifying 且携带确认选项（刷新/切换会话后从记录恢复时命中）。
    const historyWorkflowChargingNext = Boolean(selectedSkill?.workflowType) && latestRound?.workflowStatus === "clarifying" && Boolean(latestRound.choices?.length);
    // 历史刷新场景兜底：最新落库轮次是图片待确认状态（刷新/切换会话后从记录恢复时命中）。
    const historyWorkflowImageConfirmNext = Boolean(selectedSkill?.workflowType) && latestRound?.workflowStatus === "image_pending_confirm" && Boolean(latestRound.choices?.length);
    // 工作流对话轮免费；仅当处于"草案待确认"（下一步可能确认生成并扣费）时才展示和校验报价。
    const isWhitemodelWorkflow = selectedSkill?.workflowType === "whitemodel-video";
    const workflowChargingNext = Boolean(selectedSkill?.workflowType) && !isWhitemodelWorkflow && (Boolean(liveDraftChoiceRound) || historyWorkflowChargingNext);
    // 图片阶段完成后的二次确认轮：下一步确认将生成视频并扣费，同样需要校验视频报价。
    const workflowImageConfirmNext = Boolean(selectedSkill?.workflowType) && (Boolean(liveImageConfirmChoiceRound) || historyWorkflowImageConfirmNext);
    // 草案轮绑定标识：实时对话用聊天消息 id，历史刷新场景用落库轮次 id
    const workflowDraftRoundId = liveDraftChoiceRound?.id ?? (historyWorkflowChargingNext ? (latestRound?.id ?? null) : null);
    // 草案轮的图片参数选择：按轮次绑定，每个草案轮重新选择；未显式选择时回退有效配置默认值（与卡片 UI 默认勾选一致）
    const activeWorkflowImageSelection = workflowDraftRoundId && workflowImageSelection?.roundId === workflowDraftRoundId ? workflowImageSelection : null;
    // 画质/清晰度/比例/模型：未显式点击时回退到有效配置默认值，避免默认勾选被误判为未选择。
    // 仅当模型也没有默认配置（effectiveConfig.imageModel 为空）时，才需要用户显式选择模型。
    const workflowImageModel = activeWorkflowImageSelection?.imageModel || effectiveConfig.imageModel || "";
    const workflowImageSize = activeWorkflowImageSelection?.size || effectiveConfig.size || "1:1";
    const workflowImageResolution = resolveSupportedImageResolution(
        effectiveConfig.modelCosts,
        workflowImageModel,
        activeWorkflowImageSelection?.imageResolution || effectiveConfig.imageResolution || "2K",
    );
    const workflowImageQuality = activeWorkflowImageSelection?.quality || effectiveConfig.quality || "medium";
    const workflowImageSelectionComplete = Boolean(workflowImageModel && workflowImageSize && workflowImageResolution && workflowImageQuality);
    const updateWorkflowImageSelection = (patch: Partial<Omit<WorkflowImageSelection, "roundId">>) => {
        if (!workflowDraftRoundId) return;
        setWorkflowImageSelection((current) => {
            const base = current && current.roundId === workflowDraftRoundId ? current : { roundId: workflowDraftRoundId, imageModel: "", size: "", quality: "", imageResolution: "" };
            return { ...base, ...patch };
        });
    };
    // 图片确认轮的视频参数选择：按图片确认轮次绑定，确认生成视频前必须显式确认比例/清晰度/时长。
    // 未显式选择时回退有效配置默认值（与视频设置面板默认勾选一致），仅当用户显式修改时才记录覆盖值。
    const workflowImageConfirmRoundId = liveImageConfirmChoiceRound?.id ?? (historyWorkflowImageConfirmNext ? (latestRound?.id ?? null) : null);
    const activeWorkflowVideoSelection = workflowImageConfirmRoundId && workflowVideoSelection?.roundId === workflowImageConfirmRoundId ? workflowVideoSelection : null;
    // 工作流的图片确认轮已绑定首尾帧，不能沿用进入工作流前的文生视频画幅。
    const model = effectiveConfig.videoModel || effectiveConfig.model;
    const followsFirstFrame = requiresSeedanceFrameRatio(effectiveConfig, model);
    const workflowFollowsFirstFrame = selectedSkill?.workflowType === "first-last-frame"
        ? requiresSeedanceFrameRatio(effectiveConfig, model, "first-last-frame-to-video") : followsFirstFrame;
    const workflowVideoSize = workflowFollowsFirstFrame ? "adaptive" : activeWorkflowVideoSelection?.size || config.size || "16:9";
    const workflowVideoResolution = activeWorkflowVideoSelection?.resolution || config.vquality || "720p";
    const workflowVideoSeconds = activeWorkflowVideoSelection?.seconds || config.videoSeconds || "5";
    const workflowVideoSelectionComplete = Boolean(workflowVideoSize && workflowVideoResolution && workflowVideoSeconds);
    const updateWorkflowVideoSelection = (patch: Partial<Omit<WorkflowVideoSelection, "roundId">>) => {
        if (!workflowImageConfirmRoundId) return;
        setWorkflowVideoSelection((current) => {
            const base = current && current.roundId === workflowImageConfirmRoundId ? current : { roundId: workflowImageConfirmRoundId, size: "", resolution: "", seconds: "" };
            return { ...base, ...patch };
        });
    };
    /** 视频设置面板键映射到工作流视频参数选择（生成模式/水印/数量不适用，固定引用配置；生成音频沿用页面设置）。 */
    const handleWorkflowVideoSettingChange = (key: "videoGenerationMode" | "vquality" | "size" | "videoSeconds" | "videoWatermark" | "videoAudio", value: string) => {
        if (key === "vquality") updateWorkflowVideoSelection({ resolution: value });
        else if (key === "size") updateWorkflowVideoSelection({ size: value });
        else if (key === "videoSeconds") updateWorkflowVideoSelection({ seconds: value });
        else if (key === "videoAudio") handleVideoSettingsChange("videoAudio", value);
    };
    const videoResolution = config.vquality || "720p";
    const videoSize = followsFirstFrame ? "adaptive" : config.size || "16:9";
    const agentCreationSettings = {
        model,
        imageModel: workflowImageModel,
        // 图片确认轮按用户确认的视频参数覆盖；草案轮/普通视频按页面配置
        size: workflowImageConfirmNext ? workflowVideoSize : followsFirstFrame ? videoSize : selectedSkill?.aspectRatio || videoSize,
        resolution: workflowImageConfirmNext ? workflowVideoResolution : videoResolution,
        quality: workflowImageConfirmNext ? (workflowVideoResolution.includes("1080") ? "high" : workflowVideoResolution.includes("480") ? "low" : "medium") : videoResolution.includes("1080") ? "high" : videoResolution.includes("480") ? "low" : "medium",
        seconds: workflowImageConfirmNext ? workflowVideoSeconds : config.videoSeconds || "5",
        watermark: String(config.videoWatermark).toLowerCase() === "true",
        // 生成音频只在能开关声音的模型上带
        ...videoAudioParameter(effectiveConfig, model),
        videoGenerationMode: config.videoGenerationMode,
        imageSize: workflowImageSize,
        imageResolution: workflowImageResolution,
        imageQuality: workflowImageQuality,
        ...(effectiveSelectedStyles.length ? { generationStyleIds: effectiveSelectedStyles.map((style) => style.id) } : {}),
    };

    // Refs to access latest state in SSE callbacks
    const streamingTextRef = useRef(streamingText);
    const toolCallsRef = useRef(toolCalls);
    const pendingVideoSizeRef = useRef("");
    const chatMessagesRef = useRef(chatMessages);

    const { sessionId, isStreaming, isQueued, isStopping, sendMessage, submitQuestionAnswers, cancelMessage, isSessionBusy, hasInflightWork, resetSession, restoreSession } = useAgentChatSSE({
        entrySource: "videoPage",
        skillId: effectiveSelectedSkill ? String(effectiveSelectedSkill.id) : undefined,
        skillIds: effectiveSelectedSkills.map((item) => String(item.id)),
        creationSettings: agentCreationSettings,
        mode: creationMode,
        onRequestActivity: () => {
            void refreshConversations();
        },
        onTextDelta: (msgId, delta) => {
            setStreamingText((prev) => {
                const next = prev?.messageId === msgId ? { ...prev, text: prev.text + delta } : { messageId: msgId, text: delta };
                streamingTextRef.current = next;
                return next;
            });
        },
        onThoughtDelta,
        onThoughtComplete,
        onToolCall: (call) => {
            const isVideoTool = call.name === "generate_video" || call.name === "edit_video";
            const isImageTool = call.name === "generate_image" || call.name === "edit_image";
            const isMediaTool = isVideoTool || isImageTool;
            // 图片确认轮已确认的视频比例优先于页面配置（pendingVideoSizeRef 只在 generate/regenerateRound 更新，
            // handleActionReply 路径不会同步，否则 tool 消息会显示页面默认比例而非用户确认的比例）。
            const effectiveVideoSize = workflowImageConfirmNext ? workflowVideoSize : pendingVideoSizeRef.current;
            const pendingCall = isVideoTool ? bindPendingVideoSize(call, effectiveVideoSize) : call;
            setToolCalls((prev) => {
                const next = prev.some((item) => item.callId === pendingCall.callId) ? prev.map((item) => (item.callId === pendingCall.callId ? pendingCall : item)) : [...prev, pendingCall];
                toolCallsRef.current = next;
                return next;
            });
            setChatMessages((prev) => {
                const next = upsertAgentActivityMessage(prev, createToolExecutionActivity(pendingCall));
                chatMessagesRef.current = next;
                return next;
            });
            if (isMediaTool) {
                // 工具开始执行前，将 LLM 已输出的文本保存为助手消息，避免被清空丢失
                const streamed = streamingTextRef.current;
                if (streamed && streamed.text) {
                    setChatMessages((prev) => {
                        const next = prev.some((item) => item.id === streamed.messageId) ? prev : [...prev, { id: streamed.messageId, role: "assistant" as const, text: streamed.text }];
                        chatMessagesRef.current = next;
                        return next;
                    });
                }
                const toolText = call.name === "generate_video" ? translate("video.generatingVideo") : call.name === "edit_video" ? translate("video.editingVideo") : call.name === "generate_image" ? translate("video.generatingImage") : translate("video.editingImage");
                setChatMessages((prev) => {
                    const toolMessage = { id: pendingCall.callId, role: "tool" as const, text: toolText, detail: pendingCall };
                    const next = prev.some((item) => item.id === pendingCall.callId) ? prev.map((item) => (item.id === pendingCall.callId ? toolMessage : item)) : [...prev, toolMessage];
                    chatMessagesRef.current = next;
                    return next;
                });
                setStreamingText(null);
                streamingTextRef.current = null;
            }
        },
        onToolProgress: (callId, taskId, progress) => {
            setToolCalls((prev) => {
                const next = prev.map((c) => (c.callId === callId ? { ...c, progress, taskId } : c));
                toolCallsRef.current = next;
                return next;
            });
            setChatMessages((prev) => {
                const messagesWithProgress = prev.map((m) => {
                    const detail = m.detail as ToolCallState | undefined;
                    return m.role === "tool" && detail?.callId === callId ? { ...m, detail: { ...detail, progress, taskId } } : m;
                });
                const next = updateAgentActivityMessage(messagesWithProgress, `tool-${callId}`, { progress });
                chatMessagesRef.current = next;
                return next;
            });
            if (activeIdRef.current && !conversationsRef.current.some((conversation) => conversation.id === activeIdRef.current)) {
                void refreshConversations();
            }
        },
        onToolResult: (callId, ok, resultMsg, data) => {
            const status: ToolCallState["status"] = data?.canceled ? "canceled" : ok ? "success" : "failed";
            const chargedCredits = typeof data?.chargedCredits === "string" || typeof data?.chargedCredits === "number"
                ? String(data.chargedCredits)
                : "";
            if (status === "success" && chargedCredits) {
                void refreshCreditWallets();
            }
            setToolCalls((prev) => {
                const next = prev.map((c) => (c.callId === callId ? { ...c, status, resultMessage: resultMsg, resultData: data } : c));
                toolCallsRef.current = next;
                return next;
            });
            setChatMessages((prev) => {
                const messagesWithResult = prev.map((m) => {
                    const detail = m.detail as ToolCallState | undefined;
                    return m.role === "tool" && detail?.callId === callId ? { ...m, detail: { ...detail, status, resultMessage: resultMsg, resultData: data } } : m;
                });
                const existingActivity = messagesWithResult.find((m) => m.id === `agent-activity-tool-${callId}`);
                const existingDescription = existingActivity && typeof existingActivity.detail === "object" && existingActivity.detail && "description" in existingActivity.detail
                    ? String((existingActivity.detail as AgentActivityState).description || "")
                    : "";
                const creditNotice = status === "success" && chargedCredits ? `已消耗 ${chargedCredits} 积分` : "";
                const nextDescription = creditNotice
                    ? (existingDescription && !existingDescription.includes(creditNotice) ? `${existingDescription} · ${creditNotice}` : creditNotice)
                    : undefined;
                const next = updateAgentActivityMessage(messagesWithResult, `tool-${callId}`, {
                    status,
                    progress: status === "success" ? 100 : undefined,
                    ...(nextDescription ? { description: nextDescription } : {}),
                });
                chatMessagesRef.current = next;
                return next;
            });
        },
        onTaskComplete: (messageId, text, action) => {
            setPendingQuestion(null);
            const streamed = streamingTextRef.current;
            setChatMessages((prev) => {
                let next = finishRoundAgentActivities(prev, text || translate("video.completed"));
                const lastUserIndex = next.findLastIndex((item) => item.role === "user");
                const currentRoundAssistantIndex = next.findLastIndex((item, index) => index > lastUserIndex && item.role === "assistant");
                if (streamed && streamed.text) {
                    const finalText = text && text.length >= streamed.text.length ? text : streamed.text;
                    const assistantMessage = { id: streamed.messageId, role: "assistant" as const, text: finalText, ...(action ? { action } : {}) };
                    next = next.some((item) => item.id === streamed.messageId)
                        ? next.map((item) => (item.id === streamed.messageId ? { ...item, text: finalText, ...(action ? { action } : {}) } : item))
                        : [...next, assistantMessage];
                } else if (currentRoundAssistantIndex >= 0) {
                    if (action) {
                        next = next.map((item, index) => (index === currentRoundAssistantIndex ? { ...item, action } : item));
                    }
                } else if (text || action) {
                    next = [...next, { id: messageId || nanoid(), role: "assistant" as const, text, ...(action ? { action } : {}) }];
                }
                chatMessagesRef.current = next;
                return next;
            });
            setStreamingText(null);
            streamingTextRef.current = null;
            resetThinkings();
            // 刷新侧栏（后端已保存生成记录）。聊天区保留完整对话历史；已实时渲染的轮次由历史区按 liveRoundIds 过滤去重。
            void refreshConversations();
        },
        onCanceled: (stoppedMessage) => {
            setPendingQuestion(null);
            resetThinkings();
            setStreamingText(null);
            streamingTextRef.current = null;
            setToolCalls((prev) => {
                const next = prev.map((call) => (call.status === "executing" ? { ...call, status: "canceled" as const, resultMessage: stoppedMessage } : call));
                toolCallsRef.current = next;
                return next;
            });
            let hasExecutingTool = false;
            const messagesWithCanceledTool = chatMessagesRef.current.map((item) => {
                const detail = item.detail as ToolCallState | undefined;
                if (item.role !== "tool" || detail?.status !== "executing") return item;
                hasExecutingTool = true;
                return { ...item, text: stoppedMessage, detail: { ...detail, status: "canceled" as const, resultMessage: stoppedMessage } };
            });
            const canceledMessages = finishRunningAgentActivities(messagesWithCanceledTool, "canceled", stoppedMessage);
            if (!hasExecutingTool) {
                canceledMessages.push({ id: nanoid(), role: "error", text: stoppedMessage });
            }
            chatMessagesRef.current = canceledMessages;
            setChatMessages(canceledMessages);
            void refreshConversations();
        },
        onNotice: (message) => {
            setChatMessages((prev) => {
                const next = [...prev, { id: nanoid(), role: "assistant" as const, text: message }];
                chatMessagesRef.current = next;
                return next;
            });
        },
        onPlanCreated: (planId, summary, taskCount) => {
            setChatMessages((prev) => {
                const next = upsertAgentActivityMessage(prev, {
                    id: `plan-${planId}`,
                    type: "plan-created",
                    title: translate("video.createCreativePlan"),
                    description: translate("video.tasksTotal", { value0: summary, value1: taskCount }),
                    status: "success",
                });
                chatMessagesRef.current = next;
                return next;
            });
        },
        onPlanTaskStatus: (planId, taskId, status, statusMessage) => {
            setChatMessages((prev) => {
                const next = mergePlanTaskActivityMessage(prev, planId, taskId, status, statusMessage);
                chatMessagesRef.current = next;
                return next;
            });
        },
        onPromptPrepared: (planId, taskId, strategy) => {
            setChatMessages((prev) => {
                const next = upsertAgentActivityMessage(prev, {
                    id: `prompt-${planId}-${taskId}`,
                    type: "prompt-prepared",
                    title: strategy === "OPTIMIZE" ? translate("video.optimizeGenerationPrompt") : translate("video.prepareGenerationPrompt"),
                    description: strategy === "OPTIMIZE" ? translate("video.promptOptimizedForYourCreativeGoal") : translate("video.keepOriginalPrompt"),
                    status: "success",
                });
                chatMessagesRef.current = next;
                return next;
            });
        },
        onAskUserQuestion: (payload) => {
            resetThinkings();
            setStreamingText(null);
            streamingTextRef.current = null;
            setPendingQuestion(payload.questions?.length ? payload : null);
            void refreshConversations();
        },
        onError: (error) => {
            resetThinkings();
            setChatMessages((prev) => {
                const next = [...finishRunningAgentActivities(prev, "failed", error), { id: nanoid(), role: "error" as const, text: error }];
                chatMessagesRef.current = next;
                return next;
            });
        },
    });

    // 预览报价只关心计费档位，不受参考素材是否上传影响（素材缺失仅阻断真实生成）。
    const videoQuote = quoteVideoGeneration({
        config: effectiveConfig,
        model,
        mode: config.videoGenerationMode,
        resolution: config.vquality,
        seconds: config.videoSeconds,
        size: config.size,
        imageReferenceCount: references.length,
        videoReferenceCount: videoReferences.length,
        audioReferenceCount: audioReferences.length,
        requireReferences: false,
    });
    useEffect(() => {
        if (!selectedSkill?.workflowType || isWhitemodelWorkflow) {
            setServerWorkflowQuote(null);
            return;
        }
        let cancelled = false;
        setServerWorkflowQuote(null);
        // 图片确认轮时按用户确认的视频参数报价（清晰度/时长影响视频阶段计费）；草案轮按页面配置报价。
        const quoteResolution = workflowImageConfirmNext ? workflowVideoResolution : config.vquality;
        const quoteSeconds = workflowImageConfirmNext ? workflowVideoSeconds : config.videoSeconds;
        void quoteVideoWorkflowOnServer({ workflowType: selectedSkill.workflowType, model, imageModel: workflowImageModel, resolution: quoteResolution, seconds: quoteSeconds,
            size: workflowImageConfirmNext ? workflowVideoSize : selectedSkill.aspectRatio || config.size,
            stage: workflowImageConfirmNext ? "video" : "image" })
            .then((quote) => {
                if (!cancelled) setServerWorkflowQuote(quote);
            })
            .catch((error) => {
                if (!cancelled) setServerWorkflowQuote({ available: false, stages: [], reason: error instanceof Error ? error.message : translate("video.workflowQuoteRequestFailed"), requiredCapabilities: [] });
            });
        return () => {
            cancelled = true;
        };
    }, [config.size, config.videoSeconds, config.vquality, isWhitemodelWorkflow, workflowImageModel, workflowDraftRoundId, workflowImageConfirmNext, workflowVideoResolution, workflowVideoSeconds, workflowVideoSize, model, selectedSkill?.aspectRatio, selectedSkill?.workflowType]);
    // 图片确认轮：本次确认仅生成视频，报价只取视频阶段（首/尾帧图片已按草案确认时参数生成完毕）。
    const workflowVideoStageQuote = workflowImageConfirmNext && serverWorkflowQuote ? (serverWorkflowQuote.stages.find((stage) => stage.role === "video") ?? null) : null;
    const workflowImageConfirmQuote = workflowVideoStageQuote
        ? ({
              available: Boolean(serverWorkflowQuote?.available && workflowVideoStageQuote.credits != null),
              credits: workflowVideoStageQuote.credits ?? 0,
              reason: serverWorkflowQuote?.available ? undefined : serverWorkflowQuote?.reason || translate("video.videoWorkflowQuoteUnavailable"),
              stages: serverWorkflowQuote?.stages ?? [],
          } as { available: boolean; credits: CreditAmount; reason?: string; stages: ServerVideoWorkflowStageQuote[] })
        : null;
    const activeQuote = isWhitemodelWorkflow
        ? null
        : selectedSkill?.workflowType
          ? workflowChargingNext
              ? (serverWorkflowQuote ?? { available: false as const, reason: translate("video.fetchingWorkflowQuote") })
              : (workflowImageConfirmQuote ?? (workflowImageConfirmNext ? { available: false as const, reason: translate("video.fetchingWorkflowQuote") } : null))
          : videoQuote;
    // 计算当前对话可复用的参考素材：优先使用本轮输入框素材；未选时在带图/参考模式下自动继承本对话最近一次参考素材。
    const currentAttachments = [...imageReferenceAttachments(references), ...videoReferenceAttachments(videoReferences), ...audioReferenceAttachments(audioReferences)];
    const previousConversationAttachments = (() => {
        if (lastConversationAttachments.length) return lastConversationAttachments;
        const rounds = activeConversation?.rounds || [];
        for (let index = rounds.length - 1; index >= 0; index--) {
            const round = rounds[index];
            const roundAttachments = [
                ...imageReferenceAttachments(round.references || []),
                ...videoReferenceAttachments(round.videoReferences || []),
                ...audioReferenceAttachments(round.audioReferences || []),
            ];
            if (roundAttachments.length) return roundAttachments;
        }
        return [] as AgentAttachment[];
    })();
    const effectiveAttachments = selectVideoGenerationAttachments(config.videoGenerationMode, currentAttachments, previousConversationAttachments);
    const audioSupportedModes = useMemo(
        () => audioSupportedModesForVideoModel(effectiveConfig, model),
        [effectiveConfig, model],
    );
    // 按当前输入内容推导视频生成模式：有视频 → 全能参考；有图（含图+音）→ 图生视频；仅音频保持当前模式（音频与全能参考解绑）。
    // 返回本次应使用的模式交给调用方继续做上限校验、报价和提交，避免沿用切换前的旧模式把刚选的素材判为"模式不对"。
    const resolveModeForReferences = (addedImages: number, addedVideos: number, addedAudios = 0): VideoGenerationMode =>
        resolveVideoModeForInput({
            currentMode: config.videoGenerationMode,
            imageCount: references.length + addedImages,
            videoCount: videoReferences.length + addedVideos,
            audioCount: audioReferences.length + addedAudios,
            hasText: Boolean(prompt.trim()),
            hasInheritedReferences: previousConversationAttachments.length > 0,
            manualModeLocked: manualModeLockedRef.current,
            audioSupportedModes,
        });

    /** 自动落地视频模式切换，同步更新模型（若当前模型不支持目标模式）、分辨率、比例、时长与上次使用设置。 */
    const applyModeForReferences = useCallback((mode: VideoGenerationMode) => {
        if (mode === config.videoGenerationMode) return;
        manualModeLockedRef.current = false;
        updateVideoSettings("videoGenerationMode", mode);
        const supportedModels = availableVideoModelsForMode(effectiveConfig, mode);
        const preferredAudioModel = audioReferences.length > 0
            ? supportedModels.find((candidate) => videoModelSupportsAudioInMode(effectiveConfig, candidate, mode))
            : undefined;
        const targetModel = supportedModels.includes(model) ? model : preferredAudioModel || supportedModels[0] || model;
        if (targetModel && targetModel !== model) {
            updateConfig("videoModel", targetModel);
        }
        const reconciled = reconcileVideoSettingsForModel(effectiveConfig, targetModel, mode);
        if (reconciled.vquality && reconciled.vquality !== config.vquality) updateVideoSettings("vquality", reconciled.vquality);
        if (mode !== "video-upscale" && reconciled.size && reconciled.size !== config.size) updateVideoSettings("size", reconciled.size);
        if (mode !== "video-upscale" && reconciled.videoSeconds && reconciled.videoSeconds !== config.videoSeconds) updateVideoSettings("videoSeconds", reconciled.videoSeconds);
    }, [audioReferences.length, config.size, config.videoGenerationMode, config.videoSeconds, config.vquality, effectiveConfig, model, updateConfig, updateVideoSettings]);

    const videoGenerationModeRef = useRef<VideoGenerationMode>(config.videoGenerationMode);
    videoGenerationModeRef.current = config.videoGenerationMode;
    const applyModeForReferencesRef = useRef(applyModeForReferences);
    applyModeForReferencesRef.current = applyModeForReferences;
    inputSnapshotRef.current = {
        imageCount: references.length,
        videoCount: videoReferences.length,
        audioCount: audioReferences.length,
        hasText: Boolean(prompt.trim()),
        hasInheritedReferences: previousConversationAttachments.length > 0,
    };

    // 仅监听输入内容变化（提示词与参考素材），避免在设置弹窗中手动切换模式时立刻被回弹；
    // 一旦用户输入纯文本或移除参考素材，即刻按当前输入自动切换到对应模式。
    useEffect(() => {
        const totalReferences = references.length + videoReferences.length + audioReferences.length;
        const referencesCleared = prevReferenceTotalRef.current > 0 && totalReferences === 0;
        prevReferenceTotalRef.current = totalReferences;
        if (!configHydrated || selectedSkill?.workflowType) return;
        const currentMode = videoGenerationModeRef.current;
        const targetMode = resolveVideoModeForInput({
            currentMode,
            imageCount: references.length,
            videoCount: videoReferences.length,
            audioCount: audioReferences.length,
            hasText: Boolean(prompt.trim()) || referencesCleared,
            hasInheritedReferences: previousConversationAttachments.length > 0,
            manualModeLocked: manualModeLockedRef.current,
            audioSupportedModes,
        });
        if (targetMode !== currentMode) {
            applyModeForReferencesRef.current(targetMode);
        }
    }, [
        configHydrated,
        selectedSkill?.workflowType,
        prompt,
        references.length,
        videoReferences.length,
        audioReferences.length,
        previousConversationAttachments.length,
        audioSupportedModes,
    ]);
    const effectiveImageCount = effectiveAttachments.filter((reference) => reference.type.startsWith("image/")).length;
    const effectiveVideoCount = effectiveAttachments.filter((reference) => reference.type.startsWith("video/")).length;
    const effectiveAudioCount = effectiveAttachments.filter((reference) => reference.type.startsWith("audio/")).length;
    const upscaleVideoSource = useMemo(() => {
        if (config.videoGenerationMode !== "video-upscale") return null;
        if (videoReferences.length === 1) {
            const first = videoReferences[0];
            return { url: first.url, storageKey: first.storageKey, durationMs: first.durationMs };
        }
        if (videoReferences.length === 0) {
            const inherited = effectiveAttachments.filter((item) => item.type.startsWith("video/"));
            if (inherited.length === 1) {
                return { url: inherited[0].url, storageKey: inherited[0].storageKey, durationMs: undefined };
            }
        }
        return null;
    }, [config.videoGenerationMode, effectiveAttachments, videoReferences]);
    useEffect(() => {
        if (config.videoGenerationMode !== "video-upscale" || !upscaleVideoSource) {
            setUpscaleDetectedSeconds(null);
            return;
        }
        let cancelled = false;
        void probeVideoDurationSeconds(upscaleVideoSource).then((seconds) => {
            if (cancelled) return;
            setUpscaleDetectedSeconds(seconds);
            if (seconds !== null && String(seconds) !== config.videoSeconds) {
                updateVideoSettings("videoSeconds", String(seconds));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [config.videoGenerationMode, config.videoSeconds, updateVideoSettings, upscaleVideoSource]);
    // 素材要求单独校验，用于「可生成」判定与提示，不阻断价格预览。
    const referenceIssue = readVideoGenerationConstraintIssue({ config: effectiveConfig, model, mode: config.videoGenerationMode,
        size: config.size, seconds: config.videoSeconds, imageCount: effectiveImageCount, videoCount: effectiveVideoCount, audioCount: effectiveAudioCount })
        || videoGenerationReferenceIssue(config.videoGenerationMode, effectiveImageCount, effectiveVideoCount, effectiveAudioCount);
    const creditCost = activeQuote === null ? undefined : activeQuote.available ? (activeQuote.credits ?? null) : null;
    const actualCostSettlement = !selectedSkill?.workflowType && config.videoGenerationMode !== "deep-motion-capture" && isModelActualCostSettlement(effectiveConfig, model, "video");
    const creditRequirement = selectedSkill?.workflowType
        ? modelCreditRequirement(activeQuote?.available ? (workflowImageConfirmNext ? workflowVideoStageQuote ? [workflowVideoStageQuote] : [] : serverWorkflowQuote?.stages ?? []) : [])
        : { requiredCredits: creditCost, availableCredits: creditBalance };
    const balanceInsufficient = useInsufficientCreditsPrompt({ requiredCredits: creditRequirement.requiredCredits, availableCredits: creditRequirement.availableCredits });
    const workflowBalanceInsufficient = Boolean(selectedSkill?.workflowType) && balanceInsufficient;
    // 统一从已同步的页面 config（历史对话为还原后的轮次配置，新对话为系统默认配置）生成摘要，避免末尾空 config 的对话轮次覆盖显示。
    const settingsSummary = buildVideoSettingsSummary({ ...config, size: videoSize }, effectiveConfig, model);
    const activeConversationPending = activeConversation ? hasPendingVideoConversation(activeConversation) : false;
    // 声明视频工作流的技能，其首轮及后续引导消息属于免费对话，不应被视频报价阻断；
    // 工作流进入确认生成阶段后，activeQuote 与积分余额仍会继续控制提交状态。
    const workflowSkillConversation = Boolean(selectedSkill?.workflowType) && !workflowChargingNext && !workflowImageConfirmNext;
    const quoteReady = workflowSkillConversation || activeQuote === null || (activeQuote.available && !balanceInsufficient);
    // 工作流会自行生成阶段素材，不要求页面先上传普通视频参考素材。
    const referenceReady = Boolean(selectedSkill?.workflowType) || !referenceIssue;
    const isUpscaleMode = config.videoGenerationMode === "video-upscale";
    const canGenerate = (Boolean(prompt.trim()) || (isWhitemodelWorkflow && videoReferences.length > 0) || isUpscaleMode) && quoteReady && referenceReady && !isStreaming && !isQueued && !activeConversationPending && !isPromptOptimizing && !uploadingReferenceIds.length;
    const allSelected = Boolean(conversations.length) && selectedIds.length === conversations.length;

    // SSE 请求状态丢失（刷新页面、连接中断或服务重启）但记录轮次仍在生成时，直接取消底层AI任务实现停止。
    const activeVideoTaskIds = () => {
        const conversation = conversationsRef.current.find((item) => item.id === activeIdRef.current);
        const pending = conversation ? conversation.rounds.flatMap((round) => [
            ...(round.result?.status === "pending" && round.result.taskId ? [round.result.taskId] : []),
            ...(round.stages || []).filter((stage) => stage.taskId && stage.status === "pending").map((stage) => stage.taskId as string),
            ...(round.tasks || []).flatMap((task) => (isPendingWorkflowTask(task) ? [task.taskId] : [])),
        ]) : [];
        const live = toolCallsRef.current.flatMap((call) => call.status === "executing" && call.taskId ? [call.taskId] : []);
        return [...new Set([...pending, ...live])];
    };
    const stopPendingGeneration = async () => {
        const taskIds = activeVideoTaskIds();
        if (!taskIds.length) {
            message.warning(translate("video.noActiveGenerationToStop"));
            return;
        }
        setPendingStopping(true);
        try {
            const outcome = await cancelAiTasksWithRefundPolicy(taskIds, modal);
            if (outcome === "declined") return;
            if (outcome === "refunded") message.success(translate("generation.generationStoppedCreditsRefunded"));
            if (outcome === "forfeited") message.success(translate("generation.generationStoppedWithoutRefund"));
            await refreshConversations();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("chat.failedToStopGeneration"));
        } finally {
            setPendingStopping(false);
        }
    };

    useEffect(() => {
        if (!sessionId || sessionId === activeIdRef.current) return;
        restoredConversationIdRef.current = sessionId;
        activeIdRef.current = sessionId;
        setActiveId(sessionId);
    }, [sessionId]);

    useEffect(() => {
        void refreshConversations();
    }, [refreshConversations]);

    useEffect(() => {
        if (!hasRunningGeneration(conversations)) return;
        let cancelled = false;
        let refreshTimer: number | undefined;
        void getAiTaskPollingIntervalMilliseconds()
            .then((intervalMilliseconds) => {
                if (cancelled) return;
                refreshTimer = window.setInterval(() => {
                    void refreshConversations();
                }, intervalMilliseconds);
            })
            .catch((error) => console.error("读取AI任务轮询配置失败", error));
        return () => {
            cancelled = true;
            if (refreshTimer !== undefined) window.clearInterval(refreshTimer);
        };
    }, [conversations, refreshConversations]);

    const canAddReferences = (images: number, videos: number, mode: VideoGenerationMode = config.videoGenerationMode, audios = 0) => {
        const custom = readVideoModelConfiguration(effectiveConfig, model)?.isCustomModel;
        const limits = resolveBuiltinVideoReferenceLimits(readVideoModelBillingConfiguration(effectiveConfig, model)?.videoBillingConfiguration);
        const audioCapable = Boolean(effectiveConfig.modelCapabilities.find((item) => item.model === model)?.capabilities.includes("audio-input"));
        const issue = audios > 0 && !audioCapable
            ? translate("generation.audioInputIsDisabledForThisModel")
            : custom ? readVideoGenerationConstraintIssue({ config: effectiveConfig, model, mode,
            imageCount: references.length + images, videoCount: videoReferences.length + videos, audioCount: audioReferences.length + audios, addingReferences: true })
            : references.length + images > limits.images ? translate("video.addUpToReferenceImages", { value0: limits.images })
            : videoReferences.length + videos > limits.videos ? translate("generation.atMostSeedanceReferenceVideos", { value0: limits.videos })
            : audioReferences.length + audios > limits.audios ? `最多支持 ${limits.audios} 段参考音频` : "";
        if (issue) message.warning(issue);
        return !issue;
    };

    const addReferences = async (files?: FileList | File[] | null): Promise<{ images: ReferenceImage[]; videos: ReferenceVideo[]; audios: ReferenceAudio[]; mode: VideoGenerationMode }> => {
        let mode: VideoGenerationMode = config.videoGenerationMode;
        if (isFirstLastFrameMode) {
            const selectedFiles = Array.from(files || []);
            const audioFiles = firstLastFrameSupportsAudio ? selectedFiles.filter((file) => isAudioFile(file) && file.size <= 15 * 1024 * 1024) : [];
            if (selectedFiles.some((file) => !file.type.startsWith("image/") && !(firstLastFrameSupportsAudio && isAudioFile(file)))) {
                message.warning(translate("video.firstLastFrameImagesOnly"));
            }
            const imageFiles = selectedFiles.filter((file) => file.type.startsWith("image/"));
            const uploadedImages: ReferenceImage[] = [];
            const uploadedAudios: ReferenceAudio[] = [];
            if (imageFiles.length) {
                const emptySlots = findEmptyFirstLastFrameSlots(references);
                if (!emptySlots.length) {
                    message.warning(translate("video.firstLastFrameOnlyTwoImages"));
                } else {
                    if (imageFiles.length > emptySlots.length) {
                        message.warning(translate("video.firstLastFrameOnlyTwoImages"));
                    }
                    const results = await Promise.all(
                        imageFiles.slice(0, emptySlots.length).map((file, index) => uploadFirstLastFrameFile(emptySlots[index], file)),
                    );
                    uploadedImages.push(...results.filter((item): item is ReferenceImage => item !== null));
                }
            }
            if (audioFiles.length && canAddReferences(0, 0, mode, audioFiles.length)) {
                const audioPlaceholders: ReferenceAudio[] = audioFiles.map((file) => ({
                    id: nanoid(),
                    name: file.name,
                    type: /\.wav$/i.test(file.name) || file.type.includes("wav") ? "audio/wav" : "audio/mpeg",
                    url: URL.createObjectURL(file),
                }));
                setAudioReferences((current) => [...current, ...audioPlaceholders]);
                setUploadingReferenceIds((current) => [...current, ...audioPlaceholders.map((placeholder) => placeholder.id)]);
                await Promise.all(audioPlaceholders.map(async (placeholder, index) => {
                    const file = audioFiles[index];
                    try {
                        const audio = await uploadAudioFile(file);
                        recordRecentReferenceAsset({
                            kind: "audio",
                            url: audio.objectStorage?.url || audio.url,
                            storageKey: audio.storageKey,
                            name: file.name,
                            durationMs: audio.durationMs,
                        });
                        const uploadedReference: ReferenceAudio = {
                            ...placeholder,
                            type: audio.mimeType || placeholder.type,
                            url: audio.url,
                            storageKey: audio.storageKey,
                            bytes: audio.bytes,
                            durationMs: audio.durationMs,
                            objectStorage: audio.objectStorage,
                        };
                        uploadedAudios.push(uploadedReference);
                        setAudioReferences((current) => current.map((reference) => (reference.id === placeholder.id ? uploadedReference : reference)));
                    } catch (error) {
                        setAudioReferences((current) => current.filter((reference) => reference.id !== placeholder.id));
                        message.error(error instanceof Error ? error.message : `参考音频 ${placeholder.name} 上传失败`);
                    } finally {
                        URL.revokeObjectURL(placeholder.url);
                        setUploadingReferenceIds((current) => current.filter((id) => id !== placeholder.id));
                    }
                }));
            }
            return { images: uploadedImages, videos: [], audios: uploadedAudios, mode };
        }
        try {
            const selectedFiles = Array.from(files || []);
            const unsupportedFiles = selectedFiles.filter((file) => !file.type.startsWith("image/") && !file.type.startsWith("video/") && !isAudioFile(file));
            if (unsupportedFiles.length) {
                message.warning(translate("video.unsupportedReferencesIgnored"));
            }

            const imageFiles = selectedFiles.filter((file) => file.type.startsWith("image/") && file.size <= SEEDANCE_REFERENCE_LIMITS.imageMaxBytes);
            const videoFiles = selectedFiles.filter((file) => file.type.startsWith("video/") && file.size <= SEEDANCE_REFERENCE_LIMITS.videoMaxBytes);
            const audioFiles = selectedFiles.filter((file) => isAudioFile(file) && file.size <= 15 * 1024 * 1024);
            // 先按素材类型算出目标模式再校验：文生视频下携带素材必然不通过"图片 0 张"的上限检查。
            mode = resolveModeForReferences(imageFiles.length, videoFiles.length, audioFiles.length);
            if (!canAddReferences(imageFiles.length, videoFiles.length, mode, audioFiles.length)) return { images: [], videos: [], audios: [], mode };
            applyModeForReferences(mode);
            if (selectedFiles.some((file) => file.type.startsWith("image/") && file.size > SEEDANCE_REFERENCE_LIMITS.imageMaxBytes)) {
                message.warning(translate("video.referenceImagesOver30MBIgnored"));
            }
            if (selectedFiles.some((file) => file.type.startsWith("video/") && file.size > SEEDANCE_REFERENCE_LIMITS.videoMaxBytes)) {
                message.warning(translate("video.referenceVideosOver50MBIgnored"));
            }
            if (selectedFiles.some((file) => isAudioFile(file) && file.size > 15 * 1024 * 1024)) {
                message.warning("参考音频不能超过 15MB，已忽略超出限制的文件");
            }

            const imagePlaceholders = imageFiles.map((file) => ({
                id: nanoid(),
                name: file.name,
                type: file.type,
                dataUrl: URL.createObjectURL(file),
            }));
            const videoPlaceholders = videoFiles.map((file) => {
                const id = nanoid();
                localVideoFilesRef.current.set(id, file);
                return {
                    id,
                    name: file.name,
                    type: file.type,
                    url: URL.createObjectURL(file),
                };
            });
            const audioPlaceholders: ReferenceAudio[] = audioFiles.map((file) => ({
                id: nanoid(),
                name: file.name,
                type: /\.wav$/i.test(file.name) || file.type.includes("wav") ? "audio/wav" : "audio/mpeg",
                url: URL.createObjectURL(file),
            }));
            const placeholders = [...imagePlaceholders, ...videoPlaceholders, ...audioPlaceholders];
            if (!placeholders.length) {
                return { images: [], videos: [], audios: [], mode };
            }
            setReferences((current) => [...current, ...imagePlaceholders]);
            setVideoReferences((current) => [...current, ...videoPlaceholders]);
            setAudioReferences((current) => [...current, ...audioPlaceholders]);
            setUploadingReferenceIds((current) => [...current, ...placeholders.map((placeholder) => placeholder.id)]);

            const uploadedImages: ReferenceImage[] = [];
            const uploadedVideos: ReferenceVideo[] = [];
            const uploadedAudios: ReferenceAudio[] = [];
            await Promise.all([
                ...imagePlaceholders.map(async (placeholder, index) => {
                    const file = imageFiles[index];
                    try {
                        const image = await uploadImage(file);
                        recordRecentReferenceAsset({ kind: "image", url: image.objectStorage?.url || image.url, storageKey: image.storageKey, name: file.name });
                        const uploadedReference: ReferenceImage = {
                            ...placeholder,
                            type: image.mimeType,
                            dataUrl: image.url,
                            storageKey: image.storageKey,
                            objectStorage: image.objectStorage,
                        };
                        uploadedImages.push(uploadedReference);
                        setReferences((current) => current.map((reference) => (reference.id === placeholder.id ? uploadedReference : reference)));
                    } catch (error) {
                        setReferences((current) => current.filter((reference) => reference.id !== placeholder.id));
                        message.error(error instanceof Error ? error.message : translate("video.failedToUploadReference", { value0: placeholder.name }));
                    } finally {
                        URL.revokeObjectURL(placeholder.dataUrl);
                        setUploadingReferenceIds((current) => current.filter((id) => id !== placeholder.id));
                    }
                }),
                ...videoPlaceholders.map(async (placeholder, index) => {
                    const file = videoFiles[index];
                    try {
                        const video = await uploadMediaFile(file, "video-reference");
                        recordRecentReferenceAsset({ kind: "video", url: video.objectStorage?.url || video.url, storageKey: video.storageKey, name: file.name, durationMs: video.durationMs });
                        const uploadedReference: ReferenceVideo = {
                            ...placeholder,
                            type: video.mimeType,
                            url: video.url,
                            storageKey: video.storageKey,
                            bytes: video.bytes,
                            width: video.width,
                            height: video.height,
                            durationMs: video.durationMs,
                            objectStorage: video.objectStorage,
                        };
                        uploadedVideos.push(uploadedReference);
                        setVideoReferences((current) => current.map((reference) => (reference.id === placeholder.id ? uploadedReference : reference)));
                    } catch (error) {
                        setVideoReferences((current) => current.filter((reference) => reference.id !== placeholder.id));
                        message.error(error instanceof Error ? error.message : translate("video.failedToUploadReferenceVideo", { value0: placeholder.name }));
                    } finally {
                        URL.revokeObjectURL(placeholder.url);
                        setUploadingReferenceIds((current) => current.filter((id) => id !== placeholder.id));
                    }
                }),
                ...audioPlaceholders.map(async (placeholder, index) => {
                    const file = audioFiles[index];
                    try {
                        const audio = await uploadAudioFile(file);
                        recordRecentReferenceAsset({
                            kind: "audio",
                            url: audio.objectStorage?.url || audio.url,
                            storageKey: audio.storageKey,
                            name: file.name,
                            durationMs: audio.durationMs,
                        });
                        const uploadedReference: ReferenceAudio = {
                            ...placeholder,
                            type: audio.mimeType || placeholder.type,
                            url: audio.url,
                            storageKey: audio.storageKey,
                            bytes: audio.bytes,
                            durationMs: audio.durationMs,
                            objectStorage: audio.objectStorage,
                        };
                        uploadedAudios.push(uploadedReference);
                        setAudioReferences((current) => current.map((reference) => (reference.id === placeholder.id ? uploadedReference : reference)));
                    } catch (error) {
                        setAudioReferences((current) => current.filter((reference) => reference.id !== placeholder.id));
                        message.error(error instanceof Error ? error.message : `参考音频 ${placeholder.name} 上传失败`);
                    } finally {
                        URL.revokeObjectURL(placeholder.url);
                        setUploadingReferenceIds((current) => current.filter((id) => id !== placeholder.id));
                    }
                }),
            ]);
            return { images: uploadedImages, videos: uploadedVideos, audios: uploadedAudios, mode };
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("video.failedToUploadReference_893885"));
            return { images: [], videos: [], audios: [], mode };
        }
    };

    const clearDurationContinue = () => {
        durationAdjustPendingRef.current = false;
        setDurationContinueReady(false);
        setDurationContinuePrompt("");
    };

    const clearModelConfigContinue = () => {
        modelConfigPendingRef.current = false;
        setModelConfigContinueReady(false);
        setModelConfigRoundId("");
    };

    /** 打开更多设置让用户确认模型。技能配置了默认画幅时，先把它换成当前视频模型可用的尺寸。关闭后才出现继续。 */
    const beginModelConfigAdjustment = (roundId = "live") => {
        const ratio = selectedSkill?.aspectRatio?.trim();
        if (ratio) {
            const nextSize = sizeFromAspectRatio(config, ratio);
            if (nextSize !== config.size) {
                updateVideoSettings("size", nextSize);
            }
        }
        modelConfigPendingRef.current = true;
        setModelConfigContinueReady(false);
        setModelConfigRoundId(roundId);
        setSettingsOpen(true);
    };

    /** 把页面时长改成对话要求的秒数，并打开更多设置。关闭设置后才出现继续。 */
    const beginDurationAdjustment = (seconds: string, promptOverride?: string) => {
        const parsed = Math.floor(Number(seconds));
        if (!Number.isSafeInteger(parsed) || parsed < 1) return;
        const range = readVideoDurationRange(config);
        if (!range) return;
        const next = range.unlimited ? Math.max(range.min, parsed) : range.max >= range.min && range.max >= 1 ? Math.min(range.max, Math.max(range.min, parsed)) : parsed;
        updateVideoSettings("videoSeconds", String(next));
        const promptText = promptOverride?.trim() || [...chatMessagesRef.current].reverse().find((item) => item.role === "user" && item.text.trim())?.text || "";
        setDurationContinuePrompt(promptText);
        setDurationContinueReady(false);
        durationAdjustPendingRef.current = true;
        setSettingsOpen(true);
    };

    const closeVideoSettings = () => {
        setSettingsOpen(false);
        if (durationAdjustPendingRef.current) {
            durationAdjustPendingRef.current = false;
            setDurationContinueReady(true);
        }
        if (modelConfigPendingRef.current) {
            modelConfigPendingRef.current = false;
            setModelConfigContinueReady(true);
        }
    };

    const generate = async () => {
        if (isStreaming || isQueued) return;
        const upscaleMode = config.videoGenerationMode === "video-upscale";
        const text = prompt.trim() || (isWhitemodelWorkflow && videoReferences.length > 0 ? "已上传参考视频，请根据视频制作 3D 白膜" : "");
        if (!text && !upscaleMode) {
            message.error(translate("video.enterVideoPrompt"));
            return;
        }
        if (!ensureModelConfiguration("video", model)) return;
        // Chat 模式不经过主 Agent，不需要文本模型
        if (creationMode !== "chat" && !ensureModelConfiguration("text")) return;

        resetThinkings();

        const videoModel = effectiveConfig.videoModel || effectiveConfig.model || model;
        const size = videoSize;
        const seconds = config.videoSeconds || "5";
        const quality = config.vquality || "720p";
        const watermark = config.videoWatermark ?? true;
        pendingVideoSizeRef.current = size;
        const allRefs = selectVideoGenerationAttachments(config.videoGenerationMode, currentAttachments, previousConversationAttachments);
        if (allRefs.length) {
            setLastConversationAttachments(allRefs);
        }
        const selectedVideoQuote = quoteVideoGeneration({
            config: effectiveConfig,
            model: videoModel,
            mode: config.videoGenerationMode,
            resolution: quality,
            seconds,
            size,
            imageReferenceCount: allRefs.filter((reference) => reference.type.startsWith("image/")).length,
            videoReferenceCount: allRefs.filter((reference) => reference.type.startsWith("video/")).length,
            audioReferenceCount: allRefs.filter((reference) => reference.type.startsWith("audio/")).length,
        });
        // 无技能时每次提交都是真实视频生成；选择技能后仅在即将创建生成任务的确认阶段校验报价与余额。
        // 技能市场的开场白与「白膜制作」本地渲染工作流不触发收费视频模型，无需报价拦截。
        const startingSkillGuide = Boolean(selectedSkill) && text === skillMarketKickoff(selectedSkill?.name || "");
        const shouldValidateQuote = !isWhitemodelWorkflow && !startingSkillGuide && (!selectedSkill?.workflowType || workflowChargingNext || workflowImageConfirmNext);
        if (shouldValidateQuote) {
            // 每次确认生成都必须先显式选择图片模型与参数
            if (workflowChargingNext && !workflowImageSelectionComplete) {
                message.warning(translate("video.selectTheImageModelAndParametersFirst"));
                return;
            }
            // 图片确认轮：先确认视频参数，再校验视频阶段报价与余额（图片已生成）
            if (workflowImageConfirmNext) {
                if (!workflowVideoSelectionComplete) {
                    message.warning(translate("video.confirmVideoAspectRatioResolutionAndDuration"));
                    return;
                }
                const videoQuote = workflowVideoStageQuote;
                if (!videoQuote || videoQuote.credits == null) {
                    message.error(translate("video.videoWorkflowQuoteIsPendingRetryShortly"));
                    return;
                }
                if (serverWorkflowQuote && !serverWorkflowQuote.available) {
                    message.error(serverWorkflowQuote.reason || translate("video.videoWorkflowQuoteUnavailable"));
                    return;
                }
                if (videoQuote.credits !== null && videoQuote.credits !== undefined && creditBalance !== null && creditBalance !== undefined && creditAmount(videoQuote.credits).greaterThan(creditBalance)) {
                    showInsufficientCredits(translate("video.insufficientCreditsVideoNeedsAvailable", { value0: videoQuote.credits, value1: creditBalance }));
                    return;
                }
            } else {
                const selectedQuote = selectedSkill?.workflowType ? serverWorkflowQuote : selectedVideoQuote;
                if (!selectedQuote) {
                    message.error(translate("video.workflowQuoteIsPending"));
                    return;
                }
                if (!selectedQuote.available) {
                    message.error(selectedQuote.reason);
                    return;
                }
                if (selectedSkill?.workflowType && balanceInsufficient) {
                    showInsufficientCredits();
                    return;
                }
            }
        }
        const isNewConversation = !activeIdRef.current && chatMessagesRef.current.length === 0;
        const attachments = buildChatAttachments(allRefs);
        clearDurationContinue();
        clearModelConfigContinue();

        // 「白膜制作」技能：直接在浏览器本地逐帧捕捉 3D 人体骨骼动作并生成 1:1 对齐的 3D 关节白模，不再让大模型猜 scene.json
        if (isWhitemodelWorkflow && videoReferences.length > 0) {
            const firstVideo = videoReferences[0];
            const videoSource = localVideoFilesRef.current.get(firstVideo.id) || referenceMediaUrl(firstVideo);
            const previewUrl = referenceMediaUrl(firstVideo);
            if (videoSource && previewUrl) {
                startPoseWhitemodelJob(videoSource, firstVideo.name || "参考视频.mp4", previewUrl, attachments, text);
                if (isNewConversation) void clearNewConversationDraft("video", userId);
                setPrompt("");
                setReferences([]);
                setVideoReferences([]);
                setAudioReferences([]);
                setSelectedStyles([]);
                return;
            }
        }

        setPendingQuestion(null);
        setChatMessages((prev) => {
            const next = [...prev, { id: nanoid(), role: "user" as const, text, attachments, generationStyles: selectedStyles, skill: selectedSkill }];
            chatMessagesRef.current = next;
            return next;
        });

        await sendMessage(text, allRefs.length ? allRefs : undefined, {
            model: videoModel,
            imageModel: workflowImageModel,
            imageSize: workflowImageSize,
            imageResolution: workflowImageResolution,
            imageQuality: workflowImageQuality,
            size: workflowImageConfirmNext ? workflowVideoSize : size,
            resolution: workflowImageConfirmNext ? workflowVideoResolution : quality,
            quality: workflowImageConfirmNext ? (workflowVideoResolution.includes("1080") ? "high" : workflowVideoResolution.includes("480") ? "low" : "medium") : quality.includes("1080") ? "high" : quality.includes("480") ? "low" : "medium",
            seconds: workflowImageConfirmNext ? workflowVideoSeconds : seconds,
            watermark: String(watermark).toLowerCase() === "true",
            ...videoAudioParameter(effectiveConfig, videoModel),
            videoGenerationMode: config.videoGenerationMode,
            ...(effectiveSelectedStyles.length ? { generationStyleIds: effectiveSelectedStyles.map((style) => style.id) } : {}),
        });

        if (isNewConversation) void clearNewConversationDraft("video", userId);
        manualModeLockedRef.current = false;
        setPrompt("");
        setReferences([]);
        setVideoReferences([]);
        setAudioReferences([]);
        setSelectedStyles([]);
        if (!composerSkillEnabled && !activeId && selectedSkills.length) setSelectedSkills([]);
    };

    useEffect(() => {
        if (!homepageReady || !homepageDraft || homepageStartedRef.current || prompt.trim() !== homepageDraft.prompt.trim()) return;
        homepageStartedRef.current = true;
        consumeHomepageCreationHandoff("video");
        void generate();
    }, [homepageReady, homepageDraft, prompt, references, videoReferences, selectedStyles, selectedSkill, creationMode]);

    useEffect(() => {
        if (!skillHandoff || skillHandoffStartedRef.current) return;
        if (creationMode !== "agent" || selectedSkill?.id !== skillHandoff.skill.id || prompt.trim() !== skillMarketKickoff(skillHandoff.skill.name)) return;
        skillHandoffStartedRef.current = true;
        consumeSkillCreationHandoff("video");
        void generate();
    }, [skillHandoff, creationMode, selectedSkill, prompt]);

    const handleActionReply = async (value: string) => {
        if (isStreaming || isQueued) return;
        const text = value.trim();
        if (!text) return;
        if (!ensureModelConfiguration("video", model) || !ensureModelConfiguration("text")) return;
        // 点击"确认生成"即真实扣费：报价不可用或余额不足时拦截；调整提示词等其余选项免费
        if (workflowChargingNext && text === "确认生成") {
            if (!workflowImageSelectionComplete) {
                message.warning(translate("video.selectTheImageModelAndParametersFirst"));
                return;
            }
            if (serverWorkflowQuote && !serverWorkflowQuote.available) {
                message.error(serverWorkflowQuote.reason);
                return;
            }
            if (balanceInsufficient) {
                showInsufficientCredits();
                return;
            }
        }
        // 图片确认轮点击"用这些图片生成视频"即真实扣费：先确认视频参数，再校验视频阶段报价与余额；"修改提示词重新生成"免费
        if (workflowImageConfirmNext && text === "用这些图片生成视频") {
            if (!workflowVideoSelectionComplete) {
                message.warning(translate("video.confirmVideoAspectRatioResolutionAndDuration"));
                return;
            }
            const videoQuote = workflowVideoStageQuote;
            if (!videoQuote || videoQuote.credits == null) {
                message.error(translate("video.videoWorkflowQuoteIsPendingRetryShortly"));
                return;
            }
            if (serverWorkflowQuote && !serverWorkflowQuote.available) {
                message.error(serverWorkflowQuote.reason || translate("video.videoWorkflowQuoteUnavailable"));
                return;
            }
            const videoCost = videoQuote.credits;
            if (videoCost !== null && videoCost !== undefined && creditBalance !== null && creditBalance !== undefined && creditAmount(videoCost).greaterThan(creditBalance)) {
                showInsufficientCredits(translate("video.insufficientCreditsVideoNeedsAvailable", { value0: videoCost, value1: creditBalance }));
                return;
            }
        }
        // 技能引导中选择生成比例时同步页面尺寸配置，保证最终生成任务按用户选择的比例（而非页面默认值）
        if (/^\d+:\d+$/.test(text)) {
            updateConfig("size", text);
        }
        clearDurationContinue();
        clearModelConfigContinue();
        setPendingQuestion(null);
        setChatMessages((prev) => {
            const next = [...prev, { id: nanoid(), role: "user" as const, text, skill: selectedSkill }];
            chatMessagesRef.current = next;
            return next;
        });
        // 携带当前参考素材附件：技能引导中用户上传的图片/视频/音频需随确认消息送达，作为最终生成参考
        const currentAttachments = [...imageReferenceAttachments(references), ...videoReferenceAttachments(videoReferences), ...audioReferenceAttachments(audioReferences)];
        // 图片确认轮确认生成视频时，携带用户确认的视频参数（比例/清晰度/时长）覆盖页面默认值
        const settingsOverride =
            workflowImageConfirmNext && text === "用这些图片生成视频"
                ? {
                      model,
                      imageModel: workflowImageModel,
                      imageSize: workflowImageSize,
                      imageResolution: workflowImageResolution,
                      imageQuality: workflowImageQuality,
                      size: workflowVideoSize,
                      resolution: workflowVideoResolution,
                      quality: workflowVideoResolution.includes("1080") ? "high" : workflowVideoResolution.includes("480") ? "low" : "medium",
                      seconds: workflowVideoSeconds,
                      watermark: String(config.videoWatermark).toLowerCase() === "true",
                      ...videoAudioParameter(effectiveConfig, model),
                      videoGenerationMode: config.videoGenerationMode,
                  }
                : undefined;
        if (workflowImageConfirmNext && text === "用这些图片生成视频") {
            // 同步 tool 消息展示用的比例（否则生成中的占位卡片会显示页面默认比例）
            pendingVideoSizeRef.current = workflowVideoSize;
        }
        await sendMessage(text, currentAttachments.length ? currentAttachments : undefined, settingsOverride);
    };

    /** 提交 ask_user_questions 多步追问回答并从断点恢复当前会话。 */
    const handleSubmitQuestionAnswers = async (
        answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>,
        skipped: boolean,
    ) => {
        const targetSessionId = sessionId || activeIdRef.current;
        if (!pendingQuestion || !targetSessionId || submittingQuestion) return;
        const currentQuestion = pendingQuestion;
        setSubmittingQuestion(true);
        try {
            const attachments = [...imageReferenceAttachments(references), ...videoReferenceAttachments(videoReferences)];
            const chatAttachments = buildChatAttachments(attachments);
            await submitQuestionAnswers({
                sessionId: targetSessionId,
                callId: currentQuestion.callId,
                skipped,
                answers,
                ...(attachments.length ? { attachments } : {}),
                creationSettings: agentCreationSettings,
            });
            const answeredItem = buildAnsweredAskUserTimelineItem(currentQuestion, answers, skipped, Date.now());
            const echoMsgId = `ask-user-${answeredItem.id}`;
            setChatMessages((prev) => {
                const withAttachments = chatAttachments.length
                    ? [...prev, { id: nanoid(), role: "user" as const, text: "", attachments: chatAttachments, skill: selectedSkill }]
                    : prev;
                const next = withAttachments.some((item) => item.id === echoMsgId)
                    ? withAttachments.map((item) => (item.id === echoMsgId ? { ...item, questionEcho: answeredItem } : item))
                    : [...withAttachments, { id: echoMsgId, role: "system" as const, text: "", questionEcho: answeredItem }];
                chatMessagesRef.current = next;
                return next;
            });
            setSessionTimeline((prev) => mergeTimelineItems(prev, [answeredItem]));
            setPendingQuestion(null);
            if (attachments.length) {
                setReferences([]);
                setVideoReferences([]);
            }
        } finally {
            setSubmittingQuestion(false);
        }
    };

    const handlePromptEdit = (value: string, assistantText?: string, draftedPrompts?: Record<string, string>) => {
        const drafts = parseWorkflowDraftPrompts(assistantText, draftedPrompts);
        const hasThree = Boolean(drafts.firstFrame || drafts.lastFrame || drafts.video);
        setPromptEditMode(hasThree ? "three" : "single");
        setPromptEditValue(drafts);
        setPromptEditDialogOpen(true);
    };

    const submitPromptEdit = () => {
        if (!ensureModelConfiguration("video", model) || !ensureModelConfiguration("text")) return;
        const values = promptEditValue;
        if (promptEditMode === "three") {
            if (![values.firstFrame, values.lastFrame, values.video].some((item) => item.trim())) {
                message.warning(translate("video.enterAtLeastOnePrompt"));
                return;
            }
            setPromptEditDialogOpen(false);
            void handleActionReply(translate("video.regenerateUsingRevisedPromptsFirstFrameLastFrameVideo", { value0: values.firstFrame.trim(), value1: values.lastFrame.trim(), value2: values.video.trim() }));
            return;
        }
        if (!values.video.trim()) {
            message.warning(translate("video.enterRevisedPrompt"));
            return;
        }
        setPromptEditDialogOpen(false);
        void handleActionReply(values.video.trim());
    };

    /** 按动作打开图片或视频选择；视频存在最近上传记录且不在提问卡片挂起态时弹出选择器，支持直接复用或从本地上传。 */
    const openReferenceUpload = (kind: "image" | "video") => {
        if (!pendingQuestion && kind === "video" && recentReferenceAssets.some((asset) => asset.kind === "video")) {
            setVideoChoicePickerOpen(true);
            return;
        }
        const input = uploadChoiceInputRef.current;
        if (!input) return;
        input.accept = kind === "video" ? "video/mp4,video/quicktime,video/*" : "image/*";
        input.click();
    };

    /** 在对话中直接启动浏览器本地 3D 骨骼捕捉白膜制作任务（1:1 逐帧还原动作、画幅与时长）。 */
    const startPoseWhitemodelJob = (
        source: File | string,
        videoName: string,
        previewVideoUrl: string,
        attachments: ChatAttachment[],
        userText: string,
    ) => {
        const userRoundId = nanoid();
        setPoseWhitemodelJobs((prev) => ({
            ...prev,
            [userRoundId]: { source, videoName, previewVideoUrl },
        }));
        setChatMessages((prev) => {
            const next = [
                ...prev,
                { id: userRoundId, role: "user" as const, text: userText, attachments, skill: selectedSkill },
                {
                    id: nanoid(),
                    role: "assistant" as const,
                    text: `已接收参考视频「${videoName}」，正在浏览器本地逐帧捕捉 3D 人体骨骼动作并生成与原片 1:1 对齐的 3D 白膜：`,
                    action: {
                        type: "choice" as const,
                        label: "重新上传视频",
                        options: [{ label: "重新上传视频", value: "ask_user_upload_video", action: "ask_user_upload_video" }],
                    },
                },
            ];
            chatMessagesRef.current = next;
            return next;
        });
    };

    /** 直接使用「最近上传」中的视频响应技能的上传视频引导。 */
    const handleSelectRecentVideoForChoice = async (asset: RecentReferenceAsset) => {
        setVideoChoicePickerOpen(false);
        if (isStreaming || isQueued) return;
        const videoRef: ReferenceVideo = {
            id: nanoid(),
            name: asset.name || "参考视频.mp4",
            type: "video/mp4",
            url: asset.url,
            storageKey: asset.storageKey,
            durationMs: asset.durationMs,
        };
        const attachments = videoReferenceAttachments([videoRef]);
        if (!attachments.length) return;
        const text = isWhitemodelWorkflow ? "已选择最近上传的参考视频，制作 3D 白膜" : "已上传参考视频";
        if (isWhitemodelWorkflow && asset.url) {
            startPoseWhitemodelJob(asset.url, videoRef.name, asset.url, buildChatAttachments(attachments), text);
            return;
        }
        if (!ensureModelConfiguration("video", model) || !ensureModelConfiguration("text")) return;
        const videoModel = effectiveConfig.videoModel || effectiveConfig.model || model;
        const size = config.size || "16:9";
        const seconds = config.videoSeconds || "5";
        const quality = config.vquality || "720p";
        const watermark = config.videoWatermark ?? true;
        setChatMessages((prev) => {
            const next = [...prev, { id: nanoid(), role: "user" as const, text, attachments: buildChatAttachments(attachments), skill: selectedSkill }];
            chatMessagesRef.current = next;
            return next;
        });
        await sendMessage(text, attachments.length ? attachments : undefined, {
            model: videoModel,
            imageModel: workflowImageModel,
            imageSize: workflowImageSize,
            imageResolution: workflowImageResolution,
            imageQuality: workflowImageQuality,
            size,
            resolution: quality,
            quality: quality.includes("1080") ? "high" : quality.includes("480") ? "low" : "medium",
            seconds,
            watermark: String(watermark).toLowerCase() === "true",
            ...videoAudioParameter(effectiveConfig, videoModel, "reference-to-video"),
            videoGenerationMode: "reference-to-video",
            ...(effectiveSelectedStyles.length ? { generationStyleIds: effectiveSelectedStyles.map((style) => style.id) } : {}),
        });
    };

    /** 技能引导中"上传图片"按钮选择文件后：提问卡片挂起时仅挂载到输入框随卡片提交，否则自动发送带附件的消息。 */
    const handleUploadFromChoice = async (files?: FileList | null) => {
        if (!files?.length) return;
        if (!ensureModelConfiguration("video", model) || !ensureModelConfiguration("text")) return;
        const { images, videos, mode } = await addReferences(files);
        if (pendingQuestion) return;
        const attachments = [...imageReferenceAttachments(images), ...videoReferenceAttachments(videos)];
        if (!attachments.length || isStreaming || isQueued) return;
        const videoModel = effectiveConfig.videoModel || effectiveConfig.model || model;
        const size = config.size || "16:9";
        const seconds = config.videoSeconds || "5";
        const quality = config.vquality || "720p";
        const watermark = config.videoWatermark ?? true;
        const text = isWhitemodelWorkflow && videos.length ? "已上传参考视频，制作 3D 白膜" : translate("video.productImageUploaded");
        if (isWhitemodelWorkflow && videos.length > 0) {
            const firstVideo = videos[0];
            const videoSource =
                localVideoFilesRef.current.get(firstVideo.id)
                || Array.from(files || []).find((file) => file.type.startsWith("video/"))
                || referenceMediaUrl(firstVideo);
            const previewUrl = referenceMediaUrl(firstVideo);
            if (videoSource && previewUrl) {
                startPoseWhitemodelJob(videoSource, firstVideo.name || "参考视频.mp4", previewUrl, buildChatAttachments(attachments), text);
                setVideoReferences([]);
                return;
            }
        }
        if (!isWhitemodelWorkflow) {
            const selectedVideoQuote = quoteVideoGeneration({
                config: effectiveConfig,
                model: videoModel,
                // 上传时可能刚从文生视频自动切到图生视频，这里必须用切换后的模式报价
                mode,
                resolution: quality,
                seconds,
                size,
                imageReferenceCount: attachments.filter((reference) => reference.type.startsWith("image/")).length,
                videoReferenceCount: attachments.filter((reference) => reference.type.startsWith("video/")).length,
            });
            if (!selectedVideoQuote.available) {
                message.error(selectedVideoQuote.reason);
                return;
            }
        }
        setChatMessages((prev) => {
            const next = [...prev, { id: nanoid(), role: "user" as const, text, attachments: buildChatAttachments(attachments), skill: selectedSkill }];
            chatMessagesRef.current = next;
            return next;
        });
        await sendMessage(text, attachments.length ? attachments : undefined, {
            model: videoModel,
            imageModel: workflowImageModel,
            imageSize: workflowImageSize,
            imageResolution: workflowImageResolution,
            imageQuality: workflowImageQuality,
            size,
            resolution: quality,
            quality: quality.includes("1080") ? "high" : quality.includes("480") ? "low" : "medium",
            seconds,
            watermark: String(watermark).toLowerCase() === "true",
            ...videoAudioParameter(effectiveConfig, videoModel, mode),
            videoGenerationMode: mode,
            ...(effectiveSelectedStyles.length ? { generationStyleIds: effectiveSelectedStyles.map((style) => style.id) } : {}),
        });
    };

    const regenerateRound = async (round: Round) => {
        if (isStreaming || isQueued) return;
        const videoModel = round.config.videoModel || round.config.model || model;
        if (!ensureModelConfiguration("video", videoModel) || !ensureModelConfiguration("text")) return;
        const mode = round.config.videoGenerationMode || "text-to-video";
        const size = requiresSeedanceFrameRatio(effectiveConfig, videoModel, mode) ? "adaptive" : round.config.size;
        // 服务端保存的轮次用的是任务参数名（resolution、seconds、watermark），两种名字都要认
        const resolution = round.config.vquality || round.config.resolution;
        const seconds = String(round.config.videoSeconds || round.config.seconds || "").trim();
        const watermark = round.config.videoWatermark ?? round.config.watermark;
        const attachments = [
            ...imageReferenceAttachments(round.references),
            ...videoReferenceAttachments(round.videoReferences),
            ...audioReferenceAttachments(round.audioReferences || []),
        ];
        if (size) pendingVideoSizeRef.current = size;
        setChatMessages((prev) => {
            const next = [
                ...prev,
                {
                    id: nanoid(),
                    role: "user" as const,
                    text: round.prompt,
                    attachments: buildChatAttachments(attachments),
                    generationStyles: round.generationStyleSnapshots,
                    skill: round.skill,
                },
            ];
            chatMessagesRef.current = next;
            return next;
        });
        await sendMessage(
            round.prompt,
            attachments.length ? attachments : undefined,
            {
                model: videoModel,
                imageModel: round.config.imageModel || effectiveConfig.imageModel,
                ...(size ? { size } : {}),
                ...(resolution
                    ? {
                          resolution,
                          quality: resolution.includes("1080") ? "high" : resolution.includes("480") ? "low" : "medium",
                      }
                    : {}),
                ...(seconds ? { seconds } : {}),
                videoGenerationMode: mode,
                ...(watermark !== undefined && watermark !== null ? { watermark: String(watermark).toLowerCase() === "true" } : {}),
                // 历史轮次的模型和模式可能和当前不同：生成音频按轮次的模型和模式重新判断，只有能开关声音的才带
                ...videoAudioParameter({ ...effectiveConfig, videoAudio: String(round.config.videoAudio ?? round.config.generateAudio ?? effectiveConfig.videoAudio) }, videoModel, mode),
                ...(round.generationStyleSnapshots?.length ? { generationStyleSnapshots: round.generationStyleSnapshots } : {}),
            },
            round.skill ? String(round.skill.id) : undefined,
        );
        setSelectedStyles([]);
    };

    const resumeFailedVideo = async (roundId: string, resultId: string | undefined, stagePlanTaskId: string | undefined, taskId: string) => {
        const apply = (progress: number) => {
            setConversations((current) => current.map((conversation) => ({
                ...conversation,
                rounds: conversation.rounds.map((round) => {
                    if (round.id !== roundId) return round;
                    return {
                        ...round,
                        result: resultId && round.result?.id === resultId ? { ...round.result, status: "pending", progress, error: undefined, canRequery: false } : round.result,
                        stages: round.stages?.map((stage) => stage.planTaskId === stagePlanTaskId ? { ...stage, status: "pending", progress, error: undefined } : stage),
                    };
                }),
            })));
        };
        apply(0);
        try {
            await waitAiTask(taskId, { onProgress: (task) => apply(task.progress || 0) });
        } catch {
            // 终态交给生成记录刷新回写。
        }
        await refreshConversations();
    };

    const newConversation = () => {
        manualModeLockedRef.current = false;
        restoredConversationIdRef.current = null;
        initialDefaultsAppliedRef.current = true;
        setActiveId(null);
        activeIdRef.current = null;
        historyRequestVersion.current += 1;
        setConversationHistory(null);
        const savedDraft = peekNewConversationDraft("video", userId);
        prevReferenceTotalRef.current = (savedDraft?.references?.length || 0) + (savedDraft?.videoReferences?.length || 0) + (savedDraft?.audioReferences?.length || 0);
        applyVideoConversationSettings(resolveDefaultVideoConversationSettings(effectiveConfig));
        setPrompt(savedDraft?.prompt || "");
        setReferences(savedDraft?.references || []);
        setVideoReferences(savedDraft?.videoReferences || []);
        setAudioReferences(savedDraft?.audioReferences || []);
        setSelectedStyles([]);
        setSelectedSkills([]);
        setSkillMarketTaskActive(false);
        clearResumedSkillConversation("video");
        setSelectedIds([]);
        setManagementMode(false);
        setMobileSidebarOpen(false);
        clearDurationContinue();
        clearModelConfigContinue();
        setChatMessages([]);
        chatMessagesRef.current = [];
        setLastConversationAttachments([]);
        resetThinkings();
        setToolCalls([]);
        toolCallsRef.current = [];
        setStreamingText(null);
        streamingTextRef.current = null;
        setPendingQuestion(null);
        setSessionTimeline([]);
        setSubmittingQuestion(false);
        resetSession();
    };

    const loadConversationHistory = async (conversation: Conversation) => {
        const requestVersion = ++historyRequestVersion.current;
        setConversationHistory(null);
        if (conversation.rounds.length) return;
        setConversationHistory({ id: conversation.id, messages: [], loading: true, error: "" });
        try {
            const historyMessages = await getAgentSessionHistory(conversation.id);
            if (requestVersion !== historyRequestVersion.current || activeIdRef.current !== conversation.id) return;
            const messages: ChatMessageItem[] = historyMessages.map(({ id, role, text }) => ({ id, role, text }));
            setConversationHistory({ id: conversation.id, messages, loading: false, error: "" });
        } catch (error) {
            if (requestVersion !== historyRequestVersion.current || activeIdRef.current !== conversation.id) return;
            setConversationHistory({ id: conversation.id, messages: [], loading: false, error: error instanceof Error ? error.message : translate("image.failedToLoadConversationHistory") });
        }
    };

    const selectConversation = (conversation: Conversation) => {
        if (getGenerationConversationStatus(conversation) !== "none" && conversation.generationStatus !== "running") {
            setConversations((current) => current.map((item) => (item.id === conversation.id ? { ...item, generationViewedAt: item.generationCompletedAt } : item)));
            void markGenerationLogViewed(conversation.id).catch(() => void refreshConversations());
        }
        manualModeLockedRef.current = false;
        prevReferenceTotalRef.current = 0;
        setActiveId(conversation.id);
        activeIdRef.current = conversation.id;
        if (configHydrated) {
            restoredConversationIdRef.current = conversation.id;
            applyVideoConversationSettings(resolveVideoConversationSettings(conversation.rounds, effectiveConfig));
        } else {
            restoredConversationIdRef.current = null;
        }
        clearDurationContinue();
        clearModelConfigContinue();
        setChatMessages([]);
        chatMessagesRef.current = [];
        setLastConversationAttachments([]);
        setToolCalls([]);
        toolCallsRef.current = [];
        resetThinkings();
        setStreamingText(null);
        streamingTextRef.current = null;
        setPrompt("");
        setReferences([]);
        setVideoReferences([]);
        setAudioReferences([]);
        setSelectedStyles([]);
        setSkillMarketTaskActive(false);
        const skill = skillOptionFromSnapshot(conversation.rounds.at(-1)?.skill, skillOptions);
        setSelectedSkills(skill ? [skill] : []);
        if (skill) changeCreationMode("agent");
        else clearResumedSkillConversation("video");
        setMobileSidebarOpen(false);
        setPendingQuestion(null);
        setSessionTimeline([]);
        setSubmittingQuestion(false);
        restoreSession(conversation.id);
        void loadConversationHistory(conversation);
        void getAgentSessionSkills(conversation.id)
            .then((sessionSkills) => {
                if (activeIdRef.current !== conversation.id || !sessionSkills?.length) return;
                setSelectedSkills(sessionSkills);
                if (sessionSkills.some((item) => item.skillMode !== "rule")) changeCreationMode("agent");
            })
            .catch(() => undefined);
        void getAgentSessionState(conversation.id)
            .then((state) => {
                if (activeIdRef.current !== conversation.id) return;
                setPendingQuestion(state.suspendedQuestion?.questions?.length ? state.suspendedQuestion : null);
                setSessionTimeline(state.timeline || []);
            })
            .catch(() => undefined);
    };

    const toggleAll = () => {
        setSelectedIds(allSelected ? [] : conversations.map((item) => item.id));
    };

    const deleteSelected = () => {
        if (selectedIds.some((id) => isSessionBusy(id))) {
            message.warning(translate("video.generationIsRunningStopItOrWait"));
            return;
        }
        const mediaKeys = conversations.filter((conversation) => selectedIds.includes(conversation.id)).flatMap((conversation) => collectRoundMediaKeys(conversation.rounds));
        void deleteGenerationLogs(selectedIds, mediaKeys).then(refreshConversations);
        if (activeId && selectedIds.includes(activeId)) {
            manualModeLockedRef.current = false;
            prevReferenceTotalRef.current = 0;
            restoredConversationIdRef.current = null;
            initialDefaultsAppliedRef.current = true;
            setActiveId(null);
            activeIdRef.current = null;
            applyVideoConversationSettings(resolveDefaultVideoConversationSettings(effectiveConfig));
            setPrompt("");
            setLastConversationAttachments([]);
            setReferences([]);
            setVideoReferences([]);
            setAudioReferences([]);
            setSelectedStyles([]);
            setSelectedSkills([]);
            setSkillMarketTaskActive(false);
            clearResumedSkillConversation("video");
            setPendingQuestion(null);
            setSessionTimeline([]);
            setConversationHistory(null);
            setSubmittingQuestion(false);
            resetSession();
        }
        setSelectedIds([]);
        setManagementMode(false);
        setDeleteConfirmOpen(false);
    };

    const downloadVideo = async (video: GeneratedVideo) => {
        try {
            // 历史生成记录仅保存远程地址时，先登记为服务端媒体，确保下载仍由后端代理。
            const storageKey = video.storageKey || (await uploadMediaFile(video.url, "video", { mimeType: video.mimeType })).storageKey;
            const extension = video.mimeType.split("/")[1] || "mp4";
            await downloadMedia({ storageKey }, createMediaDownloadFileName("video", extension));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("video.failedToDownloadVideo"));
        }
    };

    const openVideoResultDetail = (video: GeneratedVideo, round: Round, creditInfo?: { chargedCredits?: string; imagePassCovered?: boolean }) => {
        setResultDetail({
            media: { id: video.id, storageKey: video.storageKey, kind: "video", url: video.url, sourceUrl: video.sourceUrl, ossUrl: video.objectStorage?.url, width: video.width, height: video.height, bytes: video.bytes, durationMs: video.durationMs, mimeType: video.mimeType, chargedCredits: creditInfo?.chargedCredits, imagePassCovered: creditInfo?.imagePassCovered },
            prompt: round.prompt,
            generationPrompt: round.generationPrompt,
            references: round.references,
            videoReferences: round.videoReferences,
            onDownload: () => downloadVideo(video),
        });
    };

    const saveResultToAssets = (video: GeneratedVideo) => {
        addAsset({
            kind: "video",
            title: translate("video.generateVideo"),
            coverUrl: "",
            tags: [],
            source: "视频创作台",
            data: {
                url: video.url,
                storageKey: video.storageKey,
                width: video.width,
                height: video.height,
                bytes: video.bytes,
                mimeType: video.mimeType,
                objectStorage: video.objectStorage,
            },
            metadata: {
                source: "video-page",
            },
        });
        message.success(translate("video.addedToMyAssets"));
    };

    const uploadResultToObjectStorage = async (video: GeneratedVideo) => {
        setUploadingObjectStorageId(video.id);
        try {
            const file = await uploadRemoteObjectToStorage({
                storageKey: video.storageKey,
                sourceUrl: video.url,
                kind: "video",
                mimeType: video.mimeType,
            });
            setConversations((current) =>
                current.map((conversation) => ({
                    ...conversation,
                    rounds: conversation.rounds.map((round) => updateRoundVideoObjectStorage(round, video.id, file)),
                })),
            );
            message.success(translate("video.uploadedToCloudURLSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("video.failedToUploadToCloudStorage"));
        } finally {
            setUploadingObjectStorageId("");
        }
    };

    const insertPickedAsset = (payload: InsertAssetPayload) => {
        if (isFirstLastFrameMode) {
            if (payload.kind === "text") {
                setPrompt(payload.content);
                setAssetPickerOpen(false);
                return;
            }
            if (payload.kind === "audio") {
                if (!firstLastFrameSupportsAudio) {
                    message.warning(translate("video.firstLastFrameImagesOnly"));
                    return;
                }
                if (!canAddReferences(0, 0, config.videoGenerationMode, 1)) return;
                setAudioReferences((current) => [
                    ...current,
                    {
                        id: nanoid(),
                        name: payload.title,
                        type: payload.mimeType || "audio/mpeg",
                        url: payload.url,
                        storageKey: payload.storageKey,
                        bytes: payload.bytes,
                        durationMs: payload.durationMs,
                        objectStorage: payload.objectStorage,
                    },
                ]);
                setAssetPickerOpen(false);
                return;
            }
            if (payload.kind !== "image") {
                message.warning(translate("video.firstLastFrameImagesOnly"));
                return;
            }
            if (!payload.storageKey) {
                message.error(translate("video.imageAssetHasNoMediaStorageKeyUploadIt"));
                return;
            }
            const emptySlots = findEmptyFirstLastFrameSlots(references);
            if (!emptySlots.length) {
                message.warning(translate("video.firstLastFrameOnlyTwoImages"));
                return;
            }
            const targetSlot = emptySlots[0];
            setReferences((current) =>
                setFirstLastFrameSlot(current, targetSlot, {
                    id: nanoid(),
                    name: payload.title,
                    type: payload.mimeType,
                    dataUrl: payload.dataUrl,
                    storageKey: payload.storageKey,
                    objectStorage: payload.objectStorage,
                    frameRole: targetSlot,
                }),
            );
            setAssetPickerOpen(false);
            return;
        }
        // 文生视频下插入素材同样先切模式，再按目标模式校验上限，否则会被"文生视频不能携带素材"挡掉。
        const mode = resolveModeForReferences(payload.kind === "image" ? 1 : 0, payload.kind === "video" ? 1 : 0, payload.kind === "audio" ? 1 : 0);
        if (payload.kind === "image" && !canAddReferences(1, 0, mode) || payload.kind === "video" && !canAddReferences(0, 1, mode) || payload.kind === "audio" && !canAddReferences(0, 0, mode, 1)) return;
        if (payload.kind === "text") {
            setPrompt(payload.content);
        } else if (payload.kind === "image") {
            if (!payload.storageKey) {
                message.error(translate("video.imageAssetHasNoMediaStorageKeyUploadIt"));
            } else {
                setReferences((current) =>
                    [
                        ...current,
                        {
                            id: nanoid(),
                            name: payload.title,
                            type: payload.mimeType,
                            dataUrl: payload.dataUrl,
                            storageKey: payload.storageKey,
                            objectStorage: payload.objectStorage,
                        },
                    ],
                );
                applyModeForReferences(mode);
            }
        } else if (payload.kind === "video") {
            if (!hasPlayableVideoUrl(payload.url)) {
                message.error(translate("video.videoAssetURLIsEmpty"));
                return;
            }
            setVideoReferences((current) =>
                [
                    ...current,
                    {
                        id: nanoid(),
                        name: payload.title,
                        type: "video/mp4",
                        url: payload.url,
                        storageKey: payload.storageKey,
                        width: payload.width,
                        height: payload.height,
                        objectStorage: payload.objectStorage,
                    },
                ],
            );
            applyModeForReferences(mode);
        } else if (payload.kind === "audio") {
            setAudioReferences((current) => [
                ...current,
                {
                    id: nanoid(),
                    name: payload.title,
                    type: payload.mimeType || "audio/mpeg",
                    url: payload.url,
                    storageKey: payload.storageKey,
                    bytes: payload.bytes,
                    durationMs: payload.durationMs,
                    objectStorage: payload.objectStorage,
                },
            ]);
            applyModeForReferences(mode);
        }
        setAssetPickerOpen(false);
    };

    const renameConversationTitle = async (conversationId: string, title: string) => {
        await renameGenerationLogTitle(conversationId, title);
        setConversations((current) => {
            const nextConversations = current.map((conversation) => (conversation.id === conversationId ? { ...conversation, title } : conversation));
            conversationsRef.current = nextConversations;
            return nextConversations;
        });
    };

    const deleteConversation = async (conversationId: string) => {
        if (isSessionBusy(conversationId)) {
            message.warning(translate("video.generationIsRunningStopItOrWait"));
            return;
        }
        const conversation = conversationsRef.current.find((item) => item.id === conversationId);
        const mediaKeys = collectRoundMediaKeys(conversation?.rounds || []);
        await deleteGenerationLogs([conversationId], mediaKeys);
        if (activeIdRef.current === conversationId) {
            newConversation();
        }
        await refreshConversations();
    };

    const conversationItems = buildVideoConversationItems(conversations, activeId, selectedIds, isSessionBusy);
    const [videoPreview, setVideoPreview] = useState<ReferenceVideo | null>(null);
    const audioReferenceChips: CreationReferenceChip[] = audioReferences.map((reference, index) => {
        const uploading = uploadingReferenceIds.includes(reference.id);
        const label = seedanceReferenceLabel("audio", index);
        return {
            id: reference.id,
            label: uploading ? translate("video.uploading", { value0: label }) : label,
            preview: (
                <div className="relative grid size-11 place-items-center rounded-xl bg-[var(--studio-surface-hover)] text-[var(--studio-ink)]" title={reference.name}>
                    <AudioLines className="size-5" aria-hidden="true" />
                    {uploading ? (
                        <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white">
                            <LoaderCircle className="size-4 animate-spin" />
                        </span>
                    ) : null}
                </div>
            ),
            onRemove: () => setAudioReferences((current) => current.filter((item) => item.id !== reference.id)),
        };
    });
    const referenceChips: CreationReferenceChip[] = [
        ...references.map((reference, index) => {
            const uploading = uploadingReferenceIds.includes(reference.id);
            return {
                id: reference.id,
                label: uploading ? translate("video.uploading", { value0: seedanceReferenceLabel("image", index) }) : seedanceReferenceLabel("image", index),
                preview: (
                    <div className="relative size-11">
                        <ReferenceImagePreview reference={reference} size={44} mask={uploading ? undefined : translate("video.preview")} />
                        {uploading ? (
                            <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white">
                                <LoaderCircle className="size-4 animate-spin" />
                            </span>
                        ) : null}
                    </div>
                ),
                onRemove: () => setReferences((current) => current.filter((item) => item.id !== reference.id)),
            };
        }),
        ...videoReferences
            .filter((reference) => hasPlayableVideoUrl(reference.url))
            .map((reference, index) => {
                const uploading = uploadingReferenceIds.includes(reference.id);
                return {
                    id: reference.id,
                    label: uploading ? translate("video.uploading", { value0: seedanceReferenceLabel("video", index) }) : seedanceReferenceLabel("video", index),
                    preview: (
                        <div
                            className={`group relative size-11 ${uploading ? "" : "cursor-pointer"}`}
                            onClick={() => {
                                if (!uploading) setVideoPreview(reference);
                            }}
                        >
                            <StoredVideo storageKey={reference.storageKey} url={reference.url} objectStorage={reference.objectStorage} className="size-11 rounded-xl object-cover" />
                            {uploading ? null : (
                                <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-xl bg-black/0 text-white opacity-0 transition-opacity group-hover:bg-black/35 group-hover:opacity-100">
                                    <VideoIcon className="size-5" />
                                </span>
                            )}
                            {uploading ? (
                                <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white">
                                    <LoaderCircle className="size-4 animate-spin" />
                                </span>
                            ) : null}
                        </div>
                    ),
                    onRemove: () => setVideoReferences((current) => current.filter((item) => item.id !== reference.id)),
                };
            }),
        ...audioReferenceChips,
    ];
    // 「最近上传」按素材类型回填到对应的参考列表，视频/音频回填时带上时长，保持 2-15 秒校验有效。
    const addRecentReference = (asset: RecentReferenceAsset) => {
        const mode = resolveModeForReferences(asset.kind === "image" ? 1 : 0, asset.kind === "video" ? 1 : 0, asset.kind === "audio" ? 1 : 0);
        if (asset.kind === "audio") {
            if (
                audioReferences.some((reference) => reference.url === asset.url || Boolean(asset.storageKey && reference.storageKey === asset.storageKey)) ||
                !canAddReferences(0, 0, mode, 1)
            ) return;
            setAudioReferences((current) => {
                if (current.some((reference) => reference.url === asset.url || Boolean(asset.storageKey && reference.storageKey === asset.storageKey))) return current;
                return [
                    ...current,
                    {
                        id: nanoid(),
                        name: asset.name || "参考音频",
                        type: /\.wav$/i.test(asset.name || asset.url) ? "audio/wav" : "audio/mpeg",
                        url: asset.url,
                        storageKey: asset.storageKey,
                        durationMs: asset.durationMs,
                    },
                ];
            });
            applyModeForReferences(mode);
            return;
        }
        if (asset.kind === "video") {
            if (videoReferences.some((reference) => reference.url === asset.url) || !canAddReferences(0, 1, mode)) return;
            setVideoReferences((current) => {
                if (current.some((reference) => reference.url === asset.url)) return current;
                return [...current, { id: nanoid(), name: asset.name || translate("generation.referenceVideo_6ae00d"), type: "video/*", url: asset.url, storageKey: asset.storageKey, durationMs: asset.durationMs }];
            });
            applyModeForReferences(mode);
            return;
        }
        if (references.some((reference) => reference.dataUrl === asset.url) || !canAddReferences(1, 0, mode)) return;
        setReferences((current) => {
            if (current.some((reference) => reference.dataUrl === asset.url)) return current;
            return [...current, { id: nanoid(), name: asset.name || translate("video.recentReferenceImages"), type: "image/*", dataUrl: asset.url, storageKey: asset.storageKey }];
        });
        applyModeForReferences(mode);
    };
    const composerActions: CreationComposerAction[] = [
        ...(isFirstLastFrameMode
            ? []
            : [
                  {
                      key: "upload",
                      label: translate("video.assets"),
                      icon: <Upload className="size-3.5" />,
                      popoverContent: (
                          <RecentReferenceAssetPicker
                              assets={recentReferenceAssets}
                              selectedUrls={[
                                  ...references.map((reference) => reference.dataUrl),
                                  ...videoReferences.map((reference) => reference.url),
                                  ...audioReferences.map((reference) => reference.url),
                              ]}
                              selectedStorageKeys={[
                                  ...references.map((reference) => reference.storageKey || ""),
                                  ...videoReferences.map((reference) => reference.storageKey || ""),
                                  ...audioReferences.map((reference) => reference.storageKey || ""),
                              ].filter(Boolean)}
                              onSelect={addRecentReference}
                          />
                      ),
                      onClick: () => fileInputRef.current?.click(),
                  },
              ]),
        {
            key: "prompt-library",
            label: translate("video.promptLibrary"),
            icon: <BookOpen className="size-3.5" />,
            onClick: () => setPromptDialogOpen(true),
        },
        {
            key: "optimize-prompt",
            label: translate("video.optimizePromptWithAI"),
            icon: <Sparkles className="size-3.5" />,
            placement: "submit",
            iconOnly: true,
            disabled: !prompt.trim() || isStreaming || isQueued || activeConversationPending || isPromptOptimizing,
            loading: isPromptOptimizing,
            onClick: () => void optimizePrompt({
                operationId: "video-page",
                generationType: "video",
                prompt,
                generationStyleIds: effectiveSelectedStyles.map((style) => style.id),
                imageReferences: promptReferences,
                onSuccess: (optimizedPrompt) => setPrompt(reconcileImageMentions(optimizedPrompt, promptReferences, previousImageReferencesRef.current)),
            }),
        },
        {
            key: "assets",
            label: translate("video.assetLibrary"),
            icon: <FolderPlus className="size-3.5" />,
            onClick: () => setAssetPickerOpen(true),
        },
        {
            key: "settings",
            label: settingsSummary || translate("video.moreSettings"),
            className: settingsSummary ? "creation-composer-action-settings" : undefined,
            icon: <Cog className="size-3.5" />,
            onClick: () => setSettingsOpen(true),
        },
    ];
    // 工作流草案确认卡片：草案轮要求用户确认图片模型与参数，未显式选择时回退有效配置默认值。
    // 设置项与图片生成页"更多设置"保持一致（画质/清晰度/比例 + 模型），卡片作为消息内联在草案轮下方展示。
    const workflowImageSettingsNode = workflowChargingNext ? (
        <div className="space-y-4 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3">
            <div className="text-sm font-semibold text-[var(--studio-ink)]">{translate("video.imageGenerationSettings")}</div>
            <p className="text-xs leading-relaxed text-[var(--studio-muted)]">{translate("video.selectQualityResolutionAspectRatioAndModelBeforeConfirming")}</p>
            <ImageSettingsPanel
                config={{ ...effectiveConfig, imageModel: workflowImageModel, size: workflowImageSize, quality: workflowImageQuality, imageResolution: workflowImageResolution }}
                onConfigChange={handleWorkflowImageSettingChange}
                theme={theme}
                showTitle={false}
                showCount={false}
                className="space-y-4 px-0 py-0"
            />
            <div>
                <label className="mb-1.5 block text-sm font-semibold text-[var(--studio-ink)]">{translate("video.model")}</label>
                <ModelPicker
                    config={effectiveConfig}
                    value={workflowImageModel}
                    onChange={(value) =>
                        updateWorkflowImageSelection({
                            imageModel: value,
                            imageResolution: resolveSupportedImageResolution(effectiveConfig.modelCosts, value, workflowImageResolution),
                        })
                    }
                    capability="image"
                    fullWidth
                />
            </div>
        </div>
    ) : null;
    // 工作流图片确认轮的视频参数卡片：确认生成视频前要求用户确认比例/清晰度/时长，未显式选择时回退有效配置默认值。
    // 设置项与视频设置面板保持一致（比例/清晰度/时长），卡片作为消息内联在图片确认轮下方展示。
    const workflowVideoSettingsNode = workflowImageConfirmNext ? (
        <div className="space-y-4 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3">
            <div className="text-sm font-semibold text-[var(--studio-ink)]">{translate("video.videoGenerationSettings")}</div>
            <p className="text-xs leading-relaxed text-[var(--studio-muted)]">{translate("video.confirmVideoAspectRatioResolutionAndDurationToGenerate")}</p>
            <VideoSettingsPanel
                config={{ ...effectiveConfig, size: workflowVideoSize, vquality: workflowVideoResolution, videoSeconds: workflowVideoSeconds }}
                followsFirstFrame={workflowFollowsFirstFrame}
                onConfigChange={handleWorkflowVideoSettingChange}
                theme={theme}
                showTitle={false}
                showGenerationMode={false}
                showDuration
                className="space-y-4 px-0 py-0"
            />
        </div>
    ) : null;
    // 工作流草案待确认且图片参数未选完时，聊天区"确认生成"按钮置灰并提示；选完参数后恢复可点。
    // 图片确认轮要求先确认视频参数（比例/清晰度/时长），再校验视频报价与余额。
    const workflowConfirmDisabledReasons =
        workflowChargingNext && !workflowImageSelectionComplete
            ? { 确认生成: translate("video.selectImageModelAndParametersFirst") }
            : workflowImageConfirmNext
              ? (() => {
                    if (!workflowVideoSelectionComplete) return { 用这些图片生成视频: translate("video.confirmVideoAspectRatioResolutionAndDuration") };
                    const videoQuote = workflowVideoStageQuote;
                    if (!videoQuote || videoQuote.credits == null) return { 用这些图片生成视频: translate("video.fetchingVideoQuote") };
                    if (serverWorkflowQuote && !serverWorkflowQuote.available) return { 用这些图片生成视频: serverWorkflowQuote.reason || translate("video.videoWorkflowQuoteUnavailable") };
                    if (videoQuote.credits !== null && videoQuote.credits !== undefined && creditBalance !== null && creditBalance !== undefined && creditAmount(videoQuote.credits).greaterThan(creditBalance)) {
                        return { 用这些图片生成视频: translate("video.insufficientCreditsVideoNeedsCredits", { value0: videoQuote.credits }) };
                    }
                    return undefined;
                })()
              : undefined;
    // 仅把设置卡片内联到当前活跃草案轮（最后一条带"确认生成"choice 的助手消息）所在轮次，历史草案轮不重复展示。
    const draftChoiceUserRoundId = (() => {
        const draft = liveDraftChoiceRound;
        if (!draft) return null;
        const index = chatMessages.findIndex((message) => message.id === draft.id);
        for (let cursor = index - 1; cursor >= 0; cursor--) {
            if (chatMessages[cursor].role === "user") return chatMessages[cursor].id;
        }
        return null;
    })();
    // 仅把视频参数卡片内联到当前活跃图片确认轮（最后一条带"用这些图片生成视频"choice 的助手消息）所在轮次。
    const imageConfirmUserRoundId = (() => {
        const confirm = liveImageConfirmChoiceRound;
        if (!confirm) return null;
        const index = chatMessages.findIndex((message) => message.id === confirm.id);
        for (let cursor = index - 1; cursor >= 0; cursor--) {
            if (chatMessages[cursor].role === "user") return chatMessages[cursor].id;
        }
        return null;
    })();
    // 聊天区用户消息里的 @ 引用按图片/视频编号渲染成与输入框一致的芯片。
    const renderVideoUserContent = ({ userText, attachments }: { userText: string; attachments?: ChatAttachment[] }) => {
        const mentionReferences = chatAttachmentsToMentionReferences(attachments, seedanceReferenceLabel);
        return mentionReferences.length ? <PromptMentionText text={userText} references={mentionReferences} /> : userText;
    };
    const durationThreadMessages = durationContinueReady
        ? chatMessages.map((message, index, all) => {
              if (message.role !== "assistant" || !message.action?.options?.some((option) => option.action === "adjust_video_duration")) return message;
              const laterAdjustment = all.slice(index + 1).some((item) => item.role === "assistant" && item.action?.options?.some((option) => option.action === "adjust_video_duration"));
              if (laterAdjustment) return message;
              const userText = [...all.slice(0, index)].reverse().find((item) => item.role === "user" && item.text.trim())?.text || durationContinuePrompt;
              if (!userText || !message.action) return message;
              return {
                  ...message,
                  action: {
                      ...message.action,
                      type: "choice" as const,
                      options: [{ label: translate("video.continueAfterSettings"), value: userText, action: "continue_after_duration" }],
                  },
              };
          })
        : chatMessages;
    const skillThreadMessages = modelConfigContinueReady && modelConfigRoundId === "live"
        ? durationThreadMessages.map((message, index, all) => {
              const isModelPrompt = message.role === "assistant" && message.action?.options?.some((option) => option.action === ASK_USER_MODEL_CONFIG);
              const laterPrompt = all.slice(index + 1).some((item) => item.role === "assistant" && item.action?.options?.some((option) => option.action === ASK_USER_MODEL_CONFIG));
              if (!isModelPrompt || laterPrompt || !message.action) return message;
              return {
                  ...message,
                  action: {
                      ...message.action,
                      type: "choice" as const,
                      options: [{ label: translate("agentActions.continueAfterModelConfig"), value: MODEL_CONFIG_CONFIRMED_MESSAGE, action: CONTINUE_AFTER_MODEL_CONFIG }],
                  },
              };
          })
        : durationThreadMessages;
    const chatThreadSection = buildChatThreadSection(
        skillThreadMessages,
        completedThinkings,
        activeThinking,
        streamingText,
        toolCalls,
        (data, round, call) => {
            const roundReferences = splitChatAttachments(round?.attachments);
            const workflowReferences = workflowResultImageReferences(data);
            const imageNodes = renderLiveWorkflowImages(data, call);
            if (imageNodes) return imageNodes;
            return renderResultVideos(data, {
                uploadingObjectStorageId,
                onDownload: downloadVideo,
                onSaveAsset: saveResultToAssets,
                onUploadObjectStorage: uploadResultToObjectStorage,
                onOpenDetail: (video, creditInfo) =>
                    setResultDetail({
                        media: { id: video.id, storageKey: video.storageKey, kind: "video", url: video.url, sourceUrl: video.sourceUrl, ossUrl: video.objectStorage?.url, width: video.width, height: video.height, bytes: video.bytes, durationMs: video.durationMs, mimeType: video.mimeType, chargedCredits: creditInfo?.chargedCredits, imagePassCovered: creditInfo?.imagePassCovered },
                        prompt: round?.userText || prompt,
                        references: workflowReferences.length ? workflowReferences : roundReferences.images.length ? roundReferences.images : references,
                        videoReferences: roundReferences.videos.length ? roundReferences.videos : videoReferences,
                        onDownload: () => downloadVideo(video),
                    }),
            });
        },
        // 执行中占位动画：图片工具与图片生成页面同款动画卡片（首尾帧工作流图片阶段），视频工具走视频动画卡片
        (call) => renderPendingImageToolCall(call) ?? renderPendingVideoToolCall(call),
        workflowConfirmDisabledReasons,
        (roundId) => {
            const poseJob = poseWhitemodelJobs[roundId];
            if (poseJob) {
                return (
                    <PoseWhitemodelCard
                        source={poseJob.source}
                        videoName={poseJob.videoName}
                        previewVideoUrl={poseJob.previewVideoUrl}
                        onUploaded={(uploaded) => {
                            recordRecentReferenceAsset({
                                kind: "video",
                                url: uploaded.objectStorage?.url || uploaded.url,
                                storageKey: uploaded.storageKey,
                                name: `${poseJob.videoName.replace(/\.[^.]+$/, "")}-白膜.mp4`,
                            });
                        }}
                    />
                );
            }
            if (draftChoiceUserRoundId && roundId === draftChoiceUserRoundId) return workflowImageSettingsNode;
            if (imageConfirmUserRoundId && roundId === imageConfirmUserRoundId) return workflowVideoSettingsNode;
            return null;
        },
        renderVideoUserContent,
        isStreaming || isQueued,
    );
    // 聊天区已实时渲染的生成轮次不再进入历史区，避免同一轮重复展示；纯文本对话保留在聊天区。
    // 当前会话激活时（chatMessages 非空），已落库的纯对话轮次也在聊天区渲染过，历史区一并跳过；
    // 刷新或切换会话后 chatMessages 清空，历史区恢复完整展示（含纯对话轮次）。
    const liveRoundIds = new Set(chatMessages.filter((item) => item.role === "tool").map((item) => item.id));
    const hideDialogueRounds = chatMessages.length > 0;
    const displayedConversation =
        activeConversation && (liveRoundIds.size || hideDialogueRounds)
            ? {
                  ...activeConversation,
                  rounds: activeConversation.rounds.filter((round) => {
                      if (liveRoundIds.has(round.id)) return false;
                      return !(hideDialogueRounds && !round.result && !round.stages?.length);
                  }),
              }
            : activeConversation;
    const interactiveChoiceRoundId = chatMessages.length
        ? undefined
        : [...(activeConversation?.rounds ?? [])].reverse().find((round) => round.choices?.length && round.result?.status !== "success" && round.result?.status !== "pending" && !round.result?.video?.url)?.id;
    const liveEchoCallIds = new Set(
        chatMessages
            .map((item) => (item.questionEcho ? readAskUserCallId(item.questionEcho) : ""))
            .filter(Boolean),
    );
    const threadSections = displayedConversation
        ? buildVideoThreadSections(displayedConversation, liveRoundIds, {
              uploadingObjectStorageId,
              onDownload: downloadVideo,
              onSaveAsset: saveResultToAssets,
              onUploadObjectStorage: uploadResultToObjectStorage,
              onOpenDetail: openVideoResultDetail,
              onRegenerate: regenerateRound,
              onResumeFailed: resumeFailedVideo,
              onAdjustDuration: beginDurationAdjustment,
              onOpenModelSettings: beginModelConfigAdjustment,
              onModelConfigContinue: () => void handleActionReply(MODEL_CONFIG_CONFIRMED_MESSAGE),
              modelConfigContinueRoundId: modelConfigContinueReady ? modelConfigRoundId : "",
              onDurationContinue: (prompt) => void handleActionReply(prompt),
              durationContinuePrompt: durationContinueReady ? durationContinuePrompt : "",
              interactiveChoiceRoundId,
              onChoiceReply: (value) => void handleActionReply(value),
              onUploadChoice: () => openReferenceUpload("image"),
              onUploadVideoChoice: () => openReferenceUpload("video"),
              onPromptEdit: handlePromptEdit,
              choiceDisabledReasons: workflowConfirmDisabledReasons,
              sessionTimeline,
              excludedEchoCallIds: liveEchoCallIds,
          })
        : [];
    // 历史记录与当前生成中消息同时展示，避免续写时把已保存历史临时隐藏。
    const activeHistory = conversationHistory?.id === activeId ? conversationHistory : null;
    const historyMessagesWithEchoes: ChatMessageItem[] = activeHistory?.messages.length
        ? injectAskUserEchoesIntoHistoryMessages(activeHistory.messages, sessionTimeline, liveEchoCallIds)
        : !displayedConversation?.rounds.length
          ? injectAskUserEchoesIntoHistoryMessages([], sessionTimeline, liveEchoCallIds)
          : [];
    const historyThreadSection = historyMessagesWithEchoes.length
        ? buildChatThreadSection(historyMessagesWithEchoes, [], null, null, [], () => null, undefined, undefined, undefined, renderVideoUserContent)
        : null;
    const allThreadSections = [
        ...(historyThreadSection ? [{ ...historyThreadSection, id: `history-${activeId}` }] : []),
        ...threadSections,
        ...(chatThreadSection ? [chatThreadSection] : []),
    ];

    return (
        <>
            <input
                ref={fileInputRef}
                type="file"
                accept={isUpscaleMode ? "video/mp4,video/quicktime,video/*" : "image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav,.mp3,.wav"}
                multiple={!isUpscaleMode}
                className="hidden"
                onChange={(event) => {
                    void addReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            <input
                ref={uploadChoiceInputRef}
                type="file"
                accept="image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav,.mp3,.wav"
                multiple
                className="hidden"
                onChange={(event) => {
                    void handleUploadFromChoice(event.target.files);
                    event.target.value = "";
                }}
            />
            <Modal
                open={videoChoicePickerOpen}
                title="选择参考视频"
                footer={null}
                mask={{ closable: true }}
                onCancel={() => setVideoChoicePickerOpen(false)}
                width={520}
            >
                <div className="space-y-4 pt-2">
                    <Button
                        type="primary"
                        block
                        icon={<Upload className="size-4" />}
                        onClick={() => {
                            setVideoChoicePickerOpen(false);
                            const input = uploadChoiceInputRef.current;
                            if (!input) return;
                            input.accept = "video/mp4,video/quicktime,video/*";
                            input.click();
                        }}
                    >
                        从本地上传视频
                    </Button>
                    <div>
                        <div className="mb-2 text-xs font-medium text-[var(--studio-muted)]">或直接使用最近上传的视频</div>
                        <div className="grid max-h-72 grid-cols-3 gap-2.5 overflow-y-auto">
                            {recentReferenceAssets
                                .filter((asset) => asset.kind === "video")
                                .map((asset) => (
                                    <button
                                        key={asset.storageKey || asset.url}
                                        type="button"
                                        className="group relative aspect-square overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black/80 text-left transition hover:border-[var(--studio-action)]"
                                        onClick={() => void handleSelectRecentVideoForChoice(asset)}
                                    >
                                        <video
                                            src={asset.url}
                                            muted
                                            playsInline
                                            preload="metadata"
                                            className="h-full w-full object-cover"
                                        />
                                        <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/40">
                                            <Play className="size-5 text-white" />
                                        </span>
                                        <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 py-0.5 text-[11px] text-white">
                                            {asset.name}
                                        </span>
                                    </button>
                                ))}
                        </div>
                    </div>
                </div>
            </Modal>

            <CreationWorkspace
                sidebar={{
                    heading: translate("video.startCreating"),
                    items: conversationItems,
                    loading: conversationsLoading,
                    hasMore: hasMoreConversations,
                    loadError: conversationsError ? translate("generation.failedToLoadConversations") : null,
                    onLoadMore: loadMoreConversations,
                    onRetry: () => void retryConversations(),
                    managementMode,
                    hasSelection: selectedIds.length > 0,
                    mobileOpen: mobileSidebarOpen,
                    onOpenMobile: () => setMobileSidebarOpen(true),
                    onCloseMobile: () => setMobileSidebarOpen(false),
                    onCreate: newConversation,
                    onToggleManagement: () => setManagementMode((current) => !current),
                    onToggleSelectAll: toggleAll,
                    onDeleteSelected: () => setDeleteConfirmOpen(true),
                    onSelectConversation: (conversationId) => {
                        const conversation = conversations.find((item) => item.id === conversationId);
                        if (conversation) {
                            selectConversation(conversation);
                        }
                    },
                    onToggleConversation: (conversationId, checked) => setSelectedIds((current) => (checked ? Array.from(new Set([...current, conversationId])) : current.filter((item) => item !== conversationId))),
                    onRenameConversation: renameConversationTitle,
                    onDeleteConversation: deleteConversation,
                }}
                thread={{
                    sections: allThreadSections,
                    onActionReply: (value) => void handleActionReply(value),
                    onPromptEdit: handlePromptEdit,
                    onAdjustDuration: (seconds) => beginDurationAdjustment(seconds),
                    onOpenModelSettings: () => beginModelConfigAdjustment("live"),
                    onUploadImage: () => openReferenceUpload("image"),
                    onUploadVideo: () => openReferenceUpload("video"),
                    emptyState: (
                        <div className="flex h-full flex-col justify-center pb-28 pt-12">
                            <div className="relative mx-auto w-full max-w-5xl px-6 sm:px-10 lg:-left-4 lg:px-3">
                                <div className="relative -top-[10%] max-w-2xl">
                                    <div className="mb-5 flex items-center gap-2.5 text-[11px] font-semibold uppercase text-[var(--studio-action)]">
                                        <span className="text-[var(--studio-faint)]">01</span>
                                        Video Generation Workspace
                                    </div>
                                    <h2 className="text-[clamp(52px,8vw,108px)] font-black uppercase leading-[0.82] text-[var(--studio-ink)]">
                                        Video
                                        <br />
                                        <span className="text-transparent [-webkit-text-stroke:1px_var(--studio-ink)]">Agent</span>
                                    </h2>
                                    <p className="mt-7 max-w-lg text-base leading-7 text-[var(--studio-text)]">{translate("video.startWithAPromptForCameraMotionSubjectAction")}</p>
                                </div>
                            </div>
                        </div>
                    ),
                }}
                pendingQuestion={
                    pendingQuestion ? (
                        <AgentQuestionCard
                            payload={pendingQuestion}
                            submitting={submittingQuestion}
                            attachedReferences={[
                                ...references.map((reference) => ({ id: reference.id, name: reference.name, kind: "image" as const })),
                                ...videoReferences.map((reference) => ({ id: reference.id, name: reference.name, kind: "video" as const })),
                            ]}
                            onUploadImage={() => openReferenceUpload("image")}
                            onUploadVideo={() => openReferenceUpload("video")}
                            onOpenModelConfig={() => setSettingsOpen(true)}
                            onSubmit={(answers, skipped) => void handleSubmitQuestionAnswers(answers, skipped)}
                        />
                    ) : undefined
                }
                composer={{
                    composerModule: "video",
                    modelPicker: (
                        <ModelPicker
                            config={effectiveConfig}
                            value={model}
                            onChange={(value) => {
                                updateConfig("videoModel", value);
                                const reconciled = reconcileVideoSettingsForModel(effectiveConfig, value);
                                const nextMode = reconciled.videoGenerationMode || config.videoGenerationMode;
                                if (reconciled.videoGenerationMode) updateConfig("videoGenerationMode", reconciled.videoGenerationMode);
                                if (reconciled.vquality) updateConfig("vquality", reconciled.vquality);
                                if (nextMode !== "video-upscale" && reconciled.size) updateConfig("size", reconciled.size);
                                if (nextMode !== "video-upscale" && reconciled.videoSeconds) updateConfig("videoSeconds", reconciled.videoSeconds);
                            }}
                            capability="video"
                            modelOptions={availableVideoModelsForMode(effectiveConfig, config.videoGenerationMode)}
                            showChannel={false}
                            className="creation-composer-model-picker min-w-0 max-w-52"
                        />
                    ),
                    agentLabel: "Video Agent",
                    value: prompt,
                    placeholder: translate("video.describeCameraMotionSubjectActionAtmosphereAndVisualStyle"),
                    references: isFirstLastFrameMode ? audioReferenceChips : referenceChips,
                    referencesSlot: isFirstLastFrameMode ? (
                        <FirstLastFrameUploader
                            firstFrame={firstLastFrameSlots.first}
                            lastFrame={firstLastFrameSlots.last}
                            uploadingIds={uploadingReferenceIds}
                            recentImages={recentImageAssets}
                            disabled={isStreaming || isQueued || activeConversationPending}
                            onUploadFile={(slot, file) => void uploadFirstLastFrameFile(slot, file)}
                            onSelectRecent={selectRecentFirstLastFrame}
                            onRemove={removeFirstLastFrame}
                        />
                    ) : undefined,
                    imageReferences: promptReferences,
                    styleOptions,
                    selectedStyles,
                    styleLoading,
                    styleError,
                    skillOptions,
                    selectedSkill,
                    selectedSkills,
                    skillLoading,
                    skillError,
                    skillTargetType: "video",
                    actions: composerActions,
                    creationMode,
                    onCreationModeChange: handleCreationModeChange,
                    chatModeLocked: currentTaskUsesSkill,
                    running: isStreaming || activeConversationPending,
                    queued: isQueued,
                    canSubmit: canGenerate,
                    stopping: isStopping || pendingStopping,
                    focusWhenValueSet: focusInitialPrompt,
                    creditCost,
                    actualCostSettlement,
                    quoteUnavailableReason: activeQuote && !activeQuote.available ? activeQuote.reason : undefined,
                    onChange: setPrompt,
                    onStyleSelect: (style) => setSelectedStyles([style]),
                    onStyleRemove: (styleId) => setSelectedStyles((current) => current.filter((style) => style.id !== styleId)),
                    onSkillSelect: (skill) => setSelectedSkill(skill),
                    onSkillsChange: handleSkillsChange,
                    onRefreshSkills: refreshSkills,
                    onSkillRemove: () => {
                        setSelectedSkills([]);
                        clearResumedSkillConversation("video");
                    },
                    onPasteImages: (files) => void addReferences(files),
                    onSubmit: () => void generate(),
                    onStop: isStreaming || isQueued
                        ? () => void runCancelWithProviderRequestPolicy(modal, (forfeit) => cancelMessage(forfeit), activeVideoTaskIds()).catch((error) => message.error(error instanceof Error ? error.message : translate("chat.failedToStopGeneration")))
                        : activeConversationPending ? () => void stopPendingGeneration() : undefined,
                }}
                settings={{
                    open: settingsOpen,
                    title: translate("video.videoSettings"),
                    onClose: closeVideoSettings,
                    content: (
                        <div className="space-y-4">
                            <VideoSettingsPanel config={config} onConfigChange={handleVideoSettingsChange} theme={theme} showTitle={false} upscaleVideoDurationSeconds={upscaleDetectedSeconds} className="space-y-4 px-0 py-0" />
                            {activeQuote !== null && (!activeQuote.available || (!selectedSkill?.workflowType && referenceIssue) || workflowBalanceInsufficient) ? (
                                <div className="flex items-start gap-1.5 text-xs leading-relaxed" style={{ color: theme.node.muted }}>
                                    <HelpCircle className="mt-px size-3.5 shrink-0" />
                                    <span>{workflowBalanceInsufficient && creditCost !== null && creditCost !== undefined && creditBalance !== null && creditBalance !== undefined ? translate("video.insufficientCreditsWorkflowNeedsAvailable", { value0: creditRequirement.requiredCredits ?? 0, value1: creditRequirement.availableCredits ?? 0 }) : activeQuote.available ? referenceIssue : activeQuote.reason}</span>
                                </div>
                            ) : null}
                            {workflowChargingNext && serverWorkflowQuote?.available ? (
                                <div className="flex items-start gap-1.5 text-xs leading-relaxed" style={{ color: theme.node.muted }}>
                                    <HelpCircle className="mt-px size-3.5 shrink-0" />
                                    <span>{translate("video.workflowStageQuote")}{serverWorkflowQuote.stages.map((stage) => translate("video.credits", { value0: stage.displayName, value1: String(stage.credits) })).join("，")}</span>
                                </div>
                            ) : null}
                            {workflowImageConfirmNext && workflowVideoStageQuote?.credits != null ? (
                                <div className="flex items-start gap-1.5 text-xs leading-relaxed" style={{ color: theme.node.muted }}>
                                    <HelpCircle className="mt-px size-3.5 shrink-0" />
                                    <span>
                                        {translate("video.videoGenerationQuote")}{workflowVideoStageQuote.displayName} {workflowVideoStageQuote.credits} {translate("video.credits_10939f")}</span>
                                </div>
                            ) : null}
                        </div>
                    ),
                }}
            />

            <PromptSelectDialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen} onSelect={setPrompt} />
            <Modal title={translate("video.editPromptAndRegenerate")} open={promptEditDialogOpen} onOk={submitPromptEdit} onCancel={() => setPromptEditDialogOpen(false)} okText={translate("video.submitChanges")} cancelText={translate("video.cancel")} destroyOnHidden>
                {promptEditMode === "three" ? (
                    <div className="space-y-4">
                        <div>
                            <label className="mb-1 block text-sm font-medium">{translate("video.firstFramePrompt")}</label>
                            <Input.TextArea rows={5} value={promptEditValue.firstFrame} onChange={(event) => setPromptEditValue((current) => ({ ...current, firstFrame: event.target.value }))} />
                        </div>
                        <div>
                            <label className="mb-1 block text-sm font-medium">{translate("video.lastFramePrompt")}</label>
                            <Input.TextArea rows={5} value={promptEditValue.lastFrame} onChange={(event) => setPromptEditValue((current) => ({ ...current, lastFrame: event.target.value }))} />
                        </div>
                        <div>
                            <label className="mb-1 block text-sm font-medium">{translate("video.videoPrompt")}</label>
                            <Input.TextArea rows={5} value={promptEditValue.video} onChange={(event) => setPromptEditValue((current) => ({ ...current, video: event.target.value }))} />
                        </div>
                    </div>
                ) : (
                    <Input.TextArea rows={6} autoFocus value={promptEditValue.video} onChange={(event) => setPromptEditValue((current) => ({ ...current, video: event.target.value }))} placeholder={translate("video.enterRevisedPrompt_48af09")} />
                )}
            </Modal>
            <AssetPickerModal open={assetPickerOpen} defaultTab="my-assets" onInsert={(payload) => void insertPickedAsset(payload)} onClose={() => setAssetPickerOpen(false)} />
            <Modal title={translate("video.deleteConversation")} open={deleteConfirmOpen} onCancel={() => setDeleteConfirmOpen(false)} onOk={deleteSelected} okText={translate("video.delete")} okButtonProps={{ danger: true }} cancelText={translate("video.cancel")}>
                {translate("video.deleteSelected")}{selectedIds.length} {translate("video.conversations")}</Modal>
            <Modal open={Boolean(videoPreview)} title={translate("video.referenceVideoPreview")} footer={null} onCancel={() => setVideoPreview(null)} width={720} centered destroyOnHidden>
                {videoPreview ? <StoredVideoPlayer video={videoPreview} /> : null}
            </Modal>
            <ResultDetailDialog detail={resultDetail} onClose={() => setResultDetail(null)} />
        </>
    );
}

/** 聊天区该轮用户消息的参考附件按类型拆分为详情弹窗使用的图片/视频引用。 */
function splitChatAttachments(attachments: ChatAttachment[] | undefined): { images: ReferenceImage[]; videos: ReferenceVideo[] } {
    const images: ReferenceImage[] = [];
    const videos: ReferenceVideo[] = [];
    for (const attachment of attachments || []) {
        if (!attachment.url.trim() && !attachment.storageKey?.trim()) continue;
        if (attachment.type?.startsWith("video/")) {
            videos.push({
                id: attachment.id,
                name: attachment.name,
                type: attachment.type || "video/*",
                url: attachment.url,
                ...(attachment.storageKey ? { storageKey: attachment.storageKey } : {}),
            });
        } else if (!attachment.type?.startsWith("audio/")) {
            images.push({
                id: attachment.id,
                name: attachment.name,
                type: attachment.type || "image/*",
                dataUrl: attachment.url,
                ...(attachment.storageKey ? { storageKey: attachment.storageKey } : {}),
            });
        }
    }
    return { images, videos };
}

/** 从视频工作流工具结果恢复实际提交给模型的首帧、尾帧引用。 */
function workflowResultImageReferences(data: Record<string, unknown>): ReferenceImage[] {
    const values = Array.isArray(data.workflowReferences) ? data.workflowReferences : [];
    return values.flatMap((value, index) => {
        if (!value || typeof value !== "object") return [];
        const reference = value as Record<string, unknown>;
        const dataUrl = typeof reference.url === "string" ? reference.url : "";
        const storageKey = typeof reference.storageKey === "string" ? reference.storageKey : "";
        if (!dataUrl && !storageKey) return [];
        const role = typeof reference.role === "string" ? reference.role : "";
        return [{
            id: typeof reference.id === "string" && reference.id ? reference.id : storageKey || `workflow-reference-${index}`,
            name: typeof reference.name === "string" && reference.name ? reference.name : frameRoleLabel(role) || translate("video.referenceImage", { value0: index + 1 }),
            type: typeof reference.mimeType === "string" && reference.mimeType ? reference.mimeType : "image/*",
            dataUrl,
            ...(storageKey ? { storageKey } : {}),
        }];
    });
}

function parseWorkflowDraftPrompts(text?: string, draftedPrompts?: Record<string, string>): { firstFrame: string; lastFrame: string; video: string } {
    const structured = draftedPrompts || {};
    const structuredValues = {
        firstFrame: structured.first_frame || structured.firstFrame || structured.firstFramePrompt || "",
        lastFrame: structured.last_frame || structured.lastFrame || structured.lastFramePrompt || "",
        video: structured.video || structured.video_prompt || structured.videoPrompt || "",
    };
    if (structuredValues.firstFrame || structuredValues.lastFrame || structuredValues.video) return structuredValues;
    if (!text) return { firstFrame: "", lastFrame: "", video: "" };
    const read = (label: string, nextLabels: string[]) => {
        const labelPattern = `${label}\\*{0,2}`;
        const endingPattern = nextLabels.length ? `(?=\\n\\s*(?:${nextLabels.map((item) => `${item}\\*{0,2}`).join("|")})\\s*[：:]|$)` : "(?=$)";
        const match = text.match(new RegExp(`${labelPattern}\\s*[：:]\\s*([\\s\\S]*?)${endingPattern}`, "i"));
        return match?.[1]?.trim() || "";
    };
    return {
        firstFrame: read(translate("video.firstFramePrompt"), [translate("video.lastFramePrompt"), translate("video.videoPrompt")]),
        lastFrame: read(translate("video.lastFramePrompt"), [translate("video.videoPrompt")]),
        video: read(translate("video.videoPrompt"), []),
    };
}

/**
 * 从实时工作流工具结果中提取图片并渲染为可预览的图片网格。
 * 首尾帧工作流图片阶段的两个 generate_image 工具结果均为图片，需与视频结果区分渲染。
 * 服务端 AbstractTaskProfile.buildResult 在结果顶层写入 taskType（image/video），优先按它判定。
 *
 * @param data Record<string, unknown> 工具结果数据
 * @return React.ReactNode 图片网格；结果不含图片时返回 null（由视频渲染接管）
 */
function renderLiveWorkflowImages(data: Record<string, unknown>, call: ToolCallState): React.ReactNode {
    const dataTaskType = typeof data.taskType === "string" ? data.taskType.toLowerCase() : "";
    if (dataTaskType === "video") return null;
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    const images = items
        .map((item) => ({ item, url: typeof item.url === "string" ? item.url : "" }))
        .filter(({ item, url }) => {
            if (!url) return false;
            if (dataTaskType === "image") return true;
            const mimeType = typeof item.mimeType === "string" ? item.mimeType.toLowerCase() : "";
            const itemTaskType = typeof item.taskType === "string" ? item.taskType.toLowerCase() : "";
            if (itemTaskType === "video") return false;
            if (mimeType.startsWith("image/")) return true;
            if (mimeType.startsWith("video/")) return false;
            // 无 mimeType 时按常见图片扩展名兜底，避免将视频当图片渲染
            return /\.(png|jpe?g|webp|gif|bmp|avif)(\?|$)/i.test(url);
        });
    if (!images.length) return null;
    const itemCredits = splitChargedCredits(data.chargedCredits, images.length);
    const imagePassCovered = data.imagePassCovered === true;
    return (
        <div data-result-layout="compact" className="flex flex-wrap gap-3">
            {images.map(({ item, url }, index) => (
                <FrameImagePreview
                    key={(typeof item.id === "string" ? item.id : "") || (typeof item.storageKey === "string" ? item.storageKey : "") || `workflow-image-${index}`}
                    url={url}
                    storageKey={readVideoStorageKey(item) || undefined}
                    role={readFrameRole(call, item)}
                    chargedCredits={itemCredits}
                    imagePassCovered={imagePassCovered}
                />
            ))}
        </div>
    );
}

function readFrameRole(call: ToolCallState, item: Record<string, unknown>): string | undefined {
    const candidates = [item.role, call.arguments.taskRole, call.arguments.role, call.callId];
    return candidates.find((value): value is string => typeof value === "string" && ["first_frame", "last_frame", "first-frame", "last-frame"].includes(value))
        ?.replace("-", "_");
}

function frameRoleLabel(role?: string): string | undefined {
    if (role === "first_frame") return translate("video.firstFrame");
    if (role === "last_frame") return translate("video.lastFrame");
    return undefined;
}

function FrameImagePreview({ url, storageKey, role, chargedCredits, imagePassCovered }: { url: string; storageKey?: string; role?: string; chargedCredits?: string; imagePassCovered?: boolean }) {
    const translate = useTranslation();
    // 有存储键时续签临时地址，地址过期后由渲染错误自动续签一次。
    const media = useMediaUrl({ storageKey, url, kind: "image" });
    const label = frameRoleLabel(role);
    const normalizedCredits = normalizeChargedCredits(chargedCredits);
    return (
        <div className="relative w-48 shrink-0 overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] sm:w-56">
            {label ? <span className="absolute left-2 top-2 z-10 rounded-md bg-black/65 px-2 py-1 text-xs font-semibold text-white backdrop-blur-sm">{label}</span> : null}
            <Image src={media.url || url} fallback={MEDIA_FALLBACK_IMAGE} alt={label || translate("video.workflowImages")} className="w-full object-cover" preview={{ mask: translate("video.viewFullSize") }} onError={media.onError} />
            {normalizedCredits !== undefined ? (
                <div className="flex items-center border-t border-[var(--studio-line)] px-2 py-1.5">
                    <ResultCreditCostBadge chargedCredits={normalizedCredits} imagePassCovered={imagePassCovered} />
                </div>
            ) : null}
        </div>
    );
}

/** 工作流阶段结果图：有存储键时续签临时地址，加载失败自动续签一次。 */
function WorkflowImagePreview({ url, storageKey, alt, chargedCredits, imagePassCovered }: { url: string; storageKey?: string; alt: string; chargedCredits?: string; imagePassCovered?: boolean }) {
    const media = useMediaUrl({ storageKey, url, kind: "image" });
    const normalizedCredits = normalizeChargedCredits(chargedCredits);
    if (normalizedCredits === undefined) {
        return <Image src={media.url || url} alt={alt} className="w-full rounded-xl border border-[var(--studio-line)] object-cover" preview={{ mask: translate("video.viewFullSize") }} onError={media.onError} />;
    }
    return (
        <div className="overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]">
            <Image src={media.url || url} alt={alt} className="w-full object-cover" preview={{ mask: translate("video.viewFullSize") }} onError={media.onError} />
            <div className="flex items-center border-t border-[var(--studio-line)] px-2.5 py-1.5">
                <ResultCreditCostBadge chargedCredits={normalizedCredits} imagePassCovered={imagePassCovered} />
            </div>
        </div>
    );
}

function renderResultVideos(
    data: Record<string, unknown>,
    callbacks: {
        uploadingObjectStorageId: string;
        onDownload: (video: GeneratedVideo) => void;
        onSaveAsset: (video: GeneratedVideo) => void;
        onUploadObjectStorage: (video: GeneratedVideo) => Promise<void>;
        onOpenDetail: (video: GeneratedVideo, creditInfo?: { chargedCredits?: string; imagePassCovered?: boolean }) => void;
    },
): React.ReactNode {
    // 从 items 数组提取视频数据，转换为 GeneratedVideo 复用 ResultCard
    const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
    const validItems = items.filter((item) => typeof item.url === "string" && Boolean(item.url));
    if (!validItems.length) return null;
    const itemCredits = splitChargedCredits(data.chargedCredits, validItems.length);
    const imagePassCovered = data.imagePassCovered === true;
    const creditInfo = itemCredits !== undefined || imagePassCovered ? { chargedCredits: itemCredits, imagePassCovered } : undefined;
    return React.createElement(
        "div",
        { className: "grid gap-3 xl:grid-cols-2" },
        ...validItems.map((item, i) => {
            const url = item.url as string;
            // 标识必须跨渲染稳定，否则上传中的 loading 永远匹配不上；缺失时按 storageKey、url 兜底。
            const id = (typeof item.id === "string" ? item.id : "") || readVideoStorageKey(item) || url;
            const video: GeneratedVideo = {
                id,
                url,
                // 实时结果同样保留上游原始链接和云存储详情，否则“复制原链接”只能回退到展示地址。
                sourceUrl: typeof item.sourceUrl === "string" && item.sourceUrl.trim() ? item.sourceUrl : undefined,
                storageKey: readVideoStorageKey(item),
                durationMs: typeof item.durationMs === "number" ? item.durationMs : 0,
                width: typeof item.width === "number" ? item.width : 0,
                height: typeof item.height === "number" ? item.height : 0,
                bytes: typeof item.bytes === "number" ? item.bytes : 0,
                mimeType: typeof item.mimeType === "string" ? item.mimeType : "video/mp4",
                objectStorage: item.objectStorage && typeof item.objectStorage === "object" ? (item.objectStorage as ObjectStorageFile) : undefined,
            };
            return React.createElement(ResultCard, {
                key: i,
                video,
                chargedCredits: itemCredits,
                imagePassCovered,
                uploadingObjectStorage: callbacks.uploadingObjectStorageId === video.id,
                onDownload: callbacks.onDownload,
                onSaveAsset: callbacks.onSaveAsset,
                onUploadObjectStorage: callbacks.onUploadObjectStorage,
                onOpenDetail: (selected) => callbacks.onOpenDetail(selected, creditInfo),
            });
        }),
    );
}

/** 根据视频设置生成 composer 按钮摘要，历史配置缺字段时沿用面板默认值。 */
function buildVideoSettingsSummary(settings: Partial<Pick<AiConfig, "vquality" | "size" | "videoSeconds" | "model" | "videoModel" | "videoGenerationMode">> & { resolution?: string; seconds?: string }, modelConfig: AiConfig, model: string): string {
    const mode = settings.videoGenerationMode || modelConfig.videoGenerationMode;
    const summaryConfig: AiConfig = {
        ...modelConfig,
        model,
        videoModel: model,
        vquality: settings.vquality || settings.resolution || "720p",
        size: settings.size || "16:9",
        videoSeconds: settings.videoSeconds || settings.seconds || "5",
    };
    return formatVideoGenerationSettingsSummary({
        resolution: videoResolutionLabel(summaryConfig.vquality),
        ratio: mode === "video-upscale" ? "" : videoSizeLabel(summaryConfig.size),
        duration: videoSecondsLabel(summaryConfig.videoSeconds, summaryConfig),
    });
}

function buildVideoConversationItems(conversations: Conversation[], activeId: string | null, selectedIds: string[], isSessionBusy: (sessionId: string) => boolean): CreationConversationItem[] {
    return conversations.map((conversation) => {
        const latestVideo = findLatestPlayableVideo(conversation.rounds.flatMap((round) => workflowVideos(round).map((video) => ({ id: video.id, status: "success" as const, video }))));

        return {
            id: conversation.id,
            title: conversation.title,
            subtitle: translate("video.rounds", { value0: formatConversationTime(conversation.updatedAt), value1: conversation.rounds.length }),
            preview: latestVideo?.storageKey
                ? <VideoListCover storageKey={latestVideo.storageKey} className="size-10 rounded-xl object-cover" />
                : <MediaPreview kind="video" className="size-10 rounded-xl object-cover" />,
            active: activeId === conversation.id,
            selected: selectedIds.includes(conversation.id),
            status: isSessionBusy(conversation.id) ? "running" : getGenerationConversationStatus(conversation),
        };
    });
}

function buildVideoThreadSections(
    activeConversation: Conversation,
    liveRoundIds: ReadonlySet<string>,
    handlers: {
        uploadingObjectStorageId: string;
        onDownload: (video: GeneratedVideo) => void;
        onSaveAsset: (video: GeneratedVideo) => void;
        onUploadObjectStorage: (video: GeneratedVideo) => void;
        onOpenDetail: (video: GeneratedVideo, round: Round, creditInfo?: { chargedCredits?: string; imagePassCovered?: boolean }) => void;
        onRegenerate: (round: Round) => Promise<void>;
        onResumeFailed: (roundId: string, resultId: string | undefined, stagePlanTaskId: string | undefined, taskId: string) => Promise<void>;
        onAdjustDuration: (seconds: string, prompt: string) => void;
        onOpenModelSettings: (roundId: string) => void;
        onModelConfigContinue: () => void;
        modelConfigContinueRoundId: string;
        onDurationContinue: (prompt: string) => void;
        durationContinuePrompt: string;
        interactiveChoiceRoundId?: string;
        onChoiceReply: (value: string) => void;
        onUploadChoice: () => void;
        onUploadVideoChoice: () => void;
        onPromptEdit: (value: string, assistantText?: string, draftedPrompts?: Record<string, string>) => void;
        choiceDisabledReasons?: Record<string, string>;
        sessionTimeline?: AgentTimelineItem[];
        excludedEchoCallIds?: ReadonlySet<string>;
    },
): CreationThreadSection[] {
    const sectionMap = new Map<string, CreationThreadSection["rounds"]>();
    const visibleRounds = activeConversation.rounds.filter((round) => !liveRoundIds.has(round.id));
    const { byRoundId: questionEchoesByRoundId, trailing: trailingQuestionEchoes } = attachAskUserEchoesToRounds(
        visibleRounds,
        handlers.sessionTimeline,
        handlers.excludedEchoCallIds,
    );

    for (let roundIndex = 0; roundIndex < visibleRounds.length; roundIndex += 1) {
        const round = visibleRounds[roundIndex];
        const nextRound = visibleRounds[roundIndex + 1];
        const label = formatThreadSectionLabel(round.createdAt, translate("video.today"), translate("video.yesterday"));
        const rounds = sectionMap.get(label) || [];
        const mentionReferences: PromptImageReference[] = [
            ...round.references.map((reference, index) => ({
                id: reference.id,
                name: reference.name,
                label: seedanceReferenceLabel("image", index),
                previewUrl: reference.dataUrl,
                ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
                kind: "image" as const,
            })),
            ...round.videoReferences.filter((reference) => hasPlayableVideoUrl(reference.url)).map((reference, index) => ({
                id: reference.id,
                name: reference.name,
                label: seedanceReferenceLabel("video", index),
                previewUrl: reference.url,
                ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
                kind: "video" as const,
            })),
            ...(round.audioReferences || []).map((reference, index) => ({
                id: reference.id || reference.storageKey || reference.url || `audio-${index}`,
                name: reference.name,
                label: seedanceReferenceLabel("audio", index),
                previewUrl: reference.url,
                ...(reference.storageKey ? { storageKey: reference.storageKey } : {}),
                kind: "audio" as const,
            })),
        ];
        const roundEchoes = questionEchoesByRoundId.get(round.id);
        rounds.push({
            id: round.id,
            userText: round.prompt,
            userContent: mentionReferences.length ? <PromptMentionText text={round.prompt} references={mentionReferences} /> : undefined,
            userCopyText: formatGenerationStyleMessage(round.prompt, round.generationStyleSnapshots),
            userAttachments:
                round.references.length || round.videoReferences.length || round.audioReferences?.length || round.generationStyleSnapshots?.length || round.skill ? (
                    <div className="space-y-2">
                        {round.skill ? (
                            <div className="flex flex-wrap gap-2">
                                <span
                                    className="inline-flex max-w-52 items-center gap-1.5 rounded-full border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-2.5 py-1 text-xs font-medium text-[var(--studio-ink)]"
                                    title={translate("video.skill", { value0: round.skill.name })}
                                >
                                    <Sparkles className="size-3.5 shrink-0 text-[var(--studio-action)]" />
                                    <span className="truncate">{round.skill.name}</span>
                                </span>
                            </div>
                        ) : null}
                        {renderGenerationStyleSnapshots(round.generationStyleSnapshots)}
                        {renderVideoRoundReferences(round)}
                    </div>
                ) : undefined,
            statusText: buildVideoStatusText(round),
            assistantText: buildVideoAssistantText(round),
            draftedPrompts: round.draftedPrompts,
            activities: round.activities,
            ...(roundEchoes?.length ? { questionEchoes: roundEchoes } : {}),
            actionBar: round.choices?.length && handlers.durationContinuePrompt && handlers.durationContinuePrompt === round.prompt
                ? (
                    <div className="pt-2">
                        <Button type="primary" onClick={() => handlers.onDurationContinue(round.prompt)}>
                            {translate("video.continueAfterSettings")}
                        </Button>
                    </div>
                )
                : round.choices?.some((choice) => choice.action === ASK_USER_MODEL_CONFIG) && handlers.modelConfigContinueRoundId === round.id
                    ? (
                        <div className="pt-2">
                            <Button type="primary" onClick={handlers.onModelConfigContinue}>
                                {translate("agentActions.continueAfterModelConfig")}
                            </Button>
                        </div>
                    )
                : round.id === handlers.interactiveChoiceRoundId && round.choices?.length
                    ? (
                        <ChoiceGroup
                            options={round.choices}
                            assistantText={buildVideoAssistantText(round)}
                            draftedPrompts={round.draftedPrompts}
                            onReply={handlers.onChoiceReply}
                            onPromptEdit={handlers.onPromptEdit}
                            onUpload={handlers.onUploadChoice}
                            onUploadVideo={handlers.onUploadVideoChoice}
                            onAdjustDuration={(seconds) => handlers.onAdjustDuration(seconds, round.prompt)}
                            onOpenModelSettings={() => handlers.onOpenModelSettings(round.id)}
                            disabledReasons={handlers.choiceDisabledReasons}
                        />
                    )
                    : round.choices?.some((choice) => choice.action === "adjust_video_duration")
                        ? <ChoiceHistoryBar choices={round.choices} selectedAnswer={nextRound?.prompt} onSelect={(choice) => handlers.onAdjustDuration(choice.value, round.prompt)} />
                        : round.choices?.length ? <ChoiceHistoryBar choices={round.choices} selectedAnswer={nextRound?.prompt} /> : undefined,
            resultContent: (
                <div className="space-y-3">
                    {round.stages?.length ? (
                        renderWorkflowStages(round, handlers)
                    ) : getVideoDisplayResults(round).length ? (
                        <div className="grid gap-3 xl:grid-cols-2">
                            {getVideoDisplayResults(round).map((result) =>
                                result.status === "success" && result.video ? (
                                    <ResultCard
                                        key={result.id}
                                        video={result.video}
                                        chargedCredits={result.chargedCredits}
                                        imagePassCovered={result.imagePassCovered}
                                        uploadingObjectStorage={handlers.uploadingObjectStorageId === result.video.id}
                                        onDownload={handlers.onDownload}
                                        onSaveAsset={handlers.onSaveAsset}
                                        onUploadObjectStorage={handlers.onUploadObjectStorage}
                                        onOpenDetail={(video) => handlers.onOpenDetail(video, round, { chargedCredits: result.chargedCredits, imagePassCovered: result.imagePassCovered })}
                                        onRegenerate={() => void handlers.onRegenerate(round)}
                                    />
                                ) : result.status === "failed" || result.status === "canceled" ? (
                                    <FailedCard key={result.id} error={result.error || translate("video.generationFailed")} canceled={result.status === "canceled"} taskId={result.taskId} canRequery={result.canRequery} onRestarted={(task) => void handlers.onResumeFailed(round.id, result.id, undefined, task.id)} />
                                ) : (
                                    <VideoGeneratingCard key={result.id} size={round.config.size} progress={result.progress} />
                                ),
                            )}
                        </div>
                    ) : null}
                </div>
            ),
        });
        sectionMap.set(label, rounds);
    }

    if (trailingQuestionEchoes.length > 0 && visibleRounds.length > 0) {
        const lastTimestamp = trailingQuestionEchoes[trailingQuestionEchoes.length - 1]?.createdAt || activeConversation.updatedAt || Date.now();
        const label = formatThreadSectionLabel(lastTimestamp, translate("video.today"), translate("video.yesterday"));
        const rounds = sectionMap.get(label) || [];
        rounds.push({
            id: `ask-echo-trailing-${activeConversation.id}`,
            userText: "",
            statusText: "",
            questionEchoes: trailingQuestionEchoes,
            resultContent: null,
        });
        sectionMap.set(label, rounds);
    }

    return Array.from(sectionMap.entries()).map(([label, rounds], index) => ({
        id: `${activeConversation.id}-${index}`,
        label,
        rounds,
    }));
}

/** 参考图预览：有存储键时续签临时地址，加载失败自动续签一次。 */
function ReferenceImagePreview({ reference, size, fit = "cover", title, mask }: { reference: ReferenceImage; size: number; fit?: "cover" | "contain"; title?: string; mask?: string }) {
    const media = useMediaUrl({ storageKey: reference.storageKey, url: reference.dataUrl, objectStorage: reference.objectStorage, kind: "image" });
    return (
        <Image
            src={media.url || reference.dataUrl}
            alt={reference.name}
            title={title}
            width={size}
            height={size}
            style={{ objectFit: fit }}
            className="rounded-xl"
            preview={mask ? { mask } : false}
            onError={media.onError}
        />
    );
}

/** 参考视频缩略图：有存储键时续签临时地址，加载失败自动续签一次。 */
function StoredVideo({ storageKey, url, objectStorage, className, title }: { storageKey?: string; url: string; objectStorage?: ObjectStorageFile; className?: string; title?: string }) {
    const media = useMediaUrl({ storageKey, url, objectStorage, kind: "media" });
    return <video src={media.url || url} className={className} title={title} muted playsInline onError={media.onError} />;
}

/** 参考视频预览：有存储键时使用续签后的临时地址。 */
function StoredVideoPlayer({ video }: { video: ReferenceVideo }) {
    const media = useMediaUrl({ storageKey: video.storageKey, url: video.url, objectStorage: video.objectStorage, kind: "media" });
    return <video src={media.url || video.url} controls autoPlay playsInline className="max-h-[70vh] w-full rounded-xl bg-black" onError={media.onError} />;
}

function renderVideoRoundReferences(round: Round) {
    const visibleImageReferences = round.references.filter((reference) => Boolean(reference.dataUrl?.trim()));
    const visibleVideoReferences = round.videoReferences.filter((reference) => Boolean(reference.url?.trim()));
    const visibleAudioReferences = round.audioReferences || [];
    return (
        <div className="flex flex-wrap gap-2">
            {visibleImageReferences.map((reference, index) => (
                <ReferenceImagePreview key={reference.id} reference={reference} size={112} fit="contain" title={seedanceReferenceLabel("image", index)} mask={translate("video.viewFullSize")} />
            ))}
            {visibleVideoReferences.map((reference, index) => (
                <StoredVideo key={reference.id} storageKey={reference.storageKey} url={reference.url} objectStorage={reference.objectStorage} className="size-16 rounded-xl object-cover ring-1 ring-[var(--studio-line)]" title={seedanceReferenceLabel("video", index)} />
            ))}
            {visibleAudioReferences.map((reference, index) => (
                <span
                    key={reference.id || reference.storageKey || reference.url || `audio-${index}`}
                    className="inline-flex max-w-52 items-center gap-1.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-hover)] px-2.5 py-1.5 text-xs font-medium text-[var(--studio-ink)]"
                    title={reference.name || seedanceReferenceLabel("audio", index)}
                >
                    <AudioLines className="size-4 shrink-0 text-[var(--studio-action)]" aria-hidden="true" />
                    <span className="truncate">{reference.name || seedanceReferenceLabel("audio", index)}</span>
                </span>
            ))}
        </div>
    );
}

function getVideoDisplayResults(round: Round): GenerationResult[] {
    return round.result ? [round.result] : [];
}

function renderWorkflowStages(
    round: Round,
    handlers: {
        uploadingObjectStorageId: string;
        onDownload: (video: GeneratedVideo) => void;
        onSaveAsset: (video: GeneratedVideo) => void;
        onUploadObjectStorage: (video: GeneratedVideo) => void;
        onOpenDetail: (video: GeneratedVideo, round: Round, creditInfo?: { chargedCredits?: string; imagePassCovered?: boolean }) => void;
        onRegenerate: (round: Round) => Promise<void>;
        onResumeFailed: (roundId: string, resultId: string | undefined, stagePlanTaskId: string | undefined, taskId: string) => Promise<void>;
    },
): React.ReactNode {
    const compactFramePreview = round.workflowStatus === "image_pending_confirm"
        && round.stages?.every((stage) => ["first_frame", "last_frame"].includes(stage.role));
    return (
        <div className={compactFramePreview ? "flex flex-wrap gap-3" : "grid gap-3 xl:grid-cols-2"}>
            {round.stages?.map((stage) => {
                const images = (stage.outputs || []).filter((output) => output.taskType === "image" && output.url);
                const videoOutputs = (stage.outputs || []).flatMap((output) => {
                    const video = workflowOutputToVideo(output);
                    return video ? [{ output, video }] : [];
                });
                const videos = videoOutputs.map(({ output, video }) => ({
                    video,
                    chargedCredits: normalizeChargedCredits(output.chargedCredits) ?? splitChargedCredits(stage.chargedCredits, videoOutputs.length),
                    imagePassCovered: output.imagePassCovered ?? stage.imagePassCovered,
                }));
                return (
                    <div key={stage.planTaskId} className={compactFramePreview ? "w-48 shrink-0 space-y-2 sm:w-56" : "space-y-2"}>
                        {!compactFramePreview ? <div className="text-xs font-medium text-[var(--studio-muted)]">{stage.displayName}</div> : null}
                        {stage.status === "success" && images.length ? (
                            <div className={compactFramePreview ? "flex flex-wrap gap-3" : "grid gap-3 sm:grid-cols-2"}>
                                {images.map((image, index) => {
                                    if (!image.url) return null;
                                    const imageCredits = normalizeChargedCredits(image.chargedCredits) ?? splitChargedCredits(stage.chargedCredits, images.length);
                                    const imagePassCovered = image.imagePassCovered ?? stage.imagePassCovered;
                                    return compactFramePreview
                                        ? <FrameImagePreview key={image.id || image.storageKey || index} url={image.url} storageKey={image.storageKey} role={stage.role} chargedCredits={imageCredits} imagePassCovered={imagePassCovered} />
                                        : <WorkflowImagePreview key={image.id || image.storageKey || index} url={image.url} storageKey={image.storageKey} alt={stage.displayName} chargedCredits={imageCredits} imagePassCovered={imagePassCovered} />;
                                })}
                            </div>
                        ) : null}
                        {stage.status === "success" &&
                            videos.map(({ video, chargedCredits, imagePassCovered }) => (
                                <ResultCard
                                    key={video.id}
                                    video={video}
                                    chargedCredits={chargedCredits}
                                    imagePassCovered={imagePassCovered}
                                    uploadingObjectStorage={handlers.uploadingObjectStorageId === video.id}
                                    onDownload={handlers.onDownload}
                                    onSaveAsset={handlers.onSaveAsset}
                                    onUploadObjectStorage={handlers.onUploadObjectStorage}
                                    onOpenDetail={(item) => handlers.onOpenDetail(item, round, { chargedCredits, imagePassCovered })}
                                    onRegenerate={() => void handlers.onRegenerate(round)}
                                />
                            ))}
                        {stage.status === "failed" || stage.status === "canceled" || stage.status === "skipped" ? (
                            <FailedCard error={stage.error || (stage.status === "skipped" ? translate("video.dependencyStageFailedThisStageWasSkipped") : translate("video.generationFailed"))} canceled={stage.status === "canceled"} skipped={stage.status === "skipped"} taskId={stage.taskId} onRestarted={(task) => void handlers.onResumeFailed(round.id, undefined, stage.planTaskId, task.id)} />
                        ) : null}
                        {["pending", "running"].includes(stage.status) ? <VideoGeneratingCard size={round.config.size} progress={stage.progress} /> : null}
                    </div>
                );
            })}
        </div>
    );
}

function workflowOutputToVideo(output: WorkflowOutput): GeneratedVideo | null {
    if (output.taskType !== "video" || !output.url) return null;
    return {
        id: output.id || output.storageKey || output.url,
        url: output.url,
        sourceUrl: output.sourceUrl,
        storageKey: output.storageKey || output.key || "",
        durationMs: output.durationMs || 0,
        width: output.width || 0,
        height: output.height || 0,
        bytes: output.bytes || 0,
        mimeType: output.mimeType || "video/mp4",
        objectStorage: output.objectStorage,
    };
}

function workflowVideos(round: Round): GeneratedVideo[] {
    if (round.stages?.length) return round.stages.flatMap((stage) => (stage.outputs || []).map(workflowOutputToVideo).filter((video): video is GeneratedVideo => video !== null));
    return round.result?.status === "success" && round.result.video ? [round.result.video] : [];
}

function buildVideoStatusText(round: Round): string {
    if (round.stages?.length) {
        const stages = round.stages;
        if (round.workflowStatus === "clarifying") return translate("video.moreInformationNeeded");
        if (round.workflowStatus === "image_pending_confirm") return translate("video.imageGeneratedAwaitingConfirmation");
        if (stages.some((stage) => stage.status === "pending" || stage.status === "running")) {
            const running = stages.find((stage) => stage.status === "running") || stages.find((stage) => stage.status === "pending");
            return running?.progress ? `${running.displayName} ${running.progress}%` : translate("video.inProgress", { value0: running?.displayName || translate("video.workflow") });
        }
        if (stages.some((stage) => stage.status === "failed")) return translate("video.workflowExecutionFailed");
        if (stages.some((stage) => stage.status === "canceled")) return translate("video.workflowStopped");
        if (stages.some((stage) => stage.status === "skipped")) return translate("video.someStagesSkipped");
        return translate("video.workflowCompleted");
    }
    if (!round.result) {
        return "";
    }
    if (round.result.status === "pending") {
        return round.result.progress != null && round.result.progress > 0 ? translate("video.generating", { value0: round.result.progress }) : translate("video.generating_969ef4");
    }
    if (round.result.status === "failed") {
        return translate("video.generationFailed");
    }
    if (round.result.status === "canceled") {
        return translate("video.generationStopped");
    }
    return translate("video.completed");
}

function buildVideoAssistantText(round: Round): string {
    if (round.stages?.length) {
        if (round.workflowStatus === "clarifying") return round.assistantText || translate("video.completeTheRequiredWorkflowDetails");
        if (round.workflowStatus === "image_pending_confirm") return round.assistantText || translate("video.firstAndLastFramesAreReadyConfirmVideoGeneration");
        if (round.stages.some((stage) => stage.status === "pending")) return translate("video.runningTheVideoWorkflowPleaseWait");
        if (round.stages.some((stage) => stage.status === "failed")) return translate("video.aWorkflowStageFailedYouCanGenerateAgain");
        if (round.stages.some((stage) => stage.status === "canceled")) return translate("video.workflowStoppedYouCanGenerateAgain");
        return translate("video.videoWorkflowResultsAreReady");
    }
    if (!round.result) {
        return round.assistantText || "";
    }
    if (round.result.status === "pending") {
        return translate("video.organizingThisRoundOfVideosPleaseWait");
    }
    if (round.result.status === "failed") {
        return translate("video.videoGenerationFailedYouCanGenerateAgain");
    }
    if (round.result.status === "canceled") {
        return translate("video.generationStoppedYouCanGenerateAgain");
    }
    return translate("video.videoReadyAddMoreShotsActionOrStyleAdjustments");
}

function ResultCard({
    video,
    chargedCredits,
    imagePassCovered,
    uploadingObjectStorage,
    onDownload,
    onSaveAsset,
    onUploadObjectStorage,
    onOpenDetail,
    onRegenerate,
}: {
    video: GeneratedVideo;
    chargedCredits?: string;
    imagePassCovered?: boolean;
    uploadingObjectStorage: boolean;
    onDownload: (video: GeneratedVideo) => void;
    onSaveAsset: (video: GeneratedVideo) => void;
    onUploadObjectStorage: (video: GeneratedVideo) => void;
    onOpenDetail: (video: GeneratedVideo) => void;
    onRegenerate?: () => void;
}) {
    const translate = useTranslation();
    const [isDownloading, setIsDownloading] = useState(false);
    const copyText = useCopyText();
    const cover = useVideoListCover(video.storageKey);
    const coverCreationAttempted = useRef("");
    // 有存储键时通过接口换取当前临时地址，视频加载失败会再续签一次。
    const media = useMediaUrl({ storageKey: video.storageKey, url: video.url, objectStorage: video.objectStorage, kind: "media" });
    const displaySrc = media.url || video.url;
    const preview = useMediaFallback(displaySrc, "video");
    useEffect(() => {
        const storageKey = video.storageKey.trim();
        if (!storageKey || !video.objectStorage?.url || !cover.ready || cover.src || coverCreationAttempted.current === storageKey) return;
        coverCreationAttempted.current = storageKey;
        void createAndSaveVideoListCover(storageKey);
    }, [cover.ready, cover.src, video.objectStorage?.url, video.storageKey]);
    /** 地址失效时先续签一次，续签后仍未恢复则展示占位图。 */
    const handlePreviewError = () => {
        media.onError();
        preview.onError();
    };
    if (!hasPlayableVideoUrl(video.url)) {
        return <FailedCard error={translate("video.videoURLIsEmpty")} />;
    }

    const hasSize = video.width > 0 && video.height > 0;
    const hasBytes = video.bytes > 0;
    const hasDuration = video.durationMs > 0;

    const downloadResult = async () => {
        if (isDownloading) return;
        setIsDownloading(true);
        try {
            await onDownload(video);
        } finally {
            setIsDownloading(false);
        }
    };

    return (
        <div className="group overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)]">
            <div
                className={`relative ${preview.missing ? "bg-[var(--studio-media)]" : "cursor-pointer bg-black"}`}
                onClick={() => {
                    if (!preview.missing) onOpenDetail(video);
                }}
            >
                {!cover.ready ? (
                    <div className="aspect-video max-h-96 w-full bg-black" />
                ) : cover.src ? (
                    <img src={cover.src} alt="" className="pointer-events-none max-h-96 w-full object-contain" style={{ aspectRatio: video.width && video.height ? `${video.width}/${video.height}` : undefined }} />
                ) : preview.missing ? (
                    <img src={preview.displaySrc} alt={translate("video.generatedVideoCannotBeLoaded")} className="max-h-96 w-full object-contain" style={{ aspectRatio: video.width && video.height ? `${video.width}/${video.height}` : undefined }} />
                ) : (
                    <video src={displaySrc} muted preload="metadata" playsInline className="pointer-events-none max-h-96 w-full object-contain" style={{ aspectRatio: video.width && video.height ? `${video.width}/${video.height}` : undefined }} onError={handlePreviewError} />
                )}
                {cover.src || (cover.ready && !preview.missing) ? (
                    <div className="absolute inset-0 grid place-items-center">
                        <div className="grid size-12 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm transition group-hover:scale-110">
                            <Play className="size-5" />
                        </div>
                    </div>
                ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-[var(--studio-line)] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--studio-muted)]">
                    {hasSize ? (
                        <span>
                            {video.width}x{video.height}
                        </span>
                    ) : null}
                    {hasBytes ? <span>{formatBytes(video.bytes)}</span> : null}
                    {hasDuration ? <span>{formatDuration(video.durationMs)}</span> : null}
                    <ResultCreditCostBadge chargedCredits={chargedCredits} imagePassCovered={imagePassCovered} />
                    {video.objectStorage?.url ? (
                        <Tag className="m-0! text-[10px]!" color="blue">
                            {translate("video.cloudStorage")}</Tag>
                    ) : isTemporaryMediaItem({ url: video.url, objectStorage: video.objectStorage }) ? (
                        <Tooltip title={translate("storage.temporaryLinkTooltip")}>
                            <Tag className="m-0! text-[10px]!" color="warning">
                                {translate("storage.temporaryLinkBadge")}
                            </Tag>
                        </Tooltip>
                    ) : null}
                </div>
                <div className="flex gap-1">
                    <ShareResultButton mediaId={video.id} storageKey={video.storageKey} />
                    <Tooltip title={translate("video.copySourceURL")}>
                        <Button aria-label={translate("video.copySourceURL")} size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" icon={<Link2 className="size-3.5" />} onClick={() => copyText(video.sourceUrl || video.url, translate("video.linkCopied"))} />
                    </Tooltip>
                    <Tooltip title={video.objectStorage?.url ? translate("video.copyCloudStorageURL") : translate("video.uploadToCloudStorage")}>
                        {video.objectStorage?.url ? (
                            <Button aria-label={translate("video.copyCloudStorageURL")} size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" icon={<Cloud className="size-3.5" />} onClick={() => copyText(video.objectStorage?.url || "", translate("video.cloudStorageURLCopied"))} />
                        ) : (
                            <Button aria-label={translate("video.uploadToCloudStorage")} size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" loading={uploadingObjectStorage} icon={<CloudUpload className="size-3.5" />} onClick={() => void onUploadObjectStorage(video)} />
                        )}
                    </Tooltip>
                    <Tooltip title={translate("video.addToAssets")}>
                        <Button size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" icon={<FolderPlus className="size-3.5" />} onClick={() => onSaveAsset(video)} />
                    </Tooltip>
                    <Tooltip title={translate("video.download")}>
                        <Button size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" icon={<Download className="size-3.5" />} loading={isDownloading} disabled={isDownloading} onClick={() => void downloadResult()} />
                    </Tooltip>
                    {onRegenerate ? (
                        <Tooltip title={translate("video.regenerate")}>
                            <Button aria-label={translate("video.regenerate")} size="small" className="!h-7 !w-7 !min-w-0 !rounded-full !p-0" icon={<RefreshCw className="size-3.5" />} onClick={onRegenerate} />
                        </Tooltip>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

function FailedCard({ error, canceled, skipped, taskId, canRequery, onRestarted }: { error: string; canceled?: boolean; skipped?: boolean; taskId?: string; canRequery?: boolean; onRestarted?: (task: { id: string }) => void }) {
    const translate = useTranslation();
    return (
        <div className="overflow-hidden rounded-xl border border-red-300/40 bg-red-500/10">
            <div className="flex aspect-video flex-col items-center justify-center gap-3 p-5 text-center">
                <div className="rounded-full bg-[var(--studio-panel-solid)] px-3 py-1 text-sm font-medium text-red-500">{canceled ? translate("video.generationStopped") : skipped ? translate("video.skipped") : translate("video.generationFailed")}</div>
                <Typography.Paragraph ellipsis={{ rows: 3 }} className="!mb-0 !text-xs !text-red-400">
                    {error}
                </Typography.Paragraph>
                {canceled || skipped ? null : <RequeryFailedTaskButton taskId={taskId} canRequery={canRequery} onRestarted={onRestarted} />}
            </div>
        </div>
    );
}

async function normalizeConversation(raw: Partial<Conversation>): Promise<Conversation> {
    const rounds = await Promise.all(
        (raw.rounds || []).map(async (round) => {
            // 兼容服务端 saveGenerationRound 写入的 results[] 数组格式，转为前端 result 单数格式
            const rawResult = (round as any).result != null ? (round as any).result : Array.isArray((round as any).results) && (round as any).results.length > 0 ? (round as any).results[0] : null;
            // 澄清轮等纯对话轮的 result 是无状态空对象，归一化为空，避免渲染出无 key 的结果卡片
            const normalizedResult = rawResult && typeof rawResult === "object" && (rawResult.status || rawResult.video || rawResult.error || rawResult.taskId) ? rawResult : null;

            const video = normalizedResult?.video ? { ...normalizedResult.video, storageKey: readVideoStorageKey(normalizedResult.video) } : undefined;
            const rawStages = Array.isArray((round as any).stages) ? (round as any).stages : [];
            const stageOutputs = await Promise.all(
                rawStages.map(async (stage: WorkflowStage) => ({
                    ...stage,
                    outputs: await Promise.all(
                        (stage.outputs || []).map(async (output) => {
                            const storageKey = readMediaStorageKey(output);
                            const storageInfo = output.taskType === "image" ? null : await resolveMediaStorageInfo(storageKey, output.url || "", output.objectStorage);
                            const url = output.taskType === "image" ? await resolveImageUrl(storageKey, output.url || "") : storageInfo?.url || output.url;
                            return { ...output, storageKey, url, sourceUrl: storageInfo?.sourceUrl || output.sourceUrl };
                        }),
                    ),
                })),
            );
            const [normalizedReferences, normalizedVideoReferences, normalizedAudioReferences, storageInfo] = await Promise.all([
                Promise.all(
                    (round.references || []).map(async (reference) => ({
                        ...reference,
                        type: referenceMediaType(reference, "image/*"),
                        dataUrl: await resolveImageUrl(reference.storageKey, referenceMediaUrl(reference)),
                    })),
                ),
                Promise.all(
                    (round.videoReferences || []).map(async (reference) => ({
                        ...reference,
                        type: referenceMediaType(reference, "video/*"),
                        url: reference.storageKey ? await resolveMediaUrl(reference.storageKey, referenceMediaUrl(reference)) : referenceMediaUrl(reference),
                    })),
                ),
                Promise.all(
                    (round.audioReferences || []).map(async (reference, index) => ({
                        ...reference,
                        id: reference.id || reference.storageKey || reference.url || `audio-${index}`,
                        type: referenceMediaType(reference, "audio/mpeg"),
                        url: reference.storageKey ? await resolveMediaUrl(reference.storageKey, referenceMediaUrl(reference)) : referenceMediaUrl(reference),
                    })),
                ),
                video ? resolveMediaStorageInfo(video.storageKey, video.url, video.objectStorage) : Promise.resolve(null),
            ]);

            return {
                ...round,
                activities: normalizeHistoricalAgentActivities(round.activities, normalizeVideoRoundActivityStatus(normalizedResult)),
                references: normalizedReferences,
                videoReferences: normalizedVideoReferences,
                audioReferences: normalizedAudioReferences.length ? normalizedAudioReferences : undefined,
                result:
                    video && storageInfo
                        ? {
                              ...normalizedResult,
                              video: {
                                  ...video,
                                  url: storageInfo.url,
                                  sourceUrl: storageInfo.sourceUrl || video.sourceUrl,
                                  objectStorage: storageInfo.objectStorage,
                              },
                          }
                        : normalizedResult,
                stages: stageOutputs.length ? stageOutputs : undefined,
            };
        }),
    );

    return {
        id: raw.id || nanoid(),
        title: raw.title || translate("video.untitled"),
        rounds,
        createdAt: raw.createdAt || Date.now(),
        updatedAt: raw.updatedAt || raw.createdAt || Date.now(),
        generationStatus: raw.generationStatus || "idle",
        generationCompletedAt: raw.generationCompletedAt,
        generationViewedAt: raw.generationViewedAt,
    };
}

function readMediaStorageKey(value: WorkflowOutput): string {
    return value.storageKey?.trim() || value.key?.trim() || "";
}

function collectRoundMediaKeys(rounds: readonly Round[]): string[] {
    return [...new Set(rounds.flatMap((round) => [...(round.result?.video?.storageKey ? [round.result.video.storageKey] : []), ...(round.stages || []).flatMap((stage) => (stage.outputs || []).map(readMediaStorageKey).filter(Boolean))]))];
}

function updateRoundVideoObjectStorage(round: Round, videoId: string, objectStorage: ObjectStorageFile): Round {
    const result = round.result?.video?.id === videoId && round.result.video ? { ...round.result, video: { ...round.result.video, objectStorage } } : round.result;
    const stages = round.stages?.map((stage) => ({
        ...stage,
        outputs: stage.outputs?.map((output) => (output.id === videoId || output.storageKey === videoId ? { ...output, objectStorage } : output)),
    }));
    return result !== round.result || stages !== round.stages ? { ...round, result, stages } : round;
}

function isPendingWorkflowTask(value: WorkflowTaskSnapshot): value is WorkflowTaskSnapshot & { taskId: string; status: string } {
    return typeof value.taskId === "string" && (value.status === "pending" || value.status === "running");
}

function buildChatAttachments(attachments: AgentAttachment[]): ChatAttachment[] {
    return attachments.map((attachment, index) => ({
        id: `reference-${index}-${attachment.storageKey || attachment.url || "unknown"}`,
        name: attachment.name,
        url: attachment.url,
        type: attachment.type,
        ...(attachment.storageKey ? { storageKey: attachment.storageKey } : {}),
    }));
}

function normalizeVideoRoundActivityStatus(result: GenerationResult | null | undefined): "success" | "failed" | "canceled" | null {
    if (!result || result.status === "pending") {
        return null;
    }
    if (result.status === "canceled") {
        return "canceled";
    }
    if (result.status === "failed") {
        return "failed";
    }
    return "success";
}

function readVideoStorageKey(value: unknown): string {
    if (!value || typeof value !== "object") return "";
    const video = value as { storageKey?: unknown; key?: unknown };
    if (typeof video.storageKey === "string" && video.storageKey.trim()) return video.storageKey;
    return typeof video.key === "string" ? video.key : "";
}
