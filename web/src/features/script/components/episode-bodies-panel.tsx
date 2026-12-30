"use client";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useEffect, useState } from "react";
import { App, Alert, Button, Progress, Radio, Select, Tag } from "antd";
import { nanoid } from "nanoid";

import { creditText } from "@/shared/lib/credit-amounts";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { useModelConfigurationGuard } from "@/features/settings/hooks/use-model-configuration-guard";
import { useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { cancelEpisodeBodies, episodeBodiesStatus, latestEpisodeBodies, quoteEpisodeBodies, retryEpisodeBodies } from "@/services/api/script";
import { formatTextBillingRate, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { useScriptStore } from "../stores/use-script-store";
import type { EpisodeBodiesJob, EpisodeBodiesMode, NovelAdaptationJobStatus } from "../types";

/** 正文批量任务的进度查询间隔。 */
const JOB_POLL_INTERVAL_MILLISECONDS = 3000;

const getJobStatusLabels = (translate = translateMessage): Record<NovelAdaptationJobStatus, string> => ({ queued: translate("script.queued"), running: translate("script.generating"), awaiting: translate("script.awaitingConfirmation"), completed: translate("script.completed"), failed: translate("script.episodeGenerationFailed"), canceled: translate("script.episodeGenerationCanceled") });
const JOB_STATUS_COLORS: Record<NovelAdaptationJobStatus, string> = { queued: "blue", running: "blue", awaiting: "gold", completed: "green", failed: "red", canceled: "default" };

/** 生成模式的中文名与结果去向，两处文案共用。 */
const getModeLabels = (translate = translateMessage): Record<EpisodeBodiesMode, string> => ({ apply: translate("script.generateDirectlyIntoTheScriptRecommended"), draft: translate("script.generateDraftsForReviewApproveEachEpisodeIndividually") });
const getModeDetails = (translate = translateMessage): Record<EpisodeBodiesMode, string> => ({
    apply: translate("script.eachCompletedEpisodeIsImmediatelySavedIntoTheScriptAs"),
    draft: translate("script.resultsAreSavedAsDraftsPreviewAndApproveEachEpisode"),
});

/**
 * 批量生成分集正文：把已固定的分集一次排队写成场次与正文。
 *
 * @param onJobChange 任务状态变化回调，供上层流程步骤条显示第 8 步「分集正文」的进度
 */
export function EpisodeBodiesPanel({ onJobChange }: { onJobChange?: (job: EpisodeBodiesJob | null) => void }) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const project = useScriptStore((state) => state.project);
    const saveStatus = useScriptStore((state) => state.saveStatus);
    const reloadProject = useScriptStore((state) => state.reloadProject);
    const adaptationRefreshKey = useScriptStore((state) => state.novelRefreshKeys.adaptation);
    const assistantModel = useScriptStore((state) => state.assistantModel);
    const setPendingNovelAction = useScriptStore((state) => state.setPendingNovelAction);
    const setAssistantOpen = useScriptStore((state) => state.setAssistantOpen);
    const config = useEffectiveConfig();
    const ensureModelConfiguration = useModelConfigurationGuard();
    const [mode, setMode] = useState<EpisodeBodiesMode>("apply");
    const [episodeIds, setEpisodeIds] = useState<string[]>([]);
    const job = useScriptStore((state) => state.episodeBodiesJob);
    const setJob = useScriptStore((state) => state.setEpisodeBodiesJob);
    const [jobBusy, setJobBusy] = useState(false);
    const projectId = project?.id || "";
    const activeModel = assistantModel || config.textModel;
    const episodes = project?.episodes || [];
    // completionStatus 只反映分集规划的进度，判断不了一集有没有场次，所以默认范围取全部分集。
    const episodeKey = episodes.map((episode) => episode.id).join(",");

    // 上层流程步骤条的第 8 步依赖这里的状态，任务一变就上报。
    useEffect(() => { onJobChange?.(job); }, [job, onJobChange]);
    useEffect(() => { setEpisodeIds(episodes.map((episode) => episode.id)); }, [episodeKey]);
    // 刷新后恢复最近一次任务，避免用户失去续跑入口；项目还没有任务时不显示任务区。
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        void latestEpisodeBodies(projectId)
            .then((latest) => {
                if (active && useScriptStore.getState().project?.id === projectId) {
                    setJob(latest || null);
                }
            })
            .catch((error: unknown) => { if (active) message.error(error instanceof Error ? error.message : translate("script.couldNotLoadGenerationProgress")); });
        return () => { active = false; };
    }, [adaptationRefreshKey, projectId, setJob]);

    const jobId = job?.jobId || "";
    const jobRunning = job != null && (job.status === "queued" || job.status === "running");
    useEffect(() => {
        if (!jobRunning || !jobId) return;
        // 轮询失败只在第一次提示，否则每 3 秒都会弹一次。
        let notified = false;
        const timer = window.setInterval(() => {
            void episodeBodiesStatus(projectId, jobId).then((next) => {
                notified = false;
                setJob(next);
                if (next.status !== "completed") {
                    if (next.status === "failed" || next.status === "canceled") void refreshCreditWallets().catch(() => undefined);
                    return;
                }
                message.success(translate("script.generatedBodyTextForCountEpisodes", { value0: next.processedEpisodes }));
                void refreshCreditWallets().catch(() => undefined);
                void reloadProject();
            }).catch((error: unknown) => {
                if (notified) return;
                notified = true;
                message.error(error instanceof Error ? error.message : translate("script.couldNotRefreshGenerationProgress"));
            });
        }, JOB_POLL_INTERVAL_MILLISECONDS);
        return () => window.clearInterval(timer);
    }, [jobId, jobRunning, projectId]);

    if (!project) return null;

    /** 批量生成正文：先按所选分集免费报价，再交由右侧 Nana 助手确认后入队。 */
    const runBatch = async () => {
        const selectedModel = useScriptStore.getState().assistantModel || config.textModel;
        if (!ensureModelConfiguration("text", selectedModel)) return;
        if (!episodeIds.length) return message.warning(translate("script.selectAtLeastOneEpisodeToGenerate"));
        const savedOk = await useScriptStore.getState().ensureSaved();
        if (!savedOk) return message.warning(useScriptStore.getState().saveError || translate("script.saveYourScriptChangesBeforeGenerating"));
        const latestProject = useScriptStore.getState().project || project;
        setJobBusy(true);
        try {
            const quote = await quoteEpisodeBodies({ projectId, expectedRevision: latestProject.revision, model: selectedModel, mode, episodeIds });
            const rateText = formatTextBillingRate(
                quote.billingConfiguration ?? resolveModelTextBillingConfiguration(config.modelCosts, selectedModel),
            );
            setPendingNovelAction({
                kind: "episodeBodies",
                model: selectedModel,
                mode,
                episodeIds: [...episodeIds],
                clientRequestId: nanoid(),
                quote,
                billingRate: rateText,
            });
            setAssistantOpen(true);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("script.couldNotStartBatchGeneration"));
        } finally {
            setJobBusy(false);
        }
    };

    /** 从失败或取消处继续，已完成分集保留，只对续跑产生的新用量计费。 */
    const retryJob = () => {
        if (!job) return;
        modal.confirm({
            title: translate("script.resumeUnfinishedEpisodes"),
            content: (
                <div className="mt-3 space-y-1 text-sm">
                    <p>{translate("script.keepCountCompletedEpisodesAndRegenerateOnlyTheRemaining_137560", { value0: job.processedEpisodes, value1: job.failedEpisodeIds.length })}</p>
                    <p className="text-xs text-[var(--studio-muted)]">{translate("script.resolveTheCauseOfTheFailureFirstForExampleRestart")}</p>
                </div>
            ),
            okText: translate("script.continueGenerating"),
            cancelText: translate("script.cancel"),
            onOk: async () => {
                setJobBusy(true);
                try {
                    setJob(await retryEpisodeBodies(projectId, job.jobId));
                    message.success(translate("script.submittedResumingUnfinishedEpisodes"));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("script.couldNotResumeGeneration"));
                    throw error;
                } finally { setJobBusy(false); }
            },
        });
    };

    /** 取消时保留已生成正文，显示实际结算金额。 */
    const cancelJob = () => {
        if (!job) return;
        modal.confirm({
            title: translate("script.cancelBatchGeneration"),
            content: translate("script.episodeCancellationRule"),
            okText: translate("script.confirmCancellation"),
            cancelText: translate("script.continueGenerating"),
            onOk: async () => {
                setJobBusy(true);
                try {
                    const next = await cancelEpisodeBodies(projectId, job.jobId);
                    setJob(next);
                    void refreshCreditWallets().catch(() => undefined);
                    message.success(translate("script.episodeCancellationResult", { credits: creditText(next.credits) }));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("script.couldNotCancel"));
                } finally { setJobBusy(false); }
            },
        });
    };

    return <div className="mt-3 border-t border-dashed border-[var(--studio-line-strong)] pt-3">
        <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{translate("script.batchEpisodeGeneration")}</h3>
            {job ? <Tag color={JOB_STATUS_COLORS[job.status]} className="mr-0">{getJobStatusLabels(translate)[job.status]}</Tag> : null}
            <span className="flex-1" />
            {jobRunning
                ? <Button size="small" danger loading={jobBusy} onClick={cancelJob}>{translate("script.cancelTask")}</Button>
                : <Button type="primary" size="small" loading={jobBusy} disabled={!episodes.length} onClick={() => void runBatch()}>{job ? translate("script.regenerateInBatch") : translate("script.generateEpisodeTextInBatch")}</Button>}
        </div>
        <p className="mt-1 text-xs text-[var(--studio-muted)]">{translate("script.generateScenesActionDialogueAndNarrationForTheFixedEpisode")}</p>
        {job ? <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--studio-muted)]">
                <span>{translate("script.generatedCountCountEpisodes_b69cb7", { value0: job.processedEpisodes, value1: job.totalEpisodes })}</span>
                <span>{translate("script.actualTokenCost", { credits: creditText(job.credits) })}</span>
                {job.retryCount ? <span>{translate("script.resumedCountTimes_a627b9", { value0: job.retryCount })}</span> : null}
            </div>
            {jobRunning ? <Progress percent={job.totalEpisodes ? Math.min(99, Math.round(job.processedEpisodes / job.totalEpisodes * 100)) : 0} size="small" showInfo={false} strokeColor="var(--studio-primary)" /> : null}
            {job.status === "completed" ? <Alert type="success" showIcon title={translate("script.generatedBodyTextForCountEpisodes", { value0: job.processedEpisodes })} description={job.mode === "draft" ? translate("script.scriptDataRefreshedThisBatchProducedReviewDraftsApproveEach") : translate("script.scriptDataRefreshedScenesAndBodyTextHaveBeenAdded")} /> : null}
            {job.errorMessage ? <Alert type="error" showIcon title={job.errorMessage} /> : null}
            {job.status === "failed" || job.status === "canceled" ? <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm">{translate("script.countEpisodesRemainUnfinishedCompletedEpisodesWillBeKept_cfd86b", { value0: job.failedEpisodeIds.length })}</span>
                <span className="flex-1" />
                {job.failedEpisodeIds.length ? <Button type="primary" size="small" loading={jobBusy} onClick={retryJob}>{translate("script.resumeUnfinishedEpisodes_039066")}</Button> : null}
            </div> : null}
        </div> : null}
        <div className="mt-3 space-y-3 rounded-lg border border-dashed border-[var(--studio-line-strong)] p-3">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{translate("script.generationRange")}</span>
                <span className="text-xs text-[var(--studio-muted)]">{translate("script.selectedCountCountEpisodes_638d82", { value0: episodeIds.length, value1: episodes.length })}</span>
                <span className="flex-1" />
                <Button size="small" type="link" className="px-0" disabled={!episodes.length} onClick={() => setEpisodeIds(episodes.map((episode) => episode.id))}>{translate("script.all")}</Button>
                <Button size="small" type="link" className="px-0" disabled={!episodeIds.length} onClick={() => setEpisodeIds([])}>{translate("script.deselectAll")}</Button>
                <Button size="small" type="link" className="px-0" disabled={!episodes.length} onClick={() => setEpisodeIds(episodes.filter((episode) => episode.completionStatus !== "complete").map((episode) => episode.id))}>{translate("script.selectUnfinishedOnly")}</Button>
            </div>
            {episodes.length
                ? <Select mode="multiple" className="w-full" value={episodeIds} maxTagCount="responsive" showSearch optionFilterProp="label" placeholder={translate("script.selectEpisodesToGenerate")} options={episodes.map((episode) => ({ value: episode.id, label: translate("script.episodeCountCount", { value0: episode.episodeNumber, value1: episode.title || translate("script.untitledEpisode") }) }))} onChange={(value: string[]) => setEpisodeIds(value)} />
                : <Alert type="warning" showIcon title={translate("script.completeTheEpisodePlanFirst")} description={translate("script.fullBookAdaptationFixesEpisodeIdentitiesAndNumbersBeforeBatch")} />}
            <div className="space-y-1">
                <p className="text-sm font-medium">{translate("script.generationMode")}</p>
                <Radio.Group value={mode} onChange={(event) => setMode(event.target.value)} options={[{ value: "apply", label: getModeLabels(translate).apply }, { value: "draft", label: getModeLabels(translate).draft }]} />
                <p className="text-xs text-[var(--studio-muted)]">{getModeDetails(translate)[mode]}</p>
            </div>
            <Alert type="info" showIcon
                title={`文本模型跟随右侧 Nana 助手（当前费率：${formatTextBillingRate(resolveModelTextBillingConfiguration(config.modelCosts, activeModel))}）`}
                description="每集按实际 Token 用量实时结算。取消或失败时，已发生的调用照常计费，未执行部分不扣费。" />
        </div>
    </div>;
}
