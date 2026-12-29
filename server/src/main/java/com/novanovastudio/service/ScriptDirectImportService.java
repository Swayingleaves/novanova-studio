package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.truncate;
import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenEstimator;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ScriptDirectImportDtos;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiEnrichOutput;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiEnrichQuote;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiEnrichRequest;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiEnrichResponse;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiRecognizeQuote;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiRecognizeRequest;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiRecognizeResponse;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiTagResult;
import com.novanovastudio.dto.ScriptDirectImportDtos.AiTagSegment;
import com.novanovastudio.dto.ScriptDirectImportDtos.BlockDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.CharacterDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.ConfirmRequest;
import com.novanovastudio.dto.ScriptDirectImportDtos.ConfirmResult;
import com.novanovastudio.dto.ScriptDirectImportDtos.CoverageStats;
import com.novanovastudio.dto.ScriptDirectImportDtos.EnrichedCharacter;
import com.novanovastudio.dto.ScriptDirectImportDtos.EnrichedEpisode;
import com.novanovastudio.dto.ScriptDirectImportDtos.EnrichedLocation;
import com.novanovastudio.dto.ScriptDirectImportDtos.EpisodeDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.HeaderMeta;
import com.novanovastudio.dto.ScriptDirectImportDtos.LocationDraft;
import com.novanovastudio.dto.ScriptDirectImportDtos.Preview;
import com.novanovastudio.dto.ScriptDirectImportDtos.ReparseRequest;
import com.novanovastudio.dto.ScriptDirectImportDtos.SavePreviewRequest;
import com.novanovastudio.dto.ScriptDirectImportDtos.SceneDraft;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.ScriptDirectImportRepository;
import com.novanovastudio.repository.ScriptSourceRepository;
import com.novanovastudio.security.CurrentUserProvider;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.message.Msg;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 剧本免改编直导业务服务：管理预览草稿、人工校对、AI 行级逐字标注、设定补全与事务性入库。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ScriptDirectImportService {

    /** 单次 AI 行级标注提交的最大行数，防止超长单集截断输出。 */
    private static final int AI_TAG_CHUNK_LINES = 180;
    /** AI 设定补全发送的剧本摘要最大字符数。 */
    private static final int AI_ENRICH_MAX_CHARS = 80_000;
    /** 单次模型调用超时时间。 */
    private static final Duration AI_CALL_TIMEOUT = Duration.ofSeconds(120);
    /** 单个正文块最大字符数（低于 Bean Validation 的 30000 限制）。 */
    private static final int MAX_BLOCK_CHARS = 29_000;

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;
    /** 原文文档仓储。 */
    private final ScriptSourceRepository sourceRepository;
    /** 直导预览仓储。 */
    private final ScriptDirectImportRepository directImportRepository;
    /** 剧本规则解析与逐字回填器。 */
    private final ScriptDirectImportParser parser;
    /** 剧本项目服务。 */
    private final ScriptService scriptService;
    /** 文本模型工厂。 */
    private final AgentScopeModelFactory modelFactory;
    /** Agent 工厂。 */
    private final AgentScopeAgentFactory agentFactory;
    /** 文本 Token 计费与预估服务。 */
    private final TextTokenBillingService textTokenBillingService;
    /** 响应式事务操作器。 */
    private final TransactionalOperator transactionalOperator;

    /**
     * 读取直导预览；若原文已完成解析但尚无预览草稿，则即时运行免费规则解析并落库。
     *
     * @param projectId String 剧本项目标识
     * @return Mono&lt;Preview&gt; 直导预览
     */
    public Mono<Preview> getPreview(String projectId) {
        return requireDirectDocument(projectId).flatMap(doc -> {
            if (!"completed".equals(doc.status())) {
                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "原文仍在解析中，请稍后刷新预览"));
            }
            return directImportRepository.findDraft(doc.id())
                    .map(draft -> syncMeta(draft, doc))
                    .switchIfEmpty(Mono.defer(() -> buildAndPersistInitial(doc)));
        });
    }

    /**
     * 基于原始规范化正文重新运行免费规则解析，覆盖当前预览草稿。
     *
     * @param request ReparseRequest 重解析请求
     * @return Mono&lt;Preview&gt; 新生成的预览
     */
    public Mono<Preview> reparse(ReparseRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (!"completed".equals(doc.status())) {
                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "原文尚未解析完成，暂不能重新解析"));
            }
            return Mono.zip(
                    sourceRepository.normalizedText(doc.id())
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "原文正文缺失，请重新导入"))),
                    scriptService.getProject(doc.projectId()))
                    .flatMap(tuple -> {
                        Preview parsed = parser.parse(doc.id(), doc.projectId(), doc.fileName(),
                                tuple.getT2().overview().title(), tuple.getT1(), doc.revision());
                        long nextRevision = request.expectedRevision() + 1;
                        Preview toSave = withMeta(parsed, nextRevision, doc.directImportStatus(), doc.directImportConfirmedAt());
                        return transactionalOperator.transactional(
                                directImportRepository.advanceRevision(doc.id(), request.expectedRevision())
                                        .flatMap(advanced -> advanced
                                                ? directImportRepository.upsertDraft(doc.id(), doc.projectId(), toSave).thenReturn(toSave)
                                                : Mono.<Preview>error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"))));
                    });
        });
    }

    /**
     * 保存人工校对后的预览（含人物/地点重命名合并、块类型/说话人/正文调整、头部信息修改）。
     *
     * @param request SavePreviewRequest 保存请求
     * @return Mono&lt;Preview&gt; 保存并重算统计后的预览
     */
    public Mono<Preview> savePreview(SavePreviewRequest request) {
        if (request.preview() == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "预览内容不能为空"));
        }
        return requireDirectDocument(request.projectId()).flatMap(doc ->
                sourceRepository.normalizedText(doc.id())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "原文正文缺失，请重新导入")))
                        .flatMap(text -> {
                            Preview normalized = normalizePreview(doc, text, request.preview(), request.expectedRevision() + 1);
                            return transactionalOperator.transactional(
                                    directImportRepository.advanceRevision(doc.id(), request.expectedRevision())
                                            .flatMap(advanced -> advanced
                                                    ? directImportRepository.upsertDraft(doc.id(), doc.projectId(), normalized)
                                                    .thenReturn(normalized)
                                                    : Mono.<Preview>error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"))));
                        }));
    }

    /**
     * 免费报价：估算选定分集执行 AI 行级结构标注的 Token 与积分区间。
     *
     * @param request AiRecognizeRequest 报价请求
     * @return Mono&lt;AiRecognizeQuote&gt; 免费报价结果
     */
    public Mono<AiRecognizeQuote> quoteAiRecognize(AiRecognizeRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (doc.directImportRevision() != request.expectedRevision()) {
                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"));
            }
            return Mono.zip(loadDraft(doc), loadNormalizedText(doc)).flatMap(tuple -> {
                Preview preview = tuple.getT1();
                List<String> allLines = parser.splitLines(tuple.getT2());
                List<EpisodeDraft> targets = selectEpisodes(preview, request.episodeIds());
                long inputTokens = 0L;
                long minOut = 0L;
                long maxOut = 0L;
                int totalLines = 0;
                for (EpisodeDraft ep : targets) {
                    List<String> epLines = sliceLines(allLines, ep.startLine(), ep.endLine());
                    totalLines += epLines.size();
                    int chunks = Math.max(1, (epLines.size() + AI_TAG_CHUNK_LINES - 1) / AI_TAG_CHUNK_LINES);
                    inputTokens += TokenEstimator.estimateTextTokens(String.join("\n", epLines)) + chunks * 750L;
                    minOut += Math.max(80L, epLines.size() * 14L);
                    maxOut += Math.max(240L, epLines.size() * 34L);
                }
                int lineCount = totalLines;
                long finalInput = inputTokens;
                long finalMinOut = minOut;
                long finalMaxOut = maxOut;
                return modelFactory.resolveTextModel(request.model())
                        .map(selection -> new AiRecognizeQuote(
                                doc.directImportRevision(), targets.size(), lineCount, selection.modelValue(),
                                selection.billingConfiguration(),
                                textTokenBillingService.estimateRange(finalInput, finalInput, finalMinOut, finalMaxOut,
                                        selection.billingConfiguration())));
            });
        });
    }

    /**
     * 对选定分集执行 AI 行级结构标注，仅使用模型返回的行号范围标签，逐字回填原文。
     *
     * @param request AiRecognizeRequest 执行请求
     * @return Mono&lt;AiRecognizeResponse&gt; 更新后的预览与 Token 用量
     */
    public Mono<AiRecognizeResponse> aiRecognize(AiRecognizeRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (doc.directImportRevision() != request.expectedRevision()) {
                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"));
            }
            return Mono.zip(loadDraft(doc), loadNormalizedText(doc)).flatMap(tuple -> {
                Preview basePreview = tuple.getT1();
                List<String> allLines = parser.splitLines(tuple.getT2());
                List<EpisodeDraft> targets = selectEpisodes(basePreview, request.episodeIds());
                TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
                TokenBillingContext billingContext = new TokenBillingContext(
                        doc.userId(), "script", "剧本直导AI行级识别", doc.id(), accumulator);
                return modelFactory.resolveBillableTextModel(request.model(), billingContext)
                        .flatMap(selection -> {
                            final Preview[] current = {basePreview};
                            return Flux.fromIterable(targets)
                                    .concatMap(ep -> recognizeSingleEpisode(doc, selection.agentModel(), ep, allLines)
                                            .doOnNext(segments -> current[0] = parser.applyAiLineTags(
                                                    current[0], ep.id(), Math.max(1, ep.startLine()),
                                                    sliceLines(allLines, ep.startLine(), ep.endLine()),
                                                    segments, allLines)))
                                    .then(Mono.defer(() -> {
                                        Preview updated = withMeta(current[0], request.expectedRevision() + 1,
                                                doc.directImportStatus(), doc.directImportConfirmedAt());
                                        return transactionalOperator.transactional(
                                                directImportRepository.advanceRevision(doc.id(), request.expectedRevision())
                                                        .flatMap(advanced -> advanced
                                                                ? directImportRepository.upsertDraft(doc.id(), doc.projectId(), updated)
                                                                .thenReturn(new AiRecognizeResponse(updated, accumulator.snapshot(), targets.size()))
                                                                : Mono.<AiRecognizeResponse>error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"))));
                                    }));
                        });
            });
        });
    }

    /**
     * 免费报价：估算 AI 补全设定与梗概（不改动剧本正文）的 Token 与积分区间。
     *
     * @param request AiEnrichRequest 报价请求
     * @return Mono&lt;AiEnrichQuote&gt; 免费报价结果
     */
    public Mono<AiEnrichQuote> quoteAiEnrich(AiEnrichRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (doc.directImportRevision() != request.expectedRevision()) {
                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"));
            }
            return loadDraft(doc).flatMap(preview -> {
                String inputJson = JSON.toJSONString(buildEnrichInput(preview));
                long inputTokens = TokenEstimator.estimateTextTokens(inputJson) + 700L;
                long minOut = Math.max(250L, (preview.characters().size() + preview.locations().size() + preview.episodes().size()) * 25L);
                long maxOut = Math.max(800L, (preview.characters().size() + preview.locations().size() + preview.episodes().size()) * 80L);
                return modelFactory.resolveTextModel(request.model())
                        .map(selection -> new AiEnrichQuote(
                                doc.directImportRevision(), preview.episodes().size(),
                                preview.characters().size(), preview.locations().size(),
                                selection.modelValue(), selection.billingConfiguration(),
                                textTokenBillingService.estimateRange(inputTokens, inputTokens, minOut, maxOut,
                                        selection.billingConfiguration())));
            });
        });
    }

    /**
     * 执行 AI 补全设定与梗概：仅填充概览、人物/地点文字设定及分集摘要，绝不改动场次与正文块。
     *
     * @param request AiEnrichRequest 执行请求
     * @return Mono&lt;AiEnrichResponse&gt; 补全后的预览与 Token 用量
     */
    public Mono<AiEnrichResponse> aiEnrich(AiEnrichRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (doc.directImportRevision() != request.expectedRevision()) {
                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"));
            }
            return loadDraft(doc).flatMap(preview -> {
                JSONObject input = buildEnrichInput(preview);
                TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
                TokenBillingContext billingContext = new TokenBillingContext(
                        doc.userId(), "script", "剧本直导AI补全设定", doc.id(), accumulator);
                return modelFactory.resolveBillableTextModel(request.model(), billingContext)
                        .flatMap(selection -> callEnrichAgent(doc, selection.agentModel(), input))
                        .flatMap(output -> {
                            Preview merged = mergeEnrichOutput(preview, output, request.expectedRevision() + 1,
                                    doc.directImportStatus(), doc.directImportConfirmedAt());
                            return transactionalOperator.transactional(
                                    directImportRepository.advanceRevision(doc.id(), request.expectedRevision())
                                            .flatMap(advanced -> advanced
                                                    ? directImportRepository.upsertDraft(doc.id(), doc.projectId(), merged)
                                                    .thenReturn(new AiEnrichResponse(merged, accumulator.snapshot()))
                                                    : Mono.<AiEnrichResponse>error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重试"))));
                        });
            });
        });
    }

    /**
     * 确认将直导预览事务性写入正式剧本表（保留 origin=original，写前如已有分集则自动保存检查点版本）。
     *
     * @param request ConfirmRequest 确认请求
     * @return Mono&lt;ConfirmResult&gt; 写入结果统计
     */
    public Mono<ConfirmResult> confirm(ConfirmRequest request) {
        return requireDirectDocument(request.projectId()).flatMap(doc -> {
            if (doc.directImportRevision() != request.expectedRevision()) {
                return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "预览已被其他页面修改，请刷新后重新确认"));
            }
            return Mono.zip(loadDraft(doc), scriptService.getProject(doc.projectId())).flatMap(tuple -> {
                Preview preview = tuple.getT1();
                ScriptDtos.ProjectDetail existing = tuple.getT2();
                ScriptDtos.ProjectSnapshot snapshot = toProjectSnapshot(preview, existing);
                OffsetDateTime now = OffsetDateTime.now();
                return scriptService.applyDirectImportSnapshot(doc.userId(), doc.projectId(), snapshot, "重新直导前")
                        .flatMap(mutation -> directImportRepository.markConfirmed(doc.id(), request.expectedRevision(), now)
                                .flatMap(confirmed -> {
                                    if (!confirmed) {
                                        return Mono.error(new BusinessException(ErrorCode.DATA_CONFLICT, "直导状态已变化，请刷新后重试"));
                                    }
                                    Preview updatedDraft = withMeta(preview, request.expectedRevision() + 1, "confirmed", now);
                                    return directImportRepository.upsertDraft(doc.id(), doc.projectId(), updatedDraft)
                                            .thenReturn(new ConfirmResult(
                                                    mutation.revision(), mutation.stage(), mutation.completionRate(),
                                                    snapshot.episodeDetails().size(),
                                                    snapshot.episodeDetails().stream().mapToInt(ep -> ep.scenes().size()).sum(),
                                                    snapshot.episodeDetails().stream()
                                                            .flatMap(ep -> ep.scenes().stream())
                                                            .mapToInt(sc -> sc.blocks().size()).sum(),
                                                    snapshot.project().characters().size(),
                                                    snapshot.project().locations().size(),
                                                    request.expectedRevision() + 1));
                                }))
                        .doOnSuccess(res -> log.info("剧本免改编直导已确认写入正式剧本: projectId={}, episodes={}, scenes={}, blocks={}",
                                doc.projectId(), res.episodeCount(), res.sceneCount(), res.blockCount()));
            });
        });
    }

    private Mono<Preview> buildAndPersistInitial(ScriptSourceRepository.Document doc) {
        return Mono.zip(loadNormalizedText(doc), scriptService.getProject(doc.projectId()))
                .flatMap(tuple -> {
                    Preview parsed = parser.parse(doc.id(), doc.projectId(), doc.fileName(),
                            tuple.getT2().overview().title(), tuple.getT1(), doc.revision());
                    Preview ready = withMeta(parsed, doc.directImportRevision(),
                            "confirmed".equals(doc.directImportStatus()) ? "confirmed" : "ready",
                            doc.directImportConfirmedAt());
                    return directImportRepository.upsertDraft(doc.id(), doc.projectId(), ready)
                            .then(directImportRepository.markReady(doc.id()))
                            .thenReturn(ready);
                });
    }

    private Mono<List<AiTagSegment>> recognizeSingleEpisode(ScriptSourceRepository.Document doc,
                                                            io.agentscope.core.model.Model model,
                                                            EpisodeDraft episode,
                                                            List<String> allLines) {
        List<String> epLines = sliceLines(allLines, episode.startLine(), episode.endLine());
        if (epLines.isEmpty()) {
            return Mono.just(List.of());
        }
        List<int[]> windows = new ArrayList<>();
        for (int start = 0; start < epLines.size(); start += AI_TAG_CHUNK_LINES) {
            windows.add(new int[]{start, Math.min(epLines.size(), start + AI_TAG_CHUNK_LINES)});
        }
        return Flux.fromIterable(windows)
                .concatMap(window -> {
                    int offset = window[0];
                    int end = window[1];
                    List<JSONObject> payloadLines = new ArrayList<>(end - offset);
                    for (int i = offset; i < end; i++) {
                        payloadLines.add(JSONObject.of("lineNo", i - offset + 1, "text", epLines.get(i)));
                    }
                    JSONObject input = JSONObject.of("lines", payloadLines);
                    return callTagAgent(doc, model, episode.id(), input)
                            .map(result -> {
                                List<AiTagSegment> raw = result == null || result.segments() == null
                                        ? List.of() : result.segments();
                                return raw.stream()
                                        .filter(seg -> seg != null)
                                        .map(seg -> new AiTagSegment(
                                                seg.startLine() + offset,
                                                seg.endLine() + offset,
                                                seg.kind(), seg.title(), seg.interiorExterior(),
                                                seg.timeDescription(), seg.locationName(), seg.speaker()))
                                        .toList();
                            });
                })
                .collectList()
                .map(lists -> {
                    List<AiTagSegment> merged = new ArrayList<>();
                    lists.forEach(merged::addAll);
                    return merged;
                });
    }

    private Mono<AiTagResult> callTagAgent(ScriptSourceRepository.Document doc, io.agentscope.core.model.Model model,
                                           String episodeId, JSONObject input) {
        return Mono.defer(() -> {
            ReActAgent agent = agentFactory.scriptDirectImportTagAgent(model);
            return agent.call(JSON.toJSONString(input), AiTagResult.class,
                            RuntimeContext.builder()
                                    .sessionId("direct-import-tag:" + doc.id() + ":" + episodeId)
                                    .userId(String.valueOf(doc.userId()))
                                    .build())
                    .timeout(AI_CALL_TIMEOUT)
                    .map(msg -> parseStructured(msg, AiTagResult.class, "AI 行级标注返回格式无效，请重试"))
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "AI 行级标注模型未返回结果")))
                    .doFinally(signal -> agent.close());
        });
    }

    private Mono<AiEnrichOutput> callEnrichAgent(ScriptSourceRepository.Document doc,
                                                 io.agentscope.core.model.Model model,
                                                 JSONObject input) {
        return Mono.defer(() -> {
            ReActAgent agent = agentFactory.scriptDirectImportEnrichAgent(model);
            return agent.call(JSON.toJSONString(input), AiEnrichOutput.class,
                            RuntimeContext.builder()
                                    .sessionId("direct-import-enrich:" + doc.id())
                                    .userId(String.valueOf(doc.userId()))
                                    .build())
                    .timeout(AI_CALL_TIMEOUT)
                    .map(msg -> parseStructured(msg, AiEnrichOutput.class, "AI 设定补全返回格式无效，请重试"))
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "AI 设定补全模型未返回结果")))
                    .doFinally(signal -> agent.close());
        });
    }

    private <T> T parseStructured(Msg msg, Class<T> type, String errorMessage) {
        if (msg.hasStructuredData()) {
            return msg.getStructuredData(type);
        }
        String text = msg.getTextContent();
        if (!StringUtils.hasText(text)) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, errorMessage);
        }
        int start = text.indexOf('{');
        int end = text.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return JSON.parseObject(text.substring(start, end + 1), type);
        }
        throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, errorMessage);
    }

    private JSONObject buildEnrichInput(Preview preview) {
        List<JSONObject> chars = new ArrayList<>();
        for (int i = 0; i < preview.characters().size(); i++) {
            CharacterDraft c = preview.characters().get(i);
            chars.add(JSONObject.of("ref", "c" + (i + 1), "name", safe(c.name()),
                    "existingBio", safe(c.backgroundStory())));
        }
        List<JSONObject> locs = new ArrayList<>();
        for (int i = 0; i < preview.locations().size(); i++) {
            LocationDraft l = preview.locations().get(i);
            locs.add(JSONObject.of("ref", "l" + (i + 1), "name", safe(l.name()),
                    "defaultTime", safe(l.defaultTime())));
        }
        List<JSONObject> eps = new ArrayList<>();
        int usedChars = 0;
        for (int i = 0; i < preview.episodes().size(); i++) {
            EpisodeDraft ep = preview.episodes().get(i);
            StringBuilder digest = new StringBuilder();
            for (SceneDraft sc : ep.scenes()) {
                if (digest.length() >= 800) {
                    break;
                }
                digest.append('[').append(safe(sc.title())).append(" ").append(safe(sc.timeDescription())).append("] ");
                for (BlockDraft blk : sc.blocks()) {
                    if (digest.length() >= 800) {
                        break;
                    }
                    String snippet = safe(blk.content());
                    if (snippet.length() > 100) {
                        snippet = snippet.substring(0, 100);
                    }
                    if ("dialogue".equals(blk.blockType()) && StringUtils.hasText(blk.characterName())) {
                        digest.append(blk.characterName()).append(':');
                    }
                    digest.append(snippet).append(" / ");
                }
            }
            String digestText = digest.toString();
            if (usedChars + digestText.length() > AI_ENRICH_MAX_CHARS) {
                digestText = "";
            } else {
                usedChars += digestText.length();
            }
            eps.add(JSONObject.of("ref", "ep" + (i + 1), "episodeNumber", ep.episodeNumber(),
                    "title", safe(ep.title()), "digest", digestText));
        }
        return JSONObject.of(
                "title", preview.header() == null ? "" : safe(preview.header().title()),
                "existingSynopsis", preview.header() == null ? "" : safe(preview.header().synopsis()),
                "characters", chars,
                "locations", locs,
                "episodes", eps);
    }

    private Preview mergeEnrichOutput(Preview preview, AiEnrichOutput output, long nextRevision,
                                      String status, OffsetDateTime confirmedAt) {
        if (output == null) {
            return withMeta(preview, nextRevision, status, confirmedAt);
        }
        HeaderMeta old = preview.header() == null ? new HeaderMeta("", "", "", "", "") : preview.header();
        HeaderMeta header = new HeaderMeta(
                old.title(),
                preferFilled(old.logline(), output.logline()),
                preferFilled(old.synopsis(), output.synopsis()),
                preferFilled(old.genre(), output.genre()),
                preferFilled(old.narrativeStyle(), output.narrativeStyle()));

        Map<String, EnrichedCharacter> charMap = new HashMap<>();
        if (output.characters() != null) {
            output.characters().forEach(item -> {
                if (item != null && StringUtils.hasText(item.ref())) {
                    charMap.put(item.ref().trim(), item);
                }
            });
        }
        List<CharacterDraft> chars = new ArrayList<>(preview.characters().size());
        for (int i = 0; i < preview.characters().size(); i++) {
            CharacterDraft c = preview.characters().get(i);
            EnrichedCharacter e = charMap.get("c" + (i + 1));
            if (e == null) {
                chars.add(c);
            } else {
                chars.add(new CharacterDraft(c.id(), c.name(),
                        preferFilled(c.gender(), e.gender()),
                        preferFilled(c.identity(), e.identity()),
                        preferFilled(c.age(), e.age()),
                        preferFilled(c.occupation(), e.occupation()),
                        preferFilled(c.roleType(), e.roleType()),
                        preferFilled(c.personality(), e.personality()),
                        preferFilled(c.appearanceDescription(), e.appearanceDescription()),
                        preferFilled(c.backgroundStory(), e.backgroundStory()),
                        preferFilled(c.speechStyle(), e.speechStyle())));
            }
        }

        Map<String, EnrichedLocation> locMap = new HashMap<>();
        if (output.locations() != null) {
            output.locations().forEach(item -> {
                if (item != null && StringUtils.hasText(item.ref())) {
                    locMap.put(item.ref().trim(), item);
                }
            });
        }
        List<LocationDraft> locs = new ArrayList<>(preview.locations().size());
        for (int i = 0; i < preview.locations().size(); i++) {
            LocationDraft l = preview.locations().get(i);
            EnrichedLocation e = locMap.get("l" + (i + 1));
            if (e == null) {
                locs.add(l);
            } else {
                locs.add(new LocationDraft(l.id(), l.name(),
                        preferFilled(l.defaultTime(), e.defaultTime()),
                        preferFilled(l.atmosphere(), e.atmosphere()),
                        preferFilled(l.spacePurpose(), e.spacePurpose())));
            }
        }

        Map<String, EnrichedEpisode> epMap = new HashMap<>();
        if (output.episodes() != null) {
            output.episodes().forEach(item -> {
                if (item != null && StringUtils.hasText(item.ref())) {
                    epMap.put(item.ref().trim(), item);
                }
            });
        }
        List<EpisodeDraft> eps = new ArrayList<>(preview.episodes().size());
        for (int i = 0; i < preview.episodes().size(); i++) {
            EpisodeDraft ep = preview.episodes().get(i);
            EnrichedEpisode e = epMap.get("ep" + (i + 1));
            if (e == null || !StringUtils.hasText(e.summary())) {
                eps.add(ep);
            } else {
                eps.add(new EpisodeDraft(ep.id(), ep.episodeNumber(), ep.title(),
                        preferFilled(ep.summary(), e.summary()),
                        ep.startLine(), ep.endLine(), ep.sceneCount(), ep.blockCount(),
                        ep.reviewCount(), ep.needsAiReview(), ep.sourceMethod(), ep.scenes()));
            }
        }

        return new Preview(preview.documentId(), preview.projectId(), preview.fileName(), "direct",
                status, nextRevision, preview.sourceRevision(), preview.warning(), header, preview.stats(),
                chars, locs, eps, confirmedAt);
    }

    private Preview normalizePreview(ScriptSourceRepository.Document doc, String normalizedText,
                                     Preview incoming, long nextRevision) {
        Map<String, CharacterDraft> charById = new LinkedHashMap<>();
        if (incoming.characters() != null) {
            for (CharacterDraft c : incoming.characters()) {
                if (c == null || !StringUtils.hasText(c.name())) {
                    continue;
                }
                String id = StringUtils.hasText(c.id()) ? c.id().trim() : UUID.randomUUID().toString();
                charById.put(id, new CharacterDraft(id, truncate(c.name().trim(), 120),
                        ScriptDtos.Character.normalizeGender(c.gender()),
                        safe(c.identity()), safe(c.age()), safe(c.occupation()), safe(c.roleType()),
                        safe(c.personality()), safe(c.appearanceDescription()), safe(c.backgroundStory()),
                        safe(c.speechStyle())));
            }
        }
        Map<String, LocationDraft> locById = new LinkedHashMap<>();
        if (incoming.locations() != null) {
            for (LocationDraft l : incoming.locations()) {
                if (l == null || !StringUtils.hasText(l.name())) {
                    continue;
                }
                String id = StringUtils.hasText(l.id()) ? l.id().trim() : UUID.randomUUID().toString();
                locById.put(id, new LocationDraft(id, truncate(l.name().trim(), 160),
                        safe(l.defaultTime()), safe(l.atmosphere()), safe(l.spacePurpose())));
            }
        }

        List<EpisodeDraft> episodes = new ArrayList<>();
        List<EpisodeDraft> rawEpisodes = incoming.episodes() == null ? List.of() : incoming.episodes();
        for (int epIdx = 0; epIdx < rawEpisodes.size(); epIdx++) {
            EpisodeDraft ep = rawEpisodes.get(epIdx);
            if (ep == null) {
                continue;
            }
            String epId = StringUtils.hasText(ep.id()) ? ep.id().trim() : UUID.randomUUID().toString();
            List<SceneDraft> scenes = new ArrayList<>();
            int blockTotal = 0;
            int reviewTotal = 0;
            List<SceneDraft> rawScenes = ep.scenes() == null ? List.of() : ep.scenes();
            for (int scIdx = 0; scIdx < rawScenes.size(); scIdx++) {
                SceneDraft sc = rawScenes.get(scIdx);
                if (sc == null) {
                    continue;
                }
                String scId = StringUtils.hasText(sc.id()) ? sc.id().trim() : UUID.randomUUID().toString();
                String locId = StringUtils.hasText(sc.locationId()) && locById.containsKey(sc.locationId().trim())
                        ? sc.locationId().trim() : "";
                String locName = locId.isEmpty() ? safe(sc.locationName()) : locById.get(locId).name();
                String io = normalizeInteriorExterior(sc.interiorExterior());
                Set<String> sceneCharIds = new LinkedHashSet<>();
                if (sc.characterIds() != null) {
                    for (String cid : sc.characterIds()) {
                        if (cid != null && charById.containsKey(cid.trim())) {
                            sceneCharIds.add(cid.trim());
                        }
                    }
                }
                List<BlockDraft> blocks = new ArrayList<>();
                List<BlockDraft> rawBlocks = sc.blocks() == null ? List.of() : sc.blocks();
                for (BlockDraft blk : rawBlocks) {
                    if (blk == null) {
                        continue;
                    }
                    String blkId = StringUtils.hasText(blk.id()) ? blk.id().trim() : UUID.randomUUID().toString();
                    String type = normalizeBlockType(blk.blockType());
                    String cid = "";
                    String cname = "";
                    if ("dialogue".equals(type) && StringUtils.hasText(blk.characterId())
                            && charById.containsKey(blk.characterId().trim())) {
                        cid = blk.characterId().trim();
                        cname = charById.get(cid).name();
                        sceneCharIds.add(cid);
                    }
                    if (blk.needsReview()) {
                        reviewTotal++;
                    }
                    blockTotal++;
                    blocks.add(new BlockDraft(blkId, type, cid, cname, safeRaw(blk.content()),
                            blk.startLine(), blk.endLine(), blk.needsReview(),
                            StringUtils.hasText(blk.sourceMethod()) ? blk.sourceMethod() : "manual"));
                }
                scenes.add(new SceneDraft(scId, safe(sc.sceneCode()), truncate(safe(sc.title()), 160),
                        locId, locName, io, truncate(safe(sc.timeDescription()), 120),
                        safe(sc.actionSummary()), sc.startLine(), sc.endLine(),
                        sc.needsReview(), StringUtils.hasText(sc.sourceMethod()) ? sc.sourceMethod() : "manual",
                        List.copyOf(sceneCharIds), blocks));
            }
            boolean missingMeta = scenes.isEmpty() || scenes.stream().anyMatch(sc ->
                    sc.needsReview() || !StringUtils.hasText(sc.locationId()) || !StringUtils.hasText(sc.timeDescription()));
            int epNum = ep.episodeNumber() > 0 ? ep.episodeNumber() : epIdx + 1;
            String epTitle = StringUtils.hasText(ep.title()) ? truncate(ep.title().trim(), 160) : "第" + epNum + "集";
            episodes.add(new EpisodeDraft(epId, epNum, epTitle, safe(ep.summary()),
                    ep.startLine(), ep.endLine(), scenes.size(), blockTotal, reviewTotal,
                    !"ai".equals(ep.sourceMethod()) && (missingMeta || reviewTotal > 0),
                    StringUtils.hasText(ep.sourceMethod()) ? ep.sourceMethod() : "manual", scenes));
        }

        List<CharacterDraft> chars = List.copyOf(charById.values());
        List<LocationDraft> locs = List.copyOf(locById.values());
        HeaderMeta inHeader = incoming.header() == null ? new HeaderMeta("", "", "", "", "") : incoming.header();
        HeaderMeta header = new HeaderMeta(truncate(safe(inHeader.title()), 120),
                safe(inHeader.logline()), safe(inHeader.synopsis()),
                truncate(safe(inHeader.genre()), 80), safe(inHeader.narrativeStyle()));
        CoverageStats stats = parser.computeStats(normalizedText, chars, locs, episodes);
        String warning = parser.buildWarning(stats, episodes);
        return new Preview(doc.id(), doc.projectId(), doc.fileName(), "direct", doc.directImportStatus(),
                nextRevision, doc.revision(), warning, header, stats, chars, locs, episodes,
                doc.directImportConfirmedAt());
    }

    private ScriptDtos.ProjectSnapshot toProjectSnapshot(Preview preview, ScriptDtos.ProjectDetail existing) {
        if (preview.episodes() == null || preview.episodes().isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "预览中没有可导入的分集");
        }
        // 人物列表
        List<ScriptDtos.Character> characters = new ArrayList<>();
        Set<String> validCharIds = new LinkedHashSet<>();
        for (int i = 0; i < preview.characters().size(); i++) {
            CharacterDraft c = preview.characters().get(i);
            validCharIds.add(c.id());
            characters.add(new ScriptDtos.Character(
                    c.id(), truncate(c.name().trim(), 120),
                    ScriptDtos.Character.normalizeGender(c.gender()),
                    truncate(safe(c.identity()), 4000), truncate(safe(c.age()), 40),
                    truncate(safe(c.occupation()), 120), truncate(safe(c.roleType()), 80),
                    truncate(safe(c.personality()), 8000), "", "", "", "", "",
                    truncate(safe(c.appearanceDescription()), 12000), "",
                    truncate(safe(c.speechStyle()), 8000),
                    truncate(safe(c.backgroundStory()), 16000), "", i));
        }

        // 地点列表
        List<ScriptDtos.Location> locations = new ArrayList<>();
        Set<String> validLocIds = new LinkedHashSet<>();
        for (int i = 0; i < preview.locations().size(); i++) {
            LocationDraft l = preview.locations().get(i);
            validLocIds.add(l.id());
            locations.add(new ScriptDtos.Location(
                    l.id(), truncate(l.name().trim(), 160),
                    truncate(safe(l.spacePurpose()), 8000), "",
                    truncate(safe(l.defaultTime()), 120), "",
                    truncate(safe(l.atmosphere()), 8000), "", "", i));
        }

        // 分集、场次、正文块
        List<ScriptDtos.EpisodeSummary> episodeSummaries = new ArrayList<>();
        List<ScriptDtos.EpisodeDetail> episodeDetails = new ArrayList<>();
        Set<String> newEpisodeIds = new LinkedHashSet<>();
        Map<String, String> newSceneParent = new HashMap<>();
        for (int epIdx = 0; epIdx < preview.episodes().size(); epIdx++) {
            EpisodeDraft ep = preview.episodes().get(epIdx);
            int epNum = epIdx + 1;
            String epId = ep.id();
            newEpisodeIds.add(epId);
            List<ScriptDtos.Scene> scenes = new ArrayList<>();
            boolean hasAnyBlock = false;
            int sceneSeq = 0;
            for (SceneDraft sc : ep.scenes()) {
                if (scenes.size() >= 500) {
                    break;
                }
                sceneSeq++;
                String locId = StringUtils.hasText(sc.locationId()) && validLocIds.contains(sc.locationId())
                        ? sc.locationId() : "";
                Set<String> charIds = new LinkedHashSet<>();
                for (String cid : sc.characterIds()) {
                    if (validCharIds.contains(cid) && charIds.size() < 100) {
                        charIds.add(cid);
                    }
                }
                List<ScriptDtos.ScriptBlock> blocks = new ArrayList<>();
                int blkOrder = 0;
                for (BlockDraft blk : sc.blocks()) {
                    String rawContent = blk.content() == null ? "" : blk.content();
                    String type = normalizeBlockType(blk.blockType());
                    String cid = "";
                    if ("dialogue".equals(type) && StringUtils.hasText(blk.characterId())
                            && validCharIds.contains(blk.characterId())) {
                        cid = blk.characterId();
                        if (charIds.size() < 100) {
                            charIds.add(cid);
                        }
                    }
                    // 从对白行首括号修饰中提取 OS/VO/电话/广播传递方式与表演情绪提示，保留原始正文不改写。
                    String deliveryType = "normal";
                    String emotionCue = "";
                    if ("dialogue".equals(type) || "narration".equals(type)) {
                        String[] cue = extractDeliveryAndEmotion(rawContent);
                        deliveryType = cue[0];
                        emotionCue = cue[1];
                    }
                    // 单块超长时按长度切片保存，保证零丢失且通过长度校验。
                    for (String piece : splitLongBlock(rawContent)) {
                        if (blocks.size() >= 1000) {
                            break;
                        }
                        blocks.add(new ScriptDtos.ScriptBlock(
                                blkOrder == 0 || piece.equals(rawContent) ? blk.id() : UUID.randomUUID().toString(),
                                type, cid, piece, "original", deliveryType, emotionCue, blkOrder++));
                        if (StringUtils.hasText(piece)) {
                            hasAnyBlock = true;
                        }
                    }
                }
                newSceneParent.put(sc.id(), epId);
                scenes.add(new ScriptDtos.Scene(
                        sc.id(), locId, sceneSeq, truncate(safe(sc.title()), 160),
                        normalizeInteriorExterior(sc.interiorExterior()),
                        truncate(safe(sc.timeDescription()), 120),
                        "", truncate(safe(sc.actionSummary()), 20000), "", "", "",
                        scenes.size(), List.copyOf(charIds), blocks));
            }
            String epTitle = StringUtils.hasText(ep.title()) ? truncate(ep.title().trim(), 160) : "第" + epNum + "集";
            ScriptDtos.EpisodeSummary summary = new ScriptDtos.EpisodeSummary(
                    epId, epNum, epTitle, truncate(safe(ep.summary()), 16000),
                    "", "", "", "", 0, hasAnyBlock ? "complete" : "draft", epIdx);
            episodeSummaries.add(summary);
            episodeDetails.add(new ScriptDtos.EpisodeDetail(summary, scenes));
        }

        // 保留既有大纲、关系与世界观条目（只清理已失效的外部 ID 引用）
        List<ScriptDtos.CharacterRelation> preservedRelations = existing.characterRelations().stream()
                .filter(rel -> validCharIds.contains(rel.sourceCharacterId()) && validCharIds.contains(rel.targetCharacterId()))
                .toList();
        List<ScriptDtos.StoryEvent> preservedEvents = existing.storyEvents().stream()
                .map(ev -> {
                    String eid = StringUtils.hasText(ev.episodeId()) && newEpisodeIds.contains(ev.episodeId())
                            ? ev.episodeId() : "";
                    String sid = StringUtils.hasText(ev.sceneId()) && newSceneParent.containsKey(ev.sceneId())
                            && (eid.isEmpty() || eid.equals(newSceneParent.get(ev.sceneId())))
                            ? ev.sceneId() : "";
                    return new ScriptDtos.StoryEvent(ev.id(), ev.outlineSectionId(), eid, sid,
                            ev.eventType(), ev.title(), ev.description(), ev.sortOrder());
                }).toList();

        HeaderMeta h = preview.header() == null ? new HeaderMeta("", "", "", "", "") : preview.header();
        ScriptDtos.ProjectOverview oldOverview = existing.overview();
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                truncate(preferFilled(h.title(), oldOverview.title()), 120),
                oldOverview.contentType(),
                truncate(preferFilled(h.genre(), oldOverview.genre()), 80),
                truncate(preferFilled(h.logline(), oldOverview.logline()), 2000),
                truncate(preferFilled(h.synopsis(), oldOverview.synopsis()), 20000),
                oldOverview.targetDurationSeconds(),
                Math.max(1, Math.min(1000, episodeDetails.size())),
                truncate(preferFilled(h.narrativeStyle(), oldOverview.narrativeStyle()), 8000),
                oldOverview.theme(), oldOverview.mainPlot(), oldOverview.mainConflict(), oldOverview.endingDirection());

        ScriptDtos.ProjectDetail projectDetail = new ScriptDtos.ProjectDetail(
                existing.id(), existing.sourceType(), overview,
                existing.outlineSections(), preservedEvents,
                characters, preservedRelations,
                existing.worldSetting(), existing.worldItems(), locations,
                episodeSummaries, existing.stage(), existing.completionRate(),
                existing.productionStarted(), existing.revision(),
                existing.createdAt(), existing.updatedAt(), existing.coverUrl(), "direct");
        return new ScriptDtos.ProjectSnapshot(projectDetail, episodeDetails);
    }

    private List<String> splitLongBlock(String content) {
        if (content.length() <= MAX_BLOCK_CHARS) {
            return List.of(content);
        }
        List<String> parts = new ArrayList<>();
        for (int offset = 0; offset < content.length(); offset += MAX_BLOCK_CHARS) {
            parts.add(content.substring(offset, Math.min(content.length(), offset + MAX_BLOCK_CHARS)));
        }
        return parts;
    }

    private List<EpisodeDraft> selectEpisodes(Preview preview, List<String> requestedIds) {
        List<EpisodeDraft> all = preview.episodes() == null ? List.of() : preview.episodes();
        if (requestedIds == null || requestedIds.isEmpty()) {
            List<EpisodeDraft> abnormal = all.stream().filter(EpisodeDraft::needsAiReview).toList();
            if (abnormal.isEmpty()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "请至少选择一集执行 AI 智能识别");
            }
            return abnormal;
        }
        Set<String> idSet = Set.copyOf(requestedIds);
        List<EpisodeDraft> matched = all.stream().filter(ep -> idSet.contains(ep.id())).toList();
        if (matched.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "未找到所选分集，请刷新预览后重试");
        }
        return matched;
    }

    private List<String> sliceLines(List<String> allLines, int startLine, int endLine) {
        if (allLines.isEmpty()) {
            return List.of();
        }
        int from = Math.max(1, startLine) - 1;
        int to = Math.min(allLines.size(), Math.max(from + 1, endLine));
        return from >= allLines.size() ? List.of() : allLines.subList(from, to);
    }

    private Mono<ScriptSourceRepository.Document> requireDirectDocument(String projectId) {
        if (!StringUtils.hasText(projectId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "缺少剧本项目标识"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> sourceRepository.findByProject(userId, projectId.trim())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "该项目没有导入的剧本原文"))))
                .flatMap(doc -> "direct".equals(doc.importMode())
                        ? Mono.just(doc)
                        : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "该项目不是免改编直导模式")));
    }

    private Mono<Preview> loadDraft(ScriptSourceRepository.Document doc) {
        return directImportRepository.findDraft(doc.id())
                .map(draft -> syncMeta(draft, doc))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "直导预览尚未生成，请先刷新")));
    }

    private Mono<String> loadNormalizedText(ScriptSourceRepository.Document doc) {
        return sourceRepository.normalizedText(doc.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "原文正文缺失，请重新导入")));
    }

    private Preview syncMeta(Preview preview, ScriptSourceRepository.Document doc) {
        return withMeta(preview, doc.directImportRevision(), doc.directImportStatus(), doc.directImportConfirmedAt());
    }

    private Preview withMeta(Preview preview, long revision, String status, OffsetDateTime confirmedAt) {
        return new Preview(preview.documentId(), preview.projectId(), preview.fileName(), "direct",
                status, revision, preview.sourceRevision(), preview.warning(),
                preview.header(), preview.stats(), preview.characters(), preview.locations(),
                preview.episodes(), confirmedAt);
    }

    private String normalizeBlockType(String raw) {
        return switch (safe(raw)) {
            case "dialogue", "narration", "transition" -> safe(raw);
            default -> "action";
        };
    }

    private String normalizeInteriorExterior(String raw) {
        return switch (safe(raw)) {
            case "exterior", "mixed" -> safe(raw);
            default -> "interior";
        };
    }

    /** 从对白/旁白行首括号修饰中提取传递方式（OS/VO/电话/广播）与情绪语气提示，不改写原始正文。 */
    private static String[] extractDeliveryAndEmotion(String rawContent) {
        if (!StringUtils.hasText(rawContent)) {
            return new String[]{"normal", ""};
        }
        java.util.regex.Matcher matcher = java.util.regex.Pattern
                .compile("^\\s*((?:[（(\\[【][^）)\\]】]{1,24}[）)\\]】]\\s*)+)")
                .matcher(rawContent);
        if (!matcher.find()) {
            return new String[]{"normal", ""};
        }
        String qualifiers = matcher.group(1);
        String delivery = "normal";
        List<String> emotions = new ArrayList<>();
        java.util.regex.Matcher tokenMatcher = java.util.regex.Pattern
                .compile("[（(\\[【]([^）)\\]】]{1,24})[）)\\]】]")
                .matcher(qualifiers);
        while (tokenMatcher.find()) {
            String token = tokenMatcher.group(1).trim();
            String lower = token.toLowerCase(java.util.Locale.ROOT);
            if (lower.matches(".*(?:\\bo\\.?s\\.?\\b|内心|心声|独白|默念).*")) {
                delivery = "os";
            } else if (lower.matches(".*(?:\\bv\\.?o\\.?\\b|画外音|旁白).*")) {
                delivery = "vo";
            } else if (lower.matches(".*(?:电话|通话|手机|免提|phone).*")) {
                delivery = "phone";
            } else if (lower.matches(".*(?:广播|电视|音响|扬声器|播音|broadcast|radio).*")) {
                delivery = "broadcast";
            } else if (!token.isEmpty()) {
                emotions.add(token);
            }
        }
        return new String[]{delivery, truncate(String.join("，", emotions), 160)};
    }

    private String preferFilled(String primary, String fallback) {
        if (StringUtils.hasText(primary)) {
            return primary.trim();
        }
        return StringUtils.hasText(fallback) ? fallback.trim() : "";
    }

    private String safe(String value) {
        return value == null ? "" : value.trim();
    }

    private String safeRaw(String value) {
        return value == null ? "" : value;
    }

}
