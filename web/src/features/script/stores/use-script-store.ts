"use client";

import { translateMessage as translate } from "@/features/locale/translate";

import { nanoid } from "nanoid";
import { create } from "zustand";

import { ServerApiError } from "@/services/api/server-request";
import {
    getScriptEpisode,
    getScriptProject,
    deleteScriptEpisode,
    listScriptAiDrafts,
    listScriptProjects,
    listScriptVersions,
    saveScriptCharacters,
    saveScriptEpisode,
    saveScriptOutline,
    saveScriptOverview,
    saveScriptWorld,
    updateScriptCover,
    reorderScriptEpisodes,
} from "@/services/api/script";

import { createScriptSaveScheduler } from "../services/script-save-scheduler";
import type {
    CharacterRelation,
    EpisodeBodiesJob,
    EpisodeDetail,
    MutationResult,
    OutlineSection,
    PendingNovelAction,
    SaveStatus,
    ScriptAiDraft,
    ScriptCharacter,
    ScriptLocation,
    ScriptOverview,
    ScriptProjectDetail,
    ScriptProjectSummary,
    ScriptVersionSummary,
    StoryBibleJob,
    StoryEvent,
    WholeBookAdaptationJob,
    WorldItem,
    WorldSetting,
} from "../types";

type ProjectQuery = { page: number; pageSize: number; keyword?: string; stage?: string; contentType?: string };

type NovelRefreshDomain = "source" | "storyBible" | "adaptation";

type ScriptStore = {
    projects: ScriptProjectSummary[];
    projectTotal: number;
    project: ScriptProjectDetail | null;
    episodes: Record<string, EpisodeDetail>;
    drafts: ScriptAiDraft[];
    versions: ScriptVersionSummary[];
    aiTarget: { targetType: string; targetId?: string; label: string } | null;
    /** 右侧 Nana 助手当前选定的文本模型（小说与剧本面板统一共享）。 */
    assistantModel: string;
    /** 由中间小说面板触发、等待用户在右侧 Nana 对话流中点击确认的报价任务。 */
    pendingNovelAction: PendingNovelAction | null;
    /** 当前项目的故事知识库实时分析任务进度（供中间面板与右侧 Nana 助手共享，新建对话可重新展示）。 */
    storyBibleJob: StoryBibleJob | null;
    /** 当前项目的全书改编实时任务进度（供中间面板与右侧 Nana 助手共享）。 */
    wholeBookJob: WholeBookAdaptationJob | null;
    /** 当前项目的分集正文批量实时任务进度（供中间面板与右侧 Nana 助手共享）。 */
    episodeBodiesJob: EpisodeBodiesJob | null;
    /** 当前项目最近的分集正文批量历史任务列表（最新在前，用于在 Nana 助手中保留多条历史卡片）。 */
    episodeBodiesJobs: EpisodeBodiesJob[];
    /** 小说三大板块（原文 / 世界知识库 / 小说拆解）的自动刷新信号，由 Nana 工具执行完成后触发。 */
    novelRefreshKeys: Record<NovelRefreshDomain, number>;
    /** AI 剧本助手抽屉是否展开。分集卡片、大纲工作区和人物设定都从这里唤起同一个助手。 */
    assistantOpen: boolean;
    aiActionRequest: { action: string; target: { targetType: string; targetId?: string; label: string }; id: number } | null;
    loading: boolean;
    error: string;
    saveStatus: SaveStatus;
    saveError: string;
    hasUnsaved: boolean;
    loadProjects: (query: ProjectQuery) => Promise<void>;
    loadProject: (projectId: string) => Promise<void>;
    reloadProject: () => Promise<void>;
    loadEpisode: (episodeId: string) => Promise<EpisodeDetail>;
    loadSupportingData: () => Promise<void>;
    saveAll: () => Promise<boolean>;
    /** 确保所有待保存修改已落盘：idle/saved 直接返回 true，conflict 返回 false，dirty/error/saving 自动执行 saveAll()。 */
    ensureSaved: () => Promise<boolean>;
    /** 丢弃本地未保存的修改：清空保存队列并重载云端版本。 */
    discardUnsaved: () => void;
    updateOverview: (overview: ScriptOverview) => void;
    updateCover: (coverUrl: string) => Promise<void>;
    updateOutline: (sections: OutlineSection[], events: StoryEvent[]) => void;
    updateCharacters: (characters: ScriptCharacter[], relations: CharacterRelation[]) => void;
    deleteCharacters: (characterIds: string[]) => Promise<void>;
    updateWorld: (worldSetting: WorldSetting, worldItems: WorldItem[], locations: ScriptLocation[]) => void;
    /** 新建空白分集，返回其标识；项目未加载时返回空串。 */
    createEpisode: () => string;
    updateEpisode: (detail: EpisodeDetail) => void;
    reorderEpisodes: (episodeIds: string[]) => void;
    deleteEpisode: (episodeId: string) => Promise<void>;
    setAiTarget: (target: { targetType: string; targetId?: string; label: string } | null) => void;
    setAssistantModel: (model: string) => void;
    setPendingNovelAction: (action: PendingNovelAction | null) => void;
    setStoryBibleJob: (job: StoryBibleJob | null) => void;
    setWholeBookJob: (job: WholeBookAdaptationJob | null) => void;
    setEpisodeBodiesJob: (job: EpisodeBodiesJob | null) => void;
    setEpisodeBodiesJobs: (jobs: EpisodeBodiesJob[]) => void;
    bumpNovelRefresh: (domain: NovelRefreshDomain) => void;
    setAssistantOpen: (open: boolean) => void;
    /** 从分集卡片的 AI 按钮发起：设置助手目标、预选动作并打开助手，所有交互都在 Nana 助手内完成。 */
    requestAiAction: (target: { targetType: string; targetId?: string; label: string }, action: string) => void;
    clearAiActionRequest: () => void;
    replaceDrafts: (drafts: ScriptAiDraft[]) => void;
    replaceVersions: (versions: ScriptVersionSummary[]) => void;
    retrySave: () => void;
    reset: () => void;
};

type ScriptStoreReference = {
    setState: (partial: Partial<ScriptStore> | ((state: ScriptStore) => Partial<ScriptStore>)) => void;
};

let storeReference: ScriptStoreReference;
let projectLoadGeneration = 0;
let projectListLoadGeneration = 0;
const episodeLoadRequests = new Map<string, Promise<EpisodeDetail>>();
/** 只存在于本地、尚未落库的分集标识。这类分集可以直接丢弃，不需要等服务端。 */
const localOnlyEpisodeIds = new Set<string>();

const saveScheduler = createScriptSaveScheduler({
    isConflict: (error) => error instanceof ServerApiError && (error.status === 409 || error.code === 4004),
    onStatusChange: (status, error) => {
        storeReference.setState({
            saveStatus: status,
            saveError: error instanceof Error ? error.message : error ? String(error) : "",
            hasUnsaved: status === "dirty",
        });
    },
});

function applyMutation(projectId: string, result: MutationResult) {
    storeReference.setState((state) => state.project?.id === projectId ? {
        project: {
            ...state.project,
            revision: result.revision,
            stage: result.stage,
            completionRate: result.completionRate,
            updatedAt: result.updatedAt,
        },
    } : {});
}

export const useScriptStore = create<ScriptStore>()((set, get) => ({
    projects: [],
    projectTotal: 0,
    project: null,
    episodes: {},
    drafts: [],
    versions: [],
    aiTarget: null,
    assistantModel: "",
    pendingNovelAction: null,
    storyBibleJob: null,
    wholeBookJob: null,
    episodeBodiesJob: null,
    episodeBodiesJobs: [],
    novelRefreshKeys: { source: 0, storyBible: 0, adaptation: 0 },
    assistantOpen: false,
    aiActionRequest: null,
    loading: false,
    error: "",
    saveStatus: "idle",
    saveError: "",
    hasUnsaved: false,
    loadProjects: async (query) => {
        const loadGeneration = ++projectListLoadGeneration;
        set({ loading: true, error: "" });
        try {
            const result = await listScriptProjects(query);
            if (loadGeneration === projectListLoadGeneration) {
                set({ projects: result.projects, projectTotal: result.total, loading: false });
            }
        } catch (error) {
            if (loadGeneration !== projectListLoadGeneration) return;
            const message = error instanceof Error ? error.message : translate("script.couldNotLoadScriptProjects");
            set({ loading: false, error: error instanceof ServerApiError && error.status === 403 ? `403：${message}` : message });
        }
    },
    loadProject: async (projectId) => {
        const loadGeneration = ++projectLoadGeneration;
        saveScheduler.reset();
        localOnlyEpisodeIds.clear();
        set({ project: null, loading: true, error: "", saveStatus: "idle", saveError: "", hasUnsaved: false, episodes: {}, drafts: [], versions: [], aiTarget: null, pendingNovelAction: null, storyBibleJob: null, wholeBookJob: null, episodeBodiesJob: null, episodeBodiesJobs: [], novelRefreshKeys: { source: 0, storyBible: 0, adaptation: 0 } });
        try {
            const project = await getScriptProject(projectId);
            if (loadGeneration === projectLoadGeneration) set({ project, loading: false });
        } catch (error) {
            if (loadGeneration === projectLoadGeneration) {
                set({ loading: false, error: error instanceof Error ? error.message : translate("script.couldNotLoadTheScript") });
                throw error;
            }
        }
    },
    reloadProject: async () => {
        const projectId = get().project?.id;
        if (!projectId) return;
        // 原地刷新：不清空已加载的分集场次、任务和草稿，只重新拉取项目与已展开分集，避免批量生成后场次显示“尚未加载”。
        const cachedEpisodeIds = Object.keys(get().episodes);
        const loadGeneration = ++projectLoadGeneration;
        saveScheduler.reset();
        localOnlyEpisodeIds.clear();
        try {
            const [project, details] = await Promise.all([
                getScriptProject(projectId),
                Promise.all(cachedEpisodeIds.map((id) => getScriptEpisode(projectId, id).catch(() => null))),
            ]);
            if (loadGeneration !== projectLoadGeneration || get().project?.id !== projectId) return;
            const episodes: Record<string, EpisodeDetail> = {};
            for (const detail of details) {
                if (detail && project.episodes.some((episode) => episode.id === detail.episode.id)) episodes[detail.episode.id] = detail;
            }
            set({ project, episodes, error: "", saveStatus: "idle", saveError: "", hasUnsaved: false });
            await get().loadSupportingData();
        } finally {
            saveScheduler.resume();
        }
    },
    loadEpisode: async (episodeId) => {
        const cached = get().episodes[episodeId];
        if (cached) return cached;
        const projectId = get().project?.id;
        if (!projectId) throw new Error(translate("script.theScriptProjectIsNotLoadedYet"));
        const loadGeneration = projectLoadGeneration;
        const requestKey = `${loadGeneration}:${episodeId}`;
        const pendingRequest = episodeLoadRequests.get(requestKey);
        if (pendingRequest) return pendingRequest;
        const request = getScriptEpisode(projectId, episodeId).then((detail) => {
            if (projectLoadGeneration !== loadGeneration || get().project?.id !== projectId) throw new Error(translate("script.theScriptProjectHasChangedReopenTheEpisode"));
            set((state) => ({ episodes: { ...state.episodes, [episodeId]: detail } }));
            return detail;
        }).finally(() => { episodeLoadRequests.delete(requestKey); });
        episodeLoadRequests.set(requestKey, request);
        return request;
    },
    loadSupportingData: async () => {
        const projectId = get().project?.id;
        if (!projectId) return;
        try {
            const [drafts, versions] = await Promise.all([
                listScriptAiDrafts(projectId),
                listScriptVersions(projectId),
            ]);
            if (get().project?.id === projectId) set({ drafts, versions, error: "" });
        } catch (error) {
            if (get().project?.id === projectId) {
                const message = error instanceof Error ? error.message : translate("script.unknownError");
                set({ error: translate("script.couldNotLoadSupportingScriptDataCount", { value0: message }) });
            }
            throw error;
        }
    },
    updateCover: async (coverUrl) => {
        const project = get().project;
        if (!project) throw new Error(translate("script.theScriptProjectIsNotLoadedYet"));
        const saved = await updateScriptCover(project.id, coverUrl);
        if (get().project?.id === project.id) {
            set((state) => state.project ? { project: { ...state.project, coverUrl: saved.coverUrl } } : {});
        }
    },
    updateOverview: (overview) => {
        const current = get().project;
        // 内容没变就不回写：后端会把概览保存当作全项目粒度的上游变更，空回写会让漫剧所有已采用的提示词失效
        if (current && JSON.stringify(current.overview) === JSON.stringify(overview)) {
            return;
        }
        const saveGeneration = projectLoadGeneration;
        set((state) => state.project ? { project: { ...state.project, overview } } : {});
        saveScheduler.schedule("overview", async () => {
            const project = get().project;
            if (!project || saveGeneration !== projectLoadGeneration) return;
            const result = await saveScriptOverview(project.id, project.revision, project.overview);
            if (saveGeneration === projectLoadGeneration) applyMutation(project.id, result);
        });
    },
    updateOutline: (outlineSections, storyEvents) => {
        const current = get().project;
        // 同理：大纲属于全项目粒度的上游，空回写会把漫剧所有已采用的提示词标成需要更新
        if (current && JSON.stringify(current.outlineSections) === JSON.stringify(outlineSections)
                && JSON.stringify(current.storyEvents) === JSON.stringify(storyEvents)) {
            return;
        }
        const saveGeneration = projectLoadGeneration;
        set((state) => state.project ? { project: { ...state.project, outlineSections, storyEvents } } : {});
        saveScheduler.schedule("outline", async () => {
            const project = get().project;
            if (!project || saveGeneration !== projectLoadGeneration) return;
            const result = await saveScriptOutline(project.id, project.revision, project.outlineSections, project.storyEvents);
            if (saveGeneration === projectLoadGeneration) applyMutation(project.id, result);
        });
    },
    updateCharacters: (characters, characterRelations) => {
        const current = get().project;
        if (current && JSON.stringify(current.characters) === JSON.stringify(characters)
                && JSON.stringify(current.characterRelations) === JSON.stringify(characterRelations)) {
            return;
        }
        const saveGeneration = projectLoadGeneration;
        set((state) => state.project ? { project: { ...state.project, characters, characterRelations } } : {});
        saveScheduler.schedule("characters", async () => {
            const project = get().project;
            if (!project || saveGeneration !== projectLoadGeneration) return;
            const result = await saveScriptCharacters(project.id, project.revision, project.characters, project.characterRelations);
            if (saveGeneration === projectLoadGeneration) applyMutation(project.id, result);
        });
    },
    deleteCharacters: async (characterIds) => {
        const initialProject = get().project;
        if (!initialProject || !characterIds.length) return;
        const saved = await get().ensureSaved();
        if (!saved) {
            throw new Error(get().saveError || translate("script.waitUntilChangesAreSavedBeforeDeletingCharacters"));
        }
        const project = get().project;
        if (!project) return;
        const removing = new Set(characterIds);
        const characters = project.characters.filter((character) => !removing.has(character.id))
            .map((character, sortOrder) => ({ ...character, sortOrder }));
        if (characters.length === project.characters.length) return;
        const relations = project.characterRelations.filter((relation) => !removing.has(relation.sourceCharacterId) && !removing.has(relation.targetCharacterId))
            .map((relation, sortOrder) => ({ ...relation, sortOrder }));
        const result = await saveScriptCharacters(project.id, project.revision, characters, relations);
        if (get().project?.id !== project.id) return;
        applyMutation(project.id, result);
        try {
            await get().reloadProject();
        } catch {
            throw new Error(translate("script.charactersDeletedButTheProjectCouldNotBeReloadedRefresh"));
        }
    },
    updateWorld: (worldSetting, worldItems, locations) => {
        const saveGeneration = projectLoadGeneration;
        set((state) => state.project ? { project: { ...state.project, worldSetting, worldItems, locations } } : {});
        saveScheduler.schedule("world", async () => {
            const project = get().project;
            if (!project || saveGeneration !== projectLoadGeneration) return;
            const result = await saveScriptWorld(project.id, project.revision, project.worldSetting, project.worldItems, project.locations);
            if (saveGeneration === projectLoadGeneration) applyMutation(project.id, result);
        });
    },
    createEpisode: () => {
        const project = get().project;
        if (!project) return "";
        const episodeNumber = project.episodes.length + 1;
        const id = nanoid();
        const episodeCount = Math.max(1, project.overview.targetEpisodeCount);
        const derivedSeconds = project.overview.targetDurationSeconds > 0
            ? (episodeCount > 1 && project.overview.targetDurationSeconds >= episodeCount * 30
                ? Math.round(project.overview.targetDurationSeconds / episodeCount)
                : project.overview.targetDurationSeconds)
            : 180;
        const targetDurationSeconds = Math.min(600, Math.max(30, derivedSeconds));
        get().updateEpisode({
            episode: { id, episodeNumber, title: translate("script.episodeCount", { value0: episodeNumber }), summary: "", keyEvents: "", mainConflict: "", climax: "", endingHook: "", openingHook: "", targetDurationSeconds, completionStatus: "planning", sortOrder: project.episodes.length },
            scenes: [],
        });
        return id;
    },
    updateEpisode: (detail) => {
        const saveGeneration = projectLoadGeneration;
        if (!get().project?.episodes.some((episode) => episode.id === detail.episode.id)) {
            localOnlyEpisodeIds.add(detail.episode.id);
        }
        set((state) => ({
            episodes: { ...state.episodes, [detail.episode.id]: detail },
            project: state.project ? {
                ...state.project,
                episodes: state.project.episodes.some((episode) => episode.id === detail.episode.id)
                    ? state.project.episodes.map((episode) => episode.id === detail.episode.id ? detail.episode : episode)
                    : [...state.project.episodes, detail.episode],
            } : null,
        }));
        saveScheduler.schedule(`episode:${detail.episode.id}`, async () => {
            const project = get().project;
            const latest = get().episodes[detail.episode.id];
            if (!project || !latest || saveGeneration !== projectLoadGeneration) return;
            const result = await saveScriptEpisode(project.id, project.revision, latest);
            if (saveGeneration === projectLoadGeneration) {
                localOnlyEpisodeIds.delete(detail.episode.id);
                applyMutation(project.id, result);
            }
        });
    },
    reorderEpisodes: (episodeIds) => {
        const saveGeneration = projectLoadGeneration;
        set((state) => state.project ? {
            project: {
                ...state.project,
                episodes: episodeIds.map((id, index) => {
                    const episode = state.project!.episodes.find((item) => item.id === id)!;
                    return { ...episode, episodeNumber: index + 1, sortOrder: index };
                }),
            },
        } : {});
        saveScheduler.schedule("episode-order", async () => {
            const project = get().project;
            if (!project || saveGeneration !== projectLoadGeneration) return;
            const result = await reorderScriptEpisodes(project.id, project.revision, project.episodes.map((episode) => episode.id));
            if (saveGeneration === projectLoadGeneration) applyMutation(project.id, result);
        });
    },
    deleteEpisode: async (episodeId) => {
        const project = get().project;
        if (!project) return;
        if (localOnlyEpisodeIds.delete(episodeId)) {
            // 本地新建、尚未落库：直接丢掉本地数据和待保存任务，不必等服务端。保存任务已经开跑时才回退到等待提示。
            if (!saveScheduler.cancel(`episode:${episodeId}`)) {
                localOnlyEpisodeIds.add(episodeId);
                throw new Error(translate("script.waitUntilChangesAreSavedBeforeDeletingAnEpisode"));
            }
            const remaining = project.episodes.filter((episode) => episode.id !== episodeId);
            if (remaining.length === project.episodes.length) return;
            set((state) => {
                const episodes = { ...state.episodes };
                delete episodes[episodeId];
                return {
                    episodes,
                    project: state.project ? { ...state.project, episodes: state.project.episodes.filter((episode) => episode.id !== episodeId) } : null,
                };
            });
            // 未落库的分集本来就不在服务端，集号通常已经是连续的；只有确实出现空洞才需要重排（并落库）。
            if (remaining.some((episode, index) => episode.episodeNumber !== index + 1 || episode.sortOrder !== index)) {
                get().reorderEpisodes(remaining.map((episode) => episode.id));
            }
            return;
        }
        const saved = await get().ensureSaved();
        if (!saved) {
            throw new Error(get().saveError || translate("script.waitUntilChangesAreSavedBeforeDeletingAnEpisode"));
        }
        const latestProject = get().project;
        if (!latestProject) return;
        const result = await deleteScriptEpisode(latestProject.id, latestProject.revision, episodeId);
        applyMutation(latestProject.id, result);
        try {
            await get().reloadProject();
        } catch {
            throw new Error(translate("script.episodeDeletedButTheProjectCouldNotBeReloadedRefresh"));
        }
    },
    setAiTarget: (aiTarget) => set({ aiTarget }),
    setAssistantModel: (assistantModel) => set({ assistantModel }),
    setPendingNovelAction: (pendingNovelAction) => set({ pendingNovelAction }),
    setStoryBibleJob: (storyBibleJob) => set({ storyBibleJob }),
    setWholeBookJob: (wholeBookJob) => set({ wholeBookJob }),
    setEpisodeBodiesJob: (episodeBodiesJob) => set((state) => {
        if (!episodeBodiesJob) {
            return { episodeBodiesJob: null };
        }
        const exists = state.episodeBodiesJobs.some((item) => item.jobId === episodeBodiesJob.jobId);
        const episodeBodiesJobs = exists
            ? state.episodeBodiesJobs.map((item) => (item.jobId === episodeBodiesJob.jobId ? episodeBodiesJob : item))
            : [episodeBodiesJob, ...state.episodeBodiesJobs];
        return { episodeBodiesJob, episodeBodiesJobs };
    }),
    setEpisodeBodiesJobs: (episodeBodiesJobs) => set({
        episodeBodiesJobs,
        episodeBodiesJob: episodeBodiesJobs[0] || null,
    }),
    bumpNovelRefresh: (domain) => set((state) => ({
        novelRefreshKeys: {
            ...state.novelRefreshKeys,
            [domain]: state.novelRefreshKeys[domain] + 1,
        },
    })),
    setAssistantOpen: (assistantOpen) => set({ assistantOpen }),
    requestAiAction: (aiTarget, action) => set({ aiTarget, aiActionRequest: { action, target: aiTarget, id: Date.now() }, assistantOpen: true }),
    clearAiActionRequest: () => set({ aiActionRequest: null }),
    replaceDrafts: (drafts) => set({ drafts }),
    replaceVersions: (versions) => set({ versions }),
    retrySave: () => saveScheduler.retry(),
    /** 执行所有待保存区块。返回是否全部成功，供「保存并离开」这类场景判断。 */
    saveAll: async () => {
        const success = await saveScheduler.flush();
        storeReference.setState({ hasUnsaved: !success && saveScheduler.hasPending() });
        return success;
    },
    ensureSaved: async () => {
        const status = get().saveStatus;
        if (status === "idle" || status === "saved") return true;
        if (status === "conflict") return false;
        return get().saveAll();
    },
    discardUnsaved: () => {
        saveScheduler.reset();
        set({ hasUnsaved: false, saveStatus: "idle", saveError: "" });
        void get().reloadProject();
    },
    reset: () => {
        projectLoadGeneration += 1;
        projectListLoadGeneration += 1;
        saveScheduler.reset();
        localOnlyEpisodeIds.clear();
        set({ projects: [], projectTotal: 0, project: null, episodes: {}, drafts: [], versions: [], aiTarget: null, pendingNovelAction: null, storyBibleJob: null, wholeBookJob: null, episodeBodiesJob: null, episodeBodiesJobs: [], novelRefreshKeys: { source: 0, storyBible: 0, adaptation: 0 }, assistantOpen: false, loading: false, error: "", saveStatus: "idle", saveError: "", hasUnsaved: false });
    },
}));

storeReference = useScriptStore;
