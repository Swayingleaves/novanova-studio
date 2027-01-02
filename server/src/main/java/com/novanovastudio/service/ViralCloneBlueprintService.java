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
import com.novanovastudio.dto.PersistenceDtos.ObjectStorageConfig;
import com.novanovastudio.dto.ViralCloneBlueprintDtos.*;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.JobSummary;
import com.novanovastudio.dto.ViralCloneDtos.ResultData;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ViralCloneBlueprintRepository;
import com.novanovastudio.repository.ViralCloneBlueprintRepository.BatchRow;
import com.novanovastudio.repository.ViralCloneBlueprintRepository.BlueprintRow;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.JobSummaryRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.ViralCloneJobQueue;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻蓝图（Blueprint）与批量变体（Batch）核心业务服务：
 * - 负责从已拆解任务沉淀蓝图并固化物理媒体坐标（受 StorageReferenceRepository 全局保护）；
 * - 官方/团队共享蓝图派单时通过 metadata.sharedCopyRef=true 创建轻量只读引用，零拷贝、零越权；
 * - 批量派单具备批次原子幂等、积分余额门禁与单用户并发限流。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 18:25:00
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class ViralCloneBlueprintService {

    private final ViralCloneBlueprintRepository blueprintRepository;
    private final ViralCloneRepository cloneRepository;
    private final PersistenceRepository persistenceRepository;
    private final ObjectStorageConfigService storageConfigService;
    private final MediaAccessService mediaAccessService;
    private final CreditRepository creditRepository;
    private final AiTaskService aiTaskService;
    private final ViralCloneService viralCloneService;
    private final ViralCloneJobQueue jobQueue;
    private final CurrentUserProvider currentUserProvider;
    private final TransactionalOperator transactions;

    private record Owner(long teamId, long userId, boolean isAdmin) {}

    private Mono<Owner> owner() {
        return Mono.zip(TeamScope.current(), currentUserProvider.currentUser())
                .map(pair -> new Owner(
                        pair.getT1().teamId(),
                        pair.getT2().id(),
                        "admin".equals(pair.getT2().role()) && pair.getT1().teamId() == 0));
    }

    /**
     * 将当前用户已拆解完成的复刻任务沉淀为可复用的爆款蓝图。
     *
     * @param request CreateBlueprintFromJobRequest 创建蓝图请求
     * @return Mono<BlueprintView> 已创建的蓝图视图
     */
    public Mono<BlueprintView> createBlueprintFromJob(CreateBlueprintFromJobRequest request) {
        return owner().flatMap(o -> {
            String scope = StringUtils.hasText(request.scope()) ? request.scope() : "personal";
            if ("official".equals(scope) && !o.isAdmin()) {
                return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "仅平台管理员可发布官方爆款蓝图"));
            }
            return cloneRepository.findOwnedJob(o.teamId(), o.userId(), request.jobId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "源复刻任务不存在或无权访问")))
                    .flatMap(job -> {
                        if (job.templateId() != null) {
                            return Mono.error(invalid("官方复刻模板生成的任务不支持沉淀为爆款蓝图"));
                        }
                        return cloneRepository.listShots(job.id()).collectList().flatMap(shots -> {
                        if (shots.isEmpty()) {
                            return Mono.error(invalid("该任务尚未完成分镜拆解，无法沉淀为蓝图"));
                        }
                        if (job.inputs() == null || !StringUtils.hasText(job.inputs().sourceVideoKey())) {
                            return Mono.error(invalid("源任务缺少原参考视频信息"));
                        }
                        return collectMediaObjects(o.userId(), job, shots).flatMap(mediaObjects -> {
                            List<BlueprintShotSpec> shotSpecs = shots.stream()
                                    .map(s -> new BlueprintShotSpec(
                                            s.shotIndex(), s.startMs(), s.endMs(), s.durationSeconds(),
                                            s.sourceFrameKey(), s.contactSheetKey(), s.sourceClipKey(),
                                            s.scriptData(),
                                            s.overlayData() == null ? new JSONObject() : s.overlayData()))
                                    .toList();
                            BlueprintSlots slots = new BlueprintSlots(true, true, true);
                            BlueprintSpec spec = new BlueprintSpec(
                                    job.analysisSummary(),
                                    slots,
                                    shotSpecs,
                                    job.compositionSpec() == null ? new JSONObject() : job.compositionSpec(),
                                    job.audioStrategy(),
                                    mediaObjects);
                            String coverKey = job.resultData() != null && StringUtils.hasText(job.resultData().coverStorageKey())
                                    ? job.resultData().coverStorageKey()
                                    : shots.getFirst().frameStorageKey() != null
                                            ? shots.getFirst().frameStorageKey()
                                            : shots.getFirst().sourceFrameKey();
                            int durationMs = job.inputs().sourceDurationMs() != null
                                    ? job.inputs().sourceDurationMs().intValue()
                                    : shots.getLast().endMs();
                            UUID id = UUID.randomUUID();
                            long targetTeamId = "official".equals(scope) ? 0L : o.teamId();
                            BlueprintRow row = new BlueprintRow(
                                    id, targetTeamId, o.userId(), 1L, scope,
                                    request.title().trim(),
                                    request.category() == null ? "" : request.category().trim(),
                                    job.toolKey(), coverKey, job.inputs().sourceVideoKey(),
                                    durationMs, shots.size(), spec, 0, "active", null, null);
                            return blueprintRepository.insertBlueprint(row)
                                    .doOnNext(ignored -> log.info("创建爆款复刻蓝图成功: id={}, scope={}, shots={}",
                                            id, scope, shots.size()))
                                    .then(toSignedBlueprintView(row, o));
                        });
                        });
                    });
        });
    }

    /**
     * 列出当前用户可访问的爆款蓝图（官方广场 + 本团队共享 + 个人私有）。
     *
     * @param scopeFilter String 范围筛选（空串全部 / personal / team / official）
     * @param category    String 分类筛选
     * @return Mono<List<BlueprintView>> 蓝图列表
     */
    public Mono<List<BlueprintView>> listBlueprints(String scopeFilter, String category) {
        return owner().flatMap(o -> blueprintRepository
                .listAccessibleBlueprints(o.teamId(), o.userId(), scopeFilter, category)
                .concatMap(row -> toSignedBlueprintView(row, o))
                .collectList());
    }

    /**
     * 读取单个可访问蓝图详情。
     *
     * @param blueprintId UUID 蓝图标识
     * @return Mono<BlueprintView> 蓝图详情
     */
    public Mono<BlueprintView> getBlueprint(UUID blueprintId) {
        return owner().flatMap(o -> requireAccessibleBlueprint(blueprintId, o)
                .flatMap(row -> toSignedBlueprintView(row, o)));
    }

    /**
     * 软删除指定蓝图（不影响已派生任务与运行中批次）。
     *
     * @param request DeleteBlueprintRequest 删除请求
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> deleteBlueprint(DeleteBlueprintRequest request) {
        return owner().flatMap(o -> blueprintRepository.softDeleteBlueprint(
                        request.blueprintId(), o.teamId(), o.userId(), o.isAdmin())
                .filter(rows -> rows > 0)
                .switchIfEmpty(Mono.error(invalid("蓝图不存在或无权删除"))));
    }

    /**
     * 提交批量变体前估算单条与全批次预估积分，并校验钱包可用余额。
     *
     * @param request QuoteBatchRequest 批量报价请求
     * @return Mono<BatchQuoteResponse> 报价与余额校验结果
     */
    public Mono<BatchQuoteResponse> quoteBatchFromBlueprint(QuoteBatchRequest request) {
        int count = Math.max(1, Math.min(10, request.variantCount()));
        return owner().flatMap(o -> requireAccessibleBlueprint(request.blueprintId(), o)
                .flatMap(bp -> cloneRepository.tool(bp.toolKey())
                        .switchIfEmpty(Mono.error(invalid("蓝图关联的复刻模式配置不存在")))
                        .flatMap(tool -> estimatePerVariantCredits(tool, bp, request.imageModel(),
                                request.videoModel(), request.resolution(),
                                request.imageQuality(), request.imageResolution())
                                .zipWith(creditRepository.getCreditBalance(o.userId()).defaultIfEmpty(BigDecimal.ZERO))
                                .map(pair -> {
                                    BigDecimal per = CreditAmounts.of(pair.getT1());
                                    BigDecimal total = CreditAmounts.multiply(per, count);
                                    BigDecimal balance = CreditAmounts.of(pair.getT2());
                                    return new BatchQuoteResponse(
                                            per, total, balance, balance.compareTo(total) >= 0,
                                            count, bp.shotCount());
                                }))));
    }

    /**
     * 基于爆款蓝图一键批量派生 1~10 组变体任务（跳过拆解，共享蓝图跨用户 zero-copy 引用，单用户并发限流）。
     *
     * @param request CreateBatchFromBlueprintRequest 批量建单请求
     * @return Mono<BatchView> 已创建的批次详情
     */
    public Mono<BatchView> createBatchFromBlueprint(CreateBatchFromBlueprintRequest request) {
        return owner().flatMap(o -> blueprintRepository.findExistingBatchId(o.teamId(), o.userId(), request.requestId())
                .flatMap(existingId -> getBatch(existingId))
                .switchIfEmpty(Mono.defer(() -> requireAccessibleBlueprint(request.blueprintId(), o)
                        .flatMap(bp -> cloneRepository.tool(bp.toolKey())
                                .switchIfEmpty(Mono.error(invalid("蓝图关联的复刻模式配置不存在")))
                                .flatMap(tool -> checkBatchBalanceGate(o, tool, bp, request)
                                        .then(materializeSharedMediaForUser(o.userId(), bp))
                                        .flatMap(keyMap -> createBatchAndJobs(o, tool, bp, request, keyMap))))))
                .onErrorResume(DuplicateKeyException.class, ex ->
                        blueprintRepository.findExistingBatchId(o.teamId(), o.userId(), request.requestId())
                                .flatMap(this::getBatch)));
    }

    /**
     * 列出当前用户的近期批量变体批次。
     *
     * @return Mono<List<BatchView>> 批次列表
     */
    public Mono<List<BatchView>> listBatches() {
        return owner().flatMap(o -> blueprintRepository.listOwnedBatches(o.teamId(), o.userId())
                .concatMap(row -> buildBatchView(o, row))
                .collectList());
    }

    /**
     * 读取单个批次详情及全部子任务摘要。
     *
     * @param batchId UUID 批次标识
     * @return Mono<BatchView> 批次详情
     */
    public Mono<BatchView> getBatch(UUID batchId) {
        return owner().flatMap(o -> blueprintRepository.findOwnedBatch(o.teamId(), o.userId(), batchId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "批次不存在或无权访问")))
                .flatMap(row -> buildBatchView(o, row)));
    }

    /**
     * 一键重试批次内所有失败变体（保留已成功镜头，不重复扣费）。
     *
     * @param request BatchIdRequest 批次标识请求
     * @return Mono<BatchView> 更新后的批次详情
     */
    public Mono<BatchView> retryFailedBatchVariants(BatchIdRequest request) {
        return owner().flatMap(o -> blueprintRepository.findOwnedBatch(o.teamId(), o.userId(), request.batchId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "批次不存在或无权访问")))
                .flatMap(batch -> cloneRepository.listBatchJobs(o.teamId(), o.userId(), batch.id())
                        .filter(j -> "failed".equals(j.status()))
                        .concatMap(j -> viralCloneService.retryFailedShots(
                                new com.novanovastudio.dto.ViralCloneDtos.RetryFailedShotsRequest(j.id()))
                                .onErrorResume(err -> Mono.empty()))
                        .then(blueprintRepository.refreshBatchStatus(batch.id()))
                        .then(buildBatchView(o, batch))));
    }

    /**
     * 一键停止批次内所有未完成的变体任务。
     *
     * @param request BatchIdRequest 批次标识请求
     * @return Mono<BatchView> 更新后的批次详情
     */
    public Mono<BatchView> cancelBatch(BatchIdRequest request) {
        return owner().flatMap(o -> blueprintRepository.findOwnedBatch(o.teamId(), o.userId(), request.batchId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "批次不存在或无权访问")))
                .flatMap(batch -> cloneRepository.listBatchJobs(o.teamId(), o.userId(), batch.id())
                        .filter(j -> !List.of("success", "canceled").contains(j.status()))
                        .concatMap(j -> viralCloneService.cancelJob(
                                new com.novanovastudio.dto.ViralCloneDtos.CancelJobRequest(j.id()))
                                .onErrorResume(err -> Mono.empty()))
                        .then(blueprintRepository.refreshBatchStatus(batch.id()))
                        .then(buildBatchView(o, batch))));
    }

    private Mono<Void> checkBatchBalanceGate(Owner o, Tool tool, BlueprintRow bp, CreateBatchFromBlueprintRequest req) {
        return estimatePerVariantCredits(tool, bp, req.imageModel(), req.videoModel(),
                req.resolution(), req.imageQuality(), req.imageResolution())
                .zipWith(creditRepository.getCreditBalance(o.userId()).defaultIfEmpty(BigDecimal.ZERO))
                .flatMap(pair -> {
                    BigDecimal total = CreditAmounts.multiply(pair.getT1(), req.variants().size());
                    BigDecimal balance = CreditAmounts.of(pair.getT2());
                    if (balance.compareTo(total) < 0) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "可用积分不足以启动整批变体：预计需要 " + total + " 积分，当前可用 " + balance + " 积分"));
                    }
                    return Mono.empty();
                });
    }

    private Mono<BigDecimal> estimatePerVariantCredits(Tool tool, BlueprintRow bp,
                                                       String imageModel, String videoModel,
                                                       String resolution, String imageQuality,
                                                       String imageResolution) {
        String imgM = firstNonEmpty(imageModel, tool.settings().defaultImageModel());
        String vidM = firstNonEmpty(videoModel, tool.settings().defaultVideoModel());
        String imgQ = firstNonEmpty(imageQuality, "medium");
        String imgR = firstNonEmpty(imageResolution, "2K");
        List<BlueprintShotSpec> shots = bp.spec() == null || bp.spec().shots() == null ? List.of() : bp.spec().shots();
        int shotCount = Math.max(1, shots.size());

        return aiTaskService.resolveVideoCloneModelProfile(vidM, resolution)
                .flatMap(profile -> {
                    CreateAiTaskRequest frameReq = new CreateAiTaskRequest(
                            AiTaskTypes.IMAGE, "蓝图变体首帧报价", imgM,
                            Map.of("size", "9:16", "count", 1, "quality", imgQ, "resolution", imgR),
                            List.of(), List.of(), AiTaskSources.VIRAL_CLONE);
                    String videoMode = profile.preferredMode();
                    boolean useRef = VideoGenerationMode.REFERENCE_TO_VIDEO.equals(videoMode);
                    AiTaskMediaReference dummyImg = new AiTaskMediaReference("q-img", "首帧", "image/png",
                            "image:q", "https://example.com/q.png",
                            useRef ? "reference_image" : "first_frame");
                    List<AiTaskMediaReference> dummyVids = useRef
                            ? List.of(new AiTaskMediaReference("q-vid", "切片", "video/mp4", "video:q", "https://example.com/q.mp4"))
                            : List.of();
                    Mono<BigDecimal> vidTotalMono = Flux.fromIterable(shots.isEmpty()
                                    ? List.of(new BlueprintShotSpec(1, 0, 5000, 5, null, null, null, null, null))
                                    : shots)
                            .concatMap(shot -> {
                                int minS = useRef ? profile.referenceMinSeconds() : profile.imageMinSeconds();
                                int maxS = useRef ? profile.referenceMaxSeconds() : profile.imageMaxSeconds();
                                int sec = Math.max(minS, Math.min(maxS, shot.durationSeconds()));
                                Map<String, Object> params = new LinkedHashMap<>();
                                params.put("size", "auto");
                                params.put("resolution", profile.resolvedResolution());
                                params.put("seconds", String.valueOf(sec));
                                String audioOut = useRef ? profile.referenceAudioOutput() : profile.imageAudioOutput();
                                if (VideoAudioSupport.SWITCHABLE.equals(audioOut)) {
                                    params.put(VideoAudioSupport.PARAMETER, true);
                                }
                                CreateAiTaskRequest vidReq = new CreateAiTaskRequest(
                                        AiTaskTypes.VIDEO, "蓝图变体视频报价", profile.model(), params,
                                        List.of(dummyImg), dummyVids, AiTaskSources.VIRAL_CLONE,
                                        null, null, videoMode, List.of());
                                return aiTaskService.quoteTaskCredits(vidReq).map(CreditAmounts::of);
                            })
                            .reduce(BigDecimal.ZERO, (a, b) -> CreditAmounts.of(a.add(b)));
                    return Mono.zip(aiTaskService.quoteTaskCredits(frameReq), vidTotalMono)
                            .map(pair -> CreditAmounts.of(CreditAmounts.multiply(pair.getT1(), shotCount).add(pair.getT2())));
                });
    }

    /**
     * 为跨用户/跨团队套用蓝图的目标用户创建轻量级只读媒体引用（sharedCopyRef=true），
     * 复用底层物理对象，零拷贝、零越权。
     */
    private Mono<Map<String, String>> materializeSharedMediaForUser(long targetUserId, BlueprintRow bp) {
        if (bp.userId() == targetUserId) {
            return Mono.just(Map.of());
        }
        List<BlueprintMediaObject> mediaObjects = bp.spec() == null || bp.spec().mediaObjects() == null
                ? List.of() : bp.spec().mediaObjects();
        if (mediaObjects.isEmpty()) {
            return Mono.just(Map.of());
        }
        List<String> storageIds = mediaObjects.stream()
                .map(BlueprintMediaObject::storageId)
                .filter(StringUtils::hasText)
                .distinct()
                .toList();
        return Flux.fromIterable(storageIds)
                .flatMap(sid -> storageConfigService.getObjectStorageForCleanup(sid)
                        .contextWrite(ctx -> ctx.put(TeamScope.SYSTEM_KEY, true))
                        .map(cfg -> Map.entry(sid, cfg)), 4)
                .collectMap(Map.Entry::getKey, Map.Entry::getValue)
                .flatMap(configMap -> Flux.fromIterable(mediaObjects)
                        .filter(m -> StringUtils.hasText(m.storageKey()) && StringUtils.hasText(m.objectKey()))
                        .concatMap(m -> {
                            ObjectStorageConfig cfg = configMap.get(m.storageId());
                            if (cfg == null) {
                                return Mono.error(invalid("蓝图媒体存储配置不可用"));
                            }
                            String kind = m.mimeType() != null && m.mimeType().startsWith("video/") ? "video" : "image";
                            String newKey = kind + ":bp-ref:" + UUID.randomUUID();
                            PersistenceRecords.MediaFileRecord rec = new PersistenceRecords.MediaFileRecord();
                            rec.setUserId(targetUserId);
                            rec.setStorageKey(newKey);
                            rec.setKind(kind);
                            rec.setObjectStorageConfigId(cfg.id());
                            rec.setObjectStorageProvider(cfg.provider());
                            rec.setObjectStorageKey(m.objectKey());
                            rec.setBucket(cfg.bucket());
                            rec.setRegion(cfg.region());
                            rec.setMimeType(m.mimeType() == null ? (kind.equals("video") ? "video/mp4" : "image/jpeg") : m.mimeType());
                            rec.setBytes(m.bytes() == null ? 0L : m.bytes());
                            rec.setWidth(m.width());
                            rec.setHeight(m.height());
                            rec.setDurationMs(m.durationMs());
                            rec.setObjectStorageUrl(null);
                            rec.setMetadata(SharedWorkCopyService.SHARED_COPY_METADATA);
                            return persistenceRepository.saveMedia(rec).thenReturn(Map.entry(m.storageKey(), newKey));
                        })
                        .collectMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    private Mono<BatchView> createBatchAndJobs(Owner o, Tool tool, BlueprintRow bp,
                                               CreateBatchFromBlueprintRequest req,
                                               Map<String, String> keyMap) {
        UUID batchId = UUID.randomUUID();
        String batchTitle = StringUtils.hasText(req.title()) ? req.title().trim() : (bp.title() + " · 批量变体");
        BatchRow batchRow = new BatchRow(batchId, o.teamId(), o.userId(), req.requestId(),
                bp.id(), bp.title(), batchTitle, req.variants().size(), "running", null, null);
        String remappedSourceVideo = keyMap.getOrDefault(bp.sourceVideoKey(), bp.sourceVideoKey());
        List<BlueprintShotSpec> bpShots = bp.spec() == null || bp.spec().shots() == null ? List.of() : bp.spec().shots();
        JSONObject defaultComp = bp.spec() != null && bp.spec().defaultComposition() != null
                ? bp.spec().defaultComposition() : new JSONObject();

        return cloneRepository.countActiveJobsForUser(o.teamId(), o.userId()).flatMap(currentActive -> {
            int immediateSlots = Math.max(0, ViralCloneJobQueue.MAX_ACTIVE_PER_USER - currentActive.intValue());
            List<String> toEnqueue = new ArrayList<>();
            List<Mono<Void>> jobInserts = new ArrayList<>();

            for (int i = 0; i < req.variants().size(); i++) {
                BatchVariantItem v = req.variants().get(i);
                String jobId = UUID.randomUUID().toString();
                UUID childReqId = UUID.nameUUIDFromBytes((req.requestId() + ":" + i).getBytes(StandardCharsets.UTF_8));
                boolean runNow = i < immediateSlots;
                if (runNow) toEnqueue.add(jobId);
                String audio = firstNonEmpty(v.audioStrategy(),
                        bp.spec() != null ? bp.spec().defaultAudioStrategy() : "native");
                CloneInput input = new CloneInput(
                        bp.toolKey(), tool.version(), req.templateKey(), remappedSourceVideo,
                        v.characterKeys(), v.personaId(), v.personaSnapshot(),
                        v.productKeys(), v.productId(), v.productDetails(),
                        req.aspectRatio(), req.resolution(),
                        firstNonEmpty(req.imageModel(), tool.settings().defaultImageModel()),
                        firstNonEmpty(req.videoModel(), tool.settings().defaultVideoModel()),
                        v.notes() == null ? "" : v.notes().trim(),
                        audio, false,
                        firstNonEmpty(req.imageQuality(), "medium"),
                        firstNonEmpty(req.imageResolution(), "2K"),
                        15, "storyboard",
                        null, null, (long) bp.durationMs(), List.of(), List.of(), false);
                JobRow jobRow = new JobRow(
                        jobId, o.teamId(), o.userId(), null, childReqId,
                        bp.toolKey(), runNow ? "pending" : "batchQueued",
                        false, audio, input, null, 1, 0, List.of(),
                        1, new JSONObject(defaultComp), bp.id(), batchId,
                        bp.spec() != null ? bp.spec().summary() : new com.novanovastudio.dto.ViralCloneDtos.AnalysisSummary("", "", "", "", bpShots.size(), 1),
                        new ResultData(null, null, null, null, null, null, null, null, audio),
                        runNow ? 15 : 0, "", null, null);

                List<ShotRow> seededShots = bpShots.stream()
                        .map(s -> new ShotRow(
                                jobId, s.shotIndex(), s.startMs(), s.endMs(), s.durationSeconds(),
                                remapKey(keyMap, s.sourceFrameKey()),
                                remapKey(keyMap, s.sourceClipKey()),
                                remapKey(keyMap, s.contactSheetKey()),
                                s.defaultOverlay() == null ? new JSONObject() : new JSONObject(s.defaultOverlay()),
                                s.scriptTemplate() == null ? new ShotScriptData("", "", "", "", "", "") : s.scriptTemplate(),
                                null, null, 0, null, null, null, 0, "pending", ""))
                        .toList();
                jobInserts.add(cloneRepository.insertJob(jobRow)
                        .then(cloneRepository.replaceShots(jobId, seededShots)));
            }

            return blueprintRepository.insertBatch(batchRow)
                    .thenMany(Flux.concat(jobInserts))
                    .then(blueprintRepository.incrementUseCount(bp.id()))
                    .as(transactions::transactional)
                    .thenMany(Flux.fromIterable(toEnqueue).concatMap(jobQueue::enqueue))
                    .then(getBatch(batchId))
                    .doOnSuccess(ignored -> log.info("创建批量变体批次成功: batchId={}, blueprintId={}, total={}, immediate={}",
                            batchId, bp.id(), req.variants().size(), toEnqueue.size()));
        });
    }

    private Mono<List<BlueprintMediaObject>> collectMediaObjects(long userId, JobRow job, List<ShotRow> shots) {
        Map<String, BlueprintMediaObject> map = new LinkedHashMap<>();
        List<Mono<BlueprintMediaObject>> lookups = new ArrayList<>();
        lookups.add(lookupCoord(userId, "sourceVideo", null, job.inputs().sourceVideoKey()));
        if (job.resultData() != null && StringUtils.hasText(job.resultData().coverStorageKey())) {
            lookups.add(lookupCoord(userId, "cover", null, job.resultData().coverStorageKey()));
        }
        for (ShotRow s : shots) {
            if (StringUtils.hasText(s.sourceFrameKey())) lookups.add(lookupCoord(userId, "sourceFrame", s.shotIndex(), s.sourceFrameKey()));
            if (StringUtils.hasText(s.contactSheetKey())) lookups.add(lookupCoord(userId, "contactSheet", s.shotIndex(), s.contactSheetKey()));
            if (StringUtils.hasText(s.sourceClipKey())) lookups.add(lookupCoord(userId, "sourceClip", s.shotIndex(), s.sourceClipKey()));
        }
        return Flux.concat(lookups)
                .filter(m -> m != null && StringUtils.hasText(m.storageKey()))
                .doOnNext(m -> map.putIfAbsent(m.storageKey(), m))
                .then(Mono.fromSupplier(() -> new ArrayList<>(map.values())));
    }

    private Mono<BlueprintMediaObject> lookupCoord(long userId, String role, Integer shotIndex, String storageKey) {
        return persistenceRepository.getMedia(userId, storageKey)
                .filter(rec -> StringUtils.hasText(rec.getObjectStorageConfigId()) && StringUtils.hasText(rec.getObjectStorageKey()))
                .map(rec -> new BlueprintMediaObject(
                        role, shotIndex, rec.getStorageKey(), rec.getObjectStorageConfigId(),
                        rec.getObjectStorageKey(), rec.getMimeType(), rec.getBytes(),
                        rec.getWidth(), rec.getHeight(), rec.getDurationMs()))
                .onErrorResume(err -> Mono.empty());
    }

    private Mono<BlueprintRow> requireAccessibleBlueprint(UUID blueprintId, Owner o) {
        return blueprintRepository.findBlueprint(blueprintId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "爆款蓝图不存在或已下架")))
                .flatMap(bp -> {
                    boolean ok = "official".equals(bp.scope())
                            || ("team".equals(bp.scope()) && bp.teamId() == o.teamId())
                            || ("personal".equals(bp.scope()) && bp.teamId() == o.teamId() && bp.userId() == o.userId());
                    if (!ok || !"active".equals(bp.status())) {
                        return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "无权访问该爆款蓝图"));
                    }
                    return Mono.just(bp);
                });
    }

    private Mono<BlueprintView> toSignedBlueprintView(BlueprintRow row, Owner o) {
        Map<String, BlueprintMediaObject> byKey = new HashMap<>();
        if (row.spec() != null && row.spec().mediaObjects() != null) {
            for (BlueprintMediaObject m : row.spec().mediaObjects()) {
                if (m != null && StringUtils.hasText(m.storageKey())) byKey.put(m.storageKey(), m);
            }
        }
        Mono<String> coverUrlMono = signBlueprintMedia(byKey.get(row.coverStorageKey()), MediaAccessService.Purpose.CARD_COVER);
        Mono<String> videoUrlMono = signBlueprintMedia(byKey.get(row.sourceVideoKey()), MediaAccessService.Purpose.PREVIEW);
        return Mono.zip(coverUrlMono, videoUrlMono).map(pair -> new BlueprintView(
                row.id(), row.scope(), row.title(), row.category(), row.toolKey(),
                pair.getT1().isEmpty() ? null : pair.getT1(),
                pair.getT2().isEmpty() ? null : pair.getT2(),
                row.durationMs(), row.shotCount(), row.useCount(), row.status(),
                row.spec(), row.userId() == o.userId(), row.createdAt(), row.updatedAt()));
    }

    private Mono<String> signBlueprintMedia(BlueprintMediaObject m, MediaAccessService.Purpose purpose) {
        if (m == null || !StringUtils.hasText(m.storageId()) || !StringUtils.hasText(m.objectKey())) {
            return Mono.just("");
        }
        return mediaAccessService.signObject(m.storageId(), m.objectKey(), m.role(), m.mimeType(), purpose, false)
                .map(MediaAccessService.Access::url)
                .defaultIfEmpty("")
                .onErrorReturn("");
    }

    private Mono<BatchView> buildBatchView(Owner o, BatchRow row) {
        return cloneRepository.listBatchJobs(o.teamId(), o.userId(), row.id()).collectList()
                .flatMap(jobRows -> viralCloneService.signJobSummaries(jobRows).map(summaries -> {
                    int ok = 0;
                    int fail = 0;
                    int run = 0;
                    for (JobSummary s : summaries) {
                        if ("success".equals(s.status())) ok++;
                        else if ("failed".equals(s.status())) fail++;
                        else if (!"canceled".equals(s.status())) run++;
                    }
                    return new BatchView(row.id(), row.blueprintId(), row.blueprintTitle(),
                            row.title(), row.totalCount(), ok, fail, run,
                            row.status(), summaries, row.createdAt(), row.updatedAt());
                }));
    }

    private static String remapKey(Map<String, String> keyMap, String original) {
        if (!StringUtils.hasText(original)) return null;
        return keyMap.getOrDefault(original, original);
    }

    private static String firstNonEmpty(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary.trim() : (fallback == null ? "" : fallback.trim());
    }

    private static BusinessException invalid(String message) {
        return new BusinessException(ErrorCode.PARAM_INVALID, message);
    }
}
