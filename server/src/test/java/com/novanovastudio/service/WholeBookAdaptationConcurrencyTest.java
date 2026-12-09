package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.TeamTestSupport;
import com.novanovastudio.dto.NovelAdaptationDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.WholeBookAdaptationDtos;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Arc;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Assignment;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Disposition;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Material;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Slot;
import com.novanovastudio.dto.WholeBookAdaptationDtos.Strategy;
import com.novanovastudio.repository.NovelAdaptationJobRepository;
import com.novanovastudio.repository.NovelAdaptationRepository;
import com.novanovastudio.repository.StoryBibleRepository;
import com.novanovastudio.repository.WholeBookAdaptationRepository;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 全书改编按依赖分层并发执行的单元测试。
 */
@ExtendWith(MockitoExtension.class)
class WholeBookAdaptationConcurrencyTest {

    @Mock private NovelAdaptationJobRepository jobRepository;
    @Mock private WholeBookAdaptationRepository repository;
    @Mock private ScriptAgentService scriptAgentService;
    @Mock private ScriptService scriptService;
    @Mock private NovelAdaptationRepository novelAdaptationRepository;
    @Mock private CreditService creditService;
    @Mock private TransactionalOperator transactionalOperator;

    private final TeamTaskScopeService teamTaskScopeService = TeamTestSupport.taskScope();
    private WholeBookAdaptationRunner runner;

    @BeforeEach
    void setUp() {
        runner = new WholeBookAdaptationRunner(
                teamTaskScopeService, jobRepository, repository, scriptAgentService,
                scriptService, novelAdaptationRepository, creditService, transactionalOperator);
        lenient().when(jobRepository.claim("job-wb", WholeBookAdaptationRunner.LEASE_SECONDS))
                .thenReturn(Mono.just(true));
        lenient().when(jobRepository.renewLease(eq("job-wb"), anyInt())).thenReturn(Mono.empty());
        lenient().when(jobRepository.status("job-wb")).thenReturn(Mono.just("running"));
        lenient().when(jobRepository.addCredits(eq("job-wb"), any())).thenReturn(Mono.empty());
        lenient().when(jobRepository.updateProgress(eq("job-wb"), anyString(), anyString(), anyInt(), anyInt()))
                .thenReturn(Mono.empty());
        lenient().when(jobRepository.await(eq("job-wb"), anyString(), anyString(), anyInt()))
                .thenReturn(Mono.just(true));
    }

    @Test
    void shouldPartitionMaterialLayersByStageAndSummaryLevel() {
        List<WholeBookAdaptationRepository.Unit> pending = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            pending.add(unit("material:" + i, "materials", "material", i, JSONObject.of("factIds", List.of("f-" + i))));
        }
        pending.add(unit("summary:0:0", "materials", "summary", 8, JSONObject.of("sourceKeys", List.of("material:0"))));
        pending.add(unit("summary:0:1", "materials", "summary", 9, JSONObject.of("sourceKeys", List.of("material:4"))));
        pending.add(unit("summary:1:0", "materials", "summary", 10, JSONObject.of("sourceKeys", List.of("summary:0:0"))));
        pending.add(unit("strategy", "materials", "strategy", 11, JSONObject.of("sourceKeys", List.of("summary:1:0"))));

        List<List<WholeBookAdaptationRepository.Unit>> layers = WholeBookAdaptationRunner.materialLayers(pending);
        assertEquals(4, layers.size());
        assertEquals(8, layers.get(0).size());
        assertEquals(List.of("summary:0:0", "summary:0:1"),
                layers.get(1).stream().map(WholeBookAdaptationRepository.Unit::key).toList());
        assertEquals(List.of("summary:1:0"),
                layers.get(2).stream().map(WholeBookAdaptationRepository.Unit::key).toList());
        assertEquals(List.of("strategy"),
                layers.get(3).stream().map(WholeBookAdaptationRepository.Unit::key).toList());
    }

    @Test
    void shouldPartitionPlanningLayersIntoWave1AndEpisodePlans() {
        List<WholeBookAdaptationRepository.Unit> pending = List.of(
                unit("overview", "planning", "overview", 0, new JSONObject()),
                unit("outline", "planning", "outline", 1, new JSONObject()),
                unit("characters:2", "planning", "characters", 2, new JSONObject()),
                unit("locations:3", "planning", "locations", 3, new JSONObject()),
                unit("assignment:0:0", "planning", "assignment", 4, JSONObject.of("arcIndex", 0)),
                unit("assignment:1:0", "planning", "assignment", 5, JSONObject.of("arcIndex", 1)),
                unit("episodePlan:0", "planning", "episodePlan", 6, JSONObject.of("arcIndex", 0)),
                unit("episodePlan:1", "planning", "episodePlan", 7, JSONObject.of("arcIndex", 1)));

        List<List<WholeBookAdaptationRepository.Unit>> layers = WholeBookAdaptationRunner.planningLayers(pending);
        assertEquals(2, layers.size());
        assertEquals(6, layers.get(0).size());
        assertEquals(List.of("episodePlan:0", "episodePlan:1"),
                layers.get(1).stream().map(WholeBookAdaptationRepository.Unit::key).toList());
    }

    @Test
    void shouldRunMaterialsConcurrentlyWithMax3AndBarrierBeforeStrategy() {
        List<StoryBibleRepository.Item> facts = new ArrayList<>();
        List<WholeBookAdaptationRepository.Unit> units = new ArrayList<>();
        List<String> keys = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            String factId = "fact-" + i;
            facts.add(fact(factId, "事件" + i, i));
            String key = "material:" + i;
            keys.add(key);
            units.add(unit(key, "materials", "material", i, JSONObject.of("factIds", List.of(factId))));
        }
        units.add(unit("strategy", "materials", "strategy", 5, JSONObject.of("sourceKeys", keys)));

        NovelAdaptationJobRepository.Job job = job("materials", "material");
        WholeBookAdaptationRepository.Workflow workflow = new WholeBookAdaptationRepository.Workflow(
                "job-wb", 1L, facts, List.of(), new JSONObject(), null, List.of(), List.of(), BigDecimal.ZERO);

        when(jobRepository.find("job-wb")).thenReturn(Mono.just(job));
        when(repository.find("job-wb")).thenReturn(Mono.just(workflow));
        when(repository.units("job-wb")).thenReturn(Flux.fromIterable(units));
        Map<String, JSONObject> savedOutputsInCompletionOrder = Collections.synchronizedMap(new LinkedHashMap<>());
        when(repository.complete(eq("job-wb"), any(), any(), nullable(String.class)))
                .thenAnswer(inv -> {
                    WholeBookAdaptationRepository.Unit completed = inv.getArgument(1);
                    JSONObject output = inv.getArgument(2);
                    savedOutputsInCompletionOrder.put(completed.key(), output);
                    return Mono.just(true);
                });

        AtomicInteger inFlightMaterial = new AtomicInteger();
        AtomicInteger maxInFlightMaterial = new AtomicInteger();
        AtomicInteger completedMaterials = new AtomicInteger();
        AtomicInteger completedWhenStrategyStarted = new AtomicInteger(-1);
        AtomicInteger maxObservedRunningKeys = new AtomicInteger();

        when(scriptAgentService.callWholeBookUnit(eq(1L), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(invocation -> {
                    Class<?> type = invocation.getArgument(4);
                    if (type == Material.class) {
                        int cur = inFlightMaterial.incrementAndGet();
                        maxInFlightMaterial.accumulateAndGet(cur, Math::max);
                        maxObservedRunningKeys.accumulateAndGet(runner.runningUnitKeys("job-wb").size(), Math::max);
                        return Mono.delay(Duration.ofMillis(60))
                                .map(ignored -> {
                                    inFlightMaterial.decrementAndGet();
                                    completedMaterials.incrementAndGet();
                                    return new Material("摘要-" + invocation.getArgument(1));
                                });
                    }
                    completedWhenStrategyStarted.set(completedMaterials.get());
                    Strategy strategy = new Strategy("主线", "结局", "理由", "取舍",
                            List.of(new Arc("阶段1", "阶段摘要", keys, 10)));
                    return Mono.just(strategy);
                });

        runner.process("job-wb").block();

        assertTrue(maxInFlightMaterial.get() > 1, "material 单元应并发执行");
        assertTrue(maxInFlightMaterial.get() <= WholeBookAdaptationRunner.DEFAULT_CONCURRENCY, "并发不能超过 3");
        assertTrue(maxObservedRunningKeys.get() > 1, "runningUnitKeys 应反映多个并发单元");
        assertEquals(5, completedWhenStrategyStarted.get(), "strategy 必须等待全部 5 个 material 完成");
        assertTrue(runner.runningUnitKeys("job-wb").isEmpty(), "完成后应清空运行中单元");
        verify(jobRepository).await("job-wb", "planning", "strategy", 6);
    }

    @Test
    @SuppressWarnings("unchecked")
    void shouldRunPlanningWave1ConcurrentlyAndKeepDeterministicAssignmentOrderForEpisodePlan() {
        List<StoryBibleRepository.Item> facts = List.of(
                fact("f1", "第一事件", 1),
                fact("f2", "第二事件", 2));
        Strategy strategy = new Strategy("主线", "结局", "理由", "取舍",
                List.of(new Arc("阶段一", "阶段摘要", List.of("material:0"), 1)));
        List<Slot> slots = List.of(new Slot("slot-1", 1, 0, 0));

        WholeBookAdaptationRepository.Unit completedMaterial = new WholeBookAdaptationRepository.Unit(
                "material:0", "materials", "material", 0, JSONObject.of("factIds", List.of("f1", "f2")),
                JSONObject.of("summary", "素材摘要"), null, "c1", OffsetDateTime.now());
        WholeBookAdaptationRepository.Unit completedStrategy = new WholeBookAdaptationRepository.Unit(
                "strategy", "materials", "strategy", 1, JSONObject.of("sourceKeys", List.of("material:0")),
                JSONObject.parseObject(JSONObject.toJSONString(strategy)), null, "c2", OffsetDateTime.now());

        List<WholeBookAdaptationRepository.Unit> allUnits = List.of(
                completedMaterial,
                completedStrategy,
                unit("overview", "planning", "overview", 0, new JSONObject()),
                unit("outline", "planning", "outline", 1, new JSONObject()),
                unit("assignment:0:0", "planning", "assignment", 2, JSONObject.of("arcIndex", 0, "factIds", List.of("f1"))),
                unit("assignment:0:1", "planning", "assignment", 3, JSONObject.of("arcIndex", 0, "factIds", List.of("f2"))),
                unit("episodePlan:0", "planning", "episodePlan", 4, JSONObject.of("arcIndex", 0)));

        NovelAdaptationJobRepository.Job job = job("planning", "overview");
        WholeBookAdaptationRepository.Workflow workflow = new WholeBookAdaptationRepository.Workflow(
                "job-wb", 1L, facts, List.of(), new JSONObject(), strategy, slots, List.of(), BigDecimal.ZERO);

        ScriptDtos.ProjectOverview emptyOverview = new ScriptDtos.ProjectOverview(
                "剧名", "comicDrama", "题材", "logline", "核心主题", 180, 1,
                "风格", "冲突", "人物线", "世界规则", "参考");
        ScriptDtos.ProjectDetail projectDetail = new ScriptDtos.ProjectDetail(
                "proj-1", "", emptyOverview, List.of(), List.of(), List.of(), List.of(),
                new ScriptDtos.WorldSetting("", "", "", ""), List.of(), List.of(), List.of(),
                "writing", 0, false, 1L, null, null, "");
        ScriptDtos.ProjectSnapshot snapshot = new ScriptDtos.ProjectSnapshot(projectDetail, List.of());

        when(jobRepository.find("job-wb")).thenReturn(Mono.just(job));
        when(repository.find("job-wb")).thenReturn(Mono.just(workflow));
        when(repository.units("job-wb")).thenReturn(Flux.fromIterable(allUnits));
        Map<String, JSONObject> savedOutputsInCompletionOrder = Collections.synchronizedMap(new LinkedHashMap<>());
        when(repository.complete(eq("job-wb"), any(), any(), nullable(String.class)))
                .thenAnswer(inv -> {
                    WholeBookAdaptationRepository.Unit completed = inv.getArgument(1);
                    JSONObject output = inv.getArgument(2);
                    savedOutputsInCompletionOrder.put(completed.key(), output);
                    return Mono.just(true);
                });
        when(scriptService.getSnapshotForUser(1L, "proj-1", 1L)).thenReturn(Mono.just(snapshot));
        when(scriptService.targetSnapshot(eq(snapshot), anyString(), nullable(String.class)))
                .thenReturn(new JSONObject());
        when(scriptAgentService.validateWholeBookDraft(any(), anyString(), nullable(String.class), eq(snapshot)))
                .thenAnswer(inv -> Mono.just(inv.getArgument(0)));
        AtomicInteger draftCounter = new AtomicInteger();
        when(scriptService.saveAiDraft(eq(1L), eq("proj-1"), eq(1L), anyString(), anyString(),
                nullable(String.class), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(inv -> {
                    String draftId = "draft-" + draftCounter.incrementAndGet();
                    return Mono.just(new ScriptDtos.AiDraft(draftId, "proj-1", inv.getArgument(3),
                            inv.getArgument(4), inv.getArgument(5), 1L, inv.getArgument(6),
                            inv.getArgument(9), inv.getArgument(10), "m", BigDecimal.ZERO, "pending", OffsetDateTime.now()));
                });
        when(novelAdaptationRepository.saveDraft(anyString(), eq("proj-1"), anyString(), any(), any()))
                .thenReturn(Mono.empty());
        when(novelAdaptationRepository.attachJob(anyString(), eq("job-wb"))).thenReturn(Mono.empty());

        AtomicInteger inFlightWave1 = new AtomicInteger();
        AtomicInteger maxInFlightWave1 = new AtomicInteger();
        AtomicInteger completedWave1 = new AtomicInteger();
        AtomicInteger wave1DoneWhenEpisodePlanRan = new AtomicInteger(-1);
        List<String> episodePlanAssignmentReasons = Collections.synchronizedList(new ArrayList<>());

        when(scriptAgentService.callWholeBookUnit(eq(1L), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(invocation -> {
                    String unitKey = invocation.getArgument(1);
                    Class<?> type = invocation.getArgument(4);
                    if ("episodePlan:0".equals(unitKey)) {
                        wave1DoneWhenEpisodePlanRan.set(completedWave1.get());
                        Map<String, Object> input = invocation.getArgument(3);
                        Map<String, Object> ctx = (Map<String, Object>) input.get("context");
                        List<JSONObject> assignments = (List<JSONObject>) ctx.get("assignments");
                        episodePlanAssignmentReasons.add("size=" + assignments.size());
                        return Mono.just(new ScriptDtos.GeneratedEpisodePlanDraft(new ScriptDtos.EpisodePlanDraft(
                                List.of(new ScriptDtos.EpisodeSummary("ep1", 1, "第1集", "剧情", "事件",
                                        "冲突", "高潮", "悬念", 180, "planning", 0)))));
                    }
                    int cur = inFlightWave1.incrementAndGet();
                    maxInFlightWave1.accumulateAndGet(cur, Math::max);
                    // 让 assignment:0:1 先于 assignment:0:0 完成，验证逐集规划仍按 sequence 顺序拿到 f1 再拿到 f2
                    long delayMs = "assignment:0:1".equals(unitKey) ? 20L : 80L;
                    return Mono.delay(Duration.ofMillis(delayMs)).map(ignored -> {
                        inFlightWave1.decrementAndGet();
                        completedWave1.incrementAndGet();
                        if (type == ScriptDtos.GeneratedOverviewDraft.class) {
                            return new ScriptDtos.GeneratedOverviewDraft(emptyOverview);
                        }
                        if (type == ScriptDtos.GeneratedOutlineDraft.class) {
                            return new ScriptDtos.GeneratedOutlineDraft(new ScriptDtos.OutlineDraft(List.of(), List.of()));
                        }
                        if ("assignment:0:0".equals(unitKey)) {
                            return new Assignment(List.of(new Disposition("e1", "merge", "ep1", "第一理由")));
                        }
                        return new Assignment(List.of(new Disposition("e1", "merge", "ep1", "第二理由")));
                    });
                });

        runner.process("job-wb").block();

        assertTrue(maxInFlightWave1.get() > 1 && maxInFlightWave1.get() <= WholeBookAdaptationRunner.DEFAULT_CONCURRENCY);
        assertEquals(4, wave1DoneWhenEpisodePlanRan.get(), "episodePlan 必须等待全部第 1 波单元完成");
        assertEquals(List.of("size=2"), episodePlanAssignmentReasons);
        List<JSONObject> orderedOutputs = WholeBookAdaptationRunner.arcAssignmentOutputs(
                allUnits, savedOutputsInCompletionOrder, 0);
        assertEquals(
                List.of("第一理由", "第二理由"),
                orderedOutputs.stream()
                        .map(item -> item.getJSONArray("events").getJSONObject(0).getString("reason"))
                        .toList(),
                "即使并发先完成 assignment:0:1，提取的取舍输出也必须按 sequence 确定顺序排列");
        assertTrue(runner.runningUnitKeys("job-wb").isEmpty());
    }

    @Test
    void shouldSupplementMissingAssignmentItemsAutomatically() {
        List<StoryBibleRepository.Item> facts = List.of(
                fact("f1", "事件1", 1),
                fact("f2", "事件2", 2),
                fact("f3", "事件3", 3));
        Strategy strategy = new Strategy("主线", "结局", "理由", "取舍",
                List.of(new Arc("阶段一", "阶段摘要", List.of("material:0"), 1)));
        List<Slot> slots = List.of(new Slot("slot-1", 1, 0, 0));

        WholeBookAdaptationRepository.Unit completedMaterial = new WholeBookAdaptationRepository.Unit(
                "material:0", "materials", "material", 0, JSONObject.of("factIds", List.of("f1", "f2", "f3")),
                JSONObject.of("summary", "素材摘要"), null, "c1", OffsetDateTime.now());
        WholeBookAdaptationRepository.Unit completedStrategy = new WholeBookAdaptationRepository.Unit(
                "strategy", "materials", "strategy", 1, JSONObject.of("sourceKeys", List.of("material:0")),
                JSONObject.parseObject(JSONObject.toJSONString(strategy)), null, "c2", OffsetDateTime.now());

        List<WholeBookAdaptationRepository.Unit> allUnits = List.of(
                completedMaterial,
                completedStrategy,
                unit("assignment:0:0", "planning", "assignment", 0,
                        JSONObject.of("arcIndex", 0, "factIds", List.of("f1", "f2", "f3"))));

        NovelAdaptationJobRepository.Job job = job("planning", "assignment");
        WholeBookAdaptationRepository.Workflow workflow = new WholeBookAdaptationRepository.Workflow(
                "job-wb", 1L, facts, List.of(), new JSONObject(), strategy, slots, List.of(), BigDecimal.ZERO);

        Map<String, JSONObject> completedOutputs = new LinkedHashMap<>();
        when(jobRepository.find("job-wb")).thenReturn(Mono.just(job));
        when(repository.find("job-wb")).thenReturn(Mono.just(workflow));
        when(repository.units("job-wb")).thenReturn(Flux.fromIterable(allUnits));
        when(repository.complete(eq("job-wb"), any(), any(), nullable(String.class)))
                .thenAnswer(inv -> {
                    WholeBookAdaptationRepository.Unit completed = inv.getArgument(1);
                    completedOutputs.put(completed.key(), inv.getArgument(2));
                    return Mono.just(true);
                });

        List<String> calledOps = Collections.synchronizedList(new ArrayList<>());
        when(scriptAgentService.callWholeBookUnit(eq(1L), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(invocation -> {
                    String opId = invocation.getArgument(1);
                    calledOps.add(opId);
                    if ("assignment:0:0".equals(opId)) {
                        // 故意漏掉 e2（f2）
                        return Mono.just(new Assignment(List.of(
                                new Disposition("e1", "retain", "", "保留1"),
                                new Disposition("e3", "omit", "", "省略3"))));
                    }
                    // 补采调用的批内序号同样从 e1 起，这里对应缺失列表 [f2]
                    return Mono.just(new Assignment(List.of(
                            new Disposition("e1", "merge", "ep1", "补采2"))));
                });

        runner.process("job-wb").block();

        assertEquals(List.of("assignment:0:0", "assignment:0:0:supplement"), calledOps);
        JSONObject saved = completedOutputs.get("assignment:0:0");
        assertEquals(3, saved.getJSONArray("events").size());
        assertEquals(List.of("f1", "f2", "f3"),
                saved.getJSONArray("events").toJavaList(Disposition.class).stream()
                        .map(Disposition::factId).toList());
        verify(jobRepository).await("job-wb", "planning", "episodePlan", 3);
    }

    @Test
    void shouldLetInFlightMaterialsFinishOnSiblingFailureWithoutStartingQueuedUnits() {
        List<StoryBibleRepository.Item> facts = new ArrayList<>();
        List<WholeBookAdaptationRepository.Unit> units = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            String factId = "fact-" + i;
            facts.add(fact(factId, "事件" + i, i));
            units.add(unit("material:" + i, "materials", "material", i, JSONObject.of("factIds", List.of(factId))));
        }

        NovelAdaptationJobRepository.Job job = job("materials", "material");
        WholeBookAdaptationRepository.Workflow workflow = new WholeBookAdaptationRepository.Workflow(
                "job-wb", 1L, facts, List.of(), new JSONObject(), null, List.of(), List.of(), BigDecimal.ZERO);

        Map<String, WholeBookAdaptationRepository.Unit> unitMap = Collections.synchronizedMap(new LinkedHashMap<>());
        units.forEach(u -> unitMap.put(u.key(), u));

        when(jobRepository.find("job-wb")).thenReturn(Mono.just(job));
        when(repository.find("job-wb")).thenReturn(Mono.just(workflow));
        when(repository.units("job-wb")).thenAnswer(inv -> Flux.fromIterable(new ArrayList<>(unitMap.values())));
        when(repository.complete(eq("job-wb"), any(), any(), nullable(String.class)))
                .thenAnswer(inv -> {
                    WholeBookAdaptationRepository.Unit u = inv.getArgument(1);
                    JSONObject output = inv.getArgument(2);
                    unitMap.put(u.key(), new WholeBookAdaptationRepository.Unit(
                            u.key(), u.phase(), u.stage(), u.sequence(), u.input(), output, null, u.chargeId(),
                            OffsetDateTime.now()));
                    return Mono.just(true);
                });
        when(jobRepository.finish(eq("job-wb"), eq("failed"), anyString(), anyInt())).thenReturn(Mono.just(true));

        List<String> startedKeys = Collections.synchronizedList(new ArrayList<>());
        when(scriptAgentService.callWholeBookUnit(eq(1L), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(invocation -> {
                    String opId = invocation.getArgument(1);
                    startedKeys.add(opId);
                    if ("job-wb:material:0".equals(opId)) {
                        return Mono.delay(Duration.ofMillis(30))
                                .flatMap(ignored -> Mono.error(new RuntimeException("模拟单批校验失败")));
                    }
                    return Mono.delay(Duration.ofMillis(90))
                            .map(ignored -> new Material("摘要-" + opId));
                });

        runner.process("job-wb").block();

        assertEquals(3, startedKeys.size(), "仅已发出的 3 个在途单元运行，排队中的后 2 个不应启动");
        assertTrue(unitMap.get("material:1").output() != null, "在途兄弟单元 material:1 应完成落库");
        assertTrue(unitMap.get("material:2").output() != null, "在途兄弟单元 material:2 应完成落库");
        assertTrue(unitMap.get("material:3").output() == null);
        assertTrue(unitMap.get("material:4").output() == null);
        verify(jobRepository).finish("job-wb", "failed", "模拟单批校验失败", 2);
    }

    private WholeBookAdaptationRepository.Unit unit(
            String key, String phase, String stage, int sequence, JSONObject input) {
        return new WholeBookAdaptationRepository.Unit(key, phase, stage, sequence, input, null, null, "charge-1", null);
    }

    private StoryBibleRepository.Item fact(String id, String name, int offset) {
        return new StoryBibleRepository.Item(
                id, "proj-1", "doc-1", "event", name, "事件摘要-" + name,
                new JSONObject(), "extracted", "confirmed", false, null, "match-" + id,
                offset, "第一天", "explicit", 1L);
    }

    private NovelAdaptationJobRepository.Job job(String phase, String stage) {
        return new NovelAdaptationJobRepository.Job(
                "job-wb", "proj-1", 1L, "req-1", "channel::model", "cfg-1",
                JSONObject.of("format", "comicDrama", "episodeDurationSeconds", 180,
                        "pacing", "balanced", "adaptationLevel", "balanced"),
                List.of(), phase, stage, "running", 6, 0, 6, 0, BigDecimal.ZERO, "", null, 0);
    }
}
