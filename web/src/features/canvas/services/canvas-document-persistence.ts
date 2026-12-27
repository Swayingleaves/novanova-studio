import { deleteCanvasProjects, getCanvasProject, listCanvasProjects, saveCanvasProject } from "@/services/api/server-media";

import type { CanvasDocument } from "../types";

export interface CanvasDocumentPersistence {
    loadDocuments: () => Promise<CanvasDocument[]>;
    loadDocument: (documentId: string) => Promise<CanvasDocument>;
    saveDocument: (document: CanvasDocument) => Promise<{ revision?: number } | void>;
    deleteDocuments: (documentIds: string[]) => Promise<void>;
}

export function createCanvasDocumentPersistence(): CanvasDocumentPersistence {
    return {
        loadDocuments: () => listCanvasProjects<CanvasDocument>(),
        loadDocument: (documentId) => getCanvasProject<CanvasDocument>(documentId),
        saveDocument: async (document) => saveCanvasProject(document),
        deleteDocuments: async (documentIds) => {
            await deleteCanvasProjects(documentIds);
        },
    };
}
