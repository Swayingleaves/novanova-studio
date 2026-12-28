import { nanoid } from "nanoid";

import { ServerApiError } from "@/services/api/server-request";
import { createCanvasDocumentPersistence } from "../services/canvas-document-persistence";
import { createCanvasDocumentSaveScheduler } from "../services/canvas-document-save-scheduler";
import { createCanvasStore } from "./create-canvas-store";
import type { CanvasDocument } from "../types";

const persistence = createCanvasDocumentPersistence();
let storeReference: ReturnType<typeof createCanvasStore>;

function isCanvasConflictError(error: unknown): boolean {
    return error instanceof ServerApiError && (error.code === 4004 || error.status === 409);
}

async function saveAndSyncRevision(document: CanvasDocument) {
    const latestRevision = storeReference
        ?.getState()
        .documents.find((item) => item.identity.id === document.identity.id)?.identity.revision;
    const payload =
        latestRevision !== undefined && latestRevision !== document.identity.revision
            ? { ...document, identity: { ...document.identity, revision: latestRevision } }
            : document;
    const result = await persistence.saveDocument(payload);
    storeReference?.setState((state) => {
        const nextErrors = { ...state.saveErrors };
        const nextConflicts = { ...state.saveConflicts };
        delete nextErrors[document.identity.id];
        delete nextConflicts[document.identity.id];
        return {
            saveErrors: nextErrors,
            saveConflicts: nextConflicts,
            documents:
                typeof result?.revision === "number"
                    ? state.documents.map((item) =>
                          item.identity.id === document.identity.id
                              ? { ...item, identity: { ...item.identity, revision: result.revision } }
                              : item,
                      )
                    : state.documents,
        };
    });
    return result;
}

const saveScheduler = createCanvasDocumentSaveScheduler({
    delayMilliseconds: 400,
    saveDocument: saveAndSyncRevision,
    onError: (documentId, error) => {
        const message = error instanceof Error ? error.message : String(error);
        const isConflict = isCanvasConflictError(error);
        // 遇到乐观锁冲突后暂停自动保存，避免后续防抖编辑反复撞 4004。
        if (isConflict) saveScheduler.cancel(documentId);
        console.error("保存画布文档失败", { documentId, isConflict, error });
        storeReference.setState((state) => ({
            saveErrors: {
                ...state.saveErrors,
                [documentId]: message,
            },
            saveConflicts: isConflict
                ? {
                      ...state.saveConflicts,
                      [documentId]: message,
                  }
                : state.saveConflicts,
        }));
    },
});

export const useCanvasStore = createCanvasStore({
    createId: nanoid,
    createTimestamp: () => new Date().toISOString(),
    persistence,
    saveScheduler,
    onDeleteError: (documentIds, error) => {
        console.error("删除画布文档失败", { documentIds, error });
    },
});

storeReference = useCanvasStore;

/** 判断画布是否存在未完成的本地防抖保存或在途保存请求。 */
export function isCanvasDocumentDirty(documentId: string): boolean {
    return saveScheduler.isDirty(documentId);
}

/** 分享必须等待最新场景保存成功，不能使用仅排队的自动保存结果。 */
export async function saveCanvasForShare(documentId: string) {
    const state = useCanvasStore.getState();
    const conflict = state.saveConflicts[documentId];
    if (conflict) throw new Error(conflict);
    const document = state.documents.find((item) => item.identity.id === documentId);
    if (!document) throw new Error("画布尚未加载，请稍后重试");
    await saveScheduler.saveNow(document, true);
}

/** 切换空间前串行冲刷有待保存或失败的画布，避免无差别覆盖未修改文档并顶高版本号。 */
export async function saveCanvasBeforeTeamSwitch() {
    const state = useCanvasStore.getState();
    if (!state.hydrated) return;
    if (Object.keys(state.saveConflicts).length) {
        throw new Error("画布存在版本冲突，请先处理冲突后再切换空间");
    }
    for (const document of state.documents) {
        const documentId = document.identity.id;
        await saveScheduler.flush(documentId, true);
        const latestState = useCanvasStore.getState();
        if (latestState.saveConflicts[documentId]) {
            throw new Error(latestState.saveConflicts[documentId]);
        }
        if (latestState.saveErrors[documentId]) {
            const latest = latestState.documents.find((item) => item.identity.id === documentId);
            if (latest) await saveScheduler.saveNow(latest, true);
        }
    }
    const latestErrors = useCanvasStore.getState().saveErrors;
    if (Object.keys(latestErrors).length) throw new Error("画布存在保存错误，请处理后再切换空间");
}
