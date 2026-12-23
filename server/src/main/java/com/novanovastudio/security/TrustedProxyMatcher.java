package com.novanovastudio.security;

import java.net.InetAddress;
import java.util.Arrays;
import org.springframework.util.StringUtils;

/**
 * @title        TrustedProxyMatcher.java
 * @description  可信代理地址匹配工具：列表项支持单个 IP（IPv4/IPv6）与 CIDR 段（如 172.18.0.0/16）
 * @createTime   2026-08-24
 */
public final class TrustedProxyMatcher {

    /** 禁止实例化 */
    private TrustedProxyMatcher() {
    }

    /**
     * 判断直连地址是否命中可信代理列表。
     *
     * @param trustedList String 可信代理列表（逗号分隔，每项为 IP 字面量或 CIDR）
     * @param address     String 待判断的 IP 字面量
     * @return boolean 是否命中可信代理
     */
    public static boolean isTrustedProxyAddress(String trustedList, String address) {
        if (!StringUtils.hasText(trustedList) || !StringUtils.hasText(address)) {
            return false;
        }
        return Arrays.stream(trustedList.split(","))
                .map(String::trim)
                .filter(StringUtils::hasText)
                .anyMatch(entry -> matches(entry, address));
    }

    /**
     * 判断地址是否为 IPv4 或 IPv6 字面量。
     *
     * @param address String 待判断地址
     * @return boolean 是否为合法 IP 字面量
     */
    public static boolean isLiteralIpAddress(String address) {
        return StringUtils.hasText(address) && address.matches("[0-9a-fA-F:.]+");
    }

    /**
     * 判断字符串是否为合法的单个 IP（IPv4/IPv6）或 CIDR 网段。
     *
     * @param entry String 待校验条目
     * @return boolean 是否合法
     */
    public static boolean isValidIpOrCidr(String entry) {
        if (!StringUtils.hasText(entry)) {
            return false;
        }
        String trimmed = entry.trim();
        String[] parts = trimmed.split("/", -1);
        if (parts.length > 2) {
            return false;
        }
        String ipPart = parts[0];
        if (!isStrictLiteralIpAddress(ipPart)) {
            return false;
        }
        try {
            byte[] addressBytes = InetAddress.getByName(ipPart).getAddress();
            if (parts.length == 2) {
                return parsePrefix(parts[1], addressBytes.length * 8) >= 0;
            }
            return true;
        } catch (Exception exception) {
            return false;
        }
    }

    /**
     * 严格校验 IPv4（每段 0~255）或 IPv6 字面量，避免无效字符串触发 DNS 查询。
     *
     * @param address String 待校验地址
     * @return boolean 是否为合法 IPv4/IPv6 字面量
     */
    private static boolean isStrictLiteralIpAddress(String address) {
        if (!isLiteralIpAddress(address)) {
            return false;
        }
        if (address.contains(":")) {
            return isValidIpv6Literal(address);
        }
        return isValidIpv4Literal(address);
    }

    /**
     * 校验 IPv4 点分十进制字面量。
     */
    private static boolean isValidIpv4Literal(String address) {
        String[] octets = address.split("\\.", -1);
        if (octets.length != 4) {
            return false;
        }
        for (String octet : octets) {
            if (octet.isEmpty() || octet.length() > 3) {
                return false;
            }
            try {
                int value = Integer.parseInt(octet);
                if (value < 0 || value > 255) {
                    return false;
                }
            } catch (NumberFormatException exception) {
                return false;
            }
        }
        return true;
    }

    /**
     * 校验 IPv6 字面量（支持压缩格式 :: 及 IPv4 映射后缀）。
     */
    private static boolean isValidIpv6Literal(String address) {
        String[] halves = address.split("::", -1);
        if (halves.length > 2) {
            return false;
        }
        int groups = 0;
        for (int h = 0; h < halves.length; h++) {
            String half = halves[h];
            if (half.isEmpty()) {
                continue;
            }
            String[] segments = half.split(":", -1);
            for (int i = 0; i < segments.length; i++) {
                String seg = segments[i];
                if (seg.isEmpty()) {
                    return false;
                }
                if (seg.contains(".")) {
                    if (h != halves.length - 1 || i != segments.length - 1 || !isValidIpv4Literal(seg)) {
                        return false;
                    }
                    groups += 2;
                } else {
                    if (seg.length() > 4 || !seg.matches("[0-9a-fA-F]+")) {
                        return false;
                    }
                    groups += 1;
                }
            }
        }
        return halves.length == 2 ? groups < 8 : groups == 8;
    }

    /**
     * 判断单个 IP 字面量是否命中列表条目（IP 或 IP/CIDR）。
     *
     * @param entry     String 列表条目
     * @param ipLiteral String IP 字面量
     * @return boolean 是否命中
     */
    public static boolean matches(String entry, String ipLiteral) {
        try {
            if (!StringUtils.hasText(entry) || !isStrictLiteralIpAddress(ipLiteral)) {
                return false;
            }
            String[] parts = entry.trim().split("/", 2);
            if (!isStrictLiteralIpAddress(parts[0])) {
                return false;
            }
            byte[] addressBytes = InetAddress.getByName(ipLiteral).getAddress();
            byte[] networkBytes = InetAddress.getByName(parts[0]).getAddress();
            if (addressBytes.length != networkBytes.length) {
                // IPv4 与 IPv6 互不匹配
                return false;
            }
            int prefix = parts.length == 2 ? parsePrefix(parts[1], addressBytes.length * 8) : addressBytes.length * 8;
            if (prefix < 0) {
                return false;
            }
            int fullBytes = prefix / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (addressBytes[i] != networkBytes[i]) {
                    return false;
                }
            }
            int remainder = prefix % 8;
            if (remainder > 0) {
                int mask = 0xFF << (8 - remainder);
                if ((addressBytes[fullBytes] & mask) != (networkBytes[fullBytes] & mask)) {
                    return false;
                }
            }
            return true;
        } catch (Exception exception) {
            return false;
        }
    }

    /**
     * 解析 CIDR 前缀长度。
     *
     * @param value  String 前缀长度文本
     * @param maxBits int 最大位数（IPv4 为 32，IPv6 为 128）
     * @return int 合法前缀长度，非法返回 -1
     */
    private static int parsePrefix(String value, int maxBits) {
        try {
            int prefix = Integer.parseInt(value);
            return prefix >= 0 && prefix <= maxBits ? prefix : -1;
        } catch (NumberFormatException exception) {
            return -1;
        }
    }
}
