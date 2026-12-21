package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.task.AiTaskEventPublisher;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 钱包余额查询测试：验证个人与团队钱包刷新时均扣除已到期但未清理的签到积分，并保留真实欠费。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:35:00
 */
class TeamWalletServiceTest {

    /** 刷新钱包应扣除过期未清理批次并保留真实负余额（欠费）。 */
    @Test
    void deductsExpiredUnsettledGrantsAndKeepsDebt() {
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        TeamRepository repository = mock(TeamRepository.class);
        TeamWalletService service = new TeamWalletService(
                currentUserProvider, repository, mock(CreditService.class), mock(AiTaskEventPublisher.class));

        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(42L));
        JSONObject personalWallet = new JSONObject()
                .fluentPut("teamId", 0L)
                .fluentPut("creditBalance", "-3")
                .fluentPut("frozen", false);
        JSONObject teamWallet = new JSONObject()
                .fluentPut("teamId", 7L)
                .fluentPut("creditBalance", "10")
                .fluentPut("frozen", false);
        when(repository.query(anyString(), eq(Map.of("userId", 42L, "teamId", 7L))))
                .thenReturn(Flux.just(personalWallet, teamWallet));

        JSONObject result = service.getWalletBalances()
                .contextWrite(context -> context.put(TeamScope.CONTEXT_KEY, new TeamScope(7L, "member")))
                .block();

        assertNotNull(result);
        assertEquals("-3", result.getString("platformBalance"));
        assertEquals("10", result.getString("teamBalance"));
        assertEquals(7L, result.getLongValue("teamId"));

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(repository).query(sqlCaptor.capture(), eq(Map.of("userId", 42L, "teamId", 7L)));
        String sql = sqlCaptor.getValue();
        assertTrue(sql.contains("user_credit_grants"));
        assertTrue(sql.contains("grants.user_id = accounts.user_id"));
        assertTrue(sql.contains("grants.team_id = accounts.team_id"));
        assertTrue(sql.contains("grants.remaining_amount > 0"));
        assertTrue(sql.contains("grants.expires_at <= CURRENT_TIMESTAMP"));
        assertFalse(sql.toUpperCase().contains("GREATEST("));
    }
}
