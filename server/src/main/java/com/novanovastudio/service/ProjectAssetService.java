package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.firstNonEmpty;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentActivityService;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * @title        ProjectAssetService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  画布项目、素材与生成记录持久化服务。
 * @createTime   2026-12-25 00:00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ProjectAssetService {

    /** 生成记录标题最大长度 */
    private static final int GENERATION_LOG_TITLE_MAX_LENGTH = 100;

    /** 生成记录每页最多返回15条。 */
    private static final int GENERATION_LOG_PAGE_SIZE = 15;

    /** 生成记录空闲状态 */
    private static final String GENERATION_STATUS_IDLE = "idle";

    /** 生成记录运行状态 */
    private static final String GENERATION_STATUS_RUNNING = "running";

    /** 生成记录成功状态 */
    private static final String GENERATION_STATUS_SUCCESS = "success";

    /** 生成记录失败状态 */
    private static final String GENERATION_STATUS_FAILED = "failed";

    /** 业务仓储 */
    private final PersistenceRepository repository;

    /** 刷新个人复制画布的私有媒体授权，不影响其他媒体。 */
    private final SharedCopyMediaAccessService sharedCopyMediaAccessService;

    /** Agent执行活动服务 */
    private final AgentActivityService agentActivityService;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 媒体持久化服务。 */
    private final PersistenceService persistenceService;

    /**
     * 查询画布项目列表
     *
     * @return Mono<List<JSONObject>> 画布项目列表
     */
    public Mono<List<JSONObject>> listProjects() {
        // 只读取当前用户自己的画布项目，并将数据库JSON字符串还原为节点。
        return currentUserProvider.currentUserId()
                .flatMapMany(userId -> repository.listProjects(userId)
                        .concatMap(record -> sharedCopyMediaAccessService.document(userId, PersistenceSupport.parseJson(record.getData()))
                                .flatMap(document -> mediaAccessService.signJson(document, MediaAccessService.Purpose.PREVIEW))
                                .map(document -> injectProjectRevision(document, record.getRevision()))))
                .collectList();
    }

    /**
     * 查询画布项目详情
     *
     * @param id String 项目ID
     * @return Mono<JSONObject> 画布项目
     */
    public Mono<JSONObject> getProject(String id) {
        // 查询时同时限定用户ID和项目ID，避免跨用户读取。
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getProject(userId, id)
                        .flatMap(record -> sharedCopyMediaAccessService.document(userId, PersistenceSupport.parseJson(record.getData()))
                                .flatMap(document -> mediaAccessService.signJson(document, MediaAccessService.Purpose.PREVIEW))
                                .map(document -> injectProjectRevision(document, record.getRevision()))))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.canvasNotFound"))));
    }

    /**
     * 保存画布项目（兼容仅需完成信号的内部调用方）。
     *
     * @param project JSONObject 画布项目JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveProject(JSONObject project) {
        return saveProjectWithRevision(project).then();
    }

    /**
     * 保存画布项目并返回最新修订版本号，拒绝旧版本覆盖与已删除画布迟到保存。
     *
     * @param project JSONObject 画布项目JSON
     * @return Mono<Long> 保存后的修订版本号
     */
    public Mono<Long> saveProjectWithRevision(JSONObject project) {
        // 画布项目元数据统一从 identity 分组读取，按是否携带版本号分流新建与乐观锁更新。
        SnapshotMetadata metadata = parseCanvasProjectMetadata(project);
        JSONObject identity = project.getJSONObject("identity");
        Long expectedRevision = identity == null ? null : identity.getLong("revision");
        if (expectedRevision != null && expectedRevision < 1L) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "画布版本号无效"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> {
            PersistenceRecords.SnapshotRecord record = new PersistenceRecords.SnapshotRecord();
            record.setId(metadata.id());
            record.setUserId(userId);
            record.setTitle(metadata.title());
            record.setData(PersistenceSupport.toJson(project));
            return repository.findProjectData(userId, metadata.id()).defaultIfEmpty("")
                    .flatMap(previous -> saveProjectWithOptimisticLock(userId, record, expectedRevision)
                            .flatMap(newRevision -> releaseRemovedMedia(userId, previous, record.getData()).thenReturn(newRevision)));
        });
    }

    /**
     * 执行新建或乐观锁更新，未命中时区分已删除与版本冲突。
     *
     * @param userId Long 用户ID
     * @param record SnapshotRecord 画布项目记录
     * @param expectedRevision Long 期望修订版本号，为空表示首次新建
     * @return Mono<Long> 最新修订版本号
     */
    private Mono<Long> saveProjectWithOptimisticLock(Long userId, PersistenceRecords.SnapshotRecord record, Long expectedRevision) {
        Mono<Long> writeOperation = expectedRevision == null
                ? repository.insertProjectIfAbsent(record)
                : repository.updateProjectWithRevision(record, expectedRevision);
        return writeOperation.switchIfEmpty(Mono.defer(() -> resolveCanvasSaveConflict(userId, record.getId(), expectedRevision == null)));
    }

    /**
     * 查询画布当前状态并返回准确的冲突或已删除异常。
     *
     * @param userId Long 用户ID
     * @param projectId String 画布项目ID
     * @param creating boolean 是否为新建操作
     * @return Mono<Long> 总是返回错误信号
     */
    private Mono<Long> resolveCanvasSaveConflict(Long userId, String projectId, boolean creating) {
        return repository.findProjectState(userId, projectId)
                .flatMap(state -> {
                    if (state.status() != null && state.status() == 0) {
                        return Mono.<Long>error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "画布已删除，无法保存"));
                    }
                    return Mono.<Long>error(new BusinessException(ErrorCode.DATA_CONFLICT, "画布已在其他窗口更新，请刷新后重试"));
                })
                .switchIfEmpty(Mono.defer(() -> Mono.error(creating
                        ? new BusinessException(ErrorCode.DATA_CONFLICT, "画布已在其他窗口更新，请刷新后重试")
                        : new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "画布已删除或不存在，无法保存"))));
    }

    /**
     * 将数据库权威修订号注入返回的画布文档身份分组中。
     *
     * @param document JSONObject 画布文档
     * @param revision Long 修订版本号
     * @return JSONObject 注入版本号后的画布文档
     */
    private JSONObject injectProjectRevision(JSONObject document, Long revision) {
        if (document != null && revision != null) {
            JSONObject identity = document.getJSONObject("identity");
            if (identity != null) {
                identity.put("revision", revision);
            }
        }
        return document;
    }

    /**
     * 解析画布项目元数据。
     *
     * @param project JSONObject 画布项目JSON
     * @return SnapshotMetadata 画布项目元数据
     */
    private SnapshotMetadata parseCanvasProjectMetadata(JSONObject project) {
        // 画布文档使用分组结构，项目标识和标题必须位于 identity 对象中。
        JSONObject identity = project == null ? null : project.getJSONObject("identity");
        return parseSnapshotMetadata(identity, "画布项目");
    }

    /**
     * 删除画布项目
     *
     * @param ids List<String> 项目ID列表
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> deleteProjects(List<String> ids) {
        // 批量删除时仍限定当前用户，避免删除他人项目。软删除后按引用检查回收已无引用的媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> repository.listProjectData(userId, ids).collectList()
                .flatMap(payloads -> repository.deleteProjects(userId, ids)
                        .then(persistenceService.deleteMediaForUser(userId, MediaStorageKeys.fromPayloads(payloads)))));
    }

    /**
     * 查询素材列表
     *
     * @return Mono<List<JSONObject>> 素材列表
     */
    public Mono<List<JSONObject>> listAssets() {
        // 读取当前用户素材快照并转换为前端原始JSON结构。
        return currentUserProvider.currentUserId()
                .flatMapMany(repository::listAssets)
                .concatMap(record -> mediaAccessService.signJson(PersistenceSupport.parseJson(record.getData()), MediaAccessService.Purpose.PREVIEW))
                .collectList();
    }

    /**
     * 保存素材
     *
     * @param asset JSONObject 素材JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveAsset(JSONObject asset) {
        // 素材必须携带类型，便于后续按文本、图片、视频分类处理。
        SnapshotMetadata metadata = parseSnapshotMetadata(asset, "素材");
        String kind = textField(asset, "kind");
        if (!StringUtils.hasText(kind)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.assetTypeIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> {
            PersistenceRecords.SnapshotRecord record = new PersistenceRecords.SnapshotRecord();
            record.setId(metadata.id());
            record.setUserId(userId);
            record.setType(kind);
            record.setTitle(metadata.title());
            record.setData(PersistenceSupport.toJson(asset));
            return repository.saveAsset(record);
        });
    }

    /**
     * 删除素材
     *
     * @param ids List<String> 素材ID列表
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> deleteAssets(List<String> ids) {
        // 素材删除限定当前用户范围。软删除后按引用检查回收已无引用的媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> repository.listAssetData(userId, ids).collectList()
                .flatMap(payloads -> repository.deleteAssets(userId, ids)
                        .then(persistenceService.deleteMediaForUser(userId, MediaStorageKeys.fromPayloads(payloads)))));
    }

    /**
     * 分页查询生成记录，每页最多返回15条。
     *
     * @param logType String 记录类型
     * @param page int 从1开始的页码
     * @return Mono<GenerationLogListResponse> 生成记录和下一页标记
     * @throws BusinessException 页码小于1时抛出
     */
    public Mono<PersistenceDtos.GenerationLogListResponse> listGenerationLogs(String logType, int page) {
        if (page < 1) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        // 多查询一条判断下一页，避免为每次滚动执行全量计数。
        return currentUserProvider.currentUserId()
                .flatMapMany(userId -> repository.listGenerationLogs(userId, logType, (page - 1L) * GENERATION_LOG_PAGE_SIZE, GENERATION_LOG_PAGE_SIZE + 1))
                .concatMap(record -> {
                    JSONObject generationLog = PersistenceSupport.parseJson(record.getData());
                    generationLog.put("generationStatus", record.getGenerationStatus());
                    generationLog.put("generationCompletedAt", formatNullableTime(record.getGenerationCompletedAt()));
                    generationLog.put("generationViewedAt", formatNullableTime(record.getGenerationViewedAt()));
                    return mediaAccessService.signJson(generationLog, MediaAccessService.Purpose.PREVIEW);
                })
                .collectList()
                .map(logs -> new PersistenceDtos.GenerationLogListResponse(
                        logs.subList(0, Math.min(logs.size(), GENERATION_LOG_PAGE_SIZE)), logs.size() > GENERATION_LOG_PAGE_SIZE));
    }

    /**
     * 保存生成记录
     *
     * @param logType String 记录类型
     * @param log JSONObject 生成记录JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveGenerationLog(String logType, JSONObject log) {
        // 生成记录当前只接受图片和视频两类。
        if (!"image".equals(logType) && !"video".equals(logType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationRecordTypeMustBeImageOrVideo")));
        }
        SnapshotMetadata metadata = parseSnapshotMetadata(log, "生成记录");
        return currentUserProvider.currentUserId().flatMap(userId -> repository.findGenerationLogById(userId, metadata.id())
                .defaultIfEmpty(new PersistenceRecords.GenerationLogRecord())
                .flatMap(existingRecord -> {
                    PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                            userId, metadata.id(), logType, metadata.title(), log, existingRecord);
                    return repository.saveGenerationLog(record);
                }));
    }

    /**
     * 修改生成记录标题
     *
     * @param id String 记录ID
     * @param title String 新标题
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> renameGenerationLogTitle(String id, String title) {
        String recordId = firstNonEmpty(id);
        if (!StringUtils.hasText(recordId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.recordIDIsRequired")));
        }
        String normalizedTitle = firstNonEmpty(title);
        if (!StringUtils.hasText(normalizedTitle)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.titleIsRequired")));
        }
        if (normalizedTitle.length() > GENERATION_LOG_TITLE_MAX_LENGTH) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.titleMustNotExceed100Characters")));
        }
        return currentUserProvider.currentUserId().flatMap(userId ->
                repository.renameGenerationLogTitle(userId, recordId, normalizedTitle)
                        .flatMap(rowsUpdated -> {
                            if (rowsUpdated == null || rowsUpdated <= 0) {
                                return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.generationRecordNotFound")));
                            }
                            log.info("修改生成记录标题成功: userId={}, id={}, title={}", userId, recordId, normalizedTitle);
                            return Mono.<Void>empty();
                        }));
    }

    /**
     * 标记当前用户的生成记录已查看。
     *
     * @param id String 生成记录ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markGenerationLogViewed(String id) {
        String recordId = firstNonEmpty(id);
        if (!StringUtils.hasText(recordId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.recordIDIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.markGenerationLogViewed(userId, recordId)
                .flatMap(rowsUpdated -> {
                    if (rowsUpdated == null || rowsUpdated <= 0) {
                        return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.generationRecordNotFound")));
                    }
                    log.info("标记生成记录已查看: userId={}, id={}", userId, recordId);
                    return Mono.<Void>empty();
                }));
    }

    /**
     * 按稳定轮次ID保存或更新生成轮次。
     * <p>
     * 同一轮次从等待到终态始终覆盖原数组位置；批量终态会移除已合并到结果数组的其他等待轮次，
     * 避免生成记录出现重复或永久等待的轮次。
     *
     * @param userId Long 用户ID
     * @param sessionId String Agent 会话ID（复用为生成记录ID）
     * @param logType String 记录类型（image / video）
     * @param title String 对话标题（首次创建时使用）
     * @param round JSONObject 本轮数据，必须包含稳定ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveOrUpdateGenerationRound(Long userId, String sessionId, String logType, String title, JSONObject round) {
        String roundId = textField(round, "id");
        if (!StringUtils.hasText(roundId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.generationRoundIDIsRequired")));
        }
        JSONArray activities = agentActivityService.activitiesForRound(sessionId, round);
        if (!activities.isEmpty()) {
            round.put("activities", activities);
        }
        return repository.findGenerationLogById(userId, sessionId)
                .defaultIfEmpty(new PersistenceRecords.GenerationLogRecord())
                .flatMap(existingRecord -> {
                    JSONObject log = StringUtils.hasText(existingRecord.getData())
                            ? PersistenceSupport.parseJson(existingRecord.getData()) : new JSONObject();
                    // 首次保存时初始化会话元数据，后续更新保留既有标题和创建时间。
                    if (!log.containsKey("id")) {
                        log.put("id", sessionId);
                        log.put("title", title);
                        log.put("createdAt", System.currentTimeMillis());
                    }
                    JSONArray rounds = log.getJSONArray("rounds");
                    if (rounds == null) {
                        rounds = new JSONArray();
                        log.put("rounds", rounds);
                    }
                    // 按稳定ID原位置覆盖，未找到时才追加新的生成轮次。
                    boolean replaced = false;
                    for (int index = 0; index < rounds.size(); index++) {
                        if (roundId.equals(textField(rounds.getJSONObject(index), "id"))) {
                            JSONObject existingRound = rounds.getJSONObject(index);
                            if (existingRound.containsKey("createdAt")) {
                                round.put("createdAt", existingRound.getLongValue("createdAt"));
                            }
                            if (!round.containsKey("activities") && existingRound.containsKey("activities")) {
                                round.put("activities", existingRound.getJSONArray("activities"));
                            }
                            rounds.set(index, round);
                            replaced = true;
                            break;
                        }
                    }
                    if (!replaced) {
                        rounds.add(round);
                    }
                    // 一个终态轮次可以聚合同批多个工具结果，删除已被聚合的其他 pending 轮次。
                    Set<String> mergedRoundIds = new HashSet<>();
                    JSONArray results = round.getJSONArray("results");
                    if (results != null) {
                        for (int index = 0; index < results.size(); index++) {
                            String resultId = textField(results.getJSONObject(index), "id");
                            if (StringUtils.hasText(resultId)) {
                                mergedRoundIds.add(resultId);
                            }
                        }
                    }
                    for (int index = rounds.size() - 1; index >= 0; index--) {
                        String candidateId = textField(rounds.getJSONObject(index), "id");
                        if (!roundId.equals(candidateId) && mergedRoundIds.contains(candidateId)) {
                            rounds.remove(index);
                        }
                    }
                    log.put("updatedAt", System.currentTimeMillis());

                    PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                            userId, sessionId, logType, log.getString("title"), log, existingRecord);
                    return repository.saveGenerationLog(record);
                });
    }

    /**
     * 幂等创建空对话生成记录，保证"发起一次对话即有一条记录"。
     * <p>
     * 仅当会话尚无生成记录时初始化（id=sessionId，rounds 为空），
     * 后续生成轮次仍由 saveOrUpdateGenerationRound 在原记录上追加。
     *
     * @param userId Long 用户ID
     * @param sessionId String Agent 会话ID（复用为生成记录ID）
     * @param logType String 记录类型（image / video）
     * @param title String 对话标题（首次创建时使用）
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> ensureGenerationLog(Long userId, String sessionId, String logType, String title) {
        return repository.findGenerationLogById(userId, sessionId)
                .hasElement()
                .flatMap(exists -> Boolean.TRUE.equals(exists)
                        ? Mono.empty()
                        : Mono.defer(() -> {
                            JSONObject log = new JSONObject();
                            log.put("id", sessionId);
                            log.put("title", title);
                            log.put("createdAt", System.currentTimeMillis());
                            log.put("updatedAt", System.currentTimeMillis());
                            log.put("rounds", new JSONArray());
                            PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                                    userId, sessionId, logType, title, log, new PersistenceRecords.GenerationLogRecord());
                            return repository.saveGenerationLog(record);
                        }));
    }

    /**
     * 构建生成记录实体并根据完整轮次快照计算任务状态。
     *
     * @param userId Long 用户ID
     * @param id String 生成记录ID
     * @param logType String 生成记录类型
     * @param title String 记录标题
     * @param log JSONObject 完整生成记录快照
     * @param existingRecord GenerationLogRecord 既有记录
     * @return GenerationLogRecord 待保存记录
     */
    private PersistenceRecords.GenerationLogRecord buildGenerationLogRecord(Long userId, String id, String logType,
                                                                              String title, JSONObject log,
                                                                              PersistenceRecords.GenerationLogRecord existingRecord) {
        PersistenceRecords.GenerationLogRecord record = new PersistenceRecords.GenerationLogRecord();
        record.setId(id);
        record.setUserId(userId);
        record.setType(logType);
        record.setTitle(title);
        record.setData(PersistenceSupport.toJson(log));

        // 状态必须基于合并后的完整轮次计算，避免多结果任务提前进入终态。
        String generationStatus = determineGenerationStatus(log);
        record.setGenerationStatus(generationStatus);
        record.setGenerationCompletedAt(resolveGenerationCompletedAt(generationStatus, existingRecord));
        return record;
    }

    /**
     * 根据完整生成轮次计算记录任务状态。
     *
     * @param log JSONObject 完整生成记录快照
     * @return String idle、running、success或failed
     */
    private String determineGenerationStatus(JSONObject log) {
        JSONArray rounds = log.getJSONArray("rounds");
        if (rounds == null || rounds.isEmpty()) {
            return GENERATION_STATUS_IDLE;
        }
        // 任一结果仍为pending时，整条记录保持running。
        for (int index = 0; index < rounds.size(); index++) {
            if (roundStatuses(rounds.getJSONObject(index)).contains("pending")) {
                return GENERATION_STATUS_RUNNING;
            }
        }
        // 无等待结果后，以最近完成轮次是否包含成功结果决定终态。
        List<String> latestStatuses = roundStatuses(rounds.getJSONObject(rounds.size() - 1));
        return latestStatuses.contains(GENERATION_STATUS_SUCCESS)
                ? GENERATION_STATUS_SUCCESS : GENERATION_STATUS_FAILED;
    }

    /**
     * 提取生成轮次内所有结果状态。
     *
     * @param round JSONObject 生成轮次
     * @return List<String> 状态列表
     */
    private List<String> roundStatuses(JSONObject round) {
        List<String> statuses = new ArrayList<>();
        JSONArray results = round.getJSONArray("results");
        if (results != null) {
            for (int index = 0; index < results.size(); index++) {
                addGenerationStatus(statuses, results.getJSONObject(index));
            }
        }
        addGenerationStatus(statuses, round.getJSONObject("result"));
        if (statuses.isEmpty()) {
            addGenerationStatus(statuses, round);
        }
        return statuses;
    }

    /**
     * 将非空生成状态加入列表。
     *
     * @param statuses List<String> 状态列表
     * @param value JSONObject 状态来源对象
     */
    private void addGenerationStatus(List<String> statuses, JSONObject value) {
        if (value == null) {
            return;
        }
        String status = textField(value, "status");
        if (StringUtils.hasText(status)) {
            statuses.add(status);
        }
    }

    /**
     * 确定生成任务完成时间。
     *
     * @param generationStatus String 新生成状态
     * @param existingRecord GenerationLogRecord 既有记录
     * @return OffsetDateTime 完成时间，非终态返回null
     */
    private OffsetDateTime resolveGenerationCompletedAt(String generationStatus,
                                                         PersistenceRecords.GenerationLogRecord existingRecord) {
        if (!GENERATION_STATUS_SUCCESS.equals(generationStatus) && !GENERATION_STATUS_FAILED.equals(generationStatus)) {
            return null;
        }
        if (generationStatus.equals(existingRecord.getGenerationStatus())
                && existingRecord.getGenerationCompletedAt() != null) {
            return existingRecord.getGenerationCompletedAt();
        }
        return OffsetDateTime.now(ZoneOffset.UTC);
    }

    /**
     * 删除生成记录
     *
     * @param ids 记录标识列表
     * @param storageKeys 界面提交的生成产物候选键
     * @return 操作结果
     */
    @Transactional
    public Mono<Void> deleteGenerationLogs(List<String> ids, List<String> storageKeys) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.deleteGenerationLogs(userId, ids)
                .then(Mono.defer(() -> persistenceService.deleteMediaForUser(userId, storageKeys))));
    }

    /**
     * 保存替换快照后，回收旧快照里已经没有引用的媒体。
     *
     * @param userId 媒体所属用户
     * @param previous 保存前快照
     * @param next 保存后快照
     * @return 回收完成信号
     */
    private Mono<Void> releaseRemovedMedia(Long userId, String previous, String next) {
        return persistenceService.deleteMediaForUser(userId, MediaStorageKeys.removed(previous, next));
    }

    /**
     * 解析快照元数据
     *
     * @param data JSONObject 快照JSON
     * @param label String 标签
     * @return SnapshotMetadata 快照元数据
     */
    private SnapshotMetadata parseSnapshotMetadata(JSONObject data, String label) {
        // 快照类数据必须是JSON对象，并且必须包含ID。
        if (data == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidJSONData"));
        }
        String id = textField(data, "id");
        if (!StringUtils.hasText(id)) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.iDIsRequired", label));
        }
        return new SnapshotMetadata(id, firstNonEmpty(textField(data, "title"), "未命名"));
    }

    /**
     * 读取字符串字段
     *
     * @param data JSONObject JSON节点
     * @param field String 字段名
     * @return String 字段值
     */
    private String textField(JSONObject data, String field) {
        // 只读取文本形式字段，缺失或null统一返回空字符串。
        String value = data == null ? null : data.getString(field);
        return value == null ? "" : value.trim();
    }

    /**
     * 格式化可空时间。
     *
     * @param value OffsetDateTime 时间
     * @return String ISO偏移时间，未设置时返回null
     */
    private String formatNullableTime(OffsetDateTime value) {
        return value == null ? null : value.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    /**
     * 快照元数据
     *
     * @param id String ID
     * @param title String 标题
     */
    private record SnapshotMetadata(String id, String title) {
    }
}
