package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.entity.User;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.security.oauth2.OAuth2LoginException;
import com.novanovastudio.entity.UserIdentityBinding;
import com.novanovastudio.repository.OAuth2IdentityRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2Provider;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2ProviderRegistry;
import com.novanovastudio.security.oauth2.ThirdPartyUserIdentity;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 第三方认证账号服务测试
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-15 00:00
 */
class ThirdPartyAuthenticationServiceTest {

    /**
     * 验证已有绑定始终使用原本本地用户。
     */
    @Test
    @DisplayName("已有第三方绑定时使用绑定用户并刷新资料快照")
    void shouldUseExistingBinding() {
        TestContext context = testContext();
        context.properties.replaceEmailSettings(context.properties.emailSettings().withAllowedSuffixes("qq.com"));
        UserIdentityBinding binding = new UserIdentityBinding();
        binding.setId(6L);
        binding.setUserId(8L);
        User user = normalUser(8L);
        when(context.identityRepository.findBinding("linuxDo", "12345")).thenReturn(Mono.just(binding));
        when(context.identityRepository.updateBindingProfile(6L, context.identity)).thenReturn(Mono.empty());
        when(context.userRepository.findById(8L)).thenReturn(Mono.just(user));

        StepVerifier.create(context.service.authenticate("linuxDo", context.oauth2User)).expectNext(user).verifyComplete();

        verify(context.identityRepository).updateBindingProfile(6L, context.identity);
    }

    /**
     * 验证新身份按可信邮箱创建用户并建立绑定。
     */
    @Test
    @DisplayName("新第三方身份按可信邮箱创建并绑定本地用户")
    void shouldCreateAndBindUserByTrustedEmail() {
        TestContext context = testContext();
        User user = normalUser(8L);
        when(context.identityRepository.findBinding("linuxDo", "12345")).thenReturn(Mono.empty());
        when(context.identityRepository.resolveUserByTrustedEmail(eq(context.identity), anyString(), isNull())).thenReturn(Mono.just(new OAuth2IdentityRepository.ResolvedOAuthUser(user, true)));
        when(context.identityRepository.upsertBinding(8L, context.identity)).thenReturn(Mono.just(8L));
        when(context.creditService.initializeAccount(8L)).thenReturn(Mono.empty());
        when(context.transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));

        StepVerifier.create(context.service.authenticate("linuxDo", context.oauth2User)).expectNext(user).verifyComplete();

        verify(context.identityRepository).upsertBinding(8L, context.identity);
    }

    /**
     * 验证邀请奖励只在第三方首次创建本地用户时发放。
     */
    @Test
    @DisplayName("第三方首次创建本地用户时向邀请人发放奖励")
    void shouldGrantInvitationRewardOnlyForCreatedUser() {
        TestContext context = testContext();
        User user = normalUser(8L);
        when(context.identityRepository.findBinding("linuxDo", "12345")).thenReturn(Mono.empty());
        when(context.identityRepository.resolveUserByTrustedEmail(eq(context.identity), anyString(), eq(5L)))
                .thenReturn(Mono.just(new OAuth2IdentityRepository.ResolvedOAuthUser(user, true)));
        when(context.identityRepository.upsertBinding(8L, context.identity)).thenReturn(Mono.just(8L));
        when(context.creditService.initializeAccount(8L)).thenReturn(Mono.empty());
        when(context.creditService.grantInvitationReward(5L, 8L)).thenReturn(Mono.empty());
        when(context.transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));

        StepVerifier.create(context.service.authenticate("linuxDo", context.oauth2User, 5L)).expectNext(user).verifyComplete();

        verify(context.creditService).grantInvitationReward(5L, 8L);
    }

    /**
     * 可信邮箱已经存在时只绑定第三方身份，不记录邀请关系或发放奖励。
     */
    @Test
    @DisplayName("已有本地账号首次绑定第三方身份时不发邀请奖励")
    void shouldNotGrantInvitationRewardForExistingEmail() {
        TestContext context = testContext();
        context.properties.replaceEmailSettings(context.properties.emailSettings().withAllowedSuffixes("qq.com"));
        User user = normalUser(8L);
        when(context.identityRepository.findBinding("linuxDo", "12345")).thenReturn(Mono.empty());
        when(context.userRepository.findByEmail(context.identity.email())).thenReturn(Mono.just(user));
        when(context.identityRepository.upsertBinding(8L, context.identity)).thenReturn(Mono.just(8L));
        when(context.transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));

        StepVerifier.create(context.service.authenticate("linuxDo", context.oauth2User, 5L)).expectNext(user).verifyComplete();

        verify(context.creditService, never()).initializeAccount(8L);
        verify(context.creditService, never()).grantInvitationReward(5L, 8L);
        verify(context.identityRepository, never()).resolveUserByTrustedEmail(any(), anyString(), any());
    }

    /**
     * Google 与 linux.do 首次注册均必须在创建用户与发放积分前检查白名单。
     * @param providerId String 第三方认证渠道
     */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"google", "linuxDo"})
    void shouldRejectNewUserOutsideEmailWhitelist(String providerId) {
        TestContext context = testContext();
        context.properties.replaceEmailSettings(context.properties.emailSettings().withAllowedSuffixes("qq.com,gmail.com"));
        ThirdPartyOAuth2Provider provider = mock(ThirdPartyOAuth2Provider.class);
        ThirdPartyUserIdentity identity = new ThirdPartyUserIdentity(providerId, "12345", "a56fv43@vn-v55.com", "新用户", "");
        when(context.registry.requireEnabled(providerId)).thenReturn(provider);
        when(provider.resolveIdentity(context.oauth2User)).thenReturn(identity);
        when(context.identityRepository.findBinding(providerId, "12345")).thenReturn(Mono.empty());
        when(context.userRepository.findByEmail(identity.email())).thenReturn(Mono.empty());

        StepVerifier.create(context.service.authenticate(providerId, context.oauth2User, 5L))
                .expectErrorMatches(error -> error instanceof OAuth2LoginException exception
                        && "emailSuffixNotAllowed".equals(exception.getErrorCode()))
                .verify();

        verify(context.identityRepository, never()).resolveUserByTrustedEmail(any(), anyString(), any());
        verify(context.identityRepository, never()).upsertBinding(any(), any());
        org.mockito.Mockito.verifyNoInteractions(context.creditService);
    }

    /**
     * 验证抖音老用户登录直接放行并保留原绑定邮箱，不进入邮箱绑定流程。
     */
    @Test
    @DisplayName("已绑定抖音账号直接登录不触发待绑定邮箱流程")
    void shouldLoginExistingDouyinBindingDirectly() {
        TestContext context = testContext();
        ThirdPartyOAuth2Provider douyinProvider = mock(ThirdPartyOAuth2Provider.class);
        ThirdPartyUserIdentity douyinIdentity = new ThirdPartyUserIdentity("douyin", "_000dy", "", "小抖", "https://example.com/a.png");
        UserIdentityBinding binding = new UserIdentityBinding();
        binding.setId(9L);
        binding.setUserId(8L);
        User user = normalUser(8L);
        when(context.registry.requireEnabled("douyin")).thenReturn(douyinProvider);
        when(douyinProvider.displayName()).thenReturn("抖音");
        when(douyinProvider.resolveIdentity(context.oauth2User)).thenReturn(douyinIdentity);
        when(context.identityRepository.findBinding("douyin", "_000dy")).thenReturn(Mono.just(binding));
        when(context.identityRepository.updateBindingProfile(9L, douyinIdentity)).thenReturn(Mono.empty());
        when(context.userRepository.findById(8L)).thenReturn(Mono.just(user));

        StepVerifier.create(context.service.authenticateOrRequireEmailBind("douyin", context.oauth2User, null))
                .expectNextMatches(outcome -> user.equals(outcome.user()) && outcome.pendingBind() == null)
                .verifyComplete();

        verify(context.identityRepository).updateBindingProfile(9L, douyinIdentity);
    }

    /**
     * 验证首次登录的无邮箱抖音用户返回待绑定邮箱上下文。
     */
    @Test
    @DisplayName("首次抖音登录无邮箱时返回待绑定上下文")
    void shouldReturnPendingBindWhenDouyinUserNotBound() {
        TestContext context = testContext();
        ThirdPartyOAuth2Provider douyinProvider = mock(ThirdPartyOAuth2Provider.class);
        ThirdPartyUserIdentity douyinIdentity = new ThirdPartyUserIdentity("douyin", "_000dy", "", "小抖", "https://example.com/a.png");
        when(context.registry.requireEnabled("douyin")).thenReturn(douyinProvider);
        when(douyinProvider.displayName()).thenReturn("抖音");
        when(douyinProvider.resolveIdentity(context.oauth2User)).thenReturn(douyinIdentity);
        when(context.identityRepository.findBinding("douyin", "_000dy")).thenReturn(Mono.empty());

        StepVerifier.create(context.service.authenticateOrRequireEmailBind("douyin", context.oauth2User, 5L))
                .expectNextMatches(outcome -> outcome.user() == null
                        && outcome.pendingBind() != null
                        && "douyin".equals(outcome.pendingBind().providerId())
                        && "_000dy".equals(outcome.pendingBind().providerUserId())
                        && Long.valueOf(5L).equals(outcome.pendingBind().inviterUserId()))
                .verifyComplete();

        verify(context.identityRepository, never()).upsertBinding(any(), any());
    }

    /**
     * 验证首次抖音用户通过邮箱验证后，若邮箱已存在则自动绑定已有账号且不发邀请奖励。
     */
    @Test
    @DisplayName("抖音验证已有邮箱后自动绑定并登录")
    void shouldBindExistingEmailUserAfterVerification() {
        TestContext context = testContext();
        User existingUser = normalUser(12L);
        var pendingContext = new OAuth2PendingBindService.PendingBindContext(
                "douyin", "抖音", "_000dy", "小抖", "https://example.com/a.png", 5L);
        ThirdPartyUserIdentity expectedIdentity = new ThirdPartyUserIdentity(
                "douyin", "_000dy", "user@example.com", "小抖", "https://example.com/a.png");
        when(context.identityRepository.findBinding("douyin", "_000dy")).thenReturn(Mono.empty());
        when(context.userRepository.findByEmail("user@example.com")).thenReturn(Mono.just(existingUser));
        when(context.identityRepository.upsertBinding(12L, expectedIdentity)).thenReturn(Mono.just(12L));

        StepVerifier.create(context.service.bindUserWithVerifiedEmail(pendingContext, "user@example.com"))
                .expectNext(existingUser)
                .verifyComplete();

        verify(context.identityRepository).upsertBinding(12L, expectedIdentity);
        verify(context.creditService, never()).initializeAccount(any());
        verify(context.creditService, never()).grantInvitationReward(any(), any());
    }

    /**
     * 验证首次抖音用户通过新邮箱验证后创建本地账号、建立绑定并发放邀请奖励。
     */
    @Test
    @DisplayName("抖音验证新邮箱后创建本地用户并绑定")
    void shouldCreateNewUserAndBindAfterVerification() {
        TestContext context = testContext();
        User newUser = normalUser(18L);
        var pendingContext = new OAuth2PendingBindService.PendingBindContext(
                "douyin", "抖音", "_000dy", "小抖", "https://example.com/a.png", 5L);
        ThirdPartyUserIdentity expectedIdentity = new ThirdPartyUserIdentity(
                "douyin", "_000dy", "new@example.com", "小抖", "https://example.com/a.png");
        when(context.identityRepository.findBinding("douyin", "_000dy")).thenReturn(Mono.empty());
        when(context.userRepository.findByEmail("new@example.com")).thenReturn(Mono.empty());
        when(context.identityRepository.resolveUserByTrustedEmail(eq(expectedIdentity), anyString(), eq(5L)))
                .thenReturn(Mono.just(new OAuth2IdentityRepository.ResolvedOAuthUser(newUser, true)));
        when(context.identityRepository.upsertBinding(18L, expectedIdentity)).thenReturn(Mono.just(18L));
        when(context.creditService.initializeAccount(18L)).thenReturn(Mono.empty());
        when(context.creditService.grantInvitationReward(5L, 18L)).thenReturn(Mono.empty());

        StepVerifier.create(context.service.bindUserWithVerifiedEmail(pendingContext, "new@example.com"))
                .expectNext(newUser)
                .verifyComplete();

        verify(context.creditService).initializeAccount(18L);
        verify(context.creditService).grantInvitationReward(5L, 18L);
        verify(context.identityRepository).upsertBinding(18L, expectedIdentity);
    }

    /**
     * 验证查询已关联第三方账号时可以解析渠道展示名与时间信息。
     */
    @Test
    @DisplayName("查询本地用户已关联的抖音等第三方账号列表")
    void shouldListLinkedIdentitiesForUser() {
        TestContext context = testContext();
        UserIdentityBinding douyinBinding = new UserIdentityBinding();
        douyinBinding.setProvider("douyin");
        douyinBinding.setProviderNickname("nanai.tv");
        douyinBinding.setProviderAvatar("https://p11.douyinpic.com/avatar.jpg");
        douyinBinding.setCreatedAt(java.time.OffsetDateTime.parse("2026-12-13T19:41:00+08:00"));
        when(context.identityRepository.findBindingsByUserId(8L)).thenReturn(reactor.core.publisher.Flux.just(douyinBinding));

        StepVerifier.create(context.service.listLinkedIdentities(8L))
                .expectNextMatches(response -> response.identities().size() == 1
                        && "douyin".equals(response.identities().get(0).providerId())
                        && "抖音".equals(response.identities().get(0).displayName())
                        && "nanai.tv".equals(response.identities().get(0).nickname())
                        && "https://p11.douyinpic.com/avatar.jpg".equals(response.identities().get(0).avatar())
                        && response.identities().get(0).linkedAt().startsWith("2026-12-13T19:41:00"))
                .verifyComplete();
    }

    /**
     * 验证本地用户拥有可用邮箱时允许解除抖音关联。
     */
    @Test
    @DisplayName("拥有可用邮箱时允许解除第三方账号关联")
    void shouldUnlinkIdentityWhenUserHasRealEmail() {
        TestContext context = testContext();
        User user = normalUser(8L);
        user.setEmail("user@example.com");
        UserIdentityBinding douyinBinding = new UserIdentityBinding();
        douyinBinding.setProvider("douyin");
        when(context.userRepository.findById(8L)).thenReturn(Mono.just(user));
        when(context.identityRepository.findBindingsByUserId(8L)).thenReturn(reactor.core.publisher.Flux.just(douyinBinding));
        when(context.identityRepository.deleteBinding(8L, "douyin")).thenReturn(Mono.just(1L));

        StepVerifier.create(context.service.unlinkIdentity(8L, "douyin")).verifyComplete();

        verify(context.identityRepository).deleteBinding(8L, "douyin");
    }

    /**
     * 验证仅剩单一第三方登录方式且无密码无可用邮箱时拒绝解除关联，防止账号锁死。
     */
    @Test
    @DisplayName("唯一登录方式且无邮箱无密码时拒绝解除关联")
    void shouldRejectUnlinkWhenItIsOnlySignInMethod() {
        TestContext context = testContext();
        User user = normalUser(8L);
        user.setEmail("12345@privaterelay.linux.do");
        user.setPassword("");
        UserIdentityBinding linuxDoBinding = new UserIdentityBinding();
        linuxDoBinding.setProvider("linuxDo");
        when(context.userRepository.findById(8L)).thenReturn(Mono.just(user));
        when(context.identityRepository.findBindingsByUserId(8L)).thenReturn(reactor.core.publisher.Flux.just(linuxDoBinding));

        StepVerifier.create(context.service.unlinkIdentity(8L, "linuxDo"))
                .expectError(com.novanovastudio.common.BusinessException.class)
                .verify();

        verify(context.identityRepository, never()).deleteBinding(any(), any());
    }

    /**
     * 创建测试依赖上下文。
     *
     * @return TestContext 测试依赖上下文
     */
    private TestContext testContext() {
        ThirdPartyOAuth2ProviderRegistry registry = mock(ThirdPartyOAuth2ProviderRegistry.class);
        ThirdPartyOAuth2Provider provider = mock(ThirdPartyOAuth2Provider.class);
        OAuth2IdentityRepository identityRepository = mock(OAuth2IdentityRepository.class);
        UserRepository userRepository = mock(UserRepository.class);
        CreditService creditService = mock(CreditService.class);
        InvitationService invitationService = mock(InvitationService.class);
        TransactionalOperator transactionalOperator = mock(TransactionalOperator.class);
        OAuth2User oauth2User = mock(OAuth2User.class);
        ThirdPartyUserIdentity identity = new ThirdPartyUserIdentity("linuxDo", "12345", "user@example.com", "tester", "");
        NovanovaProperties properties = new NovanovaProperties();
        properties.replaceEmailSettings(properties.emailSettings().withAllowedSuffixes("@example.com"));
        when(registry.requireEnabled("linuxDo")).thenReturn(provider);
        when(provider.resolveIdentity(oauth2User)).thenReturn(identity);
        when(invitationService.generateInvitationCode()).thenReturn("INVITATIONCODE01");
        when(userRepository.findByEmail(identity.email())).thenReturn(Mono.empty());
        when(transactionalOperator.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));
        ThirdPartyAuthenticationService service = new ThirdPartyAuthenticationService(registry, identityRepository, userRepository, new EmailRegistrationPolicy(properties), creditService, invitationService, transactionalOperator);
        return new TestContext(service, identityRepository, userRepository, creditService, transactionalOperator, oauth2User, identity, properties, registry);
    }

    /**
     * 创建正常状态用户。
     *
     * @param userId Long 用户ID
     * @return User 正常状态用户
     */
    private User normalUser(Long userId) {
        User user = new User();
        user.setId(userId);
        user.setStatus(UserService.STATUS_NORMAL);
        return user;
    }

    /**
     * 第三方认证服务测试上下文。
     *
     * @param service 第三方认证服务
     * @param identityRepository 第三方身份仓储
     * @param userRepository 用户仓储
     * @param transactionalOperator 响应式事务操作器
     * @param oauth2User 第三方用户
     * @param identity 标准化第三方身份
     */
    private record TestContext(ThirdPartyAuthenticationService service,
                               OAuth2IdentityRepository identityRepository,
                               UserRepository userRepository,
                               CreditService creditService,
                               TransactionalOperator transactionalOperator,
                               OAuth2User oauth2User,
                               ThirdPartyUserIdentity identity,
                               NovanovaProperties properties,
                               ThirdPartyOAuth2ProviderRegistry registry) {
    }
}
