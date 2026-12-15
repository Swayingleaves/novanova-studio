package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos.*;
import com.novanovastudio.dto.EcommerceDtos.*;
import com.novanovastudio.repository.EcommerceImageSetRepository;
import com.novanovastudio.repository.EcommerceImageSetRepository.*;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 套图提交、确认与恢复边界测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-15 00:44
 */
class EcommerceImageSetServiceTest {
    private final EcommerceImageSetRepository repository = mock(EcommerceImageSetRepository.class);
    private final EcommerceService ecommerce = mock(EcommerceService.class);
    private final AiTaskService tasks = mock(AiTaskService.class);
    private final CurrentUserProvider users = mock(CurrentUserProvider.class);
    private final EcommerceImageSetService service = new EcommerceImageSetService(repository,users,ecommerce,tasks);
    private final Owner owner = new Owner(0,42);
    private final UUID id = UUID.randomUUID();
    private final Input input = new Input("imageSet",1,"clean","model","1:1","2K","low",1,"",List.of("photo"),null,Map.of(),null,null);
    private final SetPlan plan = new SetPlan(input,List.of(new SetItem("white","1:1",""),
            new SetItem("main","1:1",""),new SetItem("scene","3:4","")),2);
    private final SubmitItem main = new SubmitItem(id,2,1,UUID.randomUUID(),BigDecimal.ONE,null);
    private final AttemptRow row = new AttemptRow(2,1,main.requestId(),null,"task");

    /** 初始化已授权的商品和工具。 */
    EcommerceImageSetServiceTest() {
        when(users.currentUserId()).thenReturn(Mono.just(42L));
        when(repository.find(owner,id)).thenReturn(Mono.just(new SetRecord(id,plan,null,false)));
        when(repository.attempts(owner,id)).thenReturn(Flux.empty());
        when(ecommerce.configuration("imageSet")).thenReturn(Mono.just(new Tool("imageSet",1,new Settings("套图","说明",
                true,List.of(),"","内部套图指令",List.of(new Template("clean","风格","模板",null,null,null))))));
        when(ecommerce.image(anyString(),anyString())).thenAnswer(call -> Mono.just(new AiTaskMediaReference(
                call.getArgument(0),call.getArgument(1),"image/png",call.getArgument(0),"preview")));
        when(tasks.requireImageToImage("model")).thenReturn(Mono.empty());
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
    }

    /** 分别按五张和九张报价，白底不调用模型。 */
    @Test
    void packageCosts() {
        for (int total : List.of(5,9)) {
            var items = new java.util.ArrayList<>(plan.items());
            while (items.size()<total) items.add(new SetItem("detail","1:1",""));
            var prices = service.quote(new SetPlan(input,items,2)).block();
            assertEquals(total,prices.size());
            assertEquals(BigDecimal.ZERO,prices.getFirst());
            assertEquals(BigDecimal.valueOf(total-1),prices.stream().reduce(BigDecimal.ZERO,BigDecimal::add));
        }
        verify(tasks,times(12)).quoteTaskCredits(any());
        verify(tasks,never()).createTask(any(),any());
    }

    /** 主视觉等待期禁止绕过确认提交其余图片。 */
    @Test
    void waitsForMain() {
        assertThrows(BusinessException.class,() -> service.submit(new SubmitItem(id,3,1,UUID.randomUUID(),BigDecimal.ONE,null)).block());
        verify(tasks,never()).createTask(any(),any());
    }

    /** 重放相同请求只能返回已受理的尝试。 */
    @Test
    void replayDoesNotCharge() {
        when(repository.attempts(owner,id)).thenReturn(Flux.just(row));
        assertEquals(1,service.submit(main).block());
        verify(tasks,never()).createTask(any(),any());
    }

    /** 确认时不能使用任务中的失败结果。 */
    @Test
    void failedImageCannotAnchor() {
        when(repository.attempts(owner,id)).thenReturn(Flux.just(row));
        AiGenerationTaskResponse failed = mock(AiGenerationTaskResponse.class);
        when(failed.status()).thenReturn("failed");
        when(tasks.getTask("task")).thenReturn(Mono.just(failed));
        assertThrows(BusinessException.class, () -> service.choose(new ChooseMain(id,1)).block());
        verify(repository,never()).choose(any(),any());
    }

    /** 已选主视觉传入剩余项，原主图位置锁定。 */
    @Test
    void confirmedReference() {
        when(repository.attempts(owner,id)).thenReturn(Flux.just(row));
        AiGenerationTaskResponse success = mock(AiGenerationTaskResponse.class);
        when(success.status()).thenReturn("success");
        when(success.resultData()).thenReturn(JSONObject.of("item",JSONObject.of("storageKey","anchor")));
        when(tasks.getTask("task")).thenReturn(Mono.just(success));
        when(repository.find(owner,id)).thenReturn(Mono.just(new SetRecord(id,plan,1,false)));
        service.requote(id).block();
        verify(tasks).quoteTaskCredits(argThat(request -> request.parameters().get("size").equals("3:4")
                && request.parameters().get("quality").equals("low")
                && request.parameters().get("resolution").equals("2K")
                && request.references().getLast().storageKey().equals("anchor")));
        assertThrows(BusinessException.class,() -> service.submit(new SubmitItem(id,2,2,UUID.randomUUID(),BigDecimal.ONE,null)).block());
    }

    /** 模型受理前校验真实扣费，确认价格变化时不能绑定。 */
    @Test
    void priceChange() {
        when(tasks.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.TEN));
        assertThrows(BusinessException.class,() -> service.submit(main).block());
        verify(tasks,never()).createTask(any(),any());
    }

    /** 真实扣费回调和绑定共用同一次尝试。 */
    @Test
    void bindBeforeQueue() {
        var created = mock(AiGenerationTaskResponse.class);
        when(created.id()).thenReturn("new");
        when(created.requestData()).thenReturn(JSONObject.of("chargedCredits","1.00"));
        when(tasks.createTask(any(),any())).thenAnswer(invocation -> {
            Function<AiGenerationTaskResponse,Mono<Void>> callback = invocation.getArgument(1);
            return callback.apply(created).thenReturn(created);
        });
        when(repository.bind(eq(owner),eq(main),any(),eq("new"))).thenReturn(Mono.just(1L));
        assertEquals(1,service.submit(main).block());
        verify(repository).bind(eq(owner),eq(main),any(),eq("new"));
    }

    /** 纯白底方案不需要配置模型。 */
    @Test
    void localOnly() {
        var local = new SetRecord(id,new SetPlan(input,List.of(plan.items().getFirst()),0),null,false);
        when(repository.find(owner,id)).thenReturn(Mono.just(local));
        var item = new SubmitItem(id,1,1,UUID.randomUUID(),BigDecimal.ZERO,"white");
        when(repository.bind(owner,item,local,null)).thenReturn(Mono.just(1L));
        assertEquals(1,service.submit(item).block());
        verifyNoInteractions(tasks);
    }

    /** 停止和跨空间访问均不得提交。 */
    @Test
    void deniedScope() {
        when(repository.find(owner,id)).thenReturn(Mono.just(new SetRecord(id,plan,null,true)));
        assertThrows(BusinessException.class,() -> service.submit(main).block());
        when(repository.find(owner,id)).thenReturn(Mono.empty());
        assertThrows(BusinessException.class,() -> service.progress(id).block());
        verify(tasks,never()).createTask(any(),any());
    }
}
