package com.novanovastudio.service;

import static com.novanovastudio.agent.ToolSchema.prop;
import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 远程 Streamable HTTP MCP 工具调度服务。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-06 10:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class McpService {

    /** 支持的 MCP 协议版本 */
    private static final String PROTOCOL_VERSION = "2025-03-26";

    /** 服务标识 */
    private static final String SERVER_NAME = "novanova-studio";

    /** 服务版本 */
    private static final String SERVER_VERSION = "1.0.0";

    /** 终态任务状态集合 */
    private static final Set<String> TERMINAL_STATUSES = Set.of("success", "failed", "canceled");

    /** 最大短轮询等待秒数 */
    private static final int MAX_WAIT_SECONDS = 15;

    /** AI 任务服务 */
    private final AiTaskService aiTaskService;

    /** 用户仓储 */
    private final UserRepository userRepository;

    /** 参考图库服务 */
    private final ReferenceGalleryService referenceGalleryService;

    /** 当前登录用户 */
    private final CurrentUserProvider currentUserProvider;

    /**
     * 处理单个 JSON-RPC 2.0 MCP 请求。
     *
     * @param request JSONObject JSON-RPC 请求对象
     * @return Mono<Map<String, Object>> JSON-RPC 响应对象
     */
    public Mono<Map<String, Object>> handleRequest(JSONObject request) {
        if (request == null) {
            return Mono.just(jsonRpcError(null, -32600, "Invalid Request"));
        }
        Object id = request.get("id");
        String method = request.getString("method");
        if (!StringUtils.hasText(method)) {
            return Mono.just(jsonRpcError(id, -32600, "method is required"));
        }
        JSONObject params = request.getJSONObject("params");
        if (params == null) {
            params = new JSONObject();
        }
        return switch (method) {
            case "initialize" -> Mono.just(jsonRpcResult(id, initializeResult()));
            case "ping" -> Mono.just(jsonRpcResult(id, Map.of()));
            case "tools/list" -> Mono.just(jsonRpcResult(id, Map.of("tools", toolDefinitions())));
            case "tools/call" -> callTool(id, params);
            default -> Mono.just(jsonRpcError(id, -32601, "Method not found: " + method));
        };
    }

    /** 构建 initialize 握手结果。 */
    private Map<String, Object> initializeResult() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("protocolVersion", PROTOCOL_VERSION);
        result.put("capabilities", Map.of("tools", Map.of()));
        result.put("serverInfo", Map.of("name", SERVER_NAME, "version", SERVER_VERSION));
        result.put("instructions", "Use list_models first to discover valid image/video models and parameters before generating media. Use get_task_status with waitSeconds to wait for async generation outputs.");
        return result;
    }

    /** 执行 tools/call 分发并统一封装为 MCP content 响应。 */
    private Mono<Map<String, Object>> callTool(Object id, JSONObject params) {
        String name = params.getString("name");
        if (!StringUtils.hasText(name)) {
            return Mono.just(jsonRpcError(id, -32602, "Tool name is required"));
        }
        JSONObject arguments = params.getJSONObject("arguments");
        JSONObject args = arguments == null ? new JSONObject() : arguments;
        return dispatchTool(name.trim(), args)
                .map(payload -> jsonRpcResult(id, toolSuccess(payload)))
                .onErrorResume(BusinessException.class, exception -> Mono.just(jsonRpcResult(id, toolError(resolveMessage(exception)))))
                .onErrorResume(IllegalArgumentException.class, exception -> Mono.just(jsonRpcResult(id, toolError(exception.getMessage()))))
                .onErrorResume(Throwable.class, exception -> {
                    log.error("MCP 工具调用失败: tool={}", name, exception);
                    return Mono.just(jsonRpcResult(id, toolError("Internal error: " + exception.getMessage())));
                });
    }

    /** 路由具体工具执行。 */
    private Mono<Object> dispatchTool(String name, JSONObject args) {
        return switch (name) {
            case "list_models" -> listModelsTool(args);
            case "get_account_status" -> getAccountStatusTool();
            case "generate_image" -> generateImageTool(args);
            case "generate_video" -> generateVideoTool(args);
            case "get_task_status" -> getTaskStatusTool(args);
            case "list_tasks" -> listTasksTool(args);
            case "list_references" -> listReferencesTool(args);
            default -> Mono.error(new IllegalArgumentException("Unknown tool: " + name));
        };
    }

    /** 1. 查询可用模型与计费说明。 */
    private Mono<Object> listModelsTool(JSONObject args) {
        String type = trimToNull(args.getString("type"));
        return aiTaskService.listModels().map(response -> {
            List<Map<String, Object>> items = response.models().stream()
                    .filter(model -> type == null || type.equalsIgnoreCase(model.capability()))
                    .map(model -> {
                        Map<String, Object> item = new LinkedHashMap<>();
                        item.put("value", model.value());
                        item.put("label", model.label());
                        item.put("type", model.capability());
                        item.put("provider", model.provider());
                        item.put("defaultModel", Boolean.TRUE.equals(model.defaultModel()));
                        item.put("creditCost", model.creditCost());
                        item.put("creditUnit", model.creditUnit());
                        item.put("capabilities", model.capabilities());
                        if (StringUtils.hasText(model.description())) {
                            item.put("description", model.description());
                        }
                        if (model.imageBillingConfiguration() != null) {
                            item.put("imageBillingConfiguration", model.imageBillingConfiguration());
                        }
                        if (model.videoBillingConfiguration() != null) {
                            item.put("videoBillingConfiguration", model.videoBillingConfiguration());
                        }
                        if (model.audioBillingConfiguration() != null) {
                            item.put("audioBillingConfiguration", model.audioBillingConfiguration());
                        }
                        if (model.videoGenerationConstraints() != null && !model.videoGenerationConstraints().isEmpty()) {
                            item.put("videoGenerationConstraints", model.videoGenerationConstraints());
                        }
                        return item;
                    })
                    .toList();
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("models", items);
            payload.put("imageModels", response.imageModels());
            payload.put("videoModels", response.videoModels());
            return (Object) payload;
        });
    }

    /** 2. 查询当前授权账号与积分余额。 */
    private Mono<Object> getAccountStatusTool() {
        return currentUserProvider.currentUserId()
                .flatMap(userRepository::findById)
                .map(user -> {
                    Map<String, Object> payload = new LinkedHashMap<>();
                    payload.put("userId", user.getId());
                    payload.put("username", StringUtils.hasText(user.getUsername()) ? user.getUsername() : user.getEmail());
                    payload.put("nickname", user.getNickname());
                    payload.put("creditBalance", user.getCreditBalance());
                    payload.put("status", user.getStatus());
                    return (Object) payload;
                });
    }

    /** 3. 提交生图任务。 */
    private Mono<Object> generateImageTool(JSONObject args) {
        String prompt = trimToNull(args.getString("prompt"));
        if (prompt == null) {
            return Mono.error(new IllegalArgumentException("prompt is required"));
        }
        String model = trimToNull(args.getString("model"));
        Map<String, Object> parameters = new LinkedHashMap<>();
        putIfPresent(parameters, "size", trimToNull(args.getString("aspectRatio")));
        putIfPresent(parameters, "resolution", trimToNull(args.getString("resolution")));
        List<AiTaskDtos.AiTaskMediaReference> references = buildImageReferences(args.getList("referenceUrls", String.class), null);
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "image",
                prompt,
                model,
                parameters,
                references,
                null,
                AiTaskSources.MCP_PLUGIN
        );
        return aiTaskService.createTask(request)
                .map(task -> (Object) simplifyTask(task.withLocale(Locale.SIMPLIFIED_CHINESE)));
    }

    /** 4. 提交生视频任务。 */
    private Mono<Object> generateVideoTool(JSONObject args) {
        String prompt = trimToNull(args.getString("prompt"));
        if (prompt == null) {
            return Mono.error(new IllegalArgumentException("prompt is required"));
        }
        String model = trimToNull(args.getString("model"));
        List<String> referenceUrls = args.getList("referenceUrls", String.class);
        String mode = trimToNull(args.getString("videoGenerationMode"));
        if (mode == null) {
            mode = (referenceUrls == null || referenceUrls.isEmpty()) ? "text-to-video" : "image-to-video";
        }
        Map<String, Object> parameters = new LinkedHashMap<>();
        putIfPresent(parameters, "size", trimToNull(args.getString("aspectRatio")));
        putIfPresent(parameters, "resolution", trimToNull(args.getString("resolution")));
        Object duration = args.get("duration");
        if (duration != null) {
            parameters.put("seconds", String.valueOf(duration));
        }
        List<AiTaskDtos.AiTaskMediaReference> references = buildImageReferences(referenceUrls, mode);
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                "video",
                prompt,
                model,
                parameters,
                references,
                null,
                AiTaskSources.MCP_PLUGIN,
                mode
        );
        return aiTaskService.createTask(request)
                .map(task -> (Object) simplifyTask(task.withLocale(Locale.SIMPLIFIED_CHINESE)));
    }

    /** 5. 查询任务状态（支持短轮询等待）。 */
    private Mono<Object> getTaskStatusTool(JSONObject args) {
        String taskId = trimToNull(args.getString("taskId"));
        if (taskId == null) {
            return Mono.error(new IllegalArgumentException("taskId is required"));
        }
        int waitSeconds = Math.max(0, Math.min(MAX_WAIT_SECONDS, args.getIntValue("waitSeconds", 0)));
        long deadlineNanos = System.nanoTime() + Duration.ofSeconds(waitSeconds).toNanos();
        return pollTaskUntilDone(taskId, deadlineNanos)
                .map(task -> (Object) simplifyTask(task.withLocale(Locale.SIMPLIFIED_CHINESE)));
    }

    /** 响应式短轮询，直到终态或超时。 */
    private Mono<AiTaskDtos.AiGenerationTaskResponse> pollTaskUntilDone(String taskId, long deadlineNanos) {
        return aiTaskService.getTask(taskId).flatMap(task -> {
            if (isTerminal(task.status()) || System.nanoTime() >= deadlineNanos) {
                return Mono.just(task);
            }
            return Mono.delay(Duration.ofSeconds(2))
                    .then(pollTaskUntilDone(taskId, deadlineNanos));
        });
    }

    /** 6. 查询近期生成任务列表。 */
    private Mono<Object> listTasksTool(JSONObject args) {
        String status = trimToNull(args.getString("status"));
        List<String> statuses = status == null ? List.of() : List.of(status);
        int limit = Math.max(1, Math.min(50, args.getIntValue("limit", 10)));
        return aiTaskService.listTasks(statuses).map(tasks -> {
            List<Map<String, Object>> items = tasks.stream()
                    .limit(limit)
                    .map(task -> simplifyTask(task.withLocale(Locale.SIMPLIFIED_CHINESE)))
                    .toList();
            return (Object) Map.of("tasks", items);
        });
    }

    /** 7. 查询参考图库资源。 */
    private Mono<Object> listReferencesTool(JSONObject args) {
        String libraryType = trimToNull(args.getString("libraryType"));
        if (libraryType == null) {
            libraryType = "character";
        }
        String keyword = trimToNull(args.getString("keyword"));
        int page = Math.max(1, args.getIntValue("page", 1));
        int pageSize = Math.max(1, Math.min(50, args.getIntValue("pageSize", 12)));
        ReferenceGalleryDtos.ListItemsQuery query = new ReferenceGalleryDtos.ListItemsQuery(
                libraryType, null, null, null, null, false, keyword, page, pageSize);
        return referenceGalleryService.listItems(query).map(response -> (Object) response);
    }

    /** 构造图片媒体引用，兼容首尾帧模式的角色标记。 */
    private List<AiTaskDtos.AiTaskMediaReference> buildImageReferences(List<String> urls, String videoMode) {
        if (urls == null || urls.isEmpty()) {
            return List.of();
        }
        List<AiTaskDtos.AiTaskMediaReference> references = new ArrayList<>();
        for (int i = 0; i < urls.size(); i++) {
            String url = trimToNull(urls.get(i));
            if (url == null) {
                continue;
            }
            String role = null;
            if ("first-last-frame-to-video".equals(videoMode)) {
                role = i == 0 ? "first_frame" : (i == 1 ? "last_frame" : null);
            }
            references.add(new AiTaskDtos.AiTaskMediaReference(
                    "mcp-" + UUID.randomUUID(),
                    "reference-" + (i + 1),
                    inferImageMimeType(url),
                    null,
                    url,
                    role
            ));
        }
        return references;
    }

    /** 根据 URL 后缀推断图片 MIME 类型。 */
    private String inferImageMimeType(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.contains(".jpg") || lower.contains(".jpeg")) {
            return "image/jpeg";
        }
        if (lower.contains(".webp")) {
            return "image/webp";
        }
        return "image/png";
    }

    /** 精简任务返回，方便 Agent 提取结果 URL 与错误状态。 */
    private Map<String, Object> simplifyTask(AiTaskDtos.AiGenerationTaskResponse task) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("taskId", task.id());
        item.put("taskType", task.taskType());
        item.put("model", task.model());
        item.put("provider", task.provider());
        item.put("status", task.status());
        item.put("progress", task.progress());
        if (task.resultData() != null && !task.resultData().isEmpty()) {
            item.put("resultData", task.resultData());
        }
        if (StringUtils.hasText(task.errorMessage())) {
            item.put("errorMessage", task.errorMessage());
        }
        item.put("createdAt", task.createdAt());
        item.put("completedAt", task.completedAt());
        return item;
    }

    /** 声明 7 个核心 MCP Tool 元数据。 */
    private List<Map<String, Object>> toolDefinitions() {
        return List.of(
                tool("list_models",
                        "List available NovaNova Studio image and video generation models with pricing and parameter constraints.",
                        schema(Map.of(
                                "type", prop("string", "Optional filter: 'image' or 'video'")
                        ), List.of())),
                tool("get_account_status",
                        "Get the authenticated NovaNova Studio user's profile and current credit balance.",
                        schema(Map.of(), List.of())),
                tool("generate_image",
                        "Submit an asynchronous image generation or image-to-image task.",
                        schema(Map.of(
                                "prompt", prop("string", "Detailed visual prompt for the image"),
                                "model", prop("string", "Model value from list_models (uses default model if omitted)"),
                                "aspectRatio", prop("string", "Optional aspect ratio or size, e.g. '16:9', '1:1', '9:16'"),
                                "resolution", prop("string", "Optional resolution tier configured for the model, e.g. '1K', '2K', '4K', '8K'"),
                                "referenceUrls", arrayProp("Optional list of reference image URLs for image-to-image")
                        ), List.of("prompt"))),
                tool("generate_video",
                        "Submit an asynchronous video generation task (text-to-video, image-to-video, or first-last-frame-to-video).",
                        schema(Map.of(
                                "prompt", prop("string", "Detailed motion, camera, and scene prompt for the video"),
                                "model", prop("string", "Video model value from list_models (uses default model if omitted)"),
                                "videoGenerationMode", prop("string", "Optional mode: text-to-video, image-to-video, reference-to-video, or first-last-frame-to-video"),
                                "aspectRatio", prop("string", "Optional aspect ratio or size, e.g. '16:9', '9:16'"),
                                "resolution", prop("string", "Optional video resolution, e.g. '720p', '1080p'"),
                                "duration", prop("integer", "Optional video duration in seconds"),
                                "referenceUrls", arrayProp("Optional list of reference image URLs (2 URLs in order for first-last-frame-to-video)")
                        ), List.of("prompt"))),
                tool("get_task_status",
                        "Query the status and output URLs of an AI generation task, optionally waiting up to 15 seconds.",
                        schema(Map.of(
                                "taskId", prop("string", "Task ID returned by generate_image or generate_video"),
                                "waitSeconds", prop("integer", "Optional seconds to wait for completion (0 to 15)")
                        ), List.of("taskId"))),
                tool("list_tasks",
                        "List recent AI generation tasks for the authenticated user.",
                        schema(Map.of(
                                "status", prop("string", "Optional status filter: pending, running, success, failed, canceled"),
                                "limit", prop("integer", "Maximum number of tasks to return (default 10, max 50)")
                        ), List.of())),
                tool("list_references",
                        "Browse NovaNova Studio reference gallery assets (characters, scenes, props, poses, etc.).",
                        schema(Map.of(
                                "libraryType", prop("string", "Gallery type: character, scene, prop, pose, costume, portrait"),
                                "keyword", prop("string", "Optional search keyword"),
                                "page", prop("integer", "Page number starting from 1"),
                                "pageSize", prop("integer", "Page size (default 12, max 50)")
                        ), List.of()))
        );
    }

    private Map<String, Object> tool(String name, String description, Map<String, Object> inputSchema) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("name", name);
        item.put("description", description);
        item.put("inputSchema", inputSchema);
        return item;
    }

    private Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("type", "object");
        item.put("properties", properties);
        if (!required.isEmpty()) {
            item.put("required", required);
        }
        return item;
    }

    private Map<String, Object> arrayProp(String description) {
        return Map.of("type", "array", "items", Map.of("type", "string"), "description", description);
    }

    private Map<String, Object> toolSuccess(Object payload) {
        return Map.of(
                "content", List.of(Map.of("type", "text", "text", JSON.toJSONString(payload))),
                "isError", false
        );
    }

    private Map<String, Object> toolError(String message) {
        return Map.of(
                "content", List.of(Map.of("type", "text", "text", StringUtils.hasText(message) ? message : "Tool execution failed")),
                "isError", true
        );
    }

    private Map<String, Object> jsonRpcResult(Object id, Object result) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", id);
        response.put("result", result);
        return response;
    }

    private Map<String, Object> jsonRpcError(Object id, int code, String message) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("jsonrpc", "2.0");
        response.put("id", id);
        response.put("error", Map.of("code", code, "message", message));
        return response;
    }

    private boolean isTerminal(String status) {
        return status != null && TERMINAL_STATUSES.contains(status);
    }

    private String resolveMessage(BusinessException exception) {
        return exception.getSystemMessage() != null
                ? exception.getSystemMessage().render(Locale.SIMPLIFIED_CHINESE)
                : exception.getMessage();
    }

    private String trimToNull(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        return value.trim();
    }

    private void putIfPresent(Map<String, Object> target, String key, String value) {
        if (value != null) {
            target.put(key, value);
        }
    }
}
