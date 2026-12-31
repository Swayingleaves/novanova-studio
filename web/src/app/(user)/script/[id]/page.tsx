"use client";

import { readinessItemText } from "@/features/script/lib/script-localization";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "@/shared/lib/team-navigation";
import { nanoid } from "nanoid";
import { App, Alert, Button, Drawer, Input, Modal, Progress, Select, Spin, Tag } from "antd";
import { ArrowLeft, Bot, BookOpenText, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, FileClock, FileText, Globe2, Library, ListTree, Plus, Save, ScrollText, Sparkles, Upload, Users } from "lucide-react";

import { enterComicDrama, getScriptProductionReadiness } from "@/services/api/script";
import { getComicDramaWorkspace, initializeComicDramaProject, updateComicDramaSettings } from "@/services/api/comic-drama";
import {
    getComicDramaAspectRatios,
    getComicDramaStylePresets,
    orientationFromAspectRatio,
} from "@/features/comic-drama/lib/production-presets";
import type { ComicDramaSettings } from "@/features/comic-drama/types";
import { parseScriptSectionQuery, resolveReadinessNavigation } from "@/features/script/lib/readiness-navigation";
import { ScriptSourceUploadModal } from "../components/script-source-upload-modal";
import { ScriptAiPanel } from "@/features/script/components/script-ai-panel";
import { ScriptSectionEditor } from "@/features/script/components/section-editors";
import { ScriptEpisodeReader } from "@/features/script/components/script-episode-reader";
import { ScriptOutlineWorkspace } from "@/features/script/components/script-outline-workspace";
import { ScriptSourcePanel } from "@/features/script/components/script-source-panel";
import { ScriptDirectImportPanel } from "@/features/script/components/script-direct-import-panel";
import { StoryBiblePanel } from "@/features/script/components/story-bible-panel";
import { NovelAdaptationPanel } from "@/features/script/components/novel-adaptation-panel";
import { createScriptScene } from "@/features/script/lib/script-episode-editing";
import { useScriptStore } from "@/features/script/stores/use-script-store";
import type { ProductionReadiness, ScriptSourceFocus, ScriptWorkspaceSection } from "@/features/script/types";
import { useResizableRightPanel } from "@/shared/hooks/use-resizable-right-panel";
import { NANA_COLLAPSED_RAIL_WIDTH, NanaCollapsedRail } from "@/shared/components/nana-agent-ui";
import styles from "./script-directory.module.css";

/** 左侧目录的一级分组：直导项目显示「直导预览 + 原文」，小说改编显示「小说」三步，纯原创隐藏空「小说」组。 */
const getNavigationGroups = (translate = translateMessage, importMode: string = "", sourceType: string = ""): Array<{ label: string; items: Array<{ key: ScriptWorkspaceSection; label: string; icon: typeof BookOpenText }> }> => {
    const groups: Array<{ label: string; items: Array<{ key: ScriptWorkspaceSection; label: string; icon: typeof BookOpenText }> }> = [
        {
            label: translate("script.script"),
            items: [
                { key: "overview", label: translate("script.storyOverview"), icon: BookOpenText },
                { key: "outline", label: translate("script.storyOutline"), icon: ListTree },
                { key: "characters", label: translate("script.characters"), icon: Users },
                { key: "world", label: translate("script.worldAndLocations"), icon: Globe2 },
                { key: "episodes", label: translate("script.episodeScript_110f7a"), icon: ScrollText },
                { key: "versions", label: translate("script.versionHistory"), icon: FileClock },
            ],
        },
    ];
    if (importMode === "direct") {
        groups.push({
            label: translate("script.directImportGroup"),
            items: [
                { key: "directImport", label: translate("script.directImportPreview"), icon: Sparkles },
                { key: "source", label: translate("script.source"), icon: FileText },
            ],
        });
    } else if (sourceType) {
        groups.push({
            label: translate("script.novel"),
            items: [
                { key: "source", label: translate("script.source"), icon: FileText },
                { key: "storyBible", label: translate("script.storyBible"), icon: Library },
                { key: "adaptation", label: translate("script.novelAdaptation_b946fb"), icon: Sparkles },
            ],
        });
    }
    return groups;
};

/**
 * 右侧常驻「Nana助手」的区块：剧本各创作页与小说三板块（原文、世界知识库、小说拆解）统一接入，
 * 仅「版本记录」只读对比页不占助手栏宽度。
 */
const AI_PANEL_SECTIONS: ScriptWorkspaceSection[] = ["episodes", "overview", "outline", "characters", "world", "source", "storyBible", "adaptation"];

const getSaveLabels = (translate = translateMessage) => ({ idle: translate("script.unchanged"), dirty: translate("script.unsavedChanges"), saving: translate("script.saving"), saved: translate("script.saved"), error: translate("script.saveFailed"), conflict: translate("script.versionConflict") });

/** 离开剧本工作台时的选择：保存并继续，或放弃并继续。 */
type LeaveChoice = "save" | "discard";

export default function ScriptWorkspacePage() {
    const translate = useTranslation();
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const { message, modal } = App.useApp();
    const project = useScriptStore((state) => state.project);
    const loading = useScriptStore((state) => state.loading);
    const error = useScriptStore((state) => state.error);
    const saveStatus = useScriptStore((state) => state.saveStatus);
    const saveError = useScriptStore((state) => state.saveError);
    const hasUnsaved = useScriptStore((state) => state.hasUnsaved);
    const loadProject = useScriptStore((state) => state.loadProject);
    const reloadProject = useScriptStore((state) => state.reloadProject);
    const loadSupportingData = useScriptStore((state) => state.loadSupportingData);
    const retrySave = useScriptStore((state) => state.retrySave);
    const saveAll = useScriptStore((state) => state.saveAll);
    const setAiTarget = useScriptStore((state) => state.setAiTarget);
    const assistantOpen = useScriptStore((state) => state.assistantOpen);
    const setAssistantOpen = useScriptStore((state) => state.setAssistantOpen);
    const drafts = useScriptStore((state) => state.drafts);
    const pendingNovelAction = useScriptStore((state) => state.pendingNovelAction);
    const aiActionRequest = useScriptStore((state) => state.aiActionRequest);
    const storyBibleJob = useScriptStore((state) => state.storyBibleJob);
    const wholeBookJob = useScriptStore((state) => state.wholeBookJob);
    const episodeBodiesJob = useScriptStore((state) => state.episodeBodiesJob);
    const [desktopAssistantCollapsed, setDesktopAssistantCollapsed] = useState(false);
    const [isDesktopXl, setIsDesktopXl] = useState(true);
    useEffect(() => {
        const media = window.matchMedia("(min-width: 1280px)");
        const sync = () => setIsDesktopXl(media.matches);
        sync();
        media.addEventListener("change", sync);
        return () => media.removeEventListener("change", sync);
    }, []);
    const setAssistantCollapsed = useCallback((collapsed: boolean) => {
        setDesktopAssistantCollapsed(collapsed);
        try {
            window.localStorage.setItem("novanova:script-nana-collapsed", collapsed ? "1" : "0");
        } catch {
            // 忽略隐私模式或配额导致的存储异常
        }
    }, []);
    const openAssistant = useCallback(() => {
        const isDesktop = typeof window === "undefined" || window.matchMedia("(min-width: 1280px)").matches;
        if (isDesktop) {
            setAssistantCollapsed(false);
        } else {
            setAssistantOpen(true);
        }
    }, [setAssistantCollapsed, setAssistantOpen]);
    useEffect(() => {
        try {
            if (window.localStorage.getItem("novanova:script-nana-collapsed") === "1") {
                setDesktopAssistantCollapsed(true);
            }
        } catch {
            // 忽略存储读取异常
        }
    }, []);
    useEffect(() => {
        if (pendingNovelAction || aiActionRequest) {
            openAssistant();
        }
    }, [aiActionRequest, openAssistant, pendingNovelAction]);
    const pendingDraftCount = drafts.filter((item) => item.status === "pending").length;
    const hasActiveNovelJob = [storyBibleJob?.status, wholeBookJob?.status, episodeBodiesJob?.status].some(
        (status) => status === "queued" || status === "running",
    );
    const [section, setSection] = useState<ScriptWorkspaceSection>("overview");
    const [selectedEpisodeId, setSelectedEpisodeId] = useState("");
    const [selectedSceneId, setSelectedSceneId] = useState("");
    const [sceneEditRequestId, setSceneEditRequestId] = useState("");
    const [expandedEpisodeIds, setExpandedEpisodeIds] = useState<string[]>([]);
    const [directoryOpen, setDirectoryOpen] = useState(false);
    const [entering, setEntering] = useState(false);
    const [sourceFocus, setSourceFocus] = useState<ScriptSourceFocus | null>(null);
    const [uploadModalOpen, setUploadModalOpen] = useState(false);
    const [readinessModalOpen, setReadinessModalOpen] = useState(false);
    const [readinessData, setReadinessData] = useState<ProductionReadiness | null>(null);
    const [launchAspectRatio, setLaunchAspectRatio] = useState("9:16");
    const [launchVisualStyle, setLaunchVisualStyle] = useState("");
    const [existingDramaSettings, setExistingDramaSettings] = useState<{ revision: number; settings: ComicDramaSettings } | null>(null);
    const pendingDeepLinkRef = useRef<{ section: ScriptWorkspaceSection | null; episodeId: string; sceneId: string; openDrafts: boolean } | null>(null);
    const {
        width: directoryWidth,
        isResizing: directoryResizing,
        minWidth: directoryMinWidth,
        maxWidth: directoryMaxWidth,
        startResize: startDirectoryResize,
        resizeWithKeyboard: resizeDirectoryWithKeyboard,
        resetWidth: resetDirectoryWidth,
    } = useResizableRightPanel({
        side: "left",
        defaultWidth: 260,
        minWidth: 200,
        maxWidth: 420,
        minMainWidth: 740,
        storageKey: "novanova:script-directory-width",
    });
    const {
        width: assistantWidth,
        isResizing: assistantResizing,
        minWidth: assistantMinWidth,
        maxWidth: assistantMaxWidth,
        startResize: startAssistantResize,
        resizeWithKeyboard: resizeAssistantWithKeyboard,
        resetWidth: resetAssistantWidth,
    } = useResizableRightPanel({
        defaultWidth: 380,
        minWidth: 320,
        maxWidth: 720,
        minMainWidth: directoryWidth + 420,
        storageKey: "novanova:script-nana-width",
        onCollapse: () => setAssistantCollapsed(true),
    });

    useEffect(() => {
        const projectId = params.id;
        if (!projectId) return;
        setSelectedEpisodeId("");
        setSelectedSceneId("");
        setSceneEditRequestId("");
        setExpandedEpisodeIds([]);
        setAssistantOpen(false);
        /* 解析一次性 URL 深链（directImport/source/section/episodeId/sceneId/openDrafts），等项目加载完后统一消费。 */
        const search = new URLSearchParams(window.location.search);
        const rawSection = search.get("section");
        const parsedSection = search.get("directImport") === "1"
            ? "directImport"
            : search.get("source") === "1"
                ? "source"
                : parseScriptSectionQuery(rawSection);
        pendingDeepLinkRef.current = {
            section: parsedSection,
            episodeId: (search.get("episodeId") || "").trim(),
            sceneId: (search.get("sceneId") || "").trim(),
            openDrafts: search.get("openDrafts") === "1",
        };
        if (parsedSection) setSection(parsedSection);
        void loadProject(projectId).then(() => loadSupportingData()).catch(() => undefined);
    }, [loadProject, loadSupportingData, params.id, setAssistantOpen]);
    /**
     * 把选中的分集对齐到当前项目：优先消费一次性 URL 深链，其次对齐第一集。
     */
    useEffect(() => {
        if (!project || project.id !== params.id) return;
        const deepLink = pendingDeepLinkRef.current;
        if (deepLink) {
            pendingDeepLinkRef.current = null;
            if (deepLink.openDrafts) openAssistant();
            if (deepLink.section) setSection(deepLink.section);
            if (deepLink.episodeId && project.episodes.some((ep) => ep.id === deepLink.episodeId)) {
                const targetEp = project.episodes.find((ep) => ep.id === deepLink.episodeId)!;
                setSelectedEpisodeId(targetEp.id);
                setSelectedSceneId(deepLink.sceneId || "");
                setExpandedEpisodeIds((current) => current.includes(targetEp.id) ? current : [...current, targetEp.id]);
                setAiTarget({ targetType: "episode", targetId: targetEp.id, label: targetEp.title });
                void useScriptStore.getState().loadEpisode(targetEp.id).catch(() => undefined);
                if (typeof window !== "undefined" && (window.location.search.includes("section=") || window.location.search.includes("episodeId=") || window.location.search.includes("openDrafts="))) {
                    window.history.replaceState(null, "", window.location.pathname);
                }
                return;
            }
            if (typeof window !== "undefined" && (window.location.search.includes("section=") || window.location.search.includes("openDrafts="))) {
                window.history.replaceState(null, "", window.location.pathname);
            }
        }
        if (project.episodes.some((episode) => episode.id === selectedEpisodeId)) return;
        const first = project.episodes[0];
        setSelectedEpisodeId(first?.id || "");
        setSelectedSceneId("");
        setAiTarget(first ? { targetType: "episode", targetId: first.id, label: first.title } : null);
    }, [params.id, project, selectedEpisodeId, setAiTarget, openAssistant]);

    // 切板块保留 Zustand 内存态，不再弹阻断弹窗，也不静默写后端误伤漫剧下游修订。
    const selectSection = (next: ScriptWorkspaceSection) => {
        if (next === section) return;
        applySection(next);
    };
    const applySection = (next: ScriptWorkspaceSection) => {
        setSection(next);
        setDirectoryOpen(false);
        // 抽屉是窄屏下的助手入口：切到没有AI动作的区块就收起来，别让它飘在版本记录、原文这些页面上
        if (!AI_PANEL_SECTIONS.includes(next)) setAssistantOpen(false);
        if (next === "episodes" && section !== "episodes") {
            setSelectedSceneId("");
            if (selectedEpisodeId) setExpandedEpisodeIds((current) => current.includes(selectedEpisodeId) ? current : [...current, selectedEpisodeId]);
        }
        if (next !== "source") setSourceFocus(null);
        if (["overview", "outline", "characters", "world", "source", "storyBible", "adaptation"].includes(next)) setAiTarget(null);
    };
    /**
     * 未保存提示：保存并继续 / 放弃并继续 / 取消。
     * onContinue 收到用户的选择，由调用方决定接下来做什么（切区块或跳转）。
     * 选择「放弃」时会先丢弃本地改动，否则弹窗说放弃、实际内容还留在 store 里。
     */
    const confirmLeave = ({ onContinue }: { onContinue: (choice: LeaveChoice) => void | Promise<void> }) => {
        modal.confirm({
            width: 460,
            title: translate("script.youHaveUnsavedChanges"),
            content: translate("script.saveAndContinueWritesYourChangesToTheCloudFirst"),
            okText: translate("script.saveAndContinue"),
            cancelText: translate("script.discardAndContinue"),
            onOk: async () => { await onContinue("save"); },
            onCancel: () => {
                const state = useScriptStore.getState();
                state.discardUnsaved();
                void onContinue("discard");
            },
        });
    };
    // 关闭标签页、刷新、后退这类真正离开页面的动作，浏览器只允许同步提示
    useEffect(() => {
        if (!hasUnsaved) return;
        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [hasUnsaved]);
    // App Router 的路由跳转不会触发 beforeunload，这里用导航拦截补上
    useEffect(() => {
        if (!hasUnsaved) return;
        const handleClick = (event: MouseEvent) => {
            const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href]");
            if (!link || link.target === "_blank") return;
            if (!useScriptStore.getState().hasUnsaved) return;
            event.preventDefault();
            event.stopPropagation();
            const href = link.getAttribute("href") || "/script";
            confirmLeave({
                onContinue: async (choice) => {
                    if (choice === "save" && !await saveAll()) {
                        message.error(translate("script.saveFailedNavigationCanceled"));
                        return;
                    }
                    router.push(href);
                },
            });
        };
        document.addEventListener("click", handleClick, true);
        return () => document.removeEventListener("click", handleClick, true);
    }, [hasUnsaved, router, saveAll]);
    const selectEpisode = (episodeId: string) => {
        setSelectedEpisodeId(episodeId);
        setSelectedSceneId("");
        if (episodeId) setExpandedEpisodeIds((current) => current.includes(episodeId) ? current : [...current, episodeId]);
        const episode = project?.episodes.find((item) => item.id === episodeId);
        setAiTarget(episode ? { targetType: "episode", targetId: episode.id, label: episode.title } : null);
    };
    const selectScene = useCallback((sceneId: string, episodeId = selectedEpisodeId) => {
        if (episodeId !== selectedEpisodeId) setSelectedEpisodeId(episodeId);
        setSelectedSceneId(sceneId);
        if (episodeId) setExpandedEpisodeIds((current) => current.includes(episodeId) ? current : [...current, episodeId]);
        const episode = useScriptStore.getState().episodes[episodeId];
        const scene = episode?.scenes.find((item) => item.id === sceneId);
        setAiTarget(scene ? { targetType: "scene", targetId: scene.id, label: `${episode.episode.title} · ${scene.title || translate("script.sceneCount", { value0: scene.sceneNumber })}` } : episode ? { targetType: "episode", targetId: episode.episode.id, label: episode.episode.title } : null);
    }, [selectedEpisodeId, setAiTarget]);
    const toggleEpisodeExpansion = (episodeId: string) => setExpandedEpisodeIds((current) => current.includes(episodeId) ? current.filter((id) => id !== episodeId) : [...current, episodeId]);

    const openProduction = async () => {
        if (!project) return;
        if (useScriptStore.getState().hasUnsaved && !await saveAll()) {
            message.error(translate("script.saveScriptChangesBeforeOpeningComicDrama"));
            return;
        }
        const projectId = project.id;
        try {
            const [readiness, workspace] = await Promise.all([
                getScriptProductionReadiness(projectId),
                project.productionStarted
                    ? getComicDramaWorkspace(projectId).catch(() => null)
                    : Promise.resolve(null),
            ]);
            if (useScriptStore.getState().project?.id !== projectId) return;
            setReadinessData(readiness);
            if (workspace?.settings) {
                setExistingDramaSettings({ revision: workspace.revision, settings: workspace.settings });
                setLaunchAspectRatio(workspace.settings.aspectRatio || "9:16");
                setLaunchVisualStyle(workspace.settings.visualStyle || "");
            } else {
                setExistingDramaSettings(null);
                setLaunchAspectRatio("9:16");
                setLaunchVisualStyle("");
            }
            setReadinessModalOpen(true);
        } catch (requestError) {
            if (useScriptStore.getState().project?.id === projectId) {
                message.error(requestError instanceof Error ? requestError.message : translate("script.readinessCheckFailed"));
            }
        }
    };

    const confirmEnterProduction = async () => {
        if (!project) return;
        const projectId = project.id;
        if (useScriptStore.getState().hasUnsaved && !await saveAll()) {
            message.error(translate("script.theScriptHasNewUnsavedChangesSaveBeforeConfirming"));
            return;
        }
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== projectId) {
            message.warning(translate("script.theScriptProjectHasChangedCheckProductionReadinessAgain"));
            return;
        }
        setEntering(true);
        try {
            const entered = await enterComicDrama(projectId, latestProject.revision);
            useScriptStore.setState((state) => state.project && state.project.id === projectId
                ? {
                    project: {
                        ...state.project,
                        revision: entered.revision,
                        stage: entered.stage,
                        completionRate: entered.completionRate,
                        updatedAt: entered.updatedAt,
                        productionStarted: true,
                    },
                }
                : state);
            const ws = await initializeComicDramaProject({
                scriptProjectId: projectId,
                projectType: latestProject.overview.contentType,
                aspectRatio: launchAspectRatio,
                visualStyle: launchVisualStyle.trim() || undefined,
            });
            const trimmedStyle = launchVisualStyle.trim();
            if (existingDramaSettings && (trimmedStyle !== (ws.settings.visualStyle || "") || launchAspectRatio !== (ws.settings.aspectRatio || "9:16"))) {
                await updateComicDramaSettings(ws.projectId, ws.revision, {
                    ...ws.settings,
                    aspectRatio: launchAspectRatio,
                    orientation: orientationFromAspectRatio(launchAspectRatio),
                    visualStyle: trimmedStyle,
                });
            }
            setReadinessModalOpen(false);
            router.push(`/comic-drama?scriptProjectId=${encodeURIComponent(projectId)}`);
        } catch (requestError) {
            message.error(requestError instanceof Error ? requestError.message : translate("script.couldNotOpenComicDrama"));
        } finally {
            setEntering(false);
        }
    };

    const jumpToReadinessTarget = (targetSection: string) => {
        setReadinessModalOpen(false);
        const nav = resolveReadinessNavigation(targetSection);
        if (nav.kind === "aiDrafts") {
            openAssistant();
            return;
        }
        applySection(nav.section);
    };

    const leaveProjectList = () => {
        if (!hasUnsaved) {
            router.push("/script");
            return;
        }
        confirmLeave({
            onContinue: async (choice) => {
                if (choice === "save" && !await saveAll()) {
                    message.error(translate("script.saveFailedReturnNavigationCanceled"));
                    return;
                }
                router.push("/script");
            },
        });
    };
    if (loading && !project) return <main className="studio-page flex h-full items-center justify-center"><Spin size="large" /></main>;
    if (error && !project) return <main className="studio-page flex h-full items-center justify-center p-6"><Alert type="error" showIcon title={translate("script.couldNotOpenTheScript")} description={error} action={<Button onClick={() => void loadProject(params.id).catch(() => undefined)}>{translate("script.retry")}</Button>} /></main>;
    if (!project) return null;

    return (
        <main className="studio-page flex h-full min-h-0 flex-col overflow-hidden">
            {/* 右侧预留全局浮动操作区的实测宽度，避免和购买积分、社群那一排重叠 */}
            <header className="flex flex-wrap items-center gap-3 border-b border-[var(--studio-line)] bg-[var(--studio-panel-solid)] py-3 pl-4 pr-[var(--studio-floating-actions-width,20rem)]">
                <Button type="text" aria-label={translate("script.backToProjectLibrary")} icon={<ArrowLeft className="size-4" />} onClick={leaveProjectList} />
                <div className="min-w-0 flex-1"><h1 className="truncate text-base font-semibold text-[var(--studio-ink)]">{project.overview.title}</h1><div className="mt-1 flex items-center gap-2 text-xs text-[var(--studio-faint)]"><span>{getSaveLabels(translate)[saveStatus]}</span><span>{translate("script.revisionCount_95045f", { value0: project.revision })}</span><span>{project.completionRate}%</span></div></div>
                <Progress type="circle" size={34} percent={project.completionRate} strokeWidth={10} format={(percent) => `${percent}`} strokeColor="var(--studio-primary)" />
                <Button className="lg:hidden!" icon={<ListTree className="size-4" />} onClick={() => setDirectoryOpen(true)}>{translate("script.contents_41e524")}</Button>
                {AI_PANEL_SECTIONS.includes(section) ? <Button className="xl:hidden!" icon={<Bot className="size-4" />} onClick={() => setAssistantOpen(true)}>AI</Button> : null}
                <Button type="primary" icon={<Save className="size-4" />} disabled={!hasUnsaved || saveStatus === "saving"} loading={saveStatus === "saving"} onClick={() => void saveAll().then((success) => { if (!success) message.error(translate("script.saveFailedCheckTheNetworkOrVersionConflict")); })}>{translate("script.save")}</Button>
                <Button type="primary" ghost loading={entering} icon={<Sparkles className="size-4" />} onClick={() => void openProduction()}>{translate("script.openComicDrama")}</Button>
            </header>

            {error ? <Alert banner type="warning" title={error} action={<Button size="small" onClick={() => void loadSupportingData().catch(() => undefined)}>{translate("script.retryLoading")}</Button>} /> : null}
            {saveStatus === "error" ? <Alert banner type="error" title={saveError || translate("script.saveFailedYourEditsRemainOnThisPage")} action={<Button size="small" onClick={retrySave}>{translate("script.retrySave")}</Button>} /> : null}
            {saveStatus === "conflict" ? <Alert banner type="warning" title={translate("script.theCloudVersionWasUpdatedElsewhereYourEditsRemainHere")} action={<Button size="small" onClick={() => modal.confirm({ title: translate("script.reloadCloudVersion"), content: translate("script.unsavedChangesOnThisPageWillBeLostCopyImportant"), okText: translate("script.confirmReload"), cancelText: translate("script.cancel"), onOk: () => reloadProject() })}>{translate("script.reloadCloudVersion_2c8fdf")}</Button>} /> : null}

            <div className={`grid min-h-0 flex-1 lg:grid-cols-[auto_minmax(0,1fr)] ${AI_PANEL_SECTIONS.includes(section) ? "xl:grid-cols-[auto_minmax(0,1fr)_auto]" : ""}`}>
                <aside
                    className={`relative hidden h-full min-h-0 shrink-0 flex-col border-r border-[var(--studio-line)] bg-[var(--studio-panel-solid)] lg:flex ${directoryResizing ? "select-none" : "transition-[width] duration-150 ease-out motion-reduce:transition-none"}`}
                    style={{ width: directoryWidth }}
                >
                    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
                        <Directory section={section} selectedEpisodeId={selectedEpisodeId} selectedSceneId={selectedSceneId} expandedEpisodeIds={expandedEpisodeIds} onToggleEpisode={toggleEpisodeExpansion} onSelectSection={selectSection} onSelectEpisode={(episodeId) => { selectEpisode(episodeId); setSection("episodes"); }} onSelectScene={(episodeId, sceneId) => { selectScene(sceneId, episodeId); setSection("episodes"); }} onCreatedScene={(episodeId, sceneId) => { selectScene(sceneId, episodeId); setSceneEditRequestId(sceneId); setSection("episodes"); }} onOpenImportModal={() => setUploadModalOpen(true)} />
                    </div>
                    <button
                        type="button"
                        className="group absolute inset-y-0 right-0 z-40 w-3 translate-x-1/2 cursor-col-resize touch-none outline-none"
                        onPointerDown={startDirectoryResize}
                        onKeyDown={resizeDirectoryWithKeyboard}
                        onDoubleClick={resetDirectoryWidth}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="调整剧本目录宽度"
                        aria-valuemin={directoryMinWidth}
                        aria-valuemax={Math.round(directoryMaxWidth)}
                        aria-valuenow={Math.round(directoryWidth)}
                        title={translate("canvas.dragToResizeDoubleClickToReset")}
                    >
                        <span className="absolute left-1/2 top-1/2 h-12 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--studio-muted)] opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-80 group-active:opacity-100" />
                    </button>
                </aside>
                {section === "episodes" ? <ScriptEpisodeReader selectedEpisodeId={selectedEpisodeId} selectedSceneId={selectedSceneId} sceneEditRequestId={sceneEditRequestId} onSceneEditRequestHandled={() => setSceneEditRequestId("")} onSelectEpisode={selectEpisode} onSelectScene={selectScene} onOpenAiGeneration={openAssistant} /> : section === "outline" ? <ScriptOutlineWorkspace key={project.id} onOpenAiGeneration={openAssistant} /> : section === "directImport" ? <ScriptDirectImportPanel onOpenEpisodes={() => applySection("episodes")} onOpenSource={() => applySection("source")} onOpenComicDrama={() => void openProduction()} /> : section === "source" ? <ScriptSourcePanel focus={sourceFocus} /> : section === "storyBible" ? <StoryBiblePanel onOpenSource={(start, end) => { setSourceFocus({ start, end, key: nanoid() }); setSection("source"); }} /> : section === "adaptation" ? <NovelAdaptationPanel onOpenStoryBible={() => setSection("storyBible")} /> : <>
                    <section className="min-h-0 overflow-y-auto p-4 sm:p-6"><div className="mx-auto max-w-5xl rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4 sm:p-6"><ScriptSectionEditor section={section} /></div></section>
                </>}
                {AI_PANEL_SECTIONS.includes(section) ? (
                    <div
                        className={`relative hidden h-full min-h-0 shrink-0 flex-col border-l border-[var(--studio-line)] bg-[var(--studio-panel-solid)] xl:flex ${assistantResizing ? "select-none" : "transition-[width] duration-150 ease-out motion-reduce:transition-none"}`}
                        style={{ width: desktopAssistantCollapsed ? NANA_COLLAPSED_RAIL_WIDTH : assistantWidth }}
                    >
                        {!desktopAssistantCollapsed ? (
                            <button
                                type="button"
                                className="group absolute inset-y-0 left-0 z-40 w-3 -translate-x-1/2 cursor-col-resize touch-none outline-none"
                                onPointerDown={startAssistantResize}
                                onKeyDown={resizeAssistantWithKeyboard}
                                onDoubleClick={resetAssistantWidth}
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={translate("canvas.resizeCanvasAgent")}
                                aria-valuemin={assistantMinWidth}
                                aria-valuemax={Math.round(assistantMaxWidth)}
                                aria-valuenow={Math.round(assistantWidth)}
                                title={translate("canvas.dragToResizeDoubleClickToReset")}
                            >
                                <span className="absolute left-1/2 top-1/2 h-12 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--studio-muted)] opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-80 group-active:opacity-100" />
                            </button>
                        ) : null}
                        <div className={desktopAssistantCollapsed ? "hidden" : "flex min-h-0 flex-1 flex-col overflow-hidden"}>
                            <ScriptAiPanel
                                section={section}
                                selectedEpisodeId={selectedEpisodeId}
                                onCollapse={() => setAssistantCollapsed(true)}
                            />
                        </div>
                        {desktopAssistantCollapsed ? (
                            <NanaCollapsedRail
                                label={translate("script.aiScriptAssistant")}
                                active={hasActiveNovelJob}
                                badgeCount={pendingDraftCount}
                                onExpand={() => setAssistantCollapsed(false)}
                            />
                        ) : null}
                    </div>
                ) : null}
            </div>

            <Drawer title={translate("script.scriptContents")} placement="left" size={300} open={directoryOpen} onClose={() => setDirectoryOpen(false)}><Directory section={section} selectedEpisodeId={selectedEpisodeId} selectedSceneId={selectedSceneId} expandedEpisodeIds={expandedEpisodeIds} onToggleEpisode={toggleEpisodeExpansion} onSelectSection={selectSection} onSelectEpisode={(episodeId) => { selectEpisode(episodeId); setSection("episodes"); setDirectoryOpen(false); }} onSelectScene={(episodeId, sceneId) => { selectScene(sceneId, episodeId); setSection("episodes"); setDirectoryOpen(false); }} onCreatedScene={(episodeId, sceneId) => { selectScene(sceneId, episodeId); setSceneEditRequestId(sceneId); setSection("episodes"); setDirectoryOpen(false); }} onOpenImportModal={() => { setDirectoryOpen(false); setUploadModalOpen(true); }} /></Drawer>
            <Drawer title={translate("script.aiScriptAssistant")} placement="right" size={380} rootClassName="xl:hidden!" open={!isDesktopXl && assistantOpen} destroyOnHidden onClose={() => setAssistantOpen(false)} styles={{ body: { padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" } }}><ScriptAiPanel section={section} selectedEpisodeId={selectedEpisodeId} /></Drawer>
            <ScriptSourceUploadModal open={uploadModalOpen} onClose={() => setUploadModalOpen(false)} />
            <Modal
                open={readinessModalOpen}
                width={660}
                title={translate("script.preProductionCheck")}
                mask={{ closable: !entering }}
                onCancel={() => { if (!entering) setReadinessModalOpen(false); }}
                styles={{ body: { maxHeight: "72vh", overflowY: "auto" } }}
                footer={<div className="flex justify-end gap-2">
                    <Button disabled={entering} onClick={() => setReadinessModalOpen(false)}>{translate("script.returnToComplete")}</Button>
                    <Button type="primary" loading={entering} onClick={() => void confirmEnterProduction()}>
                        {readinessData?.ready ? translate("script.openComicDrama") : translate("script.continueWithMissingItems")}
                    </Button>
                </div>}
            >
                {readinessData ? <div className="space-y-4 pt-2">
                    <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="text-sm text-[var(--studio-ink)]">{translate("script.launchConfigTitle")}</strong>
                            <span className="text-xs text-[var(--studio-muted)]">
                                {translate("script.assetInheritPreview", { value0: project.characters.length, value1: project.locations.length })}
                            </span>
                        </div>
                        <label className="block text-xs text-[var(--studio-text)]">
                            {translate("script.launchAspectRatioLabel")}
                            <Select
                                className="mt-1 w-full!"
                                value={launchAspectRatio}
                                options={getComicDramaAspectRatios(translate)}
                                onChange={setLaunchAspectRatio}
                            />
                        </label>
                        <label className="block text-xs text-[var(--studio-text)]">
                            {translate("script.launchVisualStyleLabel")}
                            <Input.TextArea
                                className="mt-1 w-full!"
                                rows={2}
                                maxLength={8000}
                                value={launchVisualStyle}
                                placeholder={translate("script.launchVisualStylePlaceholder")}
                                onChange={(e) => setLaunchVisualStyle(e.target.value)}
                            />
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                            {getComicDramaStylePresets(translate).map((preset) => (
                                <Tag
                                    key={preset}
                                    className="cursor-pointer select-none!"
                                    color={launchVisualStyle.trim() === preset ? "blue" : undefined}
                                    onClick={() => setLaunchVisualStyle(preset)}
                                >
                                    {preset.split(/[，,。；;]/)[0]}
                                </Tag>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-2.5">
                        {readinessData.items.map((item) => {
                            const text = readinessItemText(item, translate);
                            const isReady = item.status === "ready";
                            const isMissing = item.status === "missing";
                            return (
                                <div key={item.key} className="flex items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] p-3">
                                    <div className="flex min-w-0 gap-2.5">
                                        {isReady
                                            ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--studio-success)]" />
                                            : <CircleAlert className={`mt-0.5 size-4 shrink-0 ${isMissing ? "text-[var(--studio-danger)]" : "text-[var(--studio-warning)]"}`} />}
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <strong className="text-sm text-[var(--studio-ink)]">{text.title}</strong>
                                                <Tag color={isReady ? "green" : isMissing ? "red" : "gold"}>
                                                    {isReady ? translate("script.available") : isMissing ? translate("script.missing") : translate("script.suggestedAdditions")}
                                                </Tag>
                                            </div>
                                            <p className="mt-1 text-xs text-[var(--studio-muted)]">{text.description}</p>
                                        </div>
                                    </div>
                                    {!isReady ? (
                                        <Button size="small" type="link" onClick={() => jumpToReadinessTarget(item.targetSection)}>
                                            {translate("script.fixNow")}
                                        </Button>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                    {!readinessData.ready ? <Alert type="warning" showIcon title={translate("script.requiredItemsAreStillMissing")} description={translate("script.returnToCompleteTheContentOrContinueWithMissingItems")} /> : null}
                </div> : null}
            </Modal>
        </main>
    );
}

function Directory({ section, selectedEpisodeId, selectedSceneId, expandedEpisodeIds, onToggleEpisode, onSelectSection, onSelectEpisode, onSelectScene, onCreatedScene, onOpenImportModal }: { section: ScriptWorkspaceSection; selectedEpisodeId: string; selectedSceneId: string; expandedEpisodeIds: string[]; onToggleEpisode: (episodeId: string) => void; onSelectSection: (section: ScriptWorkspaceSection) => void; onSelectEpisode: (episodeId: string) => void; onSelectScene: (episodeId: string, sceneId: string) => void; onCreatedScene: (episodeId: string, sceneId: string) => void; onOpenImportModal: () => void }) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const project = useScriptStore((state) => state.project);
    const episodes = useScriptStore((state) => state.episodes);
    const loadEpisode = useScriptStore((state) => state.loadEpisode);
    const updateEpisode = useScriptStore((state) => state.updateEpisode);
    const createEpisode = useScriptStore((state) => state.createEpisode);
    const [loadingEpisodeIds, setLoadingEpisodeIds] = useState<string[]>([]);
    const [episodeLoadErrors, setEpisodeLoadErrors] = useState<Record<string, string>>({});
    const [creatingSceneEpisodeIds, setCreatingSceneEpisodeIds] = useState<string[]>([]);
    if (!project) return null;
    const loadScenes = (episodeId: string) => {
        if (useScriptStore.getState().episodes[episodeId] || loadingEpisodeIds.includes(episodeId)) return;
        setLoadingEpisodeIds((current) => [...current, episodeId]);
        setEpisodeLoadErrors((current) => ({ ...current, [episodeId]: "" }));
        void loadEpisode(episodeId).catch((error: unknown) => {
            setEpisodeLoadErrors((current) => ({ ...current, [episodeId]: error instanceof Error ? error.message : translate("script.couldNotLoadScenes") }));
        }).finally(() => setLoadingEpisodeIds((current) => current.filter((id) => id !== episodeId)));
    };
    const addEpisode = () => {
        const id = createEpisode();
        if (id) onSelectEpisode(id);
    };
    const addScene = async (episodeId: string) => {
        if (creatingSceneEpisodeIds.includes(episodeId)) return;
        setCreatingSceneEpisodeIds((current) => [...current, episodeId]);
        try {
            const detail = useScriptStore.getState().episodes[episodeId] || await loadEpisode(episodeId);
            if (useScriptStore.getState().project?.id !== project.id) return;
            const latestDetail = useScriptStore.getState().episodes[episodeId] || detail;
            const scene = createScriptScene(latestDetail.scenes.length, translate);
            updateEpisode({ ...latestDetail, scenes: [...latestDetail.scenes, scene] });
            onCreatedScene(episodeId, scene.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("script.couldNotAddTheSceneTryAgain"));
        } finally {
            setCreatingSceneEpisodeIds((current) => current.filter((id) => id !== episodeId));
        }
    };
    return (
        <nav aria-label={translate("script.scriptWorkspaceContents")}>
            {getNavigationGroups(translate, project.importMode, project.sourceType).map((group, groupIndex) => (
                <div key={group.label} className={groupIndex ? "mt-5 border-t border-[var(--studio-line)] pt-4" : ""}>
                    <p className="px-3 text-xs font-medium uppercase tracking-wide text-[var(--studio-faint)]">{group.label}</p>
                    <div className="mt-2 space-y-1">
                        {group.items.map((item) => {
                            const Icon = item.icon;
                            const isActive = section === item.key;
                            return (
                                <button
                                    key={item.key}
                                    type="button"
                                    // 激活态与左侧主导航同源，用内联样式避免被 utilities 层或样式表缓存干扰（图标/文字继承 currentColor）。
                                    style={isActive ? { background: "var(--studio-action)", color: "var(--studio-action-foreground)" } : undefined}
                                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-primary)] ${
                                        isActive
                                            ? "font-semibold shadow-sm"
                                            : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)]"
                                    }`}
                                    onClick={() => onSelectSection(item.key)}
                                >
                                    <Icon className="size-4 shrink-0 text-current" aria-hidden="true" />
                                    <span className="text-current">{item.label}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}
            <div className="mt-5 border-t border-[var(--studio-line)] pt-4">
                <p className="px-3 text-xs font-medium uppercase tracking-wide text-[var(--studio-faint)]">{translate("script.episodesAndScenes")}</p>
                <div className="mt-2 space-y-1">
                    {project.episodes.map((episode) => {
                        const isEpActive = episode.id === selectedEpisodeId;
                        const isCoverActive = section === "episodes" && isEpActive && !selectedSceneId;
                        const isExpanded = expandedEpisodeIds.includes(episode.id);
                        const detail = episodes[episode.id];
                        return (
                            <div key={episode.id}>
                                <div className="flex items-center gap-1">
                                    <button type="button" aria-expanded={isExpanded} aria-label={translate("script.countScenesForEpisodeCount", { value0: isExpanded ? translate("script.collapse") : translate("script.expand_b0e248"), value1: episode.episodeNumber })} className="flex size-11 shrink-0 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" onClick={() => { onToggleEpisode(episode.id); if (!isExpanded) loadScenes(episode.id); }}>
                                        {isExpanded ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
                                    </button>
                                    <button
                                        type="button"
                                        aria-current={section === "episodes" && isEpActive && !selectedSceneId ? "page" : undefined}
                                        style={isCoverActive ? { background: "var(--studio-action)", color: "var(--studio-action-foreground)" } : isEpActive && section === "episodes" ? { background: "var(--studio-primary-soft)", color: "var(--studio-action)" } : undefined}
                                        className={`min-w-0 flex-1 truncate rounded-lg px-2 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] ${isEpActive && section === "episodes" ? "font-semibold" : "text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)]"}`}
                                        onClick={() => onSelectEpisode(episode.id)}
                                        title={translate("script.episodeCountCount", { value0: episode.episodeNumber, value1: episode.title })}
                                    >{translate("script.episodeCountCount_be6362", { value0: episode.episodeNumber, value1: episode.title })}</button>
                                    <button type="button" aria-label={translate("script.addSceneToEpisodeCount", { value0: episode.episodeNumber })} title={translate("script.addScene")} disabled={creatingSceneEpisodeIds.includes(episode.id)} className="flex size-11 shrink-0 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] disabled:opacity-50" onClick={() => void addScene(episode.id)}><Plus className="size-4" aria-hidden="true" /></button>
                                </div>
                                {isExpanded ? (
                                    <div className={styles.sceneGroup}>
                                        {detail?.scenes.map((scene) => {
                                            const isSceneActive = section === "episodes" && selectedSceneId === scene.id;
                                            return (
                                                <button
                                                    key={scene.id}
                                                    type="button"
                                                    aria-current={isSceneActive ? "page" : undefined}
                                                    style={isSceneActive ? { background: "var(--studio-action)", color: "var(--studio-action-foreground)" } : undefined}
                                                    className={`${styles.sceneItem} block w-full truncate rounded-md px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] ${
                                                        isSceneActive
                                                            ? "font-semibold shadow-sm"
                                                            : "text-[var(--studio-muted)] hover:bg-[var(--studio-surface-soft)] hover:text-[var(--studio-ink)]"
                                                    }`}
                                                    onClick={() => onSelectScene(episode.id, scene.id)}
                                                    title={translate("script.sceneCountCount", { value0: scene.sceneNumber, value1: scene.title || translate("script.untitledScene") })}
                                                >{translate("script.sceneCountCount_aa4765", { value0: scene.sceneNumber, value1: scene.title || translate("script.untitledScene") })}</button>
                                            );
                                        })}
                                        {!detail && !episodeLoadErrors[episode.id] ? <div className="px-2 py-1.5 text-xs text-[var(--studio-faint)]"><span>{loadingEpisodeIds.includes(episode.id) ? translate("script.loadingScenes") : translate("script.scenesNotLoadedYet")}</span>{!loadingEpisodeIds.includes(episode.id) ? <button type="button" className="ml-2 underline focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" onClick={() => loadScenes(episode.id)}>{translate("script.load")}</button> : null}</div> : null}
                                        {!detail && episodeLoadErrors[episode.id] ? <div className="px-2 py-1.5 text-xs text-[var(--studio-danger)]"><span>{episodeLoadErrors[episode.id]}</span><button type="button" className="ml-2 underline focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" onClick={() => loadScenes(episode.id)}>{translate("script.retry")}</button></div> : null}
                                        {detail && !detail.scenes.length ? <p className="px-2 py-1.5 text-xs text-[var(--studio-faint)]">{translate("script.noScenesYet")}</p> : null}
                                    </div>
                                ) : null}
                            </div>
                        );
                    })}
                    {!project.episodes.length ? (
                        <p className="px-3 py-2 text-xs text-[var(--studio-faint)]">{translate("script.noEpisodesCreatedYet")}</p>
                    ) : null}
                    <button type="button" className="mt-3 flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--studio-line-strong)] px-3 py-2 text-left text-sm text-[var(--studio-muted)] hover:border-[var(--studio-action)] hover:text-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" onClick={addEpisode}><Plus className="size-4" aria-hidden="true" />{translate("script.addEpisode")}</button>
                    {!project.sourceType && project.importMode !== "direct" ? (
                        <button type="button" className="mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" onClick={onOpenImportModal}>
                            <Upload className="size-3.5 shrink-0" aria-hidden="true" />
                            <span>{translate("script.importSourceNewProject")}</span>
                        </button>
                    ) : null}
                </div>
            </div>
        </nav>
    );
}
