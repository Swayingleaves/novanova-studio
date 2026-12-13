package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import lombok.RequiredArgsConstructor;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * OAuth2 首次登录待绑定邮箱上下文服务。
 * <p>
 * 针对不返回邮箱的第三方平台（如抖音），在 Redis 中短期保存授权成功后的身份摘要，
 * 供用户在回调页完成邮箱验证码校验后创建或绑定本地账号。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:35
 */
@Service
@RequiredArgsConstructor
public class OAuth2PendingBindService {

    /** Redis键前缀 */
    private static final String REDIS_KEY_PREFIX = "novanova:oauth2:pendingBind:";

    /** 待绑定令牌有效期 */
    private static final Duration PENDING_BIND_EXPIRE_DURATION = Duration.ofMinutes(10);

    /** 随机令牌字节数 */
    private static final int TOKEN_RANDOM_BYTES = 32;

    /** 安全随机数生成器 */
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    /** Redis字符串模板 */
    private final ReactiveStringRedisTemplate redisTemplate;

    /**
     * 生成待绑定令牌并保存第三方身份上下文。
     *
     * @param context PendingBindContext 待绑定第三方身份上下文
     * @return Mono<String> 只返回给前端的一次性待绑定令牌
     */
    public Mono<String> create(PendingBindContext context) {
        byte[] randomBytes = new byte[TOKEN_RANDOM_BYTES];
        SECURE_RANDOM.nextBytes(randomBytes);
        String bindToken = Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);
        return redisTemplate.opsForValue()
                .set(redisKey(bindToken), JSON.toJSONString(context), PENDING_BIND_EXPIRE_DURATION)
                .flatMap(saved -> saved
                        ? Mono.just(bindToken)
                        : Mono.error(new IllegalStateException("OAuth2待绑定上下文保存失败")));
    }

    /**
     * 读取但不消费待绑定上下文（用于页面回显或验证码发送前校验）。
     *
     * @param bindToken String 待绑定令牌
     * @return Mono<PendingBindContext> 待绑定第三方身份上下文
     * @throws BusinessException 令牌为空、过期或无效时抛出
     */
    public Mono<PendingBindContext> peek(String bindToken) {
        if (!StringUtils.hasText(bindToken)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.oAuthPendingBindTokenIsRequired")));
        }
        return redisTemplate.opsForValue()
                .get(redisKey(bindToken.trim()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.oAuthPendingBindExpiredOrUsed"))))
                .map(this::parseContext);
    }

    /**
     * 原子读取并删除待绑定上下文。
     *
     * @param bindToken String 待绑定令牌
     * @return Mono<PendingBindContext> 待绑定第三方身份上下文
     * @throws BusinessException 令牌为空、过期、已消费或无效时抛出
     */
    public Mono<PendingBindContext> consume(String bindToken) {
        if (!StringUtils.hasText(bindToken)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.oAuthPendingBindTokenIsRequired")));
        }
        return redisTemplate.opsForValue()
                .getAndDelete(redisKey(bindToken.trim()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.oAuthPendingBindExpiredOrUsed"))))
                .map(this::parseContext);
    }

    /**
     * 解析 Redis 中的待绑定上下文 JSON。
     *
     * @param json String 上下文 JSON
     * @return PendingBindContext 待绑定上下文
     */
    private PendingBindContext parseContext(String json) {
        PendingBindContext context;
        try {
            context = JSON.parseObject(json, PendingBindContext.class);
        } catch (RuntimeException exception) {
            throw new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.oAuthPendingBindInvalid"));
        }
        if (context == null || !StringUtils.hasText(context.providerId()) || !StringUtils.hasText(context.providerUserId())) {
            throw new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.oAuthPendingBindInvalid"));
        }
        return context;
    }

    /**
     * 构造仅保存令牌哈希的 Redis 键。
     *
     * @param bindToken String 待绑定令牌
     * @return String Redis 键
     */
    private String redisKey(String bindToken) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bindToken.getBytes(StandardCharsets.UTF_8));
            return REDIS_KEY_PREFIX + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("当前Java环境不支持SHA-256", exception);
        }
    }

    /**
     * Redis 中暂存的待绑定第三方身份上下文。
     *
     * @param providerId 第三方登录渠道标识
     * @param displayName 第三方登录渠道展示名称
     * @param providerUserId 第三方平台用户唯一标识
     * @param nickname 第三方昵称
     * @param avatar 第三方头像地址
     * @param inviterUserId 可选邀请人用户 ID
     */
    public record PendingBindContext(String providerId,
                                     String displayName,
                                     String providerUserId,
                                     String nickname,
                                     String avatar,
                                     Long inviterUserId) {
    }
}
