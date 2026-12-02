package com.novanovastudio.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.entity.ReferenceGalleryItem;
import com.novanovastudio.repository.ReferenceGalleryRepository;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import java.util.List;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 参考图库业务服务单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:05:00
 */
class ReferenceGalleryServiceTest {

    @Test
    void listItemsShouldRejectInvalidLibraryType() {
        ReferenceGalleryRepository repository = mock(ReferenceGalleryRepository.class);
        CurrentUserProvider userProvider = mock(CurrentUserProvider.class);
        AdminGuard adminGuard = mock(AdminGuard.class);
        ReferenceGalleryService service = new ReferenceGalleryService(repository, userProvider, adminGuard);

        assertThatThrownBy(() -> service.listItems(new ReferenceGalleryDtos.ListItemsQuery("unknown", null, null, null, null, false, null, 1, 24)))
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).getCode())
                .isEqualTo(ErrorCode.PARAM_INVALID);
    }

    @Test
    void listItemsShouldClampPageSizeAndReturnCategories() {
        ReferenceGalleryRepository repository = mock(ReferenceGalleryRepository.class);
        CurrentUserProvider userProvider = mock(CurrentUserProvider.class);
        AdminGuard adminGuard = mock(AdminGuard.class);
        ReferenceGalleryService service = new ReferenceGalleryService(repository, userProvider, adminGuard);

        ReferenceGalleryItem item = new ReferenceGalleryItem();
        item.setId("builtin_pose_1");
        item.setLibraryType("pose");
        item.setTitle("标准站姿");
        item.setCategory("全身单人・标准系");
        item.setSubCategory("站姿");
        item.setTags(List.of("站姿", "正面"));
        item.setThumbnailUrl("/reference-gallery/pose/thumbs/1.jpg");
        item.setImageUrl("/reference-gallery/pose/img/1.png");
        item.setBuiltin(true);

        when(userProvider.optionalCurrentUser()).thenReturn(Mono.empty());
        when(repository.listItems(any())).thenReturn(Flux.just(item));
        when(repository.countItems(any())).thenReturn(Mono.just(1L));
        when(repository.listCategories("pose", null)).thenReturn(Flux.just("全身单人・标准系"));
        when(repository.listSubCategories("pose", null, null)).thenReturn(Flux.just("站姿"));
        when(repository.listAngles("pose")).thenReturn(Flux.just("正面"));

        ReferenceGalleryDtos.ListItemsResponse response = service
                .listItems(new ReferenceGalleryDtos.ListItemsQuery("POSE", null, null, null, null, false, null, 0, 500))
                .block();

        assertThat(response).isNotNull();
        assertThat(response.page()).isEqualTo(1);
        assertThat(response.pageSize()).isEqualTo(72);
        assertThat(response.total()).isEqualTo(1L);
        assertThat(response.items()).hasSize(1);
        assertThat(response.items().get(0).builtin()).isTrue();
        assertThat(response.categories()).containsExactly("全身单人・标准系");
        assertThat(response.subCategories()).containsExactly("站姿");
        assertThat(response.angles()).containsExactly("正面");
    }

    @Test
    void createItemShouldRequireAdminPermission() {
        ReferenceGalleryRepository repository = mock(ReferenceGalleryRepository.class);
        CurrentUserProvider userProvider = mock(CurrentUserProvider.class);
        AdminGuard adminGuard = mock(AdminGuard.class);
        ReferenceGalleryService service = new ReferenceGalleryService(repository, userProvider, adminGuard);

        when(adminGuard.requireAdmin()).thenReturn(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "无权限")));

        ReferenceGalleryDtos.CreateItemRequest request = new ReferenceGalleryDtos.CreateItemRequest(
                "pose", "测试姿势", "全身", "站姿", List.of("站姿"), null, null, "/img/test.png", null);

        assertThatThrownBy(() -> service.createItem(request).block())
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).getCode())
                .isEqualTo(ErrorCode.PERMISSION_DENIED);
    }

    @Test
    void deleteItemShouldForbidDeletingBuiltinItem() {
        ReferenceGalleryRepository repository = mock(ReferenceGalleryRepository.class);
        CurrentUserProvider userProvider = mock(CurrentUserProvider.class);
        AdminGuard adminGuard = mock(AdminGuard.class);
        ReferenceGalleryService service = new ReferenceGalleryService(repository, userProvider, adminGuard);

        ReferenceGalleryItem builtin = new ReferenceGalleryItem();
        builtin.setId("builtin_pose_1");
        builtin.setBuiltin(true);

        when(adminGuard.requireAdmin()).thenReturn(Mono.just(new CurrentUser(1L, "admin@admin.com", "admin", 1)));
        when(repository.findById("builtin_pose_1")).thenReturn(Mono.just(builtin));

        assertThatThrownBy(() -> service.deleteItem("builtin_pose_1").block())
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).getCode())
                .isEqualTo(ErrorCode.PERMISSION_DENIED);
    }
}
