package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference;
import com.novanovastudio.dto.AiTaskDtos.CreateAiTaskRequest;
import com.novanovastudio.dto.PersistenceDtos.ObjectStorageConfig;
import com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse;
import com.novanovastudio.dto.ViralCloneDtos;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.JobDetail;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import com.novanovastudio.dto.ViralCloneTemplateDtos.*;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.repository.ViralCloneTemplateRepository;
import com.novanovastudio.repository.ViralCloneTemplateRepository.GlobalSettingsRow;
import com.novanovastudio.repository.ViralCloneTemplateRepository.TemplateRow;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.storage.MediaAccessService.Purpose;
import com.novanovastudio.task.ViralCloneJobQueue;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻官方「复刻模板」核心业务服务：
 * - 管理端维护全局默认模型策略与海量单镜模板（支持直出/首帧精控、批量操作与复制）；
 * - 用户端严格隐藏内部提示词，仅接收 1~3 张人物图即可报价并一键建单；
 * - 跨空间统一通过 media_snapshot 签发地址，下单统一创建 sharedCopyRef 只读零拷贝引用。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-01 23:28:00
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class ViralCloneTemplateService {

    private final ViralCloneTemplateRepository templateRepository;
    private final ViralCloneRepository cloneRepository;
    private final PersistenceRepository persistenceRepository;
    private final PersistenceService persistenceService;
    private final ObjectStorageConfigService storageConfigService;
    private final MediaAccessService mediaAccessService;
    private final CreditRepository creditRepository;
    private final AiTaskService aiTaskService;
    private final ViralCloneService viralCloneService;
    private final ViralCloneJobQueue jobQueue;
    private final CurrentUserProvider currentUserProvider;
    private final TransactionalOperator transactions;

    private static final Pattern SLOT_MENTION_PATTERN = Pattern.compile("@(图片|图)([1-9])(?![0-9])");

    private record Owner(long teamId, long userId, boolean isAdmin) {}

    private record SlotUpload(List<String> uploadedKeys, Map<Integer, Integer> oldToNewIndex) {}

    private record ResolvedExecution(
            String cloneMode,
            String audioStrategy,
            String videoModel,
            String imageModel,
            String resolution,
            String aspectRatio,
            String imageQuality,
            String imageResolution,
            AiTaskService.VideoCloneModelProfile videoProfile,
            boolean useI2vForStoryboard
    ) {}

    private Mono<Owner> owner() {
        return Mono.zip(TeamScope.current(), currentUserProvider.currentUser())
                .map(pair -> new Owner(
                        pair.getT1().teamId(),
                        pair.getT2().id(),
                        "admin".equals(pair.getT2().role()) && pair.getT1().teamId() == 0));
    }

    private Mono<Owner> requireAdmin() {
        return owner()
                .filter(Owner::isAdmin)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "仅平台管理员可管理复刻模板配置")));
    }

    /**
     * 读取「复刻模板」全局默认模型与策略配置（仅平台管理员）。
     *
     * @return Mono<TemplateGlobalSettings> 全局默认配置
     */
    public Mono<TemplateGlobalSettings> getTemplateSettings() {
        return requireAdmin().then(Mono.defer(this::loadGlobalSettings));
    }

    /**
     * 保存「复刻模板」全局默认模型与策略配置（仅平台管理员）。
     *
     * @param req TemplateGlobalSettings 新配置
     * @return Mono<Long> 发布后的新版本号
     */
    public Mono<Long> saveTemplateSettings(TemplateGlobalSettings req) {
        return requireAdmin().then(Mono.defer(() -> {
            Mono<Void> checkVideo = StringUtils.hasText(req.defaultVideoModel())
                    ? aiTaskService.requireVideoCloneModel(req.defaultVideoModel().trim())
                            .then(aiTaskService.resolveVideoCloneModelProfile(req.defaultVideoModel().trim(), req.defaultResolution())
                                    .doOnNext(profile -> {
                                        if ("direct".equals(req.defaultCloneMode()) && !profile.supportsReferenceToVideo()) {
                                            throw invalid("当前默认视频模型不支持全能参考（reference-to-video），无法用于直出复刻链路");
                                        }
                                    }).then())
                    : Mono.empty();
            Mono<Void> checkImage = StringUtils.hasText(req.defaultImageModel())
                    ? aiTaskService.requireImageToImage(req.defaultImageModel().trim())
                    : Mono.empty();
            if (req.enabled() && "storyboard".equals(req.defaultCloneMode()) && !StringUtils.hasText(req.defaultImageModel())) {
                return Mono.error(invalid("默认链路为「首帧精控」时，请先配置默认首帧图生图模型"));
            }
            if (req.enabled() && !StringUtils.hasText(req.defaultVideoModel())) {
                return Mono.error(invalid("启用复刻模板前请先配置默认视频生成模型"));
            }
            return checkVideo.then(checkImage).then(templateRepository.getTemplateSettingsRow())
                    .switchIfEmpty(Mono.error(invalid("未找到复刻模板全局配置记录")))
                    .flatMap(existing -> {
                        JSONObject merged = existing.settings() == null ? new JSONObject() : new JSONObject(existing.settings());
                        merged.put("name", "复刻模板");
                        merged.put("description", "精选单镜爆款模板，上传人物图一键出片");
                        merged.put("enabled", req.enabled());
                        merged.put("defaultCloneMode", req.defaultCloneMode());
                        merged.put("defaultImageModel", trimOrEmpty(req.defaultImageModel()));
                        merged.put("defaultVideoModel", trimOrEmpty(req.defaultVideoModel()));
                        merged.put("defaultResolution", req.defaultResolution().trim());
                        merged.put("defaultAspectRatio", req.defaultAspectRatio());
                        merged.put("defaultImageQuality", req.defaultImageQuality());
                        merged.put("defaultImageResolution", req.defaultImageResolution());
                        merged.put("defaultAudioStrategy", req.defaultAudioStrategy());
                        merged.put("maxDurationSeconds", req.maxDurationSeconds());
                        merged.put("maxShots", 1);
                        merged.put("instruction", trimOrEmpty(req.instruction()));
                        merged.putIfAbsent("templates", List.of());
                        merged.putIfAbsent("analysisModel", "");
                        merged.putIfAbsent("imageModels", List.of());
                        merged.putIfAbsent("videoModels", List.of());
                        return templateRepository.publishTemplateSettings(req.version(), merged)
                                .switchIfEmpty(Mono.error(invalid("全局配置已被其他人修改，请刷新后重试")))
                                .doOnNext(ver -> log.info("发布复刻模板全局配置: version={}, mode={}, videoModel={}, enabled={}",
                                        ver, req.defaultCloneMode(), req.defaultVideoModel(), req.enabled()));
                    });
        }));
    }

    /**
     * 管理端分页查询模板列表（含内部提示词与覆写信息）。
     *
     * @param keyword   String 关键词
     * @param category  String 分类
     * @param status    String 状态筛选
     * @param cloneMode String 链路筛选
     * @param page      int 页码
     * @param pageSize  int 每页数量
     * @return Mono<AdminTemplatePage> 分页响应
     */
    public Mono<AdminTemplatePage> adminListTemplates(String keyword, String category, String status,
                                                      String cloneMode, int page, int pageSize) {
        int safePage = Math.max(1, page);
        int safeSize = Math.max(1, Math.min(100, pageSize));
        return requireAdmin()
                .then(Mono.defer(() -> Mono.zip(
                        loadGlobalSettings(),
                        templateRepository.listAdmin(keyword, category, status, cloneMode, safePage, safeSize).collectList(),
                        templateRepository.countAdmin(keyword, category, status, cloneMode),
                        templateRepository.listAdminCategories().collectList())))
                .flatMap(tuple -> {
                    TemplateGlobalSettings global = tuple.getT1();
                    return Flux.fromIterable(tuple.getT2())
                            .concatMap(row -> toAdminItem(row, global))
                            .collectList()
                            .map(items -> new AdminTemplatePage(items, tuple.getT3(), safePage, safeSize, tuple.getT4()));
                });
    }

    /**
     * 管理员新建或编辑官方复刻模板；若发布上架则强制校验生效模型能力与视频时长上限。
     *
     * @param req SaveTemplateRequest 保存请求
     * @return Mono<AdminTemplateItem> 保存后的模板视图
     */
    public Mono<AdminTemplateItem> saveTemplate(SaveTemplateRequest req) {
        return requireAdmin().flatMap(admin -> loadGlobalSettings().flatMap(global -> {
            if ((req.id() == null) != (req.version() == 0)) {
                return Mono.error(invalid("模板版本号与标识不匹配"));
            }
            Mono<TemplateRow> existingMono = req.id() == null
                    ? Mono.empty()
                    : templateRepository.findById(req.id())
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "模板不存在或已被删除")));
            return existingMono.map(java.util.Optional::of)
                    .defaultIfEmpty(java.util.Optional.empty())
                    .flatMap(existingOpt -> {
                        TemplateRow existing = existingOpt.orElse(null);
                        String cloneMode = trimOrEmpty(req.cloneMode());
                        String effectiveMode = StringUtils.hasText(cloneMode) ? cloneMode : global.defaultCloneMode();
                        String audioStrategy = trimOrEmpty(req.audioStrategy());
                        String rawCoverKey = trimOrNull(req.coverStorageKey());
                        String frameKey = trimOrNull(req.sourceFrameKey());
                        String coverKey = rawCoverKey == null ? frameKey : rawCoverKey;
                        if ("published".equals(req.status()) && "storyboard".equals(effectiveMode) && frameKey == null) {
                            return Mono.error(invalid("首帧精控模板上架前必须先提取或上传原视频首帧图"));
                        }
                        TemplateModelOverrides overrides = normalizeOverrides(req.modelOverrides());
                        List<String> cleanTags = req.tags() == null ? List.of()
                                : req.tags().stream().map(String::trim).filter(StringUtils::hasText).distinct().toList();
                        List<TemplateImageSlot> imageSlots = normalizeImageSlots(req.imageSlots(), req.maxImages());
                        int maxImages = imageSlots.size();
                        Mono<Void> validatePublish = "published".equals(req.status())
                                ? resolveAndValidateExecution(global, cloneMode, audioStrategy, overrides,
                                        req.durationMs(), frameKey, maxImages).then()
                                : Mono.empty();

                        return validatePublish
                                .then(buildMediaSnapshot(admin.userId(), existing,
                                        req.sourceVideoKey().trim(), coverKey, frameKey,
                                        req.durationMs(), req.width(), req.height()))
                                .flatMap(snapshot -> {
                                    UUID targetId = existing == null ? UUID.randomUUID() : existing.id();
                                    TemplateRow row = new TemplateRow(
                                            targetId,
                                            req.title().trim(),
                                            trimOrEmpty(req.description()),
                                            trimOrEmpty(req.category()),
                                            cleanTags,
                                            coverKey,
                                            req.sourceVideoKey().trim(),
                                            frameKey,
                                            req.durationMs(),
                                            req.width(),
                                            req.height(),
                                            cloneMode,
                                            req.prompt().trim(),
                                            trimOrEmpty(req.framePrompt()),
                                            audioStrategy,
                                            overrides,
                                            snapshot,
                                            maxImages,
                                            imageSlots,
                                            req.sortWeight(),
                                            existing == null ? 0 : existing.useCount(),
                                            req.status(),
                                            existing == null ? 1L : req.version(),
                                            existing == null ? admin.userId() : existing.createdBy(),
                                            existing == null ? null : existing.createdAt(),
                                            existing == null ? null : existing.updatedAt());
                                    Mono<Void> persistMono = existing == null
                                            ? templateRepository.insert(row).then()
                                            : templateRepository.update(row)
                                                    .switchIfEmpty(Mono.error(invalid("模板已被其他人修改，请刷新后重试")))
                                                    .then();
                                    return persistMono
                                            .then(templateRepository.findById(targetId))
                                            .flatMap(saved -> toAdminItem(saved, global))
                                            .doOnNext(saved -> log.info("保存官方复刻模板: id={}, title={}, status={}, mode={}",
                                                    saved.id(), saved.title(), saved.status(), saved.effectiveCloneMode()));
                                });
                    });
        }));
    }

    /**
     * 复制现有模板为新草稿模板（直接复用物理媒体坐标，零拷贝）。
     *
     * @param req CopyTemplateRequest 复制请求
     * @return Mono<AdminTemplateItem> 复制生成的新模板
     */
    public Mono<AdminTemplateItem> copyTemplate(CopyTemplateRequest req) {
        return requireAdmin().flatMap(admin -> Mono.zip(
                        loadGlobalSettings(),
                        templateRepository.findById(req.id())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "源模板不存在或已删除"))))
                .flatMap(pair -> {
                    TemplateGlobalSettings global = pair.getT1();
                    TemplateRow src = pair.getT2();
                    UUID newId = UUID.randomUUID();
                    String copyTitle = src.title().length() > 76 ? src.title().substring(0, 76) + "（副本）" : src.title() + "（副本）";
                    List<TemplateImageSlot> copySlots = normalizeImageSlots(src.imageSlots(), src.maxImages());
                    TemplateRow copy = new TemplateRow(
                            newId, copyTitle, src.description(), src.category(), src.tags(),
                            src.coverStorageKey(), src.sourceVideoKey(), src.sourceFrameKey(),
                            src.durationMs(), src.width(), src.height(), src.cloneMode(),
                            src.prompt(), src.framePrompt(), src.audioStrategy(),
                            src.modelOverrides(), src.mediaSnapshot(), copySlots.size(), copySlots, src.sortWeight(),
                            0, "draft", 1L, admin.userId(), null, null);
                    return templateRepository.insert(copy)
                            .then(templateRepository.findById(newId))
                            .flatMap(saved -> toAdminItem(saved, global))
                            .doOnNext(saved -> log.info("复制官方复刻模板: srcId={}, newId={}", src.id(), saved.id()));
                }));
    }

    /**
     * 批量上架、下架、改分类或软删除模板。
     *
     * @param req BatchUpdateTemplatesRequest 批量请求
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> batchUpdateTemplates(BatchUpdateTemplatesRequest req) {
        return requireAdmin().flatMap(admin -> {
            List<UUID> distinctIds = req.ids().stream().distinct().toList();
            if ("category".equals(req.action())) {
                return templateRepository.batchUpdateCategory(distinctIds, req.category());
            }
            if ("offline".equals(req.action())) {
                return templateRepository.batchUpdateStatus(distinctIds, "offline");
            }
            if ("delete".equals(req.action())) {
                return templateRepository.batchUpdateStatus(distinctIds, "deleted");
            }
            // publish 批量上架前逐条校验提示词、媒体与生效模型可用性。
            return loadGlobalSettings().flatMap(global -> templateRepository.findByIds(distinctIds).collectList()
                    .flatMap(rows -> {
                        if (rows.isEmpty()) {
                            return Mono.error(invalid("未找到可上架的模板"));
                        }
                        return Flux.fromIterable(rows)
                                .concatMap(row -> {
                                    if (!StringUtils.hasText(row.prompt())) {
                                        return Mono.error(invalid("模板「" + row.title() + "」缺少内部提示词，无法上架"));
                                    }
                                    return resolveAndValidateExecution(global, row.cloneMode(), row.audioStrategy(),
                                            row.modelOverrides(), row.durationMs(), row.sourceFrameKey(),
                                            row.maxImages()).then();
                                })
                                .then(templateRepository.batchUpdateStatus(
                                        rows.stream().map(TemplateRow::id).toList(), "published"));
                    }));
        });
    }

    /**
     * 用户端模板广场分页查询（严格剔除内部提示词、覆写配置和物理坐标）。
     *
     * @param keyword  String 关键词
     * @param category String 分类筛选
     * @param sort     String 排序（recommended / hot / latest）
     * @param page     int 页码
     * @param pageSize int 每页条数
     * @return Mono<PublicTemplatePage> 公开分页响应
     */
    public Mono<PublicTemplatePage> listTemplates(String keyword, String category, String sort, int page, int pageSize) {
        int safePage = Math.max(1, page);
        int safeSize = Math.max(1, Math.min(60, pageSize));
        return Mono.zip(
                        loadGlobalSettings(),
                        templateRepository.listPublished(keyword, category, sort, safePage, safeSize).collectList(),
                        templateRepository.countPublished(keyword, category),
                        templateRepository.listPublishedCategories().collectList())
                .flatMap(tuple -> {
                    TemplateGlobalSettings global = tuple.getT1();
                    return Flux.fromIterable(tuple.getT2())
                            .concatMap(row -> toPublicItem(row, global))
                            .collectList()
                            .map(items -> new PublicTemplatePage(
                                    global.enabled(), items, tuple.getT3(), safePage, safeSize, tuple.getT4()));
                });
    }

    /**
     * 用户端报价：根据模板与管理员配置估算总积分并校验当前用户余额。
     *
     * @param req QuoteTemplateJobRequest 报价请求
     * @return Mono<TemplateJobQuoteResponse> 报价结果
     */
    public Mono<TemplateJobQuoteResponse> quoteTemplateJob(QuoteTemplateJobRequest req) {
        return owner().flatMap(o -> Mono.zip(loadGlobalSettings(), requirePublishedTemplate(req.templateId()))
                .flatMap(pair -> {
                    TemplateGlobalSettings global = pair.getT1();
                    TemplateRow tpl = pair.getT2();
                    if (!global.enabled()) {
                        return Mono.error(invalid("复刻模板入口暂未开放"));
                    }
                    List<TemplateImageSlot> slots = normalizeImageSlots(tpl.imageSlots(), tpl.maxImages());
                    return Mono.fromSupplier(() -> resolveSlotUpload(slots, req.slotImages(), req.characterKeys()))
                            .flatMap(upload -> validateUploadedImageKeys(upload.uploadedKeys())
                                    .then(Mono.defer(() -> resolveAndValidateExecution(global, tpl.cloneMode(), tpl.audioStrategy(),
                                            tpl.modelOverrides(), tpl.durationMs(), tpl.sourceFrameKey(), slots.size())))
                                    .flatMap(exec -> Mono.zip(
                                            estimateTemplateCredits(exec, tpl, upload.uploadedKeys().size()),
                                            creditRepository.getCreditBalance(o.userId()).defaultIfEmpty(BigDecimal.ZERO))
                                            .map(q -> {
                                                BigDecimal[] costs = q.getT1();
                                                BigDecimal frameCredits = CreditAmounts.of(costs[0]);
                                                BigDecimal videoCredits = CreditAmounts.of(costs[1]);
                                                BigDecimal totalCredits = CreditAmounts.of(frameCredits.add(videoCredits));
                                                BigDecimal balance = CreditAmounts.of(q.getT2());
                                                boolean requiresCompose = "keepSource".equals(exec.audioStrategy());
                                                String videoMode = "direct".equals(exec.cloneMode()) || !exec.useI2vForStoryboard()
                                                        ? VideoGenerationMode.REFERENCE_TO_VIDEO
                                                        : VideoGenerationMode.IMAGE_TO_VIDEO;
                                                return new TemplateJobQuoteResponse(
                                                        tpl.id(), exec.cloneMode(), exec.audioStrategy(),
                                                        frameCredits, videoCredits, totalCredits, balance,
                                                        balance.compareTo(totalCredits) >= 0, requiresCompose, videoMode);
                                            })));
                }));
    }

    /**
     * 基于官方模板极简一键建单：零拷贝挂载参考素材、固化隐藏提示词快照、直接跳过分析入队执行。
     *
     * @param req CreateTemplateJobRequest 建单请求
     * @return Mono<JobDetail> 已创建任务详情（不含隐藏提示词）
     */
    public Mono<JobDetail> createTemplateJob(CreateTemplateJobRequest req) {
        return owner().flatMap(o -> cloneRepository.findExistingJobId(o.teamId(), o.userId(), req.requestId())
                .flatMap(viralCloneService::getJob)
                .switchIfEmpty(Mono.defer(() -> Mono.zip(loadGlobalSettings(), requirePublishedTemplate(req.templateId()))
                        .flatMap(pair -> {
                            TemplateGlobalSettings global = pair.getT1();
                            TemplateRow tpl = pair.getT2();
                            if (!global.enabled()) {
                                return Mono.error(invalid("复刻模板入口暂未开放"));
                            }
                            List<TemplateImageSlot> slots = normalizeImageSlots(tpl.imageSlots(), tpl.maxImages());
                            return Mono.fromSupplier(() -> resolveSlotUpload(slots, req.slotImages(), req.characterKeys()))
                                    .flatMap(upload -> validateUploadedImageKeys(upload.uploadedKeys())
                                            .then(Mono.defer(() -> resolveAndValidateExecution(global, tpl.cloneMode(), tpl.audioStrategy(),
                                                    tpl.modelOverrides(), tpl.durationMs(), tpl.sourceFrameKey(), slots.size())))
                                            .flatMap(exec -> checkBalanceGate(o.userId(), exec, tpl, upload.uploadedKeys().size())
                                                    .then(Mono.defer(() -> materializeTemplateMedia(o.userId(), tpl, exec.cloneMode())))
                                                    .flatMap(refKeys -> createAndEnqueueTemplateJob(o, global, tpl, exec, req, upload, refKeys))));
                        })))
                .onErrorResume(DuplicateKeyException.class, ex ->
                        cloneRepository.findExistingJobId(o.teamId(), o.userId(), req.requestId())
                                .flatMap(viralCloneService::getJob)));
    }

    private Mono<JobDetail> createAndEnqueueTemplateJob(Owner o, TemplateGlobalSettings global, TemplateRow tpl,
                                                        ResolvedExecution exec, CreateTemplateJobRequest req,
                                                        SlotUpload upload, Map<String, String> refKeys) {
        String jobId = UUID.randomUUID().toString();
        boolean isDirect = "direct".equals(exec.cloneMode());
        String remappedVideo = refKeys.get("sourceVideo");
        String remappedFrame = refKeys.get("sourceFrame");
        if (!StringUtils.hasText(remappedVideo)) {
            return Mono.error(invalid("模板原视频不可用，请联系管理员检查模板配置"));
        }
        if (!isDirect && !StringUtils.hasText(remappedFrame)) {
            return Mono.error(invalid("模板原首帧不可用，请联系管理员检查模板配置"));
        }
        int clampedSec = clampDurationSeconds(tpl.durationMs(), exec, isDirect);
        // 严禁把模板内部提示词写入 inputs.notes 或 scriptData，统一隔离到 internal_prompt_snapshot。
        CloneInput input = new CloneInput(
                ViralCloneDtos.TEMPLATE_HUB_TOOL_KEY,
                global.version(),
                tpl.id().toString(),
                remappedVideo,
                upload.uploadedKeys(),
                req.personaId(),
                req.personaSnapshot(),
                List.of(),
                null,
                null,
                exec.aspectRatio(),
                exec.videoProfile().resolvedResolution(),
                exec.imageModel(),
                exec.videoProfile().model(),
                "",
                exec.audioStrategy(),
                false,
                exec.imageQuality(),
                exec.imageResolution(),
                Math.max(4, Math.min(60, clampedSec)),
                exec.cloneMode(),
                tpl.width(),
                tpl.height(),
                (long) tpl.durationMs(),
                null,
                null,
                false);
        JSONObject internalPromptSnapshot = new JSONObject();
        internalPromptSnapshot.put("prompt", remapSlotMentions(tpl.prompt(), upload.oldToNewIndex()));
        internalPromptSnapshot.put("framePrompt", remapSlotMentions(trimOrEmpty(tpl.framePrompt()), upload.oldToNewIndex()));
        internalPromptSnapshot.put("templateTitle", tpl.title());

        String initialStatus = isDirect ? "generatingVideos" : "generatingFrames";
        int initialProgress = isDirect ? 10 : 35;
        JobRow jobRow = new JobRow(
                jobId, o.teamId(), o.userId(), null, req.requestId(),
                ViralCloneDtos.TEMPLATE_HUB_TOOL_KEY, initialStatus, false, exec.audioStrategy(),
                input, null, 1, 0, List.of(), 1, new JSONObject(),
                null, null, tpl.id(), internalPromptSnapshot, tpl.title(),
                null, null, initialProgress, "", null, null);

        Mono<Void> insertShots = isDirect
                ? Mono.empty()
                : cloneRepository.replaceShots(jobId, List.of(new ShotRow(
                        jobId, 1, 0, tpl.durationMs(), clampedSec,
                        remappedFrame,
                        exec.useI2vForStoryboard() ? null : remappedVideo,
                        new ShotScriptData("主镜头", "", "", "", "", "", ""),
                        null, null, 0, null, null, null, 0, "pending", "")));

        return transactions.transactional(
                        cloneRepository.insertJob(jobRow)
                                .filter(rows -> rows > 0)
                                .switchIfEmpty(Mono.error(invalid("复刻模板配置已更新，请刷新重试")))
                                .then(insertShots)
                                .then(templateRepository.incrementUseCount(tpl.id()))
                                .then())
                .then(jobQueue.enqueue(jobId))
                .doOnSuccess(ignored -> log.info(
                        "创建官方复刻模板任务成功: jobId={}, templateId={}, mode={}, audioStrategy={}",
                        jobId, tpl.id(), exec.cloneMode(), exec.audioStrategy()))
                .then(viralCloneService.getJob(jobId));
    }

    private Mono<Void> checkBalanceGate(long userId, ResolvedExecution exec, TemplateRow tpl, int charCount) {
        return Mono.zip(
                        estimateTemplateCredits(exec, tpl, charCount),
                        creditRepository.getCreditBalance(userId).defaultIfEmpty(BigDecimal.ZERO))
                .flatMap(pair -> {
                    BigDecimal[] costs = pair.getT1();
                    BigDecimal total = CreditAmounts.of(CreditAmounts.of(costs[0]).add(CreditAmounts.of(costs[1])));
                    BigDecimal balance = CreditAmounts.of(pair.getT2());
                    if (balance.compareTo(total) < 0) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "可用积分不足：本次预计需要 " + total + " 积分，当前可用 " + balance + " 积分"));
                    }
                    return Mono.empty();
                });
    }

    private Mono<BigDecimal[]> estimateTemplateCredits(ResolvedExecution exec, TemplateRow tpl, int charCount) {
        boolean isDirect = "direct".equals(exec.cloneMode());
        int sec = clampDurationSeconds(tpl.durationMs(), exec, isDirect);
        boolean useRefVideo = isDirect || !exec.useI2vForStoryboard();
        String videoMode = useRefVideo ? VideoGenerationMode.REFERENCE_TO_VIDEO : VideoGenerationMode.IMAGE_TO_VIDEO;
        String audioOutput = useRefVideo ? exec.videoProfile().referenceAudioOutput() : exec.videoProfile().imageAudioOutput();

        List<AiTaskMediaReference> dummyImgs = new ArrayList<>();
        if (isDirect) {
            int maxImgs = Math.max(0, Math.min(exec.videoProfile().referenceMaxImages(), charCount));
            for (int i = 0; i < maxImgs; i++) {
                dummyImgs.add(new AiTaskMediaReference("q-img-" + i, "人物图", "image/png",
                        "image:q-" + i, "https://example.com/q-" + i + ".png", "reference_image"));
            }
        } else {
            dummyImgs.add(new AiTaskMediaReference("q-first", "首帧", "image/png",
                    "image:q-first", "https://example.com/q.png",
                    useRefVideo ? "reference_image" : "first_frame"));
        }
        List<AiTaskMediaReference> dummyVids = useRefVideo
                ? List.of(new AiTaskMediaReference("q-vid", "原视频", "video/mp4", "video:q", "https://example.com/q.mp4"))
                : List.of();
        Map<String, Object> videoParams = new LinkedHashMap<>();
        videoParams.put("size", "auto");
        videoParams.put("resolution", exec.videoProfile().resolvedResolution());
        videoParams.put("seconds", String.valueOf(sec));
        if (VideoAudioSupport.SWITCHABLE.equals(audioOutput)) {
            videoParams.put(VideoAudioSupport.PARAMETER, "native".equals(exec.audioStrategy()));
        }
        CreateAiTaskRequest videoReq = new CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "复刻模板视频报价", exec.videoProfile().model(), videoParams,
                dummyImgs, dummyVids, AiTaskSources.VIRAL_CLONE,
                null, null, videoMode, List.of());

        Mono<BigDecimal> videoCost = aiTaskService.quoteTaskCredits(videoReq).map(CreditAmounts::of);
        if (isDirect) {
            return videoCost.map(v -> new BigDecimal[]{BigDecimal.ZERO, v});
        }
        CreateAiTaskRequest frameReq = new CreateAiTaskRequest(
                AiTaskTypes.IMAGE, "复刻模板首帧报价", exec.imageModel(),
                Map.of("size", "9:16", "count", 1,
                        "quality", exec.imageQuality(),
                        "resolution", exec.imageResolution()),
                List.of(), List.of(), AiTaskSources.VIRAL_CLONE);
        return Mono.zip(aiTaskService.quoteTaskCredits(frameReq).map(CreditAmounts::of), videoCost)
                .map(pair -> new BigDecimal[]{pair.getT1(), pair.getT2()});
    }

    /**
     * 将模板固化的物理媒体坐标零拷贝物化至下单者当前空间的只读媒体记录（tpl-ref）。
     * 个人与团队空间均统一物化，彻底消除跨空间 RLS 不可见问题。
     */
    private Mono<Map<String, String>> materializeTemplateMedia(long targetUserId, TemplateRow tpl, String cloneMode) {
        List<TemplateMediaObject> targets = (tpl.mediaSnapshot() == null ? List.<TemplateMediaObject>of() : tpl.mediaSnapshot())
                .stream()
                .filter(m -> "sourceVideo".equals(m.role()) || ("storyboard".equals(cloneMode) && "sourceFrame".equals(m.role())))
                .filter(m -> StringUtils.hasText(m.storageId()) && StringUtils.hasText(m.objectKey()))
                .toList();
        if (targets.isEmpty()) {
            return Mono.error(invalid("模板原视频存储信息缺失，请联系管理员重新保存模板"));
        }
        List<String> storageIds = targets.stream().map(TemplateMediaObject::storageId).distinct().toList();
        return Flux.fromIterable(storageIds)
                .flatMap(sid -> storageConfigService.getObjectStorageForCleanup(sid)
                        .contextWrite(ctx -> ctx.put(TeamScope.SYSTEM_KEY, true))
                        .map(cfg -> Map.entry(sid, cfg)), 2)
                .collectMap(Map.Entry::getKey, Map.Entry::getValue)
                .flatMap(configMap -> Flux.fromIterable(targets)
                        .concatMap(m -> {
                            ObjectStorageConfig cfg = configMap.get(m.storageId());
                            if (cfg == null) {
                                return Mono.error(invalid("模板存储配置不可用"));
                            }
                            String kind = "sourceVideo".equals(m.role()) ? "video" : "image";
                            String newKey = kind + ":tpl-ref:" + UUID.randomUUID();
                            PersistenceRecords.MediaFileRecord rec = new PersistenceRecords.MediaFileRecord();
                            rec.setUserId(targetUserId);
                            rec.setStorageKey(newKey);
                            rec.setKind(kind);
                            rec.setObjectStorageConfigId(cfg.id());
                            rec.setObjectStorageProvider(cfg.provider());
                            rec.setObjectStorageKey(m.objectKey());
                            rec.setBucket(cfg.bucket());
                            rec.setRegion(cfg.region());
                            rec.setMimeType(StringUtils.hasText(m.mimeType())
                                    ? m.mimeType()
                                    : ("video".equals(kind) ? "video/mp4" : "image/jpeg"));
                            rec.setBytes(m.bytes() == null ? 0L : m.bytes());
                            rec.setWidth(m.width());
                            rec.setHeight(m.height());
                            rec.setDurationMs(m.durationMs());
                            rec.setObjectStorageUrl(null);
                            rec.setMetadata(SharedWorkCopyService.SHARED_COPY_METADATA);
                            return persistenceRepository.saveMedia(rec).thenReturn(Map.entry(m.role(), newKey));
                        })
                        .collectMap(Map.Entry::getKey, Map.Entry::getValue));
    }

    private Mono<List<TemplateMediaObject>> buildMediaSnapshot(long adminUserId, TemplateRow existing,
                                                               String sourceVideoKey, String coverKey, String frameKey,
                                                               int durationMs, int width, int height) {
        Map<String, TemplateMediaObject> oldByRole = new LinkedHashMap<>();
        if (existing != null && existing.mediaSnapshot() != null) {
            for (TemplateMediaObject obj : existing.mediaSnapshot()) {
                if (obj != null && StringUtils.hasText(obj.role())) {
                    oldByRole.put(obj.role(), obj);
                }
            }
        }
        List<Mono<TemplateMediaObject>> tasks = new ArrayList<>();
        tasks.add(resolveMediaObject("sourceVideo", sourceVideoKey, adminUserId, oldByRole.get("sourceVideo"),
                "video/", durationMs, width, height));
        if (StringUtils.hasText(coverKey)) {
            tasks.add(resolveMediaObject("cover", coverKey, adminUserId, oldByRole.get("cover"),
                    "image/", null, null, null));
        }
        if (StringUtils.hasText(frameKey)) {
            tasks.add(resolveMediaObject("sourceFrame", frameKey, adminUserId, oldByRole.get("sourceFrame"),
                    "image/", null, null, null));
        }
        return Flux.concat(tasks).collectList();
    }

    private Mono<TemplateMediaObject> resolveMediaObject(String role, String key, long adminUserId,
                                                         TemplateMediaObject previous, String expectedMimePrefix,
                                                         Integer fallbackDurationMs, Integer fallbackWidth, Integer fallbackHeight) {
        // 若管理员编辑时未替换该资源，直接复用既有物理坐标，避免跨管理员编辑触发归属报错。
        if (previous != null && key.equals(previous.storageKey())
                && StringUtils.hasText(previous.storageId()) && StringUtils.hasText(previous.objectKey())) {
            return Mono.just(previous);
        }
        return persistenceRepository.getMedia(adminUserId, key)
                .switchIfEmpty(Mono.error(invalid("媒体资源不存在或无权访问: " + role)))
                .map(rec -> {
                    if (rec.getMimeType() == null || !rec.getMimeType().startsWith(expectedMimePrefix)) {
                        throw invalid("媒体类型不正确: " + role);
                    }
                    if (!StringUtils.hasText(rec.getObjectStorageConfigId()) || !StringUtils.hasText(rec.getObjectStorageKey())) {
                        throw invalid("媒体资源尚未落盘对象存储，请重新上传: " + role);
                    }
                    return new TemplateMediaObject(
                            role,
                            rec.getStorageKey(),
                            rec.getObjectStorageConfigId(),
                            rec.getObjectStorageKey(),
                            rec.getMimeType(),
                            rec.getBytes(),
                            rec.getWidth() != null ? rec.getWidth() : fallbackWidth,
                            rec.getHeight() != null ? rec.getHeight() : fallbackHeight,
                            rec.getDurationMs() != null ? rec.getDurationMs() : fallbackDurationMs);
                });
    }

    private Mono<ResolvedExecution> resolveAndValidateExecution(TemplateGlobalSettings global,
                                                                String tplCloneMode, String tplAudioStrategy,
                                                                TemplateModelOverrides overrides,
                                                                int durationMs, String sourceFrameKey,
                                                                int maxImages) {
        TemplateModelOverrides ov = normalizeOverrides(overrides);
        String cloneMode = firstNonEmpty(tplCloneMode, global.defaultCloneMode(), "direct");
        String audioStrategy = firstNonEmpty(tplAudioStrategy, global.defaultAudioStrategy(), "native");
        String videoModel = firstNonEmpty(ov.videoModel(), global.defaultVideoModel());
        String imageModel = firstNonEmpty(ov.imageModel(), global.defaultImageModel());
        String resolution = firstNonEmpty(ov.resolution(), global.defaultResolution(), "720p");
        String aspectRatio = firstNonEmpty(ov.aspectRatio(), global.defaultAspectRatio(), "auto");
        String imageQuality = firstNonEmpty(ov.imageQuality(), global.defaultImageQuality(), "medium");
        String imageResolution = firstNonEmpty(ov.imageResolution(), global.defaultImageResolution(), "2K");

        if (!StringUtils.hasText(videoModel)) {
            return Mono.error(invalid("模板生成服务暂未就绪，请联系管理员配置默认视频模型"));
        }
        if ("storyboard".equals(cloneMode)) {
            if (!StringUtils.hasText(sourceFrameKey)) {
                return Mono.error(invalid("首帧精控模板缺少原视频首帧图"));
            }
            if (!StringUtils.hasText(imageModel)) {
                return Mono.error(invalid("模板生成服务暂未就绪，请联系管理员配置默认首帧生图模型"));
            }
        }
        Mono<Void> checkImage = "storyboard".equals(cloneMode)
                ? aiTaskService.requireImageToImage(imageModel)
                : Mono.empty();
        return checkImage
                .then(aiTaskService.resolveVideoCloneModelProfile(videoModel, resolution))
                .map(profile -> {
                    if ("direct".equals(cloneMode)) {
                        if (!profile.supportsReferenceToVideo()) {
                            throw invalid("当前视频模型不支持全能参考（reference-to-video），请联系管理员切换模型或改用首帧精控");
                        }
                        if (durationMs > (profile.referenceMaxSeconds() + 1) * 1000) {
                            throw invalid("模板视频时长（" + Math.round(durationMs / 1000.0) + " 秒）超出当前模型单次上限（"
                                    + profile.referenceMaxSeconds() + " 秒）");
                        }
                        if (profile.referenceMaxImages() > 0 && maxImages > profile.referenceMaxImages()) {
                            throw invalid("最多上传图片数（" + maxImages + " 张）超出当前视频模型全能参考上限（"
                                    + profile.referenceMaxImages() + " 张）");
                        }
                    }
                    boolean useI2v = profile.supportsImageToVideo();
                    if ("storyboard".equals(cloneMode) && !useI2v && !profile.supportsReferenceToVideo()) {
                        throw invalid("当前视频模型不支持图生视频或全能参考能力");
                    }
                    return new ResolvedExecution(cloneMode, audioStrategy, profile.model(), imageModel,
                            profile.resolvedResolution(), aspectRatio, imageQuality, imageResolution, profile, useI2v);
                });
    }

    /**
     * 规范化模板图片槽位配置：有自定义槽位时按 1..N 重排并校验标签与至少 1 个必传项；
     * 历史数据未配置时按 maxImages 自动合成默认槽位。
     */
    static List<TemplateImageSlot> normalizeImageSlots(List<TemplateImageSlot> rawSlots, Integer fallbackMaxImages) {
        if (rawSlots != null && !rawSlots.isEmpty()) {
            if (rawSlots.size() > 9) {
                throw invalid("图片槽位最多支持 9 个");
            }
            List<TemplateImageSlot> normalized = new ArrayList<>(rawSlots.size());
            boolean hasRequired = false;
            for (int i = 0; i < rawSlots.size(); i++) {
                TemplateImageSlot slot = rawSlots.get(i);
                if (slot == null || !StringUtils.hasText(slot.label())) {
                    throw invalid("第 " + (i + 1) + " 个图片槽位标题不能为空");
                }
                String label = slot.label().trim();
                if (label.length() > 24) {
                    throw invalid("图片槽位标题不能超过 24 个字符");
                }
                String desc = trimOrEmpty(slot.description());
                if (desc.length() > 120) {
                    throw invalid("图片槽位说明不能超过 120 个字符");
                }
                if (slot.required()) {
                    hasRequired = true;
                }
                normalized.add(new TemplateImageSlot(i + 1, label, desc, slot.required()));
            }
            if (!hasRequired) {
                throw invalid("请至少保留一个必填图片槽位");
            }
            return List.copyOf(normalized);
        }
        int count = fallbackMaxImages == null ? 1 : Math.max(1, Math.min(9, fallbackMaxImages));
        if (count == 1) {
            return List.of(new TemplateImageSlot(1, "替换人物图", "请上传清晰正面人像照片", true));
        }
        List<TemplateImageSlot> defaults = new ArrayList<>(count);
        for (int i = 1; i <= count; i++) {
            defaults.add(new TemplateImageSlot(i, "参考图 " + i, "", i == 1));
        }
        return List.copyOf(defaults);
    }

    /**
     * 解析用户上传的图片槽位，校验所有必填槽位均已上传且无重复，并产出压缩后的图片序列与槽位重映射表。
     */
    private static SlotUpload resolveSlotUpload(List<TemplateImageSlot> slots,
                                                List<String> slotImages,
                                                List<String> characterKeys) {
        List<String> uploadedKeys = new ArrayList<>();
        Map<Integer, Integer> oldToNew = new LinkedHashMap<>();
        if (slotImages != null && !slotImages.isEmpty()) {
            if (slotImages.size() > slots.size()) {
                throw invalid("上传槽位数量超过当前模板上限（" + slots.size() + " 张）");
            }
            for (int i = 0; i < slots.size(); i++) {
                TemplateImageSlot slot = slots.get(i);
                String key = i < slotImages.size() ? trimOrEmpty(slotImages.get(i)) : "";
                if (slot.required() && key.isEmpty()) {
                    throw invalid("请上传「" + slot.label() + "」图片");
                }
                if (!key.isEmpty()) {
                    uploadedKeys.add(key);
                    oldToNew.put(slot.index(), uploadedKeys.size());
                }
            }
        } else {
            List<String> keys = characterKeys == null ? List.of()
                    : characterKeys.stream().map(ViralCloneTemplateService::trimOrEmpty)
                            .filter(StringUtils::hasText).toList();
            if (keys.size() > slots.size()) {
                throw invalid("当前模板最多允许上传 " + slots.size() + " 张参考图");
            }
            for (int i = 0; i < slots.size(); i++) {
                TemplateImageSlot slot = slots.get(i);
                String key = i < keys.size() ? keys.get(i) : "";
                if (slot.required() && key.isEmpty()) {
                    throw invalid("请上传「" + slot.label() + "」图片");
                }
                if (!key.isEmpty()) {
                    uploadedKeys.add(key);
                    oldToNew.put(slot.index(), uploadedKeys.size());
                }
            }
        }
        if (uploadedKeys.isEmpty()) {
            throw invalid(slots.size() == 1 ? "请上传 1 张参考图片" : "请至少上传 1 张参考图片");
        }
        if (uploadedKeys.stream().distinct().count() != uploadedKeys.size()) {
            throw invalid("替换人物参考图不能重复");
        }
        return new SlotUpload(List.copyOf(uploadedKeys), oldToNew);
    }

    /**
     * 单遍正则重映射提示词中的 @图片N / @图N 引用序号（仅在跳过中间选填槽位导致实际序号前移时改写任务快照）。
     */
    static String remapSlotMentions(String text, Map<Integer, Integer> oldToNewIndex) {
        if (!StringUtils.hasText(text) || oldToNewIndex == null || oldToNewIndex.isEmpty()) {
            return text == null ? "" : text;
        }
        boolean unchanged = oldToNewIndex.entrySet().stream()
                .allMatch(e -> e.getKey().equals(e.getValue()));
        if (unchanged) {
            return text;
        }
        Matcher matcher = SLOT_MENTION_PATTERN.matcher(text);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            int oldIdx = Integer.parseInt(matcher.group(2));
            Integer newIdx = oldToNewIndex.get(oldIdx);
            String replacement = newIdx != null && newIdx != oldIdx
                    ? "@" + matcher.group(1) + newIdx
                    : matcher.group(0);
            matcher.appendReplacement(out, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    private Mono<Void> validateUploadedImageKeys(List<String> keys) {
        return Flux.fromIterable(keys)
                .concatMap(key -> persistenceService.getMediaInfo(key)
                        .switchIfEmpty(Mono.error(invalid("替换人物参考图不存在或已清理")))
                        .doOnNext((UploadedMediaResponse info) -> {
                            if (info.mimeType() == null || !info.mimeType().startsWith("image/")) {
                                throw invalid("替换人物参考图必须是图片文件");
                            }
                        }))
                .then();
    }

    private Mono<TemplateRow> requirePublishedTemplate(UUID templateId) {
        return templateRepository.findById(templateId)
                .filter(row -> "published".equals(row.status()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "该复刻模板已下架或不存在，请选择其他模板")));
    }

    private Mono<TemplateGlobalSettings> loadGlobalSettings() {
        return templateRepository.getTemplateSettingsRow()
                .map(ViralCloneTemplateService::toGlobalSettings)
                .switchIfEmpty(Mono.error(invalid("缺少复刻模板全局配置，请检查数据库迁移")));
    }

    private static TemplateGlobalSettings toGlobalSettings(GlobalSettingsRow row) {
        JSONObject s = row.settings() == null ? new JSONObject() : row.settings();
        return new TemplateGlobalSettings(
                row.version(),
                !Boolean.FALSE.equals(s.getBoolean("enabled")),
                firstNonEmpty(s.getString("defaultCloneMode"), "direct"),
                trimOrEmpty(s.getString("defaultImageModel")),
                trimOrEmpty(s.getString("defaultVideoModel")),
                firstNonEmpty(s.getString("defaultResolution"), "720p"),
                firstNonEmpty(s.getString("defaultAspectRatio"), "auto"),
                firstNonEmpty(s.getString("defaultImageQuality"), "medium"),
                firstNonEmpty(s.getString("defaultImageResolution"), "2K"),
                firstNonEmpty(s.getString("defaultAudioStrategy"), "native"),
                s.getIntValue("maxDurationSeconds") > 0 ? s.getIntValue("maxDurationSeconds") : 15,
                trimOrEmpty(s.getString("instruction")));
    }

    private Mono<PublicTemplateItem> toPublicItem(TemplateRow row, TemplateGlobalSettings global) {
        Map<String, TemplateMediaObject> byRole = indexSnapshot(row.mediaSnapshot());
        TemplateMediaObject coverObj = byRole.getOrDefault("cover", byRole.get("sourceFrame"));
        TemplateMediaObject videoObj = byRole.get("sourceVideo");
        return Mono.zip(
                        signSnapshotUrl(coverObj, Purpose.CARD_COVER),
                        signSnapshotUrl(videoObj, Purpose.PREVIEW))
                .map(pair -> new PublicTemplateItem(
                        row.id(),
                        row.title(),
                        row.description(),
                        row.category(),
                        row.tags() == null ? List.of() : row.tags(),
                        pair.getT1(),
                        pair.getT2(),
                        row.durationMs(),
                        row.width(),
                        row.height(),
                        firstNonEmpty(row.cloneMode(), global.defaultCloneMode(), "direct"),
                        firstNonEmpty(row.audioStrategy(), global.defaultAudioStrategy(), "native"),
                        normalizeImageSlots(row.imageSlots(), row.maxImages()).size(),
                        normalizeImageSlots(row.imageSlots(), row.maxImages()),
                        row.useCount(),
                        row.createdAt()));
    }

    private Mono<AdminTemplateItem> toAdminItem(TemplateRow row, TemplateGlobalSettings global) {
        Map<String, TemplateMediaObject> byRole = indexSnapshot(row.mediaSnapshot());
        TemplateMediaObject coverObj = byRole.getOrDefault("cover", byRole.get("sourceFrame"));
        TemplateMediaObject videoObj = byRole.get("sourceVideo");
        TemplateMediaObject frameObj = byRole.get("sourceFrame");
        TemplateModelOverrides ov = normalizeOverrides(row.modelOverrides());
        String effectiveMode = firstNonEmpty(row.cloneMode(), global.defaultCloneMode(), "direct");
        String effectiveAudio = firstNonEmpty(row.audioStrategy(), global.defaultAudioStrategy(), "native");
        String effectiveVideoModel = firstNonEmpty(ov.videoModel(), global.defaultVideoModel());
        boolean hasOverride = StringUtils.hasText(row.cloneMode())
                || StringUtils.hasText(row.audioStrategy())
                || ov.hasAnyOverride();
        return Mono.zip(
                        signSnapshotUrl(coverObj, Purpose.CARD_COVER),
                        signSnapshotUrl(videoObj, Purpose.PREVIEW),
                        signSnapshotUrl(frameObj, Purpose.PREVIEW))
                .map(triple -> new AdminTemplateItem(
                        row.id(), row.version(), row.title(), row.description(), row.category(),
                        row.tags() == null ? List.of() : row.tags(),
                        row.coverStorageKey(), triple.getT1(),
                        row.sourceVideoKey(), triple.getT2(),
                        row.sourceFrameKey(), triple.getT3(),
                        row.durationMs(), row.width(), row.height(),
                        row.cloneMode(), effectiveMode,
                        row.prompt(), row.framePrompt(),
                        row.audioStrategy(), effectiveAudio,
                        ov, effectiveVideoModel, hasOverride,
                        normalizeImageSlots(row.imageSlots(), row.maxImages()).size(),
                        normalizeImageSlots(row.imageSlots(), row.maxImages()),
                        row.sortWeight(), row.useCount(), row.status(),
                        row.createdAt(), row.updatedAt()));
    }

    private Mono<String> signSnapshotUrl(TemplateMediaObject obj, Purpose purpose) {
        if (obj == null || !StringUtils.hasText(obj.storageId()) || !StringUtils.hasText(obj.objectKey())) {
            return Mono.just("");
        }
        String fileName = obj.role() + (obj.mimeType() != null && obj.mimeType().startsWith("video/") ? ".mp4" : ".jpg");
        return mediaAccessService.signObject(obj.storageId(), obj.objectKey(), fileName, obj.mimeType(), purpose, false)
                .map(MediaAccessService.Access::url)
                .defaultIfEmpty("")
                .onErrorReturn("");
    }

    private static Map<String, TemplateMediaObject> indexSnapshot(List<TemplateMediaObject> list) {
        Map<String, TemplateMediaObject> map = new LinkedHashMap<>();
        if (list != null) {
            for (TemplateMediaObject item : list) {
                if (item != null && StringUtils.hasText(item.role())) {
                    map.put(item.role(), item);
                }
            }
        }
        return map;
    }

    private static int clampDurationSeconds(int durationMs, ResolvedExecution exec, boolean isDirect) {
        boolean useRef = isDirect || !exec.useI2vForStoryboard();
        int minS = useRef ? exec.videoProfile().referenceMinSeconds() : exec.videoProfile().imageMinSeconds();
        int maxS = useRef ? exec.videoProfile().referenceMaxSeconds() : exec.videoProfile().imageMaxSeconds();
        int raw = Math.max(1, (int) Math.round(durationMs / 1000.0));
        return Math.max(minS, Math.min(maxS, raw));
    }

    private static TemplateModelOverrides normalizeOverrides(TemplateModelOverrides ov) {
        if (ov == null) {
            return new TemplateModelOverrides("", "", "", "", "", "");
        }
        return new TemplateModelOverrides(
                trimOrEmpty(ov.videoModel()),
                trimOrEmpty(ov.imageModel()),
                trimOrEmpty(ov.resolution()),
                trimOrEmpty(ov.aspectRatio()),
                trimOrEmpty(ov.imageQuality()),
                trimOrEmpty(ov.imageResolution()));
    }

    private static String firstNonEmpty(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary.trim() : (fallback == null ? "" : fallback.trim());
    }

    private static String firstNonEmpty(String primary, String secondary, String fallback) {
        if (StringUtils.hasText(primary)) return primary.trim();
        if (StringUtils.hasText(secondary)) return secondary.trim();
        return fallback == null ? "" : fallback.trim();
    }

    private static String trimOrEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static String trimOrNull(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private static BusinessException invalid(String message) {
        return new BusinessException(ErrorCode.PARAM_INVALID, message);
    }
}
