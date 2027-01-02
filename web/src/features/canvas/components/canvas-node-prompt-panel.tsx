"use client";
import { hasInsufficientCredits, showInsufficientCredits } from "@/features/credits/insufficient-credits";
import { isImagePassCoveringRequest } from "@/features/credits/image-pass";
import { invalidateMyImagePass, useMyImagePass } from "@/features/credits/use-my-image-pass";
import { useSpaceBrand } from "@/features/team/use-space-brand";
import { useQueryClient } from "@tanstack/react-query";
import { currentLanguageTag } from "@/features/locale/translate";
import { creditAmount, creditText } from "@/shared/lib/credit-amounts";
import { formatTextBillingRate, hasPositiveTextBillingRate, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";

import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { cloneElement, forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ArrowUp, BookOpenText, ChevronDown, Copy, FileText, Globe, Image as ImageIcon, Info, Link2, LoaderCircle, Maximize2, Mic, Plus, Search, SlidersHorizontal, Sparkles, Square, AudioLines, Video, X } from "lucide-react";
import { App, Button, Modal, Select, Slider, Tooltip } from "antd";
import { useCopyText } from "@/shared/hooks/use-copy-text";

import { ModelPicker } from "@/features/settings/components/model-picker";
import { isModelActualCostSettlement } from "@/features/settings/lib/model-picker-groups";
import {
    getSeedAudioSpeakerLabel,
    normalizeSeedAudioSettings,
    reconcileSeedAudioSlots,
    resolveEvolinkSeedAudioMode,
    SEED_AUDIO_MAX_SLOTS,
    SEED_AUDIO_MODE_SPECS,
    SEED_AUDIO_SEPARATION_TEMPLATES,
    SEED_AUDIO_TARGET_LANGUAGES,
    validateSeedAudioGeneration,
    type SeedAudioSettings,
} from "@/features/generation/lib/evolink-seed-audio";
import { CanvasSeedAudioSettingsPopover } from "./canvas-seed-audio-settings-popover";
import { SeedAudioVoicePickerModal } from "./seed-audio-voice-picker-modal";
import { listSkills, type SkillOption } from "@/services/api/server-content";
import { defaultConfig, normalizeModelOptionValue, useEffectiveConfig, type AiConfig } from "@/features/settings/stores/use-config-store";
import { normalizeImageGenerationCount } from "@/features/generation/components/image-settings-panel";
import { isEvolinkMidjourneyModel } from "@/features/generation/lib/evolink-midjourney";
import { reconcileImageResolutionForModel, resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";
import { normalizeVideoGenerationCount } from "@/features/generation/components/video-settings-panel";
import { modelCreditBalance } from "@/features/team/credit-balance";
import { formatAudioPreChargeTooltip, isAudioPostSettlementBilling, resolveAudioSourceDurationSeconds } from "@/features/generation/lib/audio-billing";
import { CreditCostDisplay, formatActualCostSettlementTooltip, requestCreditCost } from "@/features/generation/constants/credits";
import { availableVideoModelsForMode, quoteVideoGeneration, reconcileVideoSettingsForModel } from "@/features/generation/lib/video-billing";
import { probeVideoDurationSeconds } from "@/features/generation/lib/video-duration";
import { isSingleVideoMode, readVideoGenerationConstraintIssue, readVideoModelConfiguration } from "@/features/generation/lib/video-generation-constraints";
import { uploadImage } from "@/features/storage/services/image-storage";
import { isAudioFile, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { activateCanvasAudio, releaseCanvasAudio } from "../services/canvas-audio-playback";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { uploadMediaFile } from "@/features/storage/services/file-storage";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasPromptPicker } from "./canvas-prompt-picker";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import type { CanvasGenerationMode, CanvasNode, CanvasNodeKind } from "../types";
import type { CanvasSettingGraphSkillSnapshot } from "../types";
import { clampSpeechLanguage, clampSpeechPitch, clampSpeechSpeed, clampSpeechVolume, SPEECH_LANGUAGES, SPEECH_PITCH_MAX, SPEECH_PITCH_MIN, SPEECH_SPEED_MAX, SPEECH_SPEED_MIN, SPEECH_VOLUME_MAX, SPEECH_VOLUME_MIN, isAudioNode, isImageNode, isTextNode, isVideoNode, type CanvasNodeAttributes } from "../domain/canvas-node";
import { buildNodeGenerationReferences, labelForKind, type CanvasPendingMediaReference, type CanvasResourceReference } from "../utils/canvas-resource-references";
import { autoLinkPromptReferences } from "../utils/canvas-auto-link";
import { audioReferenceIdentityKeys, mergeAudioReferences } from "../utils/audio-references";
import { useCanvasTheme } from "./canvas-theme-provider";
import { clampPromptEditorHeight, useCanvasUiStore } from "../stores/use-canvas-ui-store";
import type { CanvasTheme } from "@/shared/lib/canvas-theme";
import type { GenerationStyleOption, GenerationStyleSnapshot } from "@/services/api/server-content";
import { GenerationStyleChips, GenerationStyleMenu, useGenerationStyles } from "@/features/generation/components/generation-style-picker";
import { filterGenerationStyles, MAX_GENERATION_STYLE_SELECTION_COUNT } from "@/features/generation/lib/generation-style-library";
import { getStyleCommandRange, parseGenerationStyleMessage, removeStyleCommand } from "@/features/generation/lib/style-command";

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type DisplayReference = {
    reference: CanvasResourceReference;
    canInsert: boolean;
};

type CanvasNodePromptPanelProps = {
    node: CanvasNode;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: CanvasNodeAttributes) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, styleIds?: number[], styleSnapshots?: GenerationStyleSnapshot[]) => void;
    onGeneratePrompt: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, onResult: (prompt: string) => void, styleIds?: number[]) => void;
    onStop: (nodeId: string) => void;
    onMissingConfig: (mode: CanvasNodeGenerationMode) => void;
    onRemoveReference: (reference: CanvasResourceReference) => void;
    mentionCandidates?: CanvasResourceReference[];
    onMentionSelect?: (reference: CanvasResourceReference) => boolean;
    isPromptGenerating?: boolean;
    mentionReferences?: CanvasResourceReference[];
    pendingReferences?: CanvasPendingMediaReference[];
    onFocusReferenceNode?: (nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
    onAudioSettingsOpenChange?: (open: boolean) => void;
    canGenerateWithoutPrompt?: boolean;
    /** 重绘等临时指令使用独立草稿，不读取、也不写回节点提示词。 */
    isolatedPrompt?: boolean;
};

export function CanvasNodePromptPanel({
    node,
    isRunning,
    onPromptChange,
    onConfigChange,
    onGenerate,
    onGeneratePrompt,
    onStop,
    onMissingConfig,
    onRemoveReference,
    mentionCandidates = [],
    onMentionSelect,
    isPromptGenerating = false,
    mentionReferences = [],
    pendingReferences = [],
    onFocusReferenceNode,
    onImageSettingsOpenChange,
    onAudioSettingsOpenChange,
    canGenerateWithoutPrompt = false,
    isolatedPrompt = false,
}: CanvasNodePromptPanelProps) {
    const translate = useTranslation();
    const globalConfig = useEffectiveConfig();
    const theme = useCanvasTheme();
    const { message } = App.useApp();
    const mode = defaultMode(node.kind);
    const styleCatalog = useGenerationStyles(mode === "image" || mode === "video" ? mode : undefined);
    const persistedSnapshots = useMemo(() => (isImageNode(node) || isVideoNode(node) ? node.generation.generationStyleSnapshots : []), [node, translate.locale]);
    const [selectedStyles, setSelectedStyles] = useState<GenerationStyleOption[]>(() => (persistedSnapshots || []).map((style) => ({ id: style.id, name: style.name, generationType: style.generationType, coverUrl: "", category: "" })));
    const [styleMenuOpen, setStyleMenuOpen] = useState(false);
    const [styleQuery, setStyleQuery] = useState("");
    const [styleCommand, setStyleCommand] = useState<{ start: number; end: number } | null>(null);
    const [highlightedStyleIndex, setHighlightedStyleIndex] = useState(0);
    const [referencePreview, setReferencePreview] = useState<CanvasResourceReference | null>(null);
    const referenceInputRef = useRef<HTMLInputElement>(null);
    const [uploadingReference, setUploadingReference] = useState(false);
    const [mentionQuery, setMentionQuery] = useState("");
    const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
    const [mentionRange, setMentionRange] = useState<{ start: number; end: number } | null>(null);
    const [mentionHighlightedIndex, setMentionHighlightedIndex] = useState(0);
    const [mentionPosition, setMentionPosition] = useState<{ left: number; top: number } | null>(null);
    const [editorModalOpen, setEditorModalOpen] = useState(false);
    const [speechSettingsOpen, setSpeechSettingsOpen] = useState(false);
    const [voicePickerOpen, setVoicePickerOpen] = useState(false);
    const seedAudioUploadInputRef = useRef<HTMLInputElement>(null);
    const [uploadingSeedAudioRef, setUploadingSeedAudioRef] = useState(false);
    const [pendingMentionReference, setPendingMentionReference] = useState<CanvasResourceReference | null>(null);
    const promptEditorRef = useRef<PromptEditorHandle>(null);
    const promptPanelRef = useRef<HTMLDivElement>(null);
    const config = buildNodeConfig(globalConfig, node, mode);
    const seedAudioMode = mode === "audio" && isAudioNode(node) ? resolveEvolinkSeedAudioMode(config, config.model) : null;
    const seedAudioSpec = seedAudioMode ? SEED_AUDIO_MODE_SPECS[seedAudioMode] : null;
    const seedAudioSettings = useMemo(
        () => (seedAudioMode && isAudioNode(node) ? normalizeSeedAudioSettings(seedAudioMode, node.content.seedAudio) : null),
        [seedAudioMode, node],
    );
    const isCustomVideoModel = mode === "video" && Boolean(readVideoModelConfiguration(config)?.isCustomModel);
    const nodePrompt = readNodePrompt(node);
    // 文本节点的正文只在节点内编辑，这里仅用于提示占位文案
    const hasTextContent = isTextNode(node) && Boolean(node.content.text.trim());
    const hasImageContent = isImageNode(node) && Boolean(node.content.source);
    // 已有图片内容时，输入框是“修改指令”，不写回节点已有的提示词
    const isEditingExistingContent = hasImageContent;
    const usesLocalDraft = !isolatedPrompt && (isTextNode(node) || isEditingExistingContent);
    const readInitialPrompt = () => {
        if (isolatedPrompt) return "";
        if (usesLocalDraft) {
            const draft = useCanvasUiStore.getState().promptDraftsByNodeId[node.id];
            if (draft !== undefined) return draft;
        }
        return nodePrompt;
    };
    const displayReferences = useMemo<DisplayReference[]>(() => {
        const references: DisplayReference[] = [];
        const mediaKeys = new Set<string>();
        mentionReferences
            .filter((reference) => reference.active && reference.kind !== "text")
            .forEach((reference) => {
                const keys = reference.kind === "audio" ? audioReferenceIdentityKeys(reference) : reference.previewUrl ? [reference.previewUrl] : [];
                if (keys.some((key) => mediaKeys.has(key))) return;
                references.push({ reference, canInsert: true });
                keys.forEach((key) => mediaKeys.add(key));
            });
        // 当前节点存在直接连线音频时，仅由连线音频覆盖上一次生成保存的音频引用。
        // 图片和视频仍保留历史引用，保持参考素材的既有合并行为。
        const hasConnectedAudio = mentionReferences.some((reference) => reference.active && reference.kind === "audio");
        buildNodeGenerationReferences(node).forEach((reference) => {
            if (hasConnectedAudio && reference.kind === "audio") return;
            const keys = reference.kind === "audio" ? audioReferenceIdentityKeys(reference) : reference.previewUrl ? [reference.previewUrl] : [];
            if (keys.some((key) => mediaKeys.has(key))) return;
            references.push({ reference, canInsert: false });
            keys.forEach((key) => mediaKeys.add(key));
        });
        let audioIndex = 0;
        return references.map((item) => (item.reference.kind === "audio" ? { ...item, reference: { ...item.reference, label: translate("canvas.audio_770332", { value0: ++audioIndex }) } } : item));
    }, [mentionReferences, node, translate.locale]);
    const seedAudioConnectedImages = useMemo(
        () => (seedAudioMode ? displayReferences.filter((item) => item.reference.kind === "image") : []),
        [seedAudioMode, displayReferences],
    );
    const seedAudioConnectedVideos = useMemo(
        () => (seedAudioMode ? displayReferences.filter((item) => item.reference.kind === "video") : []),
        [seedAudioMode, displayReferences],
    );
    const seedAudioConnectedAudios = useMemo(
        () => (seedAudioMode ? displayReferences.filter((item) => item.reference.kind === "audio") : []),
        [seedAudioMode, displayReferences],
    );
    const seedAudioSlots = useMemo(
        () =>
            seedAudioMode && seedAudioSpec
                ? reconcileSeedAudioSlots(seedAudioSettings?.audioSlots, seedAudioConnectedAudios.length, {
                      allowSpeakers: seedAudioSpec.allowSpeakers,
                  })
                : [],
        [seedAudioMode, seedAudioSpec, seedAudioSettings?.audioSlots, seedAudioConnectedAudios.length],
    );
    const [prompt, setPrompt] = useState(readInitialPrompt);
    const filteredMentionCandidates = useMemo(() => {
        const query = mentionQuery.trim().toLowerCase();
        const speakerCandidates: CanvasResourceReference[] =
            seedAudioMode && seedAudioSlots.length > 0
                ? seedAudioSlots.flatMap((slot, index) => {
                      if (slot.type !== "speaker") return [];
                      const speakerLabel = `参考音频${index + 1}`;
                      const speakerName = getSeedAudioSpeakerLabel(slot.voiceId);
                      return [
                          {
                              id: `speaker:${slot.voiceId}`,
                              nodeId: node.id,
                              kind: "audio" as const,
                              label: speakerLabel,
                              title: `${speakerLabel}（${speakerName}）`,
                              active: true,
                          },
                      ];
                  })
                : [];
        // 图片/视频节点的 @ 仅允许引用与当前节点关联的素材（连线素材及节点已保存的参考素材）。
        const source = mode === "image" || mode === "video"
            ? displayReferences.map((item) => item.reference)
            : [...speakerCandidates, ...mentionCandidates.filter((reference) => reference.nodeId !== node.id)];
        return source.filter((reference) => !query || `${reference.title} ${reference.label} ${reference.kind}`.toLowerCase().includes(query));
    }, [displayReferences, mentionCandidates, mentionQuery, mode, node.id, seedAudioMode, seedAudioSlots, translate.locale]);
    const orderedMentionCandidates = useMemo(() => groupMentionCandidates(filteredMentionCandidates).flatItems, [filteredMentionCandidates, translate.locale]);
    const activeMentionIndex = Math.min(mentionHighlightedIndex, Math.max(0, orderedMentionCandidates.length - 1));
    const videoReferenceCounts = displayReferences.reduce(
        (counts, item) => {
            if (item.reference.kind === "image") counts.images += 1;
            if (item.reference.kind === "audio") counts.audios += 1;
            if (item.reference.kind === "video") counts.videos += 1;
            return counts;
        },
        { images: 0, videos: 0, audios: 0 },
    );
    const singleVideoMode = mode === "video" && isSingleVideoMode(config.videoGenerationMode);
    const motionCapture = mode === "video" && config.videoGenerationMode === "deep-motion-capture";
    const audioPreviewRef = useRef<HTMLAudioElement>(null);
    const [sourceVideoSeconds, setSourceVideoSeconds] = useState<number | null>();
    const sourceVideoRef = useMemo(
        () =>
            singleVideoMode && videoReferenceCounts.videos === 1 && videoReferenceCounts.images === 0 && videoReferenceCounts.audios === 0
                ? displayReferences.find((item) => item.reference.kind === "video")?.reference ?? null
                : null,
        [singleVideoMode, displayReferences, videoReferenceCounts.audios, videoReferenceCounts.images, videoReferenceCounts.videos],
    );
    useEffect(() => {
        setSourceVideoSeconds(undefined);
        if (!sourceVideoRef) return;
        let cancelled = false;
        void probeVideoDurationSeconds({
            url: sourceVideoRef.previewUrl,
            storageKey: sourceVideoRef.storageKey,
            durationMs: sourceVideoRef.durationMs,
        }).then((seconds) => {
            if (cancelled) return;
            setSourceVideoSeconds(seconds);
            if (seconds !== null && String(seconds) !== config.videoSeconds) {
                onConfigChange(node.id, { seconds: String(seconds) });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [config.videoSeconds, node.id, onConfigChange, sourceVideoRef]);
    useEffect(() => {
        const audio = audioPreviewRef.current;
        return () => {
            if (audio) releaseCanvasAudio(audio);
        };
    }, [referencePreview?.previewUrl]);
    const videoQuote =
        mode !== "video" ? null
        : motionCapture && sourceVideoRef && sourceVideoSeconds == null
            ? { available: false as const, reason: sourceVideoSeconds === null ? translate("generation.motionCaptureDuration") : "" }
            : quoteVideoGeneration({
                  config,
                  model: config.videoModel || config.model,
                  mode: config.videoGenerationMode,
                  resolution: config.vquality,
                  seconds: config.videoSeconds,
                  imageReferenceCount: videoReferenceCounts.images,
                  videoReferenceCount: videoReferenceCounts.videos,
                  audioReferenceCount: videoReferenceCounts.audios,
                  taskCount: normalizeVideoGenerationCount(config.count),
              });
    const modelSupportsAudio = mode === "video" && !singleVideoMode && Boolean(config.modelCapabilities.find((item) => item.model === config.model)?.capabilities.includes("audio-input"));
    const canMentionAudio = modelSupportsAudio || Boolean(seedAudioSpec && seedAudioSpec.maxAudios > 0);
    const visiblePendingReferences = mode === "image" || mode === "video" ? pendingReferences : [];
    const canAddReference = mode === "video" && (singleVideoMode ? videoReferenceCounts.videos === 0 : modelSupportsAudio || config.videoGenerationMode === "image-to-video" || config.videoGenerationMode === "reference-to-video");
    const queryClient = useQueryClient();
    const spaceBrand = useSpaceBrand();
    const myPassQuery = useMyImagePass();
    const myPass = myPassQuery.data;
    const audioBillingEntry =
        mode === "audio"
            ? config.modelCosts.find((item) => item.model === config.model && item.taskType === "audio")
            : undefined;
    const audioSourceDurationSeconds = useMemo(() => {
        if (mode !== "audio") return undefined;
        const videos = displayReferences
            .filter((item) => item.reference.kind === "video")
            .map((item) => item.reference);
        const audios = displayReferences
            .filter((item) => item.reference.kind === "audio")
            .map((item) => item.reference);
        return resolveAudioSourceDurationSeconds(seedAudioMode, videos, audios);
    }, [displayReferences, mode, seedAudioMode]);
    const rawCreditCost =
        mode === "video"
            ? videoQuote?.available
                ? videoQuote.credits
                : null
            : requestCreditCost({
                  modelCosts: config.modelCosts,
                  model: config.model,
                  taskType: mode,
                  count: mode === "image" ? config.count : 1,
                  resolution: mode === "image" ? config.imageResolution : undefined,
                  prompt: mode === "audio" ? prompt : undefined,
                  promptLength: mode === "audio" ? Array.from(prompt.trim()).length : undefined,
                  sourceDurationSeconds: mode === "audio" ? audioSourceDurationSeconds : undefined,
              });
    const imagePassCovered =
        mode === "image" &&
        isImagePassCoveringRequest(myPass, {
            model: config.model,
            resolution: config.imageResolution,
            count: Number(config.count) || 1,
            isTeam: spaceBrand.isTeam,
        });
    const creditCost = imagePassCovered ? "0" : rawCreditCost;
    const textBilling = mode === "text" ? resolveModelTextBillingConfiguration(config.modelCosts, config.model) : null;
    const textBillingPaid = mode === "text" && hasPositiveTextBillingRate(textBilling);
    const textBillingTooltip =
        mode === "text" && textBillingPaid
            ? `${formatTextBillingRate(textBilling)}（按实际消耗实时结算）`
            : undefined;
    const imagePassTooltip =
        imagePassCovered && myPass
            ? `${myPass.productName}生效中 · 今日剩余 ${myPass.remainingToday} / ${myPass.dailyLimit} 张`
            : undefined;
    const activeBillingModel = mode === "video" ? (config.videoModel || config.model) : config.model;
    const modelActualCostSettlement = isModelActualCostSettlement(config, activeBillingModel, mode);
    const audioPostSettlement =
        mode === "audio" &&
        isAudioPostSettlementBilling(audioBillingEntry?.audioBillingConfiguration, audioBillingEntry?.unit);
    const actualCostSettlement =
        (mode === "image" || mode === "audio" || (mode === "video" && !motionCapture)) &&
        !imagePassCovered &&
        creditCost !== null &&
        (modelActualCostSettlement || audioPostSettlement);
    const actualCostTooltip =
        actualCostSettlement && creditCost !== null
            ? mode === "audio"
                ? formatAudioPreChargeTooltip(creditCost, audioBillingEntry?.audioBillingConfiguration, modelActualCostSettlement, audioBillingEntry?.unit)
                : formatActualCostSettlementTooltip(creditCost)
            : undefined;

    const balanceCheckEnabled =
        !isRunning && mode !== "text" && !imagePassCovered && config.modelCosts.some((item) => item.model === config.model && item.taskType === mode);

    useEffect(() => {
        setSelectedStyles((persistedSnapshots || []).map((style) => ({ id: style.id, name: style.name, generationType: style.generationType, coverUrl: "", category: "" })));
        setStyleMenuOpen(false);
        setStyleCommand(null);
        setStyleQuery("");
    }, [node.id, persistedSnapshots]);

    useEffect(() => {
        setReferencePreview(null);
        setMentionMenuOpen(false);
        setMentionQuery("");
        setMentionRange(null);
        setMentionHighlightedIndex(0);
        setMentionPosition(null);
        setPendingMentionReference(null);
    }, [node.id]);

    useEffect(() => {
        if (!isolatedPrompt) return;
        setPrompt("");
    }, [isolatedPrompt, node.id]);

    useEffect(() => {
        if (isolatedPrompt) return;
        if (usesLocalDraft) {
            const draft = useCanvasUiStore.getState().promptDraftsByNodeId[node.id];
            setPrompt(draft !== undefined ? draft : nodePrompt);
            return;
        }
        setPrompt(nodePrompt || "");
    }, [isolatedPrompt, node.id, nodePrompt, usesLocalDraft]);

    // 从连线及节点关联素材中提取标签，用于点击缩略图或 @ 选择后生成引用芯片
    const editorReferences = useMemo(() => {
        const references = [...displayReferences.map((item) => item.reference), ...mentionReferences.filter((reference) => reference.kind === "text")];
        if (seedAudioMode && seedAudioSlots.length > 0) {
            seedAudioSlots.forEach((slot, index) => {
                if (slot.type === "speaker") {
                    const speakerLabel = `参考音频${index + 1}`;
                    const speakerName = getSeedAudioSpeakerLabel(slot.voiceId);
                    references.push({
                        id: `speaker:${slot.voiceId}`,
                        nodeId: node.id,
                        kind: "audio",
                        label: speakerLabel,
                        title: `${speakerLabel}（${speakerName}）`,
                        active: true,
                    });
                }
            });
        }
        if (!pendingMentionReference) return references;
        const hasReference = references.some((reference) => reference.id === pendingMentionReference.id);
        if (!hasReference) return [...references, pendingMentionReference];
        // 连线刷新后可能重新计算编号，暂时保留用户刚插入的标签，避免芯片退化为普通文本。
        return references.map((reference) => (reference.id === pendingMentionReference.id ? { ...reference, label: pendingMentionReference.label, active: true } : reference));
    }, [mentionReferences, displayReferences, pendingMentionReference, seedAudioMode, seedAudioSlots, node.id, translate.locale]);
    useEffect(() => {
        if (pendingMentionReference && !prompt.includes(pendingMentionReference.label)) setPendingMentionReference(null);
    }, [pendingMentionReference, prompt]);
    const requiredLabels = useMemo(() => editorReferences.filter((ref) => ref.active && ref.kind !== "text").map((ref) => ref.label), [editorReferences, translate.locale]);

    // 失焦时无额外处理（芯片可被用户自由删除）
    const handleBlur = useCallback(() => {
        // no-op: 芯片不再自动恢复
    }, []);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        if (isolatedPrompt) return;
        // 文本节点正文与已有图片的历史提示词不写回节点，改为保存在内存草稿中避免收回面板后丢失。
        if (usesLocalDraft) {
            useCanvasUiStore.getState().setPromptDraft(node.id, value);
            return;
        }
        onPromptChange(node.id, value);
    };
    const seedAudioValidation = useMemo(() => {
        if (!seedAudioMode || !seedAudioSpec) return null;
        return validateSeedAudioGeneration({
            mode: seedAudioMode,
            prompt,
            imageCount: seedAudioConnectedImages.length,
            videoCount: seedAudioConnectedVideos.length,
            videoDurationsSeconds: seedAudioConnectedVideos.map((item) =>
                typeof item.reference.durationMs === "number" && item.reference.durationMs > 0
                    ? item.reference.durationMs / 1000
                    : undefined,
            ),
            audioCount: seedAudioConnectedAudios.length,
            audioDurationsSeconds: seedAudioConnectedAudios.map((item) =>
                typeof item.reference.durationMs === "number" && item.reference.durationMs > 0
                    ? item.reference.durationMs / 1000
                    : undefined,
            ),
            audioSizesBytes: seedAudioConnectedAudios.map((item) => item.reference.bytes),
            settings: seedAudioSettings ? { ...seedAudioSettings, audioSlots: seedAudioSlots } : null,
        });
    }, [
        seedAudioMode,
        seedAudioSpec,
        prompt,
        seedAudioConnectedImages.length,
        seedAudioConnectedVideos,
        seedAudioConnectedAudios,
        seedAudioSettings,
        seedAudioSlots,
    ]);
    const canSubmit = seedAudioMode
        ? Boolean(seedAudioValidation?.valid)
        : Boolean(prompt.trim()) || canGenerateWithoutPrompt || singleVideoMode;

    const patchSeedAudioSettings = useCallback(
        (nextSettings: SeedAudioSettings) => {
            if (!isAudioNode(node)) return;
            onConfigChange(node.id, { seedAudio: nextSettings });
        },
        [node, onConfigChange],
    );

    const moveSeedAudioSlot = useCallback(
        (fromIndex: number, direction: -1 | 1) => {
            if (!seedAudioSettings) return;
            const toIndex = fromIndex + direction;
            if (toIndex < 0 || toIndex >= seedAudioSlots.length) return;
            const nextSlots = [...seedAudioSlots];
            const [moved] = nextSlots.splice(fromIndex, 1);
            nextSlots.splice(toIndex, 0, moved);
            patchSeedAudioSettings({ ...seedAudioSettings, audioSlots: nextSlots });
        },
        [seedAudioSettings, seedAudioSlots, patchSeedAudioSettings],
    );

    const removeSeedAudioSlot = useCallback(
        (index: number) => {
            if (!seedAudioSettings || !isAudioNode(node)) return;
            const target = seedAudioSlots[index];
            if (!target) return;
            if (target.type === "speaker") {
                const nextSlots = seedAudioSlots.filter((_, idx) => idx !== index);
                patchSeedAudioSettings({ ...seedAudioSettings, audioSlots: nextSlots });
                return;
            }
            const audioItem = seedAudioConnectedAudios[target.refIndex];
            if (!audioItem) return;
            if (audioItem.canInsert) {
                onRemoveReference(audioItem.reference);
            } else {
                const keys = audioReferenceIdentityKeys(audioItem.reference);
                onConfigChange(node.id, {
                    audioReferences: (node.content.audioReferences || []).filter(
                        (audio) => !keys.some((k) => k === audio.storageKey || k === audio.url || k === audio.id),
                    ),
                });
            }
        },
        [seedAudioSettings, seedAudioSlots, seedAudioConnectedAudios, node, onRemoveReference, onConfigChange, patchSeedAudioSettings],
    );

    const handleSeedAudioUploadFiles = useCallback(
        async (files: FileList | null) => {
            if (!files?.length || !seedAudioMode || !seedAudioSpec || !isAudioNode(node)) return;
            setUploadingSeedAudioRef(true);
            try {
                const nextImages = [...(node.content.references || [])];
                const nextImageStorages = [...(node.content.referenceObjectStorages || [])];
                const nextVideos = [...(node.content.videoReferences || [])];
                const nextVideoStorages = [...(node.content.videoReferenceObjectStorages || [])];
                const nextAudios = [...(node.content.audioReferences || [])];
                for (const file of Array.from(files)) {
                    if (file.type.startsWith("image/")) {
                        if (seedAudioSpec.maxImages === 0) throw new Error(`当前模式「${seedAudioSpec.label}」不支持参考图片`);
                        const uploaded = await uploadImage(file);
                        nextImages.push(uploaded.objectStorage?.url || uploaded.url);
                        if (uploaded.objectStorage) nextImageStorages.push(uploaded.objectStorage);
                    } else if (file.type.startsWith("video/")) {
                        if (seedAudioSpec.maxVideos === 0) throw new Error(`当前模式「${seedAudioSpec.label}」不支持参考视频`);
                        const uploaded = await uploadMediaFile(file, "video");
                        nextVideos.push(uploaded.objectStorage?.url || uploaded.url);
                        if (uploaded.objectStorage) nextVideoStorages.push(uploaded.objectStorage);
                    } else if (isAudioFile(file)) {
                        if (seedAudioSpec.maxAudios === 0) throw new Error(`当前模式「${seedAudioSpec.label}」不支持参考音频`);
                        const uploaded = await uploadAudioFile(file, seedAudioSpec.maxAudioBytes ? { maxBytes: seedAudioSpec.maxAudioBytes } : undefined);
                        nextAudios.push({
                            id: uploaded.storageKey,
                            name: file.name,
                            type: uploaded.mimeType,
                            url: uploaded.url,
                            storageKey: uploaded.storageKey,
                            objectStorage: uploaded.objectStorage,
                            durationMs: uploaded.durationMs,
                            bytes: file.size,
                        });
                    } else {
                        throw new Error("不支持的文件格式");
                    }
                }
                onConfigChange(node.id, {
                    references: nextImages,
                    referenceObjectStorages: nextImageStorages,
                    videoReferences: nextVideos,
                    videoReferenceObjectStorages: nextVideoStorages,
                    audioReferences: mergeAudioReferences(nextAudios),
                });
            } catch (error) {
                message.error(error instanceof Error ? error.message : "上传参考素材失败");
            } finally {
                setUploadingSeedAudioRef(false);
            }
        },
        [seedAudioMode, seedAudioSpec, node, onConfigChange, message],
    );
    const filteredStyles = useMemo(() => filterGenerationStyles(styleCatalog.styles, styleQuery), [styleCatalog.styles, styleQuery, translate.locale]);
    const closeStyleMenu = () => {
        setStyleMenuOpen(false);
        setStyleCommand(null);
        setStyleQuery("");
        setHighlightedStyleIndex(0);
    };
    const chooseStyle = (style: GenerationStyleOption) => {
        if (selectedStyles.some((item) => item.id === style.id)) return;
        setSelectedStyles([style]);
        updatePrompt(styleCommand ? removeStyleCommand(prompt, styleCommand.start, styleCommand.end) : prompt);
        closeStyleMenu();
    };

    const closeMentionMenu = useCallback(() => {
        setMentionMenuOpen(false);
        setMentionQuery("");
        setMentionRange(null);
        setMentionHighlightedIndex(0);
        setMentionPosition(null);
    }, []);
    const handleEditorModalOpenChange = useCallback((open: boolean) => {
        setEditorModalOpen(open);
        if (!open) closeMentionMenu();
    }, [closeMentionMenu]);

    const chooseMention = (reference: CanvasResourceReference) => {
        if (!mentionRange) return;
        if (reference.kind === "audio" && !canMentionAudio) {
            message.error(translate("canvas.audioInputIsUnsupportedByThisModelOrMode"));
            return;
        }
        if (reference.id.startsWith("speaker:")) {
            promptEditorRef.current?.replaceTextRange(mentionRange.start, mentionRange.end, reference.label);
            closeMentionMenu();
            return;
        }
        const isAssociatedMedia = mode === "image" || mode === "video";
        if (!isAssociatedMedia && (!onMentionSelect || !onMentionSelect(reference))) return;
        if (isAssociatedMedia) {
            // 图片和视频节点的候选已经关联，可立即替换查询并恢复光标，方便连续插入。
            promptEditorRef.current?.replaceTextRange(mentionRange.start, mentionRange.end, reference.label);
            closeMentionMenu();
            return;
        }
        const existingReference = mentionReferences.find((item) => item.nodeId === reference.nodeId);
        const nextKindIndex = mentionReferences.filter((item) => item.active && item.kind === reference.kind).length;
        const label = existingReference?.label || labelForKind(reference.kind, nextKindIndex);
        setPendingMentionReference({ ...reference, active: true, label });
        const range = { ...mentionRange };
        // 连线状态更新后才会把视频预览信息传回编辑器，下一帧替换可避免先渲染成普通文本。
        requestAnimationFrame(() => promptEditorRef.current?.replaceTextRange(range.start, range.end, label));
        closeMentionMenu();
    };

    const applyPromptFromLibrary = (value: string) => {
        updatePrompt(value);
    };

    const handleAutoLink = () => {
        if (!prompt.trim()) {
            message.info("请先输入提示词");
            return;
        }
        const candidates = displayReferences.map((item) => item.reference);
        if (candidates.length === 0) {
            message.info("请先将参考素材连线到当前节点");
            return;
        }
        const result = autoLinkPromptReferences(prompt, candidates);
        if (result.insertedCount > 0) {
            updatePrompt(result.prompt);
            message.success(`已自动标注 ${result.matchedAssetCount} 个参考素材（共 ${result.insertedCount} 处）`);
            return;
        }
        if (result.alreadyAnnotatedCount > 0) {
            message.info("提示词中的素材名称已全部标注");
            return;
        }
        message.info("未在提示词中匹配到已关联素材的名称");
    };

    const submit = () => {
        const text = prompt.trim();
        if (!canSubmit || isRunning || isPromptGenerating) return;
        if (mode === "video" && !videoQuote?.available) {
            message.error(videoQuote?.reason || translate("canvas.videoQuoteUnavailable"));
            return;
        }
        const availableCredits = modelCreditBalance(config.model);
        if (!isRunning && textBillingPaid && availableCredits !== null && availableCredits !== undefined && creditAmount(availableCredits).lte(0)) {
            showInsufficientCredits("积分不足，无法执行文本生成");
            return;
        }
        if (balanceCheckEnabled && hasInsufficientCredits(creditCost, availableCredits) === true) {
            showInsufficientCredits(
                creditCost != null && availableCredits != null
                    ? translate("credits.insufficientForOperation", { required: creditText(creditCost), available: creditText(availableCredits) })
                    : undefined,
            );
            return;
        }
        const styleIds = selectedStyles.map((style) => style.id);
        const styleSnapshots = persistedSnapshots?.filter((snapshot) => styleIds.includes(snapshot.id)) || [];
        const usesHistoricalSnapshots = styleSnapshots.length === styleIds.length;
        // 提交后保留编辑器内容：面板展示的始终是节点上的提示词与风格，避免清空后切换节点又被节点数据回填。
        onGenerate(node.id, mode, formatPromptReferenceLabels(text, requiredLabels), usesHistoricalSnapshots ? undefined : styleIds, usesHistoricalSnapshots && styleSnapshots.length ? styleSnapshots : undefined);
        if (imagePassCovered) {
            window.setTimeout(() => void invalidateMyImagePass(queryClient), 800);
        }
    };

    const addReferenceFiles = async (files: FileList | null) => {
        if (!files?.length || !isVideoNode(node)) return;
        setUploadingReference(true);
        try {
            const generation = node.generation;
            const imageReferences = [...generation.references];
            const imageStorages = [...generation.referenceObjectStorages];
            const audioReferences = [...(generation.audioReferences || [])];
            const videoReferences = [...(generation.videoReferences || [])];
            const videoStorages = [...(generation.videoReferenceObjectStorages || [])];
            const added = Array.from(files).reduce((counts, file) => {
                if (isAudioFile(file)) counts.audios += 1;
                else if (file.type.startsWith("video/")) counts.videos += 1;
                else if (file.type.startsWith("image/")) counts.images += 1;
                return counts;
            }, { images: 0, videos: 0, audios: 0 });
            if (singleVideoMode) {
                if (added.images > 0 || added.audios > 0 || videoReferenceCounts.videos + added.videos > 1) {
                    message.warning(translate(motionCapture ? "generation.motionCaptureInput" : "generation.videoUpscaleRequiresExactlyOneVideo"));
                    return;
                }
            }
            if (isCustomVideoModel) {
                const issue = readVideoGenerationConstraintIssue({
                    config,
                    imageCount: videoReferenceCounts.images + added.images,
                    videoCount: videoReferenceCounts.videos + added.videos,
                    audioCount: videoReferenceCounts.audios + added.audios,
                    addingReferences: true,
                });
                if (issue) {
                    message.warning(issue);
                    return;
                }
            }
            for (const file of Array.from(files)) {
                if (isAudioFile(file)) {
                    if (!modelSupportsAudio) throw new Error(translate("canvas.audioInputIsUnsupportedByThisModelOrMode"));
                    const audio = await uploadAudioFile(file);
                    audioReferences.push({ id: audio.storageKey, name: file.name, type: audio.mimeType, url: audio.url, storageKey: audio.storageKey, durationMs: audio.durationMs, bytes: audio.bytes, objectStorage: audio.objectStorage });
                } else if (file.type.startsWith("video/")) {
                    if (config.videoGenerationMode === "text-to-video") throw new Error(translate("canvas.textToVideoCannotIncludeImageOrVideoReferences"));
                    const uploaded = await uploadMediaFile(file, "video");
                    videoReferences.push(persistedReferenceValue(uploaded.objectStorage?.url, uploaded.url, uploaded.storageKey));
                    if (uploaded.objectStorage) videoStorages.push(uploaded.objectStorage);
                } else {
                    if (config.videoGenerationMode === "text-to-video") throw new Error(translate("canvas.textToVideoCannotIncludeImageOrVideoReferences"));
                    const uploaded = await uploadImage(file);
                    imageReferences.push(persistedReferenceValue(uploaded.objectStorage?.url, uploaded.url, uploaded.storageKey));
                    if (uploaded.objectStorage) imageStorages.push(uploaded.objectStorage);
                }
            }
            onConfigChange(node.id, {
                references: imageReferences,
                referenceObjectStorages: imageStorages,
                videoReferences,
                videoReferenceObjectStorages: videoStorages,
                audioReferences: mergeAudioReferences(audioReferences),
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("canvas.failedToUploadReference"));
        } finally {
            setUploadingReference(false);
        }
    };

    const removePersistedReference = (reference: CanvasResourceReference) => {
        if (!isVideoNode(node)) return;
        const referenceKeys = reference.kind === "audio" ? audioReferenceIdentityKeys(reference) : [];
        const url = reference.previewUrl;
        if (!url && !referenceKeys.length) return;
        const generation = node.generation;
        const imageStorages = generation.referenceObjectStorages || [];
        const videoStorages = generation.videoReferenceObjectStorages || [];
        const entryUrl = (entry: string, files: ObjectStorageFile[]) => files.find((file) => file.url === entry || file.key === entry.replace(/^(?:image|video):/, ""))?.url || entry;
        onConfigChange(node.id, {
            audioReferences: (generation.audioReferences || []).filter((audio) => !referenceKeys.some((key) => audioReferenceIdentityKeys(audio).includes(key))),
            references: generation.references.filter((entry) => entryUrl(entry, imageStorages) !== url),
            referenceObjectStorages: imageStorages.filter((file) => file.url !== url),
            videoReferences: (generation.videoReferences || []).filter((entry) => entryUrl(entry, videoStorages) !== url),
            videoReferenceObjectStorages: videoStorages.filter((file) => file.url !== url),
        });
    };

    const mentionMenu = mentionMenuOpen ? (
        <MentionAssetMenu
            query={mentionQuery}
            candidates={filteredMentionCandidates}
            highlightedIndex={activeMentionIndex}
            theme={theme}
            onSelect={chooseMention}
            onHighlight={setMentionHighlightedIndex}
            onQueryChange={(value) => {
                setMentionQuery(value);
                setMentionHighlightedIndex(0);
            }}
            onConfirm={() => {
                const reference = orderedMentionCandidates[activeMentionIndex];
                if (reference) chooseMention(reference);
            }}
            onClose={closeMentionMenu}
            position={mentionPosition}
        />
    ) : null;

    return (
        <div
            data-canvas-no-zoom
            ref={promptPanelRef}
            className="relative cursor-default rounded-2xl border p-3 shadow-2xl"
            style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheelCapture={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <input
                ref={referenceInputRef}
                type="file"
                accept={singleVideoMode ? "video/*" : modelSupportsAudio && config.videoGenerationMode === "text-to-video" ? ".mp3,.wav" : modelSupportsAudio ? "image/*,video/*,.mp3,.wav" : "image/*,video/*"}
                multiple={!singleVideoMode}
                className="hidden"
                onChange={(event) => {
                    void addReferenceFiles(event.target.files);
                    event.target.value = "";
                }}
            />

            {seedAudioMode && seedAudioSpec && seedAudioSettings && isAudioNode(node) ? (
                <div className="mb-3 space-y-2 border-b pb-3" style={{ borderColor: theme.node.stroke }}>
                    <input
                        ref={seedAudioUploadInputRef}
                        type="file"
                        accept={[
                            seedAudioSpec.maxImages > 0 ? "image/*" : "",
                            seedAudioSpec.maxVideos > 0 ? "video/*" : "",
                            seedAudioSpec.maxAudios > 0 ? ".mp3,.wav,.ogg,.opus,audio/*" : "",
                        ].filter(Boolean).join(",")}
                        multiple={seedAudioSpec.maxAudios > 1}
                        className="hidden"
                        onChange={(event) => {
                            void handleSeedAudioUploadFiles(event.target.files);
                            event.target.value = "";
                        }}
                    />
                    <div className="flex items-center justify-between text-xs" style={{ color: theme.node.muted }}>
                        <span>{seedAudioSpec.label} · 参考素材</span>
                        <span className="tabular-nums">
                            {seedAudioSpec.maxAudios > 0
                                ? `音频/音色 ${seedAudioSlots.length}/${seedAudioSpec.maxAudios}`
                                : seedAudioSpec.maxVideos > 0
                                    ? `视频 ${seedAudioConnectedVideos.length}/${seedAudioSpec.maxVideos}`
                                    : ""}
                        </span>
                    </div>
                    <div className="thin-scrollbar flex flex-wrap items-center gap-1.5">
                        {seedAudioConnectedImages.map(({ reference, canInsert }) => (
                            <span
                                key={`sa-img-${reference.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2 py-1 text-xs text-[var(--studio-ink)]"
                            >
                                <ImageIcon className="size-3.5 shrink-0 text-[var(--studio-muted)]" />
                                <span className="max-w-[120px] truncate">{reference.title || "参考图片"}</span>
                                <button
                                    type="button"
                                    aria-label="移除参考图片"
                                    className="ml-0.5 text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    onClick={() => {
                                        if (canInsert) onRemoveReference(reference);
                                        else onConfigChange(node.id, { references: (node.content.references || []).filter((r) => r !== reference.previewUrl) });
                                    }}
                                >
                                    <X className="size-3" />
                                </button>
                            </span>
                        ))}
                        {seedAudioConnectedVideos.map(({ reference, canInsert }) => (
                            <span
                                key={`sa-vid-${reference.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-2 py-1 text-xs text-[var(--studio-ink)]"
                            >
                                <Video className="size-3.5 shrink-0 text-[var(--studio-muted)]" />
                                <span className="max-w-[140px] truncate">{reference.title || "参考视频"}</span>
                                <button
                                    type="button"
                                    aria-label="移除参考视频"
                                    className="ml-0.5 text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    onClick={() => {
                                        if (canInsert) onRemoveReference(reference);
                                        else onConfigChange(node.id, { videoReferences: (node.content.videoReferences || []).filter((v) => v !== reference.previewUrl) });
                                    }}
                                >
                                    <X className="size-3" />
                                </button>
                            </span>
                        ))}
                        {seedAudioSlots.map((slot, index) => {
                            const isSpeaker = slot.type === "speaker";
                            const slotLabel = isSpeaker
                                ? getSeedAudioSpeakerLabel(slot.voiceId)
                                : seedAudioConnectedAudios[slot.refIndex]?.reference.title || `参考音频 ${slot.refIndex + 1}`;
                            const refToken = `参考音频${index + 1}`;
                            return (
                                <span
                                    key={isSpeaker ? `slot-speaker-${slot.voiceId}` : `slot-audio-${slot.refIndex}`}
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${
                                        isSpeaker
                                            ? "border-[var(--studio-action)] bg-[var(--studio-surface-raised)] text-[var(--studio-ink)]"
                                            : "border-[var(--studio-line-strong)] bg-[var(--studio-surface)] text-[var(--studio-text)]"
                                    }`}
                                >
                                    <button
                                        type="button"
                                        title={`点击在提示词中插入「${refToken}」`}
                                        className="inline-flex items-center gap-1 text-xs! text-[var(--studio-ink)]!"
                                        onClick={() => {
                                            if (!seedAudioSpec.promptHidden) {
                                                promptEditorRef.current?.insertAtCursor(refToken);
                                            }
                                        }}
                                    >
                                        <span className="rounded bg-[var(--studio-action)] px-1 text-[10px] font-semibold tabular-nums text-[var(--studio-action-foreground)]">
                                            {index + 1}
                                        </span>
                                        {isSpeaker ? <Mic className="size-3 shrink-0" /> : <AudioLines className="size-3 shrink-0 text-[var(--studio-muted)]" />}
                                        <span className="max-w-[110px] truncate">{slotLabel}</span>
                                    </button>
                                    {seedAudioSlots.length > 1 ? (
                                        <>
                                            <button
                                                type="button"
                                                aria-label="左移槽位"
                                                disabled={index === 0}
                                                className="text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]! disabled:opacity-30"
                                                onClick={() => moveSeedAudioSlot(index, -1)}
                                            >
                                                <ArrowLeft className="size-3" />
                                            </button>
                                            <button
                                                type="button"
                                                aria-label="右移槽位"
                                                disabled={index === seedAudioSlots.length - 1}
                                                className="text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]! disabled:opacity-30"
                                                onClick={() => moveSeedAudioSlot(index, 1)}
                                            >
                                                <ArrowRight className="size-3" />
                                            </button>
                                        </>
                                    ) : null}
                                    <button
                                        type="button"
                                        aria-label="移除槽位"
                                        className="text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                        onClick={() => removeSeedAudioSlot(index)}
                                    >
                                        <X className="size-3" />
                                    </button>
                                </span>
                            );
                        })}
                        {seedAudioSpec.maxImages > 0 || seedAudioSpec.maxVideos > 0 || seedAudioSpec.maxAudios > 0 ? (
                            <button
                                type="button"
                                disabled={uploadingSeedAudioRef}
                                onClick={() => seedAudioUploadInputRef.current?.click()}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-[var(--studio-line-strong)] px-2 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                                title="上传参考图片/视频/音频"
                            >
                                {uploadingSeedAudioRef ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                                上传
                            </button>
                        ) : null}
                    </div>
                </div>
            ) : displayReferences.length > 0 || visiblePendingReferences.length > 0 || canAddReference ? (
                <div className="mb-3 min-w-0 border-b pb-3" style={{ borderColor: theme.node.stroke }}>
                    <p className="mb-2 text-xs font-medium" style={{ color: theme.node.muted }}>
                        {translate("canvas.referenceContent")}</p>
                    <div className="thin-scrollbar flex min-w-0 gap-2 overflow-x-auto pb-1">
                        {displayReferences.map(({ reference, canInsert }, index) => (
                            <ReferenceContentItem
                                key={reference.id}
                                reference={reference}
                                index={index + 1}
                                canInsert={canInsert}
                                canRemove={reference.nodeId !== node.id && (canInsert || (mode === "video" && !canInsert))}
                                theme={theme}
                                onPreview={() => setReferencePreview(reference)}
                                onInsert={() => promptEditorRef.current?.insertAtCursor(reference.label)}
                                onRemove={() => {
                                    if (reference.kind === "audio") removePersistedReference(reference);
                                    if (canInsert) onRemoveReference(reference);
                                    else if (reference.kind !== "audio") removePersistedReference(reference);
                                }}
                            />
                        ))}
                        {visiblePendingReferences.map((reference) => (
                            <PendingReferenceContentItem
                                key={`pending:${reference.id}`}
                                reference={reference}
                                theme={theme}
                                onFocus={() => onFocusReferenceNode?.(reference.nodeId)}
                                onRemove={() =>
                                    onRemoveReference({
                                        id: reference.id,
                                        nodeId: reference.nodeId,
                                        kind: reference.kind,
                                        label: reference.title,
                                        title: reference.title,
                                        active: false,
                                    })
                                }
                            />
                        ))}
                        {canAddReference ? (
                            <button
                                type="button"
                                title={translate("canvas.uploadReferences")}
                                aria-label={translate("canvas.uploadReferences")}
                                className="grid size-14 shrink-0 place-items-center rounded-xl border transition hover:brightness-110 active:scale-95"
                                style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.muted }}
                                disabled={uploadingReference}
                                onClick={() => referenceInputRef.current?.click()}
                            >
                                {uploadingReference ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
                            </button>
                        ) : null}
                    </div>
                </div>
            ) : null}

            {seedAudioMode === "video-dubbing" ? (
                <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2.5 text-xs text-[var(--studio-muted)]">
                    视频译配模式无需输入提示词。请连接或上传 1 个 4~360 秒视频，并在下方选择目标语言。
                </div>
            ) : (
            <PromptEditor
                ref={promptEditorRef}
                prompt={prompt}
                requiredLabels={requiredLabels}
                references={editorReferences}
                modalReferenceBar={editorModalOpen && displayReferences.length > 0 ? (
                    <div className="thin-scrollbar mb-2 flex min-w-0 items-center gap-2 overflow-x-auto py-1" role="group" aria-label={translate("canvas.referenceContent")}>
                        {displayReferences.map(({ reference }) => (
                            <button
                                key={reference.id}
                                type="button"
                                title={translate("canvas.insertIntoPrompt", { value0: reference.label })}
                                aria-label={translate("canvas.insertIntoPrompt", { value0: reference.label })}
                                className="inline-flex shrink-0 items-center gap-2 rounded-lg border p-1 pr-3 text-xs! transition-colors hover:bg-[var(--studio-surface-hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => {
                                    if (mentionMenuOpen) chooseMention(reference);
                                    else promptEditorRef.current?.insertAtCursor(reference.label);
                                }}
                            >
                                <ReferenceThumbnail reference={reference} theme={theme} />
                                {reference.label}
                            </button>
                        ))}
                    </div>
                ) : null}
                placeholder={isolatedPrompt ? translate("canvas.repaintPromptPlaceholder") : promptPlaceholder(mode, hasImageContent, hasTextContent)}
                theme={theme}
                onChange={updatePrompt}
                onBlur={handleBlur}
                onMentionInput={(value, cursor, caretRect) => {
                    const beforeCursor = value.slice(0, cursor);
                    const match = beforeCursor.match(/@([^\s@]*)$/);
                    if (!match) {
                        if (mentionMenuOpen) closeMentionMenu();
                        return;
                    }
                    const start = cursor - match[0].length;
                    setMentionRange({ start, end: cursor });
                    setMentionQuery(match[1]);
                    setMentionHighlightedIndex(0);
                    const panelRect = promptPanelRef.current?.getBoundingClientRect();
                    if (caretRect && panelRect) {
                        setMentionPosition({
                            left: caretRect.right - panelRect.left + 6,
                            top: caretRect.top - panelRect.top - 6,
                        });
                    }
                    setMentionMenuOpen(true);
                }}
                onMentionMenuKeyDown={(event) => {
                    if (!mentionMenuOpen || event.nativeEvent.isComposing) return false;
                    if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setMentionHighlightedIndex(Math.min(activeMentionIndex + 1, Math.max(0, orderedMentionCandidates.length - 1)));
                        return true;
                    }
                    if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setMentionHighlightedIndex(Math.max(activeMentionIndex - 1, 0));
                        return true;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        const reference = orderedMentionCandidates[activeMentionIndex];
                        if (reference) chooseMention(reference);
                        return true;
                    }
                    if (event.key === "Escape") {
                        event.preventDefault();
                        closeMentionMenu();
                        return true;
                    }
                    return false;
                }}
                onPasteText={(value) => {
                    const parsed = parseGenerationStyleMessage(
                        value,
                        styleCatalog.styles.filter((style) => style.generationType === mode),
                    );
                    if (!parsed || mode === "text" || mode === "audio") return false;
                    const nextStyles = parsed.styles as GenerationStyleOption[];
                    const additions = nextStyles.filter((style) => !selectedStyles.some((item) => item.id === style.id));
                    const remaining = Math.max(0, MAX_GENERATION_STYLE_SELECTION_COUNT - selectedStyles.length);
                    if (additions.length > remaining) {
                        message.warning(translate("canvas.selectUpToStyles", { value0: MAX_GENERATION_STYLE_SELECTION_COUNT }));
                    }
                    additions.slice(0, remaining).forEach((style) => setSelectedStyles((current) => (current.some((item) => item.id === style.id) ? current : [...current, style])));
                    updatePrompt(parsed.prompt);
                    return true;
                }}
                onStyleInput={(value, cursor) => {
                    if (mode !== "image" && mode !== "video") {
                        if (styleMenuOpen) closeStyleMenu();
                        return;
                    }
                    const command = getStyleCommandRange(value, cursor);
                    setStyleCommand(command ? { start: command.start, end: command.end } : null);
                    setStyleQuery(command?.query || "");
                    setStyleMenuOpen(Boolean(command));
                }}
                onStyleMenuKeyDown={(event) => {
                    if (!styleMenuOpen) return false;
                    if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setHighlightedStyleIndex((value) => Math.min(value + 1, Math.max(0, filteredStyles.length - 1)));
                        return true;
                    }
                    if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setHighlightedStyleIndex((value) => Math.max(value - 1, 0));
                        return true;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        const style = filteredStyles[highlightedStyleIndex];
                        if (style) chooseStyle(style);
                        return true;
                    }
                    if (event.key === "Escape") {
                        event.preventDefault();
                        closeStyleMenu();
                        return true;
                    }
                    return false;
                }}
                mentionMenu={editorModalOpen ? mentionMenu : null}
                mentionMenuOpen={mentionMenuOpen}
                onPromptModalOpenChange={handleEditorModalOpenChange}
            />
            )}

            {seedAudioMode === "audio-separation" ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {SEED_AUDIO_SEPARATION_TEMPLATES.map((tpl) => (
                        <button
                            key={tpl.label}
                            type="button"
                            className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1 text-xs! text-[var(--studio-text)]! hover:bg-[var(--studio-surface-hover)]"
                            onClick={() => updatePrompt(tpl.prompt)}
                        >
                            {tpl.label}
                        </button>
                    ))}
                </div>
            ) : null}

            {editorModalOpen ? null : mentionMenu}

            {mode === "image" && isImageNode(node) && node.generation.settingGraph ? <SettingGraphSelector selected={node.generation.settingGraph} onSelect={(skill) => onConfigChange(node.id, { settingGraph: toSettingGraphSnapshot(skill) })} /> : null}

            {mode === "image" || mode === "video" ? <GenerationStyleChips styles={selectedStyles} onRemove={(id) => setSelectedStyles((current) => current.filter((style) => style.id !== id))} className="mt-2" /> : null}

            {mode === "video" && videoQuote && !videoQuote.available && videoQuote.reason ? (
                <div className="mt-2 flex items-start gap-1 text-xs" style={{ color: theme.node.muted }}>
                    <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    <p>
                        {videoQuote.reason}
                        {config.videoGenerationMode !== "text-to-video" && videoReferenceCounts.images + videoReferenceCounts.videos + videoReferenceCounts.audios === 0
                            ? visiblePendingReferences.length > 0
                                ? translate("canvas.connectedUpstreamNodesPending", { value0: visiblePendingReferences.length })
                                : translate("canvas.uploadReferencesUsingThePlusCardOrConnectImage")
                            : ""}
                    </p>
                </div>
            ) : null}

            <div className="mt-2 flex min-w-0 items-center gap-2">
                <div className="@container flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                    <CanvasPromptPicker onChoose={applyPromptFromLibrary} />
                    {mode === "image" || mode === "video" ? (
                        <GenerationStyleMenu
                            styles={styleCatalog.styles}
                            selected={selectedStyles}
                            loading={styleCatalog.loading}
                            error={styleCatalog.error}
                            open={styleMenuOpen}
                            query={styleQuery}
                            highlightedIndex={highlightedStyleIndex}
                            placement="topLeft"
                            iconOnly
                            onOpenChange={(open) => {
                                if (open) {
                                    setStyleCommand(null);
                                    setStyleQuery("");
                                    setHighlightedStyleIndex(0);
                                    setStyleMenuOpen(true);
                                } else {
                                    closeStyleMenu();
                                }
                            }}
                            onQueryChange={setStyleQuery}
                            onHighlightedIndexChange={setHighlightedStyleIndex}
                            onSelect={chooseStyle}
                        />
                    ) : null}
                    {mode === "image" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => {
                                    const nextResolution = reconcileImageResolutionForModel(config, model, config.imageResolution);
                                    onConfigChange(node.id, {
                                        model,
                                        ...(isEvolinkMidjourneyModel(config, model) ? { count: 1 } : {}),
                                        ...(nextResolution ? { imageResolution: nextResolution } : {}),
                                    });
                                }}
                                capability="image"
                                showChannel={false}
                                collapseToIconWhenNarrow
                                className="size-10! @[460px]:w-auto! @[460px]:max-w-[180px]!"
                                onMissingConfig={() => onMissingConfig("image")}
                            />
                            <CanvasImageSettingsPopover
                                config={config}
                                placement="topLeft"
                                buttonClassName="h-10! min-w-0! max-w-full! justify-start! overflow-hidden rounded-full! px-3!"
                                onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: normalizeImageGenerationCount(value) } : { [key]: value })}
                                onOpenChange={onImageSettingsOpenChange}
                            />
                        </>
                    ) : mode === "video" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                modelOptions={availableVideoModelsForMode(config, config.videoGenerationMode)}
                                onChange={(model) => {
                                    const reconciled = reconcileVideoSettingsForModel(config, model);
                                    const nextMode = reconciled.videoGenerationMode || config.videoGenerationMode;
                                    onConfigChange(node.id, {
                                        model,
                                        ...(reconciled.videoGenerationMode ? { videoGenerationMode: reconciled.videoGenerationMode } : {}),
                                        ...(reconciled.vquality ? { vquality: reconciled.vquality } : {}),
                                        ...(!isSingleVideoMode(nextMode) && reconciled.size ? { size: reconciled.size } : {}),
                                        ...(!isSingleVideoMode(nextMode) && reconciled.videoSeconds ? { seconds: reconciled.videoSeconds } : {}),
                                    });
                                }}
                                capability="video"
                                showChannel={false}
                                collapseToIconWhenNarrow
                                className="size-10! @[460px]:w-auto! @[460px]:max-w-[180px]!"
                                onMissingConfig={() => onMissingConfig("video")}
                            />
                            <CanvasVideoSettingsPopover
                                config={config}
                                upscaleVideoDurationSeconds={sourceVideoSeconds}
                                buttonClassName="h-10! min-w-0! max-w-full! justify-start! overflow-hidden rounded-full! px-3!"
                                onConfigChange={(key, value) => {
                                    const basePatch = videoConfigPatch(key, value);
                                    if (key === "videoGenerationMode") {
                                        const nextMode = value as AiConfig["videoGenerationMode"];
                                        const reconciled = reconcileVideoSettingsForModel(config, config.model, nextMode);
                                        onConfigChange(node.id, {
                                            ...basePatch,
                                            ...(reconciled.vquality ? { vquality: reconciled.vquality } : {}),
                                            ...(!isSingleVideoMode(nextMode) && reconciled.size ? { size: reconciled.size } : {}),
                                            ...(!isSingleVideoMode(nextMode) && reconciled.videoSeconds ? { seconds: reconciled.videoSeconds } : {}),
                                        });
                                        return;
                                    }
                                    onConfigChange(node.id, basePatch);
                                }}
                            />
                        </>
                    ) : mode === "audio" && isAudioNode(node) && seedAudioMode && seedAudioSpec && seedAudioSettings ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.model}
                                onChange={(model) => {
                                    onConfigChange(node.id, { model });
                                    setSpeechSettingsOpen(false);
                                    onAudioSettingsOpenChange?.(false);
                                }}
                                capability="audio"
                                showChannel={false}
                                className="h-10! min-w-0! max-w-[180px]! flex-1"
                                onMissingConfig={() => onMissingConfig("audio")}
                            />
                            {seedAudioSpec.supportsTargetLanguage ? (
                                <Select
                                    showSearch
                                    popupMatchSelectWidth={false}
                                    value={seedAudioSettings.targetLanguage || "en"}
                                    onChange={(targetLanguage) =>
                                        patchSeedAudioSettings({ ...seedAudioSettings, targetLanguage })
                                    }
                                    className="h-10! min-w-[132px]! max-w-[180px]!"
                                    optionFilterProp="label"
                                    options={SEED_AUDIO_TARGET_LANGUAGES.map((lang) => ({
                                        value: lang.code,
                                        label: lang.label,
                                    }))}
                                    placeholder="选择目标语言"
                                />
                            ) : null}
                            {seedAudioSpec.allowSpeakers ? (
                                <Button
                                    type="text"
                                    icon={<Mic className="size-3.5" />}
                                    className="h-10! shrink-0 rounded-full! px-3!"
                                    style={{ background: theme.toolbar.itemHover, color: theme.node.text }}
                                    onClick={() => setVoicePickerOpen(true)}
                                >
                                    音色库 ({seedAudioSlots.filter((s) => s.type === "speaker").length}/{SEED_AUDIO_MAX_SLOTS})
                                </Button>
                            ) : null}
                            <CanvasSeedAudioSettingsPopover
                                mode={seedAudioMode}
                                settings={{ ...seedAudioSettings, audioSlots: seedAudioSlots }}
                                onChange={patchSeedAudioSettings}
                                onOpenChange={onAudioSettingsOpenChange}
                            />
                        </>
                    ) : mode === "audio" && isAudioNode(node) ? (
                        <>
                            <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="audio" showChannel={false} className="!h-10 !min-w-0 !max-w-[180px] flex-1" onMissingConfig={() => onMissingConfig("audio")} />
                            <SpeechLanguageSelect value={clampSpeechLanguage(node.content.language)} onChange={(value) => onConfigChange(node.id, { language: clampSpeechLanguage(value) })} />
                            <Tooltip title={translate("canvas.speechAdvanced")}>
                                <Button
                                    type="text"
                                    aria-label={translate("canvas.speechAdvanced")}
                                    aria-pressed={speechSettingsOpen}
                                    className="!size-10 shrink-0 !rounded-full !p-0"
                                    style={{ background: speechSettingsOpen ? theme.toolbar.activeBg : theme.toolbar.itemHover, color: speechSettingsOpen ? theme.toolbar.activeText : theme.node.text }}
                                    icon={<SlidersHorizontal className="size-4" />}
                                    onClick={() => setSpeechSettingsOpen((open) => {
                                        const next = !open;
                                        onAudioSettingsOpenChange?.(next);
                                        return next;
                                    })}
                                />
                            </Tooltip>
                        </>
                    ) : (
                        <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="text" showChannel={false} className="!h-10 !min-w-0 !max-w-[180px] flex-1" onMissingConfig={() => onMissingConfig("text")} />
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                    {mode === "image" || mode === "video" ? (
                        <>
                            <Tooltip
                                title={
                                    displayReferences.length === 0
                                        ? "请先将参考素材连线到当前节点"
                                        : !prompt.trim()
                                            ? "输入提示词后，一键自动匹配已关联素材名称并标注 @引用"
                                            : "自动匹配已关联参考素材名称，在原位置标注 @引用（不改动原文）"
                                }
                            >
                                <span className="inline-flex shrink-0">
                                    <Button
                                        type="text"
                                        className="size-10! shrink-0 rounded-full! p-0!"
                                        icon={<Link2 className="size-3.5" />}
                                        disabled={isRunning || isPromptGenerating || !prompt.trim() || displayReferences.length === 0}
                                        onClick={handleAutoLink}
                                        aria-label="智能引用"
                                    />
                                </span>
                            </Tooltip>
                            <Tooltip title={translate("canvas.optimizePromptWithAI")}>
                                <Button
                                    type="text"
                                    className="size-10! shrink-0 rounded-full! p-0!"
                                    icon={<Sparkles className="size-3.5" />}
                                    loading={isPromptGenerating}
                                    disabled={isRunning || isPromptGenerating || !prompt.trim()}
                                    onClick={() =>
                                        onGeneratePrompt(
                                            node.id,
                                            mode,
                                            prompt.trim(),
                                            updatePrompt,
                                            selectedStyles.slice(0, MAX_GENERATION_STYLE_SELECTION_COUNT).map((style) => style.id),
                                        )
                                    }
                                    aria-label={translate("canvas.optimizePromptWithAI")}
                                />
                            </Tooltip>
                        </>
                    ) : null}
                    <Tooltip title={!isRunning && mode === "text" ? textBillingTooltip : !isRunning && seedAudioMode && seedAudioValidation && !seedAudioValidation.valid ? seedAudioValidation.errors[0] : !isRunning && creditCost === null ? ((videoQuote && !videoQuote.available ? videoQuote.reason : "") || translate("canvas.videoQuoteUnavailable")) : !isRunning ? (imagePassTooltip || actualCostTooltip) : undefined}>
                        <span className="inline-flex shrink-0">
                            <Button
                                type="primary"
                                className={mode === "text" && !isRunning ? "!size-10 !min-w-0 shrink-0 !justify-center !rounded-full !p-0" : "!h-10 !min-w-[88px] shrink-0 !justify-center !rounded-full !px-3"}
                                danger={isRunning}
                                disabled={isPromptGenerating || uploadingReference || (!isRunning && (!canSubmit || (mode === "video" && !videoQuote?.available)))}
                                onClick={() => (isRunning ? onStop(node.id) : submit())}
                                aria-label={isRunning ? translate("canvas.stopGeneration") : mode === "text" ? translate("canvas.generateText") : imagePassCovered ? "畅享免积分" : creditCost === null ? ((videoQuote && !videoQuote.available ? videoQuote.reason : "") || translate("canvas.videoQuoteUnavailable")) : actualCostSettlement ? `生成，${actualCostTooltip}` : translate("canvas.generateCostsCredits", { value0: creditCost.toLocaleString(currentLanguageTag()) })}
                            >
                                <span className="flex items-center gap-1.5">
                                    {isRunning ? (
                                        <>
                                            <LoaderCircle className="size-4 animate-spin" />
                                            <Square className="size-3.5 fill-current" />
                                            <span className="text-xs font-medium">{translate("canvas.stop")}</span>
                                        </>
                                    ) : mode === "text" ? (
                                        <ArrowUp className="size-4" />
                                    ) : (
                                        <>
                                            {imagePassCovered ? (
                                                <span className="text-xs font-medium">畅享免积分</span>
                                            ) : creditCost === null ? (
                                                <span className="text-xs font-medium">{translate("canvas.quoteUnavailable")}</span>
                                            ) : (
                                                <CreditCostDisplay creditCost={creditCost} actualCostSettlement={actualCostSettlement} hideTooltip={actualCostSettlement} className="text-xs font-medium" />
                                            )}
                                            <ArrowUp className="size-4 shrink-0" />
                                        </>
                                    )}
                                </span>
                            </Button>
                        </span>
                    </Tooltip>
                </div>
            </div>
            {mode === "audio" && isAudioNode(node) && !seedAudioMode && speechSettingsOpen ? (
                <div className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: theme.toolbar.border }}>
                    <div className="text-xs" style={{ color: theme.node.muted }}>{translate("canvas.speechAdvanced")}</div>
                    <SpeechSliderRow label={translate("canvas.speechSpeed")} min={SPEECH_SPEED_MIN} max={SPEECH_SPEED_MAX} step={0.1} value={clampSpeechSpeed(node.content.speed)} onChange={(value) => onConfigChange(node.id, { speed: clampSpeechSpeed(value) })} />
                    <SpeechSliderRow label={translate("canvas.speechPitch")} min={SPEECH_PITCH_MIN} max={SPEECH_PITCH_MAX} step={1} value={clampSpeechPitch(node.content.pitch)} onChange={(value) => onConfigChange(node.id, { pitch: clampSpeechPitch(value) })} />
                    <SpeechSliderRow label={translate("canvas.speechVolume")} min={SPEECH_VOLUME_MIN} max={SPEECH_VOLUME_MAX} step={0.1} value={clampSpeechVolume(node.content.volume)} onChange={(value) => onConfigChange(node.id, { volume: clampSpeechVolume(value) })} />
                </div>
            ) : null}
            {seedAudioMode && seedAudioSpec?.allowSpeakers && seedAudioSettings ? (
                <SeedAudioVoicePickerModal
                    open={voicePickerOpen}
                    slots={seedAudioSlots}
                    audioRefNames={seedAudioConnectedAudios.map((item, idx) => item.reference.title || `参考音频 ${idx + 1}`)}
                    onCancel={() => setVoicePickerOpen(false)}
                    onConfirm={(nextSlots) => {
                        patchSeedAudioSettings({ ...seedAudioSettings, audioSlots: nextSlots });
                        setVoicePickerOpen(false);
                    }}
                />
            ) : null}
            <Modal title={referencePreview?.title || translate("canvas.referenceImage")} open={Boolean(referencePreview?.previewUrl)} centered footer={null} width="auto" destroyOnHidden onCancel={() => setReferencePreview(null)}>
                {referencePreview?.kind === "audio" ? (
                    <audio ref={audioPreviewRef} controls src={referencePreview.previewUrl} onPlay={(event) => activateCanvasAudio(event.currentTarget)} onKeyDown={(event) => event.stopPropagation()} />
                ) : referencePreview?.previewUrl ? (
                    <img src={referencePreview.previewUrl} alt={referencePreview.title || translate("canvas.referenceImage")} className="max-h-[80vh] max-w-full object-contain" />
                ) : null}
            </Modal>
        </div>
    );
}

function SettingGraphSelector({ selected, onSelect }: { selected: CanvasSettingGraphSkillSnapshot; onSelect: (skill: SkillOption) => void }) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const [open, setOpen] = useState(false);
    const [skills, setSkills] = useState<SkillOption[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setLoading(true);
        setError(null);
        void listSkills("canvasSettingGraph")
            .then((response) => setSkills(response.skills))
            .catch((reason) => setError(reason instanceof Error ? reason.message : translate("canvas.failedToLoadReferenceSheetSkills")))
            .finally(() => setLoading(false));
    }, [open]);

    return (
        <div className="relative mt-2">
            <button
                type="button"
                className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border px-3 text-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2"
                style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.text }}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
            >
                <BookOpenText className="size-4 shrink-0" />
                <span className="truncate">{translate("canvas.referenceSheet")}{selected.name}</span>
                <ChevronDown className="size-4 shrink-0" />
            </button>
            {open ? (
                <div role="menu" aria-label={translate("canvas.changeReferenceSheetType")} className="absolute left-0 top-full z-20 mt-2 min-w-56 rounded-xl border p-1 shadow-xl" style={{ background: theme.node.panel, borderColor: theme.node.stroke }}>
                    {loading ? (
                        <div className="px-3 py-3 text-xs" style={{ color: theme.node.muted }}>
                            {translate("canvas.loading")}</div>
                    ) : error ? (
                        <div className="px-3 py-3 text-xs" style={{ color: theme.node.muted }}>
                            {error}
                        </div>
                    ) : skills.length ? (
                        skills.map((skill) => (
                            <button
                                key={skill.id}
                                type="button"
                                role="menuitem"
                                className="flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-black/5"
                                style={{ color: theme.node.text }}
                                onClick={() => {
                                    onSelect(skill);
                                    setOpen(false);
                                }}
                            >
                                {skill.name}
                            </button>
                        ))
                    ) : (
                        <div className="px-3 py-3 text-xs" style={{ color: theme.node.muted }}>
                            {translate("canvas.noReferenceSheetSkills")}</div>
                    )}
                </div>
            ) : null}
        </div>
    );
}

function toSettingGraphSnapshot(skill: SkillOption): CanvasSettingGraphSkillSnapshot {
    return { id: skill.id, name: skill.name, targetType: "canvasSettingGraph", systemPrompt: skill.systemPrompt || "", aspectRatio: skill.aspectRatio || "16:9" };
}

function defaultMode(type: CanvasNodeKind): CanvasNodeGenerationMode {
    if (type === "text") return "text";
    if (type === "video") return "video";
    if (type === "audio") return "audio";
    return "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNode, mode: CanvasNodeGenerationMode): AiConfig {
    const defaultModel = mode === "image" ? globalConfig.imageModel : mode === "video" ? globalConfig.videoModel : mode === "audio" ? globalConfig.audioModel : globalConfig.textModel;
    const generation = isImageNode(node) || isVideoNode(node) ? node.generation : null;
    const savedNodeModel = isAudioNode(node) || isTextNode(node) ? node.content.model : "";
    const model = normalizeModelOptionValue(generation?.model || savedNodeModel || defaultModel || globalConfig.model || defaultConfig.model, globalConfig.channels);
    const rawImageResolution = isImageNode(node) ? (node.generation.resolution || "").trim().toUpperCase() : "";
    const validImageResolution = IMAGE_RESOLUTIONS.includes(rawImageResolution as ImageResolution) ? rawImageResolution : "";
    return {
        ...globalConfig,
        model,
        imageModel: mode === "image" ? model : globalConfig.imageModel,
        videoModel: mode === "video" ? model : globalConfig.videoModel,
        quality: isImageNode(node) ? node.generation.quality || globalConfig.quality || defaultConfig.quality : globalConfig.quality || defaultConfig.quality,
        imageResolution:
            mode === "image"
                ? resolveSupportedImageResolution(
                      globalConfig.modelCosts,
                      model,
                      validImageResolution || globalConfig.imageResolution || defaultConfig.imageResolution,
                  )
                : validImageResolution || globalConfig.imageResolution || defaultConfig.imageResolution,
        size: generation?.size || globalConfig.size || defaultConfig.size,
        videoSeconds: isVideoNode(node) ? node.generation.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds : globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: isVideoNode(node) ? node.generation.quality || globalConfig.vquality || defaultConfig.vquality : globalConfig.vquality || defaultConfig.vquality,
        videoGenerationMode: isVideoNode(node) ? node.generation.videoGenerationMode || globalConfig.videoGenerationMode : globalConfig.videoGenerationMode,
        videoWatermark: isVideoNode(node) ? node.generation.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark : globalConfig.videoWatermark || defaultConfig.videoWatermark,
        count: String(
            mode === "video"
                ? normalizeVideoGenerationCount((isVideoNode(node) ? node.generation.count : undefined) || globalConfig.canvasVideoCount || defaultConfig.canvasVideoCount)
                : mode === "image" && isEvolinkMidjourneyModel(globalConfig, model)
                    ? 1
                    : normalizeImageGenerationCount((isImageNode(node) ? node.generation.count : undefined) || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
        ),
        canvasVideoCount: String(normalizeVideoGenerationCount((isVideoNode(node) ? node.generation.count : undefined) || globalConfig.canvasVideoCount || defaultConfig.canvasVideoCount)),
    };
}

/**
 * 读取节点上持久化的生成提示词。
 * <p>
 * 文本节点的正文由节点自身编辑，提示面板只作为指令输入，不回显正文。
 */
function readNodePrompt(node: CanvasNode): string {
    if (isAudioNode(node)) return node.content.prompt || "";
    return isImageNode(node) || isVideoNode(node) ? node.generation.prompt : "";
}

function promptPlaceholder(mode: CanvasNodeGenerationMode, hasImageContent: boolean, hasTextContent: boolean) {
    if (mode === "audio") return translate("canvas.speechPromptPlaceholder");
    if (mode === "video") return translate("canvas.describeTheVideo");
    if (mode === "image") return hasImageContent ? translate("canvas.describeHowYouWantToEditThisImage") : translate("canvas.describeTheImage");
    return hasTextContent ? translate("canvas.describeChangesForAIToRewriteThisText") : translate("canvas.enterTheTextYouWantToGenerate");
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerationMode") return { videoGenerationMode: value as AiConfig["videoGenerationMode"] };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "canvasVideoCount") return { count: normalizeVideoGenerationCount(value) };
    return { [key]: value };
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 优先匹配完整的长标签，避免“视频1”命中“参考视频1”内部或“视频10”的开头。 */
function promptReferenceAlternatives(labels: string[]) {
    return [...new Set(labels)].sort((first, second) => second.length - first.length).map(escapeRegExp).join("|");
}

/** 参考素材持久化取值：优先对象存储地址，其次可直连的 http 地址，最后回退存储键（可经服务端解析）。 */
function persistedReferenceValue(objectStorageUrl?: string, url?: string, storageKey?: string) {
    return objectStorageUrl || (url && /^https?:\/\//i.test(url) ? url : storageKey) || "";
}

/**
 * 将提示词中的引用标签统一格式化为单层反引号，避免重复提交时不断叠加。
 */
function formatPromptReferenceLabels(prompt: string, labels: string[]) {
    const labelPattern = promptReferenceAlternatives(labels);
    if (!labelPattern) return prompt;
    return prompt.replace(new RegExp("`*(" + labelPattern + ")(?!\\d)`*", "g"), "`$1`");
}

// 统一按面板展示顺序排列 @ 引用候选项，保证键盘上下导航与回车确认一一对应
function groupMentionCandidates(candidates: CanvasResourceReference[]) {
    const referenced = candidates.filter((reference) => reference.active);
    const available = candidates.filter((reference) => !reference.active);
    const availableGroups = [
        { title: translate("canvas.image"), kind: "image" as const },
        { title: translate("canvas.video"), kind: "video" as const },
        { title: translate("canvas.audio"), kind: "audio" as const },
        { title: translate("canvas.text_dd8186"), kind: "text" as const },
    ]
        .map((group) => ({ ...group, items: available.filter((reference) => reference.kind === group.kind) }))
        .filter((group) => group.items.length);
    return {
        referenced,
        availableGroups,
        flatItems: [...referenced, ...availableGroups.flatMap((group) => group.items)],
    };
}

// 画布资产引用面板
// @Description        展示已引用和可引用的画布资产，并维护键盘高亮顺序
// @Param              query string 当前@查询关键词
// @Param              candidates CanvasResourceReference[] 画布资产候选
// @Param              highlightedIndex number 当前高亮索引
// @Param              theme CanvasTheme 画布主题
// @Param              onSelect Function 选择资产回调
// @Param              onHighlight Function 更新高亮索引
// @Return             JSX.Element 资产引用面板
function MentionAssetMenu({
    query,
    candidates,
    highlightedIndex,
    theme,
    onSelect,
    onHighlight,
    onQueryChange,
    onConfirm,
    onClose,
    position,
    placement = "above",
}: {
    query: string;
    candidates: CanvasResourceReference[];
    highlightedIndex: number;
    theme: CanvasTheme;
    onSelect: (reference: CanvasResourceReference) => void;
    onHighlight: (index: number) => void;
    onQueryChange: (value: string) => void;
    onConfirm: () => void;
    onClose: () => void;
    position: { left: number; top: number } | null;
    placement?: "above" | "below";
}) {
    const translate = useTranslation();
    const listId = useId();
    const { referenced, availableGroups, flatItems } = groupMentionCandidates(candidates);
    const activeIndex = Math.min(highlightedIndex, Math.max(0, flatItems.length - 1));

    useEffect(() => {
        if (flatItems.length) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, flatItems.length, listId, query]);

    return (
        <div
            data-canvas-mention-menu
            className="absolute z-[110] w-[min(24rem,calc(100% - 1.5rem))] overflow-hidden rounded-xl border p-2 shadow-2xl"
            style={{ left: position?.left ?? 12, top: position?.top ?? 48, transform: placement === "below" ? "translateY(0.5rem)" : "translateY(calc(-100% - 0.5rem))", background: theme.node.panel, borderColor: theme.node.stroke }}
            role="listbox"
            aria-label={translate("canvas.referenceCanvasAsset")}
        >
            <div className="flex items-center gap-2 border-b px-2 pb-2 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                <Search className="size-3.5" />
                <input
                    value={query}
                    onChange={(event) => onQueryChange(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                            event.preventDefault();
                            onConfirm();
                        } else if (event.key === "Escape") {
                            event.preventDefault();
                            onClose();
                        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const offset = event.key === "ArrowDown" ? 1 : -1;
                            onHighlight(Math.max(0, Math.min(activeIndex + offset, Math.max(0, flatItems.length - 1))));
                        }
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    placeholder={translate("canvas.searchCanvasAssets")}
                    aria-label={translate("canvas.searchCanvasAssets")}
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:opacity-60"
                    style={{ color: theme.node.text }}
                />
            </div>
            <div className="thin-scrollbar max-h-64 overflow-y-auto pt-1">
                {referenced.length || availableGroups.length ? (
                    <>
                        {referenced.length ? <MentionAssetGroup listId={listId} title={translate("canvas.referenced")} items={referenced} flatItems={flatItems} activeIndex={activeIndex} theme={theme} onSelect={onSelect} onHighlight={onHighlight} /> : null}
                        {availableGroups.length ? (
                            <div className="pt-1">
                                <p className="px-2 py-1 text-[11px] font-medium" style={{ color: theme.node.muted }}>
                                    {translate("canvas.assetReferences")}</p>
                                {availableGroups.map((group) => (
                                    <MentionAssetGroup listId={listId} key={group.title} title={group.title} items={group.items} flatItems={flatItems} activeIndex={activeIndex} theme={theme} onSelect={onSelect} onHighlight={onHighlight} />
                                ))}
                            </div>
                        ) : null}
                    </>
                ) : (
                    <div className="px-2 py-6 text-center text-xs" style={{ color: theme.node.muted }}>
                        {translate("canvas.noMatchingCanvasAssets")}</div>
                )}
            </div>
        </div>
    );
}

// 画布资产引用分组
// @Description        按引用类型渲染资产候选项
// @Param              title string 分组标题
// @Param              items CanvasResourceReference[] 分组资产
// @Param              flatItems CanvasResourceReference[] 键盘导航扁平资产列表
// @Param              activeIndex number 当前高亮索引
// @Param              theme CanvasTheme 画布主题
// @Param              onSelect Function 选择资产回调
// @Param              onHighlight Function 更新高亮索引
// @Return             JSX.Element 资产分组
function MentionAssetGroup({
    listId,
    title,
    items,
    flatItems,
    activeIndex,
    theme,
    onSelect,
    onHighlight,
}: {
    listId: string;
    title: string;
    items: CanvasResourceReference[];
    flatItems: CanvasResourceReference[];
    activeIndex: number;
    theme: CanvasTheme;
    onSelect: (reference: CanvasResourceReference) => void;
    onHighlight: (index: number) => void;
}) {
    return (
        <div className="pt-1">
            <p className="px-2 py-1 text-[11px] font-medium" style={{ color: theme.node.muted }}>
                {title}
            </p>
            {items.map((reference) => {
                const index = flatItems.indexOf(reference);
                return <MentionAssetOption id={`${listId}-${index}`} key={reference.id} reference={reference} highlighted={index === activeIndex} theme={theme} onSelect={() => onSelect(reference)} onHighlight={() => onHighlight(index)} />;
            })}
        </div>
    );
}

// 画布资产引用选项
// @Description        展示单个资产缩略图、名称和引用状态
// @Param              id string 选项 DOM 标识，用于键盘导航滚动定位
// @Param              reference CanvasResourceReference 资产引用
// @Param              highlighted boolean 是否键盘高亮
// @Param              theme CanvasTheme 画布主题
// @Param              onSelect Function 选择资产回调
// @Param              onHighlight Function 更新高亮索引
// @Return             JSX.Element 资产选项
function MentionAssetOption({ id, reference, highlighted, theme, onSelect, onHighlight }: { id: string; reference: CanvasResourceReference; highlighted: boolean; theme: CanvasTheme; onSelect: () => void; onHighlight: () => void }) {
    return (
        <button
            id={id}
            type="button"
            role="option"
            aria-selected={highlighted}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition"
            style={{ background: highlighted ? theme.toolbar.itemHover : "transparent", color: theme.node.text }}
            onMouseEnter={onHighlight}
            onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelect();
            }}
        >
            <ReferenceThumbnail reference={reference} theme={theme} />
            <span className="min-w-0 flex-1 truncate">{reference.title}</span>
            <span className="shrink-0 text-[11px]" style={{ color: theme.node.muted }}>
                {reference.label}
            </span>
        </button>
    );
}

function ReferenceThumbnail({ reference, theme }: { reference: CanvasResourceReference; theme: CanvasTheme }) {
    const Icon = reference.kind === "audio" ? AudioLines : reference.kind === "video" ? Video : reference.kind === "image" ? ImageIcon : FileText;
    return (
        <span className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-md border" style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.muted }}>
            {reference.kind === "image" && reference.previewUrl ? (
                <img src={reference.previewUrl} alt="" className="size-full object-cover" draggable={false} />
            ) : reference.kind === "video" && reference.previewUrl ? (
                <>
                    <video src={reference.previewUrl} className="size-full object-cover" muted playsInline preload="metadata" />
                    <Video className="absolute bottom-0.5 left-0.5 size-3.5 rounded-sm p-0.5" style={{ background: theme.node.panel }} aria-hidden />
                </>
            ) : reference.kind === "text" ? (
                <span className="line-clamp-2 px-1 text-[9px] leading-3">{reference.text || reference.title}</span>
            ) : (
                <Icon className="size-4" />
            )}
        </span>
    );
}

function stripPromptReferenceDelimiters(prompt: string, labels: string[]) {
    const labelPattern = promptReferenceAlternatives(labels);
    if (!labelPattern) return prompt;
    return prompt.replace(new RegExp("`+(" + labelPattern + ")`+", "g"), "$1");
}

type ReferenceContentItemProps = {
    reference: CanvasResourceReference;
    index: number;
    canInsert: boolean;
    canRemove: boolean;
    theme: CanvasTheme;
    onPreview: () => void;
    onInsert: () => void;
    onRemove: () => void;
};

function ReferenceContentItem({ reference, index, canInsert, canRemove, theme, onPreview, onInsert, onRemove }: ReferenceContentItemProps) {
    const translate = useTranslation();
    const canPreview = !canInsert && (reference.kind === "image" || reference.kind === "audio") && Boolean(reference.previewUrl);
    const Icon = reference.kind === "audio" ? AudioLines : reference.kind === "video" ? Video : reference.kind === "image" ? ImageIcon : FileText;
    const actionLabel = canPreview ? (reference.kind === "audio" ? translate("canvas.play", { value0: reference.label }) : translate("canvas.enlarge", { value0: reference.label })) : canInsert ? translate("canvas.insertIntoPrompt", { value0: reference.label }) : reference.label;

    return (
        <div className="group relative size-14 shrink-0">
            <button
                type="button"
                title={reference.kind === "audio" ? `${reference.title} · ${reference.label} · ${formatAudioTime((reference.durationMs || 0) / 1000)}` : actionLabel}
                aria-label={actionLabel}
                className="grid size-full overflow-hidden rounded-xl border transition hover:brightness-110 active:scale-95"
                style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.muted, borderRadius: 12, overflow: "hidden" }}
                onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (canPreview) onPreview();
                    else if (canInsert) onInsert();
                }}
            >
                {reference.kind === "image" && reference.previewUrl ? (
                    <img src={reference.previewUrl} alt={reference.title} className="block size-full rounded-xl object-cover" style={{ borderRadius: 12 }} draggable={false} />
                ) : reference.kind === "video" && reference.previewUrl ? (
                    <video src={reference.previewUrl} aria-label={reference.title} className="block size-full rounded-xl bg-black object-cover" style={{ borderRadius: 12 }} muted preload="metadata" />
                ) : reference.kind === "audio" ? (
                    <span className="flex w-full flex-col items-center gap-0.5 px-1 text-[9px]">
                        <AudioLines className="size-4" />
                        <span className="w-full truncate">{reference.title}</span>
                        <span>{formatAudioTime((reference.durationMs || 0) / 1000)}</span>
                    </span>
                ) : reference.kind === "text" ? (
                    <span className="line-clamp-3 px-1.5 text-left text-[10px] leading-4">{reference.text || reference.title}</span>
                ) : (
                    <Icon className="m-auto size-4" />
                )}
            </button>
            {reference.kind !== "text" ? (
                <span className="pointer-events-none absolute bottom-1 left-1 grid size-4 place-items-center rounded-sm" style={{ background: theme.node.panel, color: theme.node.muted }}>
                    <Icon className="size-2.5" />
                </span>
            ) : null}
            <span
                className={`pointer-events-none absolute right-1 top-1 grid size-4 place-items-center rounded-sm text-[10px] font-medium transition-opacity ${canRemove ? "group-hover:opacity-0" : ""}`}
                style={{ background: theme.node.panel, color: theme.node.muted }}
            >
                {reference.kind === "audio" ? reference.label.match(/\d+$/)?.[0] : index}
            </span>
            {canRemove ? (
                <button
                    type="button"
                    title={translate("canvas.removeReference")}
                    aria-label={translate("canvas.remove_74d258", { value0: reference.label })}
                    className="absolute right-1 top-1 grid size-4 place-items-center rounded-sm opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                    style={{ background: theme.node.panel, color: theme.node.muted, border: `1px solid ${theme.node.stroke}` }}
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onRemove();
                    }}
                >
                    <X className="size-2.5" />
                </button>
            ) : null}
        </div>
    );
}

type PendingReferenceContentItemProps = {
    reference: CanvasPendingMediaReference;
    theme: CanvasTheme;
    onFocus: () => void;
    onRemove: () => void;
};

function PendingReferenceContentItem({ reference, theme, onFocus, onRemove }: PendingReferenceContentItemProps) {
    const translate = useTranslation();
    const Icon = reference.kind === "audio" ? AudioLines : reference.kind === "video" ? Video : ImageIcon;
    const displayName = reference.title || translate("canvas.referencePendingShort");
    const tooltip = translate("canvas.pendingUpstreamReferenceTooltip", { value0: displayName });

    return (
        <div className="group relative size-14 shrink-0">
            <button
                type="button"
                title={tooltip}
                aria-label={tooltip}
                className="flex size-full flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed px-1 transition hover:brightness-110 active:scale-95"
                style={{ borderColor: theme.node.stroke, background: theme.node.fill, color: theme.node.muted }}
                onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onFocus();
                }}
            >
                <Icon className="size-3.5 shrink-0 opacity-80" />
                <span className="max-w-full truncate text-[10px]! leading-3">{translate("canvas.referencePendingShort")}</span>
            </button>
            {reference.canRemove ? (
                <button
                    type="button"
                    title={translate("canvas.removePendingReference", { value0: displayName })}
                    aria-label={translate("canvas.removePendingReference", { value0: displayName })}
                    className="absolute right-1 top-1 grid size-4 place-items-center rounded-sm opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                    style={{ background: theme.node.panel, color: theme.node.muted, border: `1px solid ${theme.node.stroke}` }}
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onRemove();
                    }}
                >
                    <X className="size-2.5" />
                </button>
            ) : null}
        </div>
    );
}

type PromptEditorProps = {
    prompt: string;
    requiredLabels: string[];
    references: CanvasResourceReference[];
    modalReferenceBar: React.ReactNode;
    placeholder: string;
    theme: CanvasTheme;
    onChange: (value: string) => void;
    onBlur: () => void;
    onMentionInput?: (value: string, cursor: number, caretRect: DOMRect | null) => void;
    onMentionMenuKeyDown?: (event: React.KeyboardEvent) => boolean;
    onPasteText?: (value: string) => boolean;
    onStyleInput?: (value: string, cursor: number) => void;
    onStyleMenuKeyDown?: (event: React.KeyboardEvent) => boolean;
    mentionMenu?: React.ReactElement<{ position: { left: number; top: number } | null; placement?: "above" | "below" }> | null;
    mentionMenuOpen?: boolean;
    onPromptModalOpenChange?: (open: boolean) => void;
};

export type PromptEditorHandle = { insertAtCursor: (text: string) => void; replaceTextRange: (start: number, end: number, text: string) => void; focus: () => void };

const PromptEditor = forwardRef<PromptEditorHandle, PromptEditorProps>(function PromptEditor(
    { prompt, requiredLabels, references, modalReferenceBar, placeholder, theme, onChange, onBlur, onMentionInput, onMentionMenuKeyDown, onPasteText, onStyleInput, onStyleMenuKeyDown, mentionMenu = null, mentionMenuOpen = false, onPromptModalOpenChange },
    ref,
) {
    const translate = useTranslation();
    const copyText = useCopyText();
    const editorRef = useRef<HTMLDivElement>(null);
    const modalEditorHostRef = useRef<HTMLDivElement>(null);
    const promptModalOpenRef = useRef(false);
    const isComposingRef = useRef(false);
    const pendingRef = useRef<string | null>(null);
    const suppressInputRef = useRef(false);

    // 根据标签查找引用以获取预览
    const refByLabel = useMemo(() => {
        const map = new Map<string, CanvasResourceReference>();
        references.filter((ref) => ref.active).forEach((ref) => map.set(ref.label, ref));
        return map;
    }, [references, translate.locale]);

    const referencePattern = useMemo(() => {
        const alternatives = promptReferenceAlternatives(requiredLabels);
        return alternatives ? new RegExp(`(?:${alternatives})(?!\\d)`, "g") : null;
    }, [requiredLabels]);

    // 一次替换所有标签，避免后续匹配改写已生成的引用内容和缩略图地址。
    const buildHTML = useCallback(
        (text: string) => {
            // 生成请求可能为引用标签增加反引号，编辑器回显时隐藏这些协议标记，避免出现在缩略图两侧。
            const normalized = stripPromptReferenceDelimiters(text, requiredLabels).replace(/\r\n?/g, "\n");
            let html = escapeHTML(normalized);
            if (referencePattern) {
                html = html.replace(referencePattern, (label) => {
                    const ref = refByLabel.get(label);
                    if (!ref) return label;
                    return `<span contenteditable="false" data-ref-label="${escapeAttr(label)}" data-ref-kind="${escapeAttr(ref.kind)}" class="prompt-ref-chip">${refChipThumbHTML(ref)}<span class="prompt-ref-label">${escapeHTML(label)}</span><span data-ref-close="" class="ref-chip-close">×</span></span>`;
                });
            }
            // 末尾为换行时补一个占位 <br>，保证末尾空行在 pre-wrap 下可见且可定位光标
            if (normalized.endsWith("\n")) {
                html += '<br data-prompt-sentinel="true" />';
            }
            return html;
        },
        [requiredLabels, refByLabel, referencePattern],
    );
    const promptValueRef = useRef(prompt);
    promptValueRef.current = prompt;
    const buildHTMLRef = useRef(buildHTML);
    buildHTMLRef.current = buildHTML;
    const bindEditor = useCallback((node: HTMLDivElement | null) => {
        if (!node) return;
        editorRef.current = node;
        const value = promptValueRef.current;
        suppressInputRef.current = true;
        node.innerHTML = buildHTMLRef.current(value);
        pendingRef.current = value;
        suppressInputRef.current = false;
    }, []);

    // 挂载时设置初始内容
    useEffect(() => {
        const editor = editorRef.current;
        if (!editor || pendingRef.current !== null) return;
        suppressInputRef.current = true;
        editor.innerHTML = buildHTML(prompt);
        pendingRef.current = prompt;
        suppressInputRef.current = false;
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // 外部 prompt 变化时（提示词库、标签同步等），同步编辑器内容
    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        if (suppressInputRef.current) return;
        // 用户自己输入时 pendingRef 与 prompt 一致，跳过避免覆盖光标位置
        if (pendingRef.current === prompt) {
            const labelsToRender = referencePattern && prompt.match(referencePattern);
            if (!labelsToRender) return;
            const renderedLabels = new Set(Array.from(editor.querySelectorAll(".prompt-ref-chip"), (chip) => chip.getAttribute("data-ref-label")));
            if (labelsToRender.every((label) => renderedLabels.has(label))) return;
        }
        // 记录当前是否聚焦（用于外部更新后恢复）
        const wasFocused = document.activeElement === editor;
        suppressInputRef.current = true;
        editor.innerHTML = buildHTML(prompt);
        pendingRef.current = prompt;
        suppressInputRef.current = false;
        // 外部更新（非用户输入触发）且之前编辑器有焦点时，保持焦点在末尾
        if (wasFocused) {
            requestAnimationFrame(() => {
                editor.focus();
                placeCaretAtEnd(editor);
            });
        }
    }, [buildHTML, prompt, referencePattern]);

    // 自动聚焦 & 清理
    useEffect(() => {
        requestAnimationFrame(() => {
            editorRef.current?.focus();
        });
        return () => {
            if (dragIndicatorRef.current) {
                dragIndicatorRef.current.remove();
                dragIndicatorRef.current = null;
            }
        };
    }, []);

    // 从 DOM 提取纯文本：保留用户原有的换行与空格排版，芯片用 data-ref-label，跳过关闭按钮和占位节点
    const extractText = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return "";
        return extractPromptDOMText(editor);
    }, []);

    // 获取光标在纯文本中的偏移位置（与 extractText 使用相同的 DOM 遍历逻辑）
    const getTextOffset = useCallback((): number | null => {
        const editor = editorRef.current;
        if (!editor) return null;
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) return null;
        const anchorNode = sel.anchorNode;
        const anchorOffset = sel.anchorOffset;
        let offset = 0;
        const walk = (node: Node): boolean => {
            if (node === anchorNode) {
                if (node.nodeType === 3) {
                    offset += anchorOffset;
                } else {
                    for (let i = 0; i < anchorOffset && i < node.childNodes.length; i++) {
                        walk(node.childNodes[i]);
                    }
                }
                return true;
            }
            if (node.nodeType === 3) {
                offset += (node.textContent || "").length;
            } else if (node.nodeType === 1) {
                const el = node as Element;
                if (el.hasAttribute("data-ref-close") || el.hasAttribute("data-prompt-sentinel")) {
                    return false;
                }
                if (el.classList.contains("prompt-ref-chip")) {
                    offset += (el.getAttribute("data-ref-label") || "").length;
                } else if (el.tagName === "BR") {
                    offset += 1;
                } else {
                    for (let i = 0; i < el.childNodes.length; i++) {
                        if (walk(el.childNodes[i])) return true;
                    }
                }
            }
            return false;
        };
        // 连续插入时，光标可能直接落在编辑器的两个子节点之间。
        walk(editor);
        return offset;
    }, []);

    // 点击缩略图和选择 @ 候选共用写入逻辑，在下一次点击前同步恢复光标。
    const replaceTextRange = useCallback((start: number, end: number, value: string) => {
        const editor = editorRef.current;
        if (!editor) return;
        const current = extractText();
        const next = current.slice(0, start) + value + current.slice(end);
        pendingRef.current = next;
        suppressInputRef.current = true;
        editor.innerHTML = buildHTML(next);
        suppressInputRef.current = false;
        editor.focus();
        setCaretAtTextOffset(editor, next, start + value.length);
        onChange(next);
    }, [extractText, buildHTML, onChange]);

    useImperativeHandle(
        ref,
        () => ({
            insertAtCursor: (label: string) => {
                // 聚焦会改变浏览器的选区，先读取原来的插入位置。
                const offset = getTextOffset() ?? extractText().length;
                replaceTextRange(offset, offset, label);
            },
            replaceTextRange,
            focus: () => editorRef.current?.focus(),
        }),
        [getTextOffset, extractText, replaceTextRange],
    );

    const getCaretRect = useCallback((): DOMRect | null => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount || !editor.contains(selection.anchorNode)) return null;
        const range = document.createRange();
        range.setStart(selection.anchorNode!, selection.anchorOffset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        if (rect.width || rect.height) return rect;
        const editorRect = editor.getBoundingClientRect();
        return new DOMRect(editorRect.left, editorRect.top, 0, 0);
    }, []);

    const [modalMentionAnchor, setModalMentionAnchor] = useState<{ left: number; top: number; placement: "above" | "below" } | null>(null);

    const handleInput = useCallback(() => {
        if (suppressInputRef.current) return;
        const text = extractText();
        pendingRef.current = text;
        onChange(text);
        const cursor = getTextOffset() ?? text.length;
        if (!promptModalOpenRef.current) onStyleInput?.(text, cursor);
        const caretRect = getCaretRect();
        if (promptModalOpenRef.current) {
            const host = modalEditorHostRef.current?.getBoundingClientRect();
            if (caretRect && host) setModalMentionAnchor(readMentionAnchor(caretRect, host));
        }
        onMentionInput?.(text, cursor, caretRect);
    }, [extractText, getCaretRect, getTextOffset, onChange, onMentionInput, onStyleInput]);

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent) => {
            if (onMentionMenuKeyDown?.(event)) {
                event.stopPropagation();
                return;
            }
            if (!promptModalOpenRef.current && onStyleMenuKeyDown?.(event)) return;
        },
        [onMentionMenuKeyDown, onStyleMenuKeyDown],
    );

    const handleBlur = useCallback(() => {
        onBlur();
    }, [onBlur]);

    // 自定义拖拽芯片（mousedown/mousemove/mouseup，避免 HTML5 drag 在 contentEditable 内不可靠）
    const dragChipRef = useRef<HTMLElement | null>(null);
    const isDraggingRef = useRef(false);
    const dragStartRef = useRef({ x: 0, y: 0 });
    const dragIndicatorRef = useRef<HTMLElement | null>(null);

    const getDragIndicator = useCallback(() => {
        if (!dragIndicatorRef.current) {
            const el = document.createElement("span");
            el.style.cssText = "position:fixed;width:2px;height:18px;background:#2f80ff;border-radius:1px;pointer-events:none;z-index:9999;display:none;";
            document.body.appendChild(el);
            dragIndicatorRef.current = el;
        }
        return dragIndicatorRef.current;
    }, []);

    const hideDragIndicator = useCallback(() => {
        if (dragIndicatorRef.current) dragIndicatorRef.current.style.display = "none";
    }, []);

    const [hoveredChip, setHoveredChip] = useState<{
        label: string;
        rect: { left: number; top: number; bottom: number; width: number };
    } | null>(null);

    const handleEditorMouseDown = useCallback((event: React.MouseEvent) => {
        setHoveredChip(null);
        const target = event.target as HTMLElement;
        // 不拖拽关闭按钮
        if (target.closest("[data-ref-close]")) return;
        const chip = (target as Element).closest(".prompt-ref-chip") as HTMLElement | null;
        if (!chip || event.button !== 0) return;
        dragChipRef.current = chip;
        isDraggingRef.current = false;
        dragStartRef.current = { x: event.clientX, y: event.clientY };
    }, []);

    const handleEditorMouseMove = useCallback(
        (event: React.MouseEvent) => {
            if (!dragChipRef.current) return;
            if (!isDraggingRef.current) {
                const dx = event.clientX - dragStartRef.current.x;
                const dy = event.clientY - dragStartRef.current.y;
                if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
                isDraggingRef.current = true;
                dragChipRef.current.style.opacity = "0.25";
            }
            const range = document.caretRangeFromPoint(event.clientX, event.clientY);
            const editor = editorRef.current;
            if (range && editor?.contains(range.startContainer)) {
                const rect = range.getBoundingClientRect();
                const indicator = getDragIndicator();
                indicator.style.display = "block";
                indicator.style.left = `${Math.round(rect.left)}px`;
                indicator.style.top = `${Math.round(rect.top)}px`;
            }
        },
        [getDragIndicator],
    );

    const handleEditorMouseUp = useCallback(
        (event: React.MouseEvent) => {
            hideDragIndicator();
            const chip = dragChipRef.current;
            dragChipRef.current = null;
            if (!chip) return;

            if (isDraggingRef.current) {
                isDraggingRef.current = false;
                chip.style.opacity = "";
                const editor = editorRef.current;
                if (!editor) return;

                const range = document.caretRangeFromPoint(event.clientX, event.clientY);
                if (!range) return;
                const dropNode = range.startContainer;
                if (!editor.contains(dropNode)) return;

                const dropEl = dropNode.nodeType === 3 ? dropNode.parentElement : (dropNode as Element);
                // 防止插入到芯片自身内部
                if (!dropEl || chip.contains(dropEl) || chip === dropEl) return;

                const otherChip = dropEl.closest(".prompt-ref-chip") as HTMLElement | null;
                if (otherChip && otherChip !== chip) {
                    if (event.clientX < otherChip.getBoundingClientRect().left + otherChip.getBoundingClientRect().width / 2) {
                        otherChip.before(chip);
                    } else {
                        otherChip.after(chip);
                    }
                } else {
                    range.collapse(true);
                    range.insertNode(chip);
                }
                // 提取文本后立即重建 innerHTML，修复 DOM 操作造成的结构损坏，保留原有排版
                const text = extractText();
                editor.innerHTML = buildHTML(text);
                pendingRef.current = text;
                onChange(text);
            } else {
                // 没有移动，只是点击芯片——不处理，让 contentEditable 正常处理光标定位
                isDraggingRef.current = false;
            }
        },
        [extractText, onChange, hideDragIndicator],
    );

    // 全局 mouseup 处理（鼠标可能在编辑器外松开）
    useEffect(() => {
        const handleGlobalMouseUp = () => {
            hideDragIndicator();
            if (dragChipRef.current) {
                dragChipRef.current.style.opacity = "";
                dragChipRef.current = null;
            }
            isDraggingRef.current = false;
        };
        window.addEventListener("mouseup", handleGlobalMouseUp);
        return () => window.removeEventListener("mouseup", handleGlobalMouseUp);
    }, [hideDragIndicator]);

    // 换行时统一插入纯文本换行符，避免浏览器在 contentEditable 中混入 <div>/<p> 破坏排版
    const handleBeforeInput = useCallback(
        (event: React.FormEvent<HTMLDivElement>) => {
            const inputType = (event as unknown as { inputType?: string }).inputType;
            if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
                event.preventDefault();
                const editor = editorRef.current;
                if (!editor) return;
                insertPlainTextAtSelection(editor, "\n");
                handleInput();
            }
        },
        [handleInput],
    );

    // 点击芯片关闭按钮时删除芯片
    const handleEditorClick = useCallback(
        (event: React.MouseEvent) => {
            const target = event.target as HTMLElement;
            const closeBtn = target.closest("[data-ref-close]") as HTMLElement | null;
            if (!closeBtn) return;
            event.preventDefault();
            event.stopPropagation();

            const chip = closeBtn.closest(".prompt-ref-chip") as HTMLElement | null;
            if (!chip) return;
            const editor = editorRef.current;
            if (!editor) return;

            // 先聚焦编辑器
            editor.focus();

            // 移除芯片 DOM
            setHoveredChip(null);
            chip.remove();

            // 提取文本并重建，保留原有换行和缩进排版
            const text = extractText();
            pendingRef.current = text;
            onChange(text);
            // 重建 innerHTML 规范化结构
            suppressInputRef.current = true;
            editor.innerHTML = buildHTML(text);
            suppressInputRef.current = false;

            // 光标放到删除位置附近
            requestAnimationFrame(() => placeCaretAtEnd(editor));
        },
        [extractText, onChange, buildHTML],
    );

    const handleCompositionStart = useCallback(() => {
        isComposingRef.current = true;
    }, []);

    // 复制时把芯片替换为标签文字，避免 contenteditable="false" 导致复制为空，并保留原有换行
    const handleCopy = useCallback((event: React.ClipboardEvent) => {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        if (range.collapsed) return;
        const fragment = range.cloneContents();
        const text = extractPromptDOMText(fragment, { quoteChips: true });
        event.clipboardData.setData("text/plain", text);
        event.preventDefault();
    }, []);

    const handleCompositionEnd = useCallback(() => {
        isComposingRef.current = false;
        handleInput();
    }, [handleInput]);

    const handlePaste = useCallback(
        (event: React.ClipboardEvent<HTMLDivElement>) => {
            const text = event.clipboardData.getData("text/plain");
            if (!text) return;
            event.preventDefault();
            if (onPasteText?.(text)) return;
            const editor = editorRef.current;
            if (!editor) return;
            insertPlainTextAtSelection(editor, text);
            handleInput();
        },
        [handleInput, onPasteText],
    );

    const isEmpty = !prompt;
    const storedEditorHeight = useCanvasUiStore((state) => state.promptEditorHeight);
    const [editorHeight, setEditorHeight] = useState(storedEditorHeight);
    const [promptModalOpen, setPromptModalOpen] = useState(false);
    promptModalOpenRef.current = promptModalOpen;

    useEffect(() => {
        setEditorHeight(storedEditorHeight);
    }, [storedEditorHeight]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        const activeLabel = hoveredChip?.label ?? null;
        editor.querySelectorAll(".prompt-ref-chip").forEach((chip) => {
            if (activeLabel && chip.getAttribute("data-ref-label") === activeLabel) {
                chip.setAttribute("data-ref-highlighted", "true");
            } else {
                chip.removeAttribute("data-ref-highlighted");
            }
        });
    }, [hoveredChip?.label, prompt, promptModalOpen]);
    const [fontSize, setFontSize] = useState(() => {
        if (typeof window === "undefined") return 14;
        const stored = Number(window.localStorage.getItem("novanova:canvas_prompt_font_size"));
        return Number.isFinite(stored) && stored >= 12 && stored <= 28 ? stored : 14;
    });

    const updateFontSize = useCallback((delta: number) => {
        setFontSize((current) => {
            const next = Math.max(12, Math.min(28, current + delta));
            try {
                window.localStorage.setItem("novanova:canvas_prompt_font_size", String(next));
            } catch {
                // 忽略本地存储异常
            }
            return next;
        });
    }, []);

    const resizeCleanupRef = useRef<(() => void) | null>(null);
    useEffect(() => () => resizeCleanupRef.current?.(), []);

    const handleResizeMouseDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        resizeCleanupRef.current?.();
        const startY = event.clientY;
        const startHeight = editorHeight;
        let latestHeight = startHeight;
        let finished = false;
        const onMove = (moveEvent: MouseEvent) => {
            const next = clampPromptEditorHeight(startHeight + (moveEvent.clientY - startY));
            latestHeight = next;
            setEditorHeight(next);
        };
        const finishResize = () => {
            if (finished) return;
            finished = true;
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", finishResize);
            window.removeEventListener("blur", finishResize);
            if (resizeCleanupRef.current === finishResize) resizeCleanupRef.current = null;
            useCanvasUiStore.getState().setPromptEditorHeight(latestHeight);
        };
        resizeCleanupRef.current = finishResize;
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", finishResize);
        window.addEventListener("blur", finishResize);
    }, [editorHeight]);

    const handleEditorMouseOver = useCallback((event: React.MouseEvent) => {
        if (dragChipRef.current) return;
        const chip = (event.target as Element | null)?.closest(".prompt-ref-chip") as HTMLElement | null;
        if (!chip) {
            setHoveredChip((current) => (current ? null : current));
            return;
        }
        const label = chip.getAttribute("data-ref-label");
        if (!label) return;
        const rect = chip.getBoundingClientRect();
        setHoveredChip((current) => {
            if (
                current &&
                current.label === label &&
                Math.abs(current.rect.left - rect.left) < 1 &&
                Math.abs(current.rect.top - rect.top) < 1
            ) {
                return current;
            }
            return {
                label,
                rect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width },
            };
        });
    }, []);

    const clearHoveredChip = useCallback(() => {
        setHoveredChip((current) => (current ? null : current));
    }, []);

    const lineHeight = Math.round(fontSize * 1.85);
    const setModalOpen = (open: boolean) => {
        setHoveredChip(null);
        promptModalOpenRef.current = open;
        setPromptModalOpen(open);
        onPromptModalOpenChange?.(open);
    };
    const hoveredRef = hoveredChip ? refByLabel.get(hoveredChip.label) || null : null;
    const editorNode = (
        <div
            ref={bindEditor}
            contentEditable
            suppressContentEditableWarning
            aria-label="提示词内容"
            className={promptModalOpen
                ? "prompt-editor thin-scrollbar block h-[65vh] w-full cursor-text resize-none select-text rounded-xl border px-3.5 py-3.5 outline-none transition focus:border-[#2f80ff] focus:ring-2 focus:ring-[#2f80ff]/25"
                : "prompt-editor thin-scrollbar absolute inset-0 cursor-text resize-none select-text rounded-xl border px-3 py-2 pr-24 outline-none transition focus:border-[#2f80ff] focus:ring-2 focus:ring-[#2f80ff]/25"}
            style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text, fontSize, lineHeight: `${lineHeight}px`, whiteSpace: "pre-wrap", overflowWrap: "break-word", overflowY: "auto", maxHeight: modalReferenceBar ? "max(8rem, calc(100dvh - 14rem))" : undefined }}
            onInput={handleInput}
            onBeforeInput={handleBeforeInput}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            onClick={handleEditorClick}
            onCopy={handleCopy}
            onPaste={handlePaste}
            onMouseDown={handleEditorMouseDown}
            onMouseMove={handleEditorMouseMove}
            onMouseUp={handleEditorMouseUp}
            onMouseOver={handleEditorMouseOver}
            onMouseLeave={clearHoveredChip}
            onScroll={clearHoveredChip}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
        />
    );

    return (
        <div
            className="relative w-full"
            style={{ height: editorHeight }}
            onWheel={(event) => {
                if (!event.ctrlKey && !event.metaKey) return;
                event.preventDefault();
                event.stopPropagation();
                updateFontSize(event.deltaY < 0 ? 2 : -2);
            }}
        >
            {isEmpty ? (
                <div
                    className="pointer-events-none absolute inset-0 z-10 flex items-center px-3 py-2 pr-24 opacity-45"
                    style={{ color: theme.node.text, fontSize, lineHeight: `${lineHeight}px` }}
                >
                    {placeholder}
                </div>
            ) : null}
            <style>{PROMPT_REF_CHIP_STYLES}</style>
            {promptModalOpen ? null : editorNode}
            <div
                className="absolute right-2 top-2 z-20 inline-flex items-center gap-0.5 rounded-md p-0.5"
                style={{ background: theme.node.panel }}
                onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                }}
            >
                <Tooltip title={`缩小字体 (${fontSize}px)`}>
                    <button
                        type="button"
                        aria-label="缩小字体"
                        disabled={fontSize <= 12}
                        className="inline-flex h-6 px-1.5 items-center justify-center rounded text-[11px]! font-medium opacity-70 transition hover:opacity-100 disabled:opacity-25"
                        style={{ color: theme.node.muted }}
                        onClick={() => updateFontSize(-2)}
                    >
                        A-
                    </button>
                </Tooltip>
                <Tooltip title={`放大字体 (${fontSize}px)`}>
                    <button
                        type="button"
                        aria-label="放大字体"
                        disabled={fontSize >= 28}
                        className="inline-flex h-6 px-1.5 items-center justify-center rounded text-[11px]! font-medium opacity-70 transition hover:opacity-100 disabled:opacity-25"
                        style={{ color: theme.node.muted }}
                        onClick={() => updateFontSize(2)}
                    >
                        A+
                    </button>
                </Tooltip>
                <Tooltip title="弹窗查看提示词">
                    <button
                        type="button"
                        aria-label="弹窗查看提示词"
                        className="inline-flex size-6 items-center justify-center rounded opacity-70 transition hover:opacity-100"
                        style={{ color: theme.node.muted }}
                        onClick={() => setModalOpen(true)}
                    >
                        <Maximize2 className="size-3.5" aria-hidden="true" />
                    </button>
                </Tooltip>
            </div>
            <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="拖动调整提示词输入框高度"
                title="拖动调整高度"
                className="group absolute inset-x-3 bottom-0 z-20 flex h-2.5 cursor-ns-resize items-center justify-center"
                onMouseDown={handleResizeMouseDown}
                onPointerDown={(event) => event.stopPropagation()}
            >
                <span className="h-0.5 w-8 rounded-full opacity-30 transition group-hover:opacity-80" style={{ background: theme.node.muted }} />
            </div>
            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-7">
                        <div className="flex items-center gap-2">
                            <span>提示词</span>
                            <span className="text-xs font-normal" style={{ color: theme.node.muted }}>
                                共 {prompt.length} 字
                            </span>
                        </div>
                        <div className="inline-flex items-center gap-0.5 rounded-md border p-0.5" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}>
                            <Tooltip title={`缩小字体 (${fontSize}px)`}>
                                <button
                                    type="button"
                                    aria-label="弹窗缩小字体"
                                    disabled={fontSize <= 12}
                                    className="inline-flex h-6 px-1.5 items-center justify-center rounded text-[11px]! font-medium opacity-75 transition hover:opacity-100 disabled:opacity-25"
                                    style={{ color: theme.node.muted }}
                                    onClick={() => updateFontSize(-2)}
                                >
                                    A-
                                </button>
                            </Tooltip>
                            <span className="px-1 text-[11px] font-normal tabular-nums" style={{ color: theme.node.muted }}>
                                {fontSize}px
                            </span>
                            <Tooltip title={`放大字体 (${fontSize}px)`}>
                                <button
                                    type="button"
                                    aria-label="弹窗放大字体"
                                    disabled={fontSize >= 28}
                                    className="inline-flex h-6 px-1.5 items-center justify-center rounded text-[11px]! font-medium opacity-75 transition hover:opacity-100 disabled:opacity-25"
                                    style={{ color: theme.node.muted }}
                                    onClick={() => updateFontSize(2)}
                                >
                                    A+
                                </button>
                            </Tooltip>
                        </div>
                    </div>
                }
                open={promptModalOpen}
                centered
                width="min(860px, 92vw)"
                keyboard={!mentionMenuOpen}
                mask={{ closable: true }}
                destroyOnHidden
                afterOpenChange={(open) => {
                    if (!open) return;
                    const editor = editorRef.current;
                    if (!editor || document.activeElement === editor) return;
                    editor.focus();
                    placeCaretAtEnd(editor);
                }}
                onCancel={() => setModalOpen(false)}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <Button icon={<Copy className="size-3.5" />} disabled={!prompt} onClick={() => copyText(prompt)}>
                            复制提示词
                        </Button>
                        <Button type="primary" onClick={() => setModalOpen(false)}>
                            完成
                        </Button>
                    </div>
                }
            >
                {modalReferenceBar}
                <div
                    ref={modalEditorHostRef}
                    className="relative"
                    onWheel={(event) => {
                        event.stopPropagation();
                        if (!event.ctrlKey && !event.metaKey) return;
                        event.preventDefault();
                        updateFontSize(event.deltaY < 0 ? 2 : -2);
                    }}
                >
                    {isEmpty ? (
                        <div className="pointer-events-none absolute inset-0 z-10 px-3.5 py-3.5 opacity-45" style={{ color: theme.node.text, fontSize, lineHeight: `${lineHeight}px` }}>
                            {placeholder}
                        </div>
                    ) : null}
                    {promptModalOpen ? editorNode : null}
                    {mentionMenu ? cloneElement(mentionMenu, { position: modalMentionAnchor ? { left: modalMentionAnchor.left, top: modalMentionAnchor.top } : null, placement: modalMentionAnchor?.placement || "above" }) : null}
                </div>
            </Modal>
            {hoveredChip && hoveredRef ? (
                <PromptReferencePreviewPopover chipRect={hoveredChip.rect} reference={hoveredRef} theme={theme} />
            ) : null}
        </div>
    );
});

const PROMPT_REF_CHIP_STYLES = `
.prompt-ref-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;margin:0 2px;border-radius:6px;font-size:.88em;line-height:1.35;font-weight:500;vertical-align:-.14em;user-select:none;white-space:nowrap;cursor:grab;border:1px solid rgba(100,116,139,.18);background:rgba(100,116,139,.11);color:#475569;transition:background-color .15s ease,border-color .15s ease,box-shadow .15s ease,filter .15s ease}
.prompt-ref-chip[data-ref-kind="image"]{background:rgba(37,99,235,.09);color:#1d4ed8;border-color:rgba(37,99,235,.16)}
.prompt-ref-chip[data-ref-kind="video"]{background:rgba(124,58,237,.09);color:#6d28d9;border-color:rgba(124,58,237,.16)}
.prompt-ref-chip[data-ref-kind="audio"]{background:rgba(5,150,105,.09);color:#047857;border-color:rgba(5,150,105,.16)}
:is(html[data-theme="dark"],html[data-theme="purple"],html[data-theme="aurora"]) .prompt-ref-chip{background:rgba(148,163,184,.16);color:#cbd5e1;border-color:rgba(203,213,225,.20)}
:is(html[data-theme="dark"],html[data-theme="purple"],html[data-theme="aurora"]) .prompt-ref-chip[data-ref-kind="image"]{background:rgba(96,165,250,.14);color:#93c5fd;border-color:rgba(147,197,253,.20)}
:is(html[data-theme="dark"],html[data-theme="purple"],html[data-theme="aurora"]) .prompt-ref-chip[data-ref-kind="video"]{background:rgba(167,139,250,.15);color:#c4b5fd;border-color:rgba(196,181,253,.20)}
:is(html[data-theme="dark"],html[data-theme="purple"],html[data-theme="aurora"]) .prompt-ref-chip[data-ref-kind="audio"]{background:rgba(52,211,153,.14);color:#6ee7b7;border-color:rgba(110,231,183,.20)}
.prompt-ref-chip[data-ref-highlighted="true"]{box-shadow:0 0 0 1.5px currentColor;filter:brightness(1.08)}
.prompt-ref-chip .ref-chip-close{display:inline-flex;align-items:center;justify-content:center;width:0;height:15px;margin-left:0;border-radius:50%;font-size:12px;line-height:1;opacity:0;overflow:hidden;pointer-events:none;cursor:pointer;flex-shrink:0;transition:width .14s ease,opacity .14s ease,margin-left .14s ease,background-color .14s ease}
.prompt-ref-chip:hover .ref-chip-close{width:15px;margin-left:2px;opacity:.82;pointer-events:auto}
.prompt-ref-chip .ref-chip-close:hover{opacity:1;background:rgba(127,127,127,.24)}
`;

function PromptReferencePreviewPopover({
    chipRect,
    reference,
    theme,
}: {
    chipRect: { left: number; top: number; bottom: number; width: number };
    reference: CanvasResourceReference;
    theme: CanvasTheme;
}) {
    const showBelow = chipRect.top < 180;
    const viewportWidth = typeof window === "undefined" ? 1280 : window.innerWidth;
    const left = Math.max(12, Math.min(chipRect.left + chipRect.width / 2 - 110, viewportWidth - 232));
    const top = showBelow ? chipRect.bottom + 8 : chipRect.top - 8;
    const showTitle = Boolean(reference.title && reference.title !== reference.label);

    if (typeof document === "undefined") return null;

    return createPortal(
        <div
            className="pointer-events-none fixed z-[2000] w-[220px] overflow-hidden rounded-xl border p-2 shadow-xl"
            style={{
                left,
                top,
                transform: showBelow ? undefined : "translateY(-100%)",
                background: theme.node.panel,
                borderColor: theme.node.stroke,
                color: theme.node.text,
            }}
        >
            {reference.kind === "image" && reference.previewUrl ? (
                <img
                    src={reference.previewUrl}
                    alt={reference.title || reference.label}
                    className="mb-2 max-h-36 w-full rounded-lg bg-black/5 object-contain"
                />
            ) : reference.kind === "video" && reference.previewUrl ? (
                <video
                    src={reference.previewUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="mb-2 max-h-36 w-full rounded-lg bg-black/80 object-contain"
                />
            ) : null}
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="shrink-0 font-medium">{reference.label}</span>
                {showTitle ? (
                    <span className="truncate" style={{ color: theme.node.muted }}>
                        {reference.title}
                    </span>
                ) : null}
            </div>
        </div>,
        document.body,
    );
}

function refChipThumbHTML(ref: CanvasResourceReference) {
    if (ref.kind === "image" && ref.previewUrl) {
        return `<img src="${escapeAttr(ref.previewUrl)}" alt="" style="width:1.15em;height:1.15em;border-radius:3px;object-fit:cover;pointer-events:none;flex-shrink:0;" draggable="false" />`;
    }
    if (ref.kind === "audio") {
        return `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/></svg>`;
    }
    if (ref.kind === "video") {
        return `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>`;
    }
    if (ref.kind === "image") {
        return `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
    }
    return `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
}

function escapeHTML(value: string) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string) {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 按弹窗编辑区的可视范围，把 @ 引用菜单放到光标上方或下方。 */
function readMentionAnchor(caret: DOMRect, host: DOMRect): { left: number; top: number; placement: "above" | "below" } {
    const top = caret.top - host.top;
    const menuWidth = Math.min(384, Math.max(160, host.width - 24));
    const left = Math.max(8, Math.min(caret.right - host.left + 6, Math.max(8, host.width - menuWidth - 8)));
    const spaceAbove = top;
    const spaceBelow = host.height - top - caret.height;
    const placement = spaceBelow > spaceAbove ? "below" : "above";
    return { left, top: placement === "below" ? top + Math.max(caret.height, 20) + 8 : top - 6, placement };
}

function placeCaretAtEnd(element: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
}

const PROMPT_BLOCK_TAGS = new Set(["DIV", "P", "LI"]);

/** 从 contentEditable DOM 或选区片段中提取纯文本，保留用户原有的换行与空格排版 */
function extractPromptDOMText(root: Node, options?: { quoteChips?: boolean }): string {
    // 浏览器清空 contentEditable 后常残留单个占位 <br> 或 <div><br></div>，视为空内容
    if (root.childNodes.length === 1) {
        const only = root.firstChild;
        if (only?.nodeType === 1) {
            const el = only as Element;
            if (el.tagName === "BR") return "";
            if (PROMPT_BLOCK_TAGS.has(el.tagName) && el.childNodes.length === 1 && el.firstChild?.nodeType === 1 && (el.firstChild as Element).tagName === "BR") {
                return "";
            }
        }
    }
    let text = "";
    const walk = (node: Node) => {
        if (node.nodeType === 3) {
            text += (node.textContent || "").replace(/\r\n?/g, "\n");
            return;
        }
        if (node.nodeType !== 1) return;
        const el = node as Element;
        if (el.hasAttribute("data-ref-close") || el.hasAttribute("data-prompt-sentinel")) return;
        if (el.classList.contains("prompt-ref-chip")) {
            const label = el.getAttribute("data-ref-label") || "";
            text += options?.quoteChips ? `\`${label}\`` : label;
            return;
        }
        if (el.tagName === "BR") {
            text += "\n";
            return;
        }
        if (PROMPT_BLOCK_TAGS.has(el.tagName)) {
            if (text.length > 0 && !text.endsWith("\n")) {
                text += "\n";
            }
            if (el.childNodes.length === 1 && el.firstChild?.nodeType === 1 && (el.firstChild as Element).tagName === "BR") {
                text += "\n";
                return;
            }
            el.childNodes.forEach(walk);
            return;
        }
        el.childNodes.forEach(walk);
    };
    root.childNodes.forEach(walk);
    return text;
}

/** 在 contentEditable 当前选区位置插入纯文本，完整保留换行与空格并维护末尾占位换行 */
function insertPlainTextAtSelection(editor: HTMLElement, rawText: string) {
    const normalized = rawText.replace(/\r\n?/g, "\n");
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(normalized);
    range.insertNode(textNode);
    const nextRange = document.createRange();
    nextRange.setStart(textNode, normalized.length);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    editor.querySelectorAll("[data-prompt-sentinel]").forEach((el) => el.remove());
    if (extractPromptDOMText(editor).endsWith("\n")) {
        const sentinel = document.createElement("br");
        sentinel.setAttribute("data-prompt-sentinel", "true");
        editor.appendChild(sentinel);
    }
}

/** 在 contentEditable 中将光标定位到纯文本的指定偏移位置 */
function setCaretAtTextOffset(editor: HTMLElement, fullText: string, offset: number) {
    const sel = window.getSelection();
    if (!sel) return;
    const clamped = Math.max(0, Math.min(offset, fullText.length));
    let remaining = clamped;
    const walk = (node: Node): boolean => {
        if (node.nodeType === 3) {
            const len = (node.textContent || "").length;
            if (remaining <= len) {
                const range = document.createRange();
                range.setStart(node, remaining);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
                return true;
            }
            remaining -= len;
        } else if (node.nodeType === 1) {
            const el = node as Element;
            if (el.hasAttribute("data-ref-close") || el.hasAttribute("data-prompt-sentinel")) {
                return false;
            }
            if (el.classList.contains("prompt-ref-chip")) {
                const label = el.getAttribute("data-ref-label") || "";
                if (remaining <= label.length) {
                    // 光标放在芯片之后（不能在芯片内部）
                    const range = document.createRange();
                    range.setStartAfter(el);
                    range.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    return true;
                }
                remaining -= label.length;
            } else if (el.tagName === "BR") {
                if (remaining <= 1) {
                    const range = document.createRange();
                    range.setStartAfter(el);
                    range.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    return true;
                }
                remaining -= 1;
            } else {
                for (let i = 0; i < el.childNodes.length; i++) {
                    if (walk(el.childNodes[i])) return true;
                }
            }
        }
        return false;
    };
    if (!walk(editor)) {
        placeCaretAtEnd(editor);
    }
}

function SpeechLanguageSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const theme = useCanvasTheme();
    const label = translate("canvas.speechLanguage");
    return (
        <Select
            size="middle"
            variant="borderless"
            showSearch
            popupMatchSelectWidth={false}
            value={value}
            aria-label={label}
            prefix={<span className="inline-flex items-center gap-1"><Globe className="size-3.5 shrink-0" style={{ color: theme.node.muted }} /><span className="text-xs!" style={{ color: theme.node.muted }}>{label}</span></span>}
            options={SPEECH_LANGUAGES.map(([code, key]) => ({ value: code, label: translate(`canvas.${key}`) }))}
            filterOption={(input, option) => String(option?.label ?? "").toLowerCase().includes(input.trim().toLowerCase())}
            getPopupContainer={() => document.body}
            className="h-10! w-[148px]! shrink-0"
            classNames={{ popup: { root: "z-[1200]" } }}
            styles={{
                root: { height: 40, borderRadius: 999, background: theme.toolbar.itemHover, color: theme.node.text, border: `1px solid ${theme.toolbar.border}` },
                popup: { root: { background: theme.node.panel, color: theme.node.text } },
            }}
            onChange={(next) => onChange(next)}
        />
    );
}

function SpeechSliderRow({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (value: number) => void }) {
    const theme = useCanvasTheme();
    return (
        <div className="flex items-center gap-3">
            <span className="w-8 shrink-0 text-sm" style={{ color: theme.node.muted }}>{label}</span>
            <Slider
                className="min-w-0 flex-1"
                min={min}
                max={max}
                step={step}
                tooltip={{ open: false }}
                value={value}
                aria-label={label}
                onChange={(next) => onChange(Array.isArray(next) ? next[0] : next)}
            />
            <span className="w-8 shrink-0 text-right text-sm tabular-nums" style={{ color: theme.node.text }}>{value}</span>
        </div>
    );
}
