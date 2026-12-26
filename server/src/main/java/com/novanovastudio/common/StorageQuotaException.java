package com.novanovastudio.common;

/**
 * 云存储容量不足异常。
 * <p>
 * 用于区分用户存储配额已满与上游网络下载失败，避免任务在转存阶段静默回退为短效外链。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-26 21:38:00
 */
public class StorageQuotaException extends BusinessException {

    /**
     * 创建云存储容量不足异常。
     *
     * @param message String 面向用户的错误提示
     */
    public StorageQuotaException(String message) {
        super(ErrorCode.BUSINESS_ERROR, message);
    }
}
