/**
 * @title        AgentController.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  统一创作 Agent 对话接口
 * @createTime   2026-06-27 10:00:00
 */
package com.novanovastudio.controller;

import org.springframework.web.server.ServerWebExchange;

import com.novanovastudio.common.WebsiteLanguage;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentEventEmitter;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.agent.AgentWorkspaceDocService;
import com.novanovastudio.agent.CanvasAgenticRunner;
import com.novanovastudio.agent.CreationAgentOrchestrator;
import com.novanovastudio.agent.CreationEntrySource;
import com.novanovastudio.agent.AgentToolResultRelay;
import com.novanovastudio.agent.AgenticLoopRunner;
import com.novanovastudio.agent.dto.AgentActiveRequestResponse;
import com.novanovastudio.agent.dto.AgentCancelRequest;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentReplayToolsRequest;
import com.novanovastudio.agent.dto.AgentRequestStatusResponse;
import com.novanovastudio.agent.dto.AgentSessionHistoryMessage;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import com.novanovastudio.agent.dto.CreationAgentChatResponse;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentToolResult;
import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.SkillDtos;
import com.novanovastudio.repository.CreationAgentRequestRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.service.SkillPromptAssembler;
import jakarta.validation.Valid;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 统一创作 Agent 对话接口，提供发起对话、订阅SSE事件流和回传画布工具结果三个端点。
 */
@RestController
@RequestMapping("/api/v1/ai/agent")
@RequiredArgsConstructor
@Slf4j
public class AgentController {
    /** 团队失效后终止事件订阅。 */
    private final com.novanovastudio.service.TeamTaskScopeService teamTaskScopeService;

    private final CreationAgentOrchestrator creationAgentOrchestrator;
    /** 历史会话查询服务。 */
    private final AgentSessionService agentSessionService;
    private final AgentEventEmitter eventEmitter;
    private final AgentToolResultRelay toolResultRelay;
    private final CreationAgentRequestRepository creationAgentRequestRepository;
    private final CurrentUserProvider currentUserProvider;
    /** 技能装配服务，延迟注入或构造注入均可，查询/保存会话技能时使用。 */
    private final SkillPromptAssembler skillPromptAssembler;
    /** 工作区文档服务。 */
    private final AgentWorkspaceDocService workspaceDocService;
    /** 通用 ReAct 执行引擎（提供运行中回合的实时快照）。 */
    private final ObjectProvider<AgenticLoopRunner> loopRunnerProvider;
    /** AgentScope任务编排器，延迟获取避免与CreationAgentOrchestrator形成构造器循环 */
    private final ObjectProvider<AgentTaskOrchestrator> agentTaskOrchestratorProvider;

    /**
     * 发起对话。接收用户消息、入口来源和生成设置，创建主Agent请求并进入对应分区队列。
     *
     * @param request AgentChatRequest 对话请求
     * @return Mono<ApiResponse<CreationAgentChatResponse>> 会话、请求和当前排队状态
     */
    @PostMapping("/chat")
    public Mono<ApiResponse<CreationAgentChatResponse>> chat(@RequestBody AgentChatRequest request) {
        if (request == null || !CreationEntrySource.supported(request.entrySource())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidAgentEntry")));
        }
        log.info("Agent 对话请求: entrySource={}, sessionId={}, message={}", request.entrySource(), request.sessionId(), request.message());
        log.info("Agent 对话请求详情: {}", JSONObject.toJSONString(request));
        return currentUserProvider.currentUserId()
            .flatMap(userId -> creationAgentOrchestrator.startChat(userId, request))
            .map(ApiResponse::ok);
    }

    /**
     * 查询当前用户、当前空间内的历史对话正文。
     *
     * @param sessionId String 会话标识
     * @return Mono<ApiResponse<List<AgentSessionHistoryMessage>>> 用户和助手的历史消息
     */
    @GetMapping("/getSessionHistory")
    public Mono<ApiResponse<List<AgentSessionHistoryMessage>>> getSessionHistory(@RequestParam String sessionId) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, sessionId)
                        .then(agentSessionService.getSessionHistory(userId, sessionId)))
                .map(ApiResponse::ok);
    }

    /**
     * 查询会话已绑定的启用技能列表。
     *
     * @param sessionId String 会话标识
     * @return Mono<ApiResponse<List<SkillDtos.SkillOption>>> 会话绑定的技能列表
     */
    @GetMapping("/getSessionSkills")
    public Mono<ApiResponse<List<SkillDtos.SkillOption>>> getSessionSkills(@RequestParam String sessionId) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, sessionId)
                        .then(agentSessionService.getSessionSkillIds(userId, sessionId))
                        .flatMap(skillIds -> skillPromptAssembler.loadSessionSkillOptions(userId, skillIds)))
                .map(ApiResponse::ok);
    }

    /**
     * 更新会话绑定的技能列表。
     *
     * @param request UpdateSessionSkillsRequest 会话技能绑定请求
     * @return Mono<ApiResponse<List<Long>>> 校验后的技能ID列表
     */
    @PostMapping("/updateSessionSkills")
    public Mono<ApiResponse<List<Long>>> updateSessionSkills(@Valid @RequestBody UpdateSessionSkillsRequest request) {
        if (request == null || request.sessionId() == null || request.sessionId().isBlank()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "会话标识不能为空"));
        }
        String entry = CreationEntrySource.supported(request.entrySource()) ? request.entrySource() : CreationEntrySource.CANVAS;
        List<Long> normalized = skillPromptAssembler.normalizeNumericIds(request.skillIds() == null ? List.of() : request.skillIds());
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, request.sessionId())
                        .then(skillPromptAssembler.resolve(userId, entry, normalized, false))
                        .then(agentSessionService.updateSessionSkillIds(userId, request.sessionId(), normalized))
                        .thenReturn(ApiResponse.ok(normalized)));
    }

    /** 会话技能绑定请求。 */
    public record UpdateSessionSkillsRequest(String sessionId, String entrySource, List<Long> skillIds) {
    }

    /**
     * 查询画布会话的持久化状态（时间线事件、工作区文档及挂起的多步提问卡片）。
     *
     * @param sessionId String 会话标识
     * @return Mono<ApiResponse<CanvasAgentStateResponse>> 画布会话状态
     */
    @GetMapping("/getCanvasAgentState")
    public Mono<ApiResponse<CanvasAgentStateResponse>> getCanvasAgentState(@RequestParam String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "会话标识不能为空"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, sessionId)
                        .then(Mono.zip(
                                agentSessionService.getOrCreateSession(userId, sessionId, CreationEntrySource.CANVAS)
                                        .onErrorResume(err -> Mono.empty()),
                                workspaceDocService.listDocs(userId, sessionId)))
                        .map(tuple -> {
                            var session = tuple.getT1();
                            List<AgentTimelineItem> timeline = session.timeline() == null ? List.of() : session.timeline();
                            Map<String, Object> suspendedQuestion = parseSuspendedQuestion(session.suspendedState());
                            AgenticLoopRunner loopRunner = loopRunnerProvider.getIfAvailable();
                            AgenticLoopRunner.ActiveTurnSnapshot activeTurn = loopRunner == null
                                    ? null : loopRunner.getActiveTurn(userId, sessionId);
                            return ApiResponse.ok(new CanvasAgentStateResponse(timeline, tuple.getT2(), suspendedQuestion, activeTurn));
                        })
                        .switchIfEmpty(Mono.fromSupplier(() -> {
                            AgenticLoopRunner loopRunner = loopRunnerProvider.getIfAvailable();
                            AgenticLoopRunner.ActiveTurnSnapshot activeTurn = loopRunner == null
                                    ? null : loopRunner.getActiveTurn(userId, sessionId);
                            return ApiResponse.ok(new CanvasAgentStateResponse(List.of(), List.of(), null, activeTurn));
                        })));
    }

    /**
     * 查询通用 Agent 会话的持久化状态（时间线事件及挂起的多步提问卡片，不自动新建会话）。
     *
     * @param sessionId String 会话标识
     * @return Mono<ApiResponse<CanvasAgentStateResponse>> 会话状态
     */
    @GetMapping("/getSessionState")
    public Mono<ApiResponse<CanvasAgentStateResponse>> getSessionState(@RequestParam String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "会话标识不能为空"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, sessionId)
                        .then(agentSessionService.findSession(userId, sessionId)
                                .onErrorResume(err -> Mono.empty()))
                        .map(session -> {
                            List<AgentTimelineItem> timeline = session.timeline() == null ? List.of() : session.timeline();
                            Map<String, Object> suspendedQuestion = parseSuspendedQuestion(session.suspendedState());
                            AgenticLoopRunner loopRunner = loopRunnerProvider.getIfAvailable();
                            AgenticLoopRunner.ActiveTurnSnapshot activeTurn = loopRunner == null
                                    ? null : loopRunner.getActiveTurn(userId, sessionId);
                            return ApiResponse.ok(new CanvasAgentStateResponse(timeline, List.of(), suspendedQuestion, activeTurn));
                        })
                        .switchIfEmpty(Mono.fromSupplier(() -> {
                            AgenticLoopRunner loopRunner = loopRunnerProvider.getIfAvailable();
                            AgenticLoopRunner.ActiveTurnSnapshot activeTurn = loopRunner == null
                                    ? null : loopRunner.getActiveTurn(userId, sessionId);
                            return ApiResponse.ok(new CanvasAgentStateResponse(List.of(), List.of(), null, activeTurn));
                        })));
    }

    /**
     * 提交 ask_user_questions 多步提问回答，从挂起断点唤醒继续执行。
     *
     * @param request SubmitQuestionAnswersRequest 提问答案提交请求
     * @return Mono<ApiResponse<CreationAgentChatResponse>> 排队恢复状态
     */
    @PostMapping("/submitQuestionAnswers")
    public Mono<ApiResponse<CreationAgentChatResponse>> submitQuestionAnswers(
            @RequestBody SubmitQuestionAnswersRequest request) {
        if (request == null || request.sessionId() == null || request.sessionId().isBlank()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "会话标识不能为空"));
        }
        java.util.Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("callId", request.callId() == null ? "" : request.callId());
        payload.put("skipped", Boolean.TRUE.equals(request.skipped()));
        payload.put("answers", request.answers() == null ? List.of() : request.answers());
        String effectiveEntrySource = CreationEntrySource.supported(request.entrySource())
                ? request.entrySource()
                : CreationEntrySource.CANVAS;

        AgentChatRequest chatRequest = new AgentChatRequest(
                request.sessionId(),
                effectiveEntrySource,
                "",
                request.canvasSnapshot(),
                List.of(),
                request.attachments() == null ? List.of() : request.attachments(),
                List.of(),
                request.creationSettings(),
                request.skillId(),
                request.skillIds(),
                null,
                null,
                "agent",
                request.approvalMode(),
                null,
                payload);
        log.info("多步提问回答恢复: entrySource={}, sessionId={}, callId={}, skipped={}",
                effectiveEntrySource, request.sessionId(), request.callId(), Boolean.TRUE.equals(request.skipped()));
        return currentUserProvider.currentUserId()
                .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, request.sessionId())
                        .then(creationAgentOrchestrator.submitQuestionAnswers(userId, chatRequest)))
                .map(ApiResponse::ok);
    }

    private Map<String, Object> parseSuspendedQuestion(String suspendedJson) {
        if (suspendedJson == null || suspendedJson.isBlank()) {
            return null;
        }
        try {
            com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot snapshot =
                    JSON.parseObject(suspendedJson, com.novanovastudio.agent.AgenticLoopRunner.SuspendedStateSnapshot.class);
            if (snapshot == null || snapshot.questions() == null || snapshot.questions().isEmpty()) {
                return null;
            }
            java.util.Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("requestId", snapshot.requestId());
            result.put("callId", snapshot.callId());
            result.put("questions", snapshot.questions());
            return result;
        } catch (Exception exception) {
            log.warn("解析画布挂起提问失败: {}", exception.getMessage());
            return null;
        }
    }

    /** 画布会话状态响应。 */
    public record CanvasAgentStateResponse(
            List<AgentTimelineItem> timeline,
            List<AgentWorkspaceDoc> workspaceDocs,
            Map<String, Object> suspendedQuestion,
            AgenticLoopRunner.ActiveTurnSnapshot activeTurn
    ) {
        /** 保留三参数构造方式。 */
        public CanvasAgentStateResponse(
                List<AgentTimelineItem> timeline,
                List<AgentWorkspaceDoc> workspaceDocs,
                Map<String, Object> suspendedQuestion) {
            this(timeline, workspaceDocs, suspendedQuestion, null);
        }
    }

    /** 提交提问卡片回答请求。 */
    public record SubmitQuestionAnswersRequest(
            String sessionId,
            String callId,
            Boolean skipped,
            List<Map<String, Object>> answers,
            Map<String, Object> canvasSnapshot,
            CreationSettings creationSettings,
            String approvalMode,
            String skillId,
            List<String> skillIds,
            String entrySource,
            List<AgentChatRequest.Attachment> attachments
    ) {
        /** 兼容不携带附件的旧调用方。 */
        public SubmitQuestionAnswersRequest(
                String sessionId,
                String callId,
                Boolean skipped,
                List<Map<String, Object>> answers,
                Map<String, Object> canvasSnapshot,
                CreationSettings creationSettings,
                String approvalMode,
                String skillId,
                List<String> skillIds,
                String entrySource) {
            this(sessionId, callId, skipped, answers, canvasSnapshot, creationSettings,
                    approvalMode, skillId, skillIds, entrySource, List.of());
        }
    }

    /**
     * 按请求ID停止当前用户的主Agent请求及其关联生成任务。
     *
     * @param request AgentCancelRequest 会话取消请求
     * @return Mono<ApiResponse<Void>> 停止结果
     */
    @PostMapping("/cancelChat")
    public Mono<ApiResponse<Void>> cancelChat(@Valid @RequestBody AgentCancelRequest request) {
        log.info("停止 Agent 对话请求: sessionId={}, requestId={}", request.sessionId(), request.requestId());
        return currentUserProvider.currentUserId()
                .flatMap(userId -> creationAgentOrchestrator.cancelChat(userId, request.requestId(), Boolean.TRUE.equals(request.forfeitSubmittedGeneration())))
                .thenReturn(ApiResponse.ok(null));
    }

    /**
     * 按请求ID查询当前用户的主Agent请求状态，供前端在SSE事件丢失时对账终态。
     *
     * @param requestId String 主Agent请求ID
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ApiResponse<AgentRequestStatusResponse>> 请求状态和终态说明
     */
    @GetMapping("/requestStatus")
    public Mono<ApiResponse<AgentRequestStatusResponse>> requestStatus(@RequestParam String requestId, ServerWebExchange exchange) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> creationAgentRequestRepository.findByIdForUser(userId, requestId))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.agentRequestNotFound"))))
                .map(request -> ApiResponse.ok(new AgentRequestStatusResponse(
                        request.getStatus(), localizedRequestMessage(request, WebsiteLanguage.resolve(exchange)))));
    }

    /**
     * 查询当前用户在指定入口分区内仍在执行的主Agent请求，供页面刷新后重新接入。
     *
     * @param entrySource String 入口来源
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ApiResponse<AgentActiveRequestResponse>> 进行中请求；没有时data为null
     */
    @GetMapping("/activeRequest")
    public Mono<ApiResponse<AgentActiveRequestResponse>> activeRequest(@RequestParam String entrySource, ServerWebExchange exchange) {
        if (!CreationEntrySource.supported(entrySource)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidAgentEntry")));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> Flux.concat(creationAgentRequestRepository.listRunningRequests(),
                                creationAgentRequestRepository.listQueuedRequests())
                        .filter(request -> userId.equals(request.getUserId()) && entrySource.equals(request.getEntrySource()))
                        .next()
                        .map(request -> ApiResponse.ok(new AgentActiveRequestResponse(request.getId(),
                                request.getSessionId(), request.getStatus(),
                                localizedRequestMessage(request, WebsiteLanguage.resolve(exchange)),
                                readSnapshotProjectId(request.getRequestData()))))
                        .defaultIfEmpty(ApiResponse.<AgentActiveRequestResponse>ok(null)));
    }

    /**
     * 读取请求快照中的画布项目ID，供前端判断该请求是否属于当前画布。
     *
     * @param requestData String 主Agent请求快照JSON
     * @return String 画布项目ID；非画布请求或解析失败时返回空串
     */
    private static String readSnapshotProjectId(String requestData) {
        if (requestData == null || requestData.isBlank()) {
            return "";
        }
        try {
            JSONObject snapshot = JSON.parseObject(requestData);
            JSONObject canvasSnapshot = snapshot == null ? null : snapshot.getJSONObject("canvasSnapshot");
            String projectId = canvasSnapshot == null ? null : canvasSnapshot.getString("projectId");
            return projectId == null ? "" : projectId;
        } catch (Exception exception) {
            log.warn("解析主Agent请求快照项目ID失败", exception);
            return "";
        }
    }

    /**
     * 重放等待前端执行、且当前页面未在执行的前端工具调用。
     *
     * @param request AgentReplayToolsRequest 会话、请求和当前页面在执行的工具调用ID
     * @return Mono<ApiResponse<Integer>> 重放数量
     */
    @PostMapping("/replayPendingTools")
    public Mono<ApiResponse<Integer>> replayPendingTools(@Valid @RequestBody AgentReplayToolsRequest request) {
        log.info("重放前端工具调用请求: sessionId={}, requestId={}, activeCallIds={}",
                request.sessionId(), request.requestId(), request.activeToolCallIds());
        return currentUserProvider.currentUserId()
                .flatMap(userId -> creationAgentRequestRepository.findByIdForUser(userId, request.requestId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.agentRequestNotFound"))))
                        .flatMap(current -> {
                            if (current.getSessionId() == null || !current.getSessionId().equals(request.sessionId())) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.conversationDoesNotMatchAgentRequest")));
                            }
                            if (!isExecutingRequestStatus(current.getStatus())) {
                                return Mono.just(0);
                            }
                            List<String> activeCallIds = request.activeToolCallIds() == null ? List.of() : request.activeToolCallIds();
                            return Mono.just(agentTaskOrchestratorProvider.getObject()
                                    .replayPendingFrontendCalls(userId, request.sessionId(), new HashSet<>(activeCallIds)));
                        }))
                .map(ApiResponse::ok);
    }

    /**
     * 判断主Agent请求是否仍在执行（排队或运行）。
     *
     * @param status String 请求状态
     * @return boolean 是否仍在执行
     */
    private static boolean isExecutingRequestStatus(String status) {
        return "queued".equals(status) || "running".equals(status);
    }

    /**
     * 订阅 SSE 事件流。前端建立长连接，接收 text-delta、tool-execute、task-complete、error 事件。
     *
     * @param exchange ServerWebExchange 当前请求
     * @return Flux<ServerSentEvent<AgentEvent>> SSE 事件流
     */
    @GetMapping(value = "/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<ServerSentEvent<AgentEvent>> subscribe(ServerWebExchange exchange) {
        return currentUserProvider.currentUserId()
            .flatMapMany(userId -> teamTaskScopeService.guardEvents(eventEmitter.subscribe(userId)))
            .map(event -> ServerSentEvent.<AgentEvent>builder()
                .event(event.type())
                .data(event.withLocale(WebsiteLanguage.resolve(exchange)))
                .build());
    }

    /**
     * 前端工具执行结果回传。Agent Loop 阻塞等待此结果后继续。
     *
     * @param request AgentToolResult 工具结果
     * @return Mono<ApiResponse<Void>>
     */
    @PostMapping("/tool-result")
    public Mono<ApiResponse<Void>> submitToolResult(@Valid @RequestBody AgentToolResult request) {
        log.info("Agent 工具结果回传: sessionId={}, requestId={}, callId={}",
                request.sessionId(), request.requestId(), request.callId());
        return currentUserProvider.currentUserId()
            .flatMap(userId -> teamTaskScopeService.requireSessionAccess(userId, request.sessionId()).then(toolResultRelay.publish(userId, request)))
            .thenReturn(ApiResponse.ok(null));
    }
    /**
     * 按查询语言读取请求持久化系统提示。
     * @param request com.novanovastudio.entity.CreationAgentRequest 请求实体
     * @param locale java.util.Locale 请求语言
     * @return String 系统提示
     */
    private String localizedRequestMessage(com.novanovastudio.entity.CreationAgentRequest request, java.util.Locale locale) {
        SystemMessage message = SystemMessage.stored(request.getErrorMessageKey(), request.getErrorMessageArguments());
        return message == null ? "" : message.render(locale);
    }
}
