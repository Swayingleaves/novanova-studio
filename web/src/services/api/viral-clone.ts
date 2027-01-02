import { serverGet, serverPost } from "./server-request";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";
import type { ProductDetails } from "./ecommerce";
import type { AudioStrategy, CloneMode, ViralCloneKey } from "@/features/viral-clone/modes";
import type { CompositionSpec, ShotOverlayData } from "@/features/viral-clone/overlay-renderer";

export type ViralCloneTemplate = {
    key: string;
    name: string;
    instruction?: string;
    category?: string;
    description?: string;
    coverUrl?: string;
};

export type ViralCloneToolSettings = {
    name: string;
    description: string;
    enabled: boolean;
    analysisModel: string;
    imageModels: string[];
    defaultImageModel: string;
    videoModels: string[];
    defaultVideoModel: string;
    maxDurationSeconds: number;
    maxShots: number;
    instruction?: string;
    templates: ViralCloneTemplate[];
};

export type ViralCloneTool = {
    toolKey: ViralCloneKey;
    version: number;
    settings: ViralCloneToolSettings;
};

export type PersonaProfile = {
    name: string;
    gender?: string;
    appearance?: string;
    speakingStyle?: string;
    notes?: string;
    storageKeys: string[];
};

export type ViralClonePersona = {
    personaId?: string;
    version: number;
    profile: PersonaProfile;
};

export type PreparedViralCloneShotInput = {
    shotIndex: number;
    startMs: number;
    endMs: number;
    durationSeconds: number;
    frameStorageKey: string;
    contactSheetStorageKey?: string;
    clipStorageKey?: string;
};

export type EstimatedSegmentInput = {
    startMs: number;
    endMs: number;
    durationSeconds: number;
};

export type ViralCloneInput = {
    toolKey: ViralCloneKey;
    version: number;
    templateKey: string;
    sourceVideoKey: string;
    characterKeys: string[];
    personaId?: string;
    personaSnapshot?: PersonaProfile;
    productKeys: string[];
    productId?: string;
    productDetails?: ProductDetails;
    aspectRatio: "auto" | "9:16" | "16:9" | "1:1" | "3:4" | "4:3" | "21:9";
    resolution: string;
    imageModel: string;
    videoModel: string;
    notes: string;
    audioStrategy: AudioStrategy;
    pauseAtCheckpoints: boolean;
    imageQuality?: string;
    imageResolution?: string;
    maxShotDurationSeconds?: number;
    cloneMode?: CloneMode;
    sourceWidth?: number;
    sourceHeight?: number;
    sourceDurationMs?: number;
    preparedShots?: PreparedViralCloneShotInput[];
    estimatedSegments?: EstimatedSegmentInput[];
    autoRoute?: boolean;
};

export type ViralCloneQuote = {
    analysisCredits: number;
    frameCredits: number;
    videoCredits: number;
    estimatedShots: number;
    totalCredits: number;
    videoMode: string;
    analysisTokenBilled?: boolean;
};

export type AnalysisSummary = {
    overallStyle?: string;
    pacing?: string;
    narrativeSummary?: string;
    characterGuidance?: string;
    shotCount?: number;
    anchorShotIndex?: number;
};

export type ShotScriptData = {
    title?: string;
    cameraMotion?: string;
    actionDescription?: string;
    dialogue?: string;
    imagePrompt: string;
    videoPrompt: string;
    visualOverlayText?: string;
};

export type ViralCloneShot = {
    shotIndex: number;
    startMs: number;
    endMs: number;
    durationSeconds: number;
    sourceFrameKey?: string;
    sourceFrameUrl?: string;
    sourceClipKey?: string;
    sourceClipUrl?: string;
    contactSheetKey?: string;
    contactSheetUrl?: string;
    overlayData?: ShotOverlayData;
    scriptData: ShotScriptData;
    frameTaskId?: string;
    frameStorageKey?: string;
    frameUrl?: string;
    frameAttempt: number;
    videoTaskId?: string;
    videoStorageKey?: string;
    videoUrl?: string;
    videoMode?: string;
    videoAttempt: number;
    status: string;
    errorMessage?: string;
};

export type ViralCloneResultData = {
    storageKey?: string;
    url?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    coverStorageKey?: string;
    coverUrl?: string;
    videoTrackMode?: string;
    audioStrategy?: AudioStrategy;
};

export type ViralCloneJobSummary = {
    jobId: string;
    toolKey: ViralCloneKey | "templateHub";
    status: string;
    progress: number;
    pauseAtCheckpoints: boolean;
    audioStrategy: AudioStrategy;
    sourceVideoKey: string;
    sourceVideoUrl?: string;
    sourceCoverUrl?: string;
    resultUrl?: string;
    resultCoverUrl?: string;
    resultStorageKey?: string;
    shotCount: number;
    completedShots: number;
    errorMessage?: string;
    createdAt: string;
    updatedAt: string;
    templateId?: string;
    templateTitle?: string;
};

export type ViralCloneJobDetail = {
    jobId: string;
    toolKey: ViralCloneKey | "templateHub";
    status: string;
    progress: number;
    pauseAtCheckpoints: boolean;
    audioStrategy: AudioStrategy;
    inputs: ViralCloneInput;
    sourceVideoUrl?: string;
    characterUrls: string[];
    productUrls: string[];
    anchorShotIndex: number;
    compositionVersion: number;
    compositionSpec?: Record<string, unknown>;
    analysisSummary?: AnalysisSummary;
    resultData?: ViralCloneResultData;
    shots: ViralCloneShot[];
    errorMessage?: string;
    createdAt: string;
    updatedAt: string;
    templateId?: string;
    templateTitle?: string;
};

export type ViralCloneJobPage = {
    items: ViralCloneJobSummary[];
    total: number;
    active: number;
    waiting: number;
};

export const getViralCloneTool = (toolKey: ViralCloneKey, admin = false) =>
    serverGet<ViralCloneTool>(`/viralClone/getTool?toolKey=${encodeURIComponent(toolKey)}&admin=${admin}`);

export const saveViralCloneTool = (tool: ViralCloneTool) =>
    serverPost<number>("/viralClone/saveTool", tool);

export const listViralClonePersonas = () =>
    serverGet<ViralClonePersona[]>("/viralClone/listPersonas");

export const saveViralClonePersona = (persona: ViralClonePersona) =>
    serverPost<ViralClonePersona>("/viralClone/savePersona", persona);

export const deleteViralClonePersona = (personaId: string, version: number) =>
    serverPost<number>("/viralClone/deletePersona", { personaId, version });

export const quoteViralCloneJob = (input: ViralCloneInput) =>
    serverPost<ViralCloneQuote>("/viralClone/quoteJob", input);

export const createViralCloneJob = (requestId: string, input: ViralCloneInput) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/createJob", { requestId, input });
};

export const listViralCloneJobs = (toolKey = "", status = "", page = 1) =>
    serverGet<ViralCloneJobPage>("/viralClone/listJobs?" + new URLSearchParams({ toolKey, status, page: String(page) }));

export const getViralCloneJob = (jobId: string) =>
    serverGet<ViralCloneJobDetail>(`/viralClone/getJob?jobId=${encodeURIComponent(jobId)}`);

export const confirmViralCloneScript = (
    jobId: string,
    shots: Array<ShotScriptData & { shotIndex: number }>,
    anchorShotIndex?: number,
) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/confirmScript", {
        jobId,
        shots,
        ...(anchorShotIndex ? { anchorShotIndex } : {}),
    });
};

export const regenerateViralCloneShotFrame = (
    jobId: string,
    shotIndex: number,
    imagePrompt?: string,
    cascadeOtherShots = false,
) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/regenerateShotFrame", {
        jobId,
        shotIndex,
        imagePrompt,
        cascadeOtherShots,
    });
};

export const confirmViralCloneFrames = (jobId: string) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/confirmFrames", { jobId });
};

export const regenerateViralCloneShotVideo = (jobId: string, shotIndex: number, videoPrompt?: string) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/regenerateShotVideo", { jobId, shotIndex, videoPrompt });
};

export type CompleteViralCloneCompositionRequest = {
    jobId: string;
    audioStrategy: AudioStrategy;
    videoStorageKey: string;
    coverStorageKey?: string;
    width: number;
    height: number;
    durationMs: number;
    compositionVersion?: number;
};

export const completeViralCloneComposition = (payload: CompleteViralCloneCompositionRequest) =>
    serverPost<ViralCloneJobDetail>("/viralClone/completeComposition", payload);

export const retryViralCloneFailedShots = (jobId: string) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/retryFailedShots", { jobId });
};

export type UpdateCompositionSpecPayload = {
    jobId: string;
    compositionSpec: CompositionSpec;
    shots?: Array<{
        shotIndex: number;
        captionText?: string;
        highlightWords?: string[];
        badgeText?: string;
    }>;
};

export const updateViralCloneCompositionSpec = (payload: UpdateCompositionSpecPayload) =>
    serverPost<ViralCloneJobDetail>("/viralClone/updateCompositionSpec", payload);

export type BlueprintScope = "personal" | "team" | "official";

export type ViralCloneBlueprint = {
    id: string;
    scope: BlueprintScope;
    title: string;
    category: string;
    toolKey: ViralCloneKey;
    coverUrl?: string;
    sourceVideoUrl?: string;
    durationMs: number;
    shotCount: number;
    useCount: number;
    status: string;
    spec?: {
        summary?: AnalysisSummary;
        slots?: { hasCharacterSlot: boolean; hasProductSlot: boolean; hasCopySlot: boolean };
        defaultAudioStrategy?: AudioStrategy;
    };
    ownedByMe: boolean;
    createdAt: string;
    updatedAt: string;
};

export type BatchVariantInput = {
    label?: string;
    characterKeys: string[];
    personaId?: string;
    personaSnapshot?: PersonaProfile;
    productKeys: string[];
    productId?: string;
    productDetails?: ProductDetails;
    notes?: string;
    audioStrategy?: AudioStrategy;
};

export type BatchQuoteResponse = {
    perVariantCredits: number;
    totalCredits: number;
    availableBalance: number;
    sufficientBalance: boolean;
    variantCount: number;
    shotCount: number;
};

export type ViralCloneBatch = {
    batchId: string;
    blueprintId: string;
    blueprintTitle: string;
    title: string;
    totalCount: number;
    completedCount: number;
    failedCount: number;
    runningCount: number;
    status: string;
    jobs: ViralCloneJobSummary[];
    createdAt: string;
    updatedAt: string;
};

export const createBlueprintFromJob = (payload: {
    jobId: string;
    title: string;
    category?: string;
    scope?: BlueprintScope;
}) => serverPost<ViralCloneBlueprint>("/viralClone/createBlueprintFromJob", payload);

export const listViralCloneBlueprints = (scope = "", category = "") =>
    serverGet<ViralCloneBlueprint[]>(
        "/viralClone/listBlueprints?" + new URLSearchParams({ scope, category }),
    );

export const getViralCloneBlueprint = (blueprintId: string) =>
    serverGet<ViralCloneBlueprint>(`/viralClone/getBlueprint?blueprintId=${encodeURIComponent(blueprintId)}`);

export const deleteViralCloneBlueprint = (blueprintId: string) =>
    serverPost<number>("/viralClone/deleteBlueprint", { blueprintId });

export const quoteBatchFromBlueprint = (payload: {
    blueprintId: string;
    templateKey: string;
    resolution: string;
    imageModel?: string;
    videoModel?: string;
    imageQuality?: string;
    imageResolution?: string;
    variantCount: number;
}) => serverPost<BatchQuoteResponse>("/viralClone/quoteBatchFromBlueprint", payload);

export const createBatchFromBlueprint = (payload: {
    requestId: string;
    blueprintId: string;
    title?: string;
    templateKey: string;
    aspectRatio: ViralCloneInput["aspectRatio"];
    resolution: string;
    imageModel?: string;
    videoModel?: string;
    imageQuality?: string;
    imageResolution?: string;
    variants: BatchVariantInput[];
}) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneBatch>("/viralClone/createBatchFromBlueprint", payload);
};

export const listViralCloneBatches = () =>
    serverGet<ViralCloneBatch[]>("/viralClone/listBatches");

export const getViralCloneBatch = (batchId: string) =>
    serverGet<ViralCloneBatch>(`/viralClone/getBatch?batchId=${encodeURIComponent(batchId)}`);

export const retryFailedBatchVariants = (batchId: string) =>
    serverPost<ViralCloneBatch>("/viralClone/retryFailedBatchVariants", { batchId });

export const cancelViralCloneBatch = (batchId: string) =>
    serverPost<ViralCloneBatch>("/viralClone/cancelBatch", { batchId });

export type ViralCloneRetryStage = "analyze" | "frame" | "video";

export const retryViralCloneStage = (jobId: string, stage: ViralCloneRetryStage) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/retryStage", { jobId, stage });
};

export const cancelViralCloneJob = (jobId: string) =>
    serverPost<ViralCloneJobDetail>("/viralClone/cancelJob", { jobId });

// ---------------- 官方「复刻模板」库与极简一键复刻 ----------------

export type TemplateStatus = "draft" | "published" | "offline" | "deleted";

export type TemplateSort = "recommended" | "hot" | "latest";

export type TemplateCategoryCount = {
    name: string;
    count: number;
};

export type TemplateModelOverrides = {
    videoModel?: string;
    imageModel?: string;
    resolution?: string;
    aspectRatio?: string;
    imageQuality?: string;
    imageResolution?: string;
};

export type TemplateGlobalSettings = {
    version: number;
    enabled: boolean;
    defaultCloneMode: CloneMode;
    defaultImageModel: string;
    defaultVideoModel: string;
    defaultResolution: string;
    defaultAspectRatio: ViralCloneInput["aspectRatio"];
    defaultImageQuality: "low" | "medium" | "high";
    defaultImageResolution: "1K" | "2K" | "4K" | "8K";
    defaultAudioStrategy: AudioStrategy;
    maxDurationSeconds: number;
    instruction: string;
};

export type TemplateImageSlot = {
    index: number;
    label: string;
    description: string;
    required: boolean;
};

export type PublicCloneTemplate = {
    id: string;
    title: string;
    description: string;
    category: string;
    tags: string[];
    coverUrl: string;
    sourceVideoUrl: string;
    durationMs: number;
    width: number;
    height: number;
    cloneMode: CloneMode;
    audioStrategy: AudioStrategy;
    maxImages: number;
    imageSlots: TemplateImageSlot[];
    useCount: number;
    createdAt: string;
};

export type PublicTemplatePage = {
    enabled: boolean;
    items: PublicCloneTemplate[];
    total: number;
    page: number;
    pageSize: number;
    categories: TemplateCategoryCount[];
};

export type AdminCloneTemplate = {
    id: string;
    version: number;
    title: string;
    description: string;
    category: string;
    tags: string[];
    coverStorageKey?: string;
    coverUrl: string;
    sourceVideoKey: string;
    sourceVideoUrl: string;
    sourceFrameKey?: string;
    sourceFrameUrl: string;
    durationMs: number;
    width: number;
    height: number;
    cloneMode: "" | CloneMode;
    effectiveCloneMode: CloneMode;
    prompt: string;
    framePrompt: string;
    audioStrategy: "" | AudioStrategy;
    effectiveAudioStrategy: AudioStrategy;
    modelOverrides: TemplateModelOverrides;
    effectiveVideoModel: string;
    hasOverride: boolean;
    maxImages: number;
    imageSlots: TemplateImageSlot[];
    sortWeight: number;
    useCount: number;
    status: TemplateStatus;
    createdAt: string;
    updatedAt: string;
};

export type AdminTemplatePage = {
    items: AdminCloneTemplate[];
    total: number;
    page: number;
    pageSize: number;
    categories: TemplateCategoryCount[];
};

export type SaveCloneTemplatePayload = {
    id?: string;
    version: number;
    title: string;
    description?: string;
    category?: string;
    tags?: string[];
    coverStorageKey?: string;
    sourceVideoKey: string;
    sourceFrameKey?: string;
    durationMs: number;
    width: number;
    height: number;
    cloneMode?: "" | CloneMode;
    prompt: string;
    framePrompt?: string;
    audioStrategy?: "" | AudioStrategy;
    modelOverrides?: TemplateModelOverrides;
    maxImages?: number;
    imageSlots?: TemplateImageSlot[];
    sortWeight: number;
    status: "draft" | "published" | "offline";
};

export type TemplateJobQuote = {
    templateId: string;
    cloneMode: CloneMode;
    audioStrategy: AudioStrategy;
    frameCredits: number;
    videoCredits: number;
    totalCredits: number;
    availableBalance: number;
    sufficientBalance: boolean;
    requiresBrowserCompose: boolean;
    videoMode: string;
};

export const listViralCloneTemplates = (params?: {
    keyword?: string;
    category?: string;
    sort?: TemplateSort;
    page?: number;
    pageSize?: number;
}) =>
    serverGet<PublicTemplatePage>(
        "/viralClone/listTemplates?" +
            new URLSearchParams({
                keyword: params?.keyword || "",
                category: params?.category || "",
                sort: params?.sort || "recommended",
                page: String(params?.page || 1),
                pageSize: String(params?.pageSize || 24),
            }),
    );

export const quoteViralCloneTemplateJob = (payload: {
    templateId: string;
    characterKeys?: string[];
    slotImages?: string[];
}) => serverPost<TemplateJobQuote>("/viralClone/quoteTemplateJob", payload);

export const createViralCloneTemplateJob = (payload: {
    requestId: string;
    templateId: string;
    characterKeys?: string[];
    slotImages?: string[];
    personaId?: string;
    personaSnapshot?: PersonaProfile;
}) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/createTemplateJob", payload);
};

export const getViralCloneTemplateSettings = () =>
    serverGet<TemplateGlobalSettings>("/viralClone/getTemplateSettings");

export const saveViralCloneTemplateSettings = (payload: TemplateGlobalSettings) =>
    serverPost<number>("/viralClone/saveTemplateSettings", payload);

export const adminListViralCloneTemplates = (params?: {
    keyword?: string;
    category?: string;
    status?: string;
    cloneMode?: string;
    page?: number;
    pageSize?: number;
}) =>
    serverGet<AdminTemplatePage>(
        "/viralClone/adminListTemplates?" +
            new URLSearchParams({
                keyword: params?.keyword || "",
                category: params?.category || "",
                status: params?.status || "",
                cloneMode: params?.cloneMode || "",
                page: String(params?.page || 1),
                pageSize: String(params?.pageSize || 20),
            }),
    );

export const saveViralCloneTemplate = (payload: SaveCloneTemplatePayload) =>
    serverPost<AdminCloneTemplate>("/viralClone/saveTemplate", payload);

export const batchUpdateViralCloneTemplates = (payload: {
    ids: string[];
    action: "publish" | "offline" | "category" | "delete";
    category?: string;
}) => serverPost<number>("/viralClone/batchUpdateTemplates", payload);

export const copyViralCloneTemplate = (id: string) =>
    serverPost<AdminCloneTemplate>("/viralClone/copyTemplate", { id });
