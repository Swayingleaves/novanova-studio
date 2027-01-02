"use client";
import { isCanvasDocumentDirty, saveCanvasForShare } from "../stores/use-canvas-store";
import { useSharedWorkStore } from "@/features/shared-work/stores/use-shared-work-store";
import { isInsufficientCreditsError, showInsufficientCredits } from "@/features/credits/insufficient-credits";
import { hasInsufficientCredits } from "@/features/credits/insufficient-credits";
import { useMyImagePass } from "@/features/credits/use-my-image-pass";
import { isImagePassCoveringRequest } from "@/features/credits/image-pass";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { modelCreditBalance, modelCreditRequirement } from "@/features/team/credit-balance";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { hasPositiveTextBillingRate, type TokenUsageSummary } from "@/shared/lib/token-billing";
import { countAudioPromptCodePoints, resolveAudioSourceDurationSeconds } from "@/features/generation/lib/audio-billing";
import { requestCreditCost } from "@/features/generation/constants/credits";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useParams, useRouter } from "@/shared/lib/team-navigation";
import dynamic from "next/dynamic";
import { AlertTriangle, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { saveAs } from "file-saver";
import { requestEdit, requestGeneration, requestImageQuestion } from "@/services/api/image";
import { requestVideoGeneration, storeGeneratedVideo } from "@/services/api/video";
import { composeStoryboardPrompts, createStoryboardAssetImageTask, generateStoryboard, readStoryboardAssetImage } from "@/services/api/storyboard";
import { cancelAiTasksWithRefundPolicy, isSubmittedMediaTask, runCancelWithProviderRequestPolicy } from "@/features/generation/lib/cancel-provider-generation";
import { cancelAiTask, createAiTask, getAiTaskInfo, markGenerationCancelForfeit, readAiTaskError, subscribeAiTaskDeltas, waitAiTask, type AiTaskErrorDetails } from "@/services/api/server-ai-task";
import { listSkills, type GenerationStyleSnapshot, type SkillOption } from "@/services/api/server-content";
import { downloadServerMedia, getServerMediaDownloadUrl, uploadServerMedia } from "@/services/api/server-media";
import { captureVideoFirstFrameJpeg, clipAudioBlobInBrowser, clipVideoBlobInBrowser, composeVideosInBrowser } from "@/features/media/browser-media";
import { cancelCompositionTask, waitVideoCompositionTask, type VideoCompositionTask } from "@/services/api/video-composition";
import { usePromptOptimization } from "@/features/generation/hooks/use-prompt-optimization";
import { normalizeImageGenerationCount } from "@/features/generation/components/image-settings-panel";
import { resolveEvolinkMidjourneyVersion, validateMidjourneyParams } from "@/features/generation/lib/evolink-midjourney";
import { buildSeedAudioTaskParameters, reconcileSeedAudioSlots, resolveEvolinkSeedAudioMode, SEED_AUDIO_MODE_SPECS, validateSeedAudioGeneration } from "@/features/generation/lib/evolink-seed-audio";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { normalizeVideoGenerationCount } from "@/features/generation/components/video-settings-panel";
import { availableVideoModelsForMode, availableVideoResolutions, readVideoModelBillingConfiguration, quoteVideoGeneration, reconcileVideoSettingsForModel, resolveBillingMaximumDurationSeconds } from "@/features/generation/lib/video-billing";
import { normalizeUpscaleVideoSeconds, probeVideoDurationSeconds } from "@/features/generation/lib/video-duration";
import { normalizeModelOptionValue, type AiConfig, useConfigStore, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { getImageBlob, reuseOrUploadImage, uploadImage, type UploadedImage } from "@/features/storage/services/image-storage";
import { stopCanvasAudio } from "../services/canvas-audio-playback";
import { captureCanvasVideoFrame } from "../services/canvas-video-frame";
import { downloadMedia, resolveMediaBlob } from "@/features/storage/services/media-download";
import { createMediaDownloadFileName } from "@/features/storage/services/media-download-name";
import { isAudioFile, readAudioMetadata, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/features/storage/services/file-storage";
import { mergeAudioReferences } from "../utils/audio-references";
import { findMissingReferenceObjectStorageAudios, findMissingReferenceObjectStorageImages, findMissingReferenceObjectStorageVideos, uploadMissingReferenceAudiosToObjectStorage, uploadMissingReferenceImagesToObjectStorage, uploadMissingReferenceVideosToObjectStorage } from "@/features/storage/services/reference-object-storage";
import { nanoid } from "nanoid";
import { getDataUrlByteSize } from "@/features/generation/lib/image-utils";
import { canvasThemes, type CanvasBackgroundMode } from "@/shared/lib/canvas-theme";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { AssetPreviewDialog } from "@/features/assets/components/asset-preview-dialog";
import { CharacterEntryDialog } from "@/app/(user)/assets/library/[category]/character-entry-dialog";
import { ItemEntryDialog } from "@/app/(user)/assets/library/[category]/item-entry-dialog";
import { SceneEntryDialog } from "@/app/(user)/assets/library/[category]/scene-entry-dialog";
import { canvasAssetCardLabelKey } from "@/features/assets/lib/asset-library";
import { downloadAsset } from "@/features/assets/lib/asset-download";
import { useAssetStore, type AssetLibrary } from "@/features/assets/stores/use-asset-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { cropDataUrl, splitDataUrl } from "../utils/canvas-image-data";
import { fitNodeSize } from "../utils/canvas-node-size";
import { App, Button } from "antd";
import type { OnConnectEnd, OnConnectStartParams } from "@xyflow/react";
import { CANVAS_BACKGROUND_MIN_HEIGHT, CANVAS_BACKGROUND_MIN_WIDTH, CANVAS_BACKGROUND_PADDING, createAssetCardNode, createAudioNode, createBackgroundNode, createScriptNode, getCanvasNodeTemplate } from "../constants";
import { parseCanvasScriptFile } from "../../../services/api/canvas-script";
import { CanvasScriptEditorModal } from "../components/canvas-script-editor-modal";
import { applyCanvasNodeAttributes, clampSpeechLanguage, clampSpeechPitch, clampSpeechSpeed, clampSpeechVolume, isAssetCardNode, isBackgroundNode, isDirectorDeskNode, isImageNode, isScriptNode, isStoryboardNode, isTextNode, isVideoCompositionNode, isAudioNode, isVideoNode, updateAssetCardNodeData, updateCanvasNodeExecution, updateCanvasNodeFrame, updateCanvasNodeTitle, updateDirectorDeskData, updateScriptNodeContent, updateStoryboardNodeContent, updateStoryboardNodeData, type CanvasNodeAttributes } from "../domain/canvas-node";
import { applyCanvasNodeConfig, centeredNodeFrame, generationNodeSize, videoSourceSize, applyGeneratedImageToBatchNodes, appendExtraImagesToBatch, expandSingleNodeIntoImageBatch, arrangeCanvasAgentTaskNodes, findCanvasConnectionDropTarget, findNonOverlappingCanvasNodePosition, resolveConnectedNodeDropPosition, moveCanvasNodesFromOrigins, expandBackgroundBoardsToMembers, reconcileBackgroundBoardMembership, normalizeBackgroundBoardMembers, createBackgroundLabel, updateBackgroundBoardFrame, updateBackgroundBoardLabels, normalizeCanvasConnection, readCanvasNodePrompt, resetInterruptedCanvasNodes, selectCanvasNodesInRectangle, synchronizeImageBatchRootExecution, updateCanvasNodeSelection } from "../domain/canvas-page-node";
import { canComposeVideo, readVideoCompositionConnectionError, synchronizeVideoCompositionInputs } from "../domain/video-composition";
import { arrangeCanvasLayout } from "../domain/canvas-layout";
import { canvasNodeContainsPoint, isBatchConnectionSourceNode, planBatchNodesToVideoConnections, readCanvasNodesBounds } from "../domain/canvas-batch-connection";
import { analyzeCanvasSelection, collectBatchMissingReferences, computeSelectionGroupConnectAnchors, formatBatchDownloadSize, indexUploadedAudioReferences, isBatchVideoPromptSatisfied, resolveUploadedAudioReference, type CanvasBatchExecutableNode } from "../domain/canvas-selection-batch";
import { executeCanvasBatchDownload } from "../services/canvas-batch-download";
import { CanvasSelectionToolbarHost } from "../components/canvas-selection-toolbar";
import { createFirstLastFrameVideoTemplate } from "../domain/canvas-first-last-frame-template";
import { CanvasChatPanel } from "../components/canvas-chat-panel";
import { getAgentSessionSkills, getCanvasAgentState, updateAgentSessionSkills, type AgentTimelineItem, type AgentWorkspaceDoc, type SuspendedQuestionPayload } from "../../../services/api/canvas-agent";
import { buildAnsweredAskUserTimelineItem, readAskUserCallId } from "@/shared/lib/agent-question-echo";
import { mergeTimelineItems, partitionTimelineByAssistantMessage } from "@/shared/lib/agent-timeline";
import { resolveSelectedSkillsByIds } from "@/features/skill-market/components/agent-skill-selector";
import { CreationSettingsModal } from "@/features/generation/components/creation-settings-modal";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { isModelActualCostSettlement } from "@/features/settings/lib/model-picker-groups";
import type { CanvasAgentBatchItem, CanvasAgentBatchState, CanvasAgentPendingApproval, CanvasAgentQueuedPrompt, CanvasAssistantReference, CanvasAssistantTraceStep, CanvasAudioNode, CanvasDefaultModels, CanvasScriptContent, CanvasScriptNode } from "../types";
import type { CanvasImageCropRect } from "../components/canvas-node-crop-dialog";
import { CanvasThemeProvider, useCanvasTheme } from "../components/canvas-theme-provider";
import type { CanvasImageSplitParams } from "../components/canvas-node-split-dialog";
import { isSingleVideoMode, readVideoGenerationConstraintIssue, readVideoModeDurationRange, readVideoModelConfiguration } from "@/features/generation/lib/video-generation-constraints";
import { buildNodeGenerationContext, buildNodeResponseMessages, hasNodeGenerationInputs, hydrateNodeGenerationContext, resolveNodeGenerationPrompt } from "../components/canvas-node-generation";
import { CanvasNodeHoverToolbar, type CanvasScriptQuickAction } from "../components/canvas-node-hover-toolbar";
import { CanvasNavigationPanel, CanvasStoryboardAssetPreviewDialog, type CanvasNavigationAsset, type CanvasNavigationPanelState } from "../components/canvas-navigation-panel";
import { CanvasFlow, type CanvasFlowHandle } from "../components/canvas-flow";
import { StoryboardWorkspace } from "../components/storyboard-workspace";
import { StoryboardVideoGenerationModal, type StoryboardVideoGenerationSettings } from "../components/storyboard-video-generation-modal";
import { nodeTypes } from "../node-types";
import { NodeActionProvider, type BatchImagePreview, type NodeActions } from "../node-types/node-action-context";
import { toRFNodes, toRFEdges, createNodesChangeHandler, createEdgesChangeHandler, createConnectHandler } from "../node-types/rf-adapter";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "../components/canvas-node-prompt-panel";
import { CanvasImageAngleEditor } from "../components/canvas-image-angle-editor";
import { CanvasImageRepaintEditor, type CanvasImageRepaintHandle } from "../components/canvas-image-repaint-editor";
import { CanvasToolbar } from "../components/canvas-toolbar";
import { CanvasTopBar } from "../components/canvas-top-bar";
import { CanvasWorkspaceOverlays } from "../components/canvas-workspace-overlays";
import { audioNodeTrimRange, isAudioNodeTrimmed, normalizeAudioTrimRange } from "../utils/audio-trim";
import type { InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { useAgentSSE } from "../hooks/use-agent-sse";
import { agentActiveRequest, agentReplayPendingTools } from "../../../services/api/canvas-agent";
import { useAgentThinking } from "@/features/chat/use-agent-thinking";
import { buildActivityDialogueLines, createToolExecutionActivity } from "@/features/generation/components/agent-activity";
import { useAssistantMessageStream } from "../hooks/use-assistant-message-stream";
import { useCanvasKeyboardShortcuts } from "../hooks/canvas-keyboard-shortcuts";
import { useCanvasViewportGeometry } from "../hooks/canvas-viewport-geometry";
import { useCanvasGenerationRequests } from "../hooks/use-canvas-generation-requests";
import { buildAgentChatHistory, CanvasEmptyHint, CanvasLoadingShell, type CanvasClipboard, type CanvasHistoryEntry, ConnectionCreateMenu, createCanvasNode, type ConnectionDropTarget, type EdgeDeletePopover, isHiddenBatchChild, PendingConnectionLine, type PendingConnectionCreate, type PendingConnectionCreateNodeType } from "./canvas-client-page-helpers";
import { useCanvasStore } from "../stores/use-canvas-store";
import { PROMPT_EDITOR_DEFAULT_HEIGHT, useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { readCanvasSystemClipboard } from "../services/canvas-system-clipboard";
import { layoutUploadedCanvasNodes, uploadCanvasFiles } from "../services/canvas-media-upload";
import { readCanvasLastUsedGenerationSettings, saveCanvasLastUsedGenerationSettings } from "../services/canvas-last-used-generation-settings";
import { clearInitialPromptFromLocation, readInitialPromptFromLocation } from "@/shared/lib/initial-prompt";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { applyCanvasAgentOps, materializeCanvasAgentOpIds, type CanvasAgentOp, type CanvasAgentSnapshot } from "../utils/canvas-agent-ops";
import { positionCanvasAgentAddNodeOps, type CanvasAgentToolResult } from "../utils/canvas-agent-tools";
import { buildCanvasResourceReferences, buildNodeMentionReferences, buildPendingMediaReferences } from "../utils/canvas-resource-references";
import { synchronizeVideoNodeGenerationModes, readCanvasVideoNodeReferenceCounts, resolveVideoGenerationMode, resolveVideoNodeGenerationMode } from "../utils/canvas-video-node-mode";
import { createStoryboardAssetGenerationState, readStoryboardAssetGenerationProgress, readStoryboardAssetImageCost, readStoryboardModelCost, readStoryboardShotReferenceImages, readStoryboardVideoCost, readStoryboardVideoGenerationMode, readStoryboardVideoReferenceIssue, readStoryboardVideoShotIssue } from "../domain/storyboard";
import { type CanvasAssistantImage, type CanvasBackgroundLabel, type CanvasBackgroundLabelSelection, type CanvasBackgroundNode, type CanvasDirectorDeskNode, type CanvasDirectorDeskExportSource, type CanvasDirectorDeskProject, type CanvasAssistantAction, type CanvasAssistantMessage, type CanvasAssistantSession, type CanvasAssetCardData, type CanvasAssetCardNode, type CanvasConnection, type CanvasImageNode, type CanvasSettingGraphSkillSnapshot, type CanvasNode as CanvasDomainNode, type CanvasNodeKind, type CanvasStoryboardNode, type CanvasStoryboardAssetGenerationSettings, type CanvasStoryboardAssetGenerationState, type CanvasVideoCompositionNode, type CanvasVideoNode, type ConnectionHandle, type ContextMenuState, type CanvasPoint, type SelectionBox, type CanvasViewTransform } from "../types";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/features/generation/types/media";
import { NODE_STATUS_SUCCESS, VIDEO_NODE_MAX_HEIGHT, VIDEO_NODE_MAX_WIDTH, applyCompletedAudioTaskToCanvas, applyStoryboardCreditCharge, applyVideoCompositionTaskToNodes, audioAttributes, bindAbortSignal, buildAssetCardDataFromPayload, buildGenerationConfig, buildImageGenerationAttributes, canceledCanvasGenerationResult, canvasActualGenerationArguments, canvasError, canvasGenerationResult, collectStoryboardCompositionAssets, connectionHandlesForCreatedNode, createRightToLeftConnection, extractPlanTaskIdFromCallId, failedCanvasGenerationResult, findStoryboardScriptSource, generationTaskName, generationVideoReferenceAttributes, hydrateAssistantImages, hydrateCanvasImages, imageAttributes, imageExtension, isGenerationCanceled, isVideoCompositionPollingCanceled, markTaskNodeFailed, markVideoCompositionTaskFailed, mergeCanvasGenerationResults, mergeHydratedMedia, mergeUniqueReferences, readCanvasGenerationMode, readStoryboardVideoReferences, replaceCanvasNodeWithText, replaceStoryboardGenerationResult, resolveAssetForCardNode, resolveGenerationReferences, resolveVideoGenerationReferences, resumeStoryboardAssetGeneration, sameNodeIdSet, sameNodeIds, settlePlan, sliceWaveformPeaks, sourceNodeReferenceImages, type CanvasNodeGenerationFailure, uniqueReferenceImages, updateNodeWithTaskResult, uploadCanvasMediaNode, uploadNodeMediaToObjectStorage, validateStoryboardComposition, videoAttributes, withCanvasArgumentSources, withNodeImageObjectUrl } from "@/features/canvas/utils/canvas-page-helpers";

// 三维编辑器只在打开导演台时加载，避免普通画布提前加载模型运行库。
const DirectorDeskWorkspace = dynamic(() => import("@/app/(user)/canvas/director-desk/director-desk-workspace").then((module) => module.DirectorDeskWorkspace), { ssr: false });
const CONNECTION_HANDLE_HIT_RADIUS = 40;

type CanvasNodeGenerationOutcome = {
    nodeId: string;
    chargedCredits?: string;
    error?: AiTaskErrorDetails;
    canceled?: boolean;
};

type CanvasMediaUploadScope = {
    controller: AbortController;
    messageKeys: Set<string>;
    replacingNodeIds: Set<string>;
};

type BatchDownloadScope = {
    controller: AbortController;
    messageKey: string;
};

type PreparedBatchReferences = {
    referenceImages: ReferenceImage[];
    referenceAudios: ReferenceAudio[];
};

const BATCH_DOWNLOAD_MESSAGE_KEY = "canvas-batch-download";

function readBatchReferenceImageKey(image: ReferenceImage): string {
    return image.objectStorage?.url || image.url || image.storageKey || image.dataUrl || image.id;
}

/** 从选区左右圆点拖出的批量连线状态。 */
type GroupConnectDrag = {
    side: "left" | "right";
    sourceNodeIds: string[];
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    targetVideoId: string | null;
};
const CONNECTION_NODE_HIT_PADDING = 32;
const PROMPT_PANEL_WIDTH = 580;
const PROMPT_PANEL_HEIGHT = 196;
const PROMPT_PANEL_GAP = 16;
const IMAGE_GENERATION_NODE_WIDTH = 480;
const IMAGE_GENERATION_NODE_HEIGHT = 330;
const PROMPT_PANEL_INTERACTION_IGNORE_SELECTOR = '[data-canvas-prompt-panel],[data-canvas-angle-editor],[data-canvas-repaint],[data-canvas-settings-popover],[data-model-picker-content],[data-radix-popper-content-wrapper],[data-slot="select-content"],.react-flow__node,.ant-modal,.ant-modal-root,.ant-popover,.ant-dropdown,.ant-select-dropdown,.ant-picker-dropdown';
const ANGLE_PANEL_WIDTH = 640;
const ANGLE_PANEL_HEIGHT = 468;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_ERROR = "error" as const;
/** 引用生成节点与源节点之间的统一画布间距。 */
const CONNECTED_NODE_GAP = 144;
const REFERENCE_IMAGE_UPLOAD_MESSAGE_KEY = "canvas-reference-image-upload";
/** 忙状态下与服务端对账主Agent请求的间隔，用于收敛丢失终态事件后的残留状态 */
const AGENT_REQUEST_RECONCILE_INTERVAL_MS = 30000;
const EMPTY_RESOURCE_REFERENCES: ReturnType<typeof buildCanvasResourceReferences> = [];

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const theme = canvasThemes[resolvedTheme];

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) {
        return (
            <CanvasThemeProvider theme={theme}>
                <CanvasLoadingShell />
            </CanvasThemeProvider>
        );
    }

    return (
        <CanvasThemeProvider theme={theme}>
            <CanvasWorkspacePage />
        </CanvasThemeProvider>
    );
}

function CanvasWorkspacePage() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const { optimizingOperationId: promptGeneratingNodeId, optimizePrompt } = usePromptOptimization();
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const projectId = params.id;
    const audioUploadScope = useRef(new Map<string, object>());
    useEffect(
        () => () => {
            const { finishNodeUpload, clearAllPromptDrafts, resetCanvasRuntimeUi } = useCanvasUiStore.getState();
            audioUploadScope.current.forEach((_, nodeId) => finishNodeUpload(nodeId));
            audioUploadScope.current.clear();
            clearAllPromptDrafts();
            resetCanvasRuntimeUi();
            stopCanvasAudio();
        },
        [projectId],
    );
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const mediaUploadScopeRef = useRef<CanvasMediaUploadScope | null>(null);
    const batchDownloadScopeRef = useRef<BatchDownloadScope | null>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position: CanvasPoint; scope: CanvasMediaUploadScope; agentUploadKind?: "image" | "video" } | null>(null);
    useLayoutEffect(() => {
        const scope: CanvasMediaUploadScope = { controller: new AbortController(), messageKeys: new Set(), replacingNodeIds: new Set() };
        mediaUploadScopeRef.current = scope;
        return () => {
            scope.controller.abort();
            // 导航提交后再关闭全局提示，避免布局清理阶段的浮层更新丢失。
            scope.messageKeys.forEach((key) => queueMicrotask(() => message.destroy(key)));
            scope.replacingNodeIds.forEach((nodeId) => useCanvasUiStore.getState().finishNodeUpload(nodeId));
            scope.messageKeys.clear();
            scope.replacingNodeIds.clear();
            if (batchDownloadScopeRef.current) {
                const { controller, messageKey } = batchDownloadScopeRef.current;
                controller.abort();
                queueMicrotask(() => message.destroy(messageKey));
                batchDownloadScopeRef.current = null;
            }
            uploadTargetRef.current = null;
            mediaUploadScopeRef.current = null;
        };
    }, [message, projectId]);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<number | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const toolbarHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        clickedNodeId: string | null;
        startX: number;
        startY: number;
        initialSelectedNodes: { id: string; x: number; y: number }[];
        originalBackgroundMemberNodeIds: string[];
    }>({
        isDraggingNode: false,
        hasMoved: false,
        clickedNodeId: null,
        startX: 0,
        startY: 0,
        initialSelectedNodes: [],
        originalBackgroundMemberNodeIds: [],
    });
    const backgroundDragRef = useRef<{ boardId: string; originX: number; originY: number; memberOrigins: Array<{ id: string; x: number; y: number }> } | null>(null);
    const backgroundDragFrameRef = useRef<number | null>(null);
    const backgroundDragReleaseFrameRef = useRef<number | null>(null);
    const backgroundDragPendingPositionRef = useRef<{ x: number; y: number } | null>(null);
    const flowHandleRef = useRef<CanvasFlowHandle | null>(null);
    const contextMenuRef = useRef<ContextMenuState | null>(null);
    const nodeImageSettingsOpenRef = useRef(false);
    const viewportRef = useRef<CanvasViewTransform>({ x: 0, y: 0, k: 1 });
    const projectLoadedRef = useRef(false);
    const hydratingMediaRef = useRef(false);
    const nodeActionsImplRef = useRef<NodeActions>({
        onInfo: () => undefined,
        onEditText: () => undefined,
        onDecreaseFont: () => undefined,
        onIncreaseFont: () => undefined,
        onGenerateImage: () => undefined,
        onUpload: () => undefined,
        onUploadObjectStorage: () => undefined,
        onDownload: () => undefined,
        onSaveAsset: () => undefined,
        onCrop: () => undefined,
        onTrim: () => undefined,
        onSplit: () => undefined,
        onViewImage: () => undefined,
        onViewVideo: () => undefined,
        onRetry: () => undefined,
        onOpenStoryboard: () => undefined,
        onToggleFreeResize: () => undefined,
        onDelete: () => undefined,
    });

    const onNodeDropRef = useRef<((nodeId: string) => void) | null>(null);
    const panelRectRef = useRef<DOMRect | null>(null);

    const handlePanelRectChange = useCallback((rect: DOMRect | null) => {
        panelRectRef.current = rect;
    }, []);

    type AgentDropState = {
        isActive: boolean;
        nodeId: string | null;
        startX: number;
        startY: number;
    };

    const agentDropRef = useRef<AgentDropState>({ isActive: false, nodeId: null, startX: 0, startY: 0 });
    const agentDropPreviewRef = useRef<HTMLDivElement | null>(null);

    const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

    const createAgentDropPreview = useCallback((nodeId: string, clientX: number, clientY: number) => {
        removeAgentDropPreview();
        const node = nodesRef.current.find((n) => n.id === nodeId);
        if (!node) return;

        const el = document.createElement("div");
        el.style.cssText =
            "position:fixed;pointer-events:none;z-index:9999;opacity:0.75;transform:translate(-50%,-50%);border-radius:12px;overflow:hidden;width:64px;height:64px;display:flex;align-items:center;justify-content:center;background:var(--studio-panel);backdrop-filter:blur(4px);border:1px solid var(--studio-line);box-shadow:var(--studio-shadow);";
        el.style.left = `${clientX}px`;
        el.style.top = `${clientY}px`;

        if (isImageNode(node) && node.content.source) {
            const img = document.createElement("img");
            img.src = node.content.source;
            img.style.cssText = "width:100%;height:100%;object-fit:cover;border-radius:11px;";
            el.appendChild(img);
        } else {
            const typeIcon = isVideoNode(node) ? "\u{1F3AC}" : "\u{1F4C4}";
            el.innerHTML = `<span style="color:var(--studio-ink);font-size:11px;text-align:center;line-height:1.2;padding:4px;">${typeIcon}<br/>${esc(node.title.slice(0, 6))}</span>`;
        }

        document.body.appendChild(el);
        agentDropPreviewRef.current = el;
    }, []);

    const updateAgentDropPreview = useCallback((clientX: number, clientY: number) => {
        const el = agentDropPreviewRef.current;
        if (!el) return;
        el.style.left = `${clientX}px`;
        el.style.top = `${clientY}px`;
    }, []);

    const removeAgentDropPreview = useCallback(() => {
        if (agentDropPreviewRef.current) {
            agentDropPreviewRef.current.remove();
            agentDropPreviewRef.current = null;
        }
    }, []);

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const creditBalance = useUserStore((state) => state.user?.creditBalance);
    const setCreditBalance = useUserStore((state) => state.setCreditBalance);
    const { data: myImagePass } = useMyImagePass();
    const showMissingAiConfig = useCallback(
        (_mode: CanvasNodeGenerationMode) => {
            message.warning(translate("settings.contactAdministratorForModel"));
        },
        [message, translate],
    );
    const addAsset = useAssetStore((state) => state.addAsset);
    const assets = useAssetStore((state) => state.assets);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const findDocument = useCanvasStore((state) => state.findDocument);
    const refreshDocument = useCanvasStore((state) => state.refreshDocument);
    const overwriteDocument = useCanvasStore((state) => state.overwriteDocument);
    const replaceScene = useCanvasStore((state) => state.replaceScene);
    const replaceConversation = useCanvasStore((state) => state.replaceConversation);
    const updatePreferences = useCanvasStore((state) => state.updatePreferences);
    const renameDocument = useCanvasStore((state) => state.renameDocument);
    const currentDocumentTitle = useCanvasStore((state) => state.documents.find((document) => document.identity.id === projectId)?.identity.title);
    const saveConflict = useCanvasStore((state) => state.saveConflicts[projectId]);
    const theme = useCanvasTheme();
    const [nodes, setNodes] = useState<CanvasDomainNode[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const applyProgrammaticViewport = useCallback((next: CanvasViewTransform, options?: { duration?: number }) => {
        const duration = options?.duration ?? 0;
        const handle = flowHandleRef.current;
        if (handle && duration > 0) {
            // 带动画过渡时交由 React Flow 的 onMove/onMoveEnd 同步 viewportRef 与 store，避免首帧浮层瞬移。
            handle.setViewport({ x: next.x, y: next.y, zoom: next.k }, { duration });
            return;
        }
        viewportRef.current = next;
        useCanvasUiStore.getState().setViewport(next);
        handle?.setViewport({ x: next.x, y: next.y, zoom: next.k }, { duration: 0 });
    }, []);
    const { size, screenToCanvas, getCanvasCenter } = useCanvasViewportGeometry(containerRef, viewportRef, applyProgrammaticViewport);
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [edgeDeletePopover, setEdgeDeletePopover] = useState<EdgeDeletePopover | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [groupConnectDrag, setGroupConnectDrag] = useState<GroupConnectDrag | null>(null);
    const [mouseWorld, setMouseWorld] = useState<CanvasPoint>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    contextMenuRef.current = contextMenu;
    const [selectedBackgroundLabel, setSelectedBackgroundLabel] = useState<CanvasBackgroundLabelSelection | null>(null);
    const selectedBackgroundLabelRef = useRef(selectedBackgroundLabel);
    selectedBackgroundLabelRef.current = selectedBackgroundLabel;
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("dots");
    const [edgeFlowEnabled, setEdgeFlowEnabled] = useState(() => {
        if (typeof window === "undefined") return false;
        try {
            return window.localStorage.getItem("novanova:canvas:edge_flow_enabled") === "1";
        } catch {
            return false;
        }
    });
    useEffect(() => {
        useCanvasUiStore.getState().setEdgeFlowEnabled(edgeFlowEnabled);
    }, [edgeFlowEnabled]);
    const toggleEdgeFlow = useCallback(() => {
        setEdgeFlowEnabled((current) => {
            const next = !current;
            try {
                window.localStorage.setItem("novanova:canvas:edge_flow_enabled", next ? "1" : "0");
            } catch {
                // 忽略本地存储异常
            }
            return next;
        });
    }, []);
    const [alignmentGuidesEnabled, setAlignmentGuidesEnabled] = useState(() => {
        if (typeof window === "undefined") return true;
        try {
            return window.localStorage.getItem("novanova:canvas:alignment_guides_enabled") !== "0";
        } catch {
            return true;
        }
    });
    const toggleAlignmentGuides = useCallback(() => {
        setAlignmentGuidesEnabled((current) => {
            const next = !current;
            try {
                window.localStorage.setItem("novanova:canvas:alignment_guides_enabled", next ? "1" : "0");
            } catch {
                // 忽略本地存储异常
            }
            return next;
        });
    }, []);
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [canvasDefaultModels, setCanvasDefaultModels] = useState<CanvasDefaultModels>({});
    const [canvasModelSettingsOpen, setCanvasModelSettingsOpen] = useState(false);
    const resolvedCanvasTextModel = canvasDefaultModels.textModel || effectiveConfig.textModel;
    const resolvedCanvasImageModel = canvasDefaultModels.imageModel || effectiveConfig.imageModel;
    const resolvedCanvasVideoModel = canvasDefaultModels.videoModel || effectiveConfig.videoModel;
    const canvasEffectiveConfig = useMemo<AiConfig>(
        () => ({
            ...effectiveConfig,
            textModel: resolvedCanvasTextModel,
            imageModel: resolvedCanvasImageModel,
            videoModel: resolvedCanvasVideoModel,
            agentModel: canvasDefaultModels.textModel || effectiveConfig.agentModel || resolvedCanvasTextModel,
        }),
        [canvasDefaultModels.textModel, effectiveConfig, resolvedCanvasImageModel, resolvedCanvasTextModel, resolvedCanvasVideoModel],
    );
    const videoNodeSupportsAudio = useCallback(
        (node: CanvasDomainNode) => {
            if (isAudioNode(node)) {
                const audioModel = node.content.model || canvasEffectiveConfig.audioModel;
                const seedAudioMode = resolveEvolinkSeedAudioMode(canvasEffectiveConfig, audioModel);
                return Boolean(seedAudioMode && SEED_AUDIO_MODE_SPECS[seedAudioMode].maxAudios > 0);
            }
            if (!isVideoNode(node)) return false;
            const cfg = buildGenerationConfig(canvasEffectiveConfig, node, "video");
            return Boolean(cfg.modelCapabilities.find((item) => item.model === cfg.model)?.capabilities.includes("audio-input"));
        },
        [canvasEffectiveConfig],
    );
    const applyAudioTaskResultAtomic = useCallback(
        (nodeId: string, completed: import("@/services/api/server-ai-task").ServerAiTask) => {
            const existingConnectionIds = new Set(connectionsRef.current.map((conn) => conn.id));
            const snapshot = applyCompletedAudioTaskToCanvas(nodesRef.current, connectionsRef.current, nodeId, completed);
            const derivedConnections = snapshot.connections.filter((conn) => !existingConnectionIds.has(conn.id));
            setNodes((prev) => applyCompletedAudioTaskToCanvas(prev, connectionsRef.current, nodeId, completed).nodes);
            if (derivedConnections.length > 0) {
                setConnections((prev) => {
                    const seen = new Set(prev.map((conn) => conn.id));
                    const additions = derivedConnections.filter((conn) => !seen.has(conn.id));
                    return additions.length > 0 ? [...prev, ...additions] : prev;
                });
            }
            return snapshot;
        },
        [],
    );
    const [subtitleNodeId, setSubtitleNodeId] = useState<string | null>(null);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [assetPickerDefaultTab, setAssetPickerDefaultTab] = useState<string | undefined>(undefined);
    const [bindingAssetCardNodeId, setBindingAssetCardNodeId] = useState<string | null>(null);
    const [canvasAssetPickerOpen, setCanvasAssetPickerOpen] = useState(false);
    const [canvasAssetReplaceNodeId, setCanvasAssetReplaceNodeId] = useState<string | null>(null);
    const [navigationPanelState, setNavigationPanelState] = useState<CanvasNavigationPanelState | "hidden">("expanded");
    const [previewAsset, setPreviewAsset] = useState<CanvasNavigationAsset | null>(null);
    const [projectLoaded, setProjectLoaded] = useState(false);
    /** 进入项目后图片等媒体地址还在后台换取，期间不把未水合的地址写回服务端。 */
    const [hydratingMedia, setHydratingMedia] = useState(false);
    const [reloadNonce, setReloadNonce] = useState(0);
    const [conflictAction, setConflictAction] = useState<"refresh" | "overwrite" | null>(null);
    const skipHydratedNodesRef = useRef<CanvasDomainNode[] | null>(null);
    const skipHydratedConnectionsRef = useRef<CanvasConnection[] | null>(null);
    const skipHydratedSessionsRef = useRef<CanvasAssistantSession[] | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    nodeImageSettingsOpenRef.current = nodeImageSettingsOpen;
    const [audioSettingsOpen, setAudioSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
    const [editRequestNonce, setEditRequestNonce] = useState(0);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [angleEditorNodeId, setAngleEditorNodeId] = useState<string | null>(null);
    const [repaintNodeId, setRepaintNodeId] = useState<string | null>(null);
    const [repaintSubmitting, setRepaintSubmitting] = useState(false);
    const repaintRef = useRef<CanvasImageRepaintHandle>(null);
    const [croppingNodeId, setCroppingNodeId] = useState<string | null>(null);
    const [audioTrimNodeId, setAudioTrimNodeId] = useState<string | null>(null);
    const [audioTrimmingNodeId, setAudioTrimmingNodeId] = useState<string | null>(null);
    const [videoTrimNodeId, setVideoTrimNodeId] = useState<string | null>(null);
    const [videoTrimmingNodeId, setVideoTrimmingNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [splittingNodeId, setSplittingNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [assistantMounted, setAssistantMounted] = useState(false);
    const [initialPrompt, setInitialPrompt] = useState("");
    const initialPromptHandledRef = useRef(false);
    const [agentUndoSnapshot, setAgentUndoSnapshot] = useState<CanvasAgentSnapshot | null>(null);
    const [agentRunning, setAgentRunning] = useState(false);
    const [agentQueued, setAgentQueued] = useState(false);
    const agentResumeAttemptedRef = useRef(false);
    const { completedThinkings, activeThinking, onThoughtDelta, onThoughtComplete, resetThinkings } = useAgentThinking();
    const [approvalMode, setApprovalMode] = useState<"auto" | "manual">("manual");
    const [agentSkillOptions, setAgentSkillOptions] = useState<SkillOption[]>([]);
    const [agentSkillLoading, setAgentSkillLoading] = useState(false);
    const [selectedAgentSkills, setSelectedAgentSkills] = useState<SkillOption[]>([]);
    const hydratedSessionSkillsRef = useRef<Set<string>>(new Set());
    const lastSkillSyncChatIdRef = useRef<string | null>(null);
    const [activeAgentSteps, setActiveAgentSteps] = useState<CanvasAssistantTraceStep[]>([]);
    const activeAgentStepsRef = useRef<CanvasAssistantTraceStep[]>([]);
    const latestThinkingsRef = useRef<Array<{ id: string; text: string; durationMs: number }>>([]);
    /** 当前轮次的计划消息 ID；有值时生成步骤由消息里的时间线呈现，不再重复追加工具对话行。 */
    const activePlanMessageIdRef = useRef<string | null>(null);
    const [queuedAgentPrompts, setQueuedAgentPrompts] = useState<CanvasAgentQueuedPrompt[]>([]);
    const [pendingAgentApproval, setPendingAgentApproval] = useState<CanvasAgentPendingApproval | null>(null);
    const [liveTimeline, setLiveTimeline] = useState<AgentTimelineItem[]>([]);
    const liveTimelineRef = useRef<AgentTimelineItem[]>([]);
    const [workspaceDocsByKey, setWorkspaceDocsByKey] = useState<Record<string, AgentWorkspaceDoc>>({});
    const [pendingQuestion, setPendingQuestion] = useState<SuspendedQuestionPayload | null>(null);
    const [questionSubmitting, setQuestionSubmitting] = useState(false);

    const resetLiveTimeline = useCallback(() => {
        liveTimelineRef.current = [];
        setLiveTimeline([]);
    }, []);

    const upsertLiveTimelineItem = useCallback(
        (id: string, buildNext: (existing: AgentTimelineItem | undefined) => AgentTimelineItem) => {
            const current = liveTimelineRef.current;
            const index = current.findIndex((item) => item.id === id);
            const nextItem = buildNext(index >= 0 ? current[index] : undefined);
            const next =
                index >= 0
                    ? current.map((item, idx) => (idx === index ? nextItem : item))
                    : [...current, nextItem];
            liveTimelineRef.current = next;
            setLiveTimeline(next);
        },
        [],
    );

    latestThinkingsRef.current = [
        ...completedThinkings.map((item) => ({ id: item.id, text: item.text, durationMs: item.durationMs })),
        ...(activeThinking ? [{ id: activeThinking.id, text: activeThinking.text, durationMs: activeThinking.durationMs }] : []),
    ];

    const refreshAgentSkills = useCallback(async () => {
        setAgentSkillLoading(true);
        try {
            const response = await listSkills("canvas");
            setAgentSkillOptions(response.skills || []);
        } catch {
            // 保持既有可用列表，避免瞬时网络抖动清空技能菜单
        } finally {
            setAgentSkillLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!assistantMounted) return;
        void refreshAgentSkills();
    }, [assistantMounted, refreshAgentSkills]);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [collapsingBatchIds, setCollapsingBatchIds] = useState<Set<string>>(new Set());
    const [openingBatchIds, setOpeningBatchIds] = useState<Set<string>>(new Set());
    const batchTransitionIdsRef = useRef<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isBoxSelecting, setIsBoxSelecting] = useState(false);
    const [isConnectingEdge, setIsConnectingEdge] = useState(false);
    const [batchExecuting, setBatchExecuting] = useState(false);
    const [batchDownloading, setBatchDownloading] = useState(false);
    const [batchPendingNodeIds, setBatchPendingNodeIds] = useState<Set<string>>(() => new Set());
    const batchExecutingRef = useRef(false);
    const batchDownloadingRef = useRef(false);
    const batchPendingNodeIdsRef = useRef<Set<string>>(new Set());
    const uploadingNodeIds = useCanvasUiStore((state) => state.uploadingNodeIds);

    useEffect(() => {
        setIsNodeDragging(false);
        setIsBoxSelecting(false);
        setIsConnectingEdge(false);
        nodeDraggingRef.current = false;
        batchExecutingRef.current = false;
        batchDownloadingRef.current = false;
        batchPendingNodeIdsRef.current = new Set();
        setBatchExecuting(false);
        setBatchDownloading(false);
        setBatchPendingNodeIds(new Set());
    }, [projectId]);
    const [storyboardWorkspaceNodeId, setStoryboardWorkspaceNodeId] = useState<string | null>(null);
    const [directorDeskWorkspaceNodeId, setDirectorDeskWorkspaceNodeId] = useState<string | null>(null);
    const [openedAssetCardNodeId, setOpenedAssetCardNodeId] = useState<string | null>(null);
    const [editingScriptNodeId, setEditingScriptNodeId] = useState<string | null>(null);
    const scriptInputRef = useRef<HTMLInputElement | null>(null);
    const scriptUploadPositionRef = useRef<CanvasPoint | null>(null);
    const [storyboardVideoGenerationNodeId, setStoryboardVideoGenerationNodeId] = useState<string | null>(null);
    const [generatingStoryboardVideoNodeId, setGeneratingStoryboardVideoNodeId] = useState<string | null>(null);
    const [composingStoryboardNodeId, setComposingStoryboardNodeId] = useState<string | null>(null);
    const [composingStoryboardShot, setComposingStoryboardShot] = useState<{ nodeId: string; shotId: string } | null>(null);
    const previewLibraryAsset = previewAsset?.source === "library" ? previewAsset.asset : null;
    const previewStoryboardAsset = previewAsset?.source === "storyboard" ? previewAsset : null;

    useEffect(() => {
        resetThinkings();
    }, [activeChatId, resetThinkings]);

    useEffect(() => {
        setInitialPrompt(readInitialPromptFromLocation());
    }, []);
    useEffect(() => {
        setNavigationPanelState("expanded");
        setPreviewAsset(null);
        setOpenedAssetCardNodeId(null);
        agentTaskCreatedNodeIdsRef.current = [];
        agentTaskPreservedNodeIdsRef.current = [];
    }, [projectId]);
    const { start: startGenerationRequest, finish: finishGenerationRequest, stopByRunningId: stopRegisteredGenerationRequests, listTargetNodeIds: listGenerationTargetNodeIds, isRunning: isGenerationRunning } = useCanvasGenerationRequests();

    const agentTaskCreatedNodeIdsRef = useRef<string[]>([]);
    const agentTaskPreservedNodeIdsRef = useRef<string[]>([]);
    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const generateNodeRef = useRef<
        ((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, recovery: boolean, signal?: AbortSignal, styleContext?: { ids?: number[]; snapshots?: GenerationStyleSnapshot[] }) => Promise<CanvasAgentToolResult>) | null
    >(null);
    const retryNodeRef = useRef<((node: CanvasDomainNode, signal?: AbortSignal) => Promise<CanvasAgentToolResult>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const reactFlowConnectionStartRef = useRef<ConnectionHandle | null>(null);
    const groupConnectDragRef = useRef<GroupConnectDrag | null>(null);
    const pendingFocusNodeIdsRef = useRef<string[]>([]);
    const activeAgentAssistantMessageIdRef = useRef<string | null>(null);
    const activeAgentSessionIdRef = useRef<string | null>(null);
    const compositionPollControllersRef = useRef<Map<string, AbortController>>(new Map());
    const compositionSubmittingNodeIdsRef = useRef<Set<string>>(new Set());
    /** 上一次同步时各视频节点连线接入的素材数量，用于判断参考内容是否被移除。 */
    const previousVideoConnectedMediaCountRef = useRef<Map<string, number>>(new Map());

    const applyVideoCompositionTask = useCallback((compositionNodeId: string, resultVideoNodeId: string | undefined, task: VideoCompositionTask) => {
        setNodes((currentNodes) => applyVideoCompositionTaskToNodes(currentNodes, compositionNodeId, resultVideoNodeId, task));
    }, []);

    const monitorVideoCompositionTask = useCallback(
        (compositionNodeId: string, resultVideoNodeId: string | undefined, taskId: string) => {
            compositionPollControllersRef.current.get(taskId)?.abort();
            const controller = new AbortController();
            compositionPollControllersRef.current.set(taskId, controller);
            void waitVideoCompositionTask(taskId, {
                signal: controller.signal,
                onProgress: (task) => applyVideoCompositionTask(compositionNodeId, resultVideoNodeId, task),
            })
                .then((task) => applyVideoCompositionTask(compositionNodeId, resultVideoNodeId, task))
                .catch((error) => {
                    if (isVideoCompositionPollingCanceled(error)) return;
                    setNodes((currentNodes) => markVideoCompositionTaskFailed(currentNodes, compositionNodeId, resultVideoNodeId, error instanceof Error ? error.message : translate("canvas.failedToQueryVideoComposition"), taskId));
                })
                .finally(() => {
                    if (compositionPollControllersRef.current.get(taskId) === controller) compositionPollControllersRef.current.delete(taskId);
                });
        },
        [applyVideoCompositionTask],
    );

    useEffect(
        () => () => {
            compositionPollControllersRef.current.forEach((controller) => controller.abort());
            compositionPollControllersRef.current.clear();
        },
        [],
    );

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const stopGenerationByRunningId = useCallback(
        (runningId: string) => {
            const affectedNodeIds = stopRegisteredGenerationRequests(runningId);
            setRunningNodeId((current) => (current === runningId ? null : current));
            if (!affectedNodeIds.size) return;
            setNodes((prev) => prev.map((node) => (affectedNodeIds.has(node.id) && node.execution.phase === "running" ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
        },
        [stopRegisteredGenerationRequests],
    );

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            void (async () => {
                const targetIds = listGenerationTargetNodeIds(nodeId);
                const nodesById = new Map(nodesRef.current.map((node) => [node.id, node]));
                const taskIds = [...new Set(targetIds.flatMap((id) => {
                    const taskId = nodesById.get(id)?.execution.taskId;
                    return taskId ? [taskId] : [];
                }))];
                const tasks = await Promise.all(taskIds.map((taskId) => getAiTaskInfo(taskId).catch(() => null)));
                const sent = tasks.some((task) => task && isSubmittedMediaTask(task));
                modal.confirm({
                    title: sent ? translate("generation.cancelWithoutRefund") : translate("canvas.stopGeneration_9f2951"),
                    content: sent ? translate("generation.requestAlreadySentCancelKeepsTheCharge") : translate("canvas.theCurrentGenerationRequestWillStopCompletedContentWill"),
                    okText: sent ? translate("generation.cancelWithoutRefundConfirm") : translate("canvas.stop"),
                    cancelText: translate("canvas.continueGenerating"),
                    okButtonProps: { danger: true },
                    onOk: async () => {
                        if (sent) {
                            markGenerationCancelForfeit(taskIds);
                            await Promise.all(taskIds.map((taskId) => cancelAiTask(taskId, { forfeitRefund: true })));
                        } else {
                            const outcome = await cancelAiTasksWithRefundPolicy(taskIds, modal);
                            if (outcome === "declined") return;
                        }
                        stopGenerationByRunningId(nodeId);
                    },
                });
            })().catch((error) => message.error(error instanceof Error ? error.message : translate("canvas.failedToStop")));
        },
        [listGenerationTargetNodeIds, message, modal, stopGenerationByRunningId],
    );

    const confirmUploadReferenceImages = useCallback(
        (count: number) =>
            new Promise<boolean>((resolve) => {
                modal.confirm({
                    title: translate("canvas.uploadReferenceToCloudStorage"),
                    content: translate("canvas.referenceImagesHaveNotBeenUploadedToCloudStorage", { value0: count }),
                    okText: translate("canvas.uploadAndGenerate"),
                    cancelText: translate("canvas.cancel"),
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                });
            }),
        [modal],
    );

    const ensureVideoReferenceImagesObjectStorage = useCallback(
        async (referenceImages: ReferenceImage[]) => {
            const missing = findMissingReferenceObjectStorageImages(referenceImages);
            if (!missing.length) return referenceImages;
            const confirmed = await confirmUploadReferenceImages(missing.length);
            if (!confirmed) return null;
            message.open({
                key: REFERENCE_IMAGE_UPLOAD_MESSAGE_KEY,
                type: "loading",
                content: translate("canvas.uploadingReferenceImagesToCloudStoragePleaseWait", { value0: missing.length }),
                duration: 0,
            });
            try {
                const nextReferenceImages = await uploadMissingReferenceImagesToObjectStorage(referenceImages);
                const objectStorageById = new Map(nextReferenceImages.map((image) => [image.id, image.objectStorage]));
                setNodes((prev) =>
                    prev.map((node) => {
                        const objectStorageFile = objectStorageById.get(node.id);
                        return objectStorageFile?.url ? applyCanvasNodeAttributes(node, { objectStorage: objectStorageFile }) : node;
                    }),
                );
                message.success({ key: REFERENCE_IMAGE_UPLOAD_MESSAGE_KEY, content: translate("canvas.referenceImagesUploadedToCloudStorage"), duration: 3 });
                return nextReferenceImages;
            } catch (error) {
                message.error({
                    key: REFERENCE_IMAGE_UPLOAD_MESSAGE_KEY,
                    content: error instanceof Error ? error.message : translate("canvas.failedToUploadReferenceToCloud"),
                    duration: 4,
                });
                return null;
            }
        },
        [confirmUploadReferenceImages, message],
    );

    const ensureVideoReferenceAudiosObjectStorage = useCallback(
        async (referenceAudios: ReferenceAudio[]) => {
            const missing = findMissingReferenceObjectStorageAudios(referenceAudios);
            if (!missing.length) return referenceAudios;
            const confirmed = await new Promise<boolean>((resolve) => {
                modal.confirm({
                    title: translate("canvas.uploadReferenceAudioToCloudStorage"),
                    content: translate("canvas.referenceAudioClipsHaveNotBeenUploadedToCloud", { value0: missing.length }),
                    okText: translate("canvas.uploadAndGenerate"),
                    cancelText: translate("canvas.cancel"),
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                });
            });
            if (!confirmed) return null;
            const messageKey = "canvas-reference-audio-upload";
            message.open({ key: messageKey, type: "loading", content: translate("canvas.uploadingReferenceAudioClipsToCloudStoragePleaseWait", { value0: missing.length }), duration: 0 });
            try {
                const nextReferenceAudios = await uploadMissingReferenceAudiosToObjectStorage(referenceAudios);
                const nextById = new Map(nextReferenceAudios.map((audio) => [audio.id, audio]));
                const origById = new Map(referenceAudios.map((audio) => [audio.id, audio]));
                setNodes((prev) =>
                    prev.map((node) => {
                        const orig = origById.get(node.id);
                        const next = nextById.get(node.id);
                        // 裁剪后的参考音频会生成独立新文件，不能覆盖原节点的完整音频存储引用。
                        if (!next?.objectStorage?.url || (orig && (orig.trimStartMs !== undefined || orig.trimEndMs !== undefined))) {
                            return node;
                        }
                        return applyCanvasNodeAttributes(node, { objectStorage: next.objectStorage });
                    }),
                );
                message.success({ key: messageKey, content: translate("canvas.referenceAudioUploadedToCloudStorage"), duration: 3 });
                return nextReferenceAudios;
            } catch (error) {
                message.error({ key: messageKey, content: error instanceof Error ? error.message : translate("canvas.failedToUploadReferenceAudio"), duration: 4 });
                return null;
            }
        },
        [message, modal],
    );

    useEffect(() => {
        if (!hydrated) return;
        let cancelled = false;
        setProjectLoaded(false);
        agentResumeAttemptedRef.current = false;
        const cachedDocument = findDocument(projectId);
        if (!cachedDocument) {
            router.replace("/canvas");
            return;
        }

        const restore = async () => {
            // 再次进入已落库画布时静默拉取最新修订号，避免沿用旧缓存直接撞 4004。
            const shouldRefreshFromServer =
                reloadNonce === 0
                && cachedDocument.identity.revision !== undefined
                && !isCanvasDocumentDirty(projectId)
                && !useCanvasStore.getState().saveConflicts[projectId];
            const document = shouldRefreshFromServer
                ? await refreshDocument(projectId).catch(() => cachedDocument)
                : cachedDocument;
            if (cancelled) return [];

            const baseNodes = normalizeBackgroundBoardMembers(resetInterruptedCanvasNodes(document.scene.nodes));
            const nodeIdSet = new Set(baseNodes.map((node) => node.id));
            const backgroundNodeIdSet = new Set(baseNodes.filter(isBackgroundNode).map((node) => node.id));
            const restoredConnections = document.scene.connections.filter(
                (connection) => nodeIdSet.has(connection.source.nodeId) && nodeIdSet.has(connection.target.nodeId) && !backgroundNodeIdSet.has(connection.source.nodeId) && !backgroundNodeIdSet.has(connection.target.nodeId),
            );
            // 先用项目里保存的地址直接进入画布，媒体签名在后台并行换取，避免等全部图片加载完才可见。
            const initialNodes = synchronizeVideoCompositionInputs(baseNodes, restoredConnections);
            const sceneChangedOnRestore =
                JSON.stringify(initialNodes) !== JSON.stringify(document.scene.nodes)
                || JSON.stringify(restoredConnections) !== JSON.stringify(document.scene.connections);
            setNodes(initialNodes);
            setConnections(restoredConnections);
            setActiveChatId(document.conversation.activeSessionId);
            setBackgroundMode(document.preferences.background);
            setShowImageInfo(document.preferences.showImageInformation);
            setCanvasDefaultModels(document.preferences.defaultModels || {});
            applyProgrammaticViewport({
                x: document.scene.viewport.offsetX,
                y: document.scene.viewport.offsetY,
                k: document.scene.viewport.zoom,
            });
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: initialNodes,
                connections: restoredConnections,
                chatSessions: [],
                activeChatId: document.conversation.activeSessionId,
                backgroundMode: document.preferences.background,
                showImageInfo: document.preferences.showImageInformation,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setHydratingMedia(true);
            setProjectLoaded(true);

            const [hydratedNodes, restoredSessions] = await Promise.all([
                hydrateCanvasImages(baseNodes),
                hydrateAssistantImages(document.conversation.sessions),
            ]);
            if (cancelled) return [];
            const refreshedNodes = synchronizeVideoCompositionInputs(hydratedNodes, restoredConnections);
            const canSkipSceneSave = !sceneChangedOnRestore && !hasNewNodeStorageKey(baseNodes, refreshedNodes);
            const canSkipConversationSave = !hasNewSessionStorageKey(document.conversation.sessions, restoredSessions);
            // 只回填媒体地址，保留用户在水合期间做的拖拽和编辑；仅签名续期时不触发无意义写库。
            setNodes((currentNodes) => {
                const nextNodes = mergeHydratedMedia(currentNodes, refreshedNodes);
                if (canSkipSceneSave && currentNodes === initialNodes) {
                    skipHydratedNodesRef.current = nextNodes;
                    skipHydratedConnectionsRef.current = restoredConnections;
                }
                return nextNodes;
            });
            if (canSkipConversationSave) {
                skipHydratedSessionsRef.current = restoredSessions;
            }
            setChatSessions(restoredSessions);
            setActiveChatId(document.conversation.activeSessionId);
            setHydratingMedia(false);
            return refreshedNodes;
        };
        void restore().then(async (restoredNodes) => {
            if (cancelled) return;
            const loadingStoryboardAssetNodes = restoredNodes.filter((node): node is CanvasStoryboardNode => isStoryboardNode(node) && node.storyboard.assetGeneration?.phase === "running");
            loadingStoryboardAssetNodes.forEach((node) => {
                void resumeStoryboardAssetGeneration(node, setNodes);
            });
            const runningVideoCompositionNodes = restoredNodes.filter((node): node is CanvasVideoCompositionNode => isVideoCompositionNode(node) && node.execution.phase === "running" && Boolean(node.execution.taskId));
            const compositionResultNodeIds = new Set(runningVideoCompositionNodes.map((node) => node.composition.resultVideoNodeId).filter((nodeId): nodeId is string => Boolean(nodeId)));
            runningVideoCompositionNodes.forEach((node) => {
                const taskId = node.execution.taskId as string;
                const resultVideoNodeId = node.composition.resultVideoNodeId;
                if (!resultVideoNodeId || !restoredNodes.some((item) => item.id === resultVideoNodeId && isVideoNode(item))) {
                    void cancelCompositionTask(taskId).catch(() => undefined);
                    setNodes((currentNodes) => markVideoCompositionTaskFailed(currentNodes, node.id, resultVideoNodeId, translate("canvas.compositionResultNodeMissingTaskCanceled"), taskId));
                    return;
                }
                monitorVideoCompositionTask(node.id, resultVideoNodeId, taskId);
            });
            // 恢复进行中的服务端任务：按节点上保存的任务号续订进度，任务已完成则直接回写结果。
            const loadingNodes = restoredNodes.filter(
                (node) => !(isStoryboardNode(node) && node.storyboard.assetGeneration?.phase === "running") && !isVideoCompositionNode(node) && !compositionResultNodeIds.has(node.id) && node.execution.phase === "running" && node.execution.taskId,
            );
            if (!loadingNodes.length) return;
            const { listAiTasks } = await import("@/services/api/server-ai-task");
            // 列表请求失败时不做任何判定，避免把仍在运行的任务误判为中断。
            const runningTasks = await listAiTasks(["pending", "running"]).catch(() => null);
            if (!runningTasks) return;
            for (const node of loadingNodes) {
                const taskId = node.execution.taskId as string;
                // 列表只包含运行中的任务，没命中时再按任务号查一次，区分“已完成 / 已失败 / 任务不存在”。
                const task = runningTasks.find((item) => item.id === taskId) ?? (await getAiTaskInfo(taskId).catch(() => null));
                if (!task) {
                    setNodes((prev) => markTaskNodeFailed(prev, node.id, translate("canvas.generationInterruptedByRefreshGenerateAgain")));
                    continue;
                }
                if (task.status === "success") {
                    if (isAudioNode(node)) {
                        applyAudioTaskResultAtomic(node.id, task);
                    } else {
                        setNodes((prev) => updateNodeWithTaskResult(prev, node.id, task));
                    }
                    continue;
                }
                if (task.status !== "pending" && task.status !== "running") {
                    setNodes((prev) => markTaskNodeFailed(prev, node.id, task.errorMessage || translate("canvas.generationFailed")));
                    continue;
                }
                // 任务仍在运行，重新订阅进度。
                waitAiTask(taskId, {
                    signal: new AbortController().signal,
                    onProgress: (current) => setNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { progress: current.progress || 0 }) : item))),
                })
                    .then((completed) => {
                        if (isAudioNode(node)) {
                            applyAudioTaskResultAtomic(node.id, completed);
                        } else {
                            setNodes((prev) => updateNodeWithTaskResult(prev, node.id, completed));
                        }
                    })
                    .catch((error) => {
                        setNodes((prev) => markTaskNodeFailed(prev, node.id, error instanceof Error ? error.message : translate("canvas.failedToRecoverGeneration")));
                    });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [findDocument, hydrated, monitorVideoCompositionTask, projectId, refreshDocument, reloadNonce, router]);

    useEffect(() => {
        if (!projectLoaded || !initialPrompt || initialPromptHandledRef.current) return;
        initialPromptHandledRef.current = true;
        setAssistantMounted(true);
        clearInitialPromptFromLocation();
    }, [initialPrompt, projectLoaded]);

    useEffect(() => {
        const historyDisabled = !projectLoaded || applyingHistoryRef.current || historyPausedRef.current;
        if (historyDisabled) return;
        const candidate = createHistoryEntry();
        const committed = lastHistoryRef.current;
        const candidateValues = [candidate.nodes, candidate.connections, candidate.chatSessions, candidate.activeChatId, candidate.backgroundMode, candidate.showImageInfo];
        const committedValues = committed ? [committed.nodes, committed.connections, committed.chatSessions, committed.activeChatId, committed.backgroundMode, committed.showImageInfo] : [];
        if (candidateValues.every((value, index) => Object.is(value, committedValues[index]))) return;

        const scheduledCommit = historyCommitTimerRef.current;
        if (scheduledCommit) clearTimeout(scheduledCommit);
        const commit = () => {
            const previousEntry = lastHistoryRef.current;
            if (!previousEntry) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), previousEntry];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = createHistoryEntry();
            historyCommitTimerRef.current = null;
        };
        historyCommitTimerRef.current = window.setTimeout(commit, 180);

        return () => {
            const pendingCommit = historyCommitTimerRef.current;
            if (pendingCommit) clearTimeout(pendingCommit);
            historyCommitTimerRef.current = null;
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    projectLoadedRef.current = projectLoaded;
    hydratingMediaRef.current = hydratingMedia;

    useEffect(() => {
        if (!projectLoaded || hydratingMedia || historyPausedRef.current) return;
        if (skipHydratedNodesRef.current === nodes && skipHydratedConnectionsRef.current === connections) {
            skipHydratedNodesRef.current = null;
            skipHydratedConnectionsRef.current = null;
            return;
        }
        const currentViewport = viewportRef.current;
        replaceScene(projectId, {
            nodes,
            connections,
            viewport: {
                offsetX: currentViewport.x,
                offsetY: currentViewport.y,
                zoom: currentViewport.k,
            },
        });
    }, [connections, hydratingMedia, nodes, projectId, projectLoaded, replaceScene]);

    useEffect(() => {
        if (!projectLoaded) return;
        setNodes((currentNodes) => synchronizeVideoCompositionInputs(currentNodes, connections));
    }, [connections, projectLoaded]);

    // 视频节点按实际接入的参考内容自动切换生成模式：仅视频→全能参考，图片/图片+音频优先图生视频（音频与全能参考解绑），参考被移除后回落文生视频。
    useEffect(() => {
        if (!projectLoaded) return;
        const previousCounts = previousVideoConnectedMediaCountRef.current;
        const syncOptions = { assets, supportsAudioInput: videoNodeSupportsAudio };
        const sync = synchronizeVideoNodeGenerationModes(nodesRef.current, connectionsRef.current, previousCounts, syncOptions);
        previousVideoConnectedMediaCountRef.current = sync.connectedMediaCounts;
        // 用函数式更新合并同一批次里其他副作用对节点的修改，避免覆盖合成节点刚同步好的输入列表。
        if (sync.nodes !== nodesRef.current) setNodes((currentNodes) => synchronizeVideoNodeGenerationModes(currentNodes, connectionsRef.current, previousCounts, syncOptions).nodes);
    }, [assets, connections, nodes, projectLoaded, videoNodeSupportsAudio]);

    useEffect(() => {
        if (!projectLoaded || hydratingMedia || historyPausedRef.current) return;
        if (skipHydratedSessionsRef.current === chatSessions) {
            skipHydratedSessionsRef.current = null;
            return;
        }
        replaceConversation(projectId, {
            sessions: chatSessions,
            activeSessionId: activeChatId,
        });
    }, [activeChatId, chatSessions, hydratingMedia, projectId, projectLoaded, replaceConversation]);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        updatePreferences(projectId, {
            background: backgroundMode,
            showImageInformation: showImageInfo,
            defaultModels: canvasDefaultModels,
        });
    }, [backgroundMode, canvasDefaultModels, projectId, projectLoaded, showImageInfo, updatePreferences]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
        setAudioSettingsOpen(false);
    }, [dialogNodeId]);

    nodesRef.current = nodes;
    connectionsRef.current = connections;
    selectedNodeIdsRef.current = selectedNodeIds;
    connectingParamsRef.current = connectingParams;
    connectionTargetNodeIdRef.current = connectionTargetNodeId;
    pendingConnectionCreateRef.current = pendingConnectionCreate;
    groupConnectDragRef.current = groupConnectDrag;
    selectionBoxRef.current = selectionBox;

    const focusCanvasNodes = useCallback(
        (nodeIds: string[], zoomToNode = false, options?: { maxZoom?: number; immediate?: boolean }) => {
            if (!nodeIds.length) return false;
            const idSet = new Set(nodeIds);
            const targetNodes = nodesRef.current.filter((node) => idSet.has(node.id));
            if (!targetNodes.length) return false;
            const bounds = targetNodes.reduce(
                (acc, node) => ({
                    left: Math.min(acc.left, node.frame.position.x),
                    top: Math.min(acc.top, node.frame.position.y),
                    right: Math.max(acc.right, node.frame.position.x + node.frame.width),
                    bottom: Math.max(acc.bottom, node.frame.position.y + node.frame.height),
                }),
                { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
            );
            const centerX = (bounds.left + bounds.right) / 2;
            const centerY = (bounds.top + bounds.bottom) / 2;
            // 聚焦应以用户实际可见的画布区域为中心，避开顶部工具栏和左侧导航覆盖层。
            const container = containerRef.current;
            const containerBounds = container?.getBoundingClientRect();
            const canvasWidth = containerBounds?.width || size.width;
            const canvasHeight = containerBounds?.height || size.height;
            const navigation = container?.querySelector<HTMLElement>('[data-canvas-navigation="true"]');
            const navigationBounds = navigation?.getBoundingClientRect();
            const navigationRight = navigationBounds && containerBounds ? Math.max(0, Math.min(canvasWidth, navigationBounds.right - containerBounds.left)) : 0;
            const topToolbar = container?.querySelector<HTMLElement>(":scope > header");
            const topToolbarHeight = topToolbar && containerBounds ? Math.max(0, Math.min(canvasHeight, topToolbar.getBoundingClientRect().bottom - containerBounds.top)) : 56;
            const visibleWidth = Math.max(1, canvasWidth - navigationRight);
            // 新建单视频处理节点时，为下方的参考素材、输入框和发送按钮留出空间。
            const editingVideo = targetNodes.find((node) => node.id === dialogNodeId && isVideoNode(node) && isSingleVideoMode(node.generation.videoGenerationMode));
            const panelHeight = editingVideo ? container?.querySelector<HTMLElement>("[data-canvas-prompt-panel]")?.offsetHeight || 0 : 0;
            const visibleHeight = Math.max(1, canvasHeight - topToolbarHeight - panelHeight);
            const nodeWidth = Math.max(1, bounds.right - bounds.left);
            const nodeHeight = Math.max(1, bounds.bottom - bounds.top);
            const fitZoom = Math.min((visibleWidth * 0.84) / nodeWidth, (visibleHeight * 0.84) / nodeHeight);
            const maxZoom = options?.maxZoom ?? 1.75;
            const scale = zoomToNode || editingVideo ? Math.min(zoomToNode ? maxZoom : viewportRef.current.k, Math.max(0.05, fitZoom)) : viewportRef.current.k;
            const next = {
                x: navigationRight + visibleWidth / 2 - centerX * scale,
                y: topToolbarHeight + visibleHeight / 2 - centerY * scale,
                k: scale,
            };
            const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            applyProgrammaticViewport(next, {
                duration: !zoomToNode || reducedMotion || options?.immediate ? 0 : 420,
            });
            return true;
        },
        [applyProgrammaticViewport, dialogNodeId, size.height, size.width],
    );

    const arrangeCanvas = useCallback(
        (overrideSelectedIds?: string[]) => {
            const currentNodes = nodesRef.current;
            if (currentNodes.length < 2) {
                message.info(translate("canvas.notEnoughNodesToArrange"));
                return;
            }
            const targetSelectedIds = overrideSelectedIds ?? [...selectedNodeIdsRef.current];
            const result = arrangeCanvasLayout(currentNodes, connectionsRef.current, { selectedNodeIds: targetSelectedIds });
            if (result.movedCount === 0) {
                message.info(translate("canvas.canvasAlreadyArranged"));
                return;
            }
            // 先同步 ref，保证紧接着调用 focusCanvasNodes 时读取到整理后的坐标。
            nodesRef.current = result.nodes;
            setNodes(result.nodes);
            if (result.scope === "full") {
                focusCanvasNodes(result.focusNodeIds, true, { maxZoom: 1, immediate: true });
            }
            message.success(translate("canvas.canvasArranged", { value0: result.movedCount }));
        },
        [focusCanvasNodes, message],
    );

    const requestFocusNodes = useCallback((nodeIds: string[]) => {
        pendingFocusNodeIdsRef.current = nodeIds.filter(Boolean);
    }, []);

    const focusPendingNodes = useCallback(() => {
        const nodeIds = pendingFocusNodeIdsRef.current;
        if (!nodeIds.length || !focusCanvasNodes(nodeIds)) return;
        pendingFocusNodeIdsRef.current = [];
    }, [focusCanvasNodes]);

    useLayoutEffect(() => {
        focusPendingNodes();
    }, [focusPendingNodes, nodes]);

    const handleNavigationNodeLocate = useCallback(
        (nodeId: string) => {
            focusCanvasNodes([nodeId]);
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
            useCanvasUiStore.getState().setToolbarNodeId(null);
            setSelectionBox(null);
            setContextMenu(null);
            setEdgeDeletePopover(null);
            setPendingConnectionCreate(null);
        },
        [focusCanvasNodes],
    );

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpenRef.current) return;
            if (toolbarHideTimerRef.current) {
                clearTimeout(toolbarHideTimerRef.current);
                toolbarHideTimerRef.current = null;
            }
            useCanvasUiStore.getState().setToolbarNodeId(nodeId);
        },
        [],
    );

    const hideNodeToolbar = useCallback(() => {
        if (toolbarHideTimerRef.current) clearTimeout(toolbarHideTimerRef.current);
        toolbarHideTimerRef.current = setTimeout(() => {
            useCanvasUiStore.getState().setToolbarNodeId(null);
            toolbarHideTimerRef.current = null;
        }, 120);
    }, []);

    /** 素材或连线新增时先检查增量，拒绝整次操作并保留现有画布。 */
    const readVideoReferenceAdditionIssue = useCallback((nextNodes: CanvasDomainNode[], nextConnections: CanvasConnection[]) => {
        const liveAssets = useAssetStore.getState().assets;
        for (const node of nextNodes) {
            if (!isVideoNode(node)) continue;
            const config = buildGenerationConfig(canvasEffectiveConfig, node, "video");
            if (!readVideoModelConfiguration(config)?.isCustomModel) continue;
            const supportsAudioInput = videoNodeSupportsAudio(node);
            const previous = buildNodeGenerationContext(node.id, nodesRef.current, connectionsRef.current, "", { assets: liveAssets, supportsAudioInput });
            const next = buildNodeGenerationContext(node.id, nextNodes, nextConnections, "", { assets: liveAssets, supportsAudioInput });
            if (next.imageCount <= previous.imageCount && next.videoCount <= previous.videoCount && next.audioCount <= previous.audioCount) continue;
            // 连线补齐参考内容后会按新的参考组合切换模式，校验必须使用切换后的模式，否则自定义模型会按旧模式拒绝接入。
            const mode = resolveVideoNodeGenerationMode(
                node.generation.videoGenerationMode || "text-to-video",
                readCanvasVideoNodeReferenceCounts(node, nextNodes, nextConnections, { assets: liveAssets, supportsAudioInput: videoNodeSupportsAudio }),
            );
            const issue = readVideoGenerationConstraintIssue({ config, mode, imageCount: next.imageCount, videoCount: next.videoCount, audioCount: next.audioCount, addingReferences: true });
            if (issue) return issue;
        }
        return "";
    }, [canvasEffectiveConfig, videoNodeSupportsAudio]);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const normalized = normalizeCanvasConnection(current.nodeId, targetNodeId, nodesRef.current);
            if (!normalized) {
                message.warning(translate("canvas.configurationNodesCannotConnect"));
                return;
            }
            const sourceNode = nodesRef.current.find((node) => node.id === normalized.source.nodeId);
            const targetNode = nodesRef.current.find((node) => node.id === normalized.target.nodeId);
            const sourceIsLeftOfTarget = !sourceNode || !targetNode || sourceNode.frame.position.x <= targetNode.frame.position.x;
            const connection = {
                ...normalized,
                source: { ...normalized.source, portId: normalized.source.portId ?? (sourceIsLeftOfTarget ? "right" : "left") },
                target: { ...normalized.target, portId: normalized.target.portId ?? (sourceIsLeftOfTarget ? "left" : "right") },
            };
            const errorMessage = readVideoCompositionConnectionError(connection.source.nodeId, connection.target.nodeId, nodesRef.current, connectionsRef.current)
                || readVideoReferenceAdditionIssue(nodesRef.current, [...connectionsRef.current, { id: "pending", ...connection }]);
            if (errorMessage) {
                message.warning(errorMessage);
                return;
            }
            const exists = connectionsRef.current.some((item) => item.source.nodeId === connection.source.nodeId && item.target.nodeId === connection.target.nodeId);
            if (!exists) {
                const nextConnection = { id: `conn-${Date.now()}`, ...connection };
                connectionsRef.current = [...connectionsRef.current, nextConnection];
                setConnections((prev) => [...prev, nextConnection]);
            }
            setContextMenu(null);
        },
        [message, readVideoReferenceAdditionIssue],
    );

    // 处理提示词@面板选择的资产连线，成功或已有连线时返回 true。
    const connectMentionReference = useCallback(
        (sourceNodeId: string, targetNodeId: string) => {
            if (sourceNodeId === targetNodeId) return false;
            const sourceNode = nodesRef.current.find((node) => node.id === sourceNodeId);
            const targetNode = nodesRef.current.find((node) => node.id === targetNodeId);
            if (!sourceNode || !targetNode || isBackgroundNode(sourceNode) || isBackgroundNode(targetNode)) {
                message.warning(translate("canvas.thisAssetCannotBeANodeReference"));
                return false;
            }
            const normalizedConnection = normalizeCanvasConnection(sourceNodeId, targetNodeId, nodesRef.current);
            if (!normalizedConnection) {
                message.warning(translate("canvas.configurationNodesCannotConnect"));
                return false;
            }
            // @引用始终从源资产右侧输出点连接到当前节点左侧输入点，避免 React Flow 在缺少端口时默认落到左侧。
            const connection = {
                ...normalizedConnection,
                source: { ...normalizedConnection.source, portId: "right" },
                target: { ...normalizedConnection.target, portId: "left" },
            };
            const errorMessage = readVideoCompositionConnectionError(connection.source.nodeId, connection.target.nodeId, nodesRef.current, connectionsRef.current)
                || readVideoReferenceAdditionIssue(nodesRef.current, [...connectionsRef.current, { id: "pending", ...connection }]);
            if (errorMessage) {
                message.warning(errorMessage);
                return false;
            }
            const exists = connectionsRef.current.some((item) => item.source.nodeId === connection.source.nodeId && item.target.nodeId === connection.target.nodeId);
            if (!exists) {
                const nextConnection = { id: `conn-${Date.now()}`, ...connection };
                connectionsRef.current = [...connectionsRef.current, nextConnection];
                setConnections((prev) => [...prev, nextConnection]);
            }
            return true;
        },
        [message, readVideoReferenceAdditionIssue],
    );

    const createConnectedNode = useCallback(
        (type: PendingConnectionCreateNodeType, pending: PendingConnectionCreate, settingGraphSkill?: SkillOption) => {
            const sourceNodeIds = pending.sourceNodeIds?.length ? pending.sourceNodeIds : [pending.connection.nodeId];
            const sourceNodes = sourceNodeIds.flatMap((nodeId) => {
                const node = nodesRef.current.find((item) => item.id === nodeId);
                return node ? [node] : [];
            });
            if (!sourceNodes.length) return;
            if (type === "storyboard" && !sourceNodes.every(isTextNode)) {
                message.warning(translate("canvas.createStoryboardFromAScriptTextNode"));
                return;
            }
            if (type === "videoComposition" && !sourceNodes.every(isVideoNode)) {
                message.warning(translate("canvas.compositionNodesRequireVideoNodeReferences"));
                return;
            }
            const defaultStoryboardModel = type === "storyboard" ? normalizeModelOptionValue(effectiveConfig.textModel, effectiveConfig.channels) : "";
            // 仅接入视频参考时才预设全能参考，图片预设图生视频；音频不再强制切换模式。
            const initialVideoMode = type !== "video"
                ? undefined
                : sourceNodes.some(isVideoNode)
                    ? ("reference-to-video" as const)
                    : sourceNodes.some(isImageNode)
                        ? ("image-to-video" as const)
                        : undefined;
            const hasAudioSource = type === "video" && sourceNodes.some(isAudioNode);
            const supportsAudioAndMode = (candidate: string, requireTargetMode: boolean) => {
                const capabilities = canvasEffectiveConfig.modelCapabilities.find((item) => item.model === candidate)?.capabilities || [];
                if (!capabilities.includes("audio-input")) return false;
                if (requireTargetMode && initialVideoMode) return capabilities.includes(initialVideoMode);
                return capabilities.some((cap) => cap === "text-to-video" || cap === "image-to-video" || cap === "first-last-frame-to-video" || cap === "reference-to-video");
            };
            const defaultVideoModelSupportsAudio = hasAudioSource && supportsAudioAndMode(canvasEffectiveConfig.videoModel, true);
            const defaultAudioVideoModel = hasAudioSource && !defaultVideoModelSupportsAudio
                ? canvasEffectiveConfig.videoModels.find((candidate) => supportsAudioAndMode(candidate, true))
                    || canvasEffectiveConfig.videoModels.find((candidate) => supportsAudioAndMode(candidate, false))
                    || ""
                : "";
            const defaultVideoToAudioModel = type === "audio" && sourceNodes.some(isVideoNode)
                ? effectiveConfig.audioModels.find((candidate) => resolveEvolinkSeedAudioMode(effectiveConfig, candidate) === "video-to-audio") || ""
                : "";
            const settingGraph = settingGraphSkill
                ? ({
                      id: settingGraphSkill.id,
                      name: settingGraphSkill.name,
                      targetType: "canvasSettingGraph",
                      systemPrompt: settingGraphSkill.systemPrompt || "",
                      aspectRatio: settingGraphSkill.aspectRatio || "16:9",
                  } satisfies CanvasSettingGraphSkillSnapshot)
                : undefined;
            const initialNode = {
                ...createCanvasNode(type, pending.position, {
                    ...(defaultStoryboardModel ? { model: defaultStoryboardModel } : {}),
                    ...(defaultAudioVideoModel ? { model: defaultAudioVideoModel } : {}),
                    ...(defaultVideoToAudioModel ? { model: defaultVideoToAudioModel } : {}),
                    ...(initialVideoMode ? { videoGenerationMode: initialVideoMode } : {}),
                    ...(settingGraph ? { settingGraph, size: settingGraph.aspectRatio, count: 1 } : {}),
                }, effectiveConfig.size),
                ...(settingGraphSkill ? { title: translate("canvas.referenceSheet_39d23c", { value0: settingGraphSkill.name }) } : {}),
            };
            // 直接在连线释放的鼠标落点处创建节点，将接入端对齐落点，避免跳回源节点旁排布。
            const newNode = updateCanvasNodeFrame(initialNode, {
                position: resolveConnectedNodeDropPosition(
                    pending.position,
                    pending.connection.handleType,
                    initialNode.frame.width,
                    initialNode.frame.height,
                ),
            });
            const nodesWithNewNode = [...nodesRef.current, newNode];
            const createdConnections = sourceNodes.flatMap((sourceNode) => {
                const connection = normalizeCanvasConnection(sourceNode.id, newNode.id, nodesWithNewNode);
                return connection ? [connectionHandlesForCreatedNode(nanoid(), pending.connection, connection)] : [];
            });
            if (!createdConnections.length) {
                message.warning(translate("canvas.configurationNodesCannotConnect"));
                return;
            }
            for (let index = 0; index < createdConnections.length; index += 1) {
                const connection = createdConnections[index];
                const errorMessage = readVideoCompositionConnectionError(connection.source.nodeId, connection.target.nodeId, nodesWithNewNode, [...connectionsRef.current, ...createdConnections.slice(0, index)]);
                if (errorMessage) {
                    message.warning(errorMessage);
                    return;
                }
            }
            const nextConnections = [...connectionsRef.current, ...createdConnections];
            const referenceIssue = hasAudioSource ? "" : readVideoReferenceAdditionIssue(nodesWithNewNode, nextConnections);
            if (referenceIssue) {
                message.warning(referenceIssue);
                return;
            }
            connectionsRef.current = nextConnections;
            setNodes((prev) => [...prev, newNode]);
            requestFocusNodes([newNode.id]);
            setConnections((prev) => [...prev, ...createdConnections]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [canvasEffectiveConfig.modelCapabilities, canvasEffectiveConfig.videoModel, canvasEffectiveConfig.videoModels, effectiveConfig.channels, effectiveConfig.size, effectiveConfig.textModel, message, readVideoReferenceAdditionIssue, requestFocusNodes, setConnecting],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const visibleNodes = nodesRef.current.filter((node) => !isHiddenBatchChild(node, nodesRef.current));
            return findCanvasConnectionDropTarget(visibleNodes, current.nodeId, current.handleType, screenToCanvas(clientX, clientY), viewportRef.current.k, CONNECTION_NODE_HIT_PADDING, CONNECTION_HANDLE_HIT_RADIUS);
        },
        [screenToCanvas],
    );

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes, translate.locale]);
    const storyboardWorkspaceNode = storyboardWorkspaceNodeId ? nodeById.get(storyboardWorkspaceNodeId) : null;
    const openedStoryboardNode = storyboardWorkspaceNode && isStoryboardNode(storyboardWorkspaceNode) ? storyboardWorkspaceNode : null;
    const directorDeskWorkspaceNode = directorDeskWorkspaceNodeId ? nodeById.get(directorDeskWorkspaceNodeId) : null;
    const openedDirectorDeskNode = directorDeskWorkspaceNode && isDirectorDeskNode(directorDeskWorkspaceNode) ? directorDeskWorkspaceNode : null;
    const assetCardDetailNode = openedAssetCardNodeId ? nodeById.get(openedAssetCardNodeId) : null;
    const openedAssetCardNode = assetCardDetailNode && isAssetCardNode(assetCardDetailNode) ? assetCardDetailNode : null;
    const editingScriptNodeRaw = editingScriptNodeId ? nodeById.get(editingScriptNodeId) : null;
    const editingScriptNode = editingScriptNodeRaw && isScriptNode(editingScriptNodeRaw) ? editingScriptNodeRaw : null;
    const openedAssetCard = useMemo(
        () => (openedAssetCardNode ? resolveAssetForCardNode(openedAssetCardNode, assets) : null),
        [assets, openedAssetCardNode],
    );
    const storyboardVideoGenerationNode = storyboardVideoGenerationNodeId ? nodeById.get(storyboardVideoGenerationNodeId) : null;
    const openedStoryboardVideoGenerationNode = storyboardVideoGenerationNode && isStoryboardNode(storyboardVideoGenerationNode) ? storyboardVideoGenerationNode : null;
    useEffect(() => {
        if (storyboardWorkspaceNodeId && !openedStoryboardNode) setStoryboardWorkspaceNodeId(null);
    }, [openedStoryboardNode, storyboardWorkspaceNodeId]);
    useEffect(() => {
        if (directorDeskWorkspaceNodeId && !openedDirectorDeskNode) setDirectorDeskWorkspaceNodeId(null);
    }, [directorDeskWorkspaceNodeId, openedDirectorDeskNode]);
    useEffect(() => {
        if (openedAssetCardNodeId && !openedAssetCardNode) setOpenedAssetCardNodeId(null);
    }, [openedAssetCardNode, openedAssetCardNodeId]);
    useEffect(() => {
        if (storyboardVideoGenerationNodeId && !openedStoryboardVideoGenerationNode) setStoryboardVideoGenerationNodeId(null);
    }, [openedStoryboardVideoGenerationNode, storyboardVideoGenerationNodeId]);
    const storyboardReferenceVideos = useMemo(() => (openedStoryboardVideoGenerationNode ? readStoryboardVideoReferences(openedStoryboardVideoGenerationNode.id, nodes, connections) : []), [connections, nodes, openedStoryboardVideoGenerationNode, translate.locale]);

    const batchCardStacks = useMemo(() => {
        const imagePreviewsByRootId = new Map<string, BatchImagePreview[]>();
        const transformsByNodeId = new Map<string, string>();
        const nodesById = new Map(nodes.map((node) => [node.id, node]));

        nodes.forEach((root) => {
            if (!isImageNode(root) || !root.grouping.isRoot) return;
            const children = root.grouping.childIds.map((childId) => nodesById.get(childId)).filter((node): node is CanvasImageNode => Boolean(node && isImageNode(node) && node.content.source));
            imagePreviewsByRootId.set(
                root.id,
                children.map((node) => ({ id: node.id, source: node.content.source })),
            );

            children.forEach((child, index) => {
                const stackIndex = Math.min(index, 2);
                const scale = Math.min(0.48, 112 / child.frame.width);
                const targetLeft = root.frame.position.x + root.frame.width + 64 + stackIndex * 7;
                const targetTop = root.frame.position.y + root.frame.height / 2 - 40 + stackIndex * 4;
                const translateX = targetLeft - child.frame.position.x - child.frame.width / 2 + (child.frame.width * scale) / 2;
                const translateY = targetTop - child.frame.position.y - child.frame.height / 2 + (child.frame.height * scale) / 2;
                transformsByNodeId.set(child.id, `translate(${Math.round(translateX)}px, ${Math.round(translateY)}px) rotate(${stackIndex * 2 - 2}deg) scale(${scale})`);
            });
        });

        return { imagePreviewsByRootId, transformsByNodeId };
    }, [nodes, translate.locale]);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const dialogNode = dialogNodeId ? nodeById.get(dialogNodeId) || null : null;
    const angleEditorNode = angleEditorNodeId ? nodeById.get(angleEditorNodeId) || null : null;
    const angleImageNode = angleEditorNode && isImageNode(angleEditorNode) && angleEditorNode.content.source ? angleEditorNode : null;
    const repaintNode = repaintNodeId ? nodeById.get(repaintNodeId) || null : null;
    const repaintImageNode = repaintNode && isImageNode(repaintNode) && repaintNode.content.source ? repaintNode : null;
    const promptPanelNode = dialogNode && dialogNode.id !== angleImageNode?.id && selectedNodeIds.size <= 1 && !selectionBox && !isStoryboardNode(dialogNode) && !isVideoCompositionNode(dialogNode) && !isDirectorDeskNode(dialogNode) ? dialogNode : null;
    const promptPanelCanGenerateWithoutPrompt = useMemo(() => {
        if (!promptPanelNode) return false;
        if (isAudioNode(promptPanelNode)) {
            const audioModel = promptPanelNode.content.model || effectiveConfig.audioModel;
            return resolveEvolinkSeedAudioMode(effectiveConfig, audioModel) === "video-dubbing";
        }
        if (!isImageNode(promptPanelNode) || !promptPanelNode.generation.settingGraph) return false;
        return hasNodeGenerationInputs(promptPanelNode.id, nodes, connections, { assets });
    }, [assets, connections, effectiveConfig, nodes, promptPanelNode, translate.locale]);
    const promptEditorHeight = useCanvasUiStore((state) => state.promptEditorHeight);
    const angleCreditCost = useMemo(() => {
        if (!angleImageNode) return null;
        const config = buildGenerationConfig(canvasEffectiveConfig, angleImageNode, "image");
        return requestCreditCost({ modelCosts: config.modelCosts, model: config.model, taskType: "image", count: 1, resolution: config.imageResolution });
    }, [angleImageNode, canvasEffectiveConfig]);
    const angleActualCostSettlement = useMemo(() => {
        if (!angleImageNode) return false;
        const config = buildGenerationConfig(canvasEffectiveConfig, angleImageNode, "image");
        return isModelActualCostSettlement(config, config.model, "image");
    }, [angleImageNode, canvasEffectiveConfig]);
    const canvasResourceReferences = useMemo(() => {
        if (!promptPanelNode) return EMPTY_RESOURCE_REFERENCES;
        return buildCanvasResourceReferences(nodes, connections, promptPanelNode.id, {
            assets,
            targetNode: promptPanelNode,
            supportsAudioInput: videoNodeSupportsAudio(promptPanelNode),
        });
    }, [assets, connections, nodes, promptPanelNode, translate.locale, videoNodeSupportsAudio]);
    const promptPanelMentionReferences = useMemo(() => {
        if (!promptPanelNode) return EMPTY_RESOURCE_REFERENCES;
        return buildNodeMentionReferences(promptPanelNode, nodes, connections, {
            assets,
            supportsAudioInput: videoNodeSupportsAudio(promptPanelNode),
        });
    }, [assets, connections, nodes, promptPanelNode, translate.locale, videoNodeSupportsAudio]);
    const promptPanelPendingReferences = useMemo(
        () => (promptPanelNode ? buildPendingMediaReferences(promptPanelNode, nodes, connections, { assets }) : []),
        [assets, connections, nodes, promptPanelNode, translate.locale],
    );
    const cancelVideoCompositionTasksForDeletedNodes = useCallback(
        (nodeIds: Set<string>) => {
            const runningTasks = nodesRef.current
                .filter(
                    (node): node is CanvasVideoCompositionNode =>
                        isVideoCompositionNode(node) && node.execution.phase === "running" && Boolean(node.execution.taskId) && (nodeIds.has(node.id) || Boolean(node.composition.resultVideoNodeId && nodeIds.has(node.composition.resultVideoNodeId))),
                )
                .map((node) => ({ compositionNodeId: node.id, resultVideoNodeId: node.composition.resultVideoNodeId, taskId: node.execution.taskId as string }));
            runningTasks.forEach(({ compositionNodeId, resultVideoNodeId, taskId }) => {
                compositionPollControllersRef.current.get(taskId)?.abort();
                setNodes((currentNodes) => markVideoCompositionTaskFailed(currentNodes, compositionNodeId, resultVideoNodeId, translate("canvas.taskCanceled"), taskId));
                if (taskId.startsWith("browser-compose:")) {
                    return;
                }
                void cancelCompositionTask(taskId)
                    .then((task) => applyVideoCompositionTask(compositionNodeId, resultVideoNodeId, task))
                    .catch((error) => {
                        setNodes((currentNodes) => markVideoCompositionTaskFailed(currentNodes, compositionNodeId, resultVideoNodeId, error instanceof Error ? error.message : translate("canvas.failedToCancelVideoComposition"), taskId));
                    });
            });
            return runningTasks;
        },
        [applyVideoCompositionTask],
    );
    const agentSnapshot = useMemo<CanvasAgentSnapshot>(
        () => ({
            projectId,
            title: currentDocumentTitle || translate("canvas.untitledCanvas"),
            nodes,
            connections,
            selectedNodeIds: Array.from(selectedNodeIds),
            get viewport() {
                return viewportRef.current;
            },
        }),
        [connections, currentDocumentTitle, nodes, projectId, selectedNodeIds, translate.locale],
    );

    const updateNodes = useCallback((updater: (prev: CanvasDomainNode[]) => CanvasDomainNode[]) => {
        nodesRef.current = updater(nodesRef.current);
        setNodes(updater);
    }, []);

    const updateConnections = useCallback((updater: (prev: CanvasConnection[]) => CanvasConnection[]) => {
        connectionsRef.current = updater(connectionsRef.current);
        setConnections(updater);
    }, []);

    const commitAgentSnapshot = useCallback(
        (snapshot: CanvasAgentSnapshot) => {
            const nextNodeIds = new Set(snapshot.nodes.map((node) => node.id));
            const deletedNodeIds = new Set(nodesRef.current.filter((node) => !nextNodeIds.has(node.id)).map((node) => node.id));
            const canceledTasks = deletedNodeIds.size ? cancelVideoCompositionTasksForDeletedNodes(deletedNodeIds) : [];
            const nextNodes = canceledTasks.reduce((currentNodes, task) => markVideoCompositionTaskFailed(currentNodes, task.compositionNodeId, task.resultVideoNodeId, translate("canvas.taskCanceled")), snapshot.nodes);
            nodesRef.current = nextNodes;
            connectionsRef.current = snapshot.connections;
            selectedNodeIdsRef.current = new Set(snapshot.selectedNodeIds);
            setNodes(nextNodes);
            setConnections(snapshot.connections);
            setSelectedNodeIds(new Set(snapshot.selectedNodeIds));
            applyProgrammaticViewport(snapshot.viewport);
            setSelectedConnectionId(null);
            setContextMenu(null);
        },
        [applyProgrammaticViewport, cancelVideoCompositionTasksForDeletedNodes],
    );

    const finalizeAgentTaskNodesLayout = useCallback(() => {
        const createdIds = agentTaskCreatedNodeIdsRef.current;
        const preservedIds = agentTaskPreservedNodeIdsRef.current;
        if (!createdIds.length && !preservedIds.length) return;
        agentTaskCreatedNodeIdsRef.current = [];
        agentTaskPreservedNodeIdsRef.current = [];
        const currentNodes = nodesRef.current;
        const existingIds = new Set(currentNodes.map((node) => node.id));
        const aliveCreatedIds = createdIds.filter((id) => existingIds.has(id));
        const alivePreservedIds = preservedIds.filter((id) => existingIds.has(id));
        const allFocusIds = Array.from(new Set([...aliveCreatedIds, ...alivePreservedIds]));
        if (!allFocusIds.length) return;
        const beforeArrange = nodesRef.current;
        if (aliveCreatedIds.length) {
            updateNodes((prev) => arrangeCanvasAgentTaskNodes(prev, aliveCreatedIds));
        }
        if (nodesRef.current !== beforeArrange) {
            requestFocusNodes(allFocusIds);
        } else {
            focusCanvasNodes(allFocusIds);
        }
    }, [focusCanvasNodes, requestFocusNodes, updateNodes]);

    const applyAgentOps = useCallback(
        async (ops: CanvasAgentOp[] | undefined, signal: AbortSignal) => {
            const safeOps = positionCanvasAgentAddNodeOps(Array.isArray(ops) ? ops.filter((op) => op?.type) : [], getCanvasCenter());
            const before = { projectId, title: currentDocumentTitle || translate("canvas.untitledCanvas"), nodes: nodesRef.current, connections: connectionsRef.current, selectedNodeIds: Array.from(selectedNodeIdsRef.current), viewport: viewportRef.current };
            const generationOps: CanvasAgentOp[] = [];
            const stateOps: CanvasAgentOp[] = [];
            safeOps.forEach((operation) => (operation.type === "run_generation" ? generationOps : stateOps).push(operation));
            const materializedStateOps = materializeCanvasAgentOpIds(stateOps);
            const next = applyCanvasAgentOps(before, materializedStateOps);
            const beforeNodeIds = new Set(before.nodes.map((node) => node.id));
            const batchPreservesLayout = materializedStateOps.some((op) => op.type === "add_node" && op.preserveLayout === true);
            const preservedAddIds = new Set(
                materializedStateOps
                    .filter((op) => op.type === "add_node" && (op.preserveLayout === true || op.nodeType === "background") && op.id)
                    .map((op) => op.id as string),
            );
            next.nodes.forEach((node) => {
                if (beforeNodeIds.has(node.id)) return;
                if (batchPreservesLayout || preservedAddIds.has(node.id) || isBackgroundNode(node)) {
                    if (!agentTaskPreservedNodeIdsRef.current.includes(node.id)) {
                        agentTaskPreservedNodeIdsRef.current.push(node.id);
                    }
                } else if (!agentTaskCreatedNodeIdsRef.current.includes(node.id)) {
                    agentTaskCreatedNodeIdsRef.current.push(node.id);
                }
            });
            for (const operation of generationOps) {
                if (!operation.nodeId) throw new Error(translate("canvas.generationNodeIDIsRequired"));
                const target = next.nodes.find((node) => node.id === operation.nodeId);
                if (!target) throw new Error(translate("canvas.generationNodeNotFound", { value0: operation.nodeId }));
                const mode = readCanvasGenerationMode(operation.mode ?? target.kind);
                if (!mode) throw new Error(translate("canvas.useTheStoryboardGenerationActionInsteadOfGenericGeneration"));
                const generationConfig = buildGenerationConfig(canvasEffectiveConfig, target, mode);
                if (isAiConfigReady(generationConfig, generationConfig.model)) continue;
                showMissingAiConfig(mode);
                throw new Error(translate("settings.contactAdministratorForModel"));
            }
            if (materializedStateOps.length > 0) {
                setAgentUndoSnapshot(before);
                const nextNodeIds = new Set(next.nodes.map((node) => node.id));
                const deletedNodeIds = new Set(nodesRef.current.filter((node) => !nextNodeIds.has(node.id)).map((node) => node.id));
                const canceledTasks = deletedNodeIds.size ? cancelVideoCompositionTasksForDeletedNodes(deletedNodeIds) : [];
                const nextNodes = canceledTasks.reduce(
                    (currentNodes, task) => markVideoCompositionTaskFailed(currentNodes, task.compositionNodeId, task.resultVideoNodeId, translate("canvas.taskCanceled")),
                    next.nodes,
                );
                nodesRef.current = nextNodes;
                connectionsRef.current = next.connections;
                selectedNodeIdsRef.current = new Set(next.selectedNodeIds);
                viewportRef.current = next.viewport;
                const opSnapshotBase = {
                    projectId,
                    title: before.title,
                    selectedNodeIds: before.selectedNodeIds,
                    viewport: before.viewport,
                };
                setNodes((prevNodes) => {
                    const applied = applyCanvasAgentOps({ ...opSnapshotBase, nodes: prevNodes, connections: before.connections }, materializedStateOps);
                    return canceledTasks.reduce(
                        (currentNodes, task) => markVideoCompositionTaskFailed(currentNodes, task.compositionNodeId, task.resultVideoNodeId, translate("canvas.taskCanceled")),
                        applied.nodes,
                    );
                });
                setConnections((prevConnections) =>
                    applyCanvasAgentOps({ ...opSnapshotBase, nodes: before.nodes, connections: prevConnections }, materializedStateOps).connections,
                );
                setSelectedNodeIds(new Set(next.selectedNodeIds));
                applyProgrammaticViewport(next.viewport);
                setSelectedConnectionId(null);
                setContextMenu(null);
            }
            if (!generationOps.length) {
                return { snapshot: { ...next, projectId, title: currentDocumentTitle || translate("canvas.untitledCanvas") } };
            }
            const outcomes = await Promise.all(
                generationOps.map(async (operation) => {
                    if (!operation.nodeId) throw new Error(translate("canvas.generationNodeIDIsRequired"));
                    const target = nodesRef.current.find((node) => node.id === operation.nodeId);
                    if (!target) throw new Error(translate("canvas.generationNodeNotFound", { value0: operation.nodeId }));
                    const prompt = operation.prompt?.trim() || readCanvasNodePrompt(target);
                    const execute = generateNodeRef.current;
                    if (!execute) throw new Error(translate("canvas.canvasGenerationExecutorIsNotReady"));
                    const mode = readCanvasGenerationMode(operation.mode ?? target.kind);
                    if (!mode) throw new Error(translate("canvas.useTheStoryboardGenerationActionInsteadOfGenericGeneration"));
                    const generationType = mode === "image" || mode === "video" ? mode : null;
                    const snapshots = generationType ? operation.generationStyleSnapshots?.filter((snapshot) => snapshot.generationType === generationType) : [];
                    return execute(operation.nodeId, mode, prompt, operation.recovery === true, signal, { snapshots });
                }),
            );
            const result = withCanvasArgumentSources(mergeCanvasGenerationResults(outcomes), generationOps, materializedStateOps);
            return {
                snapshot: {
                    ...next,
                    nodes: nodesRef.current,
                    connections: connectionsRef.current,
                    selectedNodeIds: Array.from(selectedNodeIdsRef.current),
                    viewport: viewportRef.current,
                    projectId,
                    title: currentDocumentTitle || translate("canvas.untitledCanvas"),
                },
                result,
            };
        },
        [applyProgrammaticViewport, cancelVideoCompositionTasksForDeletedNodes, canvasEffectiveConfig, currentDocumentTitle, getCanvasCenter, isAiConfigReady, projectId, showMissingAiConfig],
    );
    const undoAgentOps = useCallback(() => {
        if (!agentUndoSnapshot) return null;
        commitAgentSnapshot(agentUndoSnapshot);
        setAgentUndoSnapshot(null);
        return { ...agentUndoSnapshot, projectId, title: currentDocumentTitle || translate("canvas.untitledCanvas") };
    }, [agentUndoSnapshot, commitAgentSnapshot, currentDocumentTitle, projectId]);
    const createNode = useCallback(
        (type: CanvasNodeKind, position?: CanvasPoint) => {
            const targetPosition = position || getCanvasCenter();
            // 工具栏创建时随机错开节点，指定位置创建时仍优先保持落点并自动避开重叠。
            const offset = position ? { x: 0, y: 0 } : { x: (Math.random() - 0.5) * 200, y: (Math.random() - 0.5) * 200 };
            const defaultModel =
                type === "text"
                    ? resolvedCanvasTextModel
                    : type === "image"
                      ? resolvedCanvasImageModel
                      : type === "video"
                        ? resolvedCanvasVideoModel
                        : "";
            const newNode = createCanvasNode(
                type,
                { x: targetPosition.x + offset.x, y: targetPosition.y + offset.y },
                defaultModel ? { model: normalizeModelOptionValue(defaultModel, effectiveConfig.channels) } : undefined,
                effectiveConfig.size,
            );
            const safePosition = findNonOverlappingCanvasNodePosition(nodesRef.current, newNode.frame.position, newNode.frame.width, newNode.frame.height);
            const positionedNode = updateCanvasNodeFrame(newNode, { position: safePosition });

            setNodes((prev) => [...prev, positionedNode]);
            requestFocusNodes([positionedNode.id]);
            setSelectedNodeIds(new Set([positionedNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(type === "background" ? null : positionedNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.channels, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter, requestFocusNodes, resolvedCanvasImageModel, resolvedCanvasTextModel, resolvedCanvasVideoModel],
    );

    const createAssetCard = useCallback(
        (library: AssetLibrary, position?: CanvasPoint) => {
            const targetPosition = position || getCanvasCenter();
            const rawNode = createAssetCardNode({
                id: `assetCard-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                title: translate(canvasAssetCardLabelKey(library)),
                position: targetPosition,
                assetCard: {
                    assetId: "",
                    library,
                    tags: [],
                },
            });
            const safePosition = findNonOverlappingCanvasNodePosition(nodesRef.current, rawNode.frame.position, rawNode.frame.width, rawNode.frame.height);
            const positionedNode = updateCanvasNodeFrame(rawNode, { position: safePosition });
            setNodes((prev) => [...prev, positionedNode]);
            requestFocusNodes([positionedNode.id]);
            setSelectedNodeIds(new Set([positionedNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
        },
        [getCanvasCenter, requestFocusNodes, translate],
    );

    const openPickerForAssetCard = useCallback((node: CanvasAssetCardNode) => {
        setBindingAssetCardNodeId(node.id);
        setAssetPickerDefaultTab(`library:${node.assetCard.library}`);
        setAssetPickerOpen(true);
    }, []);

    const createFirstLastFrameVideoTemplateNodes = useCallback((position: CanvasPoint) => {
        let serial = 0;
        const created = createFirstLastFrameVideoTemplate(position, () => `template-${Date.now()}-${serial++}-${Math.random().toString(36).slice(2, 7)}`, {
            image: readCanvasLastUsedGenerationSettings("image"),
            video: readCanvasLastUsedGenerationSettings("video"),
            defaultSize: effectiveConfig.size,
        });
        const bounds = readCanvasNodesBounds(created.nodes);
        if (!bounds) return;
        const safePosition = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: bounds.left, y: bounds.top }, bounds.width, bounds.height);
        const offsetX = safePosition.x - bounds.left;
        const offsetY = safePosition.y - bounds.top;
        const placedNodes = created.nodes.map((node) => {
            // 说明相对背景板定位，只平移节点框，避免背景板尺寸更新把说明钉在原处。
            return offsetX === 0 && offsetY === 0 ? node : updateCanvasNodeFrame(node, { position: { x: node.frame.position.x + offsetX, y: node.frame.position.y + offsetY } });
        });
        setNodes((prev) => [...prev, ...placedNodes]);
        setConnections((prev) => [...prev, ...created.connections]);
        requestFocusNodes(placedNodes.map((node) => node.id));
        setSelectedNodeIds(new Set(placedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
    }, [effectiveConfig.size, requestFocusNodes]);

    const createVideoProcessingNode = useCallback(
        (sourceNode: CanvasDomainNode, mode: "video-upscale" | "deep-motion-capture") => {
            if (!isVideoNode(sourceNode) || !sourceNode.content.source) return;
            const spec = generationNodeSize("video", videoSourceSize(sourceNode.frame));
            const preferredPosition = {
                x: sourceNode.frame.position.x + sourceNode.frame.width + CONNECTED_NODE_GAP,
                y: sourceNode.frame.position.y,
            };
            const safePosition = findNonOverlappingCanvasNodePosition(nodesRef.current, preferredPosition, spec.width, spec.height);
            const motionCapture = mode === "deep-motion-capture";
            const models = availableVideoModelsForMode(canvasEffectiveConfig, mode);
            if (motionCapture && models.length !== 1) return;
            const targetModel = models[0] || resolvedCanvasVideoModel;
            const targetResolution = motionCapture ? "auto" : (targetModel ? availableVideoResolutions(canvasEffectiveConfig, targetModel, mode)[0] : undefined) || canvasEffectiveConfig.vquality;
            const initialSeconds = normalizeUpscaleVideoSeconds(sourceNode.content.durationMilliseconds);
            const newNode = updateCanvasNodeFrame(createCanvasNode("video", safePosition, {
                videoGenerationMode: mode,
                ...(motionCapture ? { count: 1 } : {}),
                ...(targetModel ? { model: normalizeModelOptionValue(targetModel, canvasEffectiveConfig.channels) } : {}),
                ...(targetResolution ? { vquality: targetResolution } : {}),
                ...(initialSeconds !== null ? { seconds: String(initialSeconds) } : {}),
            }), { position: safePosition, ...spec });
            if (motionCapture) newNode.title = translate("generation.deepMotionCapture");
            const connection = createRightToLeftConnection(sourceNode.id, newNode.id);
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, connection]);
            requestFocusNodes([sourceNode.id, newNode.id]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(newNode.id);
            useCanvasUiStore.getState().setToolbarNodeId(null);
        },
        [canvasEffectiveConfig, requestFocusNodes, resolvedCanvasVideoModel, translate],
    );

    const addToBackgroundBoard = useCallback(
        (nodeIds: string[]) => {
            const targets = nodesRef.current.filter((node) => nodeIds.includes(node.id) && !isBackgroundNode(node));
            if (!targets.length) return;
            const left = Math.min(...targets.map((node) => node.frame.position.x)) - CANVAS_BACKGROUND_PADDING;
            const top = Math.min(...targets.map((node) => node.frame.position.y)) - CANVAS_BACKGROUND_PADDING;
            const right = Math.max(...targets.map((node) => node.frame.position.x + node.frame.width)) + CANVAS_BACKGROUND_PADDING;
            const bottom = Math.max(...targets.map((node) => node.frame.position.y + node.frame.height)) + CANVAS_BACKGROUND_PADDING;
            const board = createBackgroundNode({
                id: `background-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                position: { x: left, y: top },
                memberNodeIds: targets.map((node) => node.id),
            });
            const positionedBoard = updateCanvasNodeFrame(board, {
                position: { x: left, y: top },
                width: Math.max(CANVAS_BACKGROUND_MIN_WIDTH, right - left),
                height: Math.max(CANVAS_BACKGROUND_MIN_HEIGHT, bottom - top),
            });

            setNodes((prev) => expandBackgroundBoardsToMembers([...prev, positionedBoard]));
            requestFocusNodes([positionedBoard.id]);
            setSelectedNodeIds(new Set([positionedBoard.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
        },
        [requestFocusNodes],
    );

    const performDeleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            let expanded = true;
            while (expanded) {
                expanded = false;
                nodesRef.current.forEach((node) => {
                    const before = allIds.size;
                    if (allIds.has(node.id) && isImageNode(node)) node.grouping.childIds.forEach((childId) => allIds.add(childId));
                    if (allIds.has(node.id) && isBackgroundNode(node)) node.memberNodeIds.forEach((memberId) => allIds.add(memberId));
                    expanded ||= allIds.size !== before;
                });
            }
            cancelVideoCompositionTasksForDeletedNodes(allIds);
            if ([...allIds].some((id) => nodesRef.current.some((node) => node.id === id && isAudioNode(node)))) {
                stopCanvasAudio();
            }
            const { finishNodeUpload, clearPromptDraft } = useCanvasUiStore.getState();
            allIds.forEach((id) => {
                audioUploadScope.current.delete(id);
                finishNodeUpload(id);
                clearPromptDraft(id);
            });
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    if (isBackgroundNode(node)) {
                        const memberNodeIds = node.memberNodeIds.filter((memberId) => !allIds.has(memberId));
                        return memberNodeIds.length === node.memberNodeIds.length ? node : { ...node, memberNodeIds };
                    }
                    if (!isImageNode(node) || !node.grouping.isRoot) return node;
                    const childIds = node.grouping.childIds.filter((childId) => !allIds.has(childId));
                    if (childIds.length === node.grouping.childIds.length) return node;
                    const primaryImageId = childIds.includes(node.grouping.primaryImageId || "") ? node.grouping.primaryImageId : childIds[0];
                    const primaryNode = next.find((item) => item.id === primaryImageId);
                    return applyCanvasNodeAttributes(node, {
                        batchChildIds: childIds,
                        primaryImageId,
                        content: primaryNode && isImageNode(primaryNode) ? primaryNode.content.source : node.content.source,
                        naturalWidth: primaryNode?.frame.naturalWidth || node.frame.naturalWidth,
                        naturalHeight: primaryNode?.frame.naturalHeight || node.frame.naturalHeight,
                    });
                });
            });
            setConnections((prev) => prev.filter((connection) => !allIds.has(connection.source.nodeId) && !allIds.has(connection.target.nodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            useCanvasUiStore.getState().setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setEditingNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setAudioTrimNodeId((current) => (current && allIds.has(current) ? null : current));
            setVideoTrimNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setContextMenu((current) => {
                const contextTargetDeleted = (current?.type === "node" && allIds.has(current.nodeId)) || (current?.type === "selection" && current.nodeIds.some((nodeId) => allIds.has(nodeId)));
                return contextTargetDeleted ? null : current;
            });
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [cancelVideoCompositionTasksForDeletedNodes, chatSessions, cleanupCanvasFiles, projectId],
    );

    const confirmDeleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const selectedNodes = nodesRef.current.filter((node) => ids.has(node.id));
            const hasBackgroundBoard = selectedNodes.some(isBackgroundNode);
            const message = hasBackgroundBoard ? translate("canvas.deletingTheBackgroundAlsoRemovesItsMemberNodesAnd") : translate("canvas.deleteSelectedNodesAndConnectionsYouCanUndoThis");
            modal.confirm({
                title: selectedNodes.length > 1 ? translate("canvas.deleteSelectedNodes_0960b3", { value0: selectedNodes.length }) : translate("canvas.deleteNode_ac609d"),
                content: message,
                okText: translate("canvas.delete"),
                cancelText: translate("canvas.cancel"),
                okButtonProps: { danger: true },
                onOk: () => performDeleteNodes(ids),
            });
        },
        [modal, performDeleteNodes],
    );

    const performDeleteBackgroundOnly = useCallback(
        (nodeId: string) => {
            const target = nodesRef.current.find((node) => node.id === nodeId);
            if (!target || !isBackgroundNode(target)) return;
            setNodes((prev) =>
                prev
                    .filter((node) => node.id !== nodeId)
                    .map((node) => {
                        if (!isBackgroundNode(node) || !node.memberNodeIds.includes(nodeId)) return node;
                        return { ...node, memberNodeIds: node.memberNodeIds.filter((memberId) => memberId !== nodeId) };
                    }),
            );
            setConnections((prev) => prev.filter((connection) => connection.source.nodeId !== nodeId && connection.target.nodeId !== nodeId));
            setSelectedNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
            setSelectedConnectionId(null);
            useCanvasUiStore.getState().setToolbarNodeId((current) => (current === nodeId ? null : current));
            setDialogNodeId((current) => (current === nodeId ? null : current));
            setEditingNodeId((current) => (current === nodeId ? null : current));
            setInfoNodeId((current) => (current === nodeId ? null : current));
            setCropNodeId((current) => (current === nodeId ? null : current));
            setPreviewNodeId((current) => (current === nodeId ? null : current));
            setRunningNodeId((current) => (current === nodeId ? null : current));
            setContextMenu((current) => (current?.type === "node" && current.nodeId === nodeId ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => node.id !== nodeId), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const confirmDeleteBackgroundOnly = useCallback(
        (nodeId: string) => {
            const target = nodesRef.current.find((node) => node.id === nodeId);
            if (!target || !isBackgroundNode(target)) return;
            modal.confirm({
                title: translate("canvas.deleteBackgroundOnly_4c8438"),
                content: translate("canvas.nodesInsideTheBackgroundAndTheirConnectionsWillRemain"),
                okText: translate("canvas.deleteBackground"),
                cancelText: translate("canvas.cancel"),
                okButtonProps: { danger: true },
                onOk: () => performDeleteBackgroundOnly(nodeId),
            });
        },
        [modal, performDeleteBackgroundOnly],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setEdgeDeletePopover((current) => (current?.connectionId === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const confirmDeleteConnection = useCallback(
        (connectionId: string) => {
            if (!connectionsRef.current.some((connection) => connection.id === connectionId)) return;
            modal.confirm({
                title: translate("canvas.deleteConnection_bc1c01"),
                content: translate("canvas.youCanUndoThisDeletion"),
                okText: translate("canvas.delete"),
                cancelText: translate("canvas.cancel"),
                okButtonProps: { danger: true },
                onOk: () => deleteConnection(connectionId),
            });
        },
        [deleteConnection, modal],
    );

    const removeNodeReferenceConnection = useCallback(
        (targetNodeId: string, referenceNodeId: string) => {
            connections.filter((connection) => connection.target.nodeId === targetNodeId && connection.source.nodeId === referenceNodeId).forEach((connection) => deleteConnection(connection.id));
        },
        [connections, deleteConnection],
    );

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setEdgeDeletePopover(null);
        setContextMenu(null);
        setSelectionBox(null);
        useCanvasUiStore.getState().setToolbarNodeId(null);
        setDialogNodeId(null);
        setEditingNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        const allNodeIds = new Set(nodesRef.current.map((node) => node.id));
        cancelVideoCompositionTasksForDeletedNodes(allNodeIds);
        stopCanvasAudio();
        const { finishNodeUpload, clearAllPromptDrafts } = useCanvasUiStore.getState();
        allNodeIds.forEach((id) => {
            audioUploadScope.current.delete(id);
            finishNodeUpload(id);
        });
        clearAllPromptDrafts();
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setAudioTrimNodeId(null);
        setVideoTrimNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cancelVideoCompositionTasksForDeletedNodes, cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback(
        (nodeId: string) => {
            const source = nodesRef.current.find((node) => node.id === nodeId);
            if (!source) return;

            if (isBackgroundNode(source)) {
                const groupIds = new Set([source.id, ...source.memberNodeIds]);
                const groupNodes = nodesRef.current.filter((node) => groupIds.has(node.id));
                const idMap = new Map(groupNodes.map((node) => [node.id, `${node.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`]));
                const nextNodes = groupNodes.map((node) => {
                    const copied = structuredClone(node);
                    const mappedId = idMap.get(node.id) as string;
                    const frame = { ...node.frame, position: { x: node.frame.position.x + 36, y: node.frame.position.y + 36 } };
                    if (isBackgroundNode(copied)) return { ...copied, id: mappedId, title: translate("canvas.copy_6a5e2a", { value0: node.title }), frame, memberNodeIds: copied.memberNodeIds.flatMap((memberId) => (idMap.has(memberId) ? [idMap.get(memberId) as string] : [])) };
                    return { ...copied, id: mappedId, title: translate("canvas.copy_6a5e2a", { value0: node.title }), frame };
                });
                const nextConnections = connectionsRef.current
                    .filter((connection) => groupIds.has(connection.source.nodeId) && groupIds.has(connection.target.nodeId))
                    .map((connection, index) => ({
                        ...structuredClone(connection),
                        id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                        source: { ...connection.source, nodeId: idMap.get(connection.source.nodeId) as string },
                        target: { ...connection.target, nodeId: idMap.get(connection.target.nodeId) as string },
                    }));
                setNodes((prev) => [...prev, ...nextNodes]);
                setConnections((prev) => [...prev, ...nextConnections]);
                requestFocusNodes([idMap.get(source.id) as string]);
                setSelectedNodeIds(new Set(nextNodes.map((node) => node.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);
                return;
            }

            const id = `${source.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const copied = structuredClone(source);
            const next: CanvasDomainNode = isVideoCompositionNode(copied)
                ? {
                      ...copied,
                      id,
                      title: translate("canvas.copy_6a5e2a", { value0: source.title }),
                      execution: { phase: "idle" },
                      composition: { inputVideoNodeIds: [] },
                      frame: {
                          ...source.frame,
                          position: { x: source.frame.position.x + 36, y: source.frame.position.y + 36 },
                      },
                  }
                : {
                      ...copied,
                      id,
                      title: translate("canvas.copy_6a5e2a", { value0: source.title }),
                      frame: {
                          ...source.frame,
                          position: { x: source.frame.position.x + 36, y: source.frame.position.y + 36 },
                      },
                  };

            setNodes((prev) => [...prev, next]);
            requestFocusNodes([id]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [requestFocusNodes],
    );

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copyIds = new Set(selectedIds);
        nodesRef.current.forEach((node) => {
            if (selectedIds.has(node.id) && isBackgroundNode(node)) node.memberNodeIds.forEach((memberId) => copyIds.add(memberId));
        });
        const copiedNodes = nodesRef.current.filter((node) => copyIds.has(node.id)).map((node) => structuredClone(node));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => copyIds.has(connection.source.nodeId) && copyIds.has(connection.target.nodeId)).map((connection) => structuredClone(connection)),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.frame.position.x),
                top: Math.min(acc.top, node.frame.position.y),
                right: Math.max(acc.right, node.frame.position.x + node.frame.width),
                bottom: Math.max(acc.bottom, node.frame.position.y + node.frame.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        clipboard.nodes.forEach((node, index) => {
            const id = `${node.kind}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
        });
        const nextNodes: CanvasDomainNode[] = clipboard.nodes.map((node) => {
            const copied = structuredClone(node);
            const frame = {
                ...node.frame,
                position: {
                    x: node.frame.position.x + dx,
                    y: node.frame.position.y + dy,
                },
            };
            if (isVideoCompositionNode(copied)) {
                return {
                    ...copied,
                    id: idMap.get(node.id) as string,
                    title: node.title.endsWith(" 副本") ? node.title : translate("canvas.copy_6a5e2a", { value0: node.title }),
                    frame,
                    execution: { phase: "idle" as const },
                    composition: {
                        inputVideoNodeIds: copied.composition.inputVideoNodeIds.flatMap((inputNodeId) => {
                            const mappedNodeId = idMap.get(inputNodeId);
                            return mappedNodeId ? [mappedNodeId] : [];
                        }),
                    },
                };
            }
            if (isBackgroundNode(copied)) {
                return {
                    ...copied,
                    id: idMap.get(node.id) as string,
                    title: node.title.endsWith("副本") ? node.title : translate("canvas.copy_6a5e2a", { value0: node.title }),
                    frame,
                    memberNodeIds: copied.memberNodeIds.flatMap((memberNodeId) => (idMap.has(memberNodeId) ? [idMap.get(memberNodeId) as string] : [])),
                };
            }
            return {
                ...copied,
                id: idMap.get(node.id) as string,
                title: node.title.endsWith(" 副本") ? node.title : translate("canvas.copy_6a5e2a", { value0: node.title }),
                frame,
            };
        });

        const copiedNodeById = new Map(clipboard.nodes.map((node) => [node.id, node]));
        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const sourceNodeId = idMap.get(connection.source.nodeId);
            const targetNodeId = idMap.get(connection.target.nodeId);
            if (!sourceNodeId || !targetNodeId) return [];
            const sourceNode = copiedNodeById.get(connection.source.nodeId);
            if (sourceNode && isVideoCompositionNode(sourceNode)) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    source: { ...connection.source, nodeId: sourceNodeId },
                    target: { ...connection.target, nodeId: targetNodeId },
                },
            ];
        });

        setNodes((prev) => [...prev, ...nextNodes]);
        requestFocusNodes(nextNodes.map((node) => node.id));
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(nextNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(nextNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter, requestFocusNodes]);

    const restoreHistoryEntry = useCallback((entry: CanvasHistoryEntry) => {
        const pendingCommit = historyCommitTimerRef.current;
        if (pendingCommit) clearTimeout(pendingCommit);
        historyCommitTimerRef.current = null;
        applyingHistoryRef.current = true;
        const { nodes: restoredNodes, connections: restoredConnections, chatSessions: restoredSessions, activeChatId: restoredChatId, backgroundMode: restoredBackground, showImageInfo: restoredImageInformation } = entry;
        setNodes(restoredNodes);
        setConnections(restoredConnections);
        setChatSessions(restoredSessions);
        setActiveChatId(restoredChatId);
        setBackgroundMode(restoredBackground);
        setShowImageInfo(restoredImageInformation);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        queueMicrotask(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    const navigateHistory = useCallback(
        (direction: "undo" | "redo") => {
            const sourceEntries = direction === "undo" ? historyRef.current.past : historyRef.current.future;
            const targetEntries = direction === "undo" ? historyRef.current.future : historyRef.current.past;
            const destination = sourceEntries.pop();
            const current = lastHistoryRef.current;
            if (!destination || !current) return;
            targetEntries.push(current);
            restoreHistoryEntry(destination);
        },
        [restoreHistoryEntry],
    );

    const undoCanvas = useCallback(() => navigateHistory("undo"), [navigateHistory]);
    const redoCanvas = useCallback(() => navigateHistory("redo"), [navigateHistory]);

    const confirmBackToProjects = useCallback(() => {
        modal.confirm({
            title: translate("canvas.backToCanvases_faf1e4"),
            content: translate("canvas.theCurrentCanvasIsSavedAutomaticallyReturnToThe"),
            okText: translate("canvas.backToList"),
            cancelText: translate("canvas.cancel"),
            onOk: () => router.push("/canvas"),
        });
    }, [modal, router]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();

            const startsRectangleSelection = event.ctrlKey || event.metaKey;
            if (!startsRectangleSelection) {
                setSelectionBox(null);
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                return;
            }

            const origin = screenToCanvas(event.clientX, event.clientY);
            const selection = {
                startWorldX: origin.x,
                startWorldY: origin.y,
                currentWorldX: origin.x,
                currentWorldY: origin.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? [...selectedNodeIdsRef.current] : [],
            };
            selectionBoxRef.current = selection;
            setSelectionBox(selection);
            if (!event.shiftKey) setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        setContextMenu(null);
        useCanvasUiStore.getState().setToolbarNodeId(null);
        setSelectedConnectionId(null);

        // Ctrl+Shift+drag → start agent drop mode (not normal node drag)
        if (event.ctrlKey && event.shiftKey) {
            event.preventDefault();
            agentDropRef.current = { isActive: true, nodeId, startX: event.clientX, startY: event.clientY };
            return;
        }

        const currentNodes = nodesRef.current;
        const additive = event.shiftKey || event.metaKey || event.ctrlKey;
        const nextSelected = updateCanvasNodeSelection(selectedNodeIdsRef.current, nodeId, additive);
        setSelectedNodeIds(nextSelected);
        const groupedChildIds = currentNodes.flatMap((node) => (nextSelected.has(node.id) && isImageNode(node) ? node.grouping.childIds : []));
        const backgroundMemberIds = currentNodes.flatMap((node) => (nextSelected.has(node.id) && isBackgroundNode(node) ? node.memberNodeIds : []));
        const dragIds = new Set([...nextSelected, ...groupedChildIds, ...backgroundMemberIds]);

        // 单节点拖动直接交给 React Flow 原生处理，避免与 document 级拖动循环重复更新。
        // 只有多选、批量节点或画板成员联动时才需要自定义拖动逻辑。
        if (dragIds.size <= 1) {
            dragRef.current.isDraggingNode = false;
            dragRef.current.hasMoved = false;
            return;
        }

        const originalBackgroundMemberNodeIds = currentNodes.filter((node) => isBackgroundNode(node)).flatMap((node) => node.memberNodeIds);
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            clickedNodeId: nodeId,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: currentNodes.filter((node) => dragIds.has(node.id)).map((node) => ({ id: node.id, x: node.frame.position.x, y: node.frame.position.y })),
            originalBackgroundMemberNodeIds,
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const wasClick = !dragRef.current.hasMoved && Boolean(dragRef.current.clickedNodeId);
        const clickedNodeId = dragRef.current.clickedNodeId;
        const currentViewport = viewportRef.current;
        const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
        const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
        const initialPositions = dragRef.current.initialSelectedNodes;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            const movedNodeIds = new Set(initialPositions.map((item) => item.id));
            const originalBackgroundMemberNodeIds = new Set(dragRef.current.originalBackgroundMemberNodeIds);
            setNodes((currentNodes) => reconcileBackgroundBoardMembership(moveCanvasNodesFromOrigins(currentNodes, initialPositions, dx, dy), movedNodeIds, originalBackgroundMemberNodeIds));
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = [];
        dragRef.current.originalBackgroundMemberNodeIds = [];
        if (wasClick && clickedNodeId) setDialogNodeId(clickedNodeId);
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (agentDropRef.current.isActive) {
                const { startX, startY, nodeId } = agentDropRef.current;
                if (Math.abs(event.clientX - startX) > 3 || Math.abs(event.clientY - startY) > 3) {
                    if (!agentDropPreviewRef.current && nodeId) {
                        createAgentDropPreview(nodeId, event.clientX, event.clientY);
                    }
                    updateAgentDropPreview(event.clientX, event.clientY);
                }
                return;
            }

            const dragState = dragRef.current;
            if (dragState.isDraggingNode) {
                const screenOffsetX = event.clientX - dragState.startX;
                const screenOffsetY = event.clientY - dragState.startY;
                dragState.hasMoved ||= Math.hypot(screenOffsetX, screenOffsetY) > 3;
                const scheduledFrame = rafRef.current;
                if (scheduledFrame !== null) cancelAnimationFrame(scheduledFrame);
                rafRef.current = window.requestAnimationFrame(() => {
                    setNodes((currentNodes) => moveCanvasNodesFromOrigins(currentNodes, dragState.initialSelectedNodes, screenOffsetX / currentViewport.k, screenOffsetY / currentViewport.k));
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);
            const visible = nodesRef.current.filter((node) => !isHiddenBatchChild(node, nodesRef.current));
            selectCanvasNodesInRectangle(visible, {
                left: Math.min(currentSelection.startWorldX, world.x),
                top: Math.min(currentSelection.startWorldY, world.y),
                right: Math.max(currentSelection.startWorldX, world.x),
                bottom: Math.max(currentSelection.startWorldY, world.y),
            }).forEach((nodeId) => nextSelected.add(nodeId));

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            if (agentDropRef.current.isActive) {
                const { nodeId } = agentDropRef.current;
                // 实时读取面板位置，避免缓存过期
                const panelEl = document.querySelector("[data-agent-panel]");
                const panelRect = panelEl?.getBoundingClientRect() || null;
                if (nodeId && panelRect) {
                    const DROP_MARGIN = 80;
                    const isOverPanel = event.clientX >= panelRect.left - DROP_MARGIN && event.clientX <= panelRect.right && event.clientY >= panelRect.top - DROP_MARGIN && event.clientY <= panelRect.bottom + DROP_MARGIN;
                    if (isOverPanel) {
                        onNodeDropRef.current?.(nodeId);
                    }
                }
                removeAgentDropPreview();
                agentDropRef.current = { isActive: false, nodeId: null, startX: 0, startY: 0 };
                return;
            }

            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    const rect = containerRef.current?.getBoundingClientRect();
                    const position = screenToCanvas(event.clientX, event.clientY);
                    setMouseWorld(position);
                    setPendingConnectionCreate({
                        connection: currentConnection,
                        position,
                        menuPosition: {
                            x: event.clientX - (rect?.left || 0),
                            y: event.clientY - (rect?.top || 0),
                        },
                    });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const finishFromPointer = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelDrag = () => finishNodeDrag();
        const listeners = [
            ["mousemove", handleGlobalMouseMove],
            ["mouseup", handleGlobalMouseUp],
            ["pointerup", finishFromPointer],
            ["pointercancel", cancelDrag],
            ["blur", cancelDrag],
            ["pointermove", handleGlobalPointerMove],
        ] as const;
        listeners.forEach(([eventName, listener]) => window.addEventListener(eventName, listener as EventListener));
        return () => {
            listeners.forEach(([eventName, listener]) => window.removeEventListener(eventName, listener as EventListener));
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    useEffect(() => {
        return () => {
            removeAgentDropPreview();
        };
    }, [removeAgentDropPreview]);

    const createImageFileNode = useCallback(
        async (file: File, position: CanvasPoint) => {
            try {
                const image = await uploadImage(file);
                const size = fitNodeSize(image.width, image.height);
                const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const newNode = updateCanvasNodeFrame({ ...createCanvasNode("image", position, imageAttributes(image)), id, title: file.name }, { position: { x: position.x - size.width / 2, y: position.y - size.height / 2 }, ...size });

                setNodes((prev) => [...prev, newNode]);
                requestFocusNodes([newNode.id]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.failedToUploadImage"));
            }
        },
        [message, requestFocusNodes],
    );

    /** 上传音频时保留节点占位，并防止切换画布或删除节点后异步写回。 */
    const createAudioFileNode = useCallback(
        async (file: File, position: CanvasPoint, nodeId?: string) => {
            const template = getCanvasNodeTemplate("audio");
            const placeholderPosition = nodeId ? position : { x: position.x - template.width / 2, y: position.y - template.height / 2 };
            const placeholder = { ...createCanvasNode("audio", placeholderPosition), title: file.name };
            const targetId = nodeId || placeholder.id;
            const { beginNodeUpload, finishNodeUpload } = useCanvasUiStore.getState();
            if (!beginNodeUpload(targetId)) return;
            if (nodeId) stopCanvasAudio();
            const scope = {};
            audioUploadScope.current.set(targetId, scope);
            if (!nodeId) {
                setNodes((previous) => [...previous, placeholder]);
                requestFocusNodes([targetId]);
                setSelectedNodeIds(new Set([targetId]));
                setSelectedConnectionId(null);
            }
            try {
                const audio = await uploadAudioFile(file);
                if (audioUploadScope.current.get(targetId) !== scope) return;
                const attributes = audioAttributes(audio);
                setNodes((previous) => previous.map((node) => (node.id === targetId ? { ...applyCanvasNodeAttributes(placeholder, attributes), id: targetId, frame: node.frame } : node)));
                if (nodesRef.current.some((node) => node.id === targetId)) setSelectedNodeIds(new Set([targetId]));
                setSelectedConnectionId(null);
            } catch (error) {
                if (audioUploadScope.current.get(targetId) !== scope) return;
                const errorMessage = error instanceof Error ? error.message : translate("canvas.failedToUploadAudio");
                if (!nodeId) setNodes((previous) => previous.map((node) => (node.id === targetId ? updateCanvasNodeExecution(node, { phase: "failed", errorMessage }) : node)));
                message.error(errorMessage);
            } finally {
                if (audioUploadScope.current.get(targetId) === scope) {
                    finishNodeUpload(targetId);
                    audioUploadScope.current.delete(targetId);
                }
            }
        },
        [message, requestFocusNodes],
    );

    /** 整批完成后一次性插入节点，进度与取消作用域均不进入画布文档。 */
    const uploadCanvasMediaFiles = useCallback(async (files: File[], position: CanvasPoint, options?: { openNodeDialog?: boolean }) => {
        const scope = mediaUploadScopeRef.current;
        if (!files.length || !scope || scope.controller.signal.aborted) return [] as CanvasDomainNode[];
        const { signal } = scope.controller;
        const messageKey = `canvas-media-upload-${nanoid()}`;
        scope.messageKeys.add(messageKey);
        const showProgress = (completed: number) => message.open({ key: messageKey, type: "loading", duration: 0, content: translate("canvas.mediaUploadProgress", { value0: completed, value1: files.length }) });
        showProgress(0);
        const results = await uploadCanvasFiles(files, uploadCanvasMediaNode, signal, showProgress);
        if (signal.aborted) return [] as CanvasDomainNode[];
        const uploadedNodes: CanvasDomainNode[] = [];
        const failures: Array<{ name: string; reason: string }> = [];
        results.forEach((result, index) => {
            if (result.status === "fulfilled") uploadedNodes.push(result.value);
            else failures.push({ name: files[index].name, reason: result.reason instanceof Error ? result.reason.message : translate("canvas.failedToUploadMedia") });
        });
        if (uploadedNodes.length) {
            setNodes((previous) => signal.aborted ? previous : [...previous, ...layoutUploadedCanvasNodes(uploadedNodes, previous, position)]);
            const nodeIds = uploadedNodes.map((node) => node.id);
            setSelectedNodeIds(new Set(nodeIds));
            setSelectedConnectionId(null);
            setSelectionBox(null);
            setDialogNodeId(options?.openNodeDialog === false ? null : files.length === 1 && !isAudioNode(uploadedNodes[0]) ? nodeIds[0] : null);
            requestFocusNodes(nodeIds);
        }
        message.open({
            key: messageKey,
            type: failures.length ? uploadedNodes.length ? "warning" : "error" : "success",
            duration: failures.length ? 0 : 3,
            onClose: () => scope.messageKeys.delete(messageKey),
            content: <div className="max-w-sm text-left" role="status">
                <div className="flex items-center gap-3">
                    <span>{translate("canvas.mediaUploadCompleted", { value0: uploadedNodes.length, value1: failures.length })}</span>
                    {failures.length ? <button type="button" className="shrink-0 text-xs underline" onClick={() => { message.destroy(messageKey); scope.messageKeys.delete(messageKey); }}>{translate("canvas.close")}</button> : null}
                </div>
                {failures.length ? <ul className="mt-2 max-h-40 overflow-y-auto break-words text-xs">{failures.map((failure, index) => <li key={index}>{failure.name}：{failure.reason}</li>)}</ul> : null}
            </div>,
        });
        return uploadedNodes;
    }, [message, requestFocusNodes, translate]);

    /** 将音频按选定起止时间在浏览器端真实裁剪并上传为独立音频节点，保留原节点完整媒体与波形。 */
    const trimAudioNode = useCallback(
        async (node: CanvasDomainNode, startMs: number, endMs: number) => {
            if (!isAudioNode(node) || !node.content.source) return;
            const range = normalizeAudioTrimRange(node.content.durationMilliseconds, startMs, endMs);
            if (range.durationMs < 100) {
                message.error(translate("canvas.audioClipMustBeAtLeast01Seconds"));
                return;
            }
            setAudioTrimmingNodeId(node.id);
            try {
                const sourceBlob = await resolveMediaBlob({ storageKey: node.content.storageKey, url: node.content.source });
                if (!sourceBlob || sourceBlob.size === 0) {
                    throw new Error(translate("canvas.audioTrimFailed"));
                }
                const clippedLocal = await clipAudioBlobInBrowser(sourceBlob, range.startMs, range.endMs);
                const clipped = await uploadServerMedia(
                    clippedLocal.blob,
                    { kind: "audio", mimeType: clippedLocal.mimeType, durationMs: clippedLocal.durationMs },
                    `audio-clip-${range.startMs}-${range.endMs}.wav`,
                );
                let waveformPeaks = sliceWaveformPeaks(node.content.waveformPeaks, range.startMs, range.endMs, range.originalDurationMs);
                let actualDurationMs = clipped.durationMs || clippedLocal.durationMs || range.durationMs;
                try {
                    const metadata = await readAudioMetadata(clippedLocal.blob);
                    if (metadata.waveformPeaks.length) waveformPeaks = metadata.waveformPeaks;
                    if (metadata.durationMs > 0) actualDurationMs = metadata.durationMs;
                } catch {
                    // 浏览器解码失败时保留按裁剪区间切分出的波形预览。
                }
                const childId = nanoid();
                const position = findNonOverlappingCanvasNodePosition(
                    nodesRef.current,
                    { x: node.frame.position.x + node.frame.width + CONNECTED_NODE_GAP, y: node.frame.position.y },
                    node.frame.width,
                    node.frame.height,
                );
                const child: CanvasDomainNode = updateCanvasNodeFrame(
                    {
                        ...createAudioNode({ id: childId, position, title: translate("canvas.clip", { value0: node.title || translate("canvas.audio") }) }),
                        content: {
                            ...node.content,
                            source: clipped.url,
                            storageKey: clipped.storageKey,
                            mimeType: clipped.mimeType || clippedLocal.mimeType,
                            bytes: clipped.bytes || clippedLocal.blob.size,
                            durationMilliseconds: actualDurationMs,
                            waveformPeaks,
                            objectStorage: clipped.objectStorage,
                            trimStartMilliseconds: undefined,
                            trimEndMilliseconds: undefined,
                        },
                    },
                    { position, width: node.frame.width, height: node.frame.height },
                );
                setNodes((previous) => [...previous, child]);
                setConnections((previous) => [...previous, createRightToLeftConnection(node.id, childId)]);
                setSelectedNodeIds(new Set([childId]));
                setSelectedConnectionId(null);
                setAudioTrimNodeId(null);
                requestFocusNodes([childId]);
                message.success(translate("canvas.audioTrimmed"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.audioTrimFailed"));
            } finally {
                setAudioTrimmingNodeId((current) => (current === node.id ? null : current));
            }
        },
        [message, requestFocusNodes, translate],
    );

    /** 将视频按选定起止时间裁剪并在服务端生成新视频节点，原视频保持不变。 */
    const trimVideoNode = useCallback(
        async (node: CanvasDomainNode, startMs: number, endMs: number) => {
            if (!isVideoNode(node) || !node.content.source) return;
            const storageKey = node.content.storageKey?.trim();
            if (!storageKey) {
                message.error(translate("canvas.videoTrimRequiresUploadedMedia"));
                return;
            }
            const roundedStartMs = Math.max(0, Math.round(startMs));
            const roundedEndMs = Math.round(endMs);
            if (roundedEndMs - roundedStartMs < 100) {
                message.error(translate("canvas.videoClipMustBeAtLeast01Seconds"));
                return;
            }
            setVideoTrimmingNodeId(node.id);
            try {
                const sourceBlob = await downloadServerMedia(storageKey);
                if (!sourceBlob || sourceBlob.size === 0) {
                    throw new Error(translate("canvas.videoTrimRequiresUploadedMedia"));
                }
                const clippedLocal = await clipVideoBlobInBrowser(sourceBlob, roundedStartMs, roundedEndMs);
                const cover = await captureVideoFirstFrameJpeg(clippedLocal.blob);
                let coverStorageKey: string | undefined;
                if (cover) {
                    const uploadedCover = await uploadServerMedia(
                        cover.blob,
                        { kind: "image", mimeType: "image/jpeg", width: cover.width, height: cover.height },
                        `video-clip-cover-${Date.now()}.jpg`,
                    ).catch(() => null);
                    coverStorageKey = uploadedCover?.storageKey;
                }
                const clipped = await uploadServerMedia(
                    clippedLocal.blob,
                    {
                        kind: "video",
                        mimeType: "video/mp4",
                        width: clippedLocal.width,
                        height: clippedLocal.height,
                        durationMs: clippedLocal.durationMs,
                        ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
                    },
                    `video-clip-${roundedStartMs}-${roundedEndMs}.mp4`,
                );
                const uploaded: UploadedFile = {
                    url: clipped.url,
                    sourceUrl: clipped.sourceUrl,
                    storageKey: clipped.storageKey,
                    bytes: clipped.bytes || clippedLocal.blob.size,
                    mimeType: clipped.mimeType || "video/mp4",
                    width: clipped.width ?? clippedLocal.width ?? node.frame.naturalWidth,
                    height: clipped.height ?? clippedLocal.height ?? node.frame.naturalHeight,
                    durationMs: clipped.durationMs ?? clippedLocal.durationMs,
                    objectStorage: clipped.objectStorage,
                };
                const size = fitNodeSize(
                    uploaded.width || node.frame.naturalWidth || 1280,
                    uploaded.height || node.frame.naturalHeight || 720,
                    VIDEO_NODE_MAX_WIDTH,
                    VIDEO_NODE_MAX_HEIGHT,
                );
                const position = findNonOverlappingCanvasNodePosition(
                    nodesRef.current,
                    { x: node.frame.position.x + node.frame.width + CONNECTED_NODE_GAP, y: node.frame.position.y },
                    size.width,
                    size.height,
                );
                const childId = nanoid();
                const child = updateCanvasNodeFrame(
                    {
                        ...createCanvasNode("video", position, { ...videoAttributes(uploaded), prompt: node.generation.prompt }),
                        id: childId,
                        title: translate("canvas.clip", { value0: node.title || translate("canvas.video") }),
                    },
                    { position, ...size },
                );
                setNodes((previous) => [...previous, child]);
                setConnections((previous) => [...previous, createRightToLeftConnection(node.id, childId)]);
                setSelectedNodeIds(new Set([childId]));
                setSelectedConnectionId(null);
                setVideoTrimNodeId(null);
                requestFocusNodes([childId]);
                message.success(translate("canvas.videoTrimmed"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.videoTrimFailed"));
            } finally {
                setVideoTrimmingNodeId((current) => (current === node.id ? null : current));
            }
        },
        [message, requestFocusNodes, translate],
    );

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode("text", getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || translate("canvas.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            requestFocusNodes([node.id]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, requestFocusNodes],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;
        const clipboardContent = await readCanvasSystemClipboard(navigator.clipboard);
        if (clipboardContent.kind === "image") {
            void createImageFileNode(clipboardContent.file, getCanvasCenter());
            message.success(translate("canvas.imagePastedFromClipboard"));
            return;
        }
        if (createTextNodeFromClipboard(clipboardContent.text)) message.success(translate("canvas.textPastedFromClipboard"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message]);

    const keyboardHandlers = useMemo(
        () => ({
            undo: undoCanvas,
            redo: redoCanvas,
            selectAll: () => {
                setSelectedNodeIds(new Set(nodesRef.current.map(({ id }) => id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
            },
            copy: copySelectedNodes,
            arrange: () => arrangeCanvas(),
            paste: () => {
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
            },
            delete: () => {
                const selectedLabel = selectedBackgroundLabelRef.current;
                if (selectedLabel?.editing) return;
                if (selectedLabel) {
                    setNodes((prev) => prev.map((node) => (node.id === selectedLabel.boardId && isBackgroundNode(node) ? updateBackgroundBoardLabels(node, (node.labels ?? []).filter((label) => label.id !== selectedLabel.labelId)) : node)));
                    setSelectedBackgroundLabel(null);
                    return;
                }
                if (selectedNodeIdsRef.current.size) confirmDeleteNodes(new Set(selectedNodeIdsRef.current));
                else if (selectedConnectionId) confirmDeleteConnection(selectedConnectionId);
            },
            cancel: () => {
                setSelectedBackgroundLabel(null);
                setGroupConnectDrag(null);
                deselectCanvas();
                setConnecting(null);
                setEditingNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setPendingConnectionCreate(null);
            },
        }),
        [arrangeCanvas, copySelectedNodes, confirmDeleteConnection, confirmDeleteNodes, deselectCanvas, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas, translate.locale],
    );
    useCanvasKeyboardShortcuts(keyboardHandlers);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: CanvasPoint) => {
        setNodes((prev) => {
            const resized = prev.map((node) => {
                if (node.id !== nodeId) return node;
                if (isBackgroundNode(node)) return updateBackgroundBoardFrame(node, { width, height, position: position ?? node.frame.position });
                return updateCanvasNodeFrame(node, { width, height, position: position ?? node.frame.position });
            });
            return resized.some((node) => node.id === nodeId && isBackgroundNode(node)) ? expandBackgroundBoardsToMembers(resized) : resized;
        });
    }, []);

    useEffect(
        () => () => {
            if (backgroundDragFrameRef.current !== null) {
                cancelAnimationFrame(backgroundDragFrameRef.current);
                backgroundDragFrameRef.current = null;
            }
            if (backgroundDragReleaseFrameRef.current !== null) {
                cancelAnimationFrame(backgroundDragReleaseFrameRef.current);
                backgroundDragReleaseFrameRef.current = null;
            }
            backgroundDragPendingPositionRef.current = null;
            backgroundDragRef.current = null;
        },
        [projectId],
    );

    const handleBackgroundNodeDragStart = useCallback(() => {
        if (backgroundDragFrameRef.current !== null) {
            cancelAnimationFrame(backgroundDragFrameRef.current);
            backgroundDragFrameRef.current = null;
        }
        if (backgroundDragReleaseFrameRef.current !== null) {
            cancelAnimationFrame(backgroundDragReleaseFrameRef.current);
            backgroundDragReleaseFrameRef.current = null;
        }
        backgroundDragPendingPositionRef.current = null;
        backgroundDragRef.current = null;
        flowHandleRef.current?.setLinkedMovingNodes(null);
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
        useCanvasUiStore.getState().setToolbarNodeId(null);
    }, []);

    const handleBackgroundNodeDrag = useCallback((_event: MouseEvent | TouchEvent, node: { id: string; position: { x: number; y: number } }, draggedNodes: Array<{ id: string }>) => {
        const board = nodesRef.current.find((item): item is CanvasBackgroundNode => item.id === node.id && isBackgroundNode(item));
        if (!board) return;
        const existingDrag = backgroundDragRef.current;
        const draggedNodeIds = new Set(draggedNodes.map((item) => item.id));
        const dragState =
            existingDrag && existingDrag.boardId === board.id
                ? existingDrag
                : {
                      boardId: board.id,
                      originX: board.frame.position.x,
                      originY: board.frame.position.y,
                      memberOrigins: board.memberNodeIds.flatMap((memberId) => {
                          if (draggedNodeIds.has(memberId)) return [];
                          const member = nodesRef.current.find((item) => item.id === memberId);
                          return member ? [{ id: member.id, x: member.frame.position.x, y: member.frame.position.y }] : [];
                      }),
                  };
        backgroundDragRef.current = dragState;
        if (dragState.memberOrigins.length > 0) {
            flowHandleRef.current?.setLinkedMovingNodes(new Set(dragState.memberOrigins.map((item) => item.id)));
        }
        backgroundDragPendingPositionRef.current = node.position;
        if (backgroundDragFrameRef.current !== null) return;
        backgroundDragFrameRef.current = requestAnimationFrame(() => {
            backgroundDragFrameRef.current = null;
            const position = backgroundDragPendingPositionRef.current;
            backgroundDragPendingPositionRef.current = null;
            const currentDrag = backgroundDragRef.current;
            if (!position || !currentDrag || currentDrag.memberOrigins.length === 0) return;
            const offsetX = position.x - currentDrag.originX;
            const offsetY = position.y - currentDrag.originY;
            const memberPositions = new Map<string, { x: number; y: number }>();
            for (const origin of currentDrag.memberOrigins) {
                memberPositions.set(origin.id, { x: origin.x + offsetX, y: origin.y + offsetY });
            }
            flowHandleRef.current?.moveNodes(memberPositions);
        });
    }, []);

    const handleBackgroundNodeDragStop = useCallback((_event: MouseEvent | TouchEvent, node: { id: string; position: { x: number; y: number } }) => {
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        if (backgroundDragFrameRef.current !== null) {
            cancelAnimationFrame(backgroundDragFrameRef.current);
            backgroundDragFrameRef.current = null;
        }
        backgroundDragPendingPositionRef.current = null;
        const dragState = backgroundDragRef.current;
        if (dragState && dragState.boardId === node.id && dragState.memberOrigins.length > 0) {
            const offsetX = node.position.x - dragState.originX;
            const offsetY = node.position.y - dragState.originY;
            const finalMemberPositions = new Map<string, { x: number; y: number }>();
            for (const origin of dragState.memberOrigins) {
                finalMemberPositions.set(origin.id, { x: origin.x + offsetX, y: origin.y + offsetY });
            }
            // 松手时立即把成员节点落位到最终坐标，避免尾帧 rAF 被丢弃或拖回原位时出现漂移。
            flowHandleRef.current?.moveNodes(finalMemberPositions);
        }
        backgroundDragRef.current = null;
        if (backgroundDragReleaseFrameRef.current !== null) {
            cancelAnimationFrame(backgroundDragReleaseFrameRef.current);
        }
        // 延迟两帧解除保护，确保 rf-adapter 的 rAF 已提交最终坐标并完成同步。
        backgroundDragReleaseFrameRef.current = requestAnimationFrame(() => {
            backgroundDragReleaseFrameRef.current = requestAnimationFrame(() => {
                backgroundDragReleaseFrameRef.current = null;
                flowHandleRef.current?.setLinkedMovingNodes(null);
            });
        });
    }, []);

    const handleSelectionDragStart = useCallback(() => {
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
        useCanvasUiStore.getState().setToolbarNodeId(null);
    }, []);

    const handleSelectionDragStop = useCallback(() => {
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
    }, []);

    const handleBackgroundTitleChange = useCallback((node: CanvasBackgroundNode, title: string) => {
        setNodes((prev) => prev.map((item) => (item.id === node.id && isBackgroundNode(item) ? { ...item, title } : item)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? updateCanvasNodeTitle(node, title) : node)));
    }, []);

    const handleUpdateAssetCard = useCallback((nodeId: string, patch: Partial<CanvasAssetCardData>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isAssetCardNode(node) ? updateAssetCardNodeData(node, patch) : node)));
    }, []);

    const handleUpdateScriptNode = useCallback((nodeId: string, patch: Partial<CanvasScriptContent>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isScriptNode(node) ? updateScriptNodeContent(node, patch) : node)));
    }, []);

    const handleUploadScriptRequest = useCallback((position: CanvasPoint) => {
        scriptUploadPositionRef.current = position;
        const input = scriptInputRef.current;
        if (!input) return;
        input.value = "";
        input.click();
    }, []);

    const handleScriptInputChange = useCallback(async (event: ReactChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const ext = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() || "" : "";
        if (!["doc", "docx", "txt", "md"].includes(ext)) {
            message.warning(translate("canvas.scriptUnsupportedFormat"));
            return;
        }
        const position = scriptUploadPositionRef.current || { x: -viewportRef.current.x / viewportRef.current.k + 120, y: -viewportRef.current.y / viewportRef.current.k + 120 };
        const loadingKey = `script-upload-${Date.now()}`;
        message.loading({ key: loadingKey, content: translate("canvas.parsingScript"), duration: 0 });
        try {
            const parsed = await parseCanvasScriptFile(file);
            const nodeId = `script-${nanoid()}`;
            const scriptNode = createScriptNode({
                id: nodeId,
                title: parsed.title || file.name.replace(/\.[^.]+$/, ""),
                position,
                content: {
                    createdDate: parsed.createdDate,
                    fileName: parsed.fileName,
                    sourceFormat: parsed.sourceFormat,
                    markdown: parsed.markdown,
                    sections: parsed.sections,
                    episodes: parsed.episodes,
                    assets: parsed.assets,
                    activeSectionId: parsed.sections[0]?.id,
                },
            });
            setNodes((prev) => {
                const safePosition = findNonOverlappingCanvasNodePosition(prev, position, scriptNode.frame.width, scriptNode.frame.height);
                return [...prev, updateCanvasNodeFrame(scriptNode, { position: safePosition })];
            });
            setSelectedNodeIds(new Set([nodeId]));
            message.success({ key: loadingKey, content: translate("canvas.scriptUploadSuccess", { value0: scriptNode.title }) });
        } catch (error) {
            message.error({ key: loadingKey, content: error instanceof Error ? error.message : translate("canvas.scriptParseFailed") });
        }
    }, [message, translate]);

    const downloadScriptNode = useCallback((node: CanvasScriptNode) => {
        saveAs(new Blob([node.content.markdown || ""], { type: "text/markdown;charset=utf-8" }), `${(node.title || "script").replace(/[\\/:*?"<>|]/g, "_")}.md`);
    }, []);

    const handleBackgroundColorChange = useCallback((node: CanvasBackgroundNode, color: string) => {
        setNodes((prev) => prev.map((item) => (item.id === node.id && isBackgroundNode(item) ? { ...item, backgroundColor: color } : item)));
    }, []);

    const handleBackgroundLabelsChange = useCallback((nodeId: string, labels: CanvasBackgroundLabel[]) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isBackgroundNode(node) ? updateBackgroundBoardLabels(node, labels) : node)));
    }, []);

    const addBackgroundLabel = useCallback((nodeId: string, clientX: number, clientY: number) => {
        const board = nodesRef.current.find((node): node is CanvasBackgroundNode => node.id === nodeId && isBackgroundNode(node));
        if (!board) return;
        const world = screenToCanvas(clientX, clientY);
        const label = createBackgroundLabel({
            id: nanoid(),
            text: translate("canvas.backgroundDescription"),
            x: world.x - board.frame.position.x,
            y: world.y - board.frame.position.y,
        }, board.frame.width, board.frame.height);
        setNodes((prev) => prev.map((node) => (node.id === board.id && isBackgroundNode(node) ? updateBackgroundBoardLabels(node, [...(node.labels ?? []), label]) : node)));
        setSelectedBackgroundLabel({ boardId: board.id, labelId: label.id, editing: true });
        setSelectedNodeIds(new Set([board.id]));
        setSelectedConnectionId(null);
    }, [screenToCanvas, translate]);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.frame.freeResize;
                if (freeResize || !isImageNode(node)) return updateCanvasNodeFrame(node, { freeResize });
                const ratio = (node.frame.naturalWidth || node.frame.width) / (node.frame.naturalHeight || node.frame.height || 1);
                const height = node.frame.width / ratio;
                return updateCanvasNodeFrame(node, { height, position: { x: node.frame.position.x, y: node.frame.position.y + node.frame.height / 2 - height / 2 }, freeResize });
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { content }) : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        if (batchTransitionIdsRef.current.has(nodeId)) return;
        const target = nodesRef.current.find((node) => node.id === nodeId);
        if (!target || !isImageNode(target)) return;
        const isExpanded = target.grouping.expanded;
        const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const setTransitionIds = isExpanded ? setCollapsingBatchIds : setOpeningBatchIds;
        if (!prefersReducedMotion) {
            const transitionDuration = isExpanded ? 260 : 300;
            batchTransitionIdsRef.current.add(nodeId);
            setTransitionIds((current) => new Set(current).add(nodeId));
            window.setTimeout(() => {
                batchTransitionIdsRef.current.delete(nodeId);
                setTransitionIds((current) => {
                    const remaining = new Set(current);
                    remaining.delete(nodeId);
                    return remaining;
                });
            }, transitionDuration);
        }
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                return isImageNode(node) ? applyCanvasNodeAttributes(node, { imageBatchExpanded: !node.grouping.expanded }) : node;
            }),
        );
        if (isExpanded) {
            const childIds = new Set(target.grouping.childIds);
            setSelectedNodeIds((current) => new Set([...current].filter((selectedId) => !childIds.has(selectedId))));
        }
    }, []);

    const setBatchPrimary = useCallback((child: CanvasDomainNode) => {
        if (!isImageNode(child)) return;
        const rootId = child.grouping.rootId;
        if (!rootId || !child.content.source) return;
        setNodes((prev) =>
            prev.map((node) =>
                node.id === rootId && isImageNode(node)
                    ? updateCanvasNodeFrame(
                          applyCanvasNodeAttributes(node, {
                              content: child.content.source,
                              storageKey: child.content.storageKey,
                              mimeType: child.content.mimeType,
                              bytes: child.content.bytes,
                              objectStorage: child.content.objectStorage,
                              primaryImageId: child.id,
                              naturalWidth: child.frame.naturalWidth,
                              naturalHeight: child.frame.naturalHeight,
                              freeResize: child.frame.freeResize,
                          }),
                          { width: child.frame.width, height: child.frame.height },
                      )
                    : node,
            ),
        );
    }, []);

    const openTextEditor = useCallback((node: CanvasDomainNode) => {
        if (!isTextNode(node)) return;
        setSelectedNodeIds(new Set([node.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(node.id);
        setEditingNodeId(node.id);
        setEditRequestNonce((value) => value + 1);
    }, []);

    /** 提示面板只写生成提示词；文本节点正文由节点自身编辑，不在此写回。 */
    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { prompt }) : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: CanvasNodeAttributes) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const nextPatch = node && isImageNode(node) && patch.settingGraph?.aspectRatio ? { ...patch, size: patch.settingGraph.aspectRatio } : patch;
        // 专用捕捉节点的原视频时长和输出数量不应成为普通视频的默认设置。
        if (node && !(isVideoNode(node) && node.generation.videoGenerationMode === "deep-motion-capture")) {
            saveCanvasLastUsedGenerationSettings(node.kind, nextPatch);
        }
        setNodes((prev) => prev.map((current) => current.id === nodeId ? applyCanvasNodeConfig(current, nextPatch, nextPatch.videoGenerationMode ? effectiveConfig.size : undefined) : current));
    }, [effectiveConfig.size]);

    const resolveStoryboardRequest = useCallback(
        (node: CanvasStoryboardNode, selectedModel?: string) => {
            const source = findStoryboardScriptSource(node.id, nodesRef.current, connectionsRef.current);
            if (!source.ok) {
                message.error(source.error);
                return null;
            }
            const instruction = node.content.instruction.trim();
            if (!instruction) {
                message.error(translate("canvas.enterShotDescriptionFirst"));
                return null;
            }
            const visualStyle = (node.content.visualStyle || "").trim();
            if (!visualStyle) {
                message.error(translate("canvas.enterVisualStyleFirst"));
                return null;
            }
            const modelValue = selectedModel === undefined ? node.content.model || effectiveConfig.textModel : selectedModel;
            const model = normalizeModelOptionValue(modelValue, effectiveConfig.channels);
            if (!model || !effectiveConfig.textModels.includes(model) || !isAiConfigReady(effectiveConfig, model)) {
                message.warning(translate("settings.contactAdministratorForModel"));
                return null;
            }
            return {
                scriptContent: source.scriptContent,
                instruction,
                visualStyle,
                model,
                modelCost: readStoryboardModelCost(effectiveConfig.modelCosts, model),
            };
        },
        [effectiveConfig, isAiConfigReady, message],
    );

    const handleStoryboardInstructionChange = useCallback((nodeId: string, instruction: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { content: instruction }) : node)));
    }, []);

    const handleStoryboardVisualStyleChange = useCallback((nodeId: string, visualStyle: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isStoryboardNode(node) ? updateStoryboardNodeContent(node, { visualStyle }) : node)));
    }, []);

    const handleStoryboardModelChange = useCallback(
        (nodeId: string, model: string) => {
            const normalizedModel = normalizeModelOptionValue(model, effectiveConfig.channels);
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { model: normalizedModel || model }) : node)));
        },
        [effectiveConfig.channels],
    );

    const handleStoryboardDataChange = useCallback((nodeId: string, updater: (storyboard: CanvasStoryboardNode["storyboard"]) => CanvasStoryboardNode["storyboard"]) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isStoryboardNode(node) ? updateStoryboardNodeData(node, updater(node.storyboard)) : node)));
    }, []);

    /** 更新导演台工程，所有编辑均通过画布节点保存调度持久化。 */
    const handleDirectorDeskProjectChange = useCallback((nodeId: string, updater: (project: CanvasDirectorDeskProject) => CanvasDirectorDeskProject) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId || !isDirectorDeskNode(node)) return node;
                const nextProject = updater(node.director.project);
                if (nextProject === node.director.project) return node;
                return updateDirectorDeskData(node, { ...node.director, project: nextProject });
            }),
        );
    }, []);

    /** 更新导演台节点的导出设置并触发画布保存。 */
    const handleDirectorDeskSettingsChange = useCallback((nodeId: string, updater: (node: CanvasDirectorDeskNode) => CanvasDirectorDeskNode) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && isDirectorDeskNode(node) ? updater(node) : node)));
    }, []);

    /** 将导演台 PNG 导出结果回填为普通图片节点并建立来源连线。 */
    const handleDirectorDeskImageExported = useCallback((sourceNodeId: string, image: UploadedImage, source: CanvasDirectorDeskExportSource) => {
        const sourceNode = nodesRef.current.find((node) => node.id === sourceNodeId);
        if (!sourceNode || !isDirectorDeskNode(sourceNode)) return;
        if (nodesRef.current.some((node) => isImageNode(node) && node.content.storageKey === image.storageKey && node.content.directorDeskSource?.sourceDirectorNodeId === sourceNodeId)) return;
        const id = `image-${nanoid()}`;
        const size = fitNodeSize(image.width || 1280, image.height || 720, IMAGE_GENERATION_NODE_WIDTH, IMAGE_GENERATION_NODE_HEIGHT);
        const position = { x: sourceNode.frame.position.x + sourceNode.frame.width + CONNECTED_NODE_GAP, y: sourceNode.frame.position.y };
        const node = updateCanvasNodeFrame(applyCanvasNodeAttributes({ ...createCanvasNode("image", position, imageAttributes(image)), id, title: translate("canvas.referenceImage_7e22df", { value0: sourceNode.title || translate("canvas.3DDirectorDesk_7e75db") }) }, { directorDeskSource: source }), { position, ...size });
        setNodes((current) => (current.some((item) => isImageNode(item) && item.content.storageKey === image.storageKey && item.content.directorDeskSource?.sourceDirectorNodeId === sourceNodeId) ? current : [...current, node]));
        setConnections((current) => (current.some((connection) => connection.source.nodeId === sourceNodeId && connection.target.nodeId === id) ? current : [...current, createRightToLeftConnection(sourceNodeId, id)]));
        requestFocusNodes([id]);
    }, [requestFocusNodes]);

    /** 将导演台视频导出结果回填为普通视频节点并建立来源连线。 */
    const handleDirectorDeskVideoExported = useCallback((sourceNodeId: string, video: UploadedFile, source: CanvasDirectorDeskExportSource) => {
        const sourceNode = nodesRef.current.find((node) => node.id === sourceNodeId);
        if (!sourceNode || !isDirectorDeskNode(sourceNode) || !video.storageKey || !video.url) return;
        if (nodesRef.current.some((node) => isVideoNode(node) && node.content.storageKey === video.storageKey)) return;
        const id = "video-director-" + nanoid();
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const position = { x: sourceNode.frame.position.x + sourceNode.frame.width + CONNECTED_NODE_GAP, y: sourceNode.frame.position.y + sourceNode.frame.height + 32 };
        const node = updateCanvasNodeFrame(applyCanvasNodeAttributes({ ...createCanvasNode("video", position, videoAttributes(video)), id, title: translate("canvas.referenceVideo", { value0: sourceNode.title || translate("canvas.3DDirectorDesk_7e75db") }) }, { directorDeskSource: source }), { position, ...size });
        setNodes((current) => (current.some((item) => isVideoNode(item) && item.content.storageKey === video.storageKey) ? current : [...current, node]));
        setConnections((current) => (current.some((connection) => connection.source.nodeId === sourceNodeId && connection.target.nodeId === id) ? current : [...current, createRightToLeftConnection(sourceNodeId, id)]));
        requestFocusNodes([id]);
    }, [requestFocusNodes]);

    const updateStoryboardAssetGeneration = useCallback((nodeId: string, updater: (state: CanvasStoryboardAssetGenerationState) => CanvasStoryboardAssetGenerationState) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId || !isStoryboardNode(node) || !node.storyboard.assetGeneration) return node;
                return updateStoryboardNodeData(node, { assetGeneration: updater(node.storyboard.assetGeneration) });
            }),
        );
    }, []);

    const handleGenerateStoryboardAssets = useCallback(
        async (nodeId: string, assetIds: string[], settings: CanvasStoryboardAssetGenerationSettings) => {
            const currentNode = nodesRef.current.find((item): item is CanvasStoryboardNode => item.id === nodeId && isStoryboardNode(item));
            if (!currentNode || currentNode.execution.phase === "running") return;
            const visualStyle = (currentNode.content.visualStyle || "").trim();
            if (!visualStyle) {
                message.error(translate("canvas.enterVisualStyleInTheStoryboardFirst"));
                return;
            }
            const selectedIds = Array.from(new Set(assetIds));
            const selectedAssets = currentNode.storyboard.assets.filter((asset) => selectedIds.includes(asset.id));
            if (!selectedAssets.length) {
                message.error(translate("canvas.selectAtLeastOneAsset"));
                return;
            }
            if (selectedAssets.length !== selectedIds.length) {
                message.error(translate("canvas.assetsChangedSelectAgain"));
                return;
            }
            const normalizedModel = normalizeModelOptionValue(settings.model, effectiveConfig.channels);
            if (!normalizedModel || !effectiveConfig.imageModels.includes(normalizedModel) || !isAiConfigReady(effectiveConfig, normalizedModel)) {
                message.warning(translate("settings.contactAdministratorForModel"));
                return;
            }
            const unnamedAsset = selectedAssets.find((asset) => !asset.name.trim());
            if (unnamedAsset) {
                message.error(translate("canvas.nameSelectedAssetsBeforeGeneratingImages"));
                return;
            }
            const normalizedSettings: CanvasStoryboardAssetGenerationSettings = { ...settings, model: normalizedModel };
            const totalCredits = readStoryboardAssetImageCost(effectiveConfig.modelCosts, normalizedModel, selectedAssets.length, normalizedSettings.imageResolution);
            const creditBalance = modelCreditBalance(normalizedModel);
            if (creditBalance !== null && creditBalance !== undefined && creditAmount(totalCredits).greaterThan(creditBalance)) {
                showInsufficientCredits(translate("canvas.insufficientCreditsAssetsNeedAvailable", { value0: selectedAssets.length, value1: totalCredits, value2: creditBalance }));
                return;
            }

            const startedAt = new Date().toISOString();
            const initialState = createStoryboardAssetGenerationState(selectedIds, normalizedSettings, startedAt);
            setNodes((prev) =>
                prev.map((node) =>
                    node.id === nodeId && isStoryboardNode(node)
                        ? updateCanvasNodeExecution(updateStoryboardNodeData(node, { assetGeneration: initialState }), { phase: "running", taskId: "", progress: 0, errorMessage: "", startedAt, completedAt: undefined })
                        : node,
                ),
            );

            const runAssetTask = async (asset: (typeof selectedAssets)[number]) => {
                try {
                    updateStoryboardAssetGeneration(nodeId, (state) => ({ ...state, statuses: { ...state.statuses, [asset.id]: "running" } }));
                    const task = await createStoryboardAssetImageTask(nodeId, asset, normalizedSettings, visualStyle);
                    updateStoryboardAssetGeneration(nodeId, (state) => ({ ...state, taskIds: { ...state.taskIds, [asset.id]: task.id }, statuses: { ...state.statuses, [asset.id]: "running" } }));
                    const completed = await waitAiTask(task.id, {
                        signal: new AbortController().signal,
                        onProgress: (snapshot) => {
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === nodeId && isStoryboardNode(node) ? updateCanvasNodeExecution(node, { progress: Math.max(node.execution.progress || 0, Math.round((snapshot.progress || 0) / selectedAssets.length)) }) : node,
                                ),
                            );
                        },
                    });
                    const image = readStoryboardAssetImage(completed);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isStoryboardNode(node) && node.storyboard.assetGeneration
                                ? updateStoryboardNodeData(node, {
                                      assets: node.storyboard.assets.map((item) => (item.id === asset.id ? { ...item, image } : item)),
                                      assetGeneration: {
                                          ...node.storyboard.assetGeneration,
                                          statuses: { ...node.storyboard.assetGeneration.statuses, [asset.id]: "succeeded" },
                                          progress: readStoryboardAssetGenerationProgress({ ...node.storyboard.assetGeneration, statuses: { ...node.storyboard.assetGeneration.statuses, [asset.id]: "succeeded" } }),
                                          errors: Object.fromEntries(Object.entries(node.storyboard.assetGeneration.errors).filter(([id]) => id !== asset.id)),
                                      },
                                  })
                                : node,
                        ),
                    );
                    return true;
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : translate("canvas.assetImageGenerationFailed");
                    updateStoryboardAssetGeneration(nodeId, (state) => {
                        const statuses = { ...state.statuses, [asset.id]: "failed" as const };
                        return { ...state, statuses, progress: readStoryboardAssetGenerationProgress({ ...state, statuses }), errors: { ...state.errors, [asset.id]: errorMessage } };
                    });
                    return false;
                }
            };

            const results = await Promise.all(selectedAssets.map((asset) => runAssetTask(asset)));
            const completedAt = new Date().toISOString();
            setNodes((prev) =>
                prev.map((node) => {
                    if (node.id !== nodeId || !isStoryboardNode(node) || !node.storyboard.assetGeneration) return node;
                    const state = node.storyboard.assetGeneration;
                    const hasFailed = state.selectedAssetIds.some((id) => state.statuses[id] === "failed");
                    const finishedState: CanvasStoryboardAssetGenerationState = {
                        ...state,
                        phase: hasFailed ? "failed" : "succeeded",
                        progress: 100,
                        completedAt,
                        errorMessage: hasFailed ? translate("canvas.someAssetImagesFailedSuccessful", { value0: results.filter(Boolean).length, value1: results.length }) : "",
                    };
                    return updateCanvasNodeExecution(updateStoryboardNodeData(node, { assetGeneration: finishedState }), {
                        phase: hasFailed ? "failed" : "succeeded",
                        progress: 100,
                        errorMessage: finishedState.errorMessage,
                        completedAt,
                    });
                }),
            );
            if (results.every(Boolean)) message.success(translate("canvas.generatedAssetImages", { value0: results.length }));
            else message.warning(translate("canvas.assetImagesCompleteSuccessfulFailedTasksRefunded", { value0: results.filter(Boolean).length, value1: results.length }));
        },
        [creditBalance, effectiveConfig, isAiConfigReady, message, updateStoryboardAssetGeneration],
    );

    const handleGenerateStoryboardVideos = useCallback(
        async (nodeId: string, shotIds: string[], selectedModel: string, selectedSettings: StoryboardVideoGenerationSettings) => {
            if (generatingStoryboardVideoNodeId) return;
            const currentNode = nodesRef.current.find((item): item is CanvasStoryboardNode => item.id === nodeId && isStoryboardNode(item));
            if (!currentNode || currentNode.execution.phase === "running") {
                message.error(translate("canvas.storyboardIsProcessingGenerateVideoLater"));
                return;
            }
            const selectedShotIds = Array.from(new Set(shotIds));
            if (!selectedShotIds.length || selectedShotIds.length !== shotIds.length) {
                message.error(translate("canvas.selectAtLeastOneValidShot"));
                return;
            }
            const selectedShotIdSet = new Set(selectedShotIds);
            const selectedShots = currentNode.storyboard.shots.filter((shot) => selectedShotIdSet.has(shot.id));
            if (selectedShots.length !== selectedShotIds.length) {
                message.error(translate("canvas.shotsChangedSelectAgain"));
                return;
            }
            const normalizedModel = normalizeModelOptionValue(selectedModel, effectiveConfig.channels);
            const generationConfig = {
                ...buildGenerationConfig(effectiveConfig, undefined, "video"),
                ...selectedSettings,
                model: normalizedModel,
                videoModel: normalizedModel,
                count: "1",
                canvasVideoCount: "1",
            };
            if (!normalizedModel || !effectiveConfig.videoModels.includes(normalizedModel) || !isAiConfigReady(generationConfig, normalizedModel)) {
                message.warning(translate("settings.contactAdministratorForModel"));
                return;
            }
            const storyboardReferenceVideos = readStoryboardVideoReferences(nodeId, nodesRef.current, connectionsRef.current);
            const invalidShot = selectedShots.find((shot) => readStoryboardVideoShotIssue(shot, generationConfig) || readStoryboardVideoReferenceIssue(shot, currentNode.storyboard.assets, generationConfig, storyboardReferenceVideos));
            if (invalidShot) {
                const issue = readStoryboardVideoShotIssue(invalidShot, generationConfig) || readStoryboardVideoReferenceIssue(invalidShot, currentNode.storyboard.assets, generationConfig, storyboardReferenceVideos);
                message.error(translate("canvas.cannotGenerateShot", { value0: invalidShot.shotNumber, value1: issue }));
                return;
            }
            const videoQuote = readStoryboardVideoCost(effectiveConfig, normalizedModel, generationConfig, selectedShots, currentNode.storyboard.assets, storyboardReferenceVideos);
            if (!videoQuote.available) {
                message.error(videoQuote.reason);
                return;
            }
            const creditBalance = modelCreditBalance(normalizedModel);
            if (creditBalance !== null && creditBalance !== undefined && creditAmount(videoQuote.credits).greaterThan(creditBalance)) {
                showInsufficientCredits(translate("canvas.insufficientCreditsVideosNeedAvailable", { value0: selectedShots.length, value1: videoQuote.credits, value2: creditBalance }));
                return;
            }

            const referenceImagesByShotId = new Map(selectedShots.map((shot) => [shot.id, readStoryboardShotReferenceImages(shot, currentNode.storyboard.assets)]));
            const uniqueReferenceImages = [...new Map([...referenceImagesByShotId.values()].flat().map((image) => [image.id, image])).values()];
            const uploadedReferenceImages = await ensureVideoReferenceImagesObjectStorage(uniqueReferenceImages);
            if (!uploadedReferenceImages) return;
            const uploadedReferenceImageById = new Map(uploadedReferenceImages.map((image) => [image.id, image]));
            const preparedReferenceImagesByShotId = new Map([...referenceImagesByShotId].map(([shotId, references]) => [shotId, references.map((reference) => uploadedReferenceImageById.get(reference.id) || reference)]));
            const objectStorageByAssetId = new Map(uploadedReferenceImages.filter((image) => image.objectStorage?.url).map((image) => [image.id, image.objectStorage]));
            if (objectStorageByAssetId.size) {
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id !== nodeId || !isStoryboardNode(node)) return node;
                        return updateStoryboardNodeData(node, {
                            assets: node.storyboard.assets.map((asset) => {
                                const objectStorage = objectStorageByAssetId.get(asset.id);
                                return asset.image && objectStorage ? { ...asset, image: { ...asset.image, objectStorage } } : asset;
                            }),
                        });
                    }),
                );
            }

            const videoTemplate = generationNodeSize("video", generationConfig.size);
            const occupiedStoryboardVideoNodes = nodesRef.current;
            const placedStoryboardVideoNodes: CanvasDomainNode[] = [];
            const createdVideoNodes = selectedShots.map((shot, index) => {
                const references = preparedReferenceImagesByShotId.get(shot.id) || [];
                const videoGenerationMode = readStoryboardVideoGenerationMode(shot, currentNode.storyboard.assets, storyboardReferenceVideos);
                const column = index % 2;
                const row = Math.floor(index / 2);
                const id = `video-${nanoid()}`;
                const preferredPosition = {
                    x: currentNode.frame.position.x + currentNode.frame.width + CONNECTED_NODE_GAP + column * (videoTemplate.width + 54),
                    y: currentNode.frame.position.y + row * (videoTemplate.height + 54),
                };
                const node = updateCanvasNodeFrame(
                    {
                        ...createCanvasNode(
                            "video",
                            { x: 0, y: 0 },
                            {
                                prompt: shot.finalPrompt.trim(),
                                status: NODE_STATUS_LOADING,
                                model: normalizedModel,
                                size: generationConfig.size,
                                seconds: String(shot.durationSeconds),
                                vquality: generationConfig.vquality,
                                videoGenerationMode,
                                watermark: generationConfig.videoWatermark,
                                count: 1,
                                ...generationVideoReferenceAttributes({ referenceImages: references, referenceVideos: storyboardReferenceVideos }),
                                generationStyleIds: [],
                                generationStyleSnapshots: [],
                            },
                        ),
                        id,
                        title: translate("canvas.shotVideo", { value0: String(shot.shotNumber).padStart(2, "0") }),
                    },
                    {
                        position: {
                            ...findNonOverlappingCanvasNodePosition([...occupiedStoryboardVideoNodes, ...placedStoryboardVideoNodes], preferredPosition, videoTemplate.width, videoTemplate.height),
                        },
                        width: videoTemplate.width,
                        height: videoTemplate.height,
                    },
                );
                placedStoryboardVideoNodes.push(node);
                return { id, shot, node, videoGenerationMode };
            });
            setGeneratingStoryboardVideoNodeId(nodeId);
            setNodes((prev) => [...prev, ...createdVideoNodes.map((item) => item.node)]);
            setConnections((prev) => [...prev, ...createdVideoNodes.map((item) => createRightToLeftConnection(currentNode.id, item.id))]);
            requestFocusNodes(createdVideoNodes.map((item) => item.id));
            setSelectedNodeIds(new Set(createdVideoNodes.map((item) => item.id)));
            setSelectedConnectionId(null);

            try {
                const results = await Promise.all(
                    createdVideoNodes.map(async ({ id, shot, videoGenerationMode }) => {
                        try {
                            const references = preparedReferenceImagesByShotId.get(shot.id) || [];
                            const shotGenerationConfig = {
                                ...generationConfig,
                                videoGenerationMode,
                                videoSeconds: String(shot.durationSeconds),
                                count: "1",
                                canvasVideoCount: "1",
                            };
                            const generatedVideo = await requestVideoGeneration(shotGenerationConfig, shot.finalPrompt.trim(), references, storyboardReferenceVideos, "storyboard", {
                                onProgress: (progress) => {
                                    setNodes((prev) => prev.map((node) => (node.id === id ? updateCanvasNodeExecution(node, { progress }) : node)));
                                },
                                onTaskCreated: (taskId) => {
                                    setNodes((prev) => prev.map((node) => (node.id === id ? updateCanvasNodeExecution(node, { taskId }) : node)));
                                },
                            });
                            const video = await storeGeneratedVideo(generatedVideo);
                            const completedSize = fitNodeSize(video.width || videoTemplate.width, video.height || videoTemplate.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                            setNodes((prev) =>
                                prev.map((node) => {
                                    if (node.id !== id) return node;
                                    const center = { x: node.frame.position.x + node.frame.width / 2, y: node.frame.position.y + node.frame.height / 2 };
                                    return updateCanvasNodeFrame(
                                        applyCanvasNodeAttributes(node, {
                                            ...videoAttributes(video),
                                            prompt: shot.finalPrompt.trim(),
                                            model: normalizedModel,
                                            size: generationConfig.size,
                                            seconds: String(shot.durationSeconds),
                                            vquality: generationConfig.vquality,
                                            videoGenerationMode,
                                            watermark: generationConfig.videoWatermark,
                                            count: 1,
                                            ...generationVideoReferenceAttributes({ referenceImages: references, referenceVideos: storyboardReferenceVideos }),
                                            generationStyleIds: [],
                                            generationStyleSnapshots: [],
                                        }),
                                        { position: { x: center.x - completedSize.width / 2, y: center.y - completedSize.height / 2 }, ...completedSize },
                                    );
                                }),
                            );
                            return true;
                        } catch (error) {
                            const structuredError = readAiTaskError(error);
                            setNodes((prev) => prev.map((node) => (node.id === id ? updateCanvasNodeExecution(node, { phase: "failed", errorMessage: structuredError.message }) : node)));
                            return false;
                        }
                    }),
                );
                if (results.every(Boolean)) message.success(translate("canvas.createdStoryboardVideoTasks", { value0: results.length }));
                else message.warning(translate("canvas.storyboardVideosCompleteSuccessfulFailedTasksRefunded", { value0: results.filter(Boolean).length, value1: results.length }));
            } finally {
                setGeneratingStoryboardVideoNodeId(null);
            }
        },
        [creditBalance, effectiveConfig, ensureVideoReferenceImagesObjectStorage, generatingStoryboardVideoNodeId, isAiConfigReady, message, requestFocusNodes],
    );

    const handleGenerateStoryboard = useCallback(
        async (node: CanvasStoryboardNode) => {
            const currentNode = nodesRef.current.find((item): item is CanvasStoryboardNode => item.id === node.id && isStoryboardNode(item));
            if (!currentNode || currentNode.execution.phase === "running") return;
            const request = resolveStoryboardRequest(currentNode);
            if (!request) return;
            const textBilling = effectiveConfig.modelCosts?.find((item) => item.model === request.model)?.textBillingConfiguration;
            const creditBalance = modelCreditBalance(request.model);
            if (hasPositiveTextBillingRate(textBilling) && creditBalance !== null && creditBalance !== undefined && creditAmount(creditBalance).lte(0)) {
                showInsufficientCredits("积分不足，无法执行分镜生成");
                return;
            }

            const startedAt = new Date().toISOString();
            setNodes((prev) => prev.map((item) => (item.id === currentNode.id ? updateCanvasNodeExecution(item, { phase: "running", taskId: "", progress: 0, errorMessage: "", startedAt }) : item)));
            try {
                const result = await generateStoryboard({
                    scriptContent: request.scriptContent,
                    instruction: request.instruction,
                    visualStyle: request.visualStyle,
                    model: request.model,
                });
                const completedAt = new Date().toISOString();
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === currentNode.id && isStoryboardNode(item) ? updateCanvasNodeExecution(replaceStoryboardGenerationResult(item, result.shots, result.assets), { phase: "succeeded", progress: 100, errorMessage: "", completedAt }) : item,
                    ),
                );
                applyStoryboardCreditCharge(result.chargedCredits, setCreditBalance);
                setStoryboardWorkspaceNodeId(currentNode.id);
                message.success(translate("canvas.storyboardGeneratedCreditsUsed", { value0: result.chargedCredits }));
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : translate("canvas.storyboardGenerationFailed");
                setNodes((prev) => prev.map((item) => (item.id === currentNode.id ? updateCanvasNodeExecution(item, { phase: "failed", errorMessage, completedAt: new Date().toISOString() }) : item)));
                if (!isInsufficientCreditsError(error)) message.error(errorMessage);
            }
        },
        [creditBalance, message, resolveStoryboardRequest, setCreditBalance],
    );

    const handleComposeStoryboardPrompts = useCallback(
        async (nodeId: string, shotIds: string[], selectedModel: string) => {
            if (composingStoryboardNodeId || composingStoryboardShot) return;
            const currentNode = nodesRef.current.find((item): item is CanvasStoryboardNode => item.id === nodeId && isStoryboardNode(item));
            if (!currentNode || currentNode.execution.phase === "running") return;
            const selectedShotIds = new Set(shotIds);
            if (!selectedShotIds.size || selectedShotIds.size !== shotIds.length) {
                message.error(translate("canvas.selectAtLeastOneValidShot"));
                return;
            }
            const selectedShots = currentNode.storyboard.shots.filter((shot) => selectedShotIds.has(shot.id));
            if (selectedShots.length !== selectedShotIds.size) {
                message.error(translate("canvas.someSelectedShotsAreMissingOrDeleted"));
                return;
            }
            const request = resolveStoryboardRequest(currentNode, selectedModel);
            if (!request) return;
            const textBilling = effectiveConfig.modelCosts?.find((item) => item.model === request.model)?.textBillingConfiguration;
            const creditBalance = modelCreditBalance(request.model);
            const compositionAssets = collectStoryboardCompositionAssets(selectedShots, currentNode.storyboard.assets);
            const validationError = validateStoryboardComposition(selectedShots, compositionAssets);
            if (validationError) {
                message.error(validationError);
                return;
            }
            if (hasPositiveTextBillingRate(textBilling) && creditBalance !== null && creditBalance !== undefined && creditAmount(creditBalance).lte(0)) {
                showInsufficientCredits("积分不足，无法合成提示词");
                return;
            }

            const startedAt = new Date().toISOString();
            setComposingStoryboardNodeId(currentNode.id);
            setNodes((prev) => prev.map((item) => (item.id === currentNode.id ? updateCanvasNodeExecution(item, { phase: "running", taskId: "", progress: 0, errorMessage: "", startedAt }) : item)));
            try {
                const result = await composeStoryboardPrompts({
                    scriptContent: request.scriptContent,
                    instruction: request.instruction,
                    visualStyle: request.visualStyle,
                    model: request.model,
                    shots: selectedShots,
                    assets: compositionAssets.map(({ id, kind, name, description }) => ({ id, kind, name, description })),
                });
                const promptByShotId = new Map(result.prompts.map((prompt) => [prompt.shotId, prompt.finalPrompt]));
                const completedAt = new Date().toISOString();
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === currentNode.id && isStoryboardNode(item)
                            ? updateCanvasNodeExecution(
                                  updateStoryboardNodeData(item, {
                                      shots: item.storyboard.shots.map((shot) => ({ ...shot, finalPrompt: promptByShotId.get(shot.id) || shot.finalPrompt })),
                                  }),
                                  { phase: "succeeded", progress: 100, errorMessage: "", completedAt },
                              )
                            : item,
                    ),
                );
                applyStoryboardCreditCharge(result.chargedCredits, setCreditBalance);
                message.success(translate("canvas.finalPromptsGeneratedForShotsCreditsUsed", { value0: selectedShots.length, value1: result.chargedCredits }));
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : translate("canvas.failedToComposePrompt");
                setNodes((prev) => prev.map((item) => (item.id === currentNode.id ? updateCanvasNodeExecution(item, { phase: "failed", errorMessage, completedAt: new Date().toISOString() }) : item)));
                if (!isInsufficientCreditsError(error)) message.error(errorMessage);
            } finally {
                setComposingStoryboardNodeId((current) => (current === nodeId ? null : current));
            }
        },
        [composingStoryboardNodeId, composingStoryboardShot, creditBalance, message, resolveStoryboardRequest, setCreditBalance],
    );

    const handleComposeStoryboardShotPrompt = useCallback(
        async (nodeId: string, shotId: string) => {
            if (composingStoryboardNodeId || composingStoryboardShot) return;
            const currentNode = nodesRef.current.find((item): item is CanvasStoryboardNode => item.id === nodeId && isStoryboardNode(item));
            if (!currentNode || currentNode.execution.phase === "running") return;
            const shot = currentNode.storyboard.shots.find((item) => item.id === shotId);
            if (!shot) {
                message.error(translate("canvas.shotNotFoundOrDeleted"));
                return;
            }
            const request = resolveStoryboardRequest(currentNode);
            if (!request) return;
            const textBilling = effectiveConfig.modelCosts?.find((item) => item.model === request.model)?.textBillingConfiguration;
            const creditBalance = modelCreditBalance(request.model);
            const compositionAssets = collectStoryboardCompositionAssets([shot], currentNode.storyboard.assets);
            const validationError = validateStoryboardComposition([shot], compositionAssets);
            if (validationError) {
                message.error(validationError);
                return;
            }
            if (hasPositiveTextBillingRate(textBilling) && creditBalance !== null && creditBalance !== undefined && creditAmount(creditBalance).lte(0)) {
                showInsufficientCredits("积分不足，无法合成提示词");
                return;
            }

            setComposingStoryboardShot({ nodeId, shotId });
            try {
                const result = await composeStoryboardPrompts({
                    scriptContent: request.scriptContent,
                    instruction: request.instruction,
                    visualStyle: request.visualStyle,
                    model: request.model,
                    shots: [shot],
                    assets: compositionAssets.map(({ id, kind, name, description }) => ({ id, kind, name, description })),
                });
                const finalPrompt = result.prompts.find((item) => item.shotId === shotId)?.finalPrompt;
                if (!finalPrompt) throw new Error(translate("canvas.promptComposedWithoutAResultForThisShot"));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === nodeId && isStoryboardNode(item)
                            ? updateStoryboardNodeData(item, {
                                  shots: item.storyboard.shots.map((currentShot) => (currentShot.id === shotId ? { ...currentShot, finalPrompt } : currentShot)),
                              })
                            : item,
                    ),
                );
                applyStoryboardCreditCharge(result.chargedCredits, setCreditBalance);
                message.success(translate("canvas.finalPromptForShotGeneratedCreditsUsed", { value0: shot.shotNumber, value1: result.chargedCredits }));
            } catch (error) {
                if (!isInsufficientCreditsError(error)) message.error(error instanceof Error ? error.message : translate("canvas.failedToGenerateShotPrompt"));
            } finally {
                setComposingStoryboardShot((current) => (current?.nodeId === nodeId && current.shotId === shotId ? null : current));
            }
        },
        [composingStoryboardNodeId, composingStoryboardShot, creditBalance, message, resolveStoryboardRequest, setCreditBalance],
    );

    const downloadNodeImage = useCallback(
        (node: CanvasDomainNode) => {
            if (isAudioNode(node) && node.content.source) {
                const baseName = (node.title || translate("canvas.audio")).replace(/\.(mp3|wav|ogg|opus|pcm)$/i, "");
                if (isAudioNodeTrimmed(node.content)) {
                    const range = audioNodeTrimRange(node.content);
                    void (async () => {
                        const sourceBlob = await resolveMediaBlob({ storageKey: node.content.storageKey, url: node.content.source });
                        const clipped = await clipAudioBlobInBrowser(sourceBlob, range.startMs, range.endMs);
                        saveAs(clipped.blob, `${baseName}.wav`);
                    })().catch((error) => message.error(error instanceof Error ? error.message : translate("canvas.failedToDownloadAudio")));
                    return;
                }
                const mime = (node.content.mimeType || "").toLowerCase();
                const ext = mime.includes("wav")
                    ? "wav"
                    : mime.includes("ogg") || mime.includes("opus")
                        ? "ogg"
                        : mime.includes("pcm")
                            ? "pcm"
                            : "mp3";
                void downloadMedia({ storageKey: node.content.storageKey, url: node.content.source }, `${baseName}.${ext}`).catch((error) =>
                    message.error(error instanceof Error ? error.message : translate("canvas.failedToDownloadAudio")),
                );
                return;
            }
            if ((!isImageNode(node) && !isVideoNode(node)) || !node.content.source) return;
            const isVideo = isVideoNode(node);
            const extension = isVideo ? node.content.mimeType?.split("/")[1] || "mp4" : node.content.mimeType?.split("/")[1] || imageExtension(node.content.source);
            const fileName = createMediaDownloadFileName(isVideo ? "video" : "img", extension);
            if (node.content.storageKey) {
                const isTemporary = /^https?:\/\//i.test(node.content.source.trim()) && !node.content.objectStorage?.key && !node.content.objectStorage?.url;
                // 通过服务端现签附件下载链接，避免页面停留过久后使用过期的签名地址。
                void getServerMediaDownloadUrl(node.content.storageKey)
                    .then((access) => {
                        if (!access.url) throw new Error(translate(isTemporary ? "storage.temporaryLinkDownloadExpired" : isVideo ? "canvas.failedToLoadVideo" : "canvas.failedToLoadImage"));
                        saveAs(access.url, fileName);
                    })
                    .catch((error) => message.error(isTemporary ? translate("storage.temporaryLinkDownloadExpired") : error instanceof Error ? error.message : translate(isVideo ? "canvas.failedToLoadVideo" : "canvas.failedToLoadImage")));
                return;
            }
            saveAs(node.content.source, fileName);
        },
        [message, translate],
    );

    const uploadNodeObjectStorage = useCallback(
        async (node: CanvasDomainNode) => {
            if (!isImageNode(node) && !isVideoNode(node)) return;
            if (!node.content.source) {
                message.error(isImageNode(node) ? translate("canvas.noImageToUpload") : translate("canvas.noVideoToUpload"));
                return;
            }
            if (node.content.objectStorage?.url) {
                copyText(node.content.objectStorage.url, translate("canvas.cloudStorageURLCopied"));
                return;
            }
            const { beginNodeUpload, finishNodeUpload } = useCanvasUiStore.getState();
            if (!beginNodeUpload(node.id)) return;
            try {
                const objectStorageFile = await uploadNodeMediaToObjectStorage(node);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? applyCanvasNodeAttributes(item, { objectStorage: objectStorageFile }) : item)));
                message.success(translate("canvas.uploadedToCloudNodeURLSaved"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.failedToUploadToCloudStorage"));
            } finally {
                finishNodeUpload(node.id);
            }
        },
        [message],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasDomainNode) => {
            if (isTextNode(node)) {
                const content = node.content.text.trim();
                if (!content) return message.error(translate("canvas.noTextToSave"));
                addAsset({ kind: "text", title: content.slice(0, 24) || translate("canvas.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                message.success(translate("canvas.addedToMyAssets"));
                return;
            }
            if (isVideoNode(node)) {
                if (!node.content.source) return message.error(translate("canvas.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.generation.prompt.slice(0, 24) || translate("canvas.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: {
                        url: node.content.source,
                        storageKey: node.content.storageKey,
                        width: node.frame.width,
                        height: node.frame.height,
                        bytes: node.content.bytes || 0,
                        mimeType: node.content.mimeType || "video/mp4",
                        objectStorage: node.content.objectStorage,
                    },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.generation.prompt },
                });
                message.success(translate("canvas.addedToMyAssets"));
                return;
            }
            if (isAudioNode(node)) {
                if (!node.content.source) return message.error(translate("canvas.noAudioToSave"));
                const title = node.title.trim() || node.content.prompt?.trim().slice(0, 24) || translate("canvas.canvasAudio");
                const range = audioNodeTrimRange(node.content);
                const isTrimmed = isAudioNodeTrimmed(node.content);
                if (isTrimmed) {
                    if (!node.content.storageKey) {
                        message.error(translate("canvas.failedToSaveAudioAsset"));
                        return;
                    }
                    const hideLoading = message.loading(translate("canvas.clippingAudioForAsset"), 0);
                    try {
                        const sourceBlob = await getMediaBlob(node.content.storageKey);
                        if (!sourceBlob || sourceBlob.size === 0) {
                            throw new Error(translate("canvas.failedToSaveAudioAsset"));
                        }
                        const clippedLocal = await clipAudioBlobInBrowser(sourceBlob, range.startMs, range.endMs);
                        const clipped = await uploadServerMedia(
                            clippedLocal.blob,
                            { kind: "audio", mimeType: clippedLocal.mimeType, durationMs: clippedLocal.durationMs },
                            `audio-clip-${range.startMs}-${range.endMs}.wav`,
                        );
                        let waveformPeaks = sliceWaveformPeaks(node.content.waveformPeaks, range.startMs, range.endMs, range.originalDurationMs);
                        try {
                            const metadata = await readAudioMetadata(clippedLocal.blob);
                            if (metadata.waveformPeaks.length) waveformPeaks = metadata.waveformPeaks;
                        } catch {
                            // 浏览器解码失败时保留按裁剪区间切分出的波形预览。
                        }
                        addAsset({
                            kind: "audio",
                            title,
                            coverUrl: "",
                            tags: [],
                            source: "Canvas",
                            data: {
                                url: clipped.url,
                                storageKey: clipped.storageKey,
                                bytes: clipped.bytes || 0,
                                mimeType: clipped.mimeType || node.content.mimeType || "audio/mpeg",
                                durationMs: clipped.durationMs || range.durationMs,
                                waveformPeaks,
                                objectStorage: clipped.objectStorage,
                            },
                            metadata: { source: "canvas", nodeId: node.id, prompt: node.content.prompt },
                        });
                        message.success(translate("canvas.addedToMyAssets"));
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : translate("canvas.failedToSaveAudioAsset"));
                    } finally {
                        hideLoading();
                    }
                    return;
                }
                addAsset({
                    kind: "audio",
                    title,
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: {
                        url: node.content.source,
                        storageKey: node.content.storageKey,
                        bytes: node.content.bytes || 0,
                        mimeType: node.content.mimeType || "audio/mpeg",
                        durationMs: node.content.durationMilliseconds || range.durationMs || undefined,
                        waveformPeaks: node.content.waveformPeaks,
                        objectStorage: node.content.objectStorage,
                    },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.content.prompt },
                });
                message.success(translate("canvas.addedToMyAssets"));
                return;
            }
            if (!isImageNode(node)) return;
            if (!node.content.source) return message.error(translate("canvas.noImageToSave"));
            const dataUrl = node.content.storageKey ? "" : node.content.source;
            addAsset({
                kind: "image",
                title: node.generation.prompt.slice(0, 24) || translate("canvas.canvasImage"),
                coverUrl: node.content.storageKey ? "" : node.content.source,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.content.storageKey,
                    width: node.frame.naturalWidth || node.frame.width,
                    height: node.frame.naturalHeight || node.frame.height,
                    bytes: node.content.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.content.mimeType || "image/png",
                    objectStorage: node.content.objectStorage,
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.generation.prompt },
            });
            message.success(translate("canvas.addedToMyAssets"));
        },
        [addAsset, message],
    );

    const captureVideoFrame = useCallback(async (node: CanvasVideoNode, video: HTMLVideoElement | "first" | "last") => {
        const signal = mediaUploadScopeRef.current?.controller.signal;
        if (!signal || signal.aborted) return;
        const { source, storageKey } = node.content;
        const findCurrentVideo = () => {
            const current = nodesRef.current.find((item) => item.id === node.id);
            return current && isVideoNode(current) && current.content.source === source && current.content.storageKey === storageKey ? current : null;
        };
        try {
            const rawUrl = typeof video === "string" ? source : video.currentSrc || source;
            const videoUrl = storageKey && !rawUrl.startsWith("blob:")
                ? await resolveMediaUrl(storageKey, rawUrl)
                : rawUrl;
            if (signal.aborted || !findCurrentVideo()) return;
            const frame = await captureCanvasVideoFrame(video, async () => {
                const stored = storageKey ? await getMediaBlob(storageKey, signal) : null;
                if (stored) return stored;
                if (!videoUrl) return null;
                const response = await fetch(videoUrl, { signal });
                return response.ok ? response.blob() : null;
            }, signal, videoUrl);
            if (signal.aborted || !findCurrentVideo()) return;
            const image = await uploadImage(frame, { compress: false });
            const current = findCurrentVideo();
            if (signal.aborted || !current) return;
            const size = fitNodeSize(image.width, image.height);
            const anchor = { x: current.frame.position.x + current.frame.width + CONNECTED_NODE_GAP, y: current.frame.position.y };
            const position = findNonOverlappingCanvasNodePosition(nodesRef.current, anchor, size.width, size.height);
            const child = updateCanvasNodeFrame({ ...createCanvasNode("image", position, imageAttributes(image)), title: translate(video === "first" ? "canvas.firstFrame" : video === "last" ? "canvas.lastFrame" : "canvas.capturedVideoFrame") }, { position, ...size });
            setNodes((previous) => [...previous, child]);
            setConnections((previous) => [...previous, createRightToLeftConnection(current.id, child.id)]);
            setSelectedNodeIds(new Set([child.id]));
            setSelectedConnectionId(null);
        } catch {
            if (!signal.aborted && findCurrentVideo()) message.error(translate("canvas.captureVideoFrameFailed"));
        }
    }, [message, translate]);

    const cropImageNode = useCallback(
        async (node: CanvasDomainNode, crop: CanvasImageCropRect) => {
            if (!isImageNode(node) || !node.content.source) return;
            setCroppingNodeId(node.id);
            try {
                const cropped = await withNodeImageObjectUrl(node, (sourceUrl) => cropDataUrl(sourceUrl, crop));
                const image = await uploadImage(cropped);
                const width = Math.min(node.frame.width, Math.max(220, image.width));
                const childId = nanoid();
                const height = width * (image.height / image.width);
                const position = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: node.frame.position.x + node.frame.width + 96, y: node.frame.position.y }, width, height);
                const child = updateCanvasNodeFrame({ ...createCanvasNode("image", node.frame.position, { ...imageAttributes(image), prompt: node.generation.prompt }), id: childId, title: translate("canvas.cropImage") }, { position, width, height });
                setNodes((prev) => [...prev, child]);
                requestFocusNodes([childId]);
                setConnections((prev) => [...prev, createRightToLeftConnection(node.id, childId)]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
                setCropNodeId(null);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.failedToCropImage"));
            } finally {
                setCroppingNodeId((current) => (current === node.id ? null : current));
            }
        },
        [message, requestFocusNodes],
    );

    const reversePromptFromImageNode = useCallback(
        async (node: CanvasDomainNode) => {
            if (!isImageNode(node) || !node.content.source) return;
            const textModel = canvasEffectiveConfig.textModel || canvasEffectiveConfig.model;
            if (!isAiConfigReady(canvasEffectiveConfig, textModel)) {
                showMissingAiConfig("text");
                return;
            }
            const textConfig = getCanvasNodeTemplate("text");
            const childId = nanoid();
            const position = findNonOverlappingCanvasNodePosition(
                nodesRef.current,
                {
                    x: node.frame.position.x + node.frame.width + CONNECTED_NODE_GAP,
                    y: node.frame.position.y + node.frame.height / 2 - textConfig.height / 2,
                },
                textConfig.width,
                textConfig.height,
            );
            const childNode = updateCanvasNodeFrame(
                {
                    ...createCanvasNode("text", { x: 0, y: 0 }, { content: "", status: NODE_STATUS_LOADING, fontSize: 20 }),
                    id: childId,
                    title: "反推提示词",
                },
                { position, width: textConfig.width, height: textConfig.height },
            );
            setNodes((prev) => [...prev, childNode]);
            setConnections((prev) => [...prev, createRightToLeftConnection(node.id, childId)]);
            requestFocusNodes([childId]);

            const imageUrl = node.content.objectStorage?.url || (/^https?:\/\//i.test(node.content.source) ? node.content.source : undefined);
            const reference = {
                id: node.id,
                name: node.title || "image.png",
                mimeType: node.content.mimeType || "image/png",
                storageKey: node.content.storageKey,
                url: imageUrl,
            };
            const controller = new AbortController();
            startGenerationRequest(childId, node.id, node.id, controller);
            try {
                const task = await createAiTask({
                    taskType: "text",
                    prompt: "请仔细观察这张图片，反推出可直接用于 AI 绘图的中文提示词。准确描述画面主体、外观细节、场景环境、构图视角、艺术风格、光线色彩与氛围质感。只返回提示词正文，不要包含解释、前缀或 Markdown 标题。",
                    model: textModel,
                    parameters: {
                        systemPrompt: "你是专业的 AI 绘画提示词反推专家。根据用户提供的图片，输出一段完整、细腻、可直接用于生图的中文提示词正文，不要输出多余解释。",
                    },
                    references: [reference],
                    generationSource: "canvas",
                });
                setNodes((prev) => prev.map((item) => (item.id === childId ? updateCanvasNodeExecution(item, { taskId: task.id }) : item)));
                let streamed = "";
                const unsubscribe = subscribeAiTaskDeltas((deltaTaskId, delta) => {
                    if (deltaTaskId !== task.id || controller.signal.aborted) return;
                    streamed += delta;
                    setNodes((prev) => prev.map((item) => (item.id === childId ? replaceCanvasNodeWithText(item, streamed, item.title, "running") : item)));
                });
                try {
                    const completed = await waitAiTask(task.id, { signal: controller.signal });
                    const content = ((completed.resultData as { content?: string } | null)?.content || streamed).trim();
                    setNodes((prev) => prev.map((item) => (item.id === childId ? replaceCanvasNodeWithText(item, content, item.title, "succeeded") : item)));
                    void refreshCreditWallets({ force: true }).catch(() => undefined);
                } finally {
                    unsubscribe();
                }
            } catch (error) {
                if (isGenerationCanceled(error)) {
                    setNodes((prev) => prev.map((item) => (item.id === childId ? updateCanvasNodeExecution(item, { phase: "idle", errorMessage: "" }) : item)));
                    return;
                }
                const errorText = error instanceof Error ? error.message : "反推提示词失败";
                setNodes((prev) => prev.map((item) => (item.id === childId ? updateCanvasNodeExecution(item, { phase: "failed", errorMessage: errorText }) : item)));
                message.error(errorText);
            } finally {
                finishGenerationRequest(childId, controller);
            }
        },
        [canvasEffectiveConfig, finishGenerationRequest, message, requestFocusNodes, showMissingAiConfig, startGenerationRequest],
    );

    const splitImageNode = useCallback(
        async (node: CanvasDomainNode, params: CanvasImageSplitParams) => {
            if (!isImageNode(node) || !node.content.source) return;
            setSplittingNodeId(node.id);
            try {
                const pieces = await withNodeImageObjectUrl(node, (sourceUrl) => splitDataUrl(sourceUrl, params));
                const gap = 16;
                const rowGap = 56;
                const cellWidth = node.frame.width / params.columns;
                const cellHeight = node.frame.height / params.rows;
                const startX = node.frame.position.x + node.frame.width + 96;
                const startY = node.frame.position.y;
                const childNodes = await Promise.all(
                    pieces.map(async (piece) => {
                        const image = await uploadImage(piece.dataUrl);
                        const id = nanoid();
                        return updateCanvasNodeFrame(
                            { ...createCanvasNode("image", { x: 0, y: 0 }, { ...imageAttributes(image), prompt: node.generation.prompt }), id, title: `${piece.row + 1}-${piece.column + 1}` },
                            { position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + rowGap) }, width: cellWidth, height: cellHeight },
                        );
                    }),
                );
                const blockWidth = params.columns * cellWidth + (params.columns - 1) * gap;
                const blockHeight = params.rows * cellHeight + (params.rows - 1) * rowGap;
                const blockPosition = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: startX, y: startY }, blockWidth, blockHeight);
                const placedChildNodes = childNodes.map((child) => updateCanvasNodeFrame(child, { position: { x: child.frame.position.x + blockPosition.x - startX, y: child.frame.position.y + blockPosition.y - startY } }));
                setNodes((prev) => [...prev, ...placedChildNodes]);
                requestFocusNodes(placedChildNodes.map((child) => child.id));
                setConnections((prev) => [...prev, ...placedChildNodes.map((child) => createRightToLeftConnection(node.id, child.id))]);
                setSelectedNodeIds(new Set(placedChildNodes.map((child) => child.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);
                setSplitNodeId(null);
                message.success(translate("canvas.splitIntoChildNodes", { value0: placedChildNodes.length }));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.failedToSplitImage"));
            } finally {
                setSplittingNodeId((current) => (current === node.id ? null : current));
            }
        },
        [message, requestFocusNodes],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { fontSize }) : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: CanvasPoint, accept?: string, agentUploadKind?: "image" | "video") => {
        if (nodeId && useCanvasUiStore.getState().uploadingNodeIds.has(nodeId)) return;
        const input = imageInputRef.current;
        const scope = mediaUploadScopeRef.current;
        if (!input || !scope || scope.controller.signal.aborted) return;
        uploadTargetRef.current = { nodeId, position: position || getCanvasCenter(), scope, agentUploadKind };
        input.multiple = !nodeId;
        input.accept = accept || (nodeId && nodesRef.current.some((node) => node.id === nodeId && isAudioNode(node)) ? ".mp3,.wav,audio/mpeg,audio/wav" : "image/*,video/*,.mp3,.wav,audio/mpeg,audio/wav");
        input.click();
    }, [getCanvasCenter]);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []);
            const target = uploadTargetRef.current;
            // 选中文件后立即释放选择器，避免并行上传时清空其他节点的新选择。
            uploadTargetRef.current = null;
            event.target.value = "";
            if (!files.length || !target || target.scope.controller.signal.aborted) return;
            if (!target.nodeId) {
                const uploaded = await uploadCanvasMediaFiles(files, target.position, { openNodeDialog: !target.agentUploadKind });
                // 由画布 Agent 对话中的「上传图片 / 上传视频」按钮触发时，上传完毕后自动回复 Agent 继续流程。
                if (target.agentUploadKind && uploaded.length > 0) {
                    const refs: CanvasAssistantReference[] = uploaded.map((node) => ({
                        id: node.id,
                        type: node.kind,
                        title: node.title.trim() || (node.kind === "video" ? "视频" : "图片"),
                        dataUrl: isImageNode(node) || isVideoNode(node) ? node.content.source || undefined : undefined,
                        storageKey: isImageNode(node) || isVideoNode(node) ? node.content.storageKey : undefined,
                        objectStorage: isImageNode(node) || isVideoNode(node) ? node.content.objectStorage : undefined,
                    }));
                    const displayText = target.agentUploadKind === "video" ? "已上传参考视频" : "已上传产品图片";
                    const agentText = `${displayText}：${uploaded.map((node) => `${node.title || node.id}（节点ID: ${node.id}）`).join("、")}`;
                    window.setTimeout(() => {
                        void dispatchCanvasAgentPromptRef.current(displayText, refs, [], [], agentText);
                    }, 60);
                }
                return;
            }
            const file = files[0];
            const { signal } = target.scope.controller;
            const targetNode = nodesRef.current.find((node) => node.id === target.nodeId);
            if (!targetNode) return;
            if (isAudioNode(targetNode) && !isAudioFile(file)) {
                message.error(translate("canvas.audioNodesSupportMP3AndWAVOnly"));
                return;
            }
            if (isAudioFile(file)) {
                if (!isAudioNode(targetNode)) {
                    message.error(translate("canvas.imageAndVideoNodesCannotBecomeAudioCreateAn"));
                    return;
                }
                void createAudioFileNode(file, target.position, targetNode.id);
                return;
            }
            if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
                message.error(translate("canvas.unsupportedMediaFileType"));
                return;
            }

            const replacement = { ...createCanvasNode(file.type.startsWith("video/") ? "video" : "image", targetNode.frame.position, { content: "pending-upload", mimeType: file.type }), id: targetNode.id };
            const issue = readVideoReferenceAdditionIssue(nodesRef.current.map((node) => node.id === targetNode.id ? replacement : node), connectionsRef.current);
            if (issue) { message.warning(issue); return; }

            const { beginNodeUpload, finishNodeUpload } = useCanvasUiStore.getState();
            if (!beginNodeUpload(target.nodeId)) return;
            target.scope.replacingNodeIds.add(target.nodeId);
            try {
                if (file.type.startsWith("video/")) {
                    const video = await uploadMediaFile(file, "video");
                    if (signal.aborted || !nodesRef.current.some((node) => node.id === target.nodeId)) return;
                    const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((node) => {
                            if (node.id !== target.nodeId) return node;
                            const center = { x: node.frame.position.x + node.frame.width / 2, y: node.frame.position.y + node.frame.height / 2 };
                            const replacement = { ...createCanvasNode("video", center, videoAttributes(video)), id: node.id, title: file.name };
                            return updateCanvasNodeFrame(replacement, { position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 }, ...nextSize });
                        }),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(target.nodeId);
                    return;
                }
                const image = await uploadImage(file);
                if (signal.aborted || !nodesRef.current.some((node) => node.id === target.nodeId)) return;
                const size = fitNodeSize(image.width, image.height);
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id !== target.nodeId) return node;
                        const center = { x: node.frame.position.x + node.frame.width / 2, y: node.frame.position.y + node.frame.height / 2 };
                        const replacement = { ...createCanvasNode("image", center, imageAttributes(image)), id: node.id, title: file.name };
                        return updateCanvasNodeFrame(replacement, { position: { x: center.x - size.width / 2, y: center.y - size.height / 2 }, ...size, freeResize: false });
                    }),
                );
                setSelectedNodeIds(new Set([target.nodeId]));
                setSelectedConnectionId(null);
                setDialogNodeId(target.nodeId);
            } catch (error) {
                if (!signal.aborted) message.error(error instanceof Error ? error.message : translate("canvas.failedToUploadMedia"));
            } finally {
                if (target.scope.replacingNodeIds.delete(target.nodeId)) finishNodeUpload(target.nodeId);
            }
        },
        [readVideoReferenceAdditionIssue, createAudioFileNode, uploadCanvasMediaFiles, message, translate],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const target = event.target;
            if (target instanceof Element && target.closest('[data-canvas-prompt-panel],[data-canvas-angle-editor],[data-canvas-repaint],input,textarea,select,[contenteditable="true"],.ant-modal,.ant-popover,.ant-dropdown,.ant-select-dropdown,.ant-picker-dropdown')) return;
            void uploadCanvasMediaFiles(Array.from(event.dataTransfer.files), screenToCanvas(event.clientX, event.clientY));
        },
        [uploadCanvasMediaFiles, screenToCanvas],
    );

    const pasteAssistantImage = useCallback(
        (file: File) => {
            const position = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            void createImageFileNode(file, position);
            message.success(translate("canvas.imagePastedFromClipboard"));
        },
        [createImageFileNode, message, screenToCanvas, size.height, size.width],
    );

    const handleAssistantSessionsChange = useCallback((sessions: CanvasAssistantSession[], activeId: string | null) => {
        setChatSessions(sessions);
        setActiveChatId(activeId);
    }, []);

    const updateAssistantSession = useCallback((sessionId: string, updater: (session: CanvasAssistantSession) => CanvasAssistantSession) => {
        setChatSessions((prev) => prev.map((session) => (session.id === sessionId ? updater(session) : session)));
    }, []);

    const appendAssistantMessage = useCallback(
        (sessionId: string, assistantMessage: CanvasAssistantMessage) => {
            updateAssistantSession(sessionId, (session) => ({
                ...session,
                title: session.messages.length ? session.title : assistantMessage.text.slice(0, 18) || translate("canvas.newConversation"),
                messages: [...session.messages, assistantMessage],
                updatedAt: new Date().toISOString(),
            }));
        },
        [updateAssistantSession],
    );

    const assistantActionsRef = useRef(new Map<string, CanvasAssistantAction>());
    const upsertAssistantMessage = useCallback(
        (sessionId: string, messageId: string, text: string) => {
            const action = assistantActionsRef.current.get(messageId);
            updateAssistantSession(sessionId, (session) => {
                const exists = session.messages.some((item) => item.id === messageId);
                const assistantMessage: CanvasAssistantMessage = { id: messageId, role: "assistant", text, ...(action ? { action } : {}) };
                return {
                    ...session,
                    title: session.messages.length ? session.title : text.slice(0, 18) || translate("canvas.newConversation"),
                    messages: exists ? session.messages.map((item) => (item.id === messageId ? { ...item, ...assistantMessage } : item)) : [...session.messages, assistantMessage],
                    updatedAt: new Date().toISOString(),
                };
            });
        },
        [updateAssistantSession],
    );

    const removeAssistantMessage = useCallback(
        (sessionId: string, messageId: string) => {
            updateAssistantSession(sessionId, (session) => ({
                ...session,
                messages: session.messages.filter((item) => item.id !== messageId),
                updatedAt: new Date().toISOString(),
            }));
        },
        [updateAssistantSession],
    );

    const { appendTextDelta, completeTextMessage, hydrateTextMessage, resetTextStream } = useAssistantMessageStream({
        onMessageDrain: upsertAssistantMessage,
        onDisplayText: upsertAssistantMessage,
        onTaskDisplayComplete: () => {
            activeAgentAssistantMessageIdRef.current = null;
            setAgentRunning(false);
            setAgentQueued(false);
        },
    });

    const appendCanvasDialogueLine = useCallback(
        (sessionId: string, line: string, fallbackMessageId?: string, status?: string) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            const targetId = activeAgentAssistantMessageIdRef.current || fallbackMessageId || nanoid();
            activeAgentAssistantMessageIdRef.current = targetId;
            updateAssistantSession(sessionId, (session) => {
                const existingIndex = session.messages.findIndex((item) => item.id === targetId);
                if (existingIndex < 0) {
                    return {
                        ...session,
                        messages: [
                            ...session.messages,
                            {
                                id: targetId,
                                role: "assistant" as const,
                                text: trimmed,
                                ...(status ? { executionStatus: status } : {}),
                            },
                        ],
                        updatedAt: new Date().toISOString(),
                    };
                }
                const existing = session.messages[existingIndex];
                if (existing.executionStatus === "failed" && status && status !== "failed") {
                    return session;
                }
                const currentText = existing.text.trim();
                const head = trimmed.slice(0, Math.min(14, trimmed.length));
                const duplicated = currentText.includes(trimmed) || (head.length >= 6 && currentText.includes(head));
                const nextText = duplicated ? existing.text : currentText ? `${currentText}\n${trimmed}` : trimmed;
                return {
                    ...session,
                    messages: session.messages.map((item, idx) =>
                        idx === existingIndex
                            ? { ...item, text: nextText, ...(status ? { executionStatus: status } : {}) }
                            : item,
                    ),
                    updatedAt: new Date().toISOString(),
                };
            });
        },
        [updateAssistantSession],
    );

    /** 就地更新最后一条满足条件的消息上的执行计划，计划随消息持久化。 */
    const updateMessagePlan = useCallback(
        (sessionId: string, match: (plan: CanvasAgentBatchState) => boolean, updater: (plan: CanvasAgentBatchState) => CanvasAgentBatchState) => {
            updateAssistantSession(sessionId, (session) => {
                const index = session.messages.findLastIndex((item) => Boolean(item.plan) && match(item.plan as CanvasAgentBatchState));
                if (index < 0) return session;
                const current = session.messages[index].plan as CanvasAgentBatchState;
                const next = updater(current);
                if (next === current) return session;
                return {
                    ...session,
                    messages: session.messages.map((item, idx) => (idx === index ? { ...item, plan: next } : item)),
                    updatedAt: new Date().toISOString(),
                };
            });
        },
        [updateAssistantSession],
    );

    /** 把新计划挂到指定消息上，消息不存在时忽略。 */
    const attachMessagePlan = useCallback(
        (sessionId: string, messageId: string, plan: CanvasAgentBatchState) => {
            updateAssistantSession(sessionId, (session) => {
                const index = session.messages.findIndex((item) => item.id === messageId);
                if (index < 0) return session;
                return {
                    ...session,
                    messages: session.messages.map((item, idx) => (idx === index ? { ...item, plan } : item)),
                    updatedAt: new Date().toISOString(),
                };
            });
        },
        [updateAssistantSession],
    );

    /** 生成类工具调用并入计划时间线，没有计划时在消息上补一个。 */
    const mergeGenerationCallIntoPlan = useCallback(
        (sessionId: string, messageId: string, call: { callId: string; taskId?: string; label: string }) => {
            updateAssistantSession(sessionId, (session) => {
                // 优先落在当前消息的计划上，其次才复用仍在执行的计划，避免并到上一轮残留的计划里。
                let index = session.messages.findIndex((item) => item.id === messageId && Boolean(item.plan));
                if (index < 0) index = session.messages.findLastIndex((item) => item.plan?.status === "running");
                if (index < 0) index = session.messages.findIndex((item) => item.id === messageId);
                if (index < 0) return session;
                const current = session.messages[index].plan;
                const items = current ? [...current.items] : [];
                let targetIndex = items.findIndex(
                    (item) => item.callId === call.callId || (call.taskId && item.taskId === call.taskId) || item.taskId === call.callId,
                );
                if (targetIndex < 0) targetIndex = items.findIndex((item) => !item.callId && /^任务\s+\d+$/.test(item.label));
                if (targetIndex >= 0) {
                    items[targetIndex] = {
                        ...items[targetIndex],
                        taskId: items[targetIndex].taskId || call.taskId || call.callId,
                        callId: call.callId,
                        label: call.label,
                        status: "running",
                    };
                } else {
                    items.push({ index: items.length + 1, taskId: call.taskId || call.callId, callId: call.callId, label: call.label, status: "running" });
                }
                const plan: CanvasAgentBatchState = current
                    ? { ...current, status: "running", items }
                    : { batchId: `batch-${Date.now()}`, title: "批量生成", status: "running", startedAt: Date.now(), items };
                return {
                    ...session,
                    messages: session.messages.map((item, idx) => (idx === index ? { ...item, plan } : item)),
                    updatedAt: new Date().toISOString(),
                };
            });
        },
        [updateAssistantSession],
    );

    /** 轮次结束时把仍在运行的步骤收敛为成功；取消或报错时收敛为对应终态。 */
    const terminateActivePlan = useCallback(
        (sessionId: string, status: "done" | "failed" | "canceled") => {
            updateMessagePlan(sessionId, (plan) => plan.status === "running", (plan) => settlePlan({
                ...plan,
                items: plan.items.map((item) => (item.status === "running" || item.status === "pending" ? { ...item, status } : item)),
            }));
        },
        [updateMessagePlan],
    );

    const {
        sendMessage: sendAgentMessage,
        submitQuestionAnswers: submitAgentQuestionAnswersAction,
        cancelMessage: cancelAgentMessage,
        resetSession: resetAgentSession,
        attachRequest: attachAgentRequest,
        detachRequest: detachAgentRequest,
        readActiveToolCallIds,
        readAttachedRequestId,
        resolveApproval: resolveAgentApproval,
    } = useAgentSSE({
        snapshot: agentSnapshot,
        approvalMode,
        onSessionResolved: (backendSessionId) => {
            const localId = activeAgentSessionIdRef.current;
            if (!backendSessionId || !localId || localId === backendSessionId) return;
            activeAgentSessionIdRef.current = backendSessionId;
            hydratedSessionSkillsRef.current.delete(localId);
            hydratedSessionSkillsRef.current.add(backendSessionId);
            setChatSessions((prev) => prev.map((item) => (item.id === localId ? { ...item, id: backendSessionId } : item)));
            setActiveChatId((prev) => (prev === localId ? backendSessionId : prev));
        },
        onApplyOps: applyAgentOps,
        onApprovalRequired: (approval) => {
            setPendingAgentApproval(approval);
        },
        onToolExecute: (call) => {
            if (call.arguments?.internalSync === true) {
                return;
            }
            // 工具开始执行时保留当前流式规划对话，并追加与图片/视频页一致的工具调用对话行。
            resetTextStream(true);
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const activity = createToolExecutionActivity({
                callId: call.callId,
                name: call.name,
                arguments: call.arguments,
                status: "executing",
                progress: 0,
            });
            const lines = buildActivityDialogueLines([activity]);
            const stepLabel = lines[0] || call.name;
            const nextSteps: CanvasAssistantTraceStep[] = [
                ...activeAgentStepsRef.current.filter((step) => step.callId !== call.callId),
                { callId: call.callId, name: call.name, label: stepLabel, status: "running" },
            ];
            activeAgentStepsRef.current = nextSteps;
            setActiveAgentSteps(nextSteps);
            const isGenerationCall = call.name === "canvas_generate_image"
                || call.name === "canvas_generate_video"
                || call.name === "canvas_run_generation"
                || (call.name === "canvas_create_generation_flow" && call.arguments?.autoRun === true);
            // 计划模式下生成步骤已经由时间线逐条呈现，不再往正文重复追加一行工具调用。
            if (lines[0] && !(isGenerationCall && activePlanMessageIdRef.current)) {
                appendCanvasDialogueLine(sessionId, lines[0]);
            }
            if (!isGenerationCall) return;
            const taskName = typeof call.arguments.title === "string" && call.arguments.title.trim()
                ? call.arguments.title.trim()
                : generationTaskName(call.name);
            const title = activity.description ? `${taskName}（${activity.description}）` : taskName;
            const planMessageId = activePlanMessageIdRef.current || activeAgentAssistantMessageIdRef.current;
            if (!planMessageId) return;
            mergeGenerationCallIntoPlan(sessionId, planMessageId, {
                callId: call.callId,
                taskId: extractPlanTaskIdFromCallId(call.callId),
                label: title,
            });
        },
        onToolResult: (callId, ok, _resultMessage, data) => {
            setPendingAgentApproval((current) => (current?.callId === callId ? null : current));
            const nextSteps: CanvasAssistantTraceStep[] = activeAgentStepsRef.current.map((step) =>
                step.callId === callId ? { ...step, status: ok ? "done" : "error" } : step,
            );
            activeAgentStepsRef.current = nextSteps;
            setActiveAgentSteps(nextSteps);
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const createdNodeId = typeof data?.nodeId === "string" ? data.nodeId : undefined;
            const chargedCredits = typeof data?.chargedCredits === "string"
                ? data.chargedCredits
                : typeof data?.chargedCredits === "number"
                  ? String(data.chargedCredits)
                  : undefined;
            const extractedTaskId = extractPlanTaskIdFromCallId(callId);
            updateMessagePlan(
                sessionId,
                (plan) => plan.items.some(
                    (item) => item.callId === callId || item.taskId === callId || (extractedTaskId && item.taskId === extractedTaskId),
                ),
                (plan) => settlePlan({
                    ...plan,
                    items: plan.items.map((item) =>
                        item.callId === callId || item.taskId === callId || (extractedTaskId && item.taskId === extractedTaskId)
                            ? {
                                  ...item,
                                  status: ok ? "done" : "failed",
                                  ...(createdNodeId ? { nodeId: createdNodeId } : {}),
                                  ...(ok && chargedCredits ? { chargedCredits } : {}),
                              }
                            : item,
                    ),
                }),
            );
        },
        onTextDelta: (_messageId, delta) => {
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const displayMessageId = activeAgentAssistantMessageIdRef.current || nanoid();
            activeAgentAssistantMessageIdRef.current = displayMessageId;
            appendTextDelta(sessionId, displayMessageId, delta);
        },
        onThoughtDelta: (thoughtId, delta) => {
            onThoughtDelta(thoughtId, delta);
            upsertLiveTimelineItem(thoughtId, (existing) => ({
                id: thoughtId,
                kind: "thinking",
                status: "running",
                title: "思考过程",
                text: `${existing?.text || ""}${delta}`,
                durationMs: existing?.durationMs ?? 0,
                createdAt: existing?.createdAt ?? Date.now(),
            }));
        },
        onThoughtComplete: (thoughtId, durationMs) => {
            onThoughtComplete(thoughtId, durationMs);
            upsertLiveTimelineItem(thoughtId, (existing) => ({
                id: thoughtId,
                kind: "thinking",
                status: "done",
                title: "思考过程",
                text: existing?.text || "",
                durationMs,
                createdAt: existing?.createdAt ?? Date.now(),
            }));
        },
        onDocArtifact: (item) => {
            upsertLiveTimelineItem(item.id, () => item);
            const docKey = typeof item.data?.docKey === "string" ? item.data.docKey : "";
            const sessionId = activeAgentSessionIdRef.current;
            if (docKey && sessionId) {
                const canvasNodeId = typeof item.data?.canvasNodeId === "string" ? item.data.canvasNodeId : undefined;
                const syncedNode = canvasNodeId ? nodesRef.current.find((n) => n.id === canvasNodeId) : undefined;
                const nodeContent = syncedNode && isTextNode(syncedNode) ? syncedNode.content.text : "";
                setWorkspaceDocsByKey((prev) => ({
                    ...prev,
                    [docKey]: {
                        sessionId,
                        docKey,
                        title: String(item.data?.title || item.title || docKey),
                        docType: String(item.data?.docType || "note"),
                        content: nodeContent || prev[docKey]?.content || "",
                        canvasNodeId: canvasNodeId || prev[docKey]?.canvasNodeId,
                        byteSize: Number(item.data?.byteSize || prev[docKey]?.byteSize || 0),
                        lineCount: Number(item.data?.lineCount || prev[docKey]?.lineCount || 0),
                        version: Number(item.data?.version || prev[docKey]?.version || 1),
                    },
                }));
            }
        },
        onToolBatch: (item) => {
            upsertLiveTimelineItem(item.id, (existing) => {
                if (existing?.kind === "tool-batch" && (existing.status === "done" || existing.status === "error") && item.status === "running") {
                    return existing;
                }
                return item;
            });
        },
        onAskUserQuestion: (payload) => {
            const capturedTimeline = liveTimelineRef.current.length > 0 ? [...liveTimelineRef.current] : [];
            resetLiveTimeline();
            resetThinkings();
            activeAgentStepsRef.current = [];
            setActiveAgentSteps([]);
            setPendingQuestion(payload);
            setQuestionSubmitting(false);
            setAgentRunning(false);
            setAgentQueued(false);
            if (payload.tokenUsage && creditAmount(payload.tokenUsage.consumedCredits || 0).gt(0)) {
                applyStoryboardCreditCharge(payload.tokenUsage.consumedCredits, setCreditBalance);
            }
            const sessionId = activeAgentSessionIdRef.current;
            if (sessionId && capturedTimeline.length > 0) {
                const targetId = activeAgentAssistantMessageIdRef.current || nanoid();
                activeAgentAssistantMessageIdRef.current = targetId;
                updateAssistantSession(sessionId, (session) => {
                    const exists = session.messages.some((item) => item.id === targetId);
                    const nextMessages = exists
                        ? session.messages.map((item) =>
                              item.id === targetId
                                  ? {
                                        ...item,
                                        timeline: [...(item.timeline || []), ...capturedTimeline],
                                        ...(payload.tokenUsage ? { tokenUsage: payload.tokenUsage } : {}),
                                    }
                                  : item,
                          )
                        : [
                              ...session.messages,
                              {
                                  id: targetId,
                                  role: "assistant" as const,
                                  text: "",
                                  timeline: capturedTimeline,
                                  ...(payload.tokenUsage ? { tokenUsage: payload.tokenUsage } : {}),
                              },
                          ];
                    return { ...session, messages: nextMessages, updatedAt: new Date().toISOString() };
                });
            }
        },
        onTaskComplete: (_messageId, text, action, tokenUsage) => {
            const capturedTimeline = liveTimelineRef.current.length > 0 ? [...liveTimelineRef.current] : undefined;
            resetLiveTimeline();
            setPendingQuestion(null);
            setQuestionSubmitting(false);
            const capturedTrace =
                latestThinkingsRef.current.length > 0 || activeAgentStepsRef.current.length > 0
                    ? {
                          thinkings: latestThinkingsRef.current.map((item) => ({ ...item })),
                          steps: activeAgentStepsRef.current.map((step) => ({
                              ...step,
                              status: step.status === "running" ? ("done" as const) : step.status,
                          })),
                      }
                    : undefined;
            resetThinkings();
            activeAgentStepsRef.current = [];
            setActiveAgentSteps([]);
            setPendingAgentApproval(null);
            const sessionId = activeAgentSessionIdRef.current;
            if (sessionId) {
                terminateActivePlan(sessionId, "done");
                activePlanMessageIdRef.current = null;
            }
            finalizeAgentTaskNodesLayout();
            if (!sessionId) return;
            const displayMessageId = activeAgentAssistantMessageIdRef.current || nanoid();
            activeAgentAssistantMessageIdRef.current = displayMessageId;
            if (action?.type === "choice" && action.options?.length) {
                assistantActionsRef.current.set(displayMessageId, { type: action.type, options: action.options });
            }
            if (tokenUsage && creditAmount(tokenUsage.consumedCredits || 0).gt(0)) {
                applyStoryboardCreditCharge(tokenUsage.consumedCredits, setCreditBalance);
            }
            const trimmedText = (text || "").trim();
            const isGenericPlanSummary = /^(?:生成计划已完成|画布计划已执行)[：:]|^generation\s+plan\s+completed/i.test(trimmedText);
            if (isGenericPlanSummary) {
                // 保留已展示的多行规划与执行对话，并将“正在… ”收敛为“已…。”，避免被机械汇总覆写。
                resetTextStream(true);
                updateAssistantSession(sessionId, (session) => {
                    const hasDisplayMsg = session.messages.some((item) => item.id === displayMessageId);
                    const targetId = hasDisplayMsg
                        ? displayMessageId
                        : [...session.messages].reverse().find((item) => item.role === "assistant")?.id;
                    return {
                        ...session,
                        messages: session.messages.map((item) => {
                            if (item.id !== targetId) return item;
                            const settledText = item.text
                                .split("\n")
                                .map((line) => (/^正在.+…$/.test(line) ? `已${line.slice(2, -1)}。` : line))
                                .join("\n");
                            return {
                                ...item,
                                text: settledText,
                                ...(capturedTrace ? { trace: capturedTrace } : {}),
                                ...(capturedTimeline
                                    ? { timeline: mergeTimelineItems(item.timeline, capturedTimeline) }
                                    : {}),
                                ...(action?.type === "choice" && action.options?.length
                                    ? { action: { type: action.type, options: action.options } }
                                    : {}),
                                ...(tokenUsage ? { tokenUsage } : {}),
                            };
                        }),
                        updatedAt: new Date().toISOString(),
                    };
                });
                activeAgentAssistantMessageIdRef.current = null;
                setAgentRunning(false);
                setAgentQueued(false);
                return;
            }
            completeTextMessage(sessionId, displayMessageId, text);
            if (capturedTrace || capturedTimeline || tokenUsage) {
                updateAssistantSession(sessionId, (session) => {
                    const hasDisplayMsg = session.messages.some((item) => item.id === displayMessageId);
                    const targetId = hasDisplayMsg
                        ? displayMessageId
                        : [...session.messages].reverse().find((item) => item.role === "assistant")?.id;
                    return {
                        ...session,
                        messages: session.messages.map((item) =>
                            item.id === targetId
                                ? {
                                      ...item,
                                      ...(capturedTrace ? { trace: capturedTrace } : {}),
                                      ...(capturedTimeline
                                          ? { timeline: mergeTimelineItems(item.timeline, capturedTimeline) }
                                          : {}),
                                      ...(tokenUsage ? { tokenUsage } : {}),
                                  }
                                : item,
                        ),
                        updatedAt: new Date().toISOString(),
                    };
                });
            }
        },
        onCanceled: () => {
            const preservedQuestions = liveTimelineRef.current.filter(
                (item) => item.kind === "ask-user" && item.status !== "waiting_user",
            );
            resetLiveTimeline();
            resetThinkings();
            activeAgentStepsRef.current = [];
            setActiveAgentSteps([]);
            setPendingAgentApproval(null);
            setQuestionSubmitting(false);
            resetTextStream(false);
            agentTaskCreatedNodeIdsRef.current = [];
            agentTaskPreservedNodeIdsRef.current = [];
            const sessionId = activeAgentSessionIdRef.current;
            if (sessionId) {
                if (preservedQuestions.length > 0) {
                    const targetId = activeAgentAssistantMessageIdRef.current || nanoid();
                    updateAssistantSession(sessionId, (session) => {
                        const exists = session.messages.some((item) => item.id === targetId);
                        const nextMessages = exists
                            ? session.messages.map((item) =>
                                  item.id === targetId
                                      ? { ...item, timeline: mergeTimelineItems(item.timeline, preservedQuestions) }
                                      : item,
                              )
                            : [
                                  ...session.messages,
                                  {
                                      id: targetId,
                                      role: "assistant" as const,
                                      text: "",
                                      timeline: preservedQuestions,
                                  },
                              ];
                        return { ...session, messages: nextMessages, updatedAt: new Date().toISOString() };
                    });
                }
                terminateActivePlan(sessionId, "canceled");
            }
            activePlanMessageIdRef.current = null;
            activeAgentAssistantMessageIdRef.current = null;
            setAgentRunning(false);
            setAgentQueued(false);
        },
        onQueueStatus: (status) => {
            setAgentQueued(status === "queued");
            setAgentRunning(status === "running");
        },
        onRequestFinished: () => {
            setAgentQueued(false);
            setAgentRunning(false);
        },
        onPlanCreated: (planId, summary, taskCount) => {
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const cleanSummary = summary.trim().replace(/([。！？])，\s*共/g, "$1 共");
            const alreadyHasTaskCount = /共\s*\d+\s*个任务/.test(cleanSummary);
            const planLine = cleanSummary
                ? alreadyHasTaskCount
                    ? cleanSummary
                    : /[。！？]$/.test(cleanSummary)
                      ? `${cleanSummary} 共 ${taskCount} 个任务`
                      : `${cleanSummary}，共 ${taskCount} 个任务`
                : translate("canvas.tasks", { value0: taskCount });
            // 规划句会并进当前正在流式输出的那条消息，计划也挂在同一条消息上，避免时间线与对话分家。
            const planMessageId = activeAgentAssistantMessageIdRef.current || `plan-${planId}`;
            activeAgentAssistantMessageIdRef.current = planMessageId;
            activePlanMessageIdRef.current = planMessageId;
            appendCanvasDialogueLine(sessionId, planLine, planMessageId);
            if (taskCount <= 0) return;
            attachMessagePlan(sessionId, planMessageId, {
                batchId: planId || planMessageId,
                title: cleanSummary || "批量生成",
                status: "running",
                startedAt: Date.now(),
                items: Array.from({ length: taskCount }, (_, index) => ({
                    index: index + 1,
                    label: `任务 ${index + 1}`,
                    status: "pending" as const,
                })),
            });
        },
        onPlanTaskStatus: (planId, taskId, taskStatus, statusMessage) => {
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const mappedStatus: CanvasAgentBatchItem["status"] =
                taskStatus === "succeeded" || taskStatus === "completed" || taskStatus === "done"
                    ? "done"
                    : taskStatus === "canceled"
                      ? "canceled"
                      : taskStatus === "failed"
                        ? "failed"
                        : "running";
            updateMessagePlan(
                sessionId,
                (plan) => (planId ? plan.batchId === planId : plan.status === "running"),
                (plan) => {
                    // 计划已经收尾后，诊断/重试之类的中间状态乱序到达时不要把它重新拉回执行中。
                    if (plan.status !== "running" && mappedStatus === "running") return plan;
                    const items = [...plan.items];
                    let idx = items.findIndex((item) => item.taskId === taskId);
                    if (idx < 0) idx = items.findIndex((item) => !item.taskId);
                    if (idx >= 0) {
                        items[idx] = { ...items[idx], taskId, status: mappedStatus };
                    } else {
                        items.push({ index: items.length + 1, taskId, label: `任务 ${items.length + 1}`, status: mappedStatus });
                    }
                    return settlePlan({ ...plan, status: "running", items });
                },
            );
            const trimmed = (statusMessage || "").trim();
            if (!trimmed || /^子\s*agent\s*正在准备任务$/i.test(trimmed) || /^agent\s+is\s+preparing\s+the\s+task$/i.test(trimmed)) {
                return;
            }
            if (taskStatus === "failed" || taskStatus === "canceled" || taskStatus === "retrying" || taskStatus === "diagnosing") {
                const line = taskStatus === "failed" ? translate("canvas.failed_ae7e3c", { value0: trimmed }) : trimmed;
                appendCanvasDialogueLine(sessionId, line, `plan-${planId}`, taskStatus);
            }
        },
        onPromptPrepared: (planId, _taskId, strategy) => {
            const sessionId = activeAgentSessionIdRef.current;
            if (!sessionId) return;
            const label = strategy === "OPTIMIZE" ? translate("canvas.promptOptimized") : translate("canvas.keepOriginalPrompt");
            const line = /[。！？.!?]$/.test(label) ? label : `${label}。`;
            appendCanvasDialogueLine(sessionId, line, `plan-${planId}`);
        },
        onError: (errorMessage) => {
            resetLiveTimeline();
            resetThinkings();
            setQuestionSubmitting(false);
            agentTaskCreatedNodeIdsRef.current = [];
            agentTaskPreservedNodeIdsRef.current = [];
            const sessionId = activeAgentSessionIdRef.current;
            const messageId = activeAgentAssistantMessageIdRef.current;
            resetTextStream(false);
            if (sessionId) terminateActivePlan(sessionId, "failed");
            // 计划消息上有时间线，保留它并把失败项标出来；普通流式消息仍然清掉避免留下半句话。
            if (sessionId && messageId && !activePlanMessageIdRef.current) removeAssistantMessage(sessionId, messageId);
            activeAgentAssistantMessageIdRef.current = null;
            activePlanMessageIdRef.current = null;
            if (sessionId) {
                appendAssistantMessage(sessionId, { id: nanoid(), role: "error", title: translate("canvas.operationFailed"), text: translate("canvas.error", { value0: errorMessage }) });
            }
            setAgentRunning(false);
            setAgentQueued(false);
        },
    });

    /** 与服务端对账当前画布的主Agent请求：需要时接管并重放未完成的前端工具调用。 */
    const syncActiveAgentRequest = useCallback(
        async (notify: boolean) => {
            const active = await agentActiveRequest("canvas").catch(() => null);
            if (!active || active.projectId !== projectId || (active.status !== "queued" && active.status !== "running")) {
                if (notify) return;
                // 服务端已经没有本画布的进行中请求，清掉可能残留的忙态。
                detachAgentRequest();
                setAgentRunning(false);
                setAgentQueued(false);
                return;
            }
            if (active.requestId === readAttachedRequestId()) return;
            attachAgentRequest(active.sessionId, active.requestId, active.status);
            setAssistantMounted(true);
            setAgentQueued(active.status === "queued");
            setAgentRunning(active.status === "running");
            const [replayed, state] = await Promise.all([
                agentReplayPendingTools({
                    sessionId: active.sessionId,
                    requestId: active.requestId,
                    activeToolCallIds: readActiveToolCallIds(),
                }).catch(() => 0),
                getCanvasAgentState(active.sessionId).catch(() => null),
            ]);
            if (state) {
                const docMap: Record<string, AgentWorkspaceDoc> = {};
                (state.workspaceDocs || []).forEach((doc) => {
                    docMap[doc.docKey] = doc;
                });
                setWorkspaceDocsByKey(docMap);
                const activeTurn = state.activeTurn;
                if (activeTurn && (!activeTurn.requestId || activeTurn.requestId === active.requestId)) {
                    for (const item of activeTurn.liveTimeline || []) {
                        if (!item?.id || item.kind === "text") continue;
                        upsertLiveTimelineItem(item.id, (existing) => {
                            if (!existing) return item;
                            const prevLen = existing.text?.length ?? 0;
                            const nextLen = item.text?.length ?? 0;
                            return item.status === "done" || nextLen >= prevLen ? item : existing;
                        });
                    }
                    if (activeTurn.streamingText) {
                        const streamMsgId = activeTurn.assistantMessageId || activeAgentAssistantMessageIdRef.current || nanoid();
                        activeAgentAssistantMessageIdRef.current = streamMsgId;
                        hydrateTextMessage(active.sessionId, streamMsgId, activeTurn.streamingText);
                    }
                }
            }
            if (notify || replayed > 0) {
                message.info(replayed > 0 ? translate("canvas.resumedThePreviousCanvasTask") : translate("canvas.reconnectedToThePreviousCanvasTask"));
            }
        },
        [attachAgentRequest, detachAgentRequest, hydrateTextMessage, message, projectId, readActiveToolCallIds, readAttachedRequestId, upsertLiveTimelineItem],
    );
    // 定时器只依赖同步函数的最新实现，避免画布高频重渲染把对账间隔无限顺延。
    const syncActiveAgentRequestRef = useRef(syncActiveAgentRequest);
    syncActiveAgentRequestRef.current = syncActiveAgentRequest;

    /** 刷新后重新接入仍在执行的主Agent请求，每个画布加载只尝试一次。 */
    useEffect(() => {
        if (!projectLoaded || agentResumeAttemptedRef.current) return;
        agentResumeAttemptedRef.current = true;
        void syncActiveAgentRequestRef.current(true);
    }, [projectLoaded]);

    /** 忙状态下定期与服务端对账，避免终态事件丢失或请求被替换后一直停留在“排队中/生成中”。 */
    useEffect(() => {
        if (!projectLoaded || (!agentRunning && !agentQueued)) return;
        const timer = window.setInterval(() => void syncActiveAgentRequestRef.current(false), AGENT_REQUEST_RECONCILE_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [agentQueued, agentRunning, projectLoaded]);

    const handleCreateAgentSession = useCallback(() => {
        if (agentRunning || agentQueued) return;
        resetLiveTimeline();
        resetThinkings();
        setPendingQuestion(null);
        setQuestionSubmitting(false);
        setWorkspaceDocsByKey({});
        activeAgentStepsRef.current = [];
        setActiveAgentSteps([]);
        setPendingAgentApproval(null);
        activePlanMessageIdRef.current = null;
        setQueuedAgentPrompts([]);
        const activeSession = chatSessions.find((session) => session.id === activeChatId);
        if (activeSession && activeSession.messages.length === 0) {
            resetAgentSession();
            activeAgentSessionIdRef.current = activeSession.id;
            activeAgentAssistantMessageIdRef.current = null;
            return;
        }
        const now = new Date().toISOString();
        const sessionId = nanoid();
        const newSession: CanvasAssistantSession = {
            id: sessionId,
            title: translate("canvas.newConversation"),
            messages: [],
            createdAt: now,
            updatedAt: now,
        };
        activeAgentSessionIdRef.current = sessionId;
        activeAgentAssistantMessageIdRef.current = null;
        resetAgentSession();
        handleAssistantSessionsChange([...chatSessions, newSession], sessionId);
    }, [activeChatId, agentQueued, agentRunning, chatSessions, handleAssistantSessionsChange, resetAgentSession, resetThinkings]);

    const handleSelectAgentSession = useCallback(
        (nextSessionId: string) => {
            if (agentRunning || agentQueued || nextSessionId === activeChatId) return;
            resetLiveTimeline();
            resetThinkings();
            setPendingQuestion(null);
            setQuestionSubmitting(false);
            setWorkspaceDocsByKey({});
            activeAgentStepsRef.current = [];
            setActiveAgentSteps([]);
            setPendingAgentApproval(null);
            activePlanMessageIdRef.current = null;
            setQueuedAgentPrompts([]);
            activeAgentSessionIdRef.current = nextSessionId;
            activeAgentAssistantMessageIdRef.current = null;
            resetAgentSession();
            handleAssistantSessionsChange(chatSessions, nextSessionId);
        },
        [activeChatId, agentQueued, agentRunning, chatSessions, handleAssistantSessionsChange, resetAgentSession, resetThinkings],
    );

    const activeSessionMessages = useMemo(() => chatSessions.find((s) => s.id === activeChatId)?.messages || [], [chatSessions, activeChatId, translate.locale]);

    const agentBusyRef = useRef(false);
    agentBusyRef.current = agentRunning || agentQueued;

    // 切换会话或页面加载后恢复后端持久化的工作区文档与 ask_user 挂起提问卡片
    useEffect(() => {
        if (!projectLoaded || !activeChatId) return;
        const activeSession = chatSessions.find((item) => item.id === activeChatId);
        if (!activeSession || activeSession.messages.length === 0) {
            setWorkspaceDocsByKey({});
            setPendingQuestion(null);
            return;
        }
        if (agentBusyRef.current) {
            return;
        }
        let cancelled = false;
        void getCanvasAgentState(activeChatId)
            .then((state) => {
                if (cancelled) return;
                const docMap: Record<string, AgentWorkspaceDoc> = {};
                (state.workspaceDocs || []).forEach((doc) => {
                    docMap[doc.docKey] = doc;
                });
                setWorkspaceDocsByKey(docMap);
                setPendingQuestion(state.suspendedQuestion || null);
                const serverTimeline = state.timeline || [];
                const hasLocalTimeline = activeSession.messages.some((msg) => (msg.timeline?.length || 0) > 0);
                if (serverTimeline.length > 0 && !hasLocalTimeline && liveTimelineRef.current.length === 0) {
                    const lastAssistantIdx = activeSession.messages.map((m) => m.role).lastIndexOf("assistant");
                    if (lastAssistantIdx >= 0) {
                        const partitioned = partitionTimelineByAssistantMessage(serverTimeline);
                        const matchedByMessageId = activeSession.messages.some(
                            (msg) => msg.role === "assistant" && (partitioned.byMessageId.get(msg.id)?.length || 0) > 0,
                        );
                        const restored = serverTimeline.filter((item) => item.kind !== "text");
                        const lastTextUsage = [...serverTimeline].reverse().find((item) => item.kind === "text")?.data?.tokenUsage as TokenUsageSummary | undefined;
                        if (restored.length > 0 || lastTextUsage) {
                            handleAssistantSessionsChange(
                                chatSessions.map((session) =>
                                    session.id === activeChatId
                                        ? {
                                              ...session,
                                              messages: session.messages.map((msg, idx) => {
                                                  if (matchedByMessageId) {
                                                      const bound = partitioned.byMessageId.get(msg.id) || [];
                                                      const nextItems =
                                                          idx === lastAssistantIdx && partitioned.trailing.length > 0
                                                              ? mergeTimelineItems(bound, partitioned.trailing)
                                                              : bound;
                                                      if (!nextItems.length && idx !== lastAssistantIdx) return msg;
                                                      return {
                                                          ...msg,
                                                          ...(nextItems.length > 0 ? { timeline: nextItems } : {}),
                                                          ...(idx === lastAssistantIdx && lastTextUsage && !msg.tokenUsage ? { tokenUsage: lastTextUsage } : {}),
                                                      };
                                                  }
                                                  return idx === lastAssistantIdx
                                                      ? {
                                                            ...msg,
                                                            ...(restored.length > 0 ? { timeline: restored } : {}),
                                                            ...(lastTextUsage && !msg.tokenUsage ? { tokenUsage: lastTextUsage } : {}),
                                                        }
                                                      : msg;
                                              }),
                                          }
                                        : session,
                                ),
                                activeChatId,
                            );
                        }
                    } else {
                        liveTimelineRef.current = serverTimeline;
                        setLiveTimeline(serverTimeline);
                    }
                } else if (serverTimeline.length > 0 && hasLocalTimeline) {
                    const serverById = new Map(serverTimeline.map((item) => [item.id, item]));
                    const serverAskByCallId = new Map(
                        serverTimeline
                            .filter((item) => item.kind === "ask-user")
                            .map((item) => [readAskUserCallId(item), item]),
                    );
                    const findServerCounterpart = (item: (typeof serverTimeline)[number]) =>
                        serverById.get(item.id)
                        || (item.kind === "ask-user" ? serverAskByCallId.get(readAskUserCallId(item)) : undefined);
                    const askNeedsSync = (
                        local: (typeof serverTimeline)[number],
                        remote: (typeof serverTimeline)[number],
                    ) =>
                        local.kind === "ask-user"
                        && ((
                            !Array.isArray(local.data?.questions)
                            && Array.isArray(remote.data?.questions)
                        ) || (
                            typeof local.data?.answeredAt !== "number"
                            && typeof remote.data?.answeredAt === "number"
                        ) || (
                            local.status === "waiting_user" && remote.status !== "waiting_user"
                        ));
                    const needsSync = activeSession.messages.some((msg) =>
                        (msg.timeline || []).some((t) => {
                            const remote = findServerCounterpart(t);
                            if (!remote) return false;
                            if (t.kind === "tool-batch" && t.status === "running" && remote.status !== "running") return true;
                            return askNeedsSync(t, remote);
                        }),
                    );
                    if (needsSync) {
                        setChatSessions((prev) =>
                            prev.map((session) =>
                                session.id === activeChatId
                                    ? {
                                          ...session,
                                          messages: session.messages.map((msg) =>
                                              msg.timeline?.length
                                                  ? {
                                                        ...msg,
                                                        timeline: msg.timeline.map((t) => {
                                                            const remote = findServerCounterpart(t);
                                                            if (!remote) return t;
                                                            if (askNeedsSync(t, remote)) {
                                                                return {
                                                                    ...t,
                                                                    status: remote.status !== "waiting_user" ? remote.status : t.status,
                                                                    data: {
                                                                        ...remote.data,
                                                                        ...(t.data || {}),
                                                                        ...(Array.isArray(remote.data?.questions) ? { questions: remote.data.questions } : {}),
                                                                        ...(typeof remote.data?.answeredAt === "number" ? { answeredAt: remote.data.answeredAt } : {}),
                                                                    },
                                                                };
                                                            }
                                                            return t.kind === "tool-batch" && t.status === "running" ? remote : t;
                                                        }),
                                                    }
                                                  : msg,
                                          ),
                                      }
                                    : session,
                            ),
                        );
                    }
                }
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [activeChatId, projectLoaded]);

    // 仅在切换会话或首次加载到候选技能列表时还原技能栈，避免刷新技能列表时误清空当前未发送的已选技能
    useEffect(() => {
        if (!activeChatId) {
            if (lastSkillSyncChatIdRef.current !== null) {
                lastSkillSyncChatIdRef.current = null;
                setSelectedAgentSkills([]);
            }
            return;
        }
        const session = chatSessions.find((item) => item.id === activeChatId);
        if (!session) return;
        const chatChanged = lastSkillSyncChatIdRef.current !== activeChatId;
        const storedIds = session.skillIds?.length
            ? session.skillIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
            : session.skillId
              ? [Number(session.skillId)].filter((id) => Number.isFinite(id) && id > 0)
              : [];
        if (storedIds.length > 0) {
            if (agentSkillOptions.length > 0) {
                if (chatChanged || hydratedSessionSkillsRef.current.has(`pending:${activeChatId}`)) {
                    hydratedSessionSkillsRef.current.delete(`pending:${activeChatId}`);
                    lastSkillSyncChatIdRef.current = activeChatId;
                    setSelectedAgentSkills(resolveSelectedSkillsByIds(storedIds, agentSkillOptions));
                }
            } else {
                hydratedSessionSkillsRef.current.add(`pending:${activeChatId}`);
            }
            return;
        }
        if (!chatChanged) return;
        lastSkillSyncChatIdRef.current = activeChatId;
        if (session.skillIds !== undefined) {
            setSelectedAgentSkills([]);
            return;
        }
        if (session.messages.length === 0 || hydratedSessionSkillsRef.current.has(activeChatId)) {
            setSelectedAgentSkills([]);
            return;
        }
        hydratedSessionSkillsRef.current.add(activeChatId);
        let cancelled = false;
        void getAgentSessionSkills(activeChatId)
            .then((skills) => {
                if (cancelled) return;
                setSelectedAgentSkills(skills || []);
                if (skills?.length) {
                    const primary = skills.find((item) => item.skillMode !== "rule") || skills[0];
                    handleAssistantSessionsChange(
                        chatSessions.map((item) =>
                            item.id === activeChatId
                                ? {
                                      ...item,
                                      skillIds: skills.map((s) => String(s.id)),
                                      skillId: primary ? String(primary.id) : undefined,
                                      skillName: primary?.name,
                                  }
                                : item,
                        ),
                        activeChatId,
                    );
                }
            })
            .catch(() => {
                if (!cancelled) setSelectedAgentSkills([]);
            });
        return () => {
            cancelled = true;
        };
    }, [activeChatId, agentSkillOptions, chatSessions, handleAssistantSessionsChange]);

    const handleAgentSkillsChange = useCallback(
        (nextSkills: SkillOption[]) => {
            setSelectedAgentSkills(nextSkills);
            if (!activeChatId) return;
            const primary = nextSkills.find((item) => item.skillMode !== "rule") || nextSkills[0];
            const nextSkillIds = nextSkills.map((item) => String(item.id));
            const targetSession = chatSessions.find((item) => item.id === activeChatId);
            if (targetSession) {
                handleAssistantSessionsChange(
                    chatSessions.map((item) =>
                        item.id === activeChatId
                            ? {
                                  ...item,
                                  skillIds: nextSkillIds,
                                  skillId: primary ? String(primary.id) : undefined,
                                  skillName: primary?.name,
                              }
                            : item,
                    ),
                    activeChatId,
                );
            }
            if (targetSession && targetSession.messages.length > 0) {
                void updateAgentSessionSkills({
                    sessionId: activeChatId,
                    entrySource: "canvas",
                    skillIds: nextSkills.map((item) => item.id),
                }).catch(() => undefined);
            }
        },
        [activeChatId, chatSessions, handleAssistantSessionsChange],
    );

    const dispatchCanvasAgentPrompt = useCallback(
        async (
            text: string,
            references: CanvasAssistantReference[] = [],
            _generationStyleIds: number[] = [],
            generationStyles: Array<{ id: number; name: string; generationType: "image" | "video" }> = [],
            agentText = text,
            skillIdOverride?: string,
            skillIdsOverride?: string[],
        ) => {
            const workflowSelected = selectedAgentSkills.find((item) => item.skillMode !== "rule");
            const effectiveSkillIds = skillIdsOverride ?? selectedAgentSkills.map((item) => String(item.id));
            const effectiveWorkflowId = skillIdOverride ?? (workflowSelected ? String(workflowSelected.id) : undefined);
            if (agentRunning || agentQueued) {
                setQueuedAgentPrompts((current) => [
                    ...current,
                    {
                        id: nanoid(),
                        text,
                        agentText,
                        references,
                        generationStyleIds: _generationStyleIds,
                        generationStyles,
                        skillId: effectiveWorkflowId,
                        skillIds: effectiveSkillIds,
                    },
                ]);
                return;
            }
            const now = new Date().toISOString();
            const sessionId = activeChatId || nanoid();
            const userMessage: CanvasAssistantMessage = { id: nanoid(), role: "user", text, references, generationStyles };
            const history = buildAgentChatHistory(activeSessionMessages);
            activeAgentSessionIdRef.current = sessionId;
            activeAgentAssistantMessageIdRef.current = null;
            activePlanMessageIdRef.current = null;
            activeAgentStepsRef.current = [];
            setActiveAgentSteps([]);
            setPendingAgentApproval(null);
            setPendingQuestion(null);
            setQuestionSubmitting(false);
            resetLiveTimeline();
            resetTextStream(false);
            resetThinkings();
            setAgentRunning(false);
            setAgentQueued(true);

            if (!activeChatId) {
                const newSession: CanvasAssistantSession = {
                    id: sessionId,
                    title: text.slice(0, 30) || translate("canvas.newConversation"),
                    messages: [userMessage],
                    createdAt: now,
                    updatedAt: now,
                    skillId: effectiveWorkflowId,
                    skillIds: effectiveSkillIds,
                    skillName: workflowSelected?.name || selectedAgentSkills[0]?.name,
                };
                handleAssistantSessionsChange([...chatSessions, newSession], sessionId);
            } else {
                appendAssistantMessage(sessionId, userMessage);
            }

            try {
                agentTaskCreatedNodeIdsRef.current = [];
                agentTaskPreservedNodeIdsRef.current = [];
                const reconciledVideo = reconcileVideoSettingsForModel(canvasEffectiveConfig, resolvedCanvasVideoModel);
                const effectiveVideoMode = reconciledVideo.videoGenerationMode || config.videoGenerationMode;
                const effectiveVideoResolution = reconciledVideo.vquality || config.vquality || "720p";
                const effectiveVideoSeconds = reconciledVideo.videoSeconds || config.videoSeconds || "5";
                const selectedVideoModelConfig = readVideoModelConfiguration(canvasEffectiveConfig, resolvedCanvasVideoModel);
                const selectedVideoConstraints = selectedVideoModelConfig?.isCustomModel
                    ? selectedVideoModelConfig.videoGenerationConstraints?.[effectiveVideoMode]
                    : undefined;
                const durationRange = selectedVideoModelConfig?.isCustomModel ? readVideoModeDurationRange(selectedVideoConstraints) : {
                    min: selectedVideoModelConfig?.videoBillingConfiguration?.minimumDurationSeconds,
                    max: resolveBillingMaximumDurationSeconds(selectedVideoModelConfig?.videoBillingConfiguration),
                };
                const minDurationSeconds = durationRange?.min;
                const maxDurationSeconds = durationRange?.max;
                const supportedRatios = selectedVideoConstraints?.supportedAspectRatios;
                const resolvedAgentSize =
                    reconciledVideo.size ||
                    (supportedRatios?.length && config.size && !supportedRatios.includes(config.size)
                        ? supportedRatios[0]
                        : config.size || "16:9");
                const videoModelCapabilities =
                    minDurationSeconds || maxDurationSeconds || supportedRatios?.length
                        ? {
                              ...(minDurationSeconds ? { minDurationSeconds } : {}),
                              ...(maxDurationSeconds ? { maxDurationSeconds } : {}),
                              ...(supportedRatios?.length ? { supportedAspectRatios: supportedRatios } : {}),
                          }
                        : undefined;
                const submitted = await sendAgentMessage(
                    agentText,
                    references.map((reference) => ({ title: reference.title, text: reference.text || "" })),
                    canvasEffectiveConfig.agentModel || undefined,
                    history,
                    {
                        image: generationStyles.filter((style) => style.generationType === "image").map((style) => style.id),
                        video: generationStyles.filter((style) => style.generationType === "video").map((style) => style.id),
                    },
                    {
                        size: resolvedAgentSize,
                        resolution: effectiveVideoResolution,
                        quality: String(effectiveVideoResolution).includes("1080") || String(effectiveVideoResolution).includes("1088") || String(effectiveVideoResolution).includes("1440")
                            ? "high"
                            : String(effectiveVideoResolution).includes("480")
                              ? "low"
                              : "medium",
                        count: normalizeVideoGenerationCount(config.canvasVideoCount),
                        seconds: effectiveVideoSeconds,
                        watermark: String(config.videoWatermark).toLowerCase() === "true",
                        videoGenerationMode: effectiveVideoMode,
                        imageModel: resolvedCanvasImageModel || undefined,
                        imageResolution: resolveSupportedImageResolution(
                            canvasEffectiveConfig.modelCosts,
                            resolvedCanvasImageModel,
                            config.imageResolution || "2K",
                        ),
                        imageQuality: config.quality || "medium",
                        videoModel: resolvedCanvasVideoModel || undefined,
                        textModel: canvasEffectiveConfig.agentModel || resolvedCanvasTextModel || undefined,
                    },
                    effectiveWorkflowId,
                    "agent",
                    videoModelCapabilities,
                    effectiveSkillIds,
                );
                if (!submitted) {
                    setAgentRunning(false);
                    setAgentQueued(false);
                    appendAssistantMessage(sessionId, { id: nanoid(), role: "error", title: translate("canvas.operationFailed"), text: translate("canvas.previousCanvasAgentTaskIsStillRunningWaitFor") });
                }
            } catch (error) {
                resetThinkings();
                appendAssistantMessage(sessionId, { id: nanoid(), role: "error", title: translate("canvas.operationFailed"), text: error instanceof Error ? error.message : translate("canvas.operationFailed") });
                setAgentRunning(false);
                setAgentQueued(false);
            }
        },
        [
            activeChatId,
            activeSessionMessages,
            agentQueued,
            agentRunning,
            appendAssistantMessage,
            chatSessions,
            canvasEffectiveConfig,
            config.canvasVideoCount,
            config.size,
            config.videoGenerationMode,
            config.videoSeconds,
            config.videoWatermark,
            config.vquality,
            handleAssistantSessionsChange,
            resetTextStream,
            resetThinkings,
            resolvedCanvasImageModel,
            resolvedCanvasVideoModel,
            selectedAgentSkills,
            sendAgentMessage,
        ],
    );

    const dispatchCanvasAgentPromptRef = useRef(dispatchCanvasAgentPrompt);
    dispatchCanvasAgentPromptRef.current = dispatchCanvasAgentPrompt;

    const handleSubmitAgentQuestion = useCallback(
        async (
            answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>,
            skipped: boolean,
        ) => {
            if (!pendingQuestion || !activeChatId || questionSubmitting) return;
            const currentQuestion = pendingQuestion;
            const targetSessionId = activeAgentSessionIdRef.current || activeChatId;
            const workflowSelected = selectedAgentSkills.find((item) => item.skillMode !== "rule");
            setQuestionSubmitting(true);
            activeAgentSessionIdRef.current = targetSessionId;
            try {
                const reconciledVideo = reconcileVideoSettingsForModel(canvasEffectiveConfig, resolvedCanvasVideoModel);
                await submitAgentQuestionAnswersAction({
                    sessionId: targetSessionId,
                    callId: currentQuestion.callId,
                    skipped,
                    answers,
                    creationSettings: {
                        model: canvasEffectiveConfig.agentModel || undefined,
                        size: reconciledVideo.size || config.size || "16:9",
                        resolution: reconciledVideo.vquality || config.vquality || "720p",
                        seconds: reconciledVideo.videoSeconds || config.videoSeconds || "5",
                        watermark: String(config.videoWatermark).toLowerCase() === "true",
                        videoGenerationMode: reconciledVideo.videoGenerationMode || config.videoGenerationMode,
                        imageModel: resolvedCanvasImageModel || undefined,
                        imageResolution: resolveSupportedImageResolution(
                            canvasEffectiveConfig.modelCosts,
                            resolvedCanvasImageModel,
                            config.imageResolution || "2K",
                        ),
                        imageQuality: config.quality || "medium",
                        videoModel: resolvedCanvasVideoModel || undefined,
                        textModel: canvasEffectiveConfig.agentModel || resolvedCanvasTextModel || undefined,
                    },
                    skillId: workflowSelected ? String(workflowSelected.id) : undefined,
                    skillIds: selectedAgentSkills.map((item) => String(item.id)),
                });
                const answeredItem = buildAnsweredAskUserTimelineItem(currentQuestion, answers, skipped, Date.now());
                upsertLiveTimelineItem(answeredItem.id, () => answeredItem);
                setPendingQuestion(null);
                setAgentQueued(true);
            } catch (error) {
                setAgentRunning(false);
                setAgentQueued(false);
                message.error(error instanceof Error ? error.message : "提交确认回答失败");
            } finally {
                setQuestionSubmitting(false);
            }
        },
        [
            activeChatId,
            canvasEffectiveConfig,
            config.imageResolution,
            config.quality,
            config.size,
            config.videoGenerationMode,
            config.videoSeconds,
            config.videoWatermark,
            config.vquality,
            message,
            pendingQuestion,
            questionSubmitting,
            resolvedCanvasImageModel,
            resolvedCanvasVideoModel,
            selectedAgentSkills,
            submitAgentQuestionAnswersAction,
            upsertLiveTimelineItem,
        ],
    );

    // 当前 Agent 任务结束后自动弹出并执行队列中的下一条用户指令。
    useEffect(() => {
        if (agentRunning || agentQueued || queuedAgentPrompts.length === 0) return;
        const [nextPrompt, ...rest] = queuedAgentPrompts;
        setQueuedAgentPrompts(rest);
        void dispatchCanvasAgentPromptRef.current(
            nextPrompt.text,
            nextPrompt.references,
            nextPrompt.generationStyleIds,
            nextPrompt.generationStyles,
            nextPrompt.agentText,
            nextPrompt.skillId,
            nextPrompt.skillIds,
        );
    }, [agentQueued, agentRunning, queuedAgentPrompts]);

    const handleSettingGraphGenerate = useCallback(
        async (nodeId: string, prompt: string, skill: CanvasSettingGraphSkillSnapshot) => {
            if (agentRunning || agentQueued) {
                message.warning(translate("canvas.canvasAgentIsBusyWaitForCompletion"));
                return;
            }
            const effectivePrompt = resolveNodeGenerationPrompt(nodeId, nodesRef.current, connectionsRef.current, prompt, true, { assets: useAssetStore.getState().assets });
            if (!effectivePrompt) {
                message.warning(translate("canvas.enterAGenerationDescriptionOrConnectAnUpstreamNode"));
                return;
            }
            const sessionId = activeChatId || nanoid();
            activeAgentSessionIdRef.current = sessionId;
            activeAgentAssistantMessageIdRef.current = null;
            activePlanMessageIdRef.current = null;
            resetThinkings();
            resetTextStream(false);
            setAgentQueued(true);
            // 设定图走主Agent，节点自身不会有进度，必须把助手面板打开，用户才能看到排队/生成和停止。
            setAssistantMounted(true);
            const userMessage: CanvasAssistantMessage = { id: nanoid(), role: "user", text: effectivePrompt };
            if (!activeChatId) {
                const now = new Date().toISOString();
                handleAssistantSessionsChange([{ id: sessionId, title: translate("canvas.referenceSheet_2f7eb9", { value0: skill.name }), messages: [userMessage], createdAt: now, updatedAt: now }], sessionId);
            } else {
                appendAssistantMessage(sessionId, userMessage);
            }
            try {
                agentTaskCreatedNodeIdsRef.current = [];
                agentTaskPreservedNodeIdsRef.current = [];
                const submitted = await sendAgentMessage(
                    effectivePrompt,
                    [],
                    config.agentModel || undefined,
                    buildAgentChatHistory(activeSessionMessages),
                    undefined,
                    {
                        size: skill.aspectRatio || "16:9",
                        resolution: config.imageResolution || undefined,
                        quality: config.quality || undefined,
                        // 设定图节点始终只生成一张，避免沿用画布批量生成数量。
                        count: 1,
                        settingGraphNodeId: nodeId,
                        settingGraphSkillSnapshot: skill,
                    },
                    String(skill.id),
                );
                if (!submitted) {
                    setAgentQueued(false);
                    setAgentRunning(false);
                    message.warning(translate("canvas.previousCanvasAgentTaskIsStillRunningWaitFor"));
                }
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.referenceSheetGenerationFailed"));
                setAgentQueued(false);
                setAgentRunning(false);
            }
        },
        [
            activeChatId,
            activeSessionMessages,
            agentQueued,
            agentRunning,
            appendAssistantMessage,
            config.agentModel,
            config.canvasImageCount,
            config.count,
            config.imageResolution,
            config.quality,
            config.size,
            handleAssistantSessionsChange,
            message,
            resetTextStream,
            resetThinkings,
            sendAgentMessage,
        ],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentDocumentTitle || translate("canvas.untitledCanvas"));
        setTitleEditing(true);
    }, [currentDocumentTitle]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameDocument(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameDocument, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const handleGenerateNode = useCallback(
        async (
            nodeId: string,
            mode: CanvasNodeGenerationMode,
            prompt: string,
            recovery = false,
            externalSignal?: AbortSignal,
            styleContext?: { ids?: number[]; snapshots?: GenerationStyleSnapshot[] },
            generationOptions?: {
                imageCount?: number;
                requestPrompt?: string;
                editSource?: Pick<UploadedImage, "url" | "storageKey" | "mimeType" | "objectStorage"> & { name?: string };
                preserveSelectionAndViewport?: boolean;
                skipReferenceUploadPrompt?: boolean;
                preparedReferences?: PreparedBatchReferences;
                silentValidationToast?: boolean;
            },
        ): Promise<CanvasAgentToolResult> => {
            if (recovery) {
                const retryNode = nodesRef.current.find((node) => node.id === nodeId);
                if (!retryNode) return failedCanvasGenerationResult(nodeId, canvasError("invalid_parameter", translate("canvas.generationNodeNotFound", { value0: nodeId }), "nodeId"));
                const retry = retryNodeRef.current;
                if (!retry) return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.canvasRetryExecutorIsNotReady")));
                return retry(retryNode, externalSignal);
            }
            if (isGenerationRunning(nodeId)) {
                return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.nodeIsGeneratingWaitForCompletion")));
            }
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            // 刷新恢复出来的节点仍在等待服务端任务结果，避免接续工具调用时重复发起一次生成。
            if (sourceNode?.execution.phase === "running" && sourceNode.execution.taskId) {
                return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.nodeIsGeneratingWaitForCompletion")));
            }
            let generationConfig = buildGenerationConfig(canvasEffectiveConfig, sourceNode, mode);
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                if (!generationOptions?.silentValidationToast) showMissingAiConfig(mode);
                return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.incompleteModelConfiguration")));
            }

            const sourceTextContent = sourceNode && isTextNode(sourceNode) ? sourceNode.content.text.trim() : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            let generationContext: Awaited<ReturnType<typeof hydrateNodeGenerationContext>>;
            try {
                const liveAssets = useAssetStore.getState().assets;
                generationContext = await hydrateNodeGenerationContext(
                    buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? `请根据要求修改以下文本。\n\n原文：\n${sourceTextContent}\n\n修改要求：\n${prompt}` : prompt, {
                        assets: liveAssets,
                        supportsAudioInput: sourceNode ? videoNodeSupportsAudio(sourceNode) : false,
                    }),
                    mode,
                );
            } catch (error) {
                if (isGenerationCanceled(error) || externalSignal?.aborted) return canceledCanvasGenerationResult();
                return failedCanvasGenerationResult(nodeId, readAiTaskError(error));
            }
            if (externalSignal?.aborted) return canceledCanvasGenerationResult();
            if (mode !== "video" && generationContext.referenceAudios.length) {
                if (!generationOptions?.silentValidationToast) message.error(translate("canvas.audioInputRequiresAVideoNode"));
                return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.audioInputRequiresAVideoNode")));
            }
            // 合并视频节点上手动上传/上次生成持久化的参考素材（与连线引用按地址去重）
            if (mode === "video" && sourceNode && isVideoNode(sourceNode)) {
                const savedReferences = await resolveVideoGenerationReferences(sourceNode.generation);
                if (savedReferences?.incomplete) {
                    if (!generationOptions?.silentValidationToast) message.error(translate("canvas.failedToRestoreReferenceUploadAgain"));
                    return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.failedToRestoreReferenceUploadAgain")));
                }
                if (savedReferences) {
                    generationContext = {
                        ...generationContext,
                        // 音频裁剪节点必须以当前直接连线为准，避免上一次生成保存的旧音频再次混入请求。
                        referenceImages: mergeUniqueReferences(generationContext.referenceImages, savedReferences.referenceImages),
                        referenceVideos: mergeUniqueReferences(generationContext.referenceVideos, savedReferences.referenceVideos),
                        referenceAudios: generationContext.referenceAudios.length ? generationContext.referenceAudios : savedReferences.referenceAudios,
                    };
                }
            }
            if (mode === "video") {
                // Agent 批量操作可能刚接入参考内容尚未触发节点同步，生成前按实际参考素材再修正一次模式。
                const referenceMode = resolveVideoGenerationMode(generationConfig.videoGenerationMode || "text-to-video", {
                    image: generationContext.referenceImages.length,
                    video: generationContext.referenceVideos.length,
                    audio: generationContext.referenceAudios.length,
                });
                if (referenceMode !== generationConfig.videoGenerationMode) generationConfig = { ...generationConfig, videoGenerationMode: referenceMode };
                if (isSingleVideoMode(generationConfig.videoGenerationMode) && generationContext.referenceVideos.length === 1) {
                    const detectedSeconds = await probeVideoDurationSeconds(generationContext.referenceVideos[0]);
                    if (detectedSeconds === null && generationConfig.videoGenerationMode === "deep-motion-capture") {
                        if (!generationOptions?.silentValidationToast) message.error(translate("generation.motionCaptureDuration"));
                        return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("generation.motionCaptureDuration")));
                    }
                    if (detectedSeconds !== null) {
                        generationConfig = { ...generationConfig, videoSeconds: String(detectedSeconds) };
                    }
                }
                const videoQuote = quoteVideoGeneration({
                    config: generationConfig,
                    model: generationConfig.model,
                    mode: generationConfig.videoGenerationMode,
                    resolution: generationConfig.vquality,
                    seconds: generationConfig.videoSeconds,
                    imageReferenceCount: generationContext.referenceImages.length,
                    videoReferenceCount: generationContext.referenceVideos.length,
                    audioReferenceCount: generationContext.referenceAudios.length,
                    taskCount: normalizeVideoGenerationCount(generationConfig.count),
                });
                if (!videoQuote.available) {
                    if (!generationOptions?.silentValidationToast) message.error(videoQuote.reason);
                    return failedCanvasGenerationResult(nodeId, canvasError("configuration", videoQuote.reason));
                }
            }
            if (mode === "image") {
                const mjVersion = resolveEvolinkMidjourneyVersion(generationConfig, generationConfig.imageModel || generationConfig.model);
                if (mjVersion) {
                    const isSettingGraphNode = Boolean(sourceNode && isImageNode(sourceNode) && sourceNode.generation.settingGraph);
                    const hasSourceRef = Boolean(generationOptions?.editSource || (sourceNode && isImageNode(sourceNode) && sourceNode.content.source));
                    const mjReferenceCount = isSettingGraphNode ? generationContext.referenceImages.length : hasSourceRef ? 1 : generationContext.referenceImages.length;
                    const mjPrompt = generationContext.prompt.trim();
                    const mjValidation = validateMidjourneyParams(mjVersion, generationConfig.midjourney, {
                        prompt: mjPrompt,
                        referenceCount: mjReferenceCount,
                    });
                    if (mjValidation.errors.length) {
                        if (!generationOptions?.silentValidationToast) message.error(mjValidation.errors[0]);
                        return failedCanvasGenerationResult(nodeId, canvasError("invalid_parameter", mjValidation.errors[0], "midjourney"));
                    }
                    if (mjValidation.warnings.length && !generationOptions?.silentValidationToast) {
                        message.warning(mjValidation.warnings[0]);
                    }
                }
            }
            // 解析参考素材和读取视频时长期间可能重复点击发送，提交前再次检查。
            if (isGenerationRunning(nodeId)) {
                return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.nodeIsGeneratingWaitForCompletion")));
            }
            setRunningNodeId(nodeId);
            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const detachExternalAbort = bindAbortSignal(externalSignal, runController);
            const motionCapture = mode === "video" && generationConfig.videoGenerationMode === "deep-motion-capture";
            const effectivePrompt = generationContext.prompt.trim();
            const apiPrompt = generationOptions?.requestPrompt?.trim() || effectivePrompt;
            const actualToolArguments = canvasActualGenerationArguments(mode, effectivePrompt || prompt, generationConfig);
            const styleIds = styleContext?.ids || [];
            const styleSnapshots = styleContext?.snapshots || [];
            if (runController.signal.aborted) {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId((current) => (current === nodeId ? null : current));
                detachExternalAbort();
                return canceledCanvasGenerationResult();
            }
            const markSourceStatus = !sourceNode || (!isImageNode(sourceNode) && !editingTextNode);
            if (markSourceStatus) {
                updateNodes((prev) => prev.map((node) => (node.id === nodeId ? applyCanvasNodeAttributes(node, { prompt, status: NODE_STATUS_LOADING, errorDetails: "" }) : node)));
            }
            if (!effectivePrompt && mode === "text") {
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId((current) => (current === nodeId ? null : current));
                detachExternalAbort();
                return failedCanvasGenerationResult(nodeId, canvasError("invalid_parameter", translate("canvas.generationPromptIsRequired"), "prompt"));
            }
            let pendingChildIds: string[] = [];

            try {
                if (mode === "image") {
                    const sourceIsImage = Boolean(sourceNode && isImageNode(sourceNode));
                    const isEmptyImageNode = Boolean(sourceNode && isImageNode(sourceNode) && !sourceNode.content.source);
                    const isSettingGraphNode = Boolean(sourceNode && isImageNode(sourceNode) && sourceNode.generation.settingGraph);
                    const settingGraphAspectRatio = sourceNode && isImageNode(sourceNode) ? sourceNode.generation.settingGraph?.aspectRatio : undefined;
                    const generationSize = isSettingGraphNode ? settingGraphAspectRatio || "16:9" : generationConfig.size;
                    const mjVersion = resolveEvolinkMidjourneyVersion(generationConfig, generationConfig.imageModel || generationConfig.model);
                    const count = isSettingGraphNode || mjVersion ? 1 : normalizeImageGenerationCount(generationOptions?.imageCount ?? generationConfig.count);
                    const originalReference =
                        sourceNode && isImageNode(sourceNode) && sourceNode.content.source
                            ? [
                                  {
                                      id: sourceNode.id,
                                      name: `${sourceNode.title || sourceNode.id}.png`,
                                      type: sourceNode.content.mimeType || "image/png",
                                      dataUrl: sourceNode.content.source,
                                      storageKey: sourceNode.content.storageKey,
                                      objectStorage: sourceNode.content.objectStorage,
                                  },
                              ]
                            : [];
                    const markedSource = generationOptions?.editSource;
                    const sourceReference = markedSource
                        ? [
                              {
                                  id: sourceNode?.id || "repaint",
                                  name: markedSource.name || "repaint.png",
                                  type: markedSource.mimeType || "image/png",
                                  dataUrl: markedSource.url,
                                  storageKey: markedSource.storageKey,
                                  objectStorage: markedSource.objectStorage,
                              },
                          ]
                        : originalReference;
                    // 设定图节点始终使用上游引用作为参考图，不能把节点自身上一次结果再次作为参考图。
                    const referenceImages = isSettingGraphNode ? generationContext.referenceImages : sourceReference.length ? sourceReference : generationContext.referenceImages;
                    const storedReferences = markedSource && originalReference.length ? originalReference : referenceImages;
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationAttributes = buildImageGenerationAttributes(generationType, { ...generationConfig, size: generationSize }, count, storedReferences, styleIds, styleSnapshots);
                    const parentConfig = sourceNode?.frame || getCanvasNodeTemplate(sourceIsImage ? "image" : "text");
                    const imageConfig = getCanvasNodeTemplate("image");
                    const childSize = generationNodeSize("image", generationSize);
                    const parentPosition = sourceNode?.frame.position || { x: 0, y: 0 };
                    const gap = 144;
                    const rowGap = 54;
                    // 设定图节点和空图片节点都原地生成，避免重复创建新的图片节点。
                    const reuseImageNode = isEmptyImageNode || isSettingGraphNode;
                    const rootId = reuseImageNode ? nodeId : `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                    const childIds = count > 1 ? Array.from({ length: count }, () => `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    pendingChildIds = reuseImageNode ? childIds : [rootId, ...childIds];
                    // 批次根节点展示任务信息，只有实际出图的节点使用模型比例。
                    const rootSize = count > 1
                        ? { width: IMAGE_GENERATION_NODE_WIDTH, height: IMAGE_GENERATION_NODE_HEIGHT }
                        : reuseImageNode ? generationNodeSize("image", generationSize, sourceNode?.frame) : childSize;
                    const preferredRootPosition = reuseImageNode && sourceNode
                        ? centeredNodeFrame(sourceNode.frame, rootSize).position
                        : { x: parentPosition.x + parentConfig.width + gap, y: parentPosition.y + (parentConfig.height - rootSize.height) / 2 };
                    const occupiedNodes = reuseImageNode ? nodesRef.current.filter((node) => node.id !== nodeId) : nodesRef.current;
                    const rootPosition = reuseImageNode ? preferredRootPosition : findNonOverlappingCanvasNodePosition(occupiedNodes, preferredRootPosition, rootSize.width, rootSize.height);
                    const rootNode = updateCanvasNodeFrame(
                        {
                            ...createCanvasNode(
                                "image",
                                { x: 0, y: 0 },
                                {
                                    prompt: effectivePrompt,
                                    status: NODE_STATUS_LOADING,
                                    isBatchRoot: count > 1,
                                    batchChildIds: childIds,
                                    batchUsesReferenceImages: referenceImages.length > 0,
                                    ...(isSettingGraphNode && sourceNode && isImageNode(sourceNode) && sourceNode.generation.settingGraph ? { settingGraph: sourceNode.generation.settingGraph } : {}),
                                    ...generationAttributes,
                                    imageBatchExpanded: count > 1,
                                },
                            ),
                            id: rootId,
                            title: isSettingGraphNode && sourceNode ? sourceNode.title : count > 1 ? translate("canvas.imageGeneration") : effectivePrompt.slice(0, 32) || translate("canvas.generateImage_71c9cf"),
                        },
                        { position: rootPosition, ...rootSize },
                    );
                    const colCount = 2;
                    const rowCount = Math.ceil(count / colCount);
                    const childNodes: CanvasDomainNode[] = [];
                    childIds.forEach((id, index) => {
                        const col = Math.floor(index / rowCount);
                        const row = index % rowCount;
                        const preferredPosition = {
                            x: rootNode.frame.position.x + rootNode.frame.width + 180 + col * (childSize.width + 54),
                            y: rootNode.frame.position.y + row * (childSize.height + rowGap),
                        };
                        const position = findNonOverlappingCanvasNodePosition([...occupiedNodes, rootNode, ...childNodes], preferredPosition, childSize.width, childSize.height);
                        childNodes.push(
                            updateCanvasNodeFrame(
                                {
                                    ...createCanvasNode("image", { x: 0, y: 0 }, { prompt: effectivePrompt, status: NODE_STATUS_LOADING, batchRootId: rootId, ...generationAttributes }),
                                    id,
                                    title: `${index + 1}/${count}`,
                                },
                                { position, ...childSize },
                            ),
                        );
                    });
                    const batchConnections = [...(reuseImageNode ? [] : [createRightToLeftConnection(nodeId, rootId)]), ...childIds.map((childId) => createRightToLeftConnection(rootId, childId))];

                    updateNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? reuseImageNode
                                    ? rootNode
                                    : sourceIsImage
                                      ? updateCanvasNodeExecution(node, { phase: "succeeded", errorMessage: "" })
                                      : replaceCanvasNodeWithText(node, prompt, prompt.slice(0, 32) || translate("canvas.prompt"), "succeeded")
                                : node,
                        ),
                        ...(reuseImageNode ? [] : [rootNode]),
                        ...childNodes,
                    ]);
                    if (!generationOptions?.preserveSelectionAndViewport) {
                        requestFocusNodes(reuseImageNode ? [nodeId] : [rootId, ...childIds]);
                    }
                    updateConnections((prev) => [...prev, ...batchConnections]);
                    if (!generationOptions?.preserveSelectionAndViewport) {
                        setSelectedNodeIds(new Set([nodeId]));
                        setSelectedConnectionId(null);
                        setDialogNodeId(nodeId);
                    }

                    const controller = runController;
                    targetIds.forEach((targetId) => startGenerationRequest(targetId, nodeId, nodeId, controller));
                    if (count > 1) startGenerationRequest(rootId, nodeId, nodeId, controller);
                    const outcomes = await Promise.all(
                        targetIds.map(async (targetId): Promise<CanvasNodeGenerationOutcome> => {
                            try {
                                // 任务号写回节点，刷新后可以按任务号续订进度。
                                const markTaskCreated = (taskId: string) =>
                                    updateNodes((prev) => prev.map((node) => (node.id === targetId ? updateCanvasNodeExecution(node, { taskId }) : node)));
                                const updateTargetProgress = (progress: number) => {
                                    if (!controller.signal.aborted) {
                                        updateNodes((prev) => prev.map((node) => (node.id === targetId ? updateCanvasNodeExecution(node, { progress }) : node)));
                                    }
                                };
                                const generationRequest = referenceImages.length
                                    ? requestEdit({ ...generationConfig, size: generationSize, count: "1" }, apiPrompt, referenceImages, undefined, "canvas", {
                                          signal: controller.signal,
                                          generationStyleIds: styleSnapshots.length ? undefined : styleIds,
                                          generationStyleSnapshots: styleSnapshots.length ? styleSnapshots : undefined,
                                          onTaskCreated: markTaskCreated,
                                          onProgress: updateTargetProgress,
                                      })
                                    : requestGeneration({ ...generationConfig, size: generationSize, count: "1" }, apiPrompt, "canvas", {
                                          signal: controller.signal,
                                          generationStyleIds: styleSnapshots.length ? undefined : styleIds,
                                          generationStyleSnapshots: styleSnapshots.length ? styleSnapshots : undefined,
                                          onTaskCreated: markTaskCreated,
                                          onProgress: updateTargetProgress,
                                      });
                                const generatedImages = await generationRequest;
                                if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                                if (!generatedImages.length) {
                                    throw new Error(translate("generation.imageTaskCompletedWithoutImages"));
                                }
                                if (generatedImages.length === 1) {
                                    const image = generatedImages[0];
                                    const completedStyleSnapshots = image.generationStyleSnapshots?.length ? image.generationStyleSnapshots : styleSnapshots;
                                    const uploaded = await reuseOrUploadImage(image);
                                    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                                    const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                                    updateNodes((currentNodes) =>
                                        applyGeneratedImageToBatchNodes(currentNodes, {
                                            rootId,
                                            targetId,
                                            attributes: {
                                                ...imageAttributes(uploaded),
                                                generationStyleIds: styleIds,
                                                generationStyleSnapshots: completedStyleSnapshots,
                                            },
                                            ...imageSize,
                                        }),
                                    );
                                    return { nodeId: targetId, chargedCredits: image.chargedCredits };
                                }

                                const uploadResults = await mapWithConcurrency(generatedImages, 4, async (item): Promise<{ item: typeof item; uploaded: UploadedImage } | null> => {
                                    try {
                                        const uploaded = await reuseOrUploadImage(item);
                                        return { item, uploaded };
                                    } catch (uploadError) {
                                        console.warn("[Midjourney] 批量图片转存失败，尝试回退远程地址", uploadError);
                                        const fallbackUrl = item.objectStorage?.url || (item.dataUrl && /^https?:\/\//i.test(item.dataUrl) ? item.dataUrl : "");
                                        if (!fallbackUrl) return null;
                                        return {
                                            item,
                                            uploaded: {
                                                url: fallbackUrl,
                                                storageKey: item.storageKey || "",
                                                width: item.width && item.width > 0 ? item.width : imageConfig.width,
                                                height: item.height && item.height > 0 ? item.height : imageConfig.height,
                                                bytes: item.bytes ?? 0,
                                                mimeType: item.mimeType || "image/png",
                                                ...(item.objectStorage ? { objectStorage: item.objectStorage } : {}),
                                            },
                                        };
                                    }
                                });
                                if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                                const usableResults = uploadResults.filter((entry): entry is { item: (typeof generatedImages)[number]; uploaded: UploadedImage } => entry !== null);
                                const failedUploadCount = generatedImages.length - usableResults.length;
                                if (!usableResults.length) {
                                    throw new Error(translate("generation.imageTaskCompletedWithoutImages"));
                                }
                                if (failedUploadCount > 0) {
                                    message.warning(translate("generation.mjPartialUploadFailed", { value0: failedUploadCount }));
                                }
                                const totalChargedCredits = generatedImages.reduce<string | undefined>((sum, item) => {
                                    if (!item.chargedCredits) return sum;
                                    return creditText((sum ? creditAmount(sum) : creditAmount(0)).add(creditAmount(item.chargedCredits)));
                                }, undefined);
                                const batchItems = usableResults.map(({ item, uploaded }) => {
                                    const completedStyleSnapshots = item.generationStyleSnapshots?.length ? item.generationStyleSnapshots : styleSnapshots;
                                    const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                                    return {
                                        attributes: {
                                            ...imageAttributes(uploaded),
                                            generationStyleIds: styleIds,
                                            generationStyleSnapshots: completedStyleSnapshots,
                                        },
                                        ...imageSize,
                                    };
                                });

                                if (count === 1) {
                                    const expandedChildIds = batchItems.map((_, index) => `image-${index}-${nanoid(8)}`);
                                    updateNodes((currentNodes) =>
                                        expandSingleNodeIntoImageBatch(currentNodes, {
                                            rootId,
                                            rootSize: { width: IMAGE_GENERATION_NODE_WIDTH, height: IMAGE_GENERATION_NODE_HEIGHT },
                                            childIds: expandedChildIds,
                                            title: isSettingGraphNode && sourceNode ? sourceNode.title : translate("canvas.imageGeneration"),
                                            prompt: effectivePrompt,
                                            generationAttributes,
                                            batchUsesReferenceImages: referenceImages.length > 0,
                                            images: batchItems,
                                        }).nodes,
                                    );
                                    updateConnections((prev) => [
                                        ...prev,
                                        ...expandedChildIds.map((childId) => createRightToLeftConnection(rootId, childId)),
                                    ]);
                                    return { nodeId: rootId, chargedCredits: totalChargedCredits };
                                }

                                const [firstBatchItem, ...extraBatchItems] = batchItems;
                                const extraChildIds = extraBatchItems.map((_, index) => `image-${index}-${nanoid(8)}`);
                                updateNodes((currentNodes) => {
                                    const withFirst = applyGeneratedImageToBatchNodes(currentNodes, {
                                        rootId,
                                        targetId,
                                        attributes: firstBatchItem.attributes,
                                        width: firstBatchItem.width,
                                        height: firstBatchItem.height,
                                    });
                                    return appendExtraImagesToBatch(withFirst, {
                                        rootId,
                                        extraChildIds,
                                        prompt: effectivePrompt,
                                        generationAttributes,
                                        images: extraBatchItems,
                                    }).nodes;
                                });
                                updateConnections((prev) => [
                                    ...prev,
                                    ...extraChildIds.map((childId) => createRightToLeftConnection(rootId, childId)),
                                ]);
                                return { nodeId: targetId, chargedCredits: totalChargedCredits };
                            } catch (error) {
                                if (isGenerationCanceled(error)) {
                                    updateNodes((prev) =>
                                        synchronizeImageBatchRootExecution(
                                            prev.map((node) => (node.id === targetId ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)),
                                            rootId,
                                        ),
                                    );
                                    return { nodeId: targetId, canceled: true };
                                }
                                const structuredError = readAiTaskError(error);
                                updateNodes((prev) =>
                                    synchronizeImageBatchRootExecution(
                                        prev.map((node) => (node.id === targetId ? updateCanvasNodeExecution(node, { phase: "failed", errorMessage: structuredError.message }) : node)),
                                        rootId,
                                    ),
                                );
                                return { nodeId: targetId, error: structuredError };
                            } finally {
                                finishGenerationRequest(targetId, controller);
                            }
                        }),
                    );
                    if (count > 1) finishGenerationRequest(rootId, controller);
                    if (controller.signal.aborted) {
                        return canceledCanvasGenerationResult();
                    }
                    const successfulOutcomes = outcomes.filter((outcome) => !outcome.error && !outcome.canceled);
                    const successfulNodeIds = successfulOutcomes.map((outcome) => outcome.nodeId);
                    const totalCharged = successfulOutcomes.reduce(
                        (sum, outcome) => (outcome.chargedCredits ? sum.add(creditAmount(outcome.chargedCredits)) : sum),
                        creditAmount(0),
                    );
                    const failures = outcomes.filter((outcome): outcome is CanvasNodeGenerationFailure => Boolean(outcome.error));
                    if (failures.some((failure) => !isInsufficientCreditsError(failure.error))) message.error(successfulNodeIds.length ? translate("canvas.someImagesFailed") : translate("canvas.allImagesFailed"));
                    return canvasGenerationResult(
                        successfulNodeIds,
                        failures,
                        actualToolArguments,
                        totalCharged.gt(0) ? creditText(totalCharged) : undefined,
                    );
                }

                if (mode === "video") {
                    const count = normalizeVideoGenerationCount(generationConfig.count);
                    let referenceImages: ReferenceImage[] | null;
                    let referenceAudios: ReferenceAudio[] | null;
                    if (generationOptions?.preparedReferences) {
                        referenceImages = generationOptions.preparedReferences.referenceImages;
                        referenceAudios = generationOptions.preparedReferences.referenceAudios;
                    } else if (generationOptions?.skipReferenceUploadPrompt) {
                        const hasMissingImages = findMissingReferenceObjectStorageImages(generationContext.referenceImages).length > 0;
                        const hasMissingAudios = findMissingReferenceObjectStorageAudios(generationContext.referenceAudios).length > 0;
                        if (hasMissingImages || hasMissingAudios) {
                            if (markSourceStatus) updateNodes((prev) => prev.map((node) => (node.id === nodeId ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
                            return failedCanvasGenerationResult(nodeId, canvasError("configuration", translate("canvas.batchExecuteSkippedReferenceNotReady")));
                        }
                        referenceImages = generationContext.referenceImages;
                        referenceAudios = generationContext.referenceAudios;
                    } else {
                        referenceImages = await ensureVideoReferenceImagesObjectStorage(generationContext.referenceImages);
                        if (!referenceImages) {
                            if (markSourceStatus) updateNodes((prev) => prev.map((node) => (node.id === nodeId ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
                            return canceledCanvasGenerationResult();
                        }
                        referenceAudios = await ensureVideoReferenceAudiosObjectStorage(generationContext.referenceAudios);
                        if (!referenceAudios) {
                            if (markSourceStatus) updateNodes((prev) => prev.map((node) => (node.id === nodeId ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
                            return canceledCanvasGenerationResult();
                        }
                    }
                    if (runController.signal.aborted) return canceledCanvasGenerationResult();
                    const videoGenerationContext = { ...generationContext, referenceImages, referenceAudios };
                    const isEmptyVideoNode = Boolean(sourceNode && isVideoNode(sourceNode) && !sourceNode.content.source);
                    const videoRatio = isSingleVideoMode(generationConfig.videoGenerationMode) ? videoGenerationContext.referenceVideos[0] : generationConfig.size;
                    const spec = generationNodeSize("video", videoRatio, isEmptyVideoNode ? sourceNode?.frame : undefined);
                    const parent = isEmptyVideoNode && sourceNode ? centeredNodeFrame(sourceNode.frame, spec) : sourceNode?.frame;
                    const videoIds = Array.from({ length: count }, (_, index) => (isEmptyVideoNode && index === 0 ? nodeId : nanoid()));
                    const additionalOffset = isEmptyVideoNode ? 1 : 0;
                    const occupiedVideoNodes = isEmptyVideoNode ? nodesRef.current.filter((node) => node.id !== nodeId) : nodesRef.current;
                    const placedVideoNodes: CanvasDomainNode[] = [];
                    const videoNodes = videoIds.map((videoId, index) => {
                        const additionalIndex = index - additionalOffset;
                        const column = Math.max(0, additionalIndex % 2);
                        const row = Math.max(0, Math.floor(additionalIndex / 2));
                        const preferredVideoPosition =
                            isEmptyVideoNode && index === 0 && parent
                                ? parent.position
                                : {
                                      x: (parent?.position.x || 0) + (parent?.width || spec.width) + CONNECTED_NODE_GAP + column * (spec.width + 54),
                                      y: (parent?.position.y || 0) + row * (spec.height + 54),
                                  };
                        const videoPosition = isEmptyVideoNode && index === 0 ? preferredVideoPosition : findNonOverlappingCanvasNodePosition([...occupiedVideoNodes, ...placedVideoNodes], preferredVideoPosition, spec.width, spec.height);
                        const videoNode = updateCanvasNodeFrame(
                            {
                                ...createCanvasNode(
                                    "video",
                                    { x: 0, y: 0 },
                                    {
                                        prompt: effectivePrompt,
                                        status: NODE_STATUS_LOADING,
                                        model: generationConfig.model,
                                        size: generationConfig.size,
                                        seconds: generationConfig.videoSeconds,
                                        vquality: generationConfig.vquality,
                                        videoGenerationMode: generationConfig.videoGenerationMode,
                                        watermark: generationConfig.videoWatermark,
                                        count: 1,
                                        ...generationVideoReferenceAttributes(videoGenerationContext),
                                        generationStyleIds: styleIds,
                                        generationStyleSnapshots: styleSnapshots,
                                    },
                                ),
                                id: videoId,
                                title: motionCapture ? translate("generation.deepMotionCapture") : count > 1 ? `${index + 1}/${count}` : effectivePrompt.slice(0, 32) || translate("canvas.generateVideo_56e566"),
                            },
                            { position: videoPosition, ...spec },
                        );
                        placedVideoNodes.push(videoNode);
                        return videoNode;
                    });
                    pendingChildIds = isEmptyVideoNode ? videoIds.slice(1) : videoIds;
                    updateNodes((prev) => [...prev.map((node) => (node.id === nodeId ? (isEmptyVideoNode ? videoNodes[0] : updateCanvasNodeExecution(node, { phase: "succeeded" })) : node)), ...videoNodes.slice(isEmptyVideoNode ? 1 : 0)]);
                    if (!generationOptions?.preserveSelectionAndViewport) requestFocusNodes(videoIds);
                    const connectionTargets = isEmptyVideoNode ? videoIds.slice(1) : videoIds;
                    if (connectionTargets.length) updateConnections((prev) => [...prev, ...connectionTargets.map((videoId) => createRightToLeftConnection(nodeId, videoId))]);
                    videoIds.filter((videoId) => videoId !== nodeId).forEach((videoId) => startGenerationRequest(videoId, nodeId, nodeId, runController));

                    const outcomes = await Promise.all(
                        videoIds.map(async (videoId): Promise<CanvasNodeGenerationOutcome> => {
                            try {
                                const generatedVideo = await requestVideoGeneration({ ...generationConfig, count: "1" }, effectivePrompt, videoGenerationContext.referenceImages, videoGenerationContext.referenceVideos, "canvas", {
                                    audioReferences: videoGenerationContext.referenceAudios,
                                    signal: runController.signal,
                                    generationStyleIds: styleSnapshots.length ? undefined : styleIds,
                                    generationStyleSnapshots: styleSnapshots.length ? styleSnapshots : undefined,
                                    onProgress: (progress) => {
                                        if (!runController.signal.aborted) updateNodes((prev) => prev.map((node) => (node.id === videoId ? updateCanvasNodeExecution(node, { progress }) : node)));
                                    },
                                    onTaskCreated: (taskId) => {
                                        if (!runController.signal.aborted) updateNodes((prev) => prev.map((node) => (node.id === videoId ? updateCanvasNodeExecution(node, { taskId }) : node)));
                                    },
                                });
                                if (runController.signal.aborted) throw new DOMException("Aborted", "AbortError");
                                const video = await storeGeneratedVideo(generatedVideo);
                                if (runController.signal.aborted) throw new DOMException("Aborted", "AbortError");
                                const completedSize = fitNodeSize(video.width || spec.width, video.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                                updateNodes((prev) =>
                                    prev.map((node) => {
                                        if (node.id !== videoId) return node;
                                        const center = { x: node.frame.position.x + node.frame.width / 2, y: node.frame.position.y + node.frame.height / 2 };
                                        const completed = applyCanvasNodeAttributes(node, {
                                            ...videoAttributes(video),
                                            prompt: effectivePrompt,
                                            model: generationConfig.model,
                                            size: generationConfig.size,
                                            seconds: generationConfig.videoSeconds,
                                            vquality: generationConfig.vquality,
                                            videoGenerationMode: generationConfig.videoGenerationMode,
                                            watermark: generationConfig.videoWatermark,
                                            count: 1,
                                            ...generationVideoReferenceAttributes(videoGenerationContext),
                                            generationStyleIds: styleIds,
                                            generationStyleSnapshots: generatedVideo.generationStyleSnapshots?.length ? generatedVideo.generationStyleSnapshots : styleSnapshots,
                                        });
                                        return updateCanvasNodeFrame(completed, { position: { x: center.x - completedSize.width / 2, y: center.y - completedSize.height / 2 }, ...completedSize });
                                    }),
                                );
                                return { nodeId: videoId, chargedCredits: generatedVideo.chargedCredits };
                            } catch (error) {
                                if (isGenerationCanceled(error)) {
                                    updateNodes((prev) => prev.map((node) => (node.id === videoId ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
                                    return { nodeId: videoId, canceled: true };
                                }
                                const structuredError = readAiTaskError(error);
                                updateNodes((prev) => prev.map((node) => (node.id === videoId ? updateCanvasNodeExecution(node, { phase: "failed", errorMessage: structuredError.message }) : node)));
                                return { nodeId: videoId, error: structuredError };
                            } finally {
                                if (videoId !== nodeId) finishGenerationRequest(videoId, runController);
                            }
                        }),
                    );
                    if (runController.signal.aborted) return canceledCanvasGenerationResult();
                    const successfulOutcomes = outcomes.filter((outcome) => !outcome.error && !outcome.canceled);
                    const successfulNodeIds = successfulOutcomes.map((outcome) => outcome.nodeId);
                    const totalCharged = successfulOutcomes.reduce(
                        (sum, outcome) => (outcome.chargedCredits ? sum.add(creditAmount(outcome.chargedCredits)) : sum),
                        creditAmount(0),
                    );
                    const failures = outcomes.filter((outcome): outcome is CanvasNodeGenerationFailure => Boolean(outcome.error));
                    if (failures.some((failure) => !isInsufficientCreditsError(failure.error))) message.error(successfulNodeIds.length ? translate("canvas.someVideosFailed") : translate("canvas.allVideosFailed"));
                    return canvasGenerationResult(
                        successfulNodeIds,
                        failures,
                        actualToolArguments,
                        totalCharged.gt(0) ? creditText(totalCharged) : undefined,
                    );
                }

                let streamed = "";
                const parentConfig = getCanvasNodeTemplate("text");
                const textConfig = getCanvasNodeTemplate("text");
                const parentPosition = sourceNode?.frame.position || { x: 0, y: 0 };
                const childIds = editingTextNode ? Array.from({ length: 1 }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (editingTextNode) {
                    const sourceTextModel = sourceNode && isTextNode(sourceNode) ? sourceNode.content.model : undefined;
                    const childNodes: CanvasDomainNode[] = childIds.map((id, index) =>
                        updateCanvasNodeFrame(
                            { ...createCanvasNode("text", { x: 0, y: 0 }, { content: "", status: NODE_STATUS_LOADING, fontSize: 20, ...(sourceTextModel ? { model: sourceTextModel } : {}) }), id, title: effectivePrompt.slice(0, 32) || translate("canvas.generateText") },
                            {
                                position: findNonOverlappingCanvasNodePosition(
                                    nodesRef.current,
                                    { x: parentPosition.x + parentConfig.width + CONNECTED_NODE_GAP, y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 + (index - (1 - 1) / 2) * (textConfig.height + 36) },
                                    textConfig.width,
                                    textConfig.height,
                                ),
                                width: textConfig.width,
                                height: textConfig.height,
                            },
                        ),
                    );
                    updateNodes((prev) => [...prev, ...childNodes]);
                    if (!generationOptions?.preserveSelectionAndViewport) requestFocusNodes(childIds);
                    updateConnections((prev) => [...prev, ...childIds.map((childId) => createRightToLeftConnection(nodeId, childId))]);
                }

                const controller = runController;
                const textTargetIds = childIds.length ? childIds : [nodeId];
                textTargetIds.forEach((targetNodeId) => startGenerationRequest(targetNodeId, nodeId, nodeId, controller));
                const textModel = generationConfig.model || generationConfig.textModel;
                const textReferences = (generationContext.referenceImages || []).map((image) => ({
                    id: image.id,
                    name: image.name,
                    mimeType: image.type,
                    storageKey: image.storageKey,
                    url: image.objectStorage?.url || image.url || (/^https?:\/\//i.test(image.dataUrl || "") ? image.dataUrl : undefined),
                }));
                const answers = await Promise.all(
                    textTargetIds.map((targetNodeId) => {
                        if (controller.signal.aborted) {
                            return Promise.reject(new DOMException("Aborted", "AbortError"));
                        }
                        // 后端任务体系下，每个目标节点创建一个文本任务，订阅text-delta增量回写节点内容。
                        return createAiTask({ taskType: "text", prompt: effectivePrompt, model: textModel, references: textReferences, generationSource: "canvas" })
                            .then((task) => {
                                // 任务号写回节点，刷新后可以按任务号续订进度。
                                updateNodes((prev) => prev.map((node) => (node.id === targetNodeId ? updateCanvasNodeExecution(node, { taskId: task.id }) : node)));
                                return { targetNodeId, taskId: task.id };
                            })
                            .then(async ({ targetNodeId, taskId }) => {
                                let localStreamed = "";
                                const unsubscribe = subscribeAiTaskDeltas((deltaTaskId, delta) => {
                                    if (deltaTaskId !== taskId || controller.signal.aborted) return;
                                    localStreamed += delta;
                                    streamed = localStreamed;
                                    updateNodes((prev) => prev.map((node) => (node.id === targetNodeId ? replaceCanvasNodeWithText(node, localStreamed, node.title, "running") : node)));
                                });
                                try {
                                    if (controller.signal.aborted) void cancelAiTask(taskId).catch(() => {});
                                    const completed = await waitAiTask(taskId, { signal: controller.signal });
                                    const resultContent = (completed.resultData as { content?: string } | null)?.content;
                                    return { nodeId: targetNodeId, content: resultContent || localStreamed };
                                } finally {
                                    unsubscribe();
                                    finishGenerationRequest(targetNodeId, controller);
                                }
                            });
                    }),
                );
                if (controller.signal.aborted) return canceledCanvasGenerationResult();
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                updateNodes((prev) =>
                    prev.map((node) =>
                        childIds.includes(node.id)
                            ? replaceCanvasNodeWithText(node, answerByNodeId.get(node.id) || streamed, node.title, "succeeded")
                            : node.id === nodeId && !editingTextNode
                              ? replaceCanvasNodeWithText(node, answerByNodeId.get(node.id) || streamed, prompt.slice(0, 32) || translate("canvas.generateText"), "succeeded")
                              : node,
                    ),
                );
                void refreshCreditWallets({ force: true }).catch(() => undefined);
                return canvasGenerationResult(textTargetIds, [], actualToolArguments);
            } catch (error) {
                if (isGenerationCanceled(error)) {
                    updateNodes((prev) => prev.map((node) => (node.id === nodeId || pendingChildIds.includes(node.id) ? updateCanvasNodeExecution(node, { phase: "idle", errorMessage: "" }) : node)));
                    return canceledCanvasGenerationResult();
                }
                const structuredError = readAiTaskError(error);
                if (!isInsufficientCreditsError(error)) message.error(structuredError.message);
                updateNodes((prev) =>
                    prev.map((node) => (node.id === nodeId || pendingChildIds.includes(node.id) ? (node.id === nodeId && !markSourceStatus ? node : updateCanvasNodeExecution(node, { phase: "failed", errorMessage: structuredError.message })) : node)),
                );
                const failedNodeIds = pendingChildIds.length ? pendingChildIds : [nodeId];
                return canvasGenerationResult(
                    [],
                    failedNodeIds.map((failedNodeId) => ({ nodeId: failedNodeId, error: structuredError })),
                    actualToolArguments,
                );
            } finally {
                detachExternalAbort();
                finishGenerationRequest(nodeId, runController);
                setRunningNodeId((current) => (current === nodeId ? null : current));
            }
        },
        [canvasEffectiveConfig, ensureVideoReferenceAudiosObjectStorage, ensureVideoReferenceImagesObjectStorage, finishGenerationRequest, isAiConfigReady, isGenerationRunning, message, requestFocusNodes, showMissingAiConfig, startGenerationRequest, updateConnections, updateNodes, videoNodeSupportsAudio],
    );

    const submitImageRepaint = useCallback(
        async (nodeId: string, prompt: string, styleIds?: number[], styleSnapshots?: GenerationStyleSnapshot[]) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node || !isImageNode(node) || !node.content.source) return;
            if (!repaintRef.current?.hasMask()) {
                message.warning(translate("canvas.repaintNeedsMask"));
                return;
            }
            setRepaintSubmitting(true);
            try {
                const source = node.content.storageKey ? await getImageBlob(node.content.storageKey) : await (await fetch(node.content.source)).blob();
                if (!source) {
                    message.error(translate("canvas.repaintSourceMissing"));
                    return;
                }
                const marked = await repaintRef.current?.exportMarkedImage(source);
                if (!marked) {
                    message.warning(translate("canvas.repaintNeedsMask"));
                    return;
                }
                const uploaded = await uploadImage(marked, { compress: false });
                await handleGenerateNode(nodeId, "image", prompt, false, undefined, { ids: styleIds, snapshots: styleSnapshots }, {
                    editSource: { url: uploaded.url, storageKey: uploaded.storageKey, mimeType: uploaded.mimeType, objectStorage: uploaded.objectStorage, name: "repaint.png" },
                    requestPrompt: translate("canvas.repaintRequestPrompt", { value0: prompt.trim() }),
                });
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("canvas.repaintSourceMissing"));
            } finally {
                setRepaintSubmitting(false);
            }
        },
        [handleGenerateNode, message, translate],
    );

    useEffect(() => {
        if (repaintNodeId && dialogNodeId !== repaintNodeId) setRepaintNodeId(null);
    }, [dialogNodeId, repaintNodeId]);

    const handleGenerateNodePrompt = useCallback(
        (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, onResult: (prompt: string) => void, styleIds: number[] = []) => {
            if (mode === "text" || mode === "audio") return;
            void optimizePrompt({ operationId: nodeId, generationType: mode, prompt, generationStyleIds: styleIds, onSuccess: onResult });
        },
        [optimizePrompt],
    );

    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const captureModels = availableVideoModelsForMode(canvasEffectiveConfig, "deep-motion-capture");
    const captureModel = captureModels.length === 1 ? captureModels[0] : "";
    const captureBilling = readVideoModelBillingConfiguration(canvasEffectiveConfig, captureModel)?.videoBillingConfiguration;
    const capturePrice = captureBilling?.modePrices?.["deep-motion-capture"]?.auto;
    const captureBusy = useCallback((sourceId: string) => {
        return connectionsRef.current.some(({ source, target }) => {
            if (source.nodeId !== sourceId) return false;
            const child = nodesRef.current.find((item) => item.id === target.nodeId);
            return child && isVideoNode(child) && child.generation.videoGenerationMode === "deep-motion-capture" && child.execution.phase === "running";
        });
    }, []);

    const handleRetryNode = useCallback(
        async (node: CanvasDomainNode, externalSignal?: AbortSignal): Promise<CanvasAgentToolResult> => {
            if (isAudioNode(node)) {
                return handleGenerateAudio(node, node.content.prompt || "");
            }
            if (isStoryboardNode(node)) {
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.regenerateInTheStoryboardNode")));
            }
            if (isGenerationRunning(node.id)) {
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.nodeIsGeneratingWaitForCompletion")));
            }
            if (isVideoNode(node) && node.generation.videoGenerationMode === "deep-motion-capture") {
                return handleGenerateNode(node.id, "video", readCanvasNodePrompt(node), false, externalSignal, {
                    ids: node.generation.generationStyleIds,
                    snapshots: node.generation.generationStyleSnapshots,
                });
            }
            const sourceNode = node;
            const batchRoot = isImageNode(node) && node.grouping.rootId ? nodesRef.current.find((item) => item.id === node.grouping.rootId) : null;
            const savedImageNode = isImageNode(node) ? node : batchRoot && isImageNode(batchRoot) ? batchRoot : null;
            const savedImageGeneration = savedImageNode && isImageNode(savedImageNode) ? savedImageNode.generation : null;
            const savedVideoGeneration = isVideoNode(node) ? node.generation : null;
            const savedStyleSnapshots = savedImageNode?.generation.generationStyleSnapshots?.length
                ? savedImageNode.generation.generationStyleSnapshots
                : (isImageNode(node) || isVideoNode(node)) && node.generation.generationStyleSnapshots?.length
                  ? node.generation.generationStyleSnapshots
                  : [];
            const savedStyleIds = savedImageNode?.generation.generationStyleIds?.length
                ? savedImageNode.generation.generationStyleIds
                : (isImageNode(node) || isVideoNode(node)) && node.generation.generationStyleIds?.length
                  ? node.generation.generationStyleIds
                  : [];
            const hasSavedImageGeneration = Boolean(savedImageGeneration && (savedImageGeneration.prompt || savedImageGeneration.model || savedImageGeneration.references.length));
            const retryMode = readCanvasGenerationMode(node.kind);
            if (!retryMode) return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.useTheStoryboardSGenerationAction")));
            const settingGraphRatio = isImageNode(node) && node.generation.settingGraph ? node.generation.settingGraph.aspectRatio || "16:9" : undefined;
            const generationConfig =
                hasSavedImageGeneration && savedImageGeneration
                    ? {
                          ...effectiveConfig,
                          model: savedImageGeneration.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageGeneration.quality || effectiveConfig.quality,
                          size: settingGraphRatio || savedImageGeneration.size || effectiveConfig.size,
                          imageResolution: savedImageGeneration.resolution || effectiveConfig.imageResolution,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(canvasEffectiveConfig, sourceNode, retryMode), ...(settingGraphRatio ? { size: settingGraphRatio } : {}), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                showMissingAiConfig(retryMode);
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.incompleteModelConfiguration")));
            }

            const liveAssets = useAssetStore.getState().assets;
            const retryContext = buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, readCanvasNodePrompt(sourceNode), {
                assets: liveAssets,
                supportsAudioInput: videoNodeSupportsAudio(sourceNode),
            });
            if (retryMode !== "video" && retryContext.referenceAudios.length) {
                message.error(translate("canvas.audioInputRequiresAVideoNode"));
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.audioInputRequiresAVideoNode")));
            }
            const context = hasSavedImageGeneration ? null : await hydrateNodeGenerationContext(retryContext, retryMode);
            const prompt = (savedImageGeneration?.prompt || savedVideoGeneration?.prompt || context?.prompt || "").trim();
            if (!prompt) {
                message.warning(translate("canvas.promptNotFoundCannotRetry"));
                return failedCanvasGenerationResult(node.id, canvasError("invalid_parameter", translate("canvas.promptNotFoundCannotRetry"), "prompt"));
            }
            const generationType = savedImageGeneration?.operation;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageGeneration && savedImageGeneration
                    ? await resolveGenerationReferences(savedImageGeneration)
                    : useReferenceImages
                      ? context?.referenceImages.length
                          ? context.referenceImages
                          : sourceNodeReferenceImages(batchRoot || sourceNode, liveAssets)
                      : [];
            if (useReferenceImages && !retryReferenceImages) {
                message.error(translate("canvas.referenceImageLostCannotRetry"));
                updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "failed", errorMessage: translate("canvas.referenceImageLostCannotRetry") }) : item)));
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.referenceImageLostCannotRetry")));
            }
            const retryImages = retryReferenceImages || [];
            let retryVideoImages = retryImages;
            let retryAudioReferences: ReferenceAudio[] = context?.referenceAudios || [];
            let retryVideoReferences: ReferenceVideo[] = context?.referenceVideos || [];
            if (isVideoNode(node)) {
                const savedVideoReferences = await resolveVideoGenerationReferences(savedVideoGeneration);
                if (savedVideoReferences?.incomplete) {
                    message.error(translate("canvas.savedReferencesCannotBeRestoredReconnectTheReferenceNodes"));
                    return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.savedReferencesCannotBeRestoredReconnectTheReferenceNodes")));
                }
                if (savedVideoReferences) {
                    // 重试同样遵循直接连线优先，防止裁剪节点替换后恢复旧的完整音频引用。
                    retryVideoImages = mergeUniqueReferences(context?.referenceImages || [], savedVideoReferences.referenceImages);
                    retryVideoReferences = mergeUniqueReferences(context?.referenceVideos || [], savedVideoReferences.referenceVideos);
                    retryAudioReferences = context?.referenceAudios.length ? context.referenceAudios : savedVideoReferences.referenceAudios;
                }
            }
            if (isVideoNode(node)) {
                const videoQuote = quoteVideoGeneration({
                    config: generationConfig,
                    model: generationConfig.model,
                    mode: generationConfig.videoGenerationMode,
                    resolution: generationConfig.vquality,
                    seconds: generationConfig.videoSeconds,
                    imageReferenceCount: retryVideoImages.length,
                    videoReferenceCount: retryVideoReferences.length,
                    audioReferenceCount: retryAudioReferences.length,
                    taskCount: 1,
                });
                if (!videoQuote.available) {
                    message.error(videoQuote.reason);
                    return failedCanvasGenerationResult(node.id, canvasError("configuration", videoQuote.reason));
                }
            }
            const actualToolArguments = canvasActualGenerationArguments(retryMode, prompt, generationConfig, 1);
            if (externalSignal?.aborted) return canceledCanvasGenerationResult();

            setRunningNodeId(node.id);
            updateNodes((prev) => prev.map((item) => {
                if (item.id !== node.id) return item;
                const running = updateCanvasNodeExecution(item, { phase: "running", progress: 0, errorMessage: "" });
                if ((!isImageNode(item) && !isVideoNode(item)) || item.content.source || (isImageNode(item) && item.grouping.isRoot)) return running;
                const ratio = isVideoNode(item) && isSingleVideoMode(generationConfig.videoGenerationMode) ? retryVideoReferences[0] : generationConfig.size;
                return updateCanvasNodeFrame(running, centeredNodeFrame(item.frame, generationNodeSize(item.kind, ratio, item.frame)));
            }));
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);
            const detachExternalAbort = bindAbortSignal(externalSignal, controller);

            try {
                if (isTextNode(node)) {
                    if (!context) return failedCanvasGenerationResult(node.id, canvasError("unknown", translate("canvas.textNodeHasNoGenerationContext")));
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            if (controller.signal.aborted) return;
                            streamed = text;
                            updateNodes((prev) => prev.map((item) => (item.id === node.id ? replaceCanvasNodeWithText(item, text, item.title, "running") : item)));
                        },
                        { signal: controller.signal },
                    );
                    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                    updateNodes((prev) => prev.map((item) => (item.id === node.id ? replaceCanvasNodeWithText(item, answer || streamed, item.title, "succeeded") : item)));
                    return canvasGenerationResult([node.id], [], actualToolArguments);
                }
                if (isVideoNode(node)) {
                    const videoReferenceImages = await ensureVideoReferenceImagesObjectStorage(retryVideoImages);
                    if (!videoReferenceImages) {
                        updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "idle", errorMessage: "" }) : item)));
                        return canceledCanvasGenerationResult();
                    }
                    const videoReferenceAudios = await ensureVideoReferenceAudiosObjectStorage(retryAudioReferences);
                    if (!videoReferenceAudios) {
                        updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "idle", errorMessage: "" }) : item)));
                        return canceledCanvasGenerationResult();
                    }
                    const generatedVideo = await requestVideoGeneration(generationConfig, prompt, videoReferenceImages, retryVideoReferences, "canvas", {
                        audioReferences: videoReferenceAudios,
                        signal: controller.signal,
                        generationStyleIds: savedStyleSnapshots.length ? undefined : savedStyleIds,
                        generationStyleSnapshots: savedStyleSnapshots.length ? savedStyleSnapshots : undefined,
                        onProgress: (progress) => {
                            if (!controller.signal.aborted) updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { progress }) : item)));
                        },
                        onTaskCreated: (taskId) => {
                            if (!controller.signal.aborted) updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { taskId }) : item)));
                        },
                    });
                    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                    const completedStyleSnapshots = generatedVideo.generationStyleSnapshots?.length ? generatedVideo.generationStyleSnapshots : savedStyleSnapshots;
                    const video = await storeGeneratedVideo(generatedVideo);
                    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                    const videoSize = fitNodeSize(video.width || node.frame.width, video.height || node.frame.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    updateNodes((prev) =>
                        prev.map((item) => {
                            if (item.id !== node.id) return item;
                            const center = { x: item.frame.position.x + item.frame.width / 2, y: item.frame.position.y + item.frame.height / 2 };
                            return updateCanvasNodeFrame(
                                applyCanvasNodeAttributes(item, {
                                    ...videoAttributes(video),
                                    prompt,
                                    model: generationConfig.model,
                                    size: generationConfig.size,
                                    seconds: generationConfig.videoSeconds,
                                    vquality: generationConfig.vquality,
                                    videoGenerationMode: generationConfig.videoGenerationMode,
                                    watermark: generationConfig.videoWatermark,
                                    ...generationVideoReferenceAttributes({ referenceImages: videoReferenceImages, referenceVideos: retryVideoReferences, referenceAudios: videoReferenceAudios }),
                                    generationStyleIds: savedStyleIds,
                                    generationStyleSnapshots: completedStyleSnapshots,
                                }),
                                { position: { x: center.x - videoSize.width / 2, y: center.y - videoSize.height / 2 }, ...videoSize },
                            );
                        }),
                    );
                    return canvasGenerationResult([node.id], [], actualToolArguments);
                }

                // 任务号写回节点，刷新后可以按任务号续订进度。
                const markRetryTaskCreated = (taskId: string) => updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { taskId }) : item)));
                const updateRetryProgress = (progress: number) => {
                    if (!controller.signal.aborted) {
                        updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { progress }) : item)));
                    }
                };
                const image = useReferenceImages
                    ? await requestEdit(generationConfig, prompt, retryImages, undefined, "canvas", {
                          signal: controller.signal,
                          generationStyleIds: savedStyleSnapshots.length ? undefined : savedStyleIds,
                          generationStyleSnapshots: savedStyleSnapshots.length ? savedStyleSnapshots : undefined,
                          onTaskCreated: markRetryTaskCreated,
                          onProgress: updateRetryProgress,
                      }).then((items) => items[0])
                    : await requestGeneration(generationConfig, prompt, "canvas", {
                          signal: controller.signal,
                          generationStyleIds: savedStyleSnapshots.length ? undefined : savedStyleIds,
                          generationStyleSnapshots: savedStyleSnapshots.length ? savedStyleSnapshots : undefined,
                          onTaskCreated: markRetryTaskCreated,
                          onProgress: updateRetryProgress,
                      }).then((items) => items[0]);
                if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                const completedStyleSnapshots = image.generationStyleSnapshots?.length ? image.generationStyleSnapshots : savedStyleSnapshots;
                const uploadedImage = await reuseOrUploadImage(image);
                if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
                const imageConfig = getCanvasNodeTemplate("image");
                const imageSize = fitNodeSize(uploadedImage.width, uploadedImage.height, imageConfig.width, imageConfig.height);
                const generationAttributes = savedImageGeneration
                    ? {
                          generationType: savedImageGeneration.operation,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          imageResolution: generationConfig.imageResolution,
                          count: normalizeImageGenerationCount(savedImageGeneration.count),
                          references: savedImageGeneration.references,
                          referenceObjectStorages: savedImageGeneration.referenceObjectStorages,
                          generationStyleIds: savedStyleIds,
                          generationStyleSnapshots: completedStyleSnapshots,
                      }
                    : buildImageGenerationAttributes(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages, savedStyleIds, completedStyleSnapshots);
                updateNodes((prev) =>
                    prev.map((item) => {
                        if (item.id !== node.id) return item;
                        const center = { x: item.frame.position.x + item.frame.width / 2, y: item.frame.position.y + item.frame.height / 2 };
                        const replacement = isImageNode(item) ? item : { ...createCanvasNode("image", center), id: item.id, title: item.title };
                        return updateCanvasNodeFrame(applyCanvasNodeAttributes(replacement, { ...imageAttributes(uploadedImage), prompt, ...generationAttributes }), {
                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                            ...imageSize,
                        });
                    }),
                );
                return canvasGenerationResult([node.id], [], actualToolArguments);
            } catch (error) {
                if (isGenerationCanceled(error)) {
                    updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "idle", errorMessage: "" }) : item)));
                    return canceledCanvasGenerationResult();
                }
                const structuredError = readAiTaskError(error);
                if (!isInsufficientCreditsError(error)) message.error(structuredError.message);
                updateNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "failed", errorMessage: structuredError.message }) : item)));
                return failedCanvasGenerationResult(node.id, structuredError, actualToolArguments);
            } finally {
                detachExternalAbort();
                finishGenerationRequest(node.id, controller);
                setRunningNodeId((current) => (current === node.id ? null : current));
            }
        },
        [canvasEffectiveConfig, handleGenerateNode, effectiveConfig, ensureVideoReferenceAudiosObjectStorage, ensureVideoReferenceImagesObjectStorage, finishGenerationRequest, isAiConfigReady, isGenerationRunning, message, showMissingAiConfig, startGenerationRequest, updateNodes, videoNodeSupportsAudio],
    );

    useEffect(() => {
        retryNodeRef.current = handleRetryNode;
        return () => {
            retryNodeRef.current = null;
        };
    }, [handleRetryNode]);

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = await reuseOrUploadImage(image);
            const config = fitNodeSize(storedImage.width, storedImage.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const position = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: center.x - config.width / 2, y: center.y - config.height / 2 }, config.width, config.height);
            const node = updateCanvasNodeFrame({ ...createCanvasNode("image", center, { ...imageAttributes(storedImage), prompt: image.prompt }), id, title: image.prompt.slice(0, 32) || translate("canvas.generateImage_71c9cf") }, { position, ...config });

            setNodes((prev) => [...prev, node]);
            requestFocusNodes([node.id]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [requestFocusNodes, screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const template = getCanvasNodeTemplate("text");
            const position = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: center.x - template.width / 2, y: center.y - template.height / 2 }, template.width, template.height);
            const node = updateCanvasNodeFrame(
                {
                    ...createCanvasNode("text", center, { content: text, status: NODE_STATUS_SUCCESS }),
                    title: text.slice(0, 32) || "Assistant Text",
                },
                { position },
            );

            setNodes((prev) => [...prev, node]);
            requestFocusNodes([node.id]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [requestFocusNodes, screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (bindingAssetCardNodeId) {
                const targetId = bindingAssetCardNodeId;
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id !== targetId || !isAssetCardNode(node)) return node;
                        const nextAssetCard = buildAssetCardDataFromPayload(payload, node.assetCard.library);
                        return { ...node, assetCard: nextAssetCard, title: payload.title || node.title };
                    }),
                );
                requestFocusNodes([targetId]);
                setSelectedNodeIds(new Set([targetId]));
                setBindingAssetCardNodeId(null);
                setAssetPickerDefaultTab(undefined);
                setAssetPickerOpen(false);
                return;
            }
            if (payload.library) {
                const spec = getCanvasNodeTemplate("assetCard");
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `assetCard-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const position = findNonOverlappingCanvasNodePosition(
                    nodesRef.current,
                    { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                    spec.width,
                    spec.height,
                );
                const node = createAssetCardNode({
                    id,
                    title: payload.title,
                    position,
                    assetCard: buildAssetCardDataFromPayload(payload, payload.library),
                });
                setNodes((prev) => [...prev, node]);
                requestFocusNodes([id]);
                setSelectedNodeIds(new Set([id]));
                setAssetPickerOpen(false);
                return;
            }
            if (payload.kind === "text") {
                insertAssistantText(payload.content);
            } else if (payload.kind === "video") {
                const spec = getCanvasNodeTemplate("video");
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const position = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 }, nextSize.width, nextSize.height);
                const node = updateCanvasNodeFrame(
                    {
                        ...createCanvasNode("video", center, { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height, objectStorage: payload.objectStorage }),
                        id,
                        title: payload.title,
                    },
                    { position, ...nextSize },
                );
                setNodes((prev) => [...prev, node]);
                requestFocusNodes([node.id]);
                setSelectedNodeIds(new Set([id]));
            } else if (payload.kind === "audio") {
                const spec = getCanvasNodeTemplate("audio");
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const position = findNonOverlappingCanvasNodePosition(nodesRef.current, { x: center.x - spec.width / 2, y: center.y - spec.height / 2 }, spec.width, spec.height);
                const node = {
                    ...createCanvasNode("audio", position, {
                        content: payload.url,
                        storageKey: payload.storageKey,
                        mimeType: payload.mimeType,
                        bytes: payload.bytes,
                        durationMs: payload.durationMs,
                        waveformPeaks: payload.waveformPeaks,
                        objectStorage: payload.objectStorage,
                        status: NODE_STATUS_SUCCESS,
                    }),
                    id,
                    title: payload.title,
                };
                setNodes((prev) => [...prev, node]);
                requestFocusNodes([node.id]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey, objectStorage: payload.objectStorage });
            }
            setAssetPickerOpen(false);
        },
        [bindingAssetCardNodeId, insertAssistantImage, insertAssistantText, requestFocusNodes, screenToCanvas, size.height, size.width],
    );

    const handleCanvasAssetSelect = useCallback(
        (asset: CanvasNavigationAsset) => {
            if (asset.source !== "storyboard" || !asset.asset.image?.source || !canvasAssetReplaceNodeId) return;
            const targetNodeId = canvasAssetReplaceNodeId;
            const source = asset.asset.image.source;
            setNodes((prev) =>
                prev.map((node) =>
                    node.id === targetNodeId && isImageNode(node)
                        ? applyCanvasNodeAttributes(node, {
                              content: source,
                              storageKey: asset.asset.image?.storageKey,
                              mimeType: asset.asset.image?.mimeType,
                              objectStorage: asset.asset.image?.objectStorage,
                              status: NODE_STATUS_SUCCESS,
                          })
                        : node,
                ),
            );
            setSelectedNodeIds(new Set([targetNodeId]));
            setDialogNodeId(targetNodeId);
            setCanvasAssetReplaceNodeId(null);
            setCanvasAssetPickerOpen(false);
            message.success(translate("canvas.currentImageReplacedWithCanvasAsset"));
            const image = new window.Image();
            image.onload = () => {
                if (!image.naturalWidth || !image.naturalHeight) return;
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id !== targetNodeId || !isImageNode(node) || node.frame.freeResize) return node;
                        const nextSize = fitNodeSize(image.naturalWidth, image.naturalHeight);
                        return updateCanvasNodeFrame(node, {
                            ...nextSize,
                            position: {
                                x: node.frame.position.x + (node.frame.width - nextSize.width) / 2,
                                y: node.frame.position.y + (node.frame.height - nextSize.height) / 2,
                            },
                            naturalWidth: image.naturalWidth,
                            naturalHeight: image.naturalHeight,
                        });
                    }),
                );
            };
            image.src = source;
        },
        [canvasAssetReplaceNodeId, message],
    );

    const handleVideoCompositionInputOrderChange = useCallback((nodeId: string, inputVideoNodeIds: string[]) => {
        setNodes((currentNodes) =>
            currentNodes.map((node) => {
                if (node.id !== nodeId || !isVideoCompositionNode(node)) return node;
                if (node.execution.phase === "running" || !sameNodeIdSet(node.composition.inputVideoNodeIds, inputVideoNodeIds) || sameNodeIds(node.composition.inputVideoNodeIds, inputVideoNodeIds)) return node;
                return {
                    ...node,
                    composition: {
                        ...node.composition,
                        inputVideoNodeIds: [...inputVideoNodeIds],
                    },
                };
            }),
        );
    }, []);

    const handleComposeVideo = useCallback(
        async (node: CanvasVideoCompositionNode) => {
            if (compositionSubmittingNodeIdsRef.current.has(node.id) || node.execution.phase === "running") return;
            const videoById = new Map(nodesRef.current.filter((item): item is CanvasVideoNode => isVideoNode(item)).map((item) => [item.id, item]));
            const currentNode = nodesRef.current.find((item): item is CanvasVideoCompositionNode => item.id === node.id && isVideoCompositionNode(item));
            if (!currentNode || !canComposeVideo(currentNode, videoById)) {
                message.warning(translate("canvas.atLeast2CompletedAndSavedVideosAreRequired"));
                return;
            }
            compositionSubmittingNodeIdsRef.current.add(node.id);
            const taskId = `browser-compose:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const controller = new AbortController();
            compositionPollControllersRef.current.set(taskId, controller);
            const resultId = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            try {
                const sourceStorageKeys = currentNode.composition.inputVideoNodeIds.map((inputNodeId) => videoById.get(inputNodeId)?.content.storageKey || "");
                const latestNode = nodesRef.current.find((item): item is CanvasVideoCompositionNode => item.id === currentNode.id && isVideoCompositionNode(item));
                if (!latestNode) return;
                const resultTemplate = getCanvasNodeTemplate("video");
                const resultPosition = findNonOverlappingCanvasNodePosition(
                    nodesRef.current,
                    {
                        x: latestNode.frame.position.x + latestNode.frame.width + 144,
                        y: latestNode.frame.position.y + latestNode.frame.height / 2 - resultTemplate.height / 2,
                    },
                    resultTemplate.width,
                    resultTemplate.height,
                );
                const resultCenter = {
                    x: resultPosition.x + resultTemplate.width / 2,
                    y: resultPosition.y + resultTemplate.height / 2,
                };
                const resultNode = {
                    ...createCanvasNode("video", resultCenter, { status: NODE_STATUS_LOADING, taskId, progress: 5, size: "" }),
                    id: resultId,
                    title: translate("canvas.composeVideo"),
                };
                setNodes((currentNodes) => [
                    ...currentNodes.map((item) =>
                        item.id === latestNode.id && isVideoCompositionNode(item)
                            ? {
                                  ...item,
                                  execution: { phase: "running" as const, taskId, progress: 5, startedAt: new Date().toISOString() },
                                  composition: { ...item.composition, resultVideoNodeId: resultId },
                              }
                            : item,
                    ),
                    resultNode,
                ]);
                setConnections((currentConnections) => [...currentConnections, createRightToLeftConnection(latestNode.id, resultId)]);
                setSelectedNodeIds(new Set([resultId]));
                setSelectedConnectionId(null);
                requestFocusNodes([latestNode.id, resultId]);

                const sourceBlobs: Blob[] = [];
                for (let i = 0; i < sourceStorageKeys.length; i += 1) {
                    controller.signal.throwIfAborted();
                    const blob = await downloadServerMedia(sourceStorageKeys[i]);
                    if (!blob || blob.size === 0) throw new Error(`下载第 ${i + 1} 段视频失败`);
                    sourceBlobs.push(blob);
                }
                const composed = await composeVideosInBrowser(sourceBlobs, {
                    signal: controller.signal,
                    onProgress: (p) => {
                        const progress = Math.min(90, Math.max(10, p.percent));
                        setNodes((currentNodes) =>
                            applyVideoCompositionTaskToNodes(currentNodes, latestNode.id, resultId, {
                                id: taskId,
                                status: "running",
                                progress,
                                sourceStorageKeys,
                                resultData: {},
                            }),
                        );
                    },
                });
                controller.signal.throwIfAborted();
                let coverStorageKey: string | undefined;
                if (composed.cover) {
                    const uploadedCover = await uploadServerMedia(
                        composed.cover.blob,
                        { kind: "image", mimeType: "image/jpeg", width: composed.cover.width, height: composed.cover.height },
                        `compose-cover-${Date.now()}.jpg`,
                    ).catch(() => null);
                    coverStorageKey = uploadedCover?.storageKey;
                }
                const uploaded = await uploadServerMedia(
                    composed.blob,
                    {
                        kind: "video",
                        mimeType: "video/mp4",
                        width: composed.width,
                        height: composed.height,
                        durationMs: composed.durationMs,
                        ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
                    },
                    `canvas-video-composition-${Date.now()}.mp4`,
                );
                setNodes((currentNodes) =>
                    applyVideoCompositionTaskToNodes(currentNodes, latestNode.id, resultId, {
                        id: taskId,
                        status: "succeeded",
                        progress: 100,
                        sourceStorageKeys,
                        resultData: {
                            url: uploaded.url,
                            sourceUrl: uploaded.sourceUrl,
                            storageKey: uploaded.storageKey,
                            bytes: uploaded.bytes || composed.blob.size,
                            mimeType: uploaded.mimeType || "video/mp4",
                            width: uploaded.width ?? composed.width,
                            height: uploaded.height ?? composed.height,
                            durationMs: uploaded.durationMs ?? composed.durationMs,
                            objectStorage: uploaded.objectStorage,
                        },
                        completedAt: new Date().toISOString(),
                    }),
                );
            } catch (error) {
                if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
                const errorMessage = error instanceof Error ? error.message : translate("canvas.failedToCreateVideoComposition");
                message.error(errorMessage);
                setNodes((currentNodes) => markVideoCompositionTaskFailed(currentNodes, node.id, resultId, errorMessage, taskId));
            } finally {
                if (compositionPollControllersRef.current.get(taskId) === controller) {
                    compositionPollControllersRef.current.delete(taskId);
                }
                compositionSubmittingNodeIdsRef.current.delete(node.id);
            }
        },
        [message, requestFocusNodes],
    );

    const assistantOpen = assistantMounted;
    const openAgent = () => setAssistantMounted(true);
    const closeAgent = () => setAssistantMounted(false);

    const handleScriptQuickAction = useCallback((node: CanvasDomainNode, action: CanvasScriptQuickAction) => {
        const contentText = isScriptNode(node) ? node.content.markdown : isTextNode(node) ? node.content.text : "";
        const ref: CanvasAssistantReference = {
            id: node.id,
            type: node.kind,
            title: node.title || translate(isScriptNode(node) ? "canvas.scriptNode" : "canvas.text_dd8186"),
            text: contentText,
        };
        const titleLabel = ref.title;
        let displayText = "";
        let agentText = "";
        if (action === "omnipotent") {
            displayText = `全能创作：${titleLabel}`;
            agentText = `请对引用节点 [${node.id}]《${titleLabel}》执行「全能创作」流程：先调用 canvas_parse_script_structure 检查分集与资产结构；若有多集则先通过 ask_user_questions 请我选择目标集数/画幅/画风，否则直接调用 canvas_run_omnipotent_script_creation 在画布创建分集、场次、分镜规划、去重资产图片节点（待生成）与分镜视频节点（写入最终提示词、待生成）并完成连线，铺完后请我确认是否批量生成缺失资产图。`;
        } else if (action === "character") {
            displayText = `生成角色图：${titleLabel}`;
            agentText = `请从引用节点 [${node.id}]《${titleLabel}》中抽取全部角色设定，先调用 canvas_prepare_script_asset_nodes（asset_kinds: ["character"]）在画布创建预填设定提示词的待生图角色图片节点并连线，然后通过 ask_user_questions 请我确认图片模型、画幅尺寸与是否立即批量生成。`;
        } else if (action === "scene") {
            displayText = `生成场景图：${titleLabel}`;
            agentText = `请从引用节点 [${node.id}]《${titleLabel}》中抽取全部场景设定，先调用 canvas_prepare_script_asset_nodes（asset_kinds: ["scene"]）在画布创建预填设定提示词的待生图场景图片节点并连线，然后通过 ask_user_questions 请我确认图片模型、画幅尺寸与是否立即批量生成。`;
        } else {
            displayText = `生成道具图：${titleLabel}`;
            agentText = `请从引用节点 [${node.id}]《${titleLabel}》中抽取全部关键道具设定，先调用 canvas_prepare_script_asset_nodes（asset_kinds: ["prop"]）在画布创建预填设定提示词的待生图道具图片节点并连线，然后通过 ask_user_questions 请我确认图片模型、画幅尺寸与是否立即批量生成。`;
        }
        setAssistantMounted(true);
        void dispatchCanvasAgentPrompt(displayText, [ref], [], [], agentText);
    }, [dispatchCanvasAgentPrompt, translate]);
    const openNavigationPanel = () => setNavigationPanelState("expanded");

    // Phase 2-3: 转换为 React Flow 格式
    const hiddenBatchNodeIds = useMemo(
        () => new Set(nodes.filter((node) => isHiddenBatchChild(node, nodes, collapsingBatchIds, nodeById)).map((node) => node.id)),
        [collapsingBatchIds, nodeById, nodes, translate.locale],
    );
    const selectedSourceNodes = useMemo(
        () => nodes.filter((node) => selectedNodeIds.has(node.id) && isBatchConnectionSourceNode(node) && !hiddenBatchNodeIds.has(node.id)),
        [hiddenBatchNodeIds, nodes, selectedNodeIds],
    );
    const selectedSourceWorldBounds = useMemo(() => {
        if (selectedSourceNodes.length < 2) return null;
        return readCanvasNodesBounds(selectedSourceNodes);
    }, [selectedSourceNodes]);
    const isNodeBusyForSelection = useCallback(
        (nodeId: string) => isGenerationRunning(nodeId) || batchPendingNodeIds.has(nodeId),
        [batchPendingNodeIds, isGenerationRunning],
    );
    const selectionSummary = useMemo(
        () =>
            analyzeCanvasSelection({
                selectedNodeIds,
                allNodes: nodes,
                hiddenBatchNodeIds,
                uploadingNodeIds,
                isNodeBusy: isNodeBusyForSelection,
            }),
        [hiddenBatchNodeIds, isNodeBusyForSelection, nodes, selectedNodeIds, uploadingNodeIds],
    );
    const groupConnectAnchorWorldBounds = useMemo(() => {
        if (!selectedSourceWorldBounds) return null;
        return selectionSummary.worldBounds ?? selectedSourceWorldBounds;
    }, [selectedSourceWorldBounds, selectionSummary.worldBounds]);

    // 多选至少 2 个可见节点时收起单节点提示面板和悬停工具栏，避免与多选浮动工具栏冲突。
    useEffect(() => {
        if (selectionSummary.visibleSelectedNodes.length >= 2) {
            setDialogNodeId(null);
            useCanvasUiStore.getState().setToolbarNodeId(null);
        }
    }, [selectionSummary.visibleSelectedNodes.length]);

    const findVideoNodeAtClientPoint = useCallback((clientX: number, clientY: number) => {
        const world = screenToCanvas(clientX, clientY);
        return nodesRef.current.find((node) => isVideoNode(node) && !hiddenBatchNodeIds.has(node.id) && canvasNodeContainsPoint(node, world)) || null;
    }, [hiddenBatchNodeIds, screenToCanvas]);

    const connectSelectedNodesToVideo = useCallback((sourceNodeIds: readonly string[], targetNodeId: string) => {
        const plan = planBatchNodesToVideoConnections({
            sourceNodeIds,
            targetNodeId,
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            hiddenNodeIds: hiddenBatchNodeIds,
            createConnectionId: nanoid,
        });
        if (!plan) return;
        if (!plan.connections.length) {
            message.info(translate("canvas.batchConnectImagesAlreadyConnected"));
            return;
        }
        const issue = readVideoReferenceAdditionIssue(nodesRef.current, [...connectionsRef.current, ...plan.connections]);
        if (issue) {
            message.warning(issue);
            return;
        }
        connectionsRef.current = [...connectionsRef.current, ...plan.connections];
        setConnections((prev) => [...prev, ...plan.connections]);
        if (plan.skippedExistingCount > 0) {
            message.info(translate("canvas.batchConnectImagesSkipped", { value0: plan.connections.length, value1: plan.skippedExistingCount }));
        } else {
            message.success(translate("canvas.batchConnectImagesSuccess", { value0: plan.connections.length }));
        }
    }, [hiddenBatchNodeIds, message, readVideoReferenceAdditionIssue, translate.locale]);

    const startGroupConnect = useCallback((event: ReactPointerEvent<HTMLButtonElement>, side: "left" | "right") => {
        if (selectedSourceNodes.length < 2) return;
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const currentViewport = viewportRef.current;
        const anchors = groupConnectAnchorWorldBounds
            ? computeSelectionGroupConnectAnchors(groupConnectAnchorWorldBounds, currentViewport, useCanvasUiStore.getState().nodeTitleFontSize)
            : null;
        setGroupConnectDrag({
            side,
            sourceNodeIds: selectedSourceNodes.map((node) => node.id),
            startX: anchors ? (side === "left" ? anchors.leftX : anchors.rightX) : event.clientX - rect.left,
            startY: anchors ? anchors.centerY : event.clientY - rect.top,
            currentX: event.clientX - rect.left,
            currentY: event.clientY - rect.top,
            targetVideoId: null,
        });
        setDialogNodeId(null);
        setContextMenu(null);
        setEdgeDeletePopover(null);
    }, [groupConnectAnchorWorldBounds, selectedSourceNodes]);

    const moveGroupConnect = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
        if (!groupConnectDragRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const currentX = event.clientX - rect.left;
        const currentY = event.clientY - rect.top;
        const target = findVideoNodeAtClientPoint(event.clientX, event.clientY);
        setGroupConnectDrag((current) => (current ? { ...current, currentX, currentY, targetVideoId: target?.id ?? null } : current));
    }, [findVideoNodeAtClientPoint]);

    const finishGroupConnect = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = groupConnectDragRef.current;
        if (!drag) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        setGroupConnectDrag(null);
        const target = findVideoNodeAtClientPoint(event.clientX, event.clientY);
        if (target) {
            connectSelectedNodesToVideo(drag.sourceNodeIds, target.id);
            return;
        }
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setPendingConnectionCreate({
            connection: { nodeId: drag.sourceNodeIds[0], handleType: drag.side === "right" ? "source" : "target" },
            position: screenToCanvas(event.clientX, event.clientY),
            menuPosition: { x: event.clientX - rect.left, y: event.clientY - rect.top },
            sourceNodeIds: drag.sourceNodeIds,
            startScreenPoint: { x: drag.startX, y: drag.startY },
        });
        setSelectedConnectionId(null);
        setContextMenu(null);
        setEdgeDeletePopover(null);
    }, [connectSelectedNodesToVideo, findVideoNodeAtClientPoint, screenToCanvas]);

    const cancelGroupConnect = useCallback(() => setGroupConnectDrag(null), []);

    const navigationNodes = useMemo(() => nodes.filter((node) => !hiddenBatchNodeIds.has(node.id)), [hiddenBatchNodeIds, nodes, translate.locale]);
    const navigationAssets = useMemo<CanvasNavigationAsset[]>(
        () => [
            ...assets.map((asset) => ({ id: `library:${asset.id}`, source: "library" as const, asset })),
            ...nodes.flatMap((node) => (isStoryboardNode(node) ? node.storyboard.assets.map((asset) => ({ id: `storyboard:${node.id}:${asset.id}`, source: "storyboard" as const, asset, storyboardNodeTitle: node.title })) : [])),
        ],
        [assets, nodes, translate.locale],
    );
    const hiddenBatchEdgeNodeIds = useMemo(
        () =>
            new Set(
                nodes
                    .filter((node) => {
                        if (isHiddenBatchChild(node, nodes, collapsingBatchIds, nodeById)) return true;
                        const rootId = isImageNode(node) ? node.grouping.rootId : undefined;
                        return Boolean(rootId && (openingBatchIds.has(rootId) || collapsingBatchIds.has(rootId)));
                    })
                    .map((node) => node.id),
            ),
        [collapsingBatchIds, nodeById, nodes, openingBatchIds, translate.locale],
    );
    const rfNodes = useMemo(() => toRFNodes(nodes, selectedNodeIds, hiddenBatchNodeIds), [hiddenBatchNodeIds, nodes, selectedNodeIds, translate.locale]);
    const nodeIdSet = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes, translate.locale]);
    const backgroundNodeIds = useMemo(() => new Set(nodes.filter(isBackgroundNode).map((node) => node.id)), [nodes, translate.locale]);
    const rfEdges = useMemo(() => toRFEdges(connections, nodeIdSet, hiddenBatchEdgeNodeIds, backgroundNodeIds), [backgroundNodeIds, connections, hiddenBatchEdgeNodeIds, nodeIdSet, translate.locale]);
    const videoNodesById = useMemo(() => new Map(nodes.filter((node): node is CanvasVideoNode => isVideoNode(node)).map((node) => [node.id, node])), [nodes, translate.locale]);
    useEffect(() => {
        useCanvasUiStore.getState().setVideoNodesById(videoNodesById);
    }, [videoNodesById]);
    useEffect(() => {
        useCanvasUiStore.getState().setTextEditRequest(editingNodeId ? { nodeId: editingNodeId, version: editRequestNonce } : null);
    }, [editingNodeId, editRequestNonce]);
    useEffect(() => {
        useCanvasUiStore.getState().setSelectedBackgroundLabel(selectedBackgroundLabel);
    }, [selectedBackgroundLabel]);
    useEffect(() => {
        useCanvasUiStore.getState().setBatchUiState({
            openingRootIds: openingBatchIds,
            collapsingRootIds: collapsingBatchIds,
            imagePreviewsByRootId: batchCardStacks.imagePreviewsByRootId,
            cardStackTransformsByNodeId: batchCardStacks.transformsByNodeId,
        });
    }, [batchCardStacks, collapsingBatchIds, openingBatchIds]);
    const onNodesChange = useMemo(
        () =>
            createNodesChangeHandler(setNodes, (nodeIds) => {
                const allIds = new Set(nodeIds);
                let expanded = true;
                while (expanded) {
                    expanded = false;
                    nodesRef.current.forEach((node) => {
                        const before = allIds.size;
                        if (allIds.has(node.id) && isBackgroundNode(node)) node.memberNodeIds.forEach((memberId) => allIds.add(memberId));
                        if (allIds.has(node.id) && isImageNode(node)) node.grouping.childIds.forEach((childId) => allIds.add(childId));
                        expanded ||= allIds.size !== before;
                    });
                }
                if (allIds.size !== nodeIds.size) {
                    setSelectedNodeIds((current) => new Set([...current].filter((id) => !allIds.has(id))));
                }
                cancelVideoCompositionTasksForDeletedNodes(allIds);
                if ([...allIds].some((id) => nodesRef.current.some((node) => node.id === id && isAudioNode(node)))) {
                    stopCanvasAudio();
                }
                const { finishNodeUpload, clearPromptDraft } = useCanvasUiStore.getState();
                allIds.forEach((id) => {
                    audioUploadScope.current.delete(id);
                    finishNodeUpload(id);
                    clearPromptDraft(id);
                });
                setAudioTrimNodeId((current) => (current && allIds.has(current) ? null : current));
                setVideoTrimNodeId((current) => (current && allIds.has(current) ? null : current));
                setConnections((currentConnections) => {
                    const remainingConnections = currentConnections.filter((connection) => !allIds.has(connection.source.nodeId) && !allIds.has(connection.target.nodeId));
                    // 撤销后重复的节点删除通知不应生成新历史、清空重做记录。
                    return remainingConnections.length === currentConnections.length ? currentConnections : remainingConnections;
                });
                return allIds;
            }),
        [cancelVideoCompositionTasksForDeletedNodes, translate.locale],
    );
    const onEdgesChange = useMemo(() => createEdgesChangeHandler(setConnections), [translate.locale]);
    const onConnect = useMemo(() => createConnectHandler(setConnections, connectionsRef, nodesRef, (errorMessage) => message.warning(errorMessage)), [message, translate.locale]);

    const handleGenerateAudio = useCallback(
        async (
            node: CanvasAudioNode,
            prompt: string,
            options?: {
                skipReferenceUploadPrompt?: boolean;
                preparedReferences?: PreparedBatchReferences;
                silentValidationToast?: boolean;
            },
        ): Promise<CanvasAgentToolResult> => {
            const text = prompt.trim();
            const model = node.content.model || effectiveConfig.audioModel;
            if (!model || !isAiConfigReady(effectiveConfig, model)) {
                if (!options?.silentValidationToast) message.warning(translate("canvas.selectAudioModel"));
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.selectAudioModel")));
            }
            const seedAudioMode = resolveEvolinkSeedAudioMode(effectiveConfig, model);
            const seedAudioSpec = seedAudioMode ? SEED_AUDIO_MODE_SPECS[seedAudioMode] : null;
            if (!text && !(seedAudioSpec && !seedAudioSpec.promptRequired)) {
                if (!options?.silentValidationToast) message.warning(translate("canvas.speechPromptPlaceholder"));
                return failedCanvasGenerationResult(node.id, canvasError("invalid_parameter", translate("canvas.speechPromptPlaceholder"), "prompt"));
            }
            if (isGenerationRunning(node.id)) {
                return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.nodeIsGeneratingWaitForCompletion")));
            }
            const speed = clampSpeechSpeed(node.content.speed);
            const pitch = clampSpeechPitch(node.content.pitch);
            const volume = clampSpeechVolume(node.content.volume);
            const language = clampSpeechLanguage(node.content.language);
            const speechContext = buildNodeGenerationContext(node.id, nodesRef.current, connectionsRef.current, text, {
                assets: useAssetStore.getState().assets,
                supportsAudioInput: Boolean(seedAudioSpec && seedAudioSpec.maxAudios > 0),
            });
            const mergedAudioContext = mergeAudioNodePersistedReferences(node, speechContext);

            if (seedAudioMode && seedAudioSpec) {
                const validation = validateSeedAudioGeneration({
                    mode: seedAudioMode,
                    prompt: mergedAudioContext.prompt.trim() || text,
                    imageCount: mergedAudioContext.referenceImages.length,
                    videoCount: mergedAudioContext.referenceVideos.length,
                    videoDurationsSeconds: mergedAudioContext.referenceVideos.map((v) =>
                        typeof v.durationMs === "number" && v.durationMs > 0 ? v.durationMs / 1000 : undefined,
                    ),
                    audioCount: mergedAudioContext.referenceAudios.length,
                    audioDurationsSeconds: mergedAudioContext.referenceAudios.map((a) =>
                        typeof a.durationMs === "number" && a.durationMs > 0 ? a.durationMs / 1000 : undefined,
                    ),
                    audioSizesBytes: mergedAudioContext.referenceAudios.map((a) => a.bytes),
                    settings: node.content.seedAudio,
                });
                if (!validation.valid) {
                    const errorMessage = validation.errors[0] || "参数校验未通过";
                    if (!options?.silentValidationToast) message.warning(errorMessage);
                    return failedCanvasGenerationResult(node.id, canvasError("invalid_parameter", errorMessage));
                }
            }

            let referenceImages: ReferenceImage[] | null;
            let referenceAudios: ReferenceAudio[] | null;
            let referenceVideos: ReferenceVideo[] = mergedAudioContext.referenceVideos;
            if (options?.preparedReferences) {
                referenceImages = options.preparedReferences.referenceImages;
                referenceAudios = options.preparedReferences.referenceAudios;
            } else if (options?.skipReferenceUploadPrompt) {
                const hasMissingImages = findMissingReferenceObjectStorageImages(mergedAudioContext.referenceImages).length > 0;
                const hasMissingAudios = findMissingReferenceObjectStorageAudios(mergedAudioContext.referenceAudios).length > 0;
                const hasMissingVideos = seedAudioMode
                    ? findMissingReferenceObjectStorageVideos(
                          referenceVideos.map((v) => ({
                              sourceUrl: v.url,
                              storageKey: v.storageKey,
                              mimeType: v.type,
                              objectStorage: v.objectStorage,
                          })),
                      ).length > 0
                    : false;
                if (hasMissingImages || hasMissingAudios || hasMissingVideos) {
                    return failedCanvasGenerationResult(node.id, canvasError("configuration", translate("canvas.batchExecuteSkippedReferenceNotReady")));
                }
                referenceImages = mergedAudioContext.referenceImages;
                referenceAudios = mergedAudioContext.referenceAudios;
            } else {
                referenceImages = await ensureVideoReferenceImagesObjectStorage(mergedAudioContext.referenceImages);
                if (!referenceImages) return canceledCanvasGenerationResult();
                referenceAudios = await ensureVideoReferenceAudiosObjectStorage(mergedAudioContext.referenceAudios);
                if (!referenceAudios) return canceledCanvasGenerationResult();
                if (seedAudioMode && referenceVideos.length > 0) {
                    const missingVideoInputs = findMissingReferenceObjectStorageVideos(
                        referenceVideos.map((v) => ({
                            sourceUrl: v.url,
                            storageKey: v.storageKey,
                            mimeType: v.type,
                            objectStorage: v.objectStorage,
                        })),
                    );
                    if (missingVideoInputs.length > 0) {
                        const uploadKey = "canvas-seed-audio-video-upload";
                        message.open({ key: uploadKey, type: "loading", content: "正在上传参考视频至对象存储...", duration: 0 });
                        try {
                            const uploadedVideos = await uploadMissingReferenceVideosToObjectStorage(
                                referenceVideos.map((v) => ({
                                    sourceUrl: v.url,
                                    storageKey: v.storageKey,
                                    mimeType: v.type,
                                    objectStorage: v.objectStorage,
                                })),
                            );
                            referenceVideos = referenceVideos.map((v, idx) => ({
                                ...v,
                                objectStorage: uploadedVideos[idx]?.objectStorage ?? v.objectStorage,
                            }));
                            message.success({ key: uploadKey, content: "参考视频上传完成", duration: 2 });
                        } catch (uploadError) {
                            message.error({ key: uploadKey, content: uploadError instanceof Error ? uploadError.message : "参考视频上传失败", duration: 4 });
                            return failedCanvasGenerationResult(node.id, readAiTaskError(uploadError));
                        }
                    }
                }
            }

            const controller = startGenerationRequest(node.id, node.id, node.id);
            setRunningNodeId(node.id);
            const reconciledSlots = seedAudioMode && seedAudioSpec
                ? reconcileSeedAudioSlots(node.content.seedAudio?.audioSlots, referenceAudios.length, { allowSpeakers: seedAudioSpec.allowSpeakers })
                : undefined;
            const nextSeedAudioSettings = seedAudioMode
                ? { ...(node.content.seedAudio || {}), audioSlots: reconciledSlots }
                : undefined;

            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? applyCanvasNodeAttributes(item, {
                              status: NODE_STATUS_LOADING,
                              errorDetails: "",
                              prompt: text,
                              model,
                              speed,
                              pitch,
                              volume,
                              language,
                              ...(nextSeedAudioSettings ? { seedAudio: nextSeedAudioSettings } : {}),
                          })
                        : item,
                ),
            );
            try {
                const sourceDurationSeconds = resolveAudioSourceDurationSeconds(seedAudioMode, referenceVideos, referenceAudios);
                const taskParameters: Record<string, unknown> = seedAudioMode
                    ? {
                          seedAudio: buildSeedAudioTaskParameters(seedAudioMode, {
                              audioReferenceCount: referenceAudios.length,
                              settings: nextSeedAudioSettings,
                          }),
                          ...(sourceDurationSeconds !== undefined ? { sourceDurationSeconds } : {}),
                      }
                    : {
                          speed,
                          pitch,
                          volume,
                          language,
                          ...(sourceDurationSeconds !== undefined ? { sourceDurationSeconds } : {}),
                      };
                const task = await createAiTask({
                    taskType: "audio",
                    prompt: mergedAudioContext.prompt.trim() || text,
                    model,
                    generationSource: "canvas",
                    parameters: taskParameters,
                    references: referenceImages.map((image) => ({
                        id: image.id,
                        name: image.name,
                        mimeType: image.type,
                        storageKey: image.storageKey,
                        url: image.objectStorage?.url || image.url || (/^https?:\/\//i.test(image.dataUrl || "") ? image.dataUrl : undefined),
                    })),
                    ...(seedAudioMode && referenceVideos.length > 0
                        ? {
                              videoReferences: referenceVideos.map((video) => ({
                                  id: video.id,
                                  name: video.name,
                                  mimeType: video.type,
                                  storageKey: video.storageKey,
                                  url: video.objectStorage?.url || video.url,
                              })),
                          }
                        : {}),
                    audioReferences: referenceAudios.map((audio) => ({
                        id: audio.id,
                        name: audio.name,
                        mimeType: audio.type,
                        storageKey: audio.storageKey,
                        url: audio.objectStorage?.url || audio.url,
                        ...(audio.trimStartMs !== undefined ? { trimStartMs: audio.trimStartMs } : {}),
                        ...(audio.trimEndMs !== undefined ? { trimEndMs: audio.trimEndMs } : {}),
                    })),
                });
                if (controller.signal.aborted) {
                    void cancelAiTask(task.id).catch(() => {});
                    return canceledCanvasGenerationResult();
                }
                setNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { taskId: task.id }) : item)));
                const completed = await waitAiTask(task.id, { signal: controller.signal });
                if (seedAudioMode) {
                    const appliedSnapshot = applyAudioTaskResultAtomic(node.id, completed);
                    const createdIds = [
                        ...appliedSnapshot.derivedAudioNodeIds,
                        ...(appliedSnapshot.derivedVideoNodeId ? [appliedSnapshot.derivedVideoNodeId] : []),
                    ];
                    return canvasGenerationResult([node.id, ...createdIds], [], { mode: "audio", model, prompt: text });
                }
                const media = (completed.resultData as { item?: { url?: string; storageKey?: string; mimeType?: string; bytes?: number; durationMs?: number; objectStorage?: CanvasAudioNode["content"]["objectStorage"] } } | null)?.item;
                if (!media?.url && !media?.storageKey) throw new Error(translate("common.generationFailed"));
                setNodes((prev) => prev.map((current) => {
                    if (current.id !== node.id || !isAudioNode(current)) return current;
                    const content = { ...current.content, source: media.url || "", storageKey: media.storageKey, mimeType: media.mimeType, bytes: media.bytes, objectStorage: media.objectStorage };
                    if (media.durationMs) content.durationMilliseconds = media.durationMs;
                    else delete content.durationMilliseconds;
                    delete content.trimStartMilliseconds;
                    delete content.trimEndMilliseconds;
                    return { ...current, title: current.title || text.slice(0, 32), execution: { phase: "succeeded", progress: 100, taskId: task.id }, content };
                }));
                return canvasGenerationResult([node.id], [], { mode: "audio", model, prompt: text });
            } catch (error) {
                if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return canceledCanvasGenerationResult();
                const details = readAiTaskError(error);
                if (isInsufficientCreditsError(error)) return failedCanvasGenerationResult(node.id, details);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? applyCanvasNodeAttributes(item, { status: "error", errorDetails: details.message }) : item)));
                message.error(details.message);
                return failedCanvasGenerationResult(node.id, details);
            } finally {
                finishGenerationRequest(node.id, controller);
                setRunningNodeId((current) => (current === node.id ? null : current));
            }
        },
        [applyAudioTaskResultAtomic, effectiveConfig, ensureVideoReferenceAudiosObjectStorage, ensureVideoReferenceImagesObjectStorage, finishGenerationRequest, isAiConfigReady, isGenerationRunning, message, startGenerationRequest, translate],
    );

    const handleBatchExecuteSelection = useCallback(
        async (targetNodeIds?: string[]) => {
            if (batchExecutingRef.current) return;
            const summary = analyzeCanvasSelection({
                selectedNodeIds: targetNodeIds ?? selectedNodeIdsRef.current,
                allNodes: nodesRef.current,
                hiddenBatchNodeIds,
                uploadingNodeIds: useCanvasUiStore.getState().uploadingNodeIds,
                isNodeBusy: (nodeId) => isGenerationRunning(nodeId) || batchPendingNodeIdsRef.current.has(nodeId),
            });
            if (!summary.executableNodes.length) {
                message.info(translate("canvas.noPendingNodesToExecute"));
                return;
            }

            batchExecutingRef.current = true;
            setBatchExecuting(true);
            try {
                type BatchPlan = {
                    node: CanvasBatchExecutableNode;
                    mode: "image" | "video" | "audio";
                    prompt: string;
                    styleIds?: number[];
                    styleSnapshots?: GenerationStyleSnapshot[];
                    referenceImages: ReferenceImage[];
                    referenceAudios: ReferenceAudio[];
                    preparedReferences?: PreparedBatchReferences;
                };
                const plans: BatchPlan[] = [];
                const skipped: Array<{ title: string; reason: string }> = [];
                const charges: Array<{ model?: string | null; credits?: string | number | null }> = [];
                const liveAssets = useAssetStore.getState().assets;
                const isTeam = Boolean(useTeamStore.getState().team);
                let remainingPassQuota = myImagePass?.hasActivePass && !isTeam ? myImagePass.remainingToday : 0;

                for (const node of summary.executableNodes) {
                    const nodeLabel = node.title || node.id;
                    if (isAudioNode(node)) {
                        const prompt = (node.content.prompt || "").trim();
                        const model = node.content.model || effectiveConfig.audioModel;
                        if (!model || !isAiConfigReady(effectiveConfig, model)) {
                            skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedMissingModel") });
                            continue;
                        }
                        const seedAudioMode = resolveEvolinkSeedAudioMode(effectiveConfig, model);
                        const seedAudioSpec = seedAudioMode ? SEED_AUDIO_MODE_SPECS[seedAudioMode] : null;
                        if (!prompt && !(seedAudioSpec && !seedAudioSpec.promptRequired)) {
                            skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedMissingPrompt") });
                            continue;
                        }
                        const ctx = mergeAudioNodePersistedReferences(
                            node,
                            buildNodeGenerationContext(node.id, nodesRef.current, connectionsRef.current, prompt, {
                                assets: liveAssets,
                                supportsAudioInput: Boolean(seedAudioSpec && seedAudioSpec.maxAudios > 0),
                            }),
                        );
                        if (seedAudioMode) {
                            const hasMissingVideos = findMissingReferenceObjectStorageVideos(
                                ctx.referenceVideos.map((v) => ({
                                    sourceUrl: v.url,
                                    storageKey: v.storageKey,
                                    mimeType: v.type,
                                    objectStorage: v.objectStorage,
                                })),
                            ).length > 0;
                            if (hasMissingVideos) {
                                skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedReferenceNotReady") });
                                continue;
                            }
                        }
                        const audioPrompt = ctx.prompt.trim() || prompt;
                        const sourceDurationSeconds = resolveAudioSourceDurationSeconds(seedAudioMode, ctx.referenceVideos, ctx.referenceAudios);
                        const credits = requestCreditCost({
                            modelCosts: effectiveConfig.modelCosts,
                            model,
                            taskType: "audio",
                            count: 1,
                            prompt: audioPrompt,
                            promptLength: countAudioPromptCodePoints(audioPrompt),
                            sourceDurationSeconds,
                        });
                        charges.push({ model, credits });
                        plans.push({
                            node,
                            mode: "audio",
                            prompt,
                            referenceImages: ctx.referenceImages,
                            referenceAudios: ctx.referenceAudios,
                        });
                        continue;
                    }

                    const mode: "image" | "video" = isImageNode(node) ? "image" : "video";
                    let generationConfig = buildGenerationConfig(canvasEffectiveConfig, node, mode);
                    if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                        skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedMissingModel") });
                        continue;
                    }
                    const rawPrompt = readCanvasNodePrompt(node);
                    let generationContext: Awaited<ReturnType<typeof hydrateNodeGenerationContext>>;
                    try {
                        generationContext = await hydrateNodeGenerationContext(
                            buildNodeGenerationContext(node.id, nodesRef.current, connectionsRef.current, rawPrompt, {
                                assets: liveAssets,
                                supportsAudioInput: videoNodeSupportsAudio(node),
                            }),
                            mode,
                        );
                    } catch {
                        skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedReferenceNotReady") });
                        continue;
                    }

                    if (mode === "image") {
                        if (generationContext.referenceAudios.length > 0) {
                            skipped.push({ title: nodeLabel, reason: translate("canvas.audioInputRequiresAVideoNode") });
                            continue;
                        }
                        const effectivePrompt = generationContext.prompt.trim();
                        if (!effectivePrompt) {
                            skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedMissingPrompt") });
                            continue;
                        }
                        const mjVersion = resolveEvolinkMidjourneyVersion(generationConfig, generationConfig.imageModel || generationConfig.model);
                        if (mjVersion) {
                            const mjValidation = validateMidjourneyParams(mjVersion, generationConfig.midjourney, {
                                prompt: effectivePrompt,
                                referenceCount: generationContext.referenceImages.length,
                            });
                            if (mjValidation.errors.length > 0) {
                                skipped.push({ title: nodeLabel, reason: mjValidation.errors[0] });
                                continue;
                            }
                        }
                        const count = mjVersion ? 1 : normalizeImageGenerationCount(generationConfig.count);
                        const simulatedPass = myImagePass
                            ? { ...myImagePass, remainingToday: remainingPassQuota }
                            : null;
                        const coveredByPass = isImagePassCoveringRequest(simulatedPass, {
                            model: generationConfig.model,
                            resolution: generationConfig.imageResolution,
                            count,
                            isTeam,
                        });
                        if (coveredByPass) {
                            remainingPassQuota = Math.max(0, remainingPassQuota - count);
                        } else {
                            const credits = requestCreditCost({
                                modelCosts: canvasEffectiveConfig.modelCosts,
                                model: generationConfig.model,
                                taskType: "image",
                                count,
                                resolution: generationConfig.imageResolution,
                                referenceImageCount: generationContext.referenceImages.length,
                                promptLength: effectivePrompt.length,
                            });
                            charges.push({ model: generationConfig.model, credits });
                        }
                        plans.push({
                            node,
                            mode: "image",
                            prompt: rawPrompt,
                            styleIds: node.generation.generationStyleIds,
                            styleSnapshots: node.generation.generationStyleSnapshots,
                            referenceImages: generationContext.referenceImages,
                            referenceAudios: [],
                        });
                        continue;
                    }

                    // video 节点预检
                    if (!isVideoNode(node)) continue;
                    const savedReferences = await resolveVideoGenerationReferences(node.generation);
                    if (savedReferences?.incomplete) {
                        skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedReferenceNotReady") });
                        continue;
                    }
                    if (savedReferences) {
                        generationContext = {
                            ...generationContext,
                            referenceImages: mergeUniqueReferences(generationContext.referenceImages, savedReferences.referenceImages),
                            referenceVideos: mergeUniqueReferences(generationContext.referenceVideos, savedReferences.referenceVideos),
                            referenceAudios: generationContext.referenceAudios.length ? generationContext.referenceAudios : savedReferences.referenceAudios,
                        };
                    }
                    const referenceMode = resolveVideoGenerationMode(generationConfig.videoGenerationMode || "text-to-video", {
                        image: generationContext.referenceImages.length,
                        video: generationContext.referenceVideos.length,
                        audio: generationContext.referenceAudios.length,
                    });
                    if (referenceMode !== generationConfig.videoGenerationMode) {
                        generationConfig = { ...generationConfig, videoGenerationMode: referenceMode };
                    }
                    if (isSingleVideoMode(generationConfig.videoGenerationMode) && generationContext.referenceVideos.length === 1) {
                        const detectedSeconds = await probeVideoDurationSeconds(generationContext.referenceVideos[0]);
                        if (detectedSeconds === null && generationConfig.videoGenerationMode === "deep-motion-capture") {
                            skipped.push({ title: nodeLabel, reason: translate("generation.motionCaptureDuration") });
                            continue;
                        }
                        if (detectedSeconds !== null) {
                            generationConfig = { ...generationConfig, videoSeconds: String(detectedSeconds) };
                        }
                    }
                    if (!isBatchVideoPromptSatisfied(generationContext.prompt, generationConfig.videoGenerationMode)) {
                        skipped.push({ title: nodeLabel, reason: translate("canvas.batchExecuteSkippedMissingPrompt") });
                        continue;
                    }
                    const videoQuote = quoteVideoGeneration({
                        config: generationConfig,
                        model: generationConfig.model,
                        mode: generationConfig.videoGenerationMode,
                        resolution: generationConfig.vquality,
                        seconds: generationConfig.videoSeconds,
                        imageReferenceCount: generationContext.referenceImages.length,
                        videoReferenceCount: generationContext.referenceVideos.length,
                        audioReferenceCount: generationContext.referenceAudios.length,
                        taskCount: normalizeVideoGenerationCount(generationConfig.count),
                    });
                    if (!videoQuote.available) {
                        skipped.push({ title: nodeLabel, reason: videoQuote.reason });
                        continue;
                    }
                    charges.push({ model: generationConfig.model, credits: videoQuote.credits });
                    plans.push({
                        node,
                        mode: "video",
                        prompt: rawPrompt,
                        styleIds: node.generation.generationStyleIds,
                        styleSnapshots: node.generation.generationStyleSnapshots,
                        referenceImages: generationContext.referenceImages,
                        referenceAudios: generationContext.referenceAudios,
                    });
                }

                const formatSkippedSummary = () => {
                    const preview = skipped.slice(0, 3).map((item) => `${item.title}（${item.reason}）`).join("、");
                    if (skipped.length <= 3) return preview;
                    return `${preview} ${translate("canvas.batchExecuteSkippedSummaryMore", { value0: skipped.length - 3 })}`;
                };

                if (!plans.length) {
                    message.warning(translate("canvas.batchExecuteAllSkipped", { value0: skipped.length, value1: formatSkippedSummary() }));
                    return;
                }

                // 阶段 3：整组积分预检（个人空间已覆盖的畅享卡图片节点不计入 charges）
                if (charges.length > 0) {
                    const requirement = modelCreditRequirement(charges);
                    if (
                        requirement.requiredCredits !== undefined &&
                        creditAmount(requirement.requiredCredits).gt(0) &&
                        hasInsufficientCredits(requirement.requiredCredits, requirement.availableCredits)
                    ) {
                        showInsufficientCredits(
                            translate("canvas.insufficientCreditsAssetsNeedAvailable", {
                                value0: plans.length,
                                value1: requirement.requiredCredits,
                                value2: requirement.availableCredits ?? 0,
                            }),
                        );
                        return;
                    }
                }

                // 阶段 4：跨 video/audio 计划去重并最多弹窗 1 次统一上传缺失参考素材
                const uploadPlans = plans.filter((plan) => plan.mode === "video" || plan.mode === "audio");
                const { missingImages, missingAudios } = collectBatchMissingReferences(uploadPlans);
                if (missingImages.length > 0 || missingAudios.length > 0) {
                    const confirmed = await new Promise<boolean>((resolve) => {
                        const title =
                            missingImages.length > 0 && missingAudios.length > 0
                                ? translate("canvas.uploadReferenceToCloudStorage")
                                : missingImages.length > 0
                                  ? translate("canvas.uploadReferenceToCloudStorage")
                                  : translate("canvas.uploadReferenceAudioToCloudStorage");
                        const content =
                            missingImages.length > 0 && missingAudios.length > 0
                                ? translate("canvas.referenceMediaHaveNotBeenUploadedToCloudStorage", { value0: missingImages.length, value1: missingAudios.length })
                                : missingImages.length > 0
                                  ? translate("canvas.referenceImagesHaveNotBeenUploadedToCloudStorage", { value0: missingImages.length })
                                  : translate("canvas.referenceAudioClipsHaveNotBeenUploadedToCloud", { value0: missingAudios.length });
                        modal.confirm({
                            title,
                            content,
                            okText: translate("canvas.uploadAndGenerate"),
                            cancelText: translate("canvas.cancel"),
                            onOk: () => resolve(true),
                            onCancel: () => resolve(false),
                        });
                    });
                    if (!confirmed) return;

                    const uploadMessageKey = "canvas-batch-reference-upload";
                    message.open({
                        key: uploadMessageKey,
                        type: "loading",
                        content:
                            missingImages.length > 0
                                ? translate("canvas.uploadingReferenceImagesToCloudStoragePleaseWait", { value0: missingImages.length })
                                : translate("canvas.uploadingReferenceAudioClipsToCloudStoragePleaseWait", { value0: missingAudios.length }),
                        duration: 0,
                    });
                    try {
                        const [uploadedImages, uploadedAudios] = await Promise.all([
                            missingImages.length > 0 ? uploadMissingReferenceImagesToObjectStorage(missingImages) : Promise.resolve([] as ReferenceImage[]),
                            missingAudios.length > 0 ? uploadMissingReferenceAudiosToObjectStorage(missingAudios) : Promise.resolve([] as ReferenceAudio[]),
                        ]);
                        const uploadedImageByKey = new Map<string, ReferenceImage>();
                        const imageObjectStorageByNodeId = new Map<string, ReferenceImage["objectStorage"]>();
                        missingImages.forEach((orig, index) => {
                            const next = uploadedImages[index];
                            if (!next) return;
                            uploadedImageByKey.set(readBatchReferenceImageKey(orig), next);
                            if (next.objectStorage?.url) imageObjectStorageByNodeId.set(orig.id, next.objectStorage);
                        });

                        const uploadedAudioByKey = indexUploadedAudioReferences(missingAudios, uploadedAudios);
                        const audioObjectStorageByNodeId = new Map<string, ReferenceAudio["objectStorage"]>();
                        missingAudios.forEach((orig, index) => {
                            const next = uploadedAudios[index];
                            if (!next) return;
                            if (next.objectStorage?.url && orig.trimStartMs === undefined && orig.trimEndMs === undefined) {
                                audioObjectStorageByNodeId.set(orig.id, next.objectStorage);
                            }
                        });

                        if (imageObjectStorageByNodeId.size > 0 || audioObjectStorageByNodeId.size > 0) {
                            setNodes((prev) =>
                                prev.map((node) => {
                                    const imgStorage = imageObjectStorageByNodeId.get(node.id);
                                    if (imgStorage?.url) return applyCanvasNodeAttributes(node, { objectStorage: imgStorage });
                                    const audioStorage = audioObjectStorageByNodeId.get(node.id);
                                    if (audioStorage?.url) return applyCanvasNodeAttributes(node, { objectStorage: audioStorage });
                                    return node;
                                }),
                            );
                        }

                        for (const plan of uploadPlans) {
                            plan.preparedReferences = {
                                referenceImages: plan.referenceImages.map((img) => uploadedImageByKey.get(readBatchReferenceImageKey(img)) || img),
                                referenceAudios: plan.referenceAudios.map((audio) => resolveUploadedAudioReference(audio, uploadedAudioByKey)),
                            };
                        }
                        message.success({ key: uploadMessageKey, content: translate("canvas.referenceImagesUploadedToCloudStorage"), duration: 2 });
                    } catch (error) {
                        message.error({
                            key: uploadMessageKey,
                            content: error instanceof Error ? error.message : translate("canvas.failedToUploadReference"),
                            duration: 4,
                        });
                        return;
                    }
                } else {
                    for (const plan of uploadPlans) {
                        plan.preparedReferences = {
                            referenceImages: plan.referenceImages,
                            referenceAudios: plan.referenceAudios,
                        };
                    }
                }

                // 阶段 5：同步标记 batchPendingNodeIds，汇总反馈后并发启动所有计划，单节点 finally 移除 pending 态
                const startedIds = plans.map((plan) => plan.node.id);
                const nextPending = new Set(batchPendingNodeIdsRef.current);
                startedIds.forEach((id) => nextPending.add(id));
                batchPendingNodeIdsRef.current = nextPending;
                setBatchPendingNodeIds(new Set(nextPending));

                if (skipped.length > 0) {
                    message.warning(translate("canvas.batchExecuteStartedWithSkipped", { value0: plans.length, value1: skipped.length, value2: formatSkippedSummary() }));
                } else {
                    message.success(translate("canvas.batchExecuteStarted", { value0: plans.length }));
                }

                void Promise.allSettled(
                    plans.map(async (plan) => {
                        try {
                            if (plan.mode === "audio" && isAudioNode(plan.node)) {
                                await handleGenerateAudio(plan.node, plan.prompt, {
                                    skipReferenceUploadPrompt: true,
                                    preparedReferences: plan.preparedReferences,
                                    silentValidationToast: true,
                                });
                                return;
                            }
                            await handleGenerateNode(
                                plan.node.id,
                                plan.mode,
                                plan.prompt,
                                false,
                                undefined,
                                { ids: plan.styleIds, snapshots: plan.styleSnapshots },
                                {
                                    preserveSelectionAndViewport: true,
                                    skipReferenceUploadPrompt: true,
                                    preparedReferences: plan.preparedReferences,
                                    silentValidationToast: true,
                                },
                            );
                        } finally {
                            const updated = new Set(batchPendingNodeIdsRef.current);
                            updated.delete(plan.node.id);
                            batchPendingNodeIdsRef.current = updated;
                            setBatchPendingNodeIds(new Set(updated));
                        }
                    }),
                );
            } finally {
                batchExecutingRef.current = false;
                setBatchExecuting(false);
            }
        },
        [canvasEffectiveConfig, effectiveConfig, handleGenerateAudio, handleGenerateNode, hiddenBatchNodeIds, isAiConfigReady, isGenerationRunning, message, modal, myImagePass, translate, videoNodeSupportsAudio],
    );

    const handleBatchDownloadSelection = useCallback(
        async (targetNodeIds?: string[]) => {
            if (batchDownloadingRef.current) return;
            const summary = analyzeCanvasSelection({
                selectedNodeIds: targetNodeIds ?? selectedNodeIdsRef.current,
                allNodes: nodesRef.current,
                hiddenBatchNodeIds,
            });
            if (!summary.downloadableNodes.length) {
                message.info(translate("canvas.noDownloadableNodesSelected"));
                return;
            }

            const controller = new AbortController();
            const messageKey = BATCH_DOWNLOAD_MESSAGE_KEY;
            batchDownloadScopeRef.current = { controller, messageKey };
            batchDownloadingRef.current = true;
            setBatchDownloading(true);
            message.open({ key: messageKey, type: "loading", content: translate("canvas.batchDownloadPreparing"), duration: 0 });

            try {
                const result = await executeCanvasBatchDownload({
                    nodes: summary.downloadableNodes,
                    canvasTitle: currentDocumentTitle,
                    defaultCanvasTitle: translate("canvas.untitledCanvas"),
                    archiveSuffix: translate("canvas.batchDownloadArchiveSuffix"),
                    defaultFileNames: {
                        text: translate("canvas.defaultTextFileName"),
                        script: translate("canvas.defaultScriptFileName"),
                        image: translate("canvas.defaultImageFileName"),
                        video: translate("canvas.defaultVideoFileName"),
                        audio: translate("canvas.defaultAudioFileName"),
                    },
                    signal: controller.signal,
                    onProgress: (progress) => {
                        if (controller.signal.aborted) return;
                        const content =
                            progress.phase === "preparing"
                                ? translate("canvas.batchDownloadPreparing")
                                : progress.phase === "packing"
                                  ? translate("canvas.batchDownloadPacking")
                                  : translate("canvas.batchDownloadProgress", { value0: progress.completed, value1: progress.total });
                        message.open({ key: messageKey, type: "loading", content, duration: 0 });
                    },
                });
                if (controller.signal.aborted || result.status === "aborted") {
                    message.destroy(messageKey);
                    return;
                }
                if (result.status === "empty") {
                    message.info({ key: messageKey, content: translate("canvas.noDownloadableNodesSelected"), duration: 3 });
                    return;
                }
                if (result.status === "size_limit_exceeded") {
                    const content =
                        result.stage === "estimate"
                            ? translate("canvas.batchDownloadEstimateExceeded", {
                                  value0: formatBatchDownloadSize(result.actualBytes),
                                  value1: formatBatchDownloadSize(result.maxBytes),
                              })
                            : translate("canvas.batchDownloadStreamExceeded", {
                                  value0: formatBatchDownloadSize(result.maxBytes),
                              });
                    message.warning({ key: messageKey, content, duration: 5 });
                    return;
                }
                if (result.succeededCount === 0) {
                    message.error({ key: messageKey, content: translate("canvas.batchDownloadFailed"), duration: 4 });
                    return;
                }
                if (result.failedItems.length > 0) {
                    message.warning({
                        key: messageKey,
                        content: translate("canvas.batchDownloadPartialSuccess", { value0: result.succeededCount, value1: result.failedItems.length }),
                        duration: 4,
                    });
                    return;
                }
                message.success({ key: messageKey, content: translate("canvas.batchDownloadSuccess", { value0: result.succeededCount }), duration: 3 });
            } catch (error) {
                if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
                    message.destroy(messageKey);
                    return;
                }
                message.error({ key: messageKey, content: error instanceof Error ? error.message : translate("canvas.batchDownloadFailed"), duration: 4 });
            } finally {
                if (batchDownloadScopeRef.current?.controller === controller) {
                    batchDownloadScopeRef.current = null;
                }
                batchDownloadingRef.current = false;
                setBatchDownloading(false);
            }
        },
        [currentDocumentTitle, hiddenBatchNodeIds, message, translate],
    );

    nodeActionsImplRef.current = {
        onInfo: (n) => setInfoNodeId(n.id),
        onTitleChange: handleNodeTitleChange,
        onEditText: openTextEditor,
        onContentChange: handleNodeContentChange,
        onDecreaseFont: (node) => {
            if (isTextNode(node)) handleConfigNodeChange(node.id, { fontSize: Math.max(20, node.content.fontSize - 2) });
        },
        onIncreaseFont: (node) => {
            if (isTextNode(node)) handleConfigNodeChange(node.id, { fontSize: Math.min(48, node.content.fontSize + 2) });
        },
        onGenerateImage: (node) => {
            if (isTextNode(node) && node.content.text) void handleGenerateNode(node.id, "image", node.content.text);
        },
        onGenerateAudio: handleGenerateAudio,
        onAudioMetadata: (nodeId, metadata) => {
            setNodes((prev) => prev.map((item) => {
                if (item.id !== nodeId || !isAudioNode(item)) return item;
                const hasDuration = (item.content.durationMilliseconds || 0) > 0;
                const hasPeaks = item.content.waveformPeaks.length > 0;
                if ((hasDuration || !metadata.durationMs) && (hasPeaks || !metadata.waveformPeaks?.length)) return item;
                return applyCanvasNodeAttributes(item, {
                    durationMs: hasDuration ? undefined : metadata.durationMs,
                    waveformPeaks: hasPeaks ? undefined : metadata.waveformPeaks,
                });
            }));
        },
        onUpload: (n) => handleUploadRequest(n.id),
        onUploadObjectStorage: (n) => void uploadNodeObjectStorage(n),
        onDownload: (n) => downloadNodeImage(n),
        onSaveAsset: (n) => saveNodeAsset(n),
        onCrop: (n) => setCropNodeId(n.id),
        onTrim: (n) => {
            if (isVideoNode(n)) setVideoTrimNodeId(n.id);
            else setAudioTrimNodeId(n.id);
        },
        onSplit: (n) => setSplitNodeId(n.id),
        onViewImage: (n) => setPreviewNodeId(n.id),
        onViewVideo: (n) => {
            stopCanvasAudio();
            setPreviewNodeId(n.id);
        },
        onCaptureVideoFrame: captureVideoFrame,
        onRetry: (n) => (isStoryboardNode(n) ? void handleGenerateStoryboard(n) : void handleRetryNode(n)),
        onResumeFailedTask: (node) => {
            const taskId = node.execution.taskId;
            if (!taskId) return;
            setNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { phase: "running", errorMessage: "", progress: node.execution.progress || 0 }) : item)));
            void waitAiTask(taskId, {
                onProgress: (current) => setNodes((prev) => prev.map((item) => (item.id === node.id ? updateCanvasNodeExecution(item, { progress: current.progress || 0 }) : item))),
            }).then((completed) => {
                if (isAudioNode(node)) {
                    applyAudioTaskResultAtomic(node.id, completed);
                } else {
                    setNodes((prev) => updateNodeWithTaskResult(prev, node.id, completed));
                }
            }).catch((error) => {
                setNodes((prev) => markTaskNodeFailed(prev, node.id, error instanceof Error ? error.message : translate("canvas.failedToRecoverGeneration")));
            });
        },
        onOpenStoryboard: (node) => setStoryboardWorkspaceNodeId(node.id),
        onOpenDirectorDesk: (node) => setDirectorDeskWorkspaceNodeId(node.id),
        onOpenAssetCard: (node) => setOpenedAssetCardNodeId(node.id),
        onOpenScriptEditor: (node) => setEditingScriptNodeId(node.id),
        onUpdateScriptNode: handleUpdateScriptNode,
        onPickAssetForCard: openPickerForAssetCard,
        onUpdateAssetCard: handleUpdateAssetCard,
        onStoryboardInstructionChange: handleStoryboardInstructionChange,
        onStoryboardVisualStyleChange: handleStoryboardVisualStyleChange,
        onStoryboardModelChange: handleStoryboardModelChange,
        onGenerateStoryboard: (node) => void handleGenerateStoryboard(node),
        onVideoCompositionInputOrderChange: handleVideoCompositionInputOrderChange,
        onComposeVideo: (node) => void handleComposeVideo(node),
        onMissingTextModelConfig: () => showMissingAiConfig("text"),
        onToggleBatch: toggleBatchExpanded,
        onToggleFreeResize: (node) => handleConfigNodeChange(node.id, { freeResize: !node.frame.freeResize }),
        onDelete: (n) => confirmDeleteNodes(new Set([n.id])),
        onKeepToolbar: keepNodeToolbar,
        onHideToolbar: hideNodeToolbar,
        onMediaDimensions: (nodeId, source, naturalWidth, naturalHeight) => {
            if (naturalWidth <= 0 || naturalHeight <= 0) return;
            setNodes((nodes) => {
                const node = nodes.find((item) => item.id === nodeId);
                if (!node || !(isVideoNode(node) || isImageNode(node)) || node.content.source !== source) return nodes;
                const { frame } = node;
                const scale = Math.max(frame.width, frame.height) / Math.max(naturalWidth, naturalHeight);
                const width = naturalWidth * scale;
                const height = naturalHeight * scale;
                const resize = !frame.freeResize && (Math.abs(frame.width - width) > 1 || Math.abs(frame.height - height) > 1);
                if (!resize && frame.naturalWidth === naturalWidth && frame.naturalHeight === naturalHeight) return nodes;
                // 保留当前长边与左上角位置，自由缩放的图片仅更新原始分辨率。
                const updated = updateCanvasNodeFrame(node, { naturalWidth, naturalHeight, ...(resize ? { width, height } : {}) });
                return nodes.map((item) => (item.id === nodeId ? updated : item));
            });
        },
        onResize: (nodeId, width, height, position) => {
            handleNodeResize(nodeId, width, height, position);
        },
        onBackgroundTitleChange: handleBackgroundTitleChange,
        onBackgroundColorChange: handleBackgroundColorChange,
        onSelectBackgroundLabel: setSelectedBackgroundLabel,
        onBackgroundLabelsChange: handleBackgroundLabelsChange,
    };
    // 通过稳定代理引用隔离 NodeActionContext，避免单个节点更新时击穿全部 200+ 节点的 React.memo。
    const nodeActions = useMemo<NodeActions>(
        () => ({
            onInfo: (n) => nodeActionsImplRef.current.onInfo(n),
            onTitleChange: (id, title) => nodeActionsImplRef.current.onTitleChange?.(id, title),
            onEditText: (n) => nodeActionsImplRef.current.onEditText(n),
            onContentChange: (id, content) => nodeActionsImplRef.current.onContentChange?.(id, content),
            onDecreaseFont: (n) => nodeActionsImplRef.current.onDecreaseFont(n),
            onIncreaseFont: (n) => nodeActionsImplRef.current.onIncreaseFont(n),
            onGenerateImage: (n) => nodeActionsImplRef.current.onGenerateImage(n),
            onGenerateAudio: (n, prompt) => nodeActionsImplRef.current.onGenerateAudio?.(n, prompt),
            onAudioMetadata: (id, metadata) => nodeActionsImplRef.current.onAudioMetadata?.(id, metadata),
            onUpload: (n) => nodeActionsImplRef.current.onUpload(n),
            onUploadObjectStorage: (n) => nodeActionsImplRef.current.onUploadObjectStorage(n),
            onDownload: (n) => nodeActionsImplRef.current.onDownload(n),
            onSaveAsset: (n) => nodeActionsImplRef.current.onSaveAsset(n),
            onCrop: (n) => nodeActionsImplRef.current.onCrop(n),
            onTrim: (n) => nodeActionsImplRef.current.onTrim(n),
            onSplit: (n) => nodeActionsImplRef.current.onSplit(n),
            onViewImage: (n) => nodeActionsImplRef.current.onViewImage(n),
            onViewVideo: (n) => nodeActionsImplRef.current.onViewVideo(n),
            onCaptureVideoFrame: (n, video) => nodeActionsImplRef.current.onCaptureVideoFrame?.(n, video) ?? Promise.resolve(),
            onRetry: (n) => nodeActionsImplRef.current.onRetry(n),
            onResumeFailedTask: (n) => nodeActionsImplRef.current.onResumeFailedTask?.(n),
            onOpenStoryboard: (n) => nodeActionsImplRef.current.onOpenStoryboard(n),
            onOpenDirectorDesk: (n) => nodeActionsImplRef.current.onOpenDirectorDesk?.(n),
            onOpenAssetCard: (n) => nodeActionsImplRef.current.onOpenAssetCard?.(n),
            onOpenScriptEditor: (n) => nodeActionsImplRef.current.onOpenScriptEditor?.(n),
            onUpdateScriptNode: (id, patch) => nodeActionsImplRef.current.onUpdateScriptNode?.(id, patch),
            onPickAssetForCard: (n) => nodeActionsImplRef.current.onPickAssetForCard?.(n),
            onUpdateAssetCard: (id, patch) => nodeActionsImplRef.current.onUpdateAssetCard?.(id, patch),
            onStoryboardInstructionChange: (id, value) => nodeActionsImplRef.current.onStoryboardInstructionChange?.(id, value),
            onStoryboardVisualStyleChange: (id, value) => nodeActionsImplRef.current.onStoryboardVisualStyleChange?.(id, value),
            onStoryboardModelChange: (id, value) => nodeActionsImplRef.current.onStoryboardModelChange?.(id, value),
            onGenerateStoryboard: (n) => nodeActionsImplRef.current.onGenerateStoryboard?.(n),
            onVideoCompositionInputOrderChange: (id, ids) => nodeActionsImplRef.current.onVideoCompositionInputOrderChange?.(id, ids),
            onComposeVideo: (n) => nodeActionsImplRef.current.onComposeVideo?.(n),
            onMissingTextModelConfig: () => nodeActionsImplRef.current.onMissingTextModelConfig?.(),
            onToggleBatch: (id) => nodeActionsImplRef.current.onToggleBatch?.(id),
            onToggleFreeResize: (n) => nodeActionsImplRef.current.onToggleFreeResize(n),
            onDelete: (n) => nodeActionsImplRef.current.onDelete(n),
            onKeepToolbar: (id) => nodeActionsImplRef.current.onKeepToolbar?.(id),
            onHideToolbar: () => nodeActionsImplRef.current.onHideToolbar?.(),
            onMediaDimensions: (id, source, w, h) => nodeActionsImplRef.current.onMediaDimensions?.(id, source, w, h),
            onResize: (id, w, h, pos) => nodeActionsImplRef.current.onResize?.(id, w, h, pos),
            onBackgroundTitleChange: (n, title) => nodeActionsImplRef.current.onBackgroundTitleChange?.(n, title),
            onBackgroundColorChange: (n, color) => nodeActionsImplRef.current.onBackgroundColorChange?.(n, color),
            onSelectBackgroundLabel: (sel) => nodeActionsImplRef.current.onSelectBackgroundLabel?.(sel),
            onBackgroundLabelsChange: (id, labels) => nodeActionsImplRef.current.onBackgroundLabelsChange?.(id, labels),
        }),
        [],
    );

    useEffect(() => {
        if (!edgeDeletePopover) return;
        if (connections.some((connection) => connection.id === edgeDeletePopover.connectionId)) return;
        setEdgeDeletePopover(null);
    }, [connections, edgeDeletePopover]);

    useEffect(() => {
        if (!selectedBackgroundLabel) return;
        const board = nodes.find((node) => node.id === selectedBackgroundLabel.boardId);
        if (!board || !isBackgroundNode(board) || !(board.labels ?? []).some((label) => label.id === selectedBackgroundLabel.labelId)) setSelectedBackgroundLabel(null);
    }, [nodes, selectedBackgroundLabel]);

    const defaultReactFlowViewport = useMemo(
        () => ({ x: viewportRef.current.x, y: viewportRef.current.y, zoom: viewportRef.current.k }),
        [projectLoaded],
    );
    const handleMoveStart = useCallback(() => {
        if (contextMenuRef.current) setContextMenu(null);
        useCanvasUiStore.getState().setToolbarNodeId(null);
    }, []);
    const handleViewportMove = useCallback((next: { x: number; y: number; zoom: number }) => {
        const current = viewportRef.current;
        if (current.x === next.x && current.y === next.y && current.k === next.zoom) return;
        const transformed = { x: next.x, y: next.y, k: next.zoom };
        viewportRef.current = transformed;
        useCanvasUiStore.getState().setViewport(transformed);
    }, []);
    const handleViewportCommit = useCallback(
        (next: { x: number; y: number; zoom: number }) => {
            const transformed = { x: next.x, y: next.y, k: next.zoom };
            viewportRef.current = transformed;
            useCanvasUiStore.getState().setViewport(transformed);
            if (!projectLoadedRef.current || hydratingMediaRef.current || historyPausedRef.current) return;
            replaceScene(projectId, {
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                viewport: {
                    offsetX: transformed.x,
                    offsetY: transformed.y,
                    zoom: transformed.k,
                },
            });
        },
        [projectId, replaceScene],
    );
    const getReactFlowConnectionHandle = useCallback((params: OnConnectStartParams): ConnectionHandle | null => {
        if (!params.nodeId) return null;
        return {
            nodeId: params.nodeId,
            handleType: params.handleId === "left" ? "target" : "source",
        };
    }, []);
    const handleSelectionChange = useCallback((nodeIds: string[], edgeIds: string[]) => {
        setSelectedNodeIds((current) => {
            if (current.size === nodeIds.length && nodeIds.every((nodeId) => current.has(nodeId))) return current;
            return new Set(nodeIds);
        });
        setSelectedConnectionId((current) => {
            const next = edgeIds[0] || null;
            return current === next ? current : next;
        });
        if (nodeIds.length || !edgeIds.length) setEdgeDeletePopover(null);
    }, []);
    const handleNodeClick = useCallback((event: ReactMouseEvent, nodeId: string) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.closest("[data-background-label]")) setSelectedBackgroundLabel(null);
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const isMultiSelecting = event.ctrlKey || event.metaKey || event.shiftKey || selectedNodeIdsRef.current.size > 1;
        setDialogNodeId(node && !isBackgroundNode(node) && !isMultiSelecting ? nodeId : null);
        setContextMenu(null);
        setEdgeDeletePopover(null);
        setPendingConnectionCreate(null);
    }, []);
    const handleNodeContextMenu = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            setEdgeDeletePopover(null);
            const selectedNodeIds = selectedNodeIdsRef.current;
            const visibleSelectedNodeIds = [...selectedNodeIds].filter((id) => !hiddenBatchNodeIds.has(id));
            const targetNode = nodesRef.current.find((node) => node.id === nodeId);
            setContextMenu(
                visibleSelectedNodeIds.length > 1 && visibleSelectedNodeIds.includes(nodeId)
                    ? { type: "selection", x: event.clientX, y: event.clientY, nodeIds: visibleSelectedNodeIds }
                    : { type: "node", x: event.clientX, y: event.clientY, nodeId, nodeKind: targetNode?.kind || "text", canUpscale: Boolean(targetNode && isVideoNode(targetNode) && targetNode.content.source) },
            );
        },
        [hiddenBatchNodeIds],
    );
    const handleSelectionContextMenu = useCallback(
        (event: ReactMouseEvent, nodeIds: string[]) => {
            const visibleNodeIds = nodeIds.filter((id) => !hiddenBatchNodeIds.has(id));
            if (!visibleNodeIds.length) return;
            setSelectedConnectionId(null);
            setEdgeDeletePopover(null);
            setPendingConnectionCreate(null);
            setDialogNodeId(null);
            setContextMenu({ type: "selection", x: event.clientX, y: event.clientY, nodeIds: visibleNodeIds });
        },
        [hiddenBatchNodeIds],
    );
    const handleEdgeClick = useCallback((event: ReactMouseEvent, edgeId: string) => {
        const rect = containerRef.current?.getBoundingClientRect();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(edgeId);
        setEdgeDeletePopover({
            connectionId: edgeId,
            x: event.clientX - (rect?.left || 0),
            y: event.clientY - (rect?.top || 0),
        });
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);
    const handleEdgeContextMenu = useCallback((event: ReactMouseEvent, edgeId: string) => {
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(edgeId);
        setEdgeDeletePopover(null);
        setPendingConnectionCreate(null);
        setDialogNodeId(null);
        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: edgeId });
    }, []);
    const handleCloseContextMenu = useCallback(() => setContextMenu(null), []);
    const handlePaneClick = useCallback(() => {
        setSelectedBackgroundLabel(null);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setEdgeDeletePopover(null);
        setPendingConnectionCreate(null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);
    const handlePaneContextMenu = useCallback(
        (event: ReactMouseEvent | MouseEvent) => {
            setSelectedConnectionId(null);
            setEdgeDeletePopover(null);
            setPendingConnectionCreate(null);
            setDialogNodeId(null);
            const selectedNodeIds = selectedNodeIdsRef.current;
            const visibleSelectedNodeIds = [...selectedNodeIds].filter((id) => !hiddenBatchNodeIds.has(id));
            if (visibleSelectedNodeIds.length > 1) {
                setContextMenu({ type: "selection", x: event.clientX, y: event.clientY, nodeIds: visibleSelectedNodeIds, position: screenToCanvas(event.clientX, event.clientY) });
                return;
            }
            setSelectedNodeIds(new Set());
            setContextMenu({ type: "canvas", x: event.clientX, y: event.clientY, position: screenToCanvas(event.clientX, event.clientY) });
        },
        [hiddenBatchNodeIds, screenToCanvas],
    );
    const handleCanvasRootPointerDownCapture = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(PROMPT_PANEL_INTERACTION_IGNORE_SELECTOR)) return;
        setDialogNodeId(null);
    }, []);
    const handleReactFlowConnectStart = useCallback(
        (_event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
            reactFlowConnectionStartRef.current = getReactFlowConnectionHandle(params);
            setIsConnectingEdge(true);
            setPendingConnectionCreate(null);
            setContextMenu(null);
            setEdgeDeletePopover(null);
        },
        [getReactFlowConnectionHandle],
    );
    const handleReactFlowConnectEnd = useCallback<OnConnectEnd>(
        (event, connectionState) => {
            setIsConnectingEdge(false);
            const startedConnection = reactFlowConnectionStartRef.current;
            reactFlowConnectionStartRef.current = null;
            if (!startedConnection) return;
            if (connectionState.toNode) return;
            if (!nodesRef.current.some((node) => node.id === startedConnection.nodeId)) return;
            const point = "clientX" in event && "clientY" in event
                ? { clientX: event.clientX, clientY: event.clientY }
                : "changedTouches" in event && event.changedTouches[0]
                    ? { clientX: event.changedTouches[0].clientX, clientY: event.changedTouches[0].clientY }
                    : null;
            if (!point) return;

            const dropTarget = getConnectionDropTarget(point.clientX, point.clientY, startedConnection);
            if (dropTarget.nodeId) {
                connectNodes(startedConnection, dropTarget.nodeId);
                return;
            }
            if (dropTarget.isNearNode) return;

            const position = screenToCanvas(point.clientX, point.clientY);
            const rect = containerRef.current?.getBoundingClientRect();
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setContextMenu(null);
            setEdgeDeletePopover(null);
            setMouseWorld(position);
            setPendingConnectionCreate({
                connection: startedConnection,
                position,
                menuPosition: {
                    x: point.clientX - (rect?.left || 0),
                    y: point.clientY - (rect?.top || 0),
                },
            });
        },
        [connectNodes, getConnectionDropTarget, screenToCanvas],
    );

    if (!projectLoaded) return <CanvasLoadingShell />;

    const canShare = !useTeamStore.getState().team || useTeamStore.getState().team?.memberRole === "administrator";
    const openCanvasShare = (node?: CanvasDomainNode) => useSharedWorkStore.getState().open({ sourceType: "canvas", sourceId: projectId, workType: node?.kind === "image" || node?.kind === "video" ? node.kind : "canvas", nodeId: node?.id }, async () => {
        const currentViewport = viewportRef.current;
        replaceScene(projectId, { nodes, connections, viewport: { offsetX: currentViewport.x, offsetY: currentViewport.y, zoom: currentViewport.k } });
        await saveCanvasForShare(projectId);
    });

    const handleReloadLatestCanvas = async () => {
        if (conflictAction) return;
        setConflictAction("refresh");
        try {
            await refreshDocument(projectId);
            setReloadNonce((nonce) => nonce + 1);
            message.success(translate("canvas.canvasReloadedLatest"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("canvas.canvasConflictActionFailed"));
        } finally {
            setConflictAction(null);
        }
    };

    const handleOverwriteCanvas = async () => {
        if (conflictAction) return;
        setConflictAction("overwrite");
        try {
            await overwriteDocument(projectId);
            message.success(translate("canvas.canvasOverwritten"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("canvas.canvasConflictActionFailed"));
        } finally {
            setConflictAction(null);
        }
    };

    return (
        <main
            className="flex h-full min-h-0 overflow-hidden"
            style={{ background: theme.canvas.backgroundGradient, color: theme.node.text }}
            onPointerDownCapture={handleCanvasRootPointerDownCapture}
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
        >
            <section ref={containerRef} data-canvas-edge-flow={edgeFlowEnabled ? "on" : "off"} className="relative min-w-0 flex-1 overflow-hidden">
                <CanvasTopBar
                    onShare={canShare ? () => openCanvasShare() : undefined}
                    title={currentDocumentTitle || translate("canvas.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    onBackToProjects={confirmBackToProjects}
                    navigationPanelHidden={navigationPanelState === "hidden"}
                    onOpenNavigationPanel={openNavigationPanel}
                    agentOpen={assistantOpen}
                    onToggleAgent={() => (assistantOpen ? closeAgent() : openAgent())}
                />

                {saveConflict ? (
                    <div
                        role="alert"
                        className="pointer-events-auto absolute top-16 left-1/2 z-[135] flex max-w-[min(92vw,720px)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 shadow-sm backdrop-blur-md"
                        style={{
                            background: theme.toolbar.panel,
                            borderColor: theme.toolbar.border,
                            color: theme.node.text,
                        }}
                    >
                        <AlertTriangle className="size-4 shrink-0 text-amber-500" />
                        <span className="text-sm">{translate("canvas.canvasConflictDetected")}</span>
                        <div className="flex items-center gap-2">
                            <Button
                                size="small"
                                type="primary"
                                icon={<RefreshCw className="size-3.5" />}
                                loading={conflictAction === "refresh"}
                                disabled={conflictAction !== null}
                                onClick={() => void handleReloadLatestCanvas()}
                            >
                                {translate("canvas.reloadLatestCanvas")}
                            </Button>
                            <Button
                                size="small"
                                icon={<Save className="size-3.5" />}
                                loading={conflictAction === "overwrite"}
                                disabled={conflictAction !== null}
                                onClick={() => void handleOverwriteCanvas()}
                            >
                                {translate("canvas.overwriteCanvas")}
                            </Button>
                        </div>
                    </div>
                ) : null}

                <NodeActionProvider value={nodeActions}>
                    <CanvasFlow
                        ref={flowHandleRef}
                        defaultViewport={defaultReactFlowViewport}
                        backgroundMode={backgroundMode}
                        alignmentGuidesEnabled={alignmentGuidesEnabled}
                        onMoveStart={handleMoveStart}
                        onViewportMove={handleViewportMove}
                        onViewportCommit={handleViewportCommit}
                        nodes={rfNodes}
                        edges={rfEdges}
                        onNodesChange={onNodesChange}
                        onEdgesChange={onEdgesChange}
                        onConnect={onConnect}
                        onConnectStart={handleReactFlowConnectStart}
                        onConnectEnd={handleReactFlowConnectEnd}
                        nodeTypes={nodeTypes}
                        onNodeMouseDown={handleNodeMouseDown}
                        onNodeDragStart={handleBackgroundNodeDragStart}
                        onNodeDrag={handleBackgroundNodeDrag}
                        onNodeDragStop={handleBackgroundNodeDragStop}
                        onSelectionDragStart={handleSelectionDragStart}
                        onSelectionDragStop={handleSelectionDragStop}
                        onNodeClick={handleNodeClick}
                        onNodeDoubleClick={(_event, nodeId) => focusCanvasNodes([nodeId], true)}
                        onSelectionChange={handleSelectionChange}
                        onSelectionStart={() => setIsBoxSelecting(true)}
                        onSelectionEnd={() => setIsBoxSelecting(false)}
                        onNodeContextMenu={handleNodeContextMenu}
                        onSelectionContextMenu={handleSelectionContextMenu}
                        onEdgeClick={handleEdgeClick}
                        onEdgeContextMenu={handleEdgeContextMenu}
                        onPaneClick={handlePaneClick}
                        onPaneContextMenu={handlePaneContextMenu}
                    />
                </NodeActionProvider>

                {!nodes.length ? <CanvasEmptyHint /> : null}

                {(groupConnectAnchorWorldBounds && !isBoxSelecting && !selectionBox && !isNodeDragging) || groupConnectDrag ? (
                    <CanvasGroupConnectHost
                        selectedSourceWorldBounds={
                            !isBoxSelecting && !selectionBox && !isNodeDragging ? groupConnectAnchorWorldBounds : null
                        }
                        groupConnectDrag={groupConnectDrag}
                        nodeById={nodeById}
                        startGroupConnect={startGroupConnect}
                        moveGroupConnect={moveGroupConnect}
                        finishGroupConnect={finishGroupConnect}
                        cancelGroupConnect={cancelGroupConnect}
                    />
                ) : null}

                {selectionSummary.visibleSelectedNodes.length >= 2 &&
                !isBoxSelecting &&
                !selectionBox &&
                !isNodeDragging &&
                !connectingParams &&
                !pendingConnectionCreate &&
                !groupConnectDrag &&
                !isConnectingEdge &&
                !contextMenu ? (
                    <CanvasSelectionToolbarHost
                        worldBounds={selectionSummary.worldBounds}
                        containerRef={containerRef}
                        executableCount={selectionSummary.executableNodes.length}
                        downloadableCount={selectionSummary.downloadableNodes.length}
                        canAddToBackground={selectionSummary.canAddToBackground}
                        batchExecuting={batchExecuting}
                        batchDownloading={batchDownloading}
                        onBatchExecute={() => void handleBatchExecuteSelection()}
                        onBatchDownload={() => void handleBatchDownloadSelection()}
                        onAddToBackground={() => addToBackgroundBoard(selectionSummary.visibleSelectedNodeIds)}
                        onArrange={() => arrangeCanvas(selectionSummary.visibleSelectedNodeIds)}
                        onDelete={() => confirmDeleteNodes(new Set(selectionSummary.visibleSelectedNodeIds))}
                    />
                ) : null}

                {navigationPanelState !== "hidden" ? (
                    <CanvasNavigationPanel
                        state={navigationPanelState === "collapsed" ? "collapsed" : "expanded"}
                        nodes={navigationNodes}
                        selectedNodeIds={selectedNodeIds}
                        onLocateNode={handleNavigationNodeLocate}
                        onCollapse={() => setNavigationPanelState("collapsed")}
                        onExpand={openNavigationPanel}
                        onHide={() => setNavigationPanelState("hidden")}
                    />
                ) : null}

                {edgeDeletePopover ? (
                    <div
                        className="absolute z-[115] flex items-center rounded-lg border p-1 shadow-lg"
                        style={{
                            left: edgeDeletePopover.x,
                            top: edgeDeletePopover.y,
                            transform: "translate(8px, -50%)",
                            background: theme.node.panel,
                            borderColor: theme.node.stroke,
                            color: theme.node.text,
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => event.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="grid size-8 place-items-center rounded-md transition"
                            style={{ color: theme.node.muted }}
                            aria-label={translate("canvas.deleteConnection")}
                            title={translate("canvas.deleteConnection")}
                            onMouseEnter={(event) => {
                                event.currentTarget.style.background = theme.node.fill;
                                event.currentTarget.style.color = theme.node.text;
                            }}
                            onMouseLeave={(event) => {
                                event.currentTarget.style.background = "transparent";
                                event.currentTarget.style.color = theme.node.muted;
                            }}
                            onClick={() => confirmDeleteConnection(edgeDeletePopover.connectionId)}
                        >
                            <Trash2 className="size-4" />
                        </button>
                    </div>
                ) : null}

                {pendingConnectionCreate ? (
                    <>
                        <PendingConnectionLine pending={pendingConnectionCreate} nodes={nodes} />
                        <ConnectionCreateMenu
                            pending={pendingConnectionCreate}
                            sourceNode={nodeById.get(pendingConnectionCreate.connection.nodeId) || null}
                            sourceNodes={pendingConnectionCreate.sourceNodeIds?.map((nodeId) => nodeById.get(nodeId)).filter((node): node is CanvasDomainNode => Boolean(node))}
                            onPositionChange={(menuPosition) => setPendingConnectionCreate((current) => (current ? { ...current, menuPosition } : null))}
                            onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)}
                            onCreateSettingGraph={(skill) => createConnectedNode("image", pendingConnectionCreate, skill)}
                            onClose={cancelPendingConnectionCreate}
                        />
                    </>
                ) : null}

                {promptPanelNode ? (
                    <CanvasPromptPanelHost
                        promptPanelNode={promptPanelNode}
                        containerRef={containerRef}
                        size={size}
                        audioSettingsOpen={audioSettingsOpen}
                        promptEditorHeight={promptEditorHeight}
                        repaintImageNodeId={repaintImageNode?.id}
                        repaintSubmitting={repaintSubmitting}
                        runningNodeId={runningNodeId}
                        isPromptGenerating={promptGeneratingNodeId === promptPanelNode.id}
                        mentionReferences={promptPanelMentionReferences}
                        pendingReferences={promptPanelPendingReferences}
                        onFocusReferenceNode={handleNavigationNodeLocate}
                        onPromptChange={handleNodePromptChange}
                        onConfigChange={handleConfigNodeChange}
                        onGenerate={(nodeId, mode, prompt, styleIds, styleSnapshots) => {
                            const target = nodesRef.current.find((item) => item.id === nodeId);
                            if (mode === "audio" && target && isAudioNode(target)) {
                                handleGenerateAudio(target, prompt);
                                return;
                            }
                            if (target && isImageNode(target) && target.generation.settingGraph) {
                                void handleSettingGraphGenerate(nodeId, prompt, target.generation.settingGraph);
                                return;
                            }
                            if (mode === "image" && repaintImageNode?.id === nodeId) {
                                void submitImageRepaint(nodeId, prompt, styleIds, styleSnapshots);
                                return;
                            }
                            void handleGenerateNode(nodeId, mode, prompt, false, undefined, { ids: styleIds, snapshots: styleSnapshots });
                        }}
                        onGeneratePrompt={handleGenerateNodePrompt}
                        onStop={confirmStopGeneration}
                        onMissingConfig={showMissingAiConfig}
                        canGenerateWithoutPrompt={promptPanelCanGenerateWithoutPrompt}
                        onRemoveReference={(reference) => removeNodeReferenceConnection(promptPanelNode.id, reference.nodeId)}
                        mentionCandidates={canvasResourceReferences}
                        onMentionSelect={(reference) => connectMentionReference(reference.nodeId, promptPanelNode.id)}
                        onAudioSettingsOpenChange={setAudioSettingsOpen}
                        onImageSettingsOpenChange={(open) => {
                            setNodeImageSettingsOpen(open);
                            if (open) useCanvasUiStore.getState().setToolbarNodeId(null);
                        }}
                    />
                ) : null}

                {repaintImageNode ? (
                    <CanvasRepaintEditorHost
                        repaintImageNode={repaintImageNode}
                        repaintRef={repaintRef}
                        onClose={() => setRepaintNodeId(null)}
                    />
                ) : null}

                {angleImageNode && angleCreditCost != null ? (
                    <CanvasAngleEditorHost
                        angleImageNode={angleImageNode}
                        containerRef={containerRef}
                        size={size}
                        creditCost={angleCreditCost}
                        actualCostSettlement={angleActualCostSettlement}
                        generating={runningNodeId === angleImageNode.id || isGenerationRunning(angleImageNode.id)}
                        onClose={() => setAngleEditorNodeId(null)}
                        onSubmit={(prompt) => {
                            void handleGenerateNode(angleImageNode.id, "image", prompt, false, undefined, undefined, { imageCount: 1 });
                        }}
                    />
                ) : null}

                <CanvasHoverToolbarHost
                    hidden={isNodeDragging || nodeImageSettingsOpen || selectionSummary.visibleSelectedNodes.length >= 2 || Boolean(repaintImageNode)}
                    nodeById={nodeById}
                    onCaptureFrame={captureVideoFrame}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => {
                        if (isTextNode(node)) handleFontSizeChange(node.id, Math.max(20, node.content.fontSize - 2));
                    }}
                    onIncreaseFont={(node) => {
                        if (isTextNode(node)) handleFontSizeChange(node.id, Math.min(32, node.content.fontSize + 2));
                    }}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onUploadObjectStorage={(node) => void uploadNodeObjectStorage(node)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onTrim={(node) => {
                        if (isVideoNode(node)) setVideoTrimNodeId(node.id);
                        else setAudioTrimNodeId(node.id);
                    }}
                    onOpenSubtitles={(node) => setSubtitleNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onSplitPreset={(node, rows, columns) => void splitImageNode(node, { rows, columns })}
                    onViewImage={(node) => setPreviewNodeId(node.id)}
                    onReversePrompt={(node) => void reversePromptFromImageNode(node)}
                    onRetry={(node) => (isStoryboardNode(node) ? void handleGenerateStoryboard(node) : void handleRetryNode(node))}
                    onGenerateStoryboardVideos={(node) => {
                        if (isStoryboardNode(node)) setStoryboardVideoGenerationNodeId(node.id);
                    }}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onOpenAngle={(node) => {
                        setSelectedNodeIds(new Set([node.id]));
                        setDialogNodeId(node.id);
                        setAngleEditorNodeId(node.id);
                        setRepaintNodeId(null);
                        useCanvasUiStore.getState().setToolbarNodeId(null);
                    }}
                    onOpenRepaint={(node) => {
                        setSelectedNodeIds(new Set([node.id]));
                        setDialogNodeId(node.id);
                        setAngleEditorNodeId(null);
                        setRepaintNodeId(node.id);
                        useCanvasUiStore.getState().setToolbarNodeId(null);
                    }}
                    onOpenAssetCard={(node) => setOpenedAssetCardNodeId(node.id)}
                    onScriptQuickAction={handleScriptQuickAction}
                    onOpenScriptEditor={(node) => setEditingScriptNodeId(node.id)}
                    onDownloadScript={downloadScriptNode}
                    onUpscaleVideo={(node) => createVideoProcessingNode(node, "video-upscale")}
                    captureModel={captureModel}
                    capturePrice={capturePrice}
                    captureBillingUnit={captureBilling?.motionCaptureBillingUnit}
                    captureBusy={captureBusy}
                    onRunMotionCapture={(node) => createVideoProcessingNode(node, "deep-motion-capture")}
                    onDelete={(node) => confirmDeleteNodes(new Set([node.id]))}
                />

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    canArrange={nodes.length >= 2}
                    onArrange={() => arrangeCanvas()}
                    onAddImage={() => createNode("image")}
                    onAddAudio={() => createNode("audio")}
                    onAddVideo={() => createNode("video")}
                    onAddDirectorDesk={() => createNode("directorDesk")}
                    onAddText={() => createNode("text")}
                    onAddBackground={() => createNode("background")}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => confirmDeleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onDeselect={deselectCanvas}
                    onOpenMyAssets={() => {
                        setAssetPickerOpen(true);
                    }}
                    edgeFlowEnabled={edgeFlowEnabled}
                    onToggleEdgeFlow={toggleEdgeFlow}
                    alignmentGuidesEnabled={alignmentGuidesEnabled}
                    onToggleAlignmentGuides={toggleAlignmentGuides}
                    onOpenSettings={() => setCanvasModelSettingsOpen(true)}
                    selectedBackground={
                        selectedNodeIds.size === 1
                            ? (() => {
                                  const selected = nodes.find((node) => selectedNodeIds.has(node.id));
                                  return selected && isBackgroundNode(selected) ? selected : null;
                              })()
                            : null
                    }
                    onBackgroundTitleChange={(nodeId, title) => {
                        const node = nodesRef.current.find((item): item is CanvasBackgroundNode => item.id === nodeId && isBackgroundNode(item));
                        if (node) handleBackgroundTitleChange(node, title);
                    }}
                    onBackgroundColorChange={(nodeId, color) => {
                        const node = nodesRef.current.find((item): item is CanvasBackgroundNode => item.id === nodeId && isBackgroundNode(item));
                        if (node) handleBackgroundColorChange(node, color);
                    }}
                />

                <CanvasWorkspaceOverlays
                    contextMenu={contextMenu}
                    selectionBatch={
                        contextMenu?.type === "selection" && contextMenu.nodeIds.length >= 2
                            ? (() => {
                                  const menuSummary = analyzeCanvasSelection({
                                      selectedNodeIds: contextMenu.nodeIds,
                                      allNodes: nodes,
                                      hiddenBatchNodeIds,
                                      uploadingNodeIds,
                                      isNodeBusy: isNodeBusyForSelection,
                                  });
                                  return {
                                      executableCount: menuSummary.executableNodes.length,
                                      downloadableCount: menuSummary.downloadableNodes.length,
                                      canAddToBackground: menuSummary.canAddToBackground,
                                      batchExecuting,
                                      batchDownloading,
                                      onBatchExecute: () => void handleBatchExecuteSelection(contextMenu.nodeIds),
                                      onBatchDownload: () => void handleBatchDownloadSelection(contextMenu.nodeIds),
                                  };
                              })()
                            : undefined
                    }
                    imageInputRef={imageInputRef}
                    scriptInputRef={scriptInputRef}
                    infoNode={infoNode}
                    cropNode={cropNode}
                    cropLoading={Boolean(cropNodeId && croppingNodeId === cropNodeId)}
                    audioTrimNode={audioTrimNodeId ? nodes.find((node) => node.id === audioTrimNodeId) || null : null}
                    audioTrimLoading={Boolean(audioTrimNodeId && audioTrimmingNodeId === audioTrimNodeId)}
                    videoTrimNode={videoTrimNodeId ? nodes.find((node) => node.id === videoTrimNodeId) || null : null}
                    videoTrimLoading={Boolean(videoTrimNodeId && videoTrimmingNodeId === videoTrimNodeId)}
                    subtitleNode={subtitleNodeId ? nodes.find((node) => node.id === subtitleNodeId) || null : null}
                    onCloseSubtitles={() => setSubtitleNodeId(null)}
                    onExtractSubtitleToTextNode={(sourceNode, text, label) => {
                        const pos = {
                            x: sourceNode.frame.position.x + sourceNode.frame.width + 64,
                            y: sourceNode.frame.position.y,
                        };
                        const textNode = createCanvasNode("text", pos, { content: text }, effectiveConfig.size);
                        const titled = { ...textNode, title: label };
                        const conn = createRightToLeftConnection(sourceNode.id, titled.id);
                        setNodes((prev) => [...prev, titled]);
                        setConnections((prev) => [...prev, conn]);
                        setSelectedNodeIds(new Set([titled.id]));
                        message.success("已提取字幕为文本节点");
                    }}
                    splitNode={splitNode}
                    splitLoading={Boolean(splitNodeId && splittingNodeId === splitNodeId)}
                    previewNode={previewNode}
                    clearConfirmOpen={clearConfirmOpen}
                    assetPickerOpen={assetPickerOpen}
                    assetPickerDefaultTab={assetPickerDefaultTab}
                    canvasAssetPickerOpen={canvasAssetPickerOpen}
                    canvasAssets={navigationAssets.filter((asset): asset is Extract<CanvasNavigationAsset, { source: "storyboard" }> => asset.source === "storyboard" && Boolean(asset.asset.image?.source))}
                    onCloseContextMenu={handleCloseContextMenu}
                    onCreateNode={createNode}
                    onCreateAssetCard={createAssetCard}
                    onCreateFirstLastFrameVideoTemplate={createFirstLastFrameVideoTemplateNodes}
                    onUpscaleVideoNode={(nodeId) => {
                        const target = nodesRef.current.find((item) => item.id === nodeId);
                        if (target) createVideoProcessingNode(target, "video-upscale");
                    }}
                    onDuplicateNode={duplicateNode}
                    onAddToBackground={addToBackgroundBoard}
                    onDeleteNodes={confirmDeleteNodes}
                    onDeleteBackgroundOnly={confirmDeleteBackgroundOnly}
                    onAddBackgroundLabel={addBackgroundLabel}
                    onDeleteConnection={confirmDeleteConnection}
                    onImageInputChange={handleImageInputChange}
                    onScriptInputChange={(event) => void handleScriptInputChange(event)}
                    onUpload={(position) => handleUploadRequest(undefined, position)}
                    onUploadScript={handleUploadScriptRequest}
                    onArrange={arrangeCanvas}
                    onCloseInfo={() => setInfoNodeId(null)}
                    onCloseCrop={() => {
                        if (!croppingNodeId) setCropNodeId(null);
                    }}
                    onCrop={(node, crop) => void cropImageNode(node, crop)}
                    onCloseAudioTrim={() => {
                        if (!audioTrimmingNodeId) setAudioTrimNodeId(null);
                    }}
                    onAudioTrim={(node, startMs, endMs) => void trimAudioNode(node, startMs, endMs)}
                    onCloseVideoTrim={() => {
                        if (!videoTrimmingNodeId) setVideoTrimNodeId(null);
                    }}
                    onVideoTrim={(node, startMs, endMs) => void trimVideoNode(node, startMs, endMs)}
                    onCloseSplit={() => {
                        if (!splittingNodeId) setSplitNodeId(null);
                    }}
                    onSplit={(node, params) => void splitImageNode(node, params)}
                    onClosePreview={() => setPreviewNodeId(null)}
                    onCloseClearConfirm={() => setClearConfirmOpen(false)}
                    onClearCanvas={clearCanvas}
                    onInsertAsset={handleAssetInsert}
                    onCloseAssetPicker={() => {
                        setAssetPickerOpen(false);
                        setBindingAssetCardNodeId(null);
                        setAssetPickerDefaultTab(undefined);
                    }}
                    onSelectCanvasAsset={handleCanvasAssetSelect}
                    onCloseCanvasAssetPicker={() => {
                        setCanvasAssetPickerOpen(false);
                        setCanvasAssetReplaceNodeId(null);
                    }}
                />
                <AssetPreviewDialog
                    asset={previewLibraryAsset}
                    onClose={() => setPreviewAsset(null)}
                    onCopy={() => {
                        if (previewLibraryAsset?.kind === "text") copyText(previewLibraryAsset.data.content, translate("canvas.textCopied"));
                    }}
                    onDownload={() => {
                        if (previewLibraryAsset) downloadAsset(previewLibraryAsset);
                    }}
                />
                <CanvasStoryboardAssetPreviewDialog asset={previewStoryboardAsset} onClose={() => setPreviewAsset(null)} />
            </section>
            <StoryboardWorkspace
                open={Boolean(openedStoryboardNode)}
                node={openedStoryboardNode}
                composing={composingStoryboardNodeId === openedStoryboardNode?.id}
                composingShotId={composingStoryboardShot?.nodeId === openedStoryboardNode?.id ? (composingStoryboardShot?.shotId ?? null) : null}
                onClose={() => setStoryboardWorkspaceNodeId(null)}
                onChangeStoryboard={handleStoryboardDataChange}
                onComposePrompts={(nodeId, shotIds, model) => void handleComposeStoryboardPrompts(nodeId, shotIds, model)}
                onComposeShotPrompt={(nodeId, shotId) => void handleComposeStoryboardShotPrompt(nodeId, shotId)}
                onGenerateAssets={(nodeId, assetIds, settings) => void handleGenerateStoryboardAssets(nodeId, assetIds, settings)}
                onMissingImageModelConfig={() => showMissingAiConfig("image")}
                onMissingTextModelConfig={() => showMissingAiConfig("text")}
            />
            {openedDirectorDeskNode ? (
                <DirectorDeskWorkspace projectId={projectId} open node={openedDirectorDeskNode} onClose={() => setDirectorDeskWorkspaceNodeId(null)} onChangeProject={handleDirectorDeskProjectChange} onChangeSettings={handleDirectorDeskSettingsChange} onImageExported={handleDirectorDeskImageExported} onVideoExported={handleDirectorDeskVideoExported} />
            ) : null}
            {openedAssetCardNode && openedAssetCard ? (
                (openedAssetCard.library || openedAssetCardNode.assetCard.library) === "character" ? (
                    <CharacterEntryDialog
                        readOnly
                        open
                        asset={openedAssetCard}
                        libraryLabel={translate(canvasAssetCardLabelKey("character"))}
                        onClose={() => setOpenedAssetCardNodeId(null)}
                    />
                ) : (openedAssetCard.library || openedAssetCardNode.assetCard.library) === "item" ? (
                    <ItemEntryDialog
                        readOnly
                        open
                        asset={openedAssetCard}
                        libraryLabel={translate(canvasAssetCardLabelKey("item"))}
                        onClose={() => setOpenedAssetCardNodeId(null)}
                    />
                ) : (openedAssetCard.library || openedAssetCardNode.assetCard.library) === "scene" ? (
                    <SceneEntryDialog
                        readOnly
                        open
                        asset={openedAssetCard}
                        libraryLabel={translate(canvasAssetCardLabelKey("scene"))}
                        onClose={() => setOpenedAssetCardNodeId(null)}
                    />
                ) : (
                    <AssetPreviewDialog
                        asset={openedAssetCard}
                        onClose={() => setOpenedAssetCardNodeId(null)}
                        onCopy={() => {
                            if (openedAssetCard.kind === "text") copyText(openedAssetCard.data.content, translate("canvas.textCopied"));
                        }}
                        onDownload={() => downloadAsset(openedAssetCard)}
                    />
                )
            ) : null}
            <StoryboardVideoGenerationModal
                open={Boolean(openedStoryboardVideoGenerationNode)}
                node={openedStoryboardVideoGenerationNode}
                generating={generatingStoryboardVideoNodeId === openedStoryboardVideoGenerationNode?.id}
                referenceVideos={storyboardReferenceVideos}
                onClose={() => setStoryboardVideoGenerationNodeId(null)}
                onGenerate={(nodeId, shotIds, model, settings) => void handleGenerateStoryboardVideos(nodeId, shotIds, model, settings)}
                onMissingVideoModelConfig={() => showMissingAiConfig("video")}
            />
            <CanvasScriptEditorModal
                open={Boolean(editingScriptNode)}
                node={editingScriptNode}
                onClose={() => setEditingScriptNodeId(null)}
                onUpdate={handleUpdateScriptNode}
                onDownload={downloadScriptNode}
            />
            {assistantMounted ? (
                <CanvasChatPanel
                    onCollapse={closeAgent}
                    onUploadImage={() => handleUploadRequest(undefined, undefined, "image/*", "image")}
                    onUploadVideo={() => handleUploadRequest(undefined, undefined, "video/mp4,video/quicktime,video/*", "video")}
                    nodes={nodes}
                    selectedNodeIds={selectedNodeIds}
                    onNodeDropRef={onNodeDropRef}
                    messages={activeSessionMessages}
                    sessions={chatSessions}
                    onSelectSession={handleSelectAgentSession}
                    completedThinkings={completedThinkings}
                    activeThinking={activeThinking}
                    activeSteps={activeAgentSteps}
                    onFocusNode={(nodeId) => {
                        setSelectedNodeIds(new Set([nodeId]));
                        requestFocusNodes([nodeId]);
                    }}
                    onRetryBatchItem={(item) => {
                        const targetDesc = item.nodeId ? `节点 ${item.label}（${item.nodeId}）` : item.label;
                        void dispatchCanvasAgentPrompt(`请只重跑 ${targetDesc}，保持规格不变。`);
                    }}
                    queuedPrompts={queuedAgentPrompts}
                    onRemoveQueuedPrompt={(id) => setQueuedAgentPrompts((current) => current.filter((item) => item.id !== id))}
                    pendingApproval={pendingAgentApproval}
                    onResolveApproval={(approved) => {
                        if (!pendingAgentApproval) return;
                        resolveAgentApproval(pendingAgentApproval.callId, approved);
                        setPendingAgentApproval(null);
                    }}
                    liveTimeline={liveTimeline}
                    workspaceDocsByKey={workspaceDocsByKey}
                    pendingQuestion={pendingQuestion}
                    questionSubmitting={questionSubmitting}
                    onSubmitQuestion={handleSubmitAgentQuestion}
                    approvalMode={approvalMode}
                    onApprovalModeChange={setApprovalMode}
                    skillOptions={agentSkillOptions}
                    selectedSkills={selectedAgentSkills}
                    skillLoading={agentSkillLoading}
                    onSkillsChange={handleAgentSkillsChange}
                    onRefreshSkills={refreshAgentSkills}
                    onNewSession={handleCreateAgentSession}
                    onStop={() => void runCancelWithProviderRequestPolicy(modal, (forfeit) => cancelAgentMessage(forfeit)).catch((error) => message.error(error instanceof Error ? error.message : translate("canvas.failedToStop")))}
                    initialPrompt={initialPrompt}
                    sessionId={activeChatId}
                    onSend={(text, references = [], generationStyleIds = [], generationStyles = [], agentText = text) => {
                        void dispatchCanvasAgentPrompt(text, references, generationStyleIds, generationStyles, agentText);
                    }}
                    isStreaming={agentRunning}
                    isQueued={agentQueued}
                    config={canvasEffectiveConfig}
                    model={canvasEffectiveConfig.agentModel}
                    onModelChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, textModel: model }))}
                    onImageModelChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, imageModel: model }))}
                    onVideoModelChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, videoModel: model }))}
                    onMissingConfig={() => showMissingAiConfig("text")}
                />
            ) : null}
            <CreationSettingsModal
                open={canvasModelSettingsOpen}
                title="画布默认模型设置"
                onClose={() => setCanvasModelSettingsOpen(false)}
            >
                <div className="space-y-4">
                    <p className="text-xs leading-5 opacity-70">
                        仅对当前画布生效：新建节点与 {translate("canvas.canvasAgent")} 将优先使用这里的默认模型，你仍可随时单独修改单个节点的模型。
                    </p>
                    <div>
                        <label className="mb-1.5 block text-sm font-semibold">默认文本模型</label>
                        <ModelPicker
                            config={canvasEffectiveConfig}
                            value={resolvedCanvasTextModel}
                            onChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, textModel: model }))}
                            capability="text"
                            fullWidth
                            placeholder={translate("canvas.selectTextModel")}
                            onMissingConfig={() => showMissingAiConfig("text")}
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-sm font-semibold">默认图片模型</label>
                        <ModelPicker
                            config={canvasEffectiveConfig}
                            value={resolvedCanvasImageModel}
                            onChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, imageModel: model }))}
                            capability="image"
                            fullWidth
                            onMissingConfig={() => showMissingAiConfig("image")}
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-sm font-semibold">默认视频模型</label>
                        <ModelPicker
                            config={canvasEffectiveConfig}
                            value={resolvedCanvasVideoModel}
                            onChange={(model) => setCanvasDefaultModels((prev) => ({ ...prev, videoModel: model }))}
                            capability="video"
                            fullWidth
                            onMissingConfig={() => showMissingAiConfig("video")}
                        />
                    </div>
                    {(canvasDefaultModels.textModel || canvasDefaultModels.imageModel || canvasDefaultModels.videoModel) ? (
                        <div className="flex justify-end pt-1">
                            <button
                                type="button"
                                className="rounded-lg border px-3 py-1.5 text-xs! opacity-80 transition hover:opacity-100"
                                onClick={() => setCanvasDefaultModels({})}
                            >
                                恢复全局默认
                            </button>
                        </div>
                    ) : null}
                </div>
            </CreationSettingsModal>
        </main>
    );
}

function mergeAudioNodePersistedReferences<
    T extends { prompt: string; referenceImages: ReferenceImage[]; referenceVideos: ReferenceVideo[]; referenceAudios: ReferenceAudio[] },
>(node: CanvasAudioNode, context: T): T {
    const imgStorages = node.content.referenceObjectStorages || [];
    const vidStorages = node.content.videoReferenceObjectStorages || [];

    const imageKeys = new Set(
        context.referenceImages.flatMap((img) => [img.storageKey, img.objectStorage?.url, img.url, img.dataUrl].filter(Boolean) as string[]),
    );
    const persistedImages: ReferenceImage[] = [];
    (node.content.references || []).forEach((ref, idx) => {
        const trimmed = (ref || "").trim();
        if (!trimmed) return;
        const matchedStorage = imgStorages.find((s) => s.url === trimmed || s.key === trimmed) || imgStorages[idx];
        const key = matchedStorage?.key || trimmed;
        const url = matchedStorage?.url || trimmed;
        if (imageKeys.has(key) || imageKeys.has(url)) return;
        imageKeys.add(key);
        imageKeys.add(url);
        persistedImages.push({
            id: `${node.id}-persisted-image-${idx}`,
            name: `参考图片${context.referenceImages.length + persistedImages.length + 1}`,
            type: matchedStorage?.mimeType || "image/png",
            dataUrl: url,
            url,
            storageKey: matchedStorage?.key,
            objectStorage: matchedStorage,
        });
    });

    const videoKeys = new Set(
        context.referenceVideos.flatMap((vid) => [vid.storageKey, vid.objectStorage?.url, vid.url].filter(Boolean) as string[]),
    );
    const persistedVideos: ReferenceVideo[] = [];
    (node.content.videoReferences || []).forEach((ref, idx) => {
        const trimmed = (ref || "").trim();
        if (!trimmed) return;
        const matchedStorage = vidStorages.find((s) => s.url === trimmed || s.key === trimmed) || vidStorages[idx];
        const key = matchedStorage?.key || trimmed;
        const url = matchedStorage?.url || trimmed;
        if (videoKeys.has(key) || videoKeys.has(url)) return;
        videoKeys.add(key);
        videoKeys.add(url);
        persistedVideos.push({
            id: `${node.id}-persisted-video-${idx}`,
            name: `参考视频${context.referenceVideos.length + persistedVideos.length + 1}`,
            type: matchedStorage?.mimeType || "video/mp4",
            url,
            storageKey: matchedStorage?.key,
            objectStorage: matchedStorage,
        });
    });

    // 与 prompt panel 对齐：有直接连线音频时优先连线音频，无连线音频时使用节点自身直传/保存的 audioReferences。
    const referenceAudios =
        context.referenceAudios.length > 0
            ? context.referenceAudios
            : mergeAudioReferences([], node.content.audioReferences || []);

    return {
        ...context,
        referenceImages: [...context.referenceImages, ...persistedImages],
        referenceVideos: [...context.referenceVideos, ...persistedVideos],
        referenceAudios,
    };
}

function collectNodeStorageKeys(nodes: CanvasDomainNode[]): Set<string> {
    const keys = new Set<string>();
    for (const node of nodes) {
        if (isImageNode(node) || isVideoNode(node) || isAudioNode(node)) {
            if (node.content.storageKey) keys.add(node.content.storageKey);
        }
        if (isAudioNode(node) || isVideoNode(node)) {
            for (const sub of node.content.subtitles || []) {
                if (sub.storageKey) keys.add(sub.storageKey);
            }
            for (const sub of node.content.sourceSubtitles || []) {
                if (sub.storageKey) keys.add(sub.storageKey);
            }
        }
        if (isAudioNode(node) && node.content.seedAudio?.customSubtitleStorageKey) {
            keys.add(node.content.seedAudio.customSubtitleStorageKey);
        }
        if (isVideoNode(node)) {
            for (const audio of node.generation.audioReferences || []) {
                if (audio.storageKey) keys.add(audio.storageKey);
            }
        }
        if (isStoryboardNode(node)) {
            for (const asset of node.storyboard.assets || []) {
                if (asset.image?.storageKey) keys.add(asset.image.storageKey);
            }
        }
        if (isAssetCardNode(node) && node.assetCard.cover?.storageKey) {
            keys.add(node.assetCard.cover.storageKey);
        }
    }
    return keys;
}

function hasNewNodeStorageKey(before: CanvasDomainNode[], after: CanvasDomainNode[]): boolean {
    const beforeKeys = collectNodeStorageKeys(before);
    for (const key of collectNodeStorageKeys(after)) {
        if (!beforeKeys.has(key)) return true;
    }
    return false;
}

function collectSessionStorageKeys(sessions: CanvasAssistantSession[]): Set<string> {
    const keys = new Set<string>();
    for (const session of sessions) {
        for (const msg of session.messages || []) {
            for (const ref of msg.references || []) {
                if (ref.storageKey) keys.add(ref.storageKey);
            }
        }
    }
    return keys;
}

function hasNewSessionStorageKey(before: CanvasAssistantSession[], after: CanvasAssistantSession[]): boolean {
    const beforeKeys = collectSessionStorageKeys(before);
    for (const key of collectSessionStorageKeys(after)) {
        if (!beforeKeys.has(key)) return true;
    }
    return false;
}

type CanvasHoverToolbarHostProps = Omit<React.ComponentProps<typeof CanvasNodeHoverToolbar>, "node" | "viewport" | "motionCapture"> & {
    hidden: boolean;
    nodeById: ReadonlyMap<string, CanvasDomainNode>;
    captureModel: string;
    capturePrice: string | number | undefined;
    captureBillingUnit: "generation" | "second" | undefined;
    captureBusy: (sourceId: string) => boolean;
    onRunMotionCapture: (node: CanvasVideoNode) => void;
};

/** 将 hover toolbar 订阅与重渲染隔离到独立子组件，避免鼠标划过节点时重渲染整个画布页面。 */
function CanvasHoverToolbarHost({
    hidden,
    nodeById,
    captureModel,
    capturePrice,
    captureBillingUnit,
    captureBusy,
    onRunMotionCapture,
    ...toolbarProps
}: CanvasHoverToolbarHostProps) {
    const translate = useTranslation();
    const toolbarNodeId = useCanvasUiStore((state) => (hidden ? null : state.toolbarNodeId));
    const toolbarNode = toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null;
    if (!toolbarNode) return null;
    const captureSeconds = isVideoNode(toolbarNode) ? normalizeUpscaleVideoSeconds(toolbarNode.content.durationMilliseconds) : null;
    const motionCapture =
        captureModel && capturePrice != null && captureBillingUnit
            ? {
                  title:
                      captureBillingUnit === "second" && !captureSeconds
                          ? translate("generation.motionCaptureRate", { credits: capturePrice })
                          : translate("generation.motionCaptureCost", {
                                credits: creditText(creditAmount(capturePrice).times(captureBillingUnit === "second" ? captureSeconds! : 1)),
                            }),
                  disabled: captureBusy(toolbarNode.id),
                  run: onRunMotionCapture,
              }
            : undefined;
    return <CanvasNodeHoverToolbar {...toolbarProps} node={toolbarNode} motionCapture={motionCapture} />;
}

/** 仅在多选源节点或批量拖线时订阅视口，避免平时平移缩放重渲染主页面。 */
function CanvasGroupConnectHost({
    selectedSourceWorldBounds,
    groupConnectDrag,
    nodeById,
    startGroupConnect,
    moveGroupConnect,
    finishGroupConnect,
    cancelGroupConnect,
}: {
    selectedSourceWorldBounds: { left: number; top: number; width: number; height: number } | null;
    groupConnectDrag: GroupConnectDrag | null;
    nodeById: ReadonlyMap<string, CanvasDomainNode>;
    startGroupConnect: (event: ReactPointerEvent<HTMLButtonElement>, side: "left" | "right") => void;
    moveGroupConnect: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    finishGroupConnect: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    cancelGroupConnect: () => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const viewport = useCanvasUiStore((state) => state.viewport);
    const nodeTitleFontSize = useCanvasUiStore((state) => state.nodeTitleFontSize);
    const groupConnectAnchors = selectedSourceWorldBounds
        ? computeSelectionGroupConnectAnchors(selectedSourceWorldBounds, viewport, nodeTitleFontSize)
        : null;
    const groupConnectPath = useMemo(() => {
        const drag = groupConnectDrag;
        if (!drag) return "";
        let endX = drag.currentX;
        let endY = drag.currentY;
        const targetNode = drag.targetVideoId ? nodeById.get(drag.targetVideoId) : undefined;
        if (targetNode) {
            const left = viewport.x + targetNode.frame.position.x * viewport.k;
            const right = viewport.x + (targetNode.frame.position.x + targetNode.frame.width) * viewport.k;
            const top = viewport.y + targetNode.frame.position.y * viewport.k;
            const height = targetNode.frame.height * viewport.k;
            endX = drag.startX <= left + (right - left) / 2 ? left : right;
            endY = top + height / 2;
        }
        const direction = endX >= drag.startX ? 1 : -1;
        const curvature = Math.max(Math.abs(endX - drag.startX) * 0.45, 56);
        return `M ${drag.startX} ${drag.startY} C ${drag.startX + curvature * direction} ${drag.startY}, ${endX - curvature * direction} ${endY}, ${endX} ${endY}`;
    }, [groupConnectDrag, nodeById, viewport.k, viewport.x, viewport.y]);

    return (
        <>
            {groupConnectAnchors ? (
                <div
                    className="pointer-events-none absolute inset-0 z-[115]"
                    style={{ opacity: groupConnectDrag ? 0 : 1, pointerEvents: groupConnectDrag ? "none" : undefined }}
                    aria-hidden={Boolean(groupConnectDrag)}
                >
                    {(["left", "right"] as const).map((side) => (
                        <button
                            key={side}
                            type="button"
                            aria-label={translate("canvas.connectSelectedNodesToVideo")}
                            title={translate("canvas.connectSelectedNodesToVideo")}
                            className="pointer-events-auto absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border shadow-sm transition-all duration-150 hover:scale-110 hover:border-[var(--studio-action)]! hover:text-[var(--studio-action)]! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                            style={{
                                left: side === "left" ? groupConnectAnchors.leftX : groupConnectAnchors.rightX,
                                top: groupConnectAnchors.centerY,
                                background: theme.node.panel,
                                borderColor: theme.node.stroke,
                                color: theme.node.muted,
                            }}
                            onPointerDown={(event) => startGroupConnect(event, side)}
                            onPointerMove={moveGroupConnect}
                            onPointerUp={finishGroupConnect}
                            onPointerCancel={cancelGroupConnect}
                            onLostPointerCapture={cancelGroupConnect}
                        >
                            <Plus className="size-3.5" />
                        </button>
                    ))}
                </div>
            ) : null}
            {groupConnectDrag ? (
                <svg className="pointer-events-none absolute inset-0 z-[116] h-full w-full overflow-visible" aria-hidden="true">
                    <path d={groupConnectPath} stroke={theme.node.activeStroke} strokeWidth="2.5" strokeDasharray="6 5" strokeLinecap="round" fill="none" />
                </svg>
            ) : null}
        </>
    );
}

/** 仅在提示词面板打开时订阅视口计算浮层坐标。 */
function CanvasPromptPanelHost({
    promptPanelNode,
    containerRef,
    size,
    audioSettingsOpen,
    promptEditorHeight,
    repaintImageNodeId,
    repaintSubmitting,
    ...panelProps
}: Omit<React.ComponentProps<typeof CanvasNodePromptPanel>, "node" | "isolatedPrompt" | "isRunning"> & {
    promptPanelNode: CanvasDomainNode;
    containerRef: React.RefObject<HTMLElement | null>;
    size: { width: number; height: number };
    audioSettingsOpen: boolean;
    promptEditorHeight: number;
    repaintImageNodeId: string | undefined;
    repaintSubmitting: boolean;
    runningNodeId: string | null;
}) {
    const viewport = useCanvasUiStore((state) => state.viewport);
    const canvasRect = containerRef.current?.getBoundingClientRect();
    const left = viewport.x + (promptPanelNode.frame.position.x + promptPanelNode.frame.width / 2) * viewport.k - PROMPT_PANEL_WIDTH / 2;
    const top = viewport.y + (promptPanelNode.frame.position.y + promptPanelNode.frame.height) * viewport.k + PROMPT_PANEL_GAP;
    const extraEditorHeight = Math.max(0, promptEditorHeight - PROMPT_EDITOR_DEFAULT_HEIGHT);
    const panelHeight = (isAudioNode(promptPanelNode) ? (audioSettingsOpen ? 520 : 360) : PROMPT_PANEL_HEIGHT) + extraEditorHeight;
    const floatingPanelStyle = {
        left: Math.max(PROMPT_PANEL_GAP, Math.min((canvasRect?.width || size.width) - PROMPT_PANEL_WIDTH - PROMPT_PANEL_GAP, left)),
        top: Math.max(PROMPT_PANEL_GAP, Math.min((canvasRect?.height || size.height) - panelHeight - PROMPT_PANEL_GAP, top)),
        bottomLimit: isVideoNode(promptPanelNode) && isSingleVideoMode(promptPanelNode.generation.videoGenerationMode) ? (canvasRect?.height || size.height) - PROMPT_PANEL_GAP : undefined,
    };
    const { runningNodeId, ...restPanelProps } = panelProps;
    return (
        <div
            data-canvas-prompt-panel
            className="absolute z-[90]"
            style={{
                left: floatingPanelStyle.left,
                top: floatingPanelStyle.top,
                transform: floatingPanelStyle.bottomLimit
                    ? `translateY(max(${PROMPT_PANEL_GAP - floatingPanelStyle.top}px, min(0px, calc(${floatingPanelStyle.bottomLimit - floatingPanelStyle.top}px - 100%))))`
                    : undefined,
                width: PROMPT_PANEL_WIDTH,
            }}
        >
            <CanvasNodePromptPanel
                key={repaintImageNodeId === promptPanelNode.id ? `repaint:${promptPanelNode.id}` : promptPanelNode.id}
                node={promptPanelNode}
                isolatedPrompt={repaintImageNodeId === promptPanelNode.id}
                isRunning={runningNodeId === promptPanelNode.id || (repaintSubmitting && promptPanelNode.id === repaintImageNodeId)}
                {...restPanelProps}
            />
        </div>
    );
}

/** 仅在局部重绘打开时订阅视口。 */
function CanvasRepaintEditorHost({
    repaintImageNode,
    repaintRef,
    onClose,
}: {
    repaintImageNode: CanvasImageNode;
    repaintRef: React.RefObject<CanvasImageRepaintHandle | null>;
    onClose: () => void;
}) {
    const viewport = useCanvasUiStore((state) => state.viewport);
    const naturalWidth = repaintImageNode.frame.naturalWidth || repaintImageNode.frame.width;
    const naturalHeight = repaintImageNode.frame.naturalHeight || repaintImageNode.frame.height;
    const scale = Math.min(repaintImageNode.frame.width / naturalWidth, repaintImageNode.frame.height / naturalHeight);
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    const repaintBounds = {
        left: viewport.x + (repaintImageNode.frame.position.x + (repaintImageNode.frame.width - width) / 2) * viewport.k,
        top: viewport.y + (repaintImageNode.frame.position.y + (repaintImageNode.frame.height - height) / 2) * viewport.k,
        width: width * viewport.k,
        height: height * viewport.k,
        naturalWidth,
        naturalHeight,
    };
    if (repaintBounds.width <= 8 || repaintBounds.height <= 8) return null;
    return (
        <CanvasImageRepaintEditor
            key={repaintImageNode.id}
            ref={repaintRef}
            bounds={repaintBounds}
            naturalWidth={repaintBounds.naturalWidth}
            naturalHeight={repaintBounds.naturalHeight}
            onClose={onClose}
        />
    );
}

/** 仅在多角度编辑器打开时订阅视口。 */
function CanvasAngleEditorHost({
    angleImageNode,
    containerRef,
    size,
    creditCost,
    actualCostSettlement = false,
    generating,
    onClose,
    onSubmit,
}: {
    angleImageNode: CanvasImageNode;
    containerRef: React.RefObject<HTMLElement | null>;
    size: { width: number; height: number };
    creditCost: Parameters<typeof CanvasImageAngleEditor>[0]["creditCost"];
    actualCostSettlement?: boolean;
    generating: boolean;
    onClose: () => void;
    onSubmit: (prompt: string) => void;
}) {
    const viewport = useCanvasUiStore((state) => state.viewport);
    const container = containerRef.current;
    const canvasRect = container?.getBoundingClientRect();
    const canvasWidth = canvasRect?.width || size.width;
    const canvasHeight = canvasRect?.height || size.height;
    const navigation = container?.querySelector<HTMLElement>('[data-canvas-navigation="true"]');
    const navigationRight = navigation && canvasRect ? Math.max(0, navigation.getBoundingClientRect().right - canvasRect.left) : 0;
    const leftInset = Math.max(PROMPT_PANEL_GAP, navigationRight + 12);
    const width = Math.min(ANGLE_PANEL_WIDTH, Math.max(320, canvasWidth - leftInset - PROMPT_PANEL_GAP));
    const left = viewport.x + (angleImageNode.frame.position.x + angleImageNode.frame.width / 2) * viewport.k - width / 2;
    const top = viewport.y + (angleImageNode.frame.position.y + angleImageNode.frame.height) * viewport.k + PROMPT_PANEL_GAP;
    const anglePanelStyle = {
        left: Math.max(leftInset, Math.min(canvasWidth - width - PROMPT_PANEL_GAP, left)),
        top: Math.max(72, Math.min(canvasHeight - Math.min(ANGLE_PANEL_HEIGHT, canvasHeight - 88) - PROMPT_PANEL_GAP, top)),
        width,
    };
    return (
        <div
            data-canvas-angle-editor
            data-canvas-no-zoom
            className="absolute z-[90]"
            style={{ left: anglePanelStyle.left, top: anglePanelStyle.top, width: anglePanelStyle.width }}
        >
            <CanvasImageAngleEditor
                node={angleImageNode}
                creditCost={creditCost}
                actualCostSettlement={actualCostSettlement}
                generating={generating}
                onClose={onClose}
                onSubmit={onSubmit}
            />
        </div>
    );
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(runners);
    return results;
}
