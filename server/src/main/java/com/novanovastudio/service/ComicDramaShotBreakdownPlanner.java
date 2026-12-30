package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.util.StringUtils;

/**
 * 漫剧镜头智能拆分规划与场次结果合并器。
 * <p>
 * 优先按上游分集目标时长换算镜头数，未配置时长时区分对白语速与动作描写折算表演时长；
 * 拆分整集时按场次生成独立拆分计划并在合并阶段统一镜号、去重资产、保留场次归属。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-18 09:42
 */
final class ComicDramaShotBreakdownPlanner {

    /** 单次自动估算镜头数上限，为分镜Agent单次100镜硬限制留出安全余量。 */
    static final int MAX_AUTO_SHOT_COUNT = 80;

    /** 中文对白与旁白每秒折算字数。 */
    private static final double SPOKEN_UNITS_PER_SECOND = 4.0;

    /** 动作与环境描写每秒折算字数：画面细节与动作同步呈现，不按朗读语速计入时长。 */
    private static final double ACTION_UNITS_PER_SECOND = 12.0;

    /** 道具名前缀剥离正则：状态/方位/量词修饰。 */
    private static final Pattern PROP_MODIFIER_PREFIX_PATTERN = Pattern.compile(
            "^(?:翻开的|合上的|打开的|破旧的|陈旧的|沾血的|湿漉漉的|发光的|桌上的|地上的|墙上的|手中的|手里的|口袋里的|一把|一张|一本|一只|一块|一枚|一封|一份|一瓶|一根|一件|一部|一台)");

    /** 道具名轻属格前缀剥离正则（如“陈钥的记录本”→“记录本”）。 */
    private static final Pattern PROP_POSSESSIVE_PREFIX_PATTERN = Pattern.compile(
            "^[\\u4e00-\\u9fa5]{1,3}的");

    /** 场次标题形态正则，用于识别并拦截误用场次标题作为场景资产名。 */
    private static final Pattern SCENE_HEADING_PREFIX_PATTERN = Pattern.compile(
            "^(?:第\\s*\\d+\\s*场.*|场\\s*\\d+.*|\\d+\\s*-\\s*\\d+(?:\\s*[·:：\\-]|$).*)");

    /** 括号内景/外景标注正则。 */
    private static final Pattern SCENE_HEADING_IE_PATTERN = Pattern.compile(
            "[（(](?:内景|外景|内外景)[^）)]*[）)]");

    /** 禁止实例化工具类。 */
    private ComicDramaShotBreakdownPlanner() {
    }

    /** 单次送入分镜Agent的场次或组合片段计划。 */
    record SegmentPlan(String episodeId, String sceneId, String scriptExcerpt, int targetShotCount,
                       StoryboardDtos.GenerateStoryboardRequest agentRequest, String locationName) {

        /** 兼容不包含 locationName 的 5 参构造。 */
        SegmentPlan(String episodeId, String sceneId, String scriptExcerpt, int targetShotCount,
                    StoryboardDtos.GenerateStoryboardRequest agentRequest) {
            this(episodeId, sceneId, scriptExcerpt, targetShotCount, agentRequest, "");
        }
    }

    /** 完整拆分计划，包含分片列表、草稿展示指令、来源分集、剧本修订号与作用域内容指纹。 */
    record BreakdownPlan(List<SegmentPlan> segments, String summaryInstruction, String resolvedEpisodeId,
                         String resolvedSceneId, String fullScriptExcerpt, long scriptRevision,
                         String scopeDigest) {
        /** 兼容不包含 scopeDigest 的既有 6 参数构造调用。 */
        BreakdownPlan(List<SegmentPlan> segments, String summaryInstruction, String resolvedEpisodeId,
                      String resolvedSceneId, String fullScriptExcerpt, long scriptRevision) {
            this(segments, summaryInstruction, resolvedEpisodeId, resolvedSceneId, fullScriptExcerpt, scriptRevision, "");
        }
    }

    /** 单个待入库镜头的来源归属。 */
    record ShotSourceOrigin(String episodeId, String sceneId, String scriptExcerpt) {
    }

    /** 草稿确认生效时的范围覆盖替换计划。 */
    record ReplacementPlan(List<String> replacedShotIds, List<ComicDramaDtos.Shot> keptBefore,
                           List<ComicDramaDtos.Shot> keptAfter) {
    }

    /**
     * 根据查询到的结构化场次列表构建分镜拆分计划。
     *
     * @param loadedScenes 所选分集或项目的全部结构化场次
     * @param request 用户拆镜请求
     * @return 可直接交由分镜Agent并发执行的拆分计划
     */
    static BreakdownPlan buildPlan(List<ComicDramaRepository.SceneGenerationSource> loadedScenes,
                                   ComicDramaDtos.GenerateShotDraftRequest request) {
        String requestedEpisodeId = trimToEmpty(request.episodeId());
        String requestedSceneId = trimToEmpty(request.sceneId());
        List<ComicDramaRepository.SceneGenerationSource> nonEmptyScenes = loadedScenes.stream()
                .filter(scene -> StringUtils.hasText(scene.bodyContent()))
                .toList();
        List<ComicDramaRepository.SceneGenerationSource> targetScenes = requestedSceneId.isEmpty()
                ? nonEmptyScenes
                : nonEmptyScenes.stream().filter(scene -> requestedSceneId.equals(scene.sceneId())).toList();
        if (targetScenes.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "所选范围没有可用剧本正文");
        }
        long scriptRevision = targetScenes.getFirst().scriptRevision();
        String visualStyle = targetScenes.getFirst().visualStyle();
        String resolvedEpisodeId = !requestedEpisodeId.isEmpty() ? requestedEpisodeId
                : targetScenes.stream().map(ComicDramaRepository.SceneGenerationSource::episodeId)
                        .distinct().count() == 1 ? targetScenes.getFirst().episodeId() : "";
        String scopeDigest = computeScopeDigest(
                !requestedSceneId.isEmpty() ? "scene" : (!requestedEpisodeId.isEmpty() ? "episode" : "project"),
                !requestedSceneId.isEmpty() ? requestedSceneId : resolvedEpisodeId,
                targetScenes);
        String fullExcerpt = targetScenes.stream()
                .map(ComicDramaShotBreakdownPlanner::formatSceneScript)
                .collect(Collectors.joining("\n\n"));

        // 单场拆分，或用户手动指定的总镜头数少于场次数时，合并为单次请求以严格尊重用户指定数量。
        if (targetScenes.size() == 1 || (request.shotCount() != null && request.shotCount() < targetScenes.size())) {
            int targetShots = request.shotCount() != null
                    ? Math.min(StoryboardDtos.MAX_SHOT_COUNT, Math.max(1, request.shotCount()))
                    : estimateSceneShotCount(targetScenes.getFirst(), nonEmptyScenes, request.shotDuration());
            String singleSceneId = targetScenes.size() == 1 ? targetScenes.getFirst().sceneId() : requestedSceneId;
            String instruction = buildSegmentInstruction(targetShots, request);
            String enhancedInput = targetScenes.stream()
                    .map(ComicDramaShotBreakdownPlanner::formatEnhancedAgentScript)
                    .collect(Collectors.joining("\n\n"));
            String singleLocation = targetScenes.size() == 1 ? trimToEmpty(targetScenes.getFirst().locationName()) : "";
            SegmentPlan segment = new SegmentPlan(resolvedEpisodeId, singleSceneId, fullExcerpt, targetShots,
                    new StoryboardDtos.GenerateStoryboardRequest(enhancedInput, instruction, visualStyle, request.model()),
                    singleLocation);
            return new BreakdownPlan(List.of(segment), instruction, resolvedEpisodeId, singleSceneId, fullExcerpt,
                    scriptRevision, scopeDigest);
        }

        // 多场次拆分：按分集目标时长或加权表演时长计算总镜头数，再按场次比重分配到各场并发生成。
        int totalShots = request.shotCount() != null
                ? request.shotCount()
                : estimateMultiSceneTotalShots(targetScenes, request.shotDuration());
        List<Integer> allocated = allocateShotsAcrossScenes(targetScenes, totalShots);
        List<SegmentPlan> segments = new ArrayList<>(targetScenes.size());
        for (int index = 0; index < targetScenes.size(); index++) {
            ComicDramaRepository.SceneGenerationSource scene = targetScenes.get(index);
            int sceneShots = allocated.get(index);
            String cleanExcerpt = formatSceneScript(scene);
            String enhancedInput = formatEnhancedAgentScript(scene);
            String sceneInstruction = buildSegmentInstruction(sceneShots, request);
            segments.add(new SegmentPlan(scene.episodeId(), scene.sceneId(), cleanExcerpt, sceneShots,
                    new StoryboardDtos.GenerateStoryboardRequest(enhancedInput, sceneInstruction, scene.visualStyle(), request.model()),
                    trimToEmpty(scene.locationName())));
        }
        String summaryInstruction = "按 " + targetScenes.size() + " 个场次拆分共约 "
                + allocated.stream().mapToInt(Integer::intValue).sum() + " 个镜头"
                + buildCommonInstructionSuffix(request);
        return new BreakdownPlan(segments, summaryInstruction, resolvedEpisodeId, requestedSceneId, fullExcerpt,
                scriptRevision, scopeDigest);
    }

    /**
     * 规范化道具名称：NFKC 全半角归一、去空白，并循环剥离常见状态/方位/量词/轻属格前缀（仅当剥离后长度 ≥ 2 时采用）。
     */
    static String normalizePropName(String rawName) {
        String normalized = Normalizer.normalize(trimToEmpty(rawName), Normalizer.Form.NFKC)
                .replaceAll("\\s+", "");
        if (normalized.isEmpty()) {
            return "";
        }
        String current = normalized;
        while (true) {
            String stripped = PROP_MODIFIER_PREFIX_PATTERN.matcher(current).replaceFirst("");
            if (!stripped.equals(current) && stripped.length() >= 2) {
                current = stripped;
                continue;
            }
            stripped = PROP_POSSESSIVE_PREFIX_PATTERN.matcher(current).replaceFirst("");
            if (!stripped.equals(current) && stripped.length() >= 2) {
                current = stripped;
                continue;
            }
            break;
        }
        return current;
    }

    /**
     * 判断场景名是否形如场次标题（如“第1场 审讯室”、“1-2·夜”、“审讯室（内景·夜）”）。
     */
    static boolean isSceneHeadingLikeName(String rawName) {
        String trimmed = trimToEmpty(rawName);
        if (trimmed.isEmpty()) {
            return false;
        }
        return SCENE_HEADING_PREFIX_PATTERN.matcher(trimmed).matches()
                || SCENE_HEADING_IE_PATTERN.matcher(trimmed).find();
    }

    /**
     * 将场景资产名归一为正式地点名，拦截误用场次标题的情况。
     */
    static String normalizeSceneLocationName(String rawName, String segmentLocationName,
                                             Map<String, String> scriptLocationIds) {
        String trimmed = trimToEmpty(rawName);
        String safeSegmentLoc = trimToEmpty(segmentLocationName);
        if (scriptLocationIds != null && !scriptLocationIds.isEmpty()) {
            if (scriptLocationIds.containsKey(trimmed)) {
                return trimmed;
            }
            String bestContained = null;
            for (String locationName : scriptLocationIds.keySet()) {
                String candidate = trimToEmpty(locationName);
                if (candidate.length() >= 2 && trimmed.contains(candidate)
                        && (bestContained == null || candidate.length() > bestContained.length())) {
                    bestContained = candidate;
                }
            }
            if (bestContained != null && (isSceneHeadingLikeName(trimmed) || !trimmed.equals(bestContained))) {
                return bestContained;
            }
        }
        if (isSceneHeadingLikeName(trimmed) && !safeSegmentLoc.isEmpty()) {
            return safeSegmentLoc;
        }
        return trimmed;
    }

    /**
     * 合并各场次的分镜生成结果，连续重排镜号、按类型与归一化名称合并资产，并记录每镜头的来源场次与摘录。
     *
     * @param plan 拆分计划
     * @param result 多片段生成结果
     * @param shotDuration 单镜头时长档位
     * @return 可直接存入 comic_drama_shot_drafts.draft_data 的JSON结构
     */
    static JSONObject mergeSegmentResults(BreakdownPlan plan, StoryboardAgentService.StoryboardSegmentsResult result,
                                          String shotDuration) {
        Map<String, StoryboardDtos.StoryboardAsset> mergedAssetsByKey = new LinkedHashMap<>();
        List<StoryboardDtos.StoryboardShot> mergedShots = new ArrayList<>();
        JSONObject shotSources = new JSONObject();
        int nextShotNumber = 1;

        for (int index = 0; index < plan.segments().size(); index++) {
            SegmentPlan segment = plan.segments().get(index);
            StoryboardDtos.GenerateStoryboardResponse response = result.segments().get(index);
            Map<String, String> assetIdRemap = new LinkedHashMap<>();
            for (StoryboardDtos.StoryboardAsset asset : response.assets() == null
                    ? List.<StoryboardDtos.StoryboardAsset>of() : response.assets()) {
                String kind = trimToEmpty(asset.kind());
                String canonicalName = switch (kind) {
                    case "scene" -> normalizeSceneLocationName(asset.name(), segment.locationName(), Map.of());
                    case "prop" -> normalizePropName(asset.name());
                    default -> trimToEmpty(asset.name());
                };
                String mergeKey = kind + "\u0000" + (canonicalName.isEmpty() ? trimToEmpty(asset.name()) : canonicalName);
                StoryboardDtos.StoryboardAsset existing = mergedAssetsByKey.get(mergeKey);
                if (existing == null) {
                    String displayName = "scene".equals(kind) && !canonicalName.isEmpty()
                            ? canonicalName : trimToEmpty(asset.name());
                    StoryboardDtos.StoryboardAsset normalizedAsset = displayName.equals(asset.name())
                            ? asset
                            : new StoryboardDtos.StoryboardAsset(asset.id(), asset.kind(), displayName,
                                    asset.description(), asset.voiceProfile());
                    mergedAssetsByKey.put(mergeKey, normalizedAsset);
                    assetIdRemap.put(asset.id(), asset.id());
                } else {
                    assetIdRemap.put(asset.id(), existing.id());
                    String chosenName = existing.name();
                    String incomingTrimmed = trimToEmpty(asset.name());
                    if ("prop".equals(kind) && !incomingTrimmed.isEmpty()
                            && incomingTrimmed.length() < chosenName.length()) {
                        chosenName = incomingTrimmed;
                    }
                    String chosenDesc = trimToEmpty(asset.description()).length() > trimToEmpty(existing.description()).length()
                            ? asset.description() : existing.description();
                    String chosenVoice = StringUtils.hasText(existing.voiceProfile())
                            ? existing.voiceProfile() : asset.voiceProfile();
                    if (!chosenName.equals(existing.name()) || !chosenDesc.equals(existing.description())
                            || !java.util.Objects.equals(chosenVoice, existing.voiceProfile())) {
                        mergedAssetsByKey.put(mergeKey, new StoryboardDtos.StoryboardAsset(
                                existing.id(), existing.kind(), chosenName, chosenDesc, chosenVoice));
                    }
                }
            }
            for (StoryboardDtos.StoryboardShot shot : response.shots()) {
                List<String> remappedAssetIds = shot.assetIds().stream()
                        .map(id -> assetIdRemap.getOrDefault(id, id))
                        .distinct()
                        .toList();
                StoryboardDtos.StoryboardShot aligned = new StoryboardDtos.StoryboardShot(
                        shot.id(), nextShotNumber++,
                        ComicDramaService.alignShotDuration(shotDuration, shot.durationSeconds()),
                        shot.visualDescription(), shot.shotSize(), shot.lightingAtmosphere(),
                        shot.dialogueVoiceover(), shot.soundEffect(), shot.cameraMovement(),
                        shot.finalPrompt(), remappedAssetIds, shot.actionDescription(),
                        shot.composition(), trimToEmpty(shot.screenTextCallout()));
                mergedShots.add(aligned);
                JSONObject origin = new JSONObject();
                origin.put("episodeId", segment.episodeId());
                origin.put("sceneId", segment.sceneId());
                origin.put("scriptExcerpt", segment.scriptExcerpt());
                shotSources.put(aligned.id(), origin);
            }
        }

        StoryboardDtos.GenerateStoryboardResponse combined = new StoryboardDtos.GenerateStoryboardResponse(
                List.copyOf(mergedShots), List.copyOf(mergedAssetsByKey.values()), result.chargedCredits());
        JSONObject data = (JSONObject) JSON.toJSON(combined);
        data.put("sourceScriptExcerpt", plan.fullScriptExcerpt());
        data.put("sourceEpisodeId", plan.resolvedEpisodeId());
        data.put("sourceSceneId", plan.resolvedSceneId());
        data.put("shotSources", shotSources);
        return data;
    }

    /**
     * 解析镜头草稿中某个镜头的来源分集、场次与剧本摘录，兼容未携带 shotSources 的旧草稿。
     *
     * @param draftData 草稿JSON数据
     * @param shotId 镜头稳定标识
     * @return 该镜头的来源归属
     */
    static ShotSourceOrigin resolveShotOrigin(JSONObject draftData, String shotId) {
        String fallbackEpisodeId = trimToEmpty(draftData.getString("sourceEpisodeId"));
        String fallbackSceneId = trimToEmpty(draftData.getString("sourceSceneId"));
        String fallbackExcerpt = trimToEmpty(draftData.getString("sourceScriptExcerpt"));
        JSONObject shotSources = draftData.getJSONObject("shotSources");
        JSONObject origin = shotSources == null ? null : shotSources.getJSONObject(shotId);
        if (origin == null) {
            return new ShotSourceOrigin(fallbackEpisodeId, fallbackSceneId, fallbackExcerpt);
        }
        String episodeId = trimToEmpty(origin.getString("episodeId"));
        String sceneId = trimToEmpty(origin.getString("sceneId"));
        String excerpt = trimToEmpty(origin.getString("scriptExcerpt"));
        return new ShotSourceOrigin(
                episodeId.isEmpty() ? fallbackEpisodeId : episodeId,
                sceneId.isEmpty() ? fallbackSceneId : sceneId,
                excerpt.isEmpty() ? fallbackExcerpt : excerpt);
    }

    /**
     * 收集草稿全部镜头涉及的去重分集与场次引用对，供入库事务前统一校验归属。
     *
     * @param draftData 草稿JSON数据
     * @param shots 待确认镜头列表
     * @return 去重后的分集与场次标识对
     */
    static Set<Map.Entry<String, String>> distinctSourceReferences(JSONObject draftData,
                                                                  List<StoryboardDtos.StoryboardShot> shots) {
        Set<Map.Entry<String, String>> references = new LinkedHashSet<>();
        for (StoryboardDtos.StoryboardShot shot : shots) {
            ShotSourceOrigin origin = resolveShotOrigin(draftData, shot.id());
            references.add(Map.entry(origin.episodeId(), origin.sceneId()));
        }
        return references;
    }

    /**
     * 计算确认镜头草稿时应覆盖替换的旧镜头及插入位置。
     * <p>
     * 拆分整集时覆盖该集原有镜头（单集项目同时清理历史未绑定分集的孤儿镜头），拆分单场时只覆盖该场原有镜头，
     * 其他分集或场次的镜头原样保留并按分集顺序插入重排。
     *
     * @param draft 待确认的镜头草稿
     * @param existingShots 项目当前按 sortOrder 排列的全部正式镜头
     * @param episodes 剧本分集列表
     * @return 覆盖替换计划
     */
    static ReplacementPlan planReplacement(ComicDramaDtos.ShotDraft draft,
                                           List<ComicDramaDtos.Shot> existingShots,
                                           List<ScriptDtos.EpisodeSummary> episodes) {
        String scopeType = trimToEmpty(draft.scopeType());
        String scopeId = trimToEmpty(draft.scopeId());
        if (scopeId.isEmpty()) {
            scopeId = "scene".equals(scopeType)
                    ? trimToEmpty(draft.draftData().getString("sourceSceneId"))
                    : "episode".equals(scopeType) ? trimToEmpty(draft.draftData().getString("sourceEpisodeId")) : "";
        }
        boolean singleEpisodeProject = episodes != null && episodes.size() == 1
                && scopeId.equals(trimToEmpty(episodes.getFirst().id()));
        List<String> replacedIds = new ArrayList<>();
        List<ComicDramaDtos.Shot> keptShots = new ArrayList<>();
        int firstReplacedPositionInKept = -1;

        for (ComicDramaDtos.Shot existing : existingShots) {
            boolean shouldReplace;
            if ("scene".equals(scopeType) && !scopeId.isEmpty()) {
                shouldReplace = scopeId.equals(trimToEmpty(existing.sourceSceneId()));
            } else if ("episode".equals(scopeType) && !scopeId.isEmpty()) {
                String shotEpisodeId = trimToEmpty(existing.sourceEpisodeId());
                shouldReplace = scopeId.equals(shotEpisodeId)
                        || (singleEpisodeProject && shotEpisodeId.isEmpty());
            } else {
                shouldReplace = true;
            }
            if (shouldReplace) {
                if (firstReplacedPositionInKept < 0) {
                    firstReplacedPositionInKept = keptShots.size();
                }
                replacedIds.add(existing.id());
            } else {
                keptShots.add(existing);
            }
        }

        int insertionIndex = firstReplacedPositionInKept >= 0
                ? firstReplacedPositionInKept
                : resolveEpisodeInsertionIndex(draft, scopeType, scopeId, keptShots, episodes);
        return new ReplacementPlan(
                List.copyOf(replacedIds),
                List.copyOf(keptShots.subList(0, insertionIndex)),
                List.copyOf(keptShots.subList(insertionIndex, keptShots.size())));
    }

    /** 当目标分集尚无旧镜头时，按分集集号将新镜头插入后续分集镜头之前。 */
    private static int resolveEpisodeInsertionIndex(ComicDramaDtos.ShotDraft draft, String scopeType, String scopeId,
                                                    List<ComicDramaDtos.Shot> keptShots,
                                                    List<ScriptDtos.EpisodeSummary> episodes) {
        if (keptShots.isEmpty() || episodes == null || episodes.isEmpty()) {
            return keptShots.size();
        }
        String targetEpisodeId = "episode".equals(scopeType) && !scopeId.isEmpty()
                ? scopeId : trimToEmpty(draft.draftData().getString("sourceEpisodeId"));
        if (targetEpisodeId.isEmpty()) {
            return keptShots.size();
        }
        Map<String, Integer> orderByEpisodeId = new LinkedHashMap<>();
        for (ScriptDtos.EpisodeSummary episode : episodes) {
            orderByEpisodeId.put(episode.id(), episode.episodeNumber());
        }
        Integer targetOrder = orderByEpisodeId.get(targetEpisodeId);
        if (targetOrder == null) {
            return keptShots.size();
        }
        for (int index = 0; index < keptShots.size(); index++) {
            Integer existingOrder = orderByEpisodeId.get(trimToEmpty(keptShots.get(index).sourceEpisodeId()));
            if (existingOrder != null && existingOrder > targetOrder) {
                return index;
            }
        }
        return keptShots.size();
    }

    /**
     * 估算单个场次的镜头数量：优先按所属分集目标时长与本场体量占比换算，未设时长时按加权表演秒数换算。
     *
     * @param scene 目标场次
     * @param allScenes 同范围已加载的非空场次
     * @param shotDuration 时长档位
     * @return 单场预计镜头数
     */
    static int estimateSceneShotCount(ComicDramaRepository.SceneGenerationSource scene,
                                      List<ComicDramaRepository.SceneGenerationSource> allScenes,
                                      String shotDuration) {
        int preferredSeconds = ComicDramaService.preferredShotSecondsForLevel(shotDuration);
        int episodeTargetSeconds = effectiveEpisodeSeconds(scene);
        double sceneSeconds;
        if (episodeTargetSeconds > 0) {
            List<ComicDramaRepository.SceneGenerationSource> siblings = allScenes.stream()
                    .filter(item -> scene.episodeId().equals(item.episodeId()))
                    .toList();
            double totalWeight = siblings.stream()
                    .mapToDouble(ComicDramaShotBreakdownPlanner::weightedPerformanceSeconds)
                    .sum();
            double sceneWeight = weightedPerformanceSeconds(scene);
            sceneSeconds = totalWeight > 0 ? episodeTargetSeconds * (sceneWeight / totalWeight) : preferredSeconds;
        } else {
            sceneSeconds = weightedPerformanceSeconds(scene);
        }
        int estimated = (int) Math.round(sceneSeconds / preferredSeconds);
        return Math.min(MAX_AUTO_SHOT_COUNT, Math.max(1, estimated));
    }

    /**
     * 估算多场次范围的总镜头数量，按分集汇总。
     *
     * @param scenes 目标非空场次列表
     * @param shotDuration 时长档位
     * @return 范围预计总镜头数
     */
    static int estimateMultiSceneTotalShots(List<ComicDramaRepository.SceneGenerationSource> scenes, String shotDuration) {
        int preferredSeconds = ComicDramaService.preferredShotSecondsForLevel(shotDuration);
        Map<String, List<ComicDramaRepository.SceneGenerationSource>> byEpisode = new LinkedHashMap<>();
        for (ComicDramaRepository.SceneGenerationSource scene : scenes) {
            byEpisode.computeIfAbsent(scene.episodeId(), ignored -> new ArrayList<>()).add(scene);
        }
        int totalShots = 0;
        for (List<ComicDramaRepository.SceneGenerationSource> episodeScenes : byEpisode.values()) {
            int episodeTargetSeconds = effectiveEpisodeSeconds(episodeScenes.getFirst());
            double totalSeconds = episodeTargetSeconds > 0
                    ? episodeTargetSeconds
                    : episodeScenes.stream().mapToDouble(ComicDramaShotBreakdownPlanner::weightedPerformanceSeconds).sum();
            int estimated = Math.max(episodeScenes.size(), (int) Math.round(totalSeconds / preferredSeconds));
            totalShots += Math.min(episodeScenes.size() * MAX_AUTO_SHOT_COUNT, estimated);
        }
        return Math.max(scenes.size(), totalShots);
    }

    /**
     * 使用最大余额法将总镜头数按各场表演权重分配到每个场次，保证每场至少 1 镜且不超过单场上限。
     *
     * @param scenes 场次列表
     * @param totalShots 目标总镜头数
     * @return 与场次一一对应的镜头配额
     */
    static List<Integer> allocateShotsAcrossScenes(List<ComicDramaRepository.SceneGenerationSource> scenes, int totalShots) {
        int count = scenes.size();
        int remaining = Math.max(0, totalShots - count);
        int[] quotas = new int[count];
        java.util.Arrays.fill(quotas, 1);
        if (remaining == 0) {
            return toList(quotas);
        }
        double[] weights = scenes.stream().mapToDouble(ComicDramaShotBreakdownPlanner::weightedPerformanceSeconds).toArray();
        double weightSum = java.util.Arrays.stream(weights).sum();
        double[] remainders = new double[count];
        int distributed = 0;
        for (int index = 0; index < count; index++) {
            double exactExtra = weightSum > 0 ? remaining * (weights[index] / weightSum) : (double) remaining / count;
            int extra = Math.min(MAX_AUTO_SHOT_COUNT - 1, (int) Math.floor(exactExtra));
            quotas[index] += extra;
            distributed += extra;
            remainders[index] = exactExtra - extra;
        }
        int left = remaining - distributed;
        List<Integer> order = new ArrayList<>(count);
        for (int index = 0; index < count; index++) {
            order.add(index);
        }
        order.sort(Comparator.<Integer>comparingDouble(index -> remainders[index]).reversed());
        for (int index : order) {
            if (left <= 0) {
                break;
            }
            if (quotas[index] < MAX_AUTO_SHOT_COUNT) {
                quotas[index]++;
                left--;
            }
        }
        return toList(quotas);
    }

    /**
     * 计算单场的加权表演秒数：对白与旁白按语速计，动作与转场描写按画面节拍折算。
     *
     * @param scene 结构化场次
     * @return 至少为 4 秒的预估表演秒数
     */
    static double weightedPerformanceSeconds(ComicDramaRepository.SceneGenerationSource scene) {
        int spokenUnits = ComicDramaService.countScriptUnits(scene.spokenContent());
        int actionUnits = ComicDramaService.countScriptUnits(scene.actionContent());
        double seconds = spokenUnits / SPOKEN_UNITS_PER_SECOND + actionUnits / ACTION_UNITS_PER_SECOND;
        return Math.max(4.0, seconds);
    }

    /**
     * 读取场次所属分集的目标时长秒数：优先使用剧本分集自身时长，其次回退漫剧生产设置的单集时长。
     *
     * @param scene 结构化场次
     * @return 大于 0 表示已配置目标时长，0 表示未配置
     */
    private static int effectiveEpisodeSeconds(ComicDramaRepository.SceneGenerationSource scene) {
        return scene.episodeDurationSeconds() > 0
                ? scene.episodeDurationSeconds()
                : Math.max(0, scene.projectEpisodeDurationSeconds());
    }

    /**
     * 将结构化场次格式化为携带正式地点名与时空信息的剧本片段，帮助分镜Agent对齐地点资产名。
     *
     * @param scene 结构化场次
     * @return 带场头说明的场次剧本正文
     */
    static String formatSceneScript(ComicDramaRepository.SceneGenerationSource scene) {
        StringBuilder header = new StringBuilder("【第").append(scene.sceneNumber()).append("场");
        if (StringUtils.hasText(scene.sceneTitle())) {
            header.append(" ").append(scene.sceneTitle().trim());
        }
        List<String> meta = new ArrayList<>();
        if (StringUtils.hasText(scene.locationName())) {
            meta.add("场景地点：" + scene.locationName().trim());
        }
        String spaceLabel = switch (scene.interiorExterior()) {
            case "interior" -> "内景";
            case "exterior" -> "外景";
            case "mixed" -> "内外景";
            default -> "";
        };
        if (!spaceLabel.isEmpty()) {
            meta.add(spaceLabel);
        }
        if (StringUtils.hasText(scene.timeDescription())) {
            meta.add(scene.timeDescription().trim());
        }
        if (!meta.isEmpty()) {
            header.append("（").append(String.join(" · ", meta)).append("）");
        }
        header.append("】\n").append(scene.bodyContent().trim());
        return header.toString();
    }

    /**
     * 构建仅供分镜 Agent 消费的增强脚本输入（辅助设定头硬裁剪 ≤2500 字，绝不写入 {@code source_script_excerpt}）。
     *
     * @param scene 结构化场次源数据
     * @return 带剧情与视觉参考头的完整拆镜输入
     */
    static String formatEnhancedAgentScript(ComicDramaRepository.SceneGenerationSource scene) {
        StringBuilder ref = new StringBuilder();
        if (StringUtils.hasText(scene.aspectRatio())) {
            ref.append("画幅比例：").append(scene.aspectRatio().trim()).append('\n');
        }
        List<String> worldParts = new ArrayList<>();
        if (StringUtils.hasText(scene.worldEra())) worldParts.add(clipText(scene.worldEra(), 80));
        if (StringUtils.hasText(scene.worldRegion())) worldParts.add(clipText(scene.worldRegion(), 80));
        if (StringUtils.hasText(scene.worldOverallTone())) worldParts.add(clipText(scene.worldOverallTone(), 120));
        if (!worldParts.isEmpty()) {
            ref.append("世界观基调：").append(clipText(String.join(" · ", worldParts), 300)).append('\n');
        }
        List<String> epParts = new ArrayList<>();
        if (StringUtils.hasText(scene.openingHook())) epParts.add("开场钩子：" + clipText(scene.openingHook(), 100));
        if (StringUtils.hasText(scene.climax())) epParts.add("高潮：" + clipText(scene.climax(), 100));
        if (StringUtils.hasText(scene.endingHook())) epParts.add("集尾钩子：" + clipText(scene.endingHook(), 100));
        if (!epParts.isEmpty()) {
            ref.append("本集关键节拍：").append(clipText(String.join("；", epParts), 320)).append('\n');
        }
        if (StringUtils.hasText(scene.sceneGoal())) {
            ref.append("本场意图：").append(clipText(scene.sceneGoal(), 200)).append('\n');
        }
        List<String> relationParts = new ArrayList<>();
        if (StringUtils.hasText(scene.previousRelation())) {
            relationParts.add("承接上场：" + clipText(scene.previousRelation(), 120));
        }
        if (StringUtils.hasText(scene.nextRelation())) {
            relationParts.add("引出下场：" + clipText(scene.nextRelation(), 120));
        }
        if (!relationParts.isEmpty()) {
            ref.append("场次衔接：").append(clipText(String.join("；", relationParts), 260)).append('\n');
        }
        if (StringUtils.hasText(scene.transitionDescription())) {
            ref.append("转场提示：").append(clipText(scene.transitionDescription(), 120)).append('\n');
        }
        List<String> locParts = new ArrayList<>();
        if (StringUtils.hasText(scene.locationWeather())) locParts.add("天气：" + clipText(scene.locationWeather(), 40));
        if (StringUtils.hasText(scene.locationAtmosphere())) locParts.add("氛围：" + clipText(scene.locationAtmosphere(), 100));
        if (StringUtils.hasText(scene.locationKeyObjects())) locParts.add("关键物件：" + clipText(scene.locationKeyObjects(), 80));
        if (!locParts.isEmpty()) {
            ref.append("场景视觉参考：").append(clipText(String.join("；", locParts), 240)).append('\n');
        }
        if (StringUtils.hasText(scene.characterBriefs())) {
            ref.append("出场人物外观参考：").append(clipText(scene.characterBriefs(), 900)).append('\n');
        }
        String cleanScript = formatSceneScript(scene);
        if (ref.isEmpty()) {
            return cleanScript;
        }
        String headerRef = clipText(ref.toString().trim(), 2_500);
        return "【剧情与视觉设定参考（仅供分镜规划，勿原样照抄为对白）】\n"
                + headerRef + "\n\n【本场剧本正文】\n" + cleanScript;
    }

    /**
     * 计算拆分作用域的内容指纹（SHA-256 前 32 位）：改本范围必变、改其他分集/无关人物不变。
     *
     * @param scopeType project / episode / scene
     * @param scopeId 目标分集或场次 ID
     * @param targetScenes 范围内的有序场次（须已填充出场人物 digestFragment）
     * @return 32 位十六进制指纹
     */
    static String computeScopeDigest(String scopeType, String scopeId,
                                     List<ComicDramaRepository.SceneGenerationSource> targetScenes) {
        StringBuilder sb = new StringBuilder();
        sb.append("scope=").append(trimToEmpty(scopeType)).append('|').append(trimToEmpty(scopeId)).append('\n');
        if (targetScenes != null) {
            for (ComicDramaRepository.SceneGenerationSource sc : targetScenes) {
                int effSec = effectiveEpisodeSeconds(sc);
                sb.append("ep=").append(trimToEmpty(sc.episodeId()))
                        .append('|').append(sc.episodeNumber())
                        .append('|').append(effSec)
                        .append('|').append(trimToEmpty(sc.openingHook()))
                        .append('|').append(trimToEmpty(sc.climax()))
                        .append('|').append(trimToEmpty(sc.endingHook())).append('\n');
                sb.append("sc=").append(trimToEmpty(sc.sceneId()))
                        .append('|').append(sc.sceneNumber())
                        .append('|').append(trimToEmpty(sc.sceneTitle()))
                        .append('|').append(trimToEmpty(sc.locationName()))
                        .append('|').append(trimToEmpty(sc.interiorExterior()))
                        .append('|').append(trimToEmpty(sc.timeDescription()))
                        .append('|').append(trimToEmpty(sc.sceneGoal()))
                        .append('|').append(trimToEmpty(sc.actionSummary()))
                        .append('|').append(trimToEmpty(sc.transitionDescription()))
                        .append('|').append(trimToEmpty(sc.previousRelation()))
                        .append('|').append(trimToEmpty(sc.nextRelation()))
                        .append('|').append(trimToEmpty(sc.locationAtmosphere()))
                        .append('|').append(trimToEmpty(sc.locationWeather()))
                        .append('|').append(trimToEmpty(sc.locationKeyObjects()))
                        .append('|').append(trimToEmpty(sc.visualStyle()))
                        .append('|').append(trimToEmpty(sc.aspectRatio()))
                        .append('|').append(trimToEmpty(sc.worldEra()))
                        .append('|').append(trimToEmpty(sc.worldRegion()))
                        .append('|').append(trimToEmpty(sc.worldOverallTone())).append('\n');
                sb.append("body=").append(trimToEmpty(sc.bodyContent())).append('\n');
                sb.append("chars=").append(trimToEmpty(sc.scopeDigestFragment())).append('\n');
            }
        }
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(sb.toString().getBytes(StandardCharsets.UTF_8))).substring(0, 32);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String clipText(String value, int maxChars) {
        String trimmed = trimToEmpty(value);
        return trimmed.length() <= maxChars ? trimmed : trimmed.substring(0, maxChars);
    }

    /**
     * 构建单个拆分片段的完整Agent指令，明确镜头数量与硬上限。
     *
     * @param targetShots 本片段目标镜头数
     * @param request 用户请求参数
     * @return 分镜Agent指令
     */
    private static String buildSegmentInstruction(int targetShots, ComicDramaDtos.GenerateShotDraftRequest request) {
        int hardCeiling = Math.min(StoryboardDtos.MAX_SHOT_COUNT, Math.max(targetShots + 2, (int) Math.ceil(targetShots * 1.3)));
        return "请将本段剧本拆分为约" + targetShots + "个镜头（最多不得超过" + hardCeiling + "个镜头），"
                + "把能在单镜头时长内演完的连续动作、对白和反应合并进同一镜头，只在叙事节拍切换或超出单镜头时长上限时才切下一镜"
                + buildCommonInstructionSuffix(request);
    }

    /** 构建节奏、单镜头时长与创作重点公共后缀。 */
    private static String buildCommonInstructionSuffix(ComicDramaDtos.GenerateShotDraftRequest request) {
        String rhythm = trimToEmpty(request.rhythm());
        return (rhythm.isEmpty() ? "" : "。节奏：" + rhythm)
                + "。单镜头时长：" + ComicDramaService.shotDurationInstruction(request.shotDuration())
                + (StringUtils.hasText(request.focus()) ? "。创作重点：" + request.focus().trim() : "");
    }

    /** 将整型数组转为不可变列表。 */
    private static List<Integer> toList(int[] values) {
        List<Integer> list = new ArrayList<>(values.length);
        for (int value : values) {
            list.add(value);
        }
        return List.copyOf(list);
    }

    /** 安全去除首尾空白。 */
    private static String trimToEmpty(String value) {
        return value == null ? "" : value.trim();
    }
}
