package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentEventEmitter;
import com.novanovastudio.agent.AgentExecutionRegistry;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.agent.CreationEntrySource;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.CanvasScriptDtos.ParsedCanvasScript;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptAssetMeta;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptEpisodeMeta;
import com.novanovastudio.dto.CanvasScriptDtos.ScriptSceneMeta;
import com.novanovastudio.dto.StoryboardDtos;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.message.Msg;
import io.agentscope.core.model.Model;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 画布剧本全能创作与三类资产节点编排服务。
 * <p>
 * 复用漫剧底层的剧本规则解析、按场次并发拆镜、资产设定提示词模板渲染及最终视频提示词合成能力，
 * 将所有结果以分层画布节点与连线的形式直接写入当前画布，不在漫剧模块创建额外项目。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 12:25
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CanvasScriptCreationService {

    /** 剧本结构解析服务。 */
    private final CanvasScriptParserService parserService;

    /** 漫剧分镜与提示词合成引擎。 */
    private final StoryboardAgentService storyboardAgentService;

    /** 文本模型工厂。 */
    private final AgentScopeModelFactory modelFactory;

    /** 画布前端工具桥接。 */
    private final ObjectProvider<AgentTaskOrchestrator> frontendBridgeProvider;

    /** Agent SSE 实时进度事件发射器（可选注入，兼容单元测试）。 */
    private AgentEventEmitter eventEmitter;

    /** Agent 取消信号登记器（可选注入，兼容单元测试）。 */
    private AgentExecutionRegistry executionRegistry;

    /** 应用配置，用于读取分镜/提示词并发度（可选注入，兼容单元测试）。 */
    private NovanovaProperties properties;

    @Autowired(required = false)
    public void setEventEmitter(AgentEventEmitter eventEmitter) {
        this.eventEmitter = eventEmitter;
    }

    @Autowired(required = false)
    public void setExecutionRegistry(AgentExecutionRegistry executionRegistry) {
        this.executionRegistry = executionRegistry;
    }

    @Autowired(required = false)
    public void setProperties(NovanovaProperties properties) {
        this.properties = properties;
    }

    /** 默认画风。 */
    private static final String DEFAULT_VISUAL_STYLE = "电影感写实风格，光影自然，细节清晰，人物形象一致";

    /** 默认画幅比例。 */
    private static final String DEFAULT_ASPECT_RATIO = "9:16";

    /** 默认单镜头时长。 */
    private static final int DEFAULT_SHOT_DURATION = 5;

    /** 布局常量：树形每列最多 4 个节点（超过 4 个自动 4×2 换列），三类资产独立背景板分区。 */
    private static final int MAX_VERTICAL_ITEMS = 4;
    private static final double COL_GAP = 140;
    private static final double ROW_GAP = 72;
    private static final double SCENE_COL_GAP_X = 180;
    private static final double EPISODE_COL_GAP_X = 220;
    private static final double EPISODE_W = 420;
    private static final double EPISODE_H = 300;
    private static final double EPISODE_ROW_GAP = 140;
    private static final double SCENE_W = 460;
    private static final double SCENE_H = 340;
    private static final double SCENE_ROW_GAP = 96;
    private static final double BOARD_W = 540;
    private static final double BOARD_H = 440;
    private static final double ASSET_W = 400;
    private static final double ASSET_H = 225;
    private static final double ASSET_GAP_X = 44;
    private static final double ASSET_GAP_Y = 64;
    private static final int ASSET_ZONE_COLS = 4;
    private static final double BOARD_PAD_X = 44;
    private static final double BOARD_PAD_TOP = 88;
    private static final double BOARD_PAD_BOTTOM = 44;
    private static final double ASSET_ZONE_GAP_X = 96;
    private static final double ASSET_STRIP_GAP_Y = 160;
    private static final List<String> ASSET_ZONE_ORDER = List.of("character", "scene", "prop");
    private static final double VIDEO_W = 500;
    private static final double VIDEO_H = 320;
    private static final double VIDEO_GAP_X = 48;
    private static final double VIDEO_GAP_Y = 64;
    private static final int DEFAULT_COMPOSE_CONCURRENCY = 4;

    /** 识别分集标题中的集号（如「第1集 · 《滚烫的酱粑》」）。 */
    private static final Pattern EPISODE_TITLE_NUM_PATTERN = Pattern.compile("^第\\s*(\\d+)\\s*集(?:[\\s·:：—\\-]|$)(.*)$");

    /** 识别场次标题或正文首部的场次编号（如「场1 · ...」「1-1 · ...」）。 */
    private static final Pattern SCENE_CODE_PATTERN = Pattern.compile("^(?:##\\s*)?(场\\s*\\d+|\\d+\\s*-\\s*\\d+)(?:[\\s·:：—\\-]|$)(.*)$");

    /** 识别资产图片节点标题（如「【角色】陈建国」）。 */
    private static final Pattern ASSET_NODE_TITLE_PATTERN = Pattern.compile("^【(角色|人物|场景|道具)】\\s*(.+)$");

    /** 方案 A 时间轴标题定位正则，用于将【参考资产】确定性插入在分镜时间轴之前（与漫剧格式一致）。 */
    private static final Pattern TIMELINE_SECTION_HEADER_PATTERN = Pattern.compile(
            "\\n[ \\t]*\\n(?=【分镜时间轴)");

    /**
     * 解析画布剧本或文本节点的结构（分集、场次、角色/场景/道具资产），必要时调用模型补全。
     * <p>
     * 当目标节点本身就是画布上已生成的分集或场次文本节点时，优先从画布上下游连线读取已有场次与原剧本设定，
     * 并统计画布已完成进度，避免重复调用大模型拆解或重复创建节点。
     *
     * @param userId 当前用户 ID
     * @param requestId 请求标识
     * @param sourceNode 画布源节点
     * @param canvasSnapshot 当前画布完整快照（可为空）
     * @param selectedTextModel 文本模型 ID，可为空
     * @return 供 Agent 判断是否需要选集及了解已完成进度的结构摘要
     */
    public Mono<Map<String, Object>> parseScriptNodeStructure(
            Long userId,
            String requestId,
            Map<String, Object> sourceNode,
            Map<String, Object> canvasSnapshot,
            String selectedTextModel) {
        String sourceNodeId = str(sourceNode.get("id"));
        ExistingCanvasIndex index = ExistingCanvasIndex.fromSnapshot(canvasSnapshot);
        String nodeRole = index.detectSourceRole(sourceNode);
        return resolveStructuredScript(userId, requestId, sourceNode, index, nodeRole, selectedTextModel)
                .map(parsed -> {
                    Map<String, Object> result = new LinkedHashMap<>();
                    result.put("sourceNodeId", sourceNodeId);
                    result.put("nodeRole", nodeRole);
                    result.put("title", parsed.title());
                    result.put("episodeCount", parsed.episodes().size());
                    int sceneCount = parsed.episodes().stream().mapToInt(ep -> ep.scenes().size()).sum();
                    result.put("sceneCount", sceneCount);
                    boolean needsSelection = !"episode".equals(nodeRole)
                            && !"scene".equals(nodeRole)
                            && parsed.episodes().size() > 1;
                    result.put("needsEpisodeSelection", needsSelection);
                    List<Map<String, Object>> epList = new ArrayList<>();
                    for (ScriptEpisodeMeta ep : parsed.episodes()) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("episodeNumber", ep.episodeNumber());
                        row.put("title", ep.title());
                        row.put("sceneCount", ep.scenes().size());
                        row.put("sceneCodes", ep.scenes().stream().map(ScriptSceneMeta::sceneCode).toList());
                        epList.add(row);
                    }
                    result.put("episodes", epList);
                    Map<String, Integer> assetCounts = new LinkedHashMap<>();
                    assetCounts.put("character", 0);
                    assetCounts.put("scene", 0);
                    assetCounts.put("prop", 0);
                    for (ScriptAssetMeta asset : parsed.assets()) {
                        assetCounts.merge(asset.kind(), 1, Integer::sum);
                    }
                    result.put("assetCounts", assetCounts);
                    result.put("assets", parsed.assets().stream().map(a -> Map.of(
                            "kind", a.kind(), "name", a.name(), "description", truncate(a.description(), 120))).toList());
                    result.put("existingCanvasProgress", computeExistingProgress(parsed, sourceNodeId, nodeRole, index));
                    return result;
                });
    }

    /**
     * 执行「全能创作」全流程：分集文本节点 → 场次文本节点 → 场次分镜规划文本节点 → 去重资产图片节点 + 分镜视频节点及连线。
     * <p>
     * 会自动检测并复用画布上已存在的分集、场次、分镜规划、视频与资产图节点，避免重复创建；
     * 资产图片节点与视频节点均以待生成（idle）状态创建，不自动触发收费生图或生视频。
     */
    public Mono<Map<String, Object>> runOmnipotentCreation(
            Long userId,
            String sessionId,
            String requestId,
            Map<String, Object> sourceNode,
            Map<String, Object> canvasSnapshot,
            List<Integer> targetEpisodeNumbers,
            String aspectRatio,
            String visualStyle,
            Integer shotDurationSeconds,
            String selectedTextModel,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        String sourceNodeId = str(sourceNode.get("id"));
        String effectiveAspectRatio = StringUtils.hasText(aspectRatio) ? aspectRatio.trim() : DEFAULT_ASPECT_RATIO;
        String effectiveStyle = StringUtils.hasText(visualStyle) ? visualStyle.trim() : DEFAULT_VISUAL_STYLE;
        int effectiveShotDuration = shotDurationSeconds != null && shotDurationSeconds >= 2 && shotDurationSeconds <= 15
                ? shotDurationSeconds : DEFAULT_SHOT_DURATION;
        ExistingCanvasIndex index = ExistingCanvasIndex.fromSnapshot(canvasSnapshot);
        String nodeRole = index.detectSourceRole(sourceNode);

        return resolveStructuredScript(userId, requestId, sourceNode, index, nodeRole, selectedTextModel)
                .flatMap(parsed -> {
                    if (areAllTargetScenesCompleted(parsed, targetEpisodeNumbers, sourceNodeId, nodeRole, index)) {
                        return Mono.just(buildAlreadyCompletedResult(
                                parsed, sourceNodeId, nodeRole, index,
                                targetEpisodeNumbers, effectiveAspectRatio, effectiveStyle));
                    }
                    return resolveEffectiveModelId(selectedTextModel)
                            .flatMap(modelId -> executeOmnipotentPhases(
                                    userId, sessionId, sourceNode, sourceNodeId, index, nodeRole, parsed,
                                    targetEpisodeNumbers, effectiveAspectRatio, effectiveStyle,
                                    effectiveShotDuration, modelId, onSnapshotUpdated));
                });
    }

    /**
     * 为剧本或文本节点单独抽取指定类别（角色/场景/道具）资产，在画布创建待生图图片节点并连线。
     * 已存在同类同名资产图片节点时直接复用并补齐缺失连线，不重复创建。
     */
    public Mono<Map<String, Object>> prepareScriptAssetNodes(
            Long userId,
            String sessionId,
            String requestId,
            Map<String, Object> sourceNode,
            Map<String, Object> canvasSnapshot,
            List<String> assetKinds,
            String visualStyle,
            String size,
            String selectedTextModel,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        String sourceNodeId = str(sourceNode.get("id"));
        String effectiveStyle = StringUtils.hasText(visualStyle) ? visualStyle.trim() : DEFAULT_VISUAL_STYLE;
        Set<String> kindFilter = normalizeKindFilter(assetKinds);
        ExistingCanvasIndex index = ExistingCanvasIndex.fromSnapshot(canvasSnapshot);
        String nodeRole = index.detectSourceRole(sourceNode);

        return resolveStructuredScript(userId, requestId, sourceNode, index, nodeRole, selectedTextModel)
                .flatMap(parsed -> {
                    List<ScriptAssetMeta> filtered = parsed.assets().stream()
                            .filter(a -> kindFilter.contains(a.kind()))
                            .toList();
                    if (filtered.isEmpty()) {
                        return Mono.just(Map.<String, Object>of(
                                "createdCount", 0,
                                "reusedCount", 0,
                                "message", "未从当前节点中识别出指定类别的资产设定",
                                "assetImageNodes", List.of()));
                    }
                    Map<String, Map<String, Object>> existingAssets = index.findExistingAssetNodesByKey();
                    Map<String, Map<String, Object>> existingBoards = index.findExistingAssetBoardsByKind();
                    double[] anchor = nodeAnchor(sourceNode);
                    double preferredZoneX = anchor[0] + anchor[2] + COL_GAP;
                    double upperThresholdY = anchor[1] - ASSET_STRIP_GAP_Y / 2.0;
                    double assetStripBottomY = anchor[1] - ASSET_STRIP_GAP_Y;
                    boolean hasUpperBoard = false;
                    for (Map<String, Object> b : existingBoards.values()) {
                        double[] ba = nodeAnchor(b);
                        double bottomY = ba[1] + ba[3];
                        if (bottomY <= upperThresholdY) {
                            assetStripBottomY = hasUpperBoard ? Math.max(assetStripBottomY, bottomY) : bottomY;
                            hasUpperBoard = true;
                        }
                    }
                    double zoneX = preferredZoneX;
                    List<ExistingCanvasIndex.Rect> placedRects = new ArrayList<>();

                    Map<String, List<ScriptAssetMeta>> newGrouped = new LinkedHashMap<>();
                    for (String kind : ASSET_ZONE_ORDER) {
                        newGrouped.put(kind, new ArrayList<>());
                    }
                    List<Map<String, Object>> ops = new ArrayList<>();
                    List<Map<String, Object>> summaryList = new ArrayList<>();
                    int reusedCount = 0;

                    for (ScriptAssetMeta asset : filtered) {
                        String key = asset.kind() + "\u0000" + asset.name().trim();
                        Map<String, Object> existingNode = existingAssets.get(key);
                        if (existingNode != null) {
                            String existingId = str(existingNode.get("id"));
                            if (StringUtils.hasText(sourceNodeId) && !index.hasConnection(sourceNodeId, existingId)) {
                                ops.add(connectOp(sourceNodeId, existingId));
                            }
                            reusedCount++;
                            Map<String, Object> rowMeta = new LinkedHashMap<>();
                            rowMeta.put("nodeId", existingId);
                            rowMeta.put("kind", asset.kind());
                            rowMeta.put("name", asset.name());
                            rowMeta.put("title", str(existingNode.get("title")));
                            rowMeta.put("size", str(mapOf(existingNode.get("generation")).get("size")));
                            rowMeta.put("reused", true);
                            rowMeta.put("hasMedia", !isNodeMediaEmpty(existingNode));
                            summaryList.add(rowMeta);
                            continue;
                        }
                        newGrouped.computeIfAbsent(asset.kind(), k -> new ArrayList<>()).add(asset);
                    }

                    int createdCount = 0;
                    for (String kind : ASSET_ZONE_ORDER) {
                        List<ScriptAssetMeta> groupAssets = newGrouped.getOrDefault(kind, List.of());
                        if (groupAssets.isEmpty()) {
                            continue;
                        }
                        Map<String, Object> existingBoard = existingBoards.get(kind);
                        boolean hasExistingBoard = existingBoard != null;
                        double[] ebAnchor = hasExistingBoard ? nodeAnchor(existingBoard) : null;
                        int cols = hasExistingBoard
                                ? Math.max(1, Math.min(ASSET_ZONE_COLS, Math.max(readStringList(existingBoard.get("memberNodeIds")).size(), groupAssets.size())))
                                : Math.min(ASSET_ZONE_COLS, groupAssets.size());
                        int rows = (int) Math.ceil(groupAssets.size() / (double) cols);
                        double boardW = hasExistingBoard
                                ? Math.max(ebAnchor[2], BOARD_PAD_X * 2 + cols * ASSET_W + (cols - 1) * ASSET_GAP_X)
                                : BOARD_PAD_X * 2 + cols * ASSET_W + (cols - 1) * ASSET_GAP_X;
                        double existingBottomY = hasExistingBoard ? ebAnchor[1] + ebAnchor[3] : assetStripBottomY;
                        double existingTopY = hasExistingBoard ? ebAnchor[1] : assetStripBottomY;
                        double addedBlockH = rows * ASSET_H + (rows - 1) * ASSET_GAP_Y;
                        double boardH = hasExistingBoard
                                ? (existingTopY - (existingTopY - addedBlockH - ASSET_GAP_Y)) + (existingBottomY - existingTopY)
                                : BOARD_PAD_TOP + addedBlockH + BOARD_PAD_BOTTOM;
                        double boardY = hasExistingBoard
                                ? existingTopY - addedBlockH - ASSET_GAP_Y
                                : assetStripBottomY - boardH;
                        double currentZoneX = hasExistingBoard
                                ? ebAnchor[0]
                                : index.findClearStartX(zoneX, boardW, boardY, assetStripBottomY,
                                        ASSET_ZONE_GAP_X, Set.of(), placedRects);
                        String boardId = hasExistingBoard ? str(existingBoard.get("id")) : "bg-" + shortUuid();
                        List<String> memberIds = hasExistingBoard
                                ? new ArrayList<>(readStringList(existingBoard.get("memberNodeIds")))
                                : new ArrayList<>();
                        List<Map<String, Object>> assetOps = new ArrayList<>();
                        List<Map<String, Object>> connectOps = new ArrayList<>();

                        for (int i = 0; i < groupAssets.size(); i++) {
                            ScriptAssetMeta asset = groupAssets.get(i);
                            String nodeId = "image-" + shortUuid();
                            memberIds.add(nodeId);
                            String title = assetNodeTitle(asset.kind(), asset.name());
                            String effectiveSize = StringUtils.hasText(size) ? size.trim() : defaultAssetSize(asset.kind());
                            String prompt = renderAssetPromptSafe(asset.kind(), asset.name(), asset.description(), effectiveStyle);
                            int col = i % cols;
                            int row = i / cols;
                            double ax = currentZoneX + BOARD_PAD_X + col * (ASSET_W + ASSET_GAP_X);
                            double ay = hasExistingBoard
                                    ? existingTopY + BOARD_PAD_TOP - (row + 1) * (ASSET_H + ASSET_GAP_Y)
                                    : boardY + BOARD_PAD_TOP + row * (ASSET_H + ASSET_GAP_Y);
                            Map<String, Object> addOp = new LinkedHashMap<>();
                            addOp.put("type", "add_node");
                            addOp.put("id", nodeId);
                            addOp.put("nodeType", "image");
                            addOp.put("title", title);
                            addOp.put("x", ax);
                            addOp.put("y", ay);
                            addOp.put("width", ASSET_W);
                            addOp.put("height", ASSET_H);
                            addOp.put("preserveLayout", true);
                            Map<String, Object> attrs = new LinkedHashMap<>();
                            attrs.put("prompt", prompt);
                            attrs.put("size", effectiveSize);
                            attrs.put("status", "idle");
                            addOp.put("attributes", attrs);
                            assetOps.add(addOp);

                            if (StringUtils.hasText(sourceNodeId)) {
                                connectOps.add(connectOp(sourceNodeId, nodeId));
                            }
                            Map<String, Object> rowMeta = new LinkedHashMap<>();
                            rowMeta.put("nodeId", nodeId);
                            rowMeta.put("kind", asset.kind());
                            rowMeta.put("name", asset.name());
                            rowMeta.put("title", title);
                            rowMeta.put("size", effectiveSize);
                            rowMeta.put("prompt", prompt);
                            rowMeta.put("reused", false);
                            summaryList.add(rowMeta);
                            createdCount++;
                        }

                        if (hasExistingBoard) {
                            ops.add(updateBackgroundNodeOp(boardId, currentZoneX, boardY, boardW, boardH, memberIds));
                        } else {
                            ops.add(addBackgroundNodeOp(boardId, assetZoneTitle(kind), assetZoneColor(kind),
                                    currentZoneX, boardY, boardW, boardH, memberIds));
                            zoneX = currentZoneX + boardW + ASSET_ZONE_GAP_X;
                        }
                        placedRects.add(new ExistingCanvasIndex.Rect(currentZoneX, boardY, currentZoneX + boardW, existingBottomY));
                        ops.addAll(assetOps);
                        ops.addAll(connectOps);
                    }
                    final int finalCreated = createdCount;
                    final int finalReused = reusedCount;
                    return applyCanvasOps(userId, sessionId, ops, onSnapshotUpdated)
                            .map(ok -> {
                                Map<String, Object> out = new LinkedHashMap<>();
                                out.put("createdCount", finalCreated);
                                out.put("reusedCount", finalReused);
                                out.put("assetImageNodes", summaryList);
                                out.put("visualStyle", effectiveStyle);
                                out.put("canvasApplied", ok);
                                return out;
                            });
                });
    }

    /**
     * 执行「全能创作」：按集增量完成「文本层级 → 并发拆镜 → 并发提示词合成 → 铺设分镜规划/分区资产背景板/树形 4×2 视频节点及连线」。
     * <p>
     * 资产节点按「人物资产 / 场景资产 / 道具资产」分到独立背景板分区并跨集与跨次复用；
     * 下方镜场节点按从左到右树形竖排，同列超过 4 个自动换列形成 4×2 网格，所有过程通过 toolBatch 实时推送进度。
     */
    private Mono<Map<String, Object>> executeOmnipotentPhases(
            Long userId,
            String sessionId,
            Map<String, Object> sourceNode,
            String sourceNodeId,
            ExistingCanvasIndex index,
            String nodeRole,
            ParsedCanvasScript parsed,
            List<Integer> targetEpisodeNumbers,
            String aspectRatio,
            String visualStyle,
            int shotDuration,
            String textModelId,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        List<ScriptEpisodeMeta> targetEpisodes = selectTargetEpisodes(parsed, targetEpisodeNumbers);
        final double[] anchor = nodeAnchor(sourceNode);
        final double epBaseX = "episode".equals(nodeRole) || "scene".equals(nodeRole)
                ? anchor[0]
                : anchor[0] + anchor[2] + COL_GAP;
        final double treeStartY = anchor[1];
        double assetStripBottomY = anchor[1] - ASSET_STRIP_GAP_Y;

        final Map<String, String> scriptAssetDescriptions = new LinkedHashMap<>();
        for (ScriptAssetMeta meta : parsed.assets()) {
            if (StringUtils.hasText(meta.description())) {
                scriptAssetDescriptions.put(meta.kind() + "\u0000" + meta.name().trim(), meta.description().trim());
            }
        }

        final OmnipotentRunState state = new OmnipotentRunState(
                "omnipotent-" + shortUuid(),
                epBaseX,
                treeStartY,
                assetStripBottomY,
                targetEpisodes.size());
        state.preloadExistingAssets(index);
        final int concurrency = resolveComposeConcurrency();

        emitProgress(userId, sessionId, state.progressBatchId, "running",
                "全能创作准备中：共 " + targetEpisodes.size() + " 集",
                state.snapshotSteps("准备执行", "running"));

        return Flux.fromIterable(targetEpisodes)
                .index()
                .concatMap(indexed -> {
                    if (isCanceled(sessionId)) {
                        state.canceled = true;
                        return Mono.empty();
                    }
                    int epIndex = indexed.getT1().intValue() + 1;
                    ScriptEpisodeMeta ep = indexed.getT2();
                    return processSingleEpisode(
                            userId, sessionId, sourceNode, sourceNodeId, index, nodeRole, ep, epIndex, targetEpisodes.size(),
                            aspectRatio, visualStyle, shotDuration, textModelId, concurrency,
                            scriptAssetDescriptions, state, onSnapshotUpdated);
                })
                .then(Mono.fromSupplier(() -> {
                    String status = state.canceled ? "canceled" : "done";
                    String summary = state.canceled
                            ? String.format("已停止全能创作：新增 %d 集/%d 场/%d 资产图/%d 视频，复用 %d 集/%d 场/%d 资产图/%d 视频",
                                    state.createdEpisodes, state.createdScenes,
                                    state.createdAssetNodes, state.createdVideoNodes,
                                    state.reusedEpisodes, state.reusedScenes,
                                    state.reusedAssetNodes, state.reusedVideoNodes)
                            : String.format("全能创作完成：新增 %d 集/%d 场/%d 分镜/%d 资产图/%d 视频，复用 %d 集/%d 场/%d 分镜/%d 资产图/%d 视频",
                                    state.createdEpisodes, state.createdScenes, state.createdStoryboardNodes,
                                    state.createdAssetNodes, state.createdVideoNodes,
                                    state.reusedEpisodes, state.reusedScenes, state.reusedStoryboardNodes,
                                    state.reusedAssetNodes, state.reusedVideoNodes);
                    emitProgress(userId, sessionId, state.progressBatchId, state.canceled ? "error" : "done",
                            summary, state.snapshotSteps(summary, state.canceled ? "error" : "done"));

                    Map<String, Object> result = new LinkedHashMap<>();
                    result.put("title", parsed.title());
                    result.put("nodeRole", nodeRole);
                    result.put("visualStyle", visualStyle);
                    result.put("aspectRatio", aspectRatio);
                    result.put("canceled", state.canceled);
                    result.put("createdEpisodeCount", state.createdEpisodes);
                    result.put("createdSceneCount", state.createdScenes);
                    result.put("createdStoryboardNodeCount", state.createdStoryboardNodes);
                    result.put("createdAssetImageNodeCount", state.createdAssetNodes);
                    result.put("createdVideoNodeCount", state.createdVideoNodes);
                    result.put("reusedEpisodeCount", state.reusedEpisodes);
                    result.put("reusedSceneCount", state.reusedScenes);
                    result.put("reusedStoryboardNodeCount", state.reusedStoryboardNodes);
                    result.put("reusedAssetImageNodeCount", state.reusedAssetNodes);
                    result.put("reusedVideoNodeCount", state.reusedVideoNodes);
                    result.put("assetImageNodes", List.copyOf(state.assetNodeSummary));
                    result.put("videoNodes", List.copyOf(state.videoNodeSummary));
                    result.put("chargedCredits", CreditAmounts.text(CreditAmounts.of(state.totalCredits)));
                    result.put("status", status);
                    result.put("canvasApplied", state.lastCanvasApplied);
                    return result;
                }));
    }

    /** 按集执行：优先复用画布已有的分集、场次、分镜规划与视频节点，仅对缺失场次执行拆镜、合成提示词与画布写入。 */
    private Mono<Void> processSingleEpisode(
            Long userId,
            String sessionId,
            Map<String, Object> sourceNode,
            String sourceNodeId,
            ExistingCanvasIndex index,
            String nodeRole,
            ScriptEpisodeMeta ep,
            int epIndex,
            int totalEpisodes,
            String aspectRatio,
            String visualStyle,
            int shotDuration,
            String textModelId,
            int composeConcurrency,
            Map<String, String> scriptAssetDescriptions,
            OmnipotentRunState state,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        String epLabel = String.format("第 %d/%d 集（%s）", epIndex, totalEpisodes, ep.title());
        List<ScriptSceneMeta> scenes = ep.scenes().isEmpty()
                ? List.of(new ScriptSceneMeta(ep.episodeNumber() + "-1", ep.title(), "", "", "", List.of(), ep.rawContent()))
                : ep.scenes();
        boolean sceneEntryMode = "scene".equals(nodeRole);
        boolean episodeEntryMode = "episode".equals(nodeRole);
        Map<String, Object> existingEpNode = sceneEntryMode
                ? null
                : (episodeEntryMode ? sourceNode : index.findExistingEpisodeNode(sourceNodeId, ep.episodeNumber(), ep.title()));
        boolean reusedEp = existingEpNode != null;
        String epNodeId = sceneEntryMode ? null : (reusedEp ? str(existingEpNode.get("id")) : "text-" + shortUuid());

        double epX = reusedEp ? nodeAnchor(existingEpNode)[0] : state.episodeColX;
        double initialEpStartY = reusedEp ? nodeAnchor(existingEpNode)[1] : state.episodeCursorY;
        List<Map<String, Object>> existingSceneNodes = sceneEntryMode
                ? List.of(sourceNode)
                : (reusedEp ? index.findExistingSceneNodes(epNodeId) : List.of());

        int sceneColCount = Math.max(1, (int) Math.ceil(scenes.size() / (double) MAX_VERTICAL_ITEMS));
        double[] estColWidth = new double[sceneColCount];
        double[] estColStartX = new double[sceneColCount];
        double[] estColCursorY = new double[sceneColCount];
        int[] estShotsList = new int[scenes.size()];
        String[] sceneBodies = new String[scenes.size()];

        // Phase 1：按估算镜头数预排 4 行竖向分列树形骨架（每列最多 4 场，超过 4 场自动 4×2 换列），并先做 2D 避让。
        double[] estColHeight = new double[sceneColCount];
        for (int si = 0; si < scenes.size(); si++) {
            ScriptSceneMeta scene = scenes.get(si);
            String code = StringUtils.hasText(scene.sceneCode()) ? scene.sceneCode() : ep.episodeNumber() + "-" + (si + 1);
            sceneBodies[si] = sceneEntryMode
                    ? extractNodeText(sourceNode)
                    : formatSceneNodeText(code, scene);
            estShotsList[si] = estimateSceneShots(sceneBodies[si], shotDuration);
            int scCol = si / MAX_VERTICAL_ITEMS;
            estColWidth[scCol] = Math.max(estColWidth[scCol], computeSceneBlockWidth(estShotsList[si]));
            estColHeight[scCol] += computeSceneRowHeight(estShotsList[si]) + SCENE_ROW_GAP;
        }
        double nextColX = sceneEntryMode ? epX : epX + EPISODE_W + COL_GAP;
        double estMaxColH = 0;
        for (int c = 0; c < sceneColCount; c++) {
            estColStartX[c] = nextColX;
            estMaxColH = Math.max(estMaxColH, Math.max(0, estColHeight[c] - SCENE_ROW_GAP));
            nextColX += estColWidth[c] + SCENE_COL_GAP_X;
        }
        double epStartY;
        if (!reusedEp && !sceneEntryMode) {
            double estTreeRightX = nextColX - SCENE_COL_GAP_X;
            double estTreeH = Math.max(EPISODE_H, estMaxColH);
            Set<String> phase1Exclude = new LinkedHashSet<>();
            if (StringUtils.hasText(sourceNodeId)) phase1Exclude.add(sourceNodeId);
            epStartY = index.findClearStartY(epX, estTreeRightX, state.episodeCursorY, estTreeH,
                    EPISODE_ROW_GAP, phase1Exclude, state.placedRects);
        } else {
            epStartY = initialEpStartY;
        }
        for (int c = 0; c < sceneColCount; c++) {
            estColCursorY[c] = epStartY;
        }

        List<Map<String, Object>> phase1Ops = new ArrayList<>();
        List<ScenePlanSlot> sceneSlots = new ArrayList<>();
        Set<String> matchedSceneIds = new LinkedHashSet<>();
        double estMaxBottomY = epStartY + EPISODE_H;
        int createdScenesInEp = 0;
        int reusedScenesInEp = 0;

        for (int si = 0; si < scenes.size(); si++) {
            ScriptSceneMeta scene = scenes.get(si);
            String code = StringUtils.hasText(scene.sceneCode()) ? scene.sceneCode() : ep.episodeNumber() + "-" + (si + 1);
            String sceneTitle = code + (StringUtils.hasText(scene.location()) ? " · " + scene.location()
                    : (StringUtils.hasText(scene.title()) ? " · " + scene.title() : ""));
            Map<String, Object> existingSceneNode = sceneEntryMode
                    ? sourceNode
                    : index.matchExistingSceneNode(existingSceneNodes, code, sceneTitle, matchedSceneIds);
            boolean reusedScene = existingSceneNode != null;
            String sceneNodeId = reusedScene ? str(existingSceneNode.get("id")) : "text-" + shortUuid();
            if (reusedScene) {
                matchedSceneIds.add(sceneNodeId);
                reusedScenesInEp++;
            } else {
                createdScenesInEp++;
            }

            Map<String, Object> existingBoard = reusedScene ? index.findExistingStoryboardBoard(sceneNodeId) : null;
            String existingBoardId = existingBoard == null ? null : str(existingBoard.get("id"));
            List<Map<String, Object>> existingVideos = existingBoardId == null
                    ? List.of() : index.findExistingVideosForBoard(existingBoardId);
            boolean alreadyCompleted = existingBoardId != null && !existingVideos.isEmpty();

            int scCol = si / MAX_VERTICAL_ITEMS;
            double estRowH = computeSceneRowHeight(estShotsList[si]);
            double sx = reusedScene ? nodeAnchor(existingSceneNode)[0] : estColStartX[scCol];
            double sy = reusedScene ? nodeAnchor(existingSceneNode)[1] : estColCursorY[scCol] + (estRowH - SCENE_H) / 2.0;
            String effectiveSceneBody = reusedScene && StringUtils.hasText(extractNodeText(existingSceneNode))
                    ? extractNodeText(existingSceneNode)
                    : sceneBodies[si];
            String effectiveSceneTitle = reusedScene && StringUtils.hasText(str(existingSceneNode.get("title")))
                    ? str(existingSceneNode.get("title"))
                    : sceneTitle;

            if (!reusedScene) {
                phase1Ops.add(addTextNodeOp(sceneNodeId, effectiveSceneTitle, effectiveSceneBody, sx, sy, SCENE_W, SCENE_H));
                if (StringUtils.hasText(epNodeId)) {
                    phase1Ops.add(connectOp(epNodeId, sceneNodeId));
                }
            } else if (StringUtils.hasText(epNodeId) && !index.hasConnection(epNodeId, sceneNodeId)) {
                phase1Ops.add(connectOp(epNodeId, sceneNodeId));
            }
            sceneSlots.add(new ScenePlanSlot(
                    ep, scene, code, effectiveSceneTitle, sceneNodeId, sx, sy, effectiveSceneBody,
                    reusedScene, existingBoardId, existingVideos.size(), alreadyCompleted));
            estColCursorY[scCol] += estRowH + SCENE_ROW_GAP;
            estMaxBottomY = Math.max(estMaxBottomY, estColCursorY[scCol] - SCENE_ROW_GAP);
        }

        double epBlockHeight = Math.max(EPISODE_H, estMaxBottomY - epStartY);
        double epY = reusedEp ? nodeAnchor(existingEpNode)[1] : epStartY + (epBlockHeight - EPISODE_H) / 2.0;

        if (!sceneEntryMode) {
            if (!reusedEp) {
                StringBuilder epText = new StringBuilder();
                epText.append("# ").append(ep.title()).append("\n\n");
                if (StringUtils.hasText(ep.summary())) {
                    epText.append("**剧情梗概**：").append(ep.summary().trim()).append("\n\n");
                }
                epText.append("包含场次：").append(scenes.size()).append(" 场");
                phase1Ops.add(0, addTextNodeOp(epNodeId, "第" + ep.episodeNumber() + "集 · " + ep.title(),
                        epText.toString().trim(), epX, epY, EPISODE_W, EPISODE_H));
                if (StringUtils.hasText(sourceNodeId)) {
                    phase1Ops.add(1, connectOp(sourceNodeId, epNodeId));
                }
            } else if (!episodeEntryMode && StringUtils.hasText(sourceNodeId) && !index.hasConnection(sourceNodeId, epNodeId)) {
                phase1Ops.add(0, connectOp(sourceNodeId, epNodeId));
            }
        }

        final int epCreatedScenes = createdScenesInEp;
        final int epReusedScenes = reusedScenesInEp;
        if (!sceneEntryMode) {
            if (reusedEp) state.reusedEpisodes++;
            else state.createdEpisodes++;
        }
        state.createdScenes += epCreatedScenes;
        state.reusedScenes += epReusedScenes;

        List<ScenePlanSlot> pendingSlots = sceneSlots.stream().filter(s -> !s.alreadyCompleted()).toList();
        for (ScenePlanSlot doneSlot : sceneSlots) {
            if (doneSlot.alreadyCompleted()) {
                state.reusedStoryboardNodes++;
                state.reusedVideoNodes += doneSlot.existingVideoCount();
            }
        }

        String stepPrefix = "ep-" + ep.episodeNumber();
        if (pendingSlots.isEmpty()) {
            emitProgress(userId, sessionId, state.progressBatchId, "running",
                    epLabel + " · 画布已存在全部 " + sceneSlots.size() + " 场分镜与视频节点，已直接复用",
                    state.upsertStep(stepPrefix + "-reuse", epLabel + " 已复用（跳过重复创建）", "done"));
            return phase1Ops.isEmpty()
                    ? Mono.empty()
                    : applyCanvasOps(userId, sessionId, phase1Ops, onSnapshotUpdated)
                            .doOnNext(ok -> state.lastCanvasApplied = ok)
                            .then();
        }

        String phase1Msg = phase1Ops.isEmpty()
                ? epLabel + " · 已复用分集与 " + epReusedScenes + " 个场次节点，开始拆镜（待处理 " + pendingSlots.size() + " 场）"
                : epLabel + " · 同步分集与场次文本节点（新增 " + epCreatedScenes + " / 复用 " + epReusedScenes + "）";
        emitProgress(userId, sessionId, state.progressBatchId, "running",
                phase1Msg,
                state.upsertStep(stepPrefix + "-text", epLabel + " 文本层级", phase1Ops.isEmpty() ? "done" : "running"));

        Mono<Boolean> phase1Mono = phase1Ops.isEmpty()
                ? Mono.just(true)
                : applyCanvasOps(userId, sessionId, phase1Ops, onSnapshotUpdated);

        return phase1Mono
                .flatMap(applied -> {
                    state.lastCanvasApplied = applied;
                    if (isCanceled(sessionId)) {
                        state.canceled = true;
                        return Mono.empty();
                    }
                    emitProgress(userId, sessionId, state.progressBatchId, "running",
                            epLabel + " · 并发拆镜中（待处理 " + pendingSlots.size() + " 场）...",
                            state.upsertStep(stepPrefix + "-text", epLabel + " 文本层级", "done",
                                    stepPrefix + "-split", epLabel + " 拆镜（" + pendingSlots.size() + " 场）", "running"));
                    List<StoryboardDtos.GenerateStoryboardRequest> requests = pendingSlots.stream()
                            .map(slot -> {
                                int estShots = estimateSceneShots(slot.sceneBody(), shotDuration);
                                String instruction = "请将该场次拆分为约 " + estShots + " 个镜头，单镜目标时长约 " + shotDuration
                                        + " 秒，保持原稿剧情与对白完整，提取本场出现的全部角色、场景与关键道具。";
                                return new StoryboardDtos.GenerateStoryboardRequest(
                                        slot.sceneBody(), instruction, visualStyle, textModelId);
                            })
                            .toList();
                    return storyboardAgentService.generateStoryboardSegmentsPublic(requests, textModelId);
                })
                .flatMap(segmentsResult -> {
                    if (isCanceled(sessionId)) {
                        state.canceled = true;
                        return Mono.empty();
                    }
                    state.totalCredits = state.totalCredits.add(
                            segmentsResult.chargedCredits() == null ? BigDecimal.ZERO : segmentsResult.chargedCredits());

                    // 合并跨集去重资产（按 kind + name 复用节点，避免多集或多次触发重复创建同名角色/场景/道具图）。
                    List<SceneShotsResult> pendingResults = new ArrayList<>();
                    Map<String, StoryboardDtos.StoryboardAsset> episodeAssetByKey = new LinkedHashMap<>();
                    for (int i = 0; i < pendingSlots.size(); i++) {
                        ScenePlanSlot slot = pendingSlots.get(i);
                        StoryboardDtos.GenerateStoryboardResponse segResp = segmentsResult.segments().get(i);
                        Map<String, String> assetIdToGlobalKey = new LinkedHashMap<>();
                        if (segResp.assets() != null) {
                            for (StoryboardDtos.StoryboardAsset rawAsset : segResp.assets()) {
                                String kind = rawAsset.kind().trim();
                                String name = rawAsset.name().trim();
                                String key = kind + "\u0000" + name;
                                String scriptDesc = scriptAssetDescriptions.getOrDefault(key, "");
                                String bestDesc = pickRicherText(scriptDesc,
                                        rawAsset.description() == null ? "" : rawAsset.description().trim());
                                StoryboardDtos.StoryboardAsset existing = state.globalAssetsByKey.get(key);
                                if (existing == null) {
                                    StoryboardDtos.StoryboardAsset created = new StoryboardDtos.StoryboardAsset(
                                            "asset-" + shortUuid(), kind, name, bestDesc);
                                    state.globalAssetsByKey.put(key, created);
                                    episodeAssetByKey.put(key, created);
                                } else if (bestDesc.length() > existing.description().length()) {
                                    StoryboardDtos.StoryboardAsset updated = new StoryboardDtos.StoryboardAsset(
                                            existing.id(), existing.kind(), existing.name(), bestDesc);
                                    state.globalAssetsByKey.put(key, updated);
                                    episodeAssetByKey.put(key, updated);
                                } else {
                                    episodeAssetByKey.putIfAbsent(key, existing);
                                }
                                assetIdToGlobalKey.put(rawAsset.id(), state.globalAssetsByKey.get(key).id());
                            }
                        }
                        List<StoryboardDtos.StoryboardShot> alignedShots = new ArrayList<>();
                        if (segResp.shots() != null) {
                            for (StoryboardDtos.StoryboardShot shot : segResp.shots()) {
                                List<String> remappedIds = shot.assetIds() == null ? List.of()
                                        : shot.assetIds().stream()
                                                .map(id -> assetIdToGlobalKey.getOrDefault(id, id))
                                                .distinct()
                                                .toList();
                                alignedShots.add(new StoryboardDtos.StoryboardShot(
                                        shot.id(), state.nextShotNumber++,
                                        Math.max(2, Math.min(15, shot.durationSeconds() > 0 ? shot.durationSeconds() : shotDuration)),
                                        shot.visualDescription(), shot.shotSize(), shot.lightingAtmosphere(),
                                        shot.dialogueVoiceover(), shot.soundEffect(), shot.cameraMovement(),
                                        shot.finalPrompt(), remappedIds));
                            }
                        }
                        pendingResults.add(new SceneShotsResult(slot, alignedShots));
                    }

                    Map<String, StoryboardDtos.StoryboardAsset> assetById = new LinkedHashMap<>();
                    for (StoryboardDtos.StoryboardAsset asset : state.globalAssetsByKey.values()) {
                        assetById.put(asset.id(), asset);
                    }

                    int totalShotCount = pendingResults.stream().mapToInt(sr -> sr.shots().size()).sum();
                    AtomicInteger promptDone = new AtomicInteger(0);
                    emitProgress(userId, sessionId, state.progressBatchId, "running",
                            epLabel + " · 逐镜头精合成最终视频提示词（0/" + totalShotCount + " 镜）",
                            state.upsertStep(stepPrefix + "-split", epLabel + " 拆镜（" + pendingSlots.size() + " 场）", "done",
                                    stepPrefix + "-prompt", epLabel + " 合成提示词（0/" + totalShotCount + " 镜）", "running"));

                    return composePromptsForScenes(
                                    userId, pendingResults, assetById,
                                    visualStyle, textModelId, composeConcurrency,
                                    () -> isCanceled(sessionId),
                                    () -> {
                                        int done = promptDone.incrementAndGet();
                                        emitProgress(userId, sessionId, state.progressBatchId, "running",
                                                epLabel + " · 逐镜头精合成最终视频提示词（" + done + "/" + totalShotCount + " 镜）",
                                                state.upsertStep(stepPrefix + "-prompt",
                                                        epLabel + " 合成提示词（" + done + "/" + totalShotCount + " 镜）", "running"));
                                    })
                            .flatMap(promptResult -> {
                                if (isCanceled(sessionId)) {
                                    state.canceled = true;
                                    return Mono.empty();
                                }
                                state.totalCredits = state.totalCredits.add(promptResult.chargedCredits());
                                Map<String, String> finalPrompts = promptResult.promptsByShotId();

                                // 先复用画布已有资产图节点，再把新资产放入对应的「人物/场景/道具」背景板。
                                List<Map<String, Object>> epMediaOps = new ArrayList<>();
                                appendGroupedAssetZoneOps(episodeAssetByKey, visualStyle, index, state, epMediaOps);

                                int actualColCount = Math.max(1, (int) Math.ceil(pendingResults.size() / (double) MAX_VERTICAL_ITEMS));
                                double[] actualColWidth = new double[actualColCount];
                                double[] actualColStartX = new double[actualColCount];
                                double[] actualColCursorY = new double[actualColCount];
                                double[] actualColHeight = new double[actualColCount];
                                for (int i = 0; i < pendingResults.size(); i++) {
                                    int scCol = i / MAX_VERTICAL_ITEMS;
                                    actualColWidth[scCol] = Math.max(actualColWidth[scCol],
                                            computeSceneBlockWidth(pendingResults.get(i).shots().size()));
                                    actualColHeight[scCol] += computeSceneRowHeight(pendingResults.get(i).shots().size()) + SCENE_ROW_GAP;
                                }
                                double colX = sceneEntryMode ? epX : epX + EPISODE_W + COL_GAP;
                                double actualEpRightX = sceneEntryMode ? epX : epX + EPISODE_W;
                                double maxPreColH = 0;
                                for (int c = 0; c < actualColCount; c++) {
                                    actualColStartX[c] = colX;
                                    actualEpRightX = Math.max(actualEpRightX, colX + actualColWidth[c]);
                                    maxPreColH = Math.max(maxPreColH, Math.max(0, actualColHeight[c] - SCENE_ROW_GAP));
                                    colX += actualColWidth[c] + SCENE_COL_GAP_X;
                                }

                                // Phase 2 按真实包围盒再做一次 2D 无重叠复检，避免实际镜头数撑大后压住既有节点。
                                double checkedStartY = epStartY;
                                double preActualEpHeight = Math.max(EPISODE_H, maxPreColH);
                                Set<String> phase2Exclude = new LinkedHashSet<>();
                                if (StringUtils.hasText(epNodeId)) phase2Exclude.add(epNodeId);
                                if (StringUtils.hasText(sourceNodeId)) phase2Exclude.add(sourceNodeId);
                                for (SceneShotsResult sr : pendingResults) {
                                    phase2Exclude.add(sr.slot().sceneNodeId());
                                    if (StringUtils.hasText(sr.slot().existingBoardId())) {
                                        phase2Exclude.add(sr.slot().existingBoardId());
                                    }
                                }
                                if (!reusedEp && !sceneEntryMode) {
                                    checkedStartY = index.findClearStartY(epX, actualEpRightX, epStartY, preActualEpHeight,
                                            EPISODE_ROW_GAP, phase2Exclude, state.placedRects);
                                } else if (sceneEntryMode) {
                                    double boardBaseX = epX + SCENE_W + COL_GAP;
                                    checkedStartY = index.findClearStartY(boardBaseX, actualEpRightX, epStartY, preActualEpHeight,
                                            SCENE_ROW_GAP, phase2Exclude, state.placedRects);
                                }
                                for (int c = 0; c < actualColCount; c++) {
                                    actualColCursorY[c] = checkedStartY;
                                }

                                double actualMaxBottomY = checkedStartY + EPISODE_H;
                                for (int ri = 0; ri < pendingResults.size(); ri++) {
                                    SceneShotsResult sr = pendingResults.get(ri);
                                    int scCol = ri / MAX_VERTICAL_ITEMS;
                                    double blockTopY = actualColCursorY[scCol];
                                    double blockH = computeSceneRowHeight(sr.shots().size());
                                    double sceneX = actualColStartX[scCol];
                                    double sceneY = blockTopY + (blockH - SCENE_H) / 2.0;
                                    double boardX = sceneX + SCENE_W + COL_GAP;
                                    double boardY = blockTopY + (blockH - BOARD_H) / 2.0;
                                    double videoBaseX = boardX + BOARD_W + COL_GAP;
                                    int vRowsUsed = Math.min(MAX_VERTICAL_ITEMS, Math.max(1, sr.shots().size()));
                                    double usedVideosH = vRowsUsed * VIDEO_H + (vRowsUsed - 1) * VIDEO_GAP_Y;
                                    double videoStartY = blockTopY + (blockH - usedVideosH) / 2.0;

                                    String boardText = formatStoryboardPlanText(sr, assetById, finalPrompts);
                                    String boardId;
                                    if (StringUtils.hasText(sr.slot().existingBoardId())) {
                                        boardId = sr.slot().existingBoardId();
                                        epMediaOps.add(updateTextNodeOp(boardId, "分镜规划 · " + sr.slot().sceneCode(),
                                                boardText, boardX, boardY, BOARD_W, BOARD_H));
                                        state.reusedStoryboardNodes++;
                                    } else {
                                        boardId = "text-" + shortUuid();
                                        epMediaOps.add(addTextNodeOp(boardId, "分镜规划 · " + sr.slot().sceneCode(),
                                                boardText, boardX, boardY, BOARD_W, BOARD_H));
                                        state.createdStoryboardNodes++;
                                    }
                                    if (Math.abs(sceneX - sr.slot().sceneX()) > 1.0 || Math.abs(sceneY - sr.slot().sceneY()) > 1.0) {
                                        epMediaOps.add(moveNodeOp(sr.slot().sceneNodeId(), sceneX, sceneY));
                                    }
                                    if (!index.hasConnection(sr.slot().sceneNodeId(), boardId)) {
                                        epMediaOps.add(connectOp(sr.slot().sceneNodeId(), boardId));
                                    }

                                    // 本场视频节点竖向每列最多 4 个，超过 4 个自动换到下一列形成 4×2 网格。
                                    for (int si = 0; si < sr.shots().size(); si++) {
                                        StoryboardDtos.StoryboardShot shot = sr.shots().get(si);
                                        String videoNodeId = "video-" + shortUuid();
                                        String finalPrompt = finalPrompts.getOrDefault(shot.id(), shot.finalPrompt());
                                        if (!StringUtils.hasText(finalPrompt)) {
                                            finalPrompt = shot.visualDescription();
                                        }
                                        List<String> orderedAssetNodeIds = new ArrayList<>();
                                        for (String assetId : shot.assetIds()) {
                                            String nodeId = state.globalAssetNodeIdByAssetId.get(assetId);
                                            if (nodeId != null && !orderedAssetNodeIds.contains(nodeId)) {
                                                orderedAssetNodeIds.add(nodeId);
                                            }
                                        }
                                        double[] offset = computeVerticalWrapOffset(
                                                si, MAX_VERTICAL_ITEMS, VIDEO_W, VIDEO_H, VIDEO_GAP_X, VIDEO_GAP_Y);
                                        double vx = videoBaseX + offset[0];
                                        double vy = videoStartY + offset[1];
                                        String videoTitle = "镜" + shot.shotNumber() + " · " + sr.slot().sceneCode();
                                        Map<String, Object> addVid = new LinkedHashMap<>();
                                        addVid.put("type", "add_node");
                                        addVid.put("id", videoNodeId);
                                        addVid.put("nodeType", "video");
                                        addVid.put("title", videoTitle);
                                        addVid.put("x", vx);
                                        addVid.put("y", vy);
                                        addVid.put("width", VIDEO_W);
                                        addVid.put("height", VIDEO_H);
                                        addVid.put("preserveLayout", true);
                                        Map<String, Object> attrs = new LinkedHashMap<>();
                                        attrs.put("prompt", finalPrompt);
                                        attrs.put("size", aspectRatio);
                                        attrs.put("seconds", String.valueOf(shot.durationSeconds()));
                                        attrs.put("videoGenerationMode", orderedAssetNodeIds.isEmpty() ? "text-to-video" : "reference-to-video");
                                        attrs.put("ignoreUpstreamText", true);
                                        attrs.put("status", "idle");
                                        addVid.put("attributes", attrs);
                                        epMediaOps.add(addVid);

                                        // 先按顺序连资产图节点（确保参考图编号严格对应 @图片1/@图片2），再连分镜规划文本节点。
                                        for (String assetNodeId : orderedAssetNodeIds) {
                                            epMediaOps.add(connectOp(assetNodeId, videoNodeId));
                                        }
                                        epMediaOps.add(connectOp(boardId, videoNodeId));
                                        state.createdVideoNodes++;

                                        state.videoNodeSummary.add(Map.of(
                                                "nodeId", videoNodeId,
                                                "shotNumber", shot.shotNumber(),
                                                "title", videoTitle,
                                                "seconds", shot.durationSeconds(),
                                                "assetCount", orderedAssetNodeIds.size()));
                                    }
                                    actualColCursorY[scCol] += blockH + SCENE_ROW_GAP;
                                    actualMaxBottomY = Math.max(actualMaxBottomY, actualColCursorY[scCol] - SCENE_ROW_GAP);
                                }

                                double actualEpHeight = Math.max(EPISODE_H, actualMaxBottomY - checkedStartY);
                                double actualEpY = checkedStartY + (actualEpHeight - EPISODE_H) / 2.0;
                                if (!sceneEntryMode && !reusedEp && Math.abs(actualEpY - epY) > 1.0) {
                                    epMediaOps.add(moveNodeOp(epNodeId, epX, actualEpY));
                                }
                                state.placedRects.add(new ExistingCanvasIndex.Rect(
                                        epX, checkedStartY, actualEpRightX, checkedStartY + actualEpHeight));
                                if (!reusedEp && !sceneEntryMode) {
                                    state.episodeColMaxRightX = Math.max(state.episodeColMaxRightX, actualEpRightX);
                                    state.episodeCursorY = checkedStartY + actualEpHeight + EPISODE_ROW_GAP;
                                    state.processedNewEpisodes++;
                                    if (state.processedNewEpisodes % MAX_VERTICAL_ITEMS == 0) {
                                        state.episodeColX = state.episodeColMaxRightX + EPISODE_COL_GAP_X;
                                        state.episodeCursorY = state.treeStartY;
                                        state.episodeColMaxRightX = state.episodeColX;
                                    }
                                }

                                emitProgress(userId, sessionId, state.progressBatchId, "running",
                                        epLabel + " · 已向画布写入分镜规划、资产图与视频节点",
                                        state.upsertStep(stepPrefix + "-prompt",
                                                epLabel + " 合成提示词（" + totalShotCount + "/" + totalShotCount + " 镜）", "done"));

                                return applyCanvasOps(userId, sessionId, epMediaOps, onSnapshotUpdated)
                                        .doOnNext(ok -> state.lastCanvasApplied = ok)
                                        .then();
                            });
                });
    }

    /**
     * 按镜头粒度并发调用漫剧提示词合成引擎（与漫剧模块一致：单镜头独立精写，互不稀释）。
     * 每个镜头直接使用自身有序参考图标签（@图片1、@图片2...），合成完成后确定性插入【参考资产】段；
     * 单镜失败仅回退该镜头，不影响同场其他镜头。
     */
    private Mono<ComposedPromptsBundle> composePromptsForScenes(
            Long userId,
            List<SceneShotsResult> sceneResults,
            Map<String, StoryboardDtos.StoryboardAsset> assetById,
            String visualStyle,
            String textModelId,
            int composeConcurrency,
            java.util.function.BooleanSupplier canceledSupplier,
            Runnable onShotCompleted) {
        record ShotTask(SceneShotsResult sceneResult, StoryboardDtos.StoryboardShot shot) {}
        List<ShotTask> tasks = new ArrayList<>();
        for (SceneShotsResult sr : sceneResults) {
            for (StoryboardDtos.StoryboardShot shot : sr.shots()) {
                tasks.add(new ShotTask(sr, shot));
            }
        }
        if (tasks.isEmpty()) {
            return Mono.just(new ComposedPromptsBundle(Map.of(), BigDecimal.ZERO));
        }
        return Flux.fromIterable(tasks)
                .flatMap(task -> {
                    if (canceledSupplier.getAsBoolean()) {
                        return Mono.empty();
                    }
                    SceneShotsResult sr = task.sceneResult();
                    StoryboardDtos.StoryboardShot shot = task.shot();
                    List<StoryboardDtos.StoryboardAsset> shotAssets = new ArrayList<>();
                    Set<String> seenIds = new LinkedHashSet<>();
                    if (shot.assetIds() != null) {
                        for (String aid : shot.assetIds()) {
                            if (seenIds.add(aid) && assetById.containsKey(aid)) {
                                shotAssets.add(assetById.get(aid));
                            }
                        }
                    }
                    List<StoryboardDtos.PromptReferenceImage> refImages = new ArrayList<>(shotAssets.size());
                    for (int ri = 0; ri < Math.min(shotAssets.size(), 24); ri++) {
                        StoryboardDtos.StoryboardAsset a = shotAssets.get(ri);
                        refImages.add(new StoryboardDtos.PromptReferenceImage(
                                "@图片" + (ri + 1), a.kind(), a.name(), assetPurpose(a.kind())));
                    }
                    StoryboardDtos.ComposePromptsRequest composeReq = new StoryboardDtos.ComposePromptsRequest(
                            sr.slot().sceneBody(),
                            buildShotComposeInstruction(shot),
                            visualStyle,
                            textModelId,
                            List.of(shot),
                            shotAssets,
                            refImages);
                    return storyboardAgentService
                            .composePromptsPublic(userId, composeReq, UUID.randomUUID().toString())
                            .map(resp -> {
                                String rawPrompt = resp.prompts() != null && !resp.prompts().isEmpty()
                                        ? resp.prompts().getFirst().finalPrompt()
                                        : "";
                                String enriched = StringUtils.hasText(rawPrompt)
                                        ? attachReferenceAssetsSection(rawPrompt, shotAssets)
                                        : buildFallbackVideoPrompt(shot, assetById, visualStyle);
                                BigDecimal cost = resp.chargedCredits() == null ? BigDecimal.ZERO : resp.chargedCredits();
                                return new ComposedPromptsBundle(Map.of(shot.id(), enriched), cost);
                            })
                            .onErrorResume(err -> {
                                log.warn("单镜头提示词合成失败，仅回退该镜头: scene={}, shot={}, message={}",
                                        sr.slot().sceneCode(), shot.shotNumber(), err.getMessage());
                                return Mono.just(new ComposedPromptsBundle(
                                        Map.of(shot.id(), buildFallbackVideoPrompt(shot, assetById, visualStyle)),
                                        BigDecimal.ZERO));
                            })
                            .doFinally(sig -> {
                                if (onShotCompleted != null) onShotCompleted.run();
                            })
                            .subscribeOn(Schedulers.boundedElastic());
                }, Math.max(1, composeConcurrency))
                .collectList()
                .map(bundles -> {
                    Map<String, String> merged = new LinkedHashMap<>();
                    BigDecimal total = BigDecimal.ZERO;
                    for (ComposedPromptsBundle b : bundles) {
                        merged.putAll(b.promptsByShotId());
                        total = total.add(b.chargedCredits());
                    }
                    return new ComposedPromptsBundle(merged, total);
                });
    }

    /**
     * 构造单个镜头的精细合成指令（对齐漫剧逐镜头精合成规范：明确景别运镜、光影、对白音效及无字幕无水印约束）。
     */
    static String buildShotComposeInstruction(StoryboardDtos.StoryboardShot shot) {
        StringBuilder sb = new StringBuilder();
        if (shot != null && StringUtils.hasText(shot.visualDescription())) {
            sb.append(shot.visualDescription().trim()).append('\n');
        }
        if (shot != null) {
            List<String> meta = new ArrayList<>();
            if (StringUtils.hasText(shot.shotSize())) meta.add("景别：" + shot.shotSize().trim());
            if (StringUtils.hasText(shot.cameraMovement())) meta.add("运镜：" + shot.cameraMovement().trim());
            if (StringUtils.hasText(shot.lightingAtmosphere())) meta.add("光影：" + shot.lightingAtmosphere().trim());
            if (StringUtils.hasText(shot.dialogueVoiceover())) meta.add("对白：" + shot.dialogueVoiceover().trim());
            if (StringUtils.hasText(shot.soundEffect())) meta.add("音效：" + shot.soundEffect().trim());
            if (!meta.isEmpty()) {
                sb.append("镜头要素：").append(String.join("；", meta)).append("。\n");
            }
        }
        sb.append("请按导演脚本流精写本镜头最终视频提示词：在「【视觉风格与约束】」中明确写入「画面纯净无字幕、无文字、无水印」；")
                .append("在「【分镜时间轴】」中按整秒连续时间段细化景别与机位变化、人物神态与肢体动作、环境光影氛围、对白语气及音效细节，")
                .append("并直接行内绑定本镜头提供的参考图标签（如 @图片1、@图片2）。");
        return sb.toString().trim();
    }

    /**
     * 按镜头实际关联资产顺序确定性插入「【参考资产】」映射段（格式与漫剧 ComicDramaPromptReferences 保持一致）。
     * 若正文中已包含「【参考资产】」则不重复插入；否则优先插入在「【分镜时间轴】」之前。
     */
    static String attachReferenceAssetsSection(
            String promptBody, List<StoryboardDtos.StoryboardAsset> shotAssets) {
        String body = promptBody == null ? "" : promptBody.replace("\r\n", "\n").replace('\r', '\n').trim();
        if (shotAssets == null || shotAssets.isEmpty() || body.contains("【参考资产】")) {
            return body;
        }
        StringBuilder refLines = new StringBuilder();
        for (int i = 0; i < shotAssets.size(); i++) {
            StoryboardDtos.StoryboardAsset a = shotAssets.get(i);
            if (i > 0) refLines.append('；');
            String purpose = switch (a.kind()) {
                case "character" -> "外观与服装参考";
                case "scene" -> "背景与环境参考";
                case "prop" -> "外观参考";
                default -> "参考图";
            };
            String label = switch (a.kind()) {
                case "character" -> "角色";
                case "scene" -> "场景";
                case "prop" -> "道具";
                default -> "资产";
            };
            refLines.append("@图片").append(i + 1)
                    .append(" 为").append(label).append("「").append(a.name()).append("」的").append(purpose);
        }
        String refBlock = "【参考资产】\n" + refLines + "。";
        if (body.isEmpty()) {
            return refBlock;
        }
        Matcher matcher = TIMELINE_SECTION_HEADER_PATTERN.matcher(body);
        if (matcher.find()) {
            return matcher.replaceFirst("\n\n" + Matcher.quoteReplacement(refBlock) + "\n\n");
        }
        return refBlock + "\n\n" + body;
    }

    /**
     * 将画布节点内容解析为结构化剧本。
     * <p>
     * 对已生成的「分集节点」直接从下游连线读取真实场次节点并向上继承原剧本资产设定；
     * 对已生成的「场次节点」直接构造单场结构并向上继承原剧本资产设定；
     * 不再对分集摘要或单场节点错误地重复调用大模型猜测结构。
     */
    private Mono<ParsedCanvasScript> resolveStructuredScript(
            Long userId,
            String requestId,
            Map<String, Object> sourceNode,
            ExistingCanvasIndex index,
            String nodeRole,
            String selectedTextModel) {
        String sourceNodeId = str(sourceNode.get("id"));
        if ("episode".equals(nodeRole)) {
            return Mono.just(buildParsedFromEpisodeNode(sourceNode, sourceNodeId, index));
        }
        if ("scene".equals(nodeRole)) {
            return Mono.just(buildParsedFromSceneNode(sourceNode, sourceNodeId, index));
        }
        String title = str(sourceNode.get("title"));
        Map<String, Object> content = mapOf(sourceNode.get("content"));
        String rawMarkdown = StringUtils.hasText(str(content.get("markdown")))
                ? str(content.get("markdown"))
                : str(content.get("text"));
        if (!StringUtils.hasText(rawMarkdown)) {
            return Mono.error(new IllegalArgumentException("目标节点没有可用于创作的剧本或文本内容"));
        }
        String fileName = StringUtils.hasText(str(content.get("fileName")))
                ? str(content.get("fileName")) : (StringUtils.hasText(title) ? title + ".md" : "剧本.md");
        ParsedCanvasScript parsed = parserService.parseMarkdownOrText(rawMarkdown, fileName, "md");
        boolean hasScenes = parsed.episodes().stream().anyMatch(ep -> !ep.scenes().isEmpty());
        if (hasScenes && !parsed.assets().isEmpty()) {
            return Mono.just(parsed);
        }
        return enrichStructureWithModel(userId, requestId, parsed, rawMarkdown, selectedTextModel)
                .onErrorResume(err -> {
                    log.warn("AI 补全剧本结构失败，回退规则结果: message={}", err.getMessage());
                    return Mono.just(parsed.episodes().isEmpty()
                            ? withDefaultEpisode(parsed, rawMarkdown)
                            : parsed);
                });
    }

    /** 从画布已有的分集节点及下游场次节点直接还原分集结构，并从上游剧本节点继承完整资产设定。 */
    private ParsedCanvasScript buildParsedFromEpisodeNode(
            Map<String, Object> epNode,
            String epNodeId,
            ExistingCanvasIndex index) {
        String rawTitle = str(epNode.get("title"));
        int epNum = extractEpisodeNumber(rawTitle);
        if (epNum <= 0) epNum = 1;
        String epTitle = stripEpisodePrefix(rawTitle);
        if (!StringUtils.hasText(epTitle)) epTitle = "第" + epNum + "集";
        String epText = extractNodeText(epNode);

        List<Map<String, Object>> childSceneNodes = index.findExistingSceneNodes(epNodeId);
        List<ScriptSceneMeta> scenes = new ArrayList<>();
        for (int i = 0; i < childSceneNodes.size(); i++) {
            Map<String, Object> scNode = childSceneNodes.get(i);
            String scTitle = str(scNode.get("title"));
            String scBody = extractNodeText(scNode);
            String scCode = extractSceneCode(scTitle, scBody, epNum + "-" + (i + 1));
            String location = stripSceneCodePrefix(scTitle);
            scenes.add(new ScriptSceneMeta(scCode, location, location, "", "", List.of(), scBody));
        }

        List<ScriptAssetMeta> inheritedAssets = List.of();
        String summary = "";
        String scriptTitle = epTitle;
        Map<String, Object> ancestorScript = index.findAncestorScriptNode(epNodeId);
        if (ancestorScript != null) {
            ParsedCanvasScript scriptParsed = parseScriptNodeSilently(ancestorScript);
            if (scriptParsed != null) {
                inheritedAssets = scriptParsed.assets();
                if (StringUtils.hasText(scriptParsed.title())) {
                    scriptTitle = scriptParsed.title();
                }
                int targetEpNum = epNum;
                ScriptEpisodeMeta matchedEp = scriptParsed.episodes().stream()
                        .filter(e -> e.episodeNumber() == targetEpNum)
                        .findFirst()
                        .orElse(null);
                if (matchedEp != null) {
                    if (StringUtils.hasText(matchedEp.summary())) {
                        summary = matchedEp.summary();
                    }
                    if (scenes.isEmpty() && !matchedEp.scenes().isEmpty()) {
                        scenes = matchedEp.scenes();
                    }
                }
            }
        }
        if (scenes.isEmpty()) {
            scenes = List.of(new ScriptSceneMeta(epNum + "-1", epTitle, "", "", "", List.of(), epText));
        }
        ScriptEpisodeMeta epMeta = new ScriptEpisodeMeta(epNum, epTitle, summary, scenes, epText);
        return new ParsedCanvasScript(
                scriptTitle, "", scriptTitle + ".md", "md", epText, List.of(),
                List.of(epMeta), inheritedAssets);
    }

    /** 从画布已有的单个场次文本节点构造单场结构，并从祖先剧本节点继承资产设定。 */
    private ParsedCanvasScript buildParsedFromSceneNode(
            Map<String, Object> scNode,
            String scNodeId,
            ExistingCanvasIndex index) {
        String scTitle = str(scNode.get("title"));
        String scBody = extractNodeText(scNode);
        String scCode = extractSceneCode(scTitle, scBody, "1-1");
        String location = stripSceneCodePrefix(scTitle);
        ScriptSceneMeta scMeta = new ScriptSceneMeta(scCode, location, location, "", "", List.of(), scBody);
        List<ScriptAssetMeta> inheritedAssets = List.of();
        Map<String, Object> ancestorScript = index.findAncestorScriptNode(scNodeId);
        if (ancestorScript != null) {
            ParsedCanvasScript scriptParsed = parseScriptNodeSilently(ancestorScript);
            if (scriptParsed != null) {
                inheritedAssets = scriptParsed.assets();
            }
        }
        ScriptEpisodeMeta epMeta = new ScriptEpisodeMeta(1, scTitle, "", List.of(scMeta), scBody);
        return new ParsedCanvasScript(scTitle, "", scTitle + ".md", "md", scBody, List.of(),
                List.of(epMeta), inheritedAssets);
    }

    private ParsedCanvasScript parseScriptNodeSilently(Map<String, Object> scriptNode) {
        try {
            String raw = extractNodeText(scriptNode);
            if (!StringUtils.hasText(raw)) return null;
            String title = str(scriptNode.get("title"));
            String fileName = StringUtils.hasText(str(mapOf(scriptNode.get("content")).get("fileName")))
                    ? str(mapOf(scriptNode.get("content")).get("fileName"))
                    : (StringUtils.hasText(title) ? title + ".md" : "剧本.md");
            return parserService.parseMarkdownOrText(raw, fileName, "md");
        } catch (RuntimeException ex) {
            log.warn("解析上游剧本节点资产设定失败: message={}", ex.getMessage());
            return null;
        }
    }

    /** 对纯正文或缺失结构/资产的文本单次调用大模型提取分集、场次与角色/场景/道具清单。 */
    private Mono<ParsedCanvasScript> enrichStructureWithModel(
            Long userId,
            String requestId,
            ParsedCanvasScript base,
            String rawText,
            String selectedTextModel) {
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext billingContext = new TokenBillingContext(
                userId, CreationEntrySource.CANVAS, "画布剧本结构识别", requestId, accumulator);
        String truncated = truncate(rawText, 24000);
        String prompt = """
                请将下面的剧本或故事文本解析为严格 JSON（不要输出 Markdown 代码块标记，不要额外解释）：
                {
                  "title": "标题",
                  "episodes": [
                    {
                      "episodeNumber": 1,
                      "title": "第1集标题",
                      "summary": "简短梗概",
                      "scenes": [
                        {
                          "sceneCode": "1-1",
                          "title": "场次标题",
                          "location": "地点",
                          "timeOfDay": "日/夜",
                          "interiorExterior": "内/外",
                          "characters": ["角色A"],
                          "content": "完整场次正文"
                        }
                      ]
                    }
                  ],
                  "assets": [
                    { "kind": "character", "name": "角色A", "description": "年龄性别外貌服装性格" },
                    { "kind": "scene", "name": "地点名", "description": "空间陈设氛围光影" },
                    { "kind": "prop", "name": "关键道具名", "description": "外观材质尺寸特征" }
                  ]
                }
                原稿正文：
                """ + truncated;

        return modelFactory.resolveBillableTextModel(selectedTextModel, billingContext)
                .flatMap(selection -> {
                    Model model = selection.agentModel();
                    ReActAgent agent = ReActAgent.builder()
                            .name("canvas-script-parser")
                            .sysPrompt("你是专业影视剧本结构化解析助手，只输出合法 JSON 对象。")
                            .model(model)
                            .maxIters(1)
                            .build();
                    return agent.call(prompt, RuntimeContext.builder()
                                    .sessionId("canvas-script-parse:" + requestId)
                                    .build())
                            .map(Msg::getTextContent);
                })
                .map(text -> mergeLlmParsedStructure(base, text, rawText));
    }

    private ParsedCanvasScript mergeLlmParsedStructure(ParsedCanvasScript base, String llmText, String rawText) {
        String jsonText = extractJsonObject(llmText);
        JSONObject obj = JSON.parseObject(jsonText);
        if (obj == null) {
            return base.episodes().isEmpty() ? withDefaultEpisode(base, rawText) : base;
        }
        List<ScriptEpisodeMeta> episodes = base.episodes();
        boolean baseHasScenes = episodes.stream().anyMatch(ep -> !ep.scenes().isEmpty());
        if (!baseHasScenes && obj.getJSONArray("episodes") != null && !obj.getJSONArray("episodes").isEmpty()) {
            List<ScriptEpisodeMeta> parsedEps = new ArrayList<>();
            JSONArray epArr = obj.getJSONArray("episodes");
            for (int i = 0; i < epArr.size(); i++) {
                JSONObject ep = epArr.getJSONObject(i);
                int num = ep.getIntValue("episodeNumber", i + 1);
                String epTitle = StringUtils.hasText(ep.getString("title")) ? ep.getString("title").trim() : "第" + num + "集";
                String epSummary = str(ep.get("summary"));
                List<ScriptSceneMeta> scenes = new ArrayList<>();
                JSONArray scArr = ep.getJSONArray("scenes");
                if (scArr != null) {
                    for (int j = 0; j < scArr.size(); j++) {
                        JSONObject sc = scArr.getJSONObject(j);
                        String code = StringUtils.hasText(sc.getString("sceneCode")) ? sc.getString("sceneCode").trim() : num + "-" + (j + 1);
                        List<String> chars = new ArrayList<>();
                        JSONArray chArr = sc.getJSONArray("characters");
                        if (chArr != null) {
                            for (int k = 0; k < chArr.size(); k++) {
                                String ch = chArr.getString(k);
                                if (StringUtils.hasText(ch)) chars.add(ch.trim());
                            }
                        }
                        String scContent = StringUtils.hasText(sc.getString("content")) ? sc.getString("content").trim() : rawText;
                        scenes.add(new ScriptSceneMeta(code, str(sc.get("title")), str(sc.get("location")),
                                str(sc.get("timeOfDay")), str(sc.get("interiorExterior")), chars, scContent));
                    }
                }
                parsedEps.add(new ScriptEpisodeMeta(num, epTitle, epSummary, scenes,
                        scenes.stream().map(ScriptSceneMeta::content).reduce((a, b) -> a + "\n\n" + b).orElse(rawText)));
            }
            episodes = parsedEps;
        }
        Map<String, ScriptAssetMeta> mergedAssets = new LinkedHashMap<>();
        for (ScriptAssetMeta a : base.assets()) {
            mergedAssets.put(a.kind() + "\u0000" + a.name(), a);
        }
        JSONArray assetArr = obj.getJSONArray("assets");
        if (assetArr != null) {
            for (int i = 0; i < assetArr.size(); i++) {
                JSONObject a = assetArr.getJSONObject(i);
                String kind = normalizeAssetKind(str(a.get("kind")));
                String name = str(a.get("name"));
                String desc = str(a.get("description"));
                if (kind == null || name.isEmpty()) continue;
                String key = kind + "\u0000" + name;
                ScriptAssetMeta prev = mergedAssets.get(key);
                if (prev == null || desc.length() > prev.description().length()) {
                    mergedAssets.put(key, new ScriptAssetMeta(kind, name, desc));
                }
            }
        }
        String resolvedTitle = StringUtils.hasText(obj.getString("title")) && "未命名剧本".equals(base.title())
                ? obj.getString("title").trim() : base.title();
        ParsedCanvasScript result = new ParsedCanvasScript(
                resolvedTitle, base.createdDate(), base.fileName(), base.sourceFormat(),
                base.markdown(), base.sections(), episodes, List.copyOf(mergedAssets.values()));
        return result.episodes().isEmpty() ? withDefaultEpisode(result, rawText) : result;
    }

    private Mono<String> resolveEffectiveModelId(String selectedTextModel) {
        if (StringUtils.hasText(selectedTextModel)) {
            return Mono.just(selectedTextModel.trim());
        }
        return modelFactory.defaultTextModelSelection()
                .map(AgentScopeModelFactory.TextModelSelection::modelValue);
    }

    private Mono<Boolean> applyCanvasOps(
            Long userId,
            String sessionId,
            List<Map<String, Object>> ops,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        if (ops.isEmpty()) {
            return Mono.just(true);
        }
        AgentTaskOrchestrator bridge = frontendBridgeProvider.getIfAvailable();
        if (bridge == null) {
            return Mono.error(new IllegalStateException("画布前端工具桥接不可用"));
        }
        String callId = "script-ops-" + shortUuid();
        Map<String, Object> args = new LinkedHashMap<>();
        args.put("ops", ops);
        args.put("internalSync", true);
        args.put("preserveLayout", true);
        return bridge.executeFrontendTool(userId, sessionId, callId, "canvas_apply_ops", args)
                .map(result -> {
                    if (result != null && result.ok() && result.data() != null
                            && result.data().get("canvasSnapshot") instanceof Map<?, ?> snap
                            && onSnapshotUpdated != null) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> updated = (Map<String, Object>) snap;
                        onSnapshotUpdated.accept(updated);
                    }
                    if (result == null || !result.ok()) {
                        log.warn("画布剧本批量操作回执异常: sessionId={}, message={}",
                                sessionId, result == null ? "null" : result.message());
                        return false;
                    }
                    return true;
                });
    }

    private String renderAssetPromptSafe(String kind, String name, String description, String visualStyle) {
        try {
            return storyboardAgentService.renderAssetImagePromptText(kind, name, description, visualStyle, null);
        } catch (RuntimeException ex) {
            log.warn("使用模板渲染资产提示词失败，采用简洁描述: kind={}, name={}, message={}", kind, name, ex.getMessage());
            String base = switch (kind) {
                case "character" -> "角色设定三视图，" + name;
                case "scene" -> "场景概念设定图，" + name;
                default -> "关键道具设定图，" + name;
            };
            return StringUtils.hasText(description)
                    ? base + "，" + description + "，" + visualStyle
                    : base + "，" + visualStyle;
        }
    }

    private String buildFallbackVideoPrompt(
            StoryboardDtos.StoryboardShot shot,
            Map<String, StoryboardDtos.StoryboardAsset> assetById,
            String visualStyle) {
        StringBuilder sb = new StringBuilder();
        List<String> refs = new ArrayList<>();
        if (shot.assetIds() != null) {
            for (String aid : shot.assetIds()) {
                StoryboardDtos.StoryboardAsset asset = assetById.get(aid);
                if (asset != null) {
                    refs.add("@图片" + (refs.size() + 1) + "（" + asset.name() + "）");
                }
            }
        }
        if (!refs.isEmpty()) {
            sb.append("【参考资产】").append(String.join("、", refs)).append("\n");
        }
        sb.append(visualStyle).append("。");
        if (StringUtils.hasText(shot.shotSize())) sb.append(shot.shotSize()).append("，");
        if (StringUtils.hasText(shot.cameraMovement())) sb.append(shot.cameraMovement()).append("。");
        sb.append(shot.visualDescription());
        if (StringUtils.hasText(shot.lightingAtmosphere())) sb.append(" 光影：").append(shot.lightingAtmosphere()).append("。");
        if (StringUtils.hasText(shot.dialogueVoiceover())) sb.append(" 对白：").append(shot.dialogueVoiceover());
        if (StringUtils.hasText(shot.soundEffect())) sb.append(" 音效：").append(shot.soundEffect());
        return sb.toString().trim();
    }

    private static String formatStoryboardPlanText(
            SceneShotsResult sr,
            Map<String, StoryboardDtos.StoryboardAsset> assetById,
            Map<String, String> finalPrompts) {
        StringBuilder sb = new StringBuilder();
        sb.append("# 分镜规划 · ").append(sr.slot().sceneTitle()).append("\n\n");
        sb.append("共 ").append(sr.shots().size()).append(" 个镜头\n\n");
        for (StoryboardDtos.StoryboardShot shot : sr.shots()) {
            sb.append("## 镜").append(shot.shotNumber())
                    .append("（").append(shot.durationSeconds()).append("s · ").append(shot.shotSize())
                    .append(" · ").append(shot.cameraMovement()).append("）\n\n");
            sb.append("- **画面**：").append(shot.visualDescription()).append('\n');
            if (StringUtils.hasText(shot.dialogueVoiceover())) {
                sb.append("- **对白**：").append(shot.dialogueVoiceover()).append('\n');
            }
            if (StringUtils.hasText(shot.lightingAtmosphere())) {
                sb.append("- **光影**：").append(shot.lightingAtmosphere()).append('\n');
            }
            if (shot.assetIds() != null && !shot.assetIds().isEmpty()) {
                List<String> names = shot.assetIds().stream()
                        .map(assetById::get)
                        .filter(a -> a != null)
                        .map(a -> assetKindLabel(a.kind()) + "「" + a.name() + "」")
                        .toList();
                if (!names.isEmpty()) {
                    sb.append("- **关联资产**：").append(String.join("、", names)).append('\n');
                }
            }
            String fp = finalPrompts.getOrDefault(shot.id(), shot.finalPrompt());
            if (StringUtils.hasText(fp)) {
                sb.append("- **最终视频提示词**：").append(fp.replace("\n", " ")).append('\n');
            }
            sb.append('\n');
        }
        return sb.toString().trim();
    }

    private static String formatSceneNodeText(String code, ScriptSceneMeta scene) {
        StringBuilder sb = new StringBuilder();
        sb.append("## ").append(code);
        if (StringUtils.hasText(scene.location())) sb.append(" ").append(scene.location());
        if (StringUtils.hasText(scene.timeOfDay())) sb.append(" ").append(scene.timeOfDay());
        if (StringUtils.hasText(scene.interiorExterior())) sb.append("/").append(scene.interiorExterior());
        sb.append("\n\n");
        if (scene.characters() != null && !scene.characters().isEmpty()) {
            sb.append("**出场人物**：").append(String.join("、", scene.characters())).append("\n\n");
        }
        sb.append(scene.content() == null ? "" : scene.content().trim());
        return sb.toString().trim();
    }

    private static ParsedCanvasScript withDefaultEpisode(ParsedCanvasScript base, String rawText) {
        ScriptSceneMeta singleScene = new ScriptSceneMeta("1-1", base.title(), "", "", "", List.of(), rawText);
        ScriptEpisodeMeta singleEp = new ScriptEpisodeMeta(1, base.title(), "", List.of(singleScene), rawText);
        return new ParsedCanvasScript(base.title(), base.createdDate(), base.fileName(), base.sourceFormat(),
                base.markdown(), base.sections(), List.of(singleEp), base.assets());
    }

    private static int estimateSceneShots(String sceneBody, int shotDuration) {
        int len = sceneBody == null ? 0 : sceneBody.replaceAll("\\s+", "").length();
        int est = (int) Math.ceil(len / Math.max(40.0, shotDuration * 12.0));
        return Math.max(2, Math.min(12, est));
    }

    /**
     * 将本集新识别出的资产按「人物 / 场景 / 道具」分组放入各自的背景板区域。
     * 画布上已存在的同名同类资产直接复用旧节点 ID 并记入 reusedAssetNodes；
     * 已存在的分类背景板向上扩展并追加成员，不移动或覆盖已有卡片。
     */
    private void appendGroupedAssetZoneOps(
            Map<String, StoryboardDtos.StoryboardAsset> episodeAssetByKey,
            String visualStyle,
            ExistingCanvasIndex index,
            OmnipotentRunState state,
            List<Map<String, Object>> ops) {
        Map<String, List<StoryboardDtos.StoryboardAsset>> newByKind = new LinkedHashMap<>();
        for (String kind : ASSET_ZONE_ORDER) {
            newByKind.put(kind, new ArrayList<>());
        }
        for (StoryboardDtos.StoryboardAsset asset : episodeAssetByKey.values()) {
            String key = asset.kind() + "\u0000" + asset.name();
            String existingNodeId = state.globalAssetNodeIdByKey.get(key);
            if (existingNodeId != null) {
                state.globalAssetNodeIdByAssetId.put(asset.id(), existingNodeId);
                if (state.existingAssetNodeIds.contains(existingNodeId) && state.countedReusedAssetIds.add(existingNodeId)) {
                    state.reusedAssetNodes++;
                }
                continue;
            }
            newByKind.computeIfAbsent(asset.kind(), k -> new ArrayList<>()).add(asset);
        }

        boolean singleEpisode = state.totalEpisodes <= 1 && state.assetZones.isEmpty();
        double nextZoneX = state.epBaseX;
        if (!state.assetZones.isEmpty()) {
            for (AssetZoneState z : state.assetZones.values()) {
                nextZoneX = Math.max(nextZoneX, z.zoneX + z.boardWidth + ASSET_ZONE_GAP_X);
            }
        }
        double fixedSlotW = BOARD_PAD_X * 2 + ASSET_ZONE_COLS * ASSET_W + (ASSET_ZONE_COLS - 1) * ASSET_GAP_X;

        for (int ki = 0; ki < ASSET_ZONE_ORDER.size(); ki++) {
            String kind = ASSET_ZONE_ORDER.get(ki);
            List<StoryboardDtos.StoryboardAsset> incoming = newByKind.getOrDefault(kind, List.of());
            if (incoming.isEmpty()) {
                continue;
            }
            AssetZoneState zone = state.assetZones.computeIfAbsent(kind, k -> new AssetZoneState());
            boolean firstCreate = zone.boardId == null;
            int cols = singleEpisode ? Math.min(ASSET_ZONE_COLS, incoming.size()) : (firstCreate ? ASSET_ZONE_COLS : Math.max(1, zone.cols));
            if (firstCreate) {
                zone.boardId = "bg-" + shortUuid();
                zone.zoneX = singleEpisode
                        ? nextZoneX
                        : (state.hasPreloadedZones ? nextZoneX : state.epBaseX + ki * (fixedSlotW + ASSET_ZONE_GAP_X));
                zone.cols = cols;
                zone.bottomY = state.assetStripBottomY;
                zone.boardWidth = BOARD_PAD_X * 2 + cols * ASSET_W + (cols - 1) * ASSET_GAP_X;
                zone.boardTopY = zone.bottomY;
            }

            List<Map<String, Object>> imageOps = new ArrayList<>();
            double boardW;
            double boardY;
            double boardH;
            if (firstCreate) {
                int totalRows = (int) Math.ceil(incoming.size() / (double) zone.cols);
                boardW = zone.boardWidth;
                boardH = BOARD_PAD_TOP + totalRows * ASSET_H + (totalRows - 1) * ASSET_GAP_Y + BOARD_PAD_BOTTOM;
                boardY = zone.bottomY - boardH;
                zone.zoneX = index.findClearStartX(zone.zoneX, boardW, boardY, zone.bottomY,
                        ASSET_ZONE_GAP_X, Set.of(), state.placedRects);
                zone.boardTopY = boardY;
                zone.boardHeight = boardH;

                for (int i = 0; i < incoming.size(); i++) {
                    StoryboardDtos.StoryboardAsset asset = incoming.get(i);
                    int col = i % zone.cols;
                    int row = i / zone.cols;
                    double ax = zone.zoneX + BOARD_PAD_X + col * (ASSET_W + ASSET_GAP_X);
                    double ay = singleEpisode
                            ? boardY + BOARD_PAD_TOP + row * (ASSET_H + ASSET_GAP_Y)
                            : zone.bottomY - BOARD_PAD_BOTTOM - ASSET_H - row * (ASSET_H + ASSET_GAP_Y);
                    imageOps.add(registerAndBuildAssetImageOp(asset, ax, ay, visualStyle, zone, state));
                }
                ops.add(addBackgroundNodeOp(zone.boardId, assetZoneTitle(kind), assetZoneColor(kind),
                        zone.zoneX, boardY, boardW, boardH, zone.memberNodeIds));
                state.placedRects.add(new ExistingCanvasIndex.Rect(zone.zoneX, boardY, zone.zoneX + boardW, zone.bottomY));
                nextZoneX = Math.max(nextZoneX, zone.zoneX + boardW + ASSET_ZONE_GAP_X);
            } else {
                // 已有背景板严格向上扩展新行，确保板内原有卡片无需移动也不会被新卡片覆盖。
                int addRows = (int) Math.ceil(incoming.size() / (double) zone.cols);
                boardW = Math.max(zone.boardWidth, BOARD_PAD_X * 2 + zone.cols * ASSET_W + (zone.cols - 1) * ASSET_GAP_X);
                double baseTopCardY = zone.boardTopY + BOARD_PAD_TOP;
                for (int i = 0; i < incoming.size(); i++) {
                    StoryboardDtos.StoryboardAsset asset = incoming.get(i);
                    int col = i % zone.cols;
                    int row = i / zone.cols;
                    double ax = zone.zoneX + BOARD_PAD_X + col * (ASSET_W + ASSET_GAP_X);
                    double ay = baseTopCardY - (row + 1) * (ASSET_H + ASSET_GAP_Y);
                    imageOps.add(registerAndBuildAssetImageOp(asset, ax, ay, visualStyle, zone, state));
                }
                boardY = baseTopCardY - addRows * (ASSET_H + ASSET_GAP_Y) - BOARD_PAD_TOP;
                boardH = zone.bottomY - boardY;
                zone.boardWidth = boardW;
                zone.boardTopY = boardY;
                zone.boardHeight = boardH;
                ops.add(updateBackgroundNodeOp(zone.boardId, zone.zoneX, boardY, boardW, boardH, zone.memberNodeIds));
            }
            ops.addAll(imageOps);
        }
    }

    private Map<String, Object> registerAndBuildAssetImageOp(
            StoryboardDtos.StoryboardAsset asset,
            double ax,
            double ay,
            String visualStyle,
            AssetZoneState zone,
            OmnipotentRunState state) {
        String key = asset.kind() + "\u0000" + asset.name();
        String assetNodeId = "image-" + shortUuid();
        state.globalAssetNodeIdByKey.put(key, assetNodeId);
        state.globalAssetNodeIdByAssetId.put(asset.id(), assetNodeId);
        zone.memberNodeIds.add(assetNodeId);
        state.createdAssetNodes++;

        String title = assetNodeTitle(asset.kind(), asset.name());
        String assetSize = defaultAssetSize(asset.kind());
        String prompt = renderAssetPromptSafe(asset.kind(), asset.name(), asset.description(), visualStyle);
        Map<String, Object> addImg = new LinkedHashMap<>();
        addImg.put("type", "add_node");
        addImg.put("id", assetNodeId);
        addImg.put("nodeType", "image");
        addImg.put("title", title);
        addImg.put("x", ax);
        addImg.put("y", ay);
        addImg.put("width", ASSET_W);
        addImg.put("height", ASSET_H);
        addImg.put("preserveLayout", true);
        addImg.put("attributes", Map.of(
                "prompt", prompt,
                "size", assetSize,
                "status", "idle"));

        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("nodeId", assetNodeId);
        meta.put("kind", asset.kind());
        meta.put("name", asset.name());
        meta.put("title", title);
        meta.put("size", assetSize);
        meta.put("prompt", prompt);
        meta.put("reused", false);
        state.assetNodeSummary.add(meta);
        return addImg;
    }

    /**
     * 计算「每列最多 maxRows 个、超过自动换到下一列」的网格偏移量（如 maxRows=4 时形成 4×2、4×3 排布）。
     *
     * @return 长度为 2 的数组：[offsetX, offsetY]
     */
    static double[] computeVerticalWrapOffset(
            int index, int maxRows, double itemW, double itemH, double gapX, double gapY) {
        int safeRows = Math.max(1, maxRows);
        int safeIndex = Math.max(0, index);
        int row = safeIndex % safeRows;
        int col = safeIndex / safeRows;
        return new double[]{col * (itemW + gapX), row * (itemH + gapY)};
    }

    /** 计算单场树块高度：视频竖向每列最多 4 个，超过 4 个换列不再拉高。 */
    static double computeSceneRowHeight(int shotCount) {
        int vRows = Math.min(MAX_VERTICAL_ITEMS, Math.max(1, shotCount));
        double videosHeight = vRows * VIDEO_H + (vRows - 1) * VIDEO_GAP_Y;
        return Math.max(Math.max(SCENE_H, BOARD_H), videosHeight);
    }

    /** 计算单场树块总宽度（场次文本 + 分镜规划 + 按 4 行换列后的视频列宽）。 */
    static double computeSceneBlockWidth(int shotCount) {
        int vCols = Math.max(1, (int) Math.ceil(Math.max(1, shotCount) / (double) MAX_VERTICAL_ITEMS));
        double videosWidth = vCols * VIDEO_W + (vCols - 1) * VIDEO_GAP_X;
        return SCENE_W + COL_GAP + BOARD_W + COL_GAP + videosWidth;
    }

    /** 资产分区背景板标题。 */
    static String assetZoneTitle(String kind) {
        return switch (kind) {
            case "character" -> "人物资产";
            case "scene" -> "场景资产";
            default -> "道具资产";
        };
    }

    /** 资产分区背景板语义底色（基于主题 CSS 变量，自动适配浅色与深色画布）。 */
    static String assetZoneColor(String kind) {
        return switch (kind) {
            case "character" -> "color-mix(in srgb, var(--studio-info) 12%, var(--studio-surface-raised))";
            case "scene" -> "color-mix(in srgb, var(--studio-success) 12%, var(--studio-surface-raised))";
            default -> "color-mix(in srgb, var(--studio-warning) 12%, var(--studio-surface-raised))";
        };
    }

    private int resolveComposeConcurrency() {
        if (properties == null || properties.getAi() == null || properties.getAi().getStoryboardAgent() == null) {
            return DEFAULT_COMPOSE_CONCURRENCY;
        }
        return Math.max(1, properties.getAi().getStoryboardAgent().getComposeConcurrency());
    }

    private boolean isCanceled(String sessionId) {
        return executionRegistry != null && StringUtils.hasText(sessionId) && executionRegistry.isCancelRequested(sessionId);
    }

    private void emitProgress(Long userId, String sessionId, String batchId, String status,
                              String summary, List<Map<String, Object>> steps) {
        if (eventEmitter == null || userId == null || !StringUtils.hasText(sessionId)) {
            return;
        }
        eventEmitter.emit(userId, AgentEvent.toolBatch(sessionId, batchId, status, summary, steps));
    }

    private static Map<String, Object> moveNodeOp(String id, double x, double y) {
        Map<String, Object> op = new LinkedHashMap<>();
        op.put("type", "update_node");
        op.put("id", id);
        op.put("patch", Map.of("position", Map.of("x", x, "y", y)));
        return op;
    }

    private static Map<String, Object> addTextNodeOp(String id, String title, String content,
                                                     double x, double y, double width, double height) {
        Map<String, Object> op = new LinkedHashMap<>();
        op.put("type", "add_node");
        op.put("id", id);
        op.put("nodeType", "text");
        op.put("title", title);
        op.put("x", x);
        op.put("y", y);
        op.put("width", width);
        op.put("height", height);
        op.put("preserveLayout", true);
        op.put("attributes", Map.of("content", content, "status", "success"));
        return op;
    }

    private static Map<String, Object> addBackgroundNodeOp(String id, String title, String backgroundColor,
                                                           double x, double y, double width, double height,
                                                           List<String> memberNodeIds) {
        Map<String, Object> op = new LinkedHashMap<>();
        op.put("type", "add_node");
        op.put("id", id);
        op.put("nodeType", "background");
        op.put("title", title);
        op.put("x", x);
        op.put("y", y);
        op.put("width", width);
        op.put("height", height);
        op.put("preserveLayout", true);
        Map<String, Object> attrs = new LinkedHashMap<>();
        attrs.put("backgroundColor", backgroundColor);
        attrs.put("memberNodeIds", new ArrayList<>(memberNodeIds));
        op.put("attributes", attrs);
        return op;
    }

    private static Map<String, Object> updateBackgroundNodeOp(String id, double x, double y, double width, double height,
                                                              List<String> memberNodeIds) {
        Map<String, Object> op = new LinkedHashMap<>();
        op.put("type", "update_node");
        op.put("id", id);
        Map<String, Object> patch = new LinkedHashMap<>();
        patch.put("position", Map.of("x", x, "y", y));
        patch.put("width", width);
        patch.put("height", height);
        op.put("patch", patch);
        op.put("attributes", Map.of("memberNodeIds", new ArrayList<>(memberNodeIds)));
        return op;
    }

    private static Map<String, Object> connectOp(String sourceNodeId, String targetNodeId) {
        return Map.of("type", "connect_nodes", "sourceNodeId", sourceNodeId, "targetNodeId", targetNodeId);
    }

    private static Map<String, Object> updateTextNodeOp(String id, String title, String content,
                                                        double x, double y, double width, double height) {
        Map<String, Object> op = new LinkedHashMap<>();
        op.put("type", "update_node");
        op.put("id", id);
        Map<String, Object> patch = new LinkedHashMap<>();
        patch.put("title", title);
        patch.put("position", Map.of("x", x, "y", y));
        patch.put("width", width);
        patch.put("height", height);
        op.put("patch", patch);
        op.put("attributes", Map.of("content", content, "status", "success"));
        return op;
    }

    private static List<ScriptEpisodeMeta> selectTargetEpisodes(
            ParsedCanvasScript parsed,
            List<Integer> targetEpisodeNumbers) {
        Set<Integer> epFilter = targetEpisodeNumbers == null || targetEpisodeNumbers.isEmpty()
                ? Set.of() : new LinkedHashSet<>(targetEpisodeNumbers);
        List<ScriptEpisodeMeta> episodes = parsed.episodes().stream()
                .filter(ep -> epFilter.isEmpty() || epFilter.contains(ep.episodeNumber()))
                .toList();
        return episodes.isEmpty() ? parsed.episodes() : episodes;
    }

    private static Map<String, Object> computeExistingProgress(
            ParsedCanvasScript parsed,
            String sourceNodeId,
            String nodeRole,
            ExistingCanvasIndex index) {
        int existingEp = 0;
        int existingSc = 0;
        int existingBoard = 0;
        int existingVid = 0;
        int pendingSc = 0;

        for (ScriptEpisodeMeta ep : parsed.episodes()) {
            List<ScriptSceneMeta> scenes = ep.scenes().isEmpty()
                    ? List.of(new ScriptSceneMeta(ep.episodeNumber() + "-1", ep.title(), "", "", "", List.of(), ep.rawContent()))
                    : ep.scenes();
            if ("scene".equals(nodeRole)) {
                existingSc++;
                Map<String, Object> board = index.findExistingStoryboardBoard(sourceNodeId);
                if (board != null) {
                    existingBoard++;
                    int vids = index.findExistingVideosForBoard(str(board.get("id"))).size();
                    existingVid += vids;
                    if (vids == 0) pendingSc++;
                } else {
                    pendingSc++;
                }
                continue;
            }
            Map<String, Object> epNode = "episode".equals(nodeRole)
                    ? index.getNode(sourceNodeId)
                    : index.findExistingEpisodeNode(sourceNodeId, ep.episodeNumber(), ep.title());
            if (epNode == null) {
                pendingSc += scenes.size();
                continue;
            }
            existingEp++;
            List<Map<String, Object>> existingSceneNodes = index.findExistingSceneNodes(str(epNode.get("id")));
            Set<String> used = new LinkedHashSet<>();
            for (int si = 0; si < scenes.size(); si++) {
                ScriptSceneMeta sc = scenes.get(si);
                String code = StringUtils.hasText(sc.sceneCode()) ? sc.sceneCode() : ep.episodeNumber() + "-" + (si + 1);
                String title = code + (StringUtils.hasText(sc.location()) ? " · " + sc.location() : "");
                Map<String, Object> scNode = index.matchExistingSceneNode(existingSceneNodes, code, title, used);
                if (scNode == null) {
                    pendingSc++;
                    continue;
                }
                used.add(str(scNode.get("id")));
                existingSc++;
                Map<String, Object> board = index.findExistingStoryboardBoard(str(scNode.get("id")));
                if (board != null) {
                    existingBoard++;
                    int vids = index.findExistingVideosForBoard(str(board.get("id"))).size();
                    existingVid += vids;
                    if (vids == 0) pendingSc++;
                } else {
                    pendingSc++;
                }
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("existingEpisodeCount", existingEp);
        out.put("existingSceneCount", existingSc);
        out.put("existingStoryboardCount", existingBoard);
        out.put("existingVideoCount", existingVid);
        out.put("existingAssetImageCount", index.findExistingAssetNodesByKey().size());
        out.put("pendingSceneCount", pendingSc);
        return out;
    }

    private static boolean areAllTargetScenesCompleted(
            ParsedCanvasScript parsed,
            List<Integer> targetEpisodeNumbers,
            String sourceNodeId,
            String nodeRole,
            ExistingCanvasIndex index) {
        List<ScriptEpisodeMeta> episodes = selectTargetEpisodes(parsed, targetEpisodeNumbers);
        if (episodes.isEmpty()) return false;
        for (ScriptEpisodeMeta ep : episodes) {
            List<ScriptSceneMeta> scenes = ep.scenes().isEmpty()
                    ? List.of(new ScriptSceneMeta(ep.episodeNumber() + "-1", ep.title(), "", "", "", List.of(), ep.rawContent()))
                    : ep.scenes();
            if ("scene".equals(nodeRole)) {
                Map<String, Object> board = index.findExistingStoryboardBoard(sourceNodeId);
                return board != null && !index.findExistingVideosForBoard(str(board.get("id"))).isEmpty();
            }
            Map<String, Object> epNode = "episode".equals(nodeRole)
                    ? index.getNode(sourceNodeId)
                    : index.findExistingEpisodeNode(sourceNodeId, ep.episodeNumber(), ep.title());
            if (epNode == null) return false;
            List<Map<String, Object>> existingSceneNodes = index.findExistingSceneNodes(str(epNode.get("id")));
            Set<String> used = new LinkedHashSet<>();
            for (int si = 0; si < scenes.size(); si++) {
                ScriptSceneMeta sc = scenes.get(si);
                String code = StringUtils.hasText(sc.sceneCode()) ? sc.sceneCode() : ep.episodeNumber() + "-" + (si + 1);
                String title = code + (StringUtils.hasText(sc.location()) ? " · " + sc.location() : "");
                Map<String, Object> scNode = index.matchExistingSceneNode(existingSceneNodes, code, title, used);
                if (scNode == null) return false;
                used.add(str(scNode.get("id")));
                Map<String, Object> board = index.findExistingStoryboardBoard(str(scNode.get("id")));
                if (board == null || index.findExistingVideosForBoard(str(board.get("id"))).isEmpty()) {
                    return false;
                }
            }
        }
        return true;
    }

    private static Map<String, Object> buildAlreadyCompletedResult(
            ParsedCanvasScript parsed,
            String sourceNodeId,
            String nodeRole,
            ExistingCanvasIndex index,
            List<Integer> targetEpisodeNumbers,
            String aspectRatio,
            String visualStyle) {
        List<ScriptEpisodeMeta> episodes = selectTargetEpisodes(parsed, targetEpisodeNumbers);
        int reusedEp = 0;
        int reusedSc = 0;
        int reusedBoard = 0;
        int reusedVid = 0;
        for (ScriptEpisodeMeta ep : episodes) {
            if ("scene".equals(nodeRole)) {
                reusedSc++;
                Map<String, Object> board = index.findExistingStoryboardBoard(sourceNodeId);
                if (board != null) {
                    reusedBoard++;
                    reusedVid += index.findExistingVideosForBoard(str(board.get("id"))).size();
                }
                continue;
            }
            Map<String, Object> epNode = "episode".equals(nodeRole)
                    ? index.getNode(sourceNodeId)
                    : index.findExistingEpisodeNode(sourceNodeId, ep.episodeNumber(), ep.title());
            if (epNode != null) {
                reusedEp++;
                for (Map<String, Object> scNode : index.findExistingSceneNodes(str(epNode.get("id")))) {
                    reusedSc++;
                    Map<String, Object> board = index.findExistingStoryboardBoard(str(scNode.get("id")));
                    if (board != null) {
                        reusedBoard++;
                        reusedVid += index.findExistingVideosForBoard(str(board.get("id"))).size();
                    }
                }
            }
        }
        Map<String, Map<String, Object>> existingAssets = index.findExistingAssetNodesByKey();
        List<Map<String, Object>> assetList = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> entry : existingAssets.entrySet()) {
            String[] parts = entry.getKey().split("\u0000", 2);
            Map<String, Object> node = entry.getValue();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("nodeId", str(node.get("id")));
            row.put("kind", parts.length > 0 ? parts[0] : "character");
            row.put("name", parts.length > 1 ? parts[1] : str(node.get("title")));
            row.put("title", str(node.get("title")));
            row.put("size", str(mapOf(node.get("generation")).get("size")));
            row.put("reused", true);
            row.put("hasMedia", !isNodeMediaEmpty(node));
            assetList.add(row);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("title", parsed.title());
        result.put("nodeRole", nodeRole);
        result.put("visualStyle", visualStyle);
        result.put("aspectRatio", aspectRatio);
        result.put("canceled", false);
        result.put("alreadyCompleted", true);
        result.put("createdEpisodeCount", 0);
        result.put("createdSceneCount", 0);
        result.put("createdStoryboardNodeCount", 0);
        result.put("createdAssetImageNodeCount", 0);
        result.put("createdVideoNodeCount", 0);
        result.put("reusedEpisodeCount", reusedEp);
        result.put("reusedSceneCount", reusedSc);
        result.put("reusedStoryboardNodeCount", reusedBoard);
        result.put("reusedVideoNodeCount", reusedVid);
        result.put("reusedAssetImageNodeCount", existingAssets.size());
        result.put("assetImageNodes", assetList);
        result.put("videoNodes", List.of());
        result.put("chargedCredits", "0");
        result.put("status", "done");
        result.put("canvasApplied", false);
        result.put("message", String.format("画布已存在全部成果（复用 %d 集 / %d 场 / %d 分镜规划 / %d 视频 / %d 资产图节点），未重复创建",
                reusedEp, reusedSc, reusedBoard, reusedVid, existingAssets.size()));
        return result;
    }

    private static int extractEpisodeNumber(String title) {
        if (!StringUtils.hasText(title)) return -1;
        Matcher m = EPISODE_TITLE_NUM_PATTERN.matcher(title.trim());
        if (!m.find()) return -1;
        try {
            return Integer.parseInt(m.group(1));
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    private static String stripEpisodePrefix(String title) {
        if (!StringUtils.hasText(title)) return "";
        Matcher m = EPISODE_TITLE_NUM_PATTERN.matcher(title.trim());
        return m.find() ? m.group(2).trim() : title.trim();
    }

    private static String normalizeSceneCode(String raw) {
        if (!StringUtils.hasText(raw)) return "";
        Matcher m = SCENE_CODE_PATTERN.matcher(raw.trim());
        if (!m.find()) return "";
        return m.group(1).replaceAll("\\s+", "");
    }

    private static String extractSceneCode(String title, String body, String fallback) {
        String code = normalizeSceneCode(title);
        if (StringUtils.hasText(code)) return code;
        if (StringUtils.hasText(body)) {
            for (String line : body.split("\\r?\\n")) {
                String trimmed = line.trim();
                if (trimmed.isEmpty()) continue;
                code = normalizeSceneCode(trimmed);
                if (StringUtils.hasText(code)) return code;
                break;
            }
        }
        return fallback;
    }

    private static String stripSceneCodePrefix(String title) {
        if (!StringUtils.hasText(title)) return "";
        Matcher m = SCENE_CODE_PATTERN.matcher(title.trim());
        return m.find() ? m.group(2).trim() : title.trim();
    }

    private static String extractNodeText(Map<String, Object> node) {
        if (node == null) return "";
        Map<String, Object> content = mapOf(node.get("content"));
        String md = str(content.get("markdown"));
        return StringUtils.hasText(md) ? md : str(content.get("text"));
    }

    private static boolean isNodeMediaEmpty(Map<String, Object> node) {
        if (node == null) return true;
        Map<String, Object> content = mapOf(node.get("content"));
        return !StringUtils.hasText(str(content.get("source")))
                && !StringUtils.hasText(str(content.get("dataUrl")));
    }

    private static List<String> readStringList(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String s = str(item);
            if (StringUtils.hasText(s)) out.add(s);
        }
        return out;
    }

    private static double[] nodeAnchor(Map<String, Object> node) {
        Map<String, Object> frame = mapOf(node.get("frame"));
        Map<String, Object> pos = mapOf(frame.get("position"));
        double x = toDouble(pos.get("x"), 0);
        double y = toDouble(pos.get("y"), 0);
        double w = toDouble(frame.get("width"), 600);
        double h = toDouble(frame.get("height"), 400);
        return new double[]{x, y, w, h};
    }

    private static Set<String> normalizeKindFilter(List<String> kinds) {
        if (kinds == null || kinds.isEmpty()) {
            return Set.of("character", "scene", "prop");
        }
        Set<String> out = new LinkedHashSet<>();
        for (String k : kinds) {
            String n = normalizeAssetKind(k);
            if (n != null) out.add(n);
        }
        return out.isEmpty() ? Set.of("character", "scene", "prop") : out;
    }

    private static String normalizeAssetKind(String raw) {
        if (!StringUtils.hasText(raw)) return null;
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "character", "char", "role", "人物", "角色" -> "character";
            case "scene", "location", "bg", "场景", "地点" -> "scene";
            case "prop", "item", "object", "道具", "物品" -> "prop";
            default -> null;
        };
    }

    private static String assetKindLabel(String kind) {
        return switch (kind) {
            case "character" -> "角色";
            case "scene" -> "场景";
            default -> "道具";
        };
    }

    private static String assetNodeTitle(String kind, String name) {
        return "【" + assetKindLabel(kind) + "】" + name;
    }

    static String defaultAssetSize(String kind) {
        return "16:9";
    }

    private static String assetPurpose(String kind) {
        return switch (kind) {
            case "character" -> "人物外观与服装一致性参考";
            case "scene" -> "场景空间与光影氛围参考";
            default -> "关键道具造型与材质参考";
        };
    }

    private static String pickRicherText(String a, String b) {
        if (!StringUtils.hasText(a)) return b == null ? "" : b;
        if (!StringUtils.hasText(b)) return a;
        return a.length() >= b.length() ? a : b;
    }

    private static String extractJsonObject(String raw) {
        if (raw == null) return "{}";
        String trimmed = raw.trim();
        int start = trimmed.indexOf('{');
        int end = trimmed.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return trimmed.substring(start, end + 1);
        }
        return trimmed;
    }

    /**
     * 将场次级 @图片N 序号按两阶段占位替换重排为单个镜头实际连线顺序的 @图片1、@图片2...，
     * 避免同场只引用部分资产时出现编号错位。
     */
    static String remapShotImageTags(
            String prompt,
            StoryboardDtos.StoryboardShot shot,
            Map<String, Integer> sceneAssetIndexById) {
        if (!StringUtils.hasText(prompt) || shot == null || shot.assetIds() == null || shot.assetIds().isEmpty()) {
            return prompt == null ? "" : prompt;
        }
        List<String> orderedAssetIds = new ArrayList<>();
        for (String aid : shot.assetIds()) {
            if (StringUtils.hasText(aid) && !orderedAssetIds.contains(aid)) {
                orderedAssetIds.add(aid);
            }
        }
        Map<Integer, Integer> remap = new LinkedHashMap<>();
        boolean needsRemap = false;
        for (int i = 0; i < orderedAssetIds.size(); i++) {
            Integer oldIdx = sceneAssetIndexById.get(orderedAssetIds.get(i));
            int newIdx = i + 1;
            if (oldIdx != null) {
                remap.put(oldIdx, newIdx);
                if (oldIdx != newIdx) {
                    needsRemap = true;
                }
            }
        }
        if (!needsRemap) {
            return prompt;
        }
        String result = prompt;
        for (Map.Entry<Integer, Integer> entry : remap.entrySet()) {
            result = result.replaceAll("@图片" + entry.getKey() + "(?!\\d)", "__IMG_TAG_PLACEHOLDER_" + entry.getValue() + "__");
        }
        for (Integer newIdx : remap.values()) {
            result = result.replace("__IMG_TAG_PLACEHOLDER_" + newIdx + "__", "@图片" + newIdx);
        }
        return result;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max);
    }

    private static String shortUuid() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    private static String str(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private static double toDouble(Object value, double fallback) {
        if (value instanceof Number n) return n.doubleValue();
        try {
            return value == null ? fallback : Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mapOf(Object value) {
        return value instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
    }

    /** 场次布局与分镜执行槽位。 */
    private record ScenePlanSlot(ScriptEpisodeMeta episode, ScriptSceneMeta scene,
                                 String sceneCode, String sceneTitle, String sceneNodeId,
                                 double sceneX, double sceneY, String sceneBody,
                                 boolean reusedScene, String existingBoardId,
                                 int existingVideoCount, boolean alreadyCompleted) {
    }

    /** 单场次对齐后的分镜结果。 */
    private record SceneShotsResult(ScenePlanSlot slot, List<StoryboardDtos.StoryboardShot> shots) {
    }

    /** 提示词合成汇总。 */
    private record ComposedPromptsBundle(Map<String, String> promptsByShotId, BigDecimal chargedCredits) {
    }

    /** 当前画布节点与连线图索引，用于识别已生成的分集、场次、分镜规划、视频与资产节点并实现幂等复用与碰撞避让。 */
    static final class ExistingCanvasIndex {
        /** 画布矩形包围盒。 */
        record Rect(double minX, double minY, double maxX, double maxY) {
            boolean intersects(Rect other, double gap) {
                return this.minX < other.maxX + gap
                        && this.maxX + gap > other.minX
                        && this.minY < other.maxY + gap
                        && this.maxY + gap > other.minY;
            }
        }

        private final Map<String, Map<String, Object>> nodesById = new LinkedHashMap<>();
        private final Map<String, List<String>> outgoingIds = new LinkedHashMap<>();
        private final Map<String, List<String>> incomingIds = new LinkedHashMap<>();

        static ExistingCanvasIndex fromSnapshot(Map<String, Object> snapshot) {
            ExistingCanvasIndex index = new ExistingCanvasIndex();
            if (snapshot == null) return index;
            if (snapshot.get("nodes") instanceof List<?> rawNodes) {
                for (Object item : rawNodes) {
                    Map<String, Object> node = mapOf(item);
                    String id = str(node.get("id"));
                    if (StringUtils.hasText(id)) {
                        index.nodesById.put(id, node);
                    }
                }
            }
            if (snapshot.get("connections") instanceof List<?> rawConns) {
                for (Object item : rawConns) {
                    Map<String, Object> conn = mapOf(item);
                    String src = str(mapOf(conn.get("source")).get("nodeId"));
                    String tgt = str(mapOf(conn.get("target")).get("nodeId"));
                    if (StringUtils.hasText(src) && StringUtils.hasText(tgt)) {
                        List<String> outs = index.outgoingIds.computeIfAbsent(src, k -> new ArrayList<>());
                        if (!outs.contains(tgt)) outs.add(tgt);
                        List<String> ins = index.incomingIds.computeIfAbsent(tgt, k -> new ArrayList<>());
                        if (!ins.contains(src)) ins.add(src);
                    }
                }
            }
            return index;
        }

        Map<String, Object> getNode(String id) {
            return id == null ? null : nodesById.get(id);
        }

        boolean hasConnection(String sourceId, String targetId) {
            return outgoingIds.getOrDefault(sourceId, List.of()).contains(targetId);
        }

        List<Map<String, Object>> outgoingNodes(String nodeId, String kind) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (String tid : outgoingIds.getOrDefault(nodeId, List.of())) {
                Map<String, Object> n = nodesById.get(tid);
                if (n != null && (kind == null || kind.equals(str(n.get("kind"))))) {
                    out.add(n);
                }
            }
            return out;
        }

        List<Map<String, Object>> incomingNodes(String nodeId, String kind) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (String sid : incomingIds.getOrDefault(nodeId, List.of())) {
                Map<String, Object> n = nodesById.get(sid);
                if (n != null && (kind == null || kind.equals(str(n.get("kind"))))) {
                    out.add(n);
                }
            }
            return out;
        }

        /** 识别目标节点在剧本工作流中的角色：script / episode / scene / text。 */
        String detectSourceRole(Map<String, Object> sourceNode) {
            if (sourceNode == null) return "text";
            String kind = str(sourceNode.get("kind"));
            if ("script".equals(kind)) return "script";
            if (!"text".equals(kind)) return "text";
            String id = str(sourceNode.get("id"));
            String title = str(sourceNode.get("title"));
            boolean epTitleMatch = extractEpisodeNumber(title) > 0;
            boolean hasUpstreamScript = !incomingNodes(id, "script").isEmpty();
            List<Map<String, Object>> childScenes = findExistingSceneNodes(id);
            boolean hasSceneChild = childScenes.stream().anyMatch(ch ->
                    StringUtils.hasText(normalizeSceneCode(str(ch.get("title"))))
                            || StringUtils.hasText(extractSceneCode("", extractNodeText(ch), "")));
            if ((hasSceneChild && (epTitleMatch || !childScenes.isEmpty())) || (hasUpstreamScript && epTitleMatch)) {
                return "episode";
            }
            boolean hasUpstreamEpisode = incomingNodes(id, "text").stream()
                    .anyMatch(in -> extractEpisodeNumber(str(in.get("title"))) > 0);
            if (hasUpstreamEpisode
                    || StringUtils.hasText(normalizeSceneCode(title))
                    || StringUtils.hasText(extractSceneCode("", extractNodeText(sourceNode), ""))) {
                return "scene";
            }
            return "text";
        }

        /** 沿上游连线最多向上 2 跳查找原始剧本节点（scene -> episode -> script 或 episode -> script）。 */
        Map<String, Object> findAncestorScriptNode(String nodeId) {
            Set<String> visited = new LinkedHashSet<>();
            List<String> frontier = new ArrayList<>();
            frontier.add(nodeId);
            for (int depth = 0; depth < 2; depth++) {
                List<String> next = new ArrayList<>();
                for (String cur : frontier) {
                    if (!visited.add(cur)) continue;
                    for (String sid : incomingIds.getOrDefault(cur, List.of())) {
                        Map<String, Object> node = nodesById.get(sid);
                        if (node == null) continue;
                        if ("script".equals(str(node.get("kind")))) return node;
                        next.add(sid);
                    }
                }
                frontier = next;
            }
            return null;
        }

        Map<String, Object> findExistingEpisodeNode(String parentNodeId, int episodeNumber, String episodeTitle) {
            String targetNormTitle = episodeTitle == null ? "" : episodeTitle.replaceAll("\\s+", "");
            for (Map<String, Object> child : outgoingNodes(parentNodeId, "text")) {
                String t = str(child.get("title"));
                if (t.startsWith("分镜规划")) continue;
                int num = extractEpisodeNumber(t);
                if (num > 0 && num == episodeNumber) return child;
                String stripped = stripEpisodePrefix(t).replaceAll("\\s+", "");
                if (!targetNormTitle.isEmpty() && stripped.equals(targetNormTitle)) return child;
            }
            return null;
        }

        List<Map<String, Object>> findExistingSceneNodes(String episodeNodeId) {
            List<Map<String, Object>> result = new ArrayList<>();
            for (Map<String, Object> child : outgoingNodes(episodeNodeId, "text")) {
                if (!str(child.get("title")).startsWith("分镜规划")) {
                    result.add(child);
                }
            }
            return result;
        }

        Map<String, Object> matchExistingSceneNode(
                List<Map<String, Object>> existingScenes,
                String sceneCode,
                String sceneTitle,
                Set<String> usedIds) {
            String targetCode = normalizeSceneCode(sceneCode);
            if (StringUtils.hasText(targetCode)) {
                for (Map<String, Object> sc : existingScenes) {
                    String id = str(sc.get("id"));
                    if (usedIds.contains(id)) continue;
                    if (targetCode.equals(normalizeSceneCode(str(sc.get("title"))))) {
                        return sc;
                    }
                }
            }
            String normTargetTitle = sceneTitle == null ? "" : sceneTitle.replaceAll("\\s+", "");
            if (!normTargetTitle.isEmpty()) {
                for (Map<String, Object> sc : existingScenes) {
                    String id = str(sc.get("id"));
                    if (usedIds.contains(id)) continue;
                    if (normTargetTitle.equals(str(sc.get("title")).replaceAll("\\s+", ""))) {
                        return sc;
                    }
                }
            }
            return null;
        }

        Map<String, Object> findExistingStoryboardBoard(String sceneNodeId) {
            for (Map<String, Object> child : outgoingNodes(sceneNodeId, "text")) {
                if (str(child.get("title")).startsWith("分镜规划")) {
                    return child;
                }
            }
            return null;
        }

        List<Map<String, Object>> findExistingVideosForBoard(String boardNodeId) {
            return outgoingNodes(boardNodeId, "video");
        }

        Map<String, Map<String, Object>> findExistingAssetNodesByKey() {
            Map<String, Map<String, Object>> map = new LinkedHashMap<>();
            for (Map<String, Object> node : nodesById.values()) {
                if (!"image".equals(str(node.get("kind")))) continue;
                Matcher m = ASSET_NODE_TITLE_PATTERN.matcher(str(node.get("title")));
                if (!m.matches()) continue;
                String kind = normalizeAssetKind(m.group(1));
                String name = m.group(2).trim();
                if (kind != null && !name.isEmpty()) {
                    map.putIfAbsent(kind + "\u0000" + name, node);
                }
            }
            return map;
        }

        Map<String, Map<String, Object>> findExistingAssetBoardsByKind() {
            Map<String, Map<String, Object>> map = new LinkedHashMap<>();
            for (Map<String, Object> node : nodesById.values()) {
                if (!"background".equals(str(node.get("kind")))) continue;
                String title = str(node.get("title"));
                for (String kind : ASSET_ZONE_ORDER) {
                    if (assetZoneTitle(kind).equals(title)) {
                        map.putIfAbsent(kind, node);
                    }
                }
            }
            return map;
        }

        /** 返回画布中除排除列表外所有节点的包围盒（含背景板、图片、文本、视频、剧本）。 */
        List<Rect> occupiedRects(Set<String> excludeNodeIds) {
            List<Rect> rects = new ArrayList<>();
            for (Map.Entry<String, Map<String, Object>> entry : nodesById.entrySet()) {
                if (excludeNodeIds != null && excludeNodeIds.contains(entry.getKey())) continue;
                double[] a = nodeAnchor(entry.getValue());
                rects.add(new Rect(a[0], a[1], a[0] + a[2], a[1] + a[3]));
            }
            return rects;
        }

        /** 在指定 X 区间 [minX, maxX] 内从 preferredY 向下查找完全无重叠的空闲起始 Y。 */
        double findClearStartY(
                double minX, double maxX, double preferredY, double height, double gap,
                Set<String> excludeNodeIds, List<Rect> extraOccupied) {
            List<Rect> occupied = occupiedRects(excludeNodeIds);
            if (extraOccupied != null && !extraOccupied.isEmpty()) {
                occupied.addAll(extraOccupied);
            }
            double candidateY = preferredY;
            for (int iter = 0; iter < 500; iter++) {
                Rect candidate = new Rect(minX, candidateY, maxX, candidateY + height);
                double nextY = candidateY;
                boolean collided = false;
                for (Rect r : occupied) {
                    if (candidate.intersects(r, gap)) {
                        collided = true;
                        nextY = Math.max(nextY, r.maxY() + gap);
                    }
                }
                if (!collided) return candidateY;
                candidateY = Math.max(candidateY + 1, nextY);
            }
            return candidateY;
        }

        /** 在指定 Y 区间 [minY, maxY] 内从 preferredX 向右查找完全无重叠的空闲起始 X。 */
        double findClearStartX(
                double preferredX, double width, double minY, double maxY, double gap,
                Set<String> excludeNodeIds, List<Rect> extraOccupied) {
            List<Rect> occupied = occupiedRects(excludeNodeIds);
            if (extraOccupied != null && !extraOccupied.isEmpty()) {
                occupied.addAll(extraOccupied);
            }
            double candidateX = preferredX;
            for (int iter = 0; iter < 500; iter++) {
                Rect candidate = new Rect(candidateX, minY, candidateX + width, maxY);
                double nextX = candidateX;
                boolean collided = false;
                for (Rect r : occupied) {
                    if (candidate.intersects(r, gap)) {
                        collided = true;
                        nextX = Math.max(nextX, r.maxX() + gap);
                    }
                }
                if (!collided) return candidateX;
                candidateX = Math.max(candidateX + 1, nextX);
            }
            return candidateX;
        }
    }

    /** 单个资产分类（人物/场景/道具）背景板分区状态。 */
    private static final class AssetZoneState {
        String boardId;
        double zoneX;
        double boardTopY;
        double bottomY;
        double boardWidth;
        double boardHeight;
        int cols = ASSET_ZONE_COLS;
        final List<String> memberNodeIds = new ArrayList<>();
    }

    /** 跨集共享的全能创作运行态与进度记录。 */
    private static final class OmnipotentRunState {
        final String progressBatchId;
        final double epBaseX;
        final double treeStartY;
        double assetStripBottomY;
        final int totalEpisodes;
        double episodeColX;
        double episodeColMaxRightX;
        double episodeCursorY;
        int nextShotNumber = 1;
        int processedNewEpisodes = 0;
        int createdEpisodes = 0;
        int createdScenes = 0;
        int createdStoryboardNodes = 0;
        int createdAssetNodes = 0;
        int createdVideoNodes = 0;
        int reusedEpisodes = 0;
        int reusedScenes = 0;
        int reusedStoryboardNodes = 0;
        int reusedAssetNodes = 0;
        int reusedVideoNodes = 0;
        boolean hasPreloadedZones = false;
        boolean canceled = false;
        boolean lastCanvasApplied = true;
        BigDecimal totalCredits = BigDecimal.ZERO;
        final Map<String, AssetZoneState> assetZones = new LinkedHashMap<>();
        final Map<String, StoryboardDtos.StoryboardAsset> globalAssetsByKey = new LinkedHashMap<>();
        final Map<String, String> globalAssetNodeIdByKey = new LinkedHashMap<>();
        final Map<String, String> globalAssetNodeIdByAssetId = new LinkedHashMap<>();
        final Set<String> existingAssetNodeIds = new LinkedHashSet<>();
        final Set<String> countedReusedAssetIds = new LinkedHashSet<>();
        final List<Map<String, Object>> assetNodeSummary = new ArrayList<>();
        final List<Map<String, Object>> videoNodeSummary = new ArrayList<>();
        final List<ExistingCanvasIndex.Rect> placedRects = new ArrayList<>();
        final Map<String, Map<String, Object>> stepsById = new LinkedHashMap<>();

        OmnipotentRunState(String progressBatchId, double epBaseX, double treeStartY,
                           double assetStripBottomY, int totalEpisodes) {
            this.progressBatchId = progressBatchId;
            this.epBaseX = epBaseX;
            this.treeStartY = treeStartY;
            this.assetStripBottomY = assetStripBottomY;
            this.episodeColX = epBaseX;
            this.episodeColMaxRightX = epBaseX;
            this.episodeCursorY = treeStartY;
            this.totalEpisodes = totalEpisodes;
        }

        void preloadExistingAssets(ExistingCanvasIndex index) {
            Map<String, Map<String, Object>> existingAssets = index.findExistingAssetNodesByKey();
            for (Map.Entry<String, Map<String, Object>> entry : existingAssets.entrySet()) {
                String id = str(entry.getValue().get("id"));
                if (StringUtils.hasText(id)) {
                    globalAssetNodeIdByKey.put(entry.getKey(), id);
                    existingAssetNodeIds.add(id);
                }
            }
            Map<String, Map<String, Object>> existingBoards = index.findExistingAssetBoardsByKind();
            double upperThresholdY = treeStartY - ASSET_STRIP_GAP_Y / 2.0;
            double upperMaxBottom = assetStripBottomY;
            boolean hasUpperZone = false;
            for (Map.Entry<String, Map<String, Object>> entry : existingBoards.entrySet()) {
                Map<String, Object> board = entry.getValue();
                double[] ba = nodeAnchor(board);
                AssetZoneState zone = new AssetZoneState();
                zone.boardId = str(board.get("id"));
                zone.zoneX = ba[0];
                zone.boardTopY = ba[1];
                zone.boardWidth = ba[2];
                zone.boardHeight = ba[3];
                zone.bottomY = ba[1] + ba[3];
                zone.cols = ASSET_ZONE_COLS;
                zone.memberNodeIds.addAll(readStringList(board.get("memberNodeIds")));
                assetZones.put(entry.getKey(), zone);
                // 仅对齐确实位于树形上方资产带的背景板，防止旧版放在下方的背景板把新资产带拖进视频区。
                if (zone.bottomY <= upperThresholdY) {
                    upperMaxBottom = hasUpperZone ? Math.max(upperMaxBottom, zone.bottomY) : zone.bottomY;
                    hasUpperZone = true;
                }
                hasPreloadedZones = true;
            }
            if (hasUpperZone) {
                assetStripBottomY = upperMaxBottom;
            }
        }

        synchronized List<Map<String, Object>> upsertStep(String callId, String name, String status) {
            Map<String, Object> step = new LinkedHashMap<>();
            step.put("callId", callId);
            step.put("name", name);
            step.put("status", status);
            stepsById.put(callId, step);
            return new ArrayList<>(stepsById.values());
        }

        synchronized List<Map<String, Object>> upsertStep(
                String doneCallId, String doneName, String doneStatus,
                String nextCallId, String nextName, String nextStatus) {
            upsertStep(doneCallId, doneName, doneStatus);
            return upsertStep(nextCallId, nextName, nextStatus);
        }

        synchronized List<Map<String, Object>> snapshotSteps(String fallbackName, String fallbackStatus) {
            if (stepsById.isEmpty()) {
                return upsertStep("init", fallbackName, fallbackStatus);
            }
            return new ArrayList<>(stepsById.values());
        }
    }
}
