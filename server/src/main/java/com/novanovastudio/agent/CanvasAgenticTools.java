package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentWorkspaceDocService.WriteOutcome;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentTool;
import com.novanovastudio.agent.dto.AgentToolResult.ToolResult;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import com.novanovastudio.agent.dto.CreationPlan;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.agent.dto.CreationTask;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.repository.AgentPlanRepository;
import com.novanovastudio.service.CreditService;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolResultState;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.tool.Toolkit;
import io.agentscope.core.tool.ToolkitConfig;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 画布长程 Agent 工具集构建器。
 * <p>
 * 统一装配工作区文档工具（写入即直接同步画布文本节点）、全量画布节点读取、
 * 画布前端操作桥接、批量生产计划派发（复用 {@link CreationPlanExecutor}）、
 * 外部挂起提问 {@code ask_user_questions}，以及上下文隔离子 Agent {@code run_subtask}。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:05
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class CanvasAgenticTools {

    private static final Set<String> READ_ONLY_CANVAS_TOOLS = Set.of(
            "canvas_get_state", "canvas_get_selection", "canvas_export_snapshot");

    private static final Set<String> GENERATION_CANVAS_TOOLS = Set.of(
            "canvas_generate_text", "canvas_generate_image", "canvas_generate_video",
            "canvas_create_generation_flow", "canvas_run_generation");

    private final AgentWorkspaceDocService docService;
    private final AgentToolRegistry toolRegistry;
    private final ObjectProvider<AgentTaskOrchestrator> frontendToolExecutorProvider;
    private final AgentPlanRepository planRepository;
    private final CreationPlanExecutor planExecutor;
    private final AgentEventEmitter eventEmitter;
    private final AgentExecutionRegistry executionRegistry;
    private final CanvasSnapshotCompactor canvasSnapshotCompactor;
    private com.novanovastudio.service.CanvasScriptCreationService scriptCreationService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setScriptCreationService(com.novanovastudio.service.CanvasScriptCreationService scriptCreationService) {
        this.scriptCreationService = scriptCreationService;
    }

    /**
     * 构建画布主 Agent 专用并行工具包。
     *
     * @param context RunContext 本次请求上下文
     * @return Toolkit 已装配并行执行能力的工具包
     */
    public Toolkit buildMainToolkit(RunContext context) {
        Toolkit toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
        registerDocTools(toolkit, context);
        registerCanvasReadNodesTool(toolkit, context);
        registerScriptCreationTools(toolkit, context);
        registerBridgedCanvasTools(toolkit, context);
        registerDispatchBatchTool(toolkit, context);
        registerAskUserQuestionsSchema(toolkit);
        registerSubtaskTool(toolkit, context);
        return toolkit;
    }

    private void registerScriptCreationTools(Toolkit toolkit, RunContext context) {
        toolkit.registerAgentTool(tool(
                "canvas_parse_script_structure",
                "解析指定画布剧本节点（script）或文本节点（text）的分集、场次与角色/场景/道具资产清单。"
                        + "收到「全能创作」请求时先调用此工具判断是否有多集（needsEpisodeSelection=true 时先让用户选集）。",
                schema(Map.of("node_id", prop("string", "目标剧本节点或文本节点的 ID")), List.of("node_id")),
                (callId, args) -> {
                    if (scriptCreationService == null) {
                        return Mono.just(errResult(callId, "canvas_parse_script_structure", "剧本创作服务不可用"));
                    }
                    String nodeId = str(args.get("node_id"));
                    List<Map<String, Object>> matched = extractFullNodes(context.rawCanvasSnapshot(), List.of(nodeId));
                    if (matched.isEmpty()) {
                        return Mono.just(errResult(callId, "canvas_parse_script_structure", "未找到画布节点: " + nodeId));
                    }
                    String textModel = context.request() == null || context.request().creationSettings() == null
                            ? null : context.request().creationSettings().textModel();
                    return scriptCreationService.parseScriptNodeStructure(
                                    context.userId(), context.requestId(), matched.getFirst(),
                                    context.rawCanvasSnapshot(), textModel)
                            .map(data -> okResult(callId, "canvas_parse_script_structure", data))
                            .onErrorResume(err -> Mono.just(errResult(callId, "canvas_parse_script_structure", err.getMessage())));
                }));

        toolkit.registerAgentTool(tool(
                "canvas_run_omnipotent_script_creation",
                "执行画布剧本「全能创作」全流程：复用漫剧底层分镜与提示词合成引擎，"
                        + "依次在画布创建「分集文本节点 → 场次文本节点 → 场次分镜规划文本节点 → 去重角色/场景/道具待生图节点 + 分镜视频节点（写入最终提示词）」，"
                        + "并严格按 @图片1/@图片2 顺序完成连线。会自动识别并复用画布上已存在的分集、场次、分镜规划、视频与资产图节点，避免重复创建。资产图片和视频节点均保持待生成（idle）状态，绝不自动扣费生图或生视频。",
                schema(Map.of(
                        "node_id", prop("string", "源剧本或文本节点 ID"),
                        "episode_numbers", arrayProp("目标集号列表（从 1 起），留空表示全部集数", prop("integer", "集号")),
                        "aspect_ratio", prop("string", "画幅比例，如 9:16、16:9、1:1"),
                        "visual_style", prop("string", "整体视觉风格描述，如 电影感写实风格 / 日系赛璐璐动漫风"),
                        "shot_duration", prop("integer", "单镜目标时长秒数（2~15，默认 5）")),
                        List.of("node_id")),
                (callId, args) -> {
                    if (scriptCreationService == null) {
                        return Mono.just(errResult(callId, "canvas_run_omnipotent_script_creation", "剧本创作服务不可用"));
                    }
                    String nodeId = str(args.get("node_id"));
                    List<Map<String, Object>> matched = extractFullNodes(context.rawCanvasSnapshot(), List.of(nodeId));
                    if (matched.isEmpty()) {
                        return Mono.just(errResult(callId, "canvas_run_omnipotent_script_creation", "未找到画布节点: " + nodeId));
                    }
                    List<Integer> epNums = new ArrayList<>();
                    if (args.get("episode_numbers") instanceof List<?> rawList) {
                        for (Object item : rawList) {
                            if (item instanceof Number n) epNums.add(n.intValue());
                            else {
                                try { epNums.add(Integer.parseInt(String.valueOf(item).trim())); } catch (NumberFormatException ignored) {}
                            }
                        }
                    }
                    Integer shotDuration = args.get("shot_duration") instanceof Number n ? n.intValue() : null;
                    String textModel = context.request() == null || context.request().creationSettings() == null
                            ? null : context.request().creationSettings().textModel();
                    return scriptCreationService.runOmnipotentCreation(
                                    context.userId(), context.sessionId(), context.requestId(),
                                    matched.getFirst(), context.rawCanvasSnapshot(), epNums, str(args.get("aspect_ratio")),
                                    str(args.get("visual_style")), shotDuration, textModel,
                                    context::updateCanvasSnapshot)
                            .map(data -> okResult(callId, "canvas_run_omnipotent_script_creation", data))
                            .onErrorResume(err -> Mono.just(errResult(callId, "canvas_run_omnipotent_script_creation", err.getMessage())));
                }));

        toolkit.registerAgentTool(tool(
                "canvas_prepare_script_asset_nodes",
                "从画布剧本节点或文本节点抽取指定类别的资产（角色/场景/道具），在画布创建预填设定提示词的待生图图片节点并连线（不立即扣费生图）。",
                schema(Map.of(
                        "node_id", prop("string", "源剧本或文本节点 ID"),
                        "asset_kinds", arrayProp("资产类别列表：character / scene / prop", prop("string", "类别")),
                        "visual_style", prop("string", "整体视觉风格描述，可选"),
                        "size", prop("string", "资产图比例，默认 16:9，可选 16:9、9:16、3:4、1:1")),
                        List.of("node_id", "asset_kinds")),
                (callId, args) -> {
                    if (scriptCreationService == null) {
                        return Mono.just(errResult(callId, "canvas_prepare_script_asset_nodes", "剧本创作服务不可用"));
                    }
                    String nodeId = str(args.get("node_id"));
                    List<Map<String, Object>> matched = extractFullNodes(context.rawCanvasSnapshot(), List.of(nodeId));
                    if (matched.isEmpty()) {
                        return Mono.just(errResult(callId, "canvas_prepare_script_asset_nodes", "未找到画布节点: " + nodeId));
                    }
                    String textModel = context.request() == null || context.request().creationSettings() == null
                            ? null : context.request().creationSettings().textModel();
                    return scriptCreationService.prepareScriptAssetNodes(
                                    context.userId(), context.sessionId(), context.requestId(),
                                    matched.getFirst(), context.rawCanvasSnapshot(), strList(args.get("asset_kinds")),
                                    str(args.get("visual_style")), str(args.get("size")),
                                    textModel, context::updateCanvasSnapshot)
                            .map(data -> okResult(callId, "canvas_prepare_script_asset_nodes", data))
                            .onErrorResume(err -> Mono.just(errResult(callId, "canvas_prepare_script_asset_nodes", err.getMessage())));
                }));
    }

    /** 构建子 Agent 轻量工具包（只读画布 + 工作区文档读写）。 */
    Toolkit buildSubagentToolkit(RunContext context) {
        Toolkit toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
        registerDocTools(toolkit, context);
        registerCanvasReadNodesTool(toolkit, context);
        return toolkit;
    }

    private void registerDocTools(Toolkit toolkit, RunContext context) {
        toolkit.registerAgentTool(tool(
                "doc_list",
                "列出当前会话工作区中的所有创作文档（docKey、标题、类型、字节数、行数、版本、已同步画布节点ID）。",
                schema(Map.of(), List.of()),
                (callId, args) -> docService.listDocs(context.userId(), context.sessionId())
                        .map(docs -> okResult(callId, "doc_list", Map.of(
                                "count", docs.size(),
                                "docs", docs.stream().map(this::docSummaryMap).toList())))));

        toolkit.registerAgentTool(tool(
                "doc_read",
                "读取指定工作区创作文档的完整正文与最新元信息，用于在写后核对内容、行数与字节大小。",
                schema(Map.of("doc_key", prop("string", "文档唯一键，如 spec_checklist 或 board_01")), List.of("doc_key")),
                (callId, args) -> {
                    String docKey = str(args.get("doc_key"));
                    return docService.readDoc(context.userId(), context.sessionId(), docKey, true, callId)
                            .doOnNext(doc -> context.onDocArtifact(callId, "read", doc))
                            .map(doc -> okResult(callId, "doc_read", docDetailMap(doc)))
                            .switchIfEmpty(Mono.just(errResult(callId, "doc_read", "文档不存在: " + docKey)));
                }));

        toolkit.registerAgentTool(tool(
                "doc_write",
                "创建或写入工作区创作文档（剧本、需求、检查表、分镜表等需要保留在画布上的交付文档），并直接同步创建/更新画布对应文本节点。严禁用于保存报错排查记录、失败诊断日志、调试过程或替代方案说明（此类信息请直接在对话中回复）。返回 byteSize、lineCount、version 供核对。",
                schema(Map.of(
                        "doc_key", prop("string", "会话内唯一键，建议使用英文蛇形命名，如 episode_spec、checklist、board_01、rule_check_v1"),
                        "title", prop("string", "展示给用户的中文文档标题，同时作为画布文本节点标题"),
                        "doc_type", enumProp("文档分类", List.of("spec", "checklist", "storyboard", "verification", "note")),
                        "mode", enumProp("写入模式：overwrite 覆盖全文；append 在现有正文末尾换行追加", List.of("overwrite", "append")),
                        "content", prop("string", "完整文本或追加正文内容（支持 Markdown）")),
                        List.of("doc_key", "content")),
                (callId, args) -> docService.writeDoc(
                                context.userId(), context.sessionId(),
                                str(args.get("doc_key")), str(args.get("title")),
                                str(args.get("doc_type")), str(args.get("mode")),
                                args.get("content") == null ? "" : String.valueOf(args.get("content")),
                                true, callId)
                        .doOnNext(outcome -> {
                            context.onDocArtifact(callId, outcome.action(), outcome.doc());
                            if (outcome.syncedSnapshot() != null) {
                                context.updateCanvasSnapshot(outcome.syncedSnapshot());
                            }
                        })
                        .map(outcome -> okResult(callId, "doc_write", writeOutcomeMap(outcome)))
                        .onErrorResume(err -> Mono.just(errResult(callId, "doc_write", err.getMessage())))));

        toolkit.registerAgentTool(tool(
                "doc_edit",
                "对已有工作区文档执行局部精确文本替换，并同步更新画布文本节点正文。",
                schema(Map.of(
                        "doc_key", prop("string", "目标文档唯一键"),
                        "old_text", prop("string", "文档中待替换的原文片段（必须精确匹配）"),
                        "new_text", prop("string", "替换后的新文本片段")),
                        List.of("doc_key", "old_text", "new_text")),
                (callId, args) -> docService.editDoc(
                                context.userId(), context.sessionId(),
                                str(args.get("doc_key")),
                                args.get("old_text") == null ? "" : String.valueOf(args.get("old_text")),
                                args.get("new_text") == null ? "" : String.valueOf(args.get("new_text")),
                                true, callId)
                        .doOnNext(outcome -> {
                            context.onDocArtifact(callId, outcome.action(), outcome.doc());
                            if (outcome.syncedSnapshot() != null) {
                                context.updateCanvasSnapshot(outcome.syncedSnapshot());
                            }
                        })
                        .map(outcome -> okResult(callId, "doc_edit", writeOutcomeMap(outcome)))
                        .onErrorResume(err -> Mono.just(errResult(callId, "doc_edit", err.getMessage())))));
    }

    private void registerCanvasReadNodesTool(Toolkit toolkit, RunContext context) {
        toolkit.registerAgentTool(tool(
                "canvas_read_nodes",
                "按节点ID列表读取画布节点的未截断完整内容（包含完整文本、分镜详情、生成提示词与连线关系）。",
                schema(Map.of("node_ids", arrayProp("需要读取完整内容的节点ID列表", prop("string", "画布节点ID"))), List.of("node_ids")),
                (callId, args) -> {
                    List<String> nodeIds = strList(args.get("node_ids"));
                    Map<String, Object> snapshot = context.rawCanvasSnapshot();
                    List<Map<String, Object>> matched = extractFullNodes(snapshot, nodeIds);
                    List<Map<String, Object>> relatedConnections = extractConnections(snapshot, nodeIds);
                    return Mono.just(okResult(callId, "canvas_read_nodes", Map.of(
                            "nodes", matched,
                            "connections", relatedConnections,
                            "foundCount", matched.size())));
                }));
    }

    private void registerBridgedCanvasTools(Toolkit toolkit, RunContext context) {
        for (AgentTool registeredTool : toolRegistry.allTools()) {
            String toolName = registeredTool.name();
            if (READ_ONLY_CANVAS_TOOLS.contains(toolName)) {
                toolkit.registerAgentTool(tool(
                        toolName,
                        registeredTool.description(),
                        schemaMap(registeredTool.parameters()),
                        (callId, args) -> Mono.just(executeSnapshotRead(callId, toolName, context))));
                continue;
            }
            toolkit.registerAgentTool(tool(
                    toolName,
                    registeredTool.description(),
                    schemaMap(registeredTool.parameters()),
                    (callId, args) -> executeBridgedFrontendTool(callId, toolName, args, context)));
        }
    }

    private void registerDispatchBatchTool(Toolkit toolkit, RunContext context) {
        Map<String, Object> taskProps = new LinkedHashMap<>();
        taskProps.put("taskId", prop("string", "批内唯一任务ID，如 shot_1_img"));
        taskProps.put("nodeId", prop("string", "可选，画布上已存在的待生成节点 ID；传入后直接原地触发该节点生成而不新建重复节点"));
        taskProps.put("taskType", enumProp("生成类型：image 或 video", List.of("image", "video")));
        taskProps.put("model", prop("string", "可选，必须填写【当前项目已配置的可选生成模型】中的完整 modelId（channelId::modelName）；留空时沿用当前页面默认模型"));
        taskProps.put("title", prop("string", "节点标题，如 分镜1 首帧图"));
        taskProps.put("prompt", prop("string", "完整详细的画面/视频提示词"));
        taskProps.put("dependsOn", arrayProp("依赖的前置任务ID列表，无依赖可省略", prop("string", "前置 taskId")));
        taskProps.put("referenceNodeIds", arrayProp("需连线作为参考图的现有画布节点ID列表", prop("string", "节点ID")));
        taskProps.put("size", prop("string", "画幅尺寸（如 9:16、16:9、1:1）"));
        taskProps.put("quality", prop("string", "画质参数（如 standard / high）"));
        taskProps.put("imageResolution", enumProp("图片分辨率", AiImageSizeSupport.RESOLUTIONS));
        taskProps.put("seconds", prop("string", "视频时长秒数（如 5、10、15）"));

        Map<String, Object> params = schema(Map.of(
                "summary", prop("string", "向用户展示的批量生成计划简述"),
                "tasks", arrayProp("按依赖有序排列的批量生成任务列表",
                        schema(taskProps, List.of("taskId", "taskType", "prompt")))),
                List.of("summary", "tasks"));

        toolkit.registerAgentTool(tool(
                "dispatch_creation_batch",
                "批量在画布上创建并并发执行图片或视频生成任务（支持任务依赖与参考图连线）。"
                        + "若处于人工审批模式（manual）或参数尚未确认，必须先调用 ask_user_questions 请用户确认后再执行。",
                params,
                (callId, args) -> executeDispatchBatch(callId, args, context)));
    }

    private void registerAskUserQuestionsSchema(Toolkit toolkit) {
        Map<String, Object> optionSchema = schema(Map.of(
                "label", prop("string", "选项展示标题"),
                "value", prop("string", "用户选中时返回的值"),
                "description", prop("string", "可选的补充说明")),
                List.of("label", "value"));
        Map<String, Object> questionSchema = schema(Map.of(
                "id", prop("string", "问题唯一编号，如 video_model"),
                "question", prop("string", "向用户提问的明确问题"),
                "multiple", prop("boolean", "是否允许多选，默认 false"),
                "allowCustom", prop("boolean", "是否允许用户输入自定义方案，默认 true"),
                "options", arrayProp("建议选项列表（2~4项，推荐项放第一项）", optionSchema)),
                List.of("id", "question", "options"));

        ToolSchema externalSchema = ToolSchema.builder()
                .name("ask_user_questions")
                .description("向用户发起结构化多步确认卡片（最多 5 题）并立即暂停等待用户回答。"
                        + "适用于：缺少视频/图片模型或参数、发现时长/预算超限、删除画布节点确认、需要用户从多方案中拍板。"
                        + "调用此工具后本轮将自动挂起，待用户点击「继续」后从断点携带回答恢复执行。")
                .parameters(schema(Map.of(
                        "questions", arrayProp("待用户确认的问题数组（1~5 题）", questionSchema)),
                        List.of("questions")))
                .build();
        toolkit.registerSchema(externalSchema);
    }

    private void registerSubtaskTool(Toolkit toolkit, RunContext context) {
        Map<String, Object> params = schema(Map.of(
                "role", prop("string", "子Agent职责定位，如 规则核对员、分镜细化专家"),
                "goal", prop("string", "明确的子任务目标与验收要求"),
                "doc_keys", arrayProp("需要预加载提供给子Agent的工作区文档键列表", prop("string", "docKey")),
                "node_ids", arrayProp("需要读取并注入子Agent的画布节点ID列表", prop("string", "nodeId")),
                "output_doc_key", prop("string", "可选，约定子Agent将结果写入的目标 docKey")),
                List.of("role", "goal"));

        toolkit.registerAgentTool(tool(
                "run_subtask",
                "派发一个隔离上下文的专注子Agent完成长文本整理、大纲核对或规则检查任务，避免污染主会话上下文。完成后返回精炼结论。",
                params,
                (callId, args) -> executeSubtask(callId, args, context)));
    }

    private ToolResultBlock executeSnapshotRead(String callId, String toolName, RunContext context) {
        Map<String, Object> compacted = canvasSnapshotCompactor.compact(context.rawCanvasSnapshot());
        if ("canvas_get_selection".equals(toolName)) {
            Object selectedIds = compacted.getOrDefault("selectedNodeIds", List.of());
            List<String> ids = strList(selectedIds);
            return okResult(callId, toolName, Map.of(
                    "selectedNodeIds", ids,
                    "selectedNodes", extractFullNodes(context.rawCanvasSnapshot(), ids)));
        }
        return okResult(callId, toolName, compacted);
    }

    private Mono<ToolResultBlock> executeBridgedFrontendTool(
            String callId,
            String toolName,
            Map<String, Object> rawArgs,
            RunContext context) {
        if (executionRegistry.isCancelRequested(context.sessionId())) {
            return Mono.just(errResult(callId, toolName, "请求已取消"));
        }
        if ("canvas_delete_nodes".equals(toolName) && !context.allowDeleteWithoutConfirm()) {
            if (!CanvasDeleteConfirmationSupport.isDeleteConfirmMessage(context.latestUserMessage(), List.of())) {
                return Mono.just(errResult(callId, toolName,
                        "安全拦截：删除画布节点前必须先调用 ask_user_questions 请用户明确确认待删节点。"));
            }
        }
        Map<String, Object> effectiveArgs;
        try {
            effectiveArgs = applyCanvasConstraints(toolName, rawArgs, context);
        } catch (IllegalArgumentException ex) {
            return Mono.just(errResult(callId, toolName, ex.getMessage()));
        }
        if (GENERATION_CANVAS_TOOLS.contains(toolName) && "manual".equals(context.approvalMode()) && !context.manualApproved()) {
            boolean autoRun = !"canvas_create_generation_flow".equals(toolName)
                    || Boolean.TRUE.equals(effectiveArgs.get("autoRun"));
            if (autoRun) {
                return Mono.just(errResult(callId, toolName,
                        "当前处于人工审批模式（manual），发起消耗积分的画布生成前必须先调用 ask_user_questions 请用户确认模型、数量与方案。"));
            }
        }
        AgentTaskOrchestrator bridge = frontendToolExecutorProvider.getIfAvailable();
        if (bridge == null) {
            return Mono.just(errResult(callId, toolName, "画布前端工具执行桥接不可用"));
        }
        String bridgeCallId = StringUtils.hasText(callId) ? callId : UUID.randomUUID().toString();
        return bridge.executeFrontendTool(context.userId(), context.sessionId(), bridgeCallId, toolName, effectiveArgs)
                .map(result -> {
                    if (result != null && result.ok() && result.data() != null
                            && result.data().get("canvasSnapshot") instanceof Map<?, ?> snap) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> updatedSnap = (Map<String, Object>) snap;
                        context.updateCanvasSnapshot(updatedSnap);
                    }
                    return result != null && result.ok()
                            ? okResult(callId, toolName, buildFrontendOkPayload(result))
                            : errResult(callId, toolName, result == null ? "前端执行失败" : result.message());
                });
    }

    private Mono<ToolResultBlock> executeDispatchBatch(
            String callId,
            Map<String, Object> args,
            RunContext context) {
        if ("manual".equals(context.approvalMode()) && !context.manualApproved()) {
            return Mono.just(errResult(callId, "dispatch_creation_batch",
                    "当前处于人工审批模式（manual），提交批量生图/生视频前必须先通过 ask_user_questions 展示任务清单并请用户确认。"));
        }
        String summary = StringUtils.hasText(str(args.get("summary"))) ? str(args.get("summary")) : "批量生成画布内容";
        List<?> rawTasks = args.get("tasks") instanceof List<?> list ? list : List.of();
        if (rawTasks.isEmpty()) {
            return Mono.just(errResult(callId, "dispatch_creation_batch", "tasks 不能为空"));
        }
        List<CreationTask> tasks = new ArrayList<>();
        CreationSettings settings = context.request() == null ? null : context.request().creationSettings();
        boolean overridePlanVideoModel = false;
        for (int i = 0; i < rawTasks.size(); i++) {
            Map<String, Object> item = mapOf(rawTasks.get(i));
            String taskId = StringUtils.hasText(str(item.get("taskId"))) ? str(item.get("taskId")) : "batch-" + (i + 1);
            String taskType = "video".equalsIgnoreCase(str(item.get("taskType"))) ? "video" : "image";
            String existingNodeId = str(item.get("nodeId"));
            String toolName = StringUtils.hasText(existingNodeId)
                    ? "canvas_run_generation"
                    : ("video".equals(taskType) ? "canvas_generate_video" : "canvas_generate_image");
            String prompt = str(item.get("prompt"));
            if (!StringUtils.hasText(prompt)) {
                return Mono.just(errResult(callId, "dispatch_creation_batch", "任务 " + taskId + " 缺少 prompt"));
            }
            Map<String, Object> toolArgs = new LinkedHashMap<>();
            if (StringUtils.hasText(existingNodeId)) {
                toolArgs.put("nodeId", existingNodeId);
                toolArgs.put("mode", taskType);
            }
            toolArgs.put("prompt", prompt);
            if (StringUtils.hasText(str(item.get("title")))) toolArgs.put("title", str(item.get("title")));
            String requestedModel = str(item.get("model"));
            if (StringUtils.hasText(requestedModel)) toolArgs.put("model", requestedModel);
            String size = StringUtils.hasText(str(item.get("size")))
                    ? str(item.get("size"))
                    : settings != null && StringUtils.hasText(settings.size()) ? settings.size() : "";
            if (StringUtils.hasText(size)) toolArgs.put("size", size);
            String quality = StringUtils.hasText(str(item.get("quality")))
                    ? str(item.get("quality"))
                    : settings != null && StringUtils.hasText(settings.quality()) ? settings.quality() : "";
            if (StringUtils.hasText(quality)) toolArgs.put("quality", quality);
            String imageResolution = StringUtils.hasText(str(item.get("imageResolution")))
                    ? str(item.get("imageResolution"))
                    : settings != null && StringUtils.hasText(settings.resolution()) ? settings.resolution() : "";
            if ("image".equals(taskType) && StringUtils.hasText(imageResolution)) {
                toolArgs.put("imageResolution", imageResolution);
            }
            if ("video".equals(taskType) && StringUtils.hasText(str(item.get("seconds")))) {
                toolArgs.put("seconds", str(item.get("seconds")));
            }
            List<String> refNodeIds = strList(item.get("referenceNodeIds"));
            if (!refNodeIds.isEmpty()) {
                toolArgs.put("referenceNodeIds", refNodeIds);
            }
            Map<String, Object> constrained;
            try {
                constrained = applyCanvasConstraints(toolName, toolArgs, context);
            } catch (IllegalArgumentException ex) {
                return Mono.just(errResult(callId, "dispatch_creation_batch", ex.getMessage()));
            }
            if ("video".equals(taskType) && StringUtils.hasText(str(constrained.get("model")))
                    && settings != null && StringUtils.hasText(settings.videoModel())
                    && !str(constrained.get("model")).equals(settings.videoModel())) {
                overridePlanVideoModel = true;
            }
            tasks.add(new CreationTask(
                    taskId, "canvas", "tool", prompt, "current",
                    strList(item.get("dependsOn")), toolName, constrained));
        }

        CreationSettings planSettings = overridePlanVideoModel ? clearVideoModel(settings) : settings;
        String planId = UUID.randomUUID().toString();
        CreationPlan plan = new CreationPlan(
                planId, summary, CreationEntrySource.CANVAS, summary, "", false,
                planSettings, tasks, List.of());

        return planRepository.create(context.userId(), context.sessionId(), plan)
                .then(Mono.fromRunnable(() -> {
                    context.onPlanCreated(planId);
                    eventEmitter.emit(context.userId(), AgentEvent.planCreated(
                            context.sessionId(), planId, plan.summary(), plan.tasks().size()));
                }))
                .then(planExecutor.execute(context.userId(), context.sessionId(), plan, context.request(), context.model()))
                .map(execSummary -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("planId", planId);
                    out.put("status", execSummary.status());
                    out.put("message", execSummary.message());
                    List<Map<String, Object>> taskOutcomes = new ArrayList<>();
                    BigDecimal totalCharged = BigDecimal.ZERO;
                    if (execSummary.tasks() != null) {
                        for (CreationPlanExecutor.TaskExecutionResult r : execSummary.tasks()) {
                            Map<String, Object> row = new LinkedHashMap<>();
                            row.put("taskId", r.taskId());
                            row.put("status", r.status());
                            row.put("message", r.message());
                            if (r.data() != null && r.data().get("nodeId") != null) {
                                row.put("nodeId", r.data().get("nodeId"));
                            }
                            if (r.data() != null && "success".equals(r.status()) && r.data().get("chargedCredits") != null) {
                                String chargedStr = String.valueOf(r.data().get("chargedCredits"));
                                row.put("chargedCredits", chargedStr);
                                try {
                                    totalCharged = CreditAmounts.of(totalCharged.add(CreditAmounts.of(chargedStr)));
                                } catch (RuntimeException ignored) {
                                    // 忽略非法金额格式，保留原文由前端/日志观察
                                }
                            }
                            taskOutcomes.add(row);
                        }
                    }
                    if (totalCharged.compareTo(BigDecimal.ZERO) > 0) {
                        out.put("totalChargedCredits", CreditAmounts.text(totalCharged));
                    }
                    out.put("tasks", taskOutcomes);
                    return okResult(callId, "dispatch_creation_batch", out);
                })
                .onErrorResume(err -> Mono.just(errResult(callId, "dispatch_creation_batch", err.getMessage())));
    }

    private Mono<ToolResultBlock> executeSubtask(
            String callId,
            Map<String, Object> args,
            RunContext context) {
        if (executionRegistry.isCancelRequested(context.sessionId())) {
            return Mono.just(errResult(callId, "run_subtask", "请求已取消"));
        }
        String role = StringUtils.hasText(str(args.get("role"))) ? str(args.get("role")) : "专项子助手";
        String goal = str(args.get("goal"));
        if (!StringUtils.hasText(goal)) {
            return Mono.just(errResult(callId, "run_subtask", "goal 不能为空"));
        }
        List<String> docKeys = strList(args.get("doc_keys"));
        List<String> nodeIds = strList(args.get("node_ids"));
        String outputDocKey = str(args.get("output_doc_key"));

        return docService.listDocs(context.userId(), context.sessionId())
                .flatMap(allDocs -> {
                    StringBuilder promptBuilder = new StringBuilder();
                    promptBuilder.append("【子任务目标】\n").append(goal).append("\n\n");
                    if (StringUtils.hasText(outputDocKey)) {
                        promptBuilder.append("【输出约定】请将整理/核对结果通过 doc_write 写入文档键：").append(outputDocKey).append("\n\n");
                    }
                    if (!docKeys.isEmpty()) {
                        promptBuilder.append("【预加载工作区文档】\n");
                        for (AgentWorkspaceDoc doc : allDocs) {
                            if (docKeys.contains(doc.docKey())) {
                                promptBuilder.append("--- ").append(doc.docKey()).append(" (").append(doc.title()).append(") ---\n")
                                        .append(doc.content()).append("\n\n");
                            }
                        }
                    }
                    if (!nodeIds.isEmpty()) {
                        List<Map<String, Object>> nodes = extractFullNodes(context.rawCanvasSnapshot(), nodeIds);
                        promptBuilder.append("【预加载画布节点内容】\n").append(JSON.toJSONString(nodes)).append("\n\n");
                    }
                    promptBuilder.append("请基于以上材料与工具严谨完成子任务，最终输出精炼、可审计的结论摘要。");

                    String sysPrompt = "你是 Novanova Studio 的「" + role + "」。\n"
                            + "你运行在隔离上下文中，只能根据实际读取到的工作区文档、画布节点和激活技能规范工作，严禁编造数据。\n"
                            + (StringUtils.hasText(context.skillPrompt()) ? "\n【当前激活技能规范】\n" + context.skillPrompt() : "");

                    ReActAgent subAgent = ReActAgent.builder()
                            .name("canvas-subagent")
                            .sysPrompt(sysPrompt)
                            .model(context.model())
                            .toolkit(buildSubagentToolkit(context))
                            .maxIters(15)
                            .build();
                    return subAgent.call(promptBuilder.toString(), RuntimeContext.builder()
                                    .sessionId(context.sessionId() + ":sub:" + UUID.randomUUID())
                                    .userId(String.valueOf(context.userId()))
                                    .build())
                            .timeout(Duration.ofMinutes(4))
                            .map(msg -> okResult(callId, "run_subtask", Map.of(
                                    "role", role,
                                    "summary", msg == null || msg.getTextContent() == null ? "" : msg.getTextContent())))
                            .doFinally(signal -> subAgent.close());
                })
                .onErrorResume(err -> {
                    if (CreditService.isInsufficientCreditsError(err)) {
                        return Mono.error(err);
                    }
                    return Mono.just(errResult(callId, "run_subtask", "子任务执行失败: " + err.getMessage()));
                });
    }

    private Map<String, Object> applyCanvasConstraints(String toolName, Map<String, Object> rawArgs, RunContext context) {
        Map<String, Object> args = new LinkedHashMap<>(rawArgs == null ? Map.of() : rawArgs);
        CreationSettings settings = context.request() == null ? null : context.request().creationSettings();
        boolean isVideo = toolName.contains("video") || "video".equalsIgnoreCase(str(args.get("mode")));
        boolean isImage = !isVideo && (toolName.contains("image") || "image".equalsIgnoreCase(str(args.get("mode"))));
        if (isVideo || isImage) {
            String modelType = isVideo ? "video" : "image";
            String fallbackModel = settings == null ? "" : (isVideo ? settings.videoModel() : settings.imageModel());
            resolveAndApplyModel(args, modelType, fallbackModel, context);
        }
        if (settings != null && isVideo) {
            if (!args.containsKey("size") && StringUtils.hasText(settings.size())) args.put("size", settings.size());
            if (!args.containsKey("seconds") && StringUtils.hasText(settings.seconds())) args.put("seconds", settings.seconds());
            if (!args.containsKey("vquality") && StringUtils.hasText(settings.resolution())) args.put("vquality", settings.resolution());
            if (!args.containsKey("watermark") && settings.watermark() != null) args.put("watermark", settings.watermark());
            if (!args.containsKey("videoGenerationMode")) {
                args.put("videoGenerationMode", VideoGenerationMode.defaultIfBlank(settings.videoGenerationMode()));
            }
        }
        if (settings != null && isImage) {
            if (!args.containsKey("size") && StringUtils.hasText(settings.size())) args.put("size", settings.size());
            if (!args.containsKey("quality") && StringUtils.hasText(settings.quality())) args.put("quality", settings.quality());
            if (!args.containsKey("imageResolution") && StringUtils.hasText(settings.resolution())) {
                args.put("imageResolution", settings.resolution());
            }
            if (settings.generationStyleSnapshots() != null && !settings.generationStyleSnapshots().isEmpty()) {
                args.put("generationStyleSnapshots", settings.generationStyleSnapshots());
            }
        }
        return args;
    }

    private void resolveAndApplyModel(Map<String, Object> args, String modelType, String fallbackModel, RunContext context) {
        String explicitModel = str(args.get("model"));
        List<ConfiguredModelOption> catalog = context.configuredModels();
        boolean catalogLoaded = context.configuredModelCatalogLoaded();
        if (StringUtils.hasText(explicitModel)) {
            if (!catalogLoaded) {
                return;
            }
            List<ConfiguredModelOption> matches = matchConfiguredModels(explicitModel, modelType, catalog);
            if (matches.size() == 1) {
                args.put("model", matches.getFirst().modelId());
                return;
            }
            String typeLabel = "video".equals(modelType) ? "视频" : "图片";
            if (matches.size() > 1) {
                String candidateIds = matches.stream().map(ConfiguredModelOption::modelId).distinct()
                        .collect(java.util.stream.Collectors.joining("、"));
                throw new IllegalArgumentException(typeLabel + "模型「" + explicitModel + "」在当前项目中对应多个渠道配置，请改用完整 modelId：" + candidateIds);
            }
            throw new IllegalArgumentException("所选" + typeLabel + "模型「" + explicitModel + "」未在当前项目中启用或不可选择，可用" + typeLabel + "模型："
                    + availableModelsSummary(catalog, modelType));
        }
        if (StringUtils.hasText(fallbackModel)) {
            if (catalogLoaded) {
                List<ConfiguredModelOption> matches = matchConfiguredModels(fallbackModel, modelType, catalog);
                if (matches.size() == 1) {
                    args.put("model", matches.getFirst().modelId());
                    return;
                }
            }
            args.put("model", fallbackModel);
        }
    }

    /**
     * 在当前项目已配置模型目录中按完整 ID、真实模型名或展示名匹配候选模型。
     *
     * @param query            String 查询词（可为 {@code channelId::modelName}、模型名或展示标签）
     * @param modelType        String 目标能力类型（{@code image} / {@code video}）
     * @param configuredModels List<ConfiguredModelOption> 已配置且启用的可选模型目录
     * @return List<ConfiguredModelOption> 匹配到的模型列表（精确 ID 命中仅返回单项）
     */
    static List<ConfiguredModelOption> matchConfiguredModels(
            String query,
            String modelType,
            List<ConfiguredModelOption> configuredModels) {
        if (!StringUtils.hasText(query) || configuredModels == null || configuredModels.isEmpty()) {
            return List.of();
        }
        String trimmed = query.trim();
        List<ConfiguredModelOption> scoped = configuredModels.stream()
                .filter(option -> modelType == null || modelType.equalsIgnoreCase(option.modelType()))
                .toList();
        for (ConfiguredModelOption option : scoped) {
            if (trimmed.equals(option.modelId())) {
                return List.of(option);
            }
        }
        List<ConfiguredModelOption> idInsensitive = scoped.stream()
                .filter(option -> trimmed.equalsIgnoreCase(option.modelId()))
                .toList();
        if (!idInsensitive.isEmpty()) {
            return idInsensitive;
        }
        String normalizedQuery = stripChannelSuffix(trimmed);
        return scoped.stream()
                .filter(option -> normalizedQuery.equalsIgnoreCase(option.modelName())
                        || trimmed.equalsIgnoreCase(option.label())
                        || normalizedQuery.equalsIgnoreCase(stripChannelSuffix(option.label())))
                .toList();
    }

    static String availableModelsSummary(List<ConfiguredModelOption> catalog, String modelType) {
        if (catalog == null || catalog.isEmpty()) {
            return "无已启用模型，请先在系统配置中启用对应渠道模型";
        }
        String summary = catalog.stream()
                .filter(option -> modelType == null || modelType.equalsIgnoreCase(option.modelType()))
                .map(option -> option.label() + " [" + option.modelId() + "]")
                .collect(java.util.stream.Collectors.joining("、"));
        return StringUtils.hasText(summary) ? summary : "无已启用模型，请先在系统配置中启用对应渠道模型";
    }

    private static String stripChannelSuffix(String text) {
        if (!StringUtils.hasText(text)) return "";
        int idx = text.lastIndexOf('（');
        return idx > 0 ? text.substring(0, idx).trim() : text.trim();
    }

    private static CreationSettings clearVideoModel(CreationSettings settings) {
        if (settings == null) return null;
        return new CreationSettings(
                settings.model(), settings.size(), settings.resolution(), settings.quality(),
                settings.count(), settings.seconds(), settings.watermark(),
                settings.generationStyleIds(), settings.generationStyleSnapshots(),
                settings.generationStyleIdsByType(), settings.videoGenerationMode(),
                "", settings.imageModel(), settings.imageSize(),
                settings.imageResolution(), settings.imageQuality());
    }

    private Map<String, Object> buildFrontendOkPayload(ToolResult result) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("ok", true);
        map.put("message", result.message() == null ? "执行成功" : result.message());
        if (result.data() != null && !result.data().isEmpty()) {
            Map<String, Object> filtered = new LinkedHashMap<>(result.data());
            filtered.remove("canvasSnapshot");
            if (!filtered.isEmpty()) {
                map.put("data", filtered);
            }
        }
        return map;
    }

    private List<Map<String, Object>> extractFullNodes(Map<String, Object> snapshot, List<String> targetIds) {
        if (snapshot == null || !(snapshot.get("nodes") instanceof List<?> rawNodes)) {
            return List.of();
        }
        Set<String> targetSet = targetIds == null || targetIds.isEmpty() ? Set.of() : new LinkedHashSet<>(targetIds);
        List<Map<String, Object>> result = new ArrayList<>();
        for (Object item : rawNodes) {
            Map<String, Object> node = mapOf(item);
            String id = str(node.get("id"));
            if (id.isEmpty()) continue;
            if (!targetSet.isEmpty() && !targetSet.contains(id)) continue;
            Map<String, Object> copy = new LinkedHashMap<>();
            copy.put("id", id);
            if (node.get("kind") != null) copy.put("kind", node.get("kind"));
            if (node.get("title") != null) copy.put("title", node.get("title"));
            if (node.get("frame") != null) copy.put("frame", node.get("frame"));
            if (node.get("content") != null) copy.put("content", compactMediaFieldsInContent(node.get("content")));
            if (node.get("storyboard") != null) copy.put("storyboard", node.get("storyboard"));
            if (node.get("generation") != null) copy.put("generation", compactGenerationWithoutCuttingPrompt(node.get("generation")));
            result.add(copy);
        }
        return result;
    }

    private Object compactMediaFieldsInContent(Object rawContent) {
        Map<String, Object> content = mapOf(rawContent);
        if (content.isEmpty()) return rawContent;
        Map<String, Object> copy = new LinkedHashMap<>(content);
        copy.remove("dataUrl");
        copy.remove("objectStorage");
        return copy;
    }

    private Object compactGenerationWithoutCuttingPrompt(Object rawGen) {
        Map<String, Object> gen = mapOf(rawGen);
        if (gen.isEmpty()) return rawGen;
        Map<String, Object> copy = new LinkedHashMap<>(gen);
        copy.remove("references");
        return copy;
    }

    private List<Map<String, Object>> extractConnections(Map<String, Object> snapshot, List<String> targetIds) {
        if (snapshot == null || !(snapshot.get("connections") instanceof List<?> rawConns)) {
            return List.of();
        }
        Set<String> targetSet = targetIds == null || targetIds.isEmpty() ? Set.of() : new LinkedHashSet<>(targetIds);
        List<Map<String, Object>> result = new ArrayList<>();
        for (Object item : rawConns) {
            Map<String, Object> conn = mapOf(item);
            String src = str(mapOf(conn.get("source")).get("nodeId"));
            String tgt = str(mapOf(conn.get("target")).get("nodeId"));
            if (targetSet.isEmpty() || targetSet.contains(src) || targetSet.contains(tgt)) {
                result.add(conn);
            }
        }
        return result;
    }

    private Map<String, Object> docSummaryMap(AgentWorkspaceDoc doc) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("docKey", doc.docKey());
        m.put("title", doc.title());
        m.put("docType", doc.docType());
        m.put("byteSize", doc.byteSize());
        m.put("lineCount", doc.lineCount());
        m.put("version", doc.version());
        m.put("canvasNodeId", doc.canvasNodeId());
        return m;
    }

    private Map<String, Object> docDetailMap(AgentWorkspaceDoc doc) {
        Map<String, Object> m = docSummaryMap(doc);
        m.put("content", doc.content());
        return m;
    }

    private Map<String, Object> writeOutcomeMap(WriteOutcome outcome) {
        Map<String, Object> m = docSummaryMap(outcome.doc());
        m.put("ok", true);
        m.put("mode", outcome.mode());
        m.put("action", outcome.action());
        m.put("syncedToCanvas", StringUtils.hasText(outcome.doc().canvasNodeId()));
        return m;
    }

    private io.agentscope.core.tool.AgentTool tool(
            String name,
            String description,
            Map<String, Object> parameters,
            BiFunction<String, Map<String, Object>, Mono<ToolResultBlock>> handler) {
        return new io.agentscope.core.tool.AgentTool() {
            @Override public String getName() { return name; }
            @Override public String getDescription() { return description; }
            @Override public Map<String, Object> getParameters() { return parameters; }
            @Override
            public Mono<ToolResultBlock> callAsync(io.agentscope.core.tool.ToolCallParam param) {
                ToolUseBlock block = param.getToolUseBlock();
                String callId = block != null && StringUtils.hasText(block.getId()) ? block.getId() : UUID.randomUUID().toString();
                Map<String, Object> input = param.getInput() == null ? Map.of() : param.getInput();
                return handler.apply(callId, input)
                        .map(result -> result.withIdAndName(callId, name));
            }
        };
    }

    private ToolResultBlock okResult(String callId, String name, Map<String, Object> data) {
        return ToolResultBlock.of(callId, name, TextBlock.builder().text(JSON.toJSONString(data)).build());
    }

    private ToolResultBlock errResult(String callId, String name, String message) {
        return ToolResultBlock.of(callId, name,
                TextBlock.builder().text(JSON.toJSONString(Map.of("ok", false, "error", message == null ? "执行失败" : message))).build(),
                Map.of())
                .withState(ToolResultState.ERROR);
    }

    private Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    private Map<String, Object> schemaMap(JSONObject jsonObject) {
        if (jsonObject == null) return schema(Map.of(), List.of());
        return new LinkedHashMap<>(jsonObject);
    }

    private Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    private Map<String, Object> enumProp(String description, List<String> values) {
        return Map.of("type", "string", "description", description, "enum", values);
    }

    private Map<String, Object> arrayProp(String description, Map<String, Object> itemsSchema) {
        return Map.of("type", "array", "description", description, "items", itemsSchema);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> mapOf(Object raw) {
        return raw instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    private List<String> strList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            if (item != null && StringUtils.hasText(String.valueOf(item))) {
                out.add(String.valueOf(item).trim());
            }
        }
        return out;
    }

    private String str(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    /**
     * 当前项目/空间已启用且渠道完整的生成模型选项，用于提示词注入与工具参数校验。
     *
     * @param modelId      String 完整模型标识（{@code channelId::modelName}）
     * @param modelName    String 底层模型名称
     * @param label        String 展示名称（含渠道后缀，便于用户辨识）
     * @param modelType    String 模型能力类型（{@code image} / {@code video}）
     * @param channelId    String 所属渠道 ID
     * @param channelName  String 所属渠道名称
     * @param isDefault    boolean 是否为该能力默认模型
     * @param capabilities List<String> 支持的生成模式列表
     * @param minSeconds   Integer 视频最短时长（秒，非视频模型为 {@code null}）
     * @param maxSeconds   Integer 视频最长时长（秒，{@code -1} 表示不限，非视频模型为 {@code null}）
     * @param description  String 模型说明
     * @author zhenglin.cn.cq@gmail.com
     * @date 2026-12-06 00:35
     */
    public record ConfiguredModelOption(
            String modelId,
            String modelName,
            String label,
            String modelType,
            String channelId,
            String channelName,
            boolean isDefault,
            List<String> capabilities,
            Integer minSeconds,
            Integer maxSeconds,
            String description) {
    }

    /** 工具运行期上下文（每次会话调用独立构建）。 */
    public interface RunContext {
        Long userId();
        String sessionId();
        String requestId();
        AgentChatRequest request();
        Model model();
        String skillPrompt();
        String approvalMode();
        String latestUserMessage();
        boolean manualApproved();
        boolean allowDeleteWithoutConfirm();
        Map<String, Object> rawCanvasSnapshot();
        default void updateCanvasSnapshot(Map<String, Object> snapshot) {}
        default boolean configuredModelCatalogLoaded() { return false; }
        default List<ConfiguredModelOption> configuredModels() { return List.of(); }
        void onPlanCreated(String planId);
        default void onDocArtifact(String callId, String action, AgentWorkspaceDoc doc) {}
    }
}
