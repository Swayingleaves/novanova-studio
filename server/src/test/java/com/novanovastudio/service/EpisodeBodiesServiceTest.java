package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.NovelAdaptationJobRepository;
import com.novanovastudio.repository.NovelAdaptationRepository;
import com.novanovastudio.repository.StoryBibleRepository;
import com.novanovastudio.repository.WholeBookAdaptationRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.task.NovelAdaptationQueue;
import jakarta.validation.Validation;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 分集正文批量生成服务的短序号引用映射与实体召回测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-18 17:00
 */
@ExtendWith(MockitoExtension.class)
class EpisodeBodiesServiceTest {

    /** 当前用户提供器。 */
    @Mock private CurrentUserProvider currentUserProvider;
    /** 剧本领域服务。 */
    @Mock private ScriptService scriptService;
    /** 剧本Agent编排服务。 */
    @Mock private ScriptAgentService scriptAgentService;
    /** 全书改编仓储。 */
    @Mock private WholeBookAdaptationRepository wholeBookRepository;
    /** 改编任务仓储。 */
    @Mock private NovelAdaptationJobRepository jobRepository;
    /** 改编草稿仓储。 */
    @Mock private NovelAdaptationRepository novelAdaptationRepository;
    /** 文本Token计费服务。 */
    @Mock private TextTokenBillingService textTokenBillingService;
    /** 文本模型工厂。 */
    @Mock private AgentScopeModelFactory modelFactory;
    /** 持久化服务。 */
    @Mock private PersistenceService persistenceService;
    /** 事务操作器。 */
    @Mock private TransactionalOperator transactionalOperator;
    /** 任务队列提供器。 */
    @Mock private ObjectProvider<NovelAdaptationQueue> queueProvider;
    /** 任务执行器提供器。 */
    @Mock private ObjectProvider<EpisodeBodiesRunner> runnerProvider;

    /** 被测分集正文服务。 */
    private EpisodeBodiesService service;
    /** 用于联动校验还原结果的真实剧本Agent校验器。 */
    private ScriptAgentService validatorAgentService;

    /**
     * 初始化被测服务与真实校验链路。
     */
    @BeforeEach
    void setUp() {
        service = new EpisodeBodiesService(
                currentUserProvider, scriptService, scriptAgentService, wholeBookRepository,
                jobRepository, novelAdaptationRepository, textTokenBillingService, modelFactory,
                persistenceService, org.mockito.Mockito.mock(ChannelModelConfigService.class), transactionalOperator, queueProvider, runnerProvider);
        validatorAgentService = new ScriptAgentService(
                currentUserProvider, modelFactory, null, new com.novanovastudio.config.NovanovaProperties(),
                null, scriptService, Validation.buildDefaultValidatorFactory().getValidator(),
                novelAdaptationRepository, transactionalOperator);
    }

    /**
     * 验证分集正文生成会将人物与地点 UUID 转为短序号、保留事实标识，并在返回后还原为正式 UUID 通过校验。
     */
    @Test
    void shouldUseShortReferenceOrdinalsAndRestoreFormalIds() {
        String episodeId = "ep-37";
        String charUuid = "b07101b4-43ad-4e73-8753-bcecfee374b7";
        String locUuid = "5ee47edc-b6ba-4caf-b049-d517a618aa7b";
        String factUuid = "bf21b185-7aa5-47ce-b6ca-f85e56c430fc";

        ScriptDtos.ProjectSnapshot snapshot = snapshot(episodeId,
                List.of(character(charUuid, "鹿呦")),
                List.of(location(locUuid, "森林")),
                "抢先一步到村口",
                "鹿呦赶到森林边。");
        Map<String, StoryBibleRepository.Item> factIndex = Map.of(factUuid,
                eventFact(factUuid, "缩小赶路", "小嘤把众人缩小后赶往森林。", "森林", List.of("鹿呦")));
        NovelAdaptationJobRepository.Job job = job();
        Map<String, Object> bodyInput = service.bodyInput(job, snapshot, episodeId, List.of(factUuid), factIndex);

        ScriptDtos.Scene modelScene = new ScriptDtos.Scene(
                "scene-1", "location1", 1, "密林穿行", "exterior", "夜",
                "穿过密林", "鹿呦在林间潜行。", "切往村口", "承接上集", "引出村口异象",
                0, List.of("character1"),
                List.of(
                        new ScriptDtos.ScriptBlock("b1", "action", "character1", "鹿呦落地。", "original", 0),
                        new ScriptDtos.ScriptBlock("b2", "dialogue", "character1", "快走。", "original", 1)));
        ScriptDtos.GeneratedEpisodeDetailDraft modelResponse = new ScriptDtos.GeneratedEpisodeDetailDraft(
                new ScriptDtos.EpisodeDetail(snapshot.episodeDetails().getFirst().episode(), List.of(modelScene)));

        when(scriptAgentService.callWholeBookUnit(
                eq(1649L), eq("episode-body:job-37:" + episodeId), eq("channel::deepseek-flash"),
                anyMap(), eq(ScriptDtos.GeneratedEpisodeDetailDraft.class), any(TokenBillingContext.class)))
                .thenReturn(Mono.just(modelResponse));

        JSONObject result = service.generateBodyData(
                job, episodeId, bodyInput, new TokenUsageAccumulator(), "token:ref").block();

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> inputCaptor = ArgumentCaptor.forClass(Map.class);
        verify(scriptAgentService).callWholeBookUnit(
                eq(1649L), eq("episode-body:job-37:" + episodeId), eq("channel::deepseek-flash"),
                inputCaptor.capture(), eq(ScriptDtos.GeneratedEpisodeDetailDraft.class), any(TokenBillingContext.class));

        JSONObject sentInput = JSON.parseObject(JSON.toJSONString(inputCaptor.getValue()));
        JSONObject sentContext = sentInput.getJSONObject("context");
        assertTrue(sentInput.getString("referenceRules").contains("character1"));
        assertEquals("character1", sentContext.getJSONArray("characters").getJSONObject(0).getString("id"));
        assertEquals("location1", sentContext.getJSONArray("locations").getJSONObject(0).getString("id"));
        assertEquals("f1", sentContext.getJSONArray("confirmedFacts").getJSONObject(0).getString("factRef"));
        assertFalse(sentContext.getJSONArray("confirmedFacts").getJSONObject(0).containsKey("id"));

        JSONObject scene = result.getJSONArray("scenes").getJSONObject(0);
        assertEquals(locUuid, scene.getString("locationId"));
        assertEquals(List.of(charUuid), scene.getJSONArray("characterIds").toJavaList(String.class));
        assertEquals("", scene.getJSONArray("blocks").getJSONObject(0).getString("characterId"));
        assertEquals(charUuid, scene.getJSONArray("blocks").getJSONObject(1).getString("characterId"));

        JSONObject validated = validatorAgentService.validateWholeBookDraft(result, "episode", episodeId, snapshot).block();
        assertEquals(locUuid, validated.getJSONArray("scenes").getJSONObject(0).getString("locationId"));
    }

    /**
     * 验证模型在分集正文返回未定义的短序号或事实 UUID 时会被明确拦截并报错。
     */
    @Test
    void shouldRejectInvalidShortReferenceReturnedByModel() {
        String episodeId = "ep-37";
        String charUuid = "b07101b4-43ad-4e73-8753-bcecfee374b7";
        String locUuid = "5ee47edc-b6ba-4caf-b049-d517a618aa7b";
        String factUuid = "bf21b185-7aa5-47ce-b6ca-f85e56c430fc";

        ScriptDtos.ProjectSnapshot snapshot = snapshot(episodeId,
                List.of(character(charUuid, "鹿呦")),
                List.of(location(locUuid, "森林")),
                "抢先一步到村口",
                "鹿呦赶到森林边。");
        Map<String, StoryBibleRepository.Item> factIndex = Map.of(factUuid,
                eventFact(factUuid, "缩小赶路", "众人穿过森林。", "森林", List.of("鹿呦")));
        NovelAdaptationJobRepository.Job job = job();
        Map<String, Object> bodyInput = service.bodyInput(job, snapshot, episodeId, List.of(factUuid), factIndex);

        ScriptDtos.Scene badScene = new ScriptDtos.Scene(
                "scene-1", "location1", 1, "对话", "exterior", "夜",
                "", "", "", "", "", 0, List.of("character1"),
                List.of(new ScriptDtos.ScriptBlock("b1", "dialogue", factUuid, "台词", "original", 0)));
        ScriptDtos.GeneratedEpisodeDetailDraft modelResponse = new ScriptDtos.GeneratedEpisodeDetailDraft(
                new ScriptDtos.EpisodeDetail(snapshot.episodeDetails().getFirst().episode(), List.of(badScene)));

        when(scriptAgentService.callWholeBookUnit(
                eq(1649L), eq("episode-body:job-37:" + episodeId), eq("channel::deepseek-flash"),
                anyMap(), eq(ScriptDtos.GeneratedEpisodeDetailDraft.class), any(TokenBillingContext.class)))
                .thenReturn(Mono.just(modelResponse));

        BusinessException exception = assertThrows(BusinessException.class, () -> service.generateBodyData(
                job, episodeId, bodyInput, new TokenUsageAccumulator(), "token:ref").block());
        assertTrue(exception.getMessage().contains("draftData.scenes[0].blocks[0].characterId"));
        assertTrue(exception.getMessage().contains(factUuid));
    }

    /**
     * 验证构建分集输入时能从分集规划与事实摘要中召回未出现在结构化属性里的正式人物与地点。
     */
    @Test
    void shouldRecallCharactersAndLocationsMentionedInEpisodePlanAndFactSummary() {
        String episodeId = "ep-37";
        ScriptDtos.ProjectSnapshot snapshot = snapshot(episodeId,
                List.of(
                        character("char-luyou", "鹿呦"),
                        character("char-hemei", "何梅"),
                        character("char-other", "无关路人")),
                List.of(
                        location("loc-forest", "森林"),
                        location("loc-village", "小隐村"),
                        location("loc-other", "废弃港口")),
                "抢先一步到村口",
                "众人率先抵达小隐村外，急于找到何梅。");
        Map<String, StoryBibleRepository.Item> factIndex = new LinkedHashMap<>();
        factIndex.put("fact-1", eventFact("fact-1", "连夜赶路", "鹿呦穿过森林前往目的地。", "森林", List.of("鹿呦")));

        Map<String, Object> input = service.bodyInput(job(), snapshot, episodeId, List.of("fact-1"), factIndex);
        JSONObject context = JSON.parseObject(JSON.toJSONString(input.get("context")));

        JSONArray characters = context.getJSONArray("characters");
        JSONArray locations = context.getJSONArray("locations");
        assertEquals(List.of("char-luyou", "char-hemei"),
                characters.stream().map(item -> ((JSONObject) item).getString("id")).toList());
        assertEquals(List.of("loc-forest", "loc-village"),
                locations.stream().map(item -> ((JSONObject) item).getString("id")).toList());
    }

    /**
     * 验证查询分集正文批量任务列表时，剧本鉴权或不存在异常会直接向上传播，且不会查询任务仓储。
     */
    @Test
    void shouldPropagateProjectAuthorizationErrorWhenListingJobs() {
        when(scriptService.getProject("proj-other"))
                .thenReturn(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "剧本不存在")));

        BusinessException exception = assertThrows(BusinessException.class, () -> service.list("proj-other").block());
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, exception.getCode());
        verifyNoInteractions(jobRepository);
    }

    /**
     * 验证剧本鉴权通过后才会查询对应项目的分集正文批量任务列表。
     */
    @Test
    void shouldListJobsAfterProjectAuthorizationPasses() {
        when(scriptService.getProject("proj-1"))
                .thenReturn(Mono.just(snapshot("ep-37", List.of(), List.of(), "标题", "摘要").project()));
        when(jobRepository.listRecentByPhase("proj-1", EpisodeBodiesService.PHASE_BODIES, 20))
                .thenReturn(Flux.empty());

        assertEquals(List.of(), service.list("proj-1").block());
        verify(jobRepository).listRecentByPhase("proj-1", EpisodeBodiesService.PHASE_BODIES, 20);
    }

    private NovelAdaptationJobRepository.Job job() {
        return new NovelAdaptationJobRepository.Job(
                "job-37", "proj-1", 1649L, "req-37", "channel::deepseek-flash", "cfg-1",
                JSONObject.of("mode", EpisodeBodiesService.MODE_APPLY, "format", "comicDrama",
                        "episodeCount", 48, "episodeDurationSeconds", 120,
                        "pacing", "balanced", "adaptationLevel", "balanced"),
                List.of(), EpisodeBodiesService.PHASE_BODIES, EpisodeBodiesService.STAGE_BODY,
                "running", 48, 36, 48, 36, BigDecimal.ZERO, "", null, 0);
    }

    private ScriptDtos.ProjectSnapshot snapshot(String episodeId, List<ScriptDtos.Character> characters,
                                                List<ScriptDtos.Location> locations, String title, String summary) {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "测试剧本", "comicDrama", "末世", "logline", "主题", 5760, 48,
                "风格", "冲突", "人物线", "世界规则", "参考");
        ScriptDtos.EpisodeSummary episode = new ScriptDtos.EpisodeSummary(
                episodeId, 37, title, summary, summary, "冲突", "高潮", "村口闻到桃香", 120, "planning", 36);
        ScriptDtos.ProjectDetail project = new ScriptDtos.ProjectDetail(
                "proj-1", "novel", overview, List.of(), List.of(), characters, List.of(),
                new ScriptDtos.WorldSetting("", "", "", ""), List.of(), locations,
                List.of(episode), "writing", 0, false, 1L, null, null, "");
        return new ScriptDtos.ProjectSnapshot(project, List.of(new ScriptDtos.EpisodeDetail(episode, List.of())));
    }

    private ScriptDtos.Character character(String id, String name) {
        return JSONObject.of("id", id, "name", name).toJavaObject(ScriptDtos.Character.class);
    }

    private ScriptDtos.Location location(String id, String name) {
        return JSONObject.of("id", id, "name", name).toJavaObject(ScriptDtos.Location.class);
    }

    private StoryBibleRepository.Item eventFact(String id, String name, String summary,
                                                String location, List<String> participants) {
        JSONObject attributes = new JSONObject();
        attributes.put("location", location);
        attributes.put("participants", participants);
        return new StoryBibleRepository.Item(
                id, "proj-1", "doc-1", "event", name, summary, attributes,
                "original", "confirmed", false, null, name, 100, "", "uncertain", 1L);
    }
}
