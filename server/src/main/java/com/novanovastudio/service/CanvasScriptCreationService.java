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

    /** 布局常量（资产区 3 列网格、视频按场次每行 4 个网格排布）。 */
    private static final double COL_GAP = 140;
    private static final double ROW_GAP = 72;
    private static final double EPISODE_W = 420;
    private static final double EPISODE_H = 300;
    private static final double SCENE_W = 460;
    private static final double SCENE_H = 340;
    private static final double BOARD_W = 540;
    private static final double BOARD_H = 440;
    private static final double ASSET_W = 360;
    private static final double ASSET_H = 360;
    private static final double ASSET_GAP_X = 48;
    private static final double ASSET_GAP_Y = 56;
    private static final int ASSET_COLS = 3;
    private static final double VIDEO_W = 520;
    private static final double VIDEO_H = 340;
    private static final double VIDEO_GAP_X = 48;
    private static final int VIDEO_COLS = 4;
    private static final int DEFAULT_COMPOSE_CONCURRENCY = 4;

    /**
     * 解析画布剧本或文本节点的结构（分集、场次、角色/场景/道具资产），必要时调用模型补全。
     *
     * @param userId 当前用户 ID
     * @param requestId 请求标识
     * @param sourceNode 画布源节点
     * @param selectedTextModel 文本模型 ID，可为空
     * @return 供 Agent 判断是否需要让用户选集的结构摘要
     */
    public Mono<Map<String, Object>> parseScriptNodeStructure(
            Long userId,
            String requestId,
            Map<String, Object> sourceNode,
            String selectedTextModel) {
        return resolveStructuredScript(userId, requestId, sourceNode, selectedTextModel)
                .map(parsed -> {
                    Map<String, Object> result = new LinkedHashMap<>();
                    result.put("sourceNodeId", str(sourceNode.get("id")));
                    result.put("title", parsed.title());
                    result.put("episodeCount", parsed.episodes().size());
                    int sceneCount = parsed.episodes().stream().mapToInt(ep -> ep.scenes().size()).sum();
                    result.put("sceneCount", sceneCount);
                    result.put("needsEpisodeSelection", parsed.episodes().size() > 1);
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
                    return result;
                });
    }

    /**
     * 执行「全能创作」全流程：分集文本节点 → 场次文本节点 → 场次分镜规划文本节点 → 去重资产图片节点 + 分镜视频节点及连线。
     * <p>
     * 资产图片节点与视频节点均以待生成（idle）状态创建，不自动触发收费生图或生视频。
     */
    public Mono<Map<String, Object>> runOmnipotentCreation(
            Long userId,
            String sessionId,
            String requestId,
            Map<String, Object> sourceNode,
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

        return resolveStructuredScript(userId, requestId, sourceNode, selectedTextModel)
                .flatMap(parsed -> resolveEffectiveModelId(selectedTextModel)
                        .flatMap(modelId -> executeOmnipotentPhases(
                                userId, sessionId, sourceNode, sourceNodeId, parsed,
                                targetEpisodeNumbers, effectiveAspectRatio, effectiveStyle,
                                effectiveShotDuration, modelId, onSnapshotUpdated)));
    }

    /**
     * 为剧本或文本节点单独抽取指定类别（角色/场景/道具）资产，在画布创建待生图图片节点并连线。
     */
    public Mono<Map<String, Object>> prepareScriptAssetNodes(
            Long userId,
            String sessionId,
            String requestId,
            Map<String, Object> sourceNode,
            List<String> assetKinds,
            String visualStyle,
            String size,
            String selectedTextModel,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        String sourceNodeId = str(sourceNode.get("id"));
        String effectiveStyle = StringUtils.hasText(visualStyle) ? visualStyle.trim() : DEFAULT_VISUAL_STYLE;
        Set<String> kindFilter = normalizeKindFilter(assetKinds);

        return resolveStructuredScript(userId, requestId, sourceNode, selectedTextModel)
                .flatMap(parsed -> {
                    List<ScriptAssetMeta> filtered = parsed.assets().stream()
                            .filter(a -> kindFilter.contains(a.kind()))
                            .toList();
                    if (filtered.isEmpty()) {
                        return Mono.just(Map.<String, Object>of(
                                "createdCount", 0,
                                "message", "未从当前节点中识别出指定类别的资产设定",
                                "assetImageNodes", List.of()));
                    }
                    double[] anchor = nodeAnchor(sourceNode);
                    double startX = anchor[0] + anchor[2] + COL_GAP;
                    double startY = anchor[1];
                    int cols = Math.min(3, Math.max(1, (int) Math.ceil(Math.sqrt(filtered.size()))));

                    List<Map<String, Object>> ops = new ArrayList<>();
                    List<Map<String, Object>> createdList = new ArrayList<>();
                    for (int i = 0; i < filtered.size(); i++) {
                        ScriptAssetMeta asset = filtered.get(i);
                        String nodeId = "image-" + shortUuid();
                        String title = assetNodeTitle(asset.kind(), asset.name());
                        String effectiveSize = StringUtils.hasText(size) ? size.trim() : defaultAssetSize(asset.kind());
                        String prompt = renderAssetPromptSafe(asset.kind(), asset.name(), asset.description(), effectiveStyle);
                        int col = i % cols;
                        int row = i / cols;
                        Map<String, Object> addOp = new LinkedHashMap<>();
                        addOp.put("type", "add_node");
                        addOp.put("id", nodeId);
                        addOp.put("nodeType", "image");
                        addOp.put("title", title);
                        addOp.put("x", startX + col * (ASSET_W + 64));
                        addOp.put("y", startY + row * (ASSET_H + ROW_GAP));
                        addOp.put("width", ASSET_W);
                        addOp.put("height", ASSET_H);
                        Map<String, Object> attrs = new LinkedHashMap<>();
                        attrs.put("prompt", prompt);
                        attrs.put("size", effectiveSize);
                        attrs.put("status", "idle");
                        addOp.put("attributes", attrs);
                        ops.add(addOp);

                        if (StringUtils.hasText(sourceNodeId)) {
                            ops.add(Map.of(
                                    "type", "connect_nodes",
                                    "sourceNodeId", sourceNodeId,
                                    "targetNodeId", nodeId));
                        }
                        Map<String, Object> rowMeta = new LinkedHashMap<>();
                        rowMeta.put("nodeId", nodeId);
                        rowMeta.put("kind", asset.kind());
                        rowMeta.put("name", asset.name());
                        rowMeta.put("title", title);
                        rowMeta.put("size", effectiveSize);
                        rowMeta.put("prompt", prompt);
                        createdList.add(rowMeta);
                    }
                    return applyCanvasOps(userId, sessionId, ops, onSnapshotUpdated)
                            .map(ok -> {
                                Map<String, Object> out = new LinkedHashMap<>();
                                out.put("createdCount", createdList.size());
                                out.put("assetImageNodes", createdList);
                                out.put("visualStyle", effectiveStyle);
                                out.put("canvasApplied", ok);
                                return out;
                            });
                });
    }

    /**
     * 执行「全能创作」：按集增量完成「文本层级 → 并发拆镜 → 并发提示词合成 → 铺设分镜规划/去重资产图/分镜视频节点及连线」。
     * <p>
     * 资产图节点采用 3 列网格并跨集复用，视频节点按场次每行最多 4 个横向排布，所有过程通过 toolBatch 实时推送进度。
     */
    private Mono<Map<String, Object>> executeOmnipotentPhases(
            Long userId,
            String sessionId,
            Map<String, Object> sourceNode,
            String sourceNodeId,
            ParsedCanvasScript parsed,
            List<Integer> targetEpisodeNumbers,
            String aspectRatio,
            String visualStyle,
            int shotDuration,
            String textModelId,
            Consumer<Map<String, Object>> onSnapshotUpdated) {
        Set<Integer> epFilter = targetEpisodeNumbers == null || targetEpisodeNumbers.isEmpty()
                ? Set.of() : new LinkedHashSet<>(targetEpisodeNumbers);
        List<ScriptEpisodeMeta> episodes = parsed.episodes().stream()
                .filter(ep -> epFilter.isEmpty() || epFilter.contains(ep.episodeNumber()))
                .toList();
        if (episodes.isEmpty()) {
            episodes = parsed.episodes();
        }
        final List<ScriptEpisodeMeta> targetEpisodes = episodes;
        final double[] anchor = nodeAnchor(sourceNode);
        final double epX = anchor[0] + anchor[2] + COL_GAP;
        final double sceneX = epX + EPISODE_W + COL_GAP;
        final double boardX = sceneX + SCENE_W + COL_GAP;
        final double assetBaseX = boardX + BOARD_W + COL_GAP;
        final double assetAreaWidth = ASSET_COLS * ASSET_W + (ASSET_COLS - 1) * ASSET_GAP_X;
        final double videoBaseX = assetBaseX + assetAreaWidth + COL_GAP;

        final Map<String, String> scriptAssetDescriptions = new LinkedHashMap<>();
        for (ScriptAssetMeta meta : parsed.assets()) {
            if (StringUtils.hasText(meta.description())) {
                scriptAssetDescriptions.put(meta.kind() + "\u0000" + meta.name().trim(), meta.description().trim());
            }
        }

        final OmnipotentRunState state = new OmnipotentRunState(
                "omnipotent-" + shortUuid(),
                anchor[1],
                anchor[1],
                targetEpisodes.size());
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
                            userId, sessionId, sourceNodeId, ep, epIndex, targetEpisodes.size(),
                            epX, sceneX, boardX, assetBaseX, videoBaseX,
                            aspectRatio, visualStyle, shotDuration, textModelId, concurrency,
                            scriptAssetDescriptions, state, onSnapshotUpdated);
                })
                .then(Mono.fromSupplier(() -> {
                    String status = state.canceled ? "canceled" : "done";
                    String summary = state.canceled
                            ? String.format("已停止全能创作：已完成 %d/%d 集（%d 场 / %d 资产图 / %d 视频节点）",
                                    state.completedEpisodes, state.totalEpisodes, state.totalScenes,
                                    state.assetNodeSummary.size(), state.videoNodeSummary.size())
                            : String.format("全能创作完成：%d 集 / %d 场 / %d 资产图 / %d 视频节点",
                                    state.completedEpisodes, state.totalScenes,
                                    state.assetNodeSummary.size(), state.videoNodeSummary.size());
                    emitProgress(userId, sessionId, state.progressBatchId, state.canceled ? "error" : "done",
                            summary, state.snapshotSteps(summary, state.canceled ? "error" : "done"));

                    Map<String, Object> result = new LinkedHashMap<>();
                    result.put("title", parsed.title());
                    result.put("visualStyle", visualStyle);
                    result.put("aspectRatio", aspectRatio);
                    result.put("canceled", state.canceled);
                    result.put("createdEpisodeCount", state.completedEpisodes);
                    result.put("createdSceneCount", state.totalScenes);
                    result.put("createdStoryboardNodeCount", state.totalStoryboardNodes);
                    result.put("createdAssetImageNodeCount", state.assetNodeSummary.size());
                    result.put("createdVideoNodeCount", state.videoNodeSummary.size());
                    result.put("assetImageNodes", List.copyOf(state.assetNodeSummary));
                    result.put("videoNodes", List.copyOf(state.videoNodeSummary));
                    result.put("chargedCredits", CreditAmounts.text(CreditAmounts.of(state.totalCredits)));
                    result.put("status", status);
                    result.put("canvasApplied", state.lastCanvasApplied);
                    return result;
                }));
    }

    /** 按集执行：先落盘文本层级，再并发拆镜与并发合成最终提示词，最后立刻将本集节点推到画布。 */
    private Mono<Void> processSingleEpisode(
            Long userId,
            String sessionId,
            String sourceNodeId,
            ScriptEpisodeMeta ep,
            int epIndex,
            int totalEpisodes,
            double epX,
            double sceneX,
            double boardX,
            double assetBaseX,
            double videoBaseX,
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
        double epStartY = state.episodeCursorY;
        String epNodeId = "text-" + shortUuid();

        List<Map<String, Object>> phase1Ops = new ArrayList<>();
        List<ScenePlanSlot> sceneSlots = new ArrayList<>();
        double sceneCursorY = epStartY;

        // 预计算每场最小行高（按估计镜头数/4换行留出空间，后续按实际镜头数再精算行高）。
        for (int si = 0; si < scenes.size(); si++) {
            ScriptSceneMeta scene = scenes.get(si);
            String sceneNodeId = "text-" + shortUuid();
            String code = StringUtils.hasText(scene.sceneCode()) ? scene.sceneCode() : ep.episodeNumber() + "-" + (si + 1);
            String sceneTitle = code + (StringUtils.hasText(scene.location()) ? " · " + scene.location()
                    : (StringUtils.hasText(scene.title()) ? " · " + scene.title() : ""));
            String sceneBody = formatSceneNodeText(code, scene);
            int estShots = estimateSceneShots(sceneBody, shotDuration);
            double estRowH = computeSceneRowHeight(estShots);
            phase1Ops.add(addTextNodeOp(sceneNodeId, sceneTitle, sceneBody, sceneX, sceneCursorY, SCENE_W, SCENE_H));
            phase1Ops.add(connectOp(epNodeId, sceneNodeId));
            sceneSlots.add(new ScenePlanSlot(ep, scene, code, sceneTitle, sceneNodeId, sceneCursorY, sceneBody));
            sceneCursorY += estRowH + ROW_GAP;
        }
        double epBlockHeight = Math.max(EPISODE_H, sceneCursorY - ROW_GAP - epStartY);
        double epY = epStartY + (epBlockHeight - EPISODE_H) / 2.0;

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

        String stepPrefix = "ep-" + ep.episodeNumber();
        emitProgress(userId, sessionId, state.progressBatchId, "running",
                epLabel + " · 创建分集与 " + scenes.size() + " 个场次文本节点",
                state.upsertStep(stepPrefix + "-text", epLabel + " 文本层级", "running"));

        return applyCanvasOps(userId, sessionId, phase1Ops, onSnapshotUpdated)
                .flatMap(applied -> {
                    state.lastCanvasApplied = applied;
                    if (isCanceled(sessionId)) {
                        state.canceled = true;
                        return Mono.empty();
                    }
                    emitProgress(userId, sessionId, state.progressBatchId, "running",
                            epLabel + " · 并发拆镜中（共 " + scenes.size() + " 场）...",
                            state.upsertStep(stepPrefix + "-text", epLabel + " 文本层级", "done",
                                    stepPrefix + "-split", epLabel + " 拆镜（" + scenes.size() + " 场）", "running"));
                    List<StoryboardDtos.GenerateStoryboardRequest> requests = sceneSlots.stream()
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

                    // 合并跨集去重资产（按 kind + name 复用节点，避免多集重复创建同名角色/场景/道具图）。
                    List<SceneShotsResult> sceneResults = new ArrayList<>();
                    Map<String, StoryboardDtos.StoryboardAsset> episodeAssetByKey = new LinkedHashMap<>();
                    for (int i = 0; i < sceneSlots.size(); i++) {
                        ScenePlanSlot slot = sceneSlots.get(i);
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
                        sceneResults.add(new SceneShotsResult(slot, alignedShots));
                    }

                    Map<String, StoryboardDtos.StoryboardAsset> assetById = new LinkedHashMap<>();
                    for (StoryboardDtos.StoryboardAsset asset : state.globalAssetsByKey.values()) {
                        assetById.put(asset.id(), asset);
                    }

                    int nonEmptySceneCount = (int) sceneResults.stream().filter(sr -> !sr.shots().isEmpty()).count();
                    AtomicInteger promptDone = new AtomicInteger(0);
                    emitProgress(userId, sessionId, state.progressBatchId, "running",
                            epLabel + " · 合成最终视频提示词（0/" + nonEmptySceneCount + " 场）",
                            state.upsertStep(stepPrefix + "-split", epLabel + " 拆镜（" + scenes.size() + " 场）", "done",
                                    stepPrefix + "-prompt", epLabel + " 合成提示词（0/" + nonEmptySceneCount + " 场）", "running"));

                    return composePromptsForScenes(
                                    sceneResults, List.copyOf(assetById.values()), assetById,
                                    visualStyle, textModelId, composeConcurrency,
                                    () -> isCanceled(sessionId),
                                    () -> {
                                        int done = promptDone.incrementAndGet();
                                        emitProgress(userId, sessionId, state.progressBatchId, "running",
                                                epLabel + " · 合成最终视频提示词（" + done + "/" + nonEmptySceneCount + " 场）",
                                                state.upsertStep(stepPrefix + "-prompt",
                                                        epLabel + " 合成提示词（" + done + "/" + nonEmptySceneCount + " 场）", "running"));
                                    })
                            .flatMap(promptResult -> {
                                if (isCanceled(sessionId)) {
                                    state.canceled = true;
                                    return Mono.empty();
                                }
                                state.totalCredits = state.totalCredits.add(promptResult.chargedCredits());
                                Map<String, String> finalPrompts = promptResult.promptsByShotId();

                                // 按实际镜头数计算每场精确位置，并将本集「分镜规划 + 新资产图 + 视频节点 + 连线」立即上画布。
                                List<Map<String, Object>> epMediaOps = new ArrayList<>();
                                double actualSceneY = epStartY;
                                for (SceneShotsResult sr : sceneResults) {
                                    String boardId = "text-" + shortUuid();
                                    String boardText = formatStoryboardPlanText(sr, assetById, finalPrompts);
                                    double rowH = computeSceneRowHeight(sr.shots().size());
                                    if (Math.abs(actualSceneY - sr.slot().sceneY()) > 1.0) {
                                        epMediaOps.add(moveNodeOp(sr.slot().sceneNodeId(), sceneX, actualSceneY));
                                    }
                                    epMediaOps.add(addTextNodeOp(boardId, "分镜规划 · " + sr.slot().sceneCode(),
                                            boardText, boardX, actualSceneY, BOARD_W, BOARD_H));
                                    epMediaOps.add(connectOp(sr.slot().sceneNodeId(), boardId));
                                    state.totalStoryboardNodes++;

                                    // 收集本场新出现的资产并按 3 列网格排布；已存在的资产直接复用旧节点 ID。
                                    for (StoryboardDtos.StoryboardAsset asset : episodeAssetByKey.values()) {
                                        String key = asset.kind() + "\u0000" + asset.name();
                                        if (state.globalAssetNodeIdByKey.containsKey(key)) {
                                            continue;
                                        }
                                        int assetIndex = state.globalAssetNodeIdByKey.size();
                                        String assetNodeId = "image-" + shortUuid();
                                        state.globalAssetNodeIdByKey.put(key, assetNodeId);
                                        state.globalAssetNodeIdByAssetId.put(asset.id(), assetNodeId);
                                        int col = assetIndex % ASSET_COLS;
                                        int row = assetIndex / ASSET_COLS;
                                        double ax = assetBaseX + col * (ASSET_W + ASSET_GAP_X);
                                        double ay = state.assetAreaTopY + row * (ASSET_H + ASSET_GAP_Y);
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
                                        addImg.put("attributes", Map.of(
                                                "prompt", prompt,
                                                "size", assetSize,
                                                "status", "idle"));
                                        epMediaOps.add(addImg);
                                        Map<String, Object> meta = new LinkedHashMap<>();
                                        meta.put("nodeId", assetNodeId);
                                        meta.put("kind", asset.kind());
                                        meta.put("name", asset.name());
                                        meta.put("title", title);
                                        meta.put("size", assetSize);
                                        meta.put("prompt", prompt);
                                        state.assetNodeSummary.add(meta);
                                    }

                                    // 本场视频节点按每行 VIDEO_COLS(4) 个横向网格排布。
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
                                        int vCol = si % VIDEO_COLS;
                                        int vRow = si / VIDEO_COLS;
                                        double vx = videoBaseX + vCol * (VIDEO_W + VIDEO_GAP_X);
                                        double vy = actualSceneY + vRow * (VIDEO_H + ROW_GAP);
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

                                        state.videoNodeSummary.add(Map.of(
                                                "nodeId", videoNodeId,
                                                "shotNumber", shot.shotNumber(),
                                                "title", videoTitle,
                                                "seconds", shot.durationSeconds(),
                                                "assetCount", orderedAssetNodeIds.size()));
                                    }
                                    actualSceneY += rowH + ROW_GAP;
                                }

                                double actualEpHeight = Math.max(EPISODE_H, actualSceneY - ROW_GAP - epStartY);
                                double actualEpY = epStartY + (actualEpHeight - EPISODE_H) / 2.0;
                                if (Math.abs(actualEpY - epY) > 1.0) {
                                    epMediaOps.add(moveNodeOp(epNodeId, epX, actualEpY));
                                }
                                state.episodeCursorY = epStartY + actualEpHeight + ROW_GAP * 1.8;
                                state.completedEpisodes++;
                                state.totalScenes += scenes.size();

                                emitProgress(userId, sessionId, state.progressBatchId, "running",
                                        epLabel + " · 已向画布写入分镜规划、资产图与视频节点",
                                        state.upsertStep(stepPrefix + "-prompt",
                                                epLabel + " 合成提示词（" + nonEmptySceneCount + "/" + nonEmptySceneCount + " 场）", "done"));

                                return applyCanvasOps(userId, sessionId, epMediaOps, onSnapshotUpdated)
                                        .doOnNext(ok -> state.lastCanvasApplied = ok)
                                        .then();
                            });
                });
    }

    /** 并发为各场次调用漫剧最终提示词合成引擎（复用 composeConcurrency，单场失败回退到分镜原始提示词）。 */
    private Mono<ComposedPromptsBundle> composePromptsForScenes(
            List<SceneShotsResult> sceneResults,
            List<StoryboardDtos.StoryboardAsset> allAssets,
            Map<String, StoryboardDtos.StoryboardAsset> assetById,
            String visualStyle,
            String textModelId,
            int composeConcurrency,
            java.util.function.BooleanSupplier canceledSupplier,
            Runnable onSceneCompleted) {
        List<SceneShotsResult> nonEmpty = sceneResults.stream()
                .filter(sr -> !sr.shots().isEmpty())
                .toList();
        if (nonEmpty.isEmpty()) {
            return Mono.just(new ComposedPromptsBundle(Map.of(), BigDecimal.ZERO));
        }
        return Flux.fromIterable(nonEmpty)
                .flatMapSequential(sr -> {
                    if (canceledSupplier.getAsBoolean()) {
                        return Mono.empty();
                    }
                    List<StoryboardDtos.StoryboardAsset> sceneAssets = new ArrayList<>();
                    Set<String> seenIds = new LinkedHashSet<>();
                    for (StoryboardDtos.StoryboardShot shot : sr.shots()) {
                        for (String aid : shot.assetIds()) {
                            if (seenIds.add(aid) && assetById.containsKey(aid)) {
                                sceneAssets.add(assetById.get(aid));
                            }
                        }
                    }
                    List<StoryboardDtos.PromptReferenceImage> refImages = new ArrayList<>();
                    Map<String, Integer> sceneAssetIndexById = new LinkedHashMap<>();
                    for (int ri = 0; ri < Math.min(sceneAssets.size(), 24); ri++) {
                        StoryboardDtos.StoryboardAsset a = sceneAssets.get(ri);
                        sceneAssetIndexById.put(a.id(), ri + 1);
                        refImages.add(new StoryboardDtos.PromptReferenceImage(
                                "@图片" + (ri + 1), a.kind(), a.name(), assetPurpose(a.kind())));
                    }
                    StoryboardDtos.ComposePromptsRequest composeReq = new StoryboardDtos.ComposePromptsRequest(
                            sr.slot().sceneBody(),
                            "请为本场每个镜头合成可直接提交视频模型的最终中文提示词，严格按参考图片标签引用对应资产。",
                            visualStyle,
                            textModelId,
                            sr.shots(),
                            sceneAssets.isEmpty() ? allAssets : sceneAssets,
                            refImages);
                    Map<String, StoryboardDtos.StoryboardShot> shotById = new LinkedHashMap<>();
                    for (StoryboardDtos.StoryboardShot s : sr.shots()) {
                        shotById.put(s.id(), s);
                    }
                    return storyboardAgentService
                            .composePromptsPublic(composeReq, UUID.randomUUID().toString())
                            .map(resp -> {
                                Map<String, String> scenePrompts = new LinkedHashMap<>();
                                if (resp.prompts() != null) {
                                    for (StoryboardDtos.StoryboardPrompt p : resp.prompts()) {
                                        StoryboardDtos.StoryboardShot shot = shotById.get(p.shotId());
                                        String remapped = remapShotImageTags(p.finalPrompt(), shot, sceneAssetIndexById);
                                        scenePrompts.put(p.shotId(), remapped);
                                    }
                                }
                                BigDecimal cost = resp.chargedCredits() == null ? BigDecimal.ZERO : resp.chargedCredits();
                                return new ComposedPromptsBundle(scenePrompts, cost);
                            })
                            .onErrorResume(err -> {
                                log.warn("场次提示词合成失败，回退分镜原始提示词: scene={}, message={}",
                                        sr.slot().sceneCode(), err.getMessage());
                                Map<String, String> fallbackPrompts = new LinkedHashMap<>();
                                for (StoryboardDtos.StoryboardShot shot : sr.shots()) {
                                    fallbackPrompts.put(shot.id(), buildFallbackVideoPrompt(shot, assetById, visualStyle));
                                }
                                return Mono.just(new ComposedPromptsBundle(fallbackPrompts, BigDecimal.ZERO));
                            })
                            .doFinally(sig -> {
                                if (onSceneCompleted != null) onSceneCompleted.run();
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

    /** 将画布节点内容解析为结构化剧本；若规则解析未识别出有效场次或资产，则调用模型补全。 */
    private Mono<ParsedCanvasScript> resolveStructuredScript(
            Long userId,
            String requestId,
            Map<String, Object> sourceNode,
            String selectedTextModel) {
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

    static double computeSceneRowHeight(int shotCount) {
        int rows = Math.max(1, (int) Math.ceil(Math.max(1, shotCount) / (double) VIDEO_COLS));
        double videosHeight = rows * (VIDEO_H + ROW_GAP) - ROW_GAP;
        return Math.max(Math.max(SCENE_H, BOARD_H), videosHeight);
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
        op.put("attributes", Map.of("content", content, "status", "success"));
        return op;
    }

    private static Map<String, Object> connectOp(String sourceNodeId, String targetNodeId) {
        return Map.of("type", "connect_nodes", "sourceNodeId", sourceNodeId, "targetNodeId", targetNodeId);
    }

    private static double[] nodeAnchor(Map<String, Object> node) {
        Map<String, Object> frame = mapOf(node.get("frame"));
        Map<String, Object> pos = mapOf(frame.get("position"));
        double x = toDouble(pos.get("x"), 0);
        double y = toDouble(pos.get("y"), 0);
        double w = toDouble(frame.get("width"), 600);
        return new double[]{x, y, w};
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

    private static String defaultAssetSize(String kind) {
        return "scene".equals(kind) ? "16:9" : "3:4";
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
                                 double sceneY, String sceneBody) {
    }

    /** 单场次对齐后的分镜结果。 */
    private record SceneShotsResult(ScenePlanSlot slot, List<StoryboardDtos.StoryboardShot> shots) {
    }

    /** 提示词合成汇总。 */
    private record ComposedPromptsBundle(Map<String, String> promptsByShotId, BigDecimal chargedCredits) {
    }

    /** 跨集共享的全能创作运行态与进度记录。 */
    private static final class OmnipotentRunState {
        final String progressBatchId;
        final double assetAreaTopY;
        final int totalEpisodes;
        double episodeCursorY;
        int nextShotNumber = 1;
        int completedEpisodes = 0;
        int totalScenes = 0;
        int totalStoryboardNodes = 0;
        boolean canceled = false;
        boolean lastCanvasApplied = true;
        BigDecimal totalCredits = BigDecimal.ZERO;
        final Map<String, StoryboardDtos.StoryboardAsset> globalAssetsByKey = new LinkedHashMap<>();
        final Map<String, String> globalAssetNodeIdByKey = new LinkedHashMap<>();
        final Map<String, String> globalAssetNodeIdByAssetId = new LinkedHashMap<>();
        final List<Map<String, Object>> assetNodeSummary = new ArrayList<>();
        final List<Map<String, Object>> videoNodeSummary = new ArrayList<>();
        final Map<String, Map<String, Object>> stepsById = new LinkedHashMap<>();

        OmnipotentRunState(String progressBatchId, double startY, double assetAreaTopY, int totalEpisodes) {
            this.progressBatchId = progressBatchId;
            this.episodeCursorY = startY;
            this.assetAreaTopY = assetAreaTopY;
            this.totalEpisodes = totalEpisodes;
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
