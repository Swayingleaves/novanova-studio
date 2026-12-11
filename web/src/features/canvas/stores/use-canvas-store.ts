import { nanoid } from "nanoid";

import { createCanvasDocumentPersistence } from "../services/canvas-document-persistence";
import { createCanvasDocumentSaveScheduler } from "../services/canvas-document-save-scheduler";
import { createCanvasStore } from "./create-canvas-store";
import type { CanvasDocument } from "../types";

const persistence = createCanvasDocumentPersistence();
let storeReference: ReturnType<typeof createCanvasStore>;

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
        delete nextErrors[document.identity.id];
        return {
            saveErrors: nextErrors,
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
        console.error("保存画布文档失败", { documentId, error });
        storeReference.setState((state) => ({
            saveErrors: {
                ...state.saveErrors,
                [documentId]: message,
            },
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

/** 分享必须等待最新场景保存成功，不能使用仅排队的自动保存结果。 */
export async function saveCanvasForShare(documentId: string) {
    const document = useCanvasStore.getState().documents.find((item) => item.identity.id === documentId);
    if (!document) throw new Error("画布尚未加载，请稍后重试");
    await saveScheduler.saveNow(document, true);
}

/** 切换空间前同步保存已加载文档，失败由调用方提示并保留原空间。 */
export async function saveCanvasBeforeTeamSwitch() {
    const state = useCanvasStore.getState();
    if (!state.hydrated) return;
    for (const document of state.documents) {
        saveScheduler.cancel(document.identity.id);
        await saveAndSyncRevision(document);
    }
    if (Object.keys(state.saveErrors).length) throw new Error("画布存在保存错误，请处理后再切换空间");
}
