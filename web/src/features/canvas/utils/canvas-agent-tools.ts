
import { translateMessage as translate } from "@/features/locale/translate";
import { nanoid } from "nanoid";

import { getCanvasNodeTemplate } from "../constants";
import { generationNodeSize } from "../domain/canvas-page-node";
import type { CanvasGenerationMode, CanvasPoint } from "../types";
import { IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { CanvasAgentOp } from "./canvas-agent-ops";

export type CanvasAgentToolResult = {
    ok: boolean;
    message: string;
    data?: Record<string, unknown>;
};

export type CanvasAgentToolExecution = {
    ops: CanvasAgentOp[];
    result: CanvasAgentToolResult;
};

type CreateId = () => string;

const RECOVERABLE_GENERATION_TOOLS = new Set(["canvas_generate_text", "canvas_generate_image", "canvas_generate_video", "canvas_create_generation_flow", "canvas_run_generation"]);

/** 将 Agent 工具参数解析为画布操作和真实的执行结果语义。 */
export function resolveCanvasAgentTool(name: string, args: Record<string, unknown> | undefined, createId: CreateId = nanoid): CanvasAgentToolExecution | null {
    if (!args) return null;
    const recoveryNodeIds = readStringArray(args.recoveryNodeIds);
    if (recoveryNodeIds.length && RECOVERABLE_GENERATION_TOOLS.has(name)) {
        return createRecoveryGenerationExecution(name, args, recoveryNodeIds);
    }

    switch (name) {
        case "canvas_generate_text":
            return createGenerationExecution("text", args, true, createId);
        case "canvas_generate_image":
            return createGenerationExecution("image", args, true, createId);
        case "canvas_generate_video":
            return createGenerationExecution("video", args, true, createId);
        case "canvas_create_generation_flow": {
            const mode = readOptionalGenerationMode(args.mode);
            return mode && mode !== "audio" ? createGenerationExecution(mode, args, args.autoRun === true, createId) : null;
        }
        case "canvas_run_generation":
            return createRunGenerationExecution(args);
        case "canvas_create_node": {
            const nodeType = readOptionalCanvasNodeType(args.nodeType);
            if (!nodeType) return failureExecution(translate("canvas.nodesSupportTextImageVideoOrAudioCreateStoryboards"));
            return successExecution(name, [
                {
                    type: "add_node",
                    nodeType,
                    title: args.title as string,
                    x: args.x as number,
                    y: args.y as number,
                    width: args.width as number,
                    height: args.height as number,
                    attributes: readNodeAttributes(args),
                },
            ]);
        }
        case "canvas_create_text_node": {
            const nodeId = readString(args.id) || `text-${createId()}`;
            return {
                ops: [
                    {
                        type: "add_node",
                        id: nodeId,
                        nodeType: "text",
                        title: (args.title as string) || translate("canvas.text_dd8186"),
                        x: args.x as number,
                        y: args.y as number,
                        width: args.width as number,
                        height: args.height as number,
                        attributes: { content: args.text as string, status: "success" },
                    },
                ],
                result: {
                    ok: true,
                    message: translate("canvas.toolCompleted", { value0: name }),
                    data: { nodeId },
                },
            };
        }
        case "canvas_create_text_nodes":
            return successExecution(name, createTextNodeOps(args));
        case "canvas_create_image_prompt_flow":
            return successExecution(name, [
                {
                    type: "add_node",
                    nodeType: "text",
                    title: translate("canvas.prompt"),
                    x: args.x as number,
                    y: args.y as number,
                    width: 300,
                    attributes: { content: args.prompt as string, status: "success" },
                },
            ]);
        case "canvas_update_node":
            return successExecution(name, [{ type: "update_node", id: args.id as string, patch: readNodePatch(args.patch), attributes: readNodeAttributes(args) }]);
        case "canvas_update_node_text": {
            const nodeId = readString(args.id);
            if (!nodeId) return failureExecution(translate("canvas.generationNodeIDIsRequired"));
            return {
                ops: [
                    {
                        type: "update_node",
                        id: nodeId,
                        title: args.title as string,
                        createIfMissing: args.createIfMissing === true,
                        attributes: { content: args.text as string, status: "success" },
                    },
                ],
                result: {
                    ok: true,
                    message: translate("canvas.toolCompleted", { value0: name }),
                    data: { nodeId },
                },
            };
        }
        case "canvas_move_nodes":
            return successExecution(name, createMoveNodeOps(args));
        case "canvas_resize_node":
            return successExecution(name, [{ type: "update_node", id: args.id as string, patch: { width: args.width as number, height: args.height as number } }]);
        case "canvas_delete_nodes":
            return successExecution(name, [{ type: "delete_node", ids: args.ids as string[] }]);
        case "canvas_connect_nodes":
            return successExecution(name, createConnectionOps(args));
        case "canvas_select_nodes":
            return successExecution(name, [{ type: "select_nodes", ids: args.ids as string[] }]);
        case "canvas_set_viewport":
            return successExecution(name, [{ type: "set_viewport", viewport: args.viewport as CanvasAgentOp["viewport"] }]);
        case "canvas_apply_ops":
            return createApplyOpsExecution(normalizeAgentOps(args.ops, args.preserveLayout === true || args.internalSync === true));
        default:
            return null;
    }
}

/** 将缺少坐标的新增节点放到当前视口中心，交由避让布局按行列整齐排布。 */
export function positionCanvasAgentAddNodeOps(ops: CanvasAgentOp[], canvasCenter: CanvasPoint): CanvasAgentOp[] {
    const positionedOperations: CanvasAgentOp[] = [];
    for (const operation of ops) {
        if (operation.type !== "add_node") {
            positionedOperations.push(operation);
            continue;
        }
        const kind = operation.nodeType === undefined ? "text" : readOptionalApplyOpNodeType(operation.nodeType);
        if (!kind) continue;
        if (operation.position) {
            positionedOperations.push(operation);
            continue;
        }
        const template = (kind === "image" || kind === "video") && !operation.attributes?.content && !operation.width && !operation.height
            ? generationNodeSize(kind, operation.attributes?.size)
            : getCanvasNodeTemplate(kind);
        positionedOperations.push({
            ...operation,
            nodeType: kind,
            x: operation.x ?? canvasCenter.x - (operation.width || template.width) / 2,
            y: operation.y ?? canvasCenter.y - (operation.height || template.height) / 2,
        });
    }
    return positionedOperations;
}

function createGenerationExecution(mode: "text" | "image" | "video", args: Record<string, unknown>, autoRun: boolean, createId: CreateId): CanvasAgentToolExecution {
    const prompt = readString(args.prompt);
    const generationStyleSnapshots = readStyleSnapshots(args.generationStyleSnapshots);
    if (!prompt) return failureExecution(translate("canvas.generationPromptIsRequired"));
    if (autoRun && mode === "image" && !readString(args.size)) {
        return failureExecution(translate("canvas.imageDimensionsAreRequiredConfirmThemWithTheUser"));
    }
    const nodeId = `${mode}-${createId()}`;
    const addNode: CanvasAgentOp = {
        type: "add_node",
        id: nodeId,
        nodeType: mode,
        title: readString(args.title) || generationLabel(mode),
        x: readNumber(args.x),
        y: readNumber(args.y),
        attributes: generationAttributes(mode, args, prompt),
    };
    const referenceNodeIds = Array.from(new Set(readStringArray(args.referenceNodeIds))).filter((id) => id !== nodeId);
    const referenceConnectionOps: CanvasAgentOp[] = referenceNodeIds.map((sourceNodeId) => ({
        type: "connect_nodes",
        sourceNodeId,
        targetNodeId: nodeId,
    }));
    const ops: CanvasAgentOp[] = autoRun
        ? [
              addNode,
              ...referenceConnectionOps,
              {
                  type: "run_generation",
                  nodeId,
                  mode,
                  prompt,
                  ...(generationStyleSnapshots.length ? { generationStyleSnapshots } : {}),
              } satisfies CanvasAgentOp,
          ]
        : [addNode, ...referenceConnectionOps];
    return {
        ops,
        result: {
            ok: true,
            message: autoRun ? translate("canvas.nodeCreatedGenerationStarted", { value0: generationLabel(mode) }) : translate("canvas.nodeCreated", { value0: generationLabel(mode) }),
            data: { nodeId, status: autoRun ? "running" : "idle" },
        },
    };
}

function createRunGenerationExecution(args: Record<string, unknown>): CanvasAgentToolExecution | null {
    const nodeId = readString(args.nodeId);
    if (!nodeId) return failureExecution(translate("canvas.generationNodeIDIsRequired"));
    const mode = readOptionalGenerationMode(args.mode);
    const userPrompt = readString(args.prompt);
    const settingGraphPrompt = readString(args.settingGraphPrompt);
    const prompt = settingGraphPrompt && userPrompt
        ? `${settingGraphPrompt}\n\n${userPrompt}`
        : userPrompt;
    const nodeAttributes: NonNullable<CanvasAgentOp["attributes"]> =
        mode === "video"
            ? videoGenerationAttributes(args)
            : mode === "image"
              ? imageGenerationUpdateAttributes(args, prompt)
              : {};
    const generationStyleSnapshots = readStyleSnapshots(args.generationStyleSnapshots);
    return {
        ops: [
            ...(Object.keys(nodeAttributes).length ? [{ type: "update_node" as const, id: nodeId, attributes: nodeAttributes }] : []),
            { type: "run_generation", nodeId, mode, prompt, ...(generationStyleSnapshots.length ? { generationStyleSnapshots } : {}) },
        ],
        result: {
            ok: true,
            message: translate("canvas.canvasGenerationStarted"),
            data: { nodeId, status: "running" },
        },
    };
}

function imageGenerationUpdateAttributes(args: Record<string, unknown>, prompt: string): NonNullable<CanvasAgentOp["attributes"]> {
    const hasMeta = Boolean(readString(args.model) || readString(args.size) || readString(args.quality) || readImageResolution(args.imageResolution));
    if (!hasMeta) return {};
    return {
        ...(prompt ? { prompt } : {}),
        ...(readString(args.model) ? { model: readString(args.model) } : {}),
        ...(readString(args.size) ? { size: readString(args.size) } : {}),
        ...(readString(args.quality) ? { quality: readString(args.quality) } : {}),
        ...(readImageResolution(args.imageResolution) ? { imageResolution: readImageResolution(args.imageResolution) } : {}),
    };
}

function createApplyOpsExecution(ops: CanvasAgentOp[]): CanvasAgentToolExecution {
    const runningNodeIds = ops.filter((op) => op.type === "run_generation" && op.nodeId).map((op) => op.nodeId as string);
    if (!runningNodeIds.length) return successExecution("canvas_apply_ops", ops);
    return failureExecution(translate("canvas.canvasApplyOpsCannotGenerateUseADedicatedGeneration"));
}

function createRecoveryGenerationExecution(name: string, args: Record<string, unknown>, nodeIds: string[]): CanvasAgentToolExecution {
    const prompt = readString(args.prompt);
    const textGeneration = name === "canvas_generate_text" || args.mode === "text";
    const videoGeneration = name === "canvas_generate_video" || args.mode === "video";
    const attributes: CanvasAgentOp["attributes"] = {
        ...(prompt ? (textGeneration ? { content: prompt } : { prompt }) : {}),
        ...(readString(args.model) ? { model: readString(args.model) } : {}),
        ...(readString(args.size) ? { size: readString(args.size) } : {}),
        ...(readString(args.quality) ? { quality: readString(args.quality) } : {}),
        ...(readImageResolution(args.imageResolution) ? { imageResolution: readImageResolution(args.imageResolution) } : {}),
        ...(videoGeneration ? videoGenerationAttributes(args) : {}),
        ...(readStyleSnapshots(args.generationStyleSnapshots).length ? { generationStyleSnapshots: readStyleSnapshots(args.generationStyleSnapshots) } : {}),
    };
    const referenceNodeIds = Array.from(new Set(readStringArray(args.referenceNodeIds)));
    return {
        ops: nodeIds.flatMap((nodeId) => [
            { type: "update_node", id: nodeId, attributes } satisfies CanvasAgentOp,
            ...referenceNodeIds
                .filter((sourceNodeId) => sourceNodeId !== nodeId)
                .map((sourceNodeId) => ({ type: "connect_nodes", sourceNodeId, targetNodeId: nodeId }) satisfies CanvasAgentOp),
            { type: "run_generation", nodeId, prompt, recovery: true } satisfies CanvasAgentOp,
        ]),
        result: { ok: true, message: translate("canvas.regeneratingFailedNodes"), data: { nodeIds, status: "running" } },
    };
}

function successExecution(name: string, ops: CanvasAgentOp[]): CanvasAgentToolExecution {
    return { ops, result: { ok: true, message: translate("canvas.toolCompleted", { value0: name }) } };
}

function failureExecution(message: string): CanvasAgentToolExecution {
    return {
        ops: [],
        result: {
            ok: false,
            message,
            data: {
                error: {
                    source: "canvas",
                    category: "invalid_parameter",
                    stage: "frontend_tool",
                    message,
                    requestAccepted: false,
                    safeToRetry: false,
                },
            },
        },
    };
}

function generationAttributes(mode: "text" | "image" | "video", args: Record<string, unknown>, prompt: string): CanvasAgentOp["attributes"] {
    if (mode === "text") return { content: prompt, status: "idle" };
    if (mode === "video") {
        return {
            prompt,
            status: "idle",
            ...videoGenerationAttributes(args),
            ...(readStyleSnapshots(args.generationStyleSnapshots).length ? { generationStyleSnapshots: readStyleSnapshots(args.generationStyleSnapshots) } : {}),
        };
    }
    const count = readPositiveInteger(args.count);
    return {
        prompt,
        status: "idle",
        ...(readString(args.model) ? { model: readString(args.model) } : {}),
        ...(readString(args.size) ? { size: readString(args.size) } : {}),
        ...(readString(args.quality) ? { quality: readString(args.quality) } : {}),
        ...(readImageResolution(args.imageResolution) ? { imageResolution: readImageResolution(args.imageResolution) } : {}),
        ...(count === undefined ? {} : { count }),
        ...(readStyleSnapshots(args.generationStyleSnapshots).length ? { generationStyleSnapshots: readStyleSnapshots(args.generationStyleSnapshots) } : {}),
    };
}

function videoGenerationAttributes(args: Record<string, unknown>): NonNullable<CanvasAgentOp["attributes"]> {
    const videoGenerationMode = readOptionalVideoGenerationMode(args.videoGenerationMode);
    const watermark = typeof args.watermark === "boolean" ? String(args.watermark) : readString(args.watermark);
    return {
        ...(readString(args.model) ? { model: readString(args.model) } : {}),
        ...(readString(args.size) ? { size: readString(args.size) } : {}),
        ...(readString(args.seconds) ? { seconds: readString(args.seconds) } : {}),
        ...(readString(args.vquality) ? { vquality: readString(args.vquality) } : {}),
        ...(videoGenerationMode ? { videoGenerationMode } : {}),
        ...(watermark ? { watermark } : {}),
        ...(typeof args.ignoreUpstreamText === "boolean" ? { ignoreUpstreamText: args.ignoreUpstreamText } : {}),
    };
}

function readStyleSnapshots(value: unknown): import("@/services/api/server-content").GenerationStyleSnapshot[] {
    if (!Array.isArray(value)) return [];
    return value.filter(
        (item): item is import("@/services/api/server-content").GenerationStyleSnapshot =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as { id?: unknown }).id === "number" &&
            typeof (item as { name?: unknown }).name === "string" &&
            typeof (item as { generationType?: unknown }).generationType === "string" &&
            typeof (item as { stylePrompt?: unknown }).stylePrompt === "string",
    );
}

/** 仅接受合法图片清晰度（1K / 2K / 4K / 8K），避免模型误填视频分辨率（如 480p / 720p）导致生图失败。 */
function readImageResolution(value: unknown): ImageResolution | undefined {
    const text = readString(value)?.toUpperCase();
    if (text && IMAGE_RESOLUTIONS.includes(text as ImageResolution)) return text as ImageResolution;
    return undefined;
}

function createTextNodeOps(args: Record<string, unknown>): CanvasAgentOp[] {
    const items = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
    const startX = readNumber(args.x);
    const startY = readNumber(args.y);
    const gap = readNumber(args.gap) ?? 36;
    return items.map((item, index) => ({
        type: "add_node",
        nodeType: "text",
        title: readString(item.title) || translate("canvas.text_923647", { value0: index + 1 }),
        x: startX === undefined ? undefined : startX + (args.direction === "column" ? 0 : index * gap),
        y: startY === undefined ? undefined : startY + (args.direction === "column" ? index * gap : 0),
        attributes: { content: readString(item.text), status: "success" },
    }));
}

function createMoveNodeOps(args: Record<string, unknown>): CanvasAgentOp[] {
    const items = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
    return items.map((item) => {
        const position: { x?: number; y?: number } = {};
        const x = readNumber(item.x);
        const y = readNumber(item.y);
        if (x !== undefined) position.x = x;
        if (y !== undefined) position.y = y;
        return { type: "update_node", id: readString(item.id), patch: { position } } as CanvasAgentOp;
    });
}

function createConnectionOps(args: Record<string, unknown>): CanvasAgentOp[] {
    const connections = Array.isArray(args.connections) ? (args.connections as Array<Record<string, unknown>>) : [];
    return connections.map((connection) => ({
        type: "connect_nodes",
        sourceNodeId: readString(connection.sourceNodeId ?? connection.fromNodeId),
        targetNodeId: readString(connection.targetNodeId ?? connection.toNodeId),
    }));
}

function readNodeAttributes(args: Record<string, unknown>) {
    const patch = args.patch && typeof args.patch === "object" ? (args.patch as Record<string, unknown>) : undefined;
    return (args.attributes || args.metadata || patch?.attributes) as CanvasAgentOp["attributes"];
}

function readNodePatch(value: unknown): CanvasAgentOp["patch"] {
    if (!value || typeof value !== "object") return undefined;
    const patch = value as Record<string, unknown>;
    return {
        title: patch.title as string | undefined,
        position: patch.position as { x: number; y: number } | undefined,
        width: patch.width as number | undefined,
        height: patch.height as number | undefined,
    };
}

function normalizeAgentOps(value: unknown, defaultPreserveLayout = false): CanvasAgentOp[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => {
        const raw = item as Record<string, unknown>;
        const preserveLayout = raw.preserveLayout !== undefined
            ? raw.preserveLayout === true
            : (defaultPreserveLayout ? true : undefined);
        return {
            ...raw,
            ...(preserveLayout !== undefined ? { preserveLayout } : {}),
            patch: readNodePatch(raw.patch),
            attributes: raw.attributes || (raw.patch as Record<string, unknown> | undefined)?.attributes,
        } as CanvasAgentOp;
    });
}

function readOptionalGenerationMode(value: unknown): CanvasGenerationMode | undefined {
    return value === "text" || value === "image" || value === "video" ? value : undefined;
}

function readOptionalCanvasNodeType(value: unknown): CanvasGenerationMode | "audio" | undefined {
    return value === "audio" ? value : readOptionalGenerationMode(value);
}

function readOptionalApplyOpNodeType(value: unknown): CanvasGenerationMode | "audio" | "background" | undefined {
    return value === "background" ? value : readOptionalCanvasNodeType(value);
}

function generationLabel(mode: "text" | "image" | "video") {
    if (mode === "text") return translate("canvas.textGeneration");
    if (mode === "video") return translate("canvas.videoGeneration");
    return translate("canvas.imageGeneration");
}

function readString(value: unknown) {
    return typeof value === "string" ? value.trim() : "";
}

function readOptionalVideoGenerationMode(value: unknown): VideoGenerationMode | undefined {
    return value === "text-to-video" || value === "image-to-video" || value === "reference-to-video" ? value : undefined;
}

function readNumber(value: unknown) {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readPositiveInteger(value: unknown) {
    const number = readNumber(value);
    return number === undefined ? undefined : Math.max(1, Math.floor(number));
}

function readStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()) : [];
}
