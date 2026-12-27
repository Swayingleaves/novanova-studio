import type { CanvasDocument } from "../types.ts";

export interface CanvasDocumentSaveScheduler {
    saveNow: (document: CanvasDocument, propagateError?: boolean) => Promise<void>;
    schedule: (document: CanvasDocument) => void;
    cancel: (documentId: string) => void;
    flush: (documentId: string, propagateError?: boolean) => Promise<void>;
    isDirty: (documentId: string) => boolean;
}

interface CreateCanvasDocumentSaveSchedulerOptions {
    delayMilliseconds: number;
    saveDocument: (document: CanvasDocument) => Promise<{ revision?: number } | void>;
    onError: (documentId: string, error: unknown) => void;
}

export function createCanvasDocumentSaveScheduler(options: CreateCanvasDocumentSaveSchedulerOptions): CanvasDocumentSaveScheduler {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const pendingDocuments = new Map<string, CanvasDocument>();
    const activeSaves = new Map<string, Promise<void>>();

    const cancel = (documentId: string) => {
        const timer = timers.get(documentId);
        if (timer) {
            clearTimeout(timer);
            timers.delete(documentId);
        }
        pendingDocuments.delete(documentId);
    };

    const saveNow = async (document: CanvasDocument, propagateError = false) => {
        cancel(document.identity.id);
        const documentId = document.identity.id;
        const previousSave = activeSaves.get(documentId) || Promise.resolve();
        const currentSave = previousSave
            .catch(() => undefined)
            .then(async () => {
                await options.saveDocument(document);
            })
            .catch((error) => { options.onError(documentId, error); if (propagateError) throw error; })
            .finally(() => {
                if (activeSaves.get(documentId) === currentSave) activeSaves.delete(documentId);
            });
        activeSaves.set(documentId, currentSave);
        await currentSave;
    };

    const schedule = (document: CanvasDocument) => {
        cancel(document.identity.id);
        const documentId = document.identity.id;
        pendingDocuments.set(documentId, document);
        timers.set(
            documentId,
            setTimeout(() => {
                timers.delete(documentId);
                pendingDocuments.delete(documentId);
                void saveNow(document);
            }, options.delayMilliseconds),
        );
    };

    const flush = async (documentId: string, propagateError = false) => {
        const pending = pendingDocuments.get(documentId);
        if (pending) {
            await saveNow(pending, propagateError);
            return;
        }
        const activeSave = activeSaves.get(documentId);
        if (activeSave) await activeSave;
    };

    const isDirty = (documentId: string) => pendingDocuments.has(documentId) || activeSaves.has(documentId);

    return { saveNow, schedule, cancel, flush, isDirty };
}
