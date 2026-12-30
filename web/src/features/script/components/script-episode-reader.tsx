"use client";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { App, Button, Empty, Modal, Spin, Tooltip } from "antd";
import { ArrowLeft, ArrowRight, Bot, Pencil, Plus, Sparkles, X } from "lucide-react";

import { estimateEpisodeDuration, formatScriptSeconds, SCRIPT_DELIVERY_TYPES } from "../lib/script-duration";
import { createScriptScene, replaceScriptBlock } from "../lib/script-episode-editing";
import { useScriptStore } from "../stores/use-script-store";
import type { ScriptBlock, ScriptCharacter, ScriptScene } from "../types";
import { EpisodeDetailEditor } from "./section-editors";
import styles from "./script-episode-reader.module.css";

const getBlockLabels = (translate = translateMessage): Record<ScriptBlock["blockType"], string> => ({ action: translate("script.action"), dialogue: translate("script.dialogue"), narration: translate("script.narration"), transition: translate("script.transition") });
const getStatusLabels = (translate = translateMessage) => ({ planning: translate("script.planning"), draft: translate("script.draft"), complete: translate("script.completed") });

/** 使用统一口径估算各场真实秒数与整集节奏健康度。 */
function estimateSceneSeconds(scenes: ScriptScene[], targetDurationSeconds: number): number[] {
    return estimateEpisodeDuration(scenes, targetDurationSeconds).sceneSeconds;
}

/** 汇总本场明确配置及对白中出现的出场人物名称（去重）。 */
function resolveSceneCharacterNames(scene: ScriptScene, characters: ScriptCharacter[]): string[] {
    const idSet = new Set<string>(scene.characterIds || []);
    for (const block of scene.blocks) {
        if (block.blockType === "dialogue" && block.characterId) idSet.add(block.characterId);
    }
    const nameMap = new Map(characters.map((character) => [character.id, character.name]));
    const names: string[] = [];
    for (const id of idSet) {
        const name = nameMap.get(id)?.trim();
        if (name && !names.includes(name)) names.push(name);
    }
    return names;
}

/** 合并本场「启下」与「转场说明」，避免重复文本。 */
function buildSceneNextSummary(scene: ScriptScene): string {
    const next = scene.nextRelation?.trim() || "";
    const transition = scene.transitionDescription?.trim() || "";
    if (!next) return transition;
    if (!transition || next.includes(transition)) return next;
    if (transition.includes(next)) return transition;
    return `${next} · ${transition}`;
}

/** 按分集浏览封面与场次，支持卡片内原地微调及完整结构弹窗编辑。 */
export function ScriptEpisodeReader({ selectedEpisodeId, selectedSceneId, sceneEditRequestId, onSceneEditRequestHandled, onSelectEpisode, onSelectScene, onOpenAiGeneration }: { selectedEpisodeId: string; selectedSceneId: string; sceneEditRequestId: string; onSceneEditRequestHandled: () => void; onSelectEpisode: (episodeId: string) => void; onSelectScene: (sceneId: string, episodeId?: string) => void; onOpenAiGeneration: () => void }) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const project = useScriptStore((state) => state.project);
    const detail = useScriptStore((state) => selectedEpisodeId ? state.episodes[selectedEpisodeId] : undefined);
    const loadEpisode = useScriptStore((state) => state.loadEpisode);
    const updateEpisode = useScriptStore((state) => state.updateEpisode);
    const createEpisode = useScriptStore((state) => state.createEpisode);
    const deleteEpisode = useScriptStore((state) => state.deleteEpisode);
    const requestAiAction = useScriptStore((state) => state.requestAiAction);
    const [loadError, setLoadError] = useState("");
    const [editingPage, setEditingPage] = useState<{ episodeId: string; sceneId: string } | null>(null);
    const [editingBlock, setEditingBlock] = useState<{ sceneId: string; blockId: string; value: string } | null>(null);
    const [editingGoal, setEditingGoal] = useState<{ sceneId: string; value: string } | null>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const pageRefs = useRef<Array<HTMLElement | null>>([]);
    const pillRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const scrollingRef = useRef(false);
    const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pageIndexRef = useRef(0);
    const scrolledEpisodeIdRef = useRef("");
    const selectionRef = useRef({ episodeId: selectedEpisodeId, sceneId: selectedSceneId });
    const currentEpisode = project?.episodes.find((episode) => episode.id === selectedEpisodeId);
    const currentEpisodeIndex = project?.episodes.findIndex((episode) => episode.id === selectedEpisodeId) ?? -1;
    const previousEpisode = currentEpisodeIndex > 0 ? project?.episodes[currentEpisodeIndex - 1] : undefined;
    const nextEpisode = currentEpisodeIndex >= 0 ? project?.episodes[currentEpisodeIndex + 1] : undefined;
    const scenes = detail?.scenes;
    const pageIndex = Math.max(0, (scenes?.findIndex((scene) => scene.id === selectedSceneId) ?? -1) + 1);
    const currentScene = pageIndex ? scenes?.[pageIndex - 1] : undefined;
    const editingScene = scenes?.find((scene) => scene.id === editingPage?.sceneId);
    const totalPages = (scenes?.length || 0) + 1;
    const targetDurationSeconds = currentEpisode?.targetDurationSeconds ?? detail?.episode.targetDurationSeconds ?? 0;
    const durationStats = estimateEpisodeDuration(scenes || [], targetDurationSeconds);
    const estimatedDurations = durationStats.sceneSeconds;
    pageIndexRef.current = pageIndex;
    selectionRef.current = { episodeId: selectedEpisodeId, sceneId: selectedSceneId };

    useEffect(() => {
        let active = true;
        setLoadError("");
        if (selectedEpisodeId && !detail) {
            void loadEpisode(selectedEpisodeId).catch((error: unknown) => {
                if (active) setLoadError(error instanceof Error ? error.message : translate("script.couldNotLoadEpisodeText"));
            });
        }
        return () => { active = false; };
    }, [detail, loadEpisode, selectedEpisodeId]);

    useEffect(() => {
        if (detail && selectedSceneId && !detail.scenes.some((scene) => scene.id === selectedSceneId)) onSelectScene("");
    }, [detail, onSelectScene, selectedSceneId]);

    useEffect(() => {
        setEditingPage(null);
        setEditingBlock(null);
        setEditingGoal(null);
    }, [selectedEpisodeId]);

    useEffect(() => {
        setEditingBlock(null);
        setEditingGoal(null);
        pillRefs.current[pageIndex]?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }, [pageIndex]);

    useEffect(() => {
        if (sceneEditRequestId && sceneEditRequestId === selectedSceneId) {
            setEditingPage({ episodeId: selectedEpisodeId, sceneId: selectedSceneId });
            onSceneEditRequestHandled();
        }
    }, [sceneEditRequestId, selectedEpisodeId, selectedSceneId, onSceneEditRequestHandled]);

    useLayoutEffect(() => {
        const card = pageRefs.current[pageIndex];
        if (!card || !trackRef.current) return;
        scrollingRef.current = true;
        const track = trackRef.current;
        const target = card.offsetLeft - (track.clientWidth - card.clientWidth) / 2;
        const episodeChanged = scrolledEpisodeIdRef.current !== detail?.episode.id;
        scrolledEpisodeIdRef.current = detail?.episode.id || "";
        track.scrollTo({ left: target, behavior: episodeChanged || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = setTimeout(() => { scrollingRef.current = false; }, 450);
        return () => { if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current); };
    }, [pageIndex, detail?.episode.id]);

    useEffect(() => {
        const track = trackRef.current;
        if (!track || !scenes) return;
        const handleWheel = (event: WheelEvent) => {
            if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            const body = event.target instanceof Element ? event.target.closest(`.${styles.body}`) : null;
            if (body && ((event.deltaY > 0 && body.scrollTop + body.clientHeight < body.scrollHeight - 2) || (event.deltaY < 0 && body.scrollTop > 2))) return;
            if (Math.abs(event.deltaY) < 6) return;
            event.preventDefault();
            if (wheelTimerRef.current) return;
            const next = Math.max(0, Math.min(pageIndexRef.current + (event.deltaY > 0 ? 1 : -1), scenes.length));
            onSelectScene(scenes[next - 1]?.id || "");
            wheelTimerRef.current = setTimeout(() => { wheelTimerRef.current = null; }, 520);
        };
        track.addEventListener("wheel", handleWheel, { passive: false });
        return () => { track.removeEventListener("wheel", handleWheel); if (wheelTimerRef.current) { clearTimeout(wheelTimerRef.current); wheelTimerRef.current = null; } };
    }, [onSelectScene, scenes]);

    if (!project) return null;

    const selectPage = (index: number) => {
        const nextIndex = Math.max(0, Math.min(index, totalPages - 1));
        const scene = scenes?.[nextIndex - 1];
        onSelectScene(scene?.id || "");
        if (nextIndex === pageIndex && trackRef.current && pageRefs.current[nextIndex]) {
            const track = trackRef.current;
            const card = pageRefs.current[nextIndex];
            track.scrollTo({ left: card.offsetLeft - (track.clientWidth - card.clientWidth) / 2, behavior: "smooth" });
        }
    };

    const selectNextPage = () => {
        if (pageIndex < totalPages - 1) selectPage(pageIndex + 1);
        else if (nextEpisode) onSelectEpisode(nextEpisode.id);
    };

    const selectPreviousPage = async () => {
        if (pageIndex > 0) { selectPage(pageIndex - 1); return; }
        if (!previousEpisode) return;
        try {
            const previousDetail = await loadEpisode(previousEpisode.id);
            if (selectionRef.current.episodeId !== selectedEpisodeId || selectionRef.current.sceneId !== selectedSceneId) return;
            onSelectScene(previousDetail.scenes.at(-1)?.id || "", previousEpisode.id);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("script.couldNotLoadThePreviousEpisodeTryAgain"));
        }
    };

    const confirmDelete = () => {
        if (!detail) return;
        modal.confirm({
            title: translate("script.deleteThisEpisode"), content: translate("script.allScenesAndTextInThisEpisodeWillAlsoBe"), okText: translate("script.delete"), okButtonProps: { danger: true }, cancelText: translate("script.cancel"),
            onOk: async () => {
                try {
                    await deleteEpisode(detail.episode.id);
                    onSelectEpisode(project.episodes.find((episode) => episode.id !== detail.episode.id)?.id || "");
                    message.success(translate("script.episodeDeleted"));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("script.couldNotDeleteTheEpisodeTryAgain"));
                    throw error;
                }
            },
        });
    };

    /** 空态下从 + 卡片直接建第一集。 */
    const addEpisode = () => {
        const id = createEpisode();
        if (id) onSelectEpisode(id);
    };

    /** 空分集时从 + 卡片直接起一场，并进入编辑。 */
    const addScene = () => {
        if (!detail) return;
        const scene = createScriptScene(detail.scenes.length, translate);
        updateEpisode({ ...detail, scenes: [...detail.scenes, scene] });
        onSelectScene(scene.id, detail.episode.id);
        setEditingPage({ episodeId: detail.episode.id, sceneId: scene.id });
    };

    /** 在场次卡片内直接保存单块正文微调。 */
    const saveInlineBlock = (sceneId: string, block: ScriptBlock, nextContent: string) => {
        if (!detail) return;
        const trimmed = nextContent.trim();
        updateEpisode({
            ...detail,
            scenes: detail.scenes.map((scene) => scene.id === sceneId
                ? { ...scene, blocks: replaceScriptBlock(scene.blocks, { ...block, content: trimmed }) }
                : scene),
        });
        setEditingBlock(null);
        message.success(translate("script.blockSavedInline"));
    };

    /** 在场次卡片头部直接保存本场意图。 */
    const saveInlineGoal = (sceneId: string, nextGoal: string) => {
        if (!detail) return;
        updateEpisode({
            ...detail,
            scenes: detail.scenes.map((scene) => scene.id === sceneId
                ? { ...scene, sceneGoal: nextGoal.trim() }
                : scene),
        });
        setEditingGoal(null);
    };

    const confirmDeleteScene = (sceneId: string) => {
        if (!detail) return;
        const sceneIndex = detail.scenes.findIndex((scene) => scene.id === sceneId);
        if (sceneIndex < 0) return;
        modal.confirm({
            title: translate("script.deleteSceneCount", { value0: detail.scenes[sceneIndex].sceneNumber }),
            content: translate("script.allTextInThisSceneWillAlsoBeDeleted"),
            okText: translate("script.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("script.cancel"),
            onOk: () => {
                const nextSceneId = detail.scenes[sceneIndex + 1]?.id || detail.scenes[sceneIndex - 1]?.id || "";
                if (selectedSceneId === sceneId) onSelectScene(nextSceneId);
                updateEpisode({ ...detail, scenes: detail.scenes.filter((scene) => scene.id !== sceneId).map((scene, sortOrder) => ({ ...scene, sortOrder, sceneNumber: sortOrder + 1 })) });
                message.success(translate("script.sceneDeleted"));
            },
        });
    };

    const onScroll = () => {
        if (scrollingRef.current || !trackRef.current || !detail) return;
        const bounds = trackRef.current.getBoundingClientRect();
        const center = bounds.left + bounds.width / 2;
        let nearest = 0;
        let distance = Infinity;
        pageRefs.current.slice(0, totalPages).forEach((card, index) => {
            if (!card) return;
            const rect = card.getBoundingClientRect();
            const nextDistance = Math.abs(rect.left + rect.width / 2 - center);
            if (nextDistance < distance) { nearest = index; distance = nextDistance; }
        });
        if (nearest !== pageIndex) selectPage(nearest);
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
        if (event.target instanceof Element && event.target.closest("input, textarea, select, button, [contenteditable='true'], [role='tab']")) return;
        if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); selectNextPage(); }
        if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); void selectPreviousPage(); }
        if (event.key === "Home") { event.preventDefault(); selectPage(0); }
        if (event.key === "End") { event.preventDefault(); selectPage(totalPages - 1); }
    };

    const formatDurationTag = (seconds: number) => seconds % 60 === 0
        ? translate("script.targetDurationCountMinutes_9ce3ae", { value0: seconds / 60 })
        : translate("script.targetDurationCountSeconds", { value0: seconds });

    const coverEpisode = currentEpisode ?? detail?.episode;
    const healthMeta = durationStats.status === "balanced"
        ? { label: translate("script.durationBalanced"), color: "var(--studio-success)" }
        : durationStats.status === "short"
            ? { label: translate("script.durationShort"), color: "var(--studio-info)" }
            : durationStats.status === "long"
                ? { label: translate("script.durationLong"), color: "var(--studio-warning)" }
                : null;

    return <section className={styles.reader} onKeyDown={onKeyDown} tabIndex={-1} aria-label={translate("script.episodeScriptReader")}>
        <header className={styles.header}>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-[var(--studio-ink)]">{detail ? translate("script.episodeCountCount", { value0: currentEpisode?.episodeNumber ?? detail.episode.episodeNumber, value1: detail.episode.title }) : translate("script.episodeScript_110f7a")}</h2>
                    {detail && durationStats.totalChars > 0 ? (
                        <Tooltip title={translate("script.durationStatsTooltip", { value0: durationStats.totalChars, value1: durationStats.dialogueRatioPercent, value2: 100 - durationStats.dialogueRatioPercent })}>
                            <span
                                className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium"
                                style={healthMeta
                                    ? { color: healthMeta.color, background: `color-mix(in srgb, ${healthMeta.color} 14%, transparent)` }
                                    : { color: "var(--studio-muted)", background: "var(--studio-surface-soft)" }}
                            >
                                ~{formatScriptSeconds(durationStats.estimatedSeconds)}
                                {targetDurationSeconds > 0 ? ` / ${formatScriptSeconds(targetDurationSeconds)}` : ""}
                                {healthMeta ? ` · ${healthMeta.label}` : ""}
                            </span>
                        </Tooltip>
                    ) : null}
                </div>
                <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{currentScene ? translate("script.sceneCountCount", { value0: currentScene.sceneNumber, value1: currentScene.title }) : detail ? getStatusLabels(translate)[detail.episode.completionStatus] : translate("script.selectAnEpisodeToStartWriting")}</p>
            </div>
            {/* 宽屏下右侧常驻「Nana助手」，这个入口只在窄屏（面板隐藏时）保留 */}
            <Button className="xl:hidden!" size="small" icon={<Bot className="size-4" />} onClick={onOpenAiGeneration}>{translate("script.generateWithAi")}</Button>
        </header>
        {!selectedEpisodeId ? <div className="flex min-h-0 flex-1 items-center justify-center p-6"><button type="button" className={styles.newEpisodeCard} onClick={addEpisode} aria-label={translate("script.addEpisode")}><Plus className="size-9" aria-hidden="true" /><span className="text-base font-semibold">{translate("script.addEpisode")}</span><span className="text-xs text-[var(--studio-faint)]">{translate("script.createYourFirstEpisodeToStartWriting")}</span></button></div>
            : loadError ? <div className="flex min-h-0 flex-1 items-center justify-center"><Empty description={loadError}><Button onClick={() => { setLoadError(""); void loadEpisode(selectedEpisodeId).catch((error: unknown) => setLoadError(error instanceof Error ? error.message : translate("script.couldNotLoadEpisodeText"))); }}>{translate("script.reloadEpisode")}</Button></Empty></div>
                : !detail ? <div className="flex min-h-0 flex-1 items-center justify-center"><Spin /></div> : <>
                    <div className={styles.stage} tabIndex={0} aria-label={translate("script.scriptCardsUseTheLeftAndRightArrowKeysTo")}>
                        <div ref={trackRef} className={styles.track} onScroll={onScroll}>
                            <article ref={(element) => { pageRefs.current[0] = element; }} className={`${styles.page} ${pageIndex === 0 ? styles.active : ""} ${pageIndex > 1 ? styles.distant : ""}`}>
                                <div className={`${styles.card} ${styles.cover}`}>
                                    <span className={styles.eyebrow}>{translate("script.episodeCount_0399e1", { value0: coverEpisode?.episodeNumber ?? detail.episode.episodeNumber })}</span>
                                    <h3>{coverEpisode?.title || translate("script.untitledEpisode")}</h3>
                                    <span className={styles.rule} />
                                    <p className={styles.synopsis}>{coverEpisode?.summary || translate("script.noEpisodeSummaryYet")}</p>
                                    {coverEpisode?.openingHook?.trim() || coverEpisode?.climax?.trim() || coverEpisode?.endingHook?.trim() ? (
                                        <div className={styles.coverHighlights}>
                                            {coverEpisode.openingHook?.trim() ? <div className={styles.coverHighlight}><span className={styles.coverHighlightLabel}>{translate("script.openingHook")}：</span>{coverEpisode.openingHook}</div> : null}
                                            {coverEpisode.climax?.trim() ? <div className={styles.coverHighlight}><span className={styles.coverHighlightLabel}>{translate("script.climax")}：</span>{coverEpisode.climax}</div> : null}
                                            {coverEpisode.endingHook?.trim() ? <div className={styles.coverHighlight}><span className={`${styles.coverHighlightLabel} ${styles.coverHighlightHook}`}>{translate("script.cliffhanger")}：</span>{coverEpisode.endingHook}</div> : null}
                                        </div>
                                    ) : null}
                                    <div className={styles.tags}>
                                        <span>{translate("script.countScenes_e0fd98", { value0: scenes?.length || 0 })}</span>
                                        <span>{getStatusLabels(translate)[detail.episode.completionStatus]}</span>
                                        {targetDurationSeconds > 0 ? <span>{formatDurationTag(targetDurationSeconds)}</span> : null}
                                        {durationStats.totalChars > 0 ? <span>{translate("script.wordCountTag", { value0: durationStats.totalChars })}</span> : null}
                                        {durationStats.totalChars > 0 ? <span>{translate("script.dialogueActionRatioTag", { value0: durationStats.dialogueRatioPercent, value1: 100 - durationStats.dialogueRatioPercent })}</span> : null}
                                    </div>
                                    {scenes?.length ? null : <button type="button" className={styles.addCard} onClick={addScene} aria-label={translate("script.addScene")}><Plus className="size-5" aria-hidden="true" /><span>{translate("script.addScene")}</span></button>}
                                    {pageIndex === 1 ? <button type="button" className={styles.previewTarget} aria-label={translate("script.viewEpisodeCover")} onClick={() => selectPage(0)} /> : null}
                                    <div className={styles.cardActions}>
                                        <button type="button" className={styles.cardAction} aria-label={translate("script.editEpisodeCover")} onClick={() => setEditingPage({ episodeId: selectedEpisodeId, sceneId: "" })}><Pencil className="size-4" /></button>
                                        <button type="button" className={styles.cardAction} aria-label={translate("script.generateScenesAndTextForThisEpisodeWithAi")} onClick={() => requestAiAction({ targetType: "episode", targetId: selectedEpisodeId, label: detail?.episode.title || translate("script.untitledEpisode") }, "episodeDraft")}><Sparkles className="size-4" /></button>
                                    </div>
                                </div>
                            </article>
                            {scenes?.map((scene, index) => {
                                const isActiveCard = pageIndex === index + 1;
                                const isPeekCard = Math.abs(pageIndex - index - 1) === 1;
                                const characterNames = resolveSceneCharacterNames(scene, project.characters);
                                const estimatedSec = estimatedDurations[index] || 0;
                                const intentText = scene.sceneGoal?.trim() || scene.actionSummary?.trim() || "";
                                const prevSummary = scene.previousRelation?.trim() || "";
                                const nextSummary = buildSceneNextSummary(scene);
                                const isEditingThisGoal = isActiveCard && editingGoal?.sceneId === scene.id;

                                return <article key={scene.id} ref={(element) => { pageRefs.current[index + 1] = element; }} className={`${styles.page} ${isActiveCard ? styles.active : ""} ${Math.abs(pageIndex - index - 1) > 1 ? styles.distant : ""}`}>
                                    <div className={styles.card}>
                                        <header className={styles.sceneHeader}>
                                            <div className={styles.sceneTopBar}>
                                                <div className={styles.sceneBadgeGroup}>
                                                    <span className={styles.eyebrow}>{translate("script.sceneCount_306fbf", { value0: scene.sceneNumber })}</span>
                                                    {estimatedSec > 0 ? <span className={styles.durationPill}>{translate("script.estimatedSceneSeconds", { value0: estimatedSec })}</span> : null}
                                                </div>
                                                {isActiveCard ? (
                                                    <div className={styles.sceneHeaderActions}>
                                                        <button type="button" className={styles.headerActionBtn} aria-label={translate("script.useAiOnSceneCount", { value0: scene.sceneNumber })} onClick={() => requestAiAction({ targetType: "scene", targetId: scene.id, label: `${detail?.episode.title || translate("script.untitledEpisode")} · ${scene.title || translate("script.sceneCount", { value0: scene.sceneNumber })}` }, "polish")}>
                                                            <Sparkles className="size-3.5" />
                                                            <span className={styles.headerActionText}>{translate("script.askAiForScene")}</span>
                                                        </button>
                                                        <button type="button" className={styles.headerActionBtn} aria-label={translate("script.editSceneCount", { value0: scene.sceneNumber })} onClick={() => setEditingPage({ episodeId: selectedEpisodeId, sceneId: scene.id })}>
                                                            <Pencil className="size-3.5" />
                                                            <span className={styles.headerActionText}>{translate("script.edit")}</span>
                                                        </button>
                                                        <button type="button" className={styles.headerIconBtn} aria-label={translate("script.deleteSceneCount_bd555e", { value0: scene.sceneNumber })} onClick={() => confirmDeleteScene(scene.id)}>
                                                            <X className="size-4" />
                                                        </button>
                                                    </div>
                                                ) : null}
                                            </div>
                                            <h3>{scene.title || translate("script.untitledScene")}</h3>
                                            <div className={styles.metadataRow}>
                                                <span>{project.locations.find((location) => location.id === scene.locationId)?.name || translate("script.locationNotSet")}</span>
                                                <span>·</span>
                                                <span>{scene.timeDescription || translate("script.timeNotSet")}</span>
                                                <span>·</span>
                                                <span>{({ interior: translate("script.interior"), exterior: translate("script.exterior"), mixed: translate("script.mixed") })[scene.interiorExterior]}</span>
                                                {characterNames.length ? <>
                                                    <span className={styles.metaDivider}>|</span>
                                                    <div className={styles.characterPills}>
                                                        {characterNames.map((name) => <span key={name} className={styles.characterPill}>{name}</span>)}
                                                    </div>
                                                </> : null}
                                            </div>
                                            {isEditingThisGoal ? (
                                                <div className={styles.goalBox}>
                                                    <textarea
                                                        rows={2}
                                                        autoFocus
                                                        className={styles.inlineTextarea}
                                                        value={editingGoal.value}
                                                        onChange={(event) => setEditingGoal({ sceneId: scene.id, value: event.target.value })}
                                                        onKeyDown={(event) => {
                                                            if (event.key === "Escape") { event.preventDefault(); setEditingGoal(null); }
                                                            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); saveInlineGoal(scene.id, editingGoal.value); }
                                                        }}
                                                    />
                                                    <div className={styles.inlineActions}>
                                                        <button type="button" className={styles.inlineCancelBtn} onClick={() => setEditingGoal(null)}>{translate("script.cancel")}</button>
                                                        <button type="button" className={styles.inlineSaveBtn} onClick={() => saveInlineGoal(scene.id, editingGoal.value)}>{translate("script.save")}</button>
                                                    </div>
                                                </div>
                                            ) : isActiveCard ? (
                                                <button
                                                    type="button"
                                                    className={`${styles.goalBox} ${styles.goalBoxInteractive} ${intentText ? "" : styles.goalBoxEmpty}`}
                                                    onClick={() => setEditingGoal({ sceneId: scene.id, value: scene.sceneGoal || "" })}
                                                >
                                                    <span className={styles.goalLabel}>{translate("script.sceneIntent")}：</span>
                                                    <span>{intentText || translate("script.sceneIntentEmpty")}</span>
                                                </button>
                                            ) : intentText ? (
                                                <div className={styles.goalBox}>
                                                    <span className={styles.goalLabel}>{translate("script.sceneIntent")}：</span>
                                                    <span>{intentText}</span>
                                                </div>
                                            ) : null}
                                        </header>

                                        <div className={styles.body}>
                                            {scene.blocks.length ? scene.blocks.map((block) => (
                                                <ScriptReadingBlock
                                                    key={block.id}
                                                    block={block}
                                                    characters={project.characters}
                                                    canInlineEdit={isActiveCard}
                                                    editingValue={editingBlock?.sceneId === scene.id && editingBlock.blockId === block.id ? editingBlock.value : null}
                                                    onStartEdit={() => setEditingBlock({ sceneId: scene.id, blockId: block.id, value: block.content })}
                                                    onChangeEdit={(value) => setEditingBlock({ sceneId: scene.id, blockId: block.id, value })}
                                                    onCancelEdit={() => setEditingBlock(null)}
                                                    onSaveEdit={(value) => saveInlineBlock(scene.id, block, value)}
                                                />
                                            )) : <p className="text-sm text-[var(--studio-muted)]">{translate("script.thisSceneHasNoTextYetSwitchToEditMode")}</p>}
                                        </div>

                                        <footer className={styles.sceneFooter}>
                                            {prevSummary || nextSummary ? <>
                                                {prevSummary ? <div className={styles.sceneLinkLine} title={prevSummary}><span className={styles.scenePrevLabel}>{translate("script.scenePrevLink")}：</span><span className={styles.sceneLinkText}>{prevSummary}</span></div> : null}
                                                {nextSummary ? <div className={styles.sceneLinkLine} title={nextSummary}><span className={styles.sceneNextLabel}>{translate("script.sceneNextLink")} ↳</span><span className={styles.sceneLinkText}>{nextSummary}</span></div> : null}
                                            </> : (
                                                <button type="button" className={styles.sceneLinkEmptyBtn} onClick={() => setEditingPage({ episodeId: selectedEpisodeId, sceneId: scene.id })}>
                                                    {translate("script.sceneLinkEmpty")}
                                                </button>
                                            )}
                                        </footer>

                                        {isPeekCard ? <button type="button" className={styles.previewTarget} aria-label={translate("script.viewSceneCount", { value0: scene.sceneNumber })} onClick={() => selectPage(index + 1)} /> : null}
                                    </div>
                                </article>;
                            })}
                        </div>
                        <button type="button" className={`${styles.sideArrow} ${styles.previous}`} aria-label={translate("script.previousPage")} disabled={!pageIndex && !previousEpisode} onClick={() => void selectPreviousPage()}><ArrowLeft className="size-5" /></button>
                        <button type="button" className={`${styles.sideArrow} ${styles.next}`} aria-label={translate("script.nextPage")} disabled={pageIndex === totalPages - 1 && !nextEpisode} onClick={selectNextPage}><ArrowRight className="size-5" /></button>
                    </div>
                    <footer className={styles.footer}>
                        <Button aria-label={translate("script.previousPage")} icon={<ArrowLeft className="size-4" />} disabled={!pageIndex && !previousEpisode} onClick={() => void selectPreviousPage()} />
                        <div className={styles.scenePills} role="tablist" aria-label={translate("script.goToEpisodePage")}>
                            <button
                                ref={(element) => { pillRefs.current[0] = element; }}
                                type="button"
                                role="tab"
                                aria-selected={pageIndex === 0}
                                className={`${styles.scenePill} ${pageIndex === 0 ? styles.scenePillActive : ""}`}
                                onClick={() => selectPage(0)}
                            >
                                {translate("script.episodeCoverShort")}
                            </button>
                            {scenes?.map((scene, index) => (
                                <button
                                    key={scene.id}
                                    ref={(element) => { pillRefs.current[index + 1] = element; }}
                                    type="button"
                                    role="tab"
                                    aria-selected={pageIndex === index + 1}
                                    className={`${styles.scenePill} ${pageIndex === index + 1 ? styles.scenePillActive : ""}`}
                                    title={translate("script.sceneCountCount", { value0: scene.sceneNumber, value1: scene.title || translate("script.untitledScene") })}
                                    onClick={() => selectPage(index + 1)}
                                >
                                    {translate("script.sceneCountCount", { value0: scene.sceneNumber, value1: scene.title || translate("script.untitledScene") })}
                                </button>
                            ))}
                        </div>
                        <span className={styles.pageCounter}>{pageIndex + 1} / {totalPages}</span>
                        <Button aria-label={translate("script.nextPage")} icon={<ArrowRight className="size-4" />} disabled={pageIndex === totalPages - 1 && !nextEpisode} onClick={selectNextPage} />
                    </footer>
                    <Modal title={editingPage?.sceneId ? translate("script.editSceneCountCount", { value0: editingScene?.sceneNumber ?? "", value1: editingScene?.title || translate("script.untitledScene") }) : translate("script.editEpisodeCover")} open={Boolean(editingPage && editingPage.episodeId === selectedEpisodeId && (!editingPage.sceneId || editingScene))} onCancel={() => setEditingPage(null)} footer={null} width={900} styles={{ body: { maxHeight: "70vh", overflowY: "auto" } }} destroyOnHidden>
                        {editingPage && editingPage.episodeId === selectedEpisodeId && (!editingPage.sceneId || editingScene) ? <EpisodeDetailEditor detail={currentEpisode ? { ...detail, episode: currentEpisode } : detail} sceneId={editingPage.sceneId || undefined} onChange={updateEpisode} onDelete={() => { setEditingPage(null); confirmDelete(); }} onSelectScene={(sceneId) => { onSelectScene(sceneId); setEditingPage({ episodeId: selectedEpisodeId, sceneId }); }} /> : null}
                    </Modal>
                </>}
    </section>;
}

/** 根据正文块类型排版阅读内容，并支持在当前场次卡片内原地微调。 */
function ScriptReadingBlock({
    block,
    characters,
    canInlineEdit,
    editingValue,
    onStartEdit,
    onChangeEdit,
    onCancelEdit,
    onSaveEdit,
}: {
    block: ScriptBlock;
    characters: ScriptCharacter[];
    canInlineEdit: boolean;
    editingValue: string | null;
    onStartEdit: () => void;
    onChangeEdit: (value: string) => void;
    onCancelEdit: () => void;
    onSaveEdit: (value: string) => void;
}) {
    const translate = useTranslation();
    const speaker = block.blockType === "dialogue" ? characters.find((character) => character.id === block.characterId)?.name || translate("script.noCharacterSelected") : "";
    const deliveryMeta = block.deliveryType && block.deliveryType !== "normal"
        ? SCRIPT_DELIVERY_TYPES.find((item) => item.value === block.deliveryType)?.shortLabel || block.deliveryType.toUpperCase()
        : "";
    const emotionCue = (block.emotionCue || "").trim();
    const isEditing = editingValue !== null;
    return <div className={`${styles.block} ${styles[block.blockType]}`}>
        <div className={styles.blockHeader}>
            <span className={styles.blockLabel}>
                {speaker || getBlockLabels(translate)[block.blockType]}
                {deliveryMeta ? <span className={styles.blockOrigin}>{deliveryMeta}</span> : null}
                {emotionCue ? <span className={styles.blockOrigin}>{emotionCue}</span> : null}
                {block.origin === "adapted" ? <span className={styles.blockOrigin}>{translate("script.adaptation")}</span> : null}
            </span>
            {canInlineEdit && !isEditing ? (
                <button type="button" className={styles.inlineEditTrigger} onClick={onStartEdit}>
                    {translate("script.quickEditBlock")}
                </button>
            ) : null}
        </div>
        {isEditing ? <>
            <textarea
                rows={Math.min(6, Math.max(2, Math.ceil(editingValue.length / 32)))}
                autoFocus
                className={styles.inlineTextarea}
                value={editingValue}
                onChange={(event) => onChangeEdit(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === "Escape") { event.preventDefault(); onCancelEdit(); }
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); onSaveEdit(editingValue); }
                }}
            />
            <div className={styles.inlineActions}>
                <button type="button" className={styles.inlineCancelBtn} onClick={onCancelEdit}>{translate("script.cancel")}</button>
                <button type="button" className={styles.inlineSaveBtn} onClick={() => onSaveEdit(editingValue)}>{translate("script.save")}</button>
            </div>
        </> : (
            <p>{block.content || translate("script.noCountContentYet", { value0: getBlockLabels(translate)[block.blockType] })}</p>
        )}
    </div>;
}
