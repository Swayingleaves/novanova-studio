package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference;
import com.novanovastudio.dto.AiTaskDtos.CreateAiTaskRequest;
import com.novanovastudio.dto.PersistenceDtos.MediaAccessItem;
import com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse;
import com.novanovastudio.dto.ViralCloneDtos.*;
import com.novanovastudio.repository.ViralCloneBlueprintRepository;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.JobSummaryRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.ViralCloneJobQueue;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻工作台核心业务服务：负责模式配置、角色档案、分步报价、建单及检查点编排。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:45:00
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class ViralCloneService {

    private final ViralCloneRepository repository;
    private final ViralCloneBlueprintRepository blueprintRepository;
    private final CurrentUserProvider users;
    private final AiTaskService tasks;
    private final PersistenceService media;
    private final MediaAccessService access;
    private final ViralCloneJobQueue jobQueue;

    /**
     * 读取模式配置；非管理员自动隐藏系统指令与模板内部指令。
     *
     * @param toolKey String 模式标识
     * @param admin   boolean 是否管理端视图
     * @return Mono<Tool> 模式配置
     */
    public Mono<Tool> getTool(String toolKey, boolean admin) {
        Mono<Tool> configMono = repository.tool(toolKey)
                .switchIfEmpty(Mono.error(invalid("爆款复刻模式不存在")));
        return (admin ? requireAdmin().then(configMono) : configMono).flatMap(tool -> {
            ToolSettings s = tool.settings();
            return Flux.fromIterable(s.templates()).concatMap(t -> {
                String cover = t.coverUrl() == null ? "" : t.coverUrl();
                Mono<String> preview = cover.isEmpty() || cover.startsWith("/")
                        ? Mono.just(cover)
                        : access.signOwnedPreviewUrl(cover).switchIfEmpty(Mono.error(invalid("模板封面不可用")));
                return preview.map(url -> new Template(
                        t.key(), t.name(), admin ? t.instruction() : null,
                        t.category(), t.description(), url));
            }).collectList().map(templates -> new Tool(toolKey, tool.version(), new ToolSettings(
                    s.name(), s.description(), s.enabled(),
                    admin ? s.analysisModel() : "",
                    s.imageModels(), s.defaultImageModel(),
                    s.videoModels(), s.defaultVideoModel(),
                    s.maxDurationSeconds(), s.maxShots(),
                    admin ? s.instruction() : null,
                    templates)));
        });
    }

    /**
     * 发布模式配置更新，校验模型可用性及封面有效性。
     *
     * @param tool Tool 管理员提交的新配置
     * @return Mono<Long> 更新后的新版本号
     */
    public Mono<Long> saveTool(Tool tool) {
        return requireAdmin().then(Mono.defer(() -> {
            ToolSettings s = tool.settings();
            if (!s.imageModels().isEmpty() && StringUtils.hasText(s.defaultImageModel())
                    && !s.imageModels().contains(s.defaultImageModel())) {
                return Mono.error(invalid("默认生图模型必须在允许的生图模型范围内"));
            }
            if (!s.videoModels().isEmpty() && StringUtils.hasText(s.defaultVideoModel())
                    && !s.videoModels().contains(s.defaultVideoModel())) {
                return Mono.error(invalid("默认视频模型必须在允许的视频模型范围内"));
            }
            if (s.templates().stream().map(Template::key).distinct().count() != s.templates().size()) {
                return Mono.error(invalid("效果模板标识不能重复"));
            }
            Mono<Void> checkAnalysis = StringUtils.hasText(s.analysisModel())
                    ? tasks.requireVisionTextModel(s.analysisModel())
                    : Mono.empty();
            List<String> imageChecks = !s.imageModels().isEmpty()
                    ? s.imageModels()
                    : (StringUtils.hasText(s.defaultImageModel()) ? List.of(s.defaultImageModel()) : List.of());
            List<String> videoChecks = !s.videoModels().isEmpty()
                    ? s.videoModels()
                    : (StringUtils.hasText(s.defaultVideoModel()) ? List.of(s.defaultVideoModel()) : List.of());

            return checkAnalysis
                    .thenMany(Flux.fromIterable(imageChecks)).concatMap(tasks::requireImageToImage).then()
                    .thenMany(Flux.fromIterable(videoChecks)).concatMap(tasks::requireVideoCloneModel).then()
                    .thenMany(Flux.fromIterable(s.templates())).concatMap(this::prepareCover).collectList()
                    .flatMap(templates -> repository.publish(new Tool(tool.toolKey(), tool.version(), new ToolSettings(
                            s.name(), s.description(), s.enabled(), s.analysisModel().trim(),
                            s.imageModels(), s.defaultImageModel().trim(),
                            s.videoModels(), s.defaultVideoModel().trim(),
                            s.maxDurationSeconds(), s.maxShots(), s.instruction(), templates))))
                    .switchIfEmpty(Mono.error(invalid("配置已被其他人修改，请刷新后重试")))
                    .doOnNext(ver -> log.info("发布爆款复刻配置: toolKey={}, version={}", tool.toolKey(), ver));
        }));
    }

    /**
     * 列出当前空间内本人的爆款复刻角色档案。
     *
     * @return Mono<List<Persona>> 角色档案列表
     */
    public Mono<List<Persona>> listPersonas() {
        return owner().flatMapMany(o -> repository.personas(o.teamId(), o.userId())).collectList();
    }

    /**
     * 创建或更新当前用户的爆款复刻角色档案。
     *
     * @param persona Persona 角色档案
     * @return Mono<Persona> 保存后的角色档案
     */
    public Mono<Persona> savePersona(Persona persona) {
        return owner().flatMap(o -> {
            if ((persona.version() == 0) != (persona.personaId() == null)) {
                return Mono.error(invalid("角色档案版本号无效"));
            }
            PersonaProfile profile = persona.profile();
            if (profile.storageKeys().stream().distinct().count() != profile.storageKeys().size()) {
                return Mono.error(invalid("角色参考图不能重复"));
            }
            Persona toSave = persona.personaId() == null
                    ? new Persona(UUID.randomUUID(), 0, profile)
                    : persona;
            return Flux.fromIterable(profile.storageKeys())
                    .concatMap(key -> requireOwnedImage(key, "角色参考图"))
                    .then(Mono.defer(() -> repository.savePersona(o.teamId(), o.userId(), toSave)))
                    .switchIfEmpty(Mono.error(invalid("角色档案不存在或已被更新，请刷新")))
                    .doOnNext(saved -> log.info("保存爆款复刻角色档案: personaId={}, version={}", saved.personaId(), saved.version()));
        });
    }

    /**
     * 删除指定版本的爆款复刻角色档案。
     *
     * @param request DeletePersona 删除请求
     * @return Mono<Long> 删除行数
     */
    public Mono<Long> deletePersona(DeletePersona request) {
        return owner().flatMap(o -> repository.deletePersona(o.teamId(), o.userId(), request))
                .filter(count -> count == 1)
                .switchIfEmpty(Mono.error(invalid("角色档案不存在或已被更新，请刷新")))
                .doOnNext(ignored -> log.info("删除爆款复刻角色档案: personaId={}", request.personaId()));
    }

    /**
     * 提交前按模式和原视频时长估算各阶段参考积分。
     *
     * @param input CloneInput 用户输入参数
     * @return Mono<QuoteResponse> 分步参考报价
     */
    public Mono<QuoteResponse> quoteJob(CloneInput input) {
        return validateInputAndResolve(input).flatMap(ctx -> {
            if (isDirectClone(input)) {
                int shotDuration = estimatePerShotDuration(ctx.sourceVideo(), 1, ctx.videoProfile());
                Map<String, Object> videoParams = new LinkedHashMap<>();
                videoParams.put("size", "auto");
                videoParams.put("resolution", ctx.videoProfile().resolvedResolution());
                videoParams.put("seconds", String.valueOf(shotDuration));
                if (VideoAudioSupport.SWITCHABLE.equals(ctx.videoProfile().referenceAudioOutput())) {
                    videoParams.put(VideoAudioSupport.PARAMETER, "native".equals(input.audioStrategy()));
                }
                List<AiTaskMediaReference> dummyImgs = new ArrayList<>();
                int imgCount = Math.min(ctx.videoProfile().referenceMaxImages(),
                        input.characterKeys().size() + input.productKeys().size());
                for (int i = 0; i < imgCount; i++) {
                    dummyImgs.add(new AiTaskMediaReference("quote-img-" + i, "参考图", "image/png",
                            "image:quote-" + i, "https://example.com/q-" + i + ".png", "reference_image"));
                }
                List<AiTaskMediaReference> dummyVideoRefs = List.of(
                        new AiTaskMediaReference("quote-vid", "参考视频", "video/mp4",
                                "video:quote", "https://example.com/q.mp4"));
                CreateAiTaskRequest videoReq = new CreateAiTaskRequest(
                        AiTaskTypes.VIDEO, "直出复刻视频参考报价", ctx.videoProfile().model(), videoParams,
                        dummyImgs, dummyVideoRefs, AiTaskSources.VIRAL_CLONE,
                        null, null, VideoGenerationMode.REFERENCE_TO_VIDEO, List.of());
                return tasks.quoteTaskCredits(videoReq).map(raw -> {
                    BigDecimal videos = CreditAmounts.of(raw);
                    return new QuoteResponse(BigDecimal.ZERO, BigDecimal.ZERO, videos, 1, videos,
                            VideoGenerationMode.REFERENCE_TO_VIDEO, false);
                });
            }
            int maxShotDurationSec = com.novanovastudio.task.ViralCloneMediaProcessor
                    .normalizeMaxShotDurationSeconds(input.maxShotDurationSeconds());
            List<Integer> shotDurations = resolveQuoteShotDurations(input, ctx.sourceVideo(), ctx.tool().settings(),
                    maxShotDurationSec, ctx.videoProfile());
            int estimatedShots = shotDurations.size();

            CreateAiTaskRequest analysisReq = new CreateAiTaskRequest(
                    AiTaskTypes.TEXT, "视频拆解参考报价", ctx.analysisModel(), Map.of(),
                    List.of(), List.of(), AiTaskSources.VIRAL_CLONE);
            String imgQuality = firstNonEmpty(input.imageQuality(), "medium");
            String imgResolution = firstNonEmpty(input.imageResolution(), "2K");
            CreateAiTaskRequest frameReq = new CreateAiTaskRequest(
                    AiTaskTypes.IMAGE, "首帧实景图参考报价", ctx.imageModel(),
                    Map.of("size", "9:16", "count", 1, "quality", imgQuality, "resolution", imgResolution),
                    List.of(), List.of(), AiTaskSources.VIRAL_CLONE);

            String videoMode = ctx.videoProfile().preferredMode();
            boolean useRefTrack = VideoGenerationMode.REFERENCE_TO_VIDEO.equals(videoMode);
            String audioOutput = useRefTrack ? ctx.videoProfile().referenceAudioOutput() : ctx.videoProfile().imageAudioOutput();
            AiTaskMediaReference dummyImg = new AiTaskMediaReference("quote-img", "首帧", "image/png", "image:quote", "https://example.com/q.png",
                    VideoGenerationMode.IMAGE_TO_VIDEO.equals(videoMode) ? "first_frame" : "reference_image");
            List<AiTaskMediaReference> dummyVideoRefs = useRefTrack
                    ? List.of(new AiTaskMediaReference("quote-vid", "参考片段", "video/mp4", "video:quote", "https://example.com/q.mp4"))
                    : List.of();
            Mono<BigDecimal> videosQuote = Flux.fromIterable(shotDurations)
                    .concatMap(sec -> {
                        Map<String, Object> videoParams = new LinkedHashMap<>();
                        videoParams.put("size", "auto");
                        videoParams.put("resolution", ctx.videoProfile().resolvedResolution());
                        videoParams.put("seconds", String.valueOf(sec));
                        if (VideoAudioSupport.SWITCHABLE.equals(audioOutput)) {
                            videoParams.put(VideoAudioSupport.PARAMETER, "native".equals(input.audioStrategy()));
                        }
                        CreateAiTaskRequest videoReq = new CreateAiTaskRequest(
                                AiTaskTypes.VIDEO, "视频生成参考报价", ctx.videoProfile().model(), videoParams,
                                List.of(dummyImg), dummyVideoRefs, AiTaskSources.VIRAL_CLONE,
                                null, null, videoMode, List.of());
                        return tasks.quoteTaskCredits(videoReq).map(CreditAmounts::of);
                    })
                    .reduce(BigDecimal.ZERO, (a, b) -> CreditAmounts.of(a.add(b)));

            return Mono.zip(
                    tasks.quoteTaskCredits(analysisReq).onErrorReturn(BigDecimal.ZERO),
                    tasks.quoteTaskCredits(frameReq),
                    videosQuote,
                    tasks.isTextModelTokenBilled(ctx.analysisModel()).onErrorReturn(false))
                    .map(tuple -> {
                        BigDecimal analysis = CreditAmounts.of(tuple.getT1());
                        BigDecimal frames = CreditAmounts.multiply(tuple.getT2(), estimatedShots);
                        BigDecimal videos = CreditAmounts.of(tuple.getT3());
                        BigDecimal total = CreditAmounts.of(analysis.add(frames).add(videos));
                        return new QuoteResponse(analysis, frames, videos, estimatedShots, total, videoMode, Boolean.TRUE.equals(tuple.getT4()));
                    });
        });
    }

    /**
     * 创建并入队一个爆款复刻工作流任务（按 requestId 幂等）。
     *
     * @param request CreateJobRequest 建单请求
     * @return Mono<JobDetail> 已创建的任务详情
     */
    public Mono<JobDetail> createJob(CreateJobRequest request) {
        return owner().flatMap(o -> repository.findExistingJobId(o.teamId(), o.userId(), request.requestId())
                .flatMap(this::getJob)
                .switchIfEmpty(Mono.defer(() -> validateInputAndResolve(request.input()).flatMap(ctx -> {
                    String jobId = UUID.randomUUID().toString();
                    String normalizedCloneMode = isDirectClone(request.input()) ? "direct" : "storyboard";
                    boolean isDirect = "direct".equals(normalizedCloneMode);
                    CloneInput normalizedInput = new CloneInput(
                            request.input().toolKey(),
                            request.input().version(),
                            request.input().templateKey(),
                            request.input().sourceVideoKey(),
                            request.input().characterKeys(),
                            request.input().personaId(),
                            request.input().personaSnapshot(),
                            request.input().productKeys(),
                            request.input().productId(),
                            request.input().productDetails(),
                            request.input().aspectRatio(),
                            ctx.videoProfile().resolvedResolution(),
                            ctx.imageModel(),
                            ctx.videoProfile().model(),
                            request.input().notes(),
                            request.input().audioStrategy(),
                            !isDirect && request.input().pauseAtCheckpoints(),
                            firstNonEmpty(request.input().imageQuality(), "medium"),
                            firstNonEmpty(request.input().imageResolution(), "2K"),
                            com.novanovastudio.task.ViralCloneMediaProcessor
                                    .normalizeMaxShotDurationSeconds(request.input().maxShotDurationSeconds()),
                            normalizedCloneMode,
                            request.input().sourceWidth(),
                            request.input().sourceHeight(),
                            request.input().sourceDurationMs(),
                            request.input().preparedShots(),
                            request.input().estimatedSegments(),
                            request.input().autoRoute());
                    JobRow row = new JobRow(
                            jobId, o.teamId(), o.userId(), null, request.requestId(),
                            normalizedInput.toolKey(), isDirect ? "generatingVideos" : "pending",
                            normalizedInput.pauseAtCheckpoints(),
                            normalizedInput.audioStrategy(), normalizedInput, null,
                            new AnalysisSummary("", "", "", "", isDirect ? 1 : 0, 1),
                            new ResultData(null, null, null, null, null, null, null, null, normalizedInput.audioStrategy()),
                            isDirect ? 10 : 0, "", null, null);
                    return validatePreparedShots(normalizedInput.preparedShots())
                            .then(repository.insertJob(row))
                            .filter(count -> count == 1)
                            .switchIfEmpty(Mono.error(invalid("模式配置已更新，请刷新后重试")))
                            .then(jobQueue.enqueue(jobId))
                            .then(getJob(jobId))
                            .doOnSuccess(ignored -> log.info("创建爆款复刻任务: jobId={}, toolKey={}, pause={}",
                                    jobId, normalizedInput.toolKey(), normalizedInput.pauseAtCheckpoints()));
                })))
                .onErrorResume(DuplicateKeyException.class, ex -> repository.findExistingJobId(o.teamId(), o.userId(), request.requestId())
                        .flatMap(this::getJob)));
    }

    /**
     * 分页查询当前团队内本人的爆款复刻作品列表。
     *
     * @param toolKey String 指定模式（空串查全部）
     * @param status  String 状态筛选
     * @param page    int 页码（从 1 开始）
     * @return Mono<JobPage> 分页作品与统计
     */
    public Mono<JobPage> listJobs(String toolKey, String status, int page) {
        if (page < 1 || !Set.of("", "running", "waiting", "success", "failed", "canceled").contains(status)) {
            return Mono.error(invalid("无效的作品页码或状态"));
        }
        return owner().flatMap(o -> Mono.zip(
                repository.countJobs(o.teamId(), o.userId(), toolKey, status),
                repository.listJobs(o.teamId(), o.userId(), toolKey, status, (page - 1L) * 20).collectList())
                .flatMap(pair -> signJobSummaries(pair.getT2())
                        .map(items -> new JobPage(items, pair.getT1().total(), pair.getT1().active(), pair.getT1().waiting()))));
    }

    /**
     * 读取单个爆款复刻任务详情及全部分镜签发预览地址。
     *
     * @param jobId String 任务标识
     * @return Mono<JobDetail> 任务完整详情
     */
    public Mono<JobDetail> getJob(String jobId) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), jobId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在或无权访问")))
                .flatMap(job -> repository.listShots(jobId).collectList()
                        .flatMap(shots -> buildSignedDetail(job, shots))));
    }

    /**
     * 用户确认或编辑分镜脚本与提示词后，推进到首帧实景图生成阶段。
     *
     * @param request ConfirmScriptRequest 脚本确认请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> confirmScript(ConfirmScriptRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (!"waitingScript".equals(job.status())) {
                        return Mono.error(invalid("当前任务状态不支持确认脚本"));
                    }
                    return repository.listShots(job.id()).collectMap(ShotRow::shotIndex)
                            .flatMap(existingMap -> {
                                Mono<Void> updateAnchor = Mono.empty();
                                if (request.anchorShotIndex() != null) {
                                    if (!existingMap.containsKey(request.anchorShotIndex())) {
                                        return Mono.error(invalid("指定的锚点镜头不存在: " + request.anchorShotIndex()));
                                    }
                                    updateAnchor = repository.updateAnchorShotIndex(job.id(), request.anchorShotIndex()).then();
                                }
                                return updateAnchor.thenMany(Flux.fromIterable(request.shots())
                                        .concatMap(patch -> {
                                            ShotRow cur = existingMap.get(patch.shotIndex());
                                            if (cur == null) {
                                                return Mono.error(invalid("分镜序号不存在: " + patch.shotIndex()));
                                            }
                                            ShotScriptData updated = new ShotScriptData(
                                                    firstNonEmpty(patch.title(), cur.scriptData() == null ? "镜头" + patch.shotIndex() : cur.scriptData().title()),
                                                    firstNonEmpty(patch.cameraMotion(), cur.scriptData() == null ? "" : cur.scriptData().cameraMotion()),
                                                    firstNonEmpty(patch.actionDescription(), cur.scriptData() == null ? "" : cur.scriptData().actionDescription()),
                                                    patch.dialogue() == null ? "" : patch.dialogue().trim(),
                                                    patch.imagePrompt().trim(),
                                                    patch.videoPrompt().trim(),
                                                    cur.scriptData() == null ? "" : cur.scriptData().visualOverlayText());
                                            return repository.updateShotScript(job.id(), patch.shotIndex(), updated);
                                        }))
                                        .then();
                            })
                            .then(repository.updateJobState(job.id(), "generatingFrames", 35, "", true))
                            .then(jobQueue.enqueue(job.id()))
                            .then(getJob(job.id()));
                }));
    }

    /**
     * 单张重抽指定镜头的首帧实景图（同时清空该镜头后续视频以便重新串联）。
     *
     * @param request RegenerateShotFrameRequest 重抽首帧请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> regenerateShotFrame(RegenerateShotFrameRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (isDirectClone(job.inputs())) {
                        return Mono.error(invalid("直出复刻模式不包含首帧图步骤"));
                    }
                    if (!Set.of("waitingFrames", "composing", "success", "failed").contains(job.status())) {
                        return Mono.error(invalid("当前任务状态不支持重抽首帧图"));
                    }
                    return repository.listShots(job.id()).collectMap(ShotRow::shotIndex)
                            .flatMap(shots -> {
                                ShotRow shot = shots.get(request.shotIndex());
                                if (shot == null) {
                                    return Mono.error(invalid("未找到指定分镜: " + request.shotIndex()));
                                }
                                Mono<Void> patchPrompt = Mono.empty();
                                // 模板任务严禁通过客户端参数覆写隐藏内部提示词。
                                if (job.templateId() == null && StringUtils.hasText(request.imagePrompt()) && shot.scriptData() != null) {
                                    ShotScriptData s = shot.scriptData();
                                    ShotScriptData updated = new ShotScriptData(
                                            s.title(), s.cameraMotion(), s.actionDescription(), s.dialogue(),
                                            request.imagePrompt().trim(), s.videoPrompt(), s.visualOverlayText());
                                    patchPrompt = repository.updateShotScript(job.id(), request.shotIndex(), updated).then();
                                }
                                Mono<Void> cascade = Boolean.TRUE.equals(request.cascadeOtherShots())
                                        && request.shotIndex() == job.anchorShotIndex()
                                        ? repository.resetNonAnchorShotsForCascade(job.id(), job.anchorShotIndex()).then()
                                        : Mono.empty();
                                return patchPrompt
                                        .then(repository.resetShotForFrameRegeneration(job.id(), request.shotIndex()))
                                        .then(cascade)
                                        .then(repository.updateJobState(job.id(), "generatingFrames", 40, "", true))
                                        .then(jobQueue.enqueue(job.id()))
                                        .then(getJob(job.id()));
                            });
                }));
    }

    /**
     * 用户确认首帧实景图后，推进到视频生成与合片阶段。
     *
     * @param request ConfirmFramesRequest 确认首帧请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> confirmFrames(ConfirmFramesRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (!"waitingFrames".equals(job.status())) {
                        return Mono.error(invalid("当前任务状态不支持确认首帧图"));
                    }
                    return repository.listShots(job.id()).collectList().flatMap(shots -> {
                        if (shots.isEmpty() || shots.stream().anyMatch(s -> !StringUtils.hasText(s.frameStorageKey()))) {
                            return Mono.error(invalid("存在尚未生成完成的首帧实景图，请稍候或重试"));
                        }
                        return repository.updateJobState(job.id(), "generatingVideos", 65, "", true)
                                .then(jobQueue.enqueue(job.id()))
                                .then(getJob(job.id()));
                    });
                }));
    }

    /**
     * 单镜重生成视频并自动触发重新合片。
     *
     * @param request RegenerateShotVideoRequest 单镜重生成请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> regenerateShotVideo(RegenerateShotVideoRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (!Set.of("success", "failed", "composing").contains(job.status())) {
                        return Mono.error(invalid("仅支持对已完成、待合成或失败任务执行单镜重生成"));
                    }
                    return repository.listShots(job.id()).collectMap(ShotRow::shotIndex)
                            .flatMap(shots -> {
                                ShotRow shot = shots.get(request.shotIndex());
                                if (shot == null || (!isDirectClone(job.inputs()) && !StringUtils.hasText(shot.frameStorageKey()))) {
                                    return Mono.error(invalid("指定镜头缺少首帧实景图，无法生成视频"));
                                }
                                Mono<Void> patchPrompt = Mono.empty();
                                // 模板任务严禁通过客户端参数覆写隐藏内部提示词。
                                if (job.templateId() == null && StringUtils.hasText(request.videoPrompt()) && shot.scriptData() != null) {
                                    ShotScriptData s = shot.scriptData();
                                    ShotScriptData updated = new ShotScriptData(
                                            s.title(), s.cameraMotion(), s.actionDescription(), s.dialogue(),
                                            s.imagePrompt(), request.videoPrompt().trim(), s.visualOverlayText());
                                    patchPrompt = repository.updateShotScript(job.id(), request.shotIndex(), updated).then();
                                }
                                return patchPrompt
                                        .then(repository.resetShotForVideoRegeneration(job.id(), request.shotIndex()))
                                        .then(repository.updateJobState(job.id(), "generatingVideos", 70, "", true))
                                        .then(jobQueue.enqueue(job.id()))
                                        .then(getJob(job.id()));
                            });
                }));
    }

    /**
     * 接收浏览器端合成完成的成片视频与封面存储键，校验归属后落库为完成状态。
     *
     * @param request CompleteCompositionRequest 客户端合片完成回传请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> completeComposition(CompleteCompositionRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (!Set.of("composing", "success", "failed").contains(job.status())) {
                        return Mono.error(invalid("当前任务状态不支持提交合片结果"));
                    }
                    return repository.listShots(job.id()).collectList().flatMap(shots -> {
                        if (shots.isEmpty() || shots.stream().anyMatch(s -> !StringUtils.hasText(s.videoStorageKey()))) {
                            return Mono.error(invalid("部分镜头尚未生成视频，无法保存合片结果"));
                        }
                        Mono<UploadedMediaResponse> verifyVideo = media.getMediaInfoForUser(
                                        o.userId(), request.videoStorageKey(), MediaAccessService.Purpose.PREVIEW)
                                .switchIfEmpty(Mono.error(invalid("成片视频不存在或无权访问")));
                        Mono<String> verifyCover = StringUtils.hasText(request.coverStorageKey())
                                ? media.getMediaInfoForUser(
                                                o.userId(), request.coverStorageKey(), MediaAccessService.Purpose.PREVIEW)
                                        .switchIfEmpty(Mono.error(invalid("成片封面不存在或无权访问")))
                                        .map(UploadedMediaResponse::storageKey)
                                : Mono.just("");
                        return Mono.zip(verifyVideo, verifyCover).flatMap(pair -> {
                            String primaryTrack = shots.stream()
                                    .map(ShotRow::videoMode)
                                    .filter(StringUtils::hasText)
                                    .findFirst()
                                    .orElse(VideoGenerationMode.IMAGE_TO_VIDEO);
                            String coverKey = StringUtils.hasText(pair.getT2()) ? pair.getT2() : null;
                            ResultData resultData = new ResultData(
                                    pair.getT1().storageKey(),
                                    null,
                                    request.width(),
                                    request.height(),
                                    request.durationMs(),
                                    coverKey,
                                    null,
                                    primaryTrack,
                                    request.audioStrategy());
                            return repository.completeJobComposition(job.id(), request.audioStrategy(), resultData,
                                            request.compositionVersion())
                                    .filter(rows -> rows > 0)
                                    .switchIfEmpty(Mono.error(invalid("包装配置已更新，请重新合成")))
                                    .doOnNext(rows -> log.info(
                                            "保存客户端爆款复刻合片成功: jobId={}, audioStrategy={}, width={}, height={}, durationMs={}, hasCover={}, compVer={}",
                                            job.id(), request.audioStrategy(),
                                            request.width(), request.height(), request.durationMs(),
                                            coverKey != null, request.compositionVersion()))
                                    .then(job.batchId() != null
                                            ? blueprintRepository.refreshBatchStatus(job.batchId()).then()
                                            : Mono.empty())
                                    .then(getJob(job.id()));
                        });
                    });
                }));
    }

    /**
     * 仅续跑失败或缺失的分镜（保留已成功镜头产物，不重复扣费）。
     *
     * @param request RetryFailedShotsRequest 续跑请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> retryFailedShots(RetryFailedShotsRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if ("canceled".equals(job.status())) {
                        return Mono.error(invalid("已取消的任务不支持续跑"));
                    }
                    boolean isDirect = isDirectClone(job.inputs());
                    boolean isTemplateJob = job.templateId() != null;
                    return repository.listShots(job.id()).collectList().flatMap(shots -> {
                        if (shots.isEmpty()) {
                            if (isTemplateJob && isDirect) {
                                return repository.updateJobState(job.id(), "generatingVideos", 10, "", true)
                                        .then(jobQueue.enqueue(job.id()))
                                        .then(getJob(job.id()));
                            }
                            if (isTemplateJob) {
                                return Mono.error(invalid("模板任务缺少预置分镜，请重新发起复刻"));
                            }
                            return repository.resetJobForAnalyzeRetry(job.id())
                                    .then(jobQueue.enqueue(job.id()))
                                    .then(getJob(job.id()));
                        }
                        boolean missingScript = !isDirect && !isTemplateJob && shots.stream()
                                .anyMatch(s -> s.scriptData() == null || !StringUtils.hasText(s.scriptData().imagePrompt()));
                        if (missingScript) {
                            return repository.resetJobForAnalyzeRetry(job.id())
                                    .then(jobQueue.enqueue(job.id()))
                                    .then(getJob(job.id()));
                        }
                        boolean missingFrame = !isDirect && shots.stream()
                                .anyMatch(s -> !StringUtils.hasText(s.frameStorageKey()));
                        String targetStage = missingFrame ? "frame" : "video";
                        if (!missingFrame && shots.stream().allMatch(s -> StringUtils.hasText(s.videoStorageKey()))) {
                            return repository.updateJobState(job.id(), "composing", 90, "", true)
                                    .then(getJob(job.id()));
                        }
                        return repository.resetFailedShotsForRetry(job.id(), targetStage)
                                .doOnNext(ignored -> log.info("爆款复刻发起失败镜头续跑: jobId={}, stage={}", job.id(), targetStage))
                                .then(jobQueue.enqueue(job.id()))
                                .then(getJob(job.id()));
                    });
                }));
    }

    /**
     * 按阶段重试爆款复刻任务（analyze / frame / video），重置目标阶段及下游状态并重新入队。
     *
     * @param request RetryStageRequest 重试阶段请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> retryStage(RetryStageRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if ("canceled".equals(job.status())) {
                        return Mono.error(invalid("已取消的任务不支持重试"));
                    }
                    String stage = request.stage();
                    boolean isDirect = isDirectClone(job.inputs());
                    if (job.templateId() != null && "analyze".equals(stage)) {
                        return Mono.error(invalid("复刻模板任务不支持重试拆解分析阶段"));
                    }
                    if (isDirect && ("analyze".equals(stage) || "frame".equals(stage))) {
                        return Mono.error(invalid("直出复刻模式不包含拆解分析或首帧图步骤"));
                    }
                    if ("analyze".equals(stage)) {
                        return repository.resetJobForAnalyzeRetry(job.id())
                                .doOnNext(rows -> log.info("爆款复刻发起阶段重试: jobId={}, stage=analyze", job.id()))
                                .then(jobQueue.enqueue(job.id()))
                                .then(getJob(job.id()));
                    }
                    return repository.listShots(job.id()).collectList().flatMap(shots -> {
                        if (shots.isEmpty()) {
                            return Mono.error(invalid("尚无分镜拆解结果，请先重试「1. 拆解分析」"));
                        }
                        if ("frame".equals(stage)) {
                            return repository.resetJobForFramesRetry(job.id())
                                    .doOnNext(rows -> log.info("爆款复刻发起阶段重试: jobId={}, stage=frame", job.id()))
                                    .then(jobQueue.enqueue(job.id()))
                                    .then(getJob(job.id()));
                        }
                        if (!isDirect && shots.stream().anyMatch(s -> !StringUtils.hasText(s.frameStorageKey()))) {
                            return Mono.error(invalid("存在尚未完成的首帧实景图，请先重试「2. 首帧实景图」"));
                        }
                        return repository.resetJobForVideosRetry(job.id())
                                .doOnNext(rows -> log.info("爆款复刻发起阶段重试: jobId={}, stage=video", job.id()))
                                .then(jobQueue.enqueue(job.id()))
                                .then(getJob(job.id()));
                    });
                }));
    }

    /**
     * 更新全片视觉包装配置与单镜字幕/高亮词/角标（递增 composition_version，0 积分触发重新合片）。
     *
     * @param request UpdateCompositionSpecRequest 包装配置更新请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> updateCompositionSpec(UpdateCompositionSpecRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> {
                    if (!Set.of("waitingScript", "waitingFrames", "composing", "success", "failed").contains(job.status())) {
                        return Mono.error(invalid("当前任务正在生成中，请完成后再修改字幕与包装"));
                    }
                    JSONObject specJson = new JSONObject();
                    specJson.put("subtitleStyle", request.compositionSpec().subtitleStyle());
                    specJson.put("transition", request.compositionSpec().transition());
                    if (request.compositionSpec().hookBanner() != null) {
                        HookBannerSpec hb = request.compositionSpec().hookBanner();
                        JSONObject hbJson = new JSONObject();
                        hbJson.put("enabled", hb.enabled());
                        hbJson.put("text", hb.text() == null ? "" : hb.text().trim());
                        hbJson.put("durationMs", hb.durationMs() == null ? 2800 : hb.durationMs());
                        specJson.put("hookBanner", hbJson);
                    }
                    Mono<Void> patchShots = (request.shots() == null || request.shots().isEmpty())
                            ? Mono.empty()
                            : repository.listShots(job.id()).collectMap(ShotRow::shotIndex)
                                    .flatMap(existingMap -> Flux.fromIterable(request.shots())
                                            .concatMap(patch -> {
                                                ShotRow cur = existingMap.get(patch.shotIndex());
                                                if (cur == null) return Mono.empty();
                                                JSONObject merged = cur.overlayData() == null
                                                        ? new JSONObject()
                                                        : new JSONObject(cur.overlayData());
                                                merged.put("captionText", patch.captionText() == null ? "" : patch.captionText().trim());
                                                merged.put("highlightWords", patch.highlightWords() == null ? List.of() : patch.highlightWords());
                                                merged.put("badgeText", patch.badgeText() == null ? "" : patch.badgeText().trim());
                                                return repository.updateShotOverlay(job.id(), patch.shotIndex(), merged);
                                            })
                                            .then());
                    return repository.updateCompositionSpec(job.id(), specJson)
                            .switchIfEmpty(Mono.error(invalid("当前任务状态不支持修改包装")))
                            .then(patchShots)
                            .doOnSuccess(ignored -> log.info("更新爆款复刻包装配置成功: jobId={}, style={}, transition={}",
                                    job.id(), request.compositionSpec().subtitleStyle(), request.compositionSpec().transition()))
                            .then(getJob(job.id()));
                }));
    }

    /**
     * 取消爆款复刻工作流，不再触发后续计费步骤。
     *
     * @param request CancelJobRequest 取消请求
     * @return Mono<JobDetail> 更新后的任务详情
     */
    public Mono<JobDetail> cancelJob(CancelJobRequest request) {
        return owner().flatMap(o -> repository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款复刻任务不存在")))
                .flatMap(job -> repository.cancelOwnedJob(o.teamId(), o.userId(), job.id())
                        .then(cancelRunningChildTasks(o.userId(), job))
                        .then(job.batchId() != null
                                ? blueprintRepository.refreshBatchStatus(job.batchId()).then()
                                : Mono.empty())
                        .then(getJob(job.id()))));
    }

    private Mono<Void> cancelRunningChildTasks(long userId, JobRow job) {
        return repository.listShots(job.id()).collectList().flatMap(shots -> {
            List<String> taskIds = new ArrayList<>();
            if (StringUtils.hasText(job.analysisTaskId())) taskIds.add(job.analysisTaskId());
            for (ShotRow shot : shots) {
                if (StringUtils.hasText(shot.frameTaskId())) taskIds.add(shot.frameTaskId());
                if (StringUtils.hasText(shot.videoTaskId())) taskIds.add(shot.videoTaskId());
            }
            return Flux.fromIterable(taskIds)
                    .concatMap(taskId -> tasks.cancelTaskForUser(userId, taskId, false).onErrorResume(ignored -> Mono.empty()))
                    .then(Mono.fromRunnable(() -> log.info(
                            "爆款复刻任务已请求停止并级联取消子任务: jobId={}, childTaskCount={}", job.id(), taskIds.size())));
        });
    }

    private record ValidatedContext(
            Tool tool,
            UploadedMediaResponse sourceVideo,
            String analysisModel,
            String imageModel,
            AiTaskService.VideoCloneModelProfile videoProfile
    ) {}

    private Mono<ValidatedContext> validateInputAndResolve(CloneInput input) {
        return repository.tool(input.toolKey())
                .switchIfEmpty(Mono.error(invalid("爆款复刻模式不存在")))
                .flatMap(tool -> {
                    ToolSettings s = tool.settings();
                    if (!s.enabled() || tool.version() != input.version()) {
                        return Mono.error(invalid("当前模式已下架或配置已更新，请刷新页面后重试"));
                    }
                    if (s.templates().stream().noneMatch(t -> t.key().equals(input.templateKey()))) {
                        return Mono.error(invalid("请选择有效的效果模板"));
                    }
                    if (input.characterKeys().stream().distinct().count() != input.characterKeys().size()) {
                        return Mono.error(invalid("替换人物参考图不能重复"));
                    }
                    if (input.productKeys().stream().distinct().count() != input.productKeys().size()) {
                        return Mono.error(invalid("替换商品参考图不能重复"));
                    }
                    boolean isDirect = isDirectClone(input);
                    String imageModel = firstNonEmpty(input.imageModel(), s.defaultImageModel());
                    if (!isDirect && !s.imageModels().isEmpty() && StringUtils.hasText(imageModel) && !s.imageModels().contains(imageModel)) {
                        return Mono.error(invalid("所选生图模型不在该模式允许范围内"));
                    }
                    String videoModel = firstNonEmpty(input.videoModel(), s.defaultVideoModel());
                    if (!s.videoModels().isEmpty() && StringUtils.hasText(videoModel) && !s.videoModels().contains(videoModel)) {
                        return Mono.error(invalid("所选视频模型不在该模式允许范围内"));
                    }

                    Mono<UploadedMediaResponse> videoCheck = requireOwnedVideo(input.sourceVideoKey())
                            .doOnNext(video -> {
                                if (video.durationMs() != null && video.durationMs() > (s.maxDurationSeconds() + 1L) * 1000L) {
                                    throw invalid("原视频时长超出当前模式上限（" + s.maxDurationSeconds() + " 秒），请裁剪视频或使用多镜头模式");
                                }
                            });
                    Mono<Void> imagesCheck = Flux.fromIterable(input.characterKeys())
                            .concatMap(key -> requireOwnedImage(key, "替换人物图"))
                            .thenMany(Flux.fromIterable(input.productKeys()))
                            .concatMap(key -> requireOwnedImage(key, "替换商品图"))
                            .then();
                    String analysisModel = firstNonEmpty(s.analysisModel(), "");
                    Mono<Void> modelCheck = isDirect
                            ? Mono.empty()
                            : tasks.requireImageToImage(imageModel)
                                    .then(StringUtils.hasText(analysisModel) ? tasks.requireTextModel(analysisModel) : Mono.empty());

                    return Mono.zip(
                            videoCheck,
                            imagesCheck.then(modelCheck).then(tasks.resolveVideoCloneModelProfile(videoModel, input.resolution()))
                                    .doOnNext(profile -> {
                                        if (isDirect && !profile.supportsReferenceToVideo()) {
                                            throw invalid("当前所选视频模型不支持全能参考，请更换视频模型或切换至「首帧精控」");
                                        }
                                    }))
                            .doOnNext(pair -> {
                                if (isDirect && pair.getT1().durationMs() != null
                                        && pair.getT1().durationMs() > (pair.getT2().referenceMaxSeconds() + 1L) * 1000L) {
                                    throw invalid("原视频时长超出当前视频模型单次上限（" + pair.getT2().referenceMaxSeconds()
                                            + " 秒），请裁剪视频或切换至「首帧精控」");
                                }
                            })
                            .map(pair -> new ValidatedContext(tool, pair.getT1(), analysisModel, imageModel, pair.getT2()));
                });
    }

    /**
     * 批量签发作品摘要列表中涉及的媒体预览与封面地址。
     *
     * @param rows List<JobSummaryRow> 任务摘要行列表
     * @return Mono<List<JobSummary>> 已签名摘要列表
     */
    public Mono<List<JobSummary>> signJobSummaries(List<JobSummaryRow> rows) {
        if (rows.isEmpty()) return Mono.just(List.of());
        Set<String> mediaKeys = new LinkedHashSet<>();
        Set<String> coverVideoKeys = new LinkedHashSet<>();
        for (JobSummaryRow row : rows) {
            if (row.inputs() != null && StringUtils.hasText(row.inputs().sourceVideoKey())) {
                mediaKeys.add(row.inputs().sourceVideoKey());
                coverVideoKeys.add(row.inputs().sourceVideoKey());
            }
            if (row.resultData() != null) {
                if (StringUtils.hasText(row.resultData().storageKey())) mediaKeys.add(row.resultData().storageKey());
                if (StringUtils.hasText(row.resultData().coverStorageKey())) mediaKeys.add(row.resultData().coverStorageKey());
            }
        }
        return Mono.zip(
                media.batchMediaAccess(new ArrayList<>(mediaKeys)),
                media.batchVideoCoverAccess(new ArrayList<>(coverVideoKeys)))
                .map(pair -> {
                    Map<String, String> urls = toUrlMap(pair.getT1().items());
                    Map<String, String> videoCovers = toUrlMap(pair.getT2().items());
                    return rows.stream().map(row -> {
                        String sourceKey = row.inputs() == null ? null : row.inputs().sourceVideoKey();
                        String resultKey = row.resultData() == null ? null : row.resultData().storageKey();
                        String resultCoverKey = row.resultData() == null ? null : row.resultData().coverStorageKey();
                        return new JobSummary(
                                row.id(), row.toolKey(), row.status(), row.progress(),
                                row.pauseAtCheckpoints(), row.audioStrategy(),
                                sourceKey, urls.get(sourceKey), videoCovers.get(sourceKey),
                                urls.get(resultKey), urls.get(resultCoverKey), resultKey,
                                row.shotCount(), row.completedShots(), row.errorMessage(),
                                row.createdAt(), row.updatedAt(),
                                row.templateId(), row.templateTitle());
                    }).toList();
                });
    }

    private Mono<JobDetail> buildSignedDetail(JobRow job, List<ShotRow> shots) {
        Set<String> keys = new LinkedHashSet<>();
        CloneInput input = job.inputs();
        if (input != null) {
            if (StringUtils.hasText(input.sourceVideoKey())) keys.add(input.sourceVideoKey());
            if (input.characterKeys() != null) keys.addAll(input.characterKeys());
            if (input.productKeys() != null) keys.addAll(input.productKeys());
        }
        if (job.resultData() != null) {
            if (StringUtils.hasText(job.resultData().storageKey())) keys.add(job.resultData().storageKey());
            if (StringUtils.hasText(job.resultData().coverStorageKey())) keys.add(job.resultData().coverStorageKey());
        }
        for (ShotRow shot : shots) {
            if (StringUtils.hasText(shot.sourceFrameKey())) keys.add(shot.sourceFrameKey());
            if (StringUtils.hasText(shot.sourceClipKey())) keys.add(shot.sourceClipKey());
            if (StringUtils.hasText(shot.contactSheetKey())) keys.add(shot.contactSheetKey());
            if (StringUtils.hasText(shot.frameStorageKey())) keys.add(shot.frameStorageKey());
            if (StringUtils.hasText(shot.videoStorageKey())) keys.add(shot.videoStorageKey());
        }
        return media.batchMediaAccess(new ArrayList<>(keys)).map(resp -> {
            Map<String, String> urls = toUrlMap(resp.items());
            String sourceVideoUrl = input == null ? null : urls.get(input.sourceVideoKey());
            List<String> characterUrls = input == null || input.characterKeys() == null ? List.of()
                    : input.characterKeys().stream().map(k -> urls.getOrDefault(k, "")).filter(StringUtils::hasText).toList();
            List<String> productUrls = input == null || input.productKeys() == null ? List.of()
                    : input.productKeys().stream().map(k -> urls.getOrDefault(k, "")).filter(StringUtils::hasText).toList();
            ResultData rawResult = job.resultData();
            ResultData signedResult = rawResult == null ? null : new ResultData(
                    rawResult.storageKey(),
                    urls.get(rawResult.storageKey()),
                    rawResult.width(),
                    rawResult.height(),
                    rawResult.durationMs(),
                    rawResult.coverStorageKey(),
                    urls.get(rawResult.coverStorageKey()),
                    rawResult.videoTrackMode(),
                    rawResult.audioStrategy());
            List<ShotView> shotViews = shots.stream().map(s -> new ShotView(
                    s.shotIndex(), s.startMs(), s.endMs(), s.durationSeconds(),
                    s.sourceFrameKey(), urls.get(s.sourceFrameKey()),
                    s.sourceClipKey(), urls.get(s.sourceClipKey()),
                    s.contactSheetKey(), urls.get(s.contactSheetKey()),
                    s.overlayData() == null ? new JSONObject() : s.overlayData(),
                    s.scriptData(),
                    s.frameTaskId(), s.frameStorageKey(), urls.get(s.frameStorageKey()), s.frameAttempt(),
                    s.videoTaskId(), s.videoStorageKey(), urls.get(s.videoStorageKey()), s.videoMode(), s.videoAttempt(),
                    s.status(), s.errorMessage())).toList();
            return new JobDetail(
                    job.id(), job.toolKey(), job.status(), job.progress(),
                    job.pauseAtCheckpoints(), job.audioStrategy(),
                    input, sourceVideoUrl, characterUrls, productUrls,
                    job.anchorShotIndex(), job.compositionVersion(), job.compositionSpec(),
                    job.analysisSummary(), signedResult, shotViews,
                    job.errorMessage(), job.createdAt(), job.updatedAt(),
                    job.templateId(), job.templateTitle());
        });
    }

    private Mono<Template> prepareCover(Template template) {
        String url = template.coverUrl();
        if (url == null || url.isBlank() || url.startsWith("/")) {
            return Mono.just(template);
        }
        String clean = url.split("[?#]", 2)[0];
        return access.signOwnedPreviewUrl(clean)
                .switchIfEmpty(Mono.error(invalid("请上传有效的模板封面")))
                .map(ignored -> new Template(template.key(), template.name(), template.instruction(),
                        template.category(), template.description(), clean));
    }

    private Mono<UploadedMediaResponse> requireOwnedImage(String key, String label) {
        return media.getMediaInfo(key)
                .switchIfEmpty(Mono.error(invalid(label + "不存在或已清理")))
                .doOnNext(info -> {
                    if (info.mimeType() == null || !info.mimeType().startsWith("image/")) {
                        throw invalid(label + "必须是图片素材");
                    }
                });
    }

    private Mono<UploadedMediaResponse> requireOwnedVideo(String key) {
        return media.getMediaInfo(key)
                .switchIfEmpty(Mono.error(invalid("原参考视频不存在或已清理")))
                .doOnNext(info -> {
                    if (info.mimeType() == null || !info.mimeType().startsWith("video/")) {
                        throw invalid("请选择有效的视频素材作为原视频");
                    }
                });
    }

    private Mono<Void> requireAdmin() {
        return Mono.zip(users.currentUser(), TeamScope.current())
                .filter(pair -> "admin".equals(pair.getT1().role()) && pair.getT2().teamId() == 0)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "仅平台管理员可管理爆款复刻配置")))
                .then();
    }

    private record Owner(long teamId, long userId) {}

    private Mono<Owner> owner() {
        return Mono.zip(TeamScope.current(), users.currentUserId())
                .map(pair -> new Owner(pair.getT1().teamId(), pair.getT2()));
    }

    private static boolean isDirectClone(CloneInput input) {
        return input != null && "direct".equals(input.cloneMode());
    }

    private Mono<Void> validatePreparedShots(List<PreparedShot> preparedShots) {
        if (preparedShots == null || preparedShots.isEmpty()) {
            return Mono.empty();
        }
        return Flux.fromIterable(preparedShots)
                .concatMap(shot -> {
                    if (shot.startMs() >= shot.endMs()) {
                        return Mono.error(invalid("镜头 " + shot.shotIndex() + " 起止时间无效"));
                    }
                    Mono<Void> checkFrame = requireOwnedImage(shot.frameStorageKey(),
                            "镜头 " + shot.shotIndex() + " 首帧图").then();
                    Mono<Void> checkSheet = StringUtils.hasText(shot.contactSheetStorageKey())
                            ? requireOwnedImage(shot.contactSheetStorageKey(),
                                    "镜头 " + shot.shotIndex() + " 关键帧网格图").then()
                            : Mono.empty();
                    Mono<Void> checkClip = StringUtils.hasText(shot.clipStorageKey())
                            ? media.getMediaInfo(shot.clipStorageKey())
                                    .switchIfEmpty(Mono.error(invalid("镜头 " + shot.shotIndex() + " 参考片段不存在或已清理")))
                                    .doOnNext(info -> {
                                        if (info.mimeType() == null || !info.mimeType().startsWith("video/")) {
                                            throw invalid("镜头 " + shot.shotIndex() + " 参考片段必须是视频素材");
                                        }
                                    }).then()
                            : Mono.empty();
                    return checkFrame.then(checkSheet).then(checkClip);
                })
                .then();
    }

    private static List<Integer> resolveQuoteShotDurations(CloneInput input, UploadedMediaResponse sourceVideo,
                                                           ToolSettings settings, int maxShotDurationSec,
                                                           AiTaskService.VideoCloneModelProfile profile) {
        boolean useRef = profile.supportsReferenceToVideo();
        int minSec = useRef ? profile.referenceMinSeconds() : profile.imageMinSeconds();
        int maxSec = useRef ? profile.referenceMaxSeconds() : profile.imageMaxSeconds();
        if (input.preparedShots() != null && !input.preparedShots().isEmpty()) {
            return input.preparedShots().stream()
                    .map(s -> Math.max(minSec, Math.min(maxSec, s.durationSeconds())))
                    .toList();
        }
        if (input.estimatedSegments() != null && !input.estimatedSegments().isEmpty()) {
            return input.estimatedSegments().stream()
                    .map(s -> Math.max(minSec, Math.min(maxSec, s.durationSeconds())))
                    .toList();
        }
        int count = estimateShotCount(sourceVideo, settings, maxShotDurationSec);
        int perShot = estimatePerShotDuration(sourceVideo, count, profile);
        return java.util.Collections.nCopies(count, perShot);
    }

    private static int estimateShotCount(UploadedMediaResponse sourceVideo, ToolSettings settings, int maxShotDurationSec) {
        if (settings.maxShots() <= 1) return 1;
        long durationMs = sourceVideo.durationMs() == null ? 10000L : sourceVideo.durationMs();
        long unitMs = Math.max(4, maxShotDurationSec) * 1000L;
        if (durationMs <= unitMs) return 1;
        int approx = (int) Math.ceil((double) durationMs / unitMs);
        return Math.max(1, Math.min(settings.maxShots(), approx));
    }

    private static int estimatePerShotDuration(UploadedMediaResponse sourceVideo, int shots,
                                               AiTaskService.VideoCloneModelProfile profile) {
        long durationMs = sourceVideo.durationMs() == null ? 5000L : sourceVideo.durationMs();
        int avgSec = Math.max(4, (int) Math.round(durationMs / 1000.0 / Math.max(1, shots)));
        boolean useRef = profile.supportsReferenceToVideo();
        int minSec = useRef ? profile.referenceMinSeconds() : profile.imageMinSeconds();
        int maxSec = useRef ? profile.referenceMaxSeconds() : profile.imageMaxSeconds();
        return Math.max(minSec, Math.min(maxSec, avgSec));
    }

    private static Map<String, String> toUrlMap(List<MediaAccessItem> items) {
        Map<String, String> map = new LinkedHashMap<>();
        if (items != null) {
            for (MediaAccessItem item : items) {
                if (item != null && StringUtils.hasText(item.storageKey()) && StringUtils.hasText(item.url())) {
                    map.put(item.storageKey(), item.url());
                }
            }
        }
        return map;
    }

    private static String firstNonEmpty(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary.trim() : (fallback == null ? "" : fallback.trim());
    }

    private static BusinessException invalid(String message) {
        return new BusinessException(ErrorCode.PARAM_INVALID, message);
    }
}
