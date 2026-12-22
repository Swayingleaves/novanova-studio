package com.novanovastudio.service;

import com.novanovastudio.common.SystemEmailTemplate;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.AccountIdentifier;
import com.novanovastudio.security.TeamScope;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.config.PlatformJavaMailSender;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.CreditDtos;
import com.novanovastudio.dto.UserDtos;
import com.novanovastudio.entity.EmailVerificationCode;
import com.novanovastudio.entity.PasswordResetToken;
import com.novanovastudio.entity.User;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.PasswordLoginLockService;
import com.novanovastudio.security.TokenService;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.AiTaskEventPublisher;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Locale;
import java.util.Base64;
import java.util.HexFormat;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        UserService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式用户体系业务服务
 * @createTime   2026-06-24 18:30:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class UserService {

    /** 普通用户角色 */
    public static final String ROLE_USER = "user";

    /** 管理员角色 */
    public static final String ROLE_ADMIN = "admin";

    /** 正常状态 */
    public static final int STATUS_NORMAL = 1;

    /** 禁用状态 */
    public static final int STATUS_DISABLED = 0;

    /** 注册验证码用途 */
    private static final String CODE_PURPOSE_REGISTER = "register";

    /** 绑定邮箱验证码用途 */
    private static final String CODE_PURPOSE_BIND_EMAIL = "bind_email";

    /** 第三方首次登录绑定邮箱验证码用途 */
    private static final String CODE_PURPOSE_OAUTH_BIND_EMAIL = "oauth_bind_email";

    /** 邮箱最大长度 */
    private static final int MAX_EMAIL_LENGTH = 100;

    /** LINUX DO 不可收信的隐私中转邮箱后缀 */
    private static final String LINUX_DO_PRIVATE_RELAY_SUFFIX = "@privaterelay.linux.do";

    /** Bearer Token类型 */
    private static final String TOKEN_TYPE_BEARER = "Bearer";

    /** 密码最小长度 */
    private static final int MIN_PASSWORD_LENGTH = 8;

    /** 邮箱验证码过期分钟数 */
    private static final int EMAIL_CODE_EXPIRE_MINUTES = 10;

    /** 密码重置链接过期分钟数 */
    private static final int PASSWORD_RESET_TOKEN_EXPIRE_MINUTES = 15;

    /** 密码重置令牌随机字节数 */
    private static final int PASSWORD_RESET_TOKEN_RANDOM_BYTES = 32;

    /** 用户统计业务时区 */
    private static final ZoneId USER_STATISTICS_TIME_ZONE = ZoneId.of("Asia/Shanghai");

    /** 用户趋势默认统计天数，含结束日期当天 */
    private static final int DEFAULT_USER_TREND_DAYS = 30;

    /** 用户趋势单次最大统计天数，避免一次查询过大区间 */
    private static final int MAX_USER_TREND_DAYS = 366;

    /** 安全随机数 */
    private static final SecureRandom secureRandom = new SecureRandom();

    /** 用户仓储 */
    private final UserRepository userRepository;

    /** 密码编码器 */
    private final PasswordEncoder passwordEncoder;

    /** Token服务 */
    private final TokenService tokenService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 私有存储桶读地址签发 */
    private final MediaAccessService mediaAccessService;

    /** 密码登录锁定服务 */
    private final PasswordLoginLockService passwordLoginLockService;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 邮箱注册白名单规则 */
    private final EmailRegistrationPolicy emailRegistrationPolicy;

    /** 邮件发送器 */
    private final JavaMailSender mailSender;

    /** 积分服务 */
    private final CreditService creditService;

    /** 邀请服务 */
    private final InvitationService invitationService;

    /** 用户实时事件发布器 */
    private final AiTaskEventPublisher eventPublisher;

    /** 响应式事务操作器 */
    private final TransactionalOperator transactionalOperator;

    /** 在线用户统计服务 */
    private final OnlineUserService onlineUserService;

    /** 平台站点配置服务 */
    private final SiteSettingsService siteSettingsService;

    /** 第三方账号关联信息 */
    private final ThirdPartyAuthenticationService thirdPartyAuthenticationService;

    /**
     * 初始化管理员账号
     */
    @EventListener(ApplicationReadyEvent.class)
    public void ensureInitialAdmin() {
        // 应用完全启动并完成Flyway迁移后，再执行管理员初始化。
        String initialEmail = properties.getAdmin().getInitialEmail();
        String initialPassword = properties.getAdmin().getInitialPassword();
        if (!StringUtils.hasText(initialEmail) || !StringUtils.hasText(initialPassword)) {
            log.warn("未配置初始管理员邮箱或密码，跳过初始管理员创建");
            return;
        }
        String email = normalizeEmail(initialEmail);
        validatePassword(initialPassword);
        // 初始化逻辑只允许原子创建，不会在后续启动时覆盖既有账号。
        Mono.defer(() -> {
                    User user = new User();
                    user.setUsername(email);
                    user.setPassword(passwordEncoder.encode(initialPassword));
                    user.setEmail(email);
                    user.setNickname(firstNonEmpty(properties.getAdmin().getInitialNickname(), emailName(email)));
                    user.setRole(ROLE_ADMIN);
                    user.setStatus(STATUS_NORMAL);
                    user.setInvitationCode(invitationService.generateInvitationCode());
                    user.setRegisteredAt(OffsetDateTime.now(ZoneOffset.UTC));
                    return userRepository.createInitialAdminIfAbsent(user)
                            .flatMap(userId -> creditService.initializeAccount(userId).thenReturn(true))
                            .defaultIfEmpty(false)
                            .as(transactionalOperator::transactional);
                })
                .doOnSuccess(created -> log.info("初始管理员初始化完成: email={}, created={}", email, created))
                .doOnError(exception -> log.error("初始化管理员账号失败: email={}", email, exception))
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe(
                        ignored -> {
                        },
                        exception -> log.error("管理员初始化订阅执行失败: email={}", email, exception)
                );
    }

    /**
     * 发送邮箱验证码
     *
     * @param request SendEmailCodeRequest 请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> sendEmailCode(UserDtos.SendEmailCodeRequest request) {
        // 标准化并校验邮箱，避免同一邮箱大小写重复注册。
        String email = normalizeEmail(request.email());
        emailRegistrationPolicy.validate(email);
        log.info("发送邮箱验证码: email={}, purpose={}", email, CODE_PURPOSE_REGISTER);
        return userRepository.findByEmail(email)
                .flatMap(existing -> Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered"))))
                .switchIfEmpty(Mono.defer(() -> {
                    String code = randomNumericCode();
                    return encodePassword(code)
                            .flatMap(codeHash -> {
                                EmailVerificationCode record = new EmailVerificationCode();
                                record.setEmail(email);
                                record.setCodeHash(codeHash);
                                record.setPurpose(CODE_PURPOSE_REGISTER);
                                record.setSendCount(1);
                                record.setStatus(0);
                                record.setExpiresAt(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(EMAIL_CODE_EXPIRE_MINUTES));
                                return userRepository.createEmailCode(record)
                                        .flatMap(codeId -> sendEmailVerificationCode(email, code)
                                                .onErrorResume(exception -> userRepository.markEmailCodeUsed(codeId)
                                                        .then(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.failedToSendVerificationCode", exception.getMessage()))))));
                            });
                }))
                .then();
    }

    /**
     * 使用邮箱验证码注册
     *
     * @param request RegisterRequest 注册请求
     * @return Mono<AuthResponse> 登录响应
     */
    public Mono<UserDtos.AuthResponse> register(UserDtos.RegisterRequest request) {
        // 注册前统一校验邮箱、密码和邮箱占用状态。
        String email = normalizeEmail(request.email());
        emailRegistrationPolicy.validate(email);
        // 合并登录注册后，用户可能先填了用户名再补邮箱，注册沿用该用户名；未填时与过去一致使用邮箱。
        String username = request.username() == null || request.username().isBlank() ? email : AccountIdentifier.username(request.username());
        log.info("用户注册: email={}, username={}", email, username);
        validatePassword(request.password());
        return invitationService.resolveInviterUserId(request.invitationCode())
                .map(Optional::of)
                .defaultIfEmpty(Optional.empty())
                .flatMap(inviterUserId -> userRepository.findByEmail(email)
                .flatMap(existing -> Mono.<UserDtos.AuthResponse>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered"))))
                .switchIfEmpty(Mono.defer(() -> rejectTakenUsername(username, email)))
                .switchIfEmpty(userRepository.latestValidEmailCode(email, CODE_PURPOSE_REGISTER)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired"))))
                        .flatMap(codeRecord -> matchesPassword(request.code().trim(), codeRecord.getCodeHash())
                                .flatMap(matches -> {
                                    if (!matches) {
                                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired")));
                                    }
                                    return encodePassword(request.password())
                                            .flatMap(passwordHash -> {
                                                User user = new User();
                                                user.setUsername(username);
                                                user.setPassword(passwordHash);
                                                user.setEmail(email);
                                                user.setNickname(firstNonEmpty(request.nickname(), emailName(email)));
                                                user.setRole(ROLE_USER);
                                                user.setStatus(STATUS_NORMAL);
                                                user.setInvitationCode(invitationService.generateInvitationCode());
                                                user.setInvitedByUserId(inviterUserId.orElse(null));
                                                user.setRegisteredAt(OffsetDateTime.now(ZoneOffset.UTC));
                                                return userRepository.registerUserWithEmailCode(user, codeRecord.getId())
                                                        .flatMap(userId -> creditService.initializeAccount(userId)
                                                                .then(inviterUserId.map(inviterId -> creditService.grantInvitationReward(inviterId, userId)).orElseGet(Mono::empty))
                                                                .then(userRepository.findById(userId)))
                                                        .as(transactionalOperator::transactional)
                                                        .flatMap(this::buildAuthResponse);
                                            });
                                }))));
    }

    /**
     * 用户名已被占用时阻止注册。
     * <p>
     * 沿用邮箱作为用户名时直接跳过：邮箱占用已由调用方的邮箱检查覆盖，重复查询没有意义。
     *
     * @param username String 注册用户名
     * @param email String 注册邮箱
     * @return Mono<AuthResponse> 被占用时返回业务错误，可用时为空
     */
    private Mono<UserDtos.AuthResponse> rejectTakenUsername(String username, String email) {
        if (username.equals(email)) {
            return Mono.empty();
        }
        return userRepository.findByUsername(username)
                .flatMap(existing -> Mono.<UserDtos.AuthResponse>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.accountAlreadyExists"))));
    }

    /**
     * 用户名或邮箱密码登录
     *
     * @param request LoginRequest 登录请求
     * @return Mono<AuthResponse> 登录响应
     */
    public Mono<UserDtos.AuthResponse> login(UserDtos.LoginRequest request) {
        // 账号类型在查询前确定，密码错误后不尝试另一种标识。
        AccountIdentifier account = AccountIdentifier.parse(request.account());
        log.info("用户登录: account={}", account.value());
        // 登录与注册已合并为同一入口：账号不存在时返回独立提示，前端据此引导补邮箱注册；密码错误仍与原来一致。
        return findAccount(account)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.accountNotFound"))))
                .flatMap(user -> passwordLoginLockService.remainingLockDuration(user.getId())
                        .flatMap(duration -> Mono.<UserDtos.AuthResponse>error(passwordLockException(duration)))
                        .switchIfEmpty(matchesPassword(request.password(), user.getPassword()).flatMap(matches -> {
                    if (!matches) {
                            return passwordLoginLockService.recordFailure(user.getId())
                                    .flatMap(lockState -> Mono.<UserDtos.AuthResponse>error(passwordFailureException(lockState)));
                    }
                    return passwordLoginLockService.clear(user.getId()).then(completeLogin(user));
                        })));
    }

    /**
     * 请求发送密码重置邮件。
     * <p>
     * 无论邮箱是否存在或账号是否可用，均保持成功响应，避免泄露账号状态。
     *
     * @param request RequestPasswordResetRequest 重置邮件请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> requestPasswordReset(UserDtos.RequestPasswordResetRequest request) {
        return Mono.defer(() -> {
            String email = normalizeEmail(request.email());
            log.info("请求发送密码重置邮件: email={}", email);
            validateFrontendBaseUrl();
            return userRepository.findByEmail(email)
                    .filter(this::isNormalUser)
                    .flatMap(this::createPasswordResetToken)
                    .then();
        });
    }

    /**
     * 使用密码重置链接设置新密码。
     *
     * @param request ResetPasswordRequest 重置密码请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> resetPassword(UserDtos.ResetPasswordRequest request) {
        return Mono.defer(() -> {
            validatePassword(request.newPassword());
            String tokenHash = passwordResetTokenHash(request.token().trim());
            return userRepository.findActivePasswordResetToken(tokenHash)
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.resetLinkExpiredOrAlreadyUsed"))))
                    .flatMap(resetToken -> userRepository.findById(resetToken.getUserId())
                            .filter(this::isNormalUser)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.resetLinkExpiredOrAlreadyUsed"))))
                            .flatMap(user -> encodePassword(request.newPassword())
                                    .flatMap(encodedPassword -> userRepository.consumePasswordResetToken(tokenHash)
                                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.resetLinkExpiredOrAlreadyUsed"))))
                                            .flatMap(userId -> userRepository.updatePasswordAfterReset(userId, encodedPassword))
                                            .thenReturn(user))))
                    .as(transactionalOperator::transactional)
                    .flatMap(user -> passwordLoginLockService.clear(user.getId())
                            .doOnSuccess(ignored -> log.info("用户密码重置成功: userId={}", user.getId())));
        });
    }

    /**
     * 使用本地用户ID完成登录。
     *
     * @param userId Long 本地用户ID
     * @return Mono<AuthResponse> 登录响应
     */
    public Mono<UserDtos.AuthResponse> loginByUserId(Long userId) {
        return userRepository.findById(userId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                .flatMap(this::completeLogin);
    }

    /**
     * 查询当前用户信息
     *
     * @return Mono<UserProfile> 用户信息
     */
    public Mono<UserDtos.UserProfile> userInfo() {
        // 从请求上下文读取当前用户ID，再查询数据库中的最新用户资料。
        return currentUserProvider.currentUserId()
                .flatMap(userRepository::findById)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                .flatMap(this::userProfile);
    }

    /**
     * 判断邮箱是否为不可收信的 LINUX DO 隐私中转邮箱（需强制引导绑定真实邮箱）。
     *
     * @param email String 用户邮箱
     * @return boolean 是否需要绑定真实邮箱
     */
    public static boolean requiresEmailBinding(String email) {
        return email != null && email.trim().toLowerCase(Locale.ROOT).endsWith(LINUX_DO_PRIVATE_RELAY_SUFFIX);
    }

    /**
     * 为第三方首次登录发送邮箱验证码。
     * <p>
     * 已有正常状态邮箱跳过白名单校验直接发码；新邮箱需先通过邮箱后缀白名单校验。
     *
     * @param rawEmail String 目标邮箱
     * @return Mono<Void> 发送完成信号
     */
    public Mono<Void> sendOAuthBindEmailCode(String rawEmail) {
        String email = normalizeBindEmail(rawEmail);
        log.info("发送第三方登录绑定邮箱验证码: email={}, purpose={}", email, CODE_PURPOSE_OAUTH_BIND_EMAIL);
        return userRepository.findByEmail(email)
                .map(Optional::of)
                .defaultIfEmpty(Optional.empty())
                .flatMap(existingUser -> {
                    if (existingUser.isPresent()) {
                        if (!isNormalUser(existingUser.get())) {
                            return Mono.<Void>error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.accountDisabled")));
                        }
                    } else {
                        emailRegistrationPolicy.validate(email);
                    }
                    return issueEmailVerificationCode(email, CODE_PURPOSE_OAUTH_BIND_EMAIL);
                });
    }

    /**
     * 校验第三方首次登录绑定邮箱的验证码并返回验证码记录 ID。
     *
     * @param rawEmail String 目标邮箱
     * @param rawCode String 用户输入的验证码
     * @return Mono<Long> 有效的验证码记录 ID
     */
    public Mono<Long> verifyOAuthBindEmailCode(String rawEmail, String rawCode) {
        String email = normalizeBindEmail(rawEmail);
        String code = rawCode == null ? "" : rawCode.trim();
        if (!StringUtils.hasText(code)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.emailCodeIsInvalidOrExpired")));
        }
        return userRepository.latestValidEmailCode(email, CODE_PURPOSE_OAUTH_BIND_EMAIL)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired"))))
                .flatMap(codeRecord -> matchesPassword(code, codeRecord.getCodeHash())
                        .flatMap(matches -> matches
                                ? Mono.just(codeRecord.getId())
                                : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired")))));
    }

    /**
     * 原子标记邮箱验证码已使用，防止同一验证码并发复用。
     *
     * @param codeId Long 验证码记录 ID
     * @return Mono<Void> 标记完成信号
     */
    public Mono<Void> markEmailCodeUsed(Long codeId) {
        return userRepository.markEmailCodeUsed(codeId)
                .flatMap(updated -> updated == 0
                        ? Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired")))
                        : Mono.empty());
    }

    /**
     * 规范化并校验可用于绑定的邮箱地址。
     *
     * @param rawEmail String 原始邮箱
     * @return String 标准化邮箱
     */
    public String normalizeBindEmail(String rawEmail) {
        String email = normalizeEmail(rawEmail);
        if (email.length() > MAX_EMAIL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidEmailAddress"));
        }
        if (requiresEmailBinding(email)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "请填写可正常收信的常用邮箱，不能使用隐私中转邮箱");
        }
        return email;
    }

    /**
     * 生成并发送指定用途的邮箱验证码。
     *
     * @param email String 标准化邮箱
     * @param purpose String 验证码用途
     * @return Mono<Void> 发送完成信号
     */
    private Mono<Void> issueEmailVerificationCode(String email, String purpose) {
        String code = randomNumericCode();
        return encodePassword(code)
                .flatMap(codeHash -> {
                    EmailVerificationCode record = new EmailVerificationCode();
                    record.setEmail(email);
                    record.setCodeHash(codeHash);
                    record.setPurpose(purpose);
                    record.setSendCount(1);
                    record.setStatus(0);
                    record.setExpiresAt(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(EMAIL_CODE_EXPIRE_MINUTES));
                    return userRepository.createEmailCode(record)
                            .flatMap(codeId -> sendEmailVerificationCode(email, code)
                                    .onErrorResume(exception -> userRepository.markEmailCodeUsed(codeId)
                                            .then(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.failedToSendVerificationCode", exception.getMessage()))))));
                });
    }

    /**
     * 为当前登录用户发送绑定真实邮箱验证码。
     *
     * @param request SendEmailCodeRequest 目标邮箱请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> sendBindEmailCode(UserDtos.SendEmailCodeRequest request) {
        String email = normalizeEmail(request.email());
        if (requiresEmailBinding(email)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "请填写可正常收信的常用邮箱，不能使用隐私中转邮箱"));
        }
        emailRegistrationPolicy.validate(email);
        return currentUserProvider.currentUserId()
                .flatMap(userId -> {
                    log.info("发送绑定邮箱验证码: userId={}, email={}", userId, email);
                    return userRepository.findByEmail(email)
                            .flatMap(existing -> Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered"))))
                            .switchIfEmpty(Mono.defer(() -> {
                                String code = randomNumericCode();
                                return encodePassword(code)
                                        .flatMap(codeHash -> {
                                            EmailVerificationCode record = new EmailVerificationCode();
                                            record.setEmail(email);
                                            record.setCodeHash(codeHash);
                                            record.setPurpose(CODE_PURPOSE_BIND_EMAIL);
                                            record.setSendCount(1);
                                            record.setStatus(0);
                                            record.setExpiresAt(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(EMAIL_CODE_EXPIRE_MINUTES));
                                            return userRepository.createEmailCode(record)
                                                    .flatMap(codeId -> sendEmailVerificationCode(email, code)
                                                            .onErrorResume(exception -> userRepository.markEmailCodeUsed(codeId)
                                                                    .then(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.failedToSendVerificationCode", exception.getMessage()))))));
                                        });
                            }));
                })
                .then();
    }

    /**
     * 校验邮箱验证码并为当前登录用户绑定真实邮箱。
     *
     * @param request BindEmailRequest 绑定邮箱请求
     * @return Mono<UserProfile> 更新后的用户资料
     */
    public Mono<UserDtos.UserProfile> bindEmail(UserDtos.BindEmailRequest request) {
        String email = normalizeEmail(request.email());
        if (requiresEmailBinding(email)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "请填写可正常收信的常用邮箱，不能使用隐私中转邮箱"));
        }
        emailRegistrationPolicy.validate(email);
        return currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.findById(userId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                        .flatMap(existing -> userRepository.findByEmail(email)
                                .flatMap(conflict -> Mono.<UserDtos.UserProfile>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered"))))
                                .switchIfEmpty(userRepository.latestValidEmailCode(email, CODE_PURPOSE_BIND_EMAIL)
                                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired"))))
                                        .flatMap(codeRecord -> matchesPassword(request.code().trim(), codeRecord.getCodeHash())
                                                .flatMap(matches -> {
                                                    if (!matches) {
                                                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailCodeIsInvalidOrExpired")));
                                                    }
                                                    return userRepository.updateCurrentUserEmail(userId, email)
                                                            .flatMap(updated -> {
                                                                if (!updated) {
                                                                    return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered")));
                                                                }
                                                                return userRepository.markEmailCodeUsed(codeRecord.getId())
                                                                        .then(userRepository.findById(userId))
                                                                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                                                                        .flatMap(this::userProfile)
                                                                        .doOnSuccess(profile -> log.info("用户已绑定真实邮箱: userId={}, email={}", userId, email));
                                                            });
                                                })))))
                .onErrorMap(DataIntegrityViolationException.class, exception -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.emailAlreadyRegistered")));
    }

    /**
     * 更新当前用户的基础资料。
     *
     * @param request UpdateCurrentUserProfileRequest 用户资料请求
     * @return Mono<UserProfile> 更新后的用户资料
     */
    public Mono<UserDtos.UserProfile> updateCurrentUserProfile(UserDtos.UpdateCurrentUserProfileRequest request) {
        String username = request.username().trim();
        String nickname = request.nickname() == null ? "" : request.nickname().trim();
        String avatar = request.avatar() == null ? "" : request.avatar().trim();
        return currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.findById(userId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                        .flatMap(existing -> {
                            if (!username.equals(existing.getUsername())) AccountIdentifier.username(username);
                            return userRepository.updateCurrentUserProfile(userId, username, nickname, avatar);
                        }).flatMap(updated -> {
                            if (!updated) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.usernameAlreadyTaken")));
                            }
                            return userRepository.findById(userId)
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                                    .flatMap(this::userProfile);
                        })
                        .doOnSuccess(profile -> log.info("用户资料已更新: userId={}", userId)))
                .onErrorMap(DataIntegrityViolationException.class, exception -> new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.usernameAlreadyTaken")));
    }

    /**
     * 修改当前用户密码。
     * <p>
     * 写入新密码前必须验证原密码，密码编码在弹性线程池中执行。
     *
     * @param request ChangeCurrentUserPasswordRequest 修改密码请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> changeCurrentUserPassword(UserDtos.ChangeCurrentUserPasswordRequest request) {
        return Mono.defer(() -> {
            validatePassword(request.newPassword());
            return currentUserProvider.currentUserId()
                    .flatMap(userId -> userRepository.findById(userId)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                            .flatMap(user -> matchesPassword(request.currentPassword(), user.getPassword())
                                    .flatMap(matches -> {
                                        if (!matches) {
                                            return Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.incorrectCurrentPassword")));
                                        }
                                        return encodePassword(request.newPassword())
                                                .flatMap(encodedPassword -> userRepository.updateCurrentUserPassword(userId, encodedPassword));
                                    }))
                            .doOnSuccess(ignored -> log.info("用户密码已修改: userId={}", userId)));
        });
    }

    /**
     * 完成登录后强制修改密码（仅允许当前处于强制改密状态的用户调用）。
     * <p>
     * 校验新密码不能与当前临时密码相同，更新成功后清除强制改密标记并保留当前登录会话。
     *
     * @param request CompleteForcedPasswordChangeRequest 强制改密请求
     * @return Mono<UserProfile> 更新后的当前用户资料
     */
    public Mono<UserDtos.UserProfile> completeForcedPasswordChange(UserDtos.CompleteForcedPasswordChangeRequest request) {
        return Mono.defer(() -> {
            validatePassword(request.newPassword());
            return currentUserProvider.currentUserId()
                    .flatMap(userId -> userRepository.findById(userId)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.userNotFound"))))
                            .flatMap(user -> {
                                if (!Boolean.TRUE.equals(user.getMustChangePassword())) {
                                    return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.passwordChangeNotRequired")));
                                }
                                return matchesPassword(request.newPassword(), user.getPassword())
                                        .flatMap(sameAsTemp -> {
                                            if (sameAsTemp) {
                                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.newPasswordCannotMatchTemporaryPassword")));
                                            }
                                            return encodePassword(request.newPassword())
                                                    .flatMap(encoded -> userRepository.completeForcedPasswordChange(userId, encoded))
                                                    .then(Mono.defer(() -> {
                                                        user.setMustChangePassword(false);
                                                        log.info("用户完成强制修改密码: userId={}", userId);
                                                        return userProfile(user);
                                                    }));
                                        });
                            }));
        });
    }

    /**
     * 标记当前用户已阅读欢迎引导。
     *
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> acknowledgeWelcome() {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.markWelcomeRead(userId)
                        .doOnSuccess(ignored -> log.info("用户已阅读欢迎引导: userId={}", userId)));
    }

    /**
     * 标记当前用户已完成产品引导。
     *
     * @param version int 已完成的产品引导版本
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> completeOnboarding(int version) {
        // 版本号由前端常量驱动，服务端只做下限与上限保护，避免异常值写坏数据。
        int normalized = Math.max(1, Math.min(version, 1000));
        return currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.markOnboardingCompleted(userId, normalized)
                        .doOnSuccess(ignored -> log.info("用户已完成产品引导: userId={}, version={}", userId, normalized)));
    }

    /**
     * 标记当前用户已完成创作页产品导览。
     *
     * @param version int 已完成的创作页产品导览版本
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> completeCreationTour(int version) {
        int normalized = Math.max(1, Math.min(version, 1000));
        return currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.markCreationTourCompleted(userId, normalized)
                        .doOnSuccess(ignored -> log.info("用户已完成创作页产品导览: userId={}, version={}", userId, normalized)));
    }

    /**
     * 查询用户列表（支持搜索和筛选）
     *
     * @param page int 页码
     * @param pageSize int 每页数量
     * @param keyword String 搜索关键字
     * @param userId Long 用户ID（精确匹配）
     * @param role String 角色筛选
     * @param status Integer 状态筛选
     * @param createdAfter String 创建时间起始
     * @param createdBefore String 创建时间截止
     * @return Mono<UserListResponse> 用户列表
     */
    public Mono<UserDtos.UserListResponse> listUsers(int page, int pageSize, String keyword, Long userId, String role, Integer status, String createdAfter, String createdBefore) {
        int normalizedPage = Math.max(1, page);
        int normalizedPageSize = Math.min(100, Math.max(1, pageSize <= 0 ? 20 : pageSize));
        return currentUserProvider.currentUserId()
                .flatMap(operatorId -> userRepository.listUsers(normalizedPage, normalizedPageSize, keyword, userId, role, status, createdAfter, createdBefore)
                        .collectList()
                        .flatMap(users -> passwordLoginLockService.lockedUntilByUserIds(users.stream().map(User::getId).toList())
                                .flatMap(passwordLockedUntilByUserId -> Flux.fromIterable(users)
                                        // 平台管理员可重置除自己外的任意账号密码（含已绑定邮箱账号与其他管理员）。
                                        .concatMap(user -> userProfile(user, passwordLockedUntilByUserId.get(user.getId()), !operatorId.equals(user.getId()), true))
                                        .collectList())))
                .zipWith(userRepository.countUsers(keyword, userId, role, status, createdAfter, createdBefore))
                .map(tuple -> new UserDtos.UserListResponse(tuple.getT1(), tuple.getT2()));
    }

    /**
     * 查询管理端用户详情，包含已禁用账号。
     *
     * @param userId 目标用户标识
     * @return 用户资料、已关联的第三方账号及累计统计
     * @throws BusinessException 用户不存在时返回业务异常
     */
    public Mono<UserDtos.UserDetailResponse> getUserDetail(Long userId) {
        return currentUserProvider.currentUserId()
                .flatMap(operatorId -> userRepository.findById(userId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.userNotFound"))))
                        .flatMap(user -> Mono.zip(
                                passwordLoginLockService.lockedUntilByUserIds(List.of(userId))
                                        .flatMap(locks -> userProfile(user, locks.get(userId), !operatorId.equals(user.getId()), true)),
                                thirdPartyAuthenticationService.listLinkedIdentities(userId),
                                // 仅统计查询跨空间，既包括团队任务，也包括在团队中使用个人钱包支付的流水。
                                userRepository.getUserDetailStatistics(userId)
                                        .contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true)))
                                .map(result -> new UserDtos.UserDetailResponse(result.getT1(), formatTime(user.getRegisteredAt()),
                                        result.getT2().identities(), result.getT3()))))
                .doOnSuccess(ignored -> log.info("查询管理端用户详情成功，用户标识={}", userId))
                .doOnError(error -> log.error("查询管理端用户详情失败，用户标识={}", userId, error));
    }

    /**
     * 查询用户总量与新增统计。
     *
     * @return Mono<UserStatisticsResponse> 用户统计
     */
    public Mono<UserDtos.UserStatisticsResponse> getUserStatistics() {
        LocalDate today = LocalDate.now(USER_STATISTICS_TIME_ZONE);
        OffsetDateTime dayStart = today.atStartOfDay(USER_STATISTICS_TIME_ZONE).toOffsetDateTime();
        OffsetDateTime monthStart = today.withDayOfMonth(1).atStartOfDay(USER_STATISTICS_TIME_ZONE).toOffsetDateTime();
        return Mono.zip(
                        userRepository.getUserStatistics(monthStart, dayStart),
                        onlineUserService.countOnlineUsers())
                .map(tuple -> {
                    UserRepository.UserStatistics statistics = tuple.getT1();
                    return new UserDtos.UserStatisticsResponse(
                            statistics.totalUsers(), statistics.monthlyNewUsers(), statistics.dailyNewUsers(), tuple.getT2());
                })
                .doOnSuccess(statistics -> log.info(
                        "查询用户统计成功: totalUsers={}, monthlyNewUsers={}, dailyNewUsers={}, onlineUsers={}",
                        statistics.totalUsers(), statistics.monthlyNewUsers(), statistics.dailyNewUsers(), statistics.onlineUsers()));
    }

    /**
     * 查询用户数量与每日增量趋势。
     *
     * @param startDate String 开始日期（yyyy-MM-dd），为空时取结束日期前 29 天
     * @param endDate String 结束日期（yyyy-MM-dd），为空时取今天
     * @return Mono<UserTrendResponse> 每日用户数量与增量
     */
    public Mono<UserDtos.UserTrendResponse> getUserTrend(String startDate, String endDate) {
        return Mono.defer(() -> {
            LocalDate today = LocalDate.now(USER_STATISTICS_TIME_ZONE);
            LocalDate end = resolveUserTrendDate(endDate, today);
            LocalDate start = resolveUserTrendDate(startDate, end.minusDays(DEFAULT_USER_TREND_DAYS - 1L));
            if (start.isAfter(end)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.userTrendStartDateMustNotBeAfterEndDate"));
            }
            // 区间过长时只保留结束日期前最近的合法天数，避免单次返回过多数据点
            LocalDate rangeStart = start.isBefore(end.minusDays(MAX_USER_TREND_DAYS - 1L)) ? end.minusDays(MAX_USER_TREND_DAYS - 1L) : start;
            OffsetDateTime startTime = rangeStart.atStartOfDay(USER_STATISTICS_TIME_ZONE).toOffsetDateTime();
            OffsetDateTime endTime = end.plusDays(1).atStartOfDay(USER_STATISTICS_TIME_ZONE).toOffsetDateTime();
            return Mono.zip(userRepository.countUsersCreatedBefore(startTime), userRepository.listDailyNewUsers(startTime, endTime).collectList())
                    .map(tuple -> buildUserTrend(rangeStart, end, tuple.getT1(), tuple.getT2()))
                    .doOnSuccess(trend -> log.info("查询用户趋势成功: startDate={}, endDate={}, totalUsers={}, newUsers={}",
                            trend.startDate(), trend.endDate(), trend.totalUsers(), trend.newUsers()));
        });
    }

    /**
     * 解析用户趋势日期，空值回退到默认日期。
     *
     * @param value String 日期文本
     * @param fallback LocalDate 默认日期
     * @return LocalDate 解析后的日期
     */
    private LocalDate resolveUserTrendDate(String value, LocalDate fallback) {
        if (!StringUtils.hasText(value)) return fallback;
        try {
            return LocalDate.parse(value.trim());
        } catch (DateTimeParseException error) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.userTrendDateMustBeISODate"));
        }
    }

    /**
     * 按区间逐日展开用户数量与增量，缺失日期补零。
     *
     * @param start LocalDate 统计开始日期
     * @param end LocalDate 统计结束日期
     * @param baseline long 统计开始前的用户总数
     * @param daily List<DailyNewUsers> 每日新增用户数
     * @return UserTrendResponse 趋势数据
     */
    private UserDtos.UserTrendResponse buildUserTrend(LocalDate start, LocalDate end, long baseline, List<UserRepository.DailyNewUsers> daily) {
        Map<String, Long> newUsersByDate = daily.stream()
                .collect(Collectors.toMap(UserRepository.DailyNewUsers::date, UserRepository.DailyNewUsers::newUsers, Long::sum));
        List<UserDtos.UserTrendPoint> points = new ArrayList<>();
        long cumulative = baseline;
        long newUsers = 0;
        for (LocalDate cursor = start; !cursor.isAfter(end); cursor = cursor.plusDays(1)) {
            long dailyNewUsers = newUsersByDate.getOrDefault(cursor.toString(), 0L);
            cumulative += dailyNewUsers;
            newUsers += dailyNewUsers;
            points.add(new UserDtos.UserTrendPoint(cursor.toString(), dailyNewUsers, cumulative));
        }
        return new UserDtos.UserTrendResponse(start.toString(), end.toString(), cumulative, newUsers, points);
    }

    /**
     * 更新用户状态
     *
     * @param request UpdateUserStatusRequest 请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserStatus(UserDtos.UpdateUserStatusRequest request) {
        // 仅允许更新为正常或禁用两种状态。
        if (request.status() != STATUS_NORMAL && request.status() != STATUS_DISABLED) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.invalidUserStatus")));
        }
        return Mono.zip(currentUserProvider.currentUserId(), userRepository.findById(request.userId()).switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.userNotFound")))))
                .flatMap(tuple -> {
                    Long currentUserId = tuple.getT1();
                    User user = tuple.getT2();
                    if (currentUserId.equals(user.getId()) && request.status() == STATUS_DISABLED) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.cannotDisableTheCurrentAdministrator")));
                    }
                    return userRepository.updateUserStatus(request.userId(), request.status());
                });
    }

    /**
     * 更新用户角色
     *
     * @param request UpdateUserRoleRequest 请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserRole(UserDtos.UpdateUserRoleRequest request) {
        // 角色只允许在普通用户和管理员之间切换。
        if (!ROLE_USER.equals(request.role()) && !ROLE_ADMIN.equals(request.role())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.invalidUserRole")));
        }
        return Mono.zip(currentUserProvider.currentUserId(), userRepository.findById(request.userId()).switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.userNotFound")))))
                .flatMap(tuple -> {
                    Long currentUserId = tuple.getT1();
                    User user = tuple.getT2();
                    if (currentUserId.equals(user.getId()) && !ROLE_ADMIN.equals(request.role())) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.cannotRemoveTheCurrentAdministratorRole")));
                    }
                    return userRepository.updateUserRole(request.userId(), request.role());
                });
    }

    /**
     * 管理员新增用户
     *
     * @param request AdminCreateUserRequest 请求
     * @return Mono<Void>
     */
    public Mono<Void> adminCreateUser(UserDtos.AdminCreateUserRequest request) {
        AccountIdentifier account = AccountIdentifier.parse(request.account());
        account.validateCreation();
        AccountIdentifier.validatePassword(request.password());
        return currentUserProvider.currentUserId().flatMap(operator -> findAccount(account)
                .flatMap(existing -> Mono.<Void>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.accountAlreadyExists"))))
                .switchIfEmpty(Mono.defer(() -> encodePassword(request.password()).flatMap(passwordHash -> {
                    User user = new User();
                    user.setUsername(account.value()); user.setEmail(account.email()); user.setPassword(passwordHash);
                    user.setNickname(firstNonEmpty(request.nickname(), account.defaultNickname()));
                    user.setRole(ROLE_ADMIN.equals(request.role()) ? ROLE_ADMIN : ROLE_USER);
                    user.setStatus(STATUS_NORMAL); user.setCreatedByUserId(operator);
                    user.setInvitationCode(invitationService.generateInvitationCode());
                    user.setRegisteredAt(OffsetDateTime.now(ZoneOffset.UTC));
                    return userRepository.createUser(user).flatMap(creditService::initializeAccount);
                }))).as(transactionalOperator::transactional));
    }

    /**
     * 平台管理员在平台空间为目标账号生成临时密码：踢出旧会话、清除错误锁定，并标记下次登录必须改密。
     * <p>
     * 允许重置除操作者本人外的任意账号（含已绑定邮箱账号与其他管理员）。
     *
     * @param request 目标账号标识
     * @return 仅本次返回的一次性临时密码
     */
    public Mono<UserDtos.TemporaryPasswordResetResponse> resetUserPassword(UserDtos.AdminResetPasswordRequest request) {
        return currentUserProvider.currentUser().filter(operator -> ROLE_ADMIN.equals(operator.role()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, SystemMessage.of("business.permissionDenied"))))
                .flatMap(operator -> TeamScope.current().filter(scope -> scope.teamId() == 0)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, SystemMessage.of("business.permissionDenied"))))
                        .then(Mono.defer(() -> {
                            if (operator.id().equals(request.userId())) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.cannotResetOwnPassword")));
                            }
                            String temporaryPassword = AccountIdentifier.generateTemporaryPassword();
                            return userRepository.lockUser(request.userId())
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.userNotFound"))))
                                    .flatMap(user -> encodePassword(temporaryPassword)
                                            .flatMap(encoded -> userRepository.updatePasswordAfterTemporaryReset(user.getId(), encoded)))
                                    .as(transactionalOperator::transactional)
                                    .then(Mono.defer(() -> passwordLoginLockService.clear(request.userId())))
                                    .doOnSuccess(ignored -> log.info("平台管理员重置账号临时密码：operatorUserId={}, userId={}", operator.id(), request.userId()))
                                    .thenReturn(new UserDtos.TemporaryPasswordResetResponse(temporaryPassword));
                        })));
    }

    /**
     * 根据已确定的标识类型查询唯一账号。
     * @param account 标准化账号
     * @return 用户记录
     */
    private Mono<User> findAccount(AccountIdentifier account) {
        return account.email() == null ? userRepository.findByUsername(account.value()) : userRepository.findByEmail(account.email());
    }

    /**
     * 管理员增减用户积分。
     *
     * @param request AdjustUserCreditsRequest 积分调整请求
     * @return Mono<CreditBalanceResponse> 调整后的积分余额
     */
    public Mono<CreditDtos.CreditBalanceResponse> adjustUserCredits(CreditDtos.AdjustUserCreditsRequest request) {
        return Mono.zip(currentUserProvider.currentUserId(), userRepository.findById(request.userId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.userNotFound")))))
                .flatMap(tuple -> creditService.adjustUserCredits(request.userId(), tuple.getT1(), request.changeAmount(), request.reason()))
                // 调整提交完成后向目标用户推送新余额，避免侧栏继续展示旧积分。
                .flatMap(response -> eventPublisher.publish(response.userId(), new AiTaskDtos.AiTaskEvent("credit-balance", null, null, response.creditBalance()))
                        .thenReturn(response));
    }

    /**
     * 管理员解除用户密码锁定。
     *
     * @param request UnlockUserPasswordRequest 解锁请求
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> unlockUserPassword(UserDtos.UnlockUserPasswordRequest request) {
        return Mono.zip(currentUserProvider.currentUserId(), userRepository.findById(request.userId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.userNotFound")))))
                .flatMap(tuple -> passwordLoginLockService.clear(tuple.getT2().getId())
                        .doOnSuccess(ignored -> log.info("管理员解除用户密码锁定: adminUserId={}, userId={}", tuple.getT1(), tuple.getT2().getId())));
    }

    /**
     * 构建登录响应
     *
     * @param user User 用户信息
     * @return Mono<AuthResponse> 登录响应
     */
    private Mono<UserDtos.AuthResponse> buildAuthResponse(User user) {
        // 使用当前用户ID和角色签发令牌，再拼装前端依赖的登录响应结构。
        TokenService.SignedToken signedToken = tokenService.sign(user.getId(), user.getRole(), user.getTokenVersion());
        return userProfile(user)
                .map(profile -> new UserDtos.AuthResponse(signedToken.token(), TOKEN_TYPE_BEARER, formatTime(signedToken.expiresAt()), profile));
    }

    /**
     * 校验用户状态、刷新最后登录时间并签发登录响应。
     *
     * @param user User 本地用户
     * @return Mono<AuthResponse> 登录响应
     */
    private Mono<UserDtos.AuthResponse> completeLogin(User user) {
        if (user.getStatus() == null || user.getStatus() != STATUS_NORMAL) {
            return Mono.error(new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.accountDisabled")));
        }
        OffsetDateTime loginTime = OffsetDateTime.now(ZoneOffset.UTC);
        return userRepository.updateLastLoginAt(user.getId()).then(Mono.defer(() -> {
            user.setLastLoginAt(loginTime);
            return buildAuthResponse(user);
        }));
    }

    /**
     * 更新用户管理员备注（最多 20 字符，空白则清空）。
     *
     * @param request UpdateUserRemarkRequest 备注更新请求
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserRemark(UserDtos.UpdateUserRemarkRequest request) {
        String normalizedRemark = request.remark() == null ? "" : request.remark().trim();
        if (normalizedRemark.length() > 20) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "备注不能超过20个字符"));
        }
        String finalRemark = normalizedRemark.isEmpty() ? null : normalizedRemark;
        return userRepository.findById(request.userId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.userNotFound"))))
                .flatMap(user -> userRepository.updateUserRemark(user.getId(), finalRemark)
                        .doOnSuccess(ignored -> log.info("管理员更新用户备注成功: userId={}, remark={}", user.getId(), finalRemark)));
    }

    /**
     * 转换用户公开资料
     *
     * @param user User 用户信息
     * @return Mono<UserProfile> 用户公开资料
     */
    private Mono<UserDtos.UserProfile> userProfile(User user) {
        return userProfile(user, null, false, false);
    }

    /**
     * 转换包含密码锁定状态与管理员备注的用户资料。
     *
     * @param user User 用户信息
     * @param passwordLockedUntil OffsetDateTime 密码锁定截止时间
     * @param canResetPassword 是否可由当前管理入口重置密码
     * @param includeRemark 是否包含管理员备注（仅管理端为 true）
     * @return Mono<UserProfile> 用户公开资料
     */
    private Mono<UserDtos.UserProfile> userProfile(User user, OffsetDateTime passwordLockedUntil, boolean canResetPassword, boolean includeRemark) {
        // 只返回前端需要的公开字段，密码哈希等敏感字段不进入响应；头像在响应前按预览用途现签，数据库保留原始地址。
        return mediaAccessService.signUrl(nullToEmpty(user.getAvatar()), MediaAccessService.Purpose.PREVIEW)
                .map(avatar -> new UserDtos.UserProfile(
                        user.getId(),
                        nullToEmpty(user.getEmail()),
                        nullToEmpty(user.getUsername()),
                        firstNonEmpty(user.getNickname(), user.getUsername()),
                        avatar,
                        nullToEmpty(user.getRole()),
                        user.getStatus(),
                        user.getCreditBalance(),
                        formatTime(user.getCreatedAt()),
                        formatTime(user.getLastLoginAt()),
                        user.getWelcomeReadAt() != null,
                        user.getOnboardingVersion() == null ? 0 : user.getOnboardingVersion(),
                        user.getCreationTourVersion() == null ? 0 : user.getCreationTourVersion(),
                        passwordLockedUntil == null ? null : formatTime(passwordLockedUntil),
                        canResetPassword,
                        requiresEmailBinding(user.getEmail()),
                        Boolean.TRUE.equals(user.getMustChangePassword()),
                        includeRemark ? user.getRemark() : null
                ));
    }

    /**
     * 构建锁定期间的登录异常。
     *
     * @param remainingLockDuration Duration 锁定剩余时长
     * @return BusinessException 登录锁定异常
     */
    private BusinessException passwordLockException(java.time.Duration remainingLockDuration) {
        long remainingMinutes = Math.max(1, (remainingLockDuration.toSeconds() + 59) / 60);
        return new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.accountLockedTryAgainInMinutes", remainingMinutes));
    }

    /**
     * 根据密码错误次数构建登录异常。
     *
     * @param lockState PasswordFailureResult 原子更新后的锁定状态
     * @return BusinessException 密码错误或锁定异常
     */
    private BusinessException passwordFailureException(PasswordLoginLockService.PasswordFailureResult lockState) {
        if (!lockState.newlyLocked() && !lockState.lockDuration().isZero()) {
            return passwordLockException(lockState.lockDuration());
        }
        return switch (lockState.failedAttempts()) {
            case 5 -> new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.tooManyIncorrectPasswordsTryIn5Minutes"));
            case 6 -> new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.tooManyIncorrectPasswordsTryIn10Minutes"));
            default -> lockState.failedAttempts() >= 7
                    ? new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.tooManyIncorrectPasswordsAccountLockedFor2Hours"))
                    : new BusinessException(ErrorCode.AUTH_ERROR, SystemMessage.of("business.incorrectAccountOrPassword"));
        };
    }

    /**
     * 标准化邮箱
     *
     * @param value String 邮箱
     * @return String 标准化邮箱
     */
    private String normalizeEmail(String value) {
        // 统一小写并校验基础邮箱格式。
        String email = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        if (!StringUtils.hasText(email) || !email.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidEmailAddress"));
        }
        return email;
    }

    /**
     * 校验密码强度
     *
     * @param password String 密码
     */
    private void validatePassword(String password) {
        AccountIdentifier.validatePassword(password);
    }

    /**
     * 生成6位数字验证码
     *
     * @return String 验证码
     */
    private String randomNumericCode() {
        // 使用安全随机数生成固定6位数字验证码。
        int value = secureRandom.nextInt(1_000_000);
        return "%06d".formatted(value);
    }

    /**
     * 判断用户是否处于正常状态。
     *
     * @param user User 用户
     * @return boolean 是否正常
     */
    private boolean isNormalUser(User user) {
        return user.getStatus() != null && user.getStatus() == STATUS_NORMAL;
    }

    /**
     * 创建并发送密码重置令牌。
     *
     * @param user User 用户
     * @return Mono<Void> 操作结果
     */
    private Mono<Void> createPasswordResetToken(User user) {
        String token = randomPasswordResetToken();
        String tokenHash = passwordResetTokenHash(token);
        String resetUrl = passwordResetUrl(token);
        PasswordResetToken resetToken = new PasswordResetToken();
        resetToken.setUserId(user.getId());
        resetToken.setTokenHash(tokenHash);
        resetToken.setExpiresAt(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(PASSWORD_RESET_TOKEN_EXPIRE_MINUTES));
        return userRepository.upsertPasswordResetToken(resetToken)
                .then(sendPasswordResetEmail(user.getEmail(), resetUrl)
                        .onErrorResume(exception -> userRepository.invalidatePasswordResetToken(tokenHash)
                                .then(Mono.error(exception))));
    }

    /**
     * 生成密码重置令牌。
     *
     * @return String URL安全的一次性令牌
     */
    private String randomPasswordResetToken() {
        byte[] randomBytes = new byte[PASSWORD_RESET_TOKEN_RANDOM_BYTES];
        secureRandom.nextBytes(randomBytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);
    }

    /**
     * 计算密码重置令牌哈希。
     *
     * @param token String 原始令牌
     * @return String SHA-256十六进制哈希
     */
    private String passwordResetTokenHash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("当前Java运行时不支持SHA-256", exception);
        }
    }

    /**
     * 构建密码重置链接。
     *
     * @param token String 原始令牌
     * @return String 密码重置链接
     */
    private String passwordResetUrl(String token) {
        URI frontendUri = validateFrontendBaseUrl();
        return UriComponentsBuilder.newInstance()
                .scheme(frontendUri.getScheme())
                .host(frontendUri.getHost())
                .port(frontendUri.getPort())
                .path("/auth/resetPassword")
                .queryParam("token", token)
                .build()
                .encode()
                .toUriString();
    }

    /**
     * 校验前端公开地址配置。
     *
     * @return URI 合法的前端公开地址
     */
    private URI validateFrontendBaseUrl() {
        String frontendBaseUrl = properties.getApp().getFrontendBaseUrl();
        if (!StringUtils.hasText(frontendBaseUrl)) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLIsMissingCannotSendResetEmail"));
        }
        try {
            URI frontendUri = URI.create(frontendBaseUrl.trim());
            String scheme = frontendUri.getScheme();
            String path = frontendUri.getPath();
            if ((!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)))
                    || !StringUtils.hasText(frontendUri.getHost())
                    || StringUtils.hasText(frontendUri.getRawUserInfo())
                    || StringUtils.hasText(frontendUri.getRawQuery())
                    || StringUtils.hasText(frontendUri.getRawFragment())
                    || (StringUtils.hasText(path) && !"/".equals(path))) {
                throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLMustBeAPublicHTTPSOrigin"));
            }
            return frontendUri;
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidFRONTENDBASEURL"));
        }
    }

    /**
     * 发送密码重置邮件。
     *
     * @param email String 收件邮箱
     * @param resetUrl String 密码重置链接
     * @return Mono<Void> 发送结果
     */
    private Mono<Void> sendPasswordResetEmail(String email, String resetUrl) {
        return siteSettingsService.resolveMailBrand()
                .flatMap(brand -> Mono.fromRunnable(() -> {
                    if (!properties.emailSettings().configured()) {
                        throw new IllegalStateException("邮箱服务未配置，无法发送密码重置邮件");
                    }
                    try {
                        MimeMessage message = mailSender.createMimeMessage();
                        MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
                        NovanovaProperties.RuntimeEmailSettings emailSettings = properties.emailSettings();
                        PlatformJavaMailSender.applyFrom(helper, emailSettings.fromEmail(), emailSettings.fromName());
                        helper.setTo(email);
                        helper.setSubject(brand.brandName() + " 重置密码");
                        helper.setText(buildPasswordResetEmailHtml(resetUrl, brand), true);
                        mailSender.send(message);
                    } catch (MessagingException | RuntimeException exception) {
                        log.error("发送密码重置邮件失败，邮箱={}, 异常类型={}", email, exception.getClass().getName());
                        throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToSendPasswordResetEmail"));
                    }
                }).subscribeOn(Schedulers.boundedElastic()).then());
    }

    /**
     * 构建密码重置邮件HTML内容。
     *
     * @param resetUrl String 密码重置链接
     * @param brand ResolvedMailBrand 站点品牌信息
     * @return String HTML邮件正文
     */
    private String buildPasswordResetEmailHtml(String resetUrl, SiteSettingsService.ResolvedMailBrand brand) {
        String escapedBrandName = org.springframework.web.util.HtmlUtils.htmlEscape(brand.brandName());
        String bodyHtml = """
                <p style="margin:0 0 28px;font-size:15px;line-height:1.75;color:#262626;">
                    您好，我们收到了您为 %s 账号重置密码的请求。请点击下方按钮完成密码重置，此链接将在 %d 分钟后失效且仅可使用一次。
                </p>
                %s
                <p style="margin:0;font-size:13px;line-height:1.7;color:#525252;">
                    无法点击按钮？请复制或点击<a href="%s" style="color:#111111;text-decoration:underline;">此重置链接</a>重试。如果您没有进行此操作，请忽略此邮件。
                </p>
                """.formatted(
                escapedBrandName,
                PASSWORD_RESET_TOKEN_EXPIRE_MINUTES,
                SystemEmailTemplate.primaryButton(resetUrl, "重置密码"),
                org.springframework.web.util.HtmlUtils.htmlEscape(resetUrl)
        );
        return SystemEmailTemplate.render(
                brand.brandName() + " 重置密码",
                "重置您的账号密码",
                bodyHtml,
                brand.brandName(),
                brand.brandLogoUrl());
    }

    /**
     * 发送邮箱验证码
     *
     * @param email String 收件邮箱
     * @param code String 验证码
     * @return Mono<Void> 发送结果
     */
    private Mono<Void> sendEmailVerificationCode(String email, String code) {
        // 邮件发送属于阻塞IO，放入boundedElastic执行。
        return siteSettingsService.resolveMailBrand()
                .flatMap(brand -> Mono.fromRunnable(() -> {
                    if (!properties.emailSettings().configured()) {
                        throw new IllegalStateException("邮箱服务未配置，无法发送验证码");
                    }
                    try {
                        // 组装邮件主题和正文，并通过JavaMail发送验证码。
                        MimeMessage message = mailSender.createMimeMessage();
                        MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
                        NovanovaProperties.RuntimeEmailSettings emailSettings = properties.emailSettings();
                        PlatformJavaMailSender.applyFrom(helper, emailSettings.fromEmail(), emailSettings.fromName());
                        helper.setTo(email);
                        helper.setSubject(brand.brandName() + " 登录验证码");
                        helper.setText(buildVerificationEmailHtml(code, brand), true);
                        mailSender.send(message);
                    } catch (MessagingException exception) {
                        log.error("发送邮箱验证码失败，邮箱={}", email, exception);
                        throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToSendEmailVerificationCode"));
                    }
                }).subscribeOn(Schedulers.boundedElastic()).then());
    }

    /**
     * 构建验证码邮件HTML内容
     *
     * @param code String 验证码
     * @param brand ResolvedMailBrand 站点品牌信息
     * @return String HTML邮件正文
     */
    private String buildVerificationEmailHtml(String code, SiteSettingsService.ResolvedMailBrand brand) {
        String escapedBrandName = org.springframework.web.util.HtmlUtils.htmlEscape(brand.brandName());
        String bodyHtml = """
                <p style="margin:0 0 24px;font-size:15px;line-height:1.75;color:#262626;">
                    您好，您正在登录 %s，请在页面中输入以下验证码完成验证（%d 分钟内有效）：
                </p>
                <div style="margin:0 0 28px;padding:18px 24px;background-color:#f5f5f5;border-radius:10px;font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0a0a0a;text-align:center;">
                    %s
                </div>
                <p style="margin:0;font-size:13px;line-height:1.7;color:#525252;">
                    请勿将验证码泄露给他人。如果您没有进行此操作，请忽略此邮件。
                </p>
                """.formatted(
                escapedBrandName,
                EMAIL_CODE_EXPIRE_MINUTES,
                org.springframework.web.util.HtmlUtils.htmlEscape(code)
        );
        return SystemEmailTemplate.render(
                brand.brandName() + " 登录验证码",
                "您的登录验证码",
                bodyHtml,
                brand.brandName(),
                brand.brandLogoUrl());
    }

    /**
     * 编码密码
     *
     * @param rawPassword String 原始密码
     * @return Mono<String> 哈希密码
     */
    private Mono<String> encodePassword(String rawPassword) {
        // BCrypt属于CPU密集阻塞操作，放入boundedElastic执行。
        return Mono.fromCallable(() -> passwordEncoder.encode(rawPassword)).subscribeOn(Schedulers.boundedElastic());
    }

    /**
     * 匹配密码
     *
     * @param rawPassword String 原始密码
     * @param encodedPassword String 哈希密码
     * @return Mono<Boolean> 是否匹配
     */
    private Mono<Boolean> matchesPassword(String rawPassword, String encodedPassword) {
        // BCrypt匹配同样放入boundedElastic执行。
        return Mono.fromCallable(() -> passwordEncoder.matches(rawPassword, encodedPassword)).subscribeOn(Schedulers.boundedElastic());
    }

    /**
     * 获取邮箱名前缀
     *
     * @param email String 邮箱
     * @return String 邮箱名前缀
     */
    private String emailName(String email) {
        // 取邮箱@之前的部分作为默认昵称候选。
        int index = email.indexOf('@');
        return index <= 0 ? email : email.substring(0, index);
    }

    /**
     * 返回第一个非空字符串
     *
     * @param values String[] 候选值
     * @return String 第一个非空值
     */
    private String firstNonEmpty(String... values) {
        // 依次寻找第一个有实际文本的候选值。
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    /**
     * 空值转空字符串
     *
     * @param value String 原始值
     * @return String 处理后的值
     */
    private String nullToEmpty(String value) {
        // 对外响应统一使用空字符串，避免前端处理null分支。
        return value == null ? "" : value;
    }

    /**
     * 格式化时间
     *
     * @param value OffsetDateTime 时间
     * @return String RFC3339时间
     */
    private String formatTime(OffsetDateTime value) {
        // 对外接口时间统一使用ISO偏移时间字符串。
        return value == null ? "" : value.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }
}
