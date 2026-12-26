package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.QuoteResponse;
import com.novanovastudio.dto.ViralCloneDtos.Template;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.dto.ViralCloneDtos.ToolSettings;
import com.novanovastudio.repository.ViralCloneBlueprintRepository;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.service.AiTaskService.VideoCloneModelProfile;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.ViralCloneJobQueue;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻报价测试：验证视频拆解文本模型是否按 Token 计费时正确透出标记。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 17:30:00
 */
class ViralCloneServiceQuoteTest {

    private ViralCloneRepository repository;
    private AiTaskService tasks;
    private PersistenceService media;
    private ViralCloneService service;
    private CloneInput input;

    @BeforeEach
    void setUp() {
        repository = mock(ViralCloneRepository.class);
        tasks = mock(AiTaskService.class);
        media = mock(PersistenceService.class);
        service = new ViralCloneService(
                repository,
                mock(ViralCloneBlueprintRepository.class),
                mock(CurrentUserProvider.class),
                tasks,
                media,
                mock(MediaAccessService.class),
                mock(ViralCloneJobQueue.class));

        Tool tool = new Tool("singleShot", 1L, new ToolSettings(
                "短视频一键复刻", "说明", true, "gpt-4o",
                List.of("img-model"), "img-model",
                List.of("vid-model"), "vid-model",
                15, 1, "系统指令",
                List.of(new Template("faithful", "高保真", "模板指令", "通用", "描述", ""))));
        when(repository.tool("singleShot")).thenReturn(Mono.just(tool));
        when(media.getMediaInfo("video:source")).thenReturn(Mono.just(new UploadedMediaResponse(
                "video:source", "https://example.com/v.mp4", 1024L, "video/mp4", 720, 1280, 5000, null)));
        when(tasks.requireImageToImage("img-model")).thenReturn(Mono.empty());
        when(tasks.requireTextModel("gpt-4o")).thenReturn(Mono.empty());
        when(tasks.resolveVideoCloneModelProfile("vid-model", "720p")).thenReturn(Mono.just(
                new VideoCloneModelProfile("vid-model", false, true,
                        4, 15, 1, "none", List.of("9:16"),
                        4, 15, "none", List.of("9:16"), "720p")));
        when(tasks.quoteTaskCredits(argThat(req -> req != null && "text".equals(req.taskType()))))
                .thenReturn(Mono.just(BigDecimal.ZERO));
        when(tasks.quoteTaskCredits(argThat(req -> req != null && "image".equals(req.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("2")));
        when(tasks.quoteTaskCredits(argThat(req -> req != null && "video".equals(req.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("10")));

        input = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of(), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model", "", "mute",
                false, "medium", "2K");
    }

    /** 免费分析文本模型时 analysisTokenBilled 为 false。 */
    @Test
    void quotesFreeAnalysisModel() {
        when(tasks.isTextModelTokenBilled("gpt-4o")).thenReturn(Mono.just(false));

        QuoteResponse quote = service.quoteJob(input).block();

        assertNotNull(quote);
        assertFalse(quote.analysisTokenBilled());
        assertEquals(0, new BigDecimal("12").compareTo(quote.totalCredits()));
    }

    /** 按 Token 计费的分析文本模型时 analysisTokenBilled 为 true，参考总价仅含首帧与视频。 */
    @Test
    void quotesTokenBilledAnalysisModel() {
        when(tasks.isTextModelTokenBilled("gpt-4o")).thenReturn(Mono.just(true));

        QuoteResponse quote = service.quoteJob(input).block();

        assertNotNull(quote);
        assertTrue(quote.analysisTokenBilled());
        assertEquals(0, BigDecimal.ZERO.compareTo(quote.analysisCredits()));
        assertEquals(0, new BigDecimal("12").compareTo(quote.totalCredits()));
    }

    /** 前端传入真实本地切点 estimatedSegments 时，报价必须严格按真实镜数计算。 */
    @Test
    void quotesExactEstimatedSegmentsCount() {
        when(tasks.isTextModelTokenBilled("gpt-4o")).thenReturn(Mono.just(false));
        CloneInput withSegments = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of(), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model", "", "mute",
                false, "medium", "2K", 15, "storyboard",
                null, null, null, null,
                List.of(
                        new com.novanovastudio.dto.ViralCloneDtos.EstimatedSegment(0, 3000, 4),
                        new com.novanovastudio.dto.ViralCloneDtos.EstimatedSegment(3000, 7000, 4),
                        new com.novanovastudio.dto.ViralCloneDtos.EstimatedSegment(7000, 12000, 5)),
                true);

        QuoteResponse quote = service.quoteJob(withSegments).block();

        assertNotNull(quote);
        assertEquals(3, quote.estimatedShots());
        assertEquals(0, new BigDecimal("6").compareTo(quote.frameCredits()));
        assertEquals(0, new BigDecimal("30").compareTo(quote.videoCredits()));
        assertEquals(0, new BigDecimal("36").compareTo(quote.totalCredits()));
    }
}
