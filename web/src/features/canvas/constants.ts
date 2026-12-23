
import { translateMessage as translate } from "@/features/locale/translate";
import { type CanvasAssetCardData, type CanvasAssetCardNode, type CanvasAudioNode, type CanvasBackgroundNode, type CanvasDirectorDeskAspectRatio, type CanvasDirectorDeskCamera, type CanvasDirectorDeskNode, type CanvasDirectorDeskObject, type CanvasDirectorDeskProject, type CanvasExecutionState, type CanvasImageNode, type CanvasNodeFrame, type CanvasNodeKind, type CanvasPoint, type CanvasScriptContent, type CanvasScriptNode, type CanvasStoryboardNode, type CanvasTextNode, type CanvasVideoCompositionNode, type CanvasVideoNode } from "./types.ts";

export interface CreateCanvasNodeInput {
    id: string;
    title?: string;
    position: CanvasPoint;
}

export interface CanvasNodeTemplate {
    title: string;
    width: number;
    height: number;
}

/** 视觉圆点直径。 */
export const CANVAS_CONNECTION_HANDLE_SIZE = 22;

/** 连接点热区直径：比圆点大一圈，便于点中；外缘贴节点边界，不遮挡节点内容。 */
export const CANVAS_CONNECTION_RAIL_SIZE = 56;

/** 热区中心相对节点边缘向外偏移的距离。 */
export const CANVAS_CONNECTION_HANDLE_OFFSET = CANVAS_CONNECTION_RAIL_SIZE / 2;

/** 鼠标在热区内移动时圆点的最大跟随距离（屏幕像素）。 */
export const CANVAS_CONNECTION_HANDLE_FOLLOW_RANGE = 30;

const IMAGE_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.image_37e4e4"); },
    width: 510,
    height: 360,
};

const TEXT_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.text_dd8186"); },
    width: 600,
    height: 600,
};

const SCRIPT_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.scriptNode"); },
    width: 760,
    height: 460,
};

const VIDEO_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.video"); },
    width: 630,
    height: 354,
};

const VIDEO_COMPOSITION_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.composeVideo"); },
    width: 440,
    height: 380,
};

const DIRECTOR_DESK_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.3DDirectorDesk"); },
    width: 520,
    height: 360,
};

const STORYBOARD_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.storyboardScript"); },
    width: 600,
    height: 600,
};

const BACKGROUND_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.background"); },
    width: 960,
    height: 640,
};

const ASSET_CARD_NODE_TEMPLATE: CanvasNodeTemplate = {
    get title() { return translate("canvas.assetCard"); },
    width: 360,
    height: 388,
};

const CANVAS_NODE_TEMPLATES: Record<CanvasNodeKind, CanvasNodeTemplate> = {
    audio: { get title() { return translate("canvas.audio"); }, width: 480, height: 200 },
    image: IMAGE_NODE_TEMPLATE,
    text: TEXT_NODE_TEMPLATE,
    script: SCRIPT_NODE_TEMPLATE,
    video: VIDEO_NODE_TEMPLATE,
    storyboard: STORYBOARD_NODE_TEMPLATE,
    videoComposition: VIDEO_COMPOSITION_NODE_TEMPLATE,
    directorDesk: DIRECTOR_DESK_NODE_TEMPLATE,
    background: BACKGROUND_NODE_TEMPLATE,
    assetCard: ASSET_CARD_NODE_TEMPLATE,
};

export const CANVAS_BACKGROUND_MIN_WIDTH = 320;
export const CANVAS_BACKGROUND_MIN_HEIGHT = 220;
export const CANVAS_BACKGROUND_PADDING = 32;
export const CANVAS_BACKGROUND_DEFAULT_COLOR = "var(--studio-surface-raised)";
export const CANVAS_BACKGROUND_LABEL_PADDING = 8;
export const CANVAS_BACKGROUND_LABEL_MIN_BOX_WIDTH = 48;
export const CANVAS_BACKGROUND_LABEL_MIN_BOX_HEIGHT = 24;
export const CANVAS_BACKGROUND_LABEL_MIN_FONT_SIZE = 12;
export const CANVAS_BACKGROUND_LABEL_MAX_FONT_SIZE = 72;
export const CANVAS_BACKGROUND_LABEL_FONT_STEP = 2;
export const CANVAS_BACKGROUND_LABEL_DEFAULT_FONT_SIZE = 16;
/** 文字描述默认使用主题文字色，切换主题时自动更新。 */
export const CANVAS_BACKGROUND_LABEL_DEFAULT_COLOR = "var(--studio-ink)";
/** 早期默认色，读取时改写成当前主题文字色。 */
export const CANVAS_BACKGROUND_LABEL_LEGACY_COLOR = "#1c1917";
export const CANVAS_BACKGROUND_LABEL_COLORS = ["var(--studio-ink)", "var(--studio-text)", "var(--studio-primary)", "var(--studio-info)", "var(--studio-success)", "var(--studio-warning)", "var(--studio-danger)"] as const;

/** 创建空音频节点。 */
export function createAudioNode(input: CreateCanvasNodeInput): CanvasAudioNode {
    return { id: input.id, kind: "audio", title: input.title?.trim() || translate("canvas.audio"), frame: createNodeFrame(CANVAS_NODE_TEMPLATES.audio, input.position), execution: createIdleExecution(), content: { source: "", waveformPeaks: [] } };
}

export function createImageNode(input: CreateCanvasNodeInput): CanvasImageNode {
    return {
        id: input.id,
        kind: "image",
        title: input.title?.trim() || IMAGE_NODE_TEMPLATE.title,
        frame: createNodeFrame(IMAGE_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        content: {
            source: "",
        },
        generation: {
            operation: "generation",
            prompt: "",
            model: "",
            size: "",
            quality: "",
            resolution: "",
            count: 1,
            references: [],
            referenceObjectStorages: [],
            generationStyleIds: [],
            generationStyleSnapshots: [],
        },
        grouping: {
            isRoot: false,
            childIds: [],
            usesReferenceImages: false,
            expanded: false,
        },
    };
}

export function createTextNode(input: CreateCanvasNodeInput & { text?: string }): CanvasTextNode {
    return {
        id: input.id,
        kind: "text",
        title: input.title?.trim() || TEXT_NODE_TEMPLATE.title,
        frame: createNodeFrame(TEXT_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        content: {
            text: input.text || "",
            fontSize: 20,
        },
    };
}

export function createStoryboardNode(input: CreateCanvasNodeInput): CanvasStoryboardNode {
    return {
        id: input.id,
        kind: "storyboard",
        title: input.title?.trim() || STORYBOARD_NODE_TEMPLATE.title,
        frame: createNodeFrame(STORYBOARD_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        content: {
            instruction: "",
            visualStyle: "",
            model: "",
        },
        storyboard: {
            shots: [],
            assets: [],
        },
    };
}

export function createVideoNode(input: CreateCanvasNodeInput): CanvasVideoNode {
    return {
        id: input.id,
        kind: "video",
        title: input.title?.trim() || VIDEO_NODE_TEMPLATE.title,
        frame: createNodeFrame(VIDEO_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        content: {
            source: "",
        },
        generation: {
            prompt: "",
            model: "",
            size: "",
            seconds: "",
            quality: "",
            videoGenerationMode: "text-to-video",
            watermark: "",
            count: 1,
            references: [],
            referenceObjectStorages: [],
            videoReferences: [],
            videoReferenceObjectStorages: [],
            generationStyleIds: [],
            generationStyleSnapshots: [],
        },
    };
}

export function createVideoCompositionNode(input: CreateCanvasNodeInput): CanvasVideoCompositionNode {
    return {
        id: input.id,
        kind: "videoComposition",
        title: input.title?.trim() || VIDEO_COMPOSITION_NODE_TEMPLATE.title,
        frame: createNodeFrame(VIDEO_COMPOSITION_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        composition: {
            inputVideoNodeIds: [],
        },
    };
}

/** 创建带默认机位和基础地面的导演台节点。 */
export function createDirectorDeskNode(input: CreateCanvasNodeInput): CanvasDirectorDeskNode {
    const camera: CanvasDirectorDeskCamera = {
        id: "camera-main",
        name: translate("canvas.mainCamera"),
        position: { x: 4, y: 3, z: 6 },
        target: { x: 0, y: 1, z: 0 },
        fieldOfView: 42,
        keyframes: [],
    };
    const objects: CanvasDirectorDeskObject[] = [
        {
            id: "ground-main",
            name: translate("canvas.ground"),
            kind: "ground",
            transform: {
                position: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0 },
                scale: { x: 6, y: 1, z: 6 },
            },
            visible: true,
            locked: true,
        },
        {
            id: "character-main",
            name: translate("canvas.characterA"),
            kind: "character",
            transform: {
                position: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0 },
                scale: { x: 1, y: 1, z: 1 },
            },
            visible: true,
            locked: false,
            track: { position: [], rotation: [], actionClips: [] },
        },
    ];
    const project: CanvasDirectorDeskProject = {
        schemaVersion: 1,
        objects,
        assets: [],
        cameras: [camera],
        selectedCameraId: camera.id,
        timeline: { durationMilliseconds: 5000, frameRate: 30 },
    };
    const aspectRatio: CanvasDirectorDeskAspectRatio = "16:9";
    return {
        id: input.id,
        kind: "directorDesk",
        title: input.title?.trim() || DIRECTOR_DESK_NODE_TEMPLATE.title,
        frame: createNodeFrame(DIRECTOR_DESK_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        director: {
            schemaVersion: 1,
            projectRevision: 1,
            project,
            exportSettings: { aspectRatio, width: 1280, height: 720, frameRate: 30 },
        },
    };
}

/** 创建背景板节点。 */
export function createBackgroundNode(input: CreateCanvasNodeInput & { backgroundColor?: string; memberNodeIds?: string[] }): CanvasBackgroundNode {
    return {
        id: input.id,
        kind: "background",
        title: input.title?.trim() || BACKGROUND_NODE_TEMPLATE.title,
        frame: createNodeFrame(BACKGROUND_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        backgroundColor: input.backgroundColor || CANVAS_BACKGROUND_DEFAULT_COLOR,
        memberNodeIds: [...(input.memberNodeIds || [])],
        labels: [],
    };
}

/** 创建关联我的资产的设定卡节点（人物设定卡 / 物品设定卡 / 场景设定卡）。 */
export function createAssetCardNode(input: CreateCanvasNodeInput & { assetCard?: CanvasAssetCardData }): CanvasAssetCardNode {
    return {
        id: input.id,
        kind: "assetCard",
        title: input.title?.trim() || ASSET_CARD_NODE_TEMPLATE.title,
        frame: createNodeFrame(ASSET_CARD_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        assetCard: input.assetCard
            ? {
                  ...input.assetCard,
                  tags: [...(input.assetCard.tags || [])],
                  ...(input.assetCard.referenceSelection ? { referenceSelection: { ...input.assetCard.referenceSelection } } : {}),
              }
            : {
                  assetId: "",
                  library: "character",
                  tags: [],
              },
    };
}

/** 创建剧本节点。 */
export function createScriptNode(input: CreateCanvasNodeInput & { content?: Partial<CanvasScriptContent> }): CanvasScriptNode {
    const today = new Date();
    const fallbackDate = `${today.getFullYear()}/${String(today.getMonth() + 1).padStart(2, "0")}/${String(today.getDate()).padStart(2, "0")}`;
    const markdown = input.content?.markdown ?? "";
    const sections = input.content?.sections?.length
        ? input.content.sections
        : [{ id: "sec-episodes", key: "episodes", title: translate("canvas.scriptEpisodes"), content: markdown }];
    return {
        id: input.id,
        kind: "script",
        title: input.title?.trim() || SCRIPT_NODE_TEMPLATE.title,
        frame: createNodeFrame(SCRIPT_NODE_TEMPLATE, input.position),
        execution: createIdleExecution(),
        content: {
            createdDate: input.content?.createdDate || fallbackDate,
            fileName: input.content?.fileName,
            sourceFormat: input.content?.sourceFormat,
            markdown,
            sections,
            episodes: input.content?.episodes,
            assets: input.content?.assets,
            activeSectionId: input.content?.activeSectionId || sections[0]?.id,
        },
    };
}

export function getCanvasNodeTemplate(kind: CanvasNodeKind): CanvasNodeTemplate {
    return CANVAS_NODE_TEMPLATES[kind];
}

function createIdleExecution(): CanvasExecutionState {
    return { phase: "idle" };
}

function createNodeFrame(template: CanvasNodeTemplate, position: CanvasPoint): CanvasNodeFrame {
    return {
        position: { ...position },
        width: template.width,
        height: template.height,
    };
}
