package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.AiTaskDtos.AiGenerationTaskResponse;
import com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference;
import com.novanovastudio.dto.AiTaskDtos.CreateAiTaskRequest;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.ViralCloneDtos.AnalysisSummary;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.PersonaProfile;
import com.novanovastudio.dto.ViralCloneDtos.PreparedShot;
import com.novanovastudio.dto.ViralCloneDtos.ResultData;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import com.novanovastudio.dto.ViralCloneDtos.Template;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.repository.ViralCloneBlueprintRepository;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.storage.MediaAccessService;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻后台工作流执行器：串联视频拆解、首帧实景定妆、智能双轨视频生成及 FFmpeg 合片。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:40:00
 */
@Component
@Slf4j
public class ViralCloneWorkflowRunner {

    private static final int LEASE_SECONDS = 300;
    private static final int MAX_VISION_IMAGES = 8;
    private static final int WORKFLOW_CONCURRENCY = 3;
    private static final long MAX_VIDEO_BYTES = 500L * 1024 * 1024;
    private static final Duration FRAME_REPERSIST_TIMEOUT = Duration.ofSeconds(60);
    private static final Set<String> TERMINAL_TASK_STATUSES = Set.of("success", "failed", "canceled");
    private static final Pattern MEDIA_MENTION_PATTERN = Pattern.compile("(?i)@(?:图片|图像|视频|音频|image|video|audio)\\s*\\d+");
    private static final Pattern IMAGE_MENTION_INDEX_PATTERN = Pattern.compile("(?i)@(?:图片|图像|image)\\s*(\\d+)");
    private static final Pattern VIDEO_MENTION_PATTERN = Pattern.compile("(?i)@(?:视频|video)\\s*\\d+");
    private static final Pattern POST_OVERLAY_NOTE_PATTERN = Pattern.compile(
            "(?m)(^|[。；;\\n])\\s*后期[^。；;\\n]*(?:叠|留位|字幕|花字)[^。；;\\n]*[。；;]?");

    private final TeamTaskScopeService teamTaskScopeService;
    private final ViralCloneRepository repository;
    private final AiTaskService aiTaskService;
    private final PersistenceService persistenceService;
    private final AiHttpClient aiHttpClient;
    private final ViralCloneBlueprintRepository blueprintRepository;

    /**
     * Spring 主构造函数（含可选蓝图批次状态回写仓储）。
     */
    @Autowired
    public ViralCloneWorkflowRunner(TeamTaskScopeService teamTaskScopeService,
                                    ViralCloneRepository repository,
                                    AiTaskService aiTaskService,
                                    PersistenceService persistenceService,
                                    AiHttpClient aiHttpClient,
                                    ViralCloneBlueprintRepository blueprintRepository) {
        this.teamTaskScopeService = teamTaskScopeService;
        this.repository = repository;
        this.aiTaskService = aiTaskService;
        this.persistenceService = persistenceService;
        this.aiHttpClient = aiHttpClient;
        this.blueprintRepository = blueprintRepository;
    }

    /** 兼容既有单元测试的 5 参构造函数。 */
    public ViralCloneWorkflowRunner(TeamTaskScopeService teamTaskScopeService,
                                    ViralCloneRepository repository,
                                    AiTaskService aiTaskService,
                                    PersistenceService persistenceService,
                                    AiHttpClient aiHttpClient) {
        this(teamTaskScopeService, repository, aiTaskService, persistenceService, aiHttpClient, null);
    }

    /**
     * 在持久化作用域内认领并推进爆款复刻任务直到结束或人工检查点。
     *
     * @param jobId String 任务标识
     * @return Mono<Void> 执行完成信号
     */
    public Mono<Void> process(String jobId) {
        return teamTaskScopeService.execute("viral_clone_jobs", jobId, () -> runInScope(jobId));
    }

    private Mono<Void> runInScope(String jobId) {
        return repository.claimJob(jobId, LEASE_SECONDS)
                .flatMap(claimed -> {
                    if (!Boolean.TRUE.equals(claimed)) {
                        return Mono.empty();
                    }
                    Disposable renewer = Flux.interval(Duration.ofSeconds(30))
                            .flatMap(ignored -> repository.renewLease(jobId, LEASE_SECONDS)
                                    .onErrorResume(err -> {
                                        log.warn("爆款复刻任务租约续期失败: jobId={}", jobId, err);
                                        return Mono.empty();
                                    }))
                            .subscribe(ignored -> {}, err -> log.warn("爆款复刻任务租约续期流异常: jobId={}", jobId, err));
                    return executePipeline(jobId)
                            .onErrorResume(error -> handlePipelineError(jobId, error))
                            .doFinally(signal -> renewer.dispose());
                });
    }

    private Mono<Void> executePipeline(String jobId) {
        return repository.findJob(jobId).flatMap(job -> {
            if (isInactive(job.status())) {
                return Mono.empty();
            }
            return repository.tool(job.toolKey())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "复刻模式配置不存在")))
                    .flatMap(tool -> repository.listShots(jobId).collectList()
                            .flatMap(shots -> advanceFromState(job, tool, shots)));
        });
    }

    private Mono<Void> advanceFromState(JobRow job, Tool tool, List<ShotRow> shots) {
        if (isInactive(job.status())) {
            return Mono.empty();
        }
        boolean isDirect = isDirectClone(job.inputs());
        if (isDirect) {
            return runDirectVideoStage(job, tool, shots);
        }
        if ("pending".equals(job.status()) || "analyzing".equals(job.status())) {
            // 蓝图变体快速通道：跳过原片抽帧/网格拆解，仅执行轻量提示词适配后直入首帧生成。
            if (job.blueprintId() != null && !shots.isEmpty() && !StringUtils.hasText(job.analysisTaskId())) {
                return adaptBlueprintPrompts(job, tool, shots);
            }
            boolean analysisCompleted = !shots.isEmpty()
                    && shots.stream().allMatch(s -> s.scriptData() != null && StringUtils.hasText(s.scriptData().imagePrompt()));
            if (!analysisCompleted) {
                return runAnalysisStage(job, tool, shots);
            }
            // 若镜头脚本已生成完毕，按是否开启暂停节点直接进入后续阶段。
            String next = job.pauseAtCheckpoints() ? "waitingScript" : "generatingFrames";
            int progress = job.pauseAtCheckpoints() ? 30 : 35;
            return repository.updateJobState(job.id(), next, progress, "", job.pauseAtCheckpoints())
                    .then(job.pauseAtCheckpoints() ? Mono.empty() : executePipeline(job.id()));
        }
        if ("generatingFrames".equals(job.status())) {
            return runFramesStage(job, tool, shots);
        }
        if ("generatingVideos".equals(job.status())) {
            return runVideosStage(job, tool, shots);
        }
        if ("composing".equals(job.status())) {
            // 爆款复刻合片已迁移至浏览器端完成，后台队列不再执行 FFmpeg 合片。
            return Mono.empty();
        }
        return Mono.empty();
    }

    private Mono<Void> runAnalysisStage(JobRow job, Tool tool, List<ShotRow> existingShots) {
        Mono<Boolean> reuseExisting = (StringUtils.hasText(job.analysisTaskId()) && !existingShots.isEmpty())
                ? findExistingTask(job.userId(), job.analysisTaskId())
                        .flatMap(existing -> resolveExistingTask(job.id(), job.userId(), existing, "analysis")
                                .flatMap(doneTask -> applyAnalysisResult(
                                        job, existingShots.stream().map(ShotRow::shotIndex).toList(), doneTask))
                                .thenReturn(true))
                        .defaultIfEmpty(false)
                : Mono.just(false);
        return reuseExisting.flatMap(reused -> reused ? Mono.empty() : extractAndAnalyze(job, tool));
    }

    private Mono<Void> extractAndAnalyze(JobRow job, Tool tool) {
        CloneInput input = job.inputs();
        String videoModel = firstNonEmpty(input.videoModel(), tool.settings().defaultVideoModel());
        String analysisModel = firstNonEmpty(tool.settings().analysisModel(), "");
        List<PreparedShot> preparedShots = input.preparedShots();
        if (preparedShots == null || preparedShots.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                    "缺少浏览器端预拆解的分镜素材，请重新提交爆款复刻任务"));
        }
        List<PreparedShot> ordered = preparedShots.stream()
                .sorted(Comparator.comparingInt(PreparedShot::shotIndex)).toList();
        int sourceWidth = input.sourceWidth() == null ? 720 : input.sourceWidth();
        int sourceHeight = input.sourceHeight() == null ? 1280 : input.sourceHeight();
        long sourceDurationMs = input.sourceDurationMs() == null
                ? ordered.getLast().endMs() : input.sourceDurationMs();
        return repository.updateJobState(job.id(), "analyzing", 10, "", false)
                .then(aiTaskService.resolveVideoCloneModelProfile(videoModel, input.resolution()))
                .then(Flux.fromIterable(ordered)
                        .concatMap(shot -> persistenceService.getMediaInfoForUser(
                                        job.userId(), shot.frameStorageKey(), MediaAccessService.Purpose.THIRD_PARTY)
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND,
                                        "镜头 " + shot.shotIndex() + " 首帧图片不存在或无权访问")))
                                .flatMap(frameMedia -> {
                                    if (!StringUtils.hasText(shot.contactSheetStorageKey())) {
                                        return Mono.just(new StoredShotAsset(shot, frameMedia, frameMedia));
                                    }
                                    return persistenceService.getMediaInfoForUser(
                                                    job.userId(), shot.contactSheetStorageKey(), MediaAccessService.Purpose.THIRD_PARTY)
                                            .defaultIfEmpty(frameMedia)
                                            .map(sheetMedia -> new StoredShotAsset(shot, frameMedia, sheetMedia));
                                }))
                        .collectList()
                        .flatMap(storedShots -> storeExtractedAndAnalyze(
                                job, tool, sourceWidth, sourceHeight, sourceDurationMs, storedShots, analysisModel)));
    }

    private record StoredShotAsset(
            PreparedShot shot,
            PersistenceDtos.UploadedMediaResponse frameMedia,
            PersistenceDtos.UploadedMediaResponse contactSheetMedia
    ) {}

    private Mono<Void> storeExtractedAndAnalyze(JobRow job, Tool tool,
                                                int sourceWidth, int sourceHeight, long sourceDurationMs,
                                                List<StoredShotAsset> storedShots, String analysisModel) {
        List<ShotRow> initialRows = buildInitialShotRows(job.id(), storedShots);
        List<Integer> shotIndexes = storedShots.stream().map(item -> item.shot().shotIndex()).toList();
        // 先落库分镜基础素材，再发起分析任务，确保中断恢复时无需重新上传。
        return repository.replaceShots(job.id(), initialRows)
                .then(checkNotCanceled(job.id()))
                .then(Mono.defer(() -> {
                    Mono<Boolean> reuseLegacy = StringUtils.hasText(job.analysisTaskId())
                            ? findExistingTask(job.userId(), job.analysisTaskId())
                                    .flatMap(existing -> resolveExistingTask(job.id(), job.userId(), existing, "analysis")
                                            .flatMap(doneTask -> applyAnalysisResult(job, shotIndexes, doneTask))
                                            .thenReturn(true))
                                    .defaultIfEmpty(false)
                            : Mono.just(false);
                    return reuseLegacy.flatMap(reused -> {
                        if (reused) {
                            return Mono.empty();
                        }
                        return resolveCharacterAndProductRefs(job.userId(), job.inputs())
                                .flatMap(replaceRefs -> runBatchedAnalysis(
                                        job, tool, sourceWidth, sourceHeight, sourceDurationMs,
                                        storedShots, replaceRefs, analysisModel, shotIndexes));
                    });
                }));
    }

    private Mono<Void> runBatchedAnalysis(JobRow job, Tool tool,
                                          int sourceWidth, int sourceHeight, long sourceDurationMs,
                                          List<StoredShotAsset> storedShots,
                                          List<AiTaskMediaReference> replaceRefs,
                                          String analysisModel,
                                          List<Integer> allShotIndexes) {
        int perBatchShots = Math.max(1, MAX_VISION_IMAGES - replaceRefs.size());
        List<List<StoredShotAsset>> batches = new ArrayList<>();
        for (int i = 0; i < storedShots.size(); i += perBatchShots) {
            batches.add(storedShots.subList(i, Math.min(storedShots.size(), i + perBatchShots)));
        }
        return Flux.fromIterable(batches)
                .concatMap(batch -> {
                    List<AiTaskMediaReference> refs = new ArrayList<>();
                    for (StoredShotAsset item : batch) {
                        PersistenceDtos.UploadedMediaResponse visual = item.contactSheetMedia();
                        refs.add(new AiTaskMediaReference(
                                "shot-" + item.shot().shotIndex(),
                                "镜头s" + item.shot().shotIndex() + " 2×2关键帧网格图",
                                visual.mimeType(),
                                visual.storageKey(),
                                visual.url()));
                    }
                    refs.addAll(replaceRefs);
                    String prompt = buildAnalysisPrompt(job, tool, sourceWidth, sourceHeight, sourceDurationMs, batch, replaceRefs);
                    CreateAiTaskRequest req = new CreateAiTaskRequest(
                            AiTaskTypes.TEXT, prompt, analysisModel, Map.of("responseFormat", "json_object"),
                            refs, List.of(), AiTaskSources.VIRAL_CLONE);
                    return aiTaskService.createTaskForUser(job.userId(), req,
                                    task -> repository.appendAnalysisTaskId(job.id(), task.id()).then())
                            .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                            .map(doneTask -> extractTextResult(doneTask.resultData()))
                            .flatMap(rawText -> parseOrRepairAnalysis(
                                    job, rawText, batch.stream().map(b -> b.shot().shotIndex()).toList(), analysisModel));
                })
                .collectList()
                .flatMap(parsedList -> {
                    ParsedAnalysis merged = mergeParsedAnalyses(parsedList, allShotIndexes);
                    return persistParsedAnalysis(job, allShotIndexes, merged);
                });
    }

    private Mono<Void> applyAnalysisResult(JobRow job, List<Integer> shotIndexes, AiGenerationTaskResponse doneTask) {
        String rawText = extractTextResult(doneTask.resultData());
        String analysisModel = firstNonEmpty(job.inputs().videoModel(), "");
        return repository.tool(job.toolKey())
                .map(t -> firstNonEmpty(t.settings().analysisModel(), analysisModel))
                .defaultIfEmpty(analysisModel)
                .flatMap(model -> parseOrRepairAnalysis(job, rawText, shotIndexes, model))
                .flatMap(parsed -> persistParsedAnalysis(job, shotIndexes, parsed));
    }

    private Mono<ParsedAnalysis> parseOrRepairAnalysis(JobRow job, String rawText,
                                                       List<Integer> expectedShotIndexes,
                                                       String analysisModel) {
        ParsedAnalysis parsed = parseAnalysisJsonStrict(rawText, expectedShotIndexes);
        if (parsed != null) {
            return Mono.just(parsed);
        }
        if (job.analysisAttempt() >= 1) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "视频结构解析异常，本次分析未触发后续生图与视频扣费，请重试或更换分析模型"));
        }
        log.warn("爆款复刻分析JSON解析失败，发起纯文本修复重试: jobId={}, shots={}", job.id(), expectedShotIndexes);
        String repairPrompt = "请将以下内容修复并严格输出为合法 JSON 对象（不要附加 markdown 代码块或额外解释），"
                + "必须包含 overallStyle、pacing、narrativeSummary、characterGuidance、anchorShot 以及 shots 数组（覆盖 "
                + expectedShotIndexes.stream().map(i -> "s" + i).toList() + "），且每项包含非空的 imagePrompt 和 videoPrompt：\n\n"
                + rawText;
        // 系统容错修复重试：纯文本不重传网格图，标记 skipBilling 避免用户为模型格式错误二次扣费。
        Map<String, Object> repairParams = new LinkedHashMap<>();
        repairParams.put("responseFormat", "json_object");
        repairParams.put("systemRetryFree", true);
        CreateAiTaskRequest repairReq = new CreateAiTaskRequest(
                AiTaskTypes.TEXT, repairPrompt, analysisModel, repairParams,
                List.of(), List.of(), AiTaskSources.VIRAL_CLONE);
        return aiTaskService.createTaskForUser(job.userId(), repairReq,
                        task -> repository.incrementAnalysisAttemptAndRecordTask(job.id(), task.id()).then())
                .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                .flatMap(repairedTask -> {
                    ParsedAnalysis repaired = parseAnalysisJsonStrict(extractTextResult(repairedTask.resultData()), expectedShotIndexes);
                    if (repaired == null) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "视频结构解析异常，本次分析未触发后续生图与视频扣费，请重试或更换分析模型"));
                    }
                    return Mono.just(repaired);
                });
    }

    /**
     * 蓝图变体快速提示词适配：跳过原片 2×2 网格图拆解，仅将蓝图脚本模板结合新替换素材/文案改写。
     */
    private Mono<Void> adaptBlueprintPrompts(JobRow job, Tool tool, List<ShotRow> shots) {
        CloneInput input = job.inputs();
        boolean hasOverride = (input.characterKeys() != null && !input.characterKeys().isEmpty())
                || (input.productKeys() != null && !input.productKeys().isEmpty())
                || input.personaSnapshot() != null
                || input.productDetails() != null
                || StringUtils.hasText(input.notes());
        if (!hasOverride) {
            return repository.updateJobState(job.id(), "generatingFrames", 35, "", false)
                    .then(executePipeline(job.id()));
        }
        String analysisModel = firstNonEmpty(tool.settings().analysisModel(), "");
        List<Integer> shotIndexes = shots.stream().map(ShotRow::shotIndex).toList();
        return repository.updateJobState(job.id(), "analyzing", 18, "", false)
                .then(resolveCharacterAndProductRefs(job.userId(), input))
                .flatMap(replaceRefs -> {
                    StringBuilder sb = new StringBuilder();
                    sb.append("你是爆款短视频变体改编师。原蓝图已完成分镜拆解，请在不改变镜头结构、机位与动作节奏的前提下，仅根据新的替换人物/商品与卖点要求改写各镜头的 imagePrompt、videoPrompt 与 visualOverlayText。\n");
                    if (input.personaSnapshot() != null) {
                        PersonaProfile p = input.personaSnapshot();
                        sb.append("新角色档案：").append(safeText(p.name())).append("，")
                                .append(safeText(p.appearance())).append("，").append(safeText(p.speakingStyle())).append('\n');
                    }
                    if (input.productDetails() != null) {
                        sb.append("新商品资料：").append(JSON.toJSONString(input.productDetails())).append('\n');
                    }
                    if (StringUtils.hasText(input.notes())) {
                        sb.append("变体改写要求：").append(input.notes()).append('\n');
                    }
                    sb.append("原蓝图分镜模板：\n");
                    for (ShotRow s : shots) {
                        sb.append("- s").append(s.shotIndex()).append("：")
                                .append(JSON.toJSONString(s.scriptData())).append('\n');
                    }
                    sb.append("请严格约束：imagePrompt 和 videoPrompt 中严禁出现 @图片N、@视频N、@音频N、图N 等编号标签（请用自然语言描述具体外貌、材质与场景细节），也严禁写入字幕、花字、角标或「后期可叠…」等剪辑备注（花字请仅填入 visualOverlayText）。\n");
                    sb.append("请仅输出合法 JSON：{ \"overallStyle\": \"\", \"pacing\": \"\", \"narrativeSummary\": \"\", \"characterGuidance\": \"\", \"anchorShot\": \"s")
                            .append(job.anchorShotIndex())
                            .append("\", \"shots\": [{\"shot\":\"s1\",\"title\":\"\",\"cameraMotion\":\"\",\"actionDescription\":\"\",\"dialogue\":\"\",\"visualOverlayText\":\"\",\"imagePrompt\":\"\",\"videoPrompt\":\"\"}] }");
                    CreateAiTaskRequest req = new CreateAiTaskRequest(
                            AiTaskTypes.TEXT, sb.toString(), analysisModel,
                            Map.of("responseFormat", "json_object"),
                            replaceRefs, List.of(), AiTaskSources.VIRAL_CLONE);
                    return aiTaskService.createTaskForUser(job.userId(), req,
                                    task -> repository.appendAnalysisTaskId(job.id(), task.id()).then())
                            .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                            .flatMap(done -> parseOrRepairAnalysis(job, extractTextResult(done.resultData()), shotIndexes, analysisModel))
                            .flatMap(parsed -> persistParsedAnalysis(job, shotIndexes, parsed));
                });
    }

    private Mono<Void> persistParsedAnalysis(JobRow job, List<Integer> shotIndexes, ParsedAnalysis parsed) {
        int anchorShotIndex = shotIndexes.contains(parsed.anchorShotIndex())
                ? parsed.anchorShotIndex()
                : shotIndexes.getFirst();
        AnalysisSummary summary = new AnalysisSummary(
                parsed.summary().overallStyle(),
                parsed.summary().pacing(),
                parsed.summary().narrativeSummary(),
                parsed.summary().characterGuidance(),
                shotIndexes.size(),
                anchorShotIndex);
        String nextStatus = job.pauseAtCheckpoints() ? "waitingScript" : "generatingFrames";
        int progress = job.pauseAtCheckpoints() ? 30 : 35;
        return repository.listShots(job.id()).collectMap(ShotRow::shotIndex)
                .flatMap(existingMap -> Flux.fromIterable(shotIndexes)
                        .concatMap(shotIndex -> {
                            ShotScriptData script = parsed.scripts().get(shotIndex);
                            Mono<Long> saveScript = repository.updateShotScript(job.id(), shotIndex, script);
                            ShotRow existing = existingMap.get(shotIndex);
                            boolean emptyOverlay = existing == null || existing.overlayData() == null
                                    || !StringUtils.hasText(existing.overlayData().getString("captionText"));
                            if (emptyOverlay && script != null && StringUtils.hasText(script.visualOverlayText())) {
                                JSONObject overlay = existing == null || existing.overlayData() == null
                                        ? new JSONObject()
                                        : new JSONObject(existing.overlayData());
                                overlay.put("captionText", script.visualOverlayText().trim());
                                overlay.putIfAbsent("highlightWords", List.of());
                                overlay.putIfAbsent("badgeText", "");
                                return saveScript.then(repository.updateShotOverlay(job.id(), shotIndex, overlay));
                            }
                            return saveScript;
                        })
                        .then())
                .then(repository.updateAnchorShotIndex(job.id(), anchorShotIndex))
                .then(repository.updateJobAnalysis(job.id(), summary, nextStatus, progress, job.pauseAtCheckpoints()))
                .then(job.pauseAtCheckpoints() ? Mono.empty() : executePipeline(job.id()));
    }

    private Mono<Void> runFramesStage(JobRow job, Tool tool, List<ShotRow> shots) {
        if (shots.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "缺少分镜拆解结果"));
        }
        CloneInput input = job.inputs();
        String imageModel = firstNonEmpty(input.imageModel(), tool.settings().defaultImageModel());
        Template template = findTemplate(tool, input.templateKey());

        ShotRow anchorShot = shots.stream()
                .filter(s -> s.shotIndex() == job.anchorShotIndex())
                .findFirst()
                .orElse(shots.getFirst());

        return Mono.zip(
                        aiTaskService.resolveImageCloneModelProfile(imageModel),
                        resolveCharacterAndProductRefs(job.userId(), input),
                        resolveAspectRatio(job.userId(), input.sourceVideoKey(), input.aspectRatio()))
                .flatMap(tuple -> {
                    AiTaskService.ImageCloneModelProfile imageProfile = tuple.getT1();
                    List<AiTaskMediaReference> extraRefs = tuple.getT2();
                    String aspectRatio = tuple.getT3();

                    // 先串行生成主视觉锚点镜首帧；锚点失败立刻中止，绝不消耗其余镜头积分。
                    Mono<String> anchorKeyMono = StringUtils.hasText(anchorShot.frameStorageKey())
                            ? Mono.just(anchorShot.frameStorageKey())
                            : generateSingleShotFrame(job, tool, template, anchorShot, null, extraRefs, imageProfile, aspectRatio)
                                    .onErrorResume(err -> handleShotError(job.id(), anchorShot.shotIndex(), err)
                                            .then(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                                    "主视觉锚点（镜头 #" + anchorShot.shotIndex() + "）首帧生成失败："
                                                            + safeErrorMsg(err)))))
                                    .then(updateFrameStageProgress(job.id(), shots.size()))
                                    .then(repository.listShots(job.id())
                                            .filter(s -> s.shotIndex() == anchorShot.shotIndex())
                                            .next()
                                            .map(ShotRow::frameStorageKey));

                    return anchorKeyMono.flatMap(anchorFrameKey -> {
                        List<ShotRow> otherShots = shots.stream()
                                .filter(s -> s.shotIndex() != anchorShot.shotIndex()
                                        && !StringUtils.hasText(s.frameStorageKey()))
                                .toList();
                        if (otherShots.isEmpty()) {
                            return Mono.empty();
                        }
                        Mono<AiTaskMediaReference> anchorRefMono = StringUtils.hasText(anchorFrameKey)
                                ? ensurePersistedFrameMedia(job.userId(), job.id(), anchorShot.shotIndex(), anchorFrameKey)
                                        .map(media -> new AiTaskMediaReference(
                                                media.storageKey(), "锚点镜定妆参考",
                                                firstNonEmpty(media.mimeType(), "image/png"),
                                                media.storageKey(), media.url()))
                                : Mono.empty();
                        return anchorRefMono.flatMap(anchorRef -> {
                            List<Throwable> errors = java.util.Collections.synchronizedList(new ArrayList<>());
                            return Flux.fromIterable(otherShots)
                                    .flatMapDelayError(shot -> generateSingleShotFrame(
                                                    job, tool, template, shot, anchorRef, extraRefs, imageProfile, aspectRatio)
                                            .then(updateFrameStageProgress(job.id(), shots.size()))
                                            .onErrorResume(err -> {
                                                if (err instanceof JobCanceledException) {
                                                    return Mono.error(err);
                                                }
                                                errors.add(err);
                                                return handleShotError(job.id(), shot.shotIndex(), err);
                                            }), WORKFLOW_CONCURRENCY, 1)
                                    .then(Mono.defer(() -> {
                                        if (!errors.isEmpty()) {
                                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                                    "部分镜头首帧生成失败（共 " + errors.size() + " 镜），已保留成功镜头，请点击「仅重试失败镜头」继续："
                                                            + safeErrorMsg(errors.getFirst())));
                                        }
                                        return Mono.empty();
                                    }));
                        });
                    });
                })
                .then(checkNotCanceled(job.id()))
                .then(Mono.defer(() -> {
                    String next = job.pauseAtCheckpoints() ? "waitingFrames" : "generatingVideos";
                    int progress = job.pauseAtCheckpoints() ? 60 : 65;
                    return repository.updateJobState(job.id(), next, progress, "", job.pauseAtCheckpoints())
                            .then(job.pauseAtCheckpoints() ? Mono.empty() : executePipeline(job.id()));
                }));
    }

    private Mono<Void> generateSingleShotFrame(JobRow job, Tool tool, Template template, ShotRow shot,
                                               AiTaskMediaReference anchorRef,
                                               List<AiTaskMediaReference> extraRefs,
                                               AiTaskService.ImageCloneModelProfile imageProfile,
                                               String aspectRatio) {
        return checkNotCanceled(job.id())
                .then(Mono.defer(() -> {
                    Mono<Boolean> reuseExisting = findExistingTask(job.userId(), shot.frameTaskId())
                            .flatMap(existing -> resolveExistingTask(
                                            job.id(), job.userId(), existing, "frame-" + shot.shotIndex())
                                    .flatMap(done -> persistShotFrameResult(job, shot, done))
                                    .thenReturn(true))
                            .defaultIfEmpty(false);
                    return reuseExisting.flatMap(reused -> reused ? Mono.empty()
                            : createShotFrameTask(job, tool, template, shot, anchorRef, extraRefs, imageProfile, aspectRatio));
                }));
    }

    private Mono<Void> createShotFrameTask(JobRow job, Tool tool, Template template, ShotRow shot,
                                           AiTaskMediaReference anchorRef,
                                           List<AiTaskMediaReference> extraRefs,
                                           AiTaskService.ImageCloneModelProfile imageProfile,
                                           String aspectRatio) {
        return toImageReference(job.userId(), shot.sourceFrameKey(), "原镜头首帧")
                .flatMap(sourceFrameRef -> {
                    // 参考图优先级：[图1: 当前原镜头首帧, 图2: 锚点镜替换首帧, 替换人物图..., 替换商品图...]，按上限裁剪。
                    List<AiTaskMediaReference> candidates = new ArrayList<>();
                    candidates.add(sourceFrameRef);
                    if (anchorRef != null) {
                        candidates.add(anchorRef);
                    }
                    candidates.addAll(extraRefs);
                    int maxRefs = Math.max(1, imageProfile.maxReferenceImages());
                    List<AiTaskMediaReference> refs = candidates.size() > maxRefs
                            ? new ArrayList<>(candidates.subList(0, maxRefs))
                            : candidates;

                    StringBuilder prompt = new StringBuilder();
                    if (StringUtils.hasText(tool.settings().instruction())) {
                        prompt.append(tool.settings().instruction()).append('\n');
                    }
                    if (template != null && StringUtils.hasText(template.instruction())) {
                        prompt.append(template.instruction()).append('\n');
                    }
                    prompt.append("图1为原参考视频第 ").append(shot.shotIndex()).append(" 镜头首帧画面。");
                    for (int i = 1; i < refs.size(); i++) {
                        String label = firstNonEmpty(refs.get(i).name(), "参考图" + (i + 1));
                        prompt.append("图").append(i + 1).append("为").append(label).append("。");
                    }
                    if (anchorRef != null && refs.size() >= 2) {
                        prompt.append("请严格保持人物外貌、服装配饰及整体色调与图2（锚点镜定妆参考）一致，同时构图、机位与动作严格遵循图1。");
                    } else if (!job.inputs().characterKeys().isEmpty()) {
                        prompt.append("请将画面人物外貌替换为人物参考图中的角色，保持原镜头构图、光影和动作姿态。");
                    }
                    if (!job.inputs().productKeys().isEmpty()) {
                        prompt.append("请准确保留商品参考图中的商品外观与标签细节。");
                    }
                    if (job.inputs().personaSnapshot() != null) {
                        PersonaProfile p = job.inputs().personaSnapshot();
                        prompt.append("角色设定：").append(safeText(p.name())).append("，")
                                .append(safeText(p.appearance())).append("。");
                    }
                    String templateFramePrompt = job.templateId() != null && job.internalPromptSnapshot() != null
                            ? firstNonEmpty(
                                    job.internalPromptSnapshot().getString("framePrompt"),
                                    job.internalPromptSnapshot().getString("prompt"))
                            : "";
                    if (StringUtils.hasText(templateFramePrompt)) {
                        prompt.append("\n镜头首帧描述：").append(templateFramePrompt);
                    } else if (shot.scriptData() != null && StringUtils.hasText(shot.scriptData().imagePrompt())) {
                        String sanitizedImagePrompt = stripMediaMentions(shot.scriptData().imagePrompt());
                        if (StringUtils.hasText(sanitizedImagePrompt)) {
                            prompt.append("\n镜头首帧描述：").append(sanitizedImagePrompt);
                        }
                    }
                    String rewrittenNotes = rewriteNotesForFrameRefs(job.inputs().notes(), extraRefs, refs);
                    if (StringUtils.hasText(rewrittenNotes)) {
                        prompt.append("\n用户要求：").append(rewrittenNotes);
                    }

                    String imgQuality = firstNonEmpty(job.inputs().imageQuality(), "medium");
                    String imgResolution = firstNonEmpty(job.inputs().imageResolution(), "2K");
                    CreateAiTaskRequest req = new CreateAiTaskRequest(
                            AiTaskTypes.IMAGE, prompt.toString(), imageProfile.model(),
                            Map.of("size", aspectRatio, "count", 1, "quality", imgQuality, "resolution", imgResolution),
                            refs, List.of(), AiTaskSources.VIRAL_CLONE);
                    return aiTaskService.createTaskForUser(job.userId(), req,
                                    task -> repository.updateShotFrameTask(job.id(), shot.shotIndex(), task.id(), "frameRunning")
                                            .flatMap(rows -> rows > 0 ? Mono.empty()
                                                    : aiTaskService.cancelTaskForUser(job.userId(), task.id(), false)
                                                            .onErrorResume(ignored -> Mono.empty())
                                                            .then(Mono.error(new JobCanceledException("爆款复刻任务已取消")))))
                            .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                            .flatMap(done -> persistShotFrameResult(job, shot, done));
                });
    }

    private Mono<Void> persistShotFrameResult(JobRow job, ShotRow shot, AiGenerationTaskResponse done) {
        String frameKey = extractStorageKey(done.resultData());
        if (!StringUtils.hasText(frameKey)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "镜头 " + shot.shotIndex() + " 首帧生图未返回有效图片"));
        }
        // 首帧刚生成完立刻校验并补转存对象存储，避免上游临时外链在后续生视频阶段失效。
        return ensurePersistedFrameMedia(job.userId(), job.id(), shot.shotIndex(), frameKey)
                .flatMap(media -> repository.updateShotFrameResult(
                        job.id(), shot.shotIndex(), media.storageKey(), "frameReady", ""))
                .then();
    }

    private static boolean isDirectClone(CloneInput input) {
        return input != null && "direct".equals(input.cloneMode());
    }

    /**
     * 直出复刻模式：跳过视频拆解与首帧图生图，直接将原参考视频 + 替换参考图 + 提示词发给全能参考视频模型。
     * 生成完成后，native/mute 策略直接标记任务成功；keepSource 策略进入 composing 待浏览器贴回原音轨。
     */
    private Mono<Void> runDirectVideoStage(JobRow job, Tool tool, List<ShotRow> existingShots) {
        CloneInput input = job.inputs();
        String videoModel = firstNonEmpty(input.videoModel(), tool.settings().defaultVideoModel());
        Template template = findTemplate(tool, input.templateKey());

        return aiTaskService.resolveVideoCloneModelProfile(videoModel, input.resolution())
                .flatMap(profile -> {
                    if (!profile.supportsReferenceToVideo()) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                "当前所选视频模型不支持全能参考，无法使用「直出复刻」"));
                    }
                    return persistenceService.getMediaInfoForUser(
                                    job.userId(), input.sourceVideoKey(), MediaAccessService.Purpose.PREVIEW)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "原参考视频不存在")))
                            .flatMap(sourceMedia -> {
                                long durationMs = sourceMedia.durationMs() == null ? 5000L : sourceMedia.durationMs();
                                if (durationMs > (profile.referenceMaxSeconds() + 1L) * 1000L) {
                                    return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                            "原视频时长超出当前视频模型单次上限（" + profile.referenceMaxSeconds()
                                                    + " 秒），请裁剪视频或切换至「首帧精控」"));
                                }
                                int seconds = Math.max(profile.referenceMinSeconds(),
                                        Math.min(profile.referenceMaxSeconds(),
                                                (int) Math.round(durationMs / 1000.0)));
                                Mono<ShotRow> shotMono = existingShots.isEmpty()
                                        ? Mono.defer(() -> {
                                            // 官方模板任务严禁将内部隐藏提示词写入分镜 scriptData。
                                            String initialVideoPrompt = job.templateId() != null
                                                    ? ""
                                                    : (input.notes() == null ? "" : input.notes());
                                            ShotScriptData script = new ShotScriptData(
                                                    "直出复刻", "", "", "", "", initialVideoPrompt);
                                            ShotRow row = new ShotRow(
                                                    job.id(), 1, 0, (int) durationMs, seconds,
                                                    null, input.sourceVideoKey(), script,
                                                    null, null, 0, null, null, null, 0, "pending", "");
                                            return repository.replaceShots(job.id(), List.of(row))
                                                    .thenReturn(row);
                                        })
                                        : Mono.just(existingShots.getFirst());

                                return shotMono.flatMap(shot -> repository.updateJobState(
                                                job.id(), "generatingVideos", 25, "", false)
                                        .then(checkNotCanceled(job.id()))
                                        .then(Mono.defer(() -> {
                                            if (StringUtils.hasText(shot.videoStorageKey())) {
                                                return finalizeDirectVideoJob(job, shot.videoStorageKey());
                                            }
                                            Mono<Boolean> reuseExisting = findExistingTask(job.userId(), shot.videoTaskId())
                                                    .flatMap(existing -> resolveExistingTask(
                                                                    job.id(), job.userId(), existing, "video-1")
                                                            .flatMap(done -> persistShotVideoResult(
                                                                    job, shot, VideoGenerationMode.REFERENCE_TO_VIDEO, done)
                                                                    .then(finalizeDirectVideoJob(
                                                                            job, extractStorageKey(done.resultData()))))
                                                            .thenReturn(true))
                                                    .defaultIfEmpty(false);
                                            return reuseExisting.flatMap(reused -> reused ? Mono.empty()
                                                    : createDirectVideoTask(job, tool, template, shot, profile, seconds));
                                        })));
                            });
                });
    }

    private Mono<Void> createDirectVideoTask(JobRow job, Tool tool, Template template, ShotRow shot,
                                             AiTaskService.VideoCloneModelProfile profile, int seconds) {
        CloneInput input = job.inputs();
        return Mono.zip(
                        resolveCharacterAndProductRefs(job.userId(), input),
                        resolveAspectRatio(job.userId(), input.sourceVideoKey(), input.aspectRatio()),
                        toVideoReference(job.userId(), input.sourceVideoKey(), "原参考视频"))
                .flatMap(tuple -> {
                    List<AiTaskMediaReference> extraRefs = tuple.getT1();
                    String sourceRatio = tuple.getT2();
                    AiTaskMediaReference videoRef = tuple.getT3();

                    List<AiTaskMediaReference> imageRefs = new ArrayList<>();
                    int room = Math.max(0, profile.referenceMaxImages());
                    for (int i = 0; i < Math.min(room, extraRefs.size()); i++) {
                        AiTaskMediaReference extra = extraRefs.get(i);
                        imageRefs.add(new AiTaskMediaReference(
                                extra.id(), extra.name(), extra.mimeType(),
                                extra.storageKey(), extra.url(), "reference_image"));
                    }

                    StringBuilder prompt = new StringBuilder();
                    if (StringUtils.hasText(tool.settings().instruction())) {
                        prompt.append(tool.settings().instruction()).append('\n');
                    }
                    if (template != null && StringUtils.hasText(template.instruction())) {
                        prompt.append(template.instruction()).append('\n');
                    }
                    if (input.personaSnapshot() != null && StringUtils.hasText(input.personaSnapshot().name())) {
                        prompt.append("替换人物设定：").append(input.personaSnapshot().name());
                        if (StringUtils.hasText(input.personaSnapshot().appearance())) {
                            prompt.append("，").append(input.personaSnapshot().appearance());
                        }
                        prompt.append('\n');
                    }
                    if (input.productDetails() != null && StringUtils.hasText(input.productDetails().name())) {
                        prompt.append("替换商品设定：").append(input.productDetails().name());
                        if (StringUtils.hasText(input.productDetails().highlights())) {
                            prompt.append("，").append(input.productDetails().highlights());
                        }
                        prompt.append('\n');
                    }
                    String templatePrompt = job.templateId() != null && job.internalPromptSnapshot() != null
                            ? job.internalPromptSnapshot().getString("prompt")
                            : "";
                    if (StringUtils.hasText(templatePrompt)) {
                        prompt.append(templatePrompt).append('\n');
                    } else if (shot.scriptData() != null && StringUtils.hasText(shot.scriptData().videoPrompt())) {
                        prompt.append(shot.scriptData().videoPrompt()).append('\n');
                    } else if (StringUtils.hasText(input.notes())) {
                        prompt.append(input.notes()).append('\n');
                    }
                    prompt.append("请严格保持原参考视频的镜头运动、动作节奏、场景构图与光线连贯性，仅按参考图与要求完成对应替换。");

                    String ratio = pickAllowedAspectRatio(sourceRatio, profile.referenceAspectRatios());
                    Map<String, Object> params = new LinkedHashMap<>();
                    params.put("size", ratio);
                    params.put("resolution", profile.resolvedResolution());
                    params.put("seconds", String.valueOf(seconds));
                    params.put("quality", qualityFromResolution(profile.resolvedResolution()));
                    if (VideoAudioSupport.SWITCHABLE.equals(profile.referenceAudioOutput())) {
                        params.put(VideoAudioSupport.PARAMETER, "native".equals(job.audioStrategy()));
                    }

                    CreateAiTaskRequest req = new CreateAiTaskRequest(
                            AiTaskTypes.VIDEO, prompt.toString(), profile.model(), params,
                            imageRefs, List.of(videoRef), AiTaskSources.VIRAL_CLONE,
                            null, null, VideoGenerationMode.REFERENCE_TO_VIDEO, List.of());
                    return aiTaskService.createTaskForUser(job.userId(), req,
                                    task -> repository.updateShotVideoTask(
                                            job.id(), shot.shotIndex(), task.id(),
                                            VideoGenerationMode.REFERENCE_TO_VIDEO, "videoRunning").then())
                            .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                            .flatMap(done -> {
                                String videoKey = extractStorageKey(done.resultData());
                                return persistShotVideoResult(
                                                job, shot, VideoGenerationMode.REFERENCE_TO_VIDEO, done)
                                        .then(finalizeDirectVideoJob(job, videoKey));
                            });
                });
    }

    private Mono<Void> finalizeDirectVideoJob(JobRow job, String videoKey) {
        if (!StringUtils.hasText(videoKey)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "直出复刻未返回生成视频"));
        }
        if ("keepSource".equals(job.audioStrategy())) {
            // 保留原视频音轨时进入待合成态，由浏览器端贴回原音轨并回传成片与封面。
            return repository.updateJobState(job.id(), "composing", 90, "", true).then();
        }
        return persistenceService.getMediaInfoForUser(job.userId(), videoKey, MediaAccessService.Purpose.PREVIEW)
                .map(info -> new ResultData(
                        videoKey,
                        null,
                        info.width(),
                        info.height(),
                        info.durationMs() == null ? null : info.durationMs().longValue(),
                        null,
                        null,
                        VideoGenerationMode.REFERENCE_TO_VIDEO,
                        job.audioStrategy()))
                .defaultIfEmpty(new ResultData(
                        videoKey, null, null, null, null, null, null,
                        VideoGenerationMode.REFERENCE_TO_VIDEO, job.audioStrategy()))
                .flatMap(resultData -> repository.updateJobSuccess(job.id(), resultData)
                        .doOnNext(rows -> log.info("直出复刻完成: jobId={}, audioStrategy={}, videoKey={}",
                                job.id(), job.audioStrategy(), videoKey))
                        .then(refreshParentBatchIfNeeded(job.id())));
    }

    private Mono<Void> runVideosStage(JobRow job, Tool tool, List<ShotRow> shots) {
        CloneInput input = job.inputs();
        String videoModel = firstNonEmpty(input.videoModel(), tool.settings().defaultVideoModel());
        Template template = findTemplate(tool, input.templateKey());

        List<ShotRow> pendingShots = shots.stream()
                .filter(s -> !StringUtils.hasText(s.videoStorageKey()))
                .toList();

        return aiTaskService.resolveVideoCloneModelProfile(videoModel, input.resolution())
                .flatMap(profile -> resolveCharacterAndProductRefs(job.userId(), input)
                        .flatMap(extraRefs -> resolveAspectRatio(job.userId(), input.sourceVideoKey(), input.aspectRatio())
                                .flatMap(sourceRatio -> {
                                    List<Throwable> errors = java.util.Collections.synchronizedList(new ArrayList<>());
                                    return Flux.fromIterable(pendingShots)
                                            .flatMapDelayError(shot -> generateSingleShotVideo(job, tool, template, shot, extraRefs, profile, sourceRatio)
                                                    .then(updateVideoStageProgress(job.id(), shots.size()))
                                                    .onErrorResume(err -> {
                                                        if (err instanceof JobCanceledException) {
                                                            return Mono.error(err);
                                                        }
                                                        errors.add(err);
                                                        return handleShotError(job.id(), shot.shotIndex(), err);
                                                    }), WORKFLOW_CONCURRENCY, 1)
                                            .then(Mono.defer(() -> {
                                                if (!errors.isEmpty()) {
                                                    return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                                            "部分镜头视频生成失败（共 " + errors.size() + " 镜），已保留成功镜头，请点击「仅重试失败镜头」继续："
                                                                    + safeErrorMsg(errors.getFirst())));
                                                }
                                                return Mono.empty();
                                            }));
                                })))
                .then(checkNotCanceled(job.id()))
                .then(Mono.defer(() -> {
                    // 单镜头且无需贴回原音轨、未启用视觉包装时，直接补齐元数据并完成任务，免除浏览器合片。
                    if (shots.size() == 1 && !"keepSource".equals(job.audioStrategy()) && !hasVisualOverlay(job, shots)) {
                        return repository.listShots(job.id()).next()
                                .flatMap(singleShot -> finalizeSingleShotDirectSuccess(job, singleShot));
                    }
                    return repository.updateJobState(job.id(), "composing", 90, "", true).then();
                }));
    }

    private Mono<Void> finalizeSingleShotDirectSuccess(JobRow job, ShotRow shot) {
        if (!StringUtils.hasText(shot.videoStorageKey())) {
            return repository.updateJobState(job.id(), "composing", 90, "", true).then();
        }
        Mono<PersistenceDtos.UploadedMediaResponse> videoInfoMono = persistenceService
                .getMediaInfoForUser(job.userId(), shot.videoStorageKey(), MediaAccessService.Purpose.PREVIEW)
                .defaultIfEmpty(emptyMedia(shot.videoStorageKey()))
                .onErrorReturn(emptyMedia(shot.videoStorageKey()));
        Mono<PersistenceDtos.UploadedMediaResponse> frameInfoMono = StringUtils.hasText(shot.frameStorageKey())
                ? persistenceService.getMediaInfoForUser(job.userId(), shot.frameStorageKey(), MediaAccessService.Purpose.PREVIEW)
                        .defaultIfEmpty(emptyMedia(shot.frameStorageKey()))
                        .onErrorReturn(emptyMedia(shot.frameStorageKey()))
                : Mono.just(emptyMedia(null));
        return Mono.zip(videoInfoMono, frameInfoMono).flatMap(pair -> {
            PersistenceDtos.UploadedMediaResponse vInfo = pair.getT1();
            PersistenceDtos.UploadedMediaResponse fInfo = pair.getT2();
            Integer width = vInfo.width() != null ? vInfo.width()
                    : (fInfo.width() != null ? fInfo.width() : job.inputs().sourceWidth());
            Integer height = vInfo.height() != null ? vInfo.height()
                    : (fInfo.height() != null ? fInfo.height() : job.inputs().sourceHeight());
            Long durationMs = vInfo.durationMs() != null
                    ? vInfo.durationMs().longValue()
                    : shot.durationSeconds() * 1000L;
            String coverKey = StringUtils.hasText(shot.frameStorageKey()) ? shot.frameStorageKey() : null;
            String trackMode = firstNonEmpty(shot.videoMode(), VideoGenerationMode.IMAGE_TO_VIDEO);
            ResultData resultData = new ResultData(
                    shot.videoStorageKey(), null, width, height, durationMs,
                    coverKey, null, trackMode, job.audioStrategy());
            return repository.updateJobSuccess(job.id(), resultData)
                    .doOnNext(ignored -> log.info("单镜精控直通完成（免合片）: jobId={}, videoKey={}, coverKey={}",
                            job.id(), shot.videoStorageKey(), coverKey))
                    .then(refreshParentBatchIfNeeded(job.id()));
        });
    }

    private static PersistenceDtos.UploadedMediaResponse emptyMedia(String storageKey) {
        return new PersistenceDtos.UploadedMediaResponse(storageKey, null, 0L, null, null, null, null, null, null, null);
    }

    private static boolean hasVisualOverlay(JobRow job, List<ShotRow> shots) {
        JSONObject spec = job.compositionSpec();
        if (spec != null && !spec.isEmpty()) {
            String subtitleStyle = spec.getString("subtitleStyle");
            if (StringUtils.hasText(subtitleStyle) && !"none".equals(subtitleStyle)) {
                return true;
            }
            JSONObject hookBanner = spec.getJSONObject("hookBanner");
            if (hookBanner != null && Boolean.TRUE.equals(hookBanner.getBoolean("enabled"))
                    && StringUtils.hasText(hookBanner.getString("text"))) {
                return true;
            }
        }
        return shots.stream().anyMatch(s -> s.overlayData() != null && (
                StringUtils.hasText(s.overlayData().getString("captionText"))
                        || StringUtils.hasText(s.overlayData().getString("badgeText"))));
    }

    private Mono<Void> generateSingleShotVideo(JobRow job, Tool tool, Template template, ShotRow shot,
                                               List<AiTaskMediaReference> extraRefs,
                                               AiTaskService.VideoCloneModelProfile profile, String sourceRatio) {
        if (!StringUtils.hasText(shot.frameStorageKey())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "镜头 " + shot.shotIndex() + " 缺少首帧实景图"));
        }
        boolean useReferenceTrack = profile.supportsReferenceToVideo() && StringUtils.hasText(shot.sourceClipKey());
        String mode = useReferenceTrack ? VideoGenerationMode.REFERENCE_TO_VIDEO : VideoGenerationMode.IMAGE_TO_VIDEO;
        int minSec = useReferenceTrack ? profile.referenceMinSeconds() : profile.imageMinSeconds();
        int maxSec = useReferenceTrack ? profile.referenceMaxSeconds() : profile.imageMaxSeconds();
        int seconds = Math.max(minSec, Math.min(maxSec, shot.durationSeconds()));
        List<String> allowedRatios = useReferenceTrack ? profile.referenceAspectRatios() : profile.imageAspectRatios();
        String ratio = pickAllowedAspectRatio(sourceRatio, allowedRatios);
        String audioOutput = useReferenceTrack ? profile.referenceAudioOutput() : profile.imageAudioOutput();

        return checkNotCanceled(job.id())
                .then(Mono.defer(() -> {
                    Mono<Boolean> reuseExisting = findExistingTask(job.userId(), shot.videoTaskId())
                            .flatMap(existing -> resolveExistingTask(
                                            job.id(), job.userId(), existing, "video-" + shot.shotIndex())
                                    .flatMap(done -> persistShotVideoResult(
                                            job, shot, firstNonEmpty(shot.videoMode(), mode), done))
                                    .thenReturn(true))
                            .defaultIfEmpty(false);
                    return reuseExisting.flatMap(reused -> reused ? Mono.empty()
                            : createShotVideoTask(job, tool, template, shot, extraRefs, profile,
                                    useReferenceTrack, mode, seconds, ratio, audioOutput));
                }));
    }

    private Mono<Void> createShotVideoTask(JobRow job, Tool tool, Template template, ShotRow shot,
                                           List<AiTaskMediaReference> extraRefs,
                                           AiTaskService.VideoCloneModelProfile profile,
                                           boolean useReferenceTrack, String mode, int seconds,
                                           String ratio, String audioOutput) {
        return ensurePersistedFrameMedia(job.userId(), job.id(), shot.shotIndex(), shot.frameStorageKey())
                .map(media -> new AiTaskMediaReference(
                        media.storageKey(), "first_frame", firstNonEmpty(media.mimeType(), "image/png"),
                        media.storageKey(), media.url()))
                .flatMap(frameRef -> {
                    List<AiTaskMediaReference> imageRefs = new ArrayList<>();
                    imageRefs.add(new AiTaskMediaReference(
                            frameRef.id(), frameRef.name(), frameRef.mimeType(), frameRef.storageKey(), frameRef.url(),
                            VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode) ? "first_frame" : "reference_image"));
                    if (useReferenceTrack) {
                        int room = Math.max(0, profile.referenceMaxImages() - 1);
                        for (int i = 0; i < Math.min(room, extraRefs.size()); i++) {
                            AiTaskMediaReference extra = extraRefs.get(i);
                            imageRefs.add(new AiTaskMediaReference(
                                    extra.id(), extra.name(), extra.mimeType(), extra.storageKey(), extra.url(), "reference_image"));
                        }
                    }

                    Mono<List<AiTaskMediaReference>> videoRefsMono = useReferenceTrack
                            ? toVideoReference(job.userId(), shot.sourceClipKey(), "原镜头动作参考视频").map(List::of)
                            : Mono.just(List.of());

                    return videoRefsMono.flatMap(videoRefs -> {
                        StringBuilder prompt = new StringBuilder();
                        if (StringUtils.hasText(tool.settings().instruction())) {
                            prompt.append(tool.settings().instruction()).append('\n');
                        }
                        if (template != null && StringUtils.hasText(template.instruction())) {
                            prompt.append(template.instruction()).append('\n');
                        }
                        String templatePrompt = job.templateId() != null && job.internalPromptSnapshot() != null
                                ? job.internalPromptSnapshot().getString("prompt")
                                : "";
                        if (StringUtils.hasText(templatePrompt)) {
                            prompt.append(templatePrompt);
                        } else if (shot.scriptData() != null) {
                            String rawMotionPrompt = StringUtils.hasText(shot.scriptData().videoPrompt())
                                    ? shot.scriptData().videoPrompt()
                                    : shot.scriptData().actionDescription();
                            String sanitizedMotionPrompt = sanitizeShotVideoPrompt(rawMotionPrompt);
                            if (StringUtils.hasText(sanitizedMotionPrompt)) {
                                prompt.append(sanitizedMotionPrompt);
                            }
                            if ("native".equals(job.audioStrategy()) && StringUtils.hasText(shot.scriptData().dialogue())) {
                                prompt.append("\n人物口播台词：").append(shot.scriptData().dialogue());
                            }
                        }
                        if (StringUtils.hasText(job.inputs().notes()) && !containsMediaMentions(job.inputs().notes())) {
                            prompt.append("\n补充要求：").append(job.inputs().notes());
                        }

                        Map<String, Object> params = new LinkedHashMap<>();
                        params.put("size", ratio);
                        params.put("resolution", profile.resolvedResolution());
                        params.put("seconds", String.valueOf(seconds));
                        params.put("quality", qualityFromResolution(profile.resolvedResolution()));
                        if (VideoAudioSupport.SWITCHABLE.equals(audioOutput)) {
                            params.put(VideoAudioSupport.PARAMETER, "native".equals(job.audioStrategy()));
                        }

                        CreateAiTaskRequest req = new CreateAiTaskRequest(
                                AiTaskTypes.VIDEO, prompt.toString(), profile.model(), params,
                                imageRefs, videoRefs, AiTaskSources.VIRAL_CLONE,
                                null, null, mode, List.of());
                        return aiTaskService.createTaskForUser(job.userId(), req,
                                        task -> repository.updateShotVideoTask(
                                                job.id(), shot.shotIndex(), task.id(), mode, "videoRunning")
                                                .flatMap(rows -> rows > 0 ? Mono.empty()
                                                        : aiTaskService.cancelTaskForUser(job.userId(), task.id(), false)
                                                                .onErrorResume(ignored -> Mono.empty())
                                                                .then(Mono.error(new JobCanceledException("爆款复刻任务已取消")))))
                                .flatMap(task -> waitTaskCompletion(job.id(), job.userId(), task.id()))
                                .flatMap(done -> persistShotVideoResult(job, shot, mode, done));
                    });
                });
    }

    private Mono<Void> persistShotVideoResult(JobRow job, ShotRow shot, String mode, AiGenerationTaskResponse done) {
        String videoKey = extractStorageKey(done.resultData());
        if (!StringUtils.hasText(videoKey)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "镜头 " + shot.shotIndex() + " 未返回生成视频"));
        }
        return repository.updateShotVideoResult(
                job.id(), shot.shotIndex(), videoKey, mode, "success", "").then();
    }

    private static final class JobCanceledException extends RuntimeException {
        private JobCanceledException(String message) {
            super(message);
        }
    }

    private Mono<AiGenerationTaskResponse> findExistingTask(long userId, String taskId) {
        if (!StringUtils.hasText(taskId)) {
            return Mono.empty();
        }
        return aiTaskService.getTaskForUser(userId, taskId)
                .onErrorResume(BusinessException.class, ex -> {
                    if (ex.getCode() == ErrorCode.RESOURCE_NOT_FOUND) {
                        log.warn("爆款复刻关联的子任务不存在，将重新创建: taskId={}", taskId);
                        return Mono.empty();
                    }
                    return Mono.error(ex);
                });
    }

    private Mono<AiGenerationTaskResponse> resolveExistingTask(String jobId, long userId,
                                                               AiGenerationTaskResponse existing,
                                                               String stageLabel) {
        if ("success".equals(existing.status())) {
            log.info("爆款复刻复用已完成子任务: jobId={}, stage={}, taskId={}", jobId, stageLabel, existing.id());
            return Mono.just(existing);
        }
        if ("canceled".equals(existing.status())) {
            return Mono.error(new JobCanceledException("子任务已取消"));
        }
        if ("failed".equals(existing.status())) {
            String err = StringUtils.hasText(existing.errorMessage()) ? existing.errorMessage() : "子任务执行失败";
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, err));
        }
        log.info("爆款复刻恢复等待执行中的子任务: jobId={}, stage={}, taskId={}, status={}",
                jobId, stageLabel, existing.id(), existing.status());
        return waitTaskCompletion(jobId, userId, existing.id());
    }

    private Mono<AiGenerationTaskResponse> waitTaskCompletion(String jobId, long userId, String taskId) {
        return checkNotCanceled(jobId)
                .then(aiTaskService.getTaskForUser(userId, taskId))
                .flatMap(current -> {
                    if (TERMINAL_TASK_STATUSES.contains(current.status())) {
                        return Mono.just(current);
                    }
                    Flux<AiGenerationTaskResponse> events = aiTaskService.watchTask(taskId);
                    Flux<AiGenerationTaskResponse> polling = Flux.interval(Duration.ofSeconds(3))
                            .flatMap(ignored -> checkNotCanceled(jobId)
                                    .then(aiTaskService.getTaskForUser(userId, taskId))
                                    .onErrorResume(JobCanceledException.class, ex -> aiTaskService.cancelTaskForUser(userId, taskId, false)
                                            .onErrorResume(ignoredErr -> Mono.empty())
                                            .then(Mono.error(ex))));
                    return Flux.merge(events, polling)
                            .filter(task -> TERMINAL_TASK_STATUSES.contains(task.status()))
                            .next();
                })
                .flatMap(done -> {
                    if ("success".equals(done.status())) {
                        return Mono.just(done);
                    }
                    if ("canceled".equals(done.status())) {
                        return Mono.error(new JobCanceledException("子任务已取消"));
                    }
                    String err = StringUtils.hasText(done.errorMessage()) ? done.errorMessage() : "子任务执行失败";
                    return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, err));
                });
    }

    private Mono<Void> checkNotCanceled(String jobId) {
        return repository.findJob(jobId)
                .flatMap(job -> "canceled".equals(job.status())
                        ? Mono.error(new JobCanceledException("爆款复刻任务已取消"))
                        : Mono.empty());
    }

    private Mono<Void> refreshParentBatchIfNeeded(String jobId) {
        if (blueprintRepository == null) return Mono.empty();
        return repository.findJob(jobId)
                .filter(job -> job.batchId() != null)
                .flatMap(job -> blueprintRepository.refreshBatchStatus(job.batchId()))
                .onErrorResume(err -> Mono.empty())
                .then();
    }

    private Mono<Void> handlePipelineError(String jobId, Throwable error) {
        if (error instanceof JobCanceledException) {
            log.info("爆款复刻任务已中止（取消）: jobId={}", jobId);
            return repository.updateJobState(jobId, "canceled", 0, "", true)
                    .then(refreshParentBatchIfNeeded(jobId));
        }
        String msg = StringUtils.hasText(error.getMessage()) ? error.getMessage() : "爆款复刻执行失败";
        if (msg.length() > 500) {
            msg = msg.substring(0, 500);
        }
        log.error("爆款复刻工作流执行失败: jobId={}, reason={}", jobId, msg, error);
        return repository.updateJobState(jobId, "failed", 0, msg, true)
                .then(refreshParentBatchIfNeeded(jobId));
    }

    private Mono<Void> handleShotError(String jobId, int shotIndex, Throwable error) {
        String msg = safeErrorMsg(error);
        log.error("爆款复刻单镜执行失败: jobId={}, shotIndex={}, reason={}", jobId, shotIndex, msg);
        return repository.updateShotFailed(jobId, shotIndex, msg).then();
    }

    private static String safeErrorMsg(Throwable error) {
        if (error == null || !StringUtils.hasText(error.getMessage())) {
            return "执行失败";
        }
        String msg = error.getMessage().trim();
        return msg.length() > 300 ? msg.substring(0, 300) : msg;
    }

    private Mono<Void> updateFrameStageProgress(String jobId, int totalShots) {
        if (totalShots <= 0) return Mono.empty();
        return repository.listShots(jobId).collectList()
                .flatMap(shots -> {
                    long ready = shots.stream().filter(s -> StringUtils.hasText(s.frameStorageKey())).count();
                    int progress = 35 + (int) Math.round(ready * 25.0 / totalShots);
                    return repository.updateJobProgressMonotonic(jobId, "generatingFrames", Math.min(60, progress)).then();
                });
    }

    private Mono<Void> updateVideoStageProgress(String jobId, int totalShots) {
        if (totalShots <= 0) return Mono.empty();
        return repository.listShots(jobId).collectList()
                .flatMap(shots -> {
                    long ready = shots.stream().filter(s -> StringUtils.hasText(s.videoStorageKey())).count();
                    int progress = 65 + (int) Math.round(ready * 25.0 / totalShots);
                    return repository.updateJobProgressMonotonic(jobId, "generatingVideos", Math.min(89, progress)).then();
                });
    }

    private Mono<List<AiTaskMediaReference>> resolveCharacterAndProductRefs(long userId, CloneInput input) {
        List<Mono<AiTaskMediaReference>> list = new ArrayList<>();
        if (input.characterKeys() != null) {
            for (int i = 0; i < input.characterKeys().size(); i++) {
                list.add(toImageReference(userId, input.characterKeys().get(i), "替换人物参考图" + (i + 1)));
            }
        }
        if (input.productKeys() != null) {
            for (int i = 0; i < input.productKeys().size(); i++) {
                list.add(toImageReference(userId, input.productKeys().get(i), "替换商品参考图" + (i + 1)));
            }
        }
        return Flux.concat(list).collectList();
    }

    private Mono<AiTaskMediaReference> toImageReference(long userId, String storageKey, String role) {
        return persistenceService.getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.THIRD_PARTY)
                .map(media -> new AiTaskMediaReference(storageKey, role, firstNonEmpty(media.mimeType(), "image/png"), storageKey, media.url()));
    }

    /**
     * 确保镜头首帧实景图已转存到平台对象存储，防止将上游临时外链透传给下游视频模型。
     * <p>
     * 若媒体记录只有原始外链（objectStorage 为空），尝试立即重新下载并转存到默认对象存储后更新镜头首帧键；
     * 若补转存失败则直接报错并提示重抽首帧，避免继续向视频模型发起注定失败的请求。
     *
     * @param userId long 任务所属用户标识
     * @param jobId String 爆款复刻任务标识
     * @param shotIndex int 镜头序号
     * @param storageKey String 当前首帧媒体存储键
     * @return Mono<UploadedMediaResponse> 已落库对象存储的媒体信息（含第三方用途签名地址）
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> ensurePersistedFrameMedia(
            long userId, String jobId, int shotIndex, String storageKey) {
        return persistenceService.getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.THIRD_PARTY)
                .flatMap(media -> {
                    if (media.objectStorage() != null && StringUtils.hasText(media.objectStorage().key())) {
                        return Mono.just(media);
                    }
                    String remoteUrl = firstNonEmpty(media.sourceUrl(), media.url());
                    if (!isHttpUrl(remoteUrl)) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "镜头 " + shotIndex + " 的首帧实景图未转存到对象存储，请先重抽该镜头首帧图后再生成视频"));
                    }
                    String mimeType = firstNonEmpty(media.mimeType(), "image/png");
                    log.warn("爆款复刻首帧图未转存对象存储，尝试补转存: jobId={}, shotIndex={}, storageKey={}",
                            jobId, shotIndex, storageKey);
                    return aiHttpClient.downloadRemoteBinary(remoteUrl, mimeType, FRAME_REPERSIST_TIMEOUT)
                            .flatMap(binary -> {
                                String storedMime = firstNonEmpty(binary.mimeType(), mimeType);
                                String fileName = "shot-frame-repersist-" + shotIndex + imageExtensionFromMime(storedMime);
                                return persistenceService.storeGeneratedMediaForUser(
                                        userId, "image", fileName, storedMime, binary.data(),
                                        media.width(), media.height(), null, remoteUrl);
                            })
                            .flatMap(stored -> repository.updateShotFrameResult(
                                            jobId, shotIndex, stored.storageKey(), "frameReady", "")
                                    .then(persistenceService.getMediaInfoForUser(
                                            userId, stored.storageKey(), MediaAccessService.Purpose.THIRD_PARTY))
                                    .doOnSuccess(ignored -> log.info(
                                            "爆款复刻首帧图补转存对象存储成功: jobId={}, shotIndex={}, oldKey={}, newKey={}",
                                            jobId, shotIndex, storageKey, stored.storageKey())))
                            .onErrorResume(error -> {
                                log.error("爆款复刻首帧图补转存对象存储失败: jobId={}, shotIndex={}, storageKey={}",
                                        jobId, shotIndex, storageKey, error);
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                        "镜头 " + shotIndex + " 的首帧实景图未转存到对象存储，且重新下载失败，请先重抽该镜头首帧图后再生成视频"));
                            });
                });
    }

    private static boolean isHttpUrl(String url) {
        if (!StringUtils.hasText(url)) return false;
        String lower = url.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    private static String imageExtensionFromMime(String mimeType) {
        if (mimeType == null) return ".png";
        String lower = mimeType.toLowerCase(Locale.ROOT);
        if (lower.contains("jpeg") || lower.contains("jpg")) return ".jpg";
        if (lower.contains("webp")) return ".webp";
        return ".png";
    }

    private Mono<AiTaskMediaReference> toVideoReference(long userId, String storageKey, String role) {
        return persistenceService.getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.THIRD_PARTY)
                .map(media -> new AiTaskMediaReference(storageKey, role, firstNonEmpty(media.mimeType(), "video/mp4"), storageKey, media.url()));
    }

    private Mono<String> resolveAspectRatio(long userId, String sourceVideoKey, String requestedRatio) {
        if (StringUtils.hasText(requestedRatio) && !"auto".equals(requestedRatio)) {
            return Mono.just(requestedRatio);
        }
        return persistenceService.getMediaInfoForUser(userId, sourceVideoKey, MediaAccessService.Purpose.THIRD_PARTY)
                .map(media -> {
                    Integer w = media.width();
                    Integer h = media.height();
                    if (w == null || h == null || w <= 0 || h <= 0) {
                        return "9:16";
                    }
                    double r = (double) w / h;
                    if (r >= 1.6) return "16:9";
                    if (r >= 1.15) return "4:3";
                    if (r >= 0.85) return "1:1";
                    if (r >= 0.65) return "3:4";
                    return "9:16";
                })
                .onErrorReturn("9:16");
    }

    private static String pickAllowedAspectRatio(String ratio, List<String> allowed) {
        if (allowed == null || allowed.isEmpty() || allowed.contains(ratio)) {
            return ratio;
        }
        if (allowed.contains("auto")) {
            return "auto";
        }
        return allowed.getFirst();
    }

    private static String buildAnalysisPrompt(JobRow job, Tool tool, int sourceWidth, int sourceHeight,
                                              long sourceDurationMs, List<StoredShotAsset> shots,
                                              List<AiTaskMediaReference> replaceRefs) {
        CloneInput input = job.inputs();
        Template template = findTemplate(tool, input.templateKey());
        StringBuilder sb = new StringBuilder();
        sb.append("你是专业爆款短视频导演与分镜提示词编排师。请结合附带的各镜头 2×2 关键帧网格图（按时间顺序展示镜头起/中/尾动态变化）以及替换素材参考图，拆解原视频并生成复刻分镜方案。\n");
        sb.append("图片索引：\n");
        int imgIdx = 1;
        for (StoredShotAsset s : shots) {
            sb.append("- 图").append(imgIdx++).append("：镜头 s").append(s.shot().shotIndex())
                    .append(" 的 2×2 关键帧网格图（").append(s.shot().startMs()).append("ms ~ ").append(s.shot().endMs()).append("ms）\n");
        }
        for (AiTaskMediaReference ref : replaceRefs) {
            sb.append("- 图").append(imgIdx++).append("：").append(firstNonEmpty(ref.name(), "替换参考图")).append('\n');
        }
        sb.append("模式名称：").append(tool.settings().name()).append('\n');
        sb.append("模式要求：").append(tool.settings().instruction()).append('\n');
        if (template != null) {
            sb.append("效果模板「").append(template.name()).append("」：").append(template.instruction()).append('\n');
        }
        sb.append("原视频信息：分辨率 ").append(sourceWidth).append("x").append(sourceHeight)
                .append("，总时长 ").append(Math.round(sourceDurationMs / 1000.0)).append(" 秒。\n");
        if (input.personaSnapshot() != null) {
            PersonaProfile p = input.personaSnapshot();
            sb.append("替换角色档案：姓名=").append(safeText(p.name()))
                    .append("，外貌=").append(safeText(p.appearance()))
                    .append("，口播风格=").append(safeText(p.speakingStyle())).append('\n');
        } else if (!input.characterKeys().isEmpty()) {
            sb.append("用户已提供 ").append(input.characterKeys().size()).append(" 张替换人物参考图，请在 imagePrompt 和 videoPrompt 中准确体现替换人物外貌特征。\n");
        }
        if (input.productDetails() != null) {
            sb.append("替换商品资料：").append(JSON.toJSONString(input.productDetails())).append('\n');
        } else if (!input.productKeys().isEmpty()) {
            sb.append("用户已提供 ").append(input.productKeys().size()).append(" 张替换商品图，请在提示词中准确融入商品外观与标签细节。\n");
        }
        if (StringUtils.hasText(input.notes())) {
            sb.append("用户补充要求：").append(input.notes()).append('\n');
            if (!replaceRefs.isEmpty() && containsMediaMentions(input.notes())) {
                sb.append("（注：用户补充要求中的 @视频1 指原参考视频，@图片1..@图片N 按顺序对应上方替换参考图）\n");
            }
        }
        sb.append("若某镜头的 2×2 关键帧网格图呈现多个景别变化或画面切换，请在 videoPrompt 中按时间顺序编排多景别运镜与切换节奏，确保单次生成内完整覆盖起承转合。\n");
        sb.append("提示词纯净要求：严禁在 imagePrompt 和 videoPrompt 中出现 @图片N、@视频N、@音频N、图N 等编号标签，必须使用自然语言具体描述替换后的人物外貌、商品花纹材质与场景细节；严禁在 imagePrompt 和 videoPrompt 中写入字幕、花字、角标或“后期可叠『...』/ 后期下方留位叠...”等后期剪辑备注（原片文字或建议花字仅填入 visualOverlayText 字段）。\n");
        sb.append("本批分镜列表（必须严格使用 s1, s2... 作为 shot 字段）：\n");
        for (StoredShotAsset s : shots) {
            sb.append("- shot=s").append(s.shot().shotIndex())
                    .append("（").append(s.shot().startMs()).append("ms ~ ").append(s.shot().endMs()).append("ms，目标时长 ")
                    .append(s.shot().durationSeconds()).append("s）\n");
        }
        sb.append("""
                请严格仅输出合法 JSON 对象，不要附加 markdown 代码块或额外解释：
                {
                  "overallStyle": "全片视觉风格与光影概括",
                  "pacing": "镜头节奏与剪辑特点",
                  "narrativeSummary": "内容结构与核心卖点/剧情摘要",
                  "characterGuidance": "人物/商品替换与一致性要点",
                  "anchorShot": "s1（最适合作为跨镜穿搭/光影一致性锚点的镜头，优先正脸或核心商品清晰镜头）",
                  "shots": [
                    {
                      "shot": "s1",
                      "title": "镜头简短标题",
                      "cameraMotion": "景别与连续运镜方式（基于网格图前后帧变化判断）",
                      "actionDescription": "人物动作起止变化、神态及场景动态",
                      "dialogue": "该镜头口播台词或留空",
                      "visualOverlayText": "画面内视觉识别到的原有字幕或花字，无则留空",
                      "imagePrompt": "用于图生图生成替换后首帧实景图的详细中文提示词（必填，不可为空）",
                      "videoPrompt": "用于视频模型生成本镜头动态视频的详细中文提示词，含连续运镜与动作演变（必填，不可为空）"
                    }
                  ]
                }
                """);
        return sb.toString();
    }

    private record ParsedAnalysis(AnalysisSummary summary, Map<Integer, ShotScriptData> scripts, int anchorShotIndex) {}

    private static ParsedAnalysis parseAnalysisJsonStrict(String rawText, List<Integer> expectedShotIndexes) {
        if (!StringUtils.hasText(rawText) || expectedShotIndexes.isEmpty()) {
            return null;
        }
        String cleaned = stripCodeFence(rawText);
        JSONObject obj = null;
        try {
            obj = JSON.parseObject(cleaned);
        } catch (Exception ignored) {
            int start = cleaned.indexOf('{');
            int end = cleaned.lastIndexOf('}');
            if (start >= 0 && end > start) {
                try {
                    obj = JSON.parseObject(cleaned.substring(start, end + 1));
                } catch (Exception ignoredAgain) {
                    return null;
                }
            }
        }
        if (obj == null) {
            return null;
        }
        JSONArray arr = obj.getJSONArray("shots");
        if (arr == null || arr.isEmpty()) {
            return null;
        }
        Map<Integer, ShotScriptData> scriptMap = new LinkedHashMap<>();
        for (int i = 0; i < arr.size(); i++) {
            JSONObject item = arr.getJSONObject(i);
            if (item == null) continue;
            int index = parseShotIndex(item.getString("shot"), i < expectedShotIndexes.size() ? expectedShotIndexes.get(i) : i + 1);
            String imagePrompt = safeText(item.getString("imagePrompt"));
            String videoPrompt = safeText(item.getString("videoPrompt"));
            if (!StringUtils.hasText(imagePrompt) || !StringUtils.hasText(videoPrompt)) {
                continue;
            }
            scriptMap.put(index, new ShotScriptData(
                    firstNonEmpty(item.getString("title"), "镜头 " + index),
                    firstNonEmpty(item.getString("cameraMotion"), "中景稳定推镜"),
                    firstNonEmpty(item.getString("actionDescription"), "主体自然动作展示"),
                    safeText(item.getString("dialogue")),
                    imagePrompt,
                    videoPrompt,
                    safeText(item.getString("visualOverlayText"))));
        }
        // 严格校验：任一期望镜头缺失有效的 imagePrompt/videoPrompt 均视作解析失败，严禁静默降级假文案。
        for (Integer idx : expectedShotIndexes) {
            if (!scriptMap.containsKey(idx)) {
                return null;
            }
        }
        int anchorShotIndex = parseShotIndex(obj.getString("anchorShot"), expectedShotIndexes.getFirst());
        if (!expectedShotIndexes.contains(anchorShotIndex)) {
            anchorShotIndex = expectedShotIndexes.getFirst();
        }
        AnalysisSummary summary = new AnalysisSummary(
                firstNonEmpty(obj.getString("overallStyle"), "爆款短视频复刻风格"),
                firstNonEmpty(obj.getString("pacing"), "紧凑自然"),
                safeText(obj.getString("narrativeSummary")),
                safeText(obj.getString("characterGuidance")),
                expectedShotIndexes.size(),
                anchorShotIndex);
        return new ParsedAnalysis(summary, scriptMap, anchorShotIndex);
    }

    private static ParsedAnalysis mergeParsedAnalyses(List<ParsedAnalysis> batches, List<Integer> allShotIndexes) {
        Map<Integer, ShotScriptData> allScripts = new LinkedHashMap<>();
        for (ParsedAnalysis batch : batches) {
            allScripts.putAll(batch.scripts());
        }
        ParsedAnalysis first = batches.getFirst();
        int anchor = first.anchorShotIndex();
        if (!allShotIndexes.contains(anchor)) {
            anchor = allShotIndexes.getFirst();
        }
        AnalysisSummary summary = new AnalysisSummary(
                first.summary().overallStyle(),
                first.summary().pacing(),
                first.summary().narrativeSummary(),
                first.summary().characterGuidance(),
                allShotIndexes.size(),
                anchor);
        return new ParsedAnalysis(summary, allScripts, anchor);
    }

    private static List<ShotRow> buildInitialShotRows(String jobId, List<StoredShotAsset> storedShots) {
        List<ShotRow> rows = new ArrayList<>(storedShots.size());
        ShotScriptData emptyScript = new ShotScriptData("", "", "", "", "", "", "");
        for (StoredShotAsset asset : storedShots) {
            PreparedShot s = asset.shot();
            String sheetKey = StringUtils.hasText(s.contactSheetStorageKey()) ? s.contactSheetStorageKey() : null;
            rows.add(new ShotRow(
                    jobId,
                    s.shotIndex(),
                    s.startMs(),
                    s.endMs(),
                    s.durationSeconds(),
                    asset.frameMedia().storageKey(),
                    StringUtils.hasText(s.clipStorageKey()) ? s.clipStorageKey() : null,
                    sheetKey,
                    new JSONObject(),
                    emptyScript,
                    null, null, 0,
                    null, null, null, 0,
                    "pending", ""));
        }
        return rows;
    }

    private static int parseShotIndex(String raw, int fallback) {
        if (!StringUtils.hasText(raw)) return fallback;
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return fallback;
        try {
            int val = Integer.parseInt(digits);
            return val > 0 ? val : fallback;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static String extractTextResult(JSONObject resultData) {
        if (resultData == null) return "";
        String content = resultData.getString("content");
        if (StringUtils.hasText(content)) return content;
        return resultData.toJSONString();
    }

    private static String extractStorageKey(JSONObject resultData) {
        if (resultData == null) return null;
        JSONArray items = resultData.getJSONArray("items");
        if (items != null && !items.isEmpty()) {
            JSONObject first = items.getJSONObject(0);
            if (first != null && StringUtils.hasText(first.getString("storageKey"))) {
                return first.getString("storageKey");
            }
        }
        JSONObject item = resultData.getJSONObject("item");
        if (item != null && StringUtils.hasText(item.getString("storageKey"))) {
            return item.getString("storageKey");
        }
        return resultData.getString("storageKey");
    }

    private static Template findTemplate(Tool tool, String templateKey) {
        if (tool == null || tool.settings() == null || tool.settings().templates() == null) return null;
        return tool.settings().templates().stream()
                .filter(t -> templateKey.equals(t.key()))
                .findFirst()
                .orElse(null);
    }

    private static boolean isInactive(String status) {
        return Set.of("waitingScript", "waitingFrames", "composing", "success", "failed", "canceled").contains(status);
    }

    private static String qualityFromResolution(String resolution) {
        if (!StringUtils.hasText(resolution)) return "medium";
        String lower = resolution.toLowerCase(Locale.ROOT);
        if (lower.contains("1080") || lower.contains("2k") || lower.contains("4k")) return "high";
        if (lower.contains("480")) return "low";
        return "medium";
    }

    private static String stripCodeFence(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.startsWith("```")) {
            int firstNl = s.indexOf('\n');
            if (firstNl > 0) s = s.substring(firstNl + 1);
            if (s.endsWith("```")) s = s.substring(0, s.length() - 3);
        }
        return s.trim();
    }

    private static String extensionFromMime(String mimeType) {
        if (mimeType == null) return ".mp4";
        String lower = mimeType.toLowerCase(Locale.ROOT);
        if (lower.contains("quicktime")) return ".mov";
        if (lower.contains("webm")) return ".webm";
        return ".mp4";
    }

    /**
     * 判断文本是否包含 @图片N / @视频N / @音频N 等多模态引用标签。
     *
     * @param text String 待检查文本
     * @return boolean 是否包含媒体引用标签
     */
    static boolean containsMediaMentions(String text) {
        return StringUtils.hasText(text) && MEDIA_MENTION_PATTERN.matcher(text).find();
    }

    /**
     * 清理文本中的 @图片N / @视频N / @音频N 引用标签并规范化空白。
     *
     * @param text String 原始文本
     * @return String 清理后的文本
     */
    static String stripMediaMentions(String text) {
        if (!StringUtils.hasText(text)) {
            return "";
        }
        return MEDIA_MENTION_PATTERN.matcher(text).replaceAll("")
                .replaceAll("[ \\t]{2,}", " ")
                .trim();
    }

    /**
     * 清洗分镜视频生成提示词：移除失效的 @引用 标签与后期叠字/字幕剪辑备注。
     *
     * @param text String 原始分镜视频提示词
     * @return String 清洗后的提示词
     */
    static String sanitizeShotVideoPrompt(String text) {
        String stripped = stripMediaMentions(text);
        if (!StringUtils.hasText(stripped)) {
            return "";
        }
        return POST_OVERLAY_NOTE_PATTERN.matcher(stripped).replaceAll("$1")
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();
    }

    /**
     * 将首帧图生图场景下用户补充要求中的 @视频N / @图片N 改写为实际传入参考图的「图N」编号。
     *
     * @param notes     String 用户补充要求
     * @param extraRefs List<AiTaskMediaReference> 替换人物/商品原始参考图列表（对应 @图片1..N）
     * @param refs      List<AiTaskMediaReference> 本次首帧图生图实际提交的参考图列表
     * @return String 改写后的文本
     */
    static String rewriteNotesForFrameRefs(String notes,
                                           List<AiTaskMediaReference> extraRefs,
                                           List<AiTaskMediaReference> refs) {
        if (!StringUtils.hasText(notes)) {
            return "";
        }
        String rewritten = VIDEO_MENTION_PATTERN.matcher(notes).replaceAll("图1（原镜头首帧）");
        Matcher matcher = IMAGE_MENTION_INDEX_PATTERN.matcher(rewritten);
        StringBuilder sb = new StringBuilder();
        while (matcher.find()) {
            String replacement = "";
            try {
                int idx = Integer.parseInt(matcher.group(1));
                if (extraRefs != null && refs != null && idx >= 1 && idx <= extraRefs.size()) {
                    String targetKey = extraRefs.get(idx - 1).storageKey();
                    int pos = -1;
                    for (int i = 0; i < refs.size(); i++) {
                        if (targetKey != null && targetKey.equals(refs.get(i).storageKey())) {
                            pos = i;
                            break;
                        }
                    }
                    if (pos >= 0) {
                        replacement = "图" + (pos + 1);
                    }
                }
            } catch (NumberFormatException ignored) {
                replacement = "";
            }
            matcher.appendReplacement(sb, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(sb);
        return MEDIA_MENTION_PATTERN.matcher(sb.toString()).replaceAll("")
                .replaceAll("[ \\t]{2,}", " ")
                .trim();
    }

    private static String firstNonEmpty(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary.trim() : (fallback == null ? "" : fallback.trim());
    }

    private static String safeText(String text) {
        return text == null ? "" : text.trim();
    }
}
