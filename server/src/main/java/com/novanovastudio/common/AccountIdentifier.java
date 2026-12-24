package com.novanovastudio.common;

import java.security.SecureRandom;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 用户名与邮箱共用的账号标识规则，禁止在两种账号之间自动回退。
 *
 * @param value 标准化后的登录标识
 * @param email 邮箱账号对应邮箱，用户名账号为空
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-18 17:00
 */
public record AccountIdentifier(String value, String email) {

    /** 临时密码长度 */
    private static final int TEMPORARY_PASSWORD_LENGTH = 12;

    /** 临时密码大写字母字符集（剔除易混淆字符 I、O） */
    private static final String UPPER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

    /** 临时密码小写字母字符集（剔除易混淆字符 l、o） */
    private static final String LOWER_CHARS = "abcdefghijkmnpqrstuvwxyz";

    /** 临时密码数字字符集（剔除易混淆字符 0、1） */
    private static final String DIGIT_CHARS = "23456789";

    /** 临时密码合并字符集 */
    private static final String ALL_TEMP_CHARS = UPPER_CHARS + LOWER_CHARS + DIGIT_CHARS;

    /** 加密级随机数生成器 */
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    /** 严格邮箱格式（拒绝引号、括号注释、连续点号等畸形地址，避免 SMTP 解析差异与滥用）。 */
    private static final Pattern STRICT_EMAIL_PATTERN = Pattern.compile(
            "^[a-z0-9_+-]+(?:\\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$");

    /**
     * 校验已转为小写的邮箱是否符合安全格式要求。
     *
     * @param email String 待校验邮箱（已去空白并转小写）
     * @return boolean 是否合法
     */
    public static boolean isValidEmail(String email) {
        if (email == null || email.isEmpty() || email.length() > 100) {
            return false;
        }
        int atIndex = email.indexOf('@');
        return atIndex > 0 && atIndex <= 64 && STRICT_EMAIL_PATTERN.matcher(email).matches();
    }

    /**
     * 解析登录、创建或邀请所使用的账号。
     * @param input 用户输入
     * @return 已校验的账号标识
     * @throws BusinessException 账号格式无效时抛出
     */
    public static AccountIdentifier parse(String input) {
        String value = input == null ? "" : input.trim();
        if (value.contains("@")) {
            String email = value.toLowerCase(Locale.ROOT);
            if (!isValidEmail(email)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidEmailAddress"));
            }
            return new AccountIdentifier(email, email);
        }
        return new AccountIdentifier(username(value), null);
    }

    /**
     * 校验非邮箱用户名，保留大小写及原有字符。
     * @param input 新用户名
     * @return 去除首尾空格的用户名
     * @throws BusinessException 长度或字符不符合要求时抛出
     */
    public static String username(String input) {
        String value = input == null ? "" : input.trim();
        if (value.isEmpty() || value.codePointCount(0, value.length()) > 50 || value.contains("@")
                || value.codePoints().anyMatch(character -> Character.isWhitespace(character) || Character.isSpaceChar(character))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidUsername"));
        }
        return value;
    }

    /**
     * 复用所有密码入口的最小长度规则，密码内容不做裁剪。
     * @param password 明文密码
     * @throws BusinessException 不足八个字符时抛出
     */
    public static void validatePassword(String password) {
        if (password == null || password.codePointCount(0, password.length()) < 8) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.passwordNeedsAtLeastCharacters", 8));
        }
    }

    /**
     * 生成 12 位一次性临时密码（不含易混淆字符，至少包含大写字母、小写字母与数字）。
     *
     * @return 随机临时密码明文
     */
    public static String generateTemporaryPassword() {
        char[] chars = new char[TEMPORARY_PASSWORD_LENGTH];
        chars[0] = UPPER_CHARS.charAt(SECURE_RANDOM.nextInt(UPPER_CHARS.length()));
        chars[1] = LOWER_CHARS.charAt(SECURE_RANDOM.nextInt(LOWER_CHARS.length()));
        chars[2] = DIGIT_CHARS.charAt(SECURE_RANDOM.nextInt(DIGIT_CHARS.length()));
        for (int i = 3; i < TEMPORARY_PASSWORD_LENGTH; i++) {
            chars[i] = ALL_TEMP_CHARS.charAt(SECURE_RANDOM.nextInt(ALL_TEMP_CHARS.length()));
        }
        // 使用 Fisher-Yates 洗牌打散固定位置的字符类型，避免前三位分布可预测。
        for (int i = TEMPORARY_PASSWORD_LENGTH - 1; i > 0; i--) {
            int j = SECURE_RANDOM.nextInt(i + 1);
            char temp = chars[i];
            chars[i] = chars[j];
            chars[j] = temp;
        }
        return new String(chars);
    }

    /**
     * 校验新账号初始用户名可写入现有用户名字段，既有邮箱登录不受限制。
     * @throws BusinessException 初始用户名超过五十个字符时抛出
     */
    public void validateCreation() {
        if (value.codePointCount(0, value.length()) > 50) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.usernameMustNotExceed50Characters"));
        }
    }

    /**
     * 生成未填写昵称时使用的显示名称。
     * @return 用户名或邮箱前缀
     */
    public String defaultNickname() { return email == null ? value : email.substring(0, email.indexOf('@')); }
}
