package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgenticLoopRunner.ConfiguredModelCatalog;
import com.novanovastudio.agent.CanvasAgenticTools.ConfiguredModelOption;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentChoice;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentMessage;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentTool;
import com.novanovastudio.agent.dto.AgentToolResult.ToolResult;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.entity.SkillRecords;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.SystemPromptTemplateService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.lang.reflect.Method;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.Mockito;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 验证图片/视频页统一 ReAct 执行引擎：
 * 1. 文本对话/规划保持完全免费（只走 defaultTextModel，不触发 resolveBillableTextModel）；
 * 2. 生图工具执行后向前端发射带 chargedCredits 的 tool-result 并回传模型；
 * 3. ask_user_questions 挂起时保留请求附件，回答恢复后按断点续跑并透传原附件。
 */
class MediaAgenticRunnerTest {

    @Test
    void shouldRunImageGenerationWithFreeTextModelAndEmitChargedCredits() {
        AtomicInteger turnCounter = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = turnCounter.incrementAndGet();
                if (turn == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("media-resp-1")
                            .content(List.of(toolUse("call-gen-1", "generate_image",
                                    Map.of("prompt", "赛博朋克雨夜霓虹街道"))))
                            .build());
                }
                boolean hasCreditsInContext = messages.stream()
                        .flatMap(msg -> msg.getContent().stream())
                        .anyMatch(block -> block instanceof ToolResultBlock trb
                                && trb.getOutput().stream().anyMatch(out ->
                                        out instanceof TextBlock tb
                                                && tb.getText().contains("chargedCredits")
                                                && tb.getText().contains("12")));
                Assertions.assertTrue(hasCreditsInContext, "工具返回结果必须把 chargedCredits 传回给模型上下文");
                return Flux.just(ChatResponse.builder()
                        .id("media-resp-2")
                        .content(List.of(TextBlock.builder().text("已完成图片生成，本次消耗 12 积分。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-free-media-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of(
                new AgentTool(
                        "generate_image",
                        "生成图片",
                        JSON.parseObject("{\"type\":\"object\",\"properties\":{\"prompt\":{\"type\":\"string\"}}}"),
                        false)));
        Mockito.when(harness.imageProfile.executeTool(
                        Mockito.eq(1L),
                        Mockito.eq("generate_image"),
                        Mockito.anyMap(),
                        Mockito.anyString(),
                        Mockito.anyList(),
                        Mockito.any(),
                        Mockito.eq("image-sess-1"),
                        Mockito.anyString()))
                .thenReturn(Mono.just(new ToolResult(true, "生成完成", Map.of(
                        "taskId", "task-img-1",
                        "taskType", "image",
                        "chargedCredits", "12",
                        "urls", List.of("https://cdn.example.com/a.png")))));

        AgentChatRequest request = new AgentChatRequest(
                "image-sess-1",
                CreationEntrySource.IMAGE_PAGE,
                "帮我画一张赛博朋克雨夜霓虹街道",
                null,
                List.of(),
                List.of(),
                List.of(),
                new CreationSettings("img-model-1", "16:9", "2K", "high", 1, null, null),
                null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession("image-sess-1", CreationEntrySource.IMAGE_PAGE), request, "req-img-1")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(outcome.message().contains("12 积分"));

        Mockito.verify(harness.modelFactory, Mockito.never())
                .resolveBillableTextModel(Mockito.any(), Mockito.any());
        Mockito.verify(harness.modelFactory).defaultTextModel();

        Assertions.assertTrue(harness.emittedEvents.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && Boolean.TRUE.equals(e.resultOk())
                        && e.resultData() != null
                        && "12".equals(String.valueOf(e.resultData().get("chargedCredits")))));
        Assertions.assertTrue(harness.emittedEvents.stream().anyMatch(e -> "task-complete".equals(e.type())));
    }

    @Test
    void shouldSuspendOnAskUserQuestionsWithAttachmentsAndResumeTurn() {
        AtomicInteger turnCounter = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = turnCounter.incrementAndGet();
                if (turn == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("media-q-1")
                            .content(List.of(toolUse("call-ask-1", "ask_user_questions", Map.of(
                                    "questions", List.of(Map.of(
                                            "id", "style",
                                            "question", "请选择偏好氛围？",
                                            "multiple", false,
                                            "allowCustom", true,
                                            "options", List.of(
                                                    Map.of("label", "赛博霓虹", "value", "neon"),
                                                    Map.of("label", "电影写实", "value", "realistic"))))))))
                            .build());
                }
                if (turn == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("media-q-2")
                            .content(List.of(toolUse("call-gen-2", "generate_image",
                                    Map.of("prompt", "赛博霓虹氛围主角海报"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("media-q-3")
                        .content(List.of(TextBlock.builder().text("已按赛博霓虹氛围生成完毕，本次消耗 12 积分。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-free-question-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of(
                new AgentTool(
                        "generate_image",
                        "生成图片",
                        JSON.parseObject("{\"type\":\"object\",\"properties\":{\"prompt\":{\"type\":\"string\"}}}"),
                        false)));

        AgentChatRequest.Attachment refAttachment = new AgentChatRequest.Attachment(
                "https://cdn.example.com/ref.png", "image", "ref.png", "k1", null);
        AgentChatRequest initialRequest = new AgentChatRequest(
                "image-sess-q",
                CreationEntrySource.IMAGE_PAGE,
                "帮我做一张海报，风格你帮我问下再定",
                null,
                List.of(),
                List.of(refAttachment),
                List.of(),
                null,
                null);

        CanvasAgenticRunner.TurnOutcome waitOutcome = harness.runner
                .runTurn(1L, defaultSession("image-sess-q", CreationEntrySource.IMAGE_PAGE), initialRequest, "req-q-1")
                .block();

        Assertions.assertNotNull(waitOutcome);
        Assertions.assertEquals("waiting_user", waitOutcome.status(),
                "ask_user_questions 应挂起等待用户回答，实际消息: " + waitOutcome.message());
        String savedSuspendedJson = harness.suspendedStateRef.get();
        Assertions.assertNotNull(savedSuspendedJson);
        Assertions.assertTrue(savedSuspendedJson.contains("ref.png"), "挂起快照必须保存用户附件以便恢复后使用");
        Assertions.assertTrue(harness.emittedEvents.stream().anyMatch(e -> "ask-user-question".equals(e.type())));

        Mockito.when(harness.imageProfile.executeTool(
                        Mockito.eq(1L),
                        Mockito.eq("generate_image"),
                        Mockito.anyMap(),
                        Mockito.anyString(),
                        Mockito.argThat(list -> list != null && list.size() == 1 && "ref.png".equals(list.getFirst().name())),
                        Mockito.any(),
                        Mockito.eq("image-sess-q"),
                        Mockito.anyString()))
                .thenReturn(Mono.just(new ToolResult(true, "生成完成", Map.of(
                        "taskId", "task-img-2",
                        "taskType", "image",
                        "chargedCredits", "12",
                        "urls", List.of("https://cdn.example.com/b.png")))));

        AgentSession suspendedSession = new AgentSession(
                "image-sess-q", 1L, "海报", CreationEntrySource.IMAGE_PAGE,
                List.of(), List.of(), harness.timelineRef.get(), savedSuspendedJson,
                OffsetDateTime.now(), OffsetDateTime.now());

        AgentChatRequest resumeRequest = new AgentChatRequest(
                "image-sess-q",
                CreationEntrySource.IMAGE_PAGE,
                "",
                null,
                List.of(),
                List.of(),
                List.of(),
                null,
                null,
                null,
                null,
                null,
                "agent",
                null,
                null,
                Map.of(
                        "callId", "call-ask-1",
                        "skipped", false,
                        "answers", List.of(Map.of("questionId", "style", "selectedValues", List.of("neon")))));

        CanvasAgenticRunner.TurnOutcome resumeOutcome = harness.runner
                .resumeTurn(1L, suspendedSession, resumeRequest, "req-q-2")
                .block();

        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());
        Assertions.assertTrue(resumeOutcome.message().contains("赛博霓虹"));
    }

    @Test
    void shouldEmitChoiceButtonsViaPresentChoicesWithSkillBridgeAndAttachmentCount() {
        AtomicReference<List<Msg>> capturedMessages = new AtomicReference<>();
        AtomicReference<List<ToolSchema>> capturedTools = new AtomicReference<>();
        String fullPrompt = "角色设定参考图，同一角色的四视角组合展示，超宽幅横向排版，所有视角为同一个人。";

        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                capturedMessages.set(messages);
                capturedTools.set(tools);
                return Flux.just(ChatResponse.builder()
                        .id("media-choice-1")
                        .content(List.of(toolUse("call-choice-1", AgenticLoopRunner.PRESENT_CHOICES_TOOL, Map.of(
                                "message", fullPrompt,
                                "choices", List.of(
                                        Map.of("label", "确认生成", "value", fullPrompt))))))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-free-choice-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        SkillRecords.SkillRecord fourViewSkill = new SkillRecords.SkillRecord();
        fourViewSkill.setId(8L);
        fourViewSkill.setName("人物四视图");
        fourViewSkill.setTargetType(SkillRecords.TYPE_IMAGE);
        fourViewSkill.setSkillMode(SkillRecords.MODE_WORKFLOW);
        fourViewSkill.setSystemPrompt("四视图技能规范");
        fourViewSkill.setAspectRatio("16:9");
        Mockito.when(harness.skillPromptAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.eq("8")))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolveEffectiveSkillIds(Mockito.eq(List.of(8L)), Mockito.anyList()))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolve(1L, CreationEntrySource.IMAGE_PAGE, List.of(8L), false))
                .thenReturn(Mono.just(new SkillPromptAssembler.ResolvedSkills(
                        fourViewSkill, List.of(), List.of(fourViewSkill), "你是「人物四视角设定图」技能。")));
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of(
                new AgentTool("generate_image", "生成图片", JSON.parseObject("{\"type\":\"object\",\"properties\":{\"prompt\":{\"type\":\"string\"}}}"), false)));

        AgentChatRequest request = new AgentChatRequest(
                "image-sess-choice",
                CreationEntrySource.IMAGE_PAGE,
                "按原图，不做调整",
                null,
                List.of(),
                List.of(),
                List.of(),
                null,
                "8",
                null,
                null,
                null,
                "agent",
                null,
                null,
                null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession("image-sess-choice", CreationEntrySource.IMAGE_PAGE), request, "req-choice-1")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertEquals(fullPrompt, outcome.message());
        Assertions.assertEquals(1, outcome.choices().size());
        Assertions.assertEquals(new AgentChoice("确认生成", fullPrompt, false, null), outcome.choices().getFirst());

        // 注册了 present_choices 工具且不发射 tool-batch
        Assertions.assertTrue(capturedTools.get().stream()
                .anyMatch(schema -> AgenticLoopRunner.PRESENT_CHOICES_TOOL.equals(schema.getName())));
        Assertions.assertFalse(harness.emittedEvents.stream().anyMatch(e -> "tool-batch".equals(e.type())));

        // 上下文显式包含 attachmentCount=0 与技能桥接规范
        String allPromptText = capturedMessages.get().stream()
                .flatMap(m -> m.getContent().stream())
                .filter(b -> b instanceof TextBlock)
                .map(b -> ((TextBlock) b).getText())
                .reduce("", (a, b) -> a + "\n" + b);
        Assertions.assertTrue(allPromptText.contains("attachmentCount=0"));
        Assertions.assertTrue(allPromptText.contains("present_choices"));

        AgentEvent completeEvent = harness.emittedEvents.stream()
                .filter(e -> "task-complete".equals(e.type()))
                .findFirst()
                .orElseThrow();
        Assertions.assertNotNull(completeEvent.action());
        Assertions.assertEquals("choice", completeEvent.action().type());
        Assertions.assertEquals("确认生成", completeEvent.action().options().getFirst().label());
        Assertions.assertEquals(fullPrompt, completeEvent.action().options().getFirst().value());
    }

    @Test
    void shouldNormalizeUploadAndCustomOptionsInPresentChoices() {
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                return Flux.just(ChatResponse.builder()
                        .id("media-choice-2")
                        .content(List.of(toolUse("call-choice-2", AgenticLoopRunner.PRESENT_CHOICES_TOOL, Map.of(
                                "message", "请问这次是否使用参考图？",
                                "choices", List.of(
                                        Map.of("label", "上传图片", "value", "@ask_user_upload_image", "action", "ask_user_upload_image"),
                                        Map.of("label", "没有参考图，从零定制", "value", "没有参考图，从零定制"))))))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-free-choice-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of());
        AgentChatRequest request = new AgentChatRequest(
                "image-sess-upload-choice",
                CreationEntrySource.IMAGE_PAGE,
                "生成人物的四视图",
                null,
                List.of(),
                List.of(),
                List.of(),
                null,
                null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession("image-sess-upload-choice", CreationEntrySource.IMAGE_PAGE), request, "req-choice-2")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals(2, outcome.choices().size());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_IMAGE, outcome.choices().get(0).action());
        Assertions.assertEquals("上传图片", outcome.choices().get(0).label());
        Assertions.assertNull(outcome.choices().get(1).action());
        Assertions.assertEquals("没有参考图，从零定制", outcome.choices().get(1).value());
    }

    @Test
    void shouldInheritSessionAttachmentsAcrossSkillTurnsAndPassToGenerateImage() {
        AtomicReference<List<Msg>> turn2Messages = new AtomicReference<>();
        AtomicInteger callSeq = new AtomicInteger(0);
        String confirmedPrompt = "角色设定参考图，同一角色的四视角组合展示，超宽幅横向排版，所有视角为同一个人。";

        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = callSeq.incrementAndGet();
                if (step == 1) {
                    turn2Messages.set(messages);
                    return Flux.just(ChatResponse.builder()
                            .id("media-inherit-1")
                            .content(List.of(toolUse("call-inherit-1", AgenticLoopRunner.PRESENT_CHOICES_TOOL, Map.of(
                                    "message", confirmedPrompt,
                                    "choices", List.of(Map.of("label", "确认生成", "value", confirmedPrompt))))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("media-inherit-2")
                            .content(List.of(toolUse("call-gen-inherit", "generate_image", Map.of("prompt", confirmedPrompt))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("media-inherit-3")
                        .content(List.of(TextBlock.builder().text("已按原图生成人物四视图。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-free-inherit-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        SkillRecords.SkillRecord fourViewSkill = new SkillRecords.SkillRecord();
        fourViewSkill.setId(8L);
        fourViewSkill.setName("人物四视图");
        fourViewSkill.setTargetType(SkillRecords.TYPE_IMAGE);
        fourViewSkill.setSkillMode(SkillRecords.MODE_WORKFLOW);
        fourViewSkill.setSystemPrompt("你是「人物四视角设定图」技能。");
        fourViewSkill.setAspectRatio("16:9");
        Mockito.when(harness.skillPromptAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.eq("8")))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolveEffectiveSkillIds(Mockito.eq(List.of(8L)), Mockito.anyList()))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolve(1L, CreationEntrySource.IMAGE_PAGE, List.of(8L), false))
                .thenReturn(Mono.just(new SkillPromptAssembler.ResolvedSkills(
                        fourViewSkill, List.of(), List.of(fourViewSkill), "你是「人物四视角设定图」技能。")));
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of(
                new AgentTool("generate_image", "生成图片",
                        JSON.parseObject("{\"type\":\"object\",\"properties\":{\"prompt\":{\"type\":\"string\"}}}"), false)));

        AgentChatRequest.Attachment turn1Attachment = new AgentChatRequest.Attachment(
                "https://cdn.example.com/character.png", "image/png", "生成结果 1", "image:8e8b34a0", null);
        String turn1Meta = JSONObject.of("attachments", List.of(turn1Attachment)).toJSONString();
        AgentSession sessionAfterTurn1 = new AgentSession(
                "image-sess-inherit", 1L, "人物四视图", CreationEntrySource.IMAGE_PAGE,
                List.of(
                        new AgentMessage("u1", "user", "据图片生成人物的四视图", turn1Meta, null, null, null, null, null, OffsetDateTime.now()),
                        new AgentMessage("a1", "assistant", "已收到参考图。请问是否需要调整？", null, null, null, null, null, null, OffsetDateTime.now())),
                List.of(8L), List.of(), null, OffsetDateTime.now(), OffsetDateTime.now());

        // Turn 2: 点击快捷按钮发送纯文本（request.attachments 为空），必须沿用 Turn 1 的参考图
        AgentChatRequest turn2Request = new AgentChatRequest(
                "image-sess-inherit", CreationEntrySource.IMAGE_PAGE, "按原图，不做调整",
                null, List.of(), List.of(), List.of(), null, "8");
        CanvasAgenticRunner.TurnOutcome turn2Outcome = harness.runner
                .runTurn(1L, sessionAfterTurn1, turn2Request, "req-inherit-2")
                .block();

        Assertions.assertNotNull(turn2Outcome);
        Assertions.assertEquals(1, turn2Outcome.choices().size());
        String turn2PromptText = turn2Messages.get().stream()
                .flatMap(m -> m.getContent().stream())
                .filter(b -> b instanceof TextBlock)
                .map(b -> ((TextBlock) b).getText())
                .reduce("", (a, b) -> a + "\n" + b);
        Assertions.assertTrue(turn2PromptText.contains("[本轮附带参考素材数量: 1]"));
        Assertions.assertTrue(turn2PromptText.contains("attachmentCount=1"));
        Assertions.assertTrue(turn2PromptText.contains("image:8e8b34a0"));

        // 后续生图轮次（request.attachments 依然为空）调用 generate_image 时也必须带上 Turn 1 的参考图
        Mockito.when(harness.imageProfile.executeTool(
                        Mockito.eq(1L),
                        Mockito.eq("generate_image"),
                        Mockito.anyMap(),
                        Mockito.anyString(),
                        Mockito.argThat(list -> list != null && list.size() == 1 && "image:8e8b34a0".equals(list.getFirst().storageKey())),
                        Mockito.any(),
                        Mockito.eq("image-sess-inherit"),
                        Mockito.anyString()))
                .thenReturn(Mono.just(new ToolResult(true, "生成完成", Map.of(
                        "taskId", "task-inherit-img", "taskType", "image", "chargedCredits", "5",
                        "urls", List.of("https://cdn.example.com/4view.png")))));

        AgentChatRequest genRequest = new AgentChatRequest(
                "image-sess-inherit", CreationEntrySource.IMAGE_PAGE, "已确认模型配置",
                null, List.of(), List.of(), List.of(), null, "8");
        CanvasAgenticRunner.TurnOutcome genOutcome = harness.runner
                .runTurn(1L, sessionAfterTurn1, genRequest, "req-inherit-3")
                .block();

        Assertions.assertNotNull(genOutcome);
        Assertions.assertEquals("success", genOutcome.status());
        Assertions.assertTrue(genOutcome.message().contains("四视图"));
    }

    @Test
    void shouldNormalizeQuestionOptionActionsAndPersistAttachmentsOnResume() {
        List<Map<String, Object>> normalized = AgenticLoopRunner.normalizeQuestions(Map.of(
                "questions", List.of(Map.of(
                        "id", "ref",
                        "question", "是否使用参考图？",
                        "options", List.of(
                                Map.of("label", "上传图片", "value", "upload", "action", "upload_image"),
                                Map.of("label", "上传视频", "value", "video", "action", "@ask_user_upload_video"),
                                Map.of("label", "设置模型", "value", "model", "action", "ask_user_model_config"),
                                Map.of("label", "从零定制", "value", "scratch", "action", "unknown_action"))))),
                AgenticLoopRunner.ConfiguredModelCatalog.NOT_LOADED);
        Assertions.assertEquals(1, normalized.size());
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> options = (List<Map<String, Object>>) normalized.getFirst().get("options");
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_IMAGE, options.get(0).get("action"));
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_VIDEO, options.get(1).get("action"));
        Assertions.assertEquals(SkillPromptActions.ASK_USER_MODEL_CONFIG, options.get(2).get("action"));
        Assertions.assertNull(options.get(3).get("action"));

        AtomicReference<List<Msg>> resumePromptMessages = new AtomicReference<>();
        AtomicInteger step = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int current = step.incrementAndGet();
                if (current == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("card-q-1")
                            .content(List.of(toolUse("call-card-1", "ask_user_questions", Map.of(
                                    "questions", List.of(
                                            Map.of(
                                                    "id", "ref",
                                                    "question", "是否使用参考图？",
                                                    "options", List.of(
                                                            Map.of("label", "上传图片", "value", "upload", "action", "ask_user_upload_image"),
                                                            Map.of("label", "没有参考图，从零定制", "value", "scratch"))),
                                            Map.of(
                                                    "id", "style",
                                                    "question", "希望哪种视觉风格？",
                                                    "options", List.of(
                                                            Map.of("label", "写实电影感", "value", "realistic"),
                                                            Map.of("label", "二次元", "value", "anime"))))))))
                            .build());
                }
                resumePromptMessages.set(messages);
                return Flux.just(ChatResponse.builder()
                        .id("card-q-2")
                        .content(List.of(TextBlock.builder().text("已收到你的参考图和设定偏好。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-card-model";
            }
        };

        Harness harness = newHarness(fakeModel);
        Mockito.when(harness.sessionService.appendUserMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());
        SkillRecords.SkillRecord fourViewSkill = new SkillRecords.SkillRecord();
        fourViewSkill.setId(8L);
        fourViewSkill.setName("人物四视图");
        fourViewSkill.setTargetType(SkillRecords.TYPE_IMAGE);
        fourViewSkill.setSkillMode(SkillRecords.MODE_WORKFLOW);
        fourViewSkill.setSystemPrompt("人物四视图引导流程");
        Mockito.when(harness.skillPromptAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.eq("8")))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolveEffectiveSkillIds(Mockito.eq(List.of(8L)), Mockito.anyList()))
                .thenReturn(List.of(8L));
        Mockito.when(harness.skillPromptAssembler.resolve(1L, CreationEntrySource.IMAGE_PAGE, List.of(8L), false))
                .thenReturn(Mono.just(new SkillPromptAssembler.ResolvedSkills(
                        fourViewSkill, List.of(), List.of(fourViewSkill), "人物四视图引导流程")));
        Mockito.when(harness.imageProfile.tools()).thenReturn(List.of());

        AgentChatRequest initialRequest = new AgentChatRequest(
                "image-sess-card", CreationEntrySource.IMAGE_PAGE, "画一个机甲战士四视图",
                null, List.of(), List.of(), List.of(), null, "8");
        CanvasAgenticRunner.TurnOutcome waitOutcome = harness.runner
                .runTurn(1L, defaultSession("image-sess-card", CreationEntrySource.IMAGE_PAGE), initialRequest, "req-card-1")
                .block();
        Assertions.assertNotNull(waitOutcome);
        Assertions.assertEquals("waiting_user", waitOutcome.status());

        AgentChatRequest.Attachment uploadedInCard = new AgentChatRequest.Attachment(
                "https://cdn.example.com/mecha.png", "image/png", "机甲参考图.png", "image:mecha-1", null);
        AgentSession suspendedSession = new AgentSession(
                "image-sess-card", 1L, "人物四视图", CreationEntrySource.IMAGE_PAGE,
                List.of(), List.of(8L), harness.timelineRef.get(), harness.suspendedStateRef.get(),
                OffsetDateTime.now(), OffsetDateTime.now());
        AgentChatRequest resumeRequest = new AgentChatRequest(
                "image-sess-card", CreationEntrySource.IMAGE_PAGE, "",
                null, List.of(), List.of(uploadedInCard), List.of(), null, "8",
                null, null, null, "agent", null, null,
                Map.of(
                        "callId", "call-card-1",
                        "skipped", false,
                        "answers", List.of(
                                Map.of("questionId", "ref", "selectedValues", List.of("upload")),
                                Map.of("questionId", "style", "selectedValues", List.of("realistic")))));

        CanvasAgenticRunner.TurnOutcome resumeOutcome = harness.runner
                .resumeTurn(1L, suspendedSession, resumeRequest, "req-card-2")
                .block();
        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());

        String allText = resumePromptMessages.get().stream()
                .flatMap(m -> m.getContent().stream())
                .map(block -> block instanceof TextBlock tb ? tb.getText()
                        : block instanceof ToolResultBlock trb ? trb.getOutput().stream()
                                .filter(out -> out instanceof TextBlock)
                                .map(out -> ((TextBlock) out).getText())
                                .reduce("", String::concat)
                        : "")
                .reduce("", (a, b) -> a + "\n" + b);
        Assertions.assertTrue(allText.contains("ask_user_questions"), "技能桥接规范必须指引优先使用 ask_user_questions 合并问题");
        Assertions.assertTrue(allText.contains("image:mecha-1"), "恢复工具消息必须携带卡片内上传的附件信息");
        Mockito.verify(harness.sessionService).appendUserMessage(
                Mockito.eq("image-sess-card"),
                Mockito.anyString(),
                Mockito.eq("已上传参考素材"),
                Mockito.contains("image:mecha-1"));
    }

    /**
     * 视频页 Agent 模式必须带上「生成音频」开关；确认时换成别的模型后，按新模型的默认。
     *
     * @throws Exception 反射调用失败时抛出
     */
    @Test
    void shouldPassAudioSwitchForVideoPageModelOnly() throws Exception {
        Method method = MediaAgenticRunner.class.getDeclaredMethod("mergeMediaArguments", String.class, Map.class,
                AgentChatRequest.class, boolean.class, ConfiguredModelCatalog.class, boolean.class);
        method.setAccessible(true);
        MediaAgenticRunner runner = newHarness(Mockito.mock(Model.class)).runner();
        AgentChatRequest request = new AgentChatRequest("video-sess", CreationEntrySource.VIDEO_PAGE, "海边日出", null,
                List.of(), List.of(), List.of(),
                JSON.parseObject("{\"model\":\"page-model\",\"generateAudio\":false}", CreationSettings.class), null);

        Map<?, ?> samePick = (Map<?, ?>) method.invoke(runner, "generate_video", Map.of("prompt", "海边日出"), request, true, null, false);
        Map<?, ?> otherPick = (Map<?, ?>) method.invoke(runner, "generate_video", Map.of("prompt", "海边日出", "model", "other-model"), request, true, null, true);

        Assertions.assertEquals("page-model", samePick.get("model"));
        Assertions.assertEquals(false, samePick.get("generateAudio"));
        Assertions.assertEquals("other-model", otherPick.get("model"));
        Assertions.assertFalse(otherPick.containsKey("generateAudio"));
    }

    /**
     * 确认时模型可能写成裸模型名或展示名，页面也可能只存了裸名：归一化后是同一个模型，就要留住「生成音频」开关。
     *
     * @throws Exception 反射调用失败时抛出
     */
    @ParameterizedTest
    @CsvSource({"12::seedance-2.0, seedance-2.0, true", "12::seedance-2.0, 火山 Seedance 2.0, true",
            "seedance-2.0, 12::seedance-2.0, true", "12::seedance-2.0, seedance-2.5, false"})
    void shouldCompareNormalizedModelsForAudioSwitch(String pageModel, String pickedModel, boolean kept) throws Exception {
        Method method = MediaAgenticRunner.class.getDeclaredMethod("mergeMediaArguments", String.class, Map.class,
                AgentChatRequest.class, boolean.class, ConfiguredModelCatalog.class, boolean.class);
        method.setAccessible(true);
        ConfiguredModelCatalog catalog = new ConfiguredModelCatalog(true, List.of(
                new ConfiguredModelOption("12::seedance-2.0", "seedance-2.0", "火山 Seedance 2.0", "video", "12", "火山", true, List.of(), null, null, null),
                new ConfiguredModelOption("12::seedance-2.5", "seedance-2.5", "火山 Seedance 2.5", "video", "12", "火山", false, List.of(), null, null, null)));
        AgentChatRequest request = new AgentChatRequest("video-sess", CreationEntrySource.VIDEO_PAGE, "海边日出", null,
                List.of(), List.of(), List.of(),
                JSON.parseObject("{\"videoModel\":\"" + pageModel + "\",\"generateAudio\":false}", CreationSettings.class), null);

        Map<?, ?> args = (Map<?, ?>) method.invoke(newHarness(Mockito.mock(Model.class)).runner(), "generate_video",
                Map.of("prompt", "海边日出", "model", pickedModel), request, true, catalog, true);

        Assertions.assertEquals(kept ? "12::seedance-2.0" : "12::seedance-2.5", args.get("model"));
        Assertions.assertEquals(kept ? false : null, args.get("generateAudio"));
    }

    private Harness newHarness(Model fakeModel) {
        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        SystemPromptTemplateService promptService = Mockito.mock(SystemPromptTemplateService.class);
        SkillPromptAssembler skillPromptAssembler = Mockito.mock(SkillPromptAssembler.class);
        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        AgentEventEmitter eventEmitter = Mockito.mock(AgentEventEmitter.class);
        AgentExecutionRegistry executionRegistry = new AgentExecutionRegistry();
        ImageProfile imageProfile = Mockito.mock(ImageProfile.class);
        VideoProfile videoProfile = Mockito.mock(VideoProfile.class);

        Mockito.when(modelFactory.defaultTextModel()).thenReturn(Mono.just(fakeModel));
        Mockito.when(promptService.get(Mockito.any())).thenReturn("基础系统提示词");
        Mockito.when(skillPromptAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());
        Mockito.when(skillPromptAssembler.resolveEffectiveSkillIds(Mockito.anyList(), Mockito.anyList())).thenReturn(List.of());

        List<AgentEvent> emittedEvents = new CopyOnWriteArrayList<>();
        Mockito.doAnswer(inv -> {
            emittedEvents.add(inv.getArgument(1));
            return null;
        }).when(eventEmitter).emit(Mockito.anyLong(), Mockito.any());

        AtomicReference<String> suspendedStateRef = new AtomicReference<>();
        AtomicReference<List<AgentTimelineItem>> timelineRef = new AtomicReference<>(List.of());

        Mockito.when(sessionService.updateSuspendedState(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenAnswer(inv -> {
                    suspendedStateRef.set(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.updateSessionTimeline(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList()))
                .thenAnswer(inv -> {
                    timelineRef.set(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());

        AgenticLoopRunner loopRunner = new AgenticLoopRunner(sessionService, eventEmitter, executionRegistry);
        MediaAgenticRunner runner = new MediaAgenticRunner(
                modelFactory, promptService, skillPromptAssembler,
                sessionService, eventEmitter, loopRunner,
                imageProfile, videoProfile);

        return new Harness(
                runner, modelFactory, skillPromptAssembler, imageProfile, videoProfile,
                sessionService, emittedEvents, suspendedStateRef, timelineRef);
    }

    private AgentSession defaultSession(String sessionId, String profile) {
        return new AgentSession(sessionId, 1L, "新对话", profile, List.of(), List.of(), List.of(), null, OffsetDateTime.now(), OffsetDateTime.now());
    }

    private static ToolUseBlock toolUse(String id, String name, Map<String, Object> args) {
        return new ToolUseBlock(id, name, args, JSON.toJSONString(args), null);
    }

    private record Harness(
            MediaAgenticRunner runner,
            AgentScopeModelFactory modelFactory,
            SkillPromptAssembler skillPromptAssembler,
            ImageProfile imageProfile,
            VideoProfile videoProfile,
            AgentSessionService sessionService,
            List<AgentEvent> emittedEvents,
            AtomicReference<String> suspendedStateRef,
            AtomicReference<List<AgentTimelineItem>> timelineRef) {}
}
