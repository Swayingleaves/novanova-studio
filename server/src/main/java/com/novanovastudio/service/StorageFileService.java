package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.StorageFileDtos;
import com.novanovastudio.repository.StorageFileRepository;
import com.novanovastudio.repository.StorageReferenceRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 本人云文件管理、元数据归类及短期只读访问授权。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-20 12:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class StorageFileService {
    /** 支持的文件分类。 */
    private static final Set<String> CATEGORIES = Set.of("image", "video", "audio", "document", "other");
    /** 支持的排序，禁止拼接客户端SQL。 */
    private static final Set<String> SORTS = Set.of("newest", "oldest", "largest", "smallest");
    /** 文件数据访问。 */
    private final StorageFileRepository repository;
    /** 当前空间的业务引用。 */
    private final StorageReferenceRepository referenceRepository;
    /** 当前登录用户。 */
    private final CurrentUserProvider currentUserProvider;
    /** 只在验证对象所有权后加载原存储配置。 */
    private final ObjectProvider<PersistenceService> persistenceServiceProvider;
    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;
    /** 协调访问授权与删除的短事务。 */
    private final TransactionalOperator transactionalOperator;

    /**
     * @param request 文件列表查询
     * @return 当前用户、当前空间的分页文件明细
     * @throws BusinessException 查询参数不合法时抛出
     */
    public Mono<JSONObject> listFiles(StorageFileDtos.ListRequest request) {
        int page = request.page() == null ? 1 : request.page();
        int pageSize = request.pageSize() == null ? 20 : request.pageSize();
        String category = request.category() == null ? "" : request.category();
        String sort = request.sort() == null ? "newest" : request.sort();
        String keyword = request.keyword() == null ? "" : request.keyword().trim();
        if (page < 1 || pageSize < 1 || pageSize > 100 || keyword.length() > 200
                || (!category.isEmpty() && !CATEGORIES.contains(category)) || !SORTS.contains(sort)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "云文件查询参数不正确"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> Mono.zip(
                repository.list(userId, category, keyword, sort, (page - 1L) * pageSize, pageSize).collectList(),
                repository.count(userId, category, keyword))
                .map(result -> JSONObject.of("items", result.getT1(), "total", result.getT2(), "page", page, "pageSize", pageSize)));
    }

    /**
     * @param objectId 用户可见的对象标识
     * @param purpose preview或download
     * @return 五分钟只读地址及到期时间，不返回存储密钥
     * @throws BusinessException 无权访问、文件删除中或用途不合法时抛出
     */
    public Mono<JSONObject> getFileAccess(String objectId, String purpose) {
        if (!"preview".equals(purpose) && !"download".equals(purpose)) return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "文件访问用途不正确"));
        return currentUserProvider.currentUserId().flatMap(userId -> owned(userId, objectId).flatMap(object -> {
            if (object.get("deletedAt") != null || object.get("deletionRequestedAt") != null) {
                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "文件已删除或正在删除，不能预览和下载"));
            }
            if (purpose.equals("preview") && (!Set.of("image", "video", "audio").contains(object.getString("category"))
                    || !object.getString("mimeType").matches("^(image|video|audio)/.*"))) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "该文件不支持在线预览，请下载后查看"));
            }
            boolean download = purpose.equals("download");
            // 所有权校验先于提升配置读取权限，停用或切换默认配置不影响本人已有文件。
            return mediaAccessService.signObject(object.getString("storageId"), object.getString("objectKey"),
                            object.getString("fileName"), object.getString("mimeType"),
                            download ? MediaAccessService.Purpose.DOWNLOAD : MediaAccessService.Purpose.PREVIEW, download)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "文件存储配置已不存在")))
                    .map(access -> JSONObject.of("url", access.url(), "expiresAt", access.expiresAt()));
        })).as(transactionalOperator::transactional);
    }

    /**
     * 登记本人云文件删除；即使存在业务引用也允许删除，并返回引用用途供前端提示删除后无法显示。
     *
     * @param objectId 用户可见的对象标识
     * @return 幂等的异步删除状态及可选的引用用途提示
     * @throws BusinessException 对象不存在或不属于本人当前空间时抛出
     */
    public Mono<JSONObject> deleteFile(String objectId) {
        return currentUserProvider.currentUserId().flatMap(userId -> owned(userId, objectId).flatMap(object -> {
            if (object.get("deletedAt") != null) return Mono.just(JSONObject.of("objectId", objectId, "status", "deleted"));
            long identifier = object.getLongValue("objectId");
            return TeamScope.current().flatMap(scope -> referenceRepository.referencedObjectUsages(scope.teamId(), userId, identifier).collectList())
                    .flatMap(usages -> repository.requestDeletion(userId, identifier).thenReturn(usages))
                    .map(usages -> {
                        JSONObject result = JSONObject.of("objectId", objectId, "status", "pendingDeletion");
                        if (!usages.isEmpty()) result.put("referencedUsages", usages);
                        return result;
                    })
                    .doOnSuccess(result -> log.info("登记本人云文件删除：userId={}, objectId={}, referencedUsages={}",
                            userId, objectId, result.getJSONArray("referencedUsages")));
        })).as(transactionalOperator::transactional);
    }

    /**
     * 批量登记删除本人云文件，单次扫描业务引用并返回逐项处理结果以支持部分成功。
     *
     * @param objectIds 待删除对象标识列表
     * @return 汇总统计及逐项状态结果
     * @throws BusinessException 列表为空或超过上限时抛出
     */
    public Mono<JSONObject> deleteFiles(List<String> objectIds) {
        if (objectIds == null || objectIds.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "请至少选择一个云文件"));
        }
        Set<String> uniqueIds = new LinkedHashSet<>();
        for (String id : objectIds) {
            if (id != null && !id.isBlank()) uniqueIds.add(id.trim());
        }
        if (uniqueIds.isEmpty() || uniqueIds.size() > 100) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次批量删除数量需在1到100之间"));
        }
        Map<String, Long> parsedIds = new LinkedHashMap<>();
        Map<String, JSONObject> resultMap = new LinkedHashMap<>();
        List<Long> sortedIds = new ArrayList<>();
        for (String objectId : uniqueIds) {
            try {
                long identifier = Long.parseLong(objectId);
                if (identifier <= 0) {
                    resultMap.put(objectId, failedResult(objectId, "", "文件标识不正确"));
                } else {
                    parsedIds.put(objectId, identifier);
                    sortedIds.add(identifier);
                }
            } catch (NumberFormatException exception) {
                resultMap.put(objectId, failedResult(objectId, "", "文件标识不正确"));
            }
        }
        if (sortedIds.isEmpty()) {
            return Mono.just(buildBatchDeleteResponse(uniqueIds, resultMap, 0L));
        }
        sortedIds.sort(Long::compareTo);
        return currentUserProvider.currentUserId().flatMap(userId -> repository.lockOwnedBatch(userId, sortedIds).collectList()
                .flatMap(lockedObjects -> {
                    Map<Long, JSONObject> ownedMap = new HashMap<>();
                    for (JSONObject obj : lockedObjects) {
                        ownedMap.put(obj.getLongValue("objectId"), obj);
                    }
                    List<Long> candidateIds = new ArrayList<>();
                    for (var entry : parsedIds.entrySet()) {
                        String objectId = entry.getKey();
                        long identifier = entry.getValue();
                        JSONObject object = ownedMap.get(identifier);
                        if (object == null) {
                            resultMap.put(objectId, failedResult(objectId, "", "当前空间中不存在该云文件"));
                        } else if (object.get("deletedAt") != null) {
                            resultMap.put(objectId, statusResult(objectId, object.getString("fileName"), "deleted"));
                        } else {
                            candidateIds.add(identifier);
                        }
                    }
                    if (candidateIds.isEmpty()) {
                        return Mono.just(buildBatchDeleteResponse(uniqueIds, resultMap, userId));
                    }
                    return TeamScope.current()
                            .flatMap(scope -> referenceRepository.referencedObjectUsagesByIds(scope.teamId(), userId, candidateIds).collectList())
                            .flatMap(usages -> {
                                Map<Long, List<String>> usageMap = new HashMap<>();
                                for (StorageReferenceRepository.ObjectUsage usage : usages) {
                                    usageMap.computeIfAbsent(usage.objectId(), key -> new ArrayList<>()).add(usage.usageLabel());
                                }
                                List<Long> deletableIds = new ArrayList<>();
                                for (var entry : parsedIds.entrySet()) {
                                    String objectId = entry.getKey();
                                    long identifier = entry.getValue();
                                    if (!candidateIds.contains(identifier)) continue;
                                    JSONObject object = ownedMap.get(identifier);
                                    String fileName = object.getString("fileName");
                                    List<String> fileUsages = usageMap.get(identifier);
                                    deletableIds.add(identifier);
                                    JSONObject item = statusResult(objectId, fileName, "pendingDeletion");
                                    if (fileUsages != null && !fileUsages.isEmpty()) {
                                        item.put("referencedUsages", fileUsages);
                                    }
                                    resultMap.put(objectId, item);
                                }
                                Mono<Void> markAction = deletableIds.isEmpty()
                                        ? Mono.empty()
                                        : repository.requestDeletionBatch(userId, deletableIds);
                                return markAction.thenReturn(buildBatchDeleteResponse(uniqueIds, resultMap, userId));
                            });
                })).as(transactionalOperator::transactional);
    }

    /**
     * @param uniqueIds 去重后的请求标识顺序
     * @param resultMap 逐项结果映射
     * @param userId 当前用户标识，用于日志记录
     * @return 批量删除汇总响应
     */
    private JSONObject buildBatchDeleteResponse(Set<String> uniqueIds, Map<String, JSONObject> resultMap, long userId) {
        List<JSONObject> results = new ArrayList<>(uniqueIds.size());
        int pendingDeletionCount = 0;
        int deletedCount = 0;
        int failedCount = 0;
        for (String objectId : uniqueIds) {
            JSONObject item = resultMap.get(objectId);
            results.add(item);
            String status = item.getString("status");
            if ("pendingDeletion".equals(status)) pendingDeletionCount++;
            else if ("deleted".equals(status)) deletedCount++;
            else failedCount++;
        }
        log.info("批量登记本人云文件删除：userId={}, total={}, pendingDeletion={}, deleted={}, failed={}",
                userId, results.size(), pendingDeletionCount, deletedCount, failedCount);
        return JSONObject.of(
                "total", results.size(),
                "pendingDeletionCount", pendingDeletionCount,
                "deletedCount", deletedCount,
                "failedCount", failedCount,
                "results", results);
    }

    private JSONObject statusResult(String objectId, String fileName, String status) {
        return JSONObject.of("objectId", objectId, "fileName", fileName == null ? "" : fileName, "status", status);
    }

    private JSONObject failedResult(String objectId, String fileName, String reason) {
        return JSONObject.of("objectId", objectId, "fileName", fileName == null ? "" : fileName, "status", "failed", "reason", reason);
    }

    /**
     * @param userId 当前用户
     * @param objectId 字符串对象标识
     * @return 已锁定的本人对象
     * @throws BusinessException 标识无效或没有当前空间访问权时抛出
     */
    private Mono<JSONObject> owned(long userId, String objectId) {
        long identifier;
        try { identifier = Long.parseLong(objectId); }
        catch (NumberFormatException exception) { return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "文件标识不正确")); }
        if (identifier <= 0) return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "文件标识不正确"));
        return repository.lockOwned(userId, identifier)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "当前空间中不存在该云文件")));
    }

    /**
     * 统一登记已知文件元数据，来源由服务端入口确定。
     * @param fileName 原始文件名，未记录时传实际对象文件名
     * @param kind 已有媒体业务类型
     * @param mimeType 文件媒体类型
     * @param sourceType 已确认的来源
     * @return 文件元数据
     */
    public static StorageFileDtos.Metadata describe(String fileName, String kind, String mimeType, String sourceType) {
        String normalizedMimeType = mimeType == null || mimeType.isBlank() ? "application/octet-stream" : mimeType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        String category = "other";
        if (normalizedMimeType.startsWith("image/") || "image".equals(kind) || "avatar".equals(kind)) category = "image";
        else if (normalizedMimeType.startsWith("video/") || "video".equals(kind)) category = "video";
        else if (normalizedMimeType.startsWith("audio/") || "audio".equals(kind)) category = "audio";
        else if ("document".equals(kind) || normalizedMimeType.startsWith("text/") || Set.of("application/pdf", "application/msword", "application/rtf").contains(normalizedMimeType)
                || normalizedMimeType.startsWith("application/vnd.openxmlformats-officedocument.") || normalizedMimeType.startsWith("application/vnd.oasis.opendocument.")) category = "document";
        String name = fileName.replace('\\', '/');
        return new StorageFileDtos.Metadata(name.substring(name.lastIndexOf('/') + 1), category, normalizedMimeType, sourceType);
    }
}
