import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { TextBillingConfiguration, TokenCostEstimate, TokenUsageSummary } from "@/shared/lib/token-billing";
import type { AgentTimelineItem, SuspendedQuestionPayload } from "@/services/api/canvas-agent";
export type ScriptStage = "idea" | "outline" | "writing" | "completed" | "production";
export type ScriptContentType = "comicDrama" | "liveActionShort" | "animation" | "advertisement" | "musicVideo" | "storyShort";
export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

export type ScriptTemplateSection = { id: string; title: string; sectionType: string; guidance: string; sortOrder: number };
export type ScriptTemplate = {
    templateKey: string;
    category: string;
    name: string;
    description: string;
    contentType: ScriptContentType;
    genre: string;
    structureType: string;
    recommendedEpisodeCount: number;
    sections: ScriptTemplateSection[];
};

export type ScriptProjectSummary = {
    id: string;
    title: string;
    contentType: ScriptContentType;
    genre: string;
    logline: string;
    coverUrl: string;
    stage: ScriptStage;
    completionRate: number;
    episodeCount: number;
    targetEpisodeCount: number;
    productionStarted: boolean;
    revision: number;
    updatedAt: string;
};

export type ScriptProjectList = { projects: ScriptProjectSummary[]; total: number; page: number; pageSize: number };

export type ScriptOverview = {
    title: string;
    contentType: ScriptContentType;
    genre: string;
    logline: string;
    synopsis: string;
    targetDurationSeconds: number;
    targetEpisodeCount: number;
    narrativeStyle: string;
    theme: string;
    mainPlot: string;
    mainConflict: string;
    endingDirection: string;
};

export type OutlineSection = { id: string; sectionType: string; title: string; content: string; sortOrder: number };
export type StoryEvent = {
    id: string;
    outlineSectionId?: string | null;
    episodeId?: string | null;
    sceneId?: string | null;
    eventType: string;
    title: string;
    description: string;
    sortOrder: number;
};

export type ScriptCharacter = {
    id: string;
    name: string;
    gender?: string;
    identity: string;
    age: string;
    occupation: string;
    roleType: string;
    personality: string;
    valuesDescription: string;
    goal: string;
    desire: string;
    fear: string;
    motivation: string;
    appearanceDescription: string;
    habits: string;
    speechStyle: string;
    backgroundStory: string;
    characterArc: string;
    sortOrder: number;
};

export type CharacterRelation = {
    id: string;
    sourceCharacterId: string;
    targetCharacterId: string;
    relationshipType: string;
    relationshipDirection: "directed" | "bidirectional";
    storyStage: string;
    conflictDescription: string;
    description: string;
    sortOrder: number;
};

export type WorldSetting = { era: string; region: string; socialBackground: string; overallTone: string };
export type WorldItem = { id: string; itemType: string; name: string; description: string; sortOrder: number };
export type ScriptLocation = {
    id: string;
    name: string;
    spacePurpose: string;
    narrativeRole: string;
    defaultTime: string;
    weather: string;
    atmosphere: string;
    keyObjects: string;
    mainEvents: string;
    sortOrder: number;
};

export type EpisodeSummary = {
    id: string;
    episodeNumber: number;
    title: string;
    summary: string;
    keyEvents: string;
    mainConflict: string;
    climax: string;
    endingHook: string;
    openingHook?: string;
    targetDurationSeconds: number;
    completionStatus: "planning" | "draft" | "complete";
    sortOrder: number;
};

export type ScriptBlock = {
    id: string;
    blockType: "action" | "dialogue" | "narration" | "transition";
    characterId?: string | null;
    content: string;
    origin?: "original" | "adapted" | null;
    deliveryType?: "normal" | "os" | "vo" | "phone" | "broadcast" | null;
    emotionCue?: string | null;
    sortOrder: number;
};
export type ScriptScene = {
    id: string;
    locationId?: string | null;
    sceneNumber: number;
    title: string;
    interiorExterior: "interior" | "exterior" | "mixed";
    timeDescription: string;
    sceneGoal: string;
    actionSummary: string;
    transitionDescription: string;
    previousRelation: string;
    nextRelation: string;
    sortOrder: number;
    characterIds: string[];
    blocks: ScriptBlock[];
};
export type EpisodeDetail = { episode: EpisodeSummary; scenes: ScriptScene[] };

export type ScriptProjectDetail = {
    id: string;
    /** 原文类型；空串表示该项目不是由导入原文创建的。 */
    sourceType: ScriptSourceType | "";
    /** 导入模式：adapt 原文校对/改编，direct 剧本免改编直导。 */
    importMode?: ScriptSourceImportMode | "";
    overview: ScriptOverview;
    outlineSections: OutlineSection[];
    storyEvents: StoryEvent[];
    characters: ScriptCharacter[];
    characterRelations: CharacterRelation[];
    worldSetting: WorldSetting;
    worldItems: WorldItem[];
    locations: ScriptLocation[];
    episodes: EpisodeSummary[];
    stage: ScriptStage;
    completionRate: number;
    productionStarted: boolean;
    revision: number;
    createdAt: string;
    updatedAt: string;
    coverUrl: string;
};

export type MutationResult = { revision: number; stage: ScriptStage; completionRate: number; updatedAt: string };
export type ScriptVersionSummary = { id: string; versionName: string; changeSource: "manual" | "ai"; changeSummary: string; sourceRevision: number; createdAt: string };
export type ScriptVersionDetail = ScriptVersionSummary & { snapshotData: Record<string, unknown> };
export type ScriptAiDraft = {
    id: string;
    projectId: string;
    actionType: string;
    targetType: string;
    targetId?: string | null;
    baseRevision: number;
    instruction: string;
    sourceData: Record<string, unknown>;
    draftData: Record<string, unknown>;
    model: string;
    chargedCredits: CreditAmount;
    tokenUsage?: TokenUsageSummary;
    status: "pending" | "applied" | "discarded";
    createdAt: string;
};
export type AnalysisIssue = { id: string; category: string; severity: "info" | "warning" | "important"; episodeId?: string; sceneId?: string; blockId?: string; title: string; reason: string; suggestion: string; sortOrder: number };
export type AnalysisReport = { id: string; projectId: string; scopeType: "project" | "episode"; scopeId?: string; summary: string; model: string; chargedCredits: CreditAmount; tokenUsage?: TokenUsageSummary; sourceRevision: number; createdAt: string; issues: AnalysisIssue[] };
export type ReadinessItem = { key: string; status: "ready" | "suggested" | "warning" | "missing"; title: string; description: string; targetSection: string };
export type ProductionReadiness = { projectId: string; ready: boolean; items: ReadinessItem[] };

export type ScriptWorkspaceSection = "overview" | "outline" | "characters" | "world" | "episodes" | "source" | "directImport" | "storyBible" | "adaptation" | "versions";

export type NovelAdaptationSettings = {
    format: ScriptContentType;
    episodeCount: number;
    episodeDurationSeconds: number;
    pacing: "slow" | "balanced" | "fast";
    adaptationLevel: "faithful" | "balanced" | "bold";
};
/** 改编输入使用的原文片段：只有位置与引文，标识字段不进入上下文。 */
export type NovelAdaptationFactEvidence = { startOffset: number; endOffset: number; quote: string };
export type NovelAdaptationFact = { id: string; revision: number; itemType: StoryBibleItemType; name: string; summary: string; storyTime: string; evidences: NovelAdaptationFactEvidence[] };
export type NovelAdaptationDraftSource = { draftId: string; stage: "outline" | "episodes" | "episode"; settings: NovelAdaptationSettings; facts: NovelAdaptationFact[]; status: ScriptAiDraft["status"] };
export type NovelAdaptationImpact = { targetType: string; targetId: string; factId: string; factName: string | null; factRevision: number; currentRevision: number | null; needsReview: boolean };
export type NovelAdaptationConsistencyIssue = { category: string; severity: "info" | "warning"; title: string; description: string; factId: string; targetType: string; targetId: string };

/** 改编阶段，与后端 GenerateRequest.stage 取值一致。 */
export type NovelAdaptationStage = "overview" | "characters" | "world" | "outline" | "episodes" | "episode";
/** 全书改编任务状态。 */
export type NovelAdaptationJobStatus = "queued" | "running" | "awaiting" | "completed" | "failed" | "canceled";
/** 全书改编设置：不含集数，集数在全书策略生成后由用户确认锁定。 */
export type WholeBookAdaptationOptions = {
    format: ScriptContentType;
    episodeDurationSeconds: number;
    pacing: "slow" | "balanced" | "fast";
    adaptationLevel: "faithful" | "balanced" | "bold";
};
/** 模型建议的故事阶段，recommendedEpisodes 只是建议值。 */
export type WholeBookAdaptationArc = { title: string; summary: string; sourceKeys: string[]; recommendedEpisodes: number };
/** 全书统一策略，是确认集数的唯一依据。 */
export type WholeBookAdaptationStrategy = { mainPlot: string; ending: string; reasoning: string; compression: string; arcs: WholeBookAdaptationArc[] };
/** 服务端固定生成的分集身份，模型只能填写内容。 */
export type WholeBookAdaptationSlot = { id: string; episodeNumber: number; sortOrder: number; arcIndex: number };
export type WholeBookAdaptationQuote = { revision: number; phase: string; calls: number; credits: CreditAmount; fingerprint: string; billingConfiguration?: TextBillingConfiguration; costEstimate?: TokenCostEstimate };
/** 全书改编单个工作单元的实时进度与消耗明细。 */
export type WholeBookAdaptationUnitProgress = {
    key: string;
    phase: string;
    stage: string;
    label: string;
    status: "pending" | "running" | "completed" | "failed" | string;
    consumedCredits: CreditAmount;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    detail: string;
};
/** 全书改编任务视图，素材与策略阶段的进度、策略、创建时间与单元消耗明细都在这里。 */
export type WholeBookAdaptationJob = {
    jobId: string;
    phase: "materials" | "planning" | "drafts";
    stage: string;
    status: NovelAdaptationJobStatus;
    totalUnits: number;
    processedUnits: number;
    credits: CreditAmount;
    refundedCredits: CreditAmount;
    errorMessage: string;
    revision: number;
    retryCount: number;
    options: WholeBookAdaptationOptions;
    strategy: WholeBookAdaptationStrategy | null;
    lockedEpisodeCount: number;
    slots: WholeBookAdaptationSlot[];
    /** 升级前遗留的分阶段任务，不承接新的确认操作。 */
    historical: boolean;
    createdAt?: string | null;
    units?: WholeBookAdaptationUnitProgress[];
};

/** 逐集正文生成模式：只出草稿先审阅，或生成后立即写入正式剧本。 */
export type EpisodeBodiesMode = "draft" | "apply";
/** 逐集正文批量报价：本次要生成的分集、调用次数与Token费率信息。 */
export type EpisodeBodiesQuote = { revision: number; episodes: number; calls: number; credits: CreditAmount; fingerprint: string; episodeIds: string[]; billingConfiguration?: TextBillingConfiguration; costEstimate?: TokenCostEstimate };
/** 逐集正文单集生成单元的实时进度与消耗明细。 */
export type EpisodeBodiesUnitProgress = {
    key: string;
    episodeId: string;
    episodeNumber: number;
    label: string;
    status: "pending" | "running" | "completed" | "failed" | string;
    consumedCredits: CreditAmount;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    detail: string;
};
/** 逐集正文批量任务进度，分集身份由全书改编固定，这里只反映生成到第几集及各集消耗。 */
export type EpisodeBodiesJob = {
    jobId: string;
    phase: string;
    status: NovelAdaptationJobStatus;
    /** 本次任务的生成模式，用于区分结果去向。 */
    mode: EpisodeBodiesMode;
    totalEpisodes: number;
    processedEpisodes: number;
    credits: CreditAmount;
    refundedCredits: CreditAmount;
    errorMessage: string;
    revision: number;
    retryCount: number;
    /** 失败或取消后仍未完成的分集，续跑只重做这些分集。 */
    failedEpisodeIds: string[];
    createdAt?: string | null;
    units?: EpisodeBodiesUnitProgress[];
};

export type ScriptSourceType = "novel" | "script";
export type ScriptSourceImportMode = "adapt" | "direct";
export type ScriptSourceDirectImportStatus = "none" | "ready" | "confirmed";
export type ScriptSourceFileEncoding = "UTF-8" | "GB18030";
/** 原文导入任务状态，与 script_source_import_tasks.status 对齐。 */
export type ScriptSourceImportTaskStatus = "queued" | "running" | "completed" | "failed";
/** 原文章节或场次，偏移基于规范化正文。 */
export type ScriptSourceSection = {
    id: string;
    parentId: string | null;
    sectionType: "chapter" | "scene";
    title: string;
    startOffset: number;
    endOffset: number;
    sortOrder: number;
    needsReview: boolean;
};
export type ScriptSourceTree = {
    documentId: string;
    sourceType: ScriptSourceType;
    fileName: string;
    revision: number;
    /** 用户确认过的结构修订号，与 revision 相等才允许启动故事知识库分析。 */
    confirmedRevision: number | null;
    warning: string;
    sections: ScriptSourceSection[];
};
export type ScriptSourceSectionDetail = { section: ScriptSourceSection; content: string; revision: number };
export type ScriptSourceImportStatus = {
    projectId: string;
    documentId: string;
    taskId: string;
    status: ScriptSourceImportTaskStatus;
    stage: string;
    processedSections: number;
    totalSections: number;
    errorMessage: string;
    warning: string;
    fileName: string;
    /** TXT 采用的明确编码，DOCX 与 DOC 为 null。 */
    textEncoding: string | null;
    revision: number;
    confirmedRevision: number | null;
    importMode?: ScriptSourceImportMode;
    directImportStatus?: ScriptSourceDirectImportStatus;
};
export type ScriptSourceUploadResult = { projectId: string; documentId: string; taskId: string; importMode?: ScriptSourceImportMode };

export type DirectImportCharacterDraft = {
    id: string;
    name: string;
    gender?: string;
    identity: string;
    age: string;
    occupation: string;
    roleType: string;
    personality: string;
    appearanceDescription: string;
    backgroundStory: string;
    speechStyle: string;
};
export type DirectImportLocationDraft = {
    id: string;
    name: string;
    defaultTime: string;
    atmosphere: string;
    spacePurpose: string;
};
export type DirectImportBlockDraft = {
    id: string;
    blockType: "action" | "dialogue" | "narration" | "transition";
    characterId: string;
    characterName: string;
    content: string;
    startLine: number;
    endLine: number;
    needsReview: boolean;
    sourceMethod: string;
};
export type DirectImportSceneDraft = {
    id: string;
    sceneCode: string;
    title: string;
    locationId: string;
    locationName: string;
    interiorExterior: "interior" | "exterior" | "mixed";
    timeDescription: string;
    actionSummary: string;
    startLine: number;
    endLine: number;
    needsReview: boolean;
    sourceMethod: string;
    characterIds: string[];
    blocks: DirectImportBlockDraft[];
};
export type DirectImportEpisodeDraft = {
    id: string;
    episodeNumber: number;
    title: string;
    summary: string;
    startLine: number;
    endLine: number;
    sceneCount: number;
    blockCount: number;
    reviewCount: number;
    needsAiReview: boolean;
    sourceMethod: string;
    scenes: DirectImportSceneDraft[];
};
export type DirectImportHeaderMeta = {
    title: string;
    logline: string;
    synopsis: string;
    genre: string;
    narrativeStyle: string;
};
export type DirectImportCoverageStats = {
    totalLines: number;
    nonEmptyLines: number;
    classifiedLines: number;
    reviewLines: number;
    episodeCount: number;
    sceneCount: number;
    blockCount: number;
    characterCount: number;
    locationCount: number;
    coverageRate: number;
};
export type DirectImportPreview = {
    documentId: string;
    projectId: string;
    fileName: string;
    importMode: "direct";
    status: "ready" | "confirmed" | "none";
    revision: number;
    sourceRevision: number;
    warning: string;
    header: DirectImportHeaderMeta;
    stats: DirectImportCoverageStats;
    characters: DirectImportCharacterDraft[];
    locations: DirectImportLocationDraft[];
    episodes: DirectImportEpisodeDraft[];
    confirmedAt: string | null;
};
export type DirectImportAiRecognizeQuote = {
    revision: number;
    episodeCount: number;
    lineCount: number;
    model: string;
    billingConfiguration?: TextBillingConfiguration;
    costEstimate?: TokenCostEstimate;
};
export type DirectImportAiRecognizeResponse = {
    preview: DirectImportPreview;
    tokenUsage?: TokenUsageSummary;
    updatedEpisodes: number;
};
export type DirectImportAiEnrichQuote = {
    revision: number;
    episodeCount: number;
    characterCount: number;
    locationCount: number;
    model: string;
    billingConfiguration?: TextBillingConfiguration;
    costEstimate?: TokenCostEstimate;
};
export type DirectImportAiEnrichResponse = {
    preview: DirectImportPreview;
    tokenUsage?: TokenUsageSummary;
};
export type DirectImportConfirmResult = {
    projectRevision: number;
    stage: ScriptStage;
    completionRate: number;
    episodeCount: number;
    sceneCount: number;
    blockCount: number;
    characterCount: number;
    locationCount: number;
    directImportRevision: number;
};

/** 原文定位请求，偏移为规范化正文 UTF-16 起点含、终点不含；key 变化时重新定位。 */
export type ScriptSourceFocus = { start: number; end: number; key: string };

export type StoryBibleItemType = "character" | "location" | "relationship" | "event" | "storyline";
export type StoryBibleItemStatus = "pending" | "confirmed" | "rejected";
/** 分析任务状态，与 story_bible_analysis_jobs.status 对齐。 */
export type StoryBibleJobStatus = "queued" | "running" | "retryable" | "completed" | "partial" | "failed" | "canceled";
export type StoryBibleQuickConfiguration = { contextWindowTokens: number; maximumInputCharacters: number; maximumOutputTokens: number; maximumSupplementCalls: number };
export type StoryBibleAnalysisGap = { sectionId: string; title: string; startOffset: number; endOffset: number; reason: string };
/** 单个故事知识库分析工作单元（批次或故事线归纳）的实时进度与积分消耗明细。 */
export type StoryBibleUnitProgress = {
    id: string;
    unitType: string;
    unitKey: string;
    label: string;
    status: "pending" | "running" | "completed" | "split" | "gap" | string;
    consumedCredits: CreditAmount;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    detail: string;
};
export type StoryBibleQuote = { model: string; billableChars: number; credits: CreditAmount; tierMinChars: number; tierMaxChars: number | null; sourceRevision: number; pricingRevision: number; estimatedBatches: number; quickConfiguration: StoryBibleQuickConfiguration; billingConfiguration?: TextBillingConfiguration; costEstimate?: TokenCostEstimate };
/** AI 识别原文章节的免费报价结果。 */
export type ScriptSourceDetectChaptersQuote = {
    revision: number;
    candidateCount: number;
    model: string;
    billingConfiguration?: TextBillingConfiguration;
    costEstimate?: TokenCostEstimate;
};
/** 由小说面板发起、交由右侧 Nana 助手对话流内联确认的待执行任务。 */
export type PendingNovelAction =
    | {
          kind: "detectChapters";
          model: string;
          expectedRevision: number;
          candidateCount: number;
          billingRate: string;
          costEstimate?: TokenCostEstimate;
      }
    | {
          kind: "storyBibleAnalysis";
          model: string;
          sectionIds: string[];
          scopeLabel: string;
          clientRequestId: string;
          quote: StoryBibleQuote;
          billingRate: string;
      }
    | {
          kind: "wholeBookAdaptation";
          model: string;
          options: WholeBookAdaptationOptions;
          clientRequestId: string;
          startLabel: string;
          hasExistingJob: boolean;
          quote: WholeBookAdaptationQuote;
          billingRate: string;
      }
    | {
          kind: "episodeBodies";
          model: string;
          mode: EpisodeBodiesMode;
          episodeIds: string[];
          clientRequestId: string;
          quote: EpisodeBodiesQuote;
          billingRate: string;
      };
export type StoryBibleJob = {
    jobId: string;
    status: StoryBibleJobStatus;
    stage: string;
    processedUnits: number;
    totalUnits: number;
    model: string;
    billableChars: number;
    credits: CreditAmount;
    sectionIds: string[];
    errorMessage: string;
    createdAt: string | null;
    creditBalance: CreditAmount | null;
    supplementCalls: number;
    gaps: StoryBibleAnalysisGap[];
    refundedCredits: CreditAmount;
    units?: StoryBibleUnitProgress[];
};
export type StoryBibleItem = {
    id: string;
    itemType: StoryBibleItemType;
    name: string;
    summary: string;
    attributes: Record<string, unknown>;
    origin: "ai" | "manual";
    status: StoryBibleItemStatus;
    locked: boolean;
    suggestForItemId: string | null;
    narrativeOffset: number | null;
    storyTime: string;
    storyTimeStatus: "known" | "uncertain";
    revision: number;
    aliases: string[];
    evidenceCount: number;
    suggestionCount: number;
};
export type StoryBibleItemPage = { items: StoryBibleItem[]; total: number; page: number; pageSize: number };
export type StoryBibleLinkRole = "relation_source" | "relation_target" | "participant" | "location" | "storyline_event";
export type StoryBibleLink = { relatedItemId: string; relatedName: string; relatedType: StoryBibleItemType; role: StoryBibleLinkRole };
export type StoryBibleEvidence = { id: string; aliasId: string | null; startOffset: number; endOffset: number; quote: string };
export type StoryBibleItemDetail = {
    item: StoryBibleItem;
    aliases: Array<{ id: string; alias: string }>;
    links: StoryBibleLink[];
    referencedBy: StoryBibleLink[];
    evidences: StoryBibleEvidence[];
    suggestions: StoryBibleItemDetail[];
};
export type StoryBibleSaveItemInput = {
    projectId: string;
    itemId?: string;
    expectedRevision: number;
    itemType: StoryBibleItemType;
    name: string;
    summary: string;
    attributes: Record<string, unknown>;
    aliases: string[];
    links?: Array<{ relatedItemId: string; role: StoryBibleLinkRole }>;
    storyTime: string;
    storyTimeStatus: "known" | "uncertain";
};
/** 剧本对话式编剧助手历史消息。 */
export type ScriptAgentHistoryMessage = {
    id: string;
    role: "user" | "assistant" | string;
    text: string;
    meta?: string | null;
    createdAt?: string | null;
};

/** 剧本对话式编剧助手推荐的可执行草稿动作。 */
export type ScriptAgentActionRecommendation = {
    actionType: string;
    label: string;
    description: string;
    instruction: string;
    targetType: string;
    targetId: string;
    targetLabel: string;
    episodeDurationSeconds?: number | null;
};

/** 剧本对话式编剧助手生成的待确认写入提案（支持概览、大纲、人物、世界观）。 */
export type ScriptAgentProposedWrite = {
    id: string;
    targetSection: "overview" | "outline" | "characters" | "world" | string;
    title: string;
    summary: string;
    hasExistingContent: boolean;
    overwrittenFields: string[];
    payload: Record<string, unknown>;
};

/** 剧本对话式编剧助手单轮回复。 */
export type ScriptAgentChatResponse = {
    sessionId: string;
    messageId: string;
    reply: string;
    recommendations: ScriptAgentActionRecommendation[];
    proposedWrites?: ScriptAgentProposedWrite[];
    tokenUsage?: TokenUsageSummary;
};

/** 剧本对话式编剧助手运行中的回合实时快照。 */
export type ScriptAgentActiveTurn = {
    requestId: string;
    status: string;
    liveTimeline: AgentTimelineItem[];
    streamingText: string;
    draftIds: string[];
};

/** 剧本对话式编剧助手会话历史响应。 */
export type ScriptAgentHistoryResponse = {
    sessionId: string;
    messages: ScriptAgentHistoryMessage[];
    skillIds?: number[];
    timeline?: AgentTimelineItem[];
    suspendedQuestion?: SuspendedQuestionPayload | null;
    activeTurn?: ScriptAgentActiveTurn | null;
};
