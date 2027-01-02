import type {
    CanvasAssetCardData,
    CanvasAssetCardNode,
    CanvasAudioDerivedMeta,
    CanvasAudioNode,
    CanvasBackgroundNode,
    CanvasDirectorDeskData,
    CanvasDirectorDeskNode,
    CanvasExecutionState,
    CanvasImageContent,
    CanvasImageGenerationSettings,
    CanvasImageGrouping,
    CanvasImageNode,
    CanvasNode,
    CanvasNodeFrame,
    CanvasScriptContent,
    CanvasScriptNode,
    CanvasSeedAudioSettings,
    CanvasStoryboardAsset,
    CanvasStoryboardNode,
    CanvasStoryboardShot,
    CanvasSubtitleFile,
    CanvasTextNode,
    CanvasVideoCompositionData,
    CanvasVideoCompositionNode,
    CanvasVideoContent,
    CanvasVideoGenerationSettings,
    CanvasVideoNode,
    CanvasDirectorDeskExportSource,
} from "../types.ts";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import type { GenerationStyleSnapshot } from "@/services/api/server-content";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";

export const SPEECH_SPEED_MIN = 0.5;
export const SPEECH_SPEED_MAX = 2;
export const SPEECH_SPEED_DEFAULT = 1;
export const SPEECH_PITCH_MIN = -12;
export const SPEECH_PITCH_MAX = 12;
export const SPEECH_PITCH_DEFAULT = 0;
export const SPEECH_VOLUME_MIN = 0.1;
export const SPEECH_VOLUME_MAX = 10;
export const SPEECH_VOLUME_DEFAULT = 1;
export const SPEECH_LANGUAGE_AUTO = "auto";

/** MiniMax language_boost 取值。第一项是接口值，第二项是文案 key。 */
export const SPEECH_LANGUAGES = [
    [SPEECH_LANGUAGE_AUTO, "speechLanguageAuto"],
    ["Chinese", "speechLanguageChinese"],
    ["Chinese,Yue", "speechLanguageCantonese"],
    ["English", "speechLanguageEnglish"],
    ["Spanish", "speechLanguageSpanish"],
    ["French", "speechLanguageFrench"],
    ["Russian", "speechLanguageRussian"],
    ["German", "speechLanguageGerman"],
    ["Portuguese", "speechLanguagePortuguese"],
    ["Arabic", "speechLanguageArabic"],
    ["Italian", "speechLanguageItalian"],
    ["Japanese", "speechLanguageJapanese"],
    ["Korean", "speechLanguageKorean"],
    ["Indonesian", "speechLanguageIndonesian"],
    ["Vietnamese", "speechLanguageVietnamese"],
    ["Turkish", "speechLanguageTurkish"],
    ["Dutch", "speechLanguageDutch"],
    ["Ukrainian", "speechLanguageUkrainian"],
    ["Thai", "speechLanguageThai"],
    ["Polish", "speechLanguagePolish"],
    ["Romanian", "speechLanguageRomanian"],
    ["Greek", "speechLanguageGreek"],
    ["Czech", "speechLanguageCzech"],
    ["Finnish", "speechLanguageFinnish"],
    ["Hindi", "speechLanguageHindi"],
    ["Bulgarian", "speechLanguageBulgarian"],
    ["Danish", "speechLanguageDanish"],
    ["Hebrew", "speechLanguageHebrew"],
    ["Malay", "speechLanguageMalay"],
    ["Persian", "speechLanguagePersian"],
    ["Slovak", "speechLanguageSlovak"],
    ["Swedish", "speechLanguageSwedish"],
    ["Croatian", "speechLanguageCroatian"],
    ["Filipino", "speechLanguageFilipino"],
    ["Hungarian", "speechLanguageHungarian"],
    ["Norwegian", "speechLanguageNorwegian"],
    ["Slovenian", "speechLanguageSlovenian"],
    ["Catalan", "speechLanguageCatalan"],
    ["Nynorsk", "speechLanguageNynorsk"],
    ["Tamil", "speechLanguageTamil"],
    ["Afrikaans", "speechLanguageAfrikaans"],
] as const;

/** 语音合成语速限制在 0.5 到 2，按 0.1 取整。 */
export function clampSpeechSpeed(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return SPEECH_SPEED_DEFAULT;
    const stepped = Math.round(parsed * 10) / 10;
    return Math.min(SPEECH_SPEED_MAX, Math.max(SPEECH_SPEED_MIN, stepped));
}

/** 音高限制在 -12 到 12，按整数取整。 */
export function clampSpeechPitch(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return SPEECH_PITCH_DEFAULT;
    return Math.min(SPEECH_PITCH_MAX, Math.max(SPEECH_PITCH_MIN, Math.round(parsed)));
}

/** 音量限制在 0.1 到 10，按 0.1 取整。 */
export function clampSpeechVolume(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return SPEECH_VOLUME_DEFAULT;
    const stepped = Math.round(parsed * 10) / 10;
    return Math.min(SPEECH_VOLUME_MAX, Math.max(SPEECH_VOLUME_MIN, stepped));
}

/** 语音语言只接受 MiniMax language_boost 的取值，无法识别时按自动。 */
export function clampSpeechLanguage(value: unknown): string {
    const text = typeof value === "string" ? value.trim() : "";
    return SPEECH_LANGUAGES.some(([code]) => code === text) ? text : SPEECH_LANGUAGE_AUTO;
}

export type CanvasNodeAttributeStatus = "idle" | "loading" | "success" | "error";

export type CanvasNodeAttributes = {
    content?: string;
    prompt?: string;
    status?: CanvasNodeAttributeStatus;
    errorDetails?: string;
    taskId?: string;
    progress?: number;
    startedAt?: string;
    completedAt?: string;
    fontSize?: number;
    model?: string;
    /** 语音合成语速，范围 0.5 到 2。 */
    speed?: number;
    /** 语音合成音高，范围 -12 到 12。 */
    pitch?: number;
    /** 语音合成音量，范围 0.1 到 10。 */
    volume?: number;
    /** 语音合成语言，取 MiniMax language_boost，未设置时自动判断。 */
    language?: string;
    /** Evolink Seed Audio 1.5 专属结构化生成设置。 */
    seedAudio?: CanvasSeedAudioSettings;
    /** 音轨类型标签（如 vocal/bgm/sfx）。 */
    trackType?: string;
    /** 音轨描述。 */
    trackDescription?: string;
    /** 目标语言字幕文件列表。 */
    subtitles?: CanvasSubtitleFile[];
    /** 原语言字幕文件列表。 */
    sourceSubtitles?: CanvasSubtitleFile[];
    /** 派生来源信息。 */
    derivedFrom?: CanvasAudioDerivedMeta;
    /** 已应用到节点的任务 ID。 */
    appliedResultTaskId?: string;
    generationType?: "generation" | "edit";
    size?: string;
    quality?: string;
    imageResolution?: string;
    count?: number;
    seconds?: string;
    vquality?: string;
    videoGenerationMode?: VideoGenerationMode;
    watermark?: string;
    references?: string[];
    referenceObjectStorages?: ObjectStorageFile[];
    videoReferences?: string[];
    videoReferenceObjectStorages?: ObjectStorageFile[];
    ignoreUpstreamText?: boolean;
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
    isBatchRoot?: boolean;
    batchRootId?: string;
    batchChildIds?: string[];
    batchUsesReferenceImages?: boolean;
    primaryImageId?: string;
    imageBatchExpanded?: boolean;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    trimStartMs?: number;
    trimEndMs?: number;
    waveformPeaks?: number[];
    audioReferences?: import("@/features/generation/types/media").ReferenceAudio[];
    objectStorage?: ObjectStorageFile;
    directorDeskSource?: CanvasDirectorDeskExportSource;
    generationStyleIds?: number[];
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    settingGraph?: import("../types.ts").CanvasSettingGraphSkillSnapshot;
    storyboardShots?: CanvasStoryboardShot[];
    storyboardAssets?: CanvasStoryboardAsset[];
    videoCompositionInputVideoNodeIds?: string[];
    videoCompositionResultVideoNodeId?: string;
    backgroundColor?: string;
    memberNodeIds?: string[];
};

export function isImageNode(node: CanvasNode): node is CanvasImageNode {
    return node.kind === "image";
}

export function isTextNode(node: CanvasNode): node is CanvasTextNode {
    return node.kind === "text";
}

/** 判断是否为剧本节点。 */
export function isScriptNode(node: CanvasNode): node is CanvasScriptNode {
    return node.kind === "script";
}

/** 更新剧本节点内容。 */
export function updateScriptNodeContent(node: CanvasScriptNode, patch: Partial<CanvasScriptContent>): CanvasScriptNode {
    return {
        ...node,
        content: mergeDefined(node.content, patch),
    };
}

/** 判断是否为音频节点。 */
export function isAudioNode(node: CanvasNode): node is CanvasAudioNode {
    return node.kind === "audio";
}

export function isVideoNode(node: CanvasNode): node is CanvasVideoNode {
    return node.kind === "video";
}

export function isVideoCompositionNode(node: CanvasNode): node is CanvasVideoCompositionNode {
    return node.kind === "videoComposition";
}

export function isStoryboardNode(node: CanvasNode): node is CanvasStoryboardNode {
    return node.kind === "storyboard";
}

/** 判断是否为 3D 导演台节点。 */
export function isDirectorDeskNode(node: CanvasNode): node is CanvasDirectorDeskNode {
    return node.kind === "directorDesk";
}

/** 判断节点是否为背景板。 */
export function isBackgroundNode(node: CanvasNode): node is CanvasBackgroundNode {
    return node.kind === "background";
}

/** 判断节点是否为人物/物品/场景设定卡。 */
export function isAssetCardNode(node: CanvasNode): node is CanvasAssetCardNode {
    return node.kind === "assetCard";
}

export function updateCanvasNodeTitle<Node extends CanvasNode>(node: Node, title: string): Node {
    const normalizedTitle = title.trim();
    return normalizedTitle && normalizedTitle !== node.title ? { ...node, title: normalizedTitle } : node;
}

/** 更新背景板颜色。 */
export function updateCanvasBackgroundColor(node: CanvasBackgroundNode, backgroundColor: string): CanvasBackgroundNode {
    const normalizedColor = backgroundColor.trim();
    return normalizedColor && normalizedColor !== node.backgroundColor ? { ...node, backgroundColor: normalizedColor } : node;
}

/** 更新背景板成员标识，并自动去重。 */
export function updateCanvasBackgroundMembers(node: CanvasBackgroundNode, memberNodeIds: string[]): CanvasBackgroundNode {
    const normalized = Array.from(new Set(memberNodeIds.filter(Boolean))).filter((id) => id !== node.id);
    if (normalized.length === node.memberNodeIds.length && normalized.every((id, index) => id === node.memberNodeIds[index])) return node;
    return { ...node, memberNodeIds: normalized };
}

export function updateCanvasNodeFrame<Node extends CanvasNode>(node: Node, patch: Partial<CanvasNodeFrame>): Node {
    const frame = mergeDefined(node.frame, patch);
    return {
        ...node,
        frame: {
            ...frame,
            position: patch.position ? { ...patch.position } : node.frame.position,
        },
    };
}

export function updateCanvasNodeExecution<Node extends CanvasNode>(node: Node, patch: Partial<CanvasExecutionState>): Node {
    return {
        ...node,
        execution: mergeDefined(node.execution, patch),
    };
}

export function updateImageNodeContent(node: CanvasImageNode, patch: Partial<CanvasImageContent>): CanvasImageNode {
    return {
        ...node,
        content: mergeDefined(node.content, patch),
    };
}

export function updateTextNodeContent(node: CanvasTextNode, patch: Partial<CanvasTextNode["content"]>): CanvasTextNode {
    return {
        ...node,
        content: mergeDefined(node.content, patch),
    };
}

export function updateImageNodeGeneration(node: CanvasImageNode, patch: Partial<CanvasImageGenerationSettings>): CanvasImageNode {
    return {
        ...node,
        generation: mergeDefined(node.generation, patch),
    };
}

export function updateImageNodeGrouping(node: CanvasImageNode, patch: Partial<CanvasImageGrouping>): CanvasImageNode {
    return {
        ...node,
        grouping: mergeDefined(node.grouping, patch),
    };
}

export function updateVideoNodeContent(node: CanvasVideoNode, patch: Partial<CanvasVideoContent>): CanvasVideoNode {
    return {
        ...node,
        content: mergeDefined(node.content, patch),
    };
}

export function updateVideoNodeGeneration(node: CanvasVideoNode, patch: Partial<CanvasVideoGenerationSettings>): CanvasVideoNode {
    return {
        ...node,
        generation: mergeDefined(node.generation, patch),
    };
}

export function updateVideoCompositionNodeData(node: CanvasVideoCompositionNode, patch: Partial<CanvasVideoCompositionData>): CanvasVideoCompositionNode {
    return {
        ...node,
        composition: mergeDefined(node.composition, patch),
    };
}

export function updateStoryboardNodeContent(node: CanvasStoryboardNode, patch: Partial<CanvasStoryboardNode["content"]>): CanvasStoryboardNode {
    return {
        ...node,
        content: mergeDefined(node.content, patch),
    };
}

export function updateStoryboardNodeData(node: CanvasStoryboardNode, patch: Partial<CanvasStoryboardNode["storyboard"]>): CanvasStoryboardNode {
    return {
        ...node,
        storyboard: mergeDefined(node.storyboard, patch),
    };
}

/** 更新设定卡关联数据。 */
export function updateAssetCardNodeData(node: CanvasAssetCardNode, patch: Partial<CanvasAssetCardData>): CanvasAssetCardNode {
    return {
        ...node,
        assetCard: mergeDefined(node.assetCard, patch),
    };
}

/** 更新导演台工程数据，并增加工程修订号。 */
export function updateDirectorDeskData(node: CanvasDirectorDeskNode, director: CanvasDirectorDeskData): CanvasDirectorDeskNode {
    if (director === node.director) return node;
    const currentRevision = Number.isInteger(node.director.projectRevision) && node.director.projectRevision > 0 ? node.director.projectRevision : 0;
    const requestedRevision = Number.isInteger(director.projectRevision) && director.projectRevision > 0 ? director.projectRevision : 0;
    return {
        ...node,
        director: {
            ...director,
            projectRevision: Math.max(currentRevision + 1, requestedRevision),
        },
    };
}

export function applyCanvasNodeAttributes(node: CanvasNode, attributes?: CanvasNodeAttributes): CanvasNode {
    if (!attributes) return node;
    const phase = mapExecutionPhase(attributes.status, node.execution.phase);
    const executionPatch = {
        errorMessage: attributes.errorDetails,
        taskId: attributes.taskId,
        progress: attributes.progress,
        startedAt: attributes.startedAt,
        completedAt: attributes.completedAt,
    };
    const executed: CanvasNode =
        attributes.status === "success"
            ? {
                  ...node,
                  execution: {
                      phase: "succeeded",
                      ...((attributes.startedAt ?? node.execution.startedAt) ? { startedAt: attributes.startedAt ?? node.execution.startedAt } : {}),
                      ...(attributes.completedAt ? { completedAt: attributes.completedAt } : {}),
                  },
              }
            : attributes.status === "idle"
              ? { ...node, execution: { phase: "idle" as const } }
              : updateCanvasNodeExecution(node, { phase, ...executionPatch });
    const framed = updateCanvasNodeFrame(executed, {
        naturalWidth: attributes.naturalWidth,
        naturalHeight: attributes.naturalHeight,
        freeResize: attributes.freeResize,
    });

    if (isAudioNode(framed)) {
        return {
            ...framed,
            content: mergeDefined(framed.content, {
                source: attributes.content,
                storageKey: attributes.storageKey,
                mimeType: attributes.mimeType,
                bytes: attributes.bytes,
                durationMilliseconds: attributes.durationMs,
                objectStorage: attributes.objectStorage,
                waveformPeaks: attributes.waveformPeaks,
                trimStartMilliseconds: attributes.trimStartMs,
                trimEndMilliseconds: attributes.trimEndMs,
                prompt: attributes.prompt,
                model: attributes.model,
                speed: attributes.speed,
                pitch: attributes.pitch,
                volume: attributes.volume,
                language: attributes.language,
                seedAudio: attributes.seedAudio,
                trackType: attributes.trackType,
                trackDescription: attributes.trackDescription,
                subtitles: attributes.subtitles,
                sourceSubtitles: attributes.sourceSubtitles,
                derivedFrom: attributes.derivedFrom,
                appliedResultTaskId: attributes.appliedResultTaskId,
                references: attributes.references,
                referenceObjectStorages: attributes.referenceObjectStorages,
                videoReferences: attributes.videoReferences,
                videoReferenceObjectStorages: attributes.videoReferenceObjectStorages,
                audioReferences: attributes.audioReferences,
            }),
        };
    }
    if (isTextNode(framed)) {
        return updateTextNodeContent(framed, {
            text: attributes.content ?? framed.content.text,
            fontSize: attributes.fontSize ?? framed.content.fontSize,
            model: attributes.model,
        });
    }
    if (isImageNode(framed)) {
        const withContent = updateImageNodeContent(framed, {
            source: attributes.content ?? framed.content.source,
            storageKey: attributes.storageKey,
            mimeType: attributes.mimeType,
            bytes: attributes.bytes,
            objectStorage: attributes.objectStorage,
            directorDeskSource: attributes.directorDeskSource,
        });
        const withGeneration = updateImageNodeGeneration(withContent, {
            operation: attributes.generationType,
            prompt: attributes.prompt,
            model: attributes.model,
            size: attributes.size,
            quality: attributes.quality,
            resolution: attributes.imageResolution,
            count: attributes.count,
            references: attributes.references,
            referenceObjectStorages: attributes.referenceObjectStorages,
            generationStyleIds: attributes.generationStyleIds,
            generationStyleSnapshots: attributes.generationStyleSnapshots,
            settingGraph: attributes.settingGraph,
        });
        return updateImageNodeGrouping(withGeneration, {
            isRoot: attributes.isBatchRoot,
            rootId: attributes.batchRootId,
            childIds: attributes.batchChildIds,
            usesReferenceImages: attributes.batchUsesReferenceImages,
            primaryImageId: attributes.primaryImageId,
            expanded: attributes.imageBatchExpanded,
        });
    }
    if (isStoryboardNode(framed)) {
        const withContent = updateStoryboardNodeContent(framed, {
            instruction: attributes.content,
            model: attributes.model,
        });
        return updateStoryboardNodeData(withContent, {
            shots: attributes.storyboardShots,
            assets: attributes.storyboardAssets,
        });
    }
    if (isDirectorDeskNode(framed)) return framed;
    if (isVideoCompositionNode(framed)) {
        return updateVideoCompositionNodeData(framed, {
            inputVideoNodeIds: attributes.videoCompositionInputVideoNodeIds,
            resultVideoNodeId: attributes.videoCompositionResultVideoNodeId,
        });
    }
    if (isBackgroundNode(framed)) {
        const withColor = attributes.backgroundColor ? updateCanvasBackgroundColor(framed, attributes.backgroundColor) : framed;
        return attributes.memberNodeIds ? updateCanvasBackgroundMembers(withColor, attributes.memberNodeIds) : withColor;
    }
    if (isAssetCardNode(framed)) return framed;
    if (isScriptNode(framed)) return framed;
    const withContent = updateVideoNodeContent(framed, {
        source: attributes.content ?? framed.content.source,
        storageKey: attributes.storageKey,
        mimeType: attributes.mimeType,
        bytes: attributes.bytes,
        durationMilliseconds: attributes.durationMs,
        objectStorage: attributes.objectStorage,
        directorDeskSource: attributes.directorDeskSource,
        subtitles: attributes.subtitles,
        sourceSubtitles: attributes.sourceSubtitles,
        derivedFrom: attributes.derivedFrom,
    });
    return updateVideoNodeGeneration(withContent, {
        prompt: attributes.prompt,
        model: attributes.model,
        size: attributes.size,
        seconds: attributes.seconds,
        quality: attributes.vquality,
        videoGenerationMode: attributes.videoGenerationMode,
        watermark: attributes.watermark,
        count: attributes.count,
        references: attributes.references,
        referenceObjectStorages: attributes.referenceObjectStorages,
        audioReferences: attributes.audioReferences,
        videoReferences: attributes.videoReferences,
        videoReferenceObjectStorages: attributes.videoReferenceObjectStorages,
        ignoreUpstreamText: attributes.ignoreUpstreamText,
        generationStyleIds: attributes.generationStyleIds,
        generationStyleSnapshots: attributes.generationStyleSnapshots,
    });
}

function mergeDefined<Value extends object>(source: Value, patch: Partial<Value>): Value {
    const result = { ...source };
    Object.entries(patch).forEach(([key, value]) => {
        if (value !== undefined) (result as Record<string, unknown>)[key] = value;
    });
    return result;
}

function mapExecutionPhase(status: CanvasNodeAttributeStatus | undefined, fallback: CanvasExecutionState["phase"]): CanvasExecutionState["phase"] {
    if (status === "loading") return "running";
    if (status === "success") return "succeeded";
    if (status === "error") return "failed";
    if (status === "idle") return "idle";
    return fallback;
}
