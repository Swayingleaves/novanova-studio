package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.TeamTestSupport;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.NovelAdaptationJobRepository;
import com.novanovastudio.repository.StoryBibleRepository;
import com.novanovastudio.repository.WholeBookAdaptationRepository;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 分集正文并发调用 + 串行落库，以及故事知识库默认并发 3 的回归测试。
 */
@ExtendWith(MockitoExtension.class)
class EpisodeBodiesConcurrencyTest {

    @Mock private NovelAdaptationJobRepository jobRepository;
    @Mock private WholeBookAdaptationRepository repository;
    @Mock private StoryBibleRepository storyBibleRepository;
    @Mock private EpisodeBodiesService service;
    @Mock private ScriptService scriptService;
    @Mock private CreditService creditService;
    @Mock private TransactionalOperator transactionalOperator;

    private final TeamTaskScopeService teamTaskScopeService = TeamTestSupport.taskScope();
    private EpisodeBodiesRunner runner;

    @BeforeEach
    void setUp() {
        runner = new EpisodeBodiesRunner(
                teamTaskScopeService, jobRepository, repository, storyBibleRepository,
                service, scriptService, creditService, transactionalOperator);
        lenient().when(jobRepository.claim("job-ep", EpisodeBodiesRunner.LEASE_SECONDS))
                .thenReturn(Mono.just(true));
        lenient().when(jobRepository.renewLease(eq("job-ep"), anyInt())).thenReturn(Mono.empty());
        lenient().when(jobRepository.status("job-ep")).thenReturn(Mono.just("running"));
        lenient().when(jobRepository.progress(eq("job-ep"), anyInt(), anyInt())).thenReturn(Mono.empty());
        lenient().when(jobRepository.finish(eq("job-ep"), eq("completed"), eq(""), anyInt()))
                .thenReturn(Mono.just(true));
    }

    @Test
    void shouldGenerateBodiesConcurrentlyWithMax3WhileSerializingDbSaveAndApply() {
        List<WholeBookAdaptationRepository.Unit> units = new ArrayList<>();
        for (int i = 1; i <= 5; i++) {
            String epId = "ep-" + i;
            units.add(new WholeBookAdaptationRepository.Unit(
                    "episode:" + epId, EpisodeBodiesService.PHASE_BODIES, EpisodeBodiesService.STAGE_BODY,
                    i - 1, JSONObject.of("episodeId", epId), null, null, "charge-ep", null));
        }

        NovelAdaptationJobRepository.Job job = new NovelAdaptationJobRepository.Job(
                "job-ep", "proj-1", 1L, "req-ep", "channel::model", "cfg-1",
                JSONObject.of("mode", EpisodeBodiesService.MODE_APPLY, "format", "comicDrama",
                        "episodeCount", 5, "episodeDurationSeconds", 180,
                        "pacing", "balanced", "adaptationLevel", "balanced"),
                List.of(), EpisodeBodiesService.PHASE_BODIES, EpisodeBodiesService.STAGE_BODY,
                "running", 5, 0, 5, 0, BigDecimal.ZERO, "", null, 0);

        AtomicLong projectRevision = new AtomicLong(10L);

        when(jobRepository.find("job-ep")).thenReturn(Mono.just(job));
        when(repository.units("job-ep")).thenReturn(Flux.fromIterable(units));
        when(storyBibleRepository.listConfirmedItems("proj-1")).thenReturn(Flux.empty());
        when(repository.latestCompletedOutputs("proj-1", WholeBookAdaptationService.PHASE_PLANNING, "assignment"))
                .thenReturn(Flux.empty());
        when(scriptService.getProject("proj-1")).thenAnswer(inv -> Mono.just(projectDetail(projectRevision.get())));
        when(scriptService.getSnapshotForUser(eq(1L), eq("proj-1"), anyLong()))
                .thenAnswer(inv -> Mono.just(new ScriptDtos.ProjectSnapshot(
                        projectDetail(inv.getArgument(2)), List.of())));
        when(scriptService.targetSnapshot(any(), eq("episode"), anyString()))
                .thenAnswer(inv -> JSONObject.of("episodeId", inv.getArgument(2)));
        when(service.factScope(anyMap(), anySet(), anyString())).thenReturn(List.of());
        when(service.bodyInput(eq(job), any(), anyString(), any(), anyMap()))
                .thenAnswer(inv -> Map.of("targetId", inv.getArgument(2)));

        AtomicInteger inFlightLlm = new AtomicInteger();
        AtomicInteger maxInFlightLlm = new AtomicInteger();
        AtomicInteger maxObservedRunningKeys = new AtomicInteger();
        AtomicInteger inFlightCommit = new AtomicInteger();
        AtomicInteger maxInFlightCommit = new AtomicInteger();

        when(service.generateBodyData(eq(job), anyString(), anyMap(), any(), anyString()))
                .thenAnswer(inv -> {
                    int cur = inFlightLlm.incrementAndGet();
                    maxInFlightLlm.accumulateAndGet(cur, Math::max);
                    maxObservedRunningKeys.accumulateAndGet(runner.runningUnitKeys("job-ep").size(), Math::max);
                    return Mono.delay(Duration.ofMillis(60)).map(ignored -> {
                        inFlightLlm.decrementAndGet();
                        return JSONObject.of("scenes", List.of(JSONObject.of("title", "场次1")));
                    });
                });

        when(service.saveBodyDraft(eq(job), anyString(), any(), any()))
                .thenAnswer(inv -> {
                    int cur = inFlightCommit.incrementAndGet();
                    maxInFlightCommit.accumulateAndGet(cur, Math::max);
                    String epId = inv.getArgument(1);
                    return Mono.delay(Duration.ofMillis(15)).map(ignored -> {
                        inFlightCommit.decrementAndGet();
                        return "draft-" + epId;
                    });
                });
        when(repository.generate(eq("job-ep"), any(), anyString(), any())).thenReturn(Mono.just(true));
        when(service.applyDraft(eq(job), anyString()))
                .thenAnswer(inv -> {
                    int cur = inFlightCommit.incrementAndGet();
                    maxInFlightCommit.accumulateAndGet(cur, Math::max);
                    return Mono.delay(Duration.ofMillis(15)).then(Mono.fromRunnable(() -> {
                        projectRevision.incrementAndGet();
                        inFlightCommit.decrementAndGet();
                    }));
                });
        when(repository.markApplied(eq("job-ep"), any())).thenReturn(Mono.just(true));

        runner.process("job-ep").block();

        assertTrue(maxInFlightLlm.get() > 1, "LLM 正文生成应并发执行");
        assertTrue(maxInFlightLlm.get() <= EpisodeBodiesRunner.DEFAULT_CONCURRENCY, "LLM 并发不能超过 3");
        assertTrue(maxObservedRunningKeys.get() > 1, "runningUnitKeys 应反映多个正在生成的分集");
        assertEquals(1, maxInFlightCommit.get(), "草稿落库与写入正式剧本必须严格串行");
        assertEquals(15L, projectRevision.get(), "5 集全部应用后项目修订应递增 5 次");
        assertTrue(runner.runningUnitKeys("job-ep").isEmpty(), "完成后应清空运行中分集");
        verify(jobRepository).finish("job-ep", "completed", "", 5);
    }

    @Test
    void shouldLetInFlightEpisodesCommitOnSiblingFailureWithoutStartingQueuedUnits() {
        List<WholeBookAdaptationRepository.Unit> units = new ArrayList<>();
        for (int i = 1; i <= 5; i++) {
            String epId = "ep-" + i;
            units.add(new WholeBookAdaptationRepository.Unit(
                    "episode:" + epId, EpisodeBodiesService.PHASE_BODIES, EpisodeBodiesService.STAGE_BODY,
                    i - 1, JSONObject.of("episodeId", epId), null, null, "charge-ep", null));
        }

        NovelAdaptationJobRepository.Job job = new NovelAdaptationJobRepository.Job(
                "job-ep", "proj-1", 1L, "req-ep", "channel::model", "cfg-1",
                JSONObject.of("mode", EpisodeBodiesService.MODE_DRAFT, "format", "comicDrama",
                        "episodeCount", 5, "episodeDurationSeconds", 180,
                        "pacing", "balanced", "adaptationLevel", "balanced"),
                List.of(), EpisodeBodiesService.PHASE_BODIES, EpisodeBodiesService.STAGE_BODY,
                "running", 5, 0, 5, 0, BigDecimal.ZERO, "", null, 0);

        List<WholeBookAdaptationRepository.Unit> storedUnits = Collections.synchronizedList(new ArrayList<>(units));
        when(jobRepository.find("job-ep")).thenReturn(Mono.just(job));
        when(repository.units("job-ep")).thenAnswer(inv -> Flux.fromIterable(new ArrayList<>(storedUnits)));
        when(storyBibleRepository.listConfirmedItems("proj-1")).thenReturn(Flux.empty());
        when(repository.latestCompletedOutputs("proj-1", WholeBookAdaptationService.PHASE_PLANNING, "assignment"))
                .thenReturn(Flux.empty());
        when(scriptService.getProject("proj-1")).thenReturn(Mono.just(projectDetail(10L)));
        when(scriptService.getSnapshotForUser(1L, "proj-1", 10L))
                .thenReturn(Mono.just(new ScriptDtos.ProjectSnapshot(projectDetail(10L), List.of())));
        when(scriptService.targetSnapshot(any(), eq("episode"), anyString()))
                .thenAnswer(inv -> JSONObject.of("episodeId", inv.getArgument(2)));
        when(service.factScope(anyMap(), anySet(), anyString())).thenReturn(List.of());
        when(service.bodyInput(eq(job), any(), anyString(), any(), anyMap()))
                .thenAnswer(inv -> Map.of("targetId", inv.getArgument(2)));

        List<String> startedEpisodes = Collections.synchronizedList(new ArrayList<>());
        when(service.generateBodyData(eq(job), anyString(), anyMap(), any(), anyString()))
                .thenAnswer(inv -> {
                    String epId = inv.getArgument(1);
                    startedEpisodes.add(epId);
                    if ("ep-1".equals(epId)) {
                        return Mono.delay(Duration.ofMillis(30))
                                .flatMap(ignored -> Mono.error(new RuntimeException("模拟分集生成失败")));
                    }
                    return Mono.delay(Duration.ofMillis(90))
                            .map(ignored -> JSONObject.of("scenes", List.of(JSONObject.of("title", "场次1"))));
                });

        List<String> savedEpisodes = Collections.synchronizedList(new ArrayList<>());
        when(service.saveBodyDraft(eq(job), anyString(), any(), any()))
                .thenAnswer(inv -> {
                    String epId = inv.getArgument(1);
                    savedEpisodes.add(epId);
                    return Mono.just("draft-" + epId);
                });
        when(repository.generate(eq("job-ep"), any(), anyString(), any()))
                .thenAnswer(inv -> {
                    WholeBookAdaptationRepository.Unit target = inv.getArgument(1);
                    String draftId = inv.getArgument(2);
                    for (int idx = 0; idx < storedUnits.size(); idx++) {
                        if (storedUnits.get(idx).key().equals(target.key())) {
                            storedUnits.set(idx, new WholeBookAdaptationRepository.Unit(
                                    target.key(), target.phase(), target.stage(), target.sequence(),
                                    target.input(), JSONObject.of("draftId", draftId), draftId,
                                    target.chargeId(), null));
                        }
                    }
                    return Mono.just(true);
                });
        when(repository.markApplied(eq("job-ep"), any())).thenReturn(Mono.just(true));
        when(jobRepository.finish(eq("job-ep"), eq("failed"), anyString(), anyInt())).thenReturn(Mono.just(true));

        runner.process("job-ep").block();

        assertEquals(3, startedEpisodes.size(), "仅已启动的 3 个在途分集调用模型，排队中的 ep-4/ep-5 不启动");
        assertEquals(2, savedEpisodes.size(), "ep-2 与 ep-3 两个在途分集应完整保存草稿");
        assertTrue(runner.runningUnitKeys("job-ep").isEmpty());
        verify(jobRepository).finish("job-ep", "failed", "模拟分集生成失败", 2);
    }

    @Test
    void shouldResolveStoryBibleDefaultConcurrencyTo3() {
        assertEquals(3, StoryBibleAnalysisRunner.resolveConcurrency(null));
        assertEquals(3, StoryBibleAnalysisRunner.resolveConcurrency(0));
        assertEquals(3, StoryBibleAnalysisRunner.resolveConcurrency(1));
        assertEquals(4, StoryBibleAnalysisRunner.resolveConcurrency(4));
        assertEquals(6, StoryBibleAnalysisRunner.resolveConcurrency(10));
    }

    private ScriptDtos.ProjectDetail projectDetail(long revision) {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "剧名", "comicDrama", "题材", "logline", "核心主题", 180, 5,
                "风格", "冲突", "人物线", "世界规则", "参考");
        return new ScriptDtos.ProjectDetail(
                "proj-1", "", overview, List.of(), List.of(), List.of(), List.of(),
                new ScriptDtos.WorldSetting("", "", "", ""), List.of(), List.of(), List.of(),
                "writing", 0, false, revision, null, null, "");
    }
}
