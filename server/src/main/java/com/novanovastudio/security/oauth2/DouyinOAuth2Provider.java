package com.novanovastudio.security.oauth2;

import com.novanovastudio.service.OAuthProviderConfigService;
import java.net.URI;
import lombok.RequiredArgsConstructor;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 抖音网页应用 OAuth2 登录渠道实现。
 * <p>
 * 抖音网页应用仅使用 {@code user_info} 授权范围且不返回用户邮箱，首次登录时在业务层引导用户验证并绑定邮箱。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:30
 */
@Component
@RequiredArgsConstructor
public class DouyinOAuth2Provider implements ThirdPartyOAuth2Provider {

    /** 渠道唯一标识 */
    public static final String PROVIDER_ID = "douyin";

    /** 抖音网页应用授权端点 */
    public static final String AUTHORIZATION_URI = "https://open.douyin.com/platform/oauth/connect";

    /** 抖音令牌端点 */
    public static final String TOKEN_URI = "https://open.douyin.com/oauth/access_token/";

    /** 抖音用户信息端点 */
    public static final String USER_INFO_URI = "https://open.douyin.com/oauth/userinfo/";

    /** 抖音默认授权范围 */
    public static final String SCOPE_USER_INFO = "user_info";

    /** OAuth2回调路径 */
    private static final String CALLBACK_PATH = OAuth2ProviderCatalog.DOUYIN.callbackPath();

    /** 第三方用户标识最大长度 */
    private static final int MAX_PROVIDER_USER_ID_LENGTH = 128;

    /** 本地昵称最大长度 */
    private static final int MAX_NICKNAME_LENGTH = 50;

    /** 头像地址最大长度 */
    private static final int MAX_AVATAR_LENGTH = 1024;

    /** 默认昵称 */
    private static final String DEFAULT_NICKNAME = "抖音用户";

    /** OAuth2登录渠道配置服务 */
    private final OAuthProviderConfigService providerConfigService;

    /**
     * 获取渠道唯一标识。
     *
     * @return String douyin
     */
    @Override
    public String providerId() {
        return PROVIDER_ID;
    }

    /**
     * 获取渠道展示名称。
     *
     * @return String 抖音
     */
    @Override
    public String displayName() {
        return OAuth2ProviderCatalog.DOUYIN.displayName();
    }

    /**
     * 判断抖音认证是否启用。
     *
     * @return boolean 是否启用
     */
    @Override
    public boolean enabled() {
        return providerConfigService.find(PROVIDER_ID).map(ThirdPartyOAuth2Configuration::enabled).orElse(false);
    }

    /**
     * 创建抖音 OAuth2 客户端注册信息。
     *
     * @return ClientRegistration 抖音客户端注册信息
     * @throws IllegalStateException 启用后缺少必要配置或回调地址非法时抛出
     */
    @Override
    public ClientRegistration clientRegistration() {
        ThirdPartyOAuth2Configuration configuration = providerConfigService.find(PROVIDER_ID)
                .orElseThrow(() -> new IllegalStateException("抖音登录未在管理后台完成配置"));
        requireConfiguration(configuration.clientId(), "Client Key");
        requireConfiguration(configuration.clientSecret(), "Client Secret");
        requireConfiguration(configuration.redirectUri(), "回调地址");
        return ClientRegistration.withRegistrationId(PROVIDER_ID)
                .clientId(configuration.clientId().trim())
                .clientSecret(configuration.clientSecret().trim())
                .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_POST)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri(validatedRedirectUri(configuration.redirectUri()))
                .scope(SCOPE_USER_INFO)
                .authorizationUri(AUTHORIZATION_URI)
                .tokenUri(TOKEN_URI)
                .userInfoUri(USER_INFO_URI)
                .userNameAttributeName("union_id")
                .clientName(displayName())
                .build();
    }

    /**
     * 提取抖音用户基础身份资料，使用 union_id 作为唯一标识。
     * <p>
     * 抖音不返回邮箱，返回空邮箱标识交由登录编排服务判断：已绑定用户直接登录，首次登录用户进入邮箱验证绑定流程。
     *
     * @param user OAuth2User 抖音用户信息
     * @return ThirdPartyUserIdentity 标准化第三方用户身份
     * @throws OAuth2LoginException union_id 缺失或头像字段超出长度限制时抛出
     */
    @Override
    public ThirdPartyUserIdentity resolveIdentity(OAuth2User user) {
        String unionId = claim(user, "union_id");
        if (!StringUtils.hasText(unionId)) {
            throw new OAuth2LoginException("providerIdentityUnavailable", "抖音用户标识(union_id)缺失");
        }
        if (unionId.length() > MAX_PROVIDER_USER_ID_LENGTH) {
            throw new OAuth2LoginException("providerProfileInvalid", "抖音用户标识长度超过系统限制");
        }
        String rawNickname = claim(user, "nickname");
        String nickname = StringUtils.hasText(rawNickname) ? truncate(rawNickname, MAX_NICKNAME_LENGTH) : DEFAULT_NICKNAME;
        String avatar = claim(user, "avatar");
        if (avatar.length() > MAX_AVATAR_LENGTH) {
            throw new OAuth2LoginException("providerProfileInvalid", "抖音头像地址长度超过系统限制");
        }
        return new ThirdPartyUserIdentity(providerId(), unionId, "", nickname, avatar);
    }

    /**
     * 校验必要配置。
     *
     * @param value String 配置值
     * @param fieldName String 配置项名称
     * @throws IllegalStateException 配置为空时抛出
     */
    private void requireConfiguration(String value, String fieldName) {
        if (!StringUtils.hasText(value)) {
            throw new IllegalStateException("抖音登录已启用，但管理后台未配置" + fieldName);
        }
    }

    /**
     * 校验OAuth2回调地址格式和固定路径。
     *
     * @param value String OAuth2回调地址
     * @return String 校验通过的OAuth2回调地址
     * @throws IllegalStateException 回调地址不是合法同域入口时抛出
     */
    private String validatedRedirectUri(String value) {
        URI redirectUri;
        try {
            redirectUri = URI.create(value.trim());
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException("抖音登录回调地址不是合法地址", exception);
        }
        boolean supportedScheme = "https".equalsIgnoreCase(redirectUri.getScheme()) || "http".equalsIgnoreCase(redirectUri.getScheme());
        if (!supportedScheme || !StringUtils.hasText(redirectUri.getHost()) || !CALLBACK_PATH.equals(redirectUri.getPath())
                || redirectUri.getQuery() != null || redirectUri.getFragment() != null) {
            throw new IllegalStateException("抖音登录回调地址必须是绝对HTTP地址且路径为" + CALLBACK_PATH);
        }
        return redirectUri.toString();
    }

    /**
     * 读取字符串用户声明。
     *
     * @param user OAuth2User 第三方用户
     * @param claimName String 声明名称
     * @return String 字符串声明，不存在时返回空字符串
     */
    private String claim(OAuth2User user, String claimName) {
        Object value = user.getAttributes().get(claimName);
        return value instanceof String stringValue ? stringValue.trim() : "";
    }

    /**
     * 按最大长度截断文本，避免超长昵称阻塞第三方登录。
     *
     * @param value String 原始文本
     * @param maxLength int 最大长度
     * @return String 截断后的文本
     */
    private String truncate(String value, int maxLength) {
        return value.length() <= maxLength ? value : value.substring(0, maxLength);
    }
}
