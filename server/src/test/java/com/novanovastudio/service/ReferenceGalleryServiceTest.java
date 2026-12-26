package com.novanovastudio.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.controller.LocalStorageController;
import com.novanovastudio.controller.ReferenceGalleryController;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.entity.ReferenceGalleryItem;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ReferenceGalleryRepository;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.LocalFileObjectStorageProviderAdapter;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.storage.ObjectStorageService;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.web.reactive.server.WebTestClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 参考图库业务服务单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:05:00
 */
class ReferenceGalleryServiceTest {
    private final ReferenceGalleryRepository repository = mock(ReferenceGalleryRepository.class);
    private final CurrentUserProvider userProvider = mock(CurrentUserProvider.class);
    private final AdminGuard adminGuard = mock(AdminGuard.class);
    private final PersistenceRepository mediaRepository = mock(PersistenceRepository.class);
    private final MediaAccessService mediaAccessService = mock(MediaAccessService.class);
    private final ReferenceGalleryService service = new ReferenceGalleryService(
            repository, userProvider, adminGuard, mediaRepository, mediaAccessService);

    /** 不同用户重新进入服装库时，过期的上传地址应从创建人的媒体记录重新签发。 */
    @Test
    void shouldRefreshExpiredUploadForAnotherViewer() {
        var upload = uploadedImage();
        var item = uploadedItem();
        var other = uploadedItem();
        other.setId("ref_2");
        other.setUserId("9");
        var external = new ReferenceGalleryItem();
        external.setImageUrl("https://images.example.org/coat.png?size=large");
        external.setThumbnailUrl("https://images.example.org/coat.png?size=small");
        when(userProvider.optionalCurrentUser()).thenReturn(Mono.just(new CurrentUser(7L, "viewer@example.org", "user", 1)));
        when(repository.listItems(any())).thenReturn(Flux.just(item, external, other));
        when(repository.countItems(any())).thenReturn(Mono.just(3L));
        when(repository.listCategories("costume", null)).thenReturn(Flux.empty());
        when(repository.listSubCategories("costume", null, null)).thenReturn(Flux.empty());
        when(repository.listAngles("costume")).thenReturn(Flux.empty());
        when(mediaRepository.getMediaBatchByKeys(List.of("image:coat"))).thenReturn(Flux.just(upload));
        String preview = upload.getObjectStorageUrl() + "?signature=fresh";
        when(mediaAccessService.sign(upload, MediaAccessService.Purpose.PREVIEW))
                .thenReturn(Mono.just(new MediaAccessService.Access(preview, "2030-01-01T00:00:00Z")));

        var response = service.listItems(new ReferenceGalleryDtos.ListItemsQuery(
                "costume", null, null, null, null, false, null, 1, 24)).block();

        assertThat(response.items()).hasSize(3);
        var first = response.items().getFirst();
        assertThat(first.owner()).isFalse();
        assertThat(first.imageUrl()).isEqualTo(preview);
        assertThat(first.thumbnailUrl()).isEqualTo(preview);
        assertThat(((Map<?, ?>) first.metadata().get("objectStorage")).get("url")).isEqualTo(preview);
        assertThat(item.getImageUrl()).endsWith("signature=expired");
        assertThat(response.items().get(1).imageUrl()).isEqualTo(external.getImageUrl());
        assertThat(response.items().get(1).thumbnailUrl()).isEqualTo(external.getThumbnailUrl());
        assertThat(response.items().get(2).imageUrl()).isEmpty();
    }

    /**
     * 用本地私有图片验证旧签名失效、新增保存、重新预览及附件下载。
     *
     * @param directory 私有存储临时目录
     * @throws IOException 写入测试图片失败时抛出
     */
    @Test
    void shouldReadAndDownloadPrivateImageAfterOriginalLinkExpires(@TempDir Path directory) throws IOException {
        var properties = new NovanovaProperties();
        properties.getApp().setSecretKey("test-reference-gallery-local-storage");
        properties.getObjectStorage().getLocalStorage().setRootDir(directory.toString());
        var adapter = new LocalFileObjectStorageProviderAdapter(properties);
        var config = new PersistenceDtos.ObjectStorageConfig("localStorage", "", "", "", "", "", "images",
                "https://media.example.test", "local-1", "本地存储", "", true);
        var objectStorageConfigService = mock(ObjectStorageConfigService.class);
        when(objectStorageConfigService.listSigningObjectStorageConfigs()).thenReturn(Mono.just(List.of(config)));
        when(objectStorageConfigService.getObjectStorageForCleanup(config.id())).thenReturn(Mono.just(config));
        @SuppressWarnings("unchecked")
        ObjectProvider<ObjectStorageConfigService> provider = mock(ObjectProvider.class);
        when(provider.getObject()).thenReturn(objectStorageConfigService);
        var access = new MediaAccessService(provider, new ObjectStorageService(List.of(adapter)), properties);
        var gallery = new ReferenceGalleryService(repository, userProvider, adminGuard, mediaRepository, access);
        var client = WebTestClient.bindToController(new LocalStorageController(adapter), new ReferenceGalleryController(gallery)).build();

        // 首次上传链接已过期，直接读取和匿名读取都应被拒绝。
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", output);
        byte[] bytes = output.toByteArray();
        var media = uploadedImage();
        media.setObjectStorageConfigId(config.id());
        media.setObjectStorageProvider(config.provider());
        String key = media.getObjectStorageKey();
        String stable = adapter.putObject(config, key, new ByteArrayInputStream(bytes), bytes.length, "image/png");
        media.setObjectStorageUrl(stable);
        String expired = adapter.createReadUrl(config, key, "coat.png", "image/png", false, Instant.now().minusSeconds(30));
        client.get().uri(URI.create(expired)).exchange().expectStatus().isForbidden();
        client.get().uri(URI.create(stable)).exchange().expectStatus().isForbidden();

        // 保存时从上传记录获取持久地址，立即返回的预览地址也必须可用。
        when(adminGuard.requireAdmin()).thenReturn(Mono.just(new CurrentUser(1L, "admin@example.org", "admin", 1)));
        when(mediaRepository.getMedia(1L, "image:coat")).thenReturn(Mono.just(media));
        var saved = new java.util.concurrent.atomic.AtomicReference<ReferenceGalleryItem>();
        when(repository.insertItem(any())).thenAnswer(call -> {
            saved.set(call.getArgument(0));
            return Mono.just(saved.get());
        });
        var created = gallery.createItem(new ReferenceGalleryDtos.CreateItemRequest(
                "costume", "外套", null, null, null, null, expired, expired,
                Map.of("storageKey", "image:coat", "objectStorage", Map.of("key", key, "url", expired)))).block();
        var item = saved.get();
        assertThat(item.getImageUrl()).isEqualTo(stable);
        assertThat(item.getThumbnailUrl()).isEqualTo(stable);
        assertThat(((Map<?, ?>) item.getMetadata().get("objectStorage")).get("url")).isEqualTo(stable);
        client.get().uri(URI.create(created.imageUrl())).exchange().expectStatus().isOk().expectBody(byte[].class).isEqualTo(bytes);

        // 模拟新会话读到旧版条目，检查预览与附件均可读回原文件。
        access.invalidate();
        item.setImageUrl(expired);
        item.setThumbnailUrl(expired);
        when(userProvider.optionalCurrentUser()).thenReturn(Mono.just(new CurrentUser(7L, "viewer@example.org", "user", 1)));
        when(repository.listItems(any())).thenReturn(Flux.just(item));
        when(repository.countItems(any())).thenReturn(Mono.just(1L));
        when(repository.listCategories("costume", null)).thenReturn(Flux.empty());
        when(repository.listSubCategories("costume", null, null)).thenReturn(Flux.empty());
        when(repository.listAngles("costume")).thenReturn(Flux.empty());
        when(repository.findById(item.getId())).thenReturn(Mono.just(item));
        when(mediaRepository.getMediaBatchByKeys(List.of("image:coat"))).thenReturn(Flux.just(media));
        var preview = gallery.listItems(new ReferenceGalleryDtos.ListItemsQuery(
                "costume", null, null, null, null, false, null, 1, 24)).block().items().getFirst();
        assertThat(preview.thumbnailUrl()).isEqualTo(preview.imageUrl()).isNotEqualTo(expired);
        client.get().uri(URI.create(preview.imageUrl())).exchange().expectStatus().isOk()
                .expectHeader().valueMatches("Content-Disposition", "inline.*")
                .expectBody(byte[].class).isEqualTo(bytes);
        var download = client.get().uri("/api/v1/referenceGallery/getDownloadUrl?id={id}", item.getId())
                .exchange().expectStatus().isOk().expectBody(com.alibaba.fastjson2.JSONObject.class).returnResult().getResponseBody();
        client.get().uri(URI.create(download.getString("data"))).exchange().expectStatus().isOk()
                .expectHeader().valueMatches("Content-Disposition", "attachment.*")
                .expectBody(byte[].class).isEqualTo(bytes);
    }

    /** 已下架条目、其他用户的图片和后来替换的私有文件均不得获取下载签名。 */
    @Test
    void shouldRejectDisabledAndMismatchedDownloads() {
        var item = uploadedItem();
        item.setStatus(0);
        when(repository.findById(item.getId())).thenReturn(Mono.just(item));
        assertThatThrownBy(() -> service.getDownloadUrl(item.getId()).block()).isInstanceOf(BusinessException.class);
        verifyNoInteractions(mediaRepository, mediaAccessService);
        item.setStatus(1);
        item.setUserId("9");
        when(mediaRepository.getMediaBatchByKeys(List.of("image:coat"))).thenReturn(Flux.just(uploadedImage()));
        assertThatThrownBy(() -> service.getDownloadUrl(item.getId()).block()).isInstanceOf(BusinessException.class);
        item.setUserId("1");
        var replacement = uploadedImage();
        replacement.setObjectStorageKey("images/replacement.png");
        when(mediaRepository.getMediaBatchByKeys(List.of("image:coat"))).thenReturn(Flux.just(replacement));
        assertThatThrownBy(() -> service.getDownloadUrl(item.getId()).block()).isInstanceOf(BusinessException.class);
        verifyNoInteractions(mediaAccessService);
    }

    /** 不能把未签名的私有地址当成成功的预览或下载地址。 */
    @Test
    void shouldKeepOtherItemsWhenOneImageCannotBeSigned() {
        var item = uploadedItem();
        var external = new ReferenceGalleryItem();
        external.setImageUrl("https://gallery.example.org/other.png?size=large");
        var media = uploadedImage();
        when(userProvider.optionalCurrentUser()).thenReturn(Mono.empty());
        when(repository.listItems(any())).thenReturn(Flux.just(item, external));
        when(repository.countItems(any())).thenReturn(Mono.just(2L));
        when(repository.listCategories("costume", null)).thenReturn(Flux.empty());
        when(repository.listSubCategories("costume", null, null)).thenReturn(Flux.empty());
        when(repository.listAngles("costume")).thenReturn(Flux.empty());
        when(repository.findById(item.getId())).thenReturn(Mono.just(item));
        when(mediaRepository.getMediaBatchByKeys(List.of("image:coat"))).thenReturn(Flux.just(media));
        when(mediaAccessService.sign(any(), any()))
                .thenReturn(Mono.just(new MediaAccessService.Access(media.getObjectStorageUrl(), null)));

        var items = service.listItems(new ReferenceGalleryDtos.ListItemsQuery(
                "costume", null, null, null, null, false, null, 1, 24)).block().items();
        assertThat(items.getFirst().imageUrl()).isEmpty();
        assertThat(items.getFirst().thumbnailUrl()).isEmpty();
        assertThat(items.getLast().imageUrl()).isEqualTo(external.getImageUrl());
        assertThatThrownBy(() -> service.getDownloadUrl(item.getId()).block()).isInstanceOf(BusinessException.class);
    }

    /**
     * 构造上传者已登记的私有图片。
     *
     * @return 持久化媒体记录
     */
    private PersistenceRecords.MediaFileRecord uploadedImage() {
        var media = new PersistenceRecords.MediaFileRecord();
        media.setStorageKey("image:coat");
        media.setUserId(1L);
        media.setKind("image");
        media.setObjectStorageConfigId("oss-1");
        media.setObjectStorageKey("images/coat.png");
        media.setObjectStorageUrl("https://media.example.test/images/coat.png");
        media.setMimeType("image/png");
        return media;
    }

    /**
     * 构造上传链接已过期的图库条目。
     *
     * @return 管理员创建的参考图
     */
    private ReferenceGalleryItem uploadedItem() {
        var item = new ReferenceGalleryItem();
        item.setId("ref_1");
        item.setLibraryType("costume");
        item.setTitle("外套");
        item.setUserId("1");
        item.setStatus(1);
        item.setImageUrl("https://media.example.test/images/coat.png?signature=expired");
        item.setThumbnailUrl(item.getImageUrl());
        item.setMetadata(Map.of("storageKey", "image:coat", "objectStorage",
                Map.of("key", "images/coat.png", "url", item.getImageUrl())));
        return item;
    }

    @Test
    void listItemsShouldRejectInvalidLibraryType() {
        assertThatThrownBy(() -> service.listItems(new ReferenceGalleryDtos.ListItemsQuery("unknown", null, null, null, null, false, null, 1, 24)))
                .isInstanceOf(BusinessException.class)
                .extracting(error -> ((BusinessException) error).getCode())
                .isEqualTo(ErrorCode.PARAM_INVALID);
    }

    @Test
    void listItemsShouldClampPageSizeAndReturnCategories() {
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
