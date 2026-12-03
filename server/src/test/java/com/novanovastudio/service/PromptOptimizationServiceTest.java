package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.GenerationStyleDtos;
import com.novanovastudio.dto.PromptOptimizationDtos;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 提示词优化服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-17 00:00
 */
@ExtendWith(MockitoExtension.class)
class PromptOptimizationServiceTest {

    /** AI任务服务 */
    @Mock
    private AiTaskService aiTaskService;

    /** 生成风格服务 */
    @Mock
    private GenerationStyleService generationStyleService;

    /**
     * 图片优化应使用默认文本模型并加载图片策略。
     */
    @Test
    void shouldCreateImagePromptOptimizationTask() {
        when(aiTaskService.createTask(any())).thenReturn(Mono.just(taskResponse()));
        SystemPromptTemplateService templateService = promptTemplateService();
        PromptOptimizationService service = new PromptOptimizationService(aiTaskService, templateService, null, new NovanovaProperties());

        service.optimizePrompt(new PromptOptimizationDtos.OptimizePromptRequest(AiTaskTypes.IMAGE, "一只猫")).block();

        AiTaskDtos.CreateAiTaskRequest request = capturedRequest();
        Assertions.assertEquals(AiTaskTypes.TEXT, request.taskType());
        Assertions.assertNull(request.model());
        Assertions.assertEquals("一只猫", request.prompt());
        Assertions.assertEquals(templateService.get(PromptTemplateType.OPTIMIZATION_IMAGE), request.parameters().get("systemPrompt"));
    }

    /**
     * 视频优化应加载独立策略，并原样传递图片引用标记。
     */
    @Test
    void shouldCreateVideoPromptOptimizationTask() {
        when(aiTaskService.createTask(any())).thenReturn(Mono.just(taskResponse()));
        SystemPromptTemplateService templateService = promptTemplateService();
        PromptOptimizationService service = new PromptOptimizationService(aiTaskService, templateService, null, new NovanovaProperties());

        String prompt = "以@图片1的人物在海边奔跑，参考@图片2的风格";
        service.optimizePrompt(new PromptOptimizationDtos.OptimizePromptRequest(AiTaskTypes.VIDEO, prompt)).block();

        AiTaskDtos.CreateAiTaskRequest request = capturedRequest();
        Assertions.assertEquals(prompt, request.prompt());
        String systemPrompt = String.valueOf(request.parameters().get("systemPrompt"));
        Assertions.assertEquals(templateService.get(PromptTemplateType.OPTIMIZATION_VIDEO), systemPrompt);
        for (String section : List.of("全局基调", "场景概述", "角色", "场地", "首帧与调度", "逐镜拆解", "光学与运镜", "物理", "灯光", "音频", "硬切", "@图片1")) {
            Assertions.assertTrue(systemPrompt.contains(section), "视频优化模板缺少关键规则: " + section);
        }
    }

    /** 手动提示词优化应注入当前选择的风格提示词块。 */
    @Test
    void shouldComposeSelectedStylesForManualOptimization() {
        when(aiTaskService.createTask(any())).thenReturn(Mono.just(taskResponse()));
        when(generationStyleService.resolveStyles(eq(AiTaskTypes.IMAGE), eq(List.of(2L)), any()))
                .thenReturn(Mono.just(List.of(
                        new GenerationStyleDtos.GenerationStyleSnapshot(2L, "水彩", "image", "watercolor"))));
        PromptOptimizationService service = new PromptOptimizationService(aiTaskService, promptTemplateService(), generationStyleService, new NovanovaProperties());

        service.optimizePrompt(new PromptOptimizationDtos.OptimizePromptRequest(AiTaskTypes.IMAGE, "一只猫", List.of(2L))).block();

        AiTaskDtos.CreateAiTaskRequest request = capturedRequest();
        Assertions.assertTrue(request.prompt().contains("watercolor"));
    }

    /**
     * 不支持的生成类型应直接拒绝。
     */
    @Test
    void shouldRejectUnsupportedGenerationType() {
        PromptOptimizationService service = new PromptOptimizationService(aiTaskService, promptTemplateService(), null, new NovanovaProperties());

        Assertions.assertThrows(BusinessException.class,
                () -> service.optimizePrompt(new PromptOptimizationDtos.OptimizePromptRequest(AiTaskTypes.TEXT, "测试")));
    }

    /**
     * 优化任务失败时必须终止并返回错误，不能回退原提示词。
     */
    @Test
    void shouldFailWhenPromptOptimizationTaskFails() {
        when(aiTaskService.createTaskForUser(eq(1L), any(), any())).thenReturn(Mono.just(taskResponse()));
        when(aiTaskService.getTaskForUser(1L, "task-1")).thenReturn(Mono.just(new AiTaskDtos.AiGenerationTaskResponse(
                "task-1", AiTaskTypes.TEXT, "chat-model", "默认渠道", "failed", 100,
                null, null, "优化服务失败", null, "", "", "", "")));
        PromptOptimizationService service = new PromptOptimizationService(aiTaskService, promptTemplateService(), null, new NovanovaProperties());

        StepVerifier.create(service.optimizeAndWait(1L, AiTaskTypes.IMAGE, "一只猫"))
                .expectErrorSatisfies(error -> {
                    Assertions.assertInstanceOf(BusinessException.class, error);
                    Assertions.assertTrue(error.getMessage().contains("优化服务失败"));
                })
                .verify();
    }

    /**
     * 捕获提交给AI任务服务的请求。
     *
     * @return CreateAiTaskRequest AI任务请求
     */
    private AiTaskDtos.CreateAiTaskRequest capturedRequest() {
        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> captor = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService).createTask(captor.capture());
        return captor.getValue();
    }

    /**
     * 构建AI任务响应。
     *
     * @return AiGenerationTaskResponse 任务响应
     */
    private AiTaskDtos.AiGenerationTaskResponse taskResponse() {
        return new AiTaskDtos.AiGenerationTaskResponse(
                "task-1", AiTaskTypes.TEXT, "chat-model", "默认渠道", "pending", 0,
                null, null, "", null, "", "", "", "");
    }

    /**
     * 加载测试使用的外部系统提示词模板。
     *
     * @return SystemPromptTemplateService 已加载的模板服务
     */
    private SystemPromptTemplateService promptTemplateService() {
        com.novanovastudio.config.NovanovaProperties properties = new com.novanovastudio.config.NovanovaProperties();
        Path promptDirectory = Path.of("config", "prompts").toAbsolutePath();
        properties.getAi().getSystemPrompt().setOptimizationImageFile(promptDirectory.resolve("optimization-image.md").toUri().toString());
        properties.getAi().getSystemPrompt().setOptimizationVideoFile(promptDirectory.resolve("optimization-video.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentMainFile(promptDirectory.resolve("agent-main.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentRecoveryFile(promptDirectory.resolve("agent-recovery.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentImageFile(promptDirectory.resolve("agent-image.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentVideoFile(promptDirectory.resolve("agent-video.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentCanvasFile(promptDirectory.resolve("agent-canvas.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentStoryboardFile(promptDirectory.resolve("agent-storyboard.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentScriptFile(promptDirectory.resolve("agent-script.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentStoryBibleFile(promptDirectory.resolve("agent-story-bible.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentUserActionsFile(promptDirectory.resolve("agent-user-actions.md").toUri().toString());
        properties.getAi().getSystemPrompt().setImageStoryboardAssetFile(promptDirectory.resolve("image-storyboard-asset.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentDramaFile(promptDirectory.resolve("agent-drama.md").toUri().toString());
        properties.getAi().getSystemPrompt().setAgentDramaMediaFile(promptDirectory.resolve("agent-drama-media.md").toUri().toString());
        SystemPromptTemplateService service = new SystemPromptTemplateService(properties, new org.springframework.core.io.DefaultResourceLoader());
        service.loadTemplates();
        return service;
    }
}
