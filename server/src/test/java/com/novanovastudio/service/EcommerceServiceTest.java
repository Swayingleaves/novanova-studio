package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos.*;
import com.novanovastudio.dto.EcommerceDtos.*;
import com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse;
import com.novanovastudio.repository.EcommerceRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Mono;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 电商工具配置及任务提交边界验证。
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-14 11:00
 */
class EcommerceServiceTest {
    private final EcommerceRepository repository = mock(EcommerceRepository.class);
    private final CurrentUserProvider users = mock(CurrentUserProvider.class);
    private final AiTaskService tasks = mock(AiTaskService.class);
    private final PersistenceService media = mock(PersistenceService.class);
    private final EcommerceService service = new EcommerceService(repository, users, tasks, media, mock(com.novanovastudio.storage.MediaAccessService.class));
    private final Input input = new Input("productImage", 1, "studio", "model", "21:9", "4K", "high", 2, "暖光", List.of("photo"), null, Map.of(), null, null);
    private final Submission submission = new Submission(UUID.randomUUID(), BigDecimal.ONE, input);

    /** 初始化工具和已授权用户。 */
    EcommerceServiceTest() {
        Settings settings = new Settings("主图", "说明", true, List.of("model"), "model",
                "内部主图指令", List.of(new Template("studio", "棚拍", "内部棚拍指令", "棚拍", "柔光", "/ecommerce/templates/productImage-studio.webp")));
        for (String key : List.of("productImage", "studio", "referenceDesign", "recolor", "retouch", "poster")) {
            when(repository.tool(key)).thenReturn(Mono.just(new Tool(key, 1, settings)));
        }
        when(users.currentUserId()).thenReturn(Mono.just(42L));
    }

    /** 公开工具返回不包含系统或模板指令。 */
    @Test
    void publicSettings() {
        String response = JSON.toJSONString(service.tool("productImage", false).block());
        assertFalse(response.contains("内部"));
        assertTrue(response.contains("studio"));
        assertTrue(response.contains("柔光"));
        assertTrue(response.contains("/ecommerce/templates/productImage-studio.webp"));
    }

    /** 普通成员无法获取管理信息。 */
    @Test
    void deniedAdmin() {
        when(users.currentUser()).thenReturn(Mono.just(new CurrentUser(42L, "buyer@example.com", "user", 1)));
        assertThrows(BusinessException.class, () -> service.tool("productImage", true).block());
    }

    /** 相同提交标识的请求读取同一任务，不再次调用模型或扣费。 */
    @Test
    void replay() {
        AiGenerationTaskResponse previous = mock(AiGenerationTaskResponse.class);
        when(repository.existing(0, 42, submission.requestId())).thenReturn(Mono.just("task"));
        when(tasks.getTask("task")).thenReturn(Mono.just(previous));
        assertSame(previous, service.create(submission).block());
        verify(tasks, never()).createTask(any(), any());
        verifyNoInteractions(media);
    }

    /** 真实报价变化时拒绝创建任务，报价依据完整模板及有归属的图片。 */
    @Test
    void changedPrice() {
        when(repository.existing(0, 42, submission.requestId())).thenReturn(Mono.empty());
        when(tasks.requireImageToImage("model")).thenReturn(Mono.empty());
        when(media.getMediaInfo("photo")).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.TEN));
        assertThrows(BusinessException.class, () -> service.create(submission).block());
        var request = ArgumentCaptor.forClass(CreateAiTaskRequest.class);
        verify(tasks).quoteTaskCredits(request.capture());
        assertTrue(request.getValue().prompt().contains("内部棚拍指令"));
        assertEquals("ecommerce", request.getValue().generationSource());
        assertEquals("photo", request.getValue().references().getFirst().storageKey());
        assertEquals(2, request.getValue().parameters().get("count"));
        assertEquals("high", request.getValue().parameters().get("quality"));
        assertEquals("21:9", request.getValue().parameters().get("size"));
        assertEquals("4K", request.getValue().parameters().get("resolution"));
        verify(tasks, never()).createTask(any(), any());
    }

    /**
     * 构造单张商品图的工具输入。
     * @param key 工具标识
     * @param design 设计图
     * @param options 专属参数
     * @return 报价请求
     */
    private Input inputFor(String key, String design, Map<String,String> options) {
        return new Input(key, 1, "studio", "model", "1:1", "2K", "medium", 1, "", List.of("photo"), design, options, null, null);
    }

    /** 不允许设计图与商品图混用或把局部处理转入重绘。 */
    @Test
    void rejectsWrongRoles() {
        for (Input wrong : List.of(inputFor("referenceDesign", "photo", Map.of("构图","是")),
                inputFor("referenceDesign", "design", Map.of()), inputFor("studio", "design", Map.of()),
                inputFor("retouch", null, Map.of("选区","是")), inputFor("recolor", null, Map.of("目标色","红")),
                inputFor("recolor", null, Map.of("智能识别","是")))) {
            assertThrows(BusinessException.class, () -> service.quote(wrong).block());
        }
        verifyNoInteractions(tasks, media, mock(com.novanovastudio.storage.MediaAccessService.class));
    }

    /** 设计参考图固定在最后。 */
    @Test
    void usesSeparateDesign() {
        when(tasks.requireImageToImage("model")).thenReturn(Mono.empty());
        when(media.getMediaInfo(anyString())).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        service.quote(inputFor("referenceDesign", "design", Map.of("构图","是"))).block();
        var request = ArgumentCaptor.forClass(CreateAiTaskRequest.class);
        verify(tasks).quoteTaskCredits(request.capture());
        assertEquals(List.of("photo","design"), request.getValue().references().stream().map(AiTaskMediaReference::storageKey).toList());
        assertTrue(request.getValue().prompt().contains("仅参考以下元素：构图"));
    }

    /** 识别只在主动选择时创建文本报价。 */
    @Test
    void recognitionUsesTextQuote() {
        when(media.getMediaInfo("photo")).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        service.quote(inputFor("studio", null, Map.of("智能识别","是"))).block();
        verify(tasks).quoteTaskCredits(argThat(request -> "text".equals(request.taskType()) && !request.prompt().contains("内部")));
        verify(tasks, never()).createTask(any(), any());
    }

    /** 商品标志也需要素材访问权限。 */
    @Test
    void checksLogoBeforeSave() {
        var profile = new Profile(new Details("水杯",null,null,null,null,null,null), List.of("photo"), "logo");
        when(media.getMediaInfo("photo")).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(media.getMediaInfo("logo")).thenReturn(Mono.empty());
        assertThrows(BusinessException.class, () -> service.saveProduct(new Product(null,0,profile)).block());
        verify(repository, never()).saveProduct(anyLong(), anyLong(), any());
    }

    /** 海报底图不允许夹带价格或品牌图，整图只接受合法金额。 */
    @Test
    void posterModesAreDistinct() {
        for (Map<String,String> options : List.of(Map.of("模式","底图","价格","12.30"),
                Map.of("模式","整图","标题","上新","价格","1.999"), Map.of("模式","整图"))) {
            assertThrows(BusinessException.class, () -> service.quote(inputFor("poster", null, options)).block());
        }
        verifyNoInteractions(tasks, media, mock(com.novanovastudio.storage.MediaAccessService.class));
    }

    /** 整图任务按顺序传入商品和品牌标志，保留价格末尾的零。 */
    @Test
    void posterQuoteIncludesLogo() {
        when(tasks.requireImageToImage("model")).thenReturn(Mono.empty());
        when(media.getMediaInfo(anyString())).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        service.quote(new Input("poster",1,"studio","model","1:1","2K","medium",1,"",List.of("photo"),null,
                Map.of("模式","整图","标题","上新","价格","129.90"),null,"logo")).block();
        var request = ArgumentCaptor.forClass(CreateAiTaskRequest.class);
        verify(tasks).quoteTaskCredits(request.capture());
        assertTrue(request.getValue().prompt().contains("129.90"));
        assertEquals("logo", request.getValue().references().getLast().storageKey());
    }

    /**
     * 构建测试用的海报文档。
     * @param price 商品售价
     * @return 可编辑的海报正文
     */
    private PosterDocument document(String price) {
        var layers = List.of("title","base","price","subtitle","logo").stream().map(kind ->
                new PosterLayer(kind,0,0,900,kind.equals("price") ? price : "","notoSansSc",30,false,"#111111","left")).toList();
        return new PosterDocument("photo","logo",1080,1440,"launch","#ffffff",layers);
    }

    /** 无权读取品牌素材时拒绝写入，不能生成或扣费。 */
    @Test
    void draftRequiresAllImages() {
        when(media.getMediaInfo("photo")).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        when(media.getMediaInfo("logo")).thenReturn(Mono.empty());
        assertThrows(BusinessException.class, () -> service.savePosterDraft(new PosterDraft(null,0,"新品",document("12.50"))).block());
        verify(repository, never()).savePosterDraft(anyLong(),anyLong(),any());
        verifyNoInteractions(tasks);
    }

    /** 当前用户和团队的版本更新冲突后，拒绝覆盖旧稿。 */
    @Test
    void draftConflict() {
        when(media.getMediaInfo(anyString())).thenReturn(Mono.just(new UploadedMediaResponse(
                "photo", "preview", 1L, "image/png", 100, 100, null, null)));
        var draft = new PosterDraft(UUID.randomUUID(),2,"试稿",document("58.00"));
        when(repository.savePosterDraft(0,42,draft)).thenReturn(Mono.empty());
        assertThrows(BusinessException.class, () -> service.savePosterDraft(draft).block());
        verify(repository).savePosterDraft(0,42,draft);
        verifyNoInteractions(tasks);
    }

    /** 没有归属记录的草稿不能读取或删除。 */
    @Test
    void draftScope() {
        var id = UUID.randomUUID();
        var deletion = new DeletePosterDraft(id,1);
        when(repository.posterDraft(0,42,id)).thenReturn(Mono.empty());
        when(repository.deletePosterDraft(0,42,deletion)).thenReturn(Mono.just(0L));
        assertThrows(BusinessException.class, () -> service.posterDraft(id).block());
        assertThrows(BusinessException.class, () -> service.deletePosterDraft(deletion).block());
    }
}
