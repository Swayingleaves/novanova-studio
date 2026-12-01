package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.entity.ReferenceGalleryItem;
import com.novanovastudio.repository.ReferenceGalleryRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.OffsetDateTime;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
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

        return currentUserProvider.optionalCurrentUser()
                .map(user -> String.valueOf(user.id()))
                .defaultIfEmpty("")
                .flatMap(userId -> {
                    String effectiveUserId = userId.isBlank() ? null : userId;
                    Mono<List<ReferenceGalleryItem>> itemsMono = repository.listItems(query, effectiveUserId).collectList();
                    Mono<Long> totalMono = repository.countItems(query, effectiveUserId);
                    Mono<List<String>> categoriesMono = repository.listCategories(libraryType, query.styleGroup(), effectiveUserId).collectList();
                    Mono<List<String>> subCategoriesMono = repository.listSubCategories(libraryType, query.category(), query.styleGroup(), effectiveUserId).collectList();
                    Mono<List<String>> anglesMono = repository.listAngles(libraryType, effectiveUserId).collectList();

                    return Mono.zip(itemsMono, totalMono, categoriesMono, subCategoriesMono, anglesMono)
                            .map(tuple -> new ReferenceGalleryDtos.ListItemsResponse(
                                    tuple.getT1().stream().map(item -> toResponse(item, effectiveUserId)).toList(),
                                    tuple.getT2(),
                                    page,
                                    pageSize,
                                    tuple.getT3(),
                                    tuple.getT4(),
                                    tuple.getT5()));
                });
    }

    /**
     * 新增用户自定义参考图条目。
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
        String thumbnailUrl = trimToNull(request.thumbnailUrl());
        if (thumbnailUrl == null) {
            thumbnailUrl = imageUrl;
        }
        String finalThumbnailUrl = thumbnailUrl;

        return currentUserProvider.currentUserId()
                .map(String::valueOf)
                .flatMap(userId -> {
                    OffsetDateTime now = OffsetDateTime.now();
                    ReferenceGalleryItem item = new ReferenceGalleryItem();
                    item.setId("ref_" + UUID.randomUUID().toString().replace("-", "").substring(0, 20));
                    item.setLibraryType(libraryType);
                    item.setTitle(title);
                    item.setCategory(trimToNull(request.category()));
                    item.setSubCategory(trimToNull(request.subCategory()));
                    item.setTags(normalizeTags(request.tags()));
                    item.setPromptKeywords(trimToNull(request.promptKeywords()));
                    item.setThumbnailUrl(finalThumbnailUrl);
                    item.setImageUrl(imageUrl);
                    item.setMetadata(request.metadata() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(request.metadata()));
                    item.setBuiltin(false);
                    item.setUserId(userId);
                    item.setStatus(1);
                    item.setSortOrder(0);
                    item.setCreatedAt(now);
                    item.setUpdatedAt(now);

                    return repository.insertItem(item)
                            .doOnSuccess(saved -> log.info("用户新增参考图成功: userId={}, libraryType={}, id={}", userId, libraryType, saved.getId()))
                            .map(saved -> toResponse(saved, userId));
                });
    }

    /**
     * 删除当前用户自建的参考图条目。
     *
     * @param id 条目 ID
     * @return 完成信号
     */
    public Mono<Void> deleteItem(String id) {
        String normalizedId = trimToNull(id);
        if (normalizedId == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "参考图ID不能为空"));
        }
        return currentUserProvider.currentUserId()
                .map(String::valueOf)
                .flatMap(userId -> repository.findById(normalizedId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "参考图不存在")))
                        .flatMap(existing -> {
                            if (existing.isBuiltin()) {
                                return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "系统内置参考图不允许删除"));
                            }
                            if (!userId.equals(existing.getUserId())) {
                                return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "无权删除他人的参考图"));
                            }
                            return repository.deleteUserItem(normalizedId, userId)
                                    .doOnSuccess(rows -> log.info("用户删除参考图成功: userId={}, id={}, rows={}", userId, normalizedId, rows))
                                    .then();
                        }));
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

    private ReferenceGalleryDtos.ItemResponse toResponse(ReferenceGalleryItem item, String currentUserId) {
        boolean owner = !item.isBuiltin() && currentUserId != null && currentUserId.equals(item.getUserId());
        return new ReferenceGalleryDtos.ItemResponse(
                item.getId(),
                item.getLibraryType(),
                item.getSourceItemId(),
                item.getTitle(),
                item.getCategory(),
                item.getSubCategory(),
                item.getTags() == null ? Collections.emptyList() : item.getTags(),
                item.getPromptKeywords(),
                item.getThumbnailUrl(),
                item.getImageUrl(),
                item.getMetadata() == null ? Collections.emptyMap() : item.getMetadata(),
                item.isBuiltin(),
                owner,
                item.getCreatedAt() == null ? null : item.getCreatedAt().toString());
    }
}
