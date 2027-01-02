import type { ObjectStorageFile } from "@/shared/types/object-storage";
import type { CanvasBackgroundMode } from "@/shared/lib/canvas-theme";
import type { GenerationStyleSnapshot } from "@/services/api/server-content";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import type { AssetLibrary, CharacterProfile, CharacterStageKey, ItemProfile, SceneProfile, SceneStageKey } from "@/features/assets/stores/use-asset-store";

export interface CanvasViewTransform {
    x: number;
    y: number;
    k: number;
}

export type CanvasGenerationMode = "text" | "image" | "video" | "audio";

export type CanvasSettingGraphSkillSnapshot = {
    id: number;
    name: string;
    targetType: "canvasSettingGraph";
    systemPrompt: string;
    /** 技能默认生成比例；历史节点缺失时按16:9处理。 */
    aspectRatio?: string;
};

export type CanvasImageGenerationType = "generation" | "edit";

export interface CanvasConnection {
    id: string;
    source: CanvasConnectionEndpoint;
    target: CanvasConnectionEndpoint;
}

export interface CanvasAssistantReference {
    id: string;
    type: CanvasNodeKind;
    title: string;
    dataUrl?: string;
    storageKey?: string;
    objectStorage?: ObjectStorageFile;
    text?: string;
}

export interface CanvasAssistantImage {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
    objectStorage?: ObjectStorageFile;
}

export type CanvasAssistantChoice = {
    label: string;
    value: string;
    multiple?: boolean;
    action?: string;
};

export type CanvasAssistantAction = {
    type: string;
    options?: CanvasAssistantChoice[];
};

export type CanvasAssistantTraceThinking = {
    id: string;
    text: string;
    durationMs: number;
};

export type CanvasAssistantTraceStep = {
    callId: string;
    name: string;
    label: string;
    status: "running" | "done" | "error";
};

export type CanvasAssistantMessageTrace = {
    thinkings: CanvasAssistantTraceThinking[];
    steps: CanvasAssistantTraceStep[];
};

export type CanvasAgentBatchItemStatus = "pending" | "running" | "done" | "failed" | "canceled";

export type CanvasAgentBatchItem = {
    index: number;
    taskId?: string;
    callId?: string;
    nodeId?: string;
    label: string;
    status: CanvasAgentBatchItemStatus;
    progress?: number;
    /** 该生成子任务实际消耗积分（文本格式，避免浮点误差）。 */
    chargedCredits?: string;
};

export type CanvasAgentBatchState = {
    batchId: string;
    title: string;
    status: "running" | "completed" | "failed" | "canceled";
    /** 计划开始时间戳，用于收起后展示用时。 */
    startedAt?: number;
    /** 计划终态时间戳。 */
    finishedAt?: number;
    items: CanvasAgentBatchItem[];
};

export type CanvasAgentQueuedPrompt = {
    id: string;
    text: string;
    agentText: string;
    references: CanvasAssistantReference[];
    generationStyleIds: number[];
    generationStyles: Array<{ id: number; name: string; generationType: "image" | "video" }>;
    skillId?: string;
    skillIds?: string[];
};

export type CanvasAgentPendingApproval = {
    callId: string;
    sessionId: string;
    requestId: string;
    name: string;
    summary: string;
    arguments: Record<string, unknown>;
};

export interface CanvasAssistantMessage {
    /** 系统计划执行状态，避免依赖已翻译的显示文案判断终态。 */
    executionStatus?: string;
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    meta?: string;
    detail?: unknown;
    references?: CanvasAssistantReference[];
    generationStyles?: Array<{ id: number; name: string; generationType: "image" | "video" }>;
    /** 当前回复触发的用户动作，例如打开模型设置或确认。 */
    action?: CanvasAssistantAction;
    /** 本轮助手消息关联的思考与工具执行轨迹。 */
    trace?: CanvasAssistantMessageTrace;
    /** 本轮长程执行产生的交错时间线事件（思考、工具批、文档卡片、提问卡片等）。 */
    timeline?: import("../../services/api/canvas-agent").AgentTimelineItem[];
    /** 本轮任务的执行计划，随消息一起持久化，刷新后仍能回看。 */
    plan?: CanvasAgentBatchState;
    /** 本轮实际消耗的 Token 与积分统计。 */
    tokenUsage?: TokenUsageSummary | null;
}

export interface CanvasAssistantSession {
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    createdAt: string;
    updatedAt: string;
    skillId?: string;
    skillIds?: string[];
    skillName?: string;
}

export interface ConnectionHandle {
    nodeId: string;
    handleType: "source" | "target";
}

export interface SelectionBox {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
}

type NodeContextMenuState = {
    type: "node";
    x: number;
    y: number;
    nodeId: string;
    nodeKind: CanvasNodeKind;
    canUpscale?: boolean;
};

type ConnectionContextMenuState = {
    type: "connection";
    x: number;
    y: number;
    connectionId: string;
};

type CanvasContextMenuState = {
    type: "canvas";
    x: number;
    y: number;
    position: CanvasPoint;
};

type SelectionContextMenuState = {
    type: "selection";
    x: number;
    y: number;
    nodeIds: string[];
    /** 仅空白处打开的选区菜单携带上传锚点。 */
    position?: CanvasPoint;
};

export type ContextMenuState = NodeContextMenuState | ConnectionContextMenuState | CanvasContextMenuState | SelectionContextMenuState;

export interface CanvasPoint {
    x: number;
    y: number;
}

export interface CanvasViewport {
    offsetX: number;
    offsetY: number;
    zoom: number;
}

export type CanvasNodeKind = "image" | "text" | "script" | "video" | "audio" | "storyboard" | "videoComposition" | "directorDesk" | "background" | "assetCard";

export type CanvasExecutionPhase = "idle" | "running" | "succeeded" | "failed";

export interface CanvasExecutionState {
    phase: CanvasExecutionPhase;
    taskId?: string;
    progress?: number;
    errorMessage?: string;
    startedAt?: string;
    completedAt?: string;
}

export interface CanvasNodeFrame {
    position: CanvasPoint;
    width: number;
    height: number;
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
}

export interface CanvasImageContent {
    source: string;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    objectStorage?: ObjectStorageFile;
    directorDeskSource?: CanvasDirectorDeskExportSource;
}

export interface CanvasImageGenerationSettings {
    operation: "generation" | "edit";
    prompt: string;
    model: string;
    size: string;
    quality: string;
    resolution: string;
    count: number;
    references: string[];
    referenceObjectStorages: ObjectStorageFile[];
    generationStyleIds: number[];
    generationStyleSnapshots: GenerationStyleSnapshot[];
    settingGraph?: CanvasSettingGraphSkillSnapshot;
}

export interface CanvasImageGrouping {
    isRoot: boolean;
    rootId?: string;
    childIds: string[];
    usesReferenceImages: boolean;
    primaryImageId?: string;
    expanded: boolean;
}

/** 字幕文件元数据，持久化在音频节点或伴生视频节点上。 */
export interface CanvasSubtitleFile {
    format: string;
    url: string;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    objectStorage?: ObjectStorageFile;
    sourceUrl?: string;
}

/** Seed Audio 1.5 有序混合音频/音色槽位。 */
export type CanvasSeedAudioSlot = import("@/features/generation/lib/evolink-seed-audio").SeedAudioSlot;

/** Seed Audio 1.5 音频节点生成参数。 */
export type CanvasSeedAudioSettings = import("@/features/generation/lib/evolink-seed-audio").SeedAudioSettings;

/** 自动派生节点（分轨第 2~N 轨或伴生视频）的来源追溯信息。 */
export interface CanvasAudioDerivedMeta {
    sourceNodeId: string;
    taskId: string;
    trackIndex?: number;
    trackType?: string;
    kind: "track" | "video";
}

/** 音频节点保存真实波形采样，播放状态只保留在组件中。 */
export type CanvasAudioNode = CanvasNodeBase<"audio"> & {
    content: CanvasVideoContent & {
        waveformPeaks: number[];
        /** 语音合成提示词，由节点下方的生成面板写入。 */
        prompt?: string;
        /** 语音合成模型，未设置时使用默认音频模型。 */
        model?: string;
        /** 语音合成语速，范围 0.5 到 2，未设置时按 1 倍速。 */
        speed?: number;
        /** 语音合成音高，范围 -12 到 12，未设置时不改变音高。 */
        pitch?: number;
        /** 语音合成音量，范围 0.1 到 10，未设置时按 1。 */
        volume?: number;
        /** 语音合成语言，取 MiniMax language_boost，未设置时自动判断。 */
        language?: string;
        /** 裁剪片段在原音频中的起始位置，未设置时从0开始。 */
        trimStartMilliseconds?: number;
        /** 裁剪片段在原音频中的结束位置，未设置时使用原始时长。 */
        trimEndMilliseconds?: number;
        /** Evolink Seed Audio 1.5 专属结构化生成设置。 */
        seedAudio?: CanvasSeedAudioSettings;
        /** 分轨音轨类型（如 vocal/bgm/sfx）。 */
        trackType?: string;
        /** 分轨音轨描述。 */
        trackDescription?: string;
        /** 已应用到本节点（及衍生节点）的最近一次任务 ID，用于三层幂等去重。 */
        appliedResultTaskId?: string;
        /** 音频节点持久化的参考图片地址（Seed Audio 1.5 图生音）。 */
        references?: string[];
        /** 音频节点持久化的参考图片对象存储信息。 */
        referenceObjectStorages?: ObjectStorageFile[];
        /** 音频节点持久化的参考视频地址（Seed Audio 1.5 视频配音/译配）。 */
        videoReferences?: string[];
        /** 音频节点持久化的参考视频对象存储信息。 */
        videoReferenceObjectStorages?: ObjectStorageFile[];
        /** 音频节点持久化的参考音频列表（Seed Audio 1.5 音色参考/音轨分离）。 */
        audioReferences?: import("@/features/generation/types/media").ReferenceAudio[];
    };
}

export interface CanvasVideoContent {
    source: string;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMilliseconds?: number;
    objectStorage?: ObjectStorageFile;
    directorDeskSource?: CanvasDirectorDeskExportSource;
    /** 目标语言字幕文件列表（SRT/JSONL）。 */
    subtitles?: CanvasSubtitleFile[];
    /** 原语言字幕文件列表（视频译配双语字幕）。 */
    sourceSubtitles?: CanvasSubtitleFile[];
    /** 若由音频任务自动派生（如分轨或伴生视频），记录来源追溯。 */
    derivedFrom?: CanvasAudioDerivedMeta;
}

/** 导演台导出结果的可追溯来源信息。 */
export interface CanvasDirectorDeskExportSource {
    sourceCanvasDocumentId: string;
    sourceDirectorNodeId: string;
    sourceProjectRevision: number;
    sourceCameraId: string;
    sourceDurationMilliseconds?: number;
    sourceFrameRate?: number;
    sourceTimeMilliseconds?: number;
    sourceTaskId?: string;
}

export interface CanvasVideoGenerationSettings {
    prompt: string;
    model: string;
    size: string;
    seconds: string;
    quality: string;
    /** 视频生成模式；历史画布数据缺失时按文生视频处理。 */
    videoGenerationMode?: VideoGenerationMode;
    watermark: string;
    count: number;
    /** 新版持久化的参考图片地址；历史数据可能缺失。 */
    references: string[];
    referenceObjectStorages: ObjectStorageFile[];
    /** 新版持久化的参考视频地址；历史数据可能缺失。 */
    audioReferences?: import("@/features/generation/types/media").ReferenceAudio[];
    videoReferences?: string[];
    /** 新版持久化的参考视频对象存储信息；历史数据可能缺失。 */
    videoReferenceObjectStorages?: ObjectStorageFile[];
    /** 忽略上游纯文本/剧本节点的提示词拼接（仍正常收集上游图片/视频/音频参考）。 */
    ignoreUpstreamText?: boolean;
    generationStyleIds: number[];
    generationStyleSnapshots: GenerationStyleSnapshot[];
}

type CanvasNodeBase<Kind extends CanvasNodeKind> = {
    id: string;
    kind: Kind;
    title: string;
    frame: CanvasNodeFrame;
    execution: CanvasExecutionState;
}

export type CanvasImageNode = CanvasNodeBase<"image"> & {
    content: CanvasImageContent;
    generation: CanvasImageGenerationSettings;
    grouping: CanvasImageGrouping;
}

export type CanvasTextNode = CanvasNodeBase<"text"> & {
    content: {
        text: string;
        fontSize: number;
        /** 文本生成模型，未设置时使用默认文本模型。 */
        model?: string;
    };
}

export type CanvasStoryboardShotSize = "大特写" | "特写" | "近景" | "头肩景" | "中景" | "中远景" | "全景" | "远景" | "大远景" | "大全景" | "多景别";

export type CanvasStoryboardAssetKind = "character" | "scene" | "prop";

export interface CanvasStoryboardAssetImage {
    source: string;
    storageKey?: string;
    mimeType?: string;
    objectStorage?: ObjectStorageFile;
}

export type CanvasStoryboardAssetGenerationPhase = "idle" | "running" | "succeeded" | "failed";

export type CanvasStoryboardAssetGenerationItemStatus = "pending" | "running" | "succeeded" | "failed";

export interface CanvasStoryboardAssetGenerationSettings {
    model: string;
    quality: string;
    imageResolution: string;
    size: string;
}

export interface CanvasStoryboardAssetGenerationState {
    phase: CanvasStoryboardAssetGenerationPhase;
    selectedAssetIds: string[];
    taskIds: Record<string, string>;
    statuses: Record<string, CanvasStoryboardAssetGenerationItemStatus>;
    errors: Record<string, string>;
    settings: CanvasStoryboardAssetGenerationSettings;
    progress: number;
    errorMessage?: string;
    startedAt?: string;
    completedAt?: string;
}

export interface CanvasStoryboardAsset {
    id: string;
    kind: CanvasStoryboardAssetKind;
    name: string;
    description: string;
    image?: CanvasStoryboardAssetImage;
}

export interface CanvasStoryboardShot {
    id: string;
    shotNumber: number;
    durationSeconds: number;
    visualDescription: string;
    shotSize: CanvasStoryboardShotSize;
    lightingAtmosphere: string;
    dialogueVoiceover: string;
    soundEffect: string;
    cameraMovement: string;
    finalPrompt: string;
    assetIds: string[];
}

export type CanvasStoryboardNode = CanvasNodeBase<"storyboard"> & {
    content: {
        instruction: string;
        visualStyle: string;
        model: string;
    };
    storyboard: {
        shots: CanvasStoryboardShot[];
        assets: CanvasStoryboardAsset[];
        assetGeneration?: CanvasStoryboardAssetGenerationState;
    };
}

export type CanvasVideoNode = CanvasNodeBase<"video"> & {
    content: CanvasVideoContent;
    generation: CanvasVideoGenerationSettings;
}

/** 视频合成节点的持久化数据。 */
export interface CanvasVideoCompositionData {
    /** 按最终合成顺序排列的直接输入视频节点ID。 */
    inputVideoNodeIds: string[];
    /** 最近一次合成创建的结果视频节点ID。 */
    resultVideoNodeId?: string;
}

/** 画布视频合成节点。 */
export type CanvasVideoCompositionNode = CanvasNodeBase<"videoComposition"> & {
    /** 视频合成业务数据。 */
    composition: CanvasVideoCompositionData;
}

/** 导演台支持的输出画幅。 */
export type CanvasDirectorDeskAspectRatio = "16:9" | "9:16" | "1:1";

/** 导演台三维向量，位置和缩放使用米制单位。 */
export interface CanvasDirectorDeskVector3 {
    x: number;
    y: number;
    z: number;
}

/** 导演台对象的基础变换。旋转单位为弧度。 */
export interface CanvasDirectorDeskTransform {
    position: CanvasDirectorDeskVector3;
    rotation: CanvasDirectorDeskVector3;
    scale: CanvasDirectorDeskVector3;
}

/** 导演台内置确定性动作预设。 */
export type CanvasDirectorDeskActionPreset = "idle" | "tPose" | "walk" | "run" | "sit" | "crouch" | "kneelSingle" | "kneelDouble" | "handsOnHips" | "lean" | "bow" | "think" | "fight" | "kick" | "throw" | "push" | "wave" | "reach" | "crossArms" | "phone";

/** 导演台人物动作片段，按绝对时间求值。 */
export interface CanvasDirectorDeskActionClip {
    id: string;
    preset: CanvasDirectorDeskActionPreset;
    startTimeMilliseconds: number;
    endTimeMilliseconds: number;
    /** 动作播放倍率，不改变路径的移动速度。 */
    speed?: number;
}

/** 人体可编辑关节，统一使用解剖学名称映射实际模型骨骼。 */
export type CanvasDirectorDeskJoint = "body" | "spine" | "neck" | "head" | "leftShoulder" | "rightShoulder" | "leftElbow" | "rightElbow" | "leftWrist" | "rightWrist" | "leftHip" | "rightHip" | "leftKnee" | "rightKnee" | "leftAnkle" | "rightAnkle";

/** 人偶姿势。工程中保存微调偏移，求值结果保存最终旋转，单位为弧度。 */
export interface CanvasDirectorDeskPose {
    joints: Record<CanvasDirectorDeskJoint, CanvasDirectorDeskVector3>;
    /** 身体重心相对对象原点的位移，单位为米。 */
    rootOffset: CanvasDirectorDeskVector3;
}

/** 绘制工具类型。 */
export type CanvasDirectorDeskPathKind = "circle" | "line" | "rectangle" | "pencil" | "pen";

/** 路径锚点及其绝对坐标贝塞尔切线手柄。 */
export interface CanvasDirectorDeskPathAnchor {
    position: CanvasDirectorDeskVector3;
    incoming?: CanvasDirectorDeskVector3;
    outgoing?: CanvasDirectorDeskVector3;
}

/** 对象与摄像机共用的运动路径片段，同一轨道的片段时间不得重叠。 */
export interface CanvasDirectorDeskMotionPath {
    id: string;
    kind: CanvasDirectorDeskPathKind;
    anchors: CanvasDirectorDeskPathAnchor[];
    closed: boolean;
    startTimeMilliseconds: number;
    endTimeMilliseconds: number;
    followDirection: boolean;
}

/** 导演台可恢复的基础场景对象与骨骼角色。 */
export type CanvasDirectorDeskObjectKind = "ground" | "cube" | "sphere" | "character" | "glb" | "scene";

/** 内置布景。几何在运行时生成，不写入模型文件。 */
export type CanvasDirectorDeskScenePreset = "street" | "home" | "courtyard" | "hospital" | "school" | "concert" | "office";

/** 角色体型预设。场景仍使用同一套人体，比例写在对象缩放上。 */
export type CanvasDirectorDeskCharacterPreset = "standardMale" | "standardFemale" | "muscular" | "slender" | "youth" | "child" | "broad" | "chibi";

/** 导演台可恢复的外部资产类型。资产只保存稳定存储引用，不保存 Blob 或 Three.js 实例。 */
export type CanvasDirectorDeskAssetKind = "glb" | "image";

/** 导演台外部资产清单项。 */
export interface CanvasDirectorDeskAsset {
    id: string;
    name: string;
    kind: CanvasDirectorDeskAssetKind;
    storageKey: string;
    mimeType: string;
    bytes: number;
    objectStorage?: ObjectStorageFile;
}

/** 导演台背景图片引用。 */
export interface CanvasDirectorDeskBackground {
    assetId: string;
}

/** 导演台时间轨道关键帧。 */
export interface CanvasDirectorDeskKeyframe<Value> {
    id: string;
    timeMilliseconds: number;
    value: Value;
}

/** 导演台对象的运动轨道。 */
export interface CanvasDirectorDeskObjectTrack {
    position: CanvasDirectorDeskKeyframe<CanvasDirectorDeskVector3>[];
    rotation: CanvasDirectorDeskKeyframe<CanvasDirectorDeskVector3>[];
    actionClips?: CanvasDirectorDeskActionClip[];
    pose?: CanvasDirectorDeskKeyframe<CanvasDirectorDeskPose>[];
    motionPaths?: CanvasDirectorDeskMotionPath[];
}

/** 导演台场景对象。Three.js 运行时实例不写入该结构。 */
export interface CanvasDirectorDeskObject {
    id: string;
    name: string;
    kind: CanvasDirectorDeskObjectKind;
    transform: CanvasDirectorDeskTransform;
    visible: boolean;
    locked: boolean;
    assetId?: string;
    /** 添加角色时选择的体型。未设置时保持模型原始比例。 */
    characterPreset?: CanvasDirectorDeskCharacterPreset;
    /** 添加场景时选择的布景。仅 kind 为 scene 时使用。 */
    scenePreset?: CanvasDirectorDeskScenePreset;
    pose?: CanvasDirectorDeskPose;
    track?: CanvasDirectorDeskObjectTrack;
}

/** 导演台机位。位置、目标点和视场角均可按绝对时间求值。 */
export interface CanvasDirectorDeskCamera {
    id: string;
    name: string;
    position: CanvasDirectorDeskVector3;
    target: CanvasDirectorDeskVector3;
    fieldOfView: number;
    keyframes: Array<CanvasDirectorDeskKeyframe<Pick<CanvasDirectorDeskCamera, "position" | "target" | "fieldOfView">>>;
    motionPaths?: CanvasDirectorDeskMotionPath[];
    /** 持续对准对象的场景标识；未设置时使用原有目标点。 */
    targetObjectId?: string;
    /** 对准位置相对对象原点的世界坐标偏移。 */
    targetOffset?: CanvasDirectorDeskVector3;
}

/** 导演台工程时间轴。 */
export interface CanvasDirectorDeskTimeline {
    durationMilliseconds: number;
    frameRate: 30;
}

/** 导演台导出设置。 */
export interface CanvasDirectorDeskExportSettings {
    aspectRatio: CanvasDirectorDeskAspectRatio;
    width: number;
    height: number;
    frameRate: 30;
}

/** 导演台场景工程，保存为画布节点 JSON。 */
export interface CanvasDirectorDeskProject {
    schemaVersion: 1;
    objects: CanvasDirectorDeskObject[];
    assets: CanvasDirectorDeskAsset[];
    background?: CanvasDirectorDeskBackground;
    cameras: CanvasDirectorDeskCamera[];
    selectedCameraId: string;
    timeline: CanvasDirectorDeskTimeline;
}

/** 导演台节点的持久化数据。 */
export interface CanvasDirectorDeskData {
    schemaVersion: 1;
    projectRevision: number;
    project: CanvasDirectorDeskProject;
    cover?: {
        source: string;
        storageKey?: string;
        mimeType?: string;
        bytes?: number;
        objectStorage?: ObjectStorageFile;
    };
    exportSettings: CanvasDirectorDeskExportSettings;
}

/** 画布 3D 导演台节点。 */
export type CanvasDirectorDeskNode = CanvasNodeBase<"directorDesk"> & {
    director: CanvasDirectorDeskData;
}

/** 背景板上的文字描述，坐标相对背景板左上角，并始终限制在板内。 */
export interface CanvasBackgroundLabel {
    id: string;
    text: string;
    x: number;
    y: number;
    color: string;
    fontSize: number;
}

/** 当前选中的背景板文字描述。 */
export type CanvasBackgroundLabelSelection = {
    boardId: string;
    labelId: string;
    editing: boolean;
}

/** 画布背景板节点，使用绝对坐标包裹一组普通内容节点。 */
export type CanvasBackgroundNode = CanvasNodeBase<"background"> & {
    /** 背景板填充颜色，使用主题预设颜色标识。 */
    backgroundColor: string;
    /** 背景板直接包含的普通节点标识。 */
    memberNodeIds: string[];
    /** 绘制在背景板内部的文字描述。 */
    labels: CanvasBackgroundLabel[];
}

/** 设定卡连线输出到下游生成节点时的子素材开关（未设置时均按默认开启）。 */
export interface CanvasAssetCardReferenceSelection {
    /** 是否输出正面图、物品主图或封面参考图（默认 true）。 */
    portrait?: boolean;
    /** 是否输出人物四视图（默认 true；图生视频及首尾帧模式会自动跳过）。 */
    fourViewSheet?: boolean;
    /** 是否输出物品三视图（默认 true；图生视频及首尾帧模式会自动跳过）。 */
    threeViewSheet?: boolean;
    /** 是否输出场景全景主图（默认 true）。 */
    panorama?: boolean;
    /** 是否输出场景正视角（默认 true；图生视频及首尾帧模式仅保留主参考图）。 */
    frontView?: boolean;
    /** 是否输出场景侧视角（默认 true；图生视频及首尾帧模式仅保留主参考图）。 */
    sideView?: boolean;
    /** 是否输出场景俯视角（默认 true；图生视频及首尾帧模式仅保留主参考图）。 */
    topView?: boolean;
    /** 是否输出结构化文字设定（默认 true）。 */
    text?: boolean;
    /** 是否输出角色音色（默认 true；仅对支持音频输入的视频参考模式生效）。 */
    voice?: boolean;
}

/** 关联「我的资产」设定分组的画布设定卡持久化数据。 */
export interface CanvasAssetCardData {
    /** 关联的我的资产记录 ID。 */
    assetId: string;
    /** 设定分组类型：character 人物设定卡、item 物品设定卡、scene 场景设定卡。 */
    library: AssetLibrary;
    /** 设定说明或摘要快照。 */
    note?: string;
    /** 标签快照。 */
    tags: string[];
    /** 封面图（人物正面图、物品主图、场景全景主图）快照。 */
    cover?: CanvasImageContent;
    /** 人物设定的多阶段档案快照（正面图、四视图、身高体重等）。 */
    characterProfile?: CharacterProfile;
    /** 物品设定快照（主图、三视图、类别、材质、尺寸比例与说明）。 */
    itemProfile?: ItemProfile;
    /** 场景设定快照（昼夜分套、全景/正/侧/俯视角与空间光线天气说明）。 */
    sceneProfile?: SceneProfile;
    /** 人物设定卡当前选用的年龄阶段（default / youth / middle / elder）。 */
    selectedStage?: CharacterStageKey;
    /** 场景设定卡当前选用的昼夜状态（default / day / night）。 */
    selectedSceneStage?: SceneStageKey;
    /** 连线输出开关，控制各个参考图、文字设定与音色是否参与下游生成。 */
    referenceSelection?: CanvasAssetCardReferenceSelection;
}

/** 剧本节点一级章节。 */
export interface CanvasScriptSection {
    id: string;
    key: string;
    title: string;
    content: string;
}

/** 剧本场次元数据。 */
export interface CanvasScriptSceneMeta {
    sceneCode: string;
    title: string;
    location: string;
    timeOfDay: string;
    interiorExterior: string;
    characters: string[];
    content: string;
}

/** 剧本分集元数据。 */
export interface CanvasScriptEpisodeMeta {
    episodeNumber: number;
    title: string;
    summary: string;
    scenes: CanvasScriptSceneMeta[];
    rawContent: string;
}

/** 剧本资产元数据。 */
export interface CanvasScriptAssetMeta {
    kind: "character" | "scene" | "prop";
    name: string;
    description: string;
}

/** 剧本节点内容数据。 */
export interface CanvasScriptContent {
    /** 创建或上传日期（yyyy/MM/dd）。 */
    createdDate: string;
    /** 原始文件名。 */
    fileName?: string;
    /** 原始文件格式（doc / docx / txt / md）。 */
    sourceFormat?: string;
    /** 完整 Markdown 原文。 */
    markdown: string;
    /** 分章节目录与正文。 */
    sections: CanvasScriptSection[];
    /** 解析出的分集与场次元数据。 */
    episodes?: CanvasScriptEpisodeMeta[];
    /** 解析出的角色/场景/道具清单。 */
    assets?: CanvasScriptAssetMeta[];
    /** 卡片内当前高亮展示的章节 ID。 */
    activeSectionId?: string;
}

/** 画布中的独立剧本节点。 */
export type CanvasScriptNode = CanvasNodeBase<"script"> & {
    content: CanvasScriptContent;
};

/** 画布中的人物/物品/场景设定卡节点。 */
export type CanvasAssetCardNode = CanvasNodeBase<"assetCard"> & {
    /** 设定卡关联数据与快照。 */
    assetCard: CanvasAssetCardData;
}

export type CanvasNode = CanvasAudioNode | CanvasImageNode | CanvasTextNode | CanvasScriptNode | CanvasVideoNode | CanvasStoryboardNode | CanvasVideoCompositionNode | CanvasDirectorDeskNode | CanvasBackgroundNode | CanvasAssetCardNode;

export interface CanvasConnectionEndpoint {
    nodeId: string;
    portId?: string | null;
}

export interface CanvasScene {
    nodes: CanvasNode[];
    connections: CanvasConnection[];
    viewport: CanvasViewport;
}

export interface CanvasDocumentIdentity {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    /** 服务端乐观锁修订版本号，新建本地文档未落库时为空。 */
    revision?: number;
}

export interface CanvasConversation {
    sessions: CanvasAssistantSession[];
    activeSessionId: string | null;
}

export interface CanvasDefaultModels {
    textModel?: string;
    imageModel?: string;
    videoModel?: string;
}

export interface CanvasPreferences {
    background: CanvasBackgroundMode;
    showImageInformation: boolean;
    /** 当前画布的默认文本、图片、视频生成模型，留空时回退全局默认配置。 */
    defaultModels?: CanvasDefaultModels;
}

export interface CanvasDocument {
    /** 从公开分享独立复制的个人媒体，用于重新打开文档时刷新临时授权。 */
    sharedMedia?: Array<{ assetId: string; storageKey: string; url: string }>;
    identity: CanvasDocumentIdentity;
    scene: CanvasScene;
    conversation: CanvasConversation;
    preferences: CanvasPreferences;
}
