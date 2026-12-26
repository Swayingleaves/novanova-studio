package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.firstNonEmpty;
import static com.novanovastudio.common.TextUtils.formatIsoTime;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.storage.ObjectStorageService;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        ObjectStorageConfigService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  对象存储配置服务，负责存储配置的增删改查、连通性测试与平台配置读取。
 * @createTime   2026-12-25 00:00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ObjectStorageConfigService {

    /** 业务仓储 */
    private final PersistenceRepository repository;

    /** 团队资源归属与偏好。 */
    private final TeamRepository teamRepository;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 对象存储服务 */
    private final ObjectStorageService objectStorageService;

    /**
     * 查询全站对象存储列表
     *
     * @return Mono<List<JSONObject>> 对象存储列表
     */
    public Mono<List<JSONObject>> listObjectStorages() {
        // 对象存储由所有管理员共同维护，不再绑定当前管理员账号。
        return TeamScope.current().flatMap(scope -> getPlatformObjectStorages().map(items -> items.stream().filter(item -> scope.teamId() == 0 || item.getLongValue("ownerTeamId") == scope.teamId()).toList())).doOnSuccess(storages -> log.info("读取全站对象存储列表成功: objectStorages={}", storages.size()));
    }

    /**
     * 创建全站对象存储。
     * <p>
     * 全站尚未拥有默认对象存储时，将本次创建的对象存储设为默认项。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @return Mono<JSONObject> 已创建的对象存储配置
     */
    public Mono<JSONObject> createObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        objectStorageService.validate(config);
        return repository.getDefaultPlatformObjectStorage().hasElement()
                .flatMap(hasDefaultStorage -> buildObjectStorageRecord(config, null)
                        .flatMap(record -> {
                            // 缺少默认项时，将当前配置设为默认项，上传链路才能直接读取。
                            record.setDefaultStorage(!hasDefaultStorage);
                            return repository.createPlatformObjectStorage(record).then(decryptObjectStorage(record));
                        })
                        .map(value -> JSON.parseObject(JSON.toJSONString(value))))
                .doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 修改全站对象存储。 */
    public Mono<JSONObject> updateObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        if (!StringUtils.hasText(config.id())) return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.objectStorageIDIsRequired")));
        objectStorageService.validate(config);
        return PersistenceSupport.requireResourceOwner(teamRepository, "objectStorage", config.id()).then(Mono.defer(() -> repository.getPlatformObjectStorage(config.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .flatMap(existing -> buildObjectStorageRecord(config, existing))
                .flatMap(record -> repository.updatePlatformObjectStorage(record).then(decryptObjectStorage(record)))
                .map(value -> JSON.parseObject(JSON.toJSONString(value))))).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 删除全站对象存储。 */
    public Mono<Void> deleteObjectStorage(String storageId) {
        return PersistenceSupport.requireResourceOwner(teamRepository, "objectStorage", storageId).then(Mono.defer(() -> repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .flatMap(record -> Boolean.TRUE.equals(record.getDefaultStorage())
                        ? Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.chooseAnotherDefaultBeforeDeletingThisStorage")))
                        : repository.deletePlatformObjectStorage(storageId).then()))).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 设置全站默认对象存储。 */
    @Transactional
    public Mono<Void> setDefaultObjectStorage(String storageId) {
        return TeamScope.current().flatMap(scope -> {
            if (scope.teamId() > 0) return teamRepository.findResource("objectStorage", storageId).switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "对象存储未获授权"))).flatMap(resource -> teamRepository.savePreference(scope.teamId(), new com.novanovastudio.dto.TeamDtos.ResourcePreferenceRequest("objectStorage", storageId, true, true), ""));
        return repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .then(repository.setDefaultPlatformObjectStorage(storageId));
        }).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 构建对象存储记录。 */
    private Mono<PersistenceRecords.UserObjectStorageRecord> buildObjectStorageRecord(PersistenceDtos.ObjectStorageConfig config,
                                                                                        PersistenceRecords.UserObjectStorageRecord existing) {
        String provider = firstNonEmpty(config.provider(), "tencentCos");
        if (!objectStorageService.supports(provider)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedObjectStorageProvider")));
        }
        Mono<String> accessKey = StringUtils.hasText(config.accessKey()) ? PersistenceSupport.encryptSecret(properties, config.accessKey()) : Mono.just(existing == null ? "" : existing.getAccessKeyEncrypted());
        Mono<String> secretKey = StringUtils.hasText(config.secretKey()) ? PersistenceSupport.encryptSecret(properties, config.secretKey()) : Mono.just(existing == null ? "" : existing.getSecretKeyEncrypted());
        return Mono.zip(accessKey, secretKey).map(tuple -> {
            PersistenceRecords.UserObjectStorageRecord record = new PersistenceRecords.UserObjectStorageRecord();
            record.setStorageId(firstNonEmpty(config.id(), UUID.randomUUID().toString()));
            record.setName(firstNonEmpty(config.name(), "未命名对象存储")); record.setProvider(provider);
            record.setAccessKeyEncrypted(tuple.getT1()); record.setSecretKeyEncrypted(tuple.getT2());
            record.setBucket(firstNonEmpty(config.bucket())); record.setRegion(firstNonEmpty(config.region()));
            record.setEndpoint(firstNonEmpty(config.endpoint()));
            record.setDirectory(firstNonEmpty(config.directory())); record.setPublicBaseUrl(firstNonEmpty(config.publicBaseUrl()));
            record.setLastTestedAt(firstNonEmpty(config.lastTestedAt()));
            record.setDefaultStorage(existing != null && Boolean.TRUE.equals(existing.getDefaultStorage())); record.setStatus(1);
            return record;
        });
    }

    /**
     * 测试当前请求提供的对象存储配置。
     * <p>
     * 测试上传不依赖已保存的默认对象存储，也不会创建媒体记录；按实际服务商返回地址检查预签名读取并验证匿名读取是否已拦截。
     *
     * @param config ObjectStorageConfig 当前待测试的对象存储配置
     * @return Mono<ObjectStorageFile> 测试文件的对象存储信息与检查结果
     */
    public Mono<PersistenceDtos.ObjectStorageFile> testObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        String mimeType = "text/plain;charset=utf-8";
        OffsetDateTime testedAt = OffsetDateTime.now(ZoneOffset.UTC);
        byte[] data = ("Novanova Studio 对象存储测试 " + testedAt).getBytes(StandardCharsets.UTF_8);
        boolean localStorage = com.novanovastudio.storage.LocalFileObjectStorageProviderAdapter.PROVIDER.equals(config.provider());
        String key = localStorage
                ? firstNonEmpty(config.directory(), "novanova-studio").replace("\\", "/").replaceAll("^/+|/+$", "") + "/_connectivity-test/object-storage-test.txt"
                : PersistenceSupport.buildObjectKey(config, "file", "object-storage-test.txt", mimeType);
        return Mono.fromCallable(() -> {
                    String publicUrl = objectStorageService.putObject(config, key, new java.io.ByteArrayInputStream(data), data.length, mimeType);
                    if (localStorage) {
                        // 本地存储测试不做容器公网回环探测，保留覆盖写的测试文件供管理员直接点击链接验证。
                        String signedUrl = null;
                        try {
                            signedUrl = objectStorageService.createReadUrl(config, key, "object-storage-test.txt", mimeType, false,
                                    java.time.Instant.now().plusSeconds(300));
                        } catch (RuntimeException exception) {
                            log.warn("本地对象存储预签名生成失败: key={}", key, exception);
                        }
                        String url = StringUtils.hasText(signedUrl) ? signedUrl : publicUrl;
                        return new PersistenceDtos.ObjectStorageFile(
                                config.provider(), url, key, config.bucket(), config.region(),
                                (long) data.length, mimeType, formatIsoTime(testedAt),
                                "skipped", "skipped", "本地存储测试上传成功");
                    }
                    try {
                        String signedUrl;
                        try {
                            signedUrl = objectStorageService.createReadUrl(config, key, "object-storage-test.txt", mimeType, false,
                                    java.time.Instant.now().plusSeconds(300));
                        } catch (RuntimeException exception) {
                            log.warn("对象存储测试上传成功但预签名失败: provider={}, bucket={}", config.provider(), config.bucket(), exception);
                            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    "对象存储测试上传成功，但生成预签名读取地址失败，请检查密钥、地域和域名配置");
                        }
                        if (!StringUtils.hasText(signedUrl)) {
                            return new PersistenceDtos.ObjectStorageFile(
                                    config.provider(), publicUrl, key, config.bucket(), config.region(),
                                    (long) data.length, mimeType, formatIsoTime(testedAt),
                                    "skipped", "skipped", "上传成功，当前未生成预签名地址，读取探测已跳过");
                        }
                        String readCheckStatus = "skipped";
                        String anonymousCheckStatus = "skipped";
                        String message;
                        try {
                            int signedStatus = httpStatus(signedUrl, "GET");
                            if (signedStatus != 200) {
                                log.warn("对象存储预签名地址暂不可用: provider={}, bucket={}, status={}", config.provider(), config.bucket(), signedStatus);
                                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                        "对象存储测试上传成功，但预签名读取返回 HTTP " + signedStatus + "，请检查域名、桶权限与签名配置");
                            }
                            readCheckStatus = "passed";
                            String anonymousUrl = publicUrl == null ? "" : publicUrl.split("\\?", 2)[0];
                            if (StringUtils.hasText(anonymousUrl)) {
                                int anonymousStatus = httpStatus(anonymousUrl, "HEAD");
                                if (anonymousStatus == 403) {
                                    anonymousCheckStatus = "blocked";
                                    message = "上传、预签名读取和私有权限校验全部通过（匿名读取已拒绝）";
                                    log.info("对象存储已拒绝匿名读取: provider={}, bucket={}", config.provider(), config.bucket());
                                } else {
                                    anonymousCheckStatus = "allowed";
                                    message = "上传与预签名读取成功，但匿名访问返回 HTTP " + anonymousStatus + "（存储桶可能仍允许公开读取）";
                                    log.warn("对象存储仍允许匿名读取: provider={}, bucket={}, status={}", config.provider(), config.bucket(), anonymousStatus);
                                }
                            } else {
                                message = "上传与预签名读取成功，未获取到公开地址，匿名读取探测已跳过";
                            }
                        } catch (BusinessException exception) {
                            throw exception;
                        } catch (RuntimeException | java.io.IOException | InterruptedException exception) {
                            if (exception instanceof InterruptedException) {
                                Thread.currentThread().interrupt();
                            }
                            log.warn("对象存储读取探测跳过: provider={}, bucket={}", config.provider(), config.bucket(), exception);
                            message = "上传与预签名生成成功，但当前服务网络无法回连存储域名，读取探测已跳过";
                        }
                        return new PersistenceDtos.ObjectStorageFile(
                                config.provider(), signedUrl, key, config.bucket(), config.region(),
                                (long) data.length, mimeType, formatIsoTime(testedAt),
                                readCheckStatus, anonymousCheckStatus, message);
                    } finally {
                        // 连通性测试对象随即删除，避免未保存的配置留下无人计量的测试文件。
                        try {
                            objectStorageService.deletePrivateObject(config, key);
                        } catch (RuntimeException exception) {
                            log.warn("清理对象存储连通性测试对象失败: provider={}, key={}", config.provider(), key, exception);
                        }
                    }
                }).subscribeOn(Schedulers.boundedElastic())
                .doOnSuccess(file -> log.info("对象存储测试完成: provider={}, bucket={}, region={}, key={}, readCheck={}, anonymousCheck={}",
                        config.provider(), config.bucket(), config.region(), key, file.readCheckStatus(), file.anonymousCheckStatus()))
                .doOnError(error -> log.error("对象存储测试上传失败: provider={}, bucket={}, region={}", config.provider(), config.bucket(), config.region(), error));
    }

    /**
     * 发起一次无凭据的 HTTP 探测，读取响应状态码。
     *
     * @param url String 探测地址
     * @param method String 请求方法
     * @return int 响应状态码
     */
    int httpStatus(String url, String method) throws java.io.IOException, InterruptedException {
        var request = java.net.http.HttpRequest.newBuilder(java.net.URI.create(url))
                .timeout(java.time.Duration.ofSeconds(10))
                .method(method, java.net.http.HttpRequest.BodyPublishers.noBody())
                .build();
        return java.net.http.HttpClient.newHttpClient().send(request, java.net.http.HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    /**
     * 清理存储配置与读地址缓存，配置变更后调用。
     */
    private void invalidateStorageCaches() {
        objectStorageService.invalidatePrivacyChecks();
        mediaAccessService.invalidate();
    }

    /**
     * 获取全站默认对象存储配置。
     *
     * @return Mono<ObjectStorageConfig> 全站对象存储配置
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getPlatformObjectStorageConfig() {
        // 仅在服务端解密密钥，普通用户永远无法读取对象存储密钥。
        return Mono.deferContextual(context -> context.hasKey(TeamScope.STORAGE_KEY)
                ? (context.<String>get(TeamScope.STORAGE_KEY).isBlank()
                    ? Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "任务创建时未选择对象存储"))
                    : context.getOrDefault(TeamScope.IN_FLIGHT_KEY, false)
                        ? repository.getObjectStorageForCleanup(context.get(TeamScope.STORAGE_KEY)).contextWrite(active -> active.put(TeamScope.SYSTEM_KEY, true))
                        : repository.getPlatformObjectStorage(context.get(TeamScope.STORAGE_KEY)))
                : repository.getDefaultPlatformObjectStorage())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToConfigureDefaultObjectStorage"))))
                .flatMap(record -> decryptObjectStorage(record).map(config -> {
            try {
                objectStorageService.validate(config);
            } catch (BusinessException exception) {
                log.info("全站默认对象存储配置不完整: storageId={}", record.getStorageId());
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToCompleteDefaultObjectStorageConfiguration"));
            }
            return config;
        }));
    }

    /**
     * 按已保存的配置标识读取原文使用的对象存储配置。
     * @param storageId String 存储配置标识
     * @return Mono<ObjectStorageConfig> 解密后的服务端配置
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getPlatformObjectStorageConfig(String storageId) {
        return repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "原文对象存储配置已不存在")))
                .flatMap(this::decryptObjectStorage);
    }

    /**
     * 为待删除实际对象读取原存储，停用的配置也必须完成清理。
     * @param storageId 原配置标识
     * @return 服务端解密后的原存储
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getObjectStorageForCleanup(String storageId) {
        return repository.getObjectStorageForCleanup(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "待清理对象的原存储配置不存在")))
                .flatMap(this::decryptObjectStorage);
    }

    /**
     * 解密对象存储记录
     *
     * @param record UserObjectStorageRecord 对象存储记录
     * @return Mono<ObjectStorageConfig> 对象存储配置
     */
    private Mono<PersistenceDtos.ObjectStorageConfig> decryptObjectStorage(PersistenceRecords.UserObjectStorageRecord record) {
        // 访问密钥和SecretKey分别解密后还原为业务配置。
        return Mono.zip(PersistenceSupport.decryptSecret(properties, record.getAccessKeyEncrypted()), PersistenceSupport.decryptSecret(properties, record.getSecretKeyEncrypted()))
                .map(tuple -> new PersistenceDtos.ObjectStorageConfig(record.getProvider(), tuple.getT1(), tuple.getT2(), record.getBucket(), record.getRegion(), record.getEndpoint(), record.getDirectory(), record.getPublicBaseUrl(), record.getStorageId(), record.getName(), record.getLastTestedAt(), record.getDefaultStorage()));
    }

    /**
     * 读取用于签发读地址的全部对象存储配置，包含其他团队的配置，仅供服务端内部签名使用。
     *
     * @return Mono<List<ObjectStorageConfig>> 对象存储配置列表
     */
    public Mono<List<PersistenceDtos.ObjectStorageConfig>> listSigningObjectStorageConfigs() {
        return repository.listPlatformObjectStorages().concatMap(this::decryptObjectStorage).collectList();
    }

    /**
     * 查询全站对象存储响应列表。
     *
     * @return Mono<List<JSONObject>> 全站对象存储JSON列表
     */
    public Mono<List<JSONObject>> getPlatformObjectStorages() {
        // 管理员配置接口需要完整对象存储信息，密钥只在管理员鉴权后返回。
        return TeamScope.current().flatMap(scope -> repository.listPlatformObjectStorages().concatMap(record -> {
            if (scope.teamId() == 0 || java.util.Objects.equals(record.getTeamId(), scope.teamId())) return decryptObjectStorage(record).map(config -> {
                JSONObject item = JSON.parseObject(JSON.toJSONString(config)); item.put("ownerTeamId", record.getTeamId()); return item;
            });
            JSONObject item = new JSONObject();
            item.put("id", record.getStorageId()); item.put("name", record.getName()); item.put("provider", record.getProvider());
            item.put("ownerTeamId", record.getTeamId()); item.put("readOnly", true);
            return Mono.just(item);
        }).collectList());
    }
}
