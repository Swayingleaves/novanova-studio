import { serverGet, serverPost } from "./server-request";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";
import type { ProductDetails } from "./ecommerce";
import type { AudioStrategy, CloneMode, ViralCloneKey } from "@/features/viral-clone/modes";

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
    clipStorageKey?: string;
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
};

export type ShotScriptData = {
    title?: string;
    cameraMotion?: string;
    actionDescription?: string;
    dialogue?: string;
    imagePrompt: string;
    videoPrompt: string;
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
    toolKey: ViralCloneKey;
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
};

export type ViralCloneJobDetail = {
    jobId: string;
    toolKey: ViralCloneKey;
    status: string;
    progress: number;
    pauseAtCheckpoints: boolean;
    audioStrategy: AudioStrategy;
    inputs: ViralCloneInput;
    sourceVideoUrl?: string;
    characterUrls: string[];
    productUrls: string[];
    analysisSummary?: AnalysisSummary;
    resultData?: ViralCloneResultData;
    shots: ViralCloneShot[];
    errorMessage?: string;
    createdAt: string;
    updatedAt: string;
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
) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/confirmScript", { jobId, shots });
};

export const regenerateViralCloneShotFrame = (jobId: string, shotIndex: number, imagePrompt?: string) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/regenerateShotFrame", { jobId, shotIndex, imagePrompt });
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
};

export const completeViralCloneComposition = (payload: CompleteViralCloneCompositionRequest) =>
    serverPost<ViralCloneJobDetail>("/viralClone/completeComposition", payload);

export type ViralCloneRetryStage = "analyze" | "frame" | "video";

export const retryViralCloneStage = (jobId: string, stage: ViralCloneRetryStage) => {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ViralCloneJobDetail>("/viralClone/retryStage", { jobId, stage });
};

export const cancelViralCloneJob = (jobId: string) =>
    serverPost<ViralCloneJobDetail>("/viralClone/cancelJob", { jobId });
