import { create } from "zustand";

import {
    normalizeCanvasDocumentIds,
    removeCanvasDocumentIds,
    toggleCanvasDocumentSelection,
} from "../domain/canvas-project-selection";

const NODE_TITLE_FONT_SIZE_KEY = "novanova:canvas_node_title_font_size";
const NODE_TITLE_DEFAULT_FONT_SIZE = 16;
const NODE_TITLE_MIN_FONT_SIZE = 10;
const NODE_TITLE_MAX_FONT_SIZE = 36;

export const PROMPT_EDITOR_HEIGHT_KEY = "novanova:canvas_prompt_editor_height";
export const PROMPT_EDITOR_DEFAULT_HEIGHT = 128;
export const PROMPT_EDITOR_MIN_HEIGHT = 80;
export const PROMPT_EDITOR_MAX_HEIGHT = 480;

/** 将提示词输入框高度取整并限制在允许范围内。 */
export function clampPromptEditorHeight(height: number): number {
    if (!Number.isFinite(height)) return PROMPT_EDITOR_DEFAULT_HEIGHT;
    return Math.max(PROMPT_EDITOR_MIN_HEIGHT, Math.min(PROMPT_EDITOR_MAX_HEIGHT, Math.round(height)));
}

/** 读取本地保存的提示词输入框高度；异常或越界时回退默认值。 */
export function readStoredPromptEditorHeight(): number {
    if (typeof window === "undefined") return PROMPT_EDITOR_DEFAULT_HEIGHT;
    try {
        const raw = window.localStorage.getItem(PROMPT_EDITOR_HEIGHT_KEY);
        if (raw === null || raw.trim() === "") return PROMPT_EDITOR_DEFAULT_HEIGHT;
        const value = Number(raw);
        return Number.isFinite(value) && value >= PROMPT_EDITOR_MIN_HEIGHT && value <= PROMPT_EDITOR_MAX_HEIGHT
            ? Math.round(value)
            : PROMPT_EDITOR_DEFAULT_HEIGHT;
    } catch {
        return PROMPT_EDITOR_DEFAULT_HEIGHT;
    }
}

function readStoredNodeTitleFontSize() {
    if (typeof window === "undefined") return NODE_TITLE_DEFAULT_FONT_SIZE;
    try {
        const value = Number(window.localStorage.getItem(NODE_TITLE_FONT_SIZE_KEY));
        return Number.isFinite(value) && value >= NODE_TITLE_MIN_FONT_SIZE && value <= NODE_TITLE_MAX_FONT_SIZE
            ? value
            : NODE_TITLE_DEFAULT_FONT_SIZE;
    } catch {
        return NODE_TITLE_DEFAULT_FONT_SIZE;
    }
}

type CanvasRenameDraft = {
    documentId: string;
    title: string;
};

type CanvasUiState = {
    uploadingNodeIds: Set<string>;
    beginNodeUpload: (nodeId: string) => boolean;
    finishNodeUpload: (nodeId: string) => void;
    nodeTitleFontSize: number;
    adjustNodeTitleFontSize: (delta: number) => void;
    promptDraftsByNodeId: Record<string, string>;
    setPromptDraft: (nodeId: string, prompt: string) => void;
    clearPromptDraft: (nodeId: string) => void;
    clearAllPromptDrafts: () => void;
    promptEditorHeight: number;
    setPromptEditorHeight: (height: number) => void;
    renameDraft: CanvasRenameDraft | null;
    selectedDocumentIds: string[];
    pendingDeleteDocumentIds: string[];
    beginRename: (documentId: string, title: string) => void;
    changeRenameTitle: (title: string) => void;
    endRename: () => void;
    setDocumentSelected: (documentId: string, selected: boolean) => void;
    requestDocumentDeletion: (documentIds: readonly string[]) => void;
    applyDeletedDocuments: (documentIds: readonly string[]) => void;
};

export const useCanvasUiStore = create<CanvasUiState>()((set, get) => ({
    uploadingNodeIds: new Set(),
    // 上传状态仅保存在内存中，避免写入画布文档或撤销历史。
    beginNodeUpload: (nodeId) => {
        if (get().uploadingNodeIds.has(nodeId)) return false;
        set((state) => ({ uploadingNodeIds: new Set(state.uploadingNodeIds).add(nodeId) }));
        return true;
    },
    finishNodeUpload: (nodeId) =>
        set((state) => {
            const uploadingNodeIds = new Set(state.uploadingNodeIds);
            uploadingNodeIds.delete(nodeId);
            return { uploadingNodeIds };
        }),
    nodeTitleFontSize: readStoredNodeTitleFontSize(),
    adjustNodeTitleFontSize: (delta) =>
        set((state) => {
            const next = Math.max(NODE_TITLE_MIN_FONT_SIZE, Math.min(NODE_TITLE_MAX_FONT_SIZE, state.nodeTitleFontSize + delta));
            if (next === state.nodeTitleFontSize) return state;
            try {
                window.localStorage.setItem(NODE_TITLE_FONT_SIZE_KEY, String(next));
            } catch {
                // 忽略本地存储异常
            }
            return { nodeTitleFontSize: next };
        }),
    // 未提交的提示词草稿仅保留在内存中，不写入画布文档或撤销历史。
    promptDraftsByNodeId: {},
    setPromptDraft: (nodeId, prompt) =>
        set((state) => ({ promptDraftsByNodeId: { ...state.promptDraftsByNodeId, [nodeId]: prompt } })),
    clearPromptDraft: (nodeId) =>
        set((state) => {
            if (!(nodeId in state.promptDraftsByNodeId)) return state;
            const next = { ...state.promptDraftsByNodeId };
            delete next[nodeId];
            return { promptDraftsByNodeId: next };
        }),
    clearAllPromptDrafts: () =>
        set((state) => (Object.keys(state.promptDraftsByNodeId).length ? { promptDraftsByNodeId: {} } : state)),
    promptEditorHeight: readStoredPromptEditorHeight(),
    setPromptEditorHeight: (height) => {
        const next = clampPromptEditorHeight(height);
        if (next === get().promptEditorHeight) return;
        try {
            window.localStorage.setItem(PROMPT_EDITOR_HEIGHT_KEY, String(next));
        } catch {
            // 忽略本地存储异常
        }
        set({ promptEditorHeight: next });
    },
    renameDraft: null,
    selectedDocumentIds: [],
    pendingDeleteDocumentIds: [],
    beginRename: (documentId, title) => set({ renameDraft: { documentId, title } }),
    changeRenameTitle: (title) => set((state) => ({ renameDraft: state.renameDraft ? { ...state.renameDraft, title } : null })),
    endRename: () => set({ renameDraft: null }),
    setDocumentSelected: (documentId, selected) =>
        set((state) => ({ selectedDocumentIds: toggleCanvasDocumentSelection(state.selectedDocumentIds, documentId, selected) })),
    requestDocumentDeletion: (documentIds) => set({ pendingDeleteDocumentIds: normalizeCanvasDocumentIds(documentIds) }),
    applyDeletedDocuments: (documentIds) =>
        set((state) => {
            const nextState = removeCanvasDocumentIds(
                {
                    editingDocumentId: state.renameDraft?.documentId ?? null,
                    editingTitleDraft: state.renameDraft?.title ?? "",
                    selectedDocumentIds: state.selectedDocumentIds,
                    pendingDeleteDocumentIds: state.pendingDeleteDocumentIds,
                },
                documentIds,
            );
            return {
                renameDraft: nextState.editingDocumentId
                    ? { documentId: nextState.editingDocumentId, title: nextState.editingTitleDraft }
                    : null,
                selectedDocumentIds: nextState.selectedDocumentIds,
                pendingDeleteDocumentIds: nextState.pendingDeleteDocumentIds,
            };
        }),
}));
