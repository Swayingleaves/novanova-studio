package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.StoryboardFontCatalog;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.retry.Retry;

/**
 * 漫剧生产工作台业务服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-21 11:00
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ComicDramaService {

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 漫剧生产仓储。 */
    private final ComicDramaRepository repository;

    /** 剧本业务服务，用于读取共享剧本与准备度。 */
    private final ScriptService scriptService;

    /** 既有分镜Agent服务。 */
    private final StoryboardAgentService storyboardAgentService;

    /** 既有AI任务服务。 */
    private final AiTaskService aiTaskService;

    /** 无限画布持久化服务，用于验证画布归属。 */
    private final PersistenceService persistenceService;

    /** 项目、素材与生成记录服务。 */
    private final ProjectAssetService projectAssetService;

    /** 响应式事务操作器。 */
    private final TransactionalOperator transactionalOperator;

    /** 应用配置，用于读取提示词合成并发度。 */
    private final NovanovaProperties properties;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 时间轴字幕与花字自动同步服务。 */
    private final ComicDramaTimelineSyncService timelineSyncService;

    /**
     * 分页查询当前用户漫剧项目。
     *
     * @param page 页码
     * @param pageSize 每页数量
     * @param keyword 搜索词
     * @return 当前用户项目分页结果
     */
    public Mono<ComicDramaDtos.ProjectListResponse> listProjects(int page, int pageSize, String keyword) {
        int normalizedPage = Math.max(page, 1);
        int normalizedPageSize = Math.min(Math.max(pageSize, 1), 100);
        return currentUserProvider.currentUserId().flatMap(userId -> Mono.zip(
                repository.listProjects(userId, text(keyword), (normalizedPage - 1) * normalizedPageSize, normalizedPageSize)
                        .concatMap(this::signedProjectSummary).collectList(),
                repository.countProjects(userId, text(keyword)),
                (projects, total) -> new ComicDramaDtos.ProjectListResponse(projects, total, normalizedPage, normalizedPageSize)));
    }

    /**
     * 批量删除当前用户的漫剧生产项目，共享剧本保留。
     *
     * @param projects 待删除项目及期望修订号
     * @return 已删除的项目ID
     */
    public Mono<List<String>> deleteProjects(List<ComicDramaDtos.ProjectDeletion> projects) {
        return currentUserProvider.currentUserId().flatMap(userId -> Flux.fromIterable(projects)
                .concatMap(project -> repository.listMediaPayloads(project.projectId(), null).collectList()
                        .map(payloads -> new ProjectMedia(project, payloads)))
                .collectList()
                .flatMap(entries -> {
                    List<String> storageKeys = MediaStorageKeys.fromPayloads(entries.stream()
                            .flatMap(entry -> entry.payloads().stream()).toList());
                    return transactionalOperator.transactional(Flux.fromIterable(entries)
                                    .concatMap(entry -> repository.deleteProject(userId, entry.project().projectId(), entry.project().expectedRevision())
                                            .switchIfEmpty(conflict()))
                                    .collectList())
                            .flatMap(deleted -> persistenceService.deleteMediaForUser(userId, storageKeys).thenReturn(deleted));
                })
                .doOnSuccess(deleted -> log.info("漫剧项目删除完成: userId={}, projectCount={}", userId, deleted.size())));
    }

    /**
     * 查询漫剧项目完整工作区。
     *
     * @param projectId 项目ID
     * @return 工作区聚合数据
     */
    public Mono<ComicDramaDtos.Workspace> getWorkspace(String projectId) {
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, projectId).flatMap(project -> {
            Mono<reactor.util.function.Tuple4<ComicDramaDtos.ProductionSettings, List<ComicDramaDtos.Asset>,
                    List<ComicDramaDtos.Shot>, List<ComicDramaDtos.ChangeImpact>>> core = Mono.zip(
                    repository.getSettings(projectId), repository.listAssets(projectId, "").collectList(),
                    repository.listShots(projectId, null, null).collectList(), repository.listImpacts(projectId).collectList());
            Mono<?>[] extraSources = {scriptService.getProject(projectId), getReadiness(projectId),
                    repository.listShotDrafts(projectId).collectList(), repository.listPromptVersions(projectId, null).collectList(),
                    syncMediaStatuses(userId, projectId, null, null),
                    repository.listVoiceTracks(projectId, null).collectList(), repository.listTimelineTexts(projectId).collectList(),
                    repository.listBatchTasks(projectId).collectList(),
                    repository.listCanvasBindings(projectId).collectList()};
            return Mono.zip(core, Mono.zip(values -> values, extraSources)).map(tuple -> {
                var values = tuple.getT2();
                ScriptDtos.ProjectDetail scriptProject = (ScriptDtos.ProjectDetail) values[0];
                ComicDramaDtos.Readiness readiness = (ComicDramaDtos.Readiness) values[1];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.ShotDraft> drafts = (List<ComicDramaDtos.ShotDraft>) values[2];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.PromptVersion> prompts = (List<ComicDramaDtos.PromptVersion>) values[3];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.MediaResult> media = (List<ComicDramaDtos.MediaResult>) values[4];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.VoiceTrack> voices = (List<ComicDramaDtos.VoiceTrack>) values[5];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.TimelineText> timelineTexts = (List<ComicDramaDtos.TimelineText>) values[6];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.BatchTask> batches = (List<ComicDramaDtos.BatchTask>) values[7];
                @SuppressWarnings("unchecked") List<ComicDramaDtos.CanvasBinding> bindings = (List<ComicDramaDtos.CanvasBinding>) values[8];
                var data = tuple.getT1();
                int readyAssets = (int) data.getT2().stream().filter(asset -> "active".equals(asset.usageStatus())).count();
                long completedShots = data.getT3().stream().filter(shot -> media.stream().anyMatch(item ->
                        "shot".equals(item.targetType()) && shot.id().equals(item.targetId())
                                && item.adopted() && "completed".equals(item.status()))).count();
                int pendingUpdates = (int) data.getT4().stream().filter(impact -> "pending".equals(impact.status())).count();
                int runningTasks = (int) media.stream().filter(item -> List.of("queued", "processing").contains(item.status())).count();
                ComicDramaDtos.ProductionProgress progress = new ComicDramaDtos.ProductionProgress(data.getT2().size(),
                        readyAssets, data.getT3().size(), (int) completedShots, pendingUpdates, runningTasks);
                int productionUnits = data.getT2().size() + data.getT3().size();
                int completionRate = productionUnits == 0 ? 0
                        : (readyAssets + (int) completedShots) * 100 / productionUnits;
                return new ComicDramaDtos.Workspace(projectId, projectId, scriptProject, data.getT1(), project.revision(),
                        completionRate, progress, readiness, data.getT2(), data.getT3(), drafts, prompts, media,
                        data.getT4(), voices, timelineTexts, project.textTrackCount(), batches, bindings);
            });
        }));
    }

    /**
     * 将当前用户已有剧本初始化为一对一漫剧生产项目。
     *
     * @param request 初始化请求
     * @return 初始化后的工作区
     */
    public Mono<ComicDramaDtos.Workspace> initializeProject(ComicDramaDtos.InitializeProjectRequest request) {
        String projectType = StringUtils.hasText(request.projectType()) ? request.projectType().trim() : "comicDrama";
        String visualStyle = text(request.visualStyle());
        String aspectRatio = StringUtils.hasText(request.aspectRatio()) ? request.aspectRatio().trim() : null;
        String orientation = aspectRatio == null ? null : deriveOrientation(aspectRatio);
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                repository.initializeProject(userId, request.scriptProjectId(), projectType,
                                visualStyle, aspectRatio, orientation)
                        .flatMap(created -> created
                                ? syncBaseAssetsFromScriptInternal(userId, request.scriptProjectId()).then()
                                : Mono.empty())
                        .then(requireProject(userId, request.scriptProjectId())))).then(getWorkspace(request.scriptProjectId()));
    }

    /**
     * 幂等从共享剧本补齐尚未承接的人物与场景基础资产（不覆盖已手改资产或已生图版本）。
     *
     * @param projectId 共享剧本项目ID
     * @return 最新工作区
     */
    public Mono<ComicDramaDtos.Workspace> syncAssetsFromScript(String projectId) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> transactionalOperator.transactional(
                        requireProject(userId, projectId)
                                .then(syncBaseAssetsFromScriptInternal(userId, projectId))))
                .then(getWorkspace(projectId));
    }

    /** 三段幂等资产继承：已有 source_entity_id 跳过；同名未绑定仅补绑；均不存在则插入资产+默认外观版本。 */
    private Mono<Integer> syncBaseAssetsFromScriptInternal(Long userId, String projectId) {
        return Mono.zip(
                scriptService.getProject(projectId),
                repository.listAssets(projectId, null).collectList()
        ).flatMap(tuple -> {
            ScriptDtos.ProjectDetail script = tuple.getT1();
            List<ComicDramaDtos.Asset> existing = tuple.getT2();
            Map<String, ComicDramaDtos.Asset> byEntity = new LinkedHashMap<>();
            Map<String, ComicDramaDtos.Asset> unboundByName = new LinkedHashMap<>();
            for (ComicDramaDtos.Asset asset : existing) {
                if (StringUtils.hasText(asset.sourceEntityId())) {
                    byEntity.putIfAbsent(asset.assetType() + "\u0000" + asset.sourceEntityId(), asset);
                } else {
                    unboundByName.putIfAbsent(asset.assetType() + "\u0000" + asset.name().trim().toLowerCase(java.util.Locale.ROOT), asset);
                }
            }
            List<Mono<Integer>> ops = new ArrayList<>();
            for (ScriptDtos.Character ch : script.characters() == null ? List.<ScriptDtos.Character>of() : script.characters()) {
                if (!StringUtils.hasText(ch.name())) continue;
                String entityKey = "character\u0000" + ch.id();
                if (byEntity.containsKey(entityKey)) continue;
                String nameKey = "character\u0000" + ch.name().trim().toLowerCase(java.util.Locale.ROOT);
                ComicDramaDtos.Asset unbound = unboundByName.get(nameKey);
                if (unbound != null) {
                    ops.add(repository.bindAssetSourceEntity(projectId, unbound.id(), ch.id()).thenReturn(0));
                    continue;
                }
                String desc = buildCharacterVisualDescription(ch, "");
                JSONObject voicePref = buildCharacterVoicePreference(ch);
                String assetId = id();
                ComicDramaDtos.Asset asset = new ComicDramaDtos.Asset(assetId, "character", ch.id(), ch.name().trim(),
                        desc, voicePref, "active", 0, null, null);
                ops.add(repository.insertBaseAssetFromScript(projectId, asset)
                        .flatMap(rows -> rows != null && rows > 0
                                ? repository.createShotDraftAssetVersion(new ComicDramaDtos.AssetVersion(
                                        id(), assetId, "默认外观", "default", desc, List.of(),
                                        JSONObject.of("source", "scriptSync"), "active", 0, null, null))
                                        .thenReturn(1)
                                : Mono.just(0)));
            }
            for (ScriptDtos.Location loc : script.locations() == null ? List.<ScriptDtos.Location>of() : script.locations()) {
                if (!StringUtils.hasText(loc.name())) continue;
                String entityKey = "scene\u0000" + loc.id();
                if (byEntity.containsKey(entityKey)) continue;
                String nameKey = "scene\u0000" + loc.name().trim().toLowerCase(java.util.Locale.ROOT);
                ComicDramaDtos.Asset unbound = unboundByName.get(nameKey);
                if (unbound != null) {
                    ops.add(repository.bindAssetSourceEntity(projectId, unbound.id(), loc.id()).thenReturn(0));
                    continue;
                }
                String desc = buildLocationVisualDescription(loc, "");
                String assetId = id();
                ComicDramaDtos.Asset asset = new ComicDramaDtos.Asset(assetId, "scene", loc.id(), loc.name().trim(),
                        desc, new JSONObject(), "active", 0, null, null);
                ops.add(repository.insertBaseAssetFromScript(projectId, asset)
                        .flatMap(rows -> rows != null && rows > 0
                                ? repository.createShotDraftAssetVersion(new ComicDramaDtos.AssetVersion(
                                        id(), assetId, "默认外观", "default", desc, List.of(),
                                        JSONObject.of("source", "scriptSync"), "active", 0, null, null))
                                        .thenReturn(1)
                                : Mono.just(0)));
            }
            return Flux.fromIterable(ops).concatMap(op -> op).reduce(0, Integer::sum);
        }).doOnSuccess(count -> log.info("剧本基础资产幂等承接完成: projectId={}, userId={}, createdCount={}", projectId, userId, count));
    }

    /** 根据画幅比例推导方向枚举。 */
    static String deriveOrientation(String aspectRatio) {
        if (!StringUtils.hasText(aspectRatio)) {
            return "portrait";
        }
        String[] parts = aspectRatio.trim().split(":");
        if (parts.length == 2) {
            try {
                double w = Double.parseDouble(parts[0]);
                double h = Double.parseDouble(parts[1]);
                if (w > h) return "landscape";
                if (w < h) return "portrait";
                return "square";
            } catch (NumberFormatException ignored) {
                return "portrait";
            }
        }
        return "portrait";
    }

    /** 拼装剧本角色可视化外观描述（性别强前置，补充外貌/年龄/职业/习惯，不含无关背景故事）。 */
    static String buildCharacterVisualDescription(ScriptDtos.Character character, String agentFallback) {
        if (character == null) {
            return text(agentFallback);
        }
        List<String> parts = new ArrayList<>();
        String genderLabel = ScriptDtos.Character.genderVisualLabel(character.gender());
        if (StringUtils.hasText(genderLabel)) {
            parts.add("性别特征：" + genderLabel);
        }
        String appearance = text(character.appearanceDescription());
        if (StringUtils.hasText(appearance)) {
            parts.add(appearance);
        }
        if (StringUtils.hasText(character.age())) {
            parts.add("年龄：" + character.age().trim());
        }
        if (StringUtils.hasText(character.occupation())) {
            parts.add("职业：" + character.occupation().trim());
        }
        if (StringUtils.hasText(character.habits())) {
            parts.add("习惯动作：" + character.habits().trim());
        }
        if (parts.isEmpty()) {
            return text(agentFallback);
        }
        String base = String.join("；", parts);
        if (!StringUtils.hasText(appearance) && StringUtils.hasText(agentFallback)) {
            return base + "；" + agentFallback.trim();
        }
        return base;
    }

    /** 拼装剧本角色默认声线配置（供配音与分镜提示词消费；无性别不误加男女声）。 */
    static JSONObject buildCharacterVoicePreference(ScriptDtos.Character character) {
        JSONObject pref = new JSONObject();
        if (character == null) {
            return pref;
        }
        List<String> voiceParts = new ArrayList<>();
        String genderVoice = ScriptDtos.Character.genderVoiceLabel(character.gender());
        if (StringUtils.hasText(genderVoice)) {
            voiceParts.add("性别：" + genderVoice);
        }
        if (StringUtils.hasText(character.age())) {
            voiceParts.add("年龄：" + character.age().trim());
        }
        if (StringUtils.hasText(character.speechStyle())) {
            voiceParts.add("说话风格：" + character.speechStyle().trim());
        }
        if (!voiceParts.isEmpty()) {
            pref.put("voiceDescription", String.join("；", voiceParts));
        }
        return pref;
    }

    /** 拼装剧本场景可视化描述（空间用途 + 默认时段 + 天气 + 氛围 + 关键物件）。 */
    static String buildLocationVisualDescription(ScriptDtos.Location location, String agentFallback) {
        if (location == null) {
            return text(agentFallback);
        }
        List<String> parts = new ArrayList<>();
        if (StringUtils.hasText(location.spacePurpose())) parts.add(location.spacePurpose().trim());
        if (StringUtils.hasText(location.defaultTime())) parts.add("时段：" + location.defaultTime().trim());
        if (StringUtils.hasText(location.weather())) parts.add("天气：" + location.weather().trim());
        if (StringUtils.hasText(location.atmosphere())) parts.add("氛围：" + location.atmosphere().trim());
        if (StringUtils.hasText(location.keyObjects())) parts.add("关键物件：" + location.keyObjects().trim());
        if (parts.isEmpty()) {
            return text(agentFallback);
        }
        String joined = String.join("；", parts);
        if (parts.size() == 1 && joined.length() <= 10 && StringUtils.hasText(agentFallback)) {
            return joined + "；" + agentFallback.trim();
        }
        return joined;
    }

    /**
     * 使用项目乐观锁更新生产设置。
     *
     * @param request 设置更新请求
     * @return 最新项目修订信息
     */
    public Mono<ComicDramaDtos.MutationResult> updateSettings(ComicDramaDtos.UpdateSettingsRequest request) {
        return mutate(request.projectId(), request.expectedRevision(),
                repository.updateSettings(request.projectId(), request.settings()));
    }

    /**
     * 查询项目视觉资产。
     *
     * @param request 资产列表请求
     * @return 视觉资产列表
     */
    public Mono<List<ComicDramaDtos.Asset>> listAssets(ComicDramaDtos.ListAssetsRequest request) {
        return withProject(request.projectId(), () -> repository.listAssets(request.projectId(), text(request.assetType())).collectList());
    }

    /**
     * 新增或更新视觉资产。
     *
     * @param request 保存请求
     * @return 保存后的资产
     */
    public Mono<ComicDramaDtos.Asset> saveAsset(ComicDramaDtos.SaveAssetRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.validateAssetSourceReference(request.projectId(), request.asset()))
                        .flatMap(valid -> valid ? Mono.empty() : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                "视觉资产来源人物、地点或场次不属于当前共享剧本")))
                        .then(repository.saveAsset(request.projectId(), request.asset())
                                .switchIfEmpty(conflict())
                                .then(ensurePrimaryAssetVersion(request.projectId(), request.asset())))
                        .then(repository.markUpstreamChanges(request.projectId(), "asset", List.of(request.asset().id()), "视觉资产发生变化"))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.refreshProjectProductionStatus(request.projectId()))
                        .then(repository.getAsset(request.projectId(), request.asset().id()))));
    }

    /**
     * 单资产模式下确保资产存在唯一非归档主载体，并强制同步最新主资产描述，避免 0 版本不可生图与改描述不生效。
     */
    private Mono<ComicDramaDtos.AssetVersion> ensurePrimaryAssetVersion(String projectId, ComicDramaDtos.Asset asset) {
        return repository.listPreferredReusableAssetVersions(projectId, List.of(asset.id()))
                .next()
                .flatMap(primary -> repository.syncPrimaryAssetVersionDescription(
                                projectId, asset.id(), primary.id(), asset.description())
                        .thenReturn(withFallbackDescription(
                                new ComicDramaDtos.AssetVersion(primary.id(), primary.assetId(), primary.versionName(),
                                        primary.variantType(), asset.description(), primary.referenceMedia(),
                                        primary.attributes(), primary.status(), primary.revision(),
                                        primary.createdAt(), primary.updatedAt()),
                                asset.description())))
                .switchIfEmpty(Mono.defer(() -> {
                    ComicDramaDtos.AssetVersion created = new ComicDramaDtos.AssetVersion(
                            id(), asset.id(), "默认外观", "default", text(asset.description()),
                            List.of(), JSONObject.of("source", "autoPrimary"), "active", 0, null, null);
                    return repository.createShotDraftAssetVersion(created).thenReturn(created);
                }));
    }

    /**
     * 查询视觉资产历史版本（保留各版本独立外观描述，仅空描述回退展示主资产描述）。
     *
     * @param request 版本列表请求
     * @return 资产版本列表
     */
    public Mono<List<ComicDramaDtos.AssetVersion>> listAssetVersions(ComicDramaDtos.ListAssetVersionsRequest request) {
        return withProject(request.projectId(), () -> Mono.zip(
                        repository.getAsset(request.projectId(), request.assetId()).switchIfEmpty(notFound("视觉资产不存在")),
                        repository.listAssetVersions(request.projectId(), request.assetId()).collectList()))
                .flatMap(tuple -> Flux.fromIterable(tuple.getT2())
                        .concatMap(version -> signedAssetVersion(withFallbackDescription(version, tuple.getT1().description())))
                        .collectList());
    }

    /** 按版本标识批量查询当前项目内的资产版本。 */
    public Mono<List<ComicDramaDtos.AssetVersion>> listAssetVersionsByIds(ComicDramaDtos.ListAssetVersionsByIdsRequest request) {
        List<String> versionIds = request.versionIds().stream().distinct().toList();
        return withProject(request.projectId(), () -> repository.listAssetVersionsByIds(request.projectId(), versionIds).collectList())
                .flatMap(versions -> Flux.fromIterable(versions).concatMap(this::signedAssetVersion).collectList());
    }

    /**
     * 新增或更新视觉资产版本（解锁独立外观描述：非空时独立保留，仅空描述继承主资产基准描述）。
     *
     * @param request 保存版本请求
     * @return 保存后的资产版本
     */
    public Mono<ComicDramaDtos.AssetVersion> saveAssetVersion(ComicDramaDtos.SaveAssetVersionRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.getAsset(request.projectId(), request.version().assetId()).switchIfEmpty(notFound("视觉资产不存在")))
                        .flatMap(asset -> repository.getAssetVersion(request.projectId(), request.version().id())
                                .switchIfEmpty(repository.listPreferredReusableAssetVersions(request.projectId(), List.of(asset.id())).next())
                                .map(existing -> new ComicDramaDtos.AssetVersion(
                                        existing.id(), asset.id(), existing.versionName(), existing.variantType(),
                                        StringUtils.hasText(request.version().appearanceDescription())
                                                ? request.version().appearanceDescription().trim()
                                                : text(asset.description()),
                                        request.version().referenceMedia(),
                                        request.version().attributes() == null || request.version().attributes().isEmpty()
                                                ? existing.attributes() : request.version().attributes(),
                                        "archived".equals(request.version().status()) ? existing.status() : request.version().status(),
                                        existing.revision(), existing.createdAt(), existing.updatedAt()))
                                .defaultIfEmpty(withFallbackDescription(request.version(), asset.description())))
                        .flatMap(targetVersion -> repository.saveAssetVersion(targetVersion)
                                .switchIfEmpty(conflict())
                                .thenReturn(targetVersion.id()))
                .flatMap(savedId -> repository.markUpstreamChanges(request.projectId(), "assetVersion", List.of(savedId), "视觉资产发生变化")
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.getAssetVersion(request.projectId(), savedId)))).flatMap(this::signedAssetVersion));
    }

    /**
     * 仅在版本自身外观描述为空时回退使用主资产描述，支持不同换装/战损变体拥有独立提示词。
     */
    private ComicDramaDtos.AssetVersion withFallbackDescription(ComicDramaDtos.AssetVersion version, String fallbackDescription) {
        String effective = StringUtils.hasText(version.appearanceDescription())
                ? version.appearanceDescription().trim()
                : text(fallbackDescription);
        return new ComicDramaDtos.AssetVersion(version.id(), version.assetId(), version.versionName(), version.variantType(),
                effective, version.referenceMedia(), version.attributes(), version.status(), version.revision(),
                version.createdAt(), version.updatedAt());
    }

    /** 计算资产版本生图与提示词快照统一采用的有效外观描述。 */
    static String effectiveAppearanceDescription(ComicDramaDtos.Asset asset, ComicDramaDtos.AssetVersion version) {
        if (version != null && StringUtils.hasText(version.appearanceDescription())) {
            return version.appearanceDescription().trim();
        }
        return asset == null ? "" : text(asset.description());
    }

    /**
     * 查询共享剧本的生产准备度。
     *
     * @param projectId 项目ID
     * @return 不修改剧本的准备度检查结果
     */
    public Mono<ComicDramaDtos.Readiness> getReadiness(String projectId) {
        return withProject(projectId, () -> scriptService.getProductionReadiness(projectId).map(readiness ->
                new ComicDramaDtos.Readiness(readiness.projectId(), readiness.ready(), readiness.items().stream()
                        .map(item -> new ComicDramaDtos.ReadinessItem(item.key(), item.status(), item.title(),
                                item.description(), item.targetSection())).toList())));
    }

    /**
     * 复用分镜Agent生成待确认镜头草稿；拆分整集时按场次并发拆分并自动合并资产与场次归属。
     *
     * @param request 自动拆镜头请求
     * @return 已持久化草稿
     */
    public Mono<ComicDramaDtos.ShotDraft> generateShotDraft(ComicDramaDtos.GenerateShotDraftRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "生成镜头草稿前必须明确确认费用"));
        }
        String episodeId = StringUtils.hasText(request.episodeId()) ? request.episodeId().trim() : null;
        String sceneId = StringUtils.hasText(request.sceneId()) ? request.sceneId().trim() : null;
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId()).flatMap(project ->
                repository.validateShotSourceReferences(request.projectId(), episodeId, sceneId)
                        .flatMap(valid -> valid ? Mono.empty() : notFound("未找到可拆分的剧本范围"))
                        .then(loadEnrichedShotScenes(repository, request.projectId(), episodeId, sceneId))
                        .flatMap(scenes -> {
                            ComicDramaShotBreakdownPlanner.BreakdownPlan plan;
                            try {
                                plan = ComicDramaShotBreakdownPlanner.buildPlan(scenes, request);
                            } catch (BusinessException exception) {
                                return Mono.error(exception);
                            }
                            List<StoryboardDtos.GenerateStoryboardRequest> agentRequests = plan.segments().stream()
                                    .map(ComicDramaShotBreakdownPlanner.SegmentPlan::agentRequest)
                                    .toList();
                            log.info("开始生成漫剧镜头草稿: projectId={}, scopeType={}, segmentCount={}, shotDuration={}",
                                    request.projectId(), scopeType(request), agentRequests.size(), request.shotDuration());
                            return storyboardAgentService.generateStoryboardSegments(agentRequests, request.model())
                                    .flatMap(result -> {
                                        JSONObject data = ComicDramaShotBreakdownPlanner.mergeSegmentResults(
                                                plan, result, request.shotDuration());
                                        ComicDramaDtos.ShotDraft draft = new ComicDramaDtos.ShotDraft(id(), request.projectId(),
                                                scopeType(request), scopeId(request), project.revision(), plan.scriptRevision(),
                                                plan.scopeDigest(), plan.summaryInstruction(), request.model(), data,
                                                result.chargedCredits(), "pending", OffsetDateTime.now(), null);
                                        return repository.createShotDraft(userId, draft).thenReturn(draft);
                                    });
                        })));
    }

    /** 独立批量加载出场人物视觉摘要并装配进场次源数据，严禁与 script_blocks 直接 JOIN 防笛卡尔积。 */
    static Mono<List<ComicDramaRepository.SceneGenerationSource>> loadEnrichedShotScenes(
            ComicDramaRepository repository, String projectId, String episodeId, String sceneId) {
        return repository.listShotGenerationScenes(projectId, episodeId, sceneId).collectList()
                .flatMap(scenes -> {
                    if (scenes.isEmpty()) {
                        return Mono.just(scenes);
                    }
                    List<String> sceneIds = scenes.stream().map(ComicDramaRepository.SceneGenerationSource::sceneId).toList();
                    return repository.listSceneCharactersForScenes(projectId, sceneIds).collectList()
                            .map(briefs -> {
                                Map<String, List<ComicDramaRepository.SceneCharacterBrief>> byScene = new LinkedHashMap<>();
                                for (ComicDramaRepository.SceneCharacterBrief brief : briefs) {
                                    byScene.computeIfAbsent(brief.sceneId(), ignored -> new ArrayList<>()).add(brief);
                                }
                                List<ComicDramaRepository.SceneGenerationSource> enriched = new ArrayList<>(scenes.size());
                                for (ComicDramaRepository.SceneGenerationSource scene : scenes) {
                                    List<ComicDramaRepository.SceneCharacterBrief> list = byScene.getOrDefault(scene.sceneId(), List.of());
                                    if (list.isEmpty()) {
                                        enriched.add(scene);
                                        continue;
                                    }
                                    String readable = list.stream().limit(8).map(b -> {
                                        String genderLabel = ScriptDtos.Character.genderVisualLabel(b.gender());
                                        String app = text(b.appearanceDescription());
                                        if (app.length() > 150) app = app.substring(0, 150);
                                        List<String> meta = new ArrayList<>();
                                        if (StringUtils.hasText(genderLabel)) meta.add(genderLabel);
                                        if (StringUtils.hasText(app)) meta.add(app);
                                        return meta.isEmpty() ? b.name() : b.name() + "（" + String.join("；", meta) + "）";
                                    }).collect(java.util.stream.Collectors.joining("；"));
                                    String digestFrag = list.stream()
                                            .map(b -> b.characterId() + "|" + b.name() + "|" + ScriptDtos.Character.normalizeGender(b.gender())
                                                    + "|" + text(b.appearanceDescription()))
                                            .collect(java.util.stream.Collectors.joining(";"));
                                    enriched.add(scene.withCharacters(readable, digestFrag));
                                }
                                return enriched;
                            });
                });
    }

    /** 计算指定草稿当前对应的最新作用域内容指纹。 */
    private Mono<String> computeCurrentScopeDigest(ComicDramaDtos.ShotDraft draft) {
        String episodeId = "episode".equals(draft.scopeType()) ? draft.scopeId() : null;
        String sceneId = "scene".equals(draft.scopeType()) ? draft.scopeId() : null;
        return loadEnrichedShotScenes(repository, draft.projectId(), episodeId, sceneId)
                .map(scenes -> {
                    List<ComicDramaRepository.SceneGenerationSource> target = "scene".equals(draft.scopeType())
                            ? scenes.stream().filter(sc -> sc.sceneId().equals(draft.scopeId())).toList()
                            : scenes.stream().filter(sc -> StringUtils.hasText(sc.bodyContent())).toList();
                    return ComicDramaShotBreakdownPlanner.computeScopeDigest(
                            draft.scopeType(), draft.scopeId(), target);
                });
    }

    /**
     * 确认镜头草稿并按草稿拆分范围（项目、分集或场次）覆盖替换原有镜头，保留范围外的其他镜头并连续重排镜号。
     *
     * @param request 草稿确认请求
     * @return 最新项目修订信息
     */
    public Mono<ComicDramaDtos.MutationResult> confirmShotDraft(ComicDramaDtos.ConfirmShotDraftRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                .then(repository.getPendingShotDraft(userId, request.projectId(), request.draftId()).switchIfEmpty(notFound("待确认镜头草稿不存在")))
                .flatMap(draft -> scriptService.getProject(request.projectId())
                        .zipWith(computeCurrentScopeDigest(draft))
                        .flatMap(pair -> {
                            ScriptDtos.ProjectDetail scriptProject = pair.getT1();
                            String currentDigest = pair.getT2();
                            // 优先按作用域内容指纹判定是否过期，避免编辑其他分集误杀当前草稿；历史空指纹回退修订号校验。
                            boolean stale = StringUtils.hasText(draft.baseScopeDigest())
                                    ? !draft.baseScopeDigest().equals(currentDigest)
                                    : draft.baseScriptRevision() != scriptProject.revision();
                            if (stale) {
                                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT,
                                        "镜头草稿生成后当前范围剧本或视觉设定已变化，请重新生成镜头草稿"));
                            }
                    return repository.listShots(request.projectId(), null, null).collectList().flatMap(existing -> {
                        StoryboardDtos.GenerateStoryboardResponse response = draft.draftData()
                                .toJavaObject(StoryboardDtos.GenerateStoryboardResponse.class);
                        var distinctOrigins = ComicDramaShotBreakdownPlanner.distinctSourceReferences(
                                draft.draftData(), response.shots());
                        ComicDramaShotBreakdownPlanner.ReplacementPlan replacementPlan =
                                ComicDramaShotBreakdownPlanner.planReplacement(draft, existing, scriptProject.episodes());
                        return buildDraftAssetPlans(request.projectId(), request.draftId(), scriptProject, response)
                                .flatMap(assetPlans -> Flux.fromIterable(distinctOrigins)
                                        .concatMap(origin -> repository.validateShotSourceReferences(request.projectId(),
                                                origin.getKey().isEmpty() ? null : origin.getKey(),
                                                origin.getValue().isEmpty() ? null : origin.getValue()))
                                        .all(Boolean::booleanValue)
                                        .flatMap(valid -> valid ? Mono.empty()
                                                : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                                        "镜头草稿的来源分集或场次不属于当前项目")))
                                        .then(Mono.defer(() -> {
                                            int insertOffset = replacementPlan.keptBefore().size();
                                            List<ComicDramaDtos.Shot> createdShots = new ArrayList<>(response.shots().size());
                                            for (int index = 0; index < response.shots().size(); index++) {
                                                StoryboardDtos.StoryboardShot source = response.shots().get(index);
                                                ComicDramaShotBreakdownPlanner.ShotSourceOrigin origin =
                                                        ComicDramaShotBreakdownPlanner.resolveShotOrigin(draft.draftData(), source.id());
                                                List<String> assetVersionIds = source.assetIds().stream()
                                                        .map(assetId -> assetPlans.get(assetId).version().id()).toList();
                                                createdShots.add(new ComicDramaDtos.Shot(id(),
                                                        origin.episodeId().isEmpty() ? null : origin.episodeId(),
                                                        origin.sceneId().isEmpty() ? null : origin.sceneId(),
                                                        origin.scriptExcerpt(),
                                                        insertOffset + index + 1, insertOffset + index,
                                                        BigDecimal.valueOf(source.durationSeconds()), source.shotSize(), "",
                                                        source.visualDescription(), "", source.cameraMovement(), source.lightingAtmosphere(),
                                                        source.dialogueVoiceover(), source.soundEffect(), "", false, "draft",
                                                        assetVersionIds, 0, null, null,
                                                        source.screenTextCallout() == null ? "" : source.screenTextCallout().trim()));
                                            }
                                            List<String> orderedShotIds = new ArrayList<>(
                                                    replacementPlan.keptBefore().size() + createdShots.size() + replacementPlan.keptAfter().size());
                                            replacementPlan.keptBefore().forEach(shot -> orderedShotIds.add(shot.id()));
                                            createdShots.forEach(shot -> orderedShotIds.add(shot.id()));
                                            replacementPlan.keptAfter().forEach(shot -> orderedShotIds.add(shot.id()));
                                            boolean hasKeptShots = !replacementPlan.keptBefore().isEmpty()
                                                    || !replacementPlan.keptAfter().isEmpty();

                                            return repository.listMediaPayloads(request.projectId(), replacementPlan.replacedShotIds()).collectList()
                                                    .flatMap(payloads -> transactionalOperator.transactional(
                                                    persistDraftAssets(request.projectId(), assetPlans.values())
                                                            .then(repository.deleteShotsForReplacement(
                                                                    request.projectId(), replacementPlan.replacedShotIds()))
                                                            .thenMany(Flux.fromIterable(createdShots))
                                                            .concatMap(shot -> repository.saveShot(request.projectId(), shot)
                                                                    .switchIfEmpty(conflict())
                                                                    .then(repository.replaceShotAssetVersions(
                                                                            request.projectId(), shot.id(), shot.assetVersionIds()))
                                                                    .flatMap(inserted -> inserted == shot.assetVersionIds().size()
                                                                            ? Mono.empty() : conflict()))
                                                            .then(hasKeptShots
                                                                    ? repository.reorderShots(request.projectId(), orderedShotIds)
                                                                    : Mono.empty())
                                                            .then(timelineSyncService.syncInTransaction(request.projectId(), null, false, Map.of()))
                                                            .then(repository.confirmShotDraft(request.projectId(), request.draftId())
                                                                    .flatMap(count -> count == 1 ? Mono.empty() : conflict()))
                                                            .then(advance(userId, request.projectId(), request.expectedRevision()))
                                                            .then(repository.refreshProjectProductionStatus(request.projectId()))
                                                            .then(requireProject(userId, request.projectId())).map(this::mutationResult))
                                                    .flatMap(result -> persistenceService.deleteMediaForUser(userId,
                                                            MediaStorageKeys.fromPayloads(payloads)).thenReturn(result)));
                                        })));
                    });
                })));
    }

    /** 保存用户编辑后的待确认镜头草稿（按作用域内容指纹防并发覆盖）。 */
    public Mono<ComicDramaDtos.ShotDraft> updateShotDraft(ComicDramaDtos.UpdateShotDraftRequest request) {
        StoryboardDtos.GenerateStoryboardResponse draft = request.draftData()
                .toJavaObject(StoryboardDtos.GenerateStoryboardResponse.class);
        if (draft == null || draft.shots() == null || draft.shots().isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿至少需要保留一个镜头"));
        }
        validateDraftAssetReferences(draft);
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.getPendingShotDraft(userId, request.projectId(), request.draftId())
                                .switchIfEmpty(notFound("待确认镜头草稿不存在")))
                        .flatMap(existingDraft -> computeCurrentScopeDigest(existingDraft)
                                .flatMap(currentDigest -> {
                                    if (StringUtils.hasText(existingDraft.baseScopeDigest())
                                            && !existingDraft.baseScopeDigest().equals(currentDigest)) {
                                        return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT,
                                                "镜头草稿对应范围的剧本已变化，请重新生成镜头草稿"));
                                    }
                                    return repository.updateShotDraft(request.projectId(), request.draftId(),
                                            request.expectedRevision(), request.draftData());
                                }))
                        .flatMap(rows -> rows == 1 ? Mono.empty() : conflict())
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.getPendingShotDraft(userId, request.projectId(), request.draftId()))));
    }

    /** 放弃待确认镜头草稿并保留历史记录。 */
    public Mono<ComicDramaDtos.MutationResult> discardShotDraft(ComicDramaDtos.DiscardShotDraftRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.discardShotDraft(request.projectId(), request.draftId(), request.expectedRevision()))
                        .flatMap(rows -> rows == 1 ? Mono.empty() : conflict())
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(requireProject(userId, request.projectId())).map(this::mutationResult)));
    }

    /** 查询正式镜头清单。 */
    public Mono<List<ComicDramaDtos.Shot>> listShots(ComicDramaDtos.ListShotsRequest request) {
        return withProject(request.projectId(), () -> repository.listShots(request.projectId(), request.episodeId(), request.sceneId()).collectList());
    }

    /** 保存一个正式镜头及其资产版本引用。 */
    public Mono<ComicDramaDtos.Shot> saveShot(ComicDramaDtos.SaveShotRequest request) {
        if (request.shot().assetVersionIds().stream().distinct().count() != request.shot().assetVersionIds().size()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "镜头资产版本引用不能重复"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.validateShotSourceReferences(request.projectId(), request.shot()))
                        .flatMap(valid -> valid ? Mono.empty() : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                "镜头来源分集或场次不属于当前项目")))
                        .then(repository.getShot(request.projectId(), request.shot().id())
                                .map(Optional::of)
                                .defaultIfEmpty(Optional.empty()))
                        .flatMap(existingShot -> repository.saveShot(request.projectId(), request.shot()).switchIfEmpty(conflict())
                                .then(repository.replaceShotAssetVersions(request.projectId(), request.shot().id(), request.shot().assetVersionIds()))
                                .flatMap(inserted -> inserted == request.shot().assetVersionIds().size()
                                        ? Mono.empty()
                                        : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "资产版本不存在或不属于当前项目")))
                                .then(syncAdoptedPromptSubtitlesIfNeeded(request.projectId(), existingShot.orElse(null), request.shot()))
                                .then(advance(userId, request.projectId(), request.expectedRevision()))
                                .then(repository.refreshProjectProductionStatus(request.projectId()))
                                .then(repository.getShot(request.projectId(), request.shot().id())))));
    }

    /**
     * 当镜头的「生成字幕」开关切换，或开启字幕后修改对白时，自动同步已有最终视频提示词中的字幕说明。
     *
     * @param projectId 漫剧项目标识
     * @param previousShot 保存前的镜头（新建时为 null）
     * @param updatedShot 保存后的镜头
     * @return 完成同步的信号
     */
    private Mono<Void> syncAdoptedPromptSubtitlesIfNeeded(String projectId, ComicDramaDtos.Shot previousShot,
                                                          ComicDramaDtos.Shot updatedShot) {
        if (previousShot == null) {
            return Mono.empty();
        }
        boolean subtitleFlagChanged = previousShot.includeSubtitles() != updatedShot.includeSubtitles();
        boolean dialogueChangedWhileEnabled = updatedShot.includeSubtitles()
                && !Objects.equals(text(previousShot.dialogueVoiceover()), text(updatedShot.dialogueVoiceover()));
        if (!subtitleFlagChanged && !dialogueChangedWhileEnabled) {
            return Mono.empty();
        }
        return repository.getLatestPrompt(projectId, updatedShot.id())
                .flatMap(latest -> {
                    String currentBody = ComicDramaPromptReferences.body(latest);
                    String syncedBody = syncSubtitleInFinalPrompt(currentBody, updatedShot);
                    if (!StringUtils.hasText(syncedBody) || syncedBody.equals(currentBody)) {
                        return Mono.empty();
                    }
                    return repository.nextPromptVersion(projectId, updatedShot.id())
                            .flatMap(nextVersion -> {
                                JSONObject snapshot = latest.sourceSnapshot() == null
                                        ? new JSONObject() : new JSONObject(latest.sourceSnapshot());
                                snapshot.put("promptBody", syncedBody);
                                snapshot.put("includeSubtitles", updatedShot.includeSubtitles());
                                snapshot.put("dialogueVoiceover", updatedShot.dialogueVoiceover());
                                ComicDramaDtos.PromptVersion syncedPrompt = new ComicDramaDtos.PromptVersion(
                                        id(), updatedShot.id(), nextVersion, "manual",
                                        ComicDramaPromptReferences.fullPrompt(snapshot), snapshot,
                                        "", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
                                return repository.createPromptVersion(projectId, syncedPrompt);
                            });
                })
                .then();
    }

    /** 调整全部镜头排序。 */
    public Mono<ComicDramaDtos.MutationResult> reorderShots(ComicDramaDtos.ReorderShotsRequest request) {
        return withProject(request.projectId(), () -> repository.listShots(request.projectId(), null, null).collectList())
                .flatMap(shots -> {
                    List<String> existingIds = shots.stream().map(ComicDramaDtos.Shot::id).toList();
                    if (request.shotIds().size() != existingIds.size() || !existingIds.containsAll(request.shotIds())
                            || request.shotIds().stream().distinct().count() != request.shotIds().size()) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "镜头排序必须包含项目全部且不重复的镜头标识"));
                    }
                    return mutate(request.projectId(), request.expectedRevision(), repository.reorderShots(request.projectId(), request.shotIds()));
                });
    }

    /** 删除用户已二次确认的镜头。 */
    public Mono<ComicDramaDtos.MutationResult> deleteShot(ComicDramaDtos.DeleteShotRequest request) {
        if (!request.confirm()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "删除镜头前必须先查询影响范围并明确确认"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.listMediaPayloads(request.projectId(), List.of(request.shotId())).collectList()
                .flatMap(payloads -> mutate(request.projectId(), request.expectedRevision(),
                        repository.deleteShotMediaResults(request.projectId(), request.shotId())
                                .then(repository.deleteShot(request.projectId(), request.shotId()))
                                .flatMap(rows -> rows > 0 ? Mono.empty() : notFound("镜头不存在")))
                        .flatMap(result -> persistenceService.deleteMediaForUser(userId, MediaStorageKeys.fromPayloads(payloads)).thenReturn(result))));
    }

    /** 查询镜头删除影响范围，供二次确认弹窗展示。 */
    public Mono<ComicDramaDtos.ShotDeleteImpact> getShotDeleteImpact(String projectId, String shotId) {
        return withProject(projectId, () -> repository.getShotDeleteImpact(projectId, shotId)
                .switchIfEmpty(notFound("镜头不存在")));
    }

    /** 查询单个或批量删除视觉资产的全局影响范围，供二次确认弹窗展示。 */
    public Mono<ComicDramaDtos.AssetDeleteImpact> getAssetDeleteImpact(String projectId, List<String> assetIds) {
        List<String> normalizedIds = assetIds == null ? List.of() : assetIds.stream().distinct().toList();
        return withProject(projectId, () -> repository.getAssetDeleteImpact(projectId, normalizedIds)
                .switchIfEmpty(notFound("视觉资产不存在")));
    }

    /** 物理删除用户已二次确认的视觉资产（阻止删除存在排队/生成中生图任务的资产）。 */
    public Mono<ComicDramaDtos.MutationResult> deleteAssets(ComicDramaDtos.DeleteAssetsRequest request) {
        if (!request.confirm()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "删除视觉资产前必须先查询影响范围并明确确认"));
        }
        List<String> normalizedIds = request.assetIds().stream().distinct().toList();
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(repository.getAssetDeleteImpact(request.projectId(), normalizedIds)
                        .switchIfEmpty(notFound("视觉资产不存在")))
                .flatMap(impact -> {
                    if (impact.runningTaskCount() > 0) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "所选资产存在排队中或生成中的生图任务，请先停止或等待完成后再删除"));
                    }
                    List<String> targetIds = impact.assetIds();
                    return Mono.zip(
                                    repository.listAssetVersionIdsByAssetIds(request.projectId(), targetIds).collectList(),
                                    repository.listAssetNamesByIds(request.projectId(), targetIds).collectList())
                            .flatMap(tuple -> {
                                List<String> versionIds = tuple.getT1();
                                List<String> names = tuple.getT2();
                                String summary = buildAssetDeletedSummary(names);
                                return repository.listAssetMediaPayloads(request.projectId(), versionIds).collectList()
                                        .flatMap(payloads -> mutate(request.projectId(), request.expectedRevision(),
                                                repository.deleteAssetsWithCleanup(request.projectId(), targetIds, versionIds,
                                                        impact.affectedShots(), summary))
                                                .flatMap(result -> persistenceService.deleteMediaForUser(userId,
                                                        MediaStorageKeys.fromPayloads(payloads)).thenReturn(result)));
                            });
                }));
    }

    /** 构造资产删除影响说明。 */
    private String buildAssetDeletedSummary(List<String> names) {
        List<String> clean = names == null ? List.of()
                : names.stream().filter(name -> name != null && !name.isBlank()).map(String::trim).toList();
        if (clean.isEmpty()) {
            return "引用的视觉资产已删除，请确认或重写提示词";
        }
        if (clean.size() == 1) {
            return "引用的视觉资产「" + clean.get(0) + "」已删除，请确认或重写提示词";
        }
        if (clean.size() <= 3) {
            return "引用的视觉资产「" + String.join("、", clean) + "」已删除，请确认或重写提示词";
        }
        return "引用的视觉资产「" + clean.get(0) + "、" + clean.get(1) + "」等 " + clean.size() + " 项已删除，请确认或重写提示词";
    }

    /**
     * 复用分镜Agent生成新的待确认提示词版本（按Token实时计费）。
     *
     * @param request 提示词合成请求
     * @return 新提示词草稿版本
     */
    public Mono<ComicDramaDtos.PromptVersion> composePrompt(ComicDramaDtos.ComposePromptRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "合成提示词前必须明确确认费用"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(repository.getShot(request.projectId(), request.shotId()).switchIfEmpty(notFound("镜头不存在")))
                .flatMap(shot -> repository.getSettings(request.projectId())
                        .flatMap(settings -> composeShotPrompt(request.projectId(), shot, settings, request.model())))
                .flatMap(item -> {
                    if (item.prompt() == null) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, item.failureReason()));
                    }
                    return transactionalOperator.transactional(Mono.defer(() -> repository.nextPromptVersion(request.projectId(), item.shotId()).flatMap(versionNumber -> {
                        ComicDramaDtos.PromptVersion prompt = new ComicDramaDtos.PromptVersion(id(), item.shotId(), versionNumber,
                                "ai", item.prompt(), item.snapshot(), request.model(), item.credits(), "draft", OffsetDateTime.now());
                        return repository.createPromptVersion(request.projectId(), prompt).thenReturn(prompt);
                    })));
                }));
    }

    /**
     * 批量合成镜头最终提示词：单次预加载资产/参考图/配音轨与模型客户端，共享同一 billingReference；
     * 首镜预热缓存后再并发其余镜头；中途余额不足或并发冲突时保留已完成成果落库。
     */
    public Mono<ComicDramaDtos.ComposePromptsResult> composePrompts(ComicDramaDtos.ComposePromptsRequest request) {
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "合成提示词前必须明确确认费用"));
        }
        List<String> shotIds = request.shotIds().stream().distinct().toList();
        if (shotIds.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "请至少选择一个镜头"));
        }
        int concurrency = Math.max(1, properties.getAi().getStoryboardAgent().getComposeConcurrency());
        return currentUserProvider.currentUserId()
                .flatMap(userId -> requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(Mono.zip(repository.getSettings(request.projectId()),
                                repository.listShots(request.projectId(), null, null).collectList()))
                        .flatMap(tuple -> {
                            ComicDramaDtos.ProductionSettings settings = tuple.getT1();
                            List<ComicDramaDtos.Shot> allOrderedShots = tuple.getT2().stream()
                                    .sorted(Comparator.comparingInt(ComicDramaDtos.Shot::sortOrder))
                                    .toList();
                            Map<String, ComicDramaDtos.Shot> shotById = new LinkedHashMap<>();
                            allOrderedShots.forEach(shot -> shotById.put(shot.id(), shot));
                            List<ComicDramaDtos.Shot> targets = shotIds.stream().map(shotById::get).toList();
                            if (targets.stream().anyMatch(Objects::isNull)) {
                                return notFound("部分镜头不存在或已删除");
                            }
                            return prepareComposeBatchContext(request.projectId(), request.model(), targets, allOrderedShots)
                                    .flatMap(batchCtx -> {
                                        log.info("开始批量合成漫剧镜头提示词: projectId={}, shotCount={}, concurrency={}, sharedBillingRef={}",
                                                request.projectId(), targets.size(), concurrency, batchCtx.sharedBillingRef());
                                        AtomicBoolean insufficientCredits = new AtomicBoolean(false);
                                        CopyOnWriteArrayList<ComposedShotPrompt> collected = new CopyOnWriteArrayList<>();
                                        java.util.function.Function<ComicDramaDtos.Shot, Mono<ComposedShotPrompt>> runOne = shot -> {
                                            if (insufficientCredits.get()) {
                                                return Mono.empty();
                                            }
                                            return composeSingleShotPromptObserved(
                                                            userId, request.projectId(), shot, settings, request.model(),
                                                            null, null, insufficientCredits::get, null,
                                                            batchCtx, request.instruction(), request.mode(), null)
                                                    .doOnNext(collected::add)
                                                    .subscribeOn(Schedulers.boundedElastic())
                                                    .onErrorResume(error -> {
                                                        if (CreditService.isInsufficientCreditsError(error)) {
                                                            insufficientCredits.set(true);
                                                        }
                                                        log.warn("漫剧镜头提示词合成失败: projectId={}, shotId={}, reason={}",
                                                                request.projectId(), shot.id(), error.getMessage());
                                                        collected.add(ComposedShotPrompt.failed(shot.id(), error.getMessage()));
                                                        return Mono.empty();
                                                    });
                                        };
                                        // 批量 >= 3 镜时先串行预热首镜缓存，再并发执行其余镜头，减少冷启动 Cache Miss。
                                        Mono<Void> execution = targets.size() >= 3
                                                ? runOne.apply(targets.getFirst()).thenMany(
                                                        Flux.fromIterable(targets.subList(1, targets.size()))
                                                                .flatMap(runOne, concurrency)).then()
                                                : Flux.fromIterable(targets).flatMap(runOne, concurrency).then();
                                        return execution.then(Mono.defer(() -> persistComposedPromptsForOperation(
                                                userId, request.projectId(), request.model(), List.copyOf(collected))));
                                    });
                        }));
    }

    /** 批次级预加载公共资产、参考图、配音轨与基础模型客户端，并分配共享账单引用。 */
    Mono<ComposeBatchContext> prepareComposeBatchContext(
            String projectId, String modelValue,
            List<ComicDramaDtos.Shot> targets, List<ComicDramaDtos.Shot> allOrderedShots) {
        List<String> targetIds = targets.stream().map(ComicDramaDtos.Shot::id).toList();
        return Mono.zip(
                storyboardAgentService.resolveBaseTextModel(modelValue),
                repository.listShotStoryboardAssetsByShotIds(projectId, targetIds),
                repository.listShotReferencesForVideoByShotIds(projectId, targetIds),
                repository.listShotIdsWithVoiceTracks(projectId, targetIds).onErrorReturn(Set.of())
        ).map(tuple -> new ComposeBatchContext(
                tuple.getT1(),
                "token:" + UUID.randomUUID(),
                tuple.getT2(),
                tuple.getT3(),
                allOrderedShots == null ? targets : allOrderedShots,
                tuple.getT4()));
    }

    /** 过滤目标镜头中缺少已采用提示词，或因参考图/镜头核心字段变更而过期的镜头 ID。 */
    public Mono<List<String>> findMissingOrStalePromptShotIds(
            String projectId,
            List<ComicDramaDtos.Shot> shots,
            ComicDramaDtos.ProductionSettings settings,
            Map<String, ComicDramaDtos.PromptVersion> adoptedByShot) {
        if (shots == null || shots.isEmpty()) {
            return Mono.just(List.of());
        }
        List<String> shotIds = shots.stream().map(ComicDramaDtos.Shot::id).toList();
        return Mono.zip(
                repository.listShotStoryboardAssetsByShotIds(projectId, shotIds),
                repository.listShotReferencesForVideoByShotIds(projectId, shotIds)
        ).map(tuple -> {
            List<String> result = new ArrayList<>();
            for (ComicDramaDtos.Shot shot : shots) {
                ComicDramaDtos.PromptVersion adopted = adoptedByShot.get(shot.id());
                List<StoryboardDtos.StoryboardAsset> assets = tuple.getT1().getOrDefault(shot.id(), List.of());
                List<ComicDramaRepository.ShotReferenceImage> refs = tuple.getT2().getOrDefault(shot.id(), List.of());
                String digest = ComicDramaPromptReferences.computeInputDigest(shot, settings, assets, refs);
                if (ComicDramaPromptReferences.isPromptStale(adopted, digest, refs)) {
                    result.add(shot.id());
                }
            }
            return result;
        });
    }

    /** 批量合成共享预加载上下文。 */
    record ComposeBatchContext(
            AgentScopeModelFactory.TextModelSelection baseSelection,
            String sharedBillingRef,
            Map<String, List<StoryboardDtos.StoryboardAsset>> assetsByShotId,
            Map<String, List<ComicDramaRepository.ShotReferenceImage>> refsByShotId,
            List<ComicDramaDtos.Shot> allOrderedShots,
            Set<String> shotIdsWithVoiceTrack) {
    }

    /**
     * 为单个镜头合成最终提示词，复用既有分镜提示词Agent完成校验与按Token实时计费。
     */
    private Mono<ComposedShotPrompt> composeShotPrompt(String projectId, ComicDramaDtos.Shot shot,
                                                       ComicDramaDtos.ProductionSettings settings, String modelValue) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> composeSingleShotPromptObserved(
                        userId, projectId, shot, settings, modelValue, null, null, null, null));
    }

    private TokenUsageSummary mergeTokenUsages(List<ComposedShotPrompt> items) {
        long input = 0L;
        long output = 0L;
        long cached = 0L;
        long cacheWrite = 0L;
        int calls = 0;
        boolean estimated = false;
        BigDecimal credits = BigDecimal.ZERO;
        for (ComposedShotPrompt item : items) {
            TokenUsageSummary usage = item.tokenUsage();
            if (usage == null) {
                continue;
            }
            input += usage.inputTokens();
            output += usage.outputTokens();
            cached += usage.cachedTokens();
            cacheWrite += usage.cacheWriteTokens();
            calls += usage.callCount();
            estimated = estimated || usage.estimated();
            if (usage.consumedCredits() != null) {
                credits = credits.add(usage.consumedCredits());
            }
        }
        return new TokenUsageSummary(input, output, cached, cacheWrite, input + output, calls, estimated, CreditAmounts.of(credits));
    }

    /** 为单个镜头合成最终提示词，支持传入可观测回调、取消信号与子级 Token 累加器。 */
    Mono<ComposedShotPrompt> composeSingleShotPromptObserved(
            Long userId, String projectId, ComicDramaDtos.Shot shot,
            ComicDramaDtos.ProductionSettings settings, String modelValue,
            StoryboardAgentService.StoryboardCallObserver observer, Mono<Void> cancelSignal) {
        return composeSingleShotPromptObserved(
                userId, projectId, shot, settings, modelValue, observer, cancelSignal, null, null);
    }

    Mono<ComposedShotPrompt> composeSingleShotPromptObserved(
            Long userId, String projectId, ComicDramaDtos.Shot shot,
            ComicDramaDtos.ProductionSettings settings, String modelValue,
            StoryboardAgentService.StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled, TokenUsageAccumulator segAccumulator) {
        return composeSingleShotPromptObserved(userId, projectId, shot, settings, modelValue,
                observer, cancelSignal, externalCanceled, segAccumulator, null, null, null, null);
    }

    Mono<ComposedShotPrompt> composeSingleShotPromptObserved(
            Long userId, String projectId, ComicDramaDtos.Shot shot,
            ComicDramaDtos.ProductionSettings settings, String modelValue,
            StoryboardAgentService.StoryboardCallObserver observer, Mono<Void> cancelSignal,
            BooleanSupplier externalCanceled, TokenUsageAccumulator segAccumulator,
            ComposeBatchContext batchCtx, String userInstruction, String mode, String existingPrompt) {
        Mono<String> scriptText = StringUtils.hasText(shot.sourceScriptExcerpt())
                ? Mono.just(shot.sourceScriptExcerpt())
                : repository.getShotGenerationSource(projectId, shot.sourceEpisodeId(), shot.sourceSceneId())
                        .map(ComicDramaRepository.ShotGenerationSource::scriptContent).defaultIfEmpty("");
        return scriptText.flatMap(rawScript -> {
            if (!StringUtils.hasText(rawScript)) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "镜头缺少来源剧本正文"));
            }
            // 控制单镜剧本上下文不超过 6000 字，避免整集长剧本重复计费。
            String script = rawScript.length() > 6000 ? rawScript.substring(0, 6000) : rawScript;
            Mono<List<StoryboardDtos.StoryboardAsset>> assetsMono = batchCtx != null
                    ? Mono.just(batchCtx.assetsByShotId().getOrDefault(shot.id(), List.of()))
                    : repository.listShotStoryboardAssets(projectId, shot.id()).collectList();
            Mono<List<ComicDramaRepository.ShotReferenceImage>> refsMono = batchCtx != null
                    ? Mono.just(batchCtx.refsByShotId().getOrDefault(shot.id(), List.of()))
                    : repository.listShotReferencesForVideo(projectId, shot.id());
            Mono<Boolean> hasVoiceTrackMono = batchCtx != null
                    ? Mono.just(batchCtx.shotIdsWithVoiceTrack().contains(shot.id()))
                    : repository.listShotIdsWithVoiceTracks(projectId, List.of(shot.id()))
                            .map(set -> set.contains(shot.id())).onErrorReturn(false);
            Mono<List<ComicDramaDtos.Shot>> orderedShotsMono = batchCtx != null
                    ? Mono.just(batchCtx.allOrderedShots())
                    : repository.listShots(projectId, shot.sourceEpisodeId(), null).collectList();

            return Mono.zip(assetsMono, refsMono, hasVoiceTrackMono, orderedShotsMono).flatMap(inputs -> {
                List<StoryboardDtos.StoryboardAsset> assets = inputs.getT1();
                List<ComicDramaRepository.ShotReferenceImage> refs = inputs.getT2();
                boolean hasVoiceTrack = inputs.getT3();
                List<ComicDramaDtos.Shot> orderedShots = inputs.getT4();
                int roundedSeconds = Math.max(1, shot.durationSeconds().setScale(0, RoundingMode.HALF_UP).intValue());
                String defaultShotSize = roundedSeconds >= 10 ? "多景别" : "中景";
                String effectiveStyle = StringUtils.hasText(shot.styleOverride())
                        ? shot.styleOverride().trim() : settings.visualStyle();
                StoryboardDtos.StoryboardShot agentShot = new StoryboardDtos.StoryboardShot(
                        shot.id(), shot.shotNumber(), roundedSeconds, shot.visualDescription(),
                        StringUtils.hasText(shot.shotSize()) ? shot.shotSize() : defaultShotSize,
                        shot.lightingAtmosphere(), shot.dialogueVoiceover(), shot.soundDescription(),
                        shot.cameraMovement(), "",
                        assets.stream().map(StoryboardDtos.StoryboardAsset::id).toList(),
                        shot.actionDescription(), shot.composition(), shot.screenTextCallout());
                String adjacentContext = buildAdjacentContext(shot, orderedShots);
                String audioStrategy = hasVoiceTrack ? "silentWithLipSync" : "nativeAudio";
                String cleanedExisting = "refine".equalsIgnoreCase(mode) && StringUtils.hasText(existingPrompt)
                        ? ComicDramaPromptReferences.stripReferenceSection(existingPrompt) : null;
                StoryboardDtos.ComposePromptsRequest agentRequest = new StoryboardDtos.ComposePromptsRequest(
                        script, buildComposeInstruction(shot, userInstruction, mode), effectiveStyle, modelValue,
                        List.of(agentShot), assets, ComicDramaPromptReferences.agentReferenceImages(refs),
                        settings.aspectRatio(), settings.eraAtmosphere(), adjacentContext,
                        cleanedExisting, mode, audioStrategy);
                String operationId = id();
                return storyboardAgentService.composePromptsObserved(
                                userId, agentRequest, operationId, observer, cancelSignal, externalCanceled,
                                segAccumulator, batchCtx == null ? null : batchCtx.baseSelection(),
                                batchCtx == null ? null : batchCtx.sharedBillingRef())
                        .flatMap(response -> Mono.fromCallable(() -> {
                            String finalPrompt = ensureSubtitleInFinalPrompt(response.prompts().getFirst().finalPrompt(), shot);
                            String inputDigest = ComicDramaPromptReferences.computeInputDigest(shot, settings, assets, refs);
                            JSONObject source = buildCompactPromptSource(shot, settings, inputDigest);
                            JSONObject snapshot = ComicDramaPromptReferences.snapshot(finalPrompt, refs, source);
                            BigDecimal chargedCredits = response.chargedCredits() == null
                                    ? BigDecimal.ZERO : response.chargedCredits();
                            TokenUsageSummary usage = response.tokenUsage() == null
                                    ? TokenUsageSummary.empty() : response.tokenUsage();
                            return new ComposedShotPrompt(shot.id(), shot, settings,
                                    ComicDramaPromptReferences.fullPrompt(snapshot), snapshot,
                                    chargedCredits, usage, "");
                        }));
            });
        });
    }

    /** 构造精简统一的 source_snapshot 基础字段（不再重复存放完整 shot 对象与长剧本）。 */
    private static JSONObject buildCompactPromptSource(
            ComicDramaDtos.Shot shot, ComicDramaDtos.ProductionSettings settings, String inputDigest) {
        JSONObject source = new JSONObject();
        source.put("shotId", shot.id());
        source.put("shotNumber", shot.shotNumber());
        source.put("durationSeconds", shot.durationSeconds());
        source.put("shotSize", shot.shotSize());
        source.put("composition", shot.composition());
        source.put("visualDescription", shot.visualDescription());
        source.put("actionDescription", shot.actionDescription());
        source.put("cameraMovement", shot.cameraMovement());
        source.put("lightingAtmosphere", shot.lightingAtmosphere());
        source.put("dialogueVoiceover", shot.dialogueVoiceover());
        source.put("soundDescription", shot.soundDescription());
        source.put("screenTextCallout", shot.screenTextCallout());
        source.put("styleOverride", shot.styleOverride());
        source.put("includeSubtitles", shot.includeSubtitles());
        source.put("sourceEpisodeId", shot.sourceEpisodeId());
        source.put("sourceSceneId", shot.sourceSceneId());
        if (settings != null) {
            source.put("visualStyle", settings.visualStyle());
            source.put("aspectRatio", settings.aspectRatio());
            source.put("eraAtmosphere", settings.eraAtmosphere());
        }
        if (StringUtils.hasText(inputDigest)) {
            source.put("inputDigest", inputDigest);
        }
        return source;
    }

    /** 提取同分集相邻前后镜头摘要（含同场/跨场标识、景别、运镜、画面、动作、对白/OS、花字与光影），总长硬裁剪 ≤1800 字。 */
    static String buildAdjacentContext(ComicDramaDtos.Shot current, List<ComicDramaDtos.Shot> orderedShots) {
        if (orderedShots == null || orderedShots.size() <= 1) {
            return null;
        }
        int idx = -1;
        for (int i = 0; i < orderedShots.size(); i++) {
            if (current.id().equals(orderedShots.get(i).id())) {
                idx = i;
                break;
            }
        }
        if (idx < 0) {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        if (idx > 0) {
            ComicDramaDtos.Shot prev = orderedShots.get(idx - 1);
            if (Objects.equals(prev.sourceEpisodeId(), current.sourceEpisodeId())) {
                appendAdjacentShotLine(sb, "上一镜", current, prev);
            }
        }
        if (idx + 1 < orderedShots.size()) {
            ComicDramaDtos.Shot next = orderedShots.get(idx + 1);
            if (Objects.equals(next.sourceEpisodeId(), current.sourceEpisodeId())) {
                appendAdjacentShotLine(sb, "下一镜", current, next);
            }
        }
        String result = sb.toString().trim();
        if (result.isEmpty()) {
            return null;
        }
        return result.length() > 1800 ? result.substring(0, 1800) : result;
    }

    private static void appendAdjacentShotLine(StringBuilder sb, String label,
                                               ComicDramaDtos.Shot current, ComicDramaDtos.Shot neighbor) {
        boolean sameScene = StringUtils.hasText(current.sourceSceneId())
                && current.sourceSceneId().equals(neighbor.sourceSceneId());
        sb.append(sameScene ? "【同场衔接】" : "【跨场切换】")
                .append(label).append(" #").append(neighbor.shotNumber())
                .append("（").append(StringUtils.hasText(neighbor.shotSize()) ? neighbor.shotSize().trim() : "中景");
        if (StringUtils.hasText(neighbor.cameraMovement())) {
            sb.append(" · ").append(truncateBrief(neighbor.cameraMovement(), 40));
        }
        sb.append("）：").append(truncateBrief(neighbor.visualDescription(), 120));
        if (StringUtils.hasText(neighbor.actionDescription())) {
            sb.append("；动作：").append(truncateBrief(neighbor.actionDescription(), 80));
        }
        if (StringUtils.hasText(neighbor.dialogueVoiceover())) {
            sb.append("；对白/OS：").append(truncateBrief(neighbor.dialogueVoiceover(), 80));
        }
        if (StringUtils.hasText(neighbor.screenTextCallout())) {
            sb.append("；花字：").append(truncateBrief(neighbor.screenTextCallout(), 40));
        }
        if (StringUtils.hasText(neighbor.lightingAtmosphere())) {
            sb.append("；光影：").append(truncateBrief(neighbor.lightingAtmosphere(), 60));
        }
        sb.append('\n');
    }

    private static String truncateBrief(String text, int maxLen) {
        if (!StringUtils.hasText(text)) {
            return "";
        }
        String trimmed = text.trim().replaceAll("\\s+", " ");
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen) + "…";
    }

    /**
     * 异步操作专用落库入口：不依赖启动前可能已过期的 expectedRevision，
     * 在事务内过滤已被删除的镜头并按项目最新 revision 推进，冲突时有限重试，防止已扣费提示词整批回滚。
     */
    Mono<ComicDramaDtos.ComposePromptsResult> persistComposedPromptsForOperation(
            Long userId, String projectId, String model, List<ComposedShotPrompt> results) {
        List<ComposedShotPrompt> composed = results.stream().filter(item -> item.prompt() != null).toList();
        List<String> failedShotIds = results.stream().filter(item -> item.prompt() == null)
                .map(ComposedShotPrompt::shotId).toList();
        String failureMessage = results.stream().map(ComposedShotPrompt::failureReason)
                .filter(StringUtils::hasText).findFirst().orElse("");
        BigDecimal credits = composed.stream().map(ComposedShotPrompt::credits)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        TokenUsageSummary totalUsage = mergeTokenUsages(composed);
        if (composed.isEmpty()) {
            return Mono.just(new ComicDramaDtos.ComposePromptsResult(
                    List.of(), failedShotIds, failureMessage, credits, totalUsage));
        }
        return Mono.defer(() -> transactionalOperator.transactional(
                repository.listShots(projectId, null, null).map(ComicDramaDtos.Shot::id).collectList()
                        .flatMap(existingIds -> {
                            Set<String> alive = new LinkedHashSet<>(existingIds);
                            List<ComposedShotPrompt> validComposed = composed.stream()
                                    .filter(item -> alive.contains(item.shotId()))
                                    .toList();
                            if (validComposed.isEmpty()) {
                                return Mono.just(new ComicDramaDtos.ComposePromptsResult(
                                        List.of(), failedShotIds, failureMessage, credits, totalUsage));
                            }
                            return requireProject(userId, projectId).flatMap(latestProject ->
                                    Flux.fromIterable(validComposed)
                                            .concatMap(item -> repository.nextPromptVersion(projectId, item.shotId())
                                                    .flatMap(versionNumber -> {
                                                        JSONObject snapshot = new JSONObject(item.snapshot());
                                                        ComicDramaDtos.PromptVersion prompt = new ComicDramaDtos.PromptVersion(
                                                                id(), item.shotId(), versionNumber, "ai", item.prompt(),
                                                                snapshot, model, item.credits(), "adopted", OffsetDateTime.now());
                                                        return repository.createPromptVersion(projectId, prompt).thenReturn(prompt);
                                                    }))
                                            .collectList()
                                            .flatMap(prompts -> advance(userId, projectId, latestProject.revision())
                                                    .then(repository.refreshProjectProductionStatus(projectId))
                                                    .thenReturn(new ComicDramaDtos.ComposePromptsResult(
                                                            prompts.stream().map(ComicDramaDtos.PromptVersion::shotId).toList(),
                                                            failedShotIds, failureMessage, credits, totalUsage))));
                        })))
                .retryWhen(Retry.max(2).filter(err -> err instanceof BusinessException be
                        && be.getCode() == ErrorCode.DATA_CONFLICT));
    }

    /** 单镜头批量合成产物；失败时提示词为空并记录失败原因，版本号统一在写库阶段生成。 */
    record ComposedShotPrompt(String shotId, ComicDramaDtos.Shot shot,
                              ComicDramaDtos.ProductionSettings settings, String prompt,
                              JSONObject snapshot, BigDecimal credits,
                              TokenUsageSummary tokenUsage, String failureReason) {

        /** 构造失败产物。 */
        static ComposedShotPrompt failed(String shotId, String reason) {
            return new ComposedShotPrompt(shotId, null, null, null, null, BigDecimal.ZERO, TokenUsageSummary.empty(), reason);
        }
    }

    /** 保存用户明确编辑的提示词为新采用版本。 */
    public Mono<ComicDramaDtos.PromptVersion> savePrompt(ComicDramaDtos.SavePromptRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                .then(repository.getShot(request.projectId(), request.shotId()).switchIfEmpty(notFound("镜头不存在")))
                .then(repository.nextPromptVersion(request.projectId(), request.shotId())).flatMap(version -> {
                    if (request.expectedPromptVersion() != null && request.expectedPromptVersion() != version - 1) {
                        return conflict();
                    }
                    return savedPromptSnapshot(request).flatMap(snapshot -> {
                        ComicDramaDtos.PromptVersion prompt = new ComicDramaDtos.PromptVersion(id(), request.shotId(), version,
                                "manual", ComicDramaPromptReferences.fullPrompt(snapshot), snapshot, "", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
                        return transactionalOperator.transactional(repository.createPromptVersion(request.projectId(), prompt)
                                .then(advance(userId, request.projectId(), request.expectedRevision())).thenReturn(prompt));
                    });
                }));
    }

    /**
     * 继承明确来源的图片快照，只有首次手动创建才读取当前图片。
     * @param request 正文及来源版本
     * @return 保留原始图片有效性的快照
     * @throws BusinessException 来源版本不属于当前镜头
     */
    private Mono<JSONObject> savedPromptSnapshot(ComicDramaDtos.SavePromptRequest request) {
        String cleanedPrompt = ComicDramaPromptReferences.stripReferenceSection(request.prompt());
        Mono<ComicDramaDtos.PromptVersion> source = StringUtils.hasText(request.sourcePromptVersionId())
                ? repository.listPromptVersions(request.projectId(), request.shotId())
                        .filter(version -> request.sourcePromptVersionId().equals(version.id())).next()
                        .switchIfEmpty(notFound("提示词来源版本不存在或不属于当前镜头"))
                : repository.listPromptVersions(request.projectId(), request.shotId()).next();
        return source.map(Optional::of).defaultIfEmpty(Optional.empty()).flatMap(version -> {
            if (Boolean.TRUE.equals(request.syncReferences())) {
                JSONObject base = version.map(ComicDramaDtos.PromptVersion::sourceSnapshot)
                        .map(JSONObject::new)
                        .orElseGet(JSONObject::new);
                return Mono.zip(
                        repository.listShotReferencesForVideo(request.projectId(), request.shotId()),
                        repository.getShot(request.projectId(), request.shotId()).map(Optional::of).defaultIfEmpty(Optional.empty()),
                        repository.getSettings(request.projectId()).map(Optional::of).defaultIfEmpty(Optional.empty()),
                        repository.listShotStoryboardAssets(request.projectId(), request.shotId()).collectList()
                ).map(tuple -> {
                    if (tuple.getT2().isPresent()) {
                        String digest = ComicDramaPromptReferences.computeInputDigest(
                                tuple.getT2().get(), tuple.getT3().orElse(null), tuple.getT4(), tuple.getT1());
                        base.put("inputDigest", digest);
                    }
                    return ComicDramaPromptReferences.snapshot(cleanedPrompt, tuple.getT1(), base);
                });
            }
            if (version.isPresent()) {
                JSONObject snapshot = version.get().sourceSnapshot() == null
                        ? new JSONObject() : new JSONObject(version.get().sourceSnapshot());
                snapshot.put("promptBody", cleanedPrompt);
                return Mono.just(snapshot);
            }
            return repository.listShotReferencesForVideo(request.projectId(), request.shotId())
                    .map(references -> ComicDramaPromptReferences.snapshot(cleanedPrompt, references, new JSONObject()));
        });
    }

    /**
     * 估算所选生成范围的任务数和模型积分。
     *
     * @param request 生成报价请求
     * @return 明确的任务数量与预计积分
     */
    public Mono<ComicDramaDtos.GenerationEstimate> estimateGeneration(ComicDramaDtos.EstimateGenerationRequest request) {
        String mediaType = request.settings().getString("mediaType");
        if (!List.of("image", "video").contains(mediaType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "生成设置mediaType仅支持image或video"));
        }
        if (request.targetIds().stream().distinct().count() != request.targetIds().size()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "生成目标不能重复"));
        }
        ComicDramaDtos.CreateGenerationTaskRequest generationRequest = new ComicDramaDtos.CreateGenerationTaskRequest(
                request.projectId(), 0, request.targetType(), request.targetIds(), request.model(), request.settings(), true);
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(resolveVideoRoutingInfo(userId, request.model()))
                .flatMap(routing -> Flux.fromIterable(request.targetIds())
                        .concatMap(targetId -> prepareSingleGeneration(generationRequest, targetId, mediaType, routing))
                        .collectList()
                        .flatMap(plans -> quoteGenerationPlans(generationRequest, plans, mediaType)
                                .map(credits -> {
                                    List<String> warnings = plans.stream()
                                            .map(GenerationPlan::warningMessage)
                                            .filter(StringUtils::hasText)
                                            .toList();
                                    List<String> stalePromptShotIds = plans.stream()
                                            .filter(GenerationPlan::referenceImagesChanged)
                                            .map(plan -> plan.media().targetId())
                                            .toList();
                                    return new ComicDramaDtos.GenerationEstimate(request.targetType(), plans.size(),
                                            credits, request.model(), request.settings(), warnings, stalePromptShotIds);
                                }))));
    }

    /**
     * 为用户明确确认的目标创建实际图片或视频任务，并记录输入快照。
     *
     * @param request 媒体任务请求
     * @return 已排队任务记录
     */
    public Mono<ComicDramaDtos.GenerationTaskResult> createGenerationTask(ComicDramaDtos.CreateGenerationTaskRequest request) {
        String mediaType = request.settings().getString("mediaType");
        if (!List.of("image", "video").contains(mediaType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "生成设置mediaType仅支持image或video"));
        }
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "生成媒体前必须明确确认费用"));
        }
        if (request.targetIds().stream().distinct().count() != request.targetIds().size()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "生成目标不能重复"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(resolveVideoRoutingInfo(userId, request.model()))
                .flatMapMany(routing -> Flux.fromIterable(request.targetIds())
                        .concatMap(targetId -> prepareSingleGeneration(request, targetId, mediaType, routing))).collectList()
                .flatMap(plans -> quoteGenerationPlansByMediaId(request, plans, mediaType)
                        .flatMap(quotedByMediaId -> transactionalOperator.transactional(
                                        requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                                                .then(advance(userId, request.projectId(), request.expectedRevision()))
                                                .thenMany(Flux.fromIterable(plans)
                                                        .concatMap(plan -> repository.createMediaResult(request.projectId(), plan.media())))
                                                .then(repository.refreshProjectProductionStatus(request.projectId()))
                                                .then())
                                .thenMany(Flux.fromIterable(plans)
                                        .concatMap(plan -> executeSingleGeneration(request, plan, mediaType)))
                                .collectList()
                                .flatMap(results -> Flux.fromIterable(results).concatMap(this::signedMediaResult).collectList()
                                        .map(items -> {
                                            BigDecimal chargedCredits = items.stream()
                                                    .filter(item -> !"failed".equals(item.status()))
                                                    .map(item -> quotedByMediaId.getOrDefault(item.id(), BigDecimal.ZERO))
                                                    .reduce(BigDecimal.ZERO, (total, amount) -> CreditAmounts.of(total.add(amount)));
                                            return new ComicDramaDtos.GenerationTaskResult(items, items.size(), chargedCredits);
                                        })))));
    }

    /** 查询项目媒体任务与结果。 */
    public Mono<List<ComicDramaDtos.MediaResult>> listMedia(ComicDramaDtos.ListMediaRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(syncMediaStatuses(userId, request.projectId(), request.shotId(), request.assetId())));
    }

    /**
     * 查询并回写当前用户底层AI任务的最新媒体状态。
     *
     * @param userId 当前用户ID
     * @param projectId 漫剧项目ID
     * @param shotId 可选镜头过滤条件
     * @param assetId 可选资产过滤条件
     * @return 已同步的媒体结果列表
     */
    private Mono<List<ComicDramaDtos.MediaResult>> syncMediaStatuses(Long userId, String projectId,
                                                                      String shotId, String assetId) {
        return repository.listMedia(projectId, shotId, assetId).collectList()
                .flatMapMany(Flux::fromIterable)
                .concatMap(media -> syncOneMediaStatus(userId, projectId, media))
                .thenMany(repository.listMedia(projectId, shotId, assetId).concatMap(this::signedMediaResult))
                .collectList();
    }

    /** 同步单个媒体结果对应的底层AI任务。 */
    private Mono<ComicDramaDtos.MediaResult> syncOneMediaStatus(Long userId, String projectId,
                                                                  ComicDramaDtos.MediaResult media) {
        if (!StringUtils.hasText(media.taskId())) {
            return Mono.just(media);
        }
        return aiTaskService.getTaskForUser(userId, media.taskId()).flatMap(task -> {
            String status = List.of("queued", "processing", "failed").contains(media.status())
                    ? normalizeMediaStatus(task.status()) : media.status();
            String failureReason = StringUtils.hasText(task.errorMessage()) ? task.errorMessage() : "";
            return repository.updateMediaTaskState(projectId, media.taskId(), status,
                    task.resultData() == null ? new JSONObject() : task.resultData(), failureReason)
                    .then(repository.refreshBatchTaskProgress(projectId))
                    .then(repository.refreshProjectProductionStatus(projectId)).thenReturn(media);
        });
    }

    /** 媒体结果中的输入快照和结果快照按预览用途重新签名。 */
    private Mono<ComicDramaDtos.MediaResult> signedMediaResult(ComicDramaDtos.MediaResult media) {
        return Mono.zip(
                        signedJson(media.inputSnapshot()).map(Optional::of).defaultIfEmpty(Optional.empty()),
                        signedJson(media.resultData()).map(Optional::of).defaultIfEmpty(Optional.empty()))
                .map(snapshots -> new ComicDramaDtos.MediaResult(media.id(), media.targetType(), media.targetId(), media.mediaType(),
                        media.taskId(), snapshots.getT1().orElse(null), snapshots.getT2().orElse(null), media.status(), media.adopted(),
                        media.failureReason(), media.createdAt(), media.updatedAt()));
    }

    /** 视觉资产版本中的参考媒体数组按预览用途重新签名。 */
    private Mono<ComicDramaDtos.AssetVersion> signedAssetVersion(ComicDramaDtos.AssetVersion version) {
        JSONArray references = new JSONArray(version.referenceMedia() == null ? List.of() : version.referenceMedia());
        return mediaAccessService.signJsonArray(references, MediaAccessService.Purpose.PREVIEW)
                .defaultIfEmpty(references)
                .map(media -> new ComicDramaDtos.AssetVersion(version.id(), version.assetId(), version.versionName(),
                        version.variantType(), version.appearanceDescription(), media.toJavaList(JSONObject.class),
                        version.attributes(), version.status(), version.revision(), version.createdAt(), version.updatedAt()));
    }

    /** 漫剧项目列表封面按预览用途现签。 */
    private Mono<ComicDramaDtos.ProjectSummary> signedProjectSummary(ComicDramaDtos.ProjectSummary project) {
        return mediaAccessService.signUrl(project.coverUrl() == null ? "" : project.coverUrl(), MediaAccessService.Purpose.PREVIEW)
                .map(coverUrl -> new ComicDramaDtos.ProjectSummary(project.projectId(), project.scriptProjectId(), project.title(),
                        project.projectType(), project.stage(), project.completionRate(), project.assetCount(), project.shotCount(),
                        project.completedShotCount(), project.pendingUpdateCount(), project.runningTaskCount(), project.readiness(),
                        project.revision(), project.updatedAt(), coverUrl));
    }

    /** 现有快照中的本系统媒体地址按预览用途现签，null 保持为空信号。 */
    private Mono<JSONObject> signedJson(JSONObject json) {
        if (json == null) {
            return Mono.empty();
        }
        return mediaAccessService.signJson(json, MediaAccessService.Purpose.PREVIEW).switchIfEmpty(Mono.just(json));
    }

    /** 采用一个生成媒体版本。 */
    public Mono<ComicDramaDtos.MutationResult> adoptMedia(ComicDramaDtos.AdoptMediaRequest request) {
        return mutate(request.projectId(), request.expectedRevision(), repository.adoptMedia(request.projectId(), request.mediaId())
                .flatMap(rows -> rows > 0 ? Mono.empty() : rows < 0
                        ? Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "仅允许采用已完成的媒体结果"))
                        : notFound("媒体结果不存在")));
    }

    /** 查询待处理的上游变化影响。 */
    public Mono<List<ComicDramaDtos.ChangeImpact>> listImpacts(String projectId) {
        return withProject(projectId, () -> repository.listImpacts(projectId).collectList());
    }

    /** 确认用户选择的更新范围，仅关闭影响项且不自动重生成。 */
    public Mono<ComicDramaDtos.MutationResult> confirmUpdate(ComicDramaDtos.ConfirmUpdateRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.resolveImpacts(request.projectId(), request.scope(), request.targetId(),
                                request.sourceType(), request.sourceId(), request.resolution()))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.refreshProjectProductionStatus(request.projectId()))
                        .then(requireProject(userId, request.projectId())).map(this::mutationResult)));
    }

    /** 查询P1声音轨。 */
    public Mono<List<ComicDramaDtos.VoiceTrack>> listVoiceTracks(ComicDramaDtos.ListVoiceTracksRequest request) {
        return withProject(request.projectId(), () -> repository.listVoiceTracks(request.projectId(), request.shotId()).collectList());
    }

    /**
     * 保存结构化声音条目及其音频编排。
     *
     * @param request 项目与声音条目保存请求
     * @return 保存后的声音条目
     * @throws BusinessException 音频排期、媒体归属或项目修订不合法时抛出
     */
    public Mono<ComicDramaDtos.VoiceTrack> saveVoiceTrack(ComicDramaDtos.SaveVoiceTrackRequest request) {
        validateVoiceTrackTiming(request.voiceTrack());
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.validateVoiceTrackReferences(request.projectId(), request.voiceTrack()))
                        .flatMap(valid -> valid ? Mono.empty() : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                                "声音轨引用的镜头、人物或正文块不属于当前项目")))
                        .then(validateVoiceTrackMedia(userId, request.voiceTrack()))
                        .then(repository.saveVoiceTrack(request.projectId(), request.voiceTrack()).switchIfEmpty(conflict()))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.listVoiceTracks(request.projectId(), null)
                                .filter(item -> item.id().equals(request.voiceTrack().id())).next())));
    }

    /**
     * 查询当前项目的分镜时间轴文字片段。
     *
     * @param request 项目标识请求
     * @return 按起点排序的文字片段列表
     */
    public Mono<List<ComicDramaDtos.TimelineText>> listTimelineTexts(ComicDramaDtos.ListTimelineTextsRequest request) {
        return withProject(request.projectId(), () -> repository.listTimelineTexts(request.projectId()).collectList());
    }

    /**
     * 保存分镜时间轴文字，并推进项目修订号。
     *
     * @param request 项目修订号及文字片段
     * @return 保存后的文字片段
     */
    public Mono<ComicDramaDtos.TimelineText> saveTimelineText(ComicDramaDtos.SaveTimelineTextRequest request) {
        ComicDramaDtos.TimelineText timelineText = request.timelineText();
        StoryboardFontCatalog.requireSupported(timelineText.fontFamily());
        if (timelineText.endMs() <= timelineText.startMs() || timelineText.fontSize() > 120
                || timelineText.trackNumber() < 0 || timelineText.trackNumber() > 2) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "文字片段时间、字号或轨道编号无效"));
        }
        ComicDramaDtos.TimelineText manualText = withManualFlag(timelineText);
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .flatMap(project -> manualText.trackNumber() > project.textTrackCount()
                                ? Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "文字轨道不能跳号新增"))
                                : repository.hasTimelineTextOverlap(request.projectId(), manualText)
                                        .flatMap(overlap -> overlap
                                                ? Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "同一文字轨道的片段时间不能重叠"))
                                                : manualText.trackNumber() == project.textTrackCount()
                                                        ? repository.setTextTrackCount(request.projectId(), project.textTrackCount() + 1)
                                                        : Mono.empty()))
                        .then(repository.saveTimelineText(request.projectId(), manualText).switchIfEmpty(conflict()))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(repository.listTimelineTexts(request.projectId())
                                .filter(item -> item.id().equals(manualText.id())).next())));
    }

    /**
     * 在同一事务中保存文字片段换位，避免逐条保存时触发临时重叠。
     *
     * @param request 项目修订号及换位后的片段
     * @return 更新后的文字片段
     */
    public Mono<List<ComicDramaDtos.TimelineText>> reorderTimelineTexts(ComicDramaDtos.ReorderTimelineTextsRequest request) {
        List<ComicDramaDtos.TimelineText> manualItems = request.timelineTexts().stream()
                .map(ComicDramaService::withManualFlag).toList();
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .flatMap(project -> repository.listTimelineTexts(request.projectId()).collectList()
                                .flatMap(existing -> {
                                    validateTimelineTextReorder(existing, manualItems, project.textTrackCount());
                                    Set<String> changedIds = manualItems.stream()
                                            .map(ComicDramaDtos.TimelineText::id).collect(java.util.stream.Collectors.toSet());
                                    return Flux.fromIterable(manualItems)
                                            .concatMap(item -> repository.saveTimelineText(request.projectId(), item).switchIfEmpty(conflict()))
                                            .then(advance(userId, request.projectId(), request.expectedRevision()))
                                            .then(repository.listTimelineTexts(request.projectId())
                                                    .filter(item -> changedIds.contains(item.id()))
                                                    .collectList());
                                }))));
    }

    /** 人工编辑保存或换位后强制置 autoGenerated = false，防止后续自动同步覆盖精调内容。 */
    private static ComicDramaDtos.TimelineText withManualFlag(ComicDramaDtos.TimelineText item) {
        return new ComicDramaDtos.TimelineText(item.id(), item.content(), item.startMs(), item.endMs(),
                item.trackNumber(), item.positionX(), item.positionY(), item.fontSize(), item.fontFamily(),
                item.color(), item.alignment(), item.backgroundColor(), item.revision(),
                item.createdAt(), item.updatedAt(), item.sourceShotId(), false);
    }

    /**
     * 校验批量结果中的实体修订号、轨道范围及最终时间区间。
     *
     * @param existing 当前项目全部文字片段
     * @param changed 待换位文字片段
     * @param trackCount 当前项目文字轨道数
     */
    private void validateTimelineTextReorder(List<ComicDramaDtos.TimelineText> existing,
                                             List<ComicDramaDtos.TimelineText> changed, int trackCount) {
        Map<String, ComicDramaDtos.TimelineText> finalTexts = new LinkedHashMap<>();
        existing.forEach(item -> finalTexts.put(item.id(), item));
        if (changed.stream().map(ComicDramaDtos.TimelineText::id).distinct().count() != changed.size()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文字片段列表无效");
        }
        for (ComicDramaDtos.TimelineText item : changed) {
            StoryboardFontCatalog.requireSupported(item.fontFamily());
            ComicDramaDtos.TimelineText current = finalTexts.get(item.id());
            if (current == null ? item.revision() != 0 : current.revision() != item.revision()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "文字片段已变更，请刷新后重试");
            }
            if (item.startMs() < 0 || item.endMs() <= item.startMs()
                    || item.trackNumber() < 0 || item.trackNumber() >= trackCount) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "文字片段时间或轨道编号无效");
            }
            finalTexts.put(item.id(), item);
        }
        for (int trackNumber = 0; trackNumber < trackCount; trackNumber++) {
            int currentTrack = trackNumber;
            List<ComicDramaDtos.TimelineText> ordered = finalTexts.values().stream()
                    .filter(item -> item.trackNumber() == currentTrack)
                    .sorted(Comparator.comparingLong(ComicDramaDtos.TimelineText::startMs)).toList();
            for (int index = 1; index < ordered.size(); index++) {
                if (ordered.get(index - 1).endMs() > ordered.get(index).startMs()) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, "同一文字轨道的片段时间不能重叠");
                }
            }
        }
    }

    /**
     * 删除项目所属的分镜时间轴文字。
     *
     * @param request 项目修订号及文字片段标识
     * @return 更新后的项目修订信息
     */
    public Mono<ComicDramaDtos.MutationResult> deleteTimelineText(ComicDramaDtos.DeleteTimelineTextRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(repository.deleteTimelineText(request.projectId(), request.timelineTextId()))
                        .flatMap(rows -> rows > 0 ? Mono.<Void>empty() : notFound("文字片段不存在"))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(requireProject(userId, request.projectId())).map(this::mutationResult)));
    }

    /**
     * 删除新增文字轨道及其中片段，默认轨道不可删除。
     *
     * @param request 项目修订号及待删除轨道编号
     * @return 更新后的项目修订信息
     */
    public Mono<ComicDramaDtos.MutationResult> deleteTextTrack(ComicDramaDtos.DeleteTextTrackRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .flatMap(project -> request.trackNumber() < 1 || request.trackNumber() >= project.textTrackCount()
                                ? Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "只能删除已存在的新增文字轨道"))
                                : repository.deleteTextTrack(request.projectId(), request.trackNumber()))
                        .then(advance(userId, request.projectId(), request.expectedRevision()))
                        .then(requireProject(userId, request.projectId())).map(this::mutationResult)));
    }

    /**
     * 校验声音条目的文件和裁剪时间组合，避免保存不可播放的轨道。
     *
     * @param voiceTrack 待保存的声音条目
     * @throws BusinessException 音频字段组合不合法时抛出
     */
    private void validateVoiceTrackTiming(ComicDramaDtos.VoiceTrack voiceTrack) {
        boolean hasAudio = StringUtils.hasText(voiceTrack.audioStorageKey());
        boolean hasDuration = voiceTrack.audioDurationMs() != null && voiceTrack.audioDurationMs() > 0;
        boolean scheduled = voiceTrack.timelineStartMs() != null;
        boolean hasAnyTrim = voiceTrack.trimStartMs() != null || voiceTrack.trimEndMs() != null;
        boolean hasCompleteTrim = voiceTrack.trimStartMs() != null && voiceTrack.trimEndMs() != null;
        if ((voiceTrack.audioStorageKey() != null && !hasAudio) || hasAudio != hasDuration || (!hasAudio && (scheduled || hasAnyTrim)) ||
                (scheduled != hasAnyTrim) || (scheduled != hasCompleteTrim) || (scheduled && (voiceTrack.trimStartMs() < 0 ||
                        voiceTrack.trimEndMs() <= voiceTrack.trimStartMs() || voiceTrack.trimEndMs() > voiceTrack.audioDurationMs()))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "声音轨音频时长或裁剪范围无效");
        }
    }

    /**
     * 确认音频存储键属于当前用户，且媒体元数据与声音条目一致。
     *
     * @param userId 当前用户标识
     * @param voiceTrack 待保存的声音条目
     * @return 完成媒体归属和格式校验的信号
     */
    private Mono<Void> validateVoiceTrackMedia(Long userId, ComicDramaDtos.VoiceTrack voiceTrack) {
        if (!StringUtils.hasText(voiceTrack.audioStorageKey())) return Mono.empty();
        return persistenceService.getMediaInfoForUser(userId, voiceTrack.audioStorageKey())
                .flatMap(media -> {
                    if (media.mimeType() == null || !List.of("audio/mpeg", "audio/wav").contains(media.mimeType()) ||
                            media.durationMs() == null || media.durationMs().longValue() != voiceTrack.audioDurationMs()) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "声音轨音频格式或时长与上传文件不一致"));
                    }
                    return Mono.<Void>empty();
                });
    }

    /** 查询P1批量生产任务。 */
    public Mono<List<ComicDramaDtos.BatchTask>> listBatchTasks(String projectId) {
        return withProject(projectId, () -> repository.listBatchTasks(projectId).collectList());
    }

    /**
     * 创建用户已确认的P1批量生产计划。
     * <p>批量计划只记录用户选择、报价和排队进度；实际媒体任务由生成接口创建，避免伪报已完成。</p>
     *
     * @param request 批量任务请求
     * @return 已排队批量任务
     */
    public Mono<ComicDramaDtos.BatchTask> createBatchTask(ComicDramaDtos.CreateBatchTaskRequest request) {
        if (!List.of("image", "video").contains(request.taskType())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "当前批量生成仅支持image或video"));
        }
        if (!request.confirmed()) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "批量生成前必须明确确认费用"));
        }
        if (request.targetIds().stream().distinct().count() != request.targetIds().size()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "批量生成目标不能重复"));
        }
        ComicDramaDtos.CreateGenerationTaskRequest generationRequest = new ComicDramaDtos.CreateGenerationTaskRequest(
                request.projectId(), request.expectedRevision(),
                Objects.requireNonNullElse(request.settings().getString("targetType"), "shot"), request.targetIds(),
                request.model(), request.settings(), true);
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, request.projectId())
                .then(resolveVideoRoutingInfo(userId, request.model()))
                .flatMap(routing -> Flux.fromIterable(request.targetIds())
                        .concatMap(targetId -> prepareSingleGeneration(generationRequest, targetId, request.taskType(), routing))
                        .collectList()
                        .flatMap(plans -> {
                            return quoteGenerationPlans(generationRequest, plans, request.taskType())
                                    .flatMap(credits -> {
                                        JSONObject scope = new JSONObject();
                                        scope.put("type", request.scope());
                                        scope.put("targetIds", request.targetIds());
                                        JSONObject modelSettings = new JSONObject(request.settings());
                                        modelSettings.put("model", request.model());
                                        modelSettings.put("targetType", generationRequest.targetType());
                                        modelSettings.put("mediaResultIds", plans.stream().map(plan -> plan.media().id()).toList());
                                        ComicDramaDtos.BatchTask task = new ComicDramaDtos.BatchTask(id(),
                                                request.taskType(), request.scope(), scope, modelSettings,
                                                credits, request.targetIds().size(), request.targetIds().size(), 0, 0, 0, 0,
                                                "queued", OffsetDateTime.now(), OffsetDateTime.now(), OffsetDateTime.now());
                                        return transactionalOperator.transactional(
                                                        requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                                                                .then(advance(userId, request.projectId(), request.expectedRevision()))
                                                                .then(repository.createBatchTask(userId, request.projectId(), task))
                                                                .thenMany(Flux.fromIterable(plans)
                                                                        .concatMap(plan -> repository.createMediaResult(request.projectId(), plan.media())))
                                                                .then(repository.refreshProjectProductionStatus(request.projectId()))
                                                                .then())
                                                .thenMany(Flux.fromIterable(plans)
                                                        .concatMap(plan -> executeSingleGeneration(generationRequest, plan, request.taskType())))
                                                .collectList().flatMap(results -> {
                                                    int failedCount = (int) results.stream().filter(result -> "failed".equals(result.status())).count();
                                                    int queuedCount = results.size() - failedCount;
                                                    String status = failedCount == 0 ? "queued"
                                                            : queuedCount == 0 ? "failed" : "partialFailed";
                                                    return repository.updateBatchTaskProgress(request.projectId(), task.id(), queuedCount, failedCount, status)
                                                            .thenReturn(new ComicDramaDtos.BatchTask(task.id(), task.batchType(), task.scopeType(), task.scope(),
                                                                    task.modelSettings(), task.estimatedCredits(), task.totalCount(), queuedCount,
                                                                    0, 0, failedCount, 0, status, task.confirmedAt(), task.createdAt(), OffsetDateTime.now()));
                                                });
                                    });
                        })));
    }

    /** 查询无限画布绑定。 */
    public Mono<List<ComicDramaDtos.CanvasBinding>> listCanvasBindings(String projectId) {
        return withProject(projectId, () -> repository.listCanvasBindings(projectId).collectList());
    }

    /** 创建或更新漫剧实体与无限画布节点绑定。 */
    public Mono<ComicDramaDtos.CanvasBinding> bindCanvas(ComicDramaDtos.BindCanvasRequest request) {
        ComicDramaDtos.CanvasBinding binding = new ComicDramaDtos.CanvasBinding(id(), request.entityType(), request.entityId(),
                request.canvasProjectId(), request.nodeId(), new JSONObject(), OffsetDateTime.now(), OffsetDateTime.now());
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, request.projectId(), request.expectedRevision())
                        .then(Mono.zip(projectAssetService.getProject(request.canvasProjectId()),
                                repository.existsProjectEntity(request.projectId(), request.entityType(), request.entityId())))
                        .flatMap(tuple -> {
                            if (!tuple.getT2()) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "绑定实体不存在或不属于当前项目"));
                            }
                            if (!canvasContainsNode(tuple.getT1(), request.nodeId())) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "画布节点不存在"));
                            }
                            return repository.bindCanvas(request.projectId(), binding);
                        })
                        .flatMap(saved -> advance(userId, request.projectId(), request.expectedRevision())
                                .then(repository.refreshProjectProductionStatus(request.projectId())).thenReturn(saved))));
    }

    /** 单次资产图生成最多引用的已有资产图数量。 */
    static final int MAX_REFERENCE_ASSET_IMAGES = 8;

    /**
     * 读取生成设置里的参考资产版本，并保持用户选择的顺序。
     *
     * @param settings 生成设置
     * @return 资产版本标识；未选择时为空
     */
    static List<String> referenceAssetVersionIds(JSONObject settings) {
        if (settings == null || !settings.containsKey("referenceAssetVersionIds")) {
            return List.of();
        }
        Object raw = settings.get("referenceAssetVersionIds");
        if (raw == null) {
            return List.of();
        }
        JSONArray array;
        if (raw instanceof JSONArray jsonArray) {
            array = jsonArray;
        } else if (raw instanceof List<?> list) {
            array = new JSONArray(list);
        } else {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "参考资产图格式不正确");
        }
        if (array.isEmpty()) {
            return List.of();
        }
        if (array.size() > MAX_REFERENCE_ASSET_IMAGES) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "参考资产图最多 " + MAX_REFERENCE_ASSET_IMAGES + " 张");
        }
        List<String> versionIds = new ArrayList<>();
        for (int index = 0; index < array.size(); index++) {
            String versionId = array.getString(index);
            if (versionId == null || !versionId.equals(versionId.trim()) || versionId.isEmpty() || versionId.length() > 64) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "参考资产图标识不合法");
            }
            if (versionIds.contains(versionId)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "参考资产图不能重复");
            }
            versionIds.add(versionId);
        }
        return List.copyOf(versionIds);
    }

    /**
     * 按选择顺序解析当前项目内已完成的资产图。
     *
     * @param projectId 漫剧项目标识
     * @param versionIds 用户选择的资产版本
     * @return 可提交的参考图
     */
    private Mono<List<AiTaskDtos.AiTaskMediaReference>> generatedAssetImageReferences(String projectId, List<String> versionIds) {
        if (versionIds.isEmpty()) {
            return Mono.just(List.of());
        }
        return repository.listGeneratedAssetImages(projectId, versionIds).collectList().map(found -> {
            Map<String, AiTaskDtos.AiTaskMediaReference> referencesByVersionId = new LinkedHashMap<>();
            for (AiTaskDtos.AiTaskMediaReference reference : found) {
                referencesByVersionId.putIfAbsent(reference.id(), reference);
            }
            List<AiTaskDtos.AiTaskMediaReference> ordered = new ArrayList<>();
            for (String versionId : versionIds) {
                AiTaskDtos.AiTaskMediaReference reference = referencesByVersionId.get(versionId);
                if (reference == null) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, "所选资产图不存在或还没有可用图片");
                }
                ordered.add(reference);
            }
            return List.copyOf(ordered);
        });
    }

    /** 镜头视频路由解析结果。 */
    record ResolvedVideoMode(String mode, String warning) {
    }

    /** 读取视频模型路由能力及参考图上限；单测未 stub 新方法时兼容回退 modelCapabilities。 */
    private Mono<AiTaskService.VideoModelRoutingInfo> resolveVideoRoutingInfo(Long userId, String model) {
        Mono<AiTaskService.VideoModelRoutingInfo> infoMono = aiTaskService.videoModelRoutingInfo(userId, model);
        if (infoMono != null) {
            return infoMono.defaultIfEmpty(AiTaskService.VideoModelRoutingInfo.ofCapabilities(Set.of()));
        }
        return aiTaskService.modelCapabilities(userId, model)
                .defaultIfEmpty(Set.of())
                .map(AiTaskService.VideoModelRoutingInfo::ofCapabilities);
    }

    /**
     * 按参考图数量、模型能力集合及默认上限确定性解析视频生成模式。
     */
    static ResolvedVideoMode resolveShotVideoMode(int refCount, Set<String> capabilities, int shotNumber) {
        int defaultMax = com.novanovastudio.dto.VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT;
        return resolveShotVideoMode(refCount, capabilities, defaultMax, defaultMax, shotNumber);
    }

    /**
     * 按参考图数量、模型能力集合与实际参考图上限确定性解析视频生成模式，禁止在有参考图时悄悄退化为 text-to-video。
     */
    static ResolvedVideoMode resolveShotVideoMode(int refCount, Set<String> capabilities,
                                                  int maxImageToVideoImages, int maxReferenceToVideoImages,
                                                  int shotNumber) {
        Set<String> caps = capabilities == null ? Set.of() : capabilities;
        boolean supportsT2v = caps.contains(VideoGenerationMode.TEXT_TO_VIDEO);
        boolean supportsI2v = caps.contains(VideoGenerationMode.IMAGE_TO_VIDEO);
        boolean supportsR2v = caps.contains(VideoGenerationMode.REFERENCE_TO_VIDEO);
        if (refCount <= 0) {
            if (!caps.isEmpty() && !supportsT2v) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                        "镜头" + shotNumber + "：当前无可用参考图，且所选视频模型不支持文生视频，请先补齐资产图或切换模型");
            }
            return new ResolvedVideoMode(VideoGenerationMode.TEXT_TO_VIDEO,
                    "镜头" + shotNumber + "：当前无可用参考图，将按文生视频生成（建议先补齐角色/场景资产图以保持一致性）");
        }
        if (!supportsI2v && !supportsR2v) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                    "镜头" + shotNumber + "：已关联 " + refCount + " 张参考图，但所选视频模型不支持图生视频或参考图生视频，严禁退化为文生视频，请切换支持参考图的视频模型");
        }
        if (refCount > 1) {
            if (supportsR2v) {
                if (maxReferenceToVideoImages > 0 && refCount > maxReferenceToVideoImages) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID,
                            "镜头" + shotNumber + "：已关联 " + refCount + " 张参考图，超出所选视频模型上限（最多 "
                                    + maxReferenceToVideoImages + " 张），请精简关联资产或更换模型");
                }
                return new ResolvedVideoMode(VideoGenerationMode.REFERENCE_TO_VIDEO, "");
            }
            if (maxImageToVideoImages <= 1) {
                return new ResolvedVideoMode(VideoGenerationMode.IMAGE_TO_VIDEO,
                        "镜头" + shotNumber + "：所选视频模型在图生视频模式下仅支持单张参考图，多资产一致性可能减弱");
            }
            if (refCount > maxImageToVideoImages) {
                throw new BusinessException(ErrorCode.PARAM_INVALID,
                        "镜头" + shotNumber + "：已关联 " + refCount + " 张参考图，超出所选视频模型上限（最多 "
                                + maxImageToVideoImages + " 张），请精简关联资产或更换模型");
            }
            return new ResolvedVideoMode(VideoGenerationMode.IMAGE_TO_VIDEO, "");
        }
        return supportsI2v
                ? new ResolvedVideoMode(VideoGenerationMode.IMAGE_TO_VIDEO, "")
                : new ResolvedVideoMode(VideoGenerationMode.REFERENCE_TO_VIDEO, "");
    }

    /** 在发生计费前校验生成目标并构建可追踪的媒体计划。 */
    private Mono<GenerationPlan> prepareSingleGeneration(ComicDramaDtos.CreateGenerationTaskRequest request,
                                                          String targetId, String mediaType,
                                                          AiTaskService.VideoModelRoutingInfo routing) {
        if ("shot".equals(request.targetType())) {
            Mono<List<ComicDramaRepository.ShotReferenceImage>> references = "video".equals(mediaType)
                    ? repository.listShotReferencesForVideo(request.projectId(), targetId)
                    : repository.listShotAssetReferenceImages(request.projectId(), targetId).collectList();
            return Mono.zip(repository.getLatestPrompt(request.projectId(), targetId)
                            .switchIfEmpty(notFound("镜头尚无已采用的提示词版本")), references,
                    repository.getShot(request.projectId(), targetId).switchIfEmpty(notFound("镜头不存在")))
                    .map(tuple -> {
                        ComicDramaDtos.PromptVersion version = tuple.getT1();
                        List<ComicDramaRepository.ShotReferenceImage> images = tuple.getT2();
                        boolean referenceImagesChanged = "video".equals(mediaType)
                                && ComicDramaPromptReferences.hasReferenceChanges(version, images);
                        // 图片任务只使用资产图片，重新编号并裁剪为首帧静帧提示词；视频若参考图已变化则按当前参考图同步说明并重映射行内 @图片N 引用。
                        String body = ComicDramaPromptReferences.body(version);
                        if (!"video".equals(mediaType) || referenceImagesChanged) {
                            JSONArray savedRefs = version.sourceSnapshot() == null
                                    ? null : version.sourceSnapshot().getJSONArray("referenceImages");
                            body = ComicDramaPromptReferences.remapInlineImageRefs(
                                    body, savedRefs, ComicDramaPromptReferences.mapping(images));
                        }
                        JSONObject promptSnapshot = ComicDramaPromptReferences.snapshot(
                                body, images, new JSONObject());
                        promptSnapshot.put("promptVersionId", version.id());
                        String prompt;
                        if (!"video".equals(mediaType)) {
                            prompt = ComicDramaPromptReferences.extractFirstFrameImagePrompt(body, images);
                        } else {
                            prompt = !referenceImagesChanged
                                    ? version.prompt()
                                    : ComicDramaPromptReferences.fullPrompt(promptSnapshot);
                        }
                        String videoSeconds = "video".equals(mediaType)
                                && Boolean.TRUE.equals(request.settings().getBoolean("usePlannedShotDuration"))
                                ? plannedShotVideoSeconds(tuple.getT3().durationSeconds()) : null;
                        List<String> warnings = new ArrayList<>();
                        String resolvedVideoMode = null;
                        if ("video".equals(mediaType)) {
                            ResolvedVideoMode resolved = resolveShotVideoMode(
                                    images.size(), routing.capabilities(),
                                    routing.maxImageToVideoImages(), routing.maxReferenceToVideoImages(),
                                    tuple.getT3().shotNumber());
                            resolvedVideoMode = resolved.mode();
                            if (StringUtils.hasText(resolved.warning())) {
                                warnings.add(resolved.warning());
                            }
                        }
                        if (referenceImagesChanged) {
                            warnings.add("镜头" + tuple.getT3().shotNumber() + "：参考图片已变化，可继续使用原提示词生成，或先修改最终提示词");
                        }
                        if ("video".equals(mediaType)) {
                            String durationMismatch = detectTimelineDurationMismatch(prompt, tuple.getT3().durationSeconds());
                            if (durationMismatch != null) {
                                warnings.add("镜头" + tuple.getT3().shotNumber() + "：" + durationMismatch);
                            }
                        }
                        String warningMessage = String.join("；", warnings);
                        return generationPlan(request, targetId, mediaType, prompt,
                                images.stream().map(ComicDramaRepository.ShotReferenceImage::reference).toList(), promptSnapshot,
                                videoSeconds, referenceImagesChanged, warningMessage, resolvedVideoMode);
                    });
        } else if ("assetVersion".equals(request.targetType())) {
            List<String> referenceVersionIds = "image".equals(mediaType) ? referenceAssetVersionIds(request.settings()) : List.of();
            return Mono.zip(
                    repository.getAssetVersion(request.projectId(), targetId).switchIfEmpty(notFound("资产版本不存在")),
                    repository.getSettings(request.projectId())
            ).flatMap(vt -> {
                ComicDramaDtos.AssetVersion version = vt.getT1();
                ComicDramaDtos.ProductionSettings settings = vt.getT2();
                return repository.getAsset(request.projectId(), version.assetId()).switchIfEmpty(notFound("视觉资产不存在"))
                        .flatMap(asset -> Mono.zip(
                                        generatedAssetImageReferences(request.projectId(), referenceVersionIds),
                                        resolveEffectiveAssetVisualDescription(request.projectId(), asset, version))
                                .flatMap(pair -> {
                                    List<AiTaskDtos.AiTaskMediaReference> references = pair.getT1();
                                    String effectiveDesc = pair.getT2();
                                    String effectiveStyle = StringUtils.hasText(request.settings().getString("visualStyle"))
                                            ? request.settings().getString("visualStyle") : settings.visualStyle();
                                    String eraAtmosphere = text(settings.eraAtmosphere());
                                    String displayName = ComicDramaPromptReferences.formatAssetDisplayName(
                                            asset.name(), version.versionName());
                                    String renderedPrompt = storyboardAgentService.renderAssetImagePromptText(
                                            asset.assetType(), displayName, effectiveDesc, effectiveStyle,
                                            request.settings().getString("sceneViewMode"), eraAtmosphere);
                                    JSONObject snapMeta = new JSONObject();
                                    snapMeta.put("appearanceDescription", effectiveDesc);
                                    snapMeta.put("eraAtmosphere", eraAtmosphere);
                                    return (references.isEmpty() ? Mono.<Void>empty() : aiTaskService.requireImageToImage(request.model()))
                                            .thenReturn(generationPlan(request, targetId, mediaType,
                                                    renderedPrompt, references, snapMeta, null, false, "", null));
                                }));
            });
        } else {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "生成目标仅支持shot或assetVersion"));
        }
    }

    /**
     * 保存实际提交的提示词、引用映射和媒体计划。
     */
    private GenerationPlan generationPlan(ComicDramaDtos.CreateGenerationTaskRequest request, String targetId,
            String mediaType, String prompt, List<AiTaskDtos.AiTaskMediaReference> references, JSONObject promptSnapshot,
            String videoSeconds, boolean referenceImagesChanged, String warningMessage, String resolvedVideoMode) {
            JSONObject snapshot = new JSONObject(request.settings());
            snapshot.remove("usePlannedShotDuration");
            snapshot.putAll(promptSnapshot);
            snapshot.put("prompt", prompt);
            snapshot.put("model", request.model());
            snapshot.put("targetType", request.targetType());
            if (videoSeconds != null) {
                snapshot.put("seconds", videoSeconds);
            }
            int refCount = references == null ? 0 : references.size();
            if ("video".equals(mediaType)) {
                snapshot.put("referenceCount", refCount);
                if (StringUtils.hasText(resolvedVideoMode)) {
                    snapshot.put("videoGenerationMode", resolvedVideoMode);
                }
            } else if (refCount > 0) {
                snapshot.put("referenceCount", refCount);
            }
            ComicDramaDtos.MediaResult media = new ComicDramaDtos.MediaResult(id(), request.targetType(), targetId,
                    mediaType, null, snapshot, new JSONObject(), "queued", false, "",
                    OffsetDateTime.now(), OffsetDateTime.now());
            return new GenerationPlan(media, prompt, references, videoSeconds, referenceImagesChanged, warningMessage, resolvedVideoMode);
    }

    /**
     * 在持久化和提交任何任务前逐个报价，保证整批输入都满足所选模型限制。
     * @param request CreateGenerationTaskRequest 批量生成参数
     * @param plans List 每个目标的实际素材计划
     * @param mediaType String 媒体类型
     * @return Mono<BigDecimal> 全部目标的精确总价
     */
    private Mono<BigDecimal> quoteGenerationPlans(ComicDramaDtos.CreateGenerationTaskRequest request,
            List<GenerationPlan> plans, String mediaType) {
        return quoteGenerationPlansByMediaId(request, plans, mediaType)
                .map(quoted -> quoted.values().stream()
                        .reduce(BigDecimal.ZERO, (total, amount) -> CreditAmounts.of(total.add(amount))));
    }

    /**
     * 按媒体记录标识分别报价并保留各子任务的预扣额度。
     * @param request CreateGenerationTaskRequest 批量生成参数
     * @param plans List 每个目标的实际素材计划
     * @param mediaType String 媒体类型
     * @return Mono<Map<String, BigDecimal>> 媒体记录ID到预扣额度的映射
     */
    private Mono<Map<String, BigDecimal>> quoteGenerationPlansByMediaId(ComicDramaDtos.CreateGenerationTaskRequest request,
            List<GenerationPlan> plans, String mediaType) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> aiTaskService.modelCapabilities(userId, request.model()).defaultIfEmpty(Set.of()))
                .flatMap(capabilities -> Flux.fromIterable(plans)
                        .concatMap(plan -> aiTaskService.quoteTaskCredits(generationTaskRequest(request, plan, mediaType, capabilities))
                                .map(amount -> Map.entry(plan.media().id(), amount == null ? BigDecimal.ZERO : CreditAmounts.of(amount))))
                        .collectList()
                        .map(entries -> {
                            Map<String, BigDecimal> quoted = new LinkedHashMap<>();
                            for (Map.Entry<String, BigDecimal> entry : entries) {
                                quoted.merge(entry.getKey(), entry.getValue(), (a, b) -> CreditAmounts.of(a.add(b)));
                            }
                            return quoted;
                        }));
    }

    /**
     * 为报价与提交构造相同的参数，多图且模型支持时自动路由 reference-to-video。
     */
    private AiTaskDtos.CreateAiTaskRequest generationTaskRequest(ComicDramaDtos.CreateGenerationTaskRequest request,
            GenerationPlan plan, String mediaType) {
        return generationTaskRequest(request, plan, mediaType, Set.of());
    }

    private AiTaskDtos.CreateAiTaskRequest generationTaskRequest(ComicDramaDtos.CreateGenerationTaskRequest request,
            GenerationPlan plan, String mediaType, Set<String> capabilities) {
        Map<String, Object> parameters = new LinkedHashMap<>(request.settings());
        parameters.remove("usePlannedShotDuration");
        parameters.remove("sceneViewMode");
        if (plan.videoSeconds() != null) {
            parameters.put("seconds", plan.videoSeconds());
        }
        String videoMode = null;
        if ("video".equals(mediaType)) {
            if (StringUtils.hasText(plan.resolvedVideoMode())) {
                videoMode = plan.resolvedVideoMode();
            } else {
                String mode = (String) parameters.get("videoGenerationMode");
                int refCount = plan.references() == null ? 0 : plan.references().size();
                boolean supportsRef = capabilities != null && capabilities.contains(VideoGenerationMode.REFERENCE_TO_VIDEO);
                videoMode = !StringUtils.hasText(mode) || VideoGenerationMode.TEXT_TO_VIDEO.equals(mode)
                        ? (refCount > 1 && supportsRef
                                ? VideoGenerationMode.REFERENCE_TO_VIDEO
                                : (refCount > 0 ? VideoGenerationMode.IMAGE_TO_VIDEO : VideoGenerationMode.TEXT_TO_VIDEO))
                        : mode;
            }
            parameters.put("videoGenerationMode", videoMode);
        }
        return new AiTaskDtos.CreateAiTaskRequest(mediaType, plan.prompt(), request.model(), parameters,
                plan.references(), null, AiTaskSources.COMIC_DRAMA, videoMode);
    }

    private static final Pattern TIMELINE_DURATION_HEADER_PATTERN = Pattern.compile(
            "【分镜时间轴\\s*[（(]\\s*(\\d+)\\s*秒\\s*[）)]\\s*】");

    /** 检查提示词时间轴声明秒数是否与当前镜头规划时长一致。 */
    private static String detectTimelineDurationMismatch(String prompt, BigDecimal plannedSeconds) {
        if (!StringUtils.hasText(prompt) || plannedSeconds == null) {
            return null;
        }
        Matcher matcher = TIMELINE_DURATION_HEADER_PATTERN.matcher(prompt);
        if (!matcher.find()) {
            return null;
        }
        int promptSeconds = Integer.parseInt(matcher.group(1));
        int shotSeconds = Math.max(1, plannedSeconds.setScale(0, RoundingMode.HALF_UP).intValue());
        if (promptSeconds != shotSeconds) {
            return "提示词时间轴为 " + promptSeconds + " 秒，但镜头规划时长为 " + shotSeconds + " 秒，建议重写同步";
        }
        return null;
    }

    /**
     * 将批量视频镜头的规划时长转换为底层任务支持的正整数秒（小数秒四舍五入对齐提示词合成口径）。
     */
    private String plannedShotVideoSeconds(BigDecimal durationSeconds) {
        if (durationSeconds == null || durationSeconds.compareTo(BigDecimal.ZERO) <= 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "批量视频生成要求镜头规划时长大于零");
        }
        int seconds = Math.max(1, durationSeconds.setScale(0, RoundingMode.HALF_UP).intValue());
        return Integer.toString(seconds);
    }

    /** 执行单个已预先持久化的媒体计划。 */
    private Mono<ComicDramaDtos.MediaResult> executeSingleGeneration(ComicDramaDtos.CreateGenerationTaskRequest request,
                                                                      GenerationPlan plan, String mediaType) {
        String targetId = plan.media().targetId();
        String prompt = plan.prompt();
        List<AiTaskDtos.AiTaskMediaReference> references = plan.references();
        java.util.function.Function<AiTaskDtos.AiGenerationTaskResponse, Mono<Void>> attachTask = created ->
                repository.attachMediaTask(request.projectId(), plan.media().id(), created.id(), normalizeMediaStatus(created.status()))
                        .flatMap(rows -> rows == 1 ? Mono.empty() : conflict());
        Mono<AiTaskDtos.AiGenerationTaskResponse> task;
        if ("image".equals(mediaType) && "assetVersion".equals(request.targetType())) {
            task = Mono.zip(repository.getAssetVersion(request.projectId(), targetId), repository.getSettings(request.projectId()))
                    .flatMap(tuple -> repository.getAsset(request.projectId(), tuple.getT1().assetId()).flatMap(asset -> {
                        ComicDramaDtos.AssetVersion version = tuple.getT1();
                        ComicDramaDtos.ProductionSettings settings = tuple.getT2();
                        return resolveEffectiveAssetVisualDescription(request.projectId(), asset, version)
                                .flatMap(effectiveDesc -> {
                                    String displayName = ComicDramaPromptReferences.formatAssetDisplayName(
                                            asset.name(), version.versionName());
                                    String eraAtmosphere = text(settings.eraAtmosphere());
                                    return storyboardAgentService.createAssetImageTask(new StoryboardDtos.CreateAssetImageTaskRequest(
                                            request.projectId(), new StoryboardDtos.StoryboardAsset(targetId, asset.assetType(),
                                            displayName, effectiveDesc),
                                            StringUtils.hasText(request.settings().getString("visualStyle"))
                                                    ? request.settings().getString("visualStyle") : settings.visualStyle(),
                                            request.model(), new StoryboardDtos.AssetImageSettings(
                                            request.settings().getString("quality"), request.settings().getString("resolution"),
                                            request.settings().getString("size"), request.settings().getString("sceneViewMode"),
                                            eraAtmosphere)), references, AiTaskSources.COMIC_DRAMA, attachTask);
                                });
                    }));
        } else {
            task = currentUserProvider.currentUserId()
                    .flatMap(userId -> aiTaskService.modelCapabilities(userId, request.model()).defaultIfEmpty(Set.of()))
                    .flatMap(caps -> aiTaskService.createTask(generationTaskRequest(request, plan, mediaType, caps), attachTask));
        }
        return task.map(created -> new ComicDramaDtos.MediaResult(plan.media().id(), plan.media().targetType(), targetId,
                        mediaType, created.id(), plan.media().inputSnapshot(), new JSONObject(),
                        normalizeMediaStatus(created.status()), false, "", plan.media().createdAt(), OffsetDateTime.now()))
                .onErrorResume(exception -> {
                    String reason = StringUtils.hasText(exception.getMessage()) ? exception.getMessage() : "AI任务创建失败";
                    ComicDramaDtos.MediaResult failed = new ComicDramaDtos.MediaResult(plan.media().id(),
                            plan.media().targetType(), targetId, mediaType, plan.media().taskId(), plan.media().inputSnapshot(),
                            new JSONObject(), "failed", false, reason, plan.media().createdAt(), OffsetDateTime.now());
                    return repository.failMediaResult(request.projectId(), plan.media().id(), reason).thenReturn(failed);
                });
    }

    /** 判断归属已验证的画布中是否存在目标节点。 */
    private boolean canvasContainsNode(JSONObject canvas, String nodeId) {
        JSONObject scene = canvas == null ? null : canvas.getJSONObject("scene");
        return scene != null && scene.getJSONArray("nodes") != null
                && scene.getJSONArray("nodes").stream()
                .filter(JSONObject.class::isInstance).map(JSONObject.class::cast)
                .anyMatch(node -> nodeId.equals(node.getString("id")));
    }

    /** 媒体生成前已完成权限与输入校验的持久化计划。 */
    private record GenerationPlan(ComicDramaDtos.MediaResult media, String prompt,
                                  List<AiTaskDtos.AiTaskMediaReference> references, String videoSeconds,
                                  boolean referenceImagesChanged, String warningMessage, String resolvedVideoMode) {
    }

    /**
     * 校验镜头草稿的资产引用，并构建项目资产与版本计划。
     * <p>
     * 资产必须先按剧本实体对齐再复用：分镜 Agent 每次拆分都会自己编一套资产标识，直接按该标识插入的话，
     * 同一个角色会被拆出多条资产。这里先按名称匹配剧本人物 / 地点写入 {@code sourceEntityId}，
     * 再优先按「类型 + 实体标识」、其次按「类型 + 名称」复用项目已有资产，并优先复用其已有非归档版本
     * （优先带图或生图中的版本），避免后续分集绑到新的空「初始版本」导致已有资产图丢失。
     *
     * @param projectId 所属共享剧本项目ID
     * @param draftId 镜头草稿ID
     * @param scriptProject 共享剧本详情
     * @param response 镜头草稿内容
     * @return 草稿资产标识到资产及版本落库计划的映射
     */
    /**
     * 解析资产生图与快照共用的有效视觉描述：
     * 若为关联剧本的角色资产且当前描述未显式包含性别语义，则自动从剧本人物读取最新 gender 前置注入。
     */
    private Mono<String> resolveEffectiveAssetVisualDescription(String projectId, ComicDramaDtos.Asset asset,
                                                                ComicDramaDtos.AssetVersion version) {
        String baseDesc = effectiveAppearanceDescription(asset, version);
        if (asset == null || !"character".equals(asset.assetType()) || hasExplicitGenderText(baseDesc)) {
            return Mono.just(baseDesc);
        }
        return repository.findScriptCharacterGender(projectId, asset.sourceEntityId(), asset.name())
                .map(gender -> prependGenderDescription(baseDesc, gender))
                .defaultIfEmpty(baseDesc);
    }

    /** 检查描述中是否已包含显式性别声明，避免重复拼接。 */
    static boolean hasExplicitGenderText(String description) {
        if (!StringUtils.hasText(description)) {
            return false;
        }
        String text = description.trim();
        return text.matches("(?s).*(性别特征|性别)[：:].*")
                || text.startsWith("男性") || text.startsWith("女性")
                || text.startsWith("成年男性") || text.startsWith("成年女性")
                || text.startsWith("年轻男性") || text.startsWith("年轻女性")
                || text.startsWith("中年男性") || text.startsWith("中年女性")
                || text.startsWith("老年男性") || text.startsWith("老年女性")
                || text.startsWith("无性别") || text.startsWith("中性气质")
                || text.contains("偏男性特征") || text.contains("偏女性特征");
    }

    /** 为缺少性别声明的视觉描述前置剧本角色性别语义。 */
    static String prependGenderDescription(String baseDesc, String rawGender) {
        String label = ScriptDtos.Character.genderVisualLabel(rawGender);
        if (!StringUtils.hasText(label) || hasExplicitGenderText(baseDesc)) {
            return text(baseDesc);
        }
        String prefix = "性别特征：" + label;
        return StringUtils.hasText(baseDesc) ? prefix + "；" + baseDesc.trim() : prefix;
    }

    /**
     * 保守唯一别名匹配：当拆镜 Agent 输出「陈钥/第164号」等带分隔符称呼时，
     * 仅在拆段后能唯一命中剧本正式人物名集合中的 1 个名字时复用，避免分裂出无性别重复资产。
     */
    static String matchCharacterName(String rawName, Map<String, String> exactMap) {
        if (!StringUtils.hasText(rawName) || exactMap == null || exactMap.isEmpty()) {
            return null;
        }
        String trimmed = rawName.trim();
        if (exactMap.containsKey(trimmed)) {
            return exactMap.get(trimmed);
        }
        String[] parts = trimmed.split("[/／|｜(（【\\[]");
        Set<String> matchedIds = new LinkedHashSet<>();
        for (String part : parts) {
            String candidate = part.replaceAll("[)）】\\]]+$", "").trim();
            if (!StringUtils.hasText(candidate) || candidate.matches("^第?\\d+[号集章]?$")) {
                continue;
            }
            String id = exactMap.get(candidate);
            if (id != null) {
                matchedIds.add(id);
            }
        }
        return matchedIds.size() == 1 ? matchedIds.iterator().next() : null;
    }

    private Mono<Map<String, DraftAssetPlan>> buildDraftAssetPlans(String projectId, String draftId,
                                                                   ScriptDtos.ProjectDetail scriptProject,
                                                                   StoryboardDtos.GenerateStoryboardResponse response) {
        Map<String, StoryboardDtos.StoryboardAsset> sources = validateDraftAssetReferences(response);
        return repository.listAssets(projectId, null).collectList().flatMap(existing -> {
            Map<String, String> characterIds = new LinkedHashMap<>();
            scriptProject.characters().forEach(character -> characterIds.putIfAbsent(character.name().trim(), character.id()));
            Map<String, String> locationIds = new LinkedHashMap<>();
            scriptProject.locations().forEach(location -> locationIds.putIfAbsent(location.name().trim(), location.id()));
            Map<String, ComicDramaDtos.Asset> byEntity = new LinkedHashMap<>();
            Map<String, ComicDramaDtos.Asset> byName = new LinkedHashMap<>();
            Map<String, ComicDramaDtos.Asset> propByNormalizedName = new LinkedHashMap<>();
            for (ComicDramaDtos.Asset asset : existing) {
                if (StringUtils.hasText(asset.sourceEntityId())) {
                    byEntity.putIfAbsent(asset.assetType() + "\u0000" + asset.sourceEntityId(), asset);
                }
                byName.putIfAbsent(asset.assetType() + "\u0000" + asset.name().trim(), asset);
                if ("prop".equals(asset.assetType())) {
                    String norm = ComicDramaShotBreakdownPlanner.normalizePropName(asset.name());
                    if (!norm.isEmpty()) {
                        propByNormalizedName.putIfAbsent(norm, asset);
                    }
                }
            }
            Map<String, String> resolvedEntityIds = new LinkedHashMap<>();
            Map<String, String> normalizedNamesBySourceId = new LinkedHashMap<>();
            Map<String, ComicDramaDtos.Asset> reusedBySourceId = new LinkedHashMap<>();
            Map<String, ComicDramaDtos.Asset> plannedNewByNormalizedKey = new LinkedHashMap<>();
            Set<String> reusedAssetIds = new LinkedHashSet<>();
            for (StoryboardDtos.StoryboardAsset source : sources.values()) {
                String name = source.name().trim();
                String normalizedName = switch (source.kind()) {
                    case "scene" -> ComicDramaShotBreakdownPlanner.normalizeSceneLocationName(name, "", locationIds);
                    case "prop" -> ComicDramaShotBreakdownPlanner.normalizePropName(name);
                    default -> name;
                };
                if (!normalizedName.isEmpty()) {
                    normalizedNamesBySourceId.put(source.id(), normalizedName);
                }
                // 道具支持归一化名称去重复用；人物支持保守唯一别名匹配；场景先做正式地点名归一。
                String sourceEntityId = switch (source.kind()) {
                    case "character" -> matchCharacterName(name, characterIds);
                    case "scene" -> locationIds.get(normalizedName);
                    default -> null;
                };
                if (sourceEntityId != null) {
                    resolvedEntityIds.put(source.id(), sourceEntityId);
                }
                ComicDramaDtos.Asset reused = sourceEntityId == null ? null
                        : byEntity.get(source.kind() + "\u0000" + sourceEntityId);
                if (reused == null) {
                    reused = byName.get(source.kind() + "\u0000" + name);
                }
                if (reused == null && !normalizedName.isEmpty()) {
                    reused = byName.get(source.kind() + "\u0000" + normalizedName);
                }
                if (reused == null && "prop".equals(source.kind()) && !normalizedName.isEmpty()) {
                    reused = propByNormalizedName.get(normalizedName);
                }
                if (reused != null) {
                    reusedBySourceId.put(source.id(), reused);
                    reusedAssetIds.add(reused.id());
                }
            }
            Mono<Map<String, ComicDramaDtos.AssetVersion>> reusableVersionsMono = reusedAssetIds.isEmpty()
                    ? Mono.just(Map.of())
                    : repository.listPreferredReusableAssetVersions(projectId, new ArrayList<>(reusedAssetIds))
                            .collectList()
                            .map(versions -> {
                                Map<String, ComicDramaDtos.AssetVersion> byAssetId = new LinkedHashMap<>();
                                versions.forEach(version -> byAssetId.putIfAbsent(version.assetId(), version));
                                return byAssetId;
                            });
            return reusableVersionsMono.map(reusableVersions -> {
                Map<String, ScriptDtos.Character> characterById = new LinkedHashMap<>();
                scriptProject.characters().forEach(ch -> characterById.put(ch.id(), ch));
                Map<String, ScriptDtos.Location> locationById = new LinkedHashMap<>();
                scriptProject.locations().forEach(loc -> locationById.put(loc.id(), loc));
                Map<String, ComicDramaDtos.AssetVersion> plannedVersionByAssetId = new LinkedHashMap<>(reusableVersions);
                Map<String, DraftAssetPlan> plans = new LinkedHashMap<>();
                for (StoryboardDtos.StoryboardAsset source : sources.values()) {
                    String rawName = source.name().trim();
                    String normalizedName = normalizedNamesBySourceId.getOrDefault(source.id(), rawName);
                    String name = "scene".equals(source.kind()) && !normalizedName.isEmpty() ? normalizedName : rawName;
                    String sourceEntityId = resolvedEntityIds.get(source.id());
                    ComicDramaDtos.Asset reused = reusedBySourceId.get(source.id());
                    String dedupeKey = source.kind() + "\u0000" + (sourceEntityId != null ? sourceEntityId : normalizedName);
                    if (reused == null) {
                        ComicDramaDtos.Asset mergedNew = plannedNewByNormalizedKey.get(dedupeKey);
                        if (mergedNew != null) {
                            ComicDramaDtos.AssetVersion mergedVersion = plannedVersionByAssetId.get(mergedNew.id());
                            plans.put(source.id(), new DraftAssetPlan(mergedNew, mergedVersion, false, false));
                            continue;
                        }
                    }
                    String assetId = reused == null ? source.id() : reused.id();
                    // 复用已有资产沿用用户当前描述；首次创建资产时优先继承剧本人物/地点设定，不再让拆镜 Agent 盲抽覆盖。
                    String description;
                    JSONObject voicePreference = new JSONObject();
                    if (reused != null) {
                        description = text(reused.description());
                        voicePreference = reused.voicePreference() == null ? new JSONObject() : reused.voicePreference();
                    } else if ("character".equals(source.kind()) && sourceEntityId != null) {
                        ScriptDtos.Character ch = characterById.get(sourceEntityId);
                        description = buildCharacterVisualDescription(ch, source.description());
                        voicePreference = buildCharacterVoicePreference(ch);
                    } else if ("scene".equals(source.kind()) && sourceEntityId != null) {
                        description = buildLocationVisualDescription(locationById.get(sourceEntityId), source.description());
                    } else {
                        description = text(source.description());
                    }
                    ComicDramaDtos.Asset asset = new ComicDramaDtos.Asset(assetId, source.kind(), sourceEntityId, name,
                            description, voicePreference, "active",
                            reused == null ? 0 : reused.revision(), null, null);
                    if (reused == null) {
                        plannedNewByNormalizedKey.put(dedupeKey, asset);
                    }
                    ComicDramaDtos.AssetVersion existingVersion = plannedVersionByAssetId.get(assetId);
                    ComicDramaDtos.AssetVersion version;
                    boolean versionReused;
                    if (existingVersion != null) {
                        version = existingVersion;
                        versionReused = true;
                    } else {
                        JSONObject attributes = new JSONObject();
                        attributes.put("source", "shotDraft");
                        attributes.put("draftId", draftId);
                        version = new ComicDramaDtos.AssetVersion(id(), assetId, "默认外观",
                                "default", description, List.of(), attributes, "active", 0, null, null);
                        plannedVersionByAssetId.put(assetId, version);
                        versionReused = false;
                    }
                    plans.put(source.id(), new DraftAssetPlan(asset, version, reused != null, versionReused));
                }
                return plans;
            });
        });
    }

    /** 校验镜头草稿资产与镜头引用是一致的封闭集合。 */
    private Map<String, StoryboardDtos.StoryboardAsset> validateDraftAssetReferences(
            StoryboardDtos.GenerateStoryboardResponse response) {
        if (response == null || response.shots() == null || response.shots().isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿至少需要一个镜头");
        }
        Map<String, StoryboardDtos.StoryboardAsset> sources = new LinkedHashMap<>();
        for (StoryboardDtos.StoryboardAsset source : response.assets() == null
                ? List.<StoryboardDtos.StoryboardAsset>of() : response.assets()) {
            if (source == null || !StringUtils.hasText(source.id()) || !source.id().equals(source.id().trim())
                    || source.id().length() > 64
                    || !List.of("character", "scene", "prop").contains(source.kind())
                    || !StringUtils.hasText(source.name()) || source.name().length() > 200) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿包含不合法的视觉资产");
            }
            if (sources.putIfAbsent(source.id(), source) != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿的资产标识不能重复");
            }
        }
        for (StoryboardDtos.StoryboardShot shot : response.shots()) {
            if (shot == null || shot.assetIds() == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿的资产引用不完整");
            }
            LinkedHashSet<String> uniqueIds = new LinkedHashSet<>(shot.assetIds());
            if (uniqueIds.size() != shot.assetIds().size() || !sources.keySet().containsAll(uniqueIds)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "镜头草稿引用了重复或不存在的资产");
            }
        }
        return sources;
    }

    /**
     * 在镜头确认事务内持久化新增草稿资产及尚未存在的初始版本。
     *
     * @param projectId 所属共享剧本项目ID
     * @param plans 草稿资产及版本落库计划集合
     * @return 完成信号
     */
    private Mono<Void> persistDraftAssets(String projectId, java.util.Collection<DraftAssetPlan> plans) {
        Set<String> seenAssetIds = new LinkedHashSet<>();
        Set<String> seenVersionIds = new LinkedHashSet<>();
        return Flux.fromIterable(plans).concatMap(plan -> {
            // 同批归一化归并到同一新建资产时按 ID 去重，避免重复 INSERT 报 DATA_CONFLICT。
            Mono<Void> assetStep = plan.assetReused() || !seenAssetIds.add(plan.asset().id()) ? Mono.empty()
                    : repository.createShotDraftAsset(projectId, plan.asset())
                            .flatMap(inserted -> inserted == 1 ? Mono.<Void>empty()
                                    : Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT,
                                            "镜头草稿资产标识已存在，请重新生成草稿")));
            Mono<Void> versionStep = plan.versionReused() || !seenVersionIds.add(plan.version().id()) ? Mono.empty()
                    : repository.createShotDraftAssetVersion(plan.version())
                            .flatMap(inserted -> inserted == 1 ? Mono.<Void>empty() : conflict());
            return assetStep.then(versionStep);
        }).then();
    }

    /** 镜头草稿资产与其项目版本计划；复用已有资产或已有版本时跳过对应插入。 */
    private record DraftAssetPlan(ComicDramaDtos.Asset asset, ComicDramaDtos.AssetVersion version,
                                  boolean assetReused, boolean versionReused) {
    }

    /** 执行带项目乐观锁的通用写操作。 */
    private Mono<ComicDramaDtos.MutationResult> mutate(String projectId, long expectedRevision, Mono<?> mutation) {
        return currentUserProvider.currentUserId().flatMap(userId -> transactionalOperator.transactional(
                requireProjectRevision(userId, projectId, expectedRevision).then(mutation)
                        .then(advance(userId, projectId, expectedRevision))
                        .then(repository.refreshProjectProductionStatus(projectId)).then(requireProject(userId, projectId))
                        .map(this::mutationResult)));
    }

    /** 在严格项目归属校验后执行读取操作。 */
    private <T> Mono<T> withProject(String projectId, java.util.function.Supplier<Mono<T>> operation) {
        return currentUserProvider.currentUserId().flatMap(userId -> requireProject(userId, projectId).then(Mono.defer(operation)));
    }

    /** 校验漫剧项目归属。 */
    private Mono<ComicDramaRepository.ProjectRecord> requireProject(Long userId, String projectId) {
        return repository.getProject(userId, projectId).switchIfEmpty(notFound("漫剧项目不存在"));
    }

    /** 校验漫剧项目修订号。 */
    private Mono<ComicDramaRepository.ProjectRecord> requireProjectRevision(Long userId, String projectId, long expectedRevision) {
        return requireProject(userId, projectId).flatMap(project -> project.revision() == expectedRevision
                ? Mono.just(project) : conflict());
    }

    /** 使用乐观锁推进修订号。 */
    private Mono<Long> advance(Long userId, String projectId, long expectedRevision) {
        return repository.advanceRevision(userId, projectId, expectedRevision).switchIfEmpty(conflict());
    }

    /** 构造通用修订结果。 */
    private ComicDramaDtos.MutationResult mutationResult(ComicDramaRepository.ProjectRecord project) {
        return new ComicDramaDtos.MutationResult(project.projectId(), project.revision(), project.updatedAt());
    }

    /** 判断镜头草稿范围类型。 */
    private String scopeType(ComicDramaDtos.GenerateShotDraftRequest request) {
        return StringUtils.hasText(request.sceneId()) ? "scene" : StringUtils.hasText(request.episodeId()) ? "episode" : "project";
    }

    /** 读取镜头草稿范围标识。 */
    private String scopeId(ComicDramaDtos.GenerateShotDraftRequest request) {
        return StringUtils.hasText(request.sceneId()) ? request.sceneId() : StringUtils.hasText(request.episodeId()) ? request.episodeId() : null;
    }

    /** 创建稳定标识。 */
    private String id() {
        return UUID.randomUUID().toString();
    }

    /**
     * 把模型返回的单镜头秒数收进所选时长档。
     *
     * @param response 分镜生成结果
     * @param shotDuration 时长档位：short、medium、long
     * @return 时长已对齐的生成结果
     */
    private StoryboardDtos.GenerateStoryboardResponse alignShotDurations(
            StoryboardDtos.GenerateStoryboardResponse response, String shotDuration) {
        return new StoryboardDtos.GenerateStoryboardResponse(response.shots().stream()
                .map(shot -> new StoryboardDtos.StoryboardShot(shot.id(), shot.shotNumber(),
                        alignShotDuration(shotDuration, shot.durationSeconds()), shot.visualDescription(), shot.shotSize(),
                        shot.lightingAtmosphere(), shot.dialogueVoiceover(), shot.soundEffect(), shot.cameraMovement(),
                        shot.finalPrompt(), shot.assetIds(), shot.actionDescription(), shot.composition(),
                        shot.screenTextCallout()))
                .toList(), response.assets(), response.chargedCredits());
    }

    /**
     * 生成镜头数量要求。未指定数量时，用正文体量除以该档位的单镜头时长。
     *
     * @param shotCount 用户指定的镜头数量，未填时为 null
     * @param shotDuration 时长档位：short、medium、long
     * @param scriptContent 本次拆分的剧本正文
     * @return 镜头数量要求
     */
    static String shotPlanInstruction(Integer shotCount, String shotDuration, String scriptContent) {
        if (shotCount != null) {
            int capped = Math.min(StoryboardDtos.MAX_SHOT_COUNT, Math.max(1, shotCount));
            return "请拆分为约" + capped + "个镜头";
        }
        int count = estimateShotCount(shotDuration, scriptContent);
        return "请结合正文体量拆分为约" + count
                + "个镜头，把能在单镜头时长内演完的连续动作、对白和反应合并进同一镜头，只在场景、时间或叙事段落切换，或内容超出单镜头时长上限时才切下一镜";
    }

    /**
     * 按正文体量和单镜头时长估算镜头数量，并限制在单次自动估算上限以内。
     * <p>
     * 中文对白大约每秒 4 个字，动作描述按同样密度折成画面时间。简短按 5 秒、中等按 7 秒、超长按 12 秒，
     * 所以同一段正文在超长档的镜头数更少，在简短档更多。
     *
     * @param shotDuration 时长档位：short、medium、long
     * @param scriptContent 本次拆分的剧本正文
     * @return 落在 1 到 MAX_AUTO_SHOT_COUNT 之间的镜头数量
     */
    static int estimateShotCount(String shotDuration, String scriptContent) {
        int units = countScriptUnits(scriptContent);
        int unitsPerShot = preferredShotSecondsForLevel(shotDuration) * 4;
        if (units == 0) {
            return 1;
        }
        return Math.min(ComicDramaShotBreakdownPlanner.MAX_AUTO_SHOT_COUNT,
                Math.max(1, (units + unitsPerShot / 2) / unitsPerShot));
    }

    /**
     * 统计会占用画面时间的正文字数，不计空白和标点。
     *
     * @param scriptContent 剧本正文
     * @return 字数
     */
    static int countScriptUnits(String scriptContent) {
        if (!StringUtils.hasText(scriptContent)) {
            return 0;
        }
        int count = 0;
        for (int offset = 0; offset < scriptContent.length(); ) {
            int codePoint = scriptContent.codePointAt(offset);
            offset += Character.charCount(codePoint);
            if (Character.isWhitespace(codePoint)) {
                continue;
            }
            int type = Character.getType(codePoint);
            if (type == Character.CONNECTOR_PUNCTUATION || type == Character.DASH_PUNCTUATION
                    || type == Character.START_PUNCTUATION || type == Character.END_PUNCTUATION
                    || type == Character.INITIAL_QUOTE_PUNCTUATION || type == Character.FINAL_QUOTE_PUNCTUATION
                    || type == Character.OTHER_PUNCTUATION) {
                continue;
            }
            count++;
        }
        return count;
    }

    /**
     * 各时长档用于估算镜头数量的代表秒数。
     *
     * @param shotDuration 时长档位：short、medium、long、extraLong、ultraLong
     * @return 代表秒数
     */
    static int preferredShotSecondsForLevel(String shotDuration) {
        return switch (shotDuration) {
            case "short" -> 5;
            case "medium" -> 7;
            case "long" -> 12;
            case "extraLong" -> 30;
            case "ultraLong" -> 45;
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, "分镜头时长档位无效");
        };
    }

    /**
     * 生成传给分镜模型的单镜头时长要求。
     *
     * @param shotDuration 时长档位：short、medium、long、extraLong、ultraLong
     * @return 时长要求
     */
    static String shotDurationInstruction(String shotDuration) {
        return switch (shotDuration) {
            case "short" -> "每个镜头时长控制在 5 秒左右，只使用 4、5 或 6 秒，并以 5 秒为主";
            case "medium" -> "每个镜头时长控制在 5 到 8 秒";
            case "long" -> "每个镜头时长控制在 10 到 15 秒，不要短于 10 秒，也不要超过 15 秒；此类长片段应包含 2 到 4 个切镜或运镜节拍，shotSize 优先填写「多景别」，cameraMovement 填写多段调度走向（如：全景缓推至中景 → 硬切特写 → 切回近景）";
            case "extraLong" -> "每个镜头时长固定为 30 秒，所有镜头的 durationSeconds 统一填写 30；此类超长片段应包含 4 到 7 个连续切镜节拍，shotSize 优先填写「多景别」，cameraMovement 填写整段多镜头调度走向";
            case "ultraLong" -> "每个镜头时长固定为 45 秒，所有镜头的 durationSeconds 统一填写 45；此类超长片段应包含 7 到 10 个连续切镜节拍，shotSize 优先填写「多景别」，cameraMovement 填写整段多镜头调度走向";
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, "分镜头时长档位无效");
        };
    }

    /**
     * 将单镜头秒数限制在所选档位内。
     *
     * @param shotDuration 时长档位：short、medium、long、extraLong、ultraLong
     * @param seconds 模型返回的秒数
     * @return 落在该档区间内的秒数
     */
    static int alignShotDuration(String shotDuration, int seconds) {
        int minimum;
        int maximum;
        switch (shotDuration) {
            case "short" -> {
                minimum = 4;
                maximum = 6;
            }
            case "medium" -> {
                minimum = 5;
                maximum = 8;
            }
            case "long" -> {
                minimum = 10;
                maximum = 15;
            }
            case "extraLong" -> {
                minimum = 30;
                maximum = 30;
            }
            case "ultraLong" -> {
                minimum = 45;
                maximum = 45;
            }
            default -> throw new BusinessException(ErrorCode.PARAM_INVALID, "分镜头时长档位无效");
        }
        return Math.min(maximum, Math.max(minimum, seconds));
    }

    /** 删除前暂存的项目媒体文本。 */
    private record ProjectMedia(ComicDramaDtos.ProjectDeletion project, List<String> payloads) {
    }

    /**
     * 构造发给分镜提示词 Agent 的单镜指令（不再重复拼接 visualDescription，仅承载字幕规则、导演微调指令与语速提醒）。
     */
    static String buildComposeInstruction(ComicDramaDtos.Shot shot) {
        return buildComposeInstruction(shot, null, null);
    }

    static String buildComposeInstruction(ComicDramaDtos.Shot shot, String userInstruction, String mode) {
        List<String> parts = new ArrayList<>();
        if ("refine".equalsIgnoreCase(mode)) {
            parts.add("当前为局部精修模式：请以输入的 existingPrompt 为底稿，仅根据下方导演修改意见进行定向优化，保留其余满意的画面细节、参考图绑定与声音设计。");
        }
        if (StringUtils.hasText(userInstruction)) {
            parts.add("导演补充指令：" + userInstruction.trim());
        }
        List<DialogueLine> lines = parseDialogueLines(shot.dialogueVoiceover());
        int spokenChars = lines.stream().mapToInt(l -> countScriptUnits(l.text())).sum();
        int durationSec = shot.durationSeconds() == null ? 5 : Math.max(1, shot.durationSeconds().setScale(0, RoundingMode.HALF_UP).intValue());
        if (spokenChars > durationSec * 5) {
            parts.add("语速提醒：当前台词约 " + spokenChars + " 字，超出 " + durationSec + " 秒舒适语速上限（建议 ≤" + (durationSec * 5) + " 字），请紧凑安排停顿与吐字节奏，避免台词截尾。");
        }
        if (!shot.includeSubtitles()) {
            parts.add("本镜头不生成画面字幕：请在「【视觉风格与约束】」中明确写入「画面纯净无字幕、无文字、无水印」，「【分镜时间轴】」中不要出现任何字幕显示描述。");
        } else if (!lines.isEmpty()) {
            String texts = lines.stream().map(line -> "「" + line.text() + "」").collect(java.util.stream.Collectors.joining("、"));
            parts.add("本镜头需要生成画面字幕：请勿在「【视觉风格与约束】」写“无字幕/无文字”（仅写“画面无水印”），"
                    + "系统将在服务端确定性维护受控字幕段，你只需确保时间轴预留合理台词时段（台词：" + texts + "）。");
        } else {
            parts.add("本镜头需要生成画面字幕：请勿在「【视觉风格与约束】」写“无字幕/无文字”（仅写“画面无水印”）。");
        }
        return String.join("\n", parts);
    }

    /** 未开启字幕时的标准负向约束。 */
    private static final String NO_SUBTITLE_CONSTRAINT = "画面纯净无字幕、无文字、无水印";

    /** 开启字幕时保留的水印约束。 */
    private static final String WATERMARK_ONLY_CONSTRAINT = "画面无水印";

    /** 匹配完整的“画面纯净无字幕、无文字、无水印”短语，开启字幕时精确降级为“画面无水印”。 */
    private static final Pattern NO_SUBTITLE_CONSTRAINT_PATTERN = Pattern.compile(
            "画面纯净无字幕(?:[、，,]?无文字)?(?:[、，,]?无水印)?");

    /** 匹配“画面无水印”，关闭字幕时升级为完整无字幕约束。 */
    private static final Pattern WATERMARK_ONLY_PATTERN = Pattern.compile("画面无水印");

    /** 自动补齐或同步的字幕段落正则（兼容单句时间段、多句时间段及旧格式）。 */
    private static final Pattern AUTO_SUBTITLE_SEGMENT_PATTERN = Pattern.compile(
            "(?:\\r?\\n)?【字幕】[^\\r\\n]*"
            + "|(?:\\r?\\n)?(?:(?:\\d+(?:\\.\\d+)?\\s*[~～\\-—至到]\\s*\\d+(?:\\.\\d+)?\\s*秒(?:台词时段)?|仅在人物开口说出台词的对应时段)[，,]?)?画面底部居中同步显示清晰简洁的中文字幕(?:「[^」]*」)?，字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。"
            + "|(?:\\r?\\n)?(?:(?:\\d+(?:\\.\\d+)?\\s*[~～\\-—至到]\\s*\\d+(?:\\.\\d+)?\\s*秒|对应台词时段)显示中文字幕「[^」]*」[；;、，,]?)+画面底部居中、字体干净易读且不遮挡(?:人物面部|画面主体)(?:，其余无台词时段不显示字幕)?。");

    /** 提示词中表示禁止或关闭字幕的否定短语正则。 */
    private static final Pattern NEGATIVE_SUBTITLE_PHRASE_PATTERN = Pattern.compile(
            "(?:画面纯净)?(?:画面)?(?:无|不要|不显示|不出现|不含|禁止出现|禁止)(?:任何)?(?:文字[与和、]?|中文)?字幕(?:[、，,]?无文字)?[，、。]?");

    /** 受控独立字幕段落正则（单行受控正文，避免误吞后续“场景：”等旧格式行）。 */
    private static final Pattern CONTROLLED_SUBTITLE_SECTION_PATTERN = Pattern.compile(
            "(?:^|\\n)[ \\t]*【字幕约束】[ \\t]*\\n[^\\n【]*");

    /** AI 生成的纯字幕短子句正则：严格限定以逗号/分号/句号/换行边界切分，绝不跨时间戳删掉画面动作。 */
    private static final Pattern AI_SUBTITLE_SENTENCE_PATTERN = Pattern.compile(
            "[，,；;]?\\s*(?:仅在[^，。；！？\\r\\n]*|画面底部[^，。；！？\\r\\n]*|屏幕底部[^，。；！？\\r\\n]*)?(?:同步)?(?:显示|呈现|叠加|配有)(?:清晰简洁的)?(?:中文)?字幕(?:「[^」]*」)?(?:[，,][^。；！？\\r\\n]*不遮挡[^。；！？\\r\\n]*)?(?:[，,][^。；！？\\r\\n]*不显示字幕)?");

    /** 画面内容分段时间戳正则，兼容方案 A 括号景别（如 9-13秒（硬切回中近景）：...）与旧格式（2~4.5 秒：...）。 */
    private static final Pattern TIME_SLICE_PATTERN = Pattern.compile(
            "(\\d+(?:\\.\\d+)?)\\s*([~～\\-—至到])\\s*(\\d+(?:\\.\\d+)?)\\s*秒(?:\\s*[（(][^）)\\r\\n]*[）)])?\\s*[：:]([^；;\\r\\n]+)");

    /** 方案 A 声音设计段标题匹配，用于把自动补齐的字幕说明放在时间轴末尾而非声音段后面。 */
    private static final Pattern SOUND_SECTION_INSERT_PATTERN = Pattern.compile("\\n[ \\t]*\\n【声音设计】");

    /** 方案 A 分镜时间轴段标题匹配，用于定位风格约束段结束位置。 */
    private static final Pattern TIMELINE_SECTION_BOUNDARY_PATTERN = Pattern.compile("\\n[ \\t]*\\n【分镜时间轴");

    /** 对白行中的说话人前缀正则，例如 林承岳：名字想要，自己挣回来。 */
    private static final Pattern SPEAKER_PREFIX_PATTERN = Pattern.compile(
            "^([\\u4e00-\\u9fa5A-Za-z0-9·]{1,12})[：:]\\s*(.+)$");

    /** 说话动作关键词正则，用于无原文匹配时的兜底时间段识别。 */
    private static final Pattern SPEECH_CUE_PATTERN = Pattern.compile(
            "说出|开口|低声|沉声|喊|说道|台词|旁白|嘴唇开合|冷笑说|问道|轻声说|喝道");

    /** 解析后的单条对白（分离说话人前缀与纯字幕文本）。 */
    private record DialogueLine(String speaker, String text) {
    }

    /** 从画面内容解析出的单个时间片。 */
    private record TimeSlice(String rangeLabel, String content) {
    }

    /** 去除外层引号。 */
    private static String stripOuterQuotes(String value) {
        String s = value == null ? "" : value.trim();
        while (s.length() >= 2 && (
                (s.startsWith("“") && s.endsWith("”"))
                || (s.startsWith("\"") && s.endsWith("\""))
                || (s.startsWith("「") && s.endsWith("」")))) {
            s = s.substring(1, s.length() - 1).trim();
        }
        return s;
    }

    /** 将对白/旁白文本拆分为逐条结构化字幕行，自动剥离「人物：」前缀。 */
    private static List<DialogueLine> parseDialogueLines(String dialogueVoiceover) {
        if (!StringUtils.hasText(dialogueVoiceover)) {
            return List.of();
        }
        List<DialogueLine> result = new ArrayList<>();
        for (String rawLine : dialogueVoiceover.split("\\r?\\n")) {
            String trimmed = stripOuterQuotes(rawLine);
            if (!StringUtils.hasText(trimmed)) {
                continue;
            }
            Matcher matcher = SPEAKER_PREFIX_PATTERN.matcher(trimmed);
            if (matcher.matches()) {
                String speaker = matcher.group(1).trim();
                String spoken = stripOuterQuotes(matcher.group(2));
                if (StringUtils.hasText(spoken)) {
                    result.add(new DialogueLine(speaker, spoken));
                }
            } else {
                result.add(new DialogueLine("", trimmed));
            }
        }
        return result;
    }

    /** 提取提示词中的时间片列表。 */
    private static List<TimeSlice> extractTimeSlices(String promptText) {
        List<TimeSlice> slices = new ArrayList<>();
        Matcher matcher = TIME_SLICE_PATTERN.matcher(promptText);
        while (matcher.find()) {
            String rangeLabel = "-".equals(matcher.group(2))
                    ? matcher.group(1) + "-" + matcher.group(3) + "秒"
                    : matcher.group(1) + "~" + matcher.group(3) + " 秒";
            slices.add(new TimeSlice(rangeLabel, matcher.group(4)));
        }
        return slices;
    }

    /** 归一化比对文本，忽略中英文标点与空白。 */
    private static String normalizeForMatch(String value) {
        return value == null ? "" : value.replaceAll("[，。！？、；：,.!?;:“”\"'‘’《》「」\\s]", "");
    }

    /** 在时间片中为指定对白匹配最准确的秒数区间。 */
    private static String findBestTimeRange(DialogueLine line, List<TimeSlice> slices) {
        if (slices.isEmpty()) {
            return "";
        }
        String normLine = normalizeForMatch(line.text());
        if (normLine.length() >= 2) {
            for (TimeSlice slice : slices) {
                String normContent = normalizeForMatch(slice.content());
                if (normContent.contains(normLine)) {
                    return slice.rangeLabel();
                }
            }
            if (normLine.length() >= 4) {
                String prefix = normLine.substring(0, Math.min(6, normLine.length()));
                for (TimeSlice slice : slices) {
                    if (normalizeForMatch(slice.content()).contains(prefix)) {
                        return slice.rangeLabel();
                    }
                }
            }
        }
        if (StringUtils.hasText(line.speaker())) {
            for (TimeSlice slice : slices) {
                if (slice.content().contains(line.speaker()) && SPEECH_CUE_PATTERN.matcher(slice.content()).find()) {
                    return slice.rangeLabel();
                }
            }
        }
        for (TimeSlice slice : slices) {
            if (SPEECH_CUE_PATTERN.matcher(slice.content()).find()) {
                return slice.rangeLabel();
            }
        }
        return "";
    }

    /** 构造绑定时间区间的标准字幕显示说明。 */
    private static String buildSubtitleClause(String cleanedPrompt, ComicDramaDtos.Shot shot) {
        List<DialogueLine> lines = parseDialogueLines(shot.dialogueVoiceover());
        if (lines.isEmpty()) {
            return "画面底部居中同步显示清晰简洁的中文字幕，字体干净易读且不遮挡画面主体。";
        }
        List<TimeSlice> slices = extractTimeSlices(cleanedPrompt);
        if (lines.size() == 1) {
            DialogueLine line = lines.getFirst();
            String range = findBestTimeRange(line, slices);
            String timingPrefix = StringUtils.hasText(range)
                    ? range + "台词时段，"
                    : "仅在人物开口说出台词的对应时段，";
            return timingPrefix + "画面底部居中同步显示清晰简洁的中文字幕「" + line.text()
                    + "」，字体干净易读且不遮挡人物面部，其余无台词时段不显示字幕。";
        }
        String joined = lines.stream().map(line -> {
            String range = findBestTimeRange(line, slices);
            String prefix = StringUtils.hasText(range) ? range : "对应台词时段";
            return prefix + "显示中文字幕「" + line.text() + "」";
        }).collect(java.util.stream.Collectors.joining("；"));
        return joined + "，画面底部居中、字体干净易读且不遮挡人物面部，其余无台词时段不显示字幕。";
    }

    /**
     * 按镜头当前「生成字幕」状态与对白内容同步最终提示词正文：
     * 开启字幕时将无字幕约束降级为“画面无水印”并补充/更新绑定时间段的字幕说明；
     * 关闭字幕时移除字幕显示说明并在方案 A 风格约束段兜底写入“画面纯净无字幕、无文字、无水印”。
     *
     * @param finalPrompt 当前最终提示词正文
     * @param shot 最新镜头信息
     * @return 同步字幕说明后的提示词正文
     */
    /**
     * 按镜头当前「生成字幕」状态与对白内容确定性同步受控【字幕约束】段：
     * - 关闭字幕时：移除【字幕约束】段与纯字幕短子句（绝不误删时间戳和画面动作），并在风格约束段写入无字幕约束；
     * - 开启字幕（含对白修改）时：将无字幕约束降级为“画面无水印”，清除旧受控字幕段后按最新对白重建【字幕约束】段。
     */
    static String syncSubtitleInFinalPrompt(String finalPrompt, ComicDramaDtos.Shot shot) {
        if (!StringUtils.hasText(finalPrompt)) {
            return finalPrompt;
        }
        String normalized = ComicDramaPromptReferences.stripReferenceSection(finalPrompt);
        String cleaned = CONTROLLED_SUBTITLE_SECTION_PATTERN.matcher(normalized).replaceAll("");
        cleaned = AUTO_SUBTITLE_SEGMENT_PATTERN.matcher(cleaned).replaceAll("").trim();
        if (!shot.includeSubtitles()) {
            cleaned = AI_SUBTITLE_SENTENCE_PATTERN.matcher(cleaned).replaceAll("");
            cleaned = cleaned.replaceAll("[，,]{2,}", "，").replaceAll("[，,]\\s*([。；;\\n])", "$1");
            cleaned = cleaned.replaceAll("\\n{2,}(?=场景[：:])", "\n");
            cleaned = cleaned.replaceAll("\\n{3,}", "\n\n").trim();
            return ensureNoSubtitleInStyleSection(cleaned);
        }
        cleaned = NO_SUBTITLE_CONSTRAINT_PATTERN.matcher(cleaned).replaceAll(WATERMARK_ONLY_CONSTRAINT);
        cleaned = NEGATIVE_SUBTITLE_PHRASE_PATTERN.matcher(cleaned).replaceAll("").trim();
        cleaned = cleaned.replaceAll("\\n{3,}", "\n\n").trim();
        String clause = buildSubtitleClause(cleaned, shot);
        String section = "【字幕约束】\n" + clause;
        Matcher soundHeader = SOUND_SECTION_INSERT_PATTERN.matcher(cleaned);
        if (soundHeader.find()) {
            return cleaned.substring(0, soundHeader.start()) + "\n\n" + section + cleaned.substring(soundHeader.start());
        }
        int sceneSectionIndex = cleaned.indexOf("\n场景：");
        if (sceneSectionIndex > 0) {
            return cleaned.substring(0, sceneSectionIndex) + "\n\n" + section + cleaned.substring(sceneSectionIndex);
        }
        return cleaned.isEmpty() ? section : cleaned + "\n\n" + section;
    }

    /** 在方案 A【视觉风格与约束】段落中兜底确保包含无字幕约束。 */
    private static String ensureNoSubtitleInStyleSection(String prompt) {
        int styleIdx = prompt.indexOf("【视觉风格与约束】");
        if (styleIdx < 0 || prompt.contains("无字幕")) {
            return prompt;
        }
        Matcher boundary = TIMELINE_SECTION_BOUNDARY_PATTERN.matcher(prompt);
        boundary.region(styleIdx, prompt.length());
        int sectionEnd = boundary.find() ? boundary.start() : prompt.length();
        String styleSection = prompt.substring(styleIdx, sectionEnd);
        String updatedStyle;
        if (WATERMARK_ONLY_PATTERN.matcher(styleSection).find()) {
            updatedStyle = WATERMARK_ONLY_PATTERN.matcher(styleSection).replaceFirst(NO_SUBTITLE_CONSTRAINT);
        } else {
            String trimmedStyle = styleSection.stripTrailing();
            String prefix = trimmedStyle.endsWith("。") || trimmedStyle.endsWith("；") ? "" : "；";
            updatedStyle = trimmedStyle + prefix + NO_SUBTITLE_CONSTRAINT + "。";
        }
        return prompt.substring(0, styleIdx) + updatedStyle + prompt.substring(sectionEnd);
    }

    /**
     * 兜底保障最终视频提示词与镜头字幕开关一致（开启时补齐画面字幕描述，关闭时清理正向字幕并补全无字幕约束）。
     *
     * @param finalPrompt 模型生成的最终提示词正文
     * @param shot 当前镜头
     * @return 同步字幕约束与描述后的提示词
     */
    static String ensureSubtitleInFinalPrompt(String finalPrompt, ComicDramaDtos.Shot shot) {
        if (!StringUtils.hasText(finalPrompt)) {
            return finalPrompt;
        }
        return syncSubtitleInFinalPrompt(finalPrompt, shot);
    }

    /** 标准化可选文本。 */
    private static String text(String value) {
        return value == null ? "" : value.trim();
    }

    /** 将底层AI任务状态映射为漫剧媒体状态。 */
    private String normalizeMediaStatus(String status) {
        return switch (status) {
            case "success" -> "completed";
            case "running" -> "processing";
            case "failed", "canceled" -> "failed";
            default -> "queued";
        };
    }

    /** 创建资源不存在错误流。 */
    private <T> Mono<T> notFound(String message) {
        return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, message));
    }

    /** 创建数据修订冲突错误流。 */
    private <T> Mono<T> conflict() {
        return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "数据已被其他操作修改，请刷新后重试"));
    }
}
