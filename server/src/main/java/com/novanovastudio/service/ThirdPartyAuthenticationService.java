package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.OAuth2Dtos;
import com.novanovastudio.entity.User;
import com.novanovastudio.entity.UserIdentityBinding;
import com.novanovastudio.repository.OAuth2IdentityRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.oauth2.OAuth2LoginException;
import com.novanovastudio.security.oauth2.OAuth2ProviderCatalog;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2Provider;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2ProviderRegistry;
import com.novanovastudio.security.oauth2.ThirdPartyUserIdentity;
import java.time.format.DateTimeFormatter;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 第三方认证账号解析与绑定服务
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-15 00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ThirdPartyAuthenticationService {

    /** 第三方认证渠道注册表 */
    private final ThirdPartyOAuth2ProviderRegistry providerRegistry;

    /** 第三方身份仓储 */
    private final OAuth2IdentityRepository identityRepository;

    /** 用户仓储 */
    private final UserRepository userRepository;

    /** 邮箱注册白名单规则 */
    private final EmailRegistrationPolicy emailRegistrationPolicy;

    /** 积分服务 */
    private final CreditService creditService;

    /** 邀请服务 */
    private final InvitationService invitationService;

    /** 响应式事务操作器 */
    private final TransactionalOperator transactionalOperator;

    /**
     * 查询本地用户已关联的第三方账号摘要列表。
     *
     * @param userId Long 本地用户ID
     * @return Mono<OAuth2Dtos.LinkedIdentityListResponse> 已关联第三方账号列表
     */
    public Mono<OAuth2Dtos.LinkedIdentityListResponse> listLinkedIdentities(Long userId) {
        return identityRepository.findBindingsByUserId(userId)
                .map(this::toLinkedIdentityInfo)
                .collectList()
                .map(OAuth2Dtos.LinkedIdentityListResponse::new);
    }

    /**
     * 解除本地用户在指定第三方渠道上的关联关系。
     * <p>
     * 仅当用户仍保留至少一种其他可用登录方式（其他已关联渠道、已设置本地密码或可登录的真实邮箱）时允许解绑。
     *
     * @param userId Long 本地用户ID
     * @param rawProviderId String 第三方渠道标识
     * @return Mono<Void> 解除完成信号
     */
    public Mono<Void> unlinkIdentity(Long userId, String rawProviderId) {
        String providerId = rawProviderId == null ? "" : rawProviderId.trim();
        if (!StringUtils.hasText(providerId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.signInProviderIsRequired")));
        }
        return Mono.zip(
                        userRepository.findById(userId)
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound")))),
                        identityRepository.findBindingsByUserId(userId).collectList())
                .flatMap(tuple -> {
                    User user = tuple.getT1();
                    java.util.List<UserIdentityBinding> bindings = tuple.getT2();
                    boolean linked = bindings.stream().anyMatch(binding -> providerId.equals(binding.getProvider()));
                    if (!linked) {
                        return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.linkedIdentityNotFound")));
                    }
                    boolean hasOtherBindings = bindings.stream().anyMatch(binding -> !providerId.equals(binding.getProvider()));
                    boolean hasLocalPassword = StringUtils.hasText(user.getPassword());
                    boolean hasRealEmail = StringUtils.hasText(user.getEmail()) && !UserService.requiresEmailBinding(user.getEmail());
                    if (!hasOtherBindings && !hasLocalPassword && !hasRealEmail) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.cannotUnlinkOnlySignInMethod")));
                    }
                    return identityRepository.deleteBinding(userId, providerId)
                            .flatMap(deleted -> deleted == 0
                                    ? Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.linkedIdentityNotFound")))
                                    : Mono.<Void>empty())
                            .doOnSuccess(ignored -> log.info("用户解除第三方账号关联: userId={}, provider={}", userId, providerId));
                });
    }

    /**
     * 将第三方身份绑定记录转换为脱敏展示摘要。
     *
     * @param binding UserIdentityBinding 第三方身份绑定记录
     * @return OAuth2Dtos.LinkedIdentityInfo 第三方账号展示摘要
     */
    private OAuth2Dtos.LinkedIdentityInfo toLinkedIdentityInfo(UserIdentityBinding binding) {
        String providerId = binding.getProvider();
        String displayName = providerRegistry.find(providerId)
                .map(ThirdPartyOAuth2Provider::displayName)
                .or(() -> OAuth2ProviderCatalog.find(providerId).map(OAuth2ProviderCatalog.ProviderDefinition::displayName))
                .orElse(providerId);
        String nickname = binding.getProviderNickname() == null ? "" : binding.getProviderNickname();
        String avatar = binding.getProviderAvatar() == null ? "" : binding.getProviderAvatar();
        String linkedAt = binding.getCreatedAt() == null ? "" : binding.getCreatedAt().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        return new OAuth2Dtos.LinkedIdentityInfo(providerId, displayName, nickname, avatar, linkedAt);
    }

    /**
     * 校验第三方身份并解析本地用户。
     *
     * @param providerId String 第三方认证渠道标识
     * @param oauth2User OAuth2User 第三方用户
     * @return Mono<User> 已绑定或新创建的本地用户
     */
    public Mono<User> authenticate(String providerId, OAuth2User oauth2User) {
        return authenticate(providerId, oauth2User, null);
    }

    /**
     * 校验第三方身份并解析本地用户，可在首次创建本地用户时记录邀请关系。
     *
     * @param providerId 第三方认证渠道标识
     * @param oauth2User 第三方用户
     * @param inviterUserId 可选邀请人用户ID
     * @return 已绑定或新创建的本地用户
     */
    public Mono<User> authenticate(String providerId, OAuth2User oauth2User, Long inviterUserId) {
        return authenticateOrRequireEmailBind(providerId, oauth2User, inviterUserId)
                .flatMap(outcome -> outcome.user() != null
                        ? Mono.just(outcome.user())
                        : Mono.error(new OAuth2LoginException("emailUnavailable", "第三方平台未返回可用邮箱")));
    }

    /**
     * 校验第三方身份并解析本地用户；若渠道未返回邮箱且尚未绑定本地用户，则返回待绑定邮箱上下文。
     *
     * @param providerId 第三方认证渠道标识
     * @param oauth2User 第三方用户
     * @param inviterUserId 可选邀请人用户ID
     * @return 认证结果（已登录本地用户或待绑定邮箱上下文）
     */
    public Mono<AuthenticationOutcome> authenticateOrRequireEmailBind(String providerId, OAuth2User oauth2User, Long inviterUserId) {
        return Mono.defer(() -> {
            ThirdPartyOAuth2Provider provider = providerRegistry.requireEnabled(providerId);
            ThirdPartyUserIdentity identity = provider.resolveIdentity(oauth2User);
            return identityRepository.findBinding(identity.providerId(), identity.providerUserId())
                    .flatMap(binding -> identityRepository.updateBindingProfile(binding.getId(), identity)
                            .then(userRepository.findById(binding.getUserId())
                                    .switchIfEmpty(Mono.error(new OAuth2LoginException("accountUnavailable", "第三方身份绑定的本地用户不存在")))))
                    .flatMap(this::validateUserStatus)
                    .doOnNext(user -> log.info("第三方账号认证成功: provider={}, userId={}", identity.providerId(), user.getId()))
                    .map(AuthenticationOutcome::authenticated)
                    .switchIfEmpty(Mono.defer(() -> {
                        if (!StringUtils.hasText(identity.email())) {
                            OAuth2PendingBindService.PendingBindContext pendingContext = new OAuth2PendingBindService.PendingBindContext(
                                    identity.providerId(),
                                    provider.displayName(),
                                    identity.providerUserId(),
                                    identity.nickname(),
                                    identity.avatar(),
                                    inviterUserId);
                            log.info("第三方首次登录未返回邮箱，进入邮箱绑定流程: provider={}", identity.providerId());
                            return Mono.just(AuthenticationOutcome.pendingEmailBind(pendingContext));
                        }
                        return createOrBindUser(identity, inviterUserId)
                                .flatMap(this::validateUserStatus)
                                .doOnNext(user -> log.info("第三方账号认证成功: provider={}, userId={}", identity.providerId(), user.getId()))
                                .map(AuthenticationOutcome::authenticated);
                    }));
        });
    }

    /**
     * 在用户完成邮箱验证码校验后，绑定已有本地账号或创建新账号并登录。
     *
     * @param context 待绑定第三方身份上下文
     * @param normalizedEmail 已验证并规范化的邮箱
     * @return 本地用户
     */
    public Mono<User> bindUserWithVerifiedEmail(OAuth2PendingBindService.PendingBindContext context, String normalizedEmail) {
        ThirdPartyUserIdentity identity = new ThirdPartyUserIdentity(
                context.providerId(),
                context.providerUserId(),
                normalizedEmail,
                context.nickname(),
                context.avatar());
        return identityRepository.findBinding(identity.providerId(), identity.providerUserId())
                .flatMap(binding -> identityRepository.updateBindingProfile(binding.getId(), identity)
                        .then(userRepository.findById(binding.getUserId())
                                .switchIfEmpty(Mono.error(new OAuth2LoginException("accountUnavailable", "第三方身份绑定的本地用户不存在")))))
                .switchIfEmpty(Mono.defer(() -> createOrBindUser(identity, context.inviterUserId())))
                .flatMap(this::validateUserStatus)
                .doOnNext(user -> log.info("第三方邮箱验证绑定并登录成功: provider={}, userId={}", identity.providerId(), user.getId()))
                .onErrorMap(OAuth2LoginException.class, exception -> new BusinessException(ErrorCode.BUSINESS_ERROR, exception.getMessage()));
    }

    /**
     * 第三方认证阶段结果。
     *
     * @param user 已认证的本地用户（需要绑定邮箱时为空）
     * @param pendingBind 待绑定邮箱上下文（已完成认证时为空）
     */
    public record AuthenticationOutcome(User user, OAuth2PendingBindService.PendingBindContext pendingBind) {

        /**
         * 构造已完成认证的结果。
         *
         * @param user 本地用户
         * @return 认证结果
         */
        public static AuthenticationOutcome authenticated(User user) {
            return new AuthenticationOutcome(user, null);
        }

        /**
         * 构造需要补充邮箱验证绑定的结果。
         *
         * @param pendingBind 待绑定邮箱上下文
         * @return 认证结果
         */
        public static AuthenticationOutcome pendingEmailBind(OAuth2PendingBindService.PendingBindContext pendingBind) {
            return new AuthenticationOutcome(null, pendingBind);
        }
    }

    /**
     * 按可信邮箱创建或绑定本地用户。
     *
     * @param identity ThirdPartyUserIdentity 第三方用户身份
     * @param inviterUserId 可选邀请人用户ID
     * @return Mono<User> 本地用户
     */
    private Mono<User> createOrBindUser(ThirdPartyUserIdentity identity, Long inviterUserId) {
        // 用户解析和身份写入必须处于同一事务，避免只创建用户但未建立身份绑定。
        return userRepository.findByEmail(identity.email())
                .map(user -> new OAuth2IdentityRepository.ResolvedOAuthUser(user, false))
                .switchIfEmpty(Mono.defer(() -> {
                    // 已有邮箱只绑定身份；新账号在写库和发放积分前校验注册资格。
                    if (!emailRegistrationPolicy.isAllowed(identity.email())) {
                        log.info("第三方首次注册被白名单拒绝: provider={}, email={}", identity.providerId(), identity.email());
                        return Mono.error(new OAuth2LoginException("emailSuffixNotAllowed", "该邮箱后缀暂不支持注册，请使用允许的邮箱"));
                    }
                    return identityRepository.resolveUserByTrustedEmail(identity, invitationService.generateInvitationCode(), inviterUserId);
                }))
                .flatMap(resolvedUser -> (resolvedUser.created()
                        ? creditService.initializeAccount(resolvedUser.user().getId())
                                .then(inviterUserId == null
                                        ? Mono.empty()
                                        : creditService.grantInvitationReward(inviterUserId, resolvedUser.user().getId()))
                        : Mono.<Void>empty())
                        .thenReturn(resolvedUser.user()))
                .flatMap(candidateUser -> identityRepository.upsertBinding(candidateUser.getId(), identity)
                        .flatMap(authoritativeUserId -> authoritativeUserId.equals(candidateUser.getId())
                                ? Mono.just(candidateUser)
                                : userRepository.findById(authoritativeUserId)
                                        .switchIfEmpty(Mono.error(new OAuth2LoginException("accountUnavailable", "第三方身份绑定的本地用户不存在")))))
                .as(transactionalOperator::transactional)
                .onErrorMap(DuplicateKeyException.class, exception -> new OAuth2LoginException("accountAlreadyBound", "当前本地账号已经绑定其他同渠道身份"));
    }

    /**
     * 校验本地用户状态。
     *
     * @param user User 本地用户
     * @return Mono<User> 状态正常的本地用户
     */
    private Mono<User> validateUserStatus(User user) {
        if (user.getStatus() == null || user.getStatus() != UserService.STATUS_NORMAL) {
            return Mono.error(new OAuth2LoginException("accountDisabled", "本地账号已被禁用"));
        }
        if (user.getId() == null) {
            return Mono.error(new OAuth2LoginException("accountUnavailable", "本地用户信息不完整"));
        }
        return Mono.just(user);
    }
}
