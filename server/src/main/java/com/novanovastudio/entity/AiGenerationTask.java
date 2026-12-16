package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * @title        AiGenerationTask.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI生成任务实体
 * @createTime   2026-06-24 10:56:00
 */
@Data
public class AiGenerationTask {

    /** 主键ID */
    private String id;

    /** 贯穿请求与任务执行的链路标识 */
    private String traceId;

    /** 发起任务的原始请求标识，后台独立发起时为空 */
    private String originRequestId;

    /** 用户ID */
    private Long userId;

    /** 任务类型 */
    private String taskType;

    /** 模型名称 */
    private String model;

    /** 渠道名称 */
    private String provider;

    /** 模型配置ID */
    private String modelConfigId;

    /** 状态 */
    private String status;

    /** 任务进度 */
    private Integer progress;

    /** 图片或视频生成请求是否已经发往供应商 */
    private Boolean providerRequestSent;

    /** 供应商返回的异步任务ID，用于服务重启后恢复轮询 */
    private String providerTaskId;

    /** 请求数据JSON */
    private String requestData;

    /** 结果数据JSON */
    private String resultData;

    /** 错误信息 */
    private String errorMessage;

    /** 系统消息键，与语言无关。 */
    private String errorMessageKey;

    /** 系统消息插值参数JSON。 */
    private String errorMessageArguments;

    /** 开始时间 */
    private OffsetDateTime startedAt;

    /** 完成时间 */
    private OffsetDateTime completedAt;

    /** 创建时间 */
    private OffsetDateTime createdAt;

    /** 更新时间 */
    private OffsetDateTime updatedAt;
}
