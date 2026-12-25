import { type ServerAiTask } from "./server-ai-task";
import { serverGet, serverPost } from "./server-request";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";

import type { PosterDocument } from "@/features/ecommerce/poster";
import type { CreationKey } from "@/features/ecommerce/creation-tools";

export type ProductDetails = Partial<Record<"name" | "category" | "brand" | "description" | "highlights" | "specifications" | "style", string>>;
export type Product = {
    productId?: string;
    version: number;
    profile: { details: ProductDetails; storageKeys: string[]; logoKey?: string };
};
export type Photo = { storageKey: string; url: string };

export type ProductImageTemplate = { key: string; name: string; instruction?: string; description?: string; category?: string; coverUrl?: string };
export type ProductImageTool = {
    toolKey: CreationKey;
    version: number;
    settings: {
        name: string;
        description: string;
        enabled: boolean;
        models: string[];
        defaultModel: string;
        instruction?: string;
        templates: ProductImageTemplate[];
    };
};
export type ProductImageInput = {
    toolKey: CreationKey;
    options: Record<string, string>;
    designKey?: string;
    logoKey?: string;
    details?: ProductDetails;
    version: number;
    templateKey: string;
    model: string;
    resolution: string;
    quality: string;
    size: string;
    count: number;
    notes: string;
    storageKeys: string[];
};
export type ProductImageRun = { input: ProductImageInput; task: ServerAiTask };

export const getProductImageTool = (toolKey: CreationKey, admin = false) => serverGet<ProductImageTool>("/ecommerce/getTool?toolKey=" + toolKey + "&admin=" + admin);
export const publishProductImageTool = (tool: ProductImageTool) => serverPost<number>("/ecommerce/saveTool", tool);
export const quoteProductImage = (input: ProductImageInput) => serverPost<number>("/ecommerce/quoteRun", input);
export const generateProductImage = (input: ProductImageInput, credits: number, requestId: string) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ServerAiTask>("/ecommerce/createRun", { requestId, credits, input });
};
export type WorkPage<T> = { items: T[]; total: number; active: number };
export const listProductImages = (key = "", status = "", page = 1) =>
    serverGet<WorkPage<ProductImageRun>>("/ecommerce/listRuns?" + new URLSearchParams({ toolKey: key, status, page: String(page) }));
export const listProducts = () => serverGet<Product[]>("/ecommerce/listProducts");
export const saveProduct = (product: Product) => serverPost<Product>("/ecommerce/saveProduct", product);
export const deleteProduct = ({ productId, version }: Product) => serverPost<number>("/ecommerce/deleteProduct", { productId, version });

export type PosterSummary = { draftId: string; version: number; name: string };
export type PosterDraft = { draftId?: string; version: number; name: string; document: PosterDocument };
export const listPosterDrafts = () => serverGet<PosterSummary[]>("/ecommerce/listPosterDrafts");
export const getPosterDraft = (draftId: string) => serverGet<PosterDraft>("/ecommerce/getPosterDraft?draftId=" + encodeURIComponent(draftId));
export const savePosterDraft = (draft: PosterDraft) => serverPost<PosterSummary>("/ecommerce/savePosterDraft", draft);
export const deletePosterDraft = (draftId: string, version: number) => serverPost<number>("/ecommerce/deletePosterDraft", { draftId, version });

export type ImageSetItem = { kind: "white" | "main" | "scene" | "detail" | "poster"; size: string; note: string };
export type ImageSetPlan = { input: ProductImageInput; items: ImageSetItem[]; mainPosition: number };
export type ImageSetRecord = { setId: string; plan: ImageSetPlan; selectedAttempt?: number | null; stopped: boolean };
export type ImageSetSummary = { setId: string; name?: string; count: number; createdAt: string; stopped: boolean; completed: number; status: string };
export type ImageSetAttempt = { position: number; attempt: number; requestId: string; whiteKey?: string; task?: ServerAiTask };
export type ImageSetProgress = { record: ImageSetRecord; attempts: ImageSetAttempt[] };

export const quoteImageSet = (plan: ImageSetPlan) => serverPost<number[]>("/ecommerce/quoteImageSet", plan);
export const createImageSet = (setId: string, plan: ImageSetPlan) => serverPost<ImageSetRecord>("/ecommerce/createImageSet", { setId, plan });
export const listImageSets = (status: string, page: number) => serverGet<WorkPage<ImageSetSummary>>("/ecommerce/listImageSets?" + new URLSearchParams({ status, page: String(page) }));
export const getImageSet = (setId: string) => serverGet<ImageSetProgress>("/ecommerce/getImageSet?setId=" + encodeURIComponent(setId));
export const confirmMainImage = (setId: string, attempt: number) => serverPost<number>("/ecommerce/confirmMainImage", { setId, attempt });
export const quoteRemainingItems = (setId: string) => serverGet<number[]>("/ecommerce/quoteRemainingItems?setId=" + encodeURIComponent(setId));
export const submitImageSetItem = (item: Omit<ImageSetAttempt, "task"> & { setId: string; credits: number }) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<number>("/ecommerce/submitImageSetItem", item);
};
export const stopImageSet = (setId: string) => serverPost<number>("/ecommerce/stopImageSet", { setId });
