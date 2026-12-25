package com.novanovastudio.security;

import com.novanovastudio.common.SystemMessage;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

/**
 * @title        AdminGuard.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式管理员权限校验
 * @createTime   2026-06-24 18:30:00
 */
@Component
@RequiredArgsConstructor
public class AdminGuard {

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /**
     * 要求当前用户是平台管理员（团队 ID 为 0 且角色为 admin），供各平台级配置服务共用
     *
     * @param currentUserProvider CurrentUserProvider 当前用户提供器
     * @param message SystemMessage 校验失败时的多语言提示
     * @return Mono&lt;CurrentUser&gt; 当前平台管理员用户
     */
    public static Mono<CurrentUser> requirePlatformAdministrator(CurrentUserProvider currentUserProvider, SystemMessage message) {
        return requirePlatformAdministrator(currentUserProvider, () -> new BusinessException(ErrorCode.PERMISSION_DENIED, message));
    }

    /**
     * 要求当前用户是平台管理员，校验失败时使用纯文本提示
     *
     * @param currentUserProvider CurrentUserProvider 当前用户提供器
     * @param message String 校验失败时的提示
     * @return Mono&lt;CurrentUser&gt; 当前平台管理员用户
     */
    public static Mono<CurrentUser> requirePlatformAdministrator(CurrentUserProvider currentUserProvider, String message) {
        return requirePlatformAdministrator(currentUserProvider, () -> new BusinessException(ErrorCode.PERMISSION_DENIED, message));
    }

    private static Mono<CurrentUser> requirePlatformAdministrator(CurrentUserProvider currentUserProvider,
                                                                  Supplier<BusinessException> denied) {
        return currentUserProvider.currentUser().flatMap(user -> TeamScope.current()
                .filter(scope -> scope.teamId() == 0 && "admin".equals(user.role()))
                .switchIfEmpty(Mono.error(denied))
                .thenReturn(user));
    }

    /**
     * 要求当前用户是管理员
     *
     * @return Mono<CurrentUser> 当前管理员用户
     */
    public Mono<CurrentUser> requireAdmin() {
        // 从Reactor上下文读取当前用户，并校验角色为管理员。
        return currentUserProvider.currentUser().flatMap(currentUser -> TeamScope.current().flatMap(scope -> {
            if (scope.teamId() > 0 ? !"administrator".equals(scope.memberRole()) : !"admin".equals(currentUser.role())) {
                return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, SystemMessage.of("business.permissionDenied")));
            }
            return Mono.just(currentUser);
        }));
    }
}
