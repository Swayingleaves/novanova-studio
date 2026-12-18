package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.entity.PersistenceRecords.MediaFileRecord;
import com.novanovastudio.entity.ReferenceGalleryItem;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ReferenceGalleryRepository;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import java.time.OffsetDateTime;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 参考图库业务服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:00:00
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ReferenceGalleryService {

    /** 合法的参考图库子类型集合。 */
    public static final Set<String> VALID_LIBRARY_TYPES = Set.of(
            "pose", "costume", "portrait", "character", "prop", "scene");

    /** 最大单页查询条数。 */
    private static final int MAX_PAGE_SIZE = 72;

    /** 参考图库仓储。 */
    private final ReferenceGalleryRepository repository;

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 管理员权限校验器。 */
    private final AdminGuard adminGuard;

    /** 管理员上传的原始媒体记录。 */
    private final PersistenceRepository mediaRepository;

    /** 按上传时使用的存储配置签发读地址。 */
    private final MediaAccessService mediaAccessService;

    /**
     * 分页查询参考图库条目及当前库的筛选项。
     *
     * @param rawQuery 原始查询参数
     * @return 分页结果与分类筛选项
     */
    public Mono<ReferenceGalleryDtos.ListItemsResponse> listItems(ReferenceGalleryDtos.ListItemsQuery rawQuery) {
        String libraryType = normalizeLibraryType(rawQuery.libraryType());
        int page = Math.max(1, rawQuery.page());
        int pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, rawQuery.pageSize()));
        ReferenceGalleryDtos.ListItemsQuery query = new ReferenceGalleryDtos.ListItemsQuery(
                libraryType,
                trimToNull(rawQuery.category()),
                trimToNull(rawQuery.subCategory()),
                trimToNull(rawQuery.angle()),
                trimToNull(rawQuery.styleGroup()),
                rawQuery.hotOnly(),
                trimToNull(rawQuery.keyword()),
                page,
                pageSize);

        return resolveIsAdmin()
                .flatMap(isAdmin -> {
                    Mono<List<ReferenceGalleryDtos.ItemResponse>> itemsMono = repository.listItems(query).collectList()
                            .flatMap(items -> previewItems(items, isAdmin));
                    Mono<Long> totalMono = repository.countItems(query);
                    Mono<List<String>> categoriesMono = repository.listCategories(libraryType, query.styleGroup()).collectList();
                    Mono<List<String>> subCategoriesMono = repository.listSubCategories(libraryType, query.category(), query.styleGroup()).collectList();
                    Mono<List<String>> anglesMono = repository.listAngles(libraryType).collectList();

                    return Mono.zip(itemsMono, totalMono, categoriesMono, subCategoriesMono, anglesMono)
                            .map(tuple -> new ReferenceGalleryDtos.ListItemsResponse(
                                    tuple.getT1(),
                                    tuple.getT2(),
                                    page,
                                    pageSize,
                                    tuple.getT3(),
                                    tuple.getT4(),
                                    tuple.getT5()));
                });
    }

    /**
     * 管理员新增参考图条目（对所有用户可见）。
     *
     * @param request 新增请求
     * @return 新增后的参考图响应
     */
    public Mono<ReferenceGalleryDtos.ItemResponse> createItem(ReferenceGalleryDtos.CreateItemRequest request) {
        String libraryType = normalizeLibraryType(request.libraryType());
        String title = trimToNull(request.title());
        String imageUrl = trimToNull(request.imageUrl());
        if (title == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "参考图标题不能为空"));
        }
        if (imageUrl == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "参考图地址不能为空"));
        }
        String thumbnailUrl = Objects.requireNonNullElse(trimToNull(request.thumbnailUrl()), imageUrl);

        return adminGuard.requireAdmin()
                .flatMap(admin -> {
                    String adminUserId = String.valueOf(admin.id());
                    OffsetDateTime now = OffsetDateTime.now();
                    ReferenceGalleryItem item = new ReferenceGalleryItem();
                    item.setId("ref_" + UUID.randomUUID().toString().replace("-", "").substring(0, 20));
                    item.setLibraryType(libraryType);
                    item.setTitle(title);
                    item.setCategory(trimToNull(request.category()));
                    item.setSubCategory(trimToNull(request.subCategory()));
                    item.setTags(normalizeTags(request.tags()));
                    item.setPromptKeywords(trimToNull(request.promptKeywords()));
                    item.setThumbnailUrl(thumbnailUrl);
                    item.setImageUrl(imageUrl);
                    item.setMetadata(request.metadata() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(request.metadata()));
                    item.setBuiltin(false);
                    item.setUserId(adminUserId);
                    item.setStatus(1);
                    item.setSortOrder(0);
                    item.setCreatedAt(now);
                    item.setUpdatedAt(now);

                    String storageKey = uploadedStorageKey(item);
                    if (storageKey == null) {
                        return saveItem(item, imageUrl);
                    }
                    // 新增时只能绑定当前管理员在本空间上传的图片，持久化地址取自媒体记录。
                    return mediaRepository.getMedia(admin.id(), storageKey)
                            .filter(media -> matchesUpload(item, media))
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "未找到本人上传的参考图")))
                            .flatMap(media -> {
                                if (imageUrl.equals(thumbnailUrl)) {
                                    item.setThumbnailUrl(media.getObjectStorageUrl());
                                }
                                item.setImageUrl(media.getObjectStorageUrl());
                                item.setMetadata(metadataWithImageUrl(item, item.getImageUrl()));
                                return signedImage(media, MediaAccessService.Purpose.PREVIEW)
                                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "无法生成参考图预览地址")))
                                        .flatMap(preview -> saveItem(item, preview));
                            });
                });
    }

    /**
     * 保存稳定地址，响应中单独返回本次预览地址。
     *
     * @param item 待写入的参考图
     * @param previewUrl 可立即读取的地址
     * @return 新增条目的响应
     */
    private Mono<ReferenceGalleryDtos.ItemResponse> saveItem(ReferenceGalleryItem item, String previewUrl) {
        return repository.insertItem(item)
                .doOnSuccess(saved -> log.info("管理员新增参考图成功: adminUserId={}, libraryType={}, id={}",
                        saved.getUserId(), saved.getLibraryType(), saved.getId()))
                .map(saved -> toResponse(saved, true, previewUrl));
    }

    /**
     * 批量读取当前页已发布图片的媒体记录，保持列表顺序及内置图片和外链的原地址。
     *
     * @param items 当前用户可见的参考图
     * @param isAdmin 当前用户是否有管理权限
     * @return 已更新预览地址的列表
     */
    private Mono<List<ReferenceGalleryDtos.ItemResponse>> previewItems(List<ReferenceGalleryItem> items, boolean isAdmin) {
        return publishedImages(items).flatMapMany(images -> Flux.fromIterable(items)
                .concatMap(item -> {
                    if (uploadedStorageKey(item) == null) {
                        return Mono.just(toResponse(item, isAdmin, item.getImageUrl()));
                    }
                    // 失效条目保留管理入口，不返回旧签名，也不阻断同页其他图片。
                    return Mono.justOrEmpty(images.get(item.getId()))
                            .flatMap(media -> signedImage(media, MediaAccessService.Purpose.PREVIEW))
                            .defaultIfEmpty("")
                            .map(url -> toResponse(item, isAdmin, url));
                })).collectList();
    }

    /**
     * 只为仍在图库展示的上传图片签发附件地址。
     *
     * @param id 参考图条目标识
     * @return 临时下载地址
     */
    public Mono<String> getDownloadUrl(String id) {
        return repository.findById(id)
                .filter(item -> item.getStatus() == 1)
                .flatMap(item -> publishedImages(List.of(item)).mapNotNull(images -> images.get(item.getId())))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "参考图不存在或不可下载")))
                .flatMap(media -> signedImage(media, MediaAccessService.Purpose.DOWNLOAD))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "无法生成参考图下载地址")));
    }

    /**
     * 依据图库已发布的条目匹配上传者和媒体，避免按浏览者身份查询管理员的文件。
     *
     * @param items 从图库查询出的可见条目
     * @return 条目标识到所属媒体的映射
     */
    private Mono<Map<String, MediaFileRecord>> publishedImages(List<ReferenceGalleryItem> items) {
        List<String> keys = items.stream().map(this::uploadedStorageKey).filter(Objects::nonNull).distinct().toList();
        if (keys.isEmpty()) {
            return Mono.just(Map.of());
        }
        // 图库全站可见，跨空间读取仅限库内已发布的存储键，签名前逐条核对创建人。
        return mediaRepository.getMediaBatchByKeys(keys)
                .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true))
                .collectMap(MediaFileRecord::getStorageKey)
                .map(records -> {
                    Map<String, MediaFileRecord> images = new LinkedHashMap<>();
                    for (ReferenceGalleryItem item : items) {
                        MediaFileRecord media = records.get(uploadedStorageKey(item));
                        if (matchesUpload(item, media)) {
                            images.put(item.getId(), media);
                        }
                    }
                    return images;
                });
    }

    /**
     * 提取管理员本地上传的媒体存储键。
     *
     * @param item 参考图条目
     * @return 媒体存储键，内置图和外链返回空
     */
    private String uploadedStorageKey(ReferenceGalleryItem item) {
        if (item.isBuiltin() || item.getMetadata() == null) {
            return null;
        }
        return item.getMetadata().get("storageKey") instanceof String key ? trimToNull(key) : null;
    }

    /**
     * 只允许条目创建人实际上传的图片参与签名。
     *
     * @param item 参考图条目
     * @param media 媒体记录
     * @return 是否为创建人上传的图片
     */
    private boolean matchesUpload(ReferenceGalleryItem item, MediaFileRecord media) {
        if (media == null || !"image".equals(media.getKind()) || media.getUserId() == null
                || !media.getUserId().toString().equals(item.getUserId())
                || !StringUtils.hasText(media.getObjectStorageKey()) || !StringUtils.hasText(media.getObjectStorageUrl())) {
            return false;
        }
        // 同一媒体存储键可以重新上传，不能把后来替换的私有文件发布到原图库。
        return item.getMetadata().get("objectStorage") instanceof Map<?, ?> storage
                && media.getObjectStorageKey().equals(storage.get("key"));
    }

    /**
     * 按实际用途签发临时地址，避免把未签名的私有地址当作可读链接。
     *
     * @param media 已确认归属的图片
     * @param purpose 预览或附件下载
     * @return 已签名的图片地址，签名服务未能生成有效地址时为空
     */
    private Mono<String> signedImage(MediaFileRecord media, MediaAccessService.Purpose purpose) {
        return mediaAccessService.sign(media, purpose)
                .filter(access -> StringUtils.hasText(access.expiresAt()) && StringUtils.hasText(access.url()))
                .map(MediaAccessService.Access::url);
    }

    /**
     * 管理员删除非内置参考图条目。
     *
     * @param id 条目 ID
     * @return 完成信号
     */
    public Mono<Void> deleteItem(String id) {
        String normalizedId = trimToNull(id);
        if (normalizedId == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "参考图ID不能为空"));
        }
        return adminGuard.requireAdmin()
                .flatMap(admin -> repository.findById(normalizedId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "参考图不存在")))
                        .flatMap(existing -> {
                            if (existing.isBuiltin()) {
                                return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "系统内置参考图不允许删除"));
                            }
                            return repository.deleteCustomItem(normalizedId)
                                    .doOnSuccess(rows -> log.info("管理员删除参考图成功: adminUserId={}, id={}, rows={}", admin.id(), normalizedId, rows))
                                    .then();
                        }));
    }

    private Mono<Boolean> resolveIsAdmin() {
        return currentUserProvider.optionalCurrentUser()
                .flatMap(user -> TeamScope.current()
                        .map(scope -> scope.teamId() > 0 ? "administrator".equals(scope.memberRole()) : "admin".equals(user.role())))
                .defaultIfEmpty(false);
    }

    private String normalizeLibraryType(String rawType) {
        String normalized = rawType == null ? "" : rawType.trim().toLowerCase(Locale.ROOT);
        if (!VALID_LIBRARY_TYPES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的参考图库类型: " + rawType);
        }
        return normalized;
    }

    private List<String> normalizeTags(List<String> rawTags) {
        if (rawTags == null || rawTags.isEmpty()) {
            return Collections.emptyList();
        }
        return rawTags.stream()
                .filter(tag -> tag != null && !tag.isBlank())
                .map(String::trim)
                .distinct()
                .limit(20)
                .toList();
    }

    private String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    /**
     * 同步媒体元数据中的原图地址，避免修改请求或数据库返回的嵌套对象。
     *
     * @param item 参考图条目
     * @param imageUrl 本次保存或展示所需的原图地址
     * @return 保留其他字段的媒体元数据
     */
    private Map<String, Object> metadataWithImageUrl(ReferenceGalleryItem item, String imageUrl) {
        Map<String, Object> metadata = item.getMetadata();
        if (uploadedStorageKey(item) == null || !(metadata.get("objectStorage") instanceof Map<?, ?> storage)) {
            return metadata == null ? Collections.emptyMap() : metadata;
        }
        var updated = new LinkedHashMap<>(metadata);
        var objectStorage = new LinkedHashMap<Object, Object>(storage);
        objectStorage.put("url", imageUrl);
        updated.put("objectStorage", objectStorage);
        return updated;
    }

    /**
     * 组装预览响应，只有原图与缩略图共用地址时才同步更新缩略图。
     *
     * @param item 参考图条目
     * @param isAdmin 是否有管理权限
     * @param imageUrl 当前可用的图片地址
     * @return 参考图响应
     */
    private ReferenceGalleryDtos.ItemResponse toResponse(ReferenceGalleryItem item, boolean isAdmin, String imageUrl) {
        boolean canManage = !item.isBuiltin() && isAdmin;
        return new ReferenceGalleryDtos.ItemResponse(
                item.getId(),
                item.getLibraryType(),
                item.getSourceItemId(),
                item.getTitle(),
                item.getCategory(),
                item.getSubCategory(),
                item.getTags() == null ? Collections.emptyList() : item.getTags(),
                item.getPromptKeywords(),
                Objects.equals(item.getThumbnailUrl(), item.getImageUrl()) ? imageUrl : item.getThumbnailUrl(),
                imageUrl,
                metadataWithImageUrl(item, imageUrl),
                item.isBuiltin(),
                canManage,
                item.getCreatedAt() == null ? null : item.getCreatedAt().toString());
    }
}
