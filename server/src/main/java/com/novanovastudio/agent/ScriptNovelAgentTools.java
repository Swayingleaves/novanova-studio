package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.EpisodeBodiesDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.ScriptSourceDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.TokenCostEstimate;
import com.novanovastudio.dto.WholeBookAdaptationDtos;
import com.novanovastudio.service.EpisodeBodiesService;
import com.novanovastudio.service.ScriptService;
import com.novanovastudio.service.ScriptSourceService;
import com.novanovastudio.service.StoryBibleService;
import com.novanovastudio.service.WholeBookAdaptationService;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolResultState;
import io.agentscope.core.tool.AgentTool;
import io.agentscope.core.tool.ToolCallParam;
import io.agentscope.core.tool.Toolkit;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 剧本工作台「小说」板块（原文、世界知识库、小说拆解）的 Nana 助手上下文装配与 ReAct 工具集。
 * <p>
 * 章节使用 {@code ch1..chN}、知识库条目使用 {@code sb1..sbN}、分集使用 {@code ep1..epN} 批内短序号，
 * 避免模型转抄长 UUID；跨 {@code ask_user_questions} 挂起/恢复的映射保存在会话 {@code novelRefMap} 中。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ScriptNovelAgentTools {

    private static final int DEFAULT_READ_CHARS = 6000;
    private static final int MAX_READ_CHARS = 12000;
    private static final int MAX_CONTEXT_CHAPTERS = 30;
    private static final Set<String> NOVEL_SECTIONS = Set.of("source", "storyBible", "adaptation");
    private static final Set<String> ITEM_TYPES = Set.of("character", "location", "relationship", "event", "storyline");
    private static final Set<String> ITEM_STATUSES = Set.of("pending", "confirmed", "rejected");
    private static final Set<String> ADAPTATION_FORMATS = Set.of(
            "comicDrama", "liveActionShort", "animation", "advertisement", "musicVideo", "storyShort");
    private static final Set<String> PACING_SET = Set.of("slow", "balanced", "fast");
    private static final Set<String> ADAPTATION_LEVELS = Set.of("faithful", "balanced", "bold");

    private final ScriptSourceService scriptSourceService;
    private final StoryBibleService storyBibleService;
    private final WholeBookAdaptationService wholeBookAdaptationService;
    private final EpisodeBodiesService episodeBodiesService;
    private final ScriptService scriptService;
    private final AgentEventEmitter eventEmitter;

    /** 单轮工具注册上下文。 */
    public record ToolSession(
            Long userId,
            String sessionId,
            String projectId,
            String textModel,
            String defaultTargetType,
            String defaultTargetId,
            Map<String, String> refMap) {}

    /** 构建注入到用户首条消息里的实时小说上下文；项目无原文时安全返回 {@code hasSource: false}。 */
    public Mono<JSONObject> buildNovelContext(
            String projectId,
            String section,
            String targetType,
            String targetId,
            Map<String, String> refMap) {
        Mono<Optional<ScriptSourceDtos.ImportStatus>> statusMono = scriptSourceService.status(projectId)
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<Optional<ScriptSourceDtos.SourceTree>> treeMono = scriptSourceService.tree(projectId)
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<Optional<StoryBibleDtos.JobStatus>> sbJobMono = storyBibleService
                .getAnalysisStatus(new StoryBibleDtos.JobRequest(projectId, null))
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<List<WholeBookAdaptationDtos.View>> wbMono = wholeBookAdaptationService.active(projectId)
                .onErrorReturn(List.of()).defaultIfEmpty(List.of());
        Mono<Optional<EpisodeBodiesDtos.Job>> bodiesMono = episodeBodiesService.latest(projectId)
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<Optional<StoryBibleDtos.ItemDetail>> focusedItemMono =
                "storyBibleItem".equals(targetType) && StringUtils.hasText(targetId)
                        ? storyBibleService.getItem(new StoryBibleDtos.GetItemRequest(projectId, targetId))
                                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty())
                        : Mono.just(Optional.empty());

        return Mono.zip(statusMono, treeMono, sbJobMono, wbMono, bodiesMono, focusedItemMono)
                .map(tuple -> {
                    Optional<ScriptSourceDtos.ImportStatus> statusOpt = tuple.getT1();
                    Optional<ScriptSourceDtos.SourceTree> treeOpt = tuple.getT2();
                    Optional<StoryBibleDtos.JobStatus> sbJobOpt = tuple.getT3();
                    List<WholeBookAdaptationDtos.View> wbList = tuple.getT4();
                    Optional<EpisodeBodiesDtos.Job> bodiesOpt = tuple.getT5();
                    Optional<StoryBibleDtos.ItemDetail> focusedItemOpt = tuple.getT6();

                    JSONObject root = new JSONObject();
                    root.put("currentNovelSection", NOVEL_SECTIONS.contains(section) ? section : "");
                    boolean hasSource = statusOpt.isPresent() || treeOpt.isPresent();
                    root.put("hasSource", hasSource);
                    if (!hasSource) {
                        return root;
                    }

                    statusOpt.ifPresent(st -> {
                        root.put("fileName", safe(st.fileName()));
                        root.put("importStatus", safe(st.status()));
                        root.put("importStage", safe(st.stage()));
                        root.put("revision", st.revision());
                        root.put("confirmedRevision", st.confirmedRevision());
                        root.put("structureConfirmed", st.confirmedRevision() != null
                                && st.confirmedRevision() == st.revision());
                        if (StringUtils.hasText(st.warning())) {
                            root.put("sourceWarning", st.warning());
                        }
                    });

                    treeOpt.ifPresent(tree -> {
                        root.put("sourceType", safe(tree.sourceType()));
                        root.put("chapterCount", tree.sections() == null ? 0 : tree.sections().size());
                        JSONArray chapters = new JSONArray();
                        if (tree.sections() != null) {
                            int limit = Math.min(tree.sections().size(), MAX_CONTEXT_CHAPTERS);
                            for (int i = 0; i < tree.sections().size(); i++) {
                                ScriptSourceDtos.Section sec = tree.sections().get(i);
                                String ref = "ch" + (i + 1);
                                if ("sourceSection".equals(targetType) && sec.id().equals(targetId)) {
                                    root.put("currentSourceSectionRef", ref);
                                    root.put("currentSourceSectionTitle", safe(sec.title()));
                                }
                                if (i < limit) {
                                    JSONObject item = new JSONObject();
                                    item.put("ref", ref);
                                    item.put("title", safe(sec.title()));
                                    item.put("sectionType", safe(sec.sectionType()));
                                    item.put("chars", Math.max(0, sec.endOffset() - sec.startOffset()));
                                    if (sec.needsReview()) item.put("needsReview", true);
                                    chapters.add(item);
                                }
                            }
                        }
                        root.put("chaptersPreview", chapters);
                    });

                    if ("storyBibleTab".equals(targetType) && StringUtils.hasText(targetId)) {
                        root.put("currentStoryBibleTab", targetId);
                    }
                    focusedItemOpt.ifPresent(detail -> {
                        String ref = assignStoryBibleRef(refMap, detail.item().id());
                        JSONObject focused = new JSONObject();
                        focused.put("itemRef", ref);
                        focused.put("itemType", detail.item().itemType());
                        focused.put("name", detail.item().name());
                        focused.put("status", detail.item().status());
                        focused.put("summary", clip(detail.item().summary(), 300));
                        root.put("focusedStoryBibleItem", focused);
                    });

                    sbJobOpt.ifPresent(job -> {
                        JSONObject sb = new JSONObject();
                        sb.put("status", safe(job.status()));
                        sb.put("stage", safe(job.stage()));
                        sb.put("processedUnits", job.processedUnits());
                        sb.put("totalUnits", job.totalUnits());
                        if (StringUtils.hasText(job.errorMessage())) {
                            sb.put("errorMessage", clip(job.errorMessage(), 200));
                        }
                        root.put("storyBibleAnalysisJob", sb);
                    });

                    if (!wbList.isEmpty()) {
                        WholeBookAdaptationDtos.View wb = wbList.getFirst();
                        JSONObject wbObj = new JSONObject();
                        wbObj.put("phase", safe(wb.phase()));
                        wbObj.put("stage", safe(wb.stage()));
                        wbObj.put("status", safe(wb.status()));
                        wbObj.put("processedUnits", wb.processedUnits());
                        wbObj.put("totalUnits", wb.totalUnits());
                        wbObj.put("lockedEpisodeCount", wb.lockedEpisodeCount());
                        wbObj.put("hasStrategy", wb.strategy() != null);
                        if (wb.strategy() != null && wb.strategy().arcs() != null) {
                            wbObj.put("arcCount", wb.strategy().arcs().size());
                        }
                        if (StringUtils.hasText(wb.errorMessage())) {
                            wbObj.put("errorMessage", clip(wb.errorMessage(), 200));
                        }
                        root.put("wholeBookAdaptationJob", wbObj);
                    }

                    bodiesOpt.ifPresent(bodies -> {
                        JSONObject bObj = new JSONObject();
                        bObj.put("status", safe(bodies.status()));
                        bObj.put("mode", safe(bodies.mode()));
                        bObj.put("processedEpisodes", bodies.processedEpisodes());
                        bObj.put("totalEpisodes", bodies.totalEpisodes());
                        if (StringUtils.hasText(bodies.errorMessage())) {
                            bObj.put("errorMessage", clip(bodies.errorMessage(), 200));
                        }
                        root.put("episodeBodiesJob", bObj);
                    });

                    return root;
                })
                .onErrorReturn(new JSONObject(Map.of("hasSource", false)))
                .defaultIfEmpty(new JSONObject(Map.of("hasSource", false)));
    }

    /** 将小说全流程读写及任务编排工具注册到当前回合的工具集中。 */
    public void registerTools(Toolkit toolkit, ToolSession ctx) {
        registerSourceTools(toolkit, ctx);
        registerStoryBibleTools(toolkit, ctx);
        registerAdaptationTools(toolkit, ctx);
    }

    // ===== 1. 原文导入与章节校对工具 =====

    private void registerSourceTools(Toolkit toolkit, ToolSession ctx) {
        Map<String, Object> overviewParams = schema(Map.of(
                "page", Map.of("type", "integer", "description", "页码，从 1 开始，默认 1"),
                "pageSize", Map.of("type", "integer", "description", "每页条数，默认 50，最大 100")), List.of());
        toolkit.registerAgentTool(agentTool("novel_source_get_overview",
                "读取小说原文导入状态、修订号、是否已确认结构及分页章节目录（返回 ch1..chN 短序号）。",
                overviewParams, (callId, args) -> getSourceOverview(callId, ctx, args)));

        Map<String, Object> readParams = schema(Map.of(
                "sectionRef", prop("string", "章节短序号（如 ch1），留空则读取当前界面选中的章节或首章"),
                "offset", Map.of("type", "integer", "description", "章内字符起始偏移，从 0 开始，默认 0"),
                "maxChars", Map.of("type", "integer", "description", "最多读取字符数，默认 6000，上限 12000")), List.of());
        toolkit.registerAgentTool(agentTool("novel_source_read_section",
                "分页读取指定小说章节的正文内容。",
                readParams, (callId, args) -> readSourceSection(callId, ctx, args)));

        Map<String, Object> renameParams = schema(Map.of(
                "sectionRef", prop("string", "章节短序号（如 ch1）"),
                "title", prop("string", "新的章节标题（1~255 字）")), List.of("sectionRef", "title"));
        toolkit.registerAgentTool(agentTool("novel_source_rename_section",
                "重命名指定原文章节标题。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                renameParams, (callId, args) -> renameSourceSection(callId, ctx, args)));

        toolkit.registerAgentTool(agentTool("novel_source_confirm_structure",
                "确认当前原文目录结构修订（确认后方可启动世界知识库分析）。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                schema(Map.of(), List.of()), (callId, args) -> confirmSourceStructure(callId, ctx)));

        toolkit.registerAgentTool(agentTool("novel_source_quote_detect_chapters",
                "免费估算 AI 智能识别章节标题的候选行数量、费率及预估消耗积分区间。",
                schema(Map.of(), List.of()), (callId, args) -> quoteDetectSourceChapters(callId, ctx)));

        toolkit.registerAgentTool(agentTool("novel_source_detect_chapters",
                "调用文本模型智能识别全书章节标题并重建目录及自动确认（按 Token 实时扣费）。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                schema(Map.of(), List.of()), (callId, args) -> detectSourceChapters(callId, ctx)));
    }

    private Mono<ToolResultBlock> getSourceOverview(String callId, ToolSession ctx, Map<String, Object> args) {
        int page = intArg(args, "page", 1, 1, 500);
        int pageSize = intArg(args, "pageSize", 50, 1, 100);
        Mono<Optional<ScriptSourceDtos.ImportStatus>> statusMono = scriptSourceService.status(ctx.projectId())
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<Optional<ScriptSourceDtos.SourceTree>> treeMono = scriptSourceService.tree(ctx.projectId())
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());

        return Mono.zip(statusMono, treeMono).map(tuple -> {
            Optional<ScriptSourceDtos.ImportStatus> statusOpt = tuple.getT1();
            Optional<ScriptSourceDtos.SourceTree> treeOpt = tuple.getT2();
            if (statusOpt.isEmpty() && treeOpt.isEmpty()) {
                return okResult(callId, "novel_source_get_overview", Map.of("hasSource", false, "message", "当前项目尚未导入小说或剧本原文"));
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("hasSource", true);
            statusOpt.ifPresent(st -> {
                out.put("fileName", safe(st.fileName()));
                out.put("status", safe(st.status()));
                out.put("stage", safe(st.stage()));
                out.put("revision", st.revision());
                out.put("confirmedRevision", st.confirmedRevision());
                out.put("structureConfirmed", st.confirmedRevision() != null && st.confirmedRevision() == st.revision());
                out.put("warning", safe(st.warning()));
            });
            treeOpt.ifPresent(tree -> {
                List<ScriptSourceDtos.Section> sections = tree.sections() == null ? List.of() : tree.sections();
                out.put("sourceType", safe(tree.sourceType()));
                out.put("totalChapters", sections.size());
                int from = Math.min((page - 1) * pageSize, sections.size());
                int to = Math.min(from + pageSize, sections.size());
                List<Map<String, Object>> pageItems = new ArrayList<>();
                for (int i = from; i < to; i++) {
                    ScriptSourceDtos.Section sec = sections.get(i);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("sectionRef", "ch" + (i + 1));
                    row.put("title", safe(sec.title()));
                    row.put("sectionType", safe(sec.sectionType()));
                    row.put("chars", Math.max(0, sec.endOffset() - sec.startOffset()));
                    row.put("needsReview", sec.needsReview());
                    pageItems.add(row);
                }
                out.put("page", page);
                out.put("pageSize", pageSize);
                out.put("chapters", pageItems);
            });
            return okResult(callId, "novel_source_get_overview", out);
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_get_overview", err.getMessage())));
    }

    private Mono<ToolResultBlock> readSourceSection(String callId, ToolSession ctx, Map<String, Object> args) {
        String sectionRef = str(args.get("sectionRef"));
        int offset = intArg(args, "offset", 0, 0, Integer.MAX_VALUE);
        int maxChars = intArg(args, "maxChars", DEFAULT_READ_CHARS, 200, MAX_READ_CHARS);

        return scriptSourceService.tree(ctx.projectId()).flatMap(tree -> {
            List<ScriptSourceDtos.Section> sections = tree.sections() == null ? List.of() : tree.sections();
            if (sections.isEmpty()) {
                return Mono.just(errResult(callId, "novel_source_read_section", "当前原文没有可读取的章节"));
            }
            ResolvedSection resolved = resolveSection(sections, sectionRef, ctx);
            if (resolved == null) {
                return Mono.just(errResult(callId, "novel_source_read_section", "未找到章节：" + sectionRef));
            }
            return scriptSourceService.section(new ScriptSourceDtos.SectionRequest(ctx.projectId(), resolved.section().id()))
                    .map(detail -> {
                        String full = detail.content() == null ? "" : detail.content();
                        int start = Math.min(offset, full.length());
                        int end = Math.min(start + maxChars, full.length());
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("sectionRef", resolved.ref());
                        out.put("title", safe(resolved.section().title()));
                        out.put("totalChars", full.length());
                        out.put("offset", start);
                        out.put("returnedChars", end - start);
                        out.put("hasMore", end < full.length());
                        out.put("nextOffset", end);
                        out.put("content", full.substring(start, end));
                        return okResult(callId, "novel_source_read_section", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_read_section", err.getMessage())));
    }

    private Mono<ToolResultBlock> renameSourceSection(String callId, ToolSession ctx, Map<String, Object> args) {
        String sectionRef = str(args.get("sectionRef"));
        String title = clip(str(args.get("title")), 255);
        if (!StringUtils.hasText(sectionRef) || !StringUtils.hasText(title)) {
            return Mono.just(errResult(callId, "novel_source_rename_section", "sectionRef 和 title 不能为空"));
        }
        return scriptSourceService.tree(ctx.projectId()).flatMap(tree -> {
            ResolvedSection resolved = resolveSection(tree.sections(), sectionRef, ctx);
            if (resolved == null) {
                return Mono.just(errResult(callId, "novel_source_rename_section", "未找到章节：" + sectionRef));
            }
            return scriptSourceService.rename(new ScriptSourceDtos.RenameRequest(
                            ctx.projectId(), resolved.section().id(), tree.revision(), title))
                    .map(mut -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("sourceChanged", true);
                        out.put("sectionRef", resolved.ref());
                        out.put("title", title);
                        out.put("revision", mut.revision());
                        eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                ctx.sessionId(), callId, true, "已将 " + resolved.ref() + " 重命名为「" + title + "」", out));
                        return okResult(callId, "novel_source_rename_section", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_rename_section", err.getMessage())));
    }

    private Mono<ToolResultBlock> confirmSourceStructure(String callId, ToolSession ctx) {
        return scriptSourceService.tree(ctx.projectId()).flatMap(tree -> scriptSourceService
                .confirmStructure(new ScriptSourceDtos.ConfirmStructureRequest(ctx.projectId(), tree.revision()))
                .map(st -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("sourceChanged", true);
                    out.put("revision", st.revision());
                    out.put("confirmedRevision", st.confirmedRevision());
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                            ctx.sessionId(), callId, true, "已确认原文目录结构（修订 #" + st.revision() + "）", out));
                    return okResult(callId, "novel_source_confirm_structure", out);
                })).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_confirm_structure", err.getMessage())));
    }

    private Mono<ToolResultBlock> quoteDetectSourceChapters(String callId, ToolSession ctx) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_source_quote_detect_chapters", "当前未选择文本模型"));
        }
        return scriptSourceService.tree(ctx.projectId()).flatMap(tree -> scriptSourceService
                .quoteDetectChapters(new ScriptSourceDtos.DetectChaptersRequest(
                        ctx.projectId(), tree.revision(), ctx.textModel()))
                .map(quote -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("candidateCount", quote.candidateCount());
                    out.put("model", quote.model());
                    out.put("billingRate", formatBillingRate(quote.billingConfiguration()));
                    appendCostEstimate(out, quote.costEstimate());
                    return okResult(callId, "novel_source_quote_detect_chapters", out);
                })).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_quote_detect_chapters", err.getMessage())));
    }

    private Mono<ToolResultBlock> detectSourceChapters(String callId, ToolSession ctx) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_source_detect_chapters", "当前未选择文本模型"));
        }
        return scriptSourceService.tree(ctx.projectId()).flatMap(tree -> scriptSourceService
                .detectChapters(new ScriptSourceDtos.DetectChaptersRequest(
                        ctx.projectId(), tree.revision(), ctx.textModel()))
                .map(res -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("sourceChanged", true);
                    out.put("chapterCount", res.chapterCount());
                    out.put("revision", res.revision());
                    out.put("confirmedRevision", res.confirmedRevision());
                    if (StringUtils.hasText(res.warning())) out.put("warning", res.warning());
                    if (res.tokenUsage() != null && res.tokenUsage().consumedCredits() != null) {
                        out.put("chargedCredits", CreditAmounts.text(res.tokenUsage().consumedCredits()));
                    }
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                            ctx.sessionId(), callId, true,
                            "已 AI 识别 " + res.chapterCount() + " 个章节并自动确认结构", out));
                    return okResult(callId, "novel_source_detect_chapters", out);
                })).onErrorResume(err -> Mono.just(errResult(callId, "novel_source_detect_chapters", err.getMessage())));
    }

    // ===== 2. 世界知识库工具 =====

    private void registerStoryBibleTools(Toolkit toolkit, ToolSession ctx) {
        Map<String, Object> listParams = schema(Map.of(
                "itemType", prop("string", "条目类型：character / location / relationship / event / storyline，留空查全部"),
                "status", prop("string", "审核状态：pending / confirmed / rejected，留空查全部有效条目"),
                "keyword", prop("string", "名称或别名关键字"),
                "page", Map.of("type", "integer", "description", "页码，从 1 开始，默认 1"),
                "pageSize", Map.of("type", "integer", "description", "每页条数，默认 20，上限 50"),
                "includeJobStatus", Map.of("type", "boolean", "description", "是否同时附带最近分析任务进度")), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_list_items",
                "分页检索世界知识库条目（返回 sb1..sbN 短序号），可选附带当前分析任务状态。",
                listParams, (callId, args) -> listStoryBibleItems(callId, ctx, args)));

        Map<String, Object> detailParams = schema(Map.of(
                "itemRef", prop("string", "知识库条目短序号（如 sb1），留空则读取当前打开的知识库条目")), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_get_item",
                "查看指定知识库条目的详细档案、别名、关联关系、待审建议及原文证据引文。",
                detailParams, (callId, args) -> getStoryBibleItem(callId, ctx, args)));

        Map<String, Object> quoteParams = schema(Map.of(
                "sectionRefs", arrayProp("可选，要分析的原文章节短序号列表（如 [\"ch1\",\"ch2\"]），留空分析全书",
                        prop("string", "章节短序号"))), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_quote_analysis",
                "免费获取世界知识库分析报价，返回计费字数、预计批次数及模型 Token 费率。",
                quoteParams, (callId, args) -> quoteStoryBibleAnalysis(callId, ctx, args)));

        Map<String, Object> saveParams = schema(Map.of(
                "itemRef", prop("string", "要编辑的条目短序号（如 sb1）；留空则新建人工条目"),
                "itemType", prop("string", "条目类型（新建时必填）：character / location / relationship / event / storyline"),
                "name", prop("string", "条目名称（新建时必填）"),
                "summary", prop("string", "条目摘要说明"),
                "aliases", arrayProp("别名列表（仅人物/地点生效）", prop("string", "别名")),
                "storyTime", prop("string", "故事时间描述（仅事件常用）"),
                "storyTimeStatus", prop("string", "时间状态：known 或 uncertain")), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_save_item",
                "新建或编辑世界知识库条目并锁定确认。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                saveParams, (callId, args) -> saveStoryBibleItem(callId, ctx, args)));

        Map<String, Object> confirmParams = schema(Map.of(
                "itemRefs", arrayProp("指定要确认的条目短序号列表（如 [\"sb1\",\"sb2\"]）", prop("string", "条目短序号")),
                "confirmAllItemType", prop("string", "若传入类型（如 character），则全量确认该分类下全部待审条目")), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_confirm_items",
                "批量确认选定的待审知识库条目，或全量确认某一分类的全部待审条目。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                confirmParams, (callId, args) -> confirmStoryBibleItems(callId, ctx, args)));

        Map<String, Object> rejectParams = schema(Map.of(
                "itemRef", prop("string", "要驳回的条目短序号（如 sb1）")), List.of("itemRef"));
        toolkit.registerAgentTool(agentTool("novel_story_bible_reject_item",
                "驳回指定知识库条目或待审建议。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                rejectParams, (callId, args) -> rejectStoryBibleItem(callId, ctx, args)));

        Map<String, Object> startAnalysisParams = schema(Map.of(
                "sectionRefs", arrayProp("可选章节短序号列表（留空分析全书）", prop("string", "章节短序号"))), List.of());
        toolkit.registerAgentTool(agentTool("novel_story_bible_start_analysis",
                "提交后台世界知识库全书/指定章节提取任务并立即返回初始进度（按 Token 实时结算）。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                startAnalysisParams, (callId, args) -> startStoryBibleAnalysis(callId, ctx, args)));

        Map<String, Object> controlParams = schema(Map.of(
                "action", prop("string", "控制动作：retry（续跑可重试任务）或 cancel（取消进行中任务）")), List.of("action"));
        toolkit.registerAgentTool(agentTool("novel_story_bible_control_analysis",
                "续跑或取消当前世界知识库分析任务。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                controlParams, (callId, args) -> controlStoryBibleAnalysis(callId, ctx, args)));
    }

    private Mono<ToolResultBlock> listStoryBibleItems(String callId, ToolSession ctx, Map<String, Object> args) {
        String rawType = str(args.get("itemType"));
        String itemType = ITEM_TYPES.contains(rawType) ? rawType : null;
        String rawStatus = str(args.get("status"));
        String status = ITEM_STATUSES.contains(rawStatus) ? rawStatus : null;
        String keyword = emptyToNull(str(args.get("keyword")));
        int page = intArg(args, "page", 1, 1, 500);
        int pageSize = intArg(args, "pageSize", 20, 1, 50);
        boolean includeJob = Boolean.TRUE.equals(args.get("includeJobStatus"));

        Mono<StoryBibleDtos.ItemPage> itemsMono = storyBibleService.listItems(
                new StoryBibleDtos.ListItemsRequest(ctx.projectId(), itemType, status, keyword, page, pageSize));
        Mono<Optional<StoryBibleDtos.JobStatus>> jobMono = includeJob
                ? storyBibleService.getAnalysisStatus(new StoryBibleDtos.JobRequest(ctx.projectId(), null))
                        .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty())
                : Mono.just(Optional.empty());

        return Mono.zip(itemsMono, jobMono).map(tuple -> {
            StoryBibleDtos.ItemPage itemPage = tuple.getT1();
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("total", itemPage.total());
            out.put("page", itemPage.page());
            out.put("pageSize", itemPage.pageSize());
            List<Map<String, Object>> rows = new ArrayList<>();
            for (StoryBibleDtos.ItemSummary item : itemPage.items()) {
                String ref = assignStoryBibleRef(ctx.refMap(), item.id());
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("itemRef", ref);
                row.put("itemType", item.itemType());
                row.put("name", item.name());
                row.put("status", item.status());
                row.put("summary", clip(item.summary(), 240));
                if (item.aliases() != null && !item.aliases().isEmpty()) {
                    row.put("aliases", item.aliases());
                }
                row.put("evidenceCount", item.evidenceCount());
                row.put("suggestionCount", item.suggestionCount());
                if ("event".equals(item.itemType())) {
                    row.put("storyTime", safe(item.storyTime()));
                }
                rows.add(row);
            }
            out.put("items", rows);
            tuple.getT2().ifPresent(job -> out.put("analysisJob", summarizeStoryBibleJob(job)));
            return okResult(callId, "novel_story_bible_list_items", out);
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_list_items", err.getMessage())));
    }

    private Mono<ToolResultBlock> getStoryBibleItem(String callId, ToolSession ctx, Map<String, Object> args) {
        String itemRef = str(args.get("itemRef"));
        String targetId = resolveStoryBibleItemId(ctx, itemRef);
        if (!StringUtils.hasText(targetId)) {
            return Mono.just(errResult(callId, "novel_story_bible_get_item",
                    "请先通过 novel_story_bible_list_items 获取条目短序号（如 sb1），或在页面打开条目"));
        }
        return storyBibleService.getItem(new StoryBibleDtos.GetItemRequest(ctx.projectId(), targetId))
                .map(detail -> {
                    String ref = assignStoryBibleRef(ctx.refMap(), detail.item().id());
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("itemRef", ref);
                    out.put("itemType", detail.item().itemType());
                    out.put("name", detail.item().name());
                    out.put("status", detail.item().status());
                    out.put("origin", detail.item().origin());
                    out.put("locked", detail.item().locked());
                    out.put("summary", detail.item().summary());
                    out.put("storyTime", detail.item().storyTime());
                    out.put("storyTimeStatus", detail.item().storyTimeStatus());
                    out.put("aliases", detail.aliases() == null ? List.of()
                            : detail.aliases().stream().map(StoryBibleDtos.Alias::alias).toList());
                    out.put("links", summarizeLinks(detail.links()));
                    out.put("referencedBy", summarizeLinks(detail.referencedBy()));
                    List<String> quotes = new ArrayList<>();
                    if (detail.evidences() != null) {
                        detail.evidences().stream().limit(15).forEach(ev -> quotes.add(ev.quote()));
                    }
                    out.put("evidenceQuotes", quotes);
                    out.put("suggestionCount", detail.suggestions() == null ? 0 : detail.suggestions().size());
                    return okResult(callId, "novel_story_bible_get_item", out);
                })
                .onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_get_item", err.getMessage())));
    }

    private Mono<ToolResultBlock> quoteStoryBibleAnalysis(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_story_bible_quote_analysis", "当前未选择文本模型"));
        }
        List<String> sectionRefs = stringListArg(args, "sectionRefs");
        Mono<List<String>> sectionIdsMono = resolveSectionIds(ctx.projectId(), sectionRefs);
        return sectionIdsMono.flatMap(sectionIds -> storyBibleService
                .quoteAnalysis(new StoryBibleDtos.QuoteRequest(ctx.projectId(), ctx.textModel(), sectionIds))
                .map(quote -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("model", quote.model());
                    out.put("billableChars", quote.billableChars());
                    out.put("estimatedBatches", quote.estimatedBatches());
                    out.put("sourceRevision", quote.sourceRevision());
                    out.put("scope", sectionIds.isEmpty() ? "wholeBook" : sectionIds.size() + " sections");
                    out.put("billingRate", formatBillingRate(quote.billingConfiguration()));
                    appendCostEstimate(out, quote.costEstimate());
                    return okResult(callId, "novel_story_bible_quote_analysis", out);
                })).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_quote_analysis", err.getMessage())));
    }

    private Mono<ToolResultBlock> saveStoryBibleItem(String callId, ToolSession ctx, Map<String, Object> args) {
        String itemRef = str(args.get("itemRef"));
        String existingId = StringUtils.hasText(itemRef) ? ctx.refMap().get(itemRef) : null;
        if (StringUtils.hasText(itemRef) && !StringUtils.hasText(existingId)) {
            return Mono.just(errResult(callId, "novel_story_bible_save_item", "未找到条目序号：" + itemRef));
        }

        Mono<Optional<StoryBibleDtos.ItemDetail>> existingMono = StringUtils.hasText(existingId)
                ? storyBibleService.getItem(new StoryBibleDtos.GetItemRequest(ctx.projectId(), existingId))
                        .map(Optional::of).defaultIfEmpty(Optional.empty())
                : Mono.just(Optional.empty());

        return existingMono.flatMap(opt -> {
            StoryBibleDtos.ItemDetail base = opt.orElse(null);
            String itemType = base != null ? base.item().itemType() : str(args.get("itemType"));
            if (!ITEM_TYPES.contains(itemType)) {
                return Mono.just(errResult(callId, "novel_story_bible_save_item",
                        "itemType 必须为 character / location / relationship / event / storyline"));
            }
            String name = str(args.get("name"));
            if (!StringUtils.hasText(name)) {
                name = base != null ? base.item().name() : "";
            }
            if (!StringUtils.hasText(name)) {
                return Mono.just(errResult(callId, "novel_story_bible_save_item", "新建条目必须提供 name"));
            }
            String summary = args.containsKey("summary")
                    ? (args.get("summary") == null ? "" : String.valueOf(args.get("summary")))
                    : (base != null ? safe(base.item().summary()) : "");
            List<String> aliases = args.containsKey("aliases")
                    ? stringListArg(args, "aliases")
                    : (base != null && base.aliases() != null
                            ? base.aliases().stream().map(StoryBibleDtos.Alias::alias).toList() : List.of());
            List<StoryBibleDtos.LinkInput> links = base != null && base.links() != null
                    ? base.links().stream().map(l -> new StoryBibleDtos.LinkInput(l.relatedItemId(), l.role())).toList()
                    : null;
            String storyTime = args.containsKey("storyTime")
                    ? str(args.get("storyTime"))
                    : (base != null ? safe(base.item().storyTime()) : "");
            String storyTimeStatus = args.containsKey("storyTimeStatus")
                    ? str(args.get("storyTimeStatus"))
                    : (base != null ? safe(base.item().storyTimeStatus()) : "uncertain");
            JSONObject attrs = base != null && base.item().attributes() != null
                    ? base.item().attributes() : new JSONObject();
            long expectedRev = base != null ? base.item().revision() : 0L;

            StoryBibleDtos.SaveItemRequest saveReq = new StoryBibleDtos.SaveItemRequest(
                    ctx.projectId(), base != null ? base.item().id() : null, expectedRev,
                    itemType, name, summary, attrs, aliases, links, storyTime, storyTimeStatus);
            return storyBibleService.saveItem(saveReq).map(saved -> {
                String ref = assignStoryBibleRef(ctx.refMap(), saved.item().id());
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("storyBibleChanged", true);
                out.put("itemRef", ref);
                out.put("itemType", saved.item().itemType());
                out.put("name", saved.item().name());
                out.put("status", saved.item().status());
                eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                        ctx.sessionId(), callId, true, "已保存知识库条目「" + saved.item().name() + "」", out));
                return okResult(callId, "novel_story_bible_save_item", out);
            });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_save_item", err.getMessage())));
    }

    private Mono<ToolResultBlock> confirmStoryBibleItems(String callId, ToolSession ctx, Map<String, Object> args) {
        String confirmAllType = str(args.get("confirmAllItemType"));
        if (StringUtils.hasText(confirmAllType)) {
            if (!ITEM_TYPES.contains(confirmAllType)) {
                return Mono.just(errResult(callId, "novel_story_bible_confirm_items", "不支持的分类：" + confirmAllType));
            }
            return storyBibleService.confirmAllItems(
                            new StoryBibleDtos.BatchConfirmAllRequest(ctx.projectId(), confirmAllType))
                    .map(res -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("ok", true);
                        out.put("storyBibleChanged", true);
                        out.put("itemType", confirmAllType);
                        out.put("confirmedCount", res.confirmedCount());
                        eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                ctx.sessionId(), callId, true,
                                "已全量确认「" + confirmAllType + "」分类 " + res.confirmedCount() + " 条待审内容", out));
                        return okResult(callId, "novel_story_bible_confirm_items", out);
                    }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_confirm_items", err.getMessage())));
        }

        List<String> refs = stringListArg(args, "itemRefs");
        if (refs.isEmpty()) {
            return Mono.just(errResult(callId, "novel_story_bible_confirm_items", "请提供 itemRefs 或 confirmAllItemType"));
        }
        List<Mono<StoryBibleDtos.BatchItemRequest>> lookups = new ArrayList<>();
        for (String ref : refs) {
            String itemId = ctx.refMap().get(ref);
            if (!StringUtils.hasText(itemId)) {
                return Mono.just(errResult(callId, "novel_story_bible_confirm_items", "未找到条目序号：" + ref));
            }
            lookups.add(storyBibleService.getItem(new StoryBibleDtos.GetItemRequest(ctx.projectId(), itemId))
                    .map(d -> new StoryBibleDtos.BatchItemRequest(d.item().id(), d.item().revision())));
        }
        return reactor.core.publisher.Flux.mergeSequential(lookups).collectList()
                .flatMap(batch -> storyBibleService.confirmItems(
                        new StoryBibleDtos.BatchConfirmRequest(ctx.projectId(), batch)))
                .map(res -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("storyBibleChanged", true);
                    out.put("confirmedCount", res.confirmedCount());
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                            ctx.sessionId(), callId, true, "已批量确认 " + res.confirmedCount() + " 条知识库内容", out));
                    return okResult(callId, "novel_story_bible_confirm_items", out);
                }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_confirm_items", err.getMessage())));
    }

    private Mono<ToolResultBlock> rejectStoryBibleItem(String callId, ToolSession ctx, Map<String, Object> args) {
        String itemRef = str(args.get("itemRef"));
        String itemId = ctx.refMap().get(itemRef);
        if (!StringUtils.hasText(itemId)) {
            return Mono.just(errResult(callId, "novel_story_bible_reject_item", "未找到条目序号：" + itemRef));
        }
        return storyBibleService.getItem(new StoryBibleDtos.GetItemRequest(ctx.projectId(), itemId))
                .flatMap(detail -> storyBibleService.rejectItem(
                        new StoryBibleDtos.ItemRequest(ctx.projectId(), detail.item().id(), detail.item().revision())))
                .map(rejected -> {
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("ok", true);
                    out.put("storyBibleChanged", true);
                    out.put("itemRef", itemRef);
                    out.put("name", rejected.item().name());
                    out.put("status", rejected.item().status());
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                            ctx.sessionId(), callId, true, "已驳回条目「" + rejected.item().name() + "」", out));
                    return okResult(callId, "novel_story_bible_reject_item", out);
                }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_reject_item", err.getMessage())));
    }

    private Mono<ToolResultBlock> startStoryBibleAnalysis(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_story_bible_start_analysis", "当前未选择文本模型"));
        }
        List<String> sectionRefs = stringListArg(args, "sectionRefs");
        return resolveSectionIds(ctx.projectId(), sectionRefs).flatMap(sectionIds -> storyBibleService
                .quoteAnalysis(new StoryBibleDtos.QuoteRequest(ctx.projectId(), ctx.textModel(), sectionIds))
                .flatMap(quote -> storyBibleService.startAnalysis(new StoryBibleDtos.StartRequest(
                                ctx.projectId(), ctx.textModel(), sectionIds, UUID.randomUUID().toString(),
                                quote.credits(), quote.sourceRevision(), quote.pricingRevision()))
                        .map(job -> {
                            Map<String, Object> out = new LinkedHashMap<>(summarizeStoryBibleJob(job));
                            out.put("ok", true);
                            out.put("storyBibleChanged", true);
                            out.put("estimatedBatches", quote.estimatedBatches());
                            out.put("billingRate", formatBillingRate(quote.billingConfiguration()));
                            eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                    ctx.sessionId(), callId, true, "已提交世界知识库后台分析任务", out));
                            return okResult(callId, "novel_story_bible_start_analysis", out);
                        }))).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_start_analysis", err.getMessage())));
    }

    private Mono<ToolResultBlock> controlStoryBibleAnalysis(String callId, ToolSession ctx, Map<String, Object> args) {
        String action = str(args.get("action"));
        if (!"retry".equals(action) && !"cancel".equals(action)) {
            return Mono.just(errResult(callId, "novel_story_bible_control_analysis", "action 必须为 retry 或 cancel"));
        }
        return storyBibleService.getAnalysisStatus(new StoryBibleDtos.JobRequest(ctx.projectId(), null))
                .switchIfEmpty(Mono.error(new IllegalStateException("当前项目尚无知识库分析任务")))
                .flatMap(job -> {
                    StoryBibleDtos.JobRequest req = new StoryBibleDtos.JobRequest(ctx.projectId(), job.jobId());
                    return "retry".equals(action)
                            ? storyBibleService.retryAnalysis(req)
                            : storyBibleService.cancelAnalysis(req);
                })
                .map(job -> {
                    Map<String, Object> out = new LinkedHashMap<>(summarizeStoryBibleJob(job));
                    out.put("ok", true);
                    out.put("storyBibleChanged", true);
                    String label = "retry".equals(action) ? "已续跑知识库分析任务" : "已取消知识库分析任务";
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(ctx.sessionId(), callId, true, label, out));
                    return okResult(callId, "novel_story_bible_control_analysis", out);
                }).onErrorResume(err -> Mono.just(errResult(callId, "novel_story_bible_control_analysis", err.getMessage())));
    }

    // ===== 3. 小说拆解 / 全书改编与逐集正文批量工具 =====

    private void registerAdaptationTools(Toolkit toolkit, ToolSession ctx) {
        toolkit.registerAgentTool(agentTool("novel_adaptation_get_status",
                "读取全书拆解当前阶段、进度、AI全书策略（主线/结局/Story Arcs与建议集数）、已确认核心事实数及逐集正文任务状态。",
                schema(Map.of(), List.of()), (callId, args) -> getAdaptationStatus(callId, ctx)));

        Map<String, Object> wbQuoteParams = schema(Map.of(
                "format", prop("string", "格式：comicDrama / liveActionShort / animation / advertisement / musicVideo / storyShort，默认沿用项目"),
                "episodeDurationSeconds", Map.of("type", "integer", "description", "单集目标时长（秒，30~600），默认 180"),
                "pacing", prop("string", "节奏：slow / balanced / fast，默认 balanced"),
                "adaptationLevel", prop("string", "改编尺度：faithful / balanced / bold，默认 balanced")), List.of());
        toolkit.registerAgentTool(agentTool("novel_adaptation_quote_whole_book",
                "免费获取全书拆解任务报价（素材归纳与策略阶段预计调用次数与费率）。",
                wbQuoteParams, (callId, args) -> quoteWholeBook(callId, ctx, args)));

        toolkit.registerAgentTool(agentTool("novel_adaptation_start_whole_book",
                "提交后台全书拆解任务（素材归纳+全书策略阶段）并立即返回任务状态。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                wbQuoteParams, (callId, args) -> startWholeBook(callId, ctx, args)));

        Map<String, Object> advanceParams = schema(Map.of(
                "episodeCount", Map.of("type", "integer", "description", "用户最终拍板确认的目标分集总数（必须大于等于故事阶段数）")),
                List.of("episodeCount"));
        toolkit.registerAgentTool(agentTool("novel_adaptation_advance_episode_count",
                "在全书策略停点上确认并锁定最终分集总数，推进后台统一规划生成。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                advanceParams, (callId, args) -> advanceEpisodeCount(callId, ctx, args)));

        toolkit.registerAgentTool(agentTool("novel_adaptation_confirm_planning",
                "应用待审全书统一规划，写入正式剧本（自动保留旧版本快照）。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                schema(Map.of(), List.of()), (callId, args) -> confirmPlanning(callId, ctx)));

        Map<String, Object> controlWbParams = schema(Map.of(
                "action", prop("string", "控制动作：retry（从失败单元续跑）或 cancel（取消进行中任务）")), List.of("action"));
        toolkit.registerAgentTool(agentTool("novel_adaptation_control_job",
                "续跑或取消全书拆解后台任务。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                controlWbParams, (callId, args) -> controlWholeBook(callId, ctx, args)));

        Map<String, Object> bodiesParams = schema(Map.of(
                "mode", prop("string", "生成模式：apply（直接写入正式剧本）或 draft（生成审核草稿），默认 apply"),
                "episodeRefs", arrayProp("可选，要生成的分集短序号列表（如 [\"ep1\",\"ep2\"]），留空生成全部分集",
                        prop("string", "分集短序号"))), List.of());
        toolkit.registerAgentTool(agentTool("novel_episode_bodies_quote",
                "免费获取逐集正文批量生成报价（分集数、调用次数及费率）。",
                bodiesParams, (callId, args) -> quoteEpisodeBodies(callId, ctx, args)));

        toolkit.registerAgentTool(agentTool("novel_episode_bodies_start",
                "提交后台逐集正文批量生成任务并立即返回任务状态。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                bodiesParams, (callId, args) -> startEpisodeBodies(callId, ctx, args)));

        Map<String, Object> controlBodiesParams = schema(Map.of(
                "action", prop("string", "控制动作：retry（续跑缺失分集）或 cancel（取消进行中任务）")), List.of("action"));
        toolkit.registerAgentTool(agentTool("novel_episode_bodies_control_job",
                "续跑或取消逐集正文批量生成任务。【写操作/任务触发：调用前必须先经 ask_user_questions 获得用户确认】",
                controlBodiesParams, (callId, args) -> controlEpisodeBodies(callId, ctx, args)));
    }

    private Mono<ToolResultBlock> getAdaptationStatus(String callId, ToolSession ctx) {
        Mono<List<WholeBookAdaptationDtos.View>> wbMono = wholeBookAdaptationService.active(ctx.projectId())
                .onErrorReturn(List.of()).defaultIfEmpty(List.of());
        Mono<Optional<EpisodeBodiesDtos.Job>> bodiesMono = episodeBodiesService.latest(ctx.projectId())
                .map(Optional::of).onErrorReturn(Optional.empty()).defaultIfEmpty(Optional.empty());
        Mono<Long> eventsCountMono = storyBibleService.listItems(
                        new StoryBibleDtos.ListItemsRequest(ctx.projectId(), "event", "confirmed", null, 1, 1))
                .map(StoryBibleDtos.ItemPage::total).onErrorReturn(0L);
        Mono<Long> storylinesCountMono = storyBibleService.listItems(
                        new StoryBibleDtos.ListItemsRequest(ctx.projectId(), "storyline", "confirmed", null, 1, 1))
                .map(StoryBibleDtos.ItemPage::total).onErrorReturn(0L);

        return Mono.zip(wbMono, bodiesMono, eventsCountMono, storylinesCountMono).map(tuple -> {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("confirmedCoreFacts", tuple.getT3() + tuple.getT4());
            out.put("confirmedEvents", tuple.getT3());
            out.put("confirmedStorylines", tuple.getT4());
            List<WholeBookAdaptationDtos.View> wbList = tuple.getT1();
            if (!wbList.isEmpty()) {
                out.put("wholeBookJob", summarizeWholeBookView(wbList.getFirst(), true));
            }
            tuple.getT2().ifPresent(bodies -> out.put("episodeBodiesJob", summarizeBodiesJob(bodies)));
            return okResult(callId, "novel_adaptation_get_status", out);
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_get_status", err.getMessage())));
    }

    private Mono<ToolResultBlock> quoteWholeBook(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_adaptation_quote_whole_book", "当前未选择文本模型"));
        }
        return scriptService.getProject(ctx.projectId()).flatMap(project -> {
            WholeBookAdaptationDtos.Options options = resolveAdaptationOptions(project, args);
            return wholeBookAdaptationService.quote(new WholeBookAdaptationDtos.QuoteRequest(
                            ctx.projectId(), project.revision(), ctx.textModel(), options))
                    .map(q -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("revision", q.revision());
                        out.put("phase", q.phase());
                        out.put("estimatedCalls", q.calls());
                        out.put("billingRate", formatBillingRate(q.billingConfiguration()));
                        out.put("options", options);
                        appendCostEstimate(out, q.costEstimate());
                        return okResult(callId, "novel_adaptation_quote_whole_book", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_quote_whole_book", err.getMessage())));
    }

    private Mono<ToolResultBlock> startWholeBook(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_adaptation_start_whole_book", "当前未选择文本模型"));
        }
        return scriptService.getProject(ctx.projectId()).flatMap(project -> {
            WholeBookAdaptationDtos.Options options = resolveAdaptationOptions(project, args);
            return wholeBookAdaptationService.quote(new WholeBookAdaptationDtos.QuoteRequest(
                            ctx.projectId(), project.revision(), ctx.textModel(), options))
                    .flatMap(q -> wholeBookAdaptationService.start(new WholeBookAdaptationDtos.StartRequest(
                                    ctx.projectId(), project.revision(), UUID.randomUUID().toString(),
                                    ctx.textModel(), options, q.credits(), q.fingerprint()))
                            .map(view -> {
                                Map<String, Object> out = new LinkedHashMap<>(summarizeWholeBookView(view, false));
                                out.put("ok", true);
                                out.put("adaptationChanged", true);
                                out.put("estimatedCalls", q.calls());
                                out.put("billingRate", formatBillingRate(q.billingConfiguration()));
                                eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                        ctx.sessionId(), callId, true, "已提交全书拆解后台任务", out));
                                return okResult(callId, "novel_adaptation_start_whole_book", out);
                            }));
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_start_whole_book", err.getMessage())));
    }

    private Mono<ToolResultBlock> advanceEpisodeCount(String callId, ToolSession ctx, Map<String, Object> args) {
        int episodeCount = intArg(args, "episodeCount", 0, 1, 1000);
        if (episodeCount < 1) {
            return Mono.just(errResult(callId, "novel_adaptation_advance_episode_count", "请提供有效的目标分集数 episodeCount"));
        }
        return wholeBookAdaptationService.active(ctx.projectId()).flatMap(list -> {
            if (list.isEmpty()) {
                return Mono.just(errResult(callId, "novel_adaptation_advance_episode_count", "当前项目没有活跃的全书拆解任务"));
            }
            WholeBookAdaptationDtos.View current = list.getFirst();
            return wholeBookAdaptationService.advance(new WholeBookAdaptationDtos.AdvanceRequest(
                            ctx.projectId(), current.jobId(), current.revision(), current.retryCount(), episodeCount))
                    .map(view -> {
                        Map<String, Object> out = new LinkedHashMap<>(summarizeWholeBookView(view, false));
                        out.put("ok", true);
                        out.put("adaptationChanged", true);
                        eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                ctx.sessionId(), callId, true,
                                "已锁定 " + episodeCount + " 集并提交统一规划生成", out));
                        return okResult(callId, "novel_adaptation_advance_episode_count", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_advance_episode_count", err.getMessage())));
    }

    private Mono<ToolResultBlock> confirmPlanning(String callId, ToolSession ctx) {
        return wholeBookAdaptationService.active(ctx.projectId()).flatMap(list -> {
            if (list.isEmpty()) {
                return Mono.just(errResult(callId, "novel_adaptation_confirm_planning", "当前项目没有活跃的全书拆解任务"));
            }
            WholeBookAdaptationDtos.View current = list.getFirst();
            return wholeBookAdaptationService.confirm(new WholeBookAdaptationDtos.JobRequest(ctx.projectId(), current.jobId()))
                    .map(view -> {
                        Map<String, Object> out = new LinkedHashMap<>(summarizeWholeBookView(view, false));
                        out.put("ok", true);
                        out.put("adaptationChanged", true);
                        out.put("workspaceChanged", true);
                        eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                ctx.sessionId(), callId, true, "已将统一规划应用到正式剧本", out));
                        return okResult(callId, "novel_adaptation_confirm_planning", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_confirm_planning", err.getMessage())));
    }

    private Mono<ToolResultBlock> controlWholeBook(String callId, ToolSession ctx, Map<String, Object> args) {
        String action = str(args.get("action"));
        if (!"retry".equals(action) && !"cancel".equals(action)) {
            return Mono.just(errResult(callId, "novel_adaptation_control_job", "action 必须为 retry 或 cancel"));
        }
        return wholeBookAdaptationService.active(ctx.projectId()).flatMap(list -> {
            if (list.isEmpty()) {
                return Mono.just(errResult(callId, "novel_adaptation_control_job", "当前项目没有全书拆解任务"));
            }
            WholeBookAdaptationDtos.JobRequest req = new WholeBookAdaptationDtos.JobRequest(
                    ctx.projectId(), list.getFirst().jobId());
            Mono<WholeBookAdaptationDtos.View> op = "retry".equals(action)
                    ? wholeBookAdaptationService.retry(req)
                    : wholeBookAdaptationService.cancel(req);
            return op.map(view -> {
                Map<String, Object> out = new LinkedHashMap<>(summarizeWholeBookView(view, false));
                out.put("ok", true);
                out.put("adaptationChanged", true);
                String label = "retry".equals(action) ? "已续跑全书拆解任务" : "已取消全书拆解任务";
                eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(ctx.sessionId(), callId, true, label, out));
                return okResult(callId, "novel_adaptation_control_job", out);
            });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_adaptation_control_job", err.getMessage())));
    }

    private Mono<ToolResultBlock> quoteEpisodeBodies(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_episode_bodies_quote", "当前未选择文本模型"));
        }
        String mode = "draft".equals(str(args.get("mode"))) ? "draft" : "apply";
        List<String> episodeRefs = stringListArg(args, "episodeRefs");
        return scriptService.getProject(ctx.projectId()).flatMap(project -> {
            List<String> episodeIds = resolveEpisodeIds(project, episodeRefs);
            if (episodeIds.isEmpty()) {
                return Mono.just(errResult(callId, "novel_episode_bodies_quote", "当前项目暂无分集规划"));
            }
            return episodeBodiesService.quote(new EpisodeBodiesDtos.QuoteRequest(
                            ctx.projectId(), project.revision(), ctx.textModel(), mode, episodeIds))
                    .map(q -> {
                        Map<String, Object> out = new LinkedHashMap<>();
                        out.put("mode", mode);
                        out.put("episodes", q.episodes());
                        out.put("estimatedCalls", q.calls());
                        out.put("billingRate", formatBillingRate(q.billingConfiguration()));
                        appendCostEstimate(out, q.costEstimate());
                        return okResult(callId, "novel_episode_bodies_quote", out);
                    });
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_episode_bodies_quote", err.getMessage())));
    }

    private Mono<ToolResultBlock> startEpisodeBodies(String callId, ToolSession ctx, Map<String, Object> args) {
        if (!StringUtils.hasText(ctx.textModel())) {
            return Mono.just(errResult(callId, "novel_episode_bodies_start", "当前未选择文本模型"));
        }
        String mode = "draft".equals(str(args.get("mode"))) ? "draft" : "apply";
        List<String> episodeRefs = stringListArg(args, "episodeRefs");
        return scriptService.getProject(ctx.projectId()).flatMap(project -> {
            List<String> episodeIds = resolveEpisodeIds(project, episodeRefs);
            if (episodeIds.isEmpty()) {
                return Mono.just(errResult(callId, "novel_episode_bodies_start", "当前项目暂无分集规划"));
            }
            return episodeBodiesService.quote(new EpisodeBodiesDtos.QuoteRequest(
                            ctx.projectId(), project.revision(), ctx.textModel(), mode, episodeIds))
                    .flatMap(q -> episodeBodiesService.start(new EpisodeBodiesDtos.StartRequest(
                                    ctx.projectId(), project.revision(), UUID.randomUUID().toString(),
                                    ctx.textModel(), mode, episodeIds, q.credits(), q.fingerprint()))
                            .map(job -> {
                                Map<String, Object> out = new LinkedHashMap<>(summarizeBodiesJob(job));
                                out.put("ok", true);
                                out.put("adaptationChanged", true);
                                out.put("estimatedCalls", q.calls());
                                out.put("billingRate", formatBillingRate(q.billingConfiguration()));
                                eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(
                                        ctx.sessionId(), callId, true,
                                        "已提交逐集正文批量生成任务（共 " + q.episodes() + " 集）", out));
                                return okResult(callId, "novel_episode_bodies_start", out);
                            }));
        }).onErrorResume(err -> Mono.just(errResult(callId, "novel_episode_bodies_start", err.getMessage())));
    }

    private Mono<ToolResultBlock> controlEpisodeBodies(String callId, ToolSession ctx, Map<String, Object> args) {
        String action = str(args.get("action"));
        if (!"retry".equals(action) && !"cancel".equals(action)) {
            return Mono.just(errResult(callId, "novel_episode_bodies_control_job", "action 必须为 retry 或 cancel"));
        }
        return episodeBodiesService.latest(ctx.projectId())
                .switchIfEmpty(Mono.error(new IllegalStateException("当前项目尚无逐集正文生成任务")))
                .flatMap(job -> {
                    EpisodeBodiesDtos.JobRequest req = new EpisodeBodiesDtos.JobRequest(ctx.projectId(), job.jobId());
                    return "retry".equals(action)
                            ? episodeBodiesService.retry(req)
                            : episodeBodiesService.cancel(req);
                })
                .map(job -> {
                    Map<String, Object> out = new LinkedHashMap<>(summarizeBodiesJob(job));
                    out.put("ok", true);
                    out.put("adaptationChanged", true);
                    String label = "retry".equals(action) ? "已续跑逐集正文生成任务" : "已取消逐集正文生成任务";
                    eventEmitter.emit(ctx.userId(), AgentEvent.toolResult(ctx.sessionId(), callId, true, label, out));
                    return okResult(callId, "novel_episode_bodies_control_job", out);
                }).onErrorResume(err -> Mono.just(errResult(callId, "novel_episode_bodies_control_job", err.getMessage())));
    }

    // ===== 映射、摘要与格式辅助 =====

    private ResolvedSection resolveSection(List<ScriptSourceDtos.Section> sections, String sectionRef, ToolSession ctx) {
        if (sections == null || sections.isEmpty()) return null;
        if (StringUtils.hasText(sectionRef)) {
            for (int i = 0; i < sections.size(); i++) {
                String ref = "ch" + (i + 1);
                if (ref.equalsIgnoreCase(sectionRef)) {
                    return new ResolvedSection(ref, sections.get(i));
                }
            }
            return null;
        }
        if ("sourceSection".equals(ctx.defaultTargetType()) && StringUtils.hasText(ctx.defaultTargetId())) {
            for (int i = 0; i < sections.size(); i++) {
                if (sections.get(i).id().equals(ctx.defaultTargetId())) {
                    return new ResolvedSection("ch" + (i + 1), sections.get(i));
                }
            }
        }
        return new ResolvedSection("ch1", sections.getFirst());
    }

    private Mono<List<String>> resolveSectionIds(String projectId, List<String> sectionRefs) {
        if (sectionRefs.isEmpty()) return Mono.just(List.of());
        return scriptSourceService.tree(projectId).map(tree -> {
            List<ScriptSourceDtos.Section> sections = tree.sections() == null ? List.of() : tree.sections();
            List<String> ids = new ArrayList<>();
            for (String ref : sectionRefs) {
                for (int i = 0; i < sections.size(); i++) {
                    if (("ch" + (i + 1)).equalsIgnoreCase(ref)) {
                        ids.add(sections.get(i).id());
                        break;
                    }
                }
            }
            return ids;
        });
    }

    private List<String> resolveEpisodeIds(ScriptDtos.ProjectDetail project, List<String> episodeRefs) {
        if (project.episodes() == null || project.episodes().isEmpty()) return List.of();
        if (episodeRefs.isEmpty()) {
            return project.episodes().stream().map(ScriptDtos.EpisodeSummary::id).toList();
        }
        List<String> ids = new ArrayList<>();
        for (String ref : episodeRefs) {
            for (int i = 0; i < project.episodes().size(); i++) {
                if (("ep" + (i + 1)).equalsIgnoreCase(ref)) {
                    ids.add(project.episodes().get(i).id());
                    break;
                }
            }
        }
        return ids;
    }

    private WholeBookAdaptationDtos.Options resolveAdaptationOptions(
            ScriptDtos.ProjectDetail project, Map<String, Object> args) {
        ScriptDtos.ProjectOverview ov = project.overview();
        String rawFormat = str(args.get("format"));
        String format = ADAPTATION_FORMATS.contains(rawFormat) ? rawFormat
                : (ADAPTATION_FORMATS.contains(ov.contentType()) ? ov.contentType() : "comicDrama");
        int count = Math.max(1, ov.targetEpisodeCount());
        int derivedDur = ov.targetDurationSeconds() > 0
                ? (count > 1 && ov.targetDurationSeconds() >= count * 30
                        ? Math.round((float) ov.targetDurationSeconds() / count) : ov.targetDurationSeconds())
                : 180;
        int fallbackDur = Math.min(600, Math.max(30, derivedDur));
        int dur = intArg(args, "episodeDurationSeconds", fallbackDur, 30, 600);
        String rawPacing = str(args.get("pacing"));
        String pacing = PACING_SET.contains(rawPacing) ? rawPacing : "balanced";
        String rawLevel = str(args.get("adaptationLevel"));
        String level = ADAPTATION_LEVELS.contains(rawLevel) ? rawLevel : "balanced";
        return new WholeBookAdaptationDtos.Options(format, dur, pacing, level);
    }

    private String resolveStoryBibleItemId(ToolSession ctx, String itemRef) {
        if (StringUtils.hasText(itemRef)) {
            return ctx.refMap().get(itemRef);
        }
        if ("storyBibleItem".equals(ctx.defaultTargetType()) && StringUtils.hasText(ctx.defaultTargetId())) {
            return ctx.defaultTargetId();
        }
        return null;
    }

    private String assignStoryBibleRef(Map<String, String> refMap, String itemId) {
        for (Map.Entry<String, String> entry : refMap.entrySet()) {
            if (entry.getKey().startsWith("sb") && itemId.equals(entry.getValue())) {
                return entry.getKey();
            }
        }
        int next = 1;
        while (refMap.containsKey("sb" + next)) {
            next++;
        }
        String ref = "sb" + next;
        refMap.put(ref, itemId);
        return ref;
    }

    private List<Map<String, Object>> summarizeLinks(List<StoryBibleDtos.Link> links) {
        if (links == null || links.isEmpty()) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (StoryBibleDtos.Link link : links) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("relatedName", link.relatedName());
            m.put("relatedType", link.relatedType());
            m.put("role", link.role());
            out.add(m);
        }
        return out;
    }

    private Map<String, Object> summarizeStoryBibleJob(StoryBibleDtos.JobStatus job) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("status", safe(job.status()));
        m.put("stage", safe(job.stage()));
        m.put("processedUnits", job.processedUnits());
        m.put("totalUnits", job.totalUnits());
        m.put("model", safe(job.model()));
        m.put("billableChars", job.billableChars());
        if (job.credits() != null) m.put("credits", CreditAmounts.text(job.credits()));
        if (StringUtils.hasText(job.errorMessage())) m.put("errorMessage", clip(job.errorMessage(), 240));
        return m;
    }

    private Map<String, Object> summarizeWholeBookView(WholeBookAdaptationDtos.View view, boolean includeStrategy) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("phase", safe(view.phase()));
        m.put("stage", safe(view.stage()));
        m.put("status", safe(view.status()));
        m.put("processedUnits", view.processedUnits());
        m.put("totalUnits", view.totalUnits());
        m.put("lockedEpisodeCount", view.lockedEpisodeCount());
        if (view.credits() != null) m.put("credits", CreditAmounts.text(view.credits()));
        if (view.options() != null) m.put("options", view.options());
        if (StringUtils.hasText(view.errorMessage())) m.put("errorMessage", clip(view.errorMessage(), 240));
        if (includeStrategy && view.strategy() != null) {
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("mainPlot", clip(view.strategy().mainPlot(), 800));
            s.put("ending", clip(view.strategy().ending(), 500));
            s.put("reasoning", clip(view.strategy().reasoning(), 500));
            s.put("compression", clip(view.strategy().compression(), 400));
            List<Map<String, Object>> arcs = new ArrayList<>();
            if (view.strategy().arcs() != null) {
                for (int i = 0; i < view.strategy().arcs().size(); i++) {
                    WholeBookAdaptationDtos.Arc arc = view.strategy().arcs().get(i);
                    Map<String, Object> a = new LinkedHashMap<>();
                    a.put("arcIndex", i + 1);
                    a.put("title", arc.title());
                    a.put("summary", clip(arc.summary(), 240));
                    a.put("recommendedEpisodes", arc.recommendedEpisodes());
                    arcs.add(a);
                }
            }
            s.put("arcs", arcs);
            m.put("strategy", s);
        }
        return m;
    }

    private Map<String, Object> summarizeBodiesJob(EpisodeBodiesDtos.Job job) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("status", safe(job.status()));
        m.put("mode", safe(job.mode()));
        m.put("totalEpisodes", job.totalEpisodes());
        m.put("processedEpisodes", job.processedEpisodes());
        if (job.credits() != null) m.put("credits", CreditAmounts.text(job.credits()));
        if (StringUtils.hasText(job.errorMessage())) m.put("errorMessage", clip(job.errorMessage(), 240));
        return m;
    }

    private void appendCostEstimate(Map<String, Object> out, TokenCostEstimate estimate) {
        if (estimate == null) return;
        out.put("estimatedInputTokensMin", estimate.estimatedInputTokensMin());
        out.put("estimatedInputTokensMax", estimate.estimatedInputTokensMax());
        out.put("estimatedOutputTokensMin", estimate.estimatedOutputTokensMin());
        out.put("estimatedOutputTokensMax", estimate.estimatedOutputTokensMax());
        out.put("estimatedMinCredits", CreditAmounts.text(estimate.estimatedMinCredits()));
        out.put("estimatedMaxCredits", CreditAmounts.text(estimate.estimatedMaxCredits()));
        out.put("estimatedCreditsRange", formatEstimatedCreditsRange(estimate));
    }

    private String formatEstimatedCreditsRange(TokenCostEstimate estimate) {
        if (estimate == null || estimate.estimatedMaxCredits() == null
                || estimate.estimatedMaxCredits().compareTo(BigDecimal.ZERO) <= 0) {
            return "免费（0 积分）";
        }
        String minText = CreditAmounts.text(estimate.estimatedMinCredits());
        String maxText = CreditAmounts.text(estimate.estimatedMaxCredits());
        return minText.equals(maxText) ? ("预计约 " + minText + " 积分") : ("预计约 " + minText + " ~ " + maxText + " 积分");
    }

    private String formatBillingRate(TextBillingConfiguration cfg) {
        if (cfg == null) {
            return "免费（0 积分）";
        }
        TextBillingConfiguration.ResolvedRates rates = cfg.resolveRatesAt(Instant.now());
        String periodPrefix = switch (rates.period()) {
            case PEAK -> "高峰时段：";
            case OFF_PEAK -> "空闲时段：";
            case STANDARD -> "";
        };
        if (!rates.hasPositiveRate()) {
            return periodPrefix + "免费（0 积分）";
        }
        StringBuilder sb = new StringBuilder(periodPrefix);
        boolean hasSegment = false;
        if (rates.inputRate().compareTo(BigDecimal.ZERO) > 0) {
            sb.append("输入 ").append(CreditAmounts.text(rates.inputRate())).append(" 积分/1M tokens");
            hasSegment = true;
        }
        if (rates.outputRate().compareTo(BigDecimal.ZERO) > 0) {
            if (hasSegment) sb.append("，");
            sb.append("输出 ").append(CreditAmounts.text(rates.outputRate())).append(" 积分/1M tokens");
        }
        return sb.toString();
    }

    private AgentTool agentTool(
            String name,
            String description,
            Map<String, Object> parameters,
            BiFunction<String, Map<String, Object>, Mono<ToolResultBlock>> handler) {
        return new AgentTool() {
            @Override public String getName() { return name; }
            @Override public String getDescription() { return description; }
            @Override public Map<String, Object> getParameters() { return parameters; }
            @Override
            public Mono<ToolResultBlock> callAsync(ToolCallParam param) {
                String callId = param.getToolUseBlock() != null && StringUtils.hasText(param.getToolUseBlock().getId())
                        ? param.getToolUseBlock().getId() : UUID.randomUUID().toString();
                Map<String, Object> input = param.getInput() == null ? Map.of() : param.getInput();
                return handler.apply(callId, input);
            }
        };
    }

    private ToolResultBlock okResult(String callId, String name, Map<String, Object> data) {
        return ToolResultBlock.of(callId, name, TextBlock.builder().text(JSON.toJSONString(data)).build());
    }

    private ToolResultBlock errResult(String callId, String name, String message) {
        return ToolResultBlock.of(callId, name,
                TextBlock.builder().text(JSON.toJSONString(Map.of(
                        "ok", false,
                        "error", message == null ? "执行失败" : message))).build(),
                Map.of()).withState(ToolResultState.ERROR);
    }

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    private static Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    private static Map<String, Object> arrayProp(String description, Map<String, Object> itemsSchema) {
        return Map.of("type", "array", "description", description, "items", itemsSchema);
    }

    private static int intArg(Map<String, Object> args, String key, int def, int min, int max) {
        if (args == null) return def;
        Object raw = args.get(key);
        if (raw instanceof Number n) {
            return Math.min(max, Math.max(min, n.intValue()));
        }
        return def;
    }

    private static List<String> stringListArg(Map<String, Object> args, String key) {
        if (args == null) return List.of();
        Object raw = args.get(key);
        if (!(raw instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            String text = str(item);
            if (StringUtils.hasText(text)) out.add(text);
        }
        return out;
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }

    private static String clip(String value, int maxLen) {
        String text = safe(value);
        return text.length() <= maxLen ? text : text.substring(0, maxLen);
    }

    private static String str(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    private static String emptyToNull(String value) {
        return StringUtils.hasText(value) ? value : null;
    }

    private record ResolvedSection(String ref, ScriptSourceDtos.Section section) {}
}
